import { normalizeCardFrameSizing } from './frame-sizing.js'
import { extractCardMvuVisibility } from './mvu-visibility.js'
import { extractCardMvuClassification } from './mvu-classification.js'
import { applyRegexOverrides } from './regex-manager.js'
import { normalizeJsonCopy } from './copy-json-tree.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function rawOf(value) {
  return object(value) && value.kind === 'dsh-tavern-character-workspace' && object(value.raw) ? value.raw : value
}

function dataOf(value) {
  const raw = rawOf(value)
  if (!object(raw)) return {}
  if ((raw.spec === 'chara_card_v2' || raw.spec === 'chara_card_v3') && object(raw.data)) return raw.data
  return raw
}

function pretty(value) {
  if (typeof value === 'string') return value
  const text = JSON.stringify(value, null, 2)
  return text === undefined ? str(value) : text
}

function clone(value) {
  return value === undefined ? undefined : normalizeJsonCopy(value)
}

function depth(value) {
  return value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value)
}

export function regexScriptsOf(extensions) {
  const scripts = Array.isArray(extensions.regex_scripts) ? extensions.regex_scripts : []
  return scripts.filter(object).map(function (script, index) {
    const id = str(script.id).trim() || 'regex-' + (index + 1)
    return {
      ref: 'regex:' + index,
      id,
      name: str(script.scriptName || script.name).trim() || id,
      findRegex: str(script.findRegex),
      replaceString: str(script.replaceString),
      trimStrings: Array.isArray(script.trimStrings) ? script.trimStrings.map(str) : [],
      placement: Array.isArray(script.placement) ? script.placement.slice() : [],
      enabled: script.disabled !== true && script.enabled !== false,
      markdownOnly: script.markdownOnly === true,
      promptOnly: script.promptOnly === true,
      runOnEdit: script.runOnEdit === true,
      substituteRegex: (script.substituteRegex ?? script.substitute_regex) === undefined ? null : (script.substituteRegex ?? script.substitute_regex),
      minDepth: depth(script.minDepth),
      maxDepth: depth(script.maxDepth)
    }
  })
}

function buttonCount(value) {
  if (Array.isArray(value)) return value.length
  if (object(value)) return Object.keys(value).length
  return value === undefined || value === null ? 0 : 1
}

function legacyHelperEntries(extensions) {
  return Array.isArray(extensions?.TavernHelper_scripts) ? extensions.TavernHelper_scripts : []
}

function isLegacyHelperScript(entry) {
  return object(entry) && entry.type === 'script' && object(entry.value)
}

function unwrapLegacyHelperScript(entry) {
  return { ...entry.value, type: entry.type,
    enabled: entry.enabled !== false && entry.disabled !== true && entry.value.enabled !== false && entry.value.disabled !== true }
}

export function readTavernHelperScriptTrees(value) {
  const extensions = dataOf(value).extensions
  const scripts = extensions?.tavern_helper?.scripts
  if (Array.isArray(scripts)) return scripts
  return legacyHelperEntries(extensions).map(entry => isLegacyHelperScript(entry) ? unwrapLegacyHelperScript(entry) : entry)
}

function helperScriptsOf(extensions) {
  const source = extensions.tavern_helper?.scripts
  // An explicit empty modern list takes precedence over legacy entries.
  const scripts = Array.isArray(source) ? source : legacyHelperEntries(extensions).filter(isLegacyHelperScript).map(unwrapLegacyHelperScript)
  return scripts.filter(object).map(function (script, index) {
    const id = str(script.id).trim() || 'helper-' + (index + 1)
    const content = str(script.content)
    const dataText = script.data === undefined ? '' : pretty(script.data)
    const info = script.info === undefined ? '' : pretty(script.info)
    return {
      ref: 'helper:' + index,
      id,
      name: str(script.name).trim() || id,
      type: str(script.type).trim() || 'script',
      enabled: script.enabled !== false && script.disabled !== true,
      content,
      data: object(script.data) ? clone(script.data) : {},
      dataText,
      info,
      buttons: object(script.button) && Array.isArray(script.button.buttons) ? clone(script.button.buttons) : [],
      buttonsEnabled: !object(script.button) || script.button.enabled !== false,
      buttonCount: buttonCount(script.button),
      exportWith: script.export_with === undefined ? null : script.export_with,
      chars: content.length + dataText.length
    }
  })
}

