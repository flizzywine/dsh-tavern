import { scriptForState } from './script-layout.js'
import { scriptPassagesText } from './script-read-text.js'
import { projectAgentContent, projectAgentMessageText } from './runtime-content-projection.js'
import { createBackgroundTaskCoordinator } from './background-task-coordinator.js'
import { sessionEvents } from './session-events.js'
import { storyEventTurn } from './session-upgrade-references.js'
import { isDeepStrictEqual } from 'node:util'
import { buildGuideRequest } from './turn-guides.js'
import { prompt } from '../prompt-catalog.js'
import { promptSection } from './prompt-section.js'
import { assistantResultForTurn } from './session-turn-result.js'
import { mvuStatusConfirmed } from './status-view-declaration.js'
import { verifiedWidgetSnapshot } from './widget-variable-transaction.js'

// Prompt prose source: task-specific additions.
const TASK_PROMPT_PROSE = Object.freeze({
  p006: "\nAdvance the story from the latest story turn ",
  p007: " (stay faithful to the story's genre and tone, and avoid repeating recent turns' circling or low-movement reactions).",
  p008: "\nPlayer's name in this session: ",
  p009: " (if the story has clearly renamed them, the latest story wins).",
  p010: "\nThis is a fresh retry for the same turn. Avoid repeating or paraphrasing these earlier rejected directions—offer genuinely different angles, bigger strides, or fresher developments fitting the story's tone:\n"
})


// Prompt prose source. Keys are stable; interpolation arguments are data.
export const PROMPT_PROSE = Object.freeze({
  // the background session is persistent, so a repeat request at the same choice point
  // sees its earlier accepted submission; the model must not treat that as already done.
  p001: "Submit new choices for this request with candidate_submit_choices."
})


function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function candidateFailure(stage, message, cause) {
  const detail = str(cause && cause.message || cause).trim()
  const error = new Error(detail === '' ? message : `${message}：${detail}`, cause instanceof Error ? { cause } : undefined)
  error.code = 'CANDIDATE_' + stage.toUpperCase() + '_FAILED'
  error.stage = stage
  return error
}

function messageText(message, card, chat) {
  return projectAgentMessageText(message, {
    charName: str(card && card.name),
    macroState: chat && chat.macroState
  })
}

function parseJsonLenient(text, fallback = {}) {
  if (text === undefined || text === null || text === '') return fallback
  let source = str(text).trim()
  if (source.startsWith('```')) {
    const newline = source.indexOf('\n')
    if (newline >= 0) source = source.slice(newline + 1)
    if (source.endsWith('```')) source = source.slice(0, -3)
    source = source.trim()
  }
  try {
    const value = JSON.parse(source)
    if (value !== null && typeof value === 'object') return value
  } catch (error) {}
  const start = source.indexOf('{')
  const end = source.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const value = JSON.parse(source.slice(start, end + 1))
      if (value !== null && typeof value === 'object') return value
    } catch (error) {}
  }
  return fallback
}

function choiceType(value) {
  const type = str(value).trim().toLowerCase()
  if (type === 'action' || type === '人物行为' || type === '行动') return 'action'
  if (type === 'event' || type === '突发事件' || type === '突发互动' || type === '全局事件' || type === '插曲') return 'event'
  if (type === 'scene' || type === 'scene2' || type === 'newscene' || type === '场景' || type === '新场景' || type === '场景变化' || type === '场景切换') return 'scene'
  if (type === 'featured' || type === 'combo' || type === '精选' || type === '组合') return 'featured'
  return null
}

function projectCandidateIdentityMacros(value, card, chat) {
  const userName = str(chat && chat.macroState && chat.macroState.userName) || '你'
  const charName = str(card && card.name)
  return str(value).replace(/\{\{\s*(user|char)\s*\}\}/gi, function (_match, name) {
    return String(name).toLowerCase() === 'user' ? userName : charName
  })
}

// Some models double-escape tool arguments: literal "\\u7a97" text becomes the character.
export function decodeLiteralUnicodeEscapes(value) {
  const text = str(value)
  if (!/\\u[0-9a-fA-F]{4}/.test(text)) return text
  return text.replace(/(?:\\u[0-9a-fA-F]{4})+/g, run => {
    try {
      const decoded = JSON.parse('"' + run + '"')
      return decoded.isWellFormed() ? decoded : run
    } catch { return run }
  })
}

const MAX_ACTOR_GROUPS = 4
const MAX_ACTIONS_PER_ACTOR = 3
const MAX_FEATURED_CHOICES = 4
const MAX_SAVED_STORY_CHOICES = 20

class CandidateValidationError extends Error {
  constructor(reason, message) {
    super(message)
    this.reason = reason
  }
}

function cleanCandidateText(value, card, chat) {
  return decodeLiteralUnicodeEscapes(projectCandidateIdentityMacros(value, card, chat)).trim()
}

function cleanRouteTag(value, card, chat) {
  return cleanCandidateText(value, card, chat).replace(/^[【〔\[]+|[】〕\]]+$/g, '').slice(0, 12).trim()
}

function validatedChoices(source, scriptMode, logger, minActions = 4) {
  const choices = []
  for (const item of Array.isArray(source) ? source : []) {
    if (item === null || typeof item !== 'object') continue
    const rawType = choiceType(item.type)
    const type = scriptMode && rawType === 'event' ? 'action' : rawType
    const text = decodeLiteralUnicodeEscapes(item.text).trim()
    if (type === null || text === '' || choices.some(function (choice) { return choice.text === text })) continue
    const actor = type === 'action' ? decodeLiteralUnicodeEscapes(item.actor).trim() : ''
    const routeTag = decodeLiteralUnicodeEscapes(item.routeTag).replace(/^[【〔\[]+|[】〕\]]+$/g, '').slice(0, 12).trim()
    choices.push({
      type,
      ...(actor !== '' ? { actor } : {}),
      ...(routeTag !== '' ? { routeTag } : {}),
      text
    })
  }
  if (scriptMode) {
    if (choices.length === 0) throw new Error('模型没有返回至少 1 个有效候选项')
    if (choices.length > 1 && logger && typeof logger.warn === 'function') {
      logger.warn(`dsh-tavern: 模型候选项返回 ${choices.length} 个剧本候选，已裁剪为 1 个。`)
    }
    return choices.slice(0, 1).map(function (item) {
      return { type: item.type, ...(item.routeTag ? { routeTag: item.routeTag } : {}), text: item.text }
    })
  }
  const actions = choices.filter(function (choice) { return choice.type === 'action' })
  const scenes = choices.filter(function (choice) { return choice.type === 'scene' })
  if (actions.length < minActions || scenes.length < 1) {
    throw new CandidateValidationError(
      actions.length < minActions ? 'insufficient-actions' : 'missing-scene',
      `模型没有返回至少 ${minActions} 个行动候选和 1 个场景候选`
    )
  }
  if ((actions.length > 4 || scenes.length > 1) && logger && typeof logger.warn === 'function') {
    logger.warn(`dsh-tavern: 模型候选项返回 ${actions.length} 个行动候选和 ${scenes.length} 个场景候选，已裁剪为 4 + 1。`)
  }
  return actions.slice(0, 4).concat(scenes.slice(0, 1))
}

