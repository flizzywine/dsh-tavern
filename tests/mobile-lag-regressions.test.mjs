// 回归测试：锁定移动端卡顿的 6 项热路径优化（版本前置短路、零哈希空增量、Helper 轻量投影、插件作用域并发去重、请求上下文/候选同步去重读、启动恢复串行扫描）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createSessionViewReader } from '../tavern-plugin/lib/domain/session-view-reader.js'
import { createSessionViewSync } from '../tavern-plugin/lib/domain/session-view-sync.js'
import { createCardPlugins } from '../tavern-plugin/lib/domain/card-plugins.js'
import { readEnabledBindings } from '../tavern-plugin/lib/domain/user-plugins.js'
import { createCandidateTasks } from '../tavern-plugin/lib/domain/candidate-tasks.js'
import { createModelRequestLog } from '../tavern-plugin/lib/domain/model-request-log.js'
import { createMaintenanceHandlers } from '../tavern-plugin/lib/rpc/maintenance.js'
import { createMvuSettlementReconciler } from '../tavern-plugin/lib/domain/mvu-settlement-reconciler.js'
import { createBackgroundTaskCoordinator } from '../tavern-plugin/lib/domain/background-task-coordinator.js'
import { createForegroundHandoff } from '../tavern-plugin/lib/domain/foreground-handoff.js'

test('openingWindow 同版本轮询跳过读盘并通过 viewKey 零哈希返回空增量，版本或资源变化立即失效', async () => {
  let revision = 1
  let resourceStamp = 'res-1'
  let windowReads = 0
  let projections = 0
  let helperToJsonCalls = 0
  const synchronize = createSessionViewSync()
  const reader = createSessionViewReader({
    readOpeningWindow: async () => {
      windowReads++
      return {
        revision, from: 0, to: 1, messageCount: 2,
        chat: { id: 'c1', sessionId: 's1', mode: 'story', cardPath: 'cards/a.json', messages: [{ role: 'assistant', text: 'hi' }] }
      }
    },
    readStoryVersion: async (_sid, chatId) => chatId === 'c1' ? 'native:' + revision : '',
    resourceVersion: async () => resourceStamp,
    project: {
      opening: async window => {
        projections++
        const payload = {
          text: 'reply-' + window.revision + '-' + resourceStamp,
          toJSON() { helperToJsonCalls++; return { text: this.text } }
        }
        return {
          chatId: 'c1',
          replyProjections: [{ turn: 1, text: payload.text }],
          tavernHelper: { stateRevision: window.revision, messages: [payload], worldbook: { name: 'wb' } },
          tavernHelperWorldbook: { name: 'wb' }
        }
      }
    },
    trace: { stage: (_name, fn) => fn(), state() {} },
    synchronize
  })

  const first = await reader.response({ sessionId: 's1', openingWindow: 1, viewSync: 1, resourceSync: 1, helperWorldbookSync: 1 })
  assert.equal(windowReads, 1)
  assert.equal(projections, 1)
  assert.ok(first.viewCursor)
  const baselineToJson = helperToJsonCalls

  // 连续 3 次同版本空轮询：既不读盘，也不再序列化 view 做 SHA-256。
  let cursor = first.viewCursor
  for (let i = 0; i < 3; i++) {
    const next = await reader.response({ sessionId: 's1', openingWindow: 1, viewSync: 1, resourceSync: 1, helperWorldbookSync: 1, viewCursor: cursor })
    assert.deepEqual(next.viewDelta.set, [])
    assert.deepEqual(next.viewDelta.remove, [])
    cursor = next.viewCursor
  }
  assert.equal(windowReads, 1, '同版本轮询不应重复调用 readOpeningWindow')
  assert.equal(projections, 1, '同版本轮询不应重复投影')
  assert.equal(helperToJsonCalls, baselineToJson, '命中 viewKey 短路时不应再次 JSON.stringify 视图字段')

  // 资源版本变化：立刻失效重投。
  resourceStamp = 'res-2'
  const afterRes = await reader.response({ sessionId: 's1', openingWindow: 1, viewSync: 1, resourceSync: 1, helperWorldbookSync: 1, viewCursor: cursor })
  assert.equal(windowReads, 2)
  assert.equal(projections, 2)
  assert.ok(afterRes.viewDelta.set.length > 0)

  // 存档 revision 变化：立刻失效重投。
  revision = 2
  await reader.response({ sessionId: 's1', openingWindow: 1, viewSync: 1, resourceSync: 1, helperWorldbookSync: 1, viewCursor: afterRes.viewCursor })
  assert.equal(windowReads, 3)
  assert.equal(projections, 3)
})

