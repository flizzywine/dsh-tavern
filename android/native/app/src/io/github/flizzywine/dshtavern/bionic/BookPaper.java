package io.github.flizzywine.dshtavern.bionic;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;

import java.io.File;
import java.util.Random;

/** Book decoration is outside the text layout. It never shifts saved character offsets. */
final class BookPaper {
    final int bg, ink, accent, muted, rule, surface;
    final String mode;
    final boolean dark, quiet, stream;
    final Typeface song;
    private final Paint brush = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint grain = new Paint();
    private final Glyph quill;
    private final float density;

    BookPaper(Context context, boolean dark, String mode) {
        this.dark = dark;
        quiet = "quiet".equals(mode);
        stream = "stream".equals(mode);
        this.mode = quiet ? "quiet" : stream ? "stream" : "book";
        density = context.getResources().getDisplayMetrics().density;
        bg = quiet ? 0xff171a20 : stream ? 0xfffcfdfc : dark ? 0xff231f1d : 0xfffaf5ea;
        ink = quiet ? 0xffd4d6d9 : stream ? 0xff202c2f : dark ? 0xffe3d9c9 : 0xff30271f;
        accent = quiet ? 0xffebc38b : stream ? 0xff177466 : dark ? 0xffe2a381 : 0xffa34932;
        muted = quiet ? 0xffadb3bf : stream ? 0xff49635e : dark ? 0xffcabcaa : 0xff65513e;
        rule = quiet ? 0x30ffffff : stream ? 0xffdce5e3 : dark ? 0x42d7b89b : 0x42765134;
        surface = quiet ? 0xff292d35 : stream ? 0xffffffff : dark ? 0xff312b27 : 0xfffffaf1;
        song = songTypeface(context);
        quill = new Glyph("feather", dp(17), accent);
        if (quiet || stream) return;
        Bitmap noise = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888);
        Random random = new Random(17);
        for (int y = 0; y < 128; y++) for (int x = 0; x < 128; x++) {
            noise.setPixel(x, y, Color.argb(random.nextInt(14), 98, 73, 39));
        }
        grain.setShader(new BitmapShader(noise, Shader.TileMode.REPEAT, Shader.TileMode.REPEAT));
    }

    static Typeface songTypeface(Context context) {
        // Same licensed TTF as Dream Skin, already extracted by the APK.
        File font = new File(context.getFilesDir(),
                "t/src/tavern-plugin/packages/dsh-dream-skin/fonts/neo-zhisong-screen/LXGWNeoZhiSongScreen.ttf");
        Typeface face = font.isFile() ? new Typeface.Builder(font).build() : null;
        return face != null ? face : Typeface.SERIF;
    }

    private int dp(int n) { return Math.round(density * n); }

    Drawable background() {
        return new Drawable() {
            @Override public void draw(Canvas canvas) {
                canvas.drawColor(bg);
                if (!quiet && !stream) canvas.drawRect(getBounds(), grain);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter filter) {}
            @Override public int getOpacity() { return PixelFormat.OPAQUE; }
        };
    }

    static String heading(int number) {
        if (number <= 0) return "最新";
        if (number >= 10000) return "第 " + number + " 楼";
        String digits = "零一二三四五六七八九";
        StringBuilder text = new StringBuilder();
        boolean zero = false;
        for (int unit = 1000, k = 3; unit > 0; unit /= 10, k--) {
            int digit = (number / unit) % 10;
            if (digit == 0) {
                zero = text.length() > 0;
                continue;
            }
            if (zero) text.append('零');
            zero = false;
            if (digit != 1 || k != 1 || text.length() > 0) text.append(digits.charAt(digit));
            if (k > 0) text.append(" 十百千".charAt(k));
        }
        return "第" + text + "楼";
    }

    void drawBackground(Canvas canvas, int width, int height) {
        canvas.drawColor(bg);
        if (!quiet && !stream) canvas.drawRect(0, 0, width, height, grain);
    }

    void drawHeading(Canvas canvas, String title, int width, int height, boolean first) {
        if (quiet || stream || height <= 0 || title.isEmpty()) return;
        float cx = width / 2f, cy = height * .40f;
        brush.setShader(null);
        brush.setPathEffect(null);
        brush.setStyle(Paint.Style.FILL);
        brush.setTypeface(song);
        brush.setFakeBoldText(first);
        brush.setTextSize(Math.min(dp(first ? 22 : 13), height * .48f));
        brush.setLetterSpacing(.12f);
        brush.setColor(first ? ink : muted);
        brush.setTextAlign(Paint.Align.CENTER);
        float half = brush.measureText(title) / 2f;
        if (half > cx - dp(12)) {
            brush.setTextSize(brush.getTextSize() * (cx - dp(12)) / half);
            half = brush.measureText(title) / 2f;
        }
        canvas.drawText(title, cx, cy - (brush.ascent() + brush.descent()) / 2f, brush);
        brush.setStrokeWidth(Math.max(1, density * .65f));
        for (int side : new int[]{-1, 1}) {
            float x = cx + side * (half + dp(first ? 28 : 10));
            float edge = first ? cx + side * cx : x + side * dp(24);
            if (x < dp(9) || x > width - dp(9)) continue;
            brush.setColor(rule);
            if (first) brush.setShader(new LinearGradient(x, 0, edge, 0,
                    (accent & 0xffffff) | 0x78000000, accent & 0xffffff, Shader.TileMode.CLAMP));
            canvas.drawLine(x + side * (first ? dp(9) : 0), cy, edge, cy, brush);
            if (!first) continue;
            brush.setShader(null);
            canvas.save();
            canvas.rotate(45, x, cy);
            brush.setStyle(Paint.Style.STROKE);
            brush.setColor((accent & 0xffffff) | 0x78000000);
            canvas.drawRect(x-dp(6), cy-dp(6), x+dp(6), cy+dp(6), brush);
            brush.setStyle(Paint.Style.FILL);
            brush.setColor(accent);
            canvas.drawRect(x-dp(3), cy-dp(3), x+dp(3), cy+dp(3), brush);
            canvas.restore();
        }
        brush.setShader(null);
        brush.setStyle(Paint.Style.FILL);
        brush.setPathEffect(null);
        brush.setFakeBoldText(false);
        brush.setLetterSpacing(0f);
    }

    void drawFloorDivider(Canvas canvas, String label, int width, int y) {
        if (!stream || width <= 0) return;
        brush.setShader(null);
        brush.setFakeBoldText(false);
        brush.setStyle(Paint.Style.STROKE);
        brush.setStrokeWidth(Math.max(1, density));
        brush.setColor(0xffc8d8d4);
        brush.setPathEffect(new android.graphics.DashPathEffect(new float[]{dp(5), dp(4)}, 0));
        canvas.drawLine(0, y, width, y, brush);
        brush.setPathEffect(null);
        brush.setStyle(Paint.Style.FILL);
        if (label != null && !label.isEmpty()) {
            brush.setTypeface(Typeface.DEFAULT);
            brush.setTextSize(12 * density);
            brush.setLetterSpacing(.05f);
            brush.setTextAlign(Paint.Align.CENTER);
            float pad = dp(11);
            float half = brush.measureText(label) / 2f + pad;
            float cx = width / 2f;
            float top = y - dp(10), bottom = y + dp(10);
            brush.setColor(bg);
            canvas.drawRect(Math.max(0, cx - half), top, Math.min(width, cx + half), bottom, brush);
            brush.setColor(muted);
            canvas.drawText(label, cx, y - (brush.ascent() + brush.descent()) / 2f, brush);
        }
        brush.setPathEffect(null);
        brush.setShader(null);
        brush.setStyle(Paint.Style.FILL);
        brush.setFakeBoldText(false);
        brush.setLetterSpacing(0f);
    }

    void drawPiece(Canvas canvas, ReaderPages.Piece piece, int width, int height) {
        if (piece.prop != null) {
            canvas.save();
            canvas.translate(0, piece.y);
            piece.prop.draw(canvas, width, piece.height, ink);
            canvas.restore();
            return;
        }
        if (piece.layout == null) return;
        brush.setShader(null);
        brush.setStyle(Paint.Style.FILL);
        brush.setPathEffect(null);
        int inset = width - piece.layout.getWidth();
        if (piece.player && (quiet || stream)) {
            int y = piece.y, end = y + piece.height;
            if (quiet) {
                int pad = piece.height > dp(8) ? dp(3) : 0;
                brush.setColor(accent);
                canvas.drawRoundRect(0, y + pad, dp(3), end - pad, dp(2), dp(2), brush);
            } else {
                int padH = dp(16), padV = dp(11);
                int left = Math.max(0, inset - 2 * padH);
                float r = dp(18), rSmall = dp(6);
                Path bubble = new Path();
                bubble.addRoundRect(left, y - padV, width, end + padV,
                        new float[]{r, r, rSmall, rSmall, r, r, r, r}, Path.Direction.CW);
                brush.setColor(0xffdfefe9);
                canvas.drawPath(bubble, brush);
                inset = left + padH;
            }
        }
        canvas.save();
        canvas.translate(inset, 0);
        piece.draw(canvas);
        if (!quiet && !stream && piece.player && piece.first == 0) {
            int x = Math.round(piece.layout.getLineLeft(0)) - dp(23);
            int y = piece.y + (piece.layout.getLineBaseline(0) - dp(15));
            quill.setBounds(x, y, x + dp(17), y + dp(17));
            quill.draw(canvas);
        }
        canvas.restore();
        if (!quiet && !stream && piece.divider && piece.y + piece.height + dp(16) < height) {
            int y = piece.y + piece.height + dp(16);
            brush.setColor(rule);
            canvas.drawLine(width / 2f - dp(15), y, width / 2f + dp(15), y, brush);
        }
    }

    /** Draw icons on a 24-unit grid so they are independent of system glyphs. */
    static final class Glyph extends Drawable {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();
        private final int size;
        Glyph(String name, int size, int color) {
            this.size = size;
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            paint.setStrokeWidth(1.7f);
            paint.setStyle(Paint.Style.STROKE);
            paint.setColor(color);
            switch (name) {
                case "prev": case "next":
                    int sign = name.equals("prev") ? 1 : -1;
                    path.moveTo(12 + 3*sign, 5); path.lineTo(12 - 4*sign, 12); path.lineTo(12 + 3*sign, 19);
                    break;
                case "list":
                    for (int y = 6; y <= 18; y += 6) {
                        path.moveTo(3,y); path.lineTo(4,y); path.moveTo(8,y); path.lineTo(21,y);
                    }
                    break;
                case "expand":
                    for (int dx : new int[]{-1, 1}) for (int dy : new int[]{-1, 1}) {
                        path.moveTo(12+dx*3,12+dy*8); path.lineTo(12+dx*8,12+dy*8); path.lineTo(12+dx*8,12+dy*3);
                    }
                    break;
                case "feather":
                    path.moveTo(3,21); path.lineTo(15,9);
                    path.moveTo(6,18); path.cubicTo(4,6,15,3,21,3); path.quadTo(21,9,18,13);
                    path.lineTo(13,14); path.lineTo(16,15); path.quadTo(12,19,6,18);
                    break;
                case "dots":
                    paint.setStyle(Paint.Style.FILL);
                    for (int x = 5; x <= 19; x += 7) path.addCircle(x,12,1.6f,Path.Direction.CW);
                    break;
                case "down": case "last":
                    path.moveTo(6,9); path.lineTo(12,15); path.lineTo(18,9);
                    if (name.equals("last")) {
                        path.moveTo(6,19); path.lineTo(18,19);
                        path.moveTo(6,3); path.lineTo(12,9); path.lineTo(18,3);
                    }
                    break;
                case "pen":
                    path.moveTo(4,20); path.lineTo(5,15); path.lineTo(16,4); path.quadTo(18,2,21,7);
                    path.lineTo(9,19); path.close(); path.moveTo(14,6); path.lineTo(18,10);
                    break;
                case "diamond":
                    paint.setStyle(Paint.Style.FILL);
                    path.moveTo(12,1); path.lineTo(23,12); path.lineTo(12,23); path.lineTo(1,12); path.close();
                    break;
                case "dot":
                    paint.setStyle(Paint.Style.FILL);
                    path.addCircle(12, 12, 9, Path.Direction.CW);
                    break;
            }
            setBounds(0, 0, size, size);
        }

        @Override public int getIntrinsicWidth() { return size; }
        @Override public int getIntrinsicHeight() { return size; }
        @Override public void draw(Canvas canvas) {
            canvas.save();
            canvas.translate(getBounds().left, getBounds().top);
            canvas.scale(getBounds().width() / 24f, getBounds().height() / 24f);
            canvas.drawPath(path, paint);
            canvas.restore();
        }
        @Override public void setAlpha(int alpha) { paint.setAlpha(alpha); }
        @Override public void setColorFilter(ColorFilter filter) { paint.setColorFilter(filter); }
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
}
