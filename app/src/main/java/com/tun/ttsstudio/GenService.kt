package com.tun.ttsstudio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.Build
import android.os.Environment
import android.os.IBinder
import android.os.PowerManager
import android.provider.MediaStore
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

// Foreground service that RUNS the generation job natively (v1.29.0).
//
// Before v1.29 this service only held a notification + WakeLock while the
// WebView JS did the fetch loop — and Android/MIUI freezes the WebView page
// when the app leaves the foreground, so leaving mid-Generate killed the
// fetch ("Failed to fetch"). Now GenEngine executes the whole chunk loop
// here; leaving the app or turning the screen off does not stop it.
//
// Job state is persisted to filesDir/job_state.json (metadata only — never
// the API key, never the request bodies) so reopening the app shows
// running / done / error / interrupted instead of a bare failure.
class GenService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    @Volatile private var worker: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannel()
        val specJson = intent?.getStringExtra(EXTRA_SPEC)
        if (specJson.isNullOrEmpty()) {
            // Plain keep-alive start (clone training) or a restart after the
            // process was killed. If a job was mid-flight, it is interrupted.
            if (worker == null) markInterruptedIfStale(this)
            startForegroundWith(progressNotification("Generate လုပ်နေတယ်…"))
            acquireWakeLock()
            return START_NOT_STICKY
        }
        startForegroundWith(progressNotification("Generate လုပ်နေတယ်… app အပြင် ထွက်ထားလည်း ဆက်လုပ်မယ်"))
        acquireWakeLock()
        if (worker != null) return START_NOT_STICKY // one job at a time
        jobAlive = true
        pending = false
        worker = Thread { runJob(specJson) }.apply { name = "tts-gen"; start() }
        return START_NOT_STICKY
    }

    private fun runJob(specJson: String) {
        val spec = try { JSONObject(specJson) } catch (e: Exception) { JSONObject() }
        val prefs = getSharedPreferences("gen_job", MODE_PRIVATE)
        try {
            updateState(this) {
                put("status", "running"); put("chunk", 0)
                put("totalChunks", spec.optJSONArray("requests")?.length() ?: 0)
            }
            val result = GenEngine.runJob(
                spec = spec,
                onProgress = { chunk, total ->
                    updateState(this) { put("status", "running"); put("chunk", chunk); put("totalChunks", total) }
                    notifyProgress("Generate လုပ်နေတယ်… အပိုင်း $chunk/$total — app အပြင် ထွက်ထားလည်း ဆက်လုပ်မယ်")
                },
                lastRequestStartMs = { prefs.getLong("last_req_start_" + spec.optString("provider"), 0) },
                recordRequestStart = { t ->
                    prefs.edit().putLong("last_req_start_" + spec.optString("provider"), t).apply()
                },
                decodeMp3ToPcm = { mp3 -> decodeMp3ToPcm(mp3) }
            )
            // Cache copy for the WebView player/history + the real save.
            File(filesDir, RESULT_FILE).writeBytes(result.audioBytes)
            if (result.srtText != null) File(filesDir, RESULT_SRT).writeText(result.srtText)
            else File(filesDir, RESULT_SRT).delete()
            saveToDownloads(result.fileName, result.mime, result.audioBytes)
            if (result.srtText != null) {
                saveToDownloads(result.fileName.replace(Regex("\\.[^.]+$"), "") + ".srt",
                    "text/plain", result.srtText.toByteArray(Charsets.UTF_8))
            }
            updateState(this) {
                put("status", "done"); put("fileName", result.fileName); put("mime", result.mime)
                put("size", result.audioBytes.size); put("hasSrt", result.srtText != null)
                put("note", result.note ?: ""); put("error", "")
            }
            notifyDone("✅ Generate ပြီးပြီ", "Downloads ထဲ သိမ်းပြီ: ${result.fileName}")
        } catch (e: Exception) {
            val msg = e.message ?: "Generate မအောင်မြင်ဘူး"
            updateState(this) { put("status", "error"); put("error", msg) }
            notifyDone("❌ Generate မအောင်မြင်ဘူး", msg)
        } finally {
            jobAlive = false
            worker = null
            try { wakeLock?.release() } catch (e: Exception) { }
            wakeLock = null
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "Generate", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private fun openIntent(): PendingIntent = PendingIntent.getActivity(
        this, 0,
        Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        },
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    private fun progressNotification(text: String): Notification =
        NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("TTS Studio")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentIntent(openIntent())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()

    private fun startForegroundWith(notif: Notification) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIF_PROGRESS, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_PROGRESS, notif)
        }
    }

    private fun notifyProgress(text: String) {
        try {
            getSystemService(NotificationManager::class.java)
                .notify(NOTIF_PROGRESS, progressNotification(text))
        } catch (e: Exception) { }
    }

    private fun notifyDone(title: String, text: String) {
        try {
            val notif = NotificationCompat.Builder(this, CHANNEL)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentIntent(openIntent())
                .setAutoCancel(true)
                .build()
            getSystemService(NotificationManager::class.java).notify(NOTIF_DONE, notif)
        } catch (e: Exception) { }
    }

    private fun acquireWakeLock() {
        if (wakeLock == null) {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            @Suppress("DEPRECATION")
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ttsstudio:gen")
                .apply { acquire(60 * 60 * 1000L) }
        }
    }

    override fun onDestroy() {
        try { wakeLock?.release() } catch (e: Exception) { }
        wakeLock = null
        super.onDestroy()
    }

    private fun saveToDownloads(name: String, mime: String, bytes: ByteArray) {
        if (Build.VERSION.SDK_INT >= 29) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw Exception("Downloads မှာ ဖိုင် မဆောက်နိုင်ဘူး")
            contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                ?: throw Exception("ဖိုင် မရေးနိုင်ဘူး")
        } else {
            @Suppress("DEPRECATION")
            val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            File(dir, name).writeBytes(bytes)
        }
    }

    // MP3 -> 16-bit mono PCM via MediaCodec (ElevenLabs WAV mode; PCM output
    // formats are Pro-tier only there, so WAV is made on-device).
    private fun decodeMp3ToPcm(mp3: ByteArray): PcmAudio {
        val tmp = File(cacheDir, "gen_decode.mp3")
        tmp.writeBytes(mp3)
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            extractor.setDataSource(tmp.absolutePath)
            var track = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val f = extractor.getTrackFormat(i)
                if ((f.getString(MediaFormat.KEY_MIME) ?: "").startsWith("audio/")) {
                    track = i; format = f; break
                }
            }
            if (track < 0 || format == null) throw Exception("no audio track")
            extractor.selectTrack(track)
            val mime = format.getString(MediaFormat.KEY_MIME)!!
            var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(format, null, null, 0)
            codec.start()
            val out = ByteArrayOutputStream()
            val info = MediaCodec.BufferInfo()
            var inputDone = false
            var outputDone = false
            while (!outputDone) {
                if (!inputDone) {
                    val inIdx = codec.dequeueInputBuffer(10_000)
                    if (inIdx >= 0) {
                        val buf = codec.getInputBuffer(inIdx)!!
                        val n = extractor.readSampleData(buf, 0)
                        if (n < 0) {
                            codec.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            codec.queueInputBuffer(inIdx, 0, n, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }
                val outIdx = codec.dequeueOutputBuffer(info, 10_000)
                when {
                    outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val f = codec.outputFormat
                        rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    }
                    outIdx >= 0 -> {
                        val buf = codec.getOutputBuffer(outIdx)!!
                        buf.position(info.offset)
                        buf.limit(info.offset + info.size)
                        val chunk = ByteArray(info.size)
                        buf.get(chunk)
                        out.write(mixToMono(chunk, channels))
                        codec.releaseOutputBuffer(outIdx, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
                    }
                }
            }
            val pcm = out.toByteArray()
            if (pcm.isEmpty()) throw Exception("empty decode")
            return PcmAudio(pcm, rate)
        } finally {
            try { codec?.stop() } catch (e: Exception) { }
            try { codec?.release() } catch (e: Exception) { }
            extractor.release()
            tmp.delete()
        }
    }

    private fun mixToMono(chunk: ByteArray, channels: Int): ByteArray {
        if (channels <= 1) return chunk
        val frames = chunk.size / (2 * channels)
        val mono = ByteArray(frames * 2)
        val src = ByteBuffer.wrap(chunk).order(ByteOrder.LITTLE_ENDIAN)
        val dst = ByteBuffer.wrap(mono).order(ByteOrder.LITTLE_ENDIAN)
        for (f in 0 until frames) {
            var sum = 0
            for (c in 0 until channels) sum += src.getShort((f * channels + c) * 2).toInt()
            dst.putShort(f * 2, (sum / channels).toShort())
        }
        return mono
    }

    companion object {
        const val EXTRA_SPEC = "job_spec"
        const val RESULT_FILE = "gen_result.bin"
        const val RESULT_SRT = "gen_result.srt"
        private const val CHANNEL = "gen"
        private const val NOTIF_PROGRESS = 1
        private const val NOTIF_DONE = 2
        private const val STATE_FILE = "job_state.json"

        @Volatile var jobAlive: Boolean = false
        @Volatile var pending: Boolean = false

        fun stateFile(ctx: Context): File = File(ctx.filesDir, STATE_FILE)

        @Synchronized
        fun readState(ctx: Context): JSONObject {
            return try {
                val f = stateFile(ctx)
                if (f.exists()) JSONObject(f.readText()) else JSONObject()
            } catch (e: Exception) { JSONObject() }
        }

        @Synchronized
        fun writeState(ctx: Context, state: JSONObject) {
            try {
                state.put("updatedAt", System.currentTimeMillis())
                val tmp = File(ctx.filesDir, "$STATE_FILE.tmp")
                tmp.writeText(state.toString())
                tmp.renameTo(stateFile(ctx))
            } catch (e: Exception) { }
        }

        @Synchronized
        fun updateState(ctx: Context, mutate: JSONObject.() -> Unit) {
            val s = readState(ctx)
            s.mutate()
            writeState(ctx, s)
        }

        // A persisted "running/queued" state with no live worker means the
        // process was killed mid-job (MIUI battery kill, force stop, crash).
        // Surface that honestly instead of a bare "Failed to fetch".
        @Synchronized
        fun markInterruptedIfStale(ctx: Context): JSONObject {
            val s = readState(ctx)
            val status = s.optString("status")
            if ((status == "running" || status == "queued") && !jobAlive && !pending) {
                s.put("status", "interrupted")
                s.put("error",
                    "Generate လုပ်နေတုန်း app ပိတ်သွားလို့ အလုပ်ပြတ်သွားတယ် — စာနဲ့ setting တွေ မပျောက်ဘူး။ " +
                    "request က provider ဆီ ရောက်သွားပြီး quota/credit သုံးပြီးသား ဖြစ်နိုင်လို့ " +
                    "ထပ် Generate မနှိပ်ခင် usage အရင် စစ်ပါ။ Battery setting မှာ TTS Studio ကို " +
                    "'No restrictions' ထားရင် နောက်တစ်ခါ မပြတ်အောင် ကာကွယ်နိုင်တယ်")
                writeState(ctx, s)
            }
            return s
        }
    }
}
