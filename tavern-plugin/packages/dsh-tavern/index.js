// Queue a directory switch for when Desktop exits, then ask it to quit and reopen it.
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { appendFileSync, createWriteStream, readFileSync } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { inspectInstallation, validateInstallationRequest } from './lib/installation.mjs'
import { readAchievementLibrary } from './lib/achievements.mjs'
import { captureOwnedProcesses } from './lib/processes.mjs'
import { prepareWindowsQuit, requestDesktopQuit } from './lib/quit.mjs'
import { beginNextSwitch, cancelSwitch, confirmNextUpdate, observeQuitAttempts, recordPendingQuitStatus, relaunchApp, releaseNextSwitch, scheduleSwitch, startNextSwitch } from './lib/helper.mjs'
import { createTavernShortcut } from './lib/shortcut.mjs'
import { assertStandaloneIdle, validateSwitchBackup, canInstallTavern, detectAppExe, fail, isActiveTavern, isDesktopApp, isOfficialDesktopApp, isDesktopTavernWindow, launcherPaths, readLinkTarget, statusPayload, validateDesktopLaunch, validateLauncherStorage, validateOriginalRestore, validateTarget } from './lib/state.mjs'
import { consumeProfileContinuation, initializeDefaultProfile, setDefaultProfile, startupSwitchMode } from './lib/startup-profile.mjs'

/** Shared RPC channel owned by this plugin; the browser half calls it by name. */
const CHANNEL = '/profile-bridge'
const launcherVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const LOGO_PATH = `${CHANNEL}/logo.png`
const OFFLINE_UPLOAD_PATH = `${CHANNEL}/offline-update-upload`
const OFFLINE_UPLOAD_MAX_BYTES = 50 * 1024 * 1024
const OFFLINE_UPLOAD_MAX_AGE_MS = 60 * 60 * 1000
const UPLOAD_ID_RE = /^[0-9a-f-]{36}$/

/** Control requests are tiny; anything larger is refused instead of buffered. */
const BODY_LIMIT_BYTES = 64 * 1024

function offlineUploadDir(paths) {
  return join(paths.stateDir, 'offline-uploads')
}

async function sweepOfflineUploads(dir) {
  const now = Date.now()
  for (const name of await readdir(dir).catch(() => [])) {
    const file = join(dir, name)
    const info = await stat(file).catch(() => null)
    if (info && now - info.mtimeMs > OFFLINE_UPLOAD_MAX_AGE_MS) {
      await rm(file, { force: true }).catch(() => {})
    }
  }
}

async function receiveOfflineUpload(req, dir) {
  await mkdir(dir, { recursive: true })
  void sweepOfflineUploads(dir)
  const id = randomUUID()
  const file = join(dir, `${id}.zip`)
  let size = 0
  const meter = new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length
      if (size > OFFLINE_UPLOAD_MAX_BYTES) {
        done(Object.assign(new Error(`离线安装包不能超过 ${Math.round(OFFLINE_UPLOAD_MAX_BYTES / 1048576)} MB`), { code: 'payload-too-large' }))
      } else {
        done(null, chunk)
      }
    },
  })
  try {
    await pipeline(req, meter, createWriteStream(file, { mode: 0o600 }))
  } catch (error) {
    await rm(file, { force: true }).catch(() => {})
    throw error
  }
  if (!size) {
    await rm(file, { force: true }).catch(() => {})
    fail('bad-request', '上传的离线安装包是空的。')
  }
  return { id, size }
}

async function resolveOfflineUpload(dir, uploadId) {
  const id = String(uploadId || '')
  if (!UPLOAD_ID_RE.test(id)) fail('not-found', '上传的离线安装包不存在或已过期，请重新导入。')
  const file = join(dir, `${id}.zip`)
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) fail('not-found', '上传的离线安装包不存在或已过期，请重新导入。')
  return { file, remove: () => rm(file, { force: true }).catch(() => {}) }
}

const updateActions = new Map([
  ['update-status', 'status'], ['check-update', 'check'], ['set-update-source', 'setUpdateSource'],
  ['start-update', 'start'], ['cancel-update', 'cancel'], ['restart-desktop-update', 'restart'],
  ['inspect-offline-update', 'inspectOffline'], ['start-offline-update', 'startOffline'],
])
let installedUpdater

