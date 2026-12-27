import { bm25Scores, buildBm25Index, tokenizeBigram } from './bm25.js'
import { activateWorldBook, estimateWorldBookTokens, historyScanDepth, worldbookScanMessages, worldBookSettings } from './worldbook-activation.js'
import { staticWorldbookContent } from './worldbook-entry-classification.js'
import { worldbookEntryTitle } from './worldbook-entry-title.js'
import { formatWorldbookTitleHints } from './worldbook-title-hints.js'
import { staticWorldbookVersion, virtualEntriesVersion } from './worldbook-virtual-state.js'
import { promptSection } from './prompt-section.js'
import { isUnloadedMessage } from './scoped-messages.js'
import { lorebookQueryAction } from './foreground-tools.js'
import { readLorebookReceipt } from './worldbook-files.js'
import { sessionScanState } from './session-events.js'
import { toolResultsOf } from './tool-result-message.js'
import { applyWorldbookRegex, hasWorldbookRegexScripts } from './tavern-regex-display.js'

export const MAX_ENTRIES = 5
const COOLDOWN_HISTORY_MIN_ROUNDS = 5
const STRATEGY_HISTORY_LIMIT = 20
const LOREBOOK_ACTIVATED_TAG_RE = /<(\s*\/?\s*lorebook_activated\b[^<>]*)>/gi

function neutralizeLorebookActivatedTags(text) {
  return str(text).replace(LOREBOOK_ACTIVATED_TAG_RE, '＜$1＞')
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function isHiddenRow(row) {
  return row?.tavernHidden === true || row?.is_hidden === true || row?.hidden === true
}

function parseJson(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return null }
}

export function recentCompletedWorldbookTurns(messages = []) {
  const turns = new Set()
  for (let i = messages.length - 1; i >= 0 && turns.size < COOLDOWN_HISTORY_MIN_ROUNDS; i--) {
    const row = messages[i]
    if (row?.role === 'assistant' && !row.placeholder && !row.greeting && !row.regenerationDiscarded && Number.isSafeInteger(row.turn)) turns.add(row.turn)
  }
  return turns
}

export const hasWorldbookCooldownHistory = messages => recentCompletedWorldbookTurns(messages).size >= COOLDOWN_HISTORY_MIN_ROUNDS

export function formatStaticWorldbookEntryText(title, body) {
  const safeTitle = neutralizeLorebookActivatedTags(str(title).slice(0, 120).replaceAll('】', '］'))
  const trimmedBody = neutralizeLorebookActivatedTags(str(body).trim())
  if (!trimmedBody) return ''
  return '【世界书 · ' + safeTitle + '】\n' + trimmedBody
}

function formatAutomaticEntry(entry, body) {
  const title = worldbookEntryTitle(entry).slice(0, 120).replaceAll('】', '］')
  if (!body.trim()) return null
  const text = formatStaticWorldbookEntryText(title, body)
  if (!text) return null
  return { title, text, cost: estimateWorldBookTokens(text) + 2 }
}

/**
 * 规范化持久化在 chat.messages[i].worldbookEntries 上的静态世界书召回记录。
 */
export function normalizeWorldbookHistoryEntries(value) {
  if (!Array.isArray(value) || value.length === 0) return []
  const result = []
  const seen = new Set()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const ref = str(raw.ref).trim()
    const text = str(raw.text).replace(/\r\n?/g, '\n').trim()
    if (!ref || !text || seen.has(ref)) continue
    seen.add(ref)
    const title = str(raw.title).trim()
    const version = str(raw.version).trim()
    const source = raw.source === 'lookup' ? 'lookup' : 'auto'
    const epoch = str(raw.epoch).trim()
    result.push({
      ref,
      ...(title ? { title } : {}),
      text,
      ...(version ? { version } : {}),
      source,
      ...(epoch ? { epoch } : {})
    })
  }
  return result
}

/**
 * 扫描当前权威未压缩消息流中已沉淀的静态世界书条目（跳过已压缩、已隐藏、占位与重生成废弃楼层）。
 * 返回 Map<ref, { ref, version, turn, source, epoch }>（同 ref 以最新楼层为准）。
 */
