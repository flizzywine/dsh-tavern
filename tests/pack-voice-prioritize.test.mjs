import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setImmediate as nextTurn } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const { createPackVoicePlayer } = require('../tavern-plugin/src/client/pack-playback.cjs')

const controllerSource = readFileSync(
  new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/controller.cjs', import.meta.url),
  'utf8',
)

function createHarness(maxPrefetch = 6) {
  const requests = []
  const controls = new Map()
  let counter = 0
  const service = {
    apiVersion: 1,
    available: () => true,
    subscribe: () => () => {},
    synthesize({ text }, { signal }) {
      requests.push(text)
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          return
        }
        const onAbort = () => {
          controls.delete(text)
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        controls.set(text, {
          resolve() {
            signal.removeEventListener('abort', onAbort)
            controls.delete(text)
            resolve({ ticket: `ticket-${++counter}`, key: `key-${text}` })
          },
          reject(error) {
            signal.removeEventListener('abort', onAbort)
            controls.delete(text)
            reject(error)
          },
        })
      })
    },
    async audio(ticket) {
      return { size: 16, ticket }
    },
  }
  const urls = {
    createObjectURL: () => `blob:voice-${++counter}`,
    revokeObjectURL: () => {},
  }
  const createAudio = url => ({
    src: url,
    paused: true,
    volume: 1,
    currentTime: 0,
    pause() { this.paused = true },
    async play() { this.paused = false },
  })
  const player = createPackVoicePlayer({
    getClient: () => service,
    createAudio,
    urls,
    maxPrefetch,
  })
  player.setEnabled(true)

  const descriptor = { available: true, voice: 'actor', scope: 's1' }
  const item = id => ({ owner: 'stage', id, text: id })

  return {
    player,
    requests,
    controls,
    item,
    prefetch: id => player.prefetch(descriptor, item(id)),
    play: id => player.play(descriptor, item(id)),
    prioritize: (...ids) => player.prioritize(ids.map(item)),
    cancelExcept: (...ids) => player.cancelPrefetch(ids.map(item)),
    finish(id) {
      const ctrl = controls.get(id)
      assert.ok(ctrl, `expected in-flight synthesis for ${id}`)
      ctrl.resolve()
    },
    fail(id, error) {
      const ctrl = controls.get(id)
      assert.ok(ctrl, `expected in-flight synthesis for ${id}`)
      ctrl.reject(error)
    },
    async drainAll() {
      for (let i = 0; i < 64; i++) {
        await nextTurn()
        if (!controls.size) return
        for (const id of [...controls.keys()]) controls.get(id).resolve()
      }
      assert.fail('voice synthesis queue did not settle')
    },
  }
}

test('full queue evicts obsolete unissued prefetches for new window without aborting started or current playback', async t => {
  const h = createHarness(5)
  t.after(() => h.player.dispose())

  const pA = h.prefetch('a')
  const pB = h.prefetch('b')
  const pOlder = h.prefetch('older')
  const pObsolete1 = h.prefetch('obsolete-1')
  const pCurrent = h.play('current')
  await nextTurn()

  assert.deepEqual(h.requests, ['a', 'b'])

  // Jumping to two new lines requires evicting obsolete unissued entries while keeping started (a, b) and current.
  h.prioritize('new-1', 'new-2')
  const pNew1 = h.prefetch('new-1')
  const pNew2 = h.prefetch('new-2')
  h.prioritize('new-1', 'new-2')

  assert.equal(await pObsolete1, false, 'obsolete tail entry evicted to admit new line')
  assert.equal(await pOlder, false, 'second obsolete unissued entry evicted to admit second new line')
  assert.equal(h.player.getError(h.item('obsolete-1')), null, 'evicted entry must not record a failure')
  assert.equal(h.player.getError(h.item('older')), null, 'evicted entry must not record a failure')

  // Completing started slots starts the prioritized new lines first.
  h.finish('a')
  await nextTurn()
  assert.deepEqual(h.requests, ['a', 'b', 'new-1'])

  h.finish('b')
  await nextTurn()
  assert.deepEqual(h.requests, ['a', 'b', 'new-1', 'new-2'])

  await h.drainAll()
  assert.equal(await pA, true)
  assert.equal(await pB, true)
  assert.equal(await pNew1, true)
  assert.equal(await pNew2, true)
  assert.equal(await pCurrent, true)
})

