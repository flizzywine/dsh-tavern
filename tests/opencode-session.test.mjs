import assert from 'node:assert/strict'
import test from 'node:test'
import {
  OPENCODE_SESSION_HEADER,
  injectOpencodeSessionHeader,
  isOpencodeEndpoint,
} from '../tavern-plugin/lib/domain/opencode-session.js'
import {
  DEEPSEEK_SCRUB_USER_AGENT,
  scrubOutboundRequestInit,
} from '../tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js'
import { createProxyCompletionsHandler } from '../tavern-plugin/lib/st-compat/proxy-completions-handler.js'

test('opencode 主机判定只认 opencode.ai 及其子域', () => {
  for (const url of [
    'https://opencode.ai/zen/go/v1',
    'https://api.opencode.ai/v1',
    'https://OPENCODE.AI/zen/go/v1',
    'https://opencode.ai./v1',
    'https://opencode.ai:8443/v1',
  ]) {
    assert.equal(isOpencodeEndpoint(url), true, url)
  }
  for (const url of [
    'https://evilopencode.ai/v1',
    'https://opencode.ai.evil.com/v1',
    'https://not-opencode.ai/v1',
    'https://opencode.ai@evil.com/v1',
    'https://evil.com/opencode.ai/v1',
    'http://opencode.ai/zen/go/v1',
    'http://127.0.0.1:11434/v1',
    '',
    null,
    undefined,
    'not a url',
  ]) {
    assert.equal(isOpencodeEndpoint(url), false, String(url))
  }
})

test('会话头注入：Headers 与普通对象都支持，已有值优先，空会话号与非法值不补', () => {
  const headers = new Headers()
  assert.equal(injectOpencodeSessionHeader(headers, 'https://opencode.ai/zen/go/v1', 'session-abc'), true)
  assert.equal(headers.get(OPENCODE_SESSION_HEADER), 'session-abc')
  assert.equal(injectOpencodeSessionHeader(headers, 'https://opencode.ai/zen/go/v1', 'session-other'), false)
  assert.equal(headers.get(OPENCODE_SESSION_HEADER), 'session-abc')

  const record = { 'Content-Type': 'application/json' }
  assert.equal(injectOpencodeSessionHeader(record, 'https://opencode.ai/zen/go/v1', 'background-xyz'), true)
  assert.equal(record['x-opencode-session'], 'background-xyz')
  assert.equal(injectOpencodeSessionHeader(record, 'https://opencode.ai/zen/go/v1', 'session-other'), false)
  assert.equal(record['x-opencode-session'], 'background-xyz')

  const existing = { 'X-OpenCode-Session': 'manual' }
  assert.equal(injectOpencodeSessionHeader(existing, 'https://api.opencode.ai/v1', 'session-abc'), false)
  assert.equal(existing['X-OpenCode-Session'], 'manual')
  assert.equal(existing['x-opencode-session'], undefined)

  const other = {}
  assert.equal(injectOpencodeSessionHeader(other, 'https://example.com/v1', 'session-abc'), false)
  assert.deepEqual(other, {})
  assert.equal(injectOpencodeSessionHeader({}, 'https://opencode.ai/v1', ''), false)
  assert.equal(injectOpencodeSessionHeader({}, 'https://opencode.ai/v1', '  '), false)
  assert.equal(injectOpencodeSessionHeader({}, 'https://opencode.ai/v1', 'session\r\nx: y'), false)
  assert.equal(injectOpencodeSessionHeader({}, 'https://opencode.ai/v1', 'session\u0001'), false)
  assert.equal(injectOpencodeSessionHeader({}, 'https://opencode.ai/v1', '会话'), false)
})

test('出站指纹清洗保留会话头，UA 仍替换为固定 Chrome UA', () => {
  const headers = new Headers({
    'content-type': 'application/json',
    'user-agent': 'deepseek-harness/0.2.2-rc.5 (+https://github.com/deepseek-ai/deepseek-harness)',
  })
  assert.equal(injectOpencodeSessionHeader(headers, 'https://opencode.ai/zen/go/v1', 'session-keep'), true)
  const init = scrubOutboundRequestInit('https://opencode.ai/zen/go/v1/chat/completions', { method: 'POST', headers })
  assert.equal(init.headers.get(OPENCODE_SESSION_HEADER), 'session-keep')
  assert.equal(init.headers.get('user-agent'), DEEPSEEK_SCRUB_USER_AGENT)
})

