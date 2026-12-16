import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { missingRuntimeDependencies } from './runtime-dependencies.mjs'

export const HOST_DEPS_STAMP = '.dsh-host-deps.json'
export const PROFILE_DEPS_STAMP = '.dsh-profile-deps.json'
const FINGERPRINT_VERSION = 1

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonical(value[key])
    }
    return out
  }
  return value
}

function dependencyFields(manifest) {
  if (!manifest || typeof manifest !== 'object') return {}
  return canonical({
    dependencies: manifest.dependencies || {},
    devDependencies: manifest.devDependencies || {},
    optionalDependencies: manifest.optionalDependencies || {},
    peerDependencies: manifest.peerDependencies || {},
    peerDependenciesMeta: manifest.peerDependenciesMeta || {},
    overrides: manifest.overrides || {},
    pnpm: manifest.pnpm || {},
    workspaces: manifest.workspaces || null,
    packageManager: manifest.packageManager || null,
  })
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

function hashDirectoryFiles(hash, root, prefix) {
  if (!existsSync(root)) return
  const entries = readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    const label = `${prefix}/${entry.name}`
    if (entry.isDirectory()) hashDirectoryFiles(hash, full, label)
    else if (entry.isFile()) {
      hash.update(`file:${label}\0`)
      hash.update(readFileSync(full))
      hash.update('\0')
    }
  }
}

export function appDependencyFingerprint(directory) {
  const root = path.resolve(directory)
  const manifest = readJson(path.join(root, 'package.json'))
  const lockfilePath = path.join(root, 'pnpm-lock.yaml')
  if (!manifest || !existsSync(lockfilePath)) return null
  const hash = createHash('sha256')
  hash.update(`app-deps:v${FINGERPRINT_VERSION}\0`)
  hash.update(JSON.stringify(dependencyFields(manifest)))
  hash.update('\0lock:')
  hash.update(readFileSync(lockfilePath))
  const workspacePath = path.join(root, 'pnpm-workspace.yaml')
  if (existsSync(workspacePath)) {
    hash.update('\0workspace:')
    hash.update(readFileSync(workspacePath))
  }
  const pluginManifest = readJson(path.join(root, 'tavern-plugin', 'package.json'))
  if (pluginManifest) {
    hash.update('\0plugin:')
    hash.update(JSON.stringify(dependencyFields(pluginManifest)))
  }
  hashDirectoryFiles(hash, path.join(root, 'patches'), 'patches')
  return hash.digest('hex')
}

export function appDependencyFingerprintFromEntries(entries) {
  if (!(entries instanceof Map)) return null
  const readEntryJson = name => {
    const bytes = entries.get(name)
    if (!bytes) return null
    try { return JSON.parse(bytes.toString('utf8')) } catch { return null }
  }
  const manifest = readEntryJson('package.json')
  const lockfile = entries.get('pnpm-lock.yaml')
  if (!manifest || !lockfile) return null
  const hash = createHash('sha256')
  hash.update(`app-deps:v${FINGERPRINT_VERSION}\0`)
  hash.update(JSON.stringify(dependencyFields(manifest)))
  hash.update('\0lock:')
  hash.update(lockfile)
  const workspace = entries.get('pnpm-workspace.yaml')
  if (workspace) {
    hash.update('\0workspace:')
    hash.update(workspace)
  }
  const pluginManifest = readEntryJson('tavern-plugin/package.json')
  if (pluginManifest) {
    hash.update('\0plugin:')
    hash.update(JSON.stringify(dependencyFields(pluginManifest)))
  }
  const patchNames = [...entries.keys()].filter(name => name.startsWith('patches/')).sort((a, b) => a.localeCompare(b))
  for (const label of patchNames) {
    hash.update(`file:${label}\0`)
    hash.update(entries.get(label))
    hash.update('\0')
  }
  return hash.digest('hex')
}

