import { isDeepStrictEqual } from 'node:util'
import { normalizeJsonCopy } from './copy-json-tree.js'
import { classificationPointerSegments, normalizeMvuClassificationPointer } from './mvu-classification.js'
import { compileMergedMvuDerivedGraph } from './mvu-derived-graph.js'
import { isUpdateHiddenFromForeground } from './mvu-foreground-visibility.js'
import { mvuPlainObject } from './mvu-variable-editor.js'
import { hasMvuVisibilityRules, maskMvuStatDataForEditor, matchMvuVisibilityRule, MVU_HIDDEN_SENTINEL, restoreHiddenMvuStatData } from './mvu-visibility.js'
import { admitMvuWrite } from './mvu-write-gate.js'
import { isUnloadedMessage } from './scoped-messages.js'
import { isUncommittedBodyPlaceholder } from './story-timeline.js'
import { isExcludedVariableRow, latestTavernMessageVariableSnapshot, projectTavernHelperMessageSkeleton, tavernMessageVariableSnapshot } from './tavern-helper-context.js'
import { diffStatData, mergeVariableUpdate } from './variable-update.js'

// Match latestTurnFields and the Helper turn map without projecting the transcript.
export function currentMvuPanelFloor(chat, { forPrompt = false } = {}) {
  const messages = chat?.messages
  if (!Array.isArray(messages)) return null
  const shadowed = new Set()
  for (let messageId = messages.length - 1; messageId >= 0; messageId--) {
    const row = messages[messageId]
    if (isUnloadedMessage(row)) return null
    if (forPrompt && isUncommittedBodyPlaceholder(row)) continue
    const turn = Math.max(0, Number(row.turn) || (row.greeting === true ? 1 : 0))
    if (!turn) continue
    if (row.role !== 'assistant') {
      if (projectTavernHelperMessageSkeleton(row, messageId).role === 'assistant') shadowed.add(turn)
      continue
    }
    if (shadowed.has(turn) || isExcludedVariableRow(row)) return null
    const snapshot = tavernMessageVariableSnapshot(row)
    if (!mvuPlainObject(snapshot?.variables.stat_data)) return null
    return {
      messageId, messageUid: row.messageUid, turn, swipeId: snapshot.swipe,
      variables: snapshot.variables, statData: snapshot.variables.stat_data
    }
  }
  return null
}

function scalar(value) {
  return typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)
}

function evaluate(fn, get) {
  const result = fn({ get })
  if (result && typeof result.then === 'function') {
    Promise.resolve(result).catch(() => {})
    throw new TypeError()
  }
  return result
}

function slot(data, path) {
  const keys = classificationPointerSegments(path)
  if (keys.some(key => key.startsWith('$'))) throw new TypeError()
  const key = keys.pop()
  let parent = data
  for (const part of keys) {
    if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, part)) return null
    parent = parent[part]
  }
  if (Array.isArray(parent) && key === 'length') throw new TypeError()
  return parent && typeof parent === 'object' && Object.hasOwn(parent, key) ? { parent, key, value: parent[key] } : null
}

export function panelDerivedNodes(controllers) {
  if (!controllers?.some(c => c.derivedGraph?.evaluators?.some(node => node.onPanelEdit))) return []
  try {
    return compileMergedMvuDerivedGraph(controllers).evaluators.filter(node => node.onPanelEdit)
  } catch {
    throw new Error('变量未保存，请检查卡片的派生依赖。')
  }
}

// A fully unlisted object in an array is represented by a single placeholder even
// when the visibility rules only name its children. Restore it at the same index.
export function restorePanelSnapshots(panel, current, draft) {
  if (!hasMvuVisibilityRules(panel.visibility)) return draft
  const masked = maskMvuStatDataForEditor(current, panel.visibility)
  function restoreRows(node, stored, view) {
    if (!node || !view || typeof node !== 'object' || typeof view !== 'object') return
    for (const key of Object.keys(view)) {
      if (!Object.hasOwn(node, key)) continue
      if (Array.isArray(view) && view[key] === MVU_HIDDEN_SENTINEL && typeof stored[key] === 'object') node[key] = structuredClone(stored[key])
      else restoreRows(node[key], stored[key], view[key])
    }
  }
  function restore(data) {
    const restored = restoreHiddenMvuStatData(data, current, panel.visibility, { lockHidden: true })
    restoreRows(restored, current, masked)
    return restored
  }
  panel.before = restore(panel.before)
  return restore(draft)
}

