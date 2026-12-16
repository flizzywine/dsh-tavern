import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { applyWorldbookGateOverrides } from '../tavern-plugin/lib/domain/worldbook-gate.js'
import { createWorldbookFiles } from '../tavern-plugin/lib/domain/worldbook-files.js'
import { projectVirtualWorldbookPrefix, withdrawnEntryText } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'

const entry = (ref, content, extra) => ({ ref, title: ref, constant: true, enabled: true, content, ...extra })
const rule = (findRegex, replaceString) => ({ findRegex, replaceString, placement: [5], substituteRegex: 2 })
const gate = applyWorldbookGateOverrides([entry('gate', '原文', { enabled: false })], { gate: true }).entries[0]

function fixture(entries) {
  const worldBook = { view: { entries } }
  const chat = { sessionId: 'book', cardPath: 'book.json', messages: [], macroState: { userName: 'P+1', local: { x: 'value' } } }
  const card = { name: 'A.B' }
  const state = { worldBook, chat, card, regexScripts: [], executions: 0 }
  const runtime = { async render(_template, { scopes }) {
    state.executions++
    const text = '原文 A.B P+1' + (scopes.local.counter ? ' {{get_chat_variable::counter}}' : '')
    return { ok: true, scopes, text, activationRequests: [] }
  } }
  const create = () => createForegroundWorldbook({ bound: async () => worldBook, runtime: async () => runtime,
    globalVariables: async () => ({}), readRegexScripts: () => state.regexScripts })
  let project = create()
  state.run = async (requestKey = 'r1', restart = false) => {
    if (restart) project = create()
    const result = await project({ chat, card, requestKey, userText: '测试' })
    assert.equal(result.error, null)
    chat.worldBookVirtualState = JSON.parse(JSON.stringify(result.virtualState))
    return result
  }
  state.restore = () => projectVirtualWorldbookPrefix(worldBook, chat, { regexScripts: state.regexScripts, charName: card.name }).snapshots
  return state
}

test('门控条目首次删空不回填；已发送条目删空发一次撤回，关闭规则后可恢复', async () => {
  const f = fixture([gate])
  f.regexScripts = [rule('原文', '')]
  const first = await f.run()
  assert.equal(first.context, '')
  assert.equal(first.virtualState.entries.gate.text, '')
  assert.equal(f.restore(), '')
  f.regexScripts = []
  assert.equal((await f.run()).context, '原文')
  f.regexScripts = [rule('原文', '  ')]
  const cleared = await f.run('r2')
  assert.equal(cleared.context, withdrawnEntryText('gate'))
  assert.equal(cleared.virtualState.entries.gate.text, '')
  assert.equal(f.restore(), withdrawnEntryText('gate'))
  assert.equal((await f.run('r3', true)).context, '')
  f.regexScripts[0].disabled = true
  assert.equal((await f.run('r3')).context, '原文')
})

test('同一请求改规则从宏展开后的正文重投；新版本不会把旧结果带到下一轮', async () => {
  const f = fixture([entry('read', '原文 {{getvar::x}}')])
  f.regexScripts = [rule('原文', 'OLD')]
  const first = await f.run()
  f.regexScripts = [rule('原文', 'NEW')]
  const second = await f.run()
  assert.equal(second.virtualState.entries.read.text, 'NEW value')
  assert.deepEqual(second.changedVirtualRefs, ['read'])
  assert.equal(first.virtualState.entries.read.text, 'OLD value')
  const next = await f.run('r2', true)
  assert.equal(next.virtualState.entries.read.text, 'NEW value')
  assert.deepEqual(next.changedVirtualRefs, [])
})

test('同请求重启、改名和开关只重投正则，不重复运行模板或读取变化后的 Helper 变量', async () => {
  const f = fixture([entry('script', '<% execute() %>')])
  f.chat.variables = { counter: '1' }
  f.regexScripts = [rule('原文', '原文!'), rule('{{char}}', 'C'), rule('{{user}}', 'U')]
  assert.equal((await f.run()).context, '原文! C U 1')
  assert.equal(f.restore(), '原文! C U 1')
  f.chat.variables.counter = '2'
  f.chat.macroState.userName = '玩家'
  assert.equal((await f.run('r1', true)).context, '原文! C P+1 1')
  f.card.name = '角色'
  assert.equal((await f.run()).context, '原文! A.B P+1 1')
  f.regexScripts = []
  assert.equal((await f.run('r1', true)).context, '原文 A.B P+1 1')
  assert.equal(f.executions, 1)
  assert.equal((await f.run('r2')).context, '原文 A.B P+1 2')
  assert.equal(f.executions, 2)
})

test('查询文件和恢复前缀按当前规则读取同一快照，不污染持久化状态或二次替换', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'worldbook-regex-replay-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const f = fixture([entry('script', '<% execute() %>')])
  f.regexScripts = [rule('原文', '原文!')]
  await f.run()
  const prior = structuredClone(f.chat.worldBookVirtualState)
  const files = createWorldbookFiles({ directory, load: async () => f })
  const lookup = { scope: { session: { id: f.chat.sessionId } } }
  const read = () => files.readByKeyword({ keyword: 'script' }, lookup)
  assert.equal((await read()).text, '原文! A.B P+1')
  f.regexScripts = [rule('原文', '替换')]
  assert.equal((await read()).text, '替换 A.B P+1')
  assert.equal(f.restore(), '替换 A.B P+1')
  f.regexScripts = [rule('/.*/', '')]
  assert.equal((await read()).status, 'not_found')
  assert.equal(f.restore(), withdrawnEntryText('script'))
  f.regexScripts = []
  assert.equal((await read()).text, '原文 A.B P+1')
  assert.equal(f.restore(), '原文 A.B P+1')
  assert.deepEqual(f.chat.worldBookVirtualState, prior)
  assert.equal(f.executions, 1)
})

