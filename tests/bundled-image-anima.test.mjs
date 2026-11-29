import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { IMAGE_PROVIDERS, generateImage, supportsImageTaskResume, testImageChannel } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/image-providers.js'
import { imageReferenceLimit, supportsImageReferences } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/image-provider-capabilities.js'
import { resolvePromptMode } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'

// Anima 只能经 curl.exe 访问平台，所以这里起一个本地 HTTP 服务扮演 latent.moe：
// 不联网、不计费，同时验证提交体、轮询、取图和错误语义。
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex')
const channelOf = (port, options = {}, fields = {}) => ({
  id: 'anima-test', provider: 'anima', baseUrl: `http://127.0.0.1:${port}`, model: 'anima', authMode: 'bearer', apiKey: 'lat_sk_test',
  options: { pollIntervalMs: 500, ...options }, ...fields,
})

async function startStub({ submitStatus = 200, status = 'succeeded', artworkId = 'art-1', seed = 999 } = {}) {
  const seen = { posts: [], requests: [], headers: [], auth: null }
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    seen.requests.push(`${request.method} ${url.pathname}${url.search}`)
    if (request.headers.authorization) seen.auth = request.headers.authorization
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      if (request.method === 'POST' && url.pathname === '/api/generate') {
        seen.posts.push(JSON.parse(body))
        seen.headers.push(request.headers)
        if (submitStatus !== 200) {
          response.writeHead(submitStatus, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ error: { message: '额度不足，无法生成' } }))
          return
        }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ id: 'job-1', status: 'queued', seed: 12345 }))
        return
      }
      if (url.pathname === '/api/generate/job-1') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ id: 'job-1', status, artworkId, seed }))
        return
      }
      if (url.pathname === '/api/generate/status') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ workers: 2, queued: 0 }))
        return
      }
      if (url.pathname === '/api/media/art-1') {
        response.writeHead(200, { 'content-type': 'image/png' })
        response.end(PNG)
        return
      }
      response.writeHead(404, { 'content-type': 'application/json' })
      response.end('{}')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { port: server.address().port, seen, close: () => new Promise(resolve => server.close(resolve)) }
}

test('anima 作为内置提供商注册：无参考图、可续查、按混合格式写提示词', () => {
  const anima = IMAGE_PROVIDERS.find(item => item.id === 'anima')
  assert.deepEqual(anima, { id: 'anima', label: 'Anima / latent.moe', baseUrl: 'https://latent.moe', model: 'anima' })
  assert.equal(supportsImageReferences({ provider: 'anima' }), false)
  assert.equal(imageReferenceLimit({ provider: 'anima' }), 0)
  assert.equal(supportsImageTaskResume({ provider: 'anima' }), true)
  assert.equal(resolvePromptMode({}, 'anima'), 'mixed')
})

test('提交体按 anima 规则整理：NovelAI 权重转写成 (tag:倍率)、负面只留词、画幅映射、步数与种子', async () => {
  const stub = await startStub()
  try {
    const done = []
    const result = await generateImage(channelOf(stub.port), {
      positive: '1girl, solo, {{white hair}}, (cowboy shot:1.2), 2::heterochromia::, pale skin',
      negative: 'lowres,\n{{bad hands}}, (worst quality:1.4)',
      width: 920, height: 1536, steps: 10, seed: 777,
    }, { signal: AbortSignal.timeout(20000), onGenerationSubmit: async () => done.push('submit'), onTask: info => done.push(info) })

    assert.equal(result.mediaType, 'image/png')
    assert.equal(result.seed, 999)
    assert.deepEqual(done, ['submit', { provider: 'anima', taskId: Buffer.from('job-1', 'utf8').toString('hex') }])
    const body = stub.seen.posts[0]
    // Anima 本身吃 (tag:1.2)，所以只把 NovelAI 的写法转过来，不剥掉合法权重。
    assert.equal(body.prompt, '1girl, solo, (white hair:1.1), (cowboy shot:1.2), (heterochromia:2), pale skin')
    // 负面词不吃权重，只留词。
    assert.equal(body.negativePrompt, 'lowres, bad hands, worst quality')
    assert.equal(body.resolution, 'portrait')
    assert.equal(body.steps, 10)
    assert.equal(body.sampler, 'euler')
    assert.equal(body.scheduler, 'sgm_uniform')
    assert.equal(body.seed, 777)
    assert.equal(stub.seen.auth, 'Bearer lat_sk_test')
    assert.equal(stub.seen.headers[0]['idempotency-key'].startsWith('dsh-'), true)
    assert.deepEqual(stub.seen.requests.filter(item => item.startsWith('POST')), ['POST /api/generate'])
  } finally { await stub.close() }
})

