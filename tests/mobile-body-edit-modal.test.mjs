import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { chromium } from 'playwright'

const root = new URL('..', import.meta.url)
const read = name => readFile(new URL(name, root), 'utf8')

test('FloatingComposer 实现独立气泡编辑窗口协议、防误触与键盘收起不关闭', async () => {
  const java = await read('android/native/app/src/io/github/flizzywine/dshtavern/bionic/FloatingComposer.java')
  assert.match(java, /put\("type",\s*"attached"\)\.put\("bodyEdit",\s*true\)/)
  assert.match(java, /"body-edit"\.equals\(event\.optString\("mode"\)\)/)
  assert.match(java, /openBodyEdit\(request,\s*event\)/)
  assert.match(java, /"editSaved"\.equals\(type\)/)
  assert.match(java, /"editError"\.equals\(type\)/)
  assert.match(java, /new ActiveBodyEdit\(/)
  assert.match(java, /private void openBodyEdit\(int request, JSONObject event\)/)
  assert.match(java, /partScroll\.setVisibility\(drafts\.size\(\) > 1 \? View\.VISIBLE : View\.GONE\)/)
  assert.match(java, /PartUndoState/)
  assert.match(java, /saveUndoState\(history,\s*undoStates\.get\(idx\)\)/)
  assert.match(java, /loadUndoState\(history,\s*undoStates\.get\(targetIdx\)\)/)
  assert.match(java, /KeyEvent\.KEYCODE_BACK/)
  assert.match(java, /if \(!dirty\) \{\s*panel\.dismiss\(\);\s*\} else if \(imeVisible\[0\]\)/)
  assert.match(java, /put\("type",\s*"submit"\)\.put\("request",\s*request\)\.put\("texts",\s*payloadTexts\)/)
  assert.match(java, /bodyEditSession = null;/)

  const editStart = java.indexOf('private void openBodyEdit(')
  const editEnd = java.indexOf('private void open(int request', editStart)
  const editBlock = java.slice(editStart, editEnd)
  assert.ok(editStart > 0 && editEnd > editStart)
  assert.match(editBlock, /suppressIme = true;/)
  assert.match(editBlock, /setOnApplyWindowInsetsListener/)
  assert.doesNotMatch(editBlock, /seenKeyboard\s*&&\s*!visible[\s\S]*?dismiss\(\)/, '键盘收起不得自动关闭气泡编辑窗口')
})

function createMockComposerHarness({ attachedPayload, motion = true }) {
  const sent = []
  let portToClient = null
  const listeners = new Map()
  const doc = {
    body: { tagName: 'BODY' },
    documentElement: {},
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null },
  }
  const view = {
    DshTavernNative: {},
    document: doc,
    top: null,
    addEventListener(name, fn) { listeners.set(name, fn) },
    removeEventListener(name) { listeners.delete(name) },
    requestAnimationFrame(fn) { fn(); return 1 },
  }
  view.top = view
  const context = {
    tavernSendMotion: { enabled: () => motion },
    window: view,
    document: doc,
    getComputedStyle() {
      return {
        color: 'rgb(240, 240, 240)',
        backgroundColor: 'rgb(194, 125, 93)',
        getPropertyValue() { return '' },
      }
    },
    __dshTavernNativeQuickActions() {
      return { characters: ['阿晴', '林默'], phrases: ['（点头）'] }
    },
    __dshTavernT() { return undefined },
  }
  return read('tavern-plugin/src/client/features/native-composer.js').then(source => {
    const api = vm.runInNewContext(`${source}\ntavernNativeComposer;`, context)
    const cleanup = api.install(view)
    portToClient = {
      onmessage: null,
      postMessage(raw) { sent.push(JSON.parse(raw)) },
      close() {},
    }
    const connect = listeners.get('message')
    assert.equal(typeof connect, 'function')
    connect({ isTrusted: true, source: null, data: 'dsh-native-composer-v1', ports: [portToClient] })
    const emitFromNative = payload => portToClient.onmessage({ data: JSON.stringify(payload) })
    emitFromNative(attachedPayload)
    return { api, sent, emitFromNative, cleanup }
  })
}

