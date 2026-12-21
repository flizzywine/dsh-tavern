import { stripBubbleCodeQuote } from '../../src/client/bubble-line.cjs'
import { mayHaveDroppedLeadingStyle, mayHaveLegacyTemplateDamage, repairLegacyTemplateDisplay, restoreDroppedLeadingStyles } from './legacy-template-display-repair.js'
import { projectDisplayParts } from './display-source.js'
export { editableReplyParts, projectDisplayParts, hasHtmlCodeBlock, displayModeOf } from './display-source.js'
import { visibleTemplateDisplay, annotateTemplateStatusParts } from './template-variable-display.js'
import { createHash } from 'node:crypto'
import { applyTavernRegexText } from './tavern-regex-display.js'
import { encodeOpeningIdentity, replaceOpeningIdentities } from './opening-identity.js'
import { mvuStatusConfirmed } from './status-view-declaration.js'
import { stripStyleReferenceMarkup } from './style-reference-protocol.cjs'
import { mobileScaled } from './mobile-runtime.js'
import { registerWeakMemoryTrimmer } from './memory-budget.js'
import { stripHtmlMarkup } from './html-strip.js'
import { replaceDisplayAvatarMacros } from './avatar-macros.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

const INITVAR_BOUNDARY_RE = /<\/?initvar\b[^>]*>/gi

/**
 * Strip MVU `<initvar>...</initvar>` initialization blocks from model-facing text
 * (case-insensitive, supporting nested tags) and normalize extra blank lines left behind.
 * Leaves text without closed `<initvar>` blocks completely untouched.
 */
export function stripInitVarBlocks(value) {
  const source = str(value)
  if (!/<initvar\b/i.test(source)) return source
  INITVAR_BOUNDARY_RE.lastIndex = 0
  let depth = 0
  let blockStart = -1
  let cursor = 0
  let stripped = ''
  let matched = false
  let token
  while ((token = INITVAR_BOUNDARY_RE.exec(source))) {
    const isClose = token[0].startsWith('</')
    if (!isClose) {
      if (depth === 0) blockStart = token.index
      depth += 1
    } else if (depth > 0) {
      depth -= 1
      if (depth === 0 && blockStart >= 0) {
        stripped += source.slice(cursor, blockStart)
        cursor = token.index + token[0].length
        blockStart = -1
        matched = true
      }
    }
  }
  if (!matched) return source
  stripped += source.slice(cursor)
  return stripped
    .replace(/(?:[ \t]*\r?\n){3,}/g, '\n\n')
    .replace(/^(?:[ \t]*\r?\n)+/, '')
    .replace(/[ \t\r\n]+$/, '')
}

/** Display refreshes resolve identity only; never replay stateful/random macros. */
export function resolveDisplayIdentityMacros(value, options = {}) {
  const withNames = replaceOpeningIdentities(str(value), (name, syntax, token) => {
    const value = name === 'user' ? str(options.macroState?.userName) || '你' : str(options.charName)
    return value ? encodeOpeningIdentity(value, syntax) : token
  })
  return replaceDisplayAvatarMacros(withNames, options)
}

function targetOptions(options, isMarkdown) {
  return {
    placement: options.placement,
    isMarkdown,
    isEdit: options.isEdit,
    depth: options.depth,
    ...(options.charName !== undefined ? { charName: options.charName } : {}),
    ...(options.userName !== undefined ? { userName: options.userName } : {}),
    ...(options.macroState !== undefined ? { macroState: options.macroState } : {})
  }
}

/** A provider already resolved its output. Only split display parts; never run macros or regexes. */
export function projectProcessedReply(value) {
  const text = str(value)
  const displayText = stripStyleReferenceMarkup(text)
  const display = projectDisplayParts(displayText)
  return { sourceText: text, projectionText: text, sessionText: text, displayText,
    displayMode: display.parts.some(part => part.kind === 'html') ? 'html' : 'markdown',
    displayParts: display.parts, warnings: display.warnings, applied: { session: [], display: [] } }
}

