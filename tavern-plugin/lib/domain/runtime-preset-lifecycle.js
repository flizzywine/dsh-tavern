import { randomUUID } from 'node:crypto'
import { isProducerSource, isSystemPromptSource } from './message-source.js'
import { isTurnInput } from './session-turn-input.js'
import receipts from './writing-material-receipts.cjs'

const { tavernIsWritingInjection } = receipts

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function textOnly(message) {
  return Array.isArray(message && message.content) && message.content.length > 0 && message.content.every(function (block) {
    return block && block.type === 'text' && typeof block.text === 'string'
  })
}

function hasToolSemantics(message) {
  return message && (message.role === 'tool' || message.tool_call_id !== undefined ||
    (Array.isArray(message.tool_calls) && message.tool_calls.length > 0))
}

function messageText(message) {
  return message.content.map(function (block) { return block.text }).join('')
}

function isIndexedSectionEntry(section) {
  return Boolean(section && (
    typeof section.contentIndex === 'number'
    || Array.isArray(section.noticeIndex)
    || section.state === 'active'
    || section.state === 'retired'))
}

function hasIndexedSections(message) {
  return Array.isArray(message?.source?.sections) && message.source.sections.some(isIndexedSectionEntry)
}

function shiftSectionIndices(section, offset) {
  const next = { ...section }
  if (Number.isInteger(next.contentIndex)) next.contentIndex += offset
  if (Array.isArray(next.noticeIndex)) next.noticeIndex = next.noticeIndex.map(index => index + offset)
  return next
}

function isTavernTailSource(source) {
  if (!source || typeof source !== 'object') return false
  const kind = str(source.kind)
  return kind === 'plugin:dsh-tavern' || kind.startsWith('plugin:dsh-tavern-') || str(source.plugin) === 'dsh-tavern'
}

function tailPartsOf(message) {
  const source = message && message.source && typeof message.source === 'object' ? message.source : null
  if (Array.isArray(source?.tailParts) && source.tailParts.length > 0) return source.tailParts
  if (!textOnly(message)) return []
  const text = messageText(message)
  if (!text.trim()) return []
  return [{
    text,
    isTavern: isTavernTailSource(source),
    ...(source?.form ? { form: source.form } : {}),
    ...(Array.isArray(source?.sections) && source.sections.length > 0 ? { sections: source.sections } : {}),
    ...(Array.isArray(source?.worldbookEntries) && source.worldbookEntries.length > 0 ? { worldbookEntries: source.worldbookEntries } : {})
  }]
}

function mergedSource(left, right, leftOffset = 0, rightOffset = 0) {
  const leftSource = left && left.source && typeof left.source === 'object' ? left.source : null
  const rightSource = right && right.source && typeof right.source === 'object' ? right.source : null
  if (!leftSource && !rightSource) return undefined
  const baseSource = !isTurnInput(left) && isTurnInput(right) ? rightSource : (leftSource || rightSource)
  const source = Object.assign({}, baseSource)
  const sections = []
  if (Array.isArray(leftSource?.sections)) {
    sections.push(...(leftOffset ? leftSource.sections.map(s => shiftSectionIndices(s, leftOffset)) : leftSource.sections))
  }
  if (Array.isArray(rightSource?.sections)) {
    sections.push(...(rightOffset ? rightSource.sections.map(s => shiftSectionIndices(s, rightOffset)) : rightSource.sections))
  }
  if (sections.length > 0) source.sections = sections
  // 合并相邻用户文本且包含酒馆尾部注入块时，无损保留分段结构供有状态渠道做条目级缓存去重。
  if (
    left?.role === 'user' && right?.role === 'user'
    && (isTavernTailSource(leftSource) || isTavernTailSource(rightSource) || Array.isArray(leftSource?.tailParts) || Array.isArray(rightSource?.tailParts))
  ) {
    const parts = [...tailPartsOf(left), ...tailPartsOf(right)]
    if (parts.length > 0) source.tailParts = parts
  }
  return source
}

function squashTextRoles(messages) {
  const merged = []
  for (const source of messages) {
    const message = Object.assign({}, source)
    message.content = Array.isArray(source && source.content) ? source.content.map(function (block) {
      return block && typeof block === 'object' ? Object.assign({}, block) : block
    }) : source && source.content
    const previous = merged[merged.length - 1]
    if (previous && previous.role === message.role && !hasToolSemantics(previous) && !hasToolSemantics(message) && !tavernIsWritingInjection(previous) && !tavernIsWritingInjection(message)) {
      if (textOnly(previous) && textOnly(message)) {
        if (hasIndexedSections(previous) || hasIndexedSections(message)) {
          const offset = previous.content.length
          const sourceInfo = mergedSource(previous, message, 0, offset)
          previous.content = previous.content.concat(message.content)
          if (sourceInfo) previous.source = sourceInfo
        } else {
          const sourceInfo = mergedSource(previous, message)
          previous.content = [{ type: 'text', text: messageText(previous) + '\n\n' + messageText(message) }]
          if (sourceInfo) previous.source = sourceInfo
        }
        continue
      }
      if (Array.isArray(previous.content) && previous.content.length === 0 && textOnly(message)) {
        const sourceInfo = mergedSource(previous, message)
        previous.content = message.content
        if (sourceInfo) previous.source = sourceInfo
        continue
      }
    }
    merged.push(message)
  }
  return merged
}

