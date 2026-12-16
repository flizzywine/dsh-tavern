import { MacroEngine } from '../vendor/sillytavern-macros/MacroEngine.js'
import { MacroRegistry, MacroCategory } from '../vendor/sillytavern-macros/MacroRegistry.js'
import { MacroParser } from '../vendor/sillytavern-macros/MacroParser.js'
import { MacroCstWalker } from '../vendor/sillytavern-macros/MacroCstWalker.js'
import { MACRO_VARIABLE_SHORTHAND_PATTERN } from '../vendor/sillytavern-macros/MacroLexer.js'
import { collectMacroDiagnostics } from '../vendor/sillytavern-macros/MacroDiagnostics.js'
import { ELSE_MARKER } from '../vendor/sillytavern-macros/constants.js'
import { isFalseBoolean } from '../vendor/sillytavern-macros/runtime.js'
import { resolveUserAvatarUrl, resolveCharAvatarUrl } from './avatar-macros.js'
import { entryRandom } from './worldbook-random-sequence.js'
import { presentMessages } from './scoped-messages.js'

let registered = false

const LEGACY_VARIABLE_EXPRESSION_PATTERN = new RegExp(
  '\\{\\{\\s*(getvar|getglobalvar)::\\s*(' + MACRO_VARIABLE_SHORTHAND_PATTERN.source + ')\\s*(\\?\\?=|\\|\\|=|\\+\\=|-\\=|==|!=|>=|<=|\\?\\?|\\|\\||>|<|=)\\s*([^{}]*?)\\s*\\}\\}',
  'g'
)
const VARIABLE_SHORTHAND_CONDITION_RE = new RegExp(`^([.$])(${MACRO_VARIABLE_SHORTHAND_PATTERN.source})$`)
const HAS_LEGACY_IDENTITY_TAG_RE = /<(?:user|char|bot|group|charifnotgroup)>/i
const HAS_GROUP_IDENTITY_TAG_RE = /<(?:group|charifnotgroup)>/i
const SIMPLE_IDENTITY_TOKEN_RE = /\{\{(user|char)\}\}|<(user|char|bot)>/gi

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function str(value) {
  return value === undefined || value === null ? '' : String(value)
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function resolveTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value && typeof value.getTime === 'function') {
    const ms = value.getTime()
    if (Number.isFinite(ms)) return ms
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value)
    if (Number.isFinite(num)) return num
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return NaN
}

function formatDurationMs(diffMs, { allowSeconds = false } = {}) {
  const abs = Math.abs(diffMs)
  if (abs < 1000 || (!allowSeconds && abs < 60_000)) return 'just now'
  if (allowSeconds && abs < 60_000) {
    const s = Math.floor(abs / 1000)
    return `${s} second${s === 1 ? '' : 's'}`
  }
  if (abs < 3_600_000) {
    const m = Math.floor(abs / 60_000)
    return `${m} minute${m === 1 ? '' : 's'}`
  }
  if (abs < 86_400_000) {
    const h = Math.floor(abs / 3_600_000)
    return `${h} hour${h === 1 ? '' : 's'}`
  }
  const d = Math.floor(abs / 86_400_000)
  return `${d} day${d === 1 ? '' : 's'}`
}

function formatDateWithTokens(date, format) {
  return str(format).replace(/YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|hh|h|mm|m|ss|s|A|a/g, token => {
    switch (token) {
      case 'YYYY': return String(date.getFullYear()).padStart(4, '0')
      case 'YY': return pad2(date.getFullYear() % 100)
      case 'MMMM': return MONTH_NAMES[date.getMonth()]
      case 'MMM': return MONTH_SHORT[date.getMonth()]
      case 'MM': return pad2(date.getMonth() + 1)
      case 'M': return String(date.getMonth() + 1)
      case 'dddd': return WEEKDAY_NAMES[date.getDay()]
      case 'ddd': return WEEKDAY_SHORT[date.getDay()]
      case 'DD': return pad2(date.getDate())
      case 'D': return String(date.getDate())
      case 'HH': return pad2(date.getHours())
      case 'H': return String(date.getHours())
      case 'hh': return pad2((date.getHours() % 12) || 12)
      case 'h': return String((date.getHours() % 12) || 12)
      case 'mm': return pad2(date.getMinutes())
      case 'm': return String(date.getMinutes())
      case 'ss': return pad2(date.getSeconds())
      case 's': return String(date.getSeconds())
      case 'A': return date.getHours() >= 12 ? 'PM' : 'AM'
      case 'a': return date.getHours() >= 12 ? 'pm' : 'am'
      default: return token
    }
  })
}

