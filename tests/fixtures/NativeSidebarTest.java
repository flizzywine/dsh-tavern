package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.ListView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Collections;
import java.util.List;

/** Runs in an isolated test APK. Advance the actual animators without frame timing assumptions. */
public final class NativeSidebarTest extends Instrumentation {
    @Override public void onCreate(Bundle args) { start(); }

    @Override public void onStart() {
        Activity activity = startActivitySync(new Intent(getTargetContext(), Activity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Bundle result = new Bundle();
        runOnMainSync(() -> {
            try {
                exercise(activity);
                result.putString("result", "SIDEBAR_OK");
            } catch (Throwable error) {
                result.putString("failure", android.util.Log.getStackTraceString(error));
            }
        });
        finish(Activity.RESULT_OK, result);
    }

    private static Object field(Object owner, String name) throws Exception {
        java.lang.reflect.Field f = owner.getClass().getDeclaredField(name);
        f.setAccessible(true);
        return f.get(owner);
    }

    private static void check(boolean ok, String reason) {
        if (!ok) throw new AssertionError(reason);
    }

    private static void layout(View v, int width) {
        layout(v, width, 1800);
    }

    private static void layout(View v, int width, int height) {
        v.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, width, height);
    }

    private static void exercise(Activity activity) throws Exception {
        NativeSessionDrawer root = new NativeSessionDrawer(activity);
        NativeSidebar sidebar = new NativeSidebar(root);
        activity.setContentView(sidebar);
        JSONObject play = new JSONObject("{colors:{tab:-1,accent:-16776961,muted:-16777216},"
                + "modes:[{mode:'play',label:'游玩',active:true},{mode:'card',label:'卡片'}],"
                + "create:{label:'新开游玩'},heading:'游玩历史',"
                + "entries:[{group:{id:'g'},name:'书店',expanded:true}]}");
        JSONObject card = new JSONObject("{colors:{tab:-1,accent:-65536,muted:-16777216},"
                + "modes:[{mode:'play',label:'游玩'},{mode:'card',label:'卡片',active:true}],"
                + "create:{label:'新建卡片',disabled:true},heading:'卡片历史',entries:[{session:'B'}]}");
        sidebar.bind(play, "", Collections.emptyList());
        layout(sidebar, 1080);
        View indicator = (View) field(sidebar, "modeIndicator");
        TextView target = (TextView) ((List<?>) field(sidebar, "modeViews")).get(1);
        check(indicator.getZ() == 0 && indicator.isShown(), "opaque indicator obscures text or is hidden");
        ListView list = (ListView) field(sidebar, "list");
        View group = list.getAdapter().getView(0, null, list);
        play.getJSONArray("entries").getJSONObject(0).put("expanded", false);
        list.getAdapter().getView(0, group, list);
        ValueAnimator arrow = (ValueAnimator) field(group, "rotation");
        arrow.setCurrentFraction(.4f);
        list.getAdapter().getView(0, group, list);
        check(arrow.isRunning() && !group.hasTransientState(), "refresh interrupted or pinned group");

        sidebar.bind(card, "", Collections.emptyList());
        check(field(sidebar, "modeIndicator") == indicator, "mode switch replaced tabs");
        check(!((View) field(sidebar, "create")).isEnabled(), "stale button state");
        View row = list.getAdapter().getView(0, group, list);
        check(row != group && ((ViewGroup) row).getChildAt(0) instanceof ViewGroup, "group reused as session");
        ValueAnimator slide = (ValueAnimator) field(sidebar, "modeAnimator");
        slide.setCurrentFraction(.35f);
        float x = indicator.getTranslationX();
        check(target.getCurrentTextColor() != 0xff000000 && target.getCurrentTextColor() != 0xffff0000,
                "tab text jumped to its final color");
        check(x > 0 && x < target.getLeft() && list.getAlpha() > 0 && list.getAlpha() < 1, "missing transition");
        card.getJSONObject("create").put("disabled", false);
        sidebar.bind(card, "", Collections.emptyList());
        check(slide.isRunning() && indicator.getTranslationX() == x, "busy update interrupted slide");
        sidebar.bind(play, "", Collections.emptyList());
        check(!slide.isRunning() && indicator.getTranslationX() == x, "reverse jumped");
        check(list.getAdapter().getView(0, row, list) != row, "session reused as group");

        root.reduced = true;
        sidebar.bind(card, "", Collections.emptyList());
        check(indicator.getTranslationX() == target.getLeft() && list.getAlpha() == 1
                && list.getTranslationX() == 0, "reduced motion did not settle");
        layout(sidebar, 800);
        check(indicator.getWidth() == target.getWidth() && indicator.getTranslationX() == target.getLeft(),
                "resize left stale indicator bounds");

        // Extensions can reflow the strip into two rows and later remove the selected mode.
        root.reduced = false;
        for (int i = 2; i < 5; i++) {
            card.getJSONArray("modes").put(new JSONObject().put("mode", "task:" + i).put("label", "扩展" + i));
        }
        sidebar.bind(card, "", Collections.emptyList());
        layout(sidebar, 1080);
        View gridIndicator = (View) field(sidebar, "modeIndicator");
        card.getJSONArray("modes").getJSONObject(1).put("active", false);
        card.getJSONArray("modes").getJSONObject(4).put("active", true);
        sidebar.bind(card, "", Collections.emptyList());
        ((ValueAnimator) field(sidebar, "modeAnimator")).end();
        check(gridIndicator.getTranslationY() > 0, "second row never selected");
        card.getJSONArray("modes").remove(4);
        sidebar.bind(card, "", Collections.emptyList());
        layout(sidebar, 1080);
        check(!((View) field(sidebar, "modeIndicator")).isShown(), "removed extension still selected");

        WebView web = new WebView(activity);
        root.attach(web);
        activity.setContentView(root);
        JSONObject snapshot = new JSONObject("{collapsed:true,active:'A',"
                + "rows:[{id:'A',card:'书店',title:'开局'},{id:'B',card:'书店',title:'雨夜'}]}");
        play.put("entries", new JSONArray("[{group:{id:'g'},name:'书店',unread:true,count:'1/2 未读'},"
                + "{session:'B',name:'雨夜',badge:'新回复'},{session:'A',name:'开局'}]"));
        play.put("unread", new JSONObject("{label:'未读回复',items:[{session:'B',name:'雨夜'}]}"));
        root.update(snapshot.put("layout", play));
        layout(root, 800);
        NativeSidebar mounted = (NativeSidebar) field(root, "sidebar");
        View shelf = (View) field(mounted, "unread");
        TextView toggle = (TextView) field(shelf, "toggle");
        ListView jumps = (ListView) field(shelf, "jumps");
        int rowHeight = jumps.getChildAt(0).getHeight();
        check(toggle.getText().toString().contains("未读回复  1") && jumps.getHeight() == rowHeight,
                "one unread should use exactly one row");
        list = (ListView) field(mounted, "list");
        group = list.getAdapter().getView(0, null, list);
        check(((TextView) field(group, "count")).getText().equals("1/2 未读"), "missing group count");
        ViewGroup cell = (ViewGroup) list.getAdapter().getView(1, null, list);
        ViewGroup body = (ViewGroup) cell.getChildAt(0);
        TextView badge = (TextView) ((ViewGroup) body.getChildAt(0)).getChildAt(1);
        check(badge.getVisibility() == View.VISIBLE && badge.getText().equals("新回复"), "missing badge");
        check(list.getAdapter().getView(2, cell, list) == cell && badge.getVisibility() == View.GONE,
                "recycled row kept previous badge");
        JSONArray replies = play.getJSONObject("unread").getJSONArray("items");
        replies.getJSONObject(0).put("unreadCount", 3);
        for (String id : new String[]{"C", "D", "E", "F"}) {
            snapshot.getJSONArray("rows").put(new JSONObject().put("id", id).put("title", id).put("card", ""));
            replies.put(new JSONObject().put("session", id).put("name", id));
        }
        root.update(snapshot);
        int height = root.dp(600);
        layout(root, 800, height);
        int historyHeight = list.getHeight();
        check(jumps.getHeight() == 3 * rowHeight && jumps.getChildCount() == 3 && jumps.canScrollVertically(1),
                "unread shelf should show three full rows and scroll");
        ViewGroup firstReply = (ViewGroup) jumps.getChildAt(0);
        check(((TextView) firstReply.getChildAt(2)).getText().toString().startsWith("3"),
                "multiple replies in one session should show their count");
        check(historyHeight > shelf.getHeight(), "unread shelf crowded out history");
        jumps.scrollListBy(2 * rowHeight);
        check(jumps.getLastVisiblePosition() == 4 && list.getFirstVisiblePosition() == 0,
                "scrolling unread did not reach the last reply independently");
        toggle.performClick();
        layout(root, 800, height);
        check(toggle.getText().toString().contains("未读回复  7") && shelf.getHeight() == toggle.getHeight(),
                "collapsed shelf lost the reply total or kept empty space");
        check(list.getHeight() == historyHeight + 3 * rowHeight, "history did not reclaim unread space");
        replies.getJSONObject(0).put("unreadCount", 4);
        root.update(snapshot);
        layout(root, 800, height);
        check(jumps.getVisibility() == View.GONE && toggle.getText().toString().contains("未读回复  8"),
                "refresh reopened the shelf or kept a stale count");
        toggle.performClick();
        layout(root, 800, root.dp(320));
        check(jumps.getHeight() == rowHeight && jumps.canScrollVertically(1) && list.getHeight() > rowHeight,
                "short drawer should fit a full unread row and leave room for history");
        play.remove("unread");
        root.update(snapshot);
        layout(root, 800, height);
        check(shelf.getVisibility() == View.GONE, "empty shelf still occupies space");
        check(list.getHeight() == historyHeight + 3 * rowHeight + toggle.getHeight(),
                "empty shelf did not return its header space");
        play.put("unread", new JSONObject().put("label", "未读回复").put("items", replies));
        root.update(snapshot);
        layout(root, 800, height);
        jumps.scrollListBy(2 * rowHeight);
        jumps.performItemClick(jumps.getChildAt(2), jumps.getLastVisiblePosition(), 4);
        check("F".equals(field(root, "pendingSession")), "scrolled unread jump opened the wrong conversation");
        web.destroy();
    }
}