export function projectPluginReply(value, { hostRegex, regexScripts, pluginRegexScripts, charName, macroState } = {}) {
  if (hostRegex !== true && pluginRegexScripts === undefined) return projectProcessedReply(value)
  const scripts = [...(pluginRegexScripts || []), ...(hostRegex === true ? regexScripts || [] : [])]
  return projectReplyLayers(value, { regexScripts: scripts, placement: 2, isEdit: false, depth: 0, resolveIdentity: false, charName, macroState })
}

/**
 * Project one authoritative model reply independently for Session and display.
 * Regex execution only transforms strings; it never extracts HTML or changes
 * where matched content belongs in the message.
 */
export function projectReplyLayers(value, options = {}) {
  const sourceText = str(value)
  const projectionText = Object.prototype.hasOwnProperty.call(options, 'projectionText')
    ? str(options.projectionText)
    : sourceText
  const scripts = Array.isArray(options.regexScripts) ? options.regexScripts : []
  const session = applyTavernRegexText(projectionText, scripts, targetOptions(options, false))
  const sessionText = stripInitVarBlocks(session.text)
  const displayOptions = targetOptions(options, true)
  const displayScripts = options.displayRegexScripts || scripts
  let display = applyTavernRegexText(projectionText, displayScripts, displayOptions)
  // Some cards encode dialogue inside now_plot. Recover an omitted wrapper
  // only when that card's own active renderer recognizes the repaired text.
  // Never persist this display repair into model context or editable source.
  if (projectionText.split('\n').some(line => /^\s*@bubble:/.test(stripBubbleCodeQuote(line))) && !/<\/?now_plot\b/i.test(projectionText)) {
    const candidates = displayScripts.filter(script =>
      str(script.findRegex).includes('<now_plot>') &&
      str(script.replaceString).includes('@bubble')
    )
    const wrapped = '<now_plot>\n' + projectionText + '\n</now_plot>'
    const probe = applyTavernRegexText(wrapped, candidates, displayOptions)
    if (probe.applied.length > 0) {
      display = applyTavernRegexText(wrapped, displayScripts, displayOptions)
      display.warnings.push('气泡显示：已为卡片渲染规则补齐缺失的 now_plot 标签（仅显示）')
    }
  }
  if (options.resolveIdentity !== false) display.text = resolveDisplayIdentityMacros(display.text, options)
  display.text = stripStyleReferenceMarkup(display.text)
  const displayProjection = projectDisplayParts(display.text)
  const displayMode = displayProjection.parts.some(part => part.kind === 'html') ? 'html' : 'markdown'

  return {
    sourceText,
    projectionText,
    sessionText,
    displayText: display.text,
    displayMode,
    displayParts: displayProjection.parts,
    applied: {
      session: session.applied,
      display: display.applied
    },
    warnings: session.warnings.map(function (warning) { return 'Session：' + warning })
      .concat(display.warnings.map(function (warning) { return '展示：' + warning }))
      .concat(displayProjection.warnings)
  }
}

/** Strip markup for equality checks; comments and tags contribute no text. */
function stripHtmlTags(value) {
  return stripHtmlMarkup(value, { stripRawBlocks: false })
}

/** Tags with attributes imply author/UI HTML, not a plain markdown wrap. */
function hasAttributedHtmlTags(value) {
  return /<[a-z][\w:-]*\s+[^>\/]/i.test(str(value))
}

/**
 * Degenerate template_display: markdown wrapped the body (e.g. &lt;p&gt;…&lt;/p&gt;)
 * without EJS/author markup. Using it as a single html part sends the whole
 * message into the iframe and enlarges native body font size.
 */
function isDegenerateTemplateDisplay(html, sourceText, options = {}) {
  if (hasAttributedHtmlTags(html)) return false
  const expected = resolveDisplayIdentityMacros(
    str(sourceText).replace(/<\/?mvu-status\b[^>]*>/gi, ''),
    options
  )
  return stripHtmlTags(html) === expected
}

