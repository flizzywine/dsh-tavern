package io.github.flizzywine.dshtavern.bionic;

import android.net.Uri;
import android.os.SystemClock;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;

import org.json.JSONException;
import org.json.JSONObject;

/** One port per top-level Tavern document. Never expose a new JavascriptInterface
 * to card iframes or interpolate a session title/id into executable code. */
final class DrawerChannel {
    private final NativeSessionDrawer drawer;
    private WebMessagePort port;
    private boolean attached;
    private long nextAttempt;

    DrawerChannel(NativeSessionDrawer drawer) {
        this.drawer = drawer;
    }

    private static Uri origin(String service, String page) {
        if (service == null || page == null) return null;
        Uri server = Uri.parse(service);
        Uri current = Uri.parse(page);
        if (!"http".equals(server.getScheme()) || !"127.0.0.1".equals(server.getHost())
                || server.getPort() <= 0 || !server.getScheme().equals(current.getScheme())
                || !server.getAuthority().equals(current.getAuthority())) return null;
        return Uri.parse("http://" + server.getAuthority());
    }

    // Called by the launcher's existing poll. The sidebar plugin can mount
    // after onPageFinished or be replaced by an in-app source update.
    void sync(WebView web, boolean enabled) {
        if (!enabled) {
            if (port != null) disconnect();
            return;
        }
        if (attached || SystemClock.uptimeMillis() < nextAttempt) return;
        Uri target = origin(TavernService.url, web.getUrl());
        if (target == null) return;
        disconnect();
        nextAttempt = SystemClock.uptimeMillis() + 2000;
        WebMessagePort[] pair = web.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort source, WebMessage message) {
                if (pair[0] != port) return;
                String data = message.getData();
                if (data == null || data.length() > 2000000) { disconnect(); return; }
                try {
                    JSONObject event = new JSONObject(data);
                    String type = event.getString("type");
                    if ("detach".equals(type)) { disconnect(); return; }
                    if ("list".equals(type)) {
                        drawer.update(event);
                        if (!attached) {
                            attached = true;
                            send("attached", null, 0, 4, null);
                        }
                    } else if (attached) {
                        drawer.receive(type, event);
                    }
                } catch (JSONException invalid) { disconnect(); }
            }
        });
        web.postWebMessage(new WebMessage("dsh-native-drawer-v1", new WebMessagePort[]{pair[1]}), target);
    }

    void send(String type, String id, int request) {
        send(type, id, request, null, null);
    }

    void send(String type, String id, int request, Object value, String before) {
        if (port == null) return;
        try {
            JSONObject event = new JSONObject().put("type", type).put("id", id).put("request", request)
                    .put("value", value).put("before", before);
            port.postMessage(new WebMessage(event.toString()));
        } catch (JSONException | IllegalStateException ignored) {
            disconnect();
        }
    }

    void disconnect() {
        WebMessagePort old = port;
        port = null;
        attached = false;
        nextAttempt = 0;
        drawer.reset();
        if (old != null) {
            try { old.postMessage(new WebMessage("{\"type\":\"off\"}")); }
            catch (IllegalStateException ignored) {}
            old.close();
        }
    }
}