test('旧缓存：先前无正则时可重投；仅有旧正则输出时不套新规则或重跑控制器，下一轮刷新', async () => {
  const f = fixture([entry('script', '<% execute() %>')])
  const first = await f.run()
  const legacy = first.virtualState.entries.script
  assert.equal(legacy.projection.beforeRegex, null, '未被改写的正文仅保存一份投影文本')
  const oldReceipt = text => ({ text, beforeMacroState: legacy.projection.beforeMacroState, macroState: legacy.projection.macroState,
    activationRequests: [], effectful: true })
  f.chat.worldBookVirtualState.entries.script.projection = oldReceipt(legacy.text)
  f.regexScripts = [rule('原文', 'old')]
  assert.equal(f.restore(), 'old A.B P+1')
  const updated = await f.run('r1', true)
  assert.equal(updated.context, 'old A.B P+1')
  f.chat.worldBookVirtualState.entries.script.projection = oldReceipt('old A.B P+1')
  f.regexScripts = [rule('原文', 'now'), rule('old', 'wrong')]
  assert.doesNotMatch(f.restore(), /old|wrong/)
  const waiting = await f.run('r1', true)
  assert.ok(waiting.log.diagnostics.some(item => item.ref === 'script' && item.reason === 'legacy-regex-refresh-next-request'))
  assert.doesNotMatch(waiting.context, /old|wrong/)
  assert.equal(waiting.virtualState.entries.script.text, '')
  assert.equal((await f.run('r1', true)).virtualState.entries.script.text, '')
  f.regexScripts = []
  assert.equal((await f.run('r1', true)).virtualState.entries.script.text, '')
  f.regexScripts = [rule('原文', 'old')]
  assert.equal((await f.run('r1', true)).virtualState.entries.script.text, 'old A.B P+1')
  f.regexScripts = [rule('原文', 'now')]
  assert.equal(f.executions, 1)
  assert.equal((await f.run('r2')).context, 'now A.B P+1')
  assert.equal(f.executions, 2)
})

test('旧门控快照的空投影优先于错误回填的正文，开启或移除正则均能修正', async () => {
  const f = fixture([gate])
  f.regexScripts = [rule('原文', '')]
  await f.run()
  const old = f.chat.worldBookVirtualState.entries.gate
  Object.assign(old, { text: '原文', contextText: '原文', renderHash: 'old' })
  old.projection = { text: '', activationRequests: [], readerState: [], effectful: false }
  assert.doesNotMatch(f.restore(), /原文/)
  const cleared = await f.run('r1', true)
  assert.equal(cleared.context, withdrawnEntryText('gate'))
  f.regexScripts = []
  assert.equal((await f.run('r1', true)).context, '原文')
})

test('无执行回执的旧动态快照不重复执行控制器，下个请求自然重建', async () => {
  const f = fixture([entry('script', '<% execute() %>')])
  await f.run()
  delete f.chat.worldBookVirtualState.entries.script.projection
  f.regexScripts = [rule('原文', 'new')]
  assert.equal((await f.run('r1', true)).context, 'new A.B P+1')
  assert.equal(f.executions, 1)
  await f.run('r2')
  assert.equal(f.executions, 2)
})

test('本轮随机结果被正则清空后不能继续复用先前的非空正文', async () => {
  const f = fixture([entry('roll', '骰子 {{roll::1d1}}')])
  const first = await f.run()
  assert.equal(first.randomState.outputs.roll, '骰子 1')
  f.chat.worldBookRandomState = first.randomState
  f.regexScripts = [rule('骰子 1', '')]
  const cleared = await f.run()
  assert.equal(cleared.randomState.outputs.roll, '')
  assert.equal(cleared.context, withdrawnEntryText('roll'))
})

test('静态资料的自动注入和查阅共享实际正文版本；只在结果变化时解除冷却，清空后不提示', async t => {
  const f = fixture([entry('资料', '原文', { constant: false, primaryKeys: ['测试'] })])
  const directory = await mkdtemp(path.join(os.tmpdir(), 'worldbook-regex-cooldown-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const files = createWorldbookFiles({ directory, load: async () => f })
  const scope = { session: { id: f.chat.sessionId } }
  f.regexScripts = [rule('原文', 'OLD')]
  const first = await f.run()
  assert.match(first.automaticEntries[0].text, /OLD/)
  f.chat.messages.push({ role: 'assistant', turn: 1, worldbookEntries: first.automaticEntries })
  f.regexScripts = [rule('原文', 'OLD'), rule('无关', '其他')]
  assert.equal((await f.run('r2')).automaticEntries.length, 0)
  f.regexScripts = [rule('原文', 'NEW')]
  const next = await f.run('r3')
  assert.match(next.automaticEntries[0]?.text || '', /NEW/)
  assert.notEqual(next.automaticEntries[0].version, first.automaticEntries[0].version)
  const [row] = (await files.inspect({ scope })).files
  await files.refresh(scope)
  assert.equal(files.entryForLookup(scope, { id: row.lookupId }).version, next.automaticEntries[0].version)
  f.regexScripts = [rule('原文', '')]
  f.chat.messages = []
  const empty = await f.run('r4')
  assert.equal(empty.automaticEntries.length, 0)
  assert.equal(empty.titleHints, '')
})
