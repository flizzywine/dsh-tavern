package io.github.flizzywine.dshtavern.bionic;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.Editable;
import android.text.InputFilter;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import io.github.flizzywine.dshtavern.bionic.NativeSessionDrawer.Row;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/** Native routes above the drawer. Session mutations and card starts are
 * dispatched to the same owner as the corresponding full sidebar actions. */
final class DrawerPages {
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    final DrawerNavigator nav;
    private final NativeSessionDrawer root;
    private final List<Row> cards = new ArrayList<>();
    private enum Kind { SESSIONS, CARDS, MODELS }
    private Listing results, library, models;
    private final List<Row> modelRows = new ArrayList<>();
    private String modelSession;
    private int modelRequest;
    private final Runnable modelTimeout = () -> finishModels(false);
    private DrawerNavigator.Page actionPage;
    private AlertDialog editor;
    private int libraryRequest, command;
    private String commandType;
    private Runnable commandIdle;
    private final Runnable commandTimeout = () -> complete(false);
    private final Runnable libraryTimeout = () -> finishLibrary(false);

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

    private TextView info(String text, int size) {
        TextView view = root.label(size, false);
        view.setText(text);
        view.setTextColor(root.ink);
        view.setPadding(root.dp(16), root.dp(10), root.dp(16), root.dp(10));
        return view;
    }

    private void toast(String text) {
        Toast.makeText(root.getContext(), text, Toast.LENGTH_SHORT).show();
    }

    void models(String sessionId) {
        DrawerNavigator.Page page = nav.push("当前会话模型", false);
        models = new Listing(page, Kind.MODELS);
        page.onExit = () -> {
            root.removeCallbacks(modelTimeout);
            models = null;
            modelRows.clear();
            modelRequest = 0;
            root.channel.send("releaseModels", null, 0);
        };
        modelSession = sessionId;
        loadModels();
    }

    private void loadModels() {
        modelRows.clear();
        modelRequest = root.nextRequest();
        models.empty.setOnClickListener(null);
        models.filter();
        root.postDelayed(modelTimeout, 15000);
        root.channel.send("models", modelSession, modelRequest);
    }

    private void finishModels(boolean ok) {
        root.removeCallbacks(modelTimeout);
        modelRequest = 0;
        if (models == null) return;
        models.failed = !ok;
        models.filter();
        if (!ok) models.empty.setOnClickListener(v -> loadModels());
    }

    void settings() {
        DrawerNavigator.Page page = nav.push("触感与音效", false);
        ScrollView scroll = new ScrollView(root.getContext());
        LinearLayout panel = new LinearLayout(root.getContext());
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.addView(info("与启动页设置同步，适用于所有会话。", 14));
        ((MainActivity) root.getContext()).addDrawerSettings(panel, root.ink);
        scroll.addView(panel);
        page.content.addView(scroll, MATCH, WRAP);
    }

    void search() { search(null); }

    private void search(java.util.Set<String> ids) {
        DrawerNavigator.Page page = nav.push(ids == null ? "搜索会话" : "人物卡存档", false);
        results = new Listing(page, Kind.SESSIONS);
        results.allowed = ids;
        page.onExit = () -> results = null;
        results.filter();
    }

    void sessionsChanged(String active) {
        if (models != null && !active.equals(modelSession)) nav.clear();
        if (results != null) results.filter();
    }

    void cards() {
        DrawerNavigator.Page page = nav.push("人物卡", false);
        library = new Listing(page, Kind.CARDS);
        page.content.addView(button("完整选卡与导入    ›", root::showPicker), MATCH, WRAP);
        page.onExit = () -> {
            root.removeCallbacks(libraryTimeout);
            library = null;
            libraryRequest = 0;
            cards.clear();
            root.channel.send("releaseCards", null, 0);
        };
        loadLibrary();
    }

    private void loadLibrary() {
        cards.clear();
        libraryRequest = root.nextRequest();
        library.filter();
        library.empty.setText("正在读取人物卡…");
        library.empty.setOnClickListener(null);
        root.postDelayed(libraryTimeout, 15000);
        root.channel.send("library", null, libraryRequest);
    }

