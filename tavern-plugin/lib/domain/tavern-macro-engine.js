import { MacroEngine } from '../vendor/sillytavern-macros/MacroEngine.js'
import { MacroRegistry, MacroCategory } from '../vendor/sillytavern-macros/MacroRegistry.js'
import { MacroParser } from '../vendor/sillytavern-macros/MacroParser.js'
import { MacroCstWalker } from '../vendor/sillytavern-macros/MacroCstWalker.js'
import { MACRO_VARIABLE_SHORTHAND_PATTERN } from '../vendor/sillytavern-macros/MacroLexer.js'
import { collectMacroDiagnostics } from '../vendor/sillytavern-macros/MacroDiagnostics.js'
import { ELSE_MARKER } from '../vendor/sillytavern-macros/constants.js'
import { isFalseBoolean } from '../vendor/sillytavern-macros/runtime.js'
import { resolveUserAvatarUrl, resolveCharAvatarUrl } from './avatar-macros.js'

let registered = false

const LEGACY_VARIABLE_EXPRESSION_PATTERN = new RegExp(
  '\\{\\{\\s*(getvar|getglobalvar)::\\s*(' + MACRO_VARIABLE_SHORTHAND_PATTERN.source + ')\\s*(\\?\\?=|\\|\\|=|\\+\\=|-\\=|==|!=|>=|<=|\\?\\?|\\|\\||>|<|=)\\s*([^{}]*?)\\s*\\}\\}',
  'g'
)
const VARIABLE_SHORTHAND_CONDITION_RE = new RegExp(`^([.$])(${MACRO_VARIABLE_SHORTHAND_PATTERN.source})$`)
const LEGACY_IDENTITY_TAG_RE = /<(user|char)>/gi
const HAS_LEGACY_IDENTITY_TAG_RE = /<(?:user|char)>/i
const SIMPLE_IDENTITY_TOKEN_RE = /\{\{(user|char)\}\}|<(user|char)>/gi

function str(value) {
  return value === undefined || value === null ? '' : String(value)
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

function registerMacros() {
  if (registered) return
  registered = true

  MacroRegistry.registerMacro('user', { category: MacroCategory.NAMES, handler: ({ env }) => env.names.user })
  MacroRegistry.registerMacro('char', { category: MacroCategory.NAMES, handler: ({ env }) => env.names.char })
  MacroRegistry.registerMacro('userAvatarPath', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.user })
  MacroRegistry.registerMacro('charAvatarPath', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.char })
  MacroRegistry.registerMacro('user_avatar', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.user })
  MacroRegistry.registerMacro('char_avatar', { category: MacroCategory.NAMES, handler: ({ env }) => env.avatars.char })
  MacroRegistry.registerMacro('lastUserMessage', { category: MacroCategory.CHAT, handler: ({ env }) => str(env.messages?.lastUserMessage) })
  MacroRegistry.registerMacro('//', {
    category: MacroCategory.UTILITY,
    unnamedArgs: [{ name: 'comment', optional: true, defaultValue: '' }],
    list: true,
    strictArgs: false,
    handler: () => ''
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
  const charName = str(context.charName)
  const customMacros = context.customMacros && typeof context.customMacros === 'object' ? context.customMacros : {}
  const dynamicMacros = Object.create(null)
  for (const [rawKey, rawValue] of Object.entries(customMacros)) {
    const key = str(rawKey).trim().toLowerCase()
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (rawValue === undefined || rawValue === null) continue
    dynamicMacros[key] = str(rawValue)
  }
  const hasCustomMacros = Object.keys(dynamicMacros).length > 0
  // Fast path: text only contains plain {{user}}/{{char}}/<user>/<char> without escapes or other macros,
  // and replacement names themselves do not introduce macro syntax.
  if (!hasCustomMacros && isSimpleIdentityOnly(source) && !userName.includes('{{') && !charName.includes('{{')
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
  const env = {
    content: source,
    names: { user: userName, char: charName },
    avatars: { user: resolveUserAvatarUrl(context), char: resolveCharAvatarUrl(context) },
    messages: { lastUserMessage: str(context.lastUserMessage) },
    character: {},
    system: { model: '' },
    functions: { postProcess: value => value },
    variables: { local, global },
    dynamicMacros,
    extra: {}
  }
  // Legacy identity tokens are macros too, not HTML elements.
  let rendered = normalizeLegacyVariableExpressions(hasLegacyTag ? source.replace(LEGACY_IDENTITY_TAG_RE, (_, name) => '{{' + name.toLowerCase() + '}}') : source)
  const diagnostics = []
  // Some ecosystem cards deliberately escape a macro once so that an outer
  // macro pass exposes it for the next pass. Resolve those delayed macros, but
  // cap the loop so malformed or self-producing macros cannot run forever.
  for (let pass = 0; pass < 3; pass += 1) {
    env.content = rendered
    const evaluated = collectMacroDiagnostics(() => MacroEngine.evaluate(rendered, env))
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
