// Task activity and startup eligibility need header metadata, not message rows.
// A legacy unfinished foreground operation is the exception: timeline.inspect
// migrates that body using its original story data, so retain the full fallback.
// The begin receipt replaces the snapshot's MVU header, so keep both recovery
// state and the owner that selects the settlement engine.
export const taskStateFields = Object.freeze([
  'title', 'createdAt', 'lastOpenedAt', 'backgroundHistoryIds', 'favorite',
  'id', 'sessionId', '_storageRevision', 'mode', 'backgroundConfigVersion', 'conversationFeaturesVersion', 'backgroundTasks',
  'regenInProgress', 'contextCompaction', 'settleStatus', 'ledgerTask', 'mvu.enabled', 'mvu.owner', 'mvu.openingInitialization',
  'cardPath', 'cardName', 'requestMode', 'candidates', 'regeneratedDshTurns', 'taskMailbox', 'candidateAgent', 'updatedAt',
  ...['schemaVersion','branchId','revision','lastStoryChangeRevision','operations','participants','updatedAt'].map(key=>'timeline.'+key),
])
const needsStory = chat => Object.values(chat?.timeline?.operations || {}).some(operation =>
  operation?.kind === 'body' && operation.status === 'foreground-completed')

export function createTaskStateReader({ readSlice, readState, headerForSession, stateForSession }) {
  return Object.freeze({
    async read(chatId) {
      const selected = await readSlice(chatId, [], taskStateFields)
      if (!selected || needsStory(selected.chat)) return readState(chatId)
      return selected.chat
    },
    async forSession(sessionId) {
      // The host adapter still owns alias recovery and configuration adoption.
      const chat = await headerForSession(sessionId, taskStateFields)
      return needsStory(chat) ? stateForSession(sessionId) : chat
    },
  })
}
