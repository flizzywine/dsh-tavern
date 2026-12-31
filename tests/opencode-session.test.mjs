import assert from 'node:assert/strict'
import test from 'node:test'
import {
  OPENCODE_SESSION_HEADER,
  injectOpencodeSessionHeader,
  isOpencodeEndpoint,
} from '../tavern-plugin/lib/domain/opencode-session.js'
import { registerOpencodeSessionHook } from '../tavern-plugin/lib/hooks/opencode-session.js'
import {
  DEEPSEEK_SCRUB_USER_AGENT,
  scrubOutboundRequestInit,
} from '../tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js'
import { createProxyCompletionsHandler } from '../tavern-plugin/lib/st-compat/proxy-completions-handler.js'

function createWaterfallCtx() {
  const listeners = new Map()
  return {
    on(name, cb) {
      const list = listeners.get(name) || []
      list.push(cb)
      listeners.set(name, list)
    },
    waterfall(name, ...args) {
      const inner = args.pop()
      const chain = [...(listeners.get(name) || [])]
      const dispatch = () => {
        const cb = chain.shift()
        if (!cb) return inner()
        return cb(...args, () => dispatch())
      }
      return dispatch()
    },
  }
}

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

test('pi-ai 请求头钩子：前后台各带自己的 sessionId，不覆盖已有值', () => {
  const ctx = createWaterfallCtx()
  registerOpencodeSessionHook(ctx)
  const req = { provider: 'opencode-wexife', model: 'deepseek-v4.1-flash', baseURL: 'https://opencode.ai/zen/go/v1' }

  const foreground = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', { ...req, sessionId: 'session-fg' }, foreground, () => foreground)
  assert.equal(foreground.get(OPENCODE_SESSION_HEADER), 'session-fg')

  const background = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', { ...req, sessionId: 'background-bg' }, background, () => background)
  assert.equal(background.get(OPENCODE_SESSION_HEADER), 'background-bg')

  const manual = new Headers({ 'x-opencode-session': 'manual' })
  ctx.waterfall('llm-pi-ai/request-headers', { ...req, sessionId: 'session-fg' }, manual, () => manual)
  assert.equal(manual.get(OPENCODE_SESSION_HEADER), 'manual')

  const noSession = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', req, noSession, () => noSession)
  assert.equal(noSession.get(OPENCODE_SESSION_HEADER), null)

  const otherHost = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', { ...req, baseURL: 'https://api.example.com/v1', sessionId: 'session-fg' }, otherHost, () => otherHost)
  assert.equal(otherHost.get(OPENCODE_SESSION_HEADER), null)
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

test('出站指纹清洗保留含 dsh token 的 opencode 会话头', () => {
  const headers = new Headers({ 'content-type': 'application/json' })
  assert.equal(injectOpencodeSessionHeader(headers, 'https://opencode.ai/zen/go/v1', 'dsh-stcontext:abc'), true)
  const init = scrubOutboundRequestInit('https://opencode.ai/zen/go/v1/chat/completions', { method: 'POST', headers })
  assert.equal(init.headers.get(OPENCODE_SESSION_HEADER), 'dsh-stcontext:abc')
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

function createProxyFixture() {
  const captured = []
  const fetchImpl = async (url, init) => {
    captured.push({ url: String(url), method: init.method, headers: { ...(init.headers || {}) } })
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
