import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const require = createRequire(import.meta.url)
const repoRoot = new URL('..', import.meta.url).pathname
const javaDir = join(repoRoot, 'android/native/app/src/io/github/flizzywine/dshtavern/bionic')
const latestJsonPath = join(repoRoot, 'android/native/latest.json')
const apkIntegrityCjs = require(join(repoRoot, 'android/native/shims/apk-integrity.cjs'))

function resolveAndroidToolchain() {
  const jdk = process.env.JAVA_HOME || join(homedir(), 'devtools/jdk-17.0.20.1+1')
  const javac = join(jdk, 'bin/javac')
  const java = join(jdk, 'bin/java')
  const sdk = process.env.ANDROID_HOME || join(homedir(), 'Android/Sdk')
  const androidJar = process.env.ANDROID_JAR || join(sdk, 'platforms/android-36/android.jar')
  if (!existsSync(javac) || !existsSync(java) || !existsSync(androidJar)) return null
  return { javac, java, androidJar }
}

function u16le(n) {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(n, 0)
  return b
}

function u32le(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n >>> 0, 0)
  return b
}

function u64le(n) {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(BigInt(n), 0)
  return b
}

function lenPrefixed(buf) {
  return Buffer.concat([u32le(buf.length), buf])
}

/**
 * 构造最小合法 ZIP + 可选 APK Signing Block（v2/v3）的测试 APK，供 Java 与 Node 双方直读解析验证。
 */
function buildSyntheticApk({ entries, v2CertBytesList = [], v3CertBytesList = [] }) {
  const localParts = []
  const cdParts = []
  let offset = 0

  for (const { name, data = Buffer.from('x') } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(data)
    const localHeader = Buffer.concat([
      u32le(0x04034b50),
      u16le(20), u16le(0), u16le(0), u16le(0), u16le(0),
      u32le(0), u32le(dataBuf.length), u32le(dataBuf.length),
      u16le(nameBuf.length), u16le(0),
      nameBuf,
      dataBuf,
    ])
    localParts.push(localHeader)

    const cdHeader = Buffer.concat([
      u32le(0x02014b50),
      u16le(20), u16le(20), u16le(0), u16le(0), u16le(0), u16le(0),
      u32le(0), u32le(dataBuf.length), u32le(dataBuf.length),
      u16le(nameBuf.length), u16le(0), u16le(0), u16le(0), u16le(0),
      u32le(0), u32le(offset),
      nameBuf,
    ])
    cdParts.push(cdHeader)
    offset += localHeader.length
  }

  const pairs = []
  const buildSchemeBlock = (schemeId, certList) => {
    if (!certList.length) return
    const signers = certList.map((certBytes) => {
      const digests = lenPrefixed(Buffer.alloc(0))
      const certs = lenPrefixed(lenPrefixed(certBytes))
      const attrs = lenPrefixed(Buffer.alloc(0))
      const signedData = lenPrefixed(Buffer.concat([digests, certs, attrs]))
      const sigs = lenPrefixed(Buffer.alloc(0))
      const pubKey = lenPrefixed(Buffer.alloc(0))
      return lenPrefixed(Buffer.concat([signedData, sigs, pubKey]))
    })
    const value = lenPrefixed(Buffer.concat(signers))
    pairs.push(Buffer.concat([u64le(4 + value.length), u32le(schemeId), value]))
  }

  buildSchemeBlock(0x7109871a, v2CertBytesList)
  buildSchemeBlock(0xf05368c0, v3CertBytesList)

  let sigBlock = Buffer.alloc(0)
  if (pairs.length) {
    const pairsBuf = Buffer.concat(pairs)
    const sizeOfBlock = pairsBuf.length + 24
    sigBlock = Buffer.concat([
      u64le(sizeOfBlock),
      pairsBuf,
      u64le(sizeOfBlock),
      Buffer.from('APK Sig Block 42', 'ascii'),
    ])
  }

  const cdOffset = offset + sigBlock.length
  const cdBuf = Buffer.concat(cdParts)
  const eocd = Buffer.concat([
    u32le(0x06054b50),
    u16le(0), u16le(0),
    u16le(entries.length), u16le(entries.length),
    u32le(cdBuf.length),
    u32le(cdOffset),
    u16le(0),
  ])

  return Buffer.concat([...localParts, sigBlock, cdBuf, eocd])
}