export function normalizeRuntimeRequestRoles(messages) {
  const merged = squashTextRoles(messages)
  for (let index = 1; index < merged.length; index += 1) {
    if (merged[index].role === 'system') merged[index].role = 'user'
  }
  return squashTextRoles(merged)
}

export function runtimePresetPhaseMessages(snapshot, phase, options = {}) {
  const projected = snapshot && snapshot[phase]
  const scope = str(options.scope) || 'foreground'
  const turn = Math.max(0, Number(options.turn) || 0)
  const step = Math.max(1, Number(options.step) || 1)
  return (projected && Array.isArray(projected.entries) ? projected.entries : []).filter(function (entry) {
    return str(entry && entry.content).trim() !== ''
  }).map(function (entry) {
    const text = str(entry.content)
    const entryId = str(entry.id || entry.entryKey || entry.identifier)
    const entryName = str(entry.name)
    return {
      id: 'dsh-tavern-runtime-preset-' + scope + '-' + phase + '-' + turn + '-' + step + '-' + randomUUID(),
      role: entry.role === 'user' || entry.role === 'assistant' ? entry.role : 'system',
      content: [{ type: 'text', text }],
      source: {
        kind: 'plugin:dsh-tavern', form: 'snapshot',
        sections: [{
          name: 'tavern:runtime-preset-' + phase,
          text,
          ...(entryId ? { entryId } : {}),
          ...(entryName ? { entryName } : {})
        }]
      }
    }
  })
}

export function isRuntimePresetBoundaryMessage(message) {
  const source = message && message.source
  if (!isProducerSource(source, 'dsh-tavern')) return false
  return (Array.isArray(source.sections) ? source.sections : []).some(function (section) {
    return section && (section.name === 'tavern:runtime-preset-front' || section.name === 'tavern:runtime-preset-back')
  })
}

