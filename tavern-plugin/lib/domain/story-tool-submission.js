import { bodyGenerationFailure } from './body-generation-failure.js'
import { getCapturedThoughtSignature } from './tool-protocol-enforcement.js'
import { randomUUID, createHash } from 'node:crypto'
import { sessionEvents, sessionScanState } from './session-events.js'
import { turnStartIndex } from './session-turn-input.js'
import { createSessionSurfaceMutator } from './session-surface-mutations.js'
import { toolResultsOf } from './tool-result-message.js'

export const STORY_SUBMIT_TOOL_NAME = 'submit_story'
export const STORY_GENERATE_TOOL_NAME = 'tavern_generate_body'
export const STORY_CONTEXT_TOOL_NAME = 'read_story_context'

export const STORY_THINK_DESCRIPTION = '正式落笔前的剧情推演与构思草稿：围绕当前人物神态、场景细节、情节衔接与文风要求进行充分构思。'
export const STORY_CONTENT_DESCRIPTION = '完整最终输出：保留原有格式和标签，写全，不省略、不改写'

export const STORY_SUBMIT_PROMPT = [
  '<output_method>',
  '本轮写给玩家的全部内容通过 submit_story 提交：把完整输出放进 content 参数。content 之外的文字会被丢弃、玩家看不到，所以不在 content 外写摘要、说明或收尾语。',
  '需要查资料时可以先调用已开放的其他工具，最后再调用 submit_story；每轮只提交一次。',
  'content 就是玩家看到的最终版本：保留全部标签、格式和内容要求，写全，不用省略或占位符代替。',
  '提交成功后本轮结束，不再输出消息。',
  '</output_method>'
].join('\n')

// The strict policy hides every other tool; the prompt must not invite a lookup
// the request cannot serve.
export const STORY_SUBMIT_PROMPT_STRICT = [
  '<output_method>',
  '本轮写给玩家的全部内容通过 submit_story 提交：把完整输出放进 content 参数。本轮只开放这一个工具，不需要先查资料。',
  'content 之外的文字会被丢弃、玩家看不到，所以不在 content 外写摘要、说明或收尾语。',
  '每轮只提交一次；content 就是玩家看到的最终版本：保留全部标签、格式和内容要求，写全，不用省略或占位符代替。',
  '提交成功后本轮结束，不再输出消息。',
  '</output_method>'
].join('\n')

export const STORY_SUBMIT_THINK_NOTE = '调用 submit_story 时，若参数中包含思考字段（analysis 或 think），先在其中完成充分的剧情构思与细节推演，再在 content 参数中写入完整的正式正文。'

// Input-only: the tool is declared solely so the replayed history's calls name a
// tool the provider knows about. It is not this turn's output channel.
export const STORY_INPUT_ONLY_PROMPT = [
  '<output_method>',
  '历史里的 submit_story 调用只是过去正文的记录，不是本轮的提交要求。',
  '本轮请直接输出正文，不要调用 submit_story。',
  '</output_method>'
].join('\n')

export function buildStorySubmitWireSchema({ includeThink = false, thinkField = 'think', extraParts = [] } = {}) {
  const properties = {}
  const order = []
  const required = []
  const resolvedThinkField = thinkField === 'analysis' ? 'analysis' : 'think'
  if (includeThink) {
    properties[resolvedThinkField] = { type: 'string', description: STORY_THINK_DESCRIPTION }
    order.push(resolvedThinkField)
    required.push(resolvedThinkField)
  }
  properties.content = { type: 'string', description: STORY_CONTENT_DESCRIPTION }
  order.push('content')
  required.push('content')
  for (const part of Array.isArray(extraParts) ? extraParts : []) {
    const name = typeof part?.name === 'string' ? part.name.trim() : ''
    if (!name || Object.hasOwn(properties, name)) continue
    properties[name] = {
      type: 'string',
      description: typeof part.description === 'string' && part.description.trim() !== '' ? part.description.trim() : `${name} 内容`
    }
    order.push(name)
    if (part.optional !== true && name !== 'extra') required.push(name)
  }
  return { order, required, properties }
}

