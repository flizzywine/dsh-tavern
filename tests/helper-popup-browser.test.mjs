import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import test from 'node:test'
import { chromium } from 'playwright'
import { readTavernRuntimeAsset } from '../tavern-plugin/lib/domain/tavern-runtime-assets.js'
import { browserReactScript } from './fixtures/browser-react.mjs'

const companion = `
  async function openReport() {
    const content = window.parent.document.createElement('div');
    content.innerHTML = '<p>Card report</p><button type="button">Card action</button>';
    content.querySelector('button').onclick = () => { parent.cardClicks++; };
    return SillyTavern.callGenericPopup(content, SillyTavern.POPUP_TYPE.TEXT, '', { okButton: 'Close report' });
  }
  const localStyle = document.createElement('style');
  localStyle.textContent = '[data-dsh-helper-popup] { visibility: hidden }';
  document.head.append(localStyle);
  eventOn(getButtonEvent('Open report'), async () => {
    try { parent.popupResult = await openReport(); }
    catch (error) { parent.popupFailure = error.message; }
  });
  await new Promise(resolve => { parent.publishReport = resolve; });
  await initializeGlobal('CardReport', { openReport });
`
const status = `<button id="status-open">Open from status</button><script>
  const report = waitGlobalInitialized('CardReport');
  report.then(value => { parent.statusReady = typeof value?.openReport; });
  document.documentElement.dataset.waiting = 'true';
  document.querySelector('#status-open').onclick = async () => {
    parent.statusClicked = true;
    try { parent.statusResult = await (await report).openReport(); }
    catch (error) { parent.statusFailure = error.message; }
  };
</script>`

