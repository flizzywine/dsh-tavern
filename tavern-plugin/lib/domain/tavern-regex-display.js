import { createTavernRegexEngine } from './tavern-regex-engine.js'

// Host projections and Helper iframes use the same replacement implementation.
const { applyTavernRegexText } = createTavernRegexEngine()

function isWorldbookRegexScript(script) {
  return script && script.disabled !== true && script.enabled !== false
    && Array.isArray(script.placement) && script.placement.map(Number).includes(5)
}

function hasWorldbookRegexScripts(scripts) {
  return Array.isArray(scripts) && scripts.some(isWorldbookRegexScript)
}

function applyWorldbookRegex(body, options = {}) {
  const source = typeof body === 'string' ? body : String(body ?? '')
  if (!source || !hasWorldbookRegexScripts(options.regexScripts)) return source
  return applyTavernRegexText(source, options.regexScripts, {
    placement: 5,
    isMarkdown: false,
    isEdit: false,
    depth: options.depth ?? 0,
    ignoreDepth: Boolean(options.ignoreDepth),
    charName: options.charName,
    userName: options.userName,
    macroState: options.macroState,
  }).text
}

// Receipts predating beforeRegex are usable as input only if they were unfiltered.
// Never feed an old replacement into a new rule, or treat it as unfiltered after a toggle.
function replayWorldbookRegex(receipt, options, oldVersion = receipt.regexVersion) {
  if (receipt.beforeRegex === undefined && oldVersion) return oldVersion === options.regexVersion ? receipt.text : ''
  return applyWorldbookRegex(receipt.beforeRegex ?? receipt.text, options).trim()
}

export { applyTavernRegexText, applyWorldbookRegex, hasWorldbookRegexScripts, isWorldbookRegexScript, replayWorldbookRegex }
