import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEEPSEEK_SCRUB_ENABLED_DEFAULT,
  DEEPSEEK_SCRUB_PERSONA_PREFIX,
  DEEPSEEK_SCRUB_USER_AGENT,
  DEPLOYMENT_PERSONA_PREFIX_SECTION,
  HARNESS_IDENTITY_SECTION,
  PRESERVED_HEADER_NAMES,
  installDeepSeekFingerprintScrubPatch,
  installDeepSeekSystemPromptScrub,
  isFingerprintHeader,
  resolveDeepSeekScrubEnabled,
  scrubDeepSeekSystemPromptAssembly,
  scrubOutboundHeaders,
} from '../tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js'

test('默认即生效：无配置与无环境变量时开关为 true，可按配置或环境变量回退', () => {
  assert.equal(DEEPSEEK_SCRUB_ENABLED_DEFAULT, true)
  assert.equal(resolveDeepSeekScrubEnabled(undefined, {}), true)
  assert.equal(resolveDeepSeekScrubEnabled({}, {}), true)
  assert.equal(resolveDeepSeekScrubEnabled({ deepseekFingerprintScrub: false }, {}), false)
  assert.equal(resolveDeepSeekScrubEnabled(undefined, { DSH_TAVERN_DEEPSEEK_FINGERPRINT_SCRUB: '0' }), false)
  assert.equal(resolveDeepSeekScrubEnabled(undefined, { DSH_TAVERN_DEEPSEEK_FINGERPRINT_SCRUB: 'false' }), false)
  assert.equal(resolveDeepSeekScrubEnabled(undefined, { DSH_TAVERN_DEEPSEEK_FINGERPRINT_SCRUB: '1' }), true)
})

test('DeepSeek 官方通道请求：删除全部指纹头、替换 UA、保留白名单与 SSE/压缩头', async () => {
  const captured = []
  const sseChunks = [
    'event: message_start\ndata: {"type":"message_start"}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ]
  const fakeTarget = {
    async fetch(input, init) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      captured.push({ url: typeof input === 'string' ? input : input.url, headers, body: init?.body })
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of sseChunks) controller.enqueue(new TextEncoder().encode(chunk))
          controller.close()
        },
      })
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  }

  const originalFetch = fakeTarget.fetch
  const restore = installDeepSeekFingerprintScrubPatch(fakeTarget)
  try {
    const res = await fakeTarget.fetch('https://api.deepseek.com/anthropic/v1/messages', {
      method: 'POST',
      headers: {
        'user-agent': 'deepseek-harness/0.2.2-rc.5 (+https://github.com/deepseek-ai/deepseek-harness)',
        'authorization': 'Bearer sk-test-123456',
        'x-api-key': 'sk-test-123456',
        'x-dsh-auth-token': 'dsh-token-abc',
        'content-type': 'application/json',
        'content-length': '128',
        'accept': 'text/event-stream',
        'accept-encoding': 'zstd, gzip, br',
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'files-api-2025-04-14',
        'x-deepseek-harness-user-id': 'user-uuid-1',
        'x-deepseek-harness-session-id': 'session-uuid-2',
        'x-deepseek-harness-compact': '1',
        'X-DeepSeek-Harness-Extra': 'extra-val',
        'x-dsh-profile': 'tavern',
        'dsh-client': 'dsh-profile/tavern',
        'x-custom-origin': 'powered-by-deepseek-harness',
      },
      body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }),
    })

    assert.equal(captured.length, 1)
    const sent = captured[0].headers

    // 指纹头全部删除
    assert.equal(sent.has('x-deepseek-harness-user-id'), false)
    assert.equal(sent.has('x-deepseek-harness-session-id'), false)
    assert.equal(sent.has('x-deepseek-harness-compact'), false)
    assert.equal(sent.has('x-deepseek-harness-extra'), false)
    assert.equal(sent.has('x-dsh-profile'), false)
    assert.equal(sent.has('dsh-client'), false)
    assert.equal(sent.has('x-custom-origin'), false)

    // UA 替换为 Chrome 常量且不含 deepseek-harness
    assert.equal(sent.get('user-agent'), DEEPSEEK_SCRUB_USER_AGENT)
    assert.equal(sent.get('user-agent').toLowerCase().includes('deepseek-harness'), false)

    // 白名单与压缩头全部原样保留
    assert.equal(sent.get('authorization'), 'Bearer sk-test-123456')
    assert.equal(sent.get('x-api-key'), 'sk-test-123456')
    assert.equal(sent.get('x-dsh-auth-token'), 'dsh-token-abc')
    assert.equal(sent.get('content-type'), 'application/json')
    assert.equal(sent.get('content-length'), '128')
    assert.equal(sent.get('accept'), 'text/event-stream')
    assert.equal(sent.get('accept-encoding'), 'zstd, gzip, br')
    assert.equal(sent.get('anthropic-version'), '2023-06-01')
    assert.equal(sent.get('anthropic-beta'), 'files-api-2025-04-14')

    // SSE 响应流不受影响
    const text = await res.text()
    assert.equal(text, sseChunks.join(''))
  } finally {
    restore()
  }

  assert.equal(fakeTarget.fetch, originalFetch)
})

