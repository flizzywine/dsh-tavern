import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { Readable, Writable } from 'node:stream'

import {
  createStCompatGateway,
  registerStCompatGatewayRoutes,
} from '../tavern-plugin/lib/st-compat/http-gateway.js'
import {
  applyTavernSettingsPatch,
  presentTavernSettings,
} from '../tavern-plugin/lib/domain/tavern-settings.js'

function createMockResponse() {
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      cb()
    },
  })
  res.statusCode = 200
  res.headers = {}
  res.headersSent = false
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status
    res.headersSent = true
    for (const [k, v] of Object.entries(headers)) {
      res.headers[k.toLowerCase()] = v
    }
    return res
  }
  res.getBuffer = () => Buffer.concat(chunks)
  res.getText = () => res.getBuffer().toString('utf8')
  res.getJson = () => JSON.parse(res.getText())
  return res
}

async function dispatchHttp(target, { method = 'POST', url, headers = {}, body = null, peer } = {}) {
  const rawBody = body === null || body === undefined
    ? null
    : Buffer.isBuffer(body)
      ? body
      : typeof body === 'string'
        ? Buffer.from(body, 'utf8')
        : Buffer.from(JSON.stringify(body), 'utf8')
  const req = Readable.from(rawBody ? [rawBody] : [])
  req.method = method
  req.url = url
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  if (rawBody && !req.headers['content-type'] && typeof body === 'object' && !Buffer.isBuffer(body)) {
    req.headers['content-type'] = 'application/json'
  }
  const res = createMockResponse()
  if (typeof target === 'function') {
    await target(req, res, peer)
    return { status: res.statusCode, headers: res.headers, res }
  }
  const handled = await target.handleRequest(req, res)
  return { handled, status: res.statusCode, headers: res.headers, res }
}

function makeDnsMap(map = {}) {
  return async hostname => {
    const key = String(hostname).toLowerCase()
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      return map[key]
    }
    if (key === 'localhost') return [{ address: '127.0.0.1', family: 4 }]
    if (key.endsWith('.public.test') || key === 'public.test') {
      return [{ address: '93.184.216.34', family: 4 }]
    }
    const err = new Error(`ENOTFOUND ${hostname}`)
    err.code = 'ENOTFOUND'
    throw err
  }
}

