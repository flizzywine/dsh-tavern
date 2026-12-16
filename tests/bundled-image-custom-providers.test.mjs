import test from 'node:test'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { generateImage, supportsImageTaskResume, testImageChannel } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/image-providers.js'
import { imageReferenceLimit } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/image-provider-capabilities.js'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex')
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const output = () => json({ data: [{ b64_json: PNG.toString('base64') }] })
const ref = (data = PNG) => ({ data, mediaType: 'image/png' })
const custom = (apiProtocol = 'openai', options = {}) => ({
  id: 'custom-test', provider: 'custom', name: 'My relay', baseUrl: 'https://relay.example.test/api/v1',
  model: 'user-model', apiKey: 'user-secret-key', options: { apiProtocol, ...options },
})

test('智谱 GLM-Image sends its documented still-image request and rejects references before submission', async () => {
  const channel = { provider: 'zhipu', apiKey: 'zhipu-secret' }
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push([url, init.method])
    assert.equal(init.headers.authorization, 'Bearer zhipu-secret')
    if (init.method === 'GET') return json({ data: [{ id: 'glm-image' }] })
    assert.deepEqual(JSON.parse(init.body), { model: 'glm-image', prompt: '雨夜站台', size: '1056x1568', quality: 'hd' })
    return output()
  }
  assert.deepEqual((await generateImage(channel, { positive: '雨夜站台', width: 1024, height: 1536 }, { fetchImpl })).bytes, PNG)
  assert.deepEqual((await testImageChannel(channel, { fetchImpl })).models, ['glm-image'])
  assert.equal(imageReferenceLimit(channel), 0)
  await assert.rejects(generateImage(channel, { references: [ref()] }, { fetchImpl }), error => error.submissionNotStarted && /不支持参考图/.test(error.message))
  assert.deepEqual(calls, [
    ['https://open.bigmodel.cn/api/paas/v4/images/generations', 'POST'],
    ['https://open.bigmodel.cn/api/paas/v4/models', 'GET'],
  ])
})

test('Gemini Interactions sends named image parts, using a single authenticated request', async () => {
  const channel = { provider: 'gemini', apiKey: 'gemini-secret', options: { googleApiMode: 'interactions', imageSize: '2K' } }
  const request = { positive: '把第二张图的配色应用到第一张', references: [ref(), ref()], width: 1024, height: 1536 }
  let requests = 0
  const image = { type: 'image', mime_type: 'image/png', data: PNG.toString('base64') }
  const fetchImpl = async (url, init) => {
    requests++
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions')
    assert.equal(init.headers['x-goog-api-key'], channel.apiKey)
    const { model, input, response_format: responseFormat } = JSON.parse(init.body)
    assert.equal(model, 'gemini-nano-banana-3')
    assert.deepEqual(input, [
      { type: 'text', text: '图 1 (Image 1):' }, image,
      { type: 'text', text: '图 2 (Image 2):' }, image,
      { type: 'text', text: request.positive },
    ])
    assert.deepEqual(responseFormat, { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '2:3', image_size: '2K' })
    return json({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'done' }, image] }] })
  }
  assert.deepEqual((await generateImage(channel, request, { fetchImpl })).bytes, PNG)
  assert.equal(requests, 1)
})

