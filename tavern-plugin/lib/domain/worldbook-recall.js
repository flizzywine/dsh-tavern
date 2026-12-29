import { isScopedMessages } from './scoped-messages.js'
import { worldBookChannel } from './worldbook-channel.js'
import { staticWorldbookContent } from './worldbook-entry-classification.js'
import { hasWorldbookStateReads, worldbookPlacement } from './worldbook-placement.js'
import { entryRandom, hasWorldbookRandom } from './worldbook-random.js'
import { projectAgentContent } from './runtime-content-projection.js'
import { deriveMessageContext } from './tavern-macro-engine.js'
import { playerPersonaDescription } from './player-personas.js'
import { hasTavernHelperVariableMacro, renderTavernHelperVariableMacros } from './tavern-helper-variable-macros.js'
import { tavernPromptMessageVariables } from './tavern-helper-context.js'
import { activateWorldBook, promptOrder, worldBookSettings } from './worldbook-activation.js'
import { isBlockedCustomWorldbookEntry, isCustomWorldbookEntry, isMvuCodeEntry, isMvuUpdateEntry } from './worldbook-mvu-entry.js'
import { applyTemplateStateChanges } from './template-state-patch.js'
import { applyWorldbookRegex, hasWorldbookRegexScripts, replayWorldbookRegex } from './tavern-regex-display.js'

const READ_COOLDOWN_TURNS = 10

import { normalizeJsonCopy } from './copy-json-tree.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : normalizeJsonCopy(value)
}

function sameJsonValue(a, b) {
  if (Object.is(a, b)) return true
  if (a === 0 && b === 0) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameJsonValue(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const keysA = Object.keys(a)
  let countA = 0
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i]
    if (a[k] === undefined) continue
    countA++
    if (!Object.hasOwn(b, k) || b[k] === undefined || !sameJsonValue(a[k], b[k])) return false
  }
  let countB = 0
  for (const k in b) {
    if (Object.hasOwn(b, k) && b[k] !== undefined) countB++
  }
  return countA === countB
}

// Replay a cached projection's writes, not its whole old snapshot: newly
// activated earlier controllers may have introduced unrelated state changes.
function replayProjectionDelta(current, before, after) {
  if (sameJsonValue(before, after)) return clone(current)
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object' || Array.isArray(before) || Array.isArray(after)) return clone(after)
  const next = { ...(current || {}) }
  for (const key in before) {
    if (!Object.hasOwn(before, key)) continue
    if (!Object.hasOwn(after, key)) delete next[key]
    else next[key] = replayProjectionDelta(next[key], before[key], after[key])
  }
  for (const key in after) {
    if (!Object.hasOwn(after, key) || Object.hasOwn(before, key)) continue
    next[key] = clone(after[key])
  }
  return next
}
function readerInputs(dependencies, macroState, card) {
  return dependencies?.map(({ scope, key }) => {
    const owner = scope === 'identity' ? { char: card?.name, user: macroState?.userName || '你' } : macroState?.[scope] || {}
    return [scope, key, Object.hasOwn(owner, key), owner[key]]
  })
}

function charCount(value) {
  const s = str(value).trim()
  let count = 0
  for (let i = 0; i < s.length; i++) {
    count++
    const c = s.charCodeAt(i)
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1)
      if (next >= 0xDC00 && next <= 0xDFFF) i++
    }
  }
  return count
}

export function fingerprint(value) {
  const text = str(value)
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return text.length.toString(36) + ':' + (hash >>> 0).toString(36)
}

function enabledEntries(worldBook) {
  const view = worldBook && worldBook.view
  if (view === null || typeof view !== 'object') return []
  return (Array.isArray(view.entries) ? view.entries : []).filter(function (entry) {
    return entry && entry.enabled !== false && str(entry.content).trim() !== ''
  })
}

function allEntries(worldBook) {
  const view = worldBook && worldBook.view
  return view !== null && typeof view === 'object' && Array.isArray(view.entries) ? view.entries.filter(Boolean) : []
}

export function hasEjsTemplateSyntax(value) {
  return /<%[\s\S]*?%>/.test(str(value))
}

export function isWorldBookTemplateEntry(entry) {
  return entry?.foregroundCapability !== true && hasEjsTemplateSyntax(entry?.content)
}

function templateBody(value) {
  const lines = str(value).replaceAll('\r\n', '\n').split('\n')
  let index = 0
  while (index < lines.length && /^@@\S*/.test(lines[index].trim())) index += 1
  return lines.slice(index).join('\n')
}

