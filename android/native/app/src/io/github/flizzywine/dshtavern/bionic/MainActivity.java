package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.drawable.GradientDrawable;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.Window;
import android.view.WindowInsetsAnimation;
import android.view.WindowInsetsController;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 启动页（状态、启停、更新、后台运行、维护）+ 全屏 WebView。服务就绪后默认直接进酒馆，返回键回到启动页。 */
public final class MainActivity extends Activity {
    static final String EXTRA_SHOW_UPDATE = "showUpdate";
    static final String EXTRA_SESSION_ID = "sessionId";
    private static final int PICK_FILES = 1;
    private static final int SAVE_RESCUE = 2;
    private static final String INSTALL_ACTION = "io.github.flizzywine.dshtavern.bionic.INSTALL_STATUS";
    private static final String PREF_THEME = "launcherTheme";
    private static final String PREF_PERF_MONITOR = "performanceMonitor";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView web;
    private WebDownloads downloads;
    private NativeAppBridge nativeBridge;
    private ScrollView launcher;
    private TextView versionText, updateText, updateStatusTitle, keepAliveText, logText;
    private ProgressBar bar, updateBar;
    private LinearLayout updateStatusRow, updateButtonsRow;
    private View updateStatusDot;
    private Button enter, restart, startStop, check, updateAction, themeToggle;
    private TextView logsToggle;
    private Switch autoOpen, wakeLock, wakeLockAlways, lanAccess, agyToggle;
    private Switch notifyEnabled, liveStatusEnabled, feelHaptics, feelSounds, feelStreamHaptics;
    private TextView notifyDiagText, motorTierText;
    private Button liveSettingsBtn;
    private TextView lanStatusText, lanUrlText, lanHintText;
    private LinearLayout lanActionsRow;
    private Button lanCopy, lanShare, lanRefresh;
    private String loadedUrl;
    private boolean showLauncher;
    private boolean logsVisible;
    private boolean advancedVisible;
    private LinearLayout advanced;
    private TextView advancedToggle, advancedChevron, runtimeHint;
    private boolean clearHistoryOnLoad;
    private ValueCallback<Uri[]> fileCallback;
    private boolean activityStarted;
    private boolean activityResumed;
    private boolean webPaused;
    private boolean performanceSampling;
    private Insets lastLauncherPadding = Insets.NONE;
    private WindowInsets lastRootInsets;
    private Insets lastCutout = Insets.NONE;
    private Insets lastBars = Insets.NONE;
    private int currentImePx;
    private int targetImePx;
    private boolean imeAnimating;
    private final Set<WindowInsetsAnimation> activeImeAnimations = new LinkedHashSet<>();
    private static final long IME_ANIM_WATCHDOG_MS = 650L;
    private final Runnable imeAnimWatchdog = () -> {
        if (!imeAnimating) return;
        activeImeAnimations.clear();
        imeAnimating = false;
        currentImePx = targetImePx;
        applySettledWebInsets(false);
    };
    private volatile SessionNotifier.Diagnostics notifyDiagCache;
    private final Runnable deferredApkCheck = () -> send(TavernService.ACTION_APK_CHECK);
    private final ThermalMonitor.Listener thermalListener = (throttled, status) -> {
        if (nativeBridge != null) nativeBridge.pushThermalState(throttled, status);
        if (activityStarted && !TavernService.uiWebVisible) {
            handler.post(this::render);
        }
    };

    private SharedPreferences prefs() {
        return getSharedPreferences(TavernService.PREFS, MODE_PRIVATE);
    }