// Existing formatting may already contain the card's warning. Replace only the
// exact fragment for this gate, without replaying templates or other rewrites.
function restoreMvuStatusDisplay(text, options) {
  const displayOptions = targetOptions(options, true)
  for (const marker of options.mvuStatusGates.markers) {
    const warning = applyTavernRegexText(marker, options.regexScripts, displayOptions).text.trim()
    if (!warning || !text.includes(warning)) continue
    const panel = applyTavernRegexText(marker, options.mvuStatusGates.rules, displayOptions).text.trim()
    if (panel !== warning) text = text.replaceAll(warning, () => resolveDisplayIdentityMacros(panel, options))
  }
  return text
}

/** Bound retained projection data as well as entry count; oversized replies bypass caching. */
export function createReplyHistoryProjector({ maxCacheBytes = mobileScaled(2, 1) * 1024 * 1024, maxCacheEntries = mobileScaled(256, 128) } = {}) {
  const state = { cache: new Map(), bytes: 0 }
  const { cache } = state
  let hits = 0, misses = 0, copies = 0
  registerWeakMemoryTrimmer(state, target => { target.cache.clear(); target.bytes = 0 })
  function digest(value) { return createHash('sha256').update(value).digest('hex') }
  function projectCached(sourceText, projectionText, options, signature, confirmed = false) {
    const key = createHash('sha256').update(signature).update(String(sourceText.length) + ':')
      .update(sourceText).update(String(projectionText.length) + ':').update(projectionText).update(confirmed ? '1' : '0').digest('hex')
    let item = cache.get(key)
    if (item) {
      hits++
      cache.delete(key)
      cache.set(key, item)
    } else {
      misses++
      const projected = projectReplyLayers(sourceText, { ...options, projectionText,
        displayRegexScripts: confirmed ? options.mvuStatusGates.rules : undefined })
      const value = { displayText: projected.displayText, displayMode: projected.displayMode,
        displayParts: projected.displayParts, warnings: projected.warnings }
      // This is a conservative payload estimate, not a measurement of V8 heap usage.
      const size = value.displayText.length * 2 > maxCacheBytes ? Infinity : JSON.stringify(value).length * 2 + 256
      if (size > maxCacheBytes || maxCacheEntries <= 0) return value
      while (cache.size && (state.bytes + size > maxCacheBytes || cache.size >= maxCacheEntries)) {
        const oldest = cache.keys().next().value
        state.bytes -= cache.get(oldest).size
        cache.delete(oldest)
      }
      item = { value, size }
      cache.set(key, item)
      state.bytes += size
    }
    return item.value
  }
  function signatureOf(options) {
    return digest(JSON.stringify({ regexScripts: options.regexScripts || [],
      charName: options.charName, userName: options.macroState?.userName,
      userAvatar: options.userAvatar, charAvatar: options.charAvatar,
      placement: options.placement, isEdit: options.isEdit, depth: options.depth }))
  }
  function projectHistory(messages, options = {}, signature = signatureOf(options)) {
    const projections = []
    let inferredTurn = 1
    let latestSourceBacked = false

    for (const message of Array.isArray(messages) ? messages : []) {
      if (message === null || typeof message !== 'object') continue
      if (message.role === 'user') {
        inferredTurn += 1
        continue
      }
      if (message.role !== 'assistant') continue

      const turn = Math.max(0, Number(message.turn) || (message.greeting === true ? 1 : inferredTurn))
      if (turn === 0) continue
      const hasSource = Object.prototype.hasOwnProperty.call(message, 'sourceText')
      const sourceText = hasSource ? str(message.sourceText) : str(message.text)
      const projectionText = Object.prototype.hasOwnProperty.call(message, 'projectionText')
        ? str(message.projectionText)
        : sourceText
      const confirmed = options.mvuStatusGates?.markers.some(marker => projectionText.includes(marker)) && mvuStatusConfirmed(message)
        && !/<\/?UpdateVariable(?:variable)?>/i.test(projectionText)

      const templateDisplay = message.tavernPluginData?.template_display
      const validDisplay = templateDisplay && templateDisplay.source === sourceText && templateDisplay.swipe === (message.swipeId || 0)
      const ordinaryDisplay = validDisplay && typeof templateDisplay.formattingText === 'string'
      // A regeneration provider already applied its output pipeline. Preserve
      // it on refresh too, rather than applying the game's preset a second time.
      // A matching template result is already final as well: fall through to the
      // zero-regex ordinaryDisplay path instead of discarding its HTML conversion.
      const frozenHostRegex = message.bodyHostRegexApplied === true || message.bodyPluginProjection === true
      if (frozenHostRegex || message.bodyRegenerationProcessed === true && !ordinaryDisplay) {
        let displayText = frozenHostRegex ? str(message.displayText ?? projectionText) : projectionText
        if (confirmed && !message.bodyPluginProjection) displayText = restoreMvuStatusDisplay(displayText, options)
        const processed = projectProcessedReply(displayText)
        projections.push({ version: 2, turn, text: processed.displayText,
          mode: processed.displayMode,
          parts: ordinaryDisplay ? annotateTemplateStatusParts(processed.displayParts, templateDisplay.html) : processed.displayParts,
          warnings: frozenHostRegex && Array.isArray(message.projectionWarnings) ? [...message.projectionWarnings] : [...processed.warnings] })
        latestSourceBacked = hasSource
        continue
      }

      if (validDisplay && !ordinaryDisplay
        && !isDegenerateTemplateDisplay(templateDisplay.html, sourceText, options)) {
        let repaired = templateDisplay
        const needsLegacyRepair = mayHaveLegacyTemplateDamage(templateDisplay)
        const needsStyleRestore = mayHaveDroppedLeadingStyle(templateDisplay, options.regexScripts, sourceText)
        if (needsLegacyRepair || needsStyleRestore) {
          // Historical recovery needs proof of an author's original script/style, not
          // a replay of every current display rewrite. Test source and each rich
          // renderer independently; unmatched/changed implementations stay frozen.
          const richRules = (options.regexScripts || []).filter(rule => /<(?:script|style)\b/i.test(str(rule.replaceString)))
          for (const rules of [[], ...richRules.map(rule => [rule])]) {
            const recoveryOptions = {...options, regexScripts:rules}
            const candidate = projectCached(sourceText, projectionText, recoveryOptions, signatureOf(recoveryOptions))
            if (needsLegacyRepair) repaired = repairLegacyTemplateDisplay(repaired, candidate)
            if (needsStyleRestore) repaired = restoreDroppedLeadingStyles(repaired, candidate)
          }
        }
        const visible = visibleTemplateDisplay(repaired)
        projections.push({ version: 2, turn, text: visible.html, mode: 'html', parts: Array.isArray(visible.parts) ? structuredClone(visible.parts) : [{ kind: 'html', content: visible.html }], warnings: [] })
        latestSourceBacked = hasSource
        continue
      }
      const projected = ordinaryDisplay
        ? projectCached(sourceText, confirmed ? restoreMvuStatusDisplay(templateDisplay.formattingText, options) : templateDisplay.formattingText,
          { ...options, regexScripts: [] }, signatureOf({ ...options, regexScripts: [] }))
        : projectCached(sourceText, projectionText, options, signature, confirmed)
      // Copy emitted projections; callers must never mutate cached parts.
      copies++
      projections.push({
        version: 2,
        turn,
        text: projected.displayText,
        mode: projected.displayMode,
        parts: ordinaryDisplay ? annotateTemplateStatusParts(projected.displayParts, templateDisplay.html) : structuredClone(projected.displayParts),
        warnings: [...projected.warnings]
      })
      latestSourceBacked = hasSource
    }

    return { projections, presentation: null, latestSourceBacked }
  }
  projectHistory.prepare = options => {
    const snapshot = structuredClone(options), signature = signatureOf(snapshot)
    return messages => projectHistory(messages, snapshot, signature)
  }
  projectHistory.cacheStats = () => ({ entries: cache.size, estimatedBytes: state.bytes, hits, misses, copies })
  return projectHistory
}

export const projectReplyHistory = createReplyHistoryProjector()
