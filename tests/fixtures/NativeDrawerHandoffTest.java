package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.FrameLayout;
import org.json.JSONArray;
import org.json.JSONObject;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

/** Verifies native session-drawer visibility review gating on the real Android runtime. */
public final class NativeDrawerHandoffTest extends Instrumentation {
    @Override public void onCreate(Bundle args) { start(); }

    private static final class FakeWebView extends WebView {
        boolean shown = true;
        FakeWebView(Activity a) { super(a); }
        @Override public boolean isShown() { return shown; }
        @Override public void postVisualStateCallback(long id, WebView.VisualStateCallback callback) {
            post(() -> callback.onComplete(id));
        }
    }

    private static Object get(Object target, String name) throws Exception {
        Field f = target.getClass().getDeclaredField(name);
        f.setAccessible(true);
        return f.get(target);
    }

    private static void check(boolean ok, String msg) {
        if (!ok) throw new AssertionError(msg);
    }

    @Override public void onStart() {
        Activity activity = startActivitySync(new Intent(getTargetContext(), Activity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Bundle result = new Bundle();
        try {
            List<String> sent = new ArrayList<>();
            Object[] refs = new Object[2]; // [drawer, fakeWeb]
            runOnMainSync(() -> {
                try {
                    FakeWebView web = new FakeWebView(activity);
                    NativeSessionDrawer root = new NativeSessionDrawer(activity);
                    root.attach(web);
                    FrameLayout container = new FrameLayout(activity);
                    container.addView(web, new FrameLayout.LayoutParams(800, 1600));
                    container.addView(root, new FrameLayout.LayoutParams(800, 1600));
                    activity.setContentView(container);
                    container.measure(View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                            View.MeasureSpec.makeMeasureSpec(1600, View.MeasureSpec.EXACTLY));
                    container.layout(0, 0, 800, 1600);

                    // Real WebMessagePort pair so channel.send reaches our test peer.
                    WebMessagePort[] pair = web.createWebMessageChannel();
                    pair[1].setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                        @Override public void onMessage(WebMessagePort port, WebMessage message) {
                            synchronized (sent) {
                                if (message.getData() != null) sent.add(message.getData());
                            }
                        }
                    });
                    Field pf = TavernPageChannel.class.getDeclaredField("port");
                    pf.setAccessible(true);
                    pf.set(root.channel, pair[0]);
                    Field af = TavernPageChannel.class.getDeclaredField("attached");
                    af.setAccessible(true);
                    af.setBoolean(root.channel, true);

                    JSONObject list = new JSONObject()
                            .put("type", "list").put("active", "A").put("collapsed", true).put("sceneHandoff", 2)
                            .put("rows", new JSONArray()
                                    .put(new JSONObject().put("id", "A").put("title", "旧会话").put("card", ""))
                                    .put(new JSONObject().put("id", "B").put("title", "新会话").put("card", ""))
                                    .put(new JSONObject().put("id", "C").put("title", "第三会话").put("card", "")));
                    root.update(list);
                    refs[0] = root;
                    refs[1] = web;
                } catch (Throwable t) {
                    throw new RuntimeException(t);
                }
            });
            Thread.sleep(300);

            NativeSessionDrawer root = (NativeSessionDrawer) refs[0];
            checkRightDrawer(root, (WebView) refs[1], sent);

            // 1. ready alone + revealHold must NOT collapse; fallback re-queries checkReveal.
            runOnMainSync(() -> root.select(new NativeSessionDrawer.Row("B", "新会话")));
            Thread.sleep(100);
            final int req1 = (int) get(root, "pending");
            check(req1 != 0, "点击会话后进入 pending");
            runOnMainSync(() -> {
                try { root.receive("ready", new JSONObject().put("request", req1)); }
                catch (Exception e) { throw new RuntimeException(e); }
            });
            Thread.sleep(180);
            synchronized (sent) {
                int checkRevealCount = countType(sent, "checkReveal", req1);
                check(checkRevealCount >= 1, "视觉状态回调后向页面发起 checkReveal");
            }
            check(!(boolean) get(root, "sessionFrameReady"), "仅有 ready、未经复核确认时不能置 sessionFrameReady");
            float p1 = (float) get(root, "progress");
            check(p1 == 1f, "未经复核确认时侧栏必须保持完全覆盖（progress=1），实测 " + p1);

            runOnMainSync(() -> {
                try { root.receive("revealHold", new JSONObject().put("request", req1)); }
                catch (Exception e) { throw new RuntimeException(e); }
            });
            Thread.sleep(420);
            check(!(boolean) get(root, "sessionFrameReady"), "收到 revealHold 后不能置 sessionFrameReady");
            check((float) get(root, "progress") == 1f, "收到 revealHold 后仍未收起侧栏");
            synchronized (sent) {
                check(countType(sent, "checkReveal", req1) >= 2, "revealFallback 应重询 checkReveal 而不是强行揭示");
            }

            // 2. Confirmed revealReady collapses and releases the page.
            runOnMainSync(() -> {
                try { root.receive("revealReady", new JSONObject().put("request", req1)); }
                catch (Exception e) { throw new RuntimeException(e); }
            });
            Thread.sleep(500);
            check((int) get(root, "pending") == 0 && (float) get(root, "progress") == 0f,
                    "revealReady 后抽屉应收起并完成切换，pending=" + get(root, "pending") + " progress=" + get(root, "progress"));
            synchronized (sent) {
                check(countType(sent, "revealSession", req1) == 1, "原生向页面发送 revealSession 释放场景");
            }

            // 3. Timeout without confirmation runs cancel/recovery instead of revealing.
            runOnMainSync(() -> root.select(new NativeSessionDrawer.Row("C", "第三会话")));
            Thread.sleep(100);
            final int req2 = (int) get(root, "pending");
            check(req2 != 0, "第二次选择进入 pending");
            runOnMainSync(() -> {
                try {
                    root.receive("ready", new JSONObject().put("request", req2));
                    root.receive("revealHold", new JSONObject().put("request", req2));
                    Field tf = NativeSessionDrawer.class.getDeclaredField("timeout");
                    tf.setAccessible(true);
                    ((Runnable) tf.get(root)).run();
                } catch (Exception e) { throw new RuntimeException(e); }
            });
            Thread.sleep(200);
            check((int) get(root, "pending") == 0, "超时后清理 pending 允许重试");
            check((float) get(root, "progress") > 0f, "超时后保留侧栏显示，绝不露出未确认页面");
            synchronized (sent) {
                check(countType(sent, "cancelSession", req2) >= 1, "超时走恢复流程，向页面发送 cancelSession");
            }
            runOnMainSync(() -> {
                try { root.receive("cancelled", new JSONObject().put("request", req2).put("id", "B")); }
                catch (Exception e) { throw new RuntimeException(e); }
            });
            Thread.sleep(100);
            check((int) get(root, "cancelledRequest") == 0, "页面 cancelled 后清理 cancelledRequest");

            // 4. Legacy page without sceneHandoff still reveals directly on ready + visual state.
            runOnMainSync(() -> {
                try {
                    JSONObject list = new JSONObject()
                            .put("type", "list").put("active", "B").put("collapsed", true).put("sceneHandoff", 0)
                            .put("rows", new JSONArray()
                                    .put(new JSONObject().put("id", "B").put("title", "新会话").put("card", ""))
                                    .put(new JSONObject().put("id", "D").put("title", "旧版目标").put("card", "")));
                    root.update(list);
                } catch (Exception e) { throw new RuntimeException(e); }
            });
            int beforeChecks = 0;
            synchronized (sent) { beforeChecks = countAllType(sent, "checkReveal"); }
            runOnMainSync(() -> root.select(new NativeSessionDrawer.Row("D", "旧版目标")));
            Thread.sleep(100);
            final int req3 = (int) get(root, "pending");
            runOnMainSync(() -> {
                try { root.receive("ready", new JSONObject().put("request", req3)); }
                catch (Exception e) { throw new RuntimeException(e); }
            });
            Thread.sleep(500);
            check((int) get(root, "pending") == 0 && (float) get(root, "progress") == 0f, "旧版兼容路径在 ready 后仍正常收起");
            synchronized (sent) {
                check(countAllType(sent, "checkReveal") == beforeChecks, "旧版非 sceneHandoff 路径不发送 checkReveal");
            }

            result.putString("result", "DRAWER_HANDOFF_OK");
        } catch (Throwable t) {
            result.putString("failure", android.util.Log.getStackTraceString(t));
        }
        finish(Activity.RESULT_OK, result);
    }

