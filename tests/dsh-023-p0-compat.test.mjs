import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createConnection } from 'node:net'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import vm from 'node:vm'

// Allow importing routes.js / clip-export-stage.js / settings-migration.js / foreground-orchestration-strategies.js /
// turn-lifecycle.js in pure Node checkouts without node_modules installed, while preferring real packages when present.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (['acorn', 'yaml', 'marked', 'chevrotain', 'zod', '@deepseek-ai/schemastery', '@deepseek-ai/dsh-subagent'].includes(specifier)) {
        return { shortCircuit: true, url: `dsh-test-stub:${specifier}` }
      }
      throw error
    }
  },
  load(url, context, nextLoad) {
    if (url === 'dsh-test-stub:acorn') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export function parse() { return { body: [] } }\nexport function tokenizer() { return [] }\nexport default { parse, tokenizer }\n',
      }
    }
    if (url === 'dsh-test-stub:yaml') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export function parse() { return {} }\nexport function parseDocument() { return { toJS: () => ({}), toString: () => "" } }\nexport class YAMLSeq {}\nexport default { parse, parseDocument, YAMLSeq }\n',
      }
    }
    if (url === 'dsh-test-stub:marked') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export function marked(s) { return String(s ?? "") }\nmarked.parse = s => String(s ?? "")\nexport default { marked }\n',
      }
    }
    if (url === 'dsh-test-stub:chevrotain') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export function createToken(def) { return { ...def } }\nexport class Lexer { tokenize() { return { tokens: [], groups: {}, errors: [] } } }\nexport class CstParser { constructor() { this.errors = [] } RULE() { return () => ({}) } performSelfAnalysis() {} }\nexport default { createToken, Lexer, CstParser }\n',
      }
    }
    if (url === 'dsh-test-stub:zod') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export function fromJSONSchema() { return { safeParse: v => ({ success: true, data: v }) } }\nexport const z = { fromJSONSchema }\nexport default z\n',
      }
    }
    if (url === 'dsh-test-stub:@deepseek-ai/schemastery') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'const mk = () => new Proxy(function () {}, { apply: () => mk(), get: (_, k) => k === "then" ? undefined : k === "default" ? z : mk() }); const z = mk(); export default z\n',
      }
    }
    if (url === 'dsh-test-stub:@deepseek-ai/dsh-subagent') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export function foldSubagentDescriptor(d) { return d }\nexport function snapshotSubagentDescriptor(d) { return d }\n',
      }
    }
    return nextLoad(url, context)
  },
})

const { registerTavernHttpRoutes } = await import('../tavern-plugin/lib/http/routes.js')
const { createTavernWsRpcServer, encodeWsFrame, TAVERN_WS_RPC_PATH } = await import('../tavern-plugin/lib/http/ws-rpc.js')
const { createStageClipExport, CLIP_FILE_ROUTE } = await import('../tavern-plugin/packages/dsh-tavern-stage/lib/clip/clip-export-stage.js')
const { apply: applyProfileBridge } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
const { markTavernSectionsLiteral } = await import('../tavern-plugin/lib/domain/literal-sections.js')
const { patchTrajectoryPromptOrder } = await import('../tavern-plugin/lib/domain/chat-answer-boot-patch.js')
const { createNativePlayOrchestrationStrategy, projectCurrentPresetFront } = await import('../tavern-plugin/lib/domain/foreground-orchestration-strategies.js')
const { registerTurnLifecycleHooks } = await import('../tavern-plugin/lib/hooks/turn-lifecycle.js')
const { VIRTUAL_WORLDBOOK_SECTION } = await import('../tavern-plugin/lib/domain/worldbook-virtual-surface.js')

function mockRes() {
  const res = {
    status: 0,
    headers: {},
    body: Buffer.alloc(0),
    destroyed: false,
    writeHead(status, headers = {}) {
      res.status = status
      res.headers = headers
      return res
    },
    end(chunk) {
      if (chunk !== undefined) {
        res.body = Buffer.concat([res.body, Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))])
      }
      return res
    },
    off() {},
    once() {},
    on() {},
    destroy() { res.destroyed = true },
  }
  return res
}

function fakeReq({ method = 'GET', url = '/', headers = {}, body = '' } = {}) {
  const req = Readable.from(body ? [Buffer.isBuffer(body) ? body : Buffer.from(String(body))] : [])
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:4000', ...headers }
  return req
}

