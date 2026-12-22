package io.github.flizzywine.dshtavern.bionic;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.SoundPool;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 马达分档触感与轻量音效引擎：
 * <ul>
 *   <li>自动将设备马达分为五档：
 *     <ol>
 *       <li>{@link MotorTier#LINEAR_PRIMITIVE}：Android 12+ 线性马达组合原语（CLICK/TICK/THUD/LOW_TICK/QUICK_RISE）；</li>
 *       <li>{@link MotorTier#LINEAR_TUNED}：Android 11+ 厂商调校点击（TICK/CLICK 支持或厂商线性马达无独立振幅控制）；</li>
 *       <li>{@link MotorTier#LINEAR_AMPLITUDE}：已识别为线性马达（LRA 谐振频率或 OPlus 线性马达特性）且支持短脉冲振幅控制；</li>
 *       <li>{@link MotorTier#AMPLITUDE_WAVE}：支持振幅控制的短波形马达；</li>
 *       <li>{@link MotorTier#BASIC_MOTOR}：普通转子马达。</li>
 *     </ol>
 *   </li>
 *   <li>前三档线性马达默认放行高频细碎震动（滑块刻度 {@code detent}、流式输出微震 {@code stream}、拖拽越线 {@code threshold}）；
 *       未识别为线性马达的设备默认仅保留干净的单下反馈，但允许用户在设置页手动开启流式微震覆写。</li>
 *   <li>完成仪式音效在首次使用时程序化合成两段极短柔和 WAV（总计 &lt; 16 KB）写入缓存由 {@link SoundPool} 播放，
 *       严格遵守系统静音/震动模式与勿扰模式，不抢占媒体音频焦点。</li>
 * </ul>
 */
final class HapticSoundEngine {
    private static final String TAG = "DshHaptics";
    static final String PREF_HAPTICS = "feelHapticsEnabled";
    static final String PREF_SOUNDS = "feelSoundsEnabled";
    static final String PREF_STREAM_HAPTICS = "feelStreamHaptics";

    private static final long DETENT_GAP_MS = 35L;
    private static final long STREAM_GAP_MS = 85L;
    private static final long FINISHED_DEDUPE_MS = 5_000L;
    private static final float LRA_MIN_FREQ_HZ = 80f;
    private static final float LRA_MAX_FREQ_HZ = 350f;
    private static final String[] OPLUS_LINEAR_FEATURES = new String[]{
            "oplus.software.vibrator_lmvibrator_support",
            "oplus.hardware.vibrator_xlinear_type",
            "oppo.hardware.vibrator_xlinear_type",
            "oplus.software.vibrator_qcom_lmvibrator",
            "oplus.software.vibrator_rich_tap",
            "oplus.hardware.vibrator_rich_tap"
    };

    enum MotorTier {
        LINEAR_PRIMITIVE("linear_primitive", "线性马达（原语级）", true),
        LINEAR_TUNED("linear_tuned", "线性马达（调校级）", true),
        LINEAR_AMPLITUDE("linear_amplitude", "线性马达（振幅级）", true),
        AMPLITUDE_WAVE("amplitude_wave", "振幅马达", false),
        BASIC_MOTOR("basic_motor", "普通转子马达", false),
        NONE("none", "无振动马达", false);

        final String wire;
        final String label;
        final boolean fineCapable;

        MotorTier(String wire, String label, boolean fineCapable) {
            this.wire = wire;
            this.label = label;
            this.fineCapable = fineCapable;
        }
    }

    /** 判定某语义触感是否属于仅限线性马达放行的细碎/高频触感。 */
    static boolean isFineOnlyKind(String kind) {
        if (kind == null) return false;
        return "detent".equals(kind) || "stream".equals(kind) || "threshold".equals(kind) || "tick".equals(kind);
    }

    /** 判定谐振频率是否落在常见手机 LRA 线性马达物理区间（约 80–350Hz）。 */
    static boolean isLinearResonantFrequency(float freqHz) {
        return Float.isFinite(freqHz) && freqHz >= LRA_MIN_FREQ_HZ && freqHz <= LRA_MAX_FREQ_HZ;
    }

    /** 根据硬件探测事实归类马达档位（纯逻辑，便于脱离 Android 单测）。 */
    static MotorTier classifyMotor(
            boolean hasVibrator,
            int sdkInt,
            boolean primitivesCrisp,
            boolean tunedClicksAllYes,
            boolean hasAmplitudeControl
    ) {
        return classifyMotor(
                hasVibrator,
                sdkInt,
                primitivesCrisp,
                tunedClicksAllYes,
                false,
                hasAmplitudeControl,
                Float.NaN,
                false
        );
    }

    /** 完整马达分档逻辑：兼容 AOSP 原语/预设、LRA 谐振频率与 OPlus 私有线性马达信号。 */
    static MotorTier classifyMotor(
            boolean hasVibrator,
            int sdkInt,
            boolean primitivesCrisp,
            boolean tunedClicksAllYes,
            boolean tunedBasicYes,
            boolean hasAmplitudeControl,
            float resonantFreqHz,
            boolean vendorLinearMotor
    ) {
        if (!hasVibrator) return MotorTier.NONE;
        if (sdkInt >= 31 && primitivesCrisp) return MotorTier.LINEAR_PRIMITIVE;
        if (sdkInt >= 30 && (tunedClicksAllYes || tunedBasicYes)) return MotorTier.LINEAR_TUNED;
        boolean lraDetected = vendorLinearMotor || isLinearResonantFrequency(resonantFreqHz);
        if (lraDetected) {
            if (hasAmplitudeControl) return MotorTier.LINEAR_AMPLITUDE;
            if (sdkInt >= 30) return MotorTier.LINEAR_TUNED;
        }
        if (hasAmplitudeControl) return MotorTier.AMPLITUDE_WAVE;
        return MotorTier.BASIC_MOTOR;
    }

    /** 纯逻辑判断是否放行某语义触感（支持用户在未识别为线性马达时通过开关手动覆写）。 */
    static boolean shouldAllowHaptic(
            MotorTier tier,
            String kind,
            boolean hapticsEnabled,
            boolean streamPrefEnabled,
            boolean thermalThrottled
    ) {
        if (kind == null || kind.isEmpty() || tier == null || tier == MotorTier.NONE || !hapticsEnabled) {
            return false;
        }
        if ("stream".equals(kind)) {
            return streamPrefEnabled && !thermalThrottled;
        }
        if (isFineOnlyKind(kind) && !tier.fineCapable && !streamPrefEnabled) {
            return false;
        }
        return true;
    }

    /** 格式化马达探测原始结果，供设置页诊断与日志排查。 */
    static String formatProbeSummary(
            int sdkInt,
            boolean hasVib,
            boolean ampCtrl,
            String primFlags,
            String effCodes,
            float resonantFreqHz,
            float qFactor,
            String oplusSignal,
            String probeErrors
    ) {
        StringBuilder sb = new StringBuilder();
        sb.append("sdk=").append(sdkInt)
                .append(" vib=").append(hasVib ? 1 : 0)
                .append(" amp=").append(ampCtrl ? 1 : 0)
                .append(" prim=").append(primFlags == null || primFlags.isEmpty() ? "-" : primFlags)
                .append(" eff=").append(effCodes == null || effCodes.isEmpty() ? "-" : effCodes)
                .append(" freq=").append(Float.isFinite(resonantFreqHz)
                        ? String.format(Locale.US, "%.0fHz", resonantFreqHz) : "na")
                .append(" q=").append(Float.isFinite(qFactor)
                        ? String.format(Locale.US, "%.1f", qFactor) : "na")
                .append(" oplus=").append(oplusSignal == null || oplusSignal.isEmpty() ? "none" : oplusSignal);
        if (probeErrors != null && !probeErrors.isEmpty()) {
            sb.append(" err=").append(probeErrors);
        }
        return sb.toString();
    }

    /** 纯去重判断：同一 key 在窗口期内只触发一次完成仪式。 */
    static boolean shouldTriggerOnce(Map<String, Long> ledger, String key, long nowMs, long windowMs) {
        String k = (key == null || key.isEmpty()) ? "_default" : key;
        Long prev = ledger.get(k);
        if (prev != null && nowMs >= prev && (nowMs - prev) < windowMs) {
            return false;
        }
        ledger.put(k, nowMs);
        return true;
    }

    private static volatile HapticSoundEngine instance;

    private final Context appContext;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Vibrator vibrator;
    private final MotorTier tier;
    private final String probeSummary;
    private final boolean hasThud;
    private final boolean hasLowTick;
    private final int tickDurationMs;
    private final int clickDurationMs;
    private volatile boolean vibrateErrorLogged;

    private final Map<String, Long> finishedLedger = new ConcurrentHashMap<>();
    private long lastDetentMs;
    private long lastStreamMs;

    private SoundPool soundPool;
    private int doneSoundId;
    private int errorSoundId;
    private volatile boolean doneReady;
    private volatile boolean errorReady;

    private HapticSoundEngine(Context context) {
        this.appContext = context.getApplicationContext();
        List<String> errors = new ArrayList<>();
        Vibrator v = null;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                VibratorManager vm = appContext.getSystemService(VibratorManager.class);
                if (vm != null) v = vm.getDefaultVibrator();
            } else {
                v = appContext.getSystemService(Vibrator.class);
            }
        } catch (Throwable t) {
            errors.add("svc:" + t.getClass().getSimpleName());
        }
        this.vibrator = v;

        boolean hasVib = false;
        if (v != null) {
            try {
                hasVib = v.hasVibrator();
            } catch (Throwable t) {
                errors.add("hasVib:" + t.getClass().getSimpleName());
            }
        }
        boolean primCrisp = false;
        boolean primThud = false;
        boolean primLowTick = false;
        int tickDur = 12;
        int clickDur = 15;
        boolean tunedYes = false;
        boolean tunedBasicYes = false;
        boolean ampCtrl = false;
        float resonantFreqHz = Float.NaN;
        float qFactor = Float.NaN;
        String primFlags = "-";
        String effCodes = "-";
        String oplusSignal = probeOplusLinearMotor(appContext, errors);

        if (hasVib) {
            try {
                ampCtrl = v.hasAmplitudeControl();
            } catch (Throwable t) {
                errors.add("amp:" + t.getClass().getSimpleName());
            }
            if (Build.VERSION.SDK_INT >= 31) {
                int[] ids = new int[]{
                        VibrationEffect.Composition.PRIMITIVE_CLICK,
                        VibrationEffect.Composition.PRIMITIVE_TICK,
                        VibrationEffect.Composition.PRIMITIVE_THUD,
                        VibrationEffect.Composition.PRIMITIVE_LOW_TICK
                };
                try {
                    boolean[] ok = v.arePrimitivesSupported(ids);
                    if (ok.length == 4) {
                        primCrisp = ok[0] && ok[1];
                        primThud = ok[2];
                        primLowTick = ok[3];
                        primFlags = (ok[0] ? "1" : "0") + "/" + (ok[1] ? "1" : "0")
                                + "/" + (ok[2] ? "1" : "0") + "/" + (ok[3] ? "1" : "0");
                    }
                } catch (Throwable t) {
                    errors.add("prim:" + t.getClass().getSimpleName());
                }
                try {
                    int[] durs = v.getPrimitiveDurations(ids);
                    if (durs.length >= 2) {
                        if (durs[0] > 0) clickDur = durs[0];
                        if (durs[1] > 0) tickDur = durs[1];
                    }
                } catch (Throwable t) {
                    errors.add("primDur:" + t.getClass().getSimpleName());
                }
            }
            if (Build.VERSION.SDK_INT >= 30) {
                try {
                    int[] res = v.areEffectsSupported(
                            VibrationEffect.EFFECT_TICK,
                            VibrationEffect.EFFECT_CLICK,
                            VibrationEffect.EFFECT_HEAVY_CLICK
                    );
                    if (res.length == 3) {
                        effCodes = res[0] + "/" + res[1] + "/" + res[2];
                        tunedBasicYes = res[0] == Vibrator.VIBRATION_EFFECT_SUPPORT_YES
                                && res[1] == Vibrator.VIBRATION_EFFECT_SUPPORT_YES;
                        tunedYes = tunedBasicYes && res[2] == Vibrator.VIBRATION_EFFECT_SUPPORT_YES;
                    }
                } catch (Throwable t) {
                    errors.add("eff:" + t.getClass().getSimpleName());
                }
            }
            if (Build.VERSION.SDK_INT >= 34) {
                try {
                    resonantFreqHz = v.getResonantFrequency();
                } catch (Throwable t) {
                    errors.add("freq:" + t.getClass().getSimpleName());
                }
                try {
                    qFactor = v.getQFactor();
                } catch (Throwable t) {
                    errors.add("q:" + t.getClass().getSimpleName());
                }
            }
        }
        this.hasThud = primThud;
        this.hasLowTick = primLowTick;
        this.tickDurationMs = tickDur;
        this.clickDurationMs = clickDur;
        boolean oplusLinear = !"none".equals(oplusSignal);
        this.tier = classifyMotor(
                hasVib,
                Build.VERSION.SDK_INT,
                primCrisp,
                tunedYes,
                tunedBasicYes,
                ampCtrl,
                resonantFreqHz,
                oplusLinear
        );
        String errStr = errors.isEmpty() ? "" : String.join(",", errors);
        this.probeSummary = formatProbeSummary(
                Build.VERSION.SDK_INT,
                hasVib,
                ampCtrl,
                primFlags,
                effCodes,
                resonantFreqHz,
                qFactor,
                oplusSignal,
                errStr
        );
        try {
            Log.i(TAG, "马达探测：" + tier.wire + " | " + probeSummary);
        } catch (Throwable ignored) {
        }
        try {
            TavernService.log("马达探测：" + tier.label + "（" + tier.wire + "） " + probeSummary);
        } catch (Throwable ignored) {
        }
    }

    /** 探测 OPlus / ColorOS / 一加 / 真我系设备的私有线性马达服务与系统特性。 */
    private static String probeOplusLinearMotor(Context context, List<String> errors) {
        try {
            Object lm = context.getSystemService("linearmotor");
            if (lm != null) return "svc";
        } catch (Throwable t) {
            errors.add("oplusSvc:" + t.getClass().getSimpleName());
        }
        try {
            PackageManager pm = context.getPackageManager();
            if (pm != null) {
                for (String feat : OPLUS_LINEAR_FEATURES) {
                    if (pm.hasSystemFeature(feat)) {
                        int dot = feat.lastIndexOf('.');
                        return "feat:" + (dot >= 0 ? feat.substring(dot + 1) : feat);
                    }
                }
            }
        } catch (Throwable t) {
            errors.add("oplusFeat:" + t.getClass().getSimpleName());
        }
        return "none";
    }

    static HapticSoundEngine get(Context context) {
        HapticSoundEngine local = instance;
        if (local == null) {
            synchronized (HapticSoundEngine.class) {
                local = instance;
                if (local == null) {
                    local = new HapticSoundEngine(context);
                    instance = local;
                }
            }
        }
        return local;
    }

    MotorTier motorTier() {
        return tier;
    }

    boolean hasVibrator() {
        return tier != MotorTier.NONE;
    }

    boolean supportsFineHaptics() {
        return tier.fineCapable;
    }

    String probeSummary() {
        return probeSummary;
    }

    boolean isHapticsEnabled() {
        return prefs().getBoolean(PREF_HAPTICS, true);
    }

    boolean isSoundsEnabled() {
        return prefs().getBoolean(PREF_SOUNDS, true);
    }

    boolean isStreamHapticsEnabled() {
        return hasVibrator() && isHapticsEnabled() && prefs().getBoolean(PREF_STREAM_HAPTICS, false);
    }

    private SharedPreferences prefs() {
        return appContext.getSharedPreferences(TavernService.PREFS, Context.MODE_PRIVATE);
    }

    private static final ExecutorService selectionFeedback = Executors.newSingleThreadExecutor(
            task -> new Thread(task, "dsh-session-feedback"));
    private static final AtomicInteger selectionGeneration = new AtomicInteger();

    // 设备探测、偏好读取和振动服务调用都可能阻塞。过期的点击不补震。
    static void prepareSelection(Context context) {
        Context app = context.getApplicationContext();
        selectionFeedback.execute(() -> get(app).isHapticsEnabled());
    }

    static void sessionSelected(Context context) {
        Context app = context.getApplicationContext();
        int generation = selectionGeneration.incrementAndGet();
        long deadline = SystemClock.uptimeMillis() + 80;
        selectionFeedback.execute(() -> {
            HapticSoundEngine engine = get(app);
            if (!engine.hasVibrator() || !engine.isHapticsEnabled()) return;
            if (generation != selectionGeneration.get() || SystemClock.uptimeMillis() > deadline) return;
            engine.emitTap(0.32f, true);
        });
    }

    /** 退后台时取消未播完的多段触感。 */
    void cancelPending() {
        selectionGeneration.incrementAndGet();
        main.removeCallbacksAndMessages(null);
    }

    /**
     * 触发语义触感：
     * tap / tick / toggle / press / detent / threshold / stream / success / error
     */
    void haptic(String kind) {
        if (kind == null || kind.isEmpty() || vibrator == null || tier == MotorTier.NONE) return;
        if (!isHapticsEnabled()) return;
        boolean streamOn = isStreamHapticsEnabled();
        if ("stream".equals(kind)) {
            if (!streamOn) return;
            if (ThermalMonitor.get(appContext).isThrottled()) return;
        } else if (!shouldAllowHaptic(tier, kind, true, streamOn, false)) {
            // 未识别为线性马达且用户未手动覆写时：拖拽越线降级为一次干脆轻点，其余细碎连震直接跳过，避免嗡鸣
            if ("threshold".equals(kind)) {
                playSinglePredefined(VibrationEffect.EFFECT_CLICK);
            }
            return;
        }
        long now = SystemClock.uptimeMillis();
        if ("detent".equals(kind)) {
            if (now >= lastDetentMs && (now - lastDetentMs) < DETENT_GAP_MS) return;
            lastDetentMs = now;
        } else if ("stream".equals(kind)) {
            if (now >= lastStreamMs && (now - lastStreamMs) < STREAM_GAP_MS) return;
            lastStreamMs = now;
        }

        main.removeCallbacksAndMessages(null);
        switch (kind) {
            case "tap":
                emitTap(0.55f, false);
                break;
            case "tick":
            case "detent":
                emitTap(0.32f, true);
                break;
            case "stream":
                emitTap(0.24f, true);
                break;
            case "toggle":
                emitTap(0.65f, false);
                break;
            case "press":
                emitHeavy();
                break;
            case "threshold":
                emitTap(0.75f, false);
                break;
            case "success":
                emitSuccessBeat();
                break;
            case "error":
                emitErrorBeat();
                break;
            default:
                emitTap(0.5f, false);
                break;
        }
    }

    /**
     * 统一的“盯着进度等完”仪式反馈：先轻后重双震 + 柔和完成音效（5 秒内按 key 去重）。
     */
    void playFinished(String dedupeKey) {
        long now = SystemClock.uptimeMillis();
        if (!shouldTriggerOnce(finishedLedger, dedupeKey, now, FINISHED_DEDUPE_MS)) return;
        haptic("success");
        playSound(true);
    }

    void playErrorCue(String dedupeKey) {
        long now = SystemClock.uptimeMillis();
        if (!shouldTriggerOnce(finishedLedger, "err:" + (dedupeKey == null ? "" : dedupeKey), now, FINISHED_DEDUPE_MS)) return;
        haptic("error");
        playSound(false);
    }

    private void emitTap(float scale, boolean light) {
        if (tier == MotorTier.LINEAR_PRIMITIVE && Build.VERSION.SDK_INT >= 31) {
            int prim = light
                    ? (hasLowTick && scale < 0.28f ? VibrationEffect.Composition.PRIMITIVE_LOW_TICK : VibrationEffect.Composition.PRIMITIVE_TICK)
                    : VibrationEffect.Composition.PRIMITIVE_CLICK;
            vibrateEffect(VibrationEffect.startComposition().addPrimitive(prim, clampScale(scale)).compose());
            return;
        }
        if (tier == MotorTier.LINEAR_TUNED) {
            int eff = light ? VibrationEffect.EFFECT_TICK : VibrationEffect.EFFECT_CLICK;
            playSinglePredefined(eff);
            return;
        }
        if (tier == MotorTier.LINEAR_AMPLITUDE || tier == MotorTier.AMPLITUDE_WAVE) {
            int amp = Math.max(20, Math.min(255, Math.round(scale * 220)));
            vibrateEffect(VibrationEffect.createOneShot(light ? 10 : 14, amp));
            return;
        }
        playSinglePredefined(light ? VibrationEffect.EFFECT_TICK : VibrationEffect.EFFECT_CLICK);
    }

    private void emitHeavy() {
        if (tier == MotorTier.LINEAR_PRIMITIVE && Build.VERSION.SDK_INT >= 31) {
            int prim = hasThud ? VibrationEffect.Composition.PRIMITIVE_THUD : VibrationEffect.Composition.PRIMITIVE_CLICK;
            vibrateEffect(VibrationEffect.startComposition().addPrimitive(prim, 0.9f).compose());
            return;
        }
        if (tier == MotorTier.LINEAR_AMPLITUDE) {
            vibrateEffect(VibrationEffect.createOneShot(18, 235));
            return;
        }
        playSinglePredefined(VibrationEffect.EFFECT_HEAVY_CLICK);
    }

    /** 完成双拍：先轻后重。 */
    private void emitSuccessBeat() {
        if (tier == MotorTier.LINEAR_PRIMITIVE && Build.VERSION.SDK_INT >= 31) {
            int gap = Math.max(55, 85 - tickDurationMs);
            VibrationEffect eff = VibrationEffect.startComposition()
                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.55f)
                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 0.95f, gap)
                    .compose();
            vibrateEffect(eff);
            return;
        }
        if (tier == MotorTier.LINEAR_TUNED) {
            playSinglePredefined(VibrationEffect.EFFECT_TICK);
            main.postDelayed(() -> playSinglePredefined(VibrationEffect.EFFECT_HEAVY_CLICK), 85L);
            return;
        }
        if (tier == MotorTier.LINEAR_AMPLITUDE || tier == MotorTier.AMPLITUDE_WAVE) {
            vibrateEffect(VibrationEffect.createWaveform(new long[]{0, 12, 75, 20}, new int[]{0, 110, 0, 220}, -1));
            return;
        }
        playSinglePredefined(VibrationEffect.EFFECT_DOUBLE_CLICK);
    }

    /** 失败提示：线性马达走三连轻退，转子马达走干净重击避免长嗡。 */
    private void emitErrorBeat() {
        if (tier == MotorTier.LINEAR_PRIMITIVE && Build.VERSION.SDK_INT >= 31) {
            int gap = Math.max(45, 70 - clickDurationMs);
            int low = hasThud ? VibrationEffect.Composition.PRIMITIVE_THUD : VibrationEffect.Composition.PRIMITIVE_CLICK;
            VibrationEffect eff = VibrationEffect.startComposition()
                    .addPrimitive(low, 0.95f)
                    .addPrimitive(low, 0.7f, gap)
                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.45f, gap)
                    .compose();
            vibrateEffect(eff);
            return;
        }
        if (tier == MotorTier.LINEAR_TUNED) {
            playSinglePredefined(VibrationEffect.EFFECT_HEAVY_CLICK);
            main.postDelayed(() -> playSinglePredefined(VibrationEffect.EFFECT_CLICK), 80L);
            return;
        }
        if (tier == MotorTier.LINEAR_AMPLITUDE) {
            vibrateEffect(VibrationEffect.createWaveform(new long[]{0, 16, 55, 14, 55, 10}, new int[]{0, 220, 0, 160, 0, 105}, -1));
            return;
        }
        playSinglePredefined(VibrationEffect.EFFECT_HEAVY_CLICK);
    }

    private void playSinglePredefined(int effectId) {
        try {
            vibrateEffect(VibrationEffect.createPredefined(effectId));
        } catch (Exception ignored) {
            if (!vibrateErrorLogged) {
                vibrateErrorLogged = true;
                String err = ignored.getClass().getSimpleName()
                        + (ignored.getMessage() != null ? ": " + ignored.getMessage() : "");
                try {
                    Log.w(TAG, "触感执行异常：" + err);
                } catch (Throwable t) {
                }
                try {
                    TavernService.log("触感执行异常：" + err);
                } catch (Throwable t) {
                }
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void vibrateEffect(VibrationEffect effect) {
        if (vibrator == null || effect == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH));
            } else {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                vibrator.vibrate(effect, attrs);
            }
        } catch (Exception ignored) {
        }
    }

    private static float clampScale(float value) {
        return Math.max(0.15f, Math.min(1.0f, value));
    }

    // ---------------------------------------------------------------- 轻量程序化完成音效

    private void playSound(boolean success) {
        if (!isSoundsEnabled()) return;
        if (!canPlayUiSound()) return;
        ensureSoundPool();
        if (soundPool == null) return;
        int id = success ? doneSoundId : errorSoundId;
        boolean ready = success ? doneReady : errorReady;
        if (id != 0 && ready) {
            soundPool.play(id, 0.65f, 0.65f, 1, 0, 1.0f);
        }
    }

    private boolean canPlayUiSound() {
        try {
            AudioManager am = appContext.getSystemService(AudioManager.class);
            if (am != null && am.getRingerMode() != AudioManager.RINGER_MODE_NORMAL) return false;
            NotificationManager nm = appContext.getSystemService(NotificationManager.class);
            if (nm != null && nm.getCurrentInterruptionFilter() > NotificationManager.INTERRUPTION_FILTER_ALL) return false;
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private synchronized void ensureSoundPool() {
        if (soundPool != null) return;
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            SoundPool sp = new SoundPool.Builder()
                    .setMaxStreams(2)
                    .setAudioAttributes(attrs)
                    .build();
            sp.setOnLoadCompleteListener((pool, sampleId, status) -> {
                if (status != 0) return;
                if (sampleId == doneSoundId) doneReady = true;
                else if (sampleId == errorSoundId) errorReady = true;
            });
            File dir = new File(appContext.getCacheDir(), "feel-sounds");
            dir.mkdirs();
            File doneFile = new File(dir, "done_v1.wav");
            File errFile = new File(dir, "err_v1.wav");
            if (!doneFile.isFile()) {
                writeTwoToneWav(doneFile, 587.33, 880.0, 90, 140); // D5 -> A5 柔和明快完成音
            }
            if (!errFile.isFile()) {
                writeTwoToneWav(errFile, 392.0, 293.66, 95, 130); // G4 -> D4 轻柔下行提示音
            }
            doneSoundId = sp.load(doneFile.getPath(), 1);
            errorSoundId = sp.load(errFile.getPath(), 1);
            soundPool = sp;
        } catch (Exception ignored) {
        }
    }

    /** 合成极短的 16-bit 22.05kHz 单声道柔和双音 WAV，带平滑包络无爆音。 */
    static byte[] synthesizeTwoToneWavBytes(double freq1, double freq2, int dur1Ms, int dur2Ms) {
        int sampleRate = 22050;
        int n1 = Math.max(1, sampleRate * dur1Ms / 1000);
        int gap = sampleRate * 25 / 1000;
        int n2 = Math.max(1, sampleRate * dur2Ms / 1000);
        int totalSamples = n1 + gap + n2;
        int dataBytes = totalSamples * 2;
        byte[] wav = new byte[44 + dataBytes];

        // RIFF WAV header
        writeAscii(wav, 0, "RIFF");
        writeIntLE(wav, 4, 36 + dataBytes);
        writeAscii(wav, 8, "WAVE");
        writeAscii(wav, 12, "fmt ");
        writeIntLE(wav, 16, 16);
        writeShortLE(wav, 20, 1); // PCM
        writeShortLE(wav, 22, 1); // Mono
        writeIntLE(wav, 24, sampleRate);
        writeIntLE(wav, 28, sampleRate * 2);
        writeShortLE(wav, 32, 2);
        writeShortLE(wav, 34, 16);
        writeAscii(wav, 36, "data");
        writeIntLE(wav, 40, dataBytes);

        for (int i = 0; i < totalSamples; i++) {
            double sample = 0.0;
            if (i < n1) {
                sample = toneSample(i, n1, sampleRate, freq1, 0.38);
            } else if (i >= n1 + gap) {
                sample = toneSample(i - n1 - gap, n2, sampleRate, freq2, 0.42);
            }
            int pcm = (int) Math.max(-32767, Math.min(32767, Math.round(sample * 32767.0)));
            writeShortLE(wav, 44 + i * 2, pcm);
        }
        return wav;
    }

    private static double toneSample(int idx, int total, int sampleRate, double freq, double gain) {
        double t = (double) idx / sampleRate;
        double attack = Math.min(1.0, idx / (sampleRate * 0.008));
        double decay = Math.exp(-4.5 * ((double) idx / total));
        double env = attack * decay;
        double wave = Math.sin(2.0 * Math.PI * freq * t) + 0.18 * Math.sin(4.0 * Math.PI * freq * t);
        return wave * env * gain;
    }

    private static void writeTwoToneWav(File out, double f1, double f2, int d1, int d2) throws IOException {
        byte[] bytes = synthesizeTwoToneWavBytes(f1, f2, d1, d2);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(bytes);
        }
    }

    private static void writeAscii(byte[] b, int off, String s) {
        for (int i = 0; i < s.length(); i++) b[off + i] = (byte) s.charAt(i);
    }

    private static void writeIntLE(byte[] b, int off, int v) {
        b[off] = (byte) (v & 0xff);
        b[off + 1] = (byte) ((v >>> 8) & 0xff);
        b[off + 2] = (byte) ((v >>> 16) & 0xff);
        b[off + 3] = (byte) ((v >>> 24) & 0xff);
    }

    private static void writeShortLE(byte[] b, int off, int v) {
        b[off] = (byte) (v & 0xff);
        b[off + 1] = (byte) ((v >>> 8) & 0xff);
    }
}
