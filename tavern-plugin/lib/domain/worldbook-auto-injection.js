import { bm25Scores, buildBm25Index, tokenizeBigram } from './bm25.js'
import { activateWorldBook, estimateWorldBookTokens, historyScanDepth, worldbookScanMessages, worldBookSettings } from './worldbook-activation.js'
import { staticWorldbookContent } from './worldbook-entry-classification.js'
import { worldbookEntryTitle } from './worldbook-entry-title.js'
import { formatWorldbookTitleHints } from './worldbook-title-hints.js'
import { virtualEntriesVersion, virtualEntryVersion } from './worldbook-virtual-state.js'

const MAX_ENTRIES = 5
export const WORKING_SET_TTL_ROUNDS = 5
export const WORKING_SET_MAX_ENTRIES = 8
export const WORKING_SET_BUDGET_MULTIPLIER = 1.5
const COOLDOWN_ROUNDS = WORKING_SET_TTL_ROUNDS
const STRATEGY_HISTORY_LIMIT = 20

export function recentCompletedWorldbookTurns(messages = []) {
  const turns = new Set()
  for (let i = messages.length - 1; i >= 0 && turns.size < COOLDOWN_ROUNDS; i--) {
    const row = messages[i]
    if (row?.role === 'assistant' && !row.placeholder && !row.greeting && !row.regenerationDiscarded && Number.isSafeInteger(row.turn)) turns.add(row.turn)
  }
  return turns
}

export const hasWorldbookCooldownHistory = messages => recentCompletedWorldbookTurns(messages).size >= COOLDOWN_ROUNDS

function formatAutomaticEntry(entry) {
  const title = worldbookEntryTitle(entry).slice(0, 120).replaceAll('】', '］')
  const body = staticWorldbookContent(entry.content)
  if (!body.trim()) return null
  const text = '【世界书 · ' + title + '】\n' + body
  return { title, text, cost: estimateWorldBookTokens(text) + 2 }
}

