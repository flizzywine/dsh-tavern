import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createCardHandlers } from '../tavern-plugin/lib/rpc/cards.js'
import { createRuntimeLogBuffer } from '../tavern-plugin/lib/domain/runtime-health.js'

const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

// 手机端左栏是抽屉：宿主的 _sidebarCol 收起时是 translate3d(-101%) + visibility: hidden。
// 报错面板画在侧栏子树里时，position: fixed 的包含块就是这个带 transform 的抽屉，整块跟着滑出屏幕——
// 正文界面里看不到，只有拉开左侧栏才出现。面板必须挂在 body 上，始终相对视口定位。
function phoneShell({ drawerOpen }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    :root { --dsw-alias-label-primary: #231f18; --dsw-alias-label-secondary: #6b655c; --dsw-alias-label-tertiary: #8d877d;
      --dsw-alias-border-l2: #e2dcd1; --dsw-alias-bg-base: #faf9f5; --dsw-specific-sidebar-fill: #f7f3ec;
      --dsw-specific-input-major: #fffdf9; --dsw-alias-interactive-bg-hover: #efe8dc; }
    html, body { margin: 0; height: 100%; background: var(--dsw-alias-bg-base); }
    #story { height: 100%; padding: 24px; box-sizing: border-box; }
    /* 抽屉收起：滑出屏幕并隐藏；展开：铺满视口。与 tavern.css 的手机抽屉规则同形。 */
    #drawer { position: fixed; inset: 0 auto 0 0; width: 100vw; z-index: 1300;
      ${drawerOpen ? 'transform: none; visibility: visible;' : 'transform: translate3d(-101%, 0, 0); will-change: transform; visibility: hidden;'} }
  </style>
  <link rel="stylesheet" href="/tavern.css">
</head>
<body class="dsh-tavern-shell-active">
  <div id="story">正文区域</div>
  <div id="drawer"><main id="sidebar"></main></div>
</body>
</html>`
}

async function mountPhoneSidebar(t, { drawerOpen = false, plugins = false, clock = false } = {}) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const shell = phoneShell({ drawerOpen })
  if (clock) {
    const time = new Date('2026-01-01T00:00:00Z')
    await page.clock.install({ time })
    await page.clock.pauseAt(new Date(+time + 1000))
  }
  const net = { reads: [], rev: '1', warnings: 0, runtimeLogs: createRuntimeLogBuffer() }
  const handlers = createCardHandlers({})
  function snapshot(channel) {
    net.reads.push(channel)
    const graph = { entries: Array.from({ length: 77 }, (_, i) => ({ id: i ? 'demo-' + i : '@card/demo', rev: net.rev })) }
    if (net.pending) return { graph, settled: false, diagnostics: { kind: 'pending' } }
    return { graph, scopes: {}, globalOwners: [], settled: true }
  }
  if (plugins) {
    page.on('console', msg => {
      if (msg.type() === 'warning' && msg.text().startsWith('dsh-tavern: 插件界面未能完成更新')) net.warnings++
    })
    await page.routeWebSocket('ws://tavern.test/api/dsh-tavern/ws', socket => {
      net.socket = socket
      socket.onMessage(frame => {
        if (!frame.startsWith('Q\t')) return
        const [, id, method] = frame.split('\n', 1)[0].split('\t')
        if (method === 'pagePluginGraph' && net.drop) {
          net.drop = false
          net.reads.push('dropped')
          return socket.close()
        }
        socket.send('R\t' + id + '\n' + JSON.stringify({ ok: true, ...reply(method, 'ws') }))
      })
    })
  }
  function reply(method, channel) {
    if (plugins && method === 'pagePluginGraph') return snapshot(channel)
    return ({
      getUpdateStatus: { status: { phase: 'idle', host: 'cli', currentVersion: '3.3.0', currentCommit: 'a'.repeat(40) } },
      listCards: { cards: [] },
      getCardOrganization: { organization: { groups: [], assignments: {} } },
      listSessions: { sessions: [] },
      getActiveInterfaceSkin: { css: '' },
    })[method] || {}
  }
  await page.route('http://tavern.test/**', async route => {
    const url = route.request().url()
    if (url.endsWith('/tavern.css')) return route.fulfill({ contentType: 'text/css', body: tavernCss })
    if (!url.includes('/api/dsh-tavern/')) return route.fulfill({ contentType: 'text/html', body: shell })
    const method = new URL(url).pathname.split('/').at(-1)
    if (method === 'recordPagePluginFailure') {
      const undo = net.runtimeLogs.install()
      try { await handlers.recordPagePluginFailure(route.request().postDataJSON()) }
      finally { undo() }
    }
    return route.fulfill({ json: { ok: true, ...reply(method, 'http') } })
  })
  await page.goto('http://tavern.test/')
  // 错误中心从 sessionStorage 恢复上一条记录：先放一条，挂载后就能看到面板。
  if (!plugins) await page.evaluate(() => {
    sessionStorage.setItem('dsh-tavern:error-history:v1', JSON.stringify([{
      id: 'tavern-error-1', source: '正文重新生成', message: 'Provider finish_reason: content_filter', code: '',
      firstAt: Date.now(), lastAt: Date.now(), count: 1,
    }]))
  })
  async function mount() {
    await page.addScriptTag({ content: await browserReactScript() })
    await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:name==='react-dom'?modules['react-dom']:{});}};` })
    await page.addScriptTag({ content: clientSource })
    await page.evaluate(plugins => {
      const slots = {}, noop = () => () => {}
      const sessionState = { current: '', byId: {} }
      window.applied = []
      window.failures = []
      window.addEventListener('dsh-tavern-plugin-graph-applied', () => { document.body.dataset.applied = window.applied.push(window.loaded) })
      const ctx = {
        inject(names, run) {
          if (plugins && names.join() === 'modules,sessions') run(ctx)
          return { dispose() {} }
        },
        get() {}, provide() {},
        modules: { entries: {
          sync(graph) { window.loaded = [graph.entries.length, graph.entries[0].rev] },
          state: { getSnapshot: () => ({ failures: window.failures }) },
        } },
        effect(run, label) {
          const active = ['dsh-tavern: Tavern workspace browser']
          if (plugins) active.push('dsh-tavern: card plugin browser halves', 'dsh-tavern: dedicated websocket rpc')
          return active.includes(label) ? run() : () => {}
        },
        slots: { inject(_name, run) { return run() }, register(spec, component) { slots[spec.id || spec.name] = component; return () => {} } },
        sessions: { subagentAddress: () => null, refresh: async () => {}, list: { getSnapshot: () => sessionState, subscribe: noop }, binding: () => null },
        workspaces: {}, betterSidebar: { openTab() {} }, layout: { toggleSidebar() {} },
        tavernSessionSignals: { subscribe: noop },
      }
      window.client.apply(ctx)
      const React = modules.react
      modules['react-dom/client'].createRoot(document.querySelector('#sidebar')).render(React.createElement(slots['sidebar.workspaces'], {
        wide: false, useSessions: select => select(sessionState), useWorkspaces: select => select({ items: [] }), renderSlot: () => null,
      }))
    }, plugins)
  }
  await mount()
  if (!plugins) await page.locator('.dsh-tavern-error-center').waitFor({ state: 'attached' })
  t.after(() => { if (errors.length) throw Error(errors.join('\n')) })
  return { page, net, mount }
}

