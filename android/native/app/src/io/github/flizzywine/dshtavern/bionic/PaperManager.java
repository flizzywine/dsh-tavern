package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.text.Editable;
import android.text.InputFilter;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static io.github.flizzywine.dshtavern.bionic.PaperCatalog.put;

/** 原生四页纸上剧场管理页；组件编辑预览与试读区运行 Web 组件引擎。 */
final class PaperManager extends Dialog {
    static final int PICK_IMAGE = 7302;
    static final int PICK_RIVE = 7303;
    private static final int MATCH = -1, WRAP = -2;
    private static final Pattern RGB = Pattern.compile("rgba?[(](\\d+), ?(\\d+), ?(\\d+)");

    private final PaperCatalog model;
    private final String card;
    private final int bg, ink, secondary, surface, accent, line, tint;
    private final boolean motion, dark;
    private final FrameLayout root;
    private final List<Page> stack = new ArrayList<>();
    private final List<String> stories = new ArrayList<>();
    private LinearLayout column, body;
    private ScrollView scroll;
    private TextView saved;
    private PaperPreviewWebView activePreview;
    private String filter = "", search = "";
    private boolean promptExpanded, plain;
    private int scene, previewMode;
    private final List<String> pinnedPreviewKeys = new ArrayList<>();
    private Runnable applyDraft, stopStream;
    private Consumer<JSONObject> imageResult, riveResult;
    private float startX, startY;
    private boolean dragging, edge;

    private static final class Page {
        final Runnable render;
        int y;
        Page(Runnable render) { this.render = render; }
    }

