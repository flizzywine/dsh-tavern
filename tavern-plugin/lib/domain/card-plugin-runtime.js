import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { loaderReload, readPatchedUserPlugins, reconcileUserPluginsAtStartup, reloadUpdatedCardPlugins, runningUserPlugins, stopManagedMemoryBook, syncUserPlugins, userPluginPaths, watchUserPlugins } from './user-plugins.js'

export async function createCardPluginRuntime({ dataRoot, dshHome, cardPaths, loader, fiber, appReady }) {
  const journalPath = path.join(dataRoot, 'card-plugin-update.journal.json')
  const managedJournalPath = path.join(path.resolve(dataRoot), 'card-plugins', '.managed', 'journal.json')
  const pluginsDir = userPluginPaths(dataRoot, dshHome).plugins
  const castRoot = path.join(path.resolve(dataRoot), 'cast-assets')
  let writing = false
  let queued = Promise.resolve()
  let lastSync = null
  let lastDirFingerprint = ''

  async function dirFingerprint() {
    const [pStat, cStat] = await Promise.all([
      stat(pluginsDir, { bigint: true }).catch(() => null),
      stat(castRoot, { bigint: true }).catch(() => null),
    ])
    return `${pStat ? pStat.mtimeNs + ':' + pStat.ctimeNs : 'none'}|${cStat ? cStat.mtimeNs + ':' + cStat.ctimeNs : 'none'}`
  }

  // Read the patch the host started with before refreshing it. Moved plugin
  // folders may need an explicit reload even after DSH sees the new patch.
  const loaded = await readPatchedUserPlugins({ dataRoot, dshHome })
  const reload = loaderReload(loader, fiber)
  async function reloadMovedCardPlugins(result) {
    // Disabling one card and enabling another can land in the same patch sync.
    // Restart the same-name entry before the loader sees only a path edit.
    const moved = result.plugins.filter(plugin => {
      const running = runningUserPlugins.get(plugin.name)
      return plugin.bound && running?.origin === 'card' && running.folder !== plugin.folder
    }).map(plugin => plugin.name)
    if (moved.length) await reloadUpdatedCardPlugins({ result, names: moved, loaded, reload })
  }

  const syncPatch = async (beforePatch = reloadMovedCardPlugins) => {
    const result = await syncUserPlugins({
      dataRoot, dshHome, cardPaths, pending: () => writing || existsSync(journalPath), beforePatch,
    })
    if (result && !result.pending && !result.skipped) {
      lastSync = result
      lastDirFingerprint = await dirFingerprint().catch(() => '')
    }
    return result
  }

  function enqueue(work) {
    const next = queued.catch(() => {}).then(() => work())
    queued = next
    return next
  }

  const sync = ({ disabling } = {}) => enqueue(async () => {
    if (disabling) await stopManagedMemoryBook(loader, fiber, disabling)
    return syncPatch()
  })

  // 切换会话时的轻量同步：若插件目录与 cast-assets 目录均未发生变化且已有成功快照，直接复用上次结果，
  // 避免每次切会话都全量扫描卡片库与全部插件清单。
  // 换卡或更新插件期间不抢答「未就绪」：页面只问这一次，回答排在写入之后，拿到的就是换好的版本。
  const syncIfChanged = async () => {
    const snapshot = lastSync
    if (snapshot && !writing && !existsSync(journalPath) && !existsSync(managedJournalPath)
      && await dirFingerprint() === lastDirFingerprint && snapshot === lastSync) {
      return { ...snapshot, changed: false, cached: true }
    }
    return sync()
  }

  async function reloadCommitted(names) {
    let runtime = { reloaded: [], restartRequired: names }
    try {
      await syncPatch(async result => {
        runtime = await reloadUpdatedCardPlugins({ result, names, loaded, reload })
      })
    } catch (error) {
      console.warn('dsh-tavern: 同步已更新的人物卡插件失败', error?.message || error)
    }
    return runtime
  }

  // Keep filesystem writes and their reconciliation in the same queue as watch
  // events. Clear the write flag before reading the committed binding and files.
  function commit(write, after) {
    return enqueue(async () => {
      writing = true
      lastSync = null
      let committed
      try { committed = await write() } finally { writing = false }
      return after(committed, reloadCommitted)
    })
  }

  const runStartupSync = async () => {
    try {
      const result = await syncPatch()
      await reconcileUserPluginsAtStartup({ result, loaded, reload })
    } catch (error) { console.warn('dsh-tavern: 同步用户插件失败', error?.message || error) }
  }
  if (appReady && typeof appReady.onReady === 'function' && process.env.DSH_TAVERN_EAGER_USER_PLUGINS !== '1') {
    let firedSync = false
    appReady.onReady(() => {
      firedSync = true
      void enqueue(runStartupSync)
    })
    if (!firedSync) {
      const watch = () => watchUserPlugins({ dataRoot, dshHome, loaded, reload, sync })
      return { journalPath, commit, sync, syncIfChanged, watch }
    }
  } else {
    await runStartupSync()
  }

  const watch = () => watchUserPlugins({ dataRoot, dshHome, loaded, reload, sync })
  return { journalPath, commit, sync, syncIfChanged, watch }
}
