import assert from 'node:assert/strict'
import test from 'node:test'
import { abortCurrentLogReads, shareCurrentLogRead } from '../tavern-plugin/lib/domain/host-current-log-reads.js'

const share = (backend, signal, read, { version = 4, id = 'parent', path = '/stored/parent', revision = 'before' } = {}) =>
  shareCurrentLogRead(backend, version, id, path, revision, signal, read)

test('one backend shares only the same requested session, file and generation', async () => {
  const backend = {}
  const proxy = { [Symbol.for('cordis.original')]: backend }
  const release = Promise.withResolvers()
  let started = 0
  const read = async () => {
    const number = ++started
    await release.promise
    return { number }
  }
  const first = share(backend, undefined, read)
  const joined = share(proxy, undefined, read)
  const otherReads = [
    share(backend, undefined, read, { id: 'other' }),
    share(backend, undefined, read, { path: '/other/parent' }),
    share(backend, undefined, read, { version: 5 }),
    share(backend, undefined, read, { revision: 'after-append' }),
    share({}, undefined, read)
  ]
  await Promise.resolve()
  assert.equal(started, 6)
  release.resolve()
  const previous = await first
  assert.equal(previous, await joined)
  for (const other of await Promise.all(otherReads)) assert.notEqual(other, previous)
  assert.notEqual(await share(backend, undefined, read), previous)
})

test('cancelling one waiter leaves the shared read active and cancelling the last starts a fresh read', async () => {
  const backend = {}
  const first = new AbortController()
  const second = new AbortController()
  const tasks = []
  const read = signal => {
    const completion = Promise.withResolvers()
    tasks.push({ signal, completion })
    signal.addEventListener('abort', () => completion.reject(signal.reason), { once: true })
    return completion.promise
  }
  const a = share(backend, first.signal, read)
  const b = share(backend, second.signal, read)
  await Promise.resolve()
  assert.equal(tasks.length, 1)
  first.abort()
  await assert.rejects(a, { name: 'AbortError' })
  assert.equal(tasks[0].signal.aborted, false)
  second.abort()
  await assert.rejects(b, { name: 'AbortError' })
  assert.equal(tasks[0].signal.aborted, true)
  const restart = share(backend, undefined, read)
  await Promise.resolve()
  tasks[1].completion.resolve('new read')
  assert.equal(await restart, 'new read')

  const pending = share(backend, undefined, read)
  await Promise.resolve()
  abortCurrentLogReads(backend)
  await assert.rejects(pending, { name: 'AbortError' })
  const afterDispose = share(backend, undefined, read)
  await Promise.resolve()
  tasks[3].completion.resolve('after disposal')
  assert.equal(await afterDispose, 'after disposal')
})

test('a file change during the stable read is handled afresh for each caller', async () => {
  const backend = {}
  const revisions = []
  const read = async (_signal, expectedRevision) => {
    revisions.push(expectedRevision)
    if (expectedRevision === undefined) return revisions.length
  }
  assert.deepEqual(await Promise.all([share(backend, undefined, read), share(backend, undefined, read)]), [2, 3])
  assert.deepEqual(revisions, ['before', undefined, undefined])
})
