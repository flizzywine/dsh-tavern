import test from 'node:test'
import {Readable, Writable} from 'node:stream'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import { serviceDshArgs } from '../bin/service-lifecycle.mjs'
import { registerTavernHttpRoutes } from '../tavern-plugin/lib/http/routes.js'
import {createTavernClientAssets} from '../tavern-plugin/lib/domain/tavern-client-assets.js'
import {registerStageClientAssets} from '../tavern-plugin/packages/dsh-tavern-stage/lib/client-assets.js'

function handle(clientAssets, overrides = {}) {
  let handler
  // every HTTP request passes the host Connection first (routes.js); this one admits all.
  const webServer = { register(route) { if (route.path === '/api/dsh-tavern') handler = route.handler; return () => {} } }
  const connection = { requestRejection: () => undefined, trustedHosts: [] }
  const ctx = { get: name => ({ webServer, connection })[name], effect: fn => fn() }
  registerTavernHttpRoutes({
    ctx,
    clientAssets,
    dispatch: async () => {},
    fileResources: {}, helperHistoryAccess: {}, mobileCardImport: {},
    performanceDiagnostics: {}, runtimeGeneration: 1, runtimeReadiness: {},
    sceneIllustrations: {}, readPluginMediaFile: async () => {},
    pluginAssets: {}, sessionResources: { read: async () => '{}' },
    str: String, tavernRemoteAssets: {}, tavernStaticResources: {},
    castAssets: {}, assetLibrary: undefined, speech: {},
    exportCardFile: async () => {}, assetPacks: {}, uploads: {},
    ...overrides,
  })
  return handler
}

function capture() {
  const res = new Writable({
    write(chunk, _encoding, done) { res.body += chunk.toString(); done() },
  })
  res.status = 0
  res.headers = {}
  res.body = ''
  res.writeHead = (status, headers) => { res.status = status; if (headers) res.headers = headers }
  return res
}

async function call(handler, { origin, host, method = 'GET', url = '/api/dsh-tavern/runtime-generation' }) {
  const res = capture()
  const headers = {}
  if (host !== undefined) headers.host = host
  if (origin !== undefined) headers.origin = origin
  await handler({ method, url, headers }, res)
  return res
}

const PUBLIC = 'noval-wang.kutina.cn'

test('反向代理下同源 Origin 放行：Origin 与请求 Host 一致时不再 403', async () => {
  const handler = handle()
  // 隧道/反代场景：浏览器发 Origin=https://<公网域名>，Host 也是该域名。
  const res = await call(handler, { host: PUBLIC, origin: `https://${PUBLIC}` })
  assert.equal(res.status, 200, '同源 Origin 不应被 Origin 围栏拦下')
  assert.match(res.body, /runtimeGeneration|ok/)
})

test('空 Origin 仍然放行；其它主机的 loopback Origin 不算同源', async () => {
  const handler = handle()
  for (const origin of [undefined, '']) {
    const res = await call(handler, { host: PUBLIC, origin })
    assert.equal(res.status, 200, `Origin=${String(origin)} 应保持放行`)
  }
  for (const origin of ['http://127.0.0.1:3081', 'http://localhost:3081']) {
    assert.equal((await call(handler, { host: PUBLIC, origin })).status, 403, `Origin=${origin} 与 Host 不同源`)
  }
})

test('跨站 Origin 仍然被拒绝，放行范围没有被放宽', async () => {
  const handler = handle()
  for (const origin of [
    'https://evil.example.com',
    'https://noval-wang.kutina.cn.evil.example.com',
    'http://noval-wang.kutina.cn.attacker.test',
  ]) {
    const res = await call(handler, { host: PUBLIC, origin })
    assert.equal(res.status, 403, `Origin=${origin} 必须仍被拒绝`)
    assert.equal(res.body, 'forbidden')
  }
})

test('Origin 端口与 Host 不匹配时仍拒绝', async () => {
  const handler = handle()
  const res = await call(handler, { host: PUBLIC, origin: `https://${PUBLIC}:8443` })
  assert.equal(res.status, 403, '端口不同不算同源')
})

