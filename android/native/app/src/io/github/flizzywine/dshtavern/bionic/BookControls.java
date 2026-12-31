package io.github.flizzywine.dshtavern.bionic;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Locale;

/** Toolbars and the two bottom sheets for the book layout. */
final class BookControls {
    private static final int MATCH = -1, WRAP = -2;
    private static final String[] MOTIONS = {"slide", "cover", "fade", "none"};
    private final NativeStoryReader host;
    final BookPaper theme;
    final LinearLayout top, bottom;
    private final FrameLayout shade;
    private final ScrollView panel;
    private final LinearLayout sheet;
    private TextView status, previous, next, number, counter, picker, tail;
    private LinearLayout miniTop, miniBottom, actions, toolbar;
    private final SeekBar progress;
    private final int tint;
    private boolean directory;

    BookControls(NativeStoryReader host, BookPaper theme, LinearLayout body, View paper) {
        this.host = host;
        this.theme = theme;
        tint = (theme.accent & 0xffffff) | 0x16000000;
        top = column();
        body.addView(top, MATCH, WRAP);
        top.setBackground(theme.background());
        actions = row(top, theme.quiet ? 58 : 52);
        actions.setPadding(dp(10), 0, dp(12), 0);
        icon(actions, "返回", "prev", theme.stream || theme.quiet ? "" : "返回", theme.stream || theme.quiet ? 44 : 68, () -> host.send("close"));
        status = button(actions, "", 0, () -> {
            if (host.floor.optBoolean("failure")) host.send("original");
            else if (theme.quiet || theme.stream) host.directory();
            else host.tools();
        });
        status.setTextSize(theme.stream ? 17 : theme.quiet ? 15 : 13);
        if (theme.stream || theme.quiet) {
            status.setTextColor(theme.ink);
            if (theme.stream) {
                status.setGravity(Gravity.CENTER_VERTICAL);
                status.setTypeface(Typeface.DEFAULT_BOLD);
            }
        }
        TextView original = button(actions, "原貌", 54, () -> host.send("original"));
        if (theme.stream) {
            original.setTextSize(13);
            original.setTextColor(0xff49635e);
            original.setBackground(round(0xffecf3f1, 10));
            LinearLayout.LayoutParams op = (LinearLayout.LayoutParams) original.getLayoutParams();
            op.height = dp(30);
            op.rightMargin = dp(4);
        }
        View divider = new View(host.getContext());
        divider.setBackgroundColor(theme.rule);
        actions.addView(divider, Math.max(1, dp(1)), dp(15));
        icon(actions, "全屏阅读", "expand", "", 46, () -> host.immersive(true));
        body.addView(paper, new LinearLayout.LayoutParams(MATCH, 0, 1));
        bottom = column();
        bottom.setPadding(dp(12), 0, dp(12), dp(6));
        bottom.setBackground(theme.background());
        body.addView(bottom, MATCH, WRAP);
        progress = new SeekBar(host.getContext());
        progress.setContentDescription(theme.stream ? "阅读进度" : "本楼阅读进度");
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(theme.rule));
        progress.setProgressTintList(ColorStateList.valueOf(theme.accent));
        progress.setThumb(theme.stream
                ? new ColorDrawable(Color.TRANSPARENT)
                : new BookPaper.Glyph(theme.quiet ? "dot" : "diamond", dp(theme.quiet ? 7 : 11), theme.accent));
        progress.setSplitTrack(true);
        progress.setPadding(dp(14), 0, dp(14), 0);
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onStartTrackingTouch(SeekBar view) {}
            @Override public void onStopTrackingTouch(SeekBar view) {}
            @Override public void onProgressChanged(SeekBar view, int value, boolean user) {
                if (user) host.seek(Math.max(0, value - 1));
            }
        });
        if (theme.quiet) {
            miniTop = row(top, 58);
            miniTop.setPadding(dp(23), 0, dp(12), 0);
            picker = button(miniTop, "", 0, host::directory);
            picker.setGravity(Gravity.CENTER_VERTICAL);
            picker.setCompoundDrawables(new BookPaper.Glyph("list", dp(17), theme.muted), null, null, null);
            picker.setCompoundDrawablePadding(dp(8));
            icon(miniTop, "显示工具栏", "dots", "", 46, this::toggle);
            miniBottom = row(bottom, 50);
            miniBottom.setPadding(dp(6), 0, dp(6), 0);
            counter = button(miniBottom, "", WRAP, this::toggle);
            counter.setTextColor(theme.accent);
            counter.setTypeface(Typeface.SERIF);
            counter.setTextSize(17);
            counter.setPadding(dp(6), 0, dp(6), 0);
            miniBottom.addView(progress, new LinearLayout.LayoutParams(0, MATCH, 1));
            replyButton(miniBottom);
        } else if (theme.stream) {
            progress.setThumbOffset(0);
            progress.setPadding(0, 0, 0, 0);
            progress.setEnabled(false);
            progress.setOnTouchListener((v, e) -> true);
            progress.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            top.addView(progress, MATCH, dp(2));
        } else bottom.addView(progress, MATCH, dp(28));
        toolbar = row(bottom, theme.quiet ? 50 : theme.stream ? 58 : 45);
        if (theme.quiet) {
            toolbar.setPadding(dp(4), 0, dp(5), 0);
            toolbar.setBackground(round(theme.surface, 26));
        }
        int target = theme.quiet ? 39 : 44;
        icon(toolbar, "楼层目录", "list", "", target, host::directory);
        if (theme.stream) {
            TextView compose = button(toolbar, "写下你的行动…", 0, () -> host.send("reply"));
            compose.setContentDescription("回复");
            compose.setGravity(Gravity.CENTER_VERTICAL);
            compose.setPadding(dp(16), 0, dp(12), 0);
            compose.setCompoundDrawables(null, null, new BookPaper.Glyph("pen", dp(21), theme.accent), null);
            GradientDrawable field = round(theme.surface, 25);
            field.setStroke(dp(1), theme.rule);
            compose.setBackground(field);
            compose.getLayoutParams().height = dp(48);
        }
        TextView aa = button(toolbar, "Aa", target, host::settings);
        aa.setTextSize(21);
        aa.setTypeface(Typeface.SERIF);
        aa.setContentDescription("阅读设置");
        if (theme.stream) {
            tail = icon(toolbar, "跳到最新", "last", "", 40, host::jumpToLatest);
        } else {
            LinearLayout pagination = new LinearLayout(host.getContext());
            pagination.setGravity(Gravity.CENTER);
            toolbar.addView(pagination, new LinearLayout.LayoutParams(0, MATCH, 1));
            int arrow = theme.quiet || host.getResources().getConfiguration().screenWidthDp < 360 ? 32 : 38;
            previous = icon(pagination, "上一页", "prev", "", arrow, () -> host.turn(-1));
            number = button(pagination, "", WRAP, host::directory);
            number.setTypeface(Typeface.SERIF);
            number.setPadding(dp(4), 0, dp(4), 0);
            number.setTextSize(15);
            next = icon(pagination, "下一页", "next", "", arrow, () -> host.turn(1));
            if (theme.quiet) {
                icon(toolbar, "收起工具栏", "down", "", 36, this::toggle);
                replyButton(toolbar);
                setCollapsed(true);
            } else {
                TextView reply = icon(toolbar, "回复", "feather", "回复", 82, () -> host.send("reply"));
                reply.setTextColor(theme.accent);
                reply.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
                reply.setPadding(0, 0, dp(12), 0);
            }
        }

        shade = new FrameLayout(host.getContext());
        shade.setVisibility(View.GONE);
        shade.setBackgroundColor(0x590d0c0b);
        shade.setOnClickListener(v -> dismiss());
        host.addView(shade, MATCH, MATCH);
        panel = new ScrollView(host.getContext()) {
            @Override protected void onMeasure(int w, int h) {
                super.onMeasure(w, MeasureSpec.makeMeasureSpec((int)(MeasureSpec.getSize(h) * .81f), MeasureSpec.AT_MOST));
            }
        };
        GradientDrawable surface = round(theme.surface, 0);
        float r = dp(24);
        surface.setCornerRadii(new float[]{r,r,r,r,0,0,0,0});
        panel.setBackground(surface);
        panel.setClipToOutline(true);
        panel.setElevation(dp(12));
        panel.setClickable(true);
        shade.addView(panel, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.BOTTOM));
        sheet = column();
        sheet.setPadding(dp(18), dp(10), dp(18), dp(16));
        panel.addView(sheet, MATCH, WRAP);
    }

    private void replyButton(LinearLayout parent) {
        TextView reply = button(parent, "", 40, () -> host.send("reply"));
        reply.setContentDescription("回复");
        reply.getLayoutParams().height = dp(40);
        reply.setPadding(dp(10), 0, 0, 0);
        reply.setCompoundDrawables(new BookPaper.Glyph("pen", dp(20), theme.bg), null, null, null);
        reply.setBackground(round(theme.accent, 20));
    }

    boolean expanded() { return theme.quiet && actions.getVisibility() == View.VISIBLE; }

    void toggle() {
        setCollapsed(expanded());
        if (!host.floor.optBoolean("reduced")) {
            for (View bar : new View[]{top, bottom}) {
                bar.setAlpha(.45f);
                bar.animate().alpha(1f).setDuration(170).start();
            }
        }
    }

    private void setCollapsed(boolean value) {
        miniTop.setVisibility(value ? View.VISIBLE : View.GONE);
        miniBottom.setVisibility(miniTop.getVisibility());
        actions.setVisibility(value ? View.GONE : View.VISIBLE);
        toolbar.setVisibility(actions.getVisibility());
    }

    private int dp(int n) { return host.dp(n); }

    private GradientDrawable round(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(host.getContext());
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    private LinearLayout row(LinearLayout parent, int height) {
        LinearLayout row = new LinearLayout(host.getContext());
        row.setGravity(Gravity.CENTER_VERTICAL);
        parent.addView(row, MATCH, dp(height));
        return row;
    }

    private TextView button(LinearLayout parent, String text, int width, Runnable click) {
        TextView view = new TextView(host.getContext());
        view.setGravity(Gravity.CENTER);
        view.setTextSize(14);
        view.setTextColor(theme.muted);
        view.setText(text);
        view.setSingleLine();
        view.setEllipsize(TextUtils.TruncateAt.END);
        if (click != null) {
            view.setOnClickListener(v -> click.run());
            view.setBackground(new RippleDrawable(ColorStateList.valueOf(tint), null, round(Color.WHITE, 12)));
        }
        parent.addView(view, new LinearLayout.LayoutParams(width > 0 ? dp(width) : width, MATCH, width == 0 ? 1 : 0));
        return view;
    }

    private TextView icon(LinearLayout parent, String label, String glyph, String text, int width, Runnable click) {
        TextView v = button(parent, text, width, click);
        v.setContentDescription(label);
        int color = glyph.equals("feather") ? theme.accent : theme.muted;
        BookPaper.Glyph drawable = new BookPaper.Glyph(glyph, dp(20), color);
        if (text.isEmpty()) {
            // A compound drawable with no text otherwise aligns to the left.
            v.setPadding((dp(width) - dp(20)) / 2, 0, 0, 0);
        } else v.setCompoundDrawablePadding(dp(4));
        v.setCompoundDrawables(drawable, null, null, null);
        return v;
    }

    private void enable(TextView button, boolean value) {
        button.setEnabled(value);
        button.setAlpha(value ? 1 : .35f);
    }

    void updateStream(String label, int value, boolean atEnd) {
        if (!theme.stream) return;
        status.setText(host.floor.optBoolean("failure") ? "发送失败 · 详情" : (label.isEmpty() ? "最新" : label) + " ﹀");
        status.setEnabled(true);
        progress.setMax(1000);
        progress.setProgress(Math.max(0, Math.min(1000, value)));
        progress.setEnabled(false);
        enable(tail, !atEnd);
    }

    void update(int page, int count) {
        if (theme.stream) return;
        JSONObject floor = host.floor;
        String label = floor.optString("label");
        if (theme.quiet) {
            String title = floor.optBoolean("failure") ? "发送失败 · 详情"
                    : (label.isEmpty() ? "最新" : label) + " ﹀";
            status.setText(title);
            picker.setText(title);
            counter.setText(String.format(Locale.ROOT, "%02d / %02d", page + 1, count));
            counter.setContentDescription("显示翻页工具，" + counter.getText());
        } else {
            status.setText(floor.optBoolean("failure") ? "发送失败 · 详情"
                    : (label.startsWith("第") || label.equals("最新")) ? "" : label);
        }
        status.setEnabled(status.length() > 0);
        progress.setMax(count);
        progress.setProgress(page + 1);
        progress.setEnabled(count > 1);
        number.setText((page + 1) + " / " + count);
        number.setContentDescription("本楼第 " + (page + 1) + " 页，共 " + count + " 页，楼层目录");
        enable(previous, floor.optBoolean("earlier") || page > 0);
        enable(next, !floor.optBoolean("latest") || page < count - 1);
    }

    boolean showing() { return shade.getVisibility() == View.VISIBLE; }

    boolean showingSettings() { return showing() && !directory; }

    void dismiss() {
        directory = false;
        shade.setVisibility(View.GONE);
    }

    private void open(String title) { open(title, true); }

    private void open(String title, boolean allowAnimate) {
        boolean animate = allowAnimate && !showing() && !host.floor.optBoolean("reduced");
        sheet.removeAllViews();
        View handle = new View(host.getContext());
        handle.setBackground(round(theme.rule, 3));
        LinearLayout.LayoutParams handleParams = new LinearLayout.LayoutParams(dp(36), dp(4));
        handleParams.gravity = Gravity.CENTER_HORIZONTAL;
        sheet.addView(handle, handleParams);
        LinearLayout heading = row(sheet, 56);
        TextView name = button(heading, title, 0, null);
        name.setGravity(Gravity.CENTER_VERTICAL);
        name.setTextColor(theme.ink);
        name.setTextSize(18);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        button(heading, "完成", 44, this::dismiss).setTextColor(theme.accent);
        panel.scrollTo(0, 0);
        shade.setVisibility(View.VISIBLE);
        if (animate) {
            panel.setTranslationY(dp(72));
            panel.animate().translationY(0).setDuration(220).setInterpolator(NativeSessionDrawer.EASING).start();
        }
    }

    private LinearLayout options(String label) {
        LinearLayout line = row(sheet, 60);
        TextView name = button(line, label, 64, null);
        name.setGravity(Gravity.CENTER_VERTICAL);
        name.setTextColor(theme.ink);
        LinearLayout group = new LinearLayout(host.getContext());
        group.setBackground(round(tint, 13));
        group.setPadding(dp(3), dp(3), dp(3), dp(3));
        line.addView(group, new LinearLayout.LayoutParams(0, dp(44), 1));
        return group;
    }

    private void choice(LinearLayout group, String name, boolean selected, Runnable click) {
        TextView item = button(group, name, 0, () -> {
            click.run();
            host.paginate();
            settings();
        });
        select(item, selected);
    }

    private void select(TextView item, boolean selected) {
        item.setSelected(selected);
        if (selected) {
            item.setTextColor(theme.accent);
            item.setBackground(round(theme.surface, 10));
            item.setTypeface(Typeface.DEFAULT_BOLD);
        }
    }

    void settings() { settings(true); }

    void settings(boolean animate) {
        directory = false;
        open("阅读设置", animate);
        LinearLayout modes = options("模式");
        String[] layouts = {"book", "quiet", "stream"};
        String[] labels = {"书卷", "藏栏", "连读"};
        for (int i = 0; i < layouts.length; i++) {
            String mode = layouts[i];
            TextView item = button(modes, labels[i], 0, () -> {
                if (!mode.equals(host.mode)) host.switchMode(mode);
            });
            select(item, mode.equals(host.mode));
        }
        LinearLayout size = options("字号");
        enable(button(size, "A−", 0, () -> { host.size--; host.paginate(); settings(); }), host.size > 14);
        button(size, String.valueOf(host.size), 0, null);
        enable(button(size, "A＋", 0, () -> { host.size++; host.paginate(); settings(); }), host.size < 28);
        LinearLayout face = options("字体");
        choice(face, "宋体", host.serif, () -> host.serif = true);
        choice(face, "黑体", !host.serif, () -> host.serif = false);
        LinearLayout spacing = options("行距");
        String[] gaps = {"紧凑", "标准", "舒展"};
        for (int i = 0; i < gaps.length; i++) {
            int index = i;
            choice(spacing, gaps[i], host.spacing == i, () -> host.spacing = index);
        }
        if (!theme.stream) {
            LinearLayout effects = options("翻页");
            String[] names = {"平移", "覆盖", "淡入", "无动画"};
            for (int i = 0; i < names.length; i++) {
                String style = MOTIONS[i];
                choice(effects, names[i], style.equals(host.style), () -> host.style = style);
            }
        }
        String summary = host.floor.optString("readingSummary");
        if (!summary.isEmpty()) {
            LinearLayout theater = row(sheet, 48);
            TextView label = button(theater, "纸上剧场", 0, host::manageTheater);
            label.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            label.setTextColor(theme.ink);
            button(theater, summary + "   ›", 110, host::manageTheater).setTextColor(theme.accent);
        }
        LinearLayout full = row(sheet, 50);
        TextView action = button(full, "全屏阅读", 0, () -> host.immersive(true));
        action.setTextColor(theme.accent);
        action.setBackground(round(tint, 12));
    }

    void directory() {
        directory = true;
        open("楼层目录");
        LinearLayout jumps = row(sheet, 44);
        jumps.setBackground(round(tint, 12));
        enable(button(jumps, "上一楼", 0, () -> host.stepFloor(-1)), host.canStepEarlier());
        enable(button(jumps, "下一楼", 0, () -> host.stepFloor(1)), host.canStepNext());
        button(jumps, "最新", 0, host::jumpToLatest).setTextColor(theme.accent);
    }

    void entries(JSONObject data) throws JSONException {
        if (!directory || !data.optString("key").equals(host.activeKey())
                || data.optInt("visit") != host.floor.optInt("visit")) return;
        directory();
        JSONArray entries = data.getJSONArray("entries");
        if (entries.length() == 0) return;
        String first = entries.getJSONObject(0).getString("key");
        String last = entries.getJSONObject(entries.length()-1).getString("key");
        if (data.optBoolean("before")) button(row(sheet, 44), "更早的楼层", 0, () -> host.requestDirectory(first, -1));
        else if (data.optBoolean("older")) button(row(sheet, 44), "加载更早的楼层", 0, () -> host.send("older"));
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.getJSONObject(i);
            String key = entry.getString("key");
            boolean current = entry.optBoolean("current");
            LinearLayout line = row(sheet, 53);
            line.setOnClickListener(v -> host.jump(key));
            int n = entry.optInt("floorNo");
            button(line, n > 0 ? "第 " + n + " 楼" : "最新", 76, null).setTextColor(theme.accent);
            TextView preview = button(line, entry.optString("preview"), 0, null);
            preview.setGravity(Gravity.CENTER_VERTICAL);
            if (current || entry.optBoolean("latest")) button(line, current ? "在读" : "最新", 48, null).setTextSize(12);
            if (current) {
                line.setBackground(round(tint, 12));
                panel.post(() -> {
                    if (line.getParent() == sheet && line.getBottom() > panel.getHeight())
                        panel.scrollTo(0, line.getTop() - panel.getHeight() / 2);
                });
            }
        }
        if (data.optBoolean("after")) button(row(sheet, 44), "之后的楼层", 0, () -> host.requestDirectory(last, 1));
    }
}