function panelState(page) {
  return page.evaluate(() => {
    const element = document.querySelector('.dsh-tavern-error-center')
    if (!element) return { found: false }
    const rect = element.getBoundingClientRect()
    return {
      found: true,
      inBody: element.parentElement === document.body,
      insideDrawer: Boolean(element.closest('#drawer')),
      visible: element.checkVisibility ? element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) : rect.width > 0,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      viewport: { width: innerWidth, height: innerHeight },
    }
  })
}

test('抽屉收起时，报错面板挂在 body 上，正文界面里直接可见', async t => {
  const { page } = await mountPhoneSidebar(t)
  const state = await panelState(page)
  assert.equal(state.found, true, '有错误记录时面板应当渲染')
  assert.equal(state.inBody, true, '面板要挂在 body 上，不能留在带 transform 的抽屉子树里')
  assert.equal(state.insideDrawer, false, '面板不能留在抽屉里，否则抽屉收起时跟着滑出屏幕')
  assert.equal(state.visible, true, '抽屉收起时面板仍然可见')
  assert.ok(state.rect.x >= 0 && state.rect.y >= 0, '面板要落在视口内：' + JSON.stringify(state.rect))
  assert.ok(state.rect.x + state.rect.width <= state.viewport.width + 1, '面板不能超出视口右边：' + JSON.stringify(state.rect))
  assert.equal(await page.locator('.dsh-tavern-error-center').isVisible(), true)
})

