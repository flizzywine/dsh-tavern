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
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;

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

    private static View findByDesc(View root, String desc) {
        CharSequence cd = root.getContentDescription();
        if (cd != null && desc.contentEquals(cd)) return root;
        if (root instanceof android.view.ViewGroup) {
            android.view.ViewGroup group = (android.view.ViewGroup) root;
            for (int i = 0; i < group.getChildCount(); i++) {
                View hit = findByDesc(group.getChildAt(i), desc);
                if (hit != null) return hit;
            }
        }
        return null;
    }

    private static boolean hasVisibleText(View root, String text) {
        ArrayList<View> found = new ArrayList<>();
        root.findViewsWithText(found, text, View.FIND_VIEWS_WITH_TEXT);
        for (View v : found) {
            if (v instanceof TextView && v.isShown() && ((TextView) v).getText().toString().contains(text)) return true;
        }
        return false;
    }

    private static void collectInputs(View view, ArrayList<android.widget.EditText> fields) {
        if (view instanceof android.widget.EditText) fields.add((android.widget.EditText) view);
        if (view instanceof android.view.ViewGroup) {
            android.view.ViewGroup group = (android.view.ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) collectInputs(group.getChildAt(i), fields);
        }
    }

    private static TextView byText(View root, String label) {
        ArrayList<View> views = new ArrayList<>();
        root.findViewsWithText(views, label, View.FIND_VIEWS_WITH_TEXT);
        for (View v : views) {
            if (v instanceof TextView && label.contentEquals(((TextView) v).getText())) return (TextView) v;
        }
        throw new AssertionError("missing text: " + label);
    }

    private static void readLetter(PaperProp letter, String body) {
        letter.open();
        for (View window : android.view.inspector.WindowInspector.getGlobalWindowViews()) {
            ArrayList<View> views = new ArrayList<>();
            window.findViewsWithText(views, "收起信件", View.FIND_VIEWS_WITH_TEXT);
            if (views.isEmpty()) continue;
            layout(window);
            TextView text = byText(window, body);
            check(text.isTextSelectable(), "letter text cannot be selected");
            if (body.length() > 1000) {
                View scroll = (View) text.getParent().getParent();
                check(scroll.canScrollVertically(1), "long letter cannot scroll");
                scroll.scrollTo(0, text.getHeight());
                check(scroll.getScrollY() > 0 && views.get(0).isShown(), "cannot reach signature and close");
            }
            views.get(0).performClick();
            return;
        }
        throw new AssertionError("letter did not open");
    }

    private static void theater(Activity activity) throws Exception {
        PaperTheater catalog = new PaperTheater(activity, "雾港.json");
        check(!catalog.enabled && catalog.prompt().isEmpty(), "theater must opt in per card");
        catalog.enabled = true;
        check(catalog.prompt().contains("【火漆信｜标题｜信件正文｜落款】")
                && !catalog.prompt().contains("【便签｜"), "prompt must match selected components");
        PaperManager manager = new PaperManager(catalog, new JSONObject().put("cardName", "雾港"));
        manager.show();
        try {
            View window = manager.getWindow().getDecorView();
            check(findByDesc(window, "启用纸上剧场") != null, "manager missing master switch");
            byText(window, "预览").performClick();
            check(findByDesc(window, "火漆信封 · 一封未署名的信") != null, "preview did not render letter");
            manager.onBackPressed();
            check(findByDesc(window, "启用纸上剧场") != null, "back did not restore manager");
            byText(window, "＋  新建组件").performClick();
            byText(window, "火漆信封").performClick();
            ArrayList<android.widget.EditText> fields = new ArrayList<>();
            collectInputs(window, fields);
            fields.get(0).setText("港口密函");
            byText(window, "保存").performClick();
            check(catalog.prompt().contains("【港口密函｜标题｜信件正文｜落款】"), "custom template missing");
            ((View) byText(window, "港口密函").getParent()).performClick();
            byText(window, "港口密函").setText("未送达的信");
            fields.clear();
            collectInputs(window, fields);
            fields.get(1).setText("密函");
            byText(window, "保存").performClick();
            check(catalog.prompt().contains("【密函｜") && !catalog.prompt().contains("【港口密函｜")
                    && catalog.lookup("密函") == catalog.lookup("港口密函"), "trigger rename broke history");
            PaperTheater.IO.submit(() -> {}).get(3, java.util.concurrent.TimeUnit.SECONDS);
            PaperTheater restored = new PaperTheater(activity, catalog.path);
            check(restored.prompt().equals(catalog.prompt()) && restored.data.getString("prompt").equals(catalog.prompt()),
                    "restored selection and published prompt disagree");
            check(!new PaperTheater(activity, "另一张卡.json").enabled, "settings leaked to another card");
        } finally {
            manager.dismiss();
        }
        View target = new View(activity);
        for (JSONObject item : catalog.items) {
            PaperProp sample = catalog.parse(PaperTheater.sample(item), null, 0, target);
            check(sample != null && sample.item == item && sample.key == null, "preview must not affect saved state");
            Bitmap tile = Bitmap.createBitmap(360, sample.height(360, 1), Bitmap.Config.ARGB_8888);
            sample.draw(new Canvas(tile), 360, tile.getHeight(), 0xff112233);
            check(leftPixel(tile, 0, tile.getHeight()) >= 0, "empty artwork " + item);
            tile.recycle();
        }
        check(catalog.parse("【未知｜正文】", null, 0, target) == null
                && catalog.parse("【火漆信｜未写完】", null, 0, target) == null, "malformed marker consumed");
        String letter = "【来信｜故人的信｜" + "别忘了那把钥匙。".repeat(180) + "｜林屿】";
        JSONArray blocks = new JSONArray()
                .put(new JSONObject().put("paragraph", 0).put("player", true).put("text", "推开书店大门。"))
                .put(new JSONObject().put("paragraph", 1).put("text", letter))
                .put(new JSONObject().put("paragraph", 2).put("text", "天亮了。"));
        BookPaper stream = new BookPaper(activity, false, "stream");
        ReaderPages pages = new ReaderPages(blocks, 360, 540, 1, 17, stream, false, 1, false, catalog, "s1/f1", target);
        ReaderPages.Piece prop = pages.pages.get(0).get(1);
        PaperProp preview = catalog.parse("【火漆信｜来信｜试读｜北岸】", null, 0, target);
        check(prop.prop != null && prop.height == preview.height(360,1)
                && prop.height == 172, "long letter changed inline height");
        catalog.reduced = true;
        readLetter(preview, "试读");
        check(catalog.progress.getAll().isEmpty(), "preview persisted a broken seal");
        Bitmap sealed = Bitmap.createBitmap(360, prop.height, Bitmap.Config.ARGB_8888);
        prop.prop.draw(new Canvas(sealed), 360, prop.height, 0);
        readLetter(prop.prop, "别忘了那把钥匙。".repeat(180));
        check(catalog.progress.getBoolean(prop.prop.key,false), "opening did not persist");
        PaperProp reopened = catalog.parse(letter, "s1/f1", 1, target);
        Bitmap broken = Bitmap.createBitmap(360, prop.height, Bitmap.Config.ARGB_8888);
        reopened.draw(new Canvas(broken), 360, prop.height, 0);
        check(!sealed.sameAs(broken), "opened letter still shows intact seal");
        catalog.reduced = false;
        readLetter(reopened, "别忘了那把钥匙。".repeat(180));
        JSONObject mark = pages.bookmarkAtY(prop.y + 15);
        check(pages.locateY(mark) == prop.y, "stream jumped over prop");
        check(!prop.prop.key.equals(catalog.parse(letter, "s2/f1", 1, target).key), "state leaked across games");
        BookPaper theme = new BookPaper(activity, false, "book");
        ReaderPages book = new ReaderPages(blocks, 360, 200, 1, 17, theme, false, 1, false, catalog, "s1/f1", target);
        check(book.locate(mark) == 1 && book.pages.get(1).get(0).prop != null, "lost prop switching to book");
        catalog.pack(prop.prop.item).put("enabled", false);
        check(!catalog.prompt().contains("火漆信"), "disabled pack still prompted");
        ReaderPages plain = new ReaderPages(blocks, 360, 540, 1, 17, stream, false, 1, false, catalog, "s1/f1", target);
        ReaderPages.Piece readable = plain.pages.get(0).get(1);
        check(plain.locateY(mark) == readable.y && readable.layout.getText().toString().endsWith("别忘了那把钥匙。\n林屿"),
                "disabled pack lost its letter or position");
    }

    private static void exercise(Activity activity) throws Exception {
        theater(activity);
        BookPaper theme = new BookPaper(activity, false, "book");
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
        reader.channel.receive("overlay", new JSONObject("{covered:false}"));
        check(reader.isShown(), "reader not restored after overlay");

        // 藏栏模式：独立偏好、默认收起、点按显隐、先收起再退出、对白着色区分
        BookPaper quietTheme = new BookPaper(activity, true, "quiet");
        ReaderPages quietPages = new ReaderPages(new JSONArray()
                .put(new JSONObject("{paragraph:0,player:true,text:'推开门。'}"))
                .put(new JSONObject("{paragraph:1,text:'“你迟到了。”'}"))
                .put(new JSONObject("{paragraph:2,text:'海风掠过栈桥。'}")),
                360, 540, 1, 19, quietTheme, false, 1, false);
        int quoteColor = quietPages.pages.get(0).get(1).layout.getPaint().getColor();
        int bodyColor = quietPages.pages.get(0).get(2).layout.getPaint().getColor();
        check(quoteColor != bodyColor && bodyColor == quietTheme.ink, "quiet dialogue color missing");

        reader.size = 22;
        reader.switchMode("quiet");
        layout(reader);
        check(reader.mode.equals("quiet") && reader.size == 19, "quiet did not load own default size");
        View expandBtn = findByDesc(reader, "显示工具栏");
        View collapseBtn = findByDesc(reader, "收起工具栏");
        check(expandBtn != null && expandBtn.isShown() && collapseBtn != null && !collapseBtn.isShown(),
                "quiet should start collapsed");
        touch(reader, MotionEvent.ACTION_DOWN, 540, 960);
        touch(reader, MotionEvent.ACTION_UP, 540, 960);
        check(collapseBtn.isShown() && !expandBtn.isShown(), "quiet tap did not expand toolbar");
        check(reader.back() && reader.active() && expandBtn.isShown(), "quiet back did not collapse first");
        reader.size = 24;

        // 连读模式：单页长布局、书签往返、竖向拖拽跨楼、卡片命中不拦截、扩充楼层无跳动、切回书卷保留楼层与字号
        BookPaper streamTheme = new BookPaper(activity, false, "stream");
        JSONArray streamBlocks = new JSONArray()
                .put(new JSONObject("{paragraph:0,player:true,text:'走向渡口。'}"))
                .put(new JSONObject("{paragraph:1,id:'f1::card',height:140}"))
                .put(new JSONObject().put("paragraph", 2).put("text", text));
        ReaderPages streamSingle = new ReaderPages(streamBlocks, 360, 540, 1, 17, streamTheme, false, 1, false);
        check(streamSingle.pages.size() == 1 && streamSingle.contentHeight() > 540, "stream should stay single continuous page");
        JSONObject yMark = streamSingle.bookmarkAtY(420);
        check(!"f1::card".equals(yMark.optString("block")), "stream bookmark should use canonical block id");
        int roundTripY = streamSingle.locateY(yMark);
        check(Math.abs(roundTripY - 420) < 120, "stream bookmarkAtY/locateY drift: " + roundTripY);
        ReaderPages streamCardMark = new ReaderPages(new JSONArray()
                .put(new JSONObject("{paragraph:0,id:'f1::card',height:140}")), 360, 540, 1, 17, streamTheme, false, 1, false);
        check("card".equals(streamCardMark.bookmarkAtY(40).optString("block")), "canonical card id missing");

        String floor1Text = "海风吹过午后的长街，白色的窗帘跟着飘起来。".repeat(25);
        String floor2Text = "灯塔在暮色里亮起，光束扫过长满藤壶的石阶。".repeat(45);
        JSONArray streamFloors = new JSONArray()
                .put(new JSONObject("{key:'f1',floorNo:1,label:'第 1 楼',latest:false,waiting:false}")
                        .put("blocks", new JSONArray()
                                .put(new JSONObject("{paragraph:0,id:'f1::card',height:180}"))
                                .put(new JSONObject().put("paragraph", 1).put("text", floor1Text))))
                .put(new JSONObject("{key:'f2',floorNo:2,label:'第 2 楼',latest:true,waiting:false}")
                        .put("blocks", new JSONArray()
                                .put(new JSONObject().put("paragraph", 0).put("text", floor2Text))));
        reader.switchMode("stream");
        reader.channel.receive("floor", new JSONObject("{request:2,visit:2,mode:'stream',key:'f1',floorNo:1,label:'第 1 楼',"
                + "streamBefore:true,streamAfter:false,mark:{key:'f1',paragraph:0,start:true},viewport:360}")
                .put("blocks", streamFloors.getJSONObject(0).getJSONArray("blocks"))
                .put("streamFloors", streamFloors));
        layout(reader);
        reader.paginate();
        check(reader.mode.equals("stream") && reader.size == 17, "stream did not load own default size");
        check(!touch(reader, MotionEvent.ACTION_DOWN, 540, 320), "stream card click intercepted");
        // 向下拖拽滚动到第 2 楼
        for (int step = 0; step < 6; step++) {
            touch(reader, MotionEvent.ACTION_DOWN, 540, 1500);
            for (int yy = 1450; yy >= 200; yy -= 100) touch(reader, MotionEvent.ACTION_MOVE, 540, yy);
            touch(reader, MotionEvent.ACTION_UP, 540, 200);
        }
        check(touch(reader, MotionEvent.ACTION_DOWN, 540, 320), "stream old card slot leaked touches after scroll");
        check("f2".equals(reader.activeKey()), "stream scroll did not advance activeKey to f2: " + reader.activeKey());
        check(hasVisibleText(reader, "第 2 楼"), "stream header did not update to floor 2");

        // 在第 2 楼上方插入更早的第 0 楼，视口锚定仍保持在第 2 楼
        JSONArray expandedFloors = new JSONArray()
                .put(new JSONObject("{key:'f0',floorNo:0,label:'第 0 楼',latest:false,waiting:false}")
                        .put("blocks", new JSONArray().put(new JSONObject().put("paragraph", 0).put("text", "更早的前传。".repeat(40)))))
                .put(streamFloors.getJSONObject(0))
                .put(streamFloors.getJSONObject(1));
        reader.channel.receive("floor", new JSONObject("{request:3,visit:2,mode:'stream',key:'f1',floorNo:1,label:'第 1 楼',"
                + "streamBefore:false,streamAfter:false,mark:{},viewport:360}")
                .put("blocks", streamFloors.getJSONObject(0).getJSONArray("blocks"))
                .put("streamFloors", expandedFloors));
        reader.paginate();
        check("f2".equals(reader.activeKey()), "stream prepend shifted active floor: " + reader.activeKey());

        // 切回书卷模式，应落在 f2 并恢复书卷之前设置的字号 22
        reader.switchMode("book");
        layout(reader);
        check(reader.mode.equals("book") && reader.size == 22 && "f2".equals(reader.activeKey()),
                "switching back to book lost floor or size: " + reader.mode + "/" + reader.size + "/" + reader.activeKey());

        reader.channel.disconnect();
        check(!reader.active() && !reader.isShown(), "orphan reader");
        web.destroy();
    }
}
