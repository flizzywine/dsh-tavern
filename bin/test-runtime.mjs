import { existsSync, readFileSync, statSync, writeFileSync, renameSync } from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import desktop from './official-desktop-runtime.cjs'
import { isAsarPath } from './desktop-host-paths.mjs'
import { desktopResourceHostAnchors } from '../tavern-plugin/lib/domain/host-package-resolution.js'
import { assertCompatibleDshVersion } from './dsh-compatibility.mjs'

function fileStamp(file) {
  if (!file) return ''
  try {
    const asarMatch = /^(.*?\.asar)(?:[\\/]|$)/.exec(file)
    const target = asarMatch ? asarMatch[1] : file
    const st = statSync(target)
    return `${target}:${st.size}:${st.mtimeMs}`
  } catch {
    return ''
  }
}

function probeCachePath(runtime) {
  const anchors = runtime.anchors || [runtime.anchor || runtime.boot]
  const key = JSON.stringify({
    v: 1,
    command: runtime.command,
    commandStamp: fileStamp(runtime.command),
    args: runtime.args || [],
    boot: runtime.boot || '',
    bootStamp: fileStamp(runtime.boot),
    anchors: anchors.map(a => [a || '', fileStamp(a)]),
    host: runtime.host || 'desktop',
  })
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 24)
  return { key, file: path.join(os.tmpdir(), `dsh-tavern-runtime-probe-${hash}.json`) }
}

// Select one installation for the whole test process, including its children.
// Never install, extract or silently replace the selected runtime.
export function selectTestRuntime({ env = process.env, installation = {}, execPath = process.execPath,
  platform = process.platform, discover = desktop.discover, cliBoot } = {}) {
  if (env.DSH_BOOT_MODULE && !isAsarPath(env.DSH_BOOT_MODULE)) {
    return { command: execPath, args: [], env: { ...env }, boot: path.resolve(env.DSH_BOOT_MODULE) }
  }
  let executable = env.DSH_DESKTOP_APP_EXECUTABLE || env.DSH_DESKTOP_NODE_EXECUTABLE || installation.testDesktopExecutable
  if (!executable) { try { executable = discover(env, platform) } catch {} }
  if (executable) {
    executable = path.resolve(executable)
    if (!existsSync(executable)) throw new Error('测试所选桌面程序不存在：' + executable)
    const layout = desktop.layout(executable, platform)
    const next = layout.name === 'dsh-desktop-next'
    if (!next && layout.name !== '@deepseek-ai/dsh-desktop') throw new Error('测试需要官方 DeepSeek Harness：' + executable)
    const anchor = path.join(layout.host, 'package.json')
    const anchors = [...new Set([anchor, ...desktopResourceHostAnchors(layout.resources, { next }).map(candidate => candidate.anchor)])]
    return { command: executable, args: ['--expose-internals'], anchor, anchors, host: next ? 'next' : 'desktop',
      boot: env.DSH_BOOT_MODULE ? path.resolve(env.DSH_BOOT_MODULE) : undefined,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1', DSH_DESKTOP_APP_EXECUTABLE: executable } }
  }
  if (env.DSH_BOOT_MODULE) throw new Error('ASAR 运行时需要指定 DSH_DESKTOP_APP_EXECUTABLE')
  return { command: execPath, args: [], env: { ...env }, boot: cliBoot() }
}

export function probeTestRuntime(runtime, run = spawnSync, { checkCompatibility = true } = {}) {
  const useCache = run === spawnSync
  let cacheInfo = null
  if (useCache) {
    cacheInfo = probeCachePath(runtime)
    try {
      const cached = JSON.parse(readFileSync(cacheInfo.file, 'utf8'))
      if (cached && cached.key === cacheInfo.key && cached.boot && cached.version && fileStamp(cached.boot) === cached.bootStamp) {
        if (checkCompatibility) assertCompatibleDshVersion(cached.version, runtime.host || 'desktop', cached.nodeVersion || '')
        return { ...runtime, boot: cached.boot, version: cached.version, nodeVersion: cached.nodeVersion, env: { ...runtime.env, DSH_BOOT_MODULE: cached.boot } }
      }
    } catch {}
  }
  const script = `const {createRequire}=require('node:module');
const anchors=${JSON.stringify(runtime.anchors || [runtime.anchor || runtime.boot])};
const boot=${JSON.stringify(runtime.boot)} || anchors.map(anchor => {
  try { return createRequire(anchor).resolve('@deepseek-ai/dsh-app-boot'); } catch { return null; }
}).find(Boolean);
if (!boot) throw new Error('未找到 DSH 启动入口');
const br=createRequire(boot);
console.log(JSON.stringify({boot,nodeVersion:process.versions.node,version:br('@deepseek-ai/dsh-app-boot/package.json').version}));`
  const result = run(runtime.command, [...runtime.args, '-e', script], {
    env: runtime.env, encoding: 'utf8', timeout: 30000, windowsHide: true,
  })
  if (result.error || result.status !== 0) throw new Error('无法读取所选 DSH 运行时：' + (result.error?.message || result.stderr || result.status))
  let report
  try { report = JSON.parse(result.stdout.trim()) } catch { throw new Error('DSH 运行时没有返回有效版本信息') }
  if (!report.boot || !report.version) throw new Error('DSH 运行时缺少入口或版本信息')
  if (checkCompatibility) assertCompatibleDshVersion(report.version, runtime.host || 'desktop', report.nodeVersion || '')
  if (cacheInfo) {
    try {
      const tmp = `${cacheInfo.file}.tmp-${process.pid}`
      writeFileSync(tmp, JSON.stringify({
        key: cacheInfo.key,
        boot: report.boot,
        bootStamp: fileStamp(report.boot),
        version: report.version,
        nodeVersion: report.nodeVersion,
      }))
      renameSync(tmp, cacheInfo.file)
    } catch {}
  }
  return { ...runtime, boot: report.boot, version: report.version, nodeVersion: report.nodeVersion, env: { ...runtime.env, DSH_BOOT_MODULE: report.boot } }
}
