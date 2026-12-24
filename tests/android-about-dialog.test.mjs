import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const repoRoot = new URL('..', import.meta.url).pathname
const javaDir = join(repoRoot, 'android/native/app/src/io/github/flizzywine/dshtavern/bionic')
const mainActivityPath = join(javaDir, 'MainActivity.java')
const aboutDialogPath = join(javaDir, 'AboutDialog.java')
const noticesPath = join(repoRoot, 'THIRD_PARTY_NOTICES.md')

const [mainActivitySrc, aboutDialogSrc, noticesMd] = await Promise.all([
  readFile(mainActivityPath, 'utf8'),
  readFile(aboutDialogPath, 'utf8'),
  readFile(noticesPath, 'utf8'),
])

function resolveAndroidToolchain() {
  const jdk = process.env.JAVA_HOME || join(homedir(), 'devtools/jdk-17.0.20.1+1')
  const javac = join(jdk, 'bin/javac')
  const java = join(jdk, 'bin/java')
  const sdk = process.env.ANDROID_HOME || join(homedir(), 'Android/Sdk')
  const androidJar = process.env.ANDROID_JAR || join(sdk, 'platforms/android-36/android.jar')
  if (!existsSync(javac) || !existsSync(java) || !existsSync(androidJar)) return null
  return { javac, java, androidJar }
}

test('MainActivity wires bottom About button right after footerText and opens AboutDialog', () => {
  const footerIdx = mainActivitySrc.indexOf('footerText = versionText;')
  const aboutBtnIdx = mainActivitySrc.indexOf('baseButton("关于 · About", v -> showAboutDialog())')
  const scrollIdx = mainActivitySrc.indexOf('launcher = new ScrollView(this);')

  assert.ok(footerIdx > 0, 'footerText assignment should exist')
  assert.ok(aboutBtnIdx > footerIdx, 'About button should be added after footerText')
  assert.ok(scrollIdx > aboutBtnIdx, 'About button should be inside launcher container before ScrollView wrap')
  assert.match(mainActivitySrc, /private void showAboutDialog\(\)/)
  assert.match(mainActivitySrc, /AboutDialog\.show\(/)
})

test('AboutDialog and THIRD_PARTY_NOTICES cover required attributions and legal clauses in zh/en', () => {
  for (const needle of [
    'dsh-better-sidebar',
    'https://github.com/omdsh-dev/DSH-better-sidebar',
    'dsh-pocket',
    'https://github.com/shaobeichen/dsh-pocket',
    'dsh-web-mobile',
    'https://github.com/mexiaosqwq/dsh-web-mobile',
    'dsh-agy-link',
    'dsh-mnemon',
    'SillyTavern',
    'ST-Prompt-Template',
    'MagVarUpdate',
    'DeepSeek Harness (DSH)',
    'Flexoki',
    'PixiJS',
    'sharp',
    'Termux',
    'AGPL-3.0',
  ]) {
    assert.ok(aboutDialogSrc.includes(needle), `AboutDialog.java should mention ${needle}`)
    assert.ok(noticesMd.includes(needle), `THIRD_PARTY_NOTICES.md should mention ${needle}`)
  }
  assert.ok(aboutDialogSrc.includes('THIRD_PARTY_NOTICES.md'), 'AboutDialog.java should link THIRD_PARTY_NOTICES.md')
  assert.match(aboutDialogSrc, /"中文"/)
  assert.match(aboutDialogSrc, /"English"/)
  assert.match(aboutDialogSrc, /"关于 DSH Tavern"/)
  assert.match(aboutDialogSrc, /"About DSH Tavern"/)
})

test('Android Java sources compile cleanly and AboutDialog pure helpers work for zh/en locales', t => {
  const tc = resolveAndroidToolchain()
  if (!tc) {
    t.skip('Android SDK / JDK 17 not available in this environment')
    return
  }
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-about-dialog-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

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

  // Compile and run a small pure-JVM driver against AboutDialog's static logic helpers
  const driverSrc = join(tmp, 'AboutDialogDriver.java')
  writeFileSync(driverSrc, `
package io.github.flizzywine.dshtavern.bionic;

import java.util.Locale;

public class AboutDialogDriver {
    public static void main(String[] args) {
        if (AboutDialog.defaultEnglish(Locale.SIMPLIFIED_CHINESE)) throw new AssertionError("zh should default to Chinese");
        if (AboutDialog.defaultEnglish(Locale.TRADITIONAL_CHINESE)) throw new AssertionError("zh_TW should default to Chinese");
        if (AboutDialog.defaultEnglish(null)) throw new AssertionError("null locale should default to Chinese");
        if (!AboutDialog.defaultEnglish(Locale.US)) throw new AssertionError("en_US should default to English");
        if (!AboutDialog.defaultEnglish(Locale.JAPAN)) throw new AssertionError("ja_JP should default to English");

        String zhVer = AboutDialog.formatVersionLine(false, "3.5-rc10", "main@abc");
        if (!"安装包 3.5-rc10 · main@abc".equals(zhVer)) throw new AssertionError("unexpected zhVer: " + zhVer);
        String enVer = AboutDialog.formatVersionLine(true, "3.5-rc10", "main@abc");
        if (!"APK 3.5-rc10 · main@abc".equals(enVer)) throw new AssertionError("unexpected enVer: " + enVer);

        String zh = AboutDialog.plainTextNotice(false, "3.5-rc10", "main@abc");
        String en = AboutDialog.plainTextNotice(true, "3.5-rc10", "main@abc");

        String[] requiredCommon = {
            "dsh-web-mobile",
            "https://github.com/mexiaosqwq/dsh-web-mobile",
            "dsh-agy-link",
            "SillyTavern",
            "ST-Prompt-Template",
            "MagVarUpdate",
            "AGPL-3.0",
            "https://github.com/flizzywine/dsh-tavern"
        };
        for (String s : requiredCommon) {
            if (!zh.contains(s)) throw new AssertionError("zh notice missing: " + s);
            if (!en.contains(s)) throw new AssertionError("en notice missing: " + s);
        }
        if (!zh.contains("免责声明与法律义务") || !zh.contains("1. 按“现状”提供与无担保") || !zh.contains("6. 开源许可证与再分发义务")) {
            throw new AssertionError("zh legal sections incomplete");
        }
        if (!en.contains("Disclaimer & Legal Obligations") || !en.contains("1. Provided \\"AS IS\\" Without Warranty") || !en.contains("6. Open-Source License & Redistribution Obligations")) {
            throw new AssertionError("en legal sections incomplete");
        }
        System.out.println("OK zh=" + zh.length() + " en=" + en.length());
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
    'io.github.flizzywine.dshtavern.bionic.AboutDialogDriver',
  ], { encoding: 'utf8' })

  assert.match(out.trim(), /^OK zh=\d+ en=\d+$/)
})
