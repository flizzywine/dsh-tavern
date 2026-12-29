package io.github.flizzywine.dshtavern.bionic;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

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
    private static final String[] STYLES = {"slide", "cover", "fade", "none"};
    private static final String[] NAMES = {"平移", "覆盖", "淡入", "无动画"};
    private static final Pattern RGB = Pattern.compile("rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)");
    private final WebView web;
    private final LinearLayout top, bottom, settings;
    private final TextView title, number, previous, next, earlier, later, fontSize, smaller, larger;
    private final TextView[] styles = new TextView[STYLES.length];
    private final Paper paper;
    private final List<Rect> slots = new ArrayList<>();
    private final List<TextView> labels = new ArrayList<>();
    private JSONObject floor, mark;
    private ReaderPages book;
    private int page, size, bg, ink, accent, margin, request;
    private String style;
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
                    case "original":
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
            settings.setVisibility(GONE);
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
        LinearLayout body = new LinearLayout(activity);
        body.setOrientation(LinearLayout.VERTICAL);
        addView(body, MATCH, MATCH);
        top = row(body);
        button(top, "‹ 返回", () -> send("close"));
        title = button(top, "", () -> {
            if (floor.optBoolean("failure")) send("original");
            else tools();
        });
        button(top, "原貌", () -> send("original"));
        paper = new Paper();
        body.addView(paper, new LinearLayout.LayoutParams(MATCH, 0, 1));
        bottom = row(body);
        button(bottom, "Aa", this::tools).setContentDescription("阅读设置");
        previous = button(bottom, "‹", () -> paper.turn(-1));
        previous.setContentDescription("上一页");
        previous.setTextSize(24);
        number = button(bottom, "", this::tools);
        next = button(bottom, "›", () -> paper.turn(1));
        next.setContentDescription("下一页");
        next.setTextSize(24);
        button(bottom, "回复", () -> send("reply"));

        settings = new LinearLayout(activity);
        settings.setOrientation(LinearLayout.VERTICAL);
        settings.setPadding(dp(12), dp(8), dp(12), dp(8));
        settings.setVisibility(GONE);
        settings.setClickable(true);
        settings.setElevation(dp(8));
        addView(settings, new LayoutParams(MATCH, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        LinearLayout effects = row(settings);
        for (int i = 0; i < STYLES.length; i++) {
            String value = STYLES[i];
            styles[i] = button(effects, NAMES[i], () -> { style = value; display(); });
        }
        LinearLayout font = row(settings);
        smaller = button(font, "A−", () -> { size--; paginate(); });
        fontSize = button(font, "", null);
        larger = button(font, "A＋", () -> { size++; paginate(); });
        button(font, "全屏", () -> immersive(true));
        LinearLayout jumps = row(settings);
        earlier = button(jumps, "上一楼", () -> send("earlier"));
        later = button(jumps, "下一楼", () -> send("next"));
        button(jumps, "最新", () -> send("latest"));
        button(jumps, "完成", this::tools);
    }

    private int dp(int n) { return Math.round(getResources().getDisplayMetrics().density * n); }

    private LinearLayout row(LinearLayout parent) {
        LinearLayout bar = new LinearLayout(getContext());
        parent.addView(bar, MATCH, dp(48));
        return bar;
    }

    private TextView button(LinearLayout parent, String text, Runnable click) {
        TextView label = new TextView(getContext());
        label.setGravity(Gravity.CENTER);
        label.setTextSize(14);
        label.setText(text);
        if (click != null) label.setOnClickListener(v -> click.run());
        parent.addView(label, new LinearLayout.LayoutParams(0, MATCH, 1));
        labels.add(label);
        return label;
    }

    private void tools() {
        if (immersive) immersive(false);
        else settings.setVisibility(settings.getVisibility() == VISIBLE ? GONE : VISIBLE);
    }

    private void immersive(boolean value) {
        if (immersive == value) return;
        immersive = value;
        settings.setVisibility(GONE);
        top.setVisibility(value ? GONE : VISIBLE);
        bottom.setVisibility(value ? GONE : VISIBLE);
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
        else if (settings.getVisibility() == VISIBLE || immersive) tools();
        else send("close");
        return true;
    }

    private void send(String type) {
        settings.setVisibility(GONE);
        try {
            channel.post(new JSONObject().put("type", type).put("request", request)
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
            size = Math.max(14, Math.min(28, prefs.optInt("size", 19)));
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
        int background = color(data.optString("bg"), Color.WHITE);
        int foreground = color(data.optString("ink"), Color.BLACK);
        int highlight = color(data.optString("accent"), 0xff967041);
        if (bg != background || ink != foreground || accent != highlight) {
            bg = background;
            ink = foreground;
            accent = highlight;
            top.setBackgroundColor(bg);
            bottom.setBackgroundColor(bg);
            settings.setBackgroundColor(bg);
            for (TextView label : labels) {
                label.setTextColor(ink);
                label.setBackground(new RippleDrawable(ColorStateList.valueOf(0x22888888), null, null));
            }
        }
        title.setText(data.optBoolean("failure") ? "发送失败 · 详情" : data.getString("label"));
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
        margin = Math.max(dp(22), (paper.getWidth() - dp(680)) / 2);
        int width = Math.max(1, paper.getWidth() - 2 * margin);
        int height = Math.max(1, paper.getHeight() - dp(20));
        try {
            book = new ReaderPages(floor.getJSONArray("blocks"), width, height, scale, size, ink, accent, floor.optBoolean("waiting"));
            page = book.locate(mark);
            if (mark == null || !mark.has("paragraph")) mark = book.bookmark(page);
            display();
        } catch (JSONException invalid) { channel.disconnect(); }
    }

    private void enable(TextView button, boolean value) {
        button.setEnabled(value);
        button.setAlpha(value ? 1 : .36f);
    }

    private void display() {
        if (book == null) return;
        int count = book.pages.size();
        number.setText((page + 1) + " / " + count);
        enable(earlier, floor.optBoolean("earlier"));
        enable(later, !floor.optBoolean("latest"));
        enable(previous, earlier.isEnabled() || page > 0);
        enable(next, later.isEnabled() || page < count - 1);
        fontSize.setText("字号 " + size);
        enable(smaller, size > 14);
        enable(larger, size < 28);
        for (int i = 0; i < styles.length; i++) {
            boolean selected = STYLES[i].equals(style);
            styles[i].setSelected(selected);
            styles[i].setTextColor(selected ? accent : ink);
            GradientDrawable chip = new GradientDrawable();
            chip.setColor(selected ? (accent & 0xffffff) | 0x20000000 : Color.TRANSPARENT);
            chip.setCornerRadius(dp(10));
            styles[i].setBackground(chip);
        }
        slots.clear();
        JSONArray visible = new JSONArray();
        try {
            int width = paper.getWidth() - 2 * margin;
            for (ReaderPages.Piece piece : book.pages.get(page)) {
                if (piece.id == null) continue;
                int x = getPaddingLeft() + margin, y = getPaddingTop() + paper.getTop() + dp(10) + piece.y;
                slots.add(new Rect(x, y, x + width, y + piece.height));
                visible.put(new JSONObject().put("id", piece.id).put("x", x / scale)
                        .put("y", y / scale).put("height", piece.height / scale));
            }
            channel.post(new JSONObject().put("type", "page").put("request", request)
                    .put("size", size).put("style", style).put("mark", mark)
                    .put("width", width / scale).put("slots", visible));
        } catch (JSONException invalid) { channel.disconnect(); }
        paper.setContentDescription(paper.description());
        paper.invalidate();
    }

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN && paper.animation == null) {
            if (settings.getVisibility() == VISIBLE) {
                if (e.getY() < settings.getTop()) { tools(); return true; }
            } else {
                for (Rect slot : slots) if (slot.contains((int) e.getX(), (int) e.getY())) return false;
            }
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
            StringBuilder text = new StringBuilder();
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
            canvas.drawColor(bg);
            if (index >= 0 && index < book.pages.size()) {
                canvas.translate(margin, dp(10));
                for (ReaderPages.Piece piece : book.pages.get(index)) piece.draw(canvas);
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
            if (target < 0) { if (earlier.isEnabled()) send("previous"); return; }
            if (target >= book.pages.size()) {
                send(later.isEnabled() ? "next" : "reply");
                return;
            }
            page = target;
            try { mark = book.bookmark(page); }
            catch (JSONException invalid) { channel.disconnect(); return; }
            display();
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
                        if (motion()) move(dx > 0 && !previous.isEnabled() ? dx * .15f : dx);
                    }
                    break;
                case MotionEvent.ACTION_UP:
                    if (!tracking) break;
                    tracking = false;
                    if (dragged || Math.abs(dx) > slop) {
                        boolean change = Math.abs(dx) > Math.min(dp(56), getWidth() * .18f)
                                && (dx < 0 || previous.isEnabled());
                        turn(change ? (dx < 0 ? 1 : -1) : 0);
                    } else if (Math.abs(dy) <= slop) {
                        if (x < getWidth() * .32f) turn(-1);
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
