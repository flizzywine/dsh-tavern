package io.github.flizzywine.dshtavern.bionic;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.view.Gravity;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import org.json.JSONException;
import org.json.JSONObject;

/** 供 PaperManager 的编辑页、快捷预览和试读页承载 Web 组件引擎。 */
final class PaperPreviewWebView extends FrameLayout {
    private final String previewUrl;
    private final float density;
    private WebView web;
    private WebMessagePort port;
    private TextView fallback;
    private JSONObject pending;
    private boolean ready, disposed;

    @SuppressLint("SetJavaScriptEnabled")
    PaperPreviewWebView(Context context, String baseUrl) {
        super(context);
        density = context.getResources().getDisplayMetrics().density;
        previewUrl = (baseUrl == null || baseUrl.isEmpty()) ? "" : baseUrl + "/api/dsh-tavern/paper-preview";
        setMinimumHeight(dp(120));
        if (previewUrl.isEmpty()) {
            fallback = new TextView(context);
            fallback.setGravity(Gravity.CENTER);
            fallback.setPadding(dp(16), dp(24), dp(16), dp(24));
            fallback.setTextColor(0xff666666);
            addView(fallback, LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
            return;
        }
        web = new WebView(context);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !previewUrl.equals(request.getUrl().toString());
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (disposed || !previewUrl.equals(url)) return;
                connect();
            }
        });
        addView(web, LayoutParams.MATCH_PARENT, dp(180));
        web.loadUrl(previewUrl);
    }

    private int dp(int n) { return Math.round(n * density); }

    private void connect() {
        if (disposed || web == null) return;
        closePort();
        ready = false;
        WebMessagePort[] pair = web.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort source, WebMessage message) {
                if (disposed || source != port) return;
                String raw = message.getData();
                if (raw == null) return;
                try {
                    JSONObject event = new JSONObject(raw);
                    String type = event.optString("type");
                    if ("ready".equals(type)) {
                        ready = true;
                        flush();
                    } else if ("height".equals(type)) {
                        int px = Math.max(dp(48), Math.round(event.optInt("height") * density));
                        post(() -> {
                            if (disposed || web == null) return;
                            android.view.ViewGroup.LayoutParams lp = web.getLayoutParams();
                            if (lp != null && lp.height != px) {
                                lp.height = px;
                                web.setLayoutParams(lp);
                                requestLayout();
                            }
                        });
                    }
                } catch (JSONException ignored) {}
            }
        });
        Uri target = Uri.parse(previewUrl);
        Uri origin = Uri.parse(target.getScheme() + "://" + target.getAuthority());
        web.postWebMessage(new WebMessage("dsh-paper-preview-v1", new WebMessagePort[]{pair[1]}), origin);
    }

    void render(JSONObject payload) {
        if (disposed || payload == null) return;
        pending = payload;
        if (fallback != null) {
            String text = payload.optString("text");
            fallback.setText(text.isEmpty() ? "Web 预览（离线测试模式）" : text);
            setContentDescription(text);
            return;
        }
        if (ready) flush();
    }

    private void flush() {
        if (disposed || port == null || pending == null) return;
        try {
            port.postMessage(new WebMessage(pending.toString()));
        } catch (IllegalStateException ignored) {
            ready = false;
        }
    }

    private void closePort() {
        WebMessagePort old = port;
        port = null;
        ready = false;
        if (old != null) {
            try { old.close(); } catch (IllegalStateException ignored) {}
        }
    }

    void dispose() {
        if (disposed) return;
        disposed = true;
        closePort();
        if (web != null) {
            removeView(web);
            web.destroy();
            web = null;
        }
    }
}
