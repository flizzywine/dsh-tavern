import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, watch } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, writeFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseDocument, YAMLSeq } from 'yaml'
import { castManifestPath } from './cast-assets.js'
import { pluginManifestProblem } from './plugin-manifest.js'

// Entries Tavern writes for folders in <data>/plugins. Every other patch entry belongs to the user.
const ID_PREFIX = 'tavern-user-plugin-'
const MEMORY_BOOK_NAME = 'dsh-tavern-memory-book'
const IMAGE_PLUGIN_NAME = 'dsh-tavern-image'
const LEGACY_IMAGE_PLUGIN_NAME = 'dsh-tavern-comfy'
// Loaded in place of the plugin's own entry, beside its package.json so its browser half is still found.
export const GUARD_FILE = '.tavern-entry.mjs'
// The guard records whether the plugin loaded, so the settings list can say why one is missing.
export const STATUS_FILE = '.tavern-status.json'
// A folder carrying this marker is kept in place but left out of the patch, so DSH unloads it.
export const DISABLED_FILE = '.tavern-disabled'
// Written when a plugin folder is replaced: DSH keeps running the old module until it restarts.
export const RESTART_FILE = '.tavern-restart.json'

// Process-local identities recorded by guards, never inferred from the current patch.
const RUNNING_USER_PLUGINS_KEY = Symbol.for('dsh-tavern.runningUserPlugins')
export const runningUserPlugins = (globalThis[RUNNING_USER_PLUGINS_KEY] ??= new Map())

export function registerRunningUserPlugin(name, identity) {
  runningUserPlugins.set(name, identity)
  return () => { if (runningUserPlugins.get(name) === identity) runningUserPlugins.delete(name) }
}

/** A failed import or apply stays isolated in the guard's child Cordis scope. */
export function guardSource({ folder, name, main, sha256 = '', bound = false, origin = 'global', cardIds = [] }) {
  const label = JSON.stringify('[Tavern 插件] plugins/' + folder)
  return `// Tavern 自动生成，请勿修改：插件加载或启动出错时只记日志，不影响 DSH 启动。
import { rmSync, writeFileSync } from 'node:fs'
import { registerRunningUserPlugin } from ${JSON.stringify(import.meta.url)}
const record = status => { try { writeFileSync(new URL(${JSON.stringify('./' + STATUS_FILE)}, import.meta.url), JSON.stringify({ ...status, at: new Date().toISOString() })) } catch {} }
const clearRestart = () => { try { rmSync(new URL(${JSON.stringify('./' + RESTART_FILE)}, import.meta.url), { force: true }) } catch {} }
const report = (stage, error) => {
  console.warn(${label} + ' ' + stage + '失败：' + (error && error.stack || error))
  record({ ok: false, stage, message: String(error && error.message || error).slice(0, 500) })
}
export const name = ${JSON.stringify(name)}
export async function apply(ctx, config) {
  let disposed = false
  let child, release
  const mount = async () => {
    let plugin = null
    try {
      const mod = await import(new URL(${JSON.stringify(main)}, import.meta.url).href)
      const value = typeof mod.apply === 'function' ? mod : mod.default
      plugin = typeof value === 'function' ? { apply: value } : value && typeof value.apply === 'function' ? value : null
      if (!plugin) report('加载', new Error('入口没有导出 apply 函数'))
    } catch (error) { report('加载', error); return }
    if (!plugin || disposed) return
    const runtimeName = typeof plugin.name === 'string' && plugin.name ? plugin.name : name
    try {
      // Cordis owns registrations/effects in this child scope and unwinds them
      // on failure. The guard remains alive so one broken plugin cannot stop DSH.
      release = registerRunningUserPlugin(${JSON.stringify(name)}, { folder: ${JSON.stringify(folder)}, sha256: ${JSON.stringify(sha256)}, bound: ${JSON.stringify(bound)}, origin: ${JSON.stringify(origin)}, cardIds: ${JSON.stringify(cardIds)}, runtimeName })
      ctx.effect?.(() => release)
      child = ctx.plugin({ name: runtimeName, inject: plugin.inject, apply: childContext => plugin.apply(childContext, config) })
      await child.await()
      if (disposed) return
      record({ ok: true })
      clearRestart()
    } catch (error) {
      release?.()
      if (child) await child.dispose()
      if (!disposed) report('启动', error)
    }
  }
  const appReady = ctx.get?.('appReady')
  if (process.env.DSH_TAVERN_EAGER_USER_PLUGINS !== '1' && appReady && typeof appReady.onReady === 'function') {
    let readyNow = false
    let timer = null
    const unsub = appReady.onReady(() => {
      if (disposed) return
      if (readyNow === false) {
        readyNow = 'callback'
        timer = setTimeout(() => { if (!disposed) void mount() }, 50)
        timer.unref?.()
      }
    })
    if (readyNow === false) {
      ctx.effect?.(() => () => {
        disposed = true
        unsub?.()
        if (timer) clearTimeout(timer)
      })
      return
    }
    // Already ready (hot reload or runtime install): cancel the deferred timer and mount eagerly.
    if (timer) { clearTimeout(timer); timer = null }
  }
  ctx.effect?.(() => () => { disposed = true })
  await mount()
}
`
}

