package io.github.flizzywine.dshtavern.bionic;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.provider.Settings;

import org.json.JSONObject;
import org.json.JSONArray;

import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;

/**
 * 实时活动控制器：统一驱动 Android 16 实时更新（Live Updates）与小米 HyperOS 焦点通知。
 *
 * <ul>
 *   <li>只在系统真正支持实时活动（Android 16 已授权实时更新，或 HyperOS 系统放行焦点通知）时发卡片，避免在不支持的机型上多挂一条冗余常驻通知；</li>
 *   <li>在独立后台线程执行 600ms 防抖限流与 HyperOS SystemUI 权限检测（60s 缓存），绝不阻塞主线程；</li>
 *   <li>运行中转为空态时提供 2.2s 缓冲，避免“写作中 → 已完成”之间胶囊闪退重弹；</li>
 *   <li>锁屏状态下自动隐藏会话标题与正文，解锁后监听 {@link Intent#ACTION_USER_PRESENT} 原地刷新展开。</li>
 * </ul>
 */
final class LiveStatusController {
    static final String CHANNEL_LIVE = "tavern_live";
    static final int NOTIFICATION_ID = 3085;
    static final String EXTRA_REQUEST_PROMOTED_ONGOING = "android.requestPromotedOngoing";
    static final String ACTION_PROMOTION_SETTINGS = "android.settings.APP_NOTIFICATION_PROMOTION_SETTINGS";

    static final String MIUI_EXTRA_PARAM = "miui.focus.param";
    static final String MIUI_EXTRA_PICS = "miui.focus.pics";
    static final String MIUI_PIC_ICON = "miui.focus.pic_icon";
    static final String MIUI_BUSINESS = "dsh_tavern_live";
    static final int MIUI_PARAM_MAX_BYTES = 3072;
    static final int CHIP_MAX_CHARS = 6;

    static final long MIN_POST_GAP_MS = 600L;
    static final long IDLE_HOLD_MS = 2_200L;
    static final long RESULT_AUTO_CLEAR_MS = 6_000L;
    private static final long FOCUS_CACHE_MS = 60_000L;

    enum StateKind {
        RUNNING,
        ATTENTION,
        DONE,
        FAILED
    }

    static final class Snapshot {
        final StateKind kind;
        final String sessionId;
        final String chip;
        final String title;
        final String detail;
        final JSONArray sessions;

        Snapshot(StateKind kind, String sessionId, String chip, String title, String detail,
                 JSONArray sessions) {
            this.kind = kind;
            this.sessionId = sessionId;
            this.chip = chip;
            this.title = title;
            this.detail = detail;
            this.sessions = sessions;
        }

        String visibleDetail(long now) {
            if (sessions == null || sessions.length() == 0) return detail;
            StringBuilder line = new StringBuilder(detail);
            for (int i = 0; i < Math.min(3, sessions.length()); i++) {
                JSONObject row = sessions.optJSONObject(i);
                if (row == null) continue;
                if (line.length() > 0) line.append(" · ");
                String name = row.optString("title", "");
                if (sessions.length() > 1) {
                    if (name.isEmpty()) name = "会话" + (i + 1);
                    if (name.codePointCount(0, name.length()) > 10)
                        name = name.substring(0, name.offsetByCodePoints(0, 10)) + "…";
                    line.append(name).append(" ");
                }
                if (row.optBoolean("waiting")) {
                    if (sessions.length() > 1) line.append("等你选 ");
                } else {
                    line.append(progressText(row, now)).append(" ");
                }
                long seconds = Math.max(0, now - row.optLong("startedAt", now)) / 1000;
                line.append(seconds / 60).append(":");
                if (seconds % 60 < 10) line.append("0");
                line.append(seconds % 60);
            }
            if (sessions.length() > 3) line.append(" 等").append(sessions.length()).append("个会话");
            return line.toString();
        }
    }

    static String phaseLabel(String phase) {
        switch (phase) {
            case "think": return "思考中";
            case "lorebook": return "查阅世界书";
            case "tool": return "调用工具";
            case "compact": return "整理上下文";
            case "retry": return "重试中";
            case "image": return "绘图中";
            default: return "写作中";
        }
    }

