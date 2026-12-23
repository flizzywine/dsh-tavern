// 原生 Android APK 事件直通桥：在服务端订阅 DSH 轮次生命周期，
// 以单行 `DSH_NATIVE_EVENT <json>` 输出到 stdout，供 TavernService 在锁屏/后台场景
// 精准驱动按需唤醒锁、灵动岛/实时更新与会话完成/失败通知。

const LOREBOOK_TOOLS = new Set(['read_lorebook', 'list_lorebook', 'grep_lorebook', 'query_lorebook'])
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

  let results = {}
  let lastFailure
  let pending = Promise.resolve()

  function beginBatchIfIdle() {
    if (activeSessions.size) return
    results = { done: 0, failed: 0, aborted: 0, picturesDone: 0 }
    lastFailure = null
  }

  // Freeze membership and counts before title lookups finish. Deliver in lifecycle order.
  function publish(kind, entry, extra = {}) {
    const sessions = [...activeSessions.values()]
      .map(snapshot)
      .sort((a, b) => Number(b.waiting) - Number(a.waiting))
    const counts = { ...results, turnCount: [...activeSessions.values()].filter(s => s.turn).length }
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

  function ensureSession(session) {
    const sessionId = String(session.id)
    let entry = activeSessions.get(sessionId)
    if (!entry) {
      beginBatchIfIdle()
      entry = { sessionId, title: titleFor(session), startedAt: Date.now(), images: new Map(), pictures: 0 }
      activeSessions.set(sessionId, entry)
    }
    return entry
  }

  function snapshot(entry) {
    const { sessionId, title, startedAt, turn, images, pictures, compacting } = entry
    return {
      sessionId, title, startedAt, waiting: !!turn?.waiting,
      ...(turn?.waiting && { detail: turn.detail }),
      phase: compacting ? 'compact' : turn ? turn.phase || 'write' : 'image',
      ...(turn?.characters && { characters: turn.characters }),
      ...(turn?.phase === 'retry' && { retry: turn.retry, retryAt: turn.retryAt }),
      ...(images.size && { images: images.size, pictures }),
    }
  }

  function releaseIfIdle(entry) {
    if (!entry.turn && !entry.compacting && !entry.images.size) activeSessions.delete(entry.sessionId)
  }

  function recordResult(entry, outcome) {
    results[outcome]++
    if (outcome === 'failed') lastFailure = entry.sessionId
    releaseIfIdle(entry)
  }

  // Send phase changes immediately, coalesce text deltas and never forward token content.
  function progress(entry, phase) {
    const turn = entry.turn
    const changed = turn.phase !== phase
    turn.phase = phase
    const remaining = 1500 - (Date.now() - turn.reportedAt)
    if (changed || remaining <= 0) {
      clearTimeout(turn.flush)
      turn.flush = null
      turn.reportedAt = Date.now()
      publish('progress', entry)
    } else if (phase === 'write' && !turn.flush) {
      turn.flush = setTimeout(() => {
        turn.flush = null
        turn.reportedAt = Date.now()
        publish('progress', entry)
      }, remaining)
      turn.flush.unref?.()
    }
  }

  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const entry = activeSessions.get(String(agent?.session?.id))
    const turn = entry?.turn
    if (!turn || !frame) return
    if (frame.type === 'start') {
      turn.calls.clear()
      turn.attempt = frame.attemptId
      turn.characters = 0
      if (turn.phase) progress(entry, 'write')
      return
    }
    if (frame.type !== 'chunk' || (turn.attempt && turn.attempt !== frame.attemptId)) return
    const chunk = frame.chunk
    if (chunk?.type === 'reasoning-delta') progress(entry, 'think')
    if (chunk?.type === 'tool-call-delta') progress(entry, 'tool')
    if (chunk?.type === 'text-delta') {
      for (const char of chunk.text || '') if (!/\s/u.test(char)) turn.characters++
      progress(entry, 'write')
    }
  })

  // Picture placeholders can outlive a turn or be created by a manual redraw.
  function mediaChanged({ sessionId, chatId, id, kind, status }) {
    if (!sessionId || !id || ownsBackground(sessionId)) return
    if (status === 'pending' && (kind === 'image' || kind?.endsWith('/image'))) {
      const entry = ensureSession({ id: sessionId })
      if (entry.images.has(id)) return
      entry.images.set(id, chatId)
      publish('progress', entry)
      return
    }
    const entry = activeSessions.get(sessionId)
    if (!entry?.images.delete(id)) return
    const outcome = status === 'ready' ? 'done' : status === 'failed' ? 'failed' : 'aborted'
    if (outcome === 'done') {
      entry.pictures++
      results.picturesDone++
    }
    recordResult(entry, outcome)
    publish('image_' + outcome, entry)
  }

  function chatRemoved(chatId) {
    for (const entry of activeSessions.values()) {
      for (const [id, owner] of entry.images) {
        if (owner === chatId) mediaChanged({ sessionId: entry.sessionId, id })
      }
    }
  }

  function finish(session, reason) {
    const sessionId = String(session.id)
    const failed = isErrorReason(reason)
    if (failed) {
      if (Date.now() - (reportedErrors.get(sessionId) || 0) < 2000) return
      reportedErrors.set(sessionId, Date.now())
    }
    const entry = activeSessions.get(sessionId)
    if (!entry?.turn && !failed) return
    const target = entry || ensureSession(session)
    const characters = target.turn?.characters || 0
    clearTimeout(target.turn?.flush)
    delete target.turn
    const outcome = failed ? 'failed' : isAbortedReason(reason) ? 'aborted' : 'done'
    recordResult(target, outcome)
    publish('turn_' + outcome, target, failed ? {
      error: cleanOneLine(reason?.error?.message || reason?.error || reason?.message || '', 100),
    } : { characters })
  }

  ctx.on('session/event', function (session, event) {
    const sessionId = String(session?.id || '')
    if (!sessionId || !event || ownsBackground(sessionId)) return
    const type = String(event.type || '')
    const turn = event.data?.turn
    if (type === 'turn/start') {
      if (isEditTurn(session, turn)) return
      reportedErrors.delete(sessionId)
      const entry = ensureSession(session)
      clearTimeout(entry.turn?.flush)
      entry.turn = { characters: 0, reportedAt: 0, calls: new Map() }
      publish('turn_start', entry)
    } else if (type === 'turn/end') {
      if (!isEditTurn(session, turn)) finish(session, event.data?.reason)
    } else if (type === 'compaction/start') {
      const entry = ensureSession(session)
      entry.compacting = true
      publish('progress', entry)
    } else if (type === 'compaction/end') {
      const entry = activeSessions.get(sessionId)
      if (!entry?.compacting) return
      delete entry.compacting
      releaseIfIdle(entry)
      publish('progress', entry)
    } else {
      const entry = activeSessions.get(sessionId)
      if (!entry?.turn) return
      if (type === 'llm/retry') {
        entry.turn.retry = event.data?.retry
        entry.turn.retryAt = Date.now() + Math.max(0, Number(event.data?.delayMs) || 0)
        progress(entry, 'retry')
      } else if (type === 'llm/retry-started') {
        progress(entry, 'write')
      } else if (type === 'tool/call' || type === 'tool/result') {
        const calls = entry.turn.calls
        if (type === 'tool/call') {
          calls.set(event.data?.callId, LOREBOOK_TOOLS.has(event.data?.name) ? 'lorebook' : 'tool')
        } else {
          calls.delete(event.data?.message?.toolCallId)
        }
        progress(entry, calls.values().next().value || 'write')
      } else if (/^(ask|question|approval|permission|confirm)(\/.*)?\/(resolved|answered|dismissed|decided)$/.test(type)) {
        if (!entry.turn.waiting) return
        entry.turn.waiting = false
        delete entry.turn.detail
        publish('attention_resolved', entry)
      } else if (isAttentionEventType(type)) {
        entry.turn.waiting = true
        entry.turn.detail = cleanOneLine(event.data?.question || event.data?.prompt || event.data?.message || event.data?.reason || '', 80)
        publish('attention', entry, { detail: entry.turn.detail })
      }
    }
  })

  ctx.on('agent/error', function (payload) {
    const session = payload?.agent?.session
    if (!session?.id || ownsBackground(String(session.id))) return
    finish(session, { kind: 'error', error: payload.error })
  })

  return { activeCount: () => activeSessions.size, mediaChanged, chatRemoved }
}
