import assert from 'node:assert/strict'
import test from 'node:test'

import { createTavernRemoteAssetPinStore } from '../tavern-plugin/lib/domain/tavern-remote-assets.js'

const COMMIT = '0123456789abcdef0123456789abcdef01234567'

function textResponse(content = 'globalThis.entryLoaded = true', mediaType = 'text/javascript') {
  return { ok: true, headers: { get: function () { return mediaType } }, text: async function () { return content } }
}

test('missing Git tag still renders a homepage from a durable content snapshot', async () => {
  const { projectReplyHistory } = await import('../tavern-plugin/lib/domain/reply-presentation.js')
  let saved
  const url = 'https://testingcf.jsdelivr.net/gh/example/home@1.9.16/dist/home/index.html'
  const regex = { name: '首页', enabled: true, findRegex: '【首页】', placement: [2], markdownOnly: true,
    replaceString: "```\n<body><script>$('body').load('" + url + "')</script></body>\n```" }
  const store = createTavernRemoteAssetPinStore({
    readJson: async () => saved,
    updateJson: async (_path, update) => { saved = update(saved) },
    fetch: async requested => String(requested).startsWith('https://api.github.com/')
      ? {ok:false,status:422} : textResponse('<h1>Homepage</h1>', 'text/html'),
    resolveGitRef: async () => { throw Error('tag missing') }
  })
  const pinned = await store.pinExtensions({regexScripts:[regex]})
  assert.equal(pinned.regexScripts[0].enabled, true)
  assert.equal(pinned.diagnostics.length, 0)
  assert.match(pinned.regexScripts[0].replaceString, /\/api\/dsh-tavern\/remote-assets\/[a-f0-9]{64}\/index.html/)
  const result = projectReplyHistory([{role:'assistant',text:'【首页】',sourceText:'【首页】',turn:1}],
    {regexScripts:pinned.regexScripts,placement:2,isMarkdown:true,depth:0})
  assert.equal(result.projections[0].parts[0].kind, 'html')
  const offline = createTavernRemoteAssetPinStore({readJson:async()=>saved,fetch:async()=>{throw Error('must use saved bytes')},resolveGitRef:async()=>{throw Error('must not resolve again')}})
  assert.deepEqual(await offline.pinExtensions({regexScripts:[regex]}), pinned)
  assert.equal((await offline.readCached(Object.values(saved.assets)[0].hash)).content, '<h1>Homepage</h1>')
})

test('禁用资源不请求；并发准备共享请求且网络并发不超过三', async () => {
  let active = 0, maximum = 0, calls = 0
  const store = createTavernRemoteAssetPinStore({ fetch: async () => {
    calls++; active++; maximum = Math.max(maximum, active)
    await new Promise(resolve => setTimeout(resolve, 10)); active--
    return { ok: true, json: async () => ({ sha: 'a'.repeat(40) }), text: async () => 'export const ready=true' }
  } })
  const helperScripts = Array.from({ length: 6 }, (_, i) => ({ name: String(i), enabled: true, content: `import 'https://cdn.jsdelivr.net/gh/example/repo@main/${i}.js'` }))
  await store.pinExtensions({ helperScripts: helperScripts.map(s => ({ ...s, enabled: false })) })
  assert.equal(calls, 0)
  const [one, two] = await Promise.all([store.pinExtensions({ helperScripts }), store.pinExtensions({ helperScripts })])
  assert.deepEqual(one, two)
  assert.equal(calls, 7)
  assert.equal(maximum, 3)
  const warm = await store.pinExtensions({ helperScripts })
  assert.deepEqual(warm, one)
  assert.equal(calls, 7)
})

test('脚本的固定备用入口允许缓存 16 MiB，超过上限仍报告错误', async () => {
  const base = 'https://testingcf.jsdelivr.net/gh/example/phone'
  const manifest = base + '@main/manifest.json'
  const fallback = base + '@' + COMMIT + '/runtime.js'
  const content = ' '.repeat(16 * 1024 * 1024)
  const helperScripts = [{
    name: '小手机', enabled: true,
    content: `await fetch('${manifest}').catch(() => import('${fallback}'))`
  }]
  const pin = extra => createTavernRemoteAssetPinStore({
    fetch: async url => {
      if (url.startsWith('https://api.github.com/')) return { ok: true, json: async () => ({ sha: COMMIT }) }
      if (url === fallback) return textResponse(content + extra)
      assert.equal(url, base + '@' + COMMIT + '/manifest.json')
      return textResponse('{}', 'application/json')
    }
  }).pinExtensions({ helperScripts })

  const atLimit = await pin('')
  assert.deepEqual(atLimit.diagnostics, [])
  assert.equal(atLimit.helperScripts[0].enabled, true)
  assert.match(atLimit.helperScripts[0].content, /import\('\/api\/dsh-tavern\/remote-assets\/[a-f0-9]{64}\/runtime\.js\?host=3'\)/)

  const overLimit = await pin(' ')
  assert.equal(overLimit.helperScripts[0].enabled, false)
  assert.deepEqual(overLimit.diagnostics.map(({ url, message }) => [url, message]), [
    [fallback, '固定入口内容超过 16 MiB 上限']
  ])
})

test('外部 blob 存储自动迁移旧内联资产，索引不再常驻资产正文', async () => {
  const url = 'https://testingcf.jsdelivr.net/gh/example/legacy@1.0.0/bundle.js'
  const body = 'console.log("big-asset");'.repeat(1000)
  const { createHash } = await import('node:crypto')
  const hash = createHash('sha256').update(body, 'utf8').digest('hex')
  let saved = {
    version: 2,
    pins: {},
    assets: {
      [url]: { hash, path: '/bundle.js', mediaType: 'text/javascript', content: body, cachedAt: 123 }
    }
  }
  const blobs = new Map()
  const store = createTavernRemoteAssetPinStore({
    readJson: async () => structuredClone(saved),
    updateJson: async (_path, update) => { saved = update(structuredClone(saved)) },
    readBlob: async key => blobs.get(key) ?? null,
    writeBlob: async (key, bytes) => { blobs.set(key, Buffer.from(bytes)) },
    fetch: async () => { throw new Error('must not fetch migrated asset') }
  })
  const pinned = await store.pinText(`import '${url}'`)
  assert.equal(pinned.diagnostics.length, 0)
  assert.match(pinned.text, new RegExp(`/api/dsh-tavern/remote-assets/${hash}/bundle\\.js`))
  // Legacy JSON entry must be compacted without inline content.
  assert.equal(saved.assets[url].blob, true)
  assert.equal(saved.assets[url].content, undefined)
  assert.equal(saved.assets[url].size, Buffer.byteLength(body, 'utf8'))
  assert.equal(blobs.get(hash).toString('utf8'), body)
  // Second store loading compacted metadata reads content from blob store on demand.
  const cold = createTavernRemoteAssetPinStore({
    readJson: async () => structuredClone(saved),
    updateJson: async (_path, update) => { saved = update(structuredClone(saved)) },
    readBlob: async key => blobs.get(key) ?? null,
    writeBlob: async (key, bytes) => { blobs.set(key, Buffer.from(bytes)) },
    fetch: async () => { throw new Error('must not fetch') }
  })
  const loaded = await cold.readCached(hash)
  assert.equal(loaded.content, body)
  assert.equal(loaded.mediaType, 'text/javascript')
})
