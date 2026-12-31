import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { runAndroidInstrumentation } from './fixtures/run-android-instrumentation.mjs'

import {
  isAndroidNativeEventsEnabled,
  registerAndroidNativeEventBridge,
} from '../tavern-plugin/lib/android-native-events.js'
import { createPluginMedia } from '../tavern-plugin/lib/domain/plugin-media.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { buildWebMobile } from '../bin/build-web-mobile.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BIONIC_DIR = path.join(REPO, 'android/native/app/src/io/github/flizzywine/dshtavern/bionic')
const MANIFEST_PATH = path.join(REPO, 'android/native/app/AndroidManifest.xml')

function findToolchain() {
  const sdk = process.env.ANDROID_HOME || path.join(os.homedir(), 'Android/Sdk')
  const jar = process.env.ANDROID_JAR || path.join(sdk, 'platforms/android-36/android.jar')
  const bt = process.env.BUILD_TOOLS || path.join(sdk, 'build-tools/36.0.0')
  const jdk = process.env.JAVA_HOME || path.join(os.homedir(), 'devtools/jdk-17.0.20.1+1')
  const javac = path.join(jdk, 'bin/javac')
  const java = path.join(jdk, 'bin/java')
  const d8 = path.join(bt, 'd8')
  const aapt2 = path.join(bt, 'aapt2')
  return { jar, javac, java, d8, aapt2, ready: existsSync(jar) && existsSync(javac) && existsSync(java) && existsSync(d8) && existsSync(aapt2) }
}

