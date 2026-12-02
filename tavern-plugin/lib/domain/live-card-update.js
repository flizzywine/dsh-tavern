import { generateSchema, cleanUpMetadata } from './mvu-schema.generated.js'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parse as parseYaml } from 'yaml'
import { createServerTemplateRuntime } from './server-template-runtime.js'
import { projectFullPromptTemplateState } from './full-prompt-template-state.js'
import { applyTemplateStateChanges } from './template-state-patch.js'
import { lastTavernHelperVariables } from './tavern-helper-context.js'
import { inspectWorldBookDocument, exportSillyTavernWorldBook } from './worldbook-resource.js'
import { persistentStatusDeclarations } from './status-view-declaration.js'
import { projectTavernHelperWorldbook } from './tavern-helper-worldbook.js'
import { projectPersistentStatusView } from './persistent-status-view.js'
import { rebindImportedStage } from './stage-import-rebind.js'
import { validateMvuLimits } from './mvu-limits.js'
import { createMvuWriteGate } from './mvu-write-gate.js'
import { resolveRuntimeMacroText } from './runtime-content-projection.js'

const clone = value => structuredClone(value)
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
/**
 * The card's save migrations as a game started on it already has them: its opening's variables are the card's current
 * shape, so every migration the card carries is done for it (id -> the digest of the plan as it ran). Recorded when the
 * game is made (play-card-snapshots.js); a later card update runs only the migrations added after.
 */