async function dispatchUpdaterAction({ updater, method, paths, payload, canUpdate, next = false, installation = null }) {
  if (method === 'inspectOffline') {
    if (typeof updater.inspectOffline !== 'function') fail('update-unavailable', '当前酒馆版本不支持离线安装包预检，请先升级到支持离线升级的版本。')
    const taken = await resolveOfflineUpload(offlineUploadDir(paths), payload?.uploadId)
    try {
      const inspection = await updater.inspectOffline(taken.file)
      return { uploadId: payload.uploadId, inspection, canUpdate }
    } catch (error) {
      await taken.remove()
      throw error
    }
  }
  if (method === 'startOffline') {
    if (typeof updater.startOffline !== 'function' || (next && typeof updater.inspectOffline !== 'function')) {
      fail('update-unavailable', '当前酒馆版本不支持离线安装包升级。')
    }
    const taken = await resolveOfflineUpload(offlineUploadDir(paths), payload?.uploadId)
    try {
      if (next) {
        const inspected = await updater.inspectOffline(taken.file)
        if (!inspected.compatible) fail('incompatible', inspected.compatibilityReason || '当前宿主版本与该离线安装包不兼容。')
        const scheduled = await runSwitch('install', paths, { confirmed: true, offlineArchive: taken.file }, installation)
        return { ...(await updater.status()), canUpdate: false, scheduled }
      }
      return { ...await updater.startOffline(taken.file, { cleanupArchive: true }), canUpdate }
    } catch (error) {
      await taken.remove()
      throw error
    }
  }
  if (method === 'restart') {
    if (next || !isOfficialDesktopApp()) fail('not-desktop', '请在官方 DeepSeek Harness 中重启应用。')
    const current = await updater.status()
    if (!current.awaitingDesktopExit) fail('update-not-ready', '新版尚未准备好，或当前更新已结束。')
    validateDesktopLaunch(paths, process.execPath)
    const closesApp = await requestDesktopQuit({ pid: process.ppid, executable: process.execPath })
    return { ...current, canUpdate, closesApp }
  }
  if (method === 'setUpdateSource') {
    if (typeof updater.setUpdateSource !== 'function') fail('update-unavailable', '当前酒馆版本不支持切换更新源，请先更新到最新版。')
    return { ...await updater.setUpdateSource(payload?.source), canUpdate }
  }
  if (next && method === 'start') {
    let current = typeof updater.status === 'function' ? await updater.status() : null
    if (!current || !['update-available', 'repair-required'].includes(current.phase)) current = await updater.check()
    if (!['update-available', 'repair-required'].includes(current.phase)) return { ...current, canUpdate }
    const scheduled = await runSwitch('install', paths, { confirmed: true, ...(current.updateSource ? { updateSource: current.updateSource } : {}) }, installation)
    return { ...current, canUpdate: false, scheduled }
  }
  return { ...await updater[method](), canUpdate }
}

async function runUpdate(method, paths, payload) {
  const installation = inspectInstallation(paths)
  const next = paths.host === 'next'
  const original = paths.activeDir === join(paths.profilesDir, 'desktop')
  const desktopApp = isDesktopApp()
  if (!next && !(original && desktopApp) && !isDesktopTavernWindow(paths, installation)) {
    fail('not-desktop', '请在 DSH 桌面或 DSH 酒馆独立窗口中管理更新。')
  }
  if (!installation.available) fail('update-unavailable', installation.reason)
  // Official updates run from Tavern and refresh the inactive original launcher.
  // NEXT prepares the update from either managed Profile before asking to restart.
  // The Windows publisher needs the native desktop's exit gate to replace the running install.
  const standaloneWindows = !next && !desktopApp && process.platform === 'win32'
  const canUpdate = !standaloneWindows && (isActiveTavern(paths, installation) || (next && original))
  if (['start', 'startOffline', 'cancel', 'restart'].includes(method) && !canUpdate) {
    if (standaloneWindows) fail('update-unavailable', '请打开官方 DeepSeek Harness，切换到酒馆并停止独立后台后，再在启动器中更新。')
    fail('update-unavailable', next ? '请在 NEXT 的原版 DSH 或酒馆配置中更新。' : '请先切换到 DSH 酒馆，再在启动器中更新。')
  }
  const sourceRoot = installation.appDir
  const dataRoot = join(installation.sharedHome, 'profile-data', 'tavern', 'data')
  const runtimeHost = next ? 'next' : 'desktop'
  const key = JSON.stringify([sourceRoot, dataRoot, runtimeHost])
  if (installedUpdater?.key !== key) {
    // Use the updater in the verified Tavern installation.
    const runtime = join(sourceRoot, 'tavern-plugin', 'lib')
    const entry = pathToFileURL(join(runtime, 'application-updater.js'))
    const service = import(entry.href).then(({ createApplicationUpdater }) => createApplicationUpdater({
      dataRoot, sourceRoot, dshHome: installation.sharedHome, runtimeHost,
      hostDependencyAnchor: join(runtime, 'index.js'),
    }))
    installedUpdater = { key, service }
    service.catch(() => { if (installedUpdater?.service === service) installedUpdater = undefined })
  }
  const updater = await installedUpdater.service
  return dispatchUpdaterAction({ updater, method, paths, payload, canUpdate, next, installation })
}

