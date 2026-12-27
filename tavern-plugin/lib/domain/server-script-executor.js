// EXPERIMENT: host side of the headless card-script executor (server-script-worker.js).
// Each game gets at most one disposable child process. The child may only reach
// the Tavern routes a script page needs; everything else is refused here.
import { fork } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isMobileRuntime } from './mobile-runtime.js'
import { buildSandboxedWorkerSpawnOptions } from './sandbox-worker-exec.js'
import { serveTemplateHistoryPipe } from './template-history-pipe.js'

const require = createRequire(import.meta.url)
const worker = fileURLToPath(new URL('./server-script-worker.js', import.meta.url))

// What an open play page uses to run card scripts. Card code inside the
// sandbox can reach this channel, so nothing beyond it is exposed.
const ALLOWED_METHODS = new Set([
  'getSession', 'hydrateTavernHelperMessages', 'getTavernHelperContext',
  'claimTavernScriptWork', 'startTavernScriptWork', 'getTavernScriptWorkState', 'heartbeatTavernScriptRuntime',
  'completeTavernHelperEvent', 'releaseTavernHelperRuntime',
  'updateTavernHelperPrompts', 'updateTavernHelperVariables', 'updateTavernHelperMessages', 'createTavernHelperMessages', 'deleteTavernHelperMessages',
  'getTavernHelperWorldbook', 'replaceTavernHelperWorldbook', 'patchTavernHelperWorldbook', 'createTavernHelperWorldbook', 'rebindTavernHelperWorldbooks', 'loadTavernWorldInfo',
  'generateTavernHelper', 'generateTavernHelperRaw', 'stopTavernHelperGeneration', 'stopAllTavernHelperGeneration',
  'recordMvuRuntimeDiagnostic', 'recordTavernCompatibilityCalls', 'saveTavernExtensionSettings', 'saveTavernWorldInfo', 'saveTavernChatData', 'syncTavernCustomMacros',
  'getFullPromptTemplateState', 'releaseFullTemplateRuntime', 'heartbeatFullTemplateRuntime', 'claimFullTemplateWork', 'completeFullTemplateWork'
])
const API_PREFIX = '/api/dsh-tavern/'
const SCRIPT_ORIGIN = 'http://tavern.invalid'
const HELPER_HISTORY_PATH = API_PREFIX + 'helper-history'
const ALLOWED_GET = /^\/api\/dsh-tavern\/(?:vendor\/|client-assets\/|remote-assets\/|plugin-assets\/|(?:static-assets|session-resource)$)/

// Like a page, only the game being played runs: a runtime lives while a page
// shows its game in the foreground or a settlement waits for it, and stops
// after both end. Switching back starts it again.
//
// Starting one is expensive: the child boots jsdom and evaluates the whole
// client bundle, which costs seconds. So the idle window is sized for reading,
// not for request latency — a player who pauses to read a scene, or replies
// after a minute, must find its runtime still warm. Thirty seconds reaped the
// child in the middle of ordinary play, and every later card-script event then
// paid a full cold boot before it could run.

