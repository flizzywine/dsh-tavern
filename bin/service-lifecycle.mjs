import { DEFAULT_BIND_HOST, resolveBindHost, serviceOrigin, isLoopbackHost } from './service-address.mjs'
import { inspectRecordedProcess as inspectProcess, serviceProcessStartToken } from './service-process-identity.mjs'
import { isPortOpen, isProcessAlive, readPidRecord, removePidRecord, stopOwnedService, stopRecordedService, unverifiedService } from './service-stop.mjs'
import { startupTimeoutMs, waitForServiceStartup, stopStartupChild } from './service-startup.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAsarPath } from './desktop-host-paths.mjs'
import { discoverVertexProject, patchPiAiVertexStream, repairVertexRouteBaseUrl, resolveVertexProject, vertexApiKeyFrom } from './pi-ai-vertex-stream-patch.mjs'
import { patchPiAiGoogleStopReason, patchPiAiGoogleToolMode, patchPiAiNonStream, patchPiAiOpenAIStore, patchPiAiRequestPayload } from './pi-ai-nonstream-patch.mjs'
import { patchChatAnswerStep } from './chat-answer-step-patch.mjs'
import { patchChatReasoningFold } from './chat-reasoning-fold-patch.mjs'
import { patchSettingsModelsEndpoints, SETTINGS_MODELS_PATCHED_VERSION } from './settings-models-endpoints-patch.mjs'
import { patchChatToolReplyStream } from './chat-tool-reply-stream-patch.mjs'
import { patchChatTurnUsageTiming } from './chat-turn-usage-timing-patch.mjs'
import { patchHideContinue } from './hide-continue-patch.mjs'
import { resolveDesktopAsarCommand, resolveDshCliEntry, resolveHostDependencies } from './plugin-dependencies.mjs'
import { extractDshVersion } from './dsh-compatibility.mjs'
import { defaultStoragePaths, guardStorageActivation } from './storage-compatibility.mjs'
import { proxyEnvironment } from './system-proxy.mjs'
import { buildTavernServerBundle, compileCacheEnv, deduplicateRuntimePackages, lowMemoryNodeArgs, lowMemoryProcessEnv, minifyRuntimePackages, patchAppBootResolutionCache, patchClientModulesOnDemand, patchSessionProjectionCacheLazy, patchToolCordisLazyCatalog, patchToolWebLazyTurndown, patchZodLazyLocales } from './runtime-startup-optimization.mjs'
import path from 'node:path'
import { BUNDLED_SCENE_IMAGE_DIR, SCENE_IMAGE_PACKAGE_NAME, installBundledSceneImagePlugin } from './bundled-scene-image-plugin.mjs'
import { installBundledTavernPlugins } from './bundled-tavern-plugins.mjs'
import { resolveTavernDataRoot } from '../tavern-plugin/lib/domain/tavern-data.js'
import { migrateSessionPrefixEvents } from './session-prefix-migration.mjs'
import { ensureSidebarDefaults } from './launcher-settings.mjs'
import { PROFILE_DIR, PID_FILE, PROFILE, SOURCE_ROOT, CLI_PORT, CLI_HOST, LOG_DIR, LOG_FILE, DSH_ROOT, BACKUP_ROOT, FRONTEND_BOOTSTRAP_FILE, FRONTEND_BOOTSTRAP_VERSION, commandExists, runtimeEnvironment, RUNTIME_HOST, findDshCommand, resolveDshInvocation } from './launcher-environment.mjs'

// Own process identity, readiness, shutdown, and validated browser access.
export { isPortOpen }

export function webUrlFromLogChunk(source) {
  const matches = [...String(source || '').matchAll(/^dsh web: (https?:\/\/\S+)$/gm)]
  return matches.length > 0 ? matches[matches.length - 1][1] : ''
}

function serviceLogOffset(record) {
  // New PID records delimit this process's output; old installations use the latest URL.
  const offset = record?.logOffset
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : 0
}

export async function resolveServiceWebUrl({ port, bindHost = DEFAULT_BIND_HOST, record = {}, log = Buffer.alloc(0), request = fetch }) {
  const origin = serviceOrigin(record.bindHost ?? bindHost, port)
  const bytes = Buffer.isBuffer(log) ? log : Buffer.from(log)
  const candidate = webUrlFromLogChunk(bytes.subarray(serviceLogOffset(record)).toString('utf8'))
  const candidates = []
  try {
    const url = new URL(candidate)
    if (url.origin === origin && !url.username && !url.password) candidates.push(url.href)
  } catch {}
  candidates.push(`${origin}/`)
  for (const url of new Set(candidates)) {
    try {
      const response = await request(url, { redirect: 'manual', signal: AbortSignal.timeout(1000) })
      await response.body?.cancel()
      if (response.status >= 200 && response.status < 400) return url
    } catch {}
  }
  return ''
}

export function restartBrowserTarget(port, runtimeGeneration, webUrl, bindHost = DEFAULT_BIND_HOST) {
  const target = new URL(webUrl || `${serviceOrigin(bindHost, port)}/`)
  target.searchParams.set('tavern-boot', String(runtimeGeneration))
  return target.toString()
}

