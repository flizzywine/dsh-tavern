// 卡片页面 in the real stage: the production core client and the built stage client, mounted on the isolated export page
// (clip-render.cjs mountClipReplay, the stage's one headless host) over a fixture card whose pages are title (showOn, full),
// map (M, menu) and status (S, menu). Only the RPC transport and the DSH conversation input are fixtures; the page's
// triggerSlash goes through the core's message-frame lifecycle and its real slash executor into that input.
// DSH_CARD_PAGES_SHOTS=<dir> saves the screenshots a reviewer looks at (title 1920 / 390, map, CONFIG).
// A 64 px face the fixture's lease route serves for every figure avatar.
// Every animation frame from the stage's first one to 600 ms after: what the player sees of the entry (sample: true).
// Every animation frame from the page's mount until its document has been on screen for 10 frames: the sheet's chrome.
import assert from 'node:assert/strict'
import {readFile, mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {sharedBrowser, addScriptFile} from './parallel-test.mjs'
import {browserReactScript} from '../fixtures/browser-react.mjs'
import {roundBody} from '../../tavern-plugin/lib/domain/round-body.js'
import {readTavernClientAsset} from '../../tavern-plugin/lib/domain/tavern-client-assets.js'
import {resolveTavernRuntimeAsset} from '../../tavern-plugin/lib/domain/tavern-runtime-assets.js'
import {stageClientModuleAsScript} from '../../tavern-plugin/packages/dsh-tavern-stage/lib/client-assets.js'
import surfaces from '../../tavern-plugin/src/client/surfaces.cjs'
import {CLIP_ORIGIN} from '../../tavern-plugin/packages/dsh-tavern-stage/lib/clip/clip-export-browser.js'

export const shots = process.env.DSH_CARD_PAGES_SHOTS || ''
export const SESSION = 'card-pages-session'
export const sheet = (body, color) => `<style>html,body{margin:0;height:100%}main{box-sizing:border-box;display:grid;place-items:center;min-height:100vh;text-align:center;font:20px/1.6 sans-serif;color:#f4efe6;background:${color}}h1{font-size:44px;margin:0 0 12px}button{font:inherit;padding:8px 28px}</style><main>${body}</main>`
export const TITLE = {id: 'title', label: '标题', size: 'full', showOn: {event: 'stage-enter'},
  html: sheet('<div><h1 id="title-name">夜色旅馆</h1><p>一卡一页的标题画面</p><button id="start" type="button">开始</button></div>', 'linear-gradient(160deg,#2a1f3d,#0d0a14)')
    + '<script>document.getElementById("start").onclick=function(){window.__slash=triggerSlash("/send 你好|/trigger").then(function(v){return "ok"},function(e){return "error:"+e.message});}</script>'}
export const MAP = {id: 'map', label: '地图', shortcut: 'm', menu: true,
  html: sheet('<div><h1>地图</h1><p id="map-body">旅馆一层 · 大堂 · 后院</p></div>', '#16302b')}
export const STATUS = {id: 'status', label: '状态', shortcut: 's', menu: true,
  html: sheet('<div><h1>状态</h1><p id="hp">体力 —</p></div>', '#2b2030') + '<script>function show(d){document.getElementById("hp").textContent="体力 "+d.ledger.hp}show(DshCardPage.data());DshCardPage.onData(show)</script>'}
export const declared = page => { const {html, ...rest} = page; return rest }

export const FACE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAoElEQVR4nO2SQQkAQRDDKu2kVGqkrYh7hIFCBSSh4evpRSdgAtUrsgv17qITMIHqFdmFenfRCZhA9YrsQr276ARMoHpFdqHeXXQCJlC9IrtQ7y46AROoXpFdqHcXnYAJVK/ILtS7i07ABKpXZBfq3UUnYALVK7IL9e6iEzCB6hXZhXp30QmYQPWK7EK9u+gETKB6RXah3l10AiZQveKfCz1LqwFLZoqQNgAAAABJRU5ErkJggg==', 'base64')

export function startFrameSampler() {
  window.entryFrames = []
  let first = null
  const opacity = node => node ? Number(getComputedStyle(node).opacity) : null
  const tick = () => {
    const now = performance.now(), stage = document.querySelector('.fork-gal-stage')
    if (stage) {
      first ??= now
      const status = stage.querySelector(':scope > .fork-gal-status')
      const scene = [...stage.querySelectorAll(':scope > :not(.fork-gal-status, .fork-gal-entry-overlay, .fork-gal-entrance)')]
      window.entryFrames.push({t: Math.round(now - first), entry: stage.dataset.entry || null,
        scene: Math.max(0, ...scene.map(opacity)), page: status?.dataset.page || null,
        opacity: status ? Math.min(opacity(status), opacity(status.querySelector('.fork-gal-status-sheet'))) : null,
        note: !!stage.querySelector('.fork-gal-status-note')})
    }
    if (first === null || now - first < 600) requestAnimationFrame(tick)
    else window.entryFramesDone = true
  }
  requestAnimationFrame(tick)
}
export const entryFrames = async page => { await page.waitForFunction(() => window.entryFramesDone === true); return page.evaluate(() => window.entryFrames) }

export function startShellSampler() {
  window.shellFrames = []
  let after = 0
  const tick = () => {
    const status = document.querySelector('.fork-gal-stage > .fork-gal-status')
    if (status) {
      const frame = status.querySelector('iframe.fork-gal-status-frame:not([aria-hidden])')
      const close = status.querySelector('.fork-gal-status-close')
      const seen = node => !!node && getComputedStyle(node).visibility === 'visible' && node.getBoundingClientRect().width > 0
      const shown = !!frame?.contentDocument?.getElementById('title-name')
      window.shellFrames.push({size: status.dataset.size, title: status.querySelector('.fork-gal-status-title')?.textContent ?? null,
        close: seen(close), note: !!status.querySelector('.fork-gal-status-note'), shown})
      if (shown) after++
    }
    if (after < 10) requestAnimationFrame(tick)
    else window.shellFramesDone = true
  }
  requestAnimationFrame(tick)
}

export async function openStage(t, {pages = [TITLE, MAP, STATUS], fresh = false, skipTitlePage = false, viewport = {width: 1280, height: 720}, line = '夜色里，旅馆的灯还亮着。', sample = false, sampleShell = false, readDelay = 0, characters = [], figures = []} = {}) {
  const browser = await sharedBrowser(['--mute-audio', '--autoplay-policy=no-user-gesture-required'])
  const page = await browser.newPage({viewport, deviceScaleFactor: 1, locale: 'zh-CN'})
  t.after(() => page.close())
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.stack || error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== CLIP_ORIGIN) return route.abort('failed')
    if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><body></body>'})
    if (url.pathname === '/api/dsh-tavern/recordAudioTrace') return route.fulfill({status: 204, body: ''})
    if (url.pathname.startsWith('/lease/')) return route.fulfill({contentType: 'image/png', body: FACE_PNG})
    const client = await readTavernClientAsset(url.pathname)
    if (client) return route.fulfill({contentType: client.mediaType, body: Buffer.from(client.body)})
    const asset = await resolveTavernRuntimeAsset(url.pathname)
    if (asset) return route.fulfill({contentType: asset.mediaType, body: await readFile(asset.file)})
    return route.fulfill({status: 404, body: ''})
  })
  const body = roundBody([{kind: 'markdown', text: line}], {chatId: 'card-pages', turn: 1})
  const config = {characters, voice: {enabled: false}, stage: {director: false, face: 'off', music: false, theme: 'classic'}}
  const snapshot = {sessionId: SESSION, chatId: 'card-pages', cardPath: 'cards/card-pages.json', from: {turn: 1, para: 1}, config,
    turns: [{turn: 1, body}], paragraphs: [{turn: 1, para: 1, durationMs: 1000, text: line}]}
  const byId = new Map(pages.map(row => [row.id, row]))
  await page.exposeFunction('cardPagesTransport', async (method, args) => {
    switch (method) {
    case 'getRoundBody': return body
    case 'getStageDirection': return {phase: 'off', revision: 0, generation: 0, token: null}
    case 'getStageModHistory': return {turns: []}
    case 'getStageMusicTracks': return {tracks: []}
    case 'listFonts': return {fonts: []}
    case 'getDialogueBubbles': return {config}
    case 'leaseMedia': return {ticket: 'face:' + args.hash, revision: 'pack-1', url: '/lease/' + args.hash, expiresAt: Date.now() + 60000}
    case 'getStagePerformanceKinds': return {kinds: []}
    case 'getStageBackgrounds': return {backgrounds: []}
    case 'pluginMediaTurns': return {turns: []}
    case 'phoneCallThreads': return {threads: []}
    case 'listMods': return {mods: []}
    case 'getCgGallery': return {items: [], cursor: null}
    case 'getSession': return {view: {sessionId: SESSION, mode: 'story', cardPath: snapshot.cardPath, tavernRuntimePolicy: {trustedCardMode: true}, tavernHelper: {version: 1, lifecycleRevision: 1, stateRevision: 1, messages: [], scriptVariables: {}, chatVariables: {}}}}
    case 'readCardPages': return {pages: pages.map(declared), fresh}
    case 'readCardPage': {
      if (args.withHtml && readDelay) await new Promise(resolve => setTimeout(resolve, readDelay))
      const row = byId.get(args.page)
      return row ? {page: {...row, ...(args.withHtml ? {} : {html: undefined}), figures, preload: [], data: {ledger: {hp: 7}}, card: {name: '夜色旅馆'}}} : {page: null}
    }
    // the stage's other reads (timers, mods, media): an empty answer
    default: return {}
    }
  })
  await page.goto(CLIP_ORIGIN)
  // The isolated host does not mount tavern-presentation, which installs the production palettes.
  await page.addStyleTag({content: surfaces.css()})
  await page.addInitScript('window.__name=fn=>fn;')
  await page.evaluate(() => { window.__name = fn => fn; window.clipOriginalVoices = new Map() })
  await addScriptFile(page, {content: await browserReactScript() + `Object.assign(modules['react-dom'],modules['react-dom/client']);window.__ModuleLoader__={load(d){window.clipClient=d.factory(name=>modules[name]||{});}};`})
  await addScriptFile(page, {content: await readFile(new URL('../../tavern-plugin/lib/client.js', import.meta.url), 'utf8')})
  if (sample) await page.evaluate(startFrameSampler)
  if (sampleShell) await page.evaluate(startShellSampler)
  const themeFamilies = (await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-stage/lib/client/stage-theme-families.mjs', import.meta.url), 'utf8')).replace(/^[\s\S]*?export const STAGE_THEME_PARTS = /, '').replace(/;\s*$/, '')
  await page.addScriptTag({content: 'window.__dshStageThemeFamilies=' + themeFamilies + ';\n' + stageClientModuleAsScript(await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-stage/lib/client.js', import.meta.url), 'utf8')) + '\nwindow.clipStage=stageClientPlugin;'})
  await page.evaluate(async ({snapshot, skipTitlePage}) => {
    // The DSH host the core's slash executor writes to: the conversation input of the session.
    window.sent = []
    const actx = {sessionId: 'card-pages-session'}
    const input = {state: {getSnapshot: () => ({draft: window.draft || ''})}, setDraft(text) { window.draft = text }}
    const summary = {running: false}, listeners = new Set()
    const list = {getSnapshot: () => ({byId: {[actx.sessionId]: summary}}), subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }}
    const session = {async prompt(content, mode, _options, requestId) {
      window.sent.push({submit: mode, text: content[0].text, requestId})
      summary.running = true; listeners.forEach(fn => fn())
      setTimeout(() => {summary.running = false; listeners.forEach(fn => fn())}, 0)
      return {ok: true}
    }}
    window.clipClient.apply({inject() { return {dispose() {}} }, provide() {}, plugin() {}, effect() {},
      get: name => name === 'conversation' ? {input: {for: scope => scope === actx ? input : null}} : undefined,
      sessions: {scope: id => id === 'card-pages-session' ? actx : null, binding: id => id === actx.sessionId ? {session} : null, subagentAddress() {}, list},
      betterSidebar: {registerTab() {}}, tavernSessionSignals: {subscribe() { return () => {} }},
      slots: {inject() {}, register() {}}})
    const core = window.clipClient.clipReplayCore()
    if (skipTitlePage) core.stageReading.set({skipTitlePage: true})
    window.cardPagesCore = core
    window.clipReplay = await window.clipStage.mountClipReplay(core, snapshot, (method, args) => {
      if (method === 'appendPlayerInput') {
        window.sent.push({save: args.text, requestId: args.requestId})
        return {ok: true, saved: true}
      }
      return window.cardPagesTransport(method, args)
    })
    // the export page hides the stage's chrome; a player's stage shows it.
    for (const style of document.head.querySelectorAll('style')) if (style.textContent.startsWith('html,body{margin:0;overflow:hidden}')) style.remove()
  }, {snapshot, skipTitlePage})
  await page.locator('.fork-gal-stage').waitFor()
  return {page}
}

export const openPage = page => page.evaluate(() => document.querySelector('.fork-gal-status')?.dataset.page || null)
export const frameOf = (page, id) => page.frameLocator(`.fork-gal-status[data-page="${id}"] iframe.fork-gal-status-frame:not([aria-hidden])`)
export async function shot(page, name) {
  if (!shots) return
  await mkdir(shots, {recursive: true})
  await page.screenshot({path: join(shots, name)})
}

export const waitPage = (page, id) => page.waitForFunction(id => (document.querySelector('.fork-gal-status')?.dataset.page || null) === id, id)
export const menu = page => page.locator('.fork-gal-menu-panel[role="menu"]')
export async function openMenu(page) {
  await page.keyboard.press('Escape')
  await menu(page).waitFor()
}

// The title page is the entry: the cases after (a) start from the stage with it closed.
export async function openStageInGame(t) {
  const {page} = await openStage(t, {viewport: {width: 1920, height: 1080}})
  await waitPage(page, 'title')
  await frameOf(page, 'title').locator('body').evaluate(() => { setTimeout(() => DshCardPage.continueGame()) })
  await waitPage(page, null)
  return page
}

export const enabled = (page, id) => frameOf(page, id).locator('nav button:not([disabled])').evaluateAll(nodes => nodes.map(node => node.id))
export const typedGlyphs = page => page.evaluate(() => [...document.querySelectorAll('.fork-gal-stage .fork-gal-type-shown, .fork-gal-stage .fork-gal-glyph')].map(node => node.textContent).join('').length)
export async function waitEnabled(page, id, expected) {
  for (let i = 0; i < 40 && (await enabled(page, id)).join() !== expected.join(); i++) await page.waitForTimeout(100)
  assert.deepEqual(await enabled(page, id), expected)
}

export const TITLE_MENU = ['new', 'continue', 'gallery', 'backlog', 'settings', 'exit']

// A title menu built on the DshCardPage actions: every button is disabled while its action runs and enabled again once
// the action's Promise settles (继续 and 履历 only while the chat is saved).
export const MENU_SCRIPT = '<script>var page=DshCardPage,buttons=[].slice.call(document.querySelectorAll("nav button"));function enable(){buttons.forEach(function(b){b.disabled=(b.id==="continue"||b.id==="backlog")&&!page.data().saved;});}enable();'
  + 'function go(action){buttons.forEach(function(b){b.disabled=true;});action().then(function(v){window.lastResult=JSON.stringify(v);},function(e){window.lastResult="error:"+e.message;}).finally(enable);}'
  + '[["new","newGame"],["continue","continueGame"],["gallery","openGallery"],["backlog","openBacklog"],["settings","openSettings"],["exit","exit"]].forEach(function(row){document.getElementById(row[0]).onclick=function(){go(page[row[1]]);};});</script>'
export const MENU_BUTTONS = '<nav><button data-dsh-sound id="new" type="button">新游戏</button><button data-dsh-sound id="continue" type="button">继续</button><button data-dsh-sound id="gallery" type="button">回想</button><button data-dsh-sound id="backlog" type="button">履历</button><button data-dsh-sound id="settings" type="button">设置</button><button data-dsh-sound id="exit" type="button">退出</button></nav>'
export const ACTION_TITLE = {id: 'title', label: '标题', size: 'full', showOn: {event: 'stage-enter'},
  html: sheet('<div><h1 id="title-name">夜色旅馆</h1>' + MENU_BUTTONS + '</div>', 'linear-gradient(160deg,#2a1f3d,#0d0a14)').replace('</style>', 'nav{display:flex;gap:16px;justify-content:center;flex-wrap:wrap}</style>') + MENU_SCRIPT}
export const ACTION_OPENING = {...ACTION_TITLE, id: 'opening', label: '开场', initial: true}