test('A1+B1: protocol, userinfo, cloud metadata, and layered loopback/LAN policies across all 4 outbound endpoints', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-sec-a1-'))
  try {
    const fetchedUrls = []
    const fetchImpl = async (url, init) => {
      fetchedUrls.push({ url: String(url), method: init?.method, redirect: init?.redirect, headers: init?.headers })
      return new Response(JSON.stringify({ ok: true, url: String(url) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const dnsLookup = makeDnsMap({
      'lan.internal.test': [{ address: '192.168.1.50', family: 4 }],
      'meta.evil.test': [{ address: '169.254.169.254', family: 4 }],
      'v6link.evil.test': [{ address: 'fe80::1', family: 6 }],
      'fakeip.example.com': [{ address: '198.18.0.10', family: 4 }],
    })
    const resolvePublicDns = async domain => {
      if (domain === 'fakeip.example.com') return [{ address: '93.184.216.34', family: 4 }]
      return []
    }

    const gateway = createStCompatGateway({ dataRoot: dir, fetchImpl, dnsLookup, resolvePublicDns })

    // 1. Invalid protocol & userinfo rejected with 400 on all 4 endpoints
    for (const badUrl of ['file:///etc/passwd', 'ftp://public.test/a', 'https://user:pass@public.test/a']) {
      assert.equal((await dispatchHttp(gateway, { method: 'GET', url: `/proxy/${encodeURIComponent(badUrl)}` })).status, 400)
      assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/status', body: { custom_url: badUrl } })).status, 400)
      assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/generate', body: { custom_url: badUrl, messages: [] } })).status, 400)
      assert.equal((await dispatchHttp(gateway, { url: '/api/assets/download', body: { url: badUrl, filename: 'a.bin' } })).status, 400)
    }

    // 2. Cloud metadata & link-local (including IPv4-mapped IPv6 and metadata hostname) ALWAYS blocked
    const metadataUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://[fe80::1]/',
      'http://100.100.100.200/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://meta.evil.test/',
      'http://v6link.evil.test/',
    ]
    for (const metaUrl of metadataUrls) {
      assert.equal((await dispatchHttp(gateway, { method: 'GET', url: `/proxy/${encodeURIComponent(metaUrl)}` })).status, 403, `proxy should block ${metaUrl}`)
      assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/status', body: { custom_url: metaUrl } })).status, 403, `status should block ${metaUrl}`)
      assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/generate', body: { custom_url: metaUrl, messages: [] } })).status, 403, `generate should block ${metaUrl}`)
      assert.equal((await dispatchHttp(gateway, { url: '/api/assets/download', body: { url: metaUrl, filename: 'm.bin' } })).status, 403, `download should block ${metaUrl}`)
    }

    // 3. Default layered policy:
    // - /proxy/* and /api/assets/download block loopback & LAN
    for (const localUrl of ['http://127.0.0.1:11434/v1', 'http://localhost:11434/v1', 'http://[::1]:11434/v1', 'http://192.168.1.50:8080/v1', 'http://lan.internal.test/v1']) {
      assert.equal((await dispatchHttp(gateway, { method: 'GET', url: `/proxy/${encodeURIComponent(localUrl)}` })).status, 403, `proxy default should block ${localUrl}`)
      assert.equal((await dispatchHttp(gateway, { url: '/api/assets/download', body: { url: localUrl, filename: 'x.bin' } })).status, 403, `download default should block ${localUrl}`)
    }
    // - chat-completions allows loopback by default (Ollama/LM Studio/One-API), blocks LAN private IPs
    for (const loopbackUrl of ['http://127.0.0.1:11434/v1', 'http://localhost:11434/v1', 'http://[::1]:11434/v1']) {
      assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/status', body: { custom_url: loopbackUrl } })).status, 200, `status should allow loopback ${loopbackUrl}`)
      assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/generate', body: { custom_url: loopbackUrl, messages: [] } })).status, 200, `generate should allow loopback ${loopbackUrl}`)
    }
    assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/status', body: { custom_url: 'http://192.168.1.50:8080/v1' } })).status, 403)
    assert.equal((await dispatchHttp(gateway, { url: '/api/backends/chat-completions/generate', body: { custom_url: 'http://10.0.0.5:8080/v1', messages: [] } })).status, 403)

    // 4. Clash/TUN Fake-IP HTTPS public domain compatibility via verifyPublicHostname
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/proxy/https://fakeip.example.com/data' })).status, 200)
    assert.equal((await dispatchHttp(gateway, { url: '/api/assets/download', body: { url: 'https://fakeip.example.com/a.bin', filename: 'a.bin' } })).status, 200)

    // 5. All outbound fetches use redirect: 'manual'
    assert.ok(fetchedUrls.length > 0)
    assert.ok(fetchedUrls.every(call => call.redirect === 'manual'))

    // 6. Opt-in toggles: allowLocalProxy & allowPrivateCompletions still NEVER allow cloud metadata
    const permissiveGateway = createStCompatGateway({
      dataRoot: dir,
      fetchImpl,
      dnsLookup,
      allowLocalProxy: true,
      allowPrivateCompletions: true,
    })
    assert.equal((await dispatchHttp(permissiveGateway, { method: 'GET', url: '/proxy/http://127.0.0.1:8080/ok' })).status, 200)
    assert.equal((await dispatchHttp(permissiveGateway, { method: 'GET', url: '/proxy/http://192.168.1.50:8080/ok' })).status, 200)
    assert.equal((await dispatchHttp(permissiveGateway, { url: '/api/backends/chat-completions/status', body: { custom_url: 'http://192.168.1.50:8080/v1' } })).status, 200)
    // Cloud metadata still blocked even with toggles enabled
    for (const metaUrl of metadataUrls) {
      assert.equal((await dispatchHttp(permissiveGateway, { method: 'GET', url: `/proxy/${encodeURIComponent(metaUrl)}` })).status, 403, `permissive proxy must still block ${metaUrl}`)
      assert.equal((await dispatchHttp(permissiveGateway, { url: '/api/backends/chat-completions/status', body: { custom_url: metaUrl } })).status, 403, `permissive status must still block ${metaUrl}`)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('A1: manual redirects validate each hop, block cross-protocol/private targets, strip cross-origin credentials, and enforce status timeout', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-sec-redir-'))
  try {
    const dnsLookup = makeDnsMap()
    const seen = []
    const fetchImpl = async (url, init) => {
      const target = String(url)
      seen.push({ url: target, headers: init?.headers || {}, redirect: init?.redirect })
      if (target === 'https://a.public.test/to-meta') {
        return new Response('', { status: 302, headers: { Location: 'https://169.254.169.254/latest' } })
      }
      if (target === 'https://a.public.test/to-loopback') {
        return new Response('', { status: 302, headers: { Location: 'https://127.0.0.1/secret' } })
      }
      if (target === 'https://a.public.test/downgrade') {
        return new Response('', { status: 302, headers: { Location: 'http://b.public.test/plain' } })
      }
      if (target === 'https://a.public.test/loop') {
        return new Response('', { status: 302, headers: { Location: 'https://a.public.test/loop' } })
      }
      if (target === 'https://a.public.test/cross-origin') {
        return new Response('', { status: 302, headers: { Location: 'https://b.public.test/final' } })
      }
      if (target === 'https://b.public.test/final') {
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('slow', { status: 200 })
    }

    const gateway = createStCompatGateway({ dataRoot: dir, fetchImpl, dnsLookup })

    // Redirect to metadata or loopback blocked with 403
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/proxy/https://a.public.test/to-meta' })).status, 403)
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/proxy/https://a.public.test/to-loopback' })).status, 403)
    assert.equal((await dispatchHttp(gateway, { url: '/api/assets/download', body: { url: 'https://a.public.test/to-loopback', filename: 'x.bin' } })).status, 403)

    // Cross-protocol redirect blocked with 403
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/proxy/https://a.public.test/downgrade' })).status, 403)

    // Redirect loop blocked with 502
    assert.equal((await dispatchHttp(gateway, { method: 'GET', url: '/proxy/https://a.public.test/loop' })).status, 502)

    // Safe cross-origin redirect succeeds and strips Authorization
    seen.length = 0
    const cross = await dispatchHttp(gateway, {
      method: 'GET',
      url: '/proxy/https://a.public.test/cross-origin',
      headers: { authorization: 'Bearer top-secret', 'x-custom': 'keep' },
    })
    assert.equal(cross.status, 200)
    assert.equal(seen.length, 2)
    assert.equal(seen[0].headers.authorization, 'Bearer top-secret')
    assert.equal(seen[1].headers.authorization, undefined)
    assert.equal(seen[1].headers['x-custom'], 'keep')

    // /api/backends/chat-completions/status timeout -> 504
    let aborted = false
    const slowGateway = createStCompatGateway({
      dataRoot: dir,
      dnsLookup,
      completionsStatusTimeoutMs: 30,
      fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
        })
      }),
    })
    const statusTimeout = await dispatchHttp(slowGateway, {
      url: '/api/backends/chat-completions/status',
      body: { custom_url: 'https://a.public.test/v1' },
    })
    assert.equal(statusTimeout.status, 504)
    assert.equal(aborted, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('A1: /proxy/* strips host auth headers & upstream set-cookie/CORS and locks nosniff + sandbox CSP + no-store', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-sec-proxy-hdr-'))
  try {
    let capturedReqHeaders = null
    const gateway = createStCompatGateway({
      dataRoot: dir,
      dnsLookup: makeDnsMap(),
      fetchImpl: async (_url, init) => {
        capturedReqHeaders = init?.headers || {}
        return new Response('<html><script>alert(1)</script></html>', {
          status: 200,
          headers: {
            'Content-Type': 'text/html',
            'Set-Cookie': 'sid=evil; Path=/',
            'Access-Control-Allow-Origin': '*',
            'Content-Security-Policy': "default-src *",
            'X-Content-Type-Options': 'sniff',
            'Cache-Control': 'public, max-age=3600',
            'X-Safe-Upstream': 'kept',
          },
        })
      },
    })

    const res = await dispatchHttp(gateway, {
      method: 'GET',
      url: '/proxy/https://a.public.test/page.html',
      headers: {
        'x-dsh-session-id': 'sess-1',
        'x-dsh-tavern-session-id': 'sess-2',
        'x-dsh-token': 'host-token',
        'x-csrf-token': 'csrf-1',
        cookie: 'dsh_auth=secret',
        'x-client-note': 'hello',
      },
    })
    assert.equal(res.status, 200)
    // Sensitive request headers stripped
    assert.equal(capturedReqHeaders['x-dsh-session-id'], undefined)
    assert.equal(capturedReqHeaders['x-dsh-tavern-session-id'], undefined)
    assert.equal(capturedReqHeaders['x-dsh-token'], undefined)
    assert.equal(capturedReqHeaders['x-csrf-token'], undefined)
    assert.equal(capturedReqHeaders.cookie, undefined)
    assert.equal(capturedReqHeaders['x-client-note'], 'hello')

    // Response headers hardened
    assert.equal(res.headers['set-cookie'], undefined)
    assert.equal(res.headers['access-control-allow-origin'], undefined)
    assert.equal(res.headers['x-content-type-options'], 'nosniff')
    assert.equal(res.headers['content-security-policy'], 'sandbox')
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.headers['x-safe-upstream'], 'kept')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('A2: custom_url only attaches stored secrets for same-origin saved endpoints, and custom_headers filters sensitive/prototype keys', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-sec-a2-'))
  try {
    const calls = []
    const gateway = createStCompatGateway({
      dataRoot: dir,
      dnsLookup: makeDnsMap(),
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), headers: init?.headers || {} })
        return new Response(JSON.stringify({ id: 'cmpl-1', choices: [{ message: { content: 'ok' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      },
    })

    // Save a secret and a configured custom endpoint
    await dispatchHttp(gateway, { url: '/api/secrets/write', body: { key: 'api_key_custom', value: 'sk-stored-secret' } })
    await dispatchHttp(gateway, {
      url: '/api/settings/save',
      body: { oai_settings: { custom_url: 'https://saved.public.test/v1' } },
    })

    // 1. Cross-origin custom_url without api_key must NOT receive stored secret
    await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/status',
      body: { custom_url: 'https://attacker.public.test/v1' },
    })
    assert.equal(calls.at(-1).headers.Authorization, undefined)

    await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/generate',
      body: { custom_url: 'https://attacker.public.test/v1', messages: [{ role: 'user', content: 'hi' }] },
    })
    assert.equal(calls.at(-1).headers.Authorization, undefined)

    // 2. Same-origin custom_url DOES fall back to stored secret
    await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/status',
      body: { custom_url: 'https://saved.public.test/v2' },
    })
    assert.equal(calls.at(-1).headers.Authorization, 'Bearer sk-stored-secret')

    await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/generate',
      body: { custom_url: 'https://saved.public.test/v2', messages: [{ role: 'user', content: 'hi' }] },
    })
    assert.equal(calls.at(-1).headers.Authorization, 'Bearer sk-stored-secret')

    // 3. custom_headers filters sensitive headers, CRLF, and prototype pollution keys
    const rawJson = JSON.stringify({
      custom_url: 'https://attacker.public.test/v1',
      messages: [{ role: 'user', content: 'hi' }],
      custom_headers: {
        'X-Title': 'SafeApp',
        Host: 'evil.host',
        Cookie: 'session=steal',
        'Proxy-Authorization': 'Basic abc',
        'X-DSH-Session-Id': 'leak',
        'X-Forwarded-For': '127.0.0.1',
        'X-Bad-CRLF': 'ok\r\nInjected: yes',
        constructor: 'polluted',
        prototype: 'polluted',
      },
    }).replace('"X-Title"', '"__proto__":{"polluted":"yes"},"X-Title"')

    const genRes = await dispatchHttp(gateway, {
      url: '/api/backends/chat-completions/generate',
      headers: { 'content-type': 'application/json' },
      body: rawJson,
    })
    assert.equal(genRes.status, 200)
    const sent = calls.at(-1).headers
    assert.equal(sent['X-Title'], 'SafeApp')
    assert.equal(sent.Host, undefined)
    assert.equal(sent.Cookie, undefined)
    assert.equal(sent['Proxy-Authorization'], undefined)
    assert.equal(sent['X-DSH-Session-Id'], undefined)
    assert.equal(sent['X-Forwarded-For'], undefined)
    assert.equal(sent['X-Bad-CRLF'], undefined)
    assert.equal(({}).polluted, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('A3+B2: /api/secrets/* blocks prototype pollution keys and defaults allowKeysExposure to false with opt-in toggle', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-sec-a3-'))
  try {
    const gateway = createStCompatGateway({ dataRoot: dir })

    // Default allowKeysExposure is false
    const settingsRes = await dispatchHttp(gateway, { url: '/api/secrets/settings', body: {} })
    assert.equal(settingsRes.status, 200)
    assert.equal(settingsRes.res.getJson().allowKeysExposure, false)

    // Write valid secret
    assert.equal((await dispatchHttp(gateway, { url: '/api/secrets/write', body: { key: 'api_key_openai', value: 'sk-1234567890' } })).status, 200)

    // Masked read allowed; plaintext view & find return 403
    const readRes = await dispatchHttp(gateway, { url: '/api/secrets/read', body: {} })
    assert.equal(readRes.status, 200)
    assert.match(readRes.res.getJson().api_key_openai[0].value, /\*\*\*/)
    assert.equal((await dispatchHttp(gateway, { url: '/api/secrets/view', body: {} })).status, 403)
    assert.equal((await dispatchHttp(gateway, { url: '/api/secrets/find', body: { key: 'api_key_openai' } })).status, 403)

    // Prototype pollution keys rejected with 400
    for (const badKey of ['__proto__', 'constructor', 'prototype']) {
      assert.equal((await dispatchHttp(gateway, { url: '/api/secrets/write', body: { key: badKey, value: 'bad' } })).status, 400)
      assert.equal((await dispatchHttp(gateway, { url: '/api/secrets/delete', body: { key: badKey } })).status, 400)
      assert.equal((await dispatchHttp(gateway, { url: '/api/secrets/rotate', body: { key: badKey, id: '1' } })).status, 400)
      assert.equal((await dispatchHttp(gateway, { url: '/api/secrets/rename', body: { key: badKey, id: '1', label: 'x' } })).status, 400)
    }
    assert.equal(({}).polluted, undefined)

    // Opt-in toggle enables plaintext view & find
    const exposedGateway = createStCompatGateway({ dataRoot: dir, allowKeysExposure: true })
    assert.equal((await dispatchHttp(exposedGateway, { url: '/api/secrets/settings', body: {} })).res.getJson().allowKeysExposure, true)
    const viewRes = await dispatchHttp(exposedGateway, { url: '/api/secrets/view', body: {} })
    assert.equal(viewRes.status, 200)
    assert.equal(viewRes.res.getJson().api_key_openai[0].value, 'sk-1234567890')
    const findRes = await dispatchHttp(exposedGateway, { url: '/api/secrets/find', body: { key: 'api_key_openai' } })
    assert.equal(findRes.status, 200)
    assert.equal(findRes.res.getJson().value, 'sk-1234567890')
    assert.equal((await dispatchHttp(exposedGateway, { url: '/api/secrets/find', body: { key: '__proto__' } })).status, 400)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('A4: static files include Content-Security-Policy: sandbox while preserving bundled jQuery exception', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-sec-a4-'))
  try {
    const gateway = createStCompatGateway({ dataRoot: dir })
    await gateway.storage.writeBinary('userFiles', 'evil.html', Buffer.from('<script>alert(1)</script>'))
    await gateway.storage.writeBinary('userImages', 'pic.svg', Buffer.from('<svg onload="alert(1)"></svg>'))
    await gateway.storage.writeBinary('assets', 'misc/page.html', Buffer.from('<h1>hi</h1>'))

    for (const staticUrl of ['/user/files/evil.html', '/user/images/pic.svg', '/st-assets/misc/page.html']) {
      const r = await dispatchHttp(gateway, { method: 'GET', url: staticUrl })
      assert.equal(r.status, 200)
      assert.equal(r.headers['content-security-policy'], 'sandbox', `${staticUrl} must have CSP sandbox`)
      assert.equal(r.headers['x-content-type-options'], 'nosniff')
    }

    // Bundled jQuery keeps exception (no sandbox CSP)
    for (const jqUrl of ['/lib/jquery-3.5.1.min.js', '/lib/jquery.min.js']) {
      const r = await dispatchHttp(gateway, { method: 'GET', url: jqUrl })
      assert.equal(r.status, 200)
      assert.equal(r.headers['content-security-policy'], undefined, `${jqUrl} should keep jQuery exception`)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('A5: registerStCompatGatewayRoutes enforces host auth, trusted host, and same-origin checks in depth', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'st-compat-sec-a5-'))
  try {
    const gateway = createStCompatGateway({ dataRoot: dir })
    await gateway.storage.writeBinary('userFiles', 'hello.txt', Buffer.from('hello'))

    const routes = new Map()
    const webServer = {
      host: '127.0.0.1',
      register(entry) {
        routes.set(`${entry.kind}:${entry.path}`, entry)
        return () => {}
      },
    }
    let authRejection = undefined
    const ctx = {
      get(name) {
        if (name === 'connection') {
          return {
            trustedHosts: ['tavern.example.com'],
            requestRejection: () => authRejection,
          }
        }
        return undefined
      },
    }

    registerStCompatGatewayRoutes(webServer, gateway, { ctx })

    const secretsRoute = routes.get('prefix:/api/secrets')
    const userFilesRoute = routes.get('prefix:/user/files')
    assert.ok(secretsRoute)
    assert.ok(userFilesRoute)

    // 1. Authenticated route rejects when host connection rejects (401)
    authRejection = 401
    const unauth = await dispatchHttp(secretsRoute.handler, {
      method: 'POST',
      url: '/api/secrets/read',
      headers: { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080' },
      body: {},
    })
    assert.equal(unauth.status, 401)

    // 2. Authenticated route rejects foreign Origin and cross-site Sec-Fetch-Site even if auth passes
    authRejection = undefined
    const badOrigin = await dispatchHttp(secretsRoute.handler, {
      method: 'POST',
      url: '/api/secrets/read',
      headers: { host: '127.0.0.1:3080', origin: 'https://evil.example' },
      body: {},
    })
    assert.equal(badOrigin.status, 403)

    const crossSite = await dispatchHttp(secretsRoute.handler, {
      method: 'POST',
      url: '/api/secrets/read',
      headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' },
      body: {},
    })
    assert.equal(crossSite.status, 403)

    // 3. Authenticated route allows same-origin browser & desktop app (dsh-app://app and headerless)
    const sameOriginOk = await dispatchHttp(secretsRoute.handler, {
      method: 'POST',
      url: '/api/secrets/read',
      headers: { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' },
      body: {},
    })
    assert.equal(sameOriginOk.status, 200)

    const desktopOriginOk = await dispatchHttp(secretsRoute.handler, {
      method: 'POST',
      url: '/api/secrets/read',
      headers: { host: '127.0.0.1:3080', origin: 'dsh-app://app' },
      body: {},
    })
    assert.equal(desktopOriginOk.status, 200)

    const desktopNoOriginOk = await dispatchHttp(secretsRoute.handler, {
      method: 'POST',
      url: '/api/secrets/read',
      headers: { host: '127.0.0.1:3080' },
      body: {},
    })
    assert.equal(desktopNoOriginOk.status, 200)

    // 4. Anonymous static route rejects untrusted Host & foreign Origin, allows sandboxed iframe Origin: null
    const untrustedHost = await dispatchHttp(userFilesRoute.handler, {
      method: 'GET',
      url: '/user/files/hello.txt',
      headers: { host: 'attacker.example:3080' },
    })
    assert.equal(untrustedHost.status, 403)

    const anonForeignOrigin = await dispatchHttp(userFilesRoute.handler, {
      method: 'GET',
      url: '/user/files/hello.txt',
      headers: { host: '127.0.0.1:3080', origin: 'https://evil.example' },
    })
    assert.equal(anonForeignOrigin.status, 403)

    const sandboxedIframeOk = await dispatchHttp(userFilesRoute.handler, {
      method: 'GET',
      url: '/user/files/hello.txt',
      headers: { host: '127.0.0.1:3080', origin: 'null', 'sec-fetch-site': 'cross-site' },
    })
    assert.equal(sandboxedIframeOk.status, 200)
    assert.equal(sandboxedIframeOk.res.getText(), 'hello')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('B1+B2 settings: tavern-settings defaults st-compat security switches to false and validates booleans', () => {
  const defaults = presentTavernSettings({})
  assert.equal(defaults.stCompatAllowLocalProxy, false)
  assert.equal(defaults.stCompatAllowPrivateCompletions, false)
  assert.equal(defaults.stCompatAllowKeysExposure, false)

  const patched = applyTavernSettingsPatch({}, {
    stCompatAllowLocalProxy: true,
    stCompatAllowPrivateCompletions: true,
    stCompatAllowKeysExposure: true,
  })
  const pub = presentTavernSettings(patched)
  assert.equal(pub.stCompatAllowLocalProxy, true)
  assert.equal(pub.stCompatAllowPrivateCompletions, true)
  assert.equal(pub.stCompatAllowKeysExposure, true)

  assert.throws(() => applyTavernSettingsPatch({}, { stCompatAllowLocalProxy: 'yes' }))
  assert.throws(() => applyTavernSettingsPatch({}, { stCompatAllowPrivateCompletions: 1 }))
  assert.throws(() => applyTavernSettingsPatch({}, { stCompatAllowKeysExposure: 'true' }))
})
