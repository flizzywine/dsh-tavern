// 直接点「重新生成」、指导为空时，请求必须是一次干净的重采样：
// 不能把上一版正文塞进请求再要求模型「以它为准重写」。
// 宏渲染过的回合 projectionText 天然不等于 sourceText，那不是玩家编辑的证据；
// 只有 bodyEdit 标记（正文编辑/精修落盘时写入）才说明玩家手里是被改过的版本。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRoundHistory } from '../tavern-plugin/lib/domain/round-history.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'

function harness(rows, fields = {}) {
  let counter = 0
  const calls = [], revisions = new Map(), prepared = []
  const timeline = createStoryTimeline({ id: prefix => prefix + '-' + (++counter) })
  let chat = {
    id: 'chat', sessionId: 'session', mode: 'story', _storageRevision: 1,
    messages: rows, posture: '门外', scriptState: { cursor: 0 }, settleStatus: 'done', ...fields
  }
  revisions.set(1, structuredClone(chat))
  const model = { kind: 'model', provider: 'fixture', model: 'fixture' }
  const events = [
    { seq: 0, type: 'assistant/message', data: { turn: 1, step: 1, message: { role: 'assistant', source: model, content: [{ type: 'text', text: '开场' }] } } },
    { seq: 1, type: 'user/message', data: { turn: 2, role: 'user', content: [{ type: 'text', text: '原输入' }] } },
    { seq: 2, type: 'assistant/message', data: { turn: 2, step: 1, message: { role: 'assistant', source: model, content: [{ type: 'text', text: '旧正文' }] } } }
  ]
  const session = {
    id: 'session', events, surface: { nodes: [0, 1, 2] },
    append(type, data, options = {}) {
      const seq = events.length
      events.push({ seq, type, data, ...options })
      const nodes = session.surface.nodes
      if (options.surfaceOp?.op === 'replace') {
        const start = nodes.indexOf(options.surfaceOp.start), end = nodes.indexOf(options.surfaceOp.end)
        assert.ok(start >= 0 && end >= start, 'replace 的范围必须在表面上')
        nodes.splice(start, end - start + 1, seq)
      } else if (options.surfaceOp === 'append') nodes.push(seq)
      return seq
    }
  }
  const agent = {
    session, phase: { lastTurn: 2 },
    followup(message) { agent.input = message },
    async whenIdle() {
      const turn = ++agent.phase.lastTurn
      agent.input = agent.input || { content: [{ type: 'text', text: '' }] }
      session.append('turn/start', { turn })
      session.append('user/message', { ...agent.input, turn }, { surfaceOp: 'append' })
      session.append('assistant/message', { turn, step: 1, message: { role: 'assistant', source: model, content: [{ type: 'text', text: '<style_reference_submit">新正文' }] } }, { surfaceOp: 'append' })
      session.append('turn/end', { turn, reason: { kind: 'completed' } })
    }
  }
  const chats = {
    read: async () => structuredClone(chat), forSession: async () => structuredClone(chat),
    readCard: async () => ({ name: '角色' }),
    readRevision: async (_id, revision) => revisions.get(revision),
    write: async (value, metadata) => { calls.push(metadata.source); chat = structuredClone(value); return structuredClone(chat) },
    update: async (_id, mutate, metadata) => { calls.push(metadata.source); revisions.set(chat._storageRevision, structuredClone(chat)); chat = await mutate(structuredClone(chat)) ?? chat; chat._storageRevision += 1; return structuredClone(chat) }
  }
  const options = {
    chats,
    sessions: { get: () => agent },
    scripts: { read: async () => ({ chunks: ['一', '二'] }), continuity: { transition: () => ({ state: { cursor: 0 } }) }, dispatchEvent: async () => {} },
    prepareRegenerationFrame: async input => { prepared.push(input); return { userText: input.userText, frame: { kind: 'foreground', frameId: 'f', operationId: 'o', turn: input.turn, chatId: chat.id, contributions: [] } } },
    timeline,
    queueSettlement: async () => { calls.push('settlement') },
    present: async value => structuredClone(value)
  }
  return { create: () => createRoundHistory(options), options, calls, session, agent, prepared, get chat() { return chat } }
}

function rows(assistant) {
  return [
    { role: 'assistant', greeting: true, text: '开场', turn: 1 },
    { role: 'user', text: '原输入' },
    { role: 'assistant', turn: 2, text: '她笑了。', ...assistant }
  ]
}