// The profile Tavern actually runs in. Usually profiles/tavern, but dsh-go stacks Tavern onto its
// own web profile, and an older desktop install had it directly in profiles/desktop. Ask the manifest
// instead of guessing from the host name: a patch written to a profile none of whose bundles includes
// Tavern never loads, and the plugin looks installed while doing nothing.
function profileRunningTavern(profiles, read = readFileSync) {
  for (const name of ['tavern', 'web', 'desktop']) {
    const dir = path.join(profiles, name)
    let manifest
    try {
      manifest = JSON.parse(read(path.join(dir, 'package.json'), 'utf8'))
    } catch {
      continue
    }
    const bundles = manifest?.dsh?.profile?.bundles
    if (Array.isArray(bundles) && bundles.includes('dsh-tavern-plugin')) return dir
  }
  return null
}

export function userPluginPaths(dataRoot, dshHome = path.resolve(dataRoot, '../../..'), host = process.env.DSH_TAVERN_RUNTIME_HOST || (process.versions.electron ? 'desktop' : 'cli')) {
  const profiles = path.join(path.resolve(dshHome), 'profiles')
  // Tavern runs from profiles/tavern; the desktop app reaches it through a profiles/desktop link.
  // When the desktop app is back on the original DSH (a real profiles/desktop) and Tavern runs on
  // its own, writing to desktop would load Tavern plugins into the original DSH instead. Only an
  // older desktop install with Tavern directly in profiles/desktop has no tavern profile.
  const tavern = path.join(profiles, 'tavern')
  const profile = profileRunningTavern(profiles) ?? (host !== 'desktop' || existsSync(path.join(tavern, 'package.json')) ? tavern : path.join(profiles, 'desktop'))
  return { plugins: path.join(path.resolve(dataRoot), 'plugins'), profile }
}

function hostEntry(pkg) {
  const main = typeof pkg.exports === 'string' ? pkg.exports
    : typeof pkg.exports?.['.'] === 'string' ? pkg.exports['.']
      : typeof pkg.exports?.['.']?.import === 'string' ? pkg.exports['.'].import
        : typeof pkg.exports?.['.']?.default === 'string' ? pkg.exports['.'].default
        : typeof pkg.main === 'string' ? pkg.main : ''
  return main
}

const unreadableBindingNotice = cardPath => '[Tavern 插件] 人物卡素材清单无法读取，已跳过这张卡的插件绑定：' + cardPath

