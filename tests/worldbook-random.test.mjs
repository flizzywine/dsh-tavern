import test from 'node:test'
import assert from 'node:assert/strict'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { projectWorldBookTemplates } from '../tavern-plugin/lib/domain/worldbook-recall.js'

import { UpstreamTemplateRuntime } from './fixtures/upstream-template-runtime.mjs'

const runtime = await UpstreamTemplateRuntime.create()
test('固定前缀稳定，随机运行时条目保留执行；同轮复用、新轮刷新', async () => {
  const entries = [
    { ref: 'fixed', constant: true, content: '固定规则', position: 4, depth: 2, order: 5 },
    { ref: 'open', constant: true, content: '<角色库>', position: 4, depth: 2, order: 10 },
    { ref: 'pool', constant: true, content: '<%= Math.random() %> {{roll 1d20}} {{random::甲,乙}}', position: 4, depth: 2, order: 20 },
    { ref: 'close', constant: true, content: '</角色库>', position: 4, depth: 2, order: 30 }
  ].map(e => ({ enabled: true, ...e }))
  const worldBook = { view: { entries } }
  const project = createForegroundWorldbook({ bound: async () => worldBook, runtime: async () => runtime, globalVariables: async () => ({}) })
  const chat = { messages: [{ role: 'assistant', greeting: true, turn: 1, text: '开场' }] }
  const a = await project({ chat, card: {}, userText: '继续' })
  assert.equal(a.error, null)
  assert.equal(a.prefixContext, '固定规则\n\n<角色库>\n\n</角色库>')
  assert.equal(a.context, a.virtualState.entries.pool.text)
  assert.match(a.virtualState.entries.pool.text, /^0\.\d+ \d+ [甲乙]$/)
  assert.deepEqual(a.refs, [])
  chat.worldBookRandomState = a.randomState
  const repeat = await project({ chat, card: {}, userText: '继续' })
  assert.equal(repeat.context, a.context)
  const background = await projectWorldBookTemplates({ worldBook, runtime, includeConstants: true, chat, card: {}, randomSeed: 'different-background-seed', randomOutputs: a.randomState.outputs })
  assert.match(background.foregroundContext, /<角色库>/)
  assert.ok(background.foregroundContext.includes(a.virtualState.entries.pool.text))
  chat.messages.push({ role: 'assistant', turn: 2, text: '正文' })
  const b = await project({ chat, card: {}, userText: '继续' })
  assert.equal(b.prefixContext, a.prefixContext)
  assert.notEqual(b.context, a.context)
  assert.notEqual(b.virtualState.entries.pool.text, a.virtualState.entries.pool.text)
})

test('time/date/pick/variable 宏均被排除出常驻稳定前缀，且嵌套 roll 与 setvar 只执行一次', async () => {
  const { constantWorldBookContext } = await import('../tavern-plugin/lib/domain/worldbook-recall.js')
  const entries = [
    { ref: 'pure', constant: true, content: '永久背景规则', order: 1 },
    { ref: 'timed', constant: true, content: '当前日期：{{isodate}}', order: 2 },
    { ref: 'picked', constant: true, content: '事件：{{pick::晴天,雨夜}}', order: 3 },
    { ref: 'nested', constant: true, content: '{{setvar::d::{{roll::1d6}}}}结果={{getvar::d}}', order: 4 }
  ].map(e => ({ enabled: true, ...e }))
  const worldBook = { view: { entries } }

  const constant = constantWorldBookContext({ worldBook })
  assert.deepEqual(constant.refs, ['pure'])
  assert.equal(constant.context, '永久背景规则')

  const project = createForegroundWorldbook({ bound: async () => worldBook, runtime: async () => runtime, globalVariables: async () => ({}) })
  const chat = { messages: [{ role: 'assistant', greeting: true, turn: 1, text: '开场' }] }
  const first = await project({ chat, card: {}, userText: '继续' })
  assert.equal(first.prefixContext, '永久背景规则')
  assert.match(first.virtualState.entries.timed.text, /^\d{4}-\d{2}-\d{2}|当前日期：\d{4}-\d{2}-\d{2}$/)
  assert.match(first.virtualState.entries.picked.text, /^事件：(晴天|雨夜)$/)
  assert.match(first.virtualState.entries.nested.text, /^结果=[1-6]$/)
  assert.ok(first.randomState.now > 0)
})

test('世界书普通条目透传 chatId，使 {{pick}} 在相同会话跨轮稳定', async () => {
  const choices = Array.from({ length: 40 }, (_, index) => 'v' + index).join(',')
  const worldBook = { view: { entries: [
    { ref: 'picked', constant: true, enabled: true, content: '事件：{{pick::' + choices + '}}', order: 1 }
  ] } }
  const chat = { id: 'chat-pick', messages: [] }
  const project = randomSeed => projectWorldBookTemplates({ worldBook, runtime, includeConstants: true, chat, card: {}, randomSeed })
  const textOf = result => result.renderedEntries.find(entry => entry.ref === 'picked').text
  const first = await project('turn-seed-1')
  const second = await project('turn-seed-2')
  assert.equal(textOf(first), textOf(second))
  assert.match(textOf(first), /^事件：v\d+$/)
})
