import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, name } from '../tavern-plugin/packages/dsh-tavern-story-director/lib/index.js'
import { guideForTurn } from '../tavern-plugin/packages/dsh-tavern-story-director/lib/injection-queue.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'

const version = turn => 'version-' + turn
const direction = '让调查触及同伴之间的信任。'
const GUIDE_PREFIX = '【侧边导演方向参考（仅作本轮大致走向参考；具体场景衔接、节奏、台词、角色反应与细节请结合当前剧情和人物性格自由发挥，不必机械照搬）】\n'
const selection = { provider: 'configured', model: 'director-model' }
const toolOf = (request, toolName) => request.tools.find(tool => tool.name === toolName)
const readQueue = (request, args = {}) => toolOf(request, 'get_guide').execute(args)
const writeQueue = (request, items = [direction], action = 'replace') => toolOf(request, 'set_guide').execute({ action, items })

function fixture({ model = selection, history, storySettings, characterDesign = false } = {}) {
  const records = new Map(), handlers = new Map(), requests = [], openings = new Map()
  const characterCalls = []
  let timelineChanged, guide, generating = false, savedOnly = false, live, publishedDirector
  let generate = () => '可以从信件来源切入。', latest = 1
  const tavern = {
    capabilities: { guideSource: 1, taskHistoryRecall: 1, ...(characterDesign ? { characterDesignTools: 1 } : {}) },
    handle(key, handler) { handlers.set(key, handler) },
    member() { return () => {} },
    guideSource({ text }) { guide = text },
    turnSection() { assert.fail('Guide 队列应统一走 guideSource，不再注册独立 turnSection') },
    onTurnSettled() { assert.fail('正文结算后导演应保持静默') },
    onTimelineChanged(listener) { timelineChanged = listener },
    ...(characterDesign ? {
      async getCharacterDesigns() {
        characterCalls.push(['list'])
        return { revision: 1, updatedAt: 100, characters: [{ name: '沈砚舟', aliases: ['青灯客'], identity: '渡口守灯人', narrativeRole: '引路人', updatedAt: 100, sections: [] }] }
      },
      async readCharacterDesign(args) {
        characterCalls.push(['read', args])
        return { ok: true, worldbook: [{ ref: 'entry:1', title: '城镇', keys: ['城镇'], generated: false }], characters: [] }
      },
      async saveCharacterDesign(args) {
        characterCalls.push(['save', args])
        return { name: args.name, created: true, worldbook: { scope: 'worldbook-and-current-chat', name: args.name, created: true } }
      },
      async removeCharacterDesign(args) {
        characterCalls.push(['remove', args])
        return { name: args.name, worldbookRemoved: true, worldbookEdited: false }
      }
    } : {}),
    async readGameData({ gameId }) {
      return structuredClone(records.get(gameId) ?? (gameId === 'game' && model
        ? { model, turns: [] } : null))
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
    async publishState({ name, data }) {
      if (name === 'director-run') live = data
      if (name === 'director') publishedDirector = data
    },
    async taskModels() { return { catalog: [{ provider: selection.provider, models: [{ id: selection.model }] }], background: null } },
    async runTask(request) {
      assert.equal(request.history, 'conversation')
      if (!openings.has(request.member)) openings.set(request.member, await request.opening())
      assert.equal(request.fromUser, true)
      request = {
        ...request,
        system: request.system + '\n\n' + openings.get(request.member).prefix,
        prompt: [request.context, request.prompt].filter(Boolean).join('\n\n')
      }
      requests.push(request)
      const expectedTools = characterDesign
        ? ['get_guide', 'set_guide', 'get_character_design', 'save_character_design', 'remove_character_design']
        : ['get_guide', 'set_guide']
      assert.deepEqual(request.tools.map(tool => tool.name), expectedTools)
      assert.deepEqual(request.historyRecall, { turn: latest, textVersion: version(latest) })
      return { text: await generate(request) }
    }
  }
  apply({ tavern, effect() {} })
  const call = (handler, args = {}) => handlers.get(name + '/' + handler)({ gameId: 'game', ...args })
  return {
    call, requests, characterCalls, live: () => live, publishedDirector: () => publishedDirector,
    ask: (requestId, question) => call('send', { requestId, question }),
    restore(state) { records.set('game', structuredClone(state)) },
    model(handler) { generate = handler },
    guide: (gameId = 'game', options = {}) => guide({ gameId, ...options }),
    guideAt: (turn, storyTurn) => guide({ gameId: 'game', turn, ...(storyTurn === undefined ? {} : { storyTurn }) }),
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
  f.model(async request => { await writeQueue(request); return '好。' })
  await f.ask('first', '应用悬疑走向')
  await f.settle(3)
  assert.deepEqual(f.requests.map(request => request.selection), [selection])
  assert.equal((await f.call('state', { gameId: 'another' })).model, undefined)
  assert.throws(() => f.call('set-model', { selection: null }), /独立模型/)
})

test('长线、短期和阻尼可以自然讨论，只有调用 set_guide 才写入 Guide 队列并保留多行', async () => {
  const f = fixture()
  const first = await f.ask('discuss', '先脑暴一下几个长期走向。')
  assert.equal(first.turns.at(-1).reply, '可以从信件来源切入。')
  assert.equal(first.turns.at(-1).applied, false)
  assert.match(f.requests[0].prompt, /旅人揭开信封/)
  assert.equal(await f.guide(), '')
  const combined = '让调查触及同伴之间的信任。\n保持同伴的自主反应，关系随证据逐步松动。'
  f.model(async request => {
    assert.doesNotMatch(request.prompt, /先脑暴一下几个长期走向|旅人揭开信封/)
    assert.deepEqual(await writeQueue(request, [combined]), {
      ok: true, pendingCount: 1, queue: [{ position: 1, turn: 2, text: combined }]
    })
    assert.equal(request.acceptWithoutText(), true)
    return ''
  })
  const applied = await f.ask('apply', '用第一条，关系慢热一点。')
  assert.equal(applied.turns.at(-1).reply, '已更新 Guide 队列（待用 1 条）。')
  assert.equal(applied.turns.at(-1).applied, true)
  assert.deepEqual(applied.turns.at(-1).appliedQueue, [combined])
  assert.equal(await f.guide(), GUIDE_PREFIX + combined)
  assert.equal(await f.guideAt(2), GUIDE_PREFIX + combined)
  assert.equal(await f.guide('another'), '')
  await f.ask('apply', '用第一条，关系慢热一点。')
  assert.equal(f.requests.length, 2)
})

test('set_guide 支持 append、insert、update、remove 与 replace，按任意位置编辑队列且进入正文 user_guide 通道', async () => {
  const f = fixture()
  f.model(async request => { await writeQueue(request, [direction], 'append'); return '先排下一轮。' })
  await f.ask('apply-1', '先安排下一轮调查。')
  f.model(async request => {
    assert.match(request.prompt, /<Guide队列>[\s\S]*1\. \[预计第 2 轮\] 让调查触及同伴之间的信任。[\s\S]*<\/Guide队列>/)
    assert.equal((await toolOf(request, 'set_guide').execute({ items: ['漏了 action'] })).ok, false)
    assert.equal((await toolOf(request, 'set_guide').execute({ action: 'append', items: [] })).ok, false)
    assert.equal((await toolOf(request, 'set_guide').execute({ action: 'insert', position: 9, items: ['越界'] })).ok, false)
    assert.equal((await toolOf(request, 'set_guide').execute({ action: 'update', position: 3, text: '越界' })).ok, false)
    assert.equal((await toolOf(request, 'set_guide').execute({ action: 'remove', position: 3 })).ok, false)
    assert.deepEqual(await writeQueue(request, ['让同伴交换信件线索。'], 'append'), {
      ok: true, pendingCount: 2,
      queue: [
        { position: 1, turn: 2, text: direction },
        { position: 2, turn: 3, text: '让同伴交换信件线索。' }
      ]
    })
    return ''
  })
  const appended = await f.ask('append-2', '再把下下轮追加到队尾。')
  assert.equal(appended.turns.at(-1).reply, '已追加到 Guide 队列（当前待用 2 条）。')
  assert.deepEqual(appended.guideQueue.pending, [direction, '让同伴交换信件线索。'])

  // 在第 2 位插入中间过渡轮，并修改第 1 条内容，再删除第 3 条
  f.model(async request => {
    const setGuide = toolOf(request, 'set_guide')
    assert.deepEqual(await setGuide.execute({ action: 'insert', position: 2, items: ['先在雨夜发现异动。'] }), {
      ok: true, pendingCount: 3,
      queue: [
        { position: 1, turn: 2, text: direction },
        { position: 2, turn: 3, text: '先在雨夜发现异动。' },
        { position: 3, turn: 4, text: '让同伴交换信件线索。' }
      ]
    })
    assert.deepEqual(await setGuide.execute({ action: 'update', position: 1, text: '微调第 1 条方向。' }), {
      ok: true, pendingCount: 3,
      queue: [
        { position: 1, turn: 2, text: '微调第 1 条方向。' },
        { position: 2, turn: 3, text: '先在雨夜发现异动。' },
        { position: 3, turn: 4, text: '让同伴交换信件线索。' }
      ]
    })
    assert.deepEqual(await setGuide.execute({ action: 'remove', position: 3 }), {
      ok: true, pendingCount: 2,
      queue: [
        { position: 1, turn: 2, text: '微调第 1 条方向。' },
        { position: 2, turn: 3, text: '先在雨夜发现异动。' }
      ]
    })
    return ''
  })
  const edited = await f.ask('edit-array', '插一轮过渡，改一下第 1 条，删掉第 3 条。')
  assert.deepEqual(edited.guideQueue.pending, ['微调第 1 条方向。', '先在雨夜发现异动。'])

  f.model(request => {
    assert.match(request.prompt, /1\. \[预计第 2 轮\] 微调第 1 条方向。\n2\. \[预计第 3 轮\] 先在雨夜发现异动。/)
    assert.equal(request.acceptWithoutText(), false)
    return '可以继续聊。'
  })
  await f.ask('discuss-guide', '现在的安排是什么？')

  await f.rollback()
  assert.equal((await f.call('state')).turns.at(-1).beforeRewrite, undefined)
  const planner = createContextPlanner({ prompt: () => '', async guideSections(gameId, settings) {
    const text = await f.guide(gameId, settings)
    return text ? [{ text }] : []
  } })
  const body = await planner.plan({ purpose: 'body', chat: { sessionId: 'game', mode: 'story' }, card: { name: '角色' },
    guideRequest: { beforeBody: true, turn: 2, storyTurn: 2 } })
  assert.match(body.text, /<user_guide>[\s\S]*【侧边导演方向参考[\s\S]*微调第 1 条方向。[\s\S]*<\/user_guide>/)

  f.model(async request => { await writeQueue(request, [], 'replace'); return '' })
  assert.equal((await f.ask('clear', '清空 Guide。')).turns.at(-1).reply, '已清空待用 Guide。')
  assert.equal(await f.guideAt(2), '')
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
    assert.match(request.prompt, /<Guide队列>\n目前没有待用的 Guide。\n<\/Guide队列>\n<\/本局资料>/)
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

test('非法工具参数、回复内容和版本变化都不会写入 Guide 队列', async () => {
  const f = fixture()
  f.model(async request => {
    assert.equal((await writeQueue(request, ['<% 写入状态 %>'])).ok, false)
    assert.equal((await writeQueue(request, ['长'.repeat(1601)])).ok, false)
    assert.equal((await toolOf(request, 'set_guide').execute({ action: 'replace', items: 'not-an-array' })).ok, false)
    return '{"plan":{"direction":"伪造方向"}}'
  })
  const discussion = await f.ask('discuss', '想试一个想法。')
  assert.equal(discussion.turns.at(-1).reply, '{"plan":{"direction":"伪造方向"}}')
  assert.equal(await f.guide(), '')
  f.model(async request => {
    f.move(2)
    assert.equal((await writeQueue(request)).ok, false)
    return '已提交。'
  })
  await assert.rejects(f.ask('stale', '用这个想法。'), /剧情已推进/)
  assert.equal(await f.guide(), '')
})

test('重开会取消旧请求，清空本局对话和 Guide 队列，并保留模型选择', async () => {
  const f = fixture()
  await f.call('set-model', { selection })
  f.model(async request => { await writeQueue(request); return '好。' })
  await f.ask('first', '开始引导调查。')
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  f.model(async request => { await writeQueue(request, ['重开后不应写回这条 Guide。']); started.resolve(request.signal); return finish.promise })
  const oldSend = assert.rejects(f.ask('old', '试一个旧分支。'), { name: 'AbortError' })
  const signal = await started.promise
  const reopening = f.call('reset')
  assert.equal(signal.aborted, true)
  assert.equal(await f.guide(), '')
  finish.resolve('旧回复。')
  const reset = await reopening
  await oldSend
  assert.deepEqual(reset.turns, [])
  assert.deepEqual(reset.guideQueue, { used: [], pending: [], usedCount: 0 })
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
  f.model(async request => { await writeQueue(request, [direction, '继续查线索。']); return '好。' })
  await f.ask('first', '开始引导调查。')
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  f.model(async request => {
    started.resolve()
    const reply = await finish.promise
    assert.equal((await writeQueue(request, ['暂时走旧方向。'])).ok, false)
    return reply
  })
  await f.settle(2)
  const oldReview = assert.rejects(f.ask('pending', '继续这个安排。'), /剧情已推进/)
  await started.promise
  await f.settle(3)
  finish.resolve('收到。')
  await oldReview
  assert.equal(f.requests.length, 2)
  f.model(async request => { await writeQueue(request, ['让调查转向失踪者的去向。']); return '' })
  await f.ask('fresh', '改走失踪者的方向。')
  assert.match(await f.guideAt(4), /失踪者的去向/)
  assert.equal(f.requests.length, 3)
})

test('旧计划迁入导演对话，不再残留旧的 Guide 文本', async () => {
  const f = fixture()
  f.restore({ enabled: true, model: selection, anchor: { turn: 2, textVersion: version(2) }, turns: [],
    plan: { intent: '调查失踪案', framework: '最后揭晓失踪者出走的原因', progress: '已找到未保存的证据', direction } })
  assert.equal(await f.guide(), '')
  const before = await f.call('state')
  assert.match(before.turns.at(-1).reply, /最后揭晓失踪者出走的原因/)
  f.model(request => {
    assert.match(request.prompt, /<Guide队列>\n目前没有待用的 Guide。/)
    assert.doesNotMatch(request.prompt, /未保存的证据/)
    return '可以聊新的走法。'
  })
  const after = await f.ask('rewound', '回退后重新聊聊。')
  assert.equal(after.plan, undefined)
  assert.equal(await f.guide(), '')
})

test('Guide 队列按保存的正文推进，失败、同轮重生成、回退与空轮后再追加都准确命中', async () => {
  const story = [{ turn: 1, text: '开场。' }]
  const f = fixture({ model: null, history: ({ from, to }) => story.filter(row => row.turn >= from && row.turn <= to) })
  const [first, second, third] = ['发现旧地图\n保留细节', '确认地图标记', '去码头调查']
  await f.call('set-queue', { items: [first, second, third] })
  assert.equal(await f.guideAt(2), GUIDE_PREFIX + first)
  assert.equal(await f.guideAt(5), GUIDE_PREFIX + first)
  assert.equal((await f.call('state')).guideQueue.usedCount, 0)
  f.move(5)
  f.savedOnly(true)
  const savedState = await f.call('state')
  assert.deepEqual(savedState.guideQueue.used, [{ turn: 5, text: first }])
  assert.deepEqual(savedState.guideQueue.pending, [second, third])
  assert.match(await f.guideAt(6), /确认地图标记/)
  assert.match(await f.guideAt(7, 5), /发现旧地图\n保留细节/)
  f.savedOnly(false)
  story.push({ turn: 5, text: '找到地图。' }, { turn: 7, text: '确认标记。' })
  f.move(7)
  assert.match(await f.guideAt(8), /去码头调查/)
  await assert.rejects(f.call('set-queue', { items: ['旧草稿'], used: 1 }), /正文已推进/)
  f.generating(true)
  await assert.rejects(f.call('set-queue', { items: ['旧草稿'], used: 2 }), /等当前正文保存/)
  f.generating(false)
  await f.rollback(5)
  assert.match(await f.guideAt(9), /确认地图标记/)

  // 队列消耗完并空跑几轮后，再追加新条目不应被立即计为已用
  story.splice(2)
  await f.call('set-queue', { items: ['先查门锁'], used: 1 })
  story.push({ turn: 6, text: '查了门锁。' }, { turn: 7, text: '空轮一。' }, { turn: 8, text: '空轮二。' })
  f.move(8)
  const exhausted = await f.call('state')
  assert.deepEqual(exhausted.guideQueue.used, [{ turn: 5, text: first }, { turn: 6, text: '先查门锁' }])
  assert.deepEqual(exhausted.guideQueue.pending, [])
  assert.equal(await f.guideAt(9), '')
  const refilled = await f.call('set-queue', { items: ['夜间潜入码头'], used: 2 })
  assert.deepEqual(refilled.guideQueue.pending, ['夜间潜入码头'])
  assert.match(await f.guideAt(9), /夜间潜入码头/)
  assert.match(await f.guideAt(10, 6), /先查门锁/)
  assert.equal(await f.guideAt(10, 7), '')
  assert.equal(f.requests.length, 0)
})

test('导演可在玩家要求时设置队列，清空剩余项保留已用条目；set_guide 执行后立即落盘并推送到界面', async () => {
  const story = [{ turn: 1, text: '开场。' }, { turn: 2, text: '打开了信封。' }]
  const f = fixture({ history: ({ from, to }) => story.filter(row => row.turn >= from && row.turn <= to) })
  const toolDone = Promise.withResolvers(), finishReply = Promise.withResolvers()
  f.model(async request => {
    const setGuide = toolOf(request, 'set_guide')
    assert.equal((await setGuide.execute({ action: 'replace', items: ['<% 无效模板 %>'] })).ok, false)
    assert.deepEqual(await setGuide.execute({ action: 'replace', items: ['打开信封', '记录地址'] }), {
      ok: true, pendingCount: 2,
      queue: [
        { position: 1, turn: 2, text: '打开信封' },
        { position: 2, turn: 3, text: '记录地址' }
      ]
    })
    toolDone.resolve()
    return finishReply.promise
  })
  const pending = f.ask('schedule', '按刚才的安排设置 Guide 队列。')
  await toolDone.promise
  // 导演还在继续流式回复时，Guide 队列就已经落盘并推送到侧栏状态
  assert.deepEqual(f.publishedDirector().guideQueue.pending, ['打开信封', '记录地址'])
  assert.match(await f.guideAt(2), /打开信封/)
  finishReply.resolve('')
  const scheduled = await pending
  assert.equal(scheduled.turns.at(-1).reply, '已更新 Guide 队列（待用 2 条）。')
  f.move(2)
  // 推进一轮后，导演可以用 get_guide 查看全部待用项或指定 position 的单条（不含已用历史，且不触发 applied）
  f.model(async request => {
    assert.doesNotMatch(request.prompt, /已用 1 条/)
    const allPending = await readQueue(request)
    assert.deepEqual(allPending, {
      ok: true,
      currentTurn: 2,
      pendingCount: 1,
      pending: [{ position: 1, turn: 3, text: '记录地址' }]
    })
    const single = await readQueue(request, { position: 1 })
    assert.deepEqual(single, {
      ok: true,
      currentTurn: 2,
      pendingCount: 1,
      item: { position: 1, turn: 3, text: '记录地址' }
    })
    assert.equal((await readQueue(request, { position: 2 })).ok, false)
    assert.equal(request.acceptWithoutText(), false)
    return '下一轮待用「记录地址」。'
  })
  const inspected = await f.ask('inspect', '帮我核对一下第 1 条待用 Guide。')
  assert.equal(inspected.turns.at(-1).applied, false)
  await f.call('set-queue', { items: [], used: 1 })
  assert.equal(await f.guideAt(3), '')
  assert.match(await f.guideAt(4, 2), /打开信封/)
})

test('侧边导演集成人物设计工具：支持查询、保存、删除，并拦截正文生成中的写操作', async () => {
  const f = fixture({ characterDesign: true })
  const profile = {
    name: '沈砚舟',
    aliases: ['青灯客'],
    identity: '渡口守灯人',
    personality: '寡言谨慎，重诺护短',
    appearance: '灰麻长衣，衣领别着铜叶徽章',
    speechStyle: '语句简短克制，习惯先问来意',
    narrativeRole: '在雾夜为旅人引路，也可能卷入旧案调查'
  }
  f.model(async request => {
    assert.equal(request.maxToolCalls, 24)
    assert.equal((await toolOf(request, 'get_character_design').execute({})).ok, true)
    assert.equal((await toolOf(request, 'get_character_design').execute({ name: '沈砚舟' })).ok, true)
    f.generating(true)
    assert.equal((await toolOf(request, 'save_character_design').execute(profile)).ok, false)
    assert.equal((await toolOf(request, 'remove_character_design').execute({ name: '沈砚舟' })).ok, false)
    f.generating(false)
    const saved = await toolOf(request, 'save_character_design').execute(profile)
    assert.equal(saved.ok, true)
    assert.equal(saved.name, '沈砚舟')
    assert.equal(request.acceptWithoutText(), true)
    return ''
  })
  const created = await f.ask('design-1', '请设计守灯人沈砚舟。')
  assert.equal(created.turns.at(-1).reply, '已保存人物档案并写入本局世界书：沈砚舟。')
  assert.deepEqual(created.turns.at(-1).savedCharacters, ['沈砚舟'])
  assert.equal(created.characterCount, 1)
  assert.deepEqual(f.characterCalls.filter(([kind]) => kind !== 'list').map(([kind]) => kind), ['read', 'read', 'save'])

  const listed = await f.call('characters')
  assert.equal(listed.characters[0].name, '沈砚舟')
  const edited = await f.call('save-character', { ...profile, appearance: '改换银羽徽章' })
  assert.equal(edited.saved.name, '沈砚舟')
  assert.equal(edited.archive.characters.length, 1)
  const deletedByPanel = await f.call('remove-character', { name: '沈砚舟' })
  assert.equal(deletedByPanel.removed.name, '沈砚舟')
  f.generating(true)
  await assert.rejects(f.call('save-character', profile), /生成完成后/)
  await assert.rejects(f.call('remove-character', { name: '沈砚舟' }), /生成完成后/)
  f.generating(false)

  f.model(async request => {
    const removed = await toolOf(request, 'remove_character_design').execute({ name: '沈砚舟' })
    assert.equal(removed.ok, true)
    assert.equal(request.acceptWithoutText(), true)
    return ''
  })
  const deleted = await f.ask('design-2', '删除沈砚舟的人物档案。')
  assert.equal(deleted.turns.at(-1).reply, '已删除人物档案：沈砚舟。')
  assert.deepEqual(deleted.turns.at(-1).removedCharacters, ['沈砚舟'])
})

test('长存档新开或重开对话时收束未读正文并提示按需召回，总上下文不超限', async () => {
  const totalTurns = 700
  const history = Array.from({ length: totalTurns }, (_, index) => {
    const turn = index + 1
    return {
      turn,
      input: `第 ${turn} 轮玩家行动：` + '推进调查并观察四周动静。'.repeat(12),
      text: `第 ${turn} 轮正文开头。` + '长篇剧情描写。'.repeat(260) + `第 ${turn} 轮正文结尾。`
    }
  })
  const f = fixture({
    history: ({ from, to }) => history.filter(row => row.turn >= from && row.turn <= to)
  })
  f.move(totalTurns)
  await f.ask('long-save-open', '现在剧情推进到哪了？')
  const firstContext = f.requests.at(-1).context
  assert.ok(firstContext.length <= 80000, `期望 context 不超过 80000 字，实际 ${firstContext.length}`)
  assert.match(firstContext, /更早的未读正文（第 1 至第 \d+ 轮，共 \d+ 轮）因篇幅限制已省略，需要查阅时请用 tavern_recall_history/)
  assert.match(firstContext, /第 700 轮/)
  assert.match(firstContext, /第 700 轮正文开头。/)
  assert.match(firstContext, /第 700 轮正文结尾。/)
  assert.doesNotMatch(firstContext, /第 1 轮正文开头。/)

  const reset = await f.call('reset')
  const heavyQueue = Array.from({ length: 24 }, (_, idx) => `队列${idx + 1}: ` + '&<>'.repeat(500))
  await f.call('set-queue', { items: heavyQueue })
  history[totalTurns - 1] = {
    turn: totalTurns,
    input: '&<>'.repeat(130),
    text: '&<>'.repeat(2500)
  }
  await f.call('send', { requestId: 'long-save-reopen', question: '重开后再看一眼。', conversationId: reset.conversationId })
  const reopenedContext = f.requests.at(-1).context
  assert.ok(reopenedContext.length <= 80000, `期望重开后 context 不超过 80000 字，实际 ${reopenedContext.length}`)
  assert.match(reopenedContext, /第 700 轮/)
  assert.match(reopenedContext, /请用 get_guide 查看完整待用队列/)
})

test('guideForTurn 空队列与单条已消费时短路不查历史，同时保留重生成、开场、无保存版本、回退与多条排队语义', async () => {
  const makeTavern = (rows = []) => {
    const calls = []
    return {
      calls,
      tavern: {
        async getHistory({ gameId, from, to }) {
          calls.push({ gameId, from, to })
          return rows.filter(row => row.turn >= from && row.turn <= to)
        }
      }
    }
  }

  // 1. 空队列查未来轮：直接短路返回空，不查历史
  {
    const { tavern, calls } = makeTavern([{ turn: 11, text: 'saved' }])
    const queue = { used: [], pending: [], afterTurn: 10 }
    const latest = { turn: 1000, textVersion: 'v1000' }
    assert.equal(await guideForTurn(tavern, 'game', queue, latest, 1001), '')
    assert.equal(await guideForTurn(tavern, 'game', queue, latest, undefined), '')
    assert.equal(calls.length, 0)
  }

  // 2. 单条已消费查未来轮（latest 在 afterTurn 之后、有已保存版本且非开场）：安全短路返回空，不查历史
  {
    const { tavern, calls } = makeTavern([{ turn: 11, text: 'saved' }])
    const queue = { used: [], pending: ['only-one'], afterTurn: 10 }
    const latest = { turn: 1000, textVersion: 'v1000', greeting: false }
    assert.equal(await guideForTurn(tavern, 'game', queue, latest, 1001), '')
    assert.equal(await guideForTurn(tavern, 'game', queue, latest, undefined), '')
    assert.equal(calls.length, 0)
  }

  // 3. 既有轮次重生成命中 used：即使 pending 为空或仅 1 条，仍命中且不查历史
  {
    const { tavern, calls } = makeTavern([{ turn: 5, text: 'saved' }])
    const latest = { turn: 1000, textVersion: 'v1000' }
    assert.equal(
      await guideForTurn(tavern, 'game', { used: [{ turn: 5, text: 'recorded-5' }], pending: [], afterTurn: 10 }, latest, 5),
      'recorded-5'
    )
    assert.equal(
      await guideForTurn(tavern, 'game', { used: [{ turn: 5, text: 'recorded-5' }], pending: ['only-one'], afterTurn: 10 }, latest, 5),
      'recorded-5'
    )
    assert.equal(
      await guideForTurn(tavern, 'game', { used: [{ turn: 5, text: 'recorded-5' }], pending: [], afterTurn: 10 }, latest, 1001),
      ''
    )
    assert.equal(calls.length, 0)
  }

  // 4. 开场（latest.greeting === true）：不可短路，忽略开场轮并返回待用项
  {
    const { tavern, calls } = makeTavern([{ turn: 1, text: 'greeting' }])
    const queue = { used: [], pending: ['first-guide'], afterTurn: 0 }
    const latest = { turn: 1, textVersion: 'v1', greeting: true }
    assert.equal(await guideForTurn(tavern, 'game', queue, latest, 2), 'first-guide')
    assert.equal(calls.length, 1)
  }

  // 5. 无已保存版本（!latest.textVersion）：不可短路，需查历史判断是否有已保存回复
  {
    const emptyHistory = makeTavern([])
    const queue = { used: [], pending: ['first-guide'], afterTurn: 10 }
    const latest = { turn: 15, textVersion: '' }
    assert.equal(await guideForTurn(emptyHistory.tavern, 'game', queue, latest, 16), 'first-guide')
    assert.equal(emptyHistory.calls.length, 1)

    const withSaved = makeTavern([{ turn: 12, text: 'saved' }])
    assert.equal(await guideForTurn(withSaved.tavern, 'game', queue, latest, 16), '')
    assert.equal(withSaved.calls.length, 1)
  }

  // 6. 查询 <= latest.turn（例如同轮重生成，且之前尝试失败跳号）：不可短路，需查 storyTurn - 1 之前的历史
  {
    const failedBeforeLatest = makeTavern([])
    const queue = { used: [], pending: ['first-guide'], afterTurn: 10 }
    const latest = { turn: 15, textVersion: 'v15' }
    assert.equal(await guideForTurn(failedBeforeLatest.tavern, 'game', queue, latest, 15), 'first-guide')
    assert.deepEqual(failedBeforeLatest.calls, [{ gameId: 'game', from: 11, to: 14 }])

    const savedBeforeLatest = makeTavern([{ turn: 12, text: 'saved' }])
    assert.equal(await guideForTurn(savedBeforeLatest.tavern, 'game', queue, latest, 15), '')
    assert.deepEqual(savedBeforeLatest.calls, [{ gameId: 'game', from: 11, to: 14 }])
  }

  // 7. 回退到 latest.turn <= afterTurn 或查询 <= effectiveAfterTurn
  {
    const { tavern, calls } = makeTavern([])
    const queue = { used: [], pending: ['first-guide'], afterTurn: 10 }
    const latest = { turn: 8, textVersion: 'v8' }
    assert.equal(await guideForTurn(tavern, 'game', queue, latest, 9), 'first-guide')
    assert.equal(await guideForTurn(tavern, 'game', queue, latest, 8), '')
    assert.equal(calls.length, 0)
  }

  // 8. 多条排队：不可简单按轮号相减，仍查历史以保留失败跳号语义
  {
    const allIntermediateFailed = makeTavern([])
    const queue = { used: [], pending: ['first-guide', 'second-guide'], afterTurn: 10 }
    const latest = { turn: 15, textVersion: 'v15' }
    assert.equal(await guideForTurn(allIntermediateFailed.tavern, 'game', queue, latest, 16), 'second-guide')
    assert.equal(allIntermediateFailed.calls.length, 1)

    const withTwoSaved = makeTavern([{ turn: 11, text: 'a' }, { turn: 12, text: 'b' }])
    assert.equal(await guideForTurn(withTwoSaved.tavern, 'game', queue, latest, 16), '')
    assert.equal(withTwoSaved.calls.length, 1)
  }

  // 9. 通过导演 guideSource 入口验证：空队列或单条已消费时均不触发 getHistory
  {
    const historyCalls = []
    const f = fixture({
      history: ({ from, to }) => {
        historyCalls.push([from, to])
        return [{ turn: from, text: 'saved' }]
      }
    })
    f.restore({ model: selection, turns: [], queue: { used: [], pending: [], afterTurn: 10 } })
    f.move(1000)
    assert.equal(await f.guideAt(1001), '')
    assert.equal(historyCalls.length, 0)

    f.restore({ model: selection, turns: [], queue: { used: [{ turn: 5, text: 'old-5' }], pending: [], afterTurn: 10 } })
    assert.equal(await f.guideAt(1001), '')
    assert.equal(await f.guideAt(1002, 5), GUIDE_PREFIX + 'old-5')
    assert.equal(historyCalls.length, 0)

    f.restore({ model: selection, turns: [], queue: { used: [], pending: ['only-one'], afterTurn: 10 } })
    assert.equal(await f.guideAt(1001), '')
    assert.equal(historyCalls.length, 0)
  }
})
