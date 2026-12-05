import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import test from 'node:test'
import { registerTavernHttpRoutes } from '../tavern-plugin/lib/http/routes.js'
import { connectionRequestRejection } from '../tavern-plugin/lib/http/host-fence.js'

// Mirror DSH 0.2.3+ WebServer default-required route authorization and Connection's
// webserver/authorize source checks (where requestRejection() was removed in favor of admit()).
function createV023WebHarness({ authenticated = false, trustedHosts = [] } = {}) {
  const routes = []
  const upgrades = []
  const authorizeHooks = []
  const state = { authenticated }

  const isTrustedRequest = request => {
    const host = String(request.headers?.host || '')
    const hostname = host.replace(/:\d+$/, '')
    const trusted = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
      || trustedHosts.includes(host) || trustedHosts.includes(hostname)
    if (!trusted) return false
    if (request.headers?.['sec-fetch-site'] === 'cross-site') return false
    const origin = request.headers?.origin
    if (origin === undefined) return true
    try {
      const originUrl = new URL(origin)
      return (originUrl.protocol === 'http:' || originUrl.protocol === 'https:') && originUrl.host === host
    } catch {
      return false
    }
  }

  const connection = {
    trustedHosts,
    admit(request) {
      if (!isTrustedRequest(request)) return { rejection: 403 }
      return state.authenticated
        ? { peer: { id: 'owner-peer', principal: { kind: 'owner' }, signal: { aborted: false } } }
        : { rejection: 401 }
    },
  }

  // HostConnectionService registers its webserver/authorize listener before plugins.
  authorizeHooks.push((request, policy) => {
    if (!isTrustedRequest(request)) return { kind: 'deny', status: 403 }
    if (policy === 'anonymous') return { kind: 'allow' }
    const admission = connection.admit(request)
    return 'rejection' in admission ? { kind: 'deny', status: admission.rejection } : { kind: 'allow', peer: admission.peer }
  })

  const webServer = {
    host: '127.0.0.1',
    server: new EventEmitter(),
    register(route) {
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
    registerUpgrade(route) {
      upgrades.push(route)
      return () => {
        const index = upgrades.indexOf(route)
        if (index >= 0) upgrades.splice(index, 1)
      }
    },
  }

  const ctx = {
    get(name) {
      if (name === 'webServer') return webServer
      if (name === 'connection') return connection
      return undefined
    },
    effect(fn) { return fn() },
    on(event, listener, options = {}) {
      if (event !== 'webserver/authorize') return () => {}
      if (options.prepend) authorizeHooks.unshift(listener)
      else authorizeHooks.push(listener)
      return () => {
        const index = authorizeHooks.indexOf(listener)
        if (index >= 0) authorizeHooks.splice(index, 1)
      }
    },
  }

  registerTavernHttpRoutes({
    ctx,
    clientAssets: { read: async () => ({ mediaType: 'text/javascript', body: Buffer.from('/* asset */') }) },
    dispatch: async method => ({ method }),
    performanceDiagnostics: { http() {} },
    runtimeGeneration: 'gen-1',
    runtimeReadiness: Promise.resolve({ ok: true }),
    sessionResources: { read: async cap => JSON.stringify({ cap }) },
    str: value => String(value ?? ''),
  })

  function matchRoute(pathname) {
    const exact = routes.find(route => route.kind === 'exact' && route.path === pathname)
    if (exact) return exact
    let best
    for (const route of routes) {
      if (route.kind !== 'prefix') continue
      if (pathname !== route.path && !pathname.startsWith(route.path + '/')) continue
      if (!best || route.path.length > best.path.length) best = route
    }
    return best
  }

  function authorize(request, auth) {
    const policy = typeof auth === 'function' ? auth(request) : (auth ?? 'required')
    if (policy === 'deny') return { kind: 'deny', status: 403 }
    for (const hook of authorizeHooks) {
      const decision = hook(request, policy)
      if (decision !== undefined) return decision
    }
    return policy === 'anonymous' ? { kind: 'allow' } : { kind: 'deny', status: 503 }
  }

  async function request({ method = 'GET', url = '/', headers = {}, body = '' } = {}) {
    const parsed = new URL(url, 'http://x')
    const route = matchRoute(parsed.pathname)
    if (!route) return { status: 404, body: '' }
    const normalizedHeaders = { host: '127.0.0.1:3080', ...headers }
    const admission = authorize({ method, url: parsed, headers: normalizedHeaders, transport: 'http' }, route.auth)
    if (admission.kind === 'deny') {
      return { status: admission.status, body: admission.status === 401 ? 'unauthorized' : 'forbidden' }
    }
    const req = Readable.from(body ? [Buffer.from(body)] : [])
    Object.assign(req, { method, url, headers: normalizedHeaders })
    let status = 200
    const chunks = []
    const res = new EventEmitter()
    Object.assign(res, {
      writeHead(code) { status = code; return res },
      write(chunk) { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); return true },
      end(chunk) { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); res.emit('finish') },
      destroy() { res.emit('close') },
    })
    await route.handler(req, res, admission.peer)
    return { status, body: Buffer.concat(chunks).toString('utf8') }
  }

  return { request, routes, upgrades, state }
}