test('官方 MVU 重生成预览和结算都从目标前快照开始，旧 swipe 仍可切换', async () => {
  const prior = { stat_data: { gold: 10 }, schema: {} }
  const old = { stat_data: { gold: 20 }, schema: {} }
  const messages = rows({ variables: [old], mvu: { receipt: { status: 'updated' } } })
  messages[0].variables = [prior]
  messages[1].text = '改过的输入'
  const h = harness(messages, { mvu: { enabled: true, owner: 'official' } })
  const history = h.create()
  await history.regenerate('', '', 'session')
  assert.equal(h.prepared[0].userText, '改过的输入')
  assert.deepEqual(h.prepared[0].regenerationChat.messages, messages.slice(0, 2))
  assert.equal(h.chat.messages[2].swipeId, 1)
  assert.deepEqual(h.chat.messages[2].variables, [old, prior])
  await history.regenerate('', '写得更简短', 'session')
  assert.match(h.prepared[1].userText, /写得更简短/)
  assert.deepEqual(h.prepared[1].regenerationChat.messages, messages.slice(0, 2))
  assert.deepEqual(h.chat.messages[2].variables, [old, prior, prior])
})

test('写了意见才改写：正文（含编辑标记）随请求送出并带改写说明', async () => {
  const oldBody = '<style_reference_submit">她轻声笑了。'
  const h = harness(rows({ sourceText: oldBody, projectionText: oldBody, text: oldBody, swipes: [oldBody], swipeId: 0,
    bodyEdit: { formatVersion: 4, id: 'tavern-body-edit:fixture', seq: 2, turn: 2 } }))
  await h.create().regenerate('', '写得更克制一点', 'session')
  assert.equal(h.prepared.length, 1)
  const sent = h.prepared[0].userText
  assert.ok(sent.startsWith('原输入'), '玩家输入仍在最前面')
  assert.ok(sent.includes('<current_body>\n她轻声笑了。\n</current_body>'), '有意见时正文是改写的底稿')
  assert.ok(sent.includes('写得更克制一点'))
  assert.ok(sent.includes('<rewrite_request>'))
  assert.equal(h.chat.messages[2].text, '新正文')
})

test('原生重生成再试命中预览缓存时沿用宿主路线', async () => {
  const h = harness(rows({ text: '旧正文' }))
  const decisions = []
  h.options.chatBackedPlay = true
  h.options.prepareRegenerationFrameCache = async () => ({ key: 'same-target-and-materials' })
  const preview = h.options.prepareRegenerationFrame
  h.options.prepareRegenerationFrame = async input => {
    const prepared = await preview(input)
    prepared.frame.source = { bodyGeneration: input.bodyGeneration }
    return prepared
  }
  const whenIdle = h.agent.whenIdle
  h.agent.whenIdle = async () => {
    decisions.push(h.chat.regenRecovery.candidateFrame.source.bodyGeneration.mode)
    if (decisions.length === 1) throw new Error('发出请求前失败')
    return whenIdle()
  }
  const history = h.create()
  await assert.rejects(history.regenerate('', '', 'session'), /发出请求前失败/)
  await history.regenerate('', '', 'session')
  assert.equal(h.prepared.length, 1)
  assert.deepEqual(decisions, ['host', 'host'])
})

test('chatBackedPlay 下重生成提取的前台候选项直接绑定本次生成轮的真实消息 ID', async () => {
  const h = harness(rows({ text: '旧正文' }))
  h.options.chatBackedPlay = true
  const choicesBlock = '\n<story_choices>\n{"actions":["继续探查","转身离开","低声试探","原地不动"],"scene":"天色转暗"}\n</story_choices>'
  h.agent.whenIdle = async () => {
    const turn = ++h.agent.phase.lastTurn
    h.agent.input = h.agent.input || { content: [{ type: 'text', text: '' }] }
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { ...h.agent.input, turn }, { surfaceOp: 'append' })
    h.session.append('assistant/message', {
      turn, step: 1,
      message: {
        id: 'tavern-tool-reply:regen-turn-' + turn,
        role: 'assistant',
        source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-projection' },
        content: [{ type: 'text', text: '重生成的新正文' + choicesBlock }]
      }
    }, { surfaceOp: 'append' })
    h.session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }

  await h.create().regenerate('', '', 'session')
  assert.equal(h.chat.messages[2].text, '重生成的新正文')
  assert.equal(h.chat.candidates?.messageId, 'tavern-tool-reply:regen-turn-3')
  assert.equal(h.chat.candidates?.choices?.length, 5)
  assert.equal(h.chat.regeneratedDshTurns?.['2'], 3)

  // 若下一次重生成没有带出 <story_choices>，不应残留上一版的候选项
  h.agent.whenIdle = async () => {
    const turn = ++h.agent.phase.lastTurn
    h.agent.input = h.agent.input || { content: [{ type: 'text', text: '' }] }
    h.session.append('turn/start', { turn })
    h.session.append('user/message', { ...h.agent.input, turn }, { surfaceOp: 'append' })
    h.session.append('assistant/message', {
      turn, step: 1,
      message: {
        id: 'plain-regen-turn-' + turn,
        role: 'assistant',
        source: { kind: 'model', provider: 'fixture', model: 'fixture' },
        content: [{ type: 'text', text: '不带候选的新正文' }]
      }
    }, { surfaceOp: 'append' })
    h.session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  await h.create().regenerate('', '', 'session')
  assert.equal(h.chat.messages[2].text, '不带候选的新正文')
  assert.equal(h.chat.candidates ?? null, null)
})
