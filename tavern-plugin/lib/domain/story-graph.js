import path from 'node:path'

export const STORY_GRAPH_SCHEMA_VERSION = 1
export const STORY_GRAPH_MAX_NEXT = 5
export const STORY_GRAPH_MAX_NODES = 1000
export const STORY_GRAPH_MAX_CONDITIONS_PER_NODE = 20
export const STORY_GRAPH_ASSET_PREFIX = 'assets/x_dsh_story_graph/'

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const TOP_KEYS = new Set(['schemaVersion', 'id', 'title', 'entryNodeId', 'globalWorldbooks', 'gateGuidance', 'nodes'])
const NODE_KEYS = new Set(['id', 'title', 'worldbook', 'entry', 'next'])
const ENTRY_KEYS = new Set(['mode', 'conditions'])
const CONDITION_KEYS = new Set(['id', 'text'])

function graphError(message, code = 'TAVERN_STORY_GRAPH_INVALID') {
  return Object.assign(new Error(message), { code })
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function assertAllowedKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw graphError(`${label} 包含不支持的字段：${key}`)
  }
}

export function normalizeStoryGraphWorldbookPath(rawPath, label) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) throw graphError(`${label} 世界书路径不能为空`)
  const replaced = rawPath.replace(/\\/g, '/').trim()
  if (replaced.startsWith('/') || /^[a-zA-Z]:/.test(replaced)) throw graphError(`${label} 世界书路径必须为相对路径：${rawPath}`)
  const normalized = path.posix.normalize(replaced)
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw graphError(`${label} 世界书路径不合法：${rawPath}`)
  }
  if (!/\.json$/i.test(normalized)) throw graphError(`${label} 世界书路径必须以 .json 结尾：${rawPath}`)
  return normalized
}

/**
 * Parse and strictly validate a Story Graph v1 definition.
 * Optionally validates every referenced worldbook via `validateWorldBook(relPath)`.
 */