test('Android 原生源码与清单具备按需持锁、前后台门控、权限声明与三通道通知', () => {
  const manifest = readFileSync(MANIFEST_PATH, 'utf8')
  assert.match(manifest, /android\.permission\.POST_PROMOTED_NOTIFICATIONS/)
  assert.match(manifest, /android\.permission\.VIBRATE/)

  const mainSrc = readFileSync(path.join(BIONIC_DIR, 'MainActivity.java'), 'utf8')
  assert.match(mainSrc, /protected void onStart\(\)/)
  assert.match(mainSrc, /protected void onStop\(\)/)
  assert.match(mainSrc, /protected void onResume\(\)/)
  assert.match(mainSrc, /protected void onPause\(\)/)
  assert.match(mainSrc, /web\.onPause\(\)/)
  assert.match(mainSrc, /web\.onResume\(\)/)
  assert.match(mainSrc, /toggle\(advanced, "原生会话侧栏（实验）", "nativeSessionDrawer", true, this::render\)/)
  assert.match(mainSrc, /prefs\(\)\.getBoolean\("nativeSessionDrawer", true\)/)
  assert.doesNotMatch(mainSrc, /putBoolean\("nativeSessionDrawer"/, '不得在升级时覆盖用户手动关闭的选择')
  assert.match(mainSrc, /new NativeAppBridge\(this, web\)/)
  assert.match(mainSrc, /deferredApkCheck/)
  assert.match(mainSrc, /setDecorFitsSystemWindows\(false\)/)
  assert.match(mainSrc, /LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS/)
  assert.match(mainSrc, /setStatusBarColor\(Color\.TRANSPARENT\)/)
  assert.match(mainSrc, /setNavigationBarColor\(Color\.TRANSPARENT\)/)
  assert.match(mainSrc, /setStatusBarContrastEnforced\(false\)/)
  assert.match(mainSrc, /setNavigationBarContrastEnforced\(false\)/)
  assert.doesNotMatch(mainSrc, /w\.setStatusBarColor\(color\)/, 'edge-to-edge 模式下不得把状态栏涂回不透明纯色')
  assert.doesNotMatch(mainSrc, /w\.setNavigationBarColor\(color\)/, 'edge-to-edge 模式下不得把导航栏涂回不透明纯色')
  assert.match(mainSrc, /applyLauncherInsets\(\)/)
  assert.match(manifest, /android:windowSoftInputMode="adjustResize"/)
  assert.match(mainSrc, /WebView\.getCurrentWebViewPackage\(\)/)
  assert.match(mainSrc, /int bottom = Math\.max\(bars\.bottom, imeBottom\)/)
  assert.match(mainSrc, /if \(resizeWebView\) setWebBottomMargin\(bottom\)/)
  assert.match(mainSrc, /resizeWebView \? 0 : bars\.bottom/, '新内核不能在可视区恢复之前抢先推送导航栏留白')
  assert.match(mainSrc, /root\.setOnApplyWindowInsetsListener\([^}]+return insets;/, '保留系统分发的原始 Insets，包括收起后的零值')
  assert.doesNotMatch(mainSrc, /setWindowInsetsAnimationCallback|WindowInsets\.CONSUMED|dispatchApplyWindowInsets|pushNativeImeFrame/)
  assert.match(mainSrc, /nativeBridge\.repushSafeAreaInsets\(\)/)
  assert.match(mainSrc, /feelStreamHaptics\.setEnabled\(hapticsOn && hasMotor\)/)
  assert.match(mainSrc, /feel\.probeSummary\(\)/)

  const bridgeSrc = readFileSync(path.join(BIONIC_DIR, 'NativeAppBridge.java'), 'utf8')
  assert.match(bridgeSrc, /public String getSafeAreaInsets\(\)/)
  assert.doesNotMatch(bridgeSrc, /getImeState|setImeSyncEnabled|imeAnimationSync|buildImePushJs/)
  assert.match(bridgeSrc, /computeWebSafeAreaCssPx\(/)
  assert.match(bridgeSrc, /--dsha-safe-area-inset-top/)
  assert.match(bridgeSrc, /--dsha-safe-area-inset-bottom/)
  assert.match(bridgeSrc, /\.put\("motorProbe", feel\.probeSummary\(\)\)/)

  const hapticSrc = readFileSync(path.join(BIONIC_DIR, 'HapticSoundEngine.java'), 'utf8')
  assert.match(hapticSrc, /probeOplusLinearMotor\(/)
  assert.match(hapticSrc, /getResonantFrequency\(\)/)
  assert.match(hapticSrc, /LINEAR_AMPLITUDE/)

  const iconsPy = readFileSync(path.join(REPO, 'android/native/make-icons.py'), 'utf8')
  assert.match(iconsPy, /android:windowLayoutInDisplayCutoutMode">always</)
  assert.match(iconsPy, /android:enforceStatusBarContrast">false</)
  assert.match(iconsPy, /android:enforceNavigationBarContrast">false</)

  const serviceSrc = readFileSync(path.join(BIONIC_DIR, 'TavernService.java'), 'utf8')
  assert.match(serviceSrc, /WakeLockArbiter/)
  assert.match(serviceSrc, /UV_THREADPOOL_SIZE/)
  assert.match(serviceSrc, /NODE_COMPILE_CACHE/)
  assert.match(serviceSrc, /isSustainedThrottled\(/)
  assert.match(serviceSrc, /DSH_NATIVE_EVENT /)
  assert.match(serviceSrc, /handleNativeServerEvent/)
  assert.match(serviceSrc, /SessionNotifier\.get\(this\)/)
  assert.match(serviceSrc, /LiveStatusController\.get\(this\)/)

  const packSrc = readFileSync(path.join(REPO, 'android/native/pack-runtime.sh'), 'utf8')
  const optIdx = packSrc.indexOf('runtime-startup-optimization.mjs')
  const shimIdx = packSrc.indexOf('node-addon-require-builtin')
  assert.ok(optIdx > 0 && shimIdx > optIdx, 'pack-runtime.sh 必须在覆盖 bionic 替身之前执行 runtime-startup-optimization.mjs')
  assert.match(packSrc, /patchClientModulesOnDemand/)
  assert.match(packSrc, /minifyRuntimePackages/)
})

test('原生会话保留真实列表，目标可绘制才一次滑入，无任何中间加载页', () => {
  const drawer = readFileSync(path.join(BIONIC_DIR, 'NativeSessionDrawer.java'), 'utf8')
  const haptic = readFileSync(path.join(BIONIC_DIR, 'HapticSoundEngine.java'), 'utf8')
  const select = drawer.slice(drawer.indexOf('void select(Row row)'), drawer.indexOf('private void finish('))
  assert.match(drawer, /shouldDelayChildPressedState\(\) \{ return false;/)
  assert.doesNotMatch(drawer, /sessionCover|sessionSkeleton|sessionSpinner|sessionTitle|new ProgressBar|drawRoundRect/)
  assert.match(drawer, /sheet\.getLayoutParams\(\)\.width = width;/)
  assert.match(select, /HapticSoundEngine\.sessionSelected\([\s\S]*if \(active\.equals\(row\.id\) && cancelledRequest == 0 && !unresolvedSession\.equals\(row\.id\)\) \{\s*settle\(false\);\s*return;/)
  const pending = select.slice(select.indexOf('int request = pending'))
  assert.match(pending, /move\(1\);[\s\S]*channel\.send\("select", row\.id, request, "scene", null\);/)
  assert.doesNotMatch(pending, /settle\(false\)|postOnAnimation|setAlpha\(0\)/)
  assert.match(drawer, /postVisualStateCallback\(pending,[\s\S]*if \(pending == request && !sessionFrameReady\)[\s\S]*channel.send\("checkReveal", null, pending\)/)
  assert.match(drawer, /private final Runnable revealFallback =/)
  assert.match(drawer, /postDelayed\(revealFallback, 100\);/)
  const fallbackBody = drawer.slice(drawer.indexOf('private final Runnable revealFallback ='), drawer.indexOf('static final PathInterpolator'))
  assert.doesNotMatch(fallbackBody, /revealSession\(/, '复核超时兜底只能重询 checkReveal，绝不能未经确认直接揭示')
  assert.match(fallbackBody, /channel\.send\("checkReveal", null, request\)/)
  assert.match(drawer, /"revealHold"\.equals\(type\)/)
  assert.match(drawer, /removeCallbacks\(revealFallback\);\s*revealFallbackRequest = 0;/)
  assert.match(drawer, /"revealReady"\.equals\(type\) && sceneHandoff/)
  assert.match(drawer, /private void revealSession\(int request\) \{[\s\S]*sessionFrameReady = true;[\s\S]*channel\.send\("revealSession", null, request\);[\s\S]*if \(pending == request\) settle\(false\);/)
  assert.match(drawer, /if \(!target && \(cancelledRequest != 0 \|\| !DrawerMotion\.canCloseSession\(pending, sessionFrameReady\)\)\) return;/)
  assert.match(drawer, /void hide\(\) \{\s*if \(cancelledRequest != 0 \|\| !DrawerMotion\.canCloseSession\(pending, sessionFrameReady\)\) return;/)
  assert.match(drawer, /if \(progress == 0\) \{\s*if \(pending != 0 && sessionFrameReady\) finish\(true\);/)
  assert.match(drawer, /boolean back\(\) \{[\s\S]*if \(sceneHandoff && !sessionFrameReady\) cancelSelection\(false\);/)
  assert.match(drawer, /cancelledRequest = request;[\s\S]*channel\.send\("cancelSession", null, request\)/)
  assert.match(drawer, /removeCallbacks\(timeout\);\s*sessionFrameReady = false;\s*pending = 0;/)
  assert.match(drawer, /if \(pending != 0 \|\| deferredList == null\) return;/)
  assert.doesNotMatch(select, /\.haptic\(|HapticSoundEngine\.get\(/)
  assert.match(haptic, /selectionFeedback\.execute\([\s\S]*get\(app\)[\s\S]*!engine\.isHapticsEnabled\(\)[\s\S]*uptimeMillis\(\) > deadline[\s\S]*engine\.emitTap\(0\.32f, true\)/)
  assert.match(drawer, /if \(target\) flushList\(\);/)
})

test('APK 新建、管理和确认弹窗等网页绘制后再收起抽屉，Logo 不切换侧栏', () => {
  const sidebar = readFileSync(path.join(BIONIC_DIR, 'NativeSidebar.java'), 'utf8')
  const drawer = readFileSync(path.join(BIONIC_DIR, 'NativeSessionDrawer.java'), 'utf8')
  const pages = readFileSync(path.join(BIONIC_DIR, 'DrawerPages.java'), 'utf8')
  assert.match(sidebar, /create\.setOnClickListener\(v -> root\.createSession\(\)\)/)
  assert.match(drawer, /void createSession\(\) \{ openPanel\("create"\); \}/)
  assert.match(drawer, /void openSettings\(\) \{ openPanel\("settings"\); \}/)
  assert.match(drawer, /channel\.send\("cancelPanel"/)
  assert.doesNotMatch(sidebar, /(?:prefs|heading|manage)\.setOnLongClickListener|showFull\(/)
  assert.doesNotMatch(pages, /搜索会话|当前会话模型|触感与音效/)
  assert.match(sidebar, /root\.archivedMenu\(/)
  assert.doesNotMatch(drawer, /showFull|openSessionMenu|revealConfirmation|waitingForExpansion|完整侧栏|BaseAdapter|class Rows/)
  assert.doesNotMatch(sidebar, /logo\.setOnClickListener|root\.hide\(/)
  assert.match(sidebar, /else if \(reveal\) root\.openPanel\("manage"\)/)
  assert.match(pages, /root\.openPanel\(type \+ ":" \+ row\.id\)/)
  assert.doesNotMatch(pages, /revealConfirmation|directPanels|sessionActions/)
  assert.doesNotMatch(pages, /"library"|"startCard"|cardDetail/)
  // 模式切换滑块、列表方向性过渡、分组折叠箭头平滑旋转与减弱动效门控
  assert.match(sidebar, /private View modeIndicator;/)
  assert.match(sidebar, /ValueAnimator\.ofFloat\(0f, 1f\)/)
  assert.match(sidebar, /setInterpolator\(NativeSessionDrawer\.EASING\)/)
  assert.match(sidebar, /animateListModeEnter\(/)
  assert.doesNotMatch(sidebar, /modeIndicator\.setElevation|chromeWithoutModeActive/)
  assert.match(sidebar, /ObjectAnimator\.ofFloat\(arrow, View\.ROTATION, target\)/)
  assert.match(sidebar, /!root\.reduced && ValueAnimator\.areAnimatorsEnabled\(\)/)
})

test('原生侧栏不再保留旧版列表和切回网页侧栏的入口', () => {
  const sidebar = readFileSync(path.join(BIONIC_DIR, 'NativeSidebar.java'), 'utf8')
  const drawer = readFileSync(path.join(BIONIC_DIR, 'NativeSessionDrawer.java'), 'utf8')
  assert.doesNotMatch(sidebar, /openSessionMenu|openPanel\("sidebar"|directPanels|sessionActions/)
  assert.doesNotMatch(drawer, /openPanel\("sidebar"|openPanel\("full"|heading, full|create, empty|private boolean navigation/)
  assert.match(drawer, /private static final long PANEL_TIMEOUT_MS = 6000;/)
  assert.match(drawer, /void openPanel\(String id\) \{\s*if \(panelRequest != 0 \|\| cancelledRequest != 0\) return;\s*panelRequest = directRequest = nextRequest\(\);\s*postDelayed\(panelTimeout, PANEL_TIMEOUT_MS\);\s*channel\.send\("panel", id, panelRequest\);/)
  assert.match(drawer, /if \(!layoutReady \|\| !collapsed \|\| pending != 0 \|\| width == 0 \|\| !web\.isShown\(\)\) return;/)
  assert.match(drawer, /JSONObject layout = data\.optJSONObject\("layout"\);[\s\S]*if \(layout != null\) \{\s*layoutReady = true;/)
})

test('原生抽屉动作点击先给忙碌反馈，确认或失败后再恢复并收起', () => {
  const pages = readFileSync(path.join(BIONIC_DIR, 'DrawerPages.java'), 'utf8')
  const drawer = readFileSync(path.join(BIONIC_DIR, 'NativeSessionDrawer.java'), 'utf8')
  const submit = pages.slice(pages.indexOf('private void submit('), pages.indexOf('private void complete('))
  const complete = pages.slice(pages.indexOf('private void complete('), pages.indexOf('boolean receive('))
  assert.match(submit, /if \(command != 0\) return;[\s\S]*commandIdle = idle;[\s\S]*busy\.run\(\);[\s\S]*root\.postDelayed\(commandTimeout[\s\S]*channel\.send\(/)
  assert.match(complete, /command = 0;[\s\S]*Runnable idle = commandIdle;[\s\S]*commandIdle = null;[\s\S]*if \(!ok && idle != null\) idle\.run\(\);[\s\S]*toast\("已保存"\)/)
  assert.match(pages, /input\.setEnabled\(false\);[\s\S]*negative\.setEnabled\(false\);[\s\S]*positive\.setEnabled\(false\);[\s\S]*positive\.setText\("正在保存…"\)/)
  assert.doesNotMatch(pages, /chooseModel|releaseModels/)
  assert.doesNotMatch(drawer, /cell\.setAlpha\(1f\);/)
})

// Set DSH_ANDROID_TEST_SERIAL to an emulator with animations enabled. Use a
// separate package so this never replaces the installed Tavern or its data.
function runSidebarTest(tc, tmp, dexDir, serial) {
  const tools = path.dirname(tc.aapt2)
  const pkg = 'io.github.flizzywine.dshtavern.sidebartest'
  const runner = 'io.github.flizzywine.dshtavern.bionic.NativeSidebarTest'
  const manifest = path.join(tmp, 'AndroidManifest.xml')
  const apk = path.join(tmp, 'sidebar.apk')
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000 })
  writeFileSync(manifest, `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pkg}">
    <application><activity android:name="android.app.Activity"/></application>
    <instrumentation android:name="${runner}" android:targetPackage="${pkg}"/>
  </manifest>`)
  execFileSync(tc.aapt2, ['link', '-o', apk, '-I', tc.jar, '--manifest', manifest, '--min-sdk-version', '30'])
  execFileSync('zip', ['-q', apk, 'classes.dex'], { cwd: dexDir })
  const key = path.join(tmp, 'test.jks')
  execFileSync(path.join(path.dirname(tc.java), 'keytool'), ['-genkeypair', '-alias', 'test', '-keyalg', 'RSA',
    '-dname', 'CN=Test', '-keystore', key, '-storepass', 'android', '-keypass', 'android'], { stdio: 'pipe' })
  execFileSync(path.join(tools, 'apksigner'), ['sign', '--ks', key, '--ks-pass', 'pass:android', apk])
  adb('install', apk)
  try {
    assert.match(adb('shell', 'am', 'instrument', '-w', pkg + '/' + runner), /result=SIDEBAR_OK/)
  } finally {
    adb('uninstall', pkg)
  }
}

test('原生发送气泡短句收敛 240ms、长文交接保留 150ms（模拟器可选实测）', () => {
  const java = readFileSync(path.join(BIONIC_DIR, 'SendBubble.java'), 'utf8')
  assert.match(java, /animator\.setDuration\(clipped \? 250 : 240\)/)
  assert.match(java, /long travelMs = expand \? 170 : 240;/)
  assert.match(java, /if \(scheduled\) travelMs = Math\.max\(1, Math\.min\(250, data\.optInt\("travelMs", 150\)\)\);/)
  const client = readFileSync(path.join(REPO, 'tavern-plugin/src/client/features/send-motion.js'), 'utf8')
  assert.match(client, /travelMs: 150, openMs: 150, fadeMs: 100/)

  const serial = process.env.DSH_ANDROID_TEST_SERIAL
  if (!serial) return
  const tmp = mkdtempSync(path.join('/tmp', 'dsh-send-bubble-'))
  try {
    runAndroidInstrumentation({
      repo: REPO, tmp, serial,
      fixtureJava: path.join(REPO, 'tests/fixtures/SendBubbleTimingTest.java'),
      fixtureClass: 'io.github.flizzywine.dshtavern.bionic.SendBubbleTimingTest',
      okMarker: 'SEND_BUBBLE_TIMING_OK'
    })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Android Java 编译、DEX 打包与核心状态机 JVM 行为验收', (t) => {
  const tc = findToolchain()
  if (!tc.ready) {
    t.skip('当前环境缺少 Android SDK / JDK 工具链，跳过 Java 编译与 JVM 执行测试')
    return
  }

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'dsh-android-exp-'))
  try {
    const classesDir = path.join(tmp, 'classes')
    const dexDir = path.join(tmp, 'dex')
    const harnessDir = path.join(tmp, 'harness')
    mkdirSync(classesDir, { recursive: true })
    mkdirSync(dexDir, { recursive: true })
    mkdirSync(harnessDir, { recursive: true })
    // 与 build-apk.sh 一样编译 app/src 下的所有 Java 源文件。
    const srcDir = path.join(REPO, 'android/native/app/src')
    const javaFiles = readdirSync(srcDir, { recursive: true })
      .filter(file => file.endsWith('.java'))
      .map(file => path.join(srcDir, file))

    const serial = process.env.DSH_ANDROID_TEST_SERIAL
    if (serial) javaFiles.push(path.join(REPO, 'tests/fixtures/NativeSidebarTest.java'))
    execFileSync(tc.javac, [
      '-encoding', 'UTF-8', '-source', '11', '-target', '11',
      '-classpath', tc.jar,
      '-d', classesDir,
      ...javaFiles,
    ], { stdio: 'pipe' })

    const classFiles = execFileSync('find', [classesDir, '-name', '*.class'], { encoding: 'utf8' })
      .trim().split('\n').filter(Boolean)
    execFileSync(tc.d8, ['--min-api', '30', '--lib', tc.jar, '--output', dexDir, ...classFiles], { stdio: 'pipe' })
    assert.ok(existsSync(path.join(dexDir, 'classes.dex')), 'd8 必须生成 classes.dex')

    if (serial) runSidebarTest(tc, tmp, dexDir, serial)

    // 校验真实资源与清单能正常经 aapt2 compile + link 打包
    const resDir = path.join(tmp, 'res')
    const resZip = path.join(tmp, 'res.zip')
    const baseApk = path.join(tmp, 'base.apk')
    execFileSync('python3', [
      path.join(REPO, 'android/native/make-icons.py'),
      path.join(REPO, 'docs/assets/brand/dsh-tavern-app-icon-512.png'),
      resDir,
    ], { stdio: 'pipe' })
    execFileSync(tc.aapt2, ['compile', '--dir', resDir, '-o', resZip], { stdio: 'pipe' })
    execFileSync(tc.aapt2, [
      'link', '-o', baseApk, '-I', tc.jar,
      '--manifest', MANIFEST_PATH, '-R', resZip, '--auto-add-overlay',
      '--min-sdk-version', '30', '--target-sdk-version', '35',
    ], { stdio: 'pipe' })
    assert.ok(existsSync(baseApk), 'aapt2 link 必须成功')

    // 在标准 JVM 中运行纯逻辑行为验收（验证状态机、分档算法、WAV 合成、通知投递与防闪烁逻辑）
    const driverPath = path.join(tmp, 'ExperienceLogicDriver.java')
    writeFileSync(driverPath, `
package io.github.flizzywine.dshtavern.bionic;

import java.util.HashMap;
import java.util.Map;

public final class ExperienceLogicDriver {
    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError("FAIL: " + msg);
    }

    public static void main(String[] args) {
        // 1. WakeLockArbiter 状态机与策略
        final int[] acquires = {0};
        final int[] releases = {0};
        final int[] schedules = {0};
        final int[] cancels = {0};
        final Runnable[] pending = {null};
        WakeLockArbiter arbiter = new WakeLockArbiter(8000L, new WakeLockArbiter.Ops() {
            public boolean acquire() { acquires[0]++; return true; }
            public void release() { releases[0]++; }
            public void schedule(long delayMs, Runnable task) { schedules[0]++; pending[0] = task; }
            public void cancel(Runnable task) { if (pending[0] == task) { cancels[0]++; pending[0] = null; } }
        });
        arbiter.sync(false);
        check(!arbiter.isHeld() && acquires[0] == 0, "空闲不持锁");
        arbiter.sync(true);
        arbiter.sync(true);
        check(arbiter.isHeld() && acquires[0] == 1, "活跃只持锁一次");
        arbiter.sync(false);
        arbiter.sync(false);
        check(arbiter.isHeld() && arbiter.isReleaseScheduled() && schedules[0] == 1, "重复空闲不叠加宽限计时");
        arbiter.sync(true);
        check(arbiter.isHeld() && !arbiter.isReleaseScheduled() && cancels[0] == 1 && releases[0] == 0, "宽限期新任务取消释放");
        arbiter.sync(false);
        pending[0].run();
        check(!arbiter.isHeld() && releases[0] == 1, "宽限到期释放唤醒锁");
        arbiter.sync(true);
        arbiter.releaseImmediately();
        check(!arbiter.isHeld() && releases[0] == 2, "releaseImmediately 立即释放");
        check(!WakeLockArbiter.shouldHold(true, false, true, false, false, 0, false), "默认按需模式下纯空闲不持锁");
        check(WakeLockArbiter.shouldHold(true, false, true, false, false, 1, false), "活跃对话轮次应持锁");
        check(WakeLockArbiter.shouldHold(true, true, true, false, false, 0, false), "始终保活模式进程存活即持锁");
        check(!WakeLockArbiter.shouldHold(false, true, true, true, true, 3, true), "用户关闭开关永不持锁");

        // 2. ThermalMonitor 设备分档与 30s 冷却迟滞
        check(ThermalMonitor.classifyDevice(true, 8L << 30, 8, 33) == ThermalMonitor.DeviceTier.LOW, "lowRam 归为 LOW");
        check(ThermalMonitor.classifyDevice(false, 4L << 30, 8, 31) == ThermalMonitor.DeviceTier.LOW, "<5GiB 归为 LOW");
        check(ThermalMonitor.classifyDevice(false, 8L << 30, 8, 0) == ThermalMonitor.DeviceTier.STANDARD, "8GB 无 MPC 归为 STANDARD");
        check(ThermalMonitor.classifyDevice(false, 12L << 30, 8, 33) == ThermalMonitor.DeviceTier.HIGH, "12GB+MPC33 归为 HIGH");
        check(ThermalMonitor.chooseUvThreadpoolSize(ThermalMonitor.DeviceTier.LOW, 8, false) == 2, "低配机线程池压至 2");
        check(ThermalMonitor.chooseUvThreadpoolSize(ThermalMonitor.DeviceTier.HIGH, 8, true) == 2, "热降载线程池压至 2");
        check(ThermalMonitor.chooseUvThreadpoolSize(ThermalMonitor.DeviceTier.HIGH, 8, false) == 4, "高配机常规上限 4");

        ThermalMonitor.HysteresisState hs = new ThermalMonitor.HysteresisState(30_000L);
        check(!hs.onStatus(1, 1000L) && !hs.isThrottled(), "LIGHT 不降载");
        check(hs.onStatus(2, 2000L) && hs.isThrottled(), "MODERATE 立刻降载");
        check(!hs.onStatus(0, 5000L) && hs.isThrottled(), "刚降温仍保持降载");
        check(!hs.tick(34_999L) && hs.isThrottled(), "未满 30s 不恢复");
        check(hs.tick(35_000L) && !hs.isThrottled(), "满 30s 恢复正常");
        check(hs.onStatus(3, 40_000L) && hs.isThrottled(), "SEVERE 再次降载");
        hs.onStatus(1, 45_000L);
        hs.onStatus(2, 60_000L);
        check(!hs.tick(80_000L) && hs.isThrottled(), "冷却中途回温重置冷却计时");
        check(!hs.isSustainedThrottled(99_999L, 60_000L), "持续温热未满 60s 不收紧启动线程池");
        check(hs.isSustainedThrottled(100_000L, 60_000L), "持续温热满 60s 才收紧启动线程池");
        hs.onStatus(1, 105_000L);
        check(!hs.isSustainedThrottled(110_000L, 60_000L), "已回落进冷却期时不再锁死启动线程池");

        java.io.File cacheRoot = new java.io.File(System.getProperty("java.io.tmpdir"), "dsh-cc-test-" + System.nanoTime());
        java.io.File slotDir = new java.io.File(new java.io.File(cacheRoot, "runtimes"), "0.3.0-rc.2");
        slotDir.mkdirs();
        java.io.File slotCache = TavernService.compileCacheDirFor(cacheRoot, "0.3.0-rc.2");
        check(slotCache.getPath().endsWith("runtimes" + java.io.File.separator + "0.3.0-rc.2" + java.io.File.separator + "cache" + java.io.File.separator + "node-compile-cache"),
                "已存在槽位使用按槽位隔离的 NODE_COMPILE_CACHE 目录");
        java.io.File fallbackCache = TavernService.compileCacheDirFor(cacheRoot, "../bad");
        check(fallbackCache.getPath().endsWith("tmp" + java.io.File.separator + "node-compile-cache"),
                "非法或缺失槽位安全回落到 tmp/node-compile-cache");
        slotDir.delete();
        new java.io.File(cacheRoot, "runtimes").delete();
        cacheRoot.delete();

        // 3. HapticSoundEngine 马达分级、去重与 WAV 合成
        check(HapticSoundEngine.classifyMotor(false, 35, true, true, true) == HapticSoundEngine.MotorTier.NONE, "无马达归为 NONE");
        check(HapticSoundEngine.classifyMotor(true, 31, true, true, true) == HapticSoundEngine.MotorTier.LINEAR_PRIMITIVE, "API31+原语归为 LINEAR_PRIMITIVE");
        check(HapticSoundEngine.classifyMotor(true, 30, true, true, true) == HapticSoundEngine.MotorTier.LINEAR_TUNED, "API30 不走原语，归为 LINEAR_TUNED");
        check(HapticSoundEngine.classifyMotor(true, 35, false, false, true, true, Float.NaN, false) == HapticSoundEngine.MotorTier.LINEAR_TUNED, "TICK+CLICK 支持即可归为 LINEAR_TUNED");
        check(HapticSoundEngine.classifyMotor(true, 35, false, false, false, true, Float.NaN, true) == HapticSoundEngine.MotorTier.LINEAR_AMPLITUDE, "OPlus 线性马达+振幅控制归为 LINEAR_AMPLITUDE");
        check(HapticSoundEngine.classifyMotor(true, 35, false, false, false, false, Float.NaN, true) == HapticSoundEngine.MotorTier.LINEAR_TUNED, "OPlus 线性马达无独立振幅时归为 LINEAR_TUNED");
        check(HapticSoundEngine.classifyMotor(true, 34, false, false, false, true, 170f, false) == HapticSoundEngine.MotorTier.LINEAR_AMPLITUDE, "LRA 谐振频率 170Hz+振幅归为 LINEAR_AMPLITUDE");
        check(!HapticSoundEngine.isLinearResonantFrequency(Float.NaN) && !HapticSoundEngine.isLinearResonantFrequency(40f) && HapticSoundEngine.isLinearResonantFrequency(235f), "LRA 谐振频率区间判定准确");
        check(HapticSoundEngine.classifyMotor(true, 34, false, false, true) == HapticSoundEngine.MotorTier.AMPLITUDE_WAVE, "仅支持振幅归为 AMPLITUDE_WAVE");
        check(HapticSoundEngine.classifyMotor(true, 34, false, false, false) == HapticSoundEngine.MotorTier.BASIC_MOTOR, "转子马达归为 BASIC_MOTOR");
        check(HapticSoundEngine.MotorTier.LINEAR_PRIMITIVE.fineCapable
                && HapticSoundEngine.MotorTier.LINEAR_TUNED.fineCapable
                && HapticSoundEngine.MotorTier.LINEAR_AMPLITUDE.fineCapable, "前三档线性马达支持细震");
        check(!HapticSoundEngine.MotorTier.AMPLITUDE_WAVE.fineCapable && !HapticSoundEngine.MotorTier.BASIC_MOTOR.fineCapable, "后两档屏蔽细震");
        check(HapticSoundEngine.isFineOnlyKind("detent") && HapticSoundEngine.isFineOnlyKind("stream") && !HapticSoundEngine.isFineOnlyKind("tap"), "细震语义分类正确");
        check(HapticSoundEngine.shouldAllowHaptic(HapticSoundEngine.MotorTier.AMPLITUDE_WAVE, "stream", true, true, false), "未识别线性马达时允许用户手动开启流式微震");
        check(!HapticSoundEngine.shouldAllowHaptic(HapticSoundEngine.MotorTier.AMPLITUDE_WAVE, "stream", true, true, true), "热降载时仍抑制流式微震");
        check(!HapticSoundEngine.shouldAllowHaptic(HapticSoundEngine.MotorTier.AMPLITUDE_WAVE, "detent", true, false, false), "未手动覆写时普通振幅马达默认跳过细碎刻度");
        check(HapticSoundEngine.shouldAllowHaptic(HapticSoundEngine.MotorTier.AMPLITUDE_WAVE, "detent", true, true, false), "手动开启微震覆写后放行细碎刻度");
        check(!HapticSoundEngine.shouldAllowHaptic(HapticSoundEngine.MotorTier.NONE, "stream", true, true, false), "无振动马达永不放行");
        String probe = HapticSoundEngine.formatProbeSummary(35, true, true, "0/0/0/0", "0/0/0", 235f, 18.2f, "svc", "");
        check(probe.contains("sdk=35") && probe.contains("amp=1") && probe.contains("freq=235Hz") && probe.contains("oplus=svc"), "探测摘要格式准确");
        String probeErr = HapticSoundEngine.formatProbeSummary(35, true, false, "-", "-", Float.NaN, Float.NaN, "none", "freq:SecurityException");
        check(probeErr.contains("freq=na") && probeErr.contains("err=freq:SecurityException"), "探测异常会写入摘要");

        Map<String, Long> ledger = new HashMap<>();
        check(HapticSoundEngine.shouldTriggerOnce(ledger, "k1", 1000L, 5000L), "首次完成触发");
        check(!HapticSoundEngine.shouldTriggerOnce(ledger, "k1", 4000L, 5000L), "5s 内同 key 去重");
        check(HapticSoundEngine.shouldTriggerOnce(ledger, "k1", 6000L, 5000L), "超过 5s 允许再次触发");

        byte[] wav = HapticSoundEngine.synthesizeTwoToneWavBytes(587.33, 880.0, 90, 140);
        check(wav.length > 44 && wav[0] == 'R' && wav[1] == 'I' && wav[2] == 'F' && wav[3] == 'F'
                && wav[8] == 'W' && wav[9] == 'A' && wav[10] == 'V' && wav[11] == 'E', "WAV 头有效");
        boolean nonZero = false;
        for (int i = 44; i < wav.length; i++) if (wav[i] != 0) { nonZero = true; break; }
        check(nonZero, "WAV 音频数据非静音");

        // 4. SessionNotifier 投递计划与前台抑制
        SessionNotifier.DeliveryPlan p1 = SessionNotifier.planDelivery(SessionNotifier.AlertType.DONE, true, null);
        check(SessionNotifier.CHANNEL_DONE.equals(p1.channelId) && !p1.onlyAlertOnce && !p1.cancelBeforePost, "首次完成投递计划");
        SessionNotifier.DeliveryPlan p2 = SessionNotifier.planDelivery(SessionNotifier.AlertType.FAILED, true, SessionNotifier.CHANNEL_DONE);
        check(SessionNotifier.CHANNEL_FAILED.equals(p2.channelId) && p2.cancelBeforePost, "跨通道切换先 cancel 再 notify");
        SessionNotifier.DeliveryPlan p3 = SessionNotifier.planDelivery(SessionNotifier.AlertType.DONE, false, SessionNotifier.CHANNEL_FAILED);
        check(p3.onlyAlertOnce && !p3.cancelBeforePost, "静默更新走 onlyAlertOnce");
        check(SessionNotifier.shouldSuppressForForeground(true, true, "s1", "s1"), "前台同会话抑制通知");
        check(!SessionNotifier.shouldSuppressForForeground(true, true, "s1", "s2"), "前台不同会话照常提醒");
        check(!SessionNotifier.shouldSuppressForForeground(false, true, "s1", "s1"), "后台照常提醒");
        check(!SessionNotifier.shouldSuppressForForeground(true, false, "s1", "s1"), "在启动页照常提醒");

        // 5. LiveStatusController 能力诊断、芯片截断与空态防闪烁
        LiveStatusController.Capability cap1 = LiveStatusController.evaluateCapability(true, true, 0, false, false);
        check(cap1.supported && cap1.ready && "android16".equals(cap1.backend), "Android 16 实时更新就绪");
        LiveStatusController.Capability cap2 = LiveStatusController.evaluateCapability(false, false, 2, true, false);
        check(cap2.supported && cap2.ready && "hyperos".equals(cap2.backend), "HyperOS 焦点通知就绪");
        LiveStatusController.Capability cap3 = LiveStatusController.evaluateCapability(true, true, 2, true, true);
        check(cap3.supported && !cap3.ready && cap3.channelBlocked, "渠道关闭时 ready=false");
        check("1 条回复 · 2 张插图".equals(LiveStatusController.resultSummary(3, 2, 0, 0)), "正文配图分开汇总");
        check("思考中".equals(LiveStatusController.phaseLabel("think")), "思考阶段");
        check("绘图中".equals(LiveStatusController.phaseLabel("image")), "绘图阶段");
        check("写作中".equals(LiveStatusController.phaseLabel("unknown")), "未知阶段回退");
        check("写作中".equals(LiveStatusController.runningChip(1)), "单会话恢复写作中");
        check("2个生成中".equals(LiveStatusController.runningChip(2)), "胶囊直接展示并发数");
        check("99+生成中".equals(LiveStatusController.runningChip(100)), "大量会话保持六字以内");
        check("一二三四五六".equals(LiveStatusController.trimChip("一二三四五六七八", LiveStatusController.StateKind.RUNNING)), "短词截断至 6 字");
        check("等你选".equals(LiveStatusController.trimChip("   ", LiveStatusController.StateKind.ATTENTION)), "空词回退默认状态词");
        check(LiveStatusController.shouldHoldOnIdle(LiveStatusController.StateKind.RUNNING, false, false), "RUNNING 转空态短暂缓冲防闪烁");
        check(!LiveStatusController.shouldHoldOnIdle(LiveStatusController.StateKind.DONE, false, false), "DONE 转空态直接撤销");
        check(!LiveStatusController.shouldHoldOnIdle(LiveStatusController.StateKind.RUNNING, true, false), "显式清理直接撤销");

        // 6. NativeAppBridge edge-to-edge 安全区像素换算、格式化与键盘避让归零
        float[] portrait = NativeAppBridge.computeWebSafeAreaCssPx(108, 0, 66, 0, 2.75f);
        check(Math.abs(portrait[0] - 39.27f) < 0.001f && portrait[1] == 0f
                && Math.abs(portrait[2] - 24f) < 0.001f && portrait[3] == 0f, "2.75x 竖屏安全区换算精确");
        float[] legacyInsets = NativeAppBridge.computeWebSafeAreaCssPx(108, 0, 0, 0, 2.75f);
        check(Math.abs(legacyInsets[0] - 39.27f) < 0.001f && legacyInsets[2] == 0f, "旧内核已留出底边距时不得叠加安全区");
        float[] landscape = NativeAppBridge.computeWebSafeAreaCssPx(72, 120, 48, 96, 3.0f);
        check(landscape[0] == 24f && landscape[1] == 40f && landscape[2] == 16f && landscape[3] == 32f, "横屏四边挖孔/导航栏换算正确");
        float[] badDensity = NativeAppBridge.computeWebSafeAreaCssPx(36, 0, 24, 0, 0f);
        check(badDensity[0] == 36f && badDensity[2] == 24f, "异常 density 安全回退 1.0");
        check("0px".equals(NativeAppBridge.formatCssPx(0f)), "0px 格式化");
        check("0px".equals(NativeAppBridge.formatCssPx(-5f)), "负值归零");
        check("36px".equals(NativeAppBridge.formatCssPx(36f)), "整数不带小数尾");
        check("24.5px".equals(NativeAppBridge.formatCssPx(24.50f)), "一位小数去尾零");
        check("39.27px".equals(NativeAppBridge.formatCssPx(39.27f)), "两位小数保留");
        String pushJs = NativeAppBridge.buildSafeAreaPushJs(39.27f, 0f, 24f, 0f);
        check(pushJs.contains("--dsha-safe-area-inset-top','39.27px'")
                && pushJs.contains("--dsha-safe-area-inset-bottom','24px'")
                && pushJs.contains("dshNativeEdgeToEdge='1'")
                && pushJs.contains("dsh-tavern:safe-area"), "推送脚本包含四边 CSS 变量与事件");

        // 7. 依据 WebView 实际版本选择由谁缩短视口，不能从 Android 版本推断。
        check(!MainActivity.supportsImeViewport(null), "未知版本使用布局兼容路径");
        check(!MainActivity.supportsImeViewport("unknown"), "非数字版本兼容");
        check(!MainActivity.supportsImeViewport("138.0.7204.0"), "M138 缩短 WebView");
        check(MainActivity.supportsImeViewport("139.0.7258.0"), "M139 起由内核调整可视区");
        check(MainActivity.supportsImeViewport("145.0.7632.218"), "新内核不能重复扣除键盘高度");

        check(!DrawerMotion.canCloseSession(1, false), "慢会话或未完成首帧时不能离开真实列表");
        check(DrawerMotion.canCloseSession(1, true), "热会话首帧就绪后立即允许进入，不等待固定时长");
        check(DrawerMotion.canCloseSession(0, false), "普通关抽屉不受切换锁限制");
        check(DrawerMotion.contentOffset(0, 360, 32) == 0, "关闭时正文必须准确归位");
        check(DrawerMotion.contentOffset(.5f, 300, 32) == 15, "拖动半程正文只轻移");
        check(DrawerMotion.contentOffset(1, 600, 32) == 32, "宽屏正文位移有上限");
        check(DrawerMotion.durationMs(false, -1) == DrawerMotion.durationMs(false, 1), "时长不受位移符号影响");
        check(DrawerMotion.durationMs(false, 1) < DrawerMotion.durationMs(true, 1), "关闭比打开更快");
        check(DrawerMotion.durationMs(true, .01f) >= 90, "短距离松手不会突然跳到终点");
        for (int i = 1; i <= 100; i++) {
            float distance = i / 100f;
            check(DrawerMotion.durationMs(true, distance) >= DrawerMotion.durationMs(true, distance - .01f), "距离越长时长不减");
        }
        check(DrawerMotion.position(0, 120, 300) == .4f, "跟手位移按实际侧栏宽度计算");
        check(DrawerMotion.position(.4f, -150, 300) == 0 && DrawerMotion.position(.4f, 400, 300) == 1, "反向拖动不能越界");
        check(DrawerMotion.settle(.4f, 0, false, false) && !DrawerMotion.settle(.6f, 0, true, false), "开合门槛对称");
        check(!DrawerMotion.settle(.9f, -900, true, false) && DrawerMotion.settle(.1f, 900, false, false), "快速反向滑动按速度收场");
        check(DrawerMotion.settle(.1f, -900, true, true) && !DrawerMotion.settle(.9f, 900, false, true), "手势取消回原位");
        check(DrawerMotion.matches("ABC", "中文 · 标签", true, "bc", true), "会话名称忽略大小写");
        check(DrawerMotion.matches("ABC", "中文 · 标签", false, "标签", false), "标签搜索");
        check(!DrawerMotion.matches("ABC", "中文", false, "", true), "仅收藏过滤");
        System.out.println("ALL_JAVA_LOGIC_OK");
    }
}
`, 'utf8')

    execFileSync(tc.javac, [
      '-encoding', 'UTF-8', '-source', '11', '-target', '11',
      '-classpath', `${classesDir}${path.delimiter}${tc.jar}`,
      '-d', harnessDir,
      driverPath,
    ], { stdio: 'pipe' })

    const out = execFileSync(tc.java, [
      '-cp', `${harnessDir}${path.delimiter}${classesDir}${path.delimiter}${tc.jar}`,
      'io.github.flizzywine.dshtavern.bionic.ExperienceLogicDriver',
    ], { encoding: 'utf8' })
    assert.match(out, /ALL_JAVA_LOGIC_OK/)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('服务端 android-native-events 桥接：过滤子代理/内部编辑，精准上报开始/等待/完成/失败与错误去重', async () => {
  assert.equal(isAndroidNativeEventsEnabled({}), false)
  assert.equal(isAndroidNativeEventsEnabled({ DSH_TAVERN_UPDATE_CHANNEL: 'apk' }), true)
  assert.equal(isAndroidNativeEventsEnabled({ DSH_TAVERN_ANDROID_EVENTS: '1' }), true)

  const handlers = new Map()
  const ctx = {
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(fn)
    },
  }
  const emit = (event, ...args) => {
    for (const fn of handlers.get(event) || []) fn(...args)
  }

  const lines = []
  const bridge = registerAndroidNativeEventBridge({
    ctx,
    enabled: true,
    backgroundAgentRunner: { owns: id => id === 'bg-child' },
    isSurfaceEditTurn: (_session, turn) => turn === 99,
    resolveSessionTitle: async id => (id === 's1' ? '清晨书店重逢\n第二章' : ''),
    writeLine: line => lines.push(line),
  })

  // 被过滤的事件：后台子代理与内部编辑轮
  emit('session/event', { id: 'bg-child' }, { type: 'turn/start', data: { turn: 1 } })
  emit('session/event', { id: 's1' }, { type: 'turn/start', data: { turn: 99 } })
  await new Promise(r => setTimeout(r, 15))
  assert.equal(lines.length, 0)
  assert.equal(bridge.activeCount(), 0)

  // 正常前台轮次：开始 -> 等待提问 -> 完成
  emit('session/event', { id: 's1' }, { type: 'turn/start', data: { turn: 1 } })
  assert.equal(bridge.activeCount(), 1)
  emit('session/event', { id: 's1' }, { type: 'ask/question', data: { prompt: '是否推开书店木门？' } })
  emit('session/event', { id: 's1' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(bridge.activeCount(), 0)

  // 失败轮次 + 紧随其后的 agent/error 应去重不重复报警
  emit('session/event', { id: 's2', header: { title: '测试会话' } }, { type: 'turn/start', data: { turn: 2 } })
  emit('session/event', { id: 's2' }, { type: 'turn/end', data: { turn: 2, reason: { kind: 'error', error: new Error('上游限流 429') } } })
  emit('agent/error', { agent: { session: { id: 's2' } }, error: new Error('上游限流 429') })
  await new Promise(r => setTimeout(r, 20))

  const events = lines.map(l => {
    assert.ok(l.startsWith('DSH_NATIVE_EVENT '))
    return JSON.parse(l.slice('DSH_NATIVE_EVENT '.length))
  })
  assert.deepEqual(events.map(e => e.kind), ['turn_start', 'attention', 'turn_done', 'turn_start', 'turn_failed'])
  assert.equal(events[0].title, '清晨书店重逢 第二章')
  assert.equal(events[1].detail, '是否推开书店木门？')
  assert.equal(events[4].error, '上游限流 429')
})

test('灵动岛并发快照按事件顺序聚合，等待优先，结束后只保留活跃会话', async () => {
  const handlers = {}
  const events = []
  let release
  const slowTitle = new Promise(resolve => { release = resolve })
  registerAndroidNativeEventBridge({
    enabled: true,
    ctx: { on: (key, fn) => { handlers[key] = fn } },
    resolveSessionTitle: id => id === 'A' ? slowTitle : '书店',
    writeLine: line => events.push(JSON.parse(line.slice('DSH_NATIVE_EVENT '.length))),
  })
  const send = (id, type, data = {}) => handlers['session/event']({ id }, { type, data })
  send('A', 'turn/start')
  send('B', 'turn/start')
  send('B', 'approval/asked', { reason: '继续吗？' })
  send('A', 'approval/policy')
  send('B', 'approval/decided')
  send('A', 'turn/end', { reason: 'error' })
  handlers['agent/error']({ agent: { session: { id: 'A' } } })
  send('B', 'turn/end')
  send('C', 'turn/start')
  send('C', 'turn/end', { reason: 'aborted' })
  release('站台')
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(events.map(e => e.activeCount), [1, 2, 2, 2, 1, 0, 1, 0])
  assert.deepEqual(events[1].activeSessions.map(s => s.title), ['站台', '书店'])
  assert.ok(events[1].activeSessions.every(s => s.startedAt > 0 && !s.waiting))
  assert.equal(events[2].activeSessions[0].sessionId, 'B')
  assert.equal(events[2].activeSessions[0].detail, '继续吗？')
  assert.equal(events[3].kind, 'attention_resolved')
  assert.ok(events[3].activeSessions.every(s => !s.waiting))
  assert.equal(events[4].sessionId, 'A')
  assert.deepEqual(events[4].activeSessions.map(s => s.sessionId), ['B'])
  assert.equal(events[5].lastFailureId, 'A')
  assert.deepEqual([events[5].done, events[5].failed], [1, 1])
  assert.deepEqual([events[7].done, events[7].failed, events[7].aborted], [0, 0, 1])
})

function liveEvents() {
  const handlers = {}
  const events = []
  const bridge = registerAndroidNativeEventBridge({
    enabled: true,
    ctx: { on: (key, fn) => { handlers[key] = fn } },
    writeLine: line => events.push(JSON.parse(line.slice('DSH_NATIVE_EVENT '.length))),
  })
  const session = { id: 'story' }
  const send = (type, data = {}) => handlers['session/event'](session, { type, data })
  const stream = frame => handlers['agent/assistant-stream']({ agent: { session }, frame })
  return { events, bridge, send, stream }
}

test('灵动岛只传阶段与字数，合并高频文本，重试清零且等待不被覆盖', async () => {
  const { send, stream, events } = liveEvents()
  send('turn/start')
  const chunk = (type, text, attemptId = 'one') => stream({ type: 'chunk', attemptId, chunk: { type, text } })
  stream({ type: 'start', attemptId: 'one' })
  chunk('reasoning-delta', '隐私思考')
  chunk('tool-call-delta', '工具参数')
  send('tool/call', { callId: 1, name: 'query_lorebook' })
  send('tool/call', { callId: 2, name: 'read_lorebook' })
  send('approval/asked')
  send('compaction/start')
  send('compaction/end')
  send('approval/decided')
  send('tool/result', { message: { toolCallId: 1 } })
  send('tool/result', { message: { toolCallId: 2 } })
  send('llm/retry', { retry: 2, delayMs: 5000 })
  stream({ type: 'start', attemptId: 'two' })
  chunk('text-delta', '过期的正文')
  for (let i = 0; i < 100; i++) chunk('text-delta', ' 猫🐈\n', 'two')
  send('turn/end')
  await new Promise(resolve => setImmediate(resolve))
  const rows = events.flatMap(e => e.activeSessions)
  assert.ok(rows.some(s => s.phase === 'think'))
  assert.ok(rows.some(s => s.phase === 'tool'))
  assert.ok(rows.some(s => s.phase === 'lorebook'))
  assert.ok(rows.some(s => s.phase === 'compact' && s.waiting))
  assert.ok(rows.some(s => s.phase === 'retry' && s.retry === 2 && s.retryAt > s.startedAt))
  assert.ok(events.length < 20)
  assert.equal(events.at(-1).characters, 200)
  assert.doesNotMatch(JSON.stringify(events), /隐私思考|工具参数|过期的正文|猫/)
})

test('持久化插图与正文共享会话，正文结束后继续跟踪出图，删除和失败清理状态', async t => {
  const { send, events, bridge } = liveEvents()
  const dataRoot = mkdtempSync(path.join(os.tmpdir(), 'android-live-media-'))
  t.after(() => rmSync(dataRoot, { recursive: true, force: true }))
  const media = createPluginMedia({
    dataRoot, store: createProfileDataStore({ dataRoot }),
    onMediaChange: bridge.mediaChanged, onChatRemoved: bridge.chatRemoved,
  })
  const input = { chatId: 'chat', sessionId: 'story', owner: 'art', turn: 1, key: 'v', currentKey: 'v',
    item: { kind: 'dsh-tavern-image/image', status: 'pending' } }
  send('turn/start')
  const a = await media.attach(input)
  const b = await media.attach(input)
  const change = (itemId, changes) => media.patch({ chatId: 'chat', owner: 'art', itemId, changes })
  await change(a.id, { progress: 0.3 })
  send('turn/end')
  await change(a.id, { status: 'ready' })
  await change(b.id, { status: 'failed' })
  assert.equal(bridge.activeCount(), 0)
  const c = await media.attach(input)
  await media.remove({ chatId: 'chat', owner: 'art', itemId: c.id })
  assert.equal(bridge.activeCount(), 0)
  await media.attach(input)
  await media.removeChat('chat')
  assert.equal(bridge.activeCount(), 0)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(events.every(e => e.activeCount <= 1))
  const ended = events.find(e => e.kind === 'turn_done')
  assert.equal(ended.turnCount, 0)
  assert.equal(ended.activeSessions[0].phase, 'image')
  assert.equal(ended.activeSessions[0].images, 2)
  assert.equal(events.find(e => e.kind === 'image_done').activeSessions[0].pictures, 1)
  assert.equal(events.find(e => e.kind === 'image_failed').failed, 1)
  assert.equal(events.find(e => e.kind === 'image_failed').picturesDone, 1)
})

test('dsh-web-mobile 产物与温控/边缘渐隐样式保持最新同步', async () => {
  const result = await buildWebMobile({ check: true })
  assert.ok(result.clientBytes > 0)
  const clientJs = readFileSync(path.join(REPO, 'tavern-plugin/packages/dsh-web-mobile/lib/client.js'), 'utf8')
  assert.match(clientJs, /DshTavernNative/)
  assert.match(clientJs, /getSafeAreaInsets/)
  assert.match(clientJs, /dsh-tavern:safe-area/)
  assert.doesNotMatch(clientJs, /dsh-tavern:ime|__dshNativeIme|setImeSyncEnabled/)
  assert.match(clientJs, /--dsha-safe-area-inset-bottom/)
  assert.match(clientJs, /data-dsh-thermal="light"/)
  assert.match(clientJs, /data-dsh-native-webview="1"/)
  assert.match(clientJs, /dshNativeWebview/)
  assert.match(clientJs, /dsh-tavern-update-actions/)
  assert.match(clientJs, /\[data-chat-flow\]/)
  assert.match(clientJs, /data-dsh-edge-fade="both"/)
})

test('APK WebView 挂载 dsh-web-mobile 后隐藏主界面检查更新、更新源与离线安装包控件，仅保留版本号与设置同行', async t => {
  const tavernClient = readFileSync(path.join(REPO, 'tavern-plugin/lib/client.js'), 'utf8')
  const tavernCss = readFileSync(path.join(REPO, 'tavern-plugin/lib/client-assets/tavern.css'), 'utf8')
  const mobileClient = readFileSync(path.join(REPO, 'tavern-plugin/packages/dsh-web-mobile/lib/client.js'), 'utf8')

  const shell = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/tavern.css">
<style>
:root{
  --dsw-alias-label-primary:#231f18; --dsw-alias-label-secondary:#6b655c; --dsw-alias-label-tertiary:#8d877d;
  --dsw-alias-border-l2:#e2dcd1; --dsw-alias-border-l3:#d8d1c5; --dsw-alias-bg-base:#faf9f5;
  --dsw-specific-sidebar-fill:#f7f3ec; --dsw-specific-input-major:#fffdf9;
  --dsw-alias-interactive-bg-hover:#efe8dc; --dsw-alias-button-elevated-fill:#fffdf9;
  --dsw-alias-button-floating-hover:#f2ece2; --dsw-alias-brand-primary:#c8703c;
}
html,body{margin:0;height:100%}
.hRoot{height:100%;display:flex;flex-direction:column;padding:6px 12px;box-sizing:border-box;background:var(--dsw-specific-sidebar-fill)}
.hRegion{min-height:0;flex:1;display:flex;flex-direction:column;overflow:hidden}
.hFootArea{flex:none;display:flex;flex-direction:column}
.hSettingsArea{flex:none;width:100%;min-width:0;display:flex;padding:4px 0}
.hLauncher{position:relative;display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 10px;border:0;border-radius:10px;background:#ece4d6;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;cursor:pointer}
</style></head>
<body class="dsh-tavern-shell-active">
<div data-slot="root"><div class="host_frame" data-mobile-nav="frame" data-sidebar-drawer>
  <div class="host_sidebarCol" style="position:fixed;inset:0;z-index:1300">
    <div class="hRoot">
      <div class="hRegion"><div data-slot="sidebar.workspaces"><main id="sidebar"></main></div></div>
      <div class="hFootArea"><div class="hSettingsArea" data-slot="sidebar.settings"><div><div data-slot="settings.launcher"><button class="hLauncher" data-signed-out="true" data-collapsed="false"><span>···</span><span>设置</span></button></div></div></div></div>
    </div>
  </div>
</div></div>
</body></html>`

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await page.route('http://tavern.test/**', async route => {
    const url = route.request().url()
    if (url.endsWith('/tavern.css')) return route.fulfill({ contentType: 'text/css', body: tavernCss })
    if (!url.includes('/api/dsh-tavern/')) return route.fulfill({ contentType: 'text/html', body: shell })
    const method = new URL(url).pathname.split('/').at(-1)
    const responses = {
      getUpdateStatus: { status: { phase: 'update-available', host: 'cli', currentVersion: '3.7.0', currentCommit: 'a390af1c0ffee5', latestCommit: '6e511e9d4f00d', checkWarning: '缓存延迟' } },
      listCards: { cards: [] },
      getCardOrganization: { organization: { groups: [], assignments: {} } },
      listSessions: { sessions: [] },
      getHostCompatibility: {},
      confirmSessionPatch: {},
      getActiveInterfaceSkin: { css: '' },
    }
    return route.fulfill({ json: { ok: true, ...(responses[method] || {}) } })
  })
  await page.goto('http://tavern.test/')
  await page.evaluate(() => {
    window.DshTavernNative = { getCapabilities: () => '{}', getSafeAreaInsets: () => '{}' }
  })
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={plugins:{},load(d){this.plugins[d.id]=d.factory(name=>name==='react'?modules.react:name==='react/jsx-runtime'?{jsx:modules.react.createElement,jsxs:modules.react.createElement,Fragment:modules.react.Fragment}:{});}};` })
  await page.addScriptTag({ content: mobileClient })
  await page.addScriptTag({ content: tavernClient })
  await page.evaluate(() => {
    const slots = {}, noop = () => () => {}
    const sessionState = { current: '', byId: {} }
    const mobileCtx = {
      inject() { return { dispose() {} } },
      effect(run) { return run() },
      locale: { register: noop, bind: () => k => k, t: k => k },
      slots: { inject(_n, run) { return run() }, register() { return noop } },
      layout: { toggleSidebar() {}, subscribe: noop, getSnapshot: () => ({}) },
      sessionLogDownload: {},
      sessions: { list: { getSnapshot: () => sessionState, subscribe: noop } },
    }
    window.__ModuleLoader__.plugins['dsh-web-mobile'].apply(mobileCtx)

    const tavernCtx = {
      inject() { return { dispose() {} } },
      get() {}, provide() {},
      effect(run, label) { return ['dsh-tavern: Tavern workspace browser'].includes(label) ? run() : () => {} },
      slots: { inject(_name, run) { return run() }, register(spec, component) { slots[spec.id || spec.name] = component; return () => {} } },
      sessions: { subagentAddress: () => null, refresh: async () => {}, list: { getSnapshot: () => sessionState }, binding: () => null },
      workspaces: {}, betterSidebar: { openTab() {} },
      layout: { toggleSidebar() {} },
      tavernSessionSignals: { subscribe: noop },
    }
    window.__ModuleLoader__.plugins['dsh-tavern-plugin'].apply(tavernCtx)
    const React = modules.react
    modules['react-dom/client'].createRoot(document.querySelector('#sidebar')).render(React.createElement(slots['sidebar.workspaces'], {
      wide: true, useSessions: select => select(sessionState), useWorkspaces: select => select({ items: [] }), renderSlot: () => null,
    }))
  })

  await page.locator('.dsh-tavern-sidebar:not(.collapsed)').waitFor({ state: 'attached' })
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-update-identity')?.textContent?.includes('v3.7.0'))
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--dsh-tavern-host-settings-inset').trim() !== '')

  const metrics = await page.evaluate(() => {
    const pill = document.querySelector('.hLauncher').getBoundingClientRect()
    const identity = document.querySelector('.dsh-tavern-update-identity').getBoundingClientRect()
    const update = document.querySelector('.dsh-tavern-update').getBoundingClientRect()
    const hit = document.elementFromPoint(pill.left + 12, (pill.top + pill.bottom) / 2)
    return {
      nativeAttr: document.documentElement.dataset.dshNativeWebview,
      checkVisible: Array.from(document.querySelectorAll('.dsh-tavern-update-button')).some(el => el.getClientRects().length > 0),
      sourceVisible: Array.from(document.querySelectorAll('.dsh-tavern-update-source')).some(el => el.getClientRects().length > 0),
      statusVisible: Array.from(document.querySelectorAll('.dsh-tavern-update-status[role="status"]')).some(el => el.getClientRects().length > 0),
      pillTop: Math.round(pill.top), pillBottom: Math.round(pill.bottom), pillRight: Math.round(pill.right),
      identityTop: Math.round(identity.top), identityBottom: Math.round(identity.bottom), identityLeft: Math.round(identity.left), identityWidth: Math.round(identity.width),
      updateHeight: Math.round(update.height),
      pillHit: hit?.closest('[data-slot="settings.launcher"]') ? 'settings' : (hit?.className || hit?.tagName || null),
    }
  })

  assert.equal(metrics.nativeAttr, '1')
  assert.deepEqual(await page.evaluate(() => {
    const box = document.createElement('div')
    box.innerHTML = [
      '<p>界面</p>',
      '<div data-chat-flow>',
      '<div data-message-bubble><span>玩家正文</span></div>',
      '<div class="dsh-tavern-user-bubble">酒馆玩家正文</div>',
      '<button type="button">加载更早</button>',
      '<div class="dsh-tavern-assistant">',
      '<div class="dsh-tavern-colored-markdown"><div class="G5Nw3G_markdown">',
      '<p>酒馆正文</p><pre><code>const x = 1</code></pre>',
      '<button type="button" class="prose-action"><span>复制</span></button>',
      '</div></div>',
      '<button type="button" class="dsh-tavern-assistant-fold"><b>摘要</b><span class="dsh-tavern-assistant-fold-hint">· 展开</span></button>',
      '<div class="dsh-tavern-story-floor-head"><span class="dsh-tavern-story-floor-no">第 1 楼</span></div>',
      '<div class="dsh-tavern-story-body"><p>楼正文</p></div>',
      '<div class="fork-bubbles"><div class="fork-bubble"><div class="fork-bubble-head"><span class="fork-bubble-name">角色</span></div><div class="fork-bubble-text"><span class="fork-bubble-line">台词</span><button type="button" class="fork-bubble-voice">播放语音</button></div></div></div>',
      '</div>',
      '</div>',
      '<label class="form-label">设置<input type="text" class="label-input"></label>',
      '<textarea></textarea><input><div contenteditable="true">输入</div>',
    ].join('')
    document.body.appendChild(box)
    const userSelect = selector => getComputedStyle(box.querySelector(selector)).userSelect
    const result = {
      content: [
        userSelect('[data-message-bubble]'),
        userSelect('.dsh-tavern-user-bubble'),
        userSelect('.dsh-tavern-colored-markdown p'),
        userSelect('.dsh-tavern-colored-markdown [class*="_markdown"]'),
        userSelect('.dsh-tavern-colored-markdown code'),
        userSelect('.dsh-tavern-story-body p'),
        userSelect('.fork-bubble-line'),
      ],
      chrome: [
        userSelect('p'),
        userSelect('[data-chat-flow]'),
        userSelect('.dsh-tavern-assistant'),
        userSelect('.fork-bubble-name'),
        userSelect('.form-label'),
      ],
      controls: [
        userSelect('[data-chat-flow] > button'),
        userSelect('.dsh-tavern-assistant-fold'),
        userSelect('.dsh-tavern-assistant-fold-hint'),
        userSelect('.prose-action'),
        userSelect('.prose-action span'),
        userSelect('.fork-bubble-voice'),
        userSelect('.dsh-tavern-story-floor-no'),
      ],
      inputs: [userSelect('textarea'), userSelect('input'), userSelect('[contenteditable]'), userSelect('.label-input')],
    }
    box.remove()
    return result
  }), {
    content: ['text', 'text', 'text', 'text', 'text', 'text', 'text'],
    chrome: ['none', 'none', 'none', 'none', 'none'],
    controls: ['none', 'none', 'none', 'none', 'none', 'none', 'none'],
    inputs: ['text', 'text', 'text', 'text'],
  }, 'APK 界面 chrome 与消息内控件不选字；正文与代码可长按选字复制，输入区仍可复制粘贴')
  assert.equal(metrics.checkVisible, false, '检查更新、离线安装包、进行更新按钮应全部隐藏')
  assert.equal(metrics.sourceVisible, false, '更新源下拉框应隐藏')
  assert.equal(metrics.statusVisible, false, '更新状态行应隐藏')
  assert.ok(metrics.identityWidth > 0 && metrics.identityLeft >= metrics.pillRight, '版本号应在设置按钮右侧可见：' + JSON.stringify(metrics))
  assert.ok(Math.abs((metrics.identityTop + metrics.identityBottom) / 2 - (metrics.pillTop + metrics.pillBottom) / 2) <= 4, '版本号与设置按钮应在同一行垂直对齐：' + JSON.stringify(metrics))
  assert.ok(metrics.updateHeight <= 44, '底栏应压缩为单行高度：' + JSON.stringify(metrics))
  assert.equal(metrics.pillHit, 'settings', '宿主设置按钮仍可正常点击')

  // 真实 DSH Markdown 代码块结构：语言标签在 [data-code-block-banner] 内，代码正文在 [data-code-block-content] 内。
  await page.evaluate(() => {
    const fixture = document.createElement('div')
    fixture.id = 'apk-code-selection-fixture'
    fixture.style.cssText = 'position:fixed;left:0;top:0;width:340px;z-index:99999;background:#fff;color:#000;padding:12px;font:16px/24px sans-serif;'
    fixture.innerHTML = [
      '<div data-chat-flow><div class="dsh-tavern-assistant"><div class="_markdown_x">',
      '<p id="apk-select-prose">正文开头</p>',
      '<div class="_block_x md-code-block">',
      '<div class="_bannerWrap_x"><div class="_banner_x" data-code-block-banner="true">',
      '<div class="_infostring_x" data-text-interaction-exclude="">typescript</div>',
      '<div class="_action_x"><button type="button" class="_copyButton_x">复制</button></div>',
      '</div></div>',
      '<div class="_content_x" data-code-block-content="true"><div><pre class="shiki"><code><span class="line">const answer = 42</span></code></pre></div></div>',
      '</div>',
      '</div></div></div>',
    ].join('')
    document.body.appendChild(fixture)
    window.__apkCopyClicks = 0
    fixture.querySelector('._copyButton_x').addEventListener('click', () => { window.__apkCopyClicks += 1 })
  })
  const codeFixture = page.locator('#apk-code-selection-fixture')
  const codeStyles = await page.evaluate(() => {
    const root = document.querySelector('#apk-code-selection-fixture')
    const userSelect = selector => getComputedStyle(root.querySelector(selector)).userSelect
    return {
      banner: userSelect('[data-code-block-banner]'),
      language: userSelect('[data-code-block-banner] [data-text-interaction-exclude]'),
      copy: userSelect('._copyButton_x'),
      code: userSelect('code'),
    }
  })
  assert.deepEqual(codeStyles, { banner: 'none', language: 'none', copy: 'none', code: 'text' }, '代码块工具栏语言标签仍禁选，代码内容保持可选')
  const dragSelection = async (from, to) => {
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await page.mouse.up()
    return page.evaluate(() => window.getSelection()?.toString() ?? '')
  }
  const languageBox = await codeFixture.locator('[data-code-block-banner] [data-text-interaction-exclude]').boundingBox()
  assert.ok(languageBox, '语言标签应可见')
  const labelOnly = await dragSelection(
    { x: languageBox.x + 2, y: languageBox.y + languageBox.height / 2 },
    { x: languageBox.x + languageBox.width - 2, y: languageBox.y + languageBox.height / 2 },
  )
  assert.equal(labelOnly.trim(), '', '单独拖选语言标签不应选中任何文字')
  const proseBox = await codeFixture.locator('#apk-select-prose').boundingBox()
  const codeBox = await codeFixture.locator('code').boundingBox()
  assert.ok(proseBox && codeBox, '正文和代码应可见')
  const mixedSelection = await dragSelection(
    { x: proseBox.x + 2, y: proseBox.y + proseBox.height / 2 },
    { x: codeBox.x + codeBox.width - 2, y: codeBox.y + codeBox.height / 2 },
  )
  assert.match(mixedSelection, /正文开头/)
  assert.match(mixedSelection, /const answer = 42/)
  assert.doesNotMatch(mixedSelection, /typescript/, '从正文拖选到代码不得混入工具栏语言标签')
  await codeFixture.locator('._copyButton_x').click()
  assert.equal(await page.evaluate(() => window.__apkCopyClicks), 1, '工具栏复制按钮仍可点击')
  await codeFixture.evaluate(node => node.remove())

  assert.deepEqual(await page.evaluate(() => {
    const box = document.createElement('div')
    box.innerHTML = [
      '<div id="story-flow" data-chat-flow="">',
      '<div data-chat-history="idle" style="display:flex"><button type="button">加载更早</button></div>',
      '<div data-slot="conversation.chat.flow">',
      '<div class="dsh-tavern-story-transcript-row dsh-tavern-story-older"><button type="button" class="dsh-tavern-btn">加载更早</button></div>',
      '<div class="dsh-tavern-story-transcript-row dsh-tavern-story-floor">正文</div>',
      '</div></div>',
      '<div id="native-flow" data-chat-flow="">',
      '<div data-chat-history="idle" style="display:flex"><button type="button">加载更早</button></div>',
      '<div data-slot="conversation.chat.flow"><span hidden data-story-fallback-session="s1"></span><div>原生消息</div></div>',
      '</div>',
    ].join('')
    document.body.appendChild(box)
    const result = {
      storyHostOlder: getComputedStyle(box.querySelector('#story-flow > [data-chat-history]')).display,
      storyTavernOlder: getComputedStyle(box.querySelector('#story-flow .dsh-tavern-story-older')).display,
      nativeHostOlder: getComputedStyle(box.querySelector('#native-flow > [data-chat-history]')).display,
    }
    box.remove()
    return result
  }), {
    storyHostOlder: 'none',
    storyTavernOlder: 'flex',
    nativeHostOlder: 'flex',
  }, '故事模式隐藏宿主原生「加载更早」仅保留酒馆按钮；原生/卡片回退模式保持宿主按钮可见')
})

test('APK 会话列表按住时保留当前行，松手或取消后应用最新快照', () => {
  const drawer = readFileSync(path.join(BIONIC_DIR, 'NativeSessionDrawer.java'), 'utf8')
  const list = drawer.slice(drawer.indexOf('ListView sessionList()'), drawer.indexOf('void select(Row row)'))
  assert.match(list, /ACTION_DOWN\) touchingSessions = handled;/)
  assert.match(drawer, /if \(pending != 0 \|\| \(\(touchingSessions \|\| .*&& data\.getBoolean\("collapsed"\)\)\) \{\s*deferredList = data;\s*return;/)
  assert.match(list, /ACTION_UP \|\| action == MotionEvent\.ACTION_CANCEL\) \{\s*touchingSessions = false;[\s\S]*post\([\s\S]*if \(!touchingSessions && open && !dragging\) flushList\(\)/)
  assert.match(drawer, /void hide\(\) \{\s*if \(cancelledRequest != 0 \|\| !DrawerMotion\.canCloseSession\(pending, sessionFrameReady\)\) return;\s*touchingSessions = false;/)
})