// Appended after third-party sections so the last instruction in the system
// prompt is the submission contract without rewriting the message history.
export const STORY_SUBMIT_REMINDER = [
  '<output_method_reminder>',
  '请通过 submit_story 提交本轮完整正文，将写给玩家的全部内容放进 content 参数。',
  '</output_method_reminder>'
].join('\n')

export function appendStorySubmissionReminder(assembly, outputEnabled) {
  if (outputEnabled !== true) return assembly
  const sections = Array.isArray(assembly?.sections) ? assembly.sections : []
  if (!sections.some(section => section.name === 'tavern:story-tool-submission')) return assembly
  return { ...assembly, sections: [...sections, { name: 'tavern:story-tool-submission-reminder', text: STORY_SUBMIT_REMINDER }] }
}

/** A Tavern settings switch; it applies to story and script play only. */
export function storyToolCallEnabled(chat, enabled) {
  return enabled === true && !!chat && (!chat.mode || chat.mode === 'story' || chat.mode === 'script')
}

function validContent(content) {
  if (typeof content !== 'string' || content.trim() === '') throw new Error('正文不能为空，content 必须是非空字符串')
  return content
}

function extractToolReplayMetadata(message, toolCallId) {
  const source = message?.source
  if (!source || typeof source !== 'object') return null
  const provider = typeof source.provider === 'string' ? source.provider : ''
  const model = typeof source.model === 'string' ? source.model : ''
  const replayState = source.replayState
  const api = typeof replayState?.response?.api === 'string' ? replayState.response.api : ''
  let thoughtSignature = ''
  if (Array.isArray(message?.content) && Array.isArray(replayState?.blocks) && message.content.length === replayState.blocks.length) {
    const callIdx = message.content.findIndex(block => block?.type === 'tool-call' && (!toolCallId || block.id === toolCallId))
    if (callIdx >= 0 && typeof replayState.blocks[callIdx]?.thoughtSignature === 'string') {
      thoughtSignature = replayState.blocks[callIdx].thoughtSignature
    }
  }
  if (!thoughtSignature && toolCallId) {
    thoughtSignature = getCapturedThoughtSignature(toolCallId) || ''
  }
  if (!provider && !model && !thoughtSignature) return null
  return {
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(api ? { api } : {}),
    ...(thoughtSignature ? { thoughtSignature } : {})
  }
}

/**
 * The body a submission carried, whether or not its receipt came back verbatim.
 */