// Card storage, not installed-folder markers, defines the binding set.
export async function readEnabledBindings({ dataRoot, cardPaths, onUnreadable = cardPath => console.warn(unreadableBindingNotice(cardPath)) }) {
  const bindings = new Map()
  const castRoot = path.join(path.resolve(dataRoot), 'cast-assets')
  let presentDirs = null
  try {
    const names = await readdir(castRoot)
    if (names.length === 0) return bindings
    presentDirs = new Set(names)
  } catch (error) {
    if (error?.code === 'ENOENT') return bindings
  }
  const paths = await cardPaths()
  const candidates = []
  for (const cardPath of paths) {
    const file = castManifestPath(dataRoot, cardPath)
    if (presentDirs && !presentDirs.has(path.basename(path.dirname(file)))) continue
    candidates.push({ cardPath, file })
  }
  if (candidates.length === 0) return bindings
  const entries = await Promise.all(candidates.map(async ({ cardPath, file }) => {
    try {
      const manifest = JSON.parse(await readFile(file, 'utf8'))
      const plugins = manifest.plugins === undefined ? [] : manifest.plugins
      if (!Array.isArray(plugins) || plugins.some(plugin => !plugin || typeof plugin.name !== 'string' || typeof plugin.sha256 !== 'string')) {
        throw new Error('invalid plugin bindings')
      }
      return { cardPath, plugins: plugins.filter(plugin => plugin.enabled === true).map(plugin => ({ name: plugin.name, sha256: plugin.sha256 })) }
    } catch (error) {
      if (error?.code !== 'ENOENT') return { cardPath, unreadable: true }
      return null
    }
  }))
  for (const item of entries) {
    if (!item) continue
    if (item.unreadable) {
      onUnreadable(item.cardPath)
      continue
    }
    for (const plugin of item.plugins) {
      if (!bindings.has(plugin.name)) bindings.set(plugin.name, new Map())
      const versions = bindings.get(plugin.name)
      if (!versions.has(plugin.sha256)) versions.set(plugin.sha256, new Set())
      versions.get(plugin.sha256).add(item.cardPath)
    }
  }
  return bindings
}

export function bindingVerdict({ name, sha256 }, bindings) {
  const versions = bindings.get(name)
  if (!versions) return null
  if (!sha256 || versions.size !== 1 || !versions.has(sha256)) {
    return { reason: '人物卡绑定了其他版本或绑定冲突，此目录不加载' }
  }
  return { cards: [...versions.get(sha256)] }
}

/**
 * One folder per plugin: package.json names the host half (exports "." or main)
 * and, optionally, a browser half (dsh.client + exports "./client").
 * Folders that cannot be loaded are reported, never registered.
 */
