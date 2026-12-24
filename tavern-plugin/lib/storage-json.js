import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { beginStorageActivation, isRestorePre04StorageEnabled } from '../../bin/storage-compatibility.mjs'
import { hostRequireCandidates } from './domain/host-package-resolution.js'

const [host] = hostRequireCandidates({
  names: ['@deepseek-ai/dsh-storage-json', '@deepseek-ai/dsh-storage'],
  pluginAnchor: process.env.DSH_BOOT_MODULE,
}).resolvable
if (!host) throw new Error('无法解析当前宿主的 JSON 存储模块。')
const entry = host.require.resolve('@deepseek-ai/dsh-storage-json')
const targetVersion = JSON.parse(readFileSync(path.resolve(entry, '../../package.json'), 'utf8')).version
const native = await import(pathToFileURL(entry).href)
const { storageBackendServiceKey } = await import(pathToFileURL(host.require.resolve('@deepseek-ai/dsh-storage')).href)
export const { Config, inject } = native
export const name = 'tavern-storage-json'

// Register the host's backend only after recovery. Keep close and rollback in
// one disposer so asynchronous Cordis teardown cannot race the directory swap.
export function apply(ctx, config) {
  const activation = beginStorageActivation({
    storagesRoot: config.root,
    backupRoot: path.join(path.dirname(config.root), 'storages-backups'),
    targetVersion,
    restorePre04Backup: isRestorePre04StorageEnabled(),
    join: process.env.DSH_TAVERN_STORAGE_LEASE,
  })
  let server
  let unregister
  let backend
  const ready = () => activation.commit()
  try {
    backend = new native.JsonStorageBackend(config.root)
    unregister = ctx.storage.backend.register('json', backend)
  } catch (error) {
    try { activation.rollback() } finally { activation.release() }
    throw error
  }
  ctx.effect(() => async () => {
    server?.off('listening', ready)
    unregister()
    await backend.close()
    try { activation.rollback() } finally { activation.release() }
  })
  const waitForListener = listener => {
    server = listener
    if (server.listening) ready()
    else server.once('listening', ready)
  }
  ctx.on('tavern/storage-ready', ({ server }) => {
    if (server) waitForListener(server)
    else ctx.inject(['webServer'], scope => waitForListener(scope.webServer.server))
  })
  ctx.provide(storageBackendServiceKey('json'), backend)
}
