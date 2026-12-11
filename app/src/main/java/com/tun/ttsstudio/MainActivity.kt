package com.tun.ttsstudio

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.net.Uri as AndroidUri
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import android.provider.MediaStore
import android.util.Base64
import android.webkit.*
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        webView = findViewById(R.id.webview)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true          // localStorage for API keys + history
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            loadWithOverviewMode = true
            useWideViewPort = true
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        // After an APK update the WebView can keep serving the OLD app's JS from
        // cache (the update banner then loops forever). Clear the cache once
        // whenever the installed versionCode changes. localStorage is kept.
        val prefs = getSharedPreferences("app_meta", MODE_PRIVATE)
        val installedVc = try { packageManager.getPackageInfo(packageName, 0).longVersionCode.toInt() } catch (e: Exception) { -1 }
        if (prefs.getInt("seen_version_code", -1) != installedVc) {
            webView.clearCache(true)
            prefs.edit().putInt("seen_version_code", installedVc).apply()
        }
        // Microphone permission (for in-app voice recording / clone samples)
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 2001)
        }
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = object : WebChromeClient() {
            // Let the web app use the microphone when the user allows it
            override fun onPermissionRequest(request: PermissionRequest) {
                val granted = request.resources.filter {
                    it == PermissionRequest.RESOURCE_AUDIO_CAPTURE &&
                    ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                }.toTypedArray()
                if (granted.isNotEmpty()) request.grant(granted) else request.deny()
            }
            // For <input type="file"> (.txt / .srt upload + clone audio samples, multi-select supported)
            override fun onShowFileChooser(
                webView: WebView?, filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback = filePathCallback
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE); type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                }
                startActivityForResult(Intent.createChooser(intent, "Choose file(s)"), 1001)
                return true
            }
        }
        // APK update downloads go through Android DownloadManager (v1.30.0):
        // system-managed, survives backgrounding, progress in notification.
        webView.setDownloadListener { url, _, _, _, _ ->
            if (url.contains("tts-studio.apk")) startUpdateDownload(url, "", 0L)
            else try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (e: Exception) { /* no browser */ }
        }
        registerUpdateReceiver()
        // Native bridge for in-app voice recording (clone samples)
        webView.addJavascriptInterface(RecorderBridge(this, webView), "AndroidRecorder")
        webView.addJavascriptInterface(SaveBridge(this), "AndroidSave")
        webView.addJavascriptInterface(GenBridge(this), "AndroidGen")
        webView.addJavascriptInterface(UpdateBridge(this), "AndroidUpdate")
        // Notification permission (Android 13+) for the background-generate service
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 2002)
        }
        // Load local web app from assets — offline, no hosting needed
        // To use hosted version instead, replace with your Space / domain URL:
        // webView.loadUrl("https://your-tts-studio-url/")
        webView.loadUrl("file:///android_asset/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
    }

    // --- In-app update via Android DownloadManager (v1.30.0) ---
    // The old raw-thread download had no progress, no
    // duplicate-tap guard, no HTTP status check, and died silently when the
    // app was backgrounded — Fly saw only a short toast and nothing else.
    // DownloadManager is system-managed: it keeps going in the background,
    // shows progress in the notification shade, and we poll its state from
    // JS to show %/MB in the banner. Completion opens the installer.
    private var updateReceiver: BroadcastReceiver? = null

    private fun updatePrefs() = getSharedPreferences("update_state", MODE_PRIVATE)

    private fun updateFile(version: String): File {
        val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir
        val name = if (version.isNotEmpty()) "tts-studio-v$version.apk" else "tts-studio.apk"
        return File(dir, name)
    }

    private fun registerUpdateReceiver() {
        if (updateReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
                if (id < 0 || id != updatePrefs().getLong("dl_id", -1L)) return
                val state = queryUpdateState()
                if (state.optString("status") == "done") {
                    toastLong("✅ Update download ပြီးပြီ — Installer ဖွင့်နေတယ်")
                    openUpdateInstaller(force = false)
                } else if (state.optString("status") == "failed") {
                    toastLong("❌ Update download မအောင်မြင်ဘူး — app ထဲက ပြန်နှိပ်ပါ၊ ဒါမှမဟုတ် Browser နဲ့ download လုပ်ပါ")
                }
            }
        }
        updateReceiver = receiver
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(receiver, IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE), Context.RECEIVER_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                registerReceiver(receiver, IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE))
            }
        } catch (e: Exception) { /* JS polling still handles completion */ }
    }

    fun startUpdateDownload(url: String, version: String, sizeBytes: Long): JSONObject {
        val prefs = updatePrefs()
        // Already downloading this version: don't enqueue a duplicate.
        val existing = queryUpdateState()
        val existingStatus = existing.optString("status")
        if ((existingStatus == "downloading" || existingStatus == "pending" || existingStatus == "paused") &&
            (version.isEmpty() || existing.optString("version") == version)) {
            return existing
        }
        val file = updateFile(version)
        // Already downloaded this exact version: install, don't re-download.
        if (file.exists() && file.length() > 1_000_000L &&
            (sizeBytes <= 0L || file.length() == sizeBytes) &&
            prefs.getString("dl_version", "") == version && version.isNotEmpty()) {
            prefs.edit().putBoolean("dl_prompted", false).apply()
            openUpdateInstaller(force = true)
            return queryUpdateState().put("status", "done")
        }
        try {
            val dm = getSystemService(DownloadManager::class.java)
            // Clear any previous failed/partial download of ours.
            val oldId = prefs.getLong("dl_id", -1L)
            if (oldId >= 0) try { dm.remove(oldId) } catch (e: Exception) { }
            if (file.exists()) try { file.delete() } catch (e: Exception) { }
            val request = DownloadManager.Request(Uri.parse(url))
                .setTitle("TTS Studio update" + if (version.isNotEmpty()) " v$version" else "")
                .setDescription("Update download လုပ်နေတယ်…")
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(true)
                .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, file.name)
            val id = dm.enqueue(request)
            prefs.edit()
                .putLong("dl_id", id)
                .putString("dl_version", version)
                .putString("dl_url", url)
                .putLong("dl_size", sizeBytes)
                .putBoolean("dl_prompted", false)
                .apply()
            toastLong("⬇ Update download စပြီ — notification မှာလည်း progress ကြည့်လို့ရတယ်")
        } catch (e: Exception) {
            return JSONObject()
                .put("status", "failed")
                .put("version", version)
                .put("error", e.message ?: "download စမရဘူး")
        }
        return queryUpdateState()
    }

    fun queryUpdateState(): JSONObject {
        val prefs = updatePrefs()
        val version = prefs.getString("dl_version", "") ?: ""
        val sizeBytes = prefs.getLong("dl_size", 0L)
        val out = JSONObject()
            .put("version", version)
            .put("downloaded", 0L)
            .put("total", sizeBytes)
            .put("percent", 0)
            .put("prompted", prefs.getBoolean("dl_prompted", false))
        val id = prefs.getLong("dl_id", -1L)
        if (id < 0) return out.put("status", "idle")
        return try {
            val dm = getSystemService(DownloadManager::class.java)
            dm.query(DownloadManager.Query().setFilterById(id)).use { c ->
                if (!c.moveToFirst()) return out.put("status", "idle")
                val status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                val downloaded = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                var total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                if (total <= 0) total = sizeBytes
                out.put("downloaded", downloaded).put("total", total)
                out.put("percent", if (total > 0) (downloaded * 100 / total).toInt() else 0)
                when (status) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        val file = updateFile(version)
                        if (file.exists() && file.length() > 1_000_000L &&
                            (sizeBytes <= 0L || file.length() == sizeBytes)) {
                            out.put("status", "done").put("percent", 100)
                        } else {
                            out.put("status", "failed")
                                .put("error", "Download ပြီးပေမဲ့ ဖိုင် မပြည့်စုံဘူး — ပြန် download လုပ်ပါ")
                        }
                    }
                    DownloadManager.STATUS_FAILED -> out.put("status", "failed")
                        .put("reason", c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)))
                    DownloadManager.STATUS_PAUSED -> out.put("status", "paused")
                    DownloadManager.STATUS_PENDING -> out.put("status", "pending")
                    else -> out.put("status", "downloading")
                }
                out
            }
        } catch (e: Exception) {
            out.put("status", "failed").put("error", e.message ?: "state စစ်မရဘူး")
        }
    }

    fun openUpdateInstaller(force: Boolean): Boolean {
        val prefs = updatePrefs()
        if (!force && prefs.getBoolean("dl_prompted", false)) return false
        val version = prefs.getString("dl_version", "") ?: ""
        val file = updateFile(version)
        if (!file.exists() || file.length() <= 1_000_000L) return false
        return try {
            val uri = FileProvider.getUriForFile(this, "com.tun.ttsstudio.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            prefs.edit().putBoolean("dl_prompted", true).apply()
            startActivity(intent)
            true
        } catch (e: Exception) {
            toastLong("❌ Installer ဖွင့်မရဘူး: ${e.message} — Browser နဲ့ download လုပ်ကြည့်ပါ")
            false
        }
    }

    private fun toastLong(t: String) {
        runOnUiThread { android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_LONG).show() }
    }

    override fun onDestroy() {
        try { updateReceiver?.let { unregisterReceiver(it) } } catch (e: Exception) { }
        updateReceiver = null
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        // Unfreeze the page after returning from background; generation itself
        // now runs natively in GenService, JS only reads the job state.
        try { webView.onResume() } catch (e: Exception) { }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 1001) {
            var results: Array<Uri>? = null
            if (resultCode == Activity.RESULT_OK && data != null) {
                val clip = data.clipData
                if (clip != null && clip.itemCount > 0) {
                    results = Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                } else if (data.data != null) {
                    results = arrayOf(data.data!!)
                }
            }
            filePathCallback?.onReceiveValue(results)
            filePathCallback = null
        }
    }
}

