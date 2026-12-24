import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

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
