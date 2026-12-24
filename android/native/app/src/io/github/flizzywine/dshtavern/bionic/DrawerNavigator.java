package io.github.flizzywine.dshtavern.bionic;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.graphics.Insets;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayDeque;

/** Keeps the actual list and edit controls mounted on back. Only the top
 * surface handles input. Pages slide right, action sheets slide down. */
final class DrawerNavigator extends FrameLayout {
    private static final int MATCH = LayoutParams.MATCH_PARENT, WRAP = LayoutParams.WRAP_CONTENT;
    private final NativeSessionDrawer root;
    private final ArrayDeque<Page> stack = new ArrayDeque<>();
    private final int slop;
    private final float density;
    private ValueAnimator animator;
    private boolean popping, tracking, dragging, covered;
    private float x, y, fraction, dragStart;
    private VelocityTracker velocity;
    private Insets bars = Insets.NONE;
    private int ime;

    final class Page extends FrameLayout {
        final LinearLayout content;
        final View dim;
        final boolean bottom;
        Runnable onExit;
        Page(String title, boolean bottom) {
            super(root.getContext());
            this.bottom = bottom;
            setClickable(true);
            setAccessibilityPaneTitle(title);
            dim = new View(getContext());
            dim.setBackgroundColor(0x60000000);
            dim.setOnClickListener(v -> back());
            dim.setContentDescription("返回");
            addView(dim, new LayoutParams(MATCH, MATCH));
            content = new LinearLayout(getContext());
            content.setOrientation(LinearLayout.VERTICAL);
            content.setClickable(true);
            if (bottom) content.setBackground(root.surface(root.bg));
            else content.setBackgroundColor(root.bg);
            addView(content, new LayoutParams(MATCH, bottom ? WRAP : MATCH, Gravity.BOTTOM));
            padding();
            LinearLayout header = new LinearLayout(getContext());
            header.setGravity(Gravity.CENTER_VERTICAL);
            TextView back = root.label(16, true);
            back.setText(bottom ? "取消" : "‹  返回");
            back.setTextColor(root.accent);
            back.setBackground(root.surface(0));
            back.setOnClickListener(v -> back());
            if (bottom) {
                android.graphics.drawable.GradientDrawable grip = new android.graphics.drawable.GradientDrawable();
                grip.setColor(root.muted);
                grip.setCornerRadius(root.dp(2));
                View handle = new View(getContext());
                handle.setBackground(grip);
                handle.setAlpha(.4f);
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(root.dp(36), root.dp(4));
                params.gravity = Gravity.CENTER_HORIZONTAL;
                params.topMargin = root.dp(10);
                content.addView(handle, params);
            } else header.addView(back, WRAP, MATCH);
            TextView heading = root.label(bottom ? 16 : 19, true);
            heading.setTextColor(root.ink);
            heading.setText(title);
            heading.setSingleLine();
            heading.setEllipsize(android.text.TextUtils.TruncateAt.END);
            heading.setAccessibilityHeading(true);
            header.addView(heading, new LinearLayout.LayoutParams(0, MATCH, 1));
            if (bottom) header.addView(back, WRAP, MATCH);
            content.addView(header, MATCH, root.dp(bottom ? 54 : 60));
        }
        void padding() {
            content.setPadding(bars.left + root.dp(8), bottom ? 0 : bars.top,
                    bars.right + root.dp(8), bottom ? bars.bottom + root.dp(8) : Math.max(ime, bars.bottom));
        }
        void position(float f) {
            fraction = f;
            if (bottom) content.setTranslationY(content.getHeight() * f);
            else {
                content.setTranslationX(getWidth() * f);
                Page prev = pageBelow(this);
                if (prev != null) prev.content.setTranslationX(-getWidth() * 0.12f * (1f - f));
            }
            dim.setAlpha(1 - f);
        }
    }

    private Page pageBelow(Page current) {
        boolean found = false;
        for (Page item : stack) {
            if (found) return item;
            if (item == current) found = true;
        }
        return null;
    }

    DrawerNavigator(NativeSessionDrawer root) {
        super(root.getContext());
        this.root = root;
        slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        density = getResources().getDisplayMetrics().density;
        setVisibility(GONE);
    }

    void insets(Insets bars, int ime) {
        this.bars = bars;
        this.ime = ime;
        for (Page page : stack) page.padding();
    }

    private void dismissKeyboard() {
        View focus = findFocus();
        if (focus != null) {
            getContext().getSystemService(InputMethodManager.class).hideSoftInputFromWindow(getWindowToken(), 0);
            focus.clearFocus();
        }
    }

    Page push(String title, boolean bottom) {
        stop();
        dismissKeyboard();
        if (!stack.isEmpty()) {
            Page prev = stack.peek();
            prev.position(0);
            prev.content.setTranslationX(0f);
            prev.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        }
        root.blockDrawer(true);
        Page page = new Page(title, bottom);
        stack.push(page);
        addView(page, MATCH, MATCH);
        setVisibility(VISIBLE);
        // Don't expose the final pose for one frame while the sheet is measured.
        page.setVisibility(INVISIBLE);
        page.addOnLayoutChangeListener(new OnLayoutChangeListener() {
            @Override public void onLayoutChange(View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) {
                v.removeOnLayoutChangeListener(this);
                if (stack.peek() != page || popping) return;
                page.setVisibility(VISIBLE);
                page.position(1);
                animatePage(false);
            }
        });
        return page;
    }