/** Records a voice-clone sample (.m4a, AAC 128 kbps) for the web UI via @JavascriptInterface. */

/** In-app updater bridge (v1.30.0): JS starts/polls the DownloadManager
 *  update download; native owns enqueue, state query and installer launch. */
class UpdateBridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun startDownload(url: String, version: String, sizeBytes: Long): String =
        activity.startUpdateDownload(url, version, sizeBytes).toString()

    @JavascriptInterface
    fun getState(): String = activity.queryUpdateState().toString()

    @JavascriptInterface
    fun install(): Boolean = activity.openUpdateInstaller(force = true)

    @JavascriptInterface
    fun openUrl(url: String) {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) { /* no browser */ }
    }
}

// Saves generated files (WAV / MP3 / SRT) into the phone's Downloads folder.
// Starts/stops the foreground service that keeps Generate alive in the background.
class GenBridge(private val activity: Activity) {
    @JavascriptInterface
    fun start() {
        try {
            ContextCompat.startForegroundService(activity, Intent(activity, GenService::class.java))
        } catch (e: Exception) { /* generation still works in the foreground */ }
    }
    @JavascriptInterface
    fun stop() {
        // Never kill a running native job (old JS paths call stop() in finally).
        if (GenService.jobAlive || GenService.pending) return
        try { activity.stopService(Intent(activity, GenService::class.java)) } catch (e: Exception) { }
    }

