// The stage status is asked again on every break and return of the connection. One question that gets no answer says
// nothing about the stage: a client that is up stays up, and the next answer counts. One that is not up yet reports why.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { createStageClientLoader } = createRequire(import.meta.url)('../tavern-plugin/src/client/stage-client-loader.cjs')
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0)) }

function open(t, { load = async () => ({ default: { apply() {} } }) } = {}) {
  let wake, reconnect, changed, answer = async () => ({ status: 'ready', installed: true })
  const seen = [], reports = [], disposed = [], installs = []
  const loader = createStageClientLoader({
    sessions: { list: { getSnapshot: () => ({ current: 'game', byId: {} }), subscribe: () => () => {} } },
    views: { getSnapshot: () => ({ phase: 'ready', view: { stage: { dialogue: true, stage: true } } }), subscribe: () => () => {}, invalidate() {} },
    runtime: { read: () => answer(), subscribe(onChanged, onWake, onConnect) {
      changed = onChanged; wake = onWake; reconnect = onConnect
      return () => {}
    } },
    load, install(plugin) { installs.push(plugin); return { dispose() { disposed.push(1) } } }, report: error => reports.push(error.message) })
  loader.availability.subscribe(() => seen.push(loader.availability.getSnapshot()))
  const stop = loader.start()
  t.after(() => stop())
  return { seen, reports, disposed, installs, stop, retry: loader.retry, reconnect, changed,
    up: loader.availability.getSnapshot, problem: loader.status.getSnapshot,
    answers(next) { answer = next }, async wake() { wake(); await settle() } }
}
const offline = async () => { throw new Error('offline') }

test('failed imports: reconnect and manual retry each get one fresh module key, then reuse the installed client', async t => {
  const attempts = [], pending = Promise.withResolvers(), plugin = { apply() {} }
  const game = open(t, { async load(key) {
    attempts.push(key)
    if (new Set(attempts).size < 3) throw new TypeError('interrupted download')
    return pending.promise
  } })
  await settle()
  assert.equal(attempts.length, 1)
  game.reconnect()
  game.changed({ version: 1 }) // The same connection immediately replays its snapshot.
  await settle()
  assert.equal(attempts.length, 2)
  assert.equal(new Set(attempts).size, 2)
  game.retry()
  await settle()
  game.reconnect(); game.retry(); game.reconnect()
  await settle()
  assert.equal(attempts.length, 3)
  assert.equal(new Set(attempts).size, 3)
  pending.resolve({ default: plugin })
  await settle()
  game.reconnect()
  await settle()
  assert.deepEqual(game.installs, [plugin])
  assert.equal(attempts.length, 3)
  assert.equal(game.problem(), null)
  game.stop()
  game.reconnect(); game.retry()
  await settle()
  assert.deepEqual(game.disposed, [1])
  assert.equal(game.installs.length, 1)
})

for (const scenario of ['reconnect ready first', 'import fails during reconnect read', 'wake after failure']) {
  test(`interrupted import recovers without another signal: ${scenario}`, async t => {
    const first = Promise.withResolvers(), status = Promise.withResolvers(), keys = [], plugin = { apply() {} }
    const game = open(t, { load(key) {
      keys.push(key)
      // WebKit returns the same rejected promise for the original module key.
      return key === keys[0] ? first.promise : { default: plugin }
    } })
    await settle()
    if (scenario === 'import fails during reconnect read') game.answers(() => status.promise)
    if (scenario !== 'wake after failure') {
      game.reconnect()
      game.changed({ version: 1 })
      await settle()
    }
    assert.equal(keys.length, 1)
    first.reject(new TypeError('network'))
    await settle()
    if (scenario === 'wake after failure') await game.wake()
    status.resolve({ status: 'ready', installed: true })
    await settle()
    assert.equal(new Set(keys).size, 2)
    assert.deepEqual(game.installs, [plugin])
    assert.equal(game.problem(), null)
    game.reconnect()
    await game.wake()
    assert.equal(keys.length, 2)
    assert.deepEqual(game.installs, [plugin])
  })
}

test('reconnects during a pending import allow only one more attempt if the network stays down', async t => {
  const first = Promise.withResolvers(), keys = []
  const game = open(t, { async load(key) {
    keys.push(key)
    if (keys.length === 1) return first.promise
    if (keys.length === 2) throw new TypeError('still offline')
    return { default: { apply() {} } }
  } })
  await settle()
  game.reconnect(); game.reconnect()
  await settle()
  first.reject(new TypeError('network'))
  await settle()
  assert.equal(keys.length, 2)
  assert.notEqual(keys[0], keys[1])
  assert.equal(game.problem()?.message, 'still offline')
  assert.equal(game.installs.length, 0)
})

test('reconnection never replaces a module key for invalid code or a rejected export', async t => {
  const keys = []
  const game = open(t, { async load(key) {
    keys.push(key)
    if (keys.length === 1) throw new SyntaxError('invalid module')
    return { default: {} }
  } })
  await settle()
  game.reconnect()
  await settle()
  game.retry()
  await settle()
  assert.equal(new Set(keys).size, 1)
  assert.equal(game.problem()?.kind, 'error')
  assert.equal(game.installs.length, 0)
})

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