export function browserOpenCommand(url, platform = process.platform) {
  if (platform === 'darwin') return { command: 'open', args: [url] }
  if (platform === 'win32') {
    if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new TypeError('仅支持打开 HTTP(S) 链接。')
    // Pass the original URL as data to ShellExecute via Start-Process.
    const data = Buffer.from(url, 'utf8').toString('base64')
    const script = `$ErrorActionPreference = 'Stop'; $urlBytes = [Convert]::FromBase64String('${data}'); ` +
      '$url = [Text.Encoding]::UTF8.GetString($urlBytes); Start-Process -FilePath $url'
    return { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')] }
  }
  return { command: 'xdg-open', args: [url] }
}

async function openBrowserTarget(url) {
  const target = browserOpenCommand(url)
  await new Promise((resolve, reject) => {
    const child = spawn(target.command, target.args, { detached: true, stdio: 'ignore', windowsHide: true })
    const timer = setTimeout(() => {
      child.unref()
      fail('等待系统响应超时，未能确认打开结果')
    }, 5000)
    const fail = detail => {
      clearTimeout(timer)
      reject(new Error(`无法自动打开浏览器（${detail}）。请复制上方完整地址，在浏览器中手动打开。`))
    }
    child.once('error', error => fail(error.code || '启动失败'))
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else fail(signal || `退出码 ${code}`)
    })
  })
}

export function needsFrontendBootstrap(record, requiredVersion = FRONTEND_BOOTSTRAP_VERSION) {
  return !record || Number(record.version) < requiredVersion
}

export async function bootstrapFrontendOnce(state) {
  if (!state?.webUrl) return false
  if (process.env.DSH_TAVERN_NO_OPEN === '1') return false
  let record = null
  try { record = JSON.parse(readFileSync(FRONTEND_BOOTSTRAP_FILE, 'utf8')) } catch {}
  if (!needsFrontendBootstrap(record)) return false
  const target = restartBrowserTarget(state.port, state.runtimeGeneration, state.webUrl)
  try {
    await openBrowserTarget(target)
  } catch (error) {
    console.warn(error.message)
    return false
  }
  mkdirSync(LOG_DIR, { recursive: true })
  writeFileSync(FRONTEND_BOOTSTRAP_FILE, `${JSON.stringify({ version: FRONTEND_BOOTSTRAP_VERSION, completedAt: new Date().toISOString() }, null, 2)}\n`)
  console.log(`已一次性打开新版前端：${target}`)
  return true
}

function verifyProfile() {
  if (!existsSync(path.join(PROFILE_DIR, 'package.json')) || !existsSync(path.join(PROFILE_DIR, 'cordis.patch.yml'))) {
    throw new Error(`DSH Tavern 尚未安装，请先在仓库目录运行：pnpm run install:tavern`)
  }
}

function writePidRecord(pid, port, logOffset, bindHost) {
  const startedAt = new Date().toISOString()
  const captureToken = ['win32', 'darwin'].includes(process.platform) || RUNTIME_HOST === 'android' && process.platform === 'linux'
  const startToken = captureToken ? serviceProcessStartToken(pid) : null
  writeFileSync(PID_FILE, `${JSON.stringify({ pid, port, bindHost, logOffset, profile: PROFILE, source: SOURCE_ROOT,
    ...(startToken ? { startToken } : {}), startedAt }, null, 2)}\n`)
}

export async function isServiceReady(port, request = fetch, host = process.env.DSH_TAVERN_RUNTIME_HOST || 'cli', bindHost = DEFAULT_BIND_HOST) {
  try {
    const response = await request(`${serviceOrigin(bindHost, port)}/`, { redirect: 'manual', signal: AbortSignal.timeout(1000) })
    await response.body?.cancel()
    return response.ok || (response.status >= 300 && response.status < 400) || response.status === 401 || (host === 'android' && response.status === 403)
  } catch {
    return false
  }
}

function inspectRecordedProcess(record) {
  return inspectProcess(record, { host: RUNTIME_HOST, home: DSH_ROOT })
}

async function serviceState() {
  const record = readPidRecord(PID_FILE)
  const identity = record ? inspectRecordedProcess(record) : 'gone'
  if (identity === 'unknown') return { unknownPid: record.pid }
  const pidAlive = identity === 'owned'
  // A running service keeps the port it started on, which may be a fallback (see startService).
  const port = pidAlive && Number.isSafeInteger(record.port) ? record.port : CLI_PORT
  const bindHost = pidAlive ? resolveBindHost(record.bindHost ?? DEFAULT_BIND_HOST) : CLI_HOST
  const portOpen = await isPortOpen(port, bindHost)
  const ready = portOpen && await isServiceReady(port, fetch, RUNTIME_HOST, bindHost)
  if (record && !pidAlive) {
    removePidRecord(PID_FILE, record)
    console.log(`已清理不可用的服务记录：PID ${record.pid}（该 PID 不再指向本酒馆服务）。`)
  }
  // Without a timestamped record, macOS cannot confirm that the listener is ours.
  const legacyRecord = !pidAlive && portOpen && process.platform !== 'darwin' && RUNTIME_HOST !== 'android' ? findLegacyService(port, bindHost) : null
  return { port, bindHost, record: pidAlive ? record : legacyRecord, portOpen, ready }
}

export function legacyServiceOwnedHere(command, host = RUNTIME_HOST, root = DSH_ROOT) {
  if (host === 'desktop') return command.includes('dsh-desktop-host')
  return command.includes(path.join(root, 'runtime') + path.sep) && command.includes('dsh --profile')
}

export function legacyBindHostMatches(command, bindHost) {
  const match = command.match(/(?:^|\s)--host(?:=|\s+)([^\s]+)/)
  try { return resolveBindHost(match?.[1] ?? DEFAULT_BIND_HOST) === bindHost } catch { return false }
}

function findLegacyService(port, bindHost) {
  if (process.platform === 'win32' || !commandExists('lsof')) return null
  const listeners = spawnSync('lsof', ['-tiTCP:' + port, '-sTCP:LISTEN'], { windowsHide: true, encoding: 'utf8' })
  if (listeners.status !== 0) return null
  const pids = listeners.stdout.split(/\s+/).map(Number).filter(Number.isInteger)
  for (const pid of pids) {
    const processInfo = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { windowsHide: true, encoding: 'utf8' })
    // Same profile name is not enough: the CLI install (~/.dsh-tavern) and the desktop install (~/.dsh)
    // both serve `tavern`, from different data. Adopt only this install's own runtime.
    if (processInfo.status === 0 && processInfo.stdout.includes(`--profile ${PROFILE}`) && legacyServiceOwnedHere(processInfo.stdout) && legacyBindHostMatches(processInfo.stdout, bindHost)) {
      return { pid, port, bindHost, profile: PROFILE, source: SOURCE_ROOT, legacy: true }
    }
  }
  return null
}

