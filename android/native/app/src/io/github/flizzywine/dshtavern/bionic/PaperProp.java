package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.app.Dialog;
import android.graphics.*;
import android.graphics.drawable.ColorDrawable;
import android.text.TextPaint;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** A fixed-size illustration in the page. Opening it never changes the book layout. */
final class PaperProp {
    final PaperTheater catalog;
    final JSONObject item;
    final String[] fields;
    final String kind, key, art;
    final View target;
    private final TextPaint pen = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Rect source = new Rect();
    private final RectF destination = new RectF();
    private final Path fold = new Path();
    boolean thumbnail;
    private boolean used, clipped;
    private boolean lifting, lifted;
    private LinearGradient beam;
    private long flipped;
    private float unit;
    private static final int INK = 0xff473629, RED = 0xffa33126, PAPER = 0xfffff4db;

    PaperProp(PaperTheater catalog, JSONObject item, String[] fields, String key, View target) {
        this.catalog = catalog;
        this.item = item;
        this.fields = fields;
        this.key = key;
        this.target = target;
        kind = item.optString("template");
        art = catalog.imageKey(item, fields[0]);
        used = key != null && catalog.progress.getBoolean(key, false);
    }

    String description() {
        return item.optString("name") + " · " + String.join("，", fields);
    }

    int height(int width, float density) {
        int dp;
        switch (kind) {
            case "letter": return Math.min(Math.round(WaxEnvelope.HEIGHT * density),
                    width * WaxEnvelope.HEIGHT / WaxEnvelope.WIDTH);
            case "ticket": dp = 116; break;
            case "divider": dp = 44; break;
            case "note": dp = 132; break;
            default: return Math.min((int) (width * .63f), Math.round(294 * density));
        }
        return Math.min(Math.round(dp * density), width * dp / 254);
    }

    private void fill(Canvas c, int color, float left, float top, float right, float bottom, float radius) {
        pen.setColor(color);
        c.drawRoundRect(left, top, right, bottom, radius, radius, pen);
    }

    private void line(Canvas c, int color, float x, float y, float end, float bottom) {
        pen.setColor(color);
        pen.setStrokeWidth(unit);
        c.drawLine(x, y, end, bottom, pen);
    }