test('SiliconFlow chooses the configured editing model and preserves reference order', async () => {
  const channel = { ...custom('openai', { editModel: 'Qwen/Qwen-Image-Edit-2509' }),
    baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen-Image' }
  const encoded = 'data:image/png;base64,' + PNG.toString('base64')
  const fetchImpl = async (url, init) => {
    if (url === 'https://cdn.example.test/edited.png') return new Response(PNG, { headers: { 'content-type': 'image/png' } })
    assert.equal(url, channel.baseUrl + '/images/generations')
    assert.deepEqual(JSON.parse(init.body), {
      model: channel.options.editModel, prompt: '调整颜色', image: encoded, image2: encoded, image3: encoded,
    })
    return json({ images: [{ url: 'https://cdn.example.test/edited.png' }] })
  }
  assert.equal(imageReferenceLimit(channel), 3)
  assert.deepEqual((await generateImage(channel, { positive: '调整颜色', references: [ref(), ref(), ref()] }, { fetchImpl })).bytes, PNG)
  await assert.rejects(generateImage(channel, { references: [ref(), ref(), ref(), ref()] }, {
    fetchImpl: () => { assert.fail('should reject before submitting') },
  }), /最多支持 3 张参考图/)
  assert.equal(imageReferenceLimit({ ...channel, options: {} }), 0)
  await generateImage(channel, { positive: '夜色', width: 1536, height: 1024 }, { fetchImpl: async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body), { model: channel.model, prompt: '夜色', image_size: '1584x1056' })
    return output()
  } })
})

test('OpenAI relays can use JSON images or base64 reference_images with an independent edit model', async () => {
  for (const editFormat of ['jsonImageUrlArray', 'formReferenceImages']) {
    const channel = custom('openai', { editFormat, editModel: 'image-edit' })
    await generateImage(channel, { positive: '换色', references: [ref()] }, { fetchImpl: async (url, init) => {
      assert.equal(url, channel.baseUrl + '/images/edits')
      if (editFormat === 'jsonImageUrlArray') {
        assert.deepEqual(JSON.parse(init.body), { model: 'image-edit', prompt: '换色', n: 1, size: 'auto',
          images: [{ image_url: 'data:image/png;base64,' + PNG.toString('base64') }], response_format: 'url' })
      } else {
        assert.equal(init.body.get('model'), 'image-edit')
        assert.equal(init.body.get('response_format'), 'b64_json')
        assert.deepEqual(JSON.parse(init.body.get('reference_images')), [PNG.toString('base64')])
      }
      return output()
    } })
  }
})

test('ModelScope submits exactly once and can resume the same provider task without the input images', async () => {
  const channel = { ...custom('openai', { pollIntervalMs: 1 }), baseUrl: 'https://api-inference.modelscope.cn/v1' }
  const taskUrl = channel.baseUrl + '/tasks/task-1'
  const outputUrl = 'https://assets.example.test/task-1.png'
  const events = []
  const fetchImpl = async (url, init) => {
    events.push([init.method, url])
    if (url === outputUrl) return new Response(PNG, { headers: { 'content-type': 'image/png' } })
    if (init.method === 'POST') {
      assert.equal(init.headers['X-ModelScope-Async-Mode'], 'true')
      assert.deepEqual(JSON.parse(init.body), { model: channel.model, prompt: '换色',
        image_url: ['data:image/png;base64,' + PNG.toString('base64')] })
      return json({ task_id: 'task-1' })
    }
    assert.equal(init.headers['X-ModelScope-Task-Type'], 'image_generation')
    return json({ task_status: 'SUCCEED', output_images: [outputUrl] })
  }
  assert.equal(supportsImageTaskResume(channel), true)
  const first = await generateImage(channel, { positive: '换色', references: [ref()] }, {
    fetchImpl, onTask(info) { events.push(['persist', info]) },
  })
  assert.deepEqual(first.bytes, PNG)
  assert.deepEqual(events.splice(0), [
    ['POST', channel.baseUrl + '/images/generations'], ['persist', { provider: 'openai', taskId: 'task-1' }],
    ['GET', taskUrl], ['GET', outputUrl],
  ])
  const recovered = await generateImage(channel, {}, { fetchImpl, resumeTaskId: 'task-1' })
  assert.deepEqual(recovered.bytes, PNG)
  assert.deepEqual(events, [['GET', taskUrl], ['GET', outputUrl]])
})

