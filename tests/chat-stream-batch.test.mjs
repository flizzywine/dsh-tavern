import assert from 'node:assert/strict'
import test from 'node:test'
import { patchSessionStreamBatchSource } from '../tavern-plugin/lib/domain/chat-stream-batch.js'

const FIXTURE = `
var FakeSession = class {
  constructor() { this.log = []; }
  installWindow(entries, hasMore) { this.log.push(['install', entries, hasMore]); }
  prependWindow(entries, hasMore) { this.log.push(['prepend', entries, hasMore]); }
  publishAssistantEntry(result) { this.log.push(['publish', result]); }
  stopObservingInbox() { this.log.push(['stop']); }
  async dispose(){this.stopObservingInbox();}
  acceptEventChange(change){switch(change.type){case\`replace\`:this.installWindow(change.entries,change.hasMore);return;case\`prepend\`:this.prependWindow(change.entries,change.hasMore);return;case\`append\`:this.publishAssistantEntry(this.assistantStream.acceptDurable(change.entry));return;case\`assistant-stream\`:this.publishAssistantEntry(this.assistantStream.acceptFrame(change.frame))}}
}
`

function loadPatchedSession() {
  const result = patchSessionStreamBatchSource(FIXTURE)
  assert.equal(result.status, 'applied')
  const timers = { callback: null, delay: 0, nextId: 1, ids: new Set() }
  const setTimeout = (fn, delay) => {
    const id = timers.nextId++
    timers.callback = fn
    timers.delay = delay
    timers.ids.add(id)
    return id
  }
  const clearTimeout = (id) => {
    timers.ids.delete(id)
    timers.callback = null
  }
  const FakeSession = new Function('setTimeout', 'clearTimeout', `${result.text}\nreturn FakeSession;`)(setTimeout, clearTimeout)
  const session = new FakeSession()
  session.assistantStream = {
    calls: [],
    acceptFrame(frame) {
      this.calls.push(frame)
      return { type: 'frame', frame }
    },
    acceptDurable(entry) {
      this.calls.push(['durable', entry])
      return { type: 'durable', entry }
    },
  }
  return {
    session,
    timers,
    fire() {
      const callback = timers.callback
      timers.callback = null
      timers.ids.clear()
      callback()
    },
  }
}

test('会话流补丁：连续 chunk 合并成一次提交，start/end 与持久事件前先冲刷', () => {
  const { session, timers, fire } = loadPatchedSession()
  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'chunk', index: 0 } })
  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'chunk', index: 1 } })
  assert.equal(session.assistantStream.calls.length, 0)
  assert.equal(timers.delay, 100)
  assert.equal(timers.ids.size, 1)

  fire()
  assert.deepEqual(session.assistantStream.calls.map((frame) => frame.index), [0, 1])
  assert.equal(session.log.length, 2)
  assert.equal(timers.ids.size, 0)

  session.log.length = 0
  session.assistantStream.calls.length = 0
  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'chunk', index: 2 } })
  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'end', index: 3 } })
  assert.deepEqual(session.assistantStream.calls.map((frame) => frame.type), ['chunk', 'end'])
  assert.deepEqual(session.log.map((entry) => entry[1].type), ['frame', 'frame'])
  assert.equal(timers.ids.size, 0)

  session.log.length = 0
  session.assistantStream.calls.length = 0
  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'chunk', index: 4 } })
  session.acceptEventChange({ type: 'append', entry: { event: { seq: 9 } } })
  assert.deepEqual(session.assistantStream.calls.map((call) => call.type ?? call[0]), ['chunk', 'durable'])
  assert.equal(session.log[1][1].type, 'durable')
})

test('会话流补丁：rebaseline 停止本批后续帧，dispose 清掉待处理分片', () => {
  const { session, timers, fire } = loadPatchedSession()
  session.assistantStream.acceptFrame = function (frame) {
    this.calls.push(frame)
    return { type: frame.index === 0 ? 'rebaseline' : 'frame' }
  }
  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'chunk', index: 0 } })
  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'chunk', index: 1 } })
  fire()
  assert.deepEqual(session.assistantStream.calls.map((frame) => frame.index), [0])

  session.acceptEventChange({ type: 'assistant-stream', frame: { type: 'chunk', index: 2 } })
  session.dispose()
  assert.equal(timers.ids.size, 0)
  assert.equal(session.tavernAssistantChunks, undefined)
})

test('会话流补丁：已打补丁时幂等，锚点缺失时不改动', () => {
  const first = patchSessionStreamBatchSource(FIXTURE)
  assert.equal(first.status, 'applied')
  const again = patchSessionStreamBatchSource(first.text)
  assert.equal(again.status, 'patched')
  assert.equal(again.text, first.text)
  const missing = patchSessionStreamBatchSource('export const untouched = 1')
  assert.equal(missing.status, 'unmatched')
  assert.equal(missing.text, 'export const untouched = 1')
})
