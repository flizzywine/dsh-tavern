import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createTavernStaticResourceCache, projectCachedResourceBody } from '../tavern-plugin/lib/domain/tavern-static-resource-cache.js'

import { verifyPublicHostname } from '../tavern-plugin/lib/http/public-hostname.js'

function response(body, mediaType, url) {
  const bytes = Buffer.from(body)
  return {
    ok: true,
    status: 200,
    url,
    headers: { get: function (name) { return String(name).toLowerCase() === 'content-type' ? mediaType : (String(name).toLowerCase() === 'content-length' ? String(bytes.length) : null) } },
    arrayBuffer: async function () { return bytes }
  }
}

test('缓存的 ESM、CSS 和 HTML 子资源继续改写到本地缓存入口', function () {
  const moduleBody = projectCachedResourceBody({
    url: 'https://cdn.example.test/pkg/main.js',
    mediaType: 'application/javascript',
    body: Buffer.from('import x from "/dep.js"; import("https://other.example/a.js")')
  }).toString('utf8')
  assert.match(moduleBody, /static-assets\?url=https%3A%2F%2Fcdn\.example\.test%2Fdep\.js/)
  assert.match(moduleBody, /static-assets\?url=https%3A%2F%2Fother\.example%2Fa\.js/)

  const cssBody = projectCachedResourceBody({
    url: 'https://cdn.example.test/css/all.min.css',
    mediaType: 'text/css',
    body: Buffer.from('@import url(theme/base.css); @import "../shared/tokens.css"; @font-face{src:url(../webfonts/icons.woff2)}')
  }).toString('utf8')
  assert.match(cssBody, /static-assets\?url=https%3A%2F%2Fcdn\.example\.test%2Fcss%2Ftheme%2Fbase\.css/)
  assert.match(cssBody, /static-assets\?url=https%3A%2F%2Fcdn\.example\.test%2Fshared%2Ftokens\.css/)
  assert.match(cssBody, /static-assets\?url=https%3A%2F%2Fcdn\.example\.test%2Fwebfonts%2Ficons\.woff2/)

  const htmlBody = projectCachedResourceBody({
    url: 'https://cards.example.test/ui/index.html',
    mediaType: 'text/plain',
    body: Buffer.from('<link href="/ui.css"><img src="https://img.example/cg.png"><a href="https://example.org">原链接</a><iframe src="https://app.example/hud/"></iframe>')
  }).toString('utf8')
  assert.match(htmlBody, /static-assets\?url=https%3A%2F%2Fcards\.example\.test%2Fui\.css/)
  assert.match(htmlBody, /static-assets\?url=https%3A%2F%2Fimg\.example%2Fcg\.png/)
  assert.match(htmlBody, /<a href="https:\/\/example\.org">/)
  assert.match(htmlBody, /<iframe src="https:\/\/app\.example\/hud\/">/)
})

test('static cache rejects private DNS answers and IP literals before fetching, including redirects', async t => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-private-cache-'))
  t.after(() => rm(rootDir, {recursive:true, force:true}))
  const calls = [], resolved = []
  const verifyHostname = url => verifyPublicHostname(url, async hostname => {
    resolved.push(hostname)
    return hostname === 'private.example' ? [{address:'93.184.215.14'}, {address:'192.168.1.2'}] : [{address:'93.184.215.14'}]
  })
  const cache = createTavernStaticResourceCache({rootDir, verifyHostname, fetch: async url => {
    calls.push(url)
    if (url.endsWith('/redirect.js')) return {status:302,headers:{get:()=> 'https://[fd00::52]/module.js'}}
    return response('export const ready=true;', 'application/javascript', url)
  }})
  for (const host of ['127.0.0.1', '192.168.1.2', '10.0.0.1', '172.16.0.1', '169.254.1.1', '0.0.0.0', '[::]', '[::1]', '[::ffff:127.0.0.1]', '[fd00::1]', '[fe80::1]']) {
    await assert.rejects(cache.get('https://' + host + '/module.js'), /private or reserved/)
  }
  assert.deepEqual(calls, [])
  // a name with any public answer is pinned to it (public-hostname.js); IP literals never pass through DNS.
  assert.deepEqual(resolved, [], 'IP literals do not pass through DNS')
  await assert.rejects(cache.get('https://cdn.example/redirect.js'), /private or reserved/)
  assert.deepEqual(calls, ['https://cdn.example/redirect.js'])
  assert.match((await cache.get('https://cdn.example/module.js')).body.toString(), /ready=true/)
})

test('raw.githubusercontent.com 下载失败时改从 jsDelivr 取同一提交的文件，并按原地址缓存', async t => {
  const { githubRawMirrorUrl } = await import('../tavern-plugin/lib/domain/tavern-static-resource-cache.js')
  const raw = 'https://raw.githubusercontent.com/1798547983tt/re0/3a7a36a3e16809e8d53faabb2a453a5d48f30abd/avatars/%E7%88%B1%E8%9C%9C%E8%8E%89%E9%9B%85.png'
  const mirror = 'https://cdn.jsdelivr.net/gh/1798547983tt/re0@3a7a36a3e16809e8d53faabb2a453a5d48f30abd/avatars/%E7%88%B1%E8%9C%9C%E8%8E%89%E9%9B%85.png'
  assert.equal(githubRawMirrorUrl(raw), mirror)
  assert.equal(githubRawMirrorUrl('https://raw.githubusercontent.com/o/r/refs/heads/main/a.png'), '')
  assert.equal(githubRawMirrorUrl('https://cdn.example.test/a.png'), '')

  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-mirror-cache-'))
  t.after(() => rm(rootDir, {recursive:true, force:true}))
  const calls = []
  const cache = createTavernStaticResourceCache({ rootDir, fetch: async url => {
    calls.push(url)
    if (url.startsWith('https://raw.githubusercontent.com/')) throw new TypeError('fetch failed')
    return response('PNG', 'image/png', url)
  } })
  const result = await cache.get(raw)
  assert.equal(result.body.toString(), 'PNG')
  assert.equal(result.mediaType, 'image/png')
  assert.deepEqual(calls, [raw, mirror])
  assert.equal((await cache.get(raw)).cache, 'hit')
  assert.equal(calls.length, 2)
})

test('非 GitHub 地址下载失败时照常报错，不尝试镜像', async t => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-mirror-cache-'))
  t.after(() => rm(rootDir, {recursive:true, force:true}))
  const calls = []
  const cache = createTavernStaticResourceCache({ rootDir, fetch: async url => { calls.push(url); throw new TypeError('fetch failed') } })
  await assert.rejects(cache.get('https://cdn.example.test/a.png'), /fetch failed/)
  assert.deepEqual(calls, ['https://cdn.example.test/a.png'])
})

test('有时效的模块缓存会重新下载可变版本，下载失败时使用上次版本', async t => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-module-cache-'))
  t.after(() => rm(rootDir, { recursive: true, force: true }))
  let source = 'export const version = 1'
  const cache = createTavernStaticResourceCache({ rootDir, fetch: async url => {
    if (!source) throw new TypeError('offline')
    return response(source, 'text/javascript', url)
  } })
  const url = 'https://cdn.example.test/latest/card.js'
  assert.match((await cache.get(url)).body.toString(), /version = 1/)
  source = 'export const version = 2'
  assert.match((await cache.get(url)).body.toString(), /version = 1/)
  assert.match((await cache.get(url, { maxAgeMs: 0 })).body.toString(), /version = 2/)
  source = ''
  assert.match((await cache.get(url, { maxAgeMs: 0 })).body.toString(), /version = 2/)
})
