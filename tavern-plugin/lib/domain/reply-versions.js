// Per-swipe version archive for the latest committed assistant reply.
// Keeps standard `swipes[]`, `swipeId`, `variables[]`, `variableEdits[]`,
// `narrativeDamper[]`, and `damperState[]` aligned while storing per-version
// single-valued reply fields and latest-turn chat derived state in `replyVersions[]`.

export const MAX_REPLY_VERSIONS = 20

const VERSION_MESSAGE_FIELDS = Object.freeze([
  'text',
  'sourceText',
  'projectionText',
  'displayText',
  'displayMode',
  'projectionVersion',
  'projectionWarnings',
  'ts',
  'mvu',
  'mvuBaseline',
  'polished',
  'polishedFrom',
  'incomplete',
  'incompleteReason',
  'bodyRegenerationProcessed',
  'bodyHostRegexApplied',
  'bodyPluginProjection',
  'foregroundToolResults',
  'toolSettlementResults',
  'worldbookEntries',
  'tavernPluginData'
])

const VERSION_CHAT_STATE_FIELDS = Object.freeze([
  'posture',
  'lastSettle',
  'settleStatus',
  'settleError',
  'candidates'
])

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function activeSwipeIndex(message) {
  const count = Math.max(Array.isArray(message?.swipes) ? message.swipes.length : 0, 1)
  return Math.max(0, Math.min(count - 1, Number(message?.swipeId) || 0))
}

export function replyVersionCount(message) {
  if (!message || message.role !== 'assistant' || message.greeting === true) return 0
  if (message.placeholder === true || message.regenerationDiscarded === true) return 0
  return Math.max(Array.isArray(message.swipes) ? message.swipes.length : 0, 1)
}

export function replySwipeSource(message, index = activeSwipeIndex(message)) {
  if (Array.isArray(message?.swipes) && typeof message.swipes[index] === 'string') {
    return message.swipes[index]
  }
  return str(message?.projectionText ?? message?.sourceText ?? message?.text)
}

export function extractVersionChatState(chat) {
  if (!isPlainObject(chat)) return undefined
  return {
    posture: str(chat.posture),
    lastSettle: chat.lastSettle === undefined ? null : clone(chat.lastSettle),
    settleStatus: str(chat.settleStatus) || 'idle',
    settleError: chat.settleError === undefined ? null : clone(chat.settleError),
    candidates: chat.candidates === undefined ? null : clone(chat.candidates)
  }
}

export function snapshotReplyVersion(message, { chat, guidance, existing } = {}) {
  const entry = isPlainObject(existing) ? clone(existing) : {}
  for (const field of VERSION_MESSAGE_FIELDS) {
    if (Object.hasOwn(message, field) && message[field] !== undefined) {
      entry[field] = clone(message[field])
    } else {
      delete entry[field]
    }
  }
  if (typeof guidance === 'string') {
    const trimmed = guidance.trim()
    if (trimmed) entry.guidance = trimmed
    else delete entry.guidance
  }
  if (isPlainObject(chat)) {
    entry.chatState = extractVersionChatState(chat)
  }
  return entry
}

function alignArray(list, length, fill) {
  // swipes is authoritative. Legacy rows may still contain a discarded
  // version's data at the index the next reply will occupy.
  const next = Array.isArray(list) ? clone(list.slice(0, length)) : []
  while (next.length < length) next.push(fill())
  return next
}