export function activeHistoryWorldbookEntries(chat, { epoch = '' } = {}) {
  const active = new Map()
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  if (messages.length === 0) return active

  let startIndex = 0
  const compaction = chat?.compaction?.version === 1 ? chat.compaction : null
  if (compaction) {
    const uid = str(compaction.throughMessageUid).trim()
    const throughTurn = Number.isSafeInteger(Number(compaction.throughTurn)) ? Number(compaction.throughTurn) : 0
    let cutIndex = -1
    if (uid) {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const row = messages[i]
        if (!row || isUnloadedMessage(row)) continue
        if (str(row.messageUid).trim() === uid) {
          cutIndex = i
          break
        }
      }
    }
    if (cutIndex < 0 && throughTurn > 0) {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const row = messages[i]
        if (!row || isUnloadedMessage(row) || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
        if (row.role === 'assistant' && !row.greeting && Number(row.turn) <= throughTurn) {
          cutIndex = i
          break
        }
      }
    }
    if (cutIndex >= 0) startIndex = cutIndex + 1
  }

  const excludedIndices = new Set()
  if (chat?.regenInProgress === true && chat.regenRecovery && typeof chat.regenRecovery === 'object' && chat.regenRecovery.unansweredTail !== true) {
    const targetUid = str(chat.regenRecovery.targetMessageUid).trim()
    let targetIdx = targetUid
      ? messages.findIndex(row => row && !isUnloadedMessage(row) && str(row.messageUid).trim() === targetUid)
      : -1
    if (targetIdx < 0) {
      targetIdx = messages.findLastIndex(row => row && !isUnloadedMessage(row) && row.regenerationDiscarded === true)
    }
    if (targetIdx >= 0) excludedIndices.add(targetIdx)
  }

  const compactedThroughTurn = compaction && Number.isSafeInteger(Number(compaction.throughTurn))
    ? Number(compaction.throughTurn)
    : 0
  const currentEpoch = str(epoch).trim()

  for (let i = startIndex; i < messages.length; i += 1) {
    if (excludedIndices.has(i)) continue
    const row = messages[i]
    if (!row || isUnloadedMessage(row) || isHiddenRow(row) || row.placeholder === true || row.regenerationDiscarded === true) continue
    if (row.role !== 'assistant' || row.greeting === true) continue
    const rowTurn = Number.isSafeInteger(Number(row.turn)) ? Number(row.turn) : 0
    if (compactedThroughTurn > 0 && rowTurn > 0 && rowTurn <= compactedThroughTurn) continue
    const entries = normalizeWorldbookHistoryEntries(row.worldbookEntries)
    for (const item of entries) {
      if (currentEpoch && (item.epoch || '') !== currentEpoch) continue
      active.set(item.ref, {
        ref: item.ref,
        version: item.version || '',
        turn: rowTurn,
        source: item.source,
        epoch: item.epoch || ''
      })
    }
  }
  return active
}

/**
 * 合并本轮新触发的静态世界书自动注入条目与本轮 query_lorebook 读出条目，去重并跳过已在未压缩历史中的同版本条目。
 */
export function mergeWorldbookHistoryEntries(autoEntries = [], readEntries = [], existingActive = null) {
  const merged = []
  const seen = new Set()
  const add = list => {
    for (const item of normalizeWorldbookHistoryEntries(list)) {
      if (seen.has(item.ref)) continue
      const prior = existingActive instanceof Map ? existingActive.get(item.ref) : null
      if (prior && item.version && prior.version === item.version) continue
      seen.add(item.ref)
      merged.push(item)
    }
  }
  add(autoEntries)
  add(readEntries)
  return merged
}

/**
 * 将 chat.messages[i].worldbookEntries 确定性渲染为历史投影只读参考块。
 */
export function formatWorldbookHistoryBlock(entries) {
  const normalized = normalizeWorldbookHistoryEntries(entries)
  if (normalized.length === 0) return ''
  const body = neutralizeLorebookActivatedTags(normalized.map(item => item.text).join('\n\n'))
  return promptSection('lorebook_activated', body)
}

/**
 * 从原生 session 当轮事件中提取本轮 query_lorebook / read_lorebook / read 成功读出的静态世界书条目。
 */