// Prefilter without \b or CJK so V8 uses 1-byte Boyer-Moore/SIMD scanning across large lorebooks;
// only rare hits run the exact \bmvu\b / stat[_ -]?data regex.
const MVU_ASCII_PREFILTER = /mvu|magvarupdate|initvar|stat/i
const MVU_ASCII_PATTERN = /\bmvu\b|magvarupdate|initvar|stat[_ -]?data/i
const MVU_CJK_PATTERN = /变量(?:更新|结构|列表|守卫)/

function mvuMatchOne(value) {
  if (typeof value !== 'string') {
    if (value === undefined || value === null) return false
    value = String(value)
  }
  if (value.length < 2) return false
  if (value.includes('变量') && MVU_CJK_PATTERN.test(value)) return true
  if (value.length < 3) return false
  return MVU_ASCII_PREFILTER.test(value) && MVU_ASCII_PATTERN.test(value)
}

function mvuMatch(parts) {
  for (let i = 0; i < parts.length; i++) {
    if (mvuMatchOne(parts[i])) return true
  }
  return false
}

function worldBookEntriesOf(data) {
  const book = object(data.character_book) ? data.character_book : {}
  return Array.isArray(book.entries) ? book.entries : []
}

function mvuResourcesOf(data, extensions, regexScripts, helperScripts) {
  const result = []
  for (const key of Object.keys(extensions)) {
    if (/^(?:mvu|mvu_data|stat_data)$/i.test(key)) {
      result.push({ ref: 'extension:' + key, kind: 'extension', kindLabel: '扩展配置', name: key, enabled: true })
    }
  }
  for (const script of helperScripts) {
    if (mvuMatch([script.name, script.content, script.dataText])) result.push({ ref: script.ref, kind: 'helper', kindLabel: 'Helper 脚本', name: script.name, enabled: script.enabled })
  }
  for (const script of regexScripts) {
    if (mvuMatch([script.name, script.findRegex, script.replaceString])) result.push({ ref: script.ref, kind: 'regex', kindLabel: '正则脚本', name: script.name, enabled: script.enabled })
  }
  worldBookEntriesOf(data).forEach(function (entry, index) {
    if (!object(entry)) return
    const name = str(entry.comment || entry.name).trim() || '世界书条目 ' + (index + 1)
    const keys = Array.isArray(entry.keys) ? entry.keys.join(' ') : str(entry.keys)
    if (mvuMatch([name, keys, entry.content])) result.push({ ref: 'world-book:' + index, kind: 'world-book', kindLabel: '世界书', name, enabled: entry.enabled !== false })
  })
  return result
}

function extensionType(value) {
  if (Array.isArray(value)) return '数组'
  if (value === null) return 'null'
  if (object(value)) return '对象'
  if (typeof value === 'boolean') return '布尔值'
  if (typeof value === 'number') return '数字'
  if (typeof value === 'string') return '文本'
  return typeof value
}

function otherExtensionsOf(extensions) {
  const known = new Set(['regex_scripts', 'tavern_helper', 'tavernhelper_scripts', 'mvu', 'mvu_data', 'stat_data'])
  return Object.keys(extensions).filter(function (key) { return !known.has(key.toLowerCase()) }).map(function (key) {
    const text = pretty(extensions[key])
    return { ref: 'extension:' + key, name: key, type: extensionType(extensions[key]), chars: text.length, text }
  })
}

