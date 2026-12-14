// 画风 (the style a generated picture is painted in). Two chains, one computation (resolveGenStyle):
// - a card's pictures (its CG, its 自动素材 背景 and 人物): 我的画风 (the player's choice for this card, on this machine) →
//   角色卡 → the card's packs (bound ones in the card's order, then its 自动素材 pack) → 配图插件;
// - a pack's pictures made in its window: 素材包 → its card (only for a card's 自动素材 pack) → 配图插件.
// A pack (manifest.genStyle) and a card (extensions.dsh_tavern.genStyle) store the same
// shape: a style id (= every use), or {all?, figure?, sheet?, background?, cg?}. A style id names a style preset of the image
// plugin; 'no-style' paints none; 'follow-plugin' skips the rest and takes the plugin's choice. A missing value follows the
// next link; the plugin's own choice ends the chain (a template that adds no style = no style). A card's value, 全部 included,
// comes before its packs: they only fill in the kinds of picture the card does not name.
// A card and a pack may carry style definitions of their own (`styles`, the image plugin's preset format), so a style travels
// with the card; the host registers them read-only into the plugin (随卡 / 随包) before it names one.
import { check, assertJson } from './common.js'

export const GEN_STYLE_USES = Object.freeze(['figure', 'sheet', 'background', 'cg'])
export const GEN_STYLE_LAYERS = Object.freeze(['all', ...GEN_STYLE_USES])
export const NO_STYLE = 'no-style'
export const FOLLOW_PLUGIN = 'follow-plugin'
// The pack's own background style (manifest.backgroundStyle {prompt, references}) stands for its background value.
export const PACK_BACKGROUND_STYLE = 'pack-background'
// Packs written before presets store one of the four former ids; they read as the plugin presets that replaced them.
const LEGACY_GEN_STYLES = Object.freeze({clean:'galgame-clean', anime:'galgame-anime', polished:'galgame-polished', none:NO_STYLE})
const MAX_CARRIED_STYLES = 8, MAX_CARRIED_BYTES = 64 * 1024

export function validGenStyle(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$/.test(value) && value.length <= 80
}
export const genStyleId = value => LEGACY_GEN_STYLES[value] ?? value

export function validateGenStyleValue(value, path = '$.genStyle') {
  if (typeof value === 'string') return check(validGenStyle(value), path, 'Unknown style id')
  check(value && typeof value === 'object' && !Array.isArray(value), path, 'Expected a style id or {all, figure, sheet, background, cg}')
  const keys = Object.keys(value)
  check(keys.length > 0, path, 'An empty style object is written as no value')
  for (const key of keys) {
    check(GEN_STYLE_LAYERS.includes(key), path + '.' + key, 'Unknown use; expected all, figure, sheet, background or cg', 'UNKNOWN_FIELD')
    check(validGenStyle(value[key]), path + '.' + key, 'Unknown style id')
  }
}

/** A stored value as {all?, figure?, sheet?, background?, cg?}, former ids read as their presets. */
export function readGenStyle(value) {
  if (value === undefined || value === null) return {}
  const layers = typeof value === 'string' ? {all:value} : value
  return Object.fromEntries(GEN_STYLE_LAYERS.filter(key => typeof layers[key] === 'string').map(key => [key, genStyleId(layers[key])]))
}

/** The stored value after one layer is set (a style id) or cleared (undefined): only 「全部」 is a plain id, none is undefined. */
export function writeGenStyle(value, layer, style) {
  check(GEN_STYLE_LAYERS.includes(layer), '$.layer', 'Unknown use')
  if (style !== undefined) check(validGenStyle(style), '$.style', 'Unknown style id')
  const next = {...readGenStyle(value), [layer]:style}
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  const keys = Object.keys(next)
  return !keys.length ? undefined : keys.length === 1 && keys[0] === 'all' ? next.all : next
}

