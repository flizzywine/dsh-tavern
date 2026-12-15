import test from './helpers/parallel-test.mjs'
import assert from 'node:assert/strict'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

// 设置 › 高级 › 关闭回车键发送消息（按设备保存在 localStorage，手机/触屏端默认开启，桌面端默认关闭）。
const STORAGE_KEY = 'dsh-tavern:disable-enter-send'
const COMPOSER = `
<div data-composer-card>
  <div id="lexical" data-composer-input contenteditable="true" role="textbox" aria-multiline="true">hello</div>
  <textarea id="area">hello</textarea>
  <button id="send" type="button" aria-label="发送消息">↑</button>
</div>
<textarea id="outside">outside</textarea>`

test('旧版服务端 disableEnterSend 字段仍保持布尔值兼容读写并拒绝非布尔值', () => {
  assert.equal(presentTavernSettings({}, {}).disableEnterSend, false)
  const enabled = applyTavernSettingsPatch({ other: 'keep' }, { disableEnterSend: true })
  assert.equal(enabled.disableEnterSend, true)
  assert.equal(enabled.other, 'keep')
  assert.equal(presentTavernSettings(enabled, {}).disableEnterSend, true)
  assert.equal(presentTavernSettings(applyTavernSettingsPatch(enabled, { disableEnterSend: false }), {}).disableEnterSend, false)
  for (const value of ['true', 1, null, {}]) {
    assert.throws(() => applyTavernSettingsPatch(enabled, { disableEnterSend: value }), /关闭回车键发送消息设置必须是布尔值/)
    assert.equal(presentTavernSettings({ disableEnterSend: value }, {}).disableEnterSend, false)
  }
})

async function openComposer(t, { serverEnabled = false, beforeRender, contextOptions, composerHtml = COMPOSER } = {}) {
  let settings = { disableEnterSend: serverEnabled, defaultPlaySettings: { playerName: '你', backgroundTasks: {} } }
  const calls = []
  const opened = await openTavernSettings(t, {
    section: 'dsh-tavern: settings section',
    browserExecutable: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    beforeRender,
    contextOptions: { locale: 'zh-CN', ...contextOptions },
    respond(method, args) {
      calls.push({ method, args })
      if (method === 'getTavernSettings') return { settings, modelCatalog: [] }
      if (method === 'updateTavernSettings') { settings = { ...settings, ...args.patch }; return { settings } }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [] } }
      return undefined
    }
  })
  const { page } = opened
  await page.evaluate(source => {
    document.body.insertAdjacentHTML('beforeend', source)
    window.__hostKeydowns = []
    window.__beforeInputs = []
    for (const id of ['lexical', 'area', 'send', 'outside']) {
      const el = document.getElementById(id)
      if (!el) continue
      el.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return
        window.__hostKeydowns.push({
          id,
          key: event.key,
          shiftKey: event.shiftKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          keyCode: event.keyCode
        })
      })
      el.addEventListener('beforeinput', event => {
        window.__beforeInputs.push({ id, inputType: event.inputType })
      })
    }
  }, composerHtml)
  // 等设置加载完成后再做键盘测试。
  await page.getByRole('switch', { name: '关闭回车键发送消息', exact: true }).waitFor()
  return { page, calls }
}

test('桌面端默认关闭；切换后仅写本机 localStorage（不发服务端设置）并同步 enterkeyhint', async t => {
  const composerWithHint = COMPOSER.replace('id="lexical"', 'id="lexical" enterkeyhint="send"')
  const { page, calls } = await openComposer(t, { serverEnabled: false, composerHtml: composerWithHint })
  const toggle = page.getByRole('switch', { name: '关闭回车键发送消息', exact: true })
  assert.equal(await toggle.isChecked(), false)
  assert.equal(await page.locator('#lexical').getAttribute('enterkeyhint'), 'send')

  // 默认关闭时，在输入框按回车会到达宿主 keydown。
  await page.locator('#lexical').click()
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'lexical').length), 1)

  // 打开开关后写入本机 localStorage，不写服务端 updateTavernSettings，同步 enterkeyhint="enter" 且实时拦截普通回车。
  await toggle.press('Space')
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="关闭回车键发送消息"]')?.checked === true)
  assert.equal(calls.filter(call => call.method === 'updateTavernSettings').length, 0)
  assert.equal(await page.evaluate(key => window.localStorage.getItem(key), STORAGE_KEY), '1')
  assert.equal(await page.locator('#lexical').getAttribute('enterkeyhint'), 'enter')

  await page.evaluate(() => { window.__hostKeydowns = []; window.__beforeInputs = [] })
  await page.locator('#lexical').click()
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'lexical').length), 0)
  // 未阻止默认行为，浏览器仍派发 beforeinput（Lexical 据此插入换行）。
  assert.ok(await page.evaluate(() => window.__beforeInputs.some(e => e.id === 'lexical' && (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak'))))

  // 关闭开关后恢复原有的 enterkeyhint="send"，本机写入 "0"。
  await toggle.press('Space')
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="关闭回车键发送消息"]')?.checked === false)
  assert.equal(await page.evaluate(key => window.localStorage.getItem(key), STORAGE_KEY), '0')
  assert.equal(await page.locator('#lexical').getAttribute('enterkeyhint'), 'send')
})

test('Android 原生桥接与移动端环境默认开启回车换行，且可按本设备独立关闭不串扰服务端', async t => {
  const { page, calls } = await openComposer(t, {
    serverEnabled: false,
    beforeRender: () => {
      window.DshNativeDownload = { begin() { return '1' }, chunk() { return true }, finish() { return true }, abort() {} }
    }
  })
  const toggle = page.getByRole('switch', { name: '关闭回车键发送消息', exact: true })
  assert.equal(await toggle.isChecked(), true)
  assert.equal(await page.evaluate(key => window.localStorage.getItem(key), STORAGE_KEY), null)
  assert.equal(await page.locator('#lexical').getAttribute('enterkeyhint'), 'enter')

  // 移动端默认开启：纯 Enter 不到达宿主 keydown，走原生换行。
  await page.locator('#lexical').click()
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'lexical').length), 0)
  assert.ok(await page.evaluate(() => window.__beforeInputs.some(e => e.id === 'lexical' && (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak'))))

  // 用户在手机端手动关闭后，仅记录本机 localStorage="0"，移除 enterkeyhint，回车恢复发送。
  await toggle.press('Space')
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="关闭回车键发送消息"]')?.checked === false)
  assert.equal(calls.filter(call => call.method === 'updateTavernSettings').length, 0)
  assert.equal(await page.evaluate(key => window.localStorage.getItem(key), STORAGE_KEY), '0')
  assert.equal(await page.locator('#lexical').getAttribute('enterkeyhint'), null)

  await page.evaluate(() => { window.__hostKeydowns = [] })
  await page.locator('#lexical').click()
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'lexical').length), 1)
})

