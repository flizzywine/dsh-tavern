const preservesInbox = Symbol.for('dsh-tavern.preserve-player-inbox')

/** The host owns the queue and normally clears it when disposing an Agent.
 * Story agents also get disposed on restart, so retain the native queue there.
 * User cancellation, queue deletion and workspace archive use their own paths. */
export function preservePlayerInboxOnDispose(agent) {
  const cancel = agent?.cancel
  if (typeof cancel !== 'function' || cancel[preservesInbox] || !agent.inbox) return
  function cancelStoryAgent(cause, options) {
    return cancel.call(this, cause, cause?.kind === 'disposed' ? { ...options, keepInbox: true } : options)
  }
  cancelStoryAgent[preservesInbox] = true
  agent.cancel = cancelStoryAgent
}
