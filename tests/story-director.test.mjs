import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, name } from '../tavern-plugin/packages/dsh-tavern-story-director/lib/index.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'

const version = turn => 'version-' + turn
const direction = '让调查触及同伴之间的信任。'
const selection = { provider: 'configured', model: 'director-model' }
const writeGuide = (request, text = direction) => request.tools[0].execute({ text })

function fixture({ model = selection, history, storySettings } = {}) {
  const records = new Map(), handlers = new Map(), requests = [], openings = new Map()
  let timelineChanged, guide, injection, generating = false, savedOnly = false, live
  let generate = () => '可以从信件来源切入。', latest = 1
  const tavern = {
    capabilities: { guideSource: 1, taskHistoryRecall: 1 },
    handle(key, handler) { handlers.set(key, handler) },
    member() { return () => {} },
    guideSource({ text }) { guide = text },
    turnSection({ text }) { injection = text },
    onTurnSettled() { assert.fail('正文结算后导演应保持静默') },
    onTimelineChanged(listener) { timelineChanged = listener },
    async readGameData({ gameId }) {
      return structuredClone(records.get(gameId) ?? (gameId === 'game' && model
        ? { model, enabled: true, guideText: '', anchor: null, turns: [] } : null))
    },
    async saveGameData({ gameId, data }) { records.set(gameId, structuredClone(data)) },
    async getTurnState() { return { turn: latest, textVersion: version(latest), generating, settled: !savedOnly } },
    async getTurn({ turn }) { return turn <= latest ? { turn, textVersion: version(turn) } : null },
    async getStorySettingPrefix({ gameId }) { return storySettings?.(gameId, latest) ?? '' },
    async getHistory({ gameId, from, to }) {
      assert.ok(to - from < 50)
      const rows = history ? history({ gameId, from, to }) : [{ turn: to, input: '打开信', text: '旅人揭开信封。' }]
      return rows.filter(row => !savedOnly || row.turn !== latest)
    },
    async publishState({ name, data }) { if (name === 'director-run') live = data },
    async taskModels() { return { catalog: [{ provider: selection.provider, models: [{ id: selection.model }] }], background: null } },
    async runTask(request) {
      assert.equal(request.history, 'conversation')
      if (!openings.has(request.member)) openings.set(request.member, await request.opening())
      request = { ...request, system: request.system + '\n\n' + openings.get(request.member).prefix }
      requests.push(request)
      assert.deepEqual(request.tools.map(tool => tool.name), ['set_guide'])
      assert.deepEqual(request.historyRecall, { turn: latest, textVersion: version(latest) })
      return { text: await generate(request) }
    }
  }
  apply({ tavern, effect() {} })
  const call = (handler, args = {}) => handlers.get(name + '/' + handler)({ gameId: 'game', ...args })
  return {
    call, requests, live: () => live,
    ask: (requestId, question) => call('send', { requestId, question }),
    restore(state) { records.set('game', structuredClone(state)) },
    model(handler) { generate = handler },
    guide: (gameId = 'game', options) => guide({ gameId, ...options }),
    inject: (turn, storyTurn) => injection({ gameId: 'game', turn, storyTurn }),
    generating(value) { generating = value },
    savedOnly(value) { savedOnly = value },
    move(turn) { latest = turn },
    rollback(turn = latest) { latest = turn; return timelineChanged({ gameId: 'game', kind: 'rollback' }) },
    settle(turn) { latest = turn }
  }
}

test('只有玩家发消息才运行导演，使用独立模型', async () => {
  const f = fixture({ model: null })
  assert.equal((await f.call('models')).catalog[0].models[0].id, selection.model)
  await assert.rejects(f.ask('before-model', '从哪儿聊起？'), /请选择|请先/)
  await f.settle(2)
  assert.equal(f.requests.length, 0)
  await assert.rejects(f.call('set-model', { selection: { provider: 'other', model: 'missing' } }), /已不可用/)
  await f.call('set-model', { selection })
  f.model(request => { writeGuide(request); return '好。' })
  await f.ask('first', '应用悬疑走向')
  await f.settle(3)
  assert.deepEqual(f.requests.map(request => request.selection), [selection])
  assert.equal((await f.call('state', { gameId: 'another' })).model, undefined)
  assert.throws(() => f.call('set-model', { selection: null }), /独立模型/)
})

