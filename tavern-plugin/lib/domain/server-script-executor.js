// EXPERIMENT: host side of the headless card-script executor (server-script-worker.js).
// Each game gets at most one disposable child process. The child may only reach
// the Tavern routes a script page needs; everything else is refused here.
import { fork } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { isMobileRuntime } from './mobile-runtime.js'

const require = createRequire(import.meta.url)
const worker = fileURLToPath(new URL('./server-script-worker.js', import.meta.url))

// What an open play page uses to run card scripts. Card code inside the
// sandbox can reach this channel, so nothing beyond it is exposed.
const ALLOWED_METHODS = new Set([
  'getSession', 'hydrateTavernHelperMessages', 'getTavernHelperContext',
  'claimTavernScriptWork', 'startTavernScriptWork', 'getTavernScriptWorkState', 'heartbeatTavernScriptRuntime',
  'completeTavernHelperEvent', 'releaseTavernHelperRuntime',
  'updateTavernHelperPrompts', 'updateTavernHelperVariables', 'updateTavernHelperMessages', 'createTavernHelperMessages',
  'getTavernHelperWorldbook', 'replaceTavernHelperWorldbook', 'patchTavernHelperWorldbook', 'loadTavernWorldInfo',
  'generateTavernHelper', 'generateTavernHelperRaw', 'stopTavernHelperGeneration', 'stopAllTavernHelperGeneration',
  'recordMvuRuntimeDiagnostic', 'recordTavernCompatibilityCalls', 'saveTavernExtensionSettings', 'saveTavernWorldInfo', 'saveTavernChatData',
  'getFullPromptTemplateState', 'releaseFullTemplateRuntime', 'heartbeatFullTemplateRuntime', 'claimFullTemplateWork', 'completeFullTemplateWork'
])
const API_PREFIX = '/api/dsh-tavern/'
const SCRIPT_ORIGIN = 'http://tavern.invalid'
const ALLOWED_GET = /^\/api\/dsh-tavern\/(?:vendor\/|client-assets\/|remote-assets\/|plugin-assets\/|(?:static-assets|helper-history|session-resource)$)/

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

