import assert from 'node:assert/strict'
import test from 'node:test'
import { imagePluginFixture } from './fixtures/image-plugin-runtime.mjs'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

test('settings progress polling skips hidden pages, prevents overlap, preserves drafts and refreshes once at completion', async () => {
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-image-bundled/src/client/settings.js', import.meta.url), 'utf8')
  const start = source.indexOf('// Read lightweight progress on the homepage')
  const end = source.indexOf('}, [tab])', start)
  assert.ok(start >= 0 && end > start, 'settings polling effect exists')
  const effect = source.slice(start, end + '}, [tab])'.length)
  const dataRef = { current: { tasks: [], definitions: { draft: true }, outfits: ['draft'] } }
  const listeners = new Map(), calls = [], errors = []
  let poll, cleanup, finish, refreshes = 0, cleared = false
  const document = { hidden: true, addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) }
  vm.runInNewContext(effect, {
    React: { useEffect: setup => { cleanup = setup() } }, dataRef, document, tab: 'plan', BASE: '/plugin',
    setInterval(fn) { poll = fn; return 1 }, clearInterval() { cleared = true },
    jsonFetch: url => { calls.push(url); return new Promise(resolve => { finish = resolve }) },
    refresh: async () => { refreshes++ }, setData: update => { dataRef.current = update(dataRef.current) }, setNote: note => errors.push(note),
  })
  await poll()
  assert.equal(calls.length, 0)
  document.hidden = false
  const pending = poll()
  await poll()
  assert.equal(calls.length, 1)
  finish({ tasks: [{ state: 'running', label: 'next' }] })
  await pending
  assert.equal(dataRef.current.tasks[0].label, 'next')
  assert.equal(dataRef.current.definitions.draft, true)
  assert.deepEqual(dataRef.current.outfits, ['draft'])
  const complete = listeners.get('visibilitychange')()
  finish({ tasks: [{ state: 'done' }] })
  await complete
  assert.equal(refreshes, 1)
  const late = poll()
  cleanup()
  finish({ tasks: [{ state: 'running', label: 'late' }] })
  await late
  assert.equal(dataRef.current.tasks[0].label, 'next')
  assert.equal(cleared, true)
  assert.equal(listeners.size, 0)
  assert.deepEqual(errors, [])
})

test('startup reads only display settings and the embedded panel does not probe ComfyUI', async t => {
  const fixture = await imagePluginFixture(t, { config: {
    imageBackend: 'comfyui', imageDisplayWidth: 650, imageDisplayWrap: true, imageDisplayActions: false,
    comfyAuthMode: 'bearer', comfyAuthToken: 'TEST_TOKEN',
    promptSystem: 'workbench',
    promptPresets: ['edit', 'generate'].map(purpose => ({
      id: purpose, name: purpose,
      structure: { format: 'auto', purpose, blocks: [{ kind: 'scene', title: '场景' }], targets: [{ kind: 'channel', id: 'studio' }] },
    })),
  } })
  const calls = []
  globalThis.fetch = async input => {
    calls.push(new URL(input).pathname)
    return Response.json({ system: { comfyui_version: 'fixture' } })
  }
  const runtime = await fixture.start()
  const display = await runtime.request('state?view=display')
  const panel = await runtime.request('state?view=panel')
  const editor = await runtime.request('state?view=editor')
  assert.equal(editor.body.referenceSupported, panel.body.referenceSupported)
  assert.deepEqual(editor.body.config.imageChannels, panel.body.config.imageChannels)
  assert.deepEqual(editor.body.config.promptPresets, [{
    id: 'edit', name: 'edit', structure: { purpose: 'edit', targets: [{ kind: 'channel', id: 'studio' }] },
  }])
  assert.equal(editor.body.config.promptEntries, undefined)
  assert.equal(editor.body.definitions, undefined)
  assert.ok(editor.bytes.length < panel.bytes.length)
  assert.deepEqual(calls, [])
  assert.equal(panel.body.config.comfyHasAuthToken, true)
  assert.ok(panel.body.definitions && panel.body.worldbookFormat)
  for (const key of ['jobs', 'worldbookBooks', 'clientReports']) assert.equal(Object.hasOwn(panel.body, key), false)
  assert.deepEqual(Object.keys(display.body).sort(), ['config', 'ok'])
  assert.equal(display.body.config.imageDisplayWidth, 650)
  assert.equal(display.body.config.imageDisplayWrap, true)
  assert.equal(display.body.config.imageDisplayActions, false)
  // plannerEnabled rides along: with imageEnabled it is the 配图时机 the client reports (自动 CG on 舞台设置 › 自动素材).
  for (const [key, value] of Object.entries(display.body.config)) {
    assert.match(key, /^(?:image(?:Enabled$|Display)|plannerEnabled$)/)
    assert.equal(value, panel.body.config[key])
  }
  assert.ok(display.bytes.length < 1000)
  const updated = await runtime.request('config', { view: 'display', config: { imageDisplayWidth: 810 } })
  assert.equal(updated.body.state.config.imageDisplayWidth, 810)
  assert.ok(updated.bytes.length < 1000)
  const full = await runtime.request('state')
  assert.equal(full.body.comfy.version, 'fixture')
  assert.ok(full.body.jobs && full.body.worldbookBooks && full.body.clientReports)
  assert.deepEqual(calls, ['/system_stats'])
})