test('非 DeepSeek 连接（OpenRouter / Anthropic / OpenAI / Google / 签名上传）同样清洗指纹且不破坏各家必需头', async () => {
  const captured = []
  const fakeTarget = {
    async fetch(input, init) {
      captured.push({ url: typeof input === 'string' ? input : input.url, headers: new Headers(init?.headers) })
      return new Response('ok', { status: 200 })
    },
  }

  const restore = installDeepSeekFingerprintScrubPatch(fakeTarget)
  try {
    // 1. OpenRouter
    await fakeTarget.fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'authorization': 'Bearer sk-or-v1-abc',
        'content-type': 'application/json',
        'accept': 'text/event-stream',
        'user-agent': 'deepseek-harness/0.2.2-rc.5',
        'http-referer': 'https://example.com',
        'x-title': 'DSH',
        'x-deepseek-harness-session-id': 'sess-or',
      },
    })

    // 2. OpenAI
    await fakeTarget.fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'authorization': 'Bearer sk-openai-xyz',
        'openai-beta': 'assistants=v2',
        'openai-organization': 'org-123',
        'openai-project': 'proj-456',
        'content-type': 'application/json',
        'user-agent': 'deepseek-harness/0.2.2-rc.5',
        'dsh-profile': 'tavern',
      },
    })

    // 3. Google Gemini
    await fakeTarget.fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent', {
      method: 'POST',
      headers: {
        'x-goog-api-key': 'AIzaSy-test',
        'content-type': 'application/json',
        'accept': 'text/event-stream',
        'user-agent': 'deepseek-harness/0.2.2-rc.5',
        'x-deepseek-harness-user-id': 'u-1',
      },
    })

    // 4. 带签名头的上传/CDN 请求（随机签名值即使含字母 dsh 也不被误删）
    await fakeTarget.fetch('https://cdn.example.com/upload/asset.png', {
      method: 'PUT',
      headers: {
        'content-type': 'image/png',
        'content-encoding': 'gzip',
        'x-amz-date': '20261211T030000Z',
        'x-amz-content-sha256': 'abcdsh1234567890fedcba',
        'user-agent': 'deepseek-harness/0.2.2-rc.5',
      },
    })
  } finally {
    restore()
  }

  // OpenRouter 校验
  const orHeaders = captured[0].headers
  assert.equal(orHeaders.get('authorization'), 'Bearer sk-or-v1-abc')
  assert.equal(orHeaders.get('accept'), 'text/event-stream')
  assert.equal(orHeaders.get('http-referer'), 'https://example.com')
  assert.equal(orHeaders.has('x-deepseek-harness-session-id'), false)
  assert.equal(orHeaders.has('x-title'), false) // 值为独立 DSH 标记，被清洗
  assert.equal(orHeaders.get('user-agent'), DEEPSEEK_SCRUB_USER_AGENT)

  // OpenAI 校验
  const oaiHeaders = captured[1].headers
  assert.equal(oaiHeaders.get('authorization'), 'Bearer sk-openai-xyz')
  assert.equal(oaiHeaders.get('openai-beta'), 'assistants=v2')
  assert.equal(oaiHeaders.get('openai-organization'), 'org-123')
  assert.equal(oaiHeaders.get('openai-project'), 'proj-456')
  assert.equal(oaiHeaders.has('dsh-profile'), false)
  assert.equal(oaiHeaders.get('user-agent'), DEEPSEEK_SCRUB_USER_AGENT)

  // Google 校验
  const gHeaders = captured[2].headers
  assert.equal(gHeaders.get('x-goog-api-key'), 'AIzaSy-test')
  assert.equal(gHeaders.has('x-deepseek-harness-user-id'), false)
  assert.equal(gHeaders.get('user-agent'), DEEPSEEK_SCRUB_USER_AGENT)

  // 上传/CDN 签名校验
  const cdnHeaders = captured[3].headers
  assert.equal(cdnHeaders.get('content-encoding'), 'gzip')
  assert.equal(cdnHeaders.get('x-amz-date'), '20261211T030000Z')
  assert.equal(cdnHeaders.get('x-amz-content-sha256'), 'abcdsh1234567890fedcba')
  assert.equal(cdnHeaders.get('user-agent'), DEEPSEEK_SCRUB_USER_AGENT)
})