test('openingHelperContext 走轻量投影且同版本复用缓存，不触发完整 opening 投影', async () => {
  let revision = 1
  let windowReads = 0
  let helperProjections = 0
  const reader = createSessionViewReader({
    readOpeningWindow: async () => {
      windowReads++
      return {
        revision, from: 0, to: 1, messageCount: 2,
        chat: { id: 'c1', sessionId: 's1', mode: 'story', cardPath: 'cards/a.json', messages: [{ role: 'assistant', text: 'hi' }] }
      }
    },
    readStoryVersion: async () => 'native:' + revision,
    project: {
      opening: async () => { throw new Error('不应回退到完整 opening 投影') },
      openingHelper: async window => {
        helperProjections++
        return { historyWindow: { from: 0, to: 1, revision: window.revision }, tavernHelper: { stateRevision: window.revision, messages: [] } }
      }
    },
    trace: { stage: (_name, fn) => fn(), state() {} },
    synchronize: (_id, view) => ({ view })
  })

  const results = await Promise.all([
    reader.openingHelperContext('s1'),
    reader.openingHelperContext('s1'),
    reader.openingHelperContext('s1')
  ])
  for (const r of results) assert.equal(r.tavernHelper.stateRevision, 1)
  assert.equal(helperProjections, 1)

  const cached = await reader.openingHelperContext('s1')
  assert.equal(cached.tavernHelper.stateRevision, 1)
  assert.equal(windowReads, 1, '同版本再次读取 Helper 上下文不应重复读盘')
  assert.equal(helperProjections, 1)

  revision = 2
  const updated = await reader.openingHelperContext('s1')
  assert.equal(updated.tavernHelper.stateRevision, 2)
  assert.equal(windowReads, 2)
  assert.equal(helperProjections, 2)
})

test('cardPlugins.scope 并发去重，且无 cast-assets 时跳过卡片扫描', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'card-scope-perf-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const pluginsDir = path.join(root, 'plugins')
  await fs.mkdir(pluginsDir, { recursive: true })

  let cardListCalls = 0
  const bindings = await readEnabledBindings({
    dataRoot: root,
    cardPaths: async () => { cardListCalls++; return ['cards/a.json'] }
  })
  assert.equal(bindings.size, 0)
  assert.equal(cardListCalls, 0, '无 cast-assets 目录时不应扫描全部人物卡')

  await fs.mkdir(path.join(root, 'cast-assets', 'dummy'), { recursive: true })
  let gateResolve
  const gate = new Promise(resolve => { gateResolve = resolve })
  const manager = createCardPlugins({
    dataRoot: root,
    pluginsDir,
    cardPaths: async () => {
      cardListCalls++
      await gate
      return ['cards/a.json']
    }
  })
  const calls = [manager.scope(), manager.scope(), manager.scope(), manager.scope()]
  await new Promise(resolve => setImmediate(resolve))
  gateResolve()
  await Promise.all(calls)
  assert.equal(cardListCalls, 1, '并发调用 cardPlugins.scope 应共享单次计算')
})

test('candidateTasks.sync 复用首读状态，无写排队时不再重复 readState', async () => {
  let stateReads = 0
  const chat = { id: 'c1', sessionId: 's1', _storageRevision: 3, cardPath: 'cards/a.json', cardName: 'A', taskMailbox: { version: 1, tasks: {}, latestByKind: {} } }
  const tasks = createCandidateTasks({
    chats: {
      stateForSession: async () => { stateReads++; return structuredClone(chat) },
      readState: async () => { stateReads++; return structuredClone(chat) },
      read: async () => { throw new Error('不应整档读取') },
      write: async () => { throw new Error('不应写入') },
      patch: async () => { throw new Error('不应写补丁') },
      forSession: async () => { throw new Error('不应整档读取') }
    },
    generator: {},
    backgroundTasks: { activity: () => ({ phase: 'idle', busy: false, operationId: '', role: '' }), operation: () => null },
    sessions: { runtimeGeneration: 'g1', isLive: () => true, projectionRevision: async () => 1 }
  })

  const synced = await tasks.sync('s1', { kind: 'candidate' })
  assert.equal(synced.chatId, 'c1')
  assert.equal(stateReads, 1, '常规 syncSession 只需读 1 次状态，不应重复读 3 次')
})

