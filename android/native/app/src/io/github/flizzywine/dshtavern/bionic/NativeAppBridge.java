package io.github.flizzywine.dshtavern.bionic;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Debug;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.util.Locale;

/**
 * 暴露给酒馆 WebView（{@code window.DshTavernNative}）的轻量原生桥：
 * <ul>
 *   <li>触感与音效：转发至 {@link HapticSoundEngine}，按马达档位自动分级；</li>
 *   <li>当前会话同步：前端切会话时上报 {@code sessionId}，供 {@link SessionNotifier} 精准抑制前台正在阅读的同会话弹窗；</li>
 *   <li>温控同步：系统进入轻量降载态时，原生主动向页面同步 {@code data-dsh-thermal="light"} 与自定义事件；</li>
 *   <li>全面屏安全区同步：向页面注入 {@code --dsha-safe-area-inset-*}（CSS 像素）并提供同步查询接口，兼容所有 Android 11–15 WebView；</li>
 *   <li>软键盘逐帧跟随同步：配合 {@code WindowInsetsAnimation.Callback} 按帧向页面推送 IME 高度与安全区基准，避免 WebView 整框重排导致的延迟跳动。</li>
 * </ul>
 */
final class NativeAppBridge {
    static final String JS_BRIDGE_NAME = "DshTavernNative";

    private final Context appContext;
    private final WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final FramePerformanceMonitor frameMonitor = new FramePerformanceMonitor();
    private volatile boolean performanceMonitoringEnabled;
    private volatile float safeTop;
    private volatile float safeRight;
    private volatile float safeBottom;
    private volatile float safeLeft;
    private volatile boolean safeAreaInitialized;
    private volatile boolean imeSyncEnabled;
    private volatile float imeHeightCss;
    private volatile float imeTargetCss;
    private volatile boolean imeAnimating;
    private volatile float restSafeBottomCss;
    private volatile boolean imeStateInitialized;
    private volatile Runnable onImeSyncChanged;
    private boolean imeJsInFlight;
    private boolean imeJsPending;
    private float pendingImeHeight;
    private float pendingImeTarget;
    private boolean pendingImeAnimating;
    private float pendingRestSafeBottom;
    private boolean pendingFromNativeAnim;

    NativeAppBridge(Context context, WebView web) {
        this.appContext = context.getApplicationContext();
        this.web = web;
    }

    void attach() {
        web.addJavascriptInterface(new Api(), JS_BRIDGE_NAME);
    }

    /** 启动页日志里的高级开关打开、且 WebView 可见时采样；关闭后不再向页面提供快照。 */
    void startPerformanceSampling() {
        performanceMonitoringEnabled = true;
        frameMonitor.start();
    }

    void stopPerformanceSampling() {
        performanceMonitoringEnabled = false;
        frameMonitor.stop();
    }

    /** 原生侧直接取一份性能快照（供 PerfBenchmark 采样，不经过 JS）。 */
    String performanceSnapshot() {
        return new Api().getPerformanceSnapshot();
    }

    void setOnImeSyncChanged(Runnable listener) {
        this.onImeSyncChanged = listener;
    }

    boolean isImeSyncEnabled() {
        return imeSyncEnabled;
    }

    /** 页面重新导航时重置逐帧同步协商位，等待新文档脚本重新认领（兼容旧运行时或降级页面）。 */
    void resetImeSyncForNavigation() {
        imeSyncEnabled = false;
        main.post(() -> {
            imeJsInFlight = false;
            imeJsPending = false;
        });
    }

    static float computeImeCssPx(int imeBottomPx, float density) {
        if (imeBottomPx <= 0) return 0f;
        float d = (Float.isFinite(density) && density > 0f) ? density : 1f;
        return round2(imeBottomPx / d);
    }

    static String formatJsNumber(float value) {
        float v = round2(value);
        if (v == 0f) return "0";
        int whole = Math.round(v);
        if (Math.abs(v - whole) < 0.005f) return Integer.toString(whole);
        String s = String.format(Locale.US, "%.2f", v);
        while (s.endsWith("0")) s = s.substring(0, s.length() - 1);
        if (s.endsWith(".")) s = s.substring(0, s.length() - 1);
        return s;
    }