    // --- Native generation job (v1.29.0): the chunk loop runs in the
    // foreground service, so leaving the app no longer kills the fetch.
    // The spec (incl. API key) travels only via this bridge into service
    // memory; persisted job state holds metadata only, never the key. ---
    @JavascriptInterface
    fun startJob(specJson: String): Boolean {
        if (GenService.jobAlive || GenService.pending) return false
        return try {
            val spec = JSONObject(specJson)
            val state = JSONObject()
                .put("jobId", spec.optString("jobId"))
                .put("status", "queued")
                .put("provider", spec.optString("provider"))
                .put("providerLabel", spec.optString("providerLabel"))
                .put("voiceName", spec.optString("voiceName"))
                .put("textSnippet", spec.optString("textSnippet"))
                .put("speed", spec.optDouble("speed", 1.0))
                .put("chunk", 0)
                .put("totalChunks", spec.optJSONArray("requests")?.length() ?: 0)
                .put("startedAt", System.currentTimeMillis())
                .put("error", "")
            GenService.pending = true
            GenService.writeState(activity, state)
            val intent = Intent(activity, GenService::class.java)
                .putExtra(GenService.EXTRA_SPEC, specJson)
            ContextCompat.startForegroundService(activity, intent)
            true
        } catch (e: Exception) {
            GenService.pending = false
            GenService.updateState(activity) {
                put("status", "error")
                put("error", "Generate စမရဘူး: " + (e.message ?: "unknown"))
            }
            false
        }
    }