    boolean isTop(Page page) { return stack.peek() == page; }

    boolean active() { return !stack.isEmpty(); }

    boolean back() {
        if (stack.isEmpty()) return false;
        if (popping) return true;
        dismissKeyboard();
        if (stack.peek().getVisibility() != VISIBLE) removeTop();
        else animatePage(true);
        return true;
    }

    void clear() {
        if (stack.isEmpty()) return;
        stop();
        dismissKeyboard();
        while (!stack.isEmpty()) removeTop();
    }

    private void stop() {
        tracking = dragging = false;
        if (velocity != null) { velocity.recycle(); velocity = null; }
        if (animator != null) {
            animator.removeAllListeners();
            animator.cancel();
            animator = null;
        }
        popping = false;
    }

    private void removeTop() {
        Page page = stack.pop();
        removeView(page);
        if (page.onExit != null) page.onExit.run();
        if (stack.isEmpty()) {
            setVisibility(GONE);
            root.blockDrawer(false);
            cover(false);
        } else {
            Page top = stack.peek();
            top.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            top.content.setTranslationX(0f);
            top.position(0);
        }
    }

    private void cover(boolean value) {
        if (covered == value) return;
        covered = value;
        root.channel.send(value ? "covered" : "uncovered", null, 0);
    }

    private void settlePage(Page page, boolean pop) {
        popping = false;
        if (pop) removeTop();
        else if (!page.bottom) cover(true);
    }

    private void animatePage(boolean pop) {
        animatePage(pop, 0f);
    }

    private void animatePage(boolean pop, float velocityPxPerSec) {
        stop();
        Page page = stack.peek();
        popping = pop;
        float end = pop ? 1 : 0;
        if (root.reduced || fraction == end || !ValueAnimator.areAnimatorsEnabled()) {
            page.position(end);
            settlePage(page, pop);
            return;
        }
        float startFraction = fraction;
        int extent = Math.max(1, page.bottom ? page.content.getHeight() : page.getWidth());
        float vFrac = velocityPxPerSec / extent;
        int duration = DrawerMotion.springDurationMs(!pop, end - startFraction, vFrac);
        animator = ValueAnimator.ofFloat(0f, 1f);
        animator.setDuration(duration);
        animator.setInterpolator(new android.view.animation.LinearInterpolator());
        animator.addUpdateListener(a -> {
            float frac = (float) a.getAnimatedValue();
            page.position(frac >= 1f ? end : DrawerMotion.springPosition(startFraction, end, vFrac, frac * (duration / 1000f)));
        });
        animator.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator a) {
                animator = null;
                settlePage(page, pop);
            }
        });
        animator.start();
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        Page page = stack.peek();
        if (page == null || popping || page.getVisibility() != VISIBLE) return true;
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            x = event.getX();
            y = event.getY();
            tracking = page.bottom || x <= root.dp(36);
            dragging = false;
            if (velocity != null) velocity.recycle();
            velocity = null;
        }
        if (tracking) {
            float dx = event.getX() - x, dy = event.getY() - y;
            float distance = page.bottom ? dy : dx;
            float cross = page.bottom ? dx : dy;
            if (event.getPointerCount() > 1 || action == MotionEvent.ACTION_CANCEL) {
                tracking = false;
                if (dragging) { animatePage(false); return true; }
            } else if (!dragging && action == MotionEvent.ACTION_MOVE && Math.max(Math.abs(distance), Math.abs(cross)) > slop) {
                if (distance <= Math.abs(cross)) tracking = false;
                else {
                    stop();
                    dragStart = fraction;
                    if (page.bottom) y = event.getY();
                    else x = event.getX();
                    distance = 0;
                    tracking = dragging = true;
                    velocity = VelocityTracker.obtain();
                    MotionEvent cancel = MotionEvent.obtain(event);
                    cancel.setAction(MotionEvent.ACTION_CANCEL);
                    super.dispatchTouchEvent(cancel);
                    cancel.recycle();
                }
            }
            if (dragging) {
                velocity.addMovement(event);
                int extent = page.bottom ? page.content.getHeight() : page.getWidth();
                page.position(DrawerMotion.position(dragStart, distance, extent));
                if (action == MotionEvent.ACTION_UP) {
                    velocity.computeCurrentVelocity(1000);
                    float speedPx = page.bottom ? velocity.getYVelocity() : velocity.getXVelocity();
                    float speed = speedPx / density;
                    boolean pop = DrawerMotion.settle(fraction, speed, false, false);
                    if (pop) dismissKeyboard();
                    animatePage(pop, speedPx);
                }
                return true;
            }
        }
        return super.dispatchTouchEvent(event);
    }
}