test('getLatestRequestContext 合并并发重复请求，并复用 index 与 cacheDiff', async () => {
  const files = new Map()
  let readCounts = new Map()
  const log = createModelRequestLog({
    readJson: async p => {
      readCounts.set(p, (readCounts.get(p) || 0) + 1)
      return files.has(p) ? structuredClone(files.get(p)) : null
    },
    writeJson: async (p, v) => { files.set(p, structuredClone(v)) },
    updateJson: async (p, fn) => {
      const next = await fn(files.has(p) ? structuredClone(files.get(p)) : undefined)
      files.set(p, structuredClone(next))
      return next
    }
  })

  const chatObj = { id: 'c1', sessionId: 's1', requestMode: 'dsh' }
  const r1Rec = await log.record({ chat: chatObj, scope: 'foreground', turn: 1, requestOptions: { sessionId: 's1', provider: 'p', model: 'm', messages: [{ role: 'user', content: 'hi' }] } })
  await log.complete({ id: r1Rec.id, chatId: 'c1', sessionId: 's1', text: 'ok', finish: { kind: 'stop' }, usage: { inputTokens: 100 } })
  const r2Rec = await log.record({ chat: chatObj, scope: 'foreground', turn: 2, requestOptions: { sessionId: 's1', provider: 'p', model: 'm', messages: [{ role: 'user', content: 'hi' }, { role: 'user', content: 'next' }] } })
  await log.complete({ id: r2Rec.id, chatId: 'c1', sessionId: 's1', text: 'ok2', finish: { kind: 'stop' }, usage: { inputTokens: 200 } })

  readCounts = new Map()
  let stateReads = 0
  const handlers = createMaintenanceHandlers({
    agentRegistry: { get: () => null },
    backgroundAgentRunner: { requestContext: () => null },
    modelRequestLog: log,
    readTavernSettings: async () => ({}),
    sessionStateForSession: async () => {
      stateReads++
      await new Promise(resolve => setImmediate(resolve))
      return { id: 'c1', sessionId: 's1' }
    },
    sessionStore: { get: () => null },
    str: v => (v == null ? '' : String(v))
  })

  // 并发两次相同请求：只做一次查询，且 index.json 不被 recentSeries 重复读第 3 遍。
  const [r1, r2] = await Promise.all([
    handlers.getLatestRequestContext({ sessionId: 's1', includeMeta: true }),
    handlers.getLatestRequestContext({ sessionId: 's1', includeMeta: true })
  ])
  assert.equal(r1.record.id, r2Rec.id)
  assert.equal(r2.record.id, r2Rec.id)
  assert.equal(stateReads, 1, '并发 getLatestRequestContext 应去重')
  assert.equal(readCounts.get('model-requests/c1/index.json'), 2, 'index.json 不应被 recentSeries 再读第 3 遍')

  // 再次查询同一最新记录：cacheDiff 命中缓存，不再重读上一轮请求原文。
  const prevKey = 'model-requests/c1/' + r1Rec.id + '.json'
  const prevReqReadsBefore = readCounts.get(prevKey) || 0
  await handlers.getLatestRequestContext({ sessionId: 's1', includeMeta: true })
  assert.equal(readCounts.get(prevKey) || 0, prevReqReadsBefore, '同一 (latest, prev) 应复用 cacheDiff 缓存')
})

test('mvu-settlement-reconciler.scan 串行唤醒，foreground-handoff.recover 跳过空闲会话的二次 readState', async () => {
  let inFlight = 0
  let maxInFlight = 0
  const visited = []
  const reconciler = createMvuSettlementReconciler({
    list: async () => [{ sessionId: 's1' }, { sessionId: 's2' }, { sessionId: 's3' }, { sessionId: 's4' }],
    resolve: async sid => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      visited.push(sid)
      await new Promise(resolve => setTimeout(resolve, 5))
      inFlight--
      return { id: 'c-' + sid }
    },
    shouldResume: () => false,
    isReady: () => true,
    resume: async () => {}
  })
  await reconciler.scan()
  assert.deepEqual(visited, ['s1', 's2', 's3', 's4'])
  assert.equal(maxInFlight, 1, '启动扫描应顺序唤醒而非把全部会话并发塞入队列')

  // foreground-handoff.recover 对无需恢复的会话只读 1 次状态，且无错误。
  let stateReads = 0
  const errors = []
  const idleChat = { id: 'c1', timeline: { schemaVersion: 1, operations: {} } }
  const tasks = createBackgroundTaskCoordinator({
    store: {
      readState: async () => { stateReads++; return structuredClone(idleChat) },
      readChat: async () => { throw new Error('空闲会话不应整档读取') },
      writeChat: async () => { throw new Error('空闲会话不应写入') },
      updateChat: async () => { throw new Error('空闲会话不应更新') }
    },
    timeline: {
      inspect: () => ({ phase: 'idle', busy: false, operationId: '', role: '' }),
      apply: () => { throw new Error('空闲会话不应修改时间线') }
    }
  })
  const handoff = createForegroundHandoff({
    store: {
      readState: async () => { stateReads++; return structuredClone(idleChat) },
      readChat: async () => { throw new Error('不应整档读取') }
    },
    turns: { finalize: async () => {}, discard: async () => {} },
    queueBackground: async () => {},
    tasks,
    logger: { error: (...args) => errors.push(args.join(' ')) }
  })
  await handoff.recover(['c1', 'c2'], { startedBefore: Date.now() })
  assert.deepEqual(errors, [])
  assert.equal(stateReads, 2, '每个空闲会话恢复只需读 1 次状态，而非 2 次')
})