    private void label(Canvas c, String value, float x, float y, float max, float size, int color, boolean bold) {
        pen.setColor(color);
        pen.setTextSize(size * unit);
        pen.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.SERIF);
        String shown = TextUtils.ellipsize(value, pen, Math.max(1, max), TextUtils.TruncateAt.END).toString();
        clipped |= !shown.equals(value);
        c.drawText(shown, x, y, pen);
    }

    private void landscape(Canvas c, float x, float y, float w, float h) {
        Bitmap image = catalog.image(art, thumbnail, target);
        fill(c, 0xff324557, x, y, x + w, y + h, 0);
        if (image == null) return;
        int iw = image.getWidth(), ih = image.getHeight();
        float s = Math.max(w / iw, h / ih);
        int dx = Math.max(0, (iw - Math.round(w / s)) / 2);
        int dy = Math.max(0, (ih - Math.round(h / s)) / 2);
        source.set(dx, dy, iw - dx, ih - dy);
        destination.set(x, y, x + w, y + h);
        c.drawBitmap(image, source, destination, pen);
        if ("paper-lighthouse1.webp".equals(art)) {
            // Map the lighthouse lamp from the illustration's 420 x 250 view box
            // through the same center crop as the bitmap.
            boolean sweep = !thumbnail && motion() && target.hasWindowFocus() && target.isShown();
            float angle = sweep ? 10f * (float) Math.sin(android.os.SystemClock.uptimeMillis() * .0008) : 0;
            c.save();
            c.clipRect(destination);
            c.translate(x - dx * w / source.width(), y - dy * h / source.height());
            c.scale(iw * w / (420f * source.width()), ih * h / (250f * source.height()));
            c.translate(309, 81);
            c.rotate(angle);
            fold.reset();
            fold.moveTo(-325,-52); fold.lineTo(0,-4); fold.lineTo(0,3); fold.lineTo(-325,45); fold.close();
            if (beam == null) beam = new LinearGradient(-325,0,0,0,0x00ffe1a6,0x62ffe1a6,Shader.TileMode.CLAMP);
            pen.setShader(beam);
            c.drawPath(fold,pen);
            pen.setShader(null);
            c.restore();
            if (sweep) target.postInvalidateDelayed(48);
        }
    }

    private boolean motion() {
        return !catalog.reduced && ValueAnimator.areAnimatorsEnabled();
    }

    void draw(Canvas c, int width, int height, int ink) {
        c.save();
        c.clipRect(0, 0, width, height);
        float w = width, h = height;
        clipped = false;
        boolean back = used;
        if (flipped != 0) {
            float t = (android.os.SystemClock.uptimeMillis() - flipped) / 340f;
            if (t < 1) {
                back = t < .5f ? !used : used;
                c.scale(Math.abs((float) Math.cos(t * Math.PI)),1,w/2,h/2);
                target.postInvalidateOnAnimation();
            } else flipped = 0;
        }
        unit = Math.min(target.getResources().getDisplayMetrics().density, w / 275f);
        float u = unit;
        if ("letter".equals(kind)) {
            // Keep the sealed copy in place until the dialog takes over drawing.
            if (!lifted) catalog.envelope().draw(c,width,height,fields[0],used && !lifting,0);
        } else if ("divider".equals(kind)) {
            line(c, ink, 0, h/2, w*.18f, h/2);
            line(c, ink, w*.82f, h/2, w, h/2);
            pen.setTextAlign(Paint.Align.CENTER);
            label(c, "✦  " + fields[0] + "  ✦", w/2, h/2+5*u, w*.6f, 14, ink, false);
            pen.setTextAlign(Paint.Align.LEFT);
        } else {
            fill(c, 0x27000000, 2*u, 3*u, w, h, 7*u);
            w -= 2*u; h -= 4*u;
            fill(c, PAPER, 0, 0, w, h, 6*u);
            switch (kind) {
                case "ticket":
                    fill(c,0xff2b555b,0,0,w,h*.28f,5*u);
                    label(c,"渡轮船票    /    FERRY",13*u,h*.2f,w*.72f,13,PAPER,true);
                    label(c,fields[0]+"  →  "+fields[1],13*u,h*.59f,w*.72f,17,INK,true);
                    label(c,fields[2],13*u,h*.83f,w*.7f,14,INK,false);
                    for (float y=0; y<h; y+=6*u) line(c,0xffb9a17a,w*.77f,y,w*.77f,y+3*u);
                    c.save(); c.rotate(used ? -12 : 0,w*.88f,h*.55f);
                    label(c,used ? "已检票" : "检票",w*.8f,h*.6f,w*.2f,14,RED,true);
                    c.restore();
                    break;
                case "note":
                    fill(c,0xfff9e5a2,0,0,w,h,3*u);
                    for (float y = 40*u; y<h; y+=26*u) line(c,0x30847152,12*u,y,w-12*u,y);
                    label(c,fields[0],16*u,34*u,w-32*u,16,INK,false);
                    label(c,"——  " + fields[1],16*u,h-16*u,w-32*u,14,INK,false);
                    break;
                case "postcard":
                    if (back) {
                        line(c,0xffb9a17a,w*.69f,17*u,w*.69f,h-17*u);
                        label(c,fields[1],16*u,h*.42f,w*.61f,16,INK,false);
                        label(c,fields[2],16*u,h*.74f,w*.61f,13,INK,false);
                        label(c,"返回正面",w*.73f,h*.56f,w*.26f,13,RED,false);
                        break;
                    }
                    pen.setTypeface(Typeface.SERIF);
                    pen.setTextSize(16*u);
                    clipped |= pen.measureText(fields[1]) > w*.61f;
                    pen.setTextSize(13*u);
                    clipped |= pen.measureText(fields[2]) > w*.61f;
                    landscape(c,6*u,6*u,w-12*u,h-12*u);
                    fill(c,0xb3212831,6*u,h-42*u,w-6*u,h-6*u,0);
                    label(c,fields[0],16*u,h-19*u,w-110*u,15,PAPER,true);
                    label(c,"点击翻面",w-73*u,h-19*u,66*u,12,PAPER,false);
                    break;
                case "polaroid":
                    landscape(c,9*u,9*u,w-18*u,h-51*u);
                    label(c,fields[1],10*u,h-15*u,w*.61f,14,INK,false);
                    label(c,fields[2],w*.68f,h-15*u,w*.3f,12,INK,false);
                    break;
                default:
                    landscape(c,0,0,w,h);
                    fill(c,0x98303c48,10*u,h-36*u,w*.51f,h-9*u,4*u);
                    label(c,fields[0],18*u,h-17*u,w*.5f-18*u,13,PAPER,false);
            }
        }
        c.restore();
    }

    private void mark(boolean value) {
        used = value;
        if (key != null) catalog.progress.edit().putBoolean(key, used).apply();
        target.invalidate();
        HapticSoundEngine.sessionSelected(target.getContext());
    }

    void open() {
        if ("postcard".equals(kind)) {
            mark(!used);
            if (motion()) flipped = android.os.SystemClock.uptimeMillis();
            if (!used || (!thumbnail && !clipped)) return;
        } else if ("letter".equals(kind)) {
            boolean animate = !used && motion();
            WaxLetterDialog letter = new WaxLetterDialog(catalog, fields, animate ? () -> {
                lifted = true;
                target.invalidate();
            } : null);
            if (animate) {
                lifting = true;
                letter.setOnDismissListener(d -> {
                    lifting = lifted = false;
                    target.invalidate();
                });
            }
            letter.show();
            if (!used) mark(true);
            return;
        } else if ("ticket".equals(kind) && !used) {
            mark(true);
            if (!thumbnail && !clipped) return;
        }
        Dialog dialog = new Dialog(catalog.activity);
        dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
        ScrollView scroll = new ScrollView(catalog.activity);
        LinearLayout panel = new LinearLayout(catalog.activity);
        int inset = Math.round(22 * target.getResources().getDisplayMetrics().density);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(inset,inset,inset,inset/2);
        panel.setBackgroundColor(PAPER);
        scroll.addView(panel);
        if ("polaroid".equals(kind) || "scene".equals(kind)) {
            // Draw the same full-size art even when opened from a small thumbnail.
            View picture = new View(catalog.activity) {
                @Override protected void onMeasure(int widthSpec, int heightSpec) {
                    int w = MeasureSpec.getSize(widthSpec);
                    setMeasuredDimension(w, Math.round(w * 250f / 420f));
                }
                @Override protected void onDraw(Canvas canvas) {
                    full.draw(canvas,getWidth(),getHeight(),INK);
                }
                final PaperProp full = new PaperProp(catalog,item,fields,null,this);
            };
            panel.addView(picture, -1, -2);
        }
        for (int i=0; i<=fields.length; i++) {
            TextView text = new TextView(catalog.activity);
            boolean close = i == fields.length;
            text.setText(close ? "收起" : fields[i]);
            text.setTextColor(close ? RED : INK);
            text.setTypeface(Typeface.SERIF, i == 0 ? Typeface.BOLD : Typeface.NORMAL);
            text.setTextSize(i == 0 ? 19 : 17);
            text.setLineSpacing(0,1.45f);
            text.setPadding(0,inset/3,0,inset/3);
            if (close) {
                text.setGravity(Gravity.CENTER);
                text.setOnClickListener(v -> dialog.dismiss());
            } else text.setTextIsSelectable(true);
            panel.addView(text,-1,-2);
        }
        dialog.setContentView(scroll);
        dialog.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        dialog.show();
        dialog.getWindow().setLayout(catalog.activity.getResources().getDisplayMetrics().widthPixels - 2*inset,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        if (motion()) {
            if ("postcard".equals(kind)) panel.setRotationY(-90);
            else panel.setTranslationY(2*inset);
            panel.setAlpha(.3f);
            panel.animate().alpha(1).rotationY(0).translationY(0).setDuration(260).start();
        }
    }
}