// the card's own opening setup, shown on the prep page: v1 {form} (scripted) or a v2 spec (docs/specs/opening-setup-v2.md); null: none.
export function cardOpeningSetup(extensions) {
  const setup = extensions?.dsh_tavern?.openingSetup
  if (setup?.version === 2) return { spec: clone(setup) }
  return typeof setup?.form === 'string' && setup.form.trim() ? { form: setup.form } : null
}

// The game mode a new game of this card starts at once (dsh_tavern.gameMode, the mode key `<plugin>:<name>`), instead of
// the mode's lobby; on the stage when the card's stage is on. The one reading of the declaration; '' when the card has none.
export function cardGameMode(extensions) {
  const key = extensions?.dsh_tavern?.gameMode
  return typeof key === 'string' ? key : ''
}
const GAME_MODE_KEY = /^[^\s:]{1,128}:[a-z][a-z0-9._-]{0,63}$/
export function validateCardGameMode(value) {
  if (typeof value !== 'string' || !GAME_MODE_KEY.test(value)) {
    throw Object.assign(new Error('人物卡 gameMode：须是玩法的键「插件名:玩法名」，如 my-game-plugin:classic'), { code: 'CARD_GAME_MODE_INVALID', path: 'gameMode' })
  }
}

export function inspectCardExtensions(value) {
  const data = dataOf(value)
  const extensions = object(data.extensions) ? data.extensions : {}
  const regexScripts = regexScriptsOf(extensions)
  const helperScripts = helperScriptsOf(extensions)
  const mvuResources = mvuResourcesOf(data, extensions, regexScripts, helperScripts)
  const otherExtensions = otherExtensionsOf(extensions)
  const tavernHelper = object(extensions.tavern_helper) ? extensions.tavern_helper : {}
  const tavern = extensions.dsh_tavern
  const boundPackIds = tavern?.assetBindings?.boundPackIds
  return {
    hasSelectableAssetPacks: Array.isArray(boundPackIds) && boundPackIds.some(id => id !== tavern.modConfigPackId),
    frameSizing: normalizeCardFrameSizing(tavern?.frameSizing),
    openingSetup: cardOpeningSetup(extensions),
    mvuVisibility: extractCardMvuVisibility(data),
    mvuClassification: extractCardMvuClassification(data),
    extensionCount: regexScripts.length + helperScripts.length + otherExtensions.length + mvuResources.filter(function (item) { return item.kind === 'extension' }).length,
    regexScripts,
    helperScripts,
    mvuResources,
    otherExtensions,
    xiaobaixTasks: extensions['xiaobaix-tasks'] !== undefined ? clone(extensions['xiaobaix-tasks']) : undefined,
    variables: object(tavernHelper.variables) ? clone(tavernHelper.variables) : {}
  }
}

/** Add Profile-owned global regexes and this session's card overrides without losing scope identity. */
export function withGlobalRegexScripts(extensions, settings, overrides) {
  const source = object(extensions) ? extensions : {}
  const characterRegexScripts = applyRegexOverrides(Array.isArray(source.regexScripts) ? source.regexScripts : [], overrides && overrides.card, 'card')
  const globalRegexScripts = regexScriptsOf({ regex_scripts: Array.isArray(settings && settings.regex) ? settings.regex : [] })
  return Object.assign({}, source, {
    characterRegexScripts,
    globalRegexScripts,
    regexScripts: globalRegexScripts.concat(characterRegexScripts)
  })
}

/** SillyTavern priority: global, preset, character. Keep pinned replacements intact. */
export function composeTavernRegexScripts(extensions, presetScripts = [], presetOverrides = null) {
  const scripts = Array.isArray(extensions?.regexScripts) ? extensions.regexScripts : []
  const globalCount = Array.isArray(extensions?.globalRegexScripts) ? extensions.globalRegexScripts.length : 0
  const preset = applyRegexOverrides(Array.isArray(presetScripts) ? presetScripts : [], presetOverrides, 'preset')
  return scripts.slice(0, globalCount).concat(preset, scripts.slice(globalCount))
}
