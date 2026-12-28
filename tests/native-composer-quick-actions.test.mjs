import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { runAndroidInstrumentation } from './fixtures/run-android-instrumentation.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = name => readFileSync(path.join(REPO, name), 'utf8')

test('原生悬浮输入框带快捷符号、实时 Markdown 与本地撤销', () => {
  const java = read('android/native/app/src/io/github/flizzywine/dshtavern/bionic/FloatingComposer.java')
  assert.match(java, /MarkdownMarkerSpan/)
  assert.match(java, /MarkdownStyleSpan/)
  assert.match(java, /updateMarkdownSpans/)
  assert.match(java, /insertListMarker/)
  assert.match(java, /class UndoHistory/)
  assert.match(java, /class QuickPanel/)
  assert.match(java, /BaseInputConnection\.getComposingSpanStart/)
  assert.match(java, /optJSONArray\("characters"\)/)
  assert.match(java, /optJSONArray\("suggestions"\)/)
  assert.match(java, /optJSONArray\("phrases"\)/)
  assert.match(java, /"灵感"/)
  assert.match(java, /"常用语"/)
})

test('客户端把会话与快捷数据送进原生输入框', () => {
  const bridge = read('tavern-plugin/src/client/features/native-composer.js')
  const composer = read('tavern-plugin/src/client/features/player-action-draft.js')
  const controls = read('tavern-plugin/src/client/features/play-controls.js')
  assert.match(bridge, /function bind\(input, sessionId\)/)
  assert.match(bridge, /characters, suggestions, phrases/)
  assert.match(composer, /tavernNativeComposer\.bind\(input, sessionId\)/)
  assert.match(controls, /__dshTavernNativeQuickActions/)
  assert.match(controls, /panel\.phase === "ready"/)
  assert.match(controls, /view\?\.playerName/)
})

test('快捷数据清洗保留文本并限制数量', () => {
  const source = read('tavern-plugin/src/client/features/native-composer.js')
  const context = {}
  vm.runInNewContext(`${source}\nthis.quickItems = nativeComposerQuickItems;`, context)
  assert.deepEqual([...context.quickItems([' 甲 ', '', null, '乙', '丙'], 2)], ['甲', '乙'])
  assert.deepEqual([...context.quickItems('nope', 3)], [])
})

test('原生工具栏具备按压态与 48dp 触控目标（模拟器可选像素验收）', (t) => {
  const java = read('android/native/app/src/io/github/flizzywine/dshtavern/bionic/FloatingComposer.java')
  assert.match(java, /attachPressFeedback\(button,/, '工具栏按钮接入按压反馈')
  assert.match(java, /setDuration\(120\)/, '释放反馈使用 120ms 档位')
  assert.match(java, /MotionEvent\.ACTION_CANCEL:\s*\n\s*releasePress/, 'CANCEL 立即解除按压')
  assert.match(java, /MotionEvent\.ACTION_MOVE:\s*\n\s*if \(v\.isPressed\(\)/, '滑出解除按压')
  assert.match(java, /private void addToolButton/, '工具行按钮使用统一触控尺寸')

  const serial = process.env.DSH_ANDROID_TEST_SERIAL
  if (!serial) {
    t.diagnostic('未设置 DSH_ANDROID_TEST_SERIAL，跳过模拟器像素与触摸事件验收')
    return
  }
  const tmp = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'dsh-press-test-'))
  try {
    runAndroidInstrumentation({
      repo: REPO,
      tmp,
      serial,
      fixtureJava: path.join(REPO, 'tests/fixtures/NativeComposerPressTest.java'),
      fixtureClass: 'io.github.flizzywine.dshtavern.bionic.NativeComposerPressTest',
      okMarker: 'PRESS_OK',
    })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
