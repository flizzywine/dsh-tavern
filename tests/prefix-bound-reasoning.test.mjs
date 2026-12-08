import test from 'node:test'
import assert from 'node:assert/strict'
import { installPrefixBoundReasoningProjection } from '../tavern-plugin/lib/domain/prefix-bound-reasoning.js'

const text = text => ({ type: 'text', text })
const user = (id, body) => ({ id, role: 'user', content: [text(body)], source: { kind: 'user' } })
// A relay serving Claude over openai-responses carries Anthropic's signature in the reasoning item JSON.
const reply = (id, body, api = 'openai-responses') => ({ id, role: 'assistant', content: [{ type: 'reasoning', text: '想法' }, text(body)],
  source: { kind: 'model', provider: 'relay', model: 'claude', replayState: { response: { kind: 'pi-ai', version: 2, api, provider: 'relay', model: 'claude', stopReason: 'stop' },
    blocks: [{ type: 'reasoning', thinkingSignature: '{"encrypted_content":"bound-to-' + id + '-prefix"}' }, { type: 'text', textSignature: '{"id":"msg_' + id + '"}' }] } } })
const loopReply = (id, call, api = 'openai-responses') => ({ id, role: 'assistant', content: [{ type: 'reasoning', text: '这一轮的想法' }, { type: 'tool-call', id: call, name: 'tavern_check', arguments: '{}' }],
  source: { kind: 'model', provider: 'relay', model: 'claude', replayState: { response: { kind: 'pi-ai', version: 2, api, provider: 'relay', model: 'claude', stopReason: 'toolUse' },
    blocks: [{ type: 'reasoning', thinkingSignature: '{"encrypted_content":"current-turn"}' }, { type: 'tool-call' }] } } })
const toolResult = (id, call) => ({ id, role: 'tool', content: [{ type: 'tool-result', id: call, output: '成功' }] })
const deepseek = (id, body) => ({ id, role: 'assistant', content: [{ type: 'reasoning', text: '无签名' }, text(body)],
  source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat', replayState: { response: { kind: 'pi-ai', version: 2, api: 'openai-completions' }, blocks: [{ type: 'reasoning' }, { type: 'text' }] } } })

/**
 * A native-shaped session: entries are messages or turn starts, appended in order;
 * `replace` puts a later event (checkpoint, edit) in place of earlier surface nodes.
 */
function session(entries, replace = null) {
  let turn = 0
  const log = entries.map((entry, seq) => {
    if (entry === 'turn') return { seq, type: 'turn/start', data: { turn: ++turn } }
    if (entry.role === 'assistant') return { seq, type: 'assistant/message', data: { turn, step: 1, message: entry } }
    return { seq, type: entry.role === 'tool' ? 'tool/result' : 'user/message', data: { message: entry } }
  })
  let nodes = log.filter(event => event.type !== 'turn/start').map(event => event.seq)
  if (replace) nodes = replace(nodes)
  const value = { seq: log.length, eventAt: seq => log[seq], surface: { nodes } }
  return { value, messages: nodes.map(seq => log[seq].data.message) }
}

function harness(native, { owned = true } = {}) {
  const hooks = [], sent = []
  const dispatch = (request, index = 0) => index < hooks.length
    ? hooks[index](request, () => dispatch(request, index + 1))
    : (sent.push(request), (async function * () { yield { type: 'finish', reason: { kind: 'stop' } } })())
  const ctx = { on: (_, hook) => hooks.push(hook), llm: { stream: request => dispatch(request) } }
  installPrefixBoundReasoningProjection(ctx, { ownsSession: async () => owned, session: () => native.value })
  return async request => { for await (const _ of ctx.llm.stream({ sessionId: 's', messages: native.messages, ...request })); return sent.at(-1) }
}
const reasoningOf = message => message.content.filter(block => block.type === 'reasoning')

test('every request keeps signed reasoning only for the turn in progress, on every wire API', async () => {
  for (const api of ['openai-responses', 'anthropic-messages']) {
    // Nothing was edited or compacted: earlier turns' thinking still goes.
    const native = session(['turn', user('u1', '玩家1'), reply('a1', '正文1', api), 'turn', user('u2', '玩家2'), loopReply('a2', 'call-1', api), toolResult('t1', 'call-1')])
    const send = harness(native)
    const first = await send()
    assert.deepEqual(first.messages[1].content, [text('正文1')], api)
    assert.equal(first.messages[1].source.replayState, undefined, 'the replay envelope goes with the blocks it indexed')
    assert.equal(first.messages[3], native.messages[3], 'the tool loop in progress keeps its own thinking')
    assert.deepEqual(await send(), first, 'the same bytes on the next step, so the prompt cache holds')
  }
})

test('after compaction, an edit or a regenerated turn, no earlier turn sends its signed reasoning', async () => {
  // Compaction: a checkpoint (seq 6) replaced turn 1; the kept reply a2 now follows it, inside the turn in progress.
  const checkpoint = { id: 'checkpoint', role: 'user', content: [text('<compacted-summary>摘要</compacted-summary>')], source: { kind: 'compact-checkpoint' } }
  const compacted = session(['turn', user('u1', '玩家1'), reply('a1', '正文1'), 'turn', user('u2', '玩家2'), loopReply('a2', 'call-1'), checkpoint],
    nodes => [6, nodes[2], nodes[3]])
  const afterCompaction = await harness(compacted)()
  assert.equal(afterCompaction.messages.flatMap(reasoningOf).length, 0, 'a reply moved behind a new prefix drops its thinking even in the turn in progress')

  // Edit: the player rewrote the first input; the replacement takes a new seq in place of the old one.
  const edited = session(['turn', user('u1', '玩家1'), reply('a1', '正文1'), 'turn', user('u2', '玩家2'), reply('a2', '正文2'), user('u1', '改过的玩家1'), 'turn', user('u3', '玩家3')],
    nodes => [nodes[4], ...nodes.slice(1, 4), nodes[5]])
  const afterEdit = await harness(edited)()
  assert.equal(afterEdit.messages.flatMap(reasoningOf).length, 0)

  // Regenerate: a new attempt opens a new turn; the replaced attempt's and older replies are earlier turns.
  const regenerated = session(['turn', user('u1', '玩家1'), reply('a1', '正文1'), 'turn', user('u2', '玩家2'), reply('a2', '旧回复'), 'turn', user('r2', '玩家2')])
  const afterRegenerate = await harness(regenerated)()
  assert.equal(afterRegenerate.messages.flatMap(reasoningOf).length, 0)
})

test('unsigned reasoning and other plugins\' sessions are left as the host built them', async () => {
  const unsigned = session(['turn', user('u1', '玩家1'), deepseek('a1', '正文1'), 'turn', user('u2', '玩家2')])
  const sent = await harness(unsigned)()
  assert.equal(sent.messages, unsigned.messages)

  const foreign = session(['turn', user('u1', '玩家1'), reply('a1', '正文1'), 'turn', user('u2', '玩家2')])
  const other = await harness(foreign, { owned: false })()
  assert.equal(other.messages, foreign.messages)
})