/** Host services this plugin needs. */
export const inject = ['connection', 'profileContext', 'webServer']

/**
 * Prepare and launch one switch operation.
 * @param {'link' | 'unlink' | 'install' | 'relocate' | 'uninstall'} mode - operation to perform.
 * @param {ReturnType<typeof launcherPaths>} paths - resolved plugin paths.
 * @param {unknown} payload - browser request payload.
 * @returns {object} JSON-safe receipt for the UI.
 */
async function runSwitch(mode, paths, payload, updateInstallation) {
  const request = typeof payload === 'object' && payload !== null ? payload : {}
  const next = paths.host === 'next'
  if (next && ['link', 'unlink', 'relocate'].includes(mode)) fail('unsupported', 'NEXT 使用原生 Profile 切换，酒馆 Profile 必须保留为独立目录。')
  if (mode === 'install' && (request.confirmed !== true || (!updateInstallation && !canInstallTavern(paths)))) {
    fail('install-unavailable', '请在桌面的原版配置中确认首次安装。')
  }
  if (mode === 'link' && basename(paths.activeDir) !== 'desktop') {
    fail(
      'not-desktop',
      `This Harness is running profile "${paths.activeName}" (${paths.activeDir}), which you already chose by hand. `
      + 'The profile link exists only for the Desktop app, which hardcodes profiles/desktop; start the app, or run `dsh --profile <name>` instead.',
    )
  }
  const management = ['relocate', 'uninstall'].includes(mode)
    ? validateInstallationRequest(paths, mode, request) : undefined
  const relaunch = next || mode === 'install' ? process.execPath : detectAppExe()
  const target = mode === 'link' ? validateTarget(paths, request.target, relaunch) : undefined
  let backupDir
  if (mode === 'unlink') {
    if (!readLinkTarget(paths.activeDir)) fail('no-backup', '当前 desktop 不是链接，未安排重启。')
    backupDir = validateSwitchBackup(paths)
  }
  if (target?.name === 'tavern') assertStandaloneIdle(paths.home)
  if (!relaunch) fail('no-app', '找不到 DeepSeek Harness，未安排重启。')
  if (!process.versions.electron || !process.send || process.ppid <= 1) {
    fail('not-desktop', '请在 DSH 桌面中执行此操作。')
  }
  if (mode === 'unlink') validateLauncherStorage(paths, 'desktop', relaunch)
  if (mode === 'uninstall' && readLinkTarget(management.liveDir)) validateOriginalRestore(paths, relaunch)
  if (next && mode === 'install') {
    validateLauncherStorage(paths, 'tavern', relaunch)
    validateDesktopLaunch(paths, relaunch)
  }
  const pids = [process.pid, process.ppid]
  const prepared = process.platform === 'win32' && ['link', 'unlink'].includes(mode) ? prepareWindowsQuit(relaunch) : undefined
  let result, ownership
  try {
    // Snapshot before quitting: detached children lose a trustworthy parent once it exits.
    ownership = await captureOwnedProcesses(pids)
    result = await scheduleSwitch({ ...management, mode, host: paths.host, appDir: updateInstallation?.logicalAppDir,
      ...(typeof request.updateSource === 'string' && request.updateSource ? { updateSource: request.updateSource } : {}),
      ...(typeof request.offlineArchive === 'string' && request.offlineArchive ? { offlineArchive: request.offlineArchive } : {}),
      home: paths.home, profilesRoot: management?.profilesRoot ?? paths.profilesDir, liveDir: management?.liveDir ?? paths.activeDir,
      activeName: paths.activeName, targetDir: target?.dir, backupDir, stateDir: paths.stateDir,
      stamp: new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid,
      pids, ownership, relaunch })
  } catch (error) {
    prepared?.cancel()
    throw error
  }
  if (mode === 'install' && !next) return { ...result, mode, warnings: [], reopensApp: true }
  const onError = error => {
    try { appendFileSync(result.logPath, new Date().toISOString() + ' 自动退出失败，可从托盘退出：' + error.message + '\n') } catch {}
  }
  const closesApp = !next && (prepared
    ? await prepared.request(ownership.roots[1], onError)
    : await requestDesktopQuit({ pid: pids[1], executable: relaunch }, { onError }))
  if (!next) recordPendingQuitStatus(paths.stateDir, result.stamp, closesApp)
  return { ...result, mode, target: target?.name, warnings: target?.warnings ?? [], closesApp, reopensApp: true }
}