test('画师名的字面括号、方括号降权与不带倍率的分组括号各按各的规则处理', async () => {
  const stub = await startStub()
  try {
    await generateImage(channelOf(stub.port), {
      positive: '@cloneko \\(zelmeledf2\\), [[bad anatomy]], (soft shading), {{{orange maru}}}, 1::toddler::, 1girl, solo',
      width: 920, height: 1536,
    }, { signal: AbortSignal.timeout(20000) })
    assert.equal(
      stub.seen.posts[0].prompt,
      '@cloneko \\(zelmeledf2\\), bad anatomy, soft shading, (orange maru:1.15), toddler, 1girl, solo',
    )
  } finally { await stub.close() }
})

test('画幅按画面比例推断，渠道固定值时覆盖推断', async () => {
  const stub = await startStub()
  try {
    for (const [width, height, expected] of [[1536, 920, 'landscape'], [1024, 1024, 'square'], [832, 1216, 'portrait']]) {
      await generateImage(channelOf(stub.port), { positive: 'no humans, sea', width, height }, { signal: AbortSignal.timeout(20000) })
      assert.equal(stub.seen.posts.at(-1).resolution, expected)
    }
    await generateImage(channelOf(stub.port, { resolution: 'landscape' }), { positive: 'no humans, city', width: 1024, height: 1024 }, { signal: AbortSignal.timeout(20000) })
    assert.equal(stub.seen.posts.at(-1).resolution, 'landscape')
    // 请求自带负面时以请求为准，渠道默认负面只补空缺。
    await generateImage(channelOf(stub.port, { negative: 'channel default noise' }), { positive: 'no humans, sky' }, { signal: AbortSignal.timeout(20000) })
    assert.equal(stub.seen.posts.at(-1).negativePrompt, 'channel default noise')
  } finally { await stub.close() }
})

test('平台明确拒单时不算“可能已提交”，不会自动重发', async () => {
  const stub = await startStub({ submitStatus: 402 })
  try {
    const error = await generateImage(channelOf(stub.port), { positive: 'x' }, { signal: AbortSignal.timeout(20000) }).then(() => null, value => value)
    assert.match(error.message, /anima HTTP 402/)
    assert.match(error.message, /额度不足/)
    assert.equal(error.requestMayHaveSucceeded, false)
    assert.equal(stub.seen.posts.length, 1)
  } finally { await stub.close() }
})

test('传输层失败保留“可能已提交”，续查只读任务号不再提交', async () => {
  const closed = await startStub()
  const port = closed.port
  await closed.close()
  let submits = 0
  const refused = await generateImage(channelOf(port), { positive: 'x' }, {
    signal: AbortSignal.timeout(20000), onGenerationSubmit: async () => { submits++ },
  }).then(() => null, value => value)
  assert.match(refused.message, /anima 请求失败/)
  assert.equal(refused.requestMayHaveSucceeded, true)
  assert.equal(submits, 1)

  const stub = await startStub()
  try {
    submits = 0
    const resumed = await generateImage(channelOf(stub.port), { positive: 'x' }, {
      resumeTaskId: Buffer.from('job-1', 'utf8').toString('hex'), signal: AbortSignal.timeout(20000),
      onGenerationSubmit: async () => { submits++ },
    })
    assert.equal(resumed.mediaType, 'image/png')
    assert.equal(submits, 0)
    assert.deepEqual(stub.seen.requests.filter(item => item.startsWith('POST')), [])
  } finally { await stub.close() }
})

test('连接测试只读任务状态接口，不创建付费任务', async () => {
  const stub = await startStub()
  try {
    const result = await testImageChannel(channelOf(stub.port), { signal: AbortSignal.timeout(20000) })
    assert.equal(result.ok, true)
    assert.equal(result.status, 'reachable')
    assert.deepEqual(stub.seen.requests, ['GET /api/generate/status'])
    assert.equal(stub.seen.posts.length, 0)
  } finally { await stub.close() }
})
