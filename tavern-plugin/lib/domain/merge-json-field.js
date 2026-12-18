import { isDeepStrictEqual } from 'node:util'

const isPlainObj = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const MISSING = Symbol('missing')
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

// A reader can submit an entire JSON document. Only fields changed since
// that read are edits. Arrays are atomic and overlapping edits conflict.
export function mergeJsonField(base, current, desired) {
  if (isDeepStrictEqual(base, desired)) return { ok: true, value: current }
  if (isDeepStrictEqual(base, current)) return { ok: true, value: desired }
  if (isDeepStrictEqual(current, desired)) return { ok: true, value: desired }
  if (base !== MISSING && current !== MISSING && desired !== MISSING
    && isPlainObj(base) && isPlainObj(current) && isPlainObj(desired)) {
    const merged = {}
    for (const key of new Set([...Object.keys(base), ...Object.keys(current), ...Object.keys(desired)])) {
      if (UNSAFE_KEYS.has(key)) continue
      const value = mergeJsonField(
        Object.hasOwn(base, key) ? base[key] : MISSING,
        Object.hasOwn(current, key) ? current[key] : MISSING,
        Object.hasOwn(desired, key) ? desired[key] : MISSING,
      )
      if (!value.ok) return value
      if (value.value !== MISSING) merged[key] = structuredClone(value.value)
    }
    return { ok: true, value: merged }
  }
  return { ok: false }
}