/** A card's or a pack's own style definitions: the image plugin's preset format, ids namespaced as the plugin registers them. */
export function validateCarriedStyles(value, path = '$.styles') {
  assertJson(value)
  check(Array.isArray(value) && value.length <= MAX_CARRIED_STYLES, path, 'Expected at most ' + MAX_CARRIED_STYLES + ' styles')
  check(JSON.stringify(value).length <= MAX_CARRIED_BYTES, path, 'Styles are too large', 'LIMIT_EXCEEDED')
  const seen = new Set()
  value.forEach((style, index) => {
    const at = path + '[' + index + ']'
    check(style && typeof style === 'object' && !Array.isArray(style), at, 'Expected a style preset')
    check(typeof style.id === 'string' && /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/.test(style.id) && style.id.length <= 80, at + '.id',
      'A carried style id is namespaced like the plugin registers it, e.g. triangle-agency.style')
    check(typeof style.name === 'string' && style.name.trim() && style.name.length <= 80, at + '.name', 'Expected a name of 1-80 characters')
    check(!seen.has(style.id), at + '.id', 'Duplicate style id'); seen.add(style.id)
  })
}

// 我的画风 is chosen per kind of picture: CG, 背景, and 新人物立绘 (a figure's 立绘 and 头像, and the 设定图 they are drawn from);
// a kind without a choice uses 卡片内置.
export const PLAYER_STYLE_USES = Object.freeze(['cg', 'background', 'figure'])
export const playerStyleUse = use => use === 'sheet' ? 'figure' : use

/** A stored 我的画风: {cg?, background?, figure?}, each a style id; at least one. */
export function validatePlayerStyle(value, path = '$') {
  check(value && typeof value === 'object' && !Array.isArray(value), path, 'Expected {cg, background, figure}')
  const keys = Object.keys(value)
  check(keys.length > 0, path, 'No choice is written as no value')
  for (const key of keys) {
    check(PLAYER_STYLE_USES.includes(key), path + '.' + key, 'Unknown kind; expected cg, background or figure', 'UNKNOWN_FIELD')
    check(validGenStyle(value[key]), path + '.' + key, 'Unknown style id')
  }
}

const layerOf = (own, use) => own[use] !== undefined ? use : own.all !== undefined ? 'all' : null
// One pack's value for a use: {id, layer} (the pack's background style for a background it does not name), else null.
function packValue(pack, use) {
  const own = readGenStyle(pack.genStyle)
  if (use === 'background' && own.background === undefined && pack.backgroundStyle) return {id:PACK_BACKGROUND_STYLE, layer:'background'}
  const layer = layerOf(own, use)
  return layer ? {id:own[layer], layer} : null
}

/**
 * The one computation of a picture's 画风. use: figure | sheet | background | cg. plugin: the image plugin's current style
 * id, null when it adds none. request: this one request's choice.
 * A pack's pictures: pack {genStyle, backgroundStyle, automatic}; card: its card's genStyle (read for a 自动素材 pack only).
 * A card's pictures (no `pack`): player {cg?, background?, figure?} (我的画风, null when none), card: the card's genStyle, packs: the
 * card's packs in order, its 自动素材 pack last ({id, genStyle, backgroundStyle, automatic}).
 * → {id, from: request | player | card | pack | plugin, layer: all | use | null, packId? (from a pack in `packs`)}.
 */
export function resolveGenStyle({use, request, pack = null, card, packs = [], player = null, plugin = null}) {
  check(GEN_STYLE_USES.includes(use), '$.use', 'Unknown use')
  const fromPlugin = {id:plugin || NO_STYLE, from:'plugin', layer:null}
  if (request !== undefined) return {id:genStyleId(request), from:'request', layer:null}
  if (pack) {
    const own = packValue(pack, use)
    if (own) return own.id === FOLLOW_PLUGIN ? fromPlugin : {...own, from:'pack'}
    if (!pack.automatic) return fromPlugin
  } else if (player?.[playerStyleUse(use)]) return {id:player[playerStyleUse(use)], from:'player', layer:null}
  const own = readGenStyle(card), layer = layerOf(own, use)
  if (layer) return own[layer] === FOLLOW_PLUGIN ? fromPlugin : {id:own[layer], from:'card', layer}
  if (!pack) for (const row of packs) {
    const value = packValue(row, use)
    if (value) return value.id === FOLLOW_PLUGIN ? fromPlugin : {...value, from:'pack', packId:row.id}
  }
  return fromPlugin
}
