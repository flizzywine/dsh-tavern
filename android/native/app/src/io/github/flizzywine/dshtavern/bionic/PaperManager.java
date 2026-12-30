package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.text.Editable;
import android.text.InputFilter;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static io.github.flizzywine.dshtavern.bionic.PaperTheater.put;

/** Both the toolbar and the book present this same native page over the caller. */
final class PaperManager extends Dialog {
    static final int PICK_IMAGE = 7302;
    private static final int MATCH = -1, WRAP = -2;
    private static final Pattern RGB = Pattern.compile("rgba?[(](\\d+), ?(\\d+), ?(\\d+)");
    private final PaperTheater model;
    private final String card;
    private final int bg, ink, secondary, surface, accent, line, tint;
    private final boolean motion;
    private final FrameLayout root;
    private final List<Page> stack = new ArrayList<>();
    private final List<String> stories = new ArrayList<>();
    private LinearLayout column, body;
    private ScrollView scroll;
    private TextView saved;
    private String filter = "", search = "";
    private boolean promptExpanded, plain;
    private int scene, previewMode;
    private BookPaper previewPaper;
    private Runnable applyDraft, stopStream;
    private Consumer<String> imageResult;
    private float startX, startY;
    private boolean dragging, edge;

    private static final class Page {
        final Runnable render;
        int y;
        Page(Runnable render) { this.render = render; }
    }

