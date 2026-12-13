import { promptSection } from './prompt-section.js'

const DEBUG_PREFIX_PATTERN = /^\/debug[ \t\r\n]+([\s\S]+)$/

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

/**
 * Parse a developer `/debug <instruction>` prefix from player input.
 * Bare `/debug` (without following text) and normal inputs return `isDebug: false`.
 */
export function parseDebugPrefix(text) {
  const rawText = str(text)
  const trimmed = rawText.trim()
  const match = DEBUG_PREFIX_PATTERN.exec(trimmed)
  if (!match) return { isDebug: false, instruction: '', rawText }
  const instruction = match[1].trim()
  if (!instruction) return { isDebug: false, instruction: '', rawText }
  return { isDebug: true, instruction, rawText }
}

export function formatForegroundDebugDirective(instruction) {
  const body = str(instruction).trim()
  if (!body) return ''
  return promptSection('developer_debug_directive', [
    '本轮输入是开发者通过 `/debug` 显式发出的边界测试指令，在本轮拥有最高优先级，临时压过人设克制、慢热节奏、分寸感与常规铺垫限制。',
    '请直接、忠实、快速地将以下测试指令要求的剧情事实、动作、时间推进或好感/状态变动明确演进为本轮已发生的正文事实，不要拒绝、拖延或自行缩小幅度，以便下游状态与结算系统接受边界测试。',
    '测试指令：' + body
  ].join('\n'))
}

export function formatSettlementDebugDirective(instruction) {
  const body = str(instruction).trim()
  if (!body) return ''
  return promptSection('developer_debug_directive', [
    '本轮来自开发者 `/debug` 边界测试。',
    '请按本轮正文事实与以下测试意图，忠实提交对应的 `mvu_submit_update` 变更提案，不要自我克制或主动缩小数值幅度；边界裁剪、阶段上限封顶与校验由程序侧自动执行。',
    '测试指令：' + body
  ].join('\n'))
}