export async function scanUserPlugins(pluginsDir, { installed = () => false, bindings = new Map(), unreadableCards = new Set() } = {}) {
  let names
  try { names = (await readdir(pluginsDir, { withFileTypes: true })).filter(item => item.isDirectory() && !item.name.startsWith('.')).map(item => item.name).sort() }
  catch (error) { if (error.code === 'ENOENT') names = []; else throw error }
  // A package migration can leave both names in profile dependencies and both copies
  // in data/plugins. Resolve this one known pair before the normal folder-name order.
  const candidates = await Promise.all(names.map(async folder => {
    let pkg = null, pkgError = null
    try { pkg = JSON.parse(await readFile(path.join(pluginsDir, folder, 'package.json'), 'utf8')) }
    catch (error) { pkgError = error }
    if (!pkg) return { folder, pkg: null, pkgError, canonicalImage: false }
    try {
      let marker = null
      try { marker = JSON.parse(await readFile(path.join(pluginsDir, folder, '.dsh-card.json'), 'utf8')) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
      return { folder, pkg, pkgError: null, name: pkg.name, canonicalImage: pkg.name === IMAGE_PLUGIN_NAME,
        sha256: String(marker?.sha256 || ''), origin: marker && !marker.managed ? 'card' : 'global',
        cardIds: marker ? (marker.cards || [marker.cardPath]).filter(Boolean) : [] }
    } catch { return { folder, pkg, pkgError: null, canonicalImage: false } }
  }))
  candidates.sort((a, b) => Number(b.canonicalImage) - Number(a.canonicalImage))
  const plugins = [], problems = [], disabled = []
  for (const { folder, pkg, pkgError, sha256, origin, cardIds } of candidates) {
    const dir = path.join(pluginsDir, folder)
    // A disabled plugin keeps its files and settings but is not registered, so DSH does not load it.
    if (existsSync(path.join(dir, DISABLED_FILE))) { disabled.push(folder); continue }
    if (!pkg) {
      const error = pkgError || new Error('missing package.json')
      problems.push({ folder, reason: error.code === 'ENOENT' ? '缺少 package.json' : 'package.json 无法解析：' + error.message })
      continue
    }
    const manifestProblem = pluginManifestProblem(pkg)
    if (manifestProblem) { problems.push({ folder, reason: manifestProblem + '；请补全后重新启用插件' }); continue }
    const main = hostEntry(pkg)
    if (!main) { problems.push({ folder, reason: 'package.json 没有写 exports "." 或 main（宿主入口）' }); continue }
    const entry = path.resolve(dir, main)
    if (!existsSync(entry)) { problems.push({ folder, reason: '找不到宿主入口 ' + main }); continue }
    const packageName = String(pkg.name || folder)
    const verdict = bindingVerdict({ name: packageName, sha256 }, bindings)
    if (verdict?.reason) { problems.push({ folder, reason: verdict.reason }); continue }
    if (origin === 'card' && !verdict && cardIds.some(card => unreadableCards.has(card))) continue
    const isImagePlugin = packageName === IMAGE_PLUGIN_NAME || packageName === LEGACY_IMAGE_PLUGIN_NAME
    // A second source for an installed package breaks DSH's browser module composition.
    const installedNames = isImagePlugin ? [IMAGE_PLUGIN_NAME, LEGACY_IMAGE_PLUGIN_NAME] : pkg.name ? [packageName] : []
    const installedName = installedNames.find(name => installed(name))
    if (installedName) {
      const reason = isImagePlugin
        ? `插件 ${packageName} 与已登记的图片插件身份（${installedName}）相同，已跳过以避免重复加载；请在插件管理中检查重复登记`
        : '插件名 ' + packageName + ' 与已安装的包重名，请换一个名字'
      problems.push({ folder, reason }); continue
    }
    const identityName = packageName === LEGACY_IMAGE_PLUGIN_NAME ? IMAGE_PLUGIN_NAME : packageName
    const id = ID_PREFIX + identityName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    if (plugins.some(plugin => plugin.id === id)) {
      const reason = isImagePlugin
        ? '同一生图插件存在多个副本，已保留一个并跳过重复项'
        : '插件名与其他插件重复'
      problems.push({ folder, reason }); continue
    }
    const relative = './' + path.relative(dir, entry).split(path.sep).join('/')
    plugins.push({ id, folder, name: String(pkg.name || folder), sha256, bound: Boolean(verdict), origin: verdict ? 'card' : origin, cardIds: verdict?.cards || cardIds, entry: path.join(dir, GUARD_FILE), main: relative })
  }
  for (const [name, versions] of bindings) {
    if (!plugins.some(plugin => plugin.name === name)) problems.push({ folder: name, reason: '人物卡绑定的版本 ' + [...versions.keys()].map(sha => sha.slice(0, 12)).join('、') + ' 没有可用对应目录，插件不加载' })
  }
  return { plugins, problems, disabled }
}

/** Rewrite only Tavern's own insert entries in the profile patch; returns whether the file changed. */
export function syncPatchText(text, plugins) {
  const doc = parseDocument(text && text.trim() ? text : '[]\n')
  if (doc.errors.length) throw new Error('cordis.patch.yml 无法解析：' + doc.errors[0].message)
  if (!(doc.contents instanceof YAMLSeq)) throw new Error('cordis.patch.yml 顶层不是列表')
  const ours = item => String(item?.get?.('id') ?? '').startsWith(ID_PREFIX)
  let removed = 0
  for (let index = doc.contents.items.length - 1; index >= 0; index--) {
    const op = doc.contents.items[index]
    const inserted = op?.get?.('insert', true)
    if (!(inserted instanceof YAMLSeq)) continue
    const kept = inserted.items.filter(item => !ours(item))
    removed += inserted.items.length - kept.length
    inserted.items = kept
    if (inserted.items.length === 0) doc.contents.items.splice(index, 1)
  }
  if (!removed && !plugins.length) return null
  if (plugins.length) {
    const op = doc.createNode({ insert: plugins.map(plugin => ({ id: plugin.id, name: plugin.entry })) })
    op.commentBefore = ' Tavern 按 profile-data/tavern/data/plugins 自动维护以下条目，请勿手改；增删插件请增删该目录下的文件夹。'
    doc.contents.items.push(op)
  }
  doc.contents.flow = false
  // lineWidth 0 keeps the user's long lines (absolute paths) as they wrote them.
  const next = doc.toString({ lineWidth: 0 })
  return next === (text ?? '') ? null : next
}

/** Tavern's own patch entries (id -> guard path) as the file holds them now; read before the first sync, it is what DSH started with. */
export async function readPatchedUserPlugins({ dataRoot, dshHome }) {
  let text = ''
  try { text = await readFile(path.join(userPluginPaths(dataRoot, dshHome).profile, 'cordis.patch.yml'), 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const doc = parseDocument(text.trim() ? text : '[]\n'), entries = new Map()
  for (const op of doc.contents instanceof YAMLSeq ? doc.contents.items : []) {
    for (const item of op?.get?.('insert', true)?.items || []) {
      const id = String(item?.get?.('id') ?? '')
      if (id.startsWith(ID_PREFIX)) entries.set(id, String(item.get('name')))
    }
  }
  return entries
}

// Report each skipped folder once per reason, not on every file change while it is being copied.
const reported = new Map()
const syncQueues = new Map()

async function replaceFile(file, text) {
  const temporary = `${file}.tavern-tmp-${randomUUID()}`
  try {
    await writeFile(temporary, text, { flag: 'wx' })
    for (let attempt = 0; ; attempt++) {
      try { return await rename(temporary, file) }
      catch (error) {
        // Windows refuses to replace a file another process has open for a moment.
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 4) throw error
        await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)))
      }
    }
  } finally {
    await rm(temporary, { force: true })
  }
}

