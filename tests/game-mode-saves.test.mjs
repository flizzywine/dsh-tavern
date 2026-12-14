import test from 'node:test'
import assert from 'node:assert/strict'
import { AUTOSAVES, MAX_FRAMES, SAVE_SLOTS, UNDO_STEPS, createPluginGameModes } from '../tavern-plugin/lib/domain/plugin-game-mode.js'

// A game whose every fifth step is a save point ({autosave}); input {to} jumps the counter (a long game in one go).
function setup(start = null) {
  let doc = start
  const modes = createPluginGameModes({ read: async () => doc, write: async (_id, _rev, next) => { doc = next }, allowed: async () => {},
    runAgent: () => { throw new Error('not used') } })
  modes.register('long', { name: 'long', version: 1, create: () => ({ state: { step: 0 }, autosave: '开局' }), project: ({ state }) => ({ step: state.step }),
    advance: ({ state, input }) => {
      const step = input?.to ?? state.step + 1
      return { state: { step }, ...(step % 5 === 0 ? { autosave: '第 ' + step + ' 步' } : {}) }
    } })
  const act = request => modes.execute('g', { revision: doc?.revision ?? null, ...request })
  return { modes, doc: () => doc, act, step: () => doc.frames[doc.cursor].state.step,
    advance: async times => { for (let i = 0; i < times; i++) await act({ op: 'advance' }) } }
}

test('a game keeps the node it is at and the 30 before it, and goes on past them', async () => {
  const g = setup()
  await g.act({ op: 'create', key: 'long:long' })
  await g.advance(UNDO_STEPS + 20)
  assert.equal(MAX_FRAMES, UNDO_STEPS + 1)
  assert.equal(g.doc().frames.length, MAX_FRAMES)
  assert.equal(g.step(), UNDO_STEPS + 20)
  await g.act({ op: 'seek', cursor: 0 })
  assert.equal(g.step(), 20, 'step back reaches 30 steps')
})

test('autosaves keep the latest ten save points and load as the next node', async () => {
  const g = setup()
  await g.act({ op: 'create', key: 'long:long' })
  await g.advance(80)
  const view = await g.modes.view('g')
  assert.equal(view.autosaves.length, AUTOSAVES)
  assert.deepEqual(view.autosaves.map(a => a.label), Array.from({ length: AUTOSAVES }, (_, i) => '第 ' + (35 + i * 5) + ' 步'))
  assert.equal(view.saveSlots, SAVE_SLOTS)
  assert.equal(JSON.stringify(view).includes('"state"'), false, 'the list carries no state')
  await g.act({ op: 'load', autosave: view.autosaves[0].id })
  assert.equal(g.step(), 35)
  await g.act({ op: 'seek', cursor: g.doc().cursor - 1 })
  assert.equal(g.step(), 80, 'step back undoes the load')
})

test('manual saves: twenty slots to save to, overwrite, load and clear', async () => {
  const g = setup()
  await g.act({ op: 'create', key: 'long:long' })
  await g.advance(3)
  await g.act({ op: 'save', slot: 2, name: '  第三步 ' })
  await g.advance(4)
  await g.act({ op: 'save', slot: 1, name: '第七步' })
  assert.deepEqual((await g.modes.view('g')).saves.map(s => [s.slot, s.name]), [[1, '第七步'], [2, '第三步']])
  await g.act({ op: 'load', slot: 2 })
  assert.equal(g.step(), 3)
  await g.act({ op: 'save', slot: 1, name: '覆盖' })
  await g.act({ op: 'advance', input: { to: 100 } })
  await g.act({ op: 'load', slot: 1 })
  assert.equal(g.step(), 3)
  await g.act({ op: 'delete-save', slot: 2 })
  assert.deepEqual((await g.modes.view('g')).saves.map(s => s.slot), [1])
  await assert.rejects(g.act({ op: 'load', slot: 2 }), /存档不存在/)
  await assert.rejects(g.act({ op: 'save', slot: SAVE_SLOTS + 1, name: 'x' }), /1–20/)
  await assert.rejects(g.act({ op: 'save', slot: 3, name: ' ' }), /名称/)
})

test('all twenty manual slots remain independent of each other and of the undo window', async () => {
  const g = setup()
  await g.act({ op: 'create', key: 'long:long' })
  for (let slot = 1; slot <= 20; slot++) {
    await g.advance(2)
    await g.act({ op: 'save', slot, name: String(slot) })
  }
  const view = await g.modes.view('g')
  assert.equal(view.saves.length, 20)
  assert.equal(view.saveSlots, 20)
  assert.equal(view.length, 31)
  assert.doesNotMatch(JSON.stringify(view), /"node"|"state"/)
  await g.act({ op: 'load', slot: 1 })
  assert.equal(g.step(), 2)
  await g.act({ op: 'load', slot: 20 })
  assert.equal(g.step(), 40)
  await assert.rejects(g.act({ op: 'load', autosave: 'missing' }), /存档不存在/)
  await assert.rejects(g.act({ op: 'save', slot: 20, name: 'x'.repeat(81) }), /名称/)
  assert.deepEqual((await g.modes.view('g')).saves, view.saves)
})

test('a game saved before saves existed reads, plays on and drops to the window', async () => {
  const frames = Array.from({ length: 1500 }, (_, i) => ({ id: 'f' + i, actionId: 'a' + i, state: { step: i }, events: [] }))
  const first = { traceSessionId: 'early', traceBoundary: 12 }
  const next = { traceSessionId: 'early', traceBoundary: 30 }
  frames[1].conversationCheckpoints = { narrator: first, guest: first }
  frames[400].conversationCheckpoints = { narrator: next }
  const g = setup({ key: 'long:long', version: 1, revision: 1500, cursor: 1499, frames })
  assert.equal((await g.modes.view('g')).cursor, 1499)
  assert.deepEqual((await g.modes.view('g')).saves, [])
  await g.act({ op: 'advance' })
  assert.equal(g.doc().frames.length, MAX_FRAMES)
  assert.equal(g.step(), 1500)
  assert.deepEqual(g.doc().frames[0].conversationCheckpoints, { narrator: next, guest: first })
})

test('an old game stepped back comes down to the window around the node it is at', async () => {
  const frames = Array.from({ length: 2000 }, (_, i) => ({ id: 'f' + i, actionId: 'a' + i, state: { step: i }, events: [] }))
  const g = setup({ key: 'long:long', version: 1, revision: 2000, cursor: 1999, frames })
  await g.act({ op: 'seek', cursor: 1990 })
  assert.equal(g.step(), 1990)
  assert.equal(g.doc().frames.length, MAX_FRAMES)
  assert.equal(g.doc().cursor, UNDO_STEPS)
  assert.equal(g.doc().frames.at(-1).state.step, 1990, 'with 30 steps behind it the window has no room for the undone ones')
})
