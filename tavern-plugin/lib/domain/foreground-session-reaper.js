import { mobileScaled } from './mobile-runtime.js'
import { sessionEvents, sessionScanState } from './session-events.js'

// 非活跃前台长会话的默认内存预算：
// 切走多个超长对局后，避免几份完整的 DSH Session.log 同时驻留主进程堆内存（移动端收紧更明显）。
export const DEFAULT_FOREGROUND_IDLE_MS = mobileScaled(10 * 60 * 1000, 3 * 60 * 1000)
export const DEFAULT_FOREGROUND_MAX_LIVE = mobileScaled(4, 2)
export const DEFAULT_FOREGROUND_MIN_EVENTS = mobileScaled(200, 60)
const OVER_CAPACITY_GRACE_MS = 30 * 1000

/**
 * 追踪并按需释放前台 DSH Agent/Session 内存句柄。
 *
 * 注意：DSH 宿主会将 handle.dispose() 触发的 session/disposed 无条件广播为
 * api-session/removed，客户端收到后会把对应会话从列表移出，并将已打开或被
 * retain 的 Session 实例永久标记为 removed = true（输入框显示「会话不可用」）。
 * 因此默认不开启定时后台自动 reap（sweepIntervalMs = 0），仅在显式退役旧会话
 * （如换轨后的 evictNow）时释放句柄。
 */
