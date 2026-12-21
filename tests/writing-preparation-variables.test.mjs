import assert from 'node:assert/strict'
import test from 'node:test'
import { createWritingPreparation } from '../tavern-plugin/lib/domain/writing-preparation.js'
import { createWritingPreparationSources } from '../tavern-plugin/lib/domain/writing-preparation-sources.js'

const stat_data = {
  game: {
    schemaVersion: 3,
    meta: { revision: 1, branchKey: 'current-branch' },
    player: { balance: 42, secretInventory: 'unrelated' },
    characters: {
      char_001: { name: '林婉', occupation: '律师', recentGoal: '找到钥匙', hobby: '摄影' },
      char_002: { name: '陈夏', occupation: '医生', recentGoal: '寻找病历' }
    }
  }
}
const previous = structuredClone(stat_data)
previous.game.meta.revision = 0
previous.game.player.balance = 30
const frame = {
  turn: 2,
  source: { regenerationMaterials: { generationState: { messageVariables: { stat_data } } } }
}
const chat = {
  mvu: { enabled: true },
  messages: [previous, stat_data].map(state => ({
    role: 'assistant', text: '剧情。', variables: [{ stat_data: state }]
  }))
}
const args = { gameId: 'game', frame, chat, signal: new AbortController().signal }
const readSources = createWritingPreparationSources({ chatForSession: async () => chat })

test('white glove requires a query and searches individual variable facts inside a namespace', async () => {
  const sources = readSources(args)
  for (const query of [undefined, '  ', 'game', 'schemaVersion', 'branchKey', 'revision', '未知人 occupation']) {
    assert.deepEqual(await sources.variables({ query }), [], query)
  }
  assert.deepEqual(await sources.variables({ query: '林婉' }), [
    { title: 'game', text: 'game的characters的char_001的name为 林婉。' }
  ])
  assert.deepEqual(await sources.variables({ query: 'char_001 林婉 occupation recentGoal' }), [{
    title: 'game',
    text: 'game的characters的char_001的occupation为 律师。\ngame的characters的char_001的recentGoal为 找到钥匙。'
  }])
  assert.deepEqual(await sources.variables({ query: 'balance' }), [
    { title: '上轮变量变化', text: 'game的player的balance为 42。' }
  ])
})

test('white glove keeps variable lookup receipts private and hands off only submitted prose', async () => {
  const preparation = createWritingPreparation({
    allowed: async () => true,
    readSources,
    runAgent: async (_owner, { tools: [read, submit] }, _context, onToolResult) => {
      const call = query => {
        const result = read(query).then(text => ({ ok: true, text }))
        onToolResult('read_variable_summary', result)
        return result.then(({ text }) => text)
      }
      assert.match(await call({}), /^没有查到资料。/)
      const occupation = await call({ query: '林婉 occupation' })
      assert.match(occupation, /char_001的occupation为 律师/)
      const overlap = await call({ query: 'char_001 occupation recentGoal' })
      assert.match(overlap, /钥匙/)
      assert.doesNotMatch(overlap, /occupation/)
      assert.equal(await call({ query: '林婉 occupation' }), '命中的变量已在本轮查询结果中。')
      const fallback = await call({ query: '林婉 不存在字段' })
      assert.match(fallback, /未找到精确字段[\s\S]*char_001的hobby为 摄影/)
      assert.throws(() => submit({ facts: ['char_001的职业是律师。'] }), /简短的剧情事实/)
      assert.deepEqual(submit({ facts: ['林婉是律师，最近在找钥匙。', '林婉是律师，最近在找钥匙。'] }), { accepted: true })
    }
  })
  preparation.register('white-glove', {
    prepare: ({ readVariables, submitVariableFacts, runAgent }) => runAgent({ tools: [readVariables, submitVariableFacts] })
  })
  const entry = await preparation.forGame(args.gameId)
  const { material } = await preparation.prepare(entry, { ...args, context: { messages: [] } })
  assert.equal(material, '【当前状态】\n林婉是律师，最近在找钥匙。')
})

test('white glove receives the settled delta before tools run and can hand it off without a lookup', async () => {
  const preparation = createWritingPreparation({
    allowed: async () => true,
    readSources,
    runAgent: async (_owner, task) => {
      assert.match(task.prompt, /<variable_changes>[\s\S]*\/game\/player\/balance = 42/)
      assert.doesNotMatch(task.prompt, /secretInventory|branchKey/)
      assert.deepEqual(task.tools[0].execute({ facts: ['玩家账户里还剩 42 元。'] }), { accepted: true })
    }
  })
  preparation.register('white-glove', {
    prepare: ({ submitVariableFacts, runAgent }) => runAgent({
      prompt: '找正文需要的资料。',
      tools: [{ name: 'submit_variable_facts', execute: submitVariableFacts }]
    })
  })
  const entry = await preparation.forGame(args.gameId)
  const { material } = await preparation.prepare(entry, { ...args, context: { messages: [] } })
  assert.equal(material, '【当前状态】\n玩家账户里还剩 42 元。')
})

test('white glove skips unchanged variable tool and triggers single-shot stop on worldbook-only lookups', async () => {
  const unchangedChat = {
    mvu: { enabled: true },
    messages: [stat_data, stat_data].map(state => ({
      role: 'assistant', text: '剧情。', variables: [{ stat_data: state }]
    }))
  }
  const unchangedSources = createWritingPreparationSources({
    chatForSession: async () => unchangedChat,
    worldbookForChat: async () => ({ view: { entries: [{ ref: 'w1', title: '新地点', primaryKeys: ['新地点'], content: '港口码头。' }] } })
  })
  const previousState = {
    id: 'prev:inject',
    role: 'user',
    content: [{ type: 'text', text: '【当前状态】\n林婉是律师。' }],
    source: { kind: 'plugin:dsh-tavern-pure-writer', form: 'inject', trace: { turn: 1 } }
  }
  let sawVarTool = true
  let stoppedAfterWorldbook = false
  const preparation = createWritingPreparation({
    allowed: async () => true,
    readSources: unchangedSources,
    runAgent: async (_owner, task, _context, onToolResult) => {
      sawVarTool = task.tools.some(tool => tool.name === 'read_variable_summary')
      const find = task.tools.find(tool => tool.name === 'find_worldbook')
      const res = find.execute({ query: '新地点' }).then(text => ({ ok: true, text }))
      onToolResult('find_worldbook', res)
      await res
      stoppedAfterWorldbook = Boolean(task.stopToolsWhen?.())
    }
  })
  preparation.register('white-glove', {
    prepare: ({ findWorldbook, readVariables, runAgent }) => runAgent({
      prompt: '查资料。',
      variableFactsFromReply: true,
      tools: [
        { name: 'find_worldbook', execute: findWorldbook },
        { name: 'read_variable_summary', execute: readVariables }
      ]
    })
  })
  const entry = await preparation.forGame(args.gameId)
  const { material } = await preparation.prepare(entry, {
    ...args,
    chat: unchangedChat,
    context: { messages: [previousState], preparation: { system: '', snapshot: '' } }
  })
  assert.equal(sawVarTool, false)
  assert.equal(stoppedAfterWorldbook, true)
  assert.equal(material, '【世界书 · 新地点】\n港口码头。')
})