test('代理终止 TLS 时同 Host 的 HTTP / HTTPS 都可通过来源检查，null 不可通过', async () => {
  for (const scheme of ['http', 'https']) {
    assert.equal((await call(handle(), { host: PUBLIC, origin: `${scheme}://${PUBLIC}` })).status, 200)
  }
  assert.equal((await call(handle(), { host: PUBLIC, origin: 'null' })).status, 403)
  assert.equal((await call(handle(), { host: '127.0.0.1:3081', origin: `https://${PUBLIC}` })).status, 403)
})

function externalRoutes(connection) {
  let external, internal, calls = 0, authority
  const webServer = { register(route) { external = route.handler; return () => {} } }
  registerTavernHttpRoutes({
    ctx: { get: name => ({ webServer, connection })[name], effect: fn => fn() },
    performanceDiagnostics: { http() {} }, runtimeReadiness: { ok: true }, runtimeGeneration: 1,
    dispatch: async (method, args, context) => { calls++; authority = context; return {} }, str: String,
    fontLibrary: { serve: async () => false }, // unrelated asset route adapter
    sessionResources: { read: async cap => { if (cap !== 'valid') throw Error('denied'); return '{}' } },
    exposeHandler: fn => { internal = fn },
  })
  return { external, internal, calls: () => calls, authority: () => authority }
}

async function operation(handler, headers = {}, url = '/api/dsh-tavern/changeSetting') {
  const res = capture()
  await handler({ method: 'POST', url, headers: { host: PUBLIC, ...headers },
    async *[Symbol.asyncIterator]() { yield Buffer.from('{}') }
  }, res)
  return res
}

test('HTTP 操作遵守 DSH 登录和可信 Host 拒绝结果，鉴权前不派发操作', async () => {
  let rejection = 401, checked
  const routes = externalRoutes({ requestRejection(req) { checked = req; return rejection } })
  for (const origin of [undefined, `https://${PUBLIC}`]) {
    const res = await operation(routes.external, origin ? { origin } : {})
    assert.equal(res.status, 401)
    assert.equal(routes.calls(), 0)
    assert.equal(checked.headers.host, PUBLIC)
  }
  rejection = 403
  assert.equal((await operation(routes.external)).status, 403)
  assert.equal(routes.calls(), 0)
  rejection = undefined
  assert.equal((await operation(routes.external, { origin: `https://${PUBLIC}`, cookie: 'host-session' })).status, 200)
  assert.equal(checked.headers.cookie, 'host-session')
  assert.equal(routes.calls(), 1)
  assert.equal((await operation(routes.external, { origin: 'null' })).status, 403)
  assert.equal(routes.calls(), 1)
})