    private void finishLibrary(boolean ok) {
        root.removeCallbacks(libraryTimeout);
        libraryRequest = 0;
        if (library == null) return;
        if (!ok) cards.clear();
        library.failed = !ok;
        library.filter();
        if (!ok) library.empty.setOnClickListener(v -> loadLibrary());
    }

    private void cardDetail(Row card) {
        DrawerNavigator.Page page = nav.push("人物卡详情", false);
        ScrollView scroll = new ScrollView(root.getContext());
        LinearLayout panel = new LinearLayout(root.getContext());
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.addView(info((card.favorite ? "★  " : "") + card.title, 24));
        if (!card.card.isEmpty()) panel.addView(info(card.card, 15));
        if (!card.script.isEmpty()) panel.addView(info("关联脚本  " + card.script, 15));
        if (card.played > 0) panel.addView(info("上次游玩  " +
                DateFormat.getDateInstance().format(new Date(card.played)), 15));
        if (card.broken) panel.addView(info("无法读取这张人物卡，请在完整选卡页检查。", 15));
        if (card.saves != null && card.saves.length() > 0) {
            java.util.Set<String> ids = new java.util.HashSet<>();
            for (int i = 0; i < card.saves.length(); i++) ids.add(card.saves.optString(i));
            panel.addView(info("继续游玩", 17));
            int shown = 0;
            for (Row saved : root.sessions()) {
                if (!ids.contains(saved.id)) continue;
                if (++shown > 5) {
                    panel.addView(button("查看全部存档    ›", () -> search(ids)), MATCH, WRAP);
                    break;
                }
                panel.addView(button(saved.title, () -> root.select(saved)), MATCH, WRAP);
            }
        }
        scroll.addView(panel);
        page.content.addView(scroll, new LinearLayout.LayoutParams(MATCH, 0, 1));
        if (!card.broken) {
            String label = card.form ? "进入开局准备" : "开始游玩";
            TextView start = button(label, v -> submit(page, "startCard", card, null,
                    () -> busy(v, card.form ? "正在准备…" : "正在开始…"),
                    () -> idle(v, label)));
            start.setGravity(Gravity.CENTER);
            start.setBackground(root.surface(root.selected));
            page.content.addView(start, MATCH, WRAP);
        }
        page.content.addView(button("完整选卡与导入    ›", root::showPicker), MATCH, WRAP);
    }

    void actions(Row row, boolean canEdit) {
        DrawerNavigator.Page page = nav.push(row.title, true);
        LinearLayout box = page.content;
        box.addView(button("打开会话", () -> root.select(row)), MATCH, WRAP);
        if (canEdit) {
            String favorite = row.favorite ? "取消收藏" : "收藏会话";
            box.addView(button(favorite, v -> submit(page, "favorite", row, !row.favorite,
                    () -> busy(v, "正在保存…"), () -> idle(v, favorite))), MATCH, WRAP);
            box.addView(button("重命名", () -> rename(page, row)), MATCH, WRAP);
        }
        box.addView(button("完整侧栏    ›", root::showFull), MATCH, WRAP);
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
        if ("chooseModel".equals(commandType)) {
            if (ok) {
                if (nav.isTop(actionPage)) nav.back();
                toast("已选择会话模型");
            } else {
                toast("未能确认模型，请重新选择");
                if (models != null && nav.isTop(actionPage)) loadModels();
            }
        } else if (!ok) toast("操作未确认，请检查列表后重试");
        else if ("startCard".equals(commandType)) root.hide();
        else {
            if (editor != null) editor.dismiss();
            if (nav.isTop(actionPage)) nav.back();
            toast("已保存");
        }
        actionPage = null;
    }

