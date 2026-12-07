import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { JSDOM } from 'jsdom'

const source = await readFile(new URL('../tavern-plugin/src/client/text-colors.js', import.meta.url), 'utf8')
const { findTavernQuoteRanges, installTavernTextColors } = runInNewContext(source + ';({ findTavernQuoteRanges, installTavernTextColors })')

function extract(text) {
  return Array.from(findTavernQuoteRanges(text), ([start, end]) => text.slice(start, end))
}

test('findTavernQuoteRanges matches same-line quotes of all supported delimiters', () => {
  assert.deepEqual(extract('她说："你好" 和 “世界” 以及 「测试」'), ['"你好"', '“世界”', '「测试」'])
  assert.deepEqual(extract('«bonjour» 『内心』 ＂全角＂'), ['«bonjour»', '『内心』', '＂全角＂'])
  assert.deepEqual(extract('空引号 "" 和 “” 不匹配'), [])
})

test('findTavernQuoteRanges matches multi-paragraph dialogue separated by blank lines', () => {
  const sample = '杏儿听到此处，柳眉倒竖："停停停！什么霜华剑，听这名号便不是善茬儿！\n\n冷冰冰一张脸，从实招来！"'
  assert.deepEqual(extract(sample), ['"停停停！什么霜华剑，听这名号便不是善茬儿！\n\n冷冰冰一张脸，从实招来！"'])

  const threeParagraphs = '她说：“第一段。\n\n第二段。\n\n第三段。” 他点点头。'
  assert.deepEqual(extract(threeParagraphs), ['“第一段。\n\n第二段。\n\n第三段。”'])
})

test('findTavernQuoteRanges handles continuation followed by another quote on the closing line', () => {
  const text = '他说："第一段话。\n第二段话。" 顿了顿，"还有一件事。"'
  assert.deepEqual(extract(text), ['"第一段话。\n第二段话。"', '"还有一件事。"'])

  const curly = '她说：“第一段。\n第二段。” 她笑了笑，“再见。”'
  assert.deepEqual(extract(curly), ['“第一段。\n第二段。”', '“再见。”'])
})

test('findTavernQuoteRanges preserves nested quotes inside multi-line asymmetric quotes', () => {
  const text = '她说：“我听到他喊「停下」，\n但我没有停。”'
  assert.deepEqual(extract(text), ['“我听到他喊「停下」，\n但我没有停。”'])

  const unclosedOuter = '她说：“我听到他喊「停下」，\n但我没有停。'
  assert.deepEqual(extract(unclosedOuter), ['「停下」'])
})

test('findTavernQuoteRanges does not let an unclosed quote corrupt subsequent paragraphs', () => {
  const straightTypo = '她说："忘了闭合。\n\n她又说："再见！"'
  assert.deepEqual(extract(straightTypo), ['"再见！"'])

  const curlyTypo = '她说：“忘了闭合。\n\n她又说：“再见！”'
  assert.deepEqual(extract(curlyTypo), ['“再见！”'])

  const doubleTypo = '她说："第一句忘了闭合\n她又说："第二句也忘了闭合'
  assert.deepEqual(extract(doubleTypo), [])

  const englishMultiParagraph = '"First paragraph.\n\n"Second paragraph."'
  assert.deepEqual(extract(englishMultiParagraph), ['"Second paragraph."'])
})

test('installTavernTextColors highlights multi-paragraph and br-split quotes across sibling paragraphs without bleeding past boundaries', () => {
  const dom = new JSDOM(`<!doctype html><style>body{color:rgb(30,30,30)}</style><div id="root">
    <p>杏儿柳眉倒竖："停停停！什么霜华剑！</p>
    <p>冷冰冰一张脸，从实招来！"</p>
    <p>她说：“第一行<br><strong>第二行</strong>”</p>
    <p>她说："忘了闭合</p>
    <p>她又说："正常对白"</p>
    <p>跨分割线："不会跨过</p>
    <hr>
    <p>分割线后面"</p>
  </div>`)
  const { window } = dom
  window.CSS = { highlights: new Map(), supports: () => true }
  window.Highlight = class Highlight extends Set {}
  const view = installTavernTextColors(window.document.querySelector('#root'), { enabled: true }, findTavernQuoteRanges)
  view.refresh()
  const highlighted = Array.from(window.CSS.highlights.values()).flatMap(h => Array.from(h, r => r.toString()))
  assert.deepEqual(highlighted, [
    '"停停停！什么霜华剑！',
    '冷冰冰一张脸，从实招来！"',
    '“第一行',
    '第二行',
    '”',
    '"正常对白"'
  ])
  view.dispose()
})
