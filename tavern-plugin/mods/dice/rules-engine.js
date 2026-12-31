// The rules engine of format dsh-rules v2 (README.md): a card declares the variables its rules own, its tables and
// the actions the story can take, as data. The model only says which action happened and with what parameters; the
// engine checks it may happen, rolls with a recorded seed, does every sum and returns a short result. It keeps no
// numbers of its own: the state is the game's variables plus this branch's records newer than them, and a reply's
// records are written into its variables when it settles (check-tool.js checkSettlement).
// Pure functions: the same rules, state, request, seed and choice give the same record, byte for byte.
import { evaluate, formulaNames, FORMULA_FUNCTIONS, parseFormula } from './check-expr.js'
import { CHECK_SHOWS, seededDraw } from './check-engine.js'

export const RULES_FORMAT = 'dsh-rules'
// What the model is told on an awaiting record (fixed, the same for every card).
export const AWAITING_STOP = '把这些选项用平常的话告诉玩家，然后停笔等他选；不要替他选。'
// …when one of them is a condition the manager reports (a choice by gm): the player hears what it asks of him first.
export const AWAITING_STOP_GM = '把这些选项和标着 by gm 的条件用平常的话告诉玩家，然后停笔等他选；不要替他选。他回复后用 op=choose 交上他的选择，by gm 的条件由你照他的回复和故事判断后一起交上。'
// …when the roll is a teammate's: the manager decides for them now, having seen the dice and what each value does.
export const awaitingStopTeammate = who => '这是' + who + '自己的选择，不问玩家：看清骰面和每个取值换来什么（preview），按' + who + '的性格和处境，在这条回复里接着用 op=choose 替' + who + '交上（标着 by gm 的条件照故事判断一起交上），再照结果往下写。'
const NAME = /^[A-Za-z_\u4e00-\u9fff][\w\u4e00-\u9fff]*$/
const MAX_RULES_BYTES = 256 * 1024
// Variable path segments the rules may not name: MVU's own data and prototype names.
const FORBIDDEN_SEGMENTS = new Set(['schema', 'display_data', 'delta_data', '__proto__', 'prototype', 'constructor'])
const ITEM_KINDS = 'int, options, table, set, pick, keyOf, among, text or type boolean'
// How good an outcome is for the player (outcomes[].tone): its colour, seal and sound on the stage.
export const TONES = Object.freeze(['great', 'good', 'mixed', 'bad', 'terrible'])
const NEEDS = ['>=', '>', '<=', '<', '==']
const READS = ['sum', 'highest', 'lowest'], FOLDS = ['sum', 'max', 'min']
const LOOK = /^[A-Za-z][\w-]{0,31}$/
// The read dice groups of a prepared action, beside its values (scope.read answers read(group) from them).
const READ = Symbol('read')

function fail(path, message) { throw new Error(path + ': ' + message) }
function formula(path, source) {
  try { return parseFormula(source) } catch (error) { fail(path, error.message) }
}
const optionalFormula = (path, source) => source === undefined || source === null ? null : formula(path, source)
function text(path, value, optional) {
  if (optional && value === undefined) return undefined
  if (typeof value !== 'string' || !value.trim()) fail(path, 'must be non-empty text')
  return value
}
// How much of a variable the player is told, written the way upstream's rules engine reads it (a card exported from here
// must open there): secret keeps a value from the player - true (told that it changed, not to what; its name shows, its
// value is ？？？; change rows carry masked) or "unlisted" (kept everywhere, its name not shown either; change rows carry
// secret) - and internal: true (the rules' own bookkeeping: a phase, a counter that drives the story) leaves it shown
// where the card shows it (its pages, the variable panel) but tells no change of it in a record card, note or notice; a
// ruling that changed nothing else shows nothing. A secret variable is already kept from the player; drop internal.
function secrecy(path, value, internal) {
  const secret = value === undefined || value === false ? false : value === true || value === 'unlisted' ? value : fail(path, 'must be true or "unlisted"')
  if (internal === undefined || internal === false) return { secret, internal: false }
  if (internal !== true) fail(path.replace(/\.secret$/, '.internal'), 'must be true')
  if (secret) fail(path.replace(/\.secret$/, '.internal'), 'a secret variable is already kept from the player; drop internal')
  return { secret, internal: true }
}
// A change row's flag for what the player is told of it (secrecy).
const changeSecrecy = row => row.secret === 'unlisted' ? { secret: true } : row.secret ? { masked: true } : row.internal ? { internal: true } : {}
function plain(path, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'must be an object')
  return value
}
// "text with {formula} parts" -> [text | tree], rendered with the action's values.
function template(path, value) {
  if (value === undefined) return null
  return text(path, value).split(/(\{[^{}]*\})/).filter(Boolean).map(part => part.startsWith('{') ? formula(path, part.slice(1, -1)) : part)
}
function render(parts, scope) {
  return parts ? parts.map(part => typeof part === 'string' ? part : String(evaluate(part, scope))).join('') : undefined
}
const templateTrees = parts => (parts || []).filter(part => typeof part !== 'string')
function variablePath(path, value) {
  if (typeof value !== 'string' || !/^(\/[^/~]+)+$/.test(value)) fail(path, 'must be a variable path under stat_data, e.g. "/agent/hp" (no ~ in names)')
  if (value.slice(1).split('/').some(segment => segment.startsWith('$') || FORBIDDEN_SEGMENTS.has(segment))) fail(path, 'may not name MVU metadata ($…, schema) or prototype names')
  return value
}
const primitive = value => typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))

// A meter (meter: true) is one value "current/cap" ("2/3"): two whole numbers, the current within min (0 unless written)
// and the cap. Its cap is a number or formula the rules work out (cap; read-only then), else the number kept, within max.
const METER = /^(-?\d+)\/(-?\d+)$/
const parseMeter = value => { const match = typeof value === 'string' ? METER.exec(value) : null; return match ? { cur: Number(match[1]), cap: Number(match[2]) } : null }
const meterText = (cur, cap) => cur + '/' + cap
// The values one variable (or one field of its entries) may take: values, initial, min and max (formulas), integer (whole
// numbers only), strict (a write out of range refuses the action instead of being clamped) and, on a variable, meter and
// cap. Entries of a set may each start differently: initial is then one value per entry name.
function valueSpec(at, row, label, entries = null, field = false) {
  if (row.values !== undefined && (!Array.isArray(row.values) || !row.values.length || !row.values.every(primitive))) fail(at + '.values', 'must list the values it may take')
  for (const name of ['integer', 'meter', 'strict']) if (row[name] !== undefined && typeof row[name] !== 'boolean') fail(at + '.' + name, 'must be true or false')
  const meter = row.meter === true
  if (meter && field) fail(at + '.meter', 'a meter is a variable of its own, not a field')
  if (meter && row.values !== undefined) fail(at + '.values', 'a meter takes whole numbers "current/cap", not listed values')
  if (row.cap !== undefined && !meter) fail(at + '.cap', 'belongs to a meter (meter: true)')
  if (row.cap !== undefined && row.max !== undefined) fail(at + '.max', 'with cap the rules work the cap out; max limits a cap that is kept (no cap)')
  const cap = optionalFormula(at + '.cap', row.cap)
  const blank = meter ? meterText(0, typeof row.cap === 'number' ? row.cap : 0) : 0
  const initial = row.initial ?? (row.values ? row.values[0] : blank)
  const fits = value => meter ? Boolean(parseMeter(value)) : primitive(value) && !(row.integer === true && typeof value === 'number' && !Number.isInteger(value))
  if (!(fits(initial) || (entries && initial && typeof initial === 'object' && Object.entries(initial).every(([key, value]) => entries.includes(key) && fits(value))))) {
    fail(at + '.initial', (meter ? 'must be "current/cap" in whole numbers, e.g. "0/3"' : row.integer === true ? 'must be a whole number' : 'must be a value') + (entries ? ', or one per entry' : ''))
  }
  return { label, values: row.values ? [...row.values] : null, initial, blank, min: optionalFormula(at + '.min', row.min), max: optionalFormula(at + '.max', row.max),
    integer: meter || row.integer === true, meter, cap, strict: row.strict === true, source: { min: row.min, max: row.max, cap: row.cap },
    // typed: what it holds is told (an initial value, bounds, whole numbers); left untold it may hold any value.
    typed: meter || row.integer === true || row.initial !== undefined || row.min !== undefined || row.max !== undefined }
}

/** Validate a card's v2 rules once and compile their formulas. Errors name the path the author has to fix. */
export function compileRulesV2(source) {
  plain('rules', source)
  if (source.format !== RULES_FORMAT || source.version !== 2) fail('rules', 'format must be "' + RULES_FORMAT + '" with version 2')
  if (JSON.stringify(source).length > MAX_RULES_BYTES) fail('rules', 'is larger than ' + MAX_RULES_BYTES / 1024 + ' KB')
  const names = new Map()
  const claim = (path, id) => {
    if (!NAME.test(id) || FORMULA_FUNCTIONS.includes(id) || id === 'key' || id === 'outcome') fail(path, 'is not a usable name')
    if (names.has(id)) fail(path, id + ' is already declared at ' + names.get(id))
    names.set(id, path)
  }
  const sets = {}
  for (const [id, values] of Object.entries(source.sets || {})) {
    claim('sets.' + id, id)
    if (!Array.isArray(values) || !values.length || values.some(value => typeof value !== 'string' || !value) || new Set(values).size !== values.length) fail('sets.' + id, 'must list distinct names')
    sets[id] = Object.freeze([...values])
  }
  const tables = {}
  for (const [id, rows] of Object.entries(source.tables || {})) {
    claim('tables.' + id, id)
    plain('tables.' + id, rows)
    if (!Object.keys(rows).length) fail('tables.' + id, 'list at least one row')
    for (const [row, columns] of Object.entries(rows)) {
      for (const [column, value] of Object.entries(plain('tables.' + id + '.' + row, columns))) if (!primitive(value)) fail('tables.' + id + '.' + row + '.' + column, 'must be a number, text or true/false')
    }
    tables[id] = rows
  }
  const paths = []
  const ownPath = (path, value) => {
    variablePath(path, value)
    const clash = paths.find(([other]) => other === value || other.startsWith(value + '/') || value.startsWith(other + '/'))
    if (clash) fail(path, value + ' overlaps ' + clash[0] + ' (' + clash[1] + ')')
    paths.push([value, path])
    return value
  }
  // party: the characters who each keep their own copy of some variables (agents, staff), one object per member under
  // party.path keyed by name; player is the player's own: a fixed key, or "{{user}}" for the name the player goes by in this
  // game (bindPlayer, from the game's user name). A variable with per: "member" has a path inside a member
  // (/特工/<who>/资质保证); an action that reads or writes one takes who (the member acting, the player by default), and its
  // formulas read player, the player's own key.
  let party = null
  if (source.party !== undefined) {
    const row = plain('party', source.party)
    if (typeof row.player !== 'string' || !row.player.trim() || /[/~]/.test(row.player) || row.player.startsWith('$') || FORBIDDEN_SEGMENTS.has(row.player)) fail('party.player', 'must name the player\'s own member (no / or ~)')
    if (row.initial !== undefined && (!row.initial || typeof row.initial !== 'object' || Array.isArray(row.initial))) fail('party.initial', 'must be the object a new member starts as (the fields the rules do not own)')
    party = Object.freeze({ path: ownPath('party.path', row.path), label: row.label === undefined ? '成员' : text('party.label', row.label), player: row.player, initial: structuredClone(row.initial ?? {}) })
    claim('party', 'who'); claim('party', 'members'); claim('party', 'player'); claim('party', 'party')
  }
  const memberPaths = []
  const memberPath = (path, value) => {
    variablePath(path, value)
    const clash = memberPaths.find(([other]) => other === value || other.startsWith(value + '/') || value.startsWith(other + '/'))
    if (clash) fail(path, value + ' overlaps ' + clash[0] + ' (' + clash[1] + ')')
    memberPaths.push([value, path])
    return value
  }
  // spread: the entries of a variable whose path has {key}, each claiming its own path.
  const pathOf = (at, row, spread = null) => {
    const own = claimer => spread ? (spread.forEach(key => claimer(at + '.path', row.path.replace(SPREAD, key))), row.path) : claimer(at + '.path', row.path)
    if (typeof row.path === 'string' && row.path.includes(SPREAD) && !spread) fail(at + '.path', SPREAD + ' spreads the entries of a variable over a fixed set (keys naming a set, no fields)')
    if (row.per === undefined) return { path: own(ownPath), per: null }
    if (row.per !== 'member') fail(at + '.per', 'is "member" or left out')
    if (!party) fail(at + '.per', 'a variable per member needs party')
    const rel = own(memberPath)
    return { path: party.path + '/' + party.player + rel, rel, per: 'member' }
  }
  const bound = new Set(['key'])
  const state = {}
  for (const [id, row] of Object.entries(plain('state', source.state || {}))) {
    const at = 'state.' + id
    claim(at, id)
    plain(at, row)
    const keys = row.keys === undefined ? null : row.keys === '*' ? '*' : sets[row.keys] ? row.keys : fail(at + '.keys', 'names no set (or "*" for entries that are not fixed)')
    const label = row.label === undefined ? id : text(at + '.label', row.label)
    // An entry with fields (a staff member's skill and pay) is one object per entry: /staff/<name>/<field>.
    let fields = null
    if (row.fields !== undefined) {
      if (!keys) fail(at + '.fields', 'fields belong to a variable with entries (keys)')
      if (row.initial !== undefined || row.values !== undefined || row.min !== undefined || row.max !== undefined) fail(at, 'with fields, initial, values, min and max are written per field')
      fields = {}
      for (const [field, spec] of Object.entries(plain(at + '.fields', row.fields))) {
        if (!NAME.test(field)) fail(at + '.fields.' + field, 'is not a usable name')
        fields[field] = valueSpec(at + '.fields.' + field, plain(at + '.fields.' + field, spec), spec.label === undefined ? field : text(at + '.fields.' + field + '.label', spec.label), null, true)
      }
      if (!Object.keys(fields).length) fail(at + '.fields', 'list at least one field')
    }
    // base: a table whose rows are entries the variable has without the save holding them (a catalogue's fixed items);
    // the save holds only the entries added or changed in play, which read over the table's row.
    let base = null
    if (row.base !== undefined) {
      if (keys !== '*' || !fields) fail(at + '.base', 'a base table belongs to a variable with entries (keys "*") and fields')
      if (!tables[row.base]) fail(at + '.base', 'names no table')
      for (const [entry, columns] of Object.entries(tables[row.base])) for (const column of Object.keys(columns)) if (!Object.hasOwn(fields, column)) fail(at + '.base', 'row ' + entry + ' has ' + column + ', which is not one of the fields')
      base = row.base
    }
    const spec = fields ? { values: null, initial: null, blank: null, min: null, max: null, integer: false, meter: false, cap: null, strict: false, source: {}, typed: false } : valueSpec(at, row, label, keys && keys !== '*' ? sets[keys] : null)
    // A meter's cap reads as <id>Cap in formulas (qa[key] the current, qaCap[key] the cap).
    if (spec.meter) claim(at, id + 'Cap')
    // changeLabel: what a change to this variable is called to the player (「职能条已标格」); {key} stands for the entry's name.
    const changeLabel = text(at + '.changeLabel', row.changeLabel, true)
    if (changeLabel?.includes('{key}') && !keys) fail(at + '.changeLabel', '{key} needs a variable with entries (keys)')
    const spread = typeof row.path === 'string' && row.path.includes(SPREAD) ? (keys && keys !== '*' && !fields && row.path.split(SPREAD).length === 2 ? sets[keys] : fail(at + '.path', SPREAD + ' spreads the entries of a variable over a fixed set (keys naming a set, no fields), once in the path')) : null
    state[id] = { id, ...pathOf(at, row, spread), spread: !!spread, label, changeLabel, keys, entries: keys && keys !== '*' ? sets[keys] : null, fields, base, ...spec, ...secrecy(at + '.secret', row.secret, row.internal) }
  }
  const read = {}
  // A read variable is a path, or {path, per: "member"} for one each member has (whether this member's interview is done).
  for (const [id, spec] of Object.entries(source.read || {})) {
    claim('read.' + id, id)
    read[id] = { id, ...pathOf('read.' + id, spec && typeof spec === 'object' ? spec : { path: spec }) }
  }
  const derived = {}
  for (const [id, row] of Object.entries(source.derived || {})) {
    const at = 'derived.' + id
    claim(at, id)
    plain(at, row)
    derived[id] = { id, ...pathOf(at, row), label: row.label === undefined ? id : text(at + '.label', row.label), value: formula(at + '.value', row.value), ...secrecy(at + '.secret', row.secret, row.internal) }
  }
  // meters: each formula name of a meter - its id reads the current, <id>Cap the cap.
  const meters = Object.fromEntries(Object.values(state).filter(row => row.meter).flatMap(row => [[row.id, { id: row.id, part: 'cur' }], [row.id + 'Cap', { id: row.id, part: 'cap' }]]))
  const global = new Set([...Object.keys(state), ...Object.keys(meters), ...Object.keys(read), ...Object.keys(derived), ...Object.keys(sets), ...Object.keys(tables), ...(party ? ['who', 'members', 'player', 'party'] : [])])
  const check = (at, tree, known) => { for (const name of formulaNames(tree)) if (!known.has(name) && !FORMULA_FUNCTIONS.includes(name)) fail(at, 'reads unknown name ' + name) }
  for (const row of Object.values(state)) for (const spec of [row, ...Object.values(row.fields || {})]) for (const tree of [spec.min, spec.max, spec.cap].filter(Boolean)) check('state.' + row.id, tree, new Set([...global, ...bound]))
  for (const row of Object.values(derived)) check('derived.' + row.id, row.value, global)
  const order = derivedOrder(derived)
  // readers: name -> the variables whose range (min, max, cap) or derived value reads it, so a change is checked together
  // with what it bears on (rulesConstraints); a derived value passes its own change on.
  const readers = {}
  const reads = (id, tree) => { for (const name of formulaNames(tree)) if (name !== 'key' && global.has(name)) (readers[name] ??= new Set()).add(id) }
  for (const row of Object.values(state)) for (const spec of [row, ...Object.values(row.fields || {})]) for (const tree of [spec.min, spec.max, spec.cap].filter(Boolean)) reads(row.id, tree)
  for (const row of Object.values(derived)) reads(row.id, row.value)
  const actions = {}
  for (const [id, row] of Object.entries(plain('actions', source.actions || {}))) {
    if (!NAME.test(id)) fail('actions.' + id, 'is not a usable name')
    actions[id] = compileAction('actions.' + id, id, plain('actions.' + id, row), { sets, tables, state, read, global, check, party })
  }
  if (!Object.keys(actions).length) fail('actions', 'declare at least one action')
  return Object.freeze({ format: RULES_FORMAT, name: text('rules.name', source.name), guide: text('rules.guide', source.guide, true), sets, tables, state, read, derived, order, actions, party,
    meters, readers: Object.fromEntries(Object.entries(readers).map(([name, ids]) => [name, [...ids]])) })
}