test('prioritize promotes live replacement job instead of stale cancelled entry and ignores stale queue entries when evicting', async t => {
  const h = createHarness(5)
  t.after(() => h.player.dispose())

  const pA = h.prefetch('a')
  const pB = h.prefetch('b')
  const pOlder = h.prefetch('older')
  const pVictim = h.prefetch('victim')
  const pCancelled = h.prefetch('target')
  await nextTurn()

  // Cancel 'target' while it is still queued (leaves an aborted stale entry in queue),
  // then re-request 'target' so pending.get(target) points to the new live job.
  h.cancelExcept('a', 'b', 'older', 'victim')
  const pRequeued = h.prefetch('target')

  // Promote 'target' ahead of 'older' and 'victim' despite the stale cancelled entry in queue.
  h.prioritize('target')
  h.finish('a')
  await nextTurn()
  assert.deepEqual(h.requests, ['a', 'b', 'target'], 'live replacement job must run next')

  // Fill back to maxPrefetch=5 with a stale cancelled entry at the tail, then prioritize a new line.
  // Currently pending (4): b (started), target (started), older (queued), victim (queued).
  const pStale = h.prefetch('stale-tail') // pending=5 (queued at tail)
  h.cancelExcept('b', 'target', 'older', 'victim') // cancels 'stale-tail' (leaves aborted entry in queue, pending=4)
  const pObsolete = h.prefetch('obsolete') // pending=5 (queued)
  await nextTurn()

  // Stale cancelled 'stale-tail' in queue must NOT consume eviction capacity; live 'obsolete' must be evicted instead.
  h.prioritize('fresh', 'older', 'victim')
  const pFresh = h.prefetch('fresh')
  h.prioritize('fresh', 'older', 'victim')

  assert.equal(await pObsolete, false, 'live obsolete unissued job must be evicted despite stale tail entry')
  assert.equal(h.player.getError(h.item('obsolete')), null)

  h.finish('b')
  await nextTurn()
  assert.equal(h.requests.at(-1), 'fresh', 'newly admitted line runs ahead of older queued lines')

  await h.drainAll()
  assert.equal(await pA, true)
  assert.equal(await pB, true)
  assert.equal(await pCancelled, false)
  assert.equal(await pStale, false)
  assert.equal(await pRequeued, true)
  assert.equal(await pFresh, true)
  assert.equal(await pOlder, true)
  assert.equal(await pVictim, true)
})

test('duplicates, falsy items, cached clips, and non-retryable failures do not cause unnecessary eviction', async t => {
  const h = createHarness(5)
  t.after(() => h.player.dispose())

  // Populate one cached clip and one permanently failed line (HTTP 400).
  const pCachedInit = h.prefetch('cached')
  const pBlockedInit = h.prefetch('blocked')
  await nextTurn()
  h.finish('cached')
  h.fail('blocked', Object.assign(new Error('bad request'), { status: 400 }))
  assert.equal(await pCachedInit, true)
  assert.equal(await pBlockedInit, false)
  assert.equal(h.player.getError(h.item('blocked')), 'bad request')

  const pA = h.prefetch('a')
  const pB = h.prefetch('b')
  const pOlder = h.prefetch('older')
  const pRetained = h.prefetch('retained')
  const pVictim = h.prefetch('victim')
  await nextTurn()

  // Cached and permanently failed items should trigger zero evictions.
  assert.doesNotThrow(() => h.player.prioritize([null, undefined, false, h.item('cached'), h.item('blocked'), h.item('cached')]))

  // Duplicate new item should evict only 1 obsolete entry ('victim'), keeping 'older' and 'retained'.
  h.player.prioritize([null, h.item('new-1'), h.item('new-1'), h.item('retained')])
  const pNew1 = h.prefetch('new-1')
  h.player.prioritize([h.item('new-1'), h.item('retained')])

  assert.equal(await pVictim, false)
  await h.drainAll()
  assert.equal(await pA, true)
  assert.equal(await pB, true)
  assert.equal(await pOlder, true)
  assert.equal(await pRetained, true)
  assert.equal(await pNew1, true)
})

test('stage controller prioritizes voiceWindow before and after prefetching', () => {
  const idx = controllerSource.indexOf('for (const handle of voiceWindow) void handle.prefetch?.();')
  assert.notEqual(idx, -1, 'expected voiceWindow prefetch loop in controller.cjs')
  const block = controllerSource.slice(idx - 120, idx + 180)
  const first = block.indexOf('voicePlayer.prioritize(voiceWindow);')
  const loop = block.indexOf('for (const handle of voiceWindow)')
  const second = block.indexOf('voicePlayer.prioritize(voiceWindow);', loop)
  assert.ok(first >= 0 && first < loop, 'prioritize(voiceWindow) must run before prefetch loop')
  assert.ok(second > loop, 'prioritize(voiceWindow) must also run after prefetch loop')
})
