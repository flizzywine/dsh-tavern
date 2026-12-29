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
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Native paper above the existing WebView. Only the card rectangles allow
 * touches through, so an iframe keeps its original document and permissions. */
final class NativeStoryReader extends FrameLayout {
    private static final int MATCH = LayoutParams.MATCH_PARENT;
    private static final Pattern RGB = Pattern.compile("rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)");
    private final WebView web;
    private final Paper paper;
    private BookControls controls;
    private BookPaper theme;
    private final List<Rect> slots = new ArrayList<>();
    JSONObject floor;
    private JSONObject mark;
    private ReaderPages book;
    private int page, margin, request;
    private String heading, running;
    int size, spacing;
    boolean serif;
    String style;
    private float scale;
    private boolean original, covered, immersive, pendingLayout;
    private int barBehavior;
    private final Runnable reflow = this::paginate;

    final TavernPageChannel channel = new TavernPageChannel("dsh-native-reader-v1") {
        @Override void receive(String type, JSONObject data) throws JSONException {
            if ("ready".equals(type)) {
                attached = true;
                post(new JSONObject().put("type", "attached"));
            } else if (attached) {
                switch (type) {
                    case "floor": update(data); break;
                    case "directory":
                        if (floor != null) controls.entries(data);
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
            paper.cancel();
            immersive(false);
            setVisibility(GONE);
            if (controls != null) controls.dismiss();
            slots.clear();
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
        paper = new Paper();
    }

    int dp(int n) { return Math.round(getResources().getDisplayMetrics().density * n); }

    private void applyTheme(boolean dark) {
        if (theme != null && (Color.luminance(theme.bg) < .5f) == dark) return;
        if (paper.getParent() != null) ((LinearLayout) paper.getParent()).removeView(paper);
        removeAllViews();
        theme = new BookPaper(getContext(), dark);
        LinearLayout body = new LinearLayout(getContext());
        body.setOrientation(LinearLayout.VERTICAL);
        addView(body, MATCH, MATCH);
        controls = new BookControls(this, theme, body, paper);
        controls.top.setVisibility(immersive ? GONE : VISIBLE);
        controls.bottom.setVisibility(immersive ? GONE : VISIBLE);
    }

    void tools() {
        if (immersive) immersive(false);
        else if (controls.showing()) controls.dismiss();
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

    boolean back() {
        if (!active() || covered) return false;
        if (original) send("text");
        else if (controls.showing() || immersive) tools();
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
        if (!"directory".equals(type) && !"older".equals(type)) controls.dismiss();
        try {
            channel.post(new JSONObject().put("type", type).put("request", request)
                    .put("target", target).put("anchor", anchor).put("direction", direction)
                    .put("key", floor.optString("key")).put("visit", floor.optInt("visit")));
        } catch (JSONException invalid) { channel.disconnect(); }
    }

    private int color(String css, int fallback) {
        Matcher m = RGB.matcher(css);
        return m.find() ? Color.rgb(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)),
                Integer.parseInt(m.group(3))) : fallback;
    }

    private void update(JSONObject data) throws JSONException {
        if (floor == null) {
            JSONObject prefs = data.getJSONObject("prefs");
            size = Math.max(14, Math.min(28, prefs.optInt("size", 18)));
            serif = !"sans".equals(prefs.optString("face"));
            spacing = Math.max(0, Math.min(2, prefs.optInt("spacing", 2)));
            style = prefs.optString("style", "slide");
        }
        if (floor == null || !data.getString("key").equals(floor.getString("key"))
                || data.getInt("visit") != floor.getInt("visit")) {
            paper.cancel();
            mark = data.getJSONObject("mark");
            book = null;
            slots.clear();
        }
        floor = data;
        request = data.getInt("request");
        original = false;
        applyTheme(Color.luminance(color(data.optString("bg"), Color.WHITE)) < .5f);
        int n = data.optInt("floorNo");
        String label = data.optString("label");
        if (n == 0 && label.startsWith("第")) {
            try { n = Integer.parseInt(label.substring(1, label.length() - 1).trim()); }
            catch (NumberFormatException ignored) {}
        }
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
        if (paper.tracking || paper.animation != null) {
            pendingLayout = true;
            return;
        }
        pendingLayout = false;
        scale = web.getWidth() / (float) Math.max(1, floor.optInt("viewport"));
        if (scale <= 0) return;
        margin = Math.max(dp(paper.getWidth() < dp(370) ? 19 : 26), (paper.getWidth() - dp(680)) / 2);
        int width = Math.max(1, paper.getWidth() - 2 * margin);
        int height = Math.max(1, paper.getHeight() - dp(16));
        try {
            book = new ReaderPages(floor.getJSONArray("blocks"), width, height, scale, size, theme, serif, spacing, floor.optBoolean("waiting"));
            page = book.locate(mark);
            if (mark == null || !mark.has("paragraph")) mark = book.bookmark(page);
            display();
        } catch (JSONException invalid) { channel.disconnect(); }
    }

    void turn(int direction) { paper.turn(direction); }

    void seek(int target) {
        if (book == null || target < 0 || target >= book.pages.size()) return;
        paper.cancel();
        page = target;
        try { mark = book.bookmark(page); }
        catch (JSONException invalid) { channel.disconnect(); return; }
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
                    .put("size", size).put("style", style).put("mark", mark)
                    .put("face", serif ? "serif" : "sans").put("spacing", spacing)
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

    private final class Paper extends View {
        private final int slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        private float x, y, shift;
        private boolean tracking, dragged;
        private ValueAnimator animation;

        Paper() {
            super(NativeStoryReader.this.getContext());
            setOnClickListener(v -> tools());
        }

        String description() {
            StringBuilder text = new StringBuilder(running).append('\n');
            for (ReaderPages.Piece p : book.pages.get(page)) {
                if (p.layout == null) continue;
                int end = p.layout.getLineForVertical(p.layout.getLineTop(p.first) + p.height - 1);
                text.append(p.layout.getText(), p.offset(), p.layout.getLineEnd(end)).append('\n');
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

        @Override protected void onDraw(Canvas canvas) {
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

        private boolean canGoBack() { return page > 0 || floor.optBoolean("earlier"); }

        private boolean motion() { return !style.equals("none") && !floor.optBoolean("reduced"); }

        private void move(float distance) {
            shift = distance;
            if (!slots.isEmpty()) web.setTranslationX(style.equals("fade") ? 0 : distance);
            invalidate();
        }

        void cancel() {
            tracking = false;
            ValueAnimator old = animation;
            animation = null;
            if (old != null) old.cancel();
            if (shift != 0) move(0);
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
            if (book == null || animation != null) return;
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

        @Override public boolean onTouchEvent(MotionEvent e) {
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
                        if (!immersive && y < dp(8) + book.header(page)) directory();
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
