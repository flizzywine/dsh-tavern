import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { removeTreeSync } from './portable-fs.mjs'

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

function collectTopLevelPackageDirs(nodeModulesDir) {
  const found = []
  let entries
  try {
    entries = readdirSync(nodeModulesDir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (entry.name.startsWith('@')) {
      const scopeDir = path.join(nodeModulesDir, entry.name)
      let subEntries
      try {
        subEntries = readdirSync(scopeDir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const sub of subEntries) {
        if (sub.name.startsWith('.')) continue
        found.push(path.join(scopeDir, sub.name))
      }
    } else {
      found.push(path.join(nodeModulesDir, entry.name))
    }
  }
  return found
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
    found.push(...collectTopLevelPackageDirs(nestedNodeModules))
  }
  return found
}

function replaceDirWithLink(targetDir, canonicalDir, platform) {
  const parent = path.dirname(targetDir)
  const backup = `${targetDir}.dedupe-bak-${process.pid}`
  const linkType = platform === 'win32' ? 'junction' : 'dir'
  const linkTarget = platform === 'win32' ? canonicalDir : path.relative(parent, canonicalDir)
  // Never use recursive rmSync on backup: Electron's Node 24.21 follows Windows junctions
  // inside recursive rmSync, which could empty nested deduplicated/runtime targets.
  removeTreeSync(backup)
  renameSync(targetDir, backup)
  try {
    symlinkSync(linkTarget, targetDir, linkType)
  } catch (error) {
    try { renameSync(backup, targetDir) } catch {}
    throw error
  }
  try {
    removeTreeSync(backup)
  } catch {
    // Non-fatal: symlink is already active.
  }
}

const EXTRA_DEDUP_EXACT = new Set(['zod', 'yaml', 'ws', 'fflate'])
function allowedForExtraDedup(packageName) {
  return EXTRA_DEDUP_EXACT.has(packageName)
    || packageName.startsWith('@deepseek-ai/')
    || packageName.startsWith('@standard-schema/')
}

export function deduplicateRuntimePackages({ runtimeNodeModules, extraNodeModules = [], platform = process.platform } = {}) {
  if (!runtimeNodeModules || !existsSync(runtimeNodeModules)) {
    return { deduplicated: 0, groups: 0 }
  }
  const deepseekScope = path.join(runtimeNodeModules, '@deepseek-ai')
  const seenDirs = new Set()
  const dirs = []
  const addDirs = (list, preferred) => {
    for (const dir of list) {
      if (seenDirs.has(dir)) continue
      seenDirs.add(dir)
      dirs.push({ dir, preferred })
    }
  }
  // Prefer canonical copies in runtimeNodeModules (top-level first, then nested @deepseek-ai/*),
  // then deduplicate heavy shared packages in profile/plugin node_modules trees
  // without symlinking jsdom worker deps outside --allow-fs-read.
  addDirs(collectTopLevelPackageDirs(runtimeNodeModules), true)
  if (existsSync(deepseekScope)) addDirs(collectNestedPackageDirs(deepseekScope), true)
  for (const extra of extraNodeModules) {
    if (extra && existsSync(extra)) addDirs(collectTopLevelPackageDirs(extra), false)
  }

  const groups = new Map()
  for (const { dir, preferred } of dirs) {
    let stat
    try { stat = lstatSync(dir) } catch { continue }
    const isLink = stat.isSymbolicLink()
    if (!isLink && !stat.isDirectory()) continue
    const identity = readPackageIdentity(dir)
    if (!identity) continue
    if (!preferred && !allowedForExtraDedup(identity.name)) continue
    const key = `${identity.name}@${identity.version}`
    let list = groups.get(key)
    if (!list) {
      list = []
      groups.set(key, list)
    }
    list.push({ dir, isLink, preferred })
  }

  let deduplicated = 0
  let groupCount = 0
  for (const [, list] of groups) {
    if (list.length < 2) continue
    // Pick a stable real directory as canonical (prefer runtimeNodeModules, then first real dir).
    const canonical = list.find(item => !item.isLink && item.preferred) || list.find(item => !item.isLink)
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

function writePatchedAtomically(file, content) {
  try {
    const tmp = `${file}.tmp-tavern-${process.pid}`
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

// Keep installed package bundles on disk instead of pinning ~25-50 MB in Node RAM.
// File-backed Loader entries (including Tavern plugins) can be replaced while an
// advertised combo is still in flight. Capture their bytes with the graph revision.
const CLIENT_MODULES_ONDEMAND_V1 = '/* dsh-tavern-client-modules-ondemand-v1 */'
const CLIENT_MODULES_ONDEMAND_MARKER = '/* dsh-tavern-client-modules-ondemand-v2 */'
const mutableClientSource = `function dshTavernMutableClientSource(name) {
\treturn name.startsWith("file:") || name.startsWith(".") || isAbsolute(name);
}`

export function patchClientModulesOnDemand({ runtimeNodeModules } = {}) {
  if (!runtimeNodeModules) return false
  const file = path.join(runtimeNodeModules, '@deepseek-ai', 'dsh-client-modules', 'lib', 'index.js')
  if (!existsSync(file)) return false
  let source
  try { source = readFileSync(file, 'utf8') } catch { return false }
  if (source.includes(CLIENT_MODULES_ONDEMAND_MARKER)) return false

  const prepareAnchor = 'function prepareSource(resource) {\n\tlet source = resource.bundle.toString("utf8");'
  const lazyAnchor = 'function lazyBody(produce) {\n\tlet result;\n\treturn () => {\n\t\tresult ??= Promise.resolve().then(produce).catch((error) => {\n\t\t\tresult = void 0;\n\t\t\tthrow error;\n\t\t});\n\t\treturn result;\n\t};\n}'
  // DSH 0.2.2 rebuilds entry via graphRow(); DSH 0.2.3-alpha.3+ / 0.3.0 updates rev & url in-place.
  const rebuiltVariants = [
    [
      '\t\tconst bundle = readFileSync(record.meta.clientPath);\n\t\trecord.baseline = baseline;\n\t\trecord.entry = graphRow(id, rev, record.meta);\n\t\trecord.bundle = bundle;',
      '\t\trecord.baseline = baseline;\n\t\trecord.entry = graphRow(id, rev, record.meta);\n\t\trecord.bundle = null;',
    ],
    [
      '\t\tconst bundle = readFileSync(record.meta.clientPath);\n\t\trecord.baseline = baseline;\n\t\trecord.entry = {\n\t\t\t...record.entry,\n\t\t\trev,\n\t\t\turl: comboReference([id], rev)\n\t\t};\n\t\trecord.bundle = bundle;',
      '\t\trecord.baseline = baseline;\n\t\trecord.entry = {\n\t\t\t...record.entry,\n\t\t\trev,\n\t\t\turl: comboReference([id], rev)\n\t\t};\n\t\trecord.bundle = null;',
    ],
  ]
  const matchedRebuilt = rebuiltVariants.find(([anchor]) => source.includes(anchor))
  const reconcileAnchor = '\t\t\tbundle: this.readClientBundle(packageName, clientPath, () => readFileSync(clientPath)),'
  const bufferMutableRebuild = anchor => '\t\tconst bundle = dshTavernMutableClientSource(record.loaderName) ? readFileSync(record.meta.clientPath) : null;\n'
    + anchor.replace('record.bundle = null;', 'record.bundle = bundle;')
  const reconcileBundle = '\t\t\tbundle: dshTavernMutableClientSource(source.loaderName) ? this.readClientBundle(packageName, clientPath, () => readFileSync(clientPath)) : null,'

  if (source.includes(CLIENT_MODULES_ONDEMAND_V1)) {
    const oldRebuilt = rebuiltVariants.find(([, anchor]) => source.includes(anchor))
    const oldReconcile = '\t\t\tbundle: null,'
    const oldPrepare = `function prepareSource(resource) {\n\t${CLIENT_MODULES_ONDEMAND_V1}`
    if (!oldRebuilt || !source.includes(oldReconcile) || !source.includes(oldPrepare)) return null
    return writePatchedAtomically(file, source
      .replace(oldPrepare, `${mutableClientSource}\nfunction prepareSource(resource) {\n\t${CLIENT_MODULES_ONDEMAND_MARKER}`)
      .replace(oldRebuilt[1], bufferMutableRebuild(oldRebuilt[1]))
      .replace(oldReconcile, reconcileBundle))
  }

  if (!source.includes(prepareAnchor) || !source.includes(lazyAnchor) || !matchedRebuilt || !source.includes(reconcileAnchor)) {
    return null
  }

  let patched = source
  patched = patched.replace(
    prepareAnchor,
    `${mutableClientSource}\nfunction prepareSource(resource) {\n\t${CLIENT_MODULES_ONDEMAND_MARKER}\n\tlet source = (resource.bundle ?? readFileSync(resource.clientPath)).toString("utf8");`,
  )
  patched = patched.replace(
    lazyAnchor,
    `function lazyBody(produce) {\n\tlet result;\n\tlet timer;\n\treturn () => {\n\t\tif (result === void 0) {\n\t\t\tresult = Promise.resolve().then(produce).then((value) => {\n\t\t\t\tif (timer) clearTimeout(timer);\n\t\t\t\ttimer = setTimeout(() => { result = void 0; timer = void 0; }, 5000);\n\t\t\t\ttimer.unref?.();\n\t\t\t\treturn value;\n\t\t\t}).catch((error) => {\n\t\t\t\tresult = void 0;\n\t\t\t\tthrow error;\n\t\t\t});\n\t\t}\n\t\treturn result;\n\t};\n}`,
  )
  patched = patched.replace(matchedRebuilt[0], bufferMutableRebuild(matchedRebuilt[1]))
  patched = patched.replace(reconcileAnchor, reconcileBundle)

  return writePatchedAtomically(file, patched)
}

// Zod v4 eagerly imports all 55+ language locale modules (~110 files, ~2.5 MB
// of V8 script source + shapes) on every `import { z } from "zod"`. Replace
// the barrel re-export with a lazy Proxy backed by createRequire so every
// locale still works identically on demand while loading 0 locales at boot.
const ZOD_LAZY_LOCALES_MARKER = '/* dsh-tavern-zod-lazy-locales-v1 */'
const ZOD_LOCALES_REEXPORT = 'export * as locales from "../locales/index.js";'
const ZOD_LAZY_LOCALES_REPLACEMENT = `${ZOD_LAZY_LOCALES_MARKER}
import { createRequire as __dshZodCreateRequire } from "node:module";
const __dshZodLocaleReq = __dshZodCreateRequire(import.meta.url);
const __dshZodLocaleCache = Object.create(null);
const __dshZodLocaleMap = { frCA: "fr-CA", ptBR: "pt-BR", zhCN: "zh-CN", zhTW: "zh-TW" };
export const locales = new Proxy(__dshZodLocaleCache, {
\tget(target, prop) {
\t\tif (typeof prop !== "string" || prop === "__esModule" || prop === "then") return target[prop];
\t\tif (Object.prototype.hasOwnProperty.call(target, prop)) return target[prop];
\t\tconst file = __dshZodLocaleMap[prop] ?? prop;
\t\tif (!/^[a-zA-Z]{2,4}(?:-[A-Z]{2})?$/.test(file)) return void 0;
\t\ttry {
\t\t\tconst mod = __dshZodLocaleReq("../locales/" + file + ".cjs");
\t\t\treturn (target[prop] = mod && typeof mod === "object" && "default" in mod ? mod.default : mod);
\t\t} catch {
\t\t\treturn void 0;
\t\t}
\t}
});`

export function patchZodLazyLocales({ runtimeNodeModules, extraNodeModules = [] } = {}) {
  const roots = [runtimeNodeModules, ...extraNodeModules].filter(Boolean)
  const zodDirs = []
  for (const nm of roots) {
    const top = path.join(nm, 'zod')
    if (existsSync(top)) zodDirs.push(top)
    // Also patch nested zod copies inside scoped packages (e.g. @deepseek-ai/dsh-action-cards/node_modules/zod)
    // that carry a different version and were not collapsed by deduplicateRuntimePackages.
    const deepseekScope = path.join(nm, '@deepseek-ai')
    if (existsSync(deepseekScope)) {
      let entries = []
      try { entries = readdirSync(deepseekScope, { withFileTypes: true }) } catch {}
      for (const entry of entries) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
        const nested = path.join(deepseekScope, entry.name, 'node_modules', 'zod')
        if (existsSync(nested)) zodDirs.push(nested)
      }
    }
  }
  let changed = 0
  const visited = new Set()
  for (const zodDir of zodDirs) {
    let realZod = zodDir
    try { realZod = realpathSync(zodDir) } catch {}
    if (visited.has(realZod)) continue
    visited.add(realZod)
    for (const rel of ['v4/classic/external.js', 'v4/core/index.js', 'v4/mini/external.js']) {
      const file = path.join(zodDir, rel)
      if (!existsSync(file)) continue
      let source
      try { source = readFileSync(file, 'utf8') } catch { continue }
      if (source.includes(ZOD_LAZY_LOCALES_MARKER)) continue
      if (!source.includes(ZOD_LOCALES_REEXPORT)) continue
      const patched = source.replace(ZOD_LOCALES_REEXPORT, ZOD_LAZY_LOCALES_REPLACEMENT)
      if (writePatchedAtomically(file, patched)) changed += 1
    }
  }
  return changed > 0
}

// dsh-tool-web eagerly imports turndown + @mixmark-io/domino (45 files, full
// DOM implementation) at module load even when `fetch: false` (Tavern's config).
// Defer loading turndown until web_fetch actually converts an HTML body.
const TOOL_WEB_LAZY_TURNDOWN_MARKER = '/* dsh-tavern-lazy-turndown-v1 */'

export function patchToolWebLazyTurndown({ runtimeNodeModules } = {}) {
  if (!runtimeNodeModules) return false
  const file = path.join(runtimeNodeModules, '@deepseek-ai', 'dsh-tool-web', 'lib', 'index.js')
  if (!existsSync(file)) return false
  let source
  try { source = readFileSync(file, 'utf8') } catch { return false }
  if (source.includes(TOOL_WEB_LAZY_TURNDOWN_MARKER)) return false

  const importAnchor = 'import TurndownService from "turndown";\nimport { gfm } from "@joplin/turndown-plugin-gfm";'
  const initStartAnchor = 'const turndown = new TurndownService({'
  const initEndAnchor = 'turndown.addRule("tableRowWithoutSpanExpansion", {\n\tfilter: "tr",\n\treplacement(content, node) {\n\t\tconst row = node;\n\t\tconst border = isTableHeadingRow(row) ? Array.from(row.cells, (cell, index) => renderTableCell(tableBorder(cell), index)).join("") : "";\n\t\treturn `\\n${content}${border.length > 0 ? `\\n${border}` : ""}`;\n\t}\n});'
  const callAnchor = 'text: turndown.turndown(content),'

  const startIdx = source.indexOf(initStartAnchor)
  const endIdx = startIdx >= 0 ? source.indexOf(initEndAnchor, startIdx) : -1
  if (!source.includes(importAnchor) || startIdx < 0 || endIdx < 0 || !source.includes(callAnchor)) {
    return null
  }

  const initBlock = source.slice(startIdx, endIdx + initEndAnchor.length)
  const helperBlock = `${TOOL_WEB_LAZY_TURNDOWN_MARKER}
let __dshTurndownInstance;
function __dshGetTurndown() {
\tif (__dshTurndownInstance) return __dshTurndownInstance;
\tconst __req = __dshToolWebRequire(import.meta.url);
\tconst __tdMod = __req("turndown");
\tconst TurndownService = __tdMod && typeof __tdMod === "object" && "default" in __tdMod ? __tdMod.default : __tdMod;
\tconst { gfm } = __req("@joplin/turndown-plugin-gfm");
\t${initBlock.replaceAll('\n', '\n\t')}
\treturn (__dshTurndownInstance = turndown);
}`

  let patched = source.slice(0, startIdx) + helperBlock + source.slice(endIdx + initEndAnchor.length)
  patched = patched.replace(importAnchor, 'import { createRequire as __dshToolWebRequire } from "node:module";')
  patched = patched.replace(callAnchor, 'text: __dshGetTurndown().turndown(content),')
  return writePatchedAtomically(file, patched)
}

// session_projcache stores one JSON file per historical session (easily 2,000+
// files / 20+ MB on disk -> ~50 MB V8 heap). Loading all records eagerly at
// boot wastes huge RAM on cold sessions. Serve per-record session_projcache
// through a bounded on-demand LRU (max 64 sessions) with identical sync reads.
const PROJCACHE_LAZY_MARKER = '/* dsh-tavern-lazy-projcache-v1 */'

export function patchSessionProjectionCacheLazy({ runtimeNodeModules } = {}) {
  if (!runtimeNodeModules) return false
  const file = path.join(runtimeNodeModules, '@deepseek-ai', 'dsh-storage-domain', 'lib', 'index.js')
  if (!existsSync(file)) return false
  let source
  try { source = readFileSync(file, 'utf8') } catch { return false }
  if (source.includes(PROJCACHE_LAZY_MARKER)) return false

  const topAnchor = 'import z from "@deepseek-ai/schemastery";'
  const openAnchor = '\t\t\tconst unit = await backend.kv.open(descriptorOf(spec));\n\t\t\ttry {\n\t\t\t\tconst snapshot = await unit.loadAll();'
  if (!source.includes(topAnchor) || !source.includes(openAnchor)) return null

  const helperImport = `${PROJCACHE_LAZY_MARKER}
import { existsSync as __dshProjExistsSync, readFileSync as __dshProjReadFileSync } from "node:fs";
import { dirname as __dshProjDirname, join as __dshProjJoin } from "node:path";
const __dshProjSafeKeyRe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
function __dshCreateLazyPerRecordMap(spec, table, tableSpec, unit, logger, maxEntries = 64) {
\tconst versions = [spec.version, ...(spec.compatibleVersions ?? [])];
\tconst cache = new Map();
\tconst missing = new Set();
\tconst tableDir = __dshProjJoin(unit.dir, table);
\tconst touch = (key, value) => {
\t\tcache.delete(key);
\t\tcache.set(key, value);
\t\tmissing.delete(key);
\t\twhile (cache.size > maxEntries) cache.delete(cache.keys().next().value);
\t};
\tconst readOne = (key) => {
\t\tif (cache.has(key)) {
\t\t\tconst val = cache.get(key);
\t\t\tcache.delete(key);
\t\t\tcache.set(key, val);
\t\t\treturn val;
\t\t}
\t\tif (missing.has(key) || typeof key !== "string" || !__dshProjSafeKeyRe.test(key)) return void 0;
\t\tlet text;
\t\ttry { text = __dshProjReadFileSync(__dshProjJoin(tableDir, key + ".json"), "utf8"); }
\t\tcatch (error) {
\t\t\tif (error && error.code === "ENOENT") {
\t\t\t\tif (missing.size > 512) missing.clear();
\t\t\t\tmissing.add(key);
\t\t\t}
\t\t\treturn void 0;
\t\t}
\t\tlet doc;
\t\ttry { doc = JSON.parse(text); } catch { return void 0; }
\t\tif (!doc || typeof doc !== "object" || typeof doc.version !== "number" || !versions.includes(doc.version)) return void 0;
\t\ttry {
\t\t\tconst parsed = parseRecord(spec.name, table, key, () => tableSpec.valueSchema.parse(doc.record));
\t\t\ttouch(key, parsed);
\t\t\treturn parsed;
\t\t} catch (error) {
\t\t\tif (spec.invalidRecords === "backup-and-skip" && typeof unit.backupRecord === "function") {
\t\t\t\tvoid unit.backupRecord(table, key).then((moved) => {
\t\t\t\t\tlogger?.error?.(\`domain '\${spec.name}': stored record '\${key}' in table '\${table}' failed schema validation; moved to '\${moved}' and treated as absent. Cause: \${String(error.cause)}\`);
\t\t\t\t}).catch(() => {});
\t\t\t}
\t\t\treturn void 0;
\t\t}
\t};
\tconst map = {
\t\t__dshTavernLazyPerRecordMap: true,
\t\tget: readOne,
\t\thas: (key) => readOne(key) !== void 0,
\t\tset: (key, value) => { touch(key, value); return map; },
\t\tdelete: (key) => { const existed = cache.delete(key); missing.add(key); return existed; },
\t\tclear: () => { cache.clear(); missing.clear(); },
\t\tentries: () => cache.entries(),
\t\tkeys: () => cache.keys(),
\t\tget size() { return cache.size; },
\t};
\treturn map;
}
${topAnchor}`

  const openReplacement = `\t\t\tconst unit = await backend.kv.open(descriptorOf(spec));
\t\t\ttry {
\t\t\t\tif (spec.name === "session_projcache" && spec.layout === "per-record" && spec.global === void 0 && typeof unit?.dir === "string") {
\t\t\t\t\tconst legacyFile = __dshProjJoin(__dshProjDirname(unit.dir), spec.name + ".json");
\t\t\t\t\tif (__dshProjExistsSync(unit.dir) || !__dshProjExistsSync(legacyFile)) {
\t\t\t\t\t\tconst tables = /* @__PURE__ */ new Map();
\t\t\t\t\t\tfor (const [table, tableSpec] of Object.entries(spec.tables)) {
\t\t\t\t\t\t\ttables.set(table, __dshCreateLazyPerRecordMap(spec, table, tableSpec, unit, this.ctx.logger));
\t\t\t\t\t\t}
\t\t\t\t\t\tconst domain = new DomainImpl(this.ctx, spec, unit, tables, void 0, () => {
\t\t\t\t\t\t\tthis.domains.delete(spec.name);
\t\t\t\t\t\t\tthis.reserved.delete(spec.name);
\t\t\t\t\t\t});
\t\t\t\t\t\tthis.domains.set(spec.name, domain);
\t\t\t\t\t\treturn domain;
\t\t\t\t\t}
\t\t\t\t}
\t\t\t\tconst snapshot = await unit.loadAll();`

  let patched = source.replace(topAnchor, helperImport).replace(openAnchor, openReplacement)
  return writePatchedAtomically(file, patched)
}

// dsh-tool-cordis (DSH <= 0.2.2) eagerly imports an 822 KB (1.64 MB UTF-16 +
// parsed catalog arrays = ~4 MB heap) generated API documentation catalog at
// boot even when cordis_inspect_query is never invoked. Defer importing
// api-catalog.js until Service.listService or Event.listEvents is queried.
// On DSH 0.2.3-alpha.2+ / 0.3.0+, upstream removed lib/types/providers.js and
// api-catalog.js from dsh-tool-cordis, so returning false when absent is expected.
const TOOL_CORDIS_LAZY_CATALOG_MARKER = '/* dsh-tavern-lazy-cordis-catalog-v1 */'

export function patchToolCordisLazyCatalog({ runtimeNodeModules } = {}) {
  if (!runtimeNodeModules) return false
  const file = path.join(runtimeNodeModules, '@deepseek-ai', 'dsh-tool-cordis', 'lib', 'types', 'providers.js')
  if (!existsSync(file)) return false
  let source
  try { source = readFileSync(file, 'utf8') } catch { return false }
  if (source.includes(TOOL_CORDIS_LAZY_CATALOG_MARKER)) return false

  const importAnchor = 'import { EVENT_API, queryEventApi, queryServiceApi } from "./api-catalog.js";'
  const hostEventsAnchor = "const HOST_EVENTS = EVENT_API.filter(event => !event.name.startsWith('cordis/'));"
  const serviceAnchor = "input => queryServiceApi(readExact(input, 'service'))"
  const eventAnchor = "input => queryEventApi(readExact(input, 'event'), HOST_EVENTS)"
  if (!source.includes(importAnchor) || !source.includes(hostEventsAnchor) || !source.includes(serviceAnchor) || !source.includes(eventAnchor)) {
    return null
  }

  let patched = source
  patched = patched.replace(
    importAnchor,
    `${TOOL_CORDIS_LAZY_CATALOG_MARKER}\nlet __dshCordisCatalog;\nasync function __dshLoadCordisCatalog() { return (__dshCordisCatalog ??= await import("./api-catalog.js")); }`,
  )
  patched = patched.replace(
    hostEventsAnchor,
    "let __dshHostEvents;\nasync function __dshGetHostEvents() { return (__dshHostEvents ??= (await __dshLoadCordisCatalog()).EVENT_API.filter(event => !event.name.startsWith('cordis/'))); }",
  )
  patched = patched.replace(
    serviceAnchor,
    "async input => (await __dshLoadCordisCatalog()).queryServiceApi(readExact(input, 'service'))",
  )
  patched = patched.replace(
    eventAnchor,
    "async input => (await __dshLoadCordisCatalog()).queryEventApi(readExact(input, 'event'), await __dshGetHostEvents())",
  )
  return writePatchedAtomically(file, patched)
}

// Convert any remaining non-ASCII BMP/surrogate characters (such as Chinese
// characters inside regex literals that esbuild's `charset: 'ascii'` leaves raw)
// into \uXXXX escapes so V8 stores the entire script source as 1-byte Latin1
// instead of 2-byte UTF-16 (instant 2x reduction on script.source heap).
export function escapeNonAsciiToLatin1(code) {
  if (typeof code !== 'string' || !/[^\x00-\x7f]/.test(code)) return code
  return code.replace(/(\\*)(?=[^\x00-\x7f])([^\x00-\x7f])/g, (_match, slashes, ch) => {
    const keepSlashes = slashes.length % 2 === 1 ? slashes.slice(0, -1) : slashes
    return keepSlashes + '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')
  })
}

export const RUNTIME_MINIFY_PROTECTED_PACKAGES = new Set([
  'dsh-app-boot',
  'dsh-attachment-local',
  'dsh-client-modules',
  'dsh-tool-web',
  'dsh-storage-domain',
  'dsh-subprocess-local',
  'dsh-tool-cordis',
  'dsh-llm-pi-ai',
  'dsh-llm-deepseek',
  'dsh-tools',
  'dsh-session',
  'dsh-session-store',
  'dsh-session-data',
  'dsh-session-data-persisted',
  'dsh-session-persistence',
  'dsh-session-persistence-jsonl',
  'dsh-session-query',
  'dsh-session-format-catalog',
  'dsh-session-format-v2-to-v3',
  'dsh-session-format-v3-to-v4',
  'dsh-api-session-controller',
  'dsh-api-settings-controller',
  'dsh-client-ui-conversation',
  'dsh-client-ui-settings-models',
  'dsh-client-ui-chat',
  'dsh-client-ui-tool',
  'dsh-client-ui-theme',
])
const RUNTIME_ASCII_MIN_MARKER = '/*dsh-min1*/'
const EXTERNAL_PATCH_MARKER_RE = /(?:\[dsh-purge\]|\bdsh-purge\b|(?:^|[^\w-])@?dsh-no-minify\b)/i

export function hasExternalPatchMarker(source) {
  return typeof source === 'string' && EXTERNAL_PATCH_MARKER_RE.test(source)
}

function normalizeMinifyPackageName(name) {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) return ''
  return trimmed.startsWith('@deepseek-ai/') ? trimmed.slice('@deepseek-ai/'.length) : trimmed
}

function resolveExcludedMinifyPackages({ excludePackages, env = process.env } = {}) {
  const excluded = new Set(RUNTIME_MINIFY_PROTECTED_PACKAGES)
  const rawEnv = typeof env?.DSH_TAVERN_MINIFY_EXCLUDE === 'string' ? env.DSH_TAVERN_MINIFY_EXCLUDE : ''
  for (const token of rawEnv.split(',')) {
    const normalized = normalizeMinifyPackageName(token)
    if (normalized) excluded.add(normalized)
  }
  if (excludePackages) {
    for (const pkg of excludePackages) {
      const normalized = normalizeMinifyPackageName(pkg)
      if (normalized) excluded.add(normalized)
    }
  }
  return excluded
}

function collectMinifiableJsFiles(dir, out = []) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'vendor' || entry.name === 'tests' || entry.name === 'src' || entry.name === 'client') continue
      collectMinifiableJsFiles(full, out)
    } else if (/\.(m?js|cjs)$/.test(entry.name) && entry.name !== 'client.js' && !entry.name.startsWith('client.')) {
      out.push(full)
    }
  }
  return out
}