    @JavascriptInterface
    fun getJobState(): String = GenService.markInterruptedIfStale(activity).toString()

    @JavascriptInterface
    fun isJobRunning(): Boolean = GenService.jobAlive || GenService.pending

    // Result audio for the in-app player/history, streamed in slices so one
    // giant base64 string never crosses the bridge at once.
    @JavascriptInterface
    fun getResultChunk(offset: Int, length: Int): String {
        return try {
            val f = java.io.File(activity.filesDir, GenService.RESULT_FILE)
            if (!f.exists() || offset < 0 || offset >= f.length()) return ""
            val n = minOf(length.toLong(), f.length() - offset).toInt()
            val buf = ByteArray(n)
            java.io.RandomAccessFile(f, "r").use { raf ->
                raf.seek(offset.toLong())
                raf.readFully(buf)
            }
            Base64.encodeToString(buf, Base64.NO_WRAP)
        } catch (e: Exception) { "" }
    }

    @JavascriptInterface
    fun getResultSrt(): String {
        return try {
            val f = java.io.File(activity.filesDir, GenService.RESULT_SRT)
            if (f.exists()) f.readText() else ""
        } catch (e: Exception) { "" }
    }

    @JavascriptInterface
    fun notificationsEnabled(): Boolean =
        NotificationManagerCompat.from(activity).areNotificationsEnabled()

    @JavascriptInterface
    fun requestNotifications() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 2002)
        }
    }

    @JavascriptInterface
    fun batteryUnrestricted(): Boolean {
        return try {
            val pm = activity.getSystemService(PowerManager::class.java)
            pm.isIgnoringBatteryOptimizations(activity.packageName)
        } catch (e: Exception) { true }
    }

    @JavascriptInterface
    fun openBatterySettings() {
        try {
            val intent = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                AndroidUri.parse("package:" + activity.packageName))
            activity.startActivity(intent)
        } catch (e: Exception) {
            try {
                activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            } catch (e2: Exception) { }
        }
    }
}

class SaveBridge(private val activity: Activity) {
    @JavascriptInterface
    fun saveBase64(name: String, mime: String, b64: String) {
        try {
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = activity.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw Exception("Downloads မှာ ဖိုင် မဆောက်နိုင်ဘူး")
                activity.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                    ?: throw Exception("ဖိုင် မရေးနိုင်ဘူး")
            } else {
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                File(dir, name).writeBytes(bytes)
            }
            toast("✅ Downloads ထဲ သိမ်းပြီ: $name")
        } catch (e: Exception) {
            toast("❌ Save မရဘူး: ${e.message}")
        }
    }
    // --- Chunked save: one giant base64 string through the JS bridge fails
    // silently for big audio files, so JS streams the file in small pieces. ---
    private var partOut: java.io.OutputStream? = null
    private var partFile: File? = null
    private var partName: String = ""
    private var partMime: String = ""

    @JavascriptInterface
    fun saveStart(name: String, mime: String): Boolean {
        return try {
            partName = name; partMime = mime
            partFile = File(activity.cacheDir, "save_part.bin")
            partOut = partFile!!.outputStream()
            true
        } catch (e: Exception) { false }
    }

    @JavascriptInterface
    fun saveChunk(b64: String): Boolean {
        return try {
            partOut?.write(Base64.decode(b64, Base64.DEFAULT))
            true
        } catch (e: Exception) { false }
    }

    @JavascriptInterface
    fun saveCancel() {
        try { partOut?.close() } catch (e: Exception) { }
        partOut = null
        try { partFile?.delete() } catch (e: Exception) { }
    }

    @JavascriptInterface
    fun saveFinish(): Boolean {
        return try {
            partOut?.close(); partOut = null
            val f = partFile ?: throw Exception("no data")
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, partName)
                    put(MediaStore.Downloads.MIME_TYPE, partMime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = activity.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw Exception("Downloads မှာ ဖိုင် မဆောက်နိုင်ဘူး")
                activity.contentResolver.openOutputStream(uri)?.use { out ->
                    f.inputStream().use { it.copyTo(out) }
                } ?: throw Exception("ဖိုင် မရေးနိုင်ဘူး")
            } else {
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                File(dir, partName).outputStream().use { out -> f.inputStream().use { it.copyTo(out) } }
            }
            f.delete()
            toast("✅ Downloads ထဲ သိမ်းပြီ: $partName")
            true
        } catch (e: Exception) {
            toast("❌ Save မရဘူး: ${e.message}")
            false
        }
    }

    private fun toast(t: String) {
        activity.runOnUiThread { android.widget.Toast.makeText(activity, t, android.widget.Toast.LENGTH_LONG).show() }
    }
}

