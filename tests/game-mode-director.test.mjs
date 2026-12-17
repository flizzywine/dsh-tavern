import test from 'node:test'
import assert from 'node:assert/strict'
import { createPluginGameModes, gameNodeLines } from '../tavern-plugin/lib/domain/plugin-game-mode.js'

// A game that declares director: true has each committed node's new lines directed by the registered director; the record rides
// on the node (frame.stage) and moves with the game's timeline. Without the declaration the director is never called.
function harness() {
  let doc = null
  const writes = []
  const modes = createPluginGameModes({ read: async () => doc && structuredClone(doc),
    write: async (_, expected, next) => {
      if ((doc?.revision ?? null) !== expected) throw new Error('玩法状态已变化，请刷新后重试')
      writes.push(next.revision); doc = structuredClone(next)
    },
    allowed: async () => {}, runAgent: async () => ({ text: '' }) })
  return { modes, doc: () => doc, writes }
}
const game = (director, extra = {}) => ({ name: 'game', version: 1, ...(director === undefined ? {} : { director }),
  create: () => ({ state: { lines: [{ id: 'l0', text: '开场。' }], seq: 1 } }),
  advance: async ({ state, input }) => {
    if (extra.gate) await extra.gate()
    const lines = [...state.lines, ...input.say.map((text, i) => ({ id: 'l' + (state.seq + i), ...(i ? { speaker: '水原焰', emotion: 'calm' } : {}), text }))]
    return { state: { lines, seq: state.seq + input.say.length } }
  },
  project: ({ state }) => ({ lines: state.lines }) })
const record = n => ({ digest: String(n).repeat(64).slice(0, 64), n })
const settle = () => new Promise(resolve => setTimeout(resolve, 10))

test('a node\'s new lines are only those its node adds', () => {
  assert.deepEqual(gameNodeLines({ lines: [{ id: 'a', text: 'x' }] }, { lines: [{ id: 'a', text: 'x' }, { id: 'b', speaker: ' 焰 ', text: '走吧', emotion: 'calm' }, { id: 'c', text: ' ' }] }),
    [{ speaker: '焰', text: '走吧', emotion: 'calm' }])
  assert.deepEqual(gameNodeLines(null, { lines: [{ id: 'a', text: '开场' }] }), [{ text: '开场' }])
})

test('a declared game directs each node once, the record rides on the node and the next continues from it', async () => {
  const { modes, doc, writes } = harness()
  const calls = []
  let n = 0
  modes.director({ run: async input => { calls.push(input); return record(++n) }, view: value => ({ digest: value.digest, n: value.n }) })
  modes.register('card', game(true))
  await modes.execute('g', { op: 'create', key: 'card:game' })
  await settle()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].lines, [{ text: '开场。' }])
  assert.equal(calls[0].previous, null)
  assert.deepEqual(doc().frames[0].stage, record(1))
  // the record is the node's presentation, not a move: the player's revision stays
  assert.equal(doc().revision, 1)
  assert.deepEqual(writes, [1, 1])
  assert.deepEqual((await modes.view('g')).stage, { digest: record(1).digest, n: 1 })

  await modes.execute('g', { op: 'advance', revision: 1, input: { say: ['门开了。', '走吧'] } })
  await settle()
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].lines, [{ text: '门开了。' }, { speaker: '水原焰', text: '走吧', emotion: 'calm' }])
  assert.deepEqual(calls[1].previous, record(1))
  assert.equal(calls[1].frameId, doc().frames[1].id)
  assert.deepEqual(await modes.stageRecord('g'), record(2))

  // a rewind shows the earlier node's record; branching from it continues from that record
  await modes.execute('g', { op: 'seek', revision: 2, cursor: 0 })
  assert.deepEqual(await modes.stageRecord('g'), record(1))
  assert.equal((await modes.view('g')).stage.n, 1)
  await modes.execute('g', { op: 'seek', revision: 3, cursor: 1 })
  assert.equal((await modes.view('g')).stage.n, 2)
  await modes.execute('g', { op: 'seek', revision: 4, cursor: 0 })
  await modes.execute('g', { op: 'advance', revision: 5, input: { say: ['另一条路。'] } })
  await settle()
  assert.deepEqual(calls[2].previous, record(1))
  assert.equal(doc().frames.length, 2)
  assert.deepEqual(doc().frames[1].stage, record(3))
})