// Earlier versions wrote these entries to profiles/desktop even when it was the original DSH
// (the desktop app switched back), loading Tavern plugins there. Take them out of that profile.
async function clearOriginalDesktop(profile) {
  if (path.basename(profile) !== 'tavern') return
  const desktop = path.join(path.dirname(profile), 'desktop')
  try { if ((await lstat(desktop)).isSymbolicLink() || (await realpath(desktop)) === (await realpath(profile))) return } catch { return }
  const file = path.join(desktop, 'cordis.patch.yml')
  let text
  try { text = await readFile(file, 'utf8') } catch { return }
  if (!text.includes(ID_PREFIX)) return
  const next = syncPatchText(text, [])
  if (next !== null) await replaceFile(file, next)
}

export async function syncUserPlugins(options = {}) {
  const paths = userPluginPaths(options.dataRoot, options.dshHome)
  const profile = await realpath(paths.profile).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return paths.profile
  })
  const key = process.platform === 'win32' ? profile.toLowerCase() : profile
  const previous = syncQueues.get(key) ?? Promise.resolve()
  const work = previous.catch(() => {}).then(() => syncUserPluginProfile(paths, options))
  syncQueues.set(key, work)
  try { return await work }
  finally { if (syncQueues.get(key) === work) syncQueues.delete(key) }
}