export async function statusService() {
  verifyProfile()
  const state = await serviceState()
  if (state.unknownPid) throw unverifiedService(state.unknownPid, PID_FILE)
  if (state.record && state.ready) {
    console.log(`DSH Tavern 正在运行：PID ${state.record.pid}`)
    printServiceWebUrl(await currentServiceWebUrl(state))
    return
  }
  if (state.portOpen) {
    if (state.record) throw new Error(`DSH Tavern 进程存在，但 Web 页面尚未就绪：PID ${state.record.pid}。请稍后重试。`)
    throw new Error(`端口 ${state.port} 已被未识别的进程占用，DSH Tavern 不会操作该进程。`)
  }
  if (state.record) {
    console.log(`DSH Tavern 正在启动：PID ${state.record.pid}（端口 ${state.port} 尚未监听）。`)
    return
  }
  throw new Error(`DSH Tavern 未运行（端口 ${state.port}）。`)
}

async function currentServiceWebUrl({ port, bindHost, record }) {
  const chunks = []
  try {
    for await (const chunk of createReadStream(LOG_FILE, { start: serviceLogOffset(record) })) chunks.push(chunk)
  } catch {
    chunks.length = 0
  }
  return resolveServiceWebUrl({ port, bindHost: record?.bindHost ?? bindHost, log: Buffer.concat(chunks) })
}

function printServiceWebUrl(url) {
  if (!url) {
    console.log('尚未取得有效的 Web 访问链接。请稍后运行 dsh-tavern status；仍无法获取时，请运行 dsh-tavern restart。')
    return
  }
  console.log(`打开网页（请复制完整地址）：${url}`)
  console.log('带 token 的地址包含访问凭证，请勿分享。关掉页面后可运行 dsh-tavern open 重新打开。')
}

export async function openService() {
  verifyProfile()
  const state = await serviceState()
  if (state.unknownPid) throw unverifiedService(state.unknownPid, PID_FILE)
  if (!state.record || !state.ready) throw new Error('DSH Tavern 尚未就绪，请先运行 dsh-tavern start。')
  const url = await currentServiceWebUrl(state)
  printServiceWebUrl(url)
  if (!url) { process.exitCode = 1; return }
  await openBrowserTarget(url)
}

export async function stopService({ onlyRecorded = false } = {}) {
  const options = { home: DSH_ROOT, host: RUNTIME_HOST, pidFile: PID_FILE, fallbackPort: CLI_PORT }
  if (onlyRecorded) return stopRecordedService(options)
  verifyProfile()
  const state = await serviceState()
  if (state.unknownPid) throw unverifiedService(state.unknownPid, PID_FILE)
  if (!state.record) {
    if (state.portOpen) throw new Error(`端口 ${state.port} 已被未识别的进程占用，拒绝停止。`)
    console.log('DSH Tavern 已停止。')
    return false
  }
  return stopOwnedService(state, options)
}

/**
 * The active profile's patch list, which is where a configured Vertex route spells out
 * `.../projects/<project>/locations/<location>`. Kept as text: only the project is read
 * from it, and a profile that cannot be read simply leaves the catalog on its template.
 * @returns the profile text, or an empty string when it is unreadable.
 */
function readProfileText() {
  try {
    return readFileSync(path.join(PROFILE_DIR, 'cordis.patch.yml'), 'utf8')
  } catch {
    return ''
  }
}

/** The stored Vertex key, when the credentials service has one. */
function readCredentialsText() {
  try {
    return readFileSync(path.join(DSH_ROOT, '.credentials.yaml'), 'utf8')
  } catch {
    return ''
  }
}

/**
 * Keep the profile's own Vertex route on the global endpoint. A route-level baseURL wins
 * over the catalog, so a regional one keeps answering 404 even after the catalog is fixed.
 * @param profileText - the profile patch list as currently written.
 * @param project - the project that endpoint belongs to.
 */
function ensureVertexRoute(profileText, project) {
  const repaired = repairVertexRouteBaseUrl({ profileText, project })
  if (repaired.status === 'unsafe') {
    console.log('profile 里 google-vertex 的 baseURL 是多行标量，未自动改写；请确认它是 https://aiplatform.googleapis.com/v1/projects/<project>/locations/global。')
    return
  }
  if (repaired.status !== 'repaired') return
  const file = path.join(PROFILE_DIR, 'cordis.patch.yml')
  try {
    writeFileSync(`${file}.bak-vertex-global-${Date.now()}`, profileText)
    writeFileSync(file, repaired.text)
    console.log('已把 profile 里 google-vertex 的 baseURL 指向 locations/global。')
  } catch (error) {
    console.log(`改写 profile 的 google-vertex baseURL 失败：${error?.message ?? error}`)
  }
}

/**
 * Re-apply the runtime patches this install expects but cannot prove are current.
 * A runtime tree installed before a patch existed keeps its old bytes: the install path
 * only writes them on the install that introduced them. Re-applying on every start makes
 * a running service converge on the same code the repository ships, without touching a
 * read-only asar host (its page-side equivalents own that case).
 * @param dsh - the resolved DSH command for this host.
 * @param host - the runtime host kind.
 */
