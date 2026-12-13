import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ON_DEMAND_RUNTIME_ASSETS,
  TAVERN_RUNTIME_ASSET_PREFIX as prefix,
  readTavernRuntimeAsset,
} from '../tavern-plugin/lib/domain/tavern-runtime-assets.js'
import { registerTavernHttpRoutes } from '../tavern-plugin/lib/http/routes.js'
import { excludedRuntimeAsset } from '../.github/scripts/runtime-asset-exclusions.mjs'

test('ON_DEMAND_RUNTIME_ASSETS entries match shipped vendor files exactly', () => {
  const vendorDir = path.resolve('tavern-plugin/lib/vendor/runtime-assets')
  for (const [relative, expected] of Object.entries(ON_DEMAND_RUNTIME_ASSETS)) {
    const bytes = readFileSync(path.join(vendorDir, relative))
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    assert.equal(bytes.length, expected.bytes, `${relative} bytes mismatch`)
    assert.equal(sha256, expected.sha256, `${relative} sha256 mismatch`)
  }
})

test('运行时资源清单与安装包排除规则一一对应', () => {
  const vendorDir = path.resolve('tavern-plugin/lib/vendor/runtime-assets')
  const prefixPath = 'tavern-plugin/lib/vendor/runtime-assets/'
  const files = []
  const walk = dir => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name)
      if (item.isDirectory()) walk(full)
      else files.push(prefixPath + path.relative(vendorDir, full).split(path.sep).join('/'))
    }
  }
  walk(vendorDir)
  const excluded = files.filter(file => excludedRuntimeAsset(file))
  const catalog = new Set(Object.keys(ON_DEMAND_RUNTIME_ASSETS).map(relative => prefixPath + relative))
  // Excluded from runtime.zip because the server fetches them on demand; keep both sides in step so a new
  // exclusion cannot ship an installed copy that answers 503 for the file it just dropped.
  for (const file of catalog) assert.ok(excluded.includes(file), `按需资源必须排除出安装包：${file}`)
  for (const file of excluded) assert.ok(catalog.has(file) || file.endsWith('.ttf'), `被排除的运行库必须在按需清单里（.ttf 是浏览器回退字体）：${file}`)
})

