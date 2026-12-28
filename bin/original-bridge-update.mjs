// Update only the independent bridge owned by the original Desktop profile.
// The install lease is held by profile-installation; the pending slot also fences
// profile switches for the entire staging/validation/receipt transaction.
import { lstatSync, realpathSync, readdirSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync, rmdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { copyTreeSync, removeTreeSync } from './portable-fs.mjs'
import { setLauncherPackageName } from './launcher-package-name.mjs'
import installationLocation from './installation-location.cjs'
import { assertDesktopStopped } from './import-user-home.mjs'
import { acquirePendingLock, installPublishGate, originalBackup, processAlive, readLastResult } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
import { assertStandaloneIdle, launcherBundle, LAUNCHER_BUNDLE } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'

const present = file => { try { lstatSync(file); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } }
const read = dir => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
const unsafe = message => Object.assign(Error(message), { unsafeToRetry: true })
function ordinary(directory) {
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    if (present(current) && (!lstatSync(current).isDirectory() || lstatSync(current).isSymbolicLink())) throw Error(`切换组件目录不能经过链接：${current}`)
    if (current === path.dirname(current)) break
  }
}
function plainTree(directory) {
  const stat = lstatSync(directory)
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw Error(`切换组件源包含非独立文件：${directory}`)
  if (stat.isDirectory()) for (const name of readdirSync(directory)) plainTree(path.join(directory, name))
}
function moveWithRetry(from, to, rename) {
  const deadline = Date.now() + 10000
  for (;;) {
    try { rename(from, to); return } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || Date.now() >= deadline) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}
