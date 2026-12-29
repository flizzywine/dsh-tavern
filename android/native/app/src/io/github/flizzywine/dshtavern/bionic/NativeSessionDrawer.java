package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.animation.PathInterpolator;
import android.webkit.WebView;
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
    // WebView may need a few frames to mount settings or the card picker while
    // it is restoring a heavy page. Keep the drawer handoff alive until the
    // web side has either confirmed the panel or reported a real failure.
    private static final long PANEL_TIMEOUT_MS = 6000;
    final DrawerChannel channel = new DrawerChannel(this);
    private final float density;
    private final int slop;
    private WebView web;
    NativeStoryReader reader;
    private LinearLayout sheet;
    private NativeSidebar sidebar;
    private NativeRightDrawer right;
    private View scrim;
    private DrawerPages pages;
    private boolean layoutReady;
    boolean reduced;
    private final List<Row> rows = new ArrayList<>();
    private String active = "", pendingSession = "", unresolvedSession = "";
    int bg, ink, accent, muted, selected;
    private int width, serial, pending, panelRequest, directRequest, cancelledRequest, revealFallbackRequest;
    private boolean sceneHandoff;
    private final Runnable panelTimeout = () -> {
        if (directRequest != 0) cancelPanel(true);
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
    // Fallback NEVER reveals on its own: when the review has not confirmed
    // visibility, the page may be showing an old session or a blank frame.
    // Only re-ask checkReveal and keep the list covering the WebView; reveal
    // happens solely on revealReady (or legacy ready without sceneHandoff),
    // and the overall timeout runs cancelSelection(true) recovery instead.
    private final Runnable revealFallback = this::onRevealFallback;

    private void onRevealFallback() {
        int request = revealFallbackRequest;
        if (request != 0 && pending == request && !sessionFrameReady) {
            channel.send("checkReveal", null, request);
            postDelayed(revealFallback, 150);
        } else {
            revealFallbackRequest = 0;
        }
    }
    static final PathInterpolator EASING = new PathInterpolator(.25f, .46f, .28f, 1f);
    private final Runnable timeout = () -> {
        if (pending != 0) {
            // The page has its own request deadline. Keep the real sidebar
            // available for retry; do not disconnect and expose an old frame.
            if (sceneHandoff) cancelSelection(true);
            else {
                int request = pending;
                finish(false);
                channel.send("revealSession", null, request);
            }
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
        right = new NativeRightDrawer(this, web);
        HapticSoundEngine.prepareSelection(getContext());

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
        ink = light ? 0xff29201a : 0xfffaf9f5;
        muted = light ? 0xff71655d : 0xffbdb5ad;
        accent = light ? 0xff954526 : 0xffefac90;
        selected = light ? 0x21c27d5d : 0x33d4896c;
        int drawerBackground = sidebar.getVisibility() == VISIBLE ? sidebar.background : bg;
        sheet.setBackgroundColor(pending != 0 || cancelledRequest != 0 ? drawerBackground | 0xff000000 : drawerBackground);
    }

    void insets(Insets bars, int ime) {
        if (reader != null) reader.insets(bars, ime);
        if (pages != null) pages.nav.insets(bars, ime);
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
        if (right != null && (w != oldW || h != oldH)) right.abort();
        if (sheet == null || w == oldW) return;
        if (pending != 0 && !sessionFrameReady) move(1);
        else if (oldW != 0) hide();
        else move(0);
    }

    void update(JSONObject data) throws JSONException {
        sceneHandoff = data.optInt("sceneHandoff") >= 2;
        // Switching sessions can publish several snapshots while the sheet slides away.
        // Keep the bound rows intact until the motion ends or reverses.
        if (pending != 0 || ((touchingSessions || (!open && progress > 0 && !dragging)) && data.getBoolean("collapsed"))) {
            deferredList = data;
            return;
        }
        deferredList = null;
        applyList(data);
    }

    private void flushList() {
        if (pending != 0 || deferredList == null) return;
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
        if (!collapsed && panelRequest == 0 && cancelledRequest == 0) hide();
        JSONObject layout = data.optJSONObject("layout");
        if (layout != null) {
            layoutReady = true;
            sidebar.setVisibility(VISIBLE);
            sidebar.bind(layout, active, rows);
            sheet.setBackgroundColor(cancelledRequest != 0 ? sidebar.background | 0xff000000 : sidebar.background);
        }
    }

    void receive(String type, JSONObject data) throws JSONException {
        if ("rightStart".equals(type)) {
            int id = data.getInt("request");
            boolean tap = data.optBoolean("tap");
            if (id <= 0 || !collapsed || pending != 0 || cancelledRequest != 0 || directRequest != 0 ||
                    panelRequest != 0 || pages.nav.active() || open || progress > 0 || dragging ||
                    right.active() || width == 0 || !web.isShown() || web.getHeight() == 0 ||
                    (!tap && (!eligible || startedOpen || cancelled || (!down && SystemClock.uptimeMillis() - lastUp >= 300)))) {
                channel.send("rightAbort", null, id);
                return;
            }
            right.begin(id, data.optBoolean("closing"), data.optBoolean("reduced"), tap);
            if (!tap) {
                right.move(dx);
                if (!down) right.release(velocity, false, false);
            }
            return;
        }
        if ("rightStaged".equals(type) || "rightDone".equals(type)) {
            right.ready(data.getInt("request"), "rightDone".equals(type));
            return;
        }
        if ("rightFailed".equals(type)) {
            right.fail(data.getInt("request"));
            return;
        }
        if ("cancelled".equals(type)) {
            if (cancelledRequest != 0 && data.optInt("request") == cancelledRequest) {
                cancelledRequest = 0;
                sheet.setBackgroundColor(sidebar.background);
                flushList();
                active = data.optString("id", active);
            }
            return;
        }
        if ("panelFailed".equals(type) || "panelClosed".equals(type)) {
            if (directRequest == 0 || directRequest != data.optInt("request")) return;
            removeCallbacks(panelTimeout);
            directRequest = panelRequest = 0;
            if ("panelFailed".equals(type)) {
                Toast.makeText(getContext(), "暂时无法打开，请重试", Toast.LENGTH_SHORT).show();
            } else if (data.optBoolean("restore") && collapsed && web.isShown() && pending == 0) {
                // Reuse the mounted sidebar, including scroll position and unfolded groups.
                if (animation != null) animation.cancel();
                open = true;
                move(1);
            }
            return;
        }
        if ("panelReady".equals(type)) {
            if (panelRequest != 0 && data.optInt("request") == panelRequest) {
                if (data.optBoolean("terminal")) directRequest = 0;
                hideAfterDraw(panelRequest);
            }
            return;
        }
        if (pages.receive(type, data)) return;
        if ("show".equals(type) || "drag".equals(type)) {
            if (right.active()) return;
            if (!layoutReady || !collapsed || pending != 0 || width == 0 || !web.isShown()) return;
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
                        if (pending == request && !sessionFrameReady) {
                            // The DOM may have changed while Chromium posted a
                            // visual state. Ask the new page bridge to revalidate.
                            if (sceneHandoff) {
                                channel.send("checkReveal", null, pending);
                                revealFallbackRequest = pending;
                                removeCallbacks(revealFallback);
                                postDelayed(revealFallback, 100);
                            } else revealSession((int) request);
                        }
                    }
                });
            }
            if ("revealReady".equals(type) && sceneHandoff) revealSession(data.optInt("request"));
            if ("revealHold".equals(type)) {
                // Page explicitly reports "still waiting" (revealHold): keep
                // polling checkReveal via revealFallback, never reveal early.
                revealFallbackRequest = pending;
            }
            if ("failed".equals(type)) {
                if (sceneHandoff && !sessionFrameReady) cancelledRequest = pending;
                finish(false);
            }
        }
    }

    private void revealSession(int request) {
        if (pending != request || sessionFrameReady) return;
        removeCallbacks(revealFallback);
        revealFallbackRequest = 0;
        sessionFrameReady = true;
        // Release CSS and JS clocks when the real list starts sliding away.
        channel.send("revealSession", null, request);
        if (pending == request) settle(false);
    }

    void blockDrawer(boolean block) {
        sheet.setImportantForAccessibility(block ? IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS : IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        scrim.setImportantForAccessibility(block ? IMPORTANT_FOR_ACCESSIBILITY_NO : IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    int nextRequest() { return ++serial; }
    void closeSidebar() { settle(false); }
    void archivedMenu(String id, String title) { pages.archived(id, title); }
    void sessionMenu(Row row) { pages.actions(row); }
    private void hideAfterDraw(int token) {
        // A DOM update can precede Chromium's first drawable frame.
        web.postVisualStateCallback(token, new WebView.VisualStateCallback() {
            @Override public void onComplete(long request) {
                if (panelRequest == request) hide();
            }
        });
    }

    void openSettings() { openPanel("settings"); }

    void openPanel(String id) {
        if (panelRequest != 0 || cancelledRequest != 0) return;
        panelRequest = directRequest = nextRequest();
        postDelayed(panelTimeout, PANEL_TIMEOUT_MS);
        channel.send("panel", id, panelRequest);
    }

    private void cancelPanel(boolean failed) {
        removeCallbacks(panelTimeout);
        int token = directRequest;
        directRequest = panelRequest = 0;
        channel.send("cancelPanel", null, token);
        if (failed) Toast.makeText(getContext(), "暂时无法打开，请重试", Toast.LENGTH_SHORT).show();
    }

    void createSession() { openPanel("create"); }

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
        if (active.equals(row.id) && cancelledRequest == 0 && !unresolvedSession.equals(row.id)) {
            settle(false);
            return;
        }
        cancelledRequest = 0;
        int request = pending = nextRequest();
        pendingSession = row.id;
        sessionFrameReady = false;
        if (animation != null) animation.cancel();
        open = true;
        dragging = eligible = false;
        // Retain the actual full-width list and its pressed-row feedback.
        // Start loading at once, with no intermediate native loading page.
        sheet.setBackgroundColor(sidebar.background | 0xff000000);
        move(1);
        accessibility();
        postDelayed(timeout, 10000);
        channel.send("select", row.id, request, "scene", null);
    }

    private void cancelSelection(boolean timedOut) {
        if (pending == 0 || sessionFrameReady) return;
        removeCallbacks(revealFallback);
        revealFallbackRequest = 0;
        // Keep the mounted list. Invalidate the native request *before* sending
        // the cancellation, so late ready/visual callbacks cannot close it.
        int request = pending;
        cancelledRequest = request;
        channel.send("cancelSession", null, request);
        finish(false, timedOut);
    }

    private void finish(boolean ok) { finish(ok, !ok); }

    private void finish(boolean ok, boolean notify) {
        removeCallbacks(revealFallback);
        revealFallbackRequest = 0;
        removeCallbacks(timeout);
        sessionFrameReady = false;
        pending = 0;
        if (ok && !pendingSession.isEmpty()) active = pendingSession;
        // A failed attempt may update the model before yielding a drawable
        // frame. Clicking that same row next time must still verify its frame.
        unresolvedSession = ok ? "" : pendingSession;
        pendingSession = "";
        sheet.setBackgroundColor(cancelledRequest != 0 ? sidebar.background | 0xff000000 : sidebar.background);
        if (notify) {
            Toast.makeText(getContext(), "未能确认会话已打开，请重新选择", Toast.LENGTH_SHORT).show();
        }
        flushList();
        accessibility();
    }

    boolean back() {
        if (right != null && right.active()) {
            right.release(0, true, false);
            return true;
        }
        if (pending != 0) {
            if (sceneHandoff && !sessionFrameReady) cancelSelection(false);
            return true;
        }
        // A cancelled target may already have replaced the host main. Let the
        // list remain interactive but do not expose it on a second back until
        // the original frame has been restored or the user selects a new row.
        if (cancelledRequest != 0) return true;
        if (directRequest != 0) {
            if (panelRequest != 0) cancelPanel(false);
            else channel.send("panelBack", null, directRequest);
            return true;
        }
        if (pages != null && pages.nav.back()) return true;
        if (progress == 0 && !open && !dragging) return false;
        dragging = false;
        eligible = false;
        settle(false);
        return true;
    }

    void reset() {
        if (web == null) return;
        removeCallbacks(revealFallback);
        revealFallbackRequest = 0;
        deferredList = null;
        directRequest = cancelledRequest = 0;
        sceneHandoff = false;
        finish(true);
        hide();
        rows.clear();
        active = "";
        collapsed = false;
        layoutReady = false;
        sidebar.setVisibility(GONE);
    }

    void hide() {
        if (cancelledRequest != 0 || !DrawerMotion.canCloseSession(pending, sessionFrameReady)) return;
        touchingSessions = false;
        if (right != null) right.abort();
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
            if (pending != 0 && sessionFrameReady) finish(true);
            else flushList();
        }
    }

    private void accessibility() {
        web.setImportantForAccessibility(progress > 0 || pending != 0
                ? IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS : IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    private void settle(boolean target) {
        if (!target && (cancelledRequest != 0 || !DrawerMotion.canCloseSession(pending, sessionFrameReady))) return;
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

    private boolean intercepted;

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        if (reader != null && reader.active()) return super.dispatchTouchEvent(e);
        if ((pending != 0 || panelRequest != 0 || (right != null && right.active() && !right.tracking())) && web.isShown()) return true;
        if (cancelledRequest != 0 || !collapsed || pages.nav.active()) return super.dispatchTouchEvent(e);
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
        if ((dragging || right.tracking()) && !intercepted) {
            MotionEvent cancel = MotionEvent.obtain(e);
            cancel.setAction(MotionEvent.ACTION_CANCEL);
            super.dispatchTouchEvent(cancel);
            cancel.recycle();
            intercepted = true;
        }
        if (right.tracking() && !cancelled) right.move(dx);
        if (dragging && !cancelled) move(DrawerMotion.position(start, dx, width));
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            down = false;
            lastUp = e.getEventTime();
            tracker.computeCurrentVelocity(1000);
            velocity = tracker.getXVelocity() / density;
            tracker.recycle();
            tracker = null;
            if (right.tracking()) right.release(velocity, cancelled, false);
            if (dragging) {
                dragging = false;
                settle(DrawerMotion.settle(progress, velocity, startedOpen, cancelled));
            }
        }
        return intercepted || super.dispatchTouchEvent(e);
    }
}
