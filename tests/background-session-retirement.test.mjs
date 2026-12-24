import assert from 'node:assert/strict'
import test from 'node:test'
import { installRetiredCatalogView } from '../tavern-plugin/lib/domain/background-session-retirement.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'

const sampleRows = [
  { id: 'bg-retired', label: 'retired' },
  { id: 'bg-running', label: 'running' },
  { id: 'bg-active', label: 'active' },
]

function makeRetirement(ids = ['bg-retired', 'bg-running']) {
  const set = new Set(ids)
  return { ids: () => set }
}

test('installRetiredCatalogView filters DSH 0.3.0+ viewCells behind Cordis proxy and restores cleanly', () => {
  class ProjectionRegistry {
    constructor() {
      this.viewCells = new Map()
    }
    register(definition) {
      this.viewCells.set(definition.key, { def: definition })
    }
  }
  const target = new ProjectionRegistry()
  const baseView = state => state.rows
  target.viewCells.set('subagentCatalog', { def: { key: 'subagentCatalog', wire: { view: baseView } } })
  const proxy = new Proxy(target, {
    get(obj, prop, receiver) {
      if (prop === Symbol.for('cordis.original')) return obj
      return Reflect.get(obj, prop, receiver)
    }
  })

  const dispose = installRetiredCatalogView(proxy, makeRetirement(), { isRunning: id => id === 'bg-running' })
  const filtered = target.viewCells.get('subagentCatalog').def.wire.view({ rows: sampleRows })
  assert.deepEqual(filtered.map(r => r.id), ['bg-running', 'bg-active'])

  dispose()
  assert.equal(target.viewCells.get('subagentCatalog').def.wire.view, baseView)
  assert.equal(Object.hasOwn(target, 'register'), false)
  assert.deepEqual(target.viewCells.get('subagentCatalog').def.wire.view({ rows: sampleRows }).map(r => r.id), [
    'bg-retired',
    'bg-running',
    'bg-active',
  ])
})

test('installRetiredCatalogView supports DSH <0.3.0 registrations Map and late register wrapping', () => {
  const registrations = new Map([
    ['subagentCatalog', { def: { key: 'subagentCatalog', wire: { view: state => state.rows } } }],
  ])
  const projections = {
    registrations,
    register(definition) {
      this.registrations.set(definition.key, { def: definition })
    }
  }
  const originalRegister = projections.register

  const dispose = installRetiredCatalogView(projections, makeRetirement(), { isRunning: () => false })
  assert.deepEqual(
    registrations.get('subagentCatalog').def.wire.view({ rows: sampleRows }).map(r => r.id),
    ['bg-active'],
  )

  projections.register({ key: 'subagentCatalog', wire: { view: state => state.rows } })
  assert.deepEqual(
    registrations.get('subagentCatalog').def.wire.view({ rows: sampleRows }).map(r => r.id),
    ['bg-active'],
  )

  dispose()
  assert.equal(projections.register, originalRegister)
})

test('storyTimeline rollback reuses live background session in place when checkpoint points to a retired session', () => {
  const retired = new Set(['bg-retired'])
  const timeline = createStoryTimeline({
    id: prefix => prefix + '-next',
    now: () => 2000,
    isSessionRetired: id => retired.has(id)
  })
  const baseChat = {
    id: 'chat-1',
    messages: [
      { role: 'assistant', greeting: true, text: '开场白', turn: 0 },
      { role: 'user', text: '继续' },
      { role: 'assistant', text: '第一版正文', turn: 1 }
    ],
    timeline: {
      schemaVersion: 1,
      branchId: 'branch-1',
      revision: 3,
      lastStoryChangeRevision: 3,
      checkpoints: [{
        id: 'cp-1',
        turn: 1,
        beforeRevision: 1,
        before: {
          messages: [{ role: 'assistant', greeting: true, text: '开场白', turn: 0 }],
          participants: {
            background: { role: 'background', lifetime: 'chat', sessionId: 'bg-retired', boundary: 12, status: 'current' }
          }
        },
        participants: {
          background: { role: 'background', lifetime: 'chat', sessionId: 'bg-retired', boundary: 12, status: 'current' }
        }
      }],
      participants: {
        background: { role: 'background', lifetime: 'chat', sessionId: 'bg-live', boundary: 20, status: 'current', branchId: 'branch-1' }
      },
      operations: {}
    }
  }

  // Consecutive regeneration: checkpoint still references retired bg-retired, current worker is live bg-live.
  // Rollback must keep bg-live (boundary -1) rather than restoring bg-retired and spawning a brand new subagent.
  const rolled = timeline.apply({ chat: baseChat, intent: { kind: 'turn.rollback', turn: 1 } }).chat
  assert.equal(rolled.timeline.participants.background.sessionId, 'bg-live')
  assert.equal(rolled.timeline.participants.background.status, 'needs-rewind')
  assert.equal(rolled.timeline.participants.background.rewindTo, -1)

  // When both checkpoint and current worker are retired, rollback must request a fresh session cleanly.
  retired.add('bg-live')
  const needsFresh = timeline.apply({ chat: baseChat, intent: { kind: 'turn.rollback', turn: 1 } }).chat
  assert.equal(needsFresh.timeline.participants.background.sessionId, '')
  assert.equal(needsFresh.timeline.participants.background.status, 'needs-session')
})