    static String progressText(JSONObject row, long now) {
        String phase = row.optString("phase", "write");
        StringBuilder text = new StringBuilder(phaseLabel(phase));
        int characters = row.optInt("characters");
        if ("write".equals(phase) && characters > 0) text.append(" ").append(characters).append("字");
        if ("retry".equals(phase)) {
            int retry = row.optInt("retry");
            if (retry > 0) text.append(" 第").append(retry).append("次");
            long seconds = (row.optLong("retryAt") - now + 999) / 1000;
            if (seconds > 0) text.append(" 等待").append(seconds).append("秒");
        }
        int images = row.optInt("images");
        if (images > 0) {
            if (!"image".equals(phase)) text.append(" · 绘图中");
            int ready = row.optInt("pictures");
            text.append(" 已出").append(ready).append("/").append(ready + images).append("张");
        }
        return text.toString();
    }

    static String runningChip(int count) {
        if (count <= 1) return "写作中";
        return countLabel(count) + "生成中";
    }

    private static String countLabel(int count) {
        return count > 99 ? "99+" : count + "个";
    }

    static String resultSummary(int done, int pictures, int failed, int aborted) {
        java.util.StringJoiner summary = new java.util.StringJoiner(" · ");
        if (done > pictures) summary.add((done - pictures) + " 条回复");
        if (pictures > 0) summary.add(pictures + " 张插图");
        if (failed > 0) summary.add(failed + " 个失败");
        if (aborted > 0) summary.add(aborted + " 个停止");
        return summary.toString();
    }

    static Snapshot fromEvent(JSONObject event, int active) {
        String kind = event.optString("kind", "");
        String sid = event.optString("sessionId", "");
        String title = event.optString("title", "");
        int done = event.optInt("done");
        int failed = event.optInt("failed");
        int aborted = event.optInt("aborted");
        if (active > 0) {
            // The bridge orders waiting sessions first. Older runtimes send only the event.
            JSONArray sessions = event.optJSONArray("activeSessions");
            JSONObject first = sessions == null ? null : sessions.optJSONObject(0);
            if (first == null && kind.startsWith("turn_") && !kind.equals("turn_start")) {
                sid = "";
                title = "";
            }
            boolean waiting = first == null ? kind.equals("attention") : first.optBoolean("waiting");
            if (first != null) {
                sid = first.optString("sessionId", "");
                title = first.optString("title", "");
            }
            String detail = waiting ? (first == null ? event : first).optString("detail", "") : "";
            if (waiting && detail.isEmpty()) detail = "等待你的选择或确认";
            if (!waiting && first == null) detail = active == 1 ? "正在生成回复" : runningChip(active);
            if (failed > 0) detail = failed + " 个失败" + (detail.isEmpty() ? "" : " · " + detail);
            String chip = active == 1 && first != null
                    ? phaseLabel(first.optString("phase", "write")) : runningChip(active);
            if (waiting) chip = active == 1 ? "等你选" : "等你选·" + Math.min(active, 99);
            else if (failed > 0) chip = "有错·" + countLabel(active);
            return new Snapshot(waiting ? StateKind.ATTENTION : StateKind.RUNNING,
                    sid, chip, title, detail, sessions);
        }
        if (done + failed + aborted > 1) {
            sid = event.optString("lastFailureId", sid);
            String summary = resultSummary(done, event.optInt("picturesDone"), failed, aborted);
            return new Snapshot(failed > 0 ? StateKind.FAILED : StateKind.DONE, sid,
                    failed > 0 ? "有失败" : aborted > 0 ? "已结束" : "全部完成",
                    "DSH Tavern", summary, null);
        }
        if ("image_failed".equals(kind))
            return new Snapshot(StateKind.FAILED, sid, "绘图失败", title, "打开会话查看插图", null);
        if ("image_done".equals(kind))
            return new Snapshot(StateKind.DONE, sid, "绘图完成", title, "插图已生成", null);
        if ("turn_failed".equals(kind)) {
            String error = event.optString("error", "");
            return new Snapshot(StateKind.FAILED, sid, "出错了", title,
                    error.isEmpty() ? "本轮生成失败" : error, null);
        }
        if ("turn_done".equals(kind)) {
            int characters = event.optInt("characters");
            String detail = characters > 0 ? "本轮回复已完成 · " + characters + "字" : "本轮回复已完成";
            return new Snapshot(StateKind.DONE, sid, "已完成", title, detail, null);
        }
        return null;
    }

