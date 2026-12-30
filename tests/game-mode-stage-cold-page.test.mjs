import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { readClientSource } from './helpers/runtime-artifacts.mjs'

const read = file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8')
const stage = file => read('packages/dsh-tavern-stage/src/client/' + file)
const source = await readClientSource()
const part = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))
// The real loader binds galStageHold. The host RPC, card and canvas are stand-ins;
// the page, leases, settings, navigation, portal and their stacking rules are not.
const css = await read('lib/client-assets/theme.css') + '\n' + await stage('themes.css')
const bundle = `(() => {
${await browserReactScript()}
const React = modules.react, ReactDOM = modules['react-dom'], h = React.createElement
const noop = () => {}, subscribe = () => noop, randomId = () => 'action'
const useTavernUiExtensions = () => 0, tavernSessionSignals = { subscribe }, tavernPluginBoundary = () => props => props.children
const tavernDataChangeAffects = () => true, tavernPlayEvents = { emit: noop }
${await read('src/client/stage-client-loader.cjs')}
${part('function createTavernStageLeases()', 'const tavernStageLeases')}
const tavernStageLeases = createTavernStageLeases()
${part('const bubbleStore = (function', '// A chunk can change the words')}
${await read('src/client/stage-session-binding.js').then(text => text.slice(text.indexOf('let stageClientHold =')))}
${part('function TavernGameModeSurface(props)', 'function TavernGamePageView(')}
${await stage('navigation.cjs')}
${await stage('views.cjs')}
const trace = window.trace = { reads: [], errors: [], actions: 0, mounts: 0, removals: 0, installs: 0 }
const failure = location.pathname.slice(1)
const tavernErrorHub = { report: (_, error) => trace.errors.push(error.message) }
const listeners = new Set()
let view = { view: { stage: { dialogue: true, stage: true } } }
const liveTavernView = { getSnapshot: () => view, subscribe: (_, fn) => { listeners.add(fn); return () => listeners.delete(fn) } }
const settings = () => ({ cardPath: 'card', config: { enabled: true, stage: { enabled: view.view.stage.stage } } })
const game = { owner: 'card', page: true, stage: { scene: () => ({ actors: [], lines: [] }) },
  render: props => h('button', { id: 'play', onClick: () => props.advance('go') }, 'Play') }
const tavernUiExtensions = { gameModeView: () => game }
new MutationObserver(records => {
  for (const r of records) {
    for (const node of r.addedNodes) if (node.matches?.('.dsh-tavern-game-page')) trace.mounts++
    for (const node of r.removedNodes) if (node.matches?.('.dsh-tavern-game-page')) trace.removals++
  }
}).observe(document.body, { childList: true })
async function rpc(method, args) {
  if (method === 'gameMode') {
    if (args.op === 'advance') trace.actions++
    return { mode: { key: 'card:game', revision: 1 + trace.actions, cursor: 0, length: 1, data: {} } }
  }
  if (method === 'getDialogueBubbles') return settings()
  if (!['getStageRuntimeStatus', 'prepareStageWorkbench'].includes(method)) throw Error(method)
  trace.reads.push(method === 'prepareStageWorkbench' ? 'workbench' : 'session')
  // No lifecycle signals, retries or other workbenches. Stop answering a runaway chain.
  if (trace.reads.length >= 9) return new Promise(noop)
  await new Promise(requestAnimationFrame)
  if (failure === 'status') throw Error('offline')
  return { status: 'ready' }
}
const root = modules['react-dom/client'].createRoot(document.getElementById('root'))
const navigation = createStageNavigation({ window, document, navigator, playCue: noop, getSessionId: () => 'a', getSettings: settings })
const views = createStageViews({ React, ReactDOM, window, document, navigation, useBubbles,
  watchSettings: bubbleStore.subscribe, settingsFailed: bubbleStore.failed, stageExited: reportStageExit,
  leases: tavernStageLeases, Icon: () => null, useGalEntryLoader: () => 'ready',
  GalStage: props => h('button', { id: 'leave', onClick: props.onExit }, 'Leave') })
function show(installed) {
  root.render(h(React.Fragment, null, h(TavernGamePage, { sessionId: 'a' }), installed && h(views.Host, { sessionId: 'a' }),
    installed && h(views.Toggle, { sessionId: 'a' })))
}
installStageFrontend({ sessions: { list: { getSnapshot: () => ({ current: 'a' }), subscribe } },
  provide: noop, effect: fn => fn(), inject: noop, plugin() { trace.installs++; navigation.galStageLifetime(); show(true); return { dispose: noop } }
}, { subscribe(id, kind, changed, error, connected) {
  if (kind === 'plugin-lifecycle') window.reconnect = connected
  return noop
} }, {})
show(false)
window.borrowed = () => !!tavernStageLeases.get('a')
window.disableStage = () => {
  view = { view: { stage: { dialogue: true, stage: false } } }
  for (const fn of listeners) fn()
  bubbleStore.set('a', settings())
}
})()`

