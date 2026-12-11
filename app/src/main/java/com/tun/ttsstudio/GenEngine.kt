package com.tun.ttsstudio

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Base64

// Native generation engine (v1.29.0).
//
// Why native: the WebView's JS fetch loop dies when the app leaves the
// foreground (Android/MIUI freezes the page), even with a foreground service
// + WakeLock holding the process alive — Fly saw a bare "Failed to fetch".
// So the whole chunk loop now runs here, inside the foreground service:
// HTTP per chunk, merge into ONE file, build SRT, save to Downloads.
// The WebView only builds the job spec, starts the job, and reads the
// persisted job state when the user returns.
//
// This file intentionally uses only java.* + org.json so it can be unit
// tested on the JVM against a local mock server. Android-specific pieces
// (MediaStore save, MP3->PCM decode, notifications) are injected callbacks.
//
// Quota safety: a network failure after the request was sent is AMBIGUOUS —
// the provider may have received it and charged quota/credits. This engine
// NEVER retries automatically; it reports the ambiguity in Burmese.

class JobError(message: String) : Exception(message)
class AmbiguousNetworkError(message: String) : Exception(message)

data class PcmAudio(val bytes: ByteArray, val rate: Int)

data class JobResult(
    val fileName: String,
    val mime: String,
    val audioBytes: ByteArray,
    val srtText: String?,
    val note: String?
)

data class Cue(val start: Double, val end: Double, val text: String)

object GenEngine {

    // Runs one job spec (built by JS). Throws JobError / AmbiguousNetworkError.
    // onProgress(chunkIndex1Based, totalChunks) is called before each request.
    // lastRequestStartMs / recordRequestStart implement provider rate spacing
    // across jobs (Gemini free tier ~3 requests/minute).
    fun runJob(
        spec: JSONObject,
        onProgress: (Int, Int) -> Unit,
        lastRequestStartMs: () -> Long,
        recordRequestStart: (Long) -> Unit,
        decodeMp3ToPcm: (ByteArray) -> PcmAudio,
        // Injectable for JVM tests (sandbox blocks Java sockets); production
        // uses the real HttpURLConnection transport below. Must throw
        // AmbiguousNetworkError on any post-send network failure, never retry.
        transport: (JSONObject, String, String) -> Pair<Int, ByteArray> =
            { req, provider, label -> httpPost(req, provider, label) },
        sleepMs: (Long) -> Unit = { Thread.sleep(it) },
        nowMs: () -> Long = { System.currentTimeMillis() }
    ): JobResult {
        val provider = spec.optString("provider")
        val providerLabel = spec.optString("providerLabel", provider)
        val model = spec.optString("model")
        val output = spec.optString("output", "mp3") // "mp3" or "wav"
        val wantSrt = spec.optBoolean("wantSrt", false)
        val fileBase = spec.optString("fileBase", "tts-" + nowMs())
        val minIntervalMs = spec.optLong("minIntervalMs", 0)
        val requests = spec.optJSONArray("requests") ?: JSONArray()
        if (requests.length() == 0) throw JobError("Generate လုပ်စရာ စာ မရှိဘူး")

        val mp3Parts = mutableListOf<ByteArray>()
        var pcmOut = ByteArrayOutputStream()
        var pcmRate = 24000
        var sawPcm = false
        var sawMp3 = false
        val cues = mutableListOf<Cue>()
        var cueOffset = 0.0
        var note: String? = null

        for (i in 0 until requests.length()) {
            val req = requests.getJSONObject(i)
            onProgress(i + 1, requests.length())

            if (minIntervalMs > 0) {
                val wait = lastRequestStartMs() + minIntervalMs - nowMs()
                if (wait > 0) sleepMs(wait)
            }
            recordRequestStart(nowMs())

            val (status, body) = transport(req, provider, providerLabel)
            if (status !in 200..299) {
                throw JobError(errorMessage(provider, providerLabel, model, status, body))
            }

            when (req.optString("extract")) {
                "gemini" -> {
                    val pcm = extractGeminiPcm(body)
                    sawPcm = true; pcmRate = 24000; pcmOut.write(pcm)
                    if (wantSrt) {
                        val dur = pcm.size / (24000.0 * 2)
                        cues += proportionalCues(req.optJSONArray("sentences"), cueOffset, dur)
                        cueOffset += dur
                    }
                }
                "googleMp3" -> { sawMp3 = true; mp3Parts += extractAudioContent(body, providerLabel) }
                "googleWav" -> {
                    val wav = extractAudioContent(body, providerLabel)
                    val pcm = parseWavPcm(wav)
                    sawPcm = true; pcmRate = pcm.rate; pcmOut.write(pcm.bytes)
                }
                "rawMp3" -> { sawMp3 = true; mp3Parts += body }
                "rawPcm" -> {
                    sawPcm = true; pcmRate = req.optInt("rate", 24000); pcmOut.write(body)
                }
                "elevenMp3" -> { sawMp3 = true; mp3Parts += body }
                "elevenTs" -> {
                    val j = JSONObject(String(body, Charsets.UTF_8))
                    val audioB64 = j.optString("audio_base64")
                    val alignment = j.optJSONObject("alignment")
                    if (audioB64.isEmpty() || alignment == null)
                        throw JobError("timestamps ပြန်မရဘူး — ထပ် စမ်းကြည့်ပါ")
                    val mp3 = Base64.getDecoder().decode(audioB64)
                    if (output == "wav") {
                        try {
                            val pcm = decodeMp3ToPcm(mp3)
                            sawPcm = true; pcmRate = pcm.rate; pcmOut.write(pcm.bytes)
                        } catch (e: Exception) {
                            // Never lose the generation over a decode problem:
                            // keep the MP3 and say so.
                            sawMp3 = true; mp3Parts += mp3
                            note = "WAV ပြောင်းမရလို့ MP3 အဖြစ် သိမ်းထားတယ်"
                        }
                    } else {
                        sawMp3 = true; mp3Parts += mp3
                    }
                    val (chunkCues, alignEnd) = cuesFromAlignment(alignment, cueOffset)
                    cues += chunkCues
                    cueOffset += alignEnd
                }
                else -> throw JobError("Unknown extract type")
            }
        }

        val srtText = if (wantSrt && cues.isNotEmpty()) srtFromCues(cues) else null

        // All chunks merged into ONE file — never separate part files.
        return if (sawPcm && !sawMp3) {
            JobResult("$fileBase.wav", "audio/wav", wavBytes(pcmOut.toByteArray(), pcmRate), srtText, note)
        } else {
            val total = mp3Parts.sumOf { it.size }
            val merged = ByteArray(total)
            var pos = 0
            for (p in mp3Parts) { System.arraycopy(p, 0, merged, pos, p.size); pos += p.size }
            JobResult("$fileBase.mp3", "audio/mpeg", merged, srtText, note)
        }
    }

