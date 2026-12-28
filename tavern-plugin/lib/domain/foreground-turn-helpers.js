import { createHash, randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { normalizeResourcePath } from './file-resources.js'
import { readDamperStateSnapshot } from './narrative-damper.js'
import { foregroundCandidateReminder } from './candidate-generation.js'
import { regenerationFrameKey } from './regeneration-frame-cache.js'
import { clearFailedTurnSurface, interruptedSurfaceTurns, pruneSupersededTailPlayerInputs, rollbackAvailability, supersededTailPlayerInputIndices } from './rollback-surface.js'
import { sessionEvents } from './session-events.js'
import { replaceSessionSurface } from './session-surface-mutations.js'
import { closeBodyOperationAsTerminal, isUncommittedBodyPlaceholder, retireUncommittedBodyPlaceholders } from './story-timeline.js'
import { foldStorySubmission } from './story-tool-submission.js'
import { resolveTurnGuides } from './turn-guides.js'

function str(v) {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

export function contentText(message) {
  if (message === null || typeof message !== 'object' || !Array.isArray(message.content)) return ''
  return message.content.map(function (block) {
    return block !== null && typeof block === 'object' && block.type === 'text' ? str(block.text) : ''
  }).filter(Boolean).join('\n').trim()
}

export function activeTurnOf(exec) {
  const phase = exec && exec.agent ? exec.agent.phase : null
  return phase && phase.kind === 'running' ? Math.max(0, Number(phase.turn) || 0) : 0
}

export function replaceAssistantReply(session, result, bodyText, messageId) {
  if (result !== null && result.storyToolSubmission) return foldStorySubmission(session, result, bodyText, messageId)
  if (result === null || result.text === bodyText) return
  const previous = result.event && result.event.data && result.event.data.message
  if (previous === null || typeof previous !== 'object') return
  // The replacement contains the whole body. Keep tool evidence but do not repeat its prose in model context.
  for (const part of result.textEvents || []) {
    if (part.event === result.event) continue
    const data = part.event.data
    const seq = Number(part.event.seq ?? part.index)
    replaceSessionSurface(session, 'assistant/message', {
      ...data,
      message: {
        ...data.message,
        id: randomUUID(),
        source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-prefix-projection' },
        content: data.message.content.filter(block => block.type !== 'text'),
      },
    }, { start: seq, end: seq, sourceEventSeqs: [seq] })
  }
  const reasoningBlocks = (Array.isArray(previous.content) ? previous.content : [])
    .filter(block => block?.type === 'reasoning' && typeof block.text === 'string' && block.text.trim() !== '')
    .map(block => ({ type: 'reasoning', text: block.text }))
  replaceSessionSurface(session, 'assistant/message', {
    turn: Number(result.event.data && result.event.data.turn) || 0,
    step: Number(result.event.data && result.event.data.step) || 1,
    message: Object.assign({}, previous, {
      id: typeof messageId === 'string' && messageId !== '' ? messageId : randomUUID(),
      source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-projection' },
      content: [
        ...reasoningBlocks,
        ...(Array.isArray(previous.content) ? previous.content : []).filter(block => block?.type !== 'text' && block?.type !== 'reasoning'),
        { type: 'text', text: bodyText },
      ],
    }),
  }, { start: result.index, end: result.index, sourceEventSeqs: [result.index] })
}

// ---------- 卡片工作台：剧本素材与新卡创建 ----------
export function createCardWorkbenchWorkspace({ readSource, cardPreparation, fileResources, updateIndex }) {
  async function sourceWindowOf(chat) {
    const out = []
    for (const sourcePath of (chat.workspace && chat.workspace.sourcePaths) || []) {
      const src = await readSource(sourcePath)
      if (src === undefined || !Array.isArray(src.chunks)) continue
      const title = str(src.title) || '剧本'
      for (const chunk of src.chunks) {
        out.push({ chunkId: sourcePath + '/' + chunk.id, title, order: chunk.order, text: chunk.text })
      }
    }
    return out
  }

  async function prepareWorkspace(chat, nativeTurn) {
    const state = chat.workspace
    if (state === null || typeof state !== 'object') throw new Error('卡片工作台状态不存在')
    if (state.prepared !== null && typeof state.prepared === 'object' && Number(state.prepared.nativeTurn) === Number(nativeTurn)) return state.prepared
    const all = await sourceWindowOf(chat)
    const cursor = Math.max(0, Number(state.cursor) || 0)
    const window = all.slice(cursor, cursor + 6)
    state.prepared = { nativeTurn: Number(nativeTurn) || 0, window, cursorBefore: cursor, total: all.length }
    return state.prepared
  }

  function commitWorkspace(chat, nativeTurn) {
    const state = chat.workspace
    if (state === null || typeof state !== 'object') return
    const prepared = state.prepared
    if (prepared !== null && typeof prepared === 'object' && Number(prepared.nativeTurn) === Number(nativeTurn)) {
      state.cursor = Math.min(prepared.total, (Number(prepared.cursorBefore) || 0) + prepared.window.length)
      state.prepared = null
    }
  }

  function workspaceViewOf(chat) {
    const state = chat.workspace || {}
    return {
      mountedResources: Array.isArray(state.mountedResources) ? state.mountedResources : [],
    }
  }

  async function createWorkspaceCard(chat, state) {
    const draft = state.draft !== null && typeof state.draft === 'object' ? state.draft : {}
    if (str(draft.name).trim() === '') throw new Error('新人物卡还没有角色名，请先在对话中确认')
    const player = str(state.player)
    if (player === '') throw new Error('玩家（{{user}}）身份还没有确认。请先在对话中告诉助手“玩家是XX”。')
    const workspace = cardPreparation.create({ kind: 'draft', draft, player, sourcePaths: state.sourcePaths || state.sourceIds || [] })
    const card = cardPreparation.project(workspace)
    const cardPath = await fileResources.importCard({ name: card.name + '.json', text: JSON.stringify(workspace.raw, null, 2) }, workspace)
    card.path = cardPath
    await updateIndex(current => ({
      ...current,
      chats: (current.chats || []).map(row => row.id === chat.id ? { ...row, cardPath, cardName: card.name } : row),
    }))
    return { path: cardPath, card }
  }

  return {
    sourceWindowOf,
    prepareWorkspace,
    commitWorkspace,
    workspaceViewOf,
    createWorkspaceCard,
  }
}

export function createPluginTurnContextProjector({
  chatHeaderForSession,
  readExpandedCandidates,
  narrativeDamper,
  storyContext,
  readChatCard,
  pluginApi,
  styleReferenceRecall,
  sessionSignals,
}) {
  let damperSignalSeq = 0

  function publishLiveDamperState(sessionId, payload) {
    const id = str(sessionId)
    if (!id) return
    damperSignalSeq += 1
    sessionSignals.publish(id, {
      kind: 'narrative-damper',
      version: String(damperSignalSeq),
      snapshot: payload,
    })
  }

  function clearLiveDamperState(sessionId) {
    publishLiveDamperState(sessionId, { active: false })
  }

  async function projectPluginTurnContext(input) {
    const header = await chatHeaderForSession(str(input.gameId), ['mode', 'backgroundTasks', 'disabledForegroundTools', 'candidateTabs']).catch(() => null)
    const mode = header?.mode || 'story'
    const excludeAssistantIndex = Number.isInteger(input.excludeAssistantIndex) ? input.excludeAssistantIndex : -1
    let damperRan = false
    let damperChatId = ''
    let damperEvaluated = null
    if ((mode === 'story' || mode === 'script') && await narrativeDamper.enabled(str(input.gameId), header?.id)) {
      damperRan = true
      const chat = await storyContext({ sessionId: str(input.gameId) }).catch(() => null)
      damperChatId = str(chat?.id)
      const card = chat ? await readChatCard(chat).catch(() => null) : null
      // 插件附加题与阻尼器自身题目合并成同一趟请求：先问清协议能力，再收集附加题
      let extraQuestions = []
      if (chat) {
        try {
          const prep = await narrativeDamper.turnPrepStatus(chat?.sessionId, chat?.id)
          const stateSnapshot = readDamperStateSnapshot(chat, { excludeAssistantIndex, fallbackForPlain: true })
          extraQuestions = await pluginApi.collectDamperQuestions({
            gameId: str(input.gameId),
            turn: Number(input.turn) || 0,
            input: str(input.input),
            protocol: prep?.protocol || '',
            capabilities: prep?.capabilities || {},
            stateSnapshot,
          }) || []
        } catch { extraQuestions = [] }
      }
      damperEvaluated = chat ? await narrativeDamper.evaluateTurn({
        chat: { ...chat, posture: '' },
        card,
        turn: input.turn,
        userText: input.input,
        excludeAssistantIndex,
        extraQuestions,
      }).catch(() => null) : null
    } else {
      narrativeDamper.clearActive?.(header?.id)
      clearLiveDamperState(input.gameId)
    }
    // 插件 turnSection 在这里才跑：它们可以零延迟读取合并后的附加题答案，并把真骰结果回灌配额
    const foregroundCandidates = mode === 'story' && header?.backgroundTasks?.foregroundCandidates === true
    const [pluginSections, styleSection] = await Promise.all([
      Promise.resolve(pluginApi.turnContext({ ...input, foregroundCandidates })).catch(() => []),
      !input.target || input.target === 'story'
        ? styleReferenceRecall.resolveTurnSection(input).catch(error => {
            console.warn('dsh-tavern: 文风参考召回失败:', str(error?.message || error))
            return null
          })
        : null,
    ])
    const sections = [...(pluginSections || []), ...(styleSection ? [styleSection] : [])]
    if (mode !== 'story' && mode !== 'script') return sections
    if (damperRan) {
      // 取真骰联动修正后的最新裁定（可能已被插件 applyDamperDiceShift 改写）
      const finalDamper = damperChatId ? narrativeDamper.activeRuling(damperChatId, input.turn) : null
      const outcome = finalDamper?.outcome || damperEvaluated?.outcome || null
      if (outcome) {
        publishLiveDamperState(input.gameId, {
          active: true,
          turn: Number(input.turn) || null,
          storyTurn: Number(input.storyTurn ?? input.turn) || null,
          targetMessageUid: typeof input.targetMessageUid === 'string' && input.targetMessageUid !== '' ? input.targetMessageUid : null,
          regeneration: input.regeneration === true,
          outcome: structuredClone(outcome),
        })
      } else {
        clearLiveDamperState(input.gameId)
      }
      const rulingText = finalDamper?.rulingText || damperEvaluated?.rulingText || ''
      if (rulingText) {
        sections.push({ owner: 'dsh-tavern', name: 'narrative-damper', position: 'last', text: rulingText })
      }
    }
    if (mode !== 'story') return sections
    if (foregroundCandidates) {
      const candidateExtras = await Promise.resolve(pluginApi.candidate?.sections?.({ gameId: str(input.gameId), turn: input.turn, source: 'foreground' })).catch(() => []) || []
      for (const extra of candidateExtras) {
        if (str(extra?.text).trim()) {
          sections.push({ owner: str(extra.owner || 'dsh-tavern'), name: str(extra.name || 'candidate'), position: 'after', text: str(extra.text).trim() })
        }
      }
      sections.push({
        owner: 'dsh-tavern',
        name: 'foreground-candidates',
        position: 'after',
        text: foregroundCandidateReminder(await readExpandedCandidates(header)),
      })
    }
    return sections
  }

  return {
    publishLiveDamperState,
    clearLiveDamperState,
    projectPluginTurnContext,
  }
}

export function createFailedTurnCleaner({
  turnOrchestrator,
  sessionStore,
  agentRegistry,
  chatHeaderWithLatestFloors,
  updateChatHeader,
  patchChat,
  updateChat,
}) {
  return async function clearFailedTurns(sessionId, turnInput) {
    const mode = await turnOrchestrator.modeFor(sessionId)
    if (mode !== 'story' && mode !== 'script') return 0
    const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
    // A failed tail sits after the save's latest round, and the walk stops there: the
    // header and the latest floors (that round's input and reply) are all it reads.
    const chat = session && await chatHeaderWithLatestFloors(sessionId, 8, { includePosition: true })
    if (!chat) return 0
    const availability = rollbackAvailability(chat, { events: sessionEvents(session), nodes: session.surface?.nodes || [] })
    let cleared = 0
    // A turn the server stopped in the middle never ended, so nothing cleaned it up.
    const turns = new Set([...(availability.unclearedTurns || []), ...interruptedSurfaceTurns({ events: sessionEvents(session), nodes: session.surface?.nodes || [] })])
    for (const turn of turns) cleared += clearFailedTurnSurface({ session, turn })
    if (cleared) await sessionStore.flush(session)
    const currentRequestId = str(turnInput?.requestId).trim()
    const currentTurn = Math.max(0, Number(turnInput?.turn) || 0)
    const hasStaleBodyOps = Object.values(chat.timeline?.operations || {}).some(op =>
      op?.kind === 'body' && op.status === 'running' && (currentTurn === 0 || Number(op.turn) !== currentTurn))
    const hasOrphanAssistantPlaceholders = (chat.messages || []).some(row =>
      isUncommittedBodyPlaceholder(row) && (currentTurn === 0 || Number(row.turn) !== currentTurn))
    const staleInputs = supersededTailPlayerInputIndices(chat.messages, {
      events: sessionEvents(session),
      nodes: session.surface?.nodes || [],
      currentRequestId,
    })
    if (cleared || staleInputs.length > 0 || chat.foregroundError || hasStaleBodyOps || hasOrphanAssistantPlaceholders) {
      const clearedTurns = [...turns]
      const baseOffset = Number.isSafeInteger(chat.messagesFrom) ? chat.messagesFrom : 0
      const hasExactTail = Number.isSafeInteger(chat.messagesFrom) && Number.isSafeInteger(chat.messageCount)
        && chat.messagesFrom + chat.messages.length === chat.messageCount
      // If staleInputs reaches index 0 of a windowed slice, earlier floors before messagesFrom
      // could also hold stale rows; only patch directly when the tail is bounded inside the slice.
      const boundedStale = staleInputs.length > 0 && (baseOffset === 0 || (hasExactTail && staleInputs[0] > 0))
      let patched = false
      if (staleInputs.length === 0) {
        const hasClearedEdits = Boolean(clearedTurns.length && chat.userInputEdits && typeof chat.userInputEdits === 'object'
          && clearedTurns.some(turn => Object.hasOwn(chat.userInputEdits, String(turn))))
        if (!chat.foregroundError && !hasClearedEdits) {
          patched = true
        } else {
          await updateChatHeader(chat.id, ['foregroundError', 'userInputEdits'], current => {
            let changed = false
            if (current.foregroundError) {
              current.foregroundError = null
              changed = true
            }
            if (clearedTurns.length && current.userInputEdits && typeof current.userInputEdits === 'object') {
              const next = { ...current.userInputEdits }
              let editsChanged = false
              for (const turn of clearedTurns) {
                if (!Object.hasOwn(next, String(turn))) continue
                delete next[String(turn)]
                editsChanged = true
              }
              if (editsChanged) {
                current.userInputEdits = next
                changed = true
              }
            }
            return changed ? current : undefined
          }, { source: 'failed-turn.cleanup' })
          patched = true
        }
      } else if (Number.isSafeInteger(chat._storageRevision) && boundedStale) {
        const changes = []
        for (let i = staleInputs.length - 1; i >= 0; i--) {
          changes.push({ op: 'splice', path: ['messages'], index: baseOffset + staleInputs[i], deleteCount: 1, items: [] })
        }
        if (chat.foregroundError) changes.push({ op: 'set', path: ['foregroundError'], value: null })
        if (clearedTurns.length && chat.userInputEdits && typeof chat.userInputEdits === 'object') {
          for (const turn of clearedTurns) {
            if (Object.hasOwn(chat.userInputEdits, String(turn))) {
              changes.push({ op: 'delete', path: ['userInputEdits', String(turn)] })
            }
          }
        }
        const saved = await patchChat(chat.id, chat._storageRevision, changes, {
          source: 'failed-turn.cleanup',
          returnProjection: ['id', '_storageRevision', 'updatedAt'],
        })
        if (saved) patched = true
      }
      if (!patched) await updateChat(chat.id, current => {
        if (!current) return undefined
        let changed = false
        const staleBodies = []
        for (const op of Object.values(current.timeline?.operations || {})) {
          if (op?.kind === 'body' && op.status === 'running' && (currentTurn === 0 || Number(op.turn) !== currentTurn)) {
            if (closeBodyOperationAsTerminal(op, { fallbackStatus: 'cancelled', interruptError: '新一轮开始前已清理残留正文操作' })) {
              staleBodies.push(op)
              changed = true
            }
          }
        }
        if (staleBodies.length > 0 || (current.messages || []).some(row => isUncommittedBodyPlaceholder(row) && (currentTurn === 0 || Number(row.turn) !== currentTurn))) {
          if (retireUncommittedBodyPlaceholders(current, staleBodies, { pruneOrphanAssistants: true })) changed = true
        }
        if (pruneSupersededTailPlayerInputs(current, {
          events: sessionEvents(session),
          nodes: session.surface?.nodes || [],
          currentRequestId,
        }) > 0) changed = true
        if (current.foregroundError) {
          current.foregroundError = null
          changed = true
        }
        if (clearedTurns.length && current.userInputEdits && typeof current.userInputEdits === 'object') {
          const next = { ...current.userInputEdits }
          let editsChanged = false
          for (const turn of clearedTurns) {
            if (!Object.hasOwn(next, String(turn))) continue
            delete next[String(turn)]
            editsChanged = true
          }
          if (editsChanged) {
            current.userInputEdits = next
            changed = true
          }
        }
        return changed ? current : undefined
      }, { source: 'failed-turn.cleanup' })
    } else if (!availability.canRollback && availability.reason && /失败回合/.test(availability.reason)) {
      console.warn('dsh-tavern: 上一次失败回合的残留无法清理，本轮请求可能带上它:', availability.reason)
    }
    return cleared + staleInputs.length
  }
}

export function createRegenerationFrameCache({
  pluginBodyGeneration,
  readTavernSettings,
  resolveChatRuntimePreset,
  playWorldbooks,
  projectPluginTurnContext,
  pluginApi,
  readPromptTemplateGlobalVariables,
  readCardExtensions,
  runtimePrompt,
}) {
  return async function prepareRegenerationFrameCache({ chat, card, turn, userText, target, targetAssistantIndex, regenerationChat }) {
    if (!chat || !card || !['story', 'script'].includes(chat.mode || 'story')) return null
    if ((await pluginBodyGeneration.route(chat.sessionId)).mode.startsWith('plugin-')) return null
    const settings = await readTavernSettings()
    const preset = await resolveChatRuntimePreset({ ...chat }, { preview: true })
    const worldBook = await playWorldbooks.read(chat, card)
    const targetRow = targetAssistantIndex >= 0 ? chat.messages?.[targetAssistantIndex] : null
    const targetStoryTurn = Number(targetRow?.turn) > 0 ? Number(targetRow.turn) : (Number(target) > 0 ? Number(target) : Number(turn) || null)
    const pluginSections = await projectPluginTurnContext({
      gameId: chat.sessionId,
      turn,
      storyTurn: targetStoryTurn,
      targetMessageUid: typeof targetRow?.messageUid === 'string' && targetRow.messageUid !== '' ? targetRow.messageUid : null,
      regeneration: true,
      input: userText,
      excludeAssistantIndex: targetAssistantIndex,
    })
    const pluginGuides = (await resolveTurnGuides({
      stage: 'regeneration-cache',
      chat,
      turn,
      storyTurn: targetStoryTurn,
      includeManual: false,
      guideSections: pluginApi?.guideSections,
    })).plugin
    const globals = await readPromptTemplateGlobalVariables()
    const extensions = await readCardExtensions(chat.cardPath || chat.cardId, chat)
    const prompts = ['story', 'script-story'].map(name => runtimePrompt(name))
    const key = regenerationFrameKey({
      chat,
      card,
      preset,
      worldBook,
      pluginSections,
      pluginGuides,
      globals,
      settings,
      extensions,
      prompts,
      userText,
      target,
      turn,
      branchId: chat.timeline?.branchId,
      targetAssistantIndex,
      history: regenerationChat?.messages,
    })
    // Even without a reusable frame, pass the sections projected for the logical round.
    // A fresh preview only sees the new native attempt number.
    const argumentsForPreview = {}
    if (preset !== undefined) argumentsForPreview.runtimePresetSnapshot = preset
    if (Array.isArray(pluginSections)) argumentsForPreview.pluginSections = pluginSections
    if (Number.isSafeInteger(targetStoryTurn)) argumentsForPreview.storyTurn = targetStoryTurn
    if (extensions !== undefined) argumentsForPreview.cardExtensions = extensions
    return { key, arguments: argumentsForPreview }
  }
}

export function createRuntimePresetResolver({
  groupOfMode,
  fileResources,
  runtimePresets,
  chatPersistence,
  patchChat,
}) {
  // 缓存预设文件的 stat 指纹与内容哈希，避免每轮对话重复读盘与全文 SHA-256。
  const presetRevisionCache = new Map()

  // A game keeps a snapshot of its preset, but edits to that preset apply from the
  // next request: a changed preset file rebuilds and stores the snapshot. A missing
  // or unreadable file keeps the saved snapshot, so the game never loses its preset.
  return async function resolveChatRuntimePreset(chat, options = {}) {
    if (!chat || groupOfMode(chat.mode) !== 'play') return null
    const saved = chat.runtimePresetSnapshot && typeof chat.runtimePresetSnapshot === 'object' ? chat.runtimePresetSnapshot : null
    if (!saved?.presetPath || !chat.id) return saved
    const normalizedPath = normalizeResourcePath(saved.presetPath, 'preset')
    const expectedRevision = saved.presetRevision || saved.compatibilityPreset?.revision
    let fileStat = null
    try {
      fileStat = await stat(fileResources.absolute(normalizedPath))
      const cached = presetRevisionCache.get(normalizedPath)
      if (cached && cached.mtimeMs === fileStat.mtimeMs && cached.size === fileStat.size) {
        if (cached.revision === expectedRevision) return saved
      }
    } catch {
      presetRevisionCache.delete(normalizedPath)
    }
    let text
    try { text = await fileResources.readText(normalizedPath) } catch { return saved }
    if (text === undefined) return saved
    const revision = createHash('sha256').update(text).digest('hex')
    if (fileStat) {
      if (presetRevisionCache.size >= 64) presetRevisionCache.delete(presetRevisionCache.keys().next().value)
      presetRevisionCache.set(normalizedPath, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, revision })
    }
    // Snapshots keep only the preset text digest; older saves carry it inside the
    // compatibility document, which is no longer stored with the snapshot.
    if (revision === expectedRevision) return saved
    let fresh
    try { fresh = await runtimePresets.fullSnapshot(saved.presetPath) } catch { return saved }
    if (!fresh) return saved
    // Regeneration preview needs the live preset but owns no stored request yet.
    if (options.preview === true) {
      chat.runtimePresetSnapshot = fresh
      return fresh
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const head = (await chatPersistence.readSlice(chat.id, [], ['_storageRevision', 'runtimePresetSnapshot.presetPath']))?.chat
      // Applying another preset meanwhile wins over refreshing this one.
      if (!head || head.runtimePresetSnapshot?.presetPath !== saved.presetPath) return saved
      if (await patchChat(chat.id, head._storageRevision, [{ op: 'set', path: ['runtimePresetSnapshot'], value: fresh }], { source: 'preset.refresh', touchUpdatedAt: false, returnProjection: ['id', '_storageRevision'] })) break
    }
    chat.runtimePresetSnapshot = fresh
    return fresh
  }
}
