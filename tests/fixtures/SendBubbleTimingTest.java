package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Field;

/** Verifies native SendBubble timing tiers on the real Android runtime. */
public final class SendBubbleTimingTest extends Instrumentation {
    @Override public void onCreate(Bundle args) { start(); }

    private static final class FakeWebView extends WebView {
        FakeWebView(Activity a) { super(a); }
        @Override public void postVisualStateCallback(long id, WebView.VisualStateCallback callback) {
            post(() -> callback.onComplete(id));
        }
    }

    private static final class ToggleEditText extends EditText {
        boolean clipped;
        ToggleEditText(Activity a) { super(a); }
        @Override public boolean canScrollVertically(int direction) {
            return clipped || super.canScrollVertically(direction);
        }
    }

    private static long durationOf(SendBubble bubble) throws Exception {
        Field f = SendBubble.class.getDeclaredField("animator");
        f.setAccessible(true);
        return ((ValueAnimator) f.get(bubble)).getDuration();
    }

    private static long startDelayOf(SendBubble bubble) throws Exception {
        Field f = SendBubble.class.getDeclaredField("animator");
        f.setAccessible(true);
        return ((ValueAnimator) f.get(bubble)).getStartDelay();
    }

    private static void check(boolean ok, String msg) {
        if (!ok) throw new AssertionError(msg);
    }

    private static JSONObject origin(JSONObject card, int left, int top) throws Exception {
        JSONObject line = new JSONObject()
                .put("start", 0).put("end", 4)
                .put("left", 0).put("width", 80).put("baseline", 28);
        JSONObject layout = new JSONObject()
                .put("fontSize", 34).put("color", 0x29241f)
                .put("clipTop", 0).put("clipBottom", 40)
                .put("lines", new JSONArray().put(line));
        return new JSONObject()
                .put("card", card)
                .put("left", left).put("top", top).put("surface", 0x102133)
                .put("layout", layout);
    }

    @Override public void onStart() {
        Activity activity = startActivitySync(new Intent(getTargetContext(), Activity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Bundle result = new Bundle();
        try {
            runOnMainSync(() -> {
                try {
                    FakeWebView web = new FakeWebView(activity);
                    ToggleEditText field = new ToggleEditText(activity);
                    field.setText("今晚去书店");
                    field.setTextSize(17f);
                    FrameLayout container = new FrameLayout(activity);
                    FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(920, 100);
                    lp.leftMargin = 40; lp.topMargin = 1200;
                    container.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                    container.addView(field, lp);
                    activity.setContentView(container);
                    container.measure(View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
                            View.MeasureSpec.makeMeasureSpec(1800, View.MeasureSpec.EXACTLY));
                    container.layout(0, 0, 1000, 1800);
                    check(field.getLayout() != null && web.getWidth() == 1000 && web.getHeight() == 1800, "WebView/EditText 未完成布局");

                    JSONObject card = new JSONObject()
                            .put("left", 40).put("top", 1200).put("width", 920).put("height", 100).put("radius", 22);

                    // 1. 短句预收缩（未裁剪）：420ms -> 240ms。
                    SendBubble shortBubble = new SendBubble(web, 1, field, origin(card, 56, 1212), () -> {}, () -> {});
                    check(durationOf(shortBubble) == 240, "短句初始收缩时长应为 240ms，实得 " + durationOf(shortBubble));
                    check(startDelayOf(shortBubble) == 60, "短句初始延迟应保持 60ms");

                    // 2. 短句获得目标后飞行：420ms -> 240ms。
                    shortBubble.target(new JSONObject()
                            .put("left", 200).put("top", 700).put("width", 420).put("height", 80)
                            .put("viewportWidth", 1000).put("expand", false).put("radius", 20));
                    check(durationOf(shortBubble) == 240, "短句落点飞行时长应为 240ms，实得 " + durationOf(shortBubble));
                    shortBubble.remove();

                    // 3. 非 scheduled 长文展开位移保持 170ms。
                    SendBubble expandBubble = new SendBubble(web, 2, field, origin(card, 56, 1212), () -> {}, () -> {});
                    expandBubble.target(new JSONObject()
                            .put("left", 200).put("top", 500).put("width", 500).put("height", 300)
                            .put("viewportWidth", 1000).put("expand", true).put("scheduled", false).put("radius", 20));
                    check(durationOf(expandBubble) == 170, "长文非交接位移应保持 170ms，实得 " + durationOf(expandBubble));
                    expandBubble.remove();

                    // 4. 新版长文交接保持 longDraft.travelMs = 150ms（并保留 1..250ms 约束）。
                    SendBubble scheduledBubble = new SendBubble(web, 3, field, origin(card, 56, 1212), () -> {}, () -> {});
                    scheduledBubble.target(new JSONObject()
                            .put("left", 200).put("top", 500).put("width", 500).put("height", 300)
                            .put("viewportWidth", 1000).put("expand", true).put("scheduled", true)
                            .put("travelMs", 150).put("radius", 20));
                    check(durationOf(scheduledBubble) == 150, "新版长文交接时长应保持 150ms，实得 " + durationOf(scheduledBubble));
                    scheduledBubble.remove();

                    SendBubble defaultScheduled = new SendBubble(web, 4, field, origin(card, 56, 1212), () -> {}, () -> {});
                    defaultScheduled.target(new JSONObject()
                            .put("left", 200).put("top", 500).put("width", 500).put("height", 300)
                            .put("viewportWidth", 1000).put("expand", true).put("scheduled", true).put("radius", 20));
                    check(durationOf(defaultScheduled) == 150, "未显式传 travelMs 时默认交接应为 150ms，实得 " + durationOf(defaultScheduled));
                    defaultScheduled.remove();

                    // 5. 滚动裁剪长句预收缩保持 250ms / 110ms 延迟。
                    field.clipped = true;
                    SendBubble clippedBubble = new SendBubble(web, 5, field, origin(card, 56, 1212), () -> {}, () -> {});
                    check(durationOf(clippedBubble) == 250, "滚动裁剪预收缩应保持 250ms，实得 " + durationOf(clippedBubble));
                    check(startDelayOf(clippedBubble) == 110, "滚动裁剪预收缩延迟应保持 110ms");
                    clippedBubble.remove();
                } catch (Throwable t) {
                    throw new RuntimeException(t);
                }
            });
            result.putString("result", "SEND_BUBBLE_TIMING_OK");
        } catch (Throwable t) {
            result.putString("failure", android.util.Log.getStackTraceString(t));
        }
        finish(Activity.RESULT_OK, result);
    }
}