test('长线、短期和阻尼可以自然讨论，只有调用工具才注入纯文本 Guide', async () => {
  const f = fixture()
  const first = await f.ask('discuss', '先脑暴一下几个长期走向。')
  assert.equal(first.turns.at(-1).reply, '可以从信件来源切入。')
  assert.equal(first.turns.at(-1).applied, false)
  assert.match(f.requests[0].prompt, /旅人揭开信封/)
  assert.equal(await f.guide(), '')
  const combined = '让调查触及同伴之间的信任。\n保持同伴的自主反应，关系随证据逐步松动。'
  f.model(request => {
    assert.doesNotMatch(request.prompt, /先脑暴一下几个长期走向|旅人揭开信封/)
    assert.deepEqual(writeGuide(request, combined), { ok: true })
    assert.equal(request.acceptWithoutText(), true)
    return ''
  })
  const applied = await f.ask('apply', '用第一条，关系慢热一点。')
  assert.equal(applied.turns.at(-1).reply, '已更新 Guide。')
  assert.equal(applied.turns.at(-1).applied, true)
  assert.equal(await f.guide(), '【侧边导演 Guide】\n' + combined)
  assert.equal(await f.guide('another'), '')
  await f.ask('apply', '用第一条，关系慢热一点。')
  assert.equal(f.requests.length, 2)
})

test('手动 Guide 在同一剧情线保留，手动对话可以更新和清除', async () => {
  const f = fixture()
  f.model(request => { writeGuide(request); return '选这个方向。' })
  await f.ask('apply', '开始引导调查。')
  f.model(request => {
    assert.match(request.prompt, /让调查触及同伴之间的信任/)
    assert.equal(request.acceptWithoutText(), false)
    return '可以继续聊。'
  })
  await f.settle(2)
  assert.match(await f.guide(), /同伴之间的信任/)
  assert.equal(f.requests.length, 1)
  await f.ask('discuss-guide', '现在的安排是什么？')
  f.model(request => { writeGuide(request, '让同伴交换信件线索。'); return '' })
  await f.ask('update-guide', '应用交换线索的安排。')
  assert.match(await f.guide(), /交换信件线索/)
  f.model(request => { writeGuide(request, ''); return '' })
  assert.equal((await f.ask('clear', '清除 Guide。')).turns.at(-1).reply, '已清除 Guide。')
  assert.equal(await f.guide(), '')
  f.model(() => '')
  await f.settle(4)
  assert.equal(f.requests.length, 4)
})

test('暂停后明确应用 Guide 会恢复注入，撤回未完成输入仍将同一份 Guide 送入正文', async () => {
  const f = fixture()
  await f.call('set-enabled', { enabled: false })
  assert.equal((await f.ask('discussion', '先聊聊剧情。')).enabled, false)
  f.model(request => { writeGuide(request); return '' })
  const applied = await f.ask('apply', '应用这个走向。')
  assert.equal(applied.enabled, true)
  await f.rollback()
  assert.equal((await f.call('state')).turns.at(-1).beforeRewrite, undefined)

  const planner = createContextPlanner({ prompt: () => '', async guideSections(gameId, settings) {
    const text = await f.guide(gameId, settings)
    return text ? [{ text }] : []
  } })
  const body = await planner.plan({ purpose: 'body', chat: { sessionId: 'game', mode: 'story' }, card: { name: '角色' },
    guideRequest: { beforeBody: true } })
  assert.match(body.text, /<user_guide>[\s\S]*【侧边导演 Guide】\s*让调查触及同伴之间的信任。[\s\S]*<\/user_guide>/)
})

