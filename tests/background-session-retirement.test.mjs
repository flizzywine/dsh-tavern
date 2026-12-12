import assert from 'node:assert/strict'
import test from 'node:test'
import { installRetiredCatalogView } from '../tavern-plugin/lib/domain/background-session-retirement.js'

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