export const migrationsAtStart = card => Object.fromEntries((card?.extensions?.dsh_tavern?.stateMigrations || []).map(plan => [plan.id, hash(plan)]))
const forbidden = new Set(['__proto__', 'prototype', 'constructor'])
function pointer(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value === '/') throw Error('变量迁移路径必须是 /字段 形式')
  const parts = value.slice(1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
  if (parts.some(part => !part || forbidden.has(part))) throw Error('变量迁移路径无效')
  return parts
}
// A path that runs into anything but an object (an array, a value) does not reach a field: the step leaves it be.
function location(root, path, create = false) {
  const parts = pointer(path), key = parts.pop()
  let parent = root
  for (const part of parts) {
    if (create && object(parent) && !Object.hasOwn(parent, part)) parent[part] = {}
    if (!object(parent) || !Object.hasOwn(parent, part)) return {}
    parent = parent[part]
  }
  return object(parent) ? { parent, key } : {}
}
const MIGRATION_OPS = ['move', 'remove', 'convert', 'map', 'meter', 'add']
const MIGRATION_OPS_TEXT = '变量迁移仅支持 move、remove、convert、map、meter、add'
// A value map renames enumerated values in place: every field the path reaches (a * segment
// matches each key or element at that level) whose value equals an old value exactly.
function mapValues(root, path, values) {
  const parts = pointer(path), last = parts.length - 1
  function walk(node, index) {
    if (!node || typeof node !== 'object') return
    const keys = parts[index] === '*' ? Object.keys(node) : Object.hasOwn(node, parts[index]) ? [parts[index]] : []
    for (const key of keys) {
      if (index < last) walk(node[key], index + 1)
      else if (typeof node[key] === 'string' && Object.hasOwn(values, node[key])) node[key] = values[node[key]]
    }
  }
  walk(root, 0)
}
// A step's target is free when the save lacks it or it still holds an initial value there, the updated card's or the one
// the previous update filled in (no progress to keep): a field filled in before the card said how to move into it.
function free(target, path, initials) {
  if (!Object.hasOwn(target.parent, target.key)) return true
  return initials.some(initial => {
    const at = location(initial, path)
    return Boolean(at.parent && Object.hasOwn(at.parent, at.key) && isDeepStrictEqual(withoutMeta(at.parent[at.key]), target.parent[target.key]))
  })
}
// Initial variables as a save holds them: their $meta (MVU's own markers) is not in the save's data.
const withoutMeta = value => object(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== '$meta').map(([key, child]) => [key, withoutMeta(child)])) : value
// A meter joins two integers, the current value and its cap, into one "current/cap" text at path; both sources go.
// A save where that does not fit (one of them missing, not integers, the target taken) keeps them as they are.
function meterValues(data, op, initials) {
  const current = location(data, op.current), cap = location(data, op.cap)
  const has = side => side.parent && Object.hasOwn(side.parent, side.key)
  if (!has(current) || !has(cap)) return
  const [now, max] = [current.parent[current.key], cap.parent[cap.key]].map(Number)
  if (!Number.isInteger(now) || !Number.isInteger(max)) return
  const values = [current.parent[current.key], cap.parent[cap.key]]
  delete current.parent[current.key]; delete cap.parent[cap.key]
  const target = location(data, op.path, true)
  if (!target.parent || !free(target, op.path, initials)) { [current.parent[current.key], cap.parent[cap.key]] = values; return }
  target.parent[target.key] = now + '/' + max
}
// A * in a move, remove or convert path stands for any key at that level (a segment may also hold text around it:
// 「*｜*」 splits 「能力｜答案」): the operation runs once for every key that matches, and a move's target takes what each *
// of its source matched, in order (/特工/*/已练习/* → /特工/*/异常能力/*/是否已练习: every agent, every ability).
const glob = path => pointer(path).some(part => part.includes('*'))
const stars = path => pointer(path).reduce((count, part) => count + part.split('*').length - 1, 0)
function matches(root, path) {
  const parts = pointer(path), found = []
  const pattern = part => new RegExp('^' + part.split('*').map(text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)') + '$')
  function walk(node, index, captures) {
    if (!object(node)) return
    const part = parts[index], keys = part.includes('*') ? Object.keys(node).filter(key => key !== '$meta') : Object.hasOwn(node, part) ? [part] : []
    for (const key of keys) {
      const hit = part.includes('*') ? pattern(part).exec(key) : []
      if (!hit) continue
      const next = [...captures, ...hit.slice(1)]
      if (index === parts.length - 1) found.push({ parent: node, key, captures: next })
      else walk(node[key], index + 1, next)
    }
  }
  walk(root, 0, [])
  return found
}
const filled = (path, captures) => { let at = 0; return path.replace(/\*/g, () => captures[at++].replace(/~/g, '~0').replace(/\//g, '~1')) }
function migrate(data, operations, initials = []) {
  for (const op of operations) {
    if (!MIGRATION_OPS.includes(op.op)) throw Error(MIGRATION_OPS_TEXT)
    if (op.op === 'map') { mapValues(data, op.path, op.values); continue }
    if (op.op === 'meter') { meterValues(data, op, initials); continue }
    if (op.op === 'add') { addValues(data, op); continue }
    const at = op.op === 'move' ? op.from : op.path
    if (!glob(at)) { pointer(op.path); migrateOne(data, op, location(data, at), initials); continue }
    // Each match as its own operation on concrete paths (what the * stood for filled in).
    for (const hit of matches(data, at)) migrateOne(data, { ...op, path: filled(op.path, hit.captures), ...(op.op === 'move' ? { from: filled(op.from, hit.captures) } : {}) }, hit, initials)
  }
}
// An add writes a field the save lacks, the way the card's own setup would have (a page for each ability of an agent's
// anomaly), and leaves one the save has as it is. A * in its parent path stands for each key at that level; when
// {path, equals} keeps it to the entries where that field equals the value, when.path's * taking what the path's matched.
function addValues(data, op) {
  const parentPath = op.path.slice(0, op.path.lastIndexOf('/')), key = pointer(op.path).at(-1)
  const parents = !parentPath ? [{ node: data, captures: [] }]
    : glob(parentPath) ? matches(data, parentPath).map(hit => ({ node: hit.parent[hit.key], captures: hit.captures }))
    : [{ node: (at => at.parent?.[at.key])(location(data, parentPath)), captures: [] }]
  for (const { node, captures } of parents) {
    if (!object(node) || Object.hasOwn(node, key)) continue // the entry may not exist in an earlier turn
    if (op.when) {
      const at = location(data, filled(op.when.path, captures))
      if (!at.parent || at.parent[at.key] !== op.when.equals) continue
    }
    node[key] = clone(op.value)
  }
}
// A step takes effect where the save fits it (the field is there, a move's target is free, a value converts without loss)
// and leaves the save as it is where it does not: an update never loses a value the card did not say to remove.
function migrateOne(data, op, source, initials) {
  if (!source.parent || !Object.hasOwn(source.parent, source.key)) return
  const value = source.parent[source.key]
  if (op.op === 'move') {
    if (op.path === op.from || op.path.startsWith(op.from + '/')) return
    const target = location(data, op.path, true)
    if (!target.parent || !free(target, op.path, initials)) return
    target.parent[target.key] = value; delete source.parent[source.key]
  } else if (op.op === 'remove') delete source.parent[source.key]
  else {
    let next = value
    if (op.type === 'string' && ['string', 'number', 'boolean'].includes(typeof value)) next = String(value)
    else if (op.type === 'number' && (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value))) next = Number(value)
    else if (op.type === 'boolean' && [true, false, 'true', 'false'].includes(value)) next = value === true || value === 'true'
    source.parent[source.key] = next
  }
}
// The fields this version of the card added to its initial variables and the save lacks come in with their initial
// values; a value the save has stays as played, whatever its type. `previous` is the initial variables the game took
// last (chat.cardStateDefaults): a field they already had and the save lacks was removed in play (a character who left
// the scene), so it stays out. Without them (a game never updated before) every field the save lacks comes in.
function fillMissing(current, defaults, previous) {
  for (const [key, value] of Object.entries(defaults)) {
    if (forbidden.has(key)) throw Error('初始变量包含不支持的字段：' + key)
    if (key === '$meta') { current[key] = clone(value); continue }
    const before = object(previous) && Object.hasOwn(previous, key) ? previous[key] : undefined
    if (!Object.hasOwn(current, key)) { if (before === undefined) current[key] = clone(value) }
    else if (object(value) && object(current[key])) fillMissing(current[key], value, object(before) ? before : undefined)
  }
  // The card's initial variables also set the order a migrated save lists its keys in (the variable panel shows them so):
  // theirs first as the card lists them, then the ones only play added.
  const keys = [...Object.keys(defaults).filter(key => Object.hasOwn(current, key)), ...Object.keys(current).filter(key => !Object.hasOwn(defaults, key))]
  const values = keys.map(key => current[key])
  for (const key of keys) delete current[key]
  keys.forEach((key, index) => { current[key] = values[index] })
}
/** The card's save migrations as its author wrote them: throws the first thing wrong (for the tools that make cards). */
export function validateStateMigrations(plans) {
  if (!Array.isArray(plans) || plans.length > 100) throw Error('stateMigrations 必须是数组，最多 100 项')
  const ids = new Set()
  for (const plan of plans) {
    validatePlan(plan, ids)
    // An update leaves such a step undone; the card's author hears of it here.
    const nested = plan.operations.find(op => op.op === 'move' && (op.path === op.from || op.path.startsWith(op.from + '/')))
    if (nested) throw Error('变量迁移目标不能位于原字段内部：' + nested.path)
  }
}
// The steps an update runs, in order: up to the first one that cannot be read (it and the ones after wait for a card that
// fixes it), so a later step never runs on a save an earlier one has not reached.
function runnablePlans(plans) {
  const ids = new Set(), runnable = []
  for (const plan of Array.isArray(plans) ? plans.slice(0, 100) : []) {
    try { validatePlan(plan, ids) } catch { break }
    runnable.push(plan)
  }
  return runnable
}
function validatePlan(plan, ids) {
  if (!object(plan) || !plan.id || typeof plan.id !== 'string' || forbidden.has(plan.id) || ids.has(plan.id) || !Array.isArray(plan.operations)) throw Error('每项变量迁移需要唯一 id 和 operations')
  ids.add(plan.id)
  for (const operation of plan.operations) {
    if (!object(operation) || !MIGRATION_OPS.includes(operation.op)) throw Error(MIGRATION_OPS_TEXT)
    pointer(operation.path)
    if (operation.op === 'move' && (pointer(operation.from), stars(operation.from) !== stars(operation.path))) throw Error('变量迁移的 * 要一一对应：' + operation.from + ' → ' + operation.path)
    if (operation.op === 'meter') { pointer(operation.current); pointer(operation.cap) }
    if (operation.op === 'add') {
      if (pointer(operation.path).at(-1).includes('*')) throw Error('add 的最后一级要写出键名，不能是 *：' + operation.path)
      if (operation.value === undefined) throw Error('add 要写 value：' + operation.path)
      const when = operation.when
      if (when !== undefined && (!object(when) || (pointer(when.path), stars(when.path) > stars(operation.path)) || !['string', 'number', 'boolean'].includes(typeof when.equals))) {
        throw Error('add 的 when 要写 {"path": 同层或上层字段, "equals": 文字、数或真假}，path 里的 * 不多于 add 路径的：' + operation.path)
      }
    }
    if (operation.op === 'map') {
      const values = operation.values
      if (!object(values) || !Object.keys(values).length || Object.values(values).some(value => typeof value !== 'string')) throw Error('取值映射 values 必须是 {"旧值": "新值"} 形式的非空对象：' + operation.path)
      // A new value that is also an old one would change again on every load.
      const chained = Object.values(values).find(value => Object.hasOwn(values, value))
      if (chained !== undefined) throw Error('取值映射的新值不能同时是旧值：' + chained)
    }
    if (operation.op === 'convert' && !['string','number','boolean'].includes(operation.type)) throw Error('不支持的变量转换类型')
  }
}
// Without the card's own gate (its rules too, lib/mod-tools.js cardWriteGate): the limits of the new initial values.
function defaultsGate(defaults) {
  const limits = validateMvuLimits(defaults).normalized || []
  return limits.length ? createMvuWriteGate({ limits }) : null
}
// The name the player goes by in this game, as {{user}} reads in the opening's <initvar> (MVU substitutes its macros).
const userNameOf = chat => chat.macroState?.userName || '你'
// A migration path may name the player's own key as {{user}}, the way the initial variables do; a run plan is recorded
// (its digest) as written, so the same plan runs once whatever the name.
const withUser = (operations, user) => operations.map(function named(op) {
  return Object.fromEntries(Object.entries(op).map(([key, value]) => [key, key === 'when' ? named(value)
    : ['path', 'from', 'current', 'cap'].includes(key) ? value.split('{{user}}').join(user.replace(/~/g, '~0').replace(/\//g, '~1')) : value]))
})
/**
 * A save follows its card's update in two moves, on every snapshot: the steps of the card's save migrations it has not run
 * (in order, each once), then the fields this version of the card added to its initial variables and it lacks. Nothing else changes: a field the
 * card no longer lists stays as played, since only the card's own steps say what goes. Only card-authored, declarative
 * migrations execute; arbitrary JS never rewrites saves. The card's write gate brings a migrated value back into a clamp
 * limit; the steps are the card author's, so a value they leave outside a rule stays rather than the update failing.
 */
export function migrateCardSnapshots(chat, defaults, cardPlans = [], gate = defaultsGate(defaults)) {
  const plans = runnablePlans(cardPlans)
  const user = userNameOf(chat)
  // The initial values a save may still hold untouched: the updated card's, and those the previous update filled in.
  const initials = [defaults, ...(object(chat.cardStateDefaults) ? [chat.cardStateDefaults] : [])]
  let count = 0
  function visit(value) {
    if (!value || typeof value !== 'object') return
    if (object(value.stat_data) && Object.hasOwn(value, 'schema')) {
      // Change check only: keep the serialized snapshot instead of hashing it before and after.
      const beforeData = JSON.stringify(value.stat_data)
      const original = gate ? clone(value.stat_data) : null
      // A snapshot that never ran a migration has those its game started with (a game made on the card's current shape).
      const done = value.dshCardMigrations || { ...(chat.cardStateMigrationsAtStart || {}) }
      if (plans.length) value.dshCardMigrations = done
      // The initial variables the game took last, through the same steps: a field a step moves away is not one play removed.
      const last = object(chat.cardStateDefaults) ? clone(chat.cardStateDefaults) : undefined
      for (const plan of plans) {
        const digest = hash(plan)
        if (done[plan.id]) continue // ran once; a later edit of a step that ran does not run it again
        const operations = withUser(plan.operations, user)
        migrate(value.stat_data, operations, initials)
        if (last) migrate(last, operations, initials)
        // Move/remove schema paths in parallel; conversion replaces the affected schema only.
        const schemaPath = path => '/' + pointer(path).flatMap(key => ['properties', key.replace(/~/g, '~0').replace(/\//g, '~1')]).join('/')
        for (const op of operations) {
          if (op.op === 'map' || op.op === 'add') continue // values only, or a new field the schema takes below
          if (op.op === 'meter') { migrate(value.schema, [op.current, op.cap].map(path => ({ op: 'remove', path: schemaPath(path) }))); continue } // regenerated below
          if (op.op === 'convert') {
            const target = location(value.schema, schemaPath(op.path))
            if (target.parent) target.parent[target.key] = { ...target.parent[target.key], type: op.type }
          } else migrate(value.schema, [{ ...op, path: schemaPath(op.path), ...(op.from ? {from: schemaPath(op.from)} : {}) }])
        }
        done[plan.id] = digest
      }
      fillMissing(value.stat_data, defaults, last)
      value.schema = {...value.schema,...generateSchema(clone(value.stat_data), value.schema)}
      for (const key of ['strictTemplate','concatTemplateArray','strictSet']) if (Object.hasOwn(defaults.$meta || {},key)) value.schema[key] = defaults.$meta[key]
      cleanUpMetadata(value.stat_data)
      if (gate) value.stat_data = gate.check({ source: 'migration', before: { stat_data: original }, after: { stat_data: value.stat_data } }).corrected.stat_data
      if (JSON.stringify(value.stat_data) !== beforeData) {
        value.display_data = clone(value.stat_data)
        value.delta_data = {}
      }
      count++; return
    }
    for (const child of Object.values(value)) visit(child)
  }
  // Include timeline checkpoints and undo data so rollback keeps compatible snapshots.
  for (const key of ['messages', 'timeline', 'rollbackUndo', 'variables', 'promptTemplateInput']) visit(chat[key])
  return count
}

// Refresh initialization metadata only; authored story text and earned state remain intact.
function refreshOpeningInitvar(chat, states) {
  const rewrite=(text,index)=>{
    if(typeof text!=='string'||!/<initvar>[\s\S]*?<\/initvar>/i.test(text))return text
    const state=states[index]
    if(!state)return text
    const block='<initvar>\n'+JSON.stringify(state,null,2).replace(/</g,'\\u003c')+'\n</initvar>'
    return text.replace(/<initvar>[\s\S]*?<\/initvar>/gi,()=>block)
  }
  function visit(value) {
    if(!value||typeof value!=='object')return
    if(value.greeting===true){
      const index=value.swipeId||0
      for(const key of ['text','sourceText','projectionText','displayText','templateInputSource'])if(typeof value[key]==='string')value[key]=rewrite(value[key],index)
      if(Array.isArray(value.swipes))value.swipes=value.swipes.map((text,index)=>rewrite(text,index))
      return
    }
    for(const child of Object.values(value))visit(child)
  }
  for(const key of ['messages','timeline','rollbackUndo','promptTemplateInput'])visit(chat[key])
}

/** Preview executes with detached state and an RPC allowlist, never the live session. */
export function createLiveCardUpdate({readGlobals = async () => ({}), readWorldBook, writeGate} = {}) {
  const previews = new Map(), cache = new Map()
  const runtime = createServerTemplateRuntime({ readOnly: true, maxSessions: 2, timeoutMs: 15000, rpc: async (method, args) => {
    const snapshot = previews.get(args.sessionId)
    if (!snapshot) throw Error('人物卡更新预览已结束')
    if (method === 'getFullPromptTemplateState') return clone(snapshot)
    if (method === 'saveFullPromptTemplateState') {
      snapshot.state = Array.isArray(args.state?.changes) ? applyTemplateStateChanges(snapshot.state, args.state.changes) : clone(args.state)
      return { updated: true, state: clone(snapshot.state) }
    }
    if (method === 'saveFullPromptTemplateSettings') { snapshot.environment.extension_settings.EjsTemplate = clone(args.settings); return {updated:true,settings:args.settings} }
    if (method === 'saveFullPromptTemplateGlobals') { snapshot.environment.extension_settings.variables.global = clone(args.variables); return {updated:true,variables:args.variables} }
    if (method === 'countFullTemplateTokens') return {tokens: Math.ceil(args.text.length / 3)}
    if (method === 'getFullTemplateWorldbook') {
      const books = snapshot.environment.worldbooks, book = books[args.name] || (args.name === 'current' ? Object.values(books)[0] : undefined)
      if (!book) throw Error('预览中未绑定此世界书：' + args.name)
      return {worldbook:projectTavernHelperWorldbook(inspectWorldBookDocument(book))}
    }
    throw Error('更新预览不能执行外部写入或命令：' + method)
  } })
  // A game that keeps no copy reads the live library; only a frozen game uses its own.
  async function worldbookDocument(chat, card) {
    if (chat.openingWorldbookSnapshot?.document !== undefined) return chat.openingWorldbookSnapshot.document
    if (typeof readWorldBook !== 'function' || !chat.cardPath) return card.character_book
    const record = await readWorldBook(chat, card).catch(() => null)
    return record?.document ?? record?.view?.raw ?? card.character_book
  }

  async function preview(chat, card, action, globals = undefined) {
    globals ??= await readGlobals()
    const id = 'card-update:' + randomUUID(), world = card.name || 'card'
    const document = await worldbookDocument(chat, card)
    const state = projectFullPromptTemplateState(chat)
    state.sessionId = id
    const snapshot = { state, environment: {
      characters: [{...clone(card),data:{...clone(card),extensions:{...card.extensions,world}}}],this_chid:'0',name1:userNameOf(chat),name2:card.name,
      world_names:[world],selected_world_info:[],worldbooks:{[world]:document ? exportSillyTavernWorldBook(document) : {entries:{}}},
      extension_settings:{EjsTemplate:{enabled:true},variables:{global:clone(globals)}},dsh:{regexScripts:[],settling:false}
    } }
    previews.set(id, snapshot)
    try {
      const engine = runtime.forSession(id)
      const scopes = {global:clone(globals),local:clone(chat.variables || {}),initial:clone(chat.promptTemplateInitialVariables || {}),message:lastTavernHelperVariables(chat.messages) || {}}
      return await action(async template => {
        const result = await engine.renderProjection(template, {scopes,runType:'render'})
        if (!result.ok) throw Error('人物卡模板预检失败：' + result.error)
        return result.text
      })
    } finally { runtime.cancel(id); previews.delete(id) }
  }
  async function initialDefaults(chat, card) {
    const document = await worldbookDocument(chat, card)
    const entries = document ? inspectWorldBookDocument(document).entries.filter(entry => entry.enabled && /\[initvar\]/i.test(entry.comment || entry.title)) : []
    // Match the selected opening, not necessarily first_mes.
    const greeting = chat.messages.find(message => message.greeting)
    const openings = [card.first_mes, ...(card.alternate_greetings || [])]
    const opening = openings[greeting?.swipeId || 0] || card.first_mes || ''
    const block = String(opening).match(/<initvar>([\s\S]*?)<\/initvar>/i)
    const sources = block ? [block[1]] : entries.map(entry => entry.content)
    return await preview(chat, card, async render => {
      let value = {}
      for (let source of sources) {
        if (source.includes('<%')) source = await render(source)
        // MVU reads <initvar> with its macros substituted ({{user}} may key the player's own entry).
        source = resolveRuntimeMacroText(source, { charName: card.name, macroState: { ...chat.macroState, userName: userNameOf(chat) } }).text
        source = source.replace(/^\s*```[^\n]*\n|\n```\s*$/g, '').trim()
        if (!source) continue
        const parsed = parseYaml(source, {maxAliasCount:50})
        if (!object(parsed)) throw Error('人物卡初始变量必须为对象')
        value = {...value,...parsed}
      }
      return value
    })
  }
  // The game on the updated card: its saves upgraded (migrateCardSnapshots), its opening's <initvar> refreshed. Throws
  // only when the updated card's initial variables cannot be read; the game then keeps the card it has.
  async function prepare(chat, card) {
    const defaults = await initialDefaults(chat, card)
    const plans = runnablePlans(card.extensions?.dsh_tavern?.stateMigrations)
    const migrated = clone(chat)
    // Explicit resource reload refreshes ordinary display formatting. Keep real
    // template output and processing markers: replaying EJS could repeat effects.
    for (const message of migrated.messages || []) {
      if (typeof message.tavernPluginData?.template_display?.formattingText === 'string') {
        delete message.tavernPluginData.template_display
      }
    }
    migrated.cardStateMigrationIds = plans.map(plan => plan.id)
    const selected=chat.messages.find(message=>message.greeting)?.swipeId||0
    const states=[];states[selected]=defaults
    const greeting=chat.messages.find(message=>message.greeting)
    for(let index=0;index<(greeting?.swipes?.length||0);index++)if(index!==selected){
      states[index]=await initialDefaults({...chat,messages:[{greeting:true,swipeId:index}]},card)
    }
    refreshOpeningInitvar(migrated,states)
    // The refreshed <initvar> is part of every later round's stage prefix: carry the stage records the
    // game already had over to the new prefix, as an imported save does, so its rounds keep their scenes.
    rebindImportedStage(chat, migrated, () => {})
    migrateCardSnapshots(migrated, defaults, plans, writeGate ? writeGate(card, migrated) : undefined)
    migrated.cardStateDefaults = clone(defaults)
    return migrated
  }
  const liveStatusRules = rules => persistentStatusDeclarations(rules).map(({ rule }) => rule).filter(rule => /<%/.test(rule.replaceString))
  const needsHistory = (chat, options) => !!chat.cardContextRevision && liveStatusRules(options.regexScripts || []).length > 0
  async function project(chat, card, display, options) {
    if (!chat.cardContextRevision) return display
    const rules = options.regexScripts || []
    const live = new Set(liveStatusRules(rules))
    if (!live.size) return display
    const vars = lastTavernHelperVariables(chat.messages)
    const globals = await readGlobals()
    const key = hash([globals,chat.id,chat.cardContextRevision,rules,vars,chat.variables,chat.openingWorldbookSnapshot,chat.messages.at(-1)?.turn])
    let pending = cache.get(key)
    if (!pending) {
      pending = preview(chat, card, async render => {
        const rendered = []
        for (const rule of rules) rendered.push(live.has(rule) ? {...rule,replaceString:await render(rule.replaceString)} : rule)
        return rendered
      }, globals)
      cache.set(key,pending)
      pending.catch(() => cache.delete(key))
      while(cache.size > 8) cache.delete(cache.keys().next().value)
    }
    const rendered = await pending
    // Remove the authored status fragment before projecting its rendered form.
    // Their contents differ for EJS; matching only rendered HTML leaks raw EJS into prose.
    const cleaned = projectPersistentStatusView(chat.messages, display.projections, {...options,allowStaticStatus:true})
    return {...display,...projectPersistentStatusView(chat.messages, cleaned.projections, {...options,regexScripts:rendered,allowStaticStatus:true})}
  }
  return {prepare,project,needsHistory,dispose:()=>runtime.dispose()}
}
