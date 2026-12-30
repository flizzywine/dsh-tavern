package io.github.flizzywine.dshtavern.bionic;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.OverScroller;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Native paper above the existing WebView. Only the card rectangles allow
 * touches through, so an iframe keeps its original document and permissions. */
final class NativeStoryReader extends FrameLayout {
    private static final int MATCH = LayoutParams.MATCH_PARENT;
    private static final String[] MODES = {"book", "quiet", "stream"};
    private static final Pattern RGB = Pattern.compile("rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)");

    static final class ModePrefs {
        int size;
        boolean serif;
        int spacing;
        String style;

        ModePrefs(int size, boolean serif, int spacing, String style) {
            this.size = size;
            this.serif = serif;
            this.spacing = spacing;
            this.style = style;
        }

        static ModePrefs defaults(String mode) {
            if ("quiet".equals(mode)) return new ModePrefs(19, false, 1, "fade");
            if ("stream".equals(mode)) return new ModePrefs(17, false, 1, "slide");
            return new ModePrefs(18, true, 2, "slide");
        }

        JSONObject toJson() throws JSONException {
            return new JSONObject()
                    .put("size", size)
                    .put("face", serif ? "serif" : "sans")
                    .put("spacing", spacing)
                    .put("style", style);
        }

        void loadFrom(JSONObject src) {
            size = Math.max(14, Math.min(28, src.optInt("size", size)));
            if (src.has("face")) serif = !"sans".equals(src.optString("face"));
            if (src.has("spacing")) spacing = Math.max(0, Math.min(2, src.optInt("spacing", spacing)));
            if (src.has("style")) {
                String s = src.optString("style", style);
                if ("slide".equals(s) || "cover".equals(s) || "fade".equals(s) || "none".equals(s)) style = s;
            }
        }
    }

    private static final class StreamFloor {
        final String key, label;
        final int floorNo;
        final boolean waiting, latest;
        final JSONObject raw;
        final ReaderPages pages;
        final int top, height;

        StreamFloor(String key, String label, int floorNo, boolean waiting, boolean latest,
                    JSONObject raw, ReaderPages pages, int top, int height) {
            this.key = key;
            this.label = label;
            this.floorNo = floorNo;
            this.waiting = waiting;
            this.latest = latest;
            this.raw = raw;
            this.pages = pages;
            this.top = top;
            this.height = height;
        }
    }

    private final WebView web;
    private final Paper paper;
    private BookControls controls;
    private BookPaper theme;
    private final List<Rect> slots = new ArrayList<>();
    private final List<StreamFloor> streamFloors = new ArrayList<>();
    private final Map<String, ModePrefs> modePrefs = new HashMap<>();
    JSONObject floor;
    private JSONObject mark;
    private ReaderPages book;
    private int page, margin, request;
    private int streamScrollY, streamTotalHeight, streamActiveIndex;
    private String heading, running;
    String mode = "book";
    int size, spacing;
    boolean serif;
    String style = "slide";
    private boolean dark;
    private float scale;
    private boolean original, covered, immersive, pendingLayout, streamAnchorByMark;
    private String pendingStreamMoreKey = "";
    private int pendingStreamMoreDir;
    private int barBehavior;
    private final Runnable reflow = this::paginate;
    private final Runnable settleStream = () -> {
        if (floor == null || original || !"stream".equals(mode) || streamFloors.isEmpty()) return;
        displayStream(true);
    };

    final TavernPageChannel channel = new TavernPageChannel("dsh-native-reader-v1") {
        @Override void receive(String type, JSONObject data) throws JSONException {
            if ("ready".equals(type)) {
                attached = true;
                post(new JSONObject().put("type", "attached").put("paperTheater", 1));
            } else if (attached) {
                switch (type) {
                    case "paperTheater": bindTheater(data, true); break;
                    case "floor": update(data); break;
                    case "directory":
                        if (floor != null && controls != null) controls.entries(data);
                        break;
                    case "original":
                        if (controls != null) controls.dismiss();
                        original = true;
                        covered = false;
                        immersive(false);
                        paper.cancel();
                        setVisibility(GONE);
                        break;
                    case "overlay":
                        covered = data.optBoolean("covered");
                        if (covered) paper.cancel();
                        else if (pendingLayout) schedule();
                        setVisibility(!covered && !original && floor != null ? VISIBLE : GONE);
                        break;
                    case "close": reset(); break;
                }
            }
        }

        @Override void reset() {
            removeCallbacks(reflow);
            removeCallbacks(settleStream);
            paper.cancel();
            immersive(false);
            setVisibility(GONE);
            if (controls != null) controls.dismiss();
            slots.clear();
            streamFloors.clear();
            streamScrollY = streamTotalHeight = streamActiveIndex = 0;
            streamAnchorByMark = false;
            pendingStreamMoreKey = "";
            pendingStreamMoreDir = 0;
            book = null;
            floor = mark = null;
            original = covered = pendingLayout = false;
        }
    };

    NativeStoryReader(Activity activity, WebView web) {
        super(activity);
        this.web = web;
        setVisibility(GONE);
        setAccessibilityPaneTitle("阅读模式");
        initDefaultPrefs();
        paper = new Paper();
    }

    private void initDefaultPrefs() {
        for (String m : MODES) modePrefs.put(m, ModePrefs.defaults(m));
        applyModePrefs(mode);
    }

    private static String normalizeMode(String value) {
        return "quiet".equals(value) || "stream".equals(value) ? value : "book";
    }