function parseSubmittedChoices(args, { card, chat, scriptMode = false, expanded, lenientGlobal = false, logger } = {}) {
  const payload = args !== null && typeof args === 'object' ? args : {}
  if (Array.isArray(payload.actors) && payload.actors.length > 0) {
    if (!scriptMode && expanded === false && !lenientGlobal) {
      throw new Error('少量候选请提交 actions（4 条行动）和 scene（1 条场景切换）')
    }
    const seenTexts = new Set()
    const actorMap = new Map()
    for (const entry of payload.actors) {
      if (entry === null || typeof entry !== 'object') continue
      const name = cleanCandidateText(entry.name || entry.actor, card, chat)
      if (name === '') continue
      if (!actorMap.has(name)) {
        if (actorMap.size >= MAX_ACTOR_GROUPS) {
          if (logger && typeof logger.warn === 'function') logger.warn(`dsh-tavern: 模型候选项超过 ${MAX_ACTOR_GROUPS} 个角色分组，已忽略多余分组 ${name}。`)
          continue
        }
        actorMap.set(name, [])
      }
      const list = actorMap.get(name)
      const rawActions = Array.isArray(entry.actions) ? entry.actions : []
      const rawRouteTags = Array.isArray(entry.routeTags) ? entry.routeTags : []
      for (let actionIdx = 0; actionIdx < rawActions.length; actionIdx++) {
        const rawAction = rawActions[actionIdx]
        if (list.length >= MAX_ACTIONS_PER_ACTOR) break
        const text = cleanCandidateText(typeof rawAction === 'string' ? rawAction : rawAction?.text, card, chat)
        if (text === '' || seenTexts.has(text)) continue
        const routeTag = cleanRouteTag(typeof rawAction === 'object' ? rawAction?.routeTag : rawRouteTags[actionIdx], card, chat)
        seenTexts.add(text)
        list.push(routeTag ? { text, routeTag } : { text })
      }
    }
    const events = []
    const scenes = []
    function pushGlobal(kind, rawValue, rawTag) {
      const text = cleanCandidateText(rawValue, card, chat)
      if (text === '' || seenTexts.has(text)) return
      const routeTag = cleanRouteTag(rawTag, card, chat)
      seenTexts.add(text)
      const entry = routeTag ? { text, routeTag } : { text }
      if (kind === 'scene') scenes.push(entry)
      else events.push(entry)
    }
    if (payload.event !== undefined) pushGlobal('event', typeof payload.event === 'string' ? payload.event : payload.event?.text, payload.eventRouteTag ?? payload.event?.routeTag)
    if (payload.scene !== undefined) pushGlobal('scene', typeof payload.scene === 'string' ? payload.scene : payload.scene?.text, payload.sceneRouteTag ?? payload.scene?.routeTag)
    if (Array.isArray(payload.global)) {
      for (const item of payload.global) {
        if (typeof item === 'string') pushGlobal(events.length === 0 ? 'event' : 'scene', item)
        else if (item && typeof item === 'object') {
          const kind = choiceType(item.type) === 'scene' ? 'scene' : 'event'
          pushGlobal(kind, item.text, item.routeTag)
        }
      }
    }
    if (scriptMode) {
      const flat = []
      for (const actions of actorMap.values()) {
        for (const item of actions) flat.push({ type: 'action', ...item })
      }
      for (const item of events) flat.push({ type: 'action', ...item })
      for (const item of scenes) flat.push({ type: 'scene', ...item })
      return validatedChoices(flat, true, logger)
    }
    const groups = []
    for (const [name, actions] of actorMap.entries()) {
      if (actions.length > 0) groups.push({ name, actions })
    }
    // Older grouped foreground replies cap a lone actor at three actions.
    if (expanded === false) {
      const actions = groups.flatMap(group => group.actions.map(item => ({ type: 'action', ...item })))
      return validatedChoices(actions.concat(scenes.map(item => ({ type: 'scene', ...item }))), false, logger, 3)
    }
    const featuredChoices = []
    const rawFeatured = Array.isArray(payload.featured) ? payload.featured : []
    for (const entry of rawFeatured) {
      if (featuredChoices.length >= MAX_FEATURED_CHOICES) break
      if (entry === null || typeof entry !== 'object') continue
      const text = cleanCandidateText(entry.text, card, chat)
      if (text === '' || seenTexts.has(text)) continue
      const rawActors = Array.isArray(entry.actors)
        ? entry.actors
        : (Array.isArray(entry.names) ? entry.names : (entry.actor ? [entry.actor] : []))
      const featuredActors = []
      let hasEvent = entry.event === true || entry.hasEvent === true
      let hasScene = entry.scene === true || entry.hasScene === true
      for (const rawName of rawActors) {
        const tag = cleanCandidateText(rawName, card, chat)
        if (tag === '') continue
        const tagType = choiceType(tag)
        if (tagType === 'event') { hasEvent = true; continue }
        if (tagType === 'scene') { hasScene = true; continue }
        if (!featuredActors.includes(tag) && featuredActors.length < MAX_ACTOR_GROUPS) featuredActors.push(tag)
      }
      const elementCount = featuredActors.length + (hasEvent ? 1 : 0) + (hasScene ? 1 : 0)
      if (featuredActors.length === 0 || elementCount < 2) continue
      const featuredRouteTag = cleanRouteTag(entry.routeTag, card, chat)
      seenTexts.add(text)
      featuredChoices.push({
        type: 'featured',
        actors: featuredActors,
        ...(hasEvent ? { hasEvent: true } : {}),
        ...(hasScene ? { hasScene: true } : {}),
        ...(featuredRouteTag ? { routeTag: featuredRouteTag } : {}),
        text
      })
    }
    const totalActorActions = groups.reduce(function (sum, group) { return sum + group.actions.length }, 0)
    if (groups.length === 0 || totalActorActions < 3) {
      throw new CandidateValidationError('insufficient-actor-actions', '模型没有返回至少 3 条有效角色行动候选（actors）')
    }
    if (!lenientGlobal && groups.some(function (group) { return group.actions.length < 2 })) {
      throw new Error('每个在场角色分组（actors）至少需要提供 2 条行动候选')
    }
    if (!lenientGlobal && (events.length < 1 || scenes.length < 1)) {
      throw new Error('自由故事需要同时提供 1 条突发互动/事件（event）和 1 条场景切换（scene）')
    }
    if (!lenientGlobal && groups.length >= 2 && featuredChoices.length < 2) {
      throw new Error('多角色场景下 featured 至少需要提供 2 条结合多个角色或事件/场景的精选组合')
    }
    if (lenientGlobal && events.length < 1 && scenes.length < 1) {
      throw new CandidateValidationError('missing-global-choice', '模型没有返回有效的全局候选项（event 或 scene）')
    }
    const choices = []
    for (const group of groups) {
      for (const item of group.actions) choices.push({ type: 'action', actor: group.name, ...item })
    }
    if (events.length > 0) choices.push({ type: 'event', ...events[0] })
    if (scenes.length > 0) choices.push({ type: 'scene', ...scenes[0] })
    choices.push(...featuredChoices)
    return choices
  }

  if (!scriptMode && expanded === true && !lenientGlobal) {
    throw new Error('大量候选请提交 actors、event、scene 和多角色精选 featured')
  }
  const rawActions = Array.isArray(payload.actions) ? payload.actions : []
  const actions = rawActions.map(function (item) {
    const text = typeof item === 'string' ? item : str(item && item.text)
    return cleanCandidateText(text, card, chat)
  }).filter(Boolean)
  const eventText = typeof payload.event === 'string' ? payload.event : str(payload.event && payload.event.text)
  const event = cleanCandidateText(eventText, card, chat)
  const sceneText = typeof payload.scene === 'string' ? payload.scene : str(payload.scene && payload.scene.text)
  const scene = cleanCandidateText(sceneText, card, chat)
  const items = actions.map(function (text) { return { type: 'action', text } })
  if (scriptMode && event !== '') items.push({ type: 'action', text: event })
  if (scene !== '') items.push({ type: 'scene', text: scene })
  return validatedChoices(items, scriptMode, logger)
}

const MAX_CANDIDATE_USER_CHARS = 600
const MAX_RETRY_AVOID_CHOICES = 5
const MAX_RETRY_CHOICE_CHARS = 50

