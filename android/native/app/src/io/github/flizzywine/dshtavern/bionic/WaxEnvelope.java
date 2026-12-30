package io.github.flizzywine.dshtavern.bionic;

import android.graphics.*;
import android.text.TextPaint;
import android.text.TextUtils;

import java.util.Random;

/** One set of drawing tools per catalog, shared by inline letters and the opening view. */
final class WaxEnvelope {
    static final int WIDTH = 340, HEIGHT = 172;
    private final TextPaint pen = new TextPaint(Paint.ANTI_ALIAS_FLAG);
    private final Paint grain = new Paint();
    private final Path pocket = new Path(), flap = new Path(), tern = new Path(), split = new Path();
    private final Shader front = gradient(0,65,0,168,0xffc29a66,0xfff6e4c3,0xffe9cd9e);
    private final Shader cover = gradient(0,0,0,96,0xfff0d7ab,0xfffff1d0,0xffe6c28c);
    private final Shader lining = gradient(0,0,0,96,0xff6c3926,0xffa56245,0xff733627);
    private final Shader sides = gradient(4,0,336,0,0xffd2ad79,0xfff5dba7,0xffd1aa72);
    private final Shader gold = gradient(-8,-14,6,14,0xfff6c477,0xfffff0b6,0xffda9249);
    private final Bitmap wax;
    private final RectF stampBox = new RectF(-36,-36,36,36);

    private static Shader gradient(float x, float y, float x2, float y2, int a, int b, int c) {
        return new LinearGradient(x,y,x2,y2,new int[]{a,b,c},null,Shader.TileMode.CLAMP);
    }

    WaxEnvelope(Typeface face) {
        pen.setTypeface(face);
        pen.setTextAlign(Paint.Align.CENTER);
        pen.setStrokeJoin(Paint.Join.ROUND);
        pocket.moveTo(4,164); pocket.lineTo(154,62);
        pocket.quadTo(170,52,186,62); pocket.lineTo(336,164); pocket.close();
        flap.moveTo(4,0); flap.lineTo(158,93);
        flap.quadTo(170,100,182,93); flap.lineTo(336,0); flap.close();

        // Swept wings and the two tail streamers of the tern in the story.
        tern.moveTo(-17,-9); tern.cubicTo(-11,-9,-5,-7,0,-1);
        tern.cubicTo(4,-9,10,-12,16,-13);
        tern.quadTo(10,-9,7,-4); tern.lineTo(10,-6); tern.quadTo(8,-2,4,0);
        tern.quadTo(7,-1,8,1); tern.lineTo(12,2); tern.lineTo(7,2);
        tern.quadTo(5,4,1,4); tern.lineTo(-8,11); tern.lineTo(-3,4);
        tern.lineTo(-13,7); tern.lineTo(-3,1);
        tern.quadTo(-7,0,-11,-4); tern.lineTo(-7,-3); tern.close();
        split.moveTo(-36,5); split.lineTo(-14,2); split.lineTo(-9,6); split.lineTo(2,-3);
        split.lineTo(6,1); split.lineTo(21,-6); split.lineTo(36,-5);
        split.lineTo(36,40); split.lineTo(-36,40); split.close();

        Random rng = new Random(31);
        Bitmap tile = Bitmap.createBitmap(192,192,Bitmap.Config.ARGB_8888);
        Canvas paper = new Canvas(tile);
        for (int i=0; i<6500; i++) {
            float x = rng.nextFloat()*192, y = rng.nextFloat()*192;
            pen.setColor(rng.nextBoolean() ? 0x17441d00 : 0x37ffffea);
            pen.setStrokeWidth(rng.nextFloat()*.7f);
            paper.drawLine(x,y,x+rng.nextFloat()*4-2,y+rng.nextFloat()*3,pen);
        }
        grain.setShader(new BitmapShader(tile,Shader.TileMode.REPEAT,Shader.TileMode.REPEAT));
        wax = seal();
        pen.setFilterBitmap(true);
    }

    private Paint fill(int color) {
        pen.setShader(null);
        pen.setColor(color);
        pen.setStyle(Paint.Style.FILL);
        return pen;
    }

    private Paint fill(Shader shader) {
        fill(Color.WHITE).setShader(shader);
        return pen;
    }

    private Paint stroke(int color, float width) {
        fill(color).setStyle(Paint.Style.STROKE);
        pen.setStrokeWidth(width);
        return pen;
    }

    private void diamond(Canvas c, float x, float y, float r, int color) {
        c.save();
        c.rotate(45,x,y);
        c.drawRect(x-r,y-r,x+r,y+r,fill(color));
        c.restore();
    }

