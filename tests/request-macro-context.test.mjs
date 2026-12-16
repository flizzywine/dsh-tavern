import assert from 'node:assert/strict'
import test from 'node:test'
import { presetModelContext, resolveRuntimePresetMacros } from '../tavern-plugin/lib/domain/runtime-presets.js'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { constantWorldBookContext } from '../tavern-plugin/lib/domain/worldbook-recall.js'
import { compileHelperGenerate, helperGenerationHistory } from '../tavern-plugin/lib/domain/helper-generation-prompts.js'

test('Helper 生成裁剪历史后仍读取真实楼层和候选，忽略已隐藏的原生行', async () => {
  const chat = { cardName: 'Bob', messages: [
    { role: 'user', text: 'first' },
    { role: 'assistant', text: 'answer', swipeId: 1, swipes: ['other', 'answer', 'draft'] },
    { role: 'assistant', text: 'hidden', tavernHidden: true }
  ] }
  const messages = await compileHelperGenerate({ max_chat_history: 1 }, { chat, history: helperGenerationHistory(chat),
    card: { name: 'Bob', description: 'id={{lastMessageId}} {{currentSwipeId}}/{{lastSwipeId}}' } })
  assert.ok(messages.some(row => row.content.includes('id=1 2/3')))
  assert.ok(!messages.some(row => row.content.includes('hidden')))
})

test('Helper generate 透传 chatId，使 pick 按会话稳定而非按字符名回退', async () => {
  const choices = Array.from({ length: 40 }, (_, index) => 'v' + index).join(',')
  const run = id => compileHelperGenerate({}, { chat: { id, cardName: 'Bob', messages: [], macroState: { userName: 'Player' } },
    history: [], card: { name: 'Bob', description: 'pick={{pick::' + choices + '}}' } })
  const textOf = messages => messages.find(row => row.content.startsWith('pick='))?.content
  const first = await run('chat-a')
  const repeat = await run('chat-a')
  const other = await run('chat-b')
  assert.match(textOf(first), /^pick=v\d+$/)
  assert.equal(textOf(first), textOf(repeat))
  assert.notEqual(textOf(first), textOf(other))
})

test('模型预算优先显式值，按路由扣留输出；未知时诊断而不伪造容量', async () => {
  const preset = { middle: { entries: [{ content: '{{maxPrompt}}' }] } }
  const selection = { provider: 'p', model: 'A' }
  const resolved = []
  const llm = { async resolveModelInfo(provider, model) {
    resolved.push([provider, model])
    return { context: { contextWindow: 32000 }, defaultMaxTokens: 6000 }
  } }
  assert.deepEqual(await presetModelContext(null, selection, llm), { model: 'A' })
  assert.deepEqual(await presetModelContext(preset, { ...selection, maxPrompt: 123 }, llm), { model: 'A', maxPrompt: 123 })
  assert.deepEqual(await presetModelContext(preset, selection, llm), { model: 'A', maxPrompt: 26000 })
  assert.deepEqual(await presetModelContext(preset, { ...selection, model: 'B', maxTokens: 500 }, llm), { model: 'B', maxPrompt: 31500 })
  assert.deepEqual(resolved, [['p','A'], ['p','B']])
  const warnings = []
  assert.deepEqual(await presetModelContext(preset, selection, null, undefined, text => warnings.push(text)), { model: 'A' })
  assert.match(warnings[0], /maxPrompt/)
})

test('直接预设解析透传运行时元数据，静态段不随选路变化', () => {
  const entry = { role: 'system', content: '{{model}}/{{maxPrompt}}/{{lastGenerationType}}' }
  const { snapshot } = resolveRuntimePresetMacros({ front: { entries: [entry] }, back: { entries: [entry] } },
    { model: 'M', maxPrompt: 4096, lastGenerationType: 'normal' })
  assert.equal(snapshot.back.text, 'M/4096/normal')
  assert.equal(snapshot.front.text, entry.content)
})

test('动态世界书读取本轮玩家和输入，而非上一轮或临时系统文本', async () => {
  const entries = [{ ref: 'x', constant: true, enabled: true, order: 1, content: '人设={{persona}}/末句={{lastMessage}}/{{lastUserMessage}}/{{lastMessageId}}' }]
  const project = createForegroundWorldbook({ bound: async () => ({ view: { entries } }),
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }), globalVariables: async () => ({}) })
  const chat = { sessionId: 'x', playerPersona: { description: 'doctor' }, messages: [{ role: 'assistant', text: 'B' }] }
  const result = await project({ chat, card: { name: 'Bob' }, turn: 2, userText: 'hey' })
  assert.equal(result.error, null)
  assert.equal(result.virtualState.entries.x.text, '人设=doctor/末句=hey/hey/1')
})

test('只有世界书要求模型预算时才查询一次，不把选路信息写入常驻前缀', async () => {
  const worldBook = { view: { entries: [{ ref: 'budget', constant: true, enabled: true, content: '模型={{model}}/{{maxPrompt}}' }] } }
  const requests = []
  const project = createForegroundWorldbook({ bound: async () => worldBook,
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }), globalVariables: async () => ({}),
    resolveWorldbookBudget: async chat => { requests.push(chat.sessionId); return { model: 'M', maxPrompt: 5000 } } })
  const base = { chat: { sessionId: 'game', messages: [] }, card: {}, userText: 'hi' }
  assert.equal(constantWorldBookContext({ worldBook }).context, '')
  assert.equal((await project({ ...base, requestKey: 'one', turnMacros: { model: 'M' } })).context, '模型=M/5000')
  assert.equal((await project({ ...base, requestKey: 'two', turnMacros: { model: 'N', maxPrompt: 100 } })).context, '模型=N/100')
  assert.deepEqual(requests, ['game'])
})
