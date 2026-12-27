package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Phone layout from tavern.css. Only the visible history cells are inflated. */
final class NativeSidebar extends LinearLayout {
    private static final int MATCH = LayoutParams.MATCH_PARENT, WRAP = LayoutParams.WRAP_CONTENT;
    private final NativeSessionDrawer root;
    private final LinearLayout top, bottom;
    private final ListView list;
    private final TextView empty;
    private final History history = new History();
    private final Map<String, NativeSessionDrawer.Row> rows = new HashMap<>();
    private JSONArray entries;
    private boolean more;
    private String active, lastChrome = "", lastChromeStructure = "", lastActiveMode = "";
    private FrameLayout modeHost;
    private View modeIndicator;
    private final List<TextView> modeViews = new ArrayList<>();
    private final List<String> modeKeys = new ArrayList<>();
    private ValueAnimator modeAnimator;
    private boolean modeIndicatorReady;
    int background;
    private int ink, muted, accent, selected, border, fill, track, tab;

    private boolean animateMotion() {
        return !root.reduced && ValueAnimator.areAnimatorsEnabled();
    }

    NativeSidebar(NativeSessionDrawer root) {
        super(root.getContext());
        this.root = root;
        setOrientation(VERTICAL);
        top = column();
        bottom = column();
        addView(top, MATCH, WRAP);
        list = root.sessionList();
        list.setDivider(null);
        list.setDividerHeight(dp(2));
        list.setSelector(android.R.color.transparent);
        list.setAdapter(history);
        list.setOnScrollListener(new AbsListView.OnScrollListener() {
            public void onScrollStateChanged(AbsListView view, int state) {}
            public void onScroll(AbsListView view, int first, int count, int total) {
                if (more && count > 0 && first + count >= total - 4 && isShown()) {
                    more = false;
                    root.channel.send("moreHistory", null, 0);
                }
            }
        });
        addView(list, weight());
        empty = line("", 13, false);
        empty.setGravity(Gravity.CENTER);
        addView(empty, weight());
        list.setEmptyView(empty);
        addView(bottom, MATCH, WRAP);
    }

    private int dp(int n) { return root.dp(n); }
    private LayoutParams weight() { return new LayoutParams(MATCH, 0, 1); }
    private LayoutParams flex(int height) { return new LayoutParams(0, height, 1); }
    private LinearLayout column() {
        LinearLayout box = new LinearLayout(getContext());
        box.setOrientation(VERTICAL);
        return box;
    }
    private LinearLayout bar() {
        LinearLayout box = new LinearLayout(getContext());
        box.setGravity(Gravity.CENTER_VERTICAL);
        return box;
    }
    private TextView line(String label, int sp, boolean bold) {
        TextView v = new TextView(getContext());
        v.setText(label);
        v.setTextSize(sp);
        v.setTextColor(ink);
        v.setIncludeFontPadding(false);
        v.setSingleLine();
        v.setEllipsize(TextUtils.TruncateAt.END);
        v.setGravity(Gravity.CENTER_VERTICAL);
        if (bold) v.setTypeface(Typeface.DEFAULT_BOLD);
        return v;
    }
    private GradientDrawable shape(int color, int radius, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }
    private void action(JSONObject spec, boolean reveal) {
        if (spec == null || spec.optBoolean("disabled")) return;
        if (spec.has("mode")) {
            HapticSoundEngine.sessionSelected(getContext());
            root.openPanel("mode:" + spec.optString("mode"));
        } else if (reveal) root.openPanel("manage");
        else root.channel.send("sidebar", spec.optString("id"), 0);
    }
    private TextView button(JSONObject spec, int size, boolean reveal) {
        TextView v = line(spec == null ? "" : spec.optString("label"), size, false);
        v.setGravity(Gravity.CENTER);
        v.setTextColor(muted);
        v.setOnClickListener(view -> action(spec, reveal));
        if (spec != null && spec.optBoolean("disabled")) {
            v.setEnabled(false);
            v.setAlpha(.45f);
        }
        return v;
    }

