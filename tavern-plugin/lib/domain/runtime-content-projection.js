import { randomUUID } from 'node:crypto'
import { projectReplyLayers } from './reply-presentation.js'
import { renderTavernMacros } from './tavern-macro-engine.js'
import { applyTavernRegexText } from './tavern-regex-display.js'
import { encodeOpeningIdentity, replaceOpeningIdentities } from './opening-identity.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function macroSnapshot(value = {}) {
  const custom = Object.assign({}, value.custom && typeof value.custom === 'object' ? value.custom : {})
  return {
    userName: str(value.userName) || '你',
    local: Object.assign({}, value.local && typeof value.local === 'object' ? value.local : {}),
    global: Object.assign({}, value.global && typeof value.global === 'object' ? value.global : {}),
    ...(Object.keys(custom).length ? { custom } : {})
  }
}

function macroProjection(value, options = {}) {
  const state = macroSnapshot(options.macroState)
  const rendered = renderTavernMacros(str(value), {
    charName: str(options.charName),
    userName: state.userName,
    userAvatar: options.userAvatar ?? options.userAvatarPath ?? state.userAvatar,
    charAvatar: options.charAvatar ?? options.characterAvatar ?? options.charAvatarPath ?? state.charAvatar,
    lastUserMessage: str(options.lastUserMessage),
    volatileMode: options.volatileMode,
    now: options.now,
    randomSeed: options.randomSeed,
    random: options.random,
    messages: options.messages,
    messageContext: options.messageContext,
    currentInput: options.currentInput,
    card: options.card,
    persona: options.persona,
    group: options.group,
    model: options.model,
    maxPrompt: options.maxPrompt,
    lastGenerationType: options.lastGenerationType,
    isMobile: options.isMobile,
    original: options.original,
    chatId: options.chatId,
    localVariables: state.local,
    globalVariables: state.global,
    customMacros: state.custom
  })
  return {
    text: rendered.text,
    diagnostics: rendered.diagnostics,
    macroState: {
      userName: state.userName,
      local: rendered.localVariables,
      global: rendered.globalVariables,
      ...(state.custom && Object.keys(state.custom).length ? { custom: state.custom } : {})
    }
  }
}

function openingMacroProjection(value, options) {
  const names = { user: str(options.macroState?.userName) || '你', char: str(options.charName) }
  const slots = new Map()
  let prefix
  const source = replaceOpeningIdentities(str(value), (name, syntax, token) => {
    const raw = names[name]
    const encoded = encodeOpeningIdentity(raw, syntax)
    if (raw === encoded) return token
    prefix ??= 'TavernIdentity' + randomUUID().replaceAll('-', '') + 'X'
    const marker = prefix + slots.size + 'Z'
    slots.set(marker, { raw, encoded })
    return marker
  })
  const rendered = macroProjection(source, options)
  if (slots.size === 0) return rendered
  const pattern = new RegExp(prefix + '\\d+Z', 'g')
  rendered.text = rendered.text.replace(pattern, marker => slots.get(marker)?.encoded ?? marker)
  // A name used as a macro argument still represents the player's literal name.
  for (const scope of [rendered.macroState.local, rendered.macroState.global]) {
    for (const key of Object.keys(scope)) {
      if (typeof scope[key] === 'string') scope[key] = scope[key].replace(pattern, marker => slots.get(marker)?.raw ?? marker)
    }
  }
  return rendered
}

function contentProjection(value, options, { opening = false, preview = false } = {}) {
  const macroOptions = preview
    ? { ...options, volatileMode: options?.volatileMode ?? 'no-random' }
    : options
  const rendered = opening ? openingMacroProjection(value, macroOptions) : macroProjection(value, macroOptions)
  const renderedText = rendered.text
  const layers = projectReplyLayers(renderedText, {
    charName: options && options.charName,
    userAvatar: options && (options.userAvatar ?? options.userAvatarPath),
    charAvatar: options && (options.charAvatar ?? options.characterAvatar ?? options.charAvatarPath),
    macroState: options && options.macroState,
    regexScripts: options && options.regexScripts,
    placement: options && options.regexPlacement,
    isEdit: options && options.isEdit,
    depth: options && options.depth
  })
  return {
    agentText: preview ? renderedText : layers.sessionText,
    bodyText: layers.sessionText,
    renderedText,
    sessionText: layers.sessionText,
    displayText: layers.displayText,
    displayMode: layers.displayMode,
    displayParts: layers.displayParts,
    presentationHtml: '',
    presentationOnly: opening && renderedText.trim() !== '' && layers.sessionText.trim() === ''
      && layers.displayParts.some(part => part.kind === 'html' && str(part.content).trim() !== ''),
    warnings: layers.warnings,
    applied: layers.applied,
    diagnostics: rendered.diagnostics,
    macroState: rendered.macroState
  }
}

/** Preserve authoritative editable source without executing compatibility syntax. */
export function preserveRuntimeSource(value, options = {}) {
  const raw = str(value)
  return {
    agentText: raw, bodyText: raw, renderedText: raw,
    sessionText: raw, displayText: raw, displayMode: 'markdown', displayParts: [{ kind: 'markdown', text: raw }],
    presentationHtml: '', presentationOnly: false,
    warnings: [], diagnostics: [], macroState: macroSnapshot(options.macroState)
  }
}

/** Resolve Tavern macros and remove presentation-only content before Agent input. */
export function projectAgentContent(value, options = {}) {
  return contentProjection(value, options)
}

/** Return the single macro-projected text that a chat message may expose to an Agent. */
export function projectAgentMessageText(message, options = {}) {
  const value = message !== null && typeof message === 'object' && Object.prototype.hasOwnProperty.call(message, 'text')
    ? message.text
    : (message !== null && typeof message === 'object' && Object.prototype.hasOwnProperty.call(message, 'projectionText')
        ? message.projectionText
        : message && message.sourceText)
  return projectAgentContent(value, options).agentText
}

/** Render a chooser preview while keeping the complete rendered opening. */
export function projectOpeningPreview(value, options = {}) {
  return contentProjection(value, options, { opening: true, preview: true })
}

/** Commit an opening as story text plus an isolated presentation projection. */
export function projectOpeningCommit(value, options = {}) {
  return contentProjection(value, options, { opening: true })
}

/** Resolve macros only, for compatibility assets whose structure must stay intact. */
export function resolveRuntimeMacroText(value, options = {}) {
  return macroProjection(value, options)
}

/** Project one model reply for visible story/UI presentation. */
export function projectRuntimeReply(value, options = {}) {
  return projectReplyLayers(value, options)
}

/** Apply compatibility regexes to ephemeral background input. */
export function projectBackgroundInput(value, scripts, placement = 1, options = {}) {
  return applyTavernRegexText(value, scripts, {
    placement,
    isMarkdown: false,
    isEdit: false,
    depth: options.depth ?? 0,
    ...(options.charName !== undefined ? { charName: options.charName } : {}),
    ...(options.userName !== undefined ? { userName: options.userName } : {}),
    ...(options.macroState !== undefined ? { macroState: options.macroState } : {})
  })
}
