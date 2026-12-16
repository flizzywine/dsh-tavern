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

  const activeSessions = new Map() // sessionId -> { title, turn, startedAt }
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
    const cached = activeSessions.get(id)?.title
    if (cached) return cached
    let resolved = ''
    if (typeof resolveSessionTitle === 'function' && id) {
      try {
        resolved = String(await resolveSessionTitle(id) || '')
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

  ctx.on('session/event', function (session, event) {
    const sessionId = String(session?.id || '')
    if (!sessionId || !event || ownsBackground(sessionId)) return
    const type = String(event.type || '')
    const turn = event.data?.turn

    if (type === 'turn/start') {
      if (isEditTurn(session, turn)) return
      reportedErrors.delete(sessionId)
      const entry = { title: '', turn: turn ?? null, startedAt: Date.now() }
      activeSessions.set(sessionId, entry)
      void titleFor(session).then(title => {
        if (activeSessions.has(sessionId)) activeSessions.get(sessionId).title = title
        emit({
          kind: 'turn_start',
          sessionId,
          title,
          activeCount: activeSessions.size,
        })
      })
      return
    }

    if (isAttentionEventType(type) && !type.endsWith('/resolved') && !type.endsWith('/answered') && !type.endsWith('/dismissed')) {
      void titleFor(session).then(title => {
        const detail = cleanOneLine(event.data?.question || event.data?.prompt || event.data?.message || '', 80)
        emit({
          kind: 'attention',
          sessionId,
          title,
          detail,
          activeCount: activeSessions.size,
        })
      })
      return
    }

    if (type === 'turn/end') {
      if (isEditTurn(session, turn)) return
      const prev = activeSessions.get(sessionId)
      activeSessions.delete(sessionId)
      const reason = event.data?.reason
      const failed = isErrorReason(reason)
      const aborted = isAbortedReason(reason)
      const activeCount = activeSessions.size
      if (failed) {
        const lastErrAt = reportedErrors.get(sessionId) || 0
        if (Date.now() - lastErrAt < 2000) return
        reportedErrors.set(sessionId, Date.now())
      }
      void titleFor(session).then(title => {
        const finalTitle = title || prev?.title || ''
        if (aborted) {
          emit({ kind: 'turn_aborted', sessionId, title: finalTitle, activeCount })
          return
        }
        if (failed) {
          const errText = cleanOneLine(reason?.error?.message || reason?.error || reason?.message || '', 100)
          emit({ kind: 'turn_failed', sessionId, title: finalTitle, error: errText, activeCount })
          return
        }
        emit({ kind: 'turn_done', sessionId, title: finalTitle, activeCount })
      })
    }
  })

  ctx.on('agent/error', function (payload) {
    const session = payload?.agent?.session
    const sessionId = String(session?.id || '')
    if (!sessionId || ownsBackground(sessionId)) return
    const lastErrAt = reportedErrors.get(sessionId) || 0
    if (Date.now() - lastErrAt < 2000) return
    reportedErrors.set(sessionId, Date.now())
    const prev = activeSessions.get(sessionId)
    activeSessions.delete(sessionId)
    const errText = cleanOneLine(payload?.error?.message || payload?.error || '', 100)
    void titleFor(session).then(title => {
      emit({
        kind: 'turn_failed',
        sessionId,
        title: title || prev?.title || '',
        error: errText,
        activeCount: activeSessions.size,
      })
    })
  })

  return {
    activeCount: () => activeSessions.size,
  }
}
