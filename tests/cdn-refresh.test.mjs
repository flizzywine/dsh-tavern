import assert from 'node:assert/strict'
import test from 'node:test'
import { refreshCdn, selectPurgeFiles } from '../.github/scripts/refresh-cdn.mjs'
import { buildDistPointer } from '../.github/scripts/write-dist-pointer.mjs'

function fixture({ throttled = true, revisions = ['old'], purgeError = false, manifest, previousManifest } = {}) {
  const logs = [], calls = [], delays = []
  let checks = 0
  return {
    logs, calls, delays,
    options: {
      repo: 'owner/repo', branch: 'main',
      manifest: manifest || { revision: 'new', archive: { commit: 'archive-sha' } },
      ...(previousManifest !== undefined ? { previousManifest } : {}),
      sleep: async ms => delays.push(ms), log: text => logs.push(text),
      request: async url => {
        calls.push(url)
        if (url.includes('purge.')) {
          if (purgeError) return new Response('', { status: 503 })
          return Response.json({ paths: { '/entry': { throttled, throttlingReset: 2822 } } })
        }
        if (url.endsWith('runtime.zip')) return new Response('zip')
        return Response.json({ revision: revisions[Math.min(checks++, revisions.length - 1)] })
      },
    },
  }
}

test('HTTP 200 purge throttling remains a failure when CDN is stale, with a retry time', async () => {
  const { options, logs, calls, delays } = fixture()
  await assert.rejects(refreshCdn(options), /stale manifest.*Purge throttled.*2822 seconds.*48 minutes/)
  assert.equal(logs.filter(line => line.includes('purge throttled')).length, 4)
  assert.equal(calls.filter(url => url.includes('cdn.jsdelivr.net')).length, 1)
  assert.deepEqual(delays, [])
})

test('throttling does not fail a verified matching CDN, and immutable archive is warmed', async () => {
  const { options, calls } = fixture({ revisions: ['new'] })
  await refreshCdn(options)
  assert.ok(calls.at(-1).endsWith('@archive-sha/runtime.zip'))
})

test('unthrottled stale CDN still fails the revision consistency check', async () => {
  const { options } = fixture({ throttled: false })
  await assert.rejects(refreshCdn(options), /stale manifest/)
})

test('purge HTTP failure is reported and does not skip revision verification', async () => {
  const { options, logs } = fixture({ purgeError: true, revisions: ['new'] })
  await refreshCdn(options)
  assert.equal(logs.filter(line => line.includes('HTTP 503')).length, 4)
})

test('selectPurgeFiles skips unchanged entrypoint scripts to preserve purge quota', async () => {
  const prev = {
    files: [
      { path: 'install.ps1', sha256: 'a'.repeat(64) },
      { path: 'install.sh', sha256: 'b'.repeat(64) },
      { path: 'android/setup.sh', sha256: 'c'.repeat(64) },
    ],
  }
  const currSame = { revision: 'new', archive: { commit: 'archive-sha' }, files: prev.files }
  assert.deepEqual(selectPurgeFiles(currSame, prev), ['dsh-tavern-runtime.json'])

  const currChanged = {
    revision: 'new',
    archive: { commit: 'archive-sha' },
    files: [
      { path: 'install.ps1', sha256: 'd'.repeat(64) },
      { path: 'install.sh', sha256: 'b'.repeat(64) },
      { path: 'android/setup.sh', sha256: 'c'.repeat(64) },
    ],
  }
  assert.deepEqual(selectPurgeFiles(currChanged, prev), ['install.ps1', 'dsh-tavern-runtime.json'])

  const { options, calls } = fixture({ revisions: ['new'], manifest: currSame, previousManifest: prev })
  await refreshCdn(options)
  const purgeCalls = calls.filter(url => url.includes('purge.jsdelivr.net'))
  assert.equal(purgeCalls.length, 1)
  assert.ok(purgeCalls[0].endsWith('/dsh-tavern-runtime.json'))
})

test('buildDistPointer builds validated short-TTL pointer payload', () => {
  const distCommit = '1'.repeat(40)
  const revision = '2'.repeat(40)
  const pointer = buildDistPointer({
    distCommit,
    manifest: { revision, releaseSequence: 42, version: '3.7.0' },
    branch: 'main',
    updatedAt: '2026-12-16T00:00:00.000Z',
  })
  assert.deepEqual(pointer, {
    schemaVersion: 1,
    branch: 'main',
    distCommit,
    revision,
    releaseSequence: 42,
    version: '3.7.0',
    updatedAt: '2026-12-16T00:00:00.000Z',
  })
  assert.throws(() => buildDistPointer({ distCommit: 'short', manifest: { revision, releaseSequence: 1 } }), /40-char/)
})
