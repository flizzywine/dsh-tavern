// Scope in-flight reads to one authoritative JSONL backend even when Cordis
// gives each request a different proxy. The host owns completed snapshots.
const pendingByBackend = new WeakMap()
const backendOf = backend => backend[Symbol.for('cordis.original')] || backend
export const currentLogReadHook = Symbol.for('dsh-tavern.share-current-log-read')

export async function shareCurrentLogRead(backend, version, id, path, revision, signal, read) {
  signal?.throwIfAborted()
  const owner = backendOf(backend)
  let pending = pendingByBackend.get(owner)
  if (!pending) {
    pending = new Map()
    pendingByBackend.set(owner, pending)
  }
  const key = JSON.stringify([version, id, path, revision])
  let entry = pending.get(key)
  if (!entry) {
    const controller = new AbortController()
    const task = Promise.resolve().then(() => read(controller.signal, revision)).finally(() => {
      if (pending.get(key) === created) pending.delete(key)
    })
    const created = { controller, task, waiters: 0 }
    pending.set(key, created)
    entry = created
  }
  entry.waiters++
  let abort
  let result
  try {
    if (signal) {
      const cancelled = new Promise((_, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
      })
      result = await Promise.race([entry.task, cancelled])
      signal.throwIfAborted()
    } else {
      result = await entry.task
    }
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
    if (--entry.waiters === 0 && pending.get(key) === entry) {
      pending.delete(key)
      entry.controller.abort()
    }
  }
  // An append or replacement landed between the probe and the stable read.
  // Fall back to the host's normal read semantics for each caller.
  return result ?? read(signal)
}

export function abortCurrentLogReads(backend) {
  const owner = backendOf(backend)
  const pending = pendingByBackend.get(owner)
  pendingByBackend.delete(owner)
  for (const entry of pending?.values() || []) entry.controller.abort()
  pending?.clear()
}

// Both known current-generation read sites already have the host's stat
// revision and cold memo lookup. Leave other host layouts and migrations alone.
export function patchCurrentLogReads(source) {
  const requireCurrent = /const current = await readStableJsonlFile\(selected\.sourcePath, signal\);\s*return this\.decodeStoredLog\(selected\.sourcePath, id, current\.bytes, fileRevision\(current\.identity\), signal\);/g
  const readCurrent = /const \{ bytes, identity \} = await readStableJsonlFile\(path, signal\);\s*return this\.decodeStoredLog\(path, expectedId, bytes, fileRevision\(identity\), signal\);/g
  if (source.match(requireCurrent)?.length !== 1 || source.match(readCurrent)?.length !== 1
    || !source.includes('const probe = fileRevision(await stat(selected.sourcePath, { bigint: true }));')
    || !source.includes('const probe = fileRevision(await stat(path, { bigint: true }));')) return source

  const hook = `Symbol.for(${JSON.stringify(Symbol.keyFor(currentLogReadHook))})`
  const load = (path, id) => `const readCurrentSnapshot = async (readSignal, expectedRevision) => {
      const { bytes, identity } = await readStableJsonlFile(${path}, readSignal);
      const revision = fileRevision(identity);
      if (expectedRevision !== undefined && revision !== expectedRevision) return undefined;
      return this.decodeStoredLog(${path}, ${id}, bytes, revision, readSignal);
    };
    return this[${hook}]?.(SESSION_FORMAT_VERSION, ${id}, ${path}, probe, signal, readCurrentSnapshot) ?? readCurrentSnapshot(signal);`
  return source.replace(requireCurrent, load('selected.sourcePath', 'id')).replace(readCurrent, load('path', 'expectedId'))
}
