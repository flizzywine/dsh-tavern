import cardStageModeProtocol from '../../packages/dsh-presentation-protocol/src/card-stage-mode.cjs'
const {cardStageMode} = cardStageModeProtocol
// Global stage toggles and card-owned visual/module preferences.
import { DIRECTOR_DIMENSIONS, RETIRED_STAGE_SKINS, STAGE_FOLLOWERS, STAGE_TOGGLES, defaultAssetEngineSettings, validateNarratorSettings } from './asset-engine-settings.js'
import { resolveSwitch } from './mod-system.js'
import { assetEntryEnabled, validateAssetRef } from '../../packages/dsh-presentation-protocol/src/asset-packs.js'
import skinContract from '../../packages/dsh-presentation-protocol/src/stage-skin.cjs'
import { shape, bool, check, object } from '../../packages/dsh-presentation-protocol/src/asset-pack-json.js'

// A stage skin selection: a built-in id or a pack skin ref. A removed built-in id still validates; cardStageSkin draws it
// as an absent skin (the next in the order).
export function validateStageSkinSelection(skin, path) {
  if (typeof skin === 'string') check(Object.hasOwn(skinContract.BUILTIN_STAGE_SKINS,skin) || RETIRED_STAGE_SKINS.includes(skin), path)
  else validateAssetRef(skin,path,'skins')
}

export function validateCardStage(value, path = '$.stage') {
  // enabled is the single card declaration; dialogue/stage remain accepted for old cards.
  const switches = ['enabled', 'widgets', 'dialogue', 'stage']
  shape(value, [...switches, 'switches', 'defaultSkin', 'defaultEntrance', 'skinChoice', 'dimensions', 'narrator', 'autoCast'], [], path)
  for (const key of switches) if (value[key] !== undefined) bool(value[key], path + '.' + key)
  // 基础设置's card layer (本卡开启 / 本卡关闭) of each four-state switch; a missing key follows the global switch.
  if (value.switches !== undefined) {
    // Drop the retired reading, 入场演出 and stage-kind switches (STAGE_FOLLOWERS) before strict validation: every write
    // and import of the card leaves them out.
    for (const key of ['fullReading', 'entrance', ...STAGE_FOLLOWERS]) delete value.switches[key]
    // a layer left empty goes away (a missing layer follows the global switches)
    if (value.switches && typeof value.switches === 'object' && !Object.keys(value.switches).length) delete value.switches
    else {
      shape(value.switches, CARD_STAGE_SWITCHES, [], path + '.switches')
      for (const [key, choice] of Object.entries(value.switches)) check(choice === 'on' || choice === 'off', path + '.switches.' + key)
    }
  }
  // 入场演出 is the card's opening setting only: a ref plays it, absent (or a stored null) is none.
  if (value.defaultEntrance !== undefined && value.defaultEntrance !== null) validateAssetRef(value.defaultEntrance, path + '.defaultEntrance', 'entrances')
  // Drop the retired card narrator voice (旁白's voice is the library's reading voice narrator:<cardId> since 11-10).
  if (value.narrator !== undefined) { delete value.narrator.voice; validateNarratorSettings(value.narrator, path + '.narrator') }
  // 自动选角's card layer of its settings (its switch is stage.switches.autoCast): only what this card overrides.
  // Cards exported from forks or newer versions may carry extra boolean part toggles (e.g. backgrounds).
  if (value.autoCast !== undefined) validateAutoCastLayer(value.autoCast, path + '.autoCast', undefined, { allowUnknownParts: true })
  // defaultSkin is the card's one skin value 「使用皮肤」: exported and imported with the card, and written by
  // CONFIG › 画面「本卡皮肤」. Presentation policy, never a recorded director operation. `skinChoice` is the retired
  // per-player choice: old cards keep it as stored and it is still shape-checked, but nothing reads it (CONFIG's next save drops it).
  for (const key of ['defaultSkin', 'skinChoice']) if (value[key] !== undefined) validateStageSkinSelection(value[key], path + '.' + key)
  // `dimensions` is a retired per-card override of the director
  // commands. Old cards keep it as stored (never rewritten) and it is still shape-checked, but nothing reads it
  // (cardEngineSettings) and a patch cannot change it (cardAssetRawOperations).
  if (value.dimensions !== undefined) {
    shape(value.dimensions, DIRECTOR_DIMENSIONS.filter(key => !['music','sfx','soundscape'].includes(key)), [], path + '.dimensions')
    for (const [key, enabled] of Object.entries(value.dimensions)) bool(enabled, path + '.dimensions.' + key)
  }
  return value
}