    void bind(JSONObject layout, String current, List<NativeSessionDrawer.Row> sessions) {
        active = current;
        rows.clear();
        for (NativeSessionDrawer.Row row : sessions) rows.put(row.id, row);
        entries = layout.optJSONArray("entries");
        JSONObject colors = layout.optJSONObject("colors");
        background = colors.optInt("bg", root.bg);
        ink = colors.optInt("ink", root.ink);
        muted = colors.optInt("muted", root.muted);
        accent = colors.optInt("accent", root.accent);
        selected = colors.optInt("selected", root.selected);
        border = colors.optInt("border", selected);
        fill = colors.optInt("fill", background);
        track = colors.optInt("track", selected);
        tab = colors.optInt("tab", background);
        empty.setTextColor(muted);
        empty.setText(layout.optString("empty"));
        more = layout.optBoolean("more");
        // History updates must not replace the focused header or footer controls.
        layout.remove("entries");
        String chrome = layout.toString();
        String activeMode = activeModeKey(layout);
        String chromeStructure = chromeWithoutModeActive(layout);
        if (!lastChromeStructure.equals(chromeStructure)) {
            lastChromeStructure = chromeStructure;
            lastChrome = chrome;
            lastActiveMode = activeMode;
            header(layout);
            footer(layout);
        } else if (!lastChrome.equals(chrome)) {
            lastChrome = chrome;
            int prevIdx = modeKeys.indexOf(lastActiveMode);
            int nextIdx = modeKeys.indexOf(activeMode);
            lastActiveMode = activeMode;
            applyModeStyles(nextIdx, animateMotion());
            if (animateMotion() && prevIdx >= 0 && nextIdx >= 0 && prevIdx != nextIdx) {
                animateListModeEnter(nextIdx > prevIdx ? 1 : -1);
            }
        }
        history.notifyDataSetChanged();
    }

    private String activeModeKey(JSONObject layout) {
        JSONArray tabs = layout.optJSONArray("modes");
        if (tabs == null) return "";
        for (int i = 0; i < tabs.length(); i++) {
            JSONObject spec = tabs.optJSONObject(i);
            if (spec != null && spec.optBoolean("active")) return spec.optString("mode", String.valueOf(i));
        }
        return "";
    }

    private String chromeWithoutModeActive(JSONObject layout) {
        try {
            JSONObject copy = new JSONObject(layout.toString());
            JSONArray tabs = copy.optJSONArray("modes");
            if (tabs != null) {
                for (int i = 0; i < tabs.length(); i++) {
                    JSONObject spec = tabs.optJSONObject(i);
                    if (spec != null) spec.remove("active");
                }
            }
            return copy.toString();
        } catch (Exception ignored) {
            return layout.toString();
        }
    }

    private void animateListModeEnter(int direction) {
        list.animate().cancel();
        list.setAlpha(0f);
        list.setTranslationX(dp(direction >= 0 ? 10 : -10));
        list.animate().alpha(1f).translationX(0f).setDuration(160L)
                .setInterpolator(NativeSessionDrawer.EASING).start();
    }

