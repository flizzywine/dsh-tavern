package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.style.ReplacementSpan;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** The input method belongs to this dialog, never to the conversation behind it. */
final class FloatingComposer extends TavernPageChannel {
    private final Activity activity;
    private Dialog dialog;
    private boolean suppressIme;

    FloatingComposer(Activity activity) {
        super("dsh-native-composer-v1");
        this.activity = activity;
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

    private void open(int request, JSONObject event) throws JSONException {
        boolean dark = event.optBoolean("dark");
        int surface = dark ? 0xff182523 : 0xfffffdf9;
        int ink = dark ? 0xfff4f7f7 : 0xff29241f;
        int accent = event.optInt("accent", dark ? 0xff56e1cb : 0xffa9583b) | 0xff000000;
        boolean hasAttachments = event.optBoolean("attachments");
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
        backdrop.setBackgroundColor(0x44050909);
        backdrop.setOnClickListener(v -> panel.dismiss());
        LinearLayout row = new LinearLayout(activity);
        row.setGravity(Gravity.BOTTOM);
        row.setClickable(true);
        row.setPadding(dp(16), dp(6), dp(6), dp(6));
        GradientDrawable bg = rounded(surface, dp(25));
        bg.setStroke(dp(1), (accent & 0xffffff) | 0x78000000);
        row.setBackground(bg);
        row.setElevation(dp(6));
        backdrop.addView(row, new FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM));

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
        field.setPadding(0, dp(8), dp(6), dp(8));
        field.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        field.setVerticalScrollBarEnabled(true);
        field.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        SpannableString draft = new SpannableString(event.getString("text"));
        JSONArray labels = event.getJSONArray("labels");
        int index = 0;
        for (int at = 0; at < draft.length(); at++) {
            if (draft.charAt(at) != '\ufffc') continue;
            draft.setSpan(new Chip(index, labels.getString(index), accent), at, at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            index++;
        }
        field.setText(draft);
        field.setSelection(Math.max(0, Math.min(draft.length(), event.optInt("caret", draft.length()))));
        row.addView(field, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));

        View send = new View(activity) {
            final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas canvas) {
                float cx = getWidth() / 2f, cy = getHeight() / 2f;
                paint.setColor(accent);
                canvas.drawCircle(cx, cy, dp(20), paint);
                paint.setColor(Color.luminance(accent) > .4f ? 0xff10312c : Color.WHITE);
                paint.setStrokeWidth(dp(2));
                paint.setStrokeCap(Paint.Cap.ROUND);
                canvas.drawLine(cx, cy + dp(9), cx, cy - dp(9), paint);
                canvas.drawLine(cx - dp(8), cy - dp(1), cx, cy - dp(9), paint);
                canvas.drawLine(cx + dp(8), cy - dp(1), cx, cy - dp(9), paint);
            }
        };
        send.setContentDescription(event.optString("sendLabel", "发送"));
        row.addView(send, new LinearLayout.LayoutParams(dp(44), dp(44)));
        TextWatcher watcher = new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable text) {
                boolean enabled = hasAttachments || TextUtils.getTrimmedLength(text) > 0;
                send.setEnabled(enabled);
                send.setAlpha(enabled ? 1f : .4f);
            }
        };
        field.addTextChangedListener(watcher);
        watcher.afterTextChanged(field.getText());
        send.setOnClickListener(v -> {
            send.setSelected(true);
            panel.dismiss();
        });
        backdrop.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            boolean seenKeyboard;
            @Override public WindowInsets onApplyWindowInsets(View view, WindowInsets insets) {
                boolean visible = insets.isVisible(WindowInsets.Type.ime());
                if (seenKeyboard && !visible) {
                    panel.dismiss();
                    return insets;
                }
                seenKeyboard |= visible;
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
                int free = activity.getWindowManager().getCurrentWindowMetrics().getBounds().height()
                        - safe.top - safe.bottom - dp(32);
                field.setMaxHeight(Math.max(dp(44), Math.min(free, field.getLineHeight() * 8 + dp(20))));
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
            try {
                Editable text = field.getText();
                JSONArray chips = new JSONArray();
                for (Chip chip : text.getSpans(0, text.length(), Chip.class)) {
                    int at = text.getSpanStart(chip);
                    if (at >= 0 && at < text.length() && text.charAt(at) == '\ufffc')
                        chips.put(new JSONObject().put("at", at).put("index", chip.index));
                }
                post(new JSONObject().put("type", "result").put("request", request)
                        .put("send", send.isSelected()).put("text", text.toString())
                        .put("chips", chips).put("caret", field.getSelectionEnd()));
            } catch (JSONException invalid) {
                disconnect();
            }
        });
        dialog = panel;
        suppressIme = true;
        field.requestFocus();
        window.setWindowAnimations(0);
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
