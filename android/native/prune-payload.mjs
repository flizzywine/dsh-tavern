#!/usr/bin/env node
// Android APK 载荷纯冗余裁剪工具（仅依赖 Node 内置模块）。
// 用法：
//   node android/native/prune-payload.mjs --stage <stageDir>
//   node android/native/prune-payload.mjs --runtime-only <runtimeNodeModules>
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const NON_RUNTIME_EXPORT_KEYS = new Set(['types', 'typings', 'source', '@zod/source', 'development'])
const PRUNABLE_DIR_NAMES = new Set([
  'tests',
  'test',
  '__tests__',
  'benchmarks',
  'benchmark',
  'examples',
  'example',
  'docs',
  'doc',
])
const LICENSE_FILE_RE = /^(?:licen[cs]es?|notices?|copying|third[-_]?party[-_]?notices?)(?:\.[^/]+)?$/i
const DOC_FILE_RE = /^(?:readme|changelog|history|contributing|security|code_of_conduct|authors)(?:\.[^/]+)?$/i
const MAP_FILE_RE = /\.map$/i
const DTS_FILE_RE = /\.d\.(?:ts|mts|cts)$/i
const TS_SRC_FILE_RE = /\.(?:tsx?|mts|cts)$/i
const JS_RUNTIME_FILE_RE = /\.(?:js|mjs|cjs)$/i
const RUNTIME_CODE_FILE_RE = /\.(?:js|mjs|cjs|wasm|node)$/i
const PROTECTED_ASSET_MD_RE = /^(?:detail|skill)(?:\.[^/]+)?\.md$/i

function normalizeRel(raw) {
  if (typeof raw !== 'string') return ''
  let clean = raw.replace(/\\/g, '/').trim()
  while (clean.startsWith('./')) clean = clean.slice(2)
  clean = clean.replace(/^\/+/, '').replace(/\/+$/, '')
  return clean
}

function collectExportPaths(value, exactSet, prefixSet) {
  if (typeof value === 'string') {
    const clean = normalizeRel(value)
    if (!clean || clean.startsWith('..')) return
    const starIdx = clean.indexOf('*')
    if (starIdx >= 0) {
      const prefix = clean.slice(0, starIdx).replace(/\/+$/, '')
      if (prefix) prefixSet.add(prefix)
    } else {
      exactSet.add(clean)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectExportPaths(item, exactSet, prefixSet)
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      if (NON_RUNTIME_EXPORT_KEYS.has(key)) continue
      collectExportPaths(nested, exactSet, prefixSet)
    }
  }
}

function collectProtectedRelPaths(manifest) {
  const exact = new Set()
  const prefixes = new Set()
  if (!manifest || typeof manifest !== 'object') return { exact, prefixes }
  for (const field of ['main', 'module']) {
    if (typeof manifest[field] === 'string') collectExportPaths(manifest[field], exact, prefixes)
  }
  if (manifest.browser !== undefined) {
    if (typeof manifest.browser === 'string') {
      collectExportPaths(manifest.browser, exact, prefixes)
    } else if (manifest.browser && typeof manifest.browser === 'object') {
      for (const [k, v] of Object.entries(manifest.browser)) {
        if (k.startsWith('./') || k.includes('/')) collectExportPaths(k, exact, prefixes)
        if (typeof v === 'string') collectExportPaths(v, exact, prefixes)
      }
    }
  }
  if (manifest.bin !== undefined) collectExportPaths(manifest.bin, exact, prefixes)
  if (manifest.exports !== undefined) collectExportPaths(manifest.exports, exact, prefixes)
  return { exact, prefixes }
}

function isProtectedPath(relPosix, protectedPaths) {
  if (!relPosix) return false
  if (protectedPaths.exact.has(relPosix)) return true
  for (const prefix of protectedPaths.prefixes) {
    if (relPosix === prefix || relPosix.startsWith(`${prefix}/`)) return true
  }
  return false
}