export function projectRuntimePresetRequest(request, snapshot, options = {}) {
  if (request === null || typeof request !== 'object') throw new TypeError('模型请求必须是对象')
  const source = Array.isArray(request.messages) ? request.messages : []
  const ordinary = source.filter(function (message) { return !isRuntimePresetBoundaryMessage(message) })
  const front = runtimePresetPhaseMessages(snapshot, 'front', options).map(function (message) {
    return Object.assign({}, message, { role: 'system' })
  })
  const back = runtimePresetPhaseMessages(snapshot, 'back', options).map(function (message) {
    return Object.assign({}, message, { role: 'user' })
  })
  let systemText = str(request.system)
  const moveSystem = front.length > 0 && systemText !== ''
  if (!moveSystem && front.length === 0 && back.length === 0 && ordinary.length === source.length) {
    const hasExtraNonLeadingSystem = source.some((message, index) =>
      index > 0 && message?.role === 'system'
      && (!isSystemPromptSource(message.source) || source.slice(0, index).some(prev => prev?.role === 'system'))
    )
    if (!hasExtraNonLeadingSystem) return request
    return Object.assign({}, request, { messages: normalizeRuntimeRequestRoles(source) })
  }
  // V3 carries the assembled system prompt as a native message, sometimes
  // after the opening seed. Keep the head system message at the system boundary;
  // incremental 0.2.3 system updates stay in chronological position in history.
  const isNativeSystem = message => message.role === 'system' && isSystemPromptSource(message.source)
  const firstNativeIndex = ordinary.findIndex(isNativeSystem)
  let nativeSystems = firstNativeIndex >= 0 ? [ordinary[firstNativeIndex]] : []
  const history = firstNativeIndex >= 0 ? ordinary.filter((_, index) => index !== firstNativeIndex) : ordinary
  // The assembly hook already puts this instruction first. External presets
  // are projected later, so lift only that known prefix across their boundary.
  const instruction = str(options.systemAppend).trim()
  let lifted = false
  function withoutInstruction(text) {
    if (!instruction || (text !== instruction && !text.startsWith(instruction + '\n\n'))) return text
    lifted = true
    return text.slice(instruction.length).replace(/^\n\n/, '')
  }
  if (front.length > 0 && instruction) {
    systemText = withoutInstruction(systemText)
    nativeSystems = nativeSystems.flatMap(message => {
      if (!textOnly(message) || hasToolSemantics(message)) return [message]
      if (hasIndexedSections(message) || message.content.length > 1) {
        const sections = Array.isArray(message.source?.sections) ? message.source.sections : null
        const appendSection = sections?.find(section => section?.name === 'tavern:system-append' && section.state !== 'retired')
        let removeIndex = -1
        if (appendSection && Number.isInteger(appendSection.contentIndex) &&
          String(message.content[appendSection.contentIndex]?.text ?? '').trim() === instruction) {
          removeIndex = appendSection.contentIndex
        } else if (String(message.content[0]?.text ?? '').trim() === instruction) {
          removeIndex = 0
        }
        if (removeIndex < 0) return [message]
        lifted = true
        const droppedBlocks = new Set([removeIndex])
        if (Array.isArray(appendSection?.noticeIndex)) {
          for (const noticeIdx of appendSection.noticeIndex) {
            if (Number.isInteger(noticeIdx)) droppedBlocks.add(noticeIdx)
          }
        }
        const nextContent = []
        const indexMap = new Map()
        for (let idx = 0; idx < message.content.length; idx++) {
          if (droppedBlocks.has(idx)) continue
          indexMap.set(idx, nextContent.length)
          nextContent.push(message.content[idx])
        }
        if (nextContent.length === 0) return []
        const nextSections = sections ? sections
          .filter(section => section?.name !== 'tavern:system-append')
          .map(section => {
            const next = { ...section }
            if (Number.isInteger(next.contentIndex)) {
              const mapped = indexMap.get(next.contentIndex)
              if (mapped !== undefined) next.contentIndex = mapped
              else delete next.contentIndex
            }
            if (Array.isArray(next.noticeIndex)) {
              const mapped = next.noticeIndex.map(idx => indexMap.get(idx)).filter(idx => idx !== undefined)
              if (mapped.length > 0) next.noticeIndex = mapped
              else delete next.noticeIndex
            }
            return next
          }) : undefined
        return [{ ...message, content: nextContent, source: { ...message.source, ...(nextSections ? { sections: nextSections } : {}) } }]
      }
      const text = messageText(message)
      const remaining = withoutInstruction(text)
      if (remaining === text) return [message]
      if (!remaining) return []
      return [{ ...message, content: [{ type: 'text', text: remaining }], source: {
        ...message.source,
        ...(Array.isArray(message.source.sections) ? { sections: message.source.sections.filter(section => section.name !== 'tavern:system-append') } : {})
      } }]
    })
  }
  const instructions = lifted ? [{
    role: 'system', content: [{ type: 'text', text: instruction }],
    source: { kind: 'plugin:dsh-tavern', form: 'snapshot', sections: [{ name: 'tavern:system-append', text: instruction }] }
  }] : []
  const systemMessages = moveSystem && systemText ? [{
    id: 'dsh-tavern-runtime-system-' + randomUUID(),
    role: 'system',
    content: [{ type: 'text', text: systemText }],
    source: {
      kind: 'plugin:dsh-tavern', form: 'snapshot',
      sections: [{ name: 'tavern:dsh-system', text: systemText }]
    }
  }] : []
  return Object.assign({}, request, {
    ...(moveSystem ? { system: '' } : {}),
    messages: normalizeRuntimeRequestRoles(instructions.concat(front, systemMessages, nativeSystems, withBack(history, back, options)))
  })
}

function isRuntimePresetMessage(message) {
  const source = message && message.source
  if (!isProducerSource(source, 'dsh-tavern')) return false
  return (Array.isArray(source.sections) ? source.sections : []).some(function (section) {
    return section && typeof section.name === 'string' && section.name.startsWith('tavern:runtime-preset-')
  })
}

function isToolResultMessage(message) {
  return Array.isArray(message && message.content) && message.content.some(function (block) {
    return block && (block.type === 'tool-result' || block.type === 'tool_result')
  })
}

export function isPresetTurnBoundaryInput(message, options = {}) {
  if (isTurnInput(message)) return true
  if (str(options.scope) !== 'background') return false
  // 后台任务由插件以 user 角色提交当前任务说明；排除工具结果与预设自身分段后，即可锁定本轮输入位置。
  return Boolean(message && message.role === 'user' && !hasToolSemantics(message) && !isToolResultMessage(message) && !isRuntimePresetMessage(message))
}

// The back phase follows this turn's input, before the turn's first reply. On
// step 1 that is the end of the request; on later steps of a tool loop it stays
// there instead of moving after the tool results. Moving it would change the
// text before the step-1 reply, which breaks Anthropic thinking signatures and
// the provider prefix cache for every later step of the turn.
function withBack(history, back, options = {}) {
  if (back.length === 0) return history
  let input = -1
  for (let index = history.length - 1; index >= 0; index--) {
    if (isPresetTurnBoundaryInput(history[index], options)) { input = index; break }
  }
  const reply = input < 0 ? -1 : history.findIndex((message, index) => index > input && message.role === 'assistant')
  if (reply < 0) return history.concat(back)
  return history.slice(0, reply).concat(back, history.slice(reply))
}
