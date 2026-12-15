import {
  ensureStoryGraphState,
  evaluateStoryGraphTurn,
  initialStoryGraphState,
  manualSwitchStoryGraphNode,
  projectStoryGraphStatus,
  storyGraphNode
} from './story-graph.js'
import {
  collectStoryGraphMvuLimits,
  extractInitVarFromWorldBook,
  formatVariableDirectoryDelta,
  mergePhasedMvuIntoVariables
} from './story-graph-mvu.js'
import { isMvuCodeEntry, isMvuUpdateEntry } from './worldbook-mvu-entry.js'

const INITVAR_TITLE = /^\s*(?:\d+[a-z]?[_\s.-]*)?\[initvar\]/i

function summarizeWorldBookForUi(loaded) {
  if (!loaded) return null
  const entries = (loaded.view?.entries || []).map(entry => {
    const title = String(entry.title || entry.comment || entry.name || '未命名条目')
    const kind = INITVAR_TITLE.test(title) ? 'initvar' : isMvuUpdateEntry(entry) ? 'mvu_update' : isMvuCodeEntry(entry) ? 'mvu_code' : entry.constant ? 'constant' : 'keyword'
    return {
      uid: entry.uid ?? entry.sourceUid ?? entry.ref,
      title,
      kind,
      constant: Boolean(entry.constant),
      enabled: entry.enabled !== false,
      keys: Array.isArray(entry.keys) ? entry.keys : [],
      content: String(entry.content || '')
    }
  })
  return {
    path: loaded.rel,
    name: loaded.displayName || loaded.rel,
    entryCount: entries.length,
    enabledCount: entries.filter(e => e.enabled).length,
    entries
  }
}

function projectCardStoryGraphDetail(bundle) {
  if (!bundle) return null
  const { graph, warnings, worldbooks } = bundle
  return {
    id: graph.id,
    title: graph.title,
    entryNodeId: graph.entryNodeId,
    gateGuidance: graph.gateGuidance || '',
    warnings: warnings || [],
    globalWorldbooks: (graph.globalWorldbooks || []).map(rel => summarizeWorldBookForUi(worldbooks.get(rel))).filter(Boolean),
    nodes: graph.nodes.map(node => ({
      id: node.id,
      title: node.title,
      isEntry: node.id === graph.entryNodeId,
      isTerminal: node.next.length === 0,
      next: [...node.next],
      entry: { mode: node.entry.mode, conditions: node.entry.conditions.map(c => ({ id: c.id, text: c.text })) },
      worldbook: node.worldbook ? summarizeWorldBookForUi(worldbooks.get(node.worldbook)) : null
    }))
  }
}

function hasStageReset(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (value.$stageReset === true) return true
  return Object.values(value).some(child => hasStageReset(child))
}

function isOfficialMvuVariables(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && value.stat_data !== undefined && value.schema !== undefined
}

function latestMvuFloorIndex(messages) {
  for (let i = (messages?.length || 0) - 1; i >= 0; i--) {
    const msg = messages[i]
    if (!msg || msg.role !== 'assistant' || msg.placeholder === true) continue
    const swipeId = msg.swipeId || 0
    if (isOfficialMvuVariables(msg.variables?.[swipeId])) return { index: i, swipeId }
  }
  return null
}