export function storySubmissionForTurn(session, turn) {
  const events = sessionEvents(session)
  const visible = Array.isArray(session?.surface?.nodes) ? new Set(session.surface.nodes.map(Number)) : null
  const start = turnStartIndex(events, turn)
  const messages = new Map()
  const calls = new Map()
  for (let index = start + 1; index < events.length; index++) {
    const event = events[index]
    if (start >= 0 && event?.type === 'turn/start' && Number(event.data?.turn) !== Number(turn)) break
    const data = event?.data
    if (Number(data?.turn) !== Number(turn)) continue
    if (event.type === 'assistant/message' && data.message?.source?.kind === 'model' && (!visible || visible.has(Number(event.seq ?? index)))) {
      for (const block of data.message.content || []) {
        if (block?.type === 'tool-call' && [STORY_SUBMIT_TOOL_NAME, STORY_GENERATE_TOOL_NAME].includes(block.name)) messages.set(block.id, { index, event, block })
      }
    }
    if (event.type === 'tool/call' && [STORY_SUBMIT_TOOL_NAME, STORY_GENERATE_TOOL_NAME].includes(data.name)) {
      const model = messages.get(data.callId)
      if (model && model.block.arguments === data.arguments) calls.set(data.callId, model)
    }
    if (event.type !== 'tool/result' || data.error || (visible && !visible.has(Number(event.seq ?? index)))) continue
    for (const block of toolResultsOf(data.message)) {
      if (block.isError) continue
      const model = calls.get(block.toolCallId)
      if (!model) continue
      const receiptText = (block.content || []).filter(item => item?.type === 'text').map(item => item.text).join('')
      let content, operationId, toolThinkText = ''
      const generated = model.block.name === STORY_GENERATE_TOOL_NAME
      try {
        if (generated) {
          const receipt = JSON.parse(receiptText)
          if (receipt.version === 1 && receipt.status === 'failed') return {
            index: model.index, event: model.event, text: '', content: '', pluginBodyGeneration: true,
            generationError: bodyGenerationFailure(receipt.failure || receipt.message || '插件正文生成失败').message,
            ...(receipt.failure ? { failure: bodyGenerationFailure(receipt.failure) } : {})
          }
          content = validContent(receipt.text)
          if (receipt.version !== 1 || typeof receipt.operationId !== 'string' || !receipt.operationId
            || receipt.digest !== createHash('sha256').update(JSON.stringify(content)).digest('hex')) continue
          operationId = receipt.operationId
        } else {
          const parsedArgs = JSON.parse(model.block.arguments)
          content = validContent(parsedArgs.content)
          const rawThink = typeof parsedArgs.analysis === 'string' && parsedArgs.analysis.trim() !== ''
            ? parsedArgs.analysis
            : parsedArgs.think
          if (typeof rawThink === 'string' && rawThink.trim() !== '') {
            toolThinkText = rawThink.trim()
          }
        }
      } catch { continue }
      return {
        index: model.index,
        receiptIndex: Number(event.seq ?? index),
        event: model.event,
        text: content.trim(),
        content,
        ...(toolThinkText ? { toolThinkText } : {}),
        toolCallId: block.toolCallId,
        storyToolSubmission: true,
        ...(generated ? { pluginBodyGeneration: true, operationId } : {})
      }
    }
  }
  return null
}

/**
 * Turn a finished submission into an ordinary reply while preserving reasoning
 * blocks and genuine provider thoughtSignature metadata for subsequent turns.
 */
export function foldStorySubmission(session, result, bodyText, messageId) {
  const data = result.event.data
  const turn = Number(data.turn) || 0
  const step = Number(data.step) || 1
  const surface = createSessionSurfaceMutator(session)
  const start = Number(result.event?.seq ?? result.index)
  const receipt = Number(result.receiptIndex)
  const nodes = Array.isArray(session?.surface?.nodes) ? session.surface.nodes.map(Number) : []
  const from = nodes.indexOf(start)
  const to = nodes.indexOf(receipt)
  if (from < 0 || to < from) return

  const nativeReasoningBlocks = (data.message?.content || [])
    .filter(block => block?.type === 'reasoning' && typeof block.text === 'string' && block.text.trim() !== '')
    .map(block => ({ type: 'reasoning', text: block.text }))

  const toolThinkText = typeof result.toolThinkText === 'string' ? result.toolThinkText.trim() : ''
  const combinedReasoningBlocks = [...nativeReasoningBlocks]
  if (toolThinkText !== '') {
    combinedReasoningBlocks.push({ type: 'reasoning', text: toolThinkText })
  }

  const toolReplay = extractToolReplayMetadata(data.message, result.toolCallId)
  const reply = {
    ...data.message,
    id: typeof messageId === 'string' && messageId.startsWith('tavern-tool-reply:') ? messageId : 'tavern-tool-reply:' + randomUUID(),
    source: {
      kind: 'model',
      provider: 'dsh-tavern',
      model: 'reply-projection',
      ...(toolReplay ? { toolReplay } : {})
    },
    content: [...combinedReasoningBlocks, { type: 'text', text: bodyText }]
  }
  surface.editStep(() => {
    const shown = surface.append('assistant/message', { turn, step, message: reply }, { surfaceOp: 'append', sourceEventSeqs: [] })
    const shownSeq = Number(typeof shown === 'number' ? shown : shown.seq)
    const end = session.surface.nodes.map(Number).indexOf(shownSeq)
    if (end < to) return
    surface.replace('assistant/message', { turn, step, message: reply },
      { start, end: shownSeq, sourceEventSeqs: session.surface.nodes.slice(from, end + 1).map(Number) })
  })
}

