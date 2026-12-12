export const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const normName = value => String(value ?? '').toLowerCase().replace(/[\s_\-.'"（）()]+/g, '')

// 一个完整的宏：${ … }$，中间不能再出现 ${（否则坏宏会一路吞到下一个宏的结尾，把中间的画面描述一起吞掉）。
export const MACRO_BLOCK = /\$\{((?:(?!\$\{)[\s\S])*?)\}\$/g
// 宏的键值对本身（从 "name" 开始，后面跟着若干 "键":"值"），两头的 ${ 、{ 、} 、}$ 可有可无。
const MACRO_PAIRS = /\$?\{?\s*("(?:name|名称|角色)"\s*:\s*"[^"]*"(?:\s*,\s*"[^"\n]{1,20}"\s*:\s*"[^"]*")*)\s*,?\s*\}?\$?/g
/**
 * 规划偶尔把人物宏写坏：漏了结尾的 $、只写了 { … }、漏了开头的 ${。补成完整的宏，
 * 否则整段 JSON 会原样漏进提示词，这个人的外貌也补不上。
 */
export function repairMacros(text) {
  // ① ${ … } 漏了结尾的 $。
  const fixed = String(text ?? '').replace(/\$\{(\s*"(?:name|名称|角色)"[^{}$]*?)\}(?!\$)/g, '${$1}$')
  // ② 其余的坏写法：在完整宏以外的文字里找键值对，补成完整的宏。
  return fixed.split(/(\$\{(?:(?!\$\{)[\s\S])*?\}\$)/).map((part, i) => i % 2 ? part
    : part.replace(MACRO_PAIRS, (_m, body) => '${' + body.trim() + '}$')).join('')
}

export function parseMacroRows(text) {
  return [...repairMacros(text).matchAll(MACRO_BLOCK)].map(m => { try { return JSON.parse('{' + m[1] + '}') } catch { return null } }).filter(Boolean)
}

export const stripMacros = text => repairMacros(text).replace(MACRO_BLOCK, ' ')

export function splitTags(text) {
  return String(text ?? '').split(',').map(part => part.trim()).filter(Boolean)
}
