import { readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

function isWithinDir(candidate, dir) {
  const rel = relative(dir, candidate)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

function safeRealpath(target) {
  try { return realpathSync(target) } catch { return null }
}

/**
 * Resolve every directory path (including symlinked dependency realpaths) that a
 * Node `--permission` child worker needs under `--allow-fs-read`.
 */
export function resolveSandboxedWorkerReadAllowList(baseDirs, moduleDirs = []) {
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

/** Build shared `env` and `execArgv` for permission-sandboxed jsdom child workers. */
export function buildSandboxedWorkerSpawnOptions({ baseDirs = [], moduleDirs = [], heapMb, extraExecArgv = [] }) {
  const allowFsReadArgs = resolveSandboxedWorkerReadAllowList(baseDirs, moduleDirs).map(dir => '--allow-fs-read=' + dir)
  // Node 24 removed the experimental alias; older hosts still need it.
  const permissionFlag = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission'
  const env = {
    NODE_ENV: 'production',
    ...(process.platform === 'darwin'
      ? { MallocSpaceEfficient: '1' }
      : process.platform === 'linux'
        ? { MALLOC_ARENA_MAX: '2', MALLOC_TRIM_THRESHOLD_: '131072' }
        : {}),
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {})
  }
  const execArgv = [
    ...extraExecArgv,
    permissionFlag,
    ...allowFsReadArgs,
    '--optimize-for-size',
    '--max-semi-space-size=1',
    '--max-old-space-size=' + heapMb,
  ]
  return { env, execArgv }
}
