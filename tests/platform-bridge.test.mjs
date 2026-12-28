import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mergeProfileManifest } from '../bin/profile-configuration.mjs'

async function loadPlatformModule() {
  const result = await build({
    entryPoints: ['tavern-plugin/src/ui/platform.ts'],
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

test('mergeProfileManifest retires dsh-web-mobile on Android', () => {
  const merged = mergeProfileManifest({
    source: {
      dsh: { profile: { bundles: ['dsh-tavern-plugin', 'dsh-web-mobile'] } },
      devDependencies: { 'dsh-tavern-plugin': 'workspace:*', 'dsh-web-mobile': '3.1.0' },
    },
    host: 'android',
  })
  assert.equal(merged.dsh.profile.bundles.includes('dsh-web-mobile'), false)
  assert.equal(merged.dependencies['dsh-web-mobile'], undefined)
})
