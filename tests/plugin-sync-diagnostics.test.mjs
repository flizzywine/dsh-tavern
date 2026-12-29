import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = name => readFileSync(new URL('../tavern-plugin/src/client/' + name, import.meta.url), 'utf8')
const cardPlugins = source('features/card-plugins.js')
const pluginSource = cardPlugins.slice(cardPlugins.indexOf('const tavernCardPluginScopes'), cardPlugins.indexOf('/** Whether a plugin may show itself'))
const errorSource = source('ui/error-center.js')
const errorHub = errorSource.slice(errorSource.indexOf('function isIgnoredTavernError'), errorSource.indexOf('// Stage, galgame'))
const packSource = source('asset-pack-ui.js')
const { playerErrorText } = vm.runInNewContext(packSource.slice(0, packSource.indexOf('function createAssetPackUI'))
  + '\n({ playerErrorText })', { console: { warn() {} } })
const graph = rev => ({ entries: [{ id: 'dsh-tavern-plugin', rev: 'boot' }, { id: '@card/demo', rev: rev || '1' }] })
const healthy = { graph: graph(), settled: true, scopes: {}, globalOwners: [] }

function run(t, opts = {}) {
  const window = new EventTarget()
  window.document = new EventTarget()
  window.document.visibilityState = 'visible'
  const storage = opts.storage || new Map(), warnings = [], reports = []
  window.sessionStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  let calls = 0, syncs = 0, dispose, onSessionChange, current = 'A'
  const state = { answer: () => healthy, failures: [], releaseChange: false, ...opts }
  const rpc = async method => {
    if (method === 'cardPluginScopes') return { scopes: {} }
    assert.equal(method, 'pagePluginGraph')
    return state.answer(++calls)
  }
  const scope = new Function('window', 'rpc', 'tavernMainSessionId', 'console', 'tavernPlayEvents', errorHub + pluginSource
    + '; return { follow: followTavernPagePlugins, store: tavernCardPluginScopes, hub: tavernErrorHub }')(
    window, rpc, () => current, { warn: (...args) => warnings.push(args) }, { emit: event => reports.push(event) })
  scope.follow({ inject: (_, go) => go({
    modules: {
      entries: { sync() { syncs++; if (state.syncError) throw state.syncError },
        state: { getSnapshot: () => ({ failures: state.failures }) },
        releaseChange: { getSnapshot: () => state.releaseChange } },
      manifest: { modules: [{ id: 'dsh-tavern-plugin', rev: 'boot' }] },
    },
    sessions: { list: { subscribe(fn) { onSessionChange = fn; return () => { onSessionChange = null } } } },
    effect: fn => { dispose = fn() },
  }) })
  t.after(() => dispose())
  // This is the real first plugin-scope subscription, before changing sessions or returning from background.
  t.after(scope.store.subscribe(() => {}))
  const load = () => scope.store.load()
  const latest = () => scope.hub.getSnapshot()[0]
  return { state, load, latest, calls: () => calls, syncs: () => syncs, storage, warnings, reports, window, dispose,
    switchSession(id) { current = id; onSessionChange() },
    report: scope.hub.report,
    dismiss: () => scope.hub.dismiss(latest().id) }
}

test('healthy first entry syncs both snapshots without warning', async t => {
  const app = run(t)
  await app.load()
  assert.equal(app.calls(), 2)
  assert.equal(app.syncs(), 1)
  assert.equal(app.latest(), undefined)
})

test('first entry waits for the service and confirms both reads after a dropped second snapshot', async t => {
  const app = run(t, { answer(n) {
    if (n === 1) return { graph: null, settled: false }
    if (n === 3) throw Object.assign(new Error('连接已中断，请稍后重试'), { retryable: true })
    return healthy
  } })
  await app.load()
  assert.equal(app.calls(), 5)
  assert.deepEqual(app.reports, [])
  assert.deepEqual(app.warnings, [])
  assert.equal(app.latest(), undefined)
})

test('wake retries a pending host without reloading mounted entries or flashing a warning', async t => {
  const app = run(t)
  await app.load()
  app.state.answer = n => n === 3 ? { graph: graph(), settled: false, diagnostics: { kind: 'pending' } } : healthy
  app.window.document.dispatchEvent(new Event('visibilitychange'))
  await app.load()
  assert.equal(app.calls(), 5)
  assert.equal(app.syncs(), 1)
  assert.deepEqual(app.reports, [])
  assert.deepEqual(app.warnings, [])
})

