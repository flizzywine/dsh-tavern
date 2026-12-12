import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { STAGE_DIRECTOR_DESCRIPTOR } from '../tavern-plugin/lib/domain/background-descriptors.js'
import { createDirectorDescriptorRepair } from '../tavern-plugin/lib/domain/director-descriptor-repair.js'
import { startLegacySessionRepairs } from '../tavern-plugin/lib/domain/legacy-session-repairs.js'
import { encodeCurrentGeneration, parseSessionLog } from '../tavern-plugin/lib/domain/session-log-codec.js'

// Current generation only, no recovery: the test exercises Tavern's decision and rewrite.
const catalog = {
  currentVersion: 4,
  createRestore(header) {
    const events = []
    return {
      decodeRow(row) { events.push(row) },
      finish() { return { header, events, inheritedEventCount: 0 } }
    }
  },
  encodeCurrentHeader(header) { return { type: 'session', ...header } },
  encodeCurrentEvent(event) { return event }
}

// What the director wrote before: a one-shot descriptor with a field the host does not allow.
const OLD_DIRECTOR = { version: 3, mode: 'one-shot', provider: 'dsh-tavern-stage-director', label: '舞台导演', persona: '独立处理已完成正文的增量演出。' }

function directorLog(id, descriptor) {
  const header = { type: 'session', version: 4, id, createdAt: 1, cwd: '/tmp', parentSession: 'session-game', isSeeded: false, origin: 'subagent', delegationDepth: 1, agentPreset: 'tavern-background' }
  const events = [
    { type: 'permission/preset', data: { preset: 'default' } },
    { type: 'subagent/descriptor', data: descriptor },
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }
  ].map((row, seq) => ({ seq, time: 1, ...row }))
  return encodeCurrentGeneration({ header, events, inheritedEventCount: 0 }, catalog)
}

test('the startup sweep repairs only children the host reads without identity and drops their cached projections', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'tavern-director-descriptor-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dataRoot = path.join(home, 'data')
  await mkdir(dataRoot, { recursive: true })
  const files = {}
  for (const [id, descriptor] of [['background-old', OLD_DIRECTOR], ['background-ok', STAGE_DIRECTOR_DESCRIPTOR], ['background-running', OLD_DIRECTOR]]) {
    const directory = path.join(home, 'sessions', 'project', id)
    await mkdir(directory, { recursive: true })
    files[id] = path.join(directory, 'session.v4.jsonl.zstd')
    await writeFile(files[id], directorLog(id, descriptor))
  }
  const identities = { 'background-old': null, 'background-ok': { mode: 'one-shot', label: '舞台导演', seq: 1 }, 'background-running': null }
  const forgotten = []
  const repair = createDirectorDescriptorRepair({
    dataRoot,
    loadCatalog: async () => catalog,
    listSessions: async () => Object.keys(identities).map(id => ({ header: { id, origin: 'subagent', parentSession: 'session-game' } })),
    hostIdentity: header => identities[header.id],
    forgetProjections: async id => { forgotten.push(id) },
    isLive: id => id === 'background-running',
    logger: { warn() {} }
  })

  assert.deepEqual(await repair.sweep(), { checked: 1, changed: 1 })
  assert.deepEqual(forgotten, ['background-old'])
  assert.deepEqual(parseSessionLog(await readFile(files['background-old'])).events[1].data, STAGE_DIRECTOR_DESCRIPTOR)
  assert.deepEqual(parseSessionLog(await readFile(files['background-running'])).events[1].data, OLD_DIRECTOR)
})

async function setupLegacySweepFixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), 'tavern-legacy-repairs-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dataRoot = path.join(home, 'data')
  await mkdir(dataRoot, { recursive: true })
  const files = {}
  for (const [id, descriptor] of [['background-old', OLD_DIRECTOR], ['background-ok', STAGE_DIRECTOR_DESCRIPTOR]]) {
    const directory = path.join(home, 'sessions', 'project', id)
    await mkdir(directory, { recursive: true })
    files[id] = path.join(directory, 'session.v4.jsonl.zstd')
    await writeFile(files[id], directorLog(id, descriptor))
  }
  const sessions = Object.keys(files).map(id => ({ header: { id, origin: 'subagent', parentSession: 'session-game' } }))
  return { dataRoot, files, sessions }
}

test('startLegacySessionRepairs reads cached subagent identity via sessionProjections.getProjectionsFromCache on DSH 0.3.0+', async t => {
  const { dataRoot, files, sessions } = await setupLegacySweepFixture(t)
  const forgotten = []
  const done = Promise.withResolvers()
  const identities = { 'background-old': null, 'background-ok': { mode: 'one-shot', label: '舞台导演', seq: 1 } }
  const queries = []
  const warnings = []
  const prevWarn = console.warn
  console.warn = (...args) => warnings.push(args.map(String).join(' '))
  t.after(() => { console.warn = prevWarn })

  const services = {
    sessionQuery: { listSessions: async () => sessions },
    sessionProjections: {
      getProjectionsFromCache(header, keys) {
        queries.push({ id: header.id, keys })
        return { values: { subagent: identities[header.id] } }
      }
    },
    // DSH 0.3.0 removed SessionProjectionCache.cachedSnapshot, keeping only table.delete.
    sessionProjectionCache: {
      table: {
        async delete(id) {
          forgotten.push(id)
          done.resolve()
        }
      }
    }
  }
  startLegacySessionRepairs({ get: name => services[name] }, {
    dataRoot,
    loadCatalog: async () => catalog,
    isLive: () => false,
    ownsChat: async () => false
  })

  await done.promise
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(forgotten, ['background-old'])
  assert.equal(queries.length, 2)
  assert.deepEqual(parseSessionLog(await readFile(files['background-old'])).events[1].data, STAGE_DIRECTOR_DESCRIPTOR)
  assert.deepEqual(parseSessionLog(await readFile(files['background-ok'])).events[1].data, STAGE_DIRECTOR_DESCRIPTOR)
  assert.equal(warnings.some(msg => msg.includes('修复舞台导演会话描述失败')), false, warnings.join('\n'))
})

test('startLegacySessionRepairs falls back to sessionProjectionCache.cachedSnapshot on DSH <0.3.0', async t => {
  const { dataRoot, files, sessions } = await setupLegacySweepFixture(t)
  const forgotten = []
  const done = Promise.withResolvers()
  const identities = { 'background-old': null, 'background-ok': { mode: 'one-shot', label: '舞台导演', seq: 1 } }
  const cachedCalls = []
  const warnings = []
  const prevWarn = console.warn
  console.warn = (...args) => warnings.push(args.map(String).join(' '))
  t.after(() => { console.warn = prevWarn })

  const services = {
    sessionQuery: { listSessions: async () => sessions },
    sessionProjections: {},
    sessionProjectionCache: {
      cachedSnapshot(header, keys) {
        cachedCalls.push({ id: header.id, keys })
        return { values: { subagent: identities[header.id] } }
      },
      table: {
        async delete(id) {
          forgotten.push(id)
          done.resolve()
        }
      }
    }
  }
  startLegacySessionRepairs({ get: name => services[name] }, {
    dataRoot,
    loadCatalog: async () => catalog,
    isLive: () => false,
    ownsChat: async () => false
  })

  await done.promise
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(forgotten, ['background-old'])
  assert.equal(cachedCalls.length, 2)
  assert.deepEqual(parseSessionLog(await readFile(files['background-old'])).events[1].data, STAGE_DIRECTOR_DESCRIPTOR)
  assert.equal(warnings.some(msg => msg.includes('修复舞台导演会话描述失败')), false, warnings.join('\n'))
})
