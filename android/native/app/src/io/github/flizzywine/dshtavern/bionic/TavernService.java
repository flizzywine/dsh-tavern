package io.github.flizzywine.dshtavern.bionic;

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.content.res.AssetFileDescriptor;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.ProxyInfo;
import java.net.InetAddress;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.system.Os;
import android.system.OsConstants;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * 前台服务：首次运行把 assets/payload.bin 解到 files/t，用 nativeLibraryDir 里的 libnode.so（Termux 编译的
 * bionic Node）拉起酒馆 DSH。负责启停、意外退出后自动重启、唤醒锁，以及两档更新（源码热更新 / 新版 APK）。
 * 所有操作在一个串行线程里执行；界面通过静态字段读取状态。
 */
public final class TavernService extends Service {
    static final int PORT = 3081;
    static final String ACTION_START = "start", ACTION_STOP = "stop", ACTION_RESTART = "restart", ACTION_EXIT = "exit",
            ACTION_CHECK = "check", ACTION_SOURCE_UPDATE = "source-update",
            ACTION_DOWNLOAD_APK = "download-apk", ACTION_PREFS = "prefs", ACTION_APK_CHECK = "apk-check",
            ACTION_LAN_SYNC = "lan-sync", ACTION_FACTORY_RESET = "factory-reset", ACTION_REPAIR = "repair",
            ACTION_RESCUE_LIST = "rescue-list", ACTION_RESCUE_EXPORT = "rescue-export",
            ACTION_RESCUE_CLEANUP = "rescue-cleanup",
            ACTION_RUNTIME_LIST = "runtime-list", ACTION_RUNTIME_SWITCH = "runtime-switch",
            ACTION_RUNTIME_REMOVE = "runtime-remove";
    static final String EXTRA_RESCUE_SELECTION = "rescueSelection",
            EXTRA_RESCUE_INCLUDE_IMAGES = "rescueIncludeImages",
            EXTRA_RESCUE_RAW_ONLY = "rescueRawOnly",
            EXTRA_RUNTIME_ID = "runtimeId",
            EXTRA_RUNTIME_JSON = "runtimeJson",
            EXTRA_RESTORE_PRE_04_STORAGE = "restorePre04Storage";
    static final String PREFS = "launcher";
    // 新版安装包的发布信息：先读 GitHub raw（不滞后），失败再读 jsDelivr。与酒馆 Release 解耦，发新酒馆版本不影响它。
    static final String[] APK_FEEDS = {
            "https://raw.githubusercontent.com/flizzywine/dsh-tavern/main/android/native/latest.json",
            "https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@main/android/native/latest.json",
            // 1.0.0-beta.1 读的旧地址：新地址还没发布时兜底。
            "https://github.com/flizzywine/dsh-tavern/releases/latest/download/dsh-tavern-native.json"};
    // 可选 DSH 运行时扩展包目录清单：先读 GitHub raw，失败再读 jsDelivr；测试源可用 extra-env 的 DSH_NATIVE_RUNTIME_FEED 覆盖。
    static final String[] RUNTIME_FEEDS = {
            "https://raw.githubusercontent.com/flizzywine/dsh-tavern/main/android/native/runtimes.json",
            "https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@main/android/native/runtimes.json"};
    private static final long APK_CHECK_INTERVAL_MS = 6 * 3600_000L;
    private static final String CHANNEL = "tavern";
    // 参数名拆开写：避免被日志脱敏误伤。
    private static final Pattern URL = Pattern.compile("dsh web: (http://127\\.0\\.0\\.1:\\d+/\\?" + "tok" + "en=\\S+)");
    private static final Pattern TOOL_STATUS = Pattern.compile("^DSH_STATUS (.*)$");
    private static final Pattern TOOL_PROGRESS = Pattern.compile("^DSH_PROGRESS (\\d+)$");
    private static final String NATIVE_EVENT_PREFIX = "DSH_NATIVE_EVENT ";

    // ---- 前台界面同步（用于抑制当前会话重复弹窗） ----
    static volatile boolean uiForeground;
    static volatile boolean uiWebVisible;
    static volatile String activeUiSessionId = "";
    static volatile int activeTurnsCount;
    static volatile boolean wakeLockCurrentlyHeld;

    // ---- 给界面看的状态 ----
    static volatile String phase = "idle"; // idle preparing starting running stopping stopped updating failed
    static volatile String status = "准备中";
    static volatile String url;
    static volatile String error;
    static volatile int progress = -1;
    static volatile long runningSince;
    static volatile String lastExit;
    static volatile int autoRestarts;
    static volatile String sourceInfo = "";
    static volatile String activeRuntime = "";
    static volatile String bundledRuntime = "";
    // 局域网访问
    static volatile List<String> lanIps = Collections.emptyList();
    static volatile String lanError;
    // 更新
    static volatile String updateState = "idle"; // idle checking up-to-date source apk needs-apk updating downloading ready installing error
    static volatile String updateMessage = "";
    static volatile JSONObject apkRelease;
    static volatile String apkFile;
    // 启动页自动检查到的新版安装包：需要弹窗提示时非空（已排除用户跳过的版本）。
    static volatile JSONObject apkNotice;
    static volatile boolean apkForced; // 当前版本低于 minVersionCode：不能跳过
    // 修复酒馆：完成后给界面弹窗的结果（repairReportAt 变化时弹一次）
    static volatile String repairReport;
    static volatile long repairReportAt;
    static volatile boolean repairOk;
    // 救援存档：rescueListAt 变化时弹出选区界面；rescueReportAt 变化时弹一次结果；产物路径见 rescueFile / rescueFileName
    static volatile JSONObject rescueCatalog;
    static volatile String rescueListError;
    static volatile long rescueListAt;
    static volatile String rescueReport;
    static volatile long rescueReportAt;
    static volatile boolean rescueOk;
    static volatile String rescueFile;
    static volatile String rescueFileName;
    static volatile boolean rescueIsRaw;
    // DSH 运行环境切换：runtimeCatalogAt 变化时弹出列表；runtimeReportAt 变化时弹一次切换/删除结果
    static volatile JSONObject runtimeCatalog;
    static volatile String runtimeCatalogError;
    static volatile long runtimeCatalogAt;
    static volatile String runtimeReport;
    static volatile long runtimeReportAt;
    static volatile boolean runtimeOk;
    private static final ArrayDeque<String> tail = new ArrayDeque<>();

    private final ExecutorService ops = Executors.newSingleThreadExecutor();
    private final LanProxy lanProxy = new LanProxy();
    private volatile List<String> trustedLanIps = Collections.emptyList();
    private volatile Process process;
    private volatile boolean wantRunning;
    private volatile boolean stopping;
    private volatile boolean exited;
    private volatile boolean rescueExporting;
    private final java.util.concurrent.atomic.AtomicBoolean apkChecking = new java.util.concurrent.atomic.AtomicBoolean();
    private final java.util.concurrent.atomic.AtomicBoolean rescueListing = new java.util.concurrent.atomic.AtomicBoolean();
    private final java.util.concurrent.atomic.AtomicBoolean runtimeListing = new java.util.concurrent.atomic.AtomicBoolean();
    private final ArrayDeque<Long> crashes = new ArrayDeque<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private WakeLockArbiter wakeArbiter;
    private volatile boolean maintenanceBusy;
    private File root;

    static String tail() {
        synchronized (tail) {
            return String.join("\n", tail);
        }
    }

    static List<String> lanUrls() {
        String current = url;
        List<String> ips = lanIps;
        if (current == null || ips.isEmpty()) return Collections.emptyList();
        int q = current.indexOf('?');
        String suffix = q >= 0 ? current.substring(q) : "";
        List<String> out = new ArrayList<>(ips.size());
        for (String ip : ips) out.add("http://" + ip + ":" + PORT + "/" + suffix);
        return out;
    }

    static void log(String line) {
        synchronized (tail) {
            tail.addLast(line);
            while (tail.size() > 80) tail.removeFirst();
        }
    }

