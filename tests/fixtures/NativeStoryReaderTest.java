package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONObject;

/** Android font metrics, clipping and hit testing need a real Android runtime. */
public final class NativeStoryReaderTest extends Instrumentation {
    @Override public void onCreate(Bundle args) { start(); }

    @Override public void onStart() {
        Activity activity = startActivitySync(new Intent(getTargetContext(), Activity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Bundle result = new Bundle();
        runOnMainSync(() -> {
            try {
                exercise(activity);
                result.putString("result", "READER_OK");
            } catch (Throwable error) {
                result.putString("failure", android.util.Log.getStackTraceString(error));
            }
        });
        finish(Activity.RESULT_OK, result);
    }

    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private static void layout(View view) {
        view.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1800, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, 1080, 1800);
    }

    private static boolean touch(View view, int action, int x, int y) {
        MotionEvent event = MotionEvent.obtain(0, 0, action, x, y, 0);
        try { return view.dispatchTouchEvent(event); }
        finally { event.recycle(); }
    }

    private static int leftPixel(Bitmap bitmap, int top, int bottom) {
        for (int x = 0; x < bitmap.getWidth(); x++) for (int y = top; y < bottom; y++)
            if (bitmap.getPixel(x, y) != 0) return x;
        return -1;
    }

    private static void exercise(Activity activity) throws Exception {
        BookPaper theme = new BookPaper(activity, false);
        check(BookPaper.heading(12).equals("第十二楼") && BookPaper.heading(101).equals("第一百零一楼")
                && BookPaper.heading(1007).equals("第一千零七楼"), "real floor number");
        String text = "海风吹过午后的长街，白色的窗帘跟着飘起来。".repeat(100);
        JSONArray blocks = new JSONArray().put(new JSONObject("{paragraph:0,id:'card',height:180}"))
                .put(new JSONObject().put("text", text).put("paragraph", 0));
        ReaderPages book = new ReaderPages(blocks, 360, 540, 1, 19, theme, true, 2, false);
        check(book.pages.size() > 3, "did not paginate");
        StringBuilder joined = new StringBuilder();
        for (int i = 0; i < book.pages.size(); i++) {
            check(book.locate(book.bookmark(i)) == i, "bookmark lost on page " + i);
            for (ReaderPages.Piece p : book.pages.get(i)) {
                check(p.y + p.height <= 540, "overflow");
                if (p.layout == null) continue;
                int end = p.layout.getLineForVertical(p.layout.getLineTop(p.first) + p.height - 1);
                joined.append(text, p.offset(), p.layout.getLineEnd(end));
            }
        }
        check(text.contentEquals(joined), "paragraph duplicated or truncated");
        ReaderPages zoomed = new ReaderPages(blocks, 320, 440, 1, 28, theme, false, 0, false);
        JSONObject mark = book.bookmark(2);
        int at = zoomed.locate(mark);
        check(zoomed.bookmark(at).getInt("offset") <= mark.getInt("offset")
                && zoomed.bookmark(at + 1).getInt("offset") > mark.getInt("offset"), "zoom lost anchor");
        check(zoomed.locate(new JSONObject("{end:true}")) == zoomed.pages.size() - 1, "previous floor");

        ReaderPages prose = new ReaderPages(new JSONArray().put(new JSONObject("{paragraph:0,player:true,text:'推开门。'}"))
                .put(new JSONObject().put("paragraph", 1).put("text", text)), 360, 540, 1, 18, theme, true, 2, false);
        ReaderPages.Piece input = prose.pages.get(0).get(0);
        ReaderPages.Piece body = prose.pages.get(0).get(1);
        check(input.player && input.y == prose.header(0) && input.divider, "player header missing");
        Bitmap page = Bitmap.createBitmap(360, 540, Bitmap.Config.ARGB_8888);
        body.draw(new Canvas(page));
        int first = leftPixel(page, body.y, body.y + body.layout.getLineBottom(0));
        int second = leftPixel(page, body.y + body.layout.getLineTop(1), body.y + body.layout.getLineBottom(1));
        check(prose.header(0) > prose.header(1) && first >= 35 && second >= 0 && second < 12,
                "indented continuation or lost heading: " + first + "/" + second);
        page.recycle();
        ReaderPages tall = new ReaderPages(new JSONArray("[{paragraph:0,id:'card',height:1700}]"),
                360, 540, 1, 18, theme, true, 1, false);
        check(tall.pages.size() == 1 && tall.pages.get(0).get(0).height == 540 - tall.header(0),
                "a tall card left a blank page or hid the heading");
        WebView web = new WebView(activity);
        layout(web);
        NativeStoryReader reader = new NativeStoryReader(activity, web);
        activity.setContentView(reader);
        reader.channel.receive("ready", new JSONObject());
        reader.channel.receive("floor", new JSONObject("{request:1,visit:1,key:'a',label:'test',"
                + "prefs:{style:'none',size:19},mark:{},viewport:360}").put("blocks", blocks));
        layout(reader);
        reader.paginate();
        check(!touch(reader, MotionEvent.ACTION_DOWN, 550, 520), "card click intercepted");
        check(touch(reader, MotionEvent.ACTION_DOWN, 890, 960), "text stroke ignored");
        touch(reader, MotionEvent.ACTION_MOVE, 200, 960);
        touch(reader, MotionEvent.ACTION_CANCEL, 200, 960);
        check(!touch(reader, MotionEvent.ACTION_DOWN, 550, 520), "cancel changed page");
        touch(reader, MotionEvent.ACTION_DOWN, 890, 960);
        touch(reader, MotionEvent.ACTION_MOVE, 200, 960);
        touch(reader, MotionEvent.ACTION_UP, 200, 960);
        check(touch(reader, MotionEvent.ACTION_DOWN, 550, 520), "old slot leaked touches");
        reader.seek(0);
        reader.tools();
        check(touch(reader, MotionEvent.ACTION_DOWN, 550, 520), "sheet leaked a card click");
        reader.directory();
        reader.channel.receive("directory", new JSONObject("{key:'a',visit:1,entries:[{key:'a',current:true,floorNo:12}]}"));
        check(reader.back() && reader.active(), "directory back closed the book");
        reader.channel.receive("overlay", new JSONObject("{covered:true}"));
        check(!reader.isShown() && !reader.back(), "modal hidden by reader");
        reader.channel.disconnect();
        check(!reader.active() && !reader.isShown(), "orphan reader");
        web.destroy();
    }
}
