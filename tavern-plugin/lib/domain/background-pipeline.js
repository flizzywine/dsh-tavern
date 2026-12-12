// The background task pipeline (Wiki「设计：background-task-pipeline」).
//
// Settlement items: work that rides on the main settlement's single model call. Tavern's own
// items come first, then the plugins' tools and notes. Tool definitions are the game's own
// (a card plugin's tools only in its card's games) and sit in that game's background session
// prefix unchanged; which may be called this turn is stated in the per-turn task text.

import { promptSection } from './prompt-section.js'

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
    /** One game's item tools, in the fixed order of its cached prefix. */
    async tools(context) { return [...own().flatMap(item => item.tools()), ...(await plugins()?.tools(context) || [])] },
    async pluginToolNames(context) { return await plugins()?.toolNames(context) ?? { available: [], unavailable: [], required: [] } },
    has(name) { return own().some(item => item.has(name)) || Boolean(plugins()?.has(name)) },
    /** Whether a standalone item needs the settlement to run. */
    async wanted(context = {}) {
      for (const item of own()) if (typeof item.wanted === 'function' && await item.wanted(context)) return true
      return false
    },
    /** One settlement run's dispatcher; plugin tools are refused once the run has submitted. */
    calls(context, { stopped = () => false, onResult } = {}) {
      const group = plugins()
      const pluginCall = group ? group.calls(context) : null
      return async function call(name, args) {
        const item = own().find(entry => entry.has(name))
        if (item) return item.call(name, args, context)
        if (!pluginCall || !group.has(name)) return undefined
        if (stopped()) return JSON.stringify({ ok: false, retryable: false, message: '当前任务已经提交完成，请结束本轮。插件工具请在提交结算之前调用。' })
        const result = await pluginCall(name, args)
        onResult?.(name, result, isPluginToolResultOk(result))
        return result
      }
    },
    /** This turn's notes: each Tavern item, then the plugins' tools and notes. */
    async text(context) {
      const group = plugins()
      const notes = group ? await group.sections(context) : []
      const parts = []
      for (const item of own()) parts.push(await item.section(context).catch(() => ''))
      const names = group ? await group.toolNames(context) : { available: [], unavailable: [], required: [] }
      parts.push(pluginText(names, notes))
      return parts.filter(Boolean).join('\n\n')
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
