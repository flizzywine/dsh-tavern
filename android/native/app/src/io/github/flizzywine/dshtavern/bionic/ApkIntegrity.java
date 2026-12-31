package io.github.flizzywine.dshtavern.bionic;

import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.ServiceInfo;
import android.content.pm.Signature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * APK 完整性与官方签名双端校验器（Java 侧直读 + PackageManager + Manifest 组件清单，并与 Node 侧直读结果交叉汇总）。
 *
 * 1. Java 侧：核对包名、PackageManager 签名、直接按二进制解析 APK Signing Block（v2/v3/v3.1）与 Central Directory、
 *    校验单 DEX 结构与 Manifest 组件白名单（防广告 SDK 注入与 PMS Hook 去签）。
 * 2. Node 侧：独立子进程通过 /proc/<ppid>/maps 定位真实 APK 并直读签名块与 DEX 列表，通过 DSH_NATIVE_EVENT 回传，
 *    与 Java 侧结果交叉比对，进一步对抗 Java 层去签工具。
 * 3. 本地调试版（debuggable=true）与官方版均保留客观状态，不跳过任何弹窗提醒。
 */
final class ApkIntegrity {
    static final String OFFICIAL_RELEASES_URL = AboutDialog.REPO_URL + "/releases";

    // 官方包名分段拼接，避免被简单字符串批量替换工具直接定位。
    private static final String[] PKG_PARTS = {"io", "github", "flizzywine", "dshtavern", "bionic"};

    // 官方发布证书 SHA-256（32 字节与 0x5A 异或存储，运行时还原为 64 位小写 hex）。
    private static final int SIGNER_XOR_MASK = 0x5A;
    private static final int[] SIGNER_MASKED_BYTES = {
            0x2E, 0xCC, 0xF9, 0xF9, 0x67, 0x34, 0x01, 0x86,
            0x58, 0x48, 0x21, 0x21, 0xCD, 0x55, 0xD7, 0x25,
            0xE7, 0xA1, 0xFF, 0xA4, 0xC6, 0xD2, 0x97, 0x63,
            0x7B, 0x81, 0x84, 0x22, 0xE9, 0xF9, 0x7D, 0xAD
    };

    private static final byte[] APK_SIG_BLOCK_MAGIC = "APK Sig Block 42".getBytes(StandardCharsets.US_ASCII);
    private static final int APK_SIG_V2_ID = 0x7109871a;
    private static final int APK_SIG_V3_ID = 0xf05368c0;
    private static final int APK_SIG_V31_ID = 0x1b93ad61;
    private static final int ZIP_EOCD_SIG = 0x06054b50;
    private static final int ZIP_CD_SIG = 0x02014b50;
    private static final int MAX_SIG_BLOCK_BYTES = 32 * 1024 * 1024;
    private static final int MAX_CD_BYTES = 32 * 1024 * 1024;

    private static final Pattern TOP_DEX_PATTERN = Pattern.compile("^classes\\d*\\.dex$");
    private static final Pattern V1_CERT_PATTERN = Pattern.compile("^META-INF/[^/]+\\.(RSA|DSA|EC)$", Pattern.CASE_INSENSITIVE);

    private static final Set<String> ALLOWED_ACTIVITIES = Collections.singleton(officialPackageName() + ".MainActivity");
    private static final Set<String> ALLOWED_SERVICES = Collections.singleton(officialPackageName() + ".TavernService");
    private static final Set<String> ALLOWED_RECEIVERS = Collections.singleton(officialPackageName() + ".UpdatedReceiver");
    private static final Set<String> ALLOWED_PROVIDERS = Collections.emptySet();

    // 原因码（用于去重、单测和双语文案映射）
    static final String REASON_PACKAGE_MISMATCH = "PACKAGE_MISMATCH";
    static final String REASON_PM_SIGNER_MISMATCH = "PM_SIGNER_MISMATCH";
    static final String REASON_PM_SIGNER_UNREADABLE = "PM_SIGNER_UNREADABLE";
    static final String REASON_APK_FILE_UNREADABLE = "APK_FILE_UNREADABLE";
    static final String REASON_APK_SIGNER_MISSING = "APK_SIGNER_MISSING";
    static final String REASON_APK_SIGNER_MISMATCH = "APK_SIGNER_MISMATCH";
    static final String REASON_EXTRA_DEX = "EXTRA_DEX";
    static final String REASON_EXTRA_COMPONENT = "EXTRA_COMPONENT";
    static final String REASON_DEBUGGABLE_BUILD = "DEBUGGABLE_BUILD";
    static final String REASON_REMOTE_SIGNER_MISMATCH = "REMOTE_SIGNER_MISMATCH";
    static final String REASON_NODE_APK_UNREADABLE = "NODE_APK_UNREADABLE";
    static final String REASON_NODE_SIGNER_MISSING = "NODE_SIGNER_MISSING";
    static final String REASON_NODE_SIGNER_MISMATCH = "NODE_SIGNER_MISMATCH";
    static final String REASON_NODE_EXTRA_DEX = "NODE_EXTRA_DEX";
    static final String REASON_NODE_APK_PATH_MISMATCH = "NODE_APK_PATH_MISMATCH";
    static final String REASON_CROSS_CHECK_MISMATCH = "CROSS_CHECK_MISMATCH";

    static String officialPackageName() {
        return String.join(".", PKG_PARTS);
    }

