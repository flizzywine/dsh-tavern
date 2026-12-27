import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mergeProfileManifest } from '../bin/profile-configuration.mjs'

async function loadPlatformModule() {
  const result = await build({
    entryPoints: ['tavern-plugin/src/ui/mobile/platform.ts'],
    bundle: true,
    format: 'esm',
    write: false,
    target: 'es2020',
  })
  const code = result.outputFiles[0].text
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
}

test('resolveMediaUrl rewrites loopback URLs on remote origins and preserves them on local origins', async () => {
  const { resolveMediaUrl } = await loadPlatformModule()
  // Remote Pocket / LAN origin must rewrite localhost/127.0.0.1 to same-origin relative path
  assert.equal(
    resolveMediaUrl('http://127.0.0.1:3088/api/dsh-tavern/media/abc.png?lease=1', 'https://pocket.example.com'),
    '/api/dsh-tavern/media/abc.png?lease=1',
  )
  assert.equal(
    resolveMediaUrl('http://localhost:3088/api/dsh-tavern/audio/bgm.mp3', 'http://192.168.1.20:3088'),
    '/api/dsh-tavern/audio/bgm.mp3',
  )
  // Local origin keeps loopback URL untouched
  assert.equal(
    resolveMediaUrl('http://127.0.0.1:3088/api/dsh-tavern/media/abc.png', 'http://127.0.0.1:3088'),
    'http://127.0.0.1:3088/api/dsh-tavern/media/abc.png',
  )
  // Non-loopback external URLs, relative paths, and data URLs stay untouched
  assert.equal(
    resolveMediaUrl('https://cdn.example.com/img.png', 'https://pocket.example.com'),
    'https://cdn.example.com/img.png',
  )
  assert.equal(resolveMediaUrl('/api/dsh-tavern/media/x.png', 'https://pocket.example.com'), '/api/dsh-tavern/media/x.png')
  assert.equal(resolveMediaUrl('data:image/png;base64,AA==', 'https://pocket.example.com'), 'data:image/png;base64,AA==')
})

test('createPlatformBridge uses Android DshNativeDownload when available', async () => {
  const { createPlatformBridge } = await loadPlatformModule()
  const prevWindow = globalThis.window
  const calls = []
  try {
    globalThis.window = {
      location: { href: 'http://127.0.0.1:3081/api/dsh-tavern/client-assets/mobile/index.html', origin: 'http://127.0.0.1:3081' },
      DshNativeDownload: {
        downloadUrl(url, filename) {
          calls.push({ kind: 'url', url, filename })
          return true
        },
        begin(name, mime) {
          calls.push({ kind: 'begin', name, mime })
          return 'dl-1'
        },
        chunk(id, b64) {
          calls.push({ kind: 'chunk', id, size: b64.length })
          return true
        },
        finish(id) {
          calls.push({ kind: 'finish', id })
          return true
        },
      },
    }
    const bridge = createPlatformBridge()
    assert.equal(bridge.isAndroidNative, true)
    assert.equal(await bridge.downloadUrl('/api/dsh-tavern/export.zip', 'export.zip'), true)
    assert.equal(calls[0].kind, 'url')
    assert.equal(calls[0].url, 'http://127.0.0.1:3081/api/dsh-tavern/export.zip')

    const ok = await bridge.downloadBlob(new Blob(['hello tavern'], { type: 'text/plain' }), 'note.txt')
    assert.equal(ok, true)
    assert.deepEqual(
      calls.slice(1).map((c) => c.kind),
      ['begin', 'chunk', 'finish'],
    )
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
})

test('mergeProfileManifest retires dsh-web-mobile when thinMobileShell is enabled on Android', () => {
  const merged = mergeProfileManifest({
    source: {
      dsh: { profile: { bundles: ['dsh-tavern-plugin', 'dsh-web-mobile'] } },
      devDependencies: { 'dsh-tavern-plugin': 'workspace:*', 'dsh-web-mobile': '3.1.0' },
    },
    host: 'android',
    thinMobileShell: true,
  })
  assert.equal(merged.dsh.profile.bundles.includes('dsh-web-mobile'), false)
  assert.equal(merged.dependencies['dsh-web-mobile'], undefined)
})
