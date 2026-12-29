package com.hrdk6.aqiforecaster

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.IOException

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var topInsetDp = 0
    private var bottomInsetDp = 0
    private var pageReady = false

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val START_URL = "https://$ASSET_HOST/assets/www/index.html"
        private const val PREFS_NAME = "aqi_forecaster_prefs"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        applySystemBars(isDarkTheme())

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor(if (isDarkTheme()) "#111719" else "#F1F3EF"))
            overScrollMode = WebView.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                mediaPlaybackRequiresUserGesture = true
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_DEFAULT
                textZoom = 100
            }

            addJavascriptInterface(AndroidBridge(), "AndroidBridge")
            webViewClient = LocalAssetWebViewClient()
        }

        setContentView(webView)

        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            val density = resources.displayMetrics.density
            topInsetDp = (sysBars.top / density).toInt()
            bottomInsetDp = (maxOf(sysBars.bottom, imeBottom) / density).toInt()
            pushSafeInsets()
            insets
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.__handleBackPressed ? window.__handleBackPressed() : false") { result ->
                    if (result != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        webView.loadUrl(START_URL)
    }

    private fun isDarkTheme(): Boolean {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString("aqi_theme", null)
        if (saved == "dark") return true
        if (saved == "light") return false
        val mask = resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK
        return mask == android.content.res.Configuration.UI_MODE_NIGHT_YES
    }

    @Suppress("DEPRECATION")
    private fun applySystemBars(dark: Boolean) {
        val bg = Color.parseColor(if (dark) "#111719" else "#F1F3EF")
        val navBg = Color.parseColor(if (dark) "#182124" else "#FFFFFF")
        window.statusBarColor = bg
        window.navigationBarColor = navBg
        val ctrl = WindowCompat.getInsetsController(window, window.decorView)
        ctrl.isAppearanceLightStatusBars = !dark
        ctrl.isAppearanceLightNavigationBars = !dark
        if (::webView.isInitialized) {
            webView.setBackgroundColor(bg)
        }
    }

    private fun pushSafeInsets() {
        if (!pageReady || !::webView.isInitialized) return
        webView.evaluateJavascript(
            "window.__setSafeInsets && window.__setSafeInsets($topInsetDp, $bottomInsetDp);",
            null
        )
    }

    private inner class LocalAssetWebViewClient : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest
        ): WebResourceResponse? {
            val uri = request.url
            if (uri.scheme == "https" && uri.host == ASSET_HOST) {
                val path = uri.path ?: return null
                if (path.startsWith("/assets/")) {
                    val assetPath = path.removePrefix("/assets/")
                    if (assetPath.contains("..")) return null
                    return try {
                        val input = assets.open(assetPath)
                        val headers = mapOf(
                            "Access-Control-Allow-Origin" to "https://$ASSET_HOST",
                            "Cache-Control" to "no-cache"
                        )
                        WebResourceResponse(mimeTypeFor(assetPath), "UTF-8", 200, "OK", headers, input)
                    } catch (_: IOException) {
                        WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), "".byteInputStream())
                    }
                }
            }
            return super.shouldInterceptRequest(view, request)
        }

        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest
        ): Boolean {
            val uri = request.url
            if (uri.host == ASSET_HOST) return false
            if (uri.scheme == "https" || uri.scheme == "http") {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                } catch (_: Exception) {
                }
                return true
            }
            return true
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            super.onPageFinished(view, url)
            pageReady = true
            pushSafeInsets()
        }
    }

    private fun mimeTypeFor(path: String): String {
        val ext = path.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html" -> "text/html"
            "css" -> "text/css"
            "js" -> "application/javascript"
            "json", "geojson" -> "application/json"
            "woff2" -> "font/woff2"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "svg" -> "image/svg+xml"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun setTheme(theme: String) {
            val dark = theme == "dark"
            runOnUiThread { applySystemBars(dark) }
        }

        @JavascriptInterface
        fun haptic(kind: String) {
            runOnUiThread {
                val feedback = when (kind) {
                    "confirm" -> HapticFeedbackConstants.CONFIRM
                    else -> HapticFeedbackConstants.CLOCK_TICK
                }
                webView.performHapticFeedback(feedback)
            }
        }

        @JavascriptInterface
        fun shareText(title: String, text: String) {
            runOnUiThread {
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                val chooser = Intent.createChooser(sendIntent, title)
                startActivity(chooser)
            }
        }

        @JavascriptInterface
        fun savePref(key: String, value: String) {
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(key, value).apply()
        }

        @JavascriptInterface
        fun loadPref(key: String): String? {
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(key, null)
        }

        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            val uri = Uri.parse(url)
            if (uri.scheme == "https" || uri.scheme == "http") {
                runOnUiThread {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }
}
