import test from 'node:test'
import assert from 'node:assert/strict'
import { imagePluginFixture } from './fixtures/image-plugin-runtime.mjs'
import { installTavernBridge } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/tavern-bridge.js'
import { stageImageProvider } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/model-provider.js'

function mockTavern({ readTurnData, saveTurnData } = {}) {
  return {
    apiVersion: 5,
    attach: async () => ({}),
    list: async () => [],
    getTurn: async () => ({ text: '雨夜，她望向窗外。', textVersion: 'version-1', card: { id: 'card-1', name: '测试卡' } }),
    promptSection: () => () => {},
    onTurnSettled: () => () => {},
    readTurnData: readTurnData ?? (async () => ({ data: { turn: 1, characters: [{ id: 'c1', appearance: '旧外貌' }] } })),
    saveTurnData: saveTurnData ?? (async () => {}),
  }
}

function planner({ response = '<image></image>', onCall = () => {} } = {}) {
  return { stream: args => {
    onCall(args)
    return (async function* () { yield { type: 'text-delta', text: response } })()
  } }
}

function userPrompt(call) {
  return call.messages[0].content.find(part => part.type === 'text').text
}

test('配图时机控制旧宿主的正文标记，关闭总开关停止规划和生图', async t => {
  let prompt
  let modelCalls = 0
  const tavern = { ...mockTavern(), promptSection(section) { prompt = section; return () => {} } }
  const fixture = await imagePluginFixture(t, { tavern, llm: planner({ onCall: () => { modelCalls++ } }), files: {
    'config.json': { autoImageGen: false, smartImageSelection: true, imageGenCount: 4, traitMode: 'all' },
  } })
  const runtime = await fixture.start({ imageEnabled: undefined })
  const initial = (await runtime.request('state')).body.config
  assert.equal(initial.imageEnabled, false)
  assert.equal(initial.smartImageSelection, false)
  assert.equal(initial.traitMode, 'auto')
  assert.equal(prompt?.name, 'auto-image-gen')
  assert.equal(prompt.text(), '')
  assert.match((await runtime.request('prompt-plan', { text: '雨夜列车' })).body.error, /生图插件已关闭/)
  assert.match((await runtime.request('generate', { tag: 'rain' })).body.error, /生图插件已关闭/)
  const stage = stageImageProvider(() => initial, () => { throw new Error('stage should not call the image provider') })
  assert.deepEqual(stage.models(), [])
  assert.equal(stage.status().ready, false)
  await assert.rejects(stage.generate({ prompt: 'rain' }), /生图插件已关闭/)
  assert.equal(modelCalls, 0)
  assert.equal((await runtime.request('config', { imageEnabled: true })).status, 200)
  assert.match(prompt.text(), /选出 4 个.*\n\nimage###<英文提示词>###/)
  assert.equal((await runtime.request('config', { plannerEnabled: false, autoImageGen: true, smartImageSelection: true, traitMode: 'all' })).status, 200)
  assert.equal(prompt.text(), '')
  const manual = (await runtime.request('state')).body.config
  assert.equal(manual.imageEnabled, true)
  assert.equal(manual.plannerEnabled, false)
  assert.equal(manual.smartImageSelection, false)
  assert.equal(manual.traitMode, 'auto')
  assert.equal((await runtime.request('config', { plannerEnabled: true, imageEnabled: false })).status, 200)
  assert.equal(prompt.text(), '', '配图总开关关着时不教模型写标记')
})

test('draw-turn 单次要求使用已有角色快照但不写回；空白要求保持原提示词兼容', async t => {
  const calls = []
  let reads = 0
  let writes = 0
  const historySnapshot = {
    version: 1, turn: 1, characters: { c1: {
      traits: { face: 'silver-white long hair' },
      current: { outfit: 'red raincoat', turn: 1, textVersion: 'version-1' },
    } }, changes: [],
  }
  const tavern = mockTavern({
    readTurnData: async () => { reads++; return { data: historySnapshot } },
    saveTurnData: async () => { writes++ },
  })
  const fixture = await imagePluginFixture(t, {
    config: { characterAutoUpdate: true }, tavern,
    definitions: { characters: [{ id: 'c1', name: '阿梅', match: 'A Mei', enabled: true,
      traits: { face: 'black hair' }, outfits: [{ id: 'o1', name: '常服', full: 'cream cardigan' }] }] },
    llm: planner({ onCall: args => calls.push(args) }),
  })
  const runtime = await fixture.start()
  const definitionsBefore = await fixture.read('definitions.json')

  const instructed = await runtime.request('draw-turn', { gameId: 'game-1', turn: 1, instruction: '俯视近景，抬手挡雨' })
  assert.equal(instructed.status, 200)
  assert.match(userPrompt(calls[0]), /雨夜，她望向窗外。\n\n<本次生图要求>\n俯视近景，抬手挡雨\n<\/本次生图要求>$/)
  assert.match(calls[0].system, /silver-white long hair/)
  assert.match(calls[0].system, /red raincoat/)
  assert.equal(reads, 1)
  assert.equal(writes, 0)

  const blank = await runtime.request('draw-turn', { gameId: 'game-1', turn: 1, instruction: ' \n\t ' })
  assert.equal(blank.status, 200)
  assert.equal(userPrompt(calls[1]), '雨夜，她望向窗外。')
  assert.equal(reads, 2)
  assert.equal(writes, 0, '空白要求没有改变角色状态时无需重复保存')
  assert.deepEqual(await fixture.read('definitions.json'), definitionsBefore)
})

test('draw-turn async:true 立即返回 drawId，按 id 轮询到结算，结果与同步请求一致', async t => {
  let releasePlanner
  const waitForPlanner = new Promise(resolve => { releasePlanner = resolve })
  const fixture = await imagePluginFixture(t, { tavern: mockTavern(), llm: { stream: () => (async function* () { await waitForPlanner; yield { type: 'text-delta', text: '<image></image>' } })() } })
  const runtime = await fixture.start()
  const started = await runtime.request('draw-turn', { gameId: 'game-1', turn: 1, async: true })
  assert.equal(started.status, 200)
  assert.ok(started.body.drawId)
  const pending = await runtime.request('draw-turn?id=' + started.body.drawId)
  assert.deepEqual(pending.body, { ok: true, settled: false })
  releasePlanner()
  let settled
  for (let i = 0; i < 100 && !settled?.body.settled; i++) {
    await new Promise(resolve => setTimeout(resolve, 20))
    settled = await runtime.request('draw-turn?id=' + started.body.drawId)
  }
  assert.equal(settled.body.settled, true)
  assert.equal(settled.body.status, 200)
  assert.equal(settled.body.result.ok, true)
  assert.equal((await runtime.request('draw-turn?id=nope')).status, 404)
  const refused = await runtime.request('draw-turn', { gameId: 'game-1', turn: 1, async: true, instruction: 7 })
  assert.equal(refused.status, 400)
})
test('draw-turn 对非字符串和超长要求返回 400，且不启动规划', async t => {
  let calls = 0
  const fixture = await imagePluginFixture(t, { tavern: mockTavern(), llm: planner({ onCall: () => calls++ }) })
  const runtime = await fixture.start()
  for (const instruction of [null, 42, {}, 'x'.repeat(2001)]) {
    const result = await runtime.request('draw-turn', { gameId: 'game-1', turn: 1, instruction })
    assert.equal(result.status, 400)
    assert.match(result.body.error, /instruction/)
  }
  assert.equal(calls, 0)
})

test('真实 draw-turn 路由对同轮普通请求与补充要求并发返回 409', async t => {
  let signalPlannerStarted
  let releasePlanner
  const plannerStarted = new Promise(resolve => { signalPlannerStarted = resolve })
  const waitForPlanner = new Promise(resolve => { releasePlanner = resolve })
  const fixture = await imagePluginFixture(t, {
    tavern: mockTavern(),
    llm: { stream: () => {
      signalPlannerStarted()
      return (async function* () {
        await waitForPlanner
        yield { type: 'text-delta', text: '<image></image>' }
      })()
    } },
  })
  const runtime = await fixture.start()
  const ordinary = runtime.request('draw-turn', { gameId: 'game-1', turn: 1 })
  await plannerStarted
  const instructed = await runtime.request('draw-turn', { gameId: 'game-1', turn: 1, instruction: '俯视近景' })
  assert.equal(instructed.status, 409)
  assert.match(instructed.body.error, /正在进行/)
  releasePlanner()
  assert.equal((await ordinary).status, 200)
})

test('自动配图显示规划进度，手动重试清除旧错误，取消不留失败提示', async t => {
  const turn = { gameId: 'g', turn: 1, textVersion: 'v1', text: '正文' }
  const notices = []
  let plan
  const bridge = installTavernBridge({
    tavern: {
      apiVersion: 5,
      getTurn: async () => turn,
      onTurnSettled: () => () => {},
      publishState({ name, data }) {
        if (name === 'turn-notice') notices.push(data?.turns[1] ?? null)
      },
    },
    attachments: {}, getConfig: () => ({}), logger: {},
    engine: { planMessage: input => plan(input) },
  })
  t.after(() => bridge.dispose())
  const manual = { ...turn, manual: true }
  const started = Promise.withResolvers()
  const response = Promise.withResolvers()
  plan = () => { started.resolve(); return response.promise }
  const auto = bridge.attachTurn(turn)
  await started.promise
  assert.equal(notices.at(-1).text, '正在整理画面…')
  assert.equal(notices.at(-1).failed, false)
  response.resolve({ plans: [], error: '模型不可用' })
  await auto
  assert.equal(notices.at(-1).failed, true)
  assert.match(notices.at(-1).text, /模型不可用.*重试/)

  plan = () => { throw new Error('连接失败') }
  await assert.rejects(bridge.attachTurn(manual), /连接失败/)
  assert.equal(notices.at(-2), null)
  assert.match(notices.at(-1).text, /连接失败.*重试/)
  plan = () => ({ plans: [] })
  await bridge.attachTurn(manual)
  assert.match(notices.at(-1).text, /规划没有产出画面/)

  plan = () => ({ plans: [], skipped: true, reason: '没有场景变化' })
  await bridge.attachTurn(turn)
  assert.equal(notices.at(-1).failed, false)
  assert.match(notices.at(-1).text, /没有场景变化/)
  const pending = Promise.withResolvers()
  const controller = new AbortController()
  plan = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    pending.resolve()
  })
  const background = bridge.attachTurn(turn, controller.signal)
  await pending.promise
  controller.abort()
  await assert.rejects(background, /已停止/)
  assert.equal(notices.at(-1), null)
})