test('Node apk-integrity fingerprint matches android/native/latest.json and parses synthetic APKs & /proc/maps', async (t) => {
  const latest = JSON.parse(await readFile(latestJsonPath, 'utf8'))
  assert.equal(apkIntegrityCjs.expectedOfficialSigner(), latest.signer.toLowerCase())
  assert.equal(apkIntegrityCjs.officialPackageName(), 'io.github.flizzywine.dshtavern.bionic')

  const tmp = mkdtempSync(join(tmpdir(), 'dsh-apk-integrity-node-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const goodCert = Buffer.from('fake-official-cert-der-bytes-for-test')
  const goodDigest = crypto.createHash('sha256').update(goodCert).digest('hex')
  const evilCert = Buffer.from('repackaged-ad-sdk-cert-der-bytes')
  const evilDigest = crypto.createHash('sha256').update(evilCert).digest('hex')

  const cleanApk = join(tmp, 'clean.apk')
  writeFileSync(cleanApk, buildSyntheticApk({
    entries: [{ name: 'AndroidManifest.xml' }, { name: 'classes.dex' }, { name: 'assets/payload.bin' }],
    v2CertBytesList: [goodCert],
  }))

  const repackagedApk = join(tmp, 'repackaged.apk')
  writeFileSync(repackagedApk, buildSyntheticApk({
    entries: [
      { name: 'AndroidManifest.xml' },
      { name: 'classes.dex' },
      { name: 'classes2.dex' },
      { name: 'classes3.dex' },
    ],
    v3CertBytesList: [evilCert],
  }))

  const unsignedApk = join(tmp, 'unsigned.apk')
  writeFileSync(unsignedApk, buildSyntheticApk({
    entries: [{ name: 'AndroidManifest.xml' }, { name: 'classes.dex' }],
  }))

  // 1) 官方干净包通过
  const cleanRes = apkIntegrityCjs.verifyAndroidApk({
    envApkPath: cleanApk,
    mapsApkPath: cleanApk,
    expectedSigner: goodDigest,
  })
  assert.equal(cleanRes.ok, true)
  assert.deepEqual(cleanRes.signers, [goodDigest])
  assert.deepEqual(cleanRes.extraDex, [])
  assert.deepEqual(cleanRes.reasons, [])

  // 2) 二次打包加广告 + 重签名 + Java 层路径劫持（env 指向假 cleanApk，但 /proc/maps 指向真实 repackagedApk）
  const spoofedRes = apkIntegrityCjs.verifyAndroidApk({
    envApkPath: cleanApk,
    mapsApkPath: repackagedApk,
    expectedSigner: goodDigest,
  })
  assert.equal(spoofedRes.ok, false)
  assert.equal(spoofedRes.pathMismatch, true)
  assert.equal(spoofedRes.apkPath, repackagedApk)
  assert.deepEqual(spoofedRes.signers, [evilDigest])
  assert.deepEqual(spoofedRes.extraDex, ['classes2.dex', 'classes3.dex'])
  assert.ok(spoofedRes.reasons.includes('NODE_APK_PATH_MISMATCH'))
  assert.ok(spoofedRes.reasons.includes('NODE_SIGNER_MISMATCH'))
  assert.ok(spoofedRes.reasons.includes('NODE_EXTRA_DEX'))

  // 3) 缺少 v2/v3 签名块
  const unsignedRes = apkIntegrityCjs.verifyAndroidApk({
    envApkPath: unsignedApk,
    mapsApkPath: '',
    expectedSigner: goodDigest,
  })
  assert.equal(unsignedRes.ok, false)
  assert.ok(unsignedRes.reasons.includes('NODE_SIGNER_MISSING'))

  // 4) /proc/<ppid>/maps 过滤系统 APK 并精确定位应用 base.apk
  const sampleMaps = [
    '70000000-70100000 r--p 00000000 fd:00 123 /system/framework/framework-res.apk',
    '71000000-71100000 r--p 00000000 fd:01 456 /apex/com.android.art/javalib/core.apk',
    '72000000-72200000 r--s 00000000 fd:05 789 /data/app/~~abc==/io.github.flizzywine.dshtavern.bionic-xyz==/base.apk',
  ].join('\n')
  assert.equal(
    apkIntegrityCjs.parseApkPathFromMapsText(sampleMaps),
    '/data/app/~~abc==/io.github.flizzywine.dshtavern.bionic-xyz==/base.apk'
  )

  // 5) shouldRunOnStartup 仅在主 DSH 服务进程触发
  assert.equal(apkIntegrityCjs.shouldRunOnStartup(
    ['libnode.so', '/data/user/0/pkg/files/t/home/.dsh-tavern/runtime/lib/node_modules/@deepseek-ai/dsh/lib/bin.js'],
    { DSH_TAVERN_ANDROID_EVENTS: '1', DSH_ANDROID_APK_PATH: cleanApk }
  ), true)
  assert.equal(apkIntegrityCjs.shouldRunOnStartup(
    ['libnode.so', '/data/user/0/pkg/files/t/usr/lib/dsh-android/source-update.mjs'],
    { DSH_TAVERN_ANDROID_EVENTS: '1', DSH_ANDROID_APK_PATH: cleanApk }
  ), false)

  // 6) runAndEmit 输出合法 DSH_NATIVE_EVENT 行
  const lines = []
  apkIntegrityCjs.runAndEmit({
    env: { DSH_ANDROID_APK_PATH: repackagedApk },
    mapsApkPath: '',
    writeLine: (line) => lines.push(line),
  })
  assert.equal(lines.length, 1)
  assert.ok(lines[0].startsWith('DSH_NATIVE_EVENT '))
  const emitted = JSON.parse(lines[0].slice('DSH_NATIVE_EVENT '.length))
  assert.equal(emitted.kind, 'apk_integrity')
  assert.equal(emitted.ok, false)
  assert.ok(emitted.reasons.includes('NODE_SIGNER_MISMATCH'))
})

test('Wiring checks across preload, stage-payload, TavernService, MainActivity and AboutDialog', async () => {
  const [preload, stage, service, mainAct, about] = await Promise.all([
    readFile(join(repoRoot, 'android/native/shims/android-preload.cjs'), 'utf8'),
    readFile(join(repoRoot, 'android/native/stage-payload.sh'), 'utf8'),
    readFile(join(javaDir, 'TavernService.java'), 'utf8'),
    readFile(join(javaDir, 'MainActivity.java'), 'utf8'),
    readFile(join(javaDir, 'AboutDialog.java'), 'utf8'),
  ])

  assert.match(preload, /apk-integrity\.cjs/)
  assert.match(stage, /shims\/apk-integrity\.cjs/)
  assert.match(service, /DSH_ANDROID_APK_PATH/)
  assert.match(service, /"apk_integrity"\.equals\(kind\)/)
  assert.match(service, /ApkIntegrity\.mergeNodeEvent/)
  assert.match(service, /ApkIntegrity\.recordRemoteSignerCheck/)
  assert.match(mainAct, /maybeShowIntegrityNotice\(\)/)
  assert.match(mainAct, /TamperWarningDialog\.show/)
  assert.ok(
    mainAct.indexOf('maybeShowIntegrityNotice();') < mainAct.indexOf('if (showWeb) {'),
    'maybeShowIntegrityNotice must run before early return when showWeb is true'
  )
  assert.match(about, /7\. 官方免费渠道、防倒卖与二次打包广告免责/)
})

test('Java ApkIntegrity, TamperWarningDialog and MainActivity popup policy compile and pass all scenarios', async (t) => {
  const tc = resolveAndroidToolchain()
  if (!tc) {
    t.skip('Android SDK / JDK 17 not available in this environment')
    return
  }

  const latest = JSON.parse(await readFile(latestJsonPath, 'utf8'))
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-apk-integrity-java-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const goodCert = Buffer.from('java-test-official-cert')
  const goodDigest = crypto.createHash('sha256').update(goodCert).digest('hex')
  const evilCert = Buffer.from('java-test-evil-ad-cert')
  const evilDigest = crypto.createHash('sha256').update(evilCert).digest('hex')

  const cleanApk = join(tmp, 'clean.apk')
  writeFileSync(cleanApk, buildSyntheticApk({
    entries: [{ name: 'AndroidManifest.xml' }, { name: 'classes.dex' }],
    v2CertBytesList: [goodCert],
  }))
  const evilApk = join(tmp, 'evil.apk')
  writeFileSync(evilApk, buildSyntheticApk({
    entries: [{ name: 'AndroidManifest.xml' }, { name: 'classes.dex' }, { name: 'classes2.dex' }],
    v3CertBytesList: [evilCert],
  }))
  const unsignedApk = join(tmp, 'unsigned.apk')
  writeFileSync(unsignedApk, buildSyntheticApk({
    entries: [{ name: 'AndroidManifest.xml' }, { name: 'classes.dex' }],
  }))

  const classesDir = join(tmp, 'classes')
  const javaFiles = readdirSync(javaDir)
    .filter(f => f.endsWith('.java'))
    .map(f => join(javaDir, f))

  execFileSync(tc.javac, [
    '-encoding', 'UTF-8',
    '-source', '11',
    '-target', '11',
    '-classpath', tc.androidJar,
    '-d', classesDir,
    ...javaFiles,
  ], { stdio: 'pipe' })

  const driverSrc = join(tmp, 'ApkIntegrityDriver.java')
  writeFileSync(driverSrc, `
package io.github.flizzywine.dshtavern.bionic;

import java.io.File;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class ApkIntegrityDriver {
    static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }

    public static void main(String[] args) throws Exception {
        String latestSigner = args[0];
        File cleanApk = new File(args[1]);
        String goodDigest = args[2];
        File evilApk = new File(args[3]);
        String evilDigest = args[4];
        File unsignedApk = new File(args[5]);

        // 1) 官方指纹与 latest.json 严格一致
        check(latestSigner.equals(ApkIntegrity.expectedOfficialSigner()),
                "expectedOfficialSigner mismatch: " + ApkIntegrity.expectedOfficialSigner());
        check("io.github.flizzywine.dshtavern.bionic".equals(ApkIntegrity.officialPackageName()),
                "officialPackageName mismatch");

        // 2) Java 直读合成 APK 文件（绕过 PackageManager）
        ApkIntegrity.ApkFileInspection clean = ApkIntegrity.inspectApkFile(cleanApk);
        check(clean.readable && clean.hasSigningBlock, "clean apk should be readable with signing block");
        check(clean.signerMatches(goodDigest), "clean apk should match goodDigest");
        check(clean.extraDex.isEmpty(), "clean apk should have no extra dex");

        ApkIntegrity.ApkFileInspection evil = ApkIntegrity.inspectApkFile(evilApk);
        check(evil.readable && evil.hasSigningBlock, "evil apk should be readable");
        check(!evil.signerMatches(goodDigest), "evil apk must not match goodDigest");
        check(evil.v2v3Signers.contains(evilDigest), "evil apk should expose evilDigest");
        check(evil.extraDex.contains("classes2.dex"), "evil apk should report classes2.dex");

        ApkIntegrity.ApkFileInspection unsigned = ApkIntegrity.inspectApkFile(unsignedApk);
        check(unsigned.readable && !unsigned.hasSigningBlock, "unsigned apk should lack signing block");
        check(!unsigned.signerMatches(goodDigest), "unsigned apk must fail signerMatches");

        // 3) Manifest 广告注入组件检测
        List<String> cleanComps = ApkIntegrity.findUnexpectedComponents(
                Collections.singletonList("io.github.flizzywine.dshtavern.bionic.MainActivity"),
                Collections.singletonList("io.github.flizzywine.dshtavern.bionic.TavernService"),
                Collections.singletonList("io.github.flizzywine.dshtavern.bionic.UpdatedReceiver"),
                Collections.emptyList()
        );
        check(cleanComps.isEmpty(), "official components should be allowed");
        List<String> adComps = ApkIntegrity.findUnexpectedComponents(
                Arrays.asList("io.github.flizzywine.dshtavern.bionic.MainActivity", "com.bytedance.sdk.openadsdk.AdActivity"),
                Collections.singletonList("io.github.flizzywine.dshtavern.bionic.TavernService"),
                Collections.singletonList("io.github.flizzywine.dshtavern.bionic.UpdatedReceiver"),
                Collections.singletonList("com.qq.e.comm.GDTFileProvider")
        );
        check(adComps.size() == 2, "injected ad components should be caught: " + adComps);

        // 4) 全版本弹窗策略：官方版首次必弹（防倒卖），已确认同版本不再弹，新版本再弹
        ApkIntegrity.resetForTest();
        ApkIntegrity.Report officialReport = ApkIntegrity.recordJavaResult(
                ApkIntegrity.officialPackageName(), "/data/app/base.apk", false, false,
                Collections.singletonList(latestSigner),
                Collections.singletonList(latestSigner),
                Collections.emptyList(), Collections.emptyList(), Collections.emptyList()
        );
        check(!officialReport.isUnofficial(), "official report should be official");
        check(MainActivity.shouldAutoShowIntegrityDialog(officialReport, "", -1L, 12345L, false),
                "official build MUST show anti-reselling notice on first launch");
        check(!MainActivity.shouldAutoShowIntegrityDialog(officialReport, "", 12345L, 12345L, false),
                "official build should not repeat once acknowledged for same installStamp");
        check(MainActivity.shouldAutoShowIntegrityDialog(officialReport, "", 12345L, 67890L, false),
                "official build should show notice again after upgrade");
        check(!MainActivity.shouldAutoShowIntegrityDialog(officialReport, "", -1L, 12345L, true),
                "benchmark mode should suppress blocking modal");

        // 5) 模拟 Java 层一键去签 Hook：Java 误判 official，随后 Node 直读识破 → 立即升级重弹
        ApkIntegrity.Report escalated = ApkIntegrity.mergeNodeResult(
                false,
                "/data/app/real/base.apk",
                true,
                Collections.singletonList(evilDigest),
                Collections.singletonList("classes2.dex"),
                Arrays.asList("NODE_APK_PATH_MISMATCH", "NODE_SIGNER_MISMATCH", "NODE_EXTRA_DEX")
        );
        check(escalated.isUnofficial(), "escalated report must be unofficial");
        check(escalated.reasons.contains(ApkIntegrity.REASON_CROSS_CHECK_MISMATCH),
                "java ok + node fail must raise CROSS_CHECK_MISMATCH: " + escalated.reasons);
        check(MainActivity.shouldAutoShowIntegrityDialog(escalated, "official", 12345L, 12345L, false),
                "even after official notice shown & acked, node tamper detection MUST pop warning dialog immediately");

        // 5b) 即使 Node event 中 ok 被篡改为 true，但 signers 非官方，Java 复核仍会判为异常
        ApkIntegrity.resetForTest();
        ApkIntegrity.Report forgedOk = ApkIntegrity.mergeNodeResult(
                true,
                "/data/app/real/base.apk",
                false,
                Collections.singletonList(evilDigest),
                Collections.emptyList(),
                Collections.emptyList()
        );
        check(forgedOk.isUnofficial() && forgedOk.reasons.contains(ApkIntegrity.REASON_NODE_SIGNER_MISMATCH),
                "forged ok=true with non-official signer must still be caught");

        // 6) debuggable=true（本地自编译/调试版）同样必须弹窗
        ApkIntegrity.resetForTest();
        ApkIntegrity.Report debugReport = ApkIntegrity.recordJavaResult(
                ApkIntegrity.officialPackageName(), "/data/app/debug.apk", true, false,
                Collections.singletonList(evilDigest),
                Collections.singletonList(evilDigest),
                Collections.emptyList(), Collections.emptyList(),
                Collections.singletonList(ApkIntegrity.REASON_DEBUGGABLE_BUILD)
        );
        check(debugReport.isUnofficial(), "debuggable build must be treated as unofficial for popup");
        check(MainActivity.shouldAutoShowIntegrityDialog(debugReport, "", 12345L, 12345L, false),
                "debuggable build MUST still show popup even if official stamp was acked");

        // 7) 双语文案完整性校验
        String officialZh = TamperWarningDialog.plainTextReport(false, officialReport, "v3.7-rc15");
        String officialEn = TamperWarningDialog.plainTextReport(true, officialReport, "v3.7-rc15");
        String tamperZh = TamperWarningDialog.plainTextReport(false, escalated, "v3.7-rc15");
        String tamperEn = TamperWarningDialog.plainTextReport(true, escalated, "v3.7-rc15");
        check(officialZh.contains("永久免费") && officialZh.contains("申请退款") && officialZh.contains("免责声明"), "officialZh incomplete");
        check(officialEn.contains("Free & Ad-Free") && officialEn.contains("refund") && officialEn.contains("Disclaimer"), "officialEn incomplete");
        check(tamperZh.contains("二次打包") && tamperZh.contains("classes2.dex") && tamperZh.contains("一键去签"), "tamperZh incomplete");
        check(tamperEn.contains("repackaged") && tamperEn.contains("classes2.dex") && tamperEn.contains("PMS hook"), "tamperEn incomplete");
        check(TamperWarningDialog.confirmLabel(false, false, 3).endsWith("(3s)"), "countdown label mismatch");
        check(!TamperWarningDialog.confirmLabel(false, true, 0).contains("(0s)"), "zero countdown should omit suffix");

        System.out.println("OK officialZh=" + officialZh.length() + " tamperZh=" + tamperZh.length());
    }
}
`, 'utf8')

  execFileSync(tc.javac, [
    '-encoding', 'UTF-8',
    '-source', '11',
    '-target', '11',
    '-classpath', `${classesDir}:${tc.androidJar}`,
    '-d', classesDir,
    driverSrc,
  ], { stdio: 'pipe' })

  const out = execFileSync(tc.java, [
    '-cp', `${classesDir}:${tc.androidJar}`,
    'io.github.flizzywine.dshtavern.bionic.ApkIntegrityDriver',
    latest.signer.toLowerCase(),
    cleanApk,
    goodDigest,
    evilApk,
    evilDigest,
    unsignedApk,
  ], { encoding: 'utf8' })

  assert.match(out.trim(), /^OK officialZh=\d+ tamperZh=\d+$/)
})
