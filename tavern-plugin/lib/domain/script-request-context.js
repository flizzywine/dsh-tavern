import { foregroundFrameText } from './agent-input-frame.js'
import { isProducerSource, producerSource } from './message-source.js'
import { promptSectionBody } from './prompt-section.js'
import { hasProviderContent } from './provider-message-content.js'
import { historicalScriptPassages } from './script-read-text.js'
import { isTurnInput } from './session-turn-input.js'
import { toolResultsOf } from './tool-result-message.js'

const isScriptRead = block => block?.type === 'tool-call' && block.name === 'tavern_read_script'
const isScriptSection = section => section.source?.stage === 'context-plan' && section.source.sectionKind === 'script'

function projectScriptFrame(message) {
  const { source, content } = message || {}
  if (message?.role !== 'user' || !isProducerSource(source, 'dsh-tavern') || source.form !== 'foreground-frame' || !Array.isArray(source.sections)) return message
  if (!source.sections.some(isScriptSection) || content?.length !== 1 || content[0].type !== 'text' ||
      content[0].text !== foregroundFrameText({ contributions: source.sections })) return message

  const sections = source.sections.flatMap(section => {
    if (!isScriptSection(section)) return [section]
    if (section.text.startsWith('【剧本')) return [section]
    if (section.text.startsWith('【本轮剧本')) return [{ ...section, text: section.text.replace('【本轮剧本', '【剧本') }]
    if (!section.text.startsWith('<script_reference>')) return []
    const original = promptSectionBody('script_reference', section.text)
    const text = original.replace(/^Script reference for this turn(?: · chunk (\d+))?\n/, (_, number) => `【剧本${number ? `第 ${number} 段` : ''}】\n`)
    return [text === original ? section : { ...section, text }]
  })
  if (sections.length === source.sections.length && sections.every((section, index) => section === source.sections[index])) return message
  const text = foregroundFrameText({ contributions: sections })
  return text ? { ...message, content: [{ ...content[0], text }], source: { ...source, sections } } : null
}

export function projectScriptRequestContext(messages) {
  const input = messages.findLastIndex(message => message?.role === 'user' &&
    (isTurnInput(message) || message.source?.kind === 'human') && !message.content?.some(block => block?.type === 'tool-result'))
  if (input <= 0) return messages
  const history = messages.slice(0, input).map(projectScriptFrame)
  const callIds = new Set(history.flatMap(message => message?.role === 'assistant'
    ? (message.content || []).filter(isScriptRead).map(block => block.id) : []))
  if (!callIds.size) return history.every((message, index) => message === messages[index])
    ? messages : history.filter(Boolean).concat(messages.slice(input))

  const projected = []
  let passages = []
  for (const message of history) {
    if (!message) continue
    const results = toolResultsOf(message)
    if (!results.length && passages.length) {
      projected.push(...passages)
      passages = []
    }
    for (const result of results) {
      if (!callIds.has(result.toolCallId) || result.isError) continue
      const text = historicalScriptPassages(result.content.filter(block => block.type === 'text').map(block => block.text).join('\n'))
      if (text) passages.push({ id: `${result.toolCallId}:script`, role: 'user', source: producerSource('dsh-tavern', { form: 'script-reading' }),
        content: [{ type: 'text', text: `【剧本参考】\n${text}` }] })
    }
    // Place plain excerpts after the whole tool response so other calls keep their paired results.
    if (message?.role === 'tool' && callIds.has(message.toolCallId)) continue
    const hasRead = message?.role === 'assistant' && message.content?.some(isScriptRead)
    const content = message?.content?.filter(block => !(hasRead && (isScriptRead(block) || block?.type === 'reasoning')) &&
      !(block?.type === 'tool-result' && callIds.has(block.toolCallId)))
    if (!content || content.length === message.content.length) {
      projected.push(message)
      continue
    }
    const { replayState, ...source } = message.source || {}
    const next = { ...message, content, ...(message.source ? { source } : {}) }
    if (content.length && hasProviderContent(next)) projected.push(next)
  }
  return projected.concat(passages, messages.slice(input))
}