test('已写正文回退后，玩家可以将历史 Guide 直接应用到当前剧情', async () => {
  const f = fixture()
  f.move(2)
  f.model(request => { writeGuide(request); return '' })
  await f.ask('applied-in-old-story', '应用这个走向。')
  await f.rollback(1)
  const rewound = await f.call('state')
  assert.equal(rewound.guide, null)
  assert.deepEqual(rewound.recoverableGuide, { id: 'applied-in-old-story', direction })
  await assert.rejects(f.call('reapply-guide', { guideId: 'stale-id' }), /可重新应用的 Guide 已变化/)
  const applied = await f.call('reapply-guide', { guideId: rewound.recoverableGuide.id })
  assert.deepEqual(applied.anchor, { turn: 1, textVersion: version(1) })
  assert.equal(applied.recoverableGuide, null)
  assert.equal(await f.guide(), '【侧边导演 Guide】\n' + direction)
  assert.equal(f.requests.length, 1)
})

test('导演开局读取一次完整设定，之后聊天补读新正文', async () => {
  const rule = '<lorebook_constant>\n' + '灯'.repeat(6200) + '\n末尾的通行规则。\n</lorebook_constant>'
  const reads = []
  const f = fixture({ storySettings: (gameId, turn) => {
    assert.equal(gameId, 'game')
    reads.push(turn)
    return turn === 0 ? rule : '<character_description>\n正文后来换了设定。\n</character_description>'
  } })
  f.move(0)
  const first = await f.ask('setup', '角色是什么身份？')
  assert.match(first.lastRequest.system, /<故事设定>\n<lorebook_constant>/)
  assert.equal(first.lastRequest.system.length, 6000)
  assert.equal(first.lastRequest.systemTruncated, true)
  await f.settle(2)
  await f.ask('followup', '这两轮发生了什么？')
  const review = f.requests.at(-1)
  assert.match(review.prompt, /<最近正文>\n第 2 轮/)
  assert.match(review.system, /末尾的通行规则。\n<\/lorebook_constant>\n<\/故事设定>$/)
  assert.doesNotMatch(review.system, /正文后来换了设定/)
  const current = await f.call('state')
  assert.doesNotMatch(current.lastRequest.system, /<故事设定>/)
  assert.deepEqual(reads, [0])
})

test('本局资料注入最近已完成的正文，截略时提示使用原生正文召回', async () => {
  const older = '旅人在旧桥下发现了一把钥匙。'
  const current = '旅人走进塔楼。\n\n纸条写着 </本局资料> & <暗号>。'
  const longStory = '山'.repeat(2999) + '🌄' + '林'.repeat(6000) + '终于到了海边。'
  const history = [
    { turn: 1, text: older },
    { turn: 2, input: '打开门', text: current },
    { turn: 3, text: longStory }
  ]
  const f = fixture({ history: ({ gameId, from, to }) => {
    assert.equal(gameId, 'game')
    return history.filter(row => row.turn >= from && row.turn <= to)
  } })
  f.move(4)
  f.model(request => {
    assert.match(request.prompt, /^<本局资料>\n剧情目前到第 4 轮/)
    assert.match(request.prompt, /<最近正文>\n第 1 轮[\s\S]*第 2 轮[\s\S]*第 3 轮/)
    assert.match(request.prompt, /中段略/)
    assert.match(request.prompt, /终于到了海边。\n<\/正文>/)
    assert.match(request.prompt, /用 tavern_recall_history 查阅这一轮/)
    assert.match(request.prompt, /<当前Guide>\n目前没有生效的剧情引导。\n<\/当前Guide>\n<\/本局资料>/)
    assert.doesNotMatch(request.prompt, /version-4/)
    return '可以回头核对钥匙的下落。'
  })
  const first = await f.ask('look-up', '第一轮在哪里找到钥匙？')
  assert.equal(first.turns.at(-1).applied, false)
  assert.equal(await f.guide(), '')
  f.move(2)
  f.model(request => {
    assert.match(request.prompt, /旅人走进塔楼。\n\n纸条写着 &lt;\/本局资料&gt; &amp; &lt;暗号&gt;。/)
    return '这版剧情先写到塔楼。'
  })
  await f.ask('rewound-lookup', '回到塔楼之后呢？')
})