    private void saveCurrentPrefs() {
        ModePrefs p = modePrefs.get(mode);
        if (p == null) {
            p = ModePrefs.defaults(mode);
            modePrefs.put(mode, p);
        }
        p.size = size;
        p.serif = serif;
        p.spacing = spacing;
        p.style = style;
    }

    private void applyModePrefs(String target) {
        ModePrefs p = modePrefs.get(target);
        if (p == null) {
            p = ModePrefs.defaults(target);
            modePrefs.put(target, p);
        }
        size = p.size;
        serif = p.serif;
        spacing = p.spacing;
        style = p.style;
    }

    private JSONObject modesJson() throws JSONException {
        JSONObject out = new JSONObject();
        for (String m : MODES) {
            ModePrefs p = modePrefs.get(m);
            out.put(m, (p != null ? p : ModePrefs.defaults(m)).toJson());
        }
        return out;
    }

    int dp(int n) { return Math.round(getResources().getDisplayMetrics().density * n); }

    private void applyTheme(boolean isDark, String targetMode) {
        String normalized = normalizeMode(targetMode);
        dark = isDark;
        if (theme != null && theme.dark == isDark && theme.mode.equals(normalized)) return;
        if (paper.getParent() != null) ((LinearLayout) paper.getParent()).removeView(paper);
        removeAllViews();
        theme = new BookPaper(getContext(), isDark, normalized);
        LinearLayout body = new LinearLayout(getContext());
        body.setOrientation(LinearLayout.VERTICAL);
        addView(body, MATCH, MATCH);
        controls = new BookControls(this, theme, body, paper);
        controls.top.setVisibility(immersive ? GONE : VISIBLE);
        controls.bottom.setVisibility(immersive ? GONE : VISIBLE);
    }

    void settings() {
        if (immersive) immersive(false);
        controls.settings();
    }

    void tools() {
        if (immersive) immersive(false);
        else if (controls.showing()) controls.dismiss();
        else if (theme != null && theme.quiet) controls.toggle();
        else controls.settings();
    }

