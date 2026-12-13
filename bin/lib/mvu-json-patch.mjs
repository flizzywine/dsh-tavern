import { generateSchema } from '../../tavern-plugin/lib/domain/mvu-schema.generated.js'
import { pointerSegments } from '../../tavern-plugin/lib/domain/mvu-write-gate.js'

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function extractPatchOperations(command) {
  const match = /<JSONPatch>\s*([\s\S]*?)\s*<\/JSONPatch>/i.exec(String(command || ''))
  if (!match) throw new Error('MVU 命令中缺少 <JSONPatch> 块')
  const parsed = JSON.parse(match[1])
  if (!Array.isArray(parsed)) throw new Error('<JSONPatch> 内容必须是数组')
  return parsed
}

function resolveContainer(root, segments) {
  let parent = root
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]
    if (parent === null || parent === undefined || typeof parent !== 'object') return null
    if (Array.isArray(parent)) {
      const idx = Number(key)
      if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) return null
      parent = parent[idx]
    } else {
      if (!Object.hasOwn(parent, key)) return null
      parent = parent[key]
    }
  }
  return parent
}

function checkExtensible(schema, segments) {
  if (!isPlainObject(schema) || schema.type !== 'object') return true
  let node = schema
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]
    if (!isPlainObject(node)) return true
    if (node.type === 'object') {
      node = node.properties?.[seg]
    } else if (node.type === 'array') {
      node = node.elementType
    } else {
      return true
    }
  }
  if (!isPlainObject(node) || node.type !== 'object') return true
  const key = segments.at(-1)
  if (Object.hasOwn(node.properties || {}, key)) return true
  return node.extensible === true
}

/**
 * Apply an array of official MVU JSON Patch operations (paths relative to stat_data)
 * to a cloned stat_data object. Returns { statData, diagnostics }.
 */
export function applyMvuOperations(baseStatData, operations, schema = null) {
  const statData = clone(isPlainObject(baseStatData) ? baseStatData : {})
  const diagnostics = []

  for (const op of Array.isArray(operations) ? operations : []) {
    if (!op || typeof op !== 'object') continue
    const kind = String(op.op || '').toLowerCase()
    const rawPath = String(op.path || '')
    const segments = pointerSegments(rawPath.startsWith('/stat_data/') ? rawPath.slice('/stat_data'.length) : rawPath)
    if (!segments.length) {
      diagnostics.push(`忽略根路径操作: ${kind} ${rawPath}`)
      continue
    }
    const parent = resolveContainer(statData, segments)
    const leafKey = segments.at(-1)
    if (!parent || typeof parent !== 'object') {
      diagnostics.push(`路径父级不存在，忽略: ${kind} ${rawPath}`)
      continue
    }

    if (kind === 'replace') {
      if (Array.isArray(parent)) {
        const idx = Number(leafKey)
        if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) {
          diagnostics.push(`数组索引越界: ${rawPath}`)
          continue
        }
        parent[idx] = clone(op.value)
      } else {
        if (!Object.hasOwn(parent, leafKey)) {
          diagnostics.push(`replace 目标不存在: ${rawPath}`)
          continue
        }
        parent[leafKey] = clone(op.value)
      }
      continue
    }

    if (kind === 'insert' || kind === 'add') {
      if (Array.isArray(parent)) {
        if (leafKey === '-') {
          parent.push(clone(op.value))
        } else {
          const idx = Number(leafKey)
          if (!Number.isInteger(idx) || idx < 0 || idx > parent.length) {
            diagnostics.push(`数组插入索引无效: ${rawPath}`)
            continue
          }
          parent.splice(idx, 0, clone(op.value))
        }
      } else {
        if (!Object.hasOwn(parent, leafKey) && schema && !checkExtensible(schema, segments)) {
          diagnostics.push(`对象不可扩展，拒收新键: ${rawPath}`)
          continue
        }
        parent[leafKey] = clone(op.value)
      }
      continue
    }

    if (kind === 'delta') {
      const target = Array.isArray(parent) ? parent[Number(leafKey)] : parent[leafKey]
      if (typeof target !== 'number' || !Number.isFinite(target) || typeof op.value !== 'number' || !Number.isFinite(op.value)) {
        diagnostics.push(`delta 目标或增量不是有限数字: ${rawPath}`)
        continue
      }
      const next = Number((target + op.value).toPrecision(12))
      if (Array.isArray(parent)) parent[Number(leafKey)] = next
      else parent[leafKey] = next
      continue
    }

    if (kind === 'remove') {
      if (Array.isArray(parent)) {
        const idx = Number(leafKey)
        if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) {
          diagnostics.push(`数组删除索引越界: ${rawPath}`)
          continue
        }
        parent.splice(idx, 1)
      } else {
        if (!Object.hasOwn(parent, leafKey)) {
          diagnostics.push(`remove 目标不存在: ${rawPath}`)
          continue
        }
        delete parent[leafKey]
      }
      continue
    }

    if (kind === 'move') {
      const rawFrom = String(op.from || '')
      const fromSegments = pointerSegments(rawFrom.startsWith('/stat_data/') ? rawFrom.slice('/stat_data'.length) : rawFrom)
      const fromParent = resolveContainer(statData, fromSegments)
      const fromKey = fromSegments.at(-1)
      if (!fromParent || typeof fromParent !== 'object') {
        diagnostics.push(`move 来源父级不存在: ${rawFrom}`)
        continue
      }
      let moved
      if (Array.isArray(fromParent)) {
        const idx = Number(fromKey)
        if (!Number.isInteger(idx) || idx < 0 || idx >= fromParent.length) continue
        moved = fromParent.splice(idx, 1)[0]
      } else {
        if (!Object.hasOwn(fromParent, fromKey)) continue
        moved = fromParent[fromKey]
        delete fromParent[fromKey]
      }
      if (Array.isArray(parent)) {
        if (leafKey === '-') parent.push(moved)
        else parent.splice(Number(leafKey), 0, moved)
      } else {
        parent[leafKey] = moved
      }
    }
  }

  return { statData, diagnostics }
}

/**
 * Create an in-process MVU runtime adapter compatible with `createMvuSettlementModule`.
 * Executes real JSON Patch commands, regenerates MVU schema, runs `request.validate`,
 * and rolls back on failure with `retryable: true` (supporting segmented retry).
 */
export function createLocalMvuRuntime() {
  return {
    async settleMvuUpdate(request) {
      const before = clone(request.baselineVariables || { stat_data: {}, schema: {} })
      const operations = extractPatchOperations(request.command)
      const baseSchema = isPlainObject(before.schema) ? clone(before.schema) : null
      const { statData, diagnostics } = applyMvuOperations(before.stat_data || {}, operations, baseSchema)
      const nextSchema = generateSchema(clone(statData), baseSchema || undefined)
      const candidate = {
        ...before,
        stat_data: statData,
        schema: nextSchema,
      }
      const validation = typeof request.validate === 'function'
        ? await request.validate({ before, after: candidate })
        : { changes: [], sideEffects: [], failures: [], segments: [], warnings: [] }
      const rejected = Array.isArray(validation?.failures) && validation.failures.length > 0
      return {
        variables: rejected ? before : candidate,
        validation,
        rejected,
        retryable: rejected,
        diagnostics,
      }
    },
  }
}
