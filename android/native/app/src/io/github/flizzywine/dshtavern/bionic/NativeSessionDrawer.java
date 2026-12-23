package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.animation.PathInterpolator;
import android.webkit.WebView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** The root watches a stroke without intercepting it until Web has yielded
 * the horizontal axis. Once handed over, input and animation stay in Android. */
final class NativeSessionDrawer extends FrameLayout {
    private static final int MATCH = LayoutParams.MATCH_PARENT;
    private static final int WRAP = LayoutParams.WRAP_CONTENT;
    final DrawerChannel channel = new DrawerChannel(this);
    private final float density;
    private final int slop;
    private WebView web;
    private LinearLayout sheet;
    private NativeSidebar sidebar;
    private View scrim;
    private View sessionCover;
    private boolean sessionSkeleton, sessionRevealed;
    private TextView heading, full, create, empty, settings;
    private final NativeComposer composer = new NativeComposer(this);
    private DrawerPages pages;
    private boolean navigation;
    boolean sessionActions, directPanels;
    boolean reduced;
    private ListView list;
    private final List<Row> rows = new ArrayList<>();
    private final Rows adapter = new Rows();
    private String active = "";
    int bg, ink, accent, muted, selected;
    private int width, serial, pending, panelRequest, directRequest;
    private boolean supportsPanelReady, waitingForExpansion;
    private final Runnable panelTimeout = () -> {
        if (directRequest != 0) cancelPanel(true);
        else if (!this.collapsed || pages.nav.active()) hide();
        else panelRequest = 0;
    };
    private boolean collapsed, open, dragging, down, eligible, cancelled, startedOpen;
    private float progress, start, x, y, dx, velocity;
    private long lastUp;
    private VelocityTracker tracker;
    private ValueAnimator animation;
    private JSONObject deferredList;
    private boolean touchingSessions;
    private boolean sessionFrameReady;
    static final PathInterpolator EASING = new PathInterpolator(.25f, .46f, .28f, 1f);
    private final Runnable timeout = () -> {
        if (pending != 0) {
            finish(false);
            channel.disconnect();
        }
    };

    NativeSessionDrawer(Context context) {
        super(context);
        density = getResources().getDisplayMetrics().density;
        slop = ViewConfiguration.get(context).getScaledTouchSlop();
    }

    int dp(int n) { return Math.round(density * n); }

    void attach(WebView view) {
        web = view;
        HapticSoundEngine.prepareSelection(getContext());

        // A separate opaque surface stays behind the sliding sheet. The web
        // renderer keeps drawing beneath it so visual-state callbacks can run.
        sessionCover = new View(getContext()) {
            private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);

            @Override protected void onDraw(Canvas canvas) {
                super.onDraw(canvas);
                if (!sessionSkeleton) return;
                // Only slow loads need a quiet, static hint in the chat area.
                // Never show a separate loading page, title or progress spinner.
                line.setColor((ink & 0x00ffffff) | 0x13000000);
                float left = getPaddingLeft() + dp(24);
                float available = Math.max(0, getWidth() - left - getPaddingRight() - dp(24));
                float top = getPaddingTop() + dp(82);
                for (float portion : new float[] {.52f, .76f, .36f}) {
                    canvas.drawRoundRect(left, top, left + available * portion,
                            top + dp(10), dp(5), dp(5), line);
                    top += dp(20);
                }
            }
        };
        sessionCover.setVisibility(INVISIBLE);
        sessionCover.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        addView(sessionCover, new LayoutParams(MATCH, MATCH));

        scrim = new View(getContext());
        scrim.setBackgroundColor(0x59000000);
        scrim.setContentDescription("关闭会话侧栏");
        scrim.setOnClickListener(v -> settle(false));
        scrim.setVisibility(INVISIBLE);
        addView(scrim, new LayoutParams(MATCH, MATCH));