test('手动消息按顺序补齐中间完成的正文，之后不重复发送', async () => {
  const story = ['旅人走出客栈。', '港口已经封锁。', '钟楼发出警报。']
  const f = fixture({ history: ({ from, to }) => story.map((text, index) => ({ turn: index + 1, text }))
    .filter(row => row.turn >= from && row.turn <= to) })
  await f.ask('listen', '先说一下现在的情况。')
  await f.settle(3)
  assert.equal(f.requests.length, 1)
  await f.ask('resume', '接着聊。')
  const { prompt } = f.requests.at(-1)
  assert.match(prompt, /第 2 轮.*港口已经封锁。.*第 3 轮.*钟楼发出警报。/s)
  assert.doesNotMatch(prompt, /旅人走出客栈。/)
  await f.ask('again', '再聊一句。')
  assert.doesNotMatch(f.requests.at(-1).prompt, /港口已经封锁|钟楼发出警报/)
})

test('隔了超过一页正文后，聊天仍按轮补齐', async () => {
  const reads = []
  const f = fixture({ history: ({ from, to }) => {
    reads.push([from, to])
    return Array.from({ length: to - from + 1 }, (_, index) => ({ turn: from + index, text: `事件 ${from + index} 已发生。` }))
  } })
  await f.ask('before-gap', '聊聊开场。')
  f.move(55)
  await f.ask('after-gap', '聊聊后续。')
  assert.deepEqual(reads, [[1, 1], [2, 51], [52, 55]])
  assert.match(f.requests.at(-1).prompt, /事件 2 已发生。.*事件 55 已发生。/s)
})

test('非法工具参数、回复内容和版本变化都不会写入 Guide', async () => {
  const f = fixture()
  f.model(request => {
    assert.equal(writeGuide(request, '<% 写入状态 %>').ok, false)
    assert.equal(writeGuide(request, '长'.repeat(1601)).ok, false)
    return '{"plan":{"direction":"伪造方向"}}'
  })
  const discussion = await f.ask('discuss', '想试一个想法。')
  assert.equal(discussion.turns.at(-1).reply, '{"plan":{"direction":"伪造方向"}}')
  assert.equal(await f.guide(), '')
  f.model(request => { writeGuide(request); f.move(2); return '已提交。' })
  await assert.rejects(f.ask('stale', '用这个想法。'), /剧情已推进/)
  assert.equal(await f.guide(), '')
})

test('暂停能取消正在进行的 Guide 更新', async () => {
  const f = fixture()
  f.model(request => { writeGuide(request); return '好。' })
  await f.ask('first', '开始引导调查。')
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  f.model(request => { writeGuide(request, '这条安排已被取消。'); started.resolve(request.signal); return finish.promise })
  const reviewing = assert.rejects(f.ask('pending', '应用下一条。'), { name: 'AbortError' })
  const signal = await started.promise
  const pause = f.call('set-enabled', { enabled: false })
  assert.equal(signal.aborted, true)
  finish.resolve('已更新。')
  await Promise.all([reviewing, pause])
  assert.equal(await f.guide(), '')
  assert.equal((await f.call('set-enabled', { enabled: true })).guideText, direction)
})

test('重开会取消旧请求，清空本局对话和 Guide，并保留模型选择', async () => {
  const f = fixture()
  await f.call('set-model', { selection })
  f.model(request => { writeGuide(request); return '好。' })
  await f.ask('first', '开始引导调查。')
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  f.model(request => { writeGuide(request, '重开后不应写回这条 Guide。'); started.resolve(request.signal); return finish.promise })
  const oldSend = assert.rejects(f.ask('old', '试一个旧分支。'), { name: 'AbortError' })
  const signal = await started.promise
  const reopening = f.call('reset')
  assert.equal(signal.aborted, true)
  assert.equal(await f.guide(), '')
  finish.resolve('旧回复。')
  const reset = await reopening
  await oldSend
  assert.deepEqual(reset.turns, [])
  assert.equal(reset.guideText, '')
  assert.deepEqual(reset.model, selection)
  assert.equal(await f.guide(), '')
  await assert.rejects(f.ask('late', '旧页面上的发送。'), /对话已重开/)
  f.model(request => {
    assert.match(request.prompt, /旅人揭开信封/)
    assert.doesNotMatch(request.prompt, /开始引导调查|试一个旧分支/)
    return '从当前正文重聊。'
  })
  const after = await f.call('send', { requestId: 'new', question: '重新聊。', conversationId: reset.conversationId })
  assert.equal(after.turns.length, 1)
})

