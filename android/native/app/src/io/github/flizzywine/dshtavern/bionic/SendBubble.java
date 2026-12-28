package io.github.flizzywine.dshtavern.bionic;

import android.animation.ArgbEvaluator;
import android.animation.ValueAnimator;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.View;
import android.view.animation.PathInterpolator;
import android.webkit.WebView;
import android.widget.EditText;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Owns the visible draft from the last EditText frame until the WebView paints the accepted row. */
final class SendBubble extends View {
    final int request;
    private final WebView page;
    private final ArgbEvaluator colors = new ArgbEvaluator();
    private final Bitmap text;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final RectF frame = new RectF(), start = new RectF(), end = new RectF();
    private final RectF glyphs = new RectF(), drawText = new RectF();
    private final float density;
    private final int surface;
    private final Runnable arrived;
    private final ValueAnimator animator = ValueAnimator.ofFloat(0, 1);
    private float radius, sourceRadius, endRadius;
    private float targetY;
    private long lastFrame;
    private final long createdAt = android.os.SystemClock.uptimeMillis();
    private int endColor;
    private boolean moving, done, expand, scheduled, rowPainted;
    private final Runnable timeout = this::remove;
    private final Runnable onRemoved;
    private boolean removed;

    SendBubble(WebView web, int request, EditText field, JSONObject origin, Runnable arrived, Runnable onRemoved) throws JSONException {
        super(web.getContext());
        this.page = web;
        this.request = request;
        this.arrived = arrived;
        this.onRemoved = onRemoved;
        density = getResources().getDisplayMetrics().density;
        JSONObject card = origin.getJSONObject("card"), layout = origin.getJSONObject("layout");
        surface = origin.getInt("surface") | 0xff000000;
        radius = sourceRadius = (float) card.getDouble("radius");
        frame.set(card.getInt("left"), card.getInt("top"), card.getInt("left") + card.getInt("width"),
                card.getInt("top") + card.getInt("height"));
        // When only a slice of the draft fits, the toolbars fade with the
        // dialog. Carry precisely the EditText viewport, even for a fast ack.
        boolean clipped = field.canScrollVertically(-1) || field.canScrollVertically(1);
        if (clipped) {
            int left = origin.getInt("left"), top = origin.getInt("top");
            frame.set(left, top, left + field.getWidth(), top + field.getHeight());
        }
        start.set(frame);

        // One crop of the visible lines only, including the original typeface,
        // spans and scroll position. No layout or bitmap allocation per frame.
        JSONArray lines = layout.getJSONArray("lines");
        float left = field.getWidth(), right = 0;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.getJSONObject(i);
            float x = (float) line.getDouble("left");
            left = Math.min(left, x);
            right = Math.max(right, x + (float) line.getDouble("width"));
        }
        int x = Math.max(0, (int) left - 1), y = layout.getInt("clipTop");
        int width = Math.min(field.getWidth(), (int) Math.ceil(right) + 1) - x;
        int height = layout.getInt("clipBottom") - y;
        text = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(text);
        canvas.translate(field.getCompoundPaddingLeft() - field.getScrollX() - x,
                field.getBaseline() - field.getLayout().getLineBaseline(0) - field.getScrollY() - y);
        field.getLayout().draw(canvas);
        glyphs.set(0, 0, width, height);
        glyphs.offset(origin.getInt("left") + x, origin.getInt("top") + y);
        drawText.set(glyphs);
        if (clipped) {
            end.set(frame);
            // The floating editor sits above the IME. On a full transcript
            // the incoming row occupies the space the IME is about to free.
            float room = web.getHeight() - frame.bottom;
            float drift = origin.optBoolean("followTail") && room > frame.height()
                    ? Math.min(frame.height() * .75f, room * .25f)
                    : -Math.min(30 * density, Math.max(0, frame.top));
            end.offset(0, drift);
        } else {
            end.set(glyphs);
            end.inset(-12 * density, -6 * density);
            end.intersect(frame);
        }
        endRadius = Math.min(end.height() / 2, radius);
        endColor = surface;
        layout(0, 0, web.getWidth(), web.getHeight());
        web.getOverlay().add(this);
        animator.setInterpolator(new PathInterpolator(.22f, .16f, .37f, 1f));
        animator.addUpdateListener(animation -> {
            float p = (float) animation.getAnimatedValue();
            if (moving) {
                // The transcript scrolls again as the reply placeholder mounts.
                // Follow that change over several frames without a new flight.
                long now = animation.getCurrentPlayTime();
                long dt = Math.max(0, now - lastFrame);
                long span = Math.min(90, animation.getDuration() - lastFrame);
                float follow = span > 0 ? Math.min(1f, (float) dt / span) : 1f;
                end.offset(0, (targetY - end.top) * follow);
                lastFrame = now;
            }
            frame.set(mix(start.left, end.left, p), mix(start.top, end.top, p),
                    mix(start.right, end.right, p), mix(start.bottom, end.bottom, p));
            radius = mix(sourceRadius, endRadius, p);
            if (clipped && !moving) {
                drawText.set(glyphs);
                drawText.offset(0, frame.top - start.top);
            }
            if (moving) {
                // Preserve the original baseline through contraction, then
                // carry the text along with its surface to the measured row.
                float scale = Math.min(1, Math.min((end.width() - 24 * density) / width,
                        (end.height() - 8 * density) / height));
                float w = width * mix(1, Math.max(.75f, scale), p);
                float h = height * w / width;
                float cx = mix(glyphs.centerX(), end.centerX(), p);
                float cy = mix(glyphs.centerY(), end.centerY(), p);
                drawText.set(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2);
            }
            invalidate();
            if (moving && p >= 1) finish();
        });
        animator.setStartDelay(clipped ? 110 : 60);
        animator.setDuration(clipped ? 250 : 240);
        animator.start();
        web.postDelayed(timeout, 3000);
    }

    private static float mix(float a, float b, float p) { return a + (b - a) * p; }

    void target(JSONObject data) {
        if (done) return;
        float scale = page.getWidth() / (float) data.optDouble("viewportWidth");
        float x = (float) data.optDouble("left") * scale, y = (float) data.optDouble("top") * scale;
        float w = (float) data.optDouble("width") * scale, h = (float) data.optDouble("height") * scale;
        if (!(w > 0 && h > 0 && x < page.getWidth() && y < page.getHeight() && x + w > 0 && y + h > 0)) return;
        // An update can move the destination but must not change which
        // side owns the handoff after the flight has started.
        targetY = y;
        if (moving) {
            end.set(x, end.top, x + w, end.top + h);
            return;
        }
        expand = data.optBoolean("expand");
        scheduled = expand && data.optBoolean("scheduled");
        if (scheduled) {
            // The page has already queued the real row's reveal. Ask for
            // the paint fence now, in parallel with the flight, not after
            // a round trip through a potentially busy WebView at landing.
            page.postVisualStateCallback(request, new WebView.VisualStateCallback() {
                @Override public void onComplete(long id) {
                    rowPainted = true;
                    // A late paint already includes the opening row. Don't
                    // put a second full fade of the old glyphs over it.
                    if (done) remove();
                }
            });
        }
        end.set(x, y, x + w, y + h);
        animator.cancel();
        moving = true;
        glyphs.set(drawText);
        start.set(frame);
        sourceRadius = radius;
        endRadius = (float) data.optDouble("radius", 16) * scale;
        endColor = data.optInt("surface", surface) | 0xff000000;
        animator.setInterpolator(new PathInterpolator(.28f, .04f, .22f, 1f));
        // A fast page can provide the row before the 110 ms dialog fade ends.
        animator.setStartDelay(scheduled ? 0 : Math.max(0, createdAt + 110 - android.os.SystemClock.uptimeMillis()));
        long travelMs = expand ? 170 : 240;
        if (scheduled) travelMs = Math.max(1, Math.min(250, data.optInt("travelMs", 150)));
        animator.setDuration(travelMs);
        animator.start();
    }

    @Override protected void onDraw(Canvas canvas) {
        float p = moving ? animator.getAnimatedFraction() : 0;
        paint.setColor((Integer) colors.evaluate(p, surface, endColor));
        canvas.drawRoundRect(frame, radius, radius, paint);
        canvas.save();
        canvas.clipRect(frame);
        canvas.drawBitmap(text, null, drawText, paint);
        canvas.restore();
    }

    private void finish() {
        if (done) return;
        done = true;
        if (!scheduled) arrived.run();
        else if (rowPainted) fadeOut();
    }

    private void fadeOut() {
        if (!removed) animate().alpha(0f).setDuration(100).withEndAction(this::remove).start();
    }

    void release() {
        if (!done || scheduled) { remove(); return; }
        // The JS acknowledgement comes after restoring row visibility. Wait
        // for that paint, not a guessed delay, before dropping the overlay.
        page.postVisualStateCallback(request, new WebView.VisualStateCallback() {
            @Override public void onComplete(long id) {
                if (removed) return;
                if (expand) fadeOut();
                else remove();
            }
        });
    }

    void remove() {
        if (removed) return;
        removed = done = true;
        page.removeCallbacks(timeout);
        animator.cancel();
        animate().cancel();
        page.getOverlay().remove(this);
        onRemoved.run();
    }
}