export function parseAndValidateStoryGraph(raw, { validateWorldBook } = {}) {
  if (!isPlainObject(raw)) throw graphError('剧情图 graph.json 必须是 JSON 对象')
  assertAllowedKeys(raw, TOP_KEYS, '剧情图顶层')

  if (raw.schemaVersion !== STORY_GRAPH_SCHEMA_VERSION) {
    throw graphError(`不支持的剧情图版本：${raw.schemaVersion}（当前支持 schemaVersion: ${STORY_GRAPH_SCHEMA_VERSION}）`)
  }
  const id = str(raw.id).trim()
  if (!ID_PATTERN.test(id)) throw graphError(`剧情图 id 不合法：${raw.id}`)
  const title = str(raw.title).trim()
  if (!title || [...title].length > 120) throw graphError('剧情图 title 长度需在 1–120 字符之间')
  const entryNodeId = str(raw.entryNodeId).trim()
  if (!ID_PATTERN.test(entryNodeId)) throw graphError(`剧情图 entryNodeId 不合法：${raw.entryNodeId}`)

  let globalWorldbooks = []
  if (raw.globalWorldbooks !== undefined) {
    if (!Array.isArray(raw.globalWorldbooks)) throw graphError('剧情图 globalWorldbooks 必须是数组')
    const seenGlobals = new Set()
    globalWorldbooks = raw.globalWorldbooks.map((item, idx) => {
      const normalized = normalizeStoryGraphWorldbookPath(item, `globalWorldbooks[${idx}]`)
      if (seenGlobals.has(normalized)) throw graphError(`globalWorldbooks 存在重复世界书：${normalized}`)
      seenGlobals.add(normalized)
      return normalized
    })
  }

  let gateGuidance = ''
  if (raw.gateGuidance !== undefined) {
    if (typeof raw.gateGuidance !== 'string') throw graphError('剧情图 gateGuidance 必须是字符串')
    gateGuidance = raw.gateGuidance.trim()
    if ([...gateGuidance].length > 1000) throw graphError('剧情图 gateGuidance 不能超过 1000 字符')
  }

  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) throw graphError('剧情图至少需要 1 个节点')
  if (raw.nodes.length > STORY_GRAPH_MAX_NODES) throw graphError(`剧情图节点数量超过上限 ${STORY_GRAPH_MAX_NODES}`)

  const nodes = []
  const nodeMap = new Map()
  for (let i = 0; i < raw.nodes.length; i++) {
    const item = raw.nodes[i]
    const label = `nodes[${i}]`
    if (!isPlainObject(item)) throw graphError(`${label} 必须是对象`)
    assertAllowedKeys(item, NODE_KEYS, label)

    const nodeId = str(item.id).trim()
    if (!ID_PATTERN.test(nodeId)) throw graphError(`${label}.id 不合法：${item.id}`)
    if (nodeMap.has(nodeId)) throw graphError(`剧情图存在重复节点 id：${nodeId}`)

    const nodeTitle = str(item.title).trim()
    if (!nodeTitle || [...nodeTitle].length > 80) throw graphError(`节点 ${nodeId} 的 title 长度需在 1–80 字符之间`)

    let worldbook = null
    if (item.worldbook !== undefined && item.worldbook !== null && item.worldbook !== '') {
      worldbook = normalizeStoryGraphWorldbookPath(item.worldbook, `节点 ${nodeId}`)
    }

    if (!isPlainObject(item.entry)) throw graphError(`节点 ${nodeId} 缺少合法的 entry 定义`)
    assertAllowedKeys(item.entry, ENTRY_KEYS, `节点 ${nodeId}.entry`)
    const mode = item.entry.mode
    if (mode !== 'all' && mode !== 'any') throw graphError(`节点 ${nodeId}.entry.mode 必须是 "all" 或 "any"`)
    if (!Array.isArray(item.entry.conditions)) throw graphError(`节点 ${nodeId}.entry.conditions 必须是数组`)
    if (item.entry.conditions.length > STORY_GRAPH_MAX_CONDITIONS_PER_NODE) {
      throw graphError(`节点 ${nodeId} 的准入条件数量不能超过 ${STORY_GRAPH_MAX_CONDITIONS_PER_NODE} 条`)
    }
    if (nodeId !== entryNodeId && item.entry.conditions.length === 0) {
      throw graphError(`非入口节点 ${nodeId} 必须至少有 1 条准入条件`)
    }
    const seenCondIds = new Set()
    const conditions = item.entry.conditions.map((cond, cIdx) => {
      const cLabel = `节点 ${nodeId}.entry.conditions[${cIdx}]`
      if (!isPlainObject(cond)) throw graphError(`${cLabel} 必须是对象`)
      assertAllowedKeys(cond, CONDITION_KEYS, cLabel)
      const cId = str(cond.id).trim()
      if (!ID_PATTERN.test(cId)) throw graphError(`${cLabel}.id 不合法：${cond.id}`)
      if (seenCondIds.has(cId)) throw graphError(`节点 ${nodeId} 存在重复准入条件 id：${cId}`)
      seenCondIds.add(cId)
      const cText = str(cond.text).trim()
      if (!cText || [...cText].length > 300) throw graphError(`${cLabel}.text 长度需在 1–300 字符之间`)
      return { id: cId, text: cText }
    })

    if (!Array.isArray(item.next)) throw graphError(`节点 ${nodeId}.next 必须是数组`)
    if (item.next.length > STORY_GRAPH_MAX_NEXT) {
      throw graphError(`节点 ${nodeId} 的后继数量（${item.next.length}）超过硬限制 ${STORY_GRAPH_MAX_NEXT}，请拆分为中间节点`)
    }
    const seenNext = new Set()
    const next = item.next.map((targetId, nIdx) => {
      const tid = str(targetId).trim()
      if (!ID_PATTERN.test(tid)) throw graphError(`节点 ${nodeId}.next[${nIdx}] 不合法：${targetId}`)
      if (tid === nodeId) throw graphError(`节点 ${nodeId}.next 不能直接指向自身`)
      if (seenNext.has(tid)) throw graphError(`节点 ${nodeId}.next 存在重复目标：${tid}`)
      seenNext.add(tid)
      return tid
    })

    const normalizedNode = { id: nodeId, title: nodeTitle, worldbook, entry: { mode, conditions }, next }
    nodes.push(normalizedNode)
    nodeMap.set(nodeId, normalizedNode)
  }

  if (!nodeMap.has(entryNodeId)) throw graphError(`剧情图 entryNodeId 指向不存在的节点：${entryNodeId}`)
  for (const node of nodes) {
    for (const targetId of node.next) {
      if (!nodeMap.has(targetId)) throw graphError(`节点 ${node.id}.next 引用了不存在的节点：${targetId}`)
    }
  }

  const warnings = []
  const reachable = new Set()
  const queue = [entryNodeId]
  while (queue.length) {
    const current = queue.shift()
    if (reachable.has(current)) continue
    reachable.add(current)
    for (const nxt of nodeMap.get(current).next) {
      if (!reachable.has(nxt)) queue.push(nxt)
    }
  }
  for (const node of nodes) {
    if (!reachable.has(node.id)) warnings.push(`节点 ${node.id}（${node.title}）从入口不可达`)
  }

  const graph = { schemaVersion: STORY_GRAPH_SCHEMA_VERSION, id, title, entryNodeId, globalWorldbooks, gateGuidance, nodes }

  if (typeof validateWorldBook === 'function') {
    const checked = new Set()
    for (const relPath of globalWorldbooks) {
      if (!checked.has(relPath)) { checked.add(relPath); validateWorldBook(relPath, '全局世界书') }
    }
    for (const node of nodes) {
      if (node.worldbook && !checked.has(node.worldbook)) {
        checked.add(node.worldbook)
        validateWorldBook(node.worldbook, `节点 ${node.id} 世界书`)
      }
    }
  }

  return { graph, warnings }
}