function splitEscapedChoices(value) {
  const result = []
  let current = ''
  let escaping = false
  for (const ch of str(value)) {
    if (escaping) {
      current += ch
      escaping = false
    } else if (ch === '\\') {
      escaping = true
    } else if (ch === ',') {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (escaping) current += '\\'
  result.push(current.trim())
  return result
}

function randomChoicesOf(args) {
  if (!Array.isArray(args) || args.length === 0) return []
  if (args.length > 1) return args.map(item => str(item).trim())
  const single = str(args[0])
  if (single === '') return []
  return splitEscapedChoices(single)
}

function rowTextOf(row, swipe) {
  if (row.bodyEdit?.role === 'user' && typeof row.text === 'string') return row.text
  if (Array.isArray(row.swipes) && typeof row.swipes[swipe] === 'string') return row.swipes[swipe]
  if (typeof row.sourceText === 'string') return row.sourceText
  if (typeof row.text === 'string') return row.text
  if (typeof row.message === 'string') return row.message
  if (typeof row.mes === 'string') return row.mes
  if (typeof row.content === 'string') return row.content
  if (Array.isArray(row.content)) {
    return row.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n')
  }
  return ''
}

function messageRole(row) {
  if (row.role === 'tavern-helper') return row.tavernRole || 'assistant'
  if (row.role) return row.role
  if (row.is_system === true) return 'system'
  if (row.is_user === true) return 'user'
  if (row.is_user === false) return 'assistant'
}

/** Freeze only scalar values: later template projection or depth insertion must
 * not mutate history macros. Sparse Chat windows retain their physical ids. */
export function deriveMessageContext(context = {}) {
  const rows = Array.isArray(context.messages) ? context.messages : []
  const input = context.currentInput
  const inputText = str(input?.text).trim()
  const requestId = str(input?.requestId).trim()
  let nextId = rows.length
  let existingInputId = -1
  let lastMessage = ''
  let lastUserMessage = ''
  let lastCharMessage = ''
  let lastMessageId = -1
  let lastUserMessageId = -1
  let lastCharMessageId = -1
  let firstId = -1, firstIncluded = -1
  const start = context.historyStartIndex ?? 0
  let currentSwipeId = 1, lastSwipeId = 1
  let lastMessageAt = NaN
  // presentMessages returns the original list for dense and lazy histories.
  // For sparse windows enumerate only the loaded keys, not every missing floor.
  const loaded = presentMessages(rows)
  const indices = loaded === rows ? null : Object.keys(rows).map(Number).sort((a, b) => a - b)
  for (let i = 0; i < loaded.length; i += 1) {
    const row = loaded[i]
    if (!row || typeof row !== 'object') continue
    const id = Number.isSafeInteger(row.message_id) && row.message_id >= 0 ? row.message_id : (indices?.[i] ?? i)
    nextId = Math.max(nextId, id + 1)
    if (row.stub === true || row.hidden === true || row.tavernHidden === true || row.is_hidden === true || row.regenerationDiscarded === true) continue
    const role = messageRole(row)
    const count = Array.isArray(row.swipes) && row.swipes.length ? row.swipes.length : 1
    const selected = Number(row.swipeId ?? row.swipe_id)
    const swipe = Number.isSafeInteger(selected) ? Math.max(0, Math.min(count - 1, selected)) : 0
    const text = rowTextOf(row, swipe)
    if (role === 'user' && inputText) {
      const savedId = str(row.source?.rpcId ?? row.requestId).trim()
      if ((requestId && requestId === savedId) || (row.placeholder && (!requestId || !savedId) && text.trim() === inputText)) existingInputId = id
    }
    if (row.placeholder === true && !text.trim()) continue
    if (firstId < 0) firstId = id
    if (id < start || (context.regenerationTarget && row.messageUid === context.regenerationTarget)) continue
    if (firstIncluded < 0) firstIncluded = id
    lastMessage = text
    lastMessageId = id
    const ts = resolveTimestampMs(row.createdAt ?? row.updatedAt ?? row.ts ?? row.send_date ?? row.timestamp)
    if (Number.isFinite(ts)) lastMessageAt = ts
    if (role === 'user') {
      lastUserMessage = text
      lastUserMessageId = id
    } else if (role === 'assistant' || role === 'char') {
      lastCharMessage = text
      lastCharMessageId = id
      currentSwipeId = swipe + 1
      lastSwipeId = count
    }
  }
  // A regeneration reuses the original player floor. Identical text alone is
  // not evidence that a separate player request has already been recorded.
  if (inputText && input.regenerate !== true) {
    const id = existingInputId >= 0 ? existingInputId : nextId
    if (firstId < 0 || id < firstId) firstId = id
    if (firstIncluded < 0 || id < firstIncluded) firstIncluded = id
    if (id >= lastUserMessageId) { lastUserMessage = inputText; lastUserMessageId = id }
    if (id >= lastMessageId) { lastMessage = inputText; lastMessageId = id }
  }
  const explicitAt = resolveTimestampMs(context.lastMessageAt)
  return Object.freeze({
    lastMessage: str(context.lastMessage ?? lastMessage),
    lastUserMessage: str(context.lastUserMessage) || lastUserMessage,
    lastCharMessage: str(context.lastCharMessage ?? lastCharMessage),
    lastMessageId: str(context.lastMessageId ?? lastMessageId),
    lastUserMessageId: str(context.lastUserMessageId ?? lastUserMessageId),
    lastCharMessageId: str(context.lastCharMessageId ?? lastCharMessageId),
    firstIncludedMessageId: str(context.firstIncludedMessageId ?? firstIncluded),
    firstDisplayedMessageId: str(context.firstDisplayedMessageId ?? firstId),
    lastMessageAt: Number.isFinite(explicitAt) ? explicitAt : lastMessageAt,
    currentSwipeId: str(context.currentSwipeId ?? currentSwipeId),
    lastSwipeId: str(context.lastSwipeId ?? lastSwipeId)
  })
}

function variableStore(initial = {}) {
  const values = Object.assign({}, initial && typeof initial === 'object' ? initial : {})
  return {
    get(name) { return values[name] },
    has(name) { return Object.hasOwn(values, name) },
    set(name, value) { values[name] = value },
    add(name, value) {
      const current = values[name]
      const left = Number(current)
      const right = Number(value)
      values[name] = current !== undefined && Number.isFinite(left) && Number.isFinite(right)
        ? left + right
        : str(current) + str(value)
      return values[name]
    },
    inc(name) {
      const current = Number(values[name])
      values[name] = (Number.isFinite(current) ? current : 0) + 1
      return values[name]
    },
    dec(name) {
      const current = Number(values[name])
      values[name] = (Number.isFinite(current) ? current : 0) - 1
      return values[name]
    },
    delete(name) { delete values[name] },
    snapshot() { return Object.assign({}, values) }
  }
}

function splitOnTopLevelElse(content) {
  const { cst } = MacroParser.parseDocument(content)
  const macroNodes = cst && cst.children && Array.isArray(cst.children.macro) ? cst.children.macro : []
  let depth = 0
  for (const macroNode of macroNodes) {
    const info = MacroCstWalker.extractMacroInfo(macroNode)
    if (!info) continue
    if (info.name === 'if' && !info.isClosing && info.argCount === 1) depth++
    else if (info.name === 'if' && info.isClosing) depth--
    else if (info.name === 'else' && depth === 0) {
      return { thenBranch: content.slice(0, info.startOffset), elseBranch: content.slice(info.endOffset + 1) }
    }
  }
  return { thenBranch: content, elseBranch: undefined }
}

function registerAccessor(name, scope, action) {
  const args = [{ name: 'name' }]
  if (action === 'set' || action === 'add') args.push({ name: 'value', optional: true, defaultValue: '' })
  MacroRegistry.registerMacro(name, {
    category: MacroCategory.VARIABLE,
    unnamedArgs: args,
    handler: ({ unnamedArgs, env }) => {
      const store = env.variables[scope]
      const key = str(unnamedArgs[0])
      if (action === 'get') return store.get(key)
      if (action === 'set') { store.set(key, unnamedArgs[1]); return '' }
      if (action === 'add') { store.add(key, unnamedArgs[1]); return '' }
      if (action === 'inc') return store.inc(key)
      if (action === 'dec') return store.dec(key)
      if (action === 'has') return store.has(key) ? 'true' : 'false'
      if (action === 'delete') { store.delete(key); return '' }
      return ''
    }
  })
}

function isPreserveVolatile(env) {
  return env.extra?.volatileMode === 'preserve'
}

function isSkipRandom(env) {
  return env.extra?.volatileMode === 'preserve' || env.extra?.volatileMode === 'no-random'
}

// Volatile macros delay argument resolution so preserve/no-random can keep the
// whole call literal without running side-effect macros in its arguments.
function resolveDelayedArg(value, resolve) {
  const raw = str(value)
  return typeof resolve === 'function' && raw.includes('{{') ? resolve(raw) : raw
}

function registerMacros() {
  if (registered) return
  registered = true

  MacroRegistry.registerMacro('user', { category: MacroCategory.NAMES, handler: ({ env }) => env.names.user })
  MacroRegistry.registerMacro('char', { category: MacroCategory.NAMES, handler: ({ env }) => env.names.char })
  MacroRegistry.registerMacro('group', {
    category: MacroCategory.NAMES,
    aliases: [{ alias: 'groupNotMuted' }],
    handler: ({ env }) => str(env.names.group || env.names.char)
  })
  MacroRegistry.registerMacro('charIfNotGroup', { category: MacroCategory.NAMES, handler: ({ env }) => env.names.char })
  MacroRegistry.registerMacro('notChar', { category: MacroCategory.NAMES, handler: ({ env }) => env.names.user })
  MacroRegistry.registerMacro('userAvatarPath', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.user })
  MacroRegistry.registerMacro('charAvatarPath', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.char })
  MacroRegistry.registerMacro('user_avatar', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.user })
  MacroRegistry.registerMacro('char_avatar', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.char })

  MacroRegistry.registerMacro('description', { category: MacroCategory.CHARACTER, handler: ({ env }) => str(env.character?.description) })
  MacroRegistry.registerMacro('personality', { category: MacroCategory.CHARACTER, handler: ({ env }) => str(env.character?.personality) })
  MacroRegistry.registerMacro('scenario', { category: MacroCategory.CHARACTER, handler: ({ env }) => str(env.character?.scenario) })
  MacroRegistry.registerMacro('persona', { category: MacroCategory.CHARACTER, handler: ({ env }) => str(env.character?.persona) })
  MacroRegistry.registerMacro('mesExamples', { category: MacroCategory.CHARACTER, handler: ({ env }) => str(env.character?.mesExamples) })
  MacroRegistry.registerMacro('mesExamplesRaw', { category: MacroCategory.CHARACTER, handler: ({ env }) => str(env.character?.mesExamplesRaw) })
  MacroRegistry.registerMacro('charPrompt', {
    category: MacroCategory.CHARACTER,
    aliases: [{ alias: 'systemPrompt' }],
    handler: ({ env }) => str(env.character?.charPrompt)
  })
  MacroRegistry.registerMacro('charJailbreak', {
    category: MacroCategory.CHARACTER,
    aliases: [{ alias: 'jailbreakPrompt' }],
    handler: ({ env }) => str(env.character?.charJailbreak)
  })

  for (const [macroName, prop] of [
    ['lastMessage', 'lastMessage'],
    ['lastUserMessage', 'lastUserMessage'],
    ['lastCharMessage', 'lastCharMessage'],
    ['lastMessageId', 'lastMessageId'],
    ['lastUserMessageId', 'lastUserMessageId'],
    ['lastCharMessageId', 'lastCharMessageId'],
    ['firstIncludedMessageId', 'firstIncludedMessageId'],
    ['firstDisplayedMessageId', 'firstDisplayedMessageId'],
    ['currentSwipeId', 'currentSwipeId'],
    ['lastSwipeId', 'lastSwipeId']
  ]) {
    MacroRegistry.registerMacro(macroName, {
      category: MacroCategory.CHAT,
      delayArgResolution: true,
      handler: ({ env, rawOriginal }) => (isPreserveVolatile(env) ? rawOriginal : str(env.messages?.[prop]))
    })
  }

  for (const name of ['model', 'maxPrompt', 'lastGenerationType', 'isMobile']) {
    MacroRegistry.registerMacro(name, {
      category: MacroCategory.STATE,
      delayArgResolution: true,
      handler: ({ env, rawOriginal }) => isPreserveVolatile(env) ? rawOriginal : str(env.system?.[name])
    })
  }

  MacroRegistry.registerMacro('newline', { category: MacroCategory.UTILITY, handler: () => '\n' })
  MacroRegistry.registerMacro('space', {
    category: MacroCategory.UTILITY,
    unnamedArgs: [{ name: 'count', optional: true, defaultValue: '1' }],
    strictArgs: false,
    handler: ({ unnamedArgs }) => {
      const raw = unnamedArgs[0]
      const count = raw === undefined || raw === '' ? 1 : Number(raw)
      const bounded = Number.isFinite(count) ? Math.max(0, Math.min(100, Math.trunc(count))) : 1
      return ' '.repeat(bounded)
    }
  })
  MacroRegistry.registerMacro('noop', {
    category: MacroCategory.UTILITY,
    unnamedArgs: [{ name: 'ignored', optional: true, defaultValue: '' }],
    list: true,
    strictArgs: false,
    handler: () => ''
  })
  MacroRegistry.registerMacro('reverse', {
    category: MacroCategory.UTILITY,
    unnamedArgs: [{ name: 'text', optional: true, defaultValue: '' }],
    strictArgs: false,
    handler: ({ unnamedArgs }) => [...str(unnamedArgs[0])].reverse().join('')
  })
  MacroRegistry.registerMacro('original', { category: MacroCategory.PROMPTS, handler: ({ env }) => str(env.extra?.original) })
  MacroRegistry.registerMacro('//', {
    category: MacroCategory.UTILITY,
    unnamedArgs: [{ name: 'comment', optional: true, defaultValue: '' }],
    list: true,
    strictArgs: false,
    handler: () => ''
  })

  MacroRegistry.registerMacro('time', {
    category: MacroCategory.TIME,
    unnamedArgs: [{ name: 'utcOffset', optional: true, defaultValue: '' }],
    strictArgs: false,
    delayArgResolution: true,
    handler: ({ unnamedArgs, env, rawOriginal, resolve }) => {
      if (isPreserveVolatile(env)) return rawOriginal
      const nowMs = env.extra?.nowMs ?? Date.now()
      const spec = str(resolveDelayedArg(unnamedArgs[0], resolve)).trim()
      if (spec) {
        const match = spec.match(/^(?:utc)?\s*([+-])\s*(\d+(?:\.\d+)?)(?::(\d{2}))?$/i)
        if (match) {
          const minutes = (match[1] === '-' ? -1 : 1) * (Math.round(Number(match[2]) * 60) + (match[3] ? Number(match[3]) : 0))
          const shifted = new Date(nowMs + minutes * 60_000)
          return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`
        }
      }
      const date = new Date(nowMs)
      return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }
  })
  MacroRegistry.registerMacro('date', {
    category: MacroCategory.TIME,
    handler: ({ env, rawOriginal }) => {
      if (isPreserveVolatile(env)) return rawOriginal
      const date = new Date(env.extra?.nowMs ?? Date.now())
      return `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
    }
  })
  MacroRegistry.registerMacro('weekday', {
    category: MacroCategory.TIME,
    handler: ({ env, rawOriginal }) => (isPreserveVolatile(env) ? rawOriginal : WEEKDAY_NAMES[new Date(env.extra?.nowMs ?? Date.now()).getDay()])
  })
  MacroRegistry.registerMacro('isotime', {
    category: MacroCategory.TIME,
    handler: ({ env, rawOriginal }) => {
      if (isPreserveVolatile(env)) return rawOriginal
      const date = new Date(env.extra?.nowMs ?? Date.now())
      return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }
  })
  MacroRegistry.registerMacro('isodate', {
    category: MacroCategory.TIME,
    handler: ({ env, rawOriginal }) => {
      if (isPreserveVolatile(env)) return rawOriginal
      const date = new Date(env.extra?.nowMs ?? Date.now())
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
    }
  })
  MacroRegistry.registerMacro('datetimeformat', {
    category: MacroCategory.TIME,
    unnamedArgs: [{ name: 'format', optional: true, defaultValue: '' }],
    strictArgs: false,
    delayArgResolution: true,
    handler: ({ unnamedArgs, env, rawOriginal, resolve }) => {
      if (isPreserveVolatile(env)) return rawOriginal
      const format = str(resolveDelayedArg(unnamedArgs[0], resolve))
      if (!format) return ''
      return formatDateWithTokens(new Date(env.extra?.nowMs ?? Date.now()), format)
    }
  })
  MacroRegistry.registerMacro('idle_duration', {
    category: MacroCategory.TIME,
    handler: ({ env, rawOriginal }) => {
      if (isPreserveVolatile(env)) return rawOriginal
      const at = env.messages?.lastMessageAt
      if (!Number.isFinite(at)) return 'just now'
      const diff = Math.max(0, (env.extra?.nowMs ?? Date.now()) - at)
      return formatDurationMs(diff)
    }
  })
  MacroRegistry.registerMacro('timeDiff', {
    category: MacroCategory.TIME,
    unnamedArgs: [{ name: 'first', optional: true, defaultValue: '' }, { name: 'second', optional: true, defaultValue: '' }],
    strictArgs: false,
    delayArgResolution: true,
    handler: ({ unnamedArgs, env, rawOriginal, resolve }) => {
      if (isPreserveVolatile(env)) return rawOriginal
      const a = resolveTimestampMs(resolveDelayedArg(unnamedArgs[0], resolve))
      const b = resolveTimestampMs(resolveDelayedArg(unnamedArgs[1], resolve))
      if (!Number.isFinite(a) || !Number.isFinite(b)) return ''
      return formatDurationMs(Math.abs(b - a), { allowSeconds: true })
    }
  })

  MacroRegistry.registerMacro('roll', {
    category: MacroCategory.RANDOM,
    unnamedArgs: [{ name: 'formula', optional: true, defaultValue: '' }],
    strictArgs: false,
    delayArgResolution: true,
    handler: ({ unnamedArgs, env, rawOriginal, resolve }) => {
      if (isSkipRandom(env)) return rawOriginal
      const formula = str(resolveDelayedArg(unnamedArgs[0], resolve))
      const match = formula.match(/^\s*(?:(\d*)d(\d+)|(\d+))(?:\s*([+-])\s*(\d+))?\s*$/i)
      if (!match) return rawOriginal
      const count = Number(match[1] || 1)
      const faces = Number(match[2] || match[3])
      if (count < 1 || count > 1000 || faces < 1 || !Number.isSafeInteger(faces)) return rawOriginal
      const nextRandom = env.extra?.nextRandom || Math.random
      let total = 0
      for (let i = 0; i < count; i += 1) total += 1 + Math.floor(nextRandom() * faces)
      const modifier = match[5] ? (match[4] === '-' ? -1 : 1) * Number(match[5]) : 0
      return String(total + modifier)
    }
  })
  MacroRegistry.registerMacro('random', {
    category: MacroCategory.RANDOM,
    list: true,
    strictArgs: false,
    delayArgResolution: true,
    handler: ({ args, env, rawOriginal, resolve }) => {
      if (isSkipRandom(env)) return rawOriginal
      const choices = randomChoicesOf(Array.isArray(args) ? args.map(arg => resolveDelayedArg(arg, resolve)) : [])
      if (choices.length === 0) return ''
      const nextRandom = env.extra?.nextRandom || Math.random
      return choices[Math.min(choices.length - 1, Math.floor(nextRandom() * choices.length))]
    }
  })
  MacroRegistry.registerMacro('pick', {
    category: MacroCategory.RANDOM,
    list: true,
    strictArgs: false,
    delayArgResolution: true,
    handler: ({ args, env, rawOriginal, globalOffset, resolve }) => {
      if (isSkipRandom(env)) return rawOriginal
      const choices = randomChoicesOf(Array.isArray(args) ? args.map(arg => resolveDelayedArg(arg, resolve)) : [])
      if (choices.length === 0) return ''
      const pickFn = entryRandom(str(env.extra?.pickSeed), `${globalOffset}:${choices.join('\0')}`)
      return choices[Math.min(choices.length - 1, Math.floor(pickFn() * choices.length))]
    }
  })

  registerAccessor('getvar', 'local', 'get')
  registerAccessor('setvar', 'local', 'set')
  registerAccessor('addvar', 'local', 'add')
  registerAccessor('incvar', 'local', 'inc')
  registerAccessor('decvar', 'local', 'dec')
  registerAccessor('hasvar', 'local', 'has')
  registerAccessor('deletevar', 'local', 'delete')
  registerAccessor('getglobalvar', 'global', 'get')
  registerAccessor('setglobalvar', 'global', 'set')
  registerAccessor('addglobalvar', 'global', 'add')
  registerAccessor('incglobalvar', 'global', 'inc')
  registerAccessor('decglobalvar', 'global', 'dec')
  registerAccessor('hasglobalvar', 'global', 'has')
  registerAccessor('deleteglobalvar', 'global', 'delete')

  MacroRegistry.registerMacro('if', {
    category: MacroCategory.UTILITY,
    unnamedArgs: [{ name: 'condition' }, { name: 'content' }],
    delayArgResolution: true,
    handler: ({ unnamedArgs: [rawCondition, rawContent], flags, resolve, trimContent }) => {
      let inverted = false
      let condition = str(rawCondition)
      if (/^\s*!/.test(condition)) {
        inverted = true
        condition = condition.replace(/^\s*!\s*/, '')
      }
      condition = resolve(condition)
      const shorthand = condition.match(VARIABLE_SHORTHAND_CONDITION_RE)
      if (shorthand) condition = resolve(`{{${shorthand[1] === '.' ? 'getvar' : 'getglobalvar'}::${shorthand[2]}}}`)
      else {
        const definition = MacroRegistry.getPrimaryMacro(condition)
        if (definition && definition.minArgs === 0) condition = resolve(`{{${condition}}}`)
      }
      let falsy = condition === '' || isFalseBoolean(condition)
      if (inverted) falsy = !falsy
      const branches = splitOnTopLevelElse(str(rawContent))
      const selected = falsy ? branches.elseBranch : branches.thenBranch
      if (selected === undefined) return ''
      const result = resolve(selected)
      return flags.preserveWhitespace ? result : trimContent(result)
    }
  })
  MacroRegistry.registerMacro('else', { category: MacroCategory.UTILITY, handler: () => ELSE_MARKER })
}

function normalizeLegacyVariableExpressions(text) {
  return str(text).replace(LEGACY_VARIABLE_EXPRESSION_PATTERN, function (_match, accessor, name, operator, value) {
    return '{{' + (accessor === 'getglobalvar' ? '$' : '.') + name + ' ' + operator + ' ' + value.trim() + '}}'
  })
}

function isSimpleIdentityOnly(source) {
  if (source.includes('\\{') || source.includes('\\}')) return false
  let pos = 0
  while (true) {
    const idx = source.indexOf('{{', pos)
    if (idx < 0) return true
    if (source.startsWith('{{user}}', idx) || source.startsWith('{{char}}', idx)) {
      pos = idx + 8
      continue
    }
    return false
  }
}

/**
 * SillyTavern Macros 2.0 compatibility seam.
 * Unknown macros remain unchanged; callers receive updated variable snapshots.
 */
export function renderTavernMacros(text, context = {}) {
  const source = str(text)
  const hasBraces = source.includes('{{')
  const hasLegacyTag = HAS_LEGACY_IDENTITY_TAG_RE.test(source)
  if (!hasBraces && !hasLegacyTag) {
    return {
      text: source,
      localVariables: Object.assign({}, context.localVariables && typeof context.localVariables === 'object' ? context.localVariables : {}),
      globalVariables: Object.assign({}, context.globalVariables && typeof context.globalVariables === 'object' ? context.globalVariables : {}),
      diagnostics: []
    }
  }
  const userName = str(context.userName) || '你'
  const charName = str(context.charName || context.card?.name)
  const customMacros = context.customMacros && typeof context.customMacros === 'object' ? context.customMacros : {}
  const dynamicMacros = Object.create(null)
  for (const [rawKey, rawValue] of Object.entries(customMacros)) {
    const key = str(rawKey).trim().toLowerCase()
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (rawValue === undefined || rawValue === null) continue
    dynamicMacros[key] = str(rawValue)
  }
  const hasCustomMacros = Object.keys(dynamicMacros).length > 0
  // Fast path: text only contains plain {{user}}/{{char}}/<user>/<char>/<bot> without escapes or other macros,
  // and replacement names themselves do not introduce macro syntax.
  if (!hasCustomMacros && !HAS_GROUP_IDENTITY_TAG_RE.test(source) && isSimpleIdentityOnly(source)
    && !userName.includes('{{') && !charName.includes('{{')
    && !userName.includes('\\{') && !charName.includes('\\{')
    && !HAS_LEGACY_IDENTITY_TAG_RE.test(userName) && !HAS_LEGACY_IDENTITY_TAG_RE.test(charName)) {
    const fastText = source.replace(SIMPLE_IDENTITY_TOKEN_RE, (_, braceName, tagName) => {
      const name = (braceName || tagName).toLowerCase()
      return name === 'user' ? userName : charName
    })
    return {
      text: fastText,
      localVariables: Object.assign({}, context.localVariables && typeof context.localVariables === 'object' ? context.localVariables : {}),
      globalVariables: Object.assign({}, context.globalVariables && typeof context.globalVariables === 'object' ? context.globalVariables : {}),
      diagnostics: []
    }
  }
  registerMacros()
  const local = variableStore(context.localVariables)
  const global = variableStore(context.globalVariables)
  const volatileMode = context.volatileMode === 'preserve' ? 'preserve' : (context.volatileMode === 'no-random' ? 'no-random' : 'evaluate')
  const resolvedNow = resolveTimestampMs(context.now)
  const nowMs = Number.isFinite(resolvedNow) ? resolvedNow : Date.now()
  const seed = str(context.randomSeed)
  const nextRandom = typeof context.random === 'function' ? context.random : (seed !== '' ? entryRandom(seed, 'macro') : Math.random)
  // {{pick}} is stable for a chat, unlike per-turn roll/random draws.
  const pickSeed = str(context.chatId) || seed || charName || 'pick'
  const mesExamplesRaw = str(context.mesExamplesRaw ?? context.card?.mes_example)
  const env = {
    content: source,
    names: { user: userName, char: charName, group: str(context.group) || charName },
    avatars: { user: resolveUserAvatarUrl(context), char: resolveCharAvatarUrl(context) },
    messages: context.messageContext ?? deriveMessageContext(context),
    character: {
      description: str(context.description ?? context.card?.description),
      personality: str(context.personality ?? context.card?.personality),
      scenario: str(context.scenario ?? context.card?.scenario),
      persona: str(context.persona ?? context.personaDescription),
      mesExamples: str(context.mesExamples ?? mesExamplesRaw),
      mesExamplesRaw,
      charPrompt: str(context.charPrompt ?? context.systemPrompt ?? context.card?.system_prompt),
      charJailbreak: str(context.charJailbreak ?? context.jailbreakPrompt ?? context.card?.post_history_instructions)
    },
    system: {
      model: str(context.model),
      maxPrompt: context.maxPrompt !== undefined && context.maxPrompt !== null ? str(context.maxPrompt) : '',
      lastGenerationType: str(context.lastGenerationType),
      isMobile: Boolean(context.isMobile)
    },
    functions: { postProcess: value => value },
    variables: { local, global },
    dynamicMacros,
    extra: {
      original: str(context.original),
      volatileMode,
      nowMs,
      nextRandom,
      pickSeed
    }
  }
  // Core pre-processors rewrite legacy tags (<USER>/<BOT>/<GROUP>/...) and {{time_UTC±N}}.
  let rendered = normalizeLegacyVariableExpressions(source)
  const diagnostics = []
  // Some ecosystem cards deliberately escape a macro once so that an outer
  // macro pass exposes it for the next pass. Resolve those delayed macros, but
  // cap the loop so malformed or self-producing macros cannot run forever.
  for (let pass = 0; pass < 3; pass += 1) {
    env.content = rendered
    const evaluated = collectMacroDiagnostics(() => MacroEngine.evaluate(rendered, env))
    // Only the overriding prompt can refer back to the original. Its contents
    // may contain ordinary macros but cannot recursively include themselves.
    env.extra.original = ''
    diagnostics.push(...evaluated.diagnostics)
    if (evaluated.value === rendered) break
    rendered = evaluated.value
    if (!rendered.includes('{{')) break
  }
  return {
    text: rendered,
    localVariables: local.snapshot(),
    globalVariables: global.snapshot(),
    diagnostics
  }
}
