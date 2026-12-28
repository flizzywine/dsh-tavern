import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'
import { createCardFiles } from '../tavern-plugin/lib/domain/card-files.js'
import { createCardPlugins } from '../tavern-plugin/lib/domain/card-plugins.js'
import { createCardPreparation } from '../tavern-plugin/lib/domain/card-preparation.js'
import { createCastAssets } from '../tavern-plugin/lib/domain/cast-assets.js'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { createUploads } from '../tavern-plugin/lib/domain/uploads.js'
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createCardHandlers } from '../tavern-plugin/lib/rpc/cards.js'

const client = file => readFileSync(new URL(`../tavern-plugin/src/client/${file}.js`, import.meta.url), 'utf8')
function feature(file, from, until) {
  const text = client('features/' + file)
  const start = text.indexOf(from), end = text.indexOf(until, start)
  assert.ok(start >= 0 && end > start, file)
  return text.slice(start, end)
}
const main = client('main') + '\n' + client('modules/library-events') + '\n' + client('modules/card-import')
const dataEvents = ['notifyTavernDataChanged', 'tavernDataChangeAffects'].map(name => sourceFunction(main, name)).join('\n')
const imports = ['importTavernCardSelection', 'misplacedFileHint', 'importTavernCardFile', 'isTavernCardPackArchive',
  'previewTavernCardArchive', 'uploadTavernCardFile', 'commitTavernCardFile', 'tavernCardImportError',
  'tavernCardAssetNotice', 'tavernCardAssetText'].map(name => sourceFunction(main, name)).join('\n')
