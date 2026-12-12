// 轮次导航（domain/host-turn-rail.js）：`turnOutline` 发出去之前裁到表面里还有内容的轮次。
import assert from 'node:assert/strict'
import test from 'node:test'
import { installHostTurnRailFilter } from '../tavern-plugin/lib/domain/host-turn-rail.js'

const entry = (turn, seq) => ({ turn, seq, prompt: '第 ' + turn + ' 轮输入', response: '第 ' + turn + ' 轮正文' })

function session(nodes, replaceGeneration = 0) {
  return { surface: { nodes, replaceGeneration } }
}

function registry(state) {
  const listeners = new Set()
  const store = { registrations: new Map(), listeners, snapshot: undefined }
  return Object.assign(store, {
    snapshot(current, keys) {
      return { asOfSeq: 99, values: { turnOutline: state.outline, inbox: state.inbox, sessionStats: { turns: 1 } } }
    },
    cachedSnapshot() { return { asOfSeq: 42, values: { turnOutline: state.outline } } },
    hydrate() { return { asOfSeq: 7, values: { turnOutline: state.outline } } },
    onChanged(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  })
}

// turn 1..4，边界 seq 0/10/20/30；表面只剩第 1、3 轮的内容（第 2 轮失败重试、第 4 轮是被取代的尝试）。
const outline = [entry(1, 0), entry(2, 10), entry(3, 20), entry(4, 30)]
const liveNodes = [1, 5, 23, 27]

test('没有要裁的条目时保持原数组身份，表面没变时复用结果', () => {
  const state = { outline, inbox: [] }
  const host = registry(state)
  const dispose = installHostTurnRailFilter(host)
  const kept = [outline[0], outline[1]]
  state.outline = kept
  const current = session(liveNodes)
  assert.equal(host.snapshot(current).values.turnOutline, kept, '不裁就不换引用')
  state.outline = outline
  const first = host.snapshot(current).values.turnOutline
  assert.equal(host.snapshot(current).values.turnOutline, first, '同一份表面复用裁剪结果')
  const moved = session([1, 5, 12, 23])
  assert.deepEqual(host.snapshot(moved).values.turnOutline.map(item => item.turn), [1, 2, 3], '表面变了重新算')
  dispose()
})

function modernRegistry(state) {
  const listeners = new Set()
  const eventListeners = new Set()
  return {
    viewCells: new Map(),
    listeners,
    eventListeners,
    getProjections(subject) {
      return { asOfSeq: 99, values: { turnOutline: state.outline, contextBreakdown: state.breakdown } }
    },
    snapshot(subject, keys) {
      return this.getProjections(subject, keys)
    },
    snapshotData(data, keys) {
      return this.getProjections(data, keys)
    },
    onChanged(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    onEventChanged(listener) {
      eventListeners.add(listener)
      return () => { eventListeners.delete(listener) }
    },
  }
}

test('0.3.0+ viewCells + getProjections + onEventChanged 裁剪、非 Session 数据透传与 dispose 还原', () => {
  const state = { outline, breakdown: { systemTokens: 10, toolsTokens: 0, messageTokens: 20 } }
  const host = modernRegistry(state)
  const preExistingCalls = []
  const preExisting = (current, changes, seq) => { preExistingCalls.push({ current, changes, seq }) }
  host.onEventChanged(preExisting)

  const originalGetProjections = host.getProjections
  const originalOnChanged = host.onChanged
  const originalOnEventChanged = host.onEventChanged

  const dispose1 = installHostTurnRailFilter(host)
  const dispose2 = installHostTurnRailFilter(host)

  const current = session(liveNodes)
  assert.deepEqual(host.getProjections(current).values.turnOutline.map(item => item.turn), [1, 3])
  assert.deepEqual(host.snapshot(current).values.turnOutline.map(item => item.turn), [1, 3])

  // Non-Session subjects without `.surface` pass through untouched.
  const dataSubject = { header: { id: 'cold-data' }, readonlyView() { return this } }
  assert.equal(host.getProjections(dataSubject).values.turnOutline, outline)
  assert.equal(host.snapshotData(dataSubject).values.turnOutline, outline)

  const lateCalls = []
  const lateListener = (currentSession, changes, seq) => { lateCalls.push({ currentSession, changes, seq }) }
  const offLate = host.onEventChanged(lateListener)

  const changedCalls = []
  const offChanged = host.onChanged((currentSession, key, value, seq) => { changedCalls.push({ currentSession, key, value, seq }) })

  // Pre-existing and newly-registered eventListeners receive trimmed turnOutline without mutating source changes.
  const rawChanges = [
    { key: 'contextBreakdown', val: state.breakdown },
    { key: 'turnOutline', val: outline },
  ]
  for (const fn of host.eventListeners) fn(current, rawChanges, 30)
  for (const fn of host.listeners) fn(current, 'turnOutline', outline, 30)

  assert.deepEqual(rawChanges[1].val.map(item => item.turn), [1, 2, 3, 4], '不修改原始 changes')
  assert.equal(preExistingCalls.length, 1)
  assert.notEqual(preExistingCalls[0].changes, rawChanges)
  assert.equal(preExistingCalls[0].changes[0].val, state.breakdown)
  assert.deepEqual(preExistingCalls[0].changes[1].val.map(item => item.turn), [1, 3])
  assert.equal(lateCalls.length, 1)
  assert.deepEqual(lateCalls[0].changes[1].val.map(item => item.turn), [1, 3])
  assert.equal(changedCalls.length, 1)
  assert.deepEqual(changedCalls[0].value.map(item => item.turn), [1, 3])

  // Unchanged or unrelated changes keep the exact input array reference.
  const unrelatedChanges = [{ key: 'contextBreakdown', val: state.breakdown }]
  for (const fn of host.eventListeners) fn(current, unrelatedChanges, 31)
  assert.equal(preExistingCalls[1].changes, unrelatedChanges)
  assert.equal(lateCalls[1].changes, unrelatedChanges)

  // Unsubscribing removes from eventListeners; dispose1 alone keeps filter alive via refcount.
  dispose1()
  assert.notEqual(host.getProjections, originalGetProjections)

  // Final dispose restores methods and exact original listeners in host.eventListeners & host.listeners.
  dispose2()
  assert.equal(host.getProjections, originalGetProjections)
  assert.equal(host.onChanged, originalOnChanged)
  assert.equal(host.onEventChanged, originalOnEventChanged)
  assert.deepEqual([...host.eventListeners], [preExisting, lateListener])

  // Unsubscribing via wrapped off() after dispose still cleans up the original listener.
  offLate()
  offChanged()
  assert.deepEqual([...host.eventListeners], [preExisting])
  assert.deepEqual([...host.listeners], [])

  for (const fn of host.eventListeners) fn(current, rawChanges, 32)
  assert.equal(preExistingCalls[2].changes, rawChanges)
  assert.deepEqual(host.getProjections(current).values.turnOutline.map(item => item.turn), [1, 2, 3, 4])
})