    /**
     * 构造向页面推送单帧 IME 高度的轻量脚本。
     * 动画热路径直接调用 {@code window.__dshNativeImeFrame}，避免每帧分配 CustomEvent；
     * 停稳态（{@code !animating}）或页面尚未注册直连回调时再派发 {@code dsh-tavern:ime} 事件。
     */
    static String buildImePushJs(
            float heightCss, float targetCss, boolean animating, float restSafeBottomCss, boolean fromNativeAnim) {
        String h = formatJsNumber(heightCss);
        String t = formatJsNumber(targetCss);
        String sb = formatJsNumber(restSafeBottomCss);
        String anim = animating ? "true" : "false";
        String nativeAnim = fromNativeAnim ? "true" : "false";
        return "(function(){try{"
                + "var st={height:" + h + ",target:" + t + ",animating:" + anim
                + ",restSafeBottom:" + sb + ",fromNativeAnim:" + nativeAnim + "};"
                + "window.__dshNativeImeState=st;"
                + "if(typeof window.__dshNativeImeFrame==='function'){"
                + "window.__dshNativeImeFrame(" + h + "," + t + "," + anim + "," + sb + "," + nativeAnim + ");"
                + "}"
                + (animating
                ? ""
                : "window.dispatchEvent(new CustomEvent('dsh-tavern:ime',{detail:st}));")
                + "}catch(e){}})()";
    }

    /**
     * 向 WebView 推送当前软键盘帧（主线程同步直发 + 在途合并，避免渲染进程繁忙时积压陈旧帧）。
     */
    void pushImeFrame(
            float heightCss, float targetCss, boolean animating, float restSafeBottomCss, boolean fromNativeAnim) {
        float h = round2(heightCss);
        float t = round2(targetCss);
        float sb = round2(restSafeBottomCss);
        boolean changed = !imeStateInitialized
                || h != imeHeightCss
                || t != imeTargetCss
                || animating != imeAnimating
                || sb != restSafeBottomCss;
        imeHeightCss = h;
        imeTargetCss = t;
        imeAnimating = animating;
        this.restSafeBottomCss = sb;
        imeStateInitialized = true;
        if (!changed && animating) return;
        if (Looper.myLooper() == Looper.getMainLooper()) {
            enqueueImeJsOnMain(h, t, animating, sb, fromNativeAnim);
        } else {
            main.post(() -> enqueueImeJsOnMain(h, t, animating, sb, fromNativeAnim));
        }
    }

    private void enqueueImeJsOnMain(
            float heightCss, float targetCss, boolean animating, float restSafeBottomCss, boolean fromNativeAnim) {
        if (imeJsInFlight) {
            pendingImeHeight = heightCss;
            pendingImeTarget = targetCss;
            pendingImeAnimating = animating;
            pendingRestSafeBottom = restSafeBottomCss;
            pendingFromNativeAnim = fromNativeAnim;
            imeJsPending = true;
            return;
        }
        dispatchImeJsOnMain(heightCss, targetCss, animating, restSafeBottomCss, fromNativeAnim);
    }

    private void dispatchImeJsOnMain(
            float heightCss, float targetCss, boolean animating, float restSafeBottomCss, boolean fromNativeAnim) {
        String js = buildImePushJs(heightCss, targetCss, animating, restSafeBottomCss, fromNativeAnim);
        imeJsInFlight = true;
        try {
            web.evaluateJavascript(js, value -> {
                imeJsInFlight = false;
                if (imeJsPending) {
                    imeJsPending = false;
                    dispatchImeJsOnMain(
                            pendingImeHeight,
                            pendingImeTarget,
                            pendingImeAnimating,
                            pendingRestSafeBottom,
                            pendingFromNativeAnim);
                }
            });
        } catch (Exception ignored) {
            imeJsInFlight = false;
            imeJsPending = false;
        }
    }

    /** 页面加载完成后补推一次最新停稳 IME 状态。 */
    void repushImeState() {
        if (!imeStateInitialized || !imeSyncEnabled) return;
        pushImeFrame(imeHeightCss, imeTargetCss, imeAnimating, restSafeBottomCss, false);
    }

