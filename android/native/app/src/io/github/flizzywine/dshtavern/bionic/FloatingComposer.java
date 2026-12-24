package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Dialog;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.style.ReplacementSpan;
import android.text.style.StyleSpan;
import android.transition.ChangeBounds;
import android.transition.Fade;
import android.transition.TransitionManager;
import android.transition.TransitionSet;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowInsetsAnimation;
import android.webkit.WebView;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** The input method belongs to this dialog, never to the conversation behind it. */
final class FloatingComposer extends TavernPageChannel {
    private static final String[] DEFAULT_PHRASES = {
            "（继续剧情）", "（等待对方回应）", "我留意了一下四周。",
            "（时间跳转到第二天清晨）", "（场外：）"
    };
    private static final Pattern BOLD = Pattern.compile(
            "(?<!\\*)\\*\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*\\*(?!\\*)");
    private static final Pattern ITALIC = Pattern.compile(
            "(?<!\\*)\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*(?!\\*)");

    private final Activity activity;
    private Dialog dialog;
    private WebView page;
    private boolean suppressIme;

    FloatingComposer(Activity activity) {
        super("dsh-native-composer-v1");
        this.activity = activity;
    }

    @Override void sync(WebView web, boolean enabled) {
        page = enabled ? web : null;
        super.sync(web, enabled);
    }

    // Positions are relative to the real WebView in physical pixels. The page
    // converts using its current CSS viewport width, not a guessed density.
    private JSONObject sendOrigin(EditText field) throws JSONException {
        if (page == null || page.getWidth() <= 0 || field.getWidth() <= 0 || field.getHeight() <= 0) return null;
        int[] from = new int[2], to = new int[2];
        field.getLocationOnScreen(from);
        page.getLocationOnScreen(to);
        return new JSONObject().put("left", from[0] - to[0]).put("top", from[1] - to[1])
                .put("width", field.getWidth()).put("height", field.getHeight())
                .put("viewportWidth", page.getWidth());
    }

    private void postComposerResult(int request, EditText field, boolean send, JSONObject origin) throws JSONException {
        Editable text = field.getText();
        JSONArray chips = new JSONArray();
        for (Chip chip : text.getSpans(0, text.length(), Chip.class)) {
            int at = text.getSpanStart(chip);
            if (at >= 0 && at < text.length() && text.charAt(at) == '\ufffc')
                chips.put(new JSONObject().put("at", at).put("index", chip.index));
        }
        JSONObject result = new JSONObject().put("type", "result").put("request", request)
                .put("send", send).put("text", text.toString())
                .put("chips", chips).put("caret", field.getSelectionEnd());
        if (origin != null) result.put("origin", origin);
        post(result);
    }

    // Some Android versions dispatch the dialog's IME to the Activity as well.
    // Keep filtering during dismissal until the page receives the hidden state.
    WindowInsets pageInsets(WindowInsets insets) {
        int ime = WindowInsets.Type.ime();
        if (dialog == null && !insets.isVisible(ime)) suppressIme = false;
        if (!suppressIme) return insets;
        return new WindowInsets.Builder(insets).setInsets(ime, Insets.NONE).setVisible(ime, false).build();
    }

    @Override void receive(String type, JSONObject event) throws JSONException {
        if ("ready".equals(type)) {
            attached = true;
            post(new JSONObject().put("type", "attached"));
        } else if (attached && "open".equals(type)) {
            int request = event.getInt("request");
            if (dialog != null || !activity.hasWindowFocus() || activity.isFinishing()) {
                post(new JSONObject().put("type", "cancel").put("request", request));
                return;
            }
            open(request, event);
        } else if ("close".equals(type)) {
            dismiss();
        }
    }

    void dismiss() {
        if (dialog != null) dialog.dismiss();
    }

    @Override void reset() {
        if (dialog != null) {
            dialog.setOnDismissListener(null);
            dialog.dismiss();
            dialog = null;
            activity.getWindow().getDecorView().requestApplyInsets();
        }
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }

