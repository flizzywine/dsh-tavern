import assert from 'node:assert/strict'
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
      if (['acorn', 'yaml', 'marked', 'chevrotain', 'zod', '@deepseek-ai/schemastery'].includes(specifier)) {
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
    return nextLoad(url, context)
  },
})

const { registerTavernHttpRoutes } = await import('../tavern-plugin/lib/http/routes.js')
const { createTavernWsRpcServer, encodeWsFrame, TAVERN_WS_RPC_PATH } = await import('../tavern-plugin/lib/http/ws-rpc.js')
const { createStageClipExport, CLIP_FILE_ROUTE } = await import('../tavern-plugin/packages/dsh-tavern-stage/lib/clip/clip-export-stage.js')
const { apply: applyProfileBridge } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
const { installSettingsMigration } = await import('../tavern-plugin/lib/settings-migration.js')
const { markTavernSectionsLiteral } = await import('../tavern-plugin/lib/domain/literal-sections.js')
const { createNativePlayOrchestrationStrategy } = await import('../tavern-plugin/lib/domain/foreground-orchestration-strategies.js')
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
  const requestHooks = []
  const disposers = []
  let connection = { trustedHosts: ['tavern.local'] }
  const ctx = {
    get: name => name === 'webServer' ? {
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
      if (event === 'webserver/request') requestHooks.push(fn)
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

    // Sandboxed iframe (Origin: null, Sec-Fetch-Site: cross-site) is handled before Connection's webserver/authorize.
    assert.equal(requestHooks.length, 1)
    {
      let nextCalled = false
      const res = mockRes()
      await requestHooks[0](
        fakeReq({
          method: 'GET',
          url: '/api/dsh-tavern/session-resource?cap=tok',
          headers: { host: 'tavern.local', origin: 'null', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        async () => { nextCalled = true },
      )
      assert.equal(nextCalled, false)
      assert.equal(readCalls, 1)
      assert.equal(res.status, 200)
      assert.deepEqual(JSON.parse(res.body.toString('utf8')), { cap: 'tok' })
    }
    // Malicious Origin is still blocked (403) even on cookieFree path, and untrusted Host is blocked (403).
    {
      const res = mockRes()
      await requestHooks[0](
        fakeReq({
          method: 'GET',
          url: '/api/dsh-tavern/session-resource?cap=tok',
          headers: { host: '127.0.0.1:4000', origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        async () => {},
      )
      assert.equal(res.status, 403)
    }
    {
      const res = mockRes()
      await requestHooks[0](
        fakeReq({
          method: 'GET',
          url: '/api/dsh-tavern/session-resource?cap=tok',
          headers: { host: 'evil.test', origin: 'null', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        async () => {},
      )
      assert.equal(res.status, 403)
    }
    // Normal authenticated API requests fall through next() to WebServer authorize.
    {
      let nextCalled = false
      const res = mockRes()
      await requestHooks[0](
        fakeReq({
          method: 'POST',
          url: '/api/dsh-tavern/listCards',
          headers: { host: '127.0.0.1:4000', origin: 'null', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        async () => { nextCalled = true },
      )
      assert.equal(nextCalled, true)
    }

    // Sandboxed iframe GET /version (Origin: null, Sec-Fetch-Site: cross-site) is served for trusted Host and rejected for evil Origin/Host.
    {
      let nextCalled = false
      const res = mockRes()
      await requestHooks[0](
        fakeReq({
          method: 'GET',
          url: '/version',
          headers: { host: 'tavern.local', origin: 'null', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        async () => { nextCalled = true },
      )
      assert.equal(nextCalled, false)
      assert.equal(res.status, 200)
      assert.equal(res.headers['Access-Control-Allow-Origin'], '*')
      assert.deepEqual(JSON.parse(res.body.toString('utf8')), { pkgVersion: '1.12.14' })
    }
    {
      const res = mockRes()
      await requestHooks[0](
        fakeReq({
          method: 'GET',
          url: '/version',
          headers: { host: '127.0.0.1:4000', origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        async () => {},
      )
      assert.equal(res.status, 403)
    }
    {
      const res = mockRes()
      await requestHooks[0](
        fakeReq({
          method: 'GET',
          url: '/version',
          headers: { host: 'evil.test', origin: 'null', 'sec-fetch-site': 'cross-site' },
        }),
        res,
        async () => {},
      )
      assert.equal(res.status, 403)
    }

    // Legacy 0.2.0-0.2.2 host keeps requestRejection priority in both handler and waterfall pass-through.
    connection = { trustedHosts: [], requestRejection: () => 401 }
    {
      let nextCalled = false
      const res = mockRes()
      await requestHooks[0](
        fakeReq({ method: 'GET', url: '/api/dsh-tavern/session-resource?cap=tok', headers: { origin: 'null' } }),
        res,
        async () => { nextCalled = true },
      )
      assert.equal(nextCalled, true)
    }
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

test('settings-migration.js: works on Cordis 4.1.0 where ctx.root throws without inject and keeps ctx.root fallback', async () => {
  async function runMigration(useSymbol) {
    let awaited = 0
    const fakeRoot = { loader: { await: async () => { awaited++ } } }
    const provider = {
      configure: () => () => {},
      describe: () => [{ ns: 'dsh-tavern', value: { forkSettingsImported: 1 }, user: {}, revision: 1 }],
    }
    const ctx = {
      fiber: { entry: { options: { id: 'dsh-tavern' } } },
      logger: { error(msg, code) { throw new Error(`unexpected logger.error: ${msg} ${code}`) } },
      effect() {},
      inject(deps, fn) {
        if (deps.includes('settings')) fn({ get: () => provider, inject: (_d, cb) => cb({ effect() {} }) })
      },
    }
    if (useSymbol) {
      ctx[Symbol.for('cordis.root')] = fakeRoot
      Object.defineProperty(ctx, 'root', {
        get() { throw new Error('cannot get property "root" without inject') },
      })
    } else {
      ctx.root = fakeRoot
    }
    const settled = await installSettingsMigration(ctx, [])
    return { settled, awaited }
  }
  assert.deepEqual(await runMigration(true), { settled: true, awaited: 1 })
  assert.deepEqual(await runMigration(false), { settled: true, awaited: 1 })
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
  for (const s of playAssemblyNoDir.sections) {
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
    'tavern:user-preference',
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
    writingPreparation: { forGame: async id => id === 'pure-withdraw-session' ? { id: 'wp' } : null },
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
    name: 'tavern:card-system-prompt', order: 70, text: '', interpolate: false,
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

  // DSH 0.2.3-alpha.3 compiles CSS Modules as `<hash>_markdown` (no trailing underscore): ensure `[class*="_markdown"]` is used everywhere.
  const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
  const clientJs = readFileSync(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  assert.equal(tavernCss.includes('_markdown_'), false, 'tavern.css must not depend on trailing underscore _markdown_')
  assert.equal(paperCss.includes('_markdown_'), false, 'paper.css must not depend on trailing underscore _markdown_')
  assert.equal(clientJs.includes('_markdown_'), false, 'built client.js must not embed stale _markdown_ selector')
  assert.ok(tavernCss.includes('[class*="_markdown"]'))
  assert.ok(paperCss.includes('.dsh-tavern-assistant [class*="_markdown"]'))
})

test('DSH 0.2.3-alpha.3 client icons resolve *Regular exports and fall back to legacy *16/*14 icons', () => {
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
    'dsh-tavern:user-profile',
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

  assert.ok(statusPanelSource.includes('DshUi.IconGaugeOutlineRegular || DshUi.IconGaugeOutline16'))
  assert.ok(pluginExtSource.includes('DshUi.IconCordisPluginOutlineRegular || DshUi.IconCordisPluginOutline14'))
  assert.ok(clientJs.includes('IconGaugeOutlineRegular'))
  assert.ok(clientJs.includes('IconCordisPluginOutlineRegular'))
})

test('patches/dsh-better-sidebar@0.32.1.patch: patches lib/index.js and src/index.ts fence for DSH 0.2.3 connection.authentication + admit', () => {
  const patchText = readFileSync(new URL('../patches/dsh-better-sidebar@0.32.1.patch', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.ok(patchText.includes('diff --git a/lib/index.js b/lib/index.js'))
  assert.ok(patchText.includes('diff --git a/src/index.ts b/src/index.ts'))

  const libHunkStart = patchText.indexOf('diff --git a/lib/index.js b/lib/index.js')
  const libHunkEnd = patchText.indexOf('diff --git a/', libHunkStart + 1)
  const libHunk = patchText.slice(libHunkStart, libHunkEnd > 0 ? libHunkEnd : undefined)
  const addedLines = libHunk
    .split('\n')
    .filter(line => line.startsWith('+') && !line.startsWith('+++'))
    .map(line => line.slice(1))
    .join('\n')

  function buildFence(ctx) {
    const sandbox = { ctx }
    vm.runInNewContext(`${addedLines}\nglobalThis.__fence = fence;`, sandbox)
    return sandbox.__fence
  }

  // 1. Legacy 0.2.2 host with connection.requestRejection
  {
    const fence = buildFence({
      connection: { requestRejection: req => req.allow ? undefined : 401 },
    })
    assert.equal(fence({ allow: true }), true)
    assert.equal(fence({ allow: false }), false)
  }

  // 2. DSH 0.2.3 host with nested connection.authentication dependency required by Cordis 4.1.0
  {
    let injectedDeps
    const fence = buildFence({
      connection: {
        admit() { throw new Error('direct connection.admit without connection.authentication should not be called when provider is injected') },
      },
      inject(deps, cb) {
        injectedDeps = deps
        cb({
          connection: {
            admit: req => req.cookie === 'ok' ? { principal: { kind: 'owner' } } : { rejection: 401 },
          },
        })
      },
    })
    assert.deepEqual(Array.from(injectedDeps), ['connection.authentication'])
    assert.equal(fence({ cookie: 'ok' }), true)
    assert.equal(fence({ cookie: 'bad' }), false)
  }

  // 3. Direct connection.admit fallback (when connection.authentication fiber has not activated)
  {
    const fence = buildFence({
      connection: { admit: req => req.ok ? {} : { rejection: 403 } },
      inject() {},
    })
    assert.equal(fence({ ok: true }), true)
    assert.equal(fence({ ok: false }), false)
  }

  // 4. Missing admission methods fail closed without throwing TypeError
  {
    const fence = buildFence({ connection: {}, inject() {} })
    assert.equal(fence({}), false)
  }
})
