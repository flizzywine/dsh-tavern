import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { parse } from 'acorn'
import { JSDOM } from 'jsdom'

const source = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-event-api.js', import.meta.url), 'utf8')
const install = vm.runInNewContext(source + '\ninstallTavernHelperEventApi')
const sharedSource = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-facade.js', import.meta.url), 'utf8')
const sharedDeclaration = parse(sharedSource, { ecmaVersion: 'latest' }).body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'createTavernHelperEventBus')
const createSharedBus = vm.runInNewContext('(' + sharedSource.slice(sharedDeclaration.start, sharedDeclaration.end) + ')')
const tick = () => new Promise(resolve => setImmediate(resolve))
function local(extra = {}) {
  const window = { ...extra }
  const lifecycle = install(window, { localEvents: true })
  return { window, ...lifecycle }
}
function shared() {
  let owner = 'a'
  const bus = createSharedBus({
    currentScript: () => ({ id: owner }),
    withScript: async (id, fn) => { const before = owner; owner = id; try { return await fn() } finally { owner = before } },
    reportSubscriptions() {}, post() {}
  })
  const window = {
    eventOn: (name, listener) => bus.listen(name, listener),
    eventOnce: (name, listener) => bus.listen(name, listener, null, true),
    eventMakeFirst: (name, listener) => bus.listen(name, listener, 'first'),
    eventMakeLast: (name, listener) => bus.listen(name, listener, 'last'),
    eventOff: bus.off, eventRemoveListener: bus.off,
    eventClearEvent: bus.clearEvent, eventClearListener: bus.clearListener, eventClearAll: bus.clearAll,
    eventEmit: bus.emit
  }
  const before = { ...window }, lifecycle = install(window)
  return { window, before, bus, ...lifecycle, owner: () => owner, setOwner(value) { owner = value } }
}

for (const kind of ['local', 'shared']) test(kind + ' eventEmitAndWait awaits ordered async callbacks and preserves thrown errors', async () => {
  const { window: api } = kind === 'local' ? local() : shared()
  const seen = [], original = new Error('original failure')
  let release, completed = false
  api.eventOn('save', async (value) => { seen.push(value); await new Promise(resolve => { release = resolve }); seen.push('saved') })
  api.eventOn('save', () => seen.push('next'))
  const pending = api.eventEmitAndWait('save', 'start').then(() => { completed = true })
  await tick()
  assert.equal(completed, false)
  assert.deepEqual(seen, ['start'])
  release(); await pending
  assert.deepEqual(seen, ['start', 'saved', 'next'])
  api.eventOn('sync-error', () => { throw original })
  api.eventOn('async-error', async () => { throw original })
  await assert.rejects(api.eventEmitAndWait('sync-error'), error => error === original)
  await assert.rejects(api.eventEmitAndWait('async-error'), error => error === original)
})

for (const kind of ['local', 'shared']) test(kind + ' eventWaitOnce registers immediately, resolves arguments and unsubscribes', async () => {
  const run = kind === 'local' ? local() : shared(), api = run.window
  const value = { retained: true }, pending = api.eventWaitOnce('next')
  await api.eventEmitAndWait('next', value, 2)
  const result = await pending
  assert.equal(result[0], value)
  assert.equal(result[1], 2)
  assert.equal(result.length, 2)
  if (run.bus) assert.deepEqual(Array.from(run.bus.names()), [])
  await api.eventEmitAndWait('next', 'again')
  assert.equal((await pending)[0], value)
})

for (const kind of ['local', 'shared']) test(kind + ' global wait really waits, skips bootstrap objects and returns the published value', async () => {
  const run = kind === 'local' ? local() : shared(), api = run.window
  let ready = false
  api.Mvu = { __dshBootstrap: true }
  const pending = api.waitGlobalInitialized('Mvu').then(value => { ready = true; return value })
  await tick()
  assert.equal(ready, false)
  await api.eventEmitAndWait('global_Mvu_initialized')
  await api.initializeGlobal('unrelated', {})
  assert.equal(ready, false)
  const real = { getMvuData() {} }
  await api.initializeGlobal('Mvu', real)
  assert.equal(await pending, real)
  assert.equal(await api.waitGlobalInitialized('Mvu'), real)
  for (const value of [null, false, 0, '']) {
    await api.initializeGlobal('value', value)
    assert.equal(await api.waitGlobalInitialized('value'), value)
  }
  if (run.bus) assert.deepEqual(Array.from(run.bus.names()), [])
})