function matchesFloor(update, floor) {
  return floor && Number(update?.afterTurn) === floor.turn &&
    (update.messageId == null || update.messageId === floor.messageId) &&
    (update.messageUid == null || update.messageUid === floor.messageUid) &&
    (update.swipeId == null || update.swipeId === floor.swipeId)
}

// A script can change either the value or its visibility between two edits or before the next turn.
function visibleUpdate(update, { policy, visibility }, after, before = after) {
  if (!Array.isArray(update?.changes)) return null
  function visible(path, value) {
    if (isUpdateHiddenFromForeground(policy, path, before) || isUpdateHiddenFromForeground(policy, path, after) ||
      matchMvuVisibilityRule(visibility, path, before) || matchMvuVisibilityRule(visibility, path, after)) return false
    return !value || typeof value !== 'object' ||
      Object.entries(value).every(([key, child]) => visible([...path, key], child))
  }
  const changes = update.changes.filter(({ path, from, to }) => {
    if (!Array.isArray(path) || !path.length) return false
    const current = path.reduce((value, key) => value != null && Object.hasOwn(value, key) ? value[key] : undefined, after)
    return isDeepStrictEqual(current, to) && visible(path, from) && visible(path, to)
  })
  return changes.length ? { ...update, changes } : null
}

export function pendingPanelUpdate(previous, floor, rules, after) {
  const { turn: afterTurn, messageId, messageUid, swipeId } = floor
  const kept = matchesFloor(previous, floor) ? visibleUpdate(previous, rules, rules.before) : null
  const merged = mergeVariableUpdate(kept, { afterTurn, changes: diffStatData(rules.before, after) })
  const next = visibleUpdate(merged, rules, after, rules.before)
  return next ? normalizeJsonCopy({ ...next, messageId, messageUid, swipeId }) : null
}

export async function panelUpdateForStory(chat, resolveRules) {
  const update = chat?.variableUpdate
  if (!update?.changes?.length) return null
  const floor = currentMvuPanelFloor(chat, { forPrompt: true })
  if (!matchesFloor(update, floor)) return null
  try {
    const rules = await resolveRules()
    if (!rules) return null
    const valid = visibleUpdate(update, rules, floor.statData)
    if (!valid) return null
    // A newer player or template input may already carry the next MVU snapshot.
    const active = tavernMessageVariableSnapshot(chat.promptTemplateInput?.message)?.variables.stat_data ??
      latestTavernMessageVariableSnapshot(chat.messages, { statData: true })?.variables.stat_data
    return active === floor.statData ? valid : visibleUpdate(valid, rules, active)
  } catch {
    // An optional hint must not disclose values when the visibility rules cannot be read.
    return null
  }
}

// Only declared scalar inputs are available here. No turn, history, random source or action hooks.
export function derivePanelEdit(nodes, gate, before, checked) {
  const original = before.stat_data
  const variables = structuredClone(checked.variables)
  const data = variables.stat_data
  const conflict = Symbol('conflicting panel edit')
  let changed = false
  try {
    for (const node of nodes) {
      if (!node.deps.some(path => !isDeepStrictEqual(slot(original, path)?.value, slot(data, path)?.value))) continue
      const get = path => {
        const canonical = normalizeMvuClassificationPointer(path)
        if (!node.deps.includes(canonical)) throw new Error()
        const value = slot(data, canonical)?.value
        if (!scalar(value)) throw new Error()
        return value
      }
      if (node.when) {
        const active = evaluate(node.when, get)
        if (typeof active !== 'boolean') throw new TypeError()
        if (!active) continue
      }
      const previous = slot(original, node.path)
      const target = slot(data, node.path)
      const value = evaluate(node.compute, get)
      if (!target || !scalar(value) || typeof value !== typeof previous?.value) throw new Error()
      if (value === target.value) continue
      if (target.value !== previous.value) throw conflict
      target.parent[target.key] = value
      changed = true
    }
    if (!changed) return checked
    // Recheck the complete draft. A second correction would invalidate the derived values.
    const final = admitMvuWrite(gate, { source: 'panel', before, after: structuredClone(variables) })
    if (!isDeepStrictEqual(final.variables.stat_data, data)) throw new Error()
    return { variables, clamped: checked.clamped }
  } catch (error) {
    if (error === conflict) throw new Error('变量未保存，来源和计算结果不一致，请只修改来源。')
    throw new Error('变量未保存，请检查卡片的面板派生规则。')
  }
}