// party.player "{{user}}": the player's own member is keyed by the name the player goes by in the game.
export const PLAYER_BY_USER = '{{user}}'
const boundRules = new WeakMap()
/** The rules of one game: a party whose player is "{{user}}" gets the game's user name as the player's key; others are as they are. */
export function bindPlayer(rules, userName) {
  if (rules?.party?.player !== PLAYER_BY_USER) return rules
  const name = String(userName ?? '').trim()
  if (!name || name.length > 40 || /[/~\u0000-\u001f]/.test(name) || name.startsWith('$') || FORBIDDEN_SEGMENTS.has(name)) throw new Error('The player\'s name ' + JSON.stringify(name) + ' cannot key the player\'s ' + rules.party.label + ': give the player a name of at most 40 characters, without / or ~')
  let byName = boundRules.get(rules)
  if (!byName) boundRules.set(rules, byName = new Map())
  if (!byName.has(name)) {
    const at = row => row.per === 'member' ? { ...row, path: rules.party.path + '/' + name + row.rel } : row
    const each = rows => Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, at(row)]))
    byName.set(name, Object.freeze({ ...rules, party: Object.freeze({ ...rules.party, player: name }), state: each(rules.state), read: each(rules.read) }))
  }
  return byName.get(name)
}
// The rules as one member sees them: its variables at its own paths, their changes named after it (a teammate's changes read
// 「樱羽艾玛·欺瞒资质保证」; the player's keep their plain names).
const memberRules = new WeakMap()
function rulesFor(rules, who) {
  if (!rules.party || who === rules.party.player) return rules
  let byWho = memberRules.get(rules)
  if (!byWho) memberRules.set(rules, byWho = new Map())
  if (!byWho.has(who)) {
    const at = row => row.per === 'member' ? { ...row, path: rules.party.path + '/' + who + row.rel } : row
    const state = Object.fromEntries(Object.entries(rules.state).map(([id, row]) => [id, row.per === 'member'
      ? { ...at(row), member: who, label: who + '·' + row.label, ...(row.changeLabel ? { changeLabel: who + '·' + row.changeLabel } : {}) } : row]))
    byWho.set(who, Object.freeze({ ...rules, state, read: Object.fromEntries(Object.entries(rules.read).map(([id, row]) => [id, at(row)])) }))
  }
  return byWho.get(who)
}

// A dice expression: dice written NdS (N and S whole numbers, or a formula in brackets: (n)d(weapon.sides); a lone dS is
// one die), joined by the formula language ("1d6 + 4d100 + 3", "max(2d6, 2d6)", "2d6 + rating[stat]"). Each NdS reads
// as the sum of its dice; the group's name reads as the expression's value and the record keeps every die.
const ROLL_TERM = '#'
const DICE_TERM = /(?<![\w\u4e00-\u9fff.)\]'])(\d+|\([^()]*\))?d(\d+|\([^()]*\))(?![\w\u4e00-\u9fff(])/g
const unwrap = source => source.startsWith('(') ? source.slice(1, -1) : source
function renameIds(tree, rename) {
  if (!tree || typeof tree !== 'object') return tree
  if (Array.isArray(tree)) return tree.map(item => renameIds(item, rename))
  const next = Object.fromEntries(Object.entries(tree).map(([key, value]) => [key, renameIds(value, rename)]))
  if (next.n === 'id') next.v = rename(next.v)
  return next
}
// The expression as the player reads it: a sum of dice and numbers resolved ("1d8 + 3" for "(w.n)d(w.sides) + mod");
// anything else as written.
function rollText(spec, scope, termScope) {
  const parts = []
  const walk = (tree, sign) => {
    if (tree.n === 'bin' && (tree.op === '+' || tree.op === '-')) return walk(tree.a, sign) && walk(tree.b, tree.op === '-' ? -sign : sign)
    if (tree.n === 'id' && tree.v.startsWith(ROLL_TERM)) {
      const term = spec.terms[Number(tree.v.slice(1))], count = evaluate(term.count, scope)
      parts.push([sign, count + 'd' + evaluate(term.sides, scope)])
      return true
    }
    if ([...formulaNames(tree)].some(name => name.startsWith(ROLL_TERM))) return false
    const value = evaluate(tree, termScope)
    if (typeof value !== 'number') return false
    if (value !== 0) parts.push([value < 0 ? -sign : sign, String(Math.abs(value))])
    return true
  }
  if (!walk(spec.roll, 1)) return spec.source
  return parts.map(([sign, text], index) => (index ? (sign < 0 ? ' - ' : ' + ') : sign < 0 ? '-' : '') + text).join('')
}
function compileRoll(at, source) {
  if (typeof source !== 'string' || !source.trim()) fail(at, 'must be a dice expression, e.g. "1d6 + 4d100 + 3"')
  const terms = []
  const replaced = source.replace(DICE_TERM, (_, count, sides) => {
    terms.push({ count: formula(at, unwrap(count ?? '1')), sides: formula(at, unwrap(sides)) })
    return ' __roll' + (terms.length - 1) + '__ '
  })
  if (!terms.length) fail(at, 'has no dice: write them as NdS, e.g. 2d6, d8 or (n)d(sides)')
  return { roll: renameIds(formula(at, replaced), name => /^__roll\d+__$/.test(name) ? ROLL_TERM + name.slice(6, -2) : name), terms, source }
}

// Derived values in the order they can be computed: one reading another follows it; a cycle is the author's to break.
function derivedOrder(derived) {
  const order = [], state = new Map()
  const visit = (id, trail) => {
    if (state.get(id) === 'done') return
    if (state.get(id) === 'open') fail('derived.' + id, 'depends on itself through ' + [...trail, id].join(' → '))
    state.set(id, 'open')
    for (const name of formulaNames(derived[id].value)) if (derived[name]) visit(name, [...trail, id])
    state.set(id, 'done')
    order.push(id)
  }
  for (const id of Object.keys(derived)) visit(id, [])
  return order
}