// The one place the card's skin is decided, when the director is not changing it for a while (a performance skin wins and
// returns here): the card's 「使用皮肤」 (stage.defaultSkin) > the global 默认皮肤 (engine dialogueTheme, 舞台设置 › 舞台模式 › 皮肤; a
// saved custom dialogue theme reads as its built-in theme) > 经典. { skin, fallback }: fallback = global, else classic - what
// the card shows without its own value (CONFIG's ↺ clears the value back to it). `manifests`: the manifests of the packs this
// card may use that the selections name (cardStageSkinPackIds). A pack skin is drawn only while its pack is on for this card
// (bound or globally enabled) and still has it, switched on (启用); otherwise the next in the order applies - presentation only, the stored value
// is never rewritten, and it applies again once its skin is back (§17.5).
export function cardStageSkin(extension, engine, manifests = []) {
  const stage = extension?.stage || {}, theme = engine?.dialogueTheme
  const global = theme && typeof theme === 'object' ? theme : Object.hasOwn(skinContract.BUILTIN_STAGE_SKINS, theme ?? '') ? theme
    : engine?.dialogueThemes?.find(item => item.id === theme)?.style.theme
  const usable = skin => typeof skin === 'string' ? Object.hasOwn(skinContract.BUILTIN_STAGE_SKINS, skin)
    : !!skin && manifests.some(manifest => manifest?.id === skin.packId && manifest.assets.some(asset => asset.kind === 'skins' && asset.id === skin.assetId && assetEntryEnabled(asset)))
  const fallback = usable(global) ? global : 'classic'
  return {skin: usable(stage.defaultSkin) ? stage.defaultSkin : fallback, fallback}
}

// The packs whose manifests cardStageSkin needs: the packs of the card's value and of the global default, each only while it
// is on for this card - bound, or globally enabled (`enabledPackIds`). A pack that is off is not read, so its skin falls back.
export function cardStageSkinPackIds(extension, engine, enabledPackIds = []) {
  const bound = extension?.assetBindings?.boundPackIds || []
  return [...new Set([extension?.stage?.defaultSkin, engine?.dialogueTheme].map(skin => skin?.packId)
    .filter(id => id && (bound.includes(id) || enabledPackIds.includes(id))))]
}

// The card's content packs in binding order (boundPackIds keep it; the dedicated 模组 config pack, modConfigPackId, holds
// settings, not content).
export function cardContentPackIds(extension) {
  return (extension?.assetBindings?.boundPackIds || []).filter(id => id !== extension.modConfigPackId)
}

// The card-declared pair: their card layer is stage.enabled (cardStageChoice), not stage.switches.
const CARD_DECLARED = ['dialogue', 'stage']

// The four-state switches of 基础设置: the engine's stageToggles (global), each with this card's stage.switches key.
// 旁白配音's card layer is stage.narrator.enabled; 对话气泡 / 舞台模式's is stage.enabled. autoChoices is retired (owner
// 自动生成候选项 is the core's one global switch (设置 › DSH Tavern › 剧情); an older card may still carry the key,
// nothing reads it.
export const CARD_STAGE_SWITCHES = Object.freeze([...STAGE_TOGGLES.filter(key => !CARD_DECLARED.includes(key)), 'autoChoices', 'autoCast'])

// 自动选角: its 生成策略, one priority function at three levels (the stage's auto-cast-priority.js): saving = 节省 (the story's
// own people), balanced = 平衡 (also whoever comes back, and the emotions the story uses often), aggressive = 激进 (everyone
// who speaks, every emotion they use). The levels before (late / eager / all) are still read: as balanced / balanced /
// aggressive.
export const AUTO_CAST_LEVELS = Object.freeze(['saving', 'balanced', 'aggressive'])
const OLD_AUTO_CAST_LEVELS = Object.freeze({late:'balanced', eager:'balanced', all:'aggressive'})
// Its parts, each a switch of its own under the main one: sprites = 自动立绘 (a new person's 人设图 and 立绘),
// voices = 自动配音 (a new person is given a library 通用声音), music = 自动 BGM (a missing BGM is generated, billed),
// backgrounds = 自动背景 (a place with no fitting background gets one drawn, billed). BGM and backgrounds start off: most
// stories never need them.
export const AUTO_CAST_PARTS = Object.freeze(['sprites', 'voices', 'music', 'backgrounds'])
export const AUTO_CAST_DEFAULTS = Object.freeze({enabled:false, level:'balanced', voiceScope:'prefer-local', sprites:true, voices:true, music:false, backgrounds:false})
const autoCastLevelOf = level => OLD_AUTO_CAST_LEVELS[level] || level
// The global layer's settings section in dsh-tavern's profile entry (settings-config.js declares it writable).
export const AUTO_CAST_SECTION = 'tavern-auto-cast'
// One layer of its settings: the global one (the stage's tavern-auto-cast section, enabled + level + parts) or a card's
// stage.autoCast (level and parts; the card's switch is stage.switches.autoCast).
export function validateAutoCastLayer(value, path, keys = ['level', 'voiceScope', ...AUTO_CAST_PARTS], { allowUnknownParts = false } = {}) {
  if (allowUnknownParts) {
    check(object(value), path, 'Expected object')
    for (const [key, entry] of Object.entries(value)) {
      if (keys.includes(key)) continue
      check(key !== 'enabled', `${path}.${key}`, 'Unknown field', 'UNKNOWN_FIELD')
      bool(entry, `${path}.${key}`)
    }
  } else {
    shape(value, keys, [], path)
  }
  for (const key of ['enabled', ...AUTO_CAST_PARTS]) if (value[key] !== undefined) bool(value[key], path + '.' + key)
  if (value.voiceScope !== undefined) check(['prefer-local','local-only','any'].includes(value.voiceScope), path + '.voiceScope')
  if (value.level !== undefined) check(AUTO_CAST_LEVELS.includes(autoCastLevelOf(value.level)), path + '.level')
  return value
}

