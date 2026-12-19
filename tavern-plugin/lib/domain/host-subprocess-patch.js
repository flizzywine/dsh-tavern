import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { defaultHostRequire } from './host-session-patch.js'

const PACKAGE = '@deepseek-ai/dsh-subprocess-local'
const installed = new WeakMap()
const preparing = new WeakMap()
const noPatch = () => {}

async function preparePatch(entry) {
  const source = await readFile(entry, 'utf8')
  const anchor = /\benv\s*:\s*runnerEnvironment\s*\(\s*WINDOWS_RUNNER_SELECTION\s*,\s*invocation\s*\)\s*,/g
  const matches = [...source.matchAll(anchor)]
  assert.equal(matches.length, 1, 'Windows subprocess patch: launcher target differs')
  const [{ 0: target, index }] = matches
  // Current hosts put windowsHide immediately before or after the runner environment.
  // A compressed runtime can spell boolean literals as !0 and !1.
  const property = String.raw`windowsHide\s*:\s*(true|false|!\s*[01])\s*,\s*`
  const before = new RegExp(`(?:[,{]\\s*)(${property})$`).exec(source.slice(0, index))
  const after = new RegExp(`^\\s*(${property})`).exec(source.slice(index + target.length))
  const existing = before || after
  if (existing && /^(?:true|!\s*0)$/.test(existing[2])) return null

  const localRequire = createRequire(entry)
  const insertion = before ? index - before[1].length : index + target.length
  const replaced = existing?.[1].length ?? 0
  const end = after ? index + target.length + after[0].length : insertion + replaced
  const modified = (source.slice(0, insertion) + 'windowsHide: true,' + source.slice(end))
    .replace(/\bfrom\s*(['"])([^'"]+)\1/g, (_, quote, specifier) => 'from ' + JSON.stringify(
      specifier.startsWith('node:') ? specifier : pathToFileURL(localRequire.resolve(specifier)).href))
    // The real URL lets the patched module resolve node-pty next to the native entry.
    .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(entry).href))
  assert.doesNotMatch(modified, /import\.meta\.url/, 'Windows subprocess patch: import.meta.url 未被改写')
  const { default: Patched } = await import('data:text/javascript;base64,' + Buffer.from(modified).toString('base64'))
  return Patched.prototype.spawn
}

// DSH's Windows Job launcher starts a Node runner with an IPC channel. From a
// detached web host it allocates a visible console unless windowsHide is set.
// Replace only ordinary spawn in memory; keep the native runner, Job ownership,
// disposal and interactive ConPTY paths. Official dependency files stay intact.
export async function installHostSubprocessPatch({ hostRequire, persistence, platform = process.platform } = {}) {
  if (platform !== 'win32') return () => {}
  const require = hostRequire || await defaultHostRequire(persistence)
  const entry = require.resolve(PACKAGE)
  const { default: Local } = await import(pathToFileURL(entry).href)
  const prototype = Local.prototype
  let record = installed.get(prototype)
  if (!record) {
    let pending = preparing.get(prototype)
    if (!pending) {
      pending = preparePatch(entry).then(patched => {
        const original = Object.getOwnPropertyDescriptor(prototype, 'spawn')
        const prepared = { original, patched, users: 0 }
        if (patched) Object.defineProperty(prototype, 'spawn', { ...original, value: patched })
        installed.set(prototype, prepared)
        return prepared
      }).finally(() => preparing.delete(prototype))
      preparing.set(prototype, pending)
    }
    record = await pending
  }
  if (!record.patched) return noPatch
  record.users++
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (--record.users) return
    if (prototype.spawn === record.patched) Object.defineProperty(prototype, 'spawn', record.original)
    installed.delete(prototype)
  }
}
