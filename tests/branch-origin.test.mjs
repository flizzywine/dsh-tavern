import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createBranchOriginRepair } from '../tavern-plugin/lib/domain/branch-origin-repair.js'
import { repairBranchOriginFile } from '../tavern-plugin/lib/domain/branch-origin.js'
import { encodeCurrentGeneration, parseSessionLog } from '../tavern-plugin/lib/domain/session-log-codec.js'

// A minimal stand-in for the host catalog: current generation only, no recovery and no
// extra validation, so the test exercises Tavern's own decision and rewrite.
const catalog = {
  currentVersion: 4,
  readHeader(header) {
    return { status: header.type === 'session' && Number.isSafeInteger(header.createdAt) ? 'current' : 'malformed', header }
  },
  createRestore(header) {
    const events = []
    return {
      decodeRow(row) { events.push(row) },
      finish() {
        const inherited = events.findLastIndex(event => event.type === 'session/end-seed' && event.data?.inherited === true)
        return { header, events, inheritedEventCount: inherited + 1 }
      }
    }
  },
  encodeCurrentHeader(header) { return { type: 'session', ...header } },
  encodeCurrentEvent(event) { return event }
}

const message = (role, text) => ({
  id: role + '-' + text,
  role,
  content: [{ type: 'text', text }],
  source: role === 'assistant' ? { kind: 'model', provider: 'fixture', model: 'fixture' } : { kind: 'user' }
})

function branchLog(id = 'session-branch', events) {
  const header = { type: 'session', version: 4, id, createdAt: 1, cwd: '/tmp', parentSession: 'session-game', isSeeded: true, origin: 'subagent', delegationDepth: 0, agentPreset: 'tavern' }
  const rows = (events || [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'step/start', data: { turn: 1, step: 1 } },
    { type: 'system/message', data: { turn: 1, step: 1, message: message('system', '角色设定') }, surfaceOp: 'append' },
    { type: 'session/end-seed', data: { inherited: true } },
    { type: 'user/message', data: message('user', '继续故事'), surfaceOp: 'append' },
    { type: 'assistant/message', data: { turn: 1, step: 1, stream: [], message: message('assistant', '分支正文') }, surfaceOp: 'append' },
    { type: 'step/end', data: { turn: 1, step: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }
  ]).map((row, seq) => ({ seq, time: 1, ...row }))
  return { header, events: rows, inheritedEventCount: rows.findLastIndex(event => event.type === 'session/end-seed' && event.data?.inherited === true) + 1 }
}

const buffer = artifact => encodeCurrentGeneration(artifact, catalog)

