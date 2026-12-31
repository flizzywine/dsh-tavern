package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.Dialog;
import android.app.Instrumentation;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import org.json.JSONObject;
import java.lang.reflect.Field;
import java.lang.reflect.Method;

/** Instrumentation check for native composer toolbar press feedback and touch targets. */
public final class NativeComposerPressTest extends Instrumentation {
    @Override public void onCreate(Bundle args) { start(); }

    @Override public void onStart() {
        Activity activity = startActivitySync(new Intent(getTargetContext(), Activity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Bundle result = new Bundle();
        FloatingComposer[] holder = new FloatingComposer[1];
        try {
            runOnMainSync(() -> {
                try {
                    JSONObject event = new JSONObject()
                            .put("request", 11).put("text", "测试草稿").put("dark", false)
                            .put("sendMotion", false).put("sendLayout", false).put("sendOverlay", false);
                    FloatingComposer composer = new FloatingComposer(activity);
                    holder[0] = composer;
                    Method open = FloatingComposer.class.getDeclaredMethod("open", int.class, JSONObject.class);
                    open.setAccessible(true);
                    open.invoke(composer, 11, event);
                } catch (Throwable error) {
                    throw new RuntimeException(error);
                }
            });
            Thread.sleep(250);
            runOnMainSync(() -> {
                try {
                    check(holder[0] != null, "composer 已创建");
                } catch (Throwable ignored) {}
            });
            new ExerciseRunner(this).run(result, holder[0]);
        } catch (Throwable error) {
            result.putString("failure", android.util.Log.getStackTraceString(error));
        } finally {
            try { if (holder[0] != null) runOnMainSync(() -> holder[0].dismiss()); } catch (Throwable ignored) {}
        }
        finish(Activity.RESULT_OK, result);
    }

    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private static View findByDesc(View root, String desc) {
        CharSequence cd = root.getContentDescription();
        if (cd != null && desc.contentEquals(cd)) return root;
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int i = 0; i < group.getChildCount(); i++) {
                View hit = findByDesc(group.getChildAt(i), desc);
                if (hit != null) return hit;
            }
        }
        return null;
    }

    private static Bitmap snapshot(View view) {
        int w = Math.max(1, view.getWidth()), h = Math.max(1, view.getHeight());
        int[] loc = new int[2];
        view.getLocationInWindow(loc);
        Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        canvas.translate(-loc[0], -loc[1]);
        view.getRootView().draw(canvas);
        return bmp;
    }

    private static int diffPixels(Bitmap a, Bitmap b) {
        int w = Math.min(a.getWidth(), b.getWidth()), h = Math.min(a.getHeight(), b.getHeight());
        int[] pa = new int[w * h], pb = new int[w * h];
        a.getPixels(pa, 0, w, 0, 0, w, h);
        b.getPixels(pb, 0, w, 0, 0, w, h);
        int diff = 0;
        for (int i = 0; i < pa.length; i++) if (pa[i] != pb[i]) diff++;
        return diff;
    }

    private static void sendTouch(View v, int action, float x, float y) {
        long now = SystemClock.uptimeMillis();
        MotionEvent ev = MotionEvent.obtain(now, now, action, x, y, 0);
        v.dispatchTouchEvent(ev);
        ev.recycle();
    }

    /** Runs on the instrumentation thread so the main Looper can render animation frames. */
    private static final class ExerciseRunner {
        private final Instrumentation inst;

        ExerciseRunner(Instrumentation inst) { this.inst = inst; }

        private Object onMain(MainCall call) throws Exception {
            final Object[] out = new Object[1];
            final Throwable[] err = new Throwable[1];
            inst.runOnMainSync(() -> {
                try { out[0] = call.run(); }
                catch (Throwable t) { err[0] = t; }
            });
            if (err[0] != null) {
                if (err[0] instanceof Exception) throw (Exception) err[0];
                throw new RuntimeException(err[0]);
            }
            return out[0];
        }

        private interface MainCall { Object run() throws Exception; }

        private void down(View v) {
            sendTouch(v, MotionEvent.ACTION_DOWN, v.getWidth() / 2f, v.getHeight() / 2f);
        }

        private void up(View v) {
            sendTouch(v, MotionEvent.ACTION_UP, v.getWidth() / 2f, v.getHeight() / 2f);
        }

        private void cancel(View v) {
            sendTouch(v, MotionEvent.ACTION_CANCEL, v.getWidth() / 2f, v.getHeight() / 2f);
        }

        void run(Bundle result, FloatingComposer composer) {
            try {
                exercise(composer);
                result.putString("result", "PRESS_OK");
            } catch (Throwable error) {
                result.putString("failure", android.util.Log.getStackTraceString(error));
            }
        }