function alignExistingVersions(originalAssistant, originalChat) {
  const existingSwipes = Array.isArray(originalAssistant.swipes) && originalAssistant.swipes.length > 0
    ? originalAssistant.swipes.map(str)
    : [replySwipeSource(originalAssistant, 0)]
  const count = existingSwipes.length
  const currentIndex = Math.max(0, Math.min(count - 1, Number(originalAssistant.swipeId) || 0))
  const currentSource = str(originalAssistant.projectionText ?? originalAssistant.sourceText ?? originalAssistant.text)
  if (currentSource !== '' || existingSwipes[currentIndex] === undefined) {
    existingSwipes[currentIndex] = currentSource
  }

  const versions = alignArray(originalAssistant.replyVersions, count, () => null)
  for (let i = 0; i < count; i++) {
    if (i === currentIndex) {
      versions[i] = snapshotReplyVersion(originalAssistant, {
        chat: originalChat,
        existing: versions[i]
      })
    } else if (!isPlainObject(versions[i])) {
      const text = existingSwipes[i] ?? ''
      versions[i] = { text, sourceText: text, projectionText: text }
    }
  }

  return { swipes: existingSwipes, versions, currentIndex }
}

function shiftBaseline(entry, drop) {
  const baseline = entry?.mvuBaseline
  if (!isPlainObject(baseline) || !Number.isSafeInteger(baseline.swipeId)) return
  if (baseline.swipeId < drop) delete entry.mvuBaseline
  else baseline.swipeId -= drop
}

function trimReplyVersions(message, maxVersions) {
  if (!Number.isSafeInteger(maxVersions) || maxVersions < 1) return
  if (!Array.isArray(message.swipes) || message.swipes.length <= maxVersions) return
  const drop = message.swipes.length - maxVersions
  message.swipes = message.swipes.slice(drop)
  if (Array.isArray(message.replyVersions)) {
    message.replyVersions = message.replyVersions.slice(drop)
    // Frozen settlement inputs live both on the active message and in
    // archived versions. Never attach a mismatched baseline to a new slot.
    for (const version of message.replyVersions) shiftBaseline(version, drop)
  }
  if (Array.isArray(message.variables)) message.variables = message.variables.slice(drop)
  if (Array.isArray(message.variableEdits)) message.variableEdits = message.variableEdits.slice(drop)
  if (Array.isArray(message.narrativeDamper)) message.narrativeDamper = message.narrativeDamper.slice(drop)
  if (Array.isArray(message.damperState)) message.damperState = message.damperState.slice(drop)
  message.swipeId = Math.max(0, Math.min(message.swipes.length - 1, (Number(message.swipeId) || 0) - drop))
  shiftBaseline(message, drop)
}

/**
 * Append a regenerated reply as a new version on `originalAssistant`,
 * preserving prior versions and switching `swipeId` to the newly added version.
 */
export function appendReplyVersion({
  originalChat,
  originalAssistant,
  replacement,
  regeneratedAssistant,
  guidance,
  maxVersions = MAX_REPLY_VERSIONS
}) {
  const { swipes, versions } = alignExistingVersions(originalAssistant, originalChat)
  const priorCount = swipes.length
  const selectedNew = activeSwipeIndex(regeneratedAssistant)
  const newSource = Array.isArray(regeneratedAssistant?.swipes) && regeneratedAssistant.swipes[selectedNew] !== undefined
    ? str(regeneratedAssistant.swipes[selectedNew])
    : str(regeneratedAssistant?.projectionText ?? regeneratedAssistant?.sourceText ?? regeneratedAssistant?.text)

  const newSwipeId = priorCount
  replacement.swipes = [...swipes, newSource]
  replacement.swipeId = newSwipeId

  const newVersionEntry = snapshotReplyVersion(replacement, { guidance })
  newVersionEntry.chatState = {
    posture: '',
    lastSettle: null,
    settleStatus: 'pending',
    settleError: null,
    candidates: null
  }
  replacement.replyVersions = [...versions, newVersionEntry]

  if (Array.isArray(originalAssistant.variables) || Array.isArray(regeneratedAssistant?.variables)) {
    const existingVars = alignArray(originalAssistant.variables, priorCount, () => ({}))
    const nextVar = Array.isArray(regeneratedAssistant?.variables)
      ? clone(regeneratedAssistant.variables[selectedNew] ?? {})
      : {}
    replacement.variables = [...existingVars, nextVar]
  }

  if (Array.isArray(originalAssistant.variableEdits)) {
    const existingEdits = alignArray(originalAssistant.variableEdits, priorCount, () => null)
    replacement.variableEdits = [...existingEdits, null]
  }

  if (Array.isArray(originalAssistant.narrativeDamper) || Array.isArray(regeneratedAssistant?.narrativeDamper)) {
    const existingDamper = alignArray(originalAssistant.narrativeDamper, priorCount, () => null)
    const nextDamper = Array.isArray(regeneratedAssistant?.narrativeDamper)
      ? clone(regeneratedAssistant.narrativeDamper[selectedNew] ?? regeneratedAssistant.narrativeDamper[0] ?? null)
      : null
    replacement.narrativeDamper = [...existingDamper, nextDamper]
  }

  if (Array.isArray(originalAssistant.damperState) || Array.isArray(regeneratedAssistant?.damperState)) {
    const existingState = alignArray(originalAssistant.damperState, priorCount, () => null)
    const nextState = Array.isArray(regeneratedAssistant?.damperState)
      ? clone(regeneratedAssistant.damperState[selectedNew] ?? regeneratedAssistant.damperState[0] ?? null)
      : null
    replacement.damperState = [...existingState, nextState]
  }

  trimReplyVersions(replacement, maxVersions)
  return replacement
}

