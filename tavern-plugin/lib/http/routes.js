import { MAX_PLUGIN_DATA } from '../domain/plugin-data-store.js'
import { bodyGenerationFailure } from '../domain/body-generation-failure.js'
import { createReadStream } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { FULL_PROMPT_TEMPLATE_ASSET_PREFIX, readFullPromptTemplateAsset } from '../domain/full-prompt-template-assets.js'
import { OFFICIAL_MVU_VERSION, readOfficialMvuBundle } from '../domain/official-mvu-assets.js'
import { TAVERN_CLIENT_ASSET_PREFIX, readTavernClientAsset } from '../domain/tavern-client-assets.js'
import { serveAssetFile } from '../http-file.js'
import { DEFAULT_RUNTIME_ASSETS, TAVERN_RUNTIME_ASSET_PREFIX, readTavernRuntimeAsset, resolveTavernRuntimeAsset } from '../domain/tavern-runtime-assets.js'
import { observeHttpRequests } from '../domain/http-performance-diagnostics.js'
import { projectCachedResourceBody, StaticAssetError } from '../domain/tavern-static-resource-cache.js'
import { redactMvuLoadError } from '../domain/mvu-diagnostics.js'
import { pluginMediaRange, slicePluginMediaStream } from '../domain/plugin-media.js'
import { PLUGIN_ASSET_PREFIX } from '../domain/plugin-assets.js'
import { PLUGIN_PACK_ASSET_PREFIX } from '../domain/plugin-pack-assets.js'
import { connectionRequestRejection, isTrustedHostRequest } from './host-fence.js'
import { isSameOriginRequest, requestAuthorityOrigin } from './request-origin.js'
import { createTavernWsRpcServer, TAVERN_WS_RPC_PATH } from './ws-rpc.js'
import { registerStCompatGatewayRoutes } from '../st-compat/http-gateway.js'
import ttsMessages from '../../packages/dsh-presentation-protocol/src/tts-messages.cjs'
const { describeTtsError } = ttsMessages

// A 50 MiB save/skill ZIP expands to 69,905,068 base64 bytes, plus its JSON envelope.
export const DEFAULT_RPC_BODY_LIMIT = 80 * 1024 * 1024
// Plugin data is already JSON, with a small allowance for owner/op and envelope.
export const PLUGIN_DATA_RPC_BODY_LIMIT = MAX_PLUGIN_DATA + 64 * 1024

const gzipCache = new WeakMap()

function acceptsGzip(req) {
  return /\bgzip\b/i.test(String(req?.headers?.['accept-encoding'] || ''))
}

