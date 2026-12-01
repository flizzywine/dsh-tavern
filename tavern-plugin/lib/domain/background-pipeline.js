// The background task pipeline (Wiki「设计：background-task-pipeline」).
//
// Settlement items: work that rides on the main settlement's single model call. Tavern's own
// items come first, then the enabled plugins' tools and notes.

import { promptSection } from './prompt-section.js'

function pluginText(names, notes) {
  if (!notes.length && !names.available.length) return ''
  return promptSection('plugin_task', promptSection('plugin_settlement', [
    ...(names.available.length ? ['Plugin tools available this turn: ' + names.available.join('、') + ". This list is current; earlier turns where they were off or failed no longer apply. Call them as needed before submitting this turn's settlement; a plugin tool failure doesn't affect it."] : []),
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
    /** Every item's tools, in the fixed order of the cached prefix. */
    tools() { return [...own().flatMap(item => item.tools()), ...(plugins()?.tools() || [])] },
    async pluginToolNames(context) { return await plugins()?.toolNames(context) ?? { available: [], unavailable: [] } },
    has(name) { return own().some(item => item.has(name)) || Boolean(plugins()?.has(name)) },
    /** Whether a standalone item needs the settlement to run. */
    async wanted(context = {}) {
      for (const item of own()) if (typeof item.wanted === 'function' && await item.wanted(context)) return true
      return false
    },
    /** One settlement run's dispatcher; plugin tools are refused once the run has submitted. */
    calls(context, { stopped = () => false } = {}) {
      const group = plugins()
      const pluginCall = group ? group.calls(context) : null
      return async function call(name, args) {
        const item = own().find(entry => entry.has(name))
        if (item) return item.call(name, args, context)
        if (!pluginCall || !group.has(name)) return undefined
        if (stopped()) return JSON.stringify({ ok: false, retryable: false, message: '当前任务已经提交完成，请结束本轮。插件工具请在提交结算之前调用。' })
        return pluginCall(name, args)
      }
    },
    /** This turn's notes: each Tavern item, then the plugins' tools and notes. */
    async text(context) {
      const group = plugins()
      const notes = group ? await group.sections(context) : []
      const parts = []
      for (const item of own()) parts.push(await item.section(context).catch(() => ''))
      const names = group ? await group.toolNames(context) : { available: [], unavailable: [] }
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

export function createLedgerItem({ rules }) {
  return Object.freeze({
    id: 'tavern.ledger',
    trigger: 'manual',
    requirement: 'This is a ledger update the player started manually. The ledger is a memo for the player, and the next story turn reads it once after the update. ',
    rules,
    protocol: ({ from, through }) => 'Read the given story (turns ' + from + '–' + through + '), compare it with the current ledger, and call ledger_submit once with the changes that story brings; submit {} if nothing changed. Leave story text and variables untouched.',
    system(range) { return this.requirement + this.protocol(range) + '\n\n' + this.rules }
  })
}