function hasProtectedDescendant(dirRelPosix, protectedPaths) {
  if (!dirRelPosix) return protectedPaths.exact.size > 0 || protectedPaths.prefixes.size > 0
  const dirPrefix = `${dirRelPosix}/`
  for (const p of protectedPaths.exact) {
    if (p === dirRelPosix || p.startsWith(dirPrefix)) return true
  }
  for (const prefix of protectedPaths.prefixes) {
    if (prefix === dirRelPosix || prefix.startsWith(dirPrefix) || dirRelPosix.startsWith(`${prefix}/`)) return true
  }
  return false
}

function hasCompiledJs(pkgDir, protectedPaths) {
  for (const p of protectedPaths.exact) {
    if (JS_RUNTIME_FILE_RE.test(p)) return true
  }
  const stack = [pkgDir]
  while (stack.length > 0) {
    const cur = stack.pop()
    let entries
    try {
      entries = readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue
        stack.push(path.join(cur, entry.name))
      } else if (entry.isFile() && JS_RUNTIME_FILE_RE.test(entry.name)) {
        return true
      }
    }
  }
  return false
}

function measureAndRemoveTree(target) {
  let files = 0
  let bytes = 0
  const walk = cur => {
    let st
    try {
      st = lstatSync(cur)
    } catch {
      return
    }
    if (st.isSymbolicLink()) {
      files += 1
      return
    }
    if (st.isDirectory()) {
      let entries = []
      try {
        entries = readdirSync(cur)
      } catch {}
      for (const name of entries) walk(path.join(cur, name))
      return
    }
    if (st.isFile()) {
      files += 1
      bytes += st.size
    }
  }
  walk(target)
  rmSync(target, { recursive: true, force: true })
  return { files, bytes }
}

function shouldRemovePackageFile(fileName, relPosix, protectedPaths, pkgHasJs) {
  if (fileName === 'package.json') return false
  if (LICENSE_FILE_RE.test(fileName)) return false
  if (isProtectedPath(relPosix, protectedPaths)) return false
  if (MAP_FILE_RE.test(fileName) || DTS_FILE_RE.test(fileName)) return true
  // 仅清理包根目录的标准说明文档，保留子目录中的 SKILL.md、DETAIL.md、提示词模板等运行期文本资产。
  if (!relPosix.includes('/') && DOC_FILE_RE.test(fileName)) return true
  if (TS_SRC_FILE_RE.test(fileName) && pkgHasJs) return true
  return false
}

function treeContainsProtectedContent(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) return true
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') return true
      if (treeContainsProtectedContent(path.join(dir, entry.name))) return true
    } else if (entry.isFile()) {
      if (
        RUNTIME_CODE_FILE_RE.test(entry.name) ||
        LICENSE_FILE_RE.test(entry.name) ||
        PROTECTED_ASSET_MD_RE.test(entry.name)
      ) {
        return true
      }
    }
  }
  return false
}

