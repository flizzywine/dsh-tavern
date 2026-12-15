import assert from 'node:assert/strict'
import test from 'node:test'
import { stripHtmlMarkup } from '../tavern-plugin/lib/domain/html-strip.js'
import { projectedSceneText } from '../tavern-plugin/lib/domain/scene-illustration.js'
import { speechText } from '../tavern-plugin/lib/domain/speech.js'
import { extractChatPreview } from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'

test('projectedSceneText preserves prose containing half-width angle brackets (Issue #1926)', () => {
  const source = '她想：（对方 < 自己）\n\n中间这一整段正文会被静默删除。\n\n最后：（>_<）'
  assert.equal(projectedSceneText(source), source)
  assert.equal(projectedSceneText(source, { userName: '旅人' }, { regexScripts: [] }), source)
})

test('projectedSceneText preserves non-tag angle bracket edge cases', () => {
  const cases = [
    'a < b > c',
    '送你一颗 <3',
    '方向 <- → 往右走',
    '表情 (>_<) 和 (<_<)',
    '未闭合标签 <div',
    '未闭合属性 <div class="a"',
    '未闭合引号 <div data-x="1>0',
    '未闭合注释 <!-- 这里没有结束',
    '空尖括号 <> 与 </>',
    '中文尖括号 <主角名> 和 <数值+1>',
    '数字开头 <123> 与运算符 <a+b>'
  ]
  for (const input of cases) {
    assert.equal(projectedSceneText(input), input, `should preserve: ${input}`)
  }
})

test('projectedSceneText strips valid HTML/XML tags, comments, script and style blocks', () => {
  const input = [
    '<!DOCTYPE html>',
    '<!-- 单行注释 -->',
    '<!-- 多行\n包含 > 的注释 -->',
    '<style>.a > .b { color: red; }</style>',
    '<script type="module" data-x="1>0">const ok = 1 < 2 && 3 > 1;</SCRIPT >',
    '<div class="scene" data-x="1>0">',
    '<span class="a" data-x=\'2>1\' disabled>第一句</span><br/>',
    '<custom-tag data-ns:k="x>y">a < b > c</custom-tag>',
    '<p\n  class="multi"\n  data-cmp="1>0"\n>第二句 (>_<)</p >',
    '</div>'
  ].join('')

  assert.equal(projectedSceneText(input), '第一句a < b > c第二句 (>_<)')
})

test('stripHtmlMarkup handles unclosed script/style and malformed tags without swallowing following prose', () => {
  assert.equal(stripHtmlMarkup('<script>正文不能被吞掉'), '正文不能被吞掉')
  assert.equal(stripHtmlMarkup('<style>保留正文'), '保留正文')
  assert.equal(stripHtmlMarkup('前文 <div class="a" <p>中间</p> 后文'), '前文 <div class="a" 中间 后文')
  assert.equal(stripHtmlMarkup('<script src="a.js"/>保留'), '保留')
})

test('stripHtmlMarkup runs in linear time on adversarial unclosed inputs', () => {
  const adversarial = [
    '<div a="'.repeat(20000),
    "<div a='".repeat(20000),
    '<!--'.repeat(20000),
    '<div '.repeat(20000),
    '<script>'.repeat(10000)
  ]
  const started = performance.now()
  for (const sample of adversarial) {
    const result = stripHtmlMarkup(sample)
    assert.equal(typeof result, 'string')
  }
  const elapsed = performance.now() - started
  assert.ok(elapsed < 1000, `expected linear-time execution (<1000ms), took ${elapsed.toFixed(1)}ms`)
})

test('adjacent plain-text projection helpers preserve prose angle brackets while stripping HTML', () => {
  const prose = '她想：（对方 < 自己）\n\n中间这一整段正文会被静默删除。\n\n最后：（>_<）'

  const spoken = speechText(`<span data-x="1>0">${prose}</span><script>alert(1)</script><!-- note -->`)
  assert.ok(spoken.includes('对方 < 自己'), `speechText lost comparison: ${spoken}`)
  assert.ok(spoken.includes('中间这一整段正文会被静默删除。'), `speechText swallowed middle paragraph: ${spoken}`)
  assert.ok(!spoken.includes('alert'), 'speechText should strip script body')

  const preview = extractChatPreview({
    messages: [
      { role: 'user', text: '继续' },
      { role: 'assistant', turn: 2, text: `<div data-x="1>0">${prose}</div>` }
    ]
  })
  assert.ok(preview.replyText.includes('对方 < 自己'), `preview lost comparison: ${preview.replyText}`)
  assert.ok(preview.replyText.includes('中间这一整段正文会被静默删除。'), `preview swallowed middle paragraph: ${preview.replyText}`)
  assert.ok(preview.replyText.includes('(>_<)') || preview.replyText.includes('（>_<）'), `preview lost emoticon: ${preview.replyText}`)
})

test('fate-dice extractContextSnippet reuses stripHtmlMarkup without swallowing prose angle brackets', async () => {
  const { extractContextSnippet } = await import('../tavern-plugin/packages/dsh-tavern-fate-dice/lib/prompt-builder.js')
  const snippet = extractContextSnippet({
    text: '<div class="card">她低声道：<心声>如果 a < b 且 c > d</心声></div><script>bad()</script>'
  })
  assert.ok(snippet.includes('<心声>'), `should keep prose angle brackets: ${snippet}`)
  assert.ok(snippet.includes('a < b 且 c > d'), `should keep comparisons: ${snippet}`)
  assert.ok(!snippet.includes('bad()'), `should strip script block: ${snippet}`)
  assert.ok(!snippet.includes('<div'), `should strip HTML tags: ${snippet}`)
})