async function install(t) {
  const home = await mkdtemp(path.join(tmpdir(), 'tavern-branch-origin-repair-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const project = path.join(home, 'sessions', 'project')
  const dataRoot = path.join(home, 'data')
  await mkdir(project, { recursive: true })
  await mkdir(dataRoot, { recursive: true })
  async function save(id) {
    const directory = path.join(project, id)
    await mkdir(directory, { recursive: true })
    const file = path.join(directory, 'session.v4.jsonl.zstd')
    await writeFile(file, buffer(branchLog(id)))
    return file
  }
  return { home, dataRoot, save }
}

test('the repair runs once per session and skips loaded or foreign sessions', async t => {
  const { dataRoot, save } = await install(t)
  const branch = await save('session-branch')
  const loaded = await save('session-loaded')
  const foreign = await save('session-foreign')

  const live = new Set(['session-loaded'])
  const chats = new Set(['session-branch', 'session-loaded'])
  const repair = createBranchOriginRepair({
    dataRoot,
    loadCatalog: async () => catalog,
    isLive: id => live.has(id),
    ownsChat: async id => chats.has(id),
    logger: { warn() {} }
  })

  const inFlight = repair.ensure('session-branch')
  assert.equal(repair.ensure('session-branch'), inFlight)
  const first = await inFlight
  assert.equal(first.changed, true)
  assert.equal(Object.hasOwn(parseSessionLog(await readFile(branch)).header, 'origin'), false)
  // Nothing more to do for that session this process.
  assert.equal((await repair.ensure('session-branch')).changed, false)

  // A run held by the host is retried next time instead of rewritten underneath it.
  assert.equal((await repair.ensure('session-loaded')).changed, false)
  assert.equal(Object.hasOwn(parseSessionLog(await readFile(loaded)).header, 'origin'), true)
  live.delete('session-loaded')
  assert.equal((await repair.ensure('session-loaded')).changed, true)

  // Another plugin's delegated child is left alone.
  assert.equal((await repair.ensure('session-foreign')).changed, false)
  assert.equal(Object.hasOwn(parseSessionLog(await readFile(foreign)).header, 'origin'), true)
})

test('the bounded header check leaves body validation to the host only for an ordinary current log', async t => {
  const { save } = await install(t)
  const file = await save('session-branch')
  const artifact = branchLog()
  delete artifact.header.origin
  const headerOnly = buffer({ ...artifact, inheritedEventCount: 0, events: [] })
  // A broken body would make the full repair read fail. The valid header is
  // enough to rule out marker repair, but does not make that body readable.
  const damaged = Buffer.concat([headerOnly, Buffer.from('truncated tail')])
  await writeFile(file, damaged)
  assert.equal((await repairBranchOriginFile(file, catalog, artifact.header.id)).ok, true)
  assert.throws(() => parseSessionLog(damaged))
  assert.deepEqual(await readFile(file), damaged)
  assert.equal((await repairBranchOriginFile(file, catalog, 'different-session')).ok, false)

  const badChecksum = Buffer.from(damaged)
  badChecksum[headerOnly.length - 1] ^= 1
  await writeFile(file, badChecksum)
  assert.equal((await repairBranchOriginFile(file, catalog, artifact.header.id)).ok, false)

  const unclearHeader = buffer({ ...artifact, header: { ...artifact.header, createdAt: null }, events: [] })
  await writeFile(file, Buffer.concat([unclearHeader, Buffer.from('truncated tail')]))
  assert.equal((await repairBranchOriginFile(file, catalog, artifact.header.id)).ok, false)
})

test('old fork repair preserves its events and keeps a real delegated child intact', async t => {
  const { save } = await install(t)
  const id = 'session-branch'
  const file = await save(id)
  const original = await readFile(file)
  const deferred = await repairBranchOriginFile(file, catalog, id, { canRewrite: () => false })
  assert.equal(deferred.retry, true)
  assert.deepEqual(await readFile(file), original)
  const fixed = await repairBranchOriginFile(file, catalog, id)
  assert.equal(fixed.written, true)
  assert.deepEqual(await readFile(fixed.backup), original)
  const restored = parseSessionLog(await readFile(file))
  assert.deepEqual(restored.events, parseSessionLog(original).events)
  assert.equal(restored.header.parentSession, 'session-game')
  assert.equal(Object.hasOwn(restored.header, 'origin'), false)

  const delegated = buffer(branchLog(id, [{ type: 'subagent/descriptor', data: {} }]))
  await writeFile(file, delegated)
  assert.equal((await repairBranchOriginFile(file, catalog, id)).changed, false)
  assert.deepEqual(await readFile(file), delegated)
})

test('old fork repair retries when the log changes while obtaining the write lease', async t => {
  const { save } = await install(t)
  const id = 'session-branch'
  const file = await save(id)
  const artifact = branchLog(id)
  artifact.events.push({ type: 'new-event', seq: artifact.events.length, time: 2, data: {} })
  const updated = buffer(artifact)
  let released = false
  const deferred = await repairBranchOriginFile(file, catalog, id, {
    acquireLease: async () => {
      await writeFile(file, updated)
      return { release: async () => { released = true } }
    }
  })
  assert.equal(deferred.retry, true)
  assert.equal(released, true)
  assert.deepEqual(await readFile(file), updated)
  assert.equal((await repairBranchOriginFile(file, catalog, id)).written, true)
  assert.deepEqual(parseSessionLog(await readFile(file)).events, artifact.events)
})
