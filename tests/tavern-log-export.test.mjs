import assert from 'node:assert/strict'
import test from 'node:test'

import { createTavernLogExporter } from '../tavern-plugin/lib/domain/tavern-log-export.js'
import { readZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { createCardHandlers } from '../tavern-plugin/lib/rpc/cards.js'
import { createRuntimeLogBuffer } from '../tavern-plugin/lib/domain/runtime-health.js'

function minimalDeps(overrides = {}) {
  return {
    chatForSession: async () => undefined,
    sessionStore: { get: () => undefined },
    agentRegistry: { get: () => undefined },
    backgroundParentSessionId: () => '',
    getPersistence: () => ({ open: async () => { throw new Error('不应读取 Session 持久化：没有 sessionId') } }),
    getSessionQuery: () => ({}),
    getAttachments: () => ({}),
    readChatCard: async () => undefined,
    readCardExtensions: async () => undefined,
    worldBooks: {},
    tavernRemoteAssets: {},
    mvuDiagnostics: { read: async () => ({ records: [] }) },
    compatibilityDiagnostics: { read: async () => ({ records: [] }) },
    apiDiagnostics: { read: async () => null },
    displayRuntimeStore: { recent: async () => ({}) },
    performanceDiagnostics: { read: () => ({ recentCount: 3 }) },
    requestPerformance: { read: () => ({ recent: [], slow: [], openings: [] }) },
    sessionProjection: { stats: () => ({ projected: 0 }) },
    applicationUpdater: { diagnostics: () => null },
    fullTemplateRuntime: { inspect: async () => ({}) },
    readRuntime: () => ({ note: 'test-runtime' }),
    runtimeLogs: { read: () => [{ at: 1700000000000, level: 'warn', message: 'dsh-tavern: 测试警告' }] },
    ...overrides
  }
}

test('没有绑定会话时，导出进程级诊断包而不是报错', async () => {
  const exportTavernLogs = createTavernLogExporter(minimalDeps())
  const result = await exportTavernLogs('', { format: 'buffer' })
  assert.ok(Buffer.isBuffer(result.buffer))
  assert.match(result.filename, /dsh-tavern-diagnostics-process-\d+\.zip/)
  const entries = readZipEntries(result.buffer)
  const performance = JSON.parse(entries.get('performance/summary.json').toString('utf8'))
  assert.equal(performance.recentCount, 3)
  const logs = JSON.parse(entries.get('logs/runtime.json').toString('utf8'))
  assert.deepEqual(logs, [{ at: 1700000000000, level: 'warn', message: 'dsh-tavern: 测试警告' }])
  assert.ok(entries.get('environment.json'))
  assert.ok(entries.get('README.txt').toString('utf8').includes('没有绑定到具体的 Tavern 对话'))
  assert.equal(entries.has('update/diagnostics.json'), false, '没有更新诊断时不应出现该条目')
})

test('插件界面故障只把已校验的插件名、原因写入现有运行日志并随诊断包导出', async () => {
  const handlers = createCardHandlers({})
  const runtimeLogs = createRuntimeLogBuffer()
  const undo = runtimeLogs.install()
  try {
    await handlers.recordPagePluginFailure({ kind: 'arbitrary text' })
    await handlers.recordPagePluginFailure({ kind: 'incomplete', issues: [
      { id: '@card/demo', reason: '插件脚本异常（SyntaxError）' },
      { id: 'dsh-test', reason: '服务端未注册前端模块' },
      { id: 'https://private.example', reason: 'HTTP 404 请求失败\nprivate story' }
    ] })
  } finally { undo() }
  const exportTavernLogs = createTavernLogExporter(minimalDeps({ runtimeLogs }))
  const result = await exportTavernLogs('', { format: 'buffer' })
  const logs = JSON.parse(readZipEntries(result.buffer).get('logs/runtime.json').toString('utf8'))
  assert.equal(logs.length, 1)
  assert.match(logs[0].message, /@card\/demo：插件脚本异常（SyntaxError）/)
  assert.match(logs[0].message, /dsh-test：服务端未注册前端模块/)
  assert.doesNotMatch(logs[0].message, /private|https|HTTP 404/)
})

test('没有绑定会话时也支持 base64 交付模式', async () => {
  const exportTavernLogs = createTavernLogExporter(minimalDeps())
  const result = await exportTavernLogs('')
  assert.equal(typeof result.base64, 'string')
  const entries = readZipEntries(Buffer.from(result.base64, 'base64'))
  assert.ok(entries.get('performance/summary.json'))
})

test('没有绑定会话时，更新诊断存在则一并打包并脱敏', async () => {
  const exportTavernLogs = createTavernLogExporter(minimalDeps({
    applicationUpdater: { diagnostics: () => ({ version: 1, lastCheck: { apiKey: ['sk', 'should', 'be', 'redacted', 'zzzzzzzz'].join('-') } }) }
  }))
  const result = await exportTavernLogs(undefined, { format: 'buffer' })
  const entries = readZipEntries(result.buffer)
  const update = JSON.parse(entries.get('update/diagnostics.json').toString('utf8'))
  assert.equal(update.lastCheck.apiKey, '[REDACTED]')
})

test('仍绑定到真实 Session 时，不受无会话分支影响：照常走原有导出路径', async () => {
  const chat = { id: 'chat-1', cardPath: 'cards/demo.json', messages: [] }
  const exportTavernLogs = createTavernLogExporter(minimalDeps({
    chatForSession: async id => (id === 'sess-1' ? chat : undefined),
    mvuDiagnostics: { read: async () => ({ records: [] }) },
    worldBooks: { bound: async () => null },
    readChatCard: async () => ({ name: '示范卡' }),
    readCardExtensions: async () => ({}),
    tavernRemoteAssets: { pinExtensions: async extensions => extensions }
  }))
  const result = await exportTavernLogs('sess-1', { format: 'buffer' })
  assert.match(result.filename, /dsh-tavern-diagnostics-sess-1\.zip/)
  const entries = readZipEntries(result.buffer)
  assert.ok(entries.get('mvu/diagnostics.json'))
})