test('routes.js: 0.2.3 WebServer auth declarations, peer admission, and sandboxed Origin: null assets', async () => {
  const registered = new Map()
  const upgrades = new Map()
  const authorizeHooks = []
  const disposers = []
  let connection = { trustedHosts: ['tavern.local'] }
  const ctx = {
    get: name => name === 'webServer' ? {
      host: '127.0.0.1',
      server: { on() {}, removeListener() {} },
      register: row => { registered.set(row.path, row); return () => registered.delete(row.path) },
      registerUpgrade: row => { upgrades.set(row.path, row); return () => upgrades.delete(row.path) },
    } : name === 'connection' ? connection : undefined,
    effect: fn => {
      const off = fn()
      if (typeof off === 'function') disposers.push(off)
      return off
    },
    on: (event, fn) => {
      if (event === 'webserver/authorize') authorizeHooks.push(fn)
      return () => {}
    },
    inject() {},
    logger: { warn() {} },
  }

  let readCalls = 0
  registerTavernHttpRoutes({
    ctx,
    str: v => String(v ?? ''),
    runtimeGeneration: 'gen-023',
    runtimeReadiness: Promise.resolve({ ok: true }),
    performanceDiagnostics: { http() {} },
    sessionResources: { read: async cap => { readCalls++; return JSON.stringify({ cap }) } },
    dispatch: async (method, args) => ({ echoed: method, args }),
  })

  try {
    const versionRoute = registered.get('/version')
    const apiRoute = registered.get('/api/dsh-tavern')
    const wsRoute = upgrades.get(TAVERN_WS_RPC_PATH)
    assert.equal(versionRoute.auth, 'anonymous')
    assert.equal(wsRoute.auth, 'required')
    assert.equal(typeof apiRoute.auth, 'function')

    // DSH 0.2.3 passes WebAuthRequest where req.url is URL; test both URL and string inputs.
    assert.equal(apiRoute.auth({ method: 'GET', url: new URL('http://127.0.0.1/api/dsh-tavern/session-resource?cap=abc') }), 'anonymous')
    assert.equal(apiRoute.auth({ method: 'HEAD', url: new URL('http://127.0.0.1/api/dsh-tavern/vendor/runtime-assets/vue/vue.esm-browser.js') }), 'anonymous')
    assert.equal(apiRoute.auth({ method: 'GET', url: '/api/dsh-tavern/helper-history?cap=xyz' }), 'anonymous')
    assert.equal(apiRoute.auth({ method: 'POST', url: new URL('http://127.0.0.1/api/dsh-tavern/listCards') }), 'required')

    // Non-cookieFree route requires peer (on 0.2.3) or requestRejection (on 0.2.0-0.2.2)
    {
      const res = mockRes()
      await apiRoute.handler(fakeReq({ method: 'GET', url: '/api/dsh-tavern/runtime-generation' }), res, undefined)
      assert.equal(res.status, 503)
      assert.equal(res.body.toString('utf8'), 'service unavailable')
    }
    const peerCtrl = new AbortController()
    {
      const res = mockRes()
      await apiRoute.handler(
        fakeReq({ method: 'GET', url: '/api/dsh-tavern/runtime-generation' }),
        res,
        { principal: { kind: 'owner' }, signal: peerCtrl.signal },
      )
      assert.equal(res.status, 200)
      assert.deepEqual(JSON.parse(res.body.toString('utf8')), { ok: true, runtimeGeneration: 'gen-023' })
    }
    peerCtrl.abort()
    {
      const res = mockRes()
      await apiRoute.handler(
        fakeReq({ method: 'GET', url: '/api/dsh-tavern/runtime-generation' }),
        res,
        { principal: { kind: 'owner' }, signal: peerCtrl.signal },
      )
      assert.equal(res.status, 401)
      assert.equal(res.body.toString('utf8'), 'unauthorized')
    }

    // Sandboxed iframe (Origin: null, Sec-Fetch-Site: cross-site) is admitted via prepended webserver/authorize.
    assert.equal(authorizeHooks.length, 1)
    assert.deepEqual(
      authorizeHooks[0]({
        method: 'GET',
        url: new URL('http://tavern.local/api/dsh-tavern/session-resource?cap=tok'),
        headers: { host: 'tavern.local', origin: 'null', 'sec-fetch-site': 'cross-site' },
      }, 'anonymous'),
      { kind: 'allow' },
    )
    {
      const res = mockRes()
      await apiRoute.handler(
        fakeReq({
          method: 'GET',
          url: '/api/dsh-tavern/session-resource?cap=tok',
          headers: { host: 'tavern.local', origin: 'null', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        undefined,
      )
      assert.equal(readCalls, 1)
      assert.equal(res.status, 200)
      assert.deepEqual(JSON.parse(res.body.toString('utf8')), { cap: 'tok' })
    }
    // Malicious Origin is not admitted by webserver/authorize and is blocked (403); untrusted Host is denied (403).
    assert.equal(
      authorizeHooks[0]({
        method: 'GET',
        url: new URL('http://127.0.0.1:4000/api/dsh-tavern/session-resource?cap=tok'),
        headers: { host: '127.0.0.1:4000', origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' },
      }, 'anonymous'),
      undefined,
    )
    assert.deepEqual(
      authorizeHooks[0]({
        method: 'GET',
        url: new URL('http://evil.test/api/dsh-tavern/session-resource?cap=tok'),
        headers: { host: 'evil.test', origin: 'null', 'sec-fetch-site': 'cross-site' },
      }, 'anonymous'),
      { kind: 'deny', status: 403 },
    )
    // Required-auth routes are not bypassed by the anonymous sandbox authorize hook.
    assert.equal(
      authorizeHooks[0]({
        method: 'POST',
        url: new URL('http://127.0.0.1:4000/api/dsh-tavern/listCards'),
        headers: { host: '127.0.0.1:4000', origin: 'null', 'sec-fetch-site': 'cross-site' },
      }, 'required'),
      undefined,
    )

    // Sandboxed iframe GET /version (Origin: null, Sec-Fetch-Site: cross-site) is admitted for trusted Host and sends CORS header.
    assert.deepEqual(
      authorizeHooks[0]({
        method: 'GET',
        url: new URL('http://tavern.local/version'),
        headers: { host: 'tavern.local', origin: 'null', 'sec-fetch-site': 'cross-site' },
      }, 'anonymous'),
      { kind: 'allow' },
    )
    {
      const res = mockRes()
      await versionRoute.handler(
        fakeReq({
          method: 'GET',
          url: '/version',
          headers: { host: 'tavern.local', origin: 'null', 'sec-fetch-site': 'cross-site' },
        }),
        res,
      )
      assert.equal(res.status, 200)
      assert.equal(res.headers['Access-Control-Allow-Origin'], '*')
      assert.deepEqual(JSON.parse(res.body.toString('utf8')), { pkgVersion: '1.12.14' })
    }
    assert.equal(
      authorizeHooks[0]({
        method: 'GET',
        url: new URL('http://127.0.0.1:4000/version'),
        headers: { host: '127.0.0.1:4000', origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' },
      }, 'anonymous'),
      undefined,
    )
    assert.deepEqual(
      authorizeHooks[0]({
        method: 'GET',
        url: new URL('http://evil.test/version'),
        headers: { host: 'evil.test', origin: 'null', 'sec-fetch-site': 'cross-site' },
      }, 'anonymous'),
      { kind: 'deny', status: 403 },
    )

    // Legacy 0.2.0-0.2.2 host keeps requestRejection priority in handler.
    connection = { trustedHosts: [], requestRejection: () => 401 }
    {
      const res = mockRes()
      await apiRoute.handler(fakeReq({ method: 'GET', url: '/api/dsh-tavern/runtime-generation' }), res, undefined)
      assert.equal(res.status, 401)
    }
  } finally {
    for (const off of disposers.reverse()) off()
  }
})

test('ws-rpc.js: supports 0.2.3 peer admission, closes with 1008 on peer.signal abort, and rejects missing peer with 503', async t => {
  const peerCtrl = new AbortController()
  let activePeer = { principal: { kind: 'owner' }, signal: peerCtrl.signal }
  let connection = { trustedHosts: [] }
  const wsServer = createTavernWsRpcServer({
    ctx: { get: name => name === 'connection' ? connection : undefined },
    executeRpc: async ({ method }) => JSON.stringify({ ok: true, method }),
  })
  const server = createServer((req, res) => { res.writeHead(404); res.end() })
  server.on('upgrade', (req, socket, head) => wsServer.handleUpgrade(req, socket, head, activePeer))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    wsServer.close()
    await new Promise(resolve => server.close(() => resolve()))
  })
  const { port } = server.address()

  function rawUpgrade(peerToUse) {
    activePeer = peerToUse
    return new Promise((resolve, reject) => {
      const key = randomBytes(16).toString('base64')
      const sock = createConnection(port, '127.0.0.1', () => {
        sock.write(
          `GET ${TAVERN_WS_RPC_PATH} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          `Origin: http://127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        )
      })
      sock.on('error', reject)
      let buf = Buffer.alloc(0)
      const onData = chunk => {
        buf = Buffer.concat([buf, chunk])
        const end = buf.indexOf('\r\n\r\n')
        if (end >= 0) {
          sock.off('data', onData)
          resolve({ sock, headText: buf.subarray(0, end).toString('utf8'), rest: buf.subarray(end + 4) })
        }
      }
      sock.on('data', onData)
    })
  }

  // Missing peer + no requestRejection -> 503
  {
    const { sock, headText } = await rawUpgrade(undefined)
    assert.match(headText, /^HTTP\/1\.1 503 /)
    sock.destroy()
  }

  // Live peer upgrades to 101, then peer.signal abort sends WebSocket close frame 1008.
  {
    const { sock, headText, rest } = await rawUpgrade({ principal: { kind: 'owner' }, signal: peerCtrl.signal })
    assert.match(headText, /^HTTP\/1\.1 101 Switching Protocols/)
    const chunks = rest.length ? [rest] : []
    const closed = new Promise(resolve => {
      sock.on('data', chunk => chunks.push(chunk))
      sock.on('end', resolve)
      sock.on('close', resolve)
    })
    peerCtrl.abort()
    await closed
    const frames = Buffer.concat(chunks)
    assert.ok(frames.length >= 4)
    assert.equal(frames[0] & 0x0f, 0x08)
    const payloadLen = frames[1] & 0x7f
    const closePayload = frames.subarray(2, 2 + payloadLen)
    assert.equal(closePayload.readUInt16BE(0), 1008)
    sock.destroy()
  }

  // Legacy requestRejection still gates upgrade when present.
  connection = { trustedHosts: [], requestRejection: () => 401 }
  {
    const { sock, headText } = await rawUpgrade(undefined)
    assert.match(headText, /^HTTP\/1\.1 401 /)
    sock.destroy()
  }
})

test('clip-export-stage.js & dsh-tavern/index.js: support 0.2.3 peer admission and owner principal checks', async t => {
  const routes = new Map()
  const dir = mkdtempSync(join(tmpdir(), 'p0-routes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const mockCtx = {
    get: name => name === 'webServer' ? {
      register: row => { routes.set(row.path, row); return () => routes.delete(row.path) },
    } : name === 'connection' ? {} : undefined,
    effect: fn => fn(),
    logger: { debug() {}, warn() {} },
  }

  const clipExport = createStageClipExport({
    ctx: mockCtx,
    deps: {
      dataRoot: join(dir, 'profiles/tavern/data'),
      readSessionMap: async () => ({}),
      readChat: async () => null,
      readChatCard: async () => ({}),
      replyDisplayForChat: async () => ({}),
      readCardWorkspace: async () => null,
      paragraphSpeech: () => ({}),
    },
    stageDirector: { get: async () => null },
    modService: { readSourcePresentation: () => null, performanceKinds: () => [] },
    cardStageSwitch: async () => false,
    dialogueBubbles: { read: async () => ({}) },
    assetEngineSettings: { read: async () => ({}) },
    deploymentWork: [],
    call: async () => null,
  })
  t.after(() => clipExport.dispose())

  const clipRoute = routes.get(CLIP_FILE_ROUTE)
  assert.equal(clipRoute.auth, 'required')
  {
    const res = mockRes()
    await clipRoute.handler(fakeReq({ method: 'GET', url: CLIP_FILE_ROUTE + '?sessionId=s&jobId=j&file=a.mp4' }), res, undefined)
    assert.equal(res.status, 503)
    assert.equal(res.body.toString('utf8'), 'service unavailable')
  }
  const abortCtrl = new AbortController()
  {
    const res = mockRes()
    await clipRoute.handler(fakeReq({ method: 'GET', url: CLIP_FILE_ROUTE + '?sessionId=s&jobId=j&file=a.mp4' }), res, { principal: { kind: 'owner' }, signal: abortCtrl.signal })
    assert.equal(res.status, 404)
  }
  abortCtrl.abort()
  {
    const res = mockRes()
    await clipRoute.handler(fakeReq({ method: 'GET', url: CLIP_FILE_ROUTE + '?sessionId=s&jobId=j&file=a.mp4' }), res, { principal: { kind: 'owner' }, signal: abortCtrl.signal })
    assert.equal(res.status, 401)
    assert.equal(res.body.toString('utf8'), 'unauthorized')
  }

  routes.clear()
  applyProfileBridge({
    get: name => mockCtx.get(name),
    connection: {},
    webServer: { register: row => { routes.set(row.path, row); return () => routes.delete(row.path) } },
    effect: fn => fn(),
    logger: { debug() {}, warn() {} },
  })
  const expectedStaticPaths = [
    '/profile-bridge/logo.png',
    '/profile-bridge/achievement-medal.webp',
    '/profile-bridge/achievement-badges.webp',
    '/profile-bridge/achievement-paper.webp',
    '/profile-bridge/achievement-icons.webp',
    '/profile-bridge/achievement-art.css',
  ]
  for (const staticPath of expectedStaticPaths) {
    const staticRoute = routes.get(staticPath)
    assert.ok(staticRoute, `expected static route ${staticPath}`)
    assert.equal(staticRoute.kind, 'exact')
    assert.equal(staticRoute.auth, 'anonymous')
    const getRes = mockRes()
    staticRoute.handler(fakeReq({ method: 'GET', url: staticPath }), getRes)
    assert.equal(getRes.status, 200)
    const postRes = mockRes()
    staticRoute.handler(fakeReq({ method: 'POST', url: staticPath }), postRes)
    assert.equal(postRes.status, 405)
  }
  const pbRoute = routes.get('/profile-bridge')
  assert.equal(pbRoute.kind, 'prefix')
  assert.equal(pbRoute.auth, 'required')
  {
    const res = mockRes()
    await pbRoute.handler(fakeReq({ method: 'POST', url: '/profile-bridge/status', body: '{}' }), res, undefined)
    assert.equal(res.status, 503)
    assert.equal(res.body.toString('utf8'), 'service unavailable')
  }
  {
    const res = mockRes()
    await pbRoute.handler(fakeReq({ method: 'POST', url: '/profile-bridge/status', body: '{}' }), res, { principal: { kind: 'guest' }, signal: new AbortController().signal })
    assert.equal(res.status, 403)
    assert.equal(res.body.toString('utf8'), 'forbidden')
  }
  {
    const res = mockRes()
    await pbRoute.handler(
      fakeReq({ method: 'POST', url: '/profile-bridge/bad', body: JSON.stringify({ type: 'client-request', rpcId: '1', method: 'wrong', payload: {} }) }),
      res,
      { principal: { kind: 'owner' }, signal: new AbortController().signal },
    )
    assert.equal(res.status, 400)
  }

  // Admitted owner peer is trusted directly without re-running connection.authentication.authenticate.
  routes.clear()
  applyProfileBridge({
    get: name => name === 'connection.authentication'
      ? { authenticate: () => ({ rejection: 401 }) }
      : name === 'connection' ? { isTrustedRequest: () => false } : mockCtx.get(name),
    webServer: { register: row => { routes.set(row.path, row); return () => routes.delete(row.path) } },
    effect: fn => fn(),
    logger: { debug() {}, warn() {} },
  })
  {
    const res = mockRes()
    await routes.get('/profile-bridge').handler(
      fakeReq({ method: 'POST', url: '/profile-bridge/bad', body: '{}' }),
      res,
      { principal: { kind: 'owner' }, signal: new AbortController().signal },
    )
    assert.equal(res.status, 400)
  }

  // Context whose connection getter throws without inject falls back to loopback rule without returning 500.
  routes.clear()
  const throwingConnCtx = {
    get: name => {
      if (name === 'connection') throw new Error('cannot get property "connection" without inject')
      return mockCtx.get(name)
    },
    webServer: { register: row => { routes.set(row.path, row); return () => routes.delete(row.path) } },
    effect: fn => fn(),
    logger: { debug() {}, warn() {} },
  }
  Object.defineProperty(throwingConnCtx, 'connection', {
    get() { throw new Error('cannot get property "connection" without inject') },
  })
  applyProfileBridge(throwingConnCtx)
  const thrownPbRoute = routes.get('/profile-bridge')
  {
    const res = mockRes()
    await thrownPbRoute.handler(
      fakeReq({ method: 'POST', url: '/profile-bridge/bad', headers: { host: '127.0.0.1:4000' }, body: '{}' }),
      res,
      undefined,
    )
    assert.equal(res.status, 400)
  }
  {
    const res = mockRes()
    await thrownPbRoute.handler(
      fakeReq({ method: 'POST', url: '/profile-bridge/status', headers: { host: 'evil.test' }, body: '{}' }),
      res,
      undefined,
    )
    assert.equal(res.status, 403)
  }
})

test('0.3.0-rc.1: preset replacement and retirement preserve other indexed instructions and stored history', () => {
  const name = 'tavern:runtime-preset-front'
  const system = (texts, sections) => ({ role: 'system', content: texts.map(text => ({ type: 'text', text })), source: { kind: 'system-prompt', sections } })
  const initial = system(['A', 'notice', 'card'], [{ name, state: 'active', contentIndex: 0 }, { name: 'card', noticeIndex: [1], contentIndex: 2 }])
  const replaced = system(['B'], [{ name, state: 'active', contentIndex: 0 }])
  const retired = system(['no longer applies'], [{ name, state: 'retired', noticeIndex: [0] }])
  const card = system(['notice', 'card'], [{ name: 'card', noticeIndex: [0], contentIndex: 1 }])
  const input = { role: 'user', content: [{ type: 'text', text: 'A' }] }
  const history = [initial, input, replaced, retired]
  const original = structuredClone(history)
  assert.deepEqual(projectCurrentPresetFront(history.slice(0, 3)), [card, input, replaced])
  assert.deepEqual(projectCurrentPresetFront(history), [card, input])
  assert.deepEqual(history, original)
  const legacy = [system(['legacy'], [{ name, text: 'legacy' }]), input]
  assert.equal(projectCurrentPresetFront(legacy), legacy)
})

test('0.3.0-rc.1: generalized indexed system projection retires and deduplicates all mutable Tavern sections while preserving non-indexed system messages', () => {
  const system = (texts, sections, extra = {}) => ({ role: 'system', content: texts.map(text => ({ type: 'text', text })), source: { kind: 'system-prompt', sections, ...extra } })
  const plainSystem = { role: 'system', content: [{ type: 'text', text: 'plain historical system' }], source: { kind: 'plugin:dsh-tavern' } }
  const first = system(
    ['append-1', 'wb-1', 'plugin-1', 'host-core'],
    [
      { name: 'tavern:system-append', state: 'active', contentIndex: 0 },
      { name: 'tavern:constant-worldbook', state: 'active', contentIndex: 1 },
      { name: 'tavern-plugin:demo', state: 'active', contentIndex: 2 },
      { name: 'dsh:core', state: 'active', contentIndex: 3 },
    ],
  )
  const second = system(
    ['append-2', 'plugin retired', 'session-1'],
    [
      { name: 'tavern:system-append', state: 'active', contentIndex: 0 },
      { name: 'tavern-plugin:demo', state: 'retired', noticeIndex: [1] },
      { name: 'tavern:session-context', state: 'active', contentIndex: 2 },
    ],
  )
  const reset = system(
    ['wb-2'],
    [{ name: 'tavern:constant-worldbook', state: 'active', contentIndex: 0 }],
    { reset: true },
  )
  const user = { role: 'user', content: [{ type: 'text', text: 'hello' }] }
  // Without reset: append-1 and plugin-1 are dropped from first; plugin retired notice dropped from second; wb-1, host-core, append-2, session-1, plainSystem remain.
  const withoutReset = projectCurrentPresetFront([plainSystem, first, user, second])
  assert.equal(withoutReset[0], plainSystem)
  assert.deepEqual(withoutReset[1].source.sections.map(s => s.name), ['tavern:constant-worldbook', 'dsh:core'])
  assert.deepEqual(withoutReset[1].content.map(c => c.text), ['wb-1', 'host-core'])
  assert.equal(withoutReset[2], user)
  assert.deepEqual(withoutReset[3].source.sections.map(s => s.name), ['tavern:system-append', 'tavern:session-context'])
  assert.deepEqual(withoutReset[3].content.map(c => c.text), ['append-2', 'session-1'])
  // With reset: all earlier mutable Tavern sections are superseded, while host-core and plainSystem stay intact.
  const withReset = projectCurrentPresetFront([plainSystem, first, user, second, reset])
  assert.equal(withReset[0], plainSystem)
  assert.deepEqual(withReset[1].source.sections.map(s => s.name), ['dsh:core'])
  assert.deepEqual(withReset[1].content.map(c => c.text), ['host-core'])
  assert.equal(withReset[2], user)
  assert.equal(withReset[3], reset)
})

test('foreground request fixes a saved tail system append and preserves other blocks and their attribution', () => {
  const head = {
    role: 'system',
    content: ['Reset notice', 'Preset', 'Card update notice', 'Card', 'Append'].map(text => ({ type: 'text', text })),
    source: { kind: 'system-prompt', reset: true, sections: [
      { name: 'tavern:runtime-preset-front', order: 20, state: 'active', contentIndex: 1 },
      { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 3, noticeIndex: [2] },
      { name: 'tavern:system-append', order: 10, state: 'active', contentIndex: 4 },
    ] },
  }
  const input = { role: 'user', content: [{ type: 'text', text: 'Continue' }], source: { kind: 'user' } }
  const request = { sessionId: 'play', messages: [head, input] }
  const original = structuredClone(request)
  const strategy = createNativePlayOrchestrationStrategy({
    stagedRequests: new Map([['play', { scope: 'foreground', turn: 2, step: 1 }]])
  })
  const projected = strategy.projectRequest(request)
  assert.deepEqual(projected.messages[0].content.map(block => block.text), ['Reset notice', 'Append', 'Preset', 'Card update notice', 'Card'])
  assert.deepEqual(projected.messages[0].source, { ...head.source, sections: [
    { ...head.source.sections[2], contentIndex: 1 },
    { ...head.source.sections[0], contentIndex: 2 },
    { ...head.source.sections[1], contentIndex: 4, noticeIndex: [3] },
  ] })
  assert.deepEqual(projected.messages[1], input)
  assert.deepEqual(request, original)
})

test('foreground-orchestration-strategies & turn-lifecycle: 0.2.3 deduplicates front sections, assigns stable order, defers worldbook via session.append, and withdraws removed sections', async () => {
  const strategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story',
    filterMessages: messages => messages,
    resolvePreset: async () => ({
      front: { entries: [{ role: 'system', content: '预设前段一' }, { role: 'user', content: '预设前段二' }] },
    }),
    ensureSessionPrefix: async () => {},
    prepareTurn: async () => ({
      frame: {
        userInput: { projectedText: '输入' },
        source: {
          worldBook: { virtualWorldbook: { scope: 's' } },
          regenerationMaterials: { worldbookPrefix: '已准备好的常驻世界书' },
        },
      },
    }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }),
    recordFrame() {},
    visibleTools: async () => ['submit_story'],
    storyOutputToolCall: async () => true,
    controlledToolNames: new Set(['submit_story']),
    workspaceContext: () => '/res',
    cardPersonaText: () => '卡片性格',
    cardReferencePrompt: () => '参考资料说明',
  })

  // 1. Multiple front entries combine into one section name (satisfies 0.2.3 assertDistinctSections) and get stable numeric orders.
  const playAssembly = await strategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [{ name: 'submit_story' }] },
    {
      sessionId: 'play-1',
      chat: { mode: 'story' },
      fixedSystemSections: [
        { name: 'tavern:character-card', text: '卡片' },
        { name: 'tavern:variable-directory', text: '目录' },
      ],
    },
  )
  const playWithOrder = markTavernSectionsLiteral({
    ...playAssembly,
    sections: [
      { name: 'tavern:system-append', text: '追加' },
      ...playAssembly.sections,
      { name: 'tavern-plugin:demo:before', position: 'before', text: '插件前' },
      { name: 'tavern-plugin:demo:mid', text: '插件中' },
      { name: 'tavern-plugin:demo:last', position: 'last', text: '插件后' },
      { name: 'tavern:story-tool-submission-reminder', text: '提交提醒' },
    ],
  })
  assert.equal(playWithOrder.sections.filter(s => s.name === 'tavern:runtime-preset-front').length, 1)
  assert.equal(playWithOrder.sections.find(s => s.name === 'tavern:runtime-preset-front').text, '预设前段一\n\n预设前段二')
  const sortedPlay = [...playWithOrder.sections].sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  assert.deepEqual(sortedPlay.map(s => s.name), [
    'tavern:system-append',
    'tavern:runtime-preset-front',
    'tavern:character-card',
    'tavern:variable-directory',
    'tavern:story-tool-submission',
    'tavern-plugin:demo:before',
    'tavern-plugin:demo:mid',
    'tavern-plugin:demo:last',
    'tavern:story-tool-submission-reminder',
  ])
  for (const s of sortedPlay) {
    assert.equal(typeof s.order, 'number')
    assert.equal(s.interpolate, false, `${s.name} must set interpolate: false`)
  }

  // Toggling an optional section (removing variable-directory) preserves every other section's order number.
  const toggledOrder = new Map(sortedPlay.filter(s => s.name !== 'tavern:variable-directory').map(s => [s.name, s.order]))
  const playAssemblyNoDir = await strategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [{ name: 'submit_story' }] },
    { sessionId: 'play-1', chat: { mode: 'story' }, fixedSystemSections: [{ name: 'tavern:character-card', text: '卡片' }] },
  )
  for (const s of markTavernSectionsLiteral(playAssemblyNoDir).sections) {
    assert.equal(s.order, toggledOrder.get(s.name))
  }

  // Card mode places card reference sections after tavern:card-reference and before tavern:resource-workspace.
  const cardStrategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'card',
    filterMessages: messages => messages,
    visibleTools: async () => [],
    controlledToolNames: new Set(),
    workspaceContext: () => '/res',
    cardPersonaText: () => '卡片性格',
    cardReferencePrompt: () => '参考说明',
  })
  const cardAssembly = await cardStrategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [] },
    {
      sessionId: 'card-1',
      chat: { mode: 'card' },
      cwd: '/res',
      fixedSystemSections: [
        { name: 'tavern:user-preference', text: '偏好' },
        { name: 'tavern:constant-worldbook', text: '世界书' },
        { name: 'tavern:character-card', text: '角色' },
        { name: 'tavern:card-system-prompt', text: '提示' },
      ],
    },
  )
  const sortedCard = [...markTavernSectionsLiteral(cardAssembly).sections].sort((a, b) => a.order - b.order)
  assert.deepEqual(sortedCard.map(s => s.name), [
    'tavern:card-system',
    'tavern:card-reference',
    'tavern:character-card',
    'tavern:card-system-prompt',
    'tavern:constant-worldbook',
    'tavern:resource-workspace',
  ])

  // Deferred stageWorldbookSection intercepts 0.2.3 indexed system/message (including when skipped by admission),
  // injects content block + indexed section, and immediately restores session.append.
  const ac = new AbortController()
  const appended = []
  const session = {
    id: 'deferred-session',
    header: { version: 4 },
    surface: { nodes: [] },
    append(type, data, intent) { appended.push({ type, data, intent }) },
  }
  const origAppend = session.append
  const agent = { session }
  const deferredSection = { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false }
  strategy.stageWorldbookSection({ agent, signal: ac.signal }, deferredSection)
  await strategy.prepareStep({
    sessionId: 'play-1',
    payload: { agent, signal: ac.signal, turn: 1, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }] },
    decision: { kind: 'enter', messages: [] },
    chat: { mode: 'story' },
  })
  assert.match(deferredSection.text, /已准备好的常驻世界书/)
  session.append('turn/start', { turn: 1 })
  // Simulate 0.2.3 empty-text admission skip: system/message created without tavern:constant-worldbook section.
  session.append('system/message', {
    turn: 1,
    step: 1,
    message: {
      role: 'system',
      content: [{ type: 'text', text: '卡片' }],
      source: { kind: 'system-prompt', sections: [{ name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 }] },
    },
  }, { surfaceOp: 'append' })
  assert.equal(session.append, origAppend, 'session.append restores immediately after system/message')
  const sysEvent = appended.find(item => item.type === 'system/message')
  assert.equal(sysEvent.data.message.content.length, 2)
  assert.match(sysEvent.data.message.content[1].text, /已准备好的常驻世界书/)
  assert.deepEqual(sysEvent.data.message.source.sections[1], {
    name: VIRTUAL_WORLDBOOK_SECTION,
    order: 30,
    state: 'active',
    contentIndex: 1,
  })

  // Turn 2+ case: section admitted as `retired` with noticeIndex is reactivated and notice rewritten.
  const retiredAppended = []
  const retiredSession = {
    id: 'deferred-retired-session',
    header: { version: 4 },
    surface: { nodes: [] },
    append(type, data, intent) { retiredAppended.push({ type, data, intent }) },
  }
  const retiredOrigAppend = retiredSession.append
  const retiredAgent = { session: retiredSession }
  const retiredDeferred = { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false }
  strategy.stageWorldbookSection({ agent: retiredAgent, signal: ac.signal }, retiredDeferred)
  await strategy.prepareStep({
    sessionId: 'play-1',
    payload: { agent: retiredAgent, signal: ac.signal, turn: 2, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'hi2' }], source: { kind: 'user' } }] },
    decision: { kind: 'enter', messages: [] },
    chat: { mode: 'story' },
  })
  retiredSession.append('system/message', {
    turn: 2,
    step: 1,
    message: {
      role: 'system',
      content: [{ type: 'text', text: `The earlier instructions from ${VIRTUAL_WORLDBOOK_SECTION} no longer apply.` }],
      source: {
        kind: 'system-prompt',
        sections: [{ name: VIRTUAL_WORLDBOOK_SECTION, order: 30, state: 'retired', noticeIndex: [0] }],
      },
    },
  }, { surfaceOp: 'append' })
  assert.equal(retiredSession.append, retiredOrigAppend)
  const retiredSysEvent = retiredAppended.find(item => item.type === 'system/message')
  assert.equal(retiredSysEvent.data.message.content[0].text, `The following replaces the earlier instructions from ${VIRTUAL_WORLDBOOK_SECTION}.`)
  assert.match(retiredSysEvent.data.message.content[1].text, /已准备好的常驻世界书/)
  assert.deepEqual(retiredSysEvent.data.message.source.sections[0], {
    name: VIRTUAL_WORLDBOOK_SECTION,
    order: 30,
    state: 'active',
    noticeIndex: [0],
    contentIndex: 1,
  })

  // Turn without any system/message still restores session.append when assistant/message is appended.
  const noSysSession = {
    id: 'deferred-nosys-session',
    header: { version: 4 },
    surface: { nodes: [] },
    append() {},
  }
  const noSysOrigAppend = noSysSession.append
  const noSysAgent = { session: noSysSession }
  strategy.stageWorldbookSection({ agent: noSysAgent, signal: ac.signal }, { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false })
  await strategy.prepareStep({
    sessionId: 'play-1',
    payload: { agent: noSysAgent, signal: ac.signal, turn: 3, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'hi3' }], source: { kind: 'user' } }] },
    decision: { kind: 'enter', messages: [] },
    chat: { mode: 'story' },
  })
  assert.notEqual(noSysSession.append, noSysOrigAppend)
  noSysSession.append('assistant/message', { turn: 3, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } })
  assert.equal(noSysSession.append, noSysOrigAppend)

  // Envelope projectRequest preserves existing indexed tavern:runtime-preset-front section instead of overwriting with legacy shape.
  const envelopeStrategy = createNativePlayOrchestrationStrategy({
    modeFor: async () => 'story',
    filterMessages: messages => messages,
    resolvePreset: async () => ({
      front: { entries: [{ role: 'system', content: '预设前段正文' }] },
    }),
    ensureSessionPrefix: async () => {},
    prepareTurn: async () => ({
      frame: { userInput: { projectedText: '输入' }, source: {} },
    }),
    appendFrame: ({ messages }) => ({ messages, receipt: {} }),
    recordFrame() {},
    visibleTools: async () => ['submit_story', 'recall_story_context'],
    storyOutputToolCall: async () => true,
    historyToolCall: async () => true,
    historyLayout: async () => 'envelope',
    controlledToolNames: new Set(['submit_story', 'recall_story_context']),
  })
  await envelopeStrategy.assembleSystemPrompt(
    { sections: [], contexts: [], tools: [{ name: 'submit_story' }, { name: 'recall_story_context' }] },
    { sessionId: 'env-1', chat: { mode: 'story' }, fixedSystemSections: [] },
  )
  await envelopeStrategy.prepareStep({
    sessionId: 'env-1',
    payload: { agent: {}, turn: 1, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: '输入' }], source: { kind: 'user' } }] },
    decision: { kind: 'enter', messages: [] },
    chat: { mode: 'story' },
  })
  const indexedReqMsg = {
    role: 'system',
    content: [{ type: 'text', text: '预设前段正文' }],
    source: { kind: 'system-prompt', sections: [{ name: 'tavern:runtime-preset-front', order: 20, state: 'active', contentIndex: 0 }] },
  }
  const envReq = envelopeStrategy.projectRequest({
    sessionId: 'env-1',
    tools: [{ name: 'submit_story' }, { name: 'recall_story_context' }],
    messages: [indexedReqMsg, { role: 'user', content: [{ type: 'text', text: '输入' }], source: { kind: 'user' } }],
  })
  assert.deepEqual(envReq.messages[0].source.sections, [{ name: 'tavern:runtime-preset-front', order: 20, state: 'active', contentIndex: 0 }])

  // Turn lifecycle withdraws committed indexed sections that dropped out of the current assembly.
  const listeners = new Map()
  let prefixContext = ''
  registerTurnLifecycleHooks({
    ctx: { on(name, fn) { listeners.set(name, fn) } },
    foregroundStrategies: {
      async assembleSystemPrompt(assembly) {
        return { ...assembly, sections: [{ name: 'tavern:character-card', text: '卡片' }] }
      },
      stageWorldbookSection() {},
    },
    backgroundAgentRunner: { owns: () => false },
    hookChatForSession: async () => ({ mode: 'story', worldbookStrategy: 'native-skills', messages: [] }),
    foregroundHandoff: { awaitOpening: async () => {} },
    readChatCard: async () => ({}),
    turnOrchestrator: { modeFor: async () => 'story' },
    ensureNativeSystemPrefix: async () => {},
    publishResourceWorkspace: async () => null,
    runtimePrompt: () => '',
    sessionStore: {},
    nativeWorldBookTemplateContext: async () => ({ prefixContext }),
    storyOutputToolCall: async () => false,
  })
  const assembleListener = listeners.get('system-prompt/assemble')
  const sessionWithHistory = {
    id: 'withdraw-session',
    snapshotEvents: () => [
      {
        type: 'system/message',
        data: {
          message: {
            role: 'system',
            content: [
              { type: 'text', text: '卡片' },
              { type: 'text', text: '<lorebook_constant>\n旧世界书\n</lorebook_constant>' },
            ],
            source: {
              kind: 'system-prompt',
              sections: [
                { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 },
                { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, state: 'active', contentIndex: 1 },
              ],
            },
          },
        },
      },
    ],
  }
  const nextAssembly = await assembleListener(null, { agent: { session: sessionWithHistory } }, async () => ({ sections: [], tools: [] }))
  const withdrawn = nextAssembly.sections.find(s => s.name === VIRTUAL_WORLDBOOK_SECTION)
  assert.deepEqual(withdrawn, { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false })

  // Compaction rebuild skips empty addition-clearing replace writes and injects deferred worldbook into final reset:true head.
  const rebuildAppended = []
  const rebuildSession = {
    id: 'deferred-rebuild-session',
    header: { version: 4 },
    surface: { nodes: [] },
    append(type, data, intent) { rebuildAppended.push({ type, data, intent }) },
  }
  const rebuildOrigAppend = rebuildSession.append
  const rebuildAgent = { session: rebuildSession }
  strategy.stageWorldbookSection({ agent: rebuildAgent, signal: ac.signal }, { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false })
  await strategy.prepareStep({
    sessionId: 'play-1',
    payload: { agent: rebuildAgent, signal: ac.signal, turn: 4, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'hi4' }], source: { kind: 'user' } }] },
    decision: { kind: 'enter', messages: [] },
    chat: { mode: 'story' },
  })
  rebuildSession.append('system/message', {
    turn: 4,
    step: 1,
    message: {
      id: 'add-clear',
      role: 'system',
      content: [],
      source: { kind: 'system-prompt', sections: [] },
    },
  }, { surfaceOp: { op: 'replace', startSeq: 5, endSeq: 5 }, sourceEventSeqs: [5] })
  assert.notEqual(rebuildSession.append, rebuildOrigAppend, 'wrapper must stay armed past addition-clearing write')
  assert.deepEqual(rebuildAppended[0].data.message.content, [])
  assert.deepEqual(rebuildAppended[0].data.message.source.sections, [])

  rebuildSession.append('system/message', {
    turn: 4,
    step: 1,
    message: {
      id: 'head-rebuild',
      role: 'system',
      content: [{ type: 'text', text: '卡片' }],
      source: {
        kind: 'system-prompt',
        reset: true,
        sections: [{ name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 }],
      },
    },
  }, { surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, sourceEventSeqs: [1] })
  assert.equal(rebuildSession.append, rebuildOrigAppend, 'wrapper restores after reset:true head rebuild')
  assert.equal(rebuildAppended[1].data.message.content.length, 2)
  assert.match(rebuildAppended[1].data.message.content[1].text, /已准备好的常驻世界书/)
  assert.deepEqual(rebuildAppended[1].data.message.source.sections[1], {
    name: VIRTUAL_WORLDBOOK_SECTION,
    order: 30,
    state: 'active',
    contentIndex: 1,
  })

  // Compaction summary clears prior committed indexed sections in turn-lifecycle so dropped sections are not withdrawn.
  const sessionAfterCompaction = {
    id: 'compaction-session',
    snapshotEvents: () => [
      ...sessionWithHistory.snapshotEvents(),
      { type: 'compaction/summary', data: { summary: 'compact' } },
    ],
  }
  const compactAssembly = await assembleListener(null, { agent: { session: sessionAfterCompaction } }, async () => ({ sections: [], tools: [] }))
  assert.equal(compactAssembly.sections.find(s => s.name === VIRTUAL_WORLDBOOK_SECTION), undefined)

  // Empty-text withdrawal sections recorded via recordSystemSections are safely ignored by buildSystemSectionSpans.
  strategy.recordSystemSections('span-withdraw-test', [
    { name: 'tavern:character-card', order: 60, text: '卡片正文', interpolate: false },
    { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false },
    { name: 'tavern:story-tool-submission', order: 150, text: '', state: 'retired' },
  ])
  assert.deepEqual(strategy.systemSectionsFor('span-withdraw-test', '卡片正文'), [
    { name: 'tavern:character-card', start: 0, end: 4 },
  ])

  // Turn 2+ unchanged deferred worldbook suppresses single-section retired system/message and strips worldbook from multi-section updates.
  const committedBody = '<lorebook_constant>\n已准备好的常驻世界书\n</lorebook_constant>'
  const makeCommittedWorldbookHistory = text => ([
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'step/start', data: { turn: 1, step: 1 } },
    {
      type: 'system/message',
      data: {
        turn: 1,
        step: 1,
        message: {
          role: 'system',
          content: [{ type: 'text', text: '卡片' }, { type: 'text', text }],
          source: {
            kind: 'system-prompt',
            sections: [
              { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 },
              { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, state: 'active', contentIndex: 1 },
            ],
          },
        },
      },
    },
    { type: 'step/end', data: { turn: 1, step: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'step/start', data: { turn: 2, step: 1 } },
  ])

  {
    const sameEvents = makeCommittedWorldbookHistory(committedBody)
    const sameAppended = []
    const sameSession = {
      id: 'deferred-unchanged-single',
      header: { version: 4 },
      surface: { nodes: [] },
      snapshotEvents: () => sameEvents,
      append(type, data, intent) { sameAppended.push({ type, data, intent }) },
    }
    const sameOrigAppend = sameSession.append
    const sameAgent = { session: sameSession }
    strategy.stageWorldbookSection({ agent: sameAgent, signal: ac.signal }, { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false })
    await strategy.prepareStep({
      sessionId: 'play-1',
      payload: { agent: sameAgent, signal: ac.signal, turn: 2, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'same' }], source: { kind: 'user' } }] },
      decision: { kind: 'enter', messages: [] },
      chat: { mode: 'story' },
    })
    sameSession.append('system/message', {
      turn: 2,
      step: 1,
      message: {
        role: 'system',
        content: [{ type: 'text', text: `The earlier instructions from ${VIRTUAL_WORLDBOOK_SECTION} no longer apply.` }],
        source: { kind: 'system-prompt', sections: [{ name: VIRTUAL_WORLDBOOK_SECTION, order: 30, state: 'retired', noticeIndex: [0] }] },
      },
    }, { surfaceOp: 'append' })
    assert.equal(sameSession.append, sameOrigAppend)
    assert.equal(sameAppended.length, 0, 'unchanged single-section worldbook retirement must be suppressed')
  }

  {
    const mixedEvents = makeCommittedWorldbookHistory(committedBody)
    const mixedAppended = []
    const mixedSession = {
      id: 'deferred-unchanged-mixed',
      header: { version: 4 },
      surface: { nodes: [] },
      snapshotEvents: () => mixedEvents,
      append(type, data, intent) { mixedAppended.push({ type, data, intent }) },
    }
    const mixedAgent = { session: mixedSession }
    strategy.stageWorldbookSection({ agent: mixedAgent, signal: ac.signal }, { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false })
    await strategy.prepareStep({
      sessionId: 'play-1',
      payload: { agent: mixedAgent, signal: ac.signal, turn: 2, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'mixed' }], source: { kind: 'user' } }] },
      decision: { kind: 'enter', messages: [] },
      chat: { mode: 'story' },
    })
    mixedSession.append('system/message', {
      turn: 2,
      step: 1,
      message: {
        role: 'system',
        content: [
          { type: 'text', text: 'The following replaces the earlier instructions from tavern:system-append.' },
          { type: 'text', text: '新追加指令' },
          { type: 'text', text: `The earlier instructions from ${VIRTUAL_WORLDBOOK_SECTION} no longer apply.` },
          { type: 'text', text: '候选规则' },
        ],
        source: {
          kind: 'system-prompt',
          sections: [
            { name: 'tavern:system-append', order: 10, state: 'active', noticeIndex: [0], contentIndex: 1 },
            { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, state: 'retired', noticeIndex: [2] },
            { name: 'tavern:foreground-candidates', order: 180, state: 'active', contentIndex: 3 },
          ],
        },
      },
    }, { surfaceOp: 'append' })
    assert.equal(mixedAppended.length, 1)
    assert.deepEqual(mixedAppended[0].data.message.content, [
      { type: 'text', text: 'The following replaces the earlier instructions from tavern:system-append.' },
      { type: 'text', text: '新追加指令' },
      { type: 'text', text: '候选规则' },
    ])
    assert.deepEqual(mixedAppended[0].data.message.source.sections, [
      { name: 'tavern:system-append', order: 10, state: 'active', noticeIndex: [0], contentIndex: 1 },
      { name: 'tavern:foreground-candidates', order: 180, state: 'active', contentIndex: 2 },
    ])
  }

  // Turn 2+ empty/uncommitted -> non-empty worldbook synthesizes incremental system/message before user/message when host emitted none,
  // while legacy non-indexed (0.2.2) sessions do not synthesize indexed system/message writes.
  {
    const uncommittedEvents = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'step/start', data: { turn: 1, step: 1 } },
      {
        type: 'system/message',
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'system',
            content: [{ type: 'text', text: '卡片' }],
            source: { kind: 'system-prompt', sections: [{ name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 }] },
          },
        },
      },
      { type: 'step/end', data: { turn: 1, step: 1 } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'turn/start', data: { turn: 2 } },
      { type: 'step/start', data: { turn: 2, step: 1 } },
    ]
    const synthAppended = []
    const synthSession = {
      id: 'deferred-synth-user',
      header: { version: 4 },
      surface: { nodes: [] },
      snapshotEvents: () => uncommittedEvents,
      append(type, data, intent) { synthAppended.push({ type, data, intent }) },
    }
    const synthOrigAppend = synthSession.append
    const synthAgent = { session: synthSession }
    strategy.stageWorldbookSection({ agent: synthAgent, signal: ac.signal }, { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false })
    await strategy.prepareStep({
      sessionId: 'play-1',
      payload: { agent: synthAgent, signal: ac.signal, turn: 2, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'turn2' }], source: { kind: 'user' } }] },
      decision: { kind: 'enter', messages: [] },
      chat: { mode: 'story' },
    })
    synthSession.append('user/message', { turn: 2, step: 1, message: { role: 'user', content: [{ type: 'text', text: 'turn2' }] } }, { surfaceOp: 'append' })
    assert.equal(synthSession.append, synthOrigAppend)
    assert.deepEqual(synthAppended.map(item => item.type), ['system/message', 'user/message'])
    assert.equal(synthAppended[0].data.turn, 2)
    assert.equal(synthAppended[0].data.step, 1)
    assert.deepEqual(synthAppended[0].data.message.content, [{ type: 'text', text: committedBody }])
    assert.deepEqual(synthAppended[0].data.message.source, {
      kind: 'system-prompt',
      sections: [{ name: VIRTUAL_WORLDBOOK_SECTION, order: 30, state: 'active', contentIndex: 0 }],
    })

    const legacyAppended = []
    const legacySession = {
      id: 'deferred-legacy-022',
      header: { version: 4 },
      surface: { nodes: [] },
      snapshotEvents: () => [
        {
          type: 'system/message',
          data: {
            turn: 1,
            step: 1,
            message: {
              role: 'system',
              content: [{ type: 'text', text: '卡片' }],
              source: { kind: 'system-prompt', sections: [{ name: 'tavern:character-card', text: '卡片' }] },
            },
          },
        },
      ],
      append(type, data, intent) { legacyAppended.push({ type, data, intent }) },
    }
    const legacyAgent = { session: legacySession }
    strategy.stageWorldbookSection({ agent: legacyAgent, signal: ac.signal }, { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, text: '', interpolate: false })
    await strategy.prepareStep({
      sessionId: 'play-1',
      payload: { agent: legacyAgent, signal: ac.signal, turn: 2, step: 1, messages: [{ role: 'user', content: [{ type: 'text', text: 'turn2' }], source: { kind: 'user' } }] },
      decision: { kind: 'enter', messages: [] },
      chat: { mode: 'story' },
    })
    legacySession.append('user/message', { turn: 2, step: 1, message: { role: 'user', content: [{ type: 'text', text: 'turn2' }] } })
    assert.deepEqual(legacyAppended.map(item => item.type), ['user/message'])
  }

  // Turn lifecycle clears prior committed indexed sections if an unindexed system/message (source.sections === undefined) is logged,
  // and assigns order: 300 + interpolate: false to tavern:plugin-body-generation-reminder after tavern-plugin:* sections.
  {
    const sessionAfterPlaceholder = {
      id: 'placeholder-reset-session',
      snapshotEvents: () => [
        ...sessionWithHistory.snapshotEvents(),
        { type: 'system/message', data: { message: { role: 'system', content: [], source: { kind: 'system-prompt' } } } },
      ],
    }
    const placeholderAssembly = await assembleListener(null, { agent: { session: sessionAfterPlaceholder } }, async () => ({ sections: [], tools: [] }))
    assert.equal(placeholderAssembly.sections.find(s => s.name === VIRTUAL_WORLDBOOK_SECTION), undefined)

    const pluginBodyListeners = new Map()
    registerTurnLifecycleHooks({
      ctx: { on(name, fn) { pluginBodyListeners.set(name, fn) } },
      foregroundStrategies: {
        async assembleSystemPrompt(assembly) {
          return {
            ...assembly,
            sections: [
              { name: 'tavern:character-card', order: 60, text: '卡片' },
              { name: 'tavern:plugin-body-generation', order: 140, text: '正文生成契约' },
              { name: 'tavern:foreground-candidates', order: 180, text: '候选规则' },
            ],
          }
        },
        stageWorldbookSection() {},
      },
      pluginPromptSections: async () => [
        { name: 'tavern-plugin:ext:mid', text: '插件 {{user}}' },
        { name: 'tavern-plugin:ext:last', position: 'last', text: '末尾插件 {{char}}' },
      ],
      backgroundAgentRunner: { owns: () => false },
      hookChatForSession: async () => ({ mode: 'story', worldbookStrategy: 'native-skills', messages: [] }),
      foregroundHandoff: { awaitOpening: async () => {} },
      readChatCard: async () => ({}),
      turnOrchestrator: { modeFor: async () => 'story' },
      ensureNativeSystemPrefix: async () => {},
      publishResourceWorkspace: async () => null,
      runtimePrompt: () => '',
      sessionStore: {},
      nativeWorldBookTemplateContext: async () => ({ prefixContext: '' }),
      storyOutputToolCall: async () => false,
    })
    const pluginResult = await pluginBodyListeners.get('system-prompt/assemble')(
      null,
      { agent: { session: { id: 'plugin-order-session', snapshotEvents: () => [] } } },
      async () => ({ sections: [], tools: [] }),
    )
    const sortedPluginResult = [...pluginResult.sections].sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    assert.deepEqual(sortedPluginResult.map(s => [s.name, s.order, s.interpolate]), [
      ['tavern:character-card', 60, false],
      ['tavern:plugin-body-generation', 140, false],
      ['tavern:foreground-candidates', 180, false],
      ['tavern-plugin:ext:mid', 200, false],
      ['tavern-plugin:ext:last', 210, false],
      ['tavern:plugin-body-generation-reminder', 300, false],
    ])
  }
})