    private void send(String action) {
        startForegroundService(TavernService.intent(this, action));
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureEdgeToEdge();
        applyPalette(resolveDarkMode(getResources().getConfiguration()));
        root = new NativeSessionDrawer(this);
        root.setBackgroundColor(BG);
        // 全版本（Android 11–15）真正全面屏：
        // - root 铺满整个窗口（不吃系统栏 padding），让壁纸与背景延展到透明状态栏/导航栏下方；
        // - 原生启动页 launcher 按系统栏、挖孔与软键盘留出内边距；
        // - WebView 在前端启用逐帧 IME 同步时始终铺满整屏（bottomMargin = 0），由 WindowInsetsAnimation.Callback
        //   弹出时逐帧推送键盘高度，收起时直接恢复页面，停稳后再收敛布局高度，避免软键盘开合时整页 WebView 尺寸跳变；
        //   旧运行时或降级页面未认领同步时自动退回 bottomMargin 避让。
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets sysBars = insets.getInsets(WindowInsets.Type.systemBars());
            Insets cutout = insets.getInsets(WindowInsets.Type.displayCutout());
            Insets bars = Insets.max(sysBars, cutout);
            Insets ime = insets.getInsets(WindowInsets.Type.ime());
            lastRootInsets = insets;
            lastCutout = cutout;
            lastBars = bars;
            root.insets(bars, ime.bottom);
            targetImePx = Math.max(0, ime.bottom);
            lastLauncherPadding = Insets.of(bars.left, bars.top, bars.right, Math.max(bars.bottom, targetImePx));
            applyLauncherInsets();
            if (nativeBridge != null && nativeBridge.isImeSyncEnabled() && imeAnimating) {
                return WindowInsets.CONSUMED;
            }
            currentImePx = targetImePx;
            applyWebInsets(insets, cutout, bars, ime, false);
            return WindowInsets.CONSUMED;
        });
        root.setWindowInsetsAnimationCallback(new WindowInsetsAnimation.Callback(
                WindowInsetsAnimation.Callback.DISPATCH_MODE_STOP) {
            @Override
            public void onPrepare(WindowInsetsAnimation animation) {
                if ((animation.getTypeMask() & WindowInsets.Type.ime()) == 0) return;
                activeImeAnimations.add(animation);
                imeAnimating = true;
                armImeAnimWatchdog();
            }

            @Override
            public WindowInsetsAnimation.Bounds onStart(
                    WindowInsetsAnimation animation, WindowInsetsAnimation.Bounds bounds) {
                if ((animation.getTypeMask() & WindowInsets.Type.ime()) != 0) {
                    activeImeAnimations.add(animation);
                    imeAnimating = true;
                    armImeAnimWatchdog();
                    int lower = Math.max(0, bounds.getLowerBound().bottom);
                    int upper = Math.max(0, bounds.getUpperBound().bottom);
                    if (targetImePx == currentImePx && upper > lower) {
                        targetImePx = (currentImePx <= lower) ? upper : lower;
                    }
                    if (nativeBridge != null && nativeBridge.isImeSyncEnabled()) {
                        if (targetImePx == 0) {
                            // 立即恢复输入框和底部安全区，后续收起帧只记录系统高度，供中途反向弹出使用。
                            applySettledWebInsets(true);
                        } else {
                            setWebBottomMargin(0);
                            pushNativeImeFrame(currentImePx, targetImePx, true, true);
                        }
                    }
                }
                return bounds;
            }

            @Override
            public WindowInsets onProgress(
                    WindowInsets insets, List<WindowInsetsAnimation> runningAnimations) {
                boolean hasIme = false;
                for (int i = 0; i < runningAnimations.size(); i++) {
                    if ((runningAnimations.get(i).getTypeMask() & WindowInsets.Type.ime()) != 0) {
                        hasIme = true;
                        break;
                    }
                }
                if (hasIme) {
                    armImeAnimWatchdog();
                    int imeBottom = Math.max(0, insets.getInsets(WindowInsets.Type.ime()).bottom);
                    currentImePx = imeBottom;
                    if (targetImePx > 0 && nativeBridge != null && nativeBridge.isImeSyncEnabled()) {
                        pushNativeImeFrame(imeBottom, targetImePx, true, true);
                    }
                }
                return insets;
            }

            @Override
            public void onEnd(WindowInsetsAnimation animation) {
                if ((animation.getTypeMask() & WindowInsets.Type.ime()) == 0) return;
                activeImeAnimations.remove(animation);
                if (activeImeAnimations.isEmpty()) {
                    handler.removeCallbacks(imeAnimWatchdog);
                    imeAnimating = false;
                    currentImePx = targetImePx;
                    applySettledWebInsets(true);
                }
            }
        });
        root.addView(buildLauncher());
        root.addView(buildWebView());
        root.attach(web);
        setContentView(root);
        applyBarColor(BG);
        root.requestApplyInsets();

        PerfBenchmark.setCallback(this::onBenchmarkFinished);
        if (getIntent() != null && PerfBenchmark.ACTION_TEST_LOOP.equals(getIntent().getAction())) {
            PerfBenchmark.request(this, getIntent().getData(), true);
        }
        if (!PerfBenchmark.isRequested()
                && Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 2);
        }
        IntentFilter filter = new IntentFilter(INSTALL_ACTION);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(installReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(installReceiver, filter);
        ThermalMonitor tm = ThermalMonitor.get(this);
        tm.start();
        tm.addListener(thermalListener);
        boolean openFromSession = getIntent().hasExtra(EXTRA_SESSION_ID);
        showLauncher = !openFromSession && (!prefs().getBoolean("autoOpen", true) || getIntent().getBooleanExtra(EXTRA_SHOW_UPDATE, false));
        if (PerfBenchmark.isRequested()) showLauncher = false;
        send(PerfBenchmark.isRequested() ? TavernService.ACTION_RESTART : TavernService.ACTION_START);
        // 错峰发起安装包检查，避免与首次解压和冷启动争抢 I/O。
        handler.postDelayed(deferredApkCheck, 2500L);
    }

    // ---------------------------------------------------------------- 界面（配色、圆角、分段按钮取自酒馆本体，支持浅色 / 深色 / 跟随系统）

    private boolean darkMode;
    private int BG, CARD, TRACK, SEGMENT_TRACK, SEGMENT_CARD, HAIRLINE,
            INK, MUTED, ACCENT, DANGER, OK, WARN, SWITCH_THUMB_OFF, SWITCH_TRACK_OFF;
    private NativeSessionDrawer root;
    private TextView statusTitle, statusDetail, footerText;
    private View statusDot;
    private Button batteryButton;
    private int barColor;

    private String themeMode() {
        String mode = prefs().getString(PREF_THEME, "system");
        return "dark".equals(mode) || "light".equals(mode) ? mode : "system";
    }

    private boolean isSystemDark(Configuration cfg) {
        return cfg != null && (cfg.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private boolean resolveDarkMode(Configuration cfg) {
        String mode = themeMode();
        if ("dark".equals(mode)) return true;
        if ("light".equals(mode)) return false;
        return isSystemDark(cfg);
    }

    private void applyPalette(boolean dark) {
        darkMode = dark;
        if (dark) {
            // 与酒馆「暖陶土 · 深色」（tavern-terracotta-dark）保持一致
            BG = 0xff181715;
            CARD = 0xff252320;
            TRACK = 0xff302c28;
            SEGMENT_TRACK = 0xff22201d;
            SEGMENT_CARD = 0xff302c28;
            HAIRLINE = 0xff34302b;
            INK = 0xfffaf9f5;
            MUTED = 0xffa09d96;
            ACCENT = 0xffd4896c;
            DANGER = 0xffe06c6c;
            OK = 0xff52b788;
            WARN = 0xffe0a94c;
            SWITCH_THUMB_OFF = 0xffd4cfc7;
            SWITCH_TRACK_OFF = 0xff464039;
        } else {
            // 与酒馆「暖陶土」（tavern-terracotta）保持一致
            BG = 0xfffaf9f5;
            CARD = 0xffffffff;
            TRACK = 0xfff3eae2;
            SEGMENT_TRACK = 0xfff3eae2;
            SEGMENT_CARD = 0xffffffff;
            HAIRLINE = 0xffe9e1d8;
            INK = 0xff29201a;
            MUTED = 0xff8a8178;
            ACCENT = 0xffc27d5d;
            DANGER = 0xffc64545;
            OK = 0xff3f9a6b;
            WARN = 0xffd39b3a;
            SWITCH_THUMB_OFF = 0xffffffff;
            SWITCH_TRACK_OFF = 0xffd9cfc4;
        }
    }

    private String themeButtonLabel() {
        String mode = themeMode();
        if ("dark".equals(mode)) return "☾ 深色";
        if ("light".equals(mode)) return "☀ 浅色";
        return "◐ 自动";
    }

    static String nextThemeMode(String current, boolean systemDark) {
        if ("dark".equals(current)) return systemDark ? "system" : "light";
        if ("light".equals(current)) return systemDark ? "dark" : "system";
        return systemDark ? "light" : "dark";
    }

    private void cycleThemeMode() {
        boolean systemDark = isSystemDark(getResources().getConfiguration());
        String next = nextThemeMode(themeMode(), systemDark);
        prefs().edit().putString(PREF_THEME, next).apply();
        boolean nextDark = resolveDarkMode(getResources().getConfiguration());
        if (nextDark != darkMode) {
            rebuildLauncherForTheme(nextDark);
        } else if (themeToggle != null) {
            themeToggle.setText(themeButtonLabel());
        }
        String hint = "dark".equals(next) ? "启动页外观：深色"
                : "light".equals(next) ? "启动页外观：浅色" : "启动页外观：跟随系统";
        Toast.makeText(this, hint, Toast.LENGTH_SHORT).show();
    }

    private void rebuildLauncherForTheme(boolean nextDark) {
        int scrollY = launcher != null ? launcher.getScrollY() : 0;
        boolean launcherVisible = launcher == null || launcher.getVisibility() == View.VISIBLE;
        applyPalette(nextDark);
        dotColor = -1;
        updateDotColor = -1;
        View oldLauncher = launcher;
        View nextLauncher = buildLauncher();
        if (root != null) {
            int idx = oldLauncher != null ? root.indexOfChild(oldLauncher) : 0;
            if (oldLauncher != null) root.removeView(oldLauncher);
            root.addView(nextLauncher, Math.max(0, idx));
            applyLauncherInsets();
            show(nextLauncher, launcherVisible);
        }
        if (web != null) web.setBackgroundColor(BG);
        if (launcherVisible) applyBarColor(BG);
        render();
        if (scrollY > 0 && launcher != null) {
            launcher.post(() -> launcher.scrollTo(0, scrollY));
        }
    }

    private AlertDialog.Builder dialogBuilder() {
        int theme = darkMode
                ? android.R.style.Theme_DeviceDefault_Dialog_Alert
                : android.R.style.Theme_DeviceDefault_Light_Dialog_Alert;
        return new AlertDialog.Builder(this, theme);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        boolean nextDark = resolveDarkMode(newConfig);
        if (nextDark != darkMode) {
            rebuildLauncherForTheme(nextDark);
        }
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable shape(int fill, int stroke, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(dp(radiusDp));
        if (stroke != 0) g.setStroke(dp(1), stroke);
        return g;
    }

    /** 按下时变暗一点的背景（酒馆按钮的按压反馈）。 */
    private android.graphics.drawable.Drawable pressable(int fill, int stroke, float radiusDp) {
        android.graphics.drawable.StateListDrawable s = new android.graphics.drawable.StateListDrawable();
        s.addState(new int[]{android.R.attr.state_pressed}, shape(blend(fill, INK, 0.06f), stroke, radiusDp));
        s.addState(new int[]{-android.R.attr.state_enabled}, shape(blend(fill, BG, 0.5f), stroke, radiusDp));
        s.addState(new int[]{}, shape(fill, stroke, radiusDp));
        return s;
    }

    private static int blend(int a, int b, float t) {
        int r = Math.round(Color.red(a) + (Color.red(b) - Color.red(a)) * t);
        int g = Math.round(Color.green(a) + (Color.green(b) - Color.green(a)) * t);
        int bl = Math.round(Color.blue(a) + (Color.blue(b) - Color.blue(a)) * t);
        return Color.rgb(r, g, bl);
    }

    private TextView label(ViewGroup parent, float size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setLineSpacing(dp(2), 1f);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        parent.addView(t);
        return t;
    }

    private LinearLayout.LayoutParams lp(int width, int height, int top) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(width, height);
        p.topMargin = dp(top);
        return p;
    }

    private LinearLayout card(LinearLayout parent, int top) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(shape(CARD, HAIRLINE, 16));
        c.setPadding(dp(16), dp(14), dp(16), dp(14));
        parent.addView(c, lp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, top));
        return c;
    }

    /** 分组标题：与酒馆侧栏「游玩历史」同款的浅灰小字。 */
    private void heading(LinearLayout parent, String title) {
        TextView t = label(parent, 14, MUTED, false);
        t.setText(title);
        t.setPadding(dp(4), dp(22), 0, dp(8));
    }

    /** 主按钮：酒馆「选择人物卡 · 新开游玩」同款——白底、细边、深色粗体、大圆角。 */
    private Button primary(LinearLayout parent, String text, View.OnClickListener click) {
        Button b = baseButton(text, click);
        b.setTextSize(17);
        b.setTextColor(INK);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        b.setBackground(pressable(CARD, HAIRLINE, 14));
        parent.addView(b, lp(LinearLayout.LayoutParams.MATCH_PARENT, dp(54), 14));
        return b;
    }

    /** 次按钮：「检查更新」同款小号描边按钮；accent=true 时用强调色字。 */
    private Button secondary(LinearLayout parent, String text, boolean accent, View.OnClickListener click) {
        Button b = baseButton(text, click);
        b.setTextSize(14);
        b.setTextColor(accent ? ACCENT : INK);
        if (accent) b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        b.setBackground(pressable(CARD, HAIRLINE, 12));
        b.setPadding(dp(14), 0, dp(14), 0);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(40));
        p.rightMargin = dp(8);
        parent.addView(b, p);
        return b;
    }

    private Button baseButton(String text, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setStateListAnimator(null);
        b.setElevation(0);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setHapticFeedbackEnabled(false);
        b.setOnClickListener(v -> {
            HapticSoundEngine.get(this).haptic("tap");
            if (click != null) click.onClick(v);
        });
        return b;
    }

    private LinearLayout row(LinearLayout parent, int top) {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setGravity(Gravity.CENTER_VERTICAL);
        parent.addView(r, lp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, top));
        return r;
    }

    /** 分段控件（酒馆「游玩 / 卡片」切换同款）：底槽里的胶囊按钮，强调色字。 */
    private Button segment(LinearLayout track, String text, View.OnClickListener click) {
        Button b = baseButton(text, click);
        b.setTextSize(15);
        b.setTextColor(ACCENT);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        b.setBackground(pressable(SEGMENT_CARD, 0, 10));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, dp(42), 1);
        p.setMargins(dp(3), dp(3), dp(3), dp(3));
        track.addView(b, p);
        return b;
    }

    private void divider(LinearLayout parent) {
        View v = new View(this);
        v.setBackgroundColor(HAIRLINE);
        parent.addView(v, lp(LinearLayout.LayoutParams.MATCH_PARENT, dp(1), 0));
    }

    private Switch toggle(LinearLayout parent, String title, String key, boolean def, Runnable after) {
        Switch s = new Switch(this);
        s.setText(title);
        s.setTextSize(15);
        s.setTextColor(INK);
        s.setPadding(0, dp(12), 0, dp(12));
        int[][] states = {{android.R.attr.state_checked}, {}};
        s.setThumbTintList(new ColorStateList(states, new int[]{ACCENT, SWITCH_THUMB_OFF}));
        s.setTrackTintList(new ColorStateList(states, new int[]{blend(ACCENT, CARD, 0.45f), SWITCH_TRACK_OFF}));
        s.setChecked(prefs().getBoolean(key, def));
        s.setHapticFeedbackEnabled(false);
        s.setOnCheckedChangeListener((b, on) -> {
            HapticSoundEngine.get(this).haptic("toggle");
            prefs().edit().putBoolean(key, on).apply();
            if (after != null) after.run();
        });
        parent.addView(s, lp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0));
        return s;
    }

    /** 列表行（酒馆历史列表同款）：左文字、右箭头，整行可点。 */
    private TextView listRow(LinearLayout parent, String text, int color, View.OnClickListener click) {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(dp(4), 0, dp(4), 0);
        r.setBackground(pressable(CARD, 0, 10));
        r.setClickable(true);
        r.setHapticFeedbackEnabled(false);
        r.setOnClickListener(v -> {
            HapticSoundEngine.get(this).haptic("tap");
            if (click != null) click.onClick(v);
        });
        TextView t = label(r, 15, color, false);
        t.setText(text);
        t.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        TextView chevron = label(r, 18, MUTED, false);
        chevron.setText("›");
        parent.addView(r, lp(LinearLayout.LayoutParams.MATCH_PARENT, dp(50), 0));
        return t;
    }

    private View buildLauncher() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(20), dp(20), dp(20), dp(32));

        // 品牌：图标 + DSH Tavern + 酒馆 · Beta（与酒馆侧栏顶部的品牌区一致）
        LinearLayout brand = row(c, 4);
        ImageView icon = new ImageView(this);
        int iconId = getResources().getIdentifier("brand_icon", "drawable", getPackageName());
        if (iconId != 0) icon.setImageResource(iconId);
        icon.setClipToOutline(true);
        icon.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(14));
            }
        });
        brand.addView(icon, new LinearLayout.LayoutParams(dp(56), dp(56)));
        LinearLayout names = new LinearLayout(this);
        names.setOrientation(LinearLayout.VERTICAL);
        names.setPadding(dp(14), 0, 0, 0);
        brand.addView(names, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        TextView title = label(names, 26, INK, false);
        title.setText("DSH Tavern");
        title.setTypeface(Typeface.create("sans-serif-black", Typeface.BOLD));
        title.setLetterSpacing(0.01f);
        TextView subtitle = label(names, 14, ACCENT, true);
        subtitle.setText("酒馆 · Beta");
        themeToggle = baseButton(themeButtonLabel(), v -> cycleThemeMode());
        themeToggle.setTextSize(12);
        themeToggle.setTextColor(MUTED);
        themeToggle.setBackground(pressable(CARD, HAIRLINE, 17));
        themeToggle.setPadding(dp(12), 0, dp(12), 0);
        themeToggle.setContentDescription("切换启动页深浅主题");
        LinearLayout.LayoutParams themeLp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(34));
        themeLp.leftMargin = dp(8);
        brand.addView(themeToggle, themeLp);

        // 状态卡
        LinearLayout status = card(c, 22);
        LinearLayout head = row(status, 0);
        statusDot = new View(this);
        statusDot.setBackground(shape(MUTED, 0, 6));
        LinearLayout.LayoutParams dot = new LinearLayout.LayoutParams(dp(10), dp(10));
        dot.rightMargin = dp(10);
        head.addView(statusDot, dot);
        statusTitle = label(head, 17, INK, true);
        statusTitle.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        statusDetail = label(status, 13, MUTED, false);
        statusDetail.setPadding(dp(20), dp(4), 0, 0);
        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setProgressTintList(ColorStateList.valueOf(ACCENT));
        bar.setIndeterminateTintList(ColorStateList.valueOf(ACCENT));
        bar.setProgressBackgroundTintList(ColorStateList.valueOf(TRACK));
        status.addView(bar, lp(LinearLayout.LayoutParams.MATCH_PARENT, dp(6), 10));

        enter = primary(c, "进入酒馆", v -> {
            showLauncher = false;
            render();
        });
        LinearLayout track = row(c, 10);
        track.setBackground(shape(SEGMENT_TRACK, darkMode ? HAIRLINE : 0, 13));
        restart = segment(track, "重启", v -> send(TavernService.ACTION_RESTART));
        startStop = segment(track, "停止", v -> send("running".equals(TavernService.phase) || "starting".equals(TavernService.phase)
                || "preparing".equals(TavernService.phase) ? TavernService.ACTION_STOP : TavernService.ACTION_START));

        heading(c, "更新");
        LinearLayout updates = card(c, 0);
        updateStatusRow = row(updates, 0);
        updateStatusDot = new View(this);
        updateStatusDot.setBackground(shape(ACCENT, 0, 6));
        LinearLayout.LayoutParams udot = new LinearLayout.LayoutParams(dp(9), dp(9));
        udot.rightMargin = dp(8);
        updateStatusRow.addView(updateStatusDot, udot);
        updateStatusTitle = label(updateStatusRow, 15, INK, true);
        updateStatusTitle.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        updateText = label(updates, 14, INK, false);
        updateBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        updateBar.setMax(100);
        updateBar.setProgressTintList(ColorStateList.valueOf(ACCENT));
        updateBar.setIndeterminateTintList(ColorStateList.valueOf(ACCENT));
        updateBar.setProgressBackgroundTintList(ColorStateList.valueOf(TRACK));
        updates.addView(updateBar, lp(LinearLayout.LayoutParams.MATCH_PARENT, dp(5), 10));
        updateButtonsRow = row(updates, 12);
        check = secondary(updateButtonsRow, "检查更新", false, v -> {
            TavernService.updateState = "checking";
            TavernService.updateMessage = "正在检查更新";
            send(TavernService.ACTION_CHECK);
            render();
        });
        updateAction = secondary(updateButtonsRow, "立即更新", true, v -> onUpdateAction());

        heading(c, "局域网访问");
        LinearLayout lan = card(c, 0);
        lan.setPadding(dp(16), dp(2), dp(16), dp(14));
        lanAccess = toggle(lan, "允许同局域网设备访问", "lanAccess", false, () -> send(TavernService.ACTION_LAN_SYNC));
        lanStatusText = label(lan, 13, MUTED, false);
        lanStatusText.setPadding(0, dp(4), 0, 0);
        lanUrlText = label(lan, 12, INK, false);
        lanUrlText.setTypeface(Typeface.MONOSPACE);
        lanUrlText.setTextIsSelectable(true);
        lanUrlText.setBackground(shape(TRACK, 0, 10));
        lanUrlText.setPadding(dp(12), dp(10), dp(12), dp(10));
        ((LinearLayout.LayoutParams) lanUrlText.getLayoutParams()).topMargin = dp(8);
        lanHintText = label(lan, 12, MUTED, false);
        lanHintText.setText("仅在可信 Wi-Fi / 局域网内使用；链接含登录令牌，请勿发给他人。切换网络后点「刷新地址」。");
        lanHintText.setPadding(0, dp(8), 0, 0);
        lanActionsRow = row(lan, 10);
        lanCopy = secondary(lanActionsRow, "复制链接", true, v -> copyLanUrl());
        lanShare = secondary(lanActionsRow, "分享", false, v -> shareLanUrl());
        lanRefresh = secondary(lanActionsRow, "刷新地址", false, v -> send(TavernService.ACTION_LAN_SYNC));
        for (Button b : new Button[]{lanCopy, lanShare, lanRefresh}) b.setPadding(dp(12), 0, dp(12), 0);

        if (TavernService.hasAgyBinary(this)) {
            heading(c, "Antigravity (dsh-agy-link)");
            LinearLayout agyCard = card(c, 0);
            agyCard.setPadding(dp(16), dp(2), dp(16), dp(14));
            agyToggle = toggle(agyCard, "启用 dsh-agy-link（内置 agy CLI）", "agyEnabled", false, this::onAgyToggled);
            TextView agyDesc = label(agyCard, 12, MUTED, false);
            agyDesc.setText("通过内置 Google Antigravity CLI 接入 Gemini / Claude 等订阅模型，支持多账号池化、配额监控与浏览器 OAuth 登录。需开启可访问 Google 的代理（推荐 TUN 模式）；进酒馆后在「设置 → Antigravity」或顶栏 AGY 图标中登录账号。");
            agyDesc.setPadding(0, dp(4), 0, 0);
            TextView agySource = label(agyCard, 12, INK, false);
            agySource.setText("来源：github.com/bigmalove/dsh-agy-link（MIT 开源插件，随上方「检查更新」一并热更新）");
            agySource.setPadding(0, dp(8), 0, 0);
            LinearLayout agyActions = row(agyCard, 10);
            Button agyRepo = secondary(agyActions, "查看项目主页", false, v -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/bigmalove/dsh-agy-link")));
                } catch (Exception ignored) {
                }
            });
            Button agyCopyRepo = secondary(agyActions, "复制项目地址", false, v -> copyText("dsh-agy-link 项目地址", "https://github.com/bigmalove/dsh-agy-link", "已复制项目地址"));
            for (Button b : new Button[]{agyRepo, agyCopyRepo}) b.setPadding(dp(12), 0, dp(12), 0);
        }

        heading(c, "后台运行");
        LinearLayout bg = card(c, 0);
        bg.setPadding(dp(16), dp(2), dp(16), dp(12));
        autoOpen = toggle(bg, "打开应用后直接进入酒馆", "autoOpen", true, null);
        divider(bg);
        wakeLock = toggle(bg, "熄屏按需保持运行（生成、更新与局域网时防中断，空闲自动休眠）", "wakelock", true, () -> {
            if (wakeLockAlways != null) wakeLockAlways.setEnabled(wakeLock.isChecked());
            send(TavernService.ACTION_PREFS);
        });
        divider(bg);
        wakeLockAlways = toggle(bg, "始终持有唤醒锁（仅极端杀后台机型需要，会增加待机耗电）", "wakelockAlways", false, () -> send(TavernService.ACTION_PREFS));
        wakeLockAlways.setEnabled(wakeLock.isChecked());
        divider(bg);
        keepAliveText = label(bg, 13, MUTED, false);
        keepAliveText.setPadding(0, dp(10), 0, 0);
        LinearLayout br = row(bg, 10);
        batteryButton = secondary(br, "允许后台运行", true, v -> requestBatteryExemption());

        heading(c, "通知与体感");
        LinearLayout nf = card(c, 0);
        nf.setPadding(dp(16), dp(2), dp(16), dp(14));
        notifyEnabled = toggle(nf, "后台回复完成与失败提醒（锁屏自动隐藏私密内容）", SessionNotifier.PREF_NOTIFY_ENABLED, true, () -> send(TavernService.ACTION_PREFS));
        divider(nf);
        liveStatusEnabled = toggle(nf, "状态栏灵动岛 / 实时状态（Android 16 / HyperOS）", SessionNotifier.PREF_LIVE_ENABLED, true, () -> send(TavernService.ACTION_PREFS));
        notifyDiagText = label(nf, 12, MUTED, false);
        notifyDiagText.setPadding(0, dp(6), 0, 0);
        LinearLayout nfBtns = row(nf, 10);
        Button openNotifySettings = secondary(nfBtns, "通知设置", false, v -> openNotificationSettings());
        liveSettingsBtn = secondary(nfBtns, "实时状态设置", false, v -> openLiveStatusSettings());
        Button sendTestNotify = secondary(nfBtns, "发送测试通知", true, v -> sendTestNotification());
        for (Button b : new Button[]{openNotifySettings, liveSettingsBtn, sendTestNotify}) b.setPadding(dp(12), 0, dp(12), 0);
        divider(nf);
        feelHaptics = toggle(nf, "界面触感反馈（按马达档位自动适配）", HapticSoundEngine.PREF_HAPTICS, true, this::syncFeelControls);
        divider(nf);
        feelSounds = toggle(nf, "操作完成柔和音效（遵循系统静音与勿扰）", HapticSoundEngine.PREF_SOUNDS, true, null);
        divider(nf);
        feelStreamHaptics = toggle(nf, "流式输出微震（建议线性马达）", HapticSoundEngine.PREF_STREAM_HAPTICS, false, this::syncFeelControls);
        motorTierText = label(nf, 12, MUTED, false);
        motorTierText.setPadding(0, dp(4), 0, 0);
        syncFeelControls();
        refreshNotifyDiagnosticsAsync(false);

        heading(c, "维护");
        LinearLayout tools = card(c, 0);
        tools.setPadding(dp(10), dp(4), dp(10), dp(4));
        logsToggle = listRow(tools, "查看日志", INK, v -> {
            logsVisible = !logsVisible;
            render();
        });
        listRow(tools, "分享日志", INK, v -> shareLogs());
        divider(tools);
        toggle(tools, "记录性能监控调试日志", PREF_PERF_MONITOR, false, this::syncPerformanceSampling);
        TextView perfHint = label(tools, 12, MUTED, false);
        perfHint.setText("高级开关，默认关闭。开启后仅在进入酒馆（WebView 可见）时采集帧率、内存、电量与温控快照，随日志和性能诊断导出；关闭或返回启动页即停止采样。");
        perfHint.setPadding(dp(4), 0, dp(4), dp(10));
        divider(tools);
        listRow(tools, "退出", INK, v -> {
            send(TavernService.ACTION_EXIT);
            finishAndRemoveTask();
        });
        logText = label(c, 11, INK, false);
        logText.setTypeface(Typeface.MONOSPACE);
        logText.setTextIsSelectable(true);
        logText.setBackground(shape(TRACK, 0, 12));
        logText.setPadding(dp(12), dp(10), dp(12), dp(10));
        ((LinearLayout.LayoutParams) logText.getLayoutParams()).topMargin = dp(12);

        // 高级：默认折叠，每次打开启动页都收起（不记状态）
        advancedToggle = listRow(c, "高级", MUTED, v -> {
            advancedVisible = !advancedVisible;
            show(advanced, advancedVisible);
            advancedChevron.setText(advancedVisible ? "⌄" : "›");
        });
        View advancedRow = (View) advancedToggle.getParent();
        ((LinearLayout.LayoutParams) advancedRow.getLayoutParams()).topMargin = dp(18);
        advancedRow.setBackground(pressable(BG, 0, 10));
        advancedChevron = (TextView) ((LinearLayout) advancedRow).getChildAt(1);
        advancedChevron.setText(advancedVisible ? "⌄" : "›");
        advanced = card(c, 0);
        advanced.setPadding(dp(10), dp(4), dp(10), dp(4));
        toggle(advanced, "原生会话侧栏（实验）", "nativeSessionDrawer", true, this::render);
        TextView drawerHint = label(advanced, 12, MUTED, false);
        drawerHint.setText("沿用酒馆侧栏的布局和主题。长按历史标题切换模型，长按管理搜索会话，长按设置调整触感和音效。聊天栏支持原生展开编辑。");
        drawerHint.setPadding(dp(4), 0, dp(4), dp(10));
        divider(advanced);
        listRow(advanced, "救援存档", INK, v -> confirmRescueExport());
        TextView rescueHint = label(advanced, 12, MUTED, false);
        rescueHint.setText("不用启动酒馆也能按板块或具体条目导出存档、人物卡、世界书和设置（.dshtransfer，不含 API key），流式写盘防内存溢出；程序损坏时支持原始数据兜底。");
        rescueHint.setPadding(dp(4), 0, dp(4), dp(10));
        divider(advanced);
        listRow(advanced, "DSH 运行环境", INK, v -> startRuntimeList());
        runtimeHint = label(advanced, 12, MUTED, false);
        runtimeHint.setText("切换不同版本的内置 DSH 运行时（按需下载，已下载版本支持离线切回，覆盖安装新版安装包时自动保留兼容的已选版本）。");
        runtimeHint.setPadding(dp(4), 0, dp(4), dp(10));
        divider(advanced);
        listRow(advanced, "性能基准测试（TEST_LOOP）", INK, v -> confirmBenchmark());
        TextView benchHint = label(advanced, 12, MUTED, false);
        benchHint.setText("临时切换到内置固定输出模型（不连外网），自动选卡、发一条消息并采样流式渲染与滚动帧间隔；测完恢复原模型配置。结果写入应用文件目录，用于 Firebase Test Lab Game Loop 测试。");
        benchHint.setPadding(dp(4), 0, dp(4), dp(10));
        divider(advanced);
        listRow(advanced, "修复酒馆", INK, v -> confirmRepair());
        TextView repairHint = label(advanced, 12, MUTED, false);
        repairHint.setText("进不去酒馆、反复退出或更新出错时先试这个：清理更新残留，检查并修好写坏的存档和设置，重新解出程序文件。存档、人物卡和设置都保留。");
        repairHint.setPadding(dp(4), 0, dp(4), dp(10));
        divider(advanced);
        listRow(advanced, "完全重置", DANGER, v -> confirmFactoryReset());
        TextView advancedHint = label(advanced, 12, MUTED, false);
        advancedHint.setText("酒馆文件损坏、无法进入也无法修复时使用：清除全部数据，恢复到刚安装的状态。");
        advancedHint.setPadding(dp(4), 0, dp(4), dp(10));
        show(advanced, advancedVisible);

        versionText = label(c, 12, MUTED, false);
        versionText.setGravity(Gravity.CENTER);
        versionText.setPadding(0, dp(24), 0, 0);
        footerText = versionText;

        Button aboutButton = baseButton("关于 · About", v -> showAboutDialog());
        aboutButton.setTextSize(12);
        aboutButton.setTextColor(MUTED);
        aboutButton.setBackground(pressable(CARD, HAIRLINE, 17));
        aboutButton.setPadding(dp(16), 0, dp(16), 0);
        aboutButton.setContentDescription("关于与项目引用、免责声明");
        LinearLayout.LayoutParams aboutLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(34));
        aboutLp.gravity = Gravity.CENTER_HORIZONTAL;
        aboutLp.topMargin = dp(10);
        c.addView(aboutButton, aboutLp);

        launcher = new ScrollView(this);
        launcher.setBackgroundColor(BG);
        launcher.setClipToPadding(false);
        launcher.addView(c);
        return launcher;
    }

    private View buildWebView() {
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setTextZoom(100);
        settings.setSupportMultipleWindows(true);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri != null ? uri.getHost() : null;
                if ("127.0.0.1".equals(host) || "localhost".equals(host)) return false;
                openExternalUrl(uri);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                root.channel.disconnect();
                if (nativeBridge != null) nativeBridge.resetImeSyncForNavigation();
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                if (nativeBridge != null) {
                    nativeBridge.repushSafeAreaInsets();
                    nativeBridge.repushImeState();
                }
            }

            @Override
            public void onPageFinished(WebView view, String loaded) {
                // 服务重启后地址（含访问令牌）会变：旧地址已失效，不留在返回历史里。
                if (clearHistoryOnLoad) {
                    clearHistoryOnLoad = false;
                    view.clearHistory();
                }
                ThermalMonitor tm = ThermalMonitor.get(MainActivity.this);
                if (nativeBridge != null) {
                    nativeBridge.repushSafeAreaInsets();
                    nativeBridge.repushImeState();
                    nativeBridge.pushThermalState(tm.isThrottled(), tm.currentStatus());
                }
                sampleWebColor();
                PerfBenchmark.startIfReady(MainActivity.this, web, nativeBridge, loaded);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                recreate();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView tmp = new WebView(MainActivity.this);
                tmp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                        Uri uri = req.getUrl();
                        String host = uri != null ? uri.getHost() : null;
                        if ("127.0.0.1".equals(host) || "localhost".equals(host)) {
                            web.loadUrl(uri.toString());
                        } else {
                            openExternalUrl(uri);
                        }
                        v.destroy();
                        return true;
                    }
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(tmp);
                resultMsg.sendToTarget();
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent intent = params.createIntent();
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(intent, PICK_FILES);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        downloads = new WebDownloads(this, web);
        downloads.attach();
        nativeBridge = new NativeAppBridge(this, web);
        nativeBridge.setOnImeSyncChanged(() -> {
            if (lastRootInsets != null && !imeAnimating) {
                applySettledWebInsets(false);
            }
        });
        nativeBridge.attach();
        web.setVisibility(View.GONE);
        return web;
    }

    // ---------------------------------------------------------------- 状态栏与全面屏

    /** 在 Android 11–15 全版本开启真正的 edge-to-edge：内容延展到挖孔与透明系统栏后方，且不叠加半透明遮罩。 */
    @SuppressWarnings("deprecation")
    private void configureEdgeToEdge() {
        Window w = getWindow();
        w.setDecorFitsSystemWindows(false);
        WindowManager.LayoutParams lp = w.getAttributes();
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        w.setAttributes(lp);
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        w.setStatusBarContrastEnforced(false);
        w.setNavigationBarContrastEnforced(false);
    }

    private void applyLauncherInsets() {
        if (launcher == null || lastLauncherPadding == null) return;
        Insets p = lastLauncherPadding;
        if (launcher.getPaddingLeft() != p.left || launcher.getPaddingTop() != p.top
                || launcher.getPaddingRight() != p.right || launcher.getPaddingBottom() != p.bottom) {
            launcher.setPadding(p.left, p.top, p.right, p.bottom);
        }
    }

    private void armImeAnimWatchdog() {
        handler.removeCallbacks(imeAnimWatchdog);
        handler.postDelayed(imeAnimWatchdog, IME_ANIM_WATCHDOG_MS);
    }

    private void setWebBottomMargin(int bottomMargin) {
        if (web == null) return;
        ViewGroup.LayoutParams rawLp = web.getLayoutParams();
        if (rawLp instanceof FrameLayout.LayoutParams) {
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) rawLp;
            if (lp.leftMargin != 0 || lp.topMargin != 0 || lp.rightMargin != 0 || lp.bottomMargin != bottomMargin) {
                lp.setMargins(0, 0, 0, bottomMargin);
                web.setLayoutParams(lp);
            }
        }
    }

    private void pushNativeImeFrame(int imeBottomPx, int imeTargetPx, boolean animating, boolean fromNativeAnim) {
        if (nativeBridge == null) return;
        float density = getResources().getDisplayMetrics().density;
        float imeCss = NativeAppBridge.computeImeCssPx(imeBottomPx, density);
        float targetCss = NativeAppBridge.computeImeCssPx(imeTargetPx, density);
        float restSafeBottomCss = NativeAppBridge.computeImeCssPx(lastBars != null ? lastBars.bottom : 0, density);
        nativeBridge.pushImeFrame(imeCss, targetCss, animating, restSafeBottomCss, fromNativeAnim);
    }

    private void applySettledWebInsets(boolean fromNativeAnim) {
        if (lastRootInsets == null) return;
        Insets settledIme = Insets.of(0, 0, 0, Math.max(0, targetImePx));
        applyWebInsets(lastRootInsets, lastCutout, lastBars, settledIme, fromNativeAnim);
    }

    private void applyWebInsets(
            WindowInsets insets, Insets cutout, Insets bars, Insets ime, boolean fromNativeAnim) {
        if (web == null) return;
        boolean syncMode = nativeBridge != null && nativeBridge.isImeSyncEnabled();
        int imeBottom = Math.max(0, ime.bottom);
        setWebBottomMargin(syncMode ? 0 : imeBottom);
        float density = getResources().getDisplayMetrics().density;
        float[] css = NativeAppBridge.computeWebSafeAreaCssPx(
                bars.top, bars.right, bars.bottom, bars.left, imeBottom, density);
        if (nativeBridge != null) {
            nativeBridge.updateSafeAreaInsets(css[0], css[1], css[2], css[3], false);
            if (syncMode) {
                // 没有系统动画回调时也跳过网页端的收起缓动。
                pushNativeImeFrame(imeBottom, imeBottom, false, fromNativeAnim || imeBottom == 0);
            }
        }
        // 将系统栏与挖孔 insets 透传给 WebView（供支持 env(safe-area-inset-*) 的新版 WebView 与第三方插件使用）；
        // 软键盘已由逐帧 IME 同步或 bottomMargin 消费，键盘弹起时同步剥离底部导航栏/挖孔 inset，避免页面再留一次底边空白。
        Insets nav = insets.getInsets(WindowInsets.Type.navigationBars());
        Insets webNav = imeBottom > 0 ? Insets.of(nav.left, nav.top, nav.right, 0) : nav;
        Insets webCutout = imeBottom > 0 ? Insets.of(cutout.left, cutout.top, cutout.right, 0) : cutout;
        WindowInsets webInsets = new WindowInsets.Builder(insets)
                .setInsets(WindowInsets.Type.ime(), Insets.NONE)
                .setInsets(WindowInsets.Type.navigationBars(), webNav)
                .setInsets(WindowInsets.Type.displayCutout(), webCutout)
                .build();
        web.dispatchApplyWindowInsets(webInsets);
    }

    /** 兜底底色与系统栏图标深浅：系统栏始终保持透明，仅按页面亮度切换浅色/深色图标。 */
    private void applyBarColor(int color) {
        if (color == barColor && root.getTag() != null) return;
        barColor = color;
        root.setTag(Boolean.TRUE);
        root.setBackgroundColor(color);
        Window w = getWindow();
        boolean light = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) > 150;
        root.theme(color, light);
        WindowInsetsController c = w.getInsetsController();
        if (c == null) return;
        int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        c.setSystemBarsAppearance(light ? mask : 0, mask);
    }

    /** 取酒馆页面顶部那一条的实际背景色（通过 1x1 Canvas 把 oklch/oklab/color(srgb)/rgba 等任意 CSS 颜色统一解成 sRGB）。 */
    static final String SAMPLE_JS = "(function(){try{"
            + "var cv=window.__dshBarSampleCv||(window.__dshBarSampleCv=document.createElement('canvas'));"
            + "if(cv.width!==1)cv.width=1;if(cv.height!==1)cv.height=1;"
            + "var x=cv.getContext('2d',{willReadFrequently:true});if(!x)return '';"
            + "function p(c){if(!c||c==='transparent'||c==='rgba(0, 0, 0, 0)')return null;"
            + "x.clearRect(0,0,1,1);x.fillStyle='rgba(0,0,0,0)';x.fillStyle=c;x.fillRect(0,0,1,1);"
            + "return x.getImageData(0,0,1,1).data;}"
            + "var e=document.elementFromPoint(innerWidth/2,2);"
            + "while(e&&e!==document.documentElement){var d=p(getComputedStyle(e).backgroundColor);if(d&&d[3]>128)return d[0]+','+d[1]+','+d[2];e=e.parentElement}"
            + "var bs=document.body?getComputedStyle(document.body):null;"
            + "var bd=bs?p(bs.backgroundColor):null;if(bd&&bd[3]>128)return bd[0]+','+bd[1]+','+bd[2];"
            + "var cb=bs?p(bs.getPropertyValue('--dsh-dream-skin-composer-base').trim()):null;if(cb&&cb[3]>0)return cb[0]+','+cb[1]+','+cb[2];"
            + "if(bd&&bd[3]>0)return bd[0]+','+bd[1]+','+bd[2];"
            + "var hd=document.documentElement?p(getComputedStyle(document.documentElement).backgroundColor):null;"
            + "return hd&&hd[3]>0?hd[0]+','+hd[1]+','+hd[2]:''}catch(x){return ''}})()";

    static Integer parseSampledRgb(String value) {
        if (value == null) return null;
        String v = value.replace("\"", "").trim();
        String[] p = v.split(",");
        if (p.length != 3) return null;
        try {
            float rf = Float.parseFloat(p[0].trim());
            float gf = Float.parseFloat(p[1].trim());
            float bf = Float.parseFloat(p[2].trim());
            if (!Float.isFinite(rf) || !Float.isFinite(gf) || !Float.isFinite(bf)) return null;
            int r = Math.max(0, Math.min(255, Math.round(rf)));
            int g = Math.max(0, Math.min(255, Math.round(gf)));
            int b = Math.max(0, Math.min(255, Math.round(bf)));
            return Color.rgb(r, g, b);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private void sampleWebColor() {
        if (web.getVisibility() != View.VISIBLE) return;
        web.evaluateJavascript(SAMPLE_JS, value -> {
            Integer color = parseSampledRgb(value);
            if (color != null) applyBarColor(color);
        });
    }

    private int pollTicks;
    private final Runnable poll = new Runnable() {
        @Override
        public void run() {
            if (!activityStarted) return;
            render();
            // 页面里切换主题、打开深色弹层时跟着变：每 3 秒取一次色，只在显示酒馆且前台活跃时。
            if (++pollTicks % 6 == 0 && activityResumed) sampleWebColor();
            handler.postDelayed(this, 500);
        }
    };

    private void syncWebPauseState() {
        if (web == null) return;
        boolean shouldRun = activityResumed && web.getVisibility() == View.VISIBLE;
        if (shouldRun && webPaused) {
            webPaused = false;
            web.onResume();
        } else if (!shouldRun && !webPaused) {
            webPaused = true;
            web.onPause();
        }
    }

    private void syncPerformanceSampling() {
        if (nativeBridge == null) return;
        boolean enabled = activityResumed && web != null && web.getVisibility() == View.VISIBLE
                && prefs().getBoolean(PREF_PERF_MONITOR, false);
        if (enabled == performanceSampling) return;
        performanceSampling = enabled;
        if (enabled) nativeBridge.startPerformanceSampling();
        else nativeBridge.stopPerformanceSampling();
    }

    // Reuse the launcher controls as the single writers of these preferences.
    void addDrawerSettings(LinearLayout panel, int ink) {
        Switch[] originals = {feelHaptics, feelSounds, feelStreamHaptics};
        Switch[] copies = new Switch[originals.length];
        for (int i = 0; i < originals.length; i++) {
            Switch original = originals[i];
            Switch copy = copies[i] = new Switch(this);
            copy.setText(original.getText());
            copy.setTextColor(ink);
            copy.setTextSize(16);
            copy.setPadding(dp(16), dp(18), dp(16), dp(18));
            copy.setHapticFeedbackEnabled(false);
            copy.setChecked(original.isChecked());
            copy.setEnabled(original.isEnabled());
            copy.setOnCheckedChangeListener((button, checked) -> {
                original.setChecked(checked);
                copies[2].setEnabled(feelStreamHaptics.isEnabled());
            });
            panel.addView(copy);
        }
    }

    private void syncFeelControls() {
        if (feelStreamHaptics == null || motorTierText == null) return;
        HapticSoundEngine feel = HapticSoundEngine.get(this);
        boolean hapticsOn = feelHaptics == null || feelHaptics.isChecked();
        boolean hasMotor = feel.hasVibrator();
        boolean linear = feel.supportsFineHaptics();
        feelStreamHaptics.setEnabled(hapticsOn && hasMotor);
        if (!hasMotor) {
            if (feelStreamHaptics.isChecked()) feelStreamHaptics.setChecked(false);
            motorTierText.setText("马达探测：" + feel.motorTier().label + "（设备未报告振动马达）\n探测详情：" + feel.probeSummary());
        } else if (!linear) {
            boolean manualOn = feelStreamHaptics.isChecked();
            String hint = manualOn
                    ? "已手动开启微震；若无振感请检查系统「触摸振动/触感反馈」设置"
                    : "未识别为线性马达，默认关闭高频细震；若本机确为线性马达可手动开启";
            motorTierText.setText("马达探测：" + feel.motorTier().label + "（" + hint + "）\n探测详情：" + feel.probeSummary());
        } else {
            motorTierText.setText("马达探测：" + feel.motorTier().label + "（支持精细刻度、拖拽越线与柔和双拍触感）\n探测详情：" + feel.probeSummary());
        }
    }

    private void refreshNotifyDiagnosticsAsync(boolean freshLive) {
        new Thread(() -> {
            SessionNotifier.Diagnostics diag = SessionNotifier.get(this).diagnose(freshLive);
            notifyDiagCache = diag;
            handler.post(() -> {
                if (activityStarted && !TavernService.uiWebVisible) render();
            });
        }, "notify-diag").start();
    }

    private void openNotificationSettings() {
        try {
            startActivity(SessionNotifier.notificationSettingsIntent(this, null));
        } catch (Exception e) {
            Toast.makeText(this, "无法直接打开通知设置，请在系统应用信息中开启", Toast.LENGTH_SHORT).show();
        }
    }

    private void openLiveStatusSettings() {
        try {
            startActivity(LiveStatusController.promotionSettingsIntent(this));
        } catch (Exception e) {
            openNotificationSettings();
        }
    }

    private void sendTestNotification() {
        boolean ok = SessionNotifier.get(this).sendTestNotification();
        if (ok) {
            HapticSoundEngine.get(this).playFinished("test-notify");
            Toast.makeText(this, "已发送测试通知，请下拉通知栏查看", Toast.LENGTH_SHORT).show();
        } else {
            HapticSoundEngine.get(this).playErrorCue("test-notify-blocked");
            Toast.makeText(this, "系统拦截了通知，请先点「通知设置」开启权限", Toast.LENGTH_LONG).show();
        }
        refreshNotifyDiagnosticsAsync(true);
    }

    /** 只在内容变化时更新：每 0.5 秒无条件 setText 会不停发出无障碍事件、触发重绘（耗电，也让 uiautomator 等不到空闲）。 */
    private static void set(TextView view, CharSequence value) {
        if (!value.toString().contentEquals(view.getText())) view.setText(value);
    }

    private static void show(View view, boolean visible) {
        int v = visible ? View.VISIBLE : View.GONE;
        if (view.getVisibility() != v) view.setVisibility(v);
    }

    private long memoryCheckedAt;
    private long memoryCache;

    private long memoryMbCached() {
        if (System.currentTimeMillis() - memoryCheckedAt > 5000) {
            memoryCheckedAt = System.currentTimeMillis();
            memoryCache = memoryMb();
        }
        return memoryCache;
    }

    private int dotColor = -1;
    private int updateDotColor = -1;

    private void render() {
        String url = TavernService.url;
        String phase = TavernService.phase;
        if (url != null && !url.equals(loadedUrl)) {
            loadedUrl = url;
            clearHistoryOnLoad = true;
            web.loadUrl(url);
        }
        boolean showWeb = url != null && !showLauncher;
        boolean wasWeb = web.getVisibility() == View.VISIBLE;
        show(web, showWeb);
        show(launcher, !showWeb);
        root.channel.sync(web, showWeb && prefs().getBoolean("nativeSessionDrawer", true));
        TavernService.uiWebVisible = showWeb;
        syncWebPauseState();
        syncPerformanceSampling();
        if (showWeb) {
            if (!wasWeb) sampleWebColor();
            return;
        }
        applyBarColor(BG);
        maybeShowApkNotice();
        maybeShowRepairReport();
        maybeShowRescueListResult();
        maybeShowRescueReport();
        maybeShowRuntimeCatalogResult();
        maybeShowRuntimeReport();

        String err = TavernService.error;
        int p = TavernService.progress;
        set(statusTitle, err != null ? "出错了" : TavernService.status);
        StringBuilder s = new StringBuilder();
        if (err != null) s.append(err);
        if ("running".equals(phase)) {
            long minutes = (System.currentTimeMillis() - TavernService.runningSince) / 60000;
            s.append("已运行 ").append(minutes).append(" 分钟 · 内存 ").append(memoryMbCached()).append(" MB");
            ThermalMonitor tm = ThermalMonitor.get(this);
            if (tm.isThrottled()) s.append(" · 温控：").append(tm.statusLabel());
            if (TavernService.activeTurnsCount > 0) s.append(" · 活跃生成 ").append(TavernService.activeTurnsCount);
        }
        if (TavernService.autoRestarts > 0) {
            if (s.length() > 0) s.append('\n');
            s.append("本次已自动重启 ").append(TavernService.autoRestarts).append(" 次（上次：").append(TavernService.lastExit).append("）");
        }
        set(statusDetail, s);
        show(statusDetail, s.length() > 0);
        int color = err != null || "failed".equals(phase) ? DANGER : "running".equals(phase) ? OK
                : "stopped".equals(phase) ? MUTED : WARN;
        if (color != dotColor) {
            dotColor = color;
            statusDot.setBackground(shape(color, 0, 6));
        }
        String us = TavernService.updateState;
        boolean updateBusy = "checking".equals(us) || "updating".equals(us) || "downloading".equals(us) || "installing".equals(us);
        boolean busy = p >= 0 || "preparing".equals(phase) || "starting".equals(phase) || "stopping".equals(phase)
                || "updating".equals(phase) || updateBusy;
        show(bar, busy);
        if (bar.isIndeterminate() != (p < 0)) bar.setIndeterminate(p < 0);
        if (p >= 0 && bar.getProgress() != p) bar.setProgress(p);
        enter.setEnabled(url != null);
        set(enter, url != null ? "进入酒馆"
                : "preparing".equals(phase) || "starting".equals(phase) ? "进入酒馆（启动中…）"
                : "stopping".equals(phase) ? "进入酒馆（停止中…）"
                : "updating".equals(phase) ? "进入酒馆（更新中…）"
                : "failed".equals(phase) ? "进入酒馆（启动失败）"
                : "进入酒馆（未启动）");
        boolean active = "running".equals(phase) || "starting".equals(phase) || "preparing".equals(phase);
        set(startStop, active ? "停止" : "启动");
        startStop.setEnabled(!"stopping".equals(phase) && !"updating".equals(phase));
        restart.setEnabled("running".equals(phase) || "failed".equals(phase) || "stopped".equals(phase));

        String msg = TavernService.updateMessage;
        if (updateBusy) {
            String busyTitle = "checking".equals(us) ? "正在检查更新"
                    : "downloading".equals(us) ? "正在下载更新"
                    : "installing".equals(us) ? "正在安装更新"
                    : "正在更新";
            int uColor = "checking".equals(us) ? WARN : ACCENT;
            if (uColor != updateDotColor) {
                updateDotColor = uColor;
                updateStatusDot.setBackground(shape(uColor, 0, 6));
            }
            set(updateStatusTitle, busyTitle);
            show(updateStatusRow, true);
            String detail = msg.isEmpty() || msg.equals(busyTitle) ? "" : msg;
            if (detail.isEmpty() && "updating".equals(us)) detail = "请稍候，更新完成后会自动重启酒馆";
            set(updateText, detail);
            if (updateText.getCurrentTextColor() != MUTED) updateText.setTextColor(MUTED);
            int padLeft = dp(17), padTop = dp(6);
            if (updateText.getPaddingLeft() != padLeft || updateText.getPaddingTop() != padTop) {
                updateText.setPadding(padLeft, padTop, 0, 0);
            }
            show(updateText, !detail.isEmpty());
            show(updateBar, true);
            boolean hasDownloadProgress = "downloading".equals(us) && p >= 0;
            if (updateBar.isIndeterminate() != !hasDownloadProgress) updateBar.setIndeterminate(!hasDownloadProgress);
            if (hasDownloadProgress && updateBar.getProgress() != p) updateBar.setProgress(p);
            show(updateButtonsRow, false);
        } else {
            show(updateStatusRow, false);
            set(updateText, msg.isEmpty() ? "点「检查更新」查看是否有新版本" : msg);
            int textColor = "error".equals(us) ? DANGER : INK;
            if (updateText.getCurrentTextColor() != textColor) updateText.setTextColor(textColor);
            if (updateText.getPaddingLeft() != 0 || updateText.getPaddingTop() != 0) {
                updateText.setPadding(0, 0, 0, 0);
            }
            show(updateText, true);
            show(updateBar, false);
            show(updateButtonsRow, true);
            check.setEnabled(true);
            show(updateAction, "source".equals(us) || "apk".equals(us) || "ready".equals(us));
            set(updateAction, "source".equals(us) ? "立即更新" : "apk".equals(us) ? "下载安装包" : "安装");
        }

        boolean lanOn = prefs().getBoolean("lanAccess", false);
        List<String> urls = TavernService.lanUrls();
        String lanErr = TavernService.lanError;
        if (!lanOn) {
            set(lanStatusText, "关闭时仅本机可访问。开启后可在同一 Wi-Fi 的电脑或平板浏览器里打开酒馆。");
            lanStatusText.setTextColor(MUTED);
            show(lanStatusText, true);
            show(lanUrlText, false);
            show(lanHintText, false);
            show(lanActionsRow, false);
        } else if ("running".equals(phase) && !urls.isEmpty()) {
            set(lanStatusText, "✓ 已开启，在同局域网设备的浏览器打开以下链接：");
            lanStatusText.setTextColor(OK);
            show(lanStatusText, true);
            set(lanUrlText, String.join("\n", urls));
            show(lanUrlText, true);
            show(lanHintText, true);
            show(lanActionsRow, true);
            show(lanCopy, true);
            show(lanShare, true);
            show(lanRefresh, true);
            lanRefresh.setEnabled(true);
        } else {
            show(lanUrlText, false);
            show(lanHintText, false);
            show(lanActionsRow, true);
            show(lanCopy, false);
            show(lanShare, false);
            show(lanRefresh, true);
            boolean transitioning = "preparing".equals(phase) || "starting".equals(phase) || "stopping".equals(phase) || "updating".equals(phase);
            lanRefresh.setEnabled(!transitioning);
            if (lanErr != null && "running".equals(phase)) {
                set(lanStatusText, "⚠ " + lanErr);
                lanStatusText.setTextColor(WARN);
            } else if (transitioning) {
                set(lanStatusText, "正在应用局域网设置，服务就绪后显示访问链接…");
                lanStatusText.setTextColor(MUTED);
            } else {
                set(lanStatusText, "已开启，启动酒馆后生效。");
                lanStatusText.setTextColor(MUTED);
            }
            show(lanStatusText, true);
        }

        PowerManager pm = getSystemService(PowerManager.class);
        boolean exempt = pm.isIgnoringBatteryOptimizations(getPackageName());
        set(keepAliveText, (exempt ? "✓ 已允许后台运行（不受电池优化限制）" : "⚠ 受电池优化限制：锁屏后可能被系统停掉，建议允许后台运行")
                + (TavernService.wakeLockCurrentlyHeld ? "\n当前状态：正在持有按需唤醒锁" : "\n当前状态：空闲低功耗（按需自动唤醒）")
                + (Build.VERSION.SDK_INT >= 31 ? "\nAndroid 12 起系统可能清理应用的后台子进程，酒馆服务被清理后会自动重启。频繁发生时，可在开发者选项里开启「停用子进程限制」。" : ""));
        set(batteryButton, exempt ? "电池优化设置" : "允许后台运行");
        if (notifyDiagText != null) {
            SessionNotifier.Diagnostics diag = notifyDiagCache;
            set(notifyDiagText, diag != null ? diag.summaryLine() : "正在检测通知权限与灵动岛/实时状态支持…");
            if (liveSettingsBtn != null) {
                show(liveSettingsBtn, diag != null && diag.live != null && diag.live.supported);
            }
        }
        set(logsToggle, logsVisible ? "隐藏日志" : "查看日志");
        String logs = logsVisible || err != null ? TavernService.tail() : "";
        set(logText, logs);
        show(logText, !logs.isEmpty());
        if (runtimeHint != null) {
            String rt = TavernService.activeRuntime;
            String rtPrefix = (rt != null && !rt.isEmpty())
                    ? "当前：DSH " + rt + (rt.equals(TavernService.bundledRuntime) ? "（内置）" : "（已切换）") + " · "
                    : "";
            set(runtimeHint, rtPrefix + "可按需下载其他版本，已在本地下载的版本支持完全离线切回；启动失败会自动回退。");
        }
        set(footerText, appVersion() + (TavernService.sourceInfo.isEmpty() ? "" : " · " + TavernService.sourceInfo));
    }

    private String rawAppVersionName() {
        try {
            String v = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return v != null ? v : "";
        } catch (Exception e) {
            return "";
        }
    }

    private String appVersion() {
        String v = rawAppVersionName();
        return v.isEmpty() ? "" : "安装包 " + v;
    }

    private void showAboutDialog() {
        AboutDialog.Palette palette = new AboutDialog.Palette(
                darkMode, BG, CARD, TRACK, SEGMENT_TRACK, SEGMENT_CARD, HAIRLINE, INK, MUTED, ACCENT);
        AboutDialog.show(
                this, dialogBuilder(), palette,
                rawAppVersionName(), TavernService.sourceInfo,
                this::openExternalUrl, this::copyText);
    }

    /** 本应用所有 libnode.so 进程的常驻内存之和（DSH 主进程 + 模板/脚本 worker）。 */
    private long memoryMb() {
        long kb = 0;
        File[] procs = new File("/proc").listFiles();
        if (procs == null) return 0;
        for (File proc : procs) {
            if (!proc.getName().matches("\\d+")) continue;
            try {
                byte[] cmd = java.nio.file.Files.readAllBytes(new File(proc, "cmdline").toPath());
                if (!new String(cmd, StandardCharsets.UTF_8).contains("libnode.so")) continue;
                for (String line : java.nio.file.Files.readAllLines(new File(proc, "status").toPath())) {
                    if (line.startsWith("VmRSS:")) kb += Long.parseLong(line.replaceAll("\\D", ""));
                }
            } catch (Exception ignored) {
            }
        }
        return kb / 1024;
    }

    // ---------------------------------------------------------------- 动作

    private void requestBatteryExemption() {
        PowerManager pm = getSystemService(PowerManager.class);
        if (pm.isIgnoringBatteryOptimizations(getPackageName())) {
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            return;
        }
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        }
    }

    private void shareLogs() {
        StringBuilder text = new StringBuilder(appVersion()).append('\n').append(TavernService.sourceInfo).append("\nAndroid ")
                .append(Build.VERSION.RELEASE).append(" · ").append(Build.MODEL).append(" · ").append(Build.SUPPORTED_ABIS[0]).append("\n\n");
        File dir = new File(getFilesDir(), "logs");
        for (String name : new String[]{"update.log", "runtime-switch.log", "repair.log", "rescue.log", "node.prev.log", "node.log"}) {
            File f = new File(dir, name);
            if (!f.exists()) continue;
            text.append("==== ").append(name).append(" ====\n").append(lastBytes(f, 48 * 1024)).append('\n');
        }
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text.toString())
                .putExtra(Intent.EXTRA_SUBJECT, "DSH Tavern Beta 日志");
        startActivity(Intent.createChooser(send, "分享日志"));
    }

    private void copyText(String label, String text, String toast) {
        ClipboardManager cm = getSystemService(ClipboardManager.class);
        if (cm != null) {
            cm.setPrimaryClip(ClipData.newPlainText(label, text));
            Toast.makeText(this, toast, Toast.LENGTH_SHORT).show();
        }
    }

    private void onAgyToggled() {
        boolean enabled = agyToggle != null && agyToggle.isChecked();
        if ("running".equals(TavernService.phase) || "starting".equals(TavernService.phase)) {
            dialogBuilder()
                    .setTitle(enabled ? "已开启 dsh-agy-link" : "已关闭 dsh-agy-link")
                    .setMessage("需要重启酒馆服务才能生效，是否立即重启？")
                    .setPositiveButton("立即重启", (d, w) -> send(TavernService.ACTION_RESTART))
                    .setNegativeButton("稍后", null)
                    .show();
        } else {
            Toast.makeText(this, enabled ? "已开启 dsh-agy-link，启动酒馆后生效" : "已关闭 dsh-agy-link，启动酒馆后生效", Toast.LENGTH_SHORT).show();
        }
    }

    private static boolean isAuthUrl(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost() != null ? uri.getHost().toLowerCase(java.util.Locale.ROOT) : "";
        String raw = uri.toString().toLowerCase(java.util.Locale.ROOT);
        return host.equals("accounts.google.com")
                || host.endsWith(".accounts.google.com")
                || raw.contains("oauth")
                || raw.contains("redirect_uri=http://127.0.0.1")
                || raw.contains("redirect_uri=http%3a%2f%2f127.0.0.1");
    }

    private void openExternalUrl(Uri uri) {
        if (uri == null) return;
        if (!isAuthUrl(uri)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
            }
            return;
        }
        String urlText = uri.toString();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(14), dp(20), dp(4));
        TextView hint = label(box, 13, MUTED, false);
        hint.setText("可直接打开系统浏览器完成登录，或复制地址到其他已开启代理的浏览器中打开。");
        TextView urlView = label(box, 11, INK, false);
        urlView.setTypeface(Typeface.MONOSPACE);
        urlView.setTextIsSelectable(true);
        urlView.setText(urlText);
        urlView.setBackground(shape(TRACK, 0, 10));
        urlView.setPadding(dp(10), dp(8), dp(10), dp(8));
        ((LinearLayout.LayoutParams) urlView.getLayoutParams()).topMargin = dp(10);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        dialogBuilder()
                .setTitle("浏览器授权登录")
                .setView(scroll)
                .setPositiveButton("打开浏览器", (d, w) -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception e) {
                        Toast.makeText(this, "无法打开浏览器，请复制地址手动打开", Toast.LENGTH_SHORT).show();
                    }
                })
                .setNeutralButton("复制地址", (d, w) -> copyText("Google 授权登录地址", urlText, "已复制授权地址"))
                .setNegativeButton("取消", null)
                .show();
    }

    private void copyLanUrl() {
        List<String> urls = TavernService.lanUrls();
        if (urls.isEmpty()) return;
        copyText("DSH Tavern 局域网链接", urls.get(0), "已复制局域网访问链接");
    }

    private void shareLanUrl() {
        List<String> urls = TavernService.lanUrls();
        if (urls.isEmpty()) return;
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, String.join("\n", urls))
                .putExtra(Intent.EXTRA_SUBJECT, "DSH Tavern 局域网访问链接");
        startActivity(Intent.createChooser(send, "分享局域网访问链接"));
    }

    private static String lastBytes(File f, int max) {
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            long start = Math.max(0, raf.length() - max);
            byte[] buf = new byte[(int) (raf.length() - start)];
            raf.seek(start);
            raf.readFully(buf);
            return new String(buf, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "（读取失败：" + e + "）";
        }
    }

    private void onUpdateAction() {
        String us = TavernService.updateState;
        if ("source".equals(us)) {
            dialogBuilder().setTitle("立即更新")
                    .setMessage(TavernService.updateMessage + "\n\n更新时酒馆会重启一次；新版本起不来会自动回退。")
                    .setPositiveButton("更新", (d, w) -> {
                        TavernService.updateState = "updating";
                        TavernService.updateMessage = "正在准备更新";
                        send(TavernService.ACTION_SOURCE_UPDATE);
                        render();
                    })
                    .setNegativeButton("取消", null).show();
        } else if ("apk".equals(us)) {
            TavernService.updateState = "downloading";
            TavernService.updateMessage = "正在准备下载安装包";
            send(TavernService.ACTION_DOWNLOAD_APK);
            render();
        } else if ("ready".equals(us) && TavernService.apkFile != null) {
            installApk(new File(TavernService.apkFile));
        }
    }

    // ---------------------------------------------------------------- 新版安装包提示

    private long noticeShownFor = -1;
    private AlertDialog noticeDialog;

    /** 停在启动页时弹一次：同一版本每次打开应用最多弹一次；「跳过此版本」后不再弹（强制更新除外）。 */
    private void maybeShowApkNotice() {
        org.json.JSONObject notice = TavernService.apkNotice;
        if (notice == null || isFinishing() || (noticeDialog != null && noticeDialog.isShowing())) return;
        long code = notice.optLong("versionCode");
        if (code == noticeShownFor) return;
        noticeShownFor = code;
        boolean forced = TavernService.apkForced;
        String page = notice.optString("page");
        String browserUrl = page.isEmpty() ? notice.optString("url") : page;
        AlertDialog.Builder b = dialogBuilder()
                .setTitle(forced ? "需要更新安装包" : "有新版安装包")
                .setMessage(TavernService.apkMessage(notice) + "\n\n当前：" + appVersion()
                        + (forced ? "\n当前版本已停止支持，请更新后继续使用。" : "")
                        + "\n覆盖安装后存档和设置保留。")
                .setPositiveButton("下载安装", (d, w) -> {
                    TavernService.apkRelease = notice;
                    TavernService.updateState = "downloading";
                    TavernService.updateMessage = "正在准备下载安装包";
                    send(TavernService.ACTION_DOWNLOAD_APK);
                    render();
                })
                .setNeutralButton("浏览器下载", (d, w) -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(browserUrl)));
                    } catch (Exception e) {
                        Toast.makeText(this, "无法打开浏览器：" + browserUrl, Toast.LENGTH_LONG).show();
                    }
                });
        if (forced) b.setCancelable(false);
        else b.setNegativeButton("跳过此版本", (d, w) -> {
            prefs().edit().putLong("skipApkVersion", code).apply();
            send(TavernService.ACTION_PREFS);
        });
        noticeDialog = b.show();
    }

    // ---------------------------------------------------------------- 高级：修复酒馆

    private long repairShownAt;

    // ---------------------------------------------------------------- 高级：性能基准（TEST_LOOP）

    private void confirmBenchmark() {
        dialogBuilder()
                .setTitle("性能基准测试")
                .setMessage("会重启酒馆，临时切换到内置的固定输出模型（固定节奏、固定长度，不连外网），"
                        + "自动选「性能基准卡」、发一条消息，采集流式渲染与滚动的帧间隔、长任务、内存、电量与温控；"
                        + "测完恢复原来的模型配置。\n\n结果写入应用外部文件目录（Android/data/.../files/bench/result.json），"
                        + "也保存在应用内部 files/bench/。")
                .setPositiveButton("开始测试", (d, w) -> startBenchmark())
                .setNegativeButton("取消", null)
                .show();
    }

    private void startBenchmark() {
        if (PerfBenchmark.isRequested()) {
            Toast.makeText(this, "基准测试已经在进行中", Toast.LENGTH_SHORT).show();
            return;
        }
        PerfBenchmark.request(this, null, false);
        showLauncher = false;
        send(TavernService.ACTION_RESTART);
        render();
    }

    private void onBenchmarkFinished(boolean ok, String savedPath, JSONObject report, boolean autoFinish) {
        if (autoFinish) {
            finish();
            return;
        }
        showLauncher = true;
        render();
        String summary = report != null ? report.optString("summary", "") : "";
        StringBuilder message = new StringBuilder(summary);
        if (savedPath != null) message.append("\n\n结果文件：\n").append(savedPath);
        dialogBuilder()
                .setTitle(ok ? "性能基准完成" : "性能基准未完成")
                .setMessage(message.toString())
                .setPositiveButton("知道了", null)
                .show();
        send(TavernService.ACTION_RESTART);
    }

    private void confirmRepair() {
        dialogBuilder()
                .setTitle("修复酒馆")
                .setMessage("会先停止酒馆，然后：\n"
                        + "· 清理更新中途留下的残留文件\n"
                        + "· 检查存档、人物卡和设置，修好写到一半的文件；损坏且没有备份的移到隔离目录，不会删除\n"
                        + "· 重新解出安装包自带的程序文件（会撤销应用内更新）\n\n"
                        + "通常一分钟内完成，完成后自动启动酒馆。")
                .setPositiveButton("开始修复", (d, w) -> {
                    repairShownAt = TavernService.repairReportAt;
                    showLauncher = true;
                    send(TavernService.ACTION_REPAIR);
                    render();
                })
                .setNegativeButton("取消", null)
                .show();
    }

    /** 修复完成后在启动页弹一次结果。 */
    private void maybeShowRepairReport() {
        long at = TavernService.repairReportAt;
        String report = TavernService.repairReport;
        if (at == 0 || at == repairShownAt || report == null) return;
        repairShownAt = at;
        AlertDialog.Builder b = dialogBuilder()
                .setTitle(TavernService.repairOk ? "修复完成" : "修复未能解决问题")
                .setMessage(report)
                .setPositiveButton(TavernService.repairOk ? "进入酒馆" : "知道了", (d, w) -> {
                    if (TavernService.repairOk) {
                        showLauncher = false;
                        render();
                    }
                });
        if (!TavernService.repairOk) {
            b.setNegativeButton("救援存档", (d, w) -> startRescueList());
            b.setNeutralButton("分享日志", (d, w) -> shareLogs());
        }
        b.show();
    }

    // ---------------------------------------------------------------- 高级：救援存档

    private long rescueShownAt;
    private long rescueListShownAt;
    private boolean rescueScanPending;
    private AlertDialog rescueScanDialog;

    private static final Set<String> RESCUE_DOMAIN_KINDS = new LinkedHashSet<>(
            Arrays.asList("cards", "worldbooks", "presets", "prompts", "profile", "regex"));

    private void confirmRescueExport() {
        startRescueList();
    }

    private void startRescueList() {
        rescueListShownAt = TavernService.rescueListAt;
        rescueScanPending = true;
        send(TavernService.ACTION_RESCUE_LIST);
        if (rescueScanDialog != null && rescueScanDialog.isShowing()) rescueScanDialog.dismiss();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.HORIZONTAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(22), dp(18), dp(22), dp(18));
        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminateTintList(ColorStateList.valueOf(ACCENT));
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(dp(28), dp(28));
        sp.rightMargin = dp(14);
        box.addView(spinner, sp);
        TextView msg = label(box, 14, INK, false);
        msg.setText("正在扫描可导出的存档与资源…");
        rescueScanDialog = dialogBuilder()
                .setTitle("救援存档")
                .setView(box)
                .setNegativeButton("取消", (d, w) -> rescueScanPending = false)
                .setOnCancelListener(d -> rescueScanPending = false)
                .create();
        rescueScanDialog.show();
    }

    private void maybeShowRescueListResult() {
        long at = TavernService.rescueListAt;
        if (!rescueScanPending || at == 0 || at == rescueListShownAt) return;
        rescueListShownAt = at;
        rescueScanPending = false;
        if (rescueScanDialog != null && rescueScanDialog.isShowing()) rescueScanDialog.dismiss();
        rescueScanDialog = null;
        JSONObject catalog = TavernService.rescueCatalog;
        if (catalog != null) {
            showRescuePickerDialog(catalog);
            return;
        }
        String err = TavernService.rescueListError != null ? TavernService.rescueListError : "未知错误";
        dialogBuilder()
                .setTitle("标准导出扫描失败")
                .setMessage("无法读取标准导出目录（" + err + "）。\n\n"
                        + "仍可使用兜底模式把全部用户原始文件流式打包成 ZIP（不能直接从酒馆导入，可用于手动恢复或排查；可能含 API key，请妥善保管）。")
                .setPositiveButton("打包原始数据（兜底）", (d, w) -> startRescueExport(null, false, true))
                .setNegativeButton("取消", null)
                .show();
    }

    private ColorStateList checkTint() {
        return new ColorStateList(new int[][]{{android.R.attr.state_checked}, {}}, new int[]{ACCENT, MUTED});
    }

    /** 与酒馆「导出」页一致的分组/板块/逐项勾选弹窗，支持快速选择与「含对话配图」开关。 */
    private void showRescuePickerDialog(JSONObject catalog) {
        JSONArray groupsArr = catalog.optJSONArray("groups");
        JSONArray partsArr = catalog.optJSONArray("parts");
        Map<String, List<JSONObject>> byGroup = new LinkedHashMap<>();
        List<JSONObject> allNonEmptyParts = new ArrayList<>();
        if (partsArr != null) {
            for (int i = 0; i < partsArr.length(); i++) {
                JSONObject part = partsArr.optJSONObject(i);
                if (part == null) continue;
                JSONArray items = part.optJSONArray("items");
                if (items == null || items.length() == 0) continue;
                allNonEmptyParts.add(part);
                String gid = part.optString("group", "other");
                byGroup.computeIfAbsent(gid, k -> new ArrayList<>()).add(part);
            }
        }
        if (allNonEmptyParts.isEmpty()) {
            dialogBuilder()
                    .setTitle("救援存档")
                    .setMessage("没有找到可导出的存档、人物卡或设置。")
                    .setPositiveButton("知道了", null)
                    .show();
            return;
        }

        // selection: kind -> set of selected item keys
        Map<String, Set<String>> selected = new LinkedHashMap<>();
        Map<String, CheckBox> partBoxes = new LinkedHashMap<>();
        Map<String, TextView> partSubtitles = new LinkedHashMap<>();
        Map<String, Map<String, CheckBox>> itemBoxes = new LinkedHashMap<>();
        Map<String, JSONObject> partByKind = new LinkedHashMap<>();
        boolean[] syncing = {false};

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(18), dp(12), dp(18), dp(12));
        content.setBackgroundColor(BG);

        TextView intro = label(content, 12, MUTED, false);
        intro.setText("可按板块或展开逐项勾选导出（.dshtransfer，不含 API key）。采用流式写盘防内存溢出；导出期间会短暂暂停酒馆，完成后自动恢复。");

        LinearLayout quickRow = row(content, 10);
        Button btnAll = secondary(quickRow, "全部", false, null);
        Button btnDomains = secondary(quickRow, "设定与写法", false, null);
        Button btnClear = secondary(quickRow, "清空", false, null);
        for (Button b : new Button[]{btnAll, btnDomains, btnClear}) {
            b.setPadding(dp(12), 0, dp(12), 0);
            b.setTextSize(13);
            ((LinearLayout.LayoutParams) b.getLayoutParams()).height = dp(34);
        }

        TextView summaryView = label(content, 13, INK, true);
        summaryView.setPadding(dp(2), dp(10), dp(2), dp(2));
        TextView warnView = label(content, 12, WARN, false);
        warnView.setPadding(dp(2), 0, dp(2), dp(4));
        show(warnView, false);

        CheckBox imagesBox = new CheckBox(this);
        imagesBox.setText("含对话配图（勾选对话与存档时可用）");
        imagesBox.setTextSize(13);
        imagesBox.setTextColor(INK);
        imagesBox.setButtonTintList(checkTint());
        imagesBox.setChecked(false);
        imagesBox.setEnabled(false);

        final AlertDialog[] holder = new AlertDialog[1];

        Runnable refreshUi = () -> {
            syncing[0] = true;
            int totalKinds = 0;
            int totalItems = 0;
            long totalBytes = 0;
            boolean hasZeroSizeSelected = false;
            for (JSONObject part : allNonEmptyParts) {
                String kind = part.optString("kind");
                String unit = part.optString("unit", "项");
                JSONArray items = part.optJSONArray("items");
                int count = items != null ? items.length() : 0;
                Set<String> chosen = selected.get(kind);
                int chosenCount = chosen != null ? chosen.size() : 0;
                long chosenBytes = 0;
                long partTotalBytes = 0;
                Map<String, CheckBox> boxes = itemBoxes.get(kind);
                for (int i = 0; i < count; i++) {
                    JSONObject item = items.optJSONObject(i);
                    if (item == null) continue;
                    String key = item.optString("key");
                    long b = Math.max(0L, item.optLong("bytes", 0L));
                    partTotalBytes += b;
                    boolean isPicked = chosen != null && chosen.contains(key);
                    if (isPicked) {
                        chosenBytes += b;
                        if (b == 0) hasZeroSizeSelected = true;
                    }
                    if (boxes != null && boxes.containsKey(key)) {
                        CheckBox ib = boxes.get(key);
                        if (ib.isChecked() != isPicked) ib.setChecked(isPicked);
                    }
                }
                CheckBox pb = partBoxes.get(kind);
                if (pb != null) {
                    boolean checked = count > 0 && chosenCount == count;
                    if (pb.isChecked() != checked) pb.setChecked(checked);
                }
                TextView sub = partSubtitles.get(kind);
                if (sub != null) {
                    String totalSizeStr = partTotalBytes > 0 ? TavernService.formatBytes(partTotalBytes) : "按需生成";
                    if (chosenCount == 0) {
                        sub.setText(count + " " + unit + " · 共 " + totalSizeStr);
                    } else if (chosenCount == count) {
                        sub.setText("已全选 " + count + " " + unit + " · " + (chosenBytes > 0 ? TavernService.formatBytes(chosenBytes) : "按需生成"));
                    } else {
                        sub.setText("已选 " + chosenCount + "/" + count + " " + unit + " · " + (chosenBytes > 0 ? TavernService.formatBytes(chosenBytes) : "按需生成"));
                    }
                }
                if (chosenCount > 0) {
                    totalKinds++;
                    totalItems += chosenCount;
                    totalBytes += chosenBytes;
                }
            }
            Set<String> chatsChosen = selected.get("chats");
            boolean chatsPicked = chatsChosen != null && !chatsChosen.isEmpty();
            imagesBox.setEnabled(chatsPicked);
            imagesBox.setTextColor(chatsPicked ? INK : MUTED);
            if (!chatsPicked && imagesBox.isChecked()) imagesBox.setChecked(false);

            if (totalItems == 0) {
                summaryView.setText("请至少选择一个板块或条目");
                summaryView.setTextColor(MUTED);
                show(warnView, false);
            } else {
                String sizeNote = totalBytes > 0
                        ? (hasZeroSizeSelected ? "，已知约 " + TavernService.formatBytes(totalBytes) + "（存档按需生成）" : "，约 " + TavernService.formatBytes(totalBytes))
                        : "（体积导出时生成）";
                summaryView.setText("已选 " + totalKinds + " 个板块，共 " + totalItems + " 项" + sizeNote);
                summaryView.setTextColor(INK);
                if (totalBytes > 800L * 1024 * 1024) {
                    warnView.setText("预计体积接近 1 GB 单包上限，建议分批勾选或取消「含对话配图」。");
                    show(warnView, true);
                } else {
                    show(warnView, false);
                }
            }
            if (holder[0] != null) {
                Button ok = holder[0].getButton(AlertDialog.BUTTON_POSITIVE);
                if (ok != null) ok.setEnabled(totalItems > 0);
            }
            syncing[0] = false;
        };

        // 渲染分组与板块
        List<String[]> groupDefs = new ArrayList<>();
        Set<String> seenGroups = new LinkedHashSet<>();
        if (groupsArr != null) {
            for (int i = 0; i < groupsArr.length(); i++) {
                JSONObject g = groupsArr.optJSONObject(i);
                if (g == null) continue;
                String id = g.optString("id");
                String title = g.optString("title", id);
                if (byGroup.containsKey(id)) {
                    groupDefs.add(new String[]{id, title});
                    seenGroups.add(id);
                }
            }
        }
        for (String gid : byGroup.keySet()) {
            if (!seenGroups.contains(gid)) groupDefs.add(new String[]{gid, "其他"});
        }

        for (String[] gd : groupDefs) {
            List<JSONObject> groupParts = byGroup.get(gd[0]);
            if (groupParts == null || groupParts.isEmpty()) continue;
            TextView gh = label(content, 13, MUTED, true);
            gh.setText(gd[1]);
            gh.setPadding(dp(2), dp(12), 0, dp(6));

            for (JSONObject part : groupParts) {
                String kind = part.optString("kind");
                String labelText = part.optString("label", kind);
                String privacy = part.optString("privacy", "");
                JSONArray items = part.optJSONArray("items");
                int count = items != null ? items.length() : 0;
                partByKind.put(kind, part);

                LinearLayout pCard = new LinearLayout(this);
                pCard.setOrientation(LinearLayout.VERTICAL);
                pCard.setBackground(shape(CARD, HAIRLINE, 12));
                pCard.setPadding(dp(10), dp(8), dp(10), dp(8));
                content.addView(pCard, lp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 6));

                LinearLayout headRow = row(pCard, 0);
                CheckBox pBox = new CheckBox(this);
                pBox.setButtonTintList(checkTint());
                headRow.addView(pBox);
                partBoxes.put(kind, pBox);

                LinearLayout infoCol = new LinearLayout(this);
                infoCol.setOrientation(LinearLayout.VERTICAL);
                infoCol.setPadding(dp(4), 0, dp(6), 0);
                headRow.addView(infoCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));

                TextView titleView = label(infoCol, 15, INK, true);
                titleView.setText(privacy.isEmpty() ? labelText : labelText + "  ·  " + privacy);
                TextView subView = label(infoCol, 12, MUTED, false);
                partSubtitles.put(kind, subView);

                LinearLayout itemsContainer = new LinearLayout(this);
                itemsContainer.setOrientation(LinearLayout.VERTICAL);
                itemsContainer.setPadding(dp(28), dp(6), dp(2), dp(2));
                show(itemsContainer, false);

                if (count > 1 || "chats".equals(kind) || "cards".equals(kind) || "assets".equals(kind)) {
                    TextView expandBtn = label(headRow, 12, ACCENT, true);
                    expandBtn.setText("展开 ▾");
                    expandBtn.setPadding(dp(8), dp(6), dp(4), dp(6));
                    expandBtn.setOnClickListener(v -> {
                        boolean opening = itemsContainer.getVisibility() != View.VISIBLE;
                        show(itemsContainer, opening);
                        expandBtn.setText(opening ? "收起 ▴" : "展开 ▾");
                    });
                }

                Map<String, CheckBox> kindItemBoxes = new LinkedHashMap<>();
                itemBoxes.put(kind, kindItemBoxes);
                if (count > 0) {
                    View line = new View(this);
                    line.setBackgroundColor(HAIRLINE);
                    itemsContainer.addView(line, lp(LinearLayout.LayoutParams.MATCH_PARENT, dp(1), 0));
                    for (int i = 0; i < count; i++) {
                        JSONObject item = items.optJSONObject(i);
                        if (item == null) continue;
                        String key = item.optString("key");
                        String title = item.optString("title", key);
                        String meta = item.optString("meta", "");
                        long b = Math.max(0L, item.optLong("bytes", 0L));

                        LinearLayout iRow = row(itemsContainer, 4);
                        CheckBox iBox = new CheckBox(this);
                        iBox.setButtonTintList(checkTint());
                        iRow.addView(iBox);
                        kindItemBoxes.put(key, iBox);

                        LinearLayout iCol = new LinearLayout(this);
                        iCol.setOrientation(LinearLayout.VERTICAL);
                        iCol.setPadding(dp(2), 0, 0, 0);
                        iRow.addView(iCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
                        TextView iTitle = label(iCol, 13, INK, false);
                        iTitle.setText(title);
                        String sizePart = b > 0 ? TavernService.formatBytes(b) : "导出时生成";
                        TextView iMeta = label(iCol, 11, MUTED, false);
                        iMeta.setText(meta.isEmpty() ? sizePart : meta + " · " + sizePart);

                        iBox.setOnCheckedChangeListener((btn, checked) -> {
                            if (syncing[0]) return;
                            Set<String> set = selected.computeIfAbsent(kind, k -> new LinkedHashSet<>());
                            if (checked) set.add(key);
                            else set.remove(key);
                            if (set.isEmpty()) selected.remove(kind);
                            refreshUi.run();
                        });
                        iCol.setOnClickListener(v -> iBox.setChecked(!iBox.isChecked()));
                    }
                    pCard.addView(itemsContainer);
                }

                pBox.setOnCheckedChangeListener((btn, checked) -> {
                    if (syncing[0]) return;
                    if (checked) {
                        Set<String> set = new LinkedHashSet<>();
                        for (int i = 0; i < count; i++) {
                            JSONObject item = items.optJSONObject(i);
                            if (item != null) set.add(item.optString("key"));
                        }
                        if (!set.isEmpty()) selected.put(kind, set);
                    } else {
                        selected.remove(kind);
                    }
                    refreshUi.run();
                });
                infoCol.setOnClickListener(v -> pBox.setChecked(!pBox.isChecked()));
            }
        }

        // 「含对话配图」选项卡
        LinearLayout optCard = new LinearLayout(this);
        optCard.setOrientation(LinearLayout.VERTICAL);
        optCard.setBackground(shape(CARD, HAIRLINE, 12));
        optCard.setPadding(dp(10), dp(8), dp(12), dp(8));
        content.addView(optCard, lp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 12));
        optCard.addView(imagesBox);
        TextView imgHint = label(optCard, 11, MUTED, false);
        imgHint.setText("默认不带配图；带上场景配图会明显增大导出包体积。");
        imgHint.setPadding(dp(32), 0, 0, 0);

        btnAll.setOnClickListener(v -> {
            selected.clear();
            for (JSONObject part : allNonEmptyParts) {
                String kind = part.optString("kind");
                JSONArray items = part.optJSONArray("items");
                if (items == null || items.length() == 0) continue;
                Set<String> set = new LinkedHashSet<>();
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.optJSONObject(i);
                    if (item != null) set.add(item.optString("key"));
                }
                if (!set.isEmpty()) selected.put(kind, set);
            }
            refreshUi.run();
        });
        btnDomains.setOnClickListener(v -> {
            selected.clear();
            for (JSONObject part : allNonEmptyParts) {
                String kind = part.optString("kind");
                if (!RESCUE_DOMAIN_KINDS.contains(kind)) continue;
                JSONArray items = part.optJSONArray("items");
                if (items == null || items.length() == 0) continue;
                Set<String> set = new LinkedHashSet<>();
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.optJSONObject(i);
                    if (item != null) set.add(item.optString("key"));
                }
                if (!set.isEmpty()) selected.put(kind, set);
            }
            refreshUi.run();
        });
        btnClear.setOnClickListener(v -> {
            selected.clear();
            refreshUi.run();
        });

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        scroll.addView(content);

        AlertDialog dialog = dialogBuilder()
                .setTitle("选择要救援导出的内容")
                .setView(scroll)
                .setPositiveButton("开始导出", (d, w) -> {
                    JSONObject payload = new JSONObject();
                    try {
                        for (Map.Entry<String, Set<String>> e : selected.entrySet()) {
                            if (e.getValue() == null || e.getValue().isEmpty()) continue;
                            JSONArray arr = new JSONArray();
                            for (String k : e.getValue()) arr.put(k);
                            payload.put(e.getKey(), arr);
                        }
                    } catch (Exception ignored) {
                    }
                    if (payload.length() == 0) return;
                    startRescueExport(payload.toString(), imagesBox.isChecked(), false);
                })
                .setNegativeButton("取消", null)
                .create();
        holder[0] = dialog;
        dialog.setOnShowListener(d -> refreshUi.run());
        refreshUi.run();
        dialog.show();
    }

    private void startRescueExport(String selectionJson, boolean includeImages, boolean rawOnly) {
        rescueShownAt = TavernService.rescueReportAt;
        showLauncher = true;
        Intent intent = TavernService.intent(this, TavernService.ACTION_RESCUE_EXPORT);
        if (selectionJson != null) intent.putExtra(TavernService.EXTRA_RESCUE_SELECTION, selectionJson);
        intent.putExtra(TavernService.EXTRA_RESCUE_INCLUDE_IMAGES, includeImages);
        intent.putExtra(TavernService.EXTRA_RESCUE_RAW_ONLY, rawOnly);
        startForegroundService(intent);
        render();
    }

    private void cleanupRescueCache(boolean toast) {
        send(TavernService.ACTION_RESCUE_CLEANUP);
        if (toast) Toast.makeText(this, "已清理救援临时缓存", Toast.LENGTH_SHORT).show();
    }

    /** 救援导出完成后在启动页弹一次结果，成功时可直接用系统文档选择器保存到手机存储，保存或关闭后自动清理缓存。 */
    private void maybeShowRescueReport() {
        long at = TavernService.rescueReportAt;
        String report = TavernService.rescueReport;
        if (at == 0 || at == rescueShownAt || report == null) return;
        rescueShownAt = at;
        boolean hasFile = TavernService.rescueOk && TavernService.rescueFile != null;
        AlertDialog.Builder b = dialogBuilder()
                .setTitle(TavernService.rescueOk ? (TavernService.rescueIsRaw ? "已打包原始数据" : "救援存档已就绪") : "救援存档失败")
                .setMessage(report);
        if (hasFile) {
            b.setCancelable(false);
            b.setPositiveButton("保存到文件", (d, w) -> pickRescueDestination());
            b.setNegativeButton("关闭（释放缓存）", (d, w) -> cleanupRescueCache(true));
        } else {
            b.setPositiveButton("知道了", null);
            b.setNeutralButton("分享日志", (d, w) -> shareLogs());
        }
        b.show();
    }

    private void pickRescueDestination() {
        String name = TavernService.rescueFileName;
        if (name == null || name.isEmpty()) name = TavernService.rescueIsRaw ? "DSH酒馆原始数据包.zip" : "DSH酒馆救援备份.dshtransfer";
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(TavernService.rescueIsRaw ? "application/zip" : "application/octet-stream")
                .putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(intent, SAVE_RESCUE);
        } catch (Exception e) {
            Toast.makeText(this, "无法打开系统保存窗口：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void copyRescueTo(Uri destination) {
        String srcPath = TavernService.rescueFile;
        String name = TavernService.rescueFileName;
        if (srcPath == null) {
            Toast.makeText(this, "备份文件已失效，请重新救援导出", Toast.LENGTH_LONG).show();
            return;
        }
        File src = new File(srcPath);
        if (!src.isFile()) {
            Toast.makeText(this, "备份文件不存在，请重新救援导出", Toast.LENGTH_LONG).show();
            return;
        }
        Toast.makeText(this, "正在保存备份文件…", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            try (InputStream in = new FileInputStream(src);
                 OutputStream out = getContentResolver().openOutputStream(destination, "w")) {
                if (out == null) throw new java.io.IOException("无法写入目标文件");
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                out.flush();
                // 保存完成后立即删掉应用缓存里的临时副本，不长期占用手机空间。
                cleanupRescueCache(false);
                handler.post(() -> Toast.makeText(this, "已保存并清理临时缓存：" + (name != null ? name : src.getName()), Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                handler.post(() -> Toast.makeText(this, "保存失败：" + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }, "save-rescue").start();
    }

    // ---------------------------------------------------------------- 高级：DSH 运行环境切换

    private long runtimeCatalogShownAt;
    private long runtimeReportShownAt;
    private AlertDialog runtimeScanDialog;
    private AlertDialog runtimeDialog;

    private void startRuntimeList() {
        runtimeCatalogShownAt = TavernService.runtimeCatalogAt;
        if (runtimeScanDialog != null && runtimeScanDialog.isShowing()) runtimeScanDialog.dismiss();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.HORIZONTAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(20), dp(18), dp(20), dp(18));
        ProgressBar spin = new ProgressBar(this);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(dp(26), dp(26));
        sp.rightMargin = dp(14);
        box.addView(spin, sp);
        TextView tv = label(box, 14, INK, false);
        tv.setText("正在读取本地与可用的 DSH 运行环境…");
        runtimeScanDialog = dialogBuilder()
                .setTitle("DSH 运行环境")
                .setView(box)
                .setNegativeButton("取消", (d, w) -> runtimeCatalogShownAt = Long.MAX_VALUE)
                .show();
        send(TavernService.ACTION_RUNTIME_LIST);
    }

    private void maybeShowRuntimeCatalogResult() {
        long at = TavernService.runtimeCatalogAt;
        if (at == 0 || at <= runtimeCatalogShownAt) return;
        runtimeCatalogShownAt = at;
        if (runtimeScanDialog != null && runtimeScanDialog.isShowing()) {
            runtimeScanDialog.dismiss();
            runtimeScanDialog = null;
        }
        JSONObject catalog = TavernService.runtimeCatalog;
        if (catalog == null) {
            String err = TavernService.runtimeCatalogError;
            dialogBuilder()
                    .setTitle("无法读取运行环境列表")
                    .setMessage(err != null && !err.isEmpty() ? err : "请稍后重试。")
                    .setPositiveButton("知道了", null)
                    .show();
            return;
        }
        showRuntimeManagerDialog(catalog);
    }

    static int compareSemverSimple(String a, String b) {
        if (a == null) a = "";
        if (b == null) b = "";
        String[] pa = a.split("-", 2);
        String[] pb = b.split("-", 2);
        String[] ca = pa[0].split("\\.");
        String[] cb = pb[0].split("\\.");
        for (int i = 0; i < 3; i++) {
            int va = i < ca.length ? parseIntSafe(ca[i]) : 0;
            int vb = i < cb.length ? parseIntSafe(cb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        boolean hasPreA = pa.length > 1 && !pa[1].isEmpty();
        boolean hasPreB = pb.length > 1 && !pb[1].isEmpty();
        if (!hasPreA && !hasPreB) return 0;
        if (!hasPreA) return 1;
        if (!hasPreB) return -1;
        String[] preA = pa[1].split("\\.");
        String[] preB = pb[1].split("\\.");
        int n = Math.max(preA.length, preB.length);
        for (int i = 0; i < n; i++) {
            if (i >= preA.length) return -1;
            if (i >= preB.length) return 1;
            String sa = preA[i], sb = preB[i];
            if (sa.equals(sb)) continue;
            boolean numA = sa.matches("\\d+");
            boolean numB = sb.matches("\\d+");
            if (numA && numB) return Integer.compare(parseIntSafe(sa), parseIntSafe(sb));
            if (numA != numB) return numA ? -1 : 1;
            return sa.compareTo(sb);
        }
        return 0;
    }

    private static int parseIntSafe(String s) {
        try {
            return Integer.parseInt(s.trim());
        } catch (Exception e) {
            return 0;
        }
    }

    private void showRuntimeManagerDialog(JSONObject catalog) {
        if (runtimeDialog != null && runtimeDialog.isShowing()) runtimeDialog.dismiss();
        String activeId = catalog.optString("active", "");
        String nodeVer = catalog.optString("nodeVersion", "");
        String allowedRange = catalog.optString("allowedRange", "");
        String remoteWarning = catalog.optString("remoteWarning", "");
        JSONArray items = catalog.optJSONArray("items");

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(18), dp(12), dp(18), dp(8));

        TextView meta = label(container, 12, MUTED, false);
        StringBuilder metaText = new StringBuilder();
        if (!activeId.isEmpty()) metaText.append("当前运行：DSH ").append(activeId);
        if (!nodeVer.isEmpty()) {
            if (metaText.length() > 0) metaText.append(" · ");
            metaText.append("Node ").append(nodeVer);
        }
        if (!allowedRange.isEmpty()) {
            if (metaText.length() > 0) metaText.append("\n");
            metaText.append("当前酒馆支持范围：").append(allowedRange);
        }
        meta.setText(metaText.toString());

        if (!remoteWarning.isEmpty()) {
            TextView warn = label(container, 12, WARN, false);
            warn.setText("⚠ " + remoteWarning);
            warn.setPadding(0, dp(6), 0, dp(4));
        }

        if (items == null || items.length() == 0) {
            TextView empty = label(container, 14, MUTED, false);
            empty.setText("未找到可用的 DSH 运行环境。");
            empty.setPadding(0, dp(14), 0, dp(8));
        } else {
            for (int i = 0; i < items.length(); i++) {
                final JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                final String id = item.optString("id");
                final String ver = item.optString("version", id);
                final String title = item.optString("label", "DSH " + ver);
                final boolean isActive = item.optBoolean("active", false);
                final boolean isBundled = item.optBoolean("bundled", false);
                final boolean installed = item.optBoolean("installed", false);
                final boolean offlineReady = item.optBoolean("offlineReady", false);
                final boolean compatible = item.optBoolean("compatible", true);
                final String reason = item.optString("reason", "");
                final String notes = item.optString("notes", "");
                final long size = item.optLong("size", 0);
                final long unpacked = item.optLong("unpackedSize", 0);

                LinearLayout cardBox = new LinearLayout(this);
                cardBox.setOrientation(LinearLayout.VERTICAL);
                cardBox.setBackground(shape(isActive ? TRACK : CARD, isActive ? ACCENT : HAIRLINE, 12));
                cardBox.setPadding(dp(12), dp(10), dp(12), dp(10));
                container.addView(cardBox, lp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 10));

                TextView nameView = label(cardBox, 15, compatible ? INK : MUTED, true);
                StringBuilder badge = new StringBuilder(title);
                if (isActive) badge.append("  [当前使用]");
                if (isBundled) badge.append("  [内置]");
                else if (installed) badge.append(offlineReady ? "  [已下载 · 可离线切回]" : "  [已下载]");
                nameView.setText(badge.toString());

                StringBuilder desc = new StringBuilder();
                if (!compatible && !reason.isEmpty()) {
                    desc.append("不兼容：").append(reason);
                } else {
                    if (!installed && size > 0) {
                        desc.append("需下载 ").append(TavernService.formatBytes(size));
                        if (unpacked > 0) desc.append("（解压约 ").append(TavernService.formatBytes(unpacked)).append("）");
                    } else if (installed && unpacked > 0) {
                        desc.append("本地占用约 ").append(TavernService.formatBytes(unpacked));
                    }
                    if (!notes.isEmpty()) {
                        if (desc.length() > 0) desc.append("\n");
                        desc.append(notes);
                    }
                }
                if (desc.length() > 0) {
                    TextView descView = label(cardBox, 12, compatible ? MUTED : DANGER, false);
                    descView.setText(desc.toString());
                    descView.setPadding(0, dp(4), 0, 0);
                }

                LinearLayout actions = row(cardBox, 8);
                if (isActive) {
                    Button curBtn = secondary(actions, "当前使用中", false, v -> {});
                    curBtn.setEnabled(false);
                } else if (compatible) {
                    String actionLabel = installed ? (offlineReady ? "离线切换" : "切换到此版本") : "下载并切换";
                    secondary(actions, actionLabel, true, v -> {
                        if (runtimeDialog != null) runtimeDialog.dismiss();
                        confirmSwitchRuntime(item, activeId);
                    });
                }
                if (installed && !isActive) {
                    Button delBtn = secondary(actions, "删除释放空间", false, v -> {
                        if (runtimeDialog != null) runtimeDialog.dismiss();
                        confirmRemoveRuntime(item);
                    });
                    delBtn.setTextColor(DANGER);
                }
            }
        }

        ScrollView scroll = new ScrollView(this);
        scroll.addView(container);
        runtimeDialog = dialogBuilder()
                .setTitle("DSH 运行环境")
                .setView(scroll)
                .setNeutralButton("刷新列表", (d, w) -> startRuntimeList())
                .setNegativeButton("关闭", null)
                .show();
    }

    private void confirmSwitchRuntime(JSONObject item, String activeId) {
        final String id = item.optString("id");
        final String ver = item.optString("version", id);
        final boolean installed = item.optBoolean("installed", false);
        final long size = item.optLong("size", 0);
        boolean downgrade = activeId != null && !activeId.isEmpty() && compareSemverSimple(ver, activeId) < 0;

        StringBuilder msg = new StringBuilder();
        if (installed) {
            msg.append("将切换 DSH 运行环境至 ").append(ver).append("。\n\n");
            msg.append("· 本地已缓存此版本，无需重新下载；切换时酒馆会重启一次。\n");
            msg.append("· 存档、人物卡与模型设置都会保留；若新环境无法启动，会自动回退到当前版本。");
        } else {
            msg.append("将下载并切换到 DSH ").append(ver);
            if (size > 0) msg.append("（约 ").append(TavernService.formatBytes(size)).append("）");
            msg.append("。\n\n· 下载与解压期间酒馆照常运行，完成后会自动重启切换。\n");
            msg.append("· 原运行环境会保留在本地，之后可随时离线切回；启动失败会自动回退。");
        }
        if (downgrade) {
            msg.append("\n\n⚠ 提示：正在切换到更低版本的 DSH 运行时（").append(activeId).append(" → ").append(ver)
                    .append("）。建议先点「先救援存档」导出一份备份，以防高版本写入的新配置或实验特性不兼容旧版。");
        }

        AlertDialog.Builder b = dialogBuilder()
                .setTitle(downgrade ? "确认降级 DSH 运行环境？" : (installed ? "切换 DSH 运行环境" : "下载并切换 DSH 运行环境"))
                .setMessage(msg.toString())
                .setPositiveButton(installed ? "开始切换" : "下载并切换", (d, w) -> {
                    runtimeReportShownAt = TavernService.runtimeReportAt;
                    showLauncher = true;
                    Intent intent = TavernService.intent(this, TavernService.ACTION_RUNTIME_SWITCH);
                    intent.putExtra(TavernService.EXTRA_RUNTIME_ID, id);
                    if (!installed) intent.putExtra(TavernService.EXTRA_RUNTIME_JSON, item.toString());
                    startForegroundService(intent);
                    render();
                })
                .setNegativeButton("取消", null);
        if (downgrade) {
            b.setNeutralButton("先救援存档", (d, w) -> startRescueList());
        }
        b.show();
    }

    private void confirmRemoveRuntime(JSONObject item) {
        final String id = item.optString("id");
        final boolean isBundled = item.optBoolean("bundled", false);
        dialogBuilder()
                .setTitle("删除本地运行环境？")
                .setMessage("将删除本机缓存的 DSH " + id + " 运行环境以释放存储空间，不影响存档、人物卡和当前正在使用的版本。"
                        + (isBundled ? "\n\n注意：这是安装包内置的默认版本，删除后如要再切回需重新下载或使用「修复酒馆」恢复。" : ""))
                .setPositiveButton("删除", (d, w) -> {
                    runtimeReportShownAt = TavernService.runtimeReportAt;
                    Intent intent = TavernService.intent(this, TavernService.ACTION_RUNTIME_REMOVE);
                    intent.putExtra(TavernService.EXTRA_RUNTIME_ID, id);
                    startForegroundService(intent);
                    render();
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private void maybeShowRuntimeReport() {
        long at = TavernService.runtimeReportAt;
        String report = TavernService.runtimeReport;
        if (at == 0 || at <= runtimeReportShownAt || report == null) return;
        runtimeReportShownAt = at;
        AlertDialog.Builder b = dialogBuilder()
                .setTitle(TavernService.runtimeOk ? "DSH 运行环境已更新" : "DSH 运行环境操作未完成")
                .setMessage(report)
                .setPositiveButton("知道了", null);
        if (!TavernService.runtimeOk) {
            b.setNeutralButton("分享日志", (d, w) -> shareLogs());
        }
        b.show();
    }

    // ---------------------------------------------------------------- 高级：完全重置（两次警告）

    private void confirmFactoryReset() {
        dialogBuilder()
                .setTitle("完全重置酒馆？")
                .setMessage("会删除全部存档、人物卡、世界书、预设、API key 和模型设置，恢复到刚安装的状态，无法撤销。\n\n"
                        + "建议先点「先救援存档」把存档和人物卡导出来。")
                .setPositiveButton("继续", (d, w) -> confirmFactoryResetAgain())
                .setNeutralButton("先救援存档", (d, w) -> startRescueList())
                .setNegativeButton("取消", null)
                .show();
    }

    /** 第二次警告：确认键先禁用 5 秒，防止连点误触。 */
    private void confirmFactoryResetAgain() {
        AlertDialog dialog = dialogBuilder()
                .setTitle("最后确认")
                .setMessage("所有酒馆数据将被永久清除。确定要完全重置吗？")
                .setPositiveButton("完全重置", (d, w) -> factoryReset())
                .setNegativeButton("取消", null)
                .create();
        dialog.setOnShowListener(d -> {
            Button ok = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            ok.setTextColor(DANGER);
            ok.setEnabled(false);
            Runnable[] tick = new Runnable[1];
            int[] left = {5};
            tick[0] = () -> {
                if (!dialog.isShowing()) return;
                if (left[0] > 0) {
                    ok.setText("完全重置（" + left[0] + "）");
                    left[0]--;
                    handler.postDelayed(tick[0], 1000);
                } else {
                    ok.setText("完全重置");
                    ok.setEnabled(true);
                }
            };
            tick[0].run();
        });
        dialog.show();
    }

    private void factoryReset() {
        // 酒馆有一部分状态在 WebView 的 localStorage / IndexedDB / Cookie 里，一并清掉。
        WebStorage.getInstance().deleteAllData();
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        web.clearCache(true);
        web.clearHistory();
        web.loadUrl("about:blank");
        loadedUrl = null;
        showLauncher = true;
        advancedVisible = false;
        show(advanced, false);
        advancedChevron.setText("›");
        send(TavernService.ACTION_FACTORY_RESET);
        Toast.makeText(this, "正在完全重置，完成后会重新解压并启动", Toast.LENGTH_LONG).show();
        render();
    }

    private void installApk(File apk) {
        if (!getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "请允许本应用安装更新，返回后再点一次「安装」", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            return;
        }
        TavernService.updateState = "installing";
        TavernService.updateMessage = "正在安装，安装完成后应用会重新打开";
        render();
        try {
            PackageInstaller installer = getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(getPackageName());
            params.setSize(apk.length());
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int id = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(id)) {
                try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
                    byte[] buf = new byte[1 << 16];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    session.fsync(out);
                }
                Intent callback = new Intent(INSTALL_ACTION).setPackage(getPackageName());
                int flags = android.app.PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? android.app.PendingIntent.FLAG_MUTABLE : 0);
                session.commit(android.app.PendingIntent.getBroadcast(this, id, callback, flags).getIntentSender());
            }
        } catch (Exception e) {
            TavernService.updateState = "ready";
            TavernService.updateMessage = "安装失败：" + e.getMessage();
            render();
        }
    }

    private final BroadcastReceiver installReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } else if (status != PackageInstaller.STATUS_SUCCESS) {
                TavernService.updateState = "ready";
                TavernService.updateMessage = "安装没有完成：" + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                render();
            }
        }
    };

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == SAVE_RESCUE) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                copyRescueTo(data.getData());
            } else if (TavernService.rescueFile != null) {
                dialogBuilder()
                        .setTitle("尚未保存导出文件")
                        .setMessage("取消保存后，临时导出的备份包仍占用应用缓存空间。需要重新选择保存位置，还是直接丢弃以释放空间？")
                        .setCancelable(false)
                        .setPositiveButton("重新选择位置", (d, w) -> pickRescueDestination())
                        .setNegativeButton("丢弃并释放缓存", (d, w) -> cleanupRescueCache(true))
                        .show();
            }
            return;
        }
        if (requestCode != PICK_FILES || fileCallback == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                result = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < result.length; i++) result[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
        }
        fileCallback.onReceiveValue(result);
        fileCallback = null;
    }

    @Override
    protected void onStart() {
        super.onStart();
        activityStarted = true;
        handler.removeCallbacks(poll);
        handler.post(poll);
        refreshNotifyDiagnosticsAsync(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        activityResumed = true;
        TavernService.uiForeground = true;
        syncWebPauseState();
        syncPerformanceSampling();
    }

    @Override
    protected void onPause() {
        activityResumed = false;
        TavernService.uiForeground = false;
        HapticSoundEngine.get(this).cancelPending();
        syncWebPauseState();
        syncPerformanceSampling();
        super.onPause();
    }

    @Override
    protected void onStop() {
        activityStarted = false;
        handler.removeCallbacks(poll);
        super.onStop();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && PerfBenchmark.ACTION_TEST_LOOP.equals(intent.getAction())) {
            PerfBenchmark.request(this, intent.getData(), true);
            showLauncher = false;
            render();
            send(TavernService.ACTION_RESTART);
            return;
        }
        send(TavernService.ACTION_START);
        if (intent.hasExtra(EXTRA_SESSION_ID)) {
            showLauncher = false;
            render();
            return;
        }
        // 从「有新版安装包」通知点进来：回到启动页并再弹一次提示。
        if (intent.getBooleanExtra(EXTRA_SHOW_UPDATE, false)) {
            showLauncher = true;
            noticeShownFor = -1;
            render();
        }
    }

    private long backPressedAt;
    private int backFallbackToken;
    private Runnable backFallbackTimeout;

    /** 当 WebView 历史为空（例如刚清历史或未命中 pushState）时，兜底询问页面关闭展开的移动端侧栏。 */
    private static final String BACK_FALLBACK_JS = "(function(){try{"
            + "if(typeof window.__dshTavernHandleBack==='function')return !!window.__dshTavernHandleBack();"
            + "var f=document.querySelector('[data-mobile-nav=\"frame\"],[data-slot=\"root\"]>[class*=\"_frame\"][data-sidebar-drawer]');"
            + "if(f&&(!f.hasAttribute('data-sidebar-collapsed')||f.getAttribute('data-sidebar-collapsed')==='false')){"
            + "var b=document.querySelector('[data-mobile-nav=\"backdrop\"]');"
            + "if(b&&b.style.pointerEvents!=='none'){b.click();return true;}"
            + "var c=document.querySelector('.dsh-tavern-side-collapse,[data-mobile-nav=\"toggle\"]');"
            + "if(c){c.click();return true;}}"
            + "return false;}catch(x){return false;}})()";

    private void cancelBackFallback() {
        backFallbackToken++;
        if (backFallbackTimeout != null) {
            handler.removeCallbacks(backFallbackTimeout);
            backFallbackTimeout = null;
        }
    }

    private void handleRootBackPressed() {
        // 酒馆根页按返回：2 秒内连按两次才回到启动页，防止误触
        long now = android.os.SystemClock.elapsedRealtime();
        if (now - backPressedAt > 2000) {
            backPressedAt = now;
            Toast.makeText(this, "再按一次返回启动页", Toast.LENGTH_SHORT).show();
            return;
        }
        backPressedAt = 0;
        showLauncher = true;
        render();
    }

    @Override
    public void onBackPressed() {
        if (root.back()) return;
        if (web.getVisibility() == View.VISIBLE) {
            cancelBackFallback();
            if (web.canGoBack()) {
                backPressedAt = 0;
                web.goBack();
                return;
            }
            final int token = ++backFallbackToken;
            Runnable timeout = () -> {
                if (token != backFallbackToken || web.getVisibility() != View.VISIBLE) return;
                backFallbackToken++;
                backFallbackTimeout = null;
                handleRootBackPressed();
            };
            backFallbackTimeout = timeout;
            handler.postDelayed(timeout, 300);
            web.evaluateJavascript(BACK_FALLBACK_JS, value -> {
                if (token != backFallbackToken) return;
                handler.removeCallbacks(timeout);
                backFallbackTimeout = null;
                if ("true".equals(value)) {
                    backPressedAt = 0;
                    return;
                }
                if (web.getVisibility() == View.VISIBLE) handleRootBackPressed();
            });
        } else {
            cancelBackFallback();
            moveTaskToBack(true); // 服务继续在后台运行
        }
    }

    @Override
    protected void onDestroy() {
        if (rescueScanDialog != null && rescueScanDialog.isShowing()) rescueScanDialog.dismiss();
        if (runtimeScanDialog != null && runtimeScanDialog.isShowing()) runtimeScanDialog.dismiss();
        if (runtimeDialog != null && runtimeDialog.isShowing()) runtimeDialog.dismiss();
        cancelBackFallback();
        handler.removeCallbacks(imeAnimWatchdog);
        handler.removeCallbacks(deferredApkCheck);
        handler.removeCallbacks(poll);
        ThermalMonitor.get(this).removeListener(thermalListener);
        TavernService.uiForeground = false;
        TavernService.uiWebVisible = false;
        unregisterReceiver(installReceiver);
        if (downloads != null) downloads.destroy();
        root.channel.disconnect();
        web.destroy();
        super.onDestroy();
    }
}