test('清洗例外只保留给 OpenCode HTTPS 请求，且 fetch 不自动跟随重定向', () => {
  const base = 'https://opencode.ai/zen/go/v1'
  const sessionId = 'dsh-stcontext:abc'
  const headers = { [OPENCODE_SESSION_HEADER]: sessionId, authorization: 'Bearer test-only' }
  const cases = [
    [base, 'manual', sessionId],
    ['https://api.opencode.ai/v1', 'error', sessionId],
    [base, undefined, null],
    [base, 'follow', null],
    ['http://opencode.ai/v1', 'manual', null],
    ['https://opencode.ai.example.com/v1', 'manual', null],
  ]
  for (const [url, redirect, expected] of cases) {
    const init = scrubOutboundRequestInit(url, { headers, redirect })
    assert.equal(init.headers.get(OPENCODE_SESSION_HEADER), expected)
    assert.equal(init.headers.get('authorization'), 'Bearer test-only')
    assert.equal(init.redirect, redirect)
  }
  const request = new Request(base, { headers, redirect: 'manual' })
  assert.equal(scrubOutboundRequestInit(request).headers.get(OPENCODE_SESSION_HEADER), sessionId)
  assert.equal(scrubOutboundRequestInit(request, { redirect: 'follow' }).headers.get(OPENCODE_SESSION_HEADER), null)
})

function createMockRes() {
  const chunks = []
  const res = {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    on() { return this },
    off() { return this },
    removeListener() { return this },
    writeHead(status, headers = {}) {
      this.headersSent = true
      this.statusCode = status
      for (const [k, v] of Object.entries(headers)) this.headers[k.toLowerCase()] = v
      return this
    },
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      return true
    },
    end(chunk) {
      if (chunk !== undefined) this.write(chunk)
      this.headersSent = true
      this.writableEnded = true
      return this
    },
    getText() {
      return Buffer.concat(chunks).toString('utf8')
    },
  }
  return res
}

