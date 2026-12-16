// The background task pipeline (Wiki「设计：background-task-pipeline」).
//
// Settlement items: work that rides on the main settlement's single model call. Tavern's own
// items come first, then the plugins' tools and notes. Each settlement uses the same list
// of available plugin tools for registration and task text.

import { AsyncLocalStorage } from 'node:async_hooks'
import { promptSection } from './prompt-section.js'

// Private stage access, not part of a plugin's {gameId, turn} contract. A retry can reuse both fields.
const toolRun = new AsyncLocalStorage()
export const settlementToolContext = () => toolRun.getStore()?.current
export async function withSettlementTools(snapshot, signal, run) {
  const scope = { current: { snapshot, signal } }
  try { return await toolRun.run(scope, run) }
  finally { scope.current = null }
}

function isPluginToolResultOk(raw) {
  if (typeof raw !== 'string') return Boolean(raw && typeof raw === 'object' ? raw.ok !== false : raw !== false)
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{')) return true
  try {
    const parsed = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.ok === false) return false
  } catch {}
  return true
}

function pluginText(names, notes) {
  if (!notes.length && !names.available.length) return ''
  const requiredSet = new Set(names.required || [])
  const required = names.available.filter(name => requiredSet.has(name))
  const optional = names.available.filter(name => !requiredSet.has(name))
  const toolLine = !names.available.length ? [] : required.length
    ? ['Plugin tools available this turn: ' + names.available.join('、') +
      '. Required this turn: ' + required.join('、') +
      (optional.length ? '. Optional: ' + optional.join('、') : '') +
      ". This list is current; earlier turns where they were off or failed no longer apply. You must call every required plugin tool successfully before finishing this turn (you may call them before, alongside, or after submitting this turn's settlement); a plugin tool failure doesn't affect the main settlement."]
    : ['Plugin tools available this turn: ' + names.available.join('、') + ". This list is current; earlier turns where they were off or failed no longer apply. Call them as needed before submitting this turn's settlement; a plugin tool failure doesn't affect it."]
  return promptSection('plugin_task', promptSection('plugin_settlement', [
    ...toolLine,
    ...notes.map(note => note.text)].join('\n\n')))
}

/**
 * @param {object} input
 * @param {() => Array} input.items Tavern's own items: { tools(), has(name), section(context), call(name, args, context), wanted?() }
 * @param {() => object|null} input.plugins the plugin layer's settlement seam (plugin-api.js `settlement`)
 */
export function createSettlementItems({ items = () => [], plugins = () => null } = {}) {
  const own = () => (items() || []).filter(Boolean)

  return Object.freeze({
    /** Whether a standalone item needs the settlement to run. */
    async wanted(context = {}) {
      for (const item of own()) if (typeof item.wanted === 'function' && await item.wanted(context)) return true
      return Boolean(await plugins()?.wanted?.(context))
    },
    /** One settlement run's dispatcher; plugin tools are refused once the run has submitted. */
    calls(context, { stopped = () => false, onResult } = {}) {
      const group = plugins()
      const pluginCall = group ? group.calls(context) : null
      // Native tool execution can enter through a different async chain. Keep the registering run, even after cancellation.
      const scope = toolRun.getStore()
      return async function call(name, args) {
        const item = own().find(entry => entry.has(name))
        if (item) return item.call(name, args, context)
        if (!pluginCall) return undefined
        if (stopped()) return JSON.stringify({ ok: false, retryable: false, message: '当前任务已经提交完成，请结束本轮。插件工具请在提交结算之前调用。' })
        const result = await toolRun.run(scope, pluginCall, name, args)
        onResult?.(name, result, isPluginToolResultOk(result))
        return result
      }
    },
    /** Resolve the tool definitions and task text together, in stable order. */
    async prepare(context) {
      const group = plugins(), items = own()
      const pluginTools = await group?.tools(context) ?? []
      const notes = await group?.sections(context) ?? []
      const parts = []
      const required = pluginTools.filter(tool => tool.required === true).map(tool => tool.name)
      for (const item of items) parts.push(await item.section(context).catch(() => ''))
      parts.push(pluginText({ available: pluginTools.map(tool => tool.name), required }, notes))
      return { tools: [...items.flatMap(item => item.tools()), ...pluginTools], required, text: parts.filter(Boolean).join('\n\n') }
    }
  })
}

/**
 * One turn's pipeline: stages run in order, each only when its condition holds.
 * The settlement job runs the closing stage (onSettled) once these are done and not stopped.
 */
export async function runPipelineStages(stages) {
  for (const stage of stages) {
    if (typeof stage.when === 'function' && !await stage.when()) continue
    await stage.run()
  }
}
