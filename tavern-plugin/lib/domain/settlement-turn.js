// What one background settlement reads from the latest round and writes back to the save.

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

// Setup belongs to the first reply after its floor, including retries of that reply.
// A later assistant floor closes the window without another persisted flag.
export function openingSettlementContext(messages, messageId) {
  for (let index = messageId - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role === 'assistant') break
    if (message?.role === 'system' && message.openingSetup === true) {
      return '【开局设定】（玩家本局的起始状态；按其中陈述的事实结算变量，可以超出初始基线。每轮进度与互动限制从下一轮起才适用）\n' + str(message.text)
    }
  }
  return ''
}

export function pendingMvuTarget(chat) {
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : []
  for (let messageId = messages.length - 1; messageId >= 0; messageId--) {
    const message = messages[messageId]
    if (!message || message.role !== 'assistant' || !message.mvu || message.mvu.pending !== true) continue
    if (message.placeholder === true || message.regenerationDiscarded === true
      || message.tavernHidden === true || message.is_hidden === true || message.hidden === true) continue
    const swipeId = Math.max(0, Number(message.swipeId) || 0)
    const variables = message.mvuBaseline?.swipeId === swipeId ? message.mvuBaseline.variables : (Array.isArray(message.variables) ? message.variables[swipeId] : undefined)
    return {
      messageId,
      swipeId,
      message,
      variables: variables && typeof variables === 'object' ? structuredClone(variables) : {}
    }
  }
  return null
}