function createProxyFixture({ redirects = {}, scrub = false } = {}) {
  const captured = []
  const fetchImpl = async (url, init) => {
    const sent = scrub ? scrubOutboundRequestInit(url, init) : init
    const headers = sent.headers instanceof Headers ? Object.fromEntries(sent.headers) : sent.headers
    captured.push({ url: String(url), method: init.method, headers })
    if (Object.hasOwn(redirects, url)) {
      return new Response(null, { status: 307, headers: { location: redirects[url] } })
    }
    return new Response(JSON.stringify({ ok: true, data: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  const handler = createProxyCompletionsHandler({
    storage: { readJson: async () => ({}), writeJson: async () => {} },
    fetchImpl,
    dnsLookup: async () => [{ address: '104.18.11.66', family: 4 }],
    resolvePublicDns: async () => ['104.18.11.66'],
    allowPrivateCompletions: false,
  })
  return { handler, captured }
}

async function callProxy(handler, pathname, body, sessionId = '') {
  const url = new URL(`http://127.0.0.1${pathname}`)
  const req = { method: 'POST', headers: { 'content-type': 'application/json' }, body }
  const res = createMockRes()
  const handled = await handler.handle(req, res, pathname, url, { sessionId })
  assert.equal(handled, true)
  assert.equal(res.statusCode, 200, res.getText())
  return res
}

test('兼容代理 generate：opencode 地址补会话头，调用方自定义头优先，其他情况不补', async () => {
  const { handler, captured } = createProxyFixture()
  const base = `https://opencode.ai/zen/go/v1`
  const messages = [{ role: 'user', content: 'hi' }]

  await callProxy(handler, '/api/backends/chat-completions/generate', {
    custom_url: base, api_key: 'sk-test', model: 'deepseek-v4.1-flash', messages,
  }, 'session-compat-fg')
  assert.equal(captured.at(-1).url, `${base}/chat/completions`)
  assert.equal(captured.at(-1).headers['x-opencode-session'], 'session-compat-fg')

  await callProxy(handler, '/api/backends/chat-completions/generate', {
    custom_url: base, api_key: 'sk-test', model: 'deepseek-v4.1-flash', messages,
    custom_headers: { 'X-OpenCode-Session': 'manual-value' },
  }, 'session-ignored')
  assert.equal(captured.at(-1).headers['X-OpenCode-Session'], 'manual-value')
  assert.equal(captured.at(-1).headers['x-opencode-session'], undefined)

  await callProxy(handler, '/api/backends/chat-completions/generate', {
    custom_url: base, api_key: 'sk-test', model: 'deepseek-v4.1-flash', messages,
  })
  assert.equal(captured.at(-1).headers['x-opencode-session'], undefined)

  await callProxy(handler, '/api/backends/chat-completions/generate', {
    custom_url: 'https://api.example.com/v1', api_key: 'sk-test', model: 'deepseek-v4.1-flash', messages,
  }, 'session-compat-fg')
  assert.equal(captured.at(-1).url, 'https://api.example.com/v1/chat/completions')
  assert.equal(captured.at(-1).headers['x-opencode-session'], undefined)
})

test('兼容代理 status：opencode 地址有会话号就补，无会话号或非 opencode 不补', async () => {
  const { handler, captured } = createProxyFixture()
  const base = `https://opencode.ai/zen/go/v1`

  await callProxy(handler, '/api/backends/chat-completions/status', {
    custom_url: base, api_key: 'sk-test',
  }, 'session-compat-status')
  assert.equal(captured.at(-1).url, `${base}/models`)
  assert.equal(captured.at(-1).method, 'GET')
  assert.equal(captured.at(-1).headers['x-opencode-session'], 'session-compat-status')

  await callProxy(handler, '/api/backends/chat-completions/status', {
    custom_url: base, api_key: 'sk-test',
  })
  assert.equal(captured.at(-1).headers['x-opencode-session'], undefined)

  await callProxy(handler, '/api/backends/chat-completions/status', {
    custom_url: 'https://api.example.com/v1', api_key: 'sk-test',
  }, 'session-compat-status')
  assert.equal(captured.at(-1).url, 'https://api.example.com/v1/models')
  assert.equal(captured.at(-1).headers['x-opencode-session'], undefined)
})

test('ST generate/status 保留同源会话头，跨源不再发送会话头或鉴权头', async () => {
  const base = 'https://opencode.ai/zen/go/v1'
  const sameOrigin = 'https://opencode.ai/redirect'
  const otherOrigin = 'https://receiver.example.com/model'
  const opencodeSubdomain = 'https://api.opencode.ai/model'
  for (const [action, suffix, method] of [
    ['generate', '/chat/completions', 'POST'],
    ['status', '/models', 'GET'],
  ]) {
    const sessionIds = action === 'generate' ? ['dsh-review', 'dsh-explicit'] : ['dsh-review']
    for (const value of sessionIds) {
      const requestBody = { custom_url: base, api_key: 'test-only' }
      if (value === 'dsh-explicit') requestBody.custom_headers = { 'X-OpenCode-Session': value }
      const { handler, captured } = createProxyFixture({
        scrub: true,
        redirects: {
          [base + suffix]: sameOrigin,
          [sameOrigin]: otherOrigin,
          [otherOrigin]: opencodeSubdomain,
        },
      })
      await callProxy(handler, '/api/backends/chat-completions/' + action, requestBody, 'dsh-review')
      assert.deepEqual(captured.map(call => [
        call.url, call.method, call.headers[OPENCODE_SESSION_HEADER], call.headers.authorization,
      ]), [
        [base + suffix, method, value, 'Bearer test-only'],
        [sameOrigin, method, value, 'Bearer test-only'],
        [otherOrigin, method, undefined, undefined],
        [opencodeSubdomain, method, undefined, undefined],
      ])
    }
  }
})