/**
 * Switch the active version of the latest committed assistant message in-place.
 * Saves the outgoing version's latest fields & chat derived state before restoring
 * the target version.
 */
export function switchReplyVersionInChat(chat, assistantIndex, targetSwipeId) {
  const message = chat?.messages?.[assistantIndex]
  if (!message || message.role !== 'assistant' || message.greeting === true) {
    throw new Error('只能切换最新一轮助手正文的版本')
  }
  const { swipes, versions, currentIndex } = alignExistingVersions(message, chat)
  const target = Number(targetSwipeId)
  if (!Number.isInteger(target) || target < 0 || target >= swipes.length) {
    throw new Error('目标正文版本不存在')
  }
  if (target === currentIndex) {
    return { changed: false, swipeId: currentIndex, count: swipes.length, needsSettlement: false }
  }

  message.swipes = swipes
  message.replyVersions = versions
  const targetEntry = isPlainObject(versions[target]) ? clone(versions[target]) : null
  const fallbackText = str(swipes[target])

  for (const field of VERSION_MESSAGE_FIELDS) {
    if (targetEntry && Object.hasOwn(targetEntry, field) && targetEntry[field] !== undefined) {
      message[field] = clone(targetEntry[field])
    } else {
      delete message[field]
    }
  }
  if (typeof message.text !== 'string') message.text = fallbackText
  if (typeof message.sourceText !== 'string') message.sourceText = fallbackText
  if (typeof message.projectionText !== 'string') message.projectionText = fallbackText

  message.swipeId = target
  delete message.displayRuntime
  delete message.sessionText
  delete message.bodyEdit

  // Restore latest-turn chat derived state associated with the target version.
  const targetChatState = isPlainObject(targetEntry?.chatState) ? targetEntry.chatState : null
  if (targetChatState) {
    for (const field of VERSION_CHAT_STATE_FIELDS) {
      if (Object.hasOwn(targetChatState, field)) {
        chat[field] = clone(targetChatState[field])
      }
    }
  } else {
    chat.posture = ''
    chat.lastSettle = null
    chat.settleStatus = message.mvu?.pending === true ? 'pending' : 'idle'
    chat.settleError = null
    chat.candidates = null
  }

  // If the outgoing version was cancelled mid-settlement or the target version
  // was saved while still running/pending, normalize running -> pending so
  // settlement can cleanly resume for the target version.
  if (chat.settleStatus === 'running') chat.settleStatus = 'pending'
  const needsSettlement = chat.settleStatus === 'pending' || message.mvu?.pending === true

  return { changed: true, swipeId: target, count: swipes.length, needsSettlement }
}