test('抽屉展开时，报错面板仍按视口定位，不随抽屉内容滚动', async t => {
  const { page } = await mountPhoneSidebar(t, { drawerOpen: true })
  const state = await panelState(page)
  assert.equal(state.inBody, true)
  assert.equal(state.visible, true)
  assert.ok(state.rect.x >= 0 && state.rect.y >= 0, '面板要落在视口内：' + JSON.stringify(state.rect))
})

test('手机报错面板聚焦并展开详情也在首次上报后三秒消失', async t => {
  const { page } = await mountPhoneSidebar(t, { clock: true })
  const panel = page.locator('.dsh-tavern-error-center')
  await panel.locator('summary').evaluate(el => { el.focus(); el.click() })
  await page.clock.runFor(2999)
  assert.equal(await panel.isVisible(), true)
  await page.clock.runFor(1)
  await panel.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => sessionStorage.getItem('dsh-tavern:error-history:v1')), '[]', '自动移除后不留记录，刷新页面不会又冒出来')
})

test('手机实际入口首进和回前台，清单读取中断回退 HTTP，重连后不误报', async t => {
  const { page, net } = await mountPhoneSidebar(t, { plugins: true })
  await page.waitForFunction(() => window.applied.length === 1)
  assert.deepEqual(net.reads, ['ws', 'ws'])
  net.drop = true
  net.rev = '2'
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => window.applied.length === 2)
  assert.deepEqual(await page.evaluate(() => window.applied), [[77, '1'], [77, '2']])
  assert.deepEqual(net.reads.slice(2, 4), ['dropped', 'http'])
  assert.equal(net.warnings, 0)
  assert.deepEqual(net.runtimeLogs.read(), [])
  assert.equal(await page.locator('.dsh-tavern-error-center').count(), 0)
})

test('服务持续未就绪时有限重试，只有 WebSocket 重连也能清除提示', async t => {
  const { page, net } = await mountPhoneSidebar(t, { plugins: true })
  await page.waitForFunction(() => window.applied.length === 1)
  net.pending = true
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const panel = page.locator('.dsh-tavern-error-center')
  await panel.waitFor({ state: 'visible' })
  assert.match(await panel.innerText(), /仍在处理中/)
  assert.equal(net.reads.length, 5)
  net.pending = false
  net.rev = '2'
  await net.socket.close()
  await page.waitForFunction(() => window.applied.length === 2)
  await panel.waitFor({ state: 'detached' })
  assert.equal(net.reads.length, 7)
  assert.equal(net.warnings, 1)
  assert.deepEqual(net.runtimeLogs.read(), [])
})

test('真实插件故障重复上报不续时，消失后保留日志，刷新并同步成功即清除旧提示', async t => {
  const { page, net, mount } = await mountPhoneSidebar(t, { plugins: true, clock: true })
  await page.locator('body[data-applied="1"]').waitFor()
  async function fail() {
    const logged = page.waitForResponse('**/recordPagePluginFailure')
    await page.evaluate(() => {
      window.failures = [{ id: '@card/demo', message: 'SyntaxError: invalid script' }]
      window.dispatchEvent(new Event('dsh-tavern-user-plugins-changed'))
    })
    const payload = (await logged).request().postDataJSON()
    assert.deepEqual(payload.issues, [{ id: '@card/demo', reason: '插件脚本异常（SyntaxError）' }])
    assert.doesNotMatch(JSON.stringify(payload), /invalid script/)
  }
  const panel = page.locator('.dsh-tavern-error-center')
  await fail()
  await panel.waitFor({ state: 'visible' })
  assert.match(await panel.innerText(), /@card\/demo：插件脚本异常（SyntaxError）/)
  await page.clock.runFor(2000)
  await fail()
  await page.clock.runFor(1000)
  await panel.waitFor({ state: 'detached' })
  assert.equal(net.warnings, 2)
  assert.equal(net.runtimeLogs.read().length, 2)
  await page.evaluate(() => {
    window.failures = []
    window.dispatchEvent(new Event('online'))
  })
  await page.locator('body[data-applied="2"]').waitFor()
  await fail()
  await panel.waitFor({ state: 'visible' })
  await page.reload()
  await mount()
  await page.locator('body[data-applied="1"]').waitFor()
  assert.equal(await page.evaluate(() => sessionStorage.getItem('dsh-tavern:error-history:v1')), '[]')
  assert.equal(await panel.count(), 0)
  assert.equal(net.warnings, 3)
  assert.equal(net.runtimeLogs.read().length, 3)
  for (const { message } of net.runtimeLogs.read()) assert.match(message, /@card\/demo：插件脚本异常（SyntaxError）/)
})