export function createServerScriptExecutor({ handle, subscribeSignals, busy = () => false, lingerMs = isMobileRuntime() ? 2 * 60 * 1000 : 5 * 60 * 1000, reapIntervalMs = Math.max(1000, Math.floor(lingerMs / 3)), maxSessions = isMobileRuntime() ? 1 : 4, spawn = fork, logger = console, now = Date.now, maxOldSpaceMb }) {
  const defaultHeapMb = isMobileRuntime() ? 384 : 1024
  const heapMb = Number(maxOldSpaceMb ?? process.env.DSH_TAVERN_SCRIPT_HEAP_MB ?? defaultHeapMb)
  if (!Number.isInteger(heapMb) || heapMb < 128 || heapMb > 4096) throw new RangeError('DSH_TAVERN_SCRIPT_HEAP_MB 必须是 128 到 4096 之间的整数（MB）')
  const records = new Map(), retryAfter = new Map()
  let failures = 0, disabled = false
  function failed(id) {
    retryAfter.set(id, now() + 5 * 60 * 1000)
    if (++failures >= 3 && !disabled) {
      disabled = true
      logger.warn('dsh-tavern: 服务端卡脚本运行时多次失败，本次运行改由页面执行卡脚本')
    }
  }
  function stop(sessionId) {
    const record = records.get(sessionId)
    if (!record) return
    records.delete(sessionId)
    record.stopSignals()
    record.child.kill('SIGKILL')
    logger.log('dsh-tavern: 服务端卡脚本运行时已停止', sessionId)
  }
  let reaping = false
  const reaper = setInterval(async () => {
    if (reaping) return
    reaping = true
    try {
      for (const record of [...records.values()]) {
        if (now() - record.demandedAt <= lingerMs) continue
        if (await Promise.resolve(busy(record.sessionId)).catch(() => true)) continue
        if (records.get(record.sessionId) === record && now() - record.demandedAt > lingerMs) stop(record.sessionId)
      }
    } finally { reaping = false }
  }, reapIntervalMs)
  reaper.unref?.()
  async function answer(record, message) {
    const reply = data => { if (record.child.connected) record.child.send({ type: 'fetch-result', id: message.id, ...data }, () => {}) }
    try {
      const url = new URL(String(message.path || ''), SCRIPT_ORIGIN)
      const { pathname } = url
      // SillyTavern feature probe served outside /api/dsh-tavern.
      if (url.origin === SCRIPT_ORIGIN && pathname === '/version' && message.method === 'GET') { reply({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ pkgVersion: '1.12.14' })).toString('base64') }); return }
      const allowed = message.method === 'POST' ? pathname.startsWith(API_PREFIX) && ALLOWED_METHODS.has(pathname.slice(API_PREFIX.length))
        : message.method === 'GET' && ALLOWED_GET.test(pathname)
      if (url.origin !== SCRIPT_ORIGIN || !allowed) {
        logger.warn('dsh-tavern: 服务端卡脚本运行时请求被拒绝', message.method, pathname)
        reply({ status: 403, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ ok: false, error: 'server script runtime may not call ' + pathname })).toString('base64') })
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
      reply({ status, headers: plain, body: Buffer.concat(chunks).toString('base64') })
    } catch (error) {
      reply({ error: String(error?.message || error) })
    }
  }
  function demand(sessionId) {
    const id = String(sessionId || '')
    if (!id) return
    const existing = records.get(id)
    if (existing) { existing.demandedAt = now(); return }
    // A host that cannot run the headless runtime keeps the page path: after
    // repeated failures stop trying instead of respawning on every claim.
    if (disabled || now() < (retryAfter.get(id) || 0)) return
    // At capacity, leave this game to its page (or let it wait for a slot):
    // evicting would let retained pages of other games restart theirs in a loop.
    if (records.size >= maxSessions) return
    const modules = dirname(dirname(require.resolve('jsdom/package.json')))
    const plugin = fileURLToPath(new URL('../../', import.meta.url))
    const permissionFlag = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission'
    const child = spawn(worker, [], {
      env: { NODE_ENV: 'production', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
      execArgv: ['--experimental-vm-modules', '--no-warnings', permissionFlag, '--allow-fs-read=' + plugin, '--allow-fs-read=' + modules, '--max-old-space-size=' + heapMb],
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced', windowsHide: true
    })
    const record = { sessionId: id, child, demandedAt: now(), stderr: '', stopSignals: () => {} }
    records.set(id, record)
    record.stopSignals = subscribeSignals(id, signal => { if (child.connected) child.send({ type: 'signal', signal: { ...signal, snapshot: undefined } }, () => {}) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { record.stderr = (record.stderr + chunk).slice(-8192) })
    child.on('message', message => {
      if (message.type === 'fetch') void answer(record, message)
      else if (message.type === 'log') logger[message.level === 'error' ? 'error' : message.level === 'warn' ? 'warn' : 'log']('dsh-tavern[server-scripts ' + id.slice(0, 8) + ']', message.message)
      else if (message.type === 'started') { failures = 0; logger.log('dsh-tavern: 服务端卡脚本运行时已启动', id) }
      else if (message.type === 'failed') { logger.error('dsh-tavern: 服务端卡脚本运行时启动失败', message.error); stop(id); failed(id) }
    })
    // A killed or crashed child must never take the Tavern service down with it.
    child.on('error', error => logger.warn('dsh-tavern: 服务端卡脚本运行时进程错误', id, String(error?.message || error)))
    child.on('exit', (code, signal) => {
      if (records.get(id) === record) {
        records.delete(id)
        record.stopSignals()
        logger.warn('dsh-tavern: 服务端卡脚本运行时退出', id, code, signal, record.stderr.slice(-2000))
        failed(id)
      }
    })
    child.send({ type: 'start', sessionId: id }, () => {})
  }
  return Object.freeze({
    demand, stop,
    has: sessionId => records.has(String(sessionId || '')),
    dispose() { clearInterval(reaper); for (const id of [...records.keys()]) stop(id) }
  })
}
