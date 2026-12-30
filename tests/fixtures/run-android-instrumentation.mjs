import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Compile android/native/app/src + one Instrumentation fixture into an isolated
// test APK and run it on a connected emulator/device via `am instrument`.
// Never touches the installed dsh-tavern APK. One instrumentation run at a time
// per emulator — parallel instrumented suites steal each other's foreground
// windows and break visibility/animation assertions.
export function runAndroidInstrumentation({ repo, tmp, serial, fixtureJava, fixtureClass, okMarker, assets, extraArgs = {} }) {
  const sdk = process.env.ANDROID_HOME || path.join(os.homedir(), 'Android/Sdk')
  const jar = process.env.ANDROID_JAR || path.join(sdk, 'platforms/android-36/android.jar')
  const bt = process.env.BUILD_TOOLS || path.join(sdk, 'build-tools/36.0.0')
  const jdk = process.env.JAVA_HOME || path.join(os.homedir(), 'devtools/jdk-17.0.20.1+1')
  const javac = path.join(jdk, 'bin/javac')
  const java = path.join(jdk, 'bin/java')
  const d8 = path.join(bt, 'd8')
  const aapt2 = path.join(bt, 'aapt2')
  if (![jar, javac, java, d8, aapt2].every(p => existsSync(p))) {
    throw new Error('缺少 Android SDK / JDK 工具链')
  }

  const classesDir = path.join(tmp, 'classes')
  const dexDir = path.join(tmp, 'dex')
  mkdirSync(classesDir, { recursive: true })
  mkdirSync(dexDir, { recursive: true })
  const srcDir = path.join(repo, 'android/native/app/src')
  const javaFiles = readdirSync(srcDir, { recursive: true })
    .filter(file => file.endsWith('.java'))
    .map(file => path.join(srcDir, file))
  javaFiles.push(fixtureJava)
  try {
    execFileSync(javac, ['-nowarn', '-encoding', 'UTF-8', '-source', '11', '-target', '11',
      '-classpath', jar, '-d', classesDir, ...javaFiles], { stdio: 'pipe' })
  } catch (error) {
    throw new Error(`javac 编译失败：\n${String(error.stderr || error.message)}`)
  }
  const classFiles = readdirSync(classesDir, { recursive: true })
    .filter(file => file.endsWith('.class'))
    .map(file => path.join(classesDir, file))
  execFileSync(d8, ['--min-api', '30', '--lib', jar, '--output', dexDir, ...classFiles], { stdio: 'pipe' })

  const pkg = 'io.github.flizzywine.dshtavern.motiontest'
  const manifest = path.join(tmp, 'AndroidManifest.xml')
  const apk = path.join(tmp, 'motion-test.apk')
  writeFileSync(manifest, `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pkg}">
    <application><activity android:name="android.app.Activity" android:exported="true"/></application>
    <instrumentation android:name="${fixtureClass}" android:targetPackage="${pkg}"/>
  </manifest>`)
  execFileSync(aapt2, ['link', '-o', apk, '-I', jar, '--manifest', manifest, '--min-sdk-version', '30', ...(assets ? ['-A', assets] : [])])
  execFileSync('zip', ['-q', apk, 'classes.dex'], { cwd: dexDir })
  const key = path.join(tmp, 'test.jks')
  execFileSync(path.join(path.dirname(java), 'keytool'), ['-genkeypair', '-alias', 'test', '-keyalg', 'RSA',
    '-dname', 'CN=Test', '-keystore', key, '-storepass', 'android', '-keypass', 'android'], { stdio: 'pipe' })
  execFileSync(path.join(bt, 'apksigner'), ['sign', '--ks', key, '--ks-pass', 'pass:android', apk])

  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 60000 })
  const argFlags = Object.entries(extraArgs).flatMap(([k, v]) => ['-e', k, String(v)])
  adb('install', '-r', apk)
  try {
    const out = adb('shell', 'am', 'instrument', '-w', ...argFlags, `${pkg}/${fixtureClass}`)
    assert.match(out, new RegExp(`result=${okMarker}`), `Instrumentation 未通过：\n${out}`)
    return out
  } finally {
    try { adb('uninstall', pkg) } catch { /* best effort cleanup */ }
  }
}