    private static GradientDrawable rounded(int color, int radius) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(radius);
        return bg;
    }

    private static int withAlpha(int color, int alpha) {
        return (color & 0x00ffffff) | (alpha << 24);
    }

    private static List<String> strings(JSONArray array, int limit) {
        List<String> values = new ArrayList<>();
        if (array == null) return values;
        for (int i = 0; i < array.length() && values.size() < limit; i++) {
            String value = array.optString(i, "").trim();
            if (!value.isEmpty() && !values.contains(value)) values.add(value);
        }
        return values;
    }

    private void insertQuickText(EditText field, String value, boolean separate) {
        if (value == null || value.isEmpty()) return;
        Editable text = field.getText();
        int start = Math.min(field.getSelectionStart(), field.getSelectionEnd());
        int end = Math.max(field.getSelectionStart(), field.getSelectionEnd());
        if (start < 0) start = text.length();
        start = Math.min(start, text.length());
        end = Math.min(Math.max(end, start), text.length());
        String prefix = "";
        if (separate && start > 0) {
            char before = text.charAt(start - 1);
            if (before != '\n' && !Character.isWhitespace(before)) prefix = " ";
        }
        text.replace(start, end, prefix + value);
        field.setSelection(Math.min(text.length(), start + prefix.length() + value.length()));
        field.requestFocus();
    }

    private void insertPair(EditText field, String left, String right) {
        Editable text = field.getText();
        int start = Math.min(field.getSelectionStart(), field.getSelectionEnd());
        int end = Math.max(field.getSelectionStart(), field.getSelectionEnd());
        if (start < 0) start = text.length();
        start = Math.min(start, text.length());
        end = Math.min(Math.max(end, start), text.length());
        if (start == end) {
            text.replace(start, end, left + right);
            field.setSelection(Math.min(text.length(), start + left.length()));
        } else {
            CharSequence selected = text.subSequence(start, end);
            text.replace(start, end, left + selected + right);
            field.setSelection(Math.min(text.length(), start + left.length() + selected.length() + right.length()));
        }
        field.requestFocus();
    }

    private void insertListMarker(EditText field) {
        Editable text = field.getText();
        int start = Math.min(field.getSelectionStart(), field.getSelectionEnd());
        int end = Math.max(field.getSelectionStart(), field.getSelectionEnd());
        if (start < 0) start = text.length();
        start = Math.min(start, text.length());
        end = Math.min(Math.max(end, start), text.length());
        int lineStart = start;
        while (lineStart > 0 && text.charAt(lineStart - 1) != '\n') lineStart--;
        boolean atLineStart = text.subSequence(lineStart, start).toString().trim().isEmpty();
        String insertion = (atLineStart ? "" : "\n") + "- ";
        text.replace(start, end, insertion);
        field.setSelection(Math.min(text.length(), start + insertion.length()));
        field.requestFocus();
    }

    private TextView button(String label, String description, int color, float size, Runnable action) {
        TextView button = new TextView(activity);
        button.setText(label);
        button.setTextSize(size);
        button.setTextColor(color);
        button.setGravity(Gravity.CENTER);
        button.setSingleLine(true);
        button.setIncludeFontPadding(false);
        button.setPadding(dp(5), 0, dp(5), 0);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setMinHeight(0);
        button.setMinimumHeight(0);
        button.setClickable(true);
        button.setFocusable(false);
        button.setBackground(null);
        if (description != null) button.setContentDescription(description);
        button.setOnClickListener(v -> action.run());
        return button;
    }

    private TextView panelItem(String label, int ink, int accent, Runnable action) {
        TextView item = new TextView(activity);
        item.setText(label);
        item.setTextSize(15);
        item.setTextColor(ink);
        item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        item.setPadding(dp(12), dp(8), dp(12), dp(8));
        item.setMinHeight(dp(42));
        item.setSingleLine(false);
        item.setMaxLines(4);
        item.setBackground(rounded(withAlpha(accent, 26), dp(9)));
        item.setClickable(true);
        item.setFocusable(false);
        item.setOnClickListener(v -> action.run());
        return item;
    }

    private void updateMarkdownSpans(Editable text, int accent) {
        for (MarkdownMarkerSpan span : text.getSpans(0, text.length(), MarkdownMarkerSpan.class)) {
            text.removeSpan(span);
        }
        for (MarkdownStyleSpan span : text.getSpans(0, text.length(), MarkdownStyleSpan.class)) {
            text.removeSpan(span);
        }
        if (text.length() == 0) return;
        String value = text.toString();
        float density = activity.getResources().getDisplayMetrics().density;

        int lineStart = 0;
        while (lineStart < value.length()) {
            int lineEnd = value.indexOf('\n', lineStart);
            if (lineEnd < 0) lineEnd = value.length();
            int marker = lineStart;
            while (marker < lineEnd && (value.charAt(marker) == ' ' || value.charAt(marker) == '\t')) marker++;
            if (marker + 1 < lineEnd
                    && (value.charAt(marker) == '-' || value.charAt(marker) == '*' || value.charAt(marker) == '+')
                    && value.charAt(marker + 1) == ' ') {
                int markerEnd = marker + 2;
                while (markerEnd < lineEnd && (value.charAt(markerEnd) == ' ' || value.charAt(markerEnd) == '\t')) {
                    markerEnd++;
                }
                text.setSpan(new MarkdownMarkerSpan(true, accent, density), marker, markerEnd,
                        Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            lineStart = lineEnd + 1;
        }

        List<int[]> used = new ArrayList<>();
        Matcher bold = BOLD.matcher(value);
        while (bold.find()) {
            int innerStart = bold.start(1);
            int innerEnd = bold.end(1);
            if (value.substring(innerStart, innerEnd).indexOf('\ufffc') >= 0) continue;
            text.setSpan(new MarkdownStyleSpan(Typeface.BOLD), innerStart, innerEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            text.setSpan(new MarkdownMarkerSpan(false, accent, density), bold.start(), innerStart,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            text.setSpan(new MarkdownMarkerSpan(false, accent, density), innerEnd, bold.end(),
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            used.add(new int[]{bold.start(), bold.end()});
        }
        Matcher italic = ITALIC.matcher(value);
        while (italic.find()) {
            int innerStart = italic.start(1);
            int innerEnd = italic.end(1);
            if (value.substring(innerStart, innerEnd).indexOf('\ufffc') >= 0) continue;
            boolean overlaps = false;
            for (int[] range : used) {
                if (italic.start() < range[1] && range[0] < italic.end()) {
                    overlaps = true;
                    break;
                }
            }
            if (overlaps) continue;
            text.setSpan(new MarkdownStyleSpan(Typeface.ITALIC), innerStart, innerEnd, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            text.setSpan(new MarkdownMarkerSpan(false, accent, density), italic.start(), innerStart,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            text.setSpan(new MarkdownMarkerSpan(false, accent, density), innerEnd, italic.end(),
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
    }

    private final class ComposerLayout {
        final EditText field;
        final View panel;
        final View symbols;
        int available;
        boolean expanded;

        ComposerLayout(EditText field, View panel, View symbols) {
            this.field = field;
            this.panel = panel;
            this.symbols = symbols;
        }

        void apply() {
            if (available <= 0) return;
            int line = Math.max(dp(24), field.getLineHeight());
            int desired = line * (expanded ? 12 : 5) + dp(20);
            int fixed = dp(84)
                    + (symbols.getVisibility() == View.VISIBLE ? dp(38) : 0)
                    + (panel.getVisibility() == View.VISIBLE ? dp(136) : 0);
            int max = Math.max(dp(44), Math.min(desired, available - fixed));
            field.setMaxHeight(max);
        }
    }

    private void animateCardLayout(ViewGroup card) {
        if (card == null || !card.isLaidOut() || !ValueAnimator.areAnimatorsEnabled()) return;
        TransitionSet transition = new TransitionSet()
                .setOrdering(TransitionSet.ORDERING_TOGETHER)
                .addTransition(new ChangeBounds())
                .addTransition(new Fade())
                .setDuration(150)
                .setInterpolator(new DecelerateInterpolator());
        TransitionManager.beginDelayedTransition(card, transition);
    }

    private void dismissAnimated(Dialog panel, FrameLayout backdrop, LinearLayout row, Window window, boolean[] exiting) {
        if (dialog != panel || exiting[0]) return;
        if (!ValueAnimator.areAnimatorsEnabled()) {
            panel.dismiss();
            return;
        }
        exiting[0] = true;
        backdrop.animate().cancel();
        row.animate().cancel();
        row.animate().translationY(dp(16)).alpha(0f).setDuration(125)
                .setInterpolator(new DecelerateInterpolator()).start();
        ValueAnimator shade = ValueAnimator.ofInt(0x44, 0);
        shade.setDuration(140);
        shade.addUpdateListener(anim -> {
            if (dialog == panel) backdrop.setBackgroundColor(((Integer) anim.getAnimatedValue() << 24) | 0x050909);
        });
        shade.start();
        WindowInsetsController controller = window.getInsetsController();
        if (controller != null) controller.hide(WindowInsets.Type.ime());
        backdrop.postDelayed(() -> { if (dialog == panel) panel.dismiss(); }, 280);
    }

    private final class QuickPanel {
        final EditText field;
        final ComposerLayout layout;
        final ViewGroup card;
        final LinearLayout wrap;
        final TextView title;
        final ScrollView scroll;
        final LinearLayout list;
        final int ink;
        final int accent;
        String openName;

        QuickPanel(EditText field, ComposerLayout layout, ViewGroup card, LinearLayout wrap, TextView title,
                   ScrollView scroll, LinearLayout list, int ink, int accent) {
            this.field = field;
            this.layout = layout;
            this.card = card;
            this.wrap = wrap;
            this.title = title;
            this.scroll = scroll;
            this.list = list;
            this.ink = ink;
            this.accent = accent;
        }

        void toggle(String name, String heading, List<String> items) {
            if (name.equals(openName)) {
                hide();
                return;
            }
            animateCardLayout(card);
            openName = name;
            title.setText(heading);
            list.removeAllViews();
            if (items.isEmpty()) {
                TextView hint = new TextView(activity);
                hint.setText("人物".equals(name) ? "暂无可插入的人物"
                        : "灵感".equals(name) ? "暂无行动候选（生成后重新打开）" : "暂无常用语");
                hint.setTextSize(14);
                hint.setTextColor(withAlpha(ink, 0x99));
                hint.setPadding(dp(12), dp(12), dp(12), dp(12));
                list.addView(hint, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
            } else {
                for (final String item : items) {
                    TextView row = panelItem(item, ink, accent, () -> {
                        insertQuickText(field, item, true);
                        hide();
                    });
                    LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT);
                    params.setMargins(0, 0, 0, dp(5));
                    list.addView(row, params);
                }
            }
            int rows = Math.max(1, Math.min(4, items.size()));
            ViewGroup.LayoutParams params = scroll.getLayoutParams();
            params.height = Math.min(dp(110), rows * dp(44) + dp(4));
            scroll.setLayoutParams(params);
            wrap.setVisibility(View.VISIBLE);
            layout.apply();
        }

        void hide() {
            if (wrap.getVisibility() == View.GONE) return;
            animateCardLayout(card);
            wrap.setVisibility(View.GONE);
            openName = null;
            layout.apply();
        }
    }

    private static final class ChipSnapshot {
        final int at;
        final int index;
        final String label;
        final int color;

        ChipSnapshot(int at, int index, String label, int color) {
            this.at = at;
            this.index = index;
            this.label = label;
            this.color = color;
        }
    }

    private static final class UndoSnapshot {
        final String text;
        final List<ChipSnapshot> chips;
        final int caret;

        UndoSnapshot(String text, List<ChipSnapshot> chips, int caret) {
            this.text = text;
            this.chips = chips;
            this.caret = caret;
        }
    }

    private final class UndoHistory {
        final EditText field;
        final List<UndoSnapshot> undo = new ArrayList<>();
        final List<UndoSnapshot> redo = new ArrayList<>();
        UndoSnapshot last;
        boolean applying;

        UndoHistory(EditText field) {
            this.field = field;
            this.last = snapshot();
        }

        UndoSnapshot snapshot() {
            Editable text = field.getText();
            List<ChipSnapshot> chips = new ArrayList<>();
            for (Chip chip : text.getSpans(0, text.length(), Chip.class)) {
                int at = text.getSpanStart(chip);
                if (at >= 0 && at < text.length() && text.charAt(at) == '\ufffc') {
                    chips.add(new ChipSnapshot(at, chip.index, chip.label, chip.color));
                }
            }
            chips.sort(Comparator.comparingInt((ChipSnapshot item) -> item.at));
            return new UndoSnapshot(text.toString(), chips, field.getSelectionEnd());
        }

        void record() {
            UndoSnapshot now = snapshot();
            if (now.text.equals(last.text)) return;
            undo.add(last);
            if (undo.size() > 60) undo.remove(0);
            redo.clear();
            last = now;
        }

        void undo() {
            if (undo.isEmpty()) return;
            redo.add(snapshot());
            restore(undo.remove(undo.size() - 1));
        }

        void redo() {
            if (redo.isEmpty()) return;
            undo.add(snapshot());
            if (undo.size() > 60) undo.remove(0);
            restore(redo.remove(redo.size() - 1));
        }

        void restore(UndoSnapshot snapshot) {
            applying = true;
            SpannableString text = new SpannableString(snapshot.text);
            for (ChipSnapshot chip : snapshot.chips) {
                if (chip.at >= 0 && chip.at < text.length() && text.charAt(chip.at) == '\ufffc') {
                    text.setSpan(new Chip(chip.index, chip.label, chip.color), chip.at, chip.at + 1,
                            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                }
            }
            field.setText(text);
            field.setSelection(Math.max(0, Math.min(snapshot.caret, text.length())));
            applying = false;
            last = snapshot;
            field.requestFocus();
        }
    }

    private static final class MarkdownMarkerSpan extends ReplacementSpan {
        final boolean bullet;
        final Paint dot;
        final float density;

        MarkdownMarkerSpan(boolean bullet, int color, float density) {
            this.bullet = bullet;
            this.density = density;
            this.dot = new Paint(Paint.ANTI_ALIAS_FLAG);
            this.dot.setColor(color);
            this.dot.setStyle(Paint.Style.FILL);
        }

        @Override public int getSize(Paint paint, CharSequence text, int start, int end, Paint.FontMetricsInt fm) {
            return bullet ? Math.round(16f * density) : 0;
        }

        @Override public void draw(Canvas canvas, CharSequence text, int start, int end, float x,
                                   int top, int y, int bottom, Paint paint) {
            if (!bullet) return;
            float cy = y + (paint.ascent() + paint.descent()) / 2f;
            canvas.drawCircle(x + 7f * density, cy, 2.6f * density, dot);
        }
    }

    private static final class MarkdownStyleSpan extends StyleSpan {
        MarkdownStyleSpan(int style) {
            super(style);
        }
    }

    private void open(int request, JSONObject event) throws JSONException {
        boolean dark = event.optBoolean("dark");
        int surface = dark ? 0xff182523 : 0xfffffdf9;
        int ink = dark ? 0xfff4f7f7 : 0xff29241f;
        int dim = withAlpha(ink, 0x99);
        int accent = event.optInt("accent", dark ? 0xff56e1cb : 0xffa9583b) | 0xff000000;
        boolean hasAttachments = event.optBoolean("attachments");
        final List<String> characters = strings(event.optJSONArray("characters"), 20);
        final List<String> suggestions = strings(event.optJSONArray("suggestions"), 12);
        List<String> loadedPhrases = strings(event.optJSONArray("phrases"), 12);
        final List<String> phrases = loadedPhrases.isEmpty()
                ? new ArrayList<>(Arrays.asList(DEFAULT_PHRASES)) : loadedPhrases;
        Dialog panel = new Dialog(activity, android.R.style.Theme_Translucent_NoTitleBar);
        Window window = panel.getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setDecorFitsSystemWindows(false);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        WindowManager.LayoutParams params = window.getAttributes();
        params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        window.setAttributes(params);
        window.setStatusBarContrastEnforced(false);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        window.setNavigationBarContrastEnforced(false);
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        final boolean[] sent = {false};
        final boolean[] exiting = {false};
        boolean animateOpen = ValueAnimator.areAnimatorsEnabled();
        FrameLayout backdrop = new FrameLayout(activity);
        backdrop.setBackgroundColor(animateOpen ? 0x00050909 : 0x44050909);
        LinearLayout row = new LinearLayout(activity);
        row.setGravity(Gravity.BOTTOM);
        row.setClickable(true);
        row.setClipChildren(false);
        row.setClipToPadding(false);
        row.setPadding(dp(8), dp(4), dp(8), dp(4));
        if (animateOpen) {
            row.setTranslationY(dp(20));
            row.setAlpha(0f);
        }
        backdrop.setOnClickListener(v -> dismissAnimated(panel, backdrop, row, window, exiting));
        backdrop.addView(row, new FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM));

        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setClickable(true);
        card.setClipChildren(false);
        card.setPadding(dp(10), dp(4), dp(10), dp(8));
        GradientDrawable bg = rounded(surface, dp(21));
        bg.setStroke(dp(1), withAlpha(accent, 77));
        card.setBackground(bg);
        card.setElevation(dp(6));
        row.addView(card, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        EditText field = new EditText(activity);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        field.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_ENTER_ACTION);
        field.setTextColor(ink);
        field.setHintTextColor((ink & 0xffffff) | 0x99000000);
        field.setHint(event.optString("hint", "下一步行动"));
        field.setTextSize(17);
        field.setLineSpacing(dp(3), 1f);
        field.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        field.setBackground(null);
        field.setMinHeight(dp(44));
        field.setMaxHeight(dp(130));
        field.setPadding(0, dp(6), 0, dp(6));
        field.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        field.setVerticalScrollBarEnabled(true);
        field.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        SpannableString draft = new SpannableString(event.getString("text"));
        JSONArray labels = event.optJSONArray("labels");
        int index = 0;
        for (int at = 0; at < draft.length(); at++) {
            if (draft.charAt(at) != '\ufffc') continue;
            String label = labels != null && index < labels.length() ? labels.optString(index, "引用") : "引用";
            draft.setSpan(new Chip(index, label, accent), at, at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            index++;
        }
        field.setText(draft);
        field.setSelection(Math.max(0, Math.min(draft.length(), event.optInt("caret", draft.length()))));
        updateMarkdownSpans(field.getText(), accent);

        LinearLayout panelWrap = new LinearLayout(activity);
        panelWrap.setOrientation(LinearLayout.VERTICAL);
        panelWrap.setVisibility(View.GONE);
        LinearLayout panelHeader = new LinearLayout(activity);
        panelHeader.setOrientation(LinearLayout.HORIZONTAL);
        panelHeader.setGravity(Gravity.CENTER_VERTICAL);
        TextView panelTitle = new TextView(activity);
        panelTitle.setTextSize(14);
        panelTitle.setTextColor(accent);
        panelTitle.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        panelHeader.addView(panelTitle, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f));
        TextView panelClose = new TextView(activity);
        panelClose.setText("×");
        panelClose.setTextSize(18);
        panelClose.setTextColor(dim);
        panelClose.setGravity(Gravity.CENTER);
        panelClose.setPadding(dp(8), dp(2), dp(8), dp(2));
        panelClose.setContentDescription("关闭");
        panelClose.setClickable(true);
        panelClose.setFocusable(false);
        panelHeader.addView(panelClose, new LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT));
        panelWrap.addView(panelHeader, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        ScrollView panelScroll = new ScrollView(activity);
        LinearLayout panelList = new LinearLayout(activity);
        panelList.setOrientation(LinearLayout.VERTICAL);
        panelScroll.addView(panelList, new FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        panelWrap.addView(panelScroll, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        LinearLayout symbols = new LinearLayout(activity);
        symbols.setOrientation(LinearLayout.HORIZONTAL);
        symbols.setGravity(Gravity.CENTER_VERTICAL);
        symbols.setPadding(0, dp(2), 0, dp(2));

        LinearLayout tools = new LinearLayout(activity);
        tools.setOrientation(LinearLayout.HORIZONTAL);
        tools.setGravity(Gravity.CENTER_VERTICAL);
        tools.setPadding(0, dp(2), 0, 0);

        ComposerLayout layout = new ComposerLayout(field, panelWrap, symbols);
        QuickPanel quickPanel = new QuickPanel(field, layout, card, panelWrap, panelTitle, panelScroll, panelList, ink, accent);
        panelClose.setOnClickListener(v -> quickPanel.hide());

        card.addView(panelWrap, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(symbols, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(field, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(tools, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        UndoHistory history = new UndoHistory(field);
        final float[] arrowLaunch = {0f};
        final View send = new View(activity) {
            final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas canvas) {
                float cx = getWidth() / 2f, cy = getHeight() / 2f;
                float launch = arrowLaunch[0];
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(accent);
                paint.setAlpha(255);
                canvas.drawCircle(cx, cy, dp(20), paint);
                int arrowColor = Color.luminance(accent) > .4f ? 0xff10312c : Color.WHITE;
                if (launch > 0f) {
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(dp(2));
                    paint.setColor(arrowColor);
                    paint.setAlpha(Math.round(140 * (1f - launch)));
                    canvas.drawCircle(cx, cy, dp(8) + dp(12) * launch, paint);
                    paint.setStyle(Paint.Style.FILL);
                }
                paint.setColor(arrowColor);
                paint.setAlpha(Math.round(255 * (1f - launch)));
                cy -= dp(24) * launch;
                paint.setStrokeWidth(dp(2));
                paint.setStrokeCap(Paint.Cap.ROUND);
                canvas.drawLine(cx, cy + dp(9), cx, cy - dp(9), paint);
                canvas.drawLine(cx - dp(8), cy - dp(1), cx, cy - dp(9), paint);
                canvas.drawLine(cx + dp(8), cy - dp(1), cx, cy - dp(9), paint);
            }
        };
        send.setContentDescription(event.optString("sendLabel", "发送"));
        send.setClickable(true);
        send.setFocusable(false);

        TextView quote = button("「」", "对话引号", ink, 17, () -> insertPair(field, "「", "」"));
        TextView action = button("* *", "动作描写", ink, 17, () -> insertPair(field, "*", "*"));
        TextView bracket = button("（ ）", "括号", ink, 17, () -> insertPair(field, "（", "）"));
        TextView ellipsis = button("…", "省略号", ink, 17, () -> insertQuickText(field, "……", false));
        TextView list = button("-", "列表项", ink, 17, () -> insertListMarker(field));
        TextView person = button("@", "插入人物", ink, 17, () -> quickPanel.toggle("人物", "插入人物", characters));
        TextView expand = button("⤢", "展开编辑", ink, 17, () -> {});
        expand.setOnClickListener(v -> {
            animateCardLayout(card);
            layout.expanded = !layout.expanded;
            layout.apply();
            expand.setTextColor(layout.expanded ? accent : ink);
        });
        for (TextView button : new TextView[]{quote, action, bracket, ellipsis, list, person, expand}) {
            symbols.addView(button, new LinearLayout.LayoutParams(0, dp(38), 1f));
        }

        TextView swap = button("{}", "快捷符号", dim, 14, () -> {});
        swap.setOnClickListener(v -> {
            animateCardLayout(card);
            symbols.setVisibility(symbols.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
            swap.setTextColor(symbols.getVisibility() == View.VISIBLE ? dim : accent);
            layout.apply();
        });
        TextView inspiration = button("灵感", "灵感", dim, 14,
                () -> quickPanel.toggle("灵感", "接着写", suggestions));
        TextView phraseButton = button("常用语", "常用语", dim, 14,
                () -> quickPanel.toggle("常用语", "常用语", phrases));
        TextView undo = button("↶", "撤销（长按重做）", dim, 17, history::undo);
        undo.setLongClickable(true);
        undo.setOnLongClickListener(v -> {
            history.redo();
            return true;
        });
        tools.addView(swap, new LinearLayout.LayoutParams(WRAP_CONTENT, dp(36)));
        tools.addView(inspiration, new LinearLayout.LayoutParams(WRAP_CONTENT, dp(36)));
        tools.addView(phraseButton, new LinearLayout.LayoutParams(WRAP_CONTENT, dp(36)));
        tools.addView(undo, new LinearLayout.LayoutParams(WRAP_CONTENT, dp(36)));
        View spacer = new View(activity);
        tools.addView(spacer, new LinearLayout.LayoutParams(0, dp(1), 1f));
        tools.addView(send, new LinearLayout.LayoutParams(dp(42), dp(42)));

        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable text) {
                boolean composing = BaseInputConnection.getComposingSpanStart(text) >= 0;
                if (!composing) {
                    updateMarkdownSpans(text, accent);
                    if (!history.applying) history.record();
                }
                boolean enabled = hasAttachments || TextUtils.getTrimmedLength(text) > 0;
                send.setEnabled(enabled);
                send.setAlpha(enabled ? 1f : .4f);
            }
        });
        boolean enabled = hasAttachments || TextUtils.getTrimmedLength(field.getText()) > 0;
        send.setEnabled(enabled);
        send.setAlpha(enabled ? 1f : .4f);
        // Keep old frontends compatible. Only the new page explicitly opts in.
        final boolean animateSend = event.optBoolean("sendMotion", false) && ValueAnimator.areAnimatorsEnabled();
        send.setOnClickListener(v -> {
            if (exiting[0] || sent[0] || dialog != panel) return;
            send.setSelected(true);
            if (!animateSend) {
                panel.dismiss();
                return;
            }
            try {
                JSONObject origin = sendOrigin(field);
                // Admission and the existing revision/caret checks on the page
                // happen immediately; dismissal is no longer the submission gate.
                sent[0] = true;
                exiting[0] = true;
                postComposerResult(request, field, true, origin);
            } catch (JSONException invalid) {
                sent[0] = false;
                exiting[0] = false;
                panel.dismiss();
                return;
            }
            field.setAlpha(0f);
            send.setClickable(false);
            send.animate().scaleX(.84f).scaleY(.84f).setDuration(90).start();
            ValueAnimator launch = ValueAnimator.ofFloat(0f, 1f);
            launch.setDuration(120);
            launch.setInterpolator(new DecelerateInterpolator());
            launch.addUpdateListener(anim -> {
                if (dialog != panel) return;
                arrowLaunch[0] = (Float) anim.getAnimatedValue();
                send.invalidate();
            });
            launch.start();
            // The page starts its draft flight on admission; clear the native
            // card fast enough that the flight is not hidden behind it.
            row.animate().translationY(dp(22)).alpha(0f).setDuration(135).start();
            ValueAnimator shade = ValueAnimator.ofInt(0x44, 0);
            shade.setDuration(160);
            shade.addUpdateListener(anim -> {
                if (dialog == panel) backdrop.setBackgroundColor(((Integer) anim.getAnimatedValue() << 24) | 0x050909);
            });
            shade.start();
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) controller.hide(WindowInsets.Type.ime());
            // Some OEM keyboards deliver no animation callbacks. Do not leave
            // a transparent intercepting dialog over the conversation.
            backdrop.postDelayed(() -> { if (dialog == panel) panel.dismiss(); }, 360);
        });
        backdrop.setWindowInsetsAnimationCallback(new WindowInsetsAnimation.Callback(
                WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            @Override public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> running) {
                if (dialog == panel) {
                    Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                            | WindowInsets.Type.ime());
                    backdrop.setPadding(safe.left + dp(9), safe.top + dp(6), safe.right + dp(9), safe.bottom + dp(8));
                }
                return insets;
            }
            @Override public void onEnd(WindowInsetsAnimation animation) {
                if (exiting[0] && dialog == panel && (animation.getTypeMask() & WindowInsets.Type.ime()) != 0)
                    panel.dismiss();
            }
        });

        backdrop.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            boolean seenKeyboard;
            @Override public WindowInsets onApplyWindowInsets(View view, WindowInsets insets) {
                boolean visible = insets.isVisible(WindowInsets.Type.ime());
                if (seenKeyboard && !visible) {
                    // The final insets are reported before the animation frames.
                    // A sending dialog follows onProgress and closes onEnd.
                    if (!exiting[0]) panel.dismiss();
                    return insets;
                }
                seenKeyboard |= visible;
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
                int free = activity.getWindowManager().getCurrentWindowMetrics().getBounds().height()
                        - safe.top - safe.bottom - dp(32);
                layout.available = Math.max(0, free);
                layout.apply();
                view.setPadding(safe.left + dp(9), safe.top + dp(6), safe.right + dp(9), safe.bottom + dp(8));
                return insets;
            }
        });
        panel.setContentView(backdrop);
        window.setLayout(MATCH_PARENT, MATCH_PARENT);
        panel.setOnDismissListener(d -> {
            if (dialog != panel) return;
            dialog = null;
            activity.getWindow().getDecorView().requestApplyInsets();
            if (!sent[0]) {
                try { postComposerResult(request, field, send.isSelected(), null); }
                catch (JSONException invalid) { disconnect(); }
            }
        });
        dialog = panel;
        suppressIme = true;
        field.requestFocus();
        window.setWindowAnimations(0);
        panel.show();
        if (animateOpen) {
            row.animate().translationY(0f).alpha(1f).setDuration(170)
                    .setInterpolator(new DecelerateInterpolator()).start();
            ValueAnimator enterShade = ValueAnimator.ofInt(0, 0x44);
            enterShade.setDuration(170);
            enterShade.addUpdateListener(anim -> {
                if (dialog == panel && !exiting[0]) {
                    backdrop.setBackgroundColor(((Integer) anim.getAnimatedValue() << 24) | 0x050909);
                }
            });
            enterShade.start();
        }
        WindowInsetsController controller = window.getInsetsController();
        if (controller != null) {
            int icons = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(dark ? 0 : icons, icons);
            controller.show(WindowInsets.Type.ime());
        }
    }

    // A reference occupies one editable UTF-16 position. Keep the original identity on the web side.
    private final class Chip extends ReplacementSpan {
        final int index, color;
        final String label;

        Chip(int index, String label, int color) {
            this.index = index;
            this.label = label;
            this.color = color;
        }

        private String caption(Paint paint) {
            return TextUtils.ellipsize(label, new android.text.TextPaint(paint),
                    dp(150), TextUtils.TruncateAt.END).toString();
        }

        @Override public int getSize(Paint paint, CharSequence text, int start, int end, Paint.FontMetricsInt fm) {
            return Math.round(paint.measureText(caption(paint))) + dp(12);
        }

        @Override public void draw(Canvas canvas, CharSequence text, int start, int end,
                float x, int top, int y, int bottom, Paint paint) {
            int old = paint.getColor();
            paint.setColor((color & 0xffffff) | 0x30000000);
            canvas.drawRoundRect(x, top, x + getSize(paint, text, start, end, null), bottom, dp(6), dp(6), paint);
            paint.setColor(old);
            canvas.drawText(caption(paint), x + dp(6), y, paint);
        }
    }
}