export function extractTurnWorldbookReadEntries(session, turn, resolveLookup, { epoch = '' } = {}) {
  const turnNumber = Number(turn)
  if (!session || !Number.isSafeInteger(turnNumber) || turnNumber <= 0 || typeof resolveLookup !== 'function') return []
  const turnEvents = sessionScanState(session).toolCallsByTurn.get(turnNumber)
  if (!Array.isArray(turnEvents) || turnEvents.length === 0) return []

  const calls = new Map()
  for (const event of turnEvents) {
    if (event?.type !== 'tool/call') continue
    const data = event.data
    if (!data) continue
    const callId = str(data.callId).trim()
    const name = str(data.name).trim()
    if (!callId || !name || calls.has(callId)) continue
    calls.set(callId, { name, arguments: data.arguments })
  }
  if (calls.size === 0) return []

  const collected = []
  const seenRefs = new Set()
  const currentEpoch = str(epoch).trim()
  for (const event of turnEvents) {
    if (event?.type !== 'tool/result') continue
    const data = event.data
    if (!data || data.error) continue
    for (const result of toolResultsOf(data.message)) {
      if (result.isError) continue
      const call = calls.get(str(result.toolCallId).trim())
      if (!call) continue
      const args = parseJson(call.arguments)
      const action = lorebookQueryAction(call.name, args)
      if (call.name !== 'read' && action !== 'read') continue
      const body = (Array.isArray(result.content) ? result.content : [])
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text)
        .join('\n')
      if (!body.trim()) continue
      let resolved = null
      if (call.name === 'read') {
        resolved = resolveLookup({ path: args?.file_path })
      } else {
        const receipt = readLorebookReceipt(body, data.meta)
        if (receipt?.id) resolved = resolveLookup({ id: receipt.id })
      }
      if (!resolved || !resolved.ref || !resolved.text || seenRefs.has(resolved.ref)) continue
      seenRefs.add(resolved.ref)
      collected.push({
        ...resolved,
        source: 'lookup',
        ...(currentEpoch ? { epoch: currentEpoch } : {})
      })
    }
  }

  return normalizeWorldbookHistoryEntries(collected)
}

