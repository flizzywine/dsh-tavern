import { promptSection } from './prompt-section.js'

const DEBUG_PREFIX_PATTERN = /^\/debug[ \t\r\n]+([\s\S]+)$/
const FORCE_PREFIX_PATTERN = /^\/force[ \t\r\n]+([\s\S]+)$/i

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

/**
 * Parse a developer `/debug <instruction>` or `/force <instruction>` prefix from player input.
 * - `/debug <text>`: soft debug mode (`mode: 'debug', forceBypass: false`) — high-priority narrative/proposal, program hard limits still enforced.
 * - `/force <text>` (case-insensitive): hard bypass mode (`mode: 'force', forceBypass: true`) — unlocks basic codeOnly/coManaged variables while keeping derived DAG paths hidden/read-only, skips Stage 1/2/3 gates/clamps/tick, and runs Stage 4 derived DAG + derive.
 * Bare prefixes (without following non-whitespace text) and normal inputs return `active: false, isDebug: false`.
 */
export function parseDebugPrefix(text) {
  const rawText = str(text)
  const trimmed = rawText.trim()
  const debugMatch = DEBUG_PREFIX_PATTERN.exec(trimmed)
  if (debugMatch) {
    const instruction = debugMatch[1].trim()
    if (!instruction) return { isDebug: false, active: false, mode: null, forceBypass: false, instruction: '', rawText }
    return { isDebug: true, active: true, mode: 'debug', forceBypass: false, instruction, rawText }
  }
  const forceMatch = FORCE_PREFIX_PATTERN.exec(trimmed)
  if (forceMatch) {
    const instruction = forceMatch[1].trim()
    if (!instruction) return { isDebug: false, active: false, mode: null, forceBypass: false, instruction: '', rawText }
    return { isDebug: true, active: true, mode: 'force', forceBypass: true, instruction, rawText }
  }
  return { isDebug: false, active: false, mode: null, forceBypass: false, instruction: '', rawText }
}

/**
 * Normalize a persisted or passed `debugDirective` (string or `{ instruction, mode?, forceBypass? }`).
 */
export function normalizeDebugDirective(value) {
  if (!value) return null
  if (typeof value === 'string') {
    const instruction = value.trim()
    if (!instruction) return null
    return { active: true, mode: 'debug', forceBypass: false, instruction }
  }
  if (typeof value === 'object') {
    const instruction = str(value.instruction).trim()
    if (!instruction) return null
    const forceBypass = value.forceBypass === true || value.mode === 'force'
    return { active: true, mode: forceBypass ? 'force' : 'debug', forceBypass, instruction }
  }
  return null
}

export function formatForegroundDebugDirective(instruction, options = {}) {
  const body = str(instruction).trim()
  if (!body) return ''
  if (options?.forceBypass === true || options?.mode === 'force') {
    return promptSection('developer_debug_directive', [
      '本轮输入是开发者通过 `/force` 显式发出的最高优先级强制测试指令，临时解除一切角色性格克制、关系边界、慢热节奏、好感阶段门槛与既有世界观/规则阻拦。',
      '请无条件、直接、忠实地将以下强制测试指令要求的剧情事实、时间跳变、地点切换、阶段跃迁或任意状态变动演进为本轮已发生的正文事实，绝不拒绝、拖延、弱化或自行折中。',
      '强制测试指令：' + body
    ].join('\n'))
  }
  return promptSection('developer_debug_directive', [
    '本轮输入是开发者通过 `/debug` 显式发出的边界测试指令，在本轮拥有最高优先级，临时压过人设克制、慢热节奏、分寸感与常规铺垫限制。',
    '请直接、忠实、快速地将以下测试指令要求的剧情事实、动作、时间推进或好感/状态变动明确演进为本轮已发生的正文事实，不要拒绝、拖延或自行缩小幅度，以便下游状态与结算系统接受边界测试。',
    '测试指令：' + body
  ].join('\n'))
}

export function formatSettlementDebugDirective(instruction, options = {}) {
  const body = str(instruction).trim()
  if (!body) return ''
  if (options?.forceBypass === true || options?.mode === 'force') {
    return promptSection('developer_debug_directive', [
      '本轮来自开发者 `/force` 强制调试模式（已解除基础变量的程序写门控、限幅与自动推进限制）。',
      '1. 允许直接对所有基础变量路径使用 `replace`（或 `add`/`insert`/`remove`/`delta`），包括原本由程序管理（codeOnly）或仅限增量（deltaOnly）的基础真源变量，例如累计天数、阶段索引、周期天数、好感度、体力等。',
      '2. 请严格、精确地落实用户在 `/force` 中明确要求的所有状态变更，不要自我克制、缩小幅度或因原规则而拒绝。',
      '3. 只需修改基础变量，派生变量会由系统自动推导（快照中已隐藏所有派生变量，如星期、关系阶段名、阶段好感上限等，无需也不应尝试直接修改它们；若提交到派生路径会被自动忽略并由 Stage 4 派生图谱按基础变量唯一重算）。',
      '强制测试指令：' + body
    ].join('\n'))
  }
  return promptSection('developer_debug_directive', [
    '本轮来自开发者 `/debug` 边界测试。',
    '请按本轮正文事实与以下测试意图，忠实提交对应的 `mvu_submit_update` 变更提案，不要自我克制或主动缩小数值幅度；边界裁剪、阶段上限封顶与校验由程序侧自动执行。',
    '测试指令：' + body
  ].join('\n'))
}
