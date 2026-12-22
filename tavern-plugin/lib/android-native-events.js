// 原生 Android APK 事件直通桥：在服务端订阅 DSH 轮次生命周期，
// 以单行 `DSH_NATIVE_EVENT <json>` 输出到 stdout，供 TavernService 在锁屏/后台场景
// 精准驱动按需唤醒锁、灵动岛/实时更新与会话完成/失败通知。

const PREFIX = 'DSH_NATIVE_EVENT '

function cleanOneLine(value, maxChars) {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`
}

function isAttentionEventType(type) {
  if (type === 'approval/policy' || type === 'permission/preset') return false
  const t = String(type || '').toLowerCase()
  return t.includes('question') || t.includes('approval') || t.includes('permission') || t.includes('confirm')
}

function isErrorReason(reason) {
  const kind = String(reason?.kind || reason || '').toLowerCase()
  return kind === 'error' || kind === 'failed' || kind === 'timeout' || kind === 'exception'
}

function isAbortedReason(reason) {
  const kind = String(reason?.kind || reason || '').toLowerCase()
  return kind === 'aborted' || kind === 'cancelled' || kind === 'canceled' || kind === 'stopped' || kind === 'interrupted'
}

export function isAndroidNativeEventsEnabled(env = process.env) {
  return env?.DSH_TAVERN_UPDATE_CHANNEL === 'apk' || env?.DSH_TAVERN_ANDROID_EVENTS === '1'
}

/**
 * 注册服务端原生事件桥。
 * @param {object} options
 */
export function registerAndroidNativeEventBridge({
  ctx,
  backgroundAgentRunner,
  resolveSessionTitle,
  isSurfaceEditTurn,
  writeLine = line => process.stdout.write(`${line}\n`),
  enabled = isAndroidNativeEventsEnabled(),
} = {}) {
  if (!enabled || !ctx || typeof ctx.on !== 'function') return { activeCount: () => 0 }

  const activeSessions = new Map()
  const reportedErrors = new Map() // sessionId -> timestamp

  function emit(payload) {
    try {
      writeLine(`${PREFIX}${JSON.stringify(payload)}`)
    } catch {
      // 输出通道异常不影响主业务
    }
  }

  async function titleFor(session) {
    const id = String(session?.id || '')
    let resolved = ''
    if (typeof resolveSessionTitle === 'function' && id) {
      try {
        // A stalled chat lookup must not hold later lifecycle events indefinitely.
        let timer
        try {
          resolved = String(await Promise.race([
            resolveSessionTitle(id),
            new Promise(resolve => { timer = setTimeout(resolve, 1000) }),
          ]) || '')
        } finally {
          clearTimeout(timer)
        }
      } catch {}
    }
    if (!resolved) {
      resolved = String(session?.header?.title || session?.title || '')
    }
    return cleanOneLine(resolved, 40)
  }

  function ownsBackground(sessionId) {
    if (!sessionId || !backgroundAgentRunner || typeof backgroundAgentRunner.owns !== 'function') return false
    try {
      return Boolean(backgroundAgentRunner.owns(sessionId))
    } catch {
      return false
    }
  }

  function isEditTurn(session, turn) {
    if (typeof isSurfaceEditTurn !== 'function') return false
    try {
      return Boolean(isSurfaceEditTurn(session, turn))
    } catch {
      return false
    }
  }

  let results = { done: 0, failed: 0, aborted: 0 }
  let lastFailure
  let pending = Promise.resolve()

  function beginBatchIfIdle() {
    if (activeSessions.size) return
    results = { done: 0, failed: 0, aborted: 0 }
    lastFailure = null
  }

  // Freeze membership and counts before title lookups finish. Deliver in lifecycle order.
  function publish(kind, entry, extra = {}) {
    const sessions = [...activeSessions.values()]
      .map(s => ({ ...s }))
      .sort((a, b) => Number(b.waiting) - Number(a.waiting))
    const counts = { ...results }
    const failure = lastFailure
    pending = pending.then(async () => {
      const activeSessions = await Promise.all(sessions.map(async s => ({
        ...s, title: await s.title,
      })))
      emit({
        kind, sessionId: entry.sessionId, title: await entry.title, ...extra,
        activeCount: activeSessions.length, activeSessions, ...counts,
        ...(failure && { lastFailureId: failure }),
      })
    })
  }

  function finish(session, reason) {
    const sessionId = String(session.id)
    const failed = isErrorReason(reason)
    if (failed) {
      if (Date.now() - (reportedErrors.get(sessionId) || 0) < 2000) return
      reportedErrors.set(sessionId, Date.now())
    }
    const entry = activeSessions.get(sessionId)
    if (!entry && !failed) return
    beginBatchIfIdle()
    activeSessions.delete(sessionId)
    const outcome = failed ? 'failed' : isAbortedReason(reason) ? 'aborted' : 'done'
    results[outcome]++
    const target = entry || { sessionId, title: titleFor(session) }
    if (failed) lastFailure = sessionId
    publish('turn_' + outcome, target, failed ? {
      error: cleanOneLine(reason?.error?.message || reason?.error || reason?.message || '', 100),
    } : {})
  }

  ctx.on('session/event', function (session, event) {
    const sessionId = String(session?.id || '')
    if (!sessionId || !event || ownsBackground(sessionId)) return
    const type = String(event.type || '')
    const turn = event.data?.turn
    if (type === 'turn/start') {
      if (isEditTurn(session, turn)) return
      beginBatchIfIdle()
      reportedErrors.delete(sessionId)
      const entry = { sessionId, title: titleFor(session), startedAt: Date.now(), waiting: false }
      activeSessions.set(sessionId, entry)
      publish('turn_start', entry)
    } else if (type === 'turn/end') {
      if (!isEditTurn(session, turn)) finish(session, event.data?.reason)
    } else {
      const entry = activeSessions.get(sessionId)
      if (!entry) return
      if (/^(ask|question|approval|permission|confirm)(\/.*)?\/(resolved|answered|dismissed|decided)$/.test(type)) {
        if (!entry.waiting) return
        entry.waiting = false
        delete entry.detail
        publish('attention_resolved', entry)
      } else if (isAttentionEventType(type)) {
        entry.waiting = true
        entry.detail = cleanOneLine(event.data?.question || event.data?.prompt || event.data?.message || event.data?.reason || '', 80)
        publish('attention', entry, { detail: entry.detail })
      }
    }
  })

  ctx.on('agent/error', function (payload) {
    const session = payload?.agent?.session
    if (!session?.id || ownsBackground(String(session.id))) return
    finish(session, { kind: 'error', error: payload.error })
  })

  return { activeCount: () => activeSessions.size }
}