    // One POST, no retries. IOException after connecting = ambiguous: the
    // request may have reached the provider and consumed quota/credits.
    private fun httpPost(req: JSONObject, provider: String, providerLabel: String): Pair<Int, ByteArray> {
        val url = URL(req.getString("url"))
        val conn = url.openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.connectTimeout = 30_000
        conn.readTimeout = 600_000 // a 4-minute Gemini chunk can take minutes
        conn.doOutput = true
        val headers = req.optJSONObject("headers")
        if (headers != null) {
            val keys = headers.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                conn.setRequestProperty(k, headers.getString(k))
            }
        }
        val payload = req.optString("body").toByteArray(Charsets.UTF_8)
        try {
            conn.outputStream.use { it.write(payload) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.use { it.readBytes() } ?: ByteArray(0)
            return status to body
        } catch (e: IOException) {
            throw AmbiguousNetworkError(ambiguousMessage(provider, providerLabel))
        } finally {
            conn.disconnect()
        }
    }

    fun ambiguousMessage(provider: String, providerLabel: String): String =
        if (provider == "gemini")
            "Network ပြတ်သွားတယ် — request က Google ဆီ ရောက်သွားပြီး Free quota သုံးပြီးသား ဖြစ်နိုင်တယ်။ " +
            "ထပ် Generate မနှိပ်ခင် AI Studio Usage မှာ request အရေအတွက် အရင် စစ်ပါ"
        else
            "Network ပြတ်သွားတယ် — request က $providerLabel ဆီ ရောက်သွားပြီး credit သုံးပြီးသား ဖြစ်နိုင်တယ်။ " +
            "ထပ် Generate မနှိပ်ခင် account usage အရင် စစ်ပါ"