export function storyGraphNode(graph, nodeId) {
  return graph?.nodes?.find(node => node.id === nodeId) || null
}

export function initialStoryGraphState(graph) {
  return {
    graphId: graph.id,
    currentNodeId: graph.entryNodeId,
    satisfiedConditions: {},
    visitedNodeIds: [graph.entryNodeId],
    initializedNodeIds: [graph.entryNodeId],
    transitions: [],
    pendingDirectoryDelta: null,
    lastGate: null
  }
}

export function ensureStoryGraphState(graph, state) {
  if (isPlainObject(state) && state.graphId === graph.id && storyGraphNode(graph, state.currentNodeId)) {
    return {
      graphId: graph.id,
      currentNodeId: state.currentNodeId,
      satisfiedConditions: isPlainObject(state.satisfiedConditions) ? structuredClone(state.satisfiedConditions) : {},
      visitedNodeIds: Array.isArray(state.visitedNodeIds) && state.visitedNodeIds.length
        ? [...new Set(state.visitedNodeIds.filter(id => storyGraphNode(graph, id)))]
        : [state.currentNodeId],
      initializedNodeIds: Array.isArray(state.initializedNodeIds) && state.initializedNodeIds.length
        ? [...new Set(state.initializedNodeIds.filter(id => storyGraphNode(graph, id)))]
        : [graph.entryNodeId],
      transitions: Array.isArray(state.transitions) ? structuredClone(state.transitions) : [],
      pendingDirectoryDelta: state.pendingDirectoryDelta ? structuredClone(state.pendingDirectoryDelta) : null,
      lastGate: state.lastGate ? structuredClone(state.lastGate) : null
    }
  }
  return initialStoryGraphState(graph)
}

export function pendingGateCandidates(graph, state) {
  const current = storyGraphNode(graph, state?.currentNodeId)
  if (!current || !current.next.length) return []
  const satisfied = isPlainObject(state?.satisfiedConditions) ? state.satisfiedConditions : {}
  return current.next.map(targetId => {
    const node = storyGraphNode(graph, targetId)
    if (!node) return null
    const done = new Set(Array.isArray(satisfied[targetId]) ? satisfied[targetId] : [])
    const pendingConditions = node.entry.conditions.filter(cond => !done.has(cond.id))
    return { nodeId: node.id, title: node.title, mode: node.entry.mode, pendingConditions }
  }).filter(Boolean)
}

export function buildGatePrompt({ graph, currentNode, candidates, previousStory, userText }) {
  const systemLines = [
    '你是剧情图门控判定器（Gate Agent）。你的唯一职责是对照最新剧情事实，判断候选后续阶段的未达成准入条件中，有哪些条件已经明确成立。',
    '严格规则：',
    '1. 必须以「上一轮正文」与「玩家本轮新消息」中明确发生的行动、对话或确定事实为准，禁止凭空推测或提前抢跑。',
    '2. 只能输出本次提供的候选清单里存在的 nodeId 和 conditionId，绝对不能编造新 ID。',
    '3. 每条成立的条件必须附上简短的原文/事实依据（evidence）；没有明确成立的条件时返回空数组 {"matches":[]}。',
    '4. 只输出严格 JSON 对象，不要输出任何额外解释、前缀或 Markdown 以外的文字。'
  ]
  if (graph.gateGuidance) systemLines.push('', '作者判定补充规则：', graph.gateGuidance)

  const candidateText = candidates.map(c => {
    const lines = c.pendingConditions.map(cond => `  - [${cond.id}] ${cond.text}`).join('\n')
    return `节点 ${c.nodeId}（${c.title}，准入模式：${c.mode === 'all' ? '全部满足' : '任一满足'}）:\n${lines || '  （无待判定条件）'}`
  }).join('\n\n')

  const userLines = [
    `当前阶段：${currentNode.id}（${currentNode.title}）`,
    '',
    '【上一轮正文 / 开场白】',
    str(previousStory).trim() || '（无）',
    '',
    '【玩家本轮新消息】',
    str(userText).trim() || '（无）',
    '',
    '【待判定的候选后继节点准入条件】',
    candidateText,
    '',
    '请仅返回如下 JSON 格式：',
    '{"matches":[{"nodeId":"...","conditionId":"...","evidence":"简短事实依据"}]}'
  ]
  return { system: systemLines.join('\n'), user: userLines.join('\n') }
}