class RecorderBridge(private val activity: Activity, private val webView: WebView) {
    private var recorder: MediaRecorder? = null
    private var player: MediaPlayer? = null
    private var currentFile: File? = null
    private val sampleFiles = mutableListOf<File>()
    private var recStartMs: Long = 0

    private fun callJs(expr: String) {
        webView.post { webView.evaluateJavascript("window.NativeRec && window.NativeRec.$expr", null) }
    }
    private fun error(msg: String) = callJs("onError('${msg.replace("'", " ")}')")

    @JavascriptInterface
    fun startRecord() {
        activity.runOnUiThread {
            try {
                if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                    ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.RECORD_AUDIO), 2001)
                    error("Mic permission လိုတယ် — Allow နှိပ်ပြီး ပြန်စမ်းပါ")
                    return@runOnUiThread
                }
                stopSample()
                val f = File(activity.cacheDir, "clone_sample_${System.currentTimeMillis()}.m4a")
                currentFile = f
                @Suppress("DEPRECATION")
                val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(activity) else MediaRecorder()
                mr.setAudioSource(MediaRecorder.AudioSource.MIC)
                mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                mr.setAudioEncodingBitRate(128000)
                mr.setAudioSamplingRate(44100)
                mr.setOutputFile(f.absolutePath)
                mr.prepare(); mr.start()
                recorder = mr
                recStartMs = System.currentTimeMillis()
                callJs("onStarted()")
            } catch (e: Exception) {
                error("Record မရဘူး: ${e.message ?: "unknown"}")
            }
        }
    }

    @JavascriptInterface
    fun stopRecord() {
        activity.runOnUiThread {
            try { recorder?.stop() } catch (e: Exception) { /* too short / already stopped */ }
            recorder?.release(); recorder = null
            val sec = ((System.currentTimeMillis() - recStartMs) / 1000).toInt()
            val f = currentFile
            if (f != null && f.exists() && f.length() > 1000 && sec >= 1) sampleFiles.add(f)
            callJs("onStopped($sec)")
        }
    }

    @JavascriptInterface
    fun getSampleBase64(): String = getSampleBase64At(sampleFiles.size - 1)

    @JavascriptInterface
    fun getSampleBase64At(index: Int): String {
        val f = sampleFiles.getOrNull(index) ?: return ""
        if (!f.exists()) return ""
        return try { Base64.encodeToString(f.readBytes(), Base64.NO_WRAP) } catch (e: Exception) { "" }
    }

    @JavascriptInterface
    fun getSampleCount(): Int = sampleFiles.size

    @JavascriptInterface
    fun clearSamples() {
        for (f in sampleFiles) try { f.delete() } catch (e: Exception) { /* ignore */ }
        sampleFiles.clear()
    }

    @JavascriptInterface
    fun playSample() {
        activity.runOnUiThread {
            val f = sampleFiles.lastOrNull() ?: return@runOnUiThread
            if (!f.exists()) return@runOnUiThread
            try {
                stopSample()
                player = MediaPlayer().apply {
                    setDataSource(f.absolutePath); prepare(); start()
                    setOnCompletionListener { stopSample() }
                }
            } catch (e: Exception) { /* ignore */ }
        }
    }

    @JavascriptInterface
    fun stopSample() {
        try { player?.stop() } catch (e: Exception) { /* ignore */ }
        player?.release(); player = null
    }
}