        private void exercise(FloatingComposer composer) throws Exception {
            Field df = FloatingComposer.class.getDeclaredField("dialog");
            df.setAccessible(true);
            Dialog dialog = (Dialog) onMain(() -> {
                try { return (Dialog) df.get(composer); } catch (Exception e) { throw new RuntimeException(e); }
            });
            check(dialog != null && dialog.isShowing(), "原生输入框对话框已打开");
            View decor = dialog.getWindow().getDecorView();
            float density = decor.getResources().getDisplayMetrics().density;

            View swap = findByDesc(decor, "快捷符号");
            View expand = findByDesc(decor, "展开编辑");
            View undo = findByDesc(decor, "撤销（长按重做）");
            View send = findByDesc(decor, "发送");
            check(swap != null && expand != null && undo != null && send != null, "四个工具栏控件都存在");

            check(swap.getWidth() / density >= 47.5f && swap.getHeight() / density >= 47.5f,
                    "快捷符号触控区域应 ≥48dp，实测 " + (swap.getWidth() / density) + "x" + (swap.getHeight() / density));
            check(undo.getWidth() / density >= 47.5f && undo.getHeight() / density >= 47.5f,
                    "撤销触控区域应 ≥48dp，实测 " + (undo.getWidth() / density) + "x" + (undo.getHeight() / density));
            check(expand.getHeight() / density >= 47.5f,
                    "展开编辑高度应 ≥48dp，实测 " + (expand.getHeight() / density));
            check(send.getWidth() / density >= 47.5f && send.getHeight() / density >= 47.5f,
                    "发送触控区域应 ≥48dp，实测 " + (send.getWidth() / density) + "x" + (send.getHeight() / density));

            View quote = findByDesc(decor, "对话引号");
            check(quote != null, "快捷符号键存在");
            ViewGroup symbolsRow = (ViewGroup) quote.getParent();
            int initialVisibility = symbolsRow.getVisibility();

            Bitmap idle = (Bitmap) onMain(() -> snapshot(swap));
            onMain(() -> { down(swap); return null; });
            Thread.sleep(60);
            Bitmap held = (Bitmap) onMain(() -> {
                check(swap.isPressed(), "手指落下立即进入 pressed 状态");
                return snapshot(swap);
            });
            check(diffPixels(idle, held) > 20, "按住快捷符号时画面像素应有明显变化，差异像素=" + diffPixels(idle, held));

            onMain(() -> {
                sendTouch(swap, MotionEvent.ACTION_MOVE, swap.getWidth() / 2f, -swap.getHeight() * 2f);
                check(!swap.isPressed(), "滑出按钮后应立即解除按压态");
                sendTouch(swap, MotionEvent.ACTION_UP, swap.getWidth() / 2f, -swap.getHeight() * 2f);
                return null;
            });
            Thread.sleep(200);
            onMain(() -> {
                check(Math.abs(swap.getScaleX() - 1f) < 0.03f, "滑出取消后缩放应恢复，实测 scaleX=" + swap.getScaleX());
                check(symbolsRow.getVisibility() == initialVisibility, "滑出取消不应触发点击切换符号栏");
                return null;
            });

            onMain(() -> { down(swap); return null; });
            onMain(() -> {
                check(swap.isPressed(), "再次按下进入 pressed");
                cancel(swap);
                check(!swap.isPressed(), "ACTION_CANCEL 应立即解除按压态");
                return null;
            });
            Thread.sleep(200);
            onMain(() -> {
                check(Math.abs(swap.getScaleY() - 1f) < 0.03f, "CANCEL 后缩放恢复");
                return null;
            });

            onMain(() -> { down(swap); up(swap); return null; });
            Thread.sleep(200);
            onMain(() -> {
                check(symbolsRow.getVisibility() != initialVisibility, "正常点按仍切换快捷符号栏");
                check(Math.abs(swap.getScaleX() - 1f) < 0.03f, "松手后缩放恢复 120ms 档位");
                return null;
            });
            onMain(() -> { down(swap); up(swap); return null; });
            Thread.sleep(200);
            onMain(() -> {
                check(symbolsRow.getVisibility() == initialVisibility, "再次点按恢复原状态");
                return null;
            });

            Bitmap expandIdle = (Bitmap) onMain(() -> snapshot(expand));
            onMain(() -> { down(expand); return null; });
            Thread.sleep(60);
            Bitmap expandHeld = (Bitmap) onMain(() -> {
                check(expand.isPressed(), "展开按钮按下进入 pressed");
                return snapshot(expand);
            });
            onMain(() -> { cancel(expand); return null; });
            check(diffPixels(expandIdle, expandHeld) > 20, "展开按钮按住有视觉变化");
            Thread.sleep(150);

            Bitmap sendIdle = (Bitmap) onMain(() -> snapshot(send));
            onMain(() -> { send.setEnabled(true); send.setAlpha(1f); down(send); return null; });
            Thread.sleep(60);
            Bitmap sendHeld = (Bitmap) onMain(() -> {
                check(send.isPressed(), "发送按钮按下进入 pressed");
                return snapshot(send);
            });
            onMain(() -> { cancel(send); return null; });
            check(diffPixels(sendIdle, sendHeld) > 20, "发送按钮按住有视觉变化");
            Thread.sleep(150);

            check(undo.isLongClickable(), "撤销仍保留长按重做能力");
        }
    }
}