    private Bitmap seal() {
        // Bake the uneven wax lip, bevels and die once, independently of the paper folds.
        Bitmap stamp = Bitmap.createBitmap(288,288,Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(stamp);
        c.translate(144,144);
        c.scale(4,4);
        Path rim = new Path();
        rim.moveTo(0,-29);
        rim.cubicTo(11,-29,12,-23,21,-21); rim.cubicTo(29,-18,26,-11,30,-4);
        rim.cubicTo(33,4,26,8,25,15); rim.cubicTo(23,24,15,22,10,27);
        rim.cubicTo(2,33,-6,27,-14,27); rim.cubicTo(-25,25,-23,17,-29,10);
        rim.cubicTo(-34,2,-27,-6,-27,-12); rim.cubicTo(-25,-23,-18,-20,-14,-25);
        rim.quadTo(-10,-30,0,-29);
        fill(0xff520d0c).setShadowLayer(4,0,2,0xa0341104);
        c.drawPath(rim,pen);
        pen.clearShadowLayer();
        c.translate(0,-1.6f);
        c.drawPath(rim,fill(gradient(-15,-26,12,27,0xffff8870,0xffb11e17,0xff5e080c)));
        c.drawPath(rim,stroke(0x79380402,.5f));
        c.scale(.96f,.96f);
        c.drawPath(rim,fill(gradient(-24,-19,21,24,0xffce402a,0xff74060d,0xffc53725)));
        c.drawPath(rim,grain);
        c.drawCircle(0,0,25,fill(gradient(0,-25,0,25,0xff580309,0xffa91f18,0xffff9068)));
        c.drawCircle(0,0,23,fill(new RadialGradient(-6,-9,34,0xffbc3424,0xff69080e,Shader.TileMode.CLAMP)));
        c.drawCircle(0,0,23,grain);
        c.drawCircle(0,0,21,stroke(0xecefb76b,.65f));
        for (int i=0; i<48; i++) {
            c.drawCircle(0,-19.2f,.48f,fill(0xb6ffdd95));
            c.rotate(7.5f);
        }
        diamond(c,0,-12,1.25f,0xffffda8a);
        diamond(c,1,13,.9f,0xffffda8a);
        c.translate(0,1.4f);
        c.drawPath(tern,fill(0xff4f0307));
        c.translate(0,-1);
        c.drawPath(tern,fill(gold));
        return stamp;
    }

    void draw(Canvas c, int width, int height, String title, boolean opened, float lift) {
        float scale = Math.min(width/(float)WIDTH, height/(float)HEIGHT);
        c.save();
        c.translate((width-WIDTH*scale)/2,(height-HEIGHT*scale)/2);
        c.scale(scale,scale);
        c.translate(0,3);
        for (int i=1; i<=4; i++) {
            c.drawRoundRect(4-i*.6f,1,336+i*.6f,165+i,2,2,fill(0x15351a06));
        }
        c.drawRoundRect(4,0,336,164,2,2,fill(sides));
        c.drawRect(4,0,336,164,grain);
        c.drawPath(pocket,stroke(0x684c2307,1.6f));
        c.drawPath(pocket,fill(front));
        c.drawPath(pocket,grain);

        float angle = (float)Math.cos(lift*Math.PI);
        c.save();
        c.scale(1,angle);
        if (angle > 0) {
            for (int i=1; i<=5; i++) {
                c.translate(0,1);
                c.drawPath(flap,fill(0x21411c04));
            }
            c.translate(0,-5);
        }
        c.drawPath(flap,fill(angle >= 0 ? cover : lining));
        c.drawPath(flap,grain);
        c.drawLine(4,0,336,0,stroke(0x8f8f5320,.9f));
        // A little compass in gold foil, above the seal.
        c.save();
        c.translate(170,29);
        c.drawCircle(0,0,7,stroke(0xffbd904f,.55f));
        for (int i=0; i<8; i++) {
            c.drawLine(0,0,0,i%2 == 0 ? 12 : 5,stroke(0xffae7a31,.8f));
            c.rotate(45);
        }
        diamond(c,0,0,2.4f,0xffb68437);
        c.restore();
        for (int side=-1; side<=1; side+=2) {
            c.save();
            c.translate(170,0);
            c.scale(side,1);
            c.drawLine(17,29,56,29,stroke(0xffb58540,.45f));
            diamond(c,60,29,1.3f,0xffb58540);
            c.drawLine(154,0,0,93,stroke(0xffb58540,.9f));
            c.drawLine(147,0,0,89,stroke(0xc4b58540,.45f));
            c.restore();
        }
        c.restore();

        float gap = opened ? 1 : Math.min(1,lift*4);
        // The upper fragment turns away with the flap. The lower one stays on the pocket.
        if (gap > 0 && angle > 0) {
            c.save();
            c.scale(1,angle);
            c.translate(170-1.5f*gap,86-3*gap);
            c.rotate(-2*gap);
            c.clipOutPath(split);
            c.drawBitmap(wax,null,stampBox,fill(Color.WHITE));
            c.restore();
        }
        c.save();
        c.translate(170+1.5f*gap,86+3*gap);
        c.rotate(2*gap);
        if (gap > 0) c.clipPath(split);
        c.drawBitmap(wax,null,stampBox,fill(Color.WHITE));
        c.restore();

        c.drawLine(48,151,292,151,stroke(0x95925425,.6f));
        diamond(c,170,151,2.1f,0xff9d6930);
        pen.setTextSize(16);
        fill(0xff432417);
        String shown = TextUtils.ellipsize(title,pen,176,TextUtils.TruncateAt.END).toString();
        c.drawText(shown,48+pen.measureText(shown)/2,143,pen);
        pen.setTextSize(12);
        if (lift == 0) c.drawText(opened ? "再次展信" : "轻触拆信",268,142,fill(0xff852d1e));
        c.restore();
    }

    void stationery(Canvas c, int w, int h, float unit) {
        c.save();
        c.scale(unit,unit);
        float width = w/unit, height = h/unit, mid = width/2;
        c.drawRect(0,0,width,height,grain);
        c.drawRect(8,8,width-8,height-8,stroke(0xa7a57439,1));
        c.drawRect(11,11,width-11,height-11,stroke(0x80a57439,.5f));
        for (int side=-1; side<=1; side+=2) {
            c.save();
            c.translate(mid,0);
            c.scale(side,1);
            c.drawLine(32,42,mid-32,42,stroke(0xffb5905e,.6f));
            diamond(c,28,42,1.9f,0xffab7133);
            diamond(c,mid-11,11,2.3f,0xffab7133);
            diamond(c,mid-11,height-11,2.3f,0xffab7133);
            c.restore();
        }
        c.translate(mid,43);
        c.scale(1.12f,1.12f);
        c.drawPath(tern,fill(0xff8e3023));
        c.restore();
    }
}
