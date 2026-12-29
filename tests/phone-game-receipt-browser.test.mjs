import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

test('the same phone iframe can retry a draft rejected during suspension', { timeout: 15000 }, async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const view = new URL('../tavern-plugin/mods/phone/view/', import.meta.url)
  const sandbox = await readFile(new URL('../tavern-plugin/src/client/widget-sandbox.js', import.meta.url), 'utf8')
  await page.route('http://phone-receipts.test/**', async route => {
    const file = new URL(route.request().url()).pathname.slice(1)
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'
    await route.fulfill({ contentType: type, body: file ? await readFile(new URL(file, view)) : '<div id="root"></div>' })
  })
  await page.goto('http://phone-receipts.test/')
  await page.addScriptTag({ content: (await browserReactScript()) + sandbox + `
    const React = modules.react
    const root = modules['react-dom/client'].createRoot(document.querySelector('#root'))
    const stageWidgetPlain = value => value && typeof value === 'object'
    const stageWidgetBytes = value => JSON.stringify(value).length
    const stageWidgetThemeTokens = () => ({})
    const stageWidgetThemeOwners = new Map()
    const createWidgetMedia = () => ({acquire: () => ({update() {}, dispose() {}})})
    const thread = {id:'contact', name:'Contact', kind:'direct', participants:[], messages:[], unread:0}
    const source = {game:true, gameKey:'game', threadKey:'contact', threadId:'contact', liveThreadId:'contact',
      messages:[], historyStatus:'ready', threads:[thread]}
    window.requests = []
    window.actions = []
    window.renderPhone = suspended => modules['react-dom'].flushSync(() => root.render(React.createElement(WidgetSandbox, {
      widget: {source, sourceOnly:true, settings:{}, definition:{title:'Phone', url:'/index.html', document:{}},
        presentation:{state:'open', suspended, attention:{}, bounds:{width:375, height:812}},
        onPhoneGame: data => {
          actions.push(data.text)
          return new Promise(resolve => { window.complete = resolve })
        }}
    })))
    window.addEventListener('message', event => {
      if (event.data?.type !== 'phone.game') return
      requests.push(event.data)
      if (requests.length === 1) renderPhone(true)
    }, true)
    renderPhone(false)
  ` })
  const frame = page.frameLocator('iframe')
  const draft = frame.locator('#game-text')
  const send = frame.locator('#game-send')
  await draft.fill('keep this draft').catch(error => {
    throw new Error(errors.join('\n') || error.message)
  })
  await send.click()
  await frame.getByText('操作未完成，请再试一次').waitFor()
  assert.deepEqual(await page.evaluate(() => actions), [])

  await page.evaluate(() => renderPhone(false))
  assert.equal(await draft.inputValue(), 'keep this draft')
  await send.click()
  await page.waitForFunction(() => typeof complete === 'function')
  await draft.evaluate(element => window.addEventListener('message', event => {
    if (event.data?.type === 'phone.game.result') element.dataset.receiptSeen = 'true'
  }))
  await page.evaluate(() => {
    const first = requests[0]
    const phone = document.querySelector('iframe').contentWindow
    phone.postMessage({ ...first, type:'phone.game.result', ok:true }, '*')
  })
  await frame.locator('#game-text[data-receipt-seen]').waitFor()
  assert.equal(await draft.inputValue(), 'keep this draft')
  assert.equal(await send.isDisabled(), true)
  await page.evaluate(() => complete(true))
  await frame.locator('#game-text:enabled').waitFor()
  assert.equal(await draft.inputValue(), '')
  await draft.fill('next message')
  assert.equal(await send.isEnabled(), true)
  assert.deepEqual(await page.evaluate(() => actions), ['keep this draft'])
})
