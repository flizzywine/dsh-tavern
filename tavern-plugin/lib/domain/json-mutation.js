import { cloneJsonLike, normalizeJsonCopy } from './copy-json-tree.js'

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  return value === undefined ? undefined : cloneJsonLike(value)
}

// A change is persisted through the JSON state tree, which rejects any value
// its JSON round-trip cannot reproduce. Normalize to the JSON contract here so
// an undefined member, NaN, Date or class instance becomes the value the store
// would read back instead of aborting the whole write transaction.
function jsonValue(value) {
  if (value === undefined) return undefined
  try {
    return normalizeJsonCopy(value)
  } catch (error) {
    throw new Error('JSON 变更只能包含可序列化值: ' + (error?.message || error), {cause: error})
  }
}

function pathLabel(path) {
  return path.length === 0 ? '<root>' : path.map(String).join('.')
}

function assertPath(path) {
  if (!Array.isArray(path)) throw new Error('JSON mutation path 必须是数组')
  for (const part of path) {
    if (typeof part !== 'string' && (!Number.isSafeInteger(part) || part < 0)) {
      throw new Error('JSON mutation path 包含非法节点: ' + String(part))
    }
  }
}

function sortRangeByDepth(changes, start, depth) {
  if (changes.length - start <= 1) return
  let sorted = true
  for (let i = start + 1; i < changes.length; i++) {
    if (changes[i - 1].path[depth] > changes[i].path[depth]) { sorted = false; break }
  }
  if (!sorted) {
    const slice = changes.slice(start).sort((a, b) => a.path[depth] < b.path[depth] ? -1 : a.path[depth] > b.path[depth] ? 1 : 0)
    for (let i = 0; i < slice.length; i++) changes[start + i] = slice[i]
  }
}

function diffValue(before, after, path, changes) {
  if (Object.is(before, after)) return
  if (Array.isArray(before) && Array.isArray(after)) {
    const common = Math.min(before.length, after.length)
    for (let index = 0; index < common; index++) {
      path.push(index)
      diffValue(before[index], after[index], path, changes)
      path.pop()
    }
    if (after.length > before.length) {
      changes.push({ op: 'splice', path: path.slice(), index: before.length, deleteCount: 0, items: clone(after.slice(before.length)) })
    } else if (after.length < before.length) {
      changes.push({ op: 'splice', path: path.slice(), index: after.length, deleteCount: before.length - after.length, items: [] })
    }
    return
  }
  if (object(before) && object(after)) {
    const start = changes.length, depth = path.length
    for (const key in before) {
      if (!Object.hasOwn(before, key)) continue
      path.push(key)
      if (!Object.hasOwn(after, key)) changes.push({ op: 'delete', path: path.slice() })
      else diffValue(before[key], after[key], path, changes)
      path.pop()
    }
    for (const key in after) {
      if (!Object.hasOwn(after, key) || Object.hasOwn(before, key)) continue
      path.push(key)
      changes.push({ op: 'set', path: path.slice(), value: clone(after[key]) })
      path.pop()
    }
    sortRangeByDepth(changes, start, depth)
    return
  }
  changes.push({ op: 'set', path: path.slice(), value: clone(after) })
}

/** Diff storage-owned trees that have already crossed the JSON normalization boundary. */
export function diffNormalizedJson(before, after) {
  const changes = []
  diffValue(before, after, [], changes)
  return changes
}

function isPlainJsonObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return (proto === Object.prototype || proto === null) && typeof value.toJSON !== 'function'
}

function isJsonOmitted(value) {
  return value === undefined || typeof value === 'function' || typeof value === 'symbol'
}

function isSimplePrimitive(value) {
  return value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
}

function diffRawValue(before, after, path, changes) {
  if (Object.is(before, after)) return
  if (isSimplePrimitive(before) && isSimplePrimitive(after)) {
    // JSON normalization collapses -0 and +0 to 0.
    if (before === after) return
    changes.push({ op: 'set', path: path.slice(), value: after === 0 ? 0 : after })
    return
  }
  if (Array.isArray(before) && Array.isArray(after) && typeof before.toJSON !== 'function' && typeof after.toJSON !== 'function') {
    const common = Math.min(before.length, after.length)
    for (let index = 0; index < common; index++) {
      const b = isJsonOmitted(before[index]) ? null : before[index]
      const a = isJsonOmitted(after[index]) ? null : after[index]
      if (Object.is(b, a)) continue
      path.push(index)
      diffRawValue(b, a, path, changes)
      path.pop()
    }
    if (after.length > before.length) {
      changes.push({ op: 'splice', path: path.slice(), index: before.length, deleteCount: 0, items: jsonValue(after.slice(before.length)) })
    } else if (after.length < before.length) {
      changes.push({ op: 'splice', path: path.slice(), index: after.length, deleteCount: before.length - after.length, items: [] })
    }
    return
  }
  if (isPlainJsonObject(before) && isPlainJsonObject(after)) {
    const start = changes.length, depth = path.length
    for (const key in before) {
      if (!Object.hasOwn(before, key)) continue
      const bVal = before[key]
      if (isJsonOmitted(bVal)) continue
      const inAfter = Object.hasOwn(after, key) && !isJsonOmitted(after[key])
      path.push(key)
      if (!inAfter) changes.push({ op: 'delete', path: path.slice() })
      else diffRawValue(bVal, after[key], path, changes)
      path.pop()
    }
    for (const key in after) {
      if (!Object.hasOwn(after, key)) continue
      const aVal = after[key]
      if (isJsonOmitted(aVal)) continue
      if (Object.hasOwn(before, key) && !isJsonOmitted(before[key])) continue
      path.push(key)
      changes.push({ op: 'set', path: path.slice(), value: jsonValue(aVal) })
      path.pop()
    }
    sortRangeByDepth(changes, start, depth)
    return
  }
  diffValue(jsonValue(before), jsonValue(after), path, changes)
}