// 自动选角 in effect for a card: its switch four-state like the others (resolveSwitch), its level and each part the card's
// over the global one. It casts for the bubbles, so it also needs 对话气泡 in effect (`dialogue`, from effectiveCardStage); a
// part is on only while the whole is.
export function effectiveAutoCast(extension, global, dialogue) {
  const layer = {...AUTO_CAST_DEFAULTS, ...global}, card = extension?.stage || {}
  const enabled = dialogue === true && resolveSwitch(layer.enabled === true, card.switches?.autoCast)
  return {enabled, voiceScope:card.autoCast?.voiceScope ?? layer.voiceScope, level:autoCastLevelOf(card.autoCast?.level ?? layer.level),
    ...Object.fromEntries(AUTO_CAST_PARTS.map(key => [key, enabled && (card.autoCast?.[key] ?? layer[key]) === true]))}
}

// The card layer of 对话气泡 / 舞台模式: the card's declaration as cardStageMode reads it (stage.enabled for both, or an
// older card's dialogue / stage pair; 舞台模式 needs 对话气泡); no declaration = null, follow the global switch.
export function cardStageChoice(stored, key) {
  if (stored?.enabled === undefined && stored?.dialogue === undefined && stored?.stage === undefined) return null
  return cardStageMode(stored)[key] ? 'on' : 'off'
}

// The one place a card's stage switches are decided: each resolves 本卡关闭 > 全局开启 > 本卡开启 > 全局关闭 (resolveSwitch,
// the mods' own rule), then 舞台模式 needs 对话气泡 in effect. The stage's own kinds (BGM … 演出组合, STAGE_FOLLOWERS) have no
// switch: each is 舞台模式 in effect. A retired stored switch of theirs is not read.
export function effectiveCardStage(extension, engine) {
  const stored = extension?.stage || {}
  // read as stored: a card's stage is validated once, when it is written or imported, never on read.
  const global = engine?.stageToggles || defaultAssetEngineSettings().stageToggles, card = stored.switches || {}
  const choice = key => CARD_DECLARED.includes(key) ? cardStageChoice(stored, key) : card[key]
  const value = {widgets:false, ...stored, ...Object.fromEntries(STAGE_TOGGLES.map(key => [key, resolveSwitch(global[key], choice(key))]))}
  // an ordinary card (no dsh_tavern extension) never has 对话气泡 or 舞台模式, whatever the global switches say.
  value.dialogue &&= !!extension
  value.stage &&= value.dialogue
  for (const key of STAGE_FOLLOWERS) value[key] = value.stage
  return value
}

// A card's 对话气泡 for its worldbook's bubble entries (dialogue-bubbles.js deliveredBubbleEntries): 'on' in effect, 'off'
// switched off on the card (本卡关闭), null neither. extension: the card's dsh_tavern view, null for an ordinary card.
export function cardBubbleChoice(extension, engine) {
  if (effectiveCardStage(extension, engine).dialogue) return 'on'
  return cardStageChoice(extension?.stage, 'dialogue') === 'off' ? 'off' : null
}

export function cardStageVoicing(extension, engine) {
  const stage = effectiveCardStage(extension, engine)
  return stage.dialogue && stage.voice
}

// 旁白配音 in effect for a card: each key of the card layer (stage.narrator) wins over the global one, the tts plugin's
// tts.reading().narrator (`globalNarrator`; absent = off). Its voice is the figure tts.reading().narrator.figure points at.
export function effectiveNarrator(extension, globalNarrator) {
  const global = globalNarrator || {enabled:false}, card = extension?.stage?.narrator || {}
  // its switch is four-state too: the card layer's enabled (true 本卡开启, false 本卡关闭) with the global one.
  return {enabled:resolveSwitch(global.enabled, card.enabled === undefined ? null : card.enabled ? 'on' : 'off')}
}

export function cardEngineSettings(engine, extension) {
  const stage = effectiveCardStage(extension, engine)
  // The director commands are global only (舞台模式 › 可用演出); a stored stage.dimensions is ignored. The audio kinds and
  // widgets follow the global switches / the card's 模组 gate as before.
  const dimensions = {...engine.dimensions, widgets:stage.widgets === true}
  for (const [kind, dimension] of [['performance','performance'], ['items','items'], ['music','music'], ['sfx','sfx'], ['ambience','soundscape']]) {
    dimensions[dimension] = stage[kind] === true
  }
  return {...engine, stageToggles:Object.fromEntries(STAGE_TOGGLES.map(key => [key, stage[key]])), dimensions}
}

export function activeStageSkin({extension, engine, manifests = [], state}) {
  const skin = state?.skin?.ref || cardStageSkin(extension, engine, manifests).skin
  return typeof skin === 'object' ? skin : null
}
