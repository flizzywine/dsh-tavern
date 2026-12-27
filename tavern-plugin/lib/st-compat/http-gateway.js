import { createStCompatStorage, sendJson } from './storage.js'
import { createCharactersHandler } from './characters-handler.js'
import { createWorldInfoHandler } from './worldinfo-handler.js'
import { createChatsHandler } from './chats-handler.js'
import { createMediaFilesHandler } from './media-files-handler.js'
import { createProxyCompletionsHandler } from './proxy-completions-handler.js'
import { connectionRequestRejection, isTrustedHostRequest } from '../http/host-fence.js'
import { isSameOriginRequest } from '../http/request-origin.js'
import { readFile } from 'node:fs/promises'

const WORLD_INFO_MODULE = '/scripts/world-info.js'
const worldInfoModuleSource = () => readFile(new URL('./world-info-client.mjs', import.meta.url))

/**
 * All 50 historical SillyTavern deprecated endpoints (src/server-startup.js redirectDeprecatedEndpoints).
 * Dynamic route `/listimgfiles/:folder` -> `/api/images/list/:folder` is handled alongside this table.
 */
export const DEPRECATED_ROUTE_ALIASES = Object.freeze({
  '/createcharacter': '/api/characters/create',
  '/renamecharacter': '/api/characters/rename',
  '/editcharacter': '/api/characters/edit',
  '/editcharacterattribute': '/api/characters/edit-attribute',
  '/v2/editcharacterattribute': '/api/characters/merge-attributes',
  '/deletecharacter': '/api/characters/delete',
  '/getcharacters': '/api/characters/all',
  '/getonecharacter': '/api/characters/get',
  '/getallchatsofcharacter': '/api/characters/chats',
  '/importcharacter': '/api/characters/import',
  '/dupecharacter': '/api/characters/duplicate',
  '/exportcharacter': '/api/characters/export',
  '/savechat': '/api/chats/save',
  '/getchat': '/api/chats/get',
  '/renamechat': '/api/chats/rename',
  '/delchat': '/api/chats/delete',
  '/exportchat': '/api/chats/export',
  '/importgroupchat': '/api/chats/group/import',
  '/importchat': '/api/chats/import',
  '/getgroupchat': '/api/chats/group/get',
  '/deletegroupchat': '/api/chats/group/delete',
  '/savegroupchat': '/api/chats/group/save',
  '/getgroups': '/api/groups/all',
  '/creategroup': '/api/groups/create',
  '/editgroup': '/api/groups/edit',
  '/deletegroup': '/api/groups/delete',
  '/getworldinfo': '/api/worldinfo/get',
  '/deleteworldinfo': '/api/worldinfo/delete',
  '/importworldinfo': '/api/worldinfo/import',
  '/editworldinfo': '/api/worldinfo/edit',
  '/getstats': '/api/stats/get',
  '/recreatestats': '/api/stats/recreate',
  '/updatestats': '/api/stats/update',
  '/getbackgrounds': '/api/backgrounds/all',
  '/delbackground': '/api/backgrounds/delete',
  '/renamebackground': '/api/backgrounds/rename',
  '/downloadbackground': '/api/backgrounds/upload',
  '/savetheme': '/api/themes/save',
  '/getuseravatars': '/api/avatars/get',
  '/deleteuseravatar': '/api/avatars/delete',
  '/uploaduseravatar': '/api/avatars/upload',
  '/deletequickreply': '/api/quick-replies/delete',
  '/savequickreply': '/api/quick-replies/save',
  '/uploadimage': '/api/images/upload',
  '/api/content/import': '/api/content/importURL',
  '/savemovingui': '/api/moving-ui/save',
  '/api/serpapi/search': '/api/search/serpapi',
  '/api/serpapi/visit': '/api/search/visit',
  '/api/serpapi/transcript': '/api/search/transcript',
})