/** From the standalone DSH 酒馆 window: bring up (or start) the Desktop app, which runs the original DSH. */
async function openOriginal(paths) {
  const exe = paths.host === 'next' ? process.execPath : detectAppExe()
  if (!exe) fail('no-app', '找不到 DeepSeek Harness，请手动打开它。')
  validateDesktopLaunch(paths, exe)
  await once(relaunchApp(exe), 'spawn')
  return { opened: true }
}

/**
 * Route one decoded endpoint call.
 * @param {string} endpoint - endpoint name on this channel.
 * @param {unknown} payload - decoded request payload.
 * @returns {Promise<{ ok: true, value: unknown } | { ok: false, error: object }>} RPC result.
 */
async function handleCall(ctx, endpoint, payload) {
  try {
    const paths = launcherPaths(ctx)
    if (endpoint === 'status') {
      const value = paths.host === 'cli'
        ? { host: 'cli', updateSupported: Boolean(ctx.get?.('tavernApplicationUpdater')) }
        : statusPayload(paths, payload?.pendingSwitch)
      return { ok: true, value: { ...value, launcherVersion, nodeVersion: process.versions.node } }
    }
    if (endpoint === 'achievements') {
      const sourceRoot = paths.host === 'cli' ? undefined : inspectInstallation(paths).appDir
      return { ok: true, value: await readAchievementLibrary(paths.home, { sourceRoot }) }
    }
    if (paths.host === 'cli') {
      const updater = ctx.get?.('tavernApplicationUpdater')
      const method = updateActions.get(endpoint)
      if (!method || method === 'restart') fail('unsupported', '此操作仅适用于桌面宿主。')
      if (!updater) fail('update-unavailable', '酒馆更新服务尚未加载。')
      return { ok: true, value: await dispatchUpdaterAction({ updater, method, paths, payload, canUpdate: true }) }
    }
    if (endpoint === 'check-next-switch') {
      if (paths.host !== 'next' || !['desktop', 'tavern'].includes(payload?.target)) fail('bad-target', '请选择有效的 NEXT 配置。')
      return {
        ok: true,
        value: beginNextSwitch(paths, {
          validate: () => {
            const target = validateTarget(paths, payload.target, process.execPath)
            if (target.name === 'tavern') assertStandaloneIdle(paths.home)
            return target
          },
        }),
      }
    }
    if (endpoint === 'start-next-switch' || endpoint === 'release-next-switch') {
      if (paths.host !== 'next') fail('bad-target', '仅 NEXT 宿主支持原生配置切换。')
      const action = endpoint === 'start-next-switch' ? startNextSwitch : releaseNextSwitch
      return { ok: true, value: action(paths, payload?.token) }
    }
    if (endpoint === 'cancel-switch') return { ok: true, value: cancelSwitch(paths, payload?.stamp) }
    if (endpoint === 'set-default') {
      if (paths.host === 'next' || !isOfficialDesktopApp() || basename(paths.activeDir) !== 'desktop') fail('not-desktop', '请在官方桌面中设置默认配置。')
      if (payload?.profile === 'tavern') validateTarget(paths, 'tavern')
      else if (payload?.profile === 'desktop') validateLauncherStorage(paths, 'desktop')
      return { ok: true, value: setDefaultProfile(paths.home, payload?.profile) }
    }
    if (endpoint === 'restart-update') {
      if (paths.host === 'next') {
        validateLauncherStorage(paths, 'tavern', process.execPath)
        validateDesktopLaunch(paths, process.execPath)
      }
      return { ok: true, value: confirmNextUpdate(paths, payload?.stamp) }
    }
    if (updateActions.has(endpoint)) return { ok: true, value: await runUpdate(updateActions.get(endpoint), paths, payload) }
    if (['link', 'unlink', 'install', 'relocate', 'uninstall'].includes(endpoint)) return { ok: true, value: await runSwitch(endpoint, paths, payload) }
    if (endpoint === 'shortcut' && paths.host !== 'next') return { ok: true, value: createTavernShortcut({ paths }) }
    if (endpoint === 'openOriginal') return { ok: true, value: await openOriginal(paths) }
    fail('not-found', `Unknown endpoint ${JSON.stringify(endpoint)}.`)
  } catch (error) {
    return {
      ok: false,
      error: {
        code: typeof error?.code === 'string' ? error.code : 'bridge-error',
        message: error instanceof Error ? error.message : String(error),
        // The Connection client rejects a failure without a details record.
        details: {},
      },
    }
  }
}