function compareWorkingSetLru(a, b) {
  if (b.turn !== a.turn) return b.turn - a.turn
  const sourceDiff = (a.source === 'lookup' ? 0 : 1) - (b.source === 'lookup' ? 0 : 1)
  if (sourceDiff !== 0) return sourceDiff
  return a.rank - b.rank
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

  return async function project(input, { entries, original, currentTurn, completedTurns, epoch, prior, strategy }) {
    const docs = entries.map(entry => original.get(entry.ref) || entry)
    const byRef = new Map()
    const versions = new Map()
    for (const doc of docs) {
      byRef.set(doc.ref, doc)
      versions.set(doc.ref, virtualEntryVersion(doc))
    }
    const tokenBudget = worldBookSettings(input.worldBook).tokenBudget
    const workingSetBudget = Math.max(tokenBudget, Math.floor(tokenBudget * WORKING_SET_BUDGET_MULTIPLIER))
    const lastCompletedTurn = completedTurns.values().next().value ?? 0
    const canCarryTurn = turn => Number.isSafeInteger(turn) && completedTurns.has(turn) && turn < currentTurn

    // 1. 恢复仍在有效 TTL / 预算内的工作集候选（含先前自动注入与近期 query_lorebook 读取），
    //    并在选新条目前严格按容量与 token 预算裁剪；未进入工作集的条目不施加冷却。
    const candidates = new Map()
    if (prior?.epoch === epoch && prior.entries && typeof prior.entries === 'object') {
      for (const [ref, receipt] of Object.entries(prior.entries)) {
        if (!byRef.has(ref) || !receipt || !canCarryTurn(receipt.turn)) continue
        if (receipt.version !== versions.get(ref)) continue
        candidates.set(ref, {
          ref,
          turn: receipt.turn,
          version: receipt.version,
          source: receipt.source === 'lookup' ? 'lookup' : 'auto',
          rank: Number.isFinite(receipt.rank) ? receipt.rank : 0
        })
      }
    }
    const recentLookupTurns = input.recentLookupTurns
    if (recentLookupTurns && typeof recentLookupTurns === 'object') {
      for (const [ref, rawTurn] of Object.entries(recentLookupTurns)) {
        const readTurn = Number(rawTurn)
        if (!byRef.has(ref) || !canCarryTurn(readTurn)) continue
        const existing = candidates.get(ref)
        if (!existing || readTurn > existing.turn || (readTurn === existing.turn && existing.source !== 'lookup')) {
          candidates.set(ref, { ref, turn: readTurn, version: versions.get(ref), source: 'lookup', rank: 0 })
        }
      }
    } else if (Array.isArray(input.recentlyReadRefs) && input.recentlyReadRefs.length > 0 && canCarryTurn(lastCompletedTurn)) {
      for (const ref of input.recentlyReadRefs) {
        if (!byRef.has(ref) || candidates.has(ref)) continue
        candidates.set(ref, { ref, turn: lastCompletedTurn, version: versions.get(ref), source: 'lookup', rank: 0 })
      }
    }

    const priorActive = new Map()
    let priorBudget = workingSetBudget
    for (const item of [...candidates.values()].sort(compareWorkingSetLru)) {
      if (priorActive.size >= WORKING_SET_MAX_ENTRIES) break
      const formatted = formatAutomaticEntry(byRef.get(item.ref))
      if (!formatted || formatted.cost > priorBudget) continue
      priorBudget -= formatted.cost
      priorActive.set(item.ref, { ...item, ...formatted })
    }

    // 冷却与工作集在场状态严格对齐：只有仍在工作集内的条目才冷却。
    const isCoolingDown = entry => priorActive.has(entry.ref)
    let pluginRefs = null
    if (strategy) {
      const history = worldbookScanMessages({ ...input, userTextInHistory: true })
        .slice(0, STRATEGY_HISTORY_LIMIT).reverse().map(({ role, text, turn }) => ({ role, text, turn }))
      pluginRefs = await strategy.select({ history, scanText: input.scanText, entries: entries.map((entry, index) => ({
        ...entry, content: staticWorldbookContent(docs[index].content), coolingDown: isCoolingDown(entry)
      })) })
    }
    let ranked, diagnostics = [], scanSources = []
    if (pluginRefs === null) {
      ({ ranked, diagnostics, scanSources } = rankBuiltIn(input, entries, docs, isCoolingDown))
    } else {
      ranked = pluginRefs.map(ref => byRef.get(ref)).filter(entry => entry && !isCoolingDown(entry)).map(entry => ({ entry }))
    }

    // 2. 本轮新命中自动注入（受单轮 MAX_ENTRIES 与 tokenBudget 约束）
    const selected = [], selectedRefs = new Set()
    let remainingBudget = tokenBudget
    let selectedTokens = 0
    for (const { entry, score } of ranked) {
      if (selected.length >= MAX_ENTRIES) break
      const formatted = formatAutomaticEntry(entry)
      if (!formatted || formatted.cost > remainingBudget) continue
      remainingBudget -= formatted.cost
      selectedTokens += formatted.cost
      selectedRefs.add(entry.ref)
      selected.push({ ref: entry.ref, title: formatted.title, text: formatted.text, score, location: 'foreground' })
    }

    // 3. 合成新工作集：当轮新命中优先，剩余名额与预算按 LRU 保留近期工作集条目；
    //    因预算/容量淘汰的旧条目不写入新状态，下一轮冷却自动解除。
    const nextStateEntries = {}
    selected.forEach((item, rank) => {
      nextStateEntries[item.ref] = { turn: currentTurn, version: versions.get(item.ref), source: 'auto', rank }
    })
    const retained = [], retainedRefs = new Set()
    let totalCount = selected.length
    let remainingWorkingSetBudget = Math.max(0, workingSetBudget - selectedTokens)
    for (const item of priorActive.values()) {
      if (selectedRefs.has(item.ref)) continue
      if (totalCount >= WORKING_SET_MAX_ENTRIES) break
      if (item.cost > remainingWorkingSetBudget) continue
      remainingWorkingSetBudget -= item.cost
      totalCount += 1
      retainedRefs.add(item.ref)
      nextStateEntries[item.ref] = { turn: item.turn, version: item.version, source: item.source, rank: item.rank }
      retained.push({ ref: item.ref, title: item.title, text: item.text, turn: item.turn, source: item.source, location: 'foreground', retained: true })
    }
    retained.sort((a, b) => (a.turn - b.turn) || ((a.source === 'lookup' ? 0 : 1) - (b.source === 'lookup' ? 0 : 1)))

    // 4. 标题提示仅隐藏本轮实际已送达正文（新命中 + 留存工作集）的条目。
    const visibleRefs = new Set([...selectedRefs, ...retainedRefs])
    const titleHints = formatWorldbookTitleHints(ranked.map(item => item.entry)
      .filter(entry => !visibleRefs.has(entry.ref)))
    return {
      selected,
      retained,
      titleHints,
      diagnostics,
      scanSources,
      strategy: pluginRefs === null ? 'native-skills' : strategy.id,
      state: { epoch, entries: nextStateEntries }
    }
  }
}
