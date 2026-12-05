import { findImageAssets } from './story-image-assets.js'
import { drawingTool } from './planner.js'

export function addUsage(sum, next) {
  if (!next) return sum
  const usage = { ...sum }
  for (const [key, value] of Object.entries(next)) {
    if (typeof value === 'number') usage[key] = (usage[key] || 0) + value
  }
  return usage
}

function receipt(call, value, isError = false) {
  return { role: 'tool', id: call.id + ':result', source: { kind: 'tool', callId: call.id }, toolCallId: call.id,
    isError, content: [{ type: 'text', text: JSON.stringify(value) }] }
}

const drawReceipt = { action: 'deferred', note: '本轮同时请求了查库。请查看结果后重新提交这一张。' }
// Tavern caps a plugin run at 32 tool calls. Reserve room for lookup and repairs.
export const MAX_NATIVE_DRAW_BATCH = 7

function reportLookup(results, report) {
  for (const item of results) {
    if (item.error) { report?.('查库参数有误：' + item.error); continue }
    const names = item.matches.map(match => match.title || match.name).filter(Boolean).slice(0, 4)
    report?.('查库「' + item.query + '」' + (item.note ? '，' + item.note : names.length ? '，匹配到 ' + names.join('、') : '，没有匹配项'))
  }
}

export async function runBackgroundStoryImageAgent(runAgent, options, { assets, readKey, limit, lookup = true }) {
  const { onDrawImage, onDelta, signal, report } = options
  const batchSize = Math.min(limit, MAX_NATIVE_DRAW_BATCH)
  const accepted = new Map()
  let lookedUp = false
  let lookingUp = false
  let rejected = 0
  let lastError = ''
  const tools = onDrawImage ? [{ ...drawingTool({ agentLayout: options.agentLayout, storyTools: Boolean(assets) }), execute(input) {
    signal?.throwIfAborted()
    if (lookingUp) return { ok: false, ...drawReceipt }
    if (accepted.size >= batchSize) return { ok: false, error: '本批分镜张数已够' }
    if (rejected > 2 * batchSize) return { ok: false, error: '本批分镜修正次数已达上限' }
    try {
      const key = readKey(input)
      if (accepted.has(key)) return { ok: false, error: '这张分镜已提交，请选择不同的画面' }
      if (!lookedUp && !accepted.size && lookup) report?.('本轮资料足够，直接提交分镜供校验。')
      accepted.set(key, input)
      return { ok: true, count: accepted.size, remaining: batchSize - accepted.size }
    } catch (error) {
      lastError = String(error?.message || error)
      report?.('分镜参数需要修正：' + lastError)
      rejected++
      return { ok: false, error: lastError }
    }
  } }] : []
  if (lookup) tools.push({ ...findImageAssets, async execute(input) {
    if (lookedUp) return { ok: false, error: '本轮只执行一批检索，请使用已返回的资料' }
    lookedUp = lookingUp = true
    try {
      const results = await assets.lookup(input)
      signal?.throwIfAborted()
      reportLookup(results, report)
      return { ok: true, results }
    } catch (error) {
      signal?.throwIfAborted()
      report?.('查库失败：' + String(error?.message || error))
      return { ok: false, error: String(error?.message || error) }
    } finally { lookingUp = false }
  } })

  const result = await runAgent({
    prompt: options.text,
    system: options.system + (onDrawImage && batchSize < limit ? '\n本次会话只提交 ' + batchSize + ' 张分镜，其余由后续批次补齐。' : '')
      + (lookup ? '\n需要查库时先单独调用 find_image_assets，拿到结果后再提交分镜。' : '')
      + (onDrawImage ? '\n每张调用 draw_image 后检查工具回执。只修正回执指出的问题，已验收的分镜无需重提。' : ''),
    tools, signal, temperature: options.temperature, includeIntermediateText: true,
    selection: { provider: options.provider, model: options.model, reasoningEffort: options.reasoningEffort },
    ...(onDrawImage && { maxToolCalls: 4 * batchSize + Number(lookup),
      stopToolsWhen: () => accepted.size >= batchSize,
      acceptWithoutText: () => accepted.size > 0 || Boolean(lastError) }),
  })
  signal?.throwIfAborted()
  const final = result.text || ''
  const historyBlock = /<character_updates>[\s\S]*?<\/character_updates>/i
  const history = !historyBlock.test(final) && (result.intermediateText || [])
    .map(text => historyBlock.exec(text)?.[0]).find(Boolean)
  const text = history ? history + '\n' + final : final
  if (text) onDelta?.(text)
  for (const input of accepted.values()) onDrawImage(input)
  return { text, traceSessionId: result.traceSessionId, failure: !accepted.size && lastError || undefined }
}

export async function runStoryImageAgent(options, assets, run) {
  const { onDrawImage, onDelta, signal, report } = options
  const history = []
  let usage = null
  // A common frame takes one request. At most one lookup and one follow-up request.
  for (let step = 0; step < 2; step++) {
    signal?.throwIfAborted()
    const result = await run({ ...options, onDelta: undefined, onDrawImage: undefined, storyTools: true,
      history, extraTools: step === 0 ? [findImageAssets] : [], captureBlocks: true })
    usage = addUsage(usage, result.usage)
    signal?.throwIfAborted()
    const blocks = result.blocks ?? []
    if (result.failure) return { ...result, usage, requests: step + 1 }
    const calls = blocks.filter(block => block.type === 'tool-call')
    const lookup = step === 0 && !result.failure && calls.some(call => call.name === findImageAssets.name)
    if (!lookup) {
      if (step === 0 && calls.some(call => call.name === 'draw_image')) report?.('本轮资料足够，直接提交分镜供校验。')
      if (result.text) onDelta?.(result.text)
      for (const call of calls) if (call.name === 'draw_image') onDrawImage(call.arguments)
      return { ...result, usage, requests: step + 1 }
    }
    const source = { kind: 'model', provider: options.provider, model: options.model,
      ...(result.replayState === undefined ? {} : { replayState: result.replayState }) }
    const assistant = { role: 'assistant', content: blocks, source }
    if (result.text && !blocks.some(block => block.type === 'text')) assistant.content = [{ type: 'text', text: result.text }, ...blocks]
    history.push(assistant)
    let searches = 0
    for (const call of calls) {
      signal?.throwIfAborted()
      if (call.name !== findImageAssets.name) {
        history.push(receipt(call, drawReceipt))
        continue
      }
      try {
        if (++searches > 1) throw Error('本轮只执行一批检索，请使用已返回的资料')
        const value = await assets.lookup(typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments)
        signal?.throwIfAborted()
        reportLookup(value, report)
        history.push(receipt(call, { ok: true, results: value }))
      } catch (error) {
        signal?.throwIfAborted()
        report?.('查库失败：' + String(error?.message || error))
        history.push(receipt(call, { error: String(error?.message || error) }, true))
      }
    }
  }
}