/**
 * Decide whether one request may reach this channel.
 *
 * The Harness Connection service owns the browser-trust fence (loopback or a
 * configured trusted host, plus the signed session cookie). Where that service is
 * not reachable from this plugin's context, an equivalent loopback-only rule keeps
 * profile surgery a local operation.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {import('node:http').IncomingMessage} req - incoming request.
 * @returns {401 | 403 | 503 | undefined} rejection status, or undefined to proceed.
 */
function rejectRequest(ctx, req, peer) {
  if (peer !== undefined) {
    if (peer.signal?.aborted) return 401
    if (peer.principal && peer.principal.kind !== 'owner') return 403
    return undefined
  }
  let connection
  try {
    connection = typeof ctx?.get === 'function' ? ctx.get('connection') : ctx?.connection
    if (typeof connection?.requestRejection === 'function') {
      return connection.requestRejection({ headers: req.headers })
    }
    const auth = ctx?.get?.('connection:authentication') ?? ctx?.get?.('connection.authentication')
    if (auth && typeof auth.authenticate === 'function') {
      if (typeof connection?.isTrustedRequest === 'function' && !connection.isTrustedRequest({ headers: req.headers })) return 403
      const admission = auth.authenticate({ headers: req.headers })
      return admission && 'rejection' in admission ? admission.rejection : undefined
    }
    if (typeof connection?.admit === 'function') {
      const admission = connection.admit({ headers: req.headers })
      return admission && 'rejection' in admission ? admission.rejection : undefined
    }
  } catch {
    /* fall through to the local rule */
  }
  if (connection !== undefined) return 503
  const host = String(req.headers.host ?? '').replace(/:\d+$/u, '').replace(/^\[|\]$/gu, '')
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' ? undefined : 403
}

/**
 * Read a bounded JSON body.
 * @param {import('node:http').IncomingMessage} req - incoming request.
 * @returns {Promise<unknown>} parsed body.
 */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > BODY_LIMIT_BYTES) fail('payload-too-large', 'Request body is too large for this channel.')
    chunks.push(chunk)
  }
  if (size === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    fail('bad-request', 'Request body must be JSON.')
  }
}

/**
 * Answer one request with a `server-response` envelope.
 * @param {import('node:http').ServerResponse} res - response owner.
 * @param {number} status - HTTP status.
 * @param {object} body - envelope to send.
 */
function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/**
 * Install the `/profile-bridge` channel for as long as this plugin is loaded.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context carrying `connection` and `webServer`.
 */
