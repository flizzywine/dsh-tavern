package io.github.flizzywine.dshtavern.bionic;

import org.json.JSONException;
import org.json.JSONObject;

final class DrawerChannel extends TavernPageChannel {
    private final NativeSessionDrawer drawer;

    DrawerChannel(NativeSessionDrawer drawer) {
        super("dsh-native-drawer-v1");
        this.drawer = drawer;
    }

    @Override void receive(String type, JSONObject event) throws JSONException {
        if ("list".equals(type)) {
            drawer.update(event);
            if (!attached) {
                attached = true;
                send("attached", null, 0, 4, null);
            }
        } else if (attached) {
            drawer.receive(type, event);
        }
    }

    @Override void reset() {
        drawer.reset();
    }

    void send(String type, String id, int request) {
        send(type, id, request, null, null);
    }

    void send(String type, String id, int request, Object value, String before) {
        try {
            JSONObject event = new JSONObject().put("type", type).put("id", id).put("request", request)
                    .put("value", value).put("before", before);
            post(event);
        } catch (JSONException ignored) {
            disconnect();
        }
    }
}