const RUNTIME_PATCH_INPUTS = [
  'service-lifecycle.mjs', 'runtime-startup-optimization.mjs', 'pi-ai-vertex-stream-patch.mjs',
  'pi-ai-nonstream-patch.mjs', 'chat-answer-step-patch.mjs', 'chat-reasoning-fold-patch.mjs',
  'settings-models-endpoints-patch.mjs', 'chat-tool-reply-stream-patch.mjs', 'chat-turn-usage-timing-patch.mjs', 'hide-continue-patch.mjs',
]

export function runtimePatchesStampKey(cliEntry, { sourceRoot = SOURCE_ROOT, profileDir = PROFILE_DIR, home = DSH_ROOT } = {}) {
  const mtimeOf = file => { try { return statSync(file).mtimeMs } catch { return 0 } }
  const resolvedEntry = (() => { try { return realpathSync(cliEntry) } catch { return cliEntry } })()
  const patchHash = createHash('sha256')
  for (const file of ['package.json', ...RUNTIME_PATCH_INPUTS.map(name => 'bin/' + name)]) {
    patchHash.update(file + '\0').update(readFileSync(path.join(sourceRoot, file))).update('\0')
  }
  return JSON.stringify({
    patches: patchHash.digest('hex'),
    entry: resolvedEntry,
    entryMtime: mtimeOf(resolvedEntry),
    profileMtime: mtimeOf(path.join(profileDir, 'cordis.patch.yml')),
    credMtime: mtimeOf(path.join(home, '.credentials.yaml')),
  })
}

async function ensureRuntimePatches(dsh, host) {
  let stampFile = ''
  let stampKey = ''
  try {
    const cliEntry = resolveDshCliEntry({ dsh })
    if (cliEntry && !isAsarPath(cliEntry)) {
      stampFile = path.join(DSH_ROOT, '.cache', 'runtime-patches-stamp-v1.json')
      stampKey = runtimePatchesStampKey(cliEntry)
      if (existsSync(stampFile)) {
        try {
          if (readFileSync(stampFile, 'utf8') === stampKey) return
        } catch {}
      }
      const runtimeNodeModules = path.resolve(path.dirname(realpathSync(cliEntry)), '..', '..', '..')
      const extraNodeModules = [
        path.join(PROFILE_DIR, 'node_modules'),
        path.join(SOURCE_ROOT, 'tavern-plugin', 'node_modules'),
      ]
      deduplicateRuntimePackages({ runtimeNodeModules, extraNodeModules })
      patchAppBootResolutionCache({ runtimeNodeModules })
      patchClientModulesOnDemand({ runtimeNodeModules })
      patchZodLazyLocales({ runtimeNodeModules, extraNodeModules })
      patchToolWebLazyTurndown({ runtimeNodeModules })
      patchSessionProjectionCacheLazy({ runtimeNodeModules })
      patchToolCordisLazyCatalog({ runtimeNodeModules })
      const esbuildModulePath = path.join(SOURCE_ROOT, 'node_modules', 'esbuild', 'lib', 'main.js')
      await minifyRuntimePackages({
        runtimeNodeModules,
        extraDirs: [
          path.join(PROFILE_DIR, 'node_modules', 'dsh-better-sidebar', 'lib'),
          path.join(PROFILE_DIR, 'node_modules', 'dsh-pocket', 'lib'),
        ],
        esbuildModulePath,
      })
      const sdkDirectory = path.resolve(runtimeNodeModules, '@earendil-works', 'pi-ai')
      const adapterDirectory = path.resolve(runtimeNodeModules, '@deepseek-ai', 'dsh-llm-pi-ai')
      if (existsSync(path.join(sdkDirectory, 'package.json'))) {
        // Vertex's global endpoint is a resource path, so the model catalog can only name
        // `locations/global` once it knows the project. The profile's own Vertex route names
        // it; without one the catalog keeps pi-ai's `{location}` template and Express mode
        // resolves a region from the API key, which 404s every global-only Gemini.
        const profileText = readProfileText()
        let vertexProject = resolveVertexProject({ profileText })
        if (vertexProject === null) {
          // A key-only install names no project anywhere; Vertex's own 404 does, and the
          // catalog needs it to spell out the global endpoint Gemini 3/4 live at.
          const apiKey = vertexApiKeyFrom({ credentialsText: readCredentialsText() })
          vertexProject = await discoverVertexProject({ apiKey })
          if (vertexProject !== null) console.log(`已从 Vertex API key 解析出 project ${vertexProject}。`)
        }
        if (vertexProject !== null) ensureVertexRoute(profileText, vertexProject)
        const vertexPatched = patchPiAiVertexStream({ sdkDirectory, project: vertexProject })
        if (vertexPatched === null) {
          console.log('当前 DSH 的 pi-ai Vertex 适配器与流式工具调用补丁不符，已跳过。')
        } else if (vertexPatched) {
          console.log(vertexProject === null
            ? '已为 pi-ai Vertex 渠道启用工具调用流式参数与最新 Gemini 模型目录。'
            : `已为 pi-ai Vertex 渠道启用工具调用流式参数与最新 Gemini 模型目录（global 端点，project ${vertexProject}）。`)
        }
        if (vertexProject === null) {
          console.log('pi-ai Vertex 目录未写入 global 端点：配置里没有可读的 project。Gemini 3/4 只在 locations/global 上线，请把 google-vertex 的 baseURL 设为 https://aiplatform.googleapis.com/v1/projects/<project>/locations/global，或设置 GOOGLE_CLOUD_PROJECT。')
        }
        // The adapter must pass the caller's toolChoice through: without it a forge-style
        // request reaches Vertex as `auto`, and Vertex then returns one whole argument
        // object instead of a streamed argument list.
        if (existsSync(path.join(adapterDirectory, 'package.json')) && patchPiAiNonStream({ adapterDirectory, sdkDirectory })) {
          console.log('已为 pi-ai 适配器打开流式开关与 toolChoice 透传。')
        }
        if (existsSync(path.join(adapterDirectory, 'package.json'))) {
          const payloadPatched = patchPiAiRequestPayload({ adapterDirectory })
          if (payloadPatched === null) {
            console.log('当前 DSH 的 pi-ai 适配器与请求体路由补丁不符，已跳过（NanoGPT 单选上游将自动降级使用 X-Provider 请求头）。')
          } else if (payloadPatched) {
            console.log('已为 pi-ai 适配器启用模型级上游提供商路由透传（llm-pi-ai/request-payload）。')
          }
        }
        if (patchPiAiOpenAIStore({ sdkDirectory })) {
          console.log('已让 pi-ai 的 OpenAI 兼容渠道只在声明支持时发送 store 字段。')
        }
        if (patchPiAiGoogleStopReason({ sdkDirectory })) {
          console.log('已让 pi-ai 把 Gemini 新增的结束原因当作普通报错。')
        }
        if (patchPiAiGoogleToolMode({ sdkDirectory })) {
          console.log('已让 pi-ai 对 Gemini 3 以上的工具调用默认按定义约束生成。')
        }
      }
    }
  } catch {}
  // 「继续生成」补丁放在对话界面那段之前：上面那段的 return 会跳过它后面的补丁。
  try {
    const [conversation] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-client-ui-conversation': null } })
    if (conversation && !isAsarPath(conversation.directory)) {
      const hidden = patchHideContinue(conversation.directory)
      if (hidden === true) console.log('已隐藏 DSH 输入框报错后的「继续生成」按钮，发送键保持普通发送。')
    }
  } catch {}
  try {
    const [chat] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-client-ui-chat': null } })
    if (!chat || isAsarPath(chat.directory)) return
    const applied = [
      ['对话界面', patchChatAnswerStep(chat.directory)],
      ['思维链流式', patchChatReasoningFold(chat.directory)],
      ['工具调用流式预览', patchChatToolReplyStream(chat.directory)],
      ['本轮用量计时', patchChatTurnUsageTiming(chat.directory)],
    ].filter(([, changed]) => changed === true).map(([label]) => label)
    if (applied.length > 0) console.log(`已补齐 DSH 对话界面补丁：${applied.join('、')}。`)
  } catch {}
  try {
    const [models] = resolveHostDependencies({ dsh, host, requiredExports: { '@deepseek-ai/dsh-client-ui-settings-models': null } })
    if (!models || isAsarPath(models.directory)) return
    const patched = patchSettingsModelsEndpoints(models.directory)
    // A host whose 设置 › 模型 card changed shape is reported on every start, never dropped silently.
    if (patched === null) console.log(`当前 DSH 的「设置 › 模型」与最近网址补丁不符（补丁按 ${SETTINGS_MODELS_PATCHED_VERSION} 写），已跳过；模型提供商暂时没有「最近用过的网址」。`)
    else if (patched) console.log('已为 DSH「设置 › 模型」的 API 地址加上「最近用过的网址」。')
  } catch (error) { console.log(`「设置 › 模型」最近网址补丁没有打上：${error?.message ?? error}`) }
  if (stampFile && stampKey) {
    try {
      mkdirSync(path.dirname(stampFile), { recursive: true })
      writeFileSync(stampFile, stampKey, 'utf8')
    } catch {}
  }
}

