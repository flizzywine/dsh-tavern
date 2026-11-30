import assert from 'node:assert/strict'
import test from 'node:test'
import { createBackgroundNativeRuntime } from '../../../../tests/fixtures/background-native-runtime.mjs'
import { pluginMemberId, registerPluginMember } from '../../../lib/domain/background-members.js'
import { apply, name } from '../lib/index.js'

test('常驻导演用同一个原生子代理聊天、调用 Guide 工具和复盘', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  let nextGuide = '接着调查失踪案。\n让同伴根据证据逐步放下戒备。'
  let reply = '可以从信件来源切入。'
  const native = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    modelResponse(_input, count) {
      if (nextGuide === undefined) return [{ type: 'text', text: reply }]
      const text = nextGuide
      nextGuide = undefined
      return [{ type: 'tool-call', id: 'guide-' + count, name: 'set_guide', arguments: JSON.stringify({ text }) }]
    }
  })
  t.after(() => native.dispose())
  const handlers = new Map()
  let state, member, settled, guide, turn = 1
  const gameId = 'scene-parent'
  apply({
    effect: setup => t.after(setup()),
    tavern: {
      capabilities: { guideSource: 1 },
      member(input) { member = input; t.after(registerPluginMember({ ...input, owner: name })) },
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
        assert.equal(member.system, undefined)
        assert.equal(member.title, '侧边导演')
        assert.match(input.system, /你是互动小说的侧边导演/)
        const [{ execute, ...tool }] = input.tools
        return native.runBackground({
          sessionId: input.gameId, task: 'plugin', pluginName: name,
          member: pluginMemberId(name, input.member), persistent: true, ownPrefix: true,
          selection: { provider: 'scene-fixture', model: 'fixture-text' },
          system: input.system, taskText: input.prompt, messages: [], tools: [tool],
          onToolCall: async ({ name, arguments: args }) => {
            assert.equal(name, 'set_guide')
            return JSON.stringify(await execute(typeof args === 'string' ? JSON.parse(args) : args))
          },
          acceptWithoutText: input.acceptWithoutText, signal: input.signal
        })
      }
    }
  })
  const ask = (requestId, question) => handlers.get(name + '/send')({ gameId, requestId, question })
  const firstGuide = nextGuide
  const first = await ask('first', '让密信牵出失踪案，关系发展慢一点。')
  assert.ok(first.traceSessionId)
  assert.equal(first.turns[0].traceSessionId, first.traceSessionId)
  assert.equal(first.turns[0].applied, true)
  assert.match(JSON.stringify(native.requests[0].system), /set_guide/)
  assert.deepEqual(native.requests[0].tools.map(tool => tool.name), ['set_guide'])
  assert.equal(await guide({ gameId }), '【侧边导演 Guide】\n' + firstGuide)

  reply = '我们还可以聊聊失踪者最后一次露面。'
  const following = await ask('following', '脑暴一下其他方向，先不应用。')
  assert.equal(following.traceSessionId, first.traceSessionId)
  assert.equal(following.turns.at(-1).reply, reply)
  assert.equal(following.turns.at(-1).applied, false)
  assert.equal(following.guideText, firstGuide)

  turn = 2
  nextGuide = '先追查信件来历，关系维持原有戒备。'
  await settled({ gameId, turn })
  assert.equal(state.traceSessionId, first.traceSessionId)
  assert.match(JSON.stringify(native.requests.at(-1).messages), /按最新正文复盘当前 Guide/)
  assert.match(await guide({ gameId }), /先追查信件来历/)
  assert.deepEqual((await native.backgroundChildren()).map(child => child.id), [first.traceSessionId])
})
