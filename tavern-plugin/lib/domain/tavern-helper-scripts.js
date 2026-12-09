import { projectTavernHostScript } from './tavern-host-script-projection.js'
import { normalizeJsonCopy } from './copy-json-tree.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : normalizeJsonCopy(value)
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isHostOwnedMvu(script) {
  const content = str(script && script.content)
  return /^mvu$/i.test(str(script && script.name).trim())
    || /MagicalAstrogy\/MagVarUpdate/i.test(content)
    || /NLKASHEI\/MVU-offline/i.test(content)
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
    const content = str(source.content).replace(/^\s*```(?:javascript|js)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```\s*$/i, '$1')
    scripts.push({
      id,
      name,
      // Some exported cards wrap executable source in a Markdown code fence.
      // Only unwrap a single complete JavaScript block, preserving its body.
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

/** Ordinary card scripts do not require the MVU variable framework. */
export function hasTavernScriptRuntime(chat, helperScripts) {
  if (!chat || !chat.cardPath || !['story', 'script'].includes(chat.mode || 'story')) return false
  if (chat.mvu?.enabled === true) return true
  return hasEnabledHelperScripts(helperScripts)
}
