import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fsPromises from 'node:fs/promises'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'
import { prepareExpandedPatch } from '../tavern-plugin/lib/domain/host-session-patch.js'
import { encodeCurrentGeneration, encodeMigratedSessionLog, parseSessionLog } from '../tavern-plugin/lib/domain/session-log-codec.js'
import { migrateSessionDirectory, prepareSessionUpgrade, restoreSessionLog } from '../tavern-plugin/lib/domain/session-upgrade.js'

// A DSH install with node_modules: TAVERN_DSH_RUNTIME, else the one DSH_BOOT_MODULE lives in.
const bootRoot = process.env.DSH_BOOT_MODULE ? process.env.DSH_BOOT_MODULE.split(path.sep + 'node_modules' + path.sep)[0] : ''
const runtime = process.env.TAVERN_DSH_RUNTIME || bootRoot || path.resolve('config/cli-runtime')
const patch = await prepareExpandedPatch(runtime)
const migration = patch.migration
const catalog = migration.sessionFormatCatalog
const require = createRequire(path.join(runtime, 'package.json'))
const sessionModule = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-session')).href)
const openSession = await (async () => {
  if (sessionModule.Session) {
    return artifact => sessionModule.Session.fromRestore(artifact.header.id, artifact.events, artifact.header, artifact.inheritedEventCount, 'detached')
  }
  const { Session } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-session-store')).href)
  const { ArraySessionData, ReadonlyArraySessionData, SessionDataService } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-session-data')).href)
  const requiresService = Boolean(SessionDataService) && (
    ArraySessionData.length >= 2
    || Object.getPrototypeOf(ArraySessionData)?.length >= 2
    || ReadonlyArraySessionData?.length >= 2
    || typeof SessionDataService?.prototype?.getState === 'function'
  )
  let fallbackService
  if (requiresService) {
    const cordis = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href)
    const Context = cordis.Context ?? cordis.default
    fallbackService = new SessionDataService(new Context())
  }
  return artifact => {
    const log = sessionModule.checkSessionLog(artifact.header.id, artifact.header, artifact.events, artifact.inheritedEventCount ?? 0, 'detached')
    const data = requiresService ? new ArraySessionData(log, fallbackService) : new ArraySessionData(log)
    return Session.fromData(data, { mode: 'restore' })
  }
})()
const header = id => ({ type: 'session', version: 3, id, createdAt: 1, cwd: '/tmp', isSeeded: false, delegationDepth: 0, agentPreset: 'tavern' })
const message = (role, text) => ({ id: role + '-' + text, role, content: [{ type: 'text', text }], source: role === 'system' ? { kind: 'plugin', plugin: '@deepseek-ai/dsh-system-prompt', form: 'instructions' } : role === 'assistant' ? { kind: 'model', provider: 'fixture', model: 'fixture' } : { kind: 'user' } })
function fixture(id = 'save') {
  return { header: header(id), events: [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'step/start', data: { turn: 1, step: 1 } },
    { type: 'system/message', data: { turn: 1, step: 1, message: message('system', '角色设定') }, surfaceOp: 'append' },
    { type: 'user/message', data: message('user', '继续故事'), surfaceOp: 'append' },
    { type: 'assistant/message', data: { turn: 1, step: 1, stream: [], message: message('assistant', '旧正文') }, surfaceOp: 'append' },
    { type: patch.marker, data: { version: 1, hostVersion: '0.1.5-rc.2' } },
    { type: 'assistant/message', data: { turn: 1, step: 1, stream: [], message: message('assistant', '已编辑正文') }, surfaceOp: { op: 'replace', startSeq: 4, endSeq: 4 }, sourceEventSeqs: [4] },
    { type: 'step/end', data: { turn: 1, step: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ].map((row, seq) => ({ seq, time: 1, ...row })) }
}
const buffer = parsed => encodeMigratedSessionLog(JSON.stringify(parsed.header), parsed.events)
const texts = session => session.deriveMessages().flatMap(message => message.content).map(block => block.text || '').filter(Boolean)
async function root(t) { const directory = await mkdtemp(path.join(tmpdir(), 'tavern-021-upgrade-')); t.after(() => rm(directory, { recursive: true, force: true })); return directory }
async function save(root, parsed, compressed = true) {
  const directory = path.join(root, 'project', parsed.header.id)
  await mkdir(directory, { recursive: true })
  const file = path.join(directory, `session${parsed.header.version ? '.v' + parsed.header.version : ''}.jsonl${compressed ? '.zstd' : ''}`)
  const bytes = compressed ? buffer(parsed) : Buffer.from([parsed.header, ...parsed.events].map(JSON.stringify).join('\n') + '\n')
  await writeFile(file, bytes)
  return { directory, file, bytes, target: path.join(directory, 'session.v4.jsonl.zstd') }
}

test('upgraded edit history keeps citations, supports new turns and cold restore', () => {
  const old = fixture()
  const before = structuredClone(old)
  const result = prepareSessionUpgrade(old, migration)
  assert.deepEqual(old, before)
  assert.equal(result.artifact.header.id, old.header.id)
  assert.deepEqual(result.artifact.events.find(row => row.type === 'assistant/message' && row.surfaceOp.op === 'replace').sourceEventSeqs, [4])
  const session = openSession(result.artifact)
  assert.deepEqual(texts(session), ['角色设定', '继续故事', '已编辑正文'])
  session.append('turn/start', { turn: 2 })
  session.append('step/start', { turn: 2, step: 1 })
  const replacement = session.append('assistant/message', { turn: 2, step: 1, stream: [], message: message('assistant', '升级后再编辑') }, { surfaceOp: { op: 'replace', startSeq: 6, endSeq: 6 }, sourceEventSeqs: [6] })
  session.append('step/end', { turn: 2, step: 1 })
  session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
  const bytes = encodeCurrentGeneration({ header: session.header, inheritedEventCount: 0, events: session.snapshotEvents() }, catalog)
  const reopened = openSession(restoreSessionLog(parseSessionLog(bytes), catalog))
  assert.equal(texts(reopened).at(-1), '升级后再编辑')
  assert.equal(replacement.data.turn, 2)
  assert.equal(reopened.snapshotEvents().filter(row => row.type === 'turn/start').length, 2)
})

test('a corrupt child blocks parent catalog publication and retains both originals', async t => {
  const directory = await root(t)
  const parent = await save(directory, fixture('parent'))
  const child = fixture('child')
  child.header = { ...child.header, origin: 'subagent', parentSession: 'parent', delegationDepth: 1 }
  child.events.push({ seq: child.events.length, time: 2, type: 'subagent/descriptor', data: { version: 2, provider: 'tavern', mode: 'continuable' } }) // missing label
  const childFile = await save(directory, child)
  const result = await migrateSessionDirectory(directory, migration)
  assert.equal(result.refused, 2)
  assert.equal(existsSync(parent.target), false)
  assert.equal(existsSync(childFile.target), false)
  assert.deepEqual(await readFile(parent.file), parent.bytes)
  assert.deepEqual(await readFile(childFile.file), childFile.bytes)
})

test('a concurrently created newer save wins over migration output', async t => {
  const { writeFileSync } = await import('node:fs')
  const directory = await root(t)
  const source = await save(directory, fixture())
  let changed = false
  const concurrent = { ...migration, createSessionFormatCatalogWithChildren(children) {
    const real = migration.createSessionFormatCatalogWithChildren(children)
    return { ...real, encodeCurrentEvent(event) {
      if (!changed) { changed = true; writeFileSync(source.target, 'new user progress') }
      return real.encodeCurrentEvent(event)
    } }
  } }
  const result = await migrateSessionDirectory(directory, concurrent)
  assert.equal(result.refused, 1)
  assert.equal(await readFile(source.target, 'utf8'), 'new user progress')
  assert.deepEqual(await readFile(source.file), source.bytes)
  assert.equal((await readdir(source.directory)).some(name => name.includes('.tmp-')), false)
})

for (const code of ['ENOTSUP', 'EEXIST']) test(`publication failure ${code} keeps the original and cleans its staging file`, async t => {
  const directory = await root(t)
  const source = await save(directory, fixture())
  const nativeLink = fsPromises.link
  t.mock.method(fsPromises, 'link', async (from, to) => {
    if (to !== source.target) return nativeLink(from, to)
    if (code === 'EEXIST') {
      await writeFile(to, 'new user progress', { flag: 'wx' })
      return nativeLink(from, to)
    }
    throw Object.assign(new Error('link unsupported'), { code })
  })
  syncBuiltinESMExports()
  let result
  try { result = await migrateSessionDirectory(directory, { ...migration, publishWithoutLink: undefined }) }
  finally { t.mock.restoreAll(); syncBuiltinESMExports() }
  assert.equal(result.refused, 1)
  assert.deepEqual(await readFile(source.file), source.bytes)
  assert.equal((await readdir(source.directory)).some(name => name.includes('.tmp-')), false)
  if (code === 'ENOTSUP') {
    assert.match(result.failures[0].reason, /缺少可用的原子发布方式/)
    await assert.rejects(readFile(source.target), { code: 'ENOENT' })
  } else assert.equal(await readFile(source.target, 'utf8'), 'new user progress')
})

test('a newly available publisher retries an old hard-link refusal from startup', async t => {
  const directory = await root(t), sessions = path.join(directory, 'sessions')
  const source = await save(sessions, fixture())
  const { size, mtimeMs } = await stat(source.file)
  await writeFile(path.join(directory, 'session-upgrade-refused.json'), JSON.stringify([{
    file: source.file, size, mtimeMs,
    reason: '当前存档目录无法使用硬链接安全发布新版，已保留原存档'
  }]))
  let calls = 0
  const nativeLink = fsPromises.link
  t.mock.method(fsPromises, 'link', async (from, to) => {
    if (to === source.target) throw Object.assign(new Error('hard links unsupported'), { code: 'ENOTSUP' })
    return nativeLink(from, to)
  })
  syncBuiltinESMExports()
  const { prepareSaveUpgrade } = await import('../tavern-plugin/lib/domain/save-upgrade.js')
  let result
  try {
    result = await prepareSaveUpgrade(path.join(directory, 'data'), async () => ({
      ...migration,
      async publishWithoutLink(staging, target) {
        calls++
        await nativeLink(staging, target)
      }
    }))
  } finally { t.mock.restoreAll(); syncBuiltinESMExports() }
  assert.equal(calls, 1)
  assert.equal(result.migrated, 1)
  assert.equal(parseSessionLog(await readFile(source.target)).header.version, 4)
  assert.deepEqual(await readFile(source.file), source.bytes)
  assert.deepEqual(await readdir(source.directory).then(names => names.sort()), [
    path.basename(source.file), path.basename(source.target)
  ])
})

for (const legacyPreload of [false, true]) test(`startup upgrade refuses the Android shim fallback (legacy=${legacyPreload})`, async t => {
  const directory = await root(t), sessions = path.join(directory, 'sessions')
  const source = await save(sessions, fixture())
  const hostPatchUrl = new URL('../tavern-plugin/lib/domain/host-session-patch.js', import.meta.url).href
  const upgradeUrl = new URL('../tavern-plugin/lib/domain/save-upgrade.js', import.meta.url).href
  const preload = fileURLToPath(new URL('../android/native/shims/android-preload.cjs', import.meta.url))
  const run = promisify(execFile)
  const node = process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath
  const { stdout } = await run(node, ['--input-type=module', '-e', `
    import fs from 'node:fs/promises'
    import { createRequire, syncBuiltinESMExports } from 'node:module'
    const [runtime, data, target, preload, legacy] = process.argv.slice(1)
    const link = fs.link
    fs.link = async (from, to) => {
      if (to !== target) return link(from, to)
      throw Object.assign(new Error('simulated Android link denial'), { code: 'EACCES' })
    }
    createRequire(preload)(preload)
    if (legacy === 'true') {
      fs.link = fs.link.bind(fs)
      syncBuiltinESMExports()
    }
    const { prepareExpandedPatch } = await import(${JSON.stringify(hostPatchUrl)})
    const { prepareSaveUpgrade } = await import(${JSON.stringify(upgradeUrl)})
    const { migration } = await prepareExpandedPatch(runtime)
    const result = await prepareSaveUpgrade(data, async () => ({ ...migration, publishWithoutLink: undefined }))
    console.log(JSON.stringify(result))
  `, runtime, path.join(directory, 'data'), source.target, preload, String(legacyPreload)], {
    env: { ...process.env, DSH_HOME: directory, DSH_TAVERN_CLI_HOME: directory, DSH_ANDROID_HOST: '1' }
  })
  const result = JSON.parse(stdout)
  assert.equal(result.refused, 1)
  assert.match(result.failures[0].reason, /缺少可用的原子发布方式/)
  await assert.rejects(readFile(source.target), { code: 'ENOENT' })
  assert.deepEqual(await readFile(source.file), source.bytes)
  assert.deepEqual(await readdir(source.directory), [path.basename(source.file)])
})

for (const phase of ['writing', 'publishing']) test(`process interruption during ${phase} keeps the old generation retryable`, async t => {
  const directory = await root(t), sessions = path.join(directory, 'sessions')
  const source = await save(sessions, fixture())
  const hostPatchUrl = new URL('../tavern-plugin/lib/domain/host-session-patch.js', import.meta.url).href
  const upgradeUrl = new URL('../tavern-plugin/lib/domain/save-upgrade.js', import.meta.url).href
  const run = promisify(execFile)
  const node = process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath
  const data = path.join(directory, 'data')
  await assert.rejects(run(node, ['--input-type=module', '-e', `
    import fs from 'node:fs/promises'
    import { syncBuiltinESMExports } from 'node:module'
    const [runtime, data, target, phase] = process.argv.slice(1)
    if (phase === 'writing') {
      const open = fs.open
      fs.open = async (file, ...args) => {
        const handle = await open(file, ...args)
        if (String(file).startsWith(target + '.tmp-tavern-upgrade-')) {
          handle.writeFile = async bytes => {
            await handle.write(bytes.subarray(0, Math.floor(bytes.length / 2)))
            await handle.sync()
            process.exit(42)
          }
        }
        return handle
      }
    } else {
      const link = fs.link
      fs.link = async (from, to) => {
        if (to === target) process.exit(42)
        return link(from, to)
      }
    }
    syncBuiltinESMExports()
    const { prepareExpandedPatch } = await import(${JSON.stringify(hostPatchUrl)})
    const { prepareSaveUpgrade } = await import(${JSON.stringify(upgradeUrl)})
    const { migration } = await prepareExpandedPatch(runtime)
    await prepareSaveUpgrade(data, async () => migration)
  `, runtime, data, source.target, phase], {
    env: { ...process.env, DSH_HOME: directory, DSH_TAVERN_CLI_HOME: directory }
  }), { code: 42 })
  await assert.rejects(readFile(source.target), { code: 'ENOENT' })
  assert.deepEqual(await readFile(source.file), source.bytes)
  assert.equal((await readdir(source.directory)).filter(name => name.includes('.tmp-tavern-upgrade-')).length, 1)
  const { prepareSaveUpgrade } = await import('../tavern-plugin/lib/domain/save-upgrade.js')
  assert.equal((await prepareSaveUpgrade(data, async () => migration)).migrated, 1)
  assert.equal(parseSessionLog(await readFile(source.target)).header.version, 4)
  assert.deepEqual(await readFile(source.file), source.bytes)
})

test('saved story anchors and pending undo counts resolve through the durable coordinate map', async () => {
  const { resolveSessionRoundAnchor, roundAnchor } = await import('../tavern-plugin/lib/domain/round-anchor.js')
  const { locateRegenerationSurface, locateRollbackSurface } = await import('../tavern-plugin/lib/domain/rollback-surface.js')
  const { unchangedSinceRollback } = await import('../tavern-plugin/lib/domain/surface-restoration.js')
  const { upgradeReferences } = await import('../tavern-plugin/lib/domain/session-upgrade-references.js')
  const old = fixture()
  old.events = [old.events[3], old.events[0], old.events[1], old.events[2], old.events[4], old.events[7], old.events[8], old.events[5], old.events[6]].map((row, seq) => ({ ...row, seq }))
  const artifact = prepareSessionUpgrade(old, migration).artifact
  const session = openSession(artifact)
  const references = upgradeReferences(artifact.events)
  const oldAnchor = { turn: 1, input: 0, reply: 4 }
  const located = resolveSessionRoundAnchor(session, oldAnchor)
  assert.equal(artifact.events[located.input].data.id, 'user-继续故事')
  assert.equal(artifact.events[located.reply].data.message.id, 'assistant-已编辑正文')
  const regenerated = locateRegenerationSurface({ events: artifact.events, nodes: session.surface.nodes, turn: 1 })
  assert.equal(regenerated.assistantSeq, located.reply)
  assert.equal(locateRollbackSurface({ events: artifact.events, nodes: session.surface.nodes, anchor: oldAnchor }).turn, 1)
  assert.equal(unchangedSinceRollback(session, old.events.length, 3), true)
  assert.notEqual(references.sequence(0, 3), 0)
  // Newly written anchors use native v4 coordinates, even when the number also
  // happens to name a different source event in the migration map.
  const current = roundAnchor(1, artifact.events[located.input], artifact.events[located.reply])
  assert.deepEqual(resolveSessionRoundAnchor(session, current), located)
  assert.equal(unchangedSinceRollback(session, session.snapshotEvents().length, 4), true)
  const cold = openSession(restoreSessionLog(parseSessionLog(encodeCurrentGeneration(artifact, catalog)), catalog))
  assert.deepEqual(resolveSessionRoundAnchor(cold, oldAnchor), located)
})

test('undo restoration preserves copied tool results without inventing an execution', () => {
  const old = fixture('restored-tool')
  old.events = old.events.slice(0, 4)
  const add = (type, data, extra = {}) => old.events.push({ seq: old.events.length, time: 1, type, data: structuredClone(data), ...extra })
  const assistant = message('assistant', '工具调用正文')
  assistant.content.push({ type: 'tool-call', id: 'call-restore', name: 'lookup', arguments: '{}' })
  add('assistant/message', { turn: 1, step: 1, stream: [], message: assistant }, { surfaceOp: 'append' })
  add('tool/call', { turn: 1, step: 1, callId: 'call-restore', name: 'lookup', arguments: '{}' })
  const result = { turn: 1, step: 1, message: { id: 'tool-result', role: 'user', source: { kind: 'tool', callId: 'call-restore' }, content: [{ type: 'tool-result', toolCallId: 'call-restore', content: [{ type: 'text', text: '历史工具结果' }] }] } }
  add('tool/result', result, { surfaceOp: 'append', sourceEventSeqs: [5] })
  add('step/end', { turn: 1, step: 1 }); add('turn/end', { turn: 1, reason: { kind: 'completed' } })
  add('assistant/message', { turn: 1, step: 1, stream: [], message: message('assistant', '') }, { surfaceOp: { op: 'replace', startSeq: 4, endSeq: 6 }, sourceEventSeqs: [4, 6] })
  add('assistant/message', { turn: 1, step: 1, stream: [], message: assistant, tavernRestoredSurfaceSeqs: [9] }, { surfaceOp: { op: 'replace', startSeq: 9, endSeq: 9 }, sourceEventSeqs: [9, 4] })
  const empty = structuredClone(result); empty.message.content[0].content = []
  add('tool/result', empty, { surfaceOp: 'append' })
  add('tool/result', result, { surfaceOp: { op: 'replace', startSeq: 11, endSeq: 11 }, sourceEventSeqs: [11, 6] })
  const upgraded = prepareSessionUpgrade(old, migration).artifact
  assert.ok(texts(openSession(upgraded)).includes('历史工具结果'))
  assert.equal(upgraded.events.filter(e => e.type === 'tool/result').length, 3)
  const copied = upgraded.events.find(e => e.type === 'tool/call' && e.data.tavernRestoredCallSeq !== undefined)
  assert.equal(copied.data.callId, 'call-restore')
  assert.equal(upgraded.events[copied.data.tavernRestoredCallSeq].type, 'tool/call')
  assert.deepEqual(upgraded.events.at(-1).data.repairHistory, old.events)
  const missingCall = structuredClone(old)
  delete missingCall.events[6].sourceEventSeqs
  assert.throws(() => prepareSessionUpgrade(missingCall, migration), /无法证明旧工具记录/)
  const modifiedCopy = structuredClone(old)
  modifiedCopy.events[12].data.message.content[0].content[0].text = '篡改过的结果'
  assert.throws(() => prepareSessionUpgrade(modifiedCopy, migration), /无法证明旧工具记录/)

})

test('legacy compaction of a late system prompt preserves history and the effective context', () => {
  const old = fixture('compact-late-system')
  old.events = [
    { type: 'user/message', data: message('user', '旧设定'), surfaceOp: 'append' },
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'step/start', data: { turn: 1, step: 1 } },
    { type: 'system/message', data: { turn: 1, step: 1, message: message('system', '已压缩的系统提示词') }, surfaceOp: 'append' },
    { type: 'assistant/message', data: { turn: 1, step: 1, stream: [], message: message('assistant', '历史正文') }, surfaceOp: 'append' },
    { type: 'step/end', data: { turn: 1, step: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'compaction/start', data: { compactionId: 'compact-old', turn: null } },
    { type: 'compaction/summary', data: { compactionId: 'compact-old', summary: [{ type: 'text', text: '完整旧摘要' }], shadowedRange: { start: 0, end: 4 }, shadowedSeqs: [0, 3, 4], shadowedTokenCount: 100, provider: 'fixture', model: 'fixture' } },
    { type: 'user/message', data: { ...message('user', '完整旧摘要'), source: { kind: 'plugin', plugin: 'compact', compactionId: 'compact-old' } }, surfaceOp: { op: 'replace', startSeq: 0, endSeq: 4 }, sourceEventSeqs: [0, 3, 4, 7, 8] },
    { type: 'compaction/end', data: { compactionId: 'compact-old', turn: null } },
  ].map((event, seq) => ({ seq, time: 1, ...event }))
  const upgraded = prepareSessionUpgrade(old, migration).artifact
  assert.deepEqual(texts(openSession(upgraded)), ['完整旧摘要'])
  assert.ok(upgraded.events.some(e => e.data?.message?.content?.[0]?.text === '历史正文'))
  assert.ok(upgraded.events.some(e => e.data?.message?.content?.[0]?.text === '已压缩的系统提示词'))
  assert.deepEqual(upgraded.events.at(-1).data.repairHistory, old.events)
  const broken = structuredClone(old)
  broken.events[8].data.shadowedSeqs = [0, 3]
  assert.throws(() => prepareSessionUpgrade(broken, migration), /旧压缩范围本身不完整/)
})

// #281：真实存档里升级器拒绝的三种形状。
const checkpoint = (text, range, refs, compactionId = 'c1') => ({ type: 'user/message', surfaceOp: { op: 'replace', startSeq: range[0], endSeq: range[1] }, sourceEventSeqs: refs,
  data: { id: 'checkpoint-' + text, role: 'user', content: [{ type: 'text', text }], source: { kind: 'plugin', plugin: 'compact', compactionId } } })
const compaction = (range, shadowed, at) => [
  { type: 'compaction/start', data: { compactionId: 'c1', turn: null } },
  { type: 'compaction/summary', data: { compactionId: 'c1', summary: [{ type: 'text', text: '摘要' }], shadowedRange: { start: range[0], end: range[1] }, shadowedSeqs: shadowed, shadowedTokenCount: 10, provider: 'fixture', model: 'fixture' } },
  checkpoint('摘要', range, [...shadowed, at + 1]),
  { type: 'compaction/end', data: { compactionId: 'c1', turn: null } },
]
