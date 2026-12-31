import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadBootSessionClass, resolveSessionPluginEntries } from './fixtures/dsh-session-boot.mjs'
import { createPluginHost } from './fixtures/plugin-host.mjs'
import { sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
import { nativeOpeningMessageId } from '../tavern-plugin/lib/domain/native-opening.js'

const native = { skip: !process.env.DSH_BOOT_MODULE }

async function harness(t) {
  const url = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const load = name => import(new URL('../../' + name + '/lib/index.js', url))
  const { boot } = await import(url)
  const { SESSION_FORMAT_VERSION, KNOWN_SESSION_EVENT_TYPES } = await load('dsh-session')
  if (SESSION_FORMAT_VERSION !== 4) {
    t.skip('requires a native V4 store')
    return
  }
  const { assertReleasedV4Relationships } = await load('dsh-session-format-v3-to-v4')
  const root = await mkdtemp(join(tmpdir(), 'tavern-opening-rpc-'))
  const config = join(root, 'host.yml')
  const entries = await resolveSessionPluginEntries(url)
  for (const id of ['dsh-session-persistence-jsonl', 'dsh-session-projection', 'dsh-token-meter']) {
    entries.push({ id, url: new URL('../../' + id + '/lib/index.js', url).href })
  }
  await writeFile(config, entries.map(({ id, url }) => '- id: ' + id + '\n  name: ' + url
    + (id.endsWith('jsonl') ? '\n  config:\n    root: ' + JSON.stringify(join(root, 'sessions')) + '\n    compression: none' : '')
    + '\n').join(''))
  const previousHome = process.env.DSH_HOME
  const previousAnchor = process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR
  const previousFetch = globalThis.fetch
  process.env.DSH_HOME = root
  process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR = process.env.DSH_BOOT_MODULE
  let host, ctx
  t.after(async () => {
    await host?.dispose()
    await ctx?.fiber.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousAnchor === undefined) delete process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR
    else process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR = previousAnchor
    globalThis.fetch = previousFetch
    await rm(root, { recursive: true, force: true })
  })
  ctx = await boot('opening-recovery-rpc', config)
  const Session = await loadBootSessionClass(url, { sessionData: ctx.sessionData })
  const persistence = ctx.sessionPersistence
  const active = new Map()
  host = await createPluginHost({ config: { stage: false }, provide: {
    sessions: active, sessionPersistence: persistence, tokenMeter: ctx.tokenMeter
  } })
  const { card } = await host.rpc('importCard', { payload: {
    name: 'review.json', text: JSON.stringify({ name: '旅人', description: '固定背景', first_mes: '开场在这里。' })
  } })
  return {
    ctx, Session, active, persistence, rpc: host.rpc,
    create: id => Session.create(id, [], { id, version: 4, createdAt: 1, isSeeded: false, delegationDepth: 0, cwd: root }),
    start: sessionId => host.rpc('startChat', { sessionId, path: card.path, mode: 'story', requestMode: 'dsh' }),
    validate: (header, events) => assertReleasedV4Relationships({ header, events, inheritedEventCount: 0 }, KNOWN_SESSION_EVENT_TYPES)
  }
}

test('Tavern RPC completes a cold V4 opening under the persisted writer before host restore', native, async t => {
  const h = await harness(t)
  if (!h) return
  const session = h.create('prefix-interruption')
  h.active.set(session.id, session)
  const writer = await h.persistence.create(session.header)
  let prefix
  h.active.flush = async target => {
    if (prefix) throw new Error('interrupted before greeting flush')
    prefix = sessionEvents(target)
    await writer.append(prefix)
    await writer.flush()
  }
  try {
    await assert.rejects(h.start(session.id), /interrupted before greeting flush/)
  } finally {
    await writer.close()
  }
  h.active.delete(session.id)
  assert.equal(prefix.at(-1).data.id, 'tavern-session-prefix:' + session.id)
  assert.equal(prefix.some(event => event.type === 'assistant/message'), false)
  const ensure = () => h.rpc('ensureOpening', { sessionId: session.id })
  await Promise.all([ensure(), ensure()])
  const [item] = (await h.rpc('listSessions')).sessions
  assert.equal(item.preview.messageCount, 1)
  const read = async () => {
    const reader = await h.persistence.open(session.id, 'read')
    try { return (await reader.read()).events } finally { await reader.close() }
  }
  const recovered = await read()
  assert.deepEqual(recovered.slice(0, prefix.length), prefix)
  const suffix = recovered.slice(prefix.length)
  assert.deepEqual(suffix.map(event => event.type), ['assistant/message', 'step/end', 'turn/end'])
  assert.equal(suffix[0].data.message.id, nativeOpeningMessageId(item.chatId))
  assert.equal(suffix[2].data.reason.kind, 'completed')
  h.validate(session.header, recovered)
  const restored = await h.ctx.sessionData.open(session.id, { mode: 'write' })
  try {
    assert.deepEqual(restored.snapshotEvents(), recovered, 'host no longer adds interrupted closers')
  } finally { await restored.close() }
  const live = h.Session.fromRestore(session.id, recovered, session.header)
  h.active.set(session.id, live)
  assert.ok(h.ctx.tokenMeter.measure(live).totalTokens > 0)
  await ensure()
  assert.deepEqual(await read(), recovered)
})

test('Tavern RPC leaves unsafe opening frames untouched before writing a system head or prefix', native, async t => {
  const h = await harness(t)
  if (!h) return
  const start = session => {
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
  }
  const end = session => session.append('step/end', { turn: 1, step: 1 })
  for (const scenario of [
    { id: 'closed-step', seed: session => { start(session); end(session) } },
    { id: 'second-step', seed: session => { start(session); end(session); session.append('step/start', { turn: 1, step: 2 }) } },
    { id: 'orphan-step-end', seed: session => { session.append('turn/start', { turn: 1 }); end(session) }, orphan: true },
  ]) {
    const previous = h.create(scenario.id)
    h.active.set(previous.id, previous)
    h.active.flush = async () => {}
    await h.start(previous.id)
    const recovered = h.create(scenario.id)
    scenario.seed(recovered)
    h.active.set(previous.id, recovered)
    const snapshot = sessionEvents(recovered)
    h.active.flush = async () => assert.fail('an invalid opening target reached flush')
    if (scenario.orphan) {
      assert.throws(() => h.validate(recovered.header, snapshot), /step\/end does not match/)
      assert.throws(() => h.ctx.tokenMeter.measure(recovered), /no matching step\/start/)
    } else {
      h.validate(recovered.header, snapshot)
    }
    await h.rpc('ensureOpening', { sessionId: recovered.id })
    assert.deepEqual(sessionEvents(recovered), snapshot)
    if (!scenario.orphan) {
      h.validate(recovered.header, sessionEvents(recovered))
      assert.equal(h.ctx.tokenMeter.measure(recovered).totalTokens, 0)
    }
  }
})