export function apply(ctx) {
  // The official GUI hardcodes profiles/desktop. On a fresh process launch the
  // Host applies the saved preference using the existing guarded transaction.
  // Explicit switches carry a process-only continuation marker, so they do not
  // immediately bounce back to the default. Never repeat this on plugin reload.
  const startupKey = Symbol.for('dsh-tavern.startup-profile')
  const paths = launcherPaths(ctx)
  const official = paths.host !== 'next' && isOfficialDesktopApp() && basename(paths.activeDir) === 'desktop'
  if (official) {
    ctx.effect(() => observeQuitAttempts(paths), 'profile-bridge: quit attempts')
  }
  if (official && !globalThis[startupKey]) {
    globalThis[startupKey] = true
    Promise.resolve().then(async () => {
      const link = readLinkTarget(paths.activeDir)
      const current = link ? basename(link) : 'desktop'
      const continued = consumeProfileContinuation(paths.home, current)
      const preferred = initializeDefaultProfile(paths.home, current)
      const mode = continued ? undefined : startupSwitchMode(current, preferred)
      if (mode) await runSwitch(mode, paths, { target: 'tavern' })
    }).catch(error => ctx.logger?.warn?.(`默认配置未能应用：${error.message}`))
  }
  for (const [route, filename, type] of [
    [LOGO_PATH, 'dsh-tavern-app-icon-192.png', 'image/png'],
    ...['medal', 'badges', 'paper', 'icons'].map(asset => [
      `${CHANNEL}/achievement-${asset}.webp`, `achievement-${asset}.webp`, 'image/webp',
    ]),
    [`${CHANNEL}/achievement-art.css`, 'achievement-art.css', 'text/css; charset=utf-8'],
  ]) {
    const image = readFileSync(new URL('./assets/' + filename, import.meta.url))
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path: route,
      auth: 'anonymous',
      handler(req, res) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { allow: 'GET, HEAD' }).end()
          return
        }
        res.writeHead(200, { 'content-type': type, 'content-length': image.length })
        res.end(req.method === 'HEAD' ? undefined : image)
      },
    }), 'profile-bridge: ' + filename)
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: OFFLINE_UPLOAD_PATH,
    auth: 'required',
    handler: async (req, res, peer) => {
      try {
        const rejection = rejectRequest(ctx, req, peer)
        if (rejection !== undefined) {
          res.writeHead(rejection, { 'content-type': 'text/plain; charset=utf-8' })
          res.end(rejection === 401 ? 'unauthorized' : rejection === 503 ? 'service unavailable' : 'forbidden')
          return
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' })
          res.end('method not allowed')
          return
        }
        const upload = await receiveOfflineUpload(req, offlineUploadDir(launcherPaths(ctx)))
        sendJson(res, 200, { ok: true, uploadId: upload.id, size: upload.size })
      } catch (error) {
        const status = error?.code === 'payload-too-large' ? 413 : 400
        if (!res.headersSent) sendJson(res, status, { ok: false, error: error instanceof Error ? error.message : String(error) })
        else res.destroy()
      }
    },
  }), 'profile-bridge: offline update upload')

  // Preferred: the Connection service's own channel registry (it also applies the
  // browser-trust fence and session authentication).
  try {
    const disposer = ctx.connection.rpc.handle(CHANNEL, async (endpoint, payload) => handleCall(ctx, endpoint, payload))
    ctx.effect(() => disposer, 'profile-bridge: shared rpc channel')
    return
  } catch (error) {
    ctx.logger?.debug?.(`profile-bridge: connection.rpc.handle unavailable (${String(error?.message ?? error)}); serving the channel directly`)
  }

  // Fallback: the same envelope on our own Web route, guarded by the same fence.
  const route = {
    kind: 'prefix',
    path: CHANNEL,
    auth: 'required',
    handler: async (req, res, peer) => {
      try {
        const rejection = rejectRequest(ctx, req, peer)
        if (rejection !== undefined) {
          res.writeHead(rejection, { 'content-type': 'text/plain; charset=utf-8' })
          res.end(rejection === 401 ? 'unauthorized' : rejection === 503 ? 'service unavailable' : 'forbidden')
          return
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' })
          res.end('method not allowed')
          return
        }
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
        const endpoint = decodeURIComponent(pathname.slice(CHANNEL.length).replace(/^\/+/u, ''))
        const message = await readJsonBody(req)
        const rpcId = typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request'
        if (message?.type !== 'client-request' || typeof message.method !== 'string' || message.method !== endpoint) {
          sendJson(res, 400, {
            type: 'server-response',
            rpcId,
            result: { ok: false, error: { code: 'bad-request', message: 'the client-request envelope must name this endpoint' } },
          })
          return
        }
        sendJson(res, 200, { type: 'server-response', rpcId, result: await handleCall(ctx, endpoint, message.payload) })
      } catch (error) {
        ctx.logger?.warn?.(`profile-bridge: ${String(error?.message ?? error)}`)
        if (!res.headersSent) {
          sendJson(res, 500, {
            type: 'server-response',
            rpcId: 'invalid-request',
            result: { ok: false, error: { code: 'internal', message: String(error?.message ?? error) } },
          })
        } else {
          res.destroy()
        }
      }
    },
  }
  ctx.effect(() => ctx.webServer.register(route), 'profile-bridge: rpc route')
}
