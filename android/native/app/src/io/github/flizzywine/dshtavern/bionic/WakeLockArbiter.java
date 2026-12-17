package io.github.flizzywine.dshtavern.bionic;

/**
 * 按需唤醒锁仲裁器：
 * <ul>
 *   <li>当服务处于高耗时阶段（解压/启动/活跃对话/更新/导出/局域网访问）或用户开启“始终保活”时立即持锁；</li>
 *   <li>当所有活跃原因消失后，等待 {@code graceMs} 宽限期再释放锁，期间再有新任务则取消释放，避免频繁加解锁；</li>
 *   <li>服务停止或销毁时调用 {@link #releaseImmediately()} 立即释放，绝不泄漏唤醒锁。</li>
 * </ul>
 */
final class WakeLockArbiter {
    static final long DEFAULT_GRACE_MS = 8_000L;

    interface Ops {
        boolean acquire();
        void release();
        void schedule(long delayMs, Runnable task);
        void cancel(Runnable task);
    }

    /** 汇总当前是否存在需要保持 CPU 唤醒的原因。 */
    static boolean shouldHold(
            boolean userEnabled,
            boolean alwaysHold,
            boolean processAlive,
            boolean startingOrPreparing,
            boolean maintenanceOrDownload,
            int activeTurns,
            boolean lanActive
    ) {
        if (!userEnabled) return false;
        if (alwaysHold && processAlive) return true;
        return startingOrPreparing
                || maintenanceOrDownload
                || activeTurns > 0
                || (lanActive && processAlive);
    }

    private final long graceMs;
    private final Ops ops;
    private boolean held;
    private boolean desired;
    private boolean releaseScheduled;

    private final Runnable deferredRelease = new Runnable() {
        @Override
        public void run() {
            synchronized (WakeLockArbiter.this) {
                releaseScheduled = false;
                if (!desired && held) {
                    held = false;
                    ops.release();
                }
            }
        }
    };

    WakeLockArbiter(long graceMs, Ops ops) {
        this.graceMs = Math.max(0L, graceMs);
        this.ops = ops;
    }

    synchronized void sync(boolean needLock) {
        desired = needLock;
        if (needLock) {
            if (releaseScheduled) {
                ops.cancel(deferredRelease);
                releaseScheduled = false;
            }
            if (!held && ops.acquire()) {
                held = true;
            }
            return;
        }
        if (!held) return;
        if (graceMs == 0L) {
            if (releaseScheduled) {
                ops.cancel(deferredRelease);
                releaseScheduled = false;
            }
            held = false;
            ops.release();
            return;
        }
        if (!releaseScheduled) {
            releaseScheduled = true;
            ops.schedule(graceMs, deferredRelease);
        }
    }

    synchronized void releaseImmediately() {
        desired = false;
        if (releaseScheduled) {
            ops.cancel(deferredRelease);
            releaseScheduled = false;
        }
        if (held) {
            held = false;
            ops.release();
        }
    }

    synchronized boolean isHeld() {
        return held;
    }

    synchronized boolean isReleaseScheduled() {
        return releaseScheduled;
    }
}