export function parseGateResponse(rawText, candidates) {
  const allowed = new Map()
  for (const cand of candidates || []) {
    allowed.set(cand.nodeId, new Set((cand.pendingConditions || []).map(c => c.id)))
  }
  const text = str(rawText).trim()
  if (!text) return { matches: [], error: 'empty-response' }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const candidateJson = fenced ? fenced[1].trim() : text
  const firstBrace = candidateJson.indexOf('{')
  const lastBrace = candidateJson.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) return { matches: [], error: 'invalid-json' }
  let parsed
  try { parsed = JSON.parse(candidateJson.slice(firstBrace, lastBrace + 1)) }
  catch { return { matches: [], error: 'invalid-json' } }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.matches)) return { matches: [], error: 'invalid-shape' }

  const seen = new Set()
  const matches = []
  for (const row of parsed.matches) {
    if (!isPlainObject(row)) continue
    const nodeId = str(row.nodeId).trim()
    const conditionId = str(row.conditionId).trim()
    const evidence = str(row.evidence).trim()
    if (!evidence) continue
    if (!allowed.get(nodeId)?.has(conditionId)) continue
    const key = nodeId + '\0' + conditionId
    if (seen.has(key)) continue
    seen.add(key)
    matches.push({ nodeId, conditionId, evidence: evidence.slice(0, 300) })
  }
  return { matches, error: null }
}

function nodeEntrySatisfied(node, satisfiedIds) {
  if (!node.entry.conditions.length) return true
  const done = new Set(satisfiedIds || [])
  return node.entry.mode === 'all'
    ? node.entry.conditions.every(c => done.has(c.id))
    : node.entry.conditions.some(c => done.has(c.id))
}

/**
 * Pure deterministic state transition after gate matches are parsed.
 * Enforces priority by `currentNode.next` order and single-hop per turn.
 */
export function applyGateDecision({ graph, state, matches, turn = 0, now = () => new Date().toISOString(), error = null }) {
  const nextState = ensureStoryGraphState(graph, state)
  const current = storyGraphNode(graph, nextState.currentNodeId)
  const validNext = new Set(current?.next || [])
  const evidenceMap = new Map()

  for (const item of matches || []) {
    if (!validNext.has(item.nodeId)) continue
    const targetNode = storyGraphNode(graph, item.nodeId)
    if (!targetNode?.entry.conditions.some(c => c.id === item.conditionId)) continue
    const list = Array.isArray(nextState.satisfiedConditions[item.nodeId]) ? [...nextState.satisfiedConditions[item.nodeId]] : []
    if (!list.includes(item.conditionId)) list.push(item.conditionId)
    nextState.satisfiedConditions[item.nodeId] = list
    const bucket = evidenceMap.get(item.nodeId) || []
    bucket.push({ conditionId: item.conditionId, evidence: item.evidence })
    evidenceMap.set(item.nodeId, bucket)
  }

  let switchedTo = null
  for (const targetId of current?.next || []) {
    const targetNode = storyGraphNode(graph, targetId)
    if (!targetNode) continue
    if (nodeEntrySatisfied(targetNode, nextState.satisfiedConditions[targetId])) {
      switchedTo = targetNode
      break
    }
  }

  const at = typeof now === 'function' ? now() : new Date().toISOString()
  nextState.lastGate = {
    turn: Number(turn) || 0,
    at,
    fromNodeId: nextState.currentNodeId,
    toNodeId: switchedTo ? switchedTo.id : nextState.currentNodeId,
    switched: Boolean(switchedTo),
    matches: (matches || []).map(({ nodeId, conditionId, evidence }) => ({ nodeId, conditionId, evidence })),
    ...(error ? { error } : {})
  }

  if (!switchedTo) {
    return { state: nextState, switched: false, fromNodeId: nextState.currentNodeId, toNodeId: nextState.currentNodeId, matchedConditions: [] }
  }

  const fromNodeId = nextState.currentNodeId
  const matchedConditions = evidenceMap.get(switchedTo.id) || []
  nextState.currentNodeId = switchedTo.id
  // Reset target node's satisfied conditions upon entry so loops require fresh satisfaction on revisit.
  delete nextState.satisfiedConditions[switchedTo.id]
  if (!nextState.visitedNodeIds.includes(switchedTo.id)) nextState.visitedNodeIds.push(switchedTo.id)
  nextState.transitions.push({
    turn: Number(turn) || 0,
    fromNodeId,
    toNodeId: switchedTo.id,
    matchedConditions,
    at
  })
  return { state: nextState, switched: true, fromNodeId, toNodeId: switchedTo.id, matchedConditions }
}

