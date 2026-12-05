import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createFullPromptTemplateAssetReader, FULL_PROMPT_TEMPLATE_ASSET_PREFIX as prefix } from '../tavern-plugin/lib/domain/full-prompt-template-assets.js'

test('模板 HTTP 条件请求返回 304，不重复传输资源正文', async () => {
  const { registerTavernHttpRoutes } = await import('../tavern-plugin/lib/http/routes.js')
  let handler
  const webServer = { register(route) { if (route.path === '/api/dsh-tavern') handler = route.handler; return () => {} } }
  registerTavernHttpRoutes({ ctx: { get: name => name === 'webServer' ? webServer : undefined, effect: fn => fn() } })
  async function request(etag, host = '127.0.0.1:43170') {
    const response = {}
    await handler({ method: 'GET', url: prefix + 'index.js', headers: { host, 'if-none-match': etag } }, {
      writeHead(status, headers) { response.status = status; response.headers = headers },
      end(body) { response.body = body }
    })
    return response
  }
  assert.equal((await request('"outdated"', 'untrusted.invalid')).status, 403)
  const first = await request('"outdated"')
  assert.equal(first.status, 200)
  assert.ok(first.body.length > 0)
  const cached = await request('"old", W/' + first.headers.ETag)
  assert.equal(cached.status, 304)
  assert.equal(cached.body, undefined)
  assert.equal(cached.headers.ETag, first.headers.ETag)
})

test('本地缺失的模板静态 chunk 会按 manifest SHA-256 按需下载并缓存，篡改响应被拒绝', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-prompt-tpl-'))
  try {
    const artifactDir = path.join(root, 'artifact')
    const cacheDir = path.join(root, 'cache')
    const payload = Buffer.from('console.log("ok");\n', 'utf8')
    const sha256 = createHash('sha256').update(payload).digest('hex')
    const otherSha256 = createHash('sha256').update('console.log("expected");\n').digest('hex')
    writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({
      upstreamCommit: 'd6f520d149aba146305b0b781ddd691d449c28d2',
      files: {
        'chunk.js': { bytes: payload.length, sha256 },
        'bad.js': { bytes: payload.length, sha256: otherSha256 },
      },
    }))
    let fetches = 0
    const fetchImpl = async url => {
      fetches += 1
      const body = url.endsWith('/bad.js') ? Buffer.from('console.log("no");\n', 'utf8') : payload
      return {
        ok: true,
        redirected: false,
        url,
        headers: new Headers({ 'content-length': String(body.length) }),
        body: new ReadableStream({
          start(controller) { controller.enqueue(body); controller.close() }
        }),
      }
    }
    const readAsset = createFullPromptTemplateAssetReader({
      directory: pathToFileURL(root + path.sep),
      cacheDir,
      fetchImpl,
      revision: 'deadbeef',
    })
    const first = await readAsset(prefix + 'chunk.js')
    assert.deepEqual(first.body, payload)
    assert.equal(fetches, 1)

    // New reader instance must reuse disk cache without hitting network.
    const secondReader = createFullPromptTemplateAssetReader({
      directory: pathToFileURL(root + path.sep),
      cacheDir,
      fetchImpl: async () => { throw new Error('should not fetch when cached') },
      revision: 'deadbeef',
    })
    const second = await secondReader(prefix + 'chunk.js')
    assert.deepEqual(second.body, payload)

    await assert.rejects(() => readAsset(prefix + 'bad.js'), /下载失败/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
