import assert from 'node:assert/strict'
import test from 'node:test'
import { createBackgroundNativeRuntime } from '../../../../tests/fixtures/background-native-runtime.mjs'
import { pluginMemberId, registerPluginMember } from '../../../lib/domain/background-members.js'
import { apply, name } from '../lib/index.js'

test('侧栏追问和自动复盘在同一个原生导演子代理运行', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  const output = {
    reply: '可以继续追查。',
    plan: { intent: '追查失踪案', framework: '追查失踪案的来龙去脉', progress: '已经发现信件', direction: '接着调查失踪案。' }
  }
  let replyText
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    modelResponse: () => [{ type: 'text', text: replyText ?? JSON.stringify(output) }]
  })
  t.after(() => native.dispose())
  const handlers = new Map()
  let state, member, settled, guide, turn = 1
  const gameId = 'scene-parent'
  apply({
    effect: setup => t.after(setup()),
    tavern: {
      capabilities: { guideSource: 1 },
      member(input) {
        member = input
        t.after(registerPluginMember({ ...input, owner: name }))
      },
      handle(key, handler) { handlers.set(key, handler) },
      guideSource({ text }) { guide = text },
      onTurnSettled(listener) { settled = listener },
      async readGameData() { return structuredClone(state) },
      async saveGameData({ data }) { state = structuredClone(data) },
      async getTurnState() { return { turn, textVersion: `version-${turn}` } },
      async getHistory() { return [{ turn, input: '看信', text: '旅人读到密信。' }] },
      async publishState() {},
      async runTask(input) {
        assert.equal(input.member, member.name)
        assert.equal(input.system, undefined)
        assert.doesNotMatch(input.prompt, /你是互动小说的剧情导演/)
        return native.runBackground({
          sessionId: input.gameId, task: 'plugin', pluginName: name,
          member: pluginMemberId(name, input.member), persistent: true, ownPrefix: true,
          selection: { provider: 'scene-fixture', model: 'fixture-text' },
          system: member.system, taskText: input.prompt, messages: [], tools: [], signal: input.signal
        })
      }
    }
  })
  const ask = (requestId, question, brainstormOnly) => handlers.get(name + '/send')({ gameId, requestId, question, brainstormOnly })
  const first = await ask('first', '让这封信牵出失踪案。')
  assert.ok(first.traceSessionId)
  assert.equal(first.turns[0].traceSessionId, first.traceSessionId)
  assert.equal(await guide({ gameId }), '【剧情导演 Guide】\n接着调查失踪案。')
  const following = await ask('following', '下一步该查哪里？')
  assert.equal(following.traceSessionId, first.traceSessionId)
  output.plan.direction = '尝试一条新的剧情方向。'
  const brainstorm = await ask('brainstorm', '看看有没有别的剧情走向。', true)
  assert.equal(brainstorm.traceSessionId, first.traceSessionId)
  assert.equal(brainstorm.turns.at(-1).applied, false)
  assert.equal(brainstorm.plan.direction, first.plan.direction)
  assert.equal(await guide({ gameId }), '【剧情导演 Guide】\n接着调查失踪案。')
  output.plan.direction = first.plan.direction

  replyText = '可以从信件来源或失踪者最后一次露面切入。你想聊哪条？'
  const plainBrainstorm = await ask('plain-brainstorm', '给我两个方向。', true)
  assert.equal(plainBrainstorm.turns.at(-1).reply, replyText)
  assert.equal(plainBrainstorm.turns.at(-1).applied, false)
  replyText = '从信件来源查起，能把调查自然带回当前场景。'
  const plainFollowup = await ask('plain-followup', '为什么选信件来源？')
  assert.equal(plainFollowup.turns.at(-1).reply, replyText)
  assert.equal(plainFollowup.plan.direction, first.plan.direction)

  replyText = undefined
  turn = 2
  await settled({ gameId, turn })
  assert.equal(state.traceSessionId, first.traceSessionId)
  assert.match(JSON.stringify(native.requests.at(-1).system), /你是互动小说的剧情导演/)
  assert.match(JSON.stringify(native.requests.at(-1).messages), /对照总纲和最新正文/)
  assert.deepEqual((await native.backgroundChildren()).map(child => child.id), [first.traceSessionId])

  turn = 3
  replyText = '可以继续观察目前的局势。'
  await assert.rejects(settled({ gameId, turn }), /未返回有效的安排/)
  assert.equal(state.anchor.turn, 2)

  turn = 1
  replyText = '{"reply":"缺少结束的 JSON"'
  await assert.rejects(ask('rewound', '回退后的走向是什么？'), /未返回有效的安排/)
  const newestInput = native.requests.at(-1).messages.filter(message => message.role === 'user').at(-1)
  const workOrder = newestInput.content.map(block => block.text || '').join('')
  assert.match(workOrder, /"正文已回退或改写":true/)
  assert.match(workOrder, /"剧情进度":""/)
  assert.doesNotMatch(workOrder, /已经发现信件/)
  assert.equal(state.traceSessionId, first.traceSessionId)
  assert.equal(await guide({ gameId }), '')
})