export function canReuseAppDependencies(appDir, stagingDir, { env = process.env } = {}) {
  if (env.DSH_TAVERN_FORCE_INSTALL_DEPS === '1') return { ok: false, reason: 'forced' }
  const resolvedApp = path.resolve(appDir)
  const resolvedStaging = path.resolve(stagingDir)
  const nodeModules = path.join(resolvedApp, 'node_modules')
  if (!existsSync(nodeModules) || !existsSync(path.join(nodeModules, '.modules.yaml'))) {
    return { ok: false, reason: 'missing-node-modules' }
  }
  const current = appDependencyFingerprint(resolvedApp)
  const next = appDependencyFingerprint(resolvedStaging)
  if (!current || !next || current !== next) {
    return { ok: false, reason: 'fingerprint-changed' }
  }
  let missing = []
  try { missing = missingRuntimeDependencies(resolvedApp) } catch { return { ok: false, reason: 'manifest-unreadable' } }
  if (missing.length > 0) return { ok: false, reason: 'missing-runtime-deps', missing }

  const nextManifest = readJson(path.join(resolvedStaging, 'package.json'))
  const allDeps = { ...(nextManifest?.dependencies || {}), ...(nextManifest?.devDependencies || {}) }
  for (const [name, spec] of Object.entries(allDeps)) {
    if (typeof spec !== 'string' || !spec.startsWith('link:')) continue
    const linkPath = path.join(nodeModules, ...name.split('/'))
    const targetPath = path.resolve(resolvedStaging, spec.slice('link:'.length))
    if (!existsSync(linkPath) || !existsSync(targetPath)) {
      return { ok: false, reason: 'missing-link-dep', dependency: name }
    }
  }
  return { ok: true, fingerprint: next }
}

export function pluginHostDependencyFingerprint({ pluginDirectory, overrides = {}, platform = process.platform, arch = process.arch }) {
  const manifest = readJson(path.join(path.resolve(pluginDirectory), 'package.json'))
  if (!manifest) return null
  const hash = createHash('sha256')
  hash.update(`host-deps:v${FINGERPRINT_VERSION}:${platform}:${arch}\0`)
  hash.update(JSON.stringify(dependencyFields(manifest)))
  hash.update('\0overrides:')
  hash.update(JSON.stringify(canonical(overrides)))
  return hash.digest('hex')
}

