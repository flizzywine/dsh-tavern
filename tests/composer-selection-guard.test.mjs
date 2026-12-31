import test from './helpers/parallel-test.mjs'
import assert from 'node:assert/strict'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

const COMPOSER_FIXTURE = `
<div id="transcript"><p id="msg">历史聊天消息</p></div>
<div data-composer-card>
  <div id="lexical" data-composer-input="true" contenteditable="true" role="textbox" aria-multiline="true"><p>测试文字</p></div>
</div>`

async function openComposerPage(t) {
  const opened = await openTavernSettings(t, {
    section: 'dsh-tavern: settings section',
    browserExecutable: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    respond(method) {
      if (method === 'getTavernSettings') return { settings: { defaultPlaySettings: { playerName: '你', backgroundTasks: {} } }, modelCatalog: [] }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [] } }
      return undefined
    }
  })
  const { page } = opened
  await page.evaluate(source => {
    document.body.insertAdjacentHTML('beforeend', source)
  }, COMPOSER_FIXTURE)
  return page
}

test('输入框清空后自动重置 Selection 为折叠光标，focusin 与 IME 组合前兜底清理残留选区', async t => {
  const page = await openComposerPage(t)

  // 1. 聚焦输入框并选中全部内容，再模拟宿主发送消息清空内容（DOM 变为 <p><br></p>），
  //    并模拟 Firefox 下清空后 Selection 仍残留非折叠/外部范围的场景，验证 MutationObserver 自动复位到 <p> 起点。
  const afterClear = await page.evaluate(async () => {
    const editor = document.getElementById('lexical')
    const msg = document.getElementById('msg')
    editor.focus()
    const range = document.createRange()
    range.selectNodeContents(editor.firstElementChild)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)
    const beforeClearCollapsed = sel.isCollapsed

    // 模拟宿主清空输入框，同时同步保留一个非折叠选区（复现 Firefox 清空后未复位 Selection 的状态）。
    editor.innerHTML = '<p><br></p>'
    const staleRange = document.createRange()
    staleRange.selectNodeContents(msg)
    sel.removeAllRanges()
    sel.addRange(staleRange)

    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 20))

    const currentSel = window.getSelection()
    const r = currentSel.rangeCount > 0 ? currentSel.getRangeAt(0) : null
    return {
      beforeClearCollapsed,
      rangeCount: currentSel.rangeCount,
      isCollapsed: currentSel.isCollapsed,
      selText: currentSel.toString(),
      inEditor: Boolean(r && editor.contains(r.startContainer)),
      startTag: r && r.startContainer.nodeType === 1 ? r.startContainer.tagName : null,
      startOffset: r ? r.startOffset : -1
    }
  })

  assert.equal(afterClear.beforeClearCollapsed, false)
  assert.equal(afterClear.rangeCount, 1)
  assert.equal(afterClear.isCollapsed, true)
  assert.equal(afterClear.selText, '')
  assert.equal(afterClear.inEditor, true)
  assert.equal(afterClear.startTag, 'P')
  assert.equal(afterClear.startOffset, 0)

  // 2. 空输入框重新 focusin 时若选区仍指向外部文本，立即重置到空输入框起点。
  const afterFocusIn = await page.evaluate(() => {
    const editor = document.getElementById('lexical')
    const msg = document.getElementById('msg')
    editor.blur()
    const range = document.createRange()
    range.selectNodeContents(msg)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)

    editor.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    const currentSel = window.getSelection()
    const r = currentSel.rangeCount > 0 ? currentSel.getRangeAt(0) : null
    return {
      rangeCount: currentSel.rangeCount,
      isCollapsed: currentSel.isCollapsed,
      selText: currentSel.toString(),
      inEditor: Boolean(r && editor.contains(r.startContainer))
    }
  })

  assert.equal(afterFocusIn.rangeCount, 1)
  assert.equal(afterFocusIn.isCollapsed, true)
  assert.equal(afterFocusIn.selText, '')
  assert.equal(afterFocusIn.inEditor, true)

  // 3. IME beforeinput (insertCompositionText) 前若选区仍残留为外部范围，捕获阶段折叠归位。
  const afterBeforeInput = await page.evaluate(() => {
    const editor = document.getElementById('lexical')
    const msg = document.getElementById('msg')
    const range = document.createRange()
    range.selectNodeContents(msg)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)

    const ev = new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertCompositionText',
      data: '你好'
    })
    editor.dispatchEvent(ev)
    const currentSel = window.getSelection()
    const r = currentSel.rangeCount > 0 ? currentSel.getRangeAt(0) : null
    return {
      rangeCount: currentSel.rangeCount,
      isCollapsed: currentSel.isCollapsed,
      selText: currentSel.toString(),
      inEditor: Boolean(r && editor.contains(r.startContainer))
    }
  })

  assert.equal(afterBeforeInput.rangeCount, 1)
  assert.equal(afterBeforeInput.isCollapsed, true)
  assert.equal(afterBeforeInput.selText, '')
  assert.equal(afterBeforeInput.inEditor, true)
})

test('正常编辑主动选中文字与失焦后的页面选区不受影响', async t => {
  const page = await openComposerPage(t)

  // 1. 输入框非空时，用户主动选中文字并用输入法替换，合法选区必须保留。
  const keepNormalSelection = await page.evaluate(() => {
    const editor = document.getElementById('lexical')
    editor.focus()
    const textNode = editor.firstElementChild.firstChild
    const range = document.createRange()
    range.setStart(textNode, 0)
    range.setEnd(textNode, 2)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)

    editor.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    editor.dispatchEvent(new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertCompositionText',
      data: '新'
    }))

    const currentSel = window.getSelection()
    return {
      isCollapsed: currentSel.isCollapsed,
      selText: currentSel.toString()
    }
  })

  assert.equal(keepNormalSelection.isCollapsed, false)
  assert.equal(keepNormalSelection.selText, '测试')

  // 2. 输入框失焦且用户在历史消息区选中文本时，清空输入框不得破坏外部选区。
  const keepOutsideSelection = await page.evaluate(async () => {
    const editor = document.getElementById('lexical')
    const msg = document.getElementById('msg')
    editor.blur()
    const range = document.createRange()
    range.selectNodeContents(msg)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)

    editor.innerHTML = '<p><br></p>'
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 20))

    const currentSel = window.getSelection()
    return {
      isCollapsed: currentSel.isCollapsed,
      selText: currentSel.toString()
    }
  })

  assert.equal(keepOutsideSelection.isCollapsed, false)
  assert.equal(keepOutsideSelection.selText, '历史聊天消息')
})

test('长草稿连续组合输入不反复读取整个编辑器的文本', async t => {
  const page = await openComposerPage(t)
  const reads = await page.evaluate(async () => {
    const editor = document.getElementById('lexical')
    editor.innerHTML = '<p>原文</p>'.repeat(200)
    editor.focus()
    const text = editor.lastChild.firstChild
    window.getSelection().collapse(text, text.length)
    let count = 0
    const getter = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent').get
    Object.defineProperty(editor, 'textContent', { get() { count++; return getter.call(this) } })
    for (const char of '连续输入一段文字') {
      editor.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertCompositionText', bubbles: true }))
      text.appendData(char)
      await Promise.resolve()
    }
    return count
  })
  assert.equal(reads, 0)
})