test('turn-lifecycle.js: writingPreparation (pureWriter) early return withdraws previously committed indexed tavern sections', async () => {
  const listeners = new Map()
  const pureStrategy = createNativePlayOrchestrationStrategy({})
  registerTurnLifecycleHooks({
    ctx: { on(name, fn) { listeners.set(name, fn) } },
    foregroundStrategies: pureStrategy,
    backgroundAgentRunner: { owns: () => false },
    hookChatForSession: async () => ({ mode: 'story', worldbookStrategy: 'native-skills', messages: [] }),
    foregroundHandoff: { awaitOpening: async () => {} },
    turnOrchestrator: { modeFor: async () => 'story' },
    ensureNativeSystemPrefix: async () => {},
    sessionStore: {},
    writingPreparation: { forGame: async id => id === 'pure-withdraw-session' ? { id: 'wp', keepSubmitStory: true } : null },
  })
  const assembleListener = listeners.get('system-prompt/assemble')
  const pureSession = {
    id: 'pure-withdraw-session',
    snapshotEvents: () => [
      {
        type: 'user/message',
        data: {
          id: 'tavern-session-prefix:pure-withdraw-session',
          role: 'user',
          content: [],
          source: {
            kind: 'plugin:dsh-tavern',
            form: 'snapshot',
            sections: [
              { name: 'tavern:character-card', text: '<character_card>\n卡片\n</character_card>' },
              { name: 'tavern:card-system-prompt', text: '<card_system>\n卡片系统\n</card_system>' },
              { name: VIRTUAL_WORLDBOOK_SECTION, text: '<lorebook_constant>\n世界书\n</lorebook_constant>' },
            ],
          },
        },
      },
      {
        type: 'system/message',
        data: {
          message: {
            role: 'system',
            content: [
              { type: 'text', text: 'host persona' },
              { type: 'text', text: '预设前段' },
              { type: 'text', text: '<lorebook_constant>\n世界书\n</lorebook_constant>' },
              { type: 'text', text: '<character_card>\n卡片\n</character_card>' },
              { type: 'text', text: '<card_system>\n卡片系统\n</card_system>' },
              { type: 'text', text: '提交规则' },
              { type: 'text', text: '插件段' },
              { type: 'text', text: 'The earlier instructions from tavern:foreground-candidates no longer apply.' },
            ],
            source: {
              kind: 'system-prompt',
              sections: [
                { name: 'deployment:persona-prefix', order: 0, state: 'active', contentIndex: 0 },
                { name: 'tavern:runtime-preset-front', order: 20, state: 'active', contentIndex: 1 },
                { name: VIRTUAL_WORLDBOOK_SECTION, order: 30, state: 'active', contentIndex: 2 },
                { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 3 },
                { name: 'tavern:card-system-prompt', order: 70, state: 'active', contentIndex: 4 },
                { name: 'tavern:story-tool-submission', order: 150, state: 'active', contentIndex: 5 },
                { name: 'tavern-plugin:demo:mid', order: 200, state: 'active', contentIndex: 6 },
                { name: 'tavern:foreground-candidates', order: 180, state: 'retired', noticeIndex: [7] },
              ],
            },
          },
        },
      },
    ],
  }
  const result = await assembleListener(
    null,
    { agent: { session: pureSession } },
    async () => ({ sections: [], tools: [{ name: 'submit_story' }, { name: 'bash' }] }),
  )
  assert.deepEqual(result.tools.map(t => t.name), ['submit_story'])
  assert.equal(result.sections.find(s => s.name === 'tavern:character-card')?.text, '<character_card>\n卡片\n</character_card>')
  assert.equal(result.sections.find(s => s.name === VIRTUAL_WORLDBOOK_SECTION)?.text, '<lorebook_constant>\n世界书\n</lorebook_constant>')
  assert.deepEqual(result.sections.find(s => s.name === 'tavern:runtime-preset-front'), {
    name: 'tavern:runtime-preset-front', order: 20, text: '', interpolate: false,
  })
  assert.deepEqual(result.sections.find(s => s.name === 'tavern:card-system-prompt'), {
    name: 'tavern:card-system-prompt', order: 70, text: '<card_system>\n卡片系统\n</card_system>', interpolate: false,
  })
  assert.deepEqual(result.sections.find(s => s.name === 'tavern:story-tool-submission'), {
    name: 'tavern:story-tool-submission', order: 150, text: '', interpolate: false,
  })
  assert.deepEqual(result.sections.find(s => s.name === 'tavern-plugin:demo:mid'), {
    name: 'tavern-plugin:demo:mid', order: 200, text: '', interpolate: false,
  })
  assert.equal(result.sections.find(s => s.name === 'deployment:persona-prefix'), undefined)
  assert.equal(result.sections.find(s => s.name === 'tavern:foreground-candidates'), undefined)
})

