import { createHash } from 'node:crypto'
import { helperMessagesComplete, completeTavernHelperContext } from './tavern-helper-context.js'
import { projectSceneImageState, projectChatBackgroundConfig } from './chat-session-state.js'
import { isMobileRuntime, mobileScaled } from './mobile-runtime.js'
import { registerWeakMemoryTrimmer } from './memory-budget.js'

function estimateViewBytes(value, seen = new Set()) {
  if (typeof value === 'string') return 24 + value.length * 2
  if (value === null || typeof value !== 'object') return 8
  if (seen.has(value)) return 8
  seen.add(value)
  if (Array.isArray(value)) {
    let total = 64 + value.length * 8
    for (let i = 0; i < value.length; i++) total += estimateViewBytes(value[i], seen)
    return total
  }
  let total = 64
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue
    total += 24 + key.length * 2 + estimateViewBytes(value[key], seen)
  }
  return total
}

function measureView(value) {
  try { return estimateViewBytes(value) } catch { return Number.POSITIVE_INFINITY }
}

function createBoundedMap(maxEntries, maxBytes, allowPinned = false) {
  const entries = new Map()
  let bytes = 0
  function remove(key) {
    const existing = entries.get(key)
    if (!existing) return
    bytes -= existing.bytes || 0
    entries.delete(key)
  }
  function touch(key) {
    const existing = entries.get(key)
    if (!existing) return undefined
    entries.delete(key)
    entries.set(key, existing)
    return existing
  }
  function put(key, entry, size = measureView(entry?.view)) {
    remove(key)
    if (!(maxEntries > 0) || !(maxBytes > 0) || !Number.isFinite(size)) return false
    if (size > maxBytes) {
      if (!allowPinned) return false
      for (const existingKey of [...entries.keys()]) remove(existingKey)
      entries.set(key, { ...entry, bytes: size })
      bytes += size
      return true
    }
    while (entries.size && (entries.size >= maxEntries || bytes + size > maxBytes)) {
      remove(entries.keys().next().value)
    }
    entries.set(key, { ...entry, bytes: size })
    bytes += size
    return true
  }
  function pruneWhere(predicate) {
    for (const [key, entry] of [...entries]) {
      if (predicate(entry, key)) remove(key)
    }
  }
  function clear() {
    entries.clear()
    bytes = 0
  }
  return {
    get: key => entries.get(key),
    touch,
    put,
    delete: remove,
    pruneWhere,
    clear,
    get size() { return entries.size },
    get bytes() { return bytes }
  }
}
function identity(chat) {
  const mode = chat.mode || 'story'
  return { revision: Number(chat._storageRevision) || 0, cardPath: String(chat.cardPath ?? ''),
    cardContextRevision: Number(chat.cardContextRevision) || 0, mode, isCard: mode === 'card' }
}
function matches(cached, next) {
  return cached && ['cardPath', 'cardContextRevision', 'mode', 'isCard', 'resourceVersion'].every(key => cached[key] === next[key])
}
function canProjectDirty(previous, chat, indices, changedHeaderFields) {
  // A deferred resource must never retain a capability for an outdated snapshot.
  if ((previous?.cardResourceAccess || previous?.tavernHelper?.characterScriptAccess) && (!Array.isArray(changedHeaderFields)
    || changedHeaderFields.some(key => ['cardDefinitionSnapshot', 'openingWorldbookSnapshot'].includes(key)))) return false
  const helper = previous?.tavernHelper, before = helper?.messages, after = chat.messages
  if (!indices || !Array.isArray(after)) return false
  // Ordinary cards have no Helper at all. They can still reuse their story and
  // status projections; only a newly enabled MVU runtime needs a complete view.
  if (helper == null) {
    if (chat.mvu?.enabled === true) return false
  } else if (!Array.isArray(before) || before.length > after.length || !helperMessagesComplete(before)) return false
  for (const index of indices) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= after.length) return false
    if (helper == null || index >= before.length) continue
    const role = before[index]?.role, source = after[index]
    const nextRole = source?.role === 'user' ? 'user' : 'assistant'
    if (role && !['assistant', 'user', 'system'].includes(role)) continue
    if (role && source && role !== nextRole && source.role !== 'tavern-helper') return false
  }
  return true
}

