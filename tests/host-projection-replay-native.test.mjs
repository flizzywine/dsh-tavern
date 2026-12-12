import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createBootSessionData, resolveSessionPluginEntries } from './fixtures/dsh-session-boot.mjs'
import { installHostProjectionReplay } from '../tavern-plugin/lib/domain/host-projection-replay.js'

const native = { skip: !process.env.DSH_BOOT_MODULE }
async function harness(t) {
  const url = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { boot } = await import(url)
  const root = await mkdtemp(join(tmpdir(), 'tavern-projection-replay-'))
  const config = join(root, 'host.yml')
  const sessionEntries = await resolveSessionPluginEntries(url, { includeData: true })
  const entries = [
    ...sessionEntries,
    ...['dsh-session-projection', 'dsh-token-meter', 'dsh-session-turn-outline'].map(n => ({ id: n, url: new URL('../../' + n + '/lib/index.js', url).href })),
  ]
  await writeFile(config, entries.map(({ id, url: entryUrl }) => `- id: ${id}\n  name: ${entryUrl}\n`).join(''))
  const ctx = await boot('tavern-projection-replay-test', config)
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  return { ctx, registry: ctx.sessionProjections, sessionData: ctx.sessionData, url }
}
function fixture(rounds) {
  const events = []
  const add = (type, data, surfaceOp) => events.push({ seq: events.length, type, data, ...(surfaceOp ? { surfaceOp } : {}) })
  const message = (role, text) => ({ id: String(events.length), role, content: [{ type: 'text', text }], source: { kind: role === 'user' ? 'user' : 'model', provider: 'fixture', model: 'fixture' } })
  add('system/message', { message: message('system', 'System 世界') }, 'append')
  for (let turn = 1; turn <= rounds; turn++) {
    add('turn/start', { turn })
    add('user/message', message('user', '继续 '.repeat(30)), 'append')
    add('assistant/message', { turn, step: 1, message: message('assistant', 'Story 故事 '.repeat(50)) }, 'append')
    add('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return { events, add, message }
}
function selected(registry) {
  return ['contextBreakdown', 'turnOutline'].map(key => registry.registrations.get(key).def)
}

test('native checkpoint restore preserves schemas, missing-sequence errors, and checkpoint isolation', native, async t => {
  const { registry, sessionData, url } = await harness(t)
  if (typeof registry.restore === 'function') {
    // Other projections have unrelated step constraints; keep this differential
    // registry scoped to the two native definitions the adapter specializes.
    registry.registrations = new Map([...registry.registrations].filter(([key]) => ['contextBreakdown', 'turnOutline'].includes(key)))
    const { events } = fixture(30)
    const cut = 41
    const baseline = registry.restore({}, events, 0, {}, 0)
    const prefix = registry.restore({}, events.slice(0, cut), 0, {}, 0)
    const checkpoint = structuredClone(prefix.checkpoint)
    const originalApply = selected(registry).map(def => def.apply)
    t.after(installHostProjectionReplay(registry))
    assert.deepEqual(registry.restore({}, events, 0, {}, 0), baseline)
    assert.deepEqual(registry.restore(checkpoint, events.slice(cut), cut, {}, 0), baseline)
    assert.deepEqual(checkpoint, prefix.checkpoint)
    assert.deepEqual(selected(registry).map(def => def.apply), originalApply)
    assert.throws(() => registry.restore({}, events.slice(cut), cut, {}, 0), /checkpoint row/)
    assert.throws(() => registry.restore(checkpoint, events.slice(cut + 1), cut, {}, 0), /missing seq/)
    assert.throws(() => registry.restore({ ...checkpoint, contextBreakdown: { ...checkpoint.contextBreakdown, val: {} } }, events.slice(cut), cut, {}, 0))
    assert.deepEqual(checkpoint, prefix.checkpoint)
    return
  }

  assert.ok(sessionData?.states, 'DSH >=0.3.0 must expose ctx.sessionData.states')
  const states = sessionData.states
  const keys = ['contextBreakdown', 'turnOutline']
  const { events } = fixture(30)
  const cut = 41
  const header = { id: 'replay-native-030', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 0 }
  const makeView = logEvents => createBootSessionData(url, { header, events: logEvents, inheritedEventCount: 0 }, sessionData)

  const defsBefore = Object.fromEntries(keys.map(k => [k, states.entries.get(k).def]))
  const originalApply = keys.map(k => defsBefore[k].apply)
  const baselineBuild = Object.fromEntries(keys.map(k => [k, states.buildCell(defsBefore[k], header, 0, events)]))
  const prefixBuild = Object.fromEntries(keys.map(k => [k, states.buildCell(defsBefore[k], header, 0, events.slice(0, cut))]))
  const checkpoint = Object.fromEntries(keys.map(k => [k, {
    ver: defsBefore[k].stateVersion,
    seq: prefixBuild[k].observedSeq,
    val: structuredClone(prefixBuild[k].state),
  }]))
  const checkpointSnapshot = structuredClone(checkpoint)

  const baselineData = await makeView(events)
  const baselineStates = sessionData.getStates(baselineData, keys)
  const baselineProjections = registry.getProjections(baselineData, keys)

  t.after(installHostProjectionReplay(registry, sessionData))

  assert.deepEqual(keys.map(k => states.entries.get(k).def.apply), originalApply)

  for (const k of keys) {
    assert.deepEqual(states.buildCell(states.entries.get(k).def, header, 0, events), baselineBuild[k])
  }

  const coldData = await makeView(events)
  assert.deepEqual(sessionData.getStates(coldData, keys), baselineStates)
  assert.deepEqual(registry.getProjections(coldData, keys), baselineProjections)

  const suffixData = await makeView(events)
  states.restoreFromCheckpoint(suffixData, checkpoint)
  assert.deepEqual(checkpoint, checkpointSnapshot)
  assert.deepEqual(sessionData.getStates(suffixData, keys), baselineStates)
  assert.deepEqual(registry.getProjections(suffixData, keys), baselineProjections)
  assert.deepEqual(keys.map(k => states.entries.get(k).def.apply), originalApply)

  const gapView = {
    header,
    inheritedEventCount: 0,
    seq: events.length,
    eventAt: seq => (seq === cut + 1 ? undefined : events[seq]),
    snapshotEvents: (from = 0, to = events.length) => events.slice(from, to),
    readonlyView() { return this },
  }
  assert.throws(() => states.restoreFromCheckpoint(gapView, checkpoint), /missing seq/)
  assert.deepEqual(checkpoint, checkpointSnapshot)

  const corruptView = await makeView(events)
  const corruptCheckpoint = {
    ...structuredClone(checkpoint),
    contextBreakdown: { ...structuredClone(checkpoint.contextBreakdown), val: {} },
  }
  states.restoreFromCheckpoint(corruptView, corruptCheckpoint)
  assert.deepEqual(sessionData.getStates(corruptView, keys), baselineStates)
  assert.deepEqual(checkpoint, checkpointSnapshot)
})

test('installHostProjectionReplay activates inside a Cordis plugin without injecting sessionData', native, async t => {
  const { ctx } = await harness(t)
  let activated = false
  const fiber = ctx.plugin({
    name: 'tavern-projection-replay-scoped-test',
    apply(pluginCtx) {
      pluginCtx.effect(() => installHostProjectionReplay(pluginCtx.get('sessionProjections'), pluginCtx.get('sessionData')))
      activated = true
    },
  })
  t.after(() => fiber.dispose())
  await fiber.await()
  assert.equal(activated, true)
})
