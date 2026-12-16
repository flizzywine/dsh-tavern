import { createTavernRegexEngine } from './tavern-regex-engine.js'

// Host projections and Helper iframes use the same replacement implementation.
const { applyTavernRegexText } = createTavernRegexEngine()

function hasWorldbookRegexScripts(scripts) {
  return (Array.isArray(scripts) ? scripts : []).some(script => (
    script
    && script.disabled !== true
    && script.enabled !== false
    && Array.isArray(script.placement)
    && script.placement.map(Number).includes(5)
  ))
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

export { applyTavernRegexText, applyWorldbookRegex, hasWorldbookRegexScripts }