    private void checkRightDrawer(NativeSessionDrawer root, WebView web, List<String> sent) throws Exception {
        NativeRightDrawer right = (NativeRightDrawer) get(root, "right");
        runOnMainSync(() -> right.begin(41, false, false, false));
        long until = android.os.SystemClock.uptimeMillis() + 2000;
        while (android.os.SystemClock.uptimeMillis() < until) {
            synchronized (sent) {
                if (countType(sent, "rightStage", 41) == 1) break;
            }
            Thread.sleep(20);
        }
        synchronized (sent) {
            check(countType(sent, "rightStage", 41) == 1, "PixelCopy 后才预览真实右栏");
        }
        runOnMainSync(() -> {
            right.ready(41, false);
            right.move(-web.getWidth() / 2f);
        });
        waitForIdleSync();
        check(Math.abs(web.getTranslationX() - web.getWidth() / 2f) < 1, "右栏跟手移动原 WebView");
        runOnMainSync(() -> right.release(-700, false, false));
        Thread.sleep(400);
        synchronized (sent) {
            check(countType(sent, "rightFinish", 41) == 1, "只提交一次展开");
        }
        runOnMainSync(() -> right.ready(40, true));
        waitForIdleSync();
        check(right.active(), "过期确认不得释放遮罩");
        runOnMainSync(() -> right.ready(41, true));
        waitForIdleSync();
        check(!right.active() && web.getTranslationX() == 0, "原网页接替动画");
        runOnMainSync(() -> {
            right.begin(42, true, true, false);
            right.move(web.getWidth() * .8f);
            right.release(1000, true, false);
        });
        Thread.sleep(100);
        synchronized (sent) {
            check(countType(sent, "rightStage", 42) == 0, "减少动态跳过截图");
            JSONObject end = new JSONObject(sent.get(sent.size() - 1));
            check(end.getInt("request") == 42 && end.getBoolean("value"), "多指取消保留原展开状态");
        }
        runOnMainSync(right::abort);
    }

    private static int countType(List<String> list, String type, int request) throws Exception {
        int n = 0;
        for (String s : list) {
            JSONObject o = new JSONObject(s);
            if (type.equals(o.optString("type")) && o.optInt("request") == request) n++;
        }
        return n;
    }

    private static int countAllType(List<String> list, String type) throws Exception {
        int n = 0;
        for (String s : list) if (type.equals(new JSONObject(s).optString("type"))) n++;
        return n;
    }
}