test('connectionRequestRejection supports both legacy requestRejection and 0.2.3+ peer/authentication', () => {
  assert.equal(connectionRequestRejection(null, {}), 503)
  assert.equal(connectionRequestRejection({ requestRejection: () => 401 }, {}), 401)
  assert.equal(connectionRequestRejection({ requestRejection: () => undefined }, {}), undefined)
  assert.equal(connectionRequestRejection({ admit: () => ({ rejection: 403 }) }, {}), 403)
  assert.equal(connectionRequestRejection({ admit: () => ({ peer: { id: 'p1' } }) }, {}), undefined)

  // DSH 0.2.3+ Cordis proxy: calling connection.admit() throws when connection.authentication is not injected.
  const proxyConnection = {
    isTrustedRequest: () => true,
    admit() { throw new Error('cannot get property "connection.authentication" without inject') },
  }
  const livePeer = { id: 'p2', signal: { aborted: false } }
  const abortedPeer = { id: 'p3', signal: { aborted: true } }
  const authService = { authenticate: req => req.headers?.cookie === 'ok' ? { peer: livePeer } : { rejection: 401 } }
  const ctx = { get: name => name === 'connection.authentication' ? authService : undefined }
  assert.equal(connectionRequestRejection(proxyConnection, { headers: { cookie: 'ok' } }, { peer: livePeer, ctx }), undefined)
  assert.equal(connectionRequestRejection(proxyConnection, { headers: {} }, { peer: livePeer, ctx }), 401)
  assert.equal(connectionRequestRejection(proxyConnection, { headers: { cookie: 'ok' } }, { peer: abortedPeer, ctx }), 401)
})

test('issue #1635: /version is anonymous for desktop startup probes and opaque card iframes on DSH 0.2.3+', async () => {
  const h = createV023WebHarness({ authenticated: false })
  const startupProbe = await h.request({ method: 'GET', url: '/version' })
  assert.equal(startupProbe.status, 200)
  assert.equal(JSON.parse(startupProbe.body).pkgVersion, '1.12.14')

  const opaqueFrameProbe = await h.request({
    method: 'GET',
    url: '/version',
    headers: { origin: 'null', 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(opaqueFrameProbe.status, 200)
  assert.equal(JSON.parse(opaqueFrameProbe.body).pkgVersion, '1.12.14')

  const rebindingAttempt = await h.request({
    method: 'GET',
    url: '/version',
    headers: { host: 'evil.example:3080', origin: 'null', 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(rebindingAttempt.status, 403)
})

test('issue #1635: /api/dsh-tavern requires auth for RPC while allowing opaque-iframe capability/asset reads on DSH 0.2.3+', async () => {
  const h = createV023WebHarness({ authenticated: false })

  const unauthRpc = await h.request({ method: 'POST', url: '/api/dsh-tavern/ping', body: '{}' })
  assert.equal(unauthRpc.status, 401)

  const opaqueCapability = await h.request({
    method: 'GET',
    url: '/api/dsh-tavern/session-resource?cap=test-cap',
    headers: { origin: 'null', 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(opaqueCapability.status, 200)
  assert.equal(JSON.parse(opaqueCapability.body).cap, 'test-cap')

  const opaqueScriptTag = await h.request({
    method: 'GET',
    url: '/api/dsh-tavern/client-assets/test.js',
    headers: { 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(opaqueScriptTag.status, 200)

  const evilOriginAsset = await h.request({
    method: 'GET',
    url: '/api/dsh-tavern/session-resource?cap=test-cap',
    headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(evilOriginAsset.status, 403)

  h.state.authenticated = true
  const authRpc = await h.request({
    method: 'POST',
    url: '/api/dsh-tavern/ping',
    headers: { origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' },
    body: '{}',
  })
  assert.equal(authRpc.status, 200)
  assert.equal(JSON.parse(authRpc.body).ok, true)

  assert.equal(h.upgrades.length, 1)
  assert.equal(h.upgrades[0].auth, 'required')
})