async function open(t, scenario) {
  const browser = await chromium.launch({ channel: process.env.TAVERN_BROWSER_CHANNEL, headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/' + scenario) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' })
    if (path === '/api/dsh-tavern/client-assets/stage-client.mjs' && scenario === 'ready') {
      return route.fulfill({ contentType: 'text/javascript', body: 'export default {apply(){}}' })
    }
    return route.abort()
  })
  await page.goto('http://127.0.0.1/' + scenario)
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: bundle })
  assert.deepEqual(errors, [])
  return page
}

for (const failure of ['status', 'import']) test(`cold stage ${failure} failure leaves the game playable without a retry loop`, async t => {
  const page = await open(t, failure)
  await page.waitForFunction(() => window.trace.errors.length > 0)
  // Give each outstanding request a frame to answer. An actual cold failure
  // should leave one continuous page, even while background work is pending.
  const state = await page.evaluate(async () => {
    for (let i = 0; i < 24; i++) await new Promise(requestAnimationFrame)
    return { ...window.trace, page: !!document.querySelector('#play') }
  })
  if (state.page) await page.locator('#play').click({ timeout: 2000 })
  const actions = await page.evaluate(() => window.trace.actions)
  assert.deepEqual({ actions, mounts: state.mounts, removals: state.removals, runaway: state.reads.length >= 9 },
    { actions: 1, mounts: 1, removals: 0, runaway: false }, JSON.stringify(state))
})

test('WebKit: interrupted first stage import recovers in the same game on reconnect', { timeout: 20000 }, async t => {
  const browser = await webkit.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  const first = Promise.withResolvers()
  const moduleBody = await read('packages/dsh-tavern-stage/lib/client.js')
  let requests = 0
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/ready') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' })
    if (path !== '/api/dsh-tavern/client-assets/stage-client.mjs') return route.abort()
    if (++requests === 1) return first.resolve(route)
    return route.fulfill({ contentType: 'text/javascript', body: moduleBody })
  })
  await page.goto('http://127.0.0.1/ready')
  await page.addScriptTag({ content: bundle })
  const pending = await first.promise
  const visible = value => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, value)
  await visible('hidden')
  await pending.abort('connectionclosed')
  await page.waitForFunction(() => trace.errors.length === 1 && document.querySelector('#play'))
  assert.equal(requests, 1, 'no automatic download loop while hidden')
  await visible('visible')
  await page.evaluate(() => window.reconnect())
  await page.waitForFunction(() => window.borrowed() || trace.errors.length > 1)
  const result = await page.evaluate(() => ({ borrowed: window.borrowed(), installs: trace.installs, actions: trace.actions }))
  assert.deepEqual(result, { borrowed: true, installs: 1, actions: 0 }, JSON.stringify({ requests, result }))
})

for (const entered of [false, true]) test(`turning off only stage mode leaves the game clickable (${entered ? 'on stage' : 'in chat'})`, async t => {
  const page = await open(t, 'ready')
  await page.waitForFunction(() => window.borrowed())
  if (entered) {
    await page.locator('.fork-gal-toggle').click()
    await page.locator('#leave').waitFor()
  }
  await page.evaluate(() => window.disableStage())
  await page.waitForFunction(() => !window.borrowed() && document.querySelector('#play'))
  // A DOM click would tunnel through a portal. Use the physical hit target.
  const click = async () => {
    const point = await page.locator('#play').evaluate(button => {
      const box = button.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2
      const target = document.elementFromPoint(x, y)
      return { x, y, hit: target.id || target.className }
    })
    await page.mouse.click(point.x, point.y)
    return { ...point, actions: await page.evaluate(() => window.trace.actions) }
  }
  const first = await click()
  if (!first.actions && await page.locator('#leave').isVisible()) {
    await page.locator('#leave').click()
    await page.locator('.fork-gal-mount').waitFor({ state: 'detached' })
    first.afterLeaving = await click()
  }
  assert.equal(first.actions, 1, JSON.stringify(first))
})