function previousChoicesForSameReply(chat, messageId) {
  const saved = chat?.candidates
  const currentId = str(messageId).trim()
  if (!saved || currentId === '' || str(saved.messageId).trim() !== currentId) return []
  const raw = Array.isArray(saved.choices) ? saved.choices : []
  if (raw.length === 0) return []
  // 大量模式优先列出精选与全局项，少量模式取前几条，控制重试提示体积。
  const featured = raw.filter(item => item?.type === 'featured')
  const globals = raw.filter(item => item?.type === 'event' || item?.type === 'scene')
  const prioritized = featured.length > 0 ? featured.concat(globals) : raw
  const out = []
  for (const item of prioritized) {
    if (out.length >= MAX_RETRY_AVOID_CHOICES) break
    const text = str(item?.text).replace(/\s+/g, ' ').trim()
    if (!text) continue
    const clipped = text.length > MAX_RETRY_CHOICE_CHARS ? text.slice(0, MAX_RETRY_CHOICE_CHARS) + '…' : text
    if (!out.includes(clipped)) out.push(clipped)
  }
  return out
}

function isHiddenHistoryMessage(message) {
  return message?.tavernHidden === true || message?.is_hidden === true || message?.hidden === true
}

function buildMessages(chat, card, selection, now, limit = 3, { includeUser = false } = {}) {
  const history = chat.messages || []
  const maxAssistants = Math.max(1, Number(limit) || 3)
  const assistantIndices = []
  for (let index = history.length - 1; index >= 0 && assistantIndices.length < maxAssistants; index--) {
    const message = history[index]
    if (message?.role !== 'assistant' || isHiddenHistoryMessage(message)) continue
    const text = messageText(message, card, chat)
    if (text !== '') assistantIndices.unshift({ index, text })
  }
  const source = []
  if (includeUser && assistantIndices.length > 0) {
    let start = assistantIndices[0].index
    // 包含最早入选正文之前紧邻的玩家输入，帮助模型识别前几轮已经尝试过的方向。
    for (let index = start - 1; index >= 0; index--) {
      const candidate = history[index]
      if (isHiddenHistoryMessage(candidate)) continue
      const role = candidate?.role
      if (role === 'assistant') break
      if (role === 'user') {
        start = index
        break
      }
    }
    const assistantByIndex = new Map(assistantIndices.map(item => [item.index, item.text]))
    const end = assistantIndices[assistantIndices.length - 1].index
    for (let index = start; index <= end; index++) {
      const message = history[index]
      if (isHiddenHistoryMessage(message)) continue
      if (message?.role === 'assistant') {
        const text = assistantByIndex.get(index)
        if (text) source.push({ role: 'assistant', text })
      } else if (message?.role === 'user') {
        const text = messageText(message, card, chat).trim()
        if (text !== '') {
          const clipped = text.length > MAX_CANDIDATE_USER_CHARS ? text.slice(0, MAX_CANDIDATE_USER_CHARS) + '…' : text
          source.push({ role: 'user', text: clipped })
        }
      }
    }
  } else {
    for (const item of assistantIndices) source.push({ role: 'assistant', text: item.text })
  }
  const messages = []
  for (let index = 0; index < source.length; index++) {
    const item = source[index]
    messages.push({
      id: 'm' + index + '-' + now().toString(36),
      role: item.role,
      content: [{ type: 'text', text: item.text }],
      source: item.role === 'assistant'
        ? { kind: 'model', provider: selection.provider, model: selection.model }
        : { kind: 'user' }
    })
  }
  return messages
}

export const FOREGROUND_CHOICES_OPEN_TAG = '<story_choices>'
export const FOREGROUND_CHOICES_CLOSE_TAG = '</story_choices>'

const FOREGROUND_CANDIDATE_GUIDE = 'Apply the current Guide to the directions and wording of the choices. Start from the state reached in the completed prose. An event proposed by the Guide that has yet to play out can be a next-turn possibility.'
const EXPANDED_FOREGROUND_CHOICES = promptSection('story_choices',
  '{"actors":[{"name":"...","actions":["...","...","..."]},{"name":"...","actions":["...","...","..."]}],"event":"...","scene":"...","featured":[{"actors":["...","..."],"event":false,"scene":false,"text":"..."}]}')
const COMPACT_FOREGROUND_CHOICES = promptSection('story_choices', '{"actions":["...","...","...","..."],"scene":"..."}')

export const FOREGROUND_CANDIDATES_PROMPT = [
  '<foreground_story_candidates>',
  'After finishing the story prose for this turn, append a `<story_choices>` block at the very end on a new line (inside `submit_story` `content` if using tool submission, or at the end of your text reply):',
  EXPANDED_FOREGROUND_CHOICES,
  FOREGROUND_CANDIDATE_GUIDE,
  'Requirements for the choices (~40 characters each for individual items, ~50–70 characters for featured combinations, in the story\'s language):',
  '- Advance the story meaningfully while staying strictly faithful to its genre and tone (never force artificial conflict or intrigue where it does not belong): every choice should bring a clear next beat, decision, discovery, relationship step, or fresh shift—avoid pure micro-expressions, posture tweaks, passive waiting, or circling on recent turns\' back-and-forth.',
  '- `actors` lists the active characters in the scene, placing the current focal counterpart / spotlight partner FIRST:',
  '  - Follow the story\'s narrative perspective: if a first-person player avatar (`我`) is in the scene, include `"我"` with 3 actions; if the story is third-person or has no `"我"`, use actual character names and do not invent `"我"`.',
  '  - Include up to 3 active non-player characters currently in the scene or poised to intervene: 3 actions when 1 other character is present, or 2 actions each when 2–3 other characters are present (in pure third-person ensemble prose without a single player avatar, list 1–3 main present characters: 3 actions each for 1–2 characters, or 3 for the focal character and 2 each for the others when 3 characters are present).',
  '  - State the acting character clearly in every action and vary both direction and stride with no overlap (mix direct forward progress, an unexpected/interesting angle true to the character, and introducing a fresh topic, detail, desire, or initiative).',
  '- `event` holds 1 genre-fitting fresh development, sudden interaction, outside arrival, or unexpected shift within the current scene that adds real momentum.',
  '- `scene` holds 1 substantive scene transition wrapping up a spent beat and moving to a new time, location, or next situation.',
  '- `featured` holds 2–4 curated ensemble combinations for the default Featured tab: pick compatible, momentum-building intentions across different `actors` (and `event` or `scene`), then blend and smooth them into ONE concise, cohesive, causal staging line instead of mechanically concatenating separate lines; combine at least 2 elements per item (2–3 characters from `actors`, or 1+ character with `event: true` or `scene: true`; omit or keep fewer only when a single character is completely alone); span different strides and flavors (mix clear forward progress, a fresh turn or `event: true` development, and—when 3–4 items—a clean `scene: true` jump or surprising character-driven opening).',
  '- When `<plot_compass>` is active in context, you may optionally include `routeTags` (array aligned with `actions` on an actor group) and `routeTag` (on `featured` items) with the short 2–6 char route label.',
  '- Write as concrete director staging instructions matching the current tone and rating (both SFW and explicit NSFW are fully supported). Do not write anything after `</story_choices>`.',
  '</foreground_story_candidates>'
].join('\n')