/** Own snapshot selection, projection cache and transport revision pairing.
 * Projections consume detached inputs; callers never receive a partial Chat.
 */
export function createSessionViewReader({ readState, readChat, readChanges, readViewDelta, readOpeningWindow, readStoryWindow, readStoryVersion, project, activity,
  trace, foregroundRunning, synchronize, resourceVersion = async () => '', storyResourceVersion = project?.storyVersion ?? resourceVersion,
  maxViewEntries = mobileScaled(3, 2), maxStoryEntries = mobileScaled(3, 2), maxOpeningEntries = mobileScaled(3, 2),
  maxViewBytes = mobileScaled(8, 4) * 1024 * 1024, maxStoryBytes = mobileScaled(8, 4) * 1024 * 1024, maxOpeningBytes = mobileScaled(4, 2) * 1024 * 1024,
  allowPinned = !isMobileRuntime() }) {
  // 桌面端保留适度切页缓存，并在单活跃视图超预算时仅保留该活跃项避免缓存雪崩；
  // 手机内存更紧，限制条数与总字节预算，避免长存档视图长期钉住堆空间。
  const cache = createBoundedMap(maxViewEntries, maxViewBytes, allowPinned)
  const openingCache = createBoundedMap(maxOpeningEntries, maxOpeningBytes, allowPinned)
  const openingByRequest = new Map()
  const openingPending = new Map()
  const openingNegative = new Map()
  const helperContextCache = createBoundedMap(maxOpeningEntries, maxOpeningBytes, allowPinned)
  const helperContextBySession = new Map()
  const helperContextPending = new Map()
  const helperContextInFlight = new Map()
  const helperWindows = createBoundedMap(maxViewEntries, maxViewBytes, allowPinned)
  // 故事窗口的投影比视图投影更贵：同一份窗口快照被重复请求时直接复用，但同一局只保留当前 revision。
  const storyCache = createBoundedMap(maxStoryEntries, maxStoryBytes, allowPinned)
  const storyPending = new Map()
  const pending = new Map()
  const trimTarget = { cache, openingCache, openingByRequest, openingNegative, helperContextCache, helperContextBySession, helperWindows, storyCache }
  registerWeakMemoryTrimmer(trimTarget, target => {
    target.cache.clear()
    target.openingCache.clear()
    target.openingByRequest.clear()
    target.openingNegative.clear()
    target.helperContextCache.clear()
    target.helperContextBySession.clear()
    target.helperWindows.clear()
    target.storyCache.clear()
  })
  function rememberLookup(map, key, value, limit = 16) {
    map.delete(key)
    map.set(key, value)
    while (map.size > limit) map.delete(map.keys().next().value)
  }
  async function changes(chat, revision) {
    const target = Number(chat._storageRevision) || 0
    if (revision === target) return new Set()
    const changed = await readChanges(chat.id, revision)
    return changed?.revision === target ? new Set(changed.indices) : null
  }
  async function load(sessionId, options = {}, selectedState) {
    const state=selectedState ? selectedState.state : await readState(sessionId)
    const resources=(state ? await resourceVersion(state) : '') + (options.deferResources ? '\ndeferred-resources' : '')
    const key=JSON.stringify([String(sessionId),state?.id,state && identity(state),resources,options])
    if (pending.has(key)) return pending.get(key)
    const work=loadSnapshot(sessionId,options,state,resources)
    pending.set(key,work)
    try { return await work }
    finally { if(pending.get(key)===work)pending.delete(key) }
  }
  async function loadSnapshot(sessionId, options, state, resources) {
    const selected = await trace.stage('readChat', async () => {
      if (state === undefined) return { chat: undefined }
      const next = {...identity(state), resourceVersion: resources}
      const window = options.windowHelperMessages && helperWindows.get(state.id)
      const stored = cache.get(state.id)
      const cached = matches(window,next) && window.revision===next.revision && !(matches(stored,next) && stored.revision===next.revision) ? window : stored
      if (matches(cached, next) && cached.revision === next.revision) return { chat: state, cached, resourceVersion: resources }
      let verifiedDelta
      if (matches(cached, next) && cached.revision < next.revision && readViewDelta) {
        const delta = await trace.stage('readViewDelta', () => readViewDelta(state.id, cached.revision))
        const dirty = delta && new Set(delta.indices)
        if (delta?.baseRevision === cached.revision && delta.chat?.id === state.id
          && delta.revision === next.revision && identity(delta.chat).revision === next.revision
          && matches(cached, {...identity(delta.chat), resourceVersion: resources})) {
          verifiedDelta=delta
          if (canProjectDirty(cached.view, delta.chat, dirty, delta.changedHeaderFields)) return { chat: delta.chat, cached, dirty, layoutChanged:delta.layoutChanged,layoutFrom:delta.layoutFrom, changedHeaderFields:delta.changedHeaderFields,runtimeInputChanges:delta.runtimeInputChanges, resourceVersion: resources }
        }
      }
      if (state._sessionStateHistoryComplete === true) {
        return { chat: state, cached: cache.get(state.id), resourceVersion: resources }
      }
      const chat = await trace.stage('readFullChat', () => readChat(sessionId))
      const evidence=chat && verifiedDelta && chat.id===verifiedDelta.chat.id && identity(chat).revision===verifiedDelta.revision
        ? {dirty:new Set(verifiedDelta.indices),layoutChanged:verifiedDelta.layoutChanged,layoutFrom:verifiedDelta.layoutFrom,changedHeaderFields:verifiedDelta.changedHeaderFields,runtimeInputChanges:verifiedDelta.runtimeInputChanges} : {}
      return { chat, cached: chat && cache.get(chat.id), resourceVersion: resources, ...evidence }
    })
    const { chat, cached } = selected
    // 会话在、存档没建出来时这里只能给空视图。空视图不是「这一局没有正文」，
    // 前端得知道是哪一种，否则只能把「读不到」当成「读完了」。
    if (chat === undefined) return { view: null, revision: 0, chat: undefined, emptyReason: state === undefined ? 'no-session' : 'no-chat' }
    const next = {...identity(chat),resourceVersion:selected.resourceVersion}, currentActivity = activity(chat)
    let view, rebuild
    // The selected cache entry is request-local, even if another read replaces it.
    if (matches(cached, next) && cached.revision === next.revision) {
      view = await trace.stage('projectViewCached', () => project.cached(chat, cached.view, currentActivity))
      rebuild = 'cache'
    } else {
      const dirty = selected.dirty ?? (matches(cached, next) && cached.revision < next.revision ? await changes(chat, cached.revision) : null)
      if (matches(cached, next) && canProjectDirty(cached?.view, chat, dirty, selected.changedHeaderFields)) {
        view = await trace.stage('projectViewDirty', () => project.dirty(chat, cached.view, dirty, currentActivity, {baseRevision:cached.revision,layoutChanged:selected.layoutChanged,layoutFrom:selected.layoutFrom,changedHeaderFields:selected.changedHeaderFields,runtimeInputChanges:selected.runtimeInputChanges}))
        rebuild = 'dirty'
      } else {
        view = await project.full(chat, {...options,inputChanges:matches(cached,next) && dirty ? {baseRevision:cached.revision,indices:dirty,changedHeaderFields:selected.changedHeaderFields,runtimeInputChanges:selected.runtimeInputChanges} : undefined})
        rebuild = 'full'
      }
      if (view?.tavernHelper?.messagesPending && options.windowHelperMessages) {
        const latest = helperWindows.get(chat.id)
        if (!latest || latest.revision <= next.revision) helperWindows.put(chat.id, { ...next, sessionId: String(sessionId), view })
      }
      if (!view?.tavernHelper?.messagesPending) {
        const latest = cache.get(chat.id)
        // A slower old projection cannot evict an already completed newer one.
        if (!latest || latest === cached || latest.revision <= next.revision) cache.put(chat.id, { ...next, view })
      }
    }
    trace.state({ foregroundRunning: foregroundRunning(sessionId), backgroundBusy: currentActivity.busy,
      backgroundRole: currentActivity.role, viewRebuild: rebuild,
      helperMessageCount: Array.isArray(view?.tavernHelper?.messages) ? view.tavernHelper.messages.length : 0 })
    return { view, revision: next.revision, chat }
  }
  async function read(sessionId, options) { return (await load(sessionId, options)).view }
  async function response(args = {}) {
    const sessionId = args.sessionId
    const helperWorldbookSync = args.helperWorldbookSync === 1
    // New clients read the worldbook from Helper context; old clients keep the alias.
    const transportView = view => {
      if (!helperWorldbookSync || !view?.tavernHelper || !Object.hasOwn(view.tavernHelper, 'worldbook')) return view
      const { tavernHelperWorldbook: _alias, ...result } = view
      return result
    }
    // Story history is read-only and independent of native view cursors.
    if (args.storyTranscript === 1 && readStoryWindow && project.story) {
      const includeTools = args.includeToolCalls === true
      const deferRes = args.resourceSync === 1
      const historyFrom = Number.isSafeInteger(args.historyFrom) && args.historyFrom >= 0 ? args.historyFrom : undefined
      const knownSignature = typeof args.knownStorySignature === 'string' && args.knownStorySignature !== '' ? args.knownStorySignature : null
      const previous = !includeTools && readStoryVersion && storyCache.get(knownSignature)?.snapshot
      if (previous && previous.sessionId === sessionId && previous.historyFrom === historyFrom && previous.deferRes === deferRes
        && previous.helperWorldbookSync === helperWorldbookSync
        && await readStoryVersion(sessionId, previous.chat.id) === previous.stamp
        && await storyResourceVersion(previous.chat) === previous.resources) {
        const cached = storyCache.get(knownSignature)
        if (cached?.snapshot === previous) storyCache.touch(knownSignature)
        trace.state({ viewRebuild: 'story-cache', helperMessageCount: previous.count })
        return { unchanged: true, revision: previous.revision, storySignature: knownSignature }
      }
      const window = await trace.stage('readStoryWindow', () => readStoryWindow(sessionId, args.historyFrom,
        { includeToolCalls: includeTools }))
      if (!window || !window.chat) {
        return {
          view: null,
          storyTranscript: null,
          revision: 0,
          ...(window?.emptyReason ? { emptyReason: window.emptyReason } : {})
        }
      }
      // 同一份窗口快照 + 同一份外部资源（世界书/扩展）才算同一份正文。签名里带上
      // 全部投影输入，客户端把上次拿到的签名带回来时才能断言「屏幕上那份就是这份」。
      // 只凭 revision 相等不行：世界书被外部改过时 revision 不变、正文却变了。
      const resources = await storyResourceVersion(window.chat)
      // Tool results can arrive in the host log without a Chat write.
      const toolsStamp = includeTools ? createHash('sha256').update(JSON.stringify(window.storyTranscript.messages.map(entry => entry.toolCalls || null))).digest('hex') : null
      const storySignature = JSON.stringify([window.chat.id, window.revision, window.from, window.to,
        window.messageCount, resources, includeTools, deferRes, window.stamp, toolsStamp, helperWorldbookSync])
      if (knownSignature !== null && knownSignature === storySignature) {
        trace.state({viewRebuild:'story-cache',helperMessageCount:window.chat.messages.length})
        return {unchanged:true,revision:window.revision,storySignature}
      }
      let cached = storyCache.get(storySignature)
      let rebuild = 'story-cache'
      if (!cached) {
        let work = storyPending.get(storySignature), owner = work === undefined
        if (!work) {
          work = trace.stage('projectStoryWindow', () => project.story(window, {deferResources:deferRes}))
          storyPending.set(storySignature, work)
        }
        try {
          cached = { view: await work }
          rebuild = owner ? 'story' : 'story-cache'
        } finally { if (storyPending.get(storySignature) === work) storyPending.delete(storySignature) }
      }
      // Keep only the metadata needed to revalidate conditional reads. The cache
      // already owns the projected view, so there is no second copy of the floors.
      const snapshot = !includeTools && window.stamp ? {
        sessionId, historyFrom, deferRes, helperWorldbookSync, resources, stamp: window.stamp,
        revision: window.revision, count: window.chat.messages.length,
        chat: { id: window.chat.id, cardPath: window.chat.cardPath, mode: window.chat.mode },
      } : null
      storyCache.pruneWhere(entry => entry.chatId === window.chat.id && entry.revision !== window.revision)
      storyCache.put(storySignature, { view: cached.view, snapshot, chatId: window.chat.id, revision: window.revision }, cached.bytes)
      trace.state({viewRebuild:rebuild,helperMessageCount:window.chat.messages.length})
      const {storyTranscript:_embedded,...storyView}=cached.view
      return {view:transportView(storyView),storyTranscript:window.storyTranscript,revision:window.revision,storySignature}
    }
    // Bounded and complete views have separate cache contracts. A window key pins
    // both its storage snapshot and external resources; it never becomes a Chat baseline.
    const openingKey = JSON.stringify([String(sessionId),args.historyFrom ?? null])
    let selectedState, openingAttempted = false
    if (args.openingWindow === 1 && args.viewSync === 1 && args.fullView !== true && readOpeningWindow && project.opening) {
      const negative = openingNegative.get(openingKey)
      if (negative) {
        const state = await readState(sessionId)
        if (state?.id === negative.chatId && identity(state).revision === negative.revision) selectedState = { state }
        else openingNegative.delete(openingKey)
      }
      if (!selectedState) {
        const openingRequestKey = JSON.stringify([String(sessionId), args.historyFrom ?? null, args.resourceSync === 1])
        const rememberedKey = readStoryVersion ? openingByRequest.get(openingRequestKey) : undefined
        const remembered = rememberedKey ? openingCache.get(rememberedKey) : undefined
        if (remembered && remembered.stamp
          && await readStoryVersion(sessionId, remembered.chatId) === remembered.stamp
          && await resourceVersion(remembered.chatMeta) === remembered.resources) {
          openingCache.touch(rememberedKey)
          trace.state({ viewRebuild: 'window-cache', helperMessageCount: remembered.count })
          return synchronize(String(sessionId), transportView(remembered.view), args.viewCursor, {
            revision: remembered.revision,
            receiptSync: args.receiptSync,
            viewKey: rememberedKey + '\n' + (helperWorldbookSync ? '1' : '0')
          })
        }
        openingAttempted = true
        const window = await trace.stage('readOpeningWindow', () => readOpeningWindow(sessionId, args.historyFrom))
        if (window) {
          openingNegative.delete(openingKey)
          const resources = await resourceVersion(window.chat)
          const key = JSON.stringify([String(sessionId),window.chat.id,window.revision,window.from,window.to,window.messageCount,resources,args.resourceSync === 1])
          let cached = openingCache.touch(key), rebuild = 'window-cache'
          if (!cached) {
            let work = openingPending.get(key), owner = work === undefined
            if (!work) {
              work = trace.stage('projectOpeningWindow', () => project.opening(window, {deferResources:args.resourceSync === 1}))
              openingPending.set(key, work)
            }
            try {
              cached = { view: await work }
              const stamp = readStoryVersion ? await readStoryVersion(sessionId, window.chat.id) : ''
              const chatMeta = { id: window.chat.id, sessionId: String(sessionId), cardPath: window.chat.cardPath, mode: window.chat.mode }
              openingCache.pruneWhere(entry => entry.chatId === window.chat.id && entry.revision !== window.revision)
              const stored = openingCache.put(key, {
                view: cached.view, chatId: window.chat.id, revision: window.revision,
                stamp, resources, count: window.chat.messages.length, chatMeta
              })
              if (stored && stamp) rememberLookup(openingByRequest, openingRequestKey, key)
              rebuild = owner ? 'window' : 'window-cache'
            } finally { if (openingPending.get(key) === work) openingPending.delete(key) }
          } else if (cached.stamp) {
            rememberLookup(openingByRequest, openingRequestKey, key)
          }
          trace.state({viewRebuild:rebuild,helperMessageCount:window.chat.messages.length})
          return synchronize(String(sessionId),transportView(cached.view),args.viewCursor,{
            revision:window.revision,receiptSync:args.receiptSync,
            viewKey: key + '\n' + (helperWorldbookSync ? '1' : '0')
          })
        }
      }
    }
    const previous = args.viewSync === 1 ? synchronize.peek?.(args.viewCursor) : null
    const result = await load(sessionId, {
      deferResources: args.resourceSync === 1,
      windowHelperMessages: args.fullView !== true && args.viewSync === 1 && (args.viewCursor === undefined || args.viewCursor === null || args.viewCursor === '')
    }, selectedState)
    if (openingAttempted && result.chat) {
      openingNegative.set(openingKey, { chatId: result.chat.id, revision: result.revision })
      while (openingNegative.size > 16) openingNegative.delete(openingNegative.keys().next().value)
    }
    if (args.viewSync !== 1) return result.emptyReason ? { view: transportView(result.view), emptyReason: result.emptyReason } : { view: transportView(result.view) }
    const dirtyMessageIndices = result.chat && previous?.sessionId === String(sessionId)
      && Number.isSafeInteger(previous.revision) ? await changes(result.chat, previous.revision) : null
    const synced = synchronize(String(sessionId), transportView(result.view), args.viewCursor, { revision: result.revision, dirtyMessageIndices, receiptSync:args.receiptSync })
    return result.emptyReason ? { ...synced, emptyReason: result.emptyReason } : synced
  }
  function acceptHelperMessages(sessionId, chatId, revision, payload) {
    const pending = helperWindows.get(chatId)
    if (!pending || pending.sessionId !== String(sessionId) || pending.revision !== revision) return false
    const helper = completeTavernHelperContext(pending.view?.tavernHelper,payload)
    if (!helper) return false
    const current = cache.get(chatId)
    if (current && current.revision >= revision) return false
    cache.put(chatId, { ...pending, view: { ...pending.view, tavernHelper: helper } })
    helperWindows.delete(chatId)
    return true
  }
  async function openingHelperContextNow(sessionId) {
    if (!readOpeningWindow || (!project?.openingHelper && !project?.opening)) return null
    const sid = String(sessionId || '')
    const rememberedKey = readStoryVersion ? helperContextBySession.get(sid) : undefined
    const remembered = rememberedKey ? helperContextCache.get(rememberedKey) : undefined
    if (remembered && remembered.stamp
      && await readStoryVersion(sessionId, remembered.chatId) === remembered.stamp
      && await resourceVersion(remembered.chatMeta) === remembered.resources) {
      helperContextCache.touch(rememberedKey)
      return remembered.contextWindow
    }
    const window = await trace.stage('readOpeningWindow', () => readOpeningWindow(sessionId))
    if (!window) return null
    const resources = await resourceVersion(window.chat)
    const key = JSON.stringify([sid, window.chat.id, window.revision, window.from, window.to, window.messageCount, resources])
    let cached = helperContextCache.touch(key)
    if (!cached) {
      let work = helperContextPending.get(key)
      if (!work) {
        work = trace.stage('projectOpeningHelperContext', async () => {
          const projected = project.openingHelper ? await project.openingHelper(window) : await project.opening(window)
          return { historyWindow: projected.historyWindow, tavernHelper: projected.tavernHelper }
        })
        helperContextPending.set(key, work)
      }
      try {
        const contextWindow = await work
        const stamp = readStoryVersion ? await readStoryVersion(sessionId, window.chat.id) : ''
        const chatMeta = { id: window.chat.id, sessionId: sid, cardPath: window.chat.cardPath, mode: window.chat.mode }
        helperContextCache.pruneWhere(entry => entry.chatId === window.chat.id && entry.revision !== window.revision)
        const stored = helperContextCache.put(key, {
          view: contextWindow, contextWindow, chatId: window.chat.id, revision: window.revision,
          stamp, resources, chatMeta
        })
        if (stored && stamp) rememberLookup(helperContextBySession, sid, key)
        cached = { contextWindow }
      } finally { if (helperContextPending.get(key) === work) helperContextPending.delete(key) }
    } else if (cached.stamp) {
      rememberLookup(helperContextBySession, sid, key)
    }
    return cached.contextWindow
  }
  function openingHelperContext(sessionId) {
    const sid = String(sessionId || '')
    const existing = helperContextInFlight.get(sid)
    if (existing) return existing
    const work = openingHelperContextNow(sessionId).finally(() => {
      if (helperContextInFlight.get(sid) === work) helperContextInFlight.delete(sid)
    })
    helperContextInFlight.set(sid, work)
    return work
  }
  return Object.freeze({ read, response, acceptHelperMessages, openingHelperContext, clearCache: () => { trimTarget.cache.clear(); trimTarget.openingCache.clear(); trimTarget.storyCache.clear(); trimTarget.helperContextCache.clear(); trimTarget.helperWindows.clear() } })
}

