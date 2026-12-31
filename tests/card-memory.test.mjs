import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'
import { appendSessionEvent, sessionEvents } from '../tavern-plugin/lib/domain/session-events.js'
// The native Mnemon module aborts Node on Windows (0xC0000409), so it is not loaded there.
const { createCardMemory } = process.platform === 'win32' ? {} : await import('../tavern-plugin/packages/dsh-tavern-card-memory/index.js')

async function fixture(t) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-memory-中文 空格-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  return { dataRoot, memory: createCardMemory({ dataRoot }), chat: { id: 'card-editor', mode: 'card', cardPath: 'cards/中文 卡片.json', sessionId: 'session-a' } }
}

test('共享改卡偏好能继续读取旧数据并保存至 16 KiB，超限修改保留原数据', { skip: process.platform === 'win32' ? 'Native Mnemon dependency aborts with 0xC0000409' : false }, async t => {
  const { createRuntimeMemorySource } = await import('dsh-mnemon-source-runtime')
  const { dataRoot, memory, chat } = await fixture(t)
  const legacyPreference = '保留原卡结构'
  const legacySource = createRuntimeMemorySource({ dataDir: join(dataRoot, 'card-memory', 'preferences') }).create({
    sourceInstanceKey: 'tavern-preferences', configuration: {},
    provenance: { packageName: 'dsh-mnemon-source-runtime', entryId: 'tavern-preferences' }
  })
  await legacySource.manage({ scope: {}, operation: 'mutate', mode: 'write', confirmed: true,
    input: { action: 'add', target: 'user', content: legacyPreference } })
  assert.deepEqual((await memory.search(chat)).preferences, [legacyPreference])

  const additional = Array.from({ length: 5 }, (_, index) => `${index} ${'保留细节'.repeat(247)}`)
  const preferences = [legacyPreference, ...additional]
  const storedBytes = entries => Buffer.byteLength(entries.join('\n§\n'), 'utf8')
  assert.ok(storedBytes(preferences) > 4096 && storedBytes(preferences) < 16384)
  for (const content of additional) await memory.preference(chat, { action: 'add', content })
  const otherCard = { ...chat, cardPath: 'cards/另一张.json' }
  assert.deepEqual((await createCardMemory({ dataRoot }).search(otherCard)).preferences, preferences)

  const remaining = 16384 - storedBytes([...preferences, ''])
  const lastPreference = '校'.repeat(Math.floor(remaining / 3)) + '!'.repeat(remaining % 3)
  preferences.push(lastPreference)
  assert.equal(storedBytes(preferences), 16384)
  await memory.preference(chat, { action: 'add', content: lastPreference })
  assert.deepEqual((await memory.search(chat)).preferences, preferences)
  await assert.rejects(memory.preference(chat, {
    action: 'replace', oldText: lastPreference, content: lastPreference + '!'
  }), { code: 'runtime-capacity', target: 'user', used: 16384, projected: 16385, limit: 16384 })
  assert.deepEqual((await createCardMemory({ dataRoot }).search(otherCard)).preferences, preferences)
})

test('card-specific errors never leak to other cards; shared experience is searchable and can be archived', { skip: process.platform === 'win32' ? 'Native Mnemon dependency aborts with 0xC0000409' : false }, async t => {
  const { dataRoot, memory, chat } = await fixture(t)
  const privateRow = await memory.experience(chat, { title: '中文状态栏空白', problem: '本卡金币字段错了', status: 'unverified' })
  const sharedRow = await memory.experience(chat, { scope: 'shared', title: '状态栏验证流程', problem: '静态校验不足', solution: '浏览器实测', status: 'unverified' })
  const other = { ...chat, cardPath: 'cards/另一张.json' }
  const reopened = createCardMemory({ dataRoot })
  const found = await reopened.search(other, '状态栏')
  assert.deepEqual(found.experiences.map(row => row.id), [sharedRow.document.id])
  await assert.rejects(reopened.experience(other, { id: privateRow.document.id, title: '越界更新' }))
  await assert.rejects(reopened.experience(other, { action: 'archive', id: privateRow.document.id }))
  await reopened.experience(other, { scope: 'shared', action: 'archive', id: sharedRow.document.id })
  assert.deepEqual((await reopened.search(other, '状态栏')).experiences, [])
  assert.equal((await reopened.search(chat, '金币')).experiences[0].id, privateRow.document.id)
})

