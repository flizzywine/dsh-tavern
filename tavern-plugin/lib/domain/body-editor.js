import { upgradeReferences } from './session-upgrade-references.js'
import { replaceSessionSurface } from './session-surface-mutations.js'
import { createHash, randomUUID } from 'node:crypto'
import { editableReplyParts, projectProcessedReply } from './reply-presentation.js'
import { replyProse } from './reply-prose.js'
import { sceneSourceDigest } from './scene-illustration.js'
import { locateRegenerationSurface } from './rollback-surface.js'
import { createDetachedSessionPreview, sessionEvents, sessionScanState } from './session-events.js'
import { isScopedMessages, presentMessages } from './scoped-messages.js'
import { diffJson } from './json-mutation.js'
import { locateUserEditFloor, locateUserInputFloor, userInputText } from './input-floor.js'
import { inputEventForTurn, inputKind, isFailedTurnEnd } from './session-turn-input.js'
import { legacyMessageUid, validMessageUid } from './message-uid.js'
import { resolveSessionRoundAnchor, validAnchor } from './round-anchor.js'
import { nativeOpeningMessageId } from './native-opening.js'
import { advanceStoryRevision } from './story-timeline.js'

function latest(chat) {
  const message = chat.messages?.at(-1)
  if (!['story', 'script'].includes(chat.mode || 'story') || message?.role !== 'assistant' || message.greeting) throw new Error('只能编辑最后一轮正文')
  return message
}
function source(message) { return message.projectionText ?? message.sourceText ?? message.text ?? '' }
function nativeReplyText(event) {
  return (event?.data?.message?.content || []).filter(part => part?.type === 'text').map(part => part.text).join('')
}
// Player rows render message.text. Legacy/native imports may also carry an
// assistant-style sourceText; that field must not resurrect the pre-edit input.
function storyUserText(message) { return typeof message?.text === 'string' ? message.text : source(message) }
function token(chat, message, index = (chat.messages?.length || 1) - 1) {
  // The last reply is addressed by position, so the row's own prose is the fence:
  // a settlement pass, a header write or a template-cache refresh must not
  // invalidate an editor the player already has open. An append moves the tail,
  // and latest() never returns anything but an assistant tail.
  return storyToken(chat, message, index, 'assistant')
}
function storageRevision(chat) { return Math.max(0, Number(chat && chat._storageRevision) || 0) }
// Story rows are addressed by array position (story-transcript.js absoluteIndex); the
// row itself is the target, so a missing, duplicated or non-monotonic turn cannot
// move the edit to another message.
function hasStoryMessageIndex(input) {
  return Boolean(input && input.messageIndex !== undefined && input.messageIndex !== null)
}
function storyMessageIndex(input) {
  if (!hasStoryMessageIndex(input)) return null
  const index = Number(input.messageIndex)
  return Number.isSafeInteger(index) && index >= 0 ? index : null
}
function storyRevision(input) {
  if (!input || input.revision === undefined || input.revision === null) return null
  const revision = Number(input.revision)
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : null
}
function storyMessageUid(input) {
  return validMessageUid(input?.messageUid) ? input.messageUid : null
}
/** UID edits bind the logical row, not unrelated Chat/timeline write counters. */
function storyToken(chat, message, index, role, messageUid = null) {
  // Settlement variables, receipts, display caches and edit markers never change
  // the text being edited; the Chat write counter and timeline revision are not
  // part of the row's identity either. Swipes, anchors and other edit inputs stay
  // CAS-protected.
  const { displayRuntime: _capture, tavernPluginData: _templateCache, variables: _variables,
    mvu: _receipt, sessionText: _sessionText, bodyEdit: _oldEdit, ...body } = message
  // A UID names the logical row; without one the index does, and the body covers
  // the occupant so a shifted list still refuses the write.
  const identity = messageUid ? ['story-message', messageUid] : ['story-row', Number.isSafeInteger(index) ? index : null]
  return createHash('sha256').update(JSON.stringify([chat.id, chat.timeline?.branchId, role, ...identity, body])).digest('hex')
}

/** Reconcile a durable Chat edit to native Surface; retries never duplicate history. */
export async function synchronizeBodyEdits(session, chat, flush, persistChat) {
  const edited = presentMessages(chat.messages).filter(message => message?.bodyEdit)
  if (edited.length === 0) return []
  const events = sessionEvents(session)
  const references = upgradeReferences(events)
  const recorded = new Set(sessionScanState(session, events).messageIds)
  const cleared = []
  let sessionDirty = false
  for (const message of edited) {
    const { id, turn } = message.bodyEdit
    const seq = references.sequence(message.bodyEdit.seq, message.bodyEdit.formatVersion)
    if (recorded.has(id)) continue
    const user = message.bodyEdit.role === 'user' || message.role === 'user'
    let targetSeq = session.surface?.nodes.includes(seq) ? seq : null
    // Migration renumbers seqs and may fold the body-edit injection onto its
    // target; Chat markers still hold the pre-migration seq. Recover by turn.
    if (targetSeq == null && turn != null) {
      if (user) targetSeq = locateUserInputFloor(session, turn)?.seq ?? null
      else {
        const located = locateRegenerationSurface({ events: sessionEvents(session), nodes: session.surface?.nodes, turn })
        targetSeq = located?.assistantSeq ?? null
      }
    }
    if (targetSeq == null) {
      // Issue #72: orphaned marker after migration wiped the injection. Chat
      // already holds the edited text — drop the marker so turns can proceed.
      cleared.push(id)
      delete message.bodyEdit
      continue
    }
    if (targetSeq !== seq) message.bodyEdit = user ? { id, seq: targetSeq, turn, role: 'user' } : { id, seq: targetSeq, turn, formatVersion: 4 }
    if (user) {
      replaceSessionSurface(session, 'user/message', {
        id, role: 'user', content: [{ type: 'text', text: String(message.text ?? '') }], source: { kind: 'user' }
      }, { start: targetSeq, end: targetSeq, sourceEventSeqs: [targetSeq] })
    } else {
      // `turn` is the native turn that draws the reply; after a regeneration it differs from the
      // story round, which the replacement names like a projection does (story alignment).
      const story = Number(message.turn)
      replaceSessionSurface(session, 'assistant/message', {
        turn, step: 1,
        message: { id, role: 'assistant', content: [{ type: 'text', text: message.text }], source: { kind: 'model', provider: 'dsh-tavern', model: 'body-edit', ...(Number.isSafeInteger(story) && story > 0 ? { tavernStoryTurn: story } : {}) } }
      }, { start: targetSeq, end: targetSeq, sourceEventSeqs: [targetSeq] })
    }
    recorded.add(id)
    sessionDirty = true
  }
  if (cleared.length && typeof persistChat === 'function') {
    await persistChat(chat, cleared)
  }
  if (sessionDirty || edited.some(message => message.bodyEdit)) await flush(session)
  return cleared
}