test('native-composer 对旧版 APK 自动降级，对新版 APK 完整支持异步 submit/error/saved/cancel', async () => {
  const legacy = await createMockComposerHarness({ attachedPayload: { type: 'attached' } })
  assert.equal(legacy.api.supportsBodyEdit(), false)
  assert.equal(legacy.api.openBodyEdit({ texts: ['hello'] }), null)
  legacy.cleanup()

  const modern = await createMockComposerHarness({ attachedPayload: { type: 'attached', bodyEdit: true } })
  assert.equal(modern.api.supportsBodyEdit(), true)
  const submitted = []
  const cancelled = []
  const handle = modern.api.openBodyEdit({
    sessionId: 'sess-1',
    title: '编辑正文',
    subtitle: '提示信息',
    hasHtml: true,
    htmlHint: 'HTML 内容保持原样',
    texts: ['第一段', '第二段'],
    saveLabel: '保存',
    savingLabel: '保存中…',
    cancelLabel: '取消',
    onSubmit(texts) { submitted.push(texts) },
    onCancel(info) { cancelled.push(info) },
  })
  assert.ok(handle)
  const openMsg = modern.sent.find(msg => msg.type === 'open')
  assert.equal(openMsg.mode, 'body-edit')
  assert.equal(openMsg.tabMotion, true)
  assert.equal(openMsg.title, '编辑正文')
  assert.equal(openMsg.hasHtml, true)
  assert.deepEqual([...openMsg.texts], ['第一段', '第二段'])
  assert.deepEqual([...openMsg.characters], ['阿晴', '林默'])
  assert.deepEqual([...openMsg.phrases], ['（点头）'])

  modern.emitFromNative({ type: 'submit', request: handle.request, texts: ['修改一', '第二段'] })
  assert.deepEqual(submitted.map(items => [...items]), [['修改一', '第二段']])

  handle.notifyError('网络冲突')
  const errorMsg = modern.sent.find(msg => msg.type === 'editError')
  assert.equal(errorMsg.request, handle.request)
  assert.equal(errorMsg.message, '网络冲突')

  modern.emitFromNative({ type: 'submit', request: handle.request, texts: ['重试一', '第二段'] })
  assert.deepEqual(submitted.length, 2)

  handle.notifySaved()
  const savedMsg = modern.sent.find(msg => msg.type === 'editSaved')
  assert.equal(savedMsg.request, handle.request)
  assert.equal(cancelled.length, 0)

  const handle2 = modern.api.openBodyEdit({
    sessionId: 'sess-1',
    texts: ['再编辑'],
    onCancel(info) { cancelled.push(info) },
  })
  modern.emitFromNative({ type: 'cancel', request: handle2.request })
  assert.deepEqual(cancelled.map(item => ({ ...item })), [{ detached: false }])

  const handle3 = modern.api.openBodyEdit({
    sessionId: 'sess-1',
    texts: ['通道断开测试'],
    onCancel(info) { cancelled.push(info) },
  })
  assert.ok(handle3)
  modern.emitFromNative({ type: 'off' })
  assert.equal(modern.api.supportsBodyEdit(), false)
  assert.deepEqual({ ...cancelled.at(-1) }, { detached: true })
  modern.cleanup()
})

test('减弱动效时原生分段编辑器禁用标签过渡', async () => {
  const h = await createMockComposerHarness({ attachedPayload: { type: 'attached', bodyEdit: true }, motion: false })
  h.api.openBodyEdit({ texts: ['第一段', '第二段'] })
  assert.equal(h.sent.find(msg => msg.type === 'open').tabMotion, false)
  h.cleanup()
})