test('concurrent settings edits merge, stale prompt revisions conflict and rejected patches stay isolated', async t => {
  const fixture = await imagePluginFixture(t)
  const runtime = await fixture.start()
  const { promptRevision } = (await runtime.request('state')).body.config
  const update = config => runtime.request('config', { config })
  const entries = n => [{ id: 'entry', title: '标题', content: '修改' + n }]
  const [first, second, width] = await Promise.all([
    update({ promptRevision, promptEntries: entries(1) }),
    update({ promptRevision, promptEntries: entries(2) }),
    update({ imageDisplayWidth: 720 }),
  ])
  assert.deepEqual([first.status, second.status].sort(), [200, 409])
  const winner = first.status === 200 ? first : second
  assert.notEqual(winner.body.state.config.promptRevision, promptRevision)
  assert.equal(width.status, 200)
  assert.equal((await update({ imageBackend: 'comfyui', generationMode: 'invalid' })).status, 400)
  const current = (await runtime.request('state')).body.config
  const saved = await fixture.read('config.json')
  for (const config of [current, saved]) {
    assert.equal(config.imageBackend, 'custom')
    assert.equal(config.imageDisplayWidth, 720)
    assert.deepEqual(config.promptEntries, winner.body.state.config.promptEntries)
  }
})

test('progress polling omits libraries and diagnostics, and follows task completion without calling image APIs', async t => {
  let release, started
  const ready = new Promise(resolve => { started = resolve })
  const llm = { async *stream() {
    started()
    await new Promise(resolve => { release = resolve })
    yield { type: 'text-delta', text: '' }
  } }
  const fixture = await imagePluginFixture(t, { llm, definitions: {
    characters: Array.from({ length: 100 }, (_, i) => ({ id: 'c' + i, name: '角色' + i, traits: { face: '黑色长发。'.repeat(400) } })),
  } })
  globalThis.fetch = async () => { throw new Error('progress must not contact an image provider') }
  const runtime = await fixture.start()
  const initial = await runtime.request('runtime')
  assert.deepEqual(initial.body, { ok: true, tasks: [] })
  const full = await runtime.request('state')
  assert.equal(full.status, 200)
  assert.ok(full.bytes.length > initial.bytes.length * 1000)
  t.diagnostic(`100-character fixture: /state ${full.bytes.length} bytes; idle /runtime ${initial.bytes.length} bytes`)
  const design = runtime.request('design', { useCard: false, brief: '角色' })
  t.after(() => release?.())
  await ready
  const running = await runtime.request('runtime')
  assert.equal(running.body.tasks[0].state, 'running')
  assert.deepEqual(Object.keys(running.body).sort(), ['ok', 'tasks'])
  release()
  await design
  const finished = await runtime.request('runtime')
  assert.equal(finished.body.tasks[0].id, running.body.tasks[0].id)
  assert.equal(finished.body.tasks[0].state, 'done')
  assert.ok(finished.bytes.length < 1000)
  assert.equal((await runtime.request('runtime', {})).status, 405)
})