test('桌面端未在 localStorage 设置时平滑继承旧版服务端 disableEnterSend: true，切换后以本机为准', async t => {
  const { page } = await openComposer(t, { serverEnabled: true })
  const toggle = page.getByRole('switch', { name: '关闭回车键发送消息', exact: true })
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="关闭回车键发送消息"]')?.checked === true)
  assert.equal(await page.locator('#lexical').getAttribute('enterkeyhint'), 'enter')

  // 手动关闭后本机覆盖旧服务端值。
  await toggle.press('Space')
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="关闭回车键发送消息"]')?.checked === false)
  assert.equal(await page.evaluate(key => window.localStorage.getItem(key), STORAGE_KEY), '0')
  assert.equal(await page.locator('#lexical').getAttribute('enterkeyhint'), null)
})

test('开启后 textarea 回车只插入换行不触发宿主发送，组合键/IME/补全菜单/按钮/外部输入框不受影响', async t => {
  const { page } = await openComposer(t, {
    serverEnabled: false,
    beforeRender: () => {
      window.localStorage.setItem('dsh-tavern:disable-enter-send', '1')
    }
  })

  // 1. textarea 按纯 Enter：不触发宿主 keydown，实际插入换行符。
  const area = page.locator('#area')
  await area.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'area').length), 0)
  assert.equal(await area.inputValue(), 'hello\n')

  // 2. Ctrl+Enter / Shift+Enter 仍到达宿主。
  await page.keyboard.press('Control+Enter')
  await page.keyboard.press('Shift+Enter')
  const areaEvents = await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'area'))
  assert.equal(areaEvents.length, 2)
  assert.equal(areaEvents[0].ctrlKey, true)
  assert.equal(areaEvents[1].shiftKey, true)

  // 3. IME 合成中（keyCode === 229 或 compositionstart..compositionend 期间）放行。
  await page.evaluate(() => {
    window.__hostKeydowns = []
    const el = document.getElementById('lexical')
    el.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', keyCode: 229, bubbles: true, cancelable: true
    }))
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', keyCode: 13, bubbles: true, cancelable: true
    }))
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  })
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'lexical').length), 2)

  // 4. 斜杠/引用补全菜单（卡片内 role="listbox" 或 portal 的 aria-controls listbox）打开时放行。
  await page.evaluate(() => {
    window.__hostKeydowns = []
    const menu = document.createElement('div')
    menu.setAttribute('role', 'listbox')
    document.querySelector('[data-composer-card]').appendChild(menu)
  })
  await page.locator('#lexical').click()
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'lexical').length), 1)
  await page.evaluate(() => {
    document.querySelector('[data-composer-card] [role="listbox"]')?.remove()
    window.__hostKeydowns = []
    const portal = document.createElement('div')
    portal.id = 'mention-popup'
    portal.setAttribute('role', 'listbox')
    document.body.appendChild(portal)
    document.getElementById('lexical').setAttribute('aria-controls', 'mention-popup')
  })
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.__hostKeydowns.filter(e => e.id === 'lexical').length), 1)
  await page.evaluate(() => {
    document.getElementById('mention-popup')?.remove()
    document.getElementById('lexical').removeAttribute('aria-controls')
  })

  // 5. 聚焦在发送按钮上的回车、以及输入框外的普通 textarea 不受影响。
  await page.evaluate(() => { window.__hostKeydowns = [] })
  await page.locator('#send').focus()
  await page.keyboard.press('Enter')
  await page.locator('#outside').click()
  await page.keyboard.press('Enter')
  const rest = await page.evaluate(() => window.__hostKeydowns.map(e => e.id))
  assert.deepEqual(rest, ['send', 'outside'])
})