test('a fresh page clears only a restored plugin warning after confirming the new graph', async t => {
  const key = 'dsh-tavern:error-history:v1'
  for (const source of ['插件界面', '正文重新生成']) {
    const item = { id: 'old', source, message: '上一页的提示', firstAt: Date.now(), lastAt: Date.now(), count: 1 }
    const storage = new Map([[key, JSON.stringify([item])]])
    const second = Promise.withResolvers()
    const app = run(t, { storage, answer: n => n === 1 ? healthy : second.promise })
    const loaded = app.load()
    assert.equal(app.latest().id, 'old')
    second.resolve(healthy)
    await loaded
    assert.equal(app.latest()?.source, source === '插件界面' ? undefined : source)
    assert.equal(JSON.parse(storage.get(key)).length, source === '插件界面' ? 0 : 1)
  }
})

test('successful confirmation leaves a newer unrelated warning intact', async t => {
  const key = 'dsh-tavern:error-history:v1'
  const storage = new Map([[key, JSON.stringify([{ id: 'old', source: '插件界面', message: '旧提示' }])]])
  const second = Promise.withResolvers()
  const app = run(t, { storage, answer: n => n === 1 ? healthy : second.promise })
  const loaded = app.load()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(app.calls(), 2)
  app.report('正文重新生成', { message: '生成失败' })
  second.resolve(healthy)
  await loaded
  assert.equal(app.latest().source, '正文重新生成')
  assert.equal(JSON.parse(storage.get(key))[0].message, '生成失败')
})

test('switching sessions during a retry discards the old reply and confirms only the new graph', async t => {
  const retry = Promise.withResolvers(), started = Promise.withResolvers()
  const app = run(t, { answer(n) {
    if (n === 1) throw new TypeError('Failed to fetch')
    if (n === 2) { started.resolve(); return retry.promise }
    return { ...healthy, graph: graph('2') }
  } })
  const loaded = app.load()
  await started.promise
  app.switchSession('B')
  retry.resolve(healthy)
  await loaded
  assert.equal(app.calls(), 4)
  assert.equal(app.syncs(), 1)
  assert.deepEqual(app.reports, [])
  assert.deepEqual(app.warnings, [])
})

test('real module failures are logged on each attempt, while identical notices stay dismissed until recovery', async t => {
  const failures = [{ id: '@card/demo', message: 'SyntaxError: invalid script' }]
  const app = run(t, { failures })
  await app.load()
  assert.equal(app.calls(), 1)
  assert.match(playerErrorText(app.latest()), /@card\/demo：插件脚本异常（SyntaxError）/)
  const dismissed = app.latest().id
  app.dismiss()
  await app.load()
  assert.equal(app.latest(), undefined)
  app.state.failures = []
  await app.load()
  assert.equal(app.latest(), undefined)
  app.state.failures = failures
  await app.load()
  assert.notEqual(app.latest().id, dismissed)
  await app.load()
  assert.equal(app.latest().count, 1)
  assert.equal(app.warnings.length, 4)
  for (const [message] of app.warnings) assert.match(message, /@card\/demo：插件脚本异常（SyntaxError）/)
})

test('disposal cancels a pending retry and a new install takes precedence over a delayed wake', async t => {
  for (const stop of [true, false]) {
    const app = run(t, { answer: n => {
      if (n === 1) throw new TypeError('Failed to fetch')
      return healthy
    } })
    const first = app.load()
    await new Promise(resolve => setImmediate(resolve))
    if (stop) app.dispose()
    else app.window.dispatchEvent(new Event('dsh-tavern-user-plugins-changed'))
    await first
    assert.equal(app.calls(), stop ? 1 : 3)
    assert.equal(app.syncs(), stop ? 0 : 1)
    assert.deepEqual(app.reports, [])
    assert.deepEqual(app.warnings, [])
  }
})

test('denied requests are reported immediately without retry or a guessed plugin name', async t => {
  const app = run(t, { answer() { throw Object.assign(new Error('denied'), { status: 403, retryable: false }) } })
  await app.load()
  assert.equal(app.calls(), 1)
  assert.match(playerErrorText(app.latest()), /HTTP 403 请求失败/)
  assert.doesNotMatch(app.latest().message, /@card\/demo/)
})

