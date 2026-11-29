import test from 'node:test'
import assert from 'node:assert/strict'
import { installPrefixBoundReasoningProjection, SIGNED_REASONING_RETRY } from '../tavern-plugin/lib/domain/prefix-bound-reasoning.js'

const text = text => ({ type: 'text', text })
const user = (id, body) => ({ id, role: 'user', content: [text(body)], source: { kind: 'human' } })
// A relay serving Claude over openai-responses: the reasoning item JSON carries Anthropic's signature.
const reply = (id, body, api = 'openai-responses') => ({ id, role: 'assistant', content: [{ type: 'reasoning', text: '想法' }, text(body)],
  source: { kind: 'model', provider: 'relay', model: 'claude', replayState: { response: { kind: 'pi-ai', version: 2, api, provider: 'relay', model: 'claude', stopReason: 'stop' },
    blocks: [{ type: 'reasoning', thinkingSignature: '{"type":"reasoning","encrypted_content":"bound-to-' + id + '-prefix"}' }, { type: 'text', textSignature: '{"id":"msg_' + id + '"}' }] } } })
const event = (seq, message) => message.role === 'assistant'
  ? { seq, type: 'assistant/message', data: { turn: 1, step: 1, message } }
  : { seq, type: 'user/message', data: message }

// Session log: two rounds, then automatic compaction keeps only the last reply behind its checkpoint.
function compactedSession() {
  const checkpoint = { id: 'checkpoint', role: 'user', content: [text('<compacted-summary>摘要</compacted-summary>')], source: { kind: 'compact-checkpoint', compactionId: 'c1' } }
  const log = [user('u1', '玩家1'), reply('a1', '正文1'), user('u2', '玩家2'), reply('a2', '正文2'), checkpoint, user('u3', '玩家3')].map((message, seq) => event(seq, message))
  // The checkpoint (seq 4) replaced seqs 0–2 in place; the kept reply a2 (seq 3) now follows it.
  const session = { surface: { nodes: [4, 3, 5] }, eventAt: seq => log[seq] }
  return { session, messages: session.surface.nodes.map(seq => log[seq].type === 'assistant/message' ? log[seq].data.message : log[seq].data), log }
}