/** Admit ordered static entries from the built-in ranker or the selected plugin. */
export function createWorldbookAutoInjection() {
  const corpora = new Map()
  function indexFor(entries) {
    const version = virtualEntriesVersion(entries)
    const cached = corpora.get(version)
    if (cached) return cached
    const index = buildBm25Index(entries.map(entry =>
      [worldbookEntryTitle(entry), ...(entry.primaryKeys || []), ...(entry.secondaryKeys || []), staticWorldbookContent(entry.content)].join('\n')))
    corpora.set(version, index)
    if (corpora.size > 2) corpora.delete(corpora.keys().next().value)
    return index
  }
  function rankBuiltIn(input, entries, docs, isCoolingDown) {
    const matched = activateWorldBook({ ...input, entries, isCoolingDown, ignoreBudget: true })
    const docIndexes = new Map(docs.map((entry, index) => [entry.ref, index]))
    const query = matched.entries.length > 1
      ? [...worldbookScanMessages(input).slice(0, historyScanDepth(input.worldBook)).map(row => row.text), input.scanText].join('\n')
      : ''
    const scores = query ? bm25Scores(new Set(tokenizeBigram(query)), indexFor(docs), new Set(matched.entries.map(entry => docIndexes.get(entry.ref)))) : []
    // Stable sort keeps the author's activation priority on ties.
    const ranked = matched.entries.map(entry => ({ entry: docs[docIndexes.get(entry.ref)], score: scores[docIndexes.get(entry.ref)] || 0 }))
      .sort((a, b) => b.score - a.score)
    return { ranked, diagnostics: matched.diagnostics, scanSources: matched.scanSources }
  }

  return async function project(input, { entries, original, currentTurn, epoch = '', strategy, historyActiveEntries = null }) {
    const docs = entries.map(entry => original.get(entry.ref) || entry)
    const byRef = new Map()
    const bodies = new Map()
    const regexOptions = hasWorldbookRegexScripts(input.regexScripts)
      ? { regexScripts: input.regexScripts, depth: 0, charName: input.charName ?? input.chat?.cardName,
        userName: input.userName, macroState: input.macroState ?? input.chat?.macroState }
      : null
    for (const doc of docs) byRef.set(doc.ref, doc)
    // Large books normally match a handful of entries. Only filter bodies
    // considered for delivery, or whose previously delivered version matters.
    function bodyOf(doc) {
      if (bodies.has(doc.ref)) return bodies.get(doc.ref)
      const raw = staticWorldbookContent(doc.content)
      const body = regexOptions ? applyWorldbookRegex(raw, regexOptions) : raw
      bodies.set(doc.ref, body)
      return body
    }
    const tokenBudget = worldBookSettings(input.worldBook).tokenBudget
    const currentEpoch = str(epoch).trim()

    // 1. 冷却仅防重复注入：检查当前未压缩权威消息流中已沉淀的静态世界书条目（版本须一致）。
    //    条目经上下文压缩退役、回退/重生成、隐藏/删除、停用或内容版本变化时，冷却自动解除。
    const historyActive = new Set()
    const fromHistory = historyActiveEntries instanceof Map
      ? historyActiveEntries
      : activeHistoryWorldbookEntries(input.chat, { epoch: currentEpoch })
    for (const [ref, item] of fromHistory) {
      const doc = byRef.get(ref)
      if (!doc) continue
      if (item.version && item.version !== staticWorldbookVersion(doc, bodyOf(doc))) continue
      historyActive.add(ref)
    }

    // 兼容未落盘 worldbookEntries 的老存档/调用方：若传入了未压缩窗口内的 recentlyReadRefs，同样防重复注入。
    const compactedThrough = input.chat?.compaction?.version === 1 && Number.isSafeInteger(Number(input.chat.compaction.throughTurn))
      ? Number(input.chat.compaction.throughTurn)
      : 0
    if (input.recentLookupTurns && typeof input.recentLookupTurns === 'object') {
      for (const [ref, rawTurn] of Object.entries(input.recentLookupTurns)) {
        const readTurn = Number(rawTurn)
        if (!byRef.has(ref) || !Number.isSafeInteger(readTurn) || readTurn <= 0 || readTurn >= currentTurn) continue
        if (compactedThrough > 0 && readTurn <= compactedThrough) continue
        historyActive.add(ref)
      }
    } else if (Array.isArray(input.recentlyReadRefs)) {
      for (const ref of input.recentlyReadRefs) {
        if (byRef.has(ref)) historyActive.add(ref)
      }
    }

    const isCoolingDown = entry => historyActive.has(entry.ref)
    let pluginRefs = null
    if (strategy) {
      const history = worldbookScanMessages({ ...input, userTextInHistory: true })
        .slice(0, STRATEGY_HISTORY_LIMIT).reverse().map(({ role, text, turn }) => ({ role, text, turn }))
      pluginRefs = await strategy.select({ history, scanText: input.scanText, entries: entries.map(entry => ({
        ...entry, content: bodyOf(byRef.get(entry.ref)), coolingDown: isCoolingDown(entry)
      })) })
    }
    let ranked, diagnostics = [], scanSources = []
    if (pluginRefs === null) {
      ({ ranked, diagnostics, scanSources } = rankBuiltIn(input, entries, docs, isCoolingDown))
    } else {
      ranked = pluginRefs.map(ref => byRef.get(ref)).filter(entry => entry && !isCoolingDown(entry)).map(entry => ({ entry }))
    }

    // 2. 本轮新命中自动注入（受条数上限与 tokenBudget 约束）；
    //    本轮提交后将沉入 chat.messages[i].worldbookEntries，随历史前缀保留直至压缩退役。
    const selected = [], selectedRefs = new Set()
    const maxEntries = pluginRefs === null ? MAX_ENTRIES : strategy.maxEntries ?? MAX_ENTRIES
    let remainingBudget = tokenBudget
    for (const { entry, score } of ranked) {
      if (selected.length >= maxEntries) break
      const body = bodyOf(entry)
      const formatted = formatAutomaticEntry(entry, body)
      if (!formatted || formatted.cost > remainingBudget) continue
      remainingBudget -= formatted.cost
      selectedRefs.add(entry.ref)
      selected.push({
        ref: entry.ref,
        title: formatted.title,
        text: formatted.text,
        version: staticWorldbookVersion(entry, body),
        score,
        location: 'foreground',
        source: 'auto',
        ...(currentEpoch ? { epoch: currentEpoch } : {})
      })
    }

    // 3. 标题提示仅隐藏本轮新送达或已在未压缩消息流中的条目。
    const visibleRefs = new Set([...selectedRefs, ...historyActive])
    const titleHints = formatWorldbookTitleHints(ranked.map(item => item.entry)
      .filter(entry => !visibleRefs.has(entry.ref) && bodyOf(entry).trim()))
    return {
      selected,
      retained: [],
      titleHints,
      diagnostics,
      scanSources,
      strategy: pluginRefs === null ? 'native-skills' : strategy.id,
      state: { epoch: currentEpoch, entries: {} }
    }
  }
}
