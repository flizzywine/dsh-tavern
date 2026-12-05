// 插件换场景 (stage.setScene, DshCardPage.setScene): a card plugin moves the game somewhere - its background, its music, who
// is with the player - the way the director does, as stage state of the latest round. The change is the director's own
// commands (scene.set, music.set / music.clear, cast.set) folded by the director's own fold (foldAssetPackWindow) after
// the round's last paragraph, so it is checked as the director's are and recorded where they are: the round's record.
// The record chain carries it into the next round (its director continues from there) and follows the save, its branch,
// a refresh and another device; regenerating or rewinding the round drops it with the record. The player's own background
// and music switches (bg-manual, the BGM player) are never touched.
import { assetRefKey } from '../../../dsh-presentation-protocol/src/asset-packs.js'
import { assetPackDigest } from './stage-asset-pack-catalogue.js'
import { foldAssetPackWindow } from './stage-asset-pack-validation.js'
import { figureJudgeId } from './stage-judge-recall.js'
import resolution from '../../../dsh-presentation-protocol/src/figure-resolution.cjs'
import { resolveCardAssetIds } from './stage-lease-projection.js'

const TIMES = ['day', 'dusk', 'night']
const MAX_CAST = 4
const plain = message => Object.assign(new Error(message), {code:'STAGE_SCENE_INVALID'})

// The plugin's request, checked once where it enters: {background?: id, time?: 'day'|'dusk'|'night', music?: id | null,
// cast?: [name]}; at least one of background, music, cast. Ids are the author's ids in the card's own packs.
export function readPluginScene(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw plain('setScene 需要 {background?, time?, music?, cast?}')
  const known = ['background', 'time', 'music', 'cast']
  const extra = Object.keys(input).filter(key => !known.includes(key))
  if (extra.length) throw plain('setScene 不认识 ' + extra.join('、') + '；只有 background、time、music、cast')
  const id = (value, what) => {
    if (typeof value !== 'string' || !value.trim() || value.length > 64) throw plain(what + ' 要填本卡素材包里条目的 id')
    return value.trim()
  }
  const scene = {}
  if (input.background !== undefined) scene.background = id(input.background, 'background')
  if (input.time !== undefined) {
    if (!TIMES.includes(input.time)) throw plain('time 只能是 day、dusk 或 night')
    if (scene.background === undefined) throw plain('time 要和 background 一起给')
    scene.time = input.time
  }
  if (input.music !== undefined) scene.music = input.music === null ? null : id(input.music, 'music')
  if (input.cast !== undefined) {
    if (!Array.isArray(input.cast) || input.cast.length > MAX_CAST) throw plain('cast 是在场人物的名字，最多 ' + MAX_CAST + ' 个')
    scene.cast = input.cast.map(name => {
      if (typeof name !== 'string' || !name.trim() || name.length > 40) throw plain('cast 里要填人物的名字')
      return name.trim()
    })
    if (new Set(scene.cast).size !== scene.cast.length) throw plain('cast 里有重复的名字')
  }
  if (!Object.keys(scene).length) throw plain('setScene 至少要给 background、music 或 cast 之一')
  return scene
}

// The card's entries for the request (assets: the asset runtime's snapshot): {background, music: asset refs}.
export function pluginSceneRefs(assets, scene) {
  const out = {}
  for (const [field, kind, label] of [['background', 'backgrounds', '背景'], ['music', 'music', '音乐']]) {
    if (scene[field] === undefined || scene[field] === null) continue
    const {found, missing} = resolveCardAssetIds(assets, kind, [scene[field]])
    if (missing.length) throw plain('本卡的素材包里没有' + label + '「' + missing[0] + '」')
    out[field] = found[scene[field]]
  }
  return out
}

// The cast's names as the stage's actors (figureRows: the director's figure rows, actorKey and names): exact names and
// aliases only, as every stage name resolves; an unknown or ambiguous name is the author's to fix.
export function pluginSceneCast(figureRows, names = []) {
  return names.map(name => {
    const found = resolution.resolveFigureName(figureRows, {alias:name, name})
    if (found.status !== 'resolved') throw plain(found.status === 'ambiguous' ? '「' + name + '」对应了本卡的多个人物，换个更准确的名字' : '本卡的素材包里没有人物「' + name + '」')
    return {actorKey:found.actorKey, ref:figureRows.find(row => row.actorKey === found.actorKey)?.ref}
  })
}

// What the director preparation must offer for these commands (its forced recall): the entries and figures named.
export function pluginSceneRecall(refs, cast) {
  return [...[refs.background, refs.music].filter(Boolean).map(assetRefKey), ...cast.filter(row => row.ref).map(row => figureJudgeId(row.ref))]
}

// The director's commands for the request.
export function pluginSceneOps(scene, refs, cast) {
  const ops = []
  if (refs.background) ops.push({op:'scene.set', background:refs.background, time:scene.time ?? null})
  if (scene.music === null) ops.push({op:'music.clear'})
  else if (refs.music) ops.push({op:'music.set', ref:refs.music})
  if (scene.cast) ops.push({op:'cast.set', actors:cast.map(row => row.actorKey)})
  return ops
}

// Folds the commands into the round's record after its last paragraph with the director's fold. prepared: the director's
// preparation of this round (hostOnly, recalling what the commands name); record: its complete record. Returns the new
// record (its digest recomputed), or throws with the first command the director's checks refused.
export function applyPluginScene({prepared, record, ops, validateModCommand}) {
  const at = Math.max(1, prepared.units.length, record.entries.at(-1)?.at || 0)
  const slots = ops.map((op, index) => ({beat:'plugin', at, op, path:'$.scene[' + index + ']'}))
  const folded = foldAssetPackWindow({...prepared, binding:record.binding}, {state:record.end, entries:record.entries, counts:{}, totalOps:0}, slots, validateModCommand)
  const refused = folded.slots.find(slot => slot.error)
  if (refused) throw Object.assign(plain('舞台没有接受这次换场：' + (refused.error.message || refused.error.code || '指令无效')), {detail:refused.error})
  const next = {...record, entries:folded.entries, end:folded.state}
  next.digest = assetPackDigest({binding:next.binding, baseline:next.baseline, entries:next.entries, end:next.end})
  return next
}

// The round's other fields bound to its record digest follow it (stage-import-rebind.js does the same for an import).
export function rebindPluginScene(message, oldDigest, newDigest) {
  if (message.stageItems?.directionDigest === oldDigest) message.stageItems.directionDigest = newDigest
  const playback = message.stagePlaybackV1
  for (const ref of [playback?.source, playback?.acceptedPrefix]) if (ref?.digest === oldDigest) ref.digest = newDigest
}
