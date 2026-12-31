package io.github.flizzywine.dshtavern.bionic;

import android.animation.ArgbEvaluator;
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
import android.graphics.drawable.InsetDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.Layout;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.style.ReplacementSpan;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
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
import android.widget.HorizontalScrollView;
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
import java.util.function.Consumer;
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
    private ActiveBodyEdit bodyEditSession;
    private WebView page;
    private SendBubble sendBubble;
    private boolean suppressIme;

    private static final class ActiveBodyEdit {
        final int request;
        final Runnable onSaved;
        final Consumer<String> onError;

        ActiveBodyEdit(int request, Runnable onSaved, Consumer<String> onError) {
            this.request = request;
            this.onSaved = onSaved;
            this.onError = onError;
        }
    }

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
    private JSONObject sendOrigin(EditText field, View card, GradientDrawable background) throws JSONException {
        if (page == null || page.getWidth() <= 0 || field.getWidth() <= 0 || field.getHeight() <= 0) return null;
        int[] from = new int[2], to = new int[2];
        field.getLocationOnScreen(from);
        page.getLocationOnScreen(to);
        JSONObject origin = new JSONObject().put("left", from[0] - to[0]).put("top", from[1] - to[1])
                .put("width", field.getWidth()).put("height", field.getHeight())
                .put("viewportWidth", page.getWidth());
        // The dialog has its own palette and includes the toolbars. Hand off
        // the whole surface, not just the transparent EditText inside it.
        card.getLocationOnScreen(from);
        float[] radii = background.getCornerRadii();
        float radius = radii != null && radii.length > 0 ? radii[0] : background.getCornerRadius();
        return origin.put("surface", background.getColor().getDefaultColor() & 0xffffff)
                .put("card", new JSONObject().put("left", from[0] - to[0]).put("top", from[1] - to[1])
                        .put("width", card.getWidth()).put("height", card.getHeight())
                        .put("radius", radius));
    }

    // Carry only the visible run offsets and baselines. The result already
    // contains the UTF-16 text. Keep TextView's gravity and scroll in the same
    // physical coordinate system as sendOrigin, including partial edge lines.
    private void addSendLayout(JSONObject origin, EditText field) throws JSONException {
        Layout layout = field.getLayout();
        if (layout == null || layout.getLineCount() == 0) return;
        int left = field.getCompoundPaddingLeft() - field.getScrollX();
        int top = field.getBaseline() - layout.getLineBaseline(0) - field.getScrollY();
        int clipTop = field.getExtendedPaddingTop();
        int clipBottom = field.getHeight() - field.getExtendedPaddingBottom();
        JSONArray lines = new JSONArray();
        int first = layout.getLineForVertical(clipTop - top);
        for (int i = first; i < layout.getLineCount() && layout.getLineTop(i) + top < clipBottom; i++) {
            int start = layout.getLineStart(i), end = layout.getLineVisibleEnd(i);
            if (end <= start) continue;
            lines.put(new JSONObject().put("start", start).put("end", end)
                    .put("left", left + layout.getLineLeft(i))
                    .put("width", layout.getLineRight(i) - layout.getLineLeft(i))
                    .put("baseline", top + layout.getLineBaseline(i)));
        }
        if (lines.length() > 0) origin.put("layout", new JSONObject()
                .put("fontSize", field.getTextSize()).put("color", field.getCurrentTextColor() & 0xffffff)
                .put("clipTop", clipTop).put("clipBottom", clipBottom).put("lines", lines));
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
            post(new JSONObject().put("type", "attached").put("bodyEdit", true));
        } else if (attached && "open".equals(type)) {
            int request = event.getInt("request");
            if (sendBubble != null) sendBubble.remove();
            if (dialog != null || !activity.hasWindowFocus() || activity.isFinishing()) {
                post(new JSONObject().put("type", "cancel").put("request", request));
                return;
            }
            if ("body-edit".equals(event.optString("mode"))) {
                openBodyEdit(request, event);
            } else {
                open(request, event);
            }
        } else if (sendBubble != null && sendBubble.request == event.optInt("request", -1)
                && "sendTarget".equals(type)) {
            sendBubble.target(event);
        } else if (sendBubble != null && sendBubble.request == event.optInt("request", -1)
                && "sendRelease".equals(type)) {
            sendBubble.release();
        } else if ("editSaved".equals(type)) {
            int request = event.optInt("request", -1);
            if (bodyEditSession != null && bodyEditSession.request == request) {
                bodyEditSession.onSaved.run();
            }
        } else if ("editError".equals(type)) {
            int request = event.optInt("request", -1);
            if (bodyEditSession != null && bodyEditSession.request == request) {
                bodyEditSession.onError.accept(event.optString("message", "保存失败"));
            }
        } else if ("close".equals(type)) {
            dismiss();
        }
    }

    void dismiss() {
        if (dialog != null) dialog.dismiss();
    }

    @Override void reset() {
        if (sendBubble != null) sendBubble.remove();
        bodyEditSession = null;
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

    private float dpf(float value) {
        return value * activity.getResources().getDisplayMetrics().density;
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

    /**
     * Native press feedback for flat toolbar buttons: an immediate pressed tint
     * (no platform tap delay, since we set pressed state on ACTION_DOWN before
     * View.onTouchEvent), 120ms release fade and optional scale. Returning false
     * from the touch listener keeps OnClickListener / OnLongClickListener (undo /
     * long-press redo) intact; slide-out, ACTION_CANCEL and parent scroll
     * interception all clear the pressed state right away.
     */
    private void attachPressFeedback(View view, int pressedFill, int idleFill, float pressedScale) {
        attachPressFeedback(view, pressedFill, idleFill, 9, pressedScale);
    }

    private void attachPressFeedback(View view, int pressedFill, int idleFill, int radiusDp, float pressedScale) {
        attachPressFeedback(view, pressedFill, idleFill, radiusDp, 0, 0, pressedScale);
    }

    private void attachPressFeedback(View view, int pressedFill, int idleFill, int radiusDp,
                                     int insetHDp, int insetVDp, float pressedScale) {
        GradientDrawable background = rounded(idleFill, dp(radiusDp));
        view.setBackground(insetHDp > 0 || insetVDp > 0
                ? new InsetDrawable(background, dp(insetHDp), dp(insetVDp), dp(insetHDp), dp(insetVDp))
                : background);
        final int pressedColor = pressedFill;
        final int idleColor = idleFill;
        final ArgbEvaluator colors = new ArgbEvaluator();
        final float slop = ViewConfiguration.get(view.getContext()).getScaledTouchSlop() * 1.5f;
        view.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (!v.isEnabled()) return false;
                    if (v.getTag() instanceof ValueAnimator) ((ValueAnimator) v.getTag()).cancel();
                    background.setColor(pressedColor);
                    v.setPressed(true);
                    if (pressedScale != 1f) {
                        v.animate().scaleX(pressedScale).scaleY(pressedScale).setDuration(80).start();
                    }
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (v.isPressed() && (event.getX() < -slop || event.getY() < -slop
                            || event.getX() > v.getWidth() + slop || event.getY() > v.getHeight() + slop)) {
                        releasePress(v, background, pressedColor, idleColor, colors, pressedScale, true);
                    }
                    break;
                case MotionEvent.ACTION_UP:
                    // Do NOT call setPressed(false) here: our OnTouchListener runs before
                    // View.onTouchEvent, which checks PFLAG_PRESSED on UP to decide whether
                    // to fire OnClickListener (and resets pressed itself).
                    releasePress(v, background, pressedColor, idleColor, colors, pressedScale, false);
                    break;
                case MotionEvent.ACTION_CANCEL:
                    releasePress(v, background, pressedColor, idleColor, colors, pressedScale, true);
                    break;
                default:
                    break;
            }
            return false;
        });
    }

    private void releasePress(View view, GradientDrawable background, int pressedFill, int idleFill,
                              ArgbEvaluator colors, float pressedScale, boolean clearPressed) {
        if (clearPressed) view.setPressed(false);
        if (pressedScale != 1f) {
            view.animate().scaleX(1f).scaleY(1f).setDuration(120).start();
        }
        // Fade the tint back over the shared 120ms motion slot.
        ValueAnimator fade = ValueAnimator.ofFloat(0f, 1f);
        fade.setDuration(120);
        fade.addUpdateListener(anim -> {
            float f = (float) anim.getAnimatedValue();
            background.setColor((int) colors.evaluate(f, pressedFill, idleFill));
        });
        view.setTag(fade);
        fade.start();
    }

    private TextView symbolKey(String label, String description, int ink, boolean dark, Runnable action) {
        int idleFill = dark ? 0xff262932 : 0xfff3f4f6;
        int pressedFill = dark ? 0xff343844 : 0xffe5e7eb;
        TextView key = new TextView(activity);
        key.setText(label);
        key.setTextSize(13f);
        key.setTextColor(withAlpha(ink, 0xde));
        key.setGravity(Gravity.CENTER);
        key.setSingleLine(true);
        key.setIncludeFontPadding(false);
        key.setPadding(dp(2), 0, dp(2), 0);
        key.setMinWidth(0);
        key.setMinimumWidth(0);
        key.setMinHeight(0);
        key.setMinimumHeight(0);
        key.setClickable(true);
        key.setFocusable(false);
        attachPressFeedback(key, pressedFill, idleFill, 8, 0, 8, 0.96f);
        key.setPadding(dp(2), dp(8), dp(2), dp(8));
        if (description != null) key.setContentDescription(description);
        key.setOnClickListener(v -> action.run());
        return key;
    }

    private void addSymbolKeys(LinearLayout symbols, TextView[] keys) {
        for (int i = 0; i < keys.length; i++) {
            // 48dp touch height with 32dp painted pill via vertical background inset.
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(48), 1f);
            if (i > 0) lp.setMarginStart(dp(6));
            symbols.addView(keys[i], lp);
        }
    }

    private final class VectorIconView extends View {
        final String kind;
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        int iconColor;

        VectorIconView(String kind, int color) {
            super(activity);
            this.kind = kind;
            this.iconColor = color;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            paint.setStrokeWidth(Math.max(2f, dpf(1.55f)));
        }

        void setIconColor(int color) {
            if (iconColor == color) return;
            iconColor = color;
            invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            paint.setColor(iconColor);
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float r = dpf(6f);
            if ("expand".equals(kind)) {
                canvas.drawLine(cx - r, cy + r, cx + r, cy - r, paint);
                canvas.drawLine(cx + r * 0.25f, cy - r, cx + r, cy - r, paint);
                canvas.drawLine(cx + r, cy - r, cx + r, cy - r * 0.25f, paint);
                canvas.drawLine(cx - r, cy + r * 0.25f, cx - r, cy + r, paint);
                canvas.drawLine(cx - r, cy + r, cx - r * 0.25f, cy + r, paint);
            } else if ("undo".equals(kind)) {
                android.graphics.Path path = new android.graphics.Path();
                path.moveTo(cx - dpf(5f), cy - dpf(1f));
                path.lineTo(cx + dpf(1.5f), cy - dpf(1f));
                path.quadTo(cx + dpf(6f), cy - dpf(1f), cx + dpf(6f), cy + dpf(3f));
                path.quadTo(cx + dpf(6f), cy + dpf(6f), cx + dpf(1f), cy + dpf(6f));
                path.lineTo(cx - dpf(2f), cy + dpf(6f));
                canvas.drawPath(path, paint);
                canvas.drawLine(cx - dpf(2f), cy - dpf(4f), cx - dpf(5.5f), cy - dpf(1f), paint);
                canvas.drawLine(cx - dpf(2f), cy + dpf(2f), cx - dpf(5.5f), cy - dpf(1f), paint);
            } else if ("symbols".equals(kind)) {
                canvas.drawLine(cx - dpf(5f), cy - dpf(2.2f), cx + dpf(5f), cy - dpf(2.2f), paint);
                canvas.drawLine(cx - dpf(5f), cy + dpf(2.2f), cx + dpf(5f), cy + dpf(2.2f), paint);
                canvas.drawLine(cx - dpf(2f), cy - dpf(5.5f), cx - dpf(3f), cy + dpf(5.5f), paint);
                canvas.drawLine(cx + dpf(3f), cy - dpf(5.5f), cx + dpf(2f), cy + dpf(5.5f), paint);
            }
        }
    }

    private VectorIconView vectorIconButton(String kind, String description, int color,
                                            int pressedBg, int idleBg, int insetDp, Runnable action) {
        VectorIconView v = new VectorIconView(kind, color);
        v.setContentDescription(description);
        v.setClickable(true);
        v.setFocusable(false);
        attachPressFeedback(v, pressedBg, idleBg, 10, insetDp, insetDp, 0.94f);
        v.setOnClickListener(view -> action.run());
        return v;
    }

    private TextView toolPill(String label, String description, int ink, boolean dark, Runnable action) {
        int idleFill = dark ? 0xff262932 : 0xfff3f4f6;
        int pressedFill = dark ? 0xff343844 : 0xffe5e7eb;
        TextView btn = new TextView(activity);
        btn.setText(label);
        btn.setTextSize(13f);
        btn.setTextColor(withAlpha(ink, 0xcc));
        btn.setGravity(Gravity.CENTER);
        btn.setSingleLine(true);
        btn.setIncludeFontPadding(false);
        btn.setClickable(true);
        btn.setFocusable(false);
        attachPressFeedback(btn, pressedFill, idleFill, 16, 0, 7, 0.96f);
        btn.setPadding(dp(12), dp(7), dp(12), dp(7));
        if (description != null) btn.setContentDescription(description);
        btn.setOnClickListener(v -> action.run());
        return btn;
    }

    private TextView button(String label, String description, int color, float size, Runnable action) {
        TextView button = new TextView(activity);
        button.setText(label);
        button.setTextSize(size);
        button.setTextColor(color);
        button.setGravity(Gravity.CENTER);
        button.setSingleLine(true);
        button.setIncludeFontPadding(false);
        button.setPadding(dp(6), 0, dp(6), 0);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setMinHeight(0);
        button.setMinimumHeight(0);
        button.setClickable(true);
        button.setFocusable(false);
        attachPressFeedback(button, withAlpha(color, 32), Color.TRANSPARENT, 0.97f);
        if (description != null) button.setContentDescription(description);
        button.setOnClickListener(v -> action.run());
        return button;
    }

    /** Tool-row buttons get a 48dp touch target while keeping horizontal spacing compact. */
    private void addToolButton(LinearLayout tools, TextView view) {
        view.setMinWidth(dp(48));
        view.setMinimumWidth(dp(48));
        view.setPadding(dp(8), 0, dp(8), 0);
        tools.addView(view, new LinearLayout.LayoutParams(WRAP_CONTENT, dp(48)));
    }

    private TextView panelItem(String label, int ink, int accent, Runnable action) {
        TextView item = new TextView(activity);
        item.setText(label);
        item.setTextSize(14);
        item.setTextColor(ink);
        item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        item.setPadding(dp(12), dp(8), dp(12), dp(8));
        item.setMinHeight(dp(40));
        item.setSingleLine(false);
        item.setMaxLines(4);
        attachPressFeedback(item, withAlpha(ink, 28), withAlpha(ink, 12), 10, 0.98f);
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
        boolean bodyEdit;
        View[] extraFixed;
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
            if (bodyEdit) {
                int extra = 0;
                if (extraFixed != null) {
                    for (View view : extraFixed) {
                        if (view != null && view.getVisibility() == View.VISIBLE) {
                            int measured = view.getHeight();
                            extra += measured > 0 ? measured : dp(38);
                        }
                    }
                }
                int fixed = dp(88)
                        + extra
                        + (symbols.getVisibility() == View.VISIBLE ? dp(52) : 0)
                        + (panel.getVisibility() == View.VISIBLE ? dp(136) : 0);
                int desired = expanded ? available : line * 8 + dp(20);
                int max = Math.max(dp(48), Math.min(desired, available - fixed));
                field.setMaxHeight(max);
                return;
            }
            int desired = line * (expanded ? 12 : 5) + dp(20);
            int fixed = dp(96)
                    + (symbols.getVisibility() == View.VISIBLE ? dp(52) : 0)
                    + (panel.getVisibility() == View.VISIBLE ? dp(136) : 0);
            int max = Math.max(dp(44), Math.min(desired, available - fixed));
            field.setMaxHeight(max);
        }
    }

    private final class QuickPanel {
        final EditText field;
        final ComposerLayout layout;
        final LinearLayout wrap;
        final TextView title;
        final ScrollView scroll;
        final LinearLayout list;
        final int ink;
        final int accent;
        String openName;

        QuickPanel(EditText field, ComposerLayout layout, LinearLayout wrap, TextView title,
                   ScrollView scroll, LinearLayout list, int ink, int accent) {
            this.field = field;
            this.layout = layout;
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

    private static final class PartUndoState {
        final List<UndoSnapshot> undo = new ArrayList<>();
        final List<UndoSnapshot> redo = new ArrayList<>();
        UndoSnapshot last;
    }

    private void saveUndoState(UndoHistory history, PartUndoState target) {
        target.undo.clear();
        target.undo.addAll(history.undo);
        target.redo.clear();
        target.redo.addAll(history.redo);
        target.last = history.last;
    }

    private void loadUndoState(UndoHistory history, PartUndoState source) {
        history.undo.clear();
        history.undo.addAll(source.undo);
        history.redo.clear();
        history.redo.addAll(source.redo);
        history.last = source.last != null ? source.last : history.snapshot();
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

    private void openBodyEdit(int request, JSONObject event) throws JSONException {
        JSONArray rawTexts = event.optJSONArray("texts");
        if (rawTexts == null || rawTexts.length() == 0) {
            post(new JSONObject().put("type", "cancel").put("request", request));
            return;
        }
        final List<String> originalTexts = new ArrayList<>(rawTexts.length());
        final List<String> drafts = new ArrayList<>(rawTexts.length());
        final int[] carets = new int[rawTexts.length()];
        final List<PartUndoState> undoStates = new ArrayList<>(rawTexts.length());
        for (int i = 0; i < rawTexts.length(); i++) {
            String value = rawTexts.optString(i, "");
            originalTexts.add(value);
            drafts.add(value);
            carets[i] = value.length();
            PartUndoState st = new PartUndoState();
            st.last = new UndoSnapshot(value, new ArrayList<>(), value.length());
            undoStates.add(st);
        }

        boolean dark = event.optBoolean("dark");
        int surface = dark ? 0xff1c1e24 : 0xffffffff;
        int ink = dark ? 0xfff4f5f7 : 0xff111318;
        int dim = withAlpha(ink, 0x8a);
        int border = dark ? 0x24ffffff : 0x1e0f172a;
        int accent = event.optInt("accent", dark ? 0xfff4f5f7 : 0xff141414) | 0xff000000;
        int errorBg = dark ? 0xff3b1d1d : 0xfffbeaea;
        int errorInk = dark ? 0xffffa8a8 : 0xffcf3636;
        String titleText = event.optString("title", "编辑正文");
        String subtitleText = event.optString("subtitle", "").trim();
        boolean hasHtml = event.optBoolean("hasHtml", false);
        String htmlHint = event.optString("htmlHint", "HTML 内容保持原样").trim();
        String saveLabel = event.optString("saveLabel", "保存");
        String savingLabel = event.optString("savingLabel", "保存中…");
        String cancelLabel = event.optString("cancelLabel", "取消");
        final List<String> characters = strings(event.optJSONArray("characters"), 20);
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

        FrameLayout backdrop = new FrameLayout(activity);
        backdrop.setBackgroundColor(dark ? 0x5c000000 : 0x3c090b10);

        LinearLayout row = new LinearLayout(activity);
        row.setGravity(Gravity.BOTTOM);
        row.setClickable(true);
        row.setClipChildren(false);
        row.setClipToPadding(false);
        row.setPadding(dp(8), dp(4), dp(8), dp(4));
        backdrop.addView(row, new FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM));

        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setClickable(true);
        card.setClipChildren(false);
        card.setPadding(dp(14), dp(10), dp(14), dp(10));
        GradientDrawable bg = rounded(surface, dp(22));
        bg.setStroke(Math.max(1, dp(1) / 2), border);
        card.setBackground(bg);
        card.setElevation(dp(10));
        row.addView(card, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        // 1. 顶部标题栏
        LinearLayout header = new LinearLayout(activity);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(2), 0, 0, dp(4));

        TextView titleView = new TextView(activity);
        titleView.setText(titleText);
        titleView.setTextSize(14);
        titleView.setTextColor(ink);
        titleView.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        header.addView(titleView, new LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT));

        if (hasHtml && !htmlHint.isEmpty()) {
            TextView htmlPill = new TextView(activity);
            htmlPill.setText(htmlHint);
            htmlPill.setTextSize(11);
            htmlPill.setTextColor(dim);
            htmlPill.setSingleLine(true);
            htmlPill.setEllipsize(TextUtils.TruncateAt.END);
            htmlPill.setPadding(dp(7), dp(2), dp(7), dp(2));
            htmlPill.setBackground(rounded(withAlpha(ink, 18), dp(10)));
            LinearLayout.LayoutParams pillParams = new LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT);
            pillParams.setMargins(dp(8), 0, dp(4), 0);
            header.addView(htmlPill, pillParams);
        }

        View headerSpacer = new View(activity);
        header.addView(headerSpacer, new LinearLayout.LayoutParams(0, dp(1), 1f));

        TextView cancelBtn = new TextView(activity);
        cancelBtn.setText(cancelLabel);
        cancelBtn.setTextSize(14);
        cancelBtn.setTextColor(dim);
        cancelBtn.setGravity(Gravity.CENTER);
        cancelBtn.setMinHeight(dp(36));
        cancelBtn.setPadding(dp(10), 0, dp(6), 0);
        cancelBtn.setClickable(true);
        cancelBtn.setFocusable(false);
        header.addView(cancelBtn, new LinearLayout.LayoutParams(WRAP_CONTENT, dp(36)));
        card.addView(header, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        // 2. 副标题
        TextView subtitleView = new TextView(activity);
        subtitleView.setText(subtitleText);
        subtitleView.setTextSize(12);
        subtitleView.setTextColor(dim);
        subtitleView.setMaxLines(3);
        subtitleView.setEllipsize(TextUtils.TruncateAt.END);
        subtitleView.setPadding(dp(2), 0, dp(2), dp(6));
        subtitleView.setVisibility(subtitleText.isEmpty() ? View.GONE : View.VISIBLE);
        card.addView(subtitleView, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        // 3. 错误提示条
        TextView errorView = new TextView(activity);
        errorView.setTextSize(13);
        errorView.setTextColor(errorInk);
        errorView.setPadding(dp(10), dp(7), dp(10), dp(7));
        errorView.setBackground(rounded(errorBg, dp(10)));
        errorView.setVisibility(View.GONE);
        LinearLayout.LayoutParams errorParams = new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT);
        errorParams.setMargins(0, 0, 0, dp(6));
        card.addView(errorView, errorParams);

        // 4. 多段切换条
        HorizontalScrollView partScroll = new HorizontalScrollView(activity);
        partScroll.setHorizontalScrollBarEnabled(false);
        partScroll.setVisibility(drafts.size() > 1 ? View.VISIBLE : View.GONE);
        LinearLayout partStrip = new LinearLayout(activity);
        partStrip.setOrientation(LinearLayout.HORIZONTAL);
        partStrip.setGravity(Gravity.CENTER_VERTICAL);
        partStrip.setPadding(0, 0, 0, dp(6));
        partScroll.addView(partStrip, new FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT));
        card.addView(partScroll, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        // 5. 快捷面板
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

        // 6. 快捷符号栏
        LinearLayout symbols = new LinearLayout(activity);
        symbols.setOrientation(LinearLayout.HORIZONTAL);
        symbols.setGravity(Gravity.CENTER_VERTICAL);
        symbols.setPadding(0, dp(1), 0, dp(1));

        // 7. 主编辑框
        EditText field = new EditText(activity);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        field.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_ENTER_ACTION);
        field.setTextColor(ink);
        field.setHintTextColor((ink & 0xffffff) | 0x99000000);
        field.setHint(event.optString("hint", "输入内容…"));
        field.setTextSize(16);
        field.setLineSpacing(dp(3), 1f);
        field.setGravity(Gravity.START | Gravity.TOP);
        field.setBackground(null);
        field.setMinHeight(dp(96));
        field.setMaxHeight(dp(220));
        field.setPadding(dp(2), dp(6), dp(2), dp(8));
        field.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        field.setVerticalScrollBarEnabled(true);
        field.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        field.setText(drafts.get(0));
        field.setSelection(drafts.get(0).length());
        updateMarkdownSpans(field.getText(), accent);

        // 8. 底部工具栏
        LinearLayout tools = new LinearLayout(activity);
        tools.setOrientation(LinearLayout.HORIZONTAL);
        tools.setGravity(Gravity.CENTER_VERTICAL);
        tools.setPadding(0, dp(6), 0, 0);

        ComposerLayout layout = new ComposerLayout(field, panelWrap, symbols);
        layout.bodyEdit = true;
        layout.extraFixed = new View[]{header, subtitleView, errorView, partScroll};
        QuickPanel quickPanel = new QuickPanel(field, layout, panelWrap, panelTitle, panelScroll, panelList, ink, accent);
        panelClose.setOnClickListener(v -> quickPanel.hide());

        card.addView(panelWrap, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(symbols, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(field, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(tools, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        UndoHistory history = new UndoHistory(field);
        final int[] activePart = {0};
        final boolean[] busy = {false};
        final boolean[] finished = {false};
        final boolean[] imeVisible = {false};
        final List<TextView> partTabs = new ArrayList<>();

        Runnable syncActivePart = () -> {
            int idx = activePart[0];
            drafts.set(idx, field.getText().toString());
            carets[idx] = Math.max(0, Math.min(field.getText().length(), field.getSelectionEnd()));
            saveUndoState(history, undoStates.get(idx));
        };

        final boolean tabMotion = event.optBoolean("tabMotion");
        final int selectedInk = Color.luminance(accent) > .4f ? 0xff10312c : Color.WHITE;
        final int idleFill = withAlpha(ink, 18);
        Runnable refreshPartTabs = () -> {
            for (int i = 0; i < partTabs.size(); i++) {
                TextView tab = partTabs.get(i);
                boolean selected = i == activePart[0];
                if (tab.isSelected() == selected) continue;
                tab.setSelected(selected);
                int color = selected ? selectedInk : dim;
                int fill = selected ? accent : idleFill;
                GradientDrawable pill = (GradientDrawable) tab.getBackground();
                if (tab.getTag() instanceof ValueAnimator) ((ValueAnimator) tab.getTag()).cancel();
                if (!tabMotion || !tab.isLaidOut() || !ValueAnimator.areAnimatorsEnabled()) {
                    tab.setTextColor(color);
                    pill.setColor(fill);
                    continue;
                }
                int fromText = tab.getCurrentTextColor();
                int fromFill = pill.getColor().getDefaultColor();
                ArgbEvaluator colors = new ArgbEvaluator();
                ValueAnimator transition = ValueAnimator.ofFloat(0f, 1f);
                transition.setDuration(160L);
                transition.setInterpolator(NativeSessionDrawer.EASING);
                transition.addUpdateListener(anim -> {
                    float f = (float) anim.getAnimatedValue();
                    tab.setTextColor((int) colors.evaluate(f, fromText, color));
                    pill.setColor((int) colors.evaluate(f, fromFill, fill));
                });
                tab.setTag(transition);
                transition.start();
            }
        };

        if (drafts.size() > 1) {
            for (int i = 0; i < drafts.size(); i++) {
                final int targetIdx = i;
                TextView tab = new TextView(activity);
                tab.setText("第 " + (i + 1) + " 段");
                tab.setTextSize(12);
                tab.setTextColor(dim);
                tab.setBackground(rounded(idleFill, dp(14)));
                tab.setGravity(Gravity.CENTER);
                tab.setPadding(dp(11), dp(5), dp(11), dp(5));
                tab.setMinHeight(dp(28));
                tab.setClickable(true);
                tab.setFocusable(false);
                tab.setOnClickListener(v -> {
                    if (busy[0] || targetIdx == activePart[0]) return;
                    syncActivePart.run();
                    activePart[0] = targetIdx;
                    history.applying = true;
                    String nextText = drafts.get(targetIdx);
                    field.setText(nextText);
                    int nextCaret = Math.max(0, Math.min(nextText.length(), carets[targetIdx]));
                    field.setSelection(nextCaret);
                    updateMarkdownSpans(field.getText(), accent);
                    history.applying = false;
                    loadUndoState(history, undoStates.get(targetIdx));
                    refreshPartTabs.run();
                    field.requestFocus();
                });
                partTabs.add(tab);
                LinearLayout.LayoutParams tabParams = new LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT);
                tabParams.setMargins(0, 0, dp(6), 0);
                partStrip.addView(tab, tabParams);
            }
            refreshPartTabs.run();
        }

        TextView quote = symbolKey("「」", "对话引号", ink, dark, () -> insertPair(field, "「", "」"));
        TextView action = symbolKey("* *", "动作描写", ink, dark, () -> insertPair(field, "*", "*"));
        TextView bracket = symbolKey("（）", "括号", ink, dark, () -> insertPair(field, "（", "）"));
        TextView ellipsis = symbolKey("……", "省略号", ink, dark, () -> insertQuickText(field, "……", false));
        TextView list = symbolKey("•", "列表项", ink, dark, () -> insertListMarker(field));
        TextView person = symbolKey("@", "插入人物", ink, dark, () -> quickPanel.toggle("人物", "插入人物", characters));
        TextView expand = symbolKey("⤢", "展开编辑", ink, dark, () -> {});
        expand.setOnClickListener(v -> {
            layout.expanded = !layout.expanded;
            layout.apply();
            expand.setTextColor(layout.expanded ? accent : withAlpha(ink, 0xd8));
        });
        addSymbolKeys(symbols, new TextView[]{quote, action, bracket, ellipsis, list, person, expand});

        TextView swap = button("{}", "快捷符号", dim, 14, () -> {});
        swap.setOnClickListener(v -> {
            symbols.setVisibility(symbols.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
            swap.setTextColor(symbols.getVisibility() == View.VISIBLE ? dim : accent);
            layout.apply();
        });
        TextView phraseButton = button("常用语", "常用语", dim, 14,
                () -> quickPanel.toggle("常用语", "常用语", phrases));
        TextView undo = button("↶", "撤销（长按重做）", dim, 17, history::undo);
        undo.setLongClickable(true);
        undo.setOnLongClickListener(v -> {
            history.redo();
            return true;
        });

        TextView saveBtn = new TextView(activity);
        saveBtn.setText(saveLabel);
        saveBtn.setTextSize(14);
        saveBtn.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        saveBtn.setTextColor(Color.luminance(accent) > .4f ? 0xff10312c : Color.WHITE);
        saveBtn.setGravity(Gravity.CENTER);
        saveBtn.setMinHeight(dp(36));
        saveBtn.setPadding(dp(18), 0, dp(18), 0);
        saveBtn.setBackground(rounded(accent, dp(18)));
        saveBtn.setClickable(true);
        saveBtn.setFocusable(false);

        saveBtn.setMinHeight(dp(48));
        attachPressFeedback(saveBtn, withAlpha(accent, 224), accent, 18, 0.98f);
        cancelBtn.setMinHeight(dp(48));
        attachPressFeedback(cancelBtn, withAlpha(ink, 32), Color.TRANSPARENT, 9, 0.98f);
        addToolButton(tools, swap);
        addToolButton(tools, phraseButton);
        addToolButton(tools, undo);
        View toolSpacer = new View(activity);
        tools.addView(toolSpacer, new LinearLayout.LayoutParams(0, dp(1), 1f));
        tools.addView(saveBtn, new LinearLayout.LayoutParams(WRAP_CONTENT, dp(48)));

        final View[] interactiveViews = {field, cancelBtn, saveBtn, swap, phraseButton, undo,
                quote, action, bracket, ellipsis, list, person, expand};

        Runnable applyBusy = () -> {
            boolean enabled = !busy[0];
            for (View v : interactiveViews) {
                v.setEnabled(enabled);
                v.setAlpha(enabled ? 1f : 0.55f);
            }
            for (TextView tab : partTabs) {
                tab.setEnabled(enabled);
            }
            saveBtn.setText(busy[0] ? savingLabel : saveLabel);
        };

        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable text) {
                boolean composing = BaseInputConnection.getComposingSpanStart(text) >= 0;
                if (!composing) {
                    updateMarkdownSpans(text, accent);
                    if (!history.applying) history.record();
                }
            }
        });

        cancelBtn.setOnClickListener(v -> {
            if (!busy[0]) panel.dismiss();
        });

        saveBtn.setOnClickListener(v -> {
            if (busy[0] || finished[0] || dialog != panel) return;
            syncActivePart.run();
            busy[0] = true;
            errorView.setVisibility(View.GONE);
            applyBusy.run();
            layout.apply();
            try {
                JSONArray payloadTexts = new JSONArray();
                for (String value : drafts) payloadTexts.put(value);
                post(new JSONObject().put("type", "submit").put("request", request).put("texts", payloadTexts));
            } catch (JSONException invalid) {
                busy[0] = false;
                applyBusy.run();
                errorView.setText("无法提交编辑内容");
                errorView.setVisibility(View.VISIBLE);
                layout.apply();
            }
        });

        // 遮罩点击：未修改直接关；已修改且键盘弹出时只收键盘；已修改且键盘收起时忽略防误触。
        backdrop.setOnClickListener(v -> {
            if (busy[0]) return;
            syncActivePart.run();
            boolean dirty = false;
            for (int i = 0; i < drafts.size(); i++) {
                if (!drafts.get(i).equals(originalTexts.get(i))) {
                    dirty = true;
                    break;
                }
            }
            if (!dirty) {
                panel.dismiss();
            } else if (imeVisible[0]) {
                WindowInsetsController controller = window.getInsetsController();
                if (controller != null) controller.hide(WindowInsets.Type.ime());
            }
        });

        // 系统返回键：非 busy 状态可关闭，busy 状态拦截避免中断提交反馈。
        panel.setOnKeyListener((d, keyCode, keyEvent) -> {
            if (keyCode == KeyEvent.KEYCODE_BACK && keyEvent.getAction() == KeyEvent.ACTION_UP) {
                if (busy[0]) return true;
                panel.dismiss();
                return true;
            }
            return false;
        });

        // 绝不因键盘收起而自动 dismiss，只动态调整可用高度和底部内边距。
        backdrop.setOnApplyWindowInsetsListener((view, insets) -> {
            imeVisible[0] = insets.isVisible(WindowInsets.Type.ime());
            Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                    | WindowInsets.Type.ime());
            int free = activity.getWindowManager().getCurrentWindowMetrics().getBounds().height()
                    - safe.top - safe.bottom - dp(24);
            layout.available = Math.max(0, free);
            layout.apply();
            view.setPadding(safe.left + dp(9), safe.top + dp(6), safe.right + dp(9), safe.bottom + dp(8));
            return insets;
        });

        ActiveBodyEdit session = new ActiveBodyEdit(request, () -> {
            if (dialog != panel) return;
            finished[0] = true;
            busy[0] = false;
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) controller.hide(WindowInsets.Type.ime());
            panel.dismiss();
        }, message -> {
            if (dialog != panel) return;
            busy[0] = false;
            applyBusy.run();
            errorView.setText(message != null && !message.isEmpty() ? message : "保存失败");
            errorView.setVisibility(View.VISIBLE);
            layout.apply();
            field.requestFocus();
        });

        panel.setContentView(backdrop);
        window.setLayout(MATCH_PARENT, MATCH_PARENT);
        panel.setOnDismissListener(d -> {
            if (dialog != panel) return;
            dialog = null;
            if (bodyEditSession == session) bodyEditSession = null;
            activity.getWindow().getDecorView().requestApplyInsets();
            if (!finished[0]) {
                try { post(new JSONObject().put("type", "cancel").put("request", request)); }
                catch (JSONException invalid) { disconnect(); }
            }
        });
        dialog = panel;
        bodyEditSession = session;
        suppressIme = true;
        field.requestFocus();
        window.setWindowAnimations(0);
        panel.show();
        layout.apply();
        WindowInsetsController controller = window.getInsetsController();
        if (controller != null) {
            int icons = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(dark ? 0 : icons, icons);
            controller.show(WindowInsets.Type.ime());
        }
    }

    private void open(int request, JSONObject event) throws JSONException {
        boolean dark = event.optBoolean("dark");
        int surface = dark ? 0xff1c1e24 : 0xffffffff;
        int ink = dark ? 0xfff4f5f7 : 0xff111318;
        int dim = withAlpha(ink, 0x8a);
        int scrimColor = dark ? 0x5c000000 : 0x38090b10;
        int accent = event.optInt("accent", dark ? 0xfff4f5f7 : 0xff141414) | 0xff000000;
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
        FrameLayout backdrop = new FrameLayout(activity);
        backdrop.setBackgroundColor(scrimColor);
        backdrop.setOnClickListener(v -> panel.dismiss());
        LinearLayout row = new LinearLayout(activity);
        row.setGravity(Gravity.BOTTOM);
        row.setClickable(true);
        row.setClipChildren(false);
        row.setClipToPadding(false);
        row.setPadding(0, 0, 0, 0);
        backdrop.addView(row, new FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM));

        LinearLayout card = new LinearLayout(activity);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setClickable(true);
        card.setClipChildren(false);
        card.setPadding(dp(12), dp(8), dp(12), dp(4));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(surface);
        float topR = dp(20);
        bg.setCornerRadii(new float[]{topR, topR, topR, topR, 0f, 0f, 0f, 0f});
        card.setBackground(bg);
        card.setElevation(dp(12));
        row.addView(card, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        EditText field = new EditText(activity);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        field.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_ENTER_ACTION);
        field.setTextColor(ink);
        field.setHintTextColor(withAlpha(ink, 0x60));
        field.setHint(event.optString("hint", "下一步行动"));
        field.setTextSize(16);
        field.setLineSpacing(dp(3), 1f);
        field.setGravity(Gravity.START | Gravity.TOP);
        field.setBackground(null);
        field.setMinHeight(dp(44));
        field.setMaxHeight(dp(140));
        field.setPadding(dp(4), dp(8), dp(4), dp(6));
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

        LinearLayout fieldRow = new LinearLayout(activity);
        fieldRow.setOrientation(LinearLayout.HORIZONTAL);
        fieldRow.setGravity(Gravity.TOP);

        LinearLayout symbols = new LinearLayout(activity);
        symbols.setOrientation(LinearLayout.HORIZONTAL);
        symbols.setGravity(Gravity.CENTER_VERTICAL);
        symbols.setPadding(dp(4), 0, dp(4), 0);

        LinearLayout tools = new LinearLayout(activity);
        tools.setOrientation(LinearLayout.HORIZONTAL);
        tools.setGravity(Gravity.CENTER_VERTICAL);
        tools.setPadding(0, 0, 0, 0);

        ComposerLayout layout = new ComposerLayout(field, panelWrap, symbols);
        QuickPanel quickPanel = new QuickPanel(field, layout, panelWrap, panelTitle, panelScroll, panelList, ink, accent);
        panelClose.setOnClickListener(v -> quickPanel.hide());

        int iconIdleBg = Color.TRANSPARENT;
        int iconPressedBg = dark ? 0x1effffff : 0x120f172a;
        // 48×48 touch target with 32×32 visual highlight inset.
        VectorIconView expand = vectorIconButton("expand", "展开编辑", dim, iconPressedBg, iconIdleBg, 8, () -> {});
        expand.setOnClickListener(v -> {
            layout.expanded = !layout.expanded;
            layout.apply();
            expand.setIconColor(layout.expanded ? ink : dim);
        });
        fieldRow.addView(field, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f));
        fieldRow.addView(expand, new LinearLayout.LayoutParams(dp(48), dp(48)));

        card.addView(panelWrap, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(fieldRow, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(symbols, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        card.addView(tools, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));

        UndoHistory history = new UndoHistory(field);
        final float[] arrowLaunch = {0f};
        final View send = new View(activity) {
            final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void drawableStateChanged() {
                super.drawableStateChanged();
                invalidate();
            }
            @Override protected void onDraw(Canvas canvas) {
                float cx = getWidth() / 2f, cy = getHeight() / 2f;
                float launch = arrowLaunch[0];
                if (isPressed()) {
                    paint.setStyle(Paint.Style.FILL);
                    paint.setColor(withAlpha(ink, 28));
                    canvas.drawCircle(cx, cy, dp(22), paint);
                }
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(accent);
                paint.setAlpha(255);
                canvas.drawCircle(cx, cy, dp(18), paint);
                int arrowColor = Color.luminance(accent) > .4f ? 0xff111318 : Color.WHITE;
                if (launch > 0f) {
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(dp(2));
                    paint.setColor(arrowColor);
                    paint.setAlpha(Math.round(140 * (1f - launch)));
                    canvas.drawCircle(cx, cy, dp(7) + dp(11) * launch, paint);
                    paint.setStyle(Paint.Style.FILL);
                }
                paint.setColor(arrowColor);
                paint.setAlpha(Math.round(255 * (1f - launch)));
                cy -= dp(22) * launch;
                paint.setStrokeWidth(Math.max(2f, dp(2) * 0.9f));
                paint.setStrokeCap(Paint.Cap.ROUND);
                canvas.drawLine(cx, cy + dp(7), cx, cy - dp(7), paint);
                canvas.drawLine(cx - dp(6), cy - dp(1), cx, cy - dp(7), paint);
                canvas.drawLine(cx + dp(6), cy - dp(1), cx, cy - dp(7), paint);
            }
        };
        send.setContentDescription(event.optString("sendLabel", "发送"));
        send.setClickable(true);
        send.setFocusable(false);

        TextView quote = symbolKey("「」", "对话引号", ink, dark, () -> insertPair(field, "「", "」"));
        TextView action = symbolKey("动作", "动作描写", ink, dark, () -> insertPair(field, "*", "*"));
        TextView bracket = symbolKey("（）", "括号", ink, dark, () -> insertPair(field, "（", "）"));
        TextView ellipsis = symbolKey("···", "省略号", ink, dark, () -> insertQuickText(field, "……", false));
        TextView list = symbolKey("—", "列表项", ink, dark, () -> insertListMarker(field));
        TextView person = symbolKey("@", "插入人物", ink, dark, () -> quickPanel.toggle("人物", "插入人物", characters));
        addSymbolKeys(symbols, new TextView[]{quote, action, bracket, ellipsis, list, person});

        int toolIconIdle = dark ? 0xff262932 : 0xfff3f4f6;
        int toolIconPressed = dark ? 0xff343844 : 0xffe5e7eb;
        // 48×48 touch targets with 34×34 painted icon surfaces via 7dp inset.
        VectorIconView swap = vectorIconButton("symbols", "快捷符号", ink, toolIconPressed, toolIconIdle, 7, () -> {});
        swap.setOnClickListener(v -> {
            boolean nextVisible = symbols.getVisibility() != View.VISIBLE;
            symbols.setVisibility(nextVisible ? View.VISIBLE : View.GONE);
            swap.setIconColor(nextVisible ? ink : dim);
            layout.apply();
        });
        TextView inspiration = toolPill("灵感", "灵感", ink, dark,
                () -> quickPanel.toggle("灵感", "接着写", suggestions));
        TextView phraseButton = toolPill("常用语", "常用语", ink, dark,
                () -> quickPanel.toggle("常用语", "常用语", phrases));
        View undo = vectorIconButton("undo", "撤销（长按重做）", dim, iconPressedBg, iconIdleBg, 7, history::undo);
        undo.setLongClickable(true);
        undo.setOnLongClickListener(v -> {
            history.redo();
            return true;
        });

        tools.addView(swap, new LinearLayout.LayoutParams(dp(48), dp(48)));
        LinearLayout.LayoutParams pillLp1 = new LinearLayout.LayoutParams(WRAP_CONTENT, dp(48));
        pillLp1.setMarginStart(dp(1));
        tools.addView(inspiration, pillLp1);
        LinearLayout.LayoutParams pillLp2 = new LinearLayout.LayoutParams(WRAP_CONTENT, dp(48));
        pillLp2.setMarginStart(dp(8));
        tools.addView(phraseButton, pillLp2);
        tools.addView(undo, new LinearLayout.LayoutParams(dp(48), dp(48)));
        View spacer = new View(activity);
        tools.addView(spacer, new LinearLayout.LayoutParams(0, dp(1), 1f));
        // 48×48 touch target; the painted arrow circle stays crisp at 36dp.
        attachPressFeedback(send, Color.TRANSPARENT, Color.TRANSPARENT, 24, 0.94f);
        tools.addView(send, new LinearLayout.LayoutParams(dp(48), dp(48)));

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
                send.setAlpha(enabled ? 1f : .26f);
            }
        });
        boolean enabled = hasAttachments || TextUtils.getTrimmedLength(field.getText()) > 0;
        send.setEnabled(enabled);
        send.setAlpha(enabled ? 1f : .26f);
        // Keep old frontends compatible. Only the new page explicitly opts in.
        final boolean animateSend = event.optBoolean("sendMotion", false) && ValueAnimator.areAnimatorsEnabled();
        final boolean blendText = event.optBoolean("sendLayout", false);
        final boolean[] sent = {false};
        final boolean[] exiting = {false};
        send.setOnClickListener(v -> {
            if (exiting[0] || sent[0] || dialog != panel) return;
            send.setSelected(true);
            if (!animateSend) {
                panel.dismiss();
                return;
            }
            try {
                JSONObject origin = sendOrigin(field, card, bg);
                if (blendText && origin != null) addSendLayout(origin, field);
                if (event.optBoolean("sendOverlay") && origin != null && origin.has("layout")
                        && !field.getText().toString().trim().startsWith("/")) {
                    try {
                        origin.put("followTail", event.optBoolean("followTail"));
                        sendBubble = new SendBubble(page, request, field, origin, () -> {
                            try { post(new JSONObject().put("type", "sendArrived").put("request", request)); }
                            catch (JSONException ignored) {}
                        }, () -> {
                            if (sendBubble != null && sendBubble.request == request) sendBubble = null;
                        });
                        origin.put("overlay", true).put("scheduledReveal", true);
                    } catch (RuntimeException | JSONException unavailable) {
                        // An optional visual must never prevent submission.
                        if (sendBubble != null) sendBubble.remove();
                    }
                }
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
            field.setCursorVisible(false);
            if (!blendText) field.setAlpha(0f);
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
            // Fade the actual EditText in place over its aligned preview
            // instead of following the IME and pulling the two apart.
            backdrop.animate().cancel();
            row.animate().cancel();
            backdrop.setAlpha(1f);
            row.animate().translationY(blendText ? 0 : dp(22)).alpha(0f)
                    .setDuration(blendText ? 110 : 135).start();
            final int scrimRgb = scrimColor & 0x00ffffff;
            ValueAnimator shade = ValueAnimator.ofInt(Color.alpha(scrimColor), 0);
            // Clear the scrim before the WebView surface becomes visible
            // through the dialog, otherwise an identical color looks darker.
            shade.setDuration(blendText ? 65 : 160);
            shade.addUpdateListener(anim -> {
                if (dialog == panel) backdrop.setBackgroundColor(((Integer) anim.getAnimatedValue() << 24) | scrimRgb);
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
                if (!blendText && exiting[0] && dialog == panel) {
                    Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                            | WindowInsets.Type.ime());
                    backdrop.setPadding(safe.left, safe.top, safe.right, safe.bottom);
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
                if (blendText && exiting[0]) return insets;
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
                        - safe.top - safe.bottom - dp(24);
                layout.available = Math.max(0, free);
                layout.apply();
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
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
        if (ValueAnimator.areAnimatorsEnabled()) {
            backdrop.setAlpha(0f);
            row.setTranslationY(dp(14));
            backdrop.animate().alpha(1f).setDuration(160).setInterpolator(new DecelerateInterpolator()).start();
            row.animate().translationY(0f).setDuration(180).setInterpolator(new DecelerateInterpolator()).start();
        }
        panel.show();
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
