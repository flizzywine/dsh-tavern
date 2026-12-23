package io.github.flizzywine.dshtavern.bionic;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.InputFilter;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

/** An expanded plain-text draft. Only an explicit save/send crosses the port.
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
        if (dialog != null) return;
        id = data.getString("id");
        initial = data.getString("text");
        input = new EditText(root.getContext());
        input.setGravity(Gravity.START | Gravity.TOP);
        input.setMinLines(6);
        input.setMaxLines(12);
        input.setTextSize(17);
        input.setHint("写下你的消息…");
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(64000)});
        input.setText(initial);
        input.setSelection(input.length());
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
        dialog.getButton(DialogInterface.BUTTON_NEUTRAL).setEnabled(enabled);
        dialog.getButton(DialogInterface.BUTTON_POSITIVE).setEnabled(enabled);
        dialog.getButton(DialogInterface.BUTTON_NEGATIVE).setEnabled(enabled);
    }

    private void fail(String hint) {
        request = 0;
        enable(true);
        input.setError(hint);
    }

    boolean receive(String type, JSONObject data) {
        if (request == 0 || request != data.optInt("request")) return false;
        root.removeCallbacks(timeout);
        if ("done".equals(type) || "savedOnly".equals(type)) {
            if ("savedOnly".equals(type)) Toast.makeText(root.getContext(),
                    "已放回输入框，请确认后发送", Toast.LENGTH_SHORT).show();
            clear();
        } else fail("会话或草稿已变化，请复制文字后回到聊天栏核对");
        return true;
    }

    void clear() {
        if (dialog == null) return;
        root.removeCallbacks(timeout);
        request = 0;
        if (confirm != null) confirm.dismiss();
        dialog.dismiss();
        dialog = confirm = null;
        input = null;
        initial = null;
        root.channel.send("cancelDraft", id, 0);
        id = null;
    }
}