    boolean receive(String type, JSONObject data) throws JSONException {
        int request = data.optInt("request");
        if (request != 0 && models != null && request == modelRequest) {
            if ("models".equals(type)) {
                JSONArray items = data.getJSONArray("items");
                for (int i = 0; i < items.length(); i++) modelRows.add(new Row(items.getJSONObject(i)));
                if (data.optBoolean("partial")) toast("部分提供商暂时不可用");
                finishModels(true);
            } else finishModels(false);
            return true;
        }
        if (request != 0 && library != null && request == libraryRequest) {
            if ("cards".equals(type)) {
                JSONArray items = data.getJSONArray("items");
                for (int i = 0; i < items.length(); i++) cards.add(new Row(items.getJSONObject(i)));
            } else finishLibrary("cardsEnd".equals(type));
            return true;
        }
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

    /** A listing is owned by its page; returning from details does not
     * re-run the query, rebuild the adapter or discard the scroll position. */
    private final class Listing implements TextWatcher {
        final List<Row> filtered = new ArrayList<>();
        final NativeSessionDrawer.Rows adapter;
        final EditText field;
        final TextView empty, star;
        final boolean forCards, forModels;
        boolean favorites, failed;
        java.util.Set<String> allowed;

        Listing(DrawerNavigator.Page page, Kind kind) {
            forCards = kind == Kind.CARDS;
            forModels = kind == Kind.MODELS;
            LinearLayout line = new LinearLayout(root.getContext());
            field = new EditText(root.getContext());
            field.setHint(forModels ? "模型或提供商名称" : forCards ? "名称或标签" : "会话或人物卡名称");
            field.setSingleLine();
            field.setTextSize(16);
            field.setTextColor(root.ink);
            field.setHintTextColor(root.muted);
            field.setBackground(root.surface(root.selected));
            field.setPadding(root.dp(14), 0, root.dp(14), 0);
            line.addView(field, new LinearLayout.LayoutParams(0, MATCH, 1));
            star = button("☆ 收藏", () -> flip());
            if (!forModels) line.addView(star, WRAP, MATCH);
            page.content.addView(line, MATCH, root.dp(48));
            empty = info("", 16);
            empty.setGravity(Gravity.CENTER);
            ListView list = kind == Kind.SESSIONS ? root.sessionList() : new ListView(root.getContext());
            list.setDivider(null);
            list.setSelector(android.R.color.transparent);
            adapter = root.new Rows(filtered, forCards || forModels);
            list.setAdapter(adapter);
            list.setEmptyView(empty);
            list.setOnItemClickListener((p, item, i, id) -> {
                Row row = (Row) item.getTag();
                if (forModels) submit(page, "chooseModel", row, null,
                        () -> { list.setEnabled(false); item.setAlpha(0.45f); },
                        () -> { list.setEnabled(true); item.setAlpha(1f); });
                else if (forCards) cardDetail(row);
                else root.select(row);
            });
            if (kind == Kind.SESSIONS) list.setOnItemLongClickListener((p, item, i, id) -> {
                actions((Row) item.getTag(), root.canEdit());
                return true;
            });
            page.content.addView(list, new LinearLayout.LayoutParams(MATCH, 0, 1));
            page.content.addView(empty, new LinearLayout.LayoutParams(MATCH, 0, 1));
            field.addTextChangedListener(this);
        }

        private void flip() {
            favorites = !favorites;
            star.setText(favorites ? "★ 收藏" : "☆ 收藏");
            star.setSelected(favorites);
            filter();
        }

        void filter() {
            String query = field.getText().toString().trim();
            filtered.clear();
            if (forModels ? modelRequest == 0 : !forCards || libraryRequest == 0) {
                for (Row row : forModels ? modelRows : forCards ? cards : root.sessions()) {
                    if (allowed != null && !allowed.contains(row.id)) continue;
                    if (DrawerMotion.matches(row.title, row.card, row.favorite, query, favorites)) filtered.add(row);
                }
            }
            if (forModels) empty.setText(modelRequest != 0 ? "正在读取模型…" :
                    failed ? "模型读取失败，点此重试" :
                    modelRows.isEmpty() ? "暂无可用模型，请在完整设置中添加" : "没有匹配的模型");
            else empty.setText(libraryRequest != 0 && forCards ? "正在读取人物卡…" :
                    failed ? "人物卡读取失败，点此重试" :
                    forCards && cards.isEmpty() ? "还没有人物卡，可在下方导入" : "没有匹配的结果");
            adapter.notifyDataSetChanged();
        }

        @Override public void afterTextChanged(Editable text) { filter(); }
        @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
        @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
    }
}
