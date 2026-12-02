// 移动端内存预算：手机上主进程的各类缓存与子进程堆上限比桌面端更紧，避免长对局撞上 V8 堆上限（退出码 134）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { isMobileRuntime, mobileScaled } from '../tavern-plugin/lib/domain/mobile-runtime.js'
import { createStageChatCache } from '../tavern-plugin/lib/domain/stage-chat-cache.js'
import { createServerScriptExecutor } from '../tavern-plugin/lib/domain/server-script-executor.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createNativeConversationStorage } from '../tavern-plugin/lib/domain/native-conversation-storage.js'
import { createIncrementalReplyView } from '../tavern-plugin/lib/domain/incremental-reply-view.js'
import { createSessionViewReader } from '../tavern-plugin/lib/domain/session-view-reader.js'
import { defaultAndroidMaxOldSpaceMb, resolveDshInvocation } from '../bin/launcher-environment.mjs'

const MARKERS = ['TERMUX_VERSION', 'ANDROID_ROOT', 'DSH_ANDROID_HOST']

/** 在测试期间让进程表现为桌面或手机，结束后还原环境变量。 */
function withEnvironment(t, mobile) {
  const saved = Object.fromEntries(MARKERS.map(name => [name, process.env[name]]))
  for (const name of MARKERS) delete process.env[name]
  if (mobile) process.env.ANDROID_ROOT = '/system'
  t.after(() => { for (const name of MARKERS) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name] } })
}

test('isMobileRuntime 识别 Android、Termux 与 APK 标记，桌面返回 false', () => {
  assert.equal(isMobileRuntime({}, 'linux'), false)
  assert.equal(isMobileRuntime({}, 'android'), true)
  for (const name of MARKERS) assert.equal(isMobileRuntime({ [name]: '1' }, 'linux'), true, name)
  assert.equal(mobileScaled(10, 2, {}, 'linux'), 10)
  assert.equal(mobileScaled(10, 2, { ANDROID_ROOT: '/system' }, 'linux'), 2)
})

function stageFixture(options) {
  const header = { id: 'c1', sessionId: 's1', _storageRevision: 1 }
  const chat = () => ({ ...header, messages: [{ role: 'assistant', text: 'x'.repeat(2000) }] })
  const calls = { chat: 0 }
  const read = createStageChatCache({
    readHeader: async () => header,
    readChat: async () => { calls.chat++; return chat() },
    readChanges: async () => null, readView: async () => null, readFloors: async () => [],
    projectHelper: () => ({ messages: [{ text: 'h'.repeat(2000) }] }),
    ...options
  })
  return { read, calls }
}

test('桌面端把超预算的整局存档钉在缓存里，只读一次', async t => {
  withEnvironment(t, false)
  const { read, calls } = stageFixture({ maxBytes: 1000 })
  await read('s1'); await read('s1')
  assert.equal(calls.chat, 1)
})

test('手机上超预算的整局存档不再钉住，每次按需读取', async t => {
  withEnvironment(t, true)
  const { read, calls } = stageFixture({ maxBytes: 1000 })
  await read('s1'); await read('s1')
  assert.equal(calls.chat, 2)
})

test('手机上带上 helper 投影后超预算的条目立即移出缓存', async t => {
  withEnvironment(t, true)
  // 正文本身在预算内，叠加 helper 投影后超出。
  const { read, calls } = stageFixture({ maxBytes: 6000 })
  await read('s1')
  assert.equal(calls.chat, 1)
  await read.template('s1')
  await read('s1')
  assert.equal(calls.chat, 2, '超预算的条目已被移出，再读需要重新读取')
})

test('桌面端带上 helper 投影后条目仍留在缓存里', async t => {
  withEnvironment(t, false)
  const { read, calls } = stageFixture({ maxBytes: 100000 })
  await read('s1')
  await read.template('s1')
  await read('s1')
  assert.equal(calls.chat, 1)
})

class FakeChild extends EventEmitter {
  constructor() { super(); this.connected = true; this.stderr = { setEncoding() {}, on() {} } }
  send(message, callback) { if (callback) callback(); return true }
  kill() { this.connected = false; return true }
}