const PROPRIETARY_BACKEND_MATCHERS = [
  { prefix: '/api/novelai/', backend: 'novelai', message: 'NovelAI proprietary backend is not available in DSH Tavern' },
  { prefix: '/api/horde/', backend: 'horde', message: 'AI Horde proprietary backend is not available in DSH Tavern' },
  { prefix: '/api/backends/kobold/', backend: 'kobold', message: 'KoboldAI proprietary backend is not available in DSH Tavern' },
  { prefix: '/api/backends/text-completions/', backend: 'text-completions', message: 'Text Completions proprietary backend is not available in DSH Tavern' },
  { prefix: '/api/sd/', backend: 'stable-diffusion', message: 'Stable Diffusion / ComfyUI / external image backend is not available in DSH Tavern' },
  { prefix: '/api/tokenizers/remote/', backend: 'remote-tokenizer', message: 'Remote Kobold/Oobabooga tokenizer backend is not available in DSH Tavern' },
  { prefix: '/api/search/koboldcpp', backend: 'koboldcpp-search', message: 'KoboldCpp search backend is not available in DSH Tavern' },
  { prefix: '/api/openai/electronhub/', backend: 'electronhub', message: 'ElectronHub proprietary proxy is not available in DSH Tavern' },
  { prefix: '/api/openai/chutes/generate-voice', backend: 'chutes-tts', message: 'Chutes TTS proprietary proxy is not available in DSH Tavern' },
  { prefix: '/api/speech/pollinations/', backend: 'pollinations-tts', message: 'Pollinations TTS proprietary proxy is not available in DSH Tavern' },
]

export const ST_COMPAT_MOUNT_PREFIXES = Object.freeze([
  '/api/characters',
  '/api/worldinfo',
  '/api/chats',
  '/api/groups',
  '/api/images',
  '/api/image-metadata',
  '/api/files',
  '/api/backgrounds',
  '/api/avatars',
  '/api/sprites',
  '/api/assets',
  '/api/backends',
  '/api/tokenizers',
  '/api/users',
  // Note: Never mount '/api/settings' as a prefix — DSH's own settings controller
  // serves /api/settings/describe, /api/settings/update, etc. Mount ST settings
  // endpoints via ST_COMPAT_MOUNT_EXACT instead.
  '/api/presets',
  '/api/quick-replies',
  '/api/themes',
  '/api/moving-ui',
  '/api/secrets',
  '/api/backups',
  '/api/stats',
  '/api/extensions',
  '/api/data-maid',
  '/api/content',
  '/api/ping',
  '/api/sd',
  '/api/novelai',
  '/api/horde',
  '/api/openai',
  '/api/google',
  '/api/anthropic',
  // Narrowed so DSH's own speech-to-text controller (/api/speech/*) is not shadowed.
  '/api/speech/pollinations',
  '/api/azure',
  '/api/volcengine',
  '/api/minimax',
  '/api/openrouter',
  '/api/nanogpt',
  '/api/vector',
  '/api/translate',
  '/api/extra',
  '/api/search',
  '/api/serpapi',
  '/proxy',
  '/csrf-token',
  '/thumbnail',
  '/backgrounds',
  '/characters',
  '/User%20Avatars',
  '/User Avatars',
  '/user/images',
  '/user/files',
  // Note: Never mount '/assets' here — DSH Web serves its Vite frontend bundle
  // (/assets/index-*.js, /assets/vendor-*.css, fonts, langs) via webServer fallback.
  '/st-assets',
  '/sprites',
  '/scripts/extensions/third-party',
  '/callback',
  '/login',
  '/listimgfiles',
  ...Object.keys(DEPRECATED_ROUTE_ALIASES).filter(p => !p.startsWith('/api/')),
])

export const ST_COMPAT_MOUNT_EXACT = Object.freeze([
  WORLD_INFO_MODULE,
  '/api/settings/get',
  '/api/settings/save',
  '/api/settings/get-snapshots',
  '/api/settings/make-snapshot',
  '/api/settings/load-snapshot',
  '/api/settings/restore-snapshot',
  '/lib/jquery-3.5.1.min.js',
  '/lib/jquery.min.js',
])

export function resolveDeprecatedAlias(pathname) {
  if (Object.prototype.hasOwnProperty.call(DEPRECATED_ROUTE_ALIASES, pathname)) {
    return DEPRECATED_ROUTE_ALIASES[pathname]
  }
  if (pathname.startsWith('/listimgfiles/')) {
    const folder = pathname.slice('/listimgfiles/'.length)
    return `/api/images/list/${folder}`
  }
  return null
}

export function matchProprietaryBackend(pathname) {
  for (const matcher of PROPRIETARY_BACKEND_MATCHERS) {
    if (pathname === matcher.prefix || pathname.startsWith(matcher.prefix)) {
      return matcher
    }
  }
  return null
}