function compileAction(path, id, row, { sets, tables, state, read, global, check, party }) {
  const own = new Set()
  const claim = (at, name) => {
    if (!NAME.test(name || '')) fail(at, 'needs an id that is a usable name')
    if (global.has(name) || own.has(name) || FORMULA_FUNCTIONS.includes(name) || name === 'key' || name === 'outcome') fail(at, name + ' is already a name of these rules; pick another name')
    own.add(name)
  }
  const params = Object.entries(row.params || {}).map(([name, spec]) => { claim(path + '.params.' + name, name); return compileItem(path + '.params.' + name, name, plain(path + '.params.' + name, spec), { sets, tables, state }) })
  const dice = {}
  for (const [name, spec] of Object.entries(row.dice || {})) {
    const at = path + '.dice.' + name
    claim(at, name)
    plain(at, spec)
    if (spec.mark !== undefined && (!Array.isArray(spec.mark) || !spec.mark.length || !spec.mark.every(face => Number.isInteger(face) && face >= 1 && face <= 1000))) fail(at + '.mark', 'must be a list of faces, e.g. [3]')
    if (spec.markColor !== undefined && (spec.mark === undefined || typeof spec.markColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(spec.markColor))) fail(at + '.markColor', 'must be a #rrggbb colour next to mark')
    // What the stage is told about the group: its marked faces, its look (a set of dice the skin dresses) and its turn
    // in the throw (order: the same number throws together, the smaller first).
    if (spec.look !== undefined && (typeof spec.look !== 'string' || !LOOK.test(spec.look))) fail(at + '.look', 'must be a short name, e.g. "sponsor"')
    if (spec.order !== undefined && !(Number.isInteger(spec.order) && spec.order >= 1 && spec.order <= 9)) fail(at + '.order', 'must be a whole number from 1 to 9')
    const look = { ...(spec.mark ? { mark: [...spec.mark] } : {}), ...(spec.markColor ? { markColor: spec.markColor } : {}), ...(spec.look ? { look: spec.look } : {}), ...(spec.order ? { order: spec.order } : {}) }
    if (spec.roll !== undefined) {
      if (spec.count !== undefined || spec.sides !== undefined) fail(at, 'give either roll or count and sides')
      if (spec.read !== undefined || spec.adjusted !== undefined || spec.cancel !== undefined) fail(at + '.read', 'a dice expression reads as its value; read belongs to a group of count and sides')
      dice[name] = { ...compileRoll(at + '.roll', spec.roll), ...look }
    } else dice[name] = { count: formula(at + '.count', spec.count), sides: formula(at + '.sides', spec.sides), ...look, ...compileRead(at, spec) }
  }
  // A step is ["name", "formula"], or a fold over entries: {name, each, sum|max|min, when?} works the formula out for each
  // entry name of `each` (read as `key`) for which `when` holds and adds them up (sum) or keeps the largest (max) or the
  // smallest (min) - e.g. revenue = the sales times the price of every product on sale; the most any teammate earned.
  // A max or min over no entry is null.
  const compileStep = (key, step) => {
    if (step && typeof step === 'object' && !Array.isArray(step)) {
      const at = path + '.' + key + '.' + step.name, folds = FOLDS.filter(fold => step[fold] !== undefined)
      claim(at, step.name)
      if (folds.length !== 1) fail(at, 'a step over entries has one of sum, max or min')
      return { name: step.name, each: formula(at + '.each', step.each), fold: folds[0], of: formula(at + '.' + folds[0], step[folds[0]]), when: optionalFormula(at + '.when', step.when) }
    }
    if (!Array.isArray(step) || step.length !== 2) fail(path + '.' + key, 'each step is ["name", "formula"] or {name, each, sum|max|min, when}')
    claim(path + '.' + key + '.' + step[0], step[0])
    return { name: step[0], value: formula(path + '.' + key + '.' + step[0], step[1]) }
  }
  const steps = (key, list) => (list || []).map(step => compileStep(key, step))
  const before = steps('let', row.let)
  // A requirement may hold for each member listed (for, as on an effect): each of them, as that member sees the game.
  const rules = (key, list) => (list || []).map((rule, index) => {
    const at = path + '.' + key + '.' + index
    if (plain(at, rule).for !== undefined && (key !== 'require' || !party)) fail(at + '.for', key === 'require' ? 'a requirement for each member needs party' : 'only a requirement (require) is checked for each member')
    return { when: formula(at + '.when', rule.when), message: template(at + '.message', rule.message), for: optionalFormula(at + '.for', rule.for) }
  })
  const require = rules('require', row.require)
  // The choices are a sequence: a step among them is worked out from the choices before it, and a choice that reads a
  // choice still open waits for a later ask (a roll's bonus decided only after the player said how a die counts).
  const sequence = (row.choices || []).map((spec, index) => {
    if (Array.isArray(spec) || (spec && typeof spec === 'object' && spec.id === undefined && spec.name !== undefined)) {
      const step = compileStep('choices', spec)
      return { ...step, reads: [...[step.value, step.each, step.of, step.when].filter(Boolean).reduce((names, tree) => formulaNames(tree, names), new Set())] }
    }
    plain(path + '.choices.' + index, spec)
    claim(path + '.choices.' + index, spec.id)
    const choice = compileItem(path + '.choices.' + spec.id, spec.id, spec, { sets, tables, state })
    if (choice.kind === 'text' || choice.kind === 'among') fail(choice.path, 'a choice is not ' + (choice.kind === 'text' ? 'free text' : 'among names a formula gives') + '; give it options')
    if (spec.by !== undefined && !['player', 'gm'].includes(spec.by)) fail(choice.path + '.by', 'must be player or gm')
    const trees = [choice.when, choice.min, choice.max, choice.default, ...templateTrees(choice.hint)].filter(tree => tree && typeof tree === 'object')
    // whenOnly: the names only its when reads - a choice open in the same ask that it reads there only makes it a follow-up
    // shown beside that choice (walkChoices), not a later ask.
    const reads = trees.reduce((names, tree) => formulaNames(tree, names), new Set()), rest = trees.filter(tree => tree !== choice.when).reduce((names, tree) => formulaNames(tree, names), new Set())
    return { ...choice, by: spec.by || 'player', reads: [...reads], whenOnly: [...reads].filter(name => !rest.has(name)) }
  })
  const choices = sequence.filter(item => item.kind)
  const after = steps('then', row.then)
  const ensure = rules('ensure', row.ensure)
  const outcomes = (row.outcomes || []).map((outcome, index) => {
    const at = path + '.outcomes.' + index
    plain(at, outcome)
    if (outcome.show !== undefined && !CHECK_SHOWS.includes(outcome.show)) fail(at + '.show', 'must be one of ' + CHECK_SHOWS.join(', '))
    if (outcome.tone !== undefined && !TONES.includes(outcome.tone)) fail(at + '.tone', 'must be one of ' + TONES.join(', '))
    const when = optionalFormula(at + '.when', outcome.when)
    return { id: text(at + '.id', outcome.id), label: text(at + '.label', outcome.label), when, reads: when ? [...formulaNames(when)] : [],
      text: template(at + '.text', outcome.text), stop: template(at + '.stop', outcome.stop), ...(outcome.show ? { show: outcome.show } : {}), ...(outcome.tone ? { tone: outcome.tone } : {}) }
  })
  if (outcomes.length && outcomes.at(-1).when !== null) fail(path + '.outcomes', 'the last outcome is the default and has no when')
  const effects = (row.effects || []).map((effect, index) => {
    const at = path + '.effects.' + index
    plain(at, effect)
    const target = state[effect.var] || fail(at + '.var', 'names no state variable' + (Object.keys(state).length ? '; state: ' + Object.keys(state).join(', ') : ''))
    if (target.keys && effect.key === undefined && effect.each === undefined) fail(at, effect.var + ' has entries: give key or each')
    if (!target.keys && (effect.key !== undefined || effect.each !== undefined)) fail(at, effect.var + ' has no entries: no key or each')
    const how = ['add', 'set', 'remove'].filter(name => effect[name] !== undefined && effect[name] !== false)
    if (how.length !== 1) fail(at, 'give exactly one of add, set or remove')
    // changeLabel: what this effect's change is called to the player, over the variable's (「恢复{key}资质保证」: the same variable is also spent elsewhere); {key} as on a variable.
    const changeLabel = text(at + '.changeLabel', effect.changeLabel, true)
    if (changeLabel?.includes('{key}') && !target.keys) fail(at + '.changeLabel', '{key} needs a variable with entries (keys)')
    if (effect.remove !== undefined && !(effect.remove === true && target.keys === '*')) fail(at + '.remove', 'removes an entry of a variable whose entries are not fixed (keys "*")')
    if (target.fields && !effect.remove && !Object.hasOwn(target.fields, effect.field ?? '')) fail(at + '.field', effect.var + ' has fields: name one of ' + Object.keys(target.fields).join(', '))
    if ((!target.fields || effect.remove) && effect.field !== undefined) fail(at + '.field', target.fields ? 'remove takes the whole entry, no field' : effect.var + ' has no fields')
    // for: the members this effect is done for, one after another (every teammate's assurances restored); who reads each.
    if (effect.for !== undefined && target.per !== 'member') fail(at + '.for', effect.var + ' is not kept per member')
    // part: "cap" changes a meter's cap (one the rules do not work out); add and set change its current otherwise.
    if (effect.part !== undefined) {
      if (effect.part !== 'cap') fail(at + '.part', 'is "cap" or left out')
      if (!target.meter) fail(at + '.part', effect.var + ' is not a meter (meter: true)')
      if (target.cap) fail(at + '.part', effect.var + '\'s cap is worked out by the rules (cap), not changed by an effect')
      if (effect.remove !== undefined) fail(at + '.part', 'remove takes the whole entry')
    }
    return { var: target.id, field: effect.field ?? null, part: effect.part === 'cap' ? 'cap' : 'cur', for: optionalFormula(at + '.for', effect.for), key: optionalFormula(at + '.key', effect.key), each: optionalFormula(at + '.each', effect.each), add: optionalFormula(at + '.add', effect.add),
      set: optionalFormula(at + '.set', effect.set), remove: effect.remove === true, when: optionalFormula(at + '.when', effect.when), strict: effect.strict === true, changeLabel }
  })
  const report = (row.report || []).map((entry, index) => {
    const at = path + '.report.' + index
    plain(at, entry)
    const value = formula(at + '.value', entry.value), when = optionalFormula(at + '.when', entry.when)
    // for: a line told for each member listed (each one's standing), as that member sees the game; when keeps the members it holds for.
    if (entry.for !== undefined && !party) fail(at + '.for', 'a line for each member needs party')
    if (entry.for !== undefined && (entry.main !== undefined || entry.target !== undefined || entry.steps !== undefined)) fail(at + '.for', 'a line for each member is a plain line: no main, target or steps')
    // The main line (main: true) is the number the check is about, told large; its target is what it is held against.
    if (entry.main !== undefined && entry.main !== true) fail(at + '.main', 'is true or left out')
    let target = null
    if (entry.target !== undefined) {
      if (entry.main !== true) fail(at + '.target', 'belongs to the main line (main: true)')
      plain(at + '.target', entry.target)
      if (!NEEDS.includes(entry.target.need)) fail(at + '.target.need', 'must be one of ' + NEEDS.join(' '))
      target = { label: text(at + '.target.label', entry.target.label), value: formula(at + '.target.value', entry.target.value), need: entry.target.need }
    }
    // steps: how the number came about, [{label, value, when?}]: the first is where it starts (the dice as read), each
    // later one adds its value (a cause striking dice gives a negative one); they add up to value, or the action fails.
    if (entry.steps !== undefined && (!Array.isArray(entry.steps) || entry.steps.length < 2 || entry.steps.length > 8)) fail(at + '.steps', 'lists 2 to 8 steps, e.g. [{"label": "掷出", "value": "raw"}, {"label": "倦怠", "value": "-burn"}]')
    const steps = (entry.steps || []).map((step, index) => {
      plain(at + '.steps.' + index, step)
      if (index === 0 && step.when !== undefined) fail(at + '.steps.0.when', 'the first step is where the number starts: it always holds')
      return { label: text(at + '.steps.' + index + '.label', step.label), value: formula(at + '.steps.' + index + '.value', step.value), when: optionalFormula(at + '.steps.' + index + '.when', step.when) }
    })
    return { id: text(at + '.id', entry.id), label: text(at + '.label', entry.label), value, when, for: optionalFormula(at + '.for', entry.for), secret: entry.secret === true, ...(entry.main ? { main: true } : {}), target, steps,
      reads: [...[value, when, entry.for === undefined ? null : formula(at + '.for', entry.for), target?.value, ...steps.flatMap(step => [step.value, step.when])].filter(Boolean).reduce((names, tree) => formulaNames(tree, names), new Set())] }
  })
  if (report.filter(entry => entry.main).length > 1) fail(path + '.report', 'only one line is the main one')
  if (row.tags !== undefined && (!Array.isArray(row.tags) || row.tags.length > 6)) fail(path + '.tags', 'must list at most 6 texts, e.g. ["难度 {dc}"]')
  const tags = (row.tags || []).map((tag, index) => template(path + '.tags.' + index, tag))
  const hidden = row.hidden === undefined || row.hidden === false ? null : formula(path + '.hidden', row.hidden)
  if (row.by !== undefined && !['player', 'gm'].includes(row.by)) fail(path + '.by', 'must be player or gm')
  // page: the card's own page (pages[].id) that performs this ruling on the stage in place of its record card - a ruling
  // without dice, whose changes the page shows the way it shows them anyway (a sheet's boxes marked and struck).
  if (row.page !== undefined && (typeof row.page !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(row.page))) fail(path + '.page', 'must be the id of one of the card\'s pages, e.g. "status"')
  if (row.page !== undefined && Object.keys(dice).length) fail(path + '.page', 'a ruling with dice is thrown on the stage; only a ruling without dice is performed by a page')
  // internal: the whole ruling is the rules' bookkeeping (a mission starts, a week turns): no record card or note tells the
  // player its changes - the action-level form of a variable's internal: true.
  if (row.internal !== undefined && row.internal !== false && row.internal !== true) fail(path + '.internal', 'must be true')
  if (row.internal === true && Object.keys(dice).length) fail(path + '.internal', 'a ruling with dice is thrown on the stage; only a ruling without dice is internal')
  if (row.internal === true && row.page !== undefined) fail(path + '.internal', 'a ruling a page performs is shown; drop internal or page')
  // perform: the name of the performance the skin draws for this ruling (the skin's dsh.dice option performances names its
  // page); the card names what happened, the skin how it looks. A skin without it shows the stage's notice of the changes.
  if (row.perform !== undefined && (typeof row.perform !== 'string' || !row.perform.trim() || [...row.perform].length > 24)) fail(path + '.perform', 'must name a performance in 1-24 characters, e.g. "任务报告"')
  if (row.perform !== undefined && (row.page !== undefined || row.internal === true)) fail(path + '.perform', 'a ruling is performed by the skin (perform) or by a card page (page), and an internal one not at all: keep one')
  // enlist: the action brings a new member into the party (who names it, a name not taken yet); its variables start at their initial values.
  if (row.enlist !== undefined && row.enlist !== false && row.enlist !== true) fail(path + '.enlist', 'must be true')
  if (row.enlist === true && !party) fail(path + '.enlist', 'enlisting a member needs party')
  const action = { ...(row.enlist === true ? { enlist: true } : {}), ...(row.page !== undefined ? { page: row.page } : {}), ...(row.perform !== undefined ? { perform: row.perform } : {}), ...(row.internal === true ? { internal: true } : {}), id, path, label: text(path + '.label', row.label), title: template(path + '.title', row.title), summary: text(path + '.summary', row.summary, true), by: row.by || 'gm',
    when: optionalFormula(path + '.when', row.when), params, paramOrder: paramOrder(params, own), dice, before, require, sequence, choices, after, ensure, outcomes, effects, report, tags, hidden,
    text: template(path + '.text', row.text), stop: template(path + '.stop', row.stop) }
  // Every name a formula reads must be declared; a typo is the author's to fix, found when the card is checked.
  const known = new Set([...global, ...own, 'key', 'outcome'])
  if (action.when) check(path + '.when', action.when, global)
  // What the action reads as its member (an effect done for several members reads each of them, not the actor; when the
  // action is open reads the actor's, the player's for an action of the whole party).
  const reads = new Set()
  // What is read for each member (an effect, requirement or report line with for) reads that member's, and so does a step
  // only they read: neither makes the action one member's.
  const forTrees = new Set([...effects.filter(effect => effect.for).flatMap(effect => [effect.key, effect.each, effect.add, effect.set, effect.when]),
    ...require.filter(rule => rule.for).flatMap(rule => [rule.when, ...templateTrees(rule.message)]),
    ...report.filter(entry => entry.for).flatMap(entry => [entry.value, entry.when])].filter(Boolean))
  const stepTrees = new Map([...before, ...sequence.filter(item => !item.kind), ...after].map(step => [step.name, [step.value, step.each, step.of, step.when].filter(Boolean)]))
  const memberSteps = (() => {
    const named = trees => trees.reduce((names, tree) => formulaNames(tree, names), new Set())
    const shared = new Set(), queue = []
    const visit = names => { for (const name of names) if (stepTrees.has(name) && !shared.has(name)) { shared.add(name); queue.push(name) } }
    const allTrees = [...require.flatMap(rule => [rule.when, rule.for, ...templateTrees(rule.message)]), ...ensure.flatMap(rule => [rule.when, ...templateTrees(rule.message)]),
      ...outcomes.flatMap(outcome => [outcome.when, ...templateTrees(outcome.text), ...templateTrees(outcome.stop)]),
      ...effects.flatMap(effect => [effect.key, effect.each, effect.add, effect.set, effect.when, effect.for]),
      ...report.flatMap(entry => [entry.value, entry.when, entry.for, entry.target?.value, ...entry.steps.flatMap(step => [step.value, step.when])]),
      ...templateTrees(action.text), ...templateTrees(action.stop), ...templateTrees(action.title), ...tags.flatMap(templateTrees), hidden,
      ...Object.values(dice).flatMap(spec => [spec.read?.than, spec.adjusted, ...(spec.cancel || []).map(row => row.count)]),
      ...[...params, ...choices].flatMap(item => [item.when, item.min, item.max, item.default, item.among, ...templateTrees(item.hint)]),
      ...sequence.filter(item => item.kind).flatMap(item => [item.when])].filter(tree => tree && typeof tree === 'object')
    visit(named(allTrees.filter(tree => !forTrees.has(tree))))
    while (queue.length) visit(named(stepTrees.get(queue.shift())))
    return new Set([...stepTrees.keys()].filter(name => !shared.has(name)))
  })()
  for (const name of memberSteps) for (const tree of stepTrees.get(name)) forTrees.add(tree)
  for (const [at, tree] of [
    ...[...before, ...sequence.filter(item => !item.kind), ...after].flatMap(step => [step.value, step.each, step.of, step.when].filter(Boolean).map(tree => [path + '.' + step.name, tree])),
    ...[...require, ...ensure].flatMap(rule => [[path + '.require', rule.when], ...templateTrees(rule.message).map(tree => [path + '.message', tree])]),
    ...outcomes.flatMap(outcome => [outcome.when, ...templateTrees(outcome.text), ...templateTrees(outcome.stop)].filter(Boolean).map(tree => [path + '.outcomes.' + outcome.id, tree])),
    ...effects.flatMap(effect => [effect.key, effect.each, effect.add, effect.set, effect.when, effect.for].filter(Boolean).map(tree => [path + '.effects', tree])),
    ...report.flatMap(entry => [entry.value, entry.when, entry.target?.value, ...entry.steps.flatMap(step => [step.value, step.when])].filter(Boolean).map(tree => [path + '.report.' + entry.id, tree])),
    ...[...templateTrees(action.text), ...templateTrees(action.stop), ...templateTrees(action.title), ...tags.flatMap(templateTrees), ...(hidden ? [hidden] : [])].map(tree => [path, tree]),
    ...Object.entries(dice).flatMap(([name, spec]) => [spec.read?.than, spec.adjusted, ...(spec.cancel || []).map(row => row.count)].filter(Boolean).map(tree => [path + '.dice.' + name, tree])),
    ...[...require, ...report].filter(row => row.for).map(row => [path + (row.message ? '.require' : '.report.' + row.id), row.for]),
    ...[...params, ...choices].flatMap(item => [item.when, item.min, item.max, item.default, item.among, ...templateTrees(item.hint)].filter(tree => tree && typeof tree === 'object').map(tree => [item.path, tree])),
    ...Object.values(dice).flatMap(spec => spec.terms ? [[path + '.dice', spec.roll], ...spec.terms.flatMap(term => [[path + '.dice', term.count], [path + '.dice', term.sides]])] : [[path + '.dice', spec.count], [path + '.dice', spec.sides]])
  ]) {
    if (!forTrees.has(tree)) formulaNames(tree, reads)
    check(at, tree, new Set([...known, ...Object.values(dice).flatMap(spec => (spec.terms || []).map((_, index) => ROLL_TERM + index))]))
    for (const call of readCalls(tree)) if (call.args.length !== 1 || call.args[0].n !== 'id' || !dice[call.args[0].v]?.read) fail(at, 'read() takes the name of one of this action\'s dice groups that has read' + (Object.keys(dice).some(name => dice[name].read) ? ': ' + Object.keys(dice).filter(name => dice[name].read).join(', ') : ''))
  }
  // An action of one member (it takes who): it reads or writes a variable kept per member, or enlists one.
  if (party) {
    const perMember = name => state[name]?.per === 'member' || read[name]?.per === 'member'
    action.member = action.enlist === true || reads.has('who') || [...reads].some(perMember) || effects.some(effect => !effect.for && perMember(effect.var)) ||
      [...params, ...choices].some(item => item.kind === 'keyOf' && perMember(item.of))
  }
  return Object.freeze(action)
}
// The parameters in the order they are read: one whose when, range, default or names read another parameter follows it,
// whatever order the card writes them in. A parameter reading itself through others, or reading a name worked out only
// after the parameters (a dice group, a step, a choice), is the author's to fix, found when the card is checked.
function paramOrder(params, own) {
  const byId = new Map(params.map(param => [param.id, param])), order = [], seen = new Map()
  const visit = (param, trail) => {
    if (seen.get(param.id) === 'done') return
    if (seen.get(param.id) === 'open') fail(param.path, 'parameters read each other in a circle: ' + [...trail.slice(trail.indexOf(param.id)), param.id].join(' → ') + '; one of them must not read the next')
    seen.set(param.id, 'open')
    const trees = [param.when, param.min, param.max, param.default, param.among].filter(tree => tree && typeof tree === 'object')
    for (const name of trees.reduce((names, tree) => formulaNames(tree, names), new Set())) {
      if (byId.has(name)) visit(byId.get(name), [...trail, param.id])
      else if (own.has(name)) fail(param.path, 'reads ' + name + ', which this action works out only after its parameters (a dice group, a step or a choice); a parameter reads the game and the other parameters')
    }
    seen.set(param.id, 'done')
    order.push(param)
  }
  for (const param of params) visit(param, [])
  return order
}
function readCalls(tree, calls = []) {
  if (tree.n === 'call' && tree.f === 'read') calls.push(tree)
  for (const child of [tree.a, tree.b, tree.c, tree.o, tree.k, ...(tree.args || [])]) if (child && typeof child === 'object') readCalls(child, calls)
  return calls
}

