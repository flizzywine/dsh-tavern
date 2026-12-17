import { promptSection } from './prompt-section.js'
import { projectAgentContent } from './runtime-content-projection.js'
import { lastUserMessageOf } from './runtime-presets.js'
import { cardSystemPromptText } from './card-system-prompt.js'
import { variableUpdateText } from './variable-update.js'
import { scriptPassagesText } from './script-read-text.js'
import { playerPersonaDescription } from './player-personas.js'
import { formatGuideSection, resolveTurnGuides } from './turn-guides.js'

// Prompt prose source. Keys are stable; interpolation arguments are data.
export const PROMPT_PROSE = Object.freeze({
  p002: "High priority:\n",
  p006: "{{user}} is the player.",
  p014: "Script reference for staging (unplayed content is not a story fact)",
  p016: " · cursor ",
  p017: "The script has ended. Stage only from the finished story text.",
  p020: "Material for this turn: chunks ",
  p021: " of ",
  p022: "\n"
})


function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function playProjector(input, warnings) {
  let macroState = {
    userName: str(input.chat && input.chat.macroState && input.chat.macroState.userName) || '你',
    local: Object.assign({}, input.chat && input.chat.macroState && input.chat.macroState.local || {}),
    global: Object.assign({}, input.chat && input.chat.macroState && input.chat.macroState.global || {})
  }
  const lastUserMessage = lastUserMessageOf(input.chat, input.rawUserText || input.userText)
  const persona = input.chat ? playerPersonaDescription(input.chat, input.card?.name) : ''
  const volatileMode = input.purpose === 'play-card-snapshot' ? 'preserve' : undefined
  return function (text) {
    const result = projectAgentContent(text, {
      charName: str(input.card && input.card.name),
      card: input.card,
      messages: input.chat?.messages,
      persona,
      lastUserMessage,
      volatileMode,
      now: input.now,
      ...input.turnMacros,
      chatId: str(input.chat?.id || input.chat?.sessionId),
      macroState
    })
    macroState = result.macroState
    warnings.push.apply(warnings, result.warnings)
    return result.agentText
  }
}