    void immersive(boolean value) {
        if (immersive == value) return;
        immersive = value;
        controls.dismiss();
        controls.top.setVisibility(value ? GONE : VISIBLE);
        controls.bottom.setVisibility(value ? GONE : VISIBLE);
        WindowInsetsController bars = getWindowInsetsController();
        if (bars == null) return;
        if (value) {
            barBehavior = bars.getSystemBarsBehavior();
            bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsets.Type.systemBars());
        } else {
            bars.setSystemBarsBehavior(barBehavior);
            bars.show(WindowInsets.Type.systemBars());
        }
    }

    void insets(Insets bars, int ime) {
        setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime));
    }

    boolean active() { return floor != null; }

    String activeKey() {
        if ("stream".equals(mode) && !streamFloors.isEmpty()) {
            int idx = Math.max(0, Math.min(streamFloors.size() - 1, streamActiveIndex));
            return streamFloors.get(idx).key;
        }
        return floor != null ? floor.optString("key") : "";
    }

    private int activeFloorNo() {
        if ("stream".equals(mode) && !streamFloors.isEmpty()) {
            int idx = Math.max(0, Math.min(streamFloors.size() - 1, streamActiveIndex));
            return parseFloorNo(streamFloors.get(idx).floorNo, streamFloors.get(idx).label);
        }
        return floor != null ? parseFloorNo(floor.optInt("floorNo"), floor.optString("label")) : 0;
    }

    private static int parseFloorNo(int n, String label) {
        if (n == 0 && label != null && label.startsWith("第")) {
            int end = label.indexOf('楼');
            String body = end > 1 ? label.substring(1, end) : label.substring(1);
            try { n = Integer.parseInt(body.trim()); }
            catch (NumberFormatException ignored) {}
        }
        return n;
    }

    boolean canStepEarlier() {
        if (floor == null) return false;
        if ("stream".equals(mode) && !streamFloors.isEmpty()) {
            return streamActiveIndex > 0 || floor.optBoolean("streamBefore") || floor.optBoolean("earlier");
        }
        return floor.optBoolean("earlier");
    }

    boolean canStepNext() {
        if (floor == null) return false;
        if ("stream".equals(mode) && !streamFloors.isEmpty()) {
            return streamActiveIndex < streamFloors.size() - 1
                    || floor.optBoolean("streamAfter") || !floor.optBoolean("latest");
        }
        return !floor.optBoolean("latest");
    }

    void stepFloor(int direction) {
        if (floor == null || direction == 0) return;
        if ("stream".equals(mode) && !streamFloors.isEmpty()) {
            int target = streamActiveIndex + (direction < 0 ? -1 : 1);
            if (target >= 0 && target < streamFloors.size()) {
                controls.dismiss();
                paper.cancel();
                setStreamScroll(streamFloors.get(target).top);
                displayStream(true);
                maybeRequestStreamMore();
                return;
            }
        }
        send(direction < 0 ? "earlier" : "next");
    }

    void jumpToLatest() {
        if (floor == null) return;
        if ("stream".equals(mode) && !streamFloors.isEmpty()) {
            boolean hasAfter = floor.optBoolean("streamAfter");
            boolean lastIsLatest = streamFloors.get(streamFloors.size() - 1).latest;
            if (!hasAfter && lastIsLatest) {
                controls.dismiss();
                paper.cancel();
                setStreamScroll(maxStreamScroll());
                displayStream(true);
                return;
            }
        }
        send("stream".equals(mode) ? "tail" : "latest");
    }

    boolean back() {
        if (!active() || covered) return false;
        if (original) send("text");
        else if (controls.showing()) controls.dismiss();
        else if (immersive) immersive(false);
        else if (controls.expanded()) controls.toggle();
        else send("close");
        return true;
    }

    void send(String type) { send(type, null, null, 0); }
    void jump(String key) { send("jump", key, null, 0); }

    void directory() {
        controls.directory();
        if (floor.optBoolean("directory")) requestDirectory(null, 0);
    }

    void requestDirectory(String anchor, int direction) {
        send("directory", null, anchor, direction);
    }

    private void send(String type, String target, String anchor, int direction) {
        if (floor == null) return;
        if (!"directory".equals(type) && !"older".equals(type) && !"streamMore".equals(type)) controls.dismiss();
        try {
            channel.post(new JSONObject().put("type", type).put("request", request)
                    .put("target", target).put("anchor", anchor).put("direction", direction)
                    .put("key", activeKey()).put("visit", floor.optInt("visit")));
        } catch (JSONException invalid) { channel.disconnect(); }
    }

    private int color(String css, int fallback) {
        Matcher m = RGB.matcher(css);
        return m.find() ? Color.rgb(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)),
                Integer.parseInt(m.group(3))) : fallback;
    }

    private JSONObject currentStreamBookmark() throws JSONException {
        if (streamFloors.isEmpty()) return mark != null ? mark : new JSONObject();
        int idx = Math.max(0, Math.min(streamFloors.size() - 1, streamActiveIndex));
        StreamFloor sf = streamFloors.get(idx);
        JSONObject local = sf.pages.bookmarkAtY(Math.max(0, streamScrollY - sf.top));
        local.put("key", sf.key);
        return local;
    }

    void switchMode(String nextMode) {
        String target = normalizeMode(nextMode);
        if (floor == null || target.equals(mode)) return;
        boolean keepSettings = controls != null && controls.showingSettings();
        String anchorKey = activeKey();
        JSONObject capturedMark = mark;
        StreamFloor activeStreamFloor = null;
        try {
            if ("stream".equals(mode) && !streamFloors.isEmpty()) {
                int idx = Math.max(0, Math.min(streamFloors.size() - 1, streamActiveIndex));
                activeStreamFloor = streamFloors.get(idx);
                capturedMark = currentStreamBookmark();
            } else if (book != null) {
                capturedMark = book.bookmark(page);
                capturedMark.put("key", anchorKey);
            }
        } catch (JSONException ignored) {}

        paper.cancel();
        removeCallbacks(settleStream);
        saveCurrentPrefs();
        mode = target;
        applyModePrefs(mode);
        mark = capturedMark != null ? capturedMark : new JSONObject();
        if ("stream".equals(mode)) {
            streamAnchorByMark = true;
            streamFloors.clear();
        } else {
            if (activeStreamFloor != null && activeStreamFloor.raw != null) {
                floor = activeStreamFloor.raw;
                int n = parseFloorNo(floor.optInt("floorNo"), floor.optString("label"));
                heading = BookPaper.heading(n);
                running = n > 0 ? "第 " + n + " 楼" : "最新";
            }
            streamFloors.clear();
            streamScrollY = streamTotalHeight = streamActiveIndex = 0;
            streamAnchorByMark = false;
        }
        book = null;
        slots.clear();
        applyTheme(dark, mode);
        try {
            channel.post(new JSONObject()
                    .put("type", "mode")
                    .put("request", request)
                    .put("mode", mode)
                    .put("key", anchorKey)
                    .put("visit", floor.optInt("visit"))
                    .put("mark", mark)
                    .put("size", size)
                    .put("style", style)
                    .put("face", serif ? "serif" : "sans")
                    .put("spacing", spacing)
                    .put("modes", modesJson()));
        } catch (JSONException invalid) { channel.disconnect(); }
        paginate();
        if (keepSettings && controls != null) controls.settings(false);
    }

    private void update(JSONObject data) throws JSONException {
        if (floor != null && data.has("mode") && !normalizeMode(data.optString("mode")).equals(mode)) {
            return;
        }
        if (floor == null) {
            initDefaultPrefs();
            JSONObject prefs = data.optJSONObject("prefs");
            if (prefs != null) {
                mode = normalizeMode(prefs.optString("mode", data.optString("mode", "book")));
                JSONObject modesObj = prefs.optJSONObject("modes");
                if (modesObj != null) {
                    for (String m : MODES) {
                        JSONObject item = modesObj.optJSONObject(m);
                        if (item != null) modePrefs.get(m).loadFrom(item);
                    }
                } else {
                    modePrefs.get("book").loadFrom(prefs);
                }
            } else if (data.has("mode")) {
                mode = normalizeMode(data.optString("mode"));
            }
            applyModePrefs(mode);
        }

        boolean newVisit = floor == null || data.getInt("visit") != floor.getInt("visit");
        if ("stream".equals(mode)) {
            if (newVisit) {
                paper.cancel();
                removeCallbacks(settleStream);
                mark = data.optJSONObject("mark");
                if (mark == null) mark = new JSONObject();
                streamAnchorByMark = true;
                streamFloors.clear();
                slots.clear();
            }
        } else {
            if (newVisit || !data.getString("key").equals(floor.getString("key"))) {
                paper.cancel();
                mark = data.optJSONObject("mark");
                book = null;
                slots.clear();
            }
        }
        floor = data;
        bindTheater(data, false);
        request = data.getInt("request");
        original = false;
        applyTheme(Color.luminance(color(data.optString("bg"), Color.WHITE)) < .5f, mode);
        int n = parseFloorNo(data.optInt("floorNo"), data.optString("label"));
        heading = BookPaper.heading(n);
        running = n > 0 ? "第 " + n + " 楼" : "最新";
        setVisibility(covered ? GONE : VISIBLE);
        schedule();
    }

    private void schedule() {
        removeCallbacks(reflow);
        postOnAnimation(reflow);
    }

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        int w = paper.getWidth(), h = paper.getHeight(), y = paper.getTop();
        super.onLayout(changed, l, t, r, b);
        if (changed || w != paper.getWidth() || h != paper.getHeight() || y != paper.getTop()) schedule();
    }

    void paginate() {
        if (floor == null || original || paper.getWidth() == 0 || paper.getHeight() == 0) return;
        // Coalesce streaming revisions until a finger or a turn animation settles.
        if (paper.tracking || paper.animation != null || paper.flinging()) {
            pendingLayout = true;
            return;
        }
        pendingLayout = false;
        saveCurrentPrefs();
        scale = web.getWidth() / (float) Math.max(1, floor.optInt("viewport"));
        if (scale <= 0) return;
        margin = Math.max(dp(paper.getWidth() < dp(370) ? 19 : theme.stream ? 22 : theme.quiet ? 25 : 26), (paper.getWidth() - dp(680)) / 2);
        int width = Math.max(1, paper.getWidth() - 2 * margin);
        int height = Math.max(1, paper.getHeight() - dp(16));
        try {
            if ("stream".equals(mode)) {
                if (controls != null && controls.showingSettings() && !streamFloors.isEmpty()) {
                    mark = currentStreamBookmark();
                    streamAnchorByMark = true;
                }
                paginateStream(width, height);
            } else {
                book = new ReaderPages(floor.getJSONArray("blocks"), width, height, scale, size, theme, serif, spacing, floor.optBoolean("waiting"),
                        theater, propScope(floor), paper);
                page = book.locate(mark);
                if (mark == null || !mark.has("paragraph")) mark = book.bookmark(page);
                display();
            }
        } catch (JSONException invalid) { channel.disconnect(); }
    }

    private void paginateStream(int width, int height) throws JSONException {
        String anchorKey = null;
        int anchorOffset = 0;
        if (!streamAnchorByMark && !streamFloors.isEmpty()) {
            int idx = Math.max(0, Math.min(streamFloors.size() - 1, streamActiveIndex));
            StreamFloor old = streamFloors.get(idx);
            anchorKey = old.key;
            anchorOffset = streamScrollY - old.top;
        }
        JSONArray array = floor.optJSONArray("streamFloors");
        if (array == null || array.length() == 0) array = new JSONArray().put(floor);

        List<StreamFloor> built = new ArrayList<>(array.length());
        int dividerGap = dp(26);
        int y = 0;
        for (int i = 0; i < array.length(); i++) {
            JSONObject entry = array.getJSONObject(i);
            if (i > 0) y += dividerGap;
            JSONArray blocks = entry.optJSONArray("blocks");
            if (blocks == null) blocks = new JSONArray();
            boolean waiting = entry.optBoolean("waiting");
            ReaderPages pages = new ReaderPages(blocks, width, height, scale, size, theme, serif, spacing, waiting,
                    theater, propScope(entry), paper);
            int contentH = pages.contentHeight();
            int floorH = i == array.length() - 1 ? Math.max(contentH + dp(48), height) : contentH;
            String key = entry.optString("key");
            String label = entry.optString("label");
            int floorNo = parseFloorNo(entry.optInt("floorNo"), label);
            if (label.isEmpty()) label = floorNo > 0 ? "第 " + floorNo + " 楼" : "最新";
            JSONObject rawCopy = new JSONObject(entry.toString());
            for (String field : new String[]{"sessionId", "cardPath", "cardName", "ink", "accent"})
                rawCopy.put(field, floor.opt(field));
            if (!rawCopy.has("viewport")) rawCopy.put("viewport", floor.optInt("viewport"));
            if (!rawCopy.has("visit")) rawCopy.put("visit", floor.optInt("visit"));
            if (!rawCopy.has("directory")) rawCopy.put("directory", floor.optBoolean("directory"));
            if (!rawCopy.has("bg")) rawCopy.put("bg", floor.optString("bg"));
            if (!rawCopy.has("reduced")) rawCopy.put("reduced", floor.optBoolean("reduced"));
            if (!rawCopy.has("failure")) rawCopy.put("failure", floor.optBoolean("failure"));
            if (!rawCopy.has("earlier")) rawCopy.put("earlier", i > 0 || floor.optBoolean("streamBefore") || floor.optBoolean("earlier"));
            built.add(new StreamFloor(key, label, floorNo, waiting, entry.optBoolean("latest"), rawCopy, pages, y, floorH));
            y += floorH;
        }
        streamFloors.clear();
        streamFloors.addAll(built);
        streamTotalHeight = y;
        int maxScroll = maxStreamScroll();

        if (anchorKey != null) {
            int found = findStreamFloor(anchorKey);
            if (found >= 0) {
                streamScrollY = Math.max(0, Math.min(maxScroll, streamFloors.get(found).top + anchorOffset));
            } else {
                streamScrollY = locateStreamMark(maxScroll);
            }
        } else {
            streamScrollY = locateStreamMark(maxScroll);
        }
        streamAnchorByMark = false;
        pendingStreamMoreKey = "";
        pendingStreamMoreDir = 0;
        updateStreamActiveIndex();
        displayStream(true);
    }

    private int findStreamFloor(String key) {
        if (key == null || key.isEmpty()) return -1;
        for (int i = 0; i < streamFloors.size(); i++) {
            if (key.equals(streamFloors.get(i).key)) return i;
        }
        return -1;
    }

    private int locateStreamMark(int maxScroll) {
        if (streamFloors.isEmpty()) return 0;
        String targetKey = mark != null ? mark.optString("key") : "";
        if (targetKey.isEmpty()) targetKey = floor.optString("key");
        int idx = findStreamFloor(targetKey);
        if (idx < 0) idx = streamFloors.size() - 1;
        StreamFloor sf = streamFloors.get(idx);
        int localY = mark != null ? sf.pages.locateY(mark) : 0;
        return Math.max(0, Math.min(maxScroll, sf.top + localY));
    }

    private int maxStreamScroll() {
        return Math.max(0, streamTotalHeight - Math.max(1, paper.getHeight() - dp(16)));
    }

    private void updateStreamActiveIndex() {
        if (streamFloors.isEmpty()) {
            streamActiveIndex = 0;
            return;
        }
        int viewH = Math.max(1, paper.getHeight() - dp(16));
        int probe = streamScrollY + Math.round(viewH * .2f);
        int active = 0;
        for (int i = 0; i < streamFloors.size(); i++) {
            if (streamFloors.get(i).top <= probe) active = i;
            else break;
        }
        streamActiveIndex = active;
    }

    private JSONArray collectStreamSlots() throws JSONException {
        slots.clear();
        JSONArray visible = new JSONArray();
        int width = Math.max(1, paper.getWidth() - 2 * margin);
        int viewTop = getPaddingTop() + paper.getTop();
        int viewBottom = viewTop + paper.getHeight();
        int baseX = getPaddingLeft() + margin;
        int originY = viewTop + dp(8);
        for (StreamFloor sf : streamFloors) {
            if (sf.top + sf.height < streamScrollY || sf.top > streamScrollY + paper.getHeight()) continue;
            for (ReaderPages.Piece piece : sf.pages.pages.get(0)) {
                if (piece.id == null) continue;
                int rawY = originY + sf.top + piece.y - streamScrollY;
                int rawBottom = rawY + piece.height;
                if (rawBottom <= viewTop || rawY >= viewBottom) continue;
                int clipTop = Math.max(viewTop, rawY);
                int clipBottom = Math.min(viewBottom, rawBottom);
                slots.add(new Rect(baseX, clipTop, baseX + width, clipBottom));
                visible.put(new JSONObject().put("id", piece.id).put("x", baseX / scale)
                        .put("y", rawY / scale).put("height", piece.height / scale));
            }
        }
        return visible;
    }

    private boolean hasStreamCards() {
        for (StreamFloor sf : streamFloors) {
            for (ReaderPages.Piece piece : sf.pages.pages.get(0)) {
                if (piece.id != null) return true;
            }
        }
        return false;
    }

    private void updateStreamChrome() {
        if (controls == null || streamFloors.isEmpty()) return;
        int idx = Math.max(0, Math.min(streamFloors.size() - 1, streamActiveIndex));
        StreamFloor active = streamFloors.get(idx);
        int maxScroll = maxStreamScroll();
        int pct = maxScroll <= 0 ? 1000 : Math.round(1000f * streamScrollY / maxScroll);
        boolean atEnd = !floor.optBoolean("streamAfter") && (maxScroll - streamScrollY < dp(6));
        controls.updateStream(active.label, pct, atEnd);
        int n = active.floorNo;
        heading = BookPaper.heading(n);
        running = n > 0 ? "第 " + n + " 楼" : "最新";
    }

    private void setStreamScroll(int targetY) {
        int clamped = Math.max(0, Math.min(maxStreamScroll(), targetY));
        streamScrollY = clamped;
        updateStreamActiveIndex();
        updateStreamChrome();
        try {
            if (hasStreamCards()) {
                JSONArray visible = collectStreamSlots();
                channel.post(new JSONObject().put("type", "slots")
                        .put("request", request).put("slots", visible));
            } else {
                slots.clear();
            }
        } catch (JSONException invalid) { channel.disconnect(); }
        paper.invalidate();
        removeCallbacks(settleStream);
        postDelayed(settleStream, 180);
    }

    private void maybeRequestStreamMore() {
        if (floor == null || !"stream".equals(mode) || streamFloors.isEmpty()) return;
        int viewH = Math.max(1, paper.getHeight());
        int maxScroll = maxStreamScroll();
        if (streamScrollY < viewH && floor.optBoolean("streamBefore")) {
            String edge = streamFloors.get(0).key;
            if (!edge.equals(pendingStreamMoreKey) || pendingStreamMoreDir != -1) {
                pendingStreamMoreKey = edge;
                pendingStreamMoreDir = -1;
                send("streamMore", activeKey(), edge, -1);
            }
        } else if (maxScroll - streamScrollY < viewH && floor.optBoolean("streamAfter")) {
            String edge = streamFloors.get(streamFloors.size() - 1).key;
            if (!edge.equals(pendingStreamMoreKey) || pendingStreamMoreDir != 1) {
                pendingStreamMoreKey = edge;
                pendingStreamMoreDir = 1;
                send("streamMore", activeKey(), edge, 1);
            }
        }
    }

    private void displayStream(boolean persist) {
        if (streamFloors.isEmpty()) return;
        updateStreamChrome();
        try {
            JSONArray visible = collectStreamSlots();
            int width = Math.max(1, paper.getWidth() - 2 * margin);
            if (persist) {
                mark = currentStreamBookmark();
                channel.post(new JSONObject().put("type", "page").put("request", request)
                        .put("mode", mode).put("key", activeKey())
                        .put("size", size).put("style", style).put("mark", mark)
                        .put("face", serif ? "serif" : "sans").put("spacing", spacing)
                        .put("modes", modesJson())
                        .put("paper", theme.bg & 0xffffff)
                        .put("width", width / scale).put("slots", visible));
            }
        } catch (JSONException invalid) { channel.disconnect(); }
        paper.setContentDescription(paper.streamDescription());
        paper.invalidate();
    }

    void turn(int direction) { paper.turn(direction); }

    void seek(int target) {
        if ("stream".equals(mode) || book == null || target < 0 || target >= book.pages.size()) return;
        paper.cancel();
        page = target;
        try {
            mark = book.bookmark(page);
            mark.put("key", floor.optString("key"));
        } catch (JSONException invalid) { channel.disconnect(); return; }
        display();
    }

    private void display() {
        if (book == null) return;
        controls.update(page, book.pages.size());
        slots.clear();
        JSONArray visible = new JSONArray();
        try {
            int width = paper.getWidth() - 2 * margin;
            for (ReaderPages.Piece piece : book.pages.get(page)) {
                if (piece.id == null) continue;
                int x = getPaddingLeft() + margin, y = getPaddingTop() + paper.getTop() + dp(8) + piece.y;
                slots.add(new Rect(x, y, x + width, y + piece.height));
                visible.put(new JSONObject().put("id", piece.id).put("x", x / scale)
                        .put("y", y / scale).put("height", piece.height / scale));
            }
            channel.post(new JSONObject().put("type", "page").put("request", request)
                    .put("mode", mode).put("key", floor.optString("key"))
                    .put("size", size).put("style", style).put("mark", mark)
                    .put("face", serif ? "serif" : "sans").put("spacing", spacing)
                    .put("modes", modesJson())
                    .put("paper", theme.bg & 0xffffff)
                    .put("width", width / scale).put("slots", visible));
        } catch (JSONException invalid) { channel.disconnect(); }
        paper.setContentDescription(paper.description());
        paper.invalidate();
    }

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN && paper.animation == null
                && controls != null && !controls.showing()) {
            for (Rect slot : slots) if (slot.contains((int) e.getX(), (int) e.getY())) return false;
        }
        return super.dispatchTouchEvent(e);
    }

    private PaperTheater theater;
    private String theaterPath = "";
    private PaperManager manager;
    private JSONObject pendingManager;

    private String propScope(JSONObject entry) {
        return floor.optString("sessionId") + "\n" + entry.optString("key");
    }

    private void bindTheater(JSONObject data, boolean open) {
        String path = data.isNull("cardPath") ? "" : data.optString("cardPath");
        if (open) pendingManager = data;
        if (path.equals(theaterPath)) {
            if (theater != null) theater.reduced = data.optBoolean("reduced");
            if (open && theater != null) manageTheater(data);
            return;
        }
        theaterPath = path;
        theater = null;
        if (manager != null) manager.dismiss();
        if (!open) pendingManager = null;
        if (path.isEmpty()) return;
        Activity activity = (Activity) getContext();
        PaperTheater.IO.execute(() -> {
            try {
                PaperTheater loaded = new PaperTheater(activity, path);
                activity.runOnUiThread(() -> {
                    if (!path.equals(theaterPath) || activity.isDestroyed()) return;
                    anchorTheaterChange();
                    theater = loaded;
                    loaded.reduced = data.optBoolean("reduced");
                    if (pendingManager != null) manageTheater(pendingManager);
                    if (floor != null && !original) schedule();
                    if (controls != null && controls.showingSettings()) controls.settings(false);
                });
            } catch (Exception error) {
                activity.runOnUiThread(() -> {
                    if (!path.equals(theaterPath)) return;
                    theaterPath = "";
                    pendingManager = null;
                    android.widget.Toast.makeText(activity, "无法读取纸上剧场配置", android.widget.Toast.LENGTH_SHORT).show();
                });
            }
        });
    }

    String theaterSummary() { return theater == null ? null : theater.summary(); }

    void manageTheater() {
        controls.dismiss();
        manageTheater(floor);
    }

    private void manageTheater(JSONObject data) {
        pendingManager = null;
        if (theater == null || manager != null) return;
        PaperTheater current = theater;
        int before = current.revision;
        manager = new PaperManager(current, data);
        manager.setOnDismissListener(dialog -> {
            manager = null;
            if (floor != null && current == theater && before != current.revision) {
                anchorTheaterChange();
                schedule();
            }
        });
        manager.show();
    }

    private void anchorTheaterChange() {
        if (!"stream".equals(mode) || streamFloors.isEmpty()) return;
        try {
            mark = currentStreamBookmark();
            streamAnchorByMark = true;
        } catch (JSONException ignored) {}
    }

    void receiveImage(android.net.Uri uri) {
        if (manager != null) manager.receiveImage(uri);
    }

    private final class Paper extends View {
        private boolean openProp(float x, float y) {
            if (x < margin || x >= getWidth() - margin) return false;
            y -= dp(8);
            if (theme.stream) {
                for (StreamFloor sf : streamFloors) {
                    float local = y + streamScrollY - sf.top;
                    if (local >= 0 && local < sf.height) return openPiece(sf.pages.pages.get(0), local);
                }
                return false;
            }
            return book != null && openPiece(book.pages.get(page), y);
        }

        private boolean openPiece(List<ReaderPages.Piece> pieces, float local) {
            for (ReaderPages.Piece piece : pieces) {
                if (piece.prop != null && local >= piece.y && local < piece.y + piece.height) {
                    piece.prop.open();
                    return true;
                }
            }
            return false;
        }

        private final int slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        private final int minFling = ViewConfiguration.get(getContext()).getScaledMinimumFlingVelocity();
        private final int maxFling = ViewConfiguration.get(getContext()).getScaledMaximumFlingVelocity();
        private final OverScroller scroller = new OverScroller(getContext());
        private VelocityTracker velocity;
        private float x, y, lastY, shift;
        private boolean tracking, dragged;
        private ValueAnimator animation;

        Paper() {
            super(NativeStoryReader.this.getContext());
            setOnClickListener(v -> tools());
        }

        boolean flinging() { return !scroller.isFinished(); }

        String description() {
            StringBuilder text = new StringBuilder(running).append('\n');
            for (ReaderPages.Piece p : book.pages.get(page)) {
                if (p.prop != null) text.append(p.prop.description()).append('\n');
                if (p.layout == null) continue;
                int end = p.layout.getLineForVertical(p.layout.getLineTop(p.first) + p.height - 1);
                text.append(p.layout.getText(), p.offset(), p.layout.getLineEnd(end)).append('\n');
            }
            return text.toString();
        }

        String streamDescription() {
            if (streamFloors.isEmpty()) return "";
            StringBuilder text = new StringBuilder(running).append('\n');
            int viewH = Math.max(1, getHeight());
            for (StreamFloor sf : streamFloors) {
                if (sf.top + sf.height < streamScrollY || sf.top > streamScrollY + viewH) continue;
                for (ReaderPages.Piece p : sf.pages.pages.get(0)) {
                    int top = sf.top + p.y, bottom = top + p.height;
                    if (bottom <= streamScrollY || top >= streamScrollY + viewH) continue;
                    if (p.prop != null) text.append(p.prop.description()).append('\n');
                    if (p.layout != null) text.append(p.layout.getText()).append('\n');
                }
            }
            return text.toString();
        }

        private void drawPage(Canvas canvas, int index, float dx, boolean live) {
            canvas.save();
            canvas.translate(dx, 0);
            canvas.clipRect(0, 0, getWidth(), getHeight());
            if (live) for (Rect rect : slots) {
                int top = rect.top - NativeStoryReader.this.getPaddingTop() - getTop();
                canvas.clipOutRect(margin, top, getWidth() - margin, top + rect.height());
            }
            theme.drawBackground(canvas, getWidth(), getHeight());
            if (index >= 0 && index < book.pages.size()) {
                canvas.translate(margin, dp(8));
                int width = getWidth() - 2 * margin;
                theme.drawHeading(canvas, index == 0 ? heading : running, width, book.header(index), index == 0);
                for (ReaderPages.Piece piece : book.pages.get(index)) {
                    theme.drawPiece(canvas, piece, width, getHeight() - dp(16));
                }
            }
            canvas.restore();
        }

        private void drawStream(Canvas canvas) {
            canvas.save();
            canvas.clipRect(0, 0, getWidth(), getHeight());
            int parentTop = NativeStoryReader.this.getPaddingTop() + getTop();
            for (Rect rect : slots) {
                int top = Math.max(0, rect.top - parentTop);
                int bottom = Math.min(getHeight(), rect.bottom - parentTop);
                if (bottom > top) canvas.clipOutRect(margin, top, getWidth() - margin, bottom);
            }
            theme.drawBackground(canvas, getWidth(), getHeight());
            int width = getWidth() - 2 * margin;
            int viewH = getHeight();
            boolean hasBefore = floor != null && floor.optBoolean("streamBefore");
            for (int i = 0; i < streamFloors.size(); i++) {
                StreamFloor sf = streamFloors.get(i);
                int floorScreenY = dp(8) + sf.top - streamScrollY;
                if (sf.top + sf.height < streamScrollY - dp(32) || sf.top > streamScrollY + viewH + dp(32)) continue;
                canvas.save();
                canvas.translate(margin, floorScreenY);
                if ((i > 0 || hasBefore) && sf.top - streamScrollY >= dp(9)) {
                    theme.drawFloorDivider(canvas, sf.label, width, 0);
                }
                for (ReaderPages.Piece piece : sf.pages.pages.get(0)) {
                    if (piece.id != null) continue;
                    int py = floorScreenY + piece.y;
                    if (py + piece.height < -dp(32) || py > viewH + dp(32)) continue;
                    theme.drawPiece(canvas, piece, width, Integer.MAX_VALUE / 2);
                }
                canvas.restore();
            }
            canvas.restore();
        }

        @Override protected void onDraw(Canvas canvas) {
            if ("stream".equals(mode)) {
                if (!streamFloors.isEmpty()) drawStream(canvas);
                return;
            }
            if (book == null) return;
            if (shift != 0) {
                int direction = shift < 0 ? 1 : -1;
                drawPage(canvas, page + direction, style.equals("slide") ? shift + direction * getWidth() : 0, false);
            }
            if (style.equals("fade") && shift != 0) {
                int alpha = (int) (255 * Math.max(0, 1 - Math.abs(shift / getWidth())));
                canvas.saveLayerAlpha(0, 0, getWidth(), getHeight(), alpha);
                drawPage(canvas, page, 0, true);
                canvas.restore();
            } else drawPage(canvas, page, shift, true);
        }

        @Override public void computeScroll() {
            if (!"stream".equals(mode) || !scroller.computeScrollOffset()) return;
            setStreamScroll(scroller.getCurrY());
            if (!scroller.isFinished()) {
                postInvalidateOnAnimation();
            } else {
                maybeRequestStreamMore();
                removeCallbacks(settleStream);
                displayStream(true);
                if (pendingLayout) schedule();
            }
        }

        private boolean canGoBack() { return page > 0 || floor.optBoolean("earlier"); }

        private boolean motion() { return !style.equals("none") && !floor.optBoolean("reduced"); }

        private void move(float distance) {
            shift = distance;
            if (!slots.isEmpty()) web.setTranslationX(style.equals("fade") ? 0 : distance);
            invalidate();
        }

        void cancel() {
            tracking = false;
            dragged = false;
            if (velocity != null) {
                velocity.recycle();
                velocity = null;
            }
            if (!scroller.isFinished()) scroller.abortAnimation();
            ValueAnimator old = animation;
            animation = null;
            if (old != null) old.cancel();
            if (shift != 0) move(0);
            if (web.getTranslationX() != 0f) web.setTranslationX(0f);
            if (web.getTranslationY() != 0f) web.setTranslationY(0f);
        }

        private void commit(int direction) {
            if (direction == 0) return;
            int target = page + direction;
            if (target < 0) { if (floor.optBoolean("earlier")) send("previous"); return; }
            if (target >= book.pages.size()) {
                send(!floor.optBoolean("latest") ? "next" : "reply");
                return;
            }
            seek(target);
        }

        void turn(int direction) {
            if ("stream".equals(mode) || book == null || animation != null) return;
            if (!motion() || (direction == 0 && shift == 0)) { commit(direction); return; }
            float end = -direction * getWidth();
            animation = ValueAnimator.ofFloat(shift, end);
            animation.setDuration(100 + (int) (90 * Math.abs(end - shift) / getWidth()));
            animation.addUpdateListener(a -> move((float) a.getAnimatedValue()));
            animation.addListener(new AnimatorListenerAdapter() {
                @Override public void onAnimationEnd(Animator a) {
                    if (animation != a) return;
                    animation = null;
                    move(0);
                    commit(direction);
                    if (pendingLayout) schedule();
                }
            });
            animation.start();
        }

        private boolean onStreamTouch(MotionEvent e) {
            if (streamFloors.isEmpty()) return true;
            if (velocity == null) velocity = VelocityTracker.obtain();
            velocity.addMovement(e);
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (!scroller.isFinished()) scroller.abortAnimation();
                    x = e.getX();
                    y = lastY = e.getY();
                    tracking = true;
                    dragged = false;
                    break;
                case MotionEvent.ACTION_MOVE: {
                    if (!tracking) break;
                    float dy = e.getY() - lastY;
                    float totalDx = e.getX() - x;
                    float totalDy = e.getY() - y;
                    if (!dragged && (Math.abs(totalDy) > slop || Math.abs(totalDx) > slop)) {
                        if (Math.abs(totalDy) >= Math.abs(totalDx)) {
                            dragged = true;
                        } else {
                            tracking = false;
                            break;
                        }
                    }
                    if (dragged) {
                        lastY = e.getY();
                        setStreamScroll(streamScrollY - Math.round(dy));
                    }
                    break;
                }
                case MotionEvent.ACTION_UP:
                    if (!tracking) break;
                    tracking = false;
                    if (dragged) {
                        velocity.computeCurrentVelocity(1000, maxFling);
                        int vy = (int) velocity.getYVelocity();
                        if (Math.abs(vy) >= minFling) {
                            scroller.fling(0, streamScrollY, 0, -vy, 0, 0, 0, maxStreamScroll());
                            postInvalidateOnAnimation();
                        } else {
                            maybeRequestStreamMore();
                            removeCallbacks(settleStream);
                            displayStream(true);
                        }
                    } else if (Math.abs(e.getY() - y) <= slop && Math.abs(e.getX() - x) <= slop) {
                        if (!openProp(x, y)) performClick();
                    }
                    if (velocity != null) {
                        velocity.recycle();
                        velocity = null;
                    }
                    break;
                case MotionEvent.ACTION_POINTER_DOWN:
                case MotionEvent.ACTION_CANCEL:
                    tracking = false;
                    dragged = false;
                    if (velocity != null) {
                        velocity.recycle();
                        velocity = null;
                    }
                    maybeRequestStreamMore();
                    removeCallbacks(settleStream);
                    displayStream(true);
                    break;
            }
            if (pendingLayout && !tracking && !flinging()) schedule();
            return true;
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            if ("stream".equals(mode)) return onStreamTouch(e);
            if (book == null || animation != null) return true;
            float dx = e.getX() - x, dy = e.getY() - y;
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    x = e.getX(); y = e.getY(); tracking = true; dragged = false;
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (!tracking) break;
                    if (!dragged && Math.abs(dy) > slop && Math.abs(dy) > Math.abs(dx)) tracking = false;
                    else if (dragged || Math.abs(dx) > slop) {
                        dragged = true;
                        if (motion()) move(dx > 0 && !canGoBack() ? dx * .15f : dx);
                    }
                    break;
                case MotionEvent.ACTION_UP:
                    if (!tracking) break;
                    tracking = false;
                    if (dragged || Math.abs(dx) > slop) {
                        boolean change = Math.abs(dx) > Math.min(dp(56), getWidth() * .18f)
                                && (dx < 0 || canGoBack());
                        turn(change ? (dx < 0 ? 1 : -1) : 0);
                    } else if (Math.abs(dy) <= slop) {
                        if (openProp(x, y)) break;
                        if (!immersive && !theme.quiet && !theme.stream && y < dp(8) + book.header(page)) directory();
                        else if (x < getWidth() * .32f) turn(-1);
                        else if (x > getWidth() * .68f) turn(1);
                        else performClick();
                    }
                    break;
                case MotionEvent.ACTION_POINTER_DOWN:
                case MotionEvent.ACTION_CANCEL:
                    tracking = false;
                    turn(0);
                    break;
            }
            if (pendingLayout && !tracking && animation == null) schedule();
            return true;
        }
    }
}
