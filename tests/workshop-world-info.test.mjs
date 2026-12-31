import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { helperClient, helperHostHarness } from './fixtures/helper-host-harness.mjs'

for (const switchDuring of ['first refresh', 'cached import']) {
  test(`World Info module follows the current Helper owner during ${switchDuring}`, async t => {
    const started = Promise.withResolvers()
    const finish = Promise.withResolvers()
    const first = createHelper('first', async () => {
      started.resolve()
      await finish.promise
    })
    const second = createHelper('second')
    const host = { document: {}, __dshTavernSelectedSessionId: 'first' }
    host.parent = host
    for (const [id, win] of [['first', first], ['second', second]]) {
      win.parent = host
      win.frameElement = { __dshTavernSessionId: id }
      t.after(helperClient.installTavernTrustedHostFacade(host, win, 0, ['SillyTavern'], { virtualDom: false }))
    }
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    globalThis.window = first
    t.after(() => {
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
      else delete globalThis.window
    })

    const source = await readFile(new URL('../tavern-plugin/lib/st-compat/world-info-client.mjs', import.meta.url))
    const url = 'data:text/javascript;base64,' + source.toString('base64') + '#' + encodeURIComponent(switchDuring)
    const importing = import(url)
    await started.promise
    if (switchDuring === 'first refresh') {
      host.__dshTavernSelectedSessionId = 'second'
      await host.SillyTavern.getContext().updateWorldInfoList()
    }
    finish.resolve()
    const module = await importing
    if (switchDuring === 'first refresh') {
      assertBindings(module, second.SillyTavern.getContext())
    } else {
      assertBindings(module, first.SillyTavern.getContext())
      module.worldInfoCache.set('first book', {})
      host.__dshTavernSelectedSessionId = 'second'
      const current = host.SillyTavern.getContext()
      await current.updateWorldInfoList()
      assert.equal(await import(url), module, 'the browser reuses an evaluated module at the same URL')
      assertBindings(module, current)
      assert.equal(module.worldInfoCache.has('first book'), false)
      assert.deepEqual([...module.world_names], ['second book'])
      assert.equal(module.world_info.charLore[0].name, 'second.png')

      host.__dshTavernSelectedSessionId = 'first'
      const restored = host.SillyTavern.getContext()
      await restored.updateWorldInfoList()
      assertBindings(module, restored)
      assert.equal(module.worldInfoCache.has('first book'), true)
    }
  })
}

function createHelper(id, beforeRefresh = async () => {}) {
  const { window } = helperHostHarness({ sessionId: id, character: { path: id + '.png' } }, {
    async fetch(route) {
      assert.equal(route, '/api/settings/get')
      await beforeRefresh()
      return new Response(JSON.stringify({
        world_names: [id + ' book'],
        settings: JSON.stringify({ world_info_settings: { world_info: { charLore: [{ name: id + '.png' }] } } }),
      }))
    },
  })
  return window
}

function assertBindings(module, context) {
  const { cache, info, names, setAdditional } = context.dshWorldInfo
  assert.equal(module.loadWorldInfo, context.loadWorldInfo)
  assert.equal(module.updateWorldInfoList, context.updateWorldInfoList)
  assert.equal(module.worldInfoCache, cache)
  assert.equal(module.world_info, info)
  assert.equal(module.world_names, names)
  assert.equal(module.charSetAuxWorlds, setAdditional)
}

for (const profile of ['fresh', 'legacy']) test('Workshop bindings affect the current save and the card default in a ' + profile + ' profile', async t => {
  const home = await mkdtemp(join(tmpdir(), 'workshop-world-info-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/workshop-world-info.mjs', import.meta.url)), profile], {
    env: { ...process.env, DSH_HOME: home }, encoding: 'utf8', timeout: 30000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr + result.stdout)
})