function writeAtomic(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  writeFileSync(temporary, value, { flag: 'wx' }); renameSync(temporary, file)
}
const managementFence = journal => JSON.stringify({ schemaVersion: 1, phase: 'preparing', mode: 'bridge-update', bridgeUpdateId: path.basename(journal.backup) })
// Whether this transaction currently fences the management journal. Any owner
// other than the one recorded before the transaction is never overwritten.
function fencesManagement(file, journal) {
  const current = present(file) ? readFileSync(file, 'utf8') : null
  if (current === journal.previousManagement) return false
  if (current !== null && JSON.parse(current).bridgeUpdateId === path.basename(journal.backup)) return true
  throw Error('安装管理事务所有者已改变，未覆盖记录。')
}
function restoreManagement(file, journal) {
  if (!fencesManagement(file, journal)) return
  if (journal.previousManagement === null) unlinkSync(file)
  else writeAtomic(file, journal.previousManagement)
}
// Undo every recorded move from the journal alone, so the same steps serve an
// in-process failure and a transaction whose process was killed midway.
function revertJournal(journal, journalFile, managementFile, rename) {
  const save = () => writeAtomic(journalFile, JSON.stringify(journal, null, 2))
  // commit cleanup can fail after writing completed. Re-fence before any
  // reverse move so a crash can never expose a half-rolled-back pair as
  // a successful receipt (including to an older in-memory helper).
  journal.phase = 'preparing'; save()
  if (journal.actions.length && !fencesManagement(managementFile, journal)) writeAtomic(managementFile, managementFence(journal))
  for (const action of [...journal.actions].reverse()) {
    if (action.reverted) continue
    if (present(action.to)) {
      if (present(action.from)) throw Error(`恢复路径冲突：${action.from}`)
      moveWithRetry(action.to, action.from, rename)
    }
    action.reverted = true; save()
  }
  for (const parent of [...journal.createdParents].reverse()) {
    if (present(parent)) rmdirSync(parent)
  }
  restoreManagement(managementFile, journal)
  journal.phase = 'rolled-back'; save()
}
// The process that holds the transaction's switch fence; a dead one can no
// longer roll back by itself. Nobody else can take that fence while the journal
// is unfinished (acquirePendingLock refuses), so its worker is the owner.
function transactionOwner(state) {
  for (const [slot, names] of [['install-pending', ['worker.json', 'installer.json', 'publisher.json']], ['pending', ['worker.json']]]) {
    for (const name of names) {
      try {
        const { pid } = JSON.parse(readFileSync(path.join(state, slot, name), 'utf8'))
        if (processAlive(pid)) return pid
      } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
  }
}
function assertLauncherInstallPermit(state, host, requirePublishGate) {
  const gate = installPublishGate(state)
  const lock = path.dirname(path.dirname(gate))
  const jobFile = path.join(lock, 'request.json')
  const workerFile = path.join(lock, 'worker.json')
  for (const file of [...(requirePublishGate ? [gate] : []), jobFile, workerFile, path.join(state, 'last-result.json')]) {
    ordinary(path.dirname(file))
    if (!lstatSync(file).isFile()) throw Error(`更新记录不是普通文件：${file}`)
  }
  const request = JSON.parse(readFileSync(jobFile, 'utf8'))
  const worker = JSON.parse(readFileSync(workerFile, 'utf8'))
  const result = readLastResult(state)
  if (request.mode !== 'install' || (request.host ?? 'desktop') !== host || request.stamp !== result?.stamp
      || result?.status !== 'pending' || result.mode !== 'install' || !processAlive(worker.pid)
      || (requirePublishGate && readFileSync(gate, 'utf8') !== 'publish')
      || present(path.join(state, 'pending'))) throw Error(`${host === 'next' ? 'NEXT' : '桌面'}更新尚未获得发布许可，请刷新后重试。`)
  return lock
}
export function holdProfileSwitches(state, launcherGate, trusted, options = {}) {
  const {
    prepareNext = false,
    host = 'next',
    requirePublishGate = host === 'next' && !prepareNext,
    allowInterruptedInstall = false,
  } = typeof options === 'boolean' ? { prepareNext: options } : options
  const gate = installPublishGate(state)
  if (launcherGate && same(trusted.map(launcherGate), gate)) {
    // The launcher keeps this lock until the installer exits, including rollback.
    // A prepared NEXT update borrows the fence while it builds the new profile.
    const lock = assertLauncherInstallPermit(state, host, requirePublishGate)
    // If the shell and launcher exit first, this process can still be
    // publishing or rolling back the transaction.
    const publisher = path.join(lock, 'publisher.json')
    writeFileSync(publisher, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 })
    return () => rmSync(publisher, { force: true })
  }
  if (prepareNext) throw Error('缺少 NEXT 更新的发布许可文件。')
  const { lock } = acquirePendingLock(state, { allowInterruptedInstall, recoverInstall: true })
  const owner = path.join(lock, 'worker.json')
  // A live PID prevents the switch helper from reclaiming a long-running install.
  try { writeFileSync(owner, JSON.stringify({ pid: process.pid, startedAt: Date.now(), mode: 'install' }), { flag: 'wx' }) }
  catch (error) { rmdirSync(lock); throw error }
  let released = false
  return () => {
    if (released) return
    const releasing = path.join(state, `.pending-releasing-${process.pid}-${randomUUID()}`)
    let targetDir = lock
    let targetOwner = owner
    for (let attempt = 0; attempt <= 5; attempt += 1) {
      try {
        renameSync(lock, releasing)
        targetDir = releasing
        targetOwner = path.join(releasing, 'worker.json')
        break
      } catch (error) {
        if (error?.code === 'ENOENT') { released = true; return }
        if (process.platform === 'win32' && attempt < 5 && ['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
          continue
        }
        break
      }
    }
    try { unlinkSync(targetOwner) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    for (let attempt = 0; attempt <= 5; attempt += 1) {
      try {
        rmdirSync(targetDir)
        released = true
        return
      } catch (error) {
        if (error?.code === 'ENOENT') { released = true; return }
        if (process.platform === 'win32' && attempt < 5 && ['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
          continue
        }
        throw error
      }
    }
  }
}
// An installer killed mid-update (e.g. a stopped debug start) leaves its journal
// in preparing. Once the process holding its switch fence is gone, finish that
// rollback from the journal; the fence it left is then reclaimed as stale.
export function recoverInterruptedBridgeUpdate(home, { rename = renameSync } = {}) {
  home = installationLocation.trustedHome(home).physical
  const state = path.join(home, 'profile-bridge'), journalFile = path.join(state, 'bridge-update.json')
  ordinary(state)
  if (!present(journalFile) || lstatSync(journalFile).isSymbolicLink()) return
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'))
  if (journal.schemaVersion !== 1 || journal.phase !== 'preparing') return
  const owner = transactionOwner(state)
  if (owner) throw unsafe(`切换组件更新仍在进程 ${owner} 中进行，请等它结束后重试；若该进程已不是安装器，结束它后重试会自动恢复。`)
  try { revertJournal(journal, journalFile, path.join(state, 'installation-operation.json'), rename) }
  catch (error) { throw unsafe(`上次中断的切换组件更新自动恢复失败，请勿启动桌面或切换；保留 ${journalFile} 与备份：${error.message}`) }
}
export function beginOriginalBridgeUpdate({ home, sourceRoot, host = 'desktop', launcherGate, prepareNext = false, preparingForPid, checkStopped = () => assertDesktopStopped([home], { requireGuiClosed: true }), copy = copyTreeSync, rename = renameSync }) {
  // Trust only configured-home ancestors, never a redirect inside managed DSH.
  // Pin filesystem work to that physical identity for the whole transaction.
  const trusted = installationLocation.trustedHome(home)
  home = trusted.physical
  sourceRoot = trusted.map(path.resolve(sourceRoot))
  const profiles = path.join(home, 'profiles'), live = path.join(profiles, 'desktop')
  const state = path.join(home, 'profile-bridge'), journalFile = path.join(state, 'bridge-update.json')
  const managementFile = path.join(state, 'installation-operation.json')
  ordinary(profiles); ordinary(state)
  let previous
  if (present(journalFile)) {
    if (lstatSync(journalFile).isSymbolicLink()) throw unsafe('切换组件事务记录不能是链接。')
    previous = JSON.parse(readFileSync(journalFile, 'utf8'))
    if (previous.schemaVersion !== 1 || !['completed', 'rolled-back'].includes(previous.phase)) throw unsafe(`切换组件更新尚未恢复，请保留备份并检查：${journalFile}`)
  }
  installationLocation.resolveInstallationApp({ dshHome: trusted.logical })
  // A completed relocation legitimately links profiles/tavern outside the tree.
  // An "uninstalled" marker is not a relocation: keep the ordinary-path check so
  // a leftover link cannot qualify as an already bridged installation.
  const relocated = (() => {
    try {
      const record = JSON.parse(readFileSync(path.join(state, 'installation.json'), 'utf8'))
      return record?.schemaVersion === 1 && record.phase === 'completed' && record.layout === undefined && Array.isArray(record.entries)
    } catch { return false }
  })()
  if (!relocated) ordinary(path.join(profiles, 'tavern'))
  const previousManagement = present(managementFile) ? readFileSync(managementFile, 'utf8') : null
  const release = holdProfileSwitches(state, launcherGate, trusted, { prepareNext, host: prepareNext ? 'next' : host, requirePublishGate: host === 'next' && !prepareNext })
  let journal, done = false
  const save = () => writeAtomic(journalFile, JSON.stringify(journal, null, 2))
  const rollback = () => {
    if (done) return
    try {
      if (journal) revertJournal(journal, journalFile, managementFile, rename)
      release(); done = true
    } catch (error) { throw unsafe(`切换组件自动恢复失败，请勿启动桌面或切换；保留 ${journalFile} 与备份：${error.message}`) }
  }
  try {
    assertStandaloneIdle(trusted.physical)
    const linked = lstatSync(live).isSymbolicLink()
    let original = live
    let originalActive = false
    if (linked) {
      if (!same(realpathSync(live), realpathSync(path.join(profiles, 'tavern')))) throw Error('desktop 当前链接到其他 profile，未更新切换组件。')
      // Match switchProfile(unlink) exactly: never update historical backups or
      // a different candidate from the one the restore button will actually use.
      original = originalBackup(profiles, state)
      if (!original) throw Error('找不到可恢复的原版 desktop 配置，未更新切换组件。')
    } else originalActive = checkStopped(preparingForPid)?.originalDesktopActive === true
    ordinary(original)
    const manifest = read(original)
    const bundle = launcherBundle(manifest, original)
    if (!bundle || manifest.dsh.profile.bundles.includes('dsh-tavern-plugin') || manifest.name === 'dsh-profile-tavern') throw Error('原版 desktop 配置缺少切换组件，请先恢复备份。')
    const source = path.join(sourceRoot, 'tavern-plugin/packages/dsh-tavern')
    plainTree(source)
    if (read(source).name !== LAUNCHER_BUNDLE) throw Error('切换组件源不完整。')
    if (prepareNext && previous?.nextProfile && previous.phase === 'completed') {
      const name = path.basename(previous.backup || '')
      if (!/^bridge-update-[0-9a-f-]{36}$/i.test(name) || path.join(state, name) !== previous.backup) throw Error('上次 NEXT 更新备份路径异常。')
      const previousProfile = path.join(previous.backup, 'previous-profile')
      ordinary(previousProfile)
      removeTreeSync(path.join(previousProfile, 'node_modules'))
    }
    const backup = path.join(state, 'bridge-update-' + randomUUID())
    mkdirSync(backup)
    const targets = ['vendor', 'node_modules'].map(name => {
      const target = path.join(original, name, bundle)
      ordinary(path.dirname(target))
      return target
    })
    const assertIndependentBridge = () => {
      for (const target of targets) ordinary(path.dirname(target))
      if (!prepareNext || !targets.some(present) || targets.some(target => present(target) && lstatSync(target).isSymbolicLink())) {
        throw Error('原版 DSH 正在使用共享的切换组件，请先退出原版 DSH。')
      }
    }
    if (originalActive) assertIndependentBridge()
    journal = { schemaVersion: 1, phase: 'preparing', original, backup, actions: [], createdParents: [], previousManagement,
      ...(prepareNext ? { nextProfile: true } : {}) }; save()
    const bridgeProfile = prepareNext ? path.join(backup, 'prepared-desktop') : null
    const preparedTargets = [path.join(backup, 'prepared-0'), bridgeProfile
      ? path.join(bridgeProfile, 'node_modules', bundle) : path.join(backup, 'prepared-1')]
    if (bridgeProfile) {
      mkdirSync(path.dirname(preparedTargets[1]), { recursive: true })
      writeFileSync(path.join(bridgeProfile, 'package.json'), JSON.stringify({ name: manifest.name, dsh: { profile: { bundles: [bundle] } } }))
    }
    for (let i = 0; i < targets.length; i++) {
      const prepared = preparedTargets[i]
      copy(source, prepared)
      // Keep the original manifest and pnpm lockfile valid on older installs.
      // Refresh their launcher under the name the profile already resolves.
      if (bundle !== LAUNCHER_BUNDLE) setLauncherPackageName(prepared, LAUNCHER_BUNDLE, bundle)
    }
    const move = (from, to) => {
      journal.actions.push({ from, to }); save()
      moveWithRetry(from, to, rename)
    }
    const ensureParent = parent => {
      if (present(parent)) return
      ensureParent(path.dirname(parent))
      journal.createdParents.push(parent); save(); mkdirSync(parent)
    }
    let finished = false
    return {
      refreshOnly: true, bridgeUpdateId: path.basename(backup), backup, desktopStage: bridgeProfile || original,
      finish(nextProfile, publishApp) {
        if (done || finished) return
        try {
          if (prepareNext) {
            assertLauncherInstallPermit(state, 'next', true)
            ordinary(original)
          }
          const originalBridgeDeferred = !linked && checkStopped()?.originalDesktopActive === true
          if (originalBridgeDeferred) assertIndependentBridge()
          assertStandaloneIdle(trusted.physical)
          // The already-running Host may still have the previous helper loaded.
          // Fence crashes through its existing management-journal check too.
          writeAtomic(managementFile, managementFence(journal))
          publishApp?.()
          if (!originalBridgeDeferred) {
            for (let i = 0; i < targets.length; i++) {
              ensureParent(path.dirname(targets[i]))
              if (present(targets[i])) move(targets[i], path.join(backup, 'previous-' + i))
              move(preparedTargets[i], targets[i])
            }
          }
          if (nextProfile) {
            const profile = path.join(profiles, 'tavern')
            const previous = path.join(backup, 'previous-profile')
            mkdirSync(previous)
            for (const relative of nextProfile.files) {
              const from = path.join(nextProfile.directory, relative)
              const to = path.join(profile, relative)
              const old = path.join(previous, relative)
              ordinary(path.dirname(to))
              ensureParent(path.dirname(to))
              if (present(to)) {
                mkdirSync(path.dirname(old), { recursive: true })
                move(to, old)
              }
              move(from, to)
            }
          }
          if (originalBridgeDeferred) journal.originalBridgeDeferred = true
          finished = true
          return { originalBridgeDeferred }
        } catch (error) { rollback(); throw error }
      },
      commit() {
        if (done) return
        if (!finished) throw Error('切换组件尚未发布，不能确认安装。')
        journal.phase = 'completed'; save(); restoreManagement(managementFile, journal); release(); done = true
      },
      rollback,
    }
  } catch (error) { rollback(); throw error }
}
