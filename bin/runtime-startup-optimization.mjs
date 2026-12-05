import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

// Deduplicate exact same-version nested dependencies (such as 60+ copies of zod@4.6.6
// under @deepseek-ai/*/node_modules/zod) into symlinks/junctions to a single canonical copy.
// Node.js keys its ESM module cache by realpath, so sharing one physical copy collapses
// thousands of redundant file reads, parses, compiles, and evaluations into one.

function readPackageIdentity(dir) {
  const manifestPath = path.join(dir, 'package.json')
  if (!existsSync(manifestPath)) return null
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (typeof manifest?.name !== 'string' || !manifest.name) return null
    if (typeof manifest?.version !== 'string' || !manifest.version) return null
    return { name: manifest.name, version: manifest.version }
  } catch {
    return null
  }
}

function collectNestedPackageDirs(scopeDir) {
  const found = []
  let entries
  try {
    entries = readdirSync(scopeDir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const nestedNodeModules = path.join(scopeDir, entry.name, 'node_modules')
    let nestedEntries
    try {
      nestedEntries = readdirSync(nestedNodeModules, { withFileTypes: true })
    } catch {
      continue
    }
    for (const nested of nestedEntries) {
      if (nested.name.startsWith('.')) continue
      if (nested.name.startsWith('@')) {
        const subScope = path.join(nestedNodeModules, nested.name)
        let subEntries
        try {
          subEntries = readdirSync(subScope, { withFileTypes: true })
        } catch {
          continue
        }
        for (const sub of subEntries) {
          const full = path.join(subScope, sub.name)
          found.push(full)
        }
      } else {
        found.push(path.join(nestedNodeModules, nested.name))
      }
    }
  }
  return found
}

function replaceDirWithLink(targetDir, canonicalDir, platform) {
  const parent = path.dirname(targetDir)
  const backup = `${targetDir}.dedupe-bak-${process.pid}`
  const linkType = platform === 'win32' ? 'junction' : 'dir'
  const linkTarget = platform === 'win32' ? canonicalDir : path.relative(parent, canonicalDir)
  if (existsSync(backup)) rmSync(backup, { recursive: true, force: true })
  renameSync(targetDir, backup)
  try {
    symlinkSync(linkTarget, targetDir, linkType)
  } catch (error) {
    try { renameSync(backup, targetDir) } catch {}
    throw error
  }
  try {
    rmSync(backup, { recursive: true, force: true })
  } catch {
    // Non-fatal: symlink is already active.
  }
}

export function deduplicateRuntimePackages({ runtimeNodeModules, platform = process.platform } = {}) {
  if (!runtimeNodeModules || !existsSync(runtimeNodeModules)) {
    return { deduplicated: 0, groups: 0 }
  }
  const deepseekScope = path.join(runtimeNodeModules, '@deepseek-ai')
  if (!existsSync(deepseekScope)) {
    return { deduplicated: 0, groups: 0 }
  }

  const dirs = collectNestedPackageDirs(deepseekScope)
  const groups = new Map()
  for (const dir of dirs) {
    let stat
    try { stat = lstatSync(dir) } catch { continue }
    const isLink = stat.isSymbolicLink()
    if (!isLink && !stat.isDirectory()) continue
    const identity = readPackageIdentity(dir)
    if (!identity) continue
    const key = `${identity.name}@${identity.version}`
    let list = groups.get(key)
    if (!list) {
      list = []
      groups.set(key, list)
    }
    list.push({ dir, isLink })
  }

  let deduplicated = 0
  let groupCount = 0
  for (const [, list] of groups) {
    if (list.length < 2) continue
    // Pick a stable real directory as canonical (prefer the first non-symlink entry).
    const canonical = list.find(item => !item.isLink)
    if (!canonical) continue
    const candidates = list.filter(item => !item.isLink && item.dir !== canonical.dir)
    if (candidates.length === 0) continue
    groupCount += 1
    for (const item of candidates) {
      try {
        replaceDirWithLink(item.dir, canonical.dir, platform)
        deduplicated += 1
      } catch {
        // Leave individual entries untouched on permission/filesystem errors.
      }
    }
  }
  return { deduplicated, groups: groupCount }
}

export function resolveNodeCompileCacheDir(dshHome) {
  return path.join(dshHome, '.cache', 'node-compile-cache')
}

export function compileCacheEnv({ dshHome, env = process.env } = {}) {
  if (!dshHome || env.NODE_COMPILE_CACHE || env.NODE_DISABLE_COMPILE_CACHE === '1') return {}
  const dir = resolveNodeCompileCacheDir(dshHome)
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    return {}
  }
  return { NODE_COMPILE_CACHE: dir }
}