test('first-entry diagnostics name the failed modules and safe reasons in the error center and copied text', async t => {
  const app = run(t, { failures: [
    { id: '@card/demo', message: 'TypeError: Failed to fetch https://secret.example/a?token=super-secret' },
    { id: 'dsh-another-plugin', message: 'client-modules: dsh-another-plugin is waiting for activation' },
    { id: 'dsh-third', message: 'SyntaxError: private story contents /home/private/path' },
    { id: 'dsh-fourth', message: 'arbitrary sensitive narrative payload' },
    { id: 'https://secret.example/id?token=bad', message: 'HTTP 403 secret-body' },
  ] })
  await app.load()
  const item = app.latest()
  assert.equal(item.source, '插件界面')
  assert.match(item.message, /@card\/demo：前端资源或网络请求失败/)
  assert.match(item.message, /dsh-another-plugin：等待激活/)
  assert.match(item.message, /dsh-third：插件脚本异常（SyntaxError）/)
  assert.match(item.message, /dsh-fourth：加载或执行失败/)
  assert.match(item.message, /未标识插件：HTTP 403 请求失败/)
  assert.match(item.message, /请先保存未发送的输入，再刷新页面/)
  const shown = playerErrorText(item)
  assert.match(shown, /@card\/demo/)
  assert.match(shown, /dsh-another-plugin/)
  for (const text of [item.message, shown, app.storage.get('dsh-tavern:error-history:v1')]) {
    assert.doesNotMatch(text, /secret\.example|super-secret|private story|\/home\/private|sensitive narrative|secret-body|token=/)
  }
})

test('server pending state is not attributed to any plugin, repeated warning deduplicates and successful retry clears it', async t => {
  const app = run(t, { answer: () => ({ graph: graph(), settled: false, diagnostics: { kind: 'pending' } }) })
  await app.load()
  const first = app.latest()
  assert.equal(app.calls(), 3, 'stop after two retries')
  assert.match(playerErrorText(first), /服务端插件同步仍在处理中/)
  assert.doesNotMatch(first.message, /@card\/demo|dsh-tavern-plugin/)
  await app.load()
  assert.equal(app.latest().id, first.id)
  assert.equal(app.latest().count, 1)
  app.state.answer = () => healthy
  await app.load()
  assert.equal(app.latest(), undefined)
})

test('server mismatch diagnostics include the IDs missing from the graph and the reason for each', async t => {
  const app = run(t, { answer: () => ({
    graph: graph(), settled: false, diagnostics: { kind: 'entries', issues: [
      { id: 'dsh-missing', reason: 'missing' },
      { id: '@card/demo', reason: 'client-mismatch' },
      { id: 'dsh-obsolete', reason: 'unexpected' },
    ] }
  }) })
  await app.load()
  const shown = playerErrorText(app.latest())
  assert.equal(app.calls(), 1, 'concrete registration issues are not startup delays')
  assert.match(shown, /dsh-missing：服务端未注册前端模块/)
  assert.match(shown, /@card\/demo：服务端注册的前端模块与当前版本不一致/)
  assert.match(shown, /dsh-obsolete：服务端仍保留不在当前清单中的模块/)
})

test('new diagnostics replace a pending warning when the cause changes, then remain deduplicated', async t => {
  const app = run(t, { answer: () => ({ graph: graph(), settled: false, diagnostics: { kind: 'pending' } }) })
  await app.load()
  const first = app.latest()
  app.state.answer = () => healthy
  app.state.failures = [{ id: '@card/demo', message: 'client-modules: @card/demo import failed (see console)' }]
  await app.load()
  const second = app.latest()
  assert.notEqual(second.id, first.id)
  assert.match(playerErrorText(second), /@card\/demo：前端模块导入失败/)
  await app.load()
  assert.equal(app.latest().id, second.id)
  assert.equal(app.latest().count, 1)
})

test('old core frontend and new host graph report a version mismatch, not a third-party plugin failure', async t => {
  const app = run(t, { answer: () => ({ ...healthy,
    graph: { entries: [{ id: 'dsh-tavern-plugin', rev: 'new' }, ...graph().entries.slice(1)] }
  }) })
  await app.load()
  assert.equal(app.syncs(), 0)
  assert.match(playerErrorText(app.latest()), /酒馆核心前端与服务端版本不一致（dsh-tavern-plugin）/)
  assert.doesNotMatch(app.latest().message, /@card\/demo/)
})

test('different host release is explained as a global version mismatch', async t => {
  const app = run(t, { releaseChange: true, failures: [{ id: '@card/demo', message: 'old unrelated failure' }] })
  await app.load()
  assert.match(playerErrorText(app.latest()), /主程序版本发生变化/)
  assert.doesNotMatch(app.latest().message, /@card\/demo/)
})

