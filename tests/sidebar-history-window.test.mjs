import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

// DSH 0.2.2 把工作区放在可滚动网格的第 4 行，设置区仍在滚动容器外。
const hostSidebar = `<!doctype html>
<style>
  body { margin: 0; }
  .host_root { display: flex; flex-direction: column; height: 100vh; width: 320px; }
  .host_scrollRegion { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; }
  [data-sidebar-scrollport] { display: grid; grid-template-columns: 4px minmax(0, 1fr) 6px; grid-template-rows: 8px max-content 2px max-content; flex: 1; min-height: 0; align-content: start; overflow: hidden auto; }
  .host_scrollFade { position: absolute; inset-inline: 0; bottom: 0; height: 24px; background: linear-gradient(to bottom, transparent, #fff); pointer-events: none; }
  .host_panelList { display: flex; grid-area: 2 / 2; }
  .host_regionArea { grid-area: 4 / 2; display: flex; flex-direction: column; min-height: 0; }
  .host_footArea { display: flex; flex: none; height: 40px; }
</style>
<body class="dsh-tavern-shell-active">
  <aside class="host_root">
    <div class="host_scrollRegion"><div data-sidebar-scrollport><nav class="host_panelList" aria-label="全局面板">插件 更多</nav><div class="host_regionArea">
      <main id="sidebar" data-slot="sidebar.workspaces"></main>
    </div></div><span class="host_scrollFade" aria-hidden="true"></span></div>
    <div class="host_footArea" data-slot="sidebar.settings"><button>设置</button></div>
  </aside>
</body>`

// 上百条会话时，手机抽屉展开那一帧不能把整张历史表都排一遍：侧栏只挂第一屏的行，
// 滚到底部再按屏追加。这里用真实的 client.js 起侧栏，确认挂载的行数被窗口截住、
// 滚动后才会变多。
const SESSIONS = 200
const sessions = Array.from({ length: SESSIONS }, (_, index) => ({
  sessionId: 'card-' + index,
  chatId: 'chat-' + index,
  mode: 'card',
  title: '工作台对话 ' + (index + 1),
  cardName: '卡 ' + (index + 1),
  created: Date.now() - index * 60_000,
}))