test('custom Gemini inlineData, Gemini Chat image parts, Seedream and Grok use documented input shapes', async t => {
  await t.test('Gemini', async () => {
    await generateImage(custom('gemini'), { positive: 'edit this', width: 1024, height: 1024, references: [ref()] }, { fetchImpl: async (url, init) => {
      assert.equal(url, 'https://relay.example.test/api/v1/models/user-model:generateContent')
      assert.equal(init.headers['x-goog-api-key'], 'user-secret-key')
      assert.equal(init.headers.authorization, undefined)
      const body = JSON.parse(init.body)
      assert.deepEqual(body.contents[0].parts[0], { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } })
      assert.equal(body.contents[0].parts.at(-1).text, 'edit this')
      assert.deepEqual(body.generationConfig, { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '1:1', imageSize: '1K' } })
      return json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] })
    } })
  })
  await t.test('Gemini Chat', async () => {
    await generateImage(custom('gemini-chat'), { positive: 'edit this', references: [ref()] }, { fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      assert.deepEqual(body.messages[0].content[0], { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } })
      assert.deepEqual(body.messages[0].content[1], { type: 'text', text: 'edit this' })
      return json({ choices: [{ message: { content: `data:image/png;base64,${PNG.toString('base64')}` } }] })
    } })
  })
  await t.test('Seedream', async () => {
    await generateImage(custom('seedream', { quality: 'max', moderation: 'low' }), { positive: 'edit this', quality: 'xhigh', references: [ref()] }, { fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      assert.deepEqual(body.image, [`data:image/png;base64,${PNG.toString('base64')}`])
      assert.equal(Object.hasOwn(body, 'quality'), false)
      assert.equal(Object.hasOwn(body, 'moderation'), false)
      return output()
    } })
  })
  await t.test('Grok', async () => {
    await generateImage(custom('grok'), { positive: 'edit this', references: [ref()] }, { fetchImpl: async (url, init) => {
      assert.equal(url, 'https://relay.example.test/api/v1/images/edits')
      assert.deepEqual(JSON.parse(init.body).image, { url: `data:image/png;base64,${PNG.toString('base64')}`, type: 'image_url' })
      return output()
    } })
    let submitted = false
    await assert.rejects(generateImage(custom('grok'), { references: [ref(), ref()] }, { fetchImpl: () => { submitted = true } }), /一次只接受 1 张/)
    assert.equal(submitted, false)
  })
})

test('custom SD WebUI and Qwen carry the exact reference bytes; Qwen rejects legacy async edits', async t => {
  await t.test('SD WebUI', async () => {
    await generateImage(custom('sdwebui'), { positive: 'edit this', references: [ref()] }, { fetchImpl: async (url, init) => {
      assert.equal(url, 'https://relay.example.test/api/v1/sdapi/v1/img2img')
      const body = JSON.parse(init.body)
      assert.deepEqual(body.init_images, [PNG.toString('base64')])
      return json({ images: [PNG.toString('base64')] })
    } })
    let submitted = false
    await assert.rejects(generateImage(custom('sdwebui'), { references: [ref(), ref()] }, { fetchImpl: () => { submitted = true } }), /一次只支持 1 张参考图/)
    assert.equal(submitted, false, 'multiple references are rejected before the img2img POST')
  })
  await t.test('Qwen', async () => {
    await generateImage(custom('qwen'), { positive: 'edit this', references: [ref()] }, { fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      assert.deepEqual(body.input.messages[0].content[0], { image: `data:image/png;base64,${PNG.toString('base64')}` })
      assert.deepEqual(body.input.messages[0].content[1], { text: 'edit this' })
      return json({ output: { choices: [{ message: { content: [{ image: `data:image/png;base64,${PNG.toString('base64')}` }] } }] } })
    } })
    let calls = 0
    await assert.rejects(generateImage(custom('qwen', { apiMode: 'async' }), { references: [ref()] }, { fetchImpl: () => { calls++ } }), /不支持参考图/)
    assert.equal(calls, 0)
  })
})

