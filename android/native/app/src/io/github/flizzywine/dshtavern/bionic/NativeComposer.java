package io.github.flizzywine.dshtavern.bionic;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.InputFilter;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.graphics.Insets;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.EditText;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

/** Inline and expanded plain-text editors. Only save/send crosses the port.
 * The live conversation editor owns the revision, queue and submit policy. */
final class NativeComposer {
    private final NativeSessionDrawer root;
    private AlertDialog dialog, confirm;
    private EditText input;
    private String id, initial;
    private int request;
    private final Runnable timeout = () -> fail("未收到确认，请先核对聊天栏，避免重复发送");

    NativeComposer(NativeSessionDrawer root) { this.root = root; }

    void open(JSONObject data) throws JSONException {
        if (input != null) return;
        id = data.getString("id");
        initial = data.getString("text");
        input = new EditText(root.getContext());
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(64000)});
        input.setText(initial);
        input.setSelection(input.length());
        if (data.optBoolean("inline")) {
            openBar(data.optInt("offset", -1));
            return;
        }
        input.setGravity(Gravity.START | Gravity.TOP);
        input.setMinLines(6);
        input.setMaxLines(12);
        input.setTextSize(17);
        input.setHint("写下你的消息…");
        input.setPadding(root.dp(20), root.dp(12), root.dp(20), root.dp(12));
        dialog = new AlertDialog.Builder(root.getContext())
                .setTitle("编辑消息").setView(input)
                .setCancelable(false)
                .setNegativeButton("取消", null)
                .setNeutralButton("存为草稿", null)
                .setPositiveButton("发送", null).create();
        dialog.setOnKeyListener((d, key, e) -> {
            if (key != KeyEvent.KEYCODE_BACK) return false;
            if (e.getAction() == KeyEvent.ACTION_UP) cancel();
            return true;
        });
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        dialog.show();
        input.requestFocus();
        dialog.getButton(DialogInterface.BUTTON_NEGATIVE).setOnClickListener(v -> cancel());
        dialog.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener(v -> commit(false));
        dialog.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener(v -> commit(true));
    }

    private FrameLayout overlay;
    private LinearLayout bar;
    private Button close, submit;
    private Insets bars = Insets.NONE;
    private int keyboard;
    private boolean failed;
    private final Runnable finishClose = this::clear;

    boolean inline() { return overlay != null; }

    private Button control(String label, String description) {
        Button button = new Button(root.getContext());
        button.setText(label);
        button.setContentDescription(description);
        button.setTextColor(root.accent);
        button.setBackgroundColor(0);
        button.setPadding(0, 0, 0, 0);
        bar.addView(button, root.dp(48), root.dp(48));
        return button;
    }

    private void openBar(int offset) {
        overlay = new FrameLayout(root.getContext());
        overlay.setOnClickListener(v -> save());
        bar = new LinearLayout(root.getContext());
        bar.setBackgroundColor(root.bg);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setClickable(true);
        close = control("⌄", "收起并保存草稿");
        close.setOnClickListener(v -> save());
        input.setBackgroundColor(0);
        input.setTextColor(root.ink);
        input.setHintTextColor(root.muted);
        input.setHint("写下你的消息…");
        input.setTextSize(17);
        input.setMaxLines(5);
        input.setPadding(0, root.dp(10), 0, root.dp(10));
        if (offset >= 0 && offset <= input.length()) input.setSelection(offset);
        bar.addView(input, new LinearLayout.LayoutParams(0, -2, 1));
        submit = control("发送", "发送消息");
        submit.setOnClickListener(v -> commit(true));
        overlay.addView(bar, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        root.addView(overlay, -1, -1);
        settle(bars, keyboard);
        input.requestFocus();
        EditText editor = input;
        editor.post(() -> {
            if (editor == input && editor.isAttachedToWindow())
                editor.getWindowInsetsController().show(WindowInsets.Type.ime());
        });
    }

    void move(int height) {
        if (bar != null) bar.setTranslationY(-Math.max(bars.bottom, height));
    }

    void settle(Insets safe, int height) {
        boolean closing = keyboard > bars.bottom && height <= safe.bottom;
        bars = safe;
        keyboard = height;
        if (bar == null) return;
        bar.setPadding(safe.left, 0, safe.right, 0);
        move(height);
        if (closing && !failed) save();
    }

    void save() {
        if (request != 0) return;
        if (failed) { cancel(); return; }
        // Keep the bar attached throughout the downward IME animation.
        if (keyboard > bars.bottom && root.getWindowInsetsController() != null) {
            root.getWindowInsetsController().hide(WindowInsets.Type.ime());
            return;
        }
        if (!initial.contentEquals(input.getText())) { commit(false); return; }
        // Unchanged text needs no write. Ask the page to reveal its hidden card.
        request = root.nextRequest();
        enable(false);
        root.postDelayed(finishClose, 500); // Older clients don't acknowledge cancelDraft.
        root.channel.send("cancelDraft", id, request);
    }

    private void cancel() {
        if (request != 0 || confirm != null) return;
        if (initial.contentEquals(input.getText())) { clear(); return; }
        confirm = new AlertDialog.Builder(root.getContext())
                .setTitle("放弃本次编辑？")
                .setNegativeButton("继续编辑", null)
                .setPositiveButton("放弃", (d, i) -> clear()).create();
        confirm.setOnDismissListener(d -> confirm = null);
        confirm.show();
    }

    private void commit(boolean send) {
        if (request != 0) return;
        String text = input.getText().toString();
        if (send && text.trim().isEmpty()) { input.setError("请输入消息"); return; }
        request = root.nextRequest();
        enable(false);
        root.postDelayed(timeout, 6000);
        root.channel.send(send ? "sendDraft" : "saveDraft", id, request, text, null);
    }

    private void enable(boolean enabled) {
        input.setEnabled(enabled);
        if (inline()) {
            close.setEnabled(enabled);
            submit.setEnabled(enabled);
            return;
        }
        dialog.getButton(DialogInterface.BUTTON_NEUTRAL).setEnabled(enabled);
        dialog.getButton(DialogInterface.BUTTON_POSITIVE).setEnabled(enabled);
        dialog.getButton(DialogInterface.BUTTON_NEGATIVE).setEnabled(enabled);
    }

    private void fail(String hint) {
        request = 0;
        enable(true);
        if (inline()) {
            failed = true;
            close.setText("取消");
            close.setContentDescription("取消编辑");
        }
        input.setError(hint);
    }

    boolean receive(String type, JSONObject data) {
        if (request == 0 || request != data.optInt("request")) return false;
        root.removeCallbacks(timeout);
        if ("done".equals(type) || "savedOnly".equals(type)) {
            if ("savedOnly".equals(type)) Toast.makeText(root.getContext(),
                    "已放回输入框，请确认后发送", Toast.LENGTH_SHORT).show();
            if (inline()) {
                root.removeCallbacks(finishClose);
                root.postDelayed(finishClose, 1000);
                root.afterWebFrame(request, completed -> {
                    if (request == completed) clear();
                });
            } else clear();
        } else fail("会话或草稿已变化，请复制文字后回到聊天栏核对");
        return true;
    }

    void clear() {
        if (input == null) return;
        root.removeCallbacks(timeout);
        root.removeCallbacks(finishClose);
        request = 0;
        if (confirm != null) confirm.dismiss();
        if (inline()) {
            if (root.getWindowInsetsController() != null) root.getWindowInsetsController().hide(WindowInsets.Type.ime());
            root.removeView(overlay);
            overlay = null;
            bar = null;
            close = submit = null;
            failed = false;
        } else dialog.dismiss();
        dialog = confirm = null;
        input = null;
        initial = null;
        root.channel.send("cancelDraft", id, 0);
        id = null;
    }
}