// How a group of dice is read (dice.<group>.read): sum, highest or lowest (one die counts), or a count of the dice whose
// face is listed ({count: [3]}) or meets a comparison ({count: ">= 8"}, the right side a formula). read(group) is that
// value, and the record marks each die kept or dropped, so the stage shows which dice made the number. adjusted (a
// formula, with a count of listed faces) is the count after the player's changes: as many dice turn as the difference.
// cancel (a count of listed faces too) lists what the rules strike out before that: [{label, count}], e.g. Burnout
// striking one 3 a point; that many counted dice, front first, are flagged cancelled and the record names each cause.
function compileRead(at, spec) {
  const countOnly = (name, message) => { if (spec[name] !== undefined) fail(at + '.' + name, message) }
  if (spec.read === undefined || READS.includes(spec.read)) {
    for (const name of ['adjusted', 'cancel']) countOnly(name, 'belongs to a group read as a count ({count: [faces]})')
    return spec.read === undefined ? {} : { read: { how: spec.read } }
  }
  const count = spec.read && typeof spec.read === 'object' && !Array.isArray(spec.read) ? spec.read.count : undefined
  if (Array.isArray(count) && count.length && count.every(face => Number.isInteger(face) && face >= 1 && face <= 1000)) {
    if (spec.cancel !== undefined && (!Array.isArray(spec.cancel) || !spec.cancel.length || spec.cancel.length > 6)) fail(at + '.cancel', 'lists 1 to 6 causes, e.g. [{"label": "倦怠", "count": "burn"}]')
    const cancel = (spec.cancel || []).map((row, index) => {
      plain(at + '.cancel.' + index, row)
      const tree = formula(at + '.cancel.' + index + '.count', row.count)
      return { label: text(at + '.cancel.' + index + '.label', row.label), count: tree, reads: [...formulaNames(tree)] }
    })
    return { read: { how: 'count', faces: [...count] }, ...(spec.adjusted !== undefined ? { adjusted: formula(at + '.adjusted', spec.adjusted) } : {}), ...(cancel.length ? { cancel } : {}) }
  }
  const match = typeof count === 'string' ? /^\s*(>=|<=|>|<|==|!=)(.+)$/.exec(count) : null
  if (!match) fail(at + '.read', 'is sum, highest, lowest, {count: [faces]} or {count: ">= n"}')
  for (const name of ['adjusted', 'cancel']) countOnly(name, 'belongs to a group read as a count of listed faces ({count: [faces]})')
  return { read: { how: 'count', op: match[1], than: formula(at + '.read.count', match[2].trim()) } }
}
const COMPARE = { '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '<': (a, b) => a < b, '==': (a, b) => a === b, '!=': (a, b) => a !== b }
// A pool read: its value and each die kept or dropped (highest / lowest keep the first die of that face).
function readPool(read, faces, scope) {
  if (read.how === 'sum') return { value: faces.reduce((total, face) => total + face, 0), flags: faces.map(() => 'kept') }
  if (read.how === 'highest' || read.how === 'lowest') {
    if (!faces.length) return { value: 0, flags: [] }
    const best = read.how === 'highest' ? Math.max(...faces) : Math.min(...faces), at = faces.indexOf(best)
    return { value: best, flags: faces.map((_, index) => index === at ? 'kept' : 'dropped') }
  }
  const than = read.faces ? null : evaluate(read.than, scope)
  const flags = faces.map(face => (read.faces ? read.faces.includes(face) : COMPARE[read.op](face, than)) ? 'kept' : 'dropped')
  return { value: flags.filter(flag => flag === 'kept').length, flags }
}
// The faces after the player changed the count to `to`: dropped dice turn to the first listed face (front first), kept
// ones to the lowest unlisted face (back first); each turned die is flagged changed, with its face after in `after`.
function adjustPool(listed, sides, read, faces, to) {
  if (typeof to !== 'number' || !Number.isFinite(to)) throw new Error('adjusted must give a number, got ' + JSON.stringify(to))
  const flags = [...read.flags], after = [...faces]
  let left = Math.max(0, Math.min(faces.length, to)) - read.value
  const off = Array.from({ length: sides }, (_, index) => index + 1).find(face => !listed.includes(face))
  for (let index = 0; left > 0 && index < faces.length; index++) if (flags[index] === 'dropped') { flags[index] = 'changed'; after[index] = listed[0]; left-- }
  for (let index = faces.length - 1; left < 0 && off !== undefined && index >= 0; index--) if (flags[index] === 'kept') { flags[index] = 'changed'; after[index] = off; left++ }
  return flags.includes('changed') ? { flags, after } : null
}

// The counted dice the rules strike out (dice.<group>.cancel), cause by cause, front first: the read after it
// ({value, flags}) and the causes that struck any ([{label, count}]), or null when none did.
function cancelPool(cancel, read, scope) {
  const flags = [...read.flags], causes = []
  let value = read.value
  for (const row of cancel) {
    const want = evaluate(row.count, scope)
    if (!Number.isInteger(want) || want < 0) throw new Error('cancel ' + row.label + ' must give a whole number of dice, got ' + JSON.stringify(want))
    let struck = 0
    for (let index = 0; struck < want && index < flags.length; index++) if (flags[index] === 'kept') { flags[index] = 'cancelled'; struck++ }
    if (struck) causes.push({ label: row.label, count: struck })
    value -= struck
  }
  return causes.length ? { read: { value, flags }, causes } : null
}
// The faces once the rules' cancellations are known (all of them on a settled record; on an awaiting one each group
// whose cancel reads nothing still open) and each group's read after them.
function struckFaces(action, prepared, unknown) {
  let faces = prepared.faces
  const reads = { ...prepared.values[READ] }
  for (const [name, spec] of Object.entries(action.dice)) {
    if (!spec.cancel || !faces[name] || spec.cancel.some(row => row.reads.some(id => unknown.has(id)))) continue
    const struck = cancelPool(spec.cancel, reads[name], prepared.scope)
    if (!struck) continue
    reads[name] = struck.read
    faces = { ...faces, [name]: { ...faces[name], flags: struck.read.flags, cancel: struck.causes } }
  }
  return { faces, reads }
}

// A parameter (given by the model with the action) or a choice (made by the player after it): int {min,max,default},
// options {id: label | {label, hint?, ...attributes}} (hint: what the option does, said beside the confirm), table (a row of a table; its columns are attributes), set (one name of
// a set), pick (names of a set, repeats allowed), keyOf (an entry a variable has now), text {max} (a short name, e.g.
// a new entry) or type boolean. Any of them may carry when: given only when it holds.
function compileItem(path, id, row, { sets, tables, state }) {
  const base = { id, path, label: row.label === undefined ? id : text(path + '.label', row.label), hint: template(path + '.hint', row.hint), when: optionalFormula(path + '.when', row.when) }
  if (row.int) {
    plain(path + '.int', row.int)
    return { ...base, kind: 'int', min: formula(path + '.int.min', row.int.min), max: formula(path + '.int.max', row.int.max), default: optionalFormula(path + '.int.default', row.int.default) }
  }
  if (row.options || row.table) {
    let options
    if (row.table) options = Object.fromEntries(Object.entries(tables[row.table] || fail(path + '.table', 'names no table')).map(([value, columns]) => [value, { ...columns, label: typeof columns.label === 'string' ? columns.label : value }]))
    else {
      options = {}
      for (const [value, option] of Object.entries(plain(path + '.options', row.options))) options[value] = typeof option === 'string' ? { label: option } : { ...plain(path + '.options.' + value, option), label: text(path + '.options.' + value + '.label', option.label), ...(option.hint === undefined ? {} : { hint: text(path + '.options.' + value + '.hint', option.hint) }) }
      if (!Object.keys(options).length) fail(path + '.options', 'list at least one option')
    }
    if (row.default !== undefined && !Object.hasOwn(options, row.default)) fail(path + '.default', 'is not an option')
    return { ...base, kind: 'options', options, defaultValue: row.default ?? null }
  }
  if (row.set) return { ...base, kind: 'set', set: sets[row.set] ? row.set : fail(path + '.set', 'names no set'), defaultValue: row.default ?? null }
  if (row.pick) {
    plain(path + '.pick', row.pick)
    return { ...base, kind: 'pick', set: sets[row.pick.set] ? row.pick.set : fail(path + '.pick.set', 'names no set'), min: formula(path + '.pick.min', row.pick.min ?? 0), max: formula(path + '.pick.max', row.pick.max) }
  }
  if (row.keyOf) return { ...base, kind: 'keyOf', of: state[row.keyOf]?.keys ? row.keyOf : fail(path + '.keyOf', 'names no state variable with entries') }
  // among: one of the names a formula gives as the action sees the game now (a list, or a map's entry names) - names the
  // save need not hold yet (the three abilities an agent's anomaly starts with: union(keys(abilities), keys(start[anomaly]))).
  if (row.among !== undefined) return { ...base, kind: 'among', among: formula(path + '.among', row.among) }
  if (row.text) {
    // free: a passage written into a variable (a dossier), never an entry's name: up to 2000 characters, lines and any
    // punctuation allowed. Without it the text is a short name that may become an entry (no / or ~, up to 200).
    const { max = 40, free = false } = plain(path + '.text', row.text), limit = free === true ? 2000 : 200
    if (free !== true && free !== false) fail(path + '.text.free', 'must be true or false')
    if (!Number.isInteger(max) || max < 1 || max > limit) fail(path + '.text.max', 'must be a whole number from 1 to ' + limit)
    return { ...base, kind: 'text', max, free }
  }
  if (row.type === 'boolean') return { ...base, kind: 'boolean', defaultValue: row.default === true }
  return fail(path, 'is one of ' + ITEM_KINDS)
}

// A keyed variable over a fixed set may spread its entries: a path with {key} (/{key}成长/已标) keeps each entry at its
// own path, so the entries sit with the other variables of their kind instead of in one object.
const SPREAD = '{key}'
/** Where one entry of a keyed variable is kept, from the variable's path (or a member's relative path). */
export const entryPath = (row, base, key) => row.spread ? base.replace(SPREAD, key) : base + '/' + key
const rowValue = (node, row, base) => row.spread ? Object.fromEntries(row.entries.flatMap(key => { const value = at(node, entryPath(row, base, key)); return value === undefined ? [] : [[key, value]] })) : at(node, base)
// Which part of a variable a change path is: '' the whole value, an entry's name, or null when the path is not this variable's.
function entryOf(row, path, base) {
  if (row.spread) return row.entries.find(key => path === entryPath(row, base, key)) ?? null
  if (path === base) return ''
  return row.keys && path.startsWith(base + '/') ? path.slice(base.length + 1) : null
}
function at(node, path) {
  for (const part of path.slice(1).split('/')) node = node && typeof node === 'object' && Object.hasOwn(node, part) ? node[part] : undefined
  return node
}
const entryInitial = (row, key) => row.initial && typeof row.initial === 'object' ? row.initial[key] ?? row.blank : row.initial

// What is wrong with a value a variable (or field) holds, or null: its kind (a number, text, true/false, as its initial
// value; any, when the rules tell neither an initial value nor bounds), a meter's "whole/whole" form ('type'), a whole number, one of its listed values ('range').
function misfit(spec, value, key) {
  if (spec.meter) return parseMeter(value) ? null : 'type'
  if (spec.values) return spec.values.includes(value) ? null : spec.values.some(listed => typeof listed === typeof value) ? 'range' : 'type'
  if (!spec.typed) return null
  const kind = typeof entryInitial(spec, key)
  if (kind === 'number' ? !(typeof value === 'number' && Number.isFinite(value)) : typeof value !== kind) return 'type'
  return spec.integer && !Number.isInteger(value) ? 'range' : null
}
// The kind of value a variable takes, in the player's words (bounds apart).
function kindText(spec, key) {
  if (key === null && spec.initial && typeof spec.initial === 'object') key = Object.keys(spec.initial)[0]
  if (spec.meter) return '"当前/上限"，两边是整数'
  if (spec.values) return spec.values.map(value => JSON.stringify(value)).join('、') + ' 之一'
  if (!spec.typed) return '数字、文字或 true/false'
  const kind = typeof entryInitial(spec, key)
  return kind === 'number' ? (spec.integer ? '整数' : '数字') : kind === 'boolean' ? 'true 或 false' : '文字'
}
// A stat_data pointer the way the variable panel shows it: 特工 › 高坂月 › 嘉奖.
const readablePath = pointer => pointer.replace(/^\/stat_data/, '').slice(1).split('/').join(' › ')
// A value the rules read in a shape they cannot read: the action is refused, and the message says how to mend it.
function problemText(problem) {
  const where = readablePath(problem.path)
  return where + '（' + problem.path + '）现在是 ' + JSON.stringify(problem.value) + '，应为' + problem.allowed + '。在变量面板把 ' + where + ' 改成' + problem.allowed + '（如 ' + JSON.stringify(problem.example) + '），或更新人物卡。'
}
const fieldDefaults = row => Object.fromEntries(Object.entries(row.fields).map(([field, spec]) => [field, spec.initial]))

/**
 * The rules' state read from the game's settled variables (stat_data): a variable the save does not have yet starts at
 * its initial value (a derived one is computed), entries of a "*" variable are the object's own keys ($-keys are MVU's
 * metadata, not entries), and a read-only variable the save lacks is null.
 */
export function readRulesState(rules, variables) {
  const problems = [], values = readState(rules, variables, problems)
  if (problems.length) throw new Error('规则读到的变量形状不对，这次没有执行：\n' + problems.map(problemText).join('\n'))
  return values
}
// The state as readRulesState reads it; a value in a shape the rules cannot read is listed in `problems` ({path, rule,
// value, allowed, example}) and read as its initial value.
function readState(rules, variables, problems) {
  const values = {}
  for (const row of Object.values(rules.state)) if (row.per !== 'member') values[row.id] = readRow(rules, row, rowValue(variables, row, row.path), problems, row.path)
  for (const row of Object.values(rules.read)) if (row.per !== 'member') values[row.id] = at(variables, row.path) ?? null
  // Each member's own variables: the members are the party's entries (the player is always one, from its initial values).
  if (rules.party) {
    const table = at(variables, rules.party.path), names = Object.keys(table && typeof table === 'object' ? table : {}).filter(key => !key.startsWith('$'))
    values[MEMBERS] = Object.fromEntries([...new Set([rules.party.player, ...names])].map(name => [name, readMember(rules, table?.[name], problems, rules.party.path + '/' + name)]))
  }
  for (const id of rules.order) {
    const row = rules.derived[id], held = name => at(variables, row.per === 'member' ? rules.party.path + '/' + name + row.rel : row.path)
    const value = (held, view) => held === undefined ? evaluate(row.value, scopeOf(rules, null, view, {})) : held
    // A member's own derived value (this agent's career end) is computed as that member sees the game.
    if (row.per === 'member') for (const name of Object.keys(values[MEMBERS])) values[MEMBERS][name] = { ...values[MEMBERS][name], [id]: value(held(name), viewOf(rules, values, name)) }
    else values[id] = value(held(), viewOf(rules, values))
  }
  return values
}
// One variable's value as the rules read it: missing starts at its initial value, a keyed one is one value per entry.
// With `problems` (and `base`, where the value sits) a held value is checked first (misfit).
function readRow(rules, row, value, problems = null, base = '') {
  const held = (spec, key, value, path) => {
    const rule = problems && value !== undefined ? misfit(spec, value, key) : null
    if (!rule) return value
    const initial = entryInitial(spec, key)
    problems.push({ path: '/stat_data' + path, rule, value, allowed: kindText(spec, key), example: initial })
    return initial
  }
  if (!row.keys) return value === undefined ? row.initial : held(row, null, value, base)
  const keys = row.keys === '*' ? Object.keys(value && typeof value === 'object' ? value : {}).filter(key => !key.startsWith('$')) : rules.sets[row.keys]
  const table = row.base ? rules.tables[row.base] : {}, names = [...new Set([...Object.keys(table), ...keys])]
  const entry = key => value && typeof value === 'object' && value[key] !== undefined ? value[key] : undefined
  return Object.fromEntries(names.map(key => [key, row.fields ? { ...fieldDefaults(row), ...table[key], ...Object.fromEntries(Object.entries(entry(key) ?? {}).filter(([field]) => Object.hasOwn(row.fields, field))
    .map(([field, value]) => [field, held(row.fields[field], null, value, entryPath(row, base, key) + '/' + field)])) }
    : held(row, key, entry(key), entryPath(row, base, key)) ?? entryInitial(row, key)]))
}
// A member's own variables read from its object in the party (undefined: a new member, everything at its initial value).
function readMember(rules, member, problems = null, base = '') {
  const own = {}
  for (const row of Object.values(rules.state)) if (row.per === 'member') own[row.id] = readRow(rules, row, rowValue(member, row, row.rel), problems, base + row.rel)
  for (const row of Object.values(rules.read)) if (row.per === 'member') own[row.id] = at(member, row.rel) ?? null
  return own
}
// The state keeps each member's own variables apart (MEMBERS: name -> {id: value}); an action reads them as one member
// sees the game: the shared values with that member's own over them, who (its name), members (every member's name) and
// party (every member's own values by name: party[key]['commend'] is that member's, to weigh one member against the others).
const MEMBERS = '$members'
function viewOf(rules, state, who = rules.party?.player, members) {
  if (!rules.party) return state
  const view = { ...state, ...(state[MEMBERS][who] ?? readMember(rules, undefined)), who, player: rules.party.player, members: members ?? Object.keys(state[MEMBERS]), party: state[MEMBERS] }
  return view
}
// The object a new member is inserted as: the party's initial fields with every variable of its own at its initial value.
function memberSkeleton(rules) {
  const member = structuredClone(rules.party.initial)
  const put = (path, value) => {
    const parts = path.slice(1).split('/'), parent = parts.slice(0, -1).reduce((node, key) => (node[key] && typeof node[key] === 'object') ? node[key] : (node[key] = {}), member)
    const last = parts.at(-1)
    if (value && typeof value === 'object' && parent[last] && typeof parent[last] === 'object') parent[last] = { ...parent[last], ...value }
    else if (parent[last] === undefined) parent[last] = value
  }
  for (const row of Object.values(rules.state).filter(row => row.per === 'member')) {
    if (row.spread) { for (const key of row.entries) put(entryPath(row, row.rel, key), entryInitial(row, key)); continue }
    put(row.rel, row.keys ? Object.fromEntries((row.keys === '*' ? [] : rules.sets[row.keys]).map(key => [key, entryInitial(row, key)])) : row.initial)
  }
  return member
}

/** The state after `records` (newer than the variables it was read from): each change row's final value by its path. */
export function foldRecords(rules, state, records) {
  const next = structuredClone(state)
  const rows = [...Object.values(rules.state), ...Object.values(rules.derived)].filter(row => row.per !== 'member')
  const mine = [...Object.values(rules.state), ...Object.values(rules.derived)].filter(row => row.per === 'member')
  const apply = (target, row, key, change) => {
    if (key === '') { if (Object.hasOwn(change, 'to')) target[row.id] = change.to; return }
    // One field of an entry (/员工/老周/skill): the entry keeps its other fields.
    const cut = row.fields ? key.indexOf('/') : -1
    if (cut >= 0) {
      const entry = key.slice(0, cut), field = key.slice(cut + 1)
      if (Object.hasOwn(row.fields, field) && Object.hasOwn(change, 'to')) target[row.id] = { ...target[row.id], [entry]: { ...(target[row.id]?.[entry] ?? fieldDefaults(row)), [field]: change.to } }
      return
    }
    if (Object.hasOwn(change, 'to')) target[row.id] = { ...target[row.id], [key]: change.to }
    else { target[row.id] = { ...target[row.id] }; delete target[row.id][key] }
  }
  for (const record of records) for (const change of Array.isArray(record?.changes) ? record.changes : []) {
    if (typeof change?.path !== 'string') continue
    if (rules.party && change.path.startsWith(rules.party.path + '/')) {
      // A member's own variable, or a member enlisted whole (its path is the member itself).
      const [name, ...rest] = change.path.slice(rules.party.path.length + 1).split('/'), path = rest.length ? '/' + rest.join('/') : ''
      if (!path) { if (Object.hasOwn(change, 'to')) next[MEMBERS][name] = readMember(rules, change.to); else delete next[MEMBERS][name]; continue }
      const row = mine.find(item => entryOf(item, path, item.rel) !== null)
      if (!row) continue
      next[MEMBERS][name] ??= readMember(rules, undefined)
      apply(next[MEMBERS][name], row, entryOf(row, path, row.rel), change)
      continue
    }
    const row = rows.find(item => entryOf(item, change.path, item.path) !== null)
    if (row) apply(next, row, entryOf(row, change.path, row.path), change)
  }
  return next
}

// A meter read in a formula: its current (qa) or its cap (qaCap), one number per entry of a keyed one.
function meterPart(row, value, part) {
  const one = (value, key) => {
    const meter = parseMeter(value)
    if (!meter) throw new Error(row.label + (key === null ? '' : '·' + key) + ' must be "current/cap" in whole numbers, e.g. "2/3", not ' + JSON.stringify(value))
    return meter[part]
  }
  return row.keys ? Object.fromEntries(Object.entries(value ?? {}).map(([key, entry]) => [key, one(entry, key)])) : one(value, null)
}
function scopeOf(rules, action, state, values) {
  const items = action ? [...action.params, ...action.choices] : []
  return {
    read(node) {
      const read = values[READ]?.[node.v]
      if (!read) throw new Error('read(' + node.v + ') is not known here')
      return read.value
    },
    get(name) {
      if (Object.hasOwn(values, name)) return values[name]
      if (rules.meters && Object.hasOwn(rules.meters, name)) return meterPart(rules.state[rules.meters[name].id], state[rules.meters[name].id], rules.meters[name].part)
      if (Object.hasOwn(state, name)) return state[name]
      if (Object.hasOwn(rules.sets, name)) return rules.sets[name]
      if (Object.hasOwn(rules.tables, name)) return rules.tables[name]
      throw new Error('the rules read ' + name + ' before working it out: a fault in this card\'s rules, not in the values given, so other values will not help')
    },
    attr(name, key) {
      const item = items.find(row => row.id === name), option = item?.kind === 'options' ? item.options[values[name]] : null
      if (!option || !Object.hasOwn(option, key)) throw new Error(name + '.' + key + ' is not declared')
      return option[key]
    }
  }
}

// An entry name that comes from the story (a new relation, a bought item) becomes a variable path segment: it must stay one.
function entryName(row, key) {
  if (row.entries) {
    if (!row.entries.includes(key)) throw new Error(row.label + ' has no entry ' + JSON.stringify(key) + '; entries: ' + row.entries.join(', '))
    return key
  }
  if (typeof key !== 'string' || !key.trim() || key.length > 80 || /[/~]/.test(key) || key.startsWith('$') || FORBIDDEN_SEGMENTS.has(key)) throw new Error(row.label + ': ' + JSON.stringify(key) + ' cannot name an entry (1–80 characters, no / or ~)')
  // MVU's insert reads a key of only digits as an index: "003" would land as "3" and the write is refused.
  if (/^\d+$/.test(key)) throw new Error(row.label + ': ' + JSON.stringify(key) + ' cannot name an entry: a name of only digits is read as an index; put a word in it, e.g. "任务' + key + '"')
  return key
}

function readItem(item, given, scope, state) {
  const where = item.label + ' (' + item.id + ')'
  const bad = what => { throw new Error(where + ' ' + what) }
  switch (item.kind) {
    case 'int': {
      const min = evaluate(item.min, scope), max = evaluate(item.max, scope), value = given ?? (item.default ? evaluate(item.default, scope) : undefined)
      return Number.isInteger(value) && value >= min && value <= max ? value : bad('must be a whole number from ' + min + ' to ' + max)
    }
    case 'options': {
      // The player's line names an option by its label (「此刻之星：获得 3 次嘉奖」): that names it as well as its id.
      const value = given ?? item.defaultValue, byLabel = Object.entries(item.options).find(([, option]) => option.label === value)?.[0]
      if (byLabel !== undefined && !Object.hasOwn(item.options, value)) return byLabel
      return Object.hasOwn(item.options, value ?? '') ? value : bad('must be one of: ' + Object.entries(item.options).map(([id, option]) => id === option.label ? id : id + ' (' + option.label + ')').join(', '))
    }
    case 'set': { const names = scope.get(item.set), value = given ?? item.defaultValue; return names.includes(value) ? value : bad('must be one of: ' + names.join(', ')) }
    case 'pick': {
      const names = scope.get(item.set), min = evaluate(item.min, scope), max = evaluate(item.max, scope), value = given ?? []
      return Array.isArray(value) && value.length >= min && value.length <= max && value.every(name => names.includes(name)) ? [...value] : bad('must list ' + (min === max ? min : min + ' to ' + max) + ' of: ' + names.join(', '))
    }
    case 'keyOf': { const names = Object.keys(state[item.of]); return names.includes(given) ? given : bad(names.length ? 'must be one of: ' + names.join(', ') : 'has no entries to pick from yet') }
    case 'among': { const names = amongOf(item, scope); return names.includes(given) ? given : bad(names.length ? 'must be one of: ' + names.join(', ') : 'has nothing to pick from yet') }
    case 'text': return item.free
      ? typeof given === 'string' && given.trim() && given.trim().length <= item.max && !/[\u0000-\u0008\u000b-\u001f]/.test(given) ? given.trim() : bad('must be a text of at most ' + item.max + ' characters')
      : typeof given === 'string' && given.trim() && given.trim().length <= item.max && !/[/~\u0000-\u001f]/.test(given) ? given.trim() : bad('must be a name of at most ' + item.max + ' characters, without / or ~')
    case 'boolean': { const value = given ?? item.defaultValue; return typeof value === 'boolean' ? value : bad('must be true or false') }
  }
}

function amongOf(item, scope) {
  const names = evaluate(item.among, scope)
  if (Array.isArray(names)) return names.map(String)
  if (names && typeof names === 'object') return Object.keys(names)
  throw new Error(item.label + ' (' + item.id + '): among gives a list or a map, got ' + JSON.stringify(names))
}

// The action's values (its parameters, dice and choices with its steps worked again) as one member sees the game in
// `state`: what an effect, requirement or report line done for each member (for) reads. The actor's own are the action's.
function memberValues(prepared, state, name, steps) {
  const { action, values, actor } = prepared
  if (!actor || name === actor.who) return values
  const own = { ...values }, scope = scopeOf(rulesFor(actor.base, name), action, viewOf(actor.base, state, name), own)
  for (const step of steps(action)) own[step.name] = runStep(step, scope, own)
  return own
}
const stepsBefore = action => action.before
const stepsAll = action => [...action.before, ...action.sequence.filter(item => !item.kind), ...action.after]
const memberScope = (prepared, state, name, steps) => {
  const { action, actor } = prepared, own = memberValues(prepared, state, name, steps)
  return own === prepared.values ? prepared.scope : scopeOf(rulesFor(actor.base, name), action, viewOf(actor.base, state, name), own)
}

function runStep(step, scope, values) {
  if (step.value) return evaluate(step.value, scope)
  const keys = evaluate(step.each, scope)
  let total = step.fold === 'sum' ? 0 : null
  for (const key of Array.isArray(keys) ? keys : Object.keys(keys ?? {})) {
    values.key = key
    if (step.when && !evaluate(step.when, scope)) continue
    const value = evaluate(step.of, scope)
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(step.name + ': each entry gives a number, got ' + JSON.stringify(value) + ' for ' + key)
    total = step.fold === 'sum' ? total + value : total === null ? value : Math[step.fold](total, value)
  }
  delete values.key
  return total
}

function available(rules, state) {
  const scope = scopeOf(rules, null, state, {})
  return Object.values(rules.actions).filter(row => !row.when || evaluate(row.when, scope))
}

// Parameters, dice and the steps before the player's choice. Deterministic in (rules, state, request, seed).
function prepare(rules, state, request, seed, actor = null) {
  const action = rules.actions[request.action]
  const now = () => available(rules, state).map(row => row.id + ' (' + row.label + ')').join(', ') || 'none'
  if (!action) throw new Error('no action ' + JSON.stringify(request.action) + '; available now: ' + now())
  if (action.when && !evaluate(action.when, scopeOf(rules, null, state, {}))) throw new Error(action.label + ' (' + action.id + ') is not available now; available now: ' + now())
  const values = {}, scope = scopeOf(rules, action, state, values), given = request.params && typeof request.params === 'object' ? request.params : {}
  for (const name of Object.keys(given)) if (!action.params.some(row => row.id === name)) throw new Error(action.label + ' takes no parameter ' + name + '; ' + (action.params.length ? 'its parameters, written by the name before the brackets: ' + action.params.map(row => row.id === row.label ? row.id : row.id + ' (' + row.label + ')').join(', ') + ', e.g. params: {"' + action.params[0].id + '": …}' : 'it takes none: give no params'))
  for (const param of action.paramOrder) {
    if (param.when && !evaluate(param.when, scope)) { values[param.id] = null; continue }
    values[param.id] = readItem(param, given[param.id], scope, state)
  }
  const draw = seededDraw(seed), dice = {}, faces = {}
  values[READ] = {}
  const roll = (name, count, sides) => {
    if (!Number.isInteger(count) || count < 0 || count > 100 || !Number.isInteger(sides) || sides < 2 || sides > 1000) throw new Error(action.label + ': dice ' + name + ' must be 0-100 dice of 2-1000 sides')
    return Array.from({ length: count }, () => draw(sides))
  }
  for (const [name, spec] of Object.entries(action.dice)) {
    const look = { ...(spec.mark ? { mark: spec.mark } : {}), ...(spec.markColor ? { markColor: spec.markColor } : {}), ...(spec.look ? { look: spec.look } : {}), ...(spec.order ? { order: spec.order } : {}) }
    if (!spec.terms) {
      const sides = evaluate(spec.sides, scope)
      values[name] = roll(name, evaluate(spec.count, scope), sides)
      const read = spec.read ? readPool(spec.read, values[name], scope) : null
      if (read) values[READ][name] = read
      // A group that rolls no die this time (an extra die only some rolls get) leaves the record.
      if (values[name].length) { dice[name] = values[name]; faces[name] = { sides, ...look, ...(read ? { read: spec.read.how, value: read.value, flags: read.flags } : {}) } }
      continue
    }
    // A dice expression: its name is its value; the record keeps the dice and, when they differ, each die's sides.
    const sums = [], all = [], sidesOf = []
    for (const term of spec.terms) {
      const sides = evaluate(term.sides, scope), rolled = roll(name, evaluate(term.count, scope), sides)
      sums.push(rolled.reduce((total, face) => total + face, 0)); all.push(...rolled); sidesOf.push(...rolled.map(() => sides))
    }
    if (all.length > 100) throw new Error(action.label + ': dice ' + name + ' rolls more than 100 dice')
    const termScope = { get: id => id.startsWith(ROLL_TERM) ? sums[Number(id.slice(1))] : scope.get(id), attr: scope.attr }
    const total = evaluate(spec.roll, termScope)
    if (typeof total !== 'number' || !Number.isFinite(total)) throw new Error(action.label + ': dice ' + name + ' gives ' + JSON.stringify(total) + ', not a number')
    values[name] = total
    dice[name] = all
    faces[name] = { sides: sidesOf.every(sides => sides === sidesOf[0]) ? sidesOf[0] ?? evaluate(spec.terms[0].sides, scope) : sidesOf, roll: rollText(spec, scope, termScope), total, ...look }
  }
  for (const step of action.before) values[step.name] = runStep(step, scope, values)
  // A requirement refuses the action: nothing is recorded, and the card's message tells the story its way out. One for
  // each member listed holds for each of them, as that member sees the game.
  for (const rule of action.require) {
    if (!rule.for) { if (!evaluate(rule.when, scope)) throw new Error(render(rule.message, scope)); continue }
    const listed = evaluate(rule.for, scope)
    for (const member of Array.isArray(listed) ? listed : Object.keys(listed ?? {})) {
      const seen = memberScope({ action, values, scope, actor }, state, member, stepsBefore)
      if (!evaluate(rule.when, seen)) throw new Error(render(rule.message, seen))
    }
  }
  // The line over the dice (「难度 15」「优势」; an empty tag is left out) and a roll kept from the player (hidden).
  const tags = action.tags.map(parts => render(parts, scope)).filter(tag => tag.trim())
  return { action, values, scope, dice, faces, tags, hidden: action.hidden ? Boolean(evaluate(action.hidden, scope)) : false,
    params: Object.fromEntries(action.params.filter(row => values[row.id] !== null).map(row => [row.id, values[row.id]])) }
}

// A choice as the player sees it once the dice are down, or null when it is no choice now (its when is false, an int
// range has one value, a keyOf variable has no entries).
function listChoice(choice, scope, state) {
  if (choice.when && !evaluate(choice.when, scope)) return null
  const row = { id: choice.id, label: choice.label, kind: choice.kind, ...(choice.by === 'gm' ? { by: 'gm' } : {}), ...(choice.hint ? { hint: render(choice.hint, scope) } : {}) }
  if (choice.kind === 'int') {
    row.min = evaluate(choice.min, scope); row.max = evaluate(choice.max, scope); row.default = choice.default ? evaluate(choice.default, scope) : row.min
    if (row.min === row.max) return null
  } else if (choice.kind === 'options') {
    row.options = Object.fromEntries(Object.entries(choice.options).map(([id, option]) => [id, option.label])); row.default = choice.defaultValue ?? Object.keys(choice.options)[0]
    const hints = Object.entries(choice.options).filter(([, option]) => typeof option.hint === 'string')
    if (hints.length) row.hints = Object.fromEntries(hints.map(([id, option]) => [id, option.hint]))
  }
  else if (choice.kind === 'set') { row.options = scope.get(choice.set); row.default = choice.defaultValue ?? row.options[0] }
  else if (choice.kind === 'pick') { row.options = scope.get(choice.set); row.min = evaluate(choice.min, scope); row.max = evaluate(choice.max, scope) }
  else if (choice.kind === 'keyOf') { row.options = Object.keys(state[choice.of]); if (!row.options.length) return null; row.default = row.options[0] }
  else row.default = choice.defaultValue
  return row
}
// The value of a choice that is not asked: an int's only value (0 when its when is false), nothing for the others.
function closedValue(choice, scope) {
  if (choice.kind === 'int') return choice.when && !evaluate(choice.when, scope) ? 0 : evaluate(choice.min, scope)
  return choice.kind === 'pick' ? [] : choice.kind === 'boolean' ? false : null
}

/**
 * Walk the choice sequence with the answers so far. A choice is answered from `answers`, else takes its default when
 * `fill(choice)` says so, else it is open: asked now, and whatever reads it (a later step or choice) waits for the next
 * ask. Returns the choices answered (`asked`, as listed), the ones open now and the names not known yet.
 */
function walkChoices(action, scope, state, values, answers, fill) {
  const asked = [], open = [], unknown = new Set(), closed = new Set()
  for (const item of action.sequence) {
    if (item.reads.some(name => unknown.has(name))) {
      const row = item.kind ? followUp(item, open, unknown, scope, state, values) : null
      if (row) open.push(row)
      unknown.add(item.kind ? item.id : item.name)
      continue
    }
    if (!item.kind) { values[item.name] = runStep(item, scope, values); continue }
    const row = listChoice(item, scope, state)
    if (!row) { values[item.id] = closedValue(item, scope); closed.add(item.id); continue }
    if (Object.hasOwn(answers, item.id) || fill(item)) {
      values[item.id] = readItem(item, answers[item.id] ?? (item.kind === 'pick' ? undefined : row.default), scope, state)
      asked.push(row)
      continue
    }
    open.push(row)
    unknown.add(item.id)
  }
  return { asked, open, unknown, closed }
}
// A choice whose when alone reads one choice open in this ask, one with a few values (options, a set, yes/no) - 「全员协力加几个
// 3」 only when the bonus is 全员协力: it is asked beside that choice, listed with follows {id, values} (the values of that
// choice it applies to), and the player sees it only while one of them is marked. Else (null) it waits for a later ask.
function followUp(item, open, unknown, scope, state, values) {
  const waits = item.reads.filter(name => unknown.has(name))
  const parent = waits.length === 1 && item.whenOnly.includes(waits[0]) ? open.find(row => row.id === waits[0] && !row.follows) : null
  if (!parent || !['options', 'set', 'boolean'].includes(parent.kind)) return null
  const all = parent.kind === 'options' ? Object.keys(parent.options) : parent.kind === 'set' ? parent.options : [true, false]
  const fits = all.filter(value => { values[parent.id] = value; return Boolean(evaluate(item.when, scope)) })
  // Listed as it is under the first value it applies to (the parent's default when it is one).
  values[parent.id] = fits.includes(parent.default) ? parent.default : fits[0]
  const row = fits.length ? listChoice(item, scope, state) : null
  delete values[parent.id]
  return row ? { ...row, follows: { id: parent.id, values: fits } } : null
}

function boundOf(rules, state, row, which, key) {
  if (!row[which]) return null
  return evaluate(row[which], { get: name => name === 'key' ? key : scopeOf(rules, null, state, {}).get(name), attr() { throw new Error('bounds read variables only') } })
}
// A meter once one part of it is n (part 'cur' or 'cap'): whole numbers; a cap it keeps within min (0 unless written)..max,
// the rules' own cap when it has one; the current within min..cap. Out of range it is clamped, or refused when strict.
function meterAfter(rules, state, spec, key, named, old, part, n, strict) {
  if (!Number.isInteger(n)) throw new Error(named + ' is "current/cap" in whole numbers: the rules worked out ' + JSON.stringify(n) + ' for its ' + (part === 'cap' ? 'cap' : 'current') + '; the card\'s formula has to give a whole number (floor, ceil)')
  const was = parseMeter(old ?? entryInitial(spec, key)), low = boundOf(rules, state, spec, 'min', key) ?? 0
  let cap = spec.cap ? ruledCap(rules, state, spec, key, named) : part === 'cap' ? n : was.cap, cur = part === 'cap' ? was.cur : n
  if (!spec.cap) {
    const max = boundOf(rules, state, spec, 'max', key)
    if (cap < low || (max !== null && cap > max)) {
      if (strict) throw new Error(named + '\'s cap is ' + was.cap + ' and must stay within ' + low + '..' + (max ?? '∞') + ', not ' + cap)
      cap = cap < low ? low : max
    }
  }
  if (cur < low || cur > cap) {
    if (strict) throw new Error(named + ' is ' + meterText(was.cur, was.cap) + ' and its current must stay within ' + low + '..' + cap + ' (its cap), not ' + cur)
    cur = cur < low ? low : cap
  }
  return meterText(cur, cap)
}
// A meter's cap as the rules work it out (cap: a formula): a whole number.
function ruledCap(rules, state, spec, key, named) {
  const cap = boundOf(rules, state, spec, 'cap', key)
  if (!Number.isInteger(cap)) throw new Error(named + '\'s cap (cap) must work out to a whole number, got ' + JSON.stringify(cap))
  return cap
}
// A meter whose cap the rules work out, after the state they read changed: its value with the new cap, the current clamped
// under a smaller cap - or refused when the meter is strict. A keyed one entry by entry.
function recapped(rules, view, row, value, named) {
  const one = (entry, key) => {
    const meter = parseMeter(entry), at = named + (key === null ? '' : '·' + key), cap = ruledCap(rules, view, row, key, at)
    if (!meter || (meter.cap === cap && meter.cur <= cap)) return entry
    if (meter.cur > cap && row.strict) throw new Error(at + ' is ' + entry + ': its cap is now ' + cap + ' and the current would be over it; it is strict, so this is refused')
    return meterText(Math.min(meter.cur, cap), cap)
  }
  return row.keys ? Object.fromEntries(Object.entries(value ?? {}).map(([key, entry]) => [key, one(entry, key)])) : one(value, null)
}

// The steps after the choice, the outcome, the effects and the derived values. Text and report read the values before
// the effects ("还剩 {chaos - cost} 点"); each effect reads the state as the earlier ones left it.
// Answer the choices (`answers`, defaults where `fill` says) and, when none is left open, settle: { waiting } or { done }.
function resolve(rules, state, prepared, answers, fill) {
  const { action, values, scope } = prepared
  const walk = walkChoices(action, scope, state, values, answers, fill)
  for (const name of Object.keys(answers)) {
    // A follow-up whose choice was answered with a value it does not apply to is not asked: its answer is moot.
    if (walk.asked.some(row => row.id === name) || walk.closed.has(name)) continue
    const open = walk.open.map(row => row.id)
    // An awaiting record with no open choice left asked under rules the card has since changed: an empty choice settles it
    // as the rules now stand, and its result says what follows (a choice the rules moved to another action is asked there).
    throw new Error('nothing to choose for ' + name + (open.length ? ' now; open choices: ' + open.join(', ')
      : '; under the card\'s current rules this action has no open choice: op=choose with an empty choice settles it, then follow its stop'))
  }
  if (walk.open.length) {
    for (const step of action.after) walk.unknown.add(step.name)
    return { waiting: walk }
  }
  return { done: finish(rules, state, prepared, walk.asked) }
}

function finish(rules, state, prepared, asked) {
  const { action, values, scope, actor } = prepared
  for (const step of action.after) values[step.name] = runStep(step, scope, values)
  for (const rule of action.ensure) if (!evaluate(rule.when, scope)) throw new Error(render(rule.message, scope))
  // The dice the rules struck out (dice.<group>.cancel), then those the player's choices turned (adjusted): their
  // flags and faces after, on the settled record.
  let { faces, reads } = struckFaces(action, prepared, new Set())
  for (const [name, spec] of Object.entries(action.dice)) {
    if (!spec.adjusted || !faces[name]) continue
    const turned = adjustPool(spec.read.faces, faces[name].sides, reads[name], prepared.dice[name], evaluate(spec.adjusted, scope))
    if (turned) faces = { ...faces, [name]: { ...faces[name], ...turned } }
  }
  const outcome = action.outcomes.find(row => row.when === null || evaluate(row.when, scope)) || null
  values.outcome = outcome ? outcome.id : null
  // What is done or told for each member reads that member's values, worked out from the game before the effects.
  const valuesOf = new Map(), scopes = new Map()
  const ofMember = name => { if (!valuesOf.has(name)) valuesOf.set(name, memberValues(prepared, state, name, stepsAll)); return valuesOf.get(name) }
  const scopeFor = name => { if (!scopes.has(name)) scopes.set(name, memberScope(prepared, state, name, stepsAll)); return scopes.get(name) }
  const shown = { text: render(outcome?.text || action.text, scope), stop: render(outcome?.stop || action.stop, scope), report: reportOf(action.report, scope, null, scopeFor) }
  const next = structuredClone(state), changes = []
  // An enlisting action inserts the new member whole first; its variables then change like anyone's.
  if (actor?.enlist) {
    const member = memberSkeleton(actor.base)
    changes.push({ path: actor.base.party.path + '/' + actor.who, label: actor.base.party.label + '·' + actor.who, to: member })
    next[MEMBERS][actor.who] = readMember(actor.base, member)
  }
  // One value written: clamped into its range unless strict (strict refuses to leave it). A field is written into its
  // entry. An entry this action makes is one change of the whole entry (an entry with fields is one object in the
  // variables); a field of an entry the save already holds is a change of that field alone, so what else the entry holds
  // in the save (parts the rules do not name) stays as it is.
  const born = new Set()
  // A meter is written one part at a time (part 'cur' or 'cap'), to its whole "current/cap"; a whole number variable refuses
  // a fraction (the card's formula is wrong, nothing to clamp).
  const write = (next, row, key, field, to, strict, label, part = 'cur') => {
    const spec = field ? row.fields[field] : row, name = row.label + (key === null ? '' : '·' + key) + (field ? '·' + spec.label : '')
    const placed = name + ' (' + (key === null ? row.path : entryPath(row, row.path, key)) + (field ? '/' + field : '') + ')'
    const old = field ? next[row.id][key]?.[field] : key === null ? next[row.id] : next[row.id][key]
    strict = strict || spec.strict
    if (to !== undefined && !primitive(to)) throw new Error(name + ': a value is a number, text or true/false, got ' + JSON.stringify(to))
    if (spec.meter && to !== undefined) to = meterAfter(rules, next, spec, key, placed, old, part, to, strict)
    else if (typeof to === 'number') {
      if (spec.integer && !Number.isInteger(to)) throw new Error(placed + ' takes whole numbers: the rules worked out ' + to + '; the card\'s formula has to give a whole number (floor, ceil)')
      const min = boundOf(rules, next, spec, 'min', key), max = boundOf(rules, next, spec, 'max', key)
      if ((min !== null && to < min) || (max !== null && to > max)) {
        if (strict) throw new Error(name + ' is ' + old + ' and must stay within ' + (min ?? '−∞') + '..' + (max ?? '∞'))
        to = min !== null && to < min ? min : max
      }
    }
    if (to !== undefined && spec.values && !spec.values.includes(to)) throw new Error(name + ' must be one of ' + spec.values.map(value => JSON.stringify(value)).join(', ') + ', not ' + JSON.stringify(to))
    if (old === to && !(field && next[row.id][key] === undefined)) return
    const from = key === null ? next[row.id] : next[row.id][key]
    const entryAt = key === null ? row.path : entryPath(row, row.path, key)
    if (field && to !== undefined && from !== undefined && !born.has(entryAt)) {
      next[row.id] = { ...next[row.id], [key]: { ...from, [field]: to } }
      const named = label ? (row.member ? row.member + '·' : '') + label : row.changeLabel
      changes.push({ path: entryAt + '/' + field, label: named ? named.replaceAll('{key}', key) : row.label + '·' + key + '·' + spec.label,
        ...(old === undefined ? {} : { from: old }), to, ...changeSecrecy(row) })
      return
    }
    if (field && from === undefined) born.add(entryAt)
    if (field) to = { ...(from ?? fieldDefaults(row)), [field]: to }
    if (key === null) next[row.id] = to
    else { next[row.id] = { ...next[row.id] }; if (to === undefined) delete next[row.id][key]; else next[row.id][key] = to }
    // An effect's own change name is a member's like the variable's (rulesFor names the member's rows).
    const named = label ? (row.member ? row.member + '·' : '') + label : row.changeLabel, shown = named ? named.replaceAll('{key}', key ?? '') : row.label + (key === null ? '' : '·' + key)
    changes.push({ path: key === null ? row.path : entryPath(row, row.path, key), label: shown, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }), ...changeSecrecy(row) })
  }
  const runEffect = (effect, next, rules, values = prepared.values) => {
    const row = rules.state[effect.var], live = scopeOf(rules, action, next, values)
    const apply = key => {
      values.key = key
      if (effect.when && !evaluate(effect.when, live)) return
      if (key !== null) key = entryName(row, key)
      const held = effect.field ? (next[row.id][key] ?? fieldDefaults(row))[effect.field] : key === null ? next[row.id] : next[row.id][key]
      const from = row.meter ? parseMeter(held ?? entryInitial(row, key))[effect.part] : held
      write(next, row, key, effect.field, effect.remove ? undefined : effect.set ? evaluate(effect.set, live) : (from ?? 0) + evaluate(effect.add, live), effect.strict, effect.changeLabel, effect.part)
    }
    // A parameter whose own when is false is absent (null): an each over it has no entries.
    if (effect.each) { const keys = evaluate(effect.each, live) ?? []; for (const key of Array.isArray(keys) ? keys : Object.keys(keys)) apply(key) }
    else apply(effect.key ? evaluate(effect.key, live) : null)
    delete values.key
  }
  const own = actor ? Object.values(actor.base.state).filter(row => row.per === 'member').map(row => row.id) : []
  const keep = (next, who) => { next[MEMBERS][who] = { ...next[MEMBERS][who], ...Object.fromEntries(own.map(id => [id, next[id]])) } }
  for (const effect of action.effects) {
    if (!effect.for) { runEffect(effect, next, rules); continue }
    // Done for each member listed, each seeing the game as that member (who is its name).
    const listed = evaluate(effect.for, scopeOf(rules, action, next, values))
    for (const member of Array.isArray(listed) ? listed : Object.keys(listed ?? {})) {
      if (!Object.hasOwn(next[MEMBERS], member)) throw new Error(actor.base.party.label + ' has no member ' + JSON.stringify(member))
      if (member === actor.who) { runEffect(effect, next, rules); continue }
      keep(next, actor.who)
      const seen = viewOf(actor.base, next, member)
      runEffect(effect, seen, rulesFor(actor.base, member), ofMember(member))
      keep(seen, member)
      next[MEMBERS][member] = seen[MEMBERS][member]
    }
  }
  if (actor) keep(next, actor.who)
  // An enlisted member is one insert of the whole member as the action leaves it, not an insert and then its parts.
  if (actor?.enlist) {
    const at = actor.base.party.path + '/' + actor.who, row = changes.find(change => change.path === at)
    const place = (rel, value, merge) => {
      const parts = rel.slice(1).split('/'), parent = parts.slice(0, -1).reduce((node, key) => node[key], row.to)
      parent[parts.at(-1)] = merge ? { ...parent[parts.at(-1)], ...value } : value
    }
    for (const own of Object.values(actor.base.state).filter(own => own.per === 'member')) {
      if (own.spread) for (const [key, value] of Object.entries(next[own.id])) place(entryPath(own, own.rel, key), value)
      else place(own.rel, next[own.id], !!own.keys)
    }
    changes.splice(0, changes.length, ...changes.filter(change => !change.path.startsWith(at + '/')))
  }
  // Derived values follow at once: formulas over the state, so they need no trigger and cannot loop. They are the game's,
  // so they read the player's own variables whoever acted.
  const whole = actor && actor.who !== actor.base.party.player ? viewOf(actor.base, next) : next
  const valueOf = (row, view) => {
    const to = evaluate(row.value, scopeOf(rules, null, view, {}))
    if (!primitive(to)) throw new Error(row.label + ': a value is a number, text or true/false, got ' + JSON.stringify(to))
    return to
  }
  for (const id of rules.order) {
    const row = rules.derived[id]
    // A member's own derived value, each member's as that member sees the game.
    if (row.per === 'member') {
      const base = actor.base
      for (const name of Object.keys(next[MEMBERS])) {
        const from = next[MEMBERS][name][id], to = valueOf(row, viewOf(base, next, name))
        if (from === to) continue
        changes.push({ path: base.party.path + '/' + name + row.rel, label: (name === base.party.player ? '' : name + '·') + row.label, ...(from === undefined ? {} : { from }), to, ...changeSecrecy(row) })
        next[MEMBERS][name] = { ...next[MEMBERS][name], [id]: to }
        if (name === base.party.player) whole[id] = to
        if (name === actor.who) next[id] = to
      }
      continue
    }
    const to = valueOf(row, whole)
    if (next[id] !== to) { changes.push({ path: row.path, label: row.label, ...(next[id] === undefined ? {} : { from: next[id] }), to, ...changeSecrecy(row) }); next[id] = whole[id] = to }
  }
  // The caps the rules work out (a meter's cap formula) follow the derived values they may read.
  const recap = (row, value, view, path, label) => {
    const to = recapped(rules, view, row, value, label + ' (' + path + ')')
    for (const key of row.keys ? Object.keys(to) : [null]) {
      const before = key === null ? value : value[key], after = key === null ? to : to[key]
      if (before !== after) changes.push({ path: key === null ? path : entryPath(row, path, key), label: label + (key === null ? '' : '·' + key), from: before, to: after, ...changeSecrecy(row) })
    }
    return to
  }
  for (const row of Object.values(rules.state).filter(row => row.meter && row.cap)) {
    if (row.per !== 'member') { next[row.id] = whole[row.id] = recap(row, next[row.id], whole, row.path, row.label); continue }
    const base = actor.base
    for (const name of Object.keys(next[MEMBERS])) {
      const to = recap(base.state[row.id], next[MEMBERS][name][row.id], viewOf(base, next, name), base.party.path + '/' + name + row.rel, (name === base.party.player ? '' : name + '·') + base.state[row.id].label)
      next[MEMBERS][name] = { ...next[MEMBERS][name], [row.id]: to }
      if (name === base.party.player) whole[row.id] = to
      if (name === actor.who) next[row.id] = to
    }
  }
  return { outcome: outcomeOf(outcome), show: showOf(outcome), ...shown, changes: mergeChanges(changes), faces,
    chosen: Object.fromEntries(asked.map(row => [row.id, values[row.id]])) }
}
const outcomeOf = row => row ? { id: row.id, label: row.label, ...(row.tone ? { tone: row.tone } : {}) } : null

