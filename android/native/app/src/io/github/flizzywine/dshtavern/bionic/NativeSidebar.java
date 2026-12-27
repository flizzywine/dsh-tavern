package io.github.flizzywine.dshtavern.bionic;

import android.animation.ArgbEvaluator;
import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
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
import org.json.JSONException;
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
    private final UnreadReplies unread;
    private final Map<String, NativeSessionDrawer.Row> rows = new HashMap<>();
    private JSONArray entries;
    private boolean more;
    private String active;
    private ImageView logo;
    private LinearLayout modesOuter;
    private TextView close, create, heading, manage, prefs, version;
    private View rule;
    private int activeMode = -1;
    private View modeIndicator;
    private final List<TextView> modeViews = new ArrayList<>();
    private List<String> modeKeys;
    private ValueAnimator modeAnimator;
    private final ArgbEvaluator textColor = new ArgbEvaluator();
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
        unread = new UnreadReplies();
        addView(unread, MATCH, WRAP);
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
    private TextView button(int size) {
        TextView v = line("", size, false);
        v.setGravity(Gravity.CENTER);
        return v;
    }

    void bind(JSONObject layout, String current, List<NativeSessionDrawer.Row> sessions) throws JSONException {
        active = current;
        rows.clear();
        for (NativeSessionDrawer.Row row : sessions) rows.put(row.id, row);
        entries = layout.optJSONArray("entries");
        JSONObject colors = layout.getJSONObject("colors");
        int oldBackground = background, oldBorder = border, oldFill = fill, oldTrack = track, oldTab = tab;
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
        // Only changing the set/order of modes requires new controls. Titles, handles,
        // busy flags and even sampled theme colors can all change during one switch.
        JSONArray tabs = layout.getJSONArray("modes");
        List<String> keys = new ArrayList<>();
        int nextMode = -1;
        for (int i = 0; i < tabs.length(); i++) {
            JSONObject spec = tabs.getJSONObject(i);
            keys.add(spec.optString("mode", String.valueOf(i)));
            if (spec.optBoolean("active")) nextMode = i;
        }
        boolean rebuild = !keys.equals(modeKeys);
        if (rebuild) {
            modeKeys = keys;
            header(tabs);
            footer();
        }
        if (rebuild || oldBackground != background || oldBorder != border || oldFill != fill) {
            logo.setBackground(shape(background, 7, 0));
            close.setBackground(shape(background, 17, border));
            create.setBackground(shape(fill, 9, border));
            rule.setBackgroundColor(border);
        }
        if (rebuild || oldTrack != track) modesOuter.setBackground(shape(track, 9, 0));
        if (rebuild || oldTab != tab) modeIndicator.setBackground(shape(tab, 7, 0));

        updateLabel(close, "‹  " + layout.optString("collapse"), muted, null);
        JSONObject createSpec = layout.getJSONObject("create");
        updateLabel(create, "⊕  " + createSpec.optString("label"), ink, createSpec);
        updateLabel(heading, layout.optString("heading"), muted, null);
        JSONObject manageSpec = layout.optJSONObject("manage");
        updateLabel(manage, manageSpec == null ? "" : manageSpec.optString("label"), muted, manageSpec);
        manage.setOnClickListener(v -> action(manageSpec, true));
        updateLabel(prefs, "···  设置", ink, layout.optJSONObject("settings"));
        updateLabel(version, layout.optString("version"), muted, null);

        int previous = activeMode;
        activeMode = nextMode;
        boolean changed = rebuild || previous != activeMode;
        boolean motion = isShown() && animateMotion();
        boolean animate = motion && !rebuild && previous != activeMode && previous >= 0 && activeMode >= 0;
        for (int i = 0; i < modeViews.size(); i++) {
            TextView v = modeViews.get(i);
            JSONObject spec = tabs.optJSONObject(i);
            updateLabel(v, spec.optString("label"), v.getCurrentTextColor(), spec);
            v.setOnClickListener(view -> action(spec, false));
            v.setSelected(i == activeMode);
            v.setTypeface(i == activeMode ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        }
        unread.bind(layout.optJSONObject("unread"), changed);
        history.notifyDataSetChanged();
        if (changed || !motion) {
            if (changed) modeIndicator.requestLayout();
            positionModeIndicator(animate);
            list.animate().cancel();
            if (animate) animateListModeEnter(activeMode > previous ? 1 : -1);
            else {
                list.setAlpha(1f);
                list.setTranslationX(0f);
            }
        } else if (modeAnimator == null || !modeAnimator.isRunning()) updateModeColors(null, 1f);
    }

    private void updateLabel(TextView v, String label, int color, JSONObject spec) {
        if (!TextUtils.equals(v.getText(), label)) v.setText(label);
        if (v.getCurrentTextColor() != color) v.setTextColor(color);
        v.setEnabled(spec == null || !spec.optBoolean("disabled"));
        v.setAlpha(v.isEnabled() ? 1f : .45f);
    }

    private void animateListModeEnter(int direction) {
        // Keep the rows readable even if the next tap arrives mid-transition.
        if (list.getAlpha() == 1f) {
            list.setAlpha(.7f);
            list.setTranslationX(dp(direction * 8));
        }
        list.animate().alpha(1f).translationX(0f).setDuration(160L)
                .setInterpolator(NativeSessionDrawer.EASING).start();
    }

    private void updateModeColors(int[] from, float fraction) {
        for (int i = 0; i < modeViews.size(); i++) {
            int target = i == activeMode ? accent : muted;
            int color = from == null ? target : (int) textColor.evaluate(fraction, from[i], target);
            TextView v = modeViews.get(i);
            if (v.getCurrentTextColor() != color) v.setTextColor(color);
        }
    }

    private void positionModeIndicator(boolean animate) {
        if (modeAnimator != null) modeAnimator.cancel();
        if (activeMode < 0 || modeViews.get(activeMode).getWidth() == 0) {
            modeIndicator.setVisibility(INVISIBLE);
            updateModeColors(null, 1f);
            return;
        }
        TextView target = modeViews.get(activeMode);
        View row = (View) target.getParent();
        float toX = row.getLeft() + target.getLeft();
        float toY = row.getTop() + target.getTop();
        if (!animate || modeIndicator.getVisibility() != VISIBLE) {
            modeIndicator.setTranslationX(toX);
            modeIndicator.setTranslationY(toY);
            modeIndicator.setVisibility(VISIBLE);
            updateModeColors(null, 1f);
            return;
        }
        float fromX = modeIndicator.getTranslationX();
        float fromY = modeIndicator.getTranslationY();
        int[] from = new int[modeViews.size()];
        for (int i = 0; i < from.length; i++) from[i] = modeViews.get(i).getCurrentTextColor();
        modeAnimator = ValueAnimator.ofFloat(0f, 1f);
        modeAnimator.setDuration(220L);
        modeAnimator.setInterpolator(NativeSessionDrawer.EASING);
        modeAnimator.addUpdateListener(anim -> {
            float f = (Float) anim.getAnimatedValue();
            modeIndicator.setTranslationX(fromX + (toX - fromX) * f);
            modeIndicator.setTranslationY(fromY + (toY - fromY) * f);
            updateModeColors(from, f);
        });
        modeAnimator.start();
    }

    private void header(JSONArray tabs) {
        if (modeAnimator != null) modeAnimator.cancel();
        modeAnimator = null;
        modeViews.clear();
        top.removeAllViews();
        LinearLayout head = bar();
        logo = new ImageView(getContext());
        logo.setImageResource(getResources().getIdentifier("brand_icon", "drawable", getContext().getPackageName()));
        logo.setClipToOutline(true);
        logo.setContentDescription("DSH Tavern");
        head.addView(logo, dp(28), dp(28));
        modesOuter = column();
        modesOuter.setPadding(dp(2), dp(2), dp(2), dp(2));
        FrameLayout modeHost = new FrameLayout(getContext()) {
            @Override protected void onMeasure(int widthSpec, int heightSpec) {
                super.onMeasure(widthSpec, heightSpec);
                // Match the measured cell in this pass, including the spare pixel
                // a weighted LinearLayout can assign to the last column.
                if (activeMode >= 0) {
                    TextView target = modeViews.get(activeMode);
                    modeIndicator.measure(MeasureSpec.makeMeasureSpec(target.getMeasuredWidth(), MeasureSpec.EXACTLY),
                            MeasureSpec.makeMeasureSpec(target.getMeasuredHeight(), MeasureSpec.EXACTLY));
                }
            }
        };
        modeIndicator = new View(getContext());
        modeIndicator.setVisibility(INVISIBLE);
        modeHost.addView(modeIndicator, new FrameLayout.LayoutParams(0, 0, Gravity.TOP | Gravity.LEFT));
        LinearLayout modes = column();
        int count = tabs.length(), columns = count <= 4 ? count : (count + 1) / 2;
        for (int i = 0; i < count; i += columns) {
            LinearLayout row = bar();
            for (int j = 0; j < columns; j++) {
                int idx = i + j;
                JSONObject spec = tabs.optJSONObject(idx);
                TextView v = button(13);
                if (spec == null) v.setVisibility(INVISIBLE);
                else {
                    modeViews.add(v);
                    v.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33889999), null,
                            shape(Color.WHITE, 7, 0)));
                    v.addOnLayoutChangeListener((view, l, t, r, b, ol, ot, or, ob) -> {
                        if (idx == activeMode && (l != ol || t != ot || r != or || b != ob)) {
                            positionModeIndicator(false);
                        }
                    });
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
        close = button(12);
        close.setPadding(dp(10), 0, dp(11), 0);
        close.setOnClickListener(v -> root.closeSidebar());
        close.setMinimumWidth(dp(61));
        head.addView(close, WRAP, dp(34));
        top.addView(head, MATCH, WRAP);
        create = button(13);
        create.setTypeface(Typeface.DEFAULT_BOLD);
        create.setOnClickListener(v -> root.createSession());
        params = new LayoutParams(MATCH, dp(34));
        params.topMargin = dp(6);
        top.addView(create, params);
        LinearLayout title = bar();
        title.setPadding(dp(2), dp(6), 0, dp(3));
        heading = line("", 12, false);
        title.addView(heading, flex(dp(28)));
        manage = button(12);
        title.addView(manage, dp(44), dp(28));
        top.addView(title, MATCH, WRAP);
    }

    private void footer() {
        bottom.removeAllViews();
        rule = new View(getContext());
        bottom.addView(rule, MATCH, dp(1));
        LinearLayout buttons = bar();
        prefs = button(13);
        prefs.setOnClickListener(v -> root.openSettings());
        buttons.addView(prefs, dp(70), dp(32));
        version = line("", 11, false);
        version.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        buttons.addView(version, flex(dp(32)));
        buttons.setPadding(0, dp(6), 0, 0);
        bottom.addView(buttons, MATCH, WRAP);
    }

    /** Stays above the scrolling history, including when a card group is closed. */
    private final class UnreadReplies extends LinearLayout {
        private static final int MAX_ROWS = 3;
        final int rowHeight = dp(38);
        final TextView toggle = line("", 13, true);
        final ListView jumps = root.sessionList();
        JSONArray items;
        String summary;
        boolean expanded = true;
        final BaseAdapter adapter = new BaseAdapter() {
            public int getCount() { return items == null ? 0 : items.length(); }
            public JSONObject getItem(int i) { return items.optJSONObject(i); }
            public long getItemId(int i) { return i; }
            public View getView(int i, View recycled, ViewGroup parent) {
                LinearLayout cell = (LinearLayout) recycled;
                if (cell == null) {
                    cell = bar();
                    cell.setPadding(dp(8), 0, dp(8), 0);
                    cell.addView(line("", 12, false), WRAP, rowHeight);
                    cell.addView(line("", 12, false), flex(rowHeight));
                    cell.addView(line("", 14, false), WRAP, rowHeight);
                }
                JSONObject item = getItem(i);
                NativeSessionDrawer.Row row = rows.get(item.optString("session"));
                TextView card = (TextView) cell.getChildAt(0);
                card.setMaxWidth(parent.getWidth() / 3);
                card.setText(row == null || row.card.isEmpty() ? "" : row.card + "  ·  ");
                card.setTextColor(accent);
                TextView name = (TextView) cell.getChildAt(1);
                name.setText(item.optString("name"));
                name.setTextColor(ink);
                TextView jump = (TextView) cell.getChildAt(2);
                int count = unreadCount(item);
                jump.setText(count > 1 ? count + "  →" : "→");
                jump.setTextColor(accent);
                return cell;
            }
        };

        UnreadReplies() {
            super(NativeSidebar.this.getContext());
            setOrientation(VERTICAL);
            setVisibility(GONE);
            toggle.setPadding(dp(8), 0, dp(8), 0);
            toggle.setOnClickListener(v -> { expanded = !expanded; updateToggle(); });
            addView(toggle, MATCH, rowHeight);
            jumps.setDivider(null);
            jumps.setAdapter(adapter);
            jumps.setOnItemClickListener((parent, view, i, id) -> {
                JSONObject item = (JSONObject) adapter.getItem(i);
                root.select(rows.get(item == null ? "" : item.optString("session")));
            });
            addView(jumps, MATCH, WRAP);
        }

        private int unreadCount(JSONObject item) {
            return Math.max(1, item.optInt("unreadCount", 1));
        }

        private void updateToggle() {
            toggle.setText(summary + (expanded ? "    ︿" : "    ﹀"));
            jumps.setVisibility(expanded ? VISIBLE : GONE);
        }

        void bind(JSONObject spec, boolean modeChanged) throws JSONException {
            items = spec == null ? null : spec.optJSONArray("items");
            adapter.notifyDataSetChanged();
            if (adapter.getCount() == 0) { setVisibility(GONE); return; }
            if (modeChanged || getVisibility() == GONE) {
                expanded = true;
                jumps.setSelection(0);
            }
            setVisibility(VISIBLE);
            setBackground(shape(selected, 9, border));
            toggle.setTextColor(accent);
            int total = 0;
            for (int i = 0; i < items.length(); i++) total += unreadCount(items.getJSONObject(i));
            summary = spec.optString("label") + "  " + total;
            updateToggle();
        }

        @Override protected void onMeasure(int widthSpec, int heightSpec) {
            // Leave most of the space below the header for history, even in landscape.
            int rows = Math.min(MAX_ROWS, adapter.getCount());
            if (MeasureSpec.getMode(heightSpec) != MeasureSpec.UNSPECIFIED) {
                int available = MeasureSpec.getSize(heightSpec);
                rows = Math.min(rows, Math.max(1, available / (3 * rowHeight)));
            }
            jumps.getLayoutParams().height = rows * rowHeight;
            super.onMeasure(widthSpec, heightSpec);
        }
    }

    private final class GroupCell extends LinearLayout {
        final TextView arrow = line("›", 16, false);
        final TextView name = line("", 13, true);
        final TextView count = line("", 12, false);
        String groupId;
        boolean expanded;
        ObjectAnimator rotation;

        GroupCell() {
            super(NativeSidebar.this.getContext());
            setGravity(Gravity.CENTER_VERTICAL);
            setPadding(dp(6), 0, dp(6), 0);
            arrow.setGravity(Gravity.CENTER);
            addView(arrow, dp(19), dp(19));
            addView(name, flex(dp(30)));
            addView(count, WRAP, WRAP);
        }

        void bind(JSONObject item) {
            JSONObject group = item.optJSONObject("group");
            String id = (group != null ? group.optString("id") : "") + ":" + item.optString("name");
            boolean next = item.optBoolean("expanded");
            boolean sameGroup = id.equals(groupId);
            boolean animate = animateMotion() && NativeSidebar.this.isShown();
            if (!sameGroup || next != expanded || !animate) {
                if (rotation != null) rotation.cancel();
                float target = next ? 90f : 0f;
                if (sameGroup && animate) {
                    // ViewPropertyAnimator marks the row transient, which can pin it to
                    // a list position even when that position becomes a session.
                    rotation = ObjectAnimator.ofFloat(arrow, View.ROTATION, target);
                    rotation.setDuration(180L);
                    rotation.setInterpolator(NativeSessionDrawer.EASING);
                    rotation.start();
                } else arrow.setRotation(target);
            }
            groupId = id;
            expanded = next;
            arrow.setTextColor(muted);
            name.setTextColor(ink);
            name.setText(item.optString("name"));
            boolean unread = item.optBoolean("unread");
            count.setTextColor(unread ? accent : muted);
            count.setBackground(unread ? shape(selected, 6, 0) : null);
            int inset = unread ? dp(6) : 0;
            count.setPadding(inset, dp(2), inset, dp(2));
            count.setText(item.optString("count"));
            setOnClickListener(v -> action(group, false));
        }
    }

    private final class History extends BaseAdapter {
        public int getCount() { return entries == null ? 0 : entries.length(); }
        public JSONObject getItem(int i) { return entries.optJSONObject(i); }
        public long getItemId(int i) { return i; }
        public int getViewTypeCount() { return 2; }
        public int getItemViewType(int i) { return getItem(i).has("group") ? 0 : 1; }

        public View getView(int i, View recycled, ViewGroup parent) {
            JSONObject item = getItem(i);
            if (item.has("group")) {
                GroupCell group = recycled instanceof GroupCell ? (GroupCell) recycled : new GroupCell();
                group.bind(item);
                return group;
            }
            LinearLayout cell = recycled instanceof GroupCell ? null : (LinearLayout) recycled;
            if (cell == null) {
                cell = bar();
                cell.setMinimumHeight(dp(32));
                cell.setPadding(dp(8), 0, dp(2), 0);
                LinearLayout body = column();
                body.setPadding(0, dp(6), dp(4), dp(6));
                LinearLayout headline = bar();
                headline.addView(line("", 13, false), flex(dp(20)));
                TextView badge = line("", 11, true);
                badge.setPadding(dp(6), 0, dp(6), 0);
                headline.addView(badge, WRAP, dp(20));
                body.addView(headline, MATCH, WRAP);
                TextView preview = line("", 11, false);
                preview.setSingleLine(false);
                preview.setPadding(0, dp(1), 0, 0);
                body.addView(preview, MATCH, WRAP);
                body.addView(line("", 11, false), MATCH, dp(17));
                cell.addView(body, flex(WRAP));
                cell.addView(button(12), dp(28), dp(32));
                TextView more = button(15);
                more.setText("···");
                more.setContentDescription("对话操作");
                cell.addView(more, dp(28), dp(32));
            }
            NativeSessionDrawer.Row row = rows.get(item.optString("session"));
            LinearLayout body = (LinearLayout) cell.getChildAt(0);
            LinearLayout headline = (LinearLayout) body.getChildAt(0);
            TextView title = (TextView) headline.getChildAt(0), badge = (TextView) headline.getChildAt(1);
            badge.setText(item.optString("badge"));
            badge.setVisibility(badge.length() > 0 ? VISIBLE : GONE);
            if (badge.length() > 0) {
                badge.setTextColor(accent);
                badge.setBackground(shape(selected, 6, border));
            }
            TextView preview = (TextView) body.getChildAt(1);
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
            cell.setBackground(new RippleDrawable(
                    ColorStateList.valueOf(track),
                    shape(row != null && active.equals(row.id) ? selected : Color.TRANSPARENT, 8, 0), null));
            return cell;
        }
    }
}
