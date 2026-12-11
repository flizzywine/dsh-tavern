import {defaultJudgeConfig,validateJudgeConfig} from './engine-judge.js'
import directorCommands from '../../packages/dsh-presentation-protocol/src/director-commands.cjs'
import skinContract from '../../packages/dsh-presentation-protocol/src/stage-skin.cjs'
import { validateAssetRef } from '../../packages/dsh-presentation-protocol/src/asset-packs.js'
import { normalizeBubbleEmotions } from './dialogue-bubbles.js'
import { normalizeBubbleInjection } from './dialogue-bubble-presets.js'
import { createHash } from 'node:crypto'
import { assertJson, check, shape, text, bool, array, unique, cloneJson, canonicalJson, parseJson } from '../../packages/dsh-presentation-protocol/src/asset-pack-json.js'

// The global layer of the four-state stage switches (card-stage-settings.js effectiveCardStage). 对话气泡 / 舞台模式 default
// off: a card turns them on with its own stage.enabled, and the global layer only reaches a card that declares nothing.
// 入场演出 is not one of them: it is the card's opening setting (stage.defaultEntrance, stage-entrance.js), default none.
export const STAGE_TOGGLES = Object.freeze(['dialogue','voice','stage'])
// The stage's own kinds (BGM, 音效, 环境音, 物品, 演出组合) have no switch of their own: they follow 舞台模式 in effect
// (effectiveCardStage). Their retired switches, global (stageToggles.<key>) and per card (stage.switches.<key>), are dropped
// when read and gone from the next save; whatever they said, the kind now plays wherever the stage does.
export const STAGE_FOLLOWERS = Object.freeze(['music','sfx','ambience','items','performance'])
export const ENGINE_SECTION = 'tavern-asset-engine'
// camera.close is the sole close-up dimension.
export const DIRECTOR_DIMENSIONS = Object.freeze(Object.keys(directorCommands.dimensions))
// widgets are a card preference; the director dimension is derived, never an engine setting.
const ENGINE_DIMENSIONS = DIRECTOR_DIMENSIONS.filter(key => !['widgets','music','sfx','soundscape','items'].includes(key))
export const ACTION_CAPS = Object.freeze({ beat:6, act:4 })
// built-in theme ids come from the one registry (classic, crt 显像管, aero 千禧晴空).
const builtinThemes = Object.keys(skinContract.BUILTIN_STAGE_SKINS)
// Removed built-in skins: a selection saved before their removal still loads and is drawn as classic.
export const RETIRED_STAGE_SKINS = Object.freeze(['gothic', 'magical'])
export const DIALOGUE_COLOR_TOKENS = Object.freeze(['--gal-ui-ink', '--gal-ui-ink-2', '--gal-ui-muted', '--gal-ui-accent', '--gal-ui-accent-ink', '--gal-ui-line', '--gal-ui-surface', '--gal-ui-surface-2', '--gal-ui-veil', '--gal-ui-hover'])
const id = (value, path) => check(typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value) && !['constructor', 'prototype', '__proto__'].includes(value), path)
const integer = (value, min, max, path) => check(Number.isSafeInteger(value) && value >= min && value <= max, path)
export function defaultAssetEngineSettings() {
  return { schemaVersion:1, stageToggles:Object.fromEntries(STAGE_TOGGLES.map(key => [key,!['dialogue','stage'].includes(key)])), dialogue:{emotions:[],injection:normalizeBubbleInjection(null)}, dialogueTheme:'classic', dialogueThemes:[], directorModel:null,
    dimensions:Object.fromEntries(ENGINE_DIMENSIONS.map(key => [key, true])), actionCaps:{...ACTION_CAPS},
    judge:defaultJudgeConfig() }
}
// 旁白配音's card layer (stage.narrator) sets only what it overrides; the global layer is the tts plugin's tts.reading.narrator.
// Its voice is not a setting: this card's own 旁白 is the library's reading voice narrator:<cardId>.
export function validateNarratorSettings(value, path) {
  shape(value, ['enabled'], [], path)
  if (value.enabled !== undefined) bool(value.enabled, path + '.enabled')
  return value
}
export function validateEnginePreset(value) {
  assertJson(value)
  check(value?.format === 'dsh-dialogue-theme', '$.format', 'Only dialogue theme presets are supported', 'UNKNOWN_FIELD')
  shape(value, ['format', 'schemaVersion', 'id', 'name', 'style'], ['format', 'schemaVersion', 'id', 'name', 'style'], '$')
  check(value.schemaVersion === 1, '$.schemaVersion'); id(value.id, '$.id'); text(value.name, '$.name', 160)
  check(!builtinThemes.includes(value.id), '$.id', 'Built-in themes cannot be replaced')
  // Existing skin/tokens only, not arbitrary CSS, URLs, fonts or executable themes.
  shape(value.style, ['theme', 'tokens'], ['theme'], '$.style')
  check(builtinThemes.includes(value.style.theme) || RETIRED_STAGE_SKINS.includes(value.style.theme), '$.style.theme')
  if (value.style.tokens !== undefined) {
    shape(value.style.tokens, [...DIALOGUE_COLOR_TOKENS, '--gal-ui-radius'], [], '$.style.tokens')
    for (const [key, token] of Object.entries(value.style.tokens)) {
      check(typeof token === 'string' && (key === '--gal-ui-radius' ? /^(?:[0-9]|[1-3][0-9]|40)px$/.test(token) : /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(token)), '$.style.tokens.' + key)
    }
  }
  const preset = cloneJson(value)
  if (RETIRED_STAGE_SKINS.includes(preset.style.theme)) preset.style.theme = 'classic'
  return preset
}
export function validateAssetEngineSettings(value) {
  assertJson(value)
  // appearance is a cast choice; retired settings require offline migration.
  check(!Object.hasOwn(value, 'defaultStageForm'), '$.defaultStageForm', 'Use cast appearance', 'UNKNOWN_FIELD')
  for (const key of ['directionStyle', 'directionStyles']) check(!Object.hasOwn(value, key), '$.' + key, 'Use directions assets', 'UNKNOWN_FIELD')
  // removed vector settings must be migrated before entry validation.
  check(!Object.hasOwn(value, 'semanticRecall'), '$.semanticRecall', 'Unknown field', 'UNKNOWN_FIELD')
  value = cloneJson(value)
  value.stageToggles ??= defaultAssetEngineSettings().stageToggles
  // Drop the retired reading, 入场演出 and stage-kind switches before strict validation (the retired global defaultEntrance
  // is an unknown key, dropped below); the next save writes none of them.
  for (const key of ['fullReading', 'entrance', ...STAGE_FOLLOWERS]) delete value.stageToggles[key]
  // 对话气泡 / 舞台模式 default off globally; a card's own stage.enabled decides before them.
  value.stageToggles.dialogue ??= false
  value.stageToggles.stage ??= false
  shape(value.stageToggles, STAGE_TOGGLES, STAGE_TOGGLES, '$.stageToggles')
  for (const key of STAGE_TOGGLES) bool(value.stageToggles[key], '$.stageToggles.' + key)
  value.judge = validateJudgeConfig(value.judge ?? defaultJudgeConfig())
  // Retired dimensions have no current command or UI; leave their persisted source untouched.
  // the CG switch is newer than stored settings; default it on without rewriting the native document.
  if (value.dimensions && typeof value.dimensions === 'object' && !Array.isArray(value.dimensions)) value.dimensions = {'figure.light':true, cg:true, ...Object.fromEntries(Object.entries(value.dimensions).filter(([key]) => ENGINE_DIMENSIONS.includes(key)))}
  const keys = Object.keys(defaultAssetEngineSettings())
  value = Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key)))
  shape(value, keys, keys, '$'); check(value.schemaVersion === 1, '$.schemaVersion')
  for (const [key, format] of [['dialogueThemes', 'dsh-dialogue-theme']]) {
    array(value[key], '$.' + key, 128); unique(value[key].map(item => item.id), '$.' + key)
    value[key] = value[key].map(item => { check(item.format === format, '$.' + key); return validateEnginePreset(item) })
  }
  // The dialogue switch is stageToggles.dialogue with the card's stage.enabled, not the retired dialogue.enabled.
  if (value.dialogue && typeof value.dialogue === 'object' && !Array.isArray(value.dialogue)) delete value.dialogue.enabled
  // no dialogue.textLanguage (正文语言); stored values are migrated offline, never read.
  shape(value.dialogue, ['emotions','injection'], ['emotions','injection'], '$.dialogue')
  normalizeBubbleEmotions(value.dialogue.emotions); normalizeBubbleInjection(value.dialogue.injection)
  // the global default skin (舞台设置 › 舞台模式 › 皮肤「默认皮肤」) may also be a pack skin.
  if (RETIRED_STAGE_SKINS.includes(value.dialogueTheme)) value.dialogueTheme = 'classic'
  if (value.dialogueTheme && typeof value.dialogueTheme === 'object') validateAssetRef(value.dialogueTheme, '$.dialogueTheme', 'skins')
  else check(builtinThemes.includes(value.dialogueTheme) || value.dialogueThemes.some(item => item.id === value.dialogueTheme), '$.dialogueTheme')
  // directorModel is null (跟随前台, the default; a stored 'foreground' reads
  // the same) or {provider, model}; stage-director.js resolves it.
  if (value.directorModel !== null && value.directorModel !== 'foreground') {
    shape(value.directorModel, ['provider', 'model'], ['provider', 'model'], '$.directorModel')
    text(value.directorModel.provider, '$.directorModel.provider', 160); text(value.directorModel.model, '$.directorModel.model', 256)
  }
  shape(value.dimensions, ENGINE_DIMENSIONS, ENGINE_DIMENSIONS, '$.dimensions')
  for (const key of ENGINE_DIMENSIONS) bool(value.dimensions[key], '$.dimensions.' + key)
  // discard retired quotas in the settings projection, never in saved operations.
  for (const key of ['emote','cam','sfx','title','skin']) delete value.actionCaps[key]
  shape(value.actionCaps, Object.keys(ACTION_CAPS), Object.keys(ACTION_CAPS), '$.actionCaps')
  for (const key of Object.keys(ACTION_CAPS)) integer(value.actionCaps[key], 1, 256, '$.actionCaps.' + key)
  return cloneJson(value)
}
export function patchAssetEngineSettings(current, patch) {
  assertJson(patch); shape(patch, Object.keys(defaultAssetEngineSettings()).filter(key => key !== 'schemaVersion'), [], '$.patch')
  const next = {...current, ...cloneJson(patch)}
  for (const key of ['dimensions', 'actionCaps', 'stageToggles']) if (Object.hasOwn(patch, key)) {
    shape(patch[key], Object.keys(current[key]), [], '$.patch.' + key)
    next[key] = {...current[key], ...patch[key]}
  }
  return validateAssetEngineSettings(next)
}
// The value is the output of validateAssetEngineSettings (the settings source); it is not validated twice.
export const engineSettingsRevision = value => createHash('sha256').update(canonicalJson(value)).digest('hex')
export const parseEnginePreset = text => validateEnginePreset(parseJson(text))