async function syncUserPluginProfile(paths, { dataRoot, logger = console, pending = () => false,
  cardPaths = async () => [], beforePatch }) {
  const transactionPending = () => existsSync(path.join(path.resolve(dataRoot), 'card-plugins', '.managed', 'journal.json'))
  if (pending() || transactionPending()) return { pending: true, plugins: [], problems: [] }
  await mkdir(paths.plugins, { recursive: true })
  if (!existsSync(path.join(paths.profile, 'package.json'))) {
    logger.warn?.('[Tavern 插件] 找不到 Tavern 的 DSH 配置目录 ' + paths.profile + '，plugins/ 里的插件不会加载')
    return { skipped: true, plugins: [], problems: [], disabled: [] }
  }
  const installed = name => existsSync(path.join(paths.profile, 'node_modules', ...name.split('/'), 'package.json'))
  const unreadableCards = new Set()
  const bindings = await readEnabledBindings({ dataRoot, cardPaths, onUnreadable(cardPath) {
    unreadableCards.add(cardPath)
    logger.warn?.(unreadableBindingNotice(cardPath))
  } })
  const { plugins, problems, disabled } = await scanUserPlugins(paths.plugins, { installed, bindings, unreadableCards })
  for (const problem of problems) {
    const key = paths.plugins + '\u0000' + problem.folder
    if (reported.get(key) === problem.reason) continue
    reported.set(key, problem.reason)
    logger.warn?.('[Tavern 插件] 跳过 plugins/' + problem.folder + '：' + problem.reason)
  }
  for (const key of reported.keys()) if (key.startsWith(paths.plugins + '\u0000') && !problems.some(problem => key.endsWith('\u0000' + problem.folder))) reported.delete(key)
  for (const plugin of plugins) {
    const guard = guardSource(plugin)
    let current = null
    try { current = await readFile(plugin.entry, 'utf8') } catch {}
    if (current !== guard) await replaceFile(plugin.entry, guard)
  }
  const file = path.join(paths.profile, 'cordis.patch.yml')
  let text = ''
  try { text = await readFile(file, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const next = syncPatchText(text, plugins)
  if (pending() || transactionPending()) return { pending: true, plugins: [], problems: [] }
  // Dispose the active entry while the host still knows its old module path.
  await beforePatch?.({plugins})
  if (next !== null) await replaceFile(file, next)
  await clearOriginalDesktop(paths.profile)
  return { changed: next !== null, plugins, problems, disabled }
}

/**
 * Which loader entry loaded `fiber`: 'tavern' when a Tavern guard entry (data/plugins, the only way a card plugin
 * loads) owns it, 'host' for an entry of the host or profile configuration, undefined when no entry owns it.
 */
export function loaderOrigin(loader, fiber) {
  const id = fiber && loader?.locate?.(fiber)
  if (id === undefined || id === null) return undefined
  return String(id).includes(ID_PREFIX) ? 'tavern' : 'host'
}

/**
 * Restart a running user plugin from a new guard through the Cordis loader: point its patch entry (a sibling of the
 * Tavern entry, same parent prefix) at the new file, then stop and start it so the new module is imported.
 */
export function loaderReload(loader, fiber) {
  if (!loader) return null
  const located = loader.locate(fiber) || '', prefix = located.slice(0, located.lastIndexOf(':') + 1)
  return async (id, entry) => {
    const row = loader.resolve(prefix + id)
    // Profile refresh can restore a literal path, but the client registry keyed the old source by file URL.
    const current = row.options?.name
    await row.update(current && path.isAbsolute(current)
      ? { name: pathToFileURL(current).href, disabled: true }
      : { disabled: true })
    await row.update({ name: pathToFileURL(entry).href, disabled: null })
    return row.fiber
  }
}

// A management stop must dispose the old scope before returning and before the
// patch watcher removes the row. Disposing revokes the host registrations and
// gives the book a chance to abort work already dispatched to its member.
export async function stopManagedMemoryBook(loader, fiber, folder) {
  const running = runningUserPlugins.get(MEMORY_BOOK_NAME)
  if (!loader || running?.origin !== 'global' || running.folder !== folder) return
  const located = loader.locate(fiber) || ''
  const prefix = located.slice(0, located.lastIndexOf(':') + 1)
  await loader.resolve(prefix + ID_PREFIX + MEMORY_BOOK_NAME).update({ disabled: true })
}

/** Load only committed, enabled card-plugin versions from the validated profile patch. */
export async function reloadUpdatedCardPlugins({ result, names, loaded, reload, logger = console }) {
  const requested = new Set(names), reloaded = [], restartRequired = []
  const candidates = new Map(result.plugins.filter(plugin => plugin.bound).map(plugin => [plugin.name, plugin]))
  for (const name of requested) {
    const plugin = candidates.get(name)
    const matches = () => {
      const running = runningUserPlugins.get(name)
      return plugin && running?.origin === 'card' && running.folder === plugin.folder && running.sha256 === plugin.sha256
        && plugin.cardIds.every(card => running.cardIds.includes(card))
    }
    try {
      if (!matches() && plugin && reload) {
        const fiber = await reload(plugin.id, plugin.entry)
        await fiber?.await()
      }
      if (matches()) {
        loaded.set(plugin.id, plugin.entry)
        reloaded.push(name)
        continue
      }
    } catch (error) {
      logger.warn?.('[Tavern 插件] 重新加载 ' + name + ' 失败：' + (error?.message || error))
    }
    restartRequired.push(name)
  }
  return { reloaded, restartRequired }
}

/**
 * Keep the patch in step with the plugins folder. DSH's profile reload records a running plugin's new folder without
 * importing it (official runtime 0.2.1), so a plugin whose folder moved - a managed mod republished at startup, a
 * replaced user plugin - would keep running its old module beside the new folder's files. `loaded` (id -> guard path
 * DSH started, readPatchedUserPlugins) tells which entries moved; `reload(id, entry)` (loaderReload) restarts each from its new guard.
 */
export async function reconcileUserPluginsAtStartup({ result, loaded, reload }) {
  if (!reload) return
  for (const plugin of result.plugins) {
    if (!loaded.has(plugin.id)) continue
    let entry = plugin.entry
    if (loaded.get(plugin.id) === entry) {
      if (runningUserPlugins.has(plugin.name)) continue
      // The legacy guard may already be in Node's module cache. Import the
      // identity-aware guard from a fresh URL during startup only.
      entry = path.join(path.dirname(entry), '.tavern-entry.identity.mjs')
      await replaceFile(entry, guardSource(plugin))
    }
    await reload(plugin.id, entry)
    loaded.set(plugin.id, plugin.entry)
  }
}

export function watchUserPlugins({ dataRoot, dshHome, logger = console, delay = 500, loaded = new Map(), reload = null,
  pending = () => false, cardPaths = async () => [], sync = () => syncUserPlugins({ dataRoot, dshHome, logger, pending, cardPaths }) }) {
  const { plugins } = userPluginPaths(dataRoot, dshHome)
  let timer = null, watcher = null, running = Promise.resolve()
  const restartMoved = async result => {
    for (const plugin of reload ? result.plugins : []) {
      // Card updates reconcile after the authorized archive transaction, once binding and bytes agree.
      if (plugin.bound || runningUserPlugins.get(plugin.name)?.bound) continue
      if (!loaded.has(plugin.id) || loaded.get(plugin.id) === plugin.entry) continue
      await reload(plugin.id, plugin.entry)
      loaded.set(plugin.id, plugin.entry)
    }
  }
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      running = running.then(sync).then(restartMoved)
        .catch(error => logger.warn?.('[Tavern 插件] 同步插件目录失败：' + (error?.message || error)))
    }, delay)
  }
  // 移动端 Android/Termux 下递归 watch 会对所有子目录（含 node_modules）挂载大量 inotify watcher，仅监听顶层目录。
  const isMobile = process.platform === 'android' || Boolean(process.env.TERMUX_VERSION || process.env.ANDROID_ROOT || process.env.DSH_ANDROID_HOST)
  // Recursive, so a folder copied in before its package.json is complete still syncs once it is.
  try { watcher = watch(plugins, { recursive: !isMobile }, schedule); watcher.on('error', () => {}) }
  catch (error) { logger.warn?.('[Tavern 插件] 无法监听插件目录，新增插件需重启 DSH：' + (error?.message || error)) }
  return () => { clearTimeout(timer); watcher?.close() }
}
