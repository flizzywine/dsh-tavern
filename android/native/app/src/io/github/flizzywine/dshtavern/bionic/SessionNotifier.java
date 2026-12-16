package io.github.flizzywine.dshtavern.bionic;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 酒馆会话通知管理器：
 * <ul>
 *   <li>拆分为「回复完成」「生成失败」「等待选择与确认」三个独立渠道，用户可单独静音或自定义铃声；</li>
 *   <li>跨通道替换同一会话通知时先 cancel 再 notify，保证系统按新通道触发提醒，同时杜绝重复响铃；</li>
 *   <li>锁屏一律走 {@link Notification#VISIBILITY_PRIVATE} + 脱敏 {@code publicVersion}，绝不在锁屏暴露角色卡名或剧情文本；</li>
 *   <li>提供通知状态诊断与「发送测试通知」能力。</li>
 * </ul>
 */
final class SessionNotifier {
    static final String GROUP_CHAT = "tavern_chat_alerts";
    static final String CHANNEL_DONE = "tavern_turn_done";
    static final String CHANNEL_FAILED = "tavern_turn_failed";
    static final String CHANNEL_ATTENTION = "tavern_turn_attention";
    static final String PREF_NOTIFY_ENABLED = "sessionNotifyEnabled";
    static final String PREF_LIVE_ENABLED = "liveStatusEnabled";

    private static final int TEST_NOTIFICATION_ID = 3099;
    private static final int COLOR_ACCENT = 0xffc27d5d;
    private static final int COLOR_FAILED = 0xffc64545;

    enum AlertType {
        DONE,
        FAILED,
        ATTENTION
    }

    /** 单次投递计划（纯数据结构，便于脱离 Android 单测）。 */
    static final class DeliveryPlan {
        final String channelId;
        final boolean onlyAlertOnce;
        final boolean cancelBeforePost;
        final int accentColor;
        final String category;

        DeliveryPlan(String channelId, boolean onlyAlertOnce, boolean cancelBeforePost, int accentColor, String category) {
            this.channelId = channelId;
            this.onlyAlertOnce = onlyAlertOnce;
            this.cancelBeforePost = cancelBeforePost;
            this.accentColor = accentColor;
            this.category = category;
        }
    }

    /** 通知通道诊断摘要。 */
    static final class Diagnostics {
        final boolean appNotificationsEnabled;
        final boolean doneChannelBlocked;
        final boolean failedChannelBlocked;
        final boolean attentionChannelBlocked;
        final LiveStatusController.Capability live;

        Diagnostics(
                boolean appNotificationsEnabled,
                boolean doneChannelBlocked,
                boolean failedChannelBlocked,
                boolean attentionChannelBlocked,
                LiveStatusController.Capability live
        ) {
            this.appNotificationsEnabled = appNotificationsEnabled;
            this.doneChannelBlocked = doneChannelBlocked;
            this.failedChannelBlocked = failedChannelBlocked;
            this.attentionChannelBlocked = attentionChannelBlocked;
            this.live = live;
        }

        String summaryLine() {
            if (!appNotificationsEnabled) {
                return "⚠ 系统通知权限未开启，后台生成完成或出错时将无法提醒";
            }
            StringBuilder sb = new StringBuilder();
            if (doneChannelBlocked || failedChannelBlocked || attentionChannelBlocked) {
                sb.append("⚠ 部分提醒渠道被系统关闭（");
                boolean first = true;
                if (doneChannelBlocked) { sb.append("回复完成"); first = false; }
                if (failedChannelBlocked) { if (!first) sb.append("、"); sb.append("生成失败"); first = false; }
                if (attentionChannelBlocked) { if (!first) sb.append("、"); sb.append("等待选择"); }
                sb.append("）");
            } else {
                sb.append("✓ 会话完成 / 失败 / 等待提醒渠道均已就绪（锁屏自动隐藏私密内容）");
            }
            if (live != null && live.supported) {
                sb.append('\n');
                if (live.ready) {
                    String tag = "android16+hyperos".equals(live.backend) ? "Android 16 实时更新 + HyperOS 焦点"
                            : "android16".equals(live.backend) ? "Android 16 实时更新"
                            : "HyperOS 焦点通知";
                    sb.append("✓ 灵动岛 / 实时状态已就绪（").append(tag).append("）");
                } else if (live.channelBlocked) {
                    sb.append("⚠ 实时状态渠道被静音或关闭，点「实时状态设置」恢复");
                } else {
                    sb.append("○ 当前系统支持实时状态 / 焦点通知，授权后可在状态栏胶囊查看进度");
                }
            }
            return sb.toString();
        }
    }

    static DeliveryPlan planDelivery(AlertType type, boolean reAlert, String previousChannelId) {
        String channelId;
        int color;
        String category;
        switch (type) {
            case FAILED:
                channelId = CHANNEL_FAILED;
                color = COLOR_FAILED;
                category = Notification.CATEGORY_ERROR;
                break;
            case ATTENTION:
                channelId = CHANNEL_ATTENTION;
                color = COLOR_ACCENT;
                category = Notification.CATEGORY_REMINDER;
                break;
            case DONE:
            default:
                channelId = CHANNEL_DONE;
                color = COLOR_ACCENT;
                category = Notification.CATEGORY_MESSAGE;
                break;
        }
        boolean onlyAlertOnce = !reAlert;
        boolean cancelBeforePost = reAlert && previousChannelId != null && !previousChannelId.equals(channelId);
        return new DeliveryPlan(channelId, onlyAlertOnce, cancelBeforePost, color, category);
    }

    static String publicSummary(AlertType type) {
        switch (type) {
            case FAILED: return "有一轮生成遇到问题，点按查看";
            case ATTENTION: return "等待你的选择或确认";
            case DONE:
            default: return "有一轮新回复已完成";
        }
    }

    /** 决定当前会话事件是否应被前台静音抑制（用户在当前会话看屏幕时不弹通知栏）。 */
    static boolean shouldSuppressForForeground(boolean appInForeground, boolean webVisible, String activeSessionId, String eventSessionId) {
        if (!appInForeground || !webVisible) return false;
        if (eventSessionId == null || eventSessionId.isEmpty()) return true;
        if (activeSessionId == null || activeSessionId.isEmpty()) return true;
        return activeSessionId.equals(eventSessionId);
    }

    private static volatile SessionNotifier instance;

    private final Context appContext;
    private final Map<String, String> lastChannelByTag = new ConcurrentHashMap<>();

    private SessionNotifier(Context context) {
        this.appContext = context.getApplicationContext();
    }

    static SessionNotifier get(Context context) {
        SessionNotifier local = instance;
        if (local == null) {
            synchronized (SessionNotifier.class) {
                local = instance;
                if (local == null) {
                    local = new SessionNotifier(context);
                    instance = local;
                }
            }
        }
        return local;
    }

    void ensureChannels() {
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        if (nm == null) return;
        nm.createNotificationChannelGroup(new NotificationChannelGroup(GROUP_CHAT, "对话提醒"));

        createChannelIfMissing(nm, CHANNEL_DONE, "回复完成", "后台一轮对话或正文生成完成时提醒", NotificationManager.IMPORTANCE_DEFAULT);
        createChannelIfMissing(nm, CHANNEL_FAILED, "生成失败", "模型报错、超时或服务异常导致本轮失败时提醒", NotificationManager.IMPORTANCE_HIGH);
        createChannelIfMissing(nm, CHANNEL_ATTENTION, "等待选择与确认", "需要你回答提问或确认操作时提醒", NotificationManager.IMPORTANCE_HIGH);
    }

    private void createChannelIfMissing(NotificationManager nm, String id, String name, String desc, int importance) {
        if (nm.getNotificationChannel(id) != null) return;
        NotificationChannel ch = new NotificationChannel(id, name, importance);
        ch.setDescription(desc);
        ch.setGroup(GROUP_CHAT);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    boolean isEnabled() {
        SharedPreferences p = appContext.getSharedPreferences(TavernService.PREFS, Context.MODE_PRIVATE);
        return p.getBoolean(PREF_NOTIFY_ENABLED, true);
    }

    void postSessionAlert(AlertType type, String sessionId, String title, String body, boolean reAlert) {
        if (!isEnabled()) return;
        ensureChannels();
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        if (nm == null || !nm.areNotificationsEnabled()) return;

        String sid = sessionId == null ? "" : sessionId.trim();
        String tag = "tavern_session|" + (sid.isEmpty() ? "default" : sid);
        int id = Math.abs(tag.hashCode()) % 100000 + 4000;
        String prevChannel = lastChannelByTag.get(tag);
        DeliveryPlan plan = planDelivery(type, reAlert, prevChannel);

        if (plan.cancelBeforePost) {
            try {
                nm.cancel(tag, id);
            } catch (Exception ignored) {
            }
        }

        Intent openIntent = new Intent(appContext, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!sid.isEmpty()) {
            openIntent.putExtra(MainActivity.EXTRA_SESSION_ID, sid);
        }
        PendingIntent openPi = PendingIntent.getActivity(
                appContext,
                id,
                openIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        int iconRes = resolveSmallIcon();
        String safeTitle = (title == null || title.trim().isEmpty()) ? "DSH Tavern" : title.trim();
        String safeBody = (body == null || body.trim().isEmpty()) ? publicSummary(type) : body.trim();
        if (safeBody.length() > 140) safeBody = safeBody.substring(0, 140) + "…";

        Notification publicVersion = new Notification.Builder(appContext, plan.channelId)
                .setSmallIcon(iconRes)
                .setContentTitle("DSH Tavern")
                .setContentText(publicSummary(type))
                .build();

        Notification notification = new Notification.Builder(appContext, plan.channelId)
                .setSmallIcon(iconRes)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                .setContentIntent(openPi)
                .setAutoCancel(true)
                .setOnlyAlertOnce(plan.onlyAlertOnce)
                .setColor(plan.accentColor)
                .setCategory(plan.category)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion)
                .build();

        try {
            nm.notify(tag, id, notification);
            lastChannelByTag.put(tag, plan.channelId);
        } catch (Exception ignored) {
        }
    }

    void clearSessionAlert(String sessionId) {
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        if (nm == null) return;
        String sid = sessionId == null ? "" : sessionId.trim();
        String tag = "tavern_session|" + (sid.isEmpty() ? "default" : sid);
        int id = Math.abs(tag.hashCode()) % 100000 + 4000;
        lastChannelByTag.remove(tag);
        try {
            nm.cancel(tag, id);
        } catch (Exception ignored) {
        }
    }

    /** 发送测试通知，直观验证当前系统通知通道是否畅通。 */
    boolean sendTestNotification() {
        ensureChannels();
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        if (nm == null || !nm.areNotificationsEnabled()) return false;
        NotificationChannel ch = nm.getNotificationChannel(CHANNEL_DONE);
        if (ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;

        Intent openIntent = new Intent(appContext, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
                appContext,
                TEST_NOTIFICATION_ID,
                openIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
        int iconRes = resolveSmallIcon();
        Notification publicVersion = new Notification.Builder(appContext, CHANNEL_DONE)
                .setSmallIcon(iconRes)
                .setContentTitle("DSH Tavern")
                .setContentText("测试通知已送达")
                .build();
        Notification n = new Notification.Builder(appContext, CHANNEL_DONE)
                .setSmallIcon(iconRes)
                .setContentTitle("DSH Tavern · 通知测试")
                .setContentText("通知链路正常：后台生成完成或失败时会第一时间提醒你。")
                .setContentIntent(openPi)
                .setAutoCancel(true)
                .setColor(COLOR_ACCENT)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion)
                .build();
        try {
            nm.notify("tavern_test", TEST_NOTIFICATION_ID, n);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    /** 需在后台线程调用（包含 HyperOS 焦点权限检测）。 */
    Diagnostics diagnose(boolean freshLive) {
        ensureChannels();
        NotificationManager nm = appContext.getSystemService(NotificationManager.class);
        boolean appEnabled = nm != null && nm.areNotificationsEnabled();
        boolean doneBlocked = isBlocked(nm, CHANNEL_DONE);
        boolean failedBlocked = isBlocked(nm, CHANNEL_FAILED);
        boolean attentionBlocked = isBlocked(nm, CHANNEL_ATTENTION);
        LiveStatusController.Capability liveCap = LiveStatusController.get(appContext).probeCapability(freshLive);
        return new Diagnostics(appEnabled, doneBlocked, failedBlocked, attentionBlocked, liveCap);
    }

    static Intent notificationSettingsIntent(Context context, String channelId) {
        if (channelId != null && !channelId.isEmpty()) {
            return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                    .putExtra(Settings.EXTRA_CHANNEL_ID, channelId);
        }
        return new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
    }

    private static boolean isBlocked(NotificationManager nm, String channelId) {
        if (nm == null || !nm.areNotificationsEnabled()) return true;
        NotificationChannel ch = nm.getNotificationChannel(channelId);
        return ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    private int resolveSmallIcon() {
        int id = appContext.getResources().getIdentifier("ic_stat_tavern", "drawable", appContext.getPackageName());
        return id != 0 ? id : android.R.drawable.ic_dialog_info;
    }
}
