import { isCustomWorldbookEntry, isMvuCodeEntry, isMvuUpdateEntry } from './worldbook-mvu-entry.js'
import { worldBookChannel } from './worldbook-channel.js'
import { parse } from './lazy-acorn.js'

const MACRO_COMMENT_RE = /\{\{\s*[!?~#/>]*\s*\/\/[^{}]*\}\}/g

/** Strip pure ST comment macros (`{{// ...}}` without nested `{{`/`}}`).
 * Leaves EJS bodies untouched so template literals containing `{{//` stay intact. */
export function stripWorldbookMacroComments(value) {
  const text = String(value ?? '')
  if (!text.includes('{{') || !text.includes('//') || /<%|%>/.test(text)) return text
  return text.replace(MACRO_COMMENT_RE, '')
}

/** Static-entry body with pure `{{// ...}}` comments removed; untouched when no comment matched. */
export function staticWorldbookContent(value) {
  const raw = String(value ?? '')
  const stripped = stripWorldbookMacroComments(raw)
  return stripped === raw ? raw : stripped.trim()
}

export function hasWorldbookPreprocessingSyntax(entry = {}) {
  return /^@@/m.test(String(entry.content || '')) || /\[(?:GENERATE:|RENDER:|InitialVariables|Preprocessing)|@INJECT/.test(String(entry.content || '') + '\n' + String(entry.comment || entry.title || ''))
}

// The template engine seeds a chat's initial variables from entries naming
// [InitialVariables] in the comment or carrying the @@initial_variables operation.
// Deliberately looser than the engine's own match: a false positive costs one worker
// start on the unchanged path, a false negative would drop real initial values.
export function hasInitialVariablesEntry(entry) {
  const comment = String(entry?.comment ?? entry?.title ?? '')
  const body = String(entry?.content ?? '')
  return /@@initial_variables\b/.test(body) || /\[InitialVariables\]/i.test(comment)
}

// Plot entries follow the ordinary placement and rendering rules.
function hasRuntimeLabel(entry) {
  const name = String(entry.comment || entry.title || '')
  return /\[(?:initvar|initialvariables|mvu[_ -](?!plot\]))/i.test(name)
}

/** Conservative, execution-free classification of authoritative worldbook entries.
 * Flat `{{// ...}}` comment macros carry no runtime output and are ignored; nested
 * or EJS delimiters remain dynamic so host interpretation wins.
 * Only simple built-in read macros are dependency tracked. Arbitrary EJS and
 * decorators retain the native request occasion; this is not a purity proof.
 */
export function classifyWorldbookEntry(entry = {}) {
  const rawBody = String(entry.content ?? '')
  const ejs = /<%|%>/.test(rawBody)
  const body = ejs ? rawBody : stripWorldbookMacroComments(rawBody)
  const decorators = hasWorldbookPreprocessingSyntax(entry)
  const macros = /\{\{|\}\}/.test(body)
  const program = isMvuUpdateEntry(entry) || isMvuCodeEntry(entry) || isCustomWorldbookEntry(entry) || hasRuntimeLabel(entry) || /<script\b|```\s*(?:javascript|js|typescript|ts|ejs)\b/i.test(body)
  const gateControlled = entry.gateControlled === true
  const dynamic = ejs || decorators || macros || program || gateControlled
  const dependencies = []
  let nativeFallback = ejs || decorators || program
  if (macros) {
    const remainder = body.replace(/\{\{\s*(getvar|getglobalvar|hasvar|hasglobalvar)\s*::\s*([^{}:=<>!?|+]+?)\s*\}\}/gi, (_, name, key) => {
      dependencies.push({ scope: /global/i.test(name) ? 'global' : 'local', key: key.trim() })
      return ''
    }).replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, name) => {
      dependencies.push({ scope: 'identity', key: name.toLowerCase() }); return ''
    })
    if (/\{\{|\}\}/.test(remainder)) nativeFallback = true
  }
  const constant = entry.constant === true
  const channel = constant ? worldBookChannel(entry) : 'auto'
  const kind = dynamic
    ? (constant ? 'dynamic-constant' : 'dynamic-conditional')
    : !constant ? 'static-skill'
      : channel === 'tail' ? 'static-tail' : 'static-constant'
  return { kind, channel, dynamic, constant, gateControlled, dependencies, nativeFallback, occasion: nativeFallback ? 'request' : 'dependency' }
}

/** An entry whose only template syntax is {{char}}/{{user}}: names are fixed for a game (they change only when the
 * player or card is renamed), so the play book carries it with the current names as an ordinary static entry. */
export function isIdentityOnlyEntry(entry = {}) {
  const type = classifyWorldbookEntry(entry)
  return type.dynamic && !type.nativeFallback && type.dependencies.length > 0 && type.dependencies.every(dependency => dependency.scope === 'identity')
}

/** A constant whose only template syntax is {{char}}/{{user}}. */
export function isIdentityOnlyConstant(entry = {}) {
  return classifyWorldbookEntry(entry).kind === 'dynamic-constant' && isIdentityOnlyEntry(entry)
}

/** The entry with {{char}}/{{user}} replaced by this game's names, the way the macro engine reads them. */
export function withIdentityNames(entry, { user, char }) {
  return { ...entry, content: staticWorldbookContent(entry.content).replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, name) => name.toLowerCase() === 'char' ? char : user) }
}

/** Optional static knowledge is searchable; runtime rules retain native delivery. */
export function isStaticWorldbookSkillEntry(entry = {}) {
  return entry.enabled !== false && staticWorldbookContent(entry.content).trim() !== '' && classifyWorldbookEntry(entry).kind === 'static-skill'
}

/** Display-only templates can be read on demand. Unknown/effectful code and
 * variable settlement rules retain the original runtime delivery path. */
export function isWorldbookRuntimeEntry(entry = {}) {
  if (entry.gateControlled === true) return true
  const rawBody = String(entry.content ?? '')
  const body = /<%|%>/.test(rawBody) ? rawBody : stripWorldbookMacroComments(rawBody)
  return isMvuUpdateEntry(entry) || isMvuCodeEntry(entry) || isCustomWorldbookEntry(entry) || hasWorldbookPreprocessingSyntax(entry) ||
    hasRuntimeLabel(entry) ||
    /<script\b|```\s*(?:javascript|js|typescript|ts|ejs)\b/i.test(body) ||
    /<%(?![=-])/.test(body) ||
    /\{\{/.test(body.replace(/\{\{\s*(?:(?:getvar|getglobalvar|hasvar|hasglobalvar)\s*::[^{}]+|char|user)\s*\}\}/gi, ''))
}

function isSimpleCondition(node) {
  switch (node.type) {
    case 'Identifier':
    case 'Literal': return true
    case 'MemberExpression': return isSimpleCondition(node.object) && isSimpleCondition(node.property)
    case 'BinaryExpression':
    case 'LogicalExpression': return isSimpleCondition(node.left) && isSimpleCondition(node.right)
    case 'UnaryExpression': return node.operator !== 'delete' && isSimpleCondition(node.argument)
    case 'CallExpression': return node.callee.type === 'Identifier' && ['Number', 'String', 'Boolean'].includes(node.callee.name) &&
      node.arguments.every(isSimpleCondition)
    default: return false
  }
}

/** Recognize prose gated by simple EJS if blocks for an existence hint.
 * Unknown templates and runtime controllers remain undiscoverable on a miss. */
export function isWorldbookConditionalProse(entry) {
  if (hasWorldbookPreprocessingSyntax(entry)) return false
  const parts = String(entry.content ?? '').split(/<%_?([\s\S]*?)[_-]?%>/)
  if (parts.length < 3) return false
  let depth = 0, hasConditionalText = false
  for (let index = 1; index < parts.length; index += 2) {
    const code = parts[index].trim()
    if (code === '}') {
      if (--depth < 0) return false
    } else {
      if (!/^if\s*\(/.test(code) || !code.endsWith('{')) return false
      try {
        const { body } = parse(code + '\n}', { ecmaVersion: 'latest' })
        const [branch] = body
        if (body.length !== 1 || branch.type !== 'IfStatement' || branch.consequent.type !== 'BlockStatement' ||
            branch.consequent.body.length || branch.alternate || !isSimpleCondition(branch.test)) return false
      } catch { return false }
      depth++
    }
    if (depth && parts[index + 1].trim()) hasConditionalText = true
  }
  const content = parts.filter((_, index) => index % 2 === 0).join('\n')
  return depth === 0 && hasConditionalText && !/<%|%>/.test(content) && !isWorldbookRuntimeEntry({ ...entry, content })
}