function prunePackageDir(pkgDir, nestedNodeModulesQueue) {
  let manifest = null
  try {
    manifest = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
  } catch {
    return { removedFiles: 0, removedBytes: 0 }
  }
  const protectedPaths = collectProtectedRelPaths(manifest)
  const pkgHasJs = hasCompiledJs(pkgDir, protectedPaths)
  let removedFiles = 0
  let removedBytes = 0

  const walk = (curDir, relDir) => {
    let entries
    try {
      entries = readdirSync(curDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const fullPath = path.join(curDir, entry.name)
      const relPosix = relDir ? `${relDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') {
          nestedNodeModulesQueue.push(fullPath)
          continue
        }
        // 仅允许整删包根目录下的纯文档/测试目录；严禁误删 dist/doc、browser/dist/doc 等嵌套运行期目录。
        if (
          relDir === '' &&
          PRUNABLE_DIR_NAMES.has(entry.name.toLowerCase()) &&
          !hasProtectedDescendant(relPosix, protectedPaths) &&
          !treeContainsProtectedContent(fullPath)
        ) {
          const res = measureAndRemoveTree(fullPath)
          removedFiles += res.files
          removedBytes += res.bytes
          continue
        }
        walk(fullPath, relPosix)
        // 删除清空的子目录（不删包根目录本身）。
        try {
          if (readdirSync(fullPath).length === 0) {
            rmSync(fullPath, { recursive: true, force: true })
          }
        } catch {}
      } else if (entry.isFile()) {
        if (shouldRemovePackageFile(entry.name, relPosix, protectedPaths, pkgHasJs)) {
          try {
            const st = lstatSync(fullPath)
            unlinkSync(fullPath)
            removedFiles += 1
            removedBytes += st.size
          } catch {}
        }
      }
    }
  }

  walk(pkgDir, '')
  return { removedFiles, removedBytes }
}

/**
 * 裁剪一个或多个 node_modules 树中的非运行期文件（*.map、*.d.ts、文档、测试、已有 JS 包中的 .ts 源码）。
 * 遇到符号链接一律跳过，绝不穿透。
 */
export function pruneNodeModules(roots = []) {
  const queue = []
  const visitedNm = new Set()
  const visitedPkg = new Set()
  for (const root of roots) {
    if (root && existsSync(root)) queue.push(path.resolve(root))
  }

  let removedFiles = 0
  let removedBytes = 0
  let packagesScanned = 0

  while (queue.length > 0) {
    const nmDir = queue.shift()
    if (visitedNm.has(nmDir)) continue
    let nmStat
    try {
      nmStat = lstatSync(nmDir)
    } catch {
      continue
    }
    if (nmStat.isSymbolicLink() || !nmStat.isDirectory()) continue
    visitedNm.add(nmDir)

    let entries
    try {
      entries = readdirSync(nmDir, { withFileTypes: true })
    } catch {
      continue
    }
    const candidates = []
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const full = path.join(nmDir, entry.name)
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('@')) {
        let subEntries = []
        try {
          subEntries = readdirSync(full, { withFileTypes: true })
        } catch {
          continue
        }
        for (const sub of subEntries) {
          if (sub.name.startsWith('.') || sub.isSymbolicLink() || !sub.isDirectory()) continue
          candidates.push(path.join(full, sub.name))
        }
      } else {
        candidates.push(full)
      }
    }

    for (const pkgDir of candidates) {
      if (visitedPkg.has(pkgDir)) continue
      const manifestPath = path.join(pkgDir, 'package.json')
      let manifestStat
      try {
        manifestStat = lstatSync(manifestPath)
      } catch {
        continue
      }
      if (!manifestStat.isFile()) continue
      visitedPkg.add(pkgDir)
      packagesScanned += 1
      const res = prunePackageDir(pkgDir, queue)
      removedFiles += res.removedFiles
      removedBytes += res.removedBytes
    }
  }

  return { removedFiles, removedBytes, packagesScanned }
}

/**
 * 仅清理 srcDir/tavern-plugin 下（跳过 node_modules 与符号链接）的 *.map、*.d.ts、*.d.mts、*.d.cts。
 * 保留所有 .js/.cjs/.mjs/.json（运行期直接引用了 src/client/*.cjs 与 dsh-presentation-protocol/src/*）。
 */
export function pruneSrcDevFiles(srcDir) {
  const root = path.join(srcDir, 'tavern-plugin')
  if (!existsSync(root)) return { removedFiles: 0, removedBytes: 0 }
  let removedFiles = 0
  let removedBytes = 0

  const walk = dir => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue
        walk(full)
      } else if (entry.isFile() && (MAP_FILE_RE.test(entry.name) || DTS_FILE_RE.test(entry.name))) {
        try {
          const st = lstatSync(full)
          unlinkSync(full)
          removedFiles += 1
          removedBytes += st.size
        } catch {}
      }
    }
  }

  walk(root)
  return { removedFiles, removedBytes }
}

function verifyFontFile(filePath, expectedBytes, expectedSha) {
  try {
    const st = lstatSync(filePath)
    if (!st.isFile() || st.size !== expectedBytes) return null
    const bytes = readFileSync(filePath)
    if (bytes.length !== expectedBytes) return null
    const actualSha = createHash('sha256').update(bytes).digest('hex')
    return actualSha === expectedSha ? bytes : null
  } catch {
    return null
  }
}

function writeFileAtomicSync(target, bytes, mode = 0o600) {
  const tmp = `${target}.prune-tmp-${process.pid}-${Date.now()}`
  let fd = -1
  try {
    fd = openSync(tmp, 'wx', mode)
    writeSync(fd, bytes)
    closeSync(fd)
    fd = -1
    renameSync(tmp, target)
    try {
      chmodSync(target, mode)
    } catch {}
  } catch (error) {
    if (fd >= 0) {
      try {
        closeSync(fd)
      } catch {}
    }
    try {
      unlinkSync(tmp)
    } catch {}
    throw error
  }
}

/**
 * 消除 dsh-dream-skin/fonts 与 profile-data/tavern/data/cache/fonts 之间的重复字体二进制。
 * 只有确认 cache/fonts/<sha256> 完整校验通过后，才会删除源码侧对应的二进制字体文件；
 * 保留所有 LICENSE.txt / README.md / index.json。
 */
export function pruneBundledDuplicateFonts(stageDir) {
  const catalogPath = path.join(stageDir, 'src', 'tavern-plugin', 'packages', 'dsh-dream-skin', 'lib', 'font-catalog.json')
  if (!existsSync(catalogPath)) return { verified: 0, adopted: 0, removedFiles: 0, removedBytes: 0 }
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
  const cacheDir = path.join(stageDir, 'home', '.dsh-tavern', 'profile-data', 'tavern', 'data', 'cache', 'fonts')
  const srcFontsDir = path.join(stageDir, 'src', 'tavern-plugin', 'packages', 'dsh-dream-skin', 'fonts')

  let verified = 0
  let adopted = 0
  let removedFiles = 0
  let removedBytes = 0

  for (const family of catalog.families || []) {
    for (const face of family.files || []) {
      const cacheFile = path.join(cacheDir, face.sha256)
      const srcFile = path.join(srcFontsDir, family.id, face.file)
      let ok = Boolean(verifyFontFile(cacheFile, face.bytes, face.sha256))
      if (!ok) {
        const srcBytes = verifyFontFile(srcFile, face.bytes, face.sha256)
        if (srcBytes) {
          mkdirSync(cacheDir, { recursive: true })
          writeFileAtomicSync(cacheFile, srcBytes, 0o600)
          ok = Boolean(verifyFontFile(cacheFile, face.bytes, face.sha256))
          if (ok) adopted += 1
        }
      }
      if (!ok) continue
      verified += 1
      try {
        const st = lstatSync(srcFile)
        if (st.isFile() && st.size === face.bytes) {
          unlinkSync(srcFile)
          removedFiles += 1
          removedBytes += st.size
        }
      } catch {}
    }
  }

  return { verified, adopted, removedFiles, removedBytes }
}

function readPackageManifest(pkgDir) {
  try {
    return JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

function readPackageIdentity(pkgDir) {
  const manifest = readPackageManifest(pkgDir)
  if (typeof manifest?.name === 'string' && manifest.name && typeof manifest?.version === 'string' && manifest.version) {
    return `${manifest.name}@${manifest.version}`
  }
  return null
}

function packageExistsInNodeModules(nmDir, pkgName) {
  if (!pkgName || typeof pkgName !== 'string') return false
  const target = path.join(nmDir, ...pkgName.split('/'))
  try {
    lstatSync(target)
    return true
  } catch {
    return false
  }
}

function hasUnreachablePluginDeps(pkgDir, canonicalDir, pluginNm, rootNm) {
  const manifest = readPackageManifest(pkgDir)
  if (!manifest) return false
  const declaredDeps = new Set([
    ...Object.keys(manifest.dependencies || {}),
    ...Object.keys(manifest.optionalDependencies || {}),
    ...Object.keys(manifest.peerDependencies || {}),
  ])
  const canonicalNestedNm = path.join(canonicalDir, 'node_modules')
  for (const depName of declaredDeps) {
    if (!packageExistsInNodeModules(pluginNm, depName)) continue
    if (packageExistsInNodeModules(rootNm, depName)) continue
    if (packageExistsInNodeModules(canonicalNestedNm, depName)) continue
    return true
  }
  return false
}

function collectTopLevelRealPackages(nodeModulesDir) {
  const out = []
  let entries
  try {
    entries = readdirSync(nodeModulesDir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink() || !entry.isDirectory()) continue
    const full = path.join(nodeModulesDir, entry.name)
    if (entry.name.startsWith('@')) {
      let subEntries = []
      try {
        subEntries = readdirSync(full, { withFileTypes: true })
      } catch {
        continue
      }
      for (const sub of subEntries) {
        if (sub.name.startsWith('.') || sub.isSymbolicLink() || !sub.isDirectory()) continue
        out.push(path.join(full, sub.name))
      }
    } else {
      out.push(full)
    }
  }
  return out
}

function dirSizeBytes(dir) {
  let bytes = 0
  const stack = [dir]
  while (stack.length > 0) {
    const cur = stack.pop()
    let entries = []
    try {
      entries = readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = path.join(cur, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) {
        try {
          bytes += statSync(full).size
        } catch {}
      }
    }
  }
  return bytes
}

function replaceDirWithRelativeSymlink(targetDir, canonicalDir) {
  const parent = path.dirname(targetDir)
  const backup = `${targetDir}.dedupe-bak-${process.pid}`
  const linkTarget = path.relative(parent, canonicalDir)
  rmSync(backup, { recursive: true, force: true })
  renameSync(targetDir, backup)
  try {
    symlinkSync(linkTarget, targetDir, 'dir')
  } catch (error) {
    try {
      renameSync(backup, targetDir)
    } catch {}
    throw error
  }
  try {
    rmSync(backup, { recursive: true, force: true })
  } catch {}
}

/**
 * 仅在 srcDir 内部去重：将 src/tavern-plugin/node_modules 中与 src/node_modules 完全同 name@version
 * 的真实目录替换为相对软链接，严禁跨出 src/ 链接到 runtimes/。
 */
export function deduplicateSrcNodeModules(srcDir) {
  const rootNm = path.join(srcDir, 'node_modules')
  const pluginNm = path.join(srcDir, 'tavern-plugin', 'node_modules')
  if (!existsSync(rootNm) || !existsSync(pluginNm)) return { deduplicated: 0, savedBytes: 0 }

  const canonicalById = new Map()
  for (const dir of collectTopLevelRealPackages(rootNm)) {
    const id = readPackageIdentity(dir)
    if (id && !canonicalById.has(id)) canonicalById.set(id, dir)
  }

  let deduplicated = 0
  let savedBytes = 0
  for (const dir of collectTopLevelRealPackages(pluginNm)) {
    const id = readPackageIdentity(dir)
    if (!id) continue
    const canonical = canonicalById.get(id)
    if (!canonical || canonical === dir) continue
    if (hasUnreachablePluginDeps(dir, canonical, pluginNm, rootNm)) continue
    const bytes = dirSizeBytes(dir)
    try {
      replaceDirWithRelativeSymlink(dir, canonical)
      deduplicated += 1
      savedBytes += bytes
    } catch {}
  }

  return { deduplicated, savedBytes }
}

/**
 * 裁剪后冒烟校验：扫描全部真实 yaml 包（含顶层与嵌套 node_modules，跳过符号链接），
 * 验证 dist/doc/directives.js 等关键模块存在且实际 require + parse 可正常执行。
 */
export function verifyPrunedNodeModules(roots = []) {
  const queue = []
  const visitedNm = new Set()
  const visitedPkg = new Set()
  for (const root of roots) {
    if (root && existsSync(root)) queue.push(path.resolve(root))
  }

  let yamlChecked = 0
  while (queue.length > 0) {
    const nmDir = queue.shift()
    if (visitedNm.has(nmDir)) continue
    let nmStat
    try {
      nmStat = lstatSync(nmDir)
    } catch {
      continue
    }
    if (nmStat.isSymbolicLink() || !nmStat.isDirectory()) continue
    visitedNm.add(nmDir)

    let entries
    try {
      entries = readdirSync(nmDir, { withFileTypes: true })
    } catch {
      continue
    }
    const candidates = []
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || !entry.isDirectory()) continue
      const full = path.join(nmDir, entry.name)
      if (entry.name.startsWith('@')) {
        let subEntries = []
        try {
          subEntries = readdirSync(full, { withFileTypes: true })
        } catch {
          continue
        }
        for (const sub of subEntries) {
          if (sub.name.startsWith('.') || sub.isSymbolicLink() || !sub.isDirectory()) continue
          candidates.push(path.join(full, sub.name))
        }
      } else {
        candidates.push(full)
      }
    }

    for (const pkgDir of candidates) {
      if (visitedPkg.has(pkgDir)) continue
      const manifestPath = path.join(pkgDir, 'package.json')
      let manifestStat
      try {
        manifestStat = lstatSync(manifestPath)
      } catch {
        continue
      }
      if (!manifestStat.isFile()) continue
      visitedPkg.add(pkgDir)

      const nestedNm = path.join(pkgDir, 'node_modules')
      if (existsSync(nestedNm)) queue.push(nestedNm)

      const manifest = readPackageManifest(pkgDir)
      if (manifest?.name !== 'yaml') continue

      const composerPath = path.join(pkgDir, 'dist', 'compose', 'composer.js')
      const directivesPath = path.join(pkgDir, 'dist', 'doc', 'directives.js')
      if (existsSync(composerPath) && !existsSync(directivesPath)) {
        throw new Error(`裁剪后 yaml 关键文件缺失：${directivesPath}（请检查目录裁剪规则）`)
      }

      try {
        const req = createRequire(manifestPath)
        const mod = req(pkgDir)
        const parsed = mod?.parse?.('ok: 1')
        if (!parsed || parsed.ok !== 1) {
          throw new Error(`parse('ok: 1') 返回异常：${JSON.stringify(parsed)}`)
        }
      } catch (error) {
        throw new Error(`裁剪后 yaml 加载校验失败（${pkgDir}）：${error?.message || error}`)
      }
      yamlChecked += 1
    }
  }

  return { yamlChecked }
}

const formatMb = bytes => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

function main(argv) {
  const mode = argv[0]
  const target = argv[1]
  if (mode === '--stage' && target) {
    const stageDir = path.resolve(target)
    const srcDir = path.join(stageDir, 'src')
    const fonts = pruneBundledDuplicateFonts(stageDir)
    const dedupe = deduplicateSrcNodeModules(srcDir)
    const nmRoots = [
      path.join(stageDir, 'home', '.dsh-tavern', 'runtime', 'lib', 'node_modules'),
      path.join(stageDir, 'home', '.dsh-tavern', 'profiles', 'tavern', 'node_modules'),
      path.join(srcDir, 'node_modules'),
      path.join(srcDir, 'tavern-plugin', 'node_modules'),
      path.join(stageDir, 'agy-link', 'node_modules'),
    ].filter(dir => existsSync(dir))
    const nm = pruneNodeModules(nmRoots)
    verifyPrunedNodeModules(nmRoots)
    const srcDev = pruneSrcDevFiles(srcDir)
    console.log(
      `载荷裁剪完成：字体去重 ${fonts.removedFiles} 个（补种 ${fonts.adopted}，-${formatMb(fonts.removedBytes)}）；` +
        `src 去重 ${dedupe.deduplicated} 包（-${formatMb(dedupe.savedBytes)}）；` +
        `node_modules 裁剪 ${nm.removedFiles} 文件/${nm.packagesScanned} 包（-${formatMb(nm.removedBytes)}）；` +
        `src 开发文件 ${srcDev.removedFiles} 个（-${formatMb(srcDev.removedBytes)}）`
    )
    return
  }
  if (mode === '--runtime-only' && target) {
    const nmDir = path.resolve(target)
    const nm = pruneNodeModules([nmDir])
    verifyPrunedNodeModules([nmDir])
    console.log(
      `运行时裁剪完成：node_modules 裁剪 ${nm.removedFiles} 文件/${nm.packagesScanned} 包（-${formatMb(nm.removedBytes)}）`
    )
    return
  }
  console.error('用法：node android/native/prune-payload.mjs --stage <stageDir> | --runtime-only <runtimeNodeModules>')
  process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
}