const APP_BOOT_CACHE_MARKER = '/* dsh-tavern-install-scope-cache-v1 */'
const APP_BOOT_ANCHOR = 'function collectInstallationScopePackages(installAnchor, skippedBundles) {'
const APP_BOOT_RETURN_ANCHOR = `\treturn {\n\t\tpackageNames: new Set(links.keys()),\n\t\tpackageDirs: links,\n\t\tdeclarers,\n\t\tversions\n\t};\n}`

export function patchAppBootResolutionCache({ runtimeNodeModules } = {}) {
  if (!runtimeNodeModules) return false
  const file = path.join(runtimeNodeModules, '@deepseek-ai', 'dsh-app-boot', 'lib', 'index.js')
  if (!existsSync(file)) return false
  let source
  try { source = readFileSync(file, 'utf8') } catch { return false }
  if (source.includes(APP_BOOT_CACHE_MARKER)) return false
  const startIndex = source.indexOf(APP_BOOT_ANCHOR)
  if (startIndex < 0) return null
  const returnIndex = source.indexOf(APP_BOOT_RETURN_ANCHOR, startIndex)
  if (returnIndex < 0) return null

  const cachePrologue = `${APP_BOOT_ANCHOR}
\t${APP_BOOT_CACHE_MARKER}
\tconst __tavernScopeCacheHome = process.env.DSH_TAVERN_CLI_HOME || process.env.DSH_HOME || "";
\tlet __tavernScopeCacheKey = "";
\tlet __tavernScopeCacheFile = "";
\tif (__tavernScopeCacheHome) {
\t\ttry {
\t\t\tconst __nmDir = dirname(dirname(dirname(installAnchor)));
\t\t\tconst __scopeDir = dirname(dirname(installAnchor));
\t\t\t__tavernScopeCacheKey = [installAnchor, [...skippedBundles].sort().join(","), statSync(installAnchor).mtimeMs, statSync(__nmDir).mtimeMs, statSync(__scopeDir).mtimeMs].join("|");
\t\t\t__tavernScopeCacheFile = join(__tavernScopeCacheHome, ".cache", "dsh-install-scope-v1.json");
\t\t\tif (existsSync(__tavernScopeCacheFile)) {
\t\t\t\tconst __cached = JSON.parse(readFileSync(__tavernScopeCacheFile, "utf8"));
\t\t\t\tif (__cached && __cached.key === __tavernScopeCacheKey && Array.isArray(__cached.entries)) {
\t\t\t\t\tconst __links = new Map();
\t\t\t\t\tconst __declarers = new Map();
\t\t\t\t\tconst __versions = new Map();
\t\t\t\t\tfor (const [__n, __d, __dec, __v] of __cached.entries) {
\t\t\t\t\t\t__links.set(__n, __d);
\t\t\t\t\t\t__declarers.set(__n, __dec);
\t\t\t\t\t\t__versions.set(__n, __v);
\t\t\t\t\t}
\t\t\t\t\treturn { packageNames: new Set(__links.keys()), packageDirs: __links, declarers: __declarers, versions: __versions };
\t\t\t\t}
\t\t\t}
\t\t} catch {}
\t}`

  const cacheEpilogue = `\tif (__tavernScopeCacheFile && __tavernScopeCacheKey) {
\t\ttry {
\t\t\tmkdirSync(dirname(__tavernScopeCacheFile), { recursive: true });
\t\t\tconst __entries = [...links.entries()].map(([__n, __d]) => [__n, __d, declarers.get(__n), versions.get(__n)]);
\t\t\tconst __tmp = __tavernScopeCacheFile + ".tmp-" + process.pid;
\t\t\twriteFileSync(__tmp, JSON.stringify({ key: __tavernScopeCacheKey, entries: __entries }), "utf8");
\t\t\trenameSync(__tmp, __tavernScopeCacheFile);
\t\t} catch {}
\t}
${APP_BOOT_RETURN_ANCHOR}`

  const patched =
    source.slice(0, startIndex) +
    cachePrologue +
    source.slice(startIndex + APP_BOOT_ANCHOR.length, returnIndex) +
    cacheEpilogue +
    source.slice(returnIndex + APP_BOOT_RETURN_ANCHOR.length)

  try {
    const tmp = `${file}.tmp-tavern-${process.pid}`
    writeFileSync(tmp, patched, 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}