    PaperManager(PaperTheater model, JSONObject data) {
        super(model.activity, android.R.style.Theme_Material_Light_NoActionBar);
        this.model = model;
        card = data.optString("cardName", "");
        bg = color(data.optString("bg"), 0xfffafafa);
        boolean dark = Color.luminance(bg) < .4;
        ink = color(data.optString("ink"), dark ? Color.WHITE : 0xff202124);
        accent = color(data.optString("accent"), dark ? 0xff83adff : 0xff2468da);
        surface = mix(bg, ink, .045f);
        secondary = mix(bg, ink, .69f);
        line = mix(bg, ink, .14f);
        tint = mix(bg, accent, .12f);
        motion = !data.optBoolean("reduced") && ValueAnimator.areAnimatorsEnabled();
        for (JSONObject story : model.scenes) stories.add(story.optString("text"));
        root = new FrameLayout(getContext());
        root.setBackgroundColor(bg);
        Window window = getWindow();
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        window.setDecorFitsSystemWindows(false);
        int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets pad = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(pad.left, pad.top, pad.right, pad.bottom);
            return insets;
        });
        setContentView(root);
        window.getInsetsController().setSystemBarsAppearance(dark ? 0 : bars, bars);
        push(this::home);
    }

    private static int color(String css, int fallback) {
        if (css.isEmpty()) return fallback;
        Matcher rgb = RGB.matcher(css);
        if (rgb.find() && !css.endsWith(", 0)"))
            return Color.rgb(Integer.parseInt(rgb.group(1)), Integer.parseInt(rgb.group(2)), Integer.parseInt(rgb.group(3)));
        try { return Color.parseColor(css); } catch (IllegalArgumentException e) { return fallback; }
    }

    private static int mix(int a, int b, float f) {
        return Color.rgb(Math.round(Color.red(a)*(1-f)+Color.red(b)*f),
                Math.round(Color.green(a)*(1-f)+Color.green(b)*f),
                Math.round(Color.blue(a)*(1-f)+Color.blue(b)*f));
    }

    private int dp(int n) { return Math.round(n * getContext().getResources().getDisplayMetrics().density); }
    private void notice(String text) { Toast.makeText(getContext(), text, Toast.LENGTH_SHORT).show(); }
    private Page top() { return stack.get(stack.size()-1); }

    private void push(Runnable render) {
        if (scroll != null) top().y = scroll.getScrollY();
        stack.add(new Page(render));
        render.run();
        if (motion && stack.size() > 1) {
            column.setTranslationX(dp(32));
            column.setAlpha(.4f);
            column.animate().alpha(1).translationX(0).setDuration(180).start();
        }
    }

    private void pop() {
        if (stack.size() == 1) { dismiss(); return; }
        stack.remove(stack.size()-1);
        top().render.run();
    }

    @Override public void onBackPressed() {
        if (applyDraft == null) pop();
        else new AlertDialog.Builder(getContext()).setTitle("放弃这次编辑？")
                .setNegativeButton("继续编辑", null).setPositiveButton("放弃", (d,i) -> pop()).show();
    }

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            startX = e.getX(); startY = e.getY();
            edge = startX <= dp(26);
            dragging = false;
        }
        float dx = e.getX() - startX;
        if (edge && action == MotionEvent.ACTION_MOVE && !dragging) {
            if (Math.abs(e.getY()-startY) > dp(16)) edge = false;
            else if (dx > dp(10)) {
                dragging = true;
                MotionEvent cancel = MotionEvent.obtain(e);
                cancel.setAction(MotionEvent.ACTION_CANCEL);
                super.dispatchTouchEvent(cancel);
                cancel.recycle();
            }
        }
        if (!dragging) return super.dispatchTouchEvent(e);
        column.setTranslationX(Math.max(0, dx));
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            dragging = edge = false;
            column.animate().translationX(0).setDuration(motion ? 120 : 0).start();
            if (action == MotionEvent.ACTION_UP && dx > root.getWidth()*.28f) onBackPressed();
        }
        return true;
    }

    @Override protected void onStop() {
        if (stopStream != null) stopStream.run();
        super.onStop();
    }

    private void page(String title, String action, Runnable run) {
        if (stopStream != null) stopStream.run();
        applyDraft = null; imageResult = null; stopStream = null;
        if (root.getWindowToken() != null)
            getContext().getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(), 0);
        root.removeAllViews();
        column = vertical();
        column.setBackgroundColor(bg);
        root.addView(column, MATCH, MATCH);
        LinearLayout bar = row(column);
        bar.setPadding(dp(4),dp(4),dp(8),dp(4));
        TextView back = button(bar, "‹", this::onBackPressed);
        back.setTextSize(30);
        back.setContentDescription("返回");
        expand(label(bar,title,18,ink,true));
        saved = label(bar,model.status,12,secondary,false);
        saved.setOnClickListener(v -> { if ("保存失败".equals(model.status)) commit(); });
        if (run != null) button(bar,action,run);
        rule(column);
        scroll = new ScrollView(getContext());
        scroll.setClipToPadding(false);
        body = vertical();
        body.setPadding(dp(18),0,dp(18),dp(32));
        scroll.addView(body,MATCH,WRAP);
        column.addView(scroll,MATCH,MATCH);
        int old = top().y;
        if (old > 0) {
            ScrollView current = scroll;
            current.post(() -> current.scrollTo(0,old));
        }
    }

    private void commit() {
        model.save(state -> { if (isShowing()) saved.setText(state); });
        saved.setText(model.status);
    }

    private void change() {
        commit();
        top().y = scroll.getScrollY();
        top().render.run();
    }

    private GradientDrawable round(int color, boolean stroke) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(10));
        if (stroke) shape.setStroke(Math.max(1,dp(1)),line);
        return shape;
    }

    private void click(View v, Runnable action) {
        int ripple = v instanceof Tile && "letter".equals(((Tile)v).prop.kind) ? 0x307e2913 : tint;
        v.setForeground(new RippleDrawable(ColorStateList.valueOf(ripple),null,round(Color.WHITE,false)));
        v.setOnClickListener(button -> action.run());
    }

    private LinearLayout vertical() {
        LinearLayout group = new LinearLayout(getContext());
        group.setOrientation(LinearLayout.VERTICAL);
        return group;
    }

    private LinearLayout row(LinearLayout parent) {
        LinearLayout group = new LinearLayout(getContext());
        group.setGravity(Gravity.CENTER_VERTICAL);
        parent.addView(group,MATCH,WRAP);
        return group;
    }

    private void expand(View v) { v.setLayoutParams(new LinearLayout.LayoutParams(0,WRAP,1)); }
    private void gap(LinearLayout parent, int size) { parent.addView(new View(getContext()),MATCH,dp(size)); }
    private void rule(LinearLayout parent) {
        View v = new View(getContext());
        v.setBackgroundColor(line);
        parent.addView(v,MATCH,1);
    }

    private TextView label(LinearLayout parent, String title, int size, int color, boolean bold) {
        TextView t = new TextView(getContext());
        t.setText(title);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER_VERTICAL);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0,dp(5),0,dp(5));
        parent.addView(t,WRAP,WRAP);
        return t;
    }

    private TextView button(LinearLayout parent, String title, Runnable action) {
        TextView t = label(parent,title,14,accent,true);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(10),0,dp(10),0);
        t.setMinHeight(dp(44));
        t.setMinWidth(dp(44));
        click(t,action);
        return t;
    }

    private void section(String title) {
        gap(body,16);
        label(body,title,16,ink,true);
        gap(body,3);
    }

    private LinearLayout strip() {
        HorizontalScrollView scroller = new HorizontalScrollView(getContext());
        scroller.setHorizontalScrollBarEnabled(false);
        LinearLayout group = new LinearLayout(getContext());
        scroller.addView(group,WRAP,WRAP);
        body.addView(scroller,MATCH,WRAP);
        return group;
    }

    private void toggle(LinearLayout parent, String title, boolean on, Consumer<Boolean> update) {
        Switch control = new Switch(getContext());
        control.setContentDescription(title);
        control.setChecked(on);
        control.setMinHeight(dp(48));
        int[][] states = {{android.R.attr.state_checked},{}};
        control.setThumbTintList(new ColorStateList(states,new int[]{accent,secondary}));
        control.setTrackTintList(new ColorStateList(states,new int[]{mix(bg,accent,.45f),line}));
        control.setOnCheckedChangeListener((v,value) -> {
            HapticSoundEngine.sessionSelected(getContext());
            update.accept(value);
        });
        parent.addView(control,WRAP,WRAP);
    }

    private EditText input(String hint, String value, boolean multi, Consumer<String> update) {
        EditText edit = new EditText(getContext());
        edit.setTextSize(15); edit.setTextColor(ink); edit.setHintTextColor(secondary);
        edit.setHint(hint); edit.setSingleLine(!multi);
        edit.setFilters(new InputFilter[]{new InputFilter.LengthFilter(multi ? 8192 : 256)});
        edit.setPadding(dp(12),dp(11),dp(12),dp(11));
        edit.setBackground(round(surface,true));
        edit.setText(value);
        edit.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s,int a,int b,int c) {}
            public void onTextChanged(CharSequence s,int a,int b,int c) { update.accept(s.toString()); }
            public void afterTextChanged(Editable e) {}
        });
        body.addView(edit,MATCH,WRAP);
        return edit;
    }

    private final class Tile extends View {
        PaperProp prop;
        final boolean thumb;
        int textColor = ink;
        Tile(JSONObject item, boolean thumb) {
            super(PaperManager.this.getContext());
            this.thumb = thumb;
            sample(item);
        }
        void sample(JSONObject p) {
            prop = new PaperProp(model,p,defaults(p),null,this);
            prop.thumbnail = thumb;
            setContentDescription(p.optString("name"));
            requestLayout();
            invalidate();
        }
        @Override protected void onMeasure(int w, int h) {
            int width = MeasureSpec.getSize(w);
            setMeasuredDimension(width,thumb ? MeasureSpec.getSize(h) : prop.height(width,dp(1)));
        }
        @Override protected void onDraw(Canvas canvas) {
            if (!thumb) { prop.draw(canvas,getWidth(),getHeight(),textColor); return; }
            int width = dp(300), height = prop.height(width,dp(1));
            float scale = Math.min(getWidth()/(float)width,getHeight()/(float)height);
            canvas.translate((getWidth()-width*scale)/2,(getHeight()-height*scale)/2);
            canvas.scale(scale,scale);
            prop.draw(canvas,width,height,ink);
        }
    }

    private static String[] defaults(JSONObject p) {
        JSONArray a = p.optJSONArray("defaults");
        String[] values = new String[a.length()];
        for (int i=0; i<values.length; i++) values[i] = a.optString(i);
        return values;
    }

    private void home() {
        page("纸上剧场","预览",() -> push(this::preview));
        if (!card.isEmpty()) label(body,"当前人物卡 · " + card,13,secondary,false);
        section("基础设置");
        LinearLayout settings = row(body);
        expand(label(settings,"启用纸上剧场",15,ink,false));
        toggle(settings,"启用纸上剧场",model.enabled,on -> { model.enabled = on; change(); });
        rule(body);
        String prompt = model.prompt();
        LinearLayout stats = row(body);
        expand(label(stats,"提示词占用",14,secondary,false));
        label(stats,"约 " + Math.round(prompt.length()*.7) + " tokens",14,secondary,false);
        section("组件包");
        for (JSONObject pack : model.packs) {
            String name = pack.optString("name");
            int total = 0, count = 0;
            JSONObject first = null;
            for (JSONObject p : model.items) if (model.pack(p) == pack) {
                if (first == null) first = p;
                total++;
                if (model.selected.contains(p.optString("id"))) count++;
            }
            LinearLayout row = row(body);
            row.setPadding(0,dp(6),0,dp(6));
            LinearLayout link = row(row);
            expand(link);
            if (first != null) link.addView(new Tile(first,true),dp(62),dp(48));
            else label(link,"  ＋  ",20,secondary,false).setWidth(dp(62));
            LinearLayout info = vertical();
            info.setPadding(dp(10),0,0,0);
            link.addView(info); expand(info);
            label(info,name,15,ink,true);
            label(info,count + " / " + total + " 个组件",13,secondary,false);
            Runnable open = () -> {
                filter = search = "";
                push(() -> packPage(pack));
            };
            click(link,open);
            toggle(row,name,pack.optBoolean("enabled"),on -> {
                put(pack,"enabled",on);
                change();
            });
            button(row,"›",open).setTextSize(22);
            rule(body);
        }
        section((model.enabled ? "本卡已启用组件  " : "本卡已选组件  ") + model.count());
        if (!model.enabled) label(body,"开启后，模型可在正文里使用这些组件。关闭时仍可阅读原文。",14,secondary,false);
        if (model.count() == 0) label(body,"点开组件包，选择适合这张卡的组件。",14,secondary,false);
        int i = 0;
        LinearLayout grid = null;
        for (JSONObject p : model.items) if (model.active(p)) {
            if (i++ % 3 == 0) grid = row(body);
            LinearLayout tile = vertical();
            grid.addView(tile); expand(tile);
            tile.setGravity(Gravity.CENTER);
            tile.setPadding(dp(5),dp(6),dp(5),dp(6));
            tile.addView(new Tile(p,true),MATCH,dp(48));
            label(tile,p.optString("name"),13,ink,false).setSingleLine();
            click(tile,() -> edit(p));
        }
        if (grid != null) while (i++ % 3 != 0) { View v = new View(getContext()); grid.addView(v); expand(v); }
        createButton();
        gap(body,10);
        TextView show = button(body,"发给模型的提示词    " + (promptExpanded ? "⌃" : "⌄"),() -> {
            promptExpanded = !promptExpanded;
            top().y = scroll.getScrollY();
            home();
        });
        show.setPadding(0,0,0,0);
        if (promptExpanded) label(body,prompt.isEmpty() ? "当前不会附加组件说明" : prompt,14,secondary,false).setTextIsSelectable(true);
    }

    private void createButton() {
        gap(body,12);
        TextView create = button(body,"＋  新建组件",() -> edit(null));
        create.setBackground(round(tint,false));
        create.setLayoutParams(new LinearLayout.LayoutParams(MATCH,dp(48)));
    }

    private void packPage(JSONObject pack) {
        page(pack.optString("name"),"预览",() -> push(this::preview));
        LinearLayout header = row(body);
        expand(label(header,"启用组件包",15,ink,true));
        toggle(header,"启用组件包",pack.optBoolean("enabled"),on -> { put(pack,"enabled",on); change(); });
        label(body,pack.optBoolean("enabled") ? pack.optString("desc") : "已关闭，保留包内的勾选。",13,secondary,false);
        gap(body,8);
        LinearLayout results = vertical();
        input("搜索名称、触发词或别名",search,false,s -> { search = s; results(pack,results); });
        LinearLayout tabs = strip();
        String[] kinds = {"","scene","prop","paper","decor"};
        String[] labels = {"全部","插画","互动","纸品","装饰"};
        for (int i=0;i<kinds.length;i++) {
            String kind = kinds[i];
            if (!kind.isEmpty() && model.items.stream().noneMatch(p -> model.pack(p)==pack && kind.equals(p.optString("kind")))) continue;
            TextView tab = button(tabs,labels[i],() -> { filter = kind; packPage(pack); });
            if (filter.equals(kind)) tab.setBackground(round(tint,false));
        }
        body.addView(results,MATCH,WRAP);
        results(pack,results);
        if ("custom".equals(pack.optString("id"))) createButton();
    }

    private void results(JSONObject pack, LinearLayout group) {
        group.removeAllViews();
        List<JSONObject> matches = new ArrayList<>();
        for (JSONObject p : model.items) {
            if (model.pack(p)!=pack || (!filter.isEmpty() && !filter.equals(p.optString("kind")))) continue;
            if (!(p.optString("name")+p.optString("trigger")+p.optString("aliases")).contains(search.trim())) continue;
            matches.add(p);
        }
        if (matches.isEmpty()) { label(group,"没有匹配的组件",14,secondary,false); return; }
        boolean all = matches.stream().allMatch(p -> model.selected.contains(p.optString("id")));
        LinearLayout actions = row(group);
        expand(label(actions,"共 " + matches.size() + " 个组件",14,secondary,false));
        button(actions,all ? "全不选" : "全选",() -> {
            for (JSONObject p : matches) select(p,!all);
            commit();
            results(pack,group);
        });
        for (JSONObject p : matches) {
            rule(group);
            LinearLayout entry = row(group);
            CheckBox box = new CheckBox(getContext());
            box.setContentDescription("选择" + p.optString("name"));
            box.setChecked(model.selected.contains(p.optString("id")));
            box.setButtonTintList(ColorStateList.valueOf(accent));
            box.setOnCheckedChangeListener((v,on) -> { select(p,on); commit(); results(pack,group); });
            entry.addView(box,dp(42),dp(60));
            Tile image = new Tile(p,true);
            entry.addView(image,dp(70),dp(58));
            click(image,image.prop::open);
            LinearLayout text = vertical();
            entry.addView(text); expand(text);
            text.setPadding(dp(10),dp(5),0,dp(5));
            label(text,p.optString("name"),15,ink,true);
            label(text,p.optString("syntax"),12,secondary,false);
            click(text,() -> edit(p));
            button(entry,"编辑",() -> edit(p));
        }
    }

    private void select(JSONObject item,boolean selected) {
        if (selected) model.selected.add(item.optString("id"));
        else model.selected.remove(item.optString("id"));
    }

    private static JSONObject copy(JSONObject item) {
        try { return new JSONObject(item.toString()); }
        catch (JSONException e) { throw new IllegalArgumentException(e); }
    }

    void receiveImage(Uri uri) {
        Consumer<String> result = imageResult;
        if (result == null) return;
        model.importImage(uri, key -> {
            if (isShowing() && result == imageResult) result.accept(key);
        });
    }

    private void edit(JSONObject original) {
        JSONObject draft = copy(original == null ? model.items.get(0) : original);
        if (original == null) {
            put(draft,"id",UUID.randomUUID().toString());
            put(draft,"packId","custom");
            draft.remove("image");
            for (String key : new String[]{"name","trigger","note","desc"}) put(draft,key,"");
            put(draft,"aliases",new JSONArray());
        }
        push(() -> editor(original,draft));
    }

    private void editor(JSONObject original, JSONObject draft) {
        boolean creating = original == null;
        page(creating ? "新建组件" : "编辑组件","保存",() -> applyDraft.run());
        Tile example = new Tile(draft,false);
        gap(body,12);
        body.addView(example,MATCH,WRAP);
        click(example,() -> example.prop.open());
        TextView syntax = label(body,"",13,secondary,false);
        Runnable refresh = () -> {
            String trigger = draft.optString("trigger").trim();
            if (creating && trigger.isEmpty()) trigger = draft.optString("name").trim();
            String format = draft.optString("syntax");
            put(draft,"syntax","【"+(trigger.isEmpty() ? "触发词" : trigger)+format.substring(format.indexOf('｜')));
            syntax.setText(draft.optString("syntax"));
            example.sample(draft);
        };
        refresh.run();
        if (creating) {
            section("显示样式");
            LinearLayout types = strip();
            LinkedHashSet<String> seen = new LinkedHashSet<>();
            for (JSONObject item : model.items) {
                if (!seen.add(item.optString("template"))) continue;
                TextView choice = button(types,item.optString("name"),() -> {
                    for (String key : new String[]{"kind","template","syntax","defaults","reusableArt","artId","mode"})
                        put(draft,key,item.opt(key));
                    top().y = 0;
                    editor(null,draft);
                });
                if (item.optString("template").equals(draft.optString("template"))) choice.setBackground(round(tint,false));
            }
        }
        if (draft.optBoolean("reusableArt") || "scene".equals(draft.optString("template"))) {
            section("画面");
            LinearLayout styles = strip();
            String[] modes = {"版画","夜景","彩色"};
            for (int i=0; i<modes.length; i++) {
                int mode = i;
                TextView style = button(styles,modes[i],() -> {
                    draft.remove("image");
                    put(draft,"mode",mode);
                    top().y = scroll.getScrollY();
                    editor(original,draft);
                });
                if (!draft.has("image") && draft.optInt("mode")==i) style.setBackground(round(tint,false));
            }
            LinearLayout choices = strip();
            for (JSONObject image : model.art) {
                button(choices,image.optString("name"),() -> {
                    draft.remove("image");
                    put(draft,"artId",image.optString("id"));
                    JSONArray values = new JSONArray(java.util.Arrays.asList(defaults(draft)));
                    try { values.put(0,image.optString("name")); } catch (JSONException e) { throw new IllegalStateException(e); }
                    put(draft,"defaults",values);
                    top().y = scroll.getScrollY();
                    editor(original,draft);
                });
            }
            imageResult = key -> {
                put(draft,"image",key);
                top().y = scroll.getScrollY();
                editor(original,draft);
            };
            button(body,"上传图片",() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try { model.activity.startActivityForResult(intent,PICK_IMAGE); }
                catch (android.content.ActivityNotFoundException error) { notice("未找到系统文件选择器"); }
            });
        } else draft.remove("image");
        section("组件名称");
        input("例如 港口密函",draft.optString("name"),false,s -> { put(draft,"name",s); refresh.run(); });
        section("触发词");
        input(creating ? "留空时使用组件名称" : "例如 密函",draft.optString("trigger"),false,s -> { put(draft,"trigger",s); refresh.run(); });
        section("别名");
        JSONArray names = draft.optJSONArray("aliases");
        List<String> initial = new ArrayList<>();
        for (int i=0; i<names.length(); i++) initial.add(names.optString(i));
        input("多个别名用逗号分隔",String.join("，",initial),false,s -> {
            LinkedHashSet<String> list = new LinkedHashSet<>();
            for (String value : s.split("[,，、]")) if (!value.trim().isEmpty()) list.add(value.trim());
            put(draft,"aliases",new JSONArray(list));
        });
        section("给模型的使用说明");
        input("什么时候适合使用这个组件",draft.optString("note"),true,s -> put(draft,"note",s)).setMinLines(2);
        if (!creating && model.selected.contains(original.optString("id"))) {
            button(body,"移出本卡",() -> { select(original,false); commit(); pop(); }).setTextColor(0xffcc5145);
        }
        applyDraft = () -> {
            String name = draft.optString("name").trim(), trigger = draft.optString("trigger").trim();
            if (trigger.isEmpty() && creating) trigger = name;
            if (name.isEmpty() || trigger.isEmpty()) { notice("请填写组件名称和触发词"); return; }
            LinkedHashSet<String> words = new LinkedHashSet<>();
            words.add(trigger);
            JSONArray aliases = draft.optJSONArray("aliases");
            for (int i=0; i<aliases.length(); i++) words.add(aliases.optString(i));
            if (!creating) words.add(original.optString("trigger"));
            for (String word : words) {
                if (word.matches(".*[【】｜|,，、].*")) { notice("触发词和别名不能包含括号或分隔符"); return; }
                JSONObject other = model.lookup(word);
                if (other != null && other != original) { notice("「"+word+"」已用于"+other.optString("name")); return; }
            }
            words.remove(trigger);
            put(draft,"name",name);
            put(draft,"trigger",trigger);
            put(draft,"aliases",new JSONArray(words));
            refresh.run();
            if (creating) {
                model.items.add(draft);
                select(draft,true);
                put(model.pack(draft),"enabled",true);
                filter = search = "";
            } else model.items.set(model.items.indexOf(original),draft);
            commit();
            pop();
        };
    }

    private void preview() {
        page("预览效果","完成",this::pop);
        LinearLayout scenes = strip();
        for (int i=0; i<stories.size(); i++) {
            int index = i;
            TextView which = button(scenes,model.scenes.get(i).optString("shortTitle"),() -> {
                scene = index;
                top().y = 0;
                preview();
            });
            if (scene==i) which.setBackground(round(tint,false));
        }
        section("试写正文");
        LinearLayout reading = vertical();
        EditText edit = input("在这里输入故事和组件",stories.get(scene),true,s -> {
            if (stopStream != null) stopStream.run();
            stories.set(scene,s);
            renderStory(reading,s);
        });
        edit.setMaxLines(6);
        edit.setVerticalScrollBarEnabled(true);
        LinearLayout insert = strip();
        for (JSONObject p : model.items) if (model.active(p)) {
            button(insert,"＋ "+p.optString("trigger"),() -> {
                int at = Math.max(0,edit.getSelectionEnd());
                edit.getText().insert(at,"\n\n"+PaperTheater.sample(p)+"\n\n");
            });
        }
        if (previewPaper == null) previewPaper = new BookPaper(getContext(),false,"book");
        LinearLayout modes = strip();
        String[] names = {"书卷","藏栏","连读"};
        for (int i=0; i<names.length; i++) {
            int index = i;
            TextView tab = button(modes,names[i],() -> {
                previewMode = index;
                previewPaper = new BookPaper(getContext(),index == 1,index == 1 ? "quiet" : index == 2 ? "stream" : "book");
                top().y = scroll.getScrollY();
                preview();
            });
            if (previewMode == i) tab.setBackground(round(tint,false));
        }
        if (!model.enabled) label(body,"仅试读已选组件，本卡仍未开启。",13,secondary,false);
        LinearLayout actions = strip();
        button(actions,"恢复默认",() -> edit.setText(model.scenes.get(scene).optString("text")));
        button(actions,plain ? "查看组件" : "纯文本",() -> {
            plain = !plain;
            top().y = scroll.getScrollY();
            preview();
        });
        TextView stream = button(actions,"模拟流式",() -> {});
        class Playback implements Runnable {
            int length;
            public void run() {
                String story = stories.get(scene);
                length = Math.min(story.length(),length+6);
                renderStory(reading,story.substring(0,length));
                if (length < story.length()) reading.postDelayed(this,65);
                else { length = 0; stream.setText("模拟流式"); }
            }
        }
        Playback play = new Playback();
        stopStream = () -> { reading.removeCallbacks(play); play.length = 0; stream.setText("模拟流式"); };
        click(stream,() -> {
            if (play.length > 0) {
                stopStream.run();
                renderStory(reading,stories.get(scene));
            } else {
                stream.setText("停止流式");
                play.run();
            }
        });
        gap(body,10);
        reading.setBackground(previewPaper.background());
        reading.setPadding(dp(14),dp(14),dp(14),dp(14));
        body.addView(reading,MATCH,WRAP);
        renderStory(reading,stories.get(scene));
    }

    private void renderStory(LinearLayout reading, String story) {
        reading.removeAllViews();
        for (String line : story.split("\\n")) {
            if (line.trim().isEmpty()) continue;
            PaperProp prop = model.parse(line,null,0,reading);
            if (prop != null && !plain && model.active(prop.item)) {
                Tile tile = new Tile(prop.item,false);
                tile.textColor = previewPaper.ink;
                tile.prop = new PaperProp(model,prop.item,prop.fields,null,tile);
                tile.setContentDescription(prop.item.optString("name")+" · "+prop.fields[0]);
                click(tile,tile.prop::open);
                gap(reading,10);
                reading.addView(tile,MATCH,WRAP);
                gap(reading,10);
            } else {
                String text = prop == null ? line : String.join("\n",prop.fields);
                TextView paragraph = label(reading,text,17,previewPaper.ink,false);
                paragraph.setLineSpacing(0,1.5f);
                paragraph.setTypeface(previewMode == 0 ? previewPaper.song : Typeface.DEFAULT);
            }
        }
    }
}