const COMPACT_FOREGROUND_CANDIDATES_PROMPT = [
  '<foreground_story_candidates>',
  'After finishing the story prose, append exactly four distinct, story-advancing actions and one substantive scene transition for the next turn, in the story\'s language. Use this flat JSON block at the end of the prose (inside submit_story content when using tool submission):',
  COMPACT_FOREGROUND_CHOICES,
  FOREGROUND_CANDIDATE_GUIDE,
  'Stay strictly faithful to the story\'s genre and tone without forcing artificial conflict. Give each choice a clear step forward (decision, progress, fresh angle, new element, or another character\'s initiative) instead of circling with micro-reactions or repeated banter; make `scene` jump past a spent moment to a new time, place, or situation. Keep each choice short and concrete (~40 characters). End the reply at the closing tag.',
  '</foreground_story_candidates>'
].join('\n')

export function foregroundCandidatePrompt(chat, expanded = false) {
  if ((chat?.mode || 'story') !== 'story' || chat?.backgroundTasks?.foregroundCandidates !== true) return ''
  return expanded ? FOREGROUND_CANDIDATES_PROMPT : COMPACT_FOREGROUND_CANDIDATES_PROMPT
}

export function foregroundCandidateReminder(expanded) {
  const example = expanded ? EXPANDED_FOREGROUND_CHOICES : COMPACT_FOREGROUND_CHOICES
  return promptSection('story_choices_reminder', prompt('foreground-candidate-reminder').replace('{{storyChoices}}', example))
}

// What may follow the real choices block: whitespace, comments, and the card
// protocol's own closing/self-closing tags (`<story_done/></story_after_format></story_plot>`), never prose.
const CHOICES_TAIL_RE = /^(?:\s*(?:<!--[\s\S]*?-->|<\/?[a-zA-Z][\w:.-]*(?:\s[^>]*)?\/?>))*\s*$/

/**
 * Extract the trailing `<story_choices>...</story_choices>` block of a foreground reply.
 * Returns `{ proseText, choices, hadTag }`, where `choices` is either a validated
 * choice array or `null` if no valid block was present. The trailing block (complete
 * or truncated at max-tokens) is stripped from `proseText`.
 *
 * Only the last tag can be the block. A story that explains its own protocol quotes
 * the tag in the prose (`…附上 \`<story_choices>{"actions":…}</story_choices>\``), and a
 * first-match search cut the round at that quote: the save then kept only the planning
 * text before it as the body, and the round showed an empty story.
 */
export function extractForegroundStoryChoices(rawText, { card, chat, expanded, logger } = {}) {
  const source = str(rawText)
  const lower = source.toLowerCase()
  const open = lower.lastIndexOf(FOREGROUND_CHOICES_OPEN_TAG)
  if (open < 0) return { proseText: source, choices: null, hadTag: false }
  const afterOpen = open + FOREGROUND_CHOICES_OPEN_TAG.length
  const close = lower.indexOf(FOREGROUND_CHOICES_CLOSE_TAG, afterOpen)
  // Closed and then followed by prose: that was a quote inside the story, not the block.
  const tail = close >= 0 ? source.slice(close + FOREGROUND_CHOICES_CLOSE_TAG.length) : ''
  if (close >= 0 && !CHOICES_TAIL_RE.test(tail)) return { proseText: source, choices: null, hadTag: false }
  const proseText = source.slice(0, open).trimEnd()
  const payload = str(source.slice(afterOpen, close >= 0 ? close : source.length)).trim()
  function rejected(reason) {
    const tier = expanded ? 'expanded' : 'compact'
    logger?.warn?.(`dsh-tavern: 前台候选项提取失败 (${tier}, ${reason})`)
    return { proseText, choices: null, hadTag: true }
  }
  if (payload === '') return rejected('empty-payload')
  const parsed = parseJsonLenient(payload, null)
  if (parsed === null) return rejected('invalid-json')
  try {
    const choices = parseSubmittedChoices(parsed, { card, chat, expanded, lenientGlobal: true })
    return { proseText, choices, hadTag: true }
  } catch (error) {
    return rejected(error instanceof CandidateValidationError ? error.reason : 'invalid-choices')
  }
}

export const CANDIDATE_SUBMIT_TOOL_NAME = 'candidate_submit_choices'

// The submission keeps its own attempts outside the round's lookup budget: reading the script never locks out the call
// that saves the choices.
const CANDIDATE_SUBMIT_ATTEMPTS = 5

export const CANDIDATE_SUBMIT_TOOL = Object.freeze({
  name: CANDIDATE_SUBMIT_TOOL_NAME,
  countsTowardLimit: false,
  description: '提交本轮候选项。自由故事提交 actors（按焦点对手戏角色优先排列的在场角色行动分组，含第一人称「我」或第三人称角色名）、event（1 条当前场景突发互动/事件）、scene（1 条场景切换），以及 featured（2–4 条由不同角色及可选事件/场景融合顺写而成的精简连贯精选调度）；剧本模式只提交 1 项变化，填入 actions 或 scene，另一项留空。',
  parameters: Object.freeze({
    type: 'object',
    additionalProperties: false,
    properties: {
      actors: {
        type: 'array',
        maxItems: 4,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1 },
            actions: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', minLength: 1 } },
            routeTags: { type: 'array', minItems: 0, maxItems: 4, items: { type: 'string' }, description: '与 actions 下标一一对应的可选剧情路线短签（当上下文提供 plot_compass_candidates 时填写）' }
          },
          required: ['name', 'actions']
        }
      },
      event: { type: 'string' },
      eventRouteTag: { type: 'string' },
      actions: { type: 'array', minItems: 0, maxItems: 4, items: { type: 'string', minLength: 1 } },
      scene: { type: 'string' },
      sceneRouteTag: { type: 'string' },
      featured: {
        type: 'array',
        minItems: 0,
        maxItems: 4,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            actors: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', minLength: 1 } },
            event: { type: 'boolean' },
            scene: { type: 'boolean' },
            routeTag: { type: 'string', description: '可选剧情路线短签（对应剧情罗盘路线 tag）' },
            text: { type: 'string', minLength: 1 }
          },
          required: ['actors', 'text']
        }
      }
    }
  })
})

const COMPACT_CANDIDATE_SUBMIT_TOOL = Object.freeze({
  name: CANDIDATE_SUBMIT_TOOL_NAME,
  countsTowardLimit: false,
  description: '提交本轮少量候选。actions 填 4 条行动，scene 填 1 条场景切换。',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['actions', 'scene'],
    properties: {
      actions: { ...CANDIDATE_SUBMIT_TOOL.parameters.properties.actions, minItems: 4 },
      scene: { type: 'string', minLength: 1 }
    }
  }
})

function clampTransientCandidateCount(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 3
  return Math.min(6, Math.max(1, Math.floor(num)))
}

function buildPluginCandidateSubmitTool(count) {
  const limit = clampTransientCandidateCount(count)
  return Object.freeze({
    name: CANDIDATE_SUBMIT_TOOL_NAME,
    countsTowardLimit: false,
    description: `提交 ${limit} 条符合本次场景引导词的候选项。candidates 数组每项包含 text（候选回复或行动文本）和可选 label（2–8 字简短标签/语气标签）。`,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['candidates'],
      properties: {
        candidates: {
          type: 'array',
          minItems: 1,
          maxItems: limit,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['text'],
            properties: {
              text: { type: 'string', minLength: 1 },
              label: { type: 'string' }
            }
          }
        }
      }
    }
  })
}

function transientCandidateTaskPrompt(count) {
  const limit = clampTransientCandidateCount(count)
  return [
    `Generate ${limit} distinct candidate options tailored to this request using the full story context, character voices, and recent developments already present in this session.`,
    'Strictly follow any custom scenario or interface instructions in `<regeneration_guidance>` (for example: phone/WeChat chat replies, short colloquial messages, or custom card UI choices).',
    `Submit the result by calling \`${CANDIDATE_SUBMIT_TOOL_NAME}\` with \`candidates\`: an array of ${limit} items, each containing \`text\` (in the story's language) and an optional short \`label\` (2–8 characters describing tone or angle).`
  ].join('\n')
}