    private void applyModeStyles(int activeIdx, boolean animate) {
        for (int i = 0; i < modeViews.size(); i++) {
            TextView v = modeViews.get(i);
            boolean on = i == activeIdx;
            v.setTextColor(on ? accent : muted);
            v.setTypeface(on ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        }
        positionModeIndicator(activeIdx, animate);
    }

    private void positionModeIndicator(int activeIdx, boolean animate) {
        if (modeHost == null || modeIndicator == null) return;
        if (activeIdx < 0 || activeIdx >= modeViews.size()) {
            if (modeAnimator != null) modeAnimator.cancel();
            modeIndicator.setVisibility(INVISIBLE);
            modeIndicatorReady = false;
            return;
        }
        TextView target = modeViews.get(activeIdx);
        View row = target.getParent() instanceof View ? (View) target.getParent() : null;
        if (row == null || target.getWidth() <= 0 || target.getHeight() <= 0) {
            modeHost.post(() -> positionModeIndicator(modeKeys.indexOf(lastActiveMode), false));
            return;
        }
        float toX = row.getLeft() + target.getLeft();
        float toY = row.getTop() + target.getTop();
        int toW = target.getWidth();
        int toH = target.getHeight();
        if (modeAnimator != null) modeAnimator.cancel();
        ViewGroup.LayoutParams lp = modeIndicator.getLayoutParams();
        if (!animate || !modeIndicatorReady) {
            lp.width = toW;
            lp.height = toH;
            modeIndicator.setLayoutParams(lp);
            modeIndicator.setTranslationX(toX);
            modeIndicator.setTranslationY(toY);
            modeIndicator.setVisibility(VISIBLE);
            modeIndicatorReady = true;
            return;
        }
        float fromX = modeIndicator.getTranslationX();
        float fromY = modeIndicator.getTranslationY();
        int fromW = lp.width > 0 ? lp.width : modeIndicator.getWidth();
        int fromH = lp.height > 0 ? lp.height : modeIndicator.getHeight();
        modeIndicator.setVisibility(VISIBLE);
        modeAnimator = ValueAnimator.ofFloat(0f, 1f);
        modeAnimator.setDuration(220L);
        modeAnimator.setInterpolator(NativeSessionDrawer.EASING);
        modeAnimator.addUpdateListener(anim -> {
            float f = (Float) anim.getAnimatedValue();
            modeIndicator.setTranslationX(fromX + (toX - fromX) * f);
            modeIndicator.setTranslationY(fromY + (toY - fromY) * f);
            ViewGroup.LayoutParams cur = modeIndicator.getLayoutParams();
            int nw = Math.round(fromW + (toW - fromW) * f);
            int nh = Math.round(fromH + (toH - fromH) * f);
            if (cur.width != nw || cur.height != nh) {
                cur.width = nw;
                cur.height = nh;
                modeIndicator.setLayoutParams(cur);
            }
        });
        modeAnimator.start();
    }

    private void header(JSONObject data) {
        if (modeAnimator != null) modeAnimator.cancel();
        modeIndicatorReady = false;
        modeViews.clear();
        modeKeys.clear();
        top.removeAllViews();
        LinearLayout head = bar();
        ImageView logo = new ImageView(getContext());
        logo.setImageResource(getResources().getIdentifier("brand_icon", "drawable", getContext().getPackageName()));
        logo.setBackground(shape(background, 7, 0));
        logo.setClipToOutline(true);
        logo.setContentDescription("DSH Tavern");
        head.addView(logo, dp(28), dp(28));
        LinearLayout modesOuter = column();
        modesOuter.setBackground(shape(track, 9, 0));
        modesOuter.setPadding(dp(2), dp(2), dp(2), dp(2));
        modeHost = new FrameLayout(getContext());
        modeIndicator = new View(getContext());
        modeIndicator.setBackground(shape(tab, 7, 0));
        modeIndicator.setElevation(dp(1));
        modeIndicator.setVisibility(INVISIBLE);
        modeHost.addView(modeIndicator, new FrameLayout.LayoutParams(0, 0, Gravity.TOP | Gravity.LEFT));
        LinearLayout modes = column();
        JSONArray tabs = data.optJSONArray("modes");
        int count = tabs.length(), columns = count <= 4 ? count : (count + 1) / 2;
        int activeIdx = -1;
        for (int i = 0; i < count; i += columns) {
            LinearLayout row = bar();
            for (int j = 0; j < columns; j++) {
                int idx = i + j;
                JSONObject spec = tabs.optJSONObject(idx);
                TextView v = button(spec, 13, false);
                if (spec == null) v.setVisibility(INVISIBLE);
                else {
                    modeKeys.add(spec.optString("mode", String.valueOf(idx)));
                    modeViews.add(v);
                    if (spec.optBoolean("active")) {
                        activeIdx = modeViews.size() - 1;
                        v.setTextColor(accent);
                        v.setTypeface(Typeface.DEFAULT_BOLD);
                    }
                }
                LayoutParams cell = flex(dp(30));
                if (j > 0) cell.leftMargin = dp(3);
                row.addView(v, cell);
            }
            modes.addView(row, MATCH, WRAP);
        }
        modeHost.addView(modes, new FrameLayout.LayoutParams(MATCH, WRAP));
        modesOuter.addView(modeHost, MATCH, WRAP);
        LayoutParams params = flex(WRAP);
        params.leftMargin = params.rightMargin = dp(8);
        head.addView(modesOuter, params);
        final int initialActive = activeIdx;
        modeHost.post(() -> positionModeIndicator(initialActive, false));
        TextView close = button(null, 12, false);
        close.setText("‹  " + data.optString("collapse"));
        close.setBackground(shape(background, 17, border));
        close.setPadding(dp(10), 0, dp(11), 0);
        close.setOnClickListener(v -> root.closeSidebar());
        close.setMinimumWidth(dp(61));
        head.addView(close, WRAP, dp(34));
        top.addView(head, MATCH, WRAP);
        TextView create = button(data.optJSONObject("create"), 13, false);
        create.setText("⊕  " + create.getText());
        create.setTypeface(Typeface.DEFAULT_BOLD);
        create.setTextColor(ink);
        create.setBackground(shape(fill, 9, border));
        create.setOnClickListener(v -> root.createSession());
        params = new LayoutParams(MATCH, dp(34));
        params.topMargin = dp(6);
        top.addView(create, params);
        LinearLayout title = bar();
        title.setPadding(dp(2), dp(6), 0, dp(3));
        TextView heading = line(data.optString("heading"), 12, false);
        heading.setTextColor(muted);
        title.addView(heading, flex(dp(28)));
        TextView manage = button(data.optJSONObject("manage"), 12, true);
        title.addView(manage, dp(44), dp(28));
        top.addView(title, MATCH, WRAP);
    }

    private void footer(JSONObject data) {
        bottom.removeAllViews();
        View rule = new View(getContext());
        rule.setBackgroundColor(border);
        bottom.addView(rule, MATCH, dp(1));
        LinearLayout buttons = bar();
        JSONObject settings = data.optJSONObject("settings");
        TextView prefs = button(settings, 13, false);
        prefs.setText("···  设置");
        prefs.setTextColor(ink);
        prefs.setOnClickListener(v -> root.openSettings());
        buttons.addView(prefs, dp(70), dp(32));
        TextView version = line(data.optString("version"), 11, false);
        version.setTextColor(muted);
        version.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        buttons.addView(version, flex(dp(32)));
        buttons.setPadding(0, dp(6), 0, 0);
        bottom.addView(buttons, MATCH, WRAP);
    }

    private final class History extends BaseAdapter {
        public int getCount() { return entries == null ? 0 : entries.length(); }
        public JSONObject getItem(int i) { return entries.optJSONObject(i); }
        public long getItemId(int i) { return i; }
        public int getViewTypeCount() { return 2; }
        public int getItemViewType(int i) { return getItem(i).has("group") ? 0 : 1; }

        public View getView(int i, View recycled, ViewGroup parent) {
            JSONObject item = getItem(i);
            LinearLayout cell = (LinearLayout) recycled;
            if (item.has("group")) {
                if (cell == null) {
                    cell = bar();
                    cell.setPadding(dp(6), 0, dp(6), 0);
                    cell.addView(line("", 13, true), flex(dp(30)));
                    cell.addView(line("", 12, false), WRAP, WRAP);
                    TextView arrow = line("›", 16, false);
                    arrow.setGravity(Gravity.CENTER);
                    cell.addView(arrow, 0, new LayoutParams(dp(19), dp(19)));
                }
                TextView name = (TextView) cell.getChildAt(1), count = (TextView) cell.getChildAt(2);
                name.setTextColor(ink);
                name.setText(item.optString("name"));
                TextView arrow = (TextView) cell.getChildAt(0);
                boolean expanded = item.optBoolean("expanded");
                JSONObject groupSpec = item.optJSONObject("group");
                String groupId = (groupSpec != null ? groupSpec.optString("id", "") : "") + ":" + item.optString("name");
                String prevTag = arrow.getTag() instanceof String ? (String) arrow.getTag() : "";
                String prevGroup = "";
                boolean prevExpanded = expanded;
                int sep = prevTag.lastIndexOf('|');
                if (sep >= 0) {
                    prevGroup = prevTag.substring(0, sep);
                    prevExpanded = "1".equals(prevTag.substring(sep + 1));
                }
                arrow.setTag(groupId + "|" + (expanded ? "1" : "0"));
                arrow.animate().cancel();
                float targetRot = expanded ? 90f : 0f;
                if (groupId.equals(prevGroup) && prevExpanded != expanded && animateMotion()) {
                    arrow.animate().rotation(targetRot).setDuration(180L)
                            .setInterpolator(NativeSessionDrawer.EASING).start();
                } else {
                    arrow.setRotation(targetRot);
                }
                arrow.setTextColor(muted);
                count.setText(item.optString("count"));
                count.setTextColor(muted);
                cell.setOnClickListener(v -> action(item.optJSONObject("group"), false));
                return cell;
            }
            if (cell == null) {
                cell = bar();
                cell.setMinimumHeight(dp(32));
                cell.setPadding(dp(8), 0, dp(2), 0);
                LinearLayout body = column();
                body.setPadding(0, dp(6), dp(4), dp(6));
                body.addView(line("", 13, false), MATCH, dp(18));
                TextView preview = line("", 11, false);
                preview.setSingleLine(false);
                preview.setPadding(0, dp(1), 0, 0);
                body.addView(preview, MATCH, WRAP);
                body.addView(line("", 11, false), MATCH, dp(17));
                cell.addView(body, flex(WRAP));
                cell.addView(button(null, 12, false), dp(28), dp(32));
                TextView more = button(null, 15, false);
                more.setText("···");
                more.setContentDescription("对话操作");
                cell.addView(more, dp(28), dp(32));
            }
            NativeSessionDrawer.Row row = rows.get(item.optString("session"));
            LinearLayout body = (LinearLayout) cell.getChildAt(0);
            TextView title = (TextView) body.getChildAt(0), preview = (TextView) body.getChildAt(1);
            TextView meta = (TextView) body.getChildAt(2), expand = (TextView) cell.getChildAt(1);
            TextView more = (TextView) cell.getChildAt(2);
            title.setText((row != null && row.pinned ? "↑  " : "") + (item.optBoolean("generating") ? "◌  " : "") + item.optString("name"));
            title.setTextColor(ink);
            boolean expanded = item.optBoolean("expanded");
            preview.setText(item.optString("preview"));
            preview.setTextColor(muted);
            preview.setMaxLines(expanded ? 3 : 1);
            meta.setText(item.optString("meta"));
            meta.setTextColor(muted);
            meta.setVisibility(meta.length() == 0 ? GONE : VISIBLE);
            preview.setVisibility(preview.length() == 0 ? GONE : VISIBLE);
            expand.setVisibility(preview.getVisibility());
            expand.setTextSize(10);
            expand.setText(expanded ? "︿" : "﹀");
            expand.setTextColor(muted);
            expand.setContentDescription(expanded ? "收起预览" : "展开预览");
            expand.setOnClickListener(v -> action(item.optJSONObject("expand"), false));
            more.setTextColor(muted);
            more.setOnClickListener(v -> {
                if (row != null) root.sessionMenu(row);
                else if (item.optBoolean("archived")) root.archivedMenu(item.optString("session"), item.optString("name"));
            });
            cell.setOnLongClickListener(v -> { if (row != null) root.sessionMenu(row); else more.performClick(); return true; });
            cell.setOnClickListener(v -> { if (row != null) root.select(row); else more.performClick(); });
            cell.setBackground(new android.graphics.drawable.RippleDrawable(
                    android.content.res.ColorStateList.valueOf(track),
                    shape(row != null && active.equals(row.id) ? selected : Color.TRANSPARENT, 8, 0), null));
            return cell;
        }
    }
}