/** Create readable path mutations without carrying unchanged JSON subtrees. */
export function diffJson(before, after) {
  const changes = []
  diffRawValue(before, after, [], changes)
  return changes
}

function parentAt(root, path) {
  let value = root
  for (let index = 0; index < path.length - 1; index++) {
    const part = path[index]
    if (value === null || typeof value !== 'object') throw new Error('JSON mutation 找不到路径: ' + pathLabel(path.slice(0, index + 1)))
    if (!Object.hasOwn(value, part)) throw new Error('JSON mutation 找不到路径: ' + pathLabel(path.slice(0, index + 1)))
    value = value[part]
  }
  return value
}

function valueAt(root, path) {
  let value = root
  for (let index = 0; index < path.length; index++) {
    const part = path[index]
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) {
      throw new Error('JSON mutation 找不到路径: ' + pathLabel(path.slice(0, index + 1)))
    }
    value = value[part]
  }
  return value
}

function setValue(root, path, value) {
  if (path.length === 0) return clone(value)
  const parent = parentAt(root, path)
  if (parent === null || typeof parent !== 'object') throw new Error('JSON mutation 无法设置路径: ' + pathLabel(path))
  parent[path[path.length - 1]] = clone(value)
  return root
}

function deleteValue(root, path) {
  if (path.length === 0) throw new Error('JSON mutation 不允许删除 root')
  const parent = parentAt(root, path)
  if (parent === null || typeof parent !== 'object') throw new Error('JSON mutation 无法删除路径: ' + pathLabel(path))
  if (!Object.hasOwn(parent, path[path.length - 1])) throw new Error('JSON mutation 找不到待删除路径: ' + pathLabel(path))
  if (Array.isArray(parent)) throw new Error('JSON mutation 必须使用 splice 删除数组元素: ' + pathLabel(path))
  delete parent[path[path.length - 1]]
  return root
}

function spliceValue(root, change) {
  const target = valueAt(root, change.path)
  if (!Array.isArray(target)) throw new Error('JSON mutation splice 目标不是数组: ' + pathLabel(change.path))
  const index = Number(change.index)
  const deleteCount = Number(change.deleteCount)
  if (!Number.isSafeInteger(index) || index < 0 || index > target.length) throw new Error('JSON mutation splice index 非法: ' + String(change.index))
  if (!Number.isSafeInteger(deleteCount) || deleteCount < 0 || index + deleteCount > target.length) throw new Error('JSON mutation splice deleteCount 非法: ' + String(change.deleteCount))
  const items = Array.isArray(change.items) ? clone(change.items) : []
  target.splice(index, deleteCount, ...items)
  return root
}

/** Apply one mutation frame to a cloned JSON value. */
export function applyJsonChanges(input, changes) {
  let result = clone(input)
  if (!Array.isArray(changes)) throw new Error('JSON mutation changes 必须是数组')
  for (const change of changes) {
    if (change === null || typeof change !== 'object') throw new Error('JSON mutation change 不合法')
    assertPath(change.path)
    if (change.op === 'set') result = setValue(result, change.path, change.value)
    else if (change.op === 'delete') result = deleteValue(result, change.path)
    else if (change.op === 'splice') result = spliceValue(result, change)
    else throw new Error('未知 JSON mutation op: ' + String(change.op))
  }
  return result
}

/** Internal immutable update: copy ancestors and changed values, share untouched branches. */
export function applyJsonChangesShared(input, changes) {
  let result = input
  // Reuse only ancestors allocated by this batch, never caller-owned nodes.
  const owned = new WeakSet()
  for (const change of changes) {
    assertPath(change.path)
    if (change.path.includes('__proto__')) throw new Error('Invalid mutation path')
    const visit = (value, depth) => {
      if (depth === change.path.length) {
        if (change.op === 'set') return clone(change.value)
        // A splice changes array membership, not the untouched elements. Keep
        // internal immutable rows shared and detach only newly supplied items.
        if (change.op === 'splice' && Array.isArray(value)) {
          const target = owned.has(value) ? value : value.slice()
          owned.add(target)
          return spliceValue(target, { ...change, path: [] })
        }
        return applyJsonChanges(value, [{...change,path:[]}])
      }
      if (!value || typeof value !== 'object') throw new Error('Missing mutation parent')
      const key=change.path[depth]
      const next=owned.has(value)?value:(Array.isArray(value)?value.slice():{...value})
      owned.add(next)
      if(depth===change.path.length-1) {
        if(change.op==='delete') {
          if(Array.isArray(value)||!Object.hasOwn(value,key))throw new Error('Invalid delete')
          delete next[key]
        } else Object.defineProperty(next,key,{value:visit(value[key],depth+1),enumerable:true,writable:true,configurable:true})
      } else {
        if(!Object.hasOwn(value,key))throw new Error('Missing mutation parent')
        Object.defineProperty(next,key,{value:visit(value[key],depth+1),enumerable:true,writable:true,configurable:true})
      }
      return next
    }
    result=visit(result,0)
  }
  return result
}