    static Intent intent(Context context, String action) {
        return new Intent(context, TavernService.class).setAction(action);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        root = new File(getFilesDir(), "t");
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "酒馆服务", NotificationManager.IMPORTANCE_LOW));
        Notification n = notification("正在准备");
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
        PowerManager pm = getSystemService(PowerManager.class);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dshtavern:server");
        wakeLock.setReferenceCounted(false);
        wakeArbiter = new WakeLockArbiter(WakeLockArbiter.DEFAULT_GRACE_MS, new WakeLockArbiter.Ops() {
            @Override
            public boolean acquire() {
                try {
                    if (!wakeLock.isHeld()) wakeLock.acquire();
                    wakeLockCurrentlyHeld = wakeLock.isHeld();
                    return wakeLockCurrentlyHeld;
                } catch (Exception ignored) {
                    return false;
                }
            }

            @Override
            public void release() {
                try {
                    if (wakeLock.isHeld()) wakeLock.release();
                } catch (Exception ignored) {
                }
                wakeLockCurrentlyHeld = false;
            }

            @Override
            public void schedule(long delayMs, Runnable task) {
                mainHandler.postDelayed(task, delayMs);
            }

            @Override
            public void cancel(Runnable task) {
                mainHandler.removeCallbacks(task);
            }
        });
        ThermalMonitor.get(this).start();
        SessionNotifier.get(this).ensureChannels();
        LiveStatusController live = LiveStatusController.get(this);
        live.ensureChannel();
        live.setEnabled(prefs().getBoolean(SessionNotifier.PREF_LIVE_ENABLED, true));
        // 启动时尽快执行 Java 侧 APK 直读与组件校验，供启动页与免责弹窗读取。
        new Thread(() -> ApkIntegrity.verifyLocal(getApplicationContext()), "apk-integrity").start();
    }

    private int statIcon() {
        int id = getResources().getIdentifier("ic_stat_tavern", "drawable", getPackageName());
        return id != 0 ? id : android.R.drawable.ic_dialog_info;
    }

    private Notification notification(String text) {
        JSONObject notice = apkNotice;
        Intent openIntent = new Intent(this, MainActivity.class);
        // 有新版安装包时，点通知回到启动页并弹出提示（默认会直接进酒馆，启动页上的提示看不到）。
        if (notice != null) openIntent.putExtra(MainActivity.EXTRA_SHOW_UPDATE, true);
        PendingIntent open = PendingIntent.getActivity(this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent exit = PendingIntent.getService(this, 1, intent(this, ACTION_EXIT), PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = new Notification.Builder(this, CHANNEL)
                .setContentTitle("DSH Tavern Beta")
                .setContentText(text)
                .setSmallIcon(statIcon())
                .setContentIntent(open)
                .addAction(new Notification.Action.Builder(null, "退出", exit).build())
                .setOngoing(true);
        if (notice != null) b.setSubText("有新版安装包 " + notice.optString("versionName"));
        else if (!lanIps.isEmpty()) b.setSubText("局域网：" + lanIps.get(0) + ":" + PORT);
        return b.build();
    }

    private void notify(String text) {
        if (exited) return; // 已退出：检查线程晚到的刷新不能把通知再挂回去
        getSystemService(NotificationManager.class).notify(1, notification(text));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null || intent.getAction() == null ? ACTION_START : intent.getAction();
        // 安装包检查、救援只读扫描与缓存清理不排进串行线程，不打断运行中的酒馆服务。
        if (ACTION_APK_CHECK.equals(action)) {
            new Thread(this::apkCheck, "apk-check").start();
            return START_STICKY;
        }
        if (ACTION_RESCUE_LIST.equals(action)) {
            new Thread(this::rescueList, "rescue-list").start();
            return START_STICKY;
        }
        if (ACTION_RESCUE_CLEANUP.equals(action)) {
            new Thread(this::cleanupRescueCache, "rescue-cleanup").start();
            return START_STICKY;
        }
        if (ACTION_RUNTIME_LIST.equals(action)) {
            new Thread(this::loadRuntimeCatalog, "runtime-list").start();
            return START_STICKY;
        }
        final String rescueSelection = intent != null ? intent.getStringExtra(EXTRA_RESCUE_SELECTION) : null;
        final boolean rescueIncludeImages = intent != null && intent.getBooleanExtra(EXTRA_RESCUE_INCLUDE_IMAGES, false);
        final boolean rescueRawOnly = intent != null && intent.getBooleanExtra(EXTRA_RESCUE_RAW_ONLY, false);
        final String runtimeId = intent != null ? intent.getStringExtra(EXTRA_RUNTIME_ID) : null;
        final String runtimeJson = intent != null ? intent.getStringExtra(EXTRA_RUNTIME_JSON) : null;
        final boolean restorePre04Storage = intent != null && intent.getBooleanExtra(EXTRA_RESTORE_PRE_04_STORAGE, false);
        // 被系统杀掉后重建（START_STICKY 送来 null intent）：用户之前想让它运行，就接着运行。
        ops.execute(() -> handle(action, rescueSelection, rescueIncludeImages, rescueRawOnly, runtimeId, runtimeJson, restorePre04Storage));
        return START_STICKY;
    }

    private void handle(String action, String rescueSelection, boolean rescueIncludeImages, boolean rescueRawOnly,
                        String runtimeId, String runtimeJson, boolean restorePre04Storage) {
        try {
            switch (action) {
                case ACTION_START:
                    wantRunning = true;
                    if (process == null) startServer();
                    break;
                case ACTION_STOP:
                    wantRunning = false;
                    stopServer();
                    setPhase("stopped", "已停止");
                    break;
                case ACTION_RESTART:
                    wantRunning = true;
                    stopServer();
                    startServer();
                    break;
                case ACTION_EXIT:
                    wantRunning = false;
                    stopServer();
                    setPhase("stopped", "已退出");
                    exited = true;
                    stopForeground(STOP_FOREGROUND_REMOVE);
                    stopSelf();
                    break;
                case ACTION_REPAIR:
                    wantRunning = true;
                    maintenanceBusy = true;
                    applyWakeLock();
                    try {
                        stopServer();
                        repair();
                    } finally {
                        maintenanceBusy = false;
                        applyWakeLock();
                    }
                    break;
                case ACTION_FACTORY_RESET:
                    wantRunning = true;
                    maintenanceBusy = true;
                    applyWakeLock();
                    try {
                        stopServer();
                        factoryReset();
                        startServer();
                    } finally {
                        maintenanceBusy = false;
                        applyWakeLock();
                    }
                    break;
                case ACTION_RESCUE_EXPORT: {
                    // 导出时不能有人在写存档：先停掉酒馆，导完恢复原来的状态（在运行就重新启动）。
                    boolean resume = process != null;
                    String prevPhase = phase, prevStatus = status, prevError = error;
                    maintenanceBusy = true;
                    applyWakeLock();
                    try {
                        stopServer();
                        error = null;
                        rescueExport(rescueSelection, rescueIncludeImages, rescueRawOnly);
                        if (resume) {
                            wantRunning = true;
                            startServer();
                        } else {
                            wantRunning = false;
                            error = prevError;
                            if ("failed".equals(prevPhase)) setPhase("failed", prevStatus);
                            else setPhase("stopped", "已停止");
                        }
                    } finally {
                        maintenanceBusy = false;
                        applyWakeLock();
                    }
                    break;
                }
                case ACTION_CHECK:
                    checkUpdates();
                    break;
                case ACTION_SOURCE_UPDATE:
                case ACTION_DOWNLOAD_APK:
                    maintenanceBusy = true;
                    applyWakeLock();
                    try {
                        if (ACTION_SOURCE_UPDATE.equals(action)) sourceUpdate();
                        else downloadApk();
                    } catch (Throwable t) {
                        // 更新失败不等于服务失败：服务照常运行（sourceUpdate 自己负责回退）。
                        progress = -1;
                        updateState = "error";
                        updateMessage = "更新失败：" + (t.getMessage() != null ? t.getMessage() : t);
                        log(android.util.Log.getStackTraceString(t));
                        if (wantRunning && process == null) startServer();
                    } finally {
                        maintenanceBusy = false;
                        applyWakeLock();
                    }
                    break;
                case ACTION_PREFS:
                    LiveStatusController.get(this).setEnabled(prefs().getBoolean(SessionNotifier.PREF_LIVE_ENABLED, true));
                    applyWakeLock();
                    // 跳过某个安装包版本后，按上次读到的发布信息重算提示，通知栏的「有新版」随之去掉。
                    String cached = prefs().getString("apkLatest", null);
                    if (cached != null) updateNotice(new JSONObject(cached));
                    else notify(status);
                    break;
                case ACTION_LAN_SYNC:
                    syncLan();
                    break;
                case ACTION_RUNTIME_SWITCH:
                    maintenanceBusy = true;
                    applyWakeLock();
                    try {
                        switchRuntime(runtimeId, runtimeJson, restorePre04Storage);
                    } finally {
                        maintenanceBusy = false;
                        applyWakeLock();
                    }
                    break;
                case ACTION_RUNTIME_REMOVE:
                    removeRuntime(runtimeId);
                    break;
                default:
                    break;
            }
        } catch (Throwable t) {
            error = String.valueOf(t.getMessage() != null ? t.getMessage() : t);
            setPhase("failed", "失败");
            log(android.util.Log.getStackTraceString(t));
        }
    }

    @Override
    public void onDestroy() {
        wantRunning = false;
        exited = true;
        activeTurnsCount = 0;
        LiveStatusController.get(this).clearNow();
        ThermalMonitor.get(this).stop();
        stopLanProxy();
        Process p = process;
        if (p != null) p.destroy();
        if (wakeArbiter != null) wakeArbiter.releaseImmediately();
        else if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLockCurrentlyHeld = false;
        ops.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void setPhase(String newPhase, String text) {
        phase = newPhase;
        status = text;
        applyWakeLock();
        notify(text);
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private void applyWakeLock() {
        if (wakeArbiter == null) return;
        boolean enabled = prefs().getBoolean("wakelock", true);
        boolean alwaysHold = prefs().getBoolean("wakelockAlways", false);
        boolean startingOrPreparing = "preparing".equals(phase) || "starting".equals(phase) || "updating".equals(phase);
        boolean lanActive = prefs().getBoolean("lanAccess", false) && !lanIps.isEmpty();
        boolean need = WakeLockArbiter.shouldHold(
                enabled,
                alwaysHold,
                process != null,
                startingOrPreparing,
                maintenanceBusy || rescueExporting,
                activeTurnsCount,
                lanActive
        );
        if (!enabled || (process == null && !startingOrPreparing && !maintenanceBusy && !rescueExporting)) {
            wakeArbiter.releaseImmediately();
        } else {
            wakeArbiter.sync(need);
        }
    }

    /** 处理 Node 服务端输出的 DSH_NATIVE_EVENT 单行事件，驱动按需唤醒锁、实时状态、会话提醒与双端 APK 校验汇总。 */
    private void handleNativeServerEvent(String jsonPayload) {
        try {
            JSONObject ev = new JSONObject(jsonPayload);
            String kind = ev.optString("kind", "");
            if ("apk_integrity".equals(kind)) {
                ApkIntegrity.Report merged = ApkIntegrity.mergeNodeEvent(ev);
                log("双端安装包校验（Node 直读）："
                        + (merged.nodeTampered
                        ? "发现异常（" + String.join(", ", merged.reasons) + "）"
                        : "签名与结构正常"));
                return;
            }
            String sid = ev.optString("sessionId", "");
            String title = ev.optString("title", "");
            int active = Math.max(0, ev.optInt("activeCount", activeTurnsCount));
            // Standalone illustration placeholders must not keep the CPU awake indefinitely.
            int turns = Math.max(0, ev.optInt("turnCount", active));
            if (activeTurnsCount != turns) {
                activeTurnsCount = turns;
                applyWakeLock();
            }

            LiveStatusController live = LiveStatusController.get(this);
            SessionNotifier notifier = SessionNotifier.get(this);
            boolean suppressBanner = SessionNotifier.shouldSuppressForForeground(
                    uiForeground, uiWebVisible, activeUiSessionId, sid
            );

            live.update(LiveStatusController.fromEvent(ev, active),
                    !"turn_start".equals(kind) && !"progress".equals(kind));
            if ("attention".equals(kind)) {
                String detail = ev.optString("detail", "");
                if (!suppressBanner) {
                    notifier.postSessionAlert(
                            SessionNotifier.AlertType.ATTENTION, sid,
                            title.isEmpty() ? "DSH Tavern · 等待选择" : title,
                            detail, true
                    );
                } else {
                    HapticSoundEngine.get(this).haptic("threshold");
                }
            } else if ("turn_done".equals(kind)) {
                if (!suppressBanner) {
                    notifier.postSessionAlert(
                            SessionNotifier.AlertType.DONE, sid,
                            title.isEmpty() ? "DSH Tavern · 回复完成" : title,
                            "本轮回复已完成，点按查看。", true
                    );
                } else {
                    HapticSoundEngine.get(this).playFinished("turn:" + sid);
                }
            } else if ("turn_failed".equals(kind)) {
                String err = ev.optString("error", "");
                if (!suppressBanner) {
                    notifier.postSessionAlert(
                            SessionNotifier.AlertType.FAILED, sid,
                            title.isEmpty() ? "DSH Tavern · 生成失败" : title,
                            err.isEmpty() ? "本轮生成遇到问题，请打开查看详情。" : err, true
                    );
                } else {
                    HapticSoundEngine.get(this).playErrorCue("turn:" + sid);
                }
            }
        } catch (Exception ignored) {
        }
    }

    // ---------------------------------------------------------------- 载荷

    private long versionCode() throws Exception {
        return getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
    }

    private long installStamp() throws Exception {
        PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
        return info.getLongVersionCode() * 1000003L + info.lastUpdateTime % 1000003L;
    }

    /** 程序文件：每次换 APK 整体替换。其余（存档、凭据、模型设置 cordis.patch.yml 等）只在缺失时播种。 */
    static final String PROFILE = "home/.dsh-tavern/profiles/tavern/";
    static final String USER_CONFIG = PROFILE + "cordis.patch.yml";
    static final String[] PROGRAM_DIRS = {"src/", "agy-link/", "usr/", "home/.dsh-tavern/runtime/", "pnpm-cache/"};

    static boolean isProgram(String path) {
        if (path.startsWith(".payload-") || path.equals("active-runtime.json")
                || path.equals("home/.dsh-tavern/runtime") || path.startsWith("runtimes/")
                || path.startsWith("runtime-switch-backup/")) return true;
        for (String dir : PROGRAM_DIRS) if (path.startsWith(dir)) return true;
        return path.startsWith(PROFILE) && !path.equals(USER_CONFIG);
    }

    private JSONObject payloadRuntime() {
        try (InputStream in = getAssets().open("payload-runtime.json")) {
            return new JSONObject(new String(readAll(in), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private JSONObject readJson(File file) {
        try {
            return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private JSONObject payloadSource() {
        try (InputStream in = getAssets().open("payload-source.json")) {
            return new JSONObject(new String(readAll(in), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private JSONObject payloadAgyLink() {
        try (InputStream in = getAssets().open("payload-agy-link.json")) {
            return new JSONObject(new String(readAll(in), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    /** 热更新过、比 APK 自带的新、且依赖相同的源码：覆盖安装 APK 时保留。 */
    private boolean keepHotUpdatedSource() {
        JSONObject installed = readJson(new File(root, "src/.native-source.json"));
        JSONObject bundled = payloadSource();
        if (installed == null || bundled == null) return false;
        return "hot-update".equals(installed.optString("from"))
                && installed.optLong("sequence") > bundled.optLong("sequence")
                && installed.optString("fingerprint").equals(bundled.optString("fingerprint"));
    }

    /** 热更新过、比 APK 自带的新、且来源一致的 dsh-agy-link：覆盖安装 APK 时保留。 */
    private boolean keepHotUpdatedAgyLink() {
        JSONObject installed = readJson(new File(root, "agy-link/.agy-link-source.json"));
        JSONObject bundled = payloadAgyLink();
        if (installed == null || bundled == null) return false;
        return "hot-update".equals(installed.optString("from"))
                && installed.optLong("sequence") > bundled.optLong("sequence")
                && installed.optString("repo").equals(bundled.optString("repo"))
                && installed.optString("branch").equals(bundled.optString("branch"));
    }

    private void ensurePayload(boolean force) throws Exception {
        recoverInterruptedRuntimeSwitch();
        File marker = new File(getFilesDir(), "payload-" + installStamp() + ".done");
        if (marker.exists() && !force) return;
        setPhase("preparing", "正在准备程序文件");
        boolean upgrade = new File(root, "home").isDirectory();
        boolean keepSource = upgrade && !force && keepHotUpdatedSource();
        boolean keepAgyLink = upgrade && !force && keepHotUpdatedAgyLink();
        JSONObject bundledRtMeta = payloadRuntime();
        String newBundledRuntime = bundledRtMeta != null ? bundledRtMeta.optString("id", "").trim() : "";
        JSONObject prevActiveObj = upgrade ? readJson(new File(root, "active-runtime.json")) : null;
        String prevActiveRuntime = prevActiveObj != null ? prevActiveObj.optString("active", "").trim() : "";
        if (upgrade) {
            try {
                checkUnmanagedRuntimeStorage(bundledRtMeta == null ? "" : bundledRtMeta.optString("version", newBundledRuntime));
            } catch (IOException blocked) {
                // Keep the previous extracted payload runnable when an APK brings an
                // incompatible default. Do not delete its runtime, profile or marker.
                if (force) throw blocked;
                checkActiveRuntimeStorage();
                log("暂缓应用 APK 内置运行时：" + blocked.getMessage());
                return;
            }
        }
        long started = System.currentTimeMillis();
        root.mkdirs();
        if (upgrade) {
            status = force ? "正在重置程序文件（存档和设置保留）" : "正在替换程序文件（存档和设置保留）";
            for (String dir : PROGRAM_DIRS) {
                if (keepSource && dir.equals("src/")) continue;
                if (keepAgyLink && dir.equals("agy-link/")) continue;
                deleteTree(new File(root, dir));
            }
            // 删除旧的 home/.dsh-tavern/runtime（软链接或旧版真实目录）；只替换新 APK 自带槽位，保留用户另行下载的其他槽位。
            deleteTree(new File(root, "home/.dsh-tavern/runtime"));
            if (!newBundledRuntime.isEmpty()) {
                deleteTree(new File(root, "runtimes/" + newBundledRuntime));
            }
            cleanupRuntimeTempFiles();
            deleteTree(new File(root, "src.next"));
            deleteTree(new File(root, "agy-link.next"));
            deleteTree(new File(root, "pnpm-store"));
            deleteTree(new File(root, "update-backup"));
            if (!keepSource) deleteTree(new File(root, "src.prev"));
            if (!keepAgyLink) deleteTree(new File(root, "agy-link.prev"));
            File profile = new File(root, PROFILE);
            File[] children = profile.listFiles();
            if (children != null) for (File child : children) if (!child.getName().equals("cordis.patch.yml")) deleteTree(child);
        }
        status = upgrade ? status : "首次启动，正在解压程序文件（通常十余秒）";
        progress = 0;
        TarExtractor extractor = new TarExtractor(root, path -> !isProgram(path),
                path -> (keepSource && path.startsWith("src/")) || (keepAgyLink && path.startsWith("agy-link/")));
        try (AssetFileDescriptor fd = getAssets().openFd("payload.bin")) {
            final long total = fd.getLength();
            InputStream raw = new FilterInputStream(fd.createInputStream()) {
                long done;

                @Override
                public int read(byte[] b, int off, int len) throws IOException {
                    int n = super.read(b, off, len);
                    if (n > 0) {
                        done += n;
                        progress = (int) (done * 100 / total);
                    }
                    return n;
                }
            };
            try (InputStream in = new GZIPInputStream(new BufferedInputStream(raw, 1 << 20), 1 << 16)) {
                extractor.extract(in);
            }
        }
        rewriteRoot(root);
        // 覆盖安装新版 APK 后：若用户此前手动切到了其他运行时槽位，校验其仍兼容新源码与新 Node 时继续保持。
        if (upgrade && !force && !newBundledRuntime.isEmpty() && !prevActiveRuntime.isEmpty()
                && !prevActiveRuntime.equals(newBundledRuntime)
                && new File(root, "runtimes/" + prevActiveRuntime + "/runtime").isDirectory()) {
            reconcileRuntimeAfterUpgrade(newBundledRuntime, prevActiveRuntime);
        }
        refreshActiveRuntimeInfo();
        File[] old = getFilesDir().listFiles((dir, name) -> name.startsWith("payload-") && name.endsWith(".done"));
        if (old != null) for (File f : old) f.delete();
        marker.createNewFile();
        log((upgrade ? "程序文件已更新" : "解压完成") + "：写入 " + extractor.written + " 个，保留已有文件 " + extractor.kept
                + " 个" + (keepSource ? "（保留热更新过的源码）" : "")
                + (keepAgyLink ? "（保留热更新过的 dsh-agy-link）" : "")
                + "，用时 " + (System.currentTimeMillis() - started) / 1000 + " 秒");
        progress = -1;
    }

    /**
     * 修复酒馆：从轻到重，只移动不删除用户文件。
     * 1. 清掉更新中途留下的中间产物；2. 数据体检（{@link DataRepair}），坏文件进 files/t/quarantine/&lt;时间&gt;；
     * 3. 重新解出程序文件（撤销应用内更新），顺带补回缺失的自带文件；4. 启动并等服务就绪。
     * 结果写进 repairReport 给界面弹窗，完整报告在 files/logs/repair.log。
     */
    private void repair() throws Exception {
        recoverInterruptedRuntimeSwitch();
        if (new File(root, "home").isDirectory()) {
            JSONObject bundled = payloadRuntime();
            checkUnmanagedRuntimeStorage(bundled == null ? "" : bundled.optString("version", bundled.optString("id")));
        }
        long started = System.currentTimeMillis();
        List<String> report = new ArrayList<>();
        setPhase("preparing", "正在修复：清理更新留下的中间产物");
        progress = -1;
        for (String leftover : new String[]{"src.next", "update-backup", "pnpm-store"}) {
            File f = new File(root, leftover);
            if (f.exists()) {
                deleteTree(f);
                report.add("清掉中间产物 " + leftover);
            }
        }
        DataRepair data = null;
        if (new File(root, "home").isDirectory()) {
            setPhase("preparing", "正在修复：检查存档和设置文件");
            String stamp = new java.text.SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new java.util.Date());
            data = new DataRepair(root, new File(root, "quarantine/" + stamp));
            data.run();
            report.addAll(data.notes);
        }
        status = "正在修复：重新解出程序文件";
        ensurePayload(true);
        report.add("已重新解出程序文件（应用内更新已撤销，可再检查更新）");
        autoRestarts = 0;
        synchronized (crashes) {
            crashes.clear();
        }
        startServer();
        boolean ok = waitRunning(180_000);

        StringBuilder summary = new StringBuilder();
        if (data != null) {
            summary.append("检查了 ").append(data.checked).append(" 个数据文件");
            if (data.restored + data.quarantined + data.trimmed + data.leftovers == 0) summary.append("，没有发现损坏。");
            else {
                summary.append("：");
                List<String> parts = new ArrayList<>();
                if (data.restored > 0) parts.add("用备份恢复 " + data.restored + " 个");
                if (data.trimmed > 0) parts.add("修好 " + data.trimmed + " 个写到一半的记录");
                if (data.quarantined > 0) parts.add("移走 " + data.quarantined + " 个损坏文件");
                if (data.leftovers > 0) parts.add("清掉 " + data.leftovers + " 个临时文件");
                summary.append(String.join("，", parts)).append("。");
            }
            if (data.unresolved > 0) summary.append("\n有 ").append(data.unresolved).append(" 处没能自动处理，详见日志。");
            if (data.changed()) summary.append("\n移走的原文件保存在 ").append(data.quarantineRelative()).append("。");
            if (data.credentialsReset) summary.append("\n模型与 API key 设置文件已损坏并重置，请重新填写。");
        }
        summary.append(summary.length() > 0 ? "\n" : "").append("程序文件已重新解出。");
        summary.append(ok ? "\n\n酒馆已正常启动。" : "\n\n酒馆仍然无法启动。可以先「救援存档」把存档导出来，再「分享日志」反馈问题；确认无法挽救时再用「完全重置」。");
        repairOk = ok;
        repairReport = summary.toString();
        repairReportAt = System.currentTimeMillis();
        if (ok) HapticSoundEngine.get(this).playFinished("repair:" + repairReportAt);
        else HapticSoundEngine.get(this).playErrorCue("repair:" + repairReportAt);

        File logs = new File(getFilesDir(), "logs");
        logs.mkdirs();
        StringBuilder full = new StringBuilder("修复于 ")
                .append(new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(new java.util.Date(started)))
                .append("，用时 ").append((System.currentTimeMillis() - started) / 1000).append(" 秒，")
                .append(ok ? "服务已就绪" : "服务未能启动").append('\n');
        for (String line : report) full.append("- ").append(line).append('\n');
        Files.write(new File(logs, "repair.log").toPath(), full.toString().getBytes(StandardCharsets.UTF_8));
        for (String line : report) log("修复：" + line);
        log("修复完成：" + (ok ? "服务已就绪" : "服务未能启动") + "，报告在 logs/repair.log");
        if (!ok && process == null && error == null) {
            error = "修复后酒馆仍无法启动";
            setPhase("failed", "修复后仍无法启动");
        }
    }

    /**
     * 完全重置：删掉整个数据目录（程序文件和全部用户数据），之后按首次启动重新解压。
     * 保留 files/logs（排查用）和启动页设置；WebView 里的数据由界面清掉。
     */
    private void factoryReset() throws Exception {
        setPhase("preparing", "正在完全重置（清除全部数据）");
        progress = -1;
        long started = System.currentTimeMillis();
        deleteTree(root);
        File[] markers = getFilesDir().listFiles((dir, name) -> name.startsWith("payload-") && name.endsWith(".done"));
        if (markers != null) for (File f : markers) f.delete();
        autoRestarts = 0;
        crashes.clear();
        lastExit = null;
        error = null;
        log("已完全重置：清除数据目录，用时 " + (System.currentTimeMillis() - started) / 1000 + " 秒，接着重新解压");
    }

    /** 只读扫描可救援导出的板块与条目，不停服、不改主界面状态；结果供启动页弹出勾选界面。 */
    private void rescueList() {
        if (!rescueListing.compareAndSet(false, true)) return;
        try {
            File dshHome = new File(root, "home/.dsh-tavern");
            if (!dshHome.isDirectory()) {
                rescueCatalog = null;
                rescueListError = "没有找到酒馆数据目录，可能尚未初始化或已被清空";
                rescueListAt = System.currentTimeMillis();
                return;
            }
            File script = new File(root, "src/tavern-plugin/lib/rescue-export.mjs");
            if (!node().canExecute()) {
                rescueCatalog = null;
                rescueListError = "找不到可执行的 libnode.so";
                rescueListAt = System.currentTimeMillis();
                return;
            }
            if (!script.isFile()) {
                rescueCatalog = null;
                rescueListError = "找不到救援导出脚本（程序文件可能已损坏）";
                rescueListAt = System.currentTimeMillis();
                return;
            }
            JSONObject res = runRescueScript(script, Collections.singletonList("--list"), false);
            rescueCatalog = res;
            rescueListError = null;
            rescueListAt = System.currentTimeMillis();
        } catch (Throwable t) {
            rescueCatalog = null;
            rescueListError = t.getMessage() != null ? t.getMessage() : String.valueOf(t);
            rescueListAt = System.currentTimeMillis();
            log("救援扫描失败：" + rescueListError);
        } finally {
            rescueListing.set(false);
        }
    }

    /** 释放 cache/rescue/ 临时包（用户保存完成、关闭弹窗或取消保存后调用，避免占手机空间）。 */
    private void cleanupRescueCache() {
        if (rescueExporting) return;
        rescueFile = null;
        rescueFileName = null;
        try {
            deleteTree(new File(getCacheDir(), "rescue"));
        } catch (IOException ignored) {
        }
    }

    private static final String V8_HEAP_HINT = "内存不足（V8 堆达上限）";

    private static final class RescueHeapExhaustedException extends IOException {
        RescueHeapExhaustedException(String output) {
            super(V8_HEAP_HINT + "：" + output);
        }
    }

    private static boolean isRescueLimitError(String message) {
        if (message == null) return false;
        return message.contains("请取消一部分板块后分两次导出")
                || message.contains("文件数量过多")
                || message.contains("压缩包超过 4 GB")
                || message.contains("请至少选择")
                || message.contains("所选板块或条目没有可导出的内容");
    }

    /**
     * 救援存档：不启动酒馆，直接调用 tavern-plugin/lib/rescue-export.mjs 流式导出标准 .dshtransfer 包。
     * 支持按用户勾选的 selectionJson 与 includeImages 局部导出；Node 或源码损坏时自动兜底用 Java 打成原始数据 zip。
     * 产物写入 cache/rescue/，随后由界面用 ACTION_CREATE_DOCUMENT 让用户选位置保存，保存或关闭后自动清理缓存。
     */
    private void rescueExport(String selectionJson, boolean includeImages, boolean rawOnly) {
        long started = System.currentTimeMillis();
        String stamp = new java.text.SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new java.util.Date(started));
        List<String> notes = new ArrayList<>();
        rescueExporting = true;
        rescueFile = null;
        rescueFileName = null;
        rescueIsRaw = false;
        setPhase("preparing", rawOnly ? "正在打包原始数据包（兜底）" : "正在救援存档：准备导出环境");
        progress = -1;
        try {
            File dshHome = new File(root, "home/.dsh-tavern");
            if (!dshHome.isDirectory()) {
                finishRescue(false, false, null, null, "没有找到酒馆数据目录，可能尚未初始化或已被清空。", notes, started);
                return;
            }
            File dir = new File(getCacheDir(), "rescue");
            deleteTree(dir);
            dir.mkdirs();

            String primaryError = null;
            boolean heapExhausted = false;
            if (!rawOnly) {
                File out = new File(dir, "DSH酒馆救援备份-" + stamp + ".dshtransfer");
                File script = new File(root, "src/tavern-plugin/lib/rescue-export.mjs");
                if (!node().canExecute()) {
                    primaryError = "找不到可执行的 libnode.so";
                } else if (!script.isFile()) {
                    primaryError = "找不到救援导出脚本（程序文件可能已损坏）";
                } else {
                    File selFile = null;
                    try {
                        List<String> extraArgs = new ArrayList<>();
                        extraArgs.add("--out");
                        extraArgs.add(out.getPath());
                        extraArgs.add(includeImages ? "--images" : "--no-images");
                        if (selectionJson != null && !selectionJson.isEmpty()) {
                            selFile = new File(dir, "selection.json");
                            Files.write(selFile.toPath(), selectionJson.getBytes(StandardCharsets.UTF_8));
                            extraArgs.add("--selection-file");
                            extraArgs.add(selFile.getPath());
                        }
                        JSONObject res = runRescueScript(script, extraArgs, true);
                        if (out.isFile() && out.length() > 0) {
                            String filename = res.optString("filename", out.getName());
                            if (filename.isEmpty()) filename = out.getName();
                            StringBuilder summary = new StringBuilder();
                            JSONObject totals = res.optJSONObject("totals");
                            int items = totals != null ? totals.optInt("items", 0) : 0;
                            summary.append("已导出标准酒馆备份包（.dshtransfer，共 ").append(items).append(" 项，")
                                    .append(formatBytes(out.length())).append("）。");
                            JSONArray parts = res.optJSONArray("parts");
                            if (parts != null && parts.length() > 0) {
                                List<String> partTexts = new ArrayList<>();
                                for (int i = 0; i < parts.length(); i++) {
                                    JSONObject p = parts.optJSONObject(i);
                                    if (p != null) partTexts.add(p.optString("label") + " " + p.optInt("items"));
                                }
                                if (!partTexts.isEmpty()) summary.append("\n包含：").append(String.join("、", partTexts)).append("。");
                            }
                            summary.append("\n不含 API key 与账号；可直接用酒馆里的「导入」恢复。");
                            JSONArray warnings = res.optJSONArray("warnings");
                            if (warnings != null && warnings.length() > 0) {
                                summary.append("\n\n有 ").append(warnings.length()).append(" 项未能导出（已跳过，详见日志 rescue.log）。");
                                for (int i = 0; i < warnings.length(); i++) notes.add("跳过：" + warnings.optString(i));
                            }
                            notes.add("标准导出成功：" + filename + "（" + formatBytes(out.length()) + "）");
                            finishRescue(true, false, out, filename, summary.toString(), notes, started);
                            return;
                        }
                        primaryError = "导出脚本未生成备份文件";
                    } catch (Throwable t) {
                        primaryError = t.getMessage() != null ? t.getMessage() : String.valueOf(t);
                        notes.add("标准导出失败：" + primaryError);
                        heapExhausted = t instanceof RescueHeapExhaustedException;
                        if (!heapExhausted && isRescueLimitError(primaryError)) {
                            deleteTree(dir);
                            finishRescue(false, false, null, null,
                                    "标准导出未完成：" + primaryError + "\n\n请重新点「救援存档」，减少勾选的板块或条目、分批导出，或取消勾选「含对话配图」。",
                                    notes, started);
                            return;
                        }
                        log("救援存档标准导出失败，将尝试原始数据包兜底：" + primaryError);
                    } finally {
                        if (selFile != null) selFile.delete();
                    }
                }
            } else {
                primaryError = "用户直接选择了兜底原始打包";
            }

            // 兜底：脚本跑不起来时，Java 直接把所有非程序用户文件打成原始 zip，确保数据能带走。
            setPhase("preparing", rawOnly ? "正在打包原始数据包（兜底）" : "标准导出不可用，正在打包原始数据包（兜底）");
            progress = 0;
            File rawZip = new File(dir, "DSH酒馆原始数据包-" + stamp + ".zip");
            int packed = packRawUserDataZip(rawZip);
            progress = -1;
            if (packed == 0 || !rawZip.isFile() || rawZip.length() == 0) {
                deleteTree(dir);
                finishRescue(false, false, null, null,
                        "救援存档失败。\n标准导出失败：" + primaryError + "\n兜底打包也未找到可保存的用户文件。", notes, started);
                return;
            }
            notes.add("兜底原始打包成功：" + rawZip.getName() + "（" + packed + " 个文件，" + formatBytes(rawZip.length()) + "）");
            String summary = (rawOnly
                    ? "已用兜底模式把 "
                    : (heapExhausted ? V8_HEAP_HINT + "导致标准导出失败"
                            : "酒馆程序或数据损坏导致标准导出失败（" + primaryError + "）") + "，已自动改用兜底模式把 ")
                    + packed + " 个用户原始文件打成 ZIP（" + formatBytes(rawZip.length()) + "）。\n\n"
                    + "· 该文件不能直接从酒馆「导入」页导入，可用于手动恢复或排查。\n"
                    + "· 包含本机配置（含 cordis.patch.yml 等），可能含 API key，请妥善保管，不要发给他人。";
            finishRescue(true, true, rawZip, rawZip.getName(), summary, notes, started);
        } catch (Throwable t) {
            progress = -1;
            String msg = t.getMessage() != null ? t.getMessage() : String.valueOf(t);
            notes.add("异常：" + msg);
            log(android.util.Log.getStackTraceString(t));
            finishRescue(false, false, null, null, "救援存档失败：" + msg, notes, started);
        } finally {
            rescueExporting = false;
            progress = -1;
        }
    }

    private JSONObject runRescueScript(File script, List<String> extraArgs, boolean reportStatus) throws Exception {
        List<String> command = new ArrayList<>();
        command.add(node().getPath());
        command.add("--max-old-space-size=1024");
        command.add("--use-bundled-ca");
        File preload = new File(root, "usr/lib/dsh-android/preload.cjs");
        if (preload.isFile()) {
            command.add("--require");
            command.add(preload.getPath());
        }
        command.add(script.getPath());
        command.addAll(extraArgs);
        command.add("--dsh-home");
        command.add(new File(root, "home/.dsh-tavern").getPath());
        command.add("--source-root");
        command.add(new File(root, "src").getPath());

        ProcessBuilder pb = new ProcessBuilder(command);
        baseEnvironment(pb.environment());
        File srcDir = new File(root, "src");
        pb.directory(srcDir.isDirectory() ? srcDir : root);
        pb.redirectErrorStream(true);
        Process p = pb.start();
        JSONObject result = null;
        boolean heapExhausted = false;
        StringBuilder other = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                Matcher sm = TOOL_STATUS.matcher(line);
                if (sm.find()) {
                    if (reportStatus) setPhase("preparing", sm.group(1));
                    continue;
                }
                Matcher pm = TOOL_PROGRESS.matcher(line);
                if (pm.find()) {
                    if (reportStatus) progress = Math.max(0, Math.min(100, Integer.parseInt(pm.group(1))));
                    continue;
                }
                if (line.startsWith("RESULT ")) {
                    result = new JSONObject(line.substring(7));
                } else {
                    if (!heapExhausted) heapExhausted = V8_HEAP_HINT.equals(extractFatalHint(line));
                    if (other.length() < 4000) other.append(line).append('\n');
                }
            }
        }
        p.waitFor();
        if (result == null) {
            String output = other.toString().trim();
            if (heapExhausted) throw new RescueHeapExhaustedException(output);
            throw new IOException("救援脚本没有返回结果：" + output);
        }
        if ("error".equals(result.optString("kind"))) throw new IOException(result.optString("error", "未知错误"));
        return result;
    }

    /** 兜底打包：把 files/t 下所有非程序常规文件（跳过 quarantine、tmp、静态资源缓存与软链接）流式写进 zip。 */
    private int packRawUserDataZip(File zipFile) throws IOException {
        Path base = root.toPath();
        List<Path> files = new ArrayList<>();
        Files.walkFileTree(base, new SimpleFileVisitor<Path>() {
            @Override
            public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                if (dir.equals(base)) return FileVisitResult.CONTINUE;
                String rel = base.relativize(dir).toString().replace(File.separatorChar, '/') + "/";
                if (isProgram(rel) || rel.startsWith("quarantine/") || rel.startsWith("tmp/")
                        || rel.startsWith("src.next/") || rel.startsWith("src.prev/")
                        || rel.startsWith("update-backup/") || rel.startsWith("pnpm-store/")
                        || rel.endsWith("/cache/static-assets/") || rel.endsWith("/tmp-exports/")) {
                    return FileVisitResult.SKIP_SUBTREE;
                }
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                if (!attrs.isRegularFile() || attrs.isSymbolicLink()) return FileVisitResult.CONTINUE;
                String rel = base.relativize(file).toString().replace(File.separatorChar, '/');
                if (!isProgram(rel)) files.add(file);
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFileFailed(Path file, IOException exc) {
                return FileVisitResult.CONTINUE;
            }
        });
        int total = files.size();
        if (total == 0) return 0;
        byte[] buf = new byte[1 << 16];
        int written = 0;
        try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(zipFile), 1 << 16))) {
            for (int i = 0; i < total; i++) {
                Path file = files.get(i);
                String rel = base.relativize(file).toString().replace(File.separatorChar, '/');
                try (InputStream in = new FileInputStream(file.toFile())) {
                    zos.putNextEntry(new ZipEntry(rel));
                    int n;
                    while ((n = in.read(buf)) > 0) zos.write(buf, 0, n);
                    zos.closeEntry();
                    written++;
                } catch (IOException ignored) {
                }
                progress = Math.min(99, (i + 1) * 100 / total);
            }
        }
        return written;
    }

    private void finishRescue(boolean ok, boolean raw, File file, String filename, String summary, List<String> notes, long started) {
        rescueOk = ok;
        rescueIsRaw = raw;
        rescueFile = ok && file != null ? file.getPath() : null;
        rescueFileName = ok ? filename : null;
        rescueReport = summary;
        rescueReportAt = System.currentTimeMillis();
        if (ok) HapticSoundEngine.get(this).playFinished("rescue:" + rescueReportAt);
        else HapticSoundEngine.get(this).playErrorCue("rescue:" + rescueReportAt);
        try {
            File logs = new File(getFilesDir(), "logs");
            logs.mkdirs();
            StringBuilder full = new StringBuilder("救援导出于 ")
                    .append(new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(new java.util.Date(started)))
                    .append("，用时 ").append((System.currentTimeMillis() - started) / 1000).append(" 秒，")
                    .append(ok ? (raw ? "兜底打包成功" : "标准导出成功") : "失败").append('\n');
            for (String line : notes) full.append("- ").append(line).append('\n');
            Files.write(new File(logs, "rescue.log").toPath(), full.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
        }
        log("救援存档：" + (ok ? (raw ? "已打包原始数据 " : "已导出 ") + filename : "失败"));
    }

    static String formatBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format(Locale.ROOT, "%.1f KB", bytes / 1024.0);
        if (bytes < 1024L * 1024 * 1024) return String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0));
        return String.format(Locale.ROOT, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0));
    }

    /** 载荷按打包时的设备路径生成；实际数据目录不同（多用户、工作资料）时改写记录在案的文件。 */
    private void rewriteRoot(File root) throws IOException {
        File built = new File(root, ".payload-root");
        File list = new File(root, ".payload-root-files");
        if (!built.exists() || !list.exists()) return;
        String from = new String(Files.readAllBytes(built.toPath()), StandardCharsets.UTF_8).trim();
        String to = root.getAbsolutePath();
        if (from.equals(to)) return;
        int changed = 0;
        for (String line : Files.readAllLines(list.toPath(), StandardCharsets.UTF_8)) {
            if (line.isEmpty()) continue;
            Path file = new File(root, line).toPath();
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
            String text = new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
            if (!text.contains(from)) continue;
            Files.write(file, text.replace(from, to).getBytes(StandardCharsets.UTF_8));
            changed++;
        }
        log("数据目录为 " + to + "，已改写 " + changed + " 个文件中的路径");
    }

    /** 递归删除，不跟随软链接（node_modules 里的链接指向 src）。 */
    static void deleteTree(File file) throws IOException {
        Path path = file.toPath();
        if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) return;
        Files.walkFileTree(path, new SimpleFileVisitor<Path>() {
            @Override
            public FileVisitResult visitFile(Path p, BasicFileAttributes attrs) throws IOException {
                Files.delete(p);
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult postVisitDirectory(Path p, IOException e) throws IOException {
                if (e != null) throw e;
                Files.delete(p);
                return FileVisitResult.CONTINUE;
            }
        });
    }

    // ---------------------------------------------------------------- 进程

    private File node() {
        return new File(getApplicationInfo().nativeLibraryDir, "libnode.so");
    }

    private String systemProxy() {
        try {
            ProxyInfo info = getSystemService(ConnectivityManager.class).getDefaultProxy();
            if (info == null || info.getHost() == null || info.getHost().isEmpty() || info.getPort() <= 0) return null;
            return "http://" + info.getHost() + ":" + info.getPort();
        } catch (Exception e) {
            return null;
        }
    }

    private void syncResolvConf() {
        List<String> servers = new ArrayList<>();
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            Network net = cm != null ? cm.getActiveNetwork() : null;
            LinkProperties lp = net != null ? cm.getLinkProperties(net) : null;
            if (lp != null) {
                for (InetAddress addr : lp.getDnsServers()) {
                    String host = addr != null ? addr.getHostAddress() : null;
                    if (host != null && !host.isEmpty() && !servers.contains(host)) servers.add(host);
                }
            }
        } catch (Exception ignored) {
        }
        if (!servers.contains("8.8.8.8")) servers.add("8.8.8.8");
        if (!servers.contains("1.1.1.1")) servers.add("1.1.1.1");
        StringBuilder sb = new StringBuilder();
        for (String s : servers) sb.append("nameserver ").append(s).append('\n');
        File out = new File(getDataDir(), "r");
        File tmp = new File(getDataDir(), "r.tmp");
        try {
            Files.write(tmp.toPath(), sb.toString().getBytes(StandardCharsets.UTF_8));
            if (!tmp.renameTo(out)) Files.write(out.toPath(), sb.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            log("写入 glibc resolv.conf 失败：" + e.getMessage());
        }
    }

    static boolean hasAgyBinary(Context context) {
        String nativeDir = context.getApplicationInfo().nativeLibraryDir;
        return new File(nativeDir, "libgld.so").isFile() && new File(nativeDir, "libagy_bin.so").isFile();
    }

    /**
     * 按启动页的 dsh-agy-link 开关同步 profiles/tavern/package.json 的 dsh.profile.bundles：
     * 关闭时从 bundles 移除 dsh-agy-link（保留 dependencies 与软链接以便热更新与重新开启），
     * 避免 DSH 加载其客户端插件而在酒馆内继续显示「设置 → Antigravity」与顶栏 AGY 图标；
     * 开启且插件包存在时再重新加入 bundles。
     */
    static String syncAgyProfileBundleJson(String rawJson, boolean enabled, boolean agyAvailable) throws Exception {
        JSONObject doc = new JSONObject(rawJson);
        JSONObject dshObj = doc.optJSONObject("dsh");
        if (dshObj == null) {
            dshObj = new JSONObject();
            doc.put("dsh", dshObj);
        }
        JSONObject profileObj = dshObj.optJSONObject("profile");
        if (profileObj == null) {
            profileObj = new JSONObject();
            dshObj.put("profile", profileObj);
        }
        JSONArray current = profileObj.optJSONArray("bundles");
        JSONArray next = new JSONArray();
        boolean hasAgy = false;
        if (current != null) {
            for (int i = 0; i < current.length(); i++) {
                String name = current.optString(i, "");
                if ("dsh-agy-link".equals(name)) {
                    hasAgy = true;
                    if (!enabled) continue;
                }
                next.put(current.get(i));
            }
        }
        boolean changed = false;
        if (enabled) {
            if (!hasAgy && agyAvailable) {
                next.put("dsh-agy-link");
                changed = true;
            }
        } else if (hasAgy) {
            changed = true;
        }
        if (!changed) return null;
        profileObj.put("bundles", next);
        return doc.toString(2) + "\n";
    }

    private void syncAgyProfileBundle() {
        if (!hasAgyBinary(this)) return;
        File profileDir = new File(root, "home/.dsh-tavern/profiles/tavern");
        File profilePkg = new File(profileDir, "package.json");
        if (!profilePkg.isFile()) return;
        boolean agyEnabled = prefs().getBoolean("agyEnabled", false);
        boolean agyAvailable = new File(profileDir, "node_modules/dsh-agy-link/package.json").isFile()
                || new File(root, "agy-link/package.json").isFile();
        try {
            String raw = new String(Files.readAllBytes(profilePkg.toPath()), StandardCharsets.UTF_8);
            String updated = syncAgyProfileBundleJson(raw, agyEnabled, agyAvailable);
            if (updated == null) return;
            File tmp = new File(profileDir, "package.json.tmp");
            Files.write(tmp.toPath(), updated.getBytes(StandardCharsets.UTF_8));
            if (!tmp.renameTo(profilePkg)) {
                Files.write(profilePkg.toPath(), updated.getBytes(StandardCharsets.UTF_8));
                tmp.delete();
            }
            log("已按启动页开关" + (agyEnabled ? "启用" : "停用") + " profile 中的 dsh-agy-link bundle");
        } catch (Exception e) {
            log("同步 dsh-agy-link profile 状态失败：" + e.getMessage());
        }
    }

    private void baseEnvironment(Map<String, String> env) throws IOException {
        File home = new File(root, "home");
        File dsh = new File(home, ".dsh-tavern");
        File tmp = new File(root, "tmp");
        tmp.mkdirs();
        env.clear();
        env.put("HOME", home.getPath());
        env.put("TMPDIR", tmp.getPath());
        env.put("PATH", "/system/bin:/system/xbin");
        env.put("ANDROID_ROOT", "/system");
        env.put("ANDROID_DATA", "/data");
        env.put("LANG", "zh_CN.UTF-8");
        env.put("DSH_HOME", dsh.getPath());
        env.put("DSH_TAVERN_CLI_HOME", dsh.getPath());
        env.put("DSH_TAVERN_RUNTIME_HOST", "cli");
        // 继承环境的子进程（如模板 worker 以外的 node 子进程）同样用自带证书库：Termux 的 CA 路径在 APK 里不存在。
        env.put("NODE_OPTIONS", "--use-bundled-ca");
        // 整体分发：更新由启动页负责，酒馆里的更新器只做检查。
        env.put("DSH_TAVERN_UPDATE_CHANNEL", "apk");
        env.put("DSH_TAVERN_ANDROID_EVENTS", "1");
        ThermalMonitor.DeviceSpec spec = ThermalMonitor.probeDevice(this);
        int uvThreads = ThermalMonitor.chooseUvThreadpoolSize(
                spec.tier,
                spec.cpuCores,
                ThermalMonitor.get(this).isSustainedThrottled(ThermalMonitor.SUSTAINED_THROTTLE_MS));
        env.put("UV_THREADPOOL_SIZE", String.valueOf(uvThreads));
        // 按运行时槽位隔离 Node 字节码编译缓存，避免每次冷启动全量重编 0.3 运行时树，删除槽位时自动随目录清理。
        File compileCacheDir = resolveCompileCacheDir();
        env.put("NODE_COMPILE_CACHE", compileCacheDir.getPath());
        if (hasAgyBinary(this)) {
            boolean agyEnabled = prefs().getBoolean("agyEnabled", false);
            env.put("DSH_AGY_ENABLED", agyEnabled ? "true" : "false");
            if (agyEnabled) {
                String nativeDir = getApplicationInfo().nativeLibraryDir;
                File agyLoader = new File(nativeDir, "libgld.so");
                File agyBin = new File(nativeDir, "libagy_bin.so");
                syncResolvConf();
                env.put("DSH_AGY_BIN", agyBin.getPath());
                env.put("DSH_ANDROID_AGY_LOADER", agyLoader.getPath());
                env.put("DSH_ANDROID_AGY_BIN", agyBin.getPath());
                File ca = new File(root, "usr/lib/dsh-android/cacert.pem");
                if (ca.isFile()) env.put("DSH_ANDROID_AGY_CA", ca.getPath());
                // 移动端默认 transport=cli / autoWarmup=false 已写入 dsh-agy-link/cordis.patch.yml（第 3 层默认），
                // 不再通过 DSH_AGY_TRANSPORT 环境变量写死，以便用户在面板或 /agy transport acp 中手动切换并持久化。
                // 由 DSHT 精确 lineage 接管压缩与历史变更解绑，关闭 dsh-agy-link 启发式 detectCompaction 假阳性；
                // 移动端默认收紧 ACP 池上限为 1（可通过 extra-env 覆盖）。
                env.put("DSH_AGY_DISABLE_COMPACTION", "1");
                env.put("DSH_AGY_ACP_MAX_PROCESSES", "1");
            }
        }
        String proxy = systemProxy();
        if (proxy != null) {
            env.put("HTTP_PROXY", proxy);
            env.put("HTTPS_PROXY", proxy);
            env.put("NO_PROXY", "127.0.0.1,localhost,::1");
            env.put("NODE_USE_ENV_PROXY", "1");
        }
        // 调试钩子：files/t/extra-env 里的 KEY=VALUE 追加进环境（验收用的固定输出模型、测试用的更新源）。
        env.putAll(extraEnv());
        // 双端 APK 完整性校验路径（放在 extraEnv 之后，避免被外部配置覆盖；Node 侧仍会通过 /proc/<ppid>/maps 交叉核验）。
        String apkPath = getApplicationInfo() != null ? getApplicationInfo().sourceDir : null;
        if (apkPath != null && !apkPath.isEmpty()) {
            env.put("DSH_ANDROID_APK_PATH", apkPath);
        }
    }

    /** 为当前激活的 DSH 运行时槽位解析独立的 Node 编译缓存目录（位于程序区 runtimes/<id>/cache/，删槽位时随目录清理）。 */
    static File compileCacheDirFor(File root, String activeRuntimeId) {
        String id = activeRuntimeId == null ? "" : activeRuntimeId.trim();
        if (!id.isEmpty() && id.matches("[A-Za-z0-9._-]+")) {
            File slotDir = new File(new File(root, "runtimes"), id);
            if (slotDir.isDirectory()) {
                return new File(new File(slotDir, "cache"), "node-compile-cache");
            }
        }
        return new File(new File(root, "tmp"), "node-compile-cache");
    }

    private File resolveCompileCacheDir() {
        refreshActiveRuntimeInfo();
        File dir = compileCacheDirFor(root, activeRuntime);
        dir.mkdirs();
        return dir;
    }

    private Map<String, String> extraEnv() {
        Map<String, String> out = new java.util.HashMap<>();
        File extra = new File(root, "extra-env");
        if (!extra.exists()) return out;
        try {
            for (String line : Files.readAllLines(extra.toPath(), StandardCharsets.UTF_8)) {
                int eq = line.indexOf('=');
                if (eq > 0 && !line.startsWith("#")) out.put(line.substring(0, eq).trim(), line.substring(eq + 1).trim());
            }
        } catch (IOException e) {
            log("读取 extra-env 失败：" + e.getMessage());
        }
        return out;
    }

    /** 按物理内存给 DSH 主进程分档：标称 12 GB 机型内核/GPU 预留后常见 10.5–11.5 GiB，标称 8 GB 约 7.3–7.6 GiB。extra-env 的 DSH_TAVERN_MAX_OLD_SPACE_MB 优先。 */
    static int chooseMaxOldSpaceMb(long totalMemBytes, String overrideValue) {
        if (overrideValue != null) {
            try {
                int v = Integer.parseInt(overrideValue.trim());
                if (v >= 256 && v <= 4096) return v;
            } catch (NumberFormatException ignored) {
            }
        }
        if (totalMemBytes >= (10L << 30)) return 1536;
        if (totalMemBytes >= (7L << 30)) return 1280;
        return 1024;
    }

    private int maxOldSpaceMb() {
        long total = 0;
        try {
            ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
            getSystemService(ActivityManager.class).getMemoryInfo(info);
            total = info.totalMem;
        } catch (Exception ignored) {
        }
        return chooseMaxOldSpaceMb(total, extraEnv().get("DSH_TAVERN_MAX_OLD_SPACE_MB"));
    }

    /** 从 node 输出行提取致命错误的简短原因，用于启动页显示；不是致命错误时返回 null。 */
    static String extractFatalHint(String line) {
        if (line == null) return null;
        if (line.contains("JavaScript heap out of memory") || line.contains("Reached heap limit")
                || line.contains("Ineffective mark-compacts near heap limit")) return V8_HEAP_HINT;
        int fatal = line.indexOf("FATAL ERROR:");
        if (fatal >= 0) return truncateHint(line.substring(fatal + "FATAL ERROR:".length()).trim());
        for (String marker : new String[]{"Scudo ERROR", "FORTIFY:", "Fatal error in", "Check failed:"}) {
            int at = line.indexOf(marker);
            if (at >= 0) return truncateHint(line.substring(at).trim());
        }
        return null;
    }

    private static String truncateHint(String text) {
        return text.length() > 60 ? text.substring(0, 60) : text;
    }

    static boolean isLingeringServerCommand(String cmd) {
        if (cmd == null || cmd.isEmpty()) return false;
        if (cmd.contains("libnode.so")) {
            return cmd.contains("@deepseek-ai/dsh/lib/bin.js")
                    || cmd.contains("server-script-worker.js")
                    || cmd.contains("server-template-worker.js");
        }
        // dsh-agy-link 在 POSIX 下以 detached=true 拉起 agy acp / -p 子进程，且 Android 上其内置 straySweeper
        // 无法通过 toybox ps 与 libagy_bin.so 命令行识别残留；服务停机/重启时在此一并回收。
        return cmd.contains("libagy_bin.so");
    }

    /** 清掉残留的酒馆服务端 libnode.so（主进程与卡脚本/模板 worker）及 detached libagy_bin.so 进程；不碰救援导出、源码更新等其他 node 进程。 */
    private void killLingeringServerNodes() {
        File[] procs = new File("/proc").listFiles();
        if (procs == null) return;
        int self = android.os.Process.myPid();
        int killed = 0;
        for (File proc : procs) {
            if (!proc.getName().matches("\\d+")) continue;
            int pid = Integer.parseInt(proc.getName());
            if (pid == self) continue;
            try {
                String cmd = new String(Files.readAllBytes(new File(proc, "cmdline").toPath()), StandardCharsets.UTF_8).replace('\0', ' ');
                if (!isLingeringServerCommand(cmd)) continue;
                Os.kill(pid, OsConstants.SIGKILL);
                killed++;
            } catch (Exception ignored) {
            }
        }
        if (killed > 0) log("已清理 " + killed + " 个残留的酒馆服务端进程");
    }

    private String activeRuntimePackageVersion() {
        JSONObject pkg = readJson(new File(root, "home/.dsh-tavern/runtime/lib/node_modules/@deepseek-ai/dsh/package.json"));
        return pkg == null ? "" : pkg.optString("version", "");
    }

    private void checkActiveRuntimeStorage() throws Exception {
        if (new File(root, "usr/lib/dsh-android/storage-compatibility.mjs").isFile()) tool("runtime-guard");
        else checkUnmanagedRuntimeStorage(activeRuntimePackageVersion());
    }

    private void checkUnmanagedRuntimeStorage(String version) throws IOException {
        File storage = new File(root, "home/.dsh-tavern/profile-data/tavern/storages");
        if (Files.isSymbolicLink(storage.toPath())) throw new IOException("存储目录是链接，已阻止切换。");
        if (!storage.exists()) return;
        String[] entries = storage.list();
        if (entries == null) throw new IOException("无法读取存储目录，已阻止切换。");
        if (entries.length == 0) return;
        if (!version.matches("\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?")) throw new IOException("无法识别目标 DSH 版本，已阻止切换。");
        boolean modern = MainActivity.compareSemverSimple(version, "0.4.0-0") >= 0;
        boolean hasModernStorage = false;
        for (String name : new String[]{"workspace.json", "schedule.json"}) {
            File file = new File(storage, name);
            if (Files.isSymbolicLink(file.toPath())) throw new IOException("存储文件是链接：" + name);
            if (!file.exists()) continue;
            JSONObject doc = readJson(file);
            JSONObject unit = doc == null ? null : doc.optJSONObject("unit");
            Object value = unit == null ? (doc == null ? null : doc.opt("version")) : unit.opt("version");
            if (!(value instanceof Integer) && !(value instanceof Long)) throw new IOException("无法识别存储版本：" + name);
            boolean modernDomain = ((Number) value).longValue() >= 3;
            if (modern != modernDomain) throw new IOException("DSH " + version + " 与 " + name + " 的存储版本不一致，请使用运行环境切换。");
            hasModernStorage |= modernDomain;
        }
        if (modern && !hasModernStorage) throw new IOException("已有存储缺少可验证的 v3 格式，请使用运行环境切换。");
    }

    private void requireRuntimeWritersStopped() throws IOException, InterruptedException {
        killLingeringServerNodes();
        for (int attempt = 0; attempt < 30; attempt++) {
            File[] processes = new File("/proc").listFiles();
            if (processes == null) break;
            boolean writing = false;
            for (File entry : processes) {
                if (!entry.getName().matches("\\d+")) continue;
                try {
                    String cmd = new String(Files.readAllBytes(new File(entry, "cmdline").toPath()), StandardCharsets.UTF_8);
                    if (cmd.contains(root.getPath() + "/") && (isLingeringServerCommand(cmd) || cmd.contains("/source-update.mjs"))) {
                        writing = true;
                        break;
                    }
                } catch (IOException ignored) {
                }
            }
            if (!writing) return;
            Thread.sleep(100);
        }
        throw new IOException("无法确认原运行时和切换工具均已停止，已保留存储与恢复记录。");
    }

    private void recoverInterruptedRuntimeSwitch() throws Exception {
        if (!new File(root, "runtime-switch-backup").exists()) return;
        requireRuntimeWritersStopped();
        tool("runtime-recover");
    }

    private void startServer() throws Exception {
        startServer(false);
    }

    private void startServer(boolean preparedSwitch) throws Exception {
        if (preparedSwitch) tool("runtime-guard", "--prepared");
        else {
            ensurePayload(false);
            checkActiveRuntimeStorage();
        }
        PerfBenchmark.prepareProfile(this, root);
        syncAgyProfileBundle();
        File dsh = new File(root, "home/.dsh-tavern");
        File credentials = new File(dsh, ".credentials.yaml");
        if (credentials.exists()) Os.chmod(credentials.getPath(), 0600);
        sourceInfo = describeSource();
        stopLanProxy();
        trustedLanIps = Collections.emptyList();

        List<String> command = new ArrayList<>();
        int heapMb = maxOldSpaceMb();
        log("启动参数：V8 老生代上限 " + heapMb + " MB");
        command.add(node().getPath());
        command.add("--max-old-space-size=" + heapMb);
        command.add("--use-bundled-ca");
        command.add("--expose-internals");
        command.add("--require");
        command.add(root + "/usr/lib/dsh-android/preload.cjs");
        command.add(dsh + "/runtime/lib/node_modules/@deepseek-ai/dsh/lib/bin.js");
        command.add("--profile");
        command.add("tavern");
        command.add("--host");
        command.add("127.0.0.1");
        command.add("--port");
        command.add(String.valueOf(PORT));
        command.add("--no-open");
        if (prefs().getBoolean("lanAccess", false)) {
            List<String> candidates = LanProxy.discoverLanAddresses(this);
            if (!candidates.isEmpty()) {
                for (String ip : candidates) {
                    command.add("--trusted-host");
                    command.add(ip + ":" + PORT);
                }
                trustedLanIps = candidates;
            } else {
                lanError = "未检测到 Wi-Fi 或局域网地址（请连接 Wi-Fi 或开启热点后点「刷新地址」）";
            }
        }

        ProcessBuilder pb = new ProcessBuilder(command);
        baseEnvironment(pb.environment());
        if (systemProxy() != null) log("使用系统代理 " + systemProxy());
        pb.directory(new File(root, "src"));
        pb.redirectErrorStream(true);

        File logs = new File(getFilesDir(), "logs");
        logs.mkdirs();
        rotate(new File(logs, "node.log"));
        error = null;
        url = null;
        setPhase("starting", "正在启动酒馆");
        long started = System.currentTimeMillis();
        stopping = false;
        Process p = pb.start();
        process = p;
        applyWakeLock();
        Thread reader = new Thread(() -> pump(p, new File(logs, "node.log"), started), "tavern-log");
        reader.start();
    }

    private static void rotate(File log) {
        if (log.exists() && log.length() > 0) log.renameTo(new File(log.getParentFile(), "node.prev.log"));
    }

    private void pump(Process p, File logFile, long started) {
        String fatalHint = null;
        try (OutputStream file = new FileOutputStream(logFile);
             BufferedReader reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.startsWith(NATIVE_EVENT_PREFIX)) {
                    handleNativeServerEvent(line.substring(NATIVE_EVENT_PREFIX.length()));
                    continue;
                }
                file.write((line + "\n").getBytes(StandardCharsets.UTF_8));
                file.flush();
                log(line);
                String hint = extractFatalHint(line);
                // 只升级更明确的原因：堆内存不足优先于笼统的 FATAL ERROR。
                if (hint != null && (fatalHint == null || hint.startsWith("内存不足"))) fatalHint = hint;
                if (url == null && process == p) {
                    Matcher m = URL.matcher(line);
                    if (m.find()) {
                        url = m.group(1);
                        runningSince = System.currentTimeMillis();
                        setPhase("running", "运行中（启动用时 " + (System.currentTimeMillis() - started) + " ms）");
                        HapticSoundEngine.get(this).playFinished("server-ready:" + runningSince);
                        ops.execute(() -> activateLanForProcess(p));
                    }
                }
            }
        } catch (IOException ignored) {
        }
        int code;
        try {
            code = p.waitFor();
        } catch (InterruptedException e) {
            return;
        }
        if (process != p) return;
        process = null;
        url = null;
        activeTurnsCount = 0;
        LiveStatusController.get(this).clearNow();
        stopLanProxy();
        trustedLanIps = Collections.emptyList();
        applyWakeLock();
        killLingeringServerNodes();
        lastExit = (fatalHint != null ? fatalHint + "，" : "") + "退出码 " + code + (code > 128 ? "（信号 " + (code - 128) + "）" : "") + "，"
                + new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date());
        if (stopping || !wantRunning) return;
        // 意外退出：系统杀后台子进程（Android 12+ phantom process）、内存不足或程序崩溃。5 分钟内最多自动重启 3 次。
        long now = System.currentTimeMillis();
        synchronized (crashes) {
            crashes.addLast(now);
            while (!crashes.isEmpty() && now - crashes.peekFirst() > 5 * 60_000) crashes.removeFirst();
            if (crashes.size() > 3) {
                error = "酒馆服务 5 分钟内意外退出了 " + crashes.size() + " 次，已停止自动重启（" + lastExit + "）";
                setPhase("failed", "反复退出");
                return;
            }
        }
        autoRestarts++;
        setPhase("starting", "酒馆服务意外退出（" + lastExit + "），正在自动重启");
        log("服务意外退出（" + lastExit + "），2 秒后自动重启");
        ops.execute(() -> {
            try {
                Thread.sleep(2000);
                if (wantRunning && process == null) startServer();
            } catch (Throwable t) {
                error = String.valueOf(t);
                setPhase("failed", "自动重启失败");
            }
        });
    }

    private void stopLanProxy() {
        lanProxy.stop();
        lanIps = Collections.emptyList();
        lanError = null;
    }

    private void activateLanForProcess(Process p) {
        if (process != p || url == null) return;
        if (!prefs().getBoolean("lanAccess", false)) {
            stopLanProxy();
            notify(status);
            return;
        }
        List<String> candidates = trustedLanIps;
        if (candidates.isEmpty()) {
            if (lanError == null) {
                lanError = "未检测到 Wi-Fi 或局域网地址（请连接 Wi-Fi 或开启热点后点「刷新地址」）";
            }
            notify(status);
            return;
        }
        LanProxy.StartResult res = lanProxy.start(candidates, PORT);
        lanIps = res.boundIps;
        lanError = res.boundIps.isEmpty() ? ("局域网监听失败：" + (res.error != null ? res.error : "未知错误")) : null;
        if (!lanIps.isEmpty()) {
            log("局域网访问已开启：" + String.join("，", lanIps) + "（端口 " + PORT + "）");
        } else {
            log(lanError);
        }
        notify(status);
    }

    private void syncLan() throws Exception {
        boolean enabled = prefs().getBoolean("lanAccess", false);
        if (!enabled) {
            boolean hadProxy = !lanIps.isEmpty() || lanError != null;
            stopLanProxy();
            notify(status);
            if (hadProxy) log("局域网访问已关闭");
            return;
        }
        if (process == null) {
            lanError = null;
            notify(status);
            return;
        }
        List<String> candidates = LanProxy.discoverLanAddresses(this);
        if (candidates.isEmpty()) {
            lanProxy.stop();
            lanIps = Collections.emptyList();
            lanError = "未检测到 Wi-Fi 或局域网地址（请连接 Wi-Fi 或开启热点后点「刷新地址」）";
            notify(status);
            return;
        }
        if (trustedLanIps.containsAll(candidates)) {
            if (url != null) {
                LanProxy.StartResult res = lanProxy.start(candidates, PORT);
                lanIps = res.boundIps;
                lanError = res.boundIps.isEmpty() ? ("局域网监听失败：" + (res.error != null ? res.error : "未知错误")) : null;
                if (!lanIps.isEmpty()) {
                    log("局域网访问已开启：" + String.join("，", lanIps) + "（端口 " + PORT + "）");
                }
                notify(status);
            }
            return;
        }
        log("局域网地址变化，正在重启服务以应用新地址");
        wantRunning = true;
        stopServer();
        startServer();
    }

    private void stopServer() throws InterruptedException {
        stopLanProxy();
        trustedLanIps = Collections.emptyList();
        Process p = process;
        if (p == null) return;
        stopping = true;
        setPhase("stopping", "正在停止");
        p.destroy();
        if (!p.waitFor(8, TimeUnit.SECONDS) && !p.destroyForcibly().waitFor(3, TimeUnit.SECONDS)) {
            throw new IllegalStateException("酒馆进程尚未退出，已停止切换。");
        }
        process = null;
        url = null;
        activeTurnsCount = 0;
        LiveStatusController.get(this).clearNow();
        killLingeringServerNodes();
        applyWakeLock();
    }

    private boolean waitRunning(long timeoutMs) throws InterruptedException {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (url != null) return true;
            if (process == null) return false;
            Thread.sleep(300);
        }
        return url != null;
    }

    private String describeAgyLink() {
        if (!hasAgyBinary(this)) return "";
        JSONObject a = readJson(new File(root, "agy-link/.agy-link-source.json"));
        if (a == null) return "";
        String ver = a.optString("version");
        String rev = a.optString("revision");
        String revPart = rev.isEmpty() ? "" : " · " + (rev.length() > 7 ? rev.substring(0, 7) : rev);
        return "dsh-agy-link v" + ver + revPart + ("hot-update".equals(a.optString("from")) ? "（已热更新）" : "");
    }

    private void refreshActiveRuntimeInfo() {
        String active = "";
        String bundled = "";
        JSONObject state = readJson(new File(root, "active-runtime.json"));
        if (state != null) {
            active = state.optString("active", "").trim();
            bundled = state.optString("bundled", "").trim();
        }
        if (active.isEmpty()) {
            JSONObject pkg = readJson(new File(root, "home/.dsh-tavern/runtime/lib/node_modules/@deepseek-ai/dsh/package.json"));
            if (pkg != null) active = pkg.optString("version", "").trim();
        }
        if (bundled.isEmpty()) {
            JSONObject pr = payloadRuntime();
            if (pr != null) bundled = pr.optString("id", "").trim();
            if (bundled.isEmpty()) bundled = active;
        }
        activeRuntime = active;
        bundledRuntime = bundled;
    }

    private String describeSource() {
        refreshActiveRuntimeInfo();
        JSONObject s = readJson(new File(root, "src/.native-source.json"));
        String base = "";
        if (s != null) {
            String rev = s.optString("revision");
            base = "酒馆 v" + s.optString("version") + " · " + (rev.length() > 7 ? rev.substring(0, 7) : rev)
                    + ("hot-update".equals(s.optString("from")) ? "（已热更新）" : "");
        }
        if (!activeRuntime.isEmpty()) {
            base = base.isEmpty() ? ("DSH " + activeRuntime) : (base + " · DSH " + activeRuntime);
        }
        String agy = describeAgyLink();
        if (agy.isEmpty()) return base;
        return base.isEmpty() ? agy : base + " / " + agy;
    }

    // ---------------------------------------------------------------- 更新

    /** 用 libnode.so 跑 source-update.mjs，转发 DSH_STATUS，返回 RESULT。 */
    private JSONObject tool(String... args) throws Exception {
        List<String> command = new ArrayList<>();
        command.add(node().getPath());
        command.add("--use-bundled-ca");
        command.add(root + "/usr/lib/dsh-android/source-update.mjs");
        for (String a : args) command.add(a);
        command.add("--root");
        command.add(root.getPath());
        ProcessBuilder pb = new ProcessBuilder(command);
        baseEnvironment(pb.environment());
        pb.directory(root);
        pb.redirectErrorStream(true);
        Process p = pb.start();
        JSONObject result = null;
        StringBuilder other = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                Matcher m = TOOL_STATUS.matcher(line);
                if (m.find()) updateMessage = m.group(1);
                else if (line.startsWith("RESULT ")) result = new JSONObject(line.substring(7));
                else if (other.length() < 4000) other.append(line).append('\n');
            }
        }
        p.waitFor();
        if (result == null) throw new IOException("更新工具没有返回结果：" + other);
        if ("error".equals(result.optString("kind"))) throw new IOException(result.optString("error"));
        return result;
    }

    private static String shortRev(String rev) {
        return rev != null && rev.length() > 7 ? rev.substring(0, 7) : (rev == null ? "" : rev);
    }

    private void checkUpdates() {
        updateState = "checking";
        updateMessage = "正在检查更新";
        try {
            boolean withAgy = hasAgyBinary(this);
            JSONObject r = withAgy
                    ? tool("check", "--apk-version-code", String.valueOf(versionCode()), "--with-agy")
                    : tool("check", "--apk-version-code", String.valueOf(versionCode()));
            // 安装包以 Java 读到的发布信息为准（与启动时的自动检查一致）；读不到时才用 Node 读到的旧地址结果。
            JSONObject feed = null;
            try {
                feed = fetchApkFeed();
                prefs().edit().putLong("apkCheckedAt", System.currentTimeMillis()).apply();
            } catch (Exception ignored) {
            }
            JSONObject apk = r.optJSONObject("apk");
            if (feed != null) {
                apkRelease = apkOffered(feed) ? feed : null;
                updateNotice(feed);
            } else {
                apkRelease = apk != null && apk.optBoolean("available") ? apk : null;
            }
            String source = r.optString("source");
            JSONObject latest = r.optJSONObject("latest");
            String latestText = latest == null ? "" : "v" + latest.optString("version") + " · " + shortRev(latest.optString("revision"));
            JSONObject agy = r.optJSONObject("agyLink");
            String agyStatus = agy == null ? "" : agy.optString("status");
            boolean agyAvailable = "available".equals(agyStatus);
            JSONObject agyLatest = agy == null ? null : agy.optJSONObject("latest");
            String agyLatestText = agyLatest == null ? "" : "v" + agyLatest.optString("version") + " · " + shortRev(agyLatest.optString("revision"));
            boolean agyDeps = agy != null && agy.optBoolean("deps");
            String agyWarn = agy == null ? "" : agy.optString("checkWarning");
            String agyErr = "error".equals(agyStatus) ? agy.optString("error") : "";
            String extraNote = !agyWarn.isEmpty() ? "\n" + agyWarn : (!agyErr.isEmpty() ? "\ndsh-agy-link 检查失败：" + agyErr : "");

            if ("available".equals(source) && agyAvailable) {
                updateState = "source";
                String deps = r.optString("deps");
                boolean needDeps = "true".equals(deps) || "maybe".equals(deps) || agyDeps;
                updateMessage = "有新版酒馆 " + latestText + " 与新版 dsh-agy-link " + agyLatestText
                        + (needDeps ? "：依赖有变化，更新时会在手机上补装变化的包（存档和设置保留）" : "：可直接一并热更新（存档和设置保留）")
                        + extraNote;
            } else if ("available".equals(source)) {
                updateState = "source";
                String deps = r.optString("deps");
                updateMessage = ("true".equals(deps)
                        ? "有新版酒馆 " + latestText + "：依赖有变化，更新时会在手机上补装变化的包（需联网，几分钟，存档和设置保留）"
                        : "maybe".equals(deps)
                        ? "有新版酒馆 " + latestText + "：依赖可能有变化，更新时会在手机上补装变化的包（存档和设置保留）"
                        : "有新版酒馆 " + latestText + "：依赖没变，可以直接更新源码（约 17 MB，存档和设置保留）")
                        + extraNote;
            } else if (agyAvailable) {
                updateState = "source";
                long bytes = agyLatest == null ? 0 : agyLatest.optLong("size");
                String sizeHint = bytes > 0 ? String.format(Locale.US, "约 %.1f MB，", Math.max(0.1, bytes / 1048576.0)) : "";
                String tavernNote = "needs-apk".equals(source)
                        ? "\n（酒馆新版本 " + latestText + " 更换了 DSH 运行时，仍需新版安装包）"
                        : ("error".equals(source) ? "\n（酒馆源码检查失败：" + r.optString("sourceError") + "）" : "");
                updateMessage = "有新版 dsh-agy-link " + agyLatestText
                        + (agyDeps ? "：依赖有变化，更新时会在手机上补装（存档和设置保留）" : "：" + sizeHint + "可直接热更新（存档和设置保留）")
                        + tavernNote + extraNote;
            } else if (apkRelease != null) {
                updateState = "apk";
                updateMessage = apkMessage(apkRelease);
            } else if ("needs-apk".equals(source)) {
                updateState = "needs-apk";
                updateMessage = "有新版酒馆 " + latestText + "，但更换了 DSH 运行时，需要新版安装包；对应的安装包还没发布";
            } else if ("error".equals(source)) {
                updateState = "error";
                updateMessage = "检查失败：" + r.optString("sourceError");
            } else {
                updateState = "up-to-date";
                JSONObject cur = r.optJSONObject("current");
                JSONObject agyCur = agy == null ? null : agy.optJSONObject("current");
                String warning = r.optString("checkWarning");
                String curPart = cur == null ? "" : "酒馆 v" + cur.optString("version") + " · " + shortRev(cur.optString("revision"));
                if (agyCur != null && !agyCur.optString("version").isEmpty()) {
                    String aRev = shortRev(agyCur.optString("revision"));
                    String agyPart = "dsh-agy-link v" + agyCur.optString("version") + (aRev.isEmpty() ? "" : " · " + aRev);
                    curPart = curPart.isEmpty() ? agyPart : curPart + "；" + agyPart;
                }
                String signerWarn = ApkIntegrity.currentReport().remoteMismatch
                        ? "\n⚠ 当前安装包签名与官方发布版不一致，无法直接覆盖更新；请先通过「高级 → 救援存档」备份，再卸载前往官方发布页下载免费无广告正版。"
                        : "";
                updateMessage = "已是最新" + (curPart.isEmpty() ? "" : "（" + curPart + "）")
                        + (warning.isEmpty() ? "" : "\n" + warning)
                        + extraNote
                        + signerWarn;
            }
        } catch (Throwable t) {
            updateState = "error";
            updateMessage = "检查失败：" + (t.getMessage() != null ? t.getMessage() : t);
        }
    }

    // ---------------------------------------------------------------- 新版安装包（Java 直接检查，不依赖 Node）

    static String apkMessage(JSONObject r) {
        String notes = r.optString("notes").trim();
        return "有新版安装包 " + r.optString("versionName") + "（" + r.optLong("size") / 1048576 + " MB）"
                + (notes.isEmpty() ? "" : "\n" + notes);
    }

    /** 启动时调用：6 小时内用上次读到的发布信息，否则联网读。失败只记日志，不打扰用户。 */
    private void apkCheck() {
        if (!apkChecking.compareAndSet(false, true)) return;
        try {
            SharedPreferences p = prefs();
            boolean custom = extraEnv().containsKey("DSH_NATIVE_APK_FEED");
            String cached = p.getString("apkLatest", null);
            JSONObject feed;
            if (!custom && cached != null && System.currentTimeMillis() - p.getLong("apkCheckedAt", 0) < APK_CHECK_INTERVAL_MS) {
                feed = new JSONObject(cached);
            } else {
                feed = fetchApkFeed();
                p.edit().putLong("apkCheckedAt", System.currentTimeMillis()).apply();
            }
            updateNotice(feed);
            String us = updateState;
            if (apkRelease != null && ("idle".equals(us) || "up-to-date".equals(us))) {
                updateState = "apk";
                updateMessage = apkMessage(apkRelease);
            }
        } catch (Throwable t) {
            log("检查新版安装包失败：" + (t.getMessage() != null ? t.getMessage() : t));
        } finally {
            apkChecking.set(false);
        }
    }

    /** 按发布信息决定是否提示：版本更新、签名一致；跳过过的版本不再弹，低于 minVersionCode 时不能跳过。 */
    private void updateNotice(JSONObject feed) {
        prefs().edit().putString("apkLatest", feed.toString()).apply();
        long current = 0;
        try {
            current = versionCode();
        } catch (Exception ignored) {
        }
        boolean offered = apkOffered(feed);
        if (offered) apkRelease = feed;
        boolean forced = offered && current < feed.optLong("minVersionCode", 0);
        boolean skipped = prefs().getLong("skipApkVersion", -1) == feed.optLong("versionCode");
        apkForced = forced;
        apkNotice = offered && (forced || !skipped) ? feed : null;
        notify(status);
    }

    private boolean apkOffered(JSONObject feed) {
        try {
            String want = feed.optString("signer").replace(":", "").trim().toLowerCase(Locale.ROOT);
            String actual = signerDigest();
            if (!want.isEmpty()) {
                ApkIntegrity.recordRemoteSignerCheck(want, actual);
                if (!want.equals(actual)) {
                    log("新版安装包的签名与本机安装的不同（非官方签名或调试版不能直接覆盖安装），不提示覆盖更新");
                    return false;
                }
            }
            if (feed.optLong("versionCode") <= versionCode()) return false;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private String signerDigest() throws Exception {
        PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
        android.content.pm.Signature[] signers = info.signingInfo.getApkContentsSigners();
        byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray());
        StringBuilder hex = new StringBuilder();
        for (byte b : digest) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    /** 依次读各发布信息地址，返回第一个有效的；extra-env 的 DSH_NATIVE_APK_FEED 覆盖全部（测试用）。 */
    private JSONObject fetchApkFeed() throws Exception {
        String custom = extraEnv().get("DSH_NATIVE_APK_FEED");
        String[] feeds = custom != null && !custom.isEmpty() ? new String[]{custom} : APK_FEEDS;
        StringBuilder errors = new StringBuilder();
        for (String feed : feeds) {
            try {
                return readApkFeed(feed);
            } catch (Exception e) {
                errors.append("\n").append(feed).append("：").append(e.getMessage());
            }
        }
        throw new IOException("读不到安装包发布信息" + errors);
    }

    private static JSONObject readApkFeed(String feed) throws Exception {
        java.net.URL link = new java.net.URL(feed);
        for (int hop = 0; hop < 5; hop++) {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) link.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(5_000);
            c.setReadTimeout(8_000);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Cache-Control", "no-cache");
            try {
                int code = c.getResponseCode();
                String location = c.getHeaderField("Location");
                if (code >= 300 && code < 400 && location != null) {
                    link = new java.net.URL(link, location);
                    continue;
                }
                if (code != 200) throw new IOException("HTTP " + code);
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                try (InputStream in = c.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        body.write(buf, 0, n);
                        if (body.size() > 256 * 1024) throw new IOException("发布信息过大");
                    }
                }
                JSONObject info = new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
                for (String key : new String[]{"versionCode", "versionName", "url", "sha256", "size"}) {
                    if (!info.has(key)) throw new IOException("发布信息缺少 " + key);
                }
                if (info.optLong("versionCode") <= 0 || !info.optString("sha256").matches("(?i)[0-9a-f]{64}")) {
                    throw new IOException("发布信息无效");
                }
                // 相对地址按读到发布信息的最终地址解析（本地测试源用相对地址）。
                info.put("url", new java.net.URL(link, info.getString("url")).toString());
                if (!info.optString("page").isEmpty()) info.put("page", new java.net.URL(link, info.getString("page")).toString());
                info.put("feed", feed);
                return info;
            } finally {
                c.disconnect();
            }
        }
        throw new IOException("重定向次数过多");
    }

    private void sourceUpdate() throws Exception {
        updateState = "updating";
        updateMessage = "正在下载更新";
        JSONObject staged = hasAgyBinary(this) ? tool("stage", "--with-agy") : tool("stage");
        String kind = staged.optString("kind");
        if ("needs-apk".equals(kind)) {
            updateState = "needs-apk";
            updateMessage = staged.optString("reason");
            return;
        }
        if ("up-to-date".equals(kind)) {
            updateState = "up-to-date";
            updateMessage = "已是最新";
            return;
        }
        boolean sourceStaged = staged.optBoolean("sourceStaged", true);
        boolean agyStaged = staged.optBoolean("agyStaged", false);
        boolean deps = staged.optBoolean("deps");
        boolean agyDeps = staged.optBoolean("agyDeps");
        wantRunning = true;
        updateMessage = "正在停止酒馆";
        stopServer();
        setPhase("updating", "正在更新");
        // 与命令行版更新相同：换源码/插件后按需补装变化的依赖、刷新内置插件与配置。
        // 依赖有变化时 node_modules 先整份备份，任何一步失败都能原样换回。
        boolean ok = false;
        String failure = null;
        try {
            updateMessage = sourceStaged && agyStaged ? "正在切换新版源码与 dsh-agy-link"
                    : agyStaged ? "正在切换新版 dsh-agy-link" : "正在切换到新源码";
            List<String> swapArgs = new ArrayList<>();
            swapArgs.add("swap");
            if (deps) swapArgs.add("--copy-modules");
            if (agyDeps) swapArgs.add("--copy-agy-modules");
            tool(swapArgs.toArray(new String[0]));
            updateMessage = "正在备份当前配置";
            if (deps) tool("backup", "--modules");
            else tool("backup");
            updateMessage = (deps || agyDeps) ? "正在补装变化的依赖"
                    : sourceStaged ? "正在刷新配置" : "正在配置 dsh-agy-link";
            List<String> installArgs = new ArrayList<>();
            installArgs.add("install");
            if (sourceStaged) installArgs.add("--source");
            if (agyStaged) installArgs.add("--agy");
            if (agyDeps) installArgs.add("--agy-deps");
            JSONObject installed = tool(installArgs.toArray(new String[0]));
            log("安装器完成，用时 " + installed.optLong("ms") / 1000 + " 秒");
            updateMessage = "正在启动新版本";
            startServer();
            ok = waitRunning(180_000);
            if (!ok) failure = "新版本启动失败（" + lastExit + "）";
        } catch (Throwable t) {
            failure = t.getMessage() != null ? t.getMessage() : String.valueOf(t);
        }
        if (ok) {
            tool("commit");
            sourceInfo = describeSource();
            updateState = "up-to-date";
            updateMessage = "已更新到 " + sourceInfo + ((deps || agyDeps) ? "（依赖已在手机上补装）" : "");
            log(updateMessage);
            return;
        }
        // 新版本装不上或起不来：换回旧的，别让用户卡在打不开的状态。
        log("更新失败，正在回退：" + failure);
        updateMessage = "更新失败，正在回退到原来的版本";
        stopServer();
        setPhase("updating", "正在回退更新");
        tool("rollback");
        startServer();
        updateState = "error";
        updateMessage = "更新失败，已回退到原来的版本：" + failure + "（详情见日志 update.log）";
    }

    /** 流式下载并边下边算 SHA-256：安装包四百多 MB，不能整个读进内存。系统代理由 HttpURLConnection 自动使用。 */
    private void downloadApk() throws Exception {
        JSONObject release = apkRelease;
        if (release == null) throw new IOException("没有可下载的安装包，请先检查更新");
        updateState = "downloading";
        updateMessage = "正在下载安装包";
        File dir = new File(getCacheDir(), "apk");
        deleteTree(dir);
        dir.mkdirs();
        File part = new File(dir, "download.part");
        File target = new File(dir, "dsh-tavern-" + release.optLong("versionCode") + ".apk");
        long size = release.optLong("size");
        java.security.MessageDigest sha = java.security.MessageDigest.getInstance("SHA-256");
        java.net.URL link = new java.net.URL(release.getString("url"));
        for (int hop = 0; hop < 6; hop++) {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) link.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20_000);
            c.setReadTimeout(60_000);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                link = new java.net.URL(link, c.getHeaderField("Location"));
                c.disconnect();
                continue;
            }
            if (code != 200) throw new IOException("下载安装包失败：HTTP " + code);
            long done = 0, reported = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    sha.update(buf, 0, n);
                    done += n;
                    if (done - reported > (1 << 20)) {
                        reported = done;
                        progress = size > 0 ? (int) Math.min(99, done * 100 / size) : -1;
                        updateMessage = "正在下载安装包 " + done / 1048576 + " / " + size / 1048576 + " MB";
                    }
                }
            } finally {
                c.disconnect();
            }
            progress = -1;
            StringBuilder hex = new StringBuilder();
            for (byte b : sha.digest()) hex.append(String.format("%02x", b));
            if (!hex.toString().equalsIgnoreCase(release.getString("sha256"))) {
                part.delete();
                throw new IOException("安装包校验失败（SHA-256 不符），已删除，请重试");
            }
            if (!part.renameTo(target)) throw new IOException("无法保存安装包");
            apkFile = target.getPath();
            updateState = "ready";
            updateMessage = "安装包已下载并校验，点「安装」覆盖安装（存档和设置保留）";
            HapticSoundEngine.get(this).playFinished("apk-ready:" + apkFile);
            return;
        }
        throw new IOException("下载安装包失败：重定向次数过多");
    }

    // ---------------------------------------------------------------- 高级：DSH 运行环境切换

    private void cleanupRuntimeTempFiles() {
        File dir = new File(root, "runtimes");
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            String name = child.getName();
            if (name.endsWith(".next") || name.endsWith(".download.part") || name.endsWith(".tmp")) {
                try {
                    deleteTree(child);
                } catch (IOException ignored) {
                }
            }
        }
    }

    private void reconcileRuntimeAfterUpgrade(String bundledId, String prevActive) throws Exception {
        try {
            status = "正在核对已选择的 DSH 运行环境（" + prevActive + "）";
            JSONObject rec = tool("runtime-reconcile", "--bundled", bundledId, "--preferred", prevActive);
            String action = rec.optString("action");
            if ("kept".equals(action)) {
                boolean needsAlign = rec.optBoolean("needsAlign", true);
                if (needsAlign) {
                    try {
                        status = "正在为 DSH " + prevActive + " 对齐新版配置";
                        tool("install", "--source", "--keep-runtime", "--skip-root-deps", "--offline-runtime-id", prevActive, "--runtime-switch");
                        tool("runtime-commit");
                        log("覆盖安装后已保留用户选择的 DSH 运行时：" + prevActive);
                    } catch (Throwable alignErr) {
                        log("覆盖安装后对齐 DSH " + prevActive + " 失败，自动切回内置版本 " + bundledId + "：" + alignErr.getMessage());
                        requireRuntimeWritersStopped();
                        JSONObject fallback = tool("runtime-rollback");
                        if (!bundledId.equals(fallback.optString("active"))) {
                            throw new IOException("未能确认内置运行时与 Profile 已恢复。", alignErr);
                        }
                    }
                } else {
                    log("覆盖安装后已保留用户选择的 DSH 运行时：" + prevActive);
                }
            } else if ("fallback".equals(action)) {
                log("覆盖安装后运行环境回退：" + rec.optString("reason", "已切回内置版本 " + bundledId));
            } else if ("blocked".equals(action)) {
                throw new IOException(rec.optString("reason"));
            }
        } catch (Throwable t) {
            throw new IOException("覆盖安装后核对 DSH 运行环境失败：" + t.getMessage(), t);
        }
    }

    /** 只读拉取本地已安装槽位 + 远程可下载清单（不停服）；离线时降级为纯本地列表。 */
    private void loadRuntimeCatalog() {
        if (!runtimeListing.compareAndSet(false, true)) return;
        try {
            if (!new File(root, "home/.dsh-tavern").isDirectory()) {
                runtimeCatalog = null;
                runtimeCatalogError = "酒馆尚未初始化，请等待首次准备完成后重试";
                runtimeCatalogAt = System.currentTimeMillis();
                return;
            }
            JSONObject local = tool("runtime-list");
            String active = local.optString("active", "");
            String bundled = local.optString("bundled", "");
            String nodeVersion = local.optString("nodeVersion", "");
            String allowedRange = local.optString("allowedRange", "");
            activeRuntime = active;
            bundledRuntime = bundled;

            JSONArray installed = local.optJSONArray("installed");
            java.util.LinkedHashMap<String, JSONObject> merged = new java.util.LinkedHashMap<>();
            if (installed != null) {
                for (int i = 0; i < installed.length(); i++) {
                    JSONObject item = installed.optJSONObject(i);
                    if (item == null) continue;
                    String id = item.optString("id");
                    if (id.isEmpty()) continue;
                    JSONObject copy = new JSONObject(item.toString());
                    copy.put("installed", true);
                    merged.put(id, copy);
                }
            }

            String remoteWarning = "";
            try {
                JSONObject feed = fetchRuntimeFeed();
                JSONArray remoteList = feed.optJSONArray("runtimes");
                if (remoteList != null) {
                    for (int i = 0; i < remoteList.length(); i++) {
                        JSONObject r = remoteList.optJSONObject(i);
                        if (r == null) continue;
                        String id = r.optString("id", "").trim();
                        String ver = r.optString("version", id).trim();
                        if (id.isEmpty() || ver.isEmpty()) continue;
                        JSONObject existing = merged.get(id);
                        if (existing != null) {
                            if (existing.optString("notes").isEmpty() && !r.optString("notes").isEmpty()) {
                                existing.put("notes", r.optString("notes"));
                            }
                            if (!r.optString("label").isEmpty()) existing.put("label", r.optString("label"));
                            if (!r.optString("channel").isEmpty()) existing.put("channel", r.optString("channel"));
                            if (r.optLong("size") > 0) existing.put("downloadSize", r.optLong("size"));
                            continue;
                        }
                        JSONObject compat = tool("runtime-check-compat", "--version", ver);
                        JSONObject entry = new JSONObject();
                        entry.put("id", id);
                        entry.put("version", ver);
                        entry.put("label", r.optString("label", "DSH " + ver));
                        entry.put("channel", r.optString("channel", ver.contains("-") ? "preview" : "stable"));
                        entry.put("notes", r.optString("notes", ""));
                        entry.put("url", r.optString("url", ""));
                        entry.put("sha256", r.optString("sha256", ""));
                        entry.put("size", r.optLong("size", 0));
                        entry.put("unpackedSize", r.optLong("unpackedSize", 0));
                        entry.put("installed", false);
                        entry.put("active", false);
                        entry.put("bundled", false);
                        entry.put("offlineReady", false);
                        entry.put("compatible", compat.optBoolean("compatible", false));
                        entry.put("reason", compat.optString("reason", ""));
                        entry.put("minNodeVersion", compat.optString("minNodeVersion", r.optString("minNodeVersion", "")));
                        entry.put("nodeRequirementLabel", compat.optString("nodeRequirementLabel", ""));
                        merged.put(id, entry);
                    }
                }
            } catch (Throwable t) {
                remoteWarning = "当前离线或无法连接更新源，仅显示本机已下载的运行环境（可在已下载版本间离线切换）";
                log("拉取 DSH 运行环境清单失败（降级为本地列表）：" + t.getMessage());
            }

            JSONArray items = new JSONArray();
            for (JSONObject entry : merged.values()) items.put(entry);
            JSONObject out = new JSONObject();
            out.put("active", active);
            out.put("bundled", bundled);
            out.put("nodeVersion", nodeVersion);
            out.put("allowedRange", allowedRange);
            out.put("remoteWarning", remoteWarning);
            out.put("items", items);
            runtimeCatalog = out;
            runtimeCatalogError = null;
            runtimeCatalogAt = System.currentTimeMillis();
        } catch (Throwable t) {
            runtimeCatalog = null;
            runtimeCatalogError = t.getMessage() != null ? t.getMessage() : String.valueOf(t);
            runtimeCatalogAt = System.currentTimeMillis();
            log("读取 DSH 运行环境列表失败：" + runtimeCatalogError);
        } finally {
            runtimeListing.set(false);
        }
    }

    private JSONObject fetchRuntimeFeed() throws Exception {
        String custom = extraEnv().get("DSH_NATIVE_RUNTIME_FEED");
        String[] feeds = custom != null && !custom.isEmpty() ? new String[]{custom} : RUNTIME_FEEDS;
        StringBuilder errors = new StringBuilder();
        for (String feed : feeds) {
            try {
                return readRuntimeFeed(feed);
            } catch (Exception e) {
                errors.append("\n").append(feed).append("：").append(e.getMessage());
            }
        }
        throw new IOException("读不到运行环境清单" + errors);
    }

    private static JSONObject readRuntimeFeed(String feed) throws Exception {
        java.net.URL link = new java.net.URL(feed);
        for (int hop = 0; hop < 5; hop++) {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) link.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(5_000);
            c.setReadTimeout(8_000);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Cache-Control", "no-cache");
            try {
                int code = c.getResponseCode();
                String location = c.getHeaderField("Location");
                if (code >= 300 && code < 400 && location != null) {
                    link = new java.net.URL(link, location);
                    continue;
                }
                if (code != 200) throw new IOException("HTTP " + code);
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                try (InputStream in = c.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        body.write(buf, 0, n);
                        if (body.size() > 512 * 1024) throw new IOException("运行环境清单过大");
                    }
                }
                JSONObject info = new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
                JSONArray runtimes = info.optJSONArray("runtimes");
                if (runtimes == null) throw new IOException("运行环境清单缺少 runtimes 列表");
                for (int i = 0; i < runtimes.length(); i++) {
                    JSONObject item = runtimes.optJSONObject(i);
                    if (item == null) continue;
                    String rawUrl = item.optString("url", "");
                    if (!rawUrl.isEmpty()) {
                        item.put("url", new java.net.URL(link, rawUrl).toString());
                    }
                }
                info.put("feed", feed);
                return info;
            } finally {
                c.disconnect();
            }
        }
        throw new IOException("重定向次数过多");
    }

    /** 流式下载并边算 SHA-256，随后使用 Java GZIPInputStream + TarExtractor 解压到 runtimes/<id>/。 */
    private void downloadAndExtractRuntime(String id, JSONObject remote) throws Exception {
        String urlStr = remote.optString("url", "").trim();
        String expectedSha = remote.optString("sha256", "").trim();
        long expectedSize = remote.optLong("size", 0);
        long unpackedSize = remote.optLong("unpackedSize", 550L << 20);
        if (urlStr.isEmpty() || !expectedSha.matches("(?i)[0-9a-f]{64}")) {
            throw new IOException("运行环境包缺少有效的下载地址或 SHA-256 校验值");
        }
        File runtimesDir = new File(root, "runtimes");
        runtimesDir.mkdirs();
        long requiredBytes = Math.max(expectedSize, 150L << 20) + Math.max(unpackedSize, 500L << 20) + (300L << 20);
        long usable = runtimesDir.getUsableSpace();
        if (usable > 0 && usable < requiredBytes) {
            throw new IOException("手机剩余存储空间不足（需要约 " + formatBytes(requiredBytes) + "，当前可用 " + formatBytes(usable) + "）");
        }

        File part = new File(runtimesDir, id + ".download.part");
        File staging = new File(runtimesDir, id + ".next");
        File target = new File(runtimesDir, id);
        deleteTree(part);
        deleteTree(staging);

        setPhase(process != null ? phase : "preparing", "正在下载 DSH " + id + " 运行环境");
        progress = 0;
        java.security.MessageDigest sha = java.security.MessageDigest.getInstance("SHA-256");
        java.net.URL link = new java.net.URL(urlStr);
        boolean downloaded = false;
        for (int hop = 0; hop < 6; hop++) {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) link.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20_000);
            c.setReadTimeout(60_000);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                link = new java.net.URL(link, c.getHeaderField("Location"));
                c.disconnect();
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new IOException("下载运行环境失败：HTTP " + code);
            }
            long total = expectedSize > 0 ? expectedSize : c.getContentLengthLong();
            long done = 0, reported = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    sha.update(buf, 0, n);
                    done += n;
                    if (done - reported > (1 << 20)) {
                        reported = done;
                        progress = total > 0 ? (int) Math.min(99, done * 100 / total) : -1;
                        status = "正在下载 DSH " + id + "（" + done / 1048576
                                + (total > 0 ? " / " + total / 1048576 : "") + " MB）";
                    }
                }
            } finally {
                c.disconnect();
            }
            if (expectedSize > 0 && done != expectedSize) {
                part.delete();
                throw new IOException("下载大小不符（期望 " + formatBytes(expectedSize) + "，实际 " + formatBytes(done) + "）");
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : sha.digest()) hex.append(String.format("%02x", b));
            if (!hex.toString().equalsIgnoreCase(expectedSha)) {
                part.delete();
                throw new IOException("运行环境包 SHA-256 校验失败，已删除，请重试");
            }
            downloaded = true;
            break;
        }
        if (!downloaded) {
            part.delete();
            throw new IOException("下载运行环境失败：重定向次数过多");
        }

        try {
            status = "正在解压 DSH " + id + " 运行环境";
            progress = 0;
            staging.mkdirs();
            final long archiveTotal = Math.max(1L, part.length());
            TarExtractor extractor = new TarExtractor(staging, path -> false, path -> false);
            try (InputStream raw = new FilterInputStream(new FileInputStream(part)) {
                long readBytes;

                @Override
                public int read(byte[] b, int off, int len) throws IOException {
                    int n = super.read(b, off, len);
                    if (n > 0) {
                        readBytes += n;
                        progress = (int) Math.min(99, readBytes * 100 / archiveTotal);
                    }
                    return n;
                }
            }; InputStream gz = new GZIPInputStream(new BufferedInputStream(raw, 1 << 20), 1 << 16)) {
                extractor.extract(gz);
            }
            File dshPkg = new File(staging, "runtime/lib/node_modules/@deepseek-ai/dsh/package.json");
            if (!dshPkg.isFile()) {
                throw new IOException("解压后的运行环境包不完整（缺少 @deepseek-ai/dsh）");
            }
            deleteTree(target);
            if (!staging.renameTo(target)) {
                throw new IOException("无法落盘运行环境目录：" + target.getName());
            }
            log("DSH " + id + " 运行环境下载并解压完成（写入 " + extractor.written + " 个文件）");
        } catch (Throwable t) {
            try {
                deleteTree(staging);
            } catch (IOException ignored) {
            }
            throw t;
        } finally {
            part.delete();
            progress = -1;
        }
    }

    private void switchRuntime(String targetId, String remoteJson, boolean restorePre04Storage) {
        long started = System.currentTimeMillis();
        List<String> notes = new ArrayList<>();
        if (targetId == null || targetId.trim().isEmpty()) {
            finishRuntimeReport(false, "未指定要切换的 DSH 运行环境。", notes, started);
            return;
        }
        String id = targetId.trim();
        boolean resume = process != null;
        boolean prepared = false;
        String prevStatus = status;
        try {
            File slotRt = new File(root, "runtimes/" + id + "/runtime/lib/node_modules/@deepseek-ai/dsh/package.json");
            if (!slotRt.isFile()) {
                if (remoteJson == null || remoteJson.trim().isEmpty()) {
                    throw new IOException("本地未找到 DSH " + id + " 运行环境，且缺少下载信息");
                }
                JSONObject remote = new JSONObject(remoteJson);
                notes.add("开始下载 DSH " + id + " 运行环境");
                downloadAndExtractRuntime(id, remote);
                notes.add("下载并校验解压完成");
            } else {
                notes.add("命中本地已安装的 DSH " + id + " 槽位（离线可用）");
            }

            // 校验通过后再停服执行原子切换
            wantRunning = true;
            stopServer();
            requireRuntimeWritersStopped();
            recoverInterruptedRuntimeSwitch();
            setPhase("updating", "正在切换 DSH 运行环境至 " + id);
            progress = -1;

            JSONObject prep = restorePre04Storage
                    ? tool("runtime-switch-prepare", "--id", id, "--restore-pre-04-storage")
                    : tool("runtime-switch-prepare", "--id", id);
            if (prep.optBoolean("noop", false)) {
                startServer();
                if (!waitRunning(180_000)) throw new IOException("原运行环境未能启动。");
                sourceInfo = describeSource();
                finishRuntimeReport(true, "当前已在运行 DSH " + id + "。", notes, started);
                return;
            }
            prepared = true;
            String prevId = prep.optString("previous", "");
            boolean reusedSlot = prep.optBoolean("reusedProfileSlot", false);
            notes.add("已从 " + prevId + " 切换软链接至 " + id + (reusedSlot ? "（复用离线依赖快照）" : "（首次初始化槽位依赖）"));

            setPhase("updating", reusedSlot ? "正在离线校验并对齐 DSH " + id + " 配置" : "正在为 DSH " + id + " 对齐依赖与配置");
            tool("install", "--source", "--keep-runtime", "--skip-root-deps", "--offline-runtime-id", id, "--runtime-switch");
            notes.add("安装器对齐配置与补丁完成");

            setPhase("updating", "正在使用 DSH " + id + " 启动酒馆");
            startServer(true);
            boolean ok = waitRunning(180_000);
            if (!ok) {
                throw new IOException("DSH " + id + " 启动失败（" + (lastExit != null ? lastExit : "启动超时") + "）");
            }
            tool("runtime-commit");
            sourceInfo = describeSource();
            notes.add("启动成功并已提交切换");
            finishRuntimeReport(true,
                    "已切换到 DSH " + id + "，酒馆已重新启动并就绪。\n\n"
                            + (reusedSlot ? "本次使用本地快照完成离线切换。" : "原运行环境 " + prevId + " 已保留在本地，后续可随时离线切回。"),
                    notes, started);
        } catch (Throwable t) {
            progress = -1;
            String failure = t.getMessage() != null ? t.getMessage() : String.valueOf(t);
            notes.add("失败：" + failure);
            log("切换 DSH 运行环境失败：" + failure);
            if (prepared) {
                try {
                    stopServer();
                    requireRuntimeWritersStopped();
                    setPhase("updating", "切换失败，正在回退到原运行环境");
                    JSONObject back = tool("runtime-rollback");
                    String backId = back.optString("active", "");
                    notes.add("已回退到原运行环境：" + backId);
                    startServer();
                    waitRunning(180_000);
                    sourceInfo = describeSource();
                    finishRuntimeReport(false,
                            "切换到 DSH " + id + " 失败，已自动回退到原运行环境（DSH " + backId + "）：\n" + failure
                                    + "\n\n详情见日志 runtime-switch.log。",
                            notes, started);
                    return;
                } catch (Throwable rbErr) {
                    notes.add("回退异常：" + rbErr.getMessage());
                    log("回退 DSH 运行环境异常：" + android.util.Log.getStackTraceString(rbErr));
                }
            } else if (resume && process == null) {
                try {
                    wantRunning = true;
                    startServer();
                } catch (Throwable ignored) {
                }
            } else if (!resume) {
                setPhase("stopped", prevStatus != null ? prevStatus : "已停止");
            }
            finishRuntimeReport(false, "切换到 DSH " + id + " 失败：" + failure, notes, started);
        }
    }

    private void removeRuntime(String targetId) {
        long started = System.currentTimeMillis();
        List<String> notes = new ArrayList<>();
        try {
            if (targetId == null || targetId.trim().isEmpty()) throw new IOException("未指定要删除的运行环境");
            String id = targetId.trim();
            tool("runtime-remove", "--id", id);
            notes.add("已删除本地运行环境槽位：" + id);
            finishRuntimeReport(true, "已删除本地 DSH " + id + " 运行环境并释放存储空间。", notes, started);
        } catch (Throwable t) {
            String msg = t.getMessage() != null ? t.getMessage() : String.valueOf(t);
            notes.add("删除失败：" + msg);
            finishRuntimeReport(false, "删除运行环境失败：" + msg, notes, started);
        }
    }

    private void finishRuntimeReport(boolean ok, String summary, List<String> notes, long started) {
        runtimeOk = ok;
        runtimeReport = summary;
        runtimeReportAt = System.currentTimeMillis();
        try {
            File logs = new File(getFilesDir(), "logs");
            logs.mkdirs();
            StringBuilder full = new StringBuilder("DSH 运行环境操作于 ")
                    .append(new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).format(new java.util.Date(started)))
                    .append("，用时 ").append((System.currentTimeMillis() - started) / 1000).append(" 秒，")
                    .append(ok ? "成功" : "失败").append('\n');
            for (String line : notes) full.append("- ").append(line).append('\n');
            Files.write(new File(logs, "runtime-switch.log").toPath(), full.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
        }
        log("DSH 运行环境：" + (ok ? "操作成功" : "操作失败") + "（" + summary.replace('\n', ' ') + "）");
    }
}
