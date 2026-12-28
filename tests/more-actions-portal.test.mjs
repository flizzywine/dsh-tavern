import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { installWorkbenchUi } from './fixtures/workbench-ui.mjs'

test('更多菜单通过共享浮层挂载，支持键盘、焦点归还与外部点击', async t => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  const start = source.indexOf('function TavernMoreActions(')
  const component = source.slice(start, source.indexOf('// @include variable-receipt.js', start))
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(3000)
  await page.setContent('<div id="root" data-dsh-card-stage-scheme="dark"></div><button id="outside" style="position:fixed;right:10px">outside</button>')
  await page.addScriptTag({ content: await browserReactScript() })
  await installWorkbenchUi(page)
  await page.addScriptTag({ content: `
    const React = modules.react
    const button = (name, disabled = false) => () => React.createElement('button', { disabled, role: 'menuitem' }, name)
    const TavernStopBackgroundAction = button('stop', true), TavernEditBodyAction = button('edit'),
      TavernRollbackAction = button('rollback'), TavernUndoRollbackAction = button('undo'),
      TavernDebugButton = button('debug'), TavernCompactionAction = button('compact')
    ${component}
    modules['react-dom/client'].createRoot(document.getElementById('root')).render(React.createElement(TavernMoreActions, {sessionId: 'game'}))
  ` })
  const trigger = page.locator('[data-fork-action="more"]')
  const menu = page.getByRole('menu')
  const focus = text => page.waitForFunction(value => document.activeElement.textContent === value, text)
  const open = async () => {
    await trigger.click()
    await focus('edit')
    assert.equal(await menu.getAttribute('data-dsh-card-stage-scheme'), 'dark')
    assert.equal(await menu.evaluate(node => !node.closest('#root')), true)
  }
  const closed = async () => {
    await menu.waitFor({ state: 'detached' })
    assert.equal(await page.locator('[role="menu"]').count(), 0)
  }
  await closed()
  await open()
  for (const [key, label] of [['ArrowDown', 'rollback'], ['End', 'compact'], ['ArrowDown', 'edit'], ['Home', 'edit']]) {
    await page.keyboard.press(key)
    await focus(label)
  }
  await page.keyboard.press('Escape')
  await closed()
  assert.ok(await trigger.evaluate(node => document.activeElement === node))
  await open()
  await page.keyboard.press('Enter')
  await closed()
  assert.ok(await trigger.evaluate(node => document.activeElement === node))
  await open()
  await page.keyboard.press('Tab')
  await closed()
  await open()
  await page.locator('#outside').click()
  await closed()
  await focus('outside')
})