export function createStCompatGateway(deps = {}) {
  const storage = deps.storage || createStCompatStorage({ dataRoot: deps.dataRoot })

  const characters = createCharactersHandler({
    storage,
    listCards: deps.listCards,
    readCardWorkspace: deps.readCardWorkspace,
    presentCardText: deps.presentCardText,
    updateCard: deps.updateCard,
    replaceCard: deps.replaceCard,
    importCard: deps.importCard,
    deleteCard: deps.deleteCard,
    duplicateCard: deps.duplicateCard,
    setCardCover: deps.setCardCover,
    exportCard: deps.exportCard,
    readCardImage: deps.readCardImage,
    withCardLock: deps.withCardLock,
    chatForSession: deps.chatForSession,
    patchChat: deps.patchChat,
    updateChat: deps.updateChat,
    listSessions: deps.listSessions,
    readCardDefinition: deps.readCardDefinition,
    rebuildCardPrefix: deps.rebuildCardPrefix,
  })

  const worldinfo = createWorldInfoHandler({
    storage,
    listWorldBooks: deps.listWorldBooks,
    getWorldBook: deps.getWorldBook,
    saveWorldBook: deps.saveWorldBook,
    deleteWorldBook: deps.deleteWorldBook,
    importWorldBook: deps.importWorldBook,
    host: deps.tavernScriptHostAdapter,
  })

  const chats = createChatsHandler({
    storage,
    chatForSession: deps.chatForSession,
    listSessions: deps.listSessions,
    userName: deps.userName,
  })

  const mediaFiles = createMediaFilesHandler({
    storage,
    resolveCardByAvatar: characters.resolveCardByAvatar,
    readCardImage: deps.readCardImage,
    fetchImpl: deps.fetchImpl,
    assetDownloadTimeoutMs: deps.assetDownloadTimeoutMs,
    assetDownloadMaxBytes: deps.assetDownloadMaxBytes,
    allowCdnFakeIp: deps.allowCdnFakeIp,
    dnsLookup: deps.dnsLookup,
    resolvePublicDns: deps.resolvePublicDns,
  })

  const proxyCompletions = createProxyCompletionsHandler({
    storage,
    fetchImpl: deps.fetchImpl,
    fallbackGenerate: deps.fallbackGenerate,
    getModelCatalog: deps.getModelCatalog,
    countTokens: deps.countTokens,
    listAllWorldNames: worldinfo.listAllWorldNames,
    listSessions: deps.listSessions,
    host: deps.tavernScriptHostAdapter,
    dataMaidTokenTtlMs: deps.dataMaidTokenTtlMs,
    dataMaidTokenMaxEntries: deps.dataMaidTokenMaxEntries,
    allowLocalProxy: deps.allowLocalProxy,
    allowPrivateCompletions: deps.allowPrivateCompletions,
    allowKeysExposure: deps.allowKeysExposure,
    allowCdnFakeIp: deps.allowCdnFakeIp,
    dnsLookup: deps.dnsLookup,
    resolvePublicDns: deps.resolvePublicDns,
    proxyTimeoutMs: deps.proxyTimeoutMs,
    completionsStatusTimeoutMs: deps.completionsStatusTimeoutMs,
    completionsGenerateTimeoutMs: deps.completionsGenerateTimeoutMs,
  })

  async function handleRequest(req, res) {
    let urlObj
    try {
      urlObj = new URL(String(req.url || '/'), 'http://localhost')
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid request URL' })
      return true
    }

    let pathname = urlObj.pathname
    // Never hijack DSH native API routes
    if (pathname === '/api/dsh-tavern' || pathname.startsWith('/api/dsh-tavern/')) {
      return false
    }

    try {
      pathname = decodeURIComponent(pathname)
    } catch {
      // keep raw pathname if malformed encoding
    }

    // 1. Check 50 deprecated 308 aliases
    const redirectTarget = resolveDeprecatedAlias(pathname)
    if (redirectTarget) {
      const location = urlObj.search ? `${redirectTarget}${urlObj.search}` : redirectTarget
      res.writeHead(308, {
        Location: location,
        'Cache-Control': 'no-store',
      })
      res.end()
      return true
    }

    const sessionId = String(
      req.headers?.['x-dsh-tavern-session-id'] ||
      req.headers?.['x-dsh-session-id'] ||
      urlObj.searchParams.get('sessionId') ||
      '',
    ).trim()
    const context = { sessionId }

    try {
      if (pathname === WORLD_INFO_MODULE && req.method === 'GET') {
        const source = await worldInfoModuleSource()
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
        res.end(source)
        return true
      }
      if (await characters.handle(req, res, pathname, context)) return true
      if (await worldinfo.handle(req, res, pathname, context)) return true
      if (await chats.handle(req, res, pathname, context)) return true
      if (await mediaFiles.handle(req, res, pathname, urlObj, context)) return true
      if (await proxyCompletions.handle(req, res, pathname, urlObj, context)) return true

      // 2. Structured JSON notice for 70 proprietary external backend routes
      const proprietary = matchProprietaryBackend(pathname)
      if (proprietary) {
        sendJson(res, 501, {
          ok: false,
          unsupported: true,
          code: 'ST_PROPRIETARY_BACKEND_UNSUPPORTED',
          backend: proprietary.backend,
          route: pathname,
          error: proprietary.message,
        })
        return true
      }

      // 3. Any remaining /api/* ST route returns structured JSON 501 instead of bare 404
      if (pathname.startsWith('/api/')) {
        sendJson(res, 501, {
          ok: false,
          unsupported: true,
          code: 'ST_ROUTE_NOT_IMPLEMENTED',
          route: pathname,
          error: `SillyTavern route not implemented in DSH Virtual Backend: ${pathname}`,
        })
        return true
      }

      return false
    } catch (err) {
      if (res.headersSent || res.writableEnded) {
        if (!res.writableEnded) res.end()
        return true
      }
      const status = Number(err?.status) || 500
      sendJson(res, status, {
        ok: false,
        error: String(err?.message || err),
        ...(err?.code ? { code: err.code } : {}),
      })
      return true
    }
  }

  return Object.freeze({
    storage,
    handleRequest,
    mountPrefixes: ST_COMPAT_MOUNT_PREFIXES,
    mountExact: ST_COMPAT_MOUNT_EXACT,
  })
}