/**
 * Evaluate the Story Graph gate before a new foreground turn.
 * Never throws: any model/network/parse error degrades cleanly to staying in the current node.
 */
export async function evaluateStoryGraphTurn({ graph, state, previousStory, userText, turn = 0, callGateModel, signal, now }) {
  const normalized = ensureStoryGraphState(graph, state)
  const currentNode = storyGraphNode(graph, normalized.currentNodeId)
  const candidates = pendingGateCandidates(graph, normalized)
  if (!currentNode || candidates.length === 0) {
    return { state: normalized, switched: false, skipped: true, fromNodeId: normalized.currentNodeId, toNodeId: normalized.currentNodeId, matchedConditions: [], error: null }
  }

  // If a candidate already has all conditions satisfied (e.g. from prior turn state), switch without LLM call.
  const anyNeedsLlm = candidates.some(c => c.pendingConditions.length > 0)
  if (!anyNeedsLlm) {
    return { ...applyGateDecision({ graph, state: normalized, matches: [], turn, now }), skipped: false, error: null }
  }

  const prompt = buildGatePrompt({ graph, currentNode, candidates, previousStory, userText })
  let rawText = ''
  try {
    const response = await callGateModel({ system: prompt.system, user: prompt.user, signal })
    rawText = typeof response === 'string' ? response : str(response?.text)
  } catch (err) {
    const errorMsg = str(err?.message || err) || 'gate-model-failed'
    const degraded = applyGateDecision({ graph, state: normalized, matches: [], turn, now, error: errorMsg })
    return { ...degraded, skipped: false, error: errorMsg }
  }

  const parsed = parseGateResponse(rawText, candidates)
  const applied = applyGateDecision({ graph, state: normalized, matches: parsed.matches, turn, now, error: parsed.error })
  return { ...applied, skipped: false, error: parsed.error }
}

export function manualSwitchStoryGraphNode({ graph, state, targetNodeId, turn = 0, now = () => new Date().toISOString() }) {
  const normalized = ensureStoryGraphState(graph, state)
  const target = storyGraphNode(graph, targetNodeId)
  if (!target) throw graphError(`目标剧情节点不存在：${targetNodeId}`)
  const fromNodeId = normalized.currentNodeId
  if (fromNodeId === target.id) return { state: normalized, switched: false, fromNodeId, toNodeId: target.id }
  const at = typeof now === 'function' ? now() : new Date().toISOString()
  normalized.currentNodeId = target.id
  delete normalized.satisfiedConditions[target.id]
  if (!normalized.visitedNodeIds.includes(target.id)) normalized.visitedNodeIds.push(target.id)
  normalized.transitions.push({
    turn: Number(turn) || 0,
    fromNodeId,
    toNodeId: target.id,
    matchedConditions: [{ conditionId: 'manual', evidence: '手动切换阶段' }],
    at
  })
  return { state: normalized, switched: true, fromNodeId, toNodeId: target.id }
}

export function projectStoryGraphStatus(graph, state) {
  if (!graph) return null
  const normalized = ensureStoryGraphState(graph, state)
  const current = storyGraphNode(graph, normalized.currentNodeId)
  const satisfied = normalized.satisfiedConditions || {}
  return {
    graphId: graph.id,
    title: graph.title,
    currentNode: current ? { id: current.id, title: current.title, isTerminal: current.next.length === 0 } : null,
    visitedNodes: normalized.visitedNodeIds.map(id => {
      const node = storyGraphNode(graph, id)
      return { id, title: node?.title || id }
    }),
    allNodes: graph.nodes.map(n => ({ id: n.id, title: n.title, isEntry: n.id === graph.entryNodeId, next: [...n.next] })),
    nextCandidates: (current?.next || []).map(targetId => {
      const node = storyGraphNode(graph, targetId)
      if (!node) return null
      const done = new Set(Array.isArray(satisfied[targetId]) ? satisfied[targetId] : [])
      return {
        nodeId: node.id,
        title: node.title,
        mode: node.entry.mode,
        conditions: node.entry.conditions.map(c => ({ id: c.id, text: c.text, satisfied: done.has(c.id) }))
      }
    }).filter(Boolean),
    transitions: normalized.transitions.slice(-20),
    lastGate: normalized.lastGate
  }
}