test('the stream hook sends one projected request that the provider accepts, on every wire API', async () => {
  for (const api of ['openai-responses', 'anthropic-messages']) {
    const { session, log } = compactedSession()
    log[3].data.message = reply('a2', '正文2', api)
    const messages = session.surface.nodes.map(seq => log[seq].data.message || log[seq].data)
    // Scripted provider: the evidence error of 11-12, not a paid request.
    const provider = async function * (input) {
      if (input.messages[1].content.some(block => block.type === 'reasoning')) throw Object.assign(new Error('messages.1.content.0: Invalid signature in thinking block. The block is bound to a different conversation.'), { status: 400 })
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const hooks = [], sent = []
    const dispatch = (request, index = 0) => index < hooks.length ? hooks[index](request, () => dispatch(request, index + 1)) : (sent.push(request), provider(request))
    let owned = true
    const ctx = { on: (_, hook) => hooks.push(hook), llm: { stream: request => dispatch(request) } }
    installPrefixBoundReasoningProjection(ctx, { ownsSession: async () => owned, session: () => session })
    const drain = async stream => { const out = []; for await (const chunk of stream) out.push(chunk); return out }
    assert.equal((await drain(ctx.llm.stream({ sessionId: 's', messages }))).at(-1).reason.kind, 'stop')
    assert.equal(sent.length, 1, api + ': no retry')
    assert.deepEqual(sent[0].messages[1].content, [text('正文2')])
    // Another plugin's session is left as the host built it.
    owned = false
    await assert.rejects(drain(ctx.llm.stream({ sessionId: 'other', messages })), error => error.status === 400)
  }
})

// The 11-29 rejection: a later update changed the tools list; Claude refused an old turn's signature.
const toolsRejection = 'nienrouter API error (400): {"message":"[400]: {\\"type\\":\\"error\\",\\"error\\":{\\"type\\":\\"invalid_request_error\\",\\"message\\":\\"messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. The `tools` list differs from the one this block was created with.\\"}}"}'
const loopReply = (id, call) => ({ id, role: 'assistant', content: [{ type: 'reasoning', text: '这一轮的想法' }, { type: 'tool-call', id: call, name: 'tavern_check', arguments: '{}' }],
  source: { kind: 'model', provider: 'relay', model: 'claude', replayState: { response: { kind: 'pi-ai', version: 2, api: 'openai-responses', provider: 'relay', model: 'claude', stopReason: 'toolUse' },
    blocks: [{ type: 'reasoning', thinkingSignature: '{"encrypted_content":"current-turn"}' }, { type: 'tool-call' }] } } })

function harness(provider, { owned = true } = {}) {
  const log = [user('u1', '玩家1'), reply('a1', '正文1'), user('u2', '玩家2'), loopReply('a2', 'call-1'),
    { id: 't1', role: 'tool', content: [{ type: 'tool-result', id: 'call-1', output: '成功' }] }].map((message, seq) => event(seq, message))
  const session = { surface: { nodes: log.map((_, seq) => seq) }, eventAt: seq => log[seq] }
  const messages = log.map(entry => entry.data.message || entry.data)
  const hooks = [], sent = []
  const dispatch = (request, index = 0) => index < hooks.length ? hooks[index](request, () => dispatch(request, index + 1)) : (sent.push(request), provider(request, sent.length))
  const ctx = { on: (_, hook) => hooks.push(hook), llm: { stream: request => dispatch(request) } }
  installPrefixBoundReasoningProjection(ctx, { ownsSession: async () => owned, session: () => session })
  return { ctx, sent, messages }
}
const drain = async stream => { const out = []; for await (const chunk of stream) out.push(chunk); return out }
const rejected = { type: 'finish', reason: { kind: 'error', failure: { message: toolsRejection, code: 'INVALID_REQUEST' } } }
const answered = [{ type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text: '正文3' }, { type: 'finish', reason: { kind: 'stop' } }]

test('a request Claude refuses for a replayed signature is sent once more without earlier turns\' signed reasoning, and says so', async () => {
  const warnings = [], warn = console.warn
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    // Scripted relay: refuses while an earlier turn's signature is present, like nienrouter on 11-29.
    const { ctx, sent, messages } = harness(async function * (input) {
      if (input.messages[1].content.some(block => block.type === 'reasoning')) { yield { type: 'usage', usage: { inputTokens: 0 } }; yield rejected; return }
      yield * answered
    })
    const chunks = await drain(ctx.llm.stream({ sessionId: 's', messages, tools: [{ name: 'tavern_check' }] }))
    assert.deepEqual(chunks.map(chunk => chunk.type), ['block-start', 'text-delta', 'finish'], 'the rejection never reaches the turn')
    assert.equal(sent.length, 2)
    assert.deepEqual(sent[1].messages[1].content, [text('正文1')])
    assert.equal(sent[1].messages[1].source.replayState, undefined)
    assert.deepEqual(sent[1].messages[3], messages[3], 'the tool loop in progress keeps its own thinking')
    assert.deepEqual(sent[1].tools, [{ name: 'tavern_check' }])
    assert.deepEqual(sent[1][SIGNED_REASONING_RETRY], { droppedBlocks: 1, droppedReplies: 1, rejection: toolsRejection })
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /去掉更早轮次的 1 块推理后重发一次/)
    // The next step of the session sends the rejected reply without it at once: no second 400.
    const next = await drain(ctx.llm.stream({ sessionId: 's', messages, tools: [{ name: 'tavern_check' }] }))
    assert.equal(next.at(-1).reason.kind, 'stop')
    assert.equal(sent.length, 3)
    assert.deepEqual(sent[2].messages, sent[1].messages, 'the same bytes as the resend, so the prompt cache holds')
    assert.equal(sent[2][SIGNED_REASONING_RETRY], undefined)
    assert.equal(warnings.length, 1)
  } finally { console.warn = warn }
})

test('a second rejection, another error, or a rejection after output is reported as it came', async () => {
  const quiet = console.warn
  console.warn = () => {}
  try {
    const always = harness(async function * () { yield rejected })
    assert.deepEqual((await drain(always.ctx.llm.stream({ sessionId: 's', messages: always.messages }))).at(-1), rejected)
    assert.equal(always.sent.length, 2, 'resent once only')

    const other = { type: 'finish', reason: { kind: 'error', failure: { message: 'overloaded', code: 'OVERLOADED' } } }
    const failing = harness(async function * () { yield other })
    assert.deepEqual(await drain(failing.ctx.llm.stream({ sessionId: 's', messages: failing.messages })), [other])
    assert.equal(failing.sent.length, 1)

    const late = harness(async function * () { yield answered[0]; yield rejected })
    assert.deepEqual(await drain(late.ctx.llm.stream({ sessionId: 's', messages: late.messages })), [answered[0], rejected])
    assert.equal(late.sent.length, 1)

    const thrown = harness(async function * (_, count) { if (count === 1) throw new Error(toolsRejection); yield * answered })
    assert.equal((await drain(thrown.ctx.llm.stream({ sessionId: 's', messages: thrown.messages }))).at(-1).reason.kind, 'stop')
    assert.equal(thrown.sent.length, 2)

    const foreign = harness(async function * () { yield rejected }, { owned: false })
    assert.deepEqual(await drain(foreign.ctx.llm.stream({ sessionId: 's', messages: foreign.messages })), [rejected])
    assert.equal(foreign.sent.length, 1, 'another plugin\'s session is left as the host built it')
  } finally { console.warn = quiet }
})