/** Partial state is never handed to a migration that can persist a Chat. */
export function createSessionChatReader({ registry, needsAdoption, adopt }) {
  async function read(sessionId) {
    const chat = await registry.resolve(sessionId)
    return chat && needsAdoption(chat) ? adopt(chat) : chat
  }
  async function readReadOnly(sessionId) {
    const chat = typeof registry.resolveReadOnly === 'function'
      ? await registry.resolveReadOnly(sessionId)
      : await registry.resolve(sessionId)
    return chat && needsAdoption(chat) ? adopt(chat) : chat
  }
  async function readState(sessionId) {
    const state = await registry.resolveState(sessionId)
    return state && needsAdoption(state) ? read(sessionId) : state
  }
  async function readSceneImageState(sessionId, options) {
    const state = await registry.resolveSceneImageState(sessionId, options)
    if (!state || !needsAdoption(state)) return state
    const adopted = await read(sessionId)
    return adopted ? projectSceneImageState(adopted) : undefined
  }
  async function readBackgroundConfig(sessionId) {
    const config = await registry.resolveBackgroundConfig(sessionId)
    if (!config || !needsAdoption(config)) return config
    const adopted = await read(sessionId)
    return adopted ? projectChatBackgroundConfig(adopted) : undefined
  }
  return Object.freeze({ read, readReadOnly, readState, readSceneImageState, readBackgroundConfig })
}

// Narrow caller fields still need the identity/adoption fields used by routing.
// An ineligible projection returns undefined so the caller can use the complete
// reader (which owns alias recovery and legacy configuration adoption).
export function createSessionSliceReader({ links, readSlice }) {
  return async function (sessionId, indices, fields) {
    const chatId = (await links())[sessionId]
    if (!chatId) return undefined
    const selectedFields = Array.isArray(fields)
      ? [...new Set([...fields, 'id', 'sessionId', 'backgroundConfigVersion', 'conversationFeaturesVersion'])] : fields
    const selected = await readSlice(chatId, indices, selectedFields)
    const chat = selected?.chat
    if (!chat || chat.sessionId !== sessionId || chat.backgroundConfigVersion !== 1 || chat.conversationFeaturesVersion !== 1) return undefined
    return selected
  }
}