/** Edit prose only; do not replay macros, scripts or settlement. */
export function createBodyEditor({ chats, sessions, timeline, activity, project, present, sessionPatch, beforeReplyEdit, queuedEditApplied, cancelSettlement, queueSettlement, chatBackedPlay = false }) {
  const pending = new Set()
  const isChatBackedPlay = chat => Boolean(chatBackedPlay && ['story', 'script'].includes(chat?.mode || 'story'))
  // An edit submitted while a foreground turn is running is not refused: it waits
  // here and applies once that turn ends. Background settlement does not block
  // editing: edits land immediately, cancel stale in-flight settlement, and
  // reschedule settlement against the edited text when one was running.
  const waiting = new Map()
  const WAITING_LIMIT = 8
  function refuseClosedPatch(chat = null) {
    if (chat && isChatBackedPlay(chat)) return
    if (sessionPatch && !sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
  }
  function generating(chat, agent) {
    return agent?.phase?.kind === 'running' || Boolean(chat && chat.regenInProgress)
  }
  function backgroundSettling(chat) {
    return ['pending', 'running'].includes(chat && chat.settleStatus)
      || activity(chat)?.role === 'settlement'
      || Boolean(activity(chat)?.busy)
  }
  function cancelStaleTimelineBackground(chat) {
    const operations = chat?.timeline?.operations
    if (!operations || typeof operations !== 'object') return
    const at = Date.now()
    for (const operation of Object.values(operations)) {
      if (operation && operation.kind === 'agent' && operation.status === 'running') {
        operation.status = 'cancelled'
      }
      if (operation && ['pending', 'running'].includes(operation.background?.phase)) {
        operation.background = { ...operation.background, phase: 'cancelled', updatedAt: at }
      }
    }
  }
  // A foreground generation reads the story it started with. Editing an older row
  // must not advance the story revision that its commit is bound to, otherwise
  // the player's edit would throw away the reply already being generated.
  function foregroundGenerating(chat, agent) {
    if (!isChatBackedPlay(chat)) return false
    return agent?.phase?.kind === 'running' || Boolean(chat?.regenInProgress)
      || Object.values(chat?.timeline?.operations || {}).some(operation =>
        operation && operation.kind === 'body' && operation.status === 'running')
  }
  // Chat-backed play appends uncommitted placeholders for the round being
  // written. The reply the player can edit is the last committed assistant row;
  // the placeholder next to it is not part of the editable story yet.
  function latestReplyRow(chat) {
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    const tail = messages.at(-1)
    if (isChatBackedPlay(chat) && tail?.role === 'assistant' && tail.placeholder === true && tail.regenerationDiscarded !== true) {
      for (let index = messages.length - 1; index >= 0; index--) {
        const row = messages[index]
        if (!row || row.role !== 'assistant' || row.greeting === true || row.placeholder === true) continue
        return { message: row, index }
      }
    }
    return { message: latest(chat), index: messages.length - 1 }
  }
  function idle(chat, agent, options) {
    if (options && options.whileBusy === true) return
    if (generating(chat, agent)) throw new Error('请等待当前正文生成完成后再编辑')
  }
  // Same target, later text wins: a player who edits twice while one turn runs
  // means the last version, not both writes replayed in order.
  function waitingKey(role, input) {
    const index = Number(input && input.messageIndex)
    if (Number.isSafeInteger(index)) return role + ':row:' + index
    const turn = Number(input && input.turn)
    if (Number.isSafeInteger(turn) && turn > 0) return role + ':turn:' + turn
    const seq = Number(input && input.seq)
    return role + ':seq:' + (Number.isSafeInteger(seq) ? seq : 0)
  }
  function waitForTurn(sessionId, role, input, replay) {
    const list = waiting.get(sessionId) || []
    const key = waitingKey(role, input)
    const existing = list.findIndex(entry => entry.key === key)
    if (existing >= 0) list.splice(existing, 1)
    list.push({ key, role, input, replay, at: Date.now() })
    while (list.length > WAITING_LIMIT) list.shift()
    waiting.set(sessionId, list)
    return { queued: true, queuedCount: list.length, view: null }
  }
  // Replay in the order the player submitted: each save re-checks its own token,
  // so a row that moved on (another edit, a regeneration, a rollback) drops this
  // text instead of writing it over a target it was not written for.
  async function flushQueued(sessionId, attempt = 0) {
    const list = waiting.get(sessionId)
    if (!Array.isArray(list) || list.length === 0) return 0
    // Take the batch out of the map: an edit queued while this pass runs is a new
    // submission and must not be overwritten when the pass puts its leftovers back.
    waiting.delete(sessionId)
    const unapplied = []
    let applied = 0
    for (const entry of list) {
      try { await entry.replay(); applied += 1 }
      catch (error) {
        const message = String((error && error.message) || error)
        // Still running (or another save holds the lock): keep it for the next pass.
        if (/等待当前正文?生成|后台处理完成后再编辑|正在保存正文/.test(message)) { unapplied.push(entry); continue }
        // The target changed under the queued text; the editor's own conflict is the report.
        console.warn('dsh-tavern: 排队编辑未应用（目标已变化）：' + message)
      }
    }
    const later = waiting.get(sessionId) || []
    if (unapplied.length) {
      waiting.set(sessionId, later.length ? [...unapplied, ...later] : unapplied)
      // The turn ends between the host's event and the agent going idle: retry on a
      // short backoff instead of asking the player to press 保存 again.
      if (attempt < 40) {
        const timer = setTimeout(() => { void flushQueued(sessionId, attempt + 1) }, 250)
        if (typeof timer.unref === 'function') timer.unref()
      }
      return applied
    }
    if (later.length === 0 && waiting.get(sessionId) === undefined) waiting.delete(sessionId)
    if (applied > 0 && typeof queuedEditApplied === 'function') { try { await queuedEditApplied(sessionId) } catch {} }
    return applied
  }
  // Whether a turn owns this session right now: callers use it to skip work that
  // must not race the running turn (story reconciliation, for one).
  async function isBusy(sessionId) {
    const chat = await chats.forSession(sessionId)
    return generating(chat, sessions.get(sessionId))
  }
  function queuedCount(sessionId) {
    const list = waiting.get(sessionId)
    return Array.isArray(list) ? list.length : 0
  }
  async function runOrWait(sessionId, role, input, run) {
    const chat = await chats.forSession(sessionId)
    const agent = sessions.get(sessionId)
    // Chat-backed play keeps story text only in Chat: saving an edit never
    // touches the Session write path of a running turn, so it can land right away.
    if (!chat || !generating(chat, agent) || isChatBackedPlay(chat)) return run()
    return waitForTurn(sessionId, role, input, run)
  }
  // Mirror the model context onto the save first: pending body-edit anchors are
  // replayed, and markers that no longer match any session event are dropped.
  async function syncChatMarkers(agent, chat) {
    if (isChatBackedPlay(chat)) return
    await synchronizeBodyEdits(agent.session, chat, sessions.flush, async (dirty, cleared) => {
      const drop = new Set(cleared)
      await chats.update(dirty.id, current => {
        let changed = false
        for (const message of current.messages || []) {
          if (message.bodyEdit && drop.has(message.bodyEdit.id)) {
            delete message.bodyEdit
            changed = true
          }
        }
        return changed ? current : undefined
      }, { source: 'body-edit.stale-clear' })
    })
  }
  async function openChat(sessionId, options) {
    const chat = await chats.forSession(sessionId)
    if (!chat) throw new Error('会话不存在')
    refuseClosedPatch(chat)
    const agent = sessions.get(sessionId)
    if (!isChatBackedPlay(chat) && !agent?.session) throw new Error('无法访问原生会话')
    if (!isChatBackedPlay(chat)) idle(chat, agent, options)
    return { chat, agent, busy: generating(chat, agent) }
  }
  // A UID names the logical Chat row across unrelated writes and index movement.
  // `messageIndex` remains a required hint, never the identity when a UID exists.
  // Old clients without one retain the exact revision fence below.
  function storyRow(chat, input, role) {
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    const requestedIndex = storyMessageIndex(input)
    if (requestedIndex === null) throw new Error('这条消息已不在当前列表中，请刷新后重新打开编辑')
    if (typeof input?.role === 'string' && input.role !== role) throw new Error('这条消息已变化，请重新打开编辑')
    const messageUid = storyMessageUid(input)
    if (messageUid) {
      const candidates = []
      for (let index = 0; index < messages.length; index++) {
        const message = messages[index]
        if (legacyMessageUid(message, index) === messageUid) candidates.push({ message, index })
      }
      if (candidates.length !== 1 || candidates[0].message?.role !== role) throw new Error('这条消息已变化，请重新打开编辑')
      return { chat, ...candidates[0], revision: storageRevision(chat), messageUid }
    }
    if (requestedIndex >= messages.length) throw new Error('这条消息已不在当前列表中，请刷新后重新打开编辑')
    const message = messages[requestedIndex]
    if (!message || typeof message !== 'object' || message.role !== role) throw new Error('这条消息已变化，请重新打开编辑')
    const revision = storyRevision(input)
    // The revision is the panel's render stamp, not a fence on the Chat write
    // counter: settlement, candidates and worldbook syncs bump it without touching
    // this row. The row still has to hold the prose the caller rendered — a save
    // carries a storyToken, which fences the same row by identity and body.
    if (revision === null) throw new Error('正文或会话已变化，请重新打开编辑')
    const prose = typeof message.text === 'string' ? message.text : String(message.text ?? '')
    const namesRow = typeof input?.text === 'string' ? input.text === prose : null
    if (namesRow === false) throw new Error('正文或会话已变化，请重新打开编辑')
    if (namesRow === null && typeof input?.token !== 'string' && storageRevision(chat) !== revision) throw new Error('正文或会话已变化，请重新打开编辑')
    return { chat, index: requestedIndex, message, revision: storageRevision(chat), messageUid: null }
  }
  async function storyContext(sessionId, input, role, options) {
    const chat = await chats.forSession(sessionId)
    if (!chat) throw new Error('会话不存在')
    refuseClosedPatch(chat)
    const agent = sessions.get(sessionId)
    const busy = generating(chat, agent)
    if (!isChatBackedPlay(chat)) idle(chat, agent, options)
    // Chat rows remain editable when an old save has no live native Session.
    // Marker replay and Surface repair are downstream conveniences, not addressing:
    // a running turn owns the Session's write path, so the read stays Chat-only.
    if (agent?.session && !busy && !isChatBackedPlay(chat)) await syncChatMarkers(agent, chat)
    return { agent, ...storyRow(chat, input, role) }
  }
  // Valid prose edits only: same text parts, no new HTML, no empty reply.
  function checkedTexts(parts, texts) {
    if (!Array.isArray(texts) || texts.length !== parts.filter(part => part.kind === 'text').length || texts.some(text => typeof text !== 'string')) throw new Error('编辑文本格式无效')
    if (!texts.some(text => text.trim())) throw new Error('正文不能为空')
    if (texts.some(text => editableReplyParts(text).some(part => part.kind !== 'text'))) throw new Error('这里只能编辑文本，不能新增 HTML')
  }
  // Cards' status blocks must start on their own line. An edit box hides the blank lines
  // around a text part, so keep the original edges when the edited text has none.
  function joinedText(parts, texts) {
    const keepEdges = (original, edited) => (/^\s/.test(edited) ? '' : original.match(/^\s*/)[0]) + edited + (/\s$/.test(edited) ? '' : original.match(/\s*$/)[0])
    let index = 0
    return parts.map(part => part.kind === 'text' ? keepEdges(part.text, texts[index++]) : part.text).join('')
  }
  async function editPatch(chat, message, text, kind, polished, target) {
    // Never opt a provider into host rules on edit. An already opted-in floor
    // still needs its prompt and display rebuilt from the newly edited source.
    const providerOnly = message.bodyRegenerationProcessed === true && message.bodyHostRegexApplied !== true
    const reply = providerOnly ? projectProcessedReply(text) : await project(text, chat)
    const patch = {
      ...replyProse(text, { ...reply, projectionText: text }),
      // The scene stays the original reply's (scene-illustration.js), however often it is reworded.
      ...(kind === 'body.edit' ? { storyEdited: true } : {}),
      ...(kind === 'body.edit' && message.toolSettlementResults ? { toolSettlementResults: null } : {}),
      ...(kind === 'body.polish' ? { polishedFrom: message.polishedFrom || sceneSourceDigest(source(message)) } : {}),
      ...(polished ? { polished: true } : {}),
      ...(target ? { bodyEdit: { formatVersion: 4, id: 'tavern-body-edit:' + randomUUID(), seq: target.assistantSeq, turn: target.turn } } : {})
    }
    if (Array.isArray(message.swipes)) {
      patch.swipes = structuredClone(message.swipes)
      const swipe = Number(message.swipeId) || 0
      if (typeof patch.swipes[swipe] === 'string') patch.swipes[swipe] = text
    }
    return patch
  }
  // Rewrite a native row only when its anchor/turn still locates this exact text.
  // Earlier floors must be updated too: the next request reads this surface, not
  // the Chat's edited copy. Ambiguous repeated or missing rows stay Chat-only.
  function storyNativeTarget(agent, message) {
    if (!agent?.session || message.greeting === true) return null
    const turn = Number(message && message.turn)
    if (!Number.isSafeInteger(turn) || turn < 1) return null
    const events = sessionEvents(agent.session)
    const anchor = message.nativeAnchor
    const anchored = validAnchor(anchor)
    const storedSeq = anchored ? resolveSessionRoundAnchor(agent.session, anchor)?.reply : anchor?.reply
    if (anchored && storedSeq == null) return null
    const located = locateRegenerationSurface({ events, nodes: agent.session.surface?.nodes,
      seq: Number.isSafeInteger(storedSeq) && storedSeq >= 0 ? storedSeq : undefined, turn })
    if (!located) return null
    const event = events.find(entry => Number(entry.seq) === Number(located.assistantSeq))
    return nativeReplyText(event) === String(message.text ?? source(message)) ? located : null
  }
  // The last assistant row keeps the timeline's settlement semantics; a history row
  // only changes its own prose (its settlement already happened and is not redone).
  function applyStoryPatch(chat, index, message, patch, kind, whileGenerating = false) {
    const tail = index === chat.messages.length - 1 && chat.messages[index]?.greeting !== true
    const turn = Number(message.turn)
    if (!whileGenerating && tail && Number.isSafeInteger(turn) && turn > 0 && timeline && typeof timeline.apply === 'function') {
      return timeline.apply({ chat, intent: { kind, turn, patch } }).chat
    }
    Object.assign(chat.messages[index], patch)
    delete chat.messages[index].displayRuntime
    delete chat.messages[index].sessionText
    delete chat.messages[index].polishedFrom
    if (patch.polished !== true) delete chat.messages[index].polished
    // The in-flight foreground body commit is bound to the revision it began at;
    // the edit is authoritative Chat text and the reply lands on top of it.
    if (kind === 'body.edit' && !whileGenerating) advanceStoryRevision(chat.timeline)
    if (kind === 'body.edit') cancelStaleTimelineBackground(chat)
    return chat
  }
  async function context(sessionId, options) {
    const { chat: opened, agent, busy } = await openChat(sessionId, options)
    let chat = opened
    // The last reply's row is a Chat read: while a turn runs the Session write
    // path belongs to that turn, so marker replay waits for the save.
    if (!busy && !isChatBackedPlay(chat)) await syncChatMarkers(agent, chat)
    const reply = isChatBackedPlay(chat) ? latestReplyRow(chat) : { message: latest(chat), index: chat.messages.length - 1 }
    const message = reply.message
    let target = null
    if (!isChatBackedPlay(chat)) {
      const locate = () => locateRegenerationSurface({ events: sessionEvents(agent.session), nodes: agent.session.surface?.nodes, turn: message.turn })
      target = locate()
      // Editing needs the round to still be in the model context. A missing round is
      // refused here; nothing rewrites the native tail behind the player's back.
      if (!target) throw new Error('最后一轮正文已不在当前上下文中，无法编辑')
    }
    const parts = editableReplyParts(source(message))
    if (!parts.some(part => part.kind === 'text' && part.text.trim())) throw new Error('这轮只有 HTML，没有可编辑文本')
    return { chat, agent, busy, message, index: reply.index, target, parts }
  }
  // A bounded history edits only its last floor: apply the same timeline intent to
  // the header and that floor, then patch them on the read revision. A moved
  // revision returns undefined so the complete path re-validates the edit token.
  async function saveLatestFloor(sessionId, chat, message, patch, target, agent, kind = 'body.edit') {
    if (!isScopedMessages(chat.messages) || typeof chats.patch !== 'function') return undefined
    const index = chat.messages.length - 1
    const { messages: _rows, ...header } = chat
    const edited = timeline.apply({ chat: { ...header, messages: [message] }, intent: { kind, turn: message.turn, patch } }).chat
    const { messages: [row], ...head } = edited
    const changes = diffJson({ ...header, messages: [] }, { ...head, messages: [] }).filter(change => !['_storageRevision', 'updatedAt'].includes(change.path[0]))
    for (const change of diffJson(message, row)) changes.push({ ...change, path: ['messages', index, ...change.path] })
    const saved = await chats.patch(chat.id, chat._storageRevision, changes, { source: 'foreground.body-edit', assertCurrent() {
      if (target && !agent.session.surface?.nodes.includes(target.assistantSeq)) throw new Error('模型上下文已变化，请重新打开编辑')
    } })
    if (!saved) return undefined
    if (target) await synchronizeBodyEdits(agent.session, { messages: [row] }, sessions.flush)
    return present(saved)
  }
  async function read(sessionId, input) {
    if (hasStoryMessageIndex(input)) return readStoryMessage(sessionId, input)
    if (typeof input?.replyMessageId === 'string' && input.replyMessageId) return readNativeStoryMessage(sessionId, input.replyMessageId)
    const { chat, message, parts, index } = await context(sessionId, { whileBusy: true })
    return { token: token(chat, message, index), turn: message.turn, parts: parts.map(part => part.kind === 'text' ? part : { kind: part.kind }) }
  }
  // Story view: read the row the list points at (no turn, no native floor needed).
  async function readStoryMessage(sessionId, input) {
    return describeStoryEdit(await storyContext(sessionId, input, 'assistant', { whileBusy: true }))
  }
  // The native view opens by host message id, then uses the same row/token save
  // as the story list. Never guess a different row when the id has moved.
  async function readNativeStoryMessage(sessionId, messageId) {
    const { chat, agent } = await openChat(sessionId, { whileBusy: true })
    if (!['story', 'script'].includes(chat.mode || 'story')) throw new Error('这轮正文无法编辑')
    const events = sessionEvents(agent.session)
    const target = locateRegenerationSurface({ events, nodes: agent.session.surface?.nodes, messageId })
    const changed = () => new Error('这轮正文已不在当前列表中，请刷新后重新打开编辑')
    if (!target) throw changed()
    const event = events.find(item => item.seq === target.assistantSeq)
    const text = nativeReplyText(event)
    const opening = messageId === nativeOpeningMessageId(chat.id)
    const matches = []
    for (let index = 0; index < chat.messages.length; index++) {
      const message = chat.messages[index]
      if (message?.role !== 'assistant' || message.placeholder || String(message.text ?? source(message)) !== text) continue
      if (opening ? message.greeting !== true : storyNativeTarget(agent, message)?.assistantSeq !== target.assistantSeq) continue
      matches.push({ message, index })
    }
    if (matches.length !== 1) throw changed()
    const [row] = matches
    return describeStoryEdit({ chat, ...row, revision: storageRevision(chat), messageUid: legacyMessageUid(row.message, row.index) })
  }
  function describeStoryEdit({ chat, message, index, revision, messageUid }) {
    const parts = editableReplyParts(source(message))
    if (!parts.some(part => part.kind === 'text' && part.text.trim())) throw new Error('这轮只有 HTML，没有可编辑文本')
    return {
      role: 'assistant',
      token: storyToken(chat, message, index, 'assistant', messageUid),
      index,
      messageIndex: index,
      revision,
      ...(messageUid ? { messageUid } : {}),
      turn: Number(message.turn) || 0,
      parts: parts.map(part => part.kind === 'text' ? part : { kind: part.kind })
    }
  }
  // The last reply's text parts as saved, for reading only (the 精修 review): no editing lock,
  // so it reads while the turn's settlement still runs. Writing goes through read/polish.
  async function peek(sessionId) {
    const chat = await chats.forSession(sessionId)
    if (!chat) throw new Error('会话不存在')
    const reply = isChatBackedPlay(chat) ? latestReplyRow(chat) : { message: latest(chat) }
    return editableReplyParts(source(reply.message)).filter(part => part.kind === 'text').map(part => part.text)
  }
  // `kind`: body.edit, or body.polish for 自动精修 (same text checks, nothing else invalidated).
  // `polished`: the new text is a 精修 (manual or automatic); the reply shows 「已精修」 until it is edited again.
  async function saveText(sessionId, input, kind = 'body.edit', { polished = kind === 'body.polish' } = {}) {
    if (pending.has(sessionId)) throw new Error('正在保存正文，请稍候')
    pending.add(sessionId)
    try {
      const { chat, agent, message, index, target, parts } = await context(sessionId)
      if (input?.token !== token(chat, message, index)) throw new Error('正文或会话已变化，请重新打开编辑')
      const texts = input.texts
      checkedTexts(parts, texts)
      const text = joinedText(parts, texts)
      if (text === source(message)) return present(chat)
      const shouldResettle = kind === 'body.edit' && backgroundSettling(chat)
      if (shouldResettle && typeof cancelSettlement === 'function') await cancelSettlement(chat.id, { wait: false })
      const patch = await editPatch(chat, message, text, kind, polished, target)
      // Validate on an isolated native Session before the durable Chat intent.
      // A rejected host event must never publish an edit that future requests
      // will keep trying (and failing) to synchronize. Accepted writes retain
      // the existing journal-first recovery path for disk/flush failures.
      if (target) {
        const preview = createDetachedSessionPreview(agent.session)
        if (preview) await synchronizeBodyEdits(preview, { messages: [{ ...message, ...patch }] }, async () => {})
      }
      const patched = isChatBackedPlay(chat) ? undefined : await saveLatestFloor(sessionId, chat, message, patch, target, agent, kind)
      if (patched) {
        if (shouldResettle && typeof queueSettlement === 'function') void queueSettlement(chat.id)
        return patched
      }
      const saved = await chats.update(chat.id, current => {
        if (isChatBackedPlay(current)) {
          let reply
          try { reply = latestReplyRow(current) } catch { throw new Error('正文或会话已变化，请重新打开编辑') }
          if (token(current, reply.message, reply.index) !== input.token) throw new Error('正文或会话已变化，请重新打开编辑')
          return applyStoryPatch(current, reply.index, reply.message, patch, kind, foregroundGenerating(current, agent))
        }
        idle(current, agent)
        if (token(current, latest(current)) !== input.token) throw new Error('正文或会话已变化，请重新打开编辑')
        if (target && !agent.session.surface?.nodes.includes(target.assistantSeq)) throw new Error('模型上下文已变化，请重新打开编辑')
        return timeline.apply({ chat: current, intent: { kind, turn: message.turn, patch } }).chat
      }, { source: kind === 'body.polish' ? 'foreground.body-polish' : 'foreground.body-edit' })
      if (target) await synchronizeBodyEdits(agent.session, saved, sessions.flush)
      if (shouldResettle && typeof queueSettlement === 'function') void queueSettlement(chat.id)
      return present(saved)
    } finally { pending.delete(sessionId) }
  }
  // Story save: the row is chosen by its position, the token binds it to the save
  // revision. A row without an exact native match is written to the Chat only.
  async function saveStoryText(sessionId, input, kind = 'body.edit', { polished = kind === 'body.polish' } = {}) {
    if (pending.has(sessionId)) throw new Error('正在保存正文，请稍候')
    pending.add(sessionId)
    try {
      const { chat, agent, message, index, revision, messageUid } = await storyContext(sessionId, input, 'assistant')
      if (input?.token !== storyToken(chat, message, index, 'assistant', messageUid)) throw new Error('正文或会话已变化，请重新打开编辑')
      const parts = editableReplyParts(source(message))
      if (!parts.some(part => part.kind === 'text' && part.text.trim())) throw new Error('这轮只有 HTML，没有可编辑文本')
      checkedTexts(parts, input.texts)
      const text = joinedText(parts, input.texts)
      if (text === source(message)) return present(chat)
      const shouldResettle = kind === 'body.edit' && backgroundSettling(chat)
      if (shouldResettle && typeof cancelSettlement === 'function') await cancelSettlement(chat.id, { wait: false })
      const target = isChatBackedPlay(chat) ? null : storyNativeTarget(agent, message)
      const patch = await editPatch(chat, message, text, kind, polished, target)
      // Validate on an isolated native Session before the durable Chat write, exactly
      // like the last-reply path: a rejected host event must not publish the edit.
      if (target) {
        const preview = createDetachedSessionPreview(agent.session)
        if (preview) await synchronizeBodyEdits(preview, { messages: [{ ...message, ...patch }] }, async () => {})
      }
      const saved = await chats.update(chat.id, current => {
        if (!isChatBackedPlay(current)) idle(current, agent)
        const row = storyRow(current, { messageIndex: index, revision, messageUid }, 'assistant')
        if (storyToken(current, row.message, row.index, 'assistant', messageUid) !== input.token) throw new Error('正文或会话已变化，请重新打开编辑')
        if (target && !agent.session.surface?.nodes.includes(target.assistantSeq)) throw new Error('模型上下文已变化，请重新打开编辑')
        return applyStoryPatch(current, row.index, row.message, patch, kind, foregroundGenerating(current, agent))
      }, { source: kind === 'body.polish' ? 'foreground.body-polish' : 'foreground.body-edit' })
      if (target) await synchronizeBodyEdits(agent.session, saved, sessions.flush)
      if (shouldResettle && typeof queueSettlement === 'function') void queueSettlement(chat.id)
      return present(saved)
    } finally { pending.delete(sessionId) }
  }
  // What hangs on the shown text version (dialogue speakers) follows the edit once it is saved.
  async function save(sessionId, input, options) {
    return runOrWait(sessionId, 'assistant', input, async () => {
      const carry = typeof beforeReplyEdit === 'function' ? await beforeReplyEdit(sessionId) : null
      const saved = hasStoryMessageIndex(input)
        ? await saveStoryText(sessionId, input, 'body.edit', options)
        : await saveText(sessionId, input, 'body.edit', options)
      if (carry) await carry()
      await options?.onSaved?.()
      return saved
    })
  }
  // A player input is a floor too: the model surface gets a replacement
  // user/message, while the Chat keeps the new text so the page can render it.
  // Only that one message changes; no round is replayed and no settlement runs.
  function userMessageForTurn(chat, turn) {
    const messages = chat.messages || []
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (!message || message.role !== 'user' || message.greeting === true) continue
      const reply = messages[index + 1]
      const native = Number(reply?.native?.turn) || Number(reply?.nativeAnchor?.turn) || Number(reply?.turn) || 0
      if (native === turn || (message.bodyEdit && Number(message.bodyEdit.turn) === turn)) return { message, index }
    }
    return null
  }
  // A player row often carries no turn of its own; its native round is the reply's.
  // This is used for the native floor only, never to pick the Chat row.
  function userStoryTurn(chat, index, message) {
    const own = Number(message && message.turn)
    if (Number.isSafeInteger(own) && own > 0) return own
    const reply = (chat.messages || [])[index + 1]
    return Number(reply?.native?.turn) || Number(reply?.nativeAnchor?.turn) || Number(reply?.turn) || 0
  }
  // The native input floor for this row: only when it still holds the same text, so a
  // repeated or missing turn cannot point at another message.
  function userStoryFloor(agent, turn, original) {
    if (!agent?.session || !Number.isSafeInteger(turn) || turn < 1) return null
    const located = locateUserInputFloor(agent.session, turn)
    if (!located) return null
    return userInputText(located.event) === String(original) ? located : null
  }
  function userRecord(chat, turn) {
    const all = chat.userInputEdits
    const record = all && typeof all === 'object' && !Array.isArray(all) ? all[String(turn)] : undefined
    return record && typeof record === 'object' && typeof record.text === 'string' ? record : null
  }
  function userFallbackTurn(chat) {
    const messages = chat.messages || []
    const index = messages.findLastIndex(message => message && message.role === 'user' && message.greeting !== true)
    if (index < 0) return 0
    const reply = messages[index + 1]
    return Number(reply?.native?.turn) || Number(reply?.nativeAnchor?.turn) || Number(reply?.turn) || 0
  }
  // The failed input kept on the Chat tail (or named by foregroundError) is
  // still the one the page offers to edit; mirror the view's own rule.
  function failedUserInputTurn(chat, turn) {
    if (!isChatBackedPlay(chat)) return false
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    const tail = messages.at(-1)
    if (tail?.role === 'user' && tail.greeting !== true && tail.placeholder === true) return Number(tail.turn) === Number(turn)
    const errorTurn = Number(chat.foregroundError?.turn) || 0
    if (errorTurn !== Number(turn) || (Array.isArray(chat.suppressedDshTurns) && chat.suppressedDshTurns.map(Number).includes(errorTurn))) return false
    const lastAssistant = messages.findLast(message => message?.role === 'assistant' && message.greeting !== true && message.placeholder !== true)
    return !(Number(lastAssistant?.turn) >= errorTurn)
  }
  function failedUserMessageRow(chat, turn) {
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    const tail = messages.at(-1)
    if (tail?.role === 'user' && tail.placeholder === true && Number(tail.turn) === Number(turn)) {
      return { message: tail, index: messages.length - 1 }
    }
    return null
  }
  async function userContext(sessionId, input, options) {
    let chat = await chats.forSession(sessionId)
    if (!chat) throw new Error('会话不存在')
    refuseClosedPatch(chat)
    const agent = sessions.get(sessionId)
    const play = isChatBackedPlay(chat)
    if (!play && !agent?.session) throw new Error('无法访问原生会话')
    const busy = generating(chat, agent)
    if (!play) idle(chat, agent, options)
    // The marker replay writes the Session: it belongs to the turn while one runs.
    if (!play && !busy) {
      await syncChatMarkers(agent, chat)
      chat = await chats.forSession(sessionId)
      if (!chat) throw new Error('会话不存在')
    }
    if (!play) idle(chat, agent, options)
    const requested = Number(input?.turn) || 0
    const turn = requested > 0 ? requested : userFallbackTurn(chat)
    if (!Number.isSafeInteger(turn) || turn < 1) throw new Error('找不到这条输入对应的回合')
    if (play) {
      const found = userMessageForTurn(chat, turn) || failedUserMessageRow(chat, turn)
      const record = userRecord(chat, turn)
      if (!found && !record) throw new Error('这条输入已不在当前上下文中，无法编辑')
      const text = record ? record.text : found ? String(found.message.text ?? '') : ''
      return { chat, agent, busy, message: found?.message || null, index: found?.index ?? -1, turn, located: null, text, record, failed: failedUserInputTurn(chat, turn) }
    }
    const events = sessionEvents(agent.session)
    const end = events.findLast(event => event.type === 'turn/end' && Number(event.data?.turn) === turn)
    const failed = Boolean(end && isFailedTurnEnd(end.data?.reason?.kind))
    const found = userMessageForTurn(chat, turn)
    const record = userRecord(chat, turn)
    const markerSeq = Number(record?.seq) || Number(found?.message?.bodyEdit?.seq) || 0
    let located = markerSeq > 0 ? locateUserEditFloor(agent.session, markerSeq) : null
    if (!located) located = locateUserInputFloor(agent.session, turn)
    if (!located && failed) {
      // A failed turn may already have been cleaned from the model surface (an
      // old save or a previous retry). Its input is still in the log; use that
      // exact text, but save the edit as an overlay instead of touching Surface.
      const seq = Number(input?.seq) || 0
      const original = (seq > 0 ? events.find(event => Number(event.seq) === seq && event.type === 'user/message' && inputKind(event.data) === 'player') : null)
        || inputEventForTurn(agent.session, turn)
      if (original && inputKind(original.data) === 'player') located = { seq: Number(original.seq), event: original, turn }
    }
    // Never fall back to "the newest input": that edits another message.
    if (!located) throw new Error('这条输入已不在当前上下文中，无法编辑')
    const text = record ? record.text : found ? String(found.message.text ?? '') : userInputText(located.event)
    return { chat, agent, busy, message: found?.message || null, index: found?.index ?? -1, turn, located, text, record, failed }
  }
  function userToken(chat, context) {
    // The native turn/seq, current text and edit marker identify this input;
    // an unrelated Chat write must not invalidate an open editor.
    return createHash('sha256').update(JSON.stringify([chat.id, chat.timeline?.branchId, context.turn, context.text,
      context.record?.id || '', context.message?.bodyEdit?.id || '', context.failed === true ? 'failed' : ''])).digest('hex')
  }
  async function readUser(sessionId, input) {
    if (hasStoryMessageIndex(input)) return readStoryUser(sessionId, input)
    const context = await userContext(sessionId, input, { whileBusy: true })
    return { token: userToken(context.chat, context), role: 'user', index: context.index, turn: context.turn, seq: context.located?.seq ?? 0,
      failed: context.failed === true, parts: [{ kind: 'text', text: context.text }] }
  }
  // Story view: the pointed-at player row, even when its turn is missing, repeated or
  // out of order; the row text is the save's own, never a turn's lookup result.
  async function readStoryUser(sessionId, input) {
    const { chat, message, index, revision, messageUid } = await storyContext(sessionId, input, 'user', { whileBusy: true })
    return { token: storyToken(chat, message, index, 'user', messageUid), role: 'user', index, messageIndex: index, revision,
      ...(messageUid ? { messageUid } : {}), turn: Number(message.turn) || 0, seq: 0, failed: false,
      parts: [{ kind: 'text', text: storyUserText(message) }] }
  }
  async function saveStoryUser(sessionId, input) {
    if (pending.has(sessionId)) throw new Error('正在保存正文，请稍候')
    pending.add(sessionId)
    try {
      const { chat, agent, message, index, revision, messageUid } = await storyContext(sessionId, input, 'user')
      if (input?.token !== storyToken(chat, message, index, 'user', messageUid)) throw new Error('输入或会话已变化，请重新打开编辑')
      const texts = input.texts
      if (!Array.isArray(texts) || texts.length !== 1 || typeof texts[0] !== 'string') throw new Error('编辑文本格式无效')
      const text = texts[0]
      if (text.trim() === '') throw new Error('输入不能为空')
      if (message?.playerActionId) throw new Error('此输入已绑定行动，请回退后重新提交')
      const before = storyUserText(message)
      if (text === before) return present(chat)
      const shouldResettle = backgroundSettling(chat)
      if (shouldResettle && typeof cancelSettlement === 'function') await cancelSettlement(chat.id, { wait: false })
      const turn = userStoryTurn(chat, index, message)
      // 游玩模式不再写回原生 session.surface，直接原子更新权威 Chat。
      const located = isChatBackedPlay(chat) ? null : userStoryFloor(agent, turn, storyUserText(message))
      const editId = 'tavern-user-edit:' + randomUUID()
      const marker = located ? { id: editId, seq: Number(located.seq), turn, role: 'user' } : null
      const saved = await chats.update(chat.id, current => {
        if (!isChatBackedPlay(current)) idle(current, agent)
        const row = storyRow(current, { messageIndex: index, revision, messageUid }, 'user')
        if (storyToken(current, row.message, row.index, 'user', messageUid) !== input.token) throw new Error('输入或会话已变化，请重新打开编辑')
        row.message.text = text
        row.message.storyEdited = true
        if (!foregroundGenerating(current, agent)) advanceStoryRevision(current.timeline)
        cancelStaleTimelineBackground(current)
        if (marker) row.message.bodyEdit = marker
        else delete row.message.bodyEdit
        return current
      }, { source: 'foreground.user-edit' })
      if (marker) await synchronizeBodyEdits(agent.session, saved, sessions.flush)
      if (shouldResettle && typeof queueSettlement === 'function') void queueSettlement(chat.id)
      return present(saved)
    } finally { pending.delete(sessionId) }
  }
  // A save requested while a turn runs waits for it: the editor stays open, and
  // the text lands once the round it points at can no longer move.
  async function saveUser(sessionId, input) {
    return runOrWait(sessionId, 'user', input, async () => {
      const carry = typeof beforeReplyEdit === 'function' ? await beforeReplyEdit(sessionId) : null
      const saved = hasStoryMessageIndex(input)
        ? await saveStoryUser(sessionId, input)
        : await saveUserNow(sessionId, input)
      if (carry) await carry()
      return saved
    })
  }
  async function saveUserNow(sessionId, input) {
    if (pending.has(sessionId)) throw new Error('正在保存正文，请稍候')
    pending.add(sessionId)
    try {
      const context = await userContext(sessionId, input)
      if (context.message?.playerActionId) throw new Error('此输入已绑定行动，请回退后重新提交')
      if (input?.token !== userToken(context.chat, context)) throw new Error('输入或会话已变化，请重新打开编辑')
      const texts = input.texts
      if (!Array.isArray(texts) || texts.length !== 1 || typeof texts[0] !== 'string') throw new Error('编辑文本格式无效')
      const text = texts[0]
      if (text.trim() === '') throw new Error('输入不能为空')
      if (isChatBackedPlay(context.chat)) {
        if (context.failed) {
          if (text === context.text) return present(context.chat)
          const editId = 'tavern-user-edit:' + randomUUID()
          const saved = await chats.update(context.chat.id, current => {
            const record = userRecord(current, context.turn)
            const found = userMessageForTurn(current, context.turn) || failedUserMessageRow(current, context.turn)
            const before = record ? record.text : found ? String(found.message.text ?? '') : ''
            if (before !== context.text) throw new Error('输入或会话已变化，请重新打开编辑')
            const edits = current.userInputEdits && typeof current.userInputEdits === 'object' && !Array.isArray(current.userInputEdits)
              ? { ...current.userInputEdits } : {}
            edits[String(context.turn)] = { text, id: editId, seq: Number(context.message?.bodyEdit?.seq) || 0 }
            current.userInputEdits = edits
            return current
          }, { source: 'foreground.user-edit' })
          return present(saved)
        }
        if (text === context.text) return present(context.chat)
        const { chat, agent, turn } = context
        const saved = await chats.update(chat.id, current => {
          const found = userMessageForTurn(current, turn)
          const record = userRecord(current, turn)
          const before = record ? record.text : found ? String(found.message.text ?? '') : ''
          if (before !== context.text) throw new Error('输入或会话已变化，请重新打开编辑')
          if (!found) throw new Error('输入或会话已变化，请重新打开编辑')
          found.message.text = text
          found.message.storyEdited = true
          if (!foregroundGenerating(current, agent)) advanceStoryRevision(current.timeline)
          return current
        }, { source: 'foreground.user-edit' })
        return present(saved)
      }
      // A failed turn is edited as a Chat overlay: the input may already be gone
      // from the model surface, and the next retry/withdraw will read this text.
      // Nothing on the Session is changed here.
      if (context.failed) {
        if (text === context.text) return present(context.chat)
        const editId = 'tavern-user-edit:' + randomUUID()
        const saved = await chats.update(context.chat.id, current => {
          idle(current, context.agent)
          current.userInputEdits = { ...(current.userInputEdits && typeof current.userInputEdits === 'object' && !Array.isArray(current.userInputEdits) ? current.userInputEdits : {}),
            [String(context.turn)]: { text, id: editId, seq: context.located.seq } }
          return current
        }, { source: 'foreground.user-edit' })
        return present(saved)
      }
      if (text === context.text) return present(context.chat)
      const { chat, agent, turn, located } = context
      const editId = 'tavern-user-edit:' + randomUUID()
      const source = located.event.data?.source && typeof located.event.data.source === 'object'
        ? { ...located.event.data.source, kind: 'user' }
        : { kind: 'user' }
      const data = { id: editId, role: 'user', content: [{ type: 'text', text }], source }
      // A rejected host event must not publish a Chat text that future requests
      // keep trying to synchronize. Validate on an isolated copy first.
      const preview = createDetachedSessionPreview(agent.session)
      if (preview) replaceSessionSurface(preview, 'user/message', data, { start: located.seq, end: located.seq, sourceEventSeqs: [located.seq] })
      const saved = await chats.update(chat.id, current => {
        idle(current, agent)
        const existing = userMessageForTurn(current, turn)
        const currentRecord = userRecord(current, turn)
        const before = currentRecord ? currentRecord.text : existing ? String(existing.message.text ?? '') : userInputText(located.event)
        if (before !== context.text) throw new Error('输入或会话已变化，请重新打开编辑')
        if (!agent.session.surface?.nodes.includes(located.seq)) throw new Error('模型上下文已变化，请重新打开编辑')
        const edits = current.userInputEdits && typeof current.userInputEdits === 'object' && !Array.isArray(current.userInputEdits)
          ? { ...current.userInputEdits } : {}
        edits[String(turn)] = { text, id: editId, seq: located.seq, role: 'user' }
        current.userInputEdits = edits
        advanceStoryRevision(current.timeline)
        if (existing) {
          existing.message.text = text
          existing.message.storyEdited = true
          existing.message.bodyEdit = { id: editId, seq: located.seq, turn, role: 'user' }
        }
        return current
      }, { source: 'foreground.user-edit' })
      replaceSessionSurface(agent.session, 'user/message', data, { start: located.seq, end: located.seq, sourceEventSeqs: [located.seq] })
      await sessions.flush(agent.session)
      return present(saved)
    } finally { pending.delete(sessionId) }
  }
  // A whole new text (plugins): its HTML and markers must equal the current ones, in order;
  // only the prose between them changes, through the same checks as a player's edit.
  // When `polish` is true, keep `body.polish` semantics so scene illustrations stay bound.
  async function replaceText(sessionId, text, { polish: asPolish = false } = {}) {
    const { chat, message, index, parts } = await context(sessionId)
    const fixed = parts.filter(part => part.kind !== 'text')
    const gaps = Array.from({ length: fixed.length + 1 }, () => '')
    let gap = 0
    for (const part of editableReplyParts(String(text))) {
      if (part.kind === 'text') { gaps[gap] += part.text; continue }
      if (gap >= fixed.length || fixed[gap].kind !== part.kind || fixed[gap].text.trim() !== part.text.trim()) throw new Error('正文里的 HTML 块要保持原样，只能改文字')
      gap++
    }
    if (gap !== fixed.length) throw new Error('正文里的 HTML 块要保持原样，只能改文字')
    const texts = []
    gap = 0
    for (const part of parts) {
      if (part.kind !== 'text') { gap++; continue }
      texts.push(gaps[gap])
      gaps[gap] = ''
    }
    if (gaps.some(rest => rest.trim())) throw new Error('只能修改原有的文字段落，不能在 HTML 块之间新增段落')
    const input = { token: token(chat, message, index), texts }
    return asPolish ? await polish(sessionId, input) : await save(sessionId, input)
  }
  // 自动精修: the reply reworded in place; dialogue speakers follow as for an edit.
  async function polish(sessionId, input) {
    const carry = typeof beforeReplyEdit === 'function' ? await beforeReplyEdit(sessionId) : null
    const saved = await saveText(sessionId, input, 'body.polish')
    if (carry) await carry()
    return saved
  }
  return Object.freeze({ read, peek, save, polish, readUser, saveUser, replaceText, flushQueued, queuedCount, isBusy })
}