export function activeStoryTurn(session) {
  const open = Number(sessionScanState(session).openTurn)
  return Number.isFinite(open) && open > 0 ? open : null
}

/** Executed exclusively by the host; the durable tool result is the receipt. */
export function createStorySubmissionTool({ chatForSession, enabled, isBackground = () => false, pluginGeneration = async () => false }) {
  return {
    name: STORY_SUBMIT_TOOL_NAME,
    description: '提交本轮写给玩家的全部最终输出（content 之外的文字会被丢弃）。全部输出放入 content，不要省略；成功后结束本轮，不再补充回复。',
    parameters: {
      // Host schema compiler (dsh-tools) rejects `required` present with a non-true
      // value; omitting the key is how a parameter stays optional.
      analysis: { type: 'string', description: STORY_THINK_DESCRIPTION },
      think: { type: 'string', description: STORY_THINK_DESCRIPTION },
      content: { type: 'string', required: true, description: STORY_CONTENT_DESCRIPTION }
    },
    output: { schema: { type: 'string' }, render(_args, value) { return [{ type: 'text', text: value }] } },
    isConcurrencySafe() { return false },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted()
      const session = exec?.agent?.session
      const sessionId = session?.id || ''
      if (!sessionId || isBackground(sessionId)) throw new Error('正文提交只用于前台游玩回合')
      if (await pluginGeneration(sessionId)) throw new Error('本轮正文必须由插件生成，请调用 tavern_generate_body')
      const chat = await chatForSession(sessionId)
      if (!storyToolCallEnabled(chat, await enabled(sessionId))) throw new Error('未开启输入或输出走工具调用')
      const turn = activeStoryTurn(session)
      if (turn === null) throw new Error('当前没有正在生成的游玩回合')
      const content = validContent(args?.content)
      const previous = storySubmissionForTurn(session, turn)
      if (previous && previous.content !== content) {
        throw new Error('本轮已提交正文，不允许重复覆盖')
      }
      if (typeof exec.concludeTurn !== 'function') throw new Error('当前 DSH 版本不支持工具提交后结束回合，请关闭输出走工具调用或更新 DSH')
      exec.signal?.throwIfAborted()
      exec.concludeTurn()
      return content
    }
  }
}

/** Read-only context container tool: passive placeholder for direct APIs, live payload reader on Antigravity. */
export function createStoryContextTool({ readPayload } = {}) {
  return {
    name: STORY_CONTEXT_TOOL_NAME,
    description: '读取故事世界设定、前文历史记录与本轮玩家输入/动态上下文。若返回提示有分页，请按 page 依次读完。',
    parameters: {
      query: { type: 'string', description: '上下文分区标识（current / init_world / sync）' },
      page: { type: 'number', description: '分页页码（从 1 开始，默认 1）' }
    },
    output: { schema: { type: 'string' }, render(_args, value) { return [{ type: 'text', text: value }] } },
    isConcurrencySafe() { return true },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted()
      const sessionId = exec?.agent?.session?.id || ''
      if (sessionId && typeof readPayload === 'function') {
        const live = await readPayload(sessionId, args || {})
        if (typeof live === 'string' && live !== '') return live
      }
      throw new Error('世界设定与最新回合状态已在历史工具记录中同步完毕，无需再次读取；请直接调用 submit_story 提交本轮完整正文。')
    }
  }
}
