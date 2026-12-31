import { unansweredTailIndex } from './rollback-surface.js'
import { computeSceneTarget } from './scene-illustration.js'
import { appendReplyVersion } from './reply-versions.js'

export function assertPluginRegenerationTarget(chat, target) {
  if (!target) return
  const latest = chat?.messages?.findLast(row => row?.role === 'assistant')
  if (unansweredTailIndex(chat) >= 0 || !latest || latest.greeting === true) {
    throw Object.assign(new Error('当前没有可重新生成的最新正文'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
  }
  if (Number(latest.turn) !== target.turn || computeSceneTarget(chat, target.turn).key !== target.textVersion) {
    throw Object.assign(new Error('最新一轮正文版本已经变化'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
  }
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function selectedIndex(message) {
  const count = Math.max(Array.isArray(message && message.swipes) ? message.swipes.length : 0, 1)
  return Math.max(0, Math.min(count - 1, Number(message && message.swipeId) || 0))
}

function regenerationConflict(reason) {
  const error = new Error('重新生成期间正文已被另一项操作修改：' + reason)
  error.code = 'DSH_TAVERN_REGEN_CONFLICT'
  return error
}

export function assertRegenerationSourceCurrent(input = {}) {
  const originalChat = input.originalChat
  const currentChat = input.currentChat
  const assistantIndex = Number(input.assistantIndex)
  // A round's player row can be missing (a withdrawn input, a repair tail): -1 means
  // there is no input to compare, not that the round changed.
  const userIndex = Number.isSafeInteger(Number(input.inputIndex)) ? Number(input.inputIndex) : assistantIndex - 1
  if (!originalChat || !currentChat || !Array.isArray(originalChat.messages) || !Array.isArray(currentChat.messages)) throw regenerationConflict('聊天状态不完整')
  const originalBranch = str(originalChat.timeline && originalChat.timeline.branchId)
  const currentBranch = str(currentChat.timeline && currentChat.timeline.branchId)
  if (originalBranch !== '' && currentBranch !== originalBranch) throw regenerationConflict('剧情分支已经切换')
  if (currentChat.messages.length !== originalChat.messages.length) throw regenerationConflict('对话轮次已经变化')
  const originalUser = userIndex >= 0 ? originalChat.messages[userIndex] : null
  const currentUser = userIndex >= 0 ? currentChat.messages[userIndex] : null
  const originalAssistant = originalChat.messages[assistantIndex]
  const currentAssistant = currentChat.messages[assistantIndex]
  if (userIndex >= 0 && (!originalUser || !currentUser || originalUser.role !== 'user' || currentUser.role !== 'user' || str(currentUser.text) !== str(originalUser.text))) throw regenerationConflict('玩家输入已经变化')
  if (!originalAssistant || !currentAssistant || originalAssistant.role !== 'assistant' || currentAssistant.role !== 'assistant' || Number(currentAssistant.turn) !== Number(originalAssistant.turn)) throw regenerationConflict('正文楼层已经变化')
  if (str(currentAssistant.text) !== str(originalAssistant.text) || str(currentAssistant.sourceText) !== str(originalAssistant.sourceText)) throw regenerationConflict('正文内容已经变化')
  return currentChat
}

/** Replace one committed user/body pair without discarding any later story rows. */
export function replaceLastRound(input = {}) {
  const originalChat = clone(input.originalChat)
  // The caller already owns this draft. Only replace its top-level messages;
  // cloning the whole draft first would copy an array discarded just below.
  const regeneratedChat = { ...input.regeneratedChat }
  const assistantIndex = Number(input.assistantIndex)
  const userIndex = Number.isSafeInteger(Number(input.inputIndex)) ? Number(input.inputIndex) : assistantIndex - 1
  if (!originalChat || !regeneratedChat || !Array.isArray(originalChat.messages) || !Array.isArray(regeneratedChat.messages)) throw new Error('重新生成缺少聊天状态')
  const originalAssistant = originalChat.messages[assistantIndex]
  const originalUser = userIndex >= 0 ? originalChat.messages[userIndex] : null
  // Candidate-first regeneration supplies the validated native/plugin candidate
  // directly. Legacy callers still pass it as the final synthetic story row.
  const regeneratedAssistant = input.replacement || regeneratedChat.messages[regeneratedChat.messages.length - 1]
  if (!originalAssistant || originalAssistant.role !== 'assistant') throw new Error('原正文不是可替换的助手回复')
  if (userIndex >= 0 && (!originalUser || originalUser.role !== 'user')) throw new Error('原正文的玩家输入行已变化')
  if (!regeneratedAssistant || regeneratedAssistant.role !== 'assistant') throw new Error('重新生成没有产生助手回复')

  const replacement = Object.assign({}, clone(originalAssistant), clone(regeneratedAssistant), {
    turn: originalAssistant.turn
  })
  delete replacement.bodyEdit
  // The reply replacing it is written by this conversation, so the row is no longer
  // imported text: keeping the import identity would keep a rescued save locked out
  // of rollback and of every later regeneration of that row.
  delete replacement.importSource
  // 旧回复绑定的 MVU/编辑/中断/插件展示状态不可跨正文沿用到新替换的回复上，
  // 否则会导致旧 mvuBaseline 复活废弃角色、旧 variableEdits 阻断新轮结算或旧中断标记残留。
  delete replacement.mvuBaseline
  delete replacement.variableEdits
  delete replacement.placeholder
  delete replacement.regenerationDiscarded
  delete replacement.polished
  delete replacement.polishedFrom
  if (!Object.hasOwn(regeneratedAssistant, 'mvu')) delete replacement.mvu
  if (!Object.hasOwn(regeneratedAssistant, 'incomplete')) delete replacement.incomplete
  if (!Object.hasOwn(regeneratedAssistant, 'incompleteReason')) delete replacement.incompleteReason
  if (!Object.hasOwn(regeneratedAssistant, 'tavernPluginData')) delete replacement.tavernPluginData
  if (!Object.hasOwn(regeneratedAssistant, 'bodyRegenerationProcessed')) delete replacement.bodyRegenerationProcessed
  if (!Object.hasOwn(regeneratedAssistant, 'bodyHostRegexApplied')) delete replacement.bodyHostRegexApplied
  if (!Object.hasOwn(regeneratedAssistant, 'bodyPluginProjection')) delete replacement.bodyPluginProjection
  if (!Object.hasOwn(regeneratedAssistant, 'narrativeDamper')) delete replacement.narrativeDamper
  if (!Object.hasOwn(regeneratedAssistant, 'damperState')) delete replacement.damperState
  if (!Object.hasOwn(regeneratedAssistant, 'foregroundToolResults')) delete replacement.foregroundToolResults
  if (!Object.hasOwn(regeneratedAssistant, 'toolSettlementResults')) delete replacement.toolSettlementResults
  if (!Object.hasOwn(regeneratedAssistant, 'worldbookEntries')) delete replacement.worldbookEntries
  // The synthetic turn has its own transient storage row. The adopted reply keeps
  // the original story message identity, including when its variables settle later.
  if (originalAssistant.messageUid) replacement.messageUid = originalAssistant.messageUid
  else delete replacement.messageUid
  // The regenerated body replaces the original reply in the native session, so
  // the round keeps the original reply's anchor, never the synthetic turn's.
  if (originalAssistant.nativeAnchor) replacement.nativeAnchor = clone(originalAssistant.nativeAnchor)
  else delete replacement.nativeAnchor
  appendReplyVersion({
    originalChat,
    originalAssistant,
    replacement,
    regeneratedAssistant,
    guidance: input.guidance
  })
  // Update the target pair in the full original array. Later user inputs and
  // completed rounds were never part of this generation and must survive it.
  regeneratedChat.messages = originalChat.messages.slice()
  if (userIndex >= 0) regeneratedChat.messages[userIndex] = clone(originalUser)
  regeneratedChat.messages[assistantIndex] = replacement
  return { chat: regeneratedChat, assistant: replacement }
}