    PaperManager(PaperCatalog model, JSONObject data) {
        super(model.activity, android.R.style.Theme_Material_Light_NoActionBar);
        this.model = model;
        card = data.optString("cardName", model.cardName);
        bg = color(data.optString("bg"), 0xfffafafa);
        dark = Color.luminance(bg) < .4;
        ink = color(data.optString("ink"), dark ? Color.WHITE : 0xff202124);
        accent = color(data.optString("accent"), dark ? 0xff83adff : 0xff2468da);
        surface = mix(bg, ink, .045f);
        secondary = mix(bg, ink, .69f);
        line = mix(bg, ink, .14f);
        tint = mix(bg, accent, .12f);
        motion = !data.optBoolean("reduced") && ValueAnimator.areAnimatorsEnabled();
        for (JSONObject story : model.scenes) stories.add(story.optString("text"));
        if (stories.isEmpty()) stories.add("");
        root = new FrameLayout(getContext());
        root.setBackgroundColor(bg);
        Window window = getWindow();
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        window.setDecorFitsSystemWindows(false);
        int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets pad = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(pad.left, pad.top, pad.right, pad.bottom);
            return insets;
        });
        setContentView(root);
        window.getInsetsController().setSystemBarsAppearance(dark ? 0 : bars, bars);
        model.setStatusListener(state -> {
            if (isShowing() && saved != null) saved.setText(state);
        });
        push(this::home);
    }

    private static int color(String css, int fallback) {
        if (css.isEmpty()) return fallback;
        Matcher rgb = RGB.matcher(css);
        if (rgb.find() && !css.endsWith(", 0)"))
            return Color.rgb(Integer.parseInt(rgb.group(1)), Integer.parseInt(rgb.group(2)), Integer.parseInt(rgb.group(3)));
        try { return Color.parseColor(css); } catch (IllegalArgumentException e) { return fallback; }
    }

    private static int mix(int a, int b, float f) {
        return Color.rgb(Math.round(Color.red(a) * (1 - f) + Color.red(b) * f),
                Math.round(Color.green(a) * (1 - f) + Color.green(b) * f),
                Math.round(Color.blue(a) * (1 - f) + Color.blue(b) * f));
    }

    private int dp(int n) { return Math.round(n * getContext().getResources().getDisplayMetrics().density); }
    private void notice(String text) { Toast.makeText(getContext(), text, Toast.LENGTH_SHORT).show(); }
    private Page top() { return stack.get(stack.size() - 1); }

    private void disposePreview() {
        if (activePreview != null) {
            activePreview.dispose();
            activePreview = null;
        }
    }

    private void push(Runnable render) {
        if (scroll != null) top().y = scroll.getScrollY();
        stack.add(new Page(render));
        render.run();
        if (motion && stack.size() > 1) {
            column.setTranslationX(dp(32));
            column.setAlpha(.4f);
            column.animate().alpha(1).translationX(0).setDuration(180).start();
        }
    }

    private void pop() {
        if (stack.size() == 1) { dismiss(); return; }
        stack.remove(stack.size() - 1);
        top().render.run();
    }

    @Override public void onBackPressed() {
        if (applyDraft == null) pop();
        else new AlertDialog.Builder(getContext()).setTitle("放弃这次编辑？")
                .setNegativeButton("继续编辑", null).setPositiveButton("放弃", (d, i) -> pop()).show();
    }

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            startX = e.getX(); startY = e.getY();
            edge = startX <= dp(26);
            dragging = false;
        }
        float dx = e.getX() - startX;
        if (edge && action == MotionEvent.ACTION_MOVE && !dragging) {
            if (Math.abs(e.getY() - startY) > dp(16)) edge = false;
            else if (dx > dp(10)) {
                dragging = true;
                MotionEvent cancel = MotionEvent.obtain(e);
                cancel.setAction(MotionEvent.ACTION_CANCEL);
                super.dispatchTouchEvent(cancel);
                cancel.recycle();
            }
        }
        if (!dragging) return super.dispatchTouchEvent(e);
        column.setTranslationX(Math.max(0, dx));
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            dragging = edge = false;
            column.animate().translationX(0).setDuration(motion ? 120 : 0).start();
            if (action == MotionEvent.ACTION_UP && dx > root.getWidth() * .28f) onBackPressed();
        }
        return true;
    }

    @Override protected void onStop() {
        if (stopStream != null) stopStream.run();
        disposePreview();
        super.onStop();
    }

    private void page(String title, String action, Runnable run) {
        if (stopStream != null) stopStream.run();
        disposePreview();
        applyDraft = null; imageResult = null; riveResult = null; stopStream = null;
        if (root.getWindowToken() != null)
            getContext().getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(), 0);
        root.removeAllViews();
        column = vertical();
        column.setBackgroundColor(bg);
        root.addView(column, MATCH, MATCH);
        LinearLayout bar = row(column);
        bar.setPadding(dp(4), dp(4), dp(8), dp(4));
        TextView back = button(bar, "‹", this::onBackPressed);
        back.setTextSize(30);
        back.setContentDescription("返回");
        expand(label(bar, title, 18, ink, true));
        saved = label(bar, model.status, 12, "保存失败".equals(model.status) ? 0xffcc5145 : secondary, false);
        saved.setOnClickListener(v -> { if ("保存失败".equals(model.status)) commit(); });
        if (run != null) button(bar, action, run);
        rule(column);
        scroll = new ScrollView(getContext());
        scroll.setClipToPadding(false);
        body = vertical();
        body.setPadding(dp(18), 0, dp(18), dp(32));
        scroll.addView(body, MATCH, WRAP);
        column.addView(scroll, MATCH, MATCH);
        int old = top().y;
        if (old > 0) {
            ScrollView current = scroll;
            current.post(() -> current.scrollTo(0, old));
        }
    }

    private void commit() {
        model.save(state -> {
            if (isShowing() && saved != null) {
                saved.setText(state);
                saved.setTextColor("保存失败".equals(state) ? 0xffcc5145 : secondary);
            }
        });
        if (saved != null) saved.setText(model.status);
    }

    private void change() {
        commit();
        top().y = scroll.getScrollY();
        top().render.run();
    }

    private GradientDrawable round(int color, boolean stroke) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(10));
        if (stroke) shape.setStroke(Math.max(1, dp(1)), line);
        return shape;
    }

    private void click(View v, Runnable action) {
        v.setForeground(new RippleDrawable(ColorStateList.valueOf(tint), null, round(Color.WHITE, false)));
        v.setOnClickListener(button -> action.run());
    }

    private LinearLayout vertical() {
        LinearLayout group = new LinearLayout(getContext());
        group.setOrientation(LinearLayout.VERTICAL);
        return group;
    }

    private LinearLayout row(LinearLayout parent) {
        LinearLayout group = new LinearLayout(getContext());
        group.setGravity(Gravity.CENTER_VERTICAL);
        parent.addView(group, MATCH, WRAP);
        return group;
    }

    private void expand(View v) { v.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1)); }
    private void gap(LinearLayout parent, int size) { parent.addView(new View(getContext()), MATCH, dp(size)); }
    private void rule(LinearLayout parent) {
        View v = new View(getContext());
        v.setBackgroundColor(line);
        parent.addView(v, MATCH, 1);
    }

    private TextView label(LinearLayout parent, String title, int size, int color, boolean bold) {
        TextView t = new TextView(getContext());
        t.setText(title);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER_VERTICAL);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(5), 0, dp(5));
        parent.addView(t, WRAP, WRAP);
        return t;
    }

    private TextView button(LinearLayout parent, String title, Runnable action) {
        TextView t = label(parent, title, 14, accent, true);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(10), 0, dp(10), 0);
        t.setMinHeight(dp(44));
        t.setMinWidth(dp(44));
        click(t, action);
        return t;
    }

    private void section(String title) {
        gap(body, 16);
        label(body, title, 16, ink, true);
        gap(body, 3);
    }

    private LinearLayout strip() {
        HorizontalScrollView scroller = new HorizontalScrollView(getContext());
        scroller.setHorizontalScrollBarEnabled(false);
        LinearLayout group = new LinearLayout(getContext());
        scroller.addView(group, WRAP, WRAP);
        body.addView(scroller, MATCH, WRAP);
        return group;
    }

    private void toggle(LinearLayout parent, String title, boolean on, Consumer<Boolean> update) {
        Switch control = new Switch(getContext());
        control.setContentDescription(title);
        control.setChecked(on);
        control.setMinHeight(dp(48));
        int[][] states = {{android.R.attr.state_checked}, {}};
        control.setThumbTintList(new ColorStateList(states, new int[]{accent, secondary}));
        control.setTrackTintList(new ColorStateList(states, new int[]{mix(bg, accent, .45f), line}));
        control.setOnCheckedChangeListener((v, value) -> {
            HapticSoundEngine.sessionSelected(getContext());
            update.accept(value);
        });
        parent.addView(control, WRAP, WRAP);
    }

    private EditText input(String hint, String value, boolean multi, Consumer<String> update) {
        EditText edit = new EditText(getContext());
        edit.setTextSize(15); edit.setTextColor(ink); edit.setHintTextColor(secondary);
        edit.setHint(hint); edit.setSingleLine(!multi);
        edit.setFilters(new InputFilter[]{new InputFilter.LengthFilter(multi ? 8192 : 256)});
        edit.setPadding(dp(12), dp(11), dp(12), dp(11));
        edit.setBackground(round(surface, true));
        edit.setText(value);
        edit.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) { update.accept(s.toString()); }
            public void afterTextChanged(Editable e) {}
        });
        body.addView(edit, MATCH, WRAP);
        return edit;
    }

    /** 列表与网格的轻量缩略图：有图加载真实采样图，无图绘制迷你卡片缩影。 */
    private final class ThumbView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final Paint dashPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Rect srcRect = new Rect();
        private final RectF dstRect = new RectF();
        private final RectF cardRect = new RectF();
        private final android.graphics.Path clipPath = new android.graphics.Path();
        private final android.graphics.Path linePath = new android.graphics.Path();
        private final String url, tag, template, ornament;

        ThumbView(JSONObject item) {
            super(PaperManager.this.getContext());
            url = PaperCatalog.thumbUrlOf(item);
            template = item == null ? "" : item.optString("template");
            ornament = item == null ? "" : item.optString("ornament");
            tag = item == null ? "＋" : PaperCatalog.categoryOf(template);
            setContentDescription(item == null ? "缩略图" : item.optString("name"));
        }

        ThumbView(String url, String tag) {
            super(PaperManager.this.getContext());
            this.url = url == null ? "" : url;
            this.tag = tag == null ? "" : tag;
            this.template = "";
            this.ornament = "";
        }

        private void drawLine(Canvas canvas, float x1, float y1, float x2, float y2, int color, float stroke) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(stroke);
            paint.setColor(color);
            canvas.drawLine(x1, y1, x2, y2, paint);
        }

        private void drawCardMini(Canvas canvas, float w, float h) {
            float m = Math.max(dp(4), Math.min(w, h) * 0.12f);
            float cw = w - m * 2, ch = h - m * 2;
            float cx = w * 0.5f, cy = h * 0.5f;
            float s = Math.max(1f, dp(1) * 0.85f);
            int paper = dark ? 0xff2f2a25 : 0xfffaf3e2;
            int rule = dark ? 0xff7e6c58 : 0xffb8a07a;
            int inkLine = dark ? 0xffc7bba8 : 0xff4c5957;
            int red = dark ? 0xffd2725e : 0xff9c3526;
            int spine = dark ? 0xff3b524d : 0xff214641;
            cardRect.set(m, m, w - m, h - m);
            switch (template) {
                case "letter":
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(paper);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s);
                    paint.setColor(rule);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    linePath.reset();
                    linePath.moveTo(m, m + dp(1));
                    linePath.lineTo(cx, cy + dp(2));
                    linePath.lineTo(w - m, m + dp(1));
                    canvas.drawPath(linePath, paint);
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(red);
                    canvas.drawCircle(cx, cy + dp(2), Math.max(dp(3), ch * 0.13f), paint);
                    break;
                case "ticket": {
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(paper);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s);
                    paint.setColor(rule);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    float splitX = m + cw * 0.72f;
                    dashPaint.setStyle(Paint.Style.STROKE);
                    dashPaint.setStrokeWidth(s);
                    dashPaint.setColor(rule);
                    dashPaint.setPathEffect(new android.graphics.DashPathEffect(new float[]{dp(2), dp(2)}, 0));
                    linePath.reset();
                    linePath.moveTo(splitX, m + dp(1));
                    linePath.lineTo(splitX, h - m - dp(1));
                    canvas.drawPath(linePath, dashPaint);
                    dashPaint.setPathEffect(null);
                    drawLine(canvas, m + dp(4), cy - dp(4), splitX - dp(4), cy - dp(4), inkLine, s * 1.4f);
                    drawLine(canvas, m + dp(4), cy + dp(1), splitX - dp(8), cy + dp(1), rule, s);
                    drawLine(canvas, m + dp(4), cy + dp(6), splitX - dp(6), cy + dp(6), rule, s);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s * 1.2f);
                    paint.setColor(red);
                    canvas.drawCircle(splitX + (w - m - splitX) * 0.5f, cy, Math.max(dp(3), cw * 0.08f), paint);
                    break;
                }
                case "telegram":
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(paper);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s);
                    paint.setColor(rule);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    drawLine(canvas, m + dp(4), m + ch * 0.25f, w - m - dp(4), m + ch * 0.25f, inkLine, s * 1.2f);
                    drawLine(canvas, m + dp(4), m + ch * 0.42f, cx + dp(2), m + ch * 0.42f, rule, s);
                    canvas.save();
                    canvas.rotate(-5f, cx, cy + ch * 0.14f);
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(dark ? 0xff191f24 : 0xff232b2d);
                    cardRect.set(m - dp(1), cy + ch * 0.04f, w - m + dp(1), cy + ch * 0.28f);
                    canvas.drawRect(cardRect, paint);
                    canvas.restore();
                    break;
                case "map":
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(dark ? 0xff3b3227 : 0xfff0dfbc);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s);
                    paint.setColor(rule);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    drawLine(canvas, m + cw * 0.33f, m, m + cw * 0.33f, h - m, rule, s * 0.7f);
                    drawLine(canvas, m + cw * 0.67f, m, m + cw * 0.67f, h - m, rule, s * 0.7f);
                    drawLine(canvas, m, cy, w - m, cy, rule, s * 0.7f);
                    dashPaint.setStyle(Paint.Style.STROKE);
                    dashPaint.setStrokeWidth(s * 1.3f);
                    dashPaint.setColor(red);
                    dashPaint.setPathEffect(new android.graphics.DashPathEffect(new float[]{dp(2), dp(2)}, 0));
                    linePath.reset();
                    linePath.moveTo(m + cw * 0.22f, h - m - ch * 0.24f);
                    linePath.lineTo(cx, cy - ch * 0.05f);
                    linePath.lineTo(w - m - cw * 0.22f, m + ch * 0.26f);
                    canvas.drawPath(linePath, dashPaint);
                    dashPaint.setPathEffect(null);
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(red);
                    canvas.drawCircle(m + cw * 0.22f, h - m - ch * 0.24f, dp(2), paint);
                    canvas.drawCircle(cx, cy - ch * 0.05f, dp(2), paint);
                    canvas.drawCircle(w - m - cw * 0.22f, m + ch * 0.26f, dp(2), paint);
                    break;
                case "diary":
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(paper);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    paint.setColor(spine);
                    cardRect.set(m, m, m + cw * 0.24f, h - m);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    cardRect.set(m, m, w - m, h - m);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s);
                    paint.setColor(rule);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    for (int i = 1; i <= 3; i++) {
                        float ly = m + ch * (0.24f * i);
                        drawLine(canvas, m + cw * 0.34f, ly, w - m - dp(4), ly, rule, s);
                    }
                    break;
                case "vitals":
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s * 2);
                    paint.setColor(inkLine);
                    canvas.drawRoundRect(cardRect, dp(3), dp(3), paint);
                    linePath.reset();
                    linePath.moveTo(m + dp(4), cy);
                    linePath.lineTo(cx - dp(7), cy);
                    linePath.lineTo(cx - dp(3), cy - dp(10));
                    linePath.lineTo(cx + dp(2), cy + dp(9));
                    linePath.lineTo(cx + dp(6), cy);
                    linePath.lineTo(w - m - dp(4), cy);
                    paint.setColor(red);
                    canvas.drawPath(linePath, paint);
                    break;
                case "postcard":
                case "archive":
                case "newspaper":
                case "scroll":
                case "receipt":
                case "phone": {
                    boolean phone = "phone".equals(template);
                    boolean scroll = "scroll".equals(template);
                    if (phone || scroll || "receipt".equals(template)) {
                        cardRect.inset((cw - ch * (phone ? .55f : .8f)) / 2, 0);
                    }
                    float left = cardRect.left, right = cardRect.right;
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(paper);
                    canvas.drawRoundRect(cardRect, dp(3), dp(3), paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(phone ? 2 * s : s);
                    paint.setColor(inkLine);
                    canvas.drawRoundRect(cardRect, dp(3), dp(3), paint);
                    if ("postcard".equals(template) || "archive".equals(template)) {
                        drawLine(canvas, cx, m + dp(4), cx, h - m - dp(4), rule, s);
                        drawLine(canvas, right - dp(12), m + dp(8), right - dp(4), m + dp(8), red, dp(7));
                        right = cx;
                    } else if (scroll) {
                        drawLine(canvas, left - dp(3), m, right + dp(3), m, rule, dp(4));
                        drawLine(canvas, left - dp(3), h - m, right + dp(3), h - m, rule, dp(4));
                    } else if (phone) {
                        drawLine(canvas, cx - dp(3), h - m - dp(4), cx + dp(3), h - m - dp(4), inkLine, s);
                    } else if ("newspaper".equals(template)) {
                        drawLine(canvas, cx, cy - dp(3), cx, h - m - dp(4), rule, 3 * s);
                    }
                    drawLine(canvas, left + dp(4), cy - dp(8), right - dp(4), cy - dp(8), red, 3 * s);
                    drawLine(canvas, left + dp(4), cy, right - dp(4), cy, inkLine, s);
                    drawLine(canvas, left + dp(4), cy + dp(5), right - dp(7), cy + dp(5), rule, s);
                    break;
                }
                case "watch": {
                    float radius = ch * .4f;
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setColor(inkLine);
                    paint.setStrokeWidth(2 * s);
                    canvas.drawCircle(cx, cy + s, radius, paint);
                    drawLine(canvas, cx, cy - radius, cx, m, rule, 4 * s);
                    drawLine(canvas, cx, cy, cx, cy - radius * .65f, red, 2 * s);
                    drawLine(canvas, cx, cy, cx + radius * .55f, cy + radius * .25f, inkLine, 2 * s);
                    break;
                }
                case "tarot":
                    cardRect.inset((cw - ch * .7f) / 2, 0);
                    // fall through
                case "widget":
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(paper);
                    canvas.drawRoundRect(cardRect, dp(3), dp(3), paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s);
                    paint.setColor(accent);
                    canvas.drawRoundRect(cardRect, dp(3), dp(3), paint);
                    cardRect.inset(dp(2), dp(2));
                    paint.setStrokeWidth(s * 0.7f);
                    paint.setColor(rule);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    float starR = Math.max(dp(4), Math.min(cw, ch) * 0.22f);
                    linePath.reset();
                    linePath.moveTo(cx, cy - starR);
                    linePath.lineTo(cx + starR * 0.28f, cy - starR * 0.28f);
                    linePath.lineTo(cx + starR, cy);
                    linePath.lineTo(cx + starR * 0.28f, cy + starR * 0.28f);
                    linePath.lineTo(cx, cy + starR);
                    linePath.lineTo(cx - starR * 0.28f, cy + starR * 0.28f);
                    linePath.lineTo(cx - starR, cy);
                    linePath.lineTo(cx - starR * 0.28f, cy - starR * 0.28f);
                    linePath.close();
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(accent);
                    canvas.drawPath(linePath, paint);
                    break;
                case "note":
                    canvas.save();
                    canvas.rotate(-4f, cx, cy);
                    cardRect.set(m + dp(2), m + dp(1), w - m - dp(2), h - m - dp(1));
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(dark ? 0xff463b2a : 0xfff7e3a8);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(s);
                    paint.setColor(rule);
                    canvas.drawRoundRect(cardRect, dp(2), dp(2), paint);
                    drawLine(canvas, m + dp(7), cy - dp(4), w - m - dp(7), cy - dp(4), inkLine, s * 1.2f);
                    drawLine(canvas, m + dp(7), cy + dp(2), w - m - dp(12), cy + dp(2), rule, s);
                    canvas.restore();
                    break;
                case "quote":
                    drawLine(canvas, m + dp(4), m + dp(2), m + dp(4), h - m - dp(2), accent, dp(2));
                    drawLine(canvas, m + dp(10), cy - dp(6), w - m - dp(4), cy - dp(6), inkLine, s * 1.6f);
                    drawLine(canvas, m + dp(10), cy, w - m - dp(8), cy, inkLine, s * 1.4f);
                    drawLine(canvas, w - m - cw * 0.32f, cy + dp(8), w - m - dp(4), cy + dp(8), rule, s * 1.2f);
                    break;
                case "divider":
                    drawLine(canvas, m, cy, cx - dp(6), cy, rule, s * 1.2f);
                    drawLine(canvas, cx + dp(6), cy, w - m, cy, rule, s * 1.2f);
                    if ("wave".equals(ornament)) {
                        paint.setStyle(Paint.Style.STROKE);
                        paint.setStrokeWidth(s * 1.2f);
                        paint.setColor(inkLine);
                        linePath.reset();
                        linePath.moveTo(cx - dp(5), cy);
                        linePath.quadTo(cx - dp(5) * 0.5f, cy - dp(3), cx, cy);
                        linePath.quadTo(cx + dp(5) * 0.5f, cy + dp(3), cx + dp(5), cy);
                        canvas.drawPath(linePath, paint);
                    } else {
                        paint.setStyle(Paint.Style.FILL);
                        paint.setColor(accent);
                        linePath.reset();
                        linePath.moveTo(cx, cy - dp(4));
                        linePath.lineTo(cx + dp(4), cy);
                        linePath.lineTo(cx, cy + dp(4));
                        linePath.lineTo(cx - dp(4), cy);
                        linePath.close();
                        canvas.drawPath(linePath, paint);
                    }
                    break;
                case "chapter":
                    drawLine(canvas, m, m + dp(4), m + cw * 0.38f, m + dp(4), red, s * 1.5f);
                    drawLine(canvas, m, cy, w - m - dp(4), cy, inkLine, dp(3));
                    drawLine(canvas, m, h - m - dp(5), m + cw * 0.62f, h - m - dp(5), rule, s * 1.3f);
                    break;
                case "aside":
                    drawLine(canvas, m, m + dp(3), w - m, m + dp(3), rule, s);
                    drawLine(canvas, m, h - m - dp(3), w - m, h - m - dp(3), rule, s);
                    drawLine(canvas, m, cy - dp(5), m + cw * 0.44f, cy - dp(5), inkLine, s * 1.8f);
                    drawLine(canvas, m, cy + dp(1), w - m, cy + dp(1), rule, s);
                    drawLine(canvas, m, cy + dp(6), w - m - dp(8), cy + dp(6), rule, s);
                    break;
                case "dropcap":
                    paint.setColor(ink);
                    paint.setTextSize(dp(17));
                    paint.setTextAlign(Paint.Align.LEFT);
                    paint.setTypeface(Typeface.SERIF);
                    canvas.drawText("雾", m + dp(1), m + dp(16), paint);
                    drawLine(canvas, m + dp(20), m + dp(6), w - m, m + dp(6), rule, s * 1.2f);
                    drawLine(canvas, m + dp(20), m + dp(13), w - m - dp(4), m + dp(13), rule, s * 1.2f);
                    drawLine(canvas, m, h - m - dp(5), w - m, h - m - dp(5), rule, s * 1.2f);
                    break;
                default:
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(secondary);
                    paint.setTextSize(dp(11));
                    paint.setTextAlign(Paint.Align.CENTER);
                    paint.setTypeface(Typeface.DEFAULT_BOLD);
                    Paint.FontMetrics fm = paint.getFontMetrics();
                    canvas.drawText(tag, w / 2f, h / 2f - (fm.ascent + fm.descent) / 2f, paint);
                    break;
            }
        }

        @Override protected void onDraw(Canvas canvas) {
            float w = getWidth(), h = getHeight(), r = dp(6);
            dstRect.set(1, 1, w - 1, h - 1);
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(surface);
            canvas.drawRoundRect(dstRect, r, r, paint);
            Bitmap bmp = url.isEmpty() ? null : model.thumb(url, this);
            if (bmp != null) {
                int bw = bmp.getWidth(), bh = bmp.getHeight();
                float s = Math.max(w / bw, h / bh);
                int dx = Math.max(0, (bw - Math.round(w / s)) / 2);
                int dy = Math.max(0, (bh - Math.round(h / s)) / 2);
                srcRect.set(dx, dy, bw - dx, bh - dy);
                canvas.save();
                clipPath.reset();
                clipPath.addRoundRect(dstRect, r, r, android.graphics.Path.Direction.CW);
                canvas.clipPath(clipPath);
                canvas.drawBitmap(bmp, srcRect, dstRect, paint);
                canvas.restore();
            } else if (!template.isEmpty()) {
                drawCardMini(canvas, w, h);
            } else {
                paint.setColor(secondary);
                paint.setTextSize(dp(11));
                paint.setTextAlign(Paint.Align.CENTER);
                paint.setTypeface(Typeface.DEFAULT_BOLD);
                Paint.FontMetrics fm = paint.getFontMetrics();
                canvas.drawText(tag, w / 2f, h / 2f - (fm.ascent + fm.descent) / 2f, paint);
            }
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(Math.max(1, dp(1)));
            paint.setColor(line);
            canvas.drawRoundRect(dstRect, r, r, paint);
        }
    }

    private void home() {
        page("纸上剧场", "预览", () -> push(this::preview));
        if (!card.isEmpty()) label(body, "当前人物卡 · " + card, 13, secondary, false);
        List<String> dup = model.conflicts();
        if (!dup.isEmpty()) label(body, "触发词重复，请只选择一项：" + String.join("、", dup), 13, 0xffcc5145, false);
        for (String issue : model.issues) label(body, issue, 13, 0xffcc5145, false);
        section("基础设置");
        LinearLayout settings = row(body);
        expand(label(settings, "启用纸上剧场", 15, ink, false));
        toggle(settings, "启用纸上剧场", model.enabled, on -> { model.enabled = on; change(); });
        rule(body);
        String prompt = model.prompt();
        LinearLayout stats = row(body);
        expand(label(stats, "提示词占用", 14, secondary, false));
        label(stats, "约 " + Math.round(prompt.length() * .7) + " tokens", 14, secondary, false);
        section("组件包");
        for (JSONObject pack : model.groups) {
            String packId = pack.optString("id");
            String name = pack.optString("name");
            List<JSONObject> items = model.itemsOf(pack);
            int total = items.size(), count = 0;
            JSONObject first = null;
            for (JSONObject p : items) {
                if (first == null && !PaperCatalog.thumbUrlOf(p).isEmpty()) first = p;
                if (model.selected.contains(p.optString("key"))) count++;
            }
            if (first == null && !items.isEmpty()) first = items.get(0);
            LinearLayout row = row(body);
            row.setPadding(0, dp(6), 0, dp(6));
            LinearLayout link = row(row);
            expand(link);
            link.addView(new ThumbView(first), dp(62), dp(48));
            LinearLayout info = vertical();
            info.setPadding(dp(10), 0, 0, 0);
            link.addView(info); expand(info);
            label(info, name, 15, ink, true);
            label(info, count + " / " + total + " 个组件", 13, secondary, false);
            Runnable open = () -> {
                filter = search = "";
                push(() -> packPage(packId));
            };
            click(link, open);
            toggle(row, name, !model.off.contains(packId), on -> {
                if (on) model.off.remove(packId);
                else model.off.add(packId);
                change();
            });
            button(row, "›", open).setTextSize(22);
            rule(body);
        }
        int activeCount = model.count();
        section((model.enabled ? "本卡已启用组件  " : "本卡已选组件  ") + activeCount);
        if (!model.enabled) label(body, "开启后，模型可在正文里使用这些组件。关闭时仍可阅读原文。", 14, secondary, false);
        if (activeCount == 0) label(body, "点开组件包，选择适合这张卡的组件。", 14, secondary, false);
        int i = 0;
        LinearLayout grid = null;
        for (JSONObject p : model.allItems()) if (model.active(p)) {
            if (i++ % 3 == 0) grid = row(body);
            LinearLayout tile = vertical();
            grid.addView(tile); expand(tile);
            tile.setGravity(Gravity.CENTER);
            tile.setPadding(dp(5), dp(6), dp(5), dp(6));
            tile.addView(new ThumbView(p), MATCH, dp(48));
            label(tile, p.optString("name"), 13, ink, false).setSingleLine();
            click(tile, () -> edit(p));
        }
        if (grid != null) while (i++ % 3 != 0) { View v = new View(getContext()); grid.addView(v); expand(v); }
        createButton();
        gap(body, 10);
        TextView show = button(body, "发给模型的提示词    " + (promptExpanded ? "⌃" : "⌄"), () -> {
            promptExpanded = !promptExpanded;
            top().y = scroll.getScrollY();
            home();
        });
        show.setPadding(0, 0, 0, 0);
        if (promptExpanded) label(body, prompt.isEmpty() ? "当前不会附加组件说明" : prompt, 14, secondary, false).setTextIsSelectable(true);
    }

    private void createButton() {
        gap(body, 12);
        TextView create = button(body, "＋  新建组件", () -> edit(null));
        create.setBackground(round(tint, false));
        create.setLayoutParams(new LinearLayout.LayoutParams(MATCH, dp(48)));
    }

    private void packPage(String packId) {
        JSONObject pack = model.findGroup(packId);
        if (pack == null) { pop(); return; }
        page(pack.optString("name"), "预览", () -> push(this::preview));
        boolean packEnabled = !model.off.contains(packId);
        LinearLayout header = row(body);
        expand(label(header, "启用组件包", 15, ink, true));
        toggle(header, "启用组件包", packEnabled, on -> {
            if (on) model.off.remove(packId);
            else model.off.add(packId);
            change();
        });
        label(body, packEnabled ? pack.optString("desc", "开启后本卡可选组件会进入提示词。") : "已关闭，保留包内的勾选。", 13, secondary, false);
        gap(body, 8);
        LinearLayout results = vertical();
        input("搜索名称、触发词或别名", search, false, s -> { search = s; results(packId, results); });
        LinearLayout tabs = strip();
        List<JSONObject> all = model.itemsOf(pack);
        List<String> tabList = new ArrayList<>();
        tabList.add("");
        for (String cat : PaperCatalog.CATEGORIES) {
            boolean has = false;
            for (JSONObject p : all) if (cat.equals(PaperCatalog.categoryOf(p.optString("template")))) { has = true; break; }
            if (has) tabList.add(cat);
        }
        if (tabList.size() > 2) {
            for (String cat : tabList) {
                TextView tab = button(tabs, cat.isEmpty() ? "全部" : cat, () -> { filter = cat; packPage(packId); });
                if (filter.equals(cat)) tab.setBackground(round(tint, false));
            }
        }
        body.addView(results, MATCH, WRAP);
        results(packId, results);
        if ("custom".equals(packId)) createButton();
    }

    private void results(String packId, LinearLayout group) {
        group.removeAllViews();
        JSONObject pack = model.findGroup(packId);
        if (pack == null) return;
        List<JSONObject> matches = new ArrayList<>();
        String q = search.trim();
        for (JSONObject p : model.itemsOf(pack)) {
            if (!filter.isEmpty() && !filter.equals(PaperCatalog.categoryOf(p.optString("template")))) continue;
            if (!q.isEmpty()) {
                String hay = p.optString("name") + p.optString("trigger") + String.join("", PaperCatalog.stringList(p.optJSONArray("aliases")));
                if (!hay.contains(q)) continue;
            }
            matches.add(p);
        }
        if (matches.isEmpty()) { label(group, "没有匹配的组件", 14, secondary, false); return; }
        boolean all = matches.stream().allMatch(p -> model.selected.contains(p.optString("key")));
        LinearLayout actions = row(group);
        expand(label(actions, "共 " + matches.size() + " 个组件", 14, secondary, false));
        button(actions, all ? "全不选" : "全选", () -> {
            for (JSONObject p : matches) select(p.optString("key"), !all);
            commit();
            results(packId, group);
        });
        for (JSONObject p : matches) {
            rule(group);
            String key = p.optString("key");
            boolean isDropcap = "dropcap".equals(p.optString("template"));
            LinearLayout entry = row(group);
            CheckBox box = new CheckBox(getContext());
            box.setContentDescription("选择" + p.optString("name"));
            box.setChecked(model.selected.contains(key));
            box.setButtonTintList(ColorStateList.valueOf(accent));
            box.setOnCheckedChangeListener((v, on) -> { select(key, on); commit(); results(packId, group); });
            entry.addView(box, dp(42), dp(60));
            ThumbView image = new ThumbView(p);
            entry.addView(image, dp(70), dp(58));
            if (!isDropcap) click(image, () -> quickPreview(p));
            LinearLayout text = vertical();
            entry.addView(text); expand(text);
            text.setPadding(dp(10), dp(5), 0, dp(5));
            label(text, p.optString("name"), 15, ink, true);
            label(text, PaperCatalog.syntax(p), 12, secondary, false);
            if (!isDropcap) {
                click(text, () -> edit(p));
                button(entry, "编辑", () -> edit(p));
            }
        }
    }

    private void quickPreview(JSONObject item) {
        PaperPreviewWebView view = new PaperPreviewWebView(getContext(), model.baseUrl);
        view.setSurfaceBackground(dark ? 0xff231f1d : 0xfffaf6ec);
        JSONObject payload = new JSONObject();
        put(payload, "type", "render");
        put(payload, "readingMode", "book");
        put(payload, "dark", dark);
        put(payload, "reduced", model.reduced);
        put(payload, "catalog", model.toSingleItemPreviewCatalog(item));
        put(payload, "text", PaperCatalog.sample(item));
        put(payload, "plain", false);
        put(payload, "streaming", false);
        view.render(payload);
        ScrollView scroller = new ScrollView(getContext());
        scroller.setClipToPadding(false);
        scroller.setPadding(dp(8), dp(6), dp(8), dp(6));
        scroller.addView(view, MATCH, WRAP);
        AlertDialog dialog = new AlertDialog.Builder(getContext())
                .setTitle(item.optString("name"))
                .setView(scroller)
                .setPositiveButton("关闭", null)
                .create();
        dialog.setOnDismissListener(d -> view.dispose());
        dialog.show();
    }

    private void select(String key, boolean selected) {
        if (selected) model.selected.add(key);
        else model.selected.remove(key);
    }

    void receiveImage(Uri uri) {
        Consumer<JSONObject> result = imageResult;
        if (result == null) return;
        model.importImage(uri, info -> {
            if (isShowing() && result == imageResult) result.accept(info);
        });
    }

    void receiveRive(Uri uri) {
        Consumer<JSONObject> result = riveResult;
        if (result == null) return;
        model.importRive(uri, info -> {
            if (isShowing() && result == riveResult) result.accept(info);
        });
    }

    private JSONObject findTemplateSource(String template) {
        for (JSONObject item : model.allItems()) {
            if (template.equals(item.optString("template")) && !"dropcap".equals(template)) return item;
        }
        return null;
    }

    private void edit(JSONObject original) {
        JSONObject draft;
        if (original == null) {
            JSONObject base = findTemplateSource("scene");
            if (base == null) {
                for (JSONObject item : model.allItems()) {
                    if (!"dropcap".equals(item.optString("template"))) { base = item; break; }
                }
            }
            if (base == null) return;
            draft = PaperCatalog.emptyEditCopy(base);
            put(draft, "id", "c-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
            put(draft, "group", "custom");
            put(draft, "key", "custom/" + draft.optString("id"));
            put(draft, "name", "");
            put(draft, "trigger", "");
            put(draft, "note", "");
            put(draft, "aliases", new JSONArray());
            draft.remove("coverDigest");
            draft.remove("animationDigest");
            draft.remove("coverSrc");
            draft.remove("hasRive");
        } else {
            draft = PaperCatalog.emptyEditCopy(original);
        }
        push(() -> editor(original, draft));
    }

    private JSONObject buildPreviewPayload(JSONObject draft, boolean creating) {
        String template = draft.optString("template");
        String trigger = draft.optString("trigger").trim();
        if (trigger.isEmpty()) trigger = draft.optString("name").trim();
        if (trigger.isEmpty()) trigger = "预览";

        JSONObject item = new JSONObject();
        String key = creating ? "custom/preview" : draft.optString("key");
        put(item, "id", draft.optString("id", "preview"));
        put(item, "group", creating ? "custom" : draft.optString("group"));
        put(item, "key", key);
        put(item, "template", template);
        put(item, "name", draft.optString("name").trim().isEmpty() ? "未命名组件" : draft.optString("name").trim());
        put(item, "trigger", trigger);
        put(item, "aliases", new JSONArray());
        put(item, "note", draft.optString("note"));
        JSONArray sample = draft.optJSONArray("sample") != null ? new JSONArray(PaperCatalog.stringList(draft.optJSONArray("sample"))) : new JSONArray();
        put(item, "sample", sample);

        JSONObject uploads = new JSONObject();
        if ("widget".equals(template)) {
            if (!draft.optString("widgetId").isEmpty()) put(item, "widgetId", draft.optString("widgetId"));
            if (draft.has("widgetVersion")) put(item, "widgetVersion", draft.optInt("widgetVersion", 1));
            if (draft.optJSONArray("fieldNames") != null) put(item, "fieldNames", draft.optJSONArray("fieldNames"));
            if (draft.has("minFields")) put(item, "minFields", draft.optInt("minFields", 1));
            if (draft.optJSONArray("skinPresets") != null) put(item, "skinPresets", draft.optJSONArray("skinPresets"));
            if (draft.optJSONObject("textures") != null) put(item, "textures", PaperCatalog.copy(draft.optJSONObject("textures")));
            if (draft.optJSONArray("textureSlots") != null) put(item, "textureSlots", draft.optJSONArray("textureSlots"));
        }
        if (PaperCatalog.supportsSkin(template)) {
            put(item, "skin", draft.optString("skin", "vintage-cream"));
            if (!draft.optString("emblem").isEmpty()) put(item, "emblem", draft.optString("emblem"));
            if (draft.optJSONObject("labels") != null) put(item, "labels", PaperCatalog.copy(draft.optJSONObject("labels")));
            if (draft.optJSONArray("pins") != null) put(item, "pins", draft.optJSONArray("pins"));
        }
        if (draft.has("coverUpload")) {
            JSONObject img = new JSONObject();
            put(img, "name", sample.length() > 0 ? sample.optString(0) : item.optString("name"));
            put(img, "alt", item.optString("name"));
            put(img, "width", draft.optInt("coverWidth", 800));
            put(img, "height", draft.optInt("coverHeight", 500));
            put(img, "focus", new JSONArray(java.util.Arrays.asList(0.5, 0.5)));
            put(img, "src", "upload:cover");
            put(item, "image", img);
            JSONObject up = new JSONObject();
            put(up, "data", draft.optString("coverUpload"));
            put(up, "mime", draft.optString("coverMime", "image/webp"));
            put(uploads, "cover", up);
        } else if (!draft.optString("coverSrc").isEmpty() && !draft.optString("coverDigest").isEmpty()) {
            JSONObject img = new JSONObject();
            put(img, "name", sample.length() > 0 ? sample.optString(0) : item.optString("name"));
            put(img, "alt", item.optString("name"));
            put(img, "width", 800);
            put(img, "height", 500);
            put(img, "focus", new JSONArray(java.util.Arrays.asList(0.5, 0.5)));
            put(img, "src", draft.optString("coverSrc"));
            put(item, "image", img);
        } else if (PaperCatalog.usesArtList(template)) {
            JSONArray artList = new JSONArray();
            List<String> artIds = PaperCatalog.stringList(draft.optJSONArray("artIds"));
            for (String id : artIds) {
                JSONObject a = model.findArt(id);
                if (a != null) artList.put(a);
            }
            if (artList.length() == 0 && !model.art.isEmpty()) artList.put(model.art.get(0));
            put(item, "art", artList);
            if (artList.length() > 0) {
                String cur = sample.optString(0);
                boolean matched = false;
                for (int i = 0; i < artList.length(); i++) {
                    JSONObject a = artList.optJSONObject(i);
                    if (a != null && cur.equals(a.optString("name"))) { matched = true; break; }
                }
                if (!matched && artList.optJSONObject(0) != null) {
                    try { sample.put(0, artList.optJSONObject(0).optString("name")); } catch (JSONException ignored) {}
                }
            }
        } else if (PaperCatalog.usesFixedImage(template)) {
            String imageId = draft.optString("imageId");
            if (!imageId.isEmpty()) {
                JSONObject a = model.findArt(imageId);
                if (a != null) put(item, "image", a);
            }
        }

        if (draft.has("riveUpload")) {
            put(item, "rive", "upload:rive");
            put(item, "effect", "rive");
            JSONObject up = new JSONObject();
            put(up, "data", draft.optString("riveUpload"));
            put(up, "mime", draft.optString("riveMime", "application/octet-stream"));
            put(uploads, "rive", up);
        } else if (PaperCatalog.supportsEffects(template)) {
            String eff = draft.optString("effect", "still");
            if ("rive".equals(eff) && !draft.optBoolean("hasRive")) eff = "still";
            put(item, "effect", eff);
        }

        JSONObject overrides = new JSONObject();
        if (!item.optString("effect").isEmpty()) put(overrides, key, item.optString("effect"));
        JSONObject grp = new JSONObject();
        put(grp, "id", item.optString("group"));
        put(grp, "name", "预览");
        put(grp, "items", new JSONArray().put(item));
        JSONObject cat = new JSONObject();
        put(cat, "enabled", true);
        put(cat, "selected", new JSONArray().put(key));
        put(cat, "off", new JSONArray());
        put(cat, "overrides", overrides);
        put(cat, "groups", new JSONArray().put(grp));

        JSONObject payload = new JSONObject();
        put(payload, "type", "render");
        put(payload, "readingMode", "book");
        put(payload, "dark", dark);
        put(payload, "reduced", model.reduced);
        put(payload, "catalog", cat);
        put(payload, "text", PaperCatalog.sample(item));
        put(payload, "plain", false);
        put(payload, "streaming", false);
        if (uploads.length() > 0) put(payload, "uploads", uploads);
        return payload;
    }

    private void editor(JSONObject original, JSONObject draft) {
        boolean creating = original == null;
        page(creating ? "新建组件" : "编辑组件", "保存", () -> applyDraft.run());
        PaperPreviewWebView previewView = new PaperPreviewWebView(getContext(), model.baseUrl);
        previewView.setSurfaceBackground(dark ? 0xff231f1d : 0xfffaf6ec);
        activePreview = previewView;
        gap(body, 10);
        body.addView(previewView, MATCH, WRAP);
        TextView syntax = label(body, "", 13, secondary, false);
        Runnable refresh = () -> {
            String trigger = draft.optString("trigger").trim();
            if (creating && trigger.isEmpty()) trigger = draft.optString("name").trim();
            JSONObject copy = PaperCatalog.copy(draft);
            put(copy, "trigger", trigger.isEmpty() ? "触发词" : trigger);
            syntax.setText(PaperCatalog.syntax(copy));
            previewView.render(buildPreviewPayload(draft, creating));
        };
        refresh.run();

        String template = draft.optString("template");
        if (creating) {
            section("显示样式");
            LinearLayout types = strip();
            for (String tpl : PaperCatalog.TEMPLATE_ORDER) {
                JSONObject src = findTemplateSource(tpl);
                if (src == null) continue;
                TextView choice = button(types, src.optString("name"), () -> {
                    put(draft, "base", src.optString("id"));
                    put(draft, "template", tpl);
                    put(draft, "sample", new JSONArray(PaperCatalog.stringList(src.optJSONArray("sample"))));
                    if (src.optJSONArray("artIds") != null)
                        put(draft, "artIds", new JSONArray(PaperCatalog.stringList(src.optJSONArray("artIds"))));
                    else draft.remove("artIds");
                    put(draft, "imageId", src.optString("imageId"));
                    draft.remove("coverUpload");
                    draft.remove("coverDigest");
                    draft.remove("coverSrc");
                    draft.remove("riveUpload");
                    draft.remove("animationDigest");
                    draft.remove("hasRive");
                    put(draft, "effect", src.optString("effect", "still"));
                    if (PaperCatalog.supportsSkin(tpl)) put(draft, "skin", src.optString("skin", "vintage-cream"));
                    else draft.remove("skin");
                    top().y = 0;
                    editor(null, draft);
                });
                if (tpl.equals(template)) choice.setBackground(round(tint, false));
            }
        }

        if (PaperCatalog.supportsSkin(template)) {
            section("默认材质风格");
            Spinner skinSpinner = new Spinner(getContext());
            String[] materials = PaperCatalog.skinLabels(template);
            String[] keys = materials == PaperCatalog.SKIN_LABELS ? PaperCatalog.SKIN_KEYS : materials;
            ArrayAdapter<String> skinAdapter = new ArrayAdapter<>(getContext(), android.R.layout.simple_spinner_dropdown_item, materials);
            skinSpinner.setAdapter(skinAdapter);
            int curSkin = 0;
            String wantSkin = draft.optString("skin", "vintage-cream");
            for (int i = 0; i < keys.length; i++) {
                if (keys[i].equals(wantSkin)) { curSkin = i; break; }
            }
            skinSpinner.setSelection(curSkin);
            skinSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                public void onItemSelected(AdapterView<?> parent, View view, int pos, long id) {
                    String nextSkin = keys[pos];
                    if (!nextSkin.equals(draft.optString("skin"))) {
                        put(draft, "skin", nextSkin);
                        refresh.run();
                    }
                }
                public void onNothingSelected(AdapterView<?> parent) {}
            });
            body.addView(skinSpinner, MATCH, WRAP);
            label(body, "模型生成时可随剧情自动切换材质、抬头、印章、封条与徽章，此处仅作为默认兜底。", 13, secondary, false);
        }

        if (PaperCatalog.usesArtList(template) || PaperCatalog.usesFixedImage(template)) {
            boolean tarot = "tarot".equals(template);
            section(tarot ? "牌背底图（可选）" : PaperCatalog.supportsSkin(template) && !PaperCatalog.usesArtList(template) ? "表面纹理 / 底图（可选）" : "画面");
            if (tarot) label(body, "选图和上传只改变牌背。正面按牌名匹配 78 张韦特塔罗。", 13, secondary, false);
            boolean hasCustomCover = draft.has("coverUpload") || !draft.optString("coverDigest").isEmpty();
            if (!hasCustomCover) {
                LinearLayout choices = strip();
                if (PaperCatalog.usesFixedImage(template)) {
                    String curImg = draft.optString("imageId");
                    TextView none = button(choices, tarot ? "默认牌背" : "无图", () -> {
                        put(draft, "imageId", "");
                        top().y = scroll.getScrollY();
                        editor(original, draft);
                    });
                    if (curImg.isEmpty()) none.setBackground(round(tint, false));
                    for (JSONObject image : model.art) {
                        String id = image.optString("id");
                        TextView btn = button(choices, image.optString("name"), () -> {
                            put(draft, "imageId", id);
                            top().y = scroll.getScrollY();
                            editor(original, draft);
                        });
                        if (id.equals(curImg)) btn.setBackground(round(tint, false));
                    }
                } else {
                    List<String> selectedIds = new ArrayList<>(PaperCatalog.stringList(draft.optJSONArray("artIds")));
                    for (JSONObject image : model.art) {
                        String id = image.optString("id");
                        String labelName = image.optString("name");
                        TextView btn = button(choices, labelName, () -> {
                            if (selectedIds.contains(id)) {
                                if (selectedIds.size() <= 1) return;
                                selectedIds.remove(id);
                            } else {
                                selectedIds.add(id);
                            }
                            put(draft, "artIds", new JSONArray(selectedIds));
                            top().y = scroll.getScrollY();
                            editor(original, draft);
                        });
                        if (selectedIds.contains(id)) btn.setBackground(round(tint, false));
                    }
                }
            }
            LinearLayout mediaActions = row(body);
            imageResult = info -> {
                put(draft, "coverUpload", info.optString("upload"));
                put(draft, "coverMime", info.optString("mime"));
                put(draft, "coverWidth", info.optInt("width"));
                put(draft, "coverHeight", info.optInt("height"));
                draft.remove("coverDigest");
                draft.remove("coverSrc");
                top().y = scroll.getScrollY();
                editor(original, draft);
            };
            button(mediaActions, "上传图片", () -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try { model.activity.startActivityForResult(intent, PICK_IMAGE); }
                catch (android.content.ActivityNotFoundException error) { notice("未找到系统文件选择器"); }
            });
            if (hasCustomCover) {
                button(mediaActions, "清除上传图", () -> {
                    draft.remove("coverUpload");
                    draft.remove("coverMime");
                    draft.remove("coverDigest");
                    draft.remove("coverSrc");
                    top().y = scroll.getScrollY();
                    editor(original, draft);
                });
            }
        }

        if (PaperCatalog.supportsEffects(template)) {
            section("画面动效");
            boolean canRive = draft.has("riveUpload") || draft.optBoolean("hasRive") || !draft.optString("animationDigest").isEmpty();
            List<String> keys = new ArrayList<>();
            List<String> labels = new ArrayList<>();
            for (int i = 0; i < PaperCatalog.EFFECT_KEYS.length; i++) {
                if ("rive".equals(PaperCatalog.EFFECT_KEYS[i]) && !canRive) continue;
                keys.add(PaperCatalog.EFFECT_KEYS[i]);
                labels.add(PaperCatalog.EFFECT_LABELS[i]);
            }
            Spinner spinner = new Spinner(getContext());
            ArrayAdapter<String> adapter = new ArrayAdapter<>(getContext(), android.R.layout.simple_spinner_dropdown_item, labels);
            spinner.setAdapter(adapter);
            int selectedIdx = Math.max(0, keys.indexOf(draft.optString("effect", "still")));
            spinner.setSelection(selectedIdx);
            spinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                public void onItemSelected(AdapterView<?> parent, View view, int pos, long id) {
                    String nextEff = keys.get(pos);
                    if (!nextEff.equals(draft.optString("effect"))) {
                        put(draft, "effect", nextEff);
                        refresh.run();
                    }
                }
                public void onNothingSelected(AdapterView<?> parent) {}
            });
            body.addView(spinner, MATCH, WRAP);
            LinearLayout riveRow = row(body);
            riveResult = info -> {
                put(draft, "riveUpload", info.optString("upload"));
                put(draft, "riveMime", info.optString("mime"));
                put(draft, "hasRive", true);
                put(draft, "effect", "rive");
                draft.remove("animationDigest");
                top().y = scroll.getScrollY();
                editor(original, draft);
            };
            button(riveRow, "上传 Rive 动画 (.riv)", () -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try { model.activity.startActivityForResult(intent, PICK_RIVE); }
                catch (android.content.ActivityNotFoundException error) { notice("未找到系统文件选择器"); }
            });
            if (canRive) {
                button(riveRow, "清除动画", () -> {
                    draft.remove("riveUpload");
                    draft.remove("animationDigest");
                    draft.remove("hasRive");
                    put(draft, "effect", "still");
                    top().y = scroll.getScrollY();
                    editor(original, draft);
                });
                section("状态机名称");
                input("可选，如 State Machine 1", draft.optString("stateMachine"), false, s -> put(draft, "stateMachine", s));
            }
        }

        section("组件名称");
        input("例如 港口密函", draft.optString("name"), false, s -> { put(draft, "name", s); refresh.run(); });
        section("触发词");
        input(creating ? "留空时使用组件名称" : "例如 密函", draft.optString("trigger"), false, s -> { put(draft, "trigger", s); refresh.run(); });
        section("别名");
        input("多个别名用逗号分隔", String.join("，", PaperCatalog.stringList(draft.optJSONArray("aliases"))), false, s -> {
            LinkedHashSet<String> list = new LinkedHashSet<>();
            for (String value : s.split("[,，、]")) if (!value.trim().isEmpty()) list.add(value.trim());
            put(draft, "aliases", new JSONArray(list));
        });
        section("给模型的使用说明");
        input("什么时候适合使用这个组件", draft.optString("note"), true, s -> put(draft, "note", s)).setMinLines(2);

        if (!creating && original != null) {
            String key = original.optString("key");
            if (model.selected.contains(key)) {
                button(body, "移出本卡", () -> { select(key, false); commit(); pop(); }).setTextColor(0xffcc5145);
            }
            if (original.optBoolean("custom")) {
                button(body, "删除自建组件", () -> {
                    model.custom.removeIf(c -> original.optString("id").equals(c.optString("id")));
                    select(key, false);
                    model.overrides.remove(key);
                    model.rebuildLocalGroups();
                    commit();
                    pop();
                }).setTextColor(0xffcc5145);
            } else if (original.optBoolean("edited")) {
                button(body, "恢复默认设置", () -> {
                    model.edits.remove(key);
                    model.overrides.remove(key);
                    commit();
                    pop();
                });
            }
        }

        applyDraft = () -> {
            String name = draft.optString("name").trim();
            String trigger = draft.optString("trigger").trim();
            if (trigger.isEmpty() && creating) trigger = name;
            if (name.isEmpty() || trigger.isEmpty()) { notice("请填写组件名称和触发词"); return; }
            LinkedHashSet<String> words = new LinkedHashSet<>();
            words.add(trigger);
            for (String alias : PaperCatalog.stringList(draft.optJSONArray("aliases"))) words.add(alias);
            if (!creating && original != null) {
                String oldTrigger = original.optString("trigger");
                if (!oldTrigger.isEmpty()) words.add(oldTrigger);
            }
            for (String word : words) {
                if (word.matches(".*[【】｜|,，、].*")) { notice("触发词和别名不能包含括号或分隔符"); return; }
                JSONObject other = model.lookup(word);
                if (other != null && (creating || !other.optString("key").equals(original.optString("key")))) {
                    notice("「" + word + "」已用于" + other.optString("name"));
                    return;
                }
            }
            words.remove(trigger);
            JSONArray sample = draft.optJSONArray("sample") != null
                    ? new JSONArray(PaperCatalog.stringList(draft.optJSONArray("sample"))) : new JSONArray();
            if (!draft.has("coverUpload") && PaperCatalog.usesArtList(template)) {
                List<String> artIds = PaperCatalog.stringList(draft.optJSONArray("artIds"));
                if (!artIds.isEmpty()) {
                    boolean matched = false;
                    for (String id : artIds) {
                        JSONObject a = model.findArt(id);
                        if (a != null && sample.optString(0).equals(a.optString("name"))) { matched = true; break; }
                    }
                    if (!matched && model.findArt(artIds.get(0)) != null) {
                        try { sample.put(0, model.findArt(artIds.get(0)).optString("name")); } catch (JSONException ignored) {}
                    }
                }
            }
            JSONObject entry = new JSONObject();
            put(entry, "name", name);
            put(entry, "trigger", trigger);
            put(entry, "aliases", new JSONArray(words));
            put(entry, "note", draft.optString("note").replaceAll("[\\r\\n]+", " ").trim());
            put(entry, "sample", sample);
            if (draft.has("coverUpload")) {
                JSONObject c = new JSONObject();
                put(c, "upload", draft.optString("coverUpload"));
                put(entry, "cover", c);
            } else if (!draft.optString("coverDigest").isEmpty()) {
                JSONObject c = new JSONObject();
                put(c, "digest", draft.optString("coverDigest"));
                put(entry, "cover", c);
            } else if (PaperCatalog.usesArtList(template) && draft.optJSONArray("artIds") != null) {
                put(entry, "artIds", draft.optJSONArray("artIds"));
            } else if (PaperCatalog.usesFixedImage(template)) {
                put(entry, "imageId", draft.optString("imageId"));
            }
            if (draft.has("riveUpload")) {
                JSONObject a = new JSONObject();
                put(a, "upload", draft.optString("riveUpload"));
                put(entry, "animation", a);
            } else if (!draft.optString("animationDigest").isEmpty()) {
                JSONObject a = new JSONObject();
                put(a, "digest", draft.optString("animationDigest"));
                put(entry, "animation", a);
            }
            if (!draft.optString("stateMachine").trim().isEmpty())
                put(entry, "stateMachine", draft.optString("stateMachine").trim());
            if (PaperCatalog.supportsEffects(template))
                put(entry, "effect", draft.optString("effect", "still"));
            if (PaperCatalog.supportsSkin(template))
                put(entry, "skin", draft.optString("skin", "vintage-cream"));
            if (!draft.optString("emblem").isEmpty())
                put(entry, "emblem", draft.optString("emblem"));
            if (draft.optJSONObject("labels") != null)
                put(entry, "labels", PaperCatalog.copy(draft.optJSONObject("labels")));
            if (draft.optJSONArray("pins") != null)
                put(entry, "pins", draft.optJSONArray("pins"));

            if (creating || (original != null && original.optBoolean("custom"))) {
                String id = creating ? draft.optString("id") : original.optString("id");
                put(entry, "id", id);
                put(entry, "base", draft.optString("base"));
                put(entry, "template", template);
                if (creating) {
                    model.custom.add(entry);
                    select("custom/" + id, true);
                    model.off.remove("custom");
                    filter = search = "";
                } else {
                    for (int i = 0; i < model.custom.size(); i++) {
                        if (id.equals(model.custom.get(i).optString("id"))) {
                            model.custom.set(i, entry);
                            break;
                        }
                    }
                }
                model.overrides.remove("custom/" + id);
            } else if (original != null) {
                String key = original.optString("key");
                put(model.edits, key, entry);
                model.overrides.remove(key);
            }
            model.rebuildLocalGroups();
            commit();
            pop();
        };
    }

    private void preview() {
        page("预览效果", "完成", this::pop);
        LinearLayout scenes = strip();
        for (int i = 0; i < model.scenes.size(); i++) {
            int index = i;
            TextView which = button(scenes, model.scenes.get(i).optString("shortTitle"), () -> {
                scene = index;
                top().y = 0;
                preview();
            });
            if (scene == i) which.setBackground(round(tint, false));
        }
        section("试写正文");
        PaperPreviewWebView previewView = new PaperPreviewWebView(getContext(), model.baseUrl);
        previewView.setSurfaceBackground(previewSurfaceBg());
        previewView.setMaxHeightPx(Math.round(getContext().getResources().getDisplayMetrics().heightPixels * 0.68f));
        activePreview = previewView;
        Runnable renderNow = () -> renderStory(previewView, stories.get(scene), false);
        EditText edit = input("在这里输入故事和组件", stories.get(scene), true, s -> {
            if (stopStream != null) stopStream.run();
            stories.set(scene, s);
            renderStory(previewView, s, false);
        });
        edit.setMaxLines(6);
        edit.setVerticalScrollBarEnabled(true);
        LinearLayout insert = strip();
        for (JSONObject p : model.allItems()) if (!"dropcap".equals(p.optString("template")) && p.optJSONArray("sample") != null) {
            button(insert, "＋ " + p.optString("trigger"), () -> {
                String key = p.optString("key");
                pinnedPreviewKeys.remove(key);
                pinnedPreviewKeys.add(0, key);
                int at = edit.getSelectionEnd();
                if (at < 0) at = edit.getText().length();
                edit.getText().insert(at, "\n\n" + PaperCatalog.sample(p) + "\n\n");
            });
        }
        LinearLayout modes = strip();
        String[] names = {"书卷", "藏栏", "连读"};
        for (int i = 0; i < names.length; i++) {
            int index = i;
            TextView tab = button(modes, names[i], () -> {
                previewMode = index;
                top().y = scroll.getScrollY();
                preview();
            });
            if (previewMode == i) tab.setBackground(round(tint, false));
        }
        label(body, "可实时插入和试用目录内任意组件，不会改变本卡已选组件。" + (model.enabled ? "" : "本卡总开关仍未开启。"), 13, secondary, false);
        LinearLayout actions = strip();
        button(actions, "恢复默认", () -> {
            if (scene < model.scenes.size()) edit.setText(model.scenes.get(scene).optString("text"));
        });
        button(actions, plain ? "查看组件" : "纯文本", () -> {
            plain = !plain;
            top().y = scroll.getScrollY();
            preview();
        });
        TextView stream = button(actions, "模拟流式", () -> {});
        class Playback implements Runnable {
            int length;
            public void run() {
                String story = stories.get(scene);
                length = Math.min(story.length(), length + 6);
                renderStory(previewView, story.substring(0, length), length < story.length());
                if (length < story.length()) previewView.postDelayed(this, 65);
                else { length = 0; stream.setText("模拟流式"); }
            }
        }
        Playback play = new Playback();
        stopStream = () -> { previewView.removeCallbacks(play); play.length = 0; stream.setText("模拟流式"); };
        click(stream, () -> {
            if (play.length > 0) {
                stopStream.run();
                renderNow.run();
            } else {
                stream.setText("停止流式");
                play.run();
            }
        });
        gap(body, 10);
        body.addView(previewView, MATCH, WRAP);
        renderNow.run();
    }

    private int previewSurfaceBg() {
        if (previewMode == 1) return 0xff171a20;
        if (previewMode == 2) return 0xfffcfdfc;
        return dark ? 0xff231f1d : 0xfffaf6ec;
    }

    private void renderStory(PaperPreviewWebView view, String story, boolean streaming) {
        view.setSurfaceBackground(previewSurfaceBg());
        JSONObject payload = new JSONObject();
        put(payload, "type", "render");
        put(payload, "readingMode", previewMode == 1 ? "quiet" : previewMode == 2 ? "stream" : "book");
        put(payload, "dark", previewMode == 1 || (previewMode == 0 && dark));
        put(payload, "reduced", model.reduced);
        put(payload, "catalog", model.toPreviewCatalog(pinnedPreviewKeys));
        put(payload, "text", story);
        put(payload, "plain", plain);
        put(payload, "streaming", streaming);
        view.render(payload);
    }
}