// The report; while choices are open, only the entries that read nothing still unknown, and the main line by its label
// alone (pending: its value is each choice preview's main).
function reportOf(entries, scope, unknown = null, scopeFor = null) {
  const report = {}
  for (const row of entries) {
    if (unknown && row.reads.some(name => unknown.has(name))) { if (row.main) report[row.id] = { label: row.label, main: true, pending: true }; continue }
    // A line for each member: its value per member (members), and as one line of text (value) for a reader that shows text.
    if (row.for) {
      if (!scopeFor) continue
      const listed = evaluate(row.for, scope), members = {}
      for (const name of Array.isArray(listed) ? listed : Object.keys(listed ?? {})) {
        const seen = scopeFor(name)
        if (!row.when || evaluate(row.when, seen)) members[name] = evaluate(row.value, seen)
      }
      if (Object.keys(members).length) report[row.id] = { label: row.label, value: Object.entries(members).map(([name, value]) => name + '：' + shown(value)).join('；'), members, ...(row.secret ? { secret: true } : {}) }
      continue
    }
    if (row.when && !evaluate(row.when, scope)) continue
    const value = evaluate(row.value, scope), steps = stepsOf(row, value, scope)
    report[row.id] = { label: row.label, value, ...(row.secret ? { secret: true } : {}), ...(row.main ? { main: true } : {}),
      ...(row.target ? { target: { label: row.target.label, value: evaluate(row.target.value, scope), need: row.target.need } } : {}), ...(steps ? { steps } : {}) }
  }
  return report
}
// A report line's steps as they apply this time: the start, then each step that holds and changes something; none
// when nothing changed the start. Steps that do not add up to the line's value are the card's error, told by path.
function stepsOf(row, value, scope) {
  if (!row.steps.length) return null
  const [start, ...rest] = row.steps.map(step => step.when && !evaluate(step.when, scope) ? null : { label: step.label, value: evaluate(step.value, scope) })
  const shown = [start, ...rest.filter(step => step && step.value !== 0)]
  const total = shown.reduce((sum, step) => typeof step.value === 'number' && typeof sum === 'number' ? sum + step.value : NaN, 0)
  if (total !== value) throw new Error('report ' + row.id + ': its steps add up to ' + total + ', not its value ' + JSON.stringify(value) + ' (' + shown.map(step => step.label + ' ' + step.value).join(', ') + ')')
  return shown.length > 1 ? shown : null
}

