import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm, access, readFile, readdir, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createGameFootprint } from '../tavern-plugin/lib/domain/game-footprint.js'

const sha = value => createHash('sha256').update(value).digest('hex')
const exists = target => access(target).then(() => true, () => false)
function legacyFootprint(dataRoot) {
  const sessions = path.join(path.dirname(dataRoot), 'sessions')
  const persistence = {
    locate: header => ({ kind: 'jsonl', path: path.join(header.cwd, 'session.v3.jsonl') }),
    async stat(id) {
      for (const project of await readdir(sessions)) {
        const directory = path.join(sessions, project, id)
        if (await exists(directory)) return { header: { id, cwd: directory } }
      }
    }
  }
  return createGameFootprint({ dataRoot, getSessionPersistence: () => persistence, allowLegacySessionDeletion: true })
}
const nativeItems = footprint => footprint.items.filter(item => item.category === 'subsession')

test('单局数据清单找出本局散落各处的数据，清理时不碰其他游戏', async t => {
  const profile = await mkdtemp(path.join(tmpdir(), 'tavern-footprint-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const data = path.join(profile, 'data'), sessions = path.join(profile, 'sessions')
  const put = async (relative, content = '{}') => { await mkdir(path.dirname(path.join(profile, relative)), { recursive: true }); await writeFile(path.join(profile, relative), content) }
  const chat = { id: 'chat-a', sessionId: 'session-a', backgroundHistoryIds: ['background-old', 'background-foreign'],
    timeline: { participants: { background: { sessionId: 'background-now' } }, checkpoints: [], operations: {} } }
  const mine = [
    'data/model-requests/chat-a/index.json', 'data/worldbook-recalls/chat-a/index.json', 'data/scene-images/' + sha('chat-a') + '/plans.json',
    'data/diagnostics/scene-' + sha('chat-a') + '.json', 'data/diagnostics/mvu-' + sha('session-a') + '.json', 'data/diagnostics/mvu-' + sha('session-a') + '.jsonl',
    'data/diagnostics/api-calls-' + sha('background-now') + '.json', 'data/model-request-sessions/session-a.json',
    'data/template-work/' + sha('session-a') + '.json', 'data/session-prefixes/background-old.json',
    'sessions/--old-cwd--/session-a/session.v3.jsonl.zstd', 'sessions/--new-cwd--/background-now/session.v3.jsonl.zstd',
    'sessions/--new-cwd--/background-image/session.v3.jsonl.zstd'
  ]
  const others = ['sessions/--new-cwd--/background-foreign/session.v3.jsonl.zstd', 'data/diagnostics/mvu-' + sha('background-foreign') + '.json', 'data/model-requests/chat-b/index.json', 'data/diagnostics/mvu-' + sha('session-b') + '.json', 'sessions/--new-cwd--/session-b/session.v3.jsonl.zstd', 'data/chats/chat-a/head.json']
  for (const file of [...mine, ...others]) await put(file)
  await put('data/scene-images/' + sha('chat-a') + '/agent.json', JSON.stringify({ parentSessionId: 'session-a', sessionId: 'background-image' }))

  const footprint = legacyFootprint(data)
  // An imported save may still name another game's background session: it is not ours.
  const described = await footprint.describe(chat, { ownsSession: async id => id !== 'background-foreign' })
  assert.deepEqual(described.backgroundSessionIds.sort(), ['background-image', 'background-now', 'background-old'])
  assert.deepEqual(described.items.filter(item => item.category === 'subsession').map(item => item.sessionId).sort(), ['background-image', 'background-now', 'session-a'])
  await footprint.removeLeftovers(described)
  for (const file of mine) assert.equal(await exists(path.join(profile, file)), false, file)
  for (const file of others) assert.equal(await exists(path.join(profile, file)), true, '其他游戏与存档本体不受影响：' + file)
  await assert.rejects(footprint.describe({ id: '../x' }), /无效/)

  // Sessions DSH still holds are removed on the next start, and only inside sessions/.
  await put('sessions/--new-cwd--/session-live/session.v3.jsonl.zstd')
  const live = await footprint.describe({ id: 'chat-live', sessionId: 'session-live' })
  await footprint.deferSessionDeletion([...nativeItems(live), { path: path.join(profile, 'data') }])
  assert.equal(await legacyFootprint(data).processDeferredDeletions(), 1)
  assert.equal(await exists(path.join(sessions, '--new-cwd--', 'session-live')), false)
  assert.equal(await exists(path.join(profile, 'data', 'chats')), true)
  assert.equal(await legacyFootprint(data).processDeferredDeletions(), 0)
})

test('已删除游戏的进行中调用不会把诊断写回', async () => {
  const { createTavernApiDiagnostics } = await import('../tavern-plugin/lib/domain/tavern-api-diagnostics.js')
  const files = new Map()
  const storage = { updateJson: async (path, update) => { files.set(path, update(files.get(path))) }, remove: async path => { files.delete(path) } }
  const diagnostics = createTavernApiDiagnostics(storage)
  diagnostics.recordResourceSave('session-gone', { ok: true })
  await diagnostics.forget('session-gone')
  diagnostics.recordResourceSave('session-gone', { ok: true })
  await new Promise(resolve => setTimeout(resolve, 650))
  assert.equal(files.size, 0)
})

test('old fork retirement ids do not grant ownership of parent session files', async t => {
  const profile = await mkdtemp(path.join(tmpdir(), 'tavern-fork-footprint-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const sessions = ['source-old', 'child', 'child-old']
  for (const id of sessions) await mkdir(path.join(profile, 'sessions', 'project', id), { recursive: true })
  const footprint = legacyFootprint(path.join(profile, 'data'))
  const fork = { id: 'fork', sessionId: 'child', forkedFrom: { chatId: 'source' }, retiredForegroundSessionIds: ['source-old'] }
  const legacy = await footprint.describe(fork)
  assert.deepEqual(legacy.items.filter(item => item.category === 'subsession').map(item => item.sessionId), ['child'])
  const rotated = await footprint.describe({ ...fork, retiredForegroundSessionIds: ['child-old'], retiredForegroundOwner: 'fork' })
  assert.deepEqual(rotated.items.filter(item => item.category === 'subsession').map(item => item.sessionId), ['child', 'child-old'])
  await footprint.removeLeftovers(rotated)
  assert.equal(await exists(path.join(profile, 'sessions', 'project', 'source-old')), true)
})

test('并发删除全部进入延迟队列，处理队列时新入队项目仍保留', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-deletion-queue-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const footprint = legacyFootprint(path.join(root, 'data'))
  const targets = Array.from({ length: 12 }, (_, i) => path.join(root, 'sessions', 'project', 'session-' + i))
  for (const target of targets) await mkdir(target, { recursive: true })
  const plans = await footprint.describeMany(targets.map(target => ({ id: path.basename(target), sessionId: path.basename(target) })))
  await Promise.all(plans.map(plan => footprint.deferSessionDeletion(nativeItems(plan))))
  const later = path.join(root, 'sessions', 'project', 'later')
  await mkdir(later, { recursive: true })
  const laterPlan = await footprint.describe({ id: 'later', sessionId: 'later' })
  const [removed] = await Promise.all([footprint.processDeferredDeletions(), footprint.deferSessionDeletion(nativeItems(laterPlan))])
  assert.equal(removed, targets.length)
  for (const target of targets) assert.equal(await exists(target), false)
  assert.equal(await exists(later), true)
  assert.equal(await legacyFootprint(path.join(root, 'data')).processDeferredDeletions(), 1)
  assert.equal(await exists(later), false)
})

test('native cleanup rechecks ownership under the reservation and releases on failure', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-deletion-reservation-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const directory = path.join(root, 'sessions', 'project', 'session-a')
  const log = path.join(directory, 'session.v4.jsonl')
  await mkdir(directory, { recursive: true })
  await writeFile(log, 'original')
  const events = []
  let where = log
  let beforeReservation = async () => {}
  const persistence = {
    capabilities: () => ({ delete: true }),
    async reserveDeletion() {
      events.push('reserve')
      await beforeReservation()
      return {
        async delete() { events.push('delete'); throw new Error('publication failed') },
        async release() { events.push('release') },
      }
    },
    async stat(id) {
      events.push('stat')
      return { header: { id }, location: { kind: 'jsonl', path: where } }
    }
  }
  const footprint = createGameFootprint({ dataRoot, getSessionPersistence: () => persistence })
  const plan = await footprint.describe({ id: 'chat-a', sessionId: 'session-a' })
  assert.match((await footprint.removeLeftovers(plan)).failures[0].error, /publication failed/)
  assert.deepEqual(events.splice(0), ['reserve', 'stat', 'delete', 'release'])
  assert.equal(await readFile(log, 'utf8'), 'original')

  where = path.join(root, 'sessions', 'other-project', 'session-a', 'session.v4.jsonl')
  assert.match((await footprint.removeLeftovers(plan)).failures[0].error, /无法确认/)
  assert.deepEqual(events.splice(0), ['reserve', 'stat', 'release'])

  where = log
  beforeReservation = async () => {
    await rename(directory, directory + '-old')
    await mkdir(directory)
    await writeFile(log, 'replacement')
  }
  assert.deepEqual((await footprint.removeLeftovers(plan)).failures, [])
  assert.deepEqual(events, ['reserve', 'stat', 'release'])
  assert.equal(await readFile(log, 'utf8'), 'replacement')
})

test('unsupported and unverified persistence leave native files untouched', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-deletion-unsupported-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const directory = path.join(root, 'sessions', 'project', 'session-a')
  await mkdir(directory, { recursive: true })
  let persistence
  const footprint = createGameFootprint({ dataRoot, getSessionPersistence: () => persistence })
  const plan = await footprint.describe({ id: 'chat-a', sessionId: 'session-a' })
  persistence = {
    capabilities: () => ({ delete: false }),
    reserveDeletion() { assert.fail('A backend without deletion support must never be asked to reserve') }
  }
  assert.match((await footprint.removeLeftovers(plan)).failures[0].error, /不支持删除/)
  assert.deepEqual(await footprint.purgeRetiredSessions(['session-a']), { removed: [], deferred: ['session-a'], missing: [] })
  for (const backend of [persistence, undefined, {}]) {
    persistence = backend
    assert.equal(await footprint.processDeferredDeletions(), 0)
    assert.equal(await exists(directory), true)
  }
})

test('deferred replay preserves a replacement directory and retains old pathname-only plans', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-deferred-replacement-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const project = path.join(root, 'sessions', 'project')
  const directory = path.join(project, 'session-a')
  const unverified = path.join(project, 'session-old')
  await Promise.all([directory, unverified, dataRoot].map(dir => mkdir(dir, { recursive: true })))
  const queue = path.join(dataRoot, 'pending-session-deletions.json')
  await writeFile(queue, JSON.stringify([unverified]))
  const footprint = legacyFootprint(dataRoot)
  const plan = await footprint.describe({ id: 'chat-a', sessionId: 'session-a' })
  await footprint.deferSessionDeletion(nativeItems(plan))
  await rename(directory, directory + '-old')
  await mkdir(directory)
  assert.equal(await legacyFootprint(dataRoot).processDeferredDeletions(), 0)
  assert.equal(await exists(directory), true)
  assert.equal(await exists(unverified), true)
  assert.deepEqual(JSON.parse(await readFile(queue, 'utf8')), [{ path: unverified, sessionId: 'session-old' }])
})

