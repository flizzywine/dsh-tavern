// Internal transaction facade. Array algorithms and JSON projections can read
// it, but structuredClone must never receive it. Construction and point writes
// allocate only owned rows, not an array backing store proportional to history.
const scoped = new WeakMap()
/** A partial history must never be persisted as a complete Chat. */
export function isScopedMessages(value) { return scoped.has(value) }

/** Visit only loaded rows in a sparse projection. Lazy dense histories still expose every row. */
export function presentMessages(value) {
  if (scoped.get(value) !== 'sparse') return value || []
  return Object.keys(value).map(Number).sort((left, right) => left - right).map(index => value[index])
}

/** A floor is unloaded when it is a sparse hole (undefined/null) or a legacy pagination stub. */
export function isUnloadedMessage(row) {
  return !row || row.stub === true
}

/** Check by index so sparse Proxy holes are never skipped (unlike Array.prototype.some). */
export function hasUnloadedMessages(messages, start = 0, end = messages?.length ?? 0) {
  if (!Array.isArray(messages)) return false
  const from = Math.max(0, Number(start) || 0)
  const to = Math.min(messages.length, end === undefined || end === null ? messages.length : Number(end))
  for (let i = from; i < to; i += 1) {
    if (isUnloadedMessage(messages[i])) return true
  }
  return false
}

/** Collect indices of sparse holes or stub floors within [start, end). */
export function unloadedMessageIndices(messages, start = 0, end = messages?.length ?? 0) {
  if (!Array.isArray(messages)) return []
  const from = Math.max(0, Number(start) || 0)
  const to = Math.min(messages.length, end === undefined || end === null ? messages.length : Number(end))
  const indices = []
  for (let i = from; i < to; i += 1) {
    if (isUnloadedMessage(messages[i])) indices.push(i)
  }
  return indices
}

/**
 * Merge newly loaded rows into a sparse/stub message list.
 * Preserves the scoped-messages marker if any unloaded floor remains, and
 * promotes to a plain dense array once every floor in [0, length) is loaded.
 */
export function fillScopedMessages(messages, filledEntries = []) {
  if (!Array.isArray(messages)) return []
  const entries = new Map()
  if (scoped.get(messages) === 'sparse') {
    for (const key of Object.keys(messages)) {
      const idx = Number(key)
      if (Number.isSafeInteger(idx) && idx >= 0 && idx < messages.length) {
        entries.set(idx, messages[idx])
      }
    }
  } else {
    for (let i = 0; i < messages.length; i += 1) {
      if (i in messages && messages[i] !== undefined) entries.set(i, messages[i])
    }
  }
  for (const [idx, row] of filledEntries) {
    if (Number.isSafeInteger(idx) && idx >= 0 && idx < messages.length) {
      entries.set(idx, row)
    }
  }
  let complete = entries.size === messages.length
  if (complete) {
    for (let i = 0; i < messages.length; i += 1) {
      if (isUnloadedMessage(entries.get(i))) { complete = false; break }
    }
  }
  if (complete) {
    const dense = new Array(messages.length)
    for (let i = 0; i < messages.length; i += 1) dense[i] = entries.get(i)
    return dense
  }
  return createScopedMessages(messages.length, [...entries.entries()])
}

export function createScopedMessages(length, entries = [], readBase) {
  if (!Number.isSafeInteger(length) || length < 0 || length > 0xffffffff) throw new Error('Invalid message count')
  const owned = new Map()
  for (const [id, row] of entries) {
    if (!Number.isSafeInteger(id) || id < 0 || id >= length) throw new Error('Invalid scoped floor')
    owned.set(String(id), row)
  }
  const index = key => typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) && Number(key) < length
  const proxy = new Proxy([], {
    get(target, key, receiver) {
      if (key === 'length') return length
      if (index(key)) return owned.has(key) ? owned.get(key) : readBase?.(Number(key))
      return Reflect.get(target, key, receiver)
    },
    has(target, key) { return index(key) ? owned.has(key) || Boolean(readBase) : Reflect.has(target, key) },
    set(_target, key, value) {
      if (key === 'length' && value === length) return true
      if (!index(key)) throw new Error('Scoped messages cannot change history membership')
      owned.set(key, value)
      return true
    },
    ownKeys() { return [...owned.keys(), 'length'] },
    getOwnPropertyDescriptor(target, key) {
      if (owned.has(key)) return {value:owned.get(key),enumerable:true,writable:true,configurable:true}
      const descriptor = Reflect.getOwnPropertyDescriptor(target,key)
      return key === 'length' ? {...descriptor,value:length} : descriptor
    },
    deleteProperty() { throw new Error('Scoped messages cannot delete history') }
  })
  scoped.set(proxy, readBase ? 'lazy' : 'sparse')
  return proxy
}