test('移动端独立气泡编辑浮层：键盘高度反复变化时底层聊天壳完全静止', async () => {
  const [tavernCss, themeCss, primitives, layout, frame] = await Promise.all([
    read('tavern-plugin/lib/client-assets/tavern.css'),
    read('tavern-plugin/lib/client-assets/theme.css'),
    read('tavern-plugin/src/client/ui/primitives.js'),
    read('tavern-plugin/src/client/modules/mobile-layout.js'),
    read('tavern-plugin/src/client/ui/message-frame.js'),
  ])
  const helpers = frame.slice(0, frame.indexOf('// @include modules/mobile-layout.js'))
  const messages = Array.from({ length: 16 }, (_, index) => `<div class="msg" style="height:110px">消息 ${index}</div>`).join('')
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'
    + 'html,body{margin:0;height:100%;overflow:hidden}'
    + '#frame{position:fixed;top:0;left:0;right:0;height:100%;display:flex;flex-direction:column}'
    + '#frame>header{height:44px;flex:none}'
    + '#scroller{flex:1;min-height:0;overflow-y:auto;position:relative}'
    + '#flow{max-width:600px;margin:0 auto}'
    + '#seat{position:sticky;bottom:0;display:flex;flex-direction:column;background:#eee}'
    + '#card{height:60px;margin:4px 8px;background:#fff}'
    + '</style></head><body class="dsh-tavern-shell-active">'
    + '<div data-slot="root"><div id="frame" class="_frame" data-mobile-nav="frame"><header>head</header>'
    + '<div id="scroller" data-conversation-scroll><div id="flow" data-chat-flow>' + messages + '</div>'
    + '<div id="seat" data-composer-seat><div id="card" data-composer-card><textarea>底部草稿</textarea></div></div>'
    + '</div></div></div></body></html>'

  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
    await page.setContent(html)
    await page.addStyleTag({ content: tavernCss })
    await page.addStyleTag({ content: themeCss })
    await page.evaluate(({ helpers, primitives, layout }) => {
      Object.defineProperty(window, 'visualViewport', {
        value: Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 }),
      })
      const install = new Function(`${helpers}\n${primitives}\n${layout}\nreturn installVisualViewportPin;`)()
      window.__release = install(document)
      document.querySelector('#scroller').scrollTop = 320

      // 模拟 BodyEditPanel 移动端独立浮层挂载到 document.body，不在 #seat 内。
      document.documentElement.classList.add('dsh-tavern-body-edit-open')
      const backdrop = document.createElement('div')
      backdrop.className = 'dsh-body-edit-backdrop'
      backdrop.innerHTML = ''
        + '<div class="dsh-tavern-question fork-body-edit dsh-body-edit-sheet" role="dialog" aria-modal="true" aria-label="编辑正文">'
        + '<div class="dsh-tavern-question-head"><span>编辑正文</span><button type="button" class="dsh-tavern-question-close">×</button></div>'
        + '<div class="dsh-body-edit-body"><textarea class="dsh-tavern-regen-input">初始正文</textarea></div>'
        + '<div class="dsh-tavern-question-foot">'
        + '<button type="button" class="dsh-tavern-question-primary">保存</button>'
        + '<button type="button" class="dsh-tavern-question-free">取消</button>'
        + '</div></div>'
      document.body.appendChild(backdrop)
      backdrop.querySelector('textarea').focus({ preventScroll: true })
    }, { helpers, primitives, layout })

    const baseSeatHeight = await page.evaluate(() => document.querySelector('#seat').getBoundingClientRect().height)
    const mountedOutsideSeat = await page.evaluate(() => {
      const sheet = document.querySelector('.dsh-body-edit-sheet')
      return Boolean(sheet && !document.querySelector('#seat').contains(sheet) && document.documentElement.classList.contains('dsh-tavern-body-edit-open'))
    })
    assert.equal(mountedOutsideSeat, true)

    for (const height of [800, 480, 560, 440, 800]) {
      const state = await page.evaluate(async height => {
        visualViewport.height = height
        visualViewport.dispatchEvent(new Event('resize'))
        const editor = document.querySelector('.dsh-body-edit-sheet textarea')
        editor.value = Array.from({ length: 18 }, (_, i) => `第 ${i + 1} 行编辑内容`).join('\n')
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const backdrop = document.querySelector('.dsh-body-edit-backdrop').getBoundingClientRect()
        const save = document.querySelector('.dsh-body-edit-sheet .dsh-tavern-question-primary').getBoundingClientRect()
        const cancel = document.querySelector('.dsh-body-edit-sheet .dsh-tavern-question-free').getBoundingClientRect()
        return {
          frameHeight: Math.round(document.querySelector('#frame').getBoundingClientRect().height),
          seatHeight: Math.round(document.querySelector('#seat').getBoundingClientRect().height),
          scrollTop: document.querySelector('#scroller').scrollTop,
          backdropHeight: Math.round(backdrop.height),
          saveBottom: Math.round(save.bottom),
          cancelBottom: Math.round(cancel.bottom),
          fieldSizing: getComputedStyle(editor).fieldSizing,
        }
      }, height)
      assert.equal(state.frameHeight, 800, `键盘高度 ${height} 时底层聊天外壳不得缩放`)
      assert.equal(state.seatHeight, Math.round(baseSeatHeight), `键盘高度 ${height} 时输入座高度不得变化`)
      assert.equal(state.scrollTop, 320, `键盘高度 ${height} 时阅读滚动位置不得变化`)
      assert.equal(state.backdropHeight, height, `独立浮层高度应匹配可视高度 ${height}`)
      assert.ok(state.saveBottom <= height && state.cancelBottom <= height, `键盘高度 ${height} 时保存/取消按钮必须在可视区域内: ${JSON.stringify(state)}`)
      assert.notEqual(state.fieldSizing, 'content', '独立浮层内编辑框应固定布局并在内部滚动')
    }

    await page.evaluate(() => {
      document.querySelector('.dsh-body-edit-backdrop').remove()
      document.documentElement.classList.remove('dsh-tavern-body-edit-open')
      window.__release()
    })
    const cleaned = await page.evaluate(() => document.documentElement.classList.contains('dsh-tavern-body-edit-open'))
    assert.equal(cleaned, false)
    await page.close()
  } finally {
    await browser.close()
  }
})
