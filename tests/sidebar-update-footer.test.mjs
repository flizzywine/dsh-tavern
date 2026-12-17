import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

// 侧栏底部的版本行和「检查更新」不能等 getUpdateStatus 回来才出现：状态读到慢（后端忙、
// 页面刚重载、切对话后重挂）时整行会先消失再出现，看起来就是按钮时有时无。
async function mountSidebar(t, initialStatus = { phase: 'idle', host: 'cli', currentVersion: '3.2.0', currentCommit: 'a390af1c0ffee5' }, methodResponses = {}) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const errors = [], methods = []
  page.on('pageerror', error => errors.push(error.message))
  let releaseStatus
  const statusGate = new Promise(resolve => { releaseStatus = resolve })
  let held = true
  await page.route('http://tavern.test/**', async route => {
    const url = route.request().url()
    if (!url.includes('/api/dsh-tavern/')) return route.fulfill({ contentType: 'text/html', body: '<main id="sidebar"></main>' })
    const method = new URL(url).pathname.split('/').at(-1)
    methods.push(method)
    if (method === 'getUpdateStatus') {
      if (held) { await statusGate; held = false }
      return route.fulfill({ json: { ok: true, status: initialStatus } })
    }
    const responses = {
      listCards: { cards: [] },
      getCardOrganization: { organization: { groups: [], assignments: {} } },
      listSessions: { sessions: [] },
      getHostCompatibility: { compatibility: { status: 'allowed', version: '0.2.2-rc.5' } },
      confirmSessionPatch: {},
      getActiveInterfaceSkin: { css: '' },
      ...methodResponses,
    }
    return route.fulfill({ json: { ok: true, ...(responses[method] || {}) } })
  })
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:{});}};` })
  await page.addScriptTag({ content: clientSource })
  await page.evaluate(() => {
    const slots = {}, noop = () => () => {}
    const tabCalls = []
    const sessionState = { current: '', byId: {} }
    const ctx = {
      inject() { return { dispose() {} } },
      get() {}, provide() {},
      effect(run, label) { return ['dsh-tavern: Tavern workspace browser'].includes(label) ? run() : () => {} },
      slots: { inject(_name, run) { return run() }, register(spec, component) { slots[spec.id || spec.name] = component; return () => {} } },
      sessions: { subagentAddress: () => null, refresh: async () => {}, list: { getSnapshot: () => sessionState }, binding: () => null },
      workspaces: {}, betterSidebar: { openTab(seed) { tabCalls.push(seed.type) } },
      layout: { toggleSidebar() { tabCalls.push('close-left') } },
      tavernSessionSignals: { subscribe: noop },
    }
    window.client.apply(ctx)
    window.exerciseSidebarTabs = async () => {
      tabCalls.length = 0
      const { props } = slots['sidebar.workspaces']({ wide: true })
      const sessionId = 'card-session'
      await props.openConversationSettingsTab(sessionId)
      await props.openCardLibraryTab(sessionId)
      await props.openPresetLibraryTab(sessionId)
      await props.openWorldBookLibraryTab(sessionId)
      await props.openResourcesTab(sessionId)
      return tabCalls
    }
    const React = modules.react
    modules['react-dom/client'].createRoot(document.querySelector('#sidebar')).render(React.createElement(slots['sidebar.workspaces'], {
      wide: true, useSessions: select => select(sessionState), useWorkspaces: select => select({ items: [] }), renderSlot: () => null,
    }))
  })
  t.after(() => { if (errors.length) throw Error(errors.join('\n')) })
  return { page, releaseStatus, methods }
}

test('侧栏在桌面宽度打开标签，在移动端断点只收起左栏', async t => {
  const { page, releaseStatus } = await mountSidebar(t)
  releaseStatus()
  await page.setViewportSize({ width: 1024, height: 800 })
  assert.deepEqual(await page.evaluate(() => window.exerciseSidebarTabs()), [
    'dsh-tavern:conversation-settings', 'dsh-tavern:status', 'dsh-tavern:cards',
    'dsh-tavern:presets', 'dsh-tavern:worldbooks', 'dsh-tavern:resources',
  ])
  await page.setViewportSize({ width: 1023, height: 800 })
  assert.deepEqual(await page.evaluate(() => window.exerciseSidebarTabs()), ['close-left'])
})

test('更新状态还没回来时，版本行和「检查更新」已经在侧栏底部', async t => {
  const { page, releaseStatus, methods } = await mountSidebar(t)
  const row = page.locator('.dsh-tavern-update-row')
  await row.waitFor({ state: 'visible' })
  const check = page.getByRole('button', { name: '检查更新', exact: true })
  await check.waitFor({ state: 'visible' })
  assert.equal(await check.isDisabled(), false, '首次状态查询慢时也能直接检查更新')
  assert.equal(await page.locator('.dsh-tavern-update-identity').innerText(), 'DSH Tavern')

  releaseStatus()
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-update-identity')?.textContent?.includes('DSH 0.2.2-rc.5'))
  assert.equal(await page.locator('.dsh-tavern-update-identity').innerText(), 'DSH Tavern v3.2.0 · DSH 0.2.2-rc.5 · a390af1')
  assert.equal(methods.filter(method => method === 'getHostCompatibility').length, 1)
  assert.equal(await check.isVisible(), true)
  assert.equal(await check.isDisabled(), false)
})

test('Next 插件分发在状态读回后移除酒馆的检查更新入口', async t => {
  const { page, releaseStatus, methods } = await mountSidebar(t, {
    phase: 'package-managed', host: 'next', pluginManaged: true, currentVersion: '3.2.0',
  })
  const updateRow = page.locator('.dsh-tavern-update-row')
  await updateRow.getByRole('button', { name: '检查更新', exact: true }).waitFor()
  releaseStatus()
  await updateRow.waitFor({ state: 'detached' })
  assert.ok(methods.includes('getUpdateStatus'))
  assert.ok(!methods.includes('checkUpdate'))
})

test('纸感皮肤无需悬停即可看见命令行版的检查更新按钮', async t => {
  const { page, releaseStatus } = await mountSidebar(t)
  releaseStatus()
  const paperSkin = await readFile(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
  await page.addStyleTag({ content: paperSkin })
  const check = page.getByRole('button', { name: '检查更新', exact: true })
  await check.waitFor({ state: 'visible' })
  assert.equal(await check.evaluate(button => getComputedStyle(button.parentElement).opacity), '1')
})

test('刚打开页面时不用等待状态查询，直接点击检查更新', async t => {
  const available = { phase: 'update-available', host: 'cli', currentVersion: '3.2.0', currentCommit: 'a'.repeat(40), latestCommit: 'b'.repeat(40) }
  const { page, releaseStatus, methods } = await mountSidebar(t, undefined, { checkUpdate: { status: available } })
  const check = page.getByRole('button', { name: '检查更新', exact: true })
  await check.waitFor({ state: 'visible' })
  assert.equal(await check.isDisabled(), false)
  await check.click()
  await page.getByRole('button', { name: '进行更新', exact: true }).waitFor({ state: 'visible' })
  assert.ok(methods.includes('checkUpdate'))
  releaseStatus()
})

test('发现更新时进行更新可点击，确认后真正发送 startUpdate', async t => {
  const available = { phase: 'update-available', host: 'cli', currentVersion: '3.2.0', currentCommit: 'a'.repeat(40), latestCommit: 'b'.repeat(40) }
  const { page, releaseStatus, methods } = await mountSidebar(t, available, {
    startUpdate: { status: { phase: 'running', host: 'cli', cancellable: false } },
  })
  releaseStatus()
  const update = page.getByRole('button', { name: '进行更新', exact: true })
  await update.waitFor({ state: 'visible' })
  assert.equal(await update.isDisabled(), false)
  await update.click()
  const dialog = page.getByRole('dialog', { name: '确认操作' })
  await dialog.waitFor({ state: 'visible' })
  await dialog.getByRole('button', { name: '确认', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-update-button')?.textContent === '正在更新…')
  assert.ok(methods.includes('startUpdate'))
})

test('NEXT 宿主由酒馆启动器管理更新，侧栏底部不渲染重复的 CLI 更新控件', async t => {
  const nextStatus = { phase: 'update-available', host: 'next', currentVersion: '3.5.0', currentCommit: 'a'.repeat(40), latestCommit: 'b'.repeat(40) }
  const { page, releaseStatus } = await mountSidebar(t, nextStatus)
  releaseStatus()
  await page.waitForFunction(() => !document.querySelector('.dsh-tavern-update'))
  assert.equal(await page.locator('.dsh-tavern-update').count(), 0)
})