        sheet = new LinearLayout(getContext());
        sheet.setOrientation(LinearLayout.VERTICAL);
        sheet.setClickable(true);
        sheet.setAccessibilityPaneTitle("会话");
        sheet.setVisibility(INVISIBLE);
        addView(sheet, new LayoutParams(1, MATCH, Gravity.LEFT));
        sidebar = new NativeSidebar(this);
        sheet.addView(sidebar, MATCH, MATCH);
        sidebar.setVisibility(GONE);
        LinearLayout header = new LinearLayout(getContext());
        heading = label(20, true);
        heading.setSingleLine();
        heading.setEllipsize(TextUtils.TruncateAt.END);
        header.addView(heading, new LinearLayout.LayoutParams(0, MATCH, 1));
        sheet.addView(header, MATCH, dp(60));
        create = label(16, true);
        create.setText("＋  新建对话");
        create.setOnClickListener(v -> createSession());
        sheet.addView(create, MATCH, dp(48));
        list = sessionList();
        list.setDivider(null);
        list.setSelector(android.R.color.transparent);
        list.setAdapter(adapter);
        list.setOnItemClickListener((parent, item, index, id) -> select((Row) item.getTag()));
        list.setOnItemLongClickListener((parent, item, index, id) -> {
            Row row = (Row) item.getTag();
            pages.actions(row, navigation);
            return true;
        });
        empty = label(15, false);
        empty.setText("当前模式还没有会话\n可在完整侧栏中开始新对话");
        empty.setGravity(Gravity.CENTER);
        sheet.addView(empty, new LinearLayout.LayoutParams(MATCH, 0, 1));
        sheet.addView(list, new LinearLayout.LayoutParams(MATCH, 0, 1));
        list.setEmptyView(empty);
        full = label(16, true);
        full.setText("完整侧栏    ›");
        full.setOnClickListener(v -> showFull());
        LinearLayout footer = new LinearLayout(getContext());
        footer.addView(full, new LinearLayout.LayoutParams(0, MATCH, 1));
        settings = label(15, true);
        settings.setText("设置");
        settings.setOnClickListener(v -> openSettings(null));
        footer.addView(settings, WRAP, MATCH);
        sheet.addView(footer, MATCH, dp(56));
        pages = new DrawerPages(this);
        addView(pages.nav, MATCH, MATCH);
        theme(Color.WHITE, true);
    }

    TextView label(int size, boolean bold) {
        TextView v = new TextView(getContext());
        v.setTextSize(size);
        if (bold) v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setGravity(Gravity.CENTER_VERTICAL);
        v.setPadding(dp(16), 0, dp(16), 0);
        return v;
    }

    RippleDrawable surface(int color) {
        GradientDrawable card = new GradientDrawable();
        card.setColor(color);
        card.setCornerRadius(dp(14));
        return new RippleDrawable(ColorStateList.valueOf(0x33889999), card, null);
    }

    void theme(int background, boolean light) {
        if (sheet == null || bg == background) return;
        bg = background;
        sessionCover.setBackgroundColor(background | 0xff000000);
        ink = light ? 0xff29201a : 0xfffaf9f5;
        muted = light ? 0xff71655d : 0xffbdb5ad;
        accent = light ? 0xff954526 : 0xffefac90;
        selected = light ? 0x21c27d5d : 0x33d4896c;
        sheet.setBackgroundColor(sidebar.getVisibility() == VISIBLE ? sidebar.background : bg);
        sessionCover.invalidate();
        heading.setTextColor(ink);
        empty.setTextColor(muted);
        create.setTextColor(accent);
        create.setBackground(surface(Color.TRANSPARENT));
        settings.setTextColor(accent);
        settings.setBackground(surface(Color.TRANSPARENT));
        full.setTextColor(ink);
        full.setBackground(surface(Color.TRANSPARENT));
        adapter.notifyDataSetChanged();
    }

    void insets(Insets bars, int ime) {
        if (pages != null) pages.nav.insets(bars, ime);
        if (sessionCover != null) sessionCover.setPadding(bars.left, bars.top, bars.right, bars.bottom);
        if (sheet != null) sheet.setPadding(bars.left + dp(10), bars.top + dp(8), bars.right + dp(10), Math.max(bars.bottom, dp(10)));
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        if (sheet != null) {
            width = MeasureSpec.getSize(widthSpec);
            sheet.getLayoutParams().width = width;
        }
        super.onMeasure(widthSpec, heightSpec);
    }

    @Override protected void onSizeChanged(int w, int h, int oldW, int oldH) {
        super.onSizeChanged(w, h, oldW, oldH);
        if (sheet == null || w == oldW) return;
        if (oldW != 0) hide();
        else move(0);
    }

    void update(JSONObject data) throws JSONException {
        // Switching sessions can publish several snapshots while the sheet slides away.
        // Keep the adapter and its backing rows intact until the motion ends or reverses.
        // Rebinding a ListView detaches its pressed child and cancels long-click.
        if ((touchingSessions || (!open && progress > 0 && !dragging)) && data.getBoolean("collapsed")) {
            deferredList = data;
            return;
        }
        deferredList = null;
        applyList(data);
    }

    private void flushList() {
        if (deferredList == null) return;
        JSONObject data = deferredList;
        deferredList = null;
        try {
            applyList(data);
        } catch (JSONException invalid) {
            channel.disconnect();
        }
    }

    private void applyList(JSONObject data) throws JSONException {
        JSONArray items = data.getJSONArray("rows");
        List<Row> next = new ArrayList<>();
        for (int i = 0; i < items.length(); i++) next.add(new Row(items.getJSONObject(i)));
        rows.clear();
        rows.addAll(next);
        active = data.optString("active");
        collapsed = data.getBoolean("collapsed");
        supportsPanelReady = data.optBoolean("panelReady");
        sessionActions = data.optInt("navigation") >= 4;
        navigation = data.optInt("navigation") >= 2;
        directPanels = data.optInt("navigation") >= 5;
        settings.setVisibility(directPanels ? VISIBLE : GONE);
        create.setText(data.optBoolean("play") ? "＋  选择人物卡" : "＋  新建对话");
        if (!collapsed) {
            if (panelRequest == 0) hide();
            else if (waitingForExpansion) {
                // Older web clients publish the expanded sidebar after the click.
                waitingForExpansion = false;
                hideAfterDraw(panelRequest);
            }
        }
        heading.setText("会话  ·  " + rows.size());
        JSONObject layout = data.optJSONObject("layout");
        if (layout != null) {
            for (int i = 1; i < sheet.getChildCount(); i++) sheet.getChildAt(i).setVisibility(GONE);
            sidebar.setVisibility(VISIBLE);
            sidebar.bind(layout, active, rows);
            sheet.setBackgroundColor(sidebar.background);
        } else {
            sidebar.setVisibility(GONE);
            for (int i = 1; i < sheet.getChildCount(); i++) sheet.getChildAt(i).setVisibility(VISIBLE);
            sheet.setBackgroundColor(bg);
            adapter.notifyDataSetChanged();
        }
    }

    void receive(String type, JSONObject data) throws JSONException {
        if ("panelFailed".equals(type) || "panelClosed".equals(type)) {
            if (directRequest == 0 || directRequest != data.optInt("request")) return;
            removeCallbacks(panelTimeout);
            directRequest = panelRequest = 0;
            if ("panelFailed".equals(type)) {
                Toast.makeText(getContext(), "暂时无法打开，请重试", Toast.LENGTH_SHORT).show();
            } else if (data.optBoolean("restore") && collapsed && web.isShown() && pending == 0) {
                // Reuse the mounted ListView, including scroll position and unfolded groups.
                if (animation != null) animation.cancel();
                open = true;
                move(1);
            }
            return;
        }
        if ("settingsReady".equals(type) || "panelReady".equals(type)) {
            if (panelRequest != 0 && data.optInt("request") == panelRequest) {
                if (data.optBoolean("terminal")) directRequest = 0;
                hideAfterDraw(panelRequest);
            }
            return;
        }
        if ("compose".equals(type)) {
            if (collapsed && pending == 0 && !open && !pages.nav.active() && web.isShown()) composer.open(data);
            else channel.send("cancelDraft", data.optString("id"), 0);
            return;
        }
        if (composer.receive(type, data) || pages.receive(type, data)) return;
        if ("show".equals(type) || "drag".equals(type)) {
            if (!collapsed || pending != 0 || width == 0 || !web.isShown()) return;
            reduced = data.optBoolean("reduced");
            if ("show".equals(type)) settle(true);
            else if (eligible && !startedOpen && !cancelled) {
                // A fast fling can have ended before the renderer's lock arrives.
                if (down) {
                    dragging = true;
                    start = 0;
                    move(DrawerMotion.position(0, dx, width));
                } else if (SystemClock.uptimeMillis() - lastUp < 300) {
                    settle(DrawerMotion.settle(DrawerMotion.position(0, dx, width), velocity, false, false));
                }
            }
        } else if (pending != 0 && data.optInt("request") == pending) {
            if ("ready".equals(type)) {
                web.postVisualStateCallback(pending, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long request) {
                        if (pending == request) {
                            sessionFrameReady = true;
                            revealSessionIfReady();
                        }
                    }
                });
            }
            if ("failed".equals(type)) finish(false);
        }
    }

    void blockDrawer(boolean block) {
        sheet.setImportantForAccessibility(block ? IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS : IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        scrim.setImportantForAccessibility(block ? IMPORTANT_FOR_ACCESSIBILITY_NO : IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    int nextRequest() { return ++serial; }
    void closeSidebar() { settle(false); }
    void archivedMenu(String id, String title) { pages.archived(id, title); }
    void sessionMenu(Row row) { pages.actions(row, navigation); }
    private void hideAfterDraw(int token) {
        // A DOM update can precede Chromium's first drawable frame.
        web.postVisualStateCallback(token, new WebView.VisualStateCallback() {
            @Override public void onComplete(long request) {
                if (panelRequest == request) hide();
            }
        });
    }

    void openSessionMenu(JSONObject menu) {
        if (menu != null && !menu.optBoolean("disabled")) openPanel("sidebar", menu.optString("id"));
    }

    void openSettings(String id) {
        if (directPanels) openPanel("panel", "settings");
        else if (id != null) openPanel("sidebar", id, true);
        else Toast.makeText(getContext(), "设置入口暂不可用", Toast.LENGTH_SHORT).show();
    }

    void openPanel(String type, String id) { openPanel(type, id, supportsPanelReady); }

    private void openPanel(String type, String id, boolean expectsReady) {
        if (panelRequest != 0) return;
        waitingForExpansion = !expectsReady;
        panelRequest = nextRequest();
        postDelayed(panelTimeout, 2000);
        if ("panel".equals(type)) directRequest = panelRequest;
        channel.send(type, id, expectsReady ? panelRequest : 0);
    }

    private void cancelPanel(boolean failed) {
        removeCallbacks(panelTimeout);
        int token = directRequest;
        directRequest = panelRequest = 0;
        channel.send("cancelPanel", null, token);
        if (failed) Toast.makeText(getContext(), "暂时无法打开，请重试", Toast.LENGTH_SHORT).show();
    }

    void revealConfirmation() {
        waitingForExpansion = false;
        panelRequest = nextRequest();
        postDelayed(panelTimeout, 2000);
        hideAfterDraw(panelRequest);
    }

    void createSession() {
        if (directPanels) openPanel("panel", "create");
        else openPanel("create", null);
    }

    void showFull() {
        openPanel("full", null);
    }

    ListView sessionList() {
        return new ListView(getContext()) {
            @Override public boolean dispatchTouchEvent(MotionEvent event) {
                int action = event.getActionMasked();
                boolean handled = super.dispatchTouchEvent(event);
                if (action == MotionEvent.ACTION_DOWN) touchingSessions = handled;
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                    touchingSessions = false;
                    // Let the row's queued click run before replacing its binding.
                    if (deferredList != null) NativeSessionDrawer.this.post(() -> {
                        if (!touchingSessions && open && !dragging) flushList();
                    });
                }
                return handled;
            }

            @Override public boolean shouldDelayChildPressedState() { return false; }
        };
    }

    void select(Row row) {
        if (pending != 0 || row == null) return;
        HapticSoundEngine.sessionSelected(getContext());
        pages.nav.clear();
        if (!active.equals(row.id)) {
            int request = pending = nextRequest();
            sessionFrameReady = sessionRevealed = false;
            sessionCover.animate().cancel();
            showSessionSkeleton(false);
            sessionCover.setAlpha(1);
            sessionCover.setVisibility(VISIBLE);
            accessibility();
            postDelayed(timeout, 10000);
            // Begin the exit now and let target rendering run concurrently.
            postOnAnimation(() -> {
                if (pending == request) channel.send("select", row.id, request);
            });
        }
        settle(false);
    }

    private void showSessionSkeleton(boolean show) {
        if (sessionSkeleton == show) return;
        sessionSkeleton = show;
        sessionCover.invalidate();
    }

    private void revealSessionIfReady() {
        if (pending == 0 || !sessionFrameReady) return;
        if (!sessionRevealed) {
            sessionRevealed = true;
            int request = pending;
            // A warm target joins the running drawer motion immediately. A
            // cold target fades in as soon as its own drawable frame arrives.
            if (!reduced && ValueAnimator.areAnimatorsEnabled()) {
                sessionCover.animate().alpha(0).setDuration(140).withEndAction(() -> {
                    if (pending == request || pending == 0) clearSessionCover();
                }).start();
            } else clearSessionCover();
        }
        // Keep the selection lock until the drawer motion also finishes.
        if (progress == 0) finish(true);
    }

    private void clearSessionCover() {
        sessionCover.animate().cancel();
        sessionCover.setVisibility(INVISIBLE);
        showSessionSkeleton(false);
        sessionCover.setAlpha(1);
    }

    private void finish(boolean ok) {
        removeCallbacks(timeout);
        sessionFrameReady = false;
        pending = 0;
        if (!ok || !sessionRevealed) clearSessionCover();
        sessionRevealed = false;
        if (!ok) {
            Toast.makeText(getContext(), "未能确认会话已打开，请重新选择", Toast.LENGTH_SHORT).show();
            if (collapsed && web.isShown()) settle(true);
        }
        accessibility();
    }

    boolean back() {
        if (directRequest != 0) {
            if (panelRequest != 0) cancelPanel(false);
            else channel.send("panelBack", null, directRequest);
            return true;
        }
        if (panelRequest != 0) { hide(); return true; }
        if (pages != null && pages.nav.back()) return true;
        if (progress == 0 && !open && !dragging) return false;
        dragging = false;
        eligible = false;
        settle(false);
        return true;
    }

    void reset() {
        if (web == null) return;
        deferredList = null;
        composer.clear();
        directRequest = 0;
        hide();
        finish(true);
        clearSessionCover();
        rows.clear();
        active = "";
        collapsed = false;
        adapter.notifyDataSetChanged();
    }

    void hide() {
        touchingSessions = false;
        removeCallbacks(panelTimeout);
        panelRequest = 0;
        if (pages != null) pages.clear();
        if (animation != null) animation.cancel();
        dragging = eligible = open = false;
        move(0);
    }

    private void move(float fraction) {
        progress = fraction;
        int visibility = progress > 0 ? VISIBLE : INVISIBLE;
        if (sheet.getVisibility() != visibility) {
            sheet.setVisibility(visibility);
            scrim.setVisibility(visibility);
            accessibility();
        }
        sheet.setTranslationX((progress - 1) * width);
        scrim.setAlpha(progress);
        web.setTranslationX(DrawerMotion.contentOffset(progress, width, dp(32)));
        if (progress == 0) {
            flushList();
            // Closing the sheet alone never reveals old web content. Only
            // show inline skeleton lines if the target genuinely is not ready.
            if (pending != 0 && !sessionFrameReady) showSessionSkeleton(true);
            revealSessionIfReady();
        }
    }

    private void accessibility() {
        web.setImportantForAccessibility(progress > 0 || pending != 0
                ? IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS : IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    private void settle(boolean target) {
        if (target) flushList();
        open = target;
        if (animation != null) animation.cancel();
        float end = target ? 1 : 0;
        if (reduced || progress == end || !ValueAnimator.areAnimatorsEnabled()) {
            move(end);
            return;
        }
        animation = ValueAnimator.ofFloat(progress, end);
        animation.setInterpolator(EASING);
        int duration = DrawerMotion.durationMs(target, end - progress);
        animation.setDuration(pending == 0 ? duration : Math.min(180, duration));
        animation.addUpdateListener(a -> move((float) a.getAnimatedValue()));
        animation.start();
    }

    static final class Row {
        final String id, title, card, editTitle;
        final boolean pinned, favorite, play;
        Row(String id, String title) {
            this.id = id;
            this.title = this.editTitle = title;
            card = "";
            pinned = favorite = play = false;
        }
        Row(JSONObject item) throws JSONException {
            id = item.getString("id");
            title = item.getString("title");
            card = item.getString("card");
            pinned = item.optBoolean("pinned");
            favorite = item.optBoolean("favorite");
            play = item.has("editTitle");
            editTitle = item.optString("editTitle", title);
        }
    }

    final class Rows extends BaseAdapter {
        @Override public int getCount() { return rows.size(); }
        @Override public Row getItem(int i) { return rows.get(i); }
        @Override public long getItemId(int i) { return i; }
        @Override public View getView(int i, View reused, ViewGroup parent) {
            LinearLayout cell = (LinearLayout) reused;
            if (cell == null) {
                cell = new LinearLayout(getContext());
                cell.setOrientation(LinearLayout.VERTICAL);
                cell.setGravity(Gravity.CENTER_VERTICAL);
                cell.setMinimumHeight(dp(60));
                cell.setPadding(0, dp(9), 0, dp(9));
                cell.addView(label(16, false), MATCH, WRAP);
                cell.addView(label(13, false), MATCH, WRAP);
                for (int j = 0; j < 2; j++) {
                    TextView line = (TextView) cell.getChildAt(j);
                    line.setSingleLine();
                    line.setEllipsize(TextUtils.TruncateAt.END);
                }
            }
            Row row = getItem(i);
            cell.setTag(row);
            cell.setAlpha(1f);
            boolean current = active.equals(row.id);
            // Let View handle taps on release instead of waiting for ListView's
            // pressed-state timeout. Scrolling still cancels the child's touch.
            cell.setOnClickListener(v -> select((Row) v.getTag()));
            cell.setOnLongClickListener(v -> {
                pages.actions((Row) v.getTag(), navigation);
                return true;
            });
            GradientDrawable background = new GradientDrawable();
            background.setCornerRadius(dp(14));
            background.setColor(new ColorStateList(
                    new int[][]{{android.R.attr.state_pressed}, {}},
                    new int[]{(accent & 0xffffff) | 0x55000000, current ? selected : Color.TRANSPARENT}));
            cell.setBackground(background);
            TextView title = (TextView) cell.getChildAt(0);
            title.setText((row.pinned ? "↑  " : row.favorite ? "★  " : "") + row.title);
            title.setTextColor(current ? accent : ink);
            title.setTypeface(current ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            TextView card = (TextView) cell.getChildAt(1);
            card.setText(row.card);
            card.setTextColor(muted);
            card.setVisibility(row.card.isEmpty() ? GONE : VISIBLE);
            return cell;
        }
    }

    private boolean intercepted;

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        if ((pending != 0 || panelRequest != 0) && web.isShown()) return true;
        if (!collapsed || pages.nav.active()) return super.dispatchTouchEvent(e);
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            flushList();
            if (tracker != null) tracker.recycle();
            tracker = VelocityTracker.obtain();
            x = e.getX();
            y = e.getY();
            dx = velocity = 0;
            down = eligible = true;
            intercepted = cancelled = dragging = false;
            startedOpen = progress > 0 || open;
            start = progress;
        }
        if (!down) return super.dispatchTouchEvent(e);
        tracker.addMovement(e);
        dx = e.getX() - x;
        float dy = e.getY() - y;
        if (action == MotionEvent.ACTION_CANCEL || e.getPointerCount() != 1) cancelled = true;
        if (startedOpen && eligible && !dragging && !cancelled && Math.max(Math.abs(dx), Math.abs(dy)) > slop) {
            if (Math.abs(dx) <= Math.abs(dy)) eligible = false;
            else {
                if (animation != null) animation.cancel();
                start = progress;
                dragging = true;
            }
        }
        if (dragging && !intercepted) {
            MotionEvent cancel = MotionEvent.obtain(e);
            cancel.setAction(MotionEvent.ACTION_CANCEL);
            super.dispatchTouchEvent(cancel);
            cancel.recycle();
            intercepted = true;
        }
        if (dragging && !cancelled) move(DrawerMotion.position(start, dx, width));
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            down = false;
            lastUp = e.getEventTime();
            tracker.computeCurrentVelocity(1000);
            velocity = tracker.getXVelocity() / density;
            tracker.recycle();
            tracker = null;
            if (dragging) {
                dragging = false;
                settle(DrawerMotion.settle(progress, velocity, startedOpen, cancelled));
            }
        }
        return intercepted || super.dispatchTouchEvent(e);
    }
}