function spawnedHeap(options) {
  const seen = []
  const executor = createServerScriptExecutor({
    handle: async () => {}, subscribeSignals: () => () => {}, logger: { log() {}, warn() {}, error() {} },
    spawn: (file, args, spawnOptions) => { seen.push(spawnOptions.execArgv.find(flag => flag.startsWith('--max-old-space-size='))); return new FakeChild() },
    ...options
  })
  executor.demand('s1')
  executor.dispose()
  return seen[0]
}

test('卡脚本 worker 的堆上限：手机 384 MB、桌面 1024 MB，可由参数或环境变量覆盖', t => {
  withEnvironment(t, true)
  assert.equal(spawnedHeap(), '--max-old-space-size=384')
  assert.equal(spawnedHeap({ maxOldSpaceMb: 512 }), '--max-old-space-size=512')
  process.env.DSH_TAVERN_SCRIPT_HEAP_MB = '640'
  t.after(() => { delete process.env.DSH_TAVERN_SCRIPT_HEAP_MB })
  assert.equal(spawnedHeap(), '--max-old-space-size=640')
  delete process.env.DSH_TAVERN_SCRIPT_HEAP_MB
  withEnvironment(t, false)
  assert.equal(spawnedHeap(), '--max-old-space-size=1024')
  assert.throws(() => spawnedHeap({ maxOldSpaceMb: 64 }), RangeError)
  assert.throws(() => spawnedHeap({ maxOldSpaceMb: 'abc' }), RangeError)
})

test('手机上各存储与投影模块在收紧预算下仍可创建并读写', async t => {
  withEnvironment(t, true)
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mobile-budget-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = createChatJournalStore({ dataRoot: root, compatibleStorage: false, logger: { warn() {}, log() {} } })
  assert.equal(await store.read('missing'), undefined)
  const native = createNativeConversationStorage({ dataRoot: root, decodedCacheBytes: 1024 * 1024 })
  assert.equal(await native.version('missing').catch(() => null), null)
  const view = createIncrementalReplyView({ readChanges: async () => null })
  const projected = await view.project({ id: 'c', messages: [{ role: 'assistant', text: 'hello' }] }, {})
  assert.ok(projected.projections)
})

test('Android 主进程堆上限按物理内存分档，环境变量优先', () => {
  const gib = 1024 ** 3
  assert.equal(defaultAndroidMaxOldSpaceMb(16 * gib), 1536)
  assert.equal(defaultAndroidMaxOldSpaceMb(10.5 * gib), 1536)
  assert.equal(defaultAndroidMaxOldSpaceMb(11.3 * gib), 1536)
  assert.equal(defaultAndroidMaxOldSpaceMb(7.5 * gib), 1280)
  assert.equal(defaultAndroidMaxOldSpaceMb(5.5 * gib), 1024)
  const heap = (env, total) => resolveDshInvocation('/dsh/bin.js', ['--profile', 'tavern'], 'android', '/node', env, 'android', total).args[0]
  assert.equal(heap({}, 10.5 * gib), '--max-old-space-size=1536')
  assert.equal(heap({}, 7.5 * gib), '--max-old-space-size=1280')
  assert.equal(heap({}, 6 * gib), '--max-old-space-size=1024')
  assert.equal(heap({ DSH_TAVERN_MAX_OLD_SPACE_MB: '2048' }, 6 * gib), '--max-old-space-size=2048')
  assert.equal(resolveDshInvocation('/dsh/bin.js', [], 'android', '/node', { NODE_OPTIONS: '--max-old-space-size=900' }, 'android', 16 * gib).args[0], '--expose-internals')
})