function stripWhere(selector) {
  let out = '', i = 0
  while (i < selector.length) {
    if (selector.startsWith(':where(', i)) {
      let depth = 1
      i += 7
      while (i < selector.length && depth > 0) {
        if (selector[i] === '(') depth++
        else if (selector[i] === ')') depth--
        i++
      }
      continue
    }
    out += selector[i++]
  }
  return out
}

function cssSpecificity(selector) {
  // Count (id, class/attr/non-zero-pseudo, type) while honoring zero-specificity :where(...) and nested :not(...) / :is(...) / :has(...).
  let s = stripWhere(selector.trim())
  s = s.replace(/:(?:is|not|has)\(/g, ' ').replace(/[()]/g, ' ').replace(/::?[a-zA-Z-]+/g, ' ')
  const ids = (s.match(/#[a-zA-Z_-][\w-]*/g) || []).length
  s = s.replace(/#[a-zA-Z_-][\w-]*/g, ' ')
  const attrsAndClasses = (s.match(/\[[^\]]+\]|\.[a-zA-Z_-][\w-]*/g) || []).length
  s = s.replace(/\[[^\]]+\]|\.[a-zA-Z_-][\w-]*/g, ' ')
  const types = (s.match(/\b[a-zA-Z][a-zA-Z0-9-]*\b/g) || []).length
  return [ids, attrsAndClasses, types]
}

function compareSpecificity(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

test('DSH 0.2.3-alpha.3 dual-compat CSS rules support [data-slot-item] wrappers and preserve theme.css overrides', () => {
  const tavernCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')

  assert.equal(tavernCss.includes(':is(>'), false, 'tavern.css must not use invalid :is(> ...) combinator syntax')
  assert.equal(themeCss.includes(':is(>'), false, 'theme.css must not use invalid :is(> ...) combinator syntax')

  // conversation.chat.assistant-actions hide rule: matches direct children, non-approved [data-slot-item] wrappers, and unapproved Fragment siblings.
  const assistantHideMatch = tavernCss.match(/([\s\S]*?)\{\s*display:\s*none\s*!important;\s*\}/g)
    ?.find(block => block.includes('[data-slot="conversation.chat.assistant-actions"]') && block.includes('.dsh-tavern-message-fork'))
  assert.ok(assistantHideMatch, 'assistant-actions hide rule exists in tavern.css')
  assert.ok(assistantHideMatch.includes(':not([data-slot-item]):not(.dsh-tavern-message-fork):not(.dsh-tavern-illustration-instructions)'))
  assert.ok(assistantHideMatch.includes('[data-slot-item]:not(:has(> :is(.dsh-tavern-message-fork, .dsh-tavern-illustration-instructions, .dsh-fork-turn-actions)))'))
  assert.ok(assistantHideMatch.includes('> :where([data-slot-item]) > :where(:not(.dsh-tavern-message-fork):not(.dsh-tavern-illustration-instructions))'))

  const hideSelectorList = assistantHideMatch.slice(0, assistantHideMatch.indexOf('{')).trim().split(/,\s*\n/)
  assert.equal(hideSelectorList.length, 3, 'assistant-actions hide rule has all 3 dual-compat branches')

  const themeForkMatch = themeCss.match(/([^{}\n]*\[data-slot="conversation\.chat\.assistant-actions"\][^{}]*)\{\s*display:\s*inline-flex\s*!important;\s*\}/)
  assert.ok(themeForkMatch, 'theme.css preserves .dsh-fork-turn-actions inline-flex rule')
  const themeSelectors = themeForkMatch[1].split(',').map(s => s.trim()).filter(Boolean)
  assert.ok(themeSelectors.some(s => s.endsWith('[data-slot="conversation.chat.assistant-actions"] > .dsh-fork-turn-actions')))
  assert.ok(themeSelectors.some(s => s.endsWith('[data-slot="conversation.chat.assistant-actions"] > [data-slot-item] > .dsh-fork-turn-actions')))

  for (const hideSel of hideSelectorList) {
    const hideSpec = cssSpecificity(hideSel)
    for (const themeSel of themeSelectors) {
      assert.ok(compareSpecificity(hideSpec, cssSpecificity(themeSel)) < 0, `${hideSel} (${hideSpec}) must stay below ${themeSel} (${cssSpecificity(themeSel)})`)
    }
  }

  // illustration-instructions row expansion & header utilities dual-compat selectors.
  assert.ok(tavernCss.includes('[data-slot="conversation.chat.assistant-actions"]:has(> .dsh-tavern-illustration-instructions, > [data-slot-item] > .dsh-tavern-illustration-instructions)'))
  assert.ok(tavernCss.includes('[class*="_actions"]:has([data-slot="conversation.chat.assistant-actions"] > .dsh-tavern-illustration-instructions, [data-slot="conversation.chat.assistant-actions"] > [data-slot-item] > .dsh-tavern-illustration-instructions)'))
  assert.ok(tavernCss.includes('[data-slot="conversation.session.header.utilities"]:has(> .dsh-tavern-header-items, > [data-slot-item] > .dsh-tavern-header-items)'))

  // conversation.session.header.utilities mobile 3-branch hiding + display: contents wrapper rule.
  assert.ok(tavernCss.includes('[data-slot="conversation.session.header.utilities"]:has(.dsh-tavern-export-menu) > [data-slot-item]:has(> :is(.dsh-tavern-header-settings, .dsh-tavern-export-menu, .dsh-tavern-header-items, .fork-gal-toggle)) { display: contents; }'))
  assert.ok(tavernCss.includes('[data-slot="conversation.session.header.utilities"]:has(.dsh-tavern-export-menu) > :not([data-slot-item]):not(.dsh-tavern-header-settings):not(.dsh-tavern-export-menu):not(.dsh-tavern-header-items):not(.fork-gal-toggle),'))
  assert.ok(tavernCss.includes('[data-slot="conversation.session.header.utilities"]:has(.dsh-tavern-export-menu) > [data-slot-item]:not(:has(> :is(.dsh-tavern-header-settings, .dsh-tavern-export-menu, .dsh-tavern-header-items, .fork-gal-toggle))),'))
  assert.ok(tavernCss.includes('[data-slot="conversation.session.header.utilities"]:has(.dsh-tavern-export-menu) > [data-slot-item] > :not(.dsh-tavern-header-settings):not(.dsh-tavern-export-menu):not(.dsh-tavern-header-items):not(.fork-gal-toggle) { display: none !important; }'))

  // theme.css play-mode header controls allow direct children and [data-slot-item] wrappers.
  assert.ok(themeCss.includes('[data-slot="conversation.session.header.actions"] > .dsh-tavern-play-fullscreen,'))
  assert.ok(themeCss.includes('[data-slot="conversation.session.header.actions"] > [data-slot-item] > .dsh-tavern-play-fullscreen,'))
  assert.ok(themeCss.includes('[data-slot="conversation.session.header.utilities"] > :is(.fork-gal-toggle, .dsh-card-stage-toggle, .fork-bgm-chip),'))
  assert.ok(themeCss.includes('[data-slot="conversation.session.header.utilities"] > [data-slot-item] > :is(.fork-gal-toggle, .dsh-card-stage-toggle, .fork-bgm-chip),'))

  // DSH 0.2.3-alpha.3+ compiles CSS Modules as `<hash>_markdown` (e.g. `G5Nw3G_markdown`, `yX2x5q_markdown`, no trailing underscore):
  // ensure `[class*="_markdown"]` is used everywhere so both legacy `_markdown_<hash>` and 0.2.3-alpha.4 `G5Nw3G_markdown` match.
  const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
  const clientJs = readFileSync(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  assert.equal(tavernCss.includes('_markdown_'), false, 'tavern.css must not depend on trailing underscore _markdown_')
  assert.equal(themeCss.includes('_markdown_'), false, 'theme.css must not depend on trailing underscore _markdown_')
  assert.equal(paperCss.includes('_markdown_'), false, 'paper.css must not depend on trailing underscore _markdown_')
  assert.equal(clientJs.includes('_markdown_'), false, 'built client.js must not embed stale _markdown_ selector')
  assert.ok(tavernCss.includes('[class*="_markdown"]'))
  assert.ok(paperCss.includes('.dsh-tavern-assistant [class*="_markdown"]'))
  assert.match(clientJs, /\[class\*=["']?_markdown["']?\]/)
  const matchesAttrSubstring = (className, needle) => className.includes(needle)
  for (const sampleClass of ['G5Nw3G_markdown', 'yX2x5q_markdown', 'AssistantMarkdown_markdown_9a2f1c']) {
    assert.equal(matchesAttrSubstring(sampleClass, '_markdown'), true, `[class*="_markdown"] must match ${sampleClass}`)
  }
  assert.equal(matchesAttrSubstring('G5Nw3G_markdown', '_markdown_'), false, 'stale _markdown_ misses alpha.4 G5Nw3G_markdown')
})

test('DSH 0.2.3-alpha.4 patchTrajectoryPromptOrder preserves native orderLayoutEntries + turnStartSeq while patching <=0.2.3-alpha.3', () => {
  // <=0.2.3-alpha.3 hoisted initial prompts to -Infinity via layoutEntryOrder; patch keeps real-request initial prompts on their seq.
  const legacySource = 'function layoutEntryOrder(entry) { return entry.kind === "system" && entry.change.kind === "initial" ? -Infinity : entry.seq }'
  const patchedLegacy = patchTrajectoryPromptOrder(legacySource)
  assert.equal(patchedLegacy.status, 'applied')
  assert.equal(patchTrajectoryPromptOrder(patchedLegacy.text).status, 'patched')
  const evalLegacy = new Function(`${patchedLegacy.text}; return layoutEntryOrder`)()
  assert.equal(evalLegacy({ kind: 'system', change: { kind: 'initial' }, seq: 7 }), -Infinity)
  assert.equal(evalLegacy({ kind: 'system', change: { kind: 'initial' }, seq: 7, request: { turn: 2 } }), 7)

  // >=0.2.3-alpha.4 natively anchors each initial prompt to turnStartSeq via orderLayoutEntries; returning unmatched preserves native behavior.
  const alpha4Source = `function isInitialPrompt(entry){return entry.kind==="system"&&entry.change.kind==="initial"}
function entryTurn(entry){if(entry.kind==="input")return entry.placement.turn;if(entry.kind==="system")return entry.turn;if(entry.kind==="node")return entry.node.kind==="assistant"?entry.node.turn:null;return entry.request.turn}
function orderLayoutEntries(entries){const turnStartSeq=new Map;for(const entry of entries){if(isInitialPrompt(entry))continue;const turn=entryTurn(entry);if(turn===null)continue;turnStartSeq.set(turn,Math.min(turnStartSeq.get(turn)??entry.seq,entry.seq))}const order=entry=>isInitialPrompt(entry)?turnStartSeq.get(entry.turn)??entry.seq:entry.seq;return entries.sort((left,right)=>order(left)-order(right)||Number(isInitialPrompt(right))-Number(isInitialPrompt(left)))}`
  const alpha4Result = patchTrajectoryPromptOrder(alpha4Source)
  assert.equal(alpha4Result.status, 'unmatched')
  assert.equal(alpha4Result.text, alpha4Source)
  const orderLayoutEntries = new Function(`${alpha4Result.text}; return orderLayoutEntries`)()
  const ordered = orderLayoutEntries([
    { kind: 'node', node: { kind: 'assistant' }, turn: 1, seq: 1 },
    { kind: 'input', placement: { turn: 2 }, seq: 4 },
    { kind: 'system', change: { kind: 'initial' }, turn: 2, seq: 5 },
  ])
  assert.deepEqual(ordered.map(e => `${e.kind}@${e.seq}`), ['node@1', 'system@5', 'input@4'])
})

test('DSH 0.2.3-alpha.4 client icons resolve *Regular exports and fall back to legacy *16/*14 icons across all updated files', () => {
  const tabIconsSource = readFileSync(new URL('../tavern-plugin/src/client/tab-icons.js', import.meta.url), 'utf8')
  const statusPanelSource = readFileSync(new URL('../tavern-plugin/src/client/status-panel.js', import.meta.url), 'utf8')
  const pluginExtSource = readFileSync(new URL('../tavern-plugin/src/client/features/plugin-extensions.js', import.meta.url), 'utf8')
  const clientJs = readFileSync(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

  const regularNames = [
    'IconGaugeOutlineRegular',
    'IconSettingsOutlineRegular',
    'IconPersonalizationOutlineRegular',
    'IconUserOutlineRegular',
    'IconAgentPresetOutlineRegular',
    'IconCodeOutlineRegular',
    'IconFolderOpenOutlineRegular',
    'IconSkillOutlineRegular',
  ]
  const legacy16Names = regularNames.map(n => n.replace(/Regular$/, '16'))
  const tabIds = [
    'dsh-tavern:status',
    'dsh-tavern:conversation-settings',
    'dsh-tavern:stage-config',
    'dsh-tavern:player-personas',
    'dsh-tavern:cards',
    'dsh-tavern:presets',
    'dsh-tavern:system-prompts',
    'dsh-tavern:resources',
    'dsh-tavern:skills',
    'dsh-tavern:card-scripts',
  ]

  for (const [label, iconNames] of [['0.2.3 Regular', regularNames], ['0.2.2 Legacy16', legacy16Names]]) {
    const DshUi = Object.fromEntries(iconNames.map(name => [name, function IconComp(props) { return { name, props } }]))
    const sandbox = {
      DshUi,
      React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    }
    vm.runInNewContext(tabIconsSource + '\nglobalThis.__registerTab = registerTab;', sandbox)
    for (const id of tabIds) {
      let registered
      sandbox.__registerTab({ registerTab: d => { registered = d } }, { id, title: id })
      assert.equal(typeof registered.icon, 'function', `${label} must supply icon(size) for ${id}`)
      const rendered = registered.icon(18)
      assert.equal(typeof rendered.type, 'function')
      assert.equal(rendered.props.size, 18)
    }
  }

  // Verify StatusTabIcon (status-panel.js) resolves IconGaugeOutlineRegular -> IconGaugeOutline16 -> null.
  const pathsMatch = statusPanelSource.match(/const TAVERN_STATUS_TAB_ICON_PATHS = [^\n]+/)
  assert.ok(pathsMatch, 'TAVERN_STATUS_TAB_ICON_PATHS exists in status-panel.js')
  const statusFnMatch = statusPanelSource.match(/function StatusTabIcon\(props\) \{[\s\S]*?\n\}/)
  assert.ok(statusFnMatch, 'StatusTabIcon exists in status-panel.js')
  for (const [label, DshUi, expectedName] of [
    ['0.2.3 Regular', { IconGaugeOutlineRegular: function GaugeReg() {} }, 'GaugeReg'],
    ['0.2.2 Legacy16', { IconGaugeOutline16: function Gauge16() {} }, 'Gauge16'],
    ['Missing icon', {}, null],
  ]) {
    let observedPaths = null
    const sandbox = {
      DshUi,
      React: {
        createElement: (type, props, ...children) => ({ type, props, children }),
        useSyncExternalStore: (_sub, snap) => snap(),
      },
      useLiveTavernView: (_id, _fallback, paths) => { observedPaths = paths; return { view: { settleStatus: 'done' } } },
      Spinner: function Spinner() {},
    }
    vm.runInNewContext(`${pathsMatch[0]}\n${statusFnMatch[0]}\nglobalThis.__StatusTabIcon = StatusTabIcon;`, sandbox)
    const tree = sandbox.__StatusTabIcon({ size: 16, sessions: { list: { subscribe: () => () => {}, getSnapshot: () => ({ current: 's1' }) } } })
    assert.deepEqual(structuredClone(observedPaths), [['settleStatus']])
    const iconChild = tree.children[0]
    if (expectedName === null) assert.equal(iconChild, null, `${label} renders null gracefully`)
    else assert.equal(iconChild.type.name, expectedName, `${label} renders ${expectedName}`)
  }

  // Verify plugin-extensions.js panel icon resolves IconCordisPluginOutlineRegular -> IconCordisPluginOutline14 -> null.
  assert.ok(statusPanelSource.includes('DshUi.IconGaugeOutlineRegular || DshUi.IconGaugeOutline16'))
  assert.ok(pluginExtSource.includes('DshUi.IconCordisPluginOutlineRegular || DshUi.IconCordisPluginOutline14'))
  const resolvePluginIcon = DshUi => DshUi && (DshUi.IconCordisPluginOutlineRegular || DshUi.IconCordisPluginOutline14) || null
  assert.equal(resolvePluginIcon({ IconCordisPluginOutlineRegular: 'reg', IconCordisPluginOutline14: 'leg' }), 'reg')
  assert.equal(resolvePluginIcon({ IconCordisPluginOutline14: 'leg' }), 'leg')
  assert.equal(resolvePluginIcon({}), null)

  for (const name of [...regularNames, 'IconCordisPluginOutlineRegular']) {
    assert.ok(clientJs.includes(name), `built client.js must include ${name}`)
  }
})

test('patches/dsh-better-sidebar@0.34.0-alpha.3.patch: dual-compat @deepseek-ai/dsh-session/surface -> @deepseek-ai/dsh-session + @deepseek-ai/dsh-session-store resolution', t => {
  const patchText = readFileSync(new URL('../patches/dsh-better-sidebar@0.34.0-alpha.3.patch', import.meta.url), 'utf8')
  assert.equal(patchText.includes('\r'), false, 'patch must use LF line endings')
  const libIndexStart = patchText.indexOf('diff --git a/lib/index.js b/lib/index.js')
  assert.ok(libIndexStart !== -1)
  const libIndexNext = patchText.indexOf('\ndiff --git a/', libIndexStart + 1)
  const libIndexSection = libIndexNext === -1 ? patchText.slice(libIndexStart) : patchText.slice(libIndexStart, libIndexNext)
  assert.ok(libIndexSection.includes('-import { foldSurface, isSurfaceEligibleType } from "@deepseek-ai/dsh-session/surface";'))
  assert.ok(libIndexSection.includes('+async function __loadSessionSurfaceHelpers()'))

  const helperLines = libIndexSection
    .split('\n')
    .filter(line => line.startsWith('+') && !line.startsWith('+++'))
    .map(line => line.slice(1))
    .filter(line => !line.startsWith('import ') && !line.startsWith('const { foldSurface'))
    .join('\n')

  function runScenario(setupFn) {
    const dir = mkdtempSync(join(tmpdir(), 'p0-sidebar-034-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const sidebarDir = join(dir, 'node_modules', 'dsh-better-sidebar')
    mkdirSync(join(sidebarDir, 'lib'), { recursive: true })
    writeFileSync(join(sidebarDir, 'package.json'), JSON.stringify({ name: 'dsh-better-sidebar', type: 'module' }))
    setupFn(dir, sidebarDir)
    const entry = join(sidebarDir, 'lib', 'probe.mjs')
    writeFileSync(entry, [
      'import { createRequire } from "node:module";',
      'import { resolve } from "node:path";',
      'import { pathToFileURL } from "node:url";',
      helperLines,
      'const res = await __loadSessionSurfaceHelpers();',
      'process.stdout.write(JSON.stringify({ fold: res.foldSurface(), eligible: res.isSurfaceEligibleType() }));',
    ].join('\n'))
    const out = execFileSync(process.execPath, [entry], { encoding: 'utf8', cwd: dir })
    return JSON.parse(out)
  }

  // 1. Legacy <=0.2.3-alpha.3: @deepseek-ai/dsh-session/surface exports both helpers.
  {
    const res = runScenario(dir => {
      const sess = join(dir, 'node_modules', '@deepseek-ai', 'dsh-session')
      mkdirSync(sess, { recursive: true })
      writeFileSync(join(sess, 'package.json'), JSON.stringify({
        name: '@deepseek-ai/dsh-session',
        type: 'module',
        exports: { '.': './index.mjs', './surface': './surface.mjs' },
      }))
      writeFileSync(join(sess, 'index.mjs'), 'export const isSurfaceEligibleType = () => "legacy-root";\n')
      writeFileSync(join(sess, 'surface.mjs'), 'export const foldSurface = () => "legacy-surface-fold"; export const isSurfaceEligibleType = () => "legacy-surface-eligible";\n')
    })
    assert.deepEqual(res, { fold: 'legacy-surface-fold', eligible: 'legacy-surface-eligible' })
  }

  // 2. Split >=0.2.3-alpha.4 (flat): no ./surface; loads isSurfaceEligibleType from dsh-session and foldSurface from dsh-session-store.
  {
    const res = runScenario(dir => {
      const sess = join(dir, 'node_modules', '@deepseek-ai', 'dsh-session')
      const store = join(dir, 'node_modules', '@deepseek-ai', 'dsh-session-store')
      mkdirSync(sess, { recursive: true })
      mkdirSync(store, { recursive: true })
      writeFileSync(join(sess, 'package.json'), JSON.stringify({
        name: '@deepseek-ai/dsh-session',
        type: 'module',
        exports: { '.': './index.mjs' },
      }))
      writeFileSync(join(sess, 'index.mjs'), 'export const isSurfaceEligibleType = () => "split-session-eligible";\n')
      writeFileSync(join(store, 'package.json'), JSON.stringify({
        name: '@deepseek-ai/dsh-session-store',
        type: 'module',
        exports: { '.': './index.mjs' },
      }))
      writeFileSync(join(store, 'index.mjs'), 'export const foldSurface = () => "split-store-fold";\n')
    })
    assert.deepEqual(res, { fold: 'split-store-fold', eligible: 'split-session-eligible' })
  }

  // 3. Split >=0.2.3-alpha.4 (strict pnpm peer isolation): dsh-session-store only reachable via dsh-subagent -> dsh-session-query.
  {
    const res = runScenario((dir, sidebarDir) => {
      const sbNm = join(sidebarDir, 'node_modules', '@deepseek-ai')
      const sess = join(sbNm, 'dsh-session')
      const subagent = join(sbNm, 'dsh-subagent')
      const query = join(subagent, 'node_modules', '@deepseek-ai', 'dsh-session-query')
      const store = join(query, 'node_modules', '@deepseek-ai', 'dsh-session-store')
      for (const p of [sess, subagent, query, store]) mkdirSync(p, { recursive: true })
      writeFileSync(join(sess, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-session', type: 'module', exports: { '.': './index.mjs' } }))
      writeFileSync(join(sess, 'index.mjs'), 'export const isSurfaceEligibleType = () => "strict-session-eligible";\n')
      writeFileSync(join(subagent, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-subagent', type: 'module', exports: { '.': './index.mjs' } }))
      writeFileSync(join(subagent, 'index.mjs'), 'export {};\n')
      writeFileSync(join(query, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-session-query', type: 'module', exports: { '.': './index.mjs' } }))
      writeFileSync(join(query, 'index.mjs'), 'export {};\n')
      writeFileSync(join(store, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-session-store', type: 'module', exports: { '.': './index.mjs' } }))
      writeFileSync(join(store, 'index.mjs'), 'export const foldSurface = () => "strict-store-fold";\n')
    })
    assert.deepEqual(res, { fold: 'strict-store-fold', eligible: 'strict-session-eligible' })
  }
})

test('DSH 0.3.0 compatibility config and hostLinePackages[0.3] pins select 0.35.1 on rc.1+ cleanly', async () => {
  const { hostLinePackages } = await import('../bin/dsh-compatibility.mjs')
  const compat = JSON.parse(readFileSync(new URL('../config/dsh-compatibility.json', import.meta.url), 'utf8'))
  assert.equal(compat.belowDshVersion, '0.4.0')
  assert.deepEqual(compat.previewDshVersions, ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2'])
  const expected03 = {
    'dsh-better-sidebar': {
      version: '0.35.1',
      minDshVersion: '0.3.0-rc.1',
      patch: 'patches/dsh-better-sidebar@0.35.1.patch',
    },
  }
  assert.deepEqual(compat.hostLinePackages['0.3'], expected03)
  assert.equal(compat.hostLinePackages['0.3.0'], undefined)
  assert.deepEqual(hostLinePackages('0.3.0-alpha.1'), {})
  for (const dsh of ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0', '0.3.1-rc.1', '0.3.1', '0.3.99']) {
    assert.deepEqual(hostLinePackages(dsh), expected03, dsh)
  }
  assert.deepEqual(hostLinePackages('0.3.0-alpha.0'), {})
  assert.deepEqual(hostLinePackages('0.2.1'), {})

  const sidebarPatch = readFileSync(new URL('../patches/dsh-better-sidebar@0.35.1.patch', import.meta.url), 'utf8')
  assert.equal(sidebarPatch.includes('\r'), false, 'dsh-better-sidebar 0.35.1 patch must use LF')
  assert.equal(sidebarPatch.includes('diff --git a/package.json b/package.json'), false, 'dsh-better-sidebar 0.35.1 natively targets >=0.3.0-rc.1 <0.4.0')
  assert.ok(sidebarPatch.includes('keepMounted: descriptor.keepMounted !== false'))
  assert.ok(sidebarPatch.includes('keepMounted: false'))

  const rootPkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(rootPkg.devDependencies['dsh-web-mobile'], 'link:./tavern-plugin/packages/dsh-web-mobile')
  const mobilePkg = JSON.parse(readFileSync(new URL('../tavern-plugin/packages/dsh-web-mobile/package.json', import.meta.url), 'utf8'))
  assert.equal(mobilePkg.peerDependencies['@deepseek-ai/dsh-client-ui-conversation'], '>=0.2.2-rc.1 <0.4.0-0 || 0.4.0-alpha.1 || 0.4.0-alpha.2 || 0.4.0-rc.1 || 0.4.0-rc.2 || 0.4.1-alpha.1 || 0.4.1-alpha.2')
  const mobileClient = readFileSync(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url), 'utf8')
  const mobileServer = readFileSync(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/index.js', import.meta.url), 'utf8')
  assert.equal(mobileClient.includes('installSessionMenuDelete'), false, 'bundled dsh-web-mobile must not include deleted session-menu module')
  assert.equal(mobileClient.includes('createDrawerQuickSettingsTask'), false, 'bundled dsh-web-mobile must not include deleted drawer-quick-settings module')
  assert.equal(mobileClient.includes('installTabletQuickSettings'), false, 'bundled dsh-web-mobile must not include deleted tablet-quick-settings module')
  assert.equal(mobileClient.includes('mobile-nav-file-upload'), false, 'bundled dsh-web-mobile must not inject duplicate paperclip file-upload button')
  assert.equal(mobileClient.includes('installComposerFilePicker'), false, 'bundled dsh-web-mobile must not include deleted composer-file-picker module')
  assert.equal(mobileServer.includes('mobile-nav.session.delete'), false, 'bundled dsh-web-mobile server must not register deleted session delete route')
  assert.ok(mobileClient.includes('[class*="_menu"][role="menu"]:has(> [class*="_groups"] > [role="menuitemradio"])'))
  assert.ok(mobileClient.includes('function openDrawerAnimated(ctx)'))
  assert.ok(mobileClient.includes('installChatJump'), 'bundled dsh-web-mobile must keep chat-jump')
  assert.ok(mobileClient.includes('installFileShare'), 'bundled dsh-web-mobile must keep file-share')
  assert.ok(mobileClient.includes('createImageLightboxZoomTask'), 'bundled dsh-web-mobile must keep image-lightbox-zoom')
  assert.equal(/\[class\*="_trailing"\] > \[class\*="_primary"\][^{]*\{[^}]*width:\s*(?:28|30)px !important/.test(mobileClient), false, 'bundled dsh-web-mobile must not shrink primary send button to 28/30px')
  assert.equal(/\[class\*="_trailing"\] > \[class\*="_primary"\][^{]*\{[^}]*border-radius:\s*50% !important/.test(mobileClient), false, 'bundled dsh-web-mobile must not force circle radius over skins')
  assert.equal(mobileClient.includes('html[data-mobile-nav-quick-pending] [role="menu"] > [role="presentation"]'), false, 'bundled dsh-web-mobile must not hide account menu first item')
  assert.equal(/\[data-mobile-nav-right-open\] > \[data-mobile-nav="hit"\]/.test(mobileClient), false, 'bundled dsh-web-mobile must not enable hit overlay over fullscreen right panel')
  assert.match(mobileClient, /\[data-mobile-nav="frame"\] \[data-sidebar-right-panel="fullscreen"\] \{\s*width: 100% !important;\s*inset-inline: 0 !important;/)
})

test('dsh-session-boot.mjs: places dsh-session-data-persisted before dsh-session-store and binds ArraySessionData(log, service) on 0.3.0+', async t => {
  const { pathToFileURL } = await import('node:url')
  const { resolveSessionPluginEntries, loadBootSessionClass, createBootSessionData } = await import('./fixtures/dsh-session-boot.mjs')

  const dir = mkdtempSync(join(tmpdir(), 'p0-boot-030-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const nm = join(dir, 'node_modules', '@deepseek-ai')
  const bootDir = join(nm, 'dsh-app-boot', 'lib')
  const cordisDir = join(nm, 'cordis', 'lib')
  const sessDir = join(nm, 'dsh-session', 'lib')
  const storeDir = join(nm, 'dsh-session-store', 'lib')
  const dataDir = join(nm, 'dsh-session-data', 'lib')
  const persistedDir = join(nm, 'dsh-session-data-persisted', 'lib')
  for (const d of [bootDir, cordisDir, sessDir, storeDir, dataDir, persistedDir]) mkdirSync(d, { recursive: true })
  for (const [pkgDir, name] of [
    [join(nm, 'dsh-app-boot'), '@deepseek-ai/dsh-app-boot'],
    [join(nm, 'cordis'), '@deepseek-ai/cordis'],
    [join(nm, 'dsh-session'), '@deepseek-ai/dsh-session'],
    [join(nm, 'dsh-session-store'), '@deepseek-ai/dsh-session-store'],
    [join(nm, 'dsh-session-data'), '@deepseek-ai/dsh-session-data'],
    [join(nm, 'dsh-session-data-persisted'), '@deepseek-ai/dsh-session-data-persisted'],
  ]) {
    writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name, type: 'module', exports: { '.': './lib/index.js' } }))
  }
  const bootFile = join(bootDir, 'index.js')
  writeFileSync(bootFile, 'export function boot() {}\n')
  writeFileSync(join(cordisDir, 'index.js'), 'export class Context { constructor() { this.isMockContext = true } }\n')
  writeFileSync(join(sessDir, 'index.js'), 'export const checkSessionLog = (id, header, events = [], inheritedEventCount = 0) => ({ header: header || { id, version: 4 }, events: [...events], inheritedEventCount })\n')
  writeFileSync(join(dataDir, 'index.js'), [
    'export class SessionDataService { constructor(ctx) { this.ctx = ctx } getState() {} }',
    'export class ReadonlyArraySessionData { constructor(log, service) { this.header = log.header; this.events = log.events; this.service = service } }',
    'export class ArraySessionData extends ReadonlyArraySessionData { get writable() { return true } }',
  ].join('\n'))
  writeFileSync(join(storeDir, 'index.js'), 'export class Session { static fromData(data, opts) { return { data, opts } } }\n')
  writeFileSync(join(persistedDir, 'index.js'), 'export default class Persisted {}\n')

  const entries = await resolveSessionPluginEntries(pathToFileURL(bootFile))
  assert.deepEqual(entries.map(e => e.id), ['dsh-session-data-persisted', 'dsh-session-store'])

  const DefaultSession = await loadBootSessionClass(pathToFileURL(bootFile))
  const fallbackCreated = DefaultSession.create('s-fallback')
  assert.equal(fallbackCreated.data.service.ctx.isMockContext, true)

  const liveService = { isLiveService: true }
  const BoundSession = await loadBootSessionClass(pathToFileURL(bootFile), { sessionData: liveService })
  const liveCreated = BoundSession.create('s-live')
  assert.equal(liveCreated.data.service, liveService)
  const restored = BoundSession.fromRestore('s-restored', [])
  assert.equal(restored.data.service, liveService)
  const explicitData = await createBootSessionData(pathToFileURL(bootFile), { header: { id: 'x' }, events: [] }, liveService)
  assert.equal(explicitData.service, liveService)
})

test('host-turn-rail: 0.3.0+ viewCells, getProjections, onChanged, and onEventChanged trim turnOutline and restore cleanly', async () => {
  const { installHostTurnRailFilter } = await import('../tavern-plugin/lib/domain/host-turn-rail.js')
  const events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'assistant/message', data: { turn: 1, content: [{ type: 'text', text: 'first' }] } },
    { seq: 2, type: 'turn/start', data: { turn: 2 } },
    { seq: 3, type: 'user/message', data: { content: [] } },
    { seq: 4, type: 'turn/start', data: { turn: 3 } },
    { seq: 5, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'third' }] } },
  ]
  const session = {
    surface: { nodes: [1, 3, 5] },
    eventAt: seq => events[seq],
  }
  const rawOutline = [
    { turn: 1, seq: 0, preview: 'first' },
    { turn: 2, seq: 2, preview: 'empty-retry' },
    { turn: 3, seq: 4, preview: 'third' },
  ]
  const rawRegistry = {
    viewCells: new Map(),
    listeners: new Set(),
    eventListeners: new Set(),
    getProjections: subject => subject === session
      ? { values: { turnOutline: rawOutline, otherKey: 'keep' } }
      : { values: { turnOutline: rawOutline } },
    onChanged(listener) {
      this.listeners.add(listener)
      return () => this.listeners.delete(listener)
    },
    onEventChanged(listener) {
      this.eventListeners.add(listener)
      return () => this.eventListeners.delete(listener)
    },
  }
  const preEvents = []
  const preExisting = (subject, changes, seq) => preEvents.push({ subject, changes, seq })
  rawRegistry.onEventChanged(preExisting)

  const proxy = new Proxy(rawRegistry, {
    get(target, prop) {
      if (prop === Symbol.for('cordis.original')) return target
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const dispose = installHostTurnRailFilter(proxy)

  assert.deepEqual(
    rawRegistry.getProjections(session).values,
    { turnOutline: [rawOutline[0], rawOutline[2]], otherKey: 'keep' },
  )
  assert.deepEqual(
    rawRegistry.getProjections({ id: 'non-session' }).values.turnOutline,
    rawOutline,
  )

  const changedValues = []
  const offChanged = rawRegistry.onChanged((_s, key, val) => changedValues.push({ key, val }))
  const subEvents = []
  const offSub = rawRegistry.onEventChanged((subject, changes, seq) => subEvents.push({ subject, changes, seq }))

  for (const l of rawRegistry.listeners) l(session, 'turnOutline', rawOutline, 5)
  for (const l of rawRegistry.listeners) l(session, 'otherKey', rawOutline, 5)
  assert.deepEqual(changedValues, [
    { key: 'turnOutline', val: [rawOutline[0], rawOutline[2]] },
    { key: 'otherKey', val: rawOutline },
  ])

  const payload = [{ key: 'otherKey', val: 'untouched' }, { key: 'turnOutline', val: rawOutline }]
  for (const l of rawRegistry.eventListeners) l(session, payload, 5)
  assert.deepEqual(preEvents, [{
    subject: session,
    changes: [{ key: 'otherKey', val: 'untouched' }, { key: 'turnOutline', val: [rawOutline[0], rawOutline[2]] }],
    seq: 5,
  }])
  assert.deepEqual(subEvents, preEvents)

  offChanged()
  offSub()
  assert.equal(rawRegistry.listeners.size, 0)
  assert.equal(rawRegistry.eventListeners.size, 1)

  dispose()
  assert.equal(rawRegistry.eventListeners.has(preExisting), true)
  assert.deepEqual(rawRegistry.getProjections(session).values.turnOutline, rawOutline)
  preEvents.length = 0
  for (const l of rawRegistry.eventListeners) l(session, payload, 6)
  assert.deepEqual(preEvents, [{ subject: session, changes: payload, seq: 6 }])
})

test('host-projection-replay: 0.3.0+ SessionStateRegistry optimizes cold/checkpoint folds without mutating live apply', async () => {
  const { installHostProjectionReplay } = await import('../tavern-plugin/lib/domain/host-projection-replay.js')
  const cbSeenLens = []
  const cbOrigApply = (state, event) => {
    cbSeenLens.push(state.nodes.length)
    if (!['system/message', 'user/message', 'assistant/message', 'tool/result'].includes(event.type)) return state
    const tokenBase = event.data?.tokens ?? 10
    const nextNode = { seq: event.seq, heuristicTokens: tokenBase, system: event.type === 'system/message' }
    const lastSystem = [...state.nodes, nextNode].findLast(n => n.system && n.heuristicTokens > 0)
    return {
      nodes: [...state.nodes, nextNode],
      breakdown: {
        systemTokens: lastSystem?.heuristicTokens ?? 0,
        totalNodes: (state.breakdown?.totalNodes ?? 0) + 1,
        totalTokens: (state.breakdown?.totalTokens ?? 0) + tokenBase,
      },
    }
  }
  const cbDef = {
    key: 'contextBreakdown',
    stateVersion: 7,
    init: () => ({ nodes: [], breakdown: { systemTokens: 0, totalNodes: 0, totalTokens: 0 } }),
    apply: cbOrigApply,
  }
  const toSeenLens = []
  const toOrigApply = (state, event) => {
    toSeenLens.push(state.turns.length)
    if (event.type === 'turn/start') {
      return { turns: [...state.turns, { turn: event.data.turn, seq: event.seq, preview: '' }] }
    }
    if (event.type === 'user/message' && state.turns.length) {
      const next = state.turns.slice()
      next[next.length - 1] = { ...next.at(-1), preview: event.data.text }
      return { turns: next }
    }
    return state
  }
  const toDef = {
    key: 'turnOutline',
    stateVersion: 2,
    init: () => ({ turns: [] }),
    apply: toOrigApply,
  }

  const seenDefs = []
  class BaseStates {
    entries = new Map([['contextBreakdown', { def: cbDef }], ['turnOutline', { def: toDef }]])
    buildCell(def, data) {
      seenDefs.push(def)
      let state = def.init(data.header, 0)
      for (const ev of data.events) state = def.apply(state, ev)
      return { state, observedSeq: (data.events.at(-1)?.seq ?? -1) }
    }
    restoreFromCheckpoint(data, rows) {
      const out = new Map()
      for (const entry of this.entries.values()) {
        const row = rows.get(entry.def.key)
        const cell = { state: structuredClone(row.state), observedSeq: row.seq }
        this.advanceCell(entry.def, cell, data, data.events.at(-1)?.seq ?? -1)
        out.set(entry.def.key, cell)
      }
      return out
    }
    advanceCell(def, cell, view, throughSeq) {
      for (let seq = cell.observedSeq + 1; seq <= throughSeq; seq++) {
        cell.state = def.apply(cell.state, view.events[seq])
        cell.observedSeq = seq
      }
      return cell
    }
  }

  const states = new BaseStates()
  const events = [
    { seq: 0, type: 'system/message', surfaceOp: 'append', data: { tokens: 12 } },
    { seq: 1, type: 'turn/start', surfaceOp: 'append', data: { turn: 1 } },
    { seq: 2, type: 'user/message', surfaceOp: 'append', data: { text: 'hello' } },
    { seq: 3, type: 'assistant/message', surfaceOp: 'append', data: { tokens: 20 } },
    { seq: 4, type: 'turn/start', surfaceOp: 'append', data: { turn: 2 } },
    { seq: 5, type: 'user/message', surfaceOp: 'append', data: { text: 'world' } },
  ]
  const data = { header: { id: 's-state' }, events }
  const cbAppendLens = []
  const cbWrappedTrack = (state, event) => {
    if (['system/message', 'user/message', 'assistant/message', 'tool/result'].includes(event.type)) {
      cbAppendLens.push(state.nodes.length)
    }
    return cbOrigApply(state, event)
  }
  cbDef.apply = cbWrappedTrack

  const baselineCb = states.buildCell(cbDef, data)
  const baselineTo = states.buildCell(toDef, data)

  cbSeenLens.length = 0
  cbAppendLens.length = 0
  toSeenLens.length = 0
  const sessionData = new Proxy({ states }, { get: (t, p) => (p === Symbol.for('cordis.original') ? t : Reflect.get(t, p, t)) })
  const dispose = installHostProjectionReplay({ ctx: { get: k => (k === 'sessionData' ? sessionData : undefined) } }, sessionData)

  assert.equal(states.entries.get('contextBreakdown').def.apply, cbWrappedTrack)
  assert.equal(states.entries.get('turnOutline').def.apply, toOrigApply)

  const coldCb = states.buildCell(cbDef, data)
  const coldTo = states.buildCell(toDef, data)
  assert.deepEqual(coldCb, baselineCb)
  assert.deepEqual(coldTo, baselineTo)
  assert.equal(Math.max(...cbAppendLens), 1, 'cold contextBreakdown append sees only 1 seed node')
  assert.equal(Math.max(...toSeenLens), 1, 'cold turnOutline sees only 1 suffix turn')

  cbSeenLens.length = 0
  cbAppendLens.length = 0
  toSeenLens.length = 0
  const checkpointRows = new Map([
    ['contextBreakdown', { seq: 1, state: { nodes: baselineCb.state.nodes.slice(0, 1), breakdown: { systemTokens: 12, totalNodes: 1, totalTokens: 12 } } }],
    ['turnOutline', { seq: 1, state: { turns: baselineTo.state.turns.slice(0, 1) } }],
  ])
  const restored = states.restoreFromCheckpoint(data, checkpointRows)
  assert.deepEqual(restored.get('contextBreakdown'), baselineCb)
  assert.deepEqual(restored.get('turnOutline'), baselineTo)
  assert.equal(Math.max(...cbAppendLens), 1)
  assert.equal(Math.max(...toSeenLens), 1)

  // Replacement falls back to native apply while live advanceCell retains unadapted full-state path.
  const replaceEvent = { seq: 6, type: 'assistant/message', surfaceOp: { op: 'replace' }, data: { tokens: 5 } }
  const replaceView = { events: [...events, replaceEvent] }
  cbSeenLens.length = 0
  const builtWithReplace = states.buildCell(cbDef, { header: { id: 's-rep' }, events: replaceView.events })
  assert.equal(builtWithReplace.observedSeq, 6)
  assert.ok(cbSeenLens.includes(4), 'surfaceOp replace delegates full state to native apply')

  const otherDef = { key: 'unrelated', stateVersion: 1, init: () => ({ count: 0 }), apply: s => ({ count: s.count + 1 }) }
  seenDefs.length = 0
  assert.deepEqual(states.buildCell(otherDef, data).state, { count: data.events.length })
  assert.equal(seenDefs[0], otherDef, 'unspecialized def identity is preserved')

  cbSeenLens.length = 0
  const liveCell = { state: structuredClone(baselineCb.state), observedSeq: 5 }
  const liveView = { events: [...events, { seq: 6, type: 'assistant/message', surfaceOp: 'append', data: { tokens: 5 } }] }
  states.advanceCell(cbDef, liveCell, liveView, 6)
  assert.deepEqual(cbSeenLens, [4])

  dispose()
  assert.equal(Object.hasOwn(states, 'buildCell'), false)
  assert.equal(Object.hasOwn(states, 'restoreFromCheckpoint'), false)
  assert.equal(Object.hasOwn(states, 'advanceCell'), false)
})

test('host-projection-replay: does not read ctx.sessionData when ctx.get() is present and returns undefined', async () => {
  const { installHostProjectionReplay } = await import('../tavern-plugin/lib/domain/host-projection-replay.js')
  const strictCtx = {
    get: () => undefined,
    get sessionData() {
      throw new Error('cannot get property "sessionData" without inject')
    },
  }
  const legacyRegistry = {
    ctx: strictCtx,
    registrations: new Map(),
    buildCell(def) { return def },
    restore() { return { checkpoint: {} } },
  }
  const disposeLegacy = installHostProjectionReplay(legacyRegistry, undefined)
  assert.equal(typeof disposeLegacy, 'function')
  disposeLegacy()

  const pending030Registry = { ctx: strictCtx }
  const disposePending = installHostProjectionReplay(pending030Registry, undefined)
  assert.equal(typeof disposePending, 'function')
  disposePending()
})

test('dsh-session-host.mjs: real ArraySessionData 2-arg binding & createDetachedSessionData on 0.3.0+', {
  skip: !process.env.DSH_BOOT_MODULE && 'Requires bin/test-tavern.mjs or DSH_BOOT_MODULE',
}, async () => {
  const { Session, createDetachedSessionData } = await import('./fixtures/dsh-session-host.mjs')
  const created = Session.create('p0-host-030')
  assert.equal(created.id, 'p0-host-030')
  const restored = Session.fromRestore('p0-host-030-r', [])
  assert.equal(restored.id, 'p0-host-030-r')
  if (createDetachedSessionData) {
    const detached = createDetachedSessionData({ header: { id: 'p0-detached', version: 4 }, events: [] })
    assert.ok(detached)
  }
})

test('P0-3: idle memory trimmer preserves native Map KvTableImpl.records and only clears lazy per-record map', () => {
  const indexSource = readFileSync(new URL('../tavern-plugin/lib/index.js', import.meta.url), 'utf8')
  const start = indexSource.indexOf("registerMemoryTrimmer('host-dsh-caches'")
  assert.ok(start >= 0, 'host-dsh-caches trimmer must exist in tavern-plugin/lib/index.js')
  const snippet = indexSource.slice(start, start + 600)
  assert.match(snippet, /__dshTavernLazyPerRecordMap/)
  assert.match(snippet, /instanceof Map/)
})

test('P1-1: installRetiredBackgroundFilter & startLegacySessionRepairs unwrap Symbol.for("cordis.original")', async () => {
  const { installRetiredBackgroundFilter } = await import('../tavern-plugin/lib/domain/background-session-retirement.js')
  const { startLegacySessionRepairs } = await import('../tavern-plugin/lib/domain/legacy-session-repairs.js')

  const CORDIS_ORIGINAL = Symbol.for('cordis.original')
  const rawSubagents = {
    async listChildren() { return [{ id: 'child-keep' }, { id: 'child-retired' }] },
    async listDescendants() { return [{ id: 'child-keep' }, { id: 'child-retired' }] },
  }
  const rawQuery = {
    async listSessions() {
      return [
        { header: { id: 'child-keep', origin: 'subagent', parentSession: 'root' } },
        { header: { id: 'child-retired', origin: 'subagent', parentSession: 'root' } },
      ]
    },
  }
  const proxiedSubagents = { [CORDIS_ORIGINAL]: rawSubagents }
  const proxiedQuery = { [CORDIS_ORIGINAL]: rawQuery }
  const retirement = {
    async filter(rows) { return rows.filter(r => r.id !== 'child-retired') },
  }

  const dispose = installRetiredBackgroundFilter(proxiedSubagents, retirement, proxiedQuery)
  assert.deepEqual((await rawSubagents.listChildren('root')).map(r => r.id), ['child-keep'])
  assert.deepEqual((await rawSubagents.listDescendants('root')).map(r => r.id), ['child-keep'])
  assert.deepEqual((await rawQuery.listSessions()).map(r => r.header.id), ['child-keep'])
  dispose()
  assert.deepEqual((await rawSubagents.listChildren('root')).map(r => r.id), ['child-keep', 'child-retired'])
  assert.deepEqual((await rawQuery.listSessions()).map(r => r.header.id), ['child-keep', 'child-retired'])

  // startLegacySessionRepairs: should unwrap cordis.original and never throw if table is missing/inaccessible.
  const repairSource = readFileSync(new URL('../tavern-plugin/lib/domain/legacy-session-repairs.js', import.meta.url), 'utf8')
  assert.match(repairSource, /Symbol\.for\('cordis\.original'\)/)
  const branchOrigin = startLegacySessionRepairs({
    get: name => name === 'sessionProjectionCache'
      ? { [CORDIS_ORIGINAL]: { get table() { throw new Error('private field') } } }
      : undefined,
  }, {
    dataRoot: tmpdir(),
    loadCatalog: async () => null,
    isLive: () => false,
    ownsChat: () => false,
  })
  assert.ok(branchOrigin)
})

test('P1-5: paper.css sidebar.settings rules support both direct child (0.2.2) and [data-slot-item] wrapper (0.2.3+)', () => {
  const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
  assert.doesNotMatch(paperCss, /\[data-slot="sidebar\.settings"\]\s*>\s*\*/, 'bare > * rule would target display:contents [data-slot-item]')
  assert.match(paperCss, /\[data-slot="sidebar\.settings"\]\s*>\s*:not\(\[data-slot-item\]\)/)
  assert.match(paperCss, /\[data-slot="sidebar\.settings"\]\s*>\s*\[data-slot-item\]\s*>\s*\*/)
})

test('P1-6: installHostSessionPatch refuses experimental SQLite persistence cleanly instead of patching with JSONL methods', async () => {
  const { installHostSessionPatch } = await import('../tavern-plugin/lib/domain/host-session-patch.js')
  class SqliteSessionPersistence {
    constructor() {
      this.tracker = { openHandles: new Map(), writers: new Map() }
      this.db = {}
    }
  }
  const fakeRequire = id => {
    if (id === '@deepseek-ai/dsh-session/package.json') return join(tmpdir(), 'nonexistent')
    throw new Error('unexpected')
  }
  const root = mkdtempSync(join(tmpdir(), 'tavern-sqlite-guard-'))
  try {
    const pkgPath = join(root, 'package.json')
    writeFileSync(pkgPath, JSON.stringify({ name: '@deepseek-ai/dsh-session', version: '0.3.0-alpha.1' }))
    fakeRequire.resolve = id => {
      if (id === '@deepseek-ai/dsh-session/package.json') return pkgPath
      throw new Error('unexpected ' + id)
    }
    const handle = await installHostSessionPatch({
      hostRequire: fakeRequire,
      persistence: new SqliteSessionPersistence(),
      query: { _observations: { cache: new Map() }, _corpus: {} },
    })
    assert.equal(handle.status, 'failed')
    assert.match(handle.reason, /SQLite/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('P1-4: fetch-termux-node.py validates Node version against DSH 0.2.2 and 0.2.3+/0.3.0+ rules', {
  skip: process.platform === 'win32',
}, () => {
  const pyCode = [
    'import importlib.util, sys',
    'spec = importlib.util.spec_from_file_location("ftn", "android/native/fetch-termux-node.py")',
    'mod = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(mod)',
    'mod.verify_node_version("24.13.0-1", dsh_version="0.2.2-rc.5")',
    'mod.verify_node_version("24.22.3-1", dsh_version="0.3.0-alpha.1")',
    'mod.verify_node_version("26.13.1", dsh_version="0.3.0-alpha.1")',
    'for bad, dsh in [("24.8.9", "0.2.2-rc.5"), ("24.22.2", "0.2.3-alpha.4"), ("25.0.0", "0.3.0-alpha.1"), ("26.13.0", "0.3.0-alpha.1")]:',
    '    try:',
    '        mod.verify_node_version(bad, dsh_version=dsh)',
    '        raise AssertionError(f"should have rejected {bad} for {dsh}")',
    '    except SystemExit:',
    '        pass',
    'print("OK")',
  ].join('\n')
  const out = execFileSync('python3', ['-c', pyCode], { encoding: 'utf8' })
  assert.equal(out.trim(), 'OK')
})

test('0.3.0-rc.1: cordis.patch.yml disables default recommendations, action cards, session panel, chat preset, and connector rows', () => {
  const patchYml = readFileSync(new URL('../tavern-plugin/cordis.patch.yml', import.meta.url), 'utf8')
  for (const id of [
    'action-cards',
    'client-ui-action-cards',
    'creation-recommendations',
    'client-ui-creation-recommendations',
    'plugin-recommendations',
    'client-ui-plugin-recommendations',
    'ui-session-panel',
    'preset-chat',
    'cli-account',
    'ui-connector-account',
  ]) {
    assert.match(
      patchYml,
      new RegExp(`^- id: ${id}\\r?\\n  disabled: true$`, 'm'),
      `tavern-plugin/cordis.patch.yml must disable ${id} on DSH 0.3.0-rc.1`,
    )
  }

  // Regression guard (Issue #2023): never disable core DSH 0.3.x client/host infrastructure
  // modules required by web boot or Desktop/plugin runtime (e.g. ui-responsive -> uiResponsive
  // injected by dsh-client-ui-conversation / ui-chat / ui-model-selection / ui-settings-account /
  // ui-sidebar-right; ui-device-info -> deviceInfo; shared-texture -> sharedTexture;
  // script-realm + script-realm-iframe -> scriptRealms for script-isolated plugins).
  for (const id of [
    'ui-responsive',
    'ui-device-info',
    'shared-texture',
    'script-realm',
    'script-realm-iframe',
  ]) {
    assert.doesNotMatch(
      patchYml,
      new RegExp(`^- id: ${id}\\r?\\n  disabled: true$`, 'm'),
      `tavern-plugin/cordis.patch.yml must not disable required DSH 0.3.x entry ${id}`,
    )
  }
})

test('0.3.0-rc.1: tavern.css, theme.css, and paper.css replace stale CSS module hashes and removed class names', () => {
  const tavernCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  assert.match(tavernCss, /\[class\*="_headerUtilities"\]:has\(\.dsh-tavern-header-items\)\s+\[data-context-menu-trigger\]/)
  assert.equal(tavernCss.includes('[data-context-menu-trigger][class*="_headerMenuButton"]'), false)
  assert.match(tavernCss, /\[class\*="_menu"\]\[role="menu"\]:has\(>\s*\[class\*="_groups"\]\s*>\s*\[role="menuitemradio"\]\)/)
  assert.equal(tavernCss.includes('_7KE1Ra_menu'), false)
  const notificationLines = tavernCss.match(/[^\r\n]*_notifications[^\r\n]*/g) || []
  assert.equal(notificationLines.length, 4, 'tavern.css must keep all 4 mobile _notifications selector lines')
  for (const line of notificationLines) {
    assert.ok(line.includes('[data-slot="settings.launcher.notifications"]'), `every _notifications selector must pair with settings.launcher.notifications: ${line}`)
  }

  const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  assert.ok(themeCss.includes('[data-chat-running]'))

  const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
  for (const stale of ['.uV2eYG_', '_7KE1Ra_trigger', '.iWlSmW_trigger', '.P3OORG_iconButton', '.hHd-Xa_']) {
    assert.equal(paperCss.includes(stale), false, `paper.css must not depend on stale CSS hash ${stale}`)
  }
  assert.ok(paperCss.includes('[data-composer-card] [class*="_add"]'))
  assert.ok(paperCss.includes('[data-composer-card] button[class*="_trigger"]'))
  assert.equal(paperCss.includes('[data-composer-card] [class*="_trigger"]'), false, 'paper.css must scope _trigger to button elements')
  assert.ok(paperCss.includes('[data-composer-card] [class*="_primary"]'))
  assert.ok(paperCss.includes('[data-dockkit-strip] [class*="_iconButton"]'))
  assert.ok(paperCss.includes('[class*="_root"]:has(> [data-composer-card])'))
})

test('0.3.0-rc.1: dsh-dream-skin material rules and probes support hash-free 0.3.0 selectors without regressing Bloom or closed right sidebar', () => {
  const dreamClient = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/client.js', import.meta.url), 'utf8')
  const dreamClientUnescaped = dreamClient.replaceAll('\\"', '"')
  const bloomCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/src/bloom-appearance.css', import.meta.url), 'utf8')

  assert.ok(bloomCss.includes(':is([data-composer-card], .uV2eYG_card, [data-dsh-dream-skin-composer])::before'))
  assert.ok(dreamClientUnescaped.includes(':is([data-composer-card], .uV2eYG_card, [data-dsh-dream-skin-composer])::before'), 'dsh-dream-skin/lib/client.js must inline updated BLOOM_APPEARANCE_CSS')
  assert.match(dreamClient, /const COMPOSER_HASH_CARDS = "\[data-composer-card\], \.uV2eYG_card"/)

  for (const selector of [
    '[data-approval-key] > [class*="_card"]',
    '[data-testid="todo-panel"], [data-queue-dock] > [class*="_panel"]',
    '[class*="_root"]:has(> [data-composer-card])',
    'body:not([data-dsh-bloom-backdrop]) [data-sidebar-right-panel][data-sidebar-right-open]',
    '[data-sidebar-right-panel] :is([data-dockkit-pane], [data-dsh-pane], [class*="_emptyTabHost"], [class*="_paneContent"], [class*="_workbench"], [class*="_explorerBody"])',
    'body:not(.dsh-tavern-shell-active) [class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) > [class*="_footArea"]',
    '[class*="_sidebarCol"] :is([class*="_footArea"], [class*="_settingsArea"], [class*="_footerActions"])',
    '[class*="_sidebarCol"] :is([class*="_scrollFade"], [class*="_fade"])',
    '[data-question-key] > section[class*="_card"], [data-plan-review-key] > section[class*="_card"]',
    '[data-composer-card], .uV2eYG_card, [" + COMPOSER_CARD_ATTR + "]',
    '[data-composer-card]::before,',
    'html[data-dsh-material="liquid"] [data-composer-card]::before,',
    'html[data-dsh-material="liquid"] [data-composer-card]::after,',
    'html[data-dsh-material="liquid"] [data-question-key] > section[class*="_card"],',
    'html[data-dsh-material="liquid"] [data-plan-review-key] > section[class*="_card"],',
    'html[data-dsh-material="liquid"] [data-composer-card],',
  ]) {
    assert.ok(dreamClientUnescaped.includes(selector), `dsh-dream-skin/lib/client.js must include hash-free selector: ${selector}`)
  }

  const probeMatch = dreamClient.match(/const MATERIAL_SELECTOR_PROBES = \[([\s\S]*?)\];/)
  assert.ok(probeMatch, 'MATERIAL_SELECTOR_PROBES must exist')
  const probeBlock = probeMatch[1]
  assert.equal(probeBlock.includes('COMPOSER_CARD_ATTR'), false, 'T1: probes must not depend on COMPOSER_CARD_ATTR')
  assert.equal(probeBlock.includes('data-dsh-dream-skin-composer'), false, 'T1: probes must not depend on data-dsh-dream-skin-composer')
  for (const probe of [
    '[class*="_root"]:has(> [data-composer-card]), .uV2eYG_root',
    '[data-sidebar-right-panel], .nArs4W_panel',
    '[class*="_sidebarCol"] :is([class*="_footArea"], [class*="_settingsArea"], [class*="_footerActions"])',
    '[class*="_sidebarCol"] :is([class*="_scrollFade"], [class*="_fade"])',
  ]) {
    assert.ok(probeBlock.includes(probe), `MATERIAL_SELECTOR_PROBES must check resident 0.3.0 selector: ${probe}`)
  }
})

test('0.3.0-rc.1: sidebar isolates props.useSessionStatus in SessionStatusSubscriber for split dsh-client-ui-session-status', () => {
  const sidebarSrc = readFileSync(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
  const builtClient = readFileSync(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(sidebarSrc, /\buseTavernSessionStatus\s*\(/, 'TavernSidebar must not conditionally call props.useSessionStatus inline')
  assert.match(sidebarSrc, /function SessionStatusSubscriber\(\{\s*useSessionStatus,\s*onStatus\s*\}\)/)
  assert.match(sidebarSrc, /React\.createElement\(SessionStatusSubscriber,/)
  assert.match(builtClient, /function SessionStatusSubscriber\(\{\s*useSessionStatus,\s*onStatus\s*\}\)/, 'tavern-plugin/lib/client.js must be rebuilt with SessionStatusSubscriber')
  // Keep 0.2.2-rc.5 compatibility: do not require uiSession.sessionStatus in top-level client inject.
  const mainSrc = readFileSync(new URL('../tavern-plugin/src/client/main.js', import.meta.url), 'utf8')
  const injectLine = mainSrc.match(/const inject = \[[^\]]+\]/)?.[0] || ''
  assert.ok(injectLine, 'client main.js inject list must exist')
  assert.doesNotMatch(injectLine, /uiSession\.sessionStatus/, 'top-level inject must not require 0.3.0-only uiSession.sessionStatus')
})