    // Burmese error mapping — mirrors gemini429Message() in tts.js.
    fun errorMessage(provider: String, providerLabel: String, model: String, status: Int, body: ByteArray): String {
        val raw = extractErrorText(body)
        if (provider == "gemini" && status == 429) {
            if (model.contains("pro") || Regex("""limit:\s*0\b""").containsMatchIn(raw))
                return "Gemini Pro က Free မရဘူး — Model ကို Flash ပြောင်းသုံးပါ (Pro က Billing ချိတ်ထားမှ ရမယ်)"
            if (Regex("""per\s*day|PerDay|daily""", RegexOption.IGNORE_CASE).containsMatchIn(raw))
                return "Gemini Free တစ်နေ့စာ limit ကုန်ပြီ — နေ့လယ် ၂:၃၀ ဝန်းကျင် reset ဖြစ်မှ ပြန်ရမယ်"
            if (Regex("""per\s*minute|PerMinute""", RegexOption.IGNORE_CASE).containsMatchIn(raw))
                return "Gemini ခဏ limit ပြည့်နေတယ် — ၁ မိနစ်လောက် စောင့်ပြီး ပြန် Generate လုပ်ပါ"
            return "Gemini Free limit ကုန်ပြီ — ခဏစောင့်ပါ၊ မရရင် နေ့လယ် ၂:၃၀ ဝန်းကျင် reset ဖြစ်မှ ပြန်ရမယ်"
        }
        val detail = raw.take(300)
        return if (detail.isNotEmpty()) "$providerLabel $status — $detail"
               else "$providerLabel $status — Key စစ်ပါ"
    }

    private fun extractErrorText(body: ByteArray): String {
        return try {
            val j = JSONObject(String(body, Charsets.UTF_8))
            val err = j.optJSONObject("error")
            if (err != null) return err.optString("message")
            val detail = j.opt("detail")
            when (detail) {
                is JSONObject -> detail.optString("message").ifEmpty { detail.optString("status") }
                is String -> detail
                else -> ""
            }
        } catch (e: Exception) { "" }
    }

    private fun extractGeminiPcm(body: ByteArray): ByteArray {
        val j = JSONObject(String(body, Charsets.UTF_8))
        val parts = j.optJSONArray("candidates")
            ?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts")
        if (parts != null) {
            for (i in 0 until parts.length()) {
                val data = parts.optJSONObject(i)?.optJSONObject("inlineData")?.optString("data")
                if (!data.isNullOrEmpty()) return Base64.getDecoder().decode(data)
            }
        }
        throw JobError("Gemini အသံ ပြန်မရဘူး — ထပ် စမ်းကြည့်ပါ")
    }

    private fun extractAudioContent(body: ByteArray, providerLabel: String): ByteArray {
        val j = JSONObject(String(body, Charsets.UTF_8))
        val b64 = j.optString("audioContent")
        if (b64.isEmpty()) throw JobError("$providerLabel အသံ ပြန်မရဘူး — Key / API enable စစ်ပါ")
        return Base64.getDecoder().decode(b64)
    }

    // Google LINEAR16 returns a WAV container; strip it to raw PCM (mix to mono).
    fun parseWavPcm(wav: ByteArray): PcmAudio {
        if (wav.size < 44 || String(wav, 0, 4, Charsets.US_ASCII) != "RIFF")
            return PcmAudio(wav, 24000)
        var rate = 24000
        var channels = 1
        var bits = 16
        var pos = 12
        while (pos + 8 <= wav.size) {
            val id = String(wav, pos, 4, Charsets.US_ASCII)
            val size = leInt(wav, pos + 4)
            val dataStart = pos + 8
            when (id) {
                "fmt " -> {
                    channels = leShort(wav, dataStart + 2)
                    rate = leInt(wav, dataStart + 4)
                    bits = leShort(wav, dataStart + 14)
                }
                "data" -> {
                    val end = minOf(wav.size, dataStart + size)
                    val raw = wav.copyOfRange(dataStart, end)
                    if (channels <= 1 || bits != 16) return PcmAudio(raw, rate)
                    val frames = raw.size / (2 * channels)
                    val mono = ByteArray(frames * 2)
                    for (f in 0 until frames) {
                        var sum = 0
                        for (c in 0 until channels) {
                            val o = (f * channels + c) * 2
                            sum += (raw[o].toInt() and 0xFF) or (raw[o + 1].toInt() shl 8)
                        }
                        val v = sum / channels
                        mono[f * 2] = (v and 0xFF).toByte()
                        mono[f * 2 + 1] = ((v shr 8) and 0xFF).toByte()
                    }
                    return PcmAudio(mono, rate)
                }
            }
            pos = dataStart + size + (size % 2)
        }
        return PcmAudio(wav.copyOfRange(44, wav.size), rate)
    }

