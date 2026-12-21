package io.github.flizzywine.dshtavern.bionic;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Debug;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;

/**
 * 内置性能基准（TEST_LOOP / 启动页「高级 → 性能基准测试」）。
 *
 * <p>流程：请求 → {@link TavernService} 解压完载荷、启动节点前临时写入基准模型与测试卡 →
 * MainActivity 加载酒馆页面后注入 bench-driver.js → 驱动选卡、发消息、等流式正文、滚动 →
 * 收集页面侧指标与原生快照（帧节奏、内存、电量、温控）→ 写结果 → 恢复用户原来的模型配置。</p>
 *
 * <p>模型是内置的固定输出模块（{@code bench-model.mjs}），不访问网络。</p>
 */
final class PerfBenchmark {
    static final String ACTION_TEST_LOOP = "com.google.intent.action.TEST_LOOP";
    static final String CARD_NAME = "性能基准卡";
    private static final String TAG = "DshTavernBench";
    private static final String PATCH_BEGIN = "# >>> dsh-tavern-bench >>>";
    private static final String PATCH_END = "# <<< dsh-tavern-bench <<<";
    private static final String DRIVER_ASSET = "bench-driver.js";
    private static final String MODEL_ASSET = "bench-model.mjs";
    private static final String PREF_PERF_MONITOR = "performanceMonitor";
    private static final String CARD_FILE = "bench-perf.json";
    private static final long DRIVER_TIMEOUT_MS = 480000L;
    private static final long POLL_INTERVAL_MS = 500L;
    private static final long SAMPLE_INTERVAL_MS = 1000L;

    interface Callback {
        void onFinished(boolean ok, String savedPath, JSONObject report, boolean autoFinish);
    }

    private static Callback callback;

    // ---- 请求状态（MainActivity 设置，TavernService 的启动线程读取） ----
    private static boolean requested;
    private static boolean autoFinish;
    private static Uri outputUri;
    private static boolean prepared;
    private static boolean running;
    private static boolean completed;
    private static String prepError;
    private static boolean perfPrefSaved;
    private static boolean perfWasOn;

    static synchronized boolean isRequested() {
        return requested;
    }

    static synchronized boolean isCompleted() {
        return completed;
    }

    static synchronized boolean isAutoFinish() {
        return autoFinish;
    }

    static void setCallback(Callback cb) {
        callback = cb;
    }

    /** 发起一次基准测试：打开性能采样开关，标记请求；服务重启后在 startServer 里应用配置。 */
    static synchronized void request(Context context, Uri uri, boolean autoFinishRun) {
        requested = true;
        autoFinish = autoFinishRun;
        outputUri = uri;
        prepared = false;
        running = false;
        completed = false;
        prepError = null;
        SharedPreferences prefs = context.getSharedPreferences(TavernService.PREFS, Context.MODE_PRIVATE);
        if (!perfPrefSaved) {
            perfWasOn = prefs.getBoolean(PREF_PERF_MONITOR, false);
            perfPrefSaved = true;
        }
        prefs.edit().putBoolean(PREF_PERF_MONITOR, true).apply();
    }

