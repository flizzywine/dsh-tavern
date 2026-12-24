import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// The native Mnemon module aborts Node on Windows (0xC0000409), so it is not loaded there.
const { createCardMemory } = process.platform === 'win32' ? {} : await import('../tavern-plugin/packages/dsh-tavern-card-memory/index.js')

async function fixture(t) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-memory-中文 空格-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  return { dataRoot, memory: createCardMemory({ dataRoot }), chat: { id: 'card-editor', mode: 'card', cardPath: 'cards/中文 卡片.json', sessionId: 'session-a' } }
}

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

test('appendRecall 在无记忆时不注入，有记忆时直接注入全部记忆全文且整个会话只注入一次', { skip: process.platform === 'win32' ? 'Native Mnemon dependency aborts with 0xC0000409' : false }, async t => {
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

  // 后续轮次 payload.messages 中已有 card-memory，不再重复注入
  const secondResult = await memory.appendRecall({
    chat,
    payload: { step: 1, messages: [userMsg, firstResult.messages[0], { role: 'user', content: [{ type: 'text', text: '再改第二段' }] }] },
    decision: { kind: 'enter', messages: [] }
  })
  assert.equal(secondResult.messages.length, 0)
})