test('Qwen, Grok and Seedream image-edit rejections remain platform errors with no text-only fallback', async t => {
  for (const protocol of ['qwen', 'grok', 'seedream']) await t.test(protocol, async () => {
    const calls = []
    await assert.rejects(generateImage(custom(protocol), { positive: 'edit', references: [ref()] }, { fetchImpl: async (url, init) => {
      calls.push([url, init.method])
      return json({ message: `${protocol} model does not accept image input` }, 400)
    } }), new RegExp(`${protocol} model does not accept image input`))
    assert.equal(calls.length, 1, 'a rejected edit is never retried as text-to-image')
    assert.equal(calls[0][1], 'POST')
  })
})

test('unsupported NovelAI references fail before HTTP; custom text generation remains compatible', async t => {
  await t.test('explicit unsupported error', async () => {
    let calls = 0
    await assert.rejects(generateImage(custom('novelai'), { positive: 'portrait', references: [ref()] }, { fetchImpl: () => { calls++ } }), /不支持参考图/)
    assert.equal(calls, 0)
  })
  await t.test('OpenAI text-only generation', async () => {
    let calls = 0
    await generateImage(custom('openai'), { positive: 'lake' }, { fetchImpl: async (url, init) => {
      calls++
      assert.equal(url, 'https://relay.example.test/api/v1/images/generations')
      assert.deepEqual(JSON.parse(init.body).prompt, 'lake')
      assert.equal(init.headers.authorization, 'Bearer user-secret-key')
      return output()
    } })
    assert.equal(calls, 1)
  })
})

test('OpenAI Images sends the same quality and moderation in JSON generation and multipart edits', async t => {
  const named = { ...custom(), provider: 'openai', model: 'gpt-image-2.5-flare' }
  const cases = [
    ['unset', named, {}, {}],
    ['legacy empty', { ...named, options: { quality: '', moderation: '' } }, {}, {}],
    ...['auto', 'low', 'medium', 'high', 'xhigh', 'max'].map((quality, index) => {
      const moderation = index % 2 ? 'low' : 'auto'
      const options = { quality, moderation }
      return [quality, custom('openai', options), {}, options]
    }),
    ['caller quality on a channel that sends none', named, { quality: 'high' }, {}],
    ['caller quality on a server-default channel', { ...named, options: { quality: '' } }, { quality: 'high' }, {}],
    ['caller quality on a channel that sends one', { ...named, options: { quality: 'auto' } }, { quality: 'high' }, { quality: 'high' }],
    ['request override', custom('openai', { quality: 'medium' }), { quality: 'max' }, { quality: 'max' }],
    ['request override xhigh', { ...named, options: { quality: 'medium' } }, { quality: 'xhigh' }, { quality: 'xhigh' }],
    ['invalid override', custom('openai', { quality: 'auto', moderation: 'invalid' }), { quality: 'invalid' }, { quality: 'auto' }],
    ['invalid channel options', custom('openai', { quality: 'invalid', moderation: 'invalid' }), {}, {}],
  ]
  for (const [name, channel, override, expected] of cases) await t.test(name, async () => {
    for (const editing of [false, true]) {
      const references = editing ? [ref()] : []
      let calls = 0
      await generateImage(channel, { positive: 'A lake at sunrise', references, ...override }, { fetchImpl: async (url, init) => {
        calls++
        assert.ok(url.endsWith(editing ? '/images/edits' : '/images/generations'))
        assert.equal(init.body instanceof FormData, editing)
        const payload = editing ? Object.fromEntries(init.body) : JSON.parse(init.body)
        assert.equal(payload.model, channel.model)
        assert.equal(payload.quality, expected.quality)
        assert.equal(payload.moderation, expected.moderation)
        if (editing) assert.deepEqual(Buffer.from(await payload['image[]'].arrayBuffer()), PNG)
        return output()
      } })
      assert.equal(calls, 1)
    }
  })
})

test('custom provider errors redact entered keys and endpoint URLs', async () => {
  await assert.rejects(generateImage(custom(), { positive: 'lake' }, { fetchImpl: async () => json({ message: 'user-secret-key https://relay.example.test/private/path' }, 401) }), error => {
    assert.doesNotMatch(error.message, /user-secret-key|relay\.example\.test|private\/path/)
    assert.match(error.message, /redacted/)
    return true
  })
})