    static final class Capability {
        final boolean supported;
        final boolean ready;
        final boolean android16Promotable;
        final boolean hyperOsSupported;
        final boolean hyperOsAllowed;
        final boolean channelBlocked;
        final String backend;

        Capability(
                boolean supported,
                boolean ready,
                boolean android16Promotable,
                boolean hyperOsSupported,
                boolean hyperOsAllowed,
                boolean channelBlocked,
                String backend
        ) {
            this.supported = supported;
            this.ready = ready;
            this.android16Promotable = android16Promotable;
            this.hyperOsSupported = hyperOsSupported;
            this.hyperOsAllowed = hyperOsAllowed;
            this.channelBlocked = channelBlocked;
            this.backend = backend;
        }
    }

    static Capability evaluateCapability(
            boolean canPromote,
            boolean hasPromotionSettingsPage,
            int focusProtocol,
            boolean focusAllowed,
            boolean channelBlocked
    ) {
        boolean hyperSupported = focusProtocol >= 1;
        boolean supported = canPromote || hasPromotionSettingsPage || hyperSupported;
        boolean ready = (canPromote || focusAllowed) && !channelBlocked;
        String backend;
        if (canPromote && focusAllowed) backend = "android16+hyperos";
        else if (canPromote) backend = "android16";
        else if (focusAllowed) backend = "hyperos";
        else backend = "none";
        return new Capability(supported, ready, canPromote, hyperSupported, focusAllowed, channelBlocked, backend);
    }

    static String trimChip(String raw, StateKind kind) {
        String candidate = raw == null ? "" : raw.trim();
        if (candidate.isEmpty()) candidate = defaultChip(kind);
        if (candidate.length() <= CHIP_MAX_CHARS) return candidate;
        return candidate.substring(0, CHIP_MAX_CHARS);
    }

    static String defaultChip(StateKind kind) {
        switch (kind) {
            case ATTENTION: return "等你选";
            case DONE: return "已完成";
            case FAILED: return "出错了";
            case RUNNING:
            default: return "写作中";
        }
    }

    static String publicLine(Snapshot snapshot) {
        if (snapshot.sessions != null && snapshot.sessions.length() > 1)
            return snapshot.sessions.length() + " 个会话进行中";
        if (snapshot.kind == StateKind.ATTENTION) return "等待你的选择或确认";
        return snapshot.chip;
    }

    /** 构造小米 HyperOS 焦点通知参数 JSON；锁屏时强制脱敏，且保证 UTF-8 字节数不超过 3072。 */
    static String buildHyperOsParamJson(Snapshot s, boolean locked, int protocolVersion) {
        String word = trimChip(s.chip, s.kind);
        String title = locked || s.title.isEmpty() ? "DSH Tavern" : s.title;
        String content = locked ? publicLine(s) : s.visibleDetail(System.currentTimeMillis());
        int proto = Math.max(1, Math.min(3, protocolVersion));
        while (true) {
            try {
                JSONObject pic = new JSONObject().put("type", 1).put("pic", MIUI_PIC_ICON);
                JSONObject left = new JSONObject()
                        .put("type", 1)
                        .put("picInfo", pic)
                        .put("textInfo", new JSONObject().put("title", word));
                JSONObject bigArea = new JSONObject().put("imageTextInfoLeft", left);
                JSONObject island = new JSONObject()
                        .put("islandProperty", 1)
                        .put("bigIslandArea", bigArea)
                        .put("smallIslandArea", new JSONObject().put("picInfo", pic));
                JSONObject baseInfo = new JSONObject()
                        .put("type", 2)
                        .put("title", title)
                        .put("content", content);
                JSONObject v2 = new JSONObject()
                        .put("protocol", proto)
                        .put("business", MIUI_BUSINESS)
                        .put("updatable", true)
                        .put("enableFloat", false)
                        .put("ticker", locked ? content : (word + " · " + title))
                        .put("aodTitle", word)
                        .put("param_island", island)
                        .put("baseInfo", baseInfo);
                String encoded = new JSONObject().put("param_v2", v2).toString();
                if (encoded.getBytes(StandardCharsets.UTF_8).length <= MIUI_PARAM_MAX_BYTES
                        || (title.length() <= 8 && content.isEmpty())) {
                    return encoded;
                }
            } catch (Exception e) {
                return "{}";
            }
            if (!content.isEmpty()) content = content.substring(0, content.length() / 2);
            else title = title.substring(0, title.length() / 2);
        }
    }

