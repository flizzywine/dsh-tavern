const preservesInbox = Symbol.for('dsh-tavern.preserve-player-inbox')

/** DSH publishes inbox changes before its batched session writer drains.
 * Wait one microtask for all session/event listeners (including storage) and
 * for a synchronous queue -> steer move to finish, then drain this session.
 * Never fold later changes into a flush already in flight. */
export function createPlayerInboxWriter({ sessionStore, isPlayerSession }) {
  const scheduled = new WeakSet()
  return function inboxChanged(session, change) {
    // A claim only removes entries. It belongs to the host's step transaction.
    if (change?.outcome !== 'canceled' && !change?.inserted?.some(message => message.source?.kind === 'user')) return
    if (scheduled.has(session)) return
    scheduled.add(session)
    return Promise.resolve().then(async () => {
      scheduled.delete(session)
      if (await isPlayerSession(session)) await sessionStore.flush(session)
    })
  }
}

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
