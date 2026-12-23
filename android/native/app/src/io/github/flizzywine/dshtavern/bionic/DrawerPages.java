package io.github.flizzywine.dshtavern.bionic;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.InputFilter;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import io.github.flizzywine.dshtavern.bionic.NativeSessionDrawer.Row;
import org.json.JSONException;
import org.json.JSONObject;


/** Native routes above the drawer. Session mutations are
 * dispatched to the same owner as the corresponding full sidebar actions. */
final class DrawerPages {
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    final DrawerNavigator nav;
    private final NativeSessionDrawer root;
    private DrawerNavigator.Page actionPage;
    private AlertDialog editor;
    private int command;
    private String commandType;
    private Runnable commandIdle;
    private final Runnable commandTimeout = () -> complete(false);

    DrawerPages(NativeSessionDrawer root) {
        this.root = root;
        nav = new DrawerNavigator(root);
    }

    /** The tapped control is handed to submit() so the busy state lands on
     * the same view the finger left, before the round trip starts. */
    private interface Press { void press(TextView control); }

    private TextView button(String title, Press press) {
        TextView view = root.label(16, true);
        view.setText(title);
        view.setTextColor(root.accent);
        view.setBackground(root.surface(0));
        view.setMinHeight(root.dp(52));
        view.setOnClickListener(v -> press.press(view));
        return view;
    }

    private TextView button(String title, Runnable run) {
        return button(title, control -> run.run());
    }

    private void busy(TextView control, String label) {
        control.setEnabled(false);
        control.setText(label);
    }

    private void idle(TextView control, String label) {
        control.setEnabled(true);
        control.setText(label);
    }

    private void toast(String text) {
        Toast.makeText(root.getContext(), text, Toast.LENGTH_SHORT).show();
    }

    void actions(Row row, boolean canEdit) {
        DrawerNavigator.Page page = nav.push(row.title, true);
        LinearLayout box = page.content;
        if (!root.sessionActions) {
            box.addView(button("打开会话", () -> root.select(row)), MATCH, WRAP);
            if (canEdit) {
                String favorite = row.favorite ? "取消收藏" : "收藏会话";
                box.addView(button(favorite, v -> submit(page, "favorite", row, !row.favorite,
                        () -> busy(v, "正在保存…"), () -> idle(v, favorite))), MATCH, WRAP);
                box.addView(button("重命名", () -> rename(page, row)), MATCH, WRAP);
            }
            return;
        }

        LinearLayout shortcuts = new LinearLayout(root.getContext());
        String pin = row.pinned ? "取消置顶" : "置顶";
        TextView pinButton = button(pin, v -> submit(page, "pin", row, !row.pinned,
                () -> busy(v, "正在保存…"), () -> idle(v, pin)));
        TextView edit = button("重命名", () -> rename(page, row));
        for (TextView shortcut : new TextView[]{pinButton, edit}) {
            shortcut.setGravity(Gravity.CENTER);
            shortcut.setBackground(root.surface(root.selected));
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, WRAP, 1);
            params.setMargins(root.dp(4), 0, root.dp(4), root.dp(8));
            shortcuts.addView(shortcut, params);
        }
        box.addView(shortcuts, MATCH, WRAP);
        if (row.play) {
            TextView rescue = button("存档救援", v -> submit(page, "rescue", row, null,
                    () -> busy(v, "正在打开…"), () -> idle(v, "存档救援")));
            rescue.setTextColor(root.ink);
            box.addView(rescue, MATCH, WRAP);
        }
        addDelete(page, row, "delete");
    }

    void archived(String id, String title) {
        DrawerNavigator.Page page = nav.push(title, true);
        addDelete(page, new Row(id, title), "deleteArchived");
    }

    private void addDelete(DrawerNavigator.Page page, Row row, String type) {
        LinearLayout box = page.content;
        View divider = new View(root.getContext());
        divider.setBackgroundColor(root.selected);
        box.addView(divider, MATCH, root.dp(1));
        TextView delete = button("彻底删除", v -> submit(page, type, row, null,
                () -> busy(v, "正在打开…"), () -> idle(v, "彻底删除")));
        delete.setTextColor(android.graphics.Color.luminance(root.bg) > .45 ? 0xffb3261e : 0xffffa49c);
        box.addView(delete, MATCH, WRAP);
    }

    private void rename(DrawerNavigator.Page page, Row row) {
        if (command != 0 || editor != null) return;
        EditText input = new EditText(root.getContext());
        input.setSingleLine();
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(80)});
        input.setText(row.editTitle);
        if (row.play) input.setHint("留空则显示开局时间");
        input.selectAll();
        AlertDialog dialog = new AlertDialog.Builder(root.getContext())
                .setTitle(row.play ? "重命名存档" : "重命名对话")
                .setView(input).setNegativeButton("取消", null)
                .setPositiveButton("保存", null).create();
        editor = dialog;
        dialog.setOnDismissListener(d -> { if (editor == dialog) editor = null; });
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        dialog.show();
        input.requestFocus();
        TextView negative = dialog.getButton(DialogInterface.BUTTON_NEGATIVE);
        TextView positive = dialog.getButton(DialogInterface.BUTTON_POSITIVE);
        positive.setOnClickListener(v -> {
            String value = input.getText().toString().trim();
            if (!row.play && value.isEmpty()) { input.setError("请输入对话名称"); return; }
            submit(page, "rename", row, value,
                    () -> {
                        input.setEnabled(false);
                        negative.setEnabled(false);
                        positive.setEnabled(false);
                        positive.setText("正在保存…");
                    },
                    () -> {
                        input.setEnabled(true);
                        negative.setEnabled(true);
                        positive.setEnabled(true);
                        positive.setText("保存");
                    });
        });
    }

    private void submit(DrawerNavigator.Page page, String type, Row row, Object value,
                        Runnable busy, Runnable idle) {
        if (command != 0) return;
        if (root.directPanels && ("delete".equals(type) || "deleteArchived".equals(type) || "rescue".equals(type))) {
            root.openPanel("panel", type + ":" + row.id);
            return;
        }
        actionPage = page;
        command = root.nextRequest();
        commandType = type;
        commandIdle = idle;
        busy.run();
        root.postDelayed(commandTimeout, 10000);
        root.channel.send(type, row.id, command, value, "rename".equals(type) ? row.editTitle : null);
    }

    private void complete(boolean ok) {
        root.removeCallbacks(commandTimeout);
        command = 0;
        Runnable idle = commandIdle;
        commandIdle = null;
        if (!ok && idle != null) idle.run();
        if (!ok) toast("操作未确认，请检查列表后重试");
        else if ("rescue".equals(commandType)
                || "delete".equals(commandType) || "deleteArchived".equals(commandType)) root.revealConfirmation();
        else {
            if (editor != null) editor.dismiss();
            if (nav.isTop(actionPage)) nav.back();
            toast("已保存");
        }
        actionPage = null;
    }

    boolean receive(String type, JSONObject data) throws JSONException {
        int request = data.optInt("request");
        if (request != 0 && command == request) {
            complete("done".equals(type));
            return true;
        }
        return false;
    }

    void clear() {
        if (editor != null) editor.dismiss();
        root.removeCallbacks(commandTimeout);
        command = 0;
        Runnable idle = commandIdle;
        commandIdle = null;
        if (idle != null) idle.run();
        actionPage = null;
        nav.clear();
    }
}