test('Gemini image discovery follows pages, keeps generation models and strips resource prefixes', async () => {
  const row = (name, method = 'generateContent') => ({ name: 'models/' + name, supportedGenerationMethods: [method] })
  const channel = { provider: 'gemini', apiKey: 'test', baseUrl: 'https://example.org/api/v1beta' }
  const urls = []
  const result = await testImageChannel(channel, { fetchImpl: async (url, init) => {
    urls.push(url)
    assert.equal(init.headers['x-goog-api-key'], 'test')
    return json(url.includes('?') ? { models: [row('gemini-nano-banana-3'), row('gemini-5-image'), row('gemini-3.1-flash-image')] }
      : { models: [row('gemini-3.1-flash-image'), row('gemini-4'), row('lyria-4'), row('other-image', 'predict')], nextPageToken: 'a+b' })
  } })
  assert.deepEqual(urls, ['https://example.org/api/v1beta/models', 'https://example.org/api/v1beta/models?pageToken=a%2Bb'])
  assert.deepEqual(result.models, ['gemini-3.1-flash-image', 'gemini-nano-banana-3', 'gemini-5-image'])
  const loop = await testImageChannel(channel, { fetchImpl: async () => json({ models: [], nextPageToken: 'loop' }) })
  assert.equal(loop.ok, false)
  assert.match(loop.message, /分页/)
})

test('聊天中转明确要求图片接口时只切换一次，按渠道模型记住成功的协议', async t => {
  const calls = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    calls.push([req.url, Buffer.concat(chunks).toString()])
    if (req.url === '/v1/chat/completions') {
      res.writeHead(400)
      res.end(JSON.stringify({ error: { message: '模型 agnes-image-2.5-flash 是 image 模型，请使用 /v1/images/generations' } }))
    } else res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const channel = { ...custom('gemini-chat'), baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'agnes-image-2.5-flash' }
  await generateImage(channel, { positive: 'lake' })
  await generateImage(structuredClone(channel), { positive: 'lake', references: [ref()] })
  assert.deepEqual(calls.map(([path]) => path), ['/v1/chat/completions', '/v1/images/generations', '/v1/images/edits'])
  assert.equal(JSON.parse(calls[0][1]).messages[0].role, 'user')
  assert.equal(JSON.parse(calls[1][1]).model, channel.model)
  assert.match(calls[2][1], /filename=/)
})

test('不猜测接口、不丢参考图；保留接口路径但隐藏签名、私有路径和地址', async () => {
  for (const [status, message, expected] of [
    [400, '请使用 /v1/images/generations', /OpenAI 图片 API.*\/v1\/images\/generations/],
    [400, 'do not use /images/edits', /\/images\/edits/],
    [500, '请使用 /images/edits', /\/images\/edits/],
    [400, 'https://private.test/tenant/v1/images/edits?token=secret "/home/private user/photo.png"', /\/v1\/images\/edits/],
  ]) {
    let count = 0
    await assert.rejects(generateImage(custom('gemini-chat'), { references: [ref()] }, { fetchImpl: async () => {
      count++
      return json({ message }, status)
    } }), error => {
      assert.match(error.message, expected)
      assert.doesNotMatch(error.message, /tenant|secret|private|photo/)
      return true
    })
    assert.equal(count, 1)
  }
})

test('改用图片编辑后断线不再重发，标记可能已接单', async () => {
  const paths = []
  await assert.rejects(generateImage(custom('gemini-chat'), { references: [ref()] }, { fetchImpl: async url => {
    paths.push(new URL(url).pathname)
    if (paths.length === 1) return json({ message: 'Please use /v1/images/edits' }, 400)
    throw new Error('connection lost')
  } }), error => error.requestMayHaveSucceeded)
  assert.deepEqual(paths, ['/api/v1/chat/completions', '/api/v1/images/edits'])
})