// ASCII-minify installed DSH runtime and profile plugin server scripts (never
// touching anchor-patched packages, externally patched files, or symlinked
// source trees) to slash V8 script.source and line_ends memory. Runs once per
// runtime stamp.
export async function minifyRuntimePackages({ runtimeNodeModules, extraDirs = [], esbuildModulePath, excludePackages, env = process.env } = {}) {
  if (env?.DSH_TAVERN_RUNTIME_MINIFY === '0') return { minified: 0 }
  if (!esbuildModulePath || !existsSync(esbuildModulePath)) return { minified: 0 }
  let transform
  try { ({ transform } = await import(pathToFileURL(esbuildModulePath).href)) } catch { return { minified: 0 } }
  if (typeof transform !== 'function') return { minified: 0 }

  const excludedPackages = resolveExcludedMinifyPackages({ excludePackages, env })
  const targets = []
  if (runtimeNodeModules) {
    const scopeDir = path.join(runtimeNodeModules, '@deepseek-ai')
    let entries = []
    try { entries = readdirSync(scopeDir, { withFileTypes: true }) } catch {}
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue
      if (excludedPackages.has(entry.name)) continue
      collectMinifiableJsFiles(path.join(scopeDir, entry.name, 'lib'), targets)
    }
  }
  for (const dir of extraDirs) {
    if (!dir || !existsSync(dir)) continue
    const dirName = path.basename(dir)
    const pkgName = dirName === 'lib' ? path.basename(path.dirname(dir)) : dirName
    if (excludedPackages.has(pkgName)) continue
    try { if (lstatSync(dir).isSymbolicLink()) continue } catch { continue }
    collectMinifiableJsFiles(dir, targets)
  }

  let minified = 0
  const CONCURRENCY = 8
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, async () => {
    while (cursor < targets.length) {
      const file = targets[cursor++]
      try {
        const raw = readFileSync(file, 'utf8')
        if (raw.length < 512 || raw.startsWith(RUNTIME_ASCII_MIN_MARKER) || raw.endsWith(RUNTIME_ASCII_MIN_MARKER)) continue
        if (raw.startsWith('#!')) continue
        if (hasExternalPatchMarker(raw)) continue
        const res = await transform(raw, {
          loader: 'js',
          minifyWhitespace: true,
          minifySyntax: true,
          charset: 'ascii',
          legalComments: 'none',
        })
        const out = escapeNonAsciiToLatin1(res.code) + '\n' + RUNTIME_ASCII_MIN_MARKER
        if (out.length < raw.length && writePatchedAtomically(file, out)) minified += 1
      } catch {}
    }
  }))
  return { minified }
}

