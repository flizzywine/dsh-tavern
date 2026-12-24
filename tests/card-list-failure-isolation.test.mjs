import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from './fixtures/client-vm.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'

const sidebar = await readFile(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
const refreshSource = ['refreshWorkbenchTasks', 'refreshNow'].map(name => sourceFunction(sidebar, name)).join('\n')
const replies = {
  listCards: { cards: ['healthy-card'] },
  listSessions: { sessions: [{ sessionId: 'current', mode: 'story' }] },
  listWorkbenchTasks: { tasks: [{ task: 'fixture/reading' }] },
}

function fixture(failed, workbenchReply = () => replies.listWorkbenchTasks) {
  const state = { cards: ['previous-card'], history: ['previous-session'], tasks: [], tasksLoaded: false, errors: [], calls: [] }
  const ctx = vm.createContext({
    async call(method) {
      state.calls.push(method)
      if (method === failed) throw new Error('unreadable file')
      if (method === 'listWorkbenchTasks') return workbenchReply()
      return replies[method]
    },
    workbenchTaskRequest: { current: 0 },
    setCards(value) { state.cards = value },
    setHistory(value) { state.history = value },
    setPluginWorkbenchTasks(value) { state.tasks = value },
    setWorkbenchTasksLoaded(value) { state.tasksLoaded = value },
    setTrustedCardMode() {}, publishSessionModes() {},
    tavernErrorHub: { resolve() {}, report(source) { state.errors.push(source) } },
  })
  vm.runInContext(refreshSource, ctx)
  return { state, refresh: ctx.refreshNow }
}

test('a late task refresh cannot reintroduce a removed plugin task', async () => {
  const { promise, resolve } = Promise.withResolvers()
  let calls = 0
  const { refresh, state } = fixture(null, () => ++calls === 1 ? promise : { tasks: [] })
  const previous = refresh(['plugins'])
  await refresh(['plugins'])
  resolve(replies.listWorkbenchTasks)
  await previous
  assert.deepEqual(state.tasks, [])
})

for (const failed of Object.keys(replies)) {
  test('sidebar independently refreshes surviving data when ' + failed + ' fails', async () => {
    const { state, refresh } = fixture(failed)
    await refresh()
    assert.deepEqual(state.cards, failed === 'listCards' ? ['previous-card'] : replies.listCards.cards)
    assert.deepEqual(state.history, failed === 'listSessions' ? ['previous-session'] : replies.listSessions.sessions)
    assert.deepEqual(state.tasks, failed === 'listWorkbenchTasks' ? [] : replies.listWorkbenchTasks.tasks)
    assert.equal(state.tasksLoaded, true)
    assert.equal(state.errors.length, 1)
  })
}

// A renamed card renames its history group at once: a card change reloads the history rows that carry its name.
test('a card change reloads the history rows along with the card list', async () => {
  const { state: { calls }, refresh } = fixture()
  await refresh(['cards'])
  assert.deepEqual(calls.sort(), ['listCards', 'listSessions'])
  calls.length = 0
  await refresh(['worldbooks'])
  assert.deepEqual(calls, [])
})
