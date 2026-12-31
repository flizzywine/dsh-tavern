package io.github.flizzywine.dshtavern.bionic;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.view.PixelCopy;
import android.view.View;
import android.webkit.WebView;
import android.widget.ImageView;

/**
 * There is only one WebView. Freeze the outgoing surface for this stroke,
 * then move the real WebView and that surface together. Never retain pixels
 * between strokes (the session, scroll position or active tab may change).
 */
final class NativeRightDrawer {
    private final NativeSessionDrawer root;
    private final WebView web;
    private final ImageView cover;
    private final Runnable timeout = this::abort;
    private ValueAnimator animator;
    private int request, generation;
    private boolean fromPanel, reduced, released, commit, staged, landed, confirmed;
    private float travel;
    private final Rect clip = new Rect();

    NativeRightDrawer(NativeSessionDrawer root, WebView web) {
        this.root = root;
        this.web = web;
        cover = new ImageView(root.getContext());
        cover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        cover.setScaleType(ImageView.ScaleType.FIT_XY);
        cover.setVisibility(View.INVISIBLE);
        root.addView(cover, new android.widget.FrameLayout.LayoutParams(-1, -1));
        web.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            if (active() && (r - l != or - ol || b - t != ob - ot)) withoutAnimation();
        });
    }

    boolean active() { return request != 0; }
    boolean tracking() { return active() && !released; }

    void begin(int id, boolean closing, boolean quiet, boolean tap) {
        request = id;
        int stroke = ++generation;
        fromPanel = closing;
        reduced = quiet || !ValueAnimator.areAnimatorsEnabled();
        staged = landed = confirmed = released = commit = false;
        travel = 0;
        root.postDelayed(timeout, 3000);
        if (tap) release(0, false, true);
        if (reduced) return;
        int w = web.getWidth(), h = web.getHeight();
        int[] xy = new int[2];
        web.getLocationInWindow(xy);
        Rect source = new Rect(xy[0], xy[1], xy[0] + w, xy[1] + h);
        try {
            // Bound the temporary texture even on high-density phones.
            double scale = Math.min(1, Math.sqrt(3000000d / w / h));
            Bitmap outgoing = Bitmap.createBitmap((int)(w * scale), (int)(h * scale), Bitmap.Config.ARGB_8888);
            PixelCopy.request(((Activity) root.getContext()).getWindow(), source, outgoing, result -> {
                if (generation != stroke || request != id || reduced) return;
                if (result != PixelCopy.SUCCESS || web.getWidth() != w || web.getHeight() != h) {
                    withoutAnimation();
                    return;
                }
                // The old Android IME path reserves the bottom inset outside
                // the WebView. Match its bounds so text never stretches.
                cover.setLayoutParams(new android.widget.FrameLayout.LayoutParams(w, h));
                cover.setImageBitmap(outgoing);
                cover.setVisibility(View.VISIBLE);
                root.channel.send("rightStage", null, id);
            }, root.getHandler());
        } catch (RuntimeException | OutOfMemoryError unavailable) {
            withoutAnimation();
        }
    }

    private void withoutAnimation() {
        if (staged || cover.getVisibility() == View.VISIBLE) {
            abort();
            return;
        }
        if (reduced) return;
        reduced = true;
        if (released) settle();
    }

    void move(float dx) {
        if (!tracking()) return;
        travel = DrawerMotion.position(0, fromPanel ? dx : -dx, web.getWidth());
        if (staged) paint(travel);
    }

    private void paint(float distance) {
        int width = web.getWidth();
        float offset = DrawerMotion.contentOffset(distance, width, root.dp(32));
        if (fromPanel) {
            cover.setTranslationX(distance * width);
            web.setTranslationX(offset - DrawerMotion.contentOffset(1, width, root.dp(32)));
        } else {
            // The snapshot is above the WebView. Clip its trailing edge at
            // the incoming panel's leading edge, including the parallax.
            float edge = (1 - distance) * width;
            clip.set(0, 0, Math.round(edge + offset), cover.getHeight());
            cover.setClipBounds(clip);
            cover.setTranslationX(-offset);
            web.setTranslationX(edge);
        }
    }

    void release(float velocity, boolean cancelled, boolean tap) {
        if (!tracking()) return;
        released = true;
        root.removeCallbacks(timeout);
        root.postDelayed(timeout, 3000);
        float speed = fromPanel ? velocity : -velocity;
        commit = !cancelled && (tap || (Math.abs(speed) >= 450 ? speed > 0 : travel >= .16f));
        if (reduced || staged) settle();
        else if (!commit && cover.getVisibility() != View.VISIBLE) abort();
    }

    void ready(int id, boolean terminal) {
        if (request != id || id == 0) return;
        int stroke = generation;
        web.postVisualStateCallback(id, new WebView.VisualStateCallback() {
            @Override public void onComplete(long value) {
                if (generation != stroke || request != id) return;
                if (terminal) {
                    confirmed = true;
                    if (landed) clear();
                } else if (!staged && !reduced) {
                    staged = true;
                    if (released) {
                        // A fast fling may already have ended while WebView
                        // prepared its frame. Start at the last visible pose.
                        travel = 0;
                        settle();
                    } else paint(travel);
                }
            }
        });
    }

    private void settle() {
        // Commit the host while Android is finishing the slide. A cancelled
        // drag restores the original DOM only after the cover is back in place.
        if (commit) root.channel.send("rightFinish", null, request, !fromPanel, null);
        float target = commit ? 1 : 0;
        if (reduced || travel == target) {
            if (!reduced) paint(target);
            land();
            return;
        }
        animator = ValueAnimator.ofFloat(travel, target);
        animator.setInterpolator(NativeSessionDrawer.EASING);
        animator.setDuration(DrawerMotion.durationMs(commit != fromPanel, target - travel));
        animator.addUpdateListener(a -> paint((float) a.getAnimatedValue()));
        animator.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator a) {
                if (animator == a) land();
            }
        });
        animator.start();
    }

    private void land() {
        landed = true;
        if (!commit) root.channel.send("rightFinish", null, request, fromPanel, null);
        if (confirmed) clear();
    }

    void abort() {
        if (!active()) return;
        int id = request;
        clear();
        root.channel.send("rightAbort", null, id);
    }

    void clear() {
        if (!active()) return;
        request = 0;
        root.removeCallbacks(timeout);
        if (animator != null) {
            animator.removeAllListeners();
            animator.cancel();
            animator = null;
        }
        cover.setVisibility(View.INVISIBLE);
        cover.setImageDrawable(null);
        cover.setClipBounds(null);
        cover.setTranslationX(0);
        web.setTranslationX(0);
    }

    void fail(int id) { if (active() && request == id) abort(); }
}