test('侧栏历史独立滚动并按屏追加，版本行固定在设置上方', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 640 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  await page.route('http://tavern.test/**', async route => {
    const url = route.request().url()
    if (!url.includes('/api/dsh-tavern/')) {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: hostSidebar,
      })
    }
    const method = new URL(url).pathname.split('/').at(-1)
    const responses = {
      listCards: { cards: [] },
      getCardOrganization: { organization: { groups: [], assignments: {} } },
      listSessions: { sessions },
      getUpdateStatus: { status: { phase: 'idle', host: 'cli', currentVersion: '3.2.0', currentCommit: 'a'.repeat(40) } },
      getHostCompatibility: {},
      confirmSessionPatch: {},
      getActiveInterfaceSkin: { css: '' },
    }
    return route.fulfill({ json: { ok: true, ...(responses[method] || {}) } })
  })

  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:{});}};` })
  await page.addScriptTag({ content: clientSource })
  await page.evaluate(() => {
    const slots = {}, noop = () => () => {}
    const sessionState = { current: '', byId: {} }
    const ctx = {
      inject() { return { dispose() {} } },
      get() {}, provide() {},
      effect(run, label) { return ['dsh-tavern: Tavern workspace browser'].includes(label) ? run() : () => {} },
      slots: { inject(_name, run) { return run() }, register(spec, component) { slots[spec.id || spec.name] = component; return () => {} } },
      sessions: { subagentAddress: () => null, refresh: async () => {}, list: { getSnapshot: () => sessionState }, binding: () => null },
      workspaces: {}, betterSidebar: { openTab() {} },
      layout: { toggleSidebar() {} },
      tavernSessionSignals: { subscribe: noop },
    }
    window.client.apply(ctx)
    const React = modules.react
    const root = modules['react-dom/client'].createRoot(document.querySelector('#sidebar'))
    window.setWide = wide => root.render(React.createElement(slots['sidebar.workspaces'], {
      wide, useSessions: select => select(sessionState), useWorkspaces: select => select({ items: [] }), renderSlot: () => null,
    }))
    window.setWide(true)
  })

  await page.getByRole('button', { name: '检查更新' }).waitFor()
  const footerLayout = () => page.evaluate(() => {
    const footer = document.querySelector('.dsh-tavern-update')
    const settings = document.querySelector('[data-slot="sidebar.settings"]')
    const scrollport = document.querySelector('[data-sidebar-scrollport]')
    return {
      footerBottom: footer.getBoundingClientRect().bottom,
      settingsGap: settings.getBoundingClientRect().top - footer.getBoundingClientRect().bottom,
      outerOverflow: scrollport.scrollHeight - scrollport.clientHeight,
    }
  })
  for (const label of ['全局面板', 'Global panels', 'グローバルパネル']) {
    const nav = page.locator('.host_panelList')
    await nav.evaluate((el, name) => el.setAttribute('aria-label', name), label)
    assert.equal(await nav.isVisible(), false)
  }
  const shortHistory = await footerLayout()
  assert.ok(shortHistory.settingsGap >= 0 && shortHistory.settingsGap <= 24, JSON.stringify(shortHistory))
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.host_scrollFade')).display), 'none', '隐藏宿主 _scrollFade，避免压在版本行上')

  // 卡片模式是平铺列表；游玩模式默认把历史按卡分组收起，那条路径本来就不挂行。
  await page.getByRole('radio', { name: '卡片', exact: true }).click()
  await page.locator('.dt-directory-row').first().waitFor({ state: 'visible' })

  const first = await page.evaluate(() => ({
    rows: document.querySelectorAll('.dt-directory-row').length,
    scrollHeight: document.querySelector('.dt-directory-scroll').scrollHeight,
    clientHeight: document.querySelector('.dt-directory-scroll').clientHeight,
  }))
  assert.ok(first.rows > 0, '第一屏有行')
  assert.ok(first.rows <= 30, '挂载的行数被窗口截住，不是整张 ' + SESSIONS + ' 条的列表：' + first.rows)
  assert.ok(first.scrollHeight > first.clientHeight, '第一屏就能滚动，滚动事件才会来：' + JSON.stringify(first))

  await page.locator('.dt-directory-row').first().hover()
  await page.mouse.wheel(0, 240)
  await page.waitForFunction(() => document.querySelector('.dt-directory-scroll').scrollTop > 0)
  assert.equal(await page.locator('[data-sidebar-scrollport]').evaluate(el => el.scrollTop), 0)
  await page.evaluate(() => {
    const list = document.querySelector('.dt-directory-scroll')
    list.scrollTop = list.scrollHeight
  })
  await page.waitForFunction(previous => document.querySelectorAll('.dt-directory-row').length > previous, first.rows)

  // The wheel can already have reached the prefetch margin before the
  // explicit jump. Leave the margin and settle any pending observer delivery
  // before comparing the retained page count across wide toggles.
  await page.locator('.dt-directory-scroll').evaluate(async el => {
    el.scrollTop = 120
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const grown = await page.evaluate(() => document.querySelectorAll('.dt-directory-row').length)
  assert.ok(grown > first.rows, '滚到底部后按屏追加：' + first.rows + ' -> ' + grown)
  assert.ok(grown < SESSIONS, '追加是一屏一屏来的，不会一次把整张表都挂上：' + grown)
  const list = page.locator('.dt-directory-scroll')
  const position = await list.evaluate(el => { window.originalDirectory = el; return el.scrollTop })
  assert.ok(position > 0)
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.setWide(false))
    await list.waitFor({ state: 'hidden' })
    await page.evaluate(() => window.setWide(true))
    await list.waitFor({ state: 'visible' })
    assert.ok(await list.evaluate(el => el === window.originalDirectory))
    assert.equal(await list.evaluate(el => el.scrollTop), position)
    assert.equal(await page.locator('.dt-directory-row').count(), grown)
  }
  await page.getByRole('button', { name: '搜索会话' }).click()
  const search = page.getByRole('searchbox')
  await search.fill('工作台')
  await page.waitForFunction(() => document.querySelector('.dt-directory-scroll').scrollTop === 0)
  await list.evaluate(el => { el.scrollTop = 90 })
  await page.evaluate(() => window.setWide(false))
  await list.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.setWide(true))
  await list.waitFor({ state: 'visible' })
  assert.equal(await search.inputValue(), '工作台')
  assert.equal(await list.evaluate(el => el.scrollTop), 90)
  await search.press('Escape')
  await page.getByRole('button', { name: '搜索会话' }).waitFor()
  assert.equal(await list.evaluate(el => el.scrollTop), position)
  const longHistory = await footerLayout()
  assert.equal(longHistory.footerBottom, shortHistory.footerBottom, '滚动和追加历史时版本行留在原位')
  assert.ok(longHistory.outerOverflow <= 1, '宿主容器不用跟着历史滚动：' + JSON.stringify(longHistory))

  await page.evaluate(() => document.documentElement.setAttribute('data-windows-titlebar', ''))
  await page.setViewportSize({ width: 1280, height: 760 })
  const windowsLayout = await footerLayout()
  assert.ok(windowsLayout.settingsGap >= 0 && windowsLayout.settingsGap <= 24, JSON.stringify(windowsLayout))
  assert.ok(windowsLayout.outerOverflow <= 1, JSON.stringify(windowsLayout))

  // 后续追加不改变已挂行：第一行仍然是同一条对话（已滚出视口的行受 content-visibility:auto 影响，innerText 为空）。
  assert.equal(await page.locator('.dt-directory-row').first().textContent().then(text => text.includes('工作台对话')), true)
  if (errors.length) throw Error(errors.join('\n'))
})
