import { taskStateFields } from './task-state-reader.js'
import { lastTavernHelperVariables } from './tavern-helper-context.js'
import { projectAgentMessageText } from './runtime-content-projection.js'
import { latestCommittedAssistant } from './story-timeline.js'

// Candidate preparation does not need card scripts, images, old message bodies
// or checkpoint snapshots. Keep this projection separate from writable Chat.
export const candidateContextFields = Object.freeze([...taskStateFields,
  'macroState','playerPersona','guides','backgroundTasks','candidateTabs','backgroundModelSelection','backgroundModelRevision','modelSetVersion',
  'webSearchEnabled','scriptState','scriptOptOut','openingPrepared','settleStatus','settleError','cardContextRevision',
  'variables','promptTemplateInput','promptTemplateInitialVariables','worldBookRandomState','worldBookVirtualState',
  'openingWorldbookSnapshot','worldbookLibraryDigest','storyGraphState',
  ...['name','description','personality','scenario','mes_example','system_prompt','post_history_instructions']
    .map(key=>'cardDefinitionSnapshot.'+key)
])

const worldbookFields = [
  'id', 'sessionId', 'mode', 'cardPath', 'cardName', 'macroState', 'storyGraphState',
  'cardDefinitionSnapshot.name', 'openingWorldbookSnapshot', 'worldbookLibraryDigest', 'worldBookVirtualState'
]
const turnFields = ['role', 'turn', 'placeholder', 'regenerationDiscarded']

function hasOpeningWorldbookSnapshot(chat) {
  return chat?.openingWorldbookSnapshot?.version === 1
}

function isLiveWorldbookChat(chat) {
  return chat?.openingWorldbookSnapshot == null
    && typeof chat?.worldbookLibraryDigest === 'string' && chat.worldbookLibraryDigest.trim() !== ''
    && typeof chat?.cardPath === 'string' && chat.cardPath.trim() !== ''
}

function sameWindowVersion(base, page) {
  if (!page) return false
  if (base.revision !== undefined && page.revision !== base.revision) return false
  if (base.stamp !== undefined && page.stamp !== base.stamp) return false
  return true
}

export function createCandidateContextReader({headerForSession,readWindow,readChat}) {
  async function readWindowAtVersion(id, options, base) {
    let page
    try {
      page = await readWindow(id, { ...options, revision: base.revision, stamp: base.stamp })
    } catch (error) {
      if (error?.code === 'DSH_TAVERN_REVISION_NOT_FOUND') return null
      throw error
    }
    return sameWindowVersion(base, page) ? page : null
  }
  async function attachEmbeddedWorldbook(id, chat, base) {
    const extra = await readWindowAtVersion(id, {
      limit: 1, before: 0, fields: ['cardDefinitionSnapshot.character_book']
    }, base)
    if (!extra) return null
    if (extra.chat?.cardDefinitionSnapshot && Object.hasOwn(extra.chat.cardDefinitionSnapshot, 'character_book')) {
      chat.cardDefinitionSnapshot = {
        ...chat.cardDefinitionSnapshot,
        character_book: extra.chat.cardDefinitionSnapshot.character_book
      }
    }
    return chat
  }
  async function read(id) {
    let window = await readWindow(id, { limit: 32, fields: candidateContextFields })
    if (!window) return readChat(id)
    const chat = window.chat
    const liveWorldbook = isLiveWorldbookChat(chat)
    if (!chat.cardDefinitionSnapshot || !(hasOpeningWorldbookSnapshot(chat) || liveWorldbook) ||
      Object.values(chat.timeline?.operations || {}).some(op => op?.kind === 'body' && op.status === 'foreground-completed')) {
      return readChat(id)
    }
    const base = { revision: window.revision, stamp: window.stamp }
    if (liveWorldbook && !await attachEmbeddedWorldbook(id, chat, base)) return readChat(id)
    const messages = chat.messages
    let count = 0
    const hasText = message => message?.role === 'assistant' && message.tavernHidden !== true && message.is_hidden !== true && message.hidden !== true && projectAgentMessageText(message, {
      charName: chat.cardDefinitionSnapshot.name, macroState: chat.macroState
    }).trim() !== ''
    for (const message of messages) if (hasText(message)) count++
    // Read further only if the task actually needs older assistant text or its
    // last saved variable scope. Page against the same immutable revision.
    while (window.from > 0 && (count < 6 || !chat.promptTemplateInput?.message && lastTavernHelperVariables(messages) === undefined)) {
      window = await readWindowAtVersion(id, { limit: 32, before: window.from, fields: [] }, base)
      if (!window) return readChat(id)
      for (const message of window.chat.messages) if (hasText(message)) count++
      messages.unshift(...window.chat.messages)
    }
    return chat
  }
  async function readWorldbook(id) {
    // The prefix reads the bound book and stored rule state. Only the latest
    // assistant turn is needed to scope the plugin entries.
    let page = await readWindow(id, { limit: 32, fields: worldbookFields, messageFields: turnFields })
    if (!page || !page.chat.cardDefinitionSnapshot) return readChat(id)
    const chat = page.chat
    const liveWorldbook = isLiveWorldbookChat(chat)
    if (!(hasOpeningWorldbookSnapshot(chat) || liveWorldbook)) return readChat(id)
    const base = { revision: page.revision, stamp: page.stamp }
    if (liveWorldbook && !await attachEmbeddedWorldbook(id, chat, base)) return readChat(id)
    let assistant = latestCommittedAssistant(chat.messages)
    while (!assistant && page.from > 0) {
      page = await readWindowAtVersion(id, { limit: 32, before: page.from, fields: [], messageFields: turnFields }, base)
      if (!page) return readChat(id)
      assistant = latestCommittedAssistant(page.chat.messages)
    }
    return { ...chat, messages: assistant ? [assistant] : [] }
  }
  async function forSession(sessionId, reader = read) {
    const header = await headerForSession(sessionId, ['id'])
    return header ? reader(header.id) : undefined
  }
  return Object.freeze({ read, forSession, worldbookForSession: sessionId => forSession(sessionId, readWorldbook) })
}