test('会话视图缓存淘汰同局旧 revision，超字节预算时不再钉住大视图', async t => {
  withEnvironment(t, true)
  let revision = 1
  let storyProjections = 0
  let openingProjections = 0
  const reader = createSessionViewReader({
    readStoryWindow: async () => ({
      revision, from: 0, to: 1, messageCount: 2, stamp: 'native:' + revision,
      chat: { id: 'c1', sessionId: 's1', mode: 'story', cardPath: 'cards/a.json', messages: [{ role: 'assistant', text: 'x' }] },
      storyTranscript: { messages: [] }
    }),
    readStoryVersion: async () => 'native:' + revision,
    readOpeningWindow: async () => ({
      revision, from: 0, to: 1, messageCount: 2,
      chat: { id: 'c1', sessionId: 's1', mode: 'story', cardPath: 'cards/a.json', messages: [{ role: 'assistant', text: 'x' }] }
    }),
    project: {
      story: async () => { storyProjections++; return { chatId: 'c1', payload: 's'.repeat(400) } },
      opening: async () => { openingProjections++; return { chatId: 'c1', payload: 'o'.repeat(400) } }
    },
    trace: { stage: (_name, fn) => fn(), state() {} },
    synchronize: (_id, view) => ({ view }),
    maxStoryBytes: 4096,
    maxOpeningBytes: 4096
  })
  // 同一局推进 revision：旧 revision 立即被替换，不会在 storyCache/openingCache 里累积 12 份。
  const firstStory = await reader.response({ sessionId: 's1', storyTranscript: 1 })
  await reader.response({ sessionId: 's1', openingWindow: 1, viewSync: 1 })
  assert.equal(storyProjections, 1)
  assert.equal(openingProjections, 1)
  revision = 2
  await reader.response({ sessionId: 's1', storyTranscript: 1 })
  await reader.response({ sessionId: 's1', openingWindow: 1, viewSync: 1 })
  assert.equal(storyProjections, 2)
  assert.equal(openingProjections, 2)
  // 回退查旧 revision 时不会再命中已被清理的旧缓存（未带 knownStorySignature 必须重算）。
  revision = 1
  await reader.response({ sessionId: 's1', storyTranscript: 1 })
  await reader.response({ sessionId: 's1', openingWindow: 1, viewSync: 1 })
  assert.equal(storyProjections, 3)
  assert.equal(openingProjections, 3)

  // 单条超字节预算的视图不留存缓存，再读时按需重算。
  let fullProjections = 0
  const oversized = createSessionViewReader({
    readState: async () => ({ id: 'big', sessionId: 's-big', mode: 'story', cardPath: 'cards/big.json', _storageRevision: 1, messages: [] }),
    readChat: async () => ({ id: 'big', sessionId: 's-big', mode: 'story', cardPath: 'cards/big.json', _storageRevision: 1, messages: [{ role: 'assistant', text: 'big' }] }),
    project: {
      full: async () => { fullProjections++; return { chatId: 'big', huge: 'h'.repeat(5000) } },
      cached: async (_chat, prev) => prev
    },
    activity: () => ({ busy: false }),
    foregroundRunning: () => false,
    trace: { stage: (_name, fn) => fn(), state() {} },
    synchronize: (_id, view) => ({ view }),
    maxViewBytes: 2048
  })
  await oversized.read('s-big')
  await oversized.read('s-big')
  assert.equal(fullProjections, 2)

  // 桌面端单活跃超预算视图钉住一份，避免静默/反复读取时击穿到全量重读。
  withEnvironment(t, false)
  let desktopProjections = 0
  let desktopChatReads = 0
  const desktop = createSessionViewReader({
    readState: async sid => ({ id: sid === 's-small' ? 'small' : 'big', sessionId: sid, mode: 'story', cardPath: 'cards/big.json', _storageRevision: 1, messages: [] }),
    readChat: async sid => { desktopChatReads++; return { id: sid === 's-small' ? 'small' : 'big', sessionId: sid, mode: 'story', cardPath: 'cards/big.json', _storageRevision: 1, messages: [{ role: 'assistant', text: sid }] } },
    project: {
      full: async chat => { desktopProjections++; return { chatId: chat.id, huge: chat.id === 'big' ? 'h'.repeat(5000) : 's' } },
      cached: async (_chat, prev) => prev
    },
    activity: () => ({ busy: false }),
    foregroundRunning: () => false,
    trace: { stage: (_name, fn) => fn(), state() {} },
    synchronize: (_id, view) => ({ view }),
    maxViewBytes: 2048
  })
  await desktop.read('s-big')
  await desktop.read('s-big')
  assert.equal(desktopProjections, 1, '桌面端活跃大视图应命中缓存而非每次重建')
  assert.equal(desktopChatReads, 1, '桌面端命中视图缓存后不应再次触发全量 readChat')
  // 切换至另一个会话时，自然淘汰之前的超大视图。
  await desktop.read('s-small')
  await desktop.read('s-big')
  assert.equal(desktopProjections, 3, '切换会话后旧大视图已被淘汰，切回时重新投影')
})
