import { parsePlannerDecision } from './planner.js'

// Keep the full response for diagnostics and final validation, but only feed
// newly closed image blocks to the live parser. Tags can span any two chunks.
const TAIL_LENGTH = '</character_updates>'.length - 1
const STREAM_TAGS = /<\/image>|<\/character_updates>|<(?:decision|reason|character_updates)\b|<\/(?:decision|reason)>/gi

function scanSmartTags(source) {
  const decisions = [...source.matchAll(/<decision\b[^>]*>([\s\S]*?)<\/decision>/gi)]
  const reasons = [...source.matchAll(/<reason\b[^>]*>[\s\S]*?<\/reason>/gi)]
  const updates = [...source.matchAll(/<character_updates\b[^>]*>[\s\S]*?<\/character_updates>/gi)]
  const endOf = match => match ? match.index + match[0].length : -1
  return { decisions, reasons, updates, choiceEnd: endOf(decisions[0]), reasonEnd: endOf(reasons[0]), updateEnd: endOf(updates[0]) }
}

export function createPlannerStream({ smart, characterUpdates, toolPlanning }) {
  let text = '', tail = ''
  let consumed = 0, complete = 0
  let decision = '', conflict = null

  function append(delta) {
    const previous = text.length
    text += delta
    if (toolPlanning && !characterUpdates) return false
    const window = tail + delta
    const offset = previous - tail.length
    tail = window.slice(-TAIL_LENGTH)
    let history = false, checkDecision = false
    for (const match of window.matchAll(STREAM_TAGS)) {
      const end = offset + match.index + match[0].length
      if (end <= previous) continue
      const tag = match[0].toLowerCase()
      if (tag === '</image>') complete = end
      else if (tag === '</character_updates>') history = characterUpdates
      else if (smart) checkDecision = true
    }
    if (smart && checkDecision && !conflict) {
      const duplicate = [/<decision\b/gi, /<reason\b/gi, /<character_updates\b/gi].some(re => [...text.matchAll(re)].length > 1)
      if (duplicate) conflict = new Error('智能配图出现重复或矛盾的决定；已停止后续提交')
    }
    return history || (!toolPlanning && complete > previous)
  }

  function validHeader(tags) {
    return tags.decisions.length === 1 && tags.reasons.length === 1
      && (!characterUpdates || (tags.updates.length === 1 && tags.updateEnd <= tags.decisions[0].index))
      && tags.choiceEnd <= tags.reasons[0].index
  }

  function takeImages() {
    if (complete <= consumed || conflict || toolPlanning) return ''
    if (smart && !decision) {
      const tags = scanSmartTags(text)
      const current = parsePlannerDecision(text)
      const firstImage = /<image\b/i.exec(text)
      if (!validHeader(tags) || !current.decision || !current.reason || (firstImage && tags.reasonEnd > firstImage.index)) return ''
      decision = current.decision
    }
    const blocks = text.slice(consumed, complete)
    consumed = complete
    return smart && decision !== 'draw' ? '' : blocks
  }

  function validate(output, parsed, images) {
    if (!parsed.decision) return new Error('规划结果缺少明确的 draw/skip 决定')
    const tags = scanSmartTags(output)
    const imageStarts = [...output.matchAll(/<image\b/gi)]
    const imageBlocks = [...output.matchAll(/<image\b[^>]*>[\s\S]*?<\/image>/gi)]
    if (!validHeader(tags) || imageStarts.length !== imageBlocks.length || imageStarts.some(match => match.index < tags.reasonEnd)) {
      return new Error('智能配图输出标签顺序或完整性无效；没有提交违反协议的新图片')
    }
    if (!parsed.reason) return new Error('智能配图决定必须说明原因')
    if (parsed.decision === 'skip' && images.length) return new Error('skip 决定与 image 块冲突，未提交图片')
    if (parsed.decision === 'draw' && !images.length) return new Error('选择配图后没有返回可用的 <image> 块')
    if (conflict) return conflict
    decision ||= parsed.decision
    return null
  }

  return {
    append, takeImages, validate,
    get text() { return text },
    get canDraw() { return !smart || (decision === 'draw' && !conflict) },
  }
}
