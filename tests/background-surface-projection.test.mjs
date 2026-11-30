import test from 'node:test'
import assert from 'node:assert/strict'
import { backgroundSuppressedTurns, rewindBackgroundSurface } from '../tavern-plugin/lib/domain/background-surface.js'

test('rewind placeholders keep the reply identity but not its replay signatures', () => {
  const signed = { kind: 'model', provider: 'anthropic', model: 'claude', usage: { inputTokens: 3 },
    replayState: { response: { kind: 'pi-ai', version: 2, provider: 'anthropic', model: 'claude' }, blocks: [{ type: 'reasoning', thinkingSignature: 'x'.repeat(4000) }, { type: 'text' }] },
    toolReplay: { provider: 'anthropic', model: 'claude', thoughtSignature: 'y'.repeat(1000) } }
  const events = [
    { seq: 0, type: 'user/message', data: { text: '正文' } },
    { seq: 1, type: 'assistant/message', data: { turn: 1, step: 1, message: { source: signed, content: [{ type: 'reasoning', text: '想' }, { type: 'text', text: '结算' }] } } },
    { seq: 2, type: 'turn/end', data: { turn: 1 } }
  ]
  const session = { events, surface: { nodes: [0, 1] }, append(type, data, options) { events.push({ seq: events.length, type, data, ...(options || {}) }) } }
  assert.equal(rewindBackgroundSurface(session, -1, null, 4), 2)
  const placeholder = events.find(event => event.type === 'assistant/message' && event.surfaceOp)
  assert.deepEqual(placeholder.data.message.content, [])
  assert.deepEqual(placeholder.data.message.source, { kind: 'model', provider: 'anthropic', model: 'claude', usage: { inputTokens: 3 } })
  // The shadowed reply itself keeps its replay state untouched.
  assert.equal(events[1].data.message.source.replayState.blocks.length, 2)
})
test('durable rollback excludes tool and reasoning turns including older rollback records', () => {
  const events = [
    { type: "projection-cache", data: { turn: 1 } },
    { seq: 2959, type: 'turn/end', data: { turn: 2 } },
    { seq: 2964, type: 'user/message', data: { turn: 3 } },
    { seq: 3325, type: 'tool/call', data: { turn: 3 } },
    { seq: 4000, type: 'assistant/message', data: { turn: 4 } },
    { seq: 4257, type: 'tool/call', data: { turn: 5 } },
    { seq: 4262, type: 'assistant/message', data: { turn: 5, message: { content: [] } }, surfaceOp: { op: 'replace', start: 2964, end: 4258 } },
    { seq: 4265, type: 'tool/call', data: { turn: 6 } }
  ]
  assert.deepEqual(backgroundSuppressedTurns(events), [3, 4, 5])
  assert.deepEqual(backgroundSuppressedTurns(events.slice(0, 5)), [])
})

test('large background history scans event sequences once instead of once per rollback',()=>{
 let reads=0
 const events=Array.from({length:31564},(_,seq)=>({get seq(){reads++;return seq},type:'tool/call',data:{turn:Math.floor(seq/100)+1}}))
 for(let i=0;i<249;i++)events.push({seq:31564+i,type:'assistant/message',data:{message:{content:[]}},surfaceOp:{op:'replace',startSeq:i*100,endSeq:i*100+99}})
 const result=backgroundSuppressedTurns(events)
 assert.equal(result.length,249)
 assert.ok(reads<31564*4,`sequence inspected ${reads} times`)
})
