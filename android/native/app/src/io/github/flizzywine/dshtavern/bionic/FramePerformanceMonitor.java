package io.github.flizzywine.dshtavern.bionic;

import android.view.Choreographer;

import java.util.ArrayDeque;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 轻量帧率采样：用 Choreographer 逐帧打点，滑动窗口内统计帧数、丢帧与 fps。
 * {@link FrameWindow} 是纯 Java 统计逻辑，可脱离 Android 环境单测；Choreographer 只负责调度。
 * 反映的是 UI 线程收到帧回调的节奏，不等同于 WebView 合成器线程的真实上屏帧率，仅作粗粒度参考。
 */
final class FramePerformanceMonitor {
    private static final long DEFAULT_WINDOW_NS = 5_000_000_000L; // 5s 滑动窗口
    private static final long DEFAULT_JANK_THRESHOLD_NS = 32_000_000L; // 约两帧（60Hz）时长记一次丢帧

    static final class Sample {
        final int frames;
        final int jankyFrames;
        final double fps;

        Sample(int frames, int jankyFrames, double fps) {
            this.frames = frames;
            this.jankyFrames = jankyFrames;
            this.fps = fps;
        }
    }

    /** 纯逻辑部分：喂入逐帧时间戳（纳秒），滚动淘汰窗口外的记录。 */
    static final class FrameWindow {
        private final long windowNs;
        private final long jankThresholdNs;
        private final ArrayDeque<long[]> frames = new ArrayDeque<>(); // 每项 [timestampNs, intervalNs]
        private int jankyCount;

        FrameWindow(long windowNs, long jankThresholdNs) {
            this.windowNs = Math.max(1L, windowNs);
            this.jankThresholdNs = Math.max(1L, jankThresholdNs);
        }

        synchronized void onFrame(long timestampNs) {
            long interval = frames.isEmpty() ? 0L : timestampNs - frames.peekLast()[0];
            frames.addLast(new long[]{timestampNs, interval});
            if (interval > jankThresholdNs) jankyCount++;
            trim(timestampNs);
        }

        private void trim(long nowNs) {
            while (!frames.isEmpty() && nowNs - frames.peekFirst()[0] > windowNs) {
                long[] dropped = frames.pollFirst();
                if (dropped[1] > jankThresholdNs) jankyCount--;
            }
        }

        synchronized Sample snapshot(long nowNs) {
            trim(nowNs);
            if (frames.size() < 2) return new Sample(frames.size(), Math.max(0, jankyCount), 0d);
            long span = frames.peekLast()[0] - frames.peekFirst()[0];
            double fps = span > 0 ? (frames.size() - 1) * 1_000_000_000.0 / span : 0d;
            return new Sample(frames.size(), Math.max(0, jankyCount), fps);
        }

        synchronized void reset() {
            frames.clear();
            jankyCount = 0;
        }
    }

    private final FrameWindow window;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private Choreographer choreographer;

    private final Choreographer.FrameCallback callback = new Choreographer.FrameCallback() {
        @Override
        public void doFrame(long frameTimeNanos) {
            window.onFrame(frameTimeNanos);
            if (running.get() && choreographer != null) choreographer.postFrameCallback(this);
        }
    };

    FramePerformanceMonitor() {
        this(DEFAULT_WINDOW_NS, DEFAULT_JANK_THRESHOLD_NS);
    }

    FramePerformanceMonitor(long windowNs, long jankThresholdNs) {
        this.window = new FrameWindow(windowNs, jankThresholdNs);
    }

    /** 必须在带 Looper 的线程（主线程）调用；由调用方随 WebView 可见性启停。 */
    void start() {
        if (!running.compareAndSet(false, true)) return;
        window.reset();
        if (choreographer == null) choreographer = Choreographer.getInstance();
        choreographer.postFrameCallback(callback);
    }

    void stop() {
        if (!running.compareAndSet(true, false)) return;
        if (choreographer != null) choreographer.removeFrameCallback(callback);
        window.reset();
    }

    Sample snapshot() {
        return window.snapshot(System.nanoTime());
    }
}
