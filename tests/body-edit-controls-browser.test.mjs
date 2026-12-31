import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const read = name => readFile(new URL('../tavern-plugin/' + name, import.meta.url), 'utf8')
const source = await read('src/client/features/play-controls.js')
const controls = source.slice(source.indexOf('const bodyEditPanel ='), source.indexOf('// @include modules/background-wait.js'))
const confirm = await read('src/client/modules/confirm-dialog.js')

async function editorPage(t, mobile) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 650 } : { width: 1280, height: 800 }, hasTouch: mobile, isMobile: mobile })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  page.setDefaultTimeout(4500)
  await page.setContent(`<!doctype html><html data-dsh-motion="reduced" ${mobile ? '' : 'data-dsh-desktop-ui'}>
    <head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
    <body class="dsh-tavern-shell-active"><button id="first">编辑正文</button><button id="second">编辑输入</button><main></main></body></html>`)
  for (const name of ['tavern', 'theme', 'panels']) await page.addStyleTag({ content: await read('lib/client-assets/' + name + '.css') })
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, bodyPortal = node => modules['react-dom'].createPortal(node, document.body)
    const tavernPlayEvents = { editChars: () => 0 }, liveTavernView = { setView() {} }
    const tavernCoordination = { invalidate() {} }, notifyTavernDataChanged = () => {}
    const rpc = (method, payload, sessionId) => new Promise((resolve, reject) => {
      window.attempt = { method, sessionId, texts: payload.texts, uid: payload.messageUid }
      window.respond = ok => ok ? resolve({ view: {} }) : reject(new Error('保存失败'))
    })
    ${confirm}
    ${controls}
    function App() {
      React.useEffect(() => { document.body.dataset.ready = 'yes' }, [])
      return React.createElement(BodyEditPanel, { sessionId: 'game', useSession: fn => fn({ running: false }) })
    }
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(React.createElement(App))
    for (const button of document.querySelectorAll('body > button')) button.onclick = () => {
      const role = button.id === 'first' ? 'assistant' : 'user'
      const texts = [button.id, '第二段']
      const edit = { role, messageUid: button.id, parts: [{kind:'text', text:texts[0]}, {kind:'html'}, {kind:'text', text:texts[1]}] }
      window.dispatchEvent(new CustomEvent('dsh-tavern-open-body-edit', { detail: { sessionId:'game', opener:button, edit, texts } }))
    }
  ` })
  await page.locator('body[data-ready]').waitFor()
  return page
}

test('正文编辑器保留分段草稿，切换楼层需确认，失败可重试，成功后焦点回到入口', async t => {
  const page = await editorPage(t, false)
  const panel = page.getByRole('region', { name: '编辑正文' })
  const first = panel.locator('textarea').first(), second = panel.locator('textarea').last()
  const prompt = page.locator('dialog[open]')
  await page.locator('#first').click()
  await panel.waitFor()
  assert.equal(await first.evaluate(node => document.activeElement === node), true)
  await second.fill('保留我的输入')
  await second.dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
  assert.equal(await prompt.count(), 0)
  await second.press('Escape')
  await prompt.waitFor()
  await page.keyboard.press('Escape')
  await prompt.waitFor({ state: 'hidden' })
  assert.equal(await second.inputValue(), '保留我的输入')
  await page.locator('#second').click()
  await prompt.getByText('继续编辑').click()
  assert.equal(await second.inputValue(), '保留我的输入')
  const save = panel.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await page.waitForFunction(() => Boolean(window.attempt))
  assert.deepEqual(await page.evaluate(() => window.attempt),
    { method: 'saveBodyEdit', sessionId: 'game', uid: 'first', texts: ['first', '保留我的输入'] })
  await page.locator('#second').click()
  assert.equal(await prompt.count(), 0)
  await page.evaluate(() => window.respond(false))
  await panel.getByRole('alert').waitFor()
  assert.equal(await second.inputValue(), '保留我的输入')
  await save.click()
  await page.evaluate(() => window.respond(true))
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => document.activeElement.id), 'first')
  await page.locator('#first').click()
  await second.fill('放弃这段')
  await page.locator('#second').click()
  await prompt.getByText('放弃修改').click()
  const other = page.getByRole('region', { name: '编辑这条输入' })
  assert.equal(await other.locator('textarea').first().inputValue(), 'second')
  await other.locator('textarea').first().press('Escape')
  await other.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => document.activeElement.id), 'second')
})

test('触屏正文不主动弹键盘，点遮罩不丢草稿，关闭和 Escape 都保护未保存内容', async t => {
  const page = await editorPage(t, true)
  const sheet = page.locator('.dsh-body-edit-sheet')
  const draft = sheet.locator('textarea').first()
  const prompt = page.locator('dialog[open]')
  await page.locator('#first').tap()
  await sheet.waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.tagName === 'TEXTAREA'), false)
  await draft.fill('触屏草稿')
  await page.touchscreen.tap(3, 40)
  assert.equal(await draft.inputValue(), '触屏草稿')
  await sheet.getByRole('button', { name: '关闭' }).tap()
  await prompt.getByText('继续编辑').tap()
  assert.equal(await draft.inputValue(), '触屏草稿')
  await page.keyboard.press('Escape')
  await prompt.getByText('放弃修改').tap()
  await sheet.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.attempt), undefined)
})