function parsePluginSubmittedCandidates(args, { card, chat, count = 3 } = {}) {
  const limit = clampTransientCandidateCount(count)
  const payload = args !== null && typeof args === 'object' ? args : {}
  const seen = new Set()
  const out = []
  function pushItem(rawText, extra = {}) {
    if (out.length >= limit) return
    const text = cleanCandidateText(rawText, card, chat)
    if (text === '' || seen.has(text)) return
    seen.add(text)
    const label = cleanCandidateText(extra.label, card, chat).slice(0, 24).trim()
    const routeTag = cleanRouteTag(extra.routeTag, card, chat)
    const actor = cleanCandidateText(extra.actor, card, chat)
    const type = choiceType(extra.type)
    out.push({
      text,
      ...(label ? { label } : {}),
      ...(type ? { type } : {}),
      ...(actor ? { actor } : {}),
      ...(routeTag ? { routeTag } : {})
    })
  }
  if (Array.isArray(payload.candidates)) {
    for (const item of payload.candidates) {
      if (typeof item === 'string') pushItem(item)
      else if (item && typeof item === 'object') {
        pushItem(item.text, { label: item.label || item.tag || item.tone, routeTag: item.routeTag, actor: item.actor, type: item.type })
      }
    }
  }
  // Fallback: tolerate native candidate_submit_choices shapes if the model follows earlier turns in shared history.
  if (out.length === 0 && Array.isArray(payload.actions)) {
    for (const item of payload.actions) {
      if (typeof item === 'string') pushItem(item, { type: 'action' })
      else if (item && typeof item === 'object') pushItem(item.text, { label: item.label || item.routeTag, routeTag: item.routeTag, actor: item.actor, type: 'action' })
    }
  }
  if (out.length === 0 && Array.isArray(payload.featured)) {
    for (const item of payload.featured) {
      if (item && typeof item === 'object') pushItem(item.text, { label: item.label || item.routeTag, routeTag: item.routeTag, type: 'featured' })
    }
  }
  if (out.length === 0 && Array.isArray(payload.actors)) {
    for (const entry of payload.actors) {
      if (!entry || typeof entry !== 'object') continue
      const actor = cleanCandidateText(entry.name || entry.actor, card, chat)
      const actions = Array.isArray(entry.actions) ? entry.actions : []
      const routeTags = Array.isArray(entry.routeTags) ? entry.routeTags : []
      for (let i = 0; i < actions.length; i++) {
        const raw = actions[i]
        pushItem(typeof raw === 'string' ? raw : raw?.text, {
          label: typeof raw === 'object' ? (raw?.label || raw?.routeTag) : routeTags[i],
          routeTag: typeof raw === 'object' ? raw?.routeTag : routeTags[i],
          actor,
          type: 'action'
        })
      }
    }
  }
  if (out.length === 0 && payload.event !== undefined) {
    pushItem(typeof payload.event === 'string' ? payload.event : payload.event?.text, { type: 'event', routeTag: payload.eventRouteTag ?? payload.event?.routeTag })
  }
  if (out.length === 0 && payload.scene !== undefined) {
    pushItem(typeof payload.scene === 'string' ? payload.scene : payload.scene?.text, { type: 'scene', routeTag: payload.sceneRouteTag ?? payload.scene?.routeTag })
  }
  if (out.length === 0) throw new Error('模型没有返回至少 1 个有效候选项')
  return out
}

export const SCRIPT_READ_TOOL = Object.freeze({
  name: 'tavern_read_script',
  description: '按段号读取剧本原文。查阅不改变剧本进度。',
  parameters: {
    type: 'object',
    required: ['position'],
    properties: {
      position: { type: 'integer', minimum: 1, description: '要读的段号，从 1 编号。例如第 3 段填 3。' }
    },
    additionalProperties: false
  }
})

export const SCRIPT_POINT_TOOL = Object.freeze({
  name: 'tavern_point_script',
  description: '正文已经演到更后面的情节时，才指定下一轮从第几段接着写。候选提交成功后生效。',
  parameters: {
    type: 'object',
    required: ['position'],
    properties: {
      position: { type: 'integer', minimum: 1, description: '下一轮续写的剧本段号' }
    },
    additionalProperties: false
  }
})

function readCandidateScript(script, card, chat, call) {
  const total = script.chunks.length
  const args = call.arguments !== null && typeof call.arguments === 'object'
    ? call.arguments
    : parseJsonLenient(call.arguments)
  const position = args?.position
  if (!Number.isSafeInteger(position) || position < 1 || position > total + 1) throw new Error(`请用 position 指定第 1 至 ${total + 1} 段。`)
  if (position > total) return '剧本到这里结束。'
  const projected = projectAgentContent(script.chunks[position - 1].text, {
    charName: str(card && card.name),
    macroState: chat && chat.macroState
  })
  return scriptPassagesText([{ number: position, text: projected.agentText }])
}