function etagMatches(header, etag) {
  if (!etag || !header) return false
  return String(header).split(',').some(tag => {
    const trimmed = tag.trim()
    return trimmed === '*' || trimmed.replace(/^W\//, '') === etag
  })
}

function cachedGzip(body) {
  if (!Buffer.isBuffer(body) || body.length < 1024) return null
  let gz = gzipCache.get(body)
  if (gz === undefined) {
    gz = gzipSync(body, { level: 6 })
    gzipCache.set(body, gz)
  }
  return gz
}

function waitForWritable(res) {
  return new Promise(resolve => {
    const settle = () => {
      res.off('drain', settle)
      res.off('close', settle)
      resolve()
    }
    res.once('drain', settle)
    res.once('close', settle)
  })
}

export function registerTavernHttpRoutes({
  ctx,
  clientAssets,
  widgetService,
  dispatch,
  fileResources,
  helperHistoryAccess,
  mobileCardImport,
  performanceDiagnostics,
  requestPerformance,
  runtimeGeneration,
  runtimeReadiness,
  runtimeAssets,
  readPluginMediaFile,
  readPluginGalleryImage,
  pluginAssets,
  pluginPackAssets,
  paperTheater,
  sessionResources,
  str,
  tavernRemoteAssets,
  tavernStaticResources,
  castAssets,
  exportCardFile,
  assetPacks,
  uploads,
  offlineUpdateUploads,
  transferExports,
  exposeHandler,
  stCompatGateway,
}) {
  const isFigureVoiceMethod = method => /^(?:getFigureVoiceEditor|listFigureVoiceChoices|assignFigureVoice|previewFigureVoice|openFigureVoicePreview|closeFigureVoicePreview)$/.test(method)
  const isAssetGenerationMethod = method => /^(?:prepareAssetGeneration|generateAssetCandidate|getAssetGenerationJob|cancelAssetGenerationJob|listAssetCandidates|readAssetCandidate|rejectAssetCandidate|retryAssetCandidateSave|acceptAssetCandidate|listAssetGenStyles)$/.test(method)
  const isGameplayMethod = method => method.startsWith('gameplay.')
  const isSceneImageMethod = method => /^(?:listSceneImageHistory|removeSceneImageHistory)$/.test(method)

  function assertTavernRpcBodyBytes(method, byteLength) {
    // Scene-image calls carry ids only: a gallery batch delete of 500 items fits easily.
    const sceneImageBodyLimit = 256 * 1024
    const rpcBodyLimit = method === 'pluginData' ? PLUGIN_DATA_RPC_BODY_LIMIT : DEFAULT_RPC_BODY_LIMIT
    if (byteLength > rpcBodyLimit) throw new Error(method === 'pluginData' ? '插件数据请求超过 256 MiB 及封装大小限制' : 'RPC request exceeds 80 MiB')
    if (isAssetGenerationMethod(method) && byteLength > (method === 'prepareAssetGeneration' ? 45 * 1024 * 1024 : 16384)) throw new Error('素材生成请求过大')
    if (isGameplayMethod(method) && byteLength > 2 * 1024 * 1024) throw new Error('游戏 API 请求超过 2 MB')
    if (isSceneImageMethod(method) && byteLength > sceneImageBodyLimit) {
      throw new Error('图片请求数据超过 256 KB 大小限制，请减少一次批量删除的图片后重试。')
    }
  }

  function serializeTavernRpcError(method, err) {
    const voiceCode = isFigureVoiceMethod(method) ? (/^[A-Z_]+$/.test(err?.code || '') ? err.code : 'REQUEST_FAILED') : undefined
    if (voiceCode) ctx.logger?.warn(`[voice-rpc] ${method} ${voiceCode}`)
    return JSON.stringify({
      ok: false,
      error: voiceCode ? describeTtsError(voiceCode) : err?.failure ? bodyGenerationFailure(err).message : str(err && err.message || err),
      errorCode: voiceCode || (typeof err?.code === 'string' ? err.code : undefined),
      // A validator names the field it rejected (asset-pack-json.js fail): the page can say which one.
      ...(typeof err?.path === 'string' && err.path ? { errorPath: err.path } : {}),
      ...(err?.failure ? { failure: bodyGenerationFailure(err) } : {}),
      ...(method.startsWith('managedMod') && err?.details ? { errorDetails: err.details } : {}),
    })
  }

  async function executeTavernJsonRpc({ method, rawBody, byteLength, trustedOrigin }) {
    try {
      assertTavernRpcBodyBytes(method, byteLength)
      let args = {}
      try {
        args = rawBody.trim() === '' ? {} : JSON.parse(rawBody)
      } catch {
        return JSON.stringify({ ok: false, error: 'bad json', errorCode: 'BAD_JSON' })
      }
      const readiness = await runtimeReadiness
      if (readiness && !readiness.ok) throw readiness.error
      const result = await dispatch(method, args, { origin: trustedOrigin })
      const reply = Object.assign({ ok: true }, result, { runtimeGeneration })
      return requestPerformance ? requestPerformance.serialize(method, args?.sessionId, reply) : JSON.stringify(reply)
    } catch (err) {
      return serializeTavernRpcError(method, err)
    }
  }

  function classifyTavernRequest(method, rawUrl) {
    const resolvedMethod = method || 'GET'
    const parsed = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl ?? '/'), 'http://x')
    const pathname = decodeURIComponent(parsed.pathname)
    const cachedAssetMatch = /^\/api\/dsh-tavern\/remote-assets\/([0-9a-f]{64})(?:\/[^/]*)?$/i.exec(pathname)
    const readsStaticAsset = resolvedMethod === 'GET' && pathname === '/api/dsh-tavern/static-assets'
    const readsFullTemplate = resolvedMethod === 'GET' && pathname.startsWith(FULL_PROMPT_TEMPLATE_ASSET_PREFIX)
    const readsOfficialMvu = resolvedMethod === 'GET' && pathname === OFFICIAL_MVU_VERSION.assetUrl
    const readsRuntimeAsset = (resolvedMethod === 'GET' || resolvedMethod === 'HEAD') && pathname.startsWith(TAVERN_RUNTIME_ASSET_PREFIX)
    const readsClientAsset = resolvedMethod === 'GET' && pathname.startsWith(TAVERN_CLIENT_ASSET_PREFIX)
    const readsPluginAsset = (resolvedMethod === 'GET' || resolvedMethod === 'HEAD') && pathname.startsWith(PLUGIN_ASSET_PREFIX)
    const readsCachedAsset = resolvedMethod === 'GET' && Boolean(cachedAssetMatch)
    const castImage = resolvedMethod === 'GET' && pathname === '/api/dsh-tavern/cast-asset' ? parsed.searchParams : null
    const embeddedImage = Boolean(castImage?.has('access'))
    const readsCapability = resolvedMethod === 'GET' && (embeddedImage || ['/api/dsh-tavern/session-resource', '/api/dsh-tavern/helper-history'].includes(pathname))
    const cookieFree = readsCapability || readsCachedAsset || readsStaticAsset || readsOfficialMvu || readsFullTemplate || readsRuntimeAsset || readsClientAsset || readsPluginAsset
    return {
      parsed,
      pathname,
      cachedAssetMatch,
      readsStaticAsset,
      readsFullTemplate,
      readsOfficialMvu,
      readsRuntimeAsset,
      readsClientAsset,
      readsPluginAsset,
      readsCachedAsset,
      castImage,
      embeddedImage,
      readsCapability,
      cookieFree,
    }
  }

  function isCookieFreeTavernRequest(request) {
    try {
      return classifyTavernRequest(request?.method, request?.url).cookieFree
    } catch {
      return false
    }
  }

  function handleVersionRequest(req, res) {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    if (pathname !== '/version') { res.writeHead(404); res.end('not found'); return }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(req.headers?.origin === 'null' ? { 'Access-Control-Allow-Origin': '*' } : {}),
    })
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ pkgVersion: '1.12.14' }))
  }

  const webServer = ctx.get('webServer')
  if (webServer !== undefined) {
    ctx.effect(() => observeHttpRequests(webServer.server, snapshot => performanceDiagnostics.http(snapshot)))
    // DSH 0.2.3+ applies Connection's source checks to anonymous routes too, which
    // blocks sandboxed card iframes (Origin: null / Sec-Fetch-Site: cross-site).
    // Admit only Tavern's own anonymous/capability reads here after verifying Host and Origin.
    ctx.on?.('webserver/authorize', (request, policy) => {
      if (policy !== 'anonymous') return
      const origin = request?.headers?.origin
      const isOpaqueCrossSite = origin === 'null' || (origin === undefined && request?.headers?.['sec-fetch-site'] === 'cross-site')
      if (!isOpaqueCrossSite) return
      const pathname = request?.url?.pathname
      const isVersionProbe = pathname === '/version' && (request.method === 'GET' || request.method === 'HEAD')
      const isCookieFree = !isVersionProbe && typeof pathname === 'string' && pathname.startsWith('/api/dsh-tavern/') && isCookieFreeTavernRequest(request)
      if (!isVersionProbe && !isCookieFree) return
      if (!isTrustedHostRequest(request, ctx.get('connection')?.trustedHosts, webServer.host)) {
        return { kind: 'deny', status: 403 }
      }
      if (!isSameOriginRequest({ host: request.headers?.host, origin }) && origin !== 'null') {
        return { kind: 'deny', status: 403 }
      }
      return { kind: 'allow' }
    }, { prepend: true })
    // Fixed SillyTavern compatibility version for card-script feature probes.
    ctx.effect(() => {
      return webServer.register({
        kind: 'prefix',
        path: '/version',
        auth: 'anonymous',
        handler: async (req, res) => { handleVersionRequest(req, res) }
      })
    })
    ctx.effect(() => webServer.register({
      kind: 'prefix',
      path: '/api/dsh-tavern',
      auth: request => isCookieFreeTavernRequest(request) ? 'anonymous' : 'required',
      handler: (req, res, peer) => handleTavernRequest(req, res, true, peer)
    }), 'dsh-tavern: web route')
    if (stCompatGateway) {
      ctx.effect(() => registerStCompatGatewayRoutes(webServer, stCompatGateway, { ctx }), 'dsh-tavern: st-compat virtual backend')
    }
    if (typeof webServer.registerUpgrade === 'function') {
      const wsRpcServer = createTavernWsRpcServer({
        ctx,
        executeRpc: executeTavernJsonRpc,
        maxFrameBytes: Math.max(DEFAULT_RPC_BODY_LIMIT, PLUGIN_DATA_RPC_BODY_LIMIT) + 65536,
      })
      ctx.effect(() => {
        const unregister = webServer.registerUpgrade({
          path: TAVERN_WS_RPC_PATH,
          auth: 'required',
          handler: (req, socket, head, peer) => wsRpcServer.handleUpgrade(req, socket, head, peer),
        })
        return () => {
          unregister?.()
          wsRpcServer.close()
        }
      }, 'dsh-tavern: ws rpc route')
      ctx.inject?.(['ttsEnabledState'], child => {
        const state = child.get('ttsEnabledState')
        if (!state || typeof state.get !== 'function' || typeof state.subscribe !== 'function') return
        child.effect(() => wsRpcServer.registerTopic('tts-enabled', ({ push }) => {
          push({ enabled: Boolean(state.get()) })
          return state.subscribe(enabled => {
            push({ enabled: Boolean(enabled) })
          })
        }), 'dsh-tavern: ws tts-enabled topic')
      })
      ctx.inject?.(['assetPackFeed'], child => {
        const feed = child.get('assetPackFeed')
        if (!feed || typeof feed.read !== 'function' || typeof feed.subscribe !== 'function') return
        child.effect(() => wsRpcServer.registerTopic('asset-pack-changes', ({ args, push }) => {
          let cursor = Number.isSafeInteger(args?.since) && args.since >= 0 ? args.since : 0
          const initial = feed.read(cursor)
          cursor = initial.sequence
          push({ ...feed.capabilities(), feed: initial })
          return feed.subscribe(() => {
            const next = feed.read(cursor)
            cursor = next.sequence
            push({ feed: next })
          })
        }), 'dsh-tavern: ws asset-pack-changes topic')
      })
    }
  }
  // The script executor validates the method and pins the session before reaching this entry.
  exposeHandler?.((req, res) => handleTavernRequest(req, res, false))

  async function handleTavernRequest(req, res, external = true, peer = undefined) {
      {
        let classified
        try { classified = classifyTavernRequest(req.method, req.url) }
        catch { res.writeHead(400); res.end('invalid URL'); return }
        const {
          pathname,
          cachedAssetMatch,
          readsStaticAsset,
          readsFullTemplate,
          readsOfficialMvu,
          readsRuntimeAsset,
          readsClientAsset,
          readsPluginAsset,
          readsCachedAsset,
          castImage,
          embeddedImage,
          cookieFree,
        } = classified
        if (external) {
          if (cookieFree) {
            if (!isTrustedHostRequest(req, ctx.get('connection')?.trustedHosts, webServer?.host)) {
              res.writeHead(403); res.end('forbidden'); return
            }
          } else {
            const rejection = connectionRequestRejection(ctx.get('connection'), req, { peer, ctx })
            if (rejection) {
              res.writeHead(rejection)
              res.end(rejection === 401 ? 'unauthorized' : rejection === 503 ? 'service unavailable' : 'forbidden')
              return
            }
          }
        }
        const origin = req.headers.origin
        if (!isSameOriginRequest({ host: req.headers.host, origin }) && !(cookieFree && origin === 'null')) {
          res.writeHead(403); res.end('forbidden'); return
        }
        if (pathname === '/api/dsh-tavern/session-resource' && req.method === 'GET') {
          const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, max-age=600',
            'Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}
          try {
            const json = await sessionResources.read(new URL(req.url, 'http://localhost').searchParams.get('cap'))
            res.writeHead(200, headers); res.end(json)
          } catch (_) {
            res.writeHead(403, {...headers, 'Cache-Control':'no-store'})
            res.end(JSON.stringify({error:'Resource unavailable; refresh the session'}))
          }
          return
        }
        if (pathname === '/api/dsh-tavern/helper-history' && req.method === 'GET') {
          const target = new URL(req.url, 'http://localhost')
          const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}
          try {
            const result = await helperHistoryAccess.read(target.searchParams.get('cap'), Number(target.searchParams.get('from')), Number(target.searchParams.get('to')))
            res.writeHead(200,headers); res.end(JSON.stringify(result))
          } catch (_) { res.writeHead(403,headers); res.end(JSON.stringify({error:'History unavailable; refresh the session'})) }
          return
        }
        // Voice grants and paid asset generation also refuse any cross-site browser marker.
        // The desktop app forwards authenticated requests without Origin or Sec-Fetch-Site.
        const figureVoiceRoute = /^\/api\/dsh-tavern\/(?:getFigureVoiceEditor|listFigureVoiceChoices|assignFigureVoice|previewFigureVoice|openFigureVoicePreview|closeFigureVoicePreview)$/.test(pathname)
        const assetGenerationRoute = /^\/api\/dsh-tavern\/(?:prepareAssetGeneration|generateAssetCandidate|getAssetGenerationJob|cancelAssetGenerationJob|listAssetCandidates|readAssetCandidate|rejectAssetCandidate|retryAssetCandidateSave|acceptAssetCandidate|listAssetGenStyles)$/.test(pathname)
        if ((figureVoiceRoute || assetGenerationRoute) && !isSameOriginRequest({ host: req.headers.host, origin, fetchSite: req.headers['sec-fetch-site'] })) {
          res.writeHead(403); res.end('forbidden'); return
        }
        const gameplayRoute = pathname.startsWith('/api/dsh-tavern/gameplay.')
        // The gallery: listing and deleting the pictures plugins attached.
        const sceneImageRoute = /^\/api\/dsh-tavern\/(?:listSceneImageHistory|removeSceneImageHistory)$/.test(pathname)
        if (req.method === 'GET' && pathname === '/api/dsh-tavern/runtime-generation') {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store, max-age=0'
          })
          res.end(JSON.stringify({ ok: true, runtimeGeneration }))
          return
        }
        try {
          if (readsFullTemplate) {
            const asset = await readFullPromptTemplateAsset(pathname)
            if (!asset) { res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }); res.end('not found'); return }
            const headers = { 'Content-Type': asset.mediaType,
              'ETag': asset.etag, 'Cache-Control': 'no-cache', 'Vary': 'Accept-Encoding', 'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff' }
            if (etagMatches(req.headers['if-none-match'], asset.etag)) {
              res.writeHead(304, headers); res.end(); return
            }
            const gz = acceptsGzip(req) ? cachedGzip(asset.body) : null
            const payload = gz && gz.length < asset.body.length ? gz : asset.body
            res.writeHead(200, { ...headers, ...(payload === gz ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': payload.length })
            res.end(payload)
            return
          }
          if (readsClientAsset) {
            const asset = await (clientAssets ? clientAssets.read(pathname) : readTavernClientAsset(pathname))
            if (asset === undefined) {
              res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' })
              res.end('not found')
              return
            }
            const headers = {
              'Content-Type': asset.mediaType,
              'Cache-Control': 'no-cache',
              'Vary': 'Accept-Encoding',
              ...(asset.etag ? { 'ETag': asset.etag } : {}),
              'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin',
              'X-Content-Type-Options': 'nosniff'
            }
            if (asset.etag && etagMatches(req.headers['if-none-match'], asset.etag)) {
              res.writeHead(304, headers)
              res.end()
              return
            }
            const gz = acceptsGzip(req) ? (asset.gzip || (/^(?:text\/|application\/javascript|application\/json)/i.test(asset.mediaType) ? cachedGzip(asset.body) : null)) : null
            const payload = gz && gz.length < asset.body.length ? gz : asset.body
            res.writeHead(200, { ...headers, ...(payload === gz ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': payload.length })
            res.end(payload)
            return
          }
          if (readsPluginAsset) {
            const asset = pluginAssets ? await pluginAssets.read(pathname) : undefined
            if (asset === undefined) { res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }); res.end('not found'); return }
            // Opened directly (an SVG, say), an asset runs no script with the page's rights.
            const headers = { 'Content-Type': asset.mediaType, 'Accept-Ranges': 'bytes', ETag: asset.etag, 'Cache-Control': 'no-cache',
              'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox' }
            if (req.headers['if-none-match'] === asset.etag) { res.writeHead(304, headers); res.end(); return }
            const range = pluginMediaRange(req.headers.range, asset.length)
            if (range && range.invalid) { res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + asset.length }); res.end(); return }
            const start = range ? range.start : 0, end = range ? range.end : asset.length - 1
            res.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': Math.max(0, end - start + 1), ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + asset.length } : {}) })
            if (req.method === 'HEAD' || end < start) { res.end(); return }
            const stream = asset.stream(start, end)
            res.on('close', () => stream.destroy())
            stream.on('error', () => res.destroy())
            stream.pipe(res)
            return
          }
          if (readsRuntimeAsset) {
            // The stage kit is unversioned fork code and user-installed runtimes (Spine, Live2D) may be replaced; pinned vendor files stay immutable.
            const cacheControl = pathname.includes('/stage-kit/') || pathname.endsWith('/pixi-spine.js') || pathname.includes('/runtime-assets/live2d/') ? 'no-cache' : 'public, max-age=31536000, immutable'
            // Optional Pixi/Three/FontAwesome binaries are omitted from runtime.zip to keep installs small:
            // fetch and SHA-256-verify them on first use, then serve the verified copy from the vendor cache.
            const relative = decodeURIComponent(pathname.slice(TAVERN_RUNTIME_ASSET_PREFIX.length))
            const expected = Object.prototype.hasOwnProperty.call(DEFAULT_RUNTIME_ASSETS, relative) ? DEFAULT_RUNTIME_ASSETS[relative] : undefined
            if (expected) {
              const asset = await readTavernRuntimeAsset(pathname, runtimeAssets)
              const headers = { 'Content-Type': asset.mediaType, 'Content-Length': asset.body.length, ETag: '"' + expected.sha256 + '"', 'Cache-Control': cacheControl,
                'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff' }
              if (etagMatches(req.headers['if-none-match'], headers.ETag)) { res.writeHead(304, headers); res.end(); return }
              res.writeHead(200, headers)
              if (req.method === 'HEAD') { res.end(); return }
              res.end(asset.body)
              return
            }
            const asset = await resolveTavernRuntimeAsset(pathname)
            await serveAssetFile(req, res, asset.file, asset.mediaType, cacheControl,
              { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' })
            return
          }
          const readiness = await runtimeReadiness
          if (!readiness.ok) throw readiness.error
          
          if (castImage) {
            const card = castImage.get('card'), file = castImage.get('file')
            const permitted = castAssets && (!embeddedImage || castAssets.hasImageAccess(card, file, castImage.get('access')))
            const image = permitted ? await castAssets.readImage(card, file, { embedded: embeddedImage }) : undefined
            if (image === undefined) { res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }); res.end('not found'); return }
            // Content-addressed file names: a URL never changes what it serves.
            res.writeHead(200, { 'Content-Type': image.mediaType, 'Content-Length': image.bytes.byteLength, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
              ...(embeddedImage ? { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Referrer-Policy': 'no-referrer' } : {}) })
            res.end(image.bytes)
            return
          }
          // Big files (DSH cards) arrive as a raw body and wait on disk for the call that uses them.
          if (req.method === 'POST' && pathname === '/api/dsh-tavern/card-upload') {
            let reply
            try { const upload = await uploads.receive(req); reply = { ok: true, uploadId: upload.id, size: upload.size } }
            catch (error) { reply = { ok: false, error: String(error?.message || error) } }
            res.writeHead(reply.ok ? 200 : 413, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' })
            res.end(JSON.stringify(reply))
            return
          }
          if (req.method === 'POST' && pathname === '/api/dsh-tavern/offline-update-upload') {
            let reply, status = 200
            try {
              if (!offlineUpdateUploads) throw new Error('离线升级上传服务未就绪')
              const upload = await offlineUpdateUploads.receive(req)
              reply = { ok: true, uploadId: upload.id, size: upload.size }
            } catch (error) {
              status = error?.code === 'TAVERN_UPLOAD_TOO_LARGE' ? 413 : 400
              reply = { ok: false, error: String(error?.message || error) }
            }
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' })
            res.end(JSON.stringify(reply))
            return
          }
          if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/dsh-tavern/pack-file') {
            const query = new URL(req.url, 'http://x').searchParams
            const found = assetPacks ? await assetPacks.file(query.get('pack'), query.get('v'), query.get('path')) : undefined
            if (found === undefined) { res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }); res.end('not found'); return }
            // Files are addressed by content; anything not on the inline list is an inert download.
            const headers = { 'Content-Type': found.mediaType, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
              ...(found.inline ? {} : { 'Content-Disposition': 'attachment', 'Content-Security-Policy': "sandbox; default-src 'none'" }) }
            const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''))
            let start = 0, end = found.size - 1
            if (range && (range[1] || range[2])) {
              if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])) } else start = Math.max(0, found.size - Number(range[2]))
              if (start > end || start >= found.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + found.size }); res.end(); return }
              res.writeHead(206, { ...headers, 'Content-Range': 'bytes ' + start + '-' + end + '/' + found.size, 'Content-Length': end - start + 1 })
            } else res.writeHead(200, { ...headers, 'Content-Length': found.size })
            if (req.method === 'HEAD' || found.size === 0) { res.end(); return }
            createReadStream(found.path, { start, end }).on('error', () => res.destroy()).pipe(res)
            return
          }
          if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/dsh-tavern/paper-preview') {
            const html = await paperTheater?.previewPage?.().catch(() => null)
            if (!html) { res.writeHead(404); res.end(); return }
            const bytes = Buffer.from(html, 'utf8')
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': bytes.length, 'Cache-Control': 'private, no-store',
              'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' })
            res.end(req.method === 'HEAD' ? undefined : bytes)
            return
          }
          if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/dsh-tavern/paper-media') {
            const params = new URL(req.url, 'http://localhost').searchParams
            const media = params.has('print')
              ? await paperTheater?.print?.(params.get('print')).catch(() => null)
              : await paperTheater?.media(params.get('sessionId'), params.get('key')).catch(() => null)
            if (!media) { res.writeHead(404); res.end(); return }
            res.writeHead(200, { 'Content-Type': media.mime, 'Content-Length': media.bytes.length,
              'Cache-Control': media.immutable ? 'public, max-age=31536000, immutable' : 'private, no-store',
              'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': 'sandbox' })
            res.end(req.method === 'HEAD' ? undefined : media.bytes)
            return
          }
          if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/dsh-tavern/paper-pack-export') {
            try {
              if (!paperTheater?.exportPack) throw new Error('纸上剧场导出服务未就绪')
              const params = new URL(req.url, 'http://localhost').searchParams
              const scope = params.get('scope') === 'selected' ? 'selected' : 'group'
              const meta = {}
              for (const k of ['id', 'name', 'description', 'version', 'author', 'license']) {
                const v = params.get(k)
                if (v) meta[k] = v
              }
              const packed = await paperTheater.exportPack({
                sessionId: params.get('sessionId') || '',
                scope,
                groupId: params.get('groupId') || '',
                meta
              })
              const dlName = packed.filename || 'paper-pack.dshpt'
              res.writeHead(200, {
                'Content-Type': 'application/octet-stream',
                'Content-Length': packed.bytes.length,
                'Cache-Control': 'private, no-store',
                'X-Content-Type-Options': 'nosniff',
                'Cross-Origin-Resource-Policy': 'same-origin',
                'Content-Disposition': 'attachment; filename="paper-pack.dshpt"; filename*=UTF-8\'\'' + encodeURIComponent(dlName)
              })
              res.end(req.method === 'HEAD' ? undefined : packed.bytes)
            } catch (error) {
              res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
              res.end(String(error?.message || error))
            }
            return
          }
          if (req.method === 'POST' && pathname === '/api/dsh-tavern/paper-pack-import') {
            const MAX_BYTES = 64 * 1024 * 1024
            try {
              if (!paperTheater?.inspectPack) throw new Error('纸上剧场导入服务未就绪')
              const params = new URL(req.url, 'http://localhost').searchParams
              const sessionId = params.get('sessionId') || ''
              const inputName = params.get('filename') || ''
              const declared = Number(req.headers['content-length'] || 0)
              if (Number.isFinite(declared) && declared > MAX_BYTES) {
                throw Object.assign(new Error('素材包超过 64 MiB 上限'), { status: 413 })
              }
              const chunks = []
              let received = 0
              for await (const chunk of req) {
                received += chunk.length
                if (received > MAX_BYTES) {
                  throw Object.assign(new Error('素材包超过 64 MiB 上限'), { status: 413 })
                }
                chunks.push(chunk)
              }
              const preview = await paperTheater.inspectPack({
                sessionId,
                bytes: Buffer.concat(chunks),
                filename: inputName
              })
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
              res.end(JSON.stringify({ ok: true, preview }))
            } catch (error) {
              const status = error?.status === 413 ? 413 : 400
              res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
              res.end(JSON.stringify({ ok: false, error: String(error?.message || error) }))
            }
            return
          }
          // A file of a 其他 folder in its card's pack, for the card's plugin (tavernUi.packAssetUrl), resolved again on every request.
          if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith(PLUGIN_PACK_ASSET_PREFIX)) {
            const file = pluginPackAssets ? await pluginPackAssets.open(pathname) : undefined
            if (file === undefined) { res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }); res.end('not found'); return }
            const headers = { ETag: file.etag, 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': 'sandbox' }
            if (String(req.headers['if-none-match'] || '').split(',').some(tag => tag.trim() === file.etag)) { res.writeHead(304, headers); res.end(); return }
            const { bytes, mediaType } = await file.read()
            res.writeHead(200, { ...headers, 'Content-Type': mediaType, 'Content-Length': bytes.length })
            res.end(req.method === 'HEAD' ? undefined : bytes)
            return
          }
          if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/api/dsh-tavern/transfer-export' || pathname.startsWith('/api/dsh-tavern/transfer-export/'))) {
            const token = new URL(req.url, 'http://x').searchParams.get('token') || ''
            const found = transferExports ? await transferExports.take(token) : null
            if (!found) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
              res.end('export expired')
              return
            }
            // 名字优先取服务端记录；URL 路径段只是给下载器的兜底（见 rpc 里 downloadUrl 的注释）。
            const requested = pathname.slice('/api/dsh-tavern/transfer-export/'.length)
            const name = String(found.filename || requested || 'DSH酒馆备份.dshtransfer').replace(/[\/:*?"<>|\r\n]/g, '_')
            const extMatch = /\.([a-zA-Z0-9]{1,16})$/.exec(name)
            const ext = extMatch ? extMatch[1].toLowerCase() : 'bin'
            const asciiFallback = 'tavern-export.' + ext
            res.writeHead(200, {
              'Content-Type': ext === 'jsonl' ? 'application/x-ndjson; charset=utf-8' : 'application/zip',
              'Content-Length': found.bytes,
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
              // ASCII 名给只认 filename= 的下载器，filename* 给浏览器，路径段给 Android WebView。
              'Content-Disposition': 'attachment; filename="' + asciiFallback + '"; filename*=UTF-8\'\'' + encodeURIComponent(name)
            })
            if (req.method === 'HEAD' || found.bytes === 0) { res.end(); return }
            const stream = found.stream()
            // 下载完不删：内嵌 WebView 或浏览器可能中途放弃第一次请求，用户刷新后还会再点。
            // 文件按 token 有效期由 sweep 收掉，这里只中断本次流。
            res.on('close', () => { stream.destroy(); void transferExports.sweep() })
            stream.on('error', () => res.destroy()).pipe(res)
            return
          }
          // Native .dshcard is the default for existing callers. Only it accepts pack and figure selections.
          if (req.method === 'GET' && pathname === '/api/dsh-tavern/card-export') {
            let file
            try {
              const query = new URL(req.url, 'http://x').searchParams
              let excludeFigures, packIds, books
              try { packIds = query.has('packIds') ? JSON.parse(query.get('packIds')) : undefined }
              catch { throw Object.assign(new Error('packIds 不是有效的 JSON 数组'), { code: 'TAVERN_EXPORT_INVALID' }) }
              // worldBooks: the bound books the exported card carries (every format); by default all of them.
              try { books = query.has('worldBooks') ? JSON.parse(query.get('worldBooks')) : undefined }
              catch { throw Object.assign(new Error('worldBooks 不是有效的 JSON 数组'), { code: 'TAVERN_EXPORT_INVALID' }) }
              try { excludeFigures = JSON.parse(query.get('excludeFigures') || '[]') }
              catch { throw Object.assign(new Error('excludeFigures 不是有效的 JSON 数组'), { code: 'TAVERN_EXPORT_INVALID' }) }
              file = await exportCardFile(query.get('path'), { format: query.get('format') ?? undefined, excludeFigures, packIds, ...(books !== undefined ? { books } : {}) })
            } catch (error) {
              const status = error?.code === 'TAVERN_EXPORT_INVALID' ? 400 : error?.code === 'TAVERN_NOT_FOUND' || /路径|不存在/.test(String(error?.message)) ? 404 : error?.code === 'REVISION_CONFLICT' ? 409 : 500
              res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
              res.end(String(error?.message || error)); return
            }
            const name = file.name.replace(/[\\/:*?"<>|\r\n]/g, '_') + '.' + file.extension
            if (res.destroyed) { await file.dispose?.(); return }
            res.writeHead(200, { 'Content-Type': file.contentType, 'Content-Length': file.size ?? file.bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
              'Content-Disposition': 'attachment; filename="card.' + file.extension + '"; filename*=UTF-8\'\'' + encodeURIComponent(name) })
            if (file.bytes) { res.end(file.bytes); return }
            const stream = file.stream()
            res.once('close', () => stream.destroy())
            stream.once('close', () => { void file.dispose() })
            stream.once('error', () => res.destroy())
            stream.pipe(res)
            return
          }
          if (req.method === 'GET' && pathname === '/api/dsh-tavern/card-image') {
            const query = new URL(req.url, 'http://x').searchParams
            const image = await fileResources.cardImagePreview(query.get('path'))
            if (image === undefined) {
              res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' })
              res.end('not found')
              return
            }
            // Revalidate instead of re-sending: the list mounts every thumbnail on each visit.
            if (req.headers['if-none-match'] === image.revision) {
              res.writeHead(304, { ETag: image.revision, 'Cache-Control': 'private, no-cache' })
              res.end()
              return
            }
            const body = await image.read()
            res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': body.byteLength, 'Cache-Control': 'private, no-cache', ETag: image.revision, 'X-Content-Type-Options': 'nosniff' })
            res.end(body)
            return
          }
          if (req.method === 'GET' && pathname === '/api/dsh-tavern/mobile-card-thumbnail') {
            const query = new URL(req.url, 'http://x').searchParams
            let thumbnail
            try { thumbnail = await mobileCardImport.thumbnail(query.get('id')) } catch { thumbnail = undefined }
            // JSON cards, unreadable images and unusual PNG variants fall back to a text placeholder.
            if (thumbnail === undefined) {
              res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' })
              res.end('not found')
              return
            }
            res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': thumbnail.body.byteLength, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' })
            res.end(thumbnail.body)
            return
          }
          if (req.method === 'GET' && pathname === '/api/dsh-tavern/plugin-media') {
            const query = new URL(req.url, 'http://x').searchParams
            const file = await readPluginMediaFile(query.get('sessionId'), query.get('id'), query.get('version'))
            const headers = { 'Content-Type': file.mediaType, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" }
            if (file.mediaType === 'application/octet-stream') headers['Content-Disposition'] = 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(file.name || 'file')
            if (file.data) {
              res.writeHead(200, { ...headers, 'Content-Length': file.length })
              res.end(file.data)
              return
            }
            const range = pluginMediaRange(req.headers.range, file.length)
            if (range && range.invalid) {
              res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + file.length })
              res.end()
              return
            }
            const aborter = new AbortController()
            res.on('close', () => aborter.abort())
            const start = range ? range.start : 0, end = range ? range.end : file.length - 1
            res.writeHead(range ? 206 : 200, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': Math.max(0, end - start + 1), ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + file.length } : {}) })
            try {
              for await (const chunk of slicePluginMediaStream(file.stream(aborter.signal), start, end)) {
                if (!res.write(chunk)) await waitForWritable(res)
                if (aborter.signal.aborted) return
              }
              res.end()
            } catch { res.destroy() }
            return
          }
          if (req.method === 'GET' && pathname === '/api/dsh-tavern/plugin-gallery-media') {
            const query = new URL(req.url, 'http://x').searchParams
            const file = await readPluginGalleryImage(query.get('sessionId'), query.get('id'))
            res.writeHead(200, { 'Content-Type': file.mediaType, 'Content-Length': file.length, 'Cache-Control': 'private, no-cache',
              'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" })
            res.end(file.data)
            return
          }
          if (readsOfficialMvu) {
            const asset = await readOfficialMvuBundle()
            const headers = {
              'Content-Type': asset.mediaType,
              'Cache-Control': 'public, max-age=31536000, immutable',
              'Vary': 'Accept-Encoding',
              'ETag': asset.etag,
              'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin',
              'X-Content-Type-Options': 'nosniff',
              'X-DSH-Tavern-MVU-Commit': asset.commit
            }
            if (etagMatches(req.headers['if-none-match'], asset.etag)) {
              res.writeHead(304, headers)
              res.end()
              return
            }
            const gz = acceptsGzip(req) ? (asset.gzip || cachedGzip(asset.body)) : null
            const payload = gz && gz.length < asset.body.length ? gz : asset.body
            res.writeHead(200, { ...headers, ...(payload === gz ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': payload.length })
            res.end(payload)
            return
          }
          if (readsCachedAsset) {
            const asset = await tavernRemoteAssets.readCached(cachedAssetMatch[1])
            if (!asset) {
              res.writeHead(404, { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' })
              res.end('not found')
              return
            }
            const body = projectCachedResourceBody({ url: asset.url, mediaType: asset.mediaType, body: Buffer.from(asset.content, 'utf8') })
            res.writeHead(200, {
              'Content-Type': str(asset.mediaType) + '; charset=utf-8',
              'Content-Length': body.length,
              'Cache-Control': 'public, max-age=31536000, immutable',
              'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin',
              'X-Content-Type-Options': 'nosniff'
            })
            res.end(body)
            return
          }
          if (readsStaticAsset) {
            const target = new URL(req.url ?? '/', 'http://x')
            // A card can import an unversioned CDN entry such as /latest/.
            const moduleMaxAge = target.searchParams.get('host') === '3' ? 300 : null
            const asset = await tavernStaticResources.get(target.searchParams.get('url'),
              moduleMaxAge === null ? undefined : { maxAgeMs: moduleMaxAge * 1000 })
            const body = projectCachedResourceBody(asset)
            res.writeHead(200, {
              'Content-Type': str(asset.mediaType),
              'Content-Length': body.length,
              'Cache-Control': moduleMaxAge === null ? 'public, max-age=31536000, immutable' : 'public, max-age=' + moduleMaxAge,
              'Access-Control-Allow-Origin': '*',
              'Cross-Origin-Resource-Policy': 'cross-origin',
              'X-Content-Type-Options': 'nosniff',
              'X-DSH-Tavern-Cache': asset.cache
            })
            res.end(body)
            return
          }
          const method = pathname.slice('/api/dsh-tavern'.length + 1)
          if (req.method !== 'POST') {
            res.writeHead(405)
            res.end()
            return
          }
          const bodyChunks = []
          let bodyBytes = 0
          for await (const chunk of req) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            bodyBytes += bytes.length
            assertTavernRpcBodyBytes(method, bodyBytes)
            bodyChunks.push(bytes)
          }
          // HTTP chunks may split a UTF-8 code point. Decode only after joining bytes;
          // decoding each chunk corrupts Chinese snapshots and causes false conflicts.
          const body = Buffer.concat(bodyChunks, bodyBytes).toString('utf8')
          let args = {}
          try {
            args = body.trim() === '' ? {} : JSON.parse(body)
          } catch (err) {
            res.writeHead(400)
            res.end('bad json')
            return
          }
          // In-process server-script calls carry no browser headers either; only HTTP callers act for a page.
          const trustedOrigin = external ? requestAuthorityOrigin({ host: req.headers.host, origin, fetchSite: req.headers['sec-fetch-site'] }) : undefined
          const result = await dispatch(method, args, {origin:trustedOrigin})
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          const reply = Object.assign({ ok: true }, result, { runtimeGeneration })
          res.end(requestPerformance ? requestPerformance.serialize(method, args?.sessionId, reply) : JSON.stringify(reply))
        } catch (err) {
          if (readsOfficialMvu || readsFullTemplate || readsRuntimeAsset) {
            res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
              'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' })
            res.end(JSON.stringify({ ok: false, error: redactMvuLoadError(err && err.message || err) }))
            return
          }
          if (readsStaticAsset) {
            const msg = str(err && err.message || err)
            const status = err instanceof StaticAssetError ? err.status : 502
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
              'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' })
            res.end(JSON.stringify({ ok: false, error: msg }))
            return
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(serializeTavernRpcError(pathname.split('/').at(-1) || '', err))
        }
      }
  }
}