    /** 决定空状态到来时是立刻撤销，还是为运行中胶囊做短暂防闪烁保留。 */
    static boolean shouldHoldOnIdle(StateKind currentShown, boolean explicitClear, boolean holdExpired) {
        if (explicitClear || holdExpired) return false;
        return currentShown == StateKind.RUNNING;
    }

    private static volatile LiveStatusController instance;

    private final Context appContext;
    private final Handler worker;
    private Snapshot desired;
    private Snapshot shown;
    private long lastPostedAtMs;
    private boolean userEnabled = true;
    private boolean unlockRegistered;
    private long focusCheckedAtMs = -1L;
    private boolean focusAllowedCache;

    private final Runnable flushTask = () -> applyOnWorker(false, false);
    private final Runnable holdExpireTask = () -> applyOnWorker(false, true);
    private final Runnable autoClearTask = () -> {
        desired = null;
        applyOnWorker(true, true);
    };

    private final BroadcastReceiver unlockReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_USER_PRESENT.equals(intent.getAction())) {
                worker.post(() -> applyOnWorker(false, false));
            }
        }
    };

    private LiveStatusController(Context context) {
        this.appContext = context.getApplicationContext();
        HandlerThread thread = new HandlerThread("dsh-tavern-live");
        thread.start();
        this.worker = new Handler(thread.getLooper());
    }

    static LiveStatusController get(Context context) {
        LiveStatusController local = instance;
        if (local == null) {
            synchronized (LiveStatusController.class) {
                local = instance;
                if (local == null) {
                    local = new LiveStatusController(context);
                    instance = local;
                }
            }
        }
        return local;
    }

    void ensureChannel() {
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL_LIVE);
        if (existing != null) return;
        // Android 16 要求实时更新渠道重要性至少为 DEFAULT（静音无震动，避免打扰）
        NotificationChannel ch = new NotificationChannel(CHANNEL_LIVE, "实时状态与灵动岛", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("在系统状态栏胶囊、锁屏或灵动岛中展示酒馆当前的生成进度");
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    void setEnabled(boolean enabled) {
        worker.post(() -> {
            userEnabled = enabled;
            if (!enabled) {
                desired = null;
                applyOnWorker(true, true);
            }
        });
    }

    void update(Snapshot snapshot, boolean immediate) {
        worker.post(() -> {
            desired = snapshot;
            worker.removeCallbacks(autoClearTask);
            if (snapshot != null && (snapshot.kind == StateKind.DONE || snapshot.kind == StateKind.FAILED)) {
                worker.postDelayed(autoClearTask, RESULT_AUTO_CLEAR_MS);
            }
            worker.removeCallbacks(flushTask);
            long now = SystemClock.elapsedRealtime();
            long wait = immediate ? 0L : Math.max(0L, lastPostedAtMs + MIN_POST_GAP_MS - now);
            if (wait == 0L) applyOnWorker(false, false);
            else worker.postDelayed(flushTask, wait);
        });
    }

    void clearNow() {
        worker.post(() -> {
            desired = null;
            worker.removeCallbacks(flushTask);
            worker.removeCallbacks(holdExpireTask);
            worker.removeCallbacks(autoClearTask);
            applyOnWorker(true, true);
        });
    }

    /** 诊断实时活动能力（需在后台线程调用）。 */
    Capability probeCapability(boolean fresh) {
        ensureChannel();
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        boolean canPromote = canPostPromoted(nm);
        boolean hasPromoPage = hasPromotionSettingsActivity(appContext);
        int protocol = readHyperOsProtocol(appContext);
        boolean focusAllowed = protocol >= 1 && isHyperOsFocusAllowed(fresh);
        boolean channelBlocked = isChannelBlocked(nm);
        return evaluateCapability(canPromote, hasPromoPage, protocol, focusAllowed, channelBlocked);
    }

    static Intent promotionSettingsIntent(Context context) {
        Intent promo = new Intent(ACTION_PROMOTION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
        if (promo.resolveActivity(context.getPackageManager()) != null) return promo;
        return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL_LIVE);
    }

    private void applyOnWorker(boolean explicitClear, boolean fromHoldTimeout) {
        worker.removeCallbacks(flushTask);
        ensureChannel();
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        if (nm == null) return;
        Capability cap = probeCapability(false);
        if (!userEnabled || !cap.ready) {
            cancelInternal(nm);
            return;
        }
        Snapshot target = desired;
        if (target == null) {
            StateKind currentKind = shown != null ? shown.kind : null;
            if (shouldHoldOnIdle(currentKind, explicitClear, fromHoldTimeout)) {
                worker.removeCallbacks(holdExpireTask);
                worker.postDelayed(holdExpireTask, IDLE_HOLD_MS);
                return;
            }
            cancelInternal(nm);
            return;
        }
        worker.removeCallbacks(holdExpireTask);
        boolean locked = isLocked();
        Notification notification = buildLiveNotification(target, cap, locked);
        try {
            nm.notify(NOTIFICATION_ID, notification);
            shown = target;
            lastPostedAtMs = SystemClock.elapsedRealtime();
            ensureUnlockReceiver(locked);
            if (!locked && target.sessions != null) worker.postDelayed(flushTask, 15_000L);
        } catch (Exception ignored) {
        }
    }

    private void cancelInternal(NotificationManager nm) {
        worker.removeCallbacks(holdExpireTask);
        worker.removeCallbacks(autoClearTask);
        shown = null;
        unregisterUnlockReceiver();
        try {
            nm.cancel(NOTIFICATION_ID);
        } catch (Exception ignored) {
        }
    }

    private Notification buildLiveNotification(Snapshot s, Capability cap, boolean locked) {
        Intent openIntent = new Intent(appContext, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!s.sessionId.isEmpty()) {
            openIntent.putExtra(MainActivity.EXTRA_SESSION_ID, s.sessionId);
        }
        PendingIntent openPi = PendingIntent.getActivity(
                appContext,
                NOTIFICATION_ID,
                openIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
        int iconRes = resolveSmallIcon();
        String chip = trimChip(s.chip, s.kind);
        String pubText = publicLine(s);
        String visibleTitle = locked || s.title.isEmpty() ? "DSH Tavern" : s.title;
        String visibleDetail = locked ? pubText : s.visibleDetail(System.currentTimeMillis());

        Notification publicVersion = new Notification.Builder(appContext, CHANNEL_LIVE)
                .setSmallIcon(iconRes)
                .setContentTitle("DSH Tavern")
                .setContentText(pubText)
                .setOngoing(s.kind == StateKind.RUNNING || s.kind == StateKind.ATTENTION)
                .build();

        Notification.Builder b = new Notification.Builder(appContext, CHANNEL_LIVE)
                .setSmallIcon(iconRes)
                .setContentTitle(visibleTitle)
                .setContentText(visibleDetail)
                .setContentIntent(openPi)
                .setOnlyAlertOnce(true)
                .setOngoing(s.kind == StateKind.RUNNING || s.kind == StateKind.ATTENTION)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion)
                .setColor(s.kind == StateKind.FAILED ? 0xffc64545 : 0xffc27d5d);

        if (!locked && s.sessions != null && s.sessions.length() > 1)
            b.setStyle(new Notification.BigTextStyle().bigText(visibleDetail));
        if (s.kind == StateKind.RUNNING) {
            b.setProgress(0, 0, true);
        }

        Bundle extras = new Bundle();
        if (cap.android16Promotable) {
            extras.putBoolean(EXTRA_REQUEST_PROMOTED_ONGOING, true);
            invokeShortCriticalText(b, chip);
        }
        if (cap.hyperOsAllowed) {
            int proto = Math.max(1, readHyperOsProtocol(appContext));
            extras.putString(MIUI_EXTRA_PARAM, buildHyperOsParamJson(s, locked, proto));
            Bundle pics = new Bundle();
            pics.putParcelable(MIUI_PIC_ICON, Icon.createWithResource(appContext, iconRes));
            extras.putBundle(MIUI_EXTRA_PICS, pics);
        }
        if (!extras.isEmpty()) {
            b.addExtras(extras);
        }
        return b.build();
    }

    private void invokeShortCriticalText(Notification.Builder builder, String chip) {
        if (Build.VERSION.SDK_INT < 36) return;
        try {
            Method m = Notification.Builder.class.getMethod("setShortCriticalText", String.class);
            m.invoke(builder, chip);
        } catch (Exception ignored) {
        }
    }

    private static boolean canPostPromoted(NotificationManager nm) {
        if (nm == null || Build.VERSION.SDK_INT < 36) return false;
        try {
            Method m = NotificationManager.class.getMethod("canPostPromotedNotifications");
            Object res = m.invoke(nm);
            return Boolean.TRUE.equals(res);
        } catch (Exception ignored) {
            return false;
        }
    }

    private static boolean hasPromotionSettingsActivity(Context context) {
        if (Build.VERSION.SDK_INT < 36) return false;
        try {
            Intent intent = new Intent(ACTION_PROMOTION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            return intent.resolveActivity(context.getPackageManager()) != null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static boolean isChannelBlocked(NotificationManager nm) {
        if (nm == null) return true;
        if (!nm.areNotificationsEnabled()) return true;
        NotificationChannel ch = nm.getNotificationChannel(CHANNEL_LIVE);
        return ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    private static int readHyperOsProtocol(Context context) {
        try {
            return Settings.Global.getInt(context.getContentResolver(), "notification_focus_protocol", 0);
        } catch (Exception ignored) {
            return 0;
        }
    }

    private boolean isHyperOsFocusAllowed(boolean fresh) {
        long now = SystemClock.elapsedRealtime();
        if (!fresh && focusCheckedAtMs >= 0L && (now - focusCheckedAtMs) < FOCUS_CACHE_MS) {
            return focusAllowedCache;
        }
        boolean allowed = false;
        try {
            Bundle args = new Bundle();
            args.putString("package", appContext.getPackageName());
            Bundle result = appContext.getContentResolver().call(
                    Uri.parse("content://miui.statusbar.notification.public"),
                    "canShowFocus",
                    null,
                    args
            );
            allowed = result != null && result.getBoolean("canShowFocus", false);
        } catch (Exception ignored) {
        }
        focusAllowedCache = allowed;
        focusCheckedAtMs = now;
        return allowed;
    }

    private boolean isLocked() {
        try {
            KeyguardManager km = appContext.getSystemService(KeyguardManager.class);
            return km != null && km.isKeyguardLocked();
        } catch (Exception ignored) {
            return false;
        }
    }

    private void ensureUnlockReceiver(boolean locked) {
        if (!locked) {
            unregisterUnlockReceiver();
            return;
        }
        if (unlockRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(Intent.ACTION_USER_PRESENT);
            if (Build.VERSION.SDK_INT >= 33) {
                appContext.registerReceiver(unlockReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                appContext.registerReceiver(unlockReceiver, filter);
            }
            unlockRegistered = true;
        } catch (Exception ignored) {
        }
    }

    private void unregisterUnlockReceiver() {
        if (!unlockRegistered) return;
        unlockRegistered = false;
        try {
            appContext.unregisterReceiver(unlockReceiver);
        } catch (Exception ignored) {
        }
    }

    private int resolveSmallIcon() {
        int id = appContext.getResources().getIdentifier("ic_stat_tavern", "drawable", appContext.getPackageName());
        return id != 0 ? id : android.R.drawable.ic_dialog_info;
    }
}