function fingerprintJsTree(dir) {
  let count = 0
  let maxMtimeMs = 0
  let totalSize = 0
  const walk = current => {
    let entries
    try { entries = readdirSync(current, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'vendor') continue
        walk(full)
      } else if (/\.(m?js|cjs|json)$/.test(entry.name)) {
        try {
          const st = statSync(full)
          count += 1
          totalSize += st.size
          if (st.mtimeMs > maxMtimeMs) maxMtimeMs = st.mtimeMs
        } catch {}
      }
    }
  }
  walk(dir)
  return `${count}:${totalSize}:${Math.floor(maxMtimeMs)}`
}

const SERVER_BUNDLE_FORMAT_VERSION = 1

// Build a runtime-cached, code-split, ASCII-Latin1 ESM bundle of tavern-plugin's
// server code into `$DSH_HOME/.cache/server-bundle-v1/`. Never mutates source
// files or adds bytes to git/CDN archives; collapses ~670 ESM modules into a
// single compact 1-byte Latin1 main chunk plus lazy dynamic-import chunks.
export async function buildTavernServerBundle({ tavernPluginDir, cacheDir, esbuildModulePath } = {}) {
  if (!tavernPluginDir || !cacheDir || !esbuildModulePath) return null
  if (!existsSync(esbuildModulePath)) return null
  const libDir = path.join(tavernPluginDir, 'lib')
  const entryFile = path.join(libDir, 'index.js')
  if (!existsSync(entryFile)) return null

  const realPluginDir = (() => { try { return realpathSync(tavernPluginDir) } catch { return path.resolve(tavernPluginDir) } })()
  const realLibDir = path.join(realPluginDir, 'lib')
  const fingerprint = `v${SERVER_BUNDLE_FORMAT_VERSION}|${realPluginDir}|${fingerprintJsTree(realLibDir)}`
  const metaFile = path.join(cacheDir, 'meta.json')
  const outEntry = path.join(cacheDir, 'index.js')
  if (existsSync(metaFile) && existsSync(outEntry)) {
    try {
      const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
      if (meta?.fingerprint === fingerprint) return outEntry
    } catch {}
  }

  let build
  try { ({ build } = await import(pathToFileURL(esbuildModulePath).href)) } catch { return null }
  if (typeof build !== 'function') return null

  const tmpDir = `${cacheDir}.tmp-${process.pid}-${Date.now()}`
  try {
    mkdirSync(tmpDir, { recursive: true })
    const realLibPrefix = realLibDir + path.sep
    const preserveMetaAndExternals = {
      name: 'dsh-tavern-server-bundle',
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /^\.\.?\// }, args => {
          const resolved = path.resolve(args.resolveDir, args.path)
          if (!resolved.startsWith(realLibPrefix)) {
            return { path: pathToFileURL(resolved).href, external: true }
          }
          return null
        })
        pluginBuild.onLoad({ filter: /\.(m?js|cjs)$/ }, async args => {
          let contents = readFileSync(args.path, 'utf8')
          if (contents.includes('import.meta.url')) {
            contents = contents.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(args.path).href))
          }
          return { contents, loader: 'js' }
        })
      },
    }

    await build({
      entryPoints: [path.join(realLibDir, 'index.js')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      minify: true,
      charset: 'ascii',
      legalComments: 'none',
      splitting: true,
      outdir: tmpDir,
      packages: 'external',
      plugins: [preserveMetaAndExternals],
    })

    for (const file of readdirSync(tmpDir)) {
      if (!file.endsWith('.js')) continue
      const full = path.join(tmpDir, file)
      const raw = readFileSync(full, 'utf8')
      const ascii = escapeNonAsciiToLatin1(raw)
      if (ascii !== raw) writeFileSync(full, ascii, 'utf8')
    }
    writeFileSync(path.join(tmpDir, 'meta.json'), JSON.stringify({ fingerprint }), 'utf8')
    mkdirSync(path.dirname(cacheDir), { recursive: true })
    rmSync(cacheDir, { recursive: true, force: true })
    renameSync(tmpDir, cacheDir)
    return outEntry
  } catch {
    rmSync(tmpDir, { recursive: true, force: true })
    return null
  }
}

