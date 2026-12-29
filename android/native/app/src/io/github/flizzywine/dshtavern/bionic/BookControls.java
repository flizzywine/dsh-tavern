package io.github.flizzywine.dshtavern.bionic;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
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
    private final TextView status, previous, next, number;
    private final SeekBar progress;
    private final int tint;
    private boolean directory;

    BookControls(NativeStoryReader host, BookPaper theme, LinearLayout body, View paper) {
        this.host = host;
        this.theme = theme;
        tint = (theme.accent & 0xffffff) | 0x16000000;
        top = row(body, 52);
        top.setBackground(theme.background());
        top.setPadding(dp(10), 0, dp(12), 0);
        icon(top, "返回", "prev", "返回", 68, () -> host.send("close"));
        status = button(top, "", 0, () -> {
            if (host.floor.optBoolean("failure")) host.send("original");
            else host.tools();
        });
        status.setTextSize(13);
        button(top, "原貌", 54, () -> host.send("original"));
        View divider = new View(host.getContext());
        divider.setBackgroundColor(theme.rule);
        top.addView(divider, Math.max(1, dp(1)), dp(15));
        icon(top, "全屏阅读", "expand", "", 46, () -> host.immersive(true));

        body.addView(paper, new LinearLayout.LayoutParams(MATCH, 0, 1));
        bottom = column();
        bottom.setPadding(dp(12), 0, dp(12), dp(6));
        bottom.setBackground(theme.background());
        body.addView(bottom, MATCH, WRAP);
        progress = new SeekBar(host.getContext());
        progress.setContentDescription("本楼阅读进度");
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(theme.rule));
        progress.setProgressTintList(ColorStateList.valueOf(theme.accent));
        progress.setThumb(new BookPaper.Glyph("diamond", dp(11), theme.accent));
        progress.setSplitTrack(true);
        progress.setPadding(dp(14), 0, dp(14), 0);
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onStartTrackingTouch(SeekBar view) {}
            @Override public void onStopTrackingTouch(SeekBar view) {}
            @Override public void onProgressChanged(SeekBar view, int value, boolean user) {
                if (user) host.seek(Math.max(0, value - 1));
            }
        });
        bottom.addView(progress, MATCH, dp(28));
        LinearLayout bar = row(bottom, 45);
        icon(bar, "楼层目录", "list", "", 44, host::directory);
        TextView aa = button(bar, "Aa", 44, host::tools);
        aa.setTextSize(21);
        aa.setTypeface(Typeface.SERIF);
        aa.setContentDescription("阅读设置");
        LinearLayout pagination = new LinearLayout(host.getContext());
        pagination.setGravity(Gravity.CENTER);
        bar.addView(pagination, new LinearLayout.LayoutParams(0, MATCH, 1));
        previous = icon(pagination, "上一页", "prev", "", 38, () -> host.turn(-1));
        number = button(pagination, "", WRAP, host::directory);
        number.setTypeface(Typeface.SERIF);
        number.setPadding(dp(4), 0, dp(4), 0);
        number.setTextSize(15);
        next = icon(pagination, "下一页", "next", "", 38, () -> host.turn(1));
        TextView reply = icon(bar, "回复", "feather", "回复", 88, () -> host.send("reply"));
        reply.setTextColor(theme.accent);
        reply.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
        reply.setPadding(0, 0, dp(12), 0);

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

    void update(int page, int count) {
        JSONObject floor = host.floor;
        String label = floor.optString("label");
        status.setText(floor.optBoolean("failure") ? "发送失败 · 详情"
                : label.startsWith("第") || label.equals("最新") ? "" : label);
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

    void dismiss() {
        directory = false;
        shade.setVisibility(View.GONE);
    }

    private void open(String title) {
        boolean animate = !showing() && !host.floor.optBoolean("reduced");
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
        item.setSelected(selected);
        if (selected) {
            item.setTextColor(theme.accent);
            item.setBackground(round(theme.surface, 10));
            item.setTypeface(Typeface.DEFAULT_BOLD);
        }
    }

    void settings() {
        directory = false;
        open("阅读设置");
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
        LinearLayout effects = options("翻页");
        String[] names = {"平移", "覆盖", "淡入", "无动画"};
        for (int i = 0; i < names.length; i++) {
            String style = MOTIONS[i];
            choice(effects, names[i], style.equals(host.style), () -> host.style = style);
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
        enable(button(jumps, "上一楼", 0, () -> host.send("earlier")), host.floor.optBoolean("earlier"));
        enable(button(jumps, "下一楼", 0, () -> host.send("next")), !host.floor.optBoolean("latest"));
        button(jumps, "最新", 0, () -> host.send("latest")).setTextColor(theme.accent);
    }

    void entries(JSONObject data) throws JSONException {
        if (!directory || !data.optString("key").equals(host.floor.optString("key"))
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