export function syncBundledTavernPlugins({
  sourceRoot = SOURCE_ROOT,
  dshHome = DSH_ROOT,
  profileDir = PROFILE_DIR,
  dataRoot = resolveTavernDataRoot({ dshHome }),
  logger = console,
} = {}) {
  const results = installBundledTavernPlugins({ sourceRoot, dataRoot, profileDir, logger })
  if (existsSync(path.join(sourceRoot, ...BUNDLED_SCENE_IMAGE_DIR))) {
    try {
      const sceneImage = installBundledSceneImagePlugin({ sourceRoot, dataRoot, profileDir, logger })
      results.push({ ...sceneImage, packageName: SCENE_IMAGE_PACKAGE_NAME })
      if (sceneImage.hint) logger.warn?.('[Tavern 插件] ' + sceneImage.hint)
    } catch (error) {
      logger.warn?.('[Tavern 插件] 内置剧情生图插件同步失败（不影响 Tavern 使用）：' + (error?.message || error))
      results.push({
        action: 'failed',
        reason: String(error?.message || error),
        version: null,
        target: null,
        installedVersion: null,
        packageName: SCENE_IMAGE_PACKAGE_NAME,
      })
    }
  }
  for (const bundled of results) {
    if (bundled.action === 'installed') {
      logger.log?.(`已内置插件 ${bundled.packageName} ${bundled.version}：${bundled.target}`)
    } else if (bundled.action === 'upgraded') {
      const detail = bundled.installedVersion && bundled.installedVersion !== bundled.version
        ? `从 ${bundled.installedVersion} 更新到 ${bundled.version}`
        : `已同步最新副本（${bundled.version}）`
      logger.log?.(`已同步内置插件 ${bundled.packageName}：${detail}`)
    } else if (bundled.action === 'retired') {
      logger.log?.(`已清理废弃内置插件 ${bundled.packageName}：${bundled.reason}`)
    }
  }
  return results
}

export function serviceDshArgs(bindHost, port) {
  const args = ['--profile', PROFILE, '--host', bindHost, '--port', String(port), '--no-open']
  if (!isLoopbackHost(bindHost)) {
    const { hostname } = new URL(serviceOrigin(bindHost, port))
    args.push('--trusted-host', `${hostname}:${port}`)
  }
  return args
}