function templateResource(entry, book) {
  const { rawEntry, ...view } = entry
  return {
    ...view,
    uid: entry.sourceUid ?? entry.ref,
    world: str(book),
    key: entry.primaryKeys || [], keysecondary: entry.secondaryKeys || [], disable: entry.enabled === false,
    id: str(entry.sourceUid ?? entry.ref),
    name: str(entry.title || entry.comment),
    comment: str(entry.comment || entry.title),
    book: str(book),
    content: str(entry.content)
  }
}

function transcriptOf(chat) {
  // Only a runtime that reads its own session history accepts a partial Chat.
  if (isScopedMessages(chat?.messages)) throw new Error('世界书模板需要完整历史，但只读取了最近楼层')
  return (Array.isArray(chat && chat.messages) ? chat.messages : [])
    .filter(message => message && message.tavernHidden !== true && message.is_hidden !== true && message.hidden !== true)
    .map(function (message) {
      return {
        role: message.role === 'user' ? 'user' : 'assistant',
        content: str(message.sourceText || message.text)
      }
    })
}

export { isMvuUpdateEntry, isMvuCodeEntry, isCustomWorldbookEntry, isBlockedCustomWorldbookEntry }
const isBlockedCustomEntry = isBlockedCustomWorldbookEntry

export function mvuUpdateRulesFromWorldBook(worldBook) {
  return enabledEntries(worldBook).filter(isMvuUpdateEntry).map(function (entry) {
    return str(entry.content).trim()
  })
}

function readRecord(chat, entry) {
  const reads = chat && chat.worldBookReads
  if (reads === null || typeof reads !== 'object' || Array.isArray(reads)) return null
  const record = reads[str(entry && entry.ref)]
  return record !== null && typeof record === 'object' && !Array.isArray(record) ? record : null
}

function isCoolingDown(chat, entry, turn) {
  const record = readRecord(chat, entry)
  if (record === null || str(record.fingerprint) !== fingerprint(entry && entry.content)) return false
  const readTurn = Number(record.turn)
  const currentTurn = Number(turn)
  if (!Number.isSafeInteger(readTurn) || !Number.isSafeInteger(currentTurn)) return false
  const elapsed = currentTurn - readTurn
  // A read is recorded while sending its turn; a screening verdict after the reply,
  // so the very next send already counts as its first cooled turn.
  if (record.kind === 'screened') return elapsed >= 0 && elapsed < READ_COOLDOWN_TURNS ? 'screened' : false
  return elapsed > 0 && elapsed <= READ_COOLDOWN_TURNS ? 'read' : false
}

function readRecorder(entries, turn) {
  return function recordReads(existing) {
    const next = clone(existing !== null && typeof existing === 'object' && !Array.isArray(existing) ? existing : {})
    for (const entry of entries) {
      next[str(entry.ref)] = { turn: Number(turn) || 0, fingerprint: fingerprint(entry.content) }
    }
    return next
  }
}

/** 截取应进入注入头部的静态常驻条目正文；非常驻、含模板/变量/随机或设为 tail 的条目不进注入头部。 */
export function constantWorldBookContext(input = {}) {
  const hasRegex = hasWorldbookRegexScripts(input.regexScripts)
  const regexOptions = { regexScripts: input.regexScripts, depth: 0, charName: input.charName, userName: input.userName, macroState: input.macroState }
  const textOf = entry => {
    const raw = staticWorldbookContent(entry.content)
    return (hasRegex ? applyWorldbookRegex(raw, regexOptions) : raw).trim()
  }
  const entries = promptOrder(enabledEntries(input.worldBook).filter(function (entry) {
    const content = staticWorldbookContent(entry.content)
    if (!content.trim() || isMvuUpdateEntry(entry) || isMvuCodeEntry(entry) || isBlockedCustomEntry(entry) || isWorldBookTemplateEntry(entry) || hasTavernHelperVariableMacro(content) || hasWorldbookRandom(content) || hasWorldbookStateReads(content)) return false
    if (entry.constant !== true) return false
    if (worldBookChannel(entry) === 'tail') return false
    return !hasRegex || textOf(entry) !== ''
  }))
  const texts = entries.map(textOf).filter(Boolean)
  return {
    context: texts.join('\n\n'),
    refs: entries.map(function (entry) { return str(entry.ref) }),
    count: entries.length,
    totalChars: texts.reduce(function (total, text) { return total + charCount(text) }, 0)
  }
}

