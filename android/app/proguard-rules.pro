# Preserve JavaScript bridge methods exposed to WebView
-keepclassmembers class com.hrdk6.aqiforecaster.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keepattributes *Annotation*