export function detectRuntimeDshVersion({
  dsh,
  host = RUNTIME_HOST,
  env = process.env,
  platform = process.platform,
  run = spawnSync,
} = {}) {
  try {
    const cliEntry = resolveDshCliEntry({ dsh, env, platform })
    if (cliEntry && !isAsarPath(cliEntry)) {
      let dir = path.dirname(cliEntry)
      for (let depth = 0; depth < 6; depth += 1) {
        const pkgFile = path.join(dir, 'package.json')
        if (existsSync(pkgFile)) {
          try {
            const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
            if ((pkg.name === '@deepseek-ai/dsh' || pkg.name === '@deepseek-ai/dsh-desktop-host') && typeof pkg.version === 'string' && pkg.version.trim()) {
              return pkg.version.trim()
            }
          } catch {}
        }
        const parent = path.dirname(dir)
        if (parent === dir) break
        dir = parent
      }
    }
  } catch {}

  try {
    const invocation = resolveDshInvocation(dsh, ['--version'], host, process.execPath, env, platform)
    const pinned = invocation.args[0] === '--expose-internals'
    if (platform === 'win32' && !pinned) {
      const desktop = host === 'desktop' ? resolveDesktopAsarCommand({ dsh, env, platform }) : null
      if (desktop) {
        invocation.command = desktop.command
        invocation.args = ['--expose-internals', desktop.entry, ...invocation.args]
        invocation.env = { ...(invocation.env ?? {}), ...desktop.env }
      } else {
        invocation.args = [resolveDshCliEntry({ dsh, env, platform }), ...invocation.args]
        invocation.command = process.execPath
      }
    }
    const probed = run(invocation.command, invocation.args, {
      env: { ...env, ...(invocation.env ?? {}) },
      encoding: 'utf8',
      timeout: 15_000,
      shell: false,
      windowsHide: true,
    })
    if (!probed.error && probed.status === 0) {
      return extractDshVersion(probed.stdout || probed.stderr || '')
    }
  } catch {}
  return ''
}

export function guardServiceStorageForDshVersion({ dshHome = DSH_ROOT, profile = PROFILE, dshVersion } = {}) {
  return guardStorageActivation({ ...defaultStoragePaths(dshHome, profile), targetVersion: dshVersion })
}

function assertManagementJournalComplete(stateDir, trustedHome, root = DSH_ROOT) {
  const file = path.join(stateDir, 'installation-operation.json')
  const trust = trustedHome(root)
  trust.ordinary(file)
  let exists = false
  try { lstatSync(file); exists = true } catch (error) { if (error?.code !== 'ENOENT') throw error }
  if (!exists) return
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'))
    if (record?.schemaVersion === 1 && ['completed', 'rolled-back'].includes(record.phase)) return
  } catch {}
  throw Object.assign(
    new Error(`安装管理记录尚未安全结束；请先检查备份与 ${file}，未启动独立酒馆。`),
    { code: 'recovery-required', recoveryRequired: true },
  )
}

function isStandaloneStartLock(stateDir, alive = isProcessAlive) {
  const pending = path.join(stateDir, 'pending')
  if (existsSync(path.join(stateDir, 'install-pending'))) return false
  if (existsSync(path.join(pending, 'request.json'))) return false
  let worker
  try { worker = JSON.parse(readFileSync(path.join(pending, 'worker.json'), 'utf8')) } catch { return false }
  return worker?.mode === 'standalone-start' && Number.isInteger(worker.pid) && worker.pid > 1 && alive(worker.pid)
}

function isEmptyPendingLock(stateDir) {
  const pending = path.join(stateDir, 'pending')
  if (existsSync(path.join(stateDir, 'install-pending'))) return false
  if (existsSync(path.join(pending, 'request.json'))) return false
  if (existsSync(path.join(pending, 'worker.json'))) return false
  return existsSync(pending)
}

function sameDirectoryPath(left, right, platform = process.platform) {
  if (!existsSync(left) || !existsSync(right)) return false
  try {
    const a = realpathSync(left)
    const b = realpathSync(right)
    return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
  } catch {
    return false
  }
}

