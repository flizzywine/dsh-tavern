// In-memory DeepSeek non-streaming patch for read-only hosts (such as Desktop app.asar).
// Writable CLI hosts patch @deepseek-ai/dsh-llm-deepseek on disk at install time; when
// DEEPSEEK_STREAM_OPTION_MARKER is already present, this installer returns a no-op cleanup.
// Otherwise it patches the host's DeepSeekAdapter in memory and restores original property
// descriptors on dispose. Official dependency files stay untouched.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { DEEPSEEK_STREAM_OPTION_MARKER, patchDeepSeekStreamSource } from './deepseek-stream-option.js'
import { hostRequireCandidates } from './host-package-resolution.js'
import { defaultHostRequire } from './host-session-patch.js'

const PACKAGE = '@deepseek-ai/dsh-llm-deepseek'
const installed = new WeakMap()
const preparing = new WeakMap()
const noPatch = () => {}

async function resolveHostRequire(hostRequire, persistence) {
  if (hostRequire) return hostRequire
  try {
    return await defaultHostRequire(persistence)
  } catch (error) {
    const { resolvable } = hostRequireCandidates({ names: [PACKAGE] })
    if (resolvable.length) return resolvable[0].require
    throw error
  }
}

function rewriteModuleSpecifiers(source, entry) {
  const localRequire = createRequire(entry)
  const resolveSpecifier = specifier =>
    /^(?:node:|file:|data:)/.test(specifier)
      ? specifier
      : pathToFileURL(localRequire.resolve(specifier)).href
  return source
    .replace(
      /(^|[\n;])([ \t]*(?:import|export)\s*(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s*from\s*)(['"])([^'"]+)\3/g,
      (_, lead, prefix, _quote, specifier) => `${lead}${prefix}${JSON.stringify(resolveSpecifier(specifier))}`,
    )
    .replace(
      /(^|[\n;])([ \t]*import\s*)(['"])([^'"]+)\3/g,
      (_, lead, prefix, _quote, specifier) => `${lead}${prefix}${JSON.stringify(resolveSpecifier(specifier))}`,
    )
    .replace(
      /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
      (_, _quote, specifier) => `import(${JSON.stringify(resolveSpecifier(specifier))})`,
    )
    .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(entry).href))
}

async function preparePatch(entry, source, prototype) {
  const result = patchDeepSeekStreamSource(source)
  if (result.status === 'patched') return null
  assert.equal(result.status, 'applied', 'DeepSeek 非流式补丁：宿主源码锚点不匹配')
  const modified = rewriteModuleSpecifiers(result.text, entry)
  const patchedModule = await import('data:text/javascript;base64,' + Buffer.from(modified).toString('base64'))
  const Patched = patchedModule.DeepSeekAdapter || patchedModule.default
  assert.equal(typeof Patched, 'function', 'DeepSeek 非流式补丁：缺少 DeepSeekAdapter 导出')
  const targetNames = []
  if (typeof prototype.generate === 'function' && typeof Patched.prototype.generate === 'function') {
    targetNames.push('generate')
    if (typeof prototype.request === 'function' && typeof Patched.prototype.request === 'function') {
      targetNames.push('request')
    }
  } else if (typeof prototype.stream === 'function' && typeof Patched.prototype.stream === 'function') {
    targetNames.push('stream')
    if (typeof prototype.request === 'function' && typeof Patched.prototype.request === 'function') {
      targetNames.push('request')
    }
  }
  assert.ok(targetNames.length > 0, 'DeepSeek 非流式补丁：缺少可替换的 generate/stream 方法')
  return targetNames.map(name => ({
    name,
    original: Object.getOwnPropertyDescriptor(prototype, name),
    patched: Patched.prototype[name],
  }))
}

export async function installHostDeepSeekStreamPatch({ hostRequire, persistence } = {}) {
  const require = await resolveHostRequire(hostRequire, persistence)
  const entry = require.resolve(PACKAGE)
  const source = await readFile(entry, 'utf8')
  if (source.includes(DEEPSEEK_STREAM_OPTION_MARKER)) return noPatch
  const loaded = await import(pathToFileURL(entry).href)
  const LiveAdapter = loaded.DeepSeekAdapter || loaded.default
  assert.equal(typeof LiveAdapter, 'function', 'DeepSeek 非流式补丁：宿主模块缺少 DeepSeekAdapter')
  const prototype = LiveAdapter.prototype
  let record = installed.get(prototype)
  if (!record) {
    let pending = preparing.get(prototype)
    if (!pending) {
      pending = preparePatch(entry, source, prototype).then(entries => {
        const prepared = { entries, users: 0 }
        if (entries) {
          for (const item of entries) {
            Object.defineProperty(prototype, item.name, { ...item.original, value: item.patched })
          }
        }
        installed.set(prototype, prepared)
        return prepared
      }).finally(() => preparing.delete(prototype))
      preparing.set(prototype, pending)
    }
    record = await pending
  }
  if (!record.entries) return noPatch
  record.users++
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (--record.users) return
    for (const item of record.entries) {
      if (prototype[item.name] === item.patched) {
        Object.defineProperty(prototype, item.name, item.original)
      }
    }
    installed.delete(prototype)
  }
}