test('card menu and status frame open a parent-document popup and return clicks to the main page', { timeout: 25000 }, async t => {
  const bundle = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  const client = bundle.replace('exports.createTavernScriptExecutionModule=', 'exports.FixtureMenu=TavernScriptButtonMenu,exports.createTavernScriptExecutionModule=')
  const view = {
    chatId: 'chat', card: { name: 'Popup fixture' }, tavernRuntimePolicy: { trustedCardMode: true },
    tavernHelper: { chatId: 'chat', messages: [] },
    tavernHelperScripts: [{ id: 'report', name: 'Report', content: companion, buttons: [{ name: 'Open report', visible: true }] }]
  }
  const runner = `${await browserReactScript()}
    window.__ModuleLoader__ = { load(entry) { window.client = entry.factory(name => modules[name] || {}); } };
    ${client}
    const view = ${JSON.stringify(view)};
    const React = modules.react;
    const menu = modules['react-dom/client'].createRoot(document.querySelector('#menu'));
    const runtime = client.createTavernHelperScriptRuntime({
      window, document, resolveError() {}, onMutation() {}, rpc: async () => ({}),
      reportError: (_label, error) => { window.scriptError = error.message; },
      onButtons(buttons) {
        const owner = {
          subscribe: () => () => {},
          getSnapshot: () => snapshot,
          triggerButton: (_session, ...args) => runtime.triggerButton(...args)
        };
        const snapshot = { sessionId: 'session', buttons };
        menu.render(React.createElement(client.FixtureMenu, { owner, sessionId: 'session' }));
      }
    });
    window.cardClicks = 0;
    window.mainClicks = 0;
    window.addEventListener('global_CardReport_initialized', () => { window.globalReportEvent = true; });
    document.querySelector('#main').onclick = () => { window.mainClicks++; };
    document.querySelector('#status').srcdoc = client.buildTavernFrameDocument({
      token: 'status', helperContext: view.tavernHelper, trustedCardMode: true, persistent: true,
      leanRuntime: true, content: ${JSON.stringify(status)}
    });
    runtime.sync('session', view);
  `
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://fixture').pathname
    if (pathname === '/runner.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(runner)
    }
    const asset = await readTavernRuntimeAsset(pathname, { dataRoot: '', fetchImpl: null })
    if (asset) {
      res.setHeader('Content-Type', asset.mediaType)
      return res.end(asset.body)
    }
    if (pathname === '/') return res.end('<!doctype html><meta charset="utf-8"><style>[data-dsh-helper-popup] p{color:rgb(123, 45, 67)}</style><button id="main">Main action</button><div id="menu"></div><iframe id="status"></iframe><script src="/runner.js"></script>')
    res.writeHead(404).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(3000)
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' })
  const statusFrame = page.frameLocator('#status')
  await statusFrame.locator('html[data-waiting="true"]').waitFor()
  await page.waitForFunction(() => typeof window.publishReport === 'function')
  await page.evaluate(() => window.publishReport())

  const trigger = page.locator('[data-fork-action="script-buttons"]')
  async function openFromMenu() {
    await trigger.click()
    await page.getByText('Open report', { exact: true }).click()
  }
  const popup = page.locator('dialog[data-dsh-helper-popup]')
  const host = page.locator('#dsh-tavern-helper-script-host')
  await openFromMenu()
  await page.waitForFunction(() => document.querySelector('dialog[data-dsh-helper-popup]') || window.popupFailure || window.popupResult !== undefined)
  assert.equal(await page.evaluate(() => window.popupFailure), undefined)
  assert.equal(await popup.getByText('Card report').evaluate(node => getComputedStyle(node).color), 'rgb(123, 45, 67)')
  assert.equal(await host.isHidden(), true)
  await popup.getByRole('button', { name: 'Card action' }).click()
  assert.equal(await page.evaluate(() => window.cardClicks), 1)
  await popup.getByRole('button', { name: 'Close report' }).click()
  await page.waitForFunction(() => window.popupResult === 1)
  await page.locator('#main').click()
  assert.equal(await page.evaluate(() => window.mainClicks), 1)

  await statusFrame.locator('#status-open').click()
  assert.deepEqual(await page.evaluate(() => [window.statusReady, window.globalReportEvent, typeof window.CardReport]), ['function', true, 'object'])
  await page.waitForFunction(() => document.querySelector('dialog[data-dsh-helper-popup]') || window.statusResult !== undefined || window.statusFailure)
  assert.deepEqual(await page.evaluate(() => [window.statusClicked, window.statusResult, window.statusFailure]), [true, undefined, undefined])
  await popup.getByRole('button', { name: 'Close report' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#main').click()
  assert.equal(await page.evaluate(() => window.mainClicks), 2)

  await page.evaluate(() => {
    const showModal = HTMLDialogElement.prototype.showModal
    HTMLDialogElement.prototype.showModal = function () {
      HTMLDialogElement.prototype.showModal = showModal
      showModal.call(this)
      throw new Error('fixture render failed after showing modal')
    }
  })
  await openFromMenu()
  await page.waitForFunction(() => window.popupFailure === 'fixture render failed after showing modal')
  assert.equal(await popup.count(), 0)
  assert.equal(await host.isHidden(), true)
  await page.locator('#main').click()
  assert.equal(await page.evaluate(() => window.mainClicks), 3)

  await openFromMenu()
  await popup.getByRole('button', { name: 'Close report' }).waitFor()
  await popup.evaluate(node => node.remove())
  await page.waitForFunction(() => window.popupResult === 0)
  await page.locator('#main').click()
  assert.equal(await page.evaluate(() => window.mainClicks), 4)

  await page.evaluate(() => {
    window.popupResult = undefined
    const style = document.createElement('style')
    style.textContent = 'dialog[data-dsh-helper-popup] { visibility: hidden }'
    document.head.append(style)
  })
  await openFromMenu()
  await page.waitForFunction(() => window.popupResult === 0)
  assert.equal(await popup.count(), 0)
  await page.locator('#main').click()
  assert.equal(await page.evaluate(() => window.mainClicks), 5)
})