function resolveEnvInt(name, fallback, min, max, unit = '') {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} 必须是 ${min} 到 ${max} 之间的整数${unit}`)
  }
  return value
}

export async function isServerScriptSessionBusy(sessionId, {
  dispatchStatus,
  readState,
  pendingMvuSettlement,
  backgroundActivity,
  foregroundRunning,
  hasCardScripts
} = {}) {
  if (dispatchStatus?.(sessionId)?.busy === true) return true
  const state = await Promise.resolve(readState?.(sessionId)).catch(() => null)
  if (!state) return false
  const officialMvu = Boolean(state.mvu?.enabled && state.mvu.owner === 'official')
  if (officialMvu && state.mvu.openingInitialization?.status === 'pending') return true
  const pendingMvu = pendingMvuSettlement?.(state)
  if (pendingMvu?.hasSubmission && !pendingMvu.prepared) return true
  const activity = backgroundActivity?.(state)
  if (activity && activity.role === 'settlement'
    && (activity.busy || activity.phase === 'pending' || activity.phase === 'running')) {
    return true
  }
  if (foregroundRunning?.(sessionId) === true) {
    if (officialMvu) return true
    if (await Promise.resolve(hasCardScripts?.(state)).catch(() => false)) return true
  }
  return false
}

export function createServerScriptExecutor({
  handle,
  readHistory,
  readResource,
  subscribeSignals,
  busy = () => false,
  lingerMs,
  reapIntervalMs,
  maxSessions,
  maxConcurrentStarts,
  startTimeoutMs = 30 * 1000,
  spawn = fork,
  logger = console,
  now = Date.now,
  maxOldSpaceMb
}) {
  const defaultHeapMb = isMobileRuntime() ? 384 : 1024
  const heapMb = Number(maxOldSpaceMb ?? process.env.DSH_TAVERN_SCRIPT_HEAP_MB ?? defaultHeapMb)
  if (!Number.isInteger(heapMb) || heapMb < 128 || heapMb > 4096) throw new RangeError('DSH_TAVERN_SCRIPT_HEAP_MB 必须是 128 到 4096 之间的整数（MB）')
  const resolvedLingerMs = lingerMs !== undefined
    ? Number(lingerMs)
    : resolveEnvInt('DSH_TAVERN_SCRIPT_LINGER_MS', isMobileRuntime() ? 90 * 1000 : 3 * 60 * 1000, 1000, 60 * 60 * 1000, '（毫秒）')
  if (!Number.isFinite(resolvedLingerMs) || resolvedLingerMs <= 0) throw new RangeError('lingerMs 必须是正数')
  const resolvedReapIntervalMs = reapIntervalMs !== undefined ? Number(reapIntervalMs) : Math.max(1000, Math.floor(resolvedLingerMs / 3))
  const resolvedMaxSessions = maxSessions !== undefined
    ? Number(maxSessions)
    : resolveEnvInt('DSH_TAVERN_SCRIPT_MAX_SESSIONS', isMobileRuntime() ? 1 : 2, 1, 16)
  if (!Number.isInteger(resolvedMaxSessions) || resolvedMaxSessions < 1 || resolvedMaxSessions > 16) {
    throw new RangeError('DSH_TAVERN_SCRIPT_MAX_SESSIONS 必须是 1 到 16 之间的整数')
  }
  const resolvedMaxConcurrentStarts = maxConcurrentStarts !== undefined
    ? Number(maxConcurrentStarts)
    : resolveEnvInt('DSH_TAVERN_SCRIPT_MAX_CONCURRENT_STARTS', 1, 1, 8)
  if (!Number.isInteger(resolvedMaxConcurrentStarts) || resolvedMaxConcurrentStarts < 1 || resolvedMaxConcurrentStarts > 8) {
    throw new RangeError('DSH_TAVERN_SCRIPT_MAX_CONCURRENT_STARTS 必须是 1 到 8 之间的整数')
  }
  const resolvedStartTimeoutMs = Math.max(100, Number(startTimeoutMs) || 30 * 1000)
  const records = new Map(), retryAfter = new Map(), starting = new Set(), pendingStarts = new Map()
  let failures = 0, disabled = false
  function failed(id) {
    retryAfter.set(id, now() + 5 * 60 * 1000)
    if (++failures >= 3 && !disabled) {
      disabled = true
      pendingStarts.clear()
      logger.warn('dsh-tavern: 服务端卡脚本运行时多次失败，本次运行改由页面执行卡脚本')
    }
  }
  function finishStart(id, record) {
    if (record?.startTimer != null) { clearTimeout(record.startTimer); record.startTimer = null }
    if (starting.delete(id)) drainStartQueue()
  }
  function stop(sessionId) {
    const id = String(sessionId || '')
    pendingStarts.delete(id)
    const record = records.get(id)
    if (!record) return
    records.delete(id)
    if (record.startTimer != null) { clearTimeout(record.startTimer); record.startTimer = null }
    starting.delete(id)
    record.stopSignals()
    record.child.kill('SIGKILL')
    logger.log('dsh-tavern: 服务端卡脚本运行时已停止', id)
    drainStartQueue()
  }
  let reaping = false
  const reaper = setInterval(async () => {
    if (reaping) return
    reaping = true
    try {
      for (const [id, entry] of [...pendingStarts.entries()]) {
        if (now() - entry.demandedAt <= resolvedLingerMs) continue
        if (await Promise.resolve(busy(id)).catch(() => true)) continue
        if (pendingStarts.get(id) === entry && now() - entry.demandedAt > resolvedLingerMs) pendingStarts.delete(id)
      }
      for (const record of [...records.values()]) {
        if (now() - record.demandedAt <= resolvedLingerMs) continue
        if (await Promise.resolve(busy(record.sessionId)).catch(() => true)) continue
        if (records.get(record.sessionId) === record && now() - record.demandedAt > resolvedLingerMs) stop(record.sessionId)
      }
    } finally { reaping = false }
  }, resolvedReapIntervalMs)
  reaper.unref?.()
  async function readSessionHistory(record, token, from, to) {
    const isActive = () => records.get(record.sessionId) === record
    try {
      if (readHistory && isActive()) {
        const result = await readHistory(record.sessionId, token, from, to)
        if (isActive()) return result
      }
    } catch {}
    throw new Error('History unavailable; refresh the session')
  }
  async function answer(record, message) {
    const reply = data => { if (record.child.connected) record.child.send({ type: 'fetch-result', id: message.id, ...data }, () => {}) }
    try {
      const url = new URL(String(message.path || ''), SCRIPT_ORIGIN)
      const { pathname } = url
      // SillyTavern feature probe served outside /api/dsh-tavern.
      if (url.origin === SCRIPT_ORIGIN && pathname === '/version' && message.method === 'GET') { reply({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ pkgVersion: '1.12.14' })) }); return }
      if (url.origin === SCRIPT_ORIGIN && pathname === HELPER_HISTORY_PATH && message.method === 'GET') {
        const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' }
        const { searchParams: query } = url
        try {
          const result = await readSessionHistory(record, query.get('cap'), Number(query.get('from') ?? NaN), Number(query.get('to') ?? NaN))
          reply({ status: 200, headers, body: Buffer.from(JSON.stringify(result)) })
        } catch (error) {
          reply({ status: 403, headers, body: Buffer.from(JSON.stringify({ error: error.message })) })
        }
        return
      }
      const allowed = message.method === 'POST' ? pathname.startsWith(API_PREFIX) && ALLOWED_METHODS.has(pathname.slice(API_PREFIX.length))
        : message.method === 'GET' && ALLOWED_GET.test(pathname)
      if (url.origin !== SCRIPT_ORIGIN || !allowed) {
        logger.warn('dsh-tavern: 服务端卡脚本运行时请求被拒绝', message.method, pathname)
        reply({ status: 403, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ ok: false, error: 'server script runtime may not call ' + pathname })) })
        return
      }
      // The session is pinned: a card cannot address another game through this channel.
      let body = message.body
      if (message.method === 'POST') {
        const payload = body ? JSON.parse(body) : {}
        payload.sessionId = record.sessionId
        body = JSON.stringify(payload)
      }
      const req = Readable.from(body === undefined ? [] : [Buffer.from(body)])
      Object.assign(req, { url: pathname + url.search, method: message.method, headers: { host: url.host, 'content-type': 'application/json' } })
      const chunks = []
      let status = 200
      const headers = {}
      const res = new Writable({ write(chunk, _encoding, done) { chunks.push(chunk); done() } })
      Object.assign(res, {
        headersSent: false,
        writeHead(code, values) {
          status = code
          for (const [name, value] of Object.entries(values || {})) this.setHeader(name, value)
          this.headersSent = true
          return this
        },
        setHeader(name, value) { headers[name.toLowerCase()] = value },
        getHeader(name) { return headers[name.toLowerCase()] }
      })
      try { await Promise.all([finished(res, { cleanup: true }), Promise.resolve().then(() => handle(req, res))]) }
      finally { if (!res.writableFinished) res.destroy() }
      const plain = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, String(value)]))
      // The child uses advanced IPC serialization, which preserves Buffer bytes.
      const bodyBytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
      reply({ status, headers: plain, body: bodyBytes.length ? bodyBytes : null })
    } catch (error) {
      reply({ error: String(error?.message || error) })
    }
  }
  function startChild(id, demandedAt) {
    const modules = dirname(dirname(require.resolve('jsdom/package.json')))
    const jsdomEntry = pathToFileURL(require.resolve('jsdom')).href
    const plugin = fileURLToPath(new URL('../../', import.meta.url))
    const { env, execArgv } = buildSandboxedWorkerSpawnOptions({
      baseDirs: [plugin],
      moduleDirs: [modules],
      heapMb,
      extraExecArgv: ['--experimental-vm-modules', '--no-warnings'],
    })
    const child = spawn(worker, [jsdomEntry], {
      env,
      execArgv,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc', readHistory || readResource ? 'pipe' : 'ignore'], serialization: 'advanced', windowsHide: true
    })
    const record = { sessionId: id, child, demandedAt: Math.max(demandedAt, now()), stderr: '', stopSignals: () => {}, startTimer: null }
    records.set(id, record)
    if (child.stdio?.[4]) {
      // Synchronous legacy Helper reads can only address this worker's save.
      serveTemplateHistoryPipe(child.stdio[4], async ({ token, messageId, kind }) => {
        if (kind !== 'resource') return readSessionHistory(record, token, messageId, messageId)
        if (readResource && records.get(id) === record && typeof token === 'string' && token.length <= 4096) {
          const json = await readResource(id, token)
          if (records.get(id) === record) return json
        }
        throw new Error('Resource unavailable')
      })
    }
    starting.add(id)
    record.startTimer = setTimeout(() => finishStart(id, record), resolvedStartTimeoutMs)
    record.startTimer.unref?.()
    record.stopSignals = subscribeSignals(id, signal => { if (child.connected) child.send({ type: 'signal', signal: { ...signal, snapshot: undefined } }, () => {}) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { record.stderr = (record.stderr + chunk).slice(-8192) })
    child.on('message', message => {
      if (message.type === 'fetch') void answer(record, message)
      else if (message.type === 'log') logger[message.level === 'error' ? 'error' : message.level === 'warn' ? 'warn' : 'log']('dsh-tavern[server-scripts ' + id.slice(0, 8) + ']', message.message)
      else if (message.type === 'started') { failures = 0; logger.log('dsh-tavern: 服务端卡脚本运行时已启动', id); finishStart(id, record) }
      else if (message.type === 'failed') { logger.error('dsh-tavern: 服务端卡脚本运行时启动失败', message.error); failed(id); stop(id) }
    })
    // A killed or crashed child must never take the Tavern service down with it.
    child.on('error', error => logger.warn('dsh-tavern: 服务端卡脚本运行时进程错误', id, String(error?.message || error)))
    child.on('exit', (code, signal) => {
      if (records.get(id) === record) {
        records.delete(id)
        record.stopSignals()
        logger.warn('dsh-tavern: 服务端卡脚本运行时退出', id, code, signal, record.stderr.slice(-2000))
        failed(id)
        finishStart(id, record)
      }
    })
    child.send({ type: 'start', sessionId: id }, () => {})
  }
  function drainStartQueue() {
    while (!disabled && starting.size < resolvedMaxConcurrentStarts && records.size < resolvedMaxSessions && pendingStarts.size > 0) {
      let chosenId = '', chosen = null
      for (const [id, entry] of pendingStarts) {
        if (!chosen || entry.priority > chosen.priority) { chosenId = id; chosen = entry }
      }
      if (!chosenId) break
      pendingStarts.delete(chosenId)
      if (records.has(chosenId) || now() < (retryAfter.get(chosenId) || 0)) continue
      startChild(chosenId, chosen.demandedAt)
    }
  }
  function touch(sessionId) {
    const id = String(sessionId || '')
    if (!id) return
    const existing = records.get(id)
    if (existing) { existing.demandedAt = now(); return }
    const queued = pendingStarts.get(id)
    if (queued) queued.demandedAt = now()
  }
  function demand(sessionId, options) {
    const id = String(sessionId || '')
    if (!id) return
    const priority = Number(options?.priority) || 0
    const existing = records.get(id)
    if (existing) { existing.demandedAt = now(); return }
    // A host that cannot run the headless runtime keeps the page path: after
    // repeated failures stop trying instead of respawning on every claim.
    if (disabled || now() < (retryAfter.get(id) || 0)) return
    const queued = pendingStarts.get(id)
    if (queued) {
      queued.demandedAt = now()
      if (priority > queued.priority) queued.priority = priority
      drainStartQueue()
      return
    }
    // At capacity, leave this game to its page (or let it wait for a slot):
    // evicting would let retained pages of other games restart theirs in a loop.
    if (records.size >= resolvedMaxSessions) return
    if (records.size + pendingStarts.size >= resolvedMaxSessions) {
      let lowestId = '', lowest = null
      for (const [pendingId, entry] of pendingStarts) {
        if (entry.priority < priority && (!lowest || entry.priority < lowest.priority)) { lowestId = pendingId; lowest = entry }
      }
      if (!lowestId) return
      pendingStarts.delete(lowestId)
    }
    pendingStarts.set(id, { priority, demandedAt: now() })
    drainStartQueue()
  }
  return Object.freeze({
    demand, touch, stop,
    has: sessionId => { const id = String(sessionId || ''); return records.has(id) || pendingStarts.has(id) },
    dispose() { clearInterval(reaper); pendingStarts.clear(); for (const id of [...records.keys()]) stop(id) }
  })
}