    private static float round2(float value) {
        if (!Float.isFinite(value) || value <= 0f) return 0f;
        return Math.round(value * 100f) / 100f;
    }

    /**
     * 将原生像素安全区换算为 WebView 侧的 CSS 像素 [top, right, bottom, left]。
     * 当软键盘（IME）弹出时，WebView 底部已通过底边距让给键盘，底部导航栏安全区必须归零以避免双重留白。
     */
    static float[] computeWebSafeAreaCssPx(
            int topPx, int rightPx, int bottomPx, int leftPx, int imeBottomPx, float density) {
        float d = (Float.isFinite(density) && density > 0f) ? density : 1f;
        float top = topPx > 0 ? round2(topPx / d) : 0f;
        float right = rightPx > 0 ? round2(rightPx / d) : 0f;
        float bottom = (imeBottomPx > 0 || bottomPx <= 0) ? 0f : round2(bottomPx / d);
        float left = leftPx > 0 ? round2(leftPx / d) : 0f;
        return new float[]{top, right, bottom, left};
    }

    static String formatCssPx(float cssPx) {
        float v = round2(cssPx);
        if (v == 0f) return "0px";
        int whole = Math.round(v);
        if (Math.abs(v - whole) < 0.005f) return whole + "px";
        String s = String.format(Locale.US, "%.2f", v);
        while (s.endsWith("0")) s = s.substring(0, s.length() - 1);
        if (s.endsWith(".")) s = s.substring(0, s.length() - 1);
        return s + "px";
    }

    static String buildSafeAreaPushJs(float top, float right, float bottom, float left) {
        float t = round2(top);
        float r = round2(right);
        float b = round2(bottom);
        float l = round2(left);
        return "(function(){try{"
                + "var el=document.documentElement;if(!el)return;"
                + "el.dataset.dshNativeEdgeToEdge='1';"
                + "var s=el.style;"
                + "s.setProperty('--dsha-safe-area-inset-top','" + formatCssPx(t) + "');"
                + "s.setProperty('--dsha-safe-area-inset-right','" + formatCssPx(r) + "');"
                + "s.setProperty('--dsha-safe-area-inset-bottom','" + formatCssPx(b) + "');"
                + "s.setProperty('--dsha-safe-area-inset-left','" + formatCssPx(l) + "');"
                + "window.dispatchEvent(new CustomEvent('dsh-tavern:safe-area',{detail:{top:"
                + t + ",right:" + r + ",bottom:" + b + ",left:" + l + ",edgeToEdge:true}}));"
                + "}catch(e){}})()";
    }

    /** 更新原生侧安全区缓存，并在数值变化或强制推送时同步到 WebView 页面。 */
    void updateSafeAreaInsets(float top, float right, float bottom, float left, boolean forcePush) {
        float t = round2(top);
        float r = round2(right);
        float b = round2(bottom);
        float l = round2(left);
        boolean changed = !safeAreaInitialized
                || t != safeTop || r != safeRight || b != safeBottom || l != safeLeft;
        safeTop = t;
        safeRight = r;
        safeBottom = b;
        safeLeft = l;
        safeAreaInitialized = true;
        if (!changed && !forcePush) return;
        String js = buildSafeAreaPushJs(t, r, b, l);
        main.post(() -> {
            try {
                web.evaluateJavascript(js, null);
            } catch (Exception ignored) {
            }
        });
    }

    /** 页面提交可见或加载完成后补推一次当前安全区，避免刷新后样式短暂丢失。 */
    void repushSafeAreaInsets() {
        if (!safeAreaInitialized) return;
        updateSafeAreaInsets(safeTop, safeRight, safeBottom, safeLeft, true);
    }

    /** 将最新温控降载状态同步到 WebView 页面（供 CSS 与前端动效自动降载）。 */
    void pushThermalState(boolean throttled, int status) {
        String mode = throttled ? "light" : "normal";
        String js = "(function(){try{"
                + "document.documentElement.dataset.dshThermal='" + mode + "';"
                + "window.dispatchEvent(new CustomEvent('dsh-tavern:thermal',{detail:{throttled:" + throttled + ",status:" + status + "}}));"
                + "}catch(e){}})()";
        main.post(() -> {
            try {
                web.evaluateJavascript(js, null);
            } catch (Exception ignored) {
            }
        });
    }

