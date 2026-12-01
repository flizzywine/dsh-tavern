import { promptSection } from './prompt-section.js'

const GUIDE_HEADER = 'High priority:\n'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function positiveTurn(value) {
  const num = Number(value)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

/** Latest completed assistant turn recorded in chat messages (0 if none). */
export function latestCompletedTurn(chat) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.role !== 'assistant') continue
    const turn = positiveTurn(message.turn)
    if (turn !== null) return turn
  }
  return 0
}

/** Upcoming story turn after the latest completed reply. */
export function nextStoryTurn(chat) {
  return latestCompletedTurn(chat) + 1
}

/**
 * Build the canonical guideSections request for a foreground or background stage.
 * - 'body' / 'regeneration-cache': targets the turn being written (storyTurn ?? turn)
 * - 'settlement' / 'stage-director': targets the completed turn (identical to that turn's body)
 * - 'candidate' / 'read-material': targets the upcoming turn (identical to the next turn's body)
 */
export function buildGuideRequest({ stage = 'body', chat, turn, storyTurn, beforeBody = false, waitForGuide = beforeBody, signal } = {}) {
  const resolvedTurn = positiveTurn(turn)
  let targetStoryTurn = positiveTurn(storyTurn)
  if (targetStoryTurn === null) {
    if (stage === 'candidate' || stage === 'read-material') {
      targetStoryTurn = resolvedTurn ?? nextStoryTurn(chat)
    } else {
      targetStoryTurn = resolvedTurn
    }
  }
  const request = {}
  if (beforeBody) {
    request.beforeBody = true
    request.waitForGuide = Boolean(waitForGuide)
    if (signal) request.signal = signal
  } else if (signal) {
    request.signal = signal
  }
  const requestTurn = resolvedTurn ?? targetStoryTurn
  if (requestTurn !== null) request.turn = requestTurn
  if (targetStoryTurn !== null) request.storyTurn = targetStoryTurn
  return request
}

/** Extract trimmed manual Guide entries from a chat object. */
export function manualGuideEntries(chat) {
  if (!Array.isArray(chat?.guides)) return []
  return chat.guides
    .map(item => str(typeof item === 'string' ? item : item?.text).trim())
    .filter(Boolean)
    .map(text => ({ text, source: 'manual' }))
}

/**
 * Single seam to collect manual Guides and plugin guideSource entries for a stage/turn.
 * Guarantees foreground and background tasks for the same round receive identical Guides.
 */
export async function resolveTurnGuides({
  stage = 'body',
  chat,
  sessionId = chat?.sessionId,
  turn,
  storyTurn,
  guideRequest,
  guideSections,
  includeManual = true,
  beforeBody = false,
  waitForGuide = beforeBody,
  signal
} = {}) {
  const manual = includeManual ? manualGuideEntries(chat) : []
  const request = guideRequest !== undefined
    ? guideRequest
    : buildGuideRequest({ stage, chat, turn, storyTurn, beforeBody, waitForGuide, signal })
  const rawPlugin = typeof guideSections === 'function' && sessionId
    ? await guideSections(sessionId, request)
    : []
  const plugin = (Array.isArray(rawPlugin) ? rawPlugin : [])
    .map(item => {
      const text = str(typeof item === 'string' ? item : item?.text).trim()
      return text ? { ...(typeof item === 'object' && item !== null ? item : {}), text, source: 'plugin' } : null
    })
    .filter(Boolean)
  const items = [...manual, ...plugin]
  return {
    request,
    manual,
    plugin,
    items,
    texts: items.map(item => item.text)
  }
}

/** Project and format merged Guide entries into the canonical <user_guide> prompt section. */
export function formatGuideSection(entries, projectText = text => text) {
  const projected = (Array.isArray(entries) ? entries : [])
    .map(item => str(typeof item === 'string' ? item : item?.text).trim())
    .filter(Boolean)
    .map(projectText)
    .map(text => str(text).trim())
    .filter(Boolean)
  if (!projected.length) return null
  return {
    kind: 'guide',
    required: true,
    text: promptSection('user_guide', GUIDE_HEADER + projected.map((text, index) => `${index + 1}. ${text}`).join('\n'))
  }
}
