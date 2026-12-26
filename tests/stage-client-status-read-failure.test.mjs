// The stage status is asked again on every break and return of the connection. One question that gets no answer says
// nothing about the stage: a client that is up stays up, and the next answer counts. One that is not up yet reports why.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { createStageClientLoader } = createRequire(import.meta.url)('../tavern-plugin/src/client/stage-client-loader.cjs')
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0)) }

function open(t, { load = async () => ({ default: { apply() {} } }) } = {}) {
  let wake, answer = async () => ({ status: 'ready', installed: true })
  const seen = [], reports = [], disposed = []
  const loader = createStageClientLoader({
    sessions: { list: { getSnapshot: () => ({ current: 'game', byId: {} }), subscribe: () => () => {} } },
    views: { getSnapshot: () => ({ phase: 'ready', view: { stage: { dialogue: true, stage: true } } }), subscribe: () => () => {}, invalidate() {} },
    runtime: { read: () => answer(), subscribe(_changed, onWake) { wake = onWake; return () => {} } },
    load, install: () => ({ dispose() { disposed.push(1) } }), report: error => reports.push(error.message) })
  loader.availability.subscribe(() => seen.push(loader.availability.getSnapshot()))
  const stop = loader.start()
  t.after(() => stop())
  return { seen, reports, disposed, up: loader.availability.getSnapshot, problem: loader.status.getSnapshot,
    answers(next) { answer = next }, async wake() { wake(); await settle() } }
}
const offline = async () => { throw new Error('offline') }

test('a running stage stays through a status read that fails, and goes when the server says so', async t => {
  const game = open(t)
  await settle()
  assert.equal(game.up(), true)
  game.answers(offline)
  await game.wake()
  assert.equal(game.up(), true, 'one unanswered question does not take the stage away')
  assert.deepEqual(game.seen, [true], 'not even for a moment')
  assert.equal(game.problem(), null)
  assert.deepEqual(game.reports, ['offline'], 'the failure is still reported')
  game.answers(async () => ({ status: 'disabled', installed: false }))
  await game.wake()
  assert.equal(game.up(), false)
  assert.equal(game.problem()?.kind, 'off')
})

test('a stage that is not up yet says why it cannot come, and comes with the next answer', async t => {
  const game = open(t)
  game.answers(offline)
  await game.wake()
  assert.equal(game.up(), false)
  assert.equal(game.problem()?.kind, 'error')
  game.answers(async () => ({ status: 'ready', installed: true }))
  await game.wake()
  assert.equal(game.up(), true)
  assert.equal(game.problem(), null)
})

test('a failed read while the client is still downloading does not count as a running stage', async t => {
  let finish
  const game = open(t, { load: () => new Promise(resolve => { finish = () => resolve({ default: { apply() {} } }) }) })
  await settle()
  game.answers(offline)
  await game.wake()
  assert.equal(game.up(), false)
  assert.equal(game.problem()?.kind, 'error')
  finish()
  await settle()
  game.answers(async () => ({ status: 'ready', installed: true }))
  await game.wake()
  assert.equal(game.up(), true)
})