test('a newer node or a seek stops the director still at work; a failed director leaves the node as committed', async () => {
  const { modes, doc } = harness()
  const signals = []
  let fail = false
  modes.director({ run: ({ signal }) => { signals.push(signal); if (fail) return Promise.reject(new Error('导演失败')); return new Promise(() => {}) }, view: value => value })
  modes.register('card', game(true))
  await modes.execute('g', { op: 'create', key: 'card:game' })
  await modes.execute('g', { op: 'advance', revision: 1, input: { say: ['一'] } })
  assert.equal(signals[0].aborted, true)
  assert.equal(signals[1].aborted, false)
  await modes.execute('g', { op: 'seek', revision: 2, cursor: 0 })
  assert.equal(signals[1].aborted, true)
  fail = true
  await modes.execute('g', { op: 'advance', revision: 3, input: { say: ['二'] } })
  await settle()
  assert.equal(doc().cursor, 1)
  assert.equal(doc().frames.some(frame => frame.stage), false)
  assert.equal((await modes.view('g')).stage, undefined)
})

test('a record landing while the next action runs stays on its node', async () => {
  const { modes, doc } = harness()
  let release, finish
  const gate = new Promise(resolve => { release = resolve })
  modes.director({ run: async ({ lines }) => lines[0].text === '开场。' ? new Promise(resolve => { finish = () => resolve(record(7)) }) : null, view: value => value })
  modes.register('card', game(true, { gate: () => gate }))
  await modes.execute('g', { op: 'create', key: 'card:game' })
  const advancing = modes.execute('g', { op: 'advance', revision: 1, input: { say: ['下一步'] } })
  await settle()
  finish()
  await settle()
  assert.deepEqual(doc().frames[0].stage, record(7))
  release()
  await advancing
  assert.deepEqual(doc().frames[0].stage, record(7))
  assert.equal(doc().revision, 2)
})

test('a game without the declaration never calls the director', async () => {
  const { modes, doc } = harness()
  let calls = 0
  modes.director({ run: async () => { calls++; return record(1) }, view: value => value })
  modes.register('card', game(undefined))
  await modes.execute('g', { op: 'create', key: 'card:game' })
  await modes.execute('g', { op: 'advance', revision: 1, input: { say: ['一'] } })
  await settle()
  assert.equal(calls, 0)
  assert.equal(doc().frames.some(frame => frame.stage), false)
  assert.equal((await modes.view('g')).stage, undefined)
  assert.equal(await modes.stageRecord('g'), null)
  assert.throws(() => modes.register('card2', game('yes')), /director/)
})

test('steps inside an open turn share one node: the director continues from the record its earlier steps were shown with', async () => {
  const { modes, doc } = harness()
  const calls = []
  let n = 0
  modes.director({ run: async input => { calls.push(input); return record(++n) }, view: value => value })
  const open = game(true)
  modes.register('card', { ...open, advance: async args => ({ ...await open.advance(args), ...(args.input.turnEnd === false ? { turnEnd: false } : {}) }) })
  await modes.execute('g', { op: 'create', key: 'card:game' })
  await settle()
  await modes.execute('g', { op: 'advance', revision: 1, input: { say: ['甲说。'], turnEnd: false } })
  await settle()
  await modes.execute('g', { op: 'advance', revision: 2, input: { say: ['乙说。'] } })
  await settle()
  assert.equal(doc().frames.length, 2, 'one node for the whole turn')
  assert.deepEqual(doc().frames.map(frame => frame.turn), [1, 2])
  assert.equal(doc().frames[1].open, undefined, 'the last step ended the turn')
  assert.deepEqual(calls[2].lines, [{ text: '乙说。' }], 'only the step\'s own lines')
  assert.deepEqual(calls[2].previous, record(2), 'from the record the turn\'s first step was shown with')
  assert.deepEqual(doc().frames[1].stage, record(3))
})

test('the record a node was shown with stays when a quiet step continues its turn or its node leaves the undo window', async () => {
  const { modes, doc } = harness()
  let n = 0
  modes.director({ run: async () => record(++n), view: value => value })
  const open = game(true)
  modes.register('card', { ...open, advance: async args => ({ ...await open.advance(args), ...(args.input.turnEnd === false ? { turnEnd: false } : {}) }) })
  await modes.execute('g', { op: 'create', key: 'card:game' })
  await settle()
  await modes.execute('g', { op: 'advance', revision: 1, input: { say: ['甲说。'], turnEnd: false } })
  await settle()
  await modes.execute('g', { op: 'advance', revision: 2, input: { say: [] } })
  await settle()
  assert.deepEqual(doc().frames[1].stage, record(2), 'a step without new lines keeps the record its turn was shown with')
  for (let i = 0; i < 35; i++) await modes.execute('g', { op: 'advance', revision: doc().revision, input: { say: [] } })
  assert.equal(doc().frames.length, 31)
  assert.deepEqual(await modes.stageRecord('g'), record(2), 'the oldest kept node carries the record shown before it')
})