    private fun leInt(b: ByteArray, o: Int): Int =
        (b[o].toInt() and 0xFF) or ((b[o + 1].toInt() and 0xFF) shl 8) or
        ((b[o + 2].toInt() and 0xFF) shl 16) or ((b[o + 3].toInt() and 0xFF) shl 24)

    private fun leShort(b: ByteArray, o: Int): Int =
        (b[o].toInt() and 0xFF) or ((b[o + 1].toInt() and 0xFF) shl 8)

    fun wavBytes(pcm: ByteArray, rate: Int): ByteArray {
        val out = ByteArrayOutputStream(44 + pcm.size)
        fun wstr(s: String) { out.write(s.toByteArray(Charsets.US_ASCII)) }
        fun u32(v: Int) { out.write(v and 0xFF); out.write((v shr 8) and 0xFF); out.write((v shr 16) and 0xFF); out.write((v shr 24) and 0xFF) }
        fun u16(v: Int) { out.write(v and 0xFF); out.write((v shr 8) and 0xFF) }
        wstr("RIFF"); u32(36 + pcm.size); wstr("WAVE"); wstr("fmt ")
        u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16)
        wstr("data"); u32(pcm.size); out.write(pcm)
        return out.toByteArray()
    }

    // Sentence cues inside one large Gemini chunk, timed in proportion to
    // sentence length within the chunk's actual audio duration.
    fun proportionalCues(sentences: JSONArray?, offset: Double, duration: Double): List<Cue> {
        if (sentences == null || sentences.length() == 0 || duration <= 0) return emptyList()
        val weights = DoubleArray(sentences.length()) {
            maxOf(1, sentences.getJSONObject(it).optInt("weight", 1)).toDouble()
        }
        val total = weights.sum()
        val cues = mutableListOf<Cue>()
        var t = offset
        for (i in 0 until sentences.length()) {
            val end = if (i == sentences.length() - 1) offset + duration
                      else t + duration * weights[i] / total
            cues += Cue(t, maxOf(end, t + 0.3), sentences.getJSONObject(i).optString("text"))
            t = end
        }
        return cues
    }

    // ElevenLabs character alignment -> cues (mirrors cuesFromAlignment in tts.js).
    fun cuesFromAlignment(al: JSONObject, offset: Double): Pair<List<Cue>, Double> {
        val chars = al.optJSONArray("characters") ?: JSONArray()
        val starts = al.optJSONArray("character_start_times_seconds") ?: JSONArray()
        val ends = al.optJSONArray("character_end_times_seconds") ?: JSONArray()
        val cues = mutableListOf<Cue>()
        val cur = StringBuilder()
        var curStart: Double? = null
        var lastEnd = 0.0
        fun flush() {
            val t = cur.toString().trim()
            val s = curStart
            if (t.isNotEmpty() && s != null)
                cues += Cue(s + offset, maxOf(lastEnd, s + 0.3) + offset, t)
            cur.setLength(0); curStart = null
        }
        for (i in 0 until chars.length()) {
            val c = chars.optString(i)
            if (curStart == null) {
                if (c.isBlank()) continue
                curStart = starts.optDouble(i, 0.0)
            }
            cur.append(c)
            if (i < ends.length()) lastEnd = ends.optDouble(i, lastEnd)
            val dur = lastEnd - (curStart ?: lastEnd)
            when {
                c == "။" || c == "\n" -> flush()
                cur.length >= 30 && (c == " " || c == "၊") -> flush()
                dur > 6 && c == " " -> flush()
            }
        }
        flush()
        val alignEnd = if (ends.length() > 0) ends.optDouble(ends.length() - 1, 0.0) else 0.0
        return cues to alignEnd
    }

    fun fmtTs(sec: Double): String {
        val ms = Math.round(sec * 1000)
        fun p(n: Long, l: Int) = n.toString().padStart(l, '0')
        return "${p(ms / 3600000, 2)}:${p(ms % 3600000 / 60000, 2)}:${p(ms % 60000 / 1000, 2)},${p(ms % 1000, 3)}"
    }

    fun srtFromCues(cues: List<Cue>): String =
        cues.mapIndexed { i, c -> "${i + 1}\n${fmtTs(c.start)} --> ${fmtTs(c.end)}\n${c.text}\n" }
            .joinToString("\n")
}
