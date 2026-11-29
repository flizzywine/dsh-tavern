import { createHash } from 'node:crypto'
import { isProducerSource } from './message-source.js'
import { promptSection, promptSectionBody } from './prompt-section.js'

export function projectCandidateScriptContext(session, input) {
  const window = input.candidateScriptWindow
  if (input.task !== 'candidate' || typeof window?.text !== 'string' ||
      typeof window.heading !== 'string' || !promptSectionBody('script_reference', window.text).startsWith(window.heading + '\n') ||
      !Array.isArray(window.positions) || !window.positions.length ||
      typeof input.turnContext !== 'string' || !input.turnContext.endsWith(window.text)) return null

  const digest = createHash('sha256').update(window.text).digest('hex')
  const full = { turnContext: input.turnContext, body: window.text, digest }
  if (Buffer.byteLength(window.text, 'utf8') < 1024 || !input.tools?.some(tool => tool.name === 'tavern_read_script')) return full

  let message
  try {
    message = session.deriveMessages().findLast(message => isProducerSource(message.source, 'dsh-tavern') && message.source.candidateScriptWindow)
  } catch { return full }
  const span = message?.source.candidateScriptWindow
  const text = message?.content?.length === 1 && message.content[0]?.type === 'text' ? message.content[0].text : undefined
  if (span?.version !== 1 || span.digest !== digest || span.length !== window.text.length ||
      !Number.isSafeInteger(span.start) || span.start < 0 || typeof text !== 'string' ||
      text.slice(span.start, span.start + span.length) !== window.text) return full

  const reference = promptSection('script_reference', `${window.heading}\n沿用上次给出的第 ${window.positions.join('、')} 段。若原文已省略，可按段号重读。`)
  return { turnContext: input.turnContext.slice(0, -window.text.length) + reference }
}
