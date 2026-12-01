import assert from 'node:assert/strict'
import test from 'node:test'
import { createBackgroundCatalogBackfill } from '../tavern-plugin/lib/domain/background-catalog.js'

function makeParentSession(initialEvents = []) {
  const events = [...initialEvents]
  return {
    events,
    snapshotEvents() { return [...events] },
    append(type, data) { events.push({ type, data }) },
  }
}

test('backfill appends missing subagent/catalog entries once', async () => {
  const session = makeParentSession()
  const agents = new Map([['game-1', { session }]])
  const listedCalls = []
  const ensure = createBackgroundCatalogBackfill({
    agents,
    sessionQuery: {
      async listSessions() {
        return [
          { header: { id: 'background-1', parentSession: 'game-1', origin: 'subagent', createdAt: 1000 } },
          { header: { id: 'background-1', parentSession: 'game-1', origin: 'subagent', createdAt: 1000 } },
        ]
      },
      async readSession(id) {
        return { events: [{ type: 'subagent/descriptor', data: { mode: 'continuable', label: '插件成员：地图测绘员', id } }] }
      },
    },
    onListed(parentId, count) { listedCalls.push({ parentId, count }) },
  })

  const count = await ensure('game-1')
  assert.equal(count, 1)
  const catalogs = session.events.filter(e => e.type === 'subagent/catalog')
  assert.equal(catalogs.length, 1)
  assert.equal(catalogs[0].data.childId, 'background-1')
  assert.deepEqual(listedCalls, [{ parentId: 'game-1', count: 1 }])
})

test('backfill skips child cataloged concurrently during listSessions or readSession', async () => {
  const session = makeParentSession()
  const agents = new Map([['game-1', { session }]])
  const ensure = createBackgroundCatalogBackfill({
    agents,
    sessionQuery: {
      async listSessions() {
        // Child A is cataloged while listSessions is in flight.
        session.append('subagent/catalog', { version: 0, childId: 'background-a', childCreatedAt: 1000, mode: 'continuable', label: '插件成员：A' })
        return [
          { header: { id: 'background-a', parentSession: 'game-1', origin: 'subagent', createdAt: 1000 } },
          { header: { id: 'background-b', parentSession: 'game-1', origin: 'subagent', createdAt: 2000 } },
        ]
      },
      async readSession(id) {
        if (id === 'background-b') {
          // Child B is cataloged by catalogChild() while readSession is in flight (TOCTOU window).
          session.append('subagent/catalog', { version: 0, childId: 'background-b', childCreatedAt: 2000, mode: 'continuable', label: '插件成员：地图测绘员' })
        }
        return { events: [{ type: 'subagent/descriptor', data: { mode: 'continuable', label: '插件成员：地图测绘员' } }] }
      },
    },
  })

  const count = await ensure('game-1')
  assert.equal(count, 0)
  const ids = session.events.filter(e => e.type === 'subagent/catalog').map(e => e.data.childId)
  assert.deepEqual(ids, ['background-a', 'background-b'])
})