const options = { timeout: 20000 }
async function setup(t, focus) {
  const browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) })
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  page.setDefaultTimeout(4000)
  await page.setContent('<main></main><aside></aside>')
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, ReactDOM = modules['react-dom'], h = React.createElement, DshUi = null
    const liveTavernView = { getSnapshot: id => ({ view: { mode: 'card', card: { path: 'cards/' + id } } }) }
    const useLiveTavernView = liveTavernView.getSnapshot, tavernMainSessionId = () => 'b'
    const tavernErrorHub = { report() {}, resolve() {} }
    ${dataEvents}
    const events = []
    window.addEventListener('dsh-tavern-data-changed', e => events.push(e.detail))
    const host = { rows: { shared: '1', slot: '1', other: '1' }, paths: { slot: ['cards/b'], other: ['cards/d'] } }
    const gate = Promise.withResolvers(), held = Promise.withResolvers()
    async function rpc(method, args) {
      if (method === 'cardPluginScopes') return { scopes: structuredClone(host.paths) }
      if (method !== 'pagePluginGraph') {
        const result = await window.importRpc(method, args)
        if (method === 'importCardUpload' && result.paths) {
          host.rows.extra = '1'
          host.paths.extra = result.paths
        }
        return result
      }
      const graph = { entries: Object.entries(host.rows).map(([id, rev]) => ({ id, rev })) }
      const reply = { graph, settled: true, scopes: structuredClone(host.paths), globalOwners: ['shared'] }
      if (--host.remaining === 0) { held.resolve(); await gate.promise }
      return reply
    }
    ${feature('card-plugins', 'const tavernCardPluginScopes', 'function useTavernCardPlugins(')}
    ${feature('plugin-extensions', 'function createTavernUiExtensions()', 'const tavernUiExtensions =')}
    const tavernUiExtensions = createTavernUiExtensions()
    ${feature('plugin-extensions', 'function useTavernUiExtensions()', '// Created on first use: React')}
    ${feature('plugin-extensions', 'let tavernPluginBoundaryClass', '// Per-session index of turns')}
    ${feature('reply-observer', 'function TavernComposerSlot(', 'function TavernComposerTools(')}
    const plugin = name => Object.create(tavernUiExtensions.service, { ctx: { value: { fiber: { name } } } })
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const seen = { shared: [], slot: [] }, unmounted = []
    const reply = (text, streaming) => tavernUiExtensions.publishReply({ sessionId: 'b', turn: 1, text, streaming })
    function Draft({ id, rev }) {
      const [text, set] = React.useState('')
      React.useEffect(() => () => { unmounted.push(id) }, [])
      return h('textarea', { id, 'data-rev': rev, value: text, onChange: e => set(e.target.value) })
    }
    const active = new Map()
    const entries = { async sync(graph) {
      for (const [name, entry] of active) if (!graph.entries.some(row => row.id === name && row.rev === entry.rev)) {
        entry.dispose()
        active.delete(name)
      }
      for (const { id, rev } of graph.entries) if (!active.has(id)) {
        const api = plugin(id)
        const remove = id === 'slot' ? api.registerPanel({ id: 'board', title: 'board', stage: true, stageOnly: true,
          render: () => h(Draft, { id, rev }) }) : api.registerComposerSlot({ id: 'draft', render: () => h(Draft, { id, rev }) })
        const stop = seen[id] && api.watchReply('b', s => { if (s.text) seen[id].push([rev, s.text, s.streaming]) })
        active.set(id, { rev, dispose() { stop?.(); remove() } })
      }
    } }
    followTavernPagePlugins({ inject: (_, run) => run({ modules: { entries }, effect: fn => fn(),
      sessions: { list: { subscribe: () => () => {} } } }) })
    const inspect = () => ({ drafts: [...document.querySelectorAll('textarea')].filter(n => n.getClientRects().length)
      .map(n => [n.id, n.dataset.rev, n.value]), focus: document.activeElement.id,
      range: [document.activeElement.selectionStart, document.activeElement.selectionEnd] })
    const rights = () => ['shared', 'slot', 'other', 'extra'].filter(id => tavernPluginAllowed(id, 'b'))
    const wake = () => window.dispatchEvent(new Event('online'))
  ` })
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('dsh-tavern-card-plugins-changed'))
    await tavernCardPluginScopes.load()
    const root = selector => modules['react-dom/client'].createRoot(document.querySelector(selector))
    root('main').render(h(TavernComposerSlot, { sessionId: 'b', useSession: read => read({}) }))
    root('aside').render(h(TavernStagePluginPanel, { sessionId: 'b', plugin: 'slot', id: 'board' }))
    await paint()
    reply('part', true)
  })
  await page.fill('#shared', 'global work')
  await page.fill('#slot', 'card work')
  await page.focus('#' + focus)
  await page.evaluate(() => document.activeElement.setSelectionRange(2, 6))
  assert.deepEqual(await page.evaluate(() => inspect()), intact(focus))
  return page
}

const intact = focus => ({ drafts: [['shared', '1', 'global work'], ['slot', '1', 'card work']], focus, range: [2, 6] })
const once = [['1', 'part', true], ['1', 'final', false]]
for (const change of ['disable D here', 'remove D', 'update D', 'reorder', 'update slot', 'update shared']) {
  const own = change === 'update slot' ? 'slot' : change === 'update shared' ? 'shared' : null
  for (const focus of ['shared', 'slot'].filter(id => id !== own)) {
    test(`${change}: keep unaffected ${focus} draft, selection and replies`, options, async t => {
      const page = await setup(t, focus)
      const result = await page.evaluate(async ({ change, own, focus }) => {
        host.remaining = 2
        const finish = change === 'disable D here' && tavernCardPluginScopes.beginToggle('cards/d')
        if (finish || change === 'remove D') { delete host.rows.other; delete host.paths.other }
        else if (change === 'update D') host.rows.other = '2'
        else if (own) host.rows[own] = '2'
        else host.rows = { other: '1', slot: '1', shared: '1' }
        if (finish) finish()
        else if (focus === 'slot') void findTavernStagePluginPanel('b', 'slot', 'board')
        else wake()
        await held.promise
        const pending = tavernCardPluginScopes.load()
        await paint()
        const during = inspect(), allowed = rights()
        reply('final', false)
        gate.resolve()
        await pending
        await paint()
        const after = inspect()
        wake()
        await tavernCardPluginScopes.load()
        await paint()
        return { during, allowed, after, recovered: inspect(), seen, unmounted }
      }, { change, own, focus })
      const before = intact(focus), after = intact(focus)
      if (own) after.drafts = after.drafts.map(row => row[0] === own ? [own, '2', ''] : row)
      const kept = before.drafts.filter(row => row[0] !== own)
      const seen = { shared: once, slot: once }
      if (own) seen[own] = [once[0]]
      assert.deepEqual(result, { during: { ...before, drafts: kept }, allowed: kept.map(row => row[0]),
        after, recovered: after, seen, unmounted: own ? [own] : [] })
    })
  }
}

// Real file selection, preview, commit and card storage. Only the HTTP transport and unrelated library UI are replaced.
async function connectLibrary(t, page, withPlugin) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'unrelated-card-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const uploads = createUploads({ root: dataRoot })
  const fileResources = createFileResourceStore({ dataRoot })
  const cardPlugins = createCardPlugins({ dataRoot, pluginsDir: join(dataRoot, 'plugins') })
  const files = createCardFiles({ fileResources, cardPlugins, castAssets: createCastAssets({ store: createProfileDataStore({ dataRoot }) }),
    cardPreparation: createCardPreparation({ id: () => 'fixture-card', now: Date.now }), exportRoot: join(dataRoot, 'exports') })
  const handlers = createCardHandlers({ ...files, uploads, fileResources, str: value => String(value || '') })
  const raw = JSON.stringify({ spec: 'chara_card_v3', data: { name: 'Unrelated', tags: ['dsh-agent-test'] } })
  const bytes = withPlugin ? writeZipEntries([
    { path: 'card.json', content: raw },
    { path: 'dsh.json', content: JSON.stringify({ format: 'dshcard', formatVersion: 1, plugins: [{ name: 'extra', path: 'plugins/extra/' }] }) },
    { path: 'plugins/extra/package.json', content: JSON.stringify({ name: 'extra', version: '1.0.0', dsh: { client: { platform: 'web' } } }) },
    { path: 'plugins/extra/index.mjs', content: 'export function apply() {}' },
    { path: 'plugins/extra/client.js', content: 'export function apply() {}' }
  ]) : Buffer.from(raw)
  await page.exposeFunction('receiveFile', async content => (await uploads.receive(Readable.from([Buffer.from(content)]))).id)
  await page.exposeFunction('importRpc', async (method, args) => {
    const result = await handlers[method](args)
    if (method !== 'importCardUpload') return result
    const paths = (await cardPlugins.scope()).get('extra')?.cards
    assert.ok(await fileResources.readCard(result.card.path))
    assert.deepEqual(paths, withPlugin ? [result.card.path] : undefined)
    return { ...result, paths }
  })
  await page.addScriptTag({ content: `
    const busy = false, importing = { current: false }, forkCardZip = null
    const setBusy = () => {}, setError = error => { if (error) throw Error(error) }
    const setTransferStatus = () => {}, setImportStatus = () => {}, refreshCards = async () => {}, loadCard = async () => {}
    const beginTavernCardImportProgress = () => null, playerErrorText = error => error.message
    const fetch = async (_, { body }) => ({ json: async () => ({ ok: true, uploadId: await receiveFile([...new Uint8Array(await body.arrayBuffer())]) }) })
    ${sourceFunction(client('features/card-library'), 'importCardFiles')}
    ${sourceFunction(client('modules/card-password'), 'importTavernPasswordCard')}
    ${imports}
  ` })
  return { name: withPlugin ? 'c.dshcard' : 'c.json', bytes: [...bytes] }
}

test('same-window card notice: a revoked binding cannot return with the old draft', options, async t => {
  const page = await setup(t, 'shared')
  const result = await page.evaluate(async () => {
    host.remaining = 2
    host.paths.slot = ['cards/d']
    notifyTavernDataChanged(['cards'], 'cards')
    await held.promise
    const pending = tavernCardPluginScopes.load()
    await paint()
    const blocked = rights()
    gate.resolve()
    await pending
    await paint()
    reply('final', false)
    const panel = await findTavernStagePluginPanel('b', 'slot', 'board')
    await paint()
    return { blocked, panel, rights: rights(), mounted: inspect().drafts.map(row => row[0]), seen }
  })
  assert.deepEqual(result, { blocked: [], panel: null, rights: ['shared'], mounted: ['shared'],
    seen: { shared: once, slot: [once[0]] } })
})

for (const source of ['event', 'plain', 'plugin']) {
  for (const phase of ['pending', 'confirmed']) test(`same-window ${source} import: ${phase}`, options, async t => {
    const page = await setup(t, 'slot')
    const file = source === 'event' ? null : await connectLibrary(t, page, source === 'plugin')
    const result = await page.evaluate(async ({ file, phase }) => {
      host.remaining = phase === 'pending' ? 1 : 2
      if (file) await importCardFiles([new File([new Uint8Array(file.bytes)], file.name)])
      else window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', { detail: { kinds: ['cards'], source: 'cards' } }))
      await held.promise
      const pending = tavernCardPluginScopes.load()
      await paint()
      if (phase === 'pending') reply('blocked', true)
      const blocked = { rights: rights(), visible: inspect().drafts, panel: !!tavernUiExtensions.stagePanel('b', 'slot', 'board'),
        received: [seen.shared.length, seen.slot.length] }
      gate.resolve()
      await pending
      await paint()
      reply('final', false)
      return { events, blocked, after: inspect(), rights: rights(), seen, installed: active.has('extra') }
    }, { file, phase })
    assert.deepEqual(result.events, [{ kinds: ['cards'], source: 'cards' }])
    assert.equal(result.installed, source === 'plugin')
    assert.deepEqual(result.blocked, { rights: [], visible: [], panel: false, received: [1, 1] })
    assert.deepEqual(result.rights, ['shared', 'slot'])
    if (phase === 'confirmed') {
      assert.deepEqual(result.seen, { shared: once, slot: once })
      assert.deepEqual(result.after, intact('slot'))
    }
  })
}
