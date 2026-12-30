import assert from 'node:assert/strict'
import test from 'node:test'
import { backgroundRequestTemperature } from '../tavern-plugin/lib/domain/background-request-temperature.js'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'

for (const provider of ['moonshotai-cn', 'kimi-coding', 'deepseek-official', 'openai-codex']) test(`settlement omits inherited and explicit temperature for ${provider}`, () => {
  const input = { task: 'settlement', temperature: 0.1, selection: { provider } }
  const request = Object.freeze({ temperature: 0.4, messages: [], tools: [], maxTokens: 123, signal: new AbortController().signal })
  const projected = backgroundRequestTemperature(request, input)
  assert.equal(Object.hasOwn(projected, 'temperature'), false)
  for (const key of ['messages', 'tools', 'maxTokens', 'signal']) assert.equal(projected[key], request[key])
  assert.equal(request.temperature, 0.4, 'does not mutate host request')
})

for (const provider of ['openai-official', 'openai-codex', 'fixture']) test(`stage director uses default sampling for ${provider}`, () => {
  const input = { task: 'stage-director', selection: { provider } }
  const shared = Object.freeze({ messages: [], tools: [], maxTokens: 123, signal: new AbortController().signal, temperature: 0.7 })
  for (const request of [{}, shared]) {
    for (const job of [input, { ...input, temperature: 0.2 }]) {
      const projected = backgroundRequestTemperature(request, job)
      assert.equal(Object.hasOwn(projected, 'temperature'), false)
      for (const key of ['messages', 'tools', 'maxTokens', 'signal']) assert.equal(projected[key], request[key])
    }
  }
  assert.equal(shared.temperature, 0.7)
})

for (const provider of ['openai-official', 'openai-codex', 'fixture']) test(`candidate uses default sampling for ${provider}`, () => {
  const selection = { provider, model: provider === 'openai-official' ? 'gpt-6.3-astra' : 'fake' }
  const shared = Object.freeze({ temperature: 0.7, topP: 0.9, maxTokens: 123, messages: [], tools: [] })
  const { temperature: _temperature, ...remaining } = shared
  for (const overrides of [{}, { temperature: 0.8 }, { temperature: 0.95 }]) {
    const input = { task: 'candidate', selection, ...overrides }
    assert.deepEqual(backgroundRequestTemperature(shared, input), remaining)
    assert.deepEqual(backgroundRequestTemperature({}, input), {})
  }
})

test('character-design uses its configured temperature', () => {
  const input = { task: 'character-design', temperature: 0.2, selection: { provider: 'test' } }
  assert.equal(backgroundRequestTemperature({}, input).temperature, 0.2)
})

test('settleVariables passes no task temperature and makes no automatic retry', async () => {
  const calls = []
  const sentinel = new Error('scripted provider rejection')
  const module = createMvuSettlementModule({ runtime: { async settleMvuUpdate() { assert.fail('model failure must not apply variables') } }, model: { async run(input) { calls.push(input); throw sentinel } } })
  await assert.rejects(module.settleVariables({ operationId: 'temperature', chatId: 'c', branchId: 'b', basedOnRevision: 1,
    sessionId: 's', messageId: 0, swipeId: 0, storyText: '她站在门边。', currentVariables: { stat_data: { hp: 3 } },
    backgroundTasks: { characterDesign: true } }), /scripted provider rejection/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].task, 'settlement')
  assert.equal(Object.hasOwn(calls[0], 'temperature'), false)
  assert.deepEqual(calls[0].tools.map(tool => tool.name), ['mvu_submit_update'])
  assert.doesNotMatch(calls[0].system + calls[0].turnContext, /character design|character_design_/i)
})
