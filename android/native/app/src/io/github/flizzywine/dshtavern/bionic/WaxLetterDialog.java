package io.github.flizzywine.dshtavern.bionic;

import android.animation.ValueAnimator;
import android.app.Dialog;
import android.graphics.*;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.animation.LinearInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** Clip the real scrollable sheet to the envelope mouth until it slides free. */
final class WaxLetterDialog extends Dialog {
    private final PaperTheater catalog;
    private final float density;
    private final Opening opening;
    private final LinearLayout sheet;
    private final ValueAnimator animation;
    private final String title;
    private Runnable onLift;

    WaxLetterDialog(PaperTheater catalog, String[] fields, Runnable onLift) {
        super(catalog.activity);
        this.catalog = catalog;
        title = fields[0];
        this.onLift = onLift;
        boolean animate = onLift != null;
        density = getContext().getResources().getDisplayMetrics().density;
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        getWindow().setDimAmount(.64f);
        getWindow().setWindowAnimations(0);
        animation = animate ? ValueAnimator.ofFloat(0,1) : null;
        opening = new Opening();
        opening.setOnClickListener(v -> {
            if (animation != null && animation.isRunning()) animation.end();
            else dismiss();
        });
        opening.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout column = new LinearLayout(getContext());
        column.setOrientation(LinearLayout.VERTICAL);
        opening.addView(column,new FrameLayout.LayoutParams(MATCH_PARENT,WRAP_CONTENT,Gravity.CENTER));

        ScrollView scroll = new ScrollView(getContext());
        scroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        column.addView(scroll,new LinearLayout.LayoutParams(MATCH_PARENT,WRAP_CONTENT,1));
        sheet = new LinearLayout(getContext()) {
            @Override protected void onDraw(Canvas canvas) {
                super.onDraw(canvas);
                catalog.envelope().stationery(canvas,getWidth(),getHeight(),density);
            }
        };
        sheet.setOrientation(LinearLayout.VERTICAL);
        sheet.setBackgroundColor(0xfffff3d9);
        sheet.setWillNotDraw(false);
        sheet.setPadding(dp(30),dp(72),dp(30),dp(41));
        scroll.addView(sheet,MATCH_PARENT,WRAP_CONTENT);
        text(fields[0],21,Gravity.CENTER,0,0xff512d1e);
        text(fields[1],18,Gravity.START,30,0xff37281e);
        text(fields[2],15,Gravity.END,40,0xff853e29);

        TextView close = new TextView(getContext());
        close.setText("收起信件");
        close.setTextSize(16);
        close.setTextColor(0xfffff3d9);
        close.setTypeface(catalog.letterFace);
        close.setGravity(Gravity.CENTER);
        close.setLetterSpacing(.12f);
        close.setMinHeight(dp(48));
        close.setPadding(dp(26),dp(7),dp(26),dp(7));
        GradientDrawable button = new GradientDrawable();
        button.setColor(0xff762b20);
        button.setCornerRadius(dp(24));
        button.setStroke(dp(1),0xffdfb576);
        close.setBackground(new RippleDrawable(ColorStateList.valueOf(0x38ffffff),button,null));
        close.setOnClickListener(v -> dismiss());
        LinearLayout.LayoutParams footer = new LinearLayout.LayoutParams(WRAP_CONTENT,WRAP_CONTENT);
        footer.gravity = Gravity.CENTER_HORIZONTAL;
        footer.topMargin = dp(20);
        column.addView(close,footer);
        setContentView(opening);
        if (animate) {
            opening.progress = 0;
            animation.setDuration(1100);
            animation.setInterpolator(new LinearInterpolator());
            animation.addUpdateListener(a -> {
                opening.progress = (float) a.getAnimatedValue();
                close.setAlpha(opening.phase(.8f,1));
                opening.invalidate();
            });
        }
    }

    private int dp(int n) { return Math.round(n*density); }

    private void text(String value, int size, int gravity, int gap, int ink) {
        TextView text = new TextView(getContext());
        text.setText(value);
        text.setTextColor(ink);
        text.setTextSize(size);
        text.setTypeface(catalog.letterFace);
        text.setGravity(gravity);
        text.setPadding(0,dp(gap),0,0);
        text.setLineSpacing(0,1.45f);
        text.setTextIsSelectable(true);
        sheet.addView(text,MATCH_PARENT,WRAP_CONTENT);
    }

    @Override protected void onStart() {
        super.onStart();
        getWindow().setLayout(MATCH_PARENT,MATCH_PARENT);
    }

    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        // A cold dialog layout can otherwise consume most of the unsealing animation.
        if (focus && onLift != null) {
            onLift.run();
            onLift = null;
            animation.start();
        }
    }

    @Override protected void onStop() {
        if (animation != null) animation.cancel();
        super.onStop();
    }

    private final class Opening extends FrameLayout {
        float progress = 1;

        Opening() { super(catalog.activity); }

        @Override protected void onMeasure(int w, int h) {
            int inset = Math.max(dp(18),(MeasureSpec.getSize(w)-dp(440))/2);
            setPadding(inset,dp(18),inset,dp(18));
            super.onMeasure(w,h);
        }

        @Override public boolean onInterceptTouchEvent(android.view.MotionEvent event) {
            return progress < 1;
        }

        private float phase(float from, float to) {
            float x = Math.max(0,Math.min(1,(progress-from)/(to-from)));
            return x*x*(3-2*x);
        }

        @Override protected void dispatchDraw(Canvas canvas) {
            if (progress >= 1) {
                super.dispatchDraw(canvas);
                return;
            }
            View column = getChildAt(0);
            int w = Math.min(column.getWidth(),dp(WaxEnvelope.WIDTH));
            int h = w*WaxEnvelope.HEIGHT/WaxEnvelope.WIDTH;
            float lift = phase(.08f,.52f);
            float start = (getHeight()-h)*.5f;
            float mouth = start + h*.23f*lift + (getHeight()+h-start)*phase(.55f,1);
            canvas.save();
            canvas.translate((getWidth()-w)/2f,mouth);
            catalog.envelope().draw(canvas,w,h,title,false,lift);
            canvas.restore();
            if (progress < .48f) return;
            canvas.save();
            canvas.clipRect(0,0,getWidth(),mouth+dp(3));
            float emerging = 1-phase(.48f,.94f);
            float scale = 1-emerging*(1-.92f*w/column.getWidth());
            canvas.translate(0,(start+h*.23f-column.getTop())*emerging);
            canvas.scale(scale,scale,getWidth()/2f,column.getTop());
            super.dispatchDraw(canvas);
            canvas.restore();
        }
    }
}
