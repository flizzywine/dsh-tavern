package io.github.flizzywine.dshtavern.bionic;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ViewParent;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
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
    private TextView errorBanner;
    private JSONObject pending;
    private boolean ready, disposed, scrollable;
    private int maxHeightPx = 0;

    @SuppressLint("SetJavaScriptEnabled")
    PaperPreviewWebView(Context context, String baseUrl) {
        super(context);
        density = context.getResources().getDisplayMetrics().density;
        String cleanBase = baseUrl == null ? "" : baseUrl.trim().replaceAll("/+$", "");
        previewUrl = cleanBase.isEmpty() ? "" : cleanBase + "/api/dsh-tavern/paper-preview";
        setMinimumHeight(dp(120));
        setBackgroundColor(0xfffaf6ec);
        if (previewUrl.isEmpty()) {
            fallback = new TextView(context);
            fallback.setGravity(Gravity.CENTER);
            fallback.setPadding(dp(16), dp(24), dp(16), dp(24));
            fallback.setTextColor(0xff666666);
            addView(fallback, LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
            return;
        }
        web = new WebView(context);
        web.setBackgroundColor(0xfffaf6ec);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setOnTouchListener((v, ev) -> {
            if (scrollable) {
                ViewParent p = getParent();
                if (p != null) {
                    int action = ev.getActionMasked();
                    if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_MOVE) {
                        p.requestDisallowInterceptTouchEvent(true);
                    } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                        p.requestDisallowInterceptTouchEvent(false);
                    }
                }
            }
            return false;
        });
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl() != null ? request.getUrl().toString() : "";
                if (!request.isForMainFrame()) {
                    return !"about:srcdoc".equals(url);
                }
                return !previewUrl.equals(url);
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (disposed || !previewUrl.equals(url)) return;
                connect();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (disposed || !request.isForMainFrame()) return;
                CharSequence desc = error != null ? error.getDescription() : null;
                String msg = (desc != null && desc.length() > 0) ? "预览加载失败：" + desc : "预览加载失败，请检查本地服务状态";
                post(() -> showError(msg));
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (disposed || !request.isForMainFrame()) return;
                int code = response != null ? response.getStatusCode() : 0;
                String msg = code > 0 ? "预览加载失败（HTTP " + code + "）" : "预览加载失败，请检查本地服务状态";
                post(() -> showError(msg));
            }
        });
        addView(web, LayoutParams.MATCH_PARENT, dp(180));
        web.loadUrl(previewUrl);
    }

    void setSurfaceBackground(int color) {
        setBackgroundColor(color);
        if (web != null) web.setBackgroundColor(color);
    }

    void setMaxHeightPx(int maxPx) {
        maxHeightPx = Math.max(0, maxPx);
    }

    private void showError(String message) {
        if (disposed) return;
        if (errorBanner == null) {
            errorBanner = new TextView(getContext());
            errorBanner.setGravity(Gravity.CENTER);
            errorBanner.setPadding(dp(16), dp(24), dp(16), dp(24));
            errorBanner.setTextColor(0xffcc5145);
            errorBanner.setTextSize(13);
            addView(errorBanner, LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        }
        errorBanner.setText(message);
        errorBanner.setVisibility(VISIBLE);
    }

    private void hideError() {
        if (errorBanner != null) errorBanner.setVisibility(GONE);
    }

    static JSONObject prepareRenderMessage(JSONObject payload) {
        JSONObject message = PaperCatalog.copy(payload);
        PaperCatalog.put(message, "type", "render");
        return message;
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
                        post(PaperPreviewWebView.this::hideError);
                        flush();
                    } else if ("height".equals(type)) {
                        int px = Math.max(dp(48), Math.round(event.optInt("height") * density));
                        boolean capped = maxHeightPx > 0 && px > maxHeightPx;
                        int targetPx = capped ? maxHeightPx : px;
                        post(() -> {
                            if (disposed || web == null) return;
                            scrollable = capped;
                            web.setVerticalScrollBarEnabled(capped);
                            android.view.ViewGroup.LayoutParams lp = web.getLayoutParams();
                            if (lp != null && lp.height != targetPx) {
                                lp.height = targetPx;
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
        pending = prepareRenderMessage(payload);
        if (fallback != null) {
            String text = pending.optString("text");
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