test('RPC rejection, unavailable graph, and missing permission snapshot explain global failures without inventing plugin ids', async t => {
  for (const [answer, expected] of [
    [() => { throw new TypeError('Failed to fetch https://private.example/?token=secret') }, /读取插件清单或权限快照失败：前端资源或网络请求失败/],
    [() => ({ graph: null, settled: false }), /服务端插件清单不可用/],
    [n => n === 1 ? healthy : { graph: graph(), settled: true }, /服务端未返回完整的插件权限快照/],
  ]) {
    const app = run(t, { answer })
    await app.load()
    const msg = playerErrorText(app.latest())
    assert.match(msg, expected)
    assert.doesNotMatch(msg, /@card\/demo|private\.example|token|secret/)
  }
})

test('two snapshots disagree: label the affected plugin as changed, not permanently failed', async t => {
  const app = run(t, { answer: n => n === 1 ? healthy : { ...healthy, graph: graph('2') } })
  await app.load()
  const msg = playerErrorText(app.latest())
  assert.match(msg, /同步期间插件清单发生变动/)
  assert.match(msg, /@card\/demo：版本或加载状态发生变动/)
  assert.doesNotMatch(msg, /dsh-tavern-plugin：/)
})

test('many plugin failures still retain the draft safety hint in summary and copyable details', async t => {
  const app = run(t, { failures: Array.from({ length: 22 }, (_, i) => ({
    id: 'dsh-long-plugin-' + i + '-' + 'long'.repeat(15), message: 'HTTP 404',
  })) })
  await app.load()
  const item = app.latest()
  const shown = playerErrorText(item)
  assert.match(shown, /dsh-long-plugin-0-/)
  assert.match(shown, /更多失败项见详情/)
  assert.match(shown, /请先保存未发送的输入/)
  assert.match(item.message, /另有 2 项/)
  assert.match(item.message, /dsh-long-plugin-19-/)
})

test('Android-sized browser renders named diagnostics in the actual error center and copies only safe text', async t => {
  const { chromium } = await import('playwright')
  const { browserReactScript } = await import('./fixtures/browser-react.mjs')
  const browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.route('http://diagnostic.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main></main>',
  }))
  await page.goto('http://diagnostic.test/')
  await page.addStyleTag({ content: readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8') })
  await page.addScriptTag({ content: await browserReactScript() + '\n' + [
    'const React = modules.react, ReactDOM = modules["react-dom"]',
    'window.DshTavernNative = {}',
    'const tavernPlayEvents = { emit() {} }, tavernMainSessionId = () => "A"',
    'const copyTavernText = async text => { window.copied = text; return true }',
    'const rpc = async () => ({ graph: { entries: [{ id:"dsh-tavern-plugin",rev:"1" },{ id:"@card/demo",rev:"a" }] }, settled:true, scopes:{}, globalOwners:[] })',
    errorHub, pluginSource, packSource.slice(0, packSource.indexOf('function createAssetPackUI')),
    errorSource.slice(errorSource.indexOf('function formatErrorTime'), errorSource.indexOf('// @include modules/confirm-dialog.js')),
    errorSource.slice(errorSource.indexOf('const ERROR_AUTO_DISMISS_MS')),
    'followTavernPagePlugins({ inject: (_,run) => run({ modules:{ entries:{ sync(){}, state:{ getSnapshot: () => ({ failures:[{ id:"@card/demo",message:"TypeError: Failed to fetch https://secret.example/?token=private" },{ id:"dsh-other",message:"waiting for activation" }] }) } },manifest:{ modules:[{ id:"dsh-tavern-plugin",rev:"1" }] } },sessions:{ list:{ subscribe: () => () => {} } },effect:fn=>fn() }) })',
    'tavernCardPluginScopes.subscribe(() => {})',
    'modules["react-dom/client"].createRoot(document.querySelector("main")).render(React.createElement(TavernErrorCenter))',
  ].join('\n') })
  const panel = page.locator('.dsh-tavern-error-center')
  await panel.waitFor({ state: 'visible' })
  const message = await panel.locator('.dsh-tavern-error-message').innerText()
  assert.match(message, /@card\/demo：前端资源或网络请求失败/)
  assert.match(message, /dsh-other：等待激活/)
  assert.match(message, /请先保存未发送的输入/)
  await panel.locator('summary').click()
  const details = await panel.locator('.dsh-tavern-error-raw').innerText()
  await panel.getByRole('button', { name: '复制' }).click()
  await page.waitForFunction(() => Boolean(window.copied))
  for (const value of [message, details, await page.evaluate(() => window.copied)]) {
    assert.match(value, /@card\/demo/)
    assert.match(value, /dsh-other/)
    assert.doesNotMatch(value, /secret\.example|token=|private/)
  }
})