    static String expectedOfficialSigner() {
        StringBuilder sb = new StringBuilder(SIGNER_MASKED_BYTES.length * 2);
        for (int masked : SIGNER_MASKED_BYTES) {
            int b = (masked ^ SIGNER_XOR_MASK) & 0xFF;
            sb.append(Character.forDigit((b >>> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    /** 直接解析 APK 物理文件（绕过 PackageManager Hook）得到的结果。 */
    static final class ApkFileInspection {
        final boolean readable;
        final String error;
        final List<String> v2v3Signers;
        final List<String> v1Signers;
        final List<String> dexEntries;
        final List<String> extraDex;
        final boolean hasSigningBlock;

        ApkFileInspection(boolean readable, String error, List<String> v2v3Signers, List<String> v1Signers,
                          List<String> dexEntries, List<String> extraDex, boolean hasSigningBlock) {
            this.readable = readable;
            this.error = error;
            this.v2v3Signers = Collections.unmodifiableList(new ArrayList<>(v2v3Signers));
            this.v1Signers = Collections.unmodifiableList(new ArrayList<>(v1Signers));
            this.dexEntries = Collections.unmodifiableList(new ArrayList<>(dexEntries));
            this.extraDex = Collections.unmodifiableList(new ArrayList<>(extraDex));
            this.hasSigningBlock = hasSigningBlock;
        }

        List<String> allSigners() {
            Set<String> merged = new LinkedHashSet<>(v2v3Signers);
            merged.addAll(v1Signers);
            return new ArrayList<>(merged);
        }

        boolean signerMatches(String expectedHex) {
            String want = normalizeHex(expectedHex);
            if (!readable || want.isEmpty()) return false;
            // 官方 APK 必含 v2/v3 签名块；若存在 v1 证书也必须与官方一致。
            if (v2v3Signers.isEmpty()) return false;
            for (String s : v2v3Signers) {
                if (!want.equals(normalizeHex(s))) return false;
            }
            for (String s : v1Signers) {
                if (!want.equals(normalizeHex(s))) return false;
            }
            return true;
        }
    }

    /** 汇总后的双端校验报告（不可变快照）。 */
    static final class Report {
        final int revision;
        final boolean javaChecked;
        final boolean nodeChecked;
        final boolean javaTampered;
        final boolean nodeTampered;
        final boolean remoteMismatch;
        final boolean debuggable;
        final String packageName;
        final String javaApkPath;
        final String nodeApkPath;
        final List<String> pmSigners;
        final List<String> apkFileSigners;
        final List<String> nodeSigners;
        final List<String> extraDex;
        final List<String> extraComponents;
        final List<String> reasons;

        Report(int revision, boolean javaChecked, boolean nodeChecked, boolean javaTampered, boolean nodeTampered,
               boolean remoteMismatch, boolean debuggable, String packageName, String javaApkPath, String nodeApkPath,
               List<String> pmSigners, List<String> apkFileSigners, List<String> nodeSigners,
               List<String> extraDex, List<String> extraComponents, List<String> reasons) {
            this.revision = revision;
            this.javaChecked = javaChecked;
            this.nodeChecked = nodeChecked;
            this.javaTampered = javaTampered;
            this.nodeTampered = nodeTampered;
            this.remoteMismatch = remoteMismatch;
            this.debuggable = debuggable;
            this.packageName = packageName == null ? "" : packageName;
            this.javaApkPath = javaApkPath == null ? "" : javaApkPath;
            this.nodeApkPath = nodeApkPath == null ? "" : nodeApkPath;
            this.pmSigners = Collections.unmodifiableList(new ArrayList<>(pmSigners));
            this.apkFileSigners = Collections.unmodifiableList(new ArrayList<>(apkFileSigners));
            this.nodeSigners = Collections.unmodifiableList(new ArrayList<>(nodeSigners));
            this.extraDex = Collections.unmodifiableList(new ArrayList<>(extraDex));
            this.extraComponents = Collections.unmodifiableList(new ArrayList<>(extraComponents));
            this.reasons = Collections.unmodifiableList(new ArrayList<>(reasons));
        }

        /** 是否存在非官方签名、二次打包篡改、调试构建或双端不一致。 */
        boolean isUnofficial() {
            return javaTampered || nodeTampered || remoteMismatch || debuggable || !reasons.isEmpty();
        }

        /** 用于判断本进程是否需要升级/重新弹出警示框的指纹（仅在状态变化或出现新异常项时变化）。 */
        String alertKey() {
            if (!isUnofficial()) return "official";
            return "unofficial:" + String.join(",", reasons);
        }

        String primaryDetectedSigner() {
            if (!nodeSigners.isEmpty()) return nodeSigners.get(0);
            if (!apkFileSigners.isEmpty()) return apkFileSigners.get(0);
            if (!pmSigners.isEmpty()) return pmSigners.get(0);
            return "";
        }

        String shortSignerSummary(boolean english) {
            String detected = primaryDetectedSigner();
            if (detected.isEmpty()) return english ? "Unavailable" : "无法读取";
            String shortHex = detected.length() > 16 ? detected.substring(0, 16) + "…" : detected;
            boolean match = expectedOfficialSigner().equals(normalizeHex(detected));
            if (english) return shortHex + (match ? " (Matches Official)" : " (Non-Official)");
            return shortHex + (match ? "（与官方一致）" : "（非官方签名）");
        }

        String detailText(boolean english) {
            StringBuilder sb = new StringBuilder();
            String official = expectedOfficialSigner();
            String officialShort = official.substring(0, 16) + "…" + official.substring(official.length() - 8);
            sb.append(english ? "Status: " : "校验状态：")
                    .append(isUnofficial()
                            ? (english ? "UNOFFICIAL / MODIFIED BUILD" : "非官方签名 / 疑似被二次打包或修改")
                            : (english ? "OFFICIAL SIGNATURE VERIFIED" : "官方签名校验通过"))
                    .append('\n');
            sb.append(english ? "Dual-Side Check: " : "双端校验进度：")
                    .append("Java ").append(javaChecked ? (javaTampered ? "✗" : "✓") : "…")
                    .append(" / Node ").append(nodeChecked ? (nodeTampered ? "✗" : "✓") : (english ? "Pending" : "待完成"))
                    .append('\n');
            sb.append(english ? "Package: " : "当前包名：").append(packageName.isEmpty() ? "-" : packageName).append('\n');
            sb.append(english ? "Official Cert SHA-256: " : "官方证书指纹：").append(officialShort).append('\n');
            sb.append(english ? "Current Cert (Java PM): " : "Java 接口签名：").append(formatSigners(pmSigners, english)).append('\n');
            sb.append(english ? "Current Cert (Java APK): " : "Java 直读 APK：").append(formatSigners(apkFileSigners, english)).append('\n');
            if (nodeChecked) {
                sb.append(english ? "Current Cert (Node APK): " : "Node 直读 APK：").append(formatSigners(nodeSigners, english)).append('\n');
            }
            if (!reasons.isEmpty()) {
                sb.append('\n').append(english ? "Findings:" : "命中异常项：").append('\n');
                for (String code : reasons) {
                    sb.append("• ").append(describeReason(code, english)).append('\n');
                }
            }
            if (!extraDex.isEmpty()) {
                sb.append(english ? "• Extra DEX entries: " : "• 发现额外 DEX：").append(String.join(", ", extraDex)).append('\n');
            }
            if (!extraComponents.isEmpty()) {
                int limit = Math.min(extraComponents.size(), 8);
                sb.append(english ? "• Non-official components: " : "• 发现非官方声明组件：")
                        .append(String.join(", ", extraComponents.subList(0, limit)));
                if (extraComponents.size() > limit) {
                    sb.append(english ? " (+" + (extraComponents.size() - limit) + " more)"
                            : "（等共 " + extraComponents.size() + " 项）");
                }
                sb.append('\n');
            }
            if (debuggable) {
                sb.append(english
                        ? "• Note: This APK has debuggable=true enabled (expected only if you compiled it yourself from source).\n"
                        : "• 说明：当前安装包开启了 debuggable=true（仅在您本人从源码自编译调试时属正常现象）。\n");
            }
            return sb.toString().trim();
        }
    }

    static String describeReason(String code, boolean english) {
        if (REASON_PACKAGE_MISMATCH.equals(code)) {
            return english ? "Package name does not match the official release." : "应用包名与官方版本不一致。";
        }
        if (REASON_PM_SIGNER_MISMATCH.equals(code)) {
            return english ? "System PackageManager certificate does not match the official signing key." : "系统接口返回的签名证书与官方发布证书不一致。";
        }
        if (REASON_PM_SIGNER_UNREADABLE.equals(code)) {
            return english ? "Unable to verify signing certificate via PackageManager." : "无法通过系统接口读取签名证书。";
        }
        if (REASON_APK_FILE_UNREADABLE.equals(code)) {
            return english ? "Unable to inspect the installed APK file directly (Java side)." : "Java 侧无法直接读取安装包文件。";
        }
        if (REASON_APK_SIGNER_MISSING.equals(code)) {
            return english ? "APK file is missing a valid v2/v3 signing block (Java side)." : "安装包缺少有效的 APK v2/v3 签名块（Java 直读）。";
        }
        if (REASON_APK_SIGNER_MISMATCH.equals(code)) {
            return english ? "Direct APK file signature does not match the official release key (Java side)." : "直读安装包文件的签名证书与官方不一致（Java 直读）。";
        }
        if (REASON_EXTRA_DEX.equals(code)) {
            return english ? "Extra DEX files detected inside APK (commonly injected by ad SDK repackagers)." : "检测到安装包内存在额外 DEX 文件（常见于二次打包注入广告 SDK）。";
        }
        if (REASON_EXTRA_COMPONENT.equals(code)) {
            return english ? "Non-official Android components detected in Manifest (possible injected ad screens/services)." : "检测到清单中存在非官方组件（可能被植入广告页、后台服务或推广组件）。";
        }
        if (REASON_DEBUGGABLE_BUILD.equals(code)) {
            return english ? "Build has debuggable=true enabled (not an official release build)." : "当前为调试构建（debuggable=true），非官方正式发布包。";
        }
        if (REASON_REMOTE_SIGNER_MISMATCH.equals(code)) {
            return english ? "Installed signature does not match the official release feed signer." : "当前签名与官方线上发布清单（latest.json）中的发布证书不一致。";
        }
        if (REASON_NODE_APK_UNREADABLE.equals(code)) {
            return english ? "Node runtime failed to inspect the installed APK file." : "Node 独立进程未能读取安装包文件。";
        }
        if (REASON_NODE_SIGNER_MISSING.equals(code)) {
            return english ? "Node direct APK scan found no valid v2/v3 signature block." : "Node 独立直读未发现有效 APK v2/v3 签名块。";
        }
        if (REASON_NODE_SIGNER_MISMATCH.equals(code)) {
            return english ? "Node direct APK scan found a non-official signing certificate." : "Node 独立直读发现签名证书与官方不一致。";
        }
        if (REASON_NODE_EXTRA_DEX.equals(code)) {
            return english ? "Node direct APK scan detected extra DEX files." : "Node 独立直读检测到额外 DEX 文件。";
        }
        if (REASON_NODE_APK_PATH_MISMATCH.equals(code)) {
            return english ? "APK path reported by Java differs from the process memory map (possible repackaging hook)." : "Java 传入的安装包路径与进程真实映射的 APK 路径不一致（疑似存在去签/路径劫持）。";
        }
        if (REASON_CROSS_CHECK_MISMATCH.equals(code)) {
            return english ? "Java and Node verification results disagree (strong indicator of signature bypass / PMS hook)." : "Java 侧与 Node 独立直读校验结论冲突（高度疑似存在一键去签或签名校验 Hook）。";
        }
        return code;
    }

    private static String formatSigners(List<String> signers, boolean english) {
        if (signers == null || signers.isEmpty()) return english ? "None" : "无";
        List<String> parts = new ArrayList<>(signers.size());
        for (String s : signers) {
            parts.add(s.length() > 16 ? s.substring(0, 16) + "…" + s.substring(s.length() - 8) : s);
        }
        return String.join(", ", parts);
    }

    // ---------------------------------------------------------------- 全局双端状态聚合

    private static final Object LOCK = new Object();
    private static int revisionCounter = 0;
    private static boolean gJavaChecked = false;
    private static boolean gNodeChecked = false;
    private static boolean gJavaTampered = false;
    private static boolean gNodeTampered = false;
    private static boolean gRemoteMismatch = false;
    private static boolean gDebuggable = false;
    private static String gPackageName = "";
    private static String gJavaApkPath = "";
    private static String gNodeApkPath = "";
    private static List<String> gPmSigners = Collections.emptyList();
    private static List<String> gApkFileSigners = Collections.emptyList();
    private static List<String> gNodeSigners = Collections.emptyList();
    private static final Set<String> gExtraDex = new LinkedHashSet<>();
    private static final Set<String> gExtraComponents = new LinkedHashSet<>();
    private static final Set<String> gJavaReasons = new LinkedHashSet<>();
    private static final Set<String> gNodeReasons = new LinkedHashSet<>();
    private static final Set<String> gRemoteReasons = new LinkedHashSet<>();
    private static volatile Report latestReport = buildReportLocked();

    private static Report buildReportLocked() {
        Set<String> allReasons = new LinkedHashSet<>();
        allReasons.addAll(gJavaReasons);
        allReasons.addAll(gNodeReasons);
        allReasons.addAll(gRemoteReasons);
        // 双端冲突检测：Java 侧认为无篡改（含非 debuggable），但 Node 独立直读检出异常 → 高度疑似 Java 层一键去签 Hook
        if (gJavaChecked && gNodeChecked && !gJavaTampered && gNodeTampered) {
            allReasons.add(REASON_CROSS_CHECK_MISMATCH);
        }
        return new Report(
                revisionCounter,
                gJavaChecked,
                gNodeChecked,
                gJavaTampered,
                gNodeTampered,
                gRemoteMismatch,
                gDebuggable,
                gPackageName,
                gJavaApkPath,
                gNodeApkPath,
                gPmSigners,
                gApkFileSigners,
                gNodeSigners,
                new ArrayList<>(gExtraDex),
                new ArrayList<>(gExtraComponents),
                new ArrayList<>(allReasons)
        );
    }

    static Report currentReport() {
        return latestReport;
    }

    /** 仅测试用：重置全局静态聚合状态。 */
    static void resetForTest() {
        synchronized (LOCK) {
            revisionCounter = 0;
            gJavaChecked = false;
            gNodeChecked = false;
            gJavaTampered = false;
            gNodeTampered = false;
            gRemoteMismatch = false;
            gDebuggable = false;
            gPackageName = "";
            gJavaApkPath = "";
            gNodeApkPath = "";
            gPmSigners = Collections.emptyList();
            gApkFileSigners = Collections.emptyList();
            gNodeSigners = Collections.emptyList();
            gExtraDex.clear();
            gExtraComponents.clear();
            gJavaReasons.clear();
            gNodeReasons.clear();
            gRemoteReasons.clear();
            latestReport = buildReportLocked();
        }
    }

    /** 执行 Java 侧全量本地校验（包名 + PackageManager 签名 + APK 文件直读 + Manifest 组件白名单），结果写入全局快照。 */
    static Report verifyLocal(Context context) {
        String expectedSigner = expectedOfficialSigner();
        String expectedPkg = officialPackageName();
        String pkg = "";
        String apkPath = "";
        boolean debuggable = false;
        List<String> pmSigners = new ArrayList<>();
        List<String> apkFileSigners = new ArrayList<>();
        List<String> extraDex = new ArrayList<>();
        List<String> extraComponents = new ArrayList<>();
        Set<String> reasons = new LinkedHashSet<>();

        try {
            pkg = context.getPackageName();
            if (!expectedPkg.equals(pkg)) {
                reasons.add(REASON_PACKAGE_MISMATCH);
            }
            ApplicationInfo ai = context.getApplicationInfo();
            if (ai != null) {
                apkPath = ai.sourceDir == null ? "" : ai.sourceDir;
                debuggable = (ai.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
                if (debuggable) {
                    reasons.add(REASON_DEBUGGABLE_BUILD);
                }
            }
            PackageManager pm = context.getPackageManager();
            // 1) PackageManager 签名证书检查
            try {
                PackageInfo sigInfo = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                Signature[] raw = sigInfo.signingInfo == null ? null : sigInfo.signingInfo.getApkContentsSigners();
                if (raw == null || raw.length == 0) {
                    reasons.add(REASON_PM_SIGNER_UNREADABLE);
                } else {
                    for (Signature s : raw) {
                        pmSigners.add(sha256Hex(s.toByteArray()));
                    }
                    if (pmSigners.size() != 1 || !expectedSigner.equals(pmSigners.get(0))) {
                        reasons.add(REASON_PM_SIGNER_MISMATCH);
                    }
                }
            } catch (Exception e) {
                reasons.add(REASON_PM_SIGNER_UNREADABLE);
            }

            // 2) 直接读取 APK 文件（解析 Signing Block v2/v3 + Central Directory）
            if (apkPath.isEmpty()) {
                reasons.add(REASON_APK_FILE_UNREADABLE);
            } else {
                ApkFileInspection fileCheck = inspectApkFile(new File(apkPath));
                apkFileSigners.addAll(fileCheck.allSigners());
                extraDex.addAll(fileCheck.extraDex);
                if (!fileCheck.readable) {
                    reasons.add(REASON_APK_FILE_UNREADABLE);
                } else {
                    if (fileCheck.v2v3Signers.isEmpty()) {
                        reasons.add(REASON_APK_SIGNER_MISSING);
                    } else if (!fileCheck.signerMatches(expectedSigner)) {
                        reasons.add(REASON_APK_SIGNER_MISMATCH);
                    }
                    if (!fileCheck.extraDex.isEmpty()) {
                        reasons.add(REASON_EXTRA_DEX);
                    }
                }
            }

            // 3) Manifest 组件白名单检查（捕获二次打包注入的广告页/后台服务/初始化 Provider）
            try {
                int flags = PackageManager.GET_ACTIVITIES
                        | PackageManager.GET_SERVICES
                        | PackageManager.GET_RECEIVERS
                        | PackageManager.GET_PROVIDERS
                        | PackageManager.MATCH_DISABLED_COMPONENTS;
                PackageInfo compInfo = pm.getPackageInfo(pkg, flags);
                List<String> unexpected = findUnexpectedComponents(
                        namesOf(compInfo.activities),
                        namesOf(compInfo.services),
                        namesOf(compInfo.receivers),
                        namesOf(compInfo.providers)
                );
                if (!unexpected.isEmpty()) {
                    extraComponents.addAll(unexpected);
                    reasons.add(REASON_EXTRA_COMPONENT);
                }
            } catch (Exception ignored) {
            }
        } catch (Exception e) {
            reasons.add(REASON_APK_FILE_UNREADABLE);
        }

        boolean tampered = false;
        for (String r : reasons) {
            if (!REASON_DEBUGGABLE_BUILD.equals(r)) {
                tampered = true;
                break;
            }
        }
        return recordJavaResult(pkg, apkPath, debuggable, tampered, pmSigners, apkFileSigners, extraDex, extraComponents, reasons);
    }

    static Report recordJavaResult(String pkg, String apkPath, boolean debuggable, boolean tampered,
                                   List<String> pmSigners, List<String> apkFileSigners,
                                   List<String> extraDex, List<String> extraComponents,
                                   Collection<String> reasons) {
        synchronized (LOCK) {
            gJavaChecked = true;
            gPackageName = pkg == null ? "" : pkg;
            gJavaApkPath = apkPath == null ? "" : apkPath;
            gDebuggable = debuggable;
            gJavaTampered = tampered;
            gPmSigners = pmSigners == null ? Collections.emptyList() : new ArrayList<>(pmSigners);
            gApkFileSigners = apkFileSigners == null ? Collections.emptyList() : new ArrayList<>(apkFileSigners);
            gExtraDex.addAll(extraDex == null ? Collections.emptyList() : extraDex);
            gExtraComponents.clear();
            if (extraComponents != null) gExtraComponents.addAll(extraComponents);
            gJavaReasons.clear();
            if (reasons != null) gJavaReasons.addAll(reasons);
            revisionCounter++;
            latestReport = buildReportLocked();
            return latestReport;
        }
    }

    /** 合并 Node 侧通过 DSH_NATIVE_EVENT 发回的独立直读校验结果。 */
    static Report mergeNodeEvent(JSONObject ev) {
        if (ev == null) return latestReport;
        return mergeNodeResult(
                ev.optBoolean("ok", false),
                ev.optString("apkPath", ""),
                ev.optBoolean("pathMismatch", false),
                jsonStringList(ev.optJSONArray("signers")),
                jsonStringList(ev.optJSONArray("extraDex")),
                jsonStringList(ev.optJSONArray("reasons"))
        );
    }

    /** 纯 Java 参数版本，供 mergeNodeEvent 与纯 JVM 单元测试复用。 */
    static Report mergeNodeResult(boolean ok, String apkPath, boolean pathMismatch,
                                  List<String> signers, List<String> extraDex, List<String> reasons) {
        List<String> safeSigners = signers == null ? Collections.emptyList() : new ArrayList<>(signers);
        List<String> safeExtraDex = extraDex == null ? Collections.emptyList() : new ArrayList<>(extraDex);
        List<String> safeReasons = reasons == null ? Collections.emptyList() : new ArrayList<>(reasons);

        // Java 侧再独立复核一次 Node 报回的签名列表，防止 event 中仅改了 ok=true 却没改 signers
        String expectedSigner = expectedOfficialSigner();
        Set<String> normalizedReasons = new LinkedHashSet<>(safeReasons);
        if (pathMismatch) normalizedReasons.add(REASON_NODE_APK_PATH_MISMATCH);
        if (!safeExtraDex.isEmpty()) normalizedReasons.add(REASON_NODE_EXTRA_DEX);
        if (safeSigners.isEmpty()) {
            if (!normalizedReasons.contains(REASON_NODE_APK_UNREADABLE)) {
                normalizedReasons.add(REASON_NODE_SIGNER_MISSING);
            }
        } else {
            for (String s : safeSigners) {
                if (!expectedSigner.equals(normalizeHex(s))) {
                    normalizedReasons.add(REASON_NODE_SIGNER_MISMATCH);
                    break;
                }
            }
        }
        boolean nodeTampered = !ok || !normalizedReasons.isEmpty();

        synchronized (LOCK) {
            gNodeChecked = true;
            gNodeTampered = nodeTampered;
            gNodeApkPath = apkPath == null ? "" : apkPath;
            gNodeSigners = safeSigners;
            gExtraDex.addAll(safeExtraDex);
            gNodeReasons.clear();
            gNodeReasons.addAll(normalizedReasons);
            revisionCounter++;
            latestReport = buildReportLocked();
            return latestReport;
        }
    }

    /** 合并线上发布清单（latest.json）的签名比对结果。 */
    static Report recordRemoteSignerCheck(String remoteSignerHex, String localSignerHex) {
        String want = normalizeHex(remoteSignerHex);
        String actual = normalizeHex(localSignerHex);
        if (want.isEmpty()) return latestReport;
        boolean mismatch = actual.isEmpty() || !want.equals(actual);
        synchronized (LOCK) {
            boolean changed = (gRemoteMismatch != mismatch);
            gRemoteMismatch = mismatch;
            gRemoteReasons.clear();
            if (mismatch) gRemoteReasons.add(REASON_REMOTE_SIGNER_MISMATCH);
            if (changed) {
                revisionCounter++;
                latestReport = buildReportLocked();
            }
            return latestReport;
        }
    }

    // ---------------------------------------------------------------- 纯 JVM 可测核心解析器

    static List<String> findUnexpectedComponents(List<String> activities, List<String> services,
                                                 List<String> receivers, List<String> providers) {
        List<String> out = new ArrayList<>();
        collectUnexpected(activities, ALLOWED_ACTIVITIES, "activity", out);
        collectUnexpected(services, ALLOWED_SERVICES, "service", out);
        collectUnexpected(receivers, ALLOWED_RECEIVERS, "receiver", out);
        collectUnexpected(providers, ALLOWED_PROVIDERS, "provider", out);
        return out;
    }

    private static void collectUnexpected(List<String> actual, Set<String> allowed, String kind, List<String> out) {
        if (actual == null) return;
        for (String name : actual) {
            if (name == null || name.isEmpty()) continue;
            if (!allowed.contains(name)) {
                out.add(kind + ":" + name);
            }
        }
    }

    private static List<String> namesOf(ActivityInfo[] items) {
        if (items == null) return Collections.emptyList();
        List<String> out = new ArrayList<>(items.length);
        for (ActivityInfo item : items) if (item != null && item.name != null) out.add(item.name);
        return out;
    }

    private static List<String> namesOf(ServiceInfo[] items) {
        if (items == null) return Collections.emptyList();
        List<String> out = new ArrayList<>(items.length);
        for (ServiceInfo item : items) if (item != null && item.name != null) out.add(item.name);
        return out;
    }

    private static List<String> namesOf(ProviderInfo[] items) {
        if (items == null) return Collections.emptyList();
        List<String> out = new ArrayList<>(items.length);
        for (ProviderInfo item : items) if (item != null && item.name != null) out.add(item.name);
        return out;
    }

    /**
     * 直接读取 APK 物理文件：解析 EOCD → Central Directory（DEX 列表 & v1 证书路径）→ APK Signing Block（v2/v3/v3.1）。
     * 只随机读取文件尾部与目录区，对 500MB+ APK 仅需数毫秒。
     */
    static ApkFileInspection inspectApkFile(File apkFile) {
        if (apkFile == null || !apkFile.isFile()) {
            return new ApkFileInspection(false, "apk file missing", Collections.emptyList(),
                    Collections.emptyList(), Collections.emptyList(), Collections.emptyList(), false);
        }
        Set<String> v2v3Signers = new LinkedHashSet<>();
        Set<String> v1Signers = new LinkedHashSet<>();
        List<String> dexEntries = new ArrayList<>();
        List<String> extraDex = new ArrayList<>();
        List<String> v1Entries = new ArrayList<>();
        boolean hasSigningBlock = false;

        try (RandomAccessFile raf = new RandomAccessFile(apkFile, "r")) {
            long fileSize = raf.length();
            if (fileSize < 22) {
                return new ApkFileInspection(false, "apk too small", Collections.emptyList(),
                        Collections.emptyList(), Collections.emptyList(), Collections.emptyList(), false);
            }
            long[] cdInfo = findCentralDirectory(raf, fileSize);
            if (cdInfo == null) {
                return new ApkFileInspection(false, "zip eocd not found", Collections.emptyList(),
                        Collections.emptyList(), Collections.emptyList(), Collections.emptyList(), false);
            }
            long cdOffset = cdInfo[0];
            long cdSize = cdInfo[1];
            if (cdOffset < 0 || cdSize < 0 || cdSize > MAX_CD_BYTES || cdOffset + cdSize > fileSize) {
                return new ApkFileInspection(false, "invalid central directory bounds", Collections.emptyList(),
                        Collections.emptyList(), Collections.emptyList(), Collections.emptyList(), false);
            }

            // 1) 解析 Central Directory，提取顶层 DEX 与 v1 证书文件名
            byte[] cdBytes = new byte[(int) cdSize];
            raf.seek(cdOffset);
            raf.readFully(cdBytes);
            parseCentralDirectory(cdBytes, dexEntries, extraDex, v1Entries);

            // 2) 解析 APK Signing Block（v2 / v3 / v3.1）
            byte[] sigBlock = readApkSigningBlock(raf, cdOffset);
            if (sigBlock != null) {
                hasSigningBlock = true;
                parseApkSigningBlockSigners(sigBlock, v2v3Signers);
            }
        } catch (Exception e) {
            return new ApkFileInspection(false, String.valueOf(e.getMessage()), Collections.emptyList(),
                    Collections.emptyList(), Collections.emptyList(), Collections.emptyList(), false);
        }

        // 3) 若存在 v1 签名块（META-INF/*.RSA|DSA|EC），一并提取其 X.509 证书指纹做交叉核验
        if (!v1Entries.isEmpty()) {
            extractV1Signers(apkFile, v1Entries, v1Signers);
        }

        return new ApkFileInspection(true, null, new ArrayList<>(v2v3Signers), new ArrayList<>(v1Signers),
                dexEntries, extraDex, hasSigningBlock);
    }

    private static long[] findCentralDirectory(RandomAccessFile raf, long fileSize) throws IOException {
        int maxScan = (int) Math.min(fileSize, 22 + 65535);
        byte[] tail = new byte[maxScan];
        long tailStart = fileSize - maxScan;
        raf.seek(tailStart);
        raf.readFully(tail);
        ByteBuffer bb = ByteBuffer.wrap(tail).order(ByteOrder.LITTLE_ENDIAN);
        for (int pos = maxScan - 22; pos >= 0; pos--) {
            if (bb.getInt(pos) == ZIP_EOCD_SIG) {
                int commentLen = bb.getShort(pos + 20) & 0xFFFF;
                if (pos + 22 + commentLen == maxScan) {
                    long cdSize = bb.getInt(pos + 12) & 0xFFFFFFFFL;
                    long cdOffset = bb.getInt(pos + 16) & 0xFFFFFFFFL;
                    // ZIP64 兜底（若 cdOffset/cdSize 为 0xFFFFFFFF）
                    if ((cdOffset == 0xFFFFFFFFL || cdSize == 0xFFFFFFFFL) && pos >= 20) {
                        int locPos = pos - 20;
                        if (bb.getInt(locPos) == 0x07064b50) {
                            long zip64EocdOffset = bb.getLong(locPos + 8);
                            if (zip64EocdOffset >= 0 && zip64EocdOffset + 56 <= fileSize) {
                                byte[] z64 = new byte[56];
                                raf.seek(zip64EocdOffset);
                                raf.readFully(z64);
                                ByteBuffer zbb = ByteBuffer.wrap(z64).order(ByteOrder.LITTLE_ENDIAN);
                                if (zbb.getInt(0) == 0x06064b50) {
                                    cdSize = zbb.getLong(40);
                                    cdOffset = zbb.getLong(48);
                                }
                            }
                        }
                    }
                    return new long[]{cdOffset, cdSize};
                }
            }
        }
        return null;
    }

    private static void parseCentralDirectory(byte[] cdBytes, List<String> dexEntries,
                                              List<String> extraDex, List<String> v1Entries) {
        ByteBuffer bb = ByteBuffer.wrap(cdBytes).order(ByteOrder.LITTLE_ENDIAN);
        int pos = 0;
        int len = cdBytes.length;
        while (pos + 46 <= len) {
            if (bb.getInt(pos) != ZIP_CD_SIG) break;
            int nameLen = bb.getShort(pos + 28) & 0xFFFF;
            int extraLen = bb.getShort(pos + 30) & 0xFFFF;
            int commentLen = bb.getShort(pos + 32) & 0xFFFF;
            int next = pos + 46 + nameLen + extraLen + commentLen;
            if (next > len) break;
            String name = new String(cdBytes, pos + 46, nameLen, StandardCharsets.UTF_8);
            if (TOP_DEX_PATTERN.matcher(name).matches()) {
                dexEntries.add(name);
                if (!"classes.dex".equals(name)) {
                    extraDex.add(name);
                }
            } else if (V1_CERT_PATTERN.matcher(name).matches()) {
                v1Entries.add(name);
            }
            pos = next;
        }
    }

    private static byte[] readApkSigningBlock(RandomAccessFile raf, long cdOffset) throws IOException {
        if (cdOffset < 32) return null;
        byte[] footer = new byte[24];
        raf.seek(cdOffset - 24);
        raf.readFully(footer);
        for (int i = 0; i < 16; i++) {
            if (footer[8 + i] != APK_SIG_BLOCK_MAGIC[i]) return null;
        }
        long sizeOfBlock = ByteBuffer.wrap(footer, 0, 8).order(ByteOrder.LITTLE_ENDIAN).getLong();
        if (sizeOfBlock < 24 || sizeOfBlock > MAX_SIG_BLOCK_BYTES) return null;
        long totalSize = sizeOfBlock + 8;
        long blockStart = cdOffset - totalSize;
        if (blockStart < 0) return null;
        byte[] block = new byte[(int) totalSize];
        raf.seek(blockStart);
        raf.readFully(block);
        long headSize = ByteBuffer.wrap(block, 0, 8).order(ByteOrder.LITTLE_ENDIAN).getLong();
        if (headSize != sizeOfBlock) return null;
        return block;
    }

    private static void parseApkSigningBlockSigners(byte[] block, Set<String> outSigners) {
        ByteBuffer bb = ByteBuffer.wrap(block).order(ByteOrder.LITTLE_ENDIAN);
        int pos = 8;
        int pairsEnd = block.length - 24;
        while (pos + 12 <= pairsEnd) {
            long pairLen = bb.getLong(pos);
            pos += 8;
            if (pairLen < 4 || pairLen > pairsEnd - pos) break;
            int id = bb.getInt(pos);
            int valOffset = pos + 4;
            int valLen = (int) (pairLen - 4);
            pos += (int) pairLen;
            if (id == APK_SIG_V2_ID || id == APK_SIG_V3_ID || id == APK_SIG_V31_ID) {
                extractSchemeSigners(block, valOffset, valLen, outSigners);
            }
        }
    }

    private static void extractSchemeSigners(byte[] buf, int offset, int length, Set<String> outSigners) {
        ByteBuffer bb = ByteBuffer.wrap(buf, offset, length).order(ByteOrder.LITTLE_ENDIAN);
        byte[] signersSeq = readLengthPrefixed(bb);
        if (signersSeq == null) return;
        ByteBuffer sbb = ByteBuffer.wrap(signersSeq).order(ByteOrder.LITTLE_ENDIAN);
        while (sbb.hasRemaining()) {
            byte[] signer = readLengthPrefixed(sbb);
            if (signer == null) break;
            ByteBuffer signerBuf = ByteBuffer.wrap(signer).order(ByteOrder.LITTLE_ENDIAN);
            byte[] signedData = readLengthPrefixed(signerBuf);
            if (signedData == null) continue;
            ByteBuffer sdBuf = ByteBuffer.wrap(signedData).order(ByteOrder.LITTLE_ENDIAN);
            // 跳过 digests
            if (readLengthPrefixed(sdBuf) == null) continue;
            // 读取 certificates
            byte[] certs = readLengthPrefixed(sdBuf);
            if (certs == null) continue;
            ByteBuffer certBuf = ByteBuffer.wrap(certs).order(ByteOrder.LITTLE_ENDIAN);
            byte[] primaryCert = readLengthPrefixed(certBuf);
            if (primaryCert != null && primaryCert.length > 0) {
                try {
                    outSigners.add(sha256Hex(primaryCert));
                } catch (Exception ignored) {
                }
            }
        }
    }

    private static byte[] readLengthPrefixed(ByteBuffer bb) {
        if (bb.remaining() < 4) return null;
        int len = bb.getInt();
        if (len < 0 || len > bb.remaining()) return null;
        byte[] out = new byte[len];
        bb.get(out);
        return out;
    }

    private static void extractV1Signers(File apkFile, List<String> v1Entries, Set<String> outSigners) {
        try (ZipFile zip = new ZipFile(apkFile)) {
            CertificateFactory cf = CertificateFactory.getInstance("X.509");
            for (String entryName : v1Entries) {
                ZipEntry entry = zip.getEntry(entryName);
                if (entry == null) continue;
                try (InputStream in = zip.getInputStream(entry)) {
                    byte[] pkcs7 = readSmallStream(in, 2 * 1024 * 1024);
                    if (pkcs7 == null) continue;
                    Collection<? extends Certificate> certs = cf.generateCertificates(new ByteArrayInputStream(pkcs7));
                    if (certs != null) {
                        for (Certificate c : certs) {
                            if (c instanceof X509Certificate) {
                                outSigners.add(sha256Hex(c.getEncoded()));
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }
    }

    private static byte[] readSmallStream(InputStream in, int maxBytes) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int total = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > maxBytes) return null;
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private static List<String> jsonStringList(JSONArray arr) {
        if (arr == null || arr.length() == 0) return Collections.emptyList();
        List<String> out = new ArrayList<>(arr.length());
        for (int i = 0; i < arr.length(); i++) {
            String s = arr.optString(i, "").trim();
            if (!s.isEmpty()) out.add(s);
        }
        return out;
    }

    static String normalizeHex(String raw) {
        if (raw == null) return "";
        return raw.replace(":", "").trim().toLowerCase(Locale.ROOT);
    }

    static String sha256Hex(byte[] data) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(data);
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(Character.forDigit((b >>> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    private ApkIntegrity() {
    }
}
