import {serveTemplateHistoryPipe} from './template-history-pipe.js'
import { fork } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { redactMvuLoadError } from './mvu-diagnostics.js'
import { isMobileRuntime } from './mobile-runtime.js'

const rpcMethods = new Set(['getFullPromptTemplateState', 'saveFullPromptTemplateState',
  'saveFullPromptTemplateSettings', 'saveFullPromptTemplateGlobals', 'countFullTemplateTokens',
  'getFullTemplateWorldbook', 'replaceFullTemplateWorldbook', 'executeTemplateHostCommand'])
const require = createRequire(import.meta.url)
const worker = fileURLToPath(new URL('./server-template-worker.js', import.meta.url))

function isWithinDir(candidate, dir) {
  const rel = relative(dir, candidate)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

function safeRealpath(target) {
  try { return realpathSync(target) } catch { return null }
}

export function resolveTemplateWorkerReadAllowList(baseDirs, moduleDirs = []) {
  const allowed = new Set()
  const roots = []
  const addPath = target => {
    if (!target) return
    const normalized = resolve(target)
    if (roots.some(root => isWithinDir(normalized, root))) return
    allowed.add(normalized)
    roots.push(normalized)
  }
  const addWithRealpath = target => {
    if (!target) return null
    addPath(target)
    const real = safeRealpath(target)
    if (real) addPath(real)
    return real
  }
  for (const dir of baseDirs) addWithRealpath(dir)
  for (const dir of moduleDirs) {
    const scanRoot = addWithRealpath(dir) || (dir ? resolve(dir) : null)
    if (!scanRoot) continue
    let entries
    try { entries = readdirSync(scanRoot, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (entry.name === '.bin') continue
      const entryPath = join(scanRoot, entry.name)
      if (entry.isSymbolicLink()) {
        const real = safeRealpath(entryPath)
        if (real) addPath(real)
      } else if (entry.isDirectory() && entry.name.startsWith('@')) {
        let scoped
        try { scoped = readdirSync(entryPath, { withFileTypes: true }) } catch { continue }
        for (const sub of scoped) {
          if (!sub.isSymbolicLink()) continue
          const real = safeRealpath(join(entryPath, sub.name))
          if (real) addPath(real)
        }
      }
    }
  }
  return [...allowed]
}

function resolveEnvInt(name, fallback, min, max, unit = '') {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} 必须是 ${min} 到 ${max} 之间的整数${unit}`)
  }
  return value
}

function hasTemplateTextMarker(text) {
  return typeof text === 'string' && (text.includes('<%') || text.includes('{{outletPromptsInjected:'))
}

function hasRequestTemplateMarkers(request) {
  if (!request || typeof request !== 'object') return false
  if (hasTemplateTextMarker(request.system)) return true
  const messages = request.messages
  if (!Array.isArray(messages)) return false
  for (let i = 0; i < messages.length; i++) {
    const content = messages[i]?.content
    if (typeof content === 'string') {
      if (hasTemplateTextMarker(content)) return true
    } else if (Array.isArray(content)) {
      for (let j = 0; j < content.length; j++) {
        if (hasTemplateTextMarker(content[j]?.text)) return true
      }
    }
  }
  return false
}

function snapshotNeedsColdRequestWorker(snapshot) {
  const env = snapshot?.environment
  if (!env || typeof env !== 'object') return true
  const ejs = env.extension_settings?.EjsTemplate
  if (ejs?.enabled === false) return false
  const chars = env.characters
  const activeChar = Array.isArray(chars) ? chars[Number(env.this_chid) || 0] : null
  if (typeof activeChar?.description === 'string' && activeChar.description.includes('<%')) return true
  if (typeof activeChar?.scenario === 'string' && activeChar.scenario.includes('<%')) return true
  const worldbooks = env.worldbooks
  if (worldbooks && typeof worldbooks === 'object') {
    for (const book of Object.values(worldbooks)) {
      const rawEntries = book?.entries
      if (!rawEntries || typeof rawEntries !== 'object') continue
      const entries = Array.isArray(rawEntries) ? rawEntries : Object.values(rawEntries)
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        if (!entry || typeof entry !== 'object') continue
        const comment = typeof entry.comment === 'string' ? entry.comment : ''
        const content = typeof entry.content === 'string' ? entry.content : ''
        if (content.includes('<%') || content.includes('@@')
          || comment.includes('[GENERATE:') || comment.includes('@INJECT')
          || comment.includes('[InitialVariables]') || comment.includes('[RENDER:')
          || comment.includes('[Preprocessing]')) {
          return true
        }
      }
    }
  }
  return false
}

/** Service-owned sessions. No browser leases, heartbeat, or replay of started work. */
export function createServerTemplateRuntime({ rpc, store, timeoutMs = 120000, idleMs, maxSessions, maxConcurrentStarts, readOnly = false, maxOldSpaceMb, spawn = fork, onDiagnostic }) {
  const defaultHeapMb = isMobileRuntime() ? 384 : 1024
  const heapMb = Number(maxOldSpaceMb ?? process.env.DSH_TAVERN_TEMPLATE_HEAP_MB ?? defaultHeapMb)
  if (!Number.isInteger(heapMb) || heapMb < 128 || heapMb > 4096) throw new RangeError('DSH_TAVERN_TEMPLATE_HEAP_MB 必须是 128 到 4096 之间的整数（MB）')
  const resolvedIdleMs = idleMs !== undefined
    ? Number(idleMs)
    : resolveEnvInt('DSH_TAVERN_TEMPLATE_IDLE_MS', isMobileRuntime() ? 60000 : 120000, 1000, 60 * 60 * 1000, '（毫秒）')
  if (!Number.isFinite(resolvedIdleMs) || resolvedIdleMs <= 0) throw new RangeError('idleMs 必须是正数')
  const resolvedMaxSessions = maxSessions !== undefined
    ? Number(maxSessions)
    : resolveEnvInt('DSH_TAVERN_TEMPLATE_MAX_SESSIONS', isMobileRuntime() ? 1 : 2, 1, 16)
  if (!Number.isInteger(resolvedMaxSessions) || resolvedMaxSessions < 1 || resolvedMaxSessions > 16) {
    throw new RangeError('DSH_TAVERN_TEMPLATE_MAX_SESSIONS 必须是 1 到 16 之间的整数')
  }
  const resolvedMaxConcurrentStarts = maxConcurrentStarts !== undefined
    ? Number(maxConcurrentStarts)
    : resolveEnvInt('DSH_TAVERN_TEMPLATE_MAX_CONCURRENT_STARTS', 1, 1, 8)
  if (!Number.isInteger(resolvedMaxConcurrentStarts) || resolvedMaxConcurrentStarts < 1 || resolvedMaxConcurrentStarts > 8) {
    throw new RangeError('DSH_TAVERN_TEMPLATE_MAX_CONCURRENT_STARTS 必须是 1 到 8 之间的整数')
  }
  const sessions = new Map(), tails = new Map(), generations = new Map(), jobs = new Map()
  const capacityWaiters = new Set()
  const startWaiters = new Set()
  let startingCount = 0
  const wakeCapacity = () => { for (const wake of capacityWaiters) wake() }
  function wakeStart(sessionId = '') {
    if (sessionId) {
      for (const waiter of [...startWaiters]) {
        if (waiter.sessionId === sessionId) waiter.wake()
      }
    }
    let budget = resolvedMaxConcurrentStarts - startingCount
    while (budget-- > 0 && startWaiters.size > 0) {
      let chosen = null
      for (const waiter of startWaiters) {
        if (!chosen || waiter.priority > chosen.priority) chosen = waiter
      }
      if (!chosen) break
      chosen.wake()
    }
  }
  function wakeAllStarts() {
    for (const waiter of [...startWaiters]) waiter.wake()
  }
  function finishStart(record) {
    if (!record || record.startSettled) return
    record.startSettled = true
    startingCount = Math.max(0, startingCount - 1)
    wakeStart()
  }
  let disposed = false
  const journalPath = id => 'template-work/' + createHash('sha256').update(id).digest('hex') + '.json'
  const save = (id, job, failure = false) => store && (failure || !job.transient) ? store.writeJson(journalPath(id), job) : Promise.resolve()
  function stop(record, error = new Error('服务端提示词模板执行已停止')) {
    if (sessions.get(record.sessionId) === record) sessions.delete(record.sessionId)
    record.closed = true
    finishStart(record)
    clearTimeout(record.idle)
    for (const item of record.pending.values()) { clearTimeout(item.timer); item.reject(error) }
    record.pending.clear()
    record.child.kill('SIGKILL')
    wakeCapacity()
  }
  function request(record, message) {
    if (record.closed) return Promise.reject(new Error('服务端提示词模板进程已退出'))
    return new Promise((resolve, reject) => {
      const id = randomUUID()
      const timer = setTimeout(() => stop(record, Object.assign(new Error('服务端提示词模板执行超时，已停止执行；已开始的模板不会自动重试'), { code: 'FULL_TEMPLATE_EXECUTION_TIMEOUT' })), timeoutMs)
      record.pending.set(id, { resolve, reject, timer })
      record.child.send({ ...message, id }, error => { if (error) stop(record, error) })
    })
  }
  async function start(sessionId, generation, priority = 1) {
    while (true) {
      if (disposed || generation !== generations.get(sessionId)) throw new Error('提示词模板任务已取消')
      if (sessions.size >= resolvedMaxSessions) {
        const idle = [...sessions.values()].filter(item => !item.busy).sort((a, b) => a.usedAt - b.usedAt)[0]
        if (idle) { stop(idle); continue }
        await new Promise((resolve, reject) => {
          const wake = () => { clearTimeout(timer); capacityWaiters.delete(wake); resolve() }
          const timer = setTimeout(() => { capacityWaiters.delete(wake); reject(new Error('服务端模板执行队列繁忙，等待超时')) }, timeoutMs)
          capacityWaiters.add(wake)
        })
        continue
      }
      if (startingCount >= resolvedMaxConcurrentStarts) {
        await new Promise((resolve, reject) => {
          const waiter = {
            sessionId, priority,
            wake() { clearTimeout(timer); startWaiters.delete(waiter); resolve() }
          }
          const timer = setTimeout(() => { startWaiters.delete(waiter); reject(new Error('服务端模板冷启动队列繁忙，等待超时')) }, timeoutMs)
          startWaiters.add(waiter)
        })
        continue
      }
      break
    }
    if (disposed || generation !== generations.get(sessionId)) throw new Error('提示词模板任务已取消')
    // Do not inherit API keys, NODE_OPTIONS or arbitrary launch flags. File access
    // is limited to executable dependencies and plugin code, never profile data.
    const modules = dirname(dirname(require.resolve('jsdom/package.json')))
    const jsdomEntry = pathToFileURL(require.resolve('jsdom')).href
    const plugin = fileURLToPath(new URL('../../', import.meta.url))
    const allowFsReadArgs = resolveTemplateWorkerReadAllowList([plugin], [modules]).map(dir => '--allow-fs-read=' + dir)
    // Node 24 removed the experimental alias; older hosts still need it.
    const permissionFlag = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission'
    const child = spawn(worker, [jsdomEntry], { env: { NODE_ENV: 'production', ...(process.platform === 'darwin' ? { MallocSpaceEfficient: '1' } : process.platform === 'linux' ? { MALLOC_ARENA_MAX: '2', MALLOC_TRIM_THRESHOLD_: '131072' } : {}), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
      execArgv: [permissionFlag, ...allowFsReadArgs, '--optimize-for-size', '--max-semi-space-size=1', '--max-old-space-size=' + heapMb],
      stdio: ['ignore', 'ignore', 'pipe', 'ipc', 'pipe'], serialization: 'advanced', windowsHide: true })
    const record = { child, sessionId, pending: new Map(), busy: true, ready: false, closed: false, startSettled: false, stderr: '', usedAt: Date.now(), writes: Promise.resolve() }
    startingCount++
    sessions.set(sessionId, record)
    if (child.stdio?.[4]) {
      serveTemplateHistoryPipe(child.stdio[4], async args => {
        if(record.closed || !record.busy)throw Error('Expired template history read')
        return rpc('getPromptTemplateHistory',{sessionId,token:args.token,messageId:args.messageId})
      })
    }
    child.on('error', error => stop(record, error))
    // Retain only a bounded stderr tail. Wait for stdio to close so V8's fatal
    // message is available; SIGABRT alone does not establish an OOM diagnosis.
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { record.stderr = (record.stderr + chunk).slice(-16384) })
    child.on('close', (code, signal) => {
      if (record.closed) return
      const outOfMemory = /FATAL ERROR:[^\r\n]*(?:heap out of memory|Reached heap limit|Ineffective mark-compacts near heap limit)/i.test(record.stderr)
      const diagnostic = { phase: record.ready ? 'execution' : 'initialization', exitCode: code, signal,
        heapMb, outOfMemory, stderr: redactMvuLoadError(record.stderr, 16384).slice(-8192) }
      const message = outOfMemory
        ? `服务端提示词模板内存不足（V8 老生代上限 ${heapMb} MB，${signal || code}），任务未重试`
        : `服务端提示词模板进程退出 (${signal || code})，任务未重试`
      const error = Object.assign(new Error(message), {
        code: outOfMemory ? 'FULL_TEMPLATE_OUT_OF_MEMORY' : 'FULL_TEMPLATE_WORKER_EXIT', workerDiagnostic: diagnostic
      })
      try { onDiagnostic?.(diagnostic) } catch { /* Logging cannot prevent task rejection. */ }
      stop(record, error)
    })
    child.on('message', async message => {
      if (record.closed) return
      if (message.type === 'result') {
        const item = record.pending.get(message.id)
        if (!item) return
        record.pending.delete(message.id); clearTimeout(item.timer)
        // The template engine rethrows a failed RPC by its message alone: restore the code that RPC carried.
        const code = message.code || record.rpcErrorCodes?.get(message.error)
        record.rpcErrorCodes?.clear()
        message.error ? item.reject(Object.assign(new Error(message.error), code ? { code } : {})) : item.resolve(message.result)
      } else if (message.type === 'rpc') {
        // Bind ownership here, not to the arguments supplied by template code.
        const operation = record.writes.then(async () => {
          if (record.closed || !record.busy || !rpcMethods.has(message.method)) throw new Error('Unsupported or expired template RPC')
          return rpc(message.method, { ...message.args, sessionId })
        })
        record.writes = operation.catch(() => {})
        try {
          const result = await operation
          if (!record.closed) child.send({ type: 'rpc-result', id: message.id, result }, () => {})
        } catch (error) {
          if (error?.code) (record.rpcErrorCodes ||= new Map()).set(String(error.message || error), String(error.code))
          if (!record.closed) child.send({ type: 'rpc-result', id: message.id, error: String(error.message || error), ...(error?.code ? { code: String(error.code) } : {}) }, () => {})
        }
      }
    })
    record.initialization = request(record, { type: 'initialize', sessionId, readOnly }).then(() => { record.ready = true }).finally(() => finishStart(record))
    return record
  }
  async function invoke(sessionId, operation, input, transient = false, readOnlyProjection = false) {
    if (disposed || !sessionId) throw new Error('服务端提示词模板会话不可用')
    // Fast-path for cold request projection: when no worker is running yet and neither the
    // outgoing prompt nor the session's character/worldbooks contain any EJS/template directives,
    // skip spawning a disposable JSDOM+engine worker process (500-1500 ms + ~200 MB RAM).
    if (operation === 'request' && transient === true && spawn === fork
      && !sessions.has(sessionId) && !tails.has(sessionId)
      && input?.request && !hasRequestTemplateMarkers(input.request)) {
      const generation = generations.get(sessionId)
      const snapshot = await rpc('getFullPromptTemplateState', { sessionId }).catch(() => null)
      if (disposed || generation !== generations.get(sessionId)) throw new Error('提示词模板任务已取消')
      if (!sessions.has(sessionId) && !tails.has(sessionId) && !snapshotNeedsColdRequestWorker(snapshot)) {
        const hasSystem = typeof input.request.system === 'string'
        return { messages: input.request.messages, ...(hasSystem ? { system: input.request.system } : {}) }
      }
    }
    // Match the former JSON transport: host-only callbacks (notably random)
    // stay in the caller; randomSeed/randomRef carry deterministic evaluation.
    // request 投影输入本身是纯消息/系统文本对象，跳过 MB 级同步深拷贝，直接交由 IPC 序列化。
    if (operation !== 'request') input = JSON.parse(JSON.stringify(input))
    const generation = generations.get(sessionId)
    const startPriority = operation === 'synchronize' ? 0 : 1
    const pending = (tails.get(sessionId) || Promise.resolve()).catch(() => {}).then(async () => {
      if (disposed || generation !== generations.get(sessionId)) throw new Error('提示词模板任务已取消')
      const job = { id: randomUUID(), operation, phase: 'executing', createdAt: Date.now(), transient }
      jobs.set(sessionId, job)
      let record
      try {
        await save(sessionId, job)
        if (disposed || generation !== generations.get(sessionId)) throw new Error('提示词模板任务已取消')
        record = sessions.get(sessionId) || await start(sessionId, generation, startPriority)
        record.busy = true; clearTimeout(record.idle)
        await record.initialization
        const result = operation === 'connect' ? undefined
          : await request(record, operation === 'synchronize' ? { type: 'synchronize' } : { type: 'project', operation, input, readOnlyProjection })
        if (disposed || generation !== generations.get(sessionId)) throw new Error('提示词模板任务已取消')
        job.phase = 'completed'; job.completedAt = Date.now()
        await save(sessionId, job)
        return result
      } catch (error) {
        job.phase = 'interrupted'; job.error = String(error.message || error)
        if (error.workerDiagnostic) job.workerDiagnostic = error.workerDiagnostic
        // Display jobs skip routine journals, but their crashes need evidence too.
        try { await save(sessionId, job, true) }
        finally { if (record) { stop(record, error); await record.writes } }
        throw error
      } finally {
        if (record && !record.closed) {
          record.busy = false; record.usedAt = Date.now()
          record.idle = setTimeout(() => stop(record), resolvedIdleMs); record.idle.unref?.()
          wakeCapacity()
        }
        jobs.delete(sessionId)
      }
    })
    tails.set(sessionId, pending)
    try { return await pending } finally { if (tails.get(sessionId) === pending) tails.delete(sessionId) }
  }
  return {
    forSession: sessionId => ({
      historyContext: 'session',
      projectionScopeChanges: true,
      connect: () => invoke(sessionId, 'connect', {}, true),
      renderInput: (text, context = {}) => invoke(sessionId, 'input', { text, context }),
      prepareWorldbook: (entries, context = {}) => invoke(sessionId, 'worldbook', { entries, context }),
      prepareWorldbookProjection: (entries, context = {}) => invoke(sessionId, 'worldbook', { entries, context }, true),
      command: text => invoke(sessionId, 'command', { text }),
      render: (template, context = {}) => invoke(sessionId, 'render', { template, context }),
      renderProjection: (template, context = {}) => invoke(sessionId, 'render', { template, context }, true),
      renderProjections: (items, context = {}) => invoke(sessionId, 'renderMany', { items, context }, true),
      renderMessages: (messages, context = {}) => invoke(sessionId, 'messages', { messages, context }),
      projectRequest: request => invoke(sessionId, 'request', { request }),
      projectRequestProjection: request => invoke(sessionId, 'request', { request }, true),
      initializeVariables: (entries, context = {}) => invoke(sessionId, 'initialize', { entries, context })
    }),
    forReadOnlyProjection: sessionId => ({
      historyContext: 'session',
      projectionScopeChanges: true,
      prepareWorldbook: (entries, context = {}) => invoke(sessionId, 'worldbook', { entries, context }, true, true),
      render: (template, context = {}) => invoke(sessionId, 'render', { template, context }, true, true),
      renderProjections: (items, context = {}) => invoke(sessionId, 'renderMany', { items, context }, true, true)
    }),
    synchronize: sessionId => invoke(sessionId, 'synchronize', {}, true),
    inspect: async sessionId => {
      const record = sessions.get(sessionId)
      return { executor: 'node', heapMb, present: Boolean(record), ready: Boolean(record?.ready), busy: Boolean(record?.busy),
        phase: record?.busy ? 'executing' : 'idle', heartbeat: null, task: jobs.get(sessionId) || (store && await store.readJson(journalPath(sessionId))) || null }
    },
    cancel(sessionId) { generations.set(sessionId, randomUUID()); const record = sessions.get(sessionId); if (record) stop(record, new Error('提示词模板任务已手动取消')); wakeStart(sessionId); wakeCapacity() },
    async dispose() { disposed = true; for (const record of sessions.values()) stop(record); wakeAllStarts(); wakeCapacity(); await Promise.allSettled([...tails.values()]) }
  }
}