    final class Api {
        @JavascriptInterface
        public String getCapabilities() {
            HapticSoundEngine feel = HapticSoundEngine.get(appContext);
            ThermalMonitor thermal = ThermalMonitor.get(appContext);
            try {
                return new JSONObject()
                        .put("motorTier", feel.motorTier().wire)
                        .put("fineHaptics", feel.supportsFineHaptics())
                        .put("motorProbe", feel.probeSummary())
                        .put("hapticsEnabled", feel.isHapticsEnabled())
                        .put("soundsEnabled", feel.isSoundsEnabled())
                        .put("streamHaptics", feel.isStreamHapticsEnabled())
                        .put("thermalThrottled", thermal.isThrottled())
                        .put("thermalStatus", thermal.currentStatus())
                        .put("edgeToEdge", true)
                        .put("imeAnimationSync", true)
                        .toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        /** 移动端运行性能点查快照：帧率/丢帧、内存、电量与温控；不含剧情与标识信息，供诊断导出使用。 */
        @JavascriptInterface
        public String getPerformanceSnapshot() {
            if (!performanceMonitoringEnabled) return "{}";
            ThermalMonitor thermal = ThermalMonitor.get(appContext);
            FramePerformanceMonitor.Sample frame = frameMonitor.snapshot();
            try {
                JSONObject result = new JSONObject()
                        .put("thermalStatus", thermal.currentStatus())
                        .put("thermalThrottled", thermal.isThrottled())
                        .put("fps", Math.round(frame.fps * 10d) / 10d)
                        .put("frameSamples", frame.frames)
                        .put("jankyFrames", frame.jankyFrames);
                try {
                    ActivityManager am = appContext.getSystemService(ActivityManager.class);
                    if (am != null) {
                        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
                        am.getMemoryInfo(info);
                        result.put("memoryAvailMb", Math.round(info.availMem / 1048576d));
                        result.put("memoryTotalMb", Math.round(info.totalMem / 1048576d));
                        result.put("memoryLow", info.lowMemory);
                    }
                } catch (Exception ignored) {
                }
                try {
                    Debug.MemoryInfo procMem = new Debug.MemoryInfo();
                    Debug.getMemoryInfo(procMem);
                    result.put("memoryUsedMb", Math.round(procMem.getTotalPss() / 1024d));
                } catch (Exception ignored) {
                }
                try {
                    Intent battery = appContext.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                    if (battery != null) {
                        int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                        int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                        int status = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                        if (level >= 0 && scale > 0) result.put("batteryPercent", Math.round(level * 100d / scale));
                        result.put("batteryCharging",
                                status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
                    }
                } catch (Exception ignored) {
                }
                return result.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String getSafeAreaInsets() {
            try {
                return new JSONObject()
                        .put("top", safeTop)
                        .put("right", safeRight)
                        .put("bottom", safeBottom)
                        .put("left", safeLeft)
                        .put("edgeToEdge", true)
                        .toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String getImeState() {
            try {
                return new JSONObject()
                        .put("height", imeHeightCss)
                        .put("target", imeTargetCss)
                        .put("animating", imeAnimating)
                        .put("restSafeBottom", restSafeBottomCss)
                        .put("imeSyncEnabled", imeSyncEnabled)
                        .toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void setImeSyncEnabled(boolean enabled) {
            if (imeSyncEnabled == enabled) return;
            imeSyncEnabled = enabled;
            Runnable cb = onImeSyncChanged;
            if (cb != null) main.post(cb);
        }

        @JavascriptInterface
        public void haptic(String kind) {
            HapticSoundEngine.get(appContext).haptic(kind);
        }

        @JavascriptInterface
        public void finished(String dedupeKey) {
            HapticSoundEngine.get(appContext).playFinished(dedupeKey);
        }

        @JavascriptInterface
        public void setActiveSession(String sessionId) {
            String sid = sessionId == null ? "" : sessionId.trim();
            TavernService.activeUiSessionId = sid;
            if (!sid.isEmpty()) {
                SessionNotifier.get(appContext).clearSessionAlert(sid);
            }
        }
    }
}