export function createContextPlanner(options = {}) {
  if (typeof options.prompt !== 'function') throw new Error('缺少提示词目录')
  const prompt = options.prompt

  function personaSection({ chat, card }) {
    if (!chat.playerPersona || chat.playerPersona.builtin || chat.mode === 'card') return []
    const name = str(chat.macroState?.userName) || '你'
    const description = playerPersonaDescription(chat, card.name)
    const text = [name + ' is the player.', description].filter(Boolean).join('\n')
    return [{ kind: 'player-persona', required: true, text: promptSection('player_persona', text) }]
  }

  async function cardSections(input, projectText) {
    const sections = []
    // Rendered worldbook entries have already crossed the runtime projection seam.
    const entries = input.worldBookEntries?.filter(entry => entry.location === 'foreground')
    const projectedWorldBook = entries ? entries.map(entry => entry.text).join('\n\n') : projectText(input.worldBookContext)
    const worldBookSection = projectedWorldBook === '' ? null : { kind: 'world-book', required: false, text: promptSection(input.stableFirst ? 'lorebook_constant' : 'lorebook_activated', projectedWorldBook), ...(entries ? { entries } : {}) }
    const guideSection = input.includeGuides === false ? null : formatGuideSection(
      (await resolveTurnGuides({
        stage: input.guideStage || 'body',
        chat: input.chat,
        turn: input.nativeTurn,
        guideRequest: input.guideRequest,
        guideSections: options.guideSections
      })).items,
      projectText
    )
    const cardInfoSections = []
    const instructionSections = []
    if (input.includeName !== false) cardInfoSections.push({ kind: 'card', required: true, text: promptSection('character_card_name', str(input.card.name)) })
    if (input.includeDetails === true) {
      if (input.includeDescription !== false) {
        const description = [str(input.card.description), input.includePlayerIdentity === false ? '' : PROMPT_PROSE.p006].filter(Boolean).join('\n')
        if (description) cardInfoSections.push({ kind: 'card', required: false, text: promptSection('character_description', projectText(description)) })
      }
      if (input.includePersonality !== false && str(input.card.personality) !== '') cardInfoSections.push({ kind: 'card', required: false, text: promptSection('character_personality', projectText(input.card.personality)) })
      if (input.includeScenario !== false && str(input.card.scenario) !== '') cardInfoSections.push({ kind: 'card', required: false, text: promptSection('opening_scenario', projectText(input.card.scenario)) })
      if (input.includeStyleExample !== false && str(input.card.mes_example) !== '') cardInfoSections.push({ kind: 'card', required: false, text: promptSection('style_examples', projectText(input.card.mes_example)) })
    }
    if (input.includeInstructions !== false) {
      if (input.includePostHistory !== false && str(input.card.post_history_instructions) !== '') instructionSections.push({ kind: 'card-instruction', required: true, text: promptSection('post_history', projectText(input.card.post_history_instructions)) })
      if (input.includeSystemPrompt !== false && str(input.card.system_prompt) !== '') instructionSections.push({ kind: 'card-system-prompt', required: true, text: cardSystemPromptText(projectText(input.card.system_prompt)) })
    }
    if (input.includePersona === true) cardInfoSections.push(...personaSection(input))
    if (input.stableFirst === true) {
      sections.push.apply(sections, cardInfoSections)
      sections.push.apply(sections, instructionSections)
      if (worldBookSection !== null) sections.push(worldBookSection)
      if (guideSection !== null) sections.push(guideSection)
    } else {
      if (worldBookSection !== null) sections.push(worldBookSection)
      if (input.worldBookTitleHints) sections.push({ kind: 'world-book-title-hints', required: false, text: input.worldBookTitleHints })
      if (guideSection !== null) sections.push(guideSection)
      sections.push.apply(sections, cardInfoSections)
      sections.push.apply(sections, instructionSections)
    }
    return sections
  }

  function resultOf(sections, warnings, omitted = []) {
    const projected = sections.map(function (section) { return Object.assign({}, section, { text: str(section.text) }) })
    const text = projected.map(function (section) { return section.text }).filter(Boolean).join('\n\n')
    return {
      text,
      sections: projected,
      audit: {
        included: projected.map(function (section) { return { kind: section.kind, chars: section.text.length, required: section.required === true } }),
        omitted,
        warnings,
        totalChars: text.length
      }
    }
  }

  async function plan(input) {
    const warnings = []
    if (input.purpose === 'play-card-snapshot') {
      const projectText = playProjector(input, warnings)
      return resultOf(await cardSections({
        card: input.card,
        chat: input.chat,
        worldBookContext: input.worldBookContext,
        includeName: true,
        includeDetails: true,
        includeDescription: true,
        includePlayerIdentity: input.chat.mode === 'card',
        includePersona: true,
        includePersonality: true,
        includeScenario: true,
        includeStyleExample: true,
        includeInstructions: true,
        includePostHistory: false,
        includeGuides: false,
        stableFirst: true
      }, projectText), warnings)
    }
    if (input.purpose === 'body') {
      const projectText = playProjector(input, warnings)
      const sections = [{
        kind: 'base', required: true,
        text: prompt('story')
      }]
      sections.push.apply(sections, await cardSections({
        card: input.card,
        chat: input.chat,
        nativeTurn: input.nativeTurn,
        worldBookContext: input.worldBookContext,
        worldBookEntries: input.worldBookEntries,
        worldBookTitleHints: input.worldBookTitleHints,
        guideStage: 'body',
        guideRequest: input.guideRequest,
        includeName: false,
        includeDetails: true,
        includeDescription: false,
        includePersonality: false,
        includeScenario: false,
        includeStyleExample: false,
        includeInstructions: true,
        includeSystemPrompt: false,
        includePostHistory: true
      }, projectText))
      const systemPromptText = projectText(input.card.system_prompt)
      if (input.scriptReference !== null && input.scriptReference !== undefined && str(input.scriptReference.text) !== '') {
        const order = Number(input.scriptReference.order)
        const position = Number.isInteger(order) && order >= 0 ? `第 ${order + 1} 段\n` : ''
        sections.push({ kind: 'script', required: true, text: prompt('script-story') })
        sections.push({ kind: 'script', required: true, text: promptSection('script_reference', position + projectText(input.scriptReference.text)) })
      }
      if (input.variableUpdate) sections.push({ kind: 'variable-update', required: true, text: variableUpdateText(input.variableUpdate) })
      const result = resultOf(sections, warnings, [{ kind: 'stable-card-details', reason: '人物卡基本信息、系统提示和常驻世界书已固定在游戏会话稳定前缀；系统提示变化时另行追加' }])
      result.systemPromptText = systemPromptText
      return result
    }

    if (input.purpose === 'candidate' || input.purpose === 'stage-director') {
      const director = input.purpose === 'stage-director'
      const projectText = playProjector(input, warnings)
      const taskSection = { kind: director ? 'stage-task' : 'candidate-task', required: true, text: str(input.task) }
      const stableSections = []
      const dynamicSections = []
      let candidateGuide, candidateScriptWindow
      const plannedCardSections = await cardSections({
        card: input.card,
        chat: input.chat,
        worldBookContext: input.constantWorldBookContext,
        guideStage: director ? 'stage-director' : 'candidate',
        guideRequest: input.guideRequest,
        includeName: true,
        includeDetails: true,
        includeStyleExample: director || input.scriptWindow === null || input.scriptWindow === undefined,
        includePlayerIdentity: !input.chat.playerPersona || input.chat.playerPersona.builtin,
        includePersona: true,
        includeInstructions: false,
        stableFirst: true
      }, projectText)
      // Candidates receive Guides with the current task's creative directions.
      for (const section of plannedCardSections) {
        if (section.kind === 'guide' && !director) candidateGuide = section
        else if (section.kind === 'guide') dynamicSections.push(section)
        else stableSections.push(section)
      }
      if (input.scriptWindow !== null && input.scriptWindow !== undefined) {
        const window = input.scriptWindow
        let text
        if (director) {
          const position = Math.min(window.cursor + 1, window.total) + ' / ' + window.total
          text = promptSection('script_window', PROMPT_PROSE.p014 + PROMPT_PROSE.p016 + position + '\n' + (window.ended ? PROMPT_PROSE.p017
            : window.chunks.map(chunk => '[' + chunk.id + ']\n' + projectText(chunk.text)).join('\n\n')))
        } else if (window.ended) {
          text = '剧本已结束，顺着正文收尾或开启新的一幕。'
        } else {
          const heading = `共 ${window.total} 段`
          const passages = window.chunks.map((chunk, index) => ({ number: window.cursor + index + 1, text: projectText(chunk.text) }))
          text = promptSection('script_reference', heading + '\n' + scriptPassagesText(passages))
          candidateScriptWindow = { text, heading, positions: passages.map(passage => passage.number) }
        }
        dynamicSections.push({ kind: 'script', required: true, text })
      }
      const systemPromptText = projectText(input.card.system_prompt)
      if (systemPromptText.trim()) stableSections.push({ kind: 'card-system-prompt', required: true, text: cardSystemPromptText(systemPromptText) })
      const postHistoryText = projectText(input.card.post_history_instructions)
      const instructionSections = [
        ...(postHistoryText ? [{ kind: 'card-post-history', required: true, text: promptSection('post_history', postHistoryText) }] : [])
      ]
      const result = resultOf([taskSection].concat(stableSections, instructionSections, dynamicSections, candidateGuide ? [candidateGuide] : []), warnings)
      result.stableText = stableSections.map(function (section) { return str(section.text) }).filter(Boolean).join('\n\n')
      result.candidateScriptWindow = candidateScriptWindow
      if (!director) result.guideText = candidateGuide?.text || ''
      result.dynamicText = dynamicSections.map(function (section) { return str(section.text) }).filter(Boolean).join('\n\n')
      result.taskText = taskSection.text
      result.systemPromptText = systemPromptText
      result.postHistoryText = postHistoryText
      return result
    }

    if (input.purpose === 'card') {
      const prepared = input.sourcePrepared
      const sections = []
      if (prepared !== null && typeof prepared === 'object' && Array.isArray(prepared.window) && prepared.window.length > 0) {
        sections.push({ kind: 'card-source', required: true, text: promptSection('card_source', PROMPT_PROSE.p020 + (Number(prepared.cursorBefore) + 1) + '~' + (Number(prepared.cursorBefore) + prepared.window.length) + PROMPT_PROSE.p021 + prepared.total + PROMPT_PROSE.p022 + prepared.window.map(function (chunk) { return '[' + chunk.title + '] ' + chunk.text }).join('\n\n')) })
      }
      return resultOf(sections, warnings)
    }

    throw new Error('未知上下文用途: ' + str(input.purpose))
  }

  return Object.freeze({ plan })
}