export function lowMemoryNodeArgs({ env = process.env } = {}) {
  if (env.DSH_TAVERN_V8_LOW_MEM === '0') return []
  const existing = String(env.NODE_OPTIONS || '')
  const flags = []
  if (!existing.includes('--optimize-for-size')) flags.push('--optimize-for-size')
  if (!existing.includes('--max-semi-space-size')) flags.push('--max-semi-space-size=1')
  if (!existing.includes('--no-sparkplug')) flags.push('--no-sparkplug')
  if (!existing.includes('--lazy-feedback-allocation')) flags.push('--lazy-feedback-allocation')
  if (!existing.includes('--expose-gc')) flags.push('--expose-gc')
  return flags
}

// Configure OS native allocators to return freed large/small buffers to the OS
// promptly instead of retaining 100-200+ MB of freed dirty pages in process
// footprint (macOS XZone/libmalloc empty-region caches, glibc per-thread arenas).
export function lowMemoryProcessEnv({ platform = process.platform, env = process.env } = {}) {
  if (env.DSH_TAVERN_V8_LOW_MEM === '0') return {}
  if (platform === 'darwin') {
    const out = {}
    if (env.MallocSpaceEfficient === undefined) out.MallocSpaceEfficient = '1'
    return out
  }
  if (platform === 'linux') {
    const out = {}
    if (env.MALLOC_ARENA_MAX === undefined) out.MALLOC_ARENA_MAX = '2'
    if (env.MALLOC_TRIM_THRESHOLD_ === undefined) out.MALLOC_TRIM_THRESHOLD_ = '131072'
    return out
  }
  return {}
}