test('有要求的同轮并发显式 busy；无要求手动重画仍替换自动任务', async () => {
  let releaseInstruction
  let markInstructionStarted
  const instructionStarted = new Promise(resolve => { markInstructionStarted = resolve })
  const calls = []
  const tavern = {
    apiVersion: 5,
    getTurn: async ({ turn }) => ({ textVersion: turn === 1 ? 'v1' : 'v2' }),
    list: async () => [],
    onTurnSettled: () => () => {},
  }
  const bridge = installTavernBridge({
    tavern, attachments: {}, getConfig: () => ({}), logger: {},
    engine: {
      getJob: () => null,
      planMessage: ({ manual, signal, instruction }) => {
        calls.push(manual ? 'manual' : 'auto')
        if (instruction) return new Promise(resolve => {
          releaseInstruction = () => resolve({ plans: [] })
          markInstructionStarted()
        })
        if (!manual) return new Promise(resolve => signal.addEventListener('abort', () => resolve({ plans: [] }), { once: true }))
        return Promise.resolve({ plans: [] })
      },
    },
  })
  try {
    const auto = bridge.attachTurn({ gameId: 'g', turn: 1, textVersion: 'v1', text: '正文' })
    await Promise.resolve()
    const manual = bridge.attachTurn({ gameId: 'g', turn: 1, textVersion: 'v1', text: '正文', manual: true })
    const results = await Promise.allSettled([auto, manual])
    assert.equal(results[1].status, 'fulfilled')
    assert.equal(results[0].status, 'rejected', '手动请求应取消原自动任务')
    assert.deepEqual(calls, ['manual'])

    const pending = bridge.attachTurn({ gameId: 'g', turn: 2, textVersion: 'v2', text: '正文', manual: true, instruction: '俯视' })
    await instructionStarted
    const busy = await bridge.attachTurn({ gameId: 'g', turn: 2, textVersion: 'v2', text: '正文', manual: true }).then(
      () => null, error => error,
    )
    assert.equal(busy?.statusCode, 409)
    releaseInstruction()
    await pending
  } finally {
    bridge.dispose()
  }
})

test('beforeImagePlan: planning a turn waits for the host to release it, then reads the turn again', async t => {
  const order = []
  let release
  const tavern = { ...mockTavern(), async getTurn(input) { order.push('getTurn'); return mockTavern().getTurn(input) },
    beforeImagePlan(input) { order.push(['gate', input.gameId, input.turn, input.manual, input.signal instanceof AbortSignal]); return new Promise(resolve => { release = resolve }) } }
  const fixture = await imagePluginFixture(t, { tavern, llm: planner({ onCall: () => order.push('plan') }) })
  const runtime = await fixture.start()
  const drawing = runtime.request('draw-turn', { gameId: 'game-1', turn: 1 })
  for (let i = 0; i < 200 && !release; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(release, 'the gate was asked')
  assert.ok(!order.includes('plan'), 'nothing is planned before the host releases the turn')
  release()
  assert.equal((await drawing).status, 200)
  const gate = order.findIndex(step => Array.isArray(step))
  assert.deepEqual(order[gate], ['gate', 'game-1', 1, true, true])
  assert.ok(order.indexOf('getTurn', gate) > gate && order.indexOf('plan') > order.indexOf('getTurn', gate), JSON.stringify(order))
})