export function createForegroundSessionReaper({
  agents,
  sessions,
  isOwnedForeground = () => true,
  isBusy = async () => false,
  idleMs = DEFAULT_FOREGROUND_IDLE_MS,
  maxLive = DEFAULT_FOREGROUND_MAX_LIVE,
  minEvents = DEFAULT_FOREGROUND_MIN_EVENTS,
  overCapacityGraceMs = OVER_CAPACITY_GRACE_MS,
  sweepIntervalMs = 0,
  now = Date.now,
  logger = console
} = {}) {
  const handles = new Map()
  const lastActiveAt = new Map()
  const evicting = new Set()
  let timer = null
  let reaping = null
  let stopped = false
  let restoreWrappers = null

  function touch(sessionId) {
    const id = typeof sessionId === 'string' ? sessionId : ''
    if (!id) return
    lastActiveAt.set(id, now())
  }

  function trackHandle(handle) {
    const agent = handle?.agent
    const id = typeof agent?.id === 'string' ? agent.id : ''
    if (!id || typeof handle?.dispose !== 'function') return handle
    if (agent.session?.header?.origin === 'subagent') return handle
    handles.set(id, { agent, dispose: handle.dispose.bind(handle) })
    touch(id)
    return handle
  }

  function forgetDisposedAgent(payload) {
    const agent = payload?.agent ?? payload
    const id = agent?.id
    if (!id || handles.get(id)?.agent !== agent) return
    handles.delete(id)
    lastActiveAt.delete(id)
  }

  function install(ctx) {
    if (!agents || restoreWrappers) return () => {}
    const restored = []
    if (ctx) restored.push(ctx.on('agent/disposed', forgetDisposedAgent))
    for (const method of ['create', 'resume']) {
      const original = agents[method]
      if (typeof original !== 'function') continue
      const wrapped = async function (...args) {
        const handle = await original.apply(this, args)
        return trackHandle(handle)
      }
      agents[method] = wrapped
      restored.push(() => { if (agents[method] === wrapped) agents[method] = original })
    }
    if (sweepIntervalMs > 0) {
      timer = setInterval(() => {
        void reap().catch(error => logger.warn?.('dsh-tavern: 空闲前台会话回收失败', error?.message || error))
      }, sweepIntervalMs)
      timer.unref?.()
    }
    restoreWrappers = () => {
      stopped = true
      if (timer) { clearTimeout(timer); clearInterval(timer); timer = null }
      for (const undo of restored) undo()
      restoreWrappers = null
    }
    return restoreWrappers
  }

  function isAgentIdle(agent) {
    if (!agent || !agent.session) return false
    const kind = agent.phase?.kind
    if (kind && kind !== 'idle') return false
    if (agent.status === 'running') return false
    const scan = sessionScanState(agent.session)
    if (scan.openTurn !== null || scan.lastTurnStartIndex > scan.lastTurnEndIndex || scan.compactionOpen) return false
    return true
  }

  async function reap() {
    if (stopped) return []
    if (reaping) return reaping
    reaping = (async () => {
      const evicted = []
      const liveForegrounds = []
      const time = now()
      for (const [id, entry] of [...handles.entries()]) {
        if (stopped) break
        const current = agents?.get?.(id)
        if (!current || current !== entry.agent) {
          handles.delete(id)
          continue
        }
        if (current.session?.header?.origin === 'subagent') {
          handles.delete(id)
          continue
        }
        if (!isOwnedForeground(id, current)) continue
        liveForegrounds.push({
          id,
          entry,
          lastActive: lastActiveAt.get(id) ?? 0,
          eventCount: sessionEvents(current.session).length
        })
      }
      // 从最久未活跃的前台会话开始检查，最新 maxLive 个始终受容量保护（仅当自身也超长且超时空闲时才回收）。
      liveForegrounds.sort((a, b) => a.lastActive - b.lastActive)
      const overCapCutoff = Math.max(0, liveForegrounds.length - maxLive)
      for (let idx = 0; idx < liveForegrounds.length; idx++) {
        const item = liveForegrounds[idx]
        if (stopped) break
        if (evicting.has(item.id)) continue
        const idleDuration = time - item.lastActive
        const overCap = idx < overCapCutoff && idleDuration >= overCapacityGraceMs
        const idleLong = idleDuration >= idleMs && item.eventCount >= minEvents
        if (!overCap && !idleLong) continue
        if (!isAgentIdle(item.entry.agent)) continue
        let busy = false
        try { busy = Boolean(await isBusy(item.id, item.entry.agent)) }
        catch { busy = true }
        if (busy || stopped) continue
        // 异步检查后再次确认状态仍为空闲且未被重新活跃访问。
        if (!isAgentIdle(item.entry.agent) || (lastActiveAt.get(item.id) ?? 0) > item.lastActive) continue
        if (agents?.get?.(item.id) !== item.entry.agent) {
          handles.delete(item.id)
          continue
        }
        evicting.add(item.id)
        try {
          if (typeof sessions?.flush === 'function') await sessions.flush(item.entry.agent.session)
          await item.entry.dispose()
          handles.delete(item.id)
          evicted.push(item.id)
        } catch (error) {
          logger.warn?.('dsh-tavern: 释放空闲前台会话失败', item.id, error?.message || error)
        } finally {
          evicting.delete(item.id)
        }
      }
      return evicted
    })().finally(() => { reaping = null })
    return reaping
  }

  async function evictNow(sessionId) {
    const id = typeof sessionId === 'string' ? sessionId : ''
    if (!id || evicting.has(id)) return false
    const entry = handles.get(id)
    if (!entry) return false
    const current = agents?.get?.(id)
    if (!current || current !== entry.agent) {
      handles.delete(id)
      lastActiveAt.delete(id)
      return false
    }
    if (!isAgentIdle(entry.agent)) return false
    evicting.add(id)
    try {
      if (typeof sessions?.flush === 'function') await sessions.flush(entry.agent.session)
      await entry.dispose()
      handles.delete(id)
      lastActiveAt.delete(id)
      return true
    } catch (error) {
      logger.warn?.('dsh-tavern: 立即释放前台会话失败', id, error?.message || error)
      return false
    } finally {
      evicting.delete(id)
    }
  }

  return Object.freeze({
    install,
    touch,
    trackHandle,
    reap,
    evictNow,
    trackedIds: () => [...handles.keys()]
  })
}