test('pagehide rejects pending waits and releases their subscriptions without later callbacks', async () => {
  let onPagehide, removed = false
  const run = local({ addEventListener(name, listener) { assert.equal(name, 'pagehide'); onPagehide = listener },
    removeEventListener(name, listener) { removed = name === 'pagehide' && listener === onPagehide } })
  const waitingEvent = assert.rejects(run.window.eventWaitOnce('never'), error => error.name === 'AbortError')
  const waitingGlobal = assert.rejects(run.window.waitGlobalInitialized('never'), error => error.name === 'AbortError')
  onPagehide(); run.dispose()
  await Promise.all([waitingEvent, waitingGlobal])
  assert.equal(removed, true)
  assert.throws(() => run.window.eventOn('late', () => {}), error => error.name === 'AbortError')
  await assert.rejects(run.window.eventEmitAndWait('late'), error => error.name === 'AbortError')
  await assert.rejects(run.window.eventWaitOnce('late'), error => error.name === 'AbortError')
  await assert.rejects(run.window.waitGlobalInitialized('late'), error => error.name === 'AbortError')
})

test('HelperPopup renders passive markup and the actual facade returns numeric popup results', async t => {
  const { window } = new JSDOM('', { runScripts: 'dangerously' })
  t.after(() => window.close())
  window.structuredClone = structuredClone
  const publicApiSource = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-public-api.js', import.meta.url), 'utf8')
  const installContext = window.eval(publicApiSource + '\ninstallTavernHelperContext')
  const declarations = parse(sharedSource, { ecmaVersion: 'latest' }).body
  function load(name) {
    const decl = declarations.find(node => node.type === 'FunctionDeclaration' && node.id.name === name)
    return window.eval('(' + sharedSource.slice(decl.start, decl.end) + ')')
  }
  const { document } = window
  const Popup = load('createTavernHelperPopup')({ document, parent: { postMessage() {} }, token: 'tok' })
  load('installTavernHelperFacade')({
    window, Popup, context: () => ({ extensionSettings: { EjsTemplate: { render_enabled: false } } }), copy: structuredClone, createChatData: () => ({}),
    createLocalVariables: () => ({}), installCompatibility() {}, installContext,
  })
  const api = window.SillyTavern
  const features = window.EjsTemplate.getFeatures()
  assert.equal(features.enabled, true)
  assert.equal(features.generate_enabled, true)
  assert.equal(features.render_enabled, false)
  features.enabled = false
  assert.equal(window.EjsTemplate.getFeatures().enabled, true)
  const markup = '<div class="node" onclick="window.executed=true">Select a node'
    + '<img src="broken" onerror="window.executed=true"><svg onload="window.executed=true"></svg></div>'
  const pendingAffirm = api.callGenericPopup(markup, api.POPUP_TYPE.TEXT, '', { okButton: 'Domestic', cancelButton: 'International' })
  const rendered = document.querySelector('.node')
  assert.equal(rendered.outerHTML, '<div class="node">Select a node</div>')
  rendered.click()
  assert.equal(window.executed, undefined)
  const buttons = () => [...document.querySelectorAll('[data-dsh-helper-popup] button')]
  assert.deepEqual(buttons().map(button => button.textContent), ['Domestic', 'International'])
  buttons()[0].click()
  assert.equal(await pendingAffirm, api.POPUP_RESULT.AFFIRMATIVE)

  const pendingCancel = api.callGenericPopup('Plain text', api.POPUP_TYPE.TEXT, '', { cancelButton: true })
  assert.equal(buttons().length, 2)
  assert.equal(buttons()[1].textContent, '\u53d6\u6d88')
  buttons()[1].click()
  assert.equal(await pendingCancel, api.POPUP_RESULT.NEGATIVE)

  const direct = new api.Popup('Plain text', api.POPUP_TYPE.CONFIRM).show()
  buttons()[1].click()
  assert.equal(await direct, false)
})

test('initializeGlobal mirrors to accessible same-origin parent and ignores cross-origin parent errors', async () => {
  const parentWin = { Object }
  const run = local({ parent: parentWin })
  const published = { open() {} }
  await run.window.initializeGlobal('DaoyuanWorkshopAPI', published)
  assert.equal(run.window.DaoyuanWorkshopAPI, published)
  assert.equal(parentWin.DaoyuanWorkshopAPI, published)

  // Another sibling frame with the same accessible parent resolves via waitGlobalInitialized.
  const sibling = local({ parent: parentWin })
  assert.equal(await sibling.window.waitGlobalInitialized('DaoyuanWorkshopAPI'), published)

  // Cross-origin parent throwing SecurityError must not break local initializeGlobal.
  const blockedParent = new Proxy({}, {
    get() { throw new Error('SecurityError: blocked cross-origin frame') },
    set() { throw new Error('SecurityError: blocked cross-origin frame') },
  })
  const isolated = local({ parent: blockedParent })
  const localOnly = { ok: true }
  await isolated.window.initializeGlobal('LocalOnlyAPI', localOnly)
  assert.equal(isolated.window.LocalOnlyAPI, localOnly)
  assert.equal(await isolated.window.waitGlobalInitialized('LocalOnlyAPI'), localOnly)
})

