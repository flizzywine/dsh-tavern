package io.github.flizzywine.dshtavern.bionic;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 设备性能画像与系统温控状态机（Android 10+）。
 *
 * <ul>
 *   <li>设备画像：根据物理内存、低内存标记、处理器核数与 Media Performance Class 推导默认资源档位（如 libuv 线程池上限）。</li>
 *   <li>温控迟滞：达到 {@link PowerManager#THERMAL_STATUS_MODERATE} 立刻切入轻量模式；降温回落后再稳定持续 {@value #COOL_DOWN_MS} ms 才恢复，避免临界温度来回抖动。</li>
 * </ul>
 */
final class ThermalMonitor {
    static final int THERMAL_MODERATE = PowerManager.THERMAL_STATUS_MODERATE;
    static final long COOL_DOWN_MS = 30_000L;
    /** 启动 Node 时仅在持续处于温热以上达到该时长才收紧 libuv 线程池，避免切运行时解压瞬时发热锁死整个进程周期。 */
    static final long SUSTAINED_THROTTLE_MS = 60_000L;
    private static final long LOW_RAM_BYTES = 5L * 1024L * 1024L * 1024L;

    enum DeviceTier {
        LOW,
        STANDARD,
        HIGH
    }

    static final class DeviceSpec {
        final boolean lowRam;
        final long totalMemoryBytes;
        final int cpuCores;
        final int mediaPerformanceClass;
        final DeviceTier tier;

        DeviceSpec(boolean lowRam, long totalMemoryBytes, int cpuCores, int mediaPerformanceClass) {
            this.lowRam = lowRam;
            this.totalMemoryBytes = totalMemoryBytes;
            this.cpuCores = cpuCores;
            this.mediaPerformanceClass = mediaPerformanceClass;
            this.tier = classifyDevice(lowRam, totalMemoryBytes, cpuCores, mediaPerformanceClass);
        }
    }

    /** 纯状态机，可脱离 Android 环境独立单测（全部时间均采用单调递增毫秒）。 */
    static final class HysteresisState {
        private final long coolDownMs;
        private int lastStatus = PowerManager.THERMAL_STATUS_NONE;
        private boolean throttled = false;
        private long coolStartedAtMs = -1L;
        private long throttledSinceMs = -1L;

        HysteresisState() {
            this(COOL_DOWN_MS);
        }

        HysteresisState(long coolDownMs) {
            this.coolDownMs = Math.max(0L, coolDownMs);
        }

        synchronized boolean onStatus(int status, long uptimeMs) {
            if (status < 0 || status > 6) return false;
            boolean before = throttled;
            lastStatus = status;
            if (status >= THERMAL_MODERATE) {
                if (!throttled) throttledSinceMs = uptimeMs;
                throttled = true;
                coolStartedAtMs = -1L;
            } else if (throttled && coolStartedAtMs < 0L) {
                coolStartedAtMs = uptimeMs;
            }
            tick(uptimeMs);
            return throttled != before;
        }

        synchronized boolean tick(long uptimeMs) {
            if (!throttled || coolStartedAtMs < 0L) return false;
            if (lastStatus >= THERMAL_MODERATE) {
                coolStartedAtMs = -1L;
                return false;
            }
            if (uptimeMs >= coolStartedAtMs && (uptimeMs - coolStartedAtMs) >= coolDownMs) {
                throttled = false;
                coolStartedAtMs = -1L;
                throttledSinceMs = -1L;
                return true;
            }
            return false;
        }

        synchronized long remainingCoolDownMs(long uptimeMs) {
            if (!throttled || coolStartedAtMs < 0L || lastStatus >= THERMAL_MODERATE) return -1L;
            long elapsed = Math.max(0L, uptimeMs - coolStartedAtMs);
            return Math.max(0L, coolDownMs - elapsed);
        }

        /** 仅当当前仍处于温热以上且已持续至少 minDurationMs 时返回 true；瞬时发热或已回落进冷却期时返回 false。 */
        synchronized boolean isSustainedThrottled(long uptimeMs, long minDurationMs) {
            if (!throttled || lastStatus < THERMAL_MODERATE || throttledSinceMs < 0L) return false;
            long threshold = Math.max(0L, minDurationMs);
            if (uptimeMs < throttledSinceMs) return false;
            return (uptimeMs - throttledSinceMs) >= threshold;
        }

        synchronized boolean isThrottled() {
            return throttled;
        }

        synchronized int getLastStatus() {
            return lastStatus;
        }
    }

    interface Listener {
        void onThermalChanged(boolean throttled, int status);
    }

    private static volatile ThermalMonitor instance;
    private static volatile DeviceSpec cachedSpec;

    private final Context appContext;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final HysteresisState state = new HysteresisState();
    private final CopyOnWriteArrayList<Listener> listeners = new CopyOnWriteArrayList<>();
    private PowerManager powerManager;
    private PowerManager.OnThermalStatusChangedListener systemListener;
    private boolean started;
    private final Runnable coolDownCheck = () -> {
        if (state.tick(SystemClock.uptimeMillis())) {
            notifyListeners();
        }
    };

    private ThermalMonitor(Context context) {
        this.appContext = context.getApplicationContext();
    }

    static ThermalMonitor get(Context context) {
        ThermalMonitor local = instance;
        if (local == null) {
            synchronized (ThermalMonitor.class) {
                local = instance;
                if (local == null) {
                    local = new ThermalMonitor(context);
                    instance = local;
                }
            }
        }
        return local;
    }

    static DeviceTier classifyDevice(boolean lowRam, long totalMemoryBytes, int cpuCores, int mediaPerformanceClass) {
        if (lowRam) return DeviceTier.LOW;
        if (totalMemoryBytes > 0 && totalMemoryBytes < LOW_RAM_BYTES) return DeviceTier.LOW;
        if (cpuCores > 0 && cpuCores <= 2) return DeviceTier.LOW;
        if (totalMemoryBytes >= LOW_RAM_BYTES && cpuCores >= 4 && mediaPerformanceClass >= 31) {
            return DeviceTier.HIGH;
        }
        return DeviceTier.STANDARD;
    }

    /** 计算 Node libuv 线程池大小：低配机或温控降载态收紧到 2，常规上限 4。 */
    static int chooseUvThreadpoolSize(DeviceTier tier, int availableCores, boolean throttled) {
        int cap = (tier == DeviceTier.LOW || throttled) ? 2 : 4;
        int cores = availableCores > 0 ? availableCores : 4;
        return Math.max(1, Math.min(cores, cap));
    }

    static DeviceSpec probeDevice(Context context) {
        DeviceSpec local = cachedSpec;
        if (local != null) return local;
        boolean lowRam = false;
        long totalMem = 0L;
        try {
            ActivityManager am = context.getSystemService(ActivityManager.class);
            if (am != null) {
                lowRam = am.isLowRamDevice();
                ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(info);
                totalMem = info.totalMem;
            }
        } catch (Exception ignored) {
        }
        int cores = Math.max(1, Runtime.getRuntime().availableProcessors());
        int mpc = Build.VERSION.SDK_INT >= 31 ? Build.VERSION.MEDIA_PERFORMANCE_CLASS : 0;
        DeviceSpec spec = new DeviceSpec(lowRam, totalMem, cores, mpc);
        cachedSpec = spec;
        return spec;
    }

    synchronized void start() {
        if (started) return;
        started = true;
        powerManager = appContext.getSystemService(PowerManager.class);
        if (powerManager == null) return;
        PowerManager.OnThermalStatusChangedListener cb = status -> {
            long now = SystemClock.uptimeMillis();
            boolean changed = state.onStatus(status, now);
            scheduleCoolDownIfNeeded(now);
            if (changed) notifyListeners();
        };
        try {
            powerManager.addThermalStatusListener(main::post, cb);
            systemListener = cb;
            long now = SystemClock.uptimeMillis();
            state.onStatus(powerManager.getCurrentThermalStatus(), now);
            scheduleCoolDownIfNeeded(now);
        } catch (Exception ignored) {
        }
    }

    synchronized void stop() {
        if (!started) return;
        started = false;
        main.removeCallbacks(coolDownCheck);
        if (powerManager != null && systemListener != null) {
            try {
                powerManager.removeThermalStatusListener(systemListener);
            } catch (Exception ignored) {
            }
        }
        systemListener = null;
    }

    void addListener(Listener listener) {
        if (listener != null) listeners.addIfAbsent(listener);
    }

    void removeListener(Listener listener) {
        if (listener != null) listeners.remove(listener);
    }

    boolean isThrottled() {
        return state.isThrottled();
    }

    boolean isSustainedThrottled(long minDurationMs) {
        return state.isSustainedThrottled(SystemClock.uptimeMillis(), minDurationMs);
    }

    int currentStatus() {
        return state.getLastStatus();
    }

    String statusLabel() {
        switch (state.getLastStatus()) {
            case PowerManager.THERMAL_STATUS_NONE: return "正常";
            case PowerManager.THERMAL_STATUS_LIGHT: return "微温";
            case PowerManager.THERMAL_STATUS_MODERATE: return "温热（轻量降载）";
            case PowerManager.THERMAL_STATUS_SEVERE: return "偏热（轻量降载）";
            case PowerManager.THERMAL_STATUS_CRITICAL:
            case PowerManager.THERMAL_STATUS_EMERGENCY:
            case PowerManager.THERMAL_STATUS_SHUTDOWN: return "过热（轻量降载）";
            default: return "正常";
        }
    }

    private void scheduleCoolDownIfNeeded(long now) {
        main.removeCallbacks(coolDownCheck);
        long delay = state.remainingCoolDownMs(now);
        if (delay >= 0L) {
            main.postDelayed(coolDownCheck, delay);
        }
    }

    private void notifyListeners() {
        boolean throttled = state.isThrottled();
        int status = state.getLastStatus();
        for (Listener l : listeners) {
            try {
                l.onThermalChanged(throttled, status);
            } catch (Exception ignored) {
            }
        }
    }
}