// One row per variable path: from its first value to its last (a row without from is a new entry, without to a removed one).
function mergeChanges(changes) {
  const rows = new Map()
  for (const row of changes) {
    const first = rows.get(row.path)
    if (!first) { rows.set(row.path, { ...row }); continue }
    if (Object.hasOwn(row, 'to')) first.to = row.to
    else delete first.to
  }
  return [...rows.values()].filter(row => JSON.stringify(row.from) !== JSON.stringify(row.to))
}

const showOf = outcome => outcome?.show ? { show: { effect: outcome.show, label: outcome.label } } : {}
// The outcome already fixed while choices are open: it and every outcome before it read nothing still unknown.
function decidedOutcome(action, scope, unknown) {
  for (const row of action.outcomes) {
    if (row.reads.some(name => unknown.has(name) || name === 'outcome')) return null
    if (row.when === null || evaluate(row.when, scope)) return row
  }
  return null
}

function headOf(prepared, seed) {
  const { action, params, dice, faces, scope, tags, hidden, actor } = prepared
  return { action: action.id, label: action.label, ...(actor && (actor.enlist || actor.who !== actor.base.party.player) ? { who: actor.who } : {}), ...(action.title ? { title: render(action.title, scope) } : {}), ...(tags.length ? { tags } : {}), ...(hidden ? { hidden: true } : {}), ...(action.page ? { page: action.page } : {}), ...(action.perform ? { perform: action.perform } : {}), ...(action.internal ? { internal: true } : {}),
    ...(Object.keys(params).length ? { params } : {}), ...(Object.keys(dice).length ? { seed, dice, faces } : {}) }
}
const compact = record => Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== null && !(typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length)))

