import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { abortedTurnReturnedInboxIds, discardAbortedTurnReturnedInbox } from '../tavern-plugin/lib/domain/aborted-inbox-cleanup.js'

test('abortedTurnReturnedInboxIds identifies claimed message returned to next-turn before step/start', () => {
  const events = [
    { type: 'agent/inbox/spliced', seq: 44, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-1', role: 'user', content: [{ type: 'text', text: '伸手去够旋钮' }] }] } },
    { type: 'turn/start', seq: 45, data: { turn: 3 } },
    { type: 'agent/inbox/spliced', seq: 46, data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
    { type: 'agent/inbox/spliced', seq: 47, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-1', role: 'user', content: [{ type: 'text', text: '伸手去够旋钮' }] }] } },
    { type: 'turn/end', seq: 48, data: { turn: 3, reason: { kind: 'aborted', reason: { kind: 'user' } } } },
  ]

  assert.deepEqual(abortedTurnReturnedInboxIds(events, 3), ['msg-1'])

  const removed = []
  const agent = { inbox: { remove(id) { removed.push(id); return true } } }
  assert.deepEqual(discardAbortedTurnReturnedInbox(agent, events, 3), ['msg-1'])
  assert.deepEqual(removed, ['msg-1'])
})

test('abortedTurnReturnedInboxIds preserves newly queued follow-up messages and ignores non-user aborts or opened steps', () => {
  // 1. Newly queued message during unopened turn must not be removed
  const withNewQueued = [
    { type: 'agent/inbox/spliced', seq: 1, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-old' }] } },
    { type: 'turn/start', seq: 2, data: { turn: 1 } },
    { type: 'agent/inbox/spliced', seq: 3, data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
    { type: 'agent/inbox/spliced', seq: 4, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-new' }] } },
    { type: 'agent/inbox/spliced', seq: 5, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-old' }] } },
    { type: 'turn/end', seq: 6, data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } },
  ]
  assert.deepEqual(abortedTurnReturnedInboxIds(withNewQueued, 1), ['msg-old'])

  // 2. Opened step (step/start occurred): nothing should be removed
  const openedStep = [
    { type: 'agent/inbox/spliced', seq: 1, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-1' }] } },
    { type: 'turn/start', seq: 2, data: { turn: 1 } },
    { type: 'step/start', seq: 3, data: { turn: 1, step: 1 } },
    { type: 'agent/inbox/spliced', seq: 4, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-1' }] } },
    { type: 'turn/end', seq: 5, data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } },
  ]
  assert.deepEqual(abortedTurnReturnedInboxIds(openedStep, 1), [])

  // 3. Disposed abort (server shutdown/restart): keep inbox intact
  const disposedAbort = [
    { type: 'agent/inbox/spliced', seq: 1, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-1' }] } },
    { type: 'turn/start', seq: 2, data: { turn: 1 } },
    { type: 'agent/inbox/spliced', seq: 3, data: { target: 'next-turn', start: 0, inserted: [{ id: 'msg-1' }] } },
    { type: 'turn/end', seq: 4, data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'disposed' } } } },
  ]
  assert.deepEqual(abortedTurnReturnedInboxIds(disposedAbort, 1), [])
})

test('send-stop-guard absorbs accidental Stop click immediately after Send on the same composer', () => {
  const source = readFileSync(new URL('../tavern-plugin/src/client/features/send-stop-guard.js', import.meta.url), 'utf8')
  const sandbox = { window: { __dshTavernHeadless: true }, document: undefined }
  vm.runInNewContext(source, sandbox)

  let now = 1000
  const handler = sandbox.createTavernSendStopGuard(() => now)
  const composerA = { id: 'A' }
  const composerB = { id: 'B' }

  const makeClick = (label, composer, disabled = false) => {
    let prevented = false
    let stopped = false
    const button = {
      nodeType: 1,
      disabled,
      getAttribute(name) { return name === 'aria-label' ? label : null },
      closest(sel) {
        if (sel === 'button') return button
        if (sel === '[data-composer-card]') return composer
        return null
      },
    }
    const event = {
      target: button,
      preventDefault() { prevented = true },
      stopImmediatePropagation() { stopped = true },
    }
    return { event, state: () => ({ prevented, stopped }) }
  }

  // Stop without prior Send -> allowed
  const stopAlone = makeClick('停止', composerA)
  assert.equal(handler(stopAlone.event), false)
  assert.deepEqual(stopAlone.state(), { prevented: false, stopped: false })

  // Click Send -> recorded, allowed
  const send1 = makeClick('发送消息', composerA)
  assert.equal(handler(send1.event), false)

  // Accidental double-click hitting Stop 465ms later -> intercepted
  now += 465
  const stopFast = makeClick('停止', composerA)
  assert.equal(handler(stopFast.event), true)
  assert.deepEqual(stopFast.state(), { prevented: true, stopped: true })

  // Stop in another composer -> allowed
  const stopOther = makeClick('Stop', composerB)
  assert.equal(handler(stopOther.event), false)
  assert.deepEqual(stopOther.state(), { prevented: false, stopped: false })

  // Intentional Stop after guard window (750ms) -> allowed
  now += 300
  const stopLater = makeClick('停止', composerA)
  assert.equal(handler(stopLater.event), false)
  assert.deepEqual(stopLater.state(), { prevented: false, stopped: false })
})