    static void restorePrefs(Context context) {
        boolean wasOn;
        synchronized (PerfBenchmark.class) {
            if (!perfPrefSaved) return;
            perfPrefSaved = false;
            wasOn = perfWasOn;
        }
        SharedPreferences prefs = context.getSharedPreferences(TavernService.PREFS, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(PREF_PERF_MONITOR, wasOn).apply();
    }

    private static synchronized void markCompleted() {
        requested = false;
        running = false;
        completed = true;
    }

    static void log(String message) {
        Log.i(TAG, message);
        try {
            TavernService.log("性能基准：" + message);
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------ 配置注入

    /**
     * 由 TavernService 在 ensurePayload 之后、启动节点之前调用：写入基准模型、测试卡、
     * profile 补丁与 extra-env（先备份原文件，测完恢复）。只在有基准请求时生效。
     */
    static void prepareProfile(Context context, File root) {
        synchronized (PerfBenchmark.class) {
            if (!requested || prepared) return;
        }
        try {
            File module = new File(root, "src/tests/e2e/bench-model.mjs");
            copyAsset(context, MODEL_ASSET, module);

            File profileDir = new File(root, "home/.dsh-tavern/profiles/tavern");
            File patch = new File(profileDir, "cordis.patch.yml");
            File backupDir = new File(root, "bench-backup");
            backupDir.mkdirs();
            backupOnce(patch, new File(backupDir, "cordis.patch.yml"));
            writeText(patch, applyBenchPatch(readText(patch), module.getAbsolutePath()));

            File extra = new File(root, "extra-env");
            backupOnce(extra, new File(backupDir, "extra-env"));
            StringBuilder env = new StringBuilder();
            String current = extra.exists() ? readText(extra) : "";
            for (String line : current.split("\n", -1)) {
                if (line.startsWith("TAVERN_BENCH_") || line.startsWith("TAVERN_E2E_LLM_MODULE=")) continue;
                if (line.isEmpty() && env.length() == 0) continue;
                env.append(line).append('\n');
            }
            File llm = new File(root, "home/.dsh-tavern/runtime/lib/node_modules/@deepseek-ai/dsh-llm/lib/index.js");
            env.append("TAVERN_E2E_LLM_MODULE=").append(llm.getAbsolutePath()).append('\n');
            env.append("TAVERN_BENCH_TOKEN_MS=24\n");
            env.append("TAVERN_BENCH_PARAGRAPHS=160\n");
            File ext = context.getExternalFilesDir("bench");
            if (ext != null) env.append("TAVERN_BENCH_LOG=").append(new File(ext, "model.log").getAbsolutePath()).append('\n');
            writeText(extra, env.toString());

            File card = new File(root, "home/.dsh-tavern/profile-data/tavern/data/resources/cards/" + CARD_FILE);
            backupOnce(card, new File(backupDir, CARD_FILE));
            writeText(card, benchCardJson());

            synchronized (PerfBenchmark.class) {
                prepared = true;
            }
            log("已写入基准模型与测试卡");
        } catch (Exception e) {
            synchronized (PerfBenchmark.class) {
                prepError = String.valueOf(e);
            }
            log("准备基准配置失败：" + e);
        }
    }

    /** 恢复用户原来的 profile 补丁、extra-env 与测试卡，并清理基准模型模块。 */
    static void restoreProfile(Context context, File root) {
        File backupDir = new File(root, "bench-backup");
        try {
            restoreFile(new File(root, "home/.dsh-tavern/profiles/tavern/cordis.patch.yml"),
                    new File(backupDir, "cordis.patch.yml"));
            restoreFile(new File(root, "extra-env"), new File(backupDir, "extra-env"));
            restoreFile(new File(root, "home/.dsh-tavern/profile-data/tavern/data/resources/cards/" + CARD_FILE),
                    new File(backupDir, CARD_FILE));
        } catch (Exception e) {
            log("恢复基准配置失败：" + e);
        }
        File module = new File(root, "src/tests/e2e/bench-model.mjs");
        if (module.exists()) module.delete();
        String[] left = backupDir.list();
        if (left != null && left.length == 0) backupDir.delete();
    }

    static String applyBenchPatch(String original, String modulePath) {
        String s = original == null ? "" : original;
        int begin = s.indexOf(PATCH_BEGIN);
        int end = s.indexOf(PATCH_END);
        if (begin >= 0 && end > begin) s = s.substring(0, begin) + s.substring(end + PATCH_END.length());
        s = s.replaceAll("(?m)^[ \\t]*\\[[ \\t]*\\][ \\t]*$", "");
        s = removeTopLevelItem(s, "agent-default-model");
        s = s.trim();
        StringBuilder sb = new StringBuilder(s);
        if (sb.length() > 0) sb.append('\n');
        sb.append(PATCH_BEGIN).append('\n');
        sb.append("- id: agent-default-model\n");
        sb.append("  config:\n");
        sb.append("    provider: tavern-bench\n");
        sb.append("    model: fixed\n");
        sb.append("- insert:\n");
        sb.append("    - id: tavern-bench-model\n");
        sb.append("      name: ").append(modulePath).append('\n');
        sb.append(PATCH_END).append('\n');
        return sb.toString();
    }

    private static String removeTopLevelItem(String yaml, String id) {
        String[] lines = yaml.split("\n", -1);
        StringBuilder out = new StringBuilder();
        boolean skipping = false;
        for (String line : lines) {
            if (!skipping) {
                if (line.equals("- id: " + id)) {
                    skipping = true;
                    continue;
                }
                out.append(line).append('\n');
            } else if (line.startsWith("- ")) {
                skipping = false;
                out.append(line).append('\n');
            }
        }
        return out.toString();
    }

    private static String benchCardJson() {
        try {
            JSONObject entry = new JSONObject()
                    .put("id", 1)
                    .put("keys", new JSONArray())
                    .put("comment", "[initvar]初始值")
                    .put("content", "gold: 0")
                    .put("enabled", true)
                    .put("constant", true)
                    .put("insertion_order", 1);
            JSONObject book = new JSONObject()
                    .put("name", "性能基准初始变量")
                    .put("entries", new JSONArray().put(entry));
            JSONObject data = new JSONObject()
                    .put("name", CARD_NAME)
                    .put("description", "DSH Tavern 性能基准固定角色")
                    .put("first_mes", "夜雨落在酒馆的屋檐上，木门被推开。\n\n<StatusPlaceHolderImpl/>")
                    .put("mes_example", "")
                    .put("scenario", "")
                    .put("personality", "")
                    .put("character_book", book)
                    .put("extensions", new JSONObject().put("mvu", new JSONObject()));
            return new JSONObject()
                    .put("spec", "chara_card_v2")
                    .put("spec_version", "2.0")
                    .put("data", data)
                    .toString(2);
        } catch (Exception e) {
            return "{}";
        }
    }

    // ------------------------------------------------------------------ 运行期

    /** 页面加载完成后由 MainActivity 调用；只有基准请求挂起且加载的是本地酒馆页面才启动。 */
    static void startIfReady(Activity activity, WebView web, NativeAppBridge bridge, String loadedUrl) {
        boolean start;
        String error;
        synchronized (PerfBenchmark.class) {
            if (!requested || running || completed) return;
            if (loadedUrl == null || !loadedUrl.contains("127.0.0.1")) return;
            // 重启服务时旧页面可能先触发 onPageFinished：等 TavernService 写好基准配置、
            // 新页面（新地址）加载完成后再启动，避免驱动跑在即将被替换的页面上。
            if (!prepared && prepError == null) return;
            start = true;
            error = prepError;
            if (start) running = true;
        }
        if (!start) return;
        if (error != null) {
            // 配置阶段失败：仍写一份结果，便于 Test Lab 与控制台看到原因。
            JSONObject report = new JSONObject();
            try {
                report.put("status", "error");
                report.put("error", "prepare: " + error);
            } catch (Exception ignored) {
            }
            deliver(activity, report);
            markCompleted();
            restorePrefs(activity);
            Callback cb = callback;
            if (cb != null) cb.onFinished(false, lastSavedPath, report, autoFinish);
            return;
        }
        new PerfBenchmark(activity, web, bridge).begin();
    }

    private final Activity activity;
    private final WebView web;
    private final NativeAppBridge bridge;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final JSONArray nativeSamples = new JSONArray();
    private final long startElapsed = SystemClock.elapsedRealtime();
    private final long startWall = System.currentTimeMillis();
    private boolean finished;
    private int polls;

    private PerfBenchmark(Activity activity, WebView web, NativeAppBridge bridge) {
        this.activity = activity;
        this.web = web;
        this.bridge = bridge;
    }

    private void begin() {
        log("开始驱动页面");
        injectDriver();
        sample();
        main.postDelayed(sampler, SAMPLE_INTERVAL_MS);
        main.postDelayed(poller, POLL_INTERVAL_MS);
        main.postDelayed(watchdog, DRIVER_TIMEOUT_MS);
    }

    private final Runnable sampler = new Runnable() {
        @Override
        public void run() {
            if (finished) return;
            sample();
            main.postDelayed(this, SAMPLE_INTERVAL_MS);
        }
    };

    private final Runnable watchdog = new Runnable() {
        @Override
        public void run() {
            if (finished) return;
            finishWithError("基准超时：页面驱动在 " + (DRIVER_TIMEOUT_MS / 1000) + " 秒内没有完成");
        }
    };

    private final Runnable poller = new Runnable() {
        @Override
        public void run() {
            if (finished) return;
            if (++polls > 960) {
                finishWithError("基准超时：轮询次数超限");
                return;
            }
            try {
                web.evaluateJavascript(
                        "JSON.stringify(window.__dshBench ? {done:!!window.__dshBench.done,phase:window.__dshBench.phase||'',errors:window.__dshBench.errors||[]} : null)",
                        value -> {
                            if (finished) return;
                            String state = unquote(value);
                            if (state == null) {
                                main.postDelayed(poller, POLL_INTERVAL_MS);
                                return;
                            }
                            try {
                                JSONObject st = new JSONObject(state);
                                if (st.optBoolean("done")) {
                                    fetchResult();
                                    return;
                                }
                            } catch (Exception ignored) {
                            }
                            main.postDelayed(poller, POLL_INTERVAL_MS);
                        });
            } catch (Exception e) {
                main.postDelayed(poller, POLL_INTERVAL_MS);
            }
        }
    };

    private void injectDriver() {
        try {
            String js = readAsset(activity, DRIVER_ASSET);
            web.evaluateJavascript(js, null);
        } catch (Exception e) {
            finishWithError("读取驱动脚本失败：" + e);
        }
    }

    private void fetchResult() {
        web.evaluateJavascript("JSON.stringify(window.__dshBench && window.__dshBench.result || null)", value -> {
            if (finished) return;
            String raw = unquote(value);
            if (raw == null || raw.equals("null")) {
                finishWithError("页面没有返回基准结果");
                return;
            }
            JSONObject page;
            try {
                page = new JSONObject(raw);
            } catch (Exception e) {
                finishWithError("基准结果解析失败：" + e);
                return;
            }
            JSONObject report = buildReport(page);
            boolean ok = page.optJSONArray("errors") == null || page.optJSONArray("errors").length() == 0;
            complete(ok, report, ok ? null : "页面驱动报错：" + page.optJSONArray("errors").optString(0));
        });
    }

    private void finishWithError(String message) {
        JSONObject report = buildReport(null);
        try {
            report.put("error", message);
        } catch (Exception ignored) {
        }
        complete(false, report, message);
    }

    private void complete(boolean ok, JSONObject report, String error) {
        if (finished) return;
        finished = true;
        main.removeCallbacks(sampler);
        main.removeCallbacks(poller);
        main.removeCallbacks(watchdog);
        try {
            report.put("status", ok ? "ok" : "error");
            if (error != null) report.put("error", error);
        } catch (Exception ignored) {
        }
        try {
            report.put("summary", summaryText(ok, report));
        } catch (Exception ignored) {
        }
        String path = deliver(activity, report);
        File root = new File(activity.getFilesDir(), "t");
        restoreProfile(activity, root);
        restorePrefs(activity);
        markCompleted();
        log((ok ? "完成" : "未完成") + (path != null ? "，结果：" + path : ""));
        Callback cb = callback;
        if (cb != null) cb.onFinished(ok, path, report, autoFinish);
    }

    private JSONObject buildReport(JSONObject page) {
        JSONObject report = new JSONObject();
        try {
            report.put("bench", "dsh-tavern-apk-bench");
            report.put("version", 1);
            report.put("scenario", 1);
            report.put("startedAt", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSZ", Locale.US).format(new Date(startWall)));
            report.put("durationMs", SystemClock.elapsedRealtime() - startElapsed);
            JSONObject pkg = new JSONObject();
            try {
                android.content.pm.PackageInfo info = activity.getPackageManager()
                        .getPackageInfo(activity.getPackageName(), 0);
                pkg.put("package", activity.getPackageName());
                pkg.put("versionName", info.versionName);
                pkg.put("versionCode", info.versionCode);
            } catch (Exception ignored) {
            }
            report.put("apk", pkg);
            JSONObject device = new JSONObject();
            device.put("model", android.os.Build.MODEL);
            device.put("manufacturer", android.os.Build.MANUFACTURER);
            device.put("sdk", android.os.Build.VERSION.SDK_INT);
            JSONArray abis = new JSONArray();
            for (String abi : android.os.Build.SUPPORTED_ABIS) abis.put(abi);
            device.put("abis", abis);
            report.put("device", device);
            if (page != null) report.put("page", page);
            JSONArray modelLog = readRecentModelLog();
            if (modelLog.length() > 0) report.put("modelLog", modelLog);
            JSONArray nodeLog = readRecentNodeLog();
            if (nodeLog.length() > 0) report.put("nodeLog", nodeLog);
            report.put("native", nativeSamples);
        } catch (Exception e) {
            try {
                report.put("buildError", String.valueOf(e));
            } catch (Exception ignored) {
            }
        }
        return report;
    }

    private String summaryText(boolean ok, JSONObject report) {
        StringBuilder sb = new StringBuilder();
        sb.append(ok ? "基准通过" : "基准未完成").append('\n');
        JSONObject page = report.optJSONObject("page");
        if (page != null) {
            JSONObject stream = page.optJSONObject("stream");
            JSONObject scroll = page.optJSONObject("scroll");
            JSONObject frames = stream != null ? stream.optJSONObject("frames") : null;
            JSONObject scrollFrames = scroll != null ? scroll.optJSONObject("frames") : null;
            JSONObject tasks = stream != null ? stream.optJSONObject("longTasks") : null;
            if (page.has("streamMs")) sb.append("流式耗时 ").append(page.opt("streamMs")).append(" ms\n");
            if (tasks != null) sb.append("流式 TBT ").append(tasks.opt("tbtMs")).append(" ms，最长任务 ")
                    .append(tasks.opt("maxMs")).append(" ms\n");
            if (frames != null) sb.append("流式帧间隔 P95 ").append(frames.opt("p95Ms")).append(" ms\n");
            if (scrollFrames != null) sb.append("滚动帧间隔 P95 ").append(scrollFrames.opt("p95Ms")).append(" ms\n");
        }
        JSONObject last = null;
        for (int i = nativeSamples.length() - 1; i >= 0; i--) {
            last = nativeSamples.optJSONObject(i);
            if (last != null) break;
        }
        if (last != null) {
            if (last.has("memoryUsedMb")) sb.append("主进程 PSS ").append(last.opt("memoryUsedMb")).append(" MB\n");
            JSONObject mem = last.optJSONObject("mem");
            if (mem != null) {
                int unknownPssCount = mem.optInt("unknownPssCount", 0);
                if (unknownPssCount > 0) sb.append("同 UID 进程 PSS 合计不可得（").append(unknownPssCount).append(" 个进程不可读）\n");
                else if (mem.has("totalPssMb")) sb.append("同 UID 进程 PSS 合计 ").append(mem.opt("totalPssMb")).append(" MB\n");
            }
        }
        String error = report.optString("error", "");
        if (!error.isEmpty()) sb.append("原因：").append(error).append('\n');
        return sb.toString().trim();
    }

    private void sample() {
        try {
            JSONObject snap = new JSONObject();
            snap.put("t", SystemClock.elapsedRealtime() - startElapsed);
            String raw = bridge.performanceSnapshot();
            if (raw != null && raw.length() > 2) {
                JSONObject o = new JSONObject(raw);
                Iterator<String> keys = o.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    snap.put(key, o.opt(key));
                }
            }
            snap.put("mem", memorySnapshot());
            nativeSamples.put(snap);
        } catch (Exception e) {
            Log.w(TAG, "sample: " + e);
        }
    }

    private JSONObject memorySnapshot() {
        JSONObject mem = new JSONObject();
        ActivityManager am = (ActivityManager) activity.getSystemService(Context.ACTIVITY_SERVICE);
        try {
            if (am != null) {
                ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(info);
                mem.put("availMb", info.availMem / 1048576L);
                mem.put("totalMb", info.totalMem / 1048576L);
            }
        } catch (Exception ignored) {
        }
        try {
            JSONArray procs = new JSONArray();
            int uid = android.os.Process.myUid();
            File[] dirs = new File("/proc").listFiles();
            long totalPssKb = 0;
            int unknownPssCount = 0;
            if (dirs != null) {
                for (File dir : dirs) {
                    String name = dir.getName();
                    if (!isNumeric(name)) continue;
                    try {
                        String status = readTextLimited(new File(dir, "status"));
                        if (status == null || !hasUid(status, uid)) continue;
                        int pid = Integer.parseInt(name);
                        String cmd = readTextLimited(new File(dir, "cmdline"));
                        cmd = cmd == null ? "" : cmd.replace('\0', ' ').trim();
                        if (am == null) continue;
                        Debug.MemoryInfo[] infos = am.getProcessMemoryInfo(new int[]{pid});
                        if (infos == null || infos.length == 0) continue;
                        int pssKb = infos[0].getTotalPss();
                        if (pssKb > 0) totalPssKb += pssKb;
                        else unknownPssCount++;
                        JSONObject p = new JSONObject();
                        p.put("pid", pid);
                        p.put("name", cmd.isEmpty() ? ("pid-" + pid) : cmd);
                        p.put("pssMb", Math.round(pssKb / 1024.0));
                        procs.put(p);
                    } catch (Exception ignored) {
                    }
                }
            }
            mem.put("processes", procs);
            mem.put("unknownPssCount", unknownPssCount);
            if (unknownPssCount == 0) mem.put("totalPssMb", Math.round(totalPssKb / 1024.0));
        } catch (Exception ignored) {
        }
        return mem;
    }

    private static boolean hasUid(String status, int uid) {
        for (String line : status.split("\n")) {
            if (!line.startsWith("Uid:")) continue;
            String[] parts = line.trim().split("\\s+");
            for (int i = 1; i < parts.length; i++) {
                if (String.valueOf(uid).equals(parts[i])) return true;
            }
            return false;
        }
        return false;
    }

    private static boolean isNumeric(String s) {
        if (s == null || s.isEmpty()) return false;
        for (int i = 0; i < s.length(); i++) {
            if (!Character.isDigit(s.charAt(i))) return false;
        }
        return true;
    }

    // ------------------------------------------------------------------ 结果落盘

    private static volatile String lastSavedPath;

    private static String deliver(Context context, JSONObject report) {
        byte[] bytes;
        try {
            bytes = report.toString(2).getBytes(StandardCharsets.UTF_8);
        } catch (Exception e) {
            bytes = String.valueOf(report).getBytes(StandardCharsets.UTF_8);
        }
        String saved = null;
        Uri uri = outputUri;
        if (uri != null) {
            try {
                if ("file".equals(uri.getScheme())) {
                    File f = new File(uri.getPath());
                    if (f.getParentFile() != null) f.getParentFile().mkdirs();
                    try (OutputStream os = new FileOutputStream(f)) {
                        os.write(bytes);
                    }
                    saved = f.getAbsolutePath();
                } else {
                    try (OutputStream os = context.getContentResolver().openOutputStream(uri, "w")) {
                        if (os != null) {
                            os.write(bytes);
                            saved = uri.toString();
                        }
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "写入测试结果 URI 失败：" + e);
            }
        }
        if (saved == null) {
            try {
                File dir = new File(context.getFilesDir(), "bench");
                dir.mkdirs();
                File f = new File(dir, "bench-" + new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date()) + ".json");
                try (OutputStream os = new FileOutputStream(f)) {
                    os.write(bytes);
                }
                saved = f.getAbsolutePath();
            } catch (Exception e) {
                Log.w(TAG, "写入结果文件失败：" + e);
            }
        }
        // 外部文件目录副本：方便 adb pull / 手动查看，不影响 Test Lab 的 URI 结果。
        try {
            File ext = context.getExternalFilesDir("bench");
            if (ext != null) {
                ext.mkdirs();
                try (OutputStream os = new FileOutputStream(new File(ext, "result.json"))) {
                    os.write(bytes);
                }
            }
        } catch (Exception ignored) {
        }
        lastSavedPath = saved;
        return saved;
    }

    // ------------------------------------------------------------------ 小工具

    private static String unquote(String value) {
        if (value == null || value.equals("null")) return null;
        try {
            return new JSONArray("[" + value + "]").getString(0);
        } catch (Exception e) {
            return value;
        }
    }

    private static void backupOnce(File target, File backup) throws IOException {
        if (backup.exists() || new File(backup.getPath() + ".absent").exists()) return;
        if (target.exists()) copyFile(target, backup);
        else writeText(new File(backup.getPath() + ".absent"), "");
    }

    private static void restoreFile(File target, File backup) throws IOException {
        if (backup.exists()) copyFile(backup, target);
        else if (new File(backup.getPath() + ".absent").exists()) target.delete();
        backup.delete();
        new File(backup.getPath() + ".absent").delete();
    }

    private static void copyFile(File from, File to) throws IOException {
        if (to.getParentFile() != null) to.getParentFile().mkdirs();
        try (InputStream in = new FileInputStream(from); OutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    private static void copyAsset(Context context, String name, File dest) throws IOException {
        if (dest.getParentFile() != null) dest.getParentFile().mkdirs();
        try (InputStream in = context.getAssets().open(name); OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    private static String readAsset(Context context, String name) throws IOException {
        try (InputStream in = context.getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String readText(File file) throws IOException {
        if (!file.exists()) return "";
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    private static String readTextLimited(File file) {
        try {
            if (!file.exists()) return null;
            byte[] buf = new byte[8192];
            int n = 0;
            try (InputStream in = new FileInputStream(file)) {
                int r;
                while (n < buf.length && (r = in.read(buf, n, buf.length - n)) > 0) n += r;
            }
            return new String(buf, 0, n, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    /** 本次运行期间基准模型写下的 [相对起始墙钟毫秒, 行文本]，用来区分请求前耗时与渲染耗时。 */
    private JSONArray readRecentModelLog() {
        JSONArray out = new JSONArray();
        try {
            File ext = activity.getExternalFilesDir("bench");
            File file = ext == null ? null : new File(ext, "model.log");
            if (file == null || !file.exists()) return out;
            long since = startWall - 2000;
            try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(file, "r")) {
                long len = raf.length();
                long from = Math.max(0L, len - 65536L);
                raf.seek(from);
                byte[] buf = new byte[(int) (len - from)];
                raf.readFully(buf);
                for (String line : new String(buf, StandardCharsets.UTF_8).split("\n")) {
                    int sp = line.indexOf(' ');
                    if (sp <= 0) continue;
                    long ts;
                    try {
                        ts = Long.parseLong(line.substring(0, sp));
                    } catch (Exception ignored) {
                        continue;
                    }
                    if (ts < since) continue;
                    JSONArray item = new JSONArray();
                    item.put(ts - startWall);
                    item.put(line.substring(sp + 1));
                    out.put(item);
                    if (out.length() >= 200) break;
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    /** 服务端日志里的酒馆慢提示/装配耗时行：用来把首片前的等待拆到具体阶段。 */
    private JSONArray readRecentNodeLog() {
        JSONArray out = new JSONArray();
        try {
            File file = new File(activity.getFilesDir(), "logs/node.log");
            if (!file.exists()) return out;
            try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(file, "r")) {
                long len = raf.length();
                long from = Math.max(0L, len - 32768L);
                raf.seek(from);
                byte[] buf = new byte[(int) (len - from)];
                raf.readFully(buf);
                for (String line : new String(buf, StandardCharsets.UTF_8).split("\n")) {
                    if (line.isEmpty()) continue;
                    if (!line.contains("dsh-tavern") && !line.contains("耗时") && !line.contains("装配")) continue;
                    out.put(line.length() > 500 ? line.substring(0, 500) : line);
                    if (out.length() >= 60) break;
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    private static void writeText(File file, String text) throws IOException {
        if (file.getParentFile() != null) file.getParentFile().mkdirs();
        Files.write(file.toPath(), text.getBytes(StandardCharsets.UTF_8));
    }
}
