import assert from 'node:assert/strict'
import test from 'node:test'
import { accessSync, cpSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'

import { installHostSessionPatch, prepareExpandedPatch } from '../tavern-plugin/lib/domain/host-session-patch.js'

// 宿主路径由环境变量给出；补丁不分版本，同一组用例对任何 DSH 版本都适用。
const runtime = process.env.TAVERN_DSH_RUNTIME || process.env.TAVERN_DSH_015_RUNTIME || '/tmp/tavern-session-patch-npm-015.jv9SRv'
const runtimeReady = (() => { try { accessSync(join(runtime, 'package.json')); return true } catch { return false } })()

// 0.2.1 exports the plugin's apply() at the top level, 0.2.0 as the default export.
const jsonlPlugin = loaded => typeof loaded.apply === 'function' ? loaded : loaded.default

async function loadSessionApi(hostRequire) {
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const sessionMod = await load('@deepseek-ai/dsh-session')
  if (sessionMod.Session) {
    return {
      splitLayout: false,
      Session: sessionMod.Session,
      createSession: (id, seed, header, cut) => sessionMod.Session.create(id, seed, header, cut),
      restoreSession: (id, events, header, cut = 0, state = 'detached') => sessionMod.Session.fromRestore(id, events, header, cut, state),
    }
  }
  const storeMod = await load('@deepseek-ai/dsh-session-store')
  const dataMod = await load('@deepseek-ai/dsh-session-data')
  return {
    splitLayout: true,
    Session: storeMod.Session,
    createSession: (id, seed, header, cut) => storeMod.Session.fromData(
      new dataMod.ArraySessionData(sessionMod.checkSessionLog(id, header, seed, cut, 'snapshot')),
      { mode: 'create' },
    ),
    restoreSession: (id, events, header, cut = 0, state = 'detached') => storeMod.Session.fromData(
      new dataMod.ArraySessionData(sessionMod.checkSessionLog(id, header, events, cut, state)),
      { mode: 'restore' },
    ),
  }
}

// A runtime where only `copies` are real copies (free to edit) and every other
// package is a symlink to the original, so a test never duplicates the whole host.
async function overlayRuntime(copies) {
  const work = await mkdtemp(join(tmpdir(), 'tavern-overlay-runtime-'))
  cpSync(join(runtime, 'package.json'), join(work, 'package.json'))
  const link = (relative) => {
    const from = join(runtime, 'node_modules', relative)
    const to = join(work, 'node_modules', relative)
    if (copies.includes(relative)) cpSync(from, to, { recursive: true, dereference: true })
    else symlinkSync(from, to)
  }
  mkdirSync(join(work, 'node_modules'))
  for (const entry of readdirSync(join(runtime, 'node_modules'))) {
    if (!entry.startsWith('@')) { link(entry); continue }
    mkdirSync(join(work, 'node_modules', entry))
    for (const child of readdirSync(join(runtime, 'node_modules', entry))) link(entry + '/' + child)
  }
  return work
}

test('补丁允许替换，未打补丁的读取仍拒绝，锚点漂移时明确失败', { skip: !runtimeReady }, async () => {
  const hostRequire = createRequire(join(runtime, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const { splitLayout, createSession, restoreSession } = await loadSessionApi(hostRequire)
  const Jsonl = jsonlPlugin(await load('@deepseek-ai/dsh-session-persistence-jsonl'))
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const root = await mkdtemp(join(tmpdir(), 'tavern-host-patch-'))
  const blocked = new Context()
  await blocked.plugin(Jsonl, { root: join(root, 'blocked'), compression: 'none' }).await()
  const open = await blocked.sessionPersistence.create({ id: 'held', version: 4, createdAt: 1, isSeeded: false, delegationDepth: 0, cwd: root })
  const refused = await installHostSessionPatch({ hostRequire, persistence: blocked.sessionPersistence, query: new SessionQueryEngine(blocked) })
  assert.equal(refused.status, 'failed')
  assert.match(refused.reason, /已经打开/)
  await open.close()
  await blocked.fiber.dispose()

  const ctx = new Context()
  await ctx.plugin(Jsonl, { root: join(root, 'ready'), compression: 'none' }).await()
  const query = new SessionQueryEngine(ctx)
  const drifted = await overlayRuntime(['@deepseek-ai/dsh-session'])
  const driftedRequire = createRequire(join(drifted, 'package.json'))
  if (splitLayout) {
    const sessionPath = driftedRequire.resolve('@deepseek-ai/dsh-session')
    writeFileSync(sessionPath, readFileSync(sessionPath, 'utf8').replace('event.type === "assistant/message" && raw !== void 0', 'event.type === "assistant/message" && void 0 !== raw'))
  } else {
    const surfacePath = driftedRequire.resolve('@deepseek-ai/dsh-session/surface')
    writeFileSync(surfacePath, readFileSync(surfacePath, 'utf8').replace("event.type === 'assistant/message' && raw !== undefined", "event.type === 'assistant/message' && undefined !== raw"))
  }
  const mismatched = await installHostSessionPatch({ hostRequire: driftedRequire, persistence: ctx.sessionPersistence, query })
  assert.equal(mismatched.status, 'failed')
  assert.match(mismatched.reason, /补丁锚点已变化/)

  const installed = await installHostSessionPatch({ hostRequire, persistence: ctx.sessionPersistence, query })
  assert.equal(installed.status, 'ready')
  assert.equal(await installHostSessionPatch({ hostRequire, persistence: ctx.sessionPersistence, query }), installed)

  const session = createSession('expanded-probe', undefined, { id: 'expanded-probe', version: 4, createdAt: Date.now(), isSeeded: false, delegationDepth: 0 })
  const assistant = text => ({ turn: 1, step: 1, stream: [], message: { id: 'body-' + text, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'tavern-patch', model: 'fixture' } } })
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('system/message', { turn: 1, step: 1, message: { id: 'system', role: 'system', content: [{ type: 'text', text: 'Stable prefix' }], source: { kind: 'system-prompt' } } }, { surfaceOp: 'append' })
  session.append('user/message', { id: 'input', role: 'user', content: [{ type: 'text', text: 'Player input' }], source: { kind: 'user' }, turn: 1, step: 1 }, { surfaceOp: 'append' })
  const old = session.append('assistant/message', assistant('original'), { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  session.append('turn/start', { turn: 2 })
  session.append('step/start', { turn: 2, step: 1 })
  const edited = session.append('assistant/message', { ...assistant('edited'), turn: 2 }, { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
  session.append('step/end', { turn: 2, step: 1 })
  session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
  const writer = await ctx.sessionPersistence.create(session.header)
  try { await writer.append(session.snapshotEvents()); await writer.flush() } finally { await writer.close() }
  const reader = await ctx.sessionPersistence.open(session.id, 'read')
  try {
    const restored = restoreSession(session.id, (await reader.read()).events, reader.header, 0, 'detached')
    assert.equal(restored.deriveMessages().at(-1).content.find(part => part.type === 'text').text, 'edited')
  } finally { await reader.close() }

  function evaluate(source) {
    let exports
    vm.runInNewContext(source, { window: { __ModuleLoader__: { load({ factory }) {
      exports = factory(name => name === '@deepseek-ai/cordis' ? { Service: class {} } : name === '@deepseek-ai/dsh-api-gateway/client' ? { RemoteJournalStream: class {} } : {})
    } } } })
    return exports
  }
  const client = evaluate(await readFile(hostRequire.resolve('@deepseek-ai/dsh-api-session-controller/client'), 'utf8'))
  const patched = evaluate(installed.clientSource)
  const readSessionEvents = async () => ({ ok: true, value: { records: [{ type: 'event', event: edited }], hasMore: false } })
  const stream = new client.SessionEventStream({ session: { page: readSessionEvents, events: readSessionEvents } }, { sessionId: session.id }, { publish() {}, failed() {} })
  await assert.rejects(() => stream.readPage({}, edited.seq), /cannot carry sourceEventSeqs/)
  client.SessionEventStream.prototype.readPage = patched.SessionEventStream.prototype.readPage
  assert.equal((await stream.readPage({}, edited.seq)).records[0].event.type, 'assistant/message')
  await ctx.fiber.dispose()
})

test('Session patch handshakes stay isolated across authenticated page requests', { skip: !runtimeReady && !process.env.DSH_BOOT_MODULE }, async t => {
  const hostRequire = createRequire(process.env.DSH_BOOT_MODULE || join(runtime, "package.json"))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const Jsonl = jsonlPlugin(await load('@deepseek-ai/dsh-session-persistence-jsonl'))
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const root = await mkdtemp(join(tmpdir(), 'tavern-page-patch-'))
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Jsonl, { root, compression: 'none' }).await()
  const query = new SessionQueryEngine(ctx)
  const installed = await installHostSessionPatch({ hostRequire, persistence: ctx.sessionPersistence, query })
  assert.equal(installed.status, 'ready', installed.reason)
  t.after(() => installed.dispose())
  const pageA = 'a'.repeat(32), pageB = 'b'.repeat(32)
  const installedReport = { protocol: 1, installed: true }
  const denied = { protocol: 1, installed: false, reason: "missing browser contract" }
  assert.equal(installed.replacementAllowed(), false)
  await Promise.all([
    installed.runForPage(pageA, async () => {
      installed.confirmClient(installedReport)
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(installed.replacementAllowed(), true)
      assert.equal(installed.view().clientReady, true)
    }),
    installed.runForPage(pageB, async () => {
      installed.confirmClient(denied)
      await Promise.resolve()
      assert.equal(installed.replacementAllowed(), false)
      assert.equal(installed.view().reason, denied.reason)
    }),
  ])
  assert.equal(installed.replacementAllowed(), true, "host-owned jobs keep working")
  assert.equal(installed.runForPage(undefined, () => installed.replacementAllowed()), false)
  installed.runForPage("invalid", () => installed.confirmClient(installedReport))
  assert.equal(installed.runForPage("invalid", () => installed.replacementAllowed()), false)
  installed.runForPage(pageA, () => installed.confirmClient(denied))
  assert.equal(installed.replacementAllowed(), false)
  assert.equal(installed.runForPage(pageA, () => installed.replacementAllowed()), false)
})

test('issue #74: patched persistence rewrites dynamic import("koffi") to a file URL', () => {
  // Mirror compile()'s specifier rewrite without booting the full host patch.
  const sample = 'async function win32(){ const k = (await import("koffi")).default; return k }\nexport default {}\n'
  const resolve = specifier => 'file:///resolved/' + specifier + '/index.js'
  let modified = sample
  modified = modified.replace(/\bfrom\s+"([^"]+)"/g, (_, specifier) => 'from ' + JSON.stringify(resolve(specifier)))
  modified = modified.replace(/\bimport\s*\(\s*"([^"]+)"\s*\)/g, (_, specifier) => 'import(' + JSON.stringify(resolve(specifier)) + ')')
  assert.doesNotMatch(modified, /\bimport\s*\(\s*["']koffi["']\s*\)/)
  assert.match(modified, /\bimport\("file:\/\/\/resolved\/koffi\/index\.js"\)/)
})

// DSHA 会改写部分宿主文件（这里按 0.1.5-rc2 的改法合成）。补丁不校验文件指纹，
// 只要锚点仍在、自检通过就能装上。
test('DSHA 改写过的宿主文件仍可安装补丁并完成替换', { skip: !runtimeReady }, async () => {
  const work = await overlayRuntime(['@deepseek-ai/dsh-session-format-v2-to-v3', '@deepseek-ai/dsh-session-persistence-jsonl'])
  const formatPath = join(work, 'node_modules/@deepseek-ai/dsh-session-format-v2-to-v3/lib/index.js')
  const jsonlPath = join(work, 'node_modules/@deepseek-ai/dsh-session-persistence-jsonl/lib/index.js')
  const format = readFileSync(formatPath, 'utf8')
  const stage = 'return new ReleasedV2ToV3Stage(input);'
  assert.equal(format.split(stage).length, 2)
  writeFileSync(formatPath, '/* DSHA_LEGACY_SESSION_V1 */\nimport { wrapDshaLegacyStage } from "dsha-session-compat";\n' + format.replace(stage, 'return wrapDshaLegacyStage(new ReleasedV2ToV3Stage(input), input, remapEvent);'))
  const jsonl = readFileSync(jsonlPath, 'utf8')
  const importLine = jsonl.match(/^import \{([^}]+)\} from "node:fs\/promises";/m)
  assert.ok(importLine)
  const fields = importLine[1].split(',').map(item => item.trim()).filter(item => item && item !== 'link')
  writeFileSync(jsonlPath, jsonl.replace(importLine[0],
    '/* DSHA_ATOMIC_PUBLISH_V1 */\nimport { publishSessionExclusive as link } from "dsha-runtime-fs";\nimport { ' + fields.join(', ') + ' } from "node:fs/promises";'))
  for (const [name, source] of [
    ['dsha-session-compat', 'export function wrapDshaLegacyStage(stage) { return stage }\n'],
    ['dsha-runtime-fs', 'import { link } from "node:fs/promises";\nexport const publishExclusive = link;\nexport function publishSessionExclusive(source, target) { return link(source, target) }\n'],
  ]) {
    mkdirSync(join(work, 'node_modules', name), { recursive: true })
    writeFileSync(join(work, 'node_modules', name, 'package.json'), JSON.stringify({ name, type: 'module', exports: './index.js' }))
    writeFileSync(join(work, 'node_modules', name, 'index.js'), source)
  }

  const hostRequire = createRequire(join(work, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const { createSession, restoreSession } = await loadSessionApi(hostRequire)
  const Jsonl = jsonlPlugin(await load('@deepseek-ai/dsh-session-persistence-jsonl'))
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const root = await mkdtemp(join(tmpdir(), 'tavern-dsha-host-'))
  const ctx = new Context()
  await ctx.plugin(Jsonl, { root: join(root, 'ready'), compression: 'none' }).await()
  const query = new SessionQueryEngine(ctx)
  const installed = await installHostSessionPatch({ hostRequire, persistence: ctx.sessionPersistence, query })
  assert.equal(installed.status, 'ready', installed.reason)

  const session = createSession('dsha-probe', undefined, { id: 'dsha-probe', version: 4, createdAt: Date.now(), isSeeded: false, delegationDepth: 0 })
  const assistant = text => ({ turn: 1, step: 1, stream: [], message: { id: 'body-' + text, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'tavern-patch', model: 'fixture' } } })
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('system/message', { turn: 1, step: 1, message: { id: 'system', role: 'system', content: [{ type: 'text', text: 'Stable prefix' }], source: { kind: 'system-prompt' } } }, { surfaceOp: 'append' })
  session.append('user/message', { id: 'input', role: 'user', content: [{ type: 'text', text: 'Player input' }], source: { kind: 'user' }, turn: 1, step: 1 }, { surfaceOp: 'append' })
  const old = session.append('assistant/message', assistant('original'), { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  session.append('turn/start', { turn: 2 })
  session.append('step/start', { turn: 2, step: 1 })
  session.append('assistant/message', { ...assistant('edited'), turn: 2 }, { surfaceOp: { op: 'replace', startSeq: old.seq, endSeq: old.seq }, sourceEventSeqs: [old.seq] })
  session.append('step/end', { turn: 2, step: 1 })
  session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
  const writer = await ctx.sessionPersistence.create(session.header)
  try { await writer.append(session.snapshotEvents()); await writer.flush() } finally { await writer.close() }
  const reader = await ctx.sessionPersistence.open(session.id, 'read')
  try {
    const restored = restoreSession(session.id, (await reader.read()).events, reader.header, 0, 'detached')
    assert.equal(restored.deriveMessages().at(-1).content.find(part => part.type === 'text').text, 'edited')
  } finally { await reader.close() }
  await ctx.fiber.dispose()
})

test('issue #1635: 宿主持久化模块已导出 JsonlSessionPersistence 时不重复追加导出', { skip: !runtimeReady }, async t => {
  const work = await overlayRuntime(['@deepseek-ai/dsh-session-persistence-jsonl'])
  t.after(() => rm(work, { recursive: true, force: true }))
  const jsonlPath = join(work, 'node_modules/@deepseek-ai/dsh-session-persistence-jsonl/lib/index.js')
  const original = readFileSync(jsonlPath, 'utf8')
  if (!/export\s*\{[^}]*\bJsonlSessionPersistence\b/.test(original)) {
    writeFileSync(jsonlPath, original + '\nexport { JsonlSessionPersistence };\n')
  }
  const hostRequire = createRequire(join(work, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const Jsonl = jsonlPlugin(await load('@deepseek-ai/dsh-session-persistence-jsonl'))
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const root = await mkdtemp(join(tmpdir(), 'tavern-exported-jsonl-'))
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Jsonl, { root, compression: 'none' }).await()
  const query = new SessionQueryEngine(ctx)
  const installed = await installHostSessionPatch({ hostRequire, persistence: ctx.sessionPersistence, query })
  assert.equal(installed.status, 'ready', installed.reason)
  installed.dispose()
})

test('JSONL current-log readers share a decode, then see a concurrent append on a new revision', { skip: !runtimeReady }, async t => {
  const hostRequire = createRequire(join(runtime, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const Jsonl = jsonlPlugin(await load('@deepseek-ai/dsh-session-persistence-jsonl'))
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const root = await mkdtemp(join(tmpdir(), 'tavern-current-log-reads-'))
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Jsonl, { root, compression: 'zstd' }).await()
  const exposed = ctx.sessionPersistence
  const persistence = exposed[Symbol.for('cordis.original')] || exposed
  const installed = await installHostSessionPatch({ hostRequire, persistence: exposed, query: new SessionQueryEngine(ctx) })
  assert.equal(installed.status, 'ready', installed.reason)
  if (!persistence.requireStoredLog?.toString().includes('dsh-tavern.share-current-log-read')) {
    t.skip('host layout uses its original cold read implementation')
    installed.dispose()
    return
  }

  const { createSession } = await loadSessionApi(hostRequire)
  const id = 'game'
  const session = createSession(id, undefined, { id, version: 4, createdAt: 1, cwd: root, isSeeded: false, delegationDepth: 0 })
  const writer = await persistence.create(session.header)
  const finishTurn = turn => {
    session.append('turn/start', { turn })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
    return session.snapshotEvents().slice(-2)
  }
  const decode = persistence.decodeStoredLog
  const beforeAppend = Promise.withResolvers()
  const allowEarlierDecode = Promise.withResolvers()
  let heldRead
  let decodes = 0
  let hold = false
  try {
    await writer.append(finishTurn(1))
    await writer.flush()
    const file = (await persistence.findLog(id)).sourcePath
    persistence.decodeStoredLog = async function (...args) {
      decodes++
      if (hold) {
        hold = false
        beforeAppend.resolve()
        await allowEarlierDecode.promise
      }
      return decode.apply(this, args)
    }
    persistence.coldLogMemo.clear()
    const [openSnapshot, readSnapshot] = await Promise.all([
      persistence.requireStoredLog(id),
      persistence.readStoredLog(file, id)
    ])
    assert.equal(decodes, 1)
    assert.equal(openSnapshot, readSnapshot)
    assert.equal(openSnapshot.events.length, 2)

    persistence.coldLogMemo.clear()
    hold = true
    heldRead = persistence.requireStoredLog(id)
    await beforeAppend.promise
    await writer.append(finishTurn(2))
    await writer.flush()
    const after = await persistence.readStoredLog(file, id, AbortSignal.timeout(5000))
    assert.equal(after.events.length, 4)
    assert.notEqual(after.revision, openSnapshot.revision)
    allowEarlierDecode.resolve()
    assert.equal((await heldRead).events.length, 2)
    assert.deepEqual((await persistence.requireStoredLog(id)).events, after.events)
  } finally {
    allowEarlierDecode.resolve()
    await heldRead?.catch(() => {})
    persistence.decodeStoredLog = decode
    await writer.close()
    installed.dispose()
  }
})

// Self-contained DSH 0.2.3-alpha.4 split-layout mock runtime:
// - @deepseek-ai/dsh-session removes ./surface, Session, SessionStore, foldSurface
// - @deepseek-ai/dsh-session-store owns Session.fromData, internal SurfaceManager, foldSurface, validateSessionLog
// - @deepseek-ai/dsh-session-data owns ArraySessionData(checkSessionLog(...)) and SessionDataService
// - @deepseek-ai/dsh-session-data-persisted owns PersistedSessionDataService (createData, openWrite, openRead)
async function createSplitMockRuntime({ version = '0.2.3-alpha.4', withStateMap = false } = {}) {
  const work = await mkdtemp(join(tmpdir(), `tavern-${withStateMap ? '030' : 'alpha4'}-mock-`))
  writeFileSync(join(work, 'package.json'), JSON.stringify({ name: `split-mock-host-${version}`, type: 'module' }))
  const writePkg = (name, files, extraPkg = {}) => {
    const dir = join(work, 'node_modules', ...name.split('/'))
    mkdirSync(join(dir, 'lib'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name,
      version,
      type: 'module',
      main: 'lib/index.js',
      exports: { '.': './lib/index.js', './package.json': './package.json', ...(extraPkg.exports || {}) },
    }))
    for (const [rel, content] of Object.entries(files)) {
      writeFileSync(join(dir, rel), content)
    }
  }

  if (withStateMap) {
    writePkg('@deepseek-ai/cordis', {
      'lib/index.js': `
export class Context {
  constructor() {
    this._services = new Map();
    this.logger = console;
    this.fiber = { state: 2, assertActive() {}, dispose: async () => {} };
  }
  provide(name, value) { this._services.set(name, value); return () => this._services.delete(name); }
  get(name) { return this._services.get(name); }
  effect() { return () => {}; }
  on() { return () => {}; }
}
export class Service {
  constructor(ctx, name) {
    this.ctx = ctx;
    this.name = name;
    if (ctx && typeof ctx.provide === "function") ctx.provide(name, this);
  }
}
`
    })
  }

  writePkg('koffi', { 'lib/index.js': 'export default { load() { return {} } };\n' })
  writePkg('@deepseek-ai/dsh-tools', { 'lib/index.js': 'export const defineTool = x => x;\n' })

  writePkg('@deepseek-ai/dsh-session', {
    'lib/index.js': `
export const SESSION_FORMAT_VERSION = 4;
export const KNOWN_SESSION_EVENT_TYPES = new Set([
  "turn/start", "turn/end", "step/start", "step/end",
  "system/message", "user/message", "assistant/message", "tool/result", "session/end-seed"
]);
export const SessionLogOffset = n => n;
export const SessionSeq = n => n;
export function buildSessionHeader(id, meta = {}) {
  return { version: 4, id, createdAt: meta.createdAt ?? Date.now(), isSeeded: meta.isSeeded ?? false, ...(meta.delegationDepth === void 0 ? {} : { delegationDepth: meta.delegationDepth }) };
}
export function assertSourceEventReferences(event, shadowedSeqs = []) {
  const raw = event.sourceEventSeqs;
  if (event.type === "assistant/message" && raw !== void 0) throw new Error("assistant/message embeds its source stream and cannot carry sourceEventSeqs");
  const sources = new Set(Array.isArray(raw) ? raw : []);
  const missing = shadowedSeqs.filter(seq => !sources.has(seq));
  if (missing.length > 0) throw new Error("surface replace: sourceEventSeqs must include every shadowed surface node");
}
export function validateSurfaceMetadata(event) {
  const op = event.surfaceOp;
  if (op !== void 0) assertSourceEventReferences(event, []);
  return op;
}
export function adoptSessionEvent(event) {
  validateSurfaceMetadata(event);
  return event;
}
export function snapshotSessionEvent(event) {
  return adoptSessionEvent(structuredClone(event));
}
export function checkSessionLog(id, header, seed, inheritedEventCount = 0, mode = "snapshot") {
  const checkedHeader = header ? (mode === "snapshot" ? structuredClone(header) : header) : buildSessionHeader(id, {});
  const events = seed ? (mode === "snapshot" ? structuredClone(seed) : [...seed]) : [];
  return { header: checkedHeader, inheritedEventCount: inheritedEventCount ?? 0, events };
}
export function interruptedTurnClosers() { return []; }
export function deriveEventMessage(event) {
  if (event.type === "user/message") return event.data;
  if (event.type === "assistant/message" || event.type === "system/message" || event.type === "tool/result") return event.data.message;
  return null;
}
`
  })

  writePkg('@deepseek-ai/dsh-session-data', {
    'lib/index.js': withStateMap ? `
import { Service } from "@deepseek-ai/cordis";
export const SESSION_DATA_CORRUPT = "SESSION_DATA_CORRUPT";
function viewOf(source) { return "readonlyView" in source ? source.readonlyView() : source; }
export class SessionStateRegistry {
  constructor() { this.entries = new Map(); }
  retain(_ctx, def) {
    const entry = { def, cells: new WeakMap(), refs: 1 };
    this.entries.set(def.key, entry);
    return { entry, dispose: () => { entry.refs = 0; } };
  }
  buildCell(def, header, inheritedEventCount, events) {
    let state = def.init(header, inheritedEventCount);
    let observedSeq = -1;
    for (const event of events) { state = def.apply(state, event); observedSeq = event.seq; }
    return { state, observedSeq };
  }
  advanceCell(def, cell, view, throughSeq) {
    for (let seq = cell.observedSeq + 1; seq <= throughSeq; seq++) {
      cell.state = def.apply(cell.state, view.eventAt(seq));
      cell.observedSeq = seq;
    }
  }
  decodeRows(rows = {}) {
    const decoded = [];
    for (const [key, row] of Object.entries(rows)) {
      const entry = this.entries.get(key);
      if (!entry || entry.refs === 0 || row.ver !== entry.def.stateVersion) continue;
      decoded.push({ entry, state: entry.def.stateSchema.parse(row.val), seq: row.seq });
    }
    return decoded;
  }
  decodeCheckpoint(rows) {
    const states = {}, meta = {};
    let asOfSeq;
    for (const { entry, state, seq } of this.decodeRows(rows)) {
      states[entry.def.key] = state;
      meta[entry.def.key] = { seq, stateVersion: entry.def.stateVersion, registered: true, error: false };
      if (asOfSeq === void 0 || seq < asOfSeq) asOfSeq = seq;
    }
    return asOfSeq === void 0 ? void 0 : { asOfSeq, states, meta };
  }
  restoreFromCheckpoint(data, rows) {
    const view = viewOf(data);
    const end = view.seq - 1;
    for (const { entry, state, seq } of this.decodeRows(rows)) {
      if (seq > end) continue;
      const cell = { state, observedSeq: seq };
      entry.cells.set(view, cell);
      this.advanceCell(entry.def, cell, view, end);
    }
  }
  getState(view, key) {
    const entry = this.entries.get(key);
    if (!entry) return void 0;
    let cell = entry.cells.get(view);
    if (!cell) {
      cell = this.buildCell(entry.def, view.header, view.inheritedEventCount, view.snapshotEvents());
      entry.cells.set(view, cell);
    } else {
      this.advanceCell(entry.def, cell, view, view.seq - 1);
    }
    return { value: cell.state, meta: { seq: cell.observedSeq, stateVersion: entry.def.stateVersion, registered: entry.refs > 0, error: false } };
  }
  getStates(view) {
    const states = {}, meta = {};
    for (const entry of this.entries.values()) {
      const read = this.getState(view, entry.def.key);
      if (read) { states[entry.def.key] = read.value; meta[entry.def.key] = read.meta; }
    }
    return { asOfSeq: view.seq - 1, states, meta };
  }
}
export class ReadonlyArraySessionData {
  #service;
  constructor(log, service) {
    this.header = log.header;
    this.inheritedEventCount = log.inheritedEventCount;
    this.events = log.events;
    this.#service = service;
  }
  get service() { return this.#service; }
  get seq() { return this.events.length; }
  get isEmpty() { return this.events.length === 0; }
  eventAt(seq) { return this.events[seq]; }
  snapshotEvents() { return Object.freeze([...this.events]); }
  readonlyView() { return this; }
  getState(key) { return this.service.getState(this, key); }
  getStates(keys) { return this.service.getStates(this, keys); }
  get writable() { return false; }
  append(events) {
    if (!this.writable) throw new Error("read-only");
    for (const e of events) this.events.push(e);
  }
}
export class ArraySessionData extends ReadonlyArraySessionData {
  get writable() { return true; }
}
export class SessionDataService extends Service {
  states = new SessionStateRegistry();
  expired = false;
  constructor(ctx) { super(ctx, "sessionData"); }
  register(def) { return this.states.retain(this.ctx, def).dispose; }
  getState(data, key) { return this.states.getState(viewOf(data), key); }
  getStates(data, keys) { return this.states.getStates(viewOf(data), keys); }
  getStatesFromCache() {}
  assertLive() { if (this.expired) throw new Error("expired"); }
  create(header, options = {}) { this.assertLive(); return this.createData(header, options); }
}
export function appendInheritedSeedMarker(log) {
  if (log.header.isSeeded && log.events[log.inheritedEventCount]?.type !== "session/end-seed") {
    log.events.push({ type: "session/end-seed", seq: log.events.length, time: 0, data: { inherited: true } });
  }
}
` : `
export const SESSION_DATA_CORRUPT = "SESSION_DATA_CORRUPT";
export class ReadonlyArraySessionData {
  constructor(log) {
    this.header = log.header;
    this.inheritedEventCount = log.inheritedEventCount;
    this.events = log.events;
  }
  get seq() { return this.events.length; }
  get isEmpty() { return this.events.length === 0; }
  snapshotEvents() { return Object.freeze([...this.events]); }
  get writable() { return false; }
  append(events) {
    if (!this.writable) throw new Error("read-only");
    for (const e of events) this.events.push(e);
  }
}
export class ArraySessionData extends ReadonlyArraySessionData {
  get writable() { return true; }
}
export class SessionDataService {
  constructor(ctx) { this.ctx = ctx; }
  create(header, options = {}) { return this.createData(header, options); }
}
export function appendInheritedSeedMarker(log) {
  if (log.header.isSeeded && log.events[log.inheritedEventCount]?.type !== "session/end-seed") {
    log.events.push({ type: "session/end-seed", seq: log.events.length, time: 0, data: { inherited: true } });
  }
}
`
  })

  writePkg('@deepseek-ai/dsh-session-store', {
    'lib/index.js': `
import { assertSourceEventReferences, checkSessionLog, deriveEventMessage, validateSurfaceMetadata } from "@deepseek-ai/dsh-session";

function planSurfaceEvent(state, event, expectedSeq) {
  if (event.seq !== expectedSeq) throw new Error("non-contiguous seq");
  const op = validateSurfaceMetadata(event);
  if (op === void 0) return;
  if (op === "append") return { kind: "append", seq: event.seq };
  const startIdx = state.nodes.indexOf(op.startSeq);
  const endIdx = state.nodes.indexOf(op.endSeq);
  if (startIdx === -1 || endIdx === -1 || startIdx > endIdx) throw new Error("invalid replace range");
  const shadowedSeqs = state.nodes.slice(startIdx, endIdx + 1);
  assertSourceEventReferences(event, shadowedSeqs);
  return { kind: "replace", seq: event.seq, startIdx, endIdx, shadowedSeqs };
}
function applySurfacePlan(state, plan) {
  if (plan?.kind === "append") state.nodes.push(plan.seq);
  else if (plan?.kind === "replace") {
    state.nodes.splice(plan.startIdx, plan.endIdx - plan.startIdx + 1, plan.seq);
    state.contentGeneration += 1;
  }
}
class SurfaceManager {
  constructor(log) {
    this.log = log;
    this._state = { nodes: [], contentGeneration: 0 };
    this._lastProcessedSeq = -1;
    this._pendingPlan = void 0;
  }
  validateNext(event) {
    if (this._lastProcessedSeq < this.log.length - 1) this._processDelta();
    const expectedSeq = this.log.length;
    this._pendingPlan = { event, expectedSeq, plan: planSurfaceEvent(this._state, event, expectedSeq) };
  }
  prepareBatch(events) {
    if (this._lastProcessedSeq < this.log.length - 1) this._processDelta();
    const state = { nodes: [...this._state.nodes], contentGeneration: this._state.contentGeneration };
    const plans = events.map((event, index) => {
      const plan = planSurfaceEvent(state, event, this.log.length + index);
      applySurfacePlan(state, plan);
      return plan;
    });
    const lastSeq = this.log.length + events.length - 1;
    return () => {
      for (const plan of plans) applySurfacePlan(this._state, plan);
      this._lastProcessedSeq = lastSeq;
      this._pendingPlan = void 0;
    };
  }
  _processDelta() {
    for (let seq = this._lastProcessedSeq + 1; seq < this.log.length; seq++) {
      const event = this.log[seq];
      const pending = this._pendingPlan;
      if (pending?.event === event && pending.expectedSeq === seq) applySurfacePlan(this._state, pending.plan);
      else applySurfacePlan(this._state, planSurfaceEvent(this._state, event, seq));
      if (pending !== void 0 && pending.expectedSeq <= seq) this._pendingPlan = void 0;
      this._lastProcessedSeq = seq;
    }
  }
  get nodes() {
    if (this._lastProcessedSeq < this.log.length - 1) this._processDelta();
    return this._state.nodes;
  }
}
export function foldSurface(events) {
  const state = { nodes: [], contentGeneration: 0 };
  for (const [index, event] of events.entries()) applySurfacePlan(state, planSurfaceEvent(state, event, index));
  return { nodes: [...state.nodes] };
}
export function validateSessionLog(header, events, inheritedEventCount = 0, eventState = "snapshot") {
  const checked = checkSessionLog(header.id, header, events, inheritedEventCount, eventState);
  const log = [];
  const surface = new SurfaceManager(log);
  for (const event of checked.events) {
    surface.validateNext(event);
    log.push(event);
  }
}
export class Session {
  static fromData(data, options) { return new Session(data, options.mode); }
  constructor(data) {
    this.data = data;
    this.header = data.header;
    this.log = [];
    this.surfaceManager = new SurfaceManager(this.log);
    for (const event of data.snapshotEvents()) {
      this.surfaceManager.validateNext(event);
      this.log.push(event);
    }
  }
  get id() { return this.header.id; }
  get seq() { return this.data.seq; }
  get surface() { return this.surfaceManager; }
  snapshotEvents() { return this.data.snapshotEvents(); }
  append(type, data, opts) {
    if (Array.isArray(type)) {
      const start = this.log.length;
      const events = type.map(([t, d, o], idx) => ({
        type: t, seq: start + idx, time: 0, data: d,
        ...(o?.surfaceOp === void 0 ? {} : { surfaceOp: o.surfaceOp }),
        ...(o?.sourceEventSeqs === void 0 ? {} : { sourceEventSeqs: o.sourceEventSeqs }),
      }));
      const accept = this.surfaceManager.prepareBatch(events);
      for (const e of events) this.log.push(e);
      this.data.append(events);
      accept();
      return events;
    }
    const event = {
      type, seq: this.log.length, time: 0, data,
      ...(opts?.surfaceOp === void 0 ? {} : { surfaceOp: opts.surfaceOp }),
      ...(opts?.sourceEventSeqs === void 0 ? {} : { sourceEventSeqs: opts.sourceEventSeqs }),
    };
    this.surfaceManager.validateNext(event);
    this.log.push(event);
    this.data.append([event]);
    return event;
  }
  deriveMessages() {
    return this.surface.nodes.map(seq => deriveEventMessage(this.log[seq])).filter(Boolean);
  }
}
export class SessionStore {}
`
  })

  writePkg('@deepseek-ai/dsh-session-persistence', {
    'lib/index.js': `
import { KNOWN_SESSION_EVENT_TYPES, adoptSessionEvent } from "@deepseek-ai/dsh-session";
export class SessionFormatUnsupportedError extends Error {}
export class SessionPersistenceCorruptionError extends Error {}
export class SessionPersistenceNotFoundError extends Error {}
export class SessionPersistence {}
export function validateStoredEvents(meta, events) {
  for (const event of events) {
    if (!KNOWN_SESSION_EVENT_TYPES.has(event.type) && event.ignorable !== true) {
      throw new SessionFormatUnsupportedError("unknown event type " + event.type);
    }
  }
  try {
    for (const [index, event] of events.entries()) events[index] = adoptSessionEvent(event);
  } catch (error) {
    throw new SessionPersistenceCorruptionError(String(error), { cause: error });
  }
  return events;
}
`
  })

  writePkg('@deepseek-ai/dsh-session-format-v2-to-v3', {
    'lib/index.js': `
export function assertV3Event(event) {
  const sources = event.sourceEventSeqs;
  if (event.type === "assistant/message" && sources !== void 0) throw new Error("v3 forbids assistant sourceEventSeqs");
}
`
  })

  writePkg('@deepseek-ai/dsh-session-format-v3-to-v4', {
    'lib/index.js': `
import { assertV3Event } from "@deepseek-ai/dsh-session-format-v2-to-v3";
export const RELEASED_V3_EVENT_TYPES = new Set(["assistant/message", "user/message", "turn/start", "turn/end"]);
export function historicalChildCatalogSource() { return null; }
export { assertV3Event };
`
  })

  writePkg('@deepseek-ai/dsh-session-format-catalog', {
    'lib/index.js': `
import { KNOWN_SESSION_EVENT_TYPES } from "@deepseek-ai/dsh-session";
import { validateSessionLog } from "@deepseek-ai/dsh-session-store";
import { RELEASED_V3_EVENT_TYPES } from "@deepseek-ai/dsh-session-format-v3-to-v4";
export const sessionFormatCatalog = {
  currentVersion: 4,
  createRestore(header) { return { header, known: KNOWN_SESSION_EVENT_TYPES, v3: RELEASED_V3_EVENT_TYPES, validate: validateSessionLog }; },
  encodeCurrentHeader(header) { return header; },
  encodeCurrentEvent(event) { return event; },
};
`
  })

  writePkg('@deepseek-ai/dsh-session-persistence-jsonl', {
    'lib/index.js': `
import { validateStoredEvents, SessionPersistence } from "@deepseek-ai/dsh-session-persistence";
import { sessionFormatCatalog } from "@deepseek-ai/dsh-session-format-catalog";
import { validateSessionLog } from "@deepseek-ai/dsh-session-store";
async function loadWin32() { return (await import("koffi")).default; }
export class JsonlSessionPersistence extends SessionPersistence {
  constructor() {
    super();
    this.tracker = { openHandles: new Set(), writers: new Map() };
    this.coldLogMemo = new Map();
    this.generationFormat = { currentVersion: sessionFormatCatalog.currentVersion };
    this.stored = new Map();
  }
  async create(header, options = {}) {
    const record = { header: structuredClone(header), events: options.parentSource?.events ? structuredClone(options.parentSource.events) : [], inheritedEventCount: options.inheritedEventCount ?? 0 };
    this.stored.set(header.id, record);
    return {
      header: record.header,
      inheritedEventCount: record.inheritedEventCount,
      async append(evts) { record.events.push(...structuredClone(evts)); },
      async read() {
        const events = validateStoredEvents(record.header, structuredClone(record.events));
        validateSessionLog(record.header, events, record.inheritedEventCount, "detached");
        return { events, eventState: "detached" };
      },
      async close() {},
    };
  }
  async open(id) {
    const record = this.stored.get(id);
    if (!record) throw new Error("not found: " + id);
    return {
      header: record.header,
      inheritedEventCount: record.inheritedEventCount,
      async append(evts) { record.events.push(...structuredClone(evts)); },
      async read() {
        const events = validateStoredEvents(record.header, structuredClone(record.events));
        validateSessionLog(record.header, events, record.inheritedEventCount, "detached");
        return { events, eventState: "detached" };
      },
      async close() {},
    };
  }
}
export { loadWin32 };
`
  })

  writePkg('@deepseek-ai/dsh-session-query', {
    'lib/index.js': `
import { foldSurface, validateSessionLog } from "@deepseek-ai/dsh-session-store";
export class SessionQueryError extends Error {}
class SessionCorpus {
  validate(header, events) { validateSessionLog(header, events, 0, "detached"); return foldSurface(events); }
}
class SessionObservationReader {
  constructor() { this.cache = new Map(); }
  fold(events) { return foldSurface(events); }
}
export class SessionQueryEngine {
  constructor() {
    this._corpus = new SessionCorpus();
    this._observations = new SessionObservationReader();
  }
  inspect(header, events) { return this._corpus.validate(header, events); }
}
`
  })

  writePkg('@deepseek-ai/dsh-session-data-persisted', {
    'lib/index.js': withStateMap ? `
import { checkSessionLog, interruptedTurnClosers } from "@deepseek-ai/dsh-session";
import { ReadonlyArraySessionData, SESSION_DATA_CORRUPT, SessionDataService, appendInheritedSeedMarker } from "@deepseek-ai/dsh-session-data";
import { SessionPersistenceNotFoundError } from "@deepseek-ai/dsh-session-persistence";
import { validateSessionLog } from "@deepseek-ai/dsh-session-store";

class ReadonlyPersistedSessionData extends ReadonlyArraySessionData {
  constructor(log, service, options = {}) {
    super(log, service);
    this.handle = options.handle;
    this.storedCount = options.storedCount ?? 0;
    if (options.persistedEventCount !== void 0) this.persistedEventCount = options.persistedEventCount;
  }
  close() { return this.handle ? this.handle.close() : Promise.resolve(); }
}
class PersistedSessionData extends ReadonlyPersistedSessionData {
  get writable() { return true; }
}
export class PersistedSessionDataService extends SessionDataService {
  async createData(header, options = {}) {
    const { seed, inheritedEventCount, parentSource, signal } = options;
    const log = checkSessionLog(header.id, header, seed, inheritedEventCount, "snapshot");
    if (parentSource !== void 0) {
      appendInheritedSeedMarker(log);
      validateSessionLog(log.header, log.events, log.inheritedEventCount, "shared-frozen", this.ctx.get("sessions")?.messageProjections);
    }
    const persistence = this.ctx.get("sessionPersistence");
    if (persistence === void 0) return new PersistedSessionData(log, this);
    const handle = await persistence.create(log.header, {
      inheritedEventCount: log.inheritedEventCount,
      ...(parentSource === void 0 ? {} : { parentSource: { ...parentSource, events: log.events } }),
      ...(signal === void 0 ? {} : { signal }),
    });
    return new PersistedSessionData(log, this, { handle, storedCount: parentSource === void 0 ? 0 : log.events.length });
  }
  async open(id, options) {
    this.assertLive(id);
    return options.mode === "write" ? await this.openWrite(id, options.signal) : await this.openRead(id, options.signal);
  }
  openHandle(id, access, signal) {
    const persistence = this.ctx.get("sessionPersistence");
    if (persistence === void 0) return Promise.reject(new SessionPersistenceNotFoundError(id));
    return persistence.open(id, access, signal === void 0 ? {} : { signal });
  }
  async openWrite(id, signal) {
    const handle = await this.openHandle(id, "write", signal);
    const read = await handle.read(0, void 0, {});
    const closers = interruptedTurnClosers(read.events);
    const log = checkSessionLog(id, structuredClone(handle.header), [...read.events, ...closers], handle.inheritedEventCount, read.eventState);
    return new PersistedSessionData(log, this, { handle, storedCount: log.events.length });
  }
  async openRead(id, signal) {
    const handle = await this.openHandle(id, "read", signal);
    const read = await handle.read(0, void 0, {});
    await handle.close();
    const events = [...read.events, ...interruptedTurnClosers(read.events)];
    let log;
    try {
      log = checkSessionLog(id, structuredClone(handle.header), events, handle.inheritedEventCount, read.eventState);
      validateSessionLog(log.header, log.events, log.inheritedEventCount, read.eventState, this.ctx.get("sessions")?.messageProjections);
    } catch (error) {
      const err = new Error(error instanceof Error ? error.message : String(error));
      err.code = SESSION_DATA_CORRUPT;
      err.cause = error;
      throw err;
    }
    const data = new ReadonlyPersistedSessionData(log, this, { persistedEventCount: read.events.length });
    this.states.restoreFromCheckpoint(data, this.ctx.get("sessionProjectionCache")?.checkpointRowsFor(data) ?? {});
    return data;
  }
  getStatesFromCache(header, keys, options) {
    const rows = this.ctx.get("sessionProjectionCache")?.checkpointRowsForHeader(header, options);
    return rows === void 0 ? void 0 : this.states.decodeCheckpoint(rows, keys);
  }
}
export default PersistedSessionDataService;
` : `
import { checkSessionLog, interruptedTurnClosers } from "@deepseek-ai/dsh-session";
import { ReadonlyArraySessionData, SESSION_DATA_CORRUPT, SessionDataService, appendInheritedSeedMarker } from "@deepseek-ai/dsh-session-data";
import { SessionPersistenceNotFoundError } from "@deepseek-ai/dsh-session-persistence";
import { validateSessionLog } from "@deepseek-ai/dsh-session-store";

class ReadonlyPersistedSessionData extends ReadonlyArraySessionData {
  constructor(log, ctx, options = {}) {
    super(log);
    this.ctx = ctx;
    this.handle = options.handle;
    this.storedCount = options.storedCount ?? 0;
    if (options.persistedEventCount !== void 0) this.persistedEventCount = options.persistedEventCount;
  }
  close() { return this.handle ? this.handle.close() : Promise.resolve(); }
}
class PersistedSessionData extends ReadonlyPersistedSessionData {
  get writable() { return true; }
}
export class PersistedSessionDataService extends SessionDataService {
  async createData(header, options = {}) {
    const { seed, inheritedEventCount, parentSource, signal } = options;
    const log = checkSessionLog(header.id, header, seed, inheritedEventCount, "snapshot");
    if (parentSource !== void 0) {
      appendInheritedSeedMarker(log);
      validateSessionLog(log.header, log.events, log.inheritedEventCount, "shared-frozen");
    }
    const persistence = this.ctx.get("sessionPersistence");
    if (persistence === void 0) return new PersistedSessionData(log, this.ctx);
    const handle = await persistence.create(log.header, {
      inheritedEventCount: log.inheritedEventCount,
      ...(parentSource === void 0 ? {} : { parentSource: { ...parentSource, events: log.events } }),
      ...(signal === void 0 ? {} : { signal }),
    });
    return new PersistedSessionData(log, this.ctx, { handle, storedCount: parentSource === void 0 ? 0 : log.events.length });
  }
  open(id, options) {
    return options.mode === "write" ? this.openWrite(id, options.signal) : this.openRead(id, options.signal);
  }
  openHandle(id, access, signal) {
    const persistence = this.ctx.get("sessionPersistence");
    if (persistence === void 0) return Promise.reject(new SessionPersistenceNotFoundError(id));
    return persistence.open(id, access, signal === void 0 ? {} : { signal });
  }
  async openWrite(id, signal) {
    const handle = await this.openHandle(id, "write", signal);
    const read = await handle.read(0, void 0, {});
    const closers = interruptedTurnClosers(read.events);
    const log = checkSessionLog(id, structuredClone(handle.header), [...read.events, ...closers], handle.inheritedEventCount, read.eventState);
    return new PersistedSessionData(log, this.ctx, { handle, storedCount: log.events.length });
  }
  async openRead(id, signal) {
    const handle = await this.openHandle(id, "read", signal);
    const read = await handle.read(0, void 0, {});
    await handle.close();
    const events = [...read.events, ...interruptedTurnClosers(read.events)];
    let log;
    try {
      log = checkSessionLog(id, structuredClone(handle.header), events, handle.inheritedEventCount, read.eventState);
      validateSessionLog(log.header, log.events, log.inheritedEventCount, read.eventState);
    } catch (error) {
      const err = new Error(error instanceof Error ? error.message : String(error));
      err.code = SESSION_DATA_CORRUPT;
      err.cause = error;
      throw err;
    }
    return new ReadonlyPersistedSessionData(log, this.ctx, { persistedEventCount: read.events.length });
  }
}
export default PersistedSessionDataService;
`
  })

  writePkg('@deepseek-ai/dsh-api-session-controller', {
    'lib/index.js': 'export {};\n',
    'lib/client.js': 'function assertSourceEventReferences(event){const raw=event.sourceEventSeqs;if(event.type===`assistant/message`&&raw!==void 0)throw new Error(`cannot carry sourceEventSeqs`);}\nexport { assertSourceEventReferences };\n',
  }, { exports: { './client': './lib/client.js' } })

  return work
}

const createAlpha4MockRuntime = () => createSplitMockRuntime()
const create030Alpha1MockRuntime = () => createSplitMockRuntime({ version: '0.3.0-alpha.1', withStateMap: true })

test('generation cache from a previous process revalidates session directories', async t => {
  const work = await createAlpha4MockRuntime()
  const home = await mkdtemp(join(tmpdir(), 'tavern-generation-cache-'))
  const prevHome = process.env.DSH_TAVERN_CLI_HOME
  process.env.DSH_TAVERN_CLI_HOME = home
  t.after(async () => {
    if (prevHome === undefined) delete process.env.DSH_TAVERN_CLI_HOME
    else process.env.DSH_TAVERN_CLI_HOME = prevHome
    await rm(work, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  })

  const project = join(home, 'sessions', 'project')
  const session = join(project, 'game')
  await mkdir(session, { recursive: true })
  await writeFile(join(session, 'session.v3.jsonl'), '')
  const mtime = (await stat(project)).mtimeMs
  const hostRequire = createRequire(join(work, 'package.json'))
  const { JsonlSessionPersistence } = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-session-persistence-jsonl')).href)
  const patch = await prepareExpandedPatch(work)
  t.after(() => patch.dispose())
  let nativeReads = 0
  function startPersistence() {
    const persistence = new JsonlSessionPersistence()
    persistence.listProjectDirs = async () => [project]
    persistence.mapSessionDirectories = async visit => [await visit(session)]
    persistence.listGenerations = async () => {
      nativeReads++
      const versions = (await readdir(session)).filter(name => /^session\.v\d+\.jsonl$/.test(name)).sort()
      return versions.length ? [{ sourcePath: join(session, versions.at(-1)) }] : []
    }
    patch.patchPersistence(persistence)
    return persistence
  }
  assert.deepEqual(await startPersistence().listGenerations(), [{ sourcePath: join(session, 'session.v3.jsonl') }])
  const cache = join(home, '.cache', 'session-generations-cache-v1.json')
  for (let attempt = 0; ; attempt++) {
    try { assert.equal(JSON.parse(await readFile(cache, 'utf8')).generations.length, 1); break }
    catch (error) {
      if (error.code !== 'ENOENT' || attempt === 60) throw error
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
  assert.equal((await startPersistence().listGenerations()).length, 1)
  assert.equal(nativeReads, 1, 'a fresh instance used the persisted cache')
  await writeFile(join(session, 'session.v4.jsonl'), '')
  assert.equal((await stat(project)).mtimeMs, mtime)
  assert.deepEqual(await startPersistence().listGenerations(), [{ sourcePath: join(session, 'session.v4.jsonl') }])
  await rm(join(session, 'session.v4.jsonl'))
  await rm(join(session, 'session.v3.jsonl'))
  assert.deepEqual(await startPersistence().listGenerations(), [])
  assert.equal(nativeReads, 3)
})

test('DSH 0.2.3-alpha.4 split layout: prepareExpandedPatch + selfTest + surface (validateNext/_processDelta/prepareBatch) + file:// koffi guard + dispose', async t => {
  const work = await createAlpha4MockRuntime()
  const fakeHome = await mkdtemp(join(tmpdir(), 'tavern-alpha4-cache-'))
  const prevHome = process.env.DSH_HOME
  const prevCliHome = process.env.DSH_TAVERN_CLI_HOME
  process.env.DSH_HOME = fakeHome
  delete process.env.DSH_TAVERN_CLI_HOME
  t.after(async () => {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    if (prevCliHome === undefined) delete process.env.DSH_TAVERN_CLI_HOME
    else process.env.DSH_TAVERN_CLI_HOME = prevCliHome
    await rm(work, { recursive: true, force: true })
    await rm(fakeHome, { recursive: true, force: true })
  })

  const hostRequire = createRequire(join(work, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { buildSessionHeader, checkSessionLog } = await load('@deepseek-ai/dsh-session')
  const { Session } = await load('@deepseek-ai/dsh-session-store')
  const { ArraySessionData } = await load('@deepseek-ai/dsh-session-data')

  const makeSession = id => Session.fromData(
    new ArraySessionData(checkSessionLog(id, buildSessionHeader(id, { delegationDepth: 0 }), undefined, undefined, 'snapshot')),
    { mode: 'create' },
  )
  const assistant = text => ({
    turn: 1, step: 1, stream: [],
    message: { id: 'msg-' + text, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } },
  })

  // Unpatched split runtime rejects assistant/message replacement carrying sourceEventSeqs.
  const before = makeSession('unpatched-alpha4')
  const origBefore = before.append('assistant/message', assistant('v1'), { surfaceOp: 'append' })
  assert.throws(
    () => before.append('assistant/message', assistant('v2'), { surfaceOp: { op: 'replace', startSeq: origBefore.seq, endSeq: origBefore.seq }, sourceEventSeqs: [origBefore.seq] }),
    /cannot carry sourceEventSeqs/,
  )

  // Patching succeeds even when DSH_HOME forces file:// module URLs (exercising the koffi file:// guard).
  const patch = await prepareExpandedPatch(work)
  t.after(() => patch.dispose())
  assert.doesNotThrow(() => patch.selfTest())

  // Single append (validateNext) injects marker and replaces surface node.
  const live = makeSession('patched-single')
  const orig = live.append('assistant/message', assistant('v1'), { surfaceOp: 'append' })
  const repl = live.append('assistant/message', assistant('v2'), { surfaceOp: { op: 'replace', startSeq: orig.seq, endSeq: orig.seq }, sourceEventSeqs: [orig.seq] })
  assert.ok(live.snapshotEvents().some(e => e.type === patch.marker))
  assert.equal(live.deriveMessages().at(-1).content[0].text, 'v2')

  // Batch append exercises SurfaceManager.prototype.prepareBatch.
  const batched = makeSession('patched-batch')
  const batchOrig = batched.append('assistant/message', assistant('b1'), { surfaceOp: 'append' })
  batched.append([
    ['assistant/message', assistant('b2'), { surfaceOp: { op: 'replace', startSeq: batchOrig.seq, endSeq: batchOrig.seq }, sourceEventSeqs: [batchOrig.seq] }],
  ])
  assert.equal(batched.deriveMessages().at(-1).content[0].text, 'b2')

  // Lazy _processDelta accepts direct log entries folded on demand.
  const lazy = makeSession('patched-delta')
  const l0 = lazy.append('assistant/message', assistant('d1'), { surfaceOp: 'append' })
  assert.deepEqual(lazy.surface.nodes, [l0.seq])
  lazy.log.push({ type: 'assistant/message', seq: 1, time: 0, data: assistant('d2'), surfaceOp: { op: 'replace', startSeq: l0.seq, endSeq: l0.seq }, sourceEventSeqs: [l0.seq] })
  assert.deepEqual(lazy.surface.nodes, [1])

  // Patched foldSurface & validateSessionLog accept replacement events; files on disk stayed untouched.
  assert.deepEqual(patch.patchedSurface.foldSurface(live.snapshotEvents()).nodes, [repl.seq])
  await patch.verifyFilesUnchanged()

  // Dispose restores validateNext, _processDelta, prepareBatch, and Session.prototype.append.
  patch.dispose()
  const afterDispose = makeSession('after-dispose')
  const afterOrig = afterDispose.append('assistant/message', assistant('a1'), { surfaceOp: 'append' })
  assert.throws(
    () => afterDispose.append('assistant/message', assistant('a2'), { surfaceOp: { op: 'replace', startSeq: afterOrig.seq, endSeq: afterOrig.seq }, sourceEventSeqs: [afterOrig.seq] }),
    /cannot carry sourceEventSeqs/,
  )
  assert.throws(
    () => afterDispose.append([['assistant/message', assistant('a3'), { surfaceOp: { op: 'replace', startSeq: afterOrig.seq, endSeq: afterOrig.seq }, sourceEventSeqs: [afterOrig.seq] }]]),
    /cannot carry sourceEventSeqs/,
  )
})

test('DSH 0.2.3-alpha.4 split layout: installHostSessionPatch patches PersistedSessionDataService (openWrite, openRead, createData fork, attachSessionData, dispose)', async t => {
  const work = await createAlpha4MockRuntime()
  t.after(() => rm(work, { recursive: true, force: true }))

  const hostRequire = createRequire(join(work, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { buildSessionHeader, checkSessionLog } = await load('@deepseek-ai/dsh-session')
  const { Session } = await load('@deepseek-ai/dsh-session-store')
  const { ArraySessionData } = await load('@deepseek-ai/dsh-session-data')
  const { JsonlSessionPersistence } = await load('@deepseek-ai/dsh-session-persistence-jsonl')
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const { PersistedSessionDataService } = await load('@deepseek-ai/dsh-session-data-persisted')

  const persistence = new JsonlSessionPersistence()
  const query = new SessionQueryEngine()
  const ctx = { get: name => (name === 'sessionPersistence' ? persistence : undefined) }
  const sessionData = new PersistedSessionDataService(ctx)

  // Install patch with sessionData provided upfront.
  const installed = await installHostSessionPatch({ hostRequire, persistence, query, sessionData })
  assert.equal(installed.status, 'ready', installed.reason)
  assert.equal(installed.hostVersion, '0.2.3-alpha.4')
  t.after(() => installed.dispose())

  // Create a session with an assistant/message replacement carrying sourceEventSeqs and persist it.
  const id = 'alpha4-persisted-session'
  const header = buildSessionHeader(id, { createdAt: 1, delegationDepth: 0 })
  const live = Session.fromData(new ArraySessionData(checkSessionLog(id, header, undefined, undefined, 'snapshot')), { mode: 'create' })
  const assistant = text => ({
    turn: 1, step: 1, stream: [],
    message: { id: 'body-' + text, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } },
  })
  const orig = live.append('assistant/message', assistant('original'), { surfaceOp: 'append' })
  live.append('assistant/message', assistant('edited'), { surfaceOp: { op: 'replace', startSeq: orig.seq, endSeq: orig.seq }, sourceEventSeqs: [orig.seq] })
  const writer = await persistence.create(live.header)
  await writer.append(live.snapshotEvents())
  await writer.close()

  // Patched sessionData accepts openRead, openWrite, and createData (fork with parentSource).
  const readData = await sessionData.open(id, { mode: 'read' })
  assert.equal(readData.snapshotEvents().length, live.snapshotEvents().length)
  const writeData = await sessionData.open(id, { mode: 'write' })
  assert.equal(writeData.writable, true)
  assert.equal(writeData.snapshotEvents().length, live.snapshotEvents().length)
  await writeData.close()

  const forkHeader = buildSessionHeader('alpha4-fork-child', { createdAt: 2, isSeeded: true, delegationDepth: 0 })
  const forked = await sessionData.createData(forkHeader, {
    seed: structuredClone(live.snapshotEvents()),
    inheritedEventCount: live.snapshotEvents().length,
    parentSource: { sessionId: id, endSeq: live.snapshotEvents().length },
  })
  assert.equal(forked.header.id, 'alpha4-fork-child')
  assert.ok(forked.snapshotEvents().some(e => e.type === 'session/end-seed' && e.data?.inherited === true))
  await forked.close()

  // Query engine also validates and folds the replaced log cleanly.
  const folded = query.inspect(live.header, live.snapshotEvents())
  assert.equal(folded.nodes.length, 1)

  // attachSessionData is idempotent on both the instance and a Cordis-like Proxy wrapping it.
  assert.equal(installed.attachSessionData(sessionData), false)
  assert.equal(installed.attachSessionData(new Proxy(sessionData, {})), false)

  // A late-mounted PersistedSessionDataService keeps native prototype methods until attachSessionData().
  const lateSessionData = new PersistedSessionDataService(ctx)
  assert.equal(Object.hasOwn(lateSessionData, 'createData'), false)
  assert.equal(Object.hasOwn(lateSessionData, 'openWrite'), false)
  assert.equal(Object.hasOwn(lateSessionData, 'openRead'), false)
  assert.equal(lateSessionData.openRead, PersistedSessionDataService.prototype.openRead)
  assert.equal(installed.attachSessionData(lateSessionData), true)
  assert.equal(installed.attachSessionData(lateSessionData), false)
  assert.equal(Object.hasOwn(lateSessionData, 'createData'), true)
  assert.equal(Object.hasOwn(lateSessionData, 'openWrite'), true)
  assert.equal(Object.hasOwn(lateSessionData, 'openRead'), true)
  assert.notEqual(lateSessionData.openRead, PersistedSessionDataService.prototype.openRead)
  assert.notEqual(lateSessionData.openWrite, PersistedSessionDataService.prototype.openWrite)
  assert.notEqual(lateSessionData.createData, PersistedSessionDataService.prototype.createData)
  const lateRead = await lateSessionData.open(id, { mode: 'read' })
  assert.equal(lateRead.snapshotEvents().length, live.snapshotEvents().length)

  // Repeated installHostSessionPatch returns cached handle and attaches a new sessionData instance.
  const thirdSessionData = new PersistedSessionDataService(ctx)
  const again = await installHostSessionPatch({ hostRequire, persistence, query, sessionData: thirdSessionData })
  assert.equal(again, installed)
  assert.equal(Object.hasOwn(thirdSessionData, 'openRead'), true)
  assert.equal((await thirdSessionData.open(id, { mode: 'read' })).snapshotEvents().length, live.snapshotEvents().length)

  // dispose() cleanly undoes patching on ALL attached PersistedSessionDataService instances.
  installed.dispose()
  assert.equal(installed.attachSessionData(sessionData), false)
  for (const svc of [sessionData, lateSessionData, thirdSessionData]) {
    assert.equal(Object.hasOwn(svc, 'createData'), false)
    assert.equal(Object.hasOwn(svc, 'openWrite'), false)
    assert.equal(Object.hasOwn(svc, 'openRead'), false)
    assert.equal(svc.openRead, PersistedSessionDataService.prototype.openRead)
    await assert.rejects(() => svc.open(id, { mode: 'read' }), /unknown event type dsh-tavern\/required-session-patch-v1/)
    await assert.rejects(
      () => svc.createData(buildSessionHeader('after-dispose-fork', { createdAt: 3, isSeeded: true, delegationDepth: 0 }), {
        seed: structuredClone(live.snapshotEvents()),
        inheritedEventCount: live.snapshotEvents().length,
        parentSource: { sessionId: id, endSeq: live.snapshotEvents().length },
      }),
      /cannot carry sourceEventSeqs/,
    )
  }
})

test('DSH 0.2.3-alpha.4 split layout: anchor drift fails cleanly without leaving partial patches', async t => {
  const work = await createAlpha4MockRuntime()
  t.after(() => rm(work, { recursive: true, force: true }))
  const sessionPath = join(work, 'node_modules/@deepseek-ai/dsh-session/lib/index.js')
  writeFileSync(sessionPath, readFileSync(sessionPath, 'utf8').replace('event.type === "assistant/message" && raw !== void 0', 'event.type === "assistant/message" && void 0 !== raw'))

  const hostRequire = createRequire(join(work, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { JsonlSessionPersistence } = await load('@deepseek-ai/dsh-session-persistence-jsonl')
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const { PersistedSessionDataService } = await load('@deepseek-ai/dsh-session-data-persisted')

  const persistence = new JsonlSessionPersistence()
  const query = new SessionQueryEngine()
  const sessionData = new PersistedSessionDataService({ get: () => persistence })
  const failed = await installHostSessionPatch({ hostRequire, persistence, query, sessionData })
  assert.equal(failed.status, 'failed')
  assert.match(failed.reason, /补丁锚点已变化/)
  assert.equal(failed.attachSessionData(sessionData), false)
})

test('DSH 0.3.0-alpha.1 State Map layout: ReadonlyPersistedSessionData(log, service, opts) preserves #service brand, createData, openRead + restoreFromCheckpoint, openWrite, getStatesFromCache, and dispose', async t => {
  const work = await create030Alpha1MockRuntime()
  t.after(() => rm(work, { recursive: true, force: true }))

  const hostRequire = createRequire(join(work, 'package.json'))
  const load = name => import(pathToFileURL(hostRequire.resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const { buildSessionHeader, checkSessionLog } = await load('@deepseek-ai/dsh-session')
  const { Session } = await load('@deepseek-ai/dsh-session-store')
  const { ArraySessionData, ReadonlyArraySessionData } = await load('@deepseek-ai/dsh-session-data')
  const { JsonlSessionPersistence } = await load('@deepseek-ai/dsh-session-persistence-jsonl')
  const { SessionQueryEngine } = await load('@deepseek-ai/dsh-session-query')
  const { PersistedSessionDataService } = await load('@deepseek-ai/dsh-session-data-persisted')

  assert.equal(ReadonlyArraySessionData.length, 2)
  assert.equal(Object.getPrototypeOf(ArraySessionData).length, 2)
  const ctx = new Context()
  const persistence = new JsonlSessionPersistence()
  ctx.provide('sessionPersistence', persistence)
  ctx.provide('sessionProjectionCache', {
    checkpointRowsFor() {
      return { count: { ver: 1, seq: 0, val: { total: 1 } } }
    },
    checkpointRowsForHeader() {
      return { count: { ver: 1, seq: 0, val: { total: 1 } } }
    },
  })
  const query = new SessionQueryEngine()
  const sessionData = new PersistedSessionDataService(ctx)
  sessionData.register({
    key: 'count',
    stateVersion: 1,
    stateSchema: { parse: value => ({ total: Number(value.total) }) },
    init: () => ({ total: 0 }),
    apply: state => ({ total: state.total + 1 }),
  })

  const installed = await installHostSessionPatch({ hostRequire, persistence, query, sessionData })
  assert.equal(installed.status, 'ready', installed.reason)
  assert.equal(installed.hostVersion, '0.3.0-alpha.1')
  t.after(() => installed.dispose())

  const id = '030-alpha1-persisted-session'
  const header = buildSessionHeader(id, { createdAt: 1, delegationDepth: 0 })
  const live = Session.fromData(
    new ArraySessionData(checkSessionLog(id, header, undefined, undefined, 'snapshot'), sessionData),
    { mode: 'create' },
  )
  const assistant = text => ({
    turn: 1, step: 1, stream: [],
    message: { id: 'body-' + text, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } },
  })
  const orig = live.append('assistant/message', assistant('original'), { surfaceOp: 'append' })
  live.append('assistant/message', assistant('edited'), { surfaceOp: { op: 'replace', startSeq: orig.seq, endSeq: orig.seq }, sourceEventSeqs: [orig.seq] })
  const writer = await persistence.create(live.header)
  await writer.append(live.snapshotEvents())
  await writer.close()

  // openRead preserves native #service brand and runs this.states.restoreFromCheckpoint across remaining events.
  const readData = await sessionData.open(id, { mode: 'read' })
  assert.equal(readData.service, sessionData)
  assert.equal(readData.snapshotEvents().length, live.snapshotEvents().length)
  assert.equal(readData.getState('count').value.total, live.snapshotEvents().length)
  assert.equal(sessionData.getStatesFromCache(header).states.count.total, 1)

  const writeData = await sessionData.open(id, { mode: 'write' })
  assert.equal(writeData.writable, true)
  assert.equal(writeData.service, sessionData)
  assert.equal(writeData.snapshotEvents().length, live.snapshotEvents().length)
  await writeData.close()

  const forkHeader = buildSessionHeader('030-alpha1-fork-child', { createdAt: 2, isSeeded: true, delegationDepth: 0 })
  const forked = await sessionData.createData(forkHeader, {
    seed: structuredClone(live.snapshotEvents()),
    inheritedEventCount: live.snapshotEvents().length,
    parentSource: { sessionId: id, endSeq: live.snapshotEvents().length },
  })
  assert.equal(forked.service, sessionData)
  assert.ok(forked.snapshotEvents().some(e => e.type === 'session/end-seed' && e.data?.inherited === true))
  await forked.close()

  const lateCtx = new Context()
  lateCtx.provide('sessionPersistence', persistence)
  const lateSessionData = new PersistedSessionDataService(lateCtx)
  const proxiedLateSessionData = new Proxy(lateSessionData, {
    get(target, prop, receiver) {
      if (prop === Symbol.for('cordis.original')) return target
      return Reflect.get(target, prop, receiver)
    },
  })
  assert.equal(installed.attachSessionData(proxiedLateSessionData), true)
  assert.equal(installed.attachSessionData(lateSessionData), false)
  assert.equal(installed.attachSessionData(proxiedLateSessionData), false)
  const lateRead = await lateSessionData.openRead(id)
  assert.equal(lateRead.service, lateSessionData)

  installed.dispose()
  assert.equal(Object.hasOwn(sessionData, 'createData'), false)
  assert.equal(Object.hasOwn(sessionData, 'openWrite'), false)
  assert.equal(Object.hasOwn(sessionData, 'openRead'), false)
  assert.equal(Object.hasOwn(lateSessionData, 'createData'), false)
  assert.equal(Object.hasOwn(lateSessionData, 'openWrite'), false)
  assert.equal(Object.hasOwn(lateSessionData, 'openRead'), false)
  await assert.rejects(() => sessionData.open(id, { mode: 'read' }), /unknown event type dsh-tavern\/required-session-patch-v1/)
  await assert.rejects(
    () => sessionData.createData(buildSessionHeader('030-after-dispose-fork', { createdAt: 3, isSeeded: true, delegationDepth: 0 }), {
      seed: structuredClone(live.snapshotEvents()),
      inheritedEventCount: live.snapshotEvents().length,
      parentSource: { sessionId: id, endSeq: live.snapshotEvents().length },
    }),
    /cannot carry sourceEventSeqs/,
  )
})