test('removeLeftovers succeeds when native session directories were already deleted on disk (ENOENT)', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-native-enoent-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const directoryA = path.join(root, 'sessions', 'project', 'session-a')
  const directoryB = path.join(root, 'sessions', 'project', 'session-b')
  const diagFile = path.join(dataRoot, 'diagnostics', 'mvu-' + sha('session-a') + '.json')
  await Promise.all([
    mkdir(directoryA, { recursive: true }),
    mkdir(directoryB, { recursive: true }),
    mkdir(path.dirname(diagFile), { recursive: true }),
  ])
  await writeFile(diagFile, '{}')

  // Case 1: Native directory vanishes right before stat() under reservation (race with DSH deleteSession).
  const events = []
  let mode = 'vanish-before-stat'
  const persistence = {
    capabilities: () => ({ delete: true }),
    async reserveDeletion(id) {
      events.push('reserve:' + id)
      if (mode === 'vanish-before-stat') {
        await rm(directoryA, { recursive: true, force: true })
      } else if (mode === 'enoent-on-reserve') {
        await rm(directoryB, { recursive: true, force: true })
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      }
      return {
        async delete() { events.push('delete:' + id) },
        async release() { events.push('release:' + id) },
      }
    },
    async stat(id) {
      events.push('stat:' + id)
      return undefined
    },
  }
  const footprint = createGameFootprint({ dataRoot, getSessionPersistence: () => persistence })
  const planA = await footprint.describe({ id: 'chat-a', sessionId: 'session-a' })
  assert.deepEqual((await footprint.removeLeftovers(planA)).failures, [])
  assert.deepEqual(events, ['reserve:session-a', 'stat:session-a', 'release:session-a'])
  assert.equal(await exists(diagFile), false, 'Tavern leftover files are still removed')

  // Case 2: reserveDeletion throws ENOENT after the directory is already gone.
  events.length = 0
  mode = 'enoent-on-reserve'
  const planB = await footprint.describe({ id: 'chat-b', sessionId: 'session-b' })
  assert.deepEqual((await footprint.removeLeftovers(planB)).failures, [])
  assert.deepEqual(events, ['reserve:session-b'])

  // Case 3: Native directory was already deleted BEFORE describe() ran.
  const diagC = path.join(dataRoot, 'diagnostics', 'mvu-' + sha('session-gone') + '.json')
  await writeFile(diagC, '{}')
  const planC = await footprint.describe({ id: 'chat-c', sessionId: 'session-gone' })
  assert.equal(nativeItems(planC).length, 0)
  assert.deepEqual((await footprint.removeLeftovers(planC)).failures, [])
  assert.equal(await exists(diagC), false)

  // Case 4: persistence.stat() throws SESSION_NOT_FOUND after directory already vanished.
  const directoryD = path.join(root, 'sessions', 'project', 'session-d')
  const diagD = path.join(dataRoot, 'diagnostics', 'mvu-' + sha('session-d') + '.json')
  await mkdir(directoryD, { recursive: true })
  await writeFile(diagD, '{}')
  events.length = 0
  let statMode = 'vanished-session-not-found'
  const persistenceStat = {
    capabilities: () => ({ delete: true }),
    async reserveDeletion(id) {
      events.push('reserve:' + id)
      if (statMode === 'vanished-session-not-found') {
        await rm(directoryD, { recursive: true, force: true })
      }
      return {
        async delete() { events.push('delete:' + id) },
        async release() { events.push('release:' + id) },
      }
    },
    async stat(id) {
      events.push('stat:' + id)
      throw Object.assign(new Error('session not found: ' + id), { code: 'SESSION_NOT_FOUND' })
    },
  }
  const footprintStat = createGameFootprint({ dataRoot, getSessionPersistence: () => persistenceStat })
  const planD = await footprintStat.describe({ id: 'chat-d', sessionId: 'session-d' })
  assert.deepEqual((await footprintStat.removeLeftovers(planD)).failures, [])
  assert.deepEqual(events, ['reserve:session-d', 'stat:session-d', 'release:session-d'])
  assert.equal(await exists(diagD), false)

  // Case 5: persistence.stat() throws SESSION_NOT_FOUND while directory STILL exists on disk -> must fail safely.
  const directoryE = path.join(root, 'sessions', 'project', 'session-e')
  await mkdir(directoryE, { recursive: true })
  events.length = 0
  statMode = 'still-exists-session-not-found'
  const planE = await footprintStat.describe({ id: 'chat-e', sessionId: 'session-e' })
  const outcomeE = await footprintStat.removeLeftovers(planE)
  assert.equal(outcomeE.failures.length, 1)
  assert.match(outcomeE.failures[0].error, /session not found/)
  assert.deepEqual(events, ['reserve:session-e', 'stat:session-e', 'release:session-e'])
  assert.equal(await exists(directoryE), true)
})