test('语音与素材生图接口：桌面端转发的已登录请求放行，跨站与未登录拒绝', async () => {
  const routes = externalRoutes({ requestRejection: req => req.headers.cookie === 'host-session' ? undefined : 401 })
  const signedIn = { cookie: 'host-session' }
  for (const url of ['/api/dsh-tavern/getFigureVoiceEditor', '/api/dsh-tavern/listAssetGenStyles']) {
    const before = routes.calls()
    // the desktop app forwards with the login cookie and without Origin or Sec-Fetch-Site.
    assert.equal((await operation(routes.external, signedIn, url)).status, 200, `${url} 桌面端转发`)
    assert.equal((await operation(routes.external, { ...signedIn, origin: `https://${PUBLIC}`, 'sec-fetch-site': 'same-origin' }, url)).status, 200)
    assert.equal((await operation(routes.external, { ...signedIn, 'sec-fetch-site': 'none' }, url)).status, 200)
    assert.equal((await operation(routes.external, { ...signedIn, origin: 'dsh-app://app' }, url)).status, 200)
    assert.equal(routes.calls(), before + 4)
    for (const headers of [{ origin: 'https://evil.example.com' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' },
      { origin: `https://${PUBLIC}`, 'sec-fetch-site': 'cross-site' }]) {
      assert.equal((await operation(routes.external, { ...signedIn, ...headers }, url)).status, 403, `${url} ${JSON.stringify(headers)}`)
    }
    assert.equal((await operation(routes.external, {}, url)).status, 401, `${url} 未登录`)
    assert.equal(routes.calls(), before + 4)
  }
})

test('模组与舞台操作：桌面端转发的已登录请求获得本 Host 的应用权限，跨站仍拒绝', async () => {
  const routes = externalRoutes({ requestRejection: () => undefined })
  const url = '/api/dsh-tavern/managedModsList'
  // the desktop app strips Origin and Sec-Fetch-Site, or names itself; it acts for this Host over HTTP.
  for (const headers of [{}, { origin: 'dsh-app://app' }]) {
    assert.equal((await operation(routes.external, headers, url)).status, 200)
    assert.deepEqual(routes.authority(), { origin: `http://${PUBLIC}` })
  }
  assert.equal((await operation(routes.external, { origin: `https://${PUBLIC}`, 'sec-fetch-site': 'same-origin' }, url)).status, 200)
  assert.deepEqual(routes.authority(), { origin: `https://${PUBLIC}` })
  const calls = routes.calls()
  for (const headers of [{ origin: 'http://evil.example.com' }, { origin: 'http://127.0.0.1:3081' }]) {
    assert.equal((await operation(routes.external, headers, url)).status, 403, JSON.stringify(headers))
  }
  assert.equal(routes.calls(), calls)
  // a cross-site marker never carries app authority.
  assert.equal((await operation(routes.external, { 'sec-fetch-site': 'cross-site' }, url)).status, 200)
  assert.deepEqual(routes.authority(), { origin: undefined })
  // in-process server-script calls carry no browser headers and stay without app authority.
  assert.equal((await operation(routes.internal, {}, url)).status, 200)
  assert.deepEqual(routes.authority(), { origin: undefined })
})

test('浏览器鉴权服务缺失时仍拒绝 HTTP，内部脚本没有浏览器权限', async () => {
  const routes = externalRoutes(undefined)
  assert.equal((await operation(routes.external)).status, 503)
  assert.equal(routes.calls(), 0)
  assert.equal((await operation(routes.internal, { host: 'tavern.invalid' }, '/api/dsh-tavern/getSession')).status, 200)
  assert.deepEqual(routes.authority(), { origin: undefined })
})

test('CLI 的非回环监听地址可免 Cookie 读取 zod，可信范围限于实际地址和端口', async () => {
  const url = '/api/dsh-tavern/vendor/runtime-assets/zod/index.mjs'
  for (const [bindHost, port, hostname] of [['192.168.1.10', 3082, '192.168.1.10'], ['fd00::1234', 3081, '[fd00::1234]'], ['fd00::1234', 80, '[fd00::1234]']]) {
    const args = serviceDshArgs(bindHost, port)
    const trustedHosts = args.slice(args.indexOf('--trusted-host') + 1)
    assert.deepEqual(trustedHosts, [`${hostname}:${port}`])
    const { external } = externalRoutes({ trustedHosts, requestRejection: () => { throw Error('must not check session') } })
    const host = port === 80 ? hostname : `${hostname}:${port}`
    for (const origin of [undefined, 'null', `http://${host}`]) {
      const res = await call(external, { host, origin, url })
      assert.equal(res.status, 200)
      assert.match(res.headers['Content-Type'], /^text\/javascript/)
      assert.equal(res.headers['Access-Control-Allow-Origin'], '*')
    }
    assert.equal((await call(external, { host, origin: 'http://evil.example', url })).status, 403)
    assert.equal((await call(external, { host: `${hostname}:8080`, url })).status, 403)
    assert.equal((await call(external, { host: `evil.example:${port}`, url })).status, 403)
  }
})

test('沙箱资源仍凭能力票据访问，不要求主页面登录 Cookie', async () => {
  // cookie-free capability reads pass the Host fence (trustedHosts) instead of the session check.
  const routes = externalRoutes({ trustedHosts: [PUBLIC], requestRejection: () => { throw Error('must not check session') } })
  for (const [cap, expected] of [['valid', 200], ['invalid', 403]]) {
    assert.equal((await call(routes.external, { host: PUBLIC, origin: 'null', url: `/api/dsh-tavern/session-resource?cap=${cap}` })).status, expected)
  }
  assert.equal(routes.calls(), 0)
})


test('DSH card download streams its attachment, forwards the pack choice and exclusions and cleans up the spool', async () => {
  let args, disposed = false
  const handler = handle(undefined, {runtimeReadiness:{ok:true}, fontLibrary:{serve:async () => false}, exportCardFile:async (...input) => {
    args = input
    return {name:'fixture',extension:'dshcard',contentType:'application/zip',size:6,stream:() => Readable.from([Buffer.from('abc'),Buffer.from('def')]),dispose:async () => {disposed=true}}
  }})
  const chunks = [], res = new Writable({write(chunk,_encoding,done) {chunks.push(chunk);done()}})
  res.writeHead = (status,headers) => {res.status=status;res.headers=headers}
  const closed = once(res,'close')
  await handler({method:'GET',url:'/api/dsh-tavern/card-export?path=cards/a.json&excludeFigures=%5B%22figure-id%22%5D&packIds=%5B%22pack-id%22%5D',headers:{host:PUBLIC,origin:'https://'+PUBLIC}},res)
  await closed
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(res.status,200)
  assert.equal(res.headers['Content-Type'],'application/zip')
  assert.equal(res.headers['Content-Length'],6)
  assert.match(res.headers['Content-Disposition'],/card.dshcard/)
  assert.equal(Buffer.concat(chunks).toString(),'abcdef')
  assert.deepEqual(args,['cards/a.json',{format:undefined,excludeFigures:['figure-id'],packIds:['pack-id']}])
  assert.equal(disposed,true)
  const bad = await call(handler,{host:PUBLIC,url:'/api/dsh-tavern/card-export?path=cards/a.json&excludeFigures=bad'})
  assert.equal(bad.status,400)
  const badPacks = await call(handler,{host:PUBLIC,url:'/api/dsh-tavern/card-export?path=cards/a.json&packIds=bad'})
  assert.equal(badPacks.status,400)
})

test('standalone card export sends the requested format as an attachment', async () => {
  const handler = handle(undefined, {runtimeReadiness:{ok:true}, fontLibrary:{serve:async () => false}, exportCardFile:async (path, {format}) => {
    assert.equal(path, 'cards/a.json')
    assert.equal(format, 'json')
    return {name:'角色', extension:format, contentType:'application/json; charset=utf-8', bytes:Buffer.from('{"spec":"chara_card_v3"}')}
  }})
  const res = await call(handler, {host:PUBLIC, url:'/api/dsh-tavern/card-export?path=cards/a.json&format=json'})
  assert.equal(res.status, 200)
  assert.equal(res.headers['Content-Type'], 'application/json; charset=utf-8')
  assert.match(res.headers['Content-Disposition'], /filename\*=UTF-8''%E8%A7%92%E8%89%B2\.json/)
  assert.equal(JSON.parse(res.body).spec, 'chara_card_v3')
})
test('舞台脚本 HTTP 资源仅在插件注册期间可用，保留旧 URL', async () => {
  const registry = createTavernClientAssets(), handler = handle(registry)
  const request = {host:'localhost:3081', origin:'http://localhost:3081', url:'/api/dsh-tavern/client-assets/skin-overlay.mjs'}
  assert.equal((await call(handler, request)).status, 404)
  const stop = registerStageClientAssets(registry)
  const loaded = await call(handler, request)
  assert.equal(loaded.status, 200)
  assert.equal(loaded.headers['Content-Type'], 'text/javascript; charset=utf-8')
  assert.match(loaded.body, /createSkinOverlayPlayer/)
  stop()
  assert.equal((await call(handler, request)).status, 404)
})

test('独立移动页仅公开三个静态资源，禁止嵌入，不携带宿主客户端', async () => {
  const handler = handle(createTavernClientAssets())
  const get = name => call(handler, { host: 'localhost:3081', url: '/api/dsh-tavern/client-assets/mobile/' + name })
  const html = await get('index.html')
  assert.equal(html.status, 200)
  assert.match(html.headers['Content-Type'], /^text\/html/)
  assert.match(html.headers['Content-Security-Policy'], /frame-ancestors 'none'/)
  assert.equal(html.headers['Referrer-Policy'], 'no-referrer')
  assert.match(html.body, /src="\.\/app\.js"/)
  const js = await get('app.js')
  assert.equal(js.status, 200)
  assert.match(js.headers['Content-Type'], /^text\/javascript/)
  assert.doesNotMatch(js.body, /__ModuleLoader__|@deepseek-ai\/dsh-client-|TavernClientBridge|betterSidebar/)
  assert.equal((await get('app.css')).status, 200)
  assert.equal((await get('app.js.map')).status, 404)
  assert.equal((await get('package.json')).status, 404)
})