export function createCandidateGenerator(options) {
  if (options === null || typeof options !== 'object') throw new Error('缺少候选项生成依赖')
  if (typeof options.prompt !== 'function') throw new Error('缺少提示词目录')
  const prompt = options.prompt
  const store = options.store
  const model = options.model
  const planner = options.planner
  const scripts = options.scripts
  const timeline = options.timeline
  const tasks = options.tasks || createBackgroundTaskCoordinator({ store, timeline })
  const waitUntilSettled = typeof options.waitUntilSettled === 'function' ? options.waitUntilSettled : async function () {}
  const now = typeof options.now === 'function' ? options.now : Date.now
  const logger = options.logger || console

  async function prepare(input) {
    async function reportStage(stage) {
      if (typeof input.onStage !== 'function') return
      try {
        await input.onStage(stage)
      } catch (error) {
        if (logger && typeof logger.warn === 'function') logger.warn(`dsh-tavern: 候选任务阶段 ${stage} 发布失败，将继续执行并由持久状态恢复：${str(error && error.message || error)}`)
      }
    }
    let chat = await store.chatForSession(input.sessionId)
    if (chat === undefined || chat === null) throw new Error('当前会话没有绑定人物卡')
    if (chat.mode === 'card') throw new Error('卡片模式不生成剧情候选项')
    const requestId = str(input.requestId).trim().slice(0, 160)
    let taskRun = null
    const activity = tasks.activity(chat)
    if (activity.busy && activity.role === 'candidate') {
      try { taskRun = await tasks.begin(chat, 'candidate', { requestId, bindExistingSession: true, prepareCommit: input.prepareCommit }) }
      catch (_error) { throw new Error('后台 Agent 正在执行 ' + activity.role + '，请等待完成后再生成候选项') }
    }
    function preparedValue() {
      if (typeof input.onStarted === 'function') input.onStarted({ operationId: taskRun.operationId, basedOn: taskRun.basedOn })
      if (taskRun.created !== false) return null
      return Object.freeze({
        operationId: taskRun.operationId,
        basedOn: taskRun.basedOn,
        created: false,
        async execute() { throw new Error('重复的候选启动请求不能再次执行') }
      })
    }
    if (taskRun !== null) {
      const duplicate = preparedValue()
      if (duplicate !== null) return duplicate
    }
    await waitUntilSettled(chat)
    chat = await store.readChat(chat.id)
    if (chat && await options.followScriptBinding?.(chat)) chat = await store.readChat(chat.id)
    if (!chat) throw new Error('聊天不存在')
    const mode = chat.mode || 'story'
    if (mode === 'card') throw new Error('卡片模式不生成剧情候选项')
    const reply = chat.messages?.findLast(message => message.role === 'assistant')
    const turn = Number(reply?.turn) || 0
    // Read the selected swipe from the same post-settlement Chat as the candidate body.
    // The requested ID can be a Chat row UID or a native reply ID (auto generation).
    let settledReply = null
    if (turn > 0 && !chat.regenInProgress && !reply.placeholder && !reply.regenerationDiscarded
      && !isHiddenHistoryMessage(reply) && (mvuStatusConfirmed(reply) || (reply.greeting && verifiedWidgetSnapshot(chat, reply)))) {
      const messageId = str(input.messageId)
      const swipeId = Number(reply.swipeId) || 0
      const variables = reply.variables?.[swipeId]
      if (variables && messageId && (messageId === str(reply.messageUid || reply.id)
        || messageId === assistantResultForTurn(options.sessionFor?.(input.sessionId), turn)?.event?.data?.message?.id)) {
        const textVersion = await options.replyTextVersion?.(input.sessionId, turn).catch(() => null)
        settledReply = { messageId, swipeId, variables, textVersion }
      }
    }
    const expectedTimeline = { branchId: str(chat.timeline?.branchId), revision: Number(chat.timeline?.revision) || 0 }
    const cardPath = str(chat.cardPath || chat.cardId)
    const card = await store.readCard(cardPath, chat)
    if (card === undefined) throw new Error('人物卡不存在: ' + cardPath)
    const selection = model.selection(chat)
    if (selection === null || selection === undefined) throw new Error('没有可用的模型配置')
    const scriptMode = mode === 'script'
    const expanded = !scriptMode && (await options.expandedCandidates?.(chat)) === true
    const submitTool = scriptMode || expanded ? CANDIDATE_SUBMIT_TOOL : COMPACT_CANDIDATE_SUBMIT_TOOL
    let script = null
    let scriptWindow = null
    if (scriptMode) {
      script = scriptForState(await store.readScript(cardPath), chat.scriptState)
      if (script === undefined || !Array.isArray(script.chunks) || script.chunks.length === 0) throw new Error('剧本文件不存在，请重新为人物卡导入剧本')
      scriptWindow = scripts.inspect({ script, state: chat.scriptState, request: { kind: 'choice', recommend: true } })
    }
    const task = prompt(scriptMode ? 'candidate-script' : expanded ? 'candidate-story' : 'candidate-story-compact')
    const preparedWorldbook = typeof options.worldBookContext === 'function' ? await options.worldBookContext(chat, card) : undefined
    const constantWorldBookContext = preparedWorldbook !== undefined ? preparedWorldbook.context : typeof options.stableWorldBookContext === 'function'
      ? await options.stableWorldBookContext(chat, card) : ''
    const context = await planner.plan({
      purpose: 'candidate', card, chat, task, scriptWindow, constantWorldBookContext,
      guideRequest: buildGuideRequest({ stage: 'candidate', chat })
    })
    taskRun = await tasks.begin(chat, 'candidate', { requestId, bindExistingSession: true, prepareCommit: input.prepareCommit, expectedTimeline, queue: true })
    const duplicate = preparedValue()
    if (duplicate !== null) return duplicate
    if ((taskRun.chat.mode || 'story') !== mode) {
      const error = new Error('游玩模式已变化，请重新生成候选项')
      await taskRun.fail(error)
      throw error
    }
    // expectedTimeline guards the prepared window; the task chat is metadata, not its body projection.
    if (scriptMode && !isDeepStrictEqual(taskRun.chat.scriptState, chat.scriptState)) {
      const error = new Error('剧本游标已变化，请重新生成候选项')
      await taskRun.fail(error)
      throw error
    }
    const participantRequest = taskRun.participantRequest
    const persistentSessionId = str(participantRequest.sessionId)
    const guidance = str(input.guidance).trim().slice(0, 600)
    const previousChoices = scriptMode ? [] : previousChoicesForSameReply(chat, input.messageId)
    let request = '为眼下这一幕提交一个新选项。'
    if (scriptMode) {
      if (chat.macroState?.userName) request += `玩家是${chat.macroState.userName}，如有改名，以最新正文为准。`
    } else {
      request = PROMPT_PROSE.p001 + TASK_PROMPT_PROSE.p006 + turn + TASK_PROMPT_PROSE.p007
      if (chat.macroState?.userName) request += TASK_PROMPT_PROSE.p008 + chat.macroState.userName + TASK_PROMPT_PROSE.p009
      if (previousChoices.length > 0) {
        request += TASK_PROMPT_PROSE.p010 + previousChoices.map(item => '- ' + item).join('\n')
      }
    }
    let submittedChoices = null
    let submissionError = null
    let submitAttempts = 0
    let pointedPosition
    async function onToolCall(call) {
      if (call && call.name === CANDIDATE_SUBMIT_TOOL_NAME) {
        if (++submitAttempts > CANDIDATE_SUBMIT_ATTEMPTS) return JSON.stringify({ ok: false, retryable: false, error: '候选已提交 ' + CANDIDATE_SUBMIT_ATTEMPTS + ' 次仍未通过，本轮结束。' })
        try {
          const args = call.arguments !== null && typeof call.arguments === 'object' ? call.arguments : parseJsonLenient(call.arguments)
          submittedChoices = parseSubmittedChoices(args, { card, chat, scriptMode, expanded, logger })
          submissionError = null
          return JSON.stringify({ ok: true, accepted: submittedChoices.length })
        } catch (error) {
          submittedChoices = null
          submissionError = error
          return JSON.stringify({ ok: false, retryable: true, error: str(error && error.message || error) })
        }
      }
      if (scriptMode && call?.name === SCRIPT_READ_TOOL.name) return readCandidateScript(script, card, chat, call)
      if (scriptMode && call?.name === SCRIPT_POINT_TOOL.name) {
        if (scriptWindow.ended) return '剧本已结束。'
        const args = call.arguments !== null && typeof call.arguments === 'object'
          ? call.arguments : parseJsonLenient(call.arguments)
        const first = scriptWindow.cursor + 1
        const position = args?.position
        if (!Number.isSafeInteger(position) || position < first || position > scriptWindow.total) {
          return `请选择第 ${first} 至 ${scriptWindow.total} 段。`
        }
        pointedPosition = position === first ? undefined : position
        return `候选提交后从第 ${position} 段续写。`
      }
      if (scriptMode) return JSON.stringify({ ok: false, retryable: true, error: '当前剧本候选任务支持查阅、定位和提交候选。' })
      return JSON.stringify({ ok: false, retryable: true, error: '当前候选任务只允许调用 candidate_submit_choices' })
    }
    const callOptions = {
      ...options.requestAnchor?.(chat, taskRun),
      onPersistentSessionReady: id => taskRun.bindSession(id, { stateOnly: true }),
      preparedWorldbook,
      sessionId: input.sessionId,
      task: 'candidate',
      turn,
      settledReply,
      selection,
      temperature: previousChoices.length > 0 ? 0.95 : 0.8,
      system: context.taskText,
      backgroundContext: context.stableText,
      turnContext: context.dynamicText,
      candidateScriptWindow: context.candidateScriptWindow,
      systemPromptText: context.systemPromptText,
      postHistoryText: context.postHistoryText,
      messages: buildMessages(chat, card, selection, now, 3, { includeUser: !scriptMode }),
      candidateRequest: { text: request, guideText: context.guideText, guidance, scriptMode },
      persistent: true,
      persistentSessionId,
      rewindTo: participantRequest.rewindTo,
      rewindFormatVersion: participantRequest.formatVersion,
      webSearchEnabled: chat.webSearchEnabled === true
    }
    async function execute() {
      let run
      try {
        await reportStage('generating')
        run = await model.runCandidate(Object.assign({}, callOptions, {
          tools: scriptMode ? [SCRIPT_READ_TOOL, SCRIPT_POINT_TOOL, submitTool] : [submitTool],
          onToolCall,
          ...(scriptMode ? { maxToolCalls: 15 } : {}),
          stopToolsWhen: function () { return submittedChoices !== null },
          acceptWithoutText: function () { return submittedChoices !== null }
        }))
      } catch (error) {
        await taskRun.fail(error).catch(function (persistError) {
          if (logger && typeof logger.warn === 'function') logger.warn(`dsh-tavern: 候选模型失败后无法持久化终态：${str(persistError && persistError.message || persistError)}`)
        })
        if (logger && typeof logger.error === 'function') logger.error('dsh-tavern: 候选项生成失败:', str(error && error.message || error))
        throw candidateFailure('generating', '候选 Agent 生成失败', error)
      }
      const text = run.text
      const traceSessionId = str(run.traceSessionId)
      const participant = taskRun.participant(run)
      let choices
      try {
        await reportStage('validating')
        if (submittedChoices === null) throw submissionError || new Error('模型未调用 candidate_submit_choices 提交有效候选项')
        choices = submittedChoices
      } catch (error) {
        if (logger && typeof logger.error === 'function') {
          logger.error('dsh-tavern: 候选项输出无效:', str(error && error.message || error))
          logger.error('dsh-tavern: 候选项原始输出:', str(text).slice(0, 1200))
        }
        await taskRun.commit({ stateChanged: false, participant }).catch(function (persistError) {
          if (logger && typeof logger.warn === 'function') logger.warn(`dsh-tavern: 候选输出无效后无法持久化终态：${str(persistError && persistError.message || persistError)}`)
        })
        throw candidateFailure('validating', '候选输出无效', error)
      }
      let savedCandidates = null
      let completed
      try {
        await reportStage('committing')
        const scriptPosition = scriptMode && (pointedPosition !== undefined || scriptWindow.advances)
          ? scripts.transition({ script, state: taskRun.chat.scriptState, event: { kind: 'candidate-position', cursor: pointedPosition } })
          : null
        completed = await taskRun.commit({
          stateChanged: scriptPosition?.changed === true,
          headerOnly: true,
          participant,
          apply(draft) {
            if ((draft.mode || 'story') !== mode) throw new Error('游玩模式已变化，请重新生成候选项')
            let scriptProjection
            if (scriptMode) {
              if (!isDeepStrictEqual(draft.scriptState, taskRun.chat.scriptState)) throw new Error('剧本游标已变化，请重新生成候选项')
              if (scriptPosition) draft.scriptState = scriptPosition.state
              const cursor = scriptPosition?.state.cursor ?? scriptWindow.cursor
              scriptProjection = { cursor, ended: cursor >= scriptWindow.total }
            }
            draft.candidates = {
              messageId: str(input.messageId), choices, generatedAt: now(), script: scriptProjection,
              requestId, operationId: taskRun.operationId,
              traceSessionId, traceSessionIds: traceSessionId === '' ? [] : [traceSessionId],
              traceMode: 'continuable', basedOn: taskRun.basedOn
            }
            savedCandidates = draft.candidates
          }
        })
      } catch (error) {
        await taskRun.fail(run).catch(persistError => logger?.warn?.(`dsh-tavern: 候选保存失败后无法持久化终态：${str(persistError?.message || persistError)}`))
        throw candidateFailure('committing', '候选已经生成，但保存失败', error)
      }
      if (completed.status === 'missing') throw new Error('聊天不存在: ' + chat.id)
      if (completed.status !== 'committed') throw new Error('剧情状态已变化，本次候选项已作废，请重新生成')
      if (!savedCandidates) throw new Error('游玩模式已变化，请重新生成候选项')
      await reportStage('publishing')
      return {
        messageId: savedCandidates.messageId,
        choices: savedCandidates.choices,
        generatedAt: savedCandidates.generatedAt,
        requestId: savedCandidates.requestId,
        operationId: savedCandidates.operationId,
        traceSessionId: savedCandidates.traceSessionId,
        traceSessionIds: savedCandidates.traceSessionIds,
        traceMode: savedCandidates.traceMode,
        basedOn: savedCandidates.basedOn
      }
    }
    return Object.freeze({ operationId: taskRun.operationId, basedOn: taskRun.basedOn, created: true, startCommitted: taskRun.startCommitted === true, execute })
  }

  async function generate(input) {
    const prepared = await prepare(input)
    return await prepared.execute()
  }

  // Transient plugin candidate generation: reuses the game's resident candidateAgent
  // (shared background Session + model selection + full story/worldbook prefix) without
  // creating a durable timeline/mailbox operation or overwriting `chat.candidates`.
  // `ephemeralTurn: true` instructs background-agent-task.js to rewind the session surface
  // back to the pre-call boundary after completion/failure so main candidateAgent history
  // remains clean and unpolluted.
  async function generateTransient(input = {}) {
    const signal = input.signal
    signal?.throwIfAborted()
    const count = clampTransientCandidateCount(input.count)
    const guidance = str(input.guidance).trim().slice(0, 20000)
    let chat = await store.chatForSession(input.sessionId)
    if (chat === undefined || chat === null) throw new Error('当前会话没有绑定人物卡')
    const mode = chat.mode || 'story'
    if (mode === 'card') throw new Error('卡片模式不生成剧情候选项')
    const cardPath = str(chat.cardPath || chat.cardId)
    const card = await store.readCard(cardPath, chat)
    if (card === undefined) throw new Error('人物卡不存在: ' + cardPath)
    const selection = model.selection(chat)
    if (selection === null || selection === undefined) throw new Error('没有可用的模型配置')
    signal?.throwIfAborted()

    const inspected = typeof timeline?.inspect === 'function' ? timeline.inspect({ chat }) : null
    const branchId = str(inspected?.branchId ?? chat.timeline?.branchId)
    const revision = Number(inspected?.revision ?? chat.timeline?.revision) || 0
    const bgParticipant = inspected?.participants?.background || chat.timeline?.participants?.background || null
    let persistentSessionId = ''
    let rewindTo = null
    let rewindFormatVersion
    if (bgParticipant && bgParticipant.status === 'current' && str(bgParticipant.branchId) === branchId && str(bgParticipant.sessionId) !== '') {
      persistentSessionId = str(bgParticipant.sessionId)
    } else if (bgParticipant && str(bgParticipant.sessionId) !== '') {
      persistentSessionId = str(bgParticipant.sessionId)
      rewindTo = Number.isSafeInteger(bgParticipant.rewindTo) ? bgParticipant.rewindTo : (Number.isSafeInteger(bgParticipant.boundary) ? bgParticipant.boundary : null)
      if (bgParticipant.formatVersion) rewindFormatVersion = bgParticipant.formatVersion
    } else if (chat.candidateAgent && str(chat.candidateAgent.sessionId) !== '') {
      persistentSessionId = str(chat.candidateAgent.sessionId)
    }

    const preparedWorldbook = typeof options.worldBookContext === 'function' ? await options.worldBookContext(chat, card) : undefined
    const constantWorldBookContext = preparedWorldbook !== undefined ? preparedWorldbook.context : typeof options.stableWorldBookContext === 'function'
      ? await options.stableWorldBookContext(chat, card) : ''
    const context = await planner.plan({
      purpose: 'candidate',
      card,
      chat,
      task: transientCandidateTaskPrompt(count),
      constantWorldBookContext,
      guideRequest: buildGuideRequest({ stage: 'candidate', chat })
    })
    signal?.throwIfAborted()

    const latestTurn = Number(chat.messages?.findLast(message => message.role === 'assistant')?.turn) || 0
    let request = `${PROMPT_PROSE.p001} Submit ${count} distinct candidates for this transient request based on the story up to turn ${latestTurn}.`
    if (chat.macroState?.userName) request += TASK_PROMPT_PROSE.p008 + chat.macroState.userName + TASK_PROMPT_PROSE.p009

    const submitTool = buildPluginCandidateSubmitTool(count)
    let submittedCandidates = null
    let submissionError = null
    let submitAttempts = 0
    async function onToolCall(call) {
      if (call && call.name === CANDIDATE_SUBMIT_TOOL_NAME) {
        if (++submitAttempts > CANDIDATE_SUBMIT_ATTEMPTS) {
          return JSON.stringify({ ok: false, retryable: false, error: '候选已提交 ' + CANDIDATE_SUBMIT_ATTEMPTS + ' 次仍未通过，本轮结束。' })
        }
        try {
          const args = call.arguments !== null && typeof call.arguments === 'object' ? call.arguments : parseJsonLenient(call.arguments)
          submittedCandidates = parsePluginSubmittedCandidates(args, { card, chat, count })
          submissionError = null
          return JSON.stringify({ ok: true, accepted: submittedCandidates.length })
        } catch (error) {
          submittedCandidates = null
          submissionError = error
          return JSON.stringify({ ok: false, retryable: true, error: str(error && error.message || error) })
        }
      }
      return JSON.stringify({ ok: false, retryable: true, error: '当前候选任务只允许调用 candidate_submit_choices' })
    }

    const callOptions = {
      ...options.requestAnchor?.(chat, { basedOn: { branchId, revision } }),
      preparedWorldbook,
      sessionId: input.sessionId,
      task: 'candidate',
      turn: latestTurn,
      selection,
      temperature: 0.8,
      system: context.taskText,
      backgroundContext: context.stableText,
      turnContext: context.dynamicText,
      systemPromptText: context.systemPromptText,
      postHistoryText: context.postHistoryText,
      messages: buildMessages(chat, card, selection, now, 3, { includeUser: true }),
      candidateRequest: { text: request, guideText: context.guideText, guidance, scriptMode: false, transient: true, count },
      persistent: true,
      persistentSessionId,
      ...(rewindTo !== null ? { rewindTo } : {}),
      ...(rewindFormatVersion !== undefined ? { rewindFormatVersion } : {}),
      ephemeralTurn: true,
      ...(signal ? { signal } : {}),
      webSearchEnabled: chat.webSearchEnabled === true
    }

    let run
    try {
      run = await model.runCandidate(Object.assign({}, callOptions, {
        tools: [submitTool],
        onToolCall,
        stopToolsWhen: function () { return submittedCandidates !== null },
        acceptWithoutText: function () { return submittedCandidates !== null }
      }))
    } catch (error) {
      if (signal?.aborted) throw signal.reason || error
      if (logger && typeof logger.error === 'function') logger.error('dsh-tavern: 插件候选项生成失败:', str(error && error.message || error))
      throw candidateFailure('generating', '候选 Agent 生成失败', error)
    }

    if (submittedCandidates === null) {
      const error = submissionError || new Error('模型未调用 candidate_submit_choices 提交有效候选项')
      if (logger && typeof logger.error === 'function') {
        logger.error('dsh-tavern: 插件候选项输出无效:', str(error && error.message || error))
        logger.error('dsh-tavern: 插件候选项原始输出:', str(run?.text).slice(0, 1200))
      }
      throw candidateFailure('validating', '候选输出无效', error)
    }

    const traceSessionId = str(run?.traceSessionId)
    return {
      ok: true,
      candidates: submittedCandidates,
      mode,
      ...(traceSessionId ? { traceSessionId } : {}),
      transient: true
    }
  }

  function sameReply(chat, sessionId, askedId, savedId) {
    const events = sessionEvents(options.sessionFor?.(sessionId))
    const reply = id => events.findLast(event => event?.type === 'assistant/message' && event.data?.message?.id === id)
    const asked = reply(askedId)
    if (!asked) return false
    const saved = reply(savedId)
    // Foreground choices can be committed before the replacement reaches the host surface,
    // or under chatBackedPlay where regeneration keeps the synthetic host turn on session.surface.
    const operation = chat.timeline?.operations?.[chat.candidates.operationId]
    const savedTurn = saved ? storyEventTurn(saved) : operation?.kind === 'body' ? Number(operation.turn) : 0
    if (savedTurn <= 0) return false
    const askedTurn = storyEventTurn(asked)
    if (askedTurn === savedTurn) return true
    return !saved && Number(chat.regeneratedDshTurns?.[String(savedTurn)]) === askedTurn
  }

  const CANDIDATE_FIND_HEADER_FIELDS = ['mode', 'regenInProgress', 'candidates', 'regeneratedDshTurns', 'timeline.operations']

  async function find(input) {
    // 仅读取候选项与匹配校验所需的 5 个窄头字段，避免每次切换会话走 readSessionState 全历史扫描。
    const chat = typeof store.headerForSession === 'function'
      ? await store.headerForSession(input.sessionId, CANDIDATE_FIND_HEADER_FIELDS)
      : await (store.stateForSession || store.chatForSession)(input.sessionId)
    if (chat === undefined || chat.candidates === null || typeof chat.candidates !== 'object') return null
    const asked = str(input.messageId)
    const savedId = str(chat.candidates.messageId)
    if (input.latest === true && chat.regenInProgress === true) return null
    // A host may project a different message ID for the same reply. Only use the
    // latest fallback for that reply (or when the host supplies no ID at all).
    if (savedId !== asked) {
      if (input.latest !== true) return null
      if (asked !== '' && !sameReply(chat, input.sessionId, asked, savedId)) return null
    }
    const isScript = (chat.mode || 'story') === 'script'
    const limit = isScript ? 1 : MAX_SAVED_STORY_CHOICES
    const choices = Array.isArray(chat.candidates.choices) ? chat.candidates.choices.map(function (item) {
      if (item === null || typeof item !== 'object') return null
      const normalizedType = choiceType(item.type)
      const type = isScript && normalizedType === 'event' ? 'action' : (normalizedType || 'action')
      const text = str(item.text).trim()
      const routeTag = str(item.routeTag).replace(/^[【〔\[]+|[】〕\]]+$/g, '').trim().slice(0, 12)
      if (type === 'featured') {
        if (isScript) return null
        const actors = Array.isArray(item.actors) ? item.actors.map(function (name) { return str(name).trim() }).filter(Boolean) : []
        return {
          type,
          ...(actors.length > 0 ? { actors } : {}),
          ...(item.hasEvent === true ? { hasEvent: true } : {}),
          ...(item.hasScene === true ? { hasScene: true } : {}),
          ...(routeTag !== '' ? { routeTag } : {}),
          text
        }
      }
      const actor = !isScript && type === 'action' ? str(item.actor).trim() : ''
      return {
        type,
        ...(actor !== '' ? { actor } : {}),
        ...(routeTag !== '' ? { routeTag } : {}),
        text
      }
    }).filter(function (item) { return item !== null && item.text !== '' }).slice(0, limit) : []
    if (choices.length === 0) return null
    const traceSessionIds = Array.isArray(chat.candidates.traceSessionIds) ? chat.candidates.traceSessionIds.map(str).filter(function (id) { return id !== '' }) : []
    const traceSessionId = str(chat.candidates.traceSessionId) || traceSessionIds[traceSessionIds.length - 1] || ''
    return {
      messageId: str(chat.candidates.messageId), choices, generatedAt: Number(chat.candidates.generatedAt) || 0,
      requestId: str(chat.candidates.requestId), operationId: str(chat.candidates.operationId),
      traceSessionId, traceSessionIds, traceMode: chat.candidates.traceMode === 'continuable' ? 'continuable' : 'one-shot',
      basedOn: chat.candidates.basedOn || null
    }
  }

  return Object.freeze({ prepare, generate, generateTransient, find })
}