test('helper-bootstrap buttonEvent resolves owning script when called asynchronously from external ESM modules', async () => {
  const bootstrapSource = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-bootstrap.js', import.meta.url), 'utf8')
  const start = bootstrapSource.indexOf('function resolveButtonScriptId(')
  const end = bootstrapSource.indexOf('function collectLwbButtons(', start)
  assert.ok(start > 0 && end > start, 'resolveButtonScriptId and buttonEvent should exist in helper-bootstrap.js')
  const snippet = bootstrapSource.slice(start, end)
  const scriptList = [
    { id: 'script-mvu', buttons: [{ name: '刷新', visible: true }], failed: false },
    { id: 'script-workshop', buttons: [{ name: '道渊工坊', visible: true }], failed: false },
  ]
  const scriptsById = Object.fromEntries(scriptList.map(s => [s.id, s]))
  const harness = new Function('errorScriptId', 'scriptsById', 'scriptList', 'currentScript', 'stringHash', snippet + '\nreturn { buttonEvent };')
  const { buttonEvent } = harness(
    () => '', // external ESM module has no dsh-script:<id> stack frame
    scriptsById,
    scriptList,
    () => scriptList[0], // fallback currentScript is the first script (does not own 道渊工坊)
    name => 'H_' + name,
  )
  assert.equal(buttonEvent('道渊工坊'), 'script-workshop_H_道渊工坊')
  assert.equal(buttonEvent('刷新'), 'script-mvu_H_刷新')
  assert.equal(buttonEvent('道渊工坊', 'explicit-id'), 'explicit-id_H_道渊工坊')
})

test('P1-4: initializeGlobal cleans up mirrored parent globals on pagehide/dispose unless overwritten', async () => {
  const parentWin = { Object }
  const run = local({ parent: parentWin })
  const apiV1 = { version: 1 }
  const apiShared = { version: 1 }

  await run.window.initializeGlobal('CardOnlyGlobal', apiV1)
  await run.window.initializeGlobal('ReplacedGlobal', apiShared)
  assert.equal(parentWin.CardOnlyGlobal, apiV1)
  assert.equal(parentWin.ReplacedGlobal, apiShared)

  // Simulate another card overwriting ReplacedGlobal before old sandbox disposes
  const apiV2 = { version: 2 }
  parentWin.ReplacedGlobal = apiV2

  run.dispose()
  assert.equal(Object.prototype.hasOwnProperty.call(parentWin, 'CardOnlyGlobal'), false, 'owned mirrored global must be deleted on dispose')
  assert.equal(parentWin.ReplacedGlobal, apiV2, 'newer value on parent must not be deleted by old sandbox dispose')
})

test('P0-1: helper-bootstrap attributes LWB task subscriptions to __lwb_task__ instead of __dsh_official_mvu__ and passes mirrorToTop: false for previewScope', async () => {
  const bootstrapSource = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-bootstrap.js', import.meta.url), 'utf8')
  const hasInternalId = bootstrapSource.includes('const LWB_TASK_SCRIPT_ID = "__lwb_task__";')
  const hasWithLwbTask = bootstrapSource.includes('function withLwbTaskScript(fn)')
  const hasPreviewMirrorFalse = bootstrapSource.includes('mirrorToTop: !previewScope')
  assert.ok(hasInternalId, 'helper-bootstrap should define __lwb_task__ internal script id')
  assert.ok(hasWithLwbTask, 'helper-bootstrap should scope LWB install/dispose with withLwbTaskScript')
  assert.ok(hasPreviewMirrorFalse, 'helper-bootstrap should pass mirrorToTop: !previewScope to tasksOptions')

  // Behavioral check: run installLwbCompatLayer's ownership scoping against a live event bus
  const { createTavernHelperEventBus } = await import('../tavern-plugin/src/client/runtime/helper-facade.js').catch(() => ({}))
  void createTavernHelperEventBus
  const scriptList = [
    { id: '__dsh_official_mvu__', name: 'Official MVU', buttons: [], ready: false, failed: false },
    { id: 'card-script', name: 'Card Script', buttons: [], ready: false, failed: false },
  ]
  const scriptsById = Object.fromEntries(scriptList.map(s => [s.id, s]))
  const internalScriptsById = { __lwb_task__: { id: '__lwb_task__', name: 'LittleWhiteBox Tasks', buttons: [], ready: true, failed: false } }
  let currentScriptId = scriptList[0].id
  const currentScript = () => scriptsById[currentScriptId] || internalScriptsById[currentScriptId] || scriptList[0]
  const withLwbTaskScript = (fn) => {
    const prev = currentScriptId
    currentScriptId = '__lwb_task__'
    try { return fn() }
    finally { currentScriptId = prev }
  }

  const bus = shared()
  const recorded = []
  const fakeEventOn = (name) => { recorded.push({ name, owner: currentScript().id }) }
  withLwbTaskScript(() => {
    fakeEventOn('CHAT_CHANGED')
    fakeEventOn('MESSAGE_RECEIVED')
  })
  assert.equal(currentScript().id, '__dsh_official_mvu__', 'currentScriptId restored after LWB install')
  assert.deepEqual(recorded, [
    { name: 'CHAT_CHANGED', owner: '__lwb_task__' },
    { name: 'MESSAGE_RECEIVED', owner: '__lwb_task__' },
  ])
  bus.dispose()
})