// What a choice's values would each do, so the player chooses knowing it and the model need not work it out: every
// value of an int of at most PREVIEW_ALL + 1 values, an option, a set name or yes/no; of a wider int (luck to spend,
// 0-99) only the value nearest its default for each outcome it can reach, the cheapest way to that outcome.
// The choices after it take their defaults (a condition the manager reports is taken as its default too).
const PREVIEW_ALL = 12, PREVIEW_SCAN = 200
// A flag the rules turn on or off (a boolean field: 「已练习」) is bookkeeping, written when the ruling settles but not told in a preview.
function previews(rules, state, request, seed, made, choice, open, actor) {
  if (choice.by === 'gm') return
  // A follow-up is previewed under the value of its choice it applies to (that choice's default when it is one).
  const parent = choice.follows && open.find(row => row.id === choice.follows.id)
  if (parent) made = { ...made, [parent.id]: choice.follows.values.includes(parent.default) ? parent.default : choice.follows.values[0] }
  const wide = choice.kind === 'int' && choice.max - choice.min > PREVIEW_ALL
  const values = choice.kind === 'int' ? (choice.max - choice.min > PREVIEW_SCAN ? [] : Array.from({ length: choice.max - choice.min + 1 }, (_, index) => choice.min + index))
    : choice.kind === 'options' ? Object.keys(choice.options) : choice.kind === 'set' ? choice.options : choice.kind === 'boolean' ? [true, false] : []
  if (!values.length) return
  let rows = []
  for (const value of values) {
    let done
    try { done = resolve(rules, state, { ...prepare(rules, state, request, seed, actor), actor }, { ...made, [choice.id]: value }, () => true).done } catch { continue }
    const main = Object.values(done.report || {}).find(row => row.main)
    rows.push({ value, outcome: done.outcome?.label ?? null, ...(done.outcome?.tone ? { tone: done.outcome.tone } : {}), ...(main ? { main: main.value } : {}), id: done.outcome?.id ?? null,
      changes: done.changes.filter(row => typeof row.to !== 'boolean').map(row => ({ label: row.label, ...(typeof row.from === 'number' && typeof row.to === 'number' ? { add: row.to - row.from } : { to: row.to }), ...(row.secret ? { secret: true } : {}), ...(row.masked ? { masked: true } : {}), ...(row.internal ? { internal: true } : {}) })) })
  }
  if (wide) {
    const best = new Map()
    for (const row of rows) { const kept = best.get(row.id); if (!kept || Math.abs(row.value - choice.default) < Math.abs(kept.value - choice.default)) best.set(row.id, row) }
    rows = rows.filter(row => best.get(row.id) === row)
  }
  choice.preview = rows.map(({ id, ...row }) => row)
}

// Settle, or wait for the choices open now. `asking` is the set of choice ids the record being answered listed: those the
// answer leaves out take their defaults, except a condition the manager reports (by gm), which has to be given. An answer
// that already reaches past them (a choice the record did not list yet) answers the later asks too, with defaults.
function settleOrWait(rules, state, prepared, request, seed, answers, asking, ahead = false) {
  const head = headOf(prepared, seed), { action, scope, values, actor } = prepared
  // A teammate's ruling never waits for the player. Without dice the manager gives its choices in the act (choice), the
  // rest take their defaults; a roll's choices read its dice, so they wait for the manager to see them (op=choose in the
  // same reply): a count of 3s given blind before the roll once spent an assurance to take a rolled 3 away.
  const teammate = Boolean(actor && actor.who !== actor.base.party.player), oneShot = teammate && !head.dice
  const result = resolve(rules, state, prepared, answers, item => oneShot || (Boolean(asking?.has(item.id) || ahead) && item.by !== 'gm'))
  if (result.done) {
    const done = result.done
    return compact({ ...head, faces: done.faces, status: 'settled', ...(asking ? { choice: done.chosen } : {}), outcome: done.outcome, ...done.show, text: done.text, report: done.report, changes: done.changes, stop: done.stop })
  }
  const { open, asked, unknown } = result.waiting
  const unreported = open.filter(row => asking?.has(row.id))
  if (unreported.length) throw new Error(unreported.map(row => row.label + ' (' + row.id + ')').join(', ') + ' is yours to report (by gm): judge it from the story and give it in choice, with the player\'s answers')
  const made = Object.fromEntries(asked.map(row => [row.id, values[row.id]]))
  for (const choice of open) previews(rules, state, request, seed, made, choice, open, actor)
  // The outcome fixed before the choice, named when the rules give their outcomes a tone (the stage's result page shows it).
  const decided = decidedOutcome(action, scope, unknown)
  return compact({ ...head, ...(head.faces ? { faces: struckFaces(action, prepared, unknown).faces } : {}), status: 'awaiting', choice: made, ...showOf(decided), ...(decided && action.outcomes.some(row => row.tone) ? { decided: outcomeOf(decided) } : {}),
    report: reportOf(action.report, scope, unknown), choices: open,
    stop: teammate ? awaitingStopTeammate(actor.who) : open.some(row => row.by === 'gm') ? AWAITING_STOP_GM : AWAITING_STOP })
}

/**
 * Run one action. With no open choice it settles at once; otherwise the record waits for the player (status
 * 'awaiting', nothing changed), listing each choice (an int one with what each value would do) and what is already decided.
 */
export function runRulesAction(rules, state, request, seed) {
  const { own, view, actor, ask } = actorOf(rules, state, request)
  const prepared = { ...prepare(own, view, ask, seed, actor), actor }
  const teammate = Boolean(actor && actor.who !== rules.party.player), given = choiceOf(request.choice)
  // A roll's choices are made once its dice are seen, the teammate's as well (settleOrWait).
  if (teammate && Object.keys(prepared.dice).length && Object.keys(given).length) throw new Error(prepared.action.label + ' rolls dice: ' + actor.who + '\'s choices are made after seeing them. Submit this act without choice; the result lists each choice with what every value does, then give ' + actor.who + '\'s choice with op=choose in this reply')
  return settleOrWait(own, view, prepared, ask, seed, teammate ? given : {}, null)
}
const choiceOf = choice => choice && typeof choice === 'object' && !Array.isArray(choice) ? choice : {}

// Who an action is done by: an action of one member takes who among its parameters (the player when left out while the
// player is the only member, required once there are others; a new name when it enlists), and runs on the rules and the state as that member sees them. Other actions take no who.
function actorOf(rules, state, request) {
  const action = rules.actions[request.action], given = request.params && typeof request.params === 'object' ? request.params : {}
  const { who, ...params } = given
  if (!rules.party) return { own: rules, view: state, actor: null, ask: request }
  if (!action?.member) {
    // An unknown action is reported by the action check with what is available now.
    if (action && who !== undefined) throw new Error(action.label + ' is not done by one ' + rules.party.label + ': give no who')
    return { own: rules, view: viewOf(rules, state), actor: { who: rules.party.player, base: rules }, ask: request }
  }
  const members = Object.keys(state[MEMBERS]), ask = { ...request, params }
  if (action.enlist) {
    if (typeof who !== 'string' || !who.trim() || who.trim().length > 40 || /[/~\u0000-\u001f]/.test(who) || who.startsWith('$') || FORBIDDEN_SEGMENTS.has(who)) throw new Error(action.label + ': who must be the new ' + rules.party.label + '\'s name, at most 40 characters, without / or ~')
    if (members.includes(who.trim())) throw new Error(action.label + ': ' + who.trim() + ' is already one of the ' + rules.party.label + ' (' + members.join(', ') + ')')
    const name = who.trim(), next = { ...state, [MEMBERS]: { ...state[MEMBERS], [name]: readMember(rules, undefined) } }
    return { own: rulesFor(rules, name), view: viewOf(rules, next, name), actor: { who: name, enlist: true, base: rules }, ask }
  }
  // Once the party is more than the player, who is written: a ruling left without it would land on the player unasked.
  if (who === undefined && members.length > 1) throw new Error(action.label + ': there are ' + members.length + ' ' + rules.party.label + ' now (' + members.join(', ') + '), so write who in params: ' + rules.party.player + ' for the player\'s own, a teammate\'s name for theirs')
  const name = who === undefined ? rules.party.player : who
  if (!members.includes(name)) throw new Error(action.label + ': who must be one of the ' + rules.party.label + ': ' + members.join(', ') + (typeof who === 'string' ? ' (' + who + ' is not one yet)' : ''))
  return { own: rulesFor(rules, name), view: viewOf(rules, state, name), actor: { who: name, base: rules }, ask }
}

/**
 * Answer an awaiting record. The dice replay from the record's own seed with the choices it already holds; a choice that
 * reads one answered now opens a further ask (another awaiting record), else the record settles.
 */
export function chooseRulesAction(rules, state, record, choice = {}) {
  const seed = record.seed ?? 0, { own, view, actor, ask } = actorOf(rules, state, { action: record.action, params: { ...record.params, ...(record.who ? { who: record.who } : rules.party && rules.actions[record.action]?.member ? { who: rules.party.player } : {}) } })
  const given = choice && typeof choice === 'object' ? choice : {}, asking = new Set((record.choices || []).map(row => row.id))
  return settleOrWait(own, view, { ...prepare(own, view, ask, seed, actor), actor }, ask, seed, { ...(record.choice || {}), ...given }, asking, Object.keys(given).some(id => !asking.has(id)))
}

/** The actions available now, for the model: id, label, who starts it, when to use it and its parameters. */
export function describeActions(rules, state) {
  return describeAvailableActions(rules, state, false)
}

// tavern_check status, including the same-turn background backfill, shows eligible members' parameter previews.
export function describeStatusActions(rules, state) {
  return describeAvailableActions(rules, state, true)
}

function describeAvailableActions(rules, state, memberParams) {
  const view = viewOf(rules, state), scope = scopeOf(rules, null, view, {})
  if (!rules.party) return available(rules, view).map(action => describeAction(rules, action, view, scope, {}))
  // An action of one member is listed with the members it is open to now (a teammate's interview is open while the player's is done).
  const members = view.members.map(name => {
    const member = viewOf(rules, state, name, view.members)
    return { view: member, scope: scopeOf(rules, null, member, {}) }
  })
  return Object.values(rules.actions).flatMap(action => {
    if (!action.member) return available(rules, view).includes(action) ? [describeAction(rules, action, view, scope, {})] : []
    if (action.enlist) return !action.when || evaluate(action.when, scope) ? [describeAction(rules, action, view, scope, { who: { label: '新' + rules.party.label + '的名字', text: 40 } })] : []
    const open = members.filter(member => !action.when || evaluate(action.when, member.scope))
    if (!open.length) return []
    const who = view.members.length > 1 ? '（必须写：玩家自己的写 ' + rules.party.player + '，同事的写同事的名字）' : '（不写就是玩家自己的 ' + rules.party.player + '）'
    const extra = { who: { label: '哪位' + rules.party.label + who, oneOf: open.map(member => member.view.who) } }
    return [describeAction(rules, action, view, scope, extra, memberParams ? open : null)]
  })
}
function describeAction(rules, action, view, scope, extra, members) {
  const describe = item => members ? describeMemberParam(rules, item, members) : describeItem(rules, item, view, scope)
  return compact({ action: action.id, label: action.label, by: action.by, summary: action.summary,
    params: { ...extra, ...Object.fromEntries(action.params.map(param => [param.id, describe(param)])) } })
}
// Describe the options act will check for each eligible member. Keep one shared list whenever possible.
function describeMemberParam(rules, item, members) {
  const first = describeItem(rules, item, members[0].view, members[0].scope)
  if (members.length === 1 || !['keyOf', 'among', 'int'].includes(item.kind)) return first
  if (item.kind === 'keyOf' && rules.state[item.of].per !== 'member') return first
  const variants = members.map(({ view, scope }, i) => {
    const { oneOf, min, max } = i ? describeItem(rules, item, view, scope) : first
    return [view.who, compact({ oneOf, min, max })]
  })
  // keyOf and among validate membership. Preserve the first member's display order for a shared list.
  const signature = ({ oneOf, min, max }) => JSON.stringify({ oneOf: oneOf?.toSorted(), min, max })
  const shared = signature(variants[0][1])
  if (variants.every(([, value]) => signature(value) === shared)) return first
  const { label, int, onlyWhen } = first
  return compact({ label, int, onlyWhen, byWho: Object.fromEntries(variants) })
}
function describeItem(rules, item, state, scope) {
  const when = item.when ? { onlyWhen: true } : {}
  if (item.kind === 'set') return { label: item.label, oneOf: rules.sets[item.set], ...when }
  // id -> label, as the v1 sheet gives them: a joined "id（label）" string got copied whole as the value.
  if (item.kind === 'options') return { label: item.label, oneOf: Object.fromEntries(Object.entries(item.options).map(([id, option]) => [id, option.label])), ...when }
  if (item.kind === 'keyOf') return { label: item.label, oneOf: Object.keys(state[item.of]), ...when }
  // The names as the player sees them now; one that reads the action's own parameters is told when the action is given.
  if (item.kind === 'among') { try { return { label: item.label, oneOf: amongOf(item, scope), ...when } } catch { return { label: item.label, ...when } } }
  if (item.kind === 'boolean') return { label: item.label, boolean: true, ...when }
  if (item.kind === 'text') return { label: item.label, text: item.max, ...(item.free ? { free: true } : {}), ...when }
  if (item.kind === 'pick') return { label: item.label, pickFrom: rules.sets[item.set], ...when }
  let range = {}
  try { range = { min: evaluate(item.min, scope), max: evaluate(item.max, scope) } } catch { /* reads parameters: given with the action */ }
  return { label: item.label, int: true, ...range, ...when }
}