export function canReusePluginHostDependencies({ pluginDirectory, overrides = {}, env = process.env, platform = process.platform, arch = process.arch }) {
  const fingerprint = pluginHostDependencyFingerprint({ pluginDirectory, overrides, platform, arch })
  if (!fingerprint || env.DSH_TAVERN_FORCE_INSTALL_DEPS === '1') return { ok: false, fingerprint }
  const nodeModules = path.join(path.resolve(pluginDirectory), 'node_modules')
  const stamp = readJson(path.join(nodeModules, HOST_DEPS_STAMP))
  if (!stamp || stamp.fingerprint !== fingerprint) return { ok: false, fingerprint }
  for (const name of Object.keys(overrides)) {
    if (!existsSync(path.join(nodeModules, ...name.split('/'), 'package.json'))) return { ok: false, fingerprint }
  }
  const manifest = readJson(path.join(path.resolve(pluginDirectory), 'package.json'))
  const require = createRequire(path.join(path.resolve(pluginDirectory), 'package.json'))
  for (const name of Object.keys(manifest?.dependencies || {}).filter(item => !item.startsWith('@deepseek-ai/'))) {
    try { require.resolve(name) } catch (error) {
      if (error && (error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED' || error.code === 'ERR_REQUIRE_ESM')) continue
      return { ok: false, fingerprint }
    }
  }
  return { ok: true, fingerprint }
}

export function writePluginHostDependencyStamp(pluginDirectory, fingerprint) {
  if (!fingerprint) return
  const nodeModules = path.join(path.resolve(pluginDirectory), 'node_modules')
  if (!existsSync(nodeModules)) return
  writeFileSync(path.join(nodeModules, HOST_DEPS_STAMP), JSON.stringify({ version: FINGERPRINT_VERSION, fingerprint, updatedAt: new Date().toISOString() }) + '\n')
}

function normalizeProfileLinkSpecs(manifest, profileDir) {
  if (!profileDir || !manifest || typeof manifest !== 'object') return manifest
  const normalizeMap = (table) => {
    if (!table || typeof table !== 'object') return table
    const out = {}
    for (const [key, value] of Object.entries(table)) {
      if (typeof value === 'string' && value.startsWith('link:')) {
        const resolved = path.resolve(profileDir, value.slice('link:'.length))
        try {
          out[key] = `link:${realpathSync(resolved).replaceAll('\\', '/')}`
        } catch {
          out[key] = value
        }
      } else {
        out[key] = value
      }
    }
    return out
  }
  return {
    ...manifest,
    ...(manifest.dependencies ? { dependencies: normalizeMap(manifest.dependencies) } : {}),
    ...(manifest.devDependencies ? { devDependencies: normalizeMap(manifest.devDependencies) } : {}),
    ...(manifest.optionalDependencies ? { optionalDependencies: normalizeMap(manifest.optionalDependencies) } : {}),
    ...(manifest.overrides ? { overrides: normalizeMap(manifest.overrides) } : {}),
  }
}

export function profileDependencyFingerprint({ manifest, workspaceText = '', profileDir, platform = process.platform, arch = process.arch }) {
  if (!manifest || typeof manifest !== 'object') return null
  const normalizedManifest = normalizeProfileLinkSpecs(manifest, profileDir)
  const hash = createHash('sha256')
  hash.update(`profile-deps:v${FINGERPRINT_VERSION}:${platform}:${arch}\0`)
  hash.update(JSON.stringify(dependencyFields(normalizedManifest)))
  hash.update('\0workspace:')
  hash.update(String(workspaceText || ''))
  if (profileDir) {
    hashDirectoryFiles(hash, path.join(path.resolve(profileDir), 'patches'), 'patches')
    for (const [name, spec] of Object.entries(normalizedManifest.dependencies || {}).sort(([a], [b]) => a.localeCompare(b))) {
      if (typeof spec !== 'string' || !spec.startsWith('link:')) continue
      const linkedRoot = path.resolve(profileDir, spec.slice('link:'.length))
      const linkedManifest = readJson(path.join(linkedRoot, 'package.json'))
      if (linkedManifest) {
        hash.update(`\0link:${name}:`)
        hash.update(JSON.stringify(dependencyFields(linkedManifest)))
      }
    }
  }
  return hash.digest('hex')
}

export function canReuseProfileDependencies({ profileDir, manifest, workspaceText = '', env = process.env, platform = process.platform, arch = process.arch }) {
  const fingerprint = profileDependencyFingerprint({ manifest, workspaceText, profileDir, platform, arch })
  if (!fingerprint || env.DSH_TAVERN_FORCE_INSTALL_DEPS === '1') return { ok: false, fingerprint }
  const resolvedProfile = path.resolve(profileDir)
  const nodeModules = path.join(resolvedProfile, 'node_modules')
  if (!existsSync(nodeModules) || !existsSync(path.join(nodeModules, '.modules.yaml'))) {
    return { ok: false, fingerprint }
  }
  const stamp = readJson(path.join(nodeModules, PROFILE_DEPS_STAMP))
  if (!stamp || stamp.fingerprint !== fingerprint) return { ok: false, fingerprint }
  for (const name of Object.keys(manifest?.dependencies || {})) {
    if (!existsSync(path.join(nodeModules, ...name.split('/'), 'package.json'))) {
      return { ok: false, fingerprint }
    }
  }
  return { ok: true, fingerprint }
}

export function writeProfileDependencyStamp(profileDir, fingerprint) {
  if (!fingerprint) return
  const nodeModules = path.join(path.resolve(profileDir), 'node_modules')
  if (!existsSync(nodeModules)) return
  writeFileSync(path.join(nodeModules, PROFILE_DEPS_STAMP), JSON.stringify({ version: FINGERPRINT_VERSION, fingerprint, updatedAt: new Date().toISOString() }) + '\n')
}
