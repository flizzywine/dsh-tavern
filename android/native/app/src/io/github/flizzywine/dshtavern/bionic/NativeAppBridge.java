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

    private void evaluateInsets(String js) {
        if (js.isEmpty()) return;
        try {
            web.evaluateJavascript(js, null);
        } catch (Exception ignored) {
            // 导航或销毁期间 WebView 可能已不可用，下一页面提交时会重发状态。
        }
    }

    private static float round2(float value) {
        if (!Float.isFinite(value) || value <= 0f) return 0f;
        return Math.round(value * 100f) / 100f;
    }

    /**
     * 将原生像素安全区换算为 WebView 侧的 CSS 像素 [top, right, bottom, left]。
     */
    static float[] computeWebSafeAreaCssPx(
            int topPx, int rightPx, int bottomPx, int leftPx, float density) {
        float d = (Float.isFinite(density) && density > 0f) ? density : 1f;
        float top = topPx > 0 ? round2(topPx / d) : 0f;
        float right = rightPx > 0 ? round2(rightPx / d) : 0f;
        float bottom = bottomPx > 0 ? round2(bottomPx / d) : 0f;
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

    private String cacheSafeArea(float[] css) {
        float t = css[0], r = css[1], b = css[2], l = css[3];
        boolean changed = !safeAreaInitialized
                || t != safeTop || r != safeRight || b != safeBottom || l != safeLeft;
        safeTop = t;
        safeRight = r;
        safeBottom = b;
        safeLeft = l;
        safeAreaInitialized = true;
        return changed ? buildSafeAreaPushJs(t, r, b, l) : "";
    }

    void updateSafeAreaInsets(float[] css) {
        evaluateInsets(cacheSafeArea(css));
    }

    /** 页面提交可见或加载完成后补推一次当前安全区，避免刷新后样式短暂丢失。 */
    void repushSafeAreaInsets() {
        if (!safeAreaInitialized) return;
        evaluateInsets(buildSafeAreaPushJs(safeTop, safeRight, safeBottom, safeLeft));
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