export async function startService({
  host = RUNTIME_HOST,
  root = DSH_ROOT,
  profileDir = PROFILE_DIR,
  startProfile = startProfileService,
  timeoutMs,
  pollMs = 150,
  retryDelayMs = 50,
  alive = isProcessAlive,
  renameDir = (from, to) => renameSync(from, to),
  removeOwner = file => rmSync(file, { force: true }),
  removeDir = dir => rmdirSync(dir),
  platform = process.platform,
} = {}) {
  if (host !== 'desktop') return startProfile()
  // Hold the same slot as the switch worker until the service has recorded
  // its PID. A shortcut opened during a switch cannot start a second writer.
  const [{ acquirePendingLock, readLastResult }, { trustedHome }] = await Promise.all([
    import('../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'),
    import('../tavern-plugin/packages/dsh-tavern/lib/trusted-home.mjs'),
  ])
  const stateDir = path.join(root, 'profile-bridge')
  assertManagementJournalComplete(stateDir, trustedHome, root)
  const lastResult = readLastResult(stateDir)
  if (lastResult?.recoveryRequired && lastResult.code !== 'install-interrupted') {
    throw Error('上次切换需要检查入口和备份，请先恢复后再启动独立酒馆。')
  }
  const deadline = Date.now() + (timeoutMs ?? startupTimeoutMs(host))
  let lock
  let releaseGraceUntil = 0
  for (;;) {
    try {
      ({ lock } = acquirePendingLock(stateDir, { alive }))
      break
    } catch (error) {
      if (error?.code !== 'busy' || Date.now() >= deadline) throw error
      if (isStandaloneStartLock(stateDir, alive)) {
        while (Date.now() < deadline && isStandaloneStartLock(stateDir, alive)) {
          await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(0, deadline - Date.now()))))
        }
        releaseGraceUntil = Math.min(deadline, Date.now() + Math.max(retryDelayMs * 8, 300))
        continue
      }
      if (releaseGraceUntil > Date.now() && isEmptyPendingLock(stateDir)) {
        await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, retryDelayMs, Math.max(1, releaseGraceUntil - Date.now()))))
        continue
      }
      throw error
    }
  }
  const owner = path.join(lock, 'worker.json')
  let releasePromise = null
  const releaseLock = () => {
    if (releasePromise) return releasePromise
    releasePromise = (async () => {
      const releasing = path.join(stateDir, `.pending-releasing-${process.pid}-${randomUUID()}`)
      let targetDir = lock
      let targetOwner = owner
      for (let attempt = 0; attempt <= 5; attempt += 1) {
        try {
          renameDir(lock, releasing)
          targetDir = releasing
          targetOwner = path.join(releasing, 'worker.json')
          break
        } catch (error) {
          if (error?.code === 'ENOENT') return
          if (platform === 'win32' && attempt < 5 && ['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
            await new Promise(resolve => setTimeout(resolve, retryDelayMs))
            continue
          }
          break
        }
      }
      try { removeOwner(targetOwner) } catch {}
      for (let attempt = 0; attempt <= 5; attempt += 1) {
        try {
          removeDir(targetDir)
          return
        } catch (error) {
          if (error?.code === 'ENOENT') return
          if (platform === 'win32' && attempt < 5 && ['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
            await new Promise(resolve => setTimeout(resolve, retryDelayMs))
            continue
          }
          return
        }
      }
    })()
    return releasePromise
  }
  try {
    writeFileSync(owner, JSON.stringify({ pid: process.pid, startedAt: Date.now(), mode: 'standalone-start' }), { flag: 'wx' })
    const desktop = path.join(root, 'profiles', 'desktop')
    if (sameDirectoryPath(desktop, profileDir, platform)) {
      throw Error('桌面已使用酒馆配置，请打开桌面版，或先切回原版 DSH 再启动独立酒馆。')
    }
    return await startProfile({ onLockReleasable: releaseLock })
  } finally {
    await releaseLock()
  }
}

async function startProfileService({ onLockReleasable } = {}) {
  verifyProfile()
  ensureSidebarDefaults()
  const timeoutMs = startupTimeoutMs(RUNTIME_HOST)
  const state = await serviceState()
  if (state.unknownPid) throw unverifiedService(state.unknownPid, PID_FILE)
  if (state.record) {
    await onLockReleasable?.()
    let waiting = false
    // Join an existing start without taking ownership of its process or PID record.
    // Only the original starter may terminate it when startup fails.
    const webUrl = await waitForServiceStartup({
      timeoutMs,
      alive: () => inspectRecordedProcess(state.record) === 'owned',
      ready: async () => {
        if (!state.ready) state.ready = await isPortOpen(state.port, state.bindHost) && await isServiceReady(state.port, fetch, RUNTIME_HOST, state.bindHost)
        const url = state.ready ? await currentServiceWebUrl(state) : ''
        if (!url && !waiting) {
          console.log(`正在等待已有 DSH Tavern 进程就绪：PID ${state.record.pid}。`)
          waiting = true
        }
        return url
      },
      stop: async () => {},
    })
    if (inspectRecordedProcess(state.record) !== 'owned') throw new Error('等待中的 DSH Tavern 进程已被替换，请重试。')
    console.log(`DSH Tavern 已经在运行：PID ${state.record.pid}。`)
    printServiceWebUrl(webUrl)
    return { ...state, portOpen: true, webUrl, runtimeGeneration: state.record.pid }
  }
  if (state.portOpen) {
    // The default port is often taken by another app (the DeepSeek Harness desktop app serves
    // on 3081). Without an explicit DSH_TAVERN_PORT, move to the next free port.
    if (String(process.env.DSH_TAVERN_PORT ?? '').trim() !== '') throw new Error(`端口 ${state.port} 已被其他进程占用，拒绝启动。请换一个 DSH_TAVERN_PORT。`)
    let free = null
    for (let port = state.port + 1; port <= Math.min(65535, state.port + 20) && free === null; port++) if (!(await isPortOpen(port, state.bindHost))) free = port
    if (free === null) throw new Error(`端口 ${state.port} 及之后 20 个端口都被占用，拒绝启动。可用 DSH_TAVERN_PORT 指定端口。`)
    console.log(`端口 ${state.port} 已被其他程序占用（比如 DeepSeek Harness 桌面版），改用端口 ${free}。`)
    state.port = free
    state.portOpen = false
  }

  const runtimeHost = RUNTIME_HOST
  const dsh = findDshCommand(runtimeHost)
  guardServiceStorageForDshVersion({ dshVersion: detectRuntimeDshVersion({ dsh, host: runtimeHost }) })
  const prefixScanStarted = performance.now()
  const [prefixRepairs] = await Promise.all([
    migrateSessionPrefixEvents({
      sessionsRoot: path.join(DSH_ROOT, 'profile-data', PROFILE, 'sessions'),
      backupRoot: path.join(BACKUP_ROOT, 'tavern-stable-prefix-v1'),
    }),
    ensureRuntimePatches(dsh, runtimeHost),
    Promise.resolve().then(() => syncBundledTavernPlugins()),
  ])
  const prefixScanMs = Math.round(performance.now() - prefixScanStarted)
  if (prefixRepairs.length) console.log(`已兼容修复 ${prefixRepairs.length} 份旧会话的固定背景事件，原文件已备份。`)

  if (!isLoopbackHost(state.bindHost)) {
    console.warn(`安全提示：正在监听 ${state.bindHost}；此端口可执行远程代码，token 是访问凭证，请仅用于可信内网或 VPN，勿暴露到公网或分享完整链接。`)
  }
  const invocation = resolveDshInvocation(
    dsh,
    serviceDshArgs(state.bindHost, state.port),
    runtimeHost,
  )
  // A pinned desktop DSH (DSH_DESKTOP_DSH_BOOTSTRAP) is already the Electron executable plus
  // `--expose-internals <bootstrap>`; adding the entry again shifts every argument and the
  // CLI reports `--profile <name> is required` (#254).
  const pinned = invocation.args[0] === '--expose-internals'
  if (process.platform === 'win32' && !pinned) {
    // 0.2.0-rc.2 适配：桌面 0.2.0 的 dsh 是「Electron 可执行文件 + app.asar 内 CLI」的 shim，
    // 纯 Node 既定位不到 @deepseek-ai/dsh npm 包（resolveDshCliEntry 会抛「无法定位当前 DSH CLI 包」），
    // 也读不了 asar 内文件；必须改用 Electron + ELECTRON_RUN_AS_NODE=1（即 shim 自身的形态）。
    // 非 asar 形态（0.1.5 桌面、真实 npm 包布局、host=cli）保持原有行为不变。
    const desktop = runtimeHost === 'desktop' ? resolveDesktopAsarCommand({ dsh }) : null
    if (desktop) {
      invocation.command = desktop.command
      invocation.args = ['--expose-internals', desktop.entry, ...invocation.args]
      invocation.env = { ...(invocation.env ?? {}), ...desktop.env }
    } else {
      invocation.args = [resolveDshCliEntry({ dsh }), ...invocation.args]
      invocation.command = process.execPath
    }
  }
  const v8Flags = !pinned ? lowMemoryNodeArgs({ env: { ...process.env, ...(invocation.env ?? {}) } }) : []
  if (v8Flags.length > 0) {
    if (invocation.command === process.execPath) {
      invocation.args = [...v8Flags, ...invocation.args]
    } else if (process.platform !== 'win32' && runtimeHost === 'cli') {
      invocation.args = [...v8Flags, invocation.command, ...invocation.args]
      invocation.command = process.execPath
    }
  }
  mkdirSync(LOG_DIR, { recursive: true })
  const logOffset = existsSync(LOG_FILE) ? statSync(LOG_FILE).size : 0
  const startupLog = (event, details = {}) => appendFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), event, ...details }) + '\n')
  startupLog('service.starting', { node: process.version, executable: invocation.command, entry: invocation.args.find(arg => !arg.startsWith('--')) || invocation.args[0], cwd: SOURCE_ROOT, home: DSH_ROOT, bindHost: state.bindHost, port: state.port, timeoutMs, prefixScanMs })
  const logDescriptor = openSync(LOG_FILE, 'a')
  let child
  const serverBundleEntry = process.env.DSH_TAVERN_SERVER_BUNDLE === '0'
    ? null
    : await buildTavernServerBundle({
      tavernPluginDir: path.join(SOURCE_ROOT, 'tavern-plugin'),
      cacheDir: path.join(DSH_ROOT, '.cache', 'server-bundle-v1'),
      esbuildModulePath: path.join(SOURCE_ROOT, 'node_modules', 'esbuild', 'lib', 'main.js'),
    })
  const spawnEnv = {
    DSH_TELEMETRY_DISABLED: '1',
    ...lowMemoryProcessEnv(),
    ...compileCacheEnv({ dshHome: DSH_ROOT }),
    ...runtimeEnvironment({ installation: false }),
    ...(serverBundleEntry ? { DSH_TAVERN_SERVER_BUNDLE: serverBundleEntry } : {}),
    ...(invocation.env ?? {}),
  }
  try {
    const discoveredProxy = proxyEnvironment(spawnEnv)
    for (const [key, value] of Object.entries(discoveredProxy.added || {})) {
      if (spawnEnv[key] === undefined) spawnEnv[key] = value
    }
  } catch {}
  try {
    child = spawn(invocation.command, invocation.args, {
      cwd: SOURCE_ROOT,
      // Track the actual Node service, not a cmd shim that can exit separately.
      detached: true,
      env: spawnEnv,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', logDescriptor, logDescriptor],
    })
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
    startupLog('service.spawned', { pid: child.pid })
    child.once('exit', (code, signal) => {
      try { startupLog('service.exited', { pid: child.pid, code, signal }) } catch {}
    })
  } catch (error) {
    startupLog('service.spawn.failed', { code: error.code || null })
    throw error
  } finally {
    closeSync(logDescriptor)
  }
  child.unref()
  try { writePidRecord(child.pid, state.port, logOffset, state.bindHost) }
  catch (error) { await stopStartupChild(child); throw error }
  await onLockReleasable?.()

  let portOpen = false
  let serviceReady = false
  let webUrl
  try {
    webUrl = await waitForServiceStartup({
      timeoutMs,
      alive: () => isProcessAlive(child.pid),
      onSlow: () => console.log(`DSH Tavern 仍在初始化（首次启动较慢），最多等待 ${timeoutMs / 1000} 秒……`),
      ready: async () => {
        portOpen = await isPortOpen(state.port, state.bindHost)
        serviceReady = portOpen && await isServiceReady(state.port, fetch, RUNTIME_HOST, state.bindHost)
        return serviceReady && currentServiceWebUrl({ ...state, record: { logOffset } })
      },
      stop: async () => {
        await stopStartupChild(child)
        const record = readPidRecord(PID_FILE)
        if (record?.pid === child.pid) removePidRecord(PID_FILE, record)
      }
    })
  } catch (error) {
    startupLog('service.start.failed', { pid: child.pid, portOpen, serviceReady, exitCode: child.exitCode, signal: child.signalCode })
    throw new Error(`${error.message}，日志：${LOG_FILE}`, { cause: error })
  }
  startupLog('service.ready', { pid: child.pid, port: state.port })
  console.log(`DSH Tavern 已启动：PID ${child.pid}`)
  printServiceWebUrl(webUrl)
  console.log(`日志：${LOG_FILE}`)
  return { port: state.port, bindHost: state.bindHost, runtimeGeneration: `${child.pid}-${Date.now()}`, webUrl }
}