test('导演聊天时正文继续推进，放弃过期的更新并在下次聊天补读', async () => {
  const f = fixture()
  f.model(request => { writeGuide(request); return '好。' })
  await f.ask('first', '开始引导调查。')
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  f.model(request => { writeGuide(request, '暂时走旧方向。'); started.resolve(); return finish.promise })
  await f.settle(2)
  const oldReview = assert.rejects(f.ask('pending', '继续这个安排。'), /剧情已推进/)
  await started.promise
  await f.settle(3)
  assert.match(await f.guide(), /同伴之间的信任/)
  f.model(request => { writeGuide(request, '让调查转向失踪者的去向。'); return '' })
  finish.resolve('收到。')
  await oldReview
  assert.equal(f.requests.length, 2)
  await f.ask('fresh', '改走失踪者的方向。')
  assert.match(await f.guide(), /失踪者的去向/)
  assert.equal(f.requests.length, 3)
})

test('旧计划迁入导演对话，回退时不把旧进度和 Guide 当成现状', async () => {
  const f = fixture()
  f.restore({ enabled: true, model: selection, anchor: { turn: 2, textVersion: version(2) }, turns: [],
    plan: { intent: '调查失踪案', framework: '最后揭晓失踪者出走的原因', progress: '已找到未保存的证据', direction } })
  assert.equal(await f.guide(), '')
  const before = await f.call('state')
  assert.equal(before.guideText, direction)
  assert.match(before.turns.at(-1).reply, /最后揭晓失踪者出走的原因/)
  f.model(request => {
    assert.match(request.prompt, /正文经历了回退或改写/)
    assert.match(request.prompt, /<当前Guide>\n目前没有生效的剧情引导。/)
    assert.doesNotMatch(request.prompt, /未保存的证据/)
    return '可以聊新的走法。'
  })
  const after = await f.ask('rewound', '回退后重新聊聊。')
  assert.equal(after.plan, undefined)
  assert.equal(await f.guide(), '')
})

test('队列按保存的正文推进，失败、同轮重生成与回退复用对应条目', async () => {
  const story = [{ turn: 1, text: '开场。' }]
  const f = fixture({ model: null, history: ({ from, to }) => story.filter(row => row.turn >= from && row.turn <= to) })
  const [first, second, third] = ['发现旧地图', '确认地图标记', '去码头调查']
  await f.call('set-queue', { items: [first, second, third] })
  assert.match(await f.inject(2), /发现旧地图/)
  assert.match(await f.inject(5), /发现旧地图/)
  assert.equal((await f.call('state')).injectionQueue.used, 0)
  f.move(5)
  f.savedOnly(true)
  assert.equal((await f.call('state')).injectionQueue.used, 1)
  assert.match(await f.inject(6), /确认地图标记/)
  assert.match(await f.inject(7, 5), /发现旧地图/)
  f.savedOnly(false)
  story.push({ turn: 5, text: '找到地图。' }, { turn: 7, text: '确认标记。' })
  f.move(7)
  assert.match(await f.inject(8), /去码头调查/)
  await assert.rejects(f.call('set-queue', { items: ['旧草稿'], used: 1 }), /正文已推进/)
  f.generating(true)
  await assert.rejects(f.call('set-queue', { items: ['旧草稿'], used: 2 }), /等当前正文保存/)
  await f.rollback(5)
  assert.match(await f.inject(9), /确认地图标记/)
  assert.equal(f.requests.length, 0)
})

test('导演可在玩家要求时设置队列，清空剩余项保留已用条目', async () => {
  const f = fixture()
  f.model(request => {
    assert.equal(request.tools[0].execute({ queue: ['<% 无效模板 %>'] }).ok, false)
    assert.deepEqual(request.tools[0].execute({ queue: ['打开信封', '记录地址'] }), { ok: true })
    return ''
  })
  const scheduled = await f.ask('schedule', '按刚才的安排设置注入队列。')
  assert.equal(scheduled.turns.at(-1).reply, '已设置注入队列。')
  assert.match(await f.inject(2), /打开信封/)
  f.move(2)
  await f.call('set-queue', { items: [], used: 1 })
  assert.equal(await f.inject(3), '')
  assert.match(await f.inject(4, 2), /打开信封/)
})
