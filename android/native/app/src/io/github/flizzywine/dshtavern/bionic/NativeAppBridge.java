package io.github.flizzywine.dshtavern.bionic;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

/**
 * 暴露给酒馆 WebView（{@code window.DshTavernNative}）的轻量原生桥：
 * <ul>
 *   <li>触感与音效：转发至 {@link HapticSoundEngine}，按马达档位自动分级；</li>
 *   <li>当前会话同步：前端切会话时上报 {@code sessionId}，供 {@link SessionNotifier} 精准抑制前台正在阅读的同会话弹窗；</li>
 *   <li>温控同步：系统进入轻量降载态时，原生主动向页面同步 {@code data-dsh-thermal="light"} 与自定义事件。</li>
 * </ul>
 */
final class NativeAppBridge {
    static final String JS_BRIDGE_NAME = "DshTavernNative";

    private final Context appContext;
    private final WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());

    NativeAppBridge(Context context, WebView web) {
        this.appContext = context.getApplicationContext();
        this.web = web;
    }

    void attach() {
        web.addJavascriptInterface(new Api(), JS_BRIDGE_NAME);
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
                        .put("hapticsEnabled", feel.isHapticsEnabled())
                        .put("soundsEnabled", feel.isSoundsEnabled())
                        .put("streamHaptics", feel.isStreamHapticsEnabled())
                        .put("thermalThrottled", thermal.isThrottled())
                        .put("thermalStatus", thermal.currentStatus())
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
