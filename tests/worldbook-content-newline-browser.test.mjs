import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from 'playwright'

test('手动编辑世界书内容时按回车换行而不退出编辑，失焦或 Ctrl+Enter 保存', async t => {
  const host = spawn(process.execPath, ['tests/fixtures/worldbook-editor-ui.mjs'], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env })
  t.after(() => host.kill())
  const [chunk] = await once(host.stdout, 'data')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } })
  page.on('pageerror', error => { throw error })
  await page.goto(String(chunk).trim())

  await page.locator('button.dsh-wbd-entry-main[title="Alice"]').click()
  const entry = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Alice"]') })

  const updates = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/updateWorldBook')) {
      updates.push(request.postDataJSON().update.operations)
    }
  })

  // 1. 点击编辑按钮进入内容编辑，按 Enter 和 Shift+Enter 都应正常换行且不退出编辑、不提前保存
  await entry.getByRole('button', { name: '编辑内容', exact: true }).click()
  const textarea = entry.locator('[data-entry-content] textarea')
  await textarea.waitFor({ state: 'visible' })
  await textarea.fill('第一行')
  await textarea.press('Enter')
  assert.equal(await textarea.count(), 1, '按 Enter 后仍停留在编辑态')
  assert.equal(await textarea.evaluate(el => document.activeElement === el), true, '按 Enter 后焦点仍在文本框内')
  await textarea.type('第二行')
  await textarea.press('Shift+Enter')
  await textarea.type('第三行')
  assert.equal(await textarea.inputValue(), '第一行\n第二行\n第三行')
  assert.equal(updates.length, 0, '未退出编辑前不应触发保存')

  // 失焦后保存并退出编辑态
  const blurSaved = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/updateWorldBook'))
  await textarea.blur()
  const blurRecord = await (await blurSaved).json()
  assert.equal(blurRecord.view.entries.find(item => item.comment === 'Alice').content, '第一行\n第二行\n第三行')
  await entry.locator('[data-entry-preview]').waitFor({ state: 'visible' })
  assert.equal(await entry.locator('[data-entry-preview]').innerText(), '第一行\n第二行\n第三行')

  // 2. 双击再次进入编辑，按 Enter 换行后用 Ctrl+Enter 快捷保存并退出编辑
  await entry.locator('[data-entry-preview]').dblclick()
  await textarea.waitFor({ state: 'visible' })
  await textarea.evaluate(el => el.setSelectionRange(el.value.length, el.value.length))
  await textarea.press('Enter')
  await textarea.type('第四行')
  assert.equal(await textarea.inputValue(), '第一行\n第二行\n第三行\n第四行')

  const shortcutSaved = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/updateWorldBook'))
  await textarea.press('Control+Enter')
  const shortcutRecord = await (await shortcutSaved).json()
  assert.equal(shortcutRecord.view.entries.find(item => item.comment === 'Alice').content, '第一行\n第二行\n第三行\n第四行')
  await entry.locator('[data-entry-preview]').waitFor({ state: 'visible' })

  // 3. 单行字段（标题）按 Enter 仍应正常保存并失焦
  const titleInput = entry.getByRole('textbox', { name: '标题', exact: true })
  await titleInput.fill('Alice 改')
  const titleSaved = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/updateWorldBook'))
  await titleInput.press('Enter')
  const titleRecord = await (await titleSaved).json()
  assert.equal(titleRecord.view.entries.some(item => item.comment === 'Alice 改'), true)
  const renamedEntry = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Alice 改"]') })
  assert.equal(await renamedEntry.getByRole('textbox', { name: '标题', exact: true }).evaluate(el => document.activeElement === el), false)
})
