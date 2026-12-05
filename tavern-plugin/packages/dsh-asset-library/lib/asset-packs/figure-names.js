import {array, check, text} from './common.js'
import {validateRecall} from './manifest.js'
import {normalizeCatalogueText, triggerEvidence} from '../shared/asset-pack-lexical.js'

export const figureNameKey = value => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()

export const ALIAS_SEPARATORS = /[,，\n]/u

// Retain the first spelling and order; the display name already identifies the figure.
function distinctAliases(name, aliases, repeated = []) {
  array(aliases, '$.aliases', 256)
  text(name, '$.name')
  const seen = new Map([[normalizeCatalogueText(name), name]]), result = []
  for (const alias of aliases) {
    text(alias, '$.aliases', 160)
    // the 人物库 record keeps 触发词 in one field separated by these marks, so a word never contains one: a list item with
    // them is several words (ADR 0011).
    const pieces = alias.split(ALIAS_SEPARATORS).map(piece => piece.trim()).filter(Boolean)
    check(pieces.length > 0, '$.aliases', 'Empty figure name')
    for (const value of pieces) {
      const key = normalizeCatalogueText(value)
      check(key.length > 0, '$.aliases', 'Empty figure name')
      if (!seen.has(key)) { seen.set(key, value); result.push(value) } else repeated.push({word:value, by:seen.get(key), same:true})
    }
  }
  return result
}

// The words of a figure's names that another of its names already finds in any text, each with that name (`by`).
function coveredAliases(name, result) {
  const shown = [name, ...result], words = shown.map(normalizeCatalogueText)
  return result.flatMap((value, index) => {
    const word = words[index + 1]
    // Han ignores outer boundaries. Uppercase padding cannot occur in normalized
    // words, but still exercises the matcher's Latin boundary on either side.
    const context = /\p{Script=Han}/u.test(word) ? 'A' + word + 'A' : word
    const by = words.findIndex((other, i) => i !== index + 1 && word.includes(other) && triggerEvidence({name:other}, [context], {excludeTimeWords:false}).matched)
    return by < 0 ? [] : [{word:value, by:shown[by]}]
  })
}

// Ingress: a word another name of the figure already finds is left out.
export function normalizeFigureAliases(name, aliases = []) {
  const result = distinctAliases(name, aliases), covered = new Set(coveredAliases(name, result).map(row => row.word))
  const minimal = result.filter(word => !covered.has(word))
  array(minimal, '$.aliases', 128)
  return minimal
}

/** The words normalizeFigureAliases leaves out of this list, each with the name it repeats (same: true) or the name that
 *  already finds it in any text: [{word, by, same?}]. */
export function coveredFigureAliases(name, aliases = []) {
  const repeated = [], result = distinctAliases(name, aliases, repeated)
  return [...repeated, ...coveredAliases(name, result)]
}

// The single old-data conversion, shared by archive ingress and the offline migration.
export function migrateFigureNames(figure) {
  const next = structuredClone(figure), recall = next.recall
  if (recall && (Object.hasOwn(recall, 'keywords') || Object.hasOwn(recall, 'synonyms'))) validateRecall(recall, '$.recall')
  if (next.aliases !== undefined) array(next.aliases, '$.aliases', 128)
  const aliases = [...(next.aliases || [])]
  aliases.push(...(recall?.keywords || []), ...Object.values(recall?.synonyms || {}).flat())
  if (next.aliases !== undefined || aliases.length) next.aliases = normalizeFigureAliases(next.name, aliases)
  if (recall) { delete recall.keywords; delete recall.synonyms }
  return next
}

// Offline distribution baselines predate alias tracking. Do not treat current local
// aliases as publisher defaults: that would discard local names on the next update.
export function migrateFigureNameBaselines(local, figures) {
  const next = structuredClone(local)
  for (const [key, row] of Object.entries(next.distribution?.baseMetadata || {})) {
    if (!key.startsWith('figure/') || !row.recall || !['keywords','synonyms'].some(field => Object.hasOwn(row.recall,field))) continue
    const converted = migrateFigureNames({...row,name:figures[key.slice(7)]?.name || key})
    row.recall = converted.recall
    if (converted.aliases !== undefined) row.aliases = converted.aliases
  }
  return next
}

// Card bubble configurations contain typed FigureRef rows, not complete pack figures.
export function migrateFigureNameCopies(value, {onChange} = {}) {
  if (Array.isArray(value)) return value.map(item => migrateFigureNameCopies(item,{onChange}))
  if (!value || typeof value !== 'object') return value
  const next = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, migrateFigureNameCopies(item,{onChange})]))
  if (next.ref?.packId && next.ref?.figureId && typeof next.name === 'string' && next.recall) {
    const converted = migrateFigureNames(next)
    if (JSON.stringify(converted) !== JSON.stringify(next)) onChange?.()
    return converted
  }
  return next
}