/** The rule-owned values by label, for the model's status read. */
export function describeRulesState(rules, state) {
  // A variable over a base table shows only the entries play added: the table's rows are the card's own (its worldbook lists them).
  const shown = row => row.base ? Object.fromEntries(Object.entries(state[row.id]).filter(([key]) => !Object.hasOwn(rules.tables[row.base], key))) : state[row.id]
  const shared = Object.fromEntries([...Object.values(rules.state), ...Object.values(rules.derived)].filter(row => row.per !== 'member').map(row => [row.label, shown(row)]))
  if (!rules.party) return shared
  const own = [...Object.values(rules.state), ...Object.values(rules.derived)].filter(row => row.per === 'member')
  return { ...shared, [rules.party.label]: Object.fromEntries(Object.entries(state[MEMBERS]).map(([name, values]) => [name, Object.fromEntries(own.map(row => [row.label, values[row.id]]))])) }
}

/**
 * What the rules ask of any write to the variables they own, for the host's write check (tools.js `variables.constraints`,
 * README.md): `check` lists what a write breaks, `settle` works the derived values and the rules' caps out again after a
 * write the rules did not make (the variable panel), `describe` says in one line per variable what it may hold.
 * `rules` are one game's (bindPlayer). Nothing here writes a save or clamps a value the host is checking.
 */
export function rulesConstraints(rules) {
  return Object.freeze({
    check: ({ before, after, changed }) => checkWrite(rules, before, after, changed),
    settle: after => settleWrite(rules, after),
    describe: () => describeVariables(rules)
  })
}

// A stat_data path and a variable's: the same, one inside the other's value, or an object above it written whole.
const touches = (path, base) => path === base || path.startsWith(base + '/') || base.startsWith(path + '/')
const ownKeys = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).filter(key => !key.startsWith('$')) : []
const memberNames = (rules, saves) => [...new Set([rules.party.player, ...saves.flatMap(save => ownKeys(at(save, rules.party.path)))])]
// The places of the rules' values ({row, member, key, field, path}, path under stat_data) in `saves` that `near(path)`
// picks: one per value (a variable, an entry, an entry's field), each member's own for a variable kept per member.
function placesOf(rules, saves, near, rows = [...Object.values(rules.state), ...Object.values(rules.derived)], only = undefined) {
  const places = [], members = rules.party ? memberNames(rules, saves) : []
  for (const row of rows) {
    for (const member of row.per === 'member' ? (only === undefined ? members : [only]) : [null]) {
      const base = member === null ? row.path : rules.party.path + '/' + member + row.rel
      if (!row.keys) { if (near(base)) places.push({ row, member, key: null, field: null, path: base }); continue }
      for (const key of row.spread ? row.entries : [...new Set(saves.flatMap(save => ownKeys(at(save, base))))]) {
        const path = entryPath(row, base, key)
        if (!near(path)) continue
        if (!row.fields) places.push({ row, member, key, field: null, path })
        else for (const field of Object.keys(row.fields)) if (near(path + '/' + field)) places.push({ row, member, key, field, path: path + '/' + field })
      }
    }
  }
  return places
}
const placeLabel = (rules, place) => (place.member !== null && place.member !== rules.party.player ? place.member + '·' : '') + place.row.label +
  (place.key === null ? '' : '·' + place.key) + (place.field ? '·' + place.row.fields[place.field].label : '')
const shown = value => value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value)
const viewFor = (rules, state, member) => rules.party ? viewOf(rules, state, member ?? rules.party.player) : state
const heldValue = (state, row, member) => member === null ? state[row.id] : state[MEMBERS][member]?.[row.id]

// The state with what follows from it worked out again - the derived values, then the caps the rules work out (a meter's
// cap, the current left as it is). `frozen` (member\0id) keeps the values that read a value the rules could not read.
function settledState(rules, state, frozen = new Set()) {
  const next = rules.party ? { ...state, [MEMBERS]: { ...state[MEMBERS] } } : { ...state }
  const members = rules.party ? Object.keys(next[MEMBERS]) : []
  const put = (row, member, value) => {
    if (frozen.has((member ?? '') + '\0' + row.id)) return
    if (member === null) next[row.id] = value
    else next[MEMBERS][member] = { ...next[MEMBERS][member], [row.id]: value }
  }
  for (const id of rules.order) {
    const row = rules.derived[id]
    for (const member of row.per === 'member' ? members : [null]) put(row, member, evaluate(row.value, scopeOf(rules, null, viewFor(rules, next, member), {})))
  }
  for (const row of Object.values(rules.state).filter(row => row.meter && row.cap)) {
    for (const member of row.per === 'member' ? members : [null]) {
      const view = viewFor(rules, next, member), recap = (entry, key) => { const meter = parseMeter(entry); return meter ? meterText(meter.cur, ruledCap(rules, view, row, key, row.label)) : entry }
      const value = heldValue(next, row, member)
      put(row, member, row.keys ? Object.fromEntries(Object.entries(value ?? {}).map(([key, entry]) => [key, recap(entry, key)])) : recap(value, null))
    }
  }
  return next
}

// From the names a write changed, what it bears on (rules.readers): a derived value that reads one changes in turn, a
// variable whose range reads one is checked (with how it came about: `cause`, the steps in the player's words), and a
// meter whose cap the rules work out from one changes its cap.
function bearings(rules, saves, now, seeds) {
  const reached = new Map(), queue = [], dependents = new Map()
  const visit = (name, member, cause) => { const key = (member ?? '') + '\0' + name; if (!reached.has(key)) { reached.set(key, cause); queue.push([name, member, cause]) } }
  const run = () => {
    while (queue.length) {
      const [name, member, cause] = queue.shift()
      for (const id of rules.readers[name] || []) {
        const row = rules.state[id] ?? rules.derived[id]
        for (const who of row.per === 'member' ? (member !== null ? [member] : memberNames(rules, saves)) : [null]) {
          const label = placeLabel(rules, { row, member: who, key: null, field: null })
          if (rules.derived[id]) { visit(id, who, [...cause, label + '变为 ' + shown(heldValue(now, row, who))]); continue }
          const key = (who ?? '') + '\0' + id
          if (!dependents.has(key)) dependents.set(key, { row, member: who, cause })
          if (row.cap && formulaNames(row.cap).has(name)) visit(id + 'Cap', who, cause)
        }
      }
    }
  }
  // The variables first, then the derived values written along (a settled write): a cause is told from what was changed by hand.
  for (const derived of [false, true]) {
    for (const { place, cause } of seeds.filter(seed => Boolean(rules.derived[seed.place.row.id]) === derived)) {
      visit(place.row.id, place.member, cause)
      if (place.row.meter) visit(place.row.id + 'Cap', place.member, cause)
    }
    run()
  }
  return { reached, dependents }
}

// What a value breaks ([{rule, test, detail, lead?}]): its shape ('type'), a whole number or a listed value ('range'), a
// bound - 'range' when it is a number, 'relation' when it reads other variables - and a meter's current over its cap
// ('relation'). `direct`: the write changed this value (a meter's cap the rules work out is then the rules' to write).
function entryFailures(rules, view, spec, key, value, direct) {
  const shape = misfit(spec, value, key)
  if (shape) return [{ rule: shape, test: 'shape', detail: '应为' + kindText(spec, key) }]
  const bound = which => boundOf(rules, view, spec, which, key)
  const kind = which => [...formulaNames(spec[which])].some(name => name !== 'key') ? 'relation' : 'range'
  const out = []
  if (spec.meter) {
    const { cur, cap } = parseMeter(value), low = bound('min') ?? 0
    if (cur < low) out.push({ rule: spec.min ? kind('min') : 'range', test: 'min', detail: '当前 ' + cur + ' 低于下限 ' + low })
    if (spec.cap) {
      const ruled = ruledCap(rules, view, spec, key, spec.label)
      if (direct && cap !== ruled) out.push({ rule: kind('cap'), test: 'ruled', detail: '上限由规则算，现在是 ' + ruled + '，不能改成 ' + cap })
      if (cur > ruled) out.push({ rule: 'relation', test: 'cur', ...(direct ? { detail: '当前 ' + cur + ' 超过上限 ' + ruled } : { lead: '上限变为 ' + ruled, detail: '当前 ' + cur + ' 超过上限' }) })
      return out
    }
    const max = bound('max')
    if (cap < low) out.push({ rule: 'range', test: 'low', detail: '上限 ' + cap + ' 低于下限 ' + low })
    if (max !== null && cap > max) out.push({ rule: kind('max'), test: 'max', detail: '上限 ' + cap + ' 超过 ' + max })
    if (cur > cap) out.push({ rule: 'relation', test: 'cur', detail: '当前 ' + cur + ' 超过上限 ' + cap })
    return out
  }
  if (typeof value !== 'number') return out
  const min = bound('min'), max = bound('max')
  if (min !== null && value < min) out.push({ rule: kind('min'), test: 'min', detail: value + ' 低于下限 ' + min })
  if (max !== null && value > max) out.push({ rule: kind('max'), test: 'max', detail: value + ' 超过上限 ' + max })
  return out
}
// What a value may be, in the player's words, with its bounds as they stand.
function allowedText(rules, view, spec, key) {
  const bound = which => boundOf(rules, view, spec, which, key)
  if (spec.meter) {
    const low = bound('min') ?? 0, max = spec.cap ? null : bound('max')
    return kindText(spec, key) + '，当前 ' + low + ' 到上限' + (spec.cap ? '，上限由规则算（现在是 ' + ruledCap(rules, view, spec, key, spec.label) + '）' : max !== null ? '，上限不超过 ' + max : '')
  }
  if (spec.values || typeof entryInitial(spec, key) !== 'number') return kindText(spec, key)
  const min = bound('min'), max = bound('max')
  return kindText(spec, key) + (min !== null && max !== null ? '，' + min + ' 到 ' + max : min !== null ? '，不小于 ' + min : max !== null ? '，不大于 ' + max : '')
}

// The check: only the values the write changed and what they bear on (bearings); a value the write did not touch is
// reported only for what the write made it break, so an old bad value elsewhere in the save does not hold a fix back.
function checkWrite(rules, before, after, changed) {
  const saves = [before, after]
  const was = settledState(rules, readState(rules, before, [])), now = settledState(rules, readState(rules, after, []))
  const direct = new Map()
  for (const pointer of changed) {
    if (typeof pointer !== 'string' || !pointer.startsWith('/stat_data/')) continue
    const path = pointer.slice('/stat_data'.length)
    for (const place of placesOf(rules, saves, base => touches(path, base))) direct.set(place.path, place)
  }
  const seeds = [...direct.values()].map(place => ({ place, cause: [placeLabel(rules, place) + '改为 ' + shown(at(after, place.path))] }))
  const { dependents } = bearings(rules, saves, now, seeds)
  const failures = []
  const report = (place, miss, cause) => {
    const spec = place.field ? place.row.fields[place.field] : place.row, label = placeLabel(rules, place), value = at(after, place.path)
    const message = cause ? cause[0] + ' 以后，' + [...cause.slice(1), label + (miss.lead ? miss.lead + '，' : '：') + miss.detail].join('，') : label + ' 改为 ' + shown(value) + '：' + miss.detail
    failures.push({ path: '/stat_data' + place.path, rule: miss.rule, current: at(before, place.path) ?? null, value, allowed: allowedText(rules, viewFor(rules, now, place.member), spec, place.key), message })
  }
  for (const place of direct.values()) {
    const value = at(after, place.path)
    if (!rules.state[place.row.id] || value === undefined) continue
    for (const miss of entryFailures(rules, viewFor(rules, now, place.member), place.field ? place.row.fields[place.field] : place.row, place.key, value, true)) report(place, miss, null)
  }
  for (const { row, member, cause } of dependents.values()) {
    for (const place of placesOf(rules, [after], () => true, [row], member)) {
      const value = at(after, place.path), old = at(before, place.path), spec = place.field ? row.fields[place.field] : row
      if (direct.has(place.path) || value === undefined) continue
      const broken = old === undefined ? [] : entryFailures(rules, viewFor(rules, was, member), spec, place.key, old, false).map(miss => miss.test)
      for (const miss of entryFailures(rules, viewFor(rules, now, member), spec, place.key, value, false)) if (!broken.includes(miss.test)) report(place, miss, cause)
    }
  }
  return failures
}

// After a write the rules did not make: the derived values and the caps the rules work out, written again as an action
// leaves them (a current over a smaller cap clamped to it; a strict meter's left for the check to report). A value that
// reads a value in a shape the rules cannot read is left as it is.
function settleWrite(rules, after) {
  const problems = [], state = readState(rules, after, problems), saves = [after]
  const bad = problems.flatMap(problem => placesOf(rules, saves, base => touches(problem.path.slice('/stat_data'.length), base)))
  const { reached } = bearings(rules, saves, state, bad.map(place => ({ place, cause: [] })))
  const frozen = new Set([...reached.keys()].map(key => { const [member, name] = key.split('\0'); return member + '\0' + (rules.meters[name]?.id ?? name) }))
  const settled = settledState(rules, state, frozen)
  let out = null
  const put = (path, value) => {
    out ??= structuredClone(after)
    const parts = path.slice(1).split('/'), parent = parts.slice(0, -1).reduce((node, part) => node[part] && typeof node[part] === 'object' ? node[part] : (node[part] = {}), out)
    parent[parts.at(-1)] = value
  }
  const members = rules.party ? Object.keys(state[MEMBERS]) : []
  const pathOf = (row, member) => member === null ? row.path : rules.party.path + '/' + member + row.rel
  for (const id of rules.order) {
    const row = rules.derived[id]
    for (const member of row.per === 'member' ? members : [null]) if (heldValue(settled, row, member) !== heldValue(state, row, member)) put(pathOf(row, member), heldValue(settled, row, member))
  }
  for (const row of Object.values(rules.state).filter(row => row.meter && row.cap)) {
    for (const member of row.per === 'member' ? members : [null]) {
      if (frozen.has((member ?? '') + '\0' + row.id)) continue
      const ruled = heldValue(settled, row, member)
      for (const key of row.keys ? Object.keys(ruled ?? {}) : [null]) {
        const path = key === null ? pathOf(row, member) : entryPath(row, pathOf(row, member), key), held = parseMeter(at(after, path))
        const cap = parseMeter(key === null ? ruled : ruled[key])?.cap
        if (!held || cap === undefined || (held.cap === cap && held.cur <= cap) || (held.cur > cap && row.strict)) continue
        put(path, meterText(Math.min(held.cur, cap), cap))
      }
    }
  }
  return out ?? after
}

// One line per variable for the background's prompt: what it may hold, a meter's way to be changed by delta.
function describeVariables(rules) {
  const where = row => '/stat_data' + (row.per === 'member' ? rules.party.path + '/*' + row.rel : row.path).replace(SPREAD, '<条目>')
  const source = value => typeof value === 'number' ? String(value) : '规则算：' + value
  const specText = spec => {
    const bounds = spec.meter ? '' : spec.source.min !== undefined && spec.source.max !== undefined ? '，' + source(spec.source.min) + ' 到 ' + source(spec.source.max)
      : spec.source.min !== undefined ? '，不小于 ' + source(spec.source.min) : spec.source.max !== undefined ? '，不大于 ' + source(spec.source.max) : ''
    const edge = spec.values || (!spec.meter && !bounds) ? '' : spec.strict ? '；超出范围会被退回' : '；超出范围时按边界收回'
    if (!spec.meter) return kindText(spec, null) + bounds + edge
    return '「当前/上限」，如 "2/3"，两边是整数；当前不小于 ' + (spec.source.min === undefined ? '0' : source(spec.source.min)) + '、不超过上限' +
      (spec.cap ? '；上限由规则算（' + source(spec.source.cap) + '），只改当前' : spec.source.max !== undefined ? '；上限不超过 ' + source(spec.source.max) : '') +
      '；增减当前用 op="delta" 传整数（如 -1），不要自己拼字符串' + (spec.cap ? '' : '；只有改上限或两边一起改时才用 replace 写 "当前/上限"') + edge
  }
  const lines = []
  for (const row of Object.values(rules.state)) {
    const path = where(row) + (row.keys && !row.spread ? '/<条目>' : ''), entries = row.entries ? '（条目：' + row.entries.join('、') + '）' : ''
    if (row.fields) for (const [field, spec] of Object.entries(row.fields)) lines.push(row.label + '·' + spec.label + '（' + path + '/' + field + '）' + entries + '：' + specText(spec))
    else lines.push(row.label + '（' + path + '）' + entries + '：' + specText(row))
  }
  for (const row of Object.values(rules.derived)) lines.push(row.label + '（' + where(row) + '）：由规则算，不要写')
  return lines
}