test('readTavernRuntimeAsset downloads, verifies, caches, and rejects tampered on-demand assets', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-rt-asset-'))
  try {
    const vendorDir = path.join(root, 'empty-vendor')
    const dataRoot = path.join(root, 'data')
    const payload = Buffer.from('export const ok = true;\n', 'utf8')
    const sha256 = createHash('sha256').update(payload).digest('hex')
    const badSha = createHash('sha256').update('export const expected = 1;\n').digest('hex')
    const catalog = {
      'three/build/three.module.js': { bytes: payload.length, sha256 },
      'pixi/pixi.min.js': { bytes: payload.length, sha256: badSha },
    }
    let calls = 0
    const fetchImpl = async url => {
      calls += 1
      return {
        ok: true,
        redirected: false,
        url,
        headers: new Headers({ 'content-length': String(payload.length) }),
        body: new ReadableStream({
          start(controller) { controller.enqueue(payload); controller.close() }
        }),
      }
    }

    const first = await readTavernRuntimeAsset(prefix + 'three/build/three.module.js', {
      dataRoot,
      vendorRoot: pathToFileURL(vendorDir + path.sep),
      fetchImpl,
      revision: 'deadbeef',
      catalog,
    })
    assert.deepEqual(first.body, payload)
    assert.equal(calls, 1)

    const second = await readTavernRuntimeAsset(prefix + 'three/build/three.module.js', {
      dataRoot,
      vendorRoot: pathToFileURL(vendorDir + path.sep),
      fetchImpl: async () => { throw new Error('should not hit network when cached') },
      revision: 'deadbeef',
      catalog,
    })
    assert.deepEqual(second.body, payload)

    await assert.rejects(() => readTavernRuntimeAsset(prefix + 'pixi/pixi.min.js', {
      dataRoot,
      vendorRoot: pathToFileURL(vendorDir + path.sep),
      fetchImpl,
      revision: 'deadbeef',
      catalog,
    }), /下载失败/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('readTavernRuntimeAsset accepts compressed mirrors whose Content-Length counts encoded bytes', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-rt-compressed-'))
  try {
    const vendorDir = path.join(root, 'empty-vendor')
    const dataRoot = path.join(root, 'data')
    const payload = Buffer.from('/* served through br */\nexport const ok = 1;\n', 'utf8')
    const sha256 = createHash('sha256').update(payload).digest('hex')
    const catalog = { 'pixi/pixi.min.js': { bytes: payload.length, sha256 } }
    let calls = 0
    const fetchImpl = async url => {
      calls += 1
      return {
        ok: true, redirected: false, url,
        headers: new Headers({ 'content-length': '41', 'content-encoding': 'br' }),
        body: new ReadableStream({ start(controller) { controller.enqueue(payload); controller.close() } }),
      }
    }
    const asset = await readTavernRuntimeAsset(prefix + 'pixi/pixi.min.js', {
      dataRoot, vendorRoot: pathToFileURL(vendorDir + path.sep), fetchImpl, revision: 'deadbeef', catalog,
    })
    assert.deepEqual(asset.body, payload)
    assert.equal(calls, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// Serve the real vendor route on loopback, as the plugin does inside its web server.
async function serveRuntimeRoutes(t, options = {}) {
  const server = createServer()
  let handler
  registerTavernHttpRoutes({
    ctx: { get: () => ({ server, register(spec) { if (spec.path === '/api/dsh-tavern') handler = spec.handler; return () => {} } }), effect: fn => fn() },
    dispatch: async () => ({}), str: String, performanceDiagnostics: { http() {} }, runtimeGeneration: 'g',
    runtimeReadiness: Promise.resolve({ ok: true }),
    ...options,
  })
  server.on('request', (req, res) => handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections?.(); server.close() })
  return 'http://127.0.0.1:' + server.address().port + prefix
}

test('运行时资源路由：缺失的可选运行库按需下载、校验并缓存，不再直接 503', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-rt-route-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const vendorRoot = pathToFileURL(path.join(root, 'vendor') + path.sep)
  const dataRoot = path.join(root, 'data')
  const pixi = readFileSync(path.resolve('tavern-plugin/lib/vendor/runtime-assets/pixi/pixi.min.js'))
  let downloads = 0
  const fetchImpl = async url => {
    downloads += 1
    const body = String(url).includes('pixi.min.js') ? pixi : Buffer.from('tampered')
    return { ok: true, redirected: false, url, headers: new Headers({ 'content-length': String(body.length) }),
      body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(body)); controller.close() } }) }
  }
  const base = await serveRuntimeRoutes(t, { runtimeAssets: { dataRoot, vendorRoot, fetchImpl } })
  const url = base + 'pixi/pixi.min.js'
  const first = await fetch(url)
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('content-type'), 'text/javascript; charset=utf-8')
  assert.equal(first.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), pixi)
  assert.equal(downloads, 1)
  // The verified copy is cached under <dataRoot>/vendor-cache, so the next visitor stays offline.
  const second = await fetch(url)
  assert.equal(second.status, 200)
  assert.deepEqual(Buffer.from(await second.arrayBuffer()), pixi)
  assert.equal(downloads, 1)
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(Number(head.headers.get('content-length')), pixi.length)
  const notModified = await fetch(url, { headers: { 'If-None-Match': '"' + ON_DEMAND_RUNTIME_ASSETS['pixi/pixi.min.js'].sha256 + '"' } })
  assert.equal(notModified.status, 304)
  // A payload that fails SHA-256 verification surfaces as a load failure instead of running.
  const rejected = await fetch(base + 'three/build/three.core.js')
  assert.equal(rejected.status, 503)
  const reply = await rejected.json()
  assert.equal(reply.ok, false)
  assert.match(reply.error, /运行时资源下载失败/)
})

test('运行时资源路由：清单里每一项在本地缺失时都能按需取回', async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-rt-route-all-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const vendorRoot = pathToFileURL(path.join(root, 'vendor') + path.sep)
  const dataRoot = path.join(root, 'data')
  const vendorDir = path.resolve('tavern-plugin/lib/vendor/runtime-assets')
  let downloads = 0
  const fetchImpl = async url => {
    downloads += 1
    // Mirrors carry the asset under the repository's vendor path; the request URL is the served prefix.
    const pathname = new URL(url).pathname
    const marker = '/vendor/runtime-assets/'
    const relative = decodeURIComponent(pathname.slice(pathname.indexOf(marker) + marker.length))
    const body = readFileSync(path.join(vendorDir, relative))
    return { ok: true, redirected: false, url, headers: new Headers({ 'content-length': String(body.length) }),
      body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(body)); controller.close() } }) }
  }
  const base = await serveRuntimeRoutes(t, { runtimeAssets: { dataRoot, vendorRoot, fetchImpl } })
  // The installed copy ships none of these files; every catalog entry must still come back 200 and intact.
  for (const [relative, expected] of Object.entries(ON_DEMAND_RUNTIME_ASSETS)) {
    const response = await fetch(base + relative)
    assert.equal(response.status, 200, relative)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.length, expected.bytes, relative)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256, relative)
  }
  assert.equal(downloads, Object.keys(ON_DEMAND_RUNTIME_ASSETS).length)
})

test('运行时资源路由：本地 vendor 文件仍按 Range 与 ETag 提供', async t => {
  const base = await serveRuntimeRoutes(t)
  const url = base + 'jquery/jquery.min.js'
  const full = await fetch(url)
  assert.equal(full.status, 200)
  const total = Number(full.headers.get('content-length'))
  await full.arrayBuffer()
  const part = await fetch(url, { headers: { Range: 'bytes=0-9' } })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), 'bytes 0-9/' + total)
  const notModified = await fetch(url, { headers: { 'If-None-Match': full.headers.get('etag') } })
  assert.equal(notModified.status, 304)
})