/**
 * Mount the ST Virtual Backend gateway onto DSH's webServer with minimal footprint
 * and defense-in-depth host authentication & same-origin checks.
 */
export function registerStCompatGatewayRoutes(webServer, gateway, { auth = 'required', ctx } = {}) {
  if (!webServer || !gateway) return () => {}
  const staticReadPrefixes = new Set([
    '/backgrounds',
    '/characters',
    '/User%20Avatars',
    '/User Avatars',
    '/user/images',
    '/user/files',
    '/st-assets',
    '/sprites',
    '/scripts/extensions/third-party',
    '/thumbnail',
    '/csrf-token',
  ])
  const staticReadExact = new Set([
    WORLD_INFO_MODULE,
    '/lib/jquery-3.5.1.min.js',
    '/lib/jquery.min.js',
  ])
  const disposers = []
  const makeHandler = ({ isAnonymous = false } = {}) => async (req, res, peer) => {
    if (ctx) {
      const connection = ctx.get?.('connection')
      if (isAnonymous) {
        if (!isTrustedHostRequest(req, connection?.trustedHosts, webServer?.host)) {
          res.writeHead(403)
          res.end('forbidden')
          return
        }
      } else {
        const rejection = connectionRequestRejection(connection, req, { peer, ctx })
        if (rejection) {
          res.writeHead(rejection)
          res.end(rejection === 401 ? 'unauthorized' : rejection === 503 ? 'service unavailable' : 'forbidden')
          return
        }
      }
    }
    const origin = req.headers?.origin
    const fetchSite = req.headers?.['sec-fetch-site']
    const sameOrigin = isSameOriginRequest({
      host: req.headers?.host,
      origin,
      fetchSite: isAnonymous ? undefined : fetchSite,
    })
    if (!sameOrigin && !(isAnonymous && origin === 'null')) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    const handled = await gateway.handleRequest(req, res)
    if (!handled && !res.writableEnded) {
      sendJson(res, 404, { ok: false, error: 'Not found' })
    }
  }
  for (const exactPath of (gateway.mountExact || ST_COMPAT_MOUNT_EXACT)) {
    const isAnonymous = staticReadExact.has(exactPath)
    const dispose = webServer.register({
      kind: 'exact',
      path: exactPath,
      auth: isAnonymous ? 'anonymous' : auth,
      handler: makeHandler({ isAnonymous }),
    })
    if (typeof dispose === 'function') disposers.push(dispose)
  }
  for (const prefix of gateway.mountPrefixes) {
    const isAnonymous = staticReadPrefixes.has(prefix)
    const dispose = webServer.register({
      kind: 'prefix',
      path: prefix,
      auth: isAnonymous ? 'anonymous' : auth,
      handler: makeHandler({ isAnonymous }),
    })
    if (typeof dispose === 'function') disposers.push(dispose)
  }
  return () => {
    for (const dispose of disposers) dispose()
  }
}
