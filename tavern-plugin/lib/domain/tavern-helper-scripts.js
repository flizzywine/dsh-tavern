import { projectTavernHostScript } from './tavern-host-script-projection.js'
import { normalizeJsonCopy } from './copy-json-tree.js'
import { parse } from './lazy-acorn.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : normalizeJsonCopy(value)
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function unwrapScriptContent(raw) {
  return str(raw).replace(/^\s*```(?:javascript|js)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```\s*$/i, '$1')
}

function isHostOwnedMvuBundleUrl(url) {
  if (typeof url !== 'string') return false
  return /MagicalAstrogy\/MagVarUpdate(?:@[^/'"]*)?\/(?:artifact\/)?[\w.-]*bundle[\w.-]*\.m?js(?:[?#]|$)/i.test(url)
    || /NLKASHEI\/MVU-offline/i.test(url)
}

function isHostOwnedMvuImportStatement(stmt) {
  if (!stmt || typeof stmt !== 'object') return false
  if (stmt.type === 'ImportDeclaration') {
    return Array.isArray(stmt.specifiers) && stmt.specifiers.length === 0
      && stmt.source?.type === 'Literal' && isHostOwnedMvuBundleUrl(stmt.source.value)
  }
  if (stmt.type === 'ExpressionStatement') {
    const expr = stmt.expression?.type === 'AwaitExpression' ? stmt.expression.argument : stmt.expression
    return expr?.type === 'ImportExpression'
      && expr.source?.type === 'Literal' && isHostOwnedMvuBundleUrl(expr.source.value)
  }
  return false
}

function analyzeHostOwnedMvuContent(content) {
  if (!/(?:MagicalAstrogy\/MagVarUpdate|NLKASHEI\/MVU-offline)/i.test(content)) {
    return { content, stripped: false, pureMvuLoader: false }
  }
  let tree = null
  try {
    tree = parse(content, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true
    })
  } catch {}
  if (tree && Array.isArray(tree.body)) {
    const removals = []
    let otherStatements = 0
    for (const stmt of tree.body) {
      if (stmt.type === 'EmptyStatement') continue
      if (isHostOwnedMvuImportStatement(stmt)) removals.push({ start: stmt.start, end: stmt.end })
      else otherStatements++
    }
    if (removals.length === 0) return { content, stripped: false, pureMvuLoader: false }
    if (otherStatements === 0) return { content, stripped: true, pureMvuLoader: true }
    const chunks = []
    let cursor = 0
    for (const { start, end } of removals) {
      if (start > cursor) chunks.push(content.slice(cursor, start))
      const newlines = content.slice(start, end).match(/\r?\n/g)
      chunks.push('/* host-owned MVU bundle import stripped */' + (newlines ? newlines.join('') : ''))
      cursor = end
    }
    if (cursor < content.length) chunks.push(content.slice(cursor))
    return { content: chunks.join(''), stripped: true, pureMvuLoader: false }
  }
  const fallbackPattern = /^([^\S\r\n]*)(?:await\s+)?import\s*(?:\(\s*)?['"][^'"]*(?:MagicalAstrogy\/MagVarUpdate(?:@[^/'"]*)?\/(?:artifact\/)?[\w.-]*bundle[\w.-]*\.m?js(?:[?#][^'"]*)?|NLKASHEI\/MVU-offline[^'"]*)['"](?:\s*\))?\s*;?/gim
  let matched = false
  const replaced = content.replace(fallbackPattern, (_full, indent) => {
    matched = true
    return indent + '/* host-owned MVU bundle import stripped */'
  })
  if (!matched) return { content, stripped: false, pureMvuLoader: false }
  const remaining = replaced.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\r\n]*/g, '').trim()
  if (remaining === '') return { content, stripped: true, pureMvuLoader: true }
  return { content: replaced, stripped: true, pureMvuLoader: false }
}

export function stripHostOwnedMvuImports(rawContent) {
  const original = str(rawContent)
  const content = unwrapScriptContent(original)
  const analysis = analyzeHostOwnedMvuContent(content)
  if (!analysis.stripped) return { content: original, stripped: false, pureMvuLoader: analysis.pureMvuLoader }
  return analysis
}

export function isHostOwnedMvu(script) {
  const content = unwrapScriptContent(script && script.content)
  const analysis = analyzeHostOwnedMvuContent(content)
  if (analysis.pureMvuLoader) return true
  if (analysis.stripped) return false
  return /^mvu$/i.test(str(script && script.name).trim())
}

/** Select card-owned scripts that can run beside the Host-owned MVU core. */
export function projectTavernHelperScripts(helperScripts, savedVariables) {
  const variables = object(savedVariables) ? savedVariables : {}
  const scripts = []
  const diagnostics = []
  for (const source of Array.isArray(helperScripts) ? helperScripts : []) {
    const id = str(source && source.id).trim()
    const name = str(source && source.name).trim() || id
    if (!source || source.enabled === false || str(source.type) !== 'script' || id === '' || str(source.content).trim() === '') continue
    if (isHostOwnedMvu(source)) {
      diagnostics.push({ scriptId: id, name, status: 'host-owned', message: 'MVU 核心由 dsh-tavern 宿主运行，未重复执行人物卡远程 MVU bundle' })
      continue
    }
    const initial = Object.prototype.hasOwnProperty.call(variables, id) && object(variables[id])
      ? variables[id]
      : (object(source.data) ? source.data : {})
    // Some exported cards wrap executable source in a Markdown code fence.
    // Only unwrap a single complete JavaScript block, preserving its body.
    const analysis = analyzeHostOwnedMvuContent(unwrapScriptContent(source.content))
    if (analysis.stripped) {
      diagnostics.push({ scriptId: id, name, status: 'host-owned-import-stripped', message: '已剥离脚本中的远程 MVU bundle import，保留伴随业务代码继续运行' })
    }
    const content = analysis.content
    scripts.push({
      id,
      name,
      content: /\b(?:import|export)\b/.test(content)
        ? projectTavernHostScript(content, { imports: true, hostAccess: false }) : content,
      data: clone(initial),
      buttons: clone(Array.isArray(source.buttons) ? source.buttons : []),
      buttonsEnabled: source.buttonsEnabled !== false,
      info: str(source.info)
    })
  }
  return { scripts, diagnostics }
}

export function hasEnabledHelperScripts(helperScripts) {
  if (!Array.isArray(helperScripts)) return false
  for (let i = 0; i < helperScripts.length; i++) {
    const source = helperScripts[i]
    if (!source || source.enabled === false || str(source.type) !== 'script') continue
    if (str(source.id).trim() === '' || str(source.content).trim() === '') continue
    if (!isHostOwnedMvu(source)) return true
  }
  return false
}

const LWB_RUNTIME_EXTENSION_KEYS = new Set(['xiaobaix-tasks', 'xiaobaix-template', 'lwb-state3'])

function isActiveXiaobaixTasks(value) {
  const tasks = Array.isArray(value) ? value : (object(value) && Array.isArray(value.tasks) ? value.tasks : null)
  if (!tasks || tasks.length === 0) return false
  return tasks.some(task => object(task) && task.disabled !== true)
}

function isActiveLwbObjectExtension(value) {
  if (!object(value) || value.enabled === false) return false
  return Object.keys(value).length > 0
}

export function hasLwbCardExtensions(source) {
  if (!object(source)) return false
  const extensions = object(source.extensions)
    ? source.extensions
    : (object(source.data?.extensions) ? source.data.extensions : source)
  if (isActiveXiaobaixTasks(extensions['xiaobaix-tasks'])) return true
  if (isActiveLwbObjectExtension(extensions['xiaobaix-template'])) return true
  if (isActiveLwbObjectExtension(extensions['lwb-state3'])) return true
  if (Array.isArray(source.otherExtensions)) {
    for (let i = 0; i < source.otherExtensions.length; i++) {
      const entry = source.otherExtensions[i]
      if (!object(entry) || !LWB_RUNTIME_EXTENSION_KEYS.has(str(entry.name))) continue
      if (typeof entry.text === 'string' && entry.text.trim() !== '') {
        try {
          const parsed = JSON.parse(entry.text)
          if (entry.name === 'xiaobaix-tasks' ? isActiveXiaobaixTasks(parsed) : isActiveLwbObjectExtension(parsed)) return true
        } catch {
          return true
        }
      }
    }
  }
  return false
}

function extractChatCardExtensions(chat) {
  if (!object(chat)) return null
  return chat.cardDefinitionSnapshot?.extensions
    || chat.cardDefinitionSnapshot?.data?.extensions
    || chat.cardDefinitionSnapshot?.raw?.data?.extensions
    || chat.cardDefinitionSnapshot?.raw?.extensions
    || chat.card?.data?.extensions
    || chat.card?.extensions
    || chat.extensions
    || null
}

/** Ordinary card scripts do not require the MVU variable framework. */
export function hasTavernScriptRuntime(chat, helperScripts, cardExtensions) {
  if (!chat || !chat.cardPath || !['story', 'script'].includes(chat.mode || 'story')) return false
  if (chat.mvu?.enabled === true) return true
  const scriptsList = Array.isArray(helperScripts)
    ? helperScripts
    : (object(helperScripts) && Array.isArray(helperScripts.helperScripts) ? helperScripts.helperScripts : null)
  if (hasEnabledHelperScripts(scriptsList)) return true
  if (object(cardExtensions) && hasLwbCardExtensions(cardExtensions)) return true
  if (object(helperScripts) && !Array.isArray(helperScripts) && hasLwbCardExtensions(helperScripts)) return true
  return hasLwbCardExtensions(extractChatCardExtensions(chat))
}