test('tavern_memory 单工具路由偏好与经验操作，旧三工具不再注册', { skip: process.platform === 'win32' ? 'Native Mnemon dependency aborts with 0xC0000409' : false }, async t => {
  const { registerCardReadingTools } = await import('../tavern-plugin/lib/tools/card-reading.js')
  const { memory, chat } = await fixture(t)
  const registered = new Map()
  registerCardReadingTools({
    cardMemory: memory,
    chatForSession: async () => chat,
    str: value => String(value ?? ''),
    tools: { register: tool => registered.set(tool.name, tool) }
  })
  assert.equal(registered.has('tavern_memory'), true)
  for (const retired of ['tavern_memory_search', 'tavern_memory_preference', 'tavern_memory_experience']) assert.equal(registered.has(retired), false)
  const call = args => registered.get('tavern_memory').execute(args, { agent: { session: { id: chat.sessionId } } }).then(res => JSON.parse(res.report))
  await call({ action: 'preference_add', content: '保留原卡结构' })
  await call({ action: 'preference_replace', oldText: '保留原卡结构', content: '保留原卡开场' })
  const saved = await call({ action: 'experience_save', title: '面板报错', problem: '语法错', status: 'unverified' })
  const hit = await call({ action: 'search', query: '面板' })
  assert.deepEqual(hit.preferences, ['保留原卡开场'])
  assert.equal(hit.experiences[0].id, saved.document.id)
  await call({ action: 'experience_archive', id: saved.document.id })
  await call({ action: 'preference_remove', oldText: '保留原卡开场' })
  const empty = await call({ action: 'search', query: '面板' })
  assert.deepEqual(empty.preferences, [])
  assert.deepEqual(empty.experiences, [])
})

test('appendRecall 在无记忆时不注入，有记忆时直接注入全部记忆全文', { skip: process.platform === 'win32' ? 'Native Mnemon dependency aborts with 0xC0000409' : false }, async t => {
  const { memory, chat } = await fixture(t)
  const userMsg = { role: 'user', content: [{ type: 'text', text: '随便聊点别的无关话题' }] }
  const emptyResult = await memory.appendRecall({
    chat,
    payload: { step: 1, messages: [userMsg] },
    decision: { kind: 'enter', messages: [] }
  })
  assert.equal(emptyResult.messages.length, 0)

  const longProblem = '这是一段超过五百字的完整经验正文：' + '保留完整细节不要截断。'.repeat(60)
  await memory.preference(chat, { action: 'add', content: '保留原卡格式' })
  await memory.experience(chat, { title: '完整经验不截断', problem: longProblem, status: 'unverified' })
  const firstResult = await memory.appendRecall({
    chat,
    payload: { step: 1, messages: [userMsg] },
    decision: { kind: 'enter', messages: [] }
  })
  assert.equal(firstResult.messages.length, 1)
  assert.equal(firstResult.messages[0].source?.form, 'card-memory')
  const injectedText = firstResult.messages[0].content[0].text
  assert.match(injectedText, /保留原卡格式/)
  assert.ok(injectedText.includes(longProblem), '应直接注入记忆全文而不按关键词检索或截断')
})

test('原生卡片会话跨轮只召回一次，裁剪和恢复后保持已召回，独立会话可首次召回', {
  skip: process.platform === 'win32' || !process.env.DSH_BOOT_MODULE,
  timeout: 30000
}, async t => {
  const { dataRoot, memory, chat } = await fixture(t)
  await memory.preference(chat, { action: 'add', content: '保留原卡格式' })
  const host = await createInitializationNative(process.env.DSH_BOOT_MODULE, { assembleStablePrefix: false })
  t.after(() => host.dispose())
  let activeMemory = memory
  const claims = []
  host.ctx.on('agent/pre-step', async (payload, next) => {
    if (payload.step === 1) claims.push(payload.messages.map(message => message.id))
    return activeMemory.appendRecall({
      chat: { ...chat, sessionId: payload.agent.session.id }, payload, decision: await next()
    })
  })
  const isRecall = message => message.source?.form === 'card-memory'
  async function send(agent, id) {
    agent.followup({ id, role: 'user', content: [{ type: 'text', text: '继续改卡' }], source: { kind: 'human' } })
    await agent.whenIdle()
  }
  await send(host.target.agent, 'first')
  await send(host.target.agent, 'second')
  assert.deepEqual(claims, [['first'], ['second']])
  assert.deepEqual(host.requests.map(request => request.messages.filter(isRecall).length), [1, 1])

  // A persisted legacy recall may be outside the current surface after trimming.
  const { session } = host.target
  const recall = sessionEvents(session).find(event => event.type === 'user/message' && isRecall(event.data))
  appendSessionEvent(session, 'user/message', {
    id: 'trimmed-context', role: 'user', content: [{ type: 'text', text: 'Earlier context summary' }], source: { kind: 'human' }
  }, { surfaceOp: { op: 'replace', start: recall.seq, end: recall.seq }, sourceEventSeqs: [recall.seq] })
  assert.equal(session.deriveMessages().filter(isRecall).length, 0)
  await host.checkpoint()
  activeMemory = createCardMemory({ dataRoot })
  await host.continueWithAgent()
  assert.equal(host.requests.at(-1).messages.filter(isRecall).length, 0)
  assert.equal(sessionEvents(host.target.session).filter(event => event.type === 'user/message' && isRecall(event.data)).length, 1)

  const independent = await host.ctx.agents.create({
    sessionId: 'independent-card-session', agentOptions: { provider: 'initialization-fixture', model: 'text' }
  })
  try {
    await send(independent.agent, 'first-in-independent')
    assert.equal(host.requests.at(-1).messages.filter(isRecall).length, 1)
  } finally {
    await independent.dispose()
  }
})