export function createStoryGraphRuntime({
  cardStoryGraphs,
  callGateModel,
  updateChat,
  updateChatHeader,
  chatForSession,
  listCardPaths,
  readCardName,
  mvuForegroundPolicyFor = null,
  logger = console
}) {
  async function initializeForCard(cardPath) {
    if (!cardPath) return null
    const bundle = await cardStoryGraphs.readForCard(cardPath)
    if (!bundle) return null
    return initialStoryGraphState(bundle.graph)
  }

  async function applyPhasedMvuForNode({ chat, bundle, targetNodeId, state }) {
    const targetNode = storyGraphNode(bundle.graph, targetNodeId)
    if (!targetNode?.worldbook) {
      if (!state.initializedNodeIds.includes(targetNodeId)) state.initializedNodeIds.push(targetNodeId)
      return { variablesUpdated: false, addedPaths: [], nodeTitle: targetNode?.title || targetNodeId }
    }
    const doc = bundle.readWorldBookDocument(targetNode.worldbook)
    const extracted = extractInitVarFromWorldBook(doc)
    if (extracted.errors.length) {
      logger.warn?.(`dsh-tavern: 剧情图节点 ${targetNodeId} 的 [initvar] 解析失败，已跳过增量合入：`, extracted.errors.join('；'))
      return { variablesUpdated: false, addedPaths: [], nodeTitle: targetNode.title }
    }
    const alreadyInit = state.initializedNodeIds.includes(targetNodeId)
    if (!extracted.hasInitVar || (alreadyInit && !hasStageReset(extracted.raw))) {
      if (!alreadyInit) state.initializedNodeIds.push(targetNodeId)
      return { variablesUpdated: false, addedPaths: [], nodeTitle: targetNode.title }
    }

    let addedPaths = []
    let variablesUpdated = false
    try {
      await updateChat(chat.id, current => {
        const floor = latestMvuFloorIndex(current.messages)
        if (floor) {
          const prevVars = current.messages[floor.index].variables[floor.swipeId]
          const merged = mergePhasedMvuIntoVariables(prevVars, extracted.raw)
          if (!merged.changed) return undefined
          const next = structuredClone(current)
          next.messages[floor.index].variables[floor.swipeId] = merged.variables
          addedPaths = merged.addedPaths
          variablesUpdated = true
          return next
        }
        if (isOfficialMvuVariables(current.variables)) {
          const merged = mergePhasedMvuIntoVariables(current.variables, extracted.raw)
          if (!merged.changed) return undefined
          const next = structuredClone(current)
          next.variables = merged.variables
          addedPaths = merged.addedPaths
          variablesUpdated = true
          return next
        }
        return undefined
      }, { source: 'story-graph.phased-mvu' })
    } catch (err) {
      logger.warn?.(`dsh-tavern: 剧情图节点 ${targetNodeId} 分阶段 MVU 合入失败，已降级保持原变量：`, String(err?.message || err))
      return { variablesUpdated: false, addedPaths: [], nodeTitle: targetNode.title }
    }

    if (!alreadyInit) state.initializedNodeIds.push(targetNodeId)
    return { variablesUpdated, addedPaths, nodeTitle: targetNode.title }
  }

  async function evaluateBeforeTurn({ chat, cardPath, turn, previousStory, userText, signal }) {
    if (!cardPath) return null
    const bundle = await cardStoryGraphs.readForCard(cardPath)
    if (!bundle) return null

    const result = await evaluateStoryGraphTurn({
      graph: bundle.graph,
      state: chat.storyGraphState,
      previousStory,
      userText,
      turn,
      signal,
      callGateModel: req => callGateModel({ sessionId: chat.sessionId, ...req })
    })

    const nextState = result.state
    const deltas = []
    let variablesUpdated = false
    const foregroundPolicy = typeof mvuForegroundPolicyFor === 'function'
      ? await mvuForegroundPolicyFor(chat, chat.sessionId).catch(() => null)
      : null

    if (nextState.pendingDirectoryDelta?.addedPaths?.length) {
      deltas.push(formatVariableDirectoryDelta(nextState.pendingDirectoryDelta.nodeTitle, nextState.pendingDirectoryDelta.addedPaths, foregroundPolicy))
      nextState.pendingDirectoryDelta = null
    }

    if (result.switched) {
      const mvuRes = await applyPhasedMvuForNode({ chat, bundle, targetNodeId: result.toNodeId, state: nextState })
      variablesUpdated = mvuRes.variablesUpdated
      if (mvuRes.addedPaths.length) {
        deltas.push(formatVariableDirectoryDelta(mvuRes.nodeTitle, mvuRes.addedPaths, foregroundPolicy))
      }
    }

    return {
      storyGraphState: nextState,
      variableDirectoryDelta: deltas.filter(Boolean).join('\n\n'),
      variablesUpdated
    }
  }

  async function extraVariableLimits(_card, chat) {
    if (!chat?.cardPath) return []
    const bundle = await cardStoryGraphs.readForCard(chat.cardPath)
    if (!bundle) return []
    const state = ensureStoryGraphState(bundle.graph, chat.storyGraphState)
    return collectStoryGraphMvuLimits(bundle.graph, bundle.readWorldBookDocument, state.initializedNodeIds)
  }

  async function listGraphCards() {
    if (typeof listCardPaths !== 'function') return { cards: [] }
    const paths = await listCardPaths()
    const cards = []
    for (const cardPath of paths || []) {
      const bundle = await cardStoryGraphs.readForCard(cardPath).catch(() => null)
      if (!bundle) continue
      const cardName = typeof readCardName === 'function' ? await readCardName(cardPath).catch(() => '') : ''
      const stageBooks = bundle.graph.nodes.filter(n => Boolean(n.worldbook)).length
      cards.push({
        cardPath,
        cardName: cardName || bundle.graph.title || cardPath,
        title: bundle.graph.title || bundle.graph.id,
        nodeCount: bundle.graph.nodes.length,
        worldbookCount: (bundle.graph.globalWorldbooks?.length || 0) + stageBooks
      })
    }
    return { cards }
  }

  async function getCardGraph(cardPath) {
    if (!cardPath) return { storyGraph: null }
    const bundle = await cardStoryGraphs.readForCard(cardPath)
    if (!bundle) return { storyGraph: null }
    const cardName = typeof readCardName === 'function' ? await readCardName(cardPath).catch(() => '') : ''
    return { storyGraph: { cardPath, cardName: cardName || bundle.graph.title || cardPath, ...projectCardStoryGraphDetail(bundle) } }
  }

  async function getStatus(sessionId) {
    const chat = await chatForSession(sessionId)
    if (!chat?.cardPath) return { storyGraph: null }
    const bundle = await cardStoryGraphs.readForCard(chat.cardPath)
    if (!bundle) return { storyGraph: null }
    const status = projectStoryGraphStatus(bundle.graph, chat.storyGraphState)
    const detail = projectCardStoryGraphDetail(bundle)
    const activeNode = detail.nodes.find(n => n.id === status.currentNode?.id) || null
    const cardName = typeof readCardName === 'function' ? await readCardName(chat.cardPath).catch(() => '') : ''
    return {
      storyGraph: {
        cardPath: chat.cardPath,
        cardName: cardName || detail.title || chat.cardPath,
        ...status,
        gateGuidance: detail.gateGuidance,
        globalWorldbooks: detail.globalWorldbooks,
        activeWorldbook: activeNode?.worldbook || null,
        nodesDetail: detail.nodes
      }
    }
  }

  async function testGate(sessionId, userText) {
    const chat = await chatForSession(sessionId)
    if (!chat?.cardPath) throw new Error('找不到当前对话或人物卡')
    const bundle = await cardStoryGraphs.readForCard(chat.cardPath)
    if (!bundle) throw new Error('当前人物卡没有剧情图')
    const prevAssistant = [...(chat.messages || [])].reverse().find(m => m?.role === 'assistant' && m.placeholder !== true && String(m.text || '').trim() !== '')
    const previousStory = prevAssistant ? String(prevAssistant.text) : ''
    const turn = (Number(prevAssistant?.turn) || 0) + 1
    const result = await evaluateStoryGraphTurn({
      graph: bundle.graph,
      state: chat.storyGraphState,
      previousStory,
      userText: String(userText || ''),
      turn,
      callGateModel: req => callGateModel({ sessionId: chat.sessionId, ...req })
    })
    return {
      skipped: result.skipped,
      switched: result.switched,
      fromNodeId: result.fromNodeId,
      toNodeId: result.toNodeId,
      matches: result.state.lastGate?.matches || [],
      error: result.error || null
    }
  }

  async function switchNode(sessionId, nodeId) {
    const chat = await chatForSession(sessionId)
    if (!chat?.cardPath) throw new Error('找不到当前对话或人物卡')
    const bundle = await cardStoryGraphs.readForCard(chat.cardPath)
    if (!bundle) throw new Error('当前人物卡没有剧情图')
    const latestTurn = Number(chat.messages?.findLast(m => m?.role === 'assistant')?.turn) || 0
    const { state, switched, toNodeId } = manualSwitchStoryGraphNode({
      graph: bundle.graph,
      state: chat.storyGraphState,
      targetNodeId: nodeId,
      turn: latestTurn
    })
    if (switched) {
      const mvuRes = await applyPhasedMvuForNode({ chat, bundle, targetNodeId: toNodeId, state })
      if (mvuRes.addedPaths.length) {
        state.pendingDirectoryDelta = { nodeId: toNodeId, nodeTitle: mvuRes.nodeTitle, addedPaths: mvuRes.addedPaths }
      }
    }
    if (typeof updateChatHeader === 'function') {
      await updateChatHeader(chat.id, header => ({ ...header, storyGraphState: state }), { source: 'story-graph.manual-switch' })
    } else {
      await updateChat(chat.id, current => ({ ...structuredClone(current), storyGraphState: state }), { source: 'story-graph.manual-switch' })
    }
    return await getStatus(sessionId)
  }

  return Object.freeze({
    initializeForCard,
    evaluateBeforeTurn,
    extraVariableLimits,
    listGraphCards,
    getCardGraph,
    getStatus,
    testGate,
    switchNode
  })
}