export function worldbookTemplatesEnabled(settings) {
  return settings?.enabled !== false && settings?.generate_enabled !== false
}

/** Let the upstream plugin preprocess/filter its decorators before native keyword selection. */
export async function prepareTemplateWorldbook(worldBook, runtime, chat, globals = {}, settings) {
  if (!worldbookTemplatesEnabled(settings) || !worldBook?.view || worldBook.templatePrepared || !runtime.prepareWorldbook) return worldBook
  const entries = allEntries(worldBook).filter(entry => entry.foregroundCapability !== true)
  // The engine reads decorators only from leading @@ lines, so `lora@@@2@@@` in prose is plain text.
  // Disabled entries still count: [GENERATE:] controllers are usually disabled in the source book.
  if (!entries.some(entry => /^@@/.test(str(entry.content)) || /\[(?:GENERATE:|RENDER:|InitialVariables|Preprocessing)|@INJECT/.test(entry.content + '\n' + (entry.comment || entry.title)))) return worldBook
  const result = await (runtime.prepareWorldbookProjection || runtime.prepareWorldbook)(entries.map(entry => templateResource(entry, worldBook.view.displayName)), {
    worldBookEntries: entries.map(entry => ({uid:entry.sourceUid ?? entry.ref,ref:entry.ref,world:worldBook.view.displayName})),
    scopes: {global: globals, local: chat.variables || {}, initial: chat.promptTemplateInitialVariables || {}, message: tavernPromptMessageVariables(chat) || {}}
  })
  const entriesByUid = new Map()
  for (const item of entries) {
    const uidKey = String(item.sourceUid ?? item.ref)
    if (!entriesByUid.has(uidKey)) entriesByUid.set(uidKey, item)
  }
  const transformed = result.entries.flatMap(entry => {
    const original = entriesByUid.get(String(entry.uid))
    return original ? [{ ...original, ...entry, ref: original.ref, content: entry.content, enabled: !entry.disable, primaryKeys: entry.key || [], secondaryKeys: entry.keysecondary || [], constant: original.constant }] : []
  })
  return { ...worldBook, templatePrepared: true, templateScopes: result.scopes, templateActivationRequests: (result.activationRequests || []).map(request => ({...request, sourceRef:"[GENERATE:BEFORE]"})), view: { ...worldBook.view, entries: [...transformed,...allEntries(worldBook).filter(entry=>entry.foregroundCapability === true)] } }
}

/** Resolve one request's activation passes with stable randomness and one cache
 * for controller outputs. Callers choose which recalled entries need rendering. */
export async function projectWorldBookRequest({ worldBook, recall, chat = recall.chat, runtime, globalVariables, randomSeed, now, signal, turnMacros,
  preparedActivations = worldBook?.templateActivationRequests || [],
  select = entries => ({ selectedEntries: entries, toRender: entries.filter(isWorldBookTemplateEntry) }),
  includeConstants, renderCache = new Map(), cacheReaders, regexScripts, regexOptions }) {
  const activationKey = requests => {
    const keys = requests.map(({ sourceRef, ref, force }) => JSON.stringify([sourceRef, ref, Boolean(force)]))
    return [...new Set(keys)].sort().join('\n')
  }
  const randomValues = []
  const nextRandom = entryRandom(randomSeed, 'activation')
  const messageContext = turnMacros?.messageContext ?? (includeConstants && deriveMessageContext({
    messages: chat?.messages, currentInput: recall.userTextInHistory ? undefined : { text: recall.userText, regenerate: chat?.regenInProgress }
  }))
  let activationRequests = preparedActivations
  for (let pass = 0; pass < 16; pass++) {
    signal?.throwIfAborted()
    let draw = 0
    const random = () => { const index = draw++; return randomValues[index] ?? (randomValues[index] = nextRandom()) }
    const { entries = [], diagnostics = [], scanSources = [] } = prepareWorldBookRecall({ ...recall, activationRequests, random })
    const { selectedEntries, toRender } = select(entries)
    const projection = await projectWorldBookTemplates({ worldBook, selectedEntries: toRender, runtime, chat, card: recall.card,
      globalVariables, activationRequests, randomSeed, now, turnMacros, messageContext, includeConstants, renderCache, cacheReaders, regexScripts, regexOptions })
    const next = [...preparedActivations, ...projection.activationRequests]
    if (activationKey(next) === activationKey(activationRequests)) return { selectedEntries, toRender, projection, activationRequests, diagnostics, scanSources }
    activationRequests = next
  }
  throw new Error('世界书脚本激活未在 16 次投影内收敛')
}

/** Resolve enabled constant EJS controllers for one request.
 * includeConstants also projects plain entries and shares their macro state with
 * the caller, so constant setters can feed subsequently recalled entries.
 * Disabled entries remain addressable by getwi(), but never activate themselves.
 * Scope mutations stay inside this read-only projection and cannot change Chat state.
 */
export async function projectWorldBookTemplates(input = {}) {
  const runtime = input.runtime
  if (!runtime || typeof runtime.render !== 'function') throw new Error('缺少世界书模板运行时')
  const resources = allEntries(input.worldBook)
  const controllers = promptOrder((input.selectedEntries || resources).filter(function (entry) {
    return (entry.enabled !== false || (input.activationRequests || []).some(request => request.ref === entry.ref && request.force)) && (input.selectedEntries || entry.constant === true) && !isMvuCodeEntry(entry) && !isBlockedCustomEntry(entry) && (input.mvuUpdateOnly === true ? isMvuUpdateEntry(entry) : !isMvuUpdateEntry(entry)) && (input.includeConstants === true || isWorldBookTemplateEntry(entry) || hasTavernHelperVariableMacro(entry.content))
  }))
  const projectedEntries = []
  const messageVariables = input.messageVariables ?? tavernPromptMessageVariables(input.chat) ?? {}
  let scopes = input.worldBook?.templateScopes || {
    global: clone(input.globalVariables || {}),
    initial: clone(input.chat && input.chat.promptTemplateInitialVariables || {}),
    local: clone(input.chat && input.chat.variables || {}),
    message: messageVariables
  }
  let macroState = clone(input.chat?.macroState || {})
  const persona = playerPersonaDescription(input.chat, input.card?.name)
  const messageContext = input.messageContext ?? (input.includeConstants && deriveMessageContext({ messages: input.chat?.messages }))
  const regexOptions = input.regexOptions ?? { regexScripts: input.regexScripts,
    charName: input.card?.name || input.chat?.cardName || '', userName: macroState.userName || '你' }
  function renderHelperMacros(text) {
    return renderTavernHelperVariableMacros(text, {
      message: scopes?.message ?? messageVariables,
      chat: scopes?.local ?? input.chat?.variables,
      character: input.card?.extensions?.tavern_helper?.variables,
      preset: input.chat?.runtimePresetSnapshot?.variables,
      global: input.chat?.macroState?.global
    }).text.trim()
  }
  const context = []
  const refs = []
  const diagnostics = []
  const activationRequests = []
  const templateContext = {
    charName: str(input.card && input.card.name),
    userName: str(input.chat && input.chat.macroState && input.chat.macroState.userName) || '你',
    runType: 'generate',
    generateType: str(input.generateType),
    ...(runtime.historyContext === 'session' ? {} : { transcript: transcriptOf(input.chat) }),
    worldBookSettings: worldBookSettings(input.worldBook),
    worldBookRandom: input.random,
    worldBookEntries: resources.map(function (entry) {
      // Template content is read from the executor's authoritative environment.
      // This list only maps upstream activations back to Tavern entry references.
      return { uid: entry.sourceUid ?? entry.ref, id: str(entry.sourceUid ?? entry.ref),
        ref: entry.ref, world: str(input.worldBook?.view?.displayName) }
    })
  }
  const templates = controllers.filter(entry => isWorldBookTemplateEntry(entry) && !input.renderCache?.has(entry.ref))
  // Plain entries only affect the host macro state below, not template scopes.
  // Keep their output interleaved in the original order after the batch returns.
  const useBatch = templates.length > 0 && runtime.projectionScopeChanges === true && typeof runtime.renderProjections === 'function' && !input.renderCache?.size
  const batch = useBatch
    ? await runtime.renderProjections(templates.map(entry => ({ template: templateBody(entry.content), randomRef: entry.ref })),
      { ...templateContext, scopes, randomSeed: input.randomSeed, captureScopeChanges: true }) : null
  if (useBatch && (!Array.isArray(batch) || batch.length !== templates.length || batch.some(result =>
    typeof result?.ok !== 'boolean' || (result.ok && !Array.isArray(result.scopeChanges))))) {
    const error = new Error('世界书模板批量结果不完整，请刷新酒馆页面后重试')
    error.code = 'FULL_TEMPLATE_UNAVAILABLE'
    throw error
  }
  let templateIndex = 0
  for (const entry of controllers) {
    let cached = input.renderCache?.get(entry.ref)
    const dependencies = input.cacheReaders?.get(entry.ref)
    const readerState = readerInputs(dependencies, macroState, input.card)
    if (cached && dependencies && !cached.effectful && JSON.stringify(cached.readerState) !== JSON.stringify(readerState)) {
      input.renderCache.delete(entry.ref); cached = null
    }
    if (cached) {
      // Older batched receipts lack scopes. Keep the current values and avoid
      // rerunning an effectful controller whose output was already recorded.
      if (cached.scopes !== undefined) scopes = replayProjectionDelta(scopes, cached.beforeScopes, cached.scopes)
      macroState = replayProjectionDelta(macroState, cached.beforeMacroState, cached.macroState)
      activationRequests.push(...(cached.activationRequests || []))
      if (cached.diagnostic) { diagnostics.push(cached.diagnostic); continue }
      // Older receipts can carry an unexpanded Helper macro. Repair their text
      // using the same scopes, without running the worldbook template again.
      if (!cached.frozenOutput && cached.beforeRegex == null && !cached.regexVersion) {
        const containsHelperVariables = cached.helperVariableMacros !== true && hasTavernHelperVariableMacro(cached.text)
        cached = { ...cached, beforeRegex: containsHelperVariables ? renderHelperMacros(cached.text) : cached.text,
          ...(containsHelperVariables ? { helperVariableMacros: true } : {}) }
      }
      const text = cached.frozenOutput ? cached.text : replayWorldbookRegex(cached, regexOptions)
      if (cached.beforeRegex !== undefined) input.renderCache.set(entry.ref, { ...cached, beforeRegex: cached.beforeRegex ?? cached.text, text })
      if (text) { context.push(text); projectedEntries.push({ ...entry, content: text }); refs.push(str(entry.ref)) }
      continue
    }
    const template = isWorldBookTemplateEntry(entry)
    const batched = Boolean(batch) && template
    // Non-batched template runtimes may mutate the passed scopes object in place,
    // so capture beforeScopes before awaiting render(); plain and batched entries
    // do not mutate scopes in place and can skip cloning when scopes are unchanged.
    const beforeScopes = input.renderCache && template && !batched ? clone(scopes) : undefined
    const beforeMacroState = input.renderCache ? clone(macroState) : undefined
    const random = input.randomSeed ? entryRandom(input.randomSeed, entry.ref) : (input.random || Math.random)
    const result = template
      ? batched ? batch[templateIndex++] : await (runtime.renderProjection || runtime.render).call(runtime, templateBody(entry.content), Object.assign({}, templateContext, { scopes, randomSeed: input.randomSeed, randomRef: entry.ref }))
      : { ok: true, text: entry.content, scopes }
    if (!result.ok) {
      const diagnostic = { kind: 'worldbook-template', code: result.kind, ref: str(entry.ref) }
      diagnostics.push(diagnostic)
      input.renderCache?.set(entry.ref, { diagnostic, beforeMacroState, macroState: clone(macroState), activationRequests: [] })
      continue
    }
    const scopesUnchanged = !template || (batched && Array.isArray(result.scopeChanges) && result.scopeChanges.length === 0)
    const cachedBeforeScopes = !input.renderCache || scopesUnchanged ? undefined : (batched ? clone(scopes) : beforeScopes)
    for (let count = 0; count < (result.randomCalls || 0); count++) random()
    const entryActivations = (result.activationRequests || []).map(request => ({ ...request, sourceRef: entry.ref }))
    activationRequests.push(...entryActivations)
    if (!scopesUnchanged) scopes = batched ? applyTemplateStateChanges(scopes, result.scopeChanges) : clone(result.scopes)
    // Foreground capability entries (foreground-capabilities.js) are already final text: never projected or cached.
    const projected = input.includeConstants === true && entry.foregroundCapability !== true
      ? projectAgentContent(result.text, {
        charName: str(input.card?.name),
        card: input.card,
        persona, ...input.turnMacros, messageContext,
        chatId: str(input.chat?.id || input.chat?.sessionId),
        macroState,
        random,
        randomSeed: input.randomSeed ? `${input.randomSeed}:${entry.ref}` : undefined,
        now: input.now
      }) : null
    if (projected) macroState = projected.macroState
    const rawBody = str(entry.foregroundCapability === true ? entry.content : input.randomOutputs?.[entry.ref] ?? (projected ? projected.agentText : result.text))
    const helperVariableMacros = entry.foregroundCapability !== true && hasTavernHelperVariableMacro(rawBody)
    const afterHelper = helperVariableMacros ? renderHelperMacros(rawBody) : rawBody
    const shouldApplyRegex = entry.foregroundCapability !== true && input.randomOutputs?.[entry.ref] === undefined
    const text = (shouldApplyRegex ? applyWorldbookRegex(afterHelper, regexOptions) : afterHelper).trim()
    if (entry.foregroundCapability !== true) input.renderCache?.set(entry.ref, {
      text, ...(shouldApplyRegex ? { beforeRegex: afterHelper } : { frozenOutput: true }),
      ...(helperVariableMacros ? { helperVariableMacros } : {}),
      ...(scopesUnchanged ? {} : { beforeScopes: cachedBeforeScopes, scopes: clone(scopes) }),
      beforeMacroState, macroState: clone(macroState), activationRequests: entryActivations,
      readerState, effectful: !dependencies || /\{\{|<%/.test(JSON.stringify(readerState))
    })
    if (text === '') continue
    context.push(text)
    projectedEntries.push({ ...entry, content: text })
    refs.push(str(entry.ref))
  }
  // EJS may emit a group's opening/closing tags; place the rendered span together.
  const { foregroundRefs, prefixRefs } = worldbookPlacement([...resources.filter(entry => !isMvuUpdateEntry(entry) && !isMvuCodeEntry(entry) && !isBlockedCustomEntry(entry)), ...controllers.filter(entry => entry.enabled === false).map(entry => ({ ...entry, enabled: true }))], projectedEntries)
  return {
    context: context.join('\n\n'),
    renderedEntries: projectedEntries.map(entry => ({ ref: entry.ref, text: entry.content, location: foregroundRefs.has(entry.ref) ? 'foreground' : 'prefix', ...(foregroundRefs.has(entry.ref) && prefixRefs.has(entry.ref) ? { alsoInPrefix: true } : {}) })),
    prefixContext: projectedEntries.filter(entry => prefixRefs.has(entry.ref)).map(entry => entry.content).join('\n\n'),
    foregroundContext: projectedEntries.filter(entry => foregroundRefs.has(entry.ref)).map(entry => entry.content).join('\n\n'),
    refs,
    diagnostics,
    evaluated: controllers.length,
    activationRequests,
    ...(input.includeConstants === true ? { dynamicConstants: true, macroState } : {})
  }
}

/** Select non-constant entries within a token budget. Honors chat.worldBookReads cooldown
 * only for callers that pass read history (foreground dynamic projection intentionally omits it). */
export function prepareWorldBookRecall(input = {}) {
  const forced = new Set((input.activationRequests || []).filter(request => request.force).map(request => request.ref))
  const all = allEntries(input.worldBook).filter(entry => (entry.enabled !== false || forced.has(entry.ref)) && str(entry.content).trim() && !isMvuUpdateEntry(entry) && !isMvuCodeEntry(entry) && !isBlockedCustomEntry(entry))
  const emptyRecorder = readRecorder([], input.turn)
  if (!input.worldBook || !input.worldBook.view) {
    return { kind: 'skip', context: '', refs: [], totalChars: 0, reason: 'unbound', recordReads: emptyRecorder }
  }
  if (all.length === 0) {
    return { kind: 'skip', context: '', refs: [], totalChars: 0, reason: 'empty', recordReads: emptyRecorder }
  }
  const totalChars = all.reduce(function (total, entry) { return total + charCount(entry.content) }, 0)
  const activation = activateWorldBook({ ...input, entries: all, isCoolingDown: entry => isCoolingDown(input.chat, entry, input.turn) })
  const selected = promptOrder(activation.entries.filter(entry => entry.constant !== true || worldBookChannel(entry) === 'tail'))
  return {
    kind: 'keywords',
    entries: activation.entries,
    diagnostics: activation.diagnostics,
    settings: activation.settings,
    budget: activation.budget,
    scanSources: activation.scanSources,
    context: selected.map(function (entry) { return str(entry.content).trim() }).filter(Boolean).join('\n\n'),
    refs: selected.map(function (entry) { return str(entry.ref) }),
    totalChars,
    matchedCount: selected.length,
    recordReads: readRecorder(selected, input.turn)
  }
}
