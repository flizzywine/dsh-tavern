import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import './host-runtime-preload.mjs'

const require = createRequire(process.env.DSH_BOOT_MODULE || import.meta.url)
const { HostConnectionService } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-client-connection')).href)

// Host adapters only: apply(), HTTP dispatch, storage, and projections stay real.
// Call from an isolated child process with its own DSH_HOME.
// provide: extra host services, set before any plugin applies (the real Cordis composition reads them once).
export async function createPluginHost({ withTools = false, composition, config, provide = {}, hooks } = {}) {
  globalThis.fetch = async () => new Response('/* test asset */', { headers: { 'content-type': 'text/css' } })
  const { apply } = await import('../../tavern-plugin/lib/index.js')
  const routes = new Map(), nativeRoutes = new Map(), events = new Set(), disposers = []
  const sections = new Map()
  const settings = {
    describe: () => [...sections].map(([ns, row]) => ({ ns, revision: String(row.revision) })),
    installSection(_owner, key, _schema, entry, hooks) {
      const row = { value: entry, revision: 0, hooks }
      sections.set(key, row)
      hooks.setSource(() => row.value)
    },
    async replace(key, value, revision) {
      const row = sections.get(key)
      assert.equal(String(row.revision), revision)
      row.value = row.hooks.validate ? row.hooks.validate(value) : value
      row.revision++
      row.hooks.onChange?.()
    },
  }
  const browserPeer = { principal: { kind: 'owner' }, signal: { aborted: false } }
  const hasRequestRejection = typeof HostConnectionService.prototype.requestRejection === 'function'
  const connection = {
    trustedHosts: [],
    owner: { get: name => services.get(name) },
    peers: new Map(),
    browserPeer,
    admit: HostConnectionService.prototype.admit,
    isTrusted: HostConnectionService.prototype.isTrusted,
    isTrustedRequest: HostConnectionService.prototype.isTrustedRequest,
    browserAuth: { isAuthenticated: req => req.headers.cookie === 'test-cookie', authenticateApi: () => undefined },
    authentication: {
      authenticate: req => req.headers.cookie === 'test-cookie'
        ? { peer: browserPeer }
        : { rejection: 401 },
    },
    ...(hasRequestRejection
      ? { requestRejection(req) { return HostConnectionService.prototype.requestRejection.call(this, req) } }
      : {}),
  }
  const services = new Map([
    ['settings', settings], ['llm', { listProviders: () => [] }],
    ['tokenMeter', { _foldEvent() {} }], ['skills', { registerProvider() {} }],
    ['agentPresets', { resolvedRoots: [] }], ['agents', Object.assign(new Map(), { list() { return [...this.values()] } })], ['sessions', new Map()],
    ['connection', connection],
    ['webServer', { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } }]
  ])
  for (const [name, value] of Object.entries(provide)) services.set(name, value)
  const registeredTools = new Map()
  if (withTools) services.set('tools', {
    get: name => registeredTools.get(name),
    register(tool) {
      assert.ok(!registeredTools.has(tool.name), 'duplicate tool: ' + tool.name)
      registeredTools.set(tool.name, tool)
      return () => registeredTools.delete(tool.name)
    }
  })
  let disableAssets
  const dispose = async () => { for (const callback of disposers.reverse()) await callback() }
  try {
    if (composition) {
      const { Context } = await import('@deepseek-ai/cordis')
      const ctx = new Context()
      disposers.push(() => ctx.fiber.dispose())
      services.set('connection', { ...services.get('connection'), fetch: { register(route) {
        assert.ok(!nativeRoutes.has(route.path), 'duplicate native route: ' + route.path)
        nativeRoutes.set(route.path, route.fetch)
        return () => nativeRoutes.delete(route.path)
      } } })
      // 4b698c256 (upstream web research): apply reads the host's tool registry; the real host always provides it.
      if (!services.has('tools')) services.set('tools', { get: () => undefined, register: () => () => {} })
      for (const [name, value] of services) ctx.provide(name, value)
      // External host services are adapters; both owners and their optional
      // registration/disposal run in real Cordis, in generated entry order.
      for (const entry of composition.entries.filter(entry => ['dsh-tavern', 'dsh-asset-library', 'dsh-tavern-stage'].includes(entry.id))) {
        if (entry.disabled) continue
        const plugin = await import(composition.modules.get(entry.name) || entry.name)
        const fiber = ctx.plugin(plugin, composition.configFor(entry))
        await fiber.await()
        if (entry.id === 'dsh-asset-library') disableAssets = async () => {
          await fiber.dispose()
          assert.equal(ctx.get('assetLibrary'), undefined, 'Cordis removes the optional service')
          services.delete('assetLibrary')
        }
      }
      await new Promise(resolve => setImmediate(resolve))
      for (const name of ['assetLibrary', 'tavernSessionSignals']) {
        if (ctx.get(name)) services.set(name, ctx.get(name))
      }
    } else {
      const ctx = {
        fiber: { name: 'dsh-tavern' },
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        // Like the Cordis service proxy: the tavern service sees the calling context (its fiber names the caller).
        get(name) { const value = services.get(name); return name === 'tavern' && value ? Object.assign(Object.create(value), { ctx: this }) : value },
        inject(names, callback) { if (names.every(name => services.has(name))) return callback(this) },
        llm: services.get('llm'),
        settings: services.get('settings'),
        // The host's tool registry is a context property at apply time (lib/tools/web-access.js reads it directly).
        tools: services.get('tools') || { get: () => undefined, register: () => () => {} },
        // Cordis returns the effect's disposer; the stage's runtime control disposes its effects on disable.
        effect(callback) {
          const stop = callback()
          if (typeof stop !== 'function') return () => {}
          disposers.push(stop)
          return () => { const at = disposers.indexOf(stop); if (at >= 0) { disposers.splice(at, 1); stop() } }
        },
        on(name, handler, options) {
          events.add(name)
          const handlers = hooks?.get(name) || []
          if (hooks) {
            if (options?.prepend) handlers.unshift(handler)
            else handlers.push(handler)
            hooks.set(name, handlers)
          }
          return () => {
            events.delete(name)
            const index = handlers.indexOf(handler)
            if (index >= 0) handlers.splice(index, 1)
          }
        },
        provide(name,value) {services.set(name,value);return () => {if(services.get(name)===value)services.delete(name)}}
      }
      await apply(ctx)
      if(config?.stage !== false) {
        const stage=await import('../../tavern-plugin/packages/dsh-tavern-stage/lib/index.js')
        // Like Cordis: the stage applies on its own fiber.
        const stageCtx = Object.assign(Object.create(ctx), { fiber: { name: stage.name } })
        // Preserve the stage entry's own runtime loader when a fixture supplies controlled service bindings.
        if (config?.stageFactories) {
          const control = ctx.get('tavernStageControl')
          stageCtx.get = name => name !== 'tavernStageControl' ? ctx.get.call(stageCtx, name) : { ...control,
            install: load => control.install(async () => {
              const runtime = await load()
              return { createStageRuntime: core => runtime.createStageRuntime(core, config.stageFactories) }
            }) }
        }
        await stage.apply(stageCtx)
      }
      await new Promise(resolve => setImmediate(resolve))
    }
  } catch (error) { await dispose(); throw error }
  async function post(route, url, args, headers) {
    const req = Readable.from([Buffer.from(JSON.stringify(args))])
    Object.assign(req, { method: 'POST', url, headers: { host: 'localhost:3081', cookie: 'test-cookie', ...headers } })
    let status, body
    const peer = !hasRequestRejection && req.headers.cookie === 'test-cookie' ? browserPeer : undefined
    await routes.get(route)(req, { writeHead(code) { status = code }, end(value) { body = value } }, peer)
    assert.equal(status, 200, body)
    return JSON.parse(body)
  }
  return {
    services, events, registeredTools, dispose, nativeRoutes, disableAssets,
    async readSessionResource(token) {
      const req = { method: 'GET', url: '/api/dsh-tavern/session-resource?cap=' + encodeURIComponent(token),
        headers: { host: 'localhost:3081', origin: 'null' } }
      let status, body
      await routes.get('/api/dsh-tavern')(req, { writeHead(code) { status = code }, end(value) { body = value } })
      return { status, body }
    },
    async compat(sessionId, url, args = {}, headers = {}) {
      return post(routes.has(url) ? url : url.slice(0, url.lastIndexOf('/')), url, args, {
        ...headers, 'content-type': 'application/json', 'x-dsh-tavern-session-id': sessionId,
      })
    },
    async rpc(method, args = {}, headers = {}) {
      const result = await post('/api/dsh-tavern', '/api/dsh-tavern/' + method, args, headers)
      assert.equal(result.ok, true, result.error)
      return result
    }
  }
}