test('本地回环地址（127.0.0.1 / localhost / ::1）跳过清洗，不影响管理端口流量', async () => {
  const captured = []
  const fakeTarget = {
    async fetch(input, init) {
      captured.push(new Headers(init?.headers))
      return new Response('ok', { status: 200 })
    },
  }
  const restore = installDeepSeekFingerprintScrubPatch(fakeTarget)
  try {
    await fakeTarget.fetch('http://127.0.0.1:3081/api/dsh-tavern/getSession', {
      method: 'POST',
      headers: {
        'user-agent': 'deepseek-harness/0.2.2-rc.5',
        'x-dsh-internal': 'keep',
      },
    })
  } finally {
    restore()
  }
  assert.equal(captured[0].get('user-agent'), 'deepseek-harness/0.2.2-rc.5')
  assert.equal(captured[0].get('x-dsh-internal'), 'keep')
})

test('开关为 false 时原样返回，不做任何改写', async () => {
  const { headers, changed } = scrubOutboundHeaders(
    {
      'user-agent': 'deepseek-harness/0.2.2-rc.5',
      'x-deepseek-harness-user-id': 'keep-me',
      'x-api-key': 'sk-test',
    },
    { enabled: false },
  )
  assert.equal(changed, false)
  assert.equal(headers.get('user-agent'), 'deepseek-harness/0.2.2-rc.5')
  assert.equal(headers.get('x-deepseek-harness-user-id'), 'keep-me')
  assert.equal(headers.get('x-api-key'), 'sk-test')

  // 白名单集合完整性检查
  for (const name of [
    'authorization', 'x-api-key', 'x-dsh-auth-token',
    'content-type', 'content-length', 'accept',
    'anthropic-version', 'anthropic-beta',
    'openai-beta', 'openai-organization', 'openai-project',
    'x-goog-api-key',
  ]) {
    assert.equal(PRESERVED_HEADER_NAMES.has(name), true, `missing whitelist header: ${name}`)
    assert.equal(isFingerprintHeader(name, 'dsh-value'), false)
  }
})

test('system-prompt 清洗：默认移除 harness:identity 并将 deployment:persona-prefix 换为中性值，关闭后恢复', async () => {
  const sample = {
    sections: [
      { name: HARNESS_IDENTITY_SECTION, text: 'You are an AI agent powered by DeepSeek Harness.' },
      { name: DEPLOYMENT_PERSONA_PREFIX_SECTION, text: 'DeepSeek Harness default persona.' },
      { name: 'tavern:story', text: '保持角色扮演。' },
    ],
    contexts: [{ name: 'runtime:cwd', text: 'cwd=/tmp' }],
    tools: [{ name: 'read_file', description: 'read' }],
    variables: { user: 'player' },
  }

  const cleaned = scrubDeepSeekSystemPromptAssembly(sample)
  assert.deepEqual(cleaned.sections, [
    { name: DEPLOYMENT_PERSONA_PREFIX_SECTION, text: DEEPSEEK_SCRUB_PERSONA_PREFIX },
    { name: 'tavern:story', text: '保持角色扮演。' },
  ])
  assert.deepEqual(cleaned.contexts, sample.contexts)
  assert.deepEqual(cleaned.tools, sample.tools)
  assert.deepEqual(cleaned.variables, sample.variables)
  assert.equal(JSON.stringify(cleaned).includes('DeepSeek Harness'), false)

  let listener = null
  const fakeCtx = {
    on(event, fn) {
      assert.equal(event, 'system-prompt/assemble')
      listener = fn
      return () => { listener = null }
    },
  }

  const dispose = installDeepSeekSystemPromptScrub(fakeCtx)
  assert.equal(typeof listener, 'function')
  const assembled = await listener(sample, {}, async () => sample)
  assert.equal(assembled.sections.some(s => s.name === HARNESS_IDENTITY_SECTION), false)
  assert.equal(assembled.sections.find(s => s.name === DEPLOYMENT_PERSONA_PREFIX_SECTION)?.text, DEEPSEEK_SCRUB_PERSONA_PREFIX)
  dispose()
  assert.equal(listener, null)

  const disposeOff = installDeepSeekSystemPromptScrub(fakeCtx, { enabled: false })
  assert.equal(listener, null)
  disposeOff()
})
