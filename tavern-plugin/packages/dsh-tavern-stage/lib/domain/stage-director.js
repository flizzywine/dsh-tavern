import {stageReadScope, stageReadIdentityOnly} from '../../../../lib/domain/stage-read-projection.js'
import {judgeEnabled} from '../../../../lib/domain/engine-judge.js'
import {hasStateImagePools, initializeStateImages, stateImageReplay} from '../../../../lib/domain/state-image-admission.js'
import {frozenActors} from './stage-asset-pack-director.js'
import {readCardAssetExtension} from '../../../../lib/domain/card-asset-bindings.js'
import {modStageTurn} from '../../../../lib/domain/mods/stage-contributions.js'
import {judgeMaterial,selectJudgeRecall} from './stage-judge-recall.js'
import { assetPackDigest } from './stage-asset-pack-catalogue.js'
import { canonicalJson } from '../../../dsh-presentation-protocol/src/asset-pack-json.js'
import { captureStageTarget, stageTargetPrefixBytes } from '../../../../lib/domain/stage-incremental.js'
import { createStageHistoryCache, isPerformanceChainBoundary } from './stage-history-cache.js'
import { freezeJson, isImmutableJson } from '../../../../lib/domain/freeze-json.js'
import { sceneTarget } from '../../../../lib/domain/scene-illustration.js'
import { stageParagraphs } from '../../../../lib/domain/stage-paragraphs.js'
import { roundBody } from '../../../../lib/domain/round-body.js'
import { cleanDirectorUnits } from './stage-director-text.js'
import { projectAgentMessageText } from '../../../../lib/domain/runtime-content-projection.js'
import { stagePageIndex } from '../../../../src/client/stage-page-index.cjs'
import { prepareStageItems, settledStatData, finalizeStageItems, coreItemIntents } from './stage-items.js'
import { prepareAssetPackDirector, assetPackDirectorCatalogue, buildAssetPackRequest, nameModSections, nameModCommands, runAssetPackDirector, readAssetPackRecord, readAssetPackPreview, foldAssetPackEntries, ASSET_PACK_RECORD_FIELD as RECORD, ASSET_PACK_DRAFT_FIELD as DRAFT } from './stage-asset-pack-director.js'
import { createStreamingPackDirector } from './stage-streaming-pack.js'
import { readPluginScene, pluginSceneRefs, pluginSceneCast, pluginSceneRecall, pluginSceneOps, applyPluginScene, rebindPluginScene } from './stage-plugin-scene.js'
const sceneRefused = (message, code = 'STAGE_SCENE_INVALID') => Object.assign(new Error(message), {code})
import { createHash, randomUUID } from 'node:crypto'
import { cardGreetings, messageOpeningId, resolveOpeningScene } from './stage-opening-scene.js'
import { ASSET_PACK_FORMAT } from '../../../dsh-presentation-protocol/src/asset-packs.js'
import {modCorrectionSourceMatches} from '../../../../lib/domain/mods/stage-corrections.js'
import modProjection from '../../../../src/client/mod-projection.cjs'
export { stageParagraphs } from '../../../../lib/domain/stage-paragraphs.js'

const latestTurn = chat => Math.max(0, ...chat.messages.filter(m => m.role === 'assistant').map(m => Number(m.turn || (m.greeting ? 1 : 0))))
const messageIndex = (chat, turn) => chat.messages.findIndex(m => m.role === 'assistant' && Number(m.turn || (m.greeting ? 1 : 0)) === turn)
const expired = () => Object.assign(new Error('Director task expired; retry explicitly'), {code:'REVISION_CONFLICT'})
// The log names why a director stopped; the player UI shows only debug text for it.
const sourceChanged = () => Object.assign(new Error('舞台导演已停止：本轮正文已变化'), {code:'REVISION_CONFLICT'})
const FAILURE = 'stageDirectionAssetPacksFailure'
// A director at work on its round: written when it starts, cleared with its record or failure.
// One left by an earlier run of Tavern means a restart cut it off (DIRECTOR_INTERRUPTED).
const RUNNING = 'stageDirectionRunning'
const BOOT = randomUUID()
// The director depends on its round's prose (proseFence), never on the whole-game revision:
// choices, bookkeeping, character design or settlement must not void it. Nor do asset changes: a
// director directs its round from the asset snapshot it started with; a pack written meanwhile (a CG,
// an auto-cast figure, a library edit, engine settings) is seen from the next round on, and a record
// naming an asset removed since degrades in projection like any history.
const withoutRevision = ({revision, ...target}) => target
const bodyOperationAt = (chat, turn) => Object.values(chat.timeline?.operations || {}).findLast(op => op.kind === 'body' && Number(op.turn) === turn)

// A frozen chat view's scene targets and a frozen round body's director units and digests cannot change: the read-only
// requests of one page (presentation, phone, timer, items) compute them once.
const sceneTargets = new WeakMap(), bodyUnits = new WeakMap()
function viewSceneTarget(chat, turn) {
  if (!isImmutableJson(chat)) return sceneTarget(chat, turn)
  let targets = sceneTargets.get(chat)
  if (!targets) sceneTargets.set(chat, targets = new Map())
  if (!targets.has(turn)) targets.set(turn, Object.freeze(sceneTarget(chat, turn)))
  return targets.get(turn)
}
function roundUnits(round) {
  const known = bodyUnits.get(round)
  if (known) return known
  const displayUnits = round.displayUnits, units = cleanDirectorUnits(displayUnits), pageIndex = stagePageIndex(displayUnits)
  const value = {units, pageIndex, unitsDigest:assetPackDigest(units), pageDigest:assetPackDigest(pageIndex), displayDigest:assetPackDigest(displayUnits)}
  if (isImmutableJson(round)) bodyUnits.set(round, freezeJson(value))
  return value
}

// A round's reply projection (its host body) by chat view, turn and persisted: the presentation, phone, timer and items
// requests of one page all read the same round. A frozen round view (the stage chat cache's) cannot change, so its round
// is projected once per asset revision (`revision()`: a card edit bumps it) and shared frozen; any other chat is
// projected on each call.
export function createRoundProjections({project, revision}) {
  const views = new WeakMap()
  return (chat, turn, persisted) => {
    if (!isImmutableJson(chat)) return project(chat, turn, persisted)
    let rows = views.get(chat)
    if (!rows) views.set(chat, rows = new Map())
    const key = JSON.stringify([turn, persisted, revision()])
    if (!rows.has(key)) {
      const value = project(chat, turn, persisted).then(freezeJson)
      value.catch(() => { if (rows.get(key) === value) rows.delete(key) })
      rows.set(key, value)
    }
    return rows.get(key)
  }
}

function playerInputBefore(chat, index, raw) {
  const previous = chat.messages.slice(0, index).findLast(message => ['user','assistant'].includes(message.role))
  return previous?.role === 'user' ? projectAgentMessageText(previous, {charName:raw?.name || raw?.data?.name, macroState:chat.macroState}) : ''
}

// Directors write their round into the save beside the game's other work (writer below).
// The committed stage records of a chat through message index (the performance chain since its last boundary), each checked
// against its source: {previous, current, records}. Also read by the background settlement's 自动素材 (auto-asset-settlement.js).
export function stageRecordsThrough(chat, index) {
  let previous = null, current = null
  let records = []
  const accepted = []
  const limit = Math.min(index, (chat.messages?.length || 0) - 1)
  const prefix = createHash('sha256').update('[')
  for (let i = 0; i <= limit; i++) {
    const message = chat.messages[i]
    current = null
    const raw = message?.[RECORD]
    if (raw) {
      const record = readAssetPackRecord(raw), target = record.binding.target
      const prefixDigest = prefix.copy().update(']').digest('hex')
      if (target.sourceKey === captureStageTarget(chat, i, prefixDigest).sourceKey && target.predecessorDigest === (previous?.digest || null)) {
        previous = current = record
        if (isPerformanceChainBoundary(record)) records = []
        records.push(record)
        accepted.push(record)
      }
    }
    if (i < limit) {
      if (i) prefix.update(',')
      prefix.update(stageTargetPrefixBytes(message))
    }
  }
  if (index > limit) current = null
  // accepted: every accepted record through index, across performance boundaries.
  return {previous, current, records, accepted}
}

// What the stage shows after the chat's latest round, for the background settlement's 自动素材: the end of the last accepted
// record, else the greeting's opening scene (a greeting's record is derived, stored only with state image pools; a failed
// round has none). records: every accepted record, for the recent music starts. opening(greeting) → that greeting's opening
// state (openingStateOf; null: the card has no stage assets).
export function settledStage(chat, opening) {
  const {previous, accepted} = stageRecordsThrough(chat, chat.messages.length - 1)
  const greeting = chat.messages.find(message => message.greeting === true)
  const state = previous?.end ?? (greeting && opening ? opening(greeting) : null)
  return {state, records:accepted}
}
// The director and settlement resolve the same greeting against the card's asset snapshot.
const openingOf = (assets, message) => resolveOpeningScene(assets, messageOpeningId(message, cardGreetings(assets.raw)))
export const openingStateOf = assets => assets ? greeting => openingOf(assets, greeting).state : null

// A game node's new lines (plugin-game-mode.js gameNodeLines: {speaker?, text, emotion?}) as the round's prose the director
// reads: a speaker's line in the stage's bubble format, narration as its own paragraph.
export function gameNodeProse(lines) {
  const field = value => String(value).replace(/[|｜\r\n]+/g, ' ').trim()
  return lines.map(line => {
    const text = String(line.text).replace(/\s*\r?\n\s*/g, ' ').trim()
    return line.speaker ? '@bubble:' + field(line.speaker) + '|' + field(line.speaker) + '|' + field(line.emotion || '') + '|[' + text + ']' : text
  }).join('\n\n')
}
// The end of a game node's record as the page reads it beside the lease (plugin-game-mode.js view().stage): its digest
// (the lease projection's key), and the music, weather and held screen look the lease follows where the card gives none.
export function gameNodeStage(record) {
  const state = foldAssetPackEntries(readAssetPackRecord(record))
  return {digest:record.digest, music:state.music || null, weather:state.weather || 'none', screen:state.screen || null}
}

export function createStageDirector(deps) {
  // an asset's 出现条件 (recall.when) on the card's variables as last settled before the round (core's one reader).
  const settledCondition = (chat,index) => {const variables = settledStatData(chat,index);return when => deps.conditionHolds?.(when,variables) === true}
  const jobs = new Map(), failures = new Map(), tasks = new Set(), versions = new Map(), listeners = new Set(), openingAssets = new Map()
  const streams = new Map(), streamStarts = new Map(), judgeResults = new Map(), retryPreparations = new Map(), openingCommits = new Map()
  // directors at work on game nodes (directGameNode): the game owns their record, so they are only stopped and drained here
  const games = new Set()
  const historyCache = createStageHistoryCache({readChanges:deps.readChanges,readRecords:deps.readRecords})
  // A sealed round's read-only observation by the frozen chat view it was read from (stage-chat-cache shares one view per
  // revision): one page's requests (presentation, phone, timer, their authority checks) read the round once. The key holds
  // what else the observation reads: the turn, the asset revision and the card's 物品 switch.
  const sealedReads = new WeakMap()
  const offAssets = deps.assets?.subscribe?.(cardPath => { if (cardPath) openingAssets.delete(cardPath); else openingAssets.clear() })
  let revision = Date.now()
  let disposed = false
  const key = (chat, turn) => JSON.stringify([chat.id, turn])
  function publish(job) {
    const event = {kind:'stage-direction', sessionId:job.sessionId, turn:job.turn, version:String(++revision)}
    for (const fn of listeners) fn(event)
    deps.publish?.(event)
  }
  // observation versions identify existing sealed content; they do not authenticate it again.
  function observation(chat, turn, body, displayDigest, unitsDigest, pageDigest, options) {
    const {record, preview, binding, baseline, entries, units, displayUnits, body:round, pageIndex, ...identity} = body
    const signature = JSON.stringify([identity, record?.digest, record?.diagnostics, record?.stats, record?.partial,
      preview?.prefixDigest, displayDigest, unitsDigest, pageDigest])
    const id = key(chat,turn)
    let version = versions.get(id)
    if (version?.signature !== signature) {version = {signature,revision:++revision};versions.set(id,version)}
    return options.sinceRevision === version.revision ? {unchanged:true,revision:version.revision} : {...body,revision:version.revision}
  }
  function stopAll() {
    for (const job of games) job.controller.abort(new Error('舞台导演已卸载'))
    for (const job of [...jobs.values(), ...streams.values()]) {
      stop(job)
      if (!job.finishing && streams.get(key({id:job.chatId},job.turn)) === job) dropStream(job)
    }
  }
  function dropStream(job) {
    streams.delete(key({id:job.chatId},job.turn))
    if (job.pack) {const stopped=job.pack.kernel.drain();tasks.add(stopped);stopped.finally(() => tasks.delete(stopped))}
  }
  // A running director, for the deploy gate's view; never the game's busy state.
  function activity(chat) {
    const job = [...jobs.values(), ...streams.values()].find(job => job.chatId === chat.id && job.sessionId === chat.sessionId
      && (job.controller ? !job.controller.signal.aborted : job.pack && !['cancelled','failed','settled'].includes(job.pack.kernel.snapshot().phase)))
      || [...games].find(job => job.chatId === chat.id && !job.controller.signal.aborted)
    return job ? {operationId:job.stopId, busy:true, phase:'running', role:'stage-director'} : null
  }
  // A stopped director is silent (as upstream): the round keeps what was saved, records no
  // failure, and is not started again by itself. Only a director's own error is recorded.
  function stop(job, reason) {
    if (job.stopped) return
    job.stopped = true
    job.controller?.abort(reason)
    job.pack?.kernel.cancel()
    publish(job)
  }
  // The next turn (no turn) or an interrupted or discarded turn stops its directors.
  function cancel(chat, turn) {
    for (const job of [...jobs.values(), ...streams.values()]) if (job.sessionId === chat.sessionId && (turn === undefined || job.turn === Number(turn))) stop(job)
  }
  const live = () => !disposed
  function observe(chat, {metadataOnly = false, history = null} = {}) {
    deps.mods?.observe(chat,{metadataOnly})
    for (const job of streams.values()) if (job.sessionId === chat.sessionId) {
      const op = bodyOperationAt(chat,job.turn)
      const index = metadataOnly ? -1 : messageIndex(chat, job.turn)
      const hasRecord = index >= 0 && (history && index < history.rows.length ? Boolean(history.identity(index)) : Boolean(recordAt(chat, index)))
      if (chat.id !== job.chatId || chat.cardPath !== job.cardPath || chat.timeline?.branchId !== job.branchId || op?.id !== job.operationId || ['cancelled','failed','stale','interrupted'].includes(op.status) || hasRecord) {
        // Observing our own commit retires the stream, not the page's pending media.
        if (hasRecord && job.finishing && chat.timeline?.branchId === job.branchId &&
          chat.messages[index][RECORD]?.binding?.stream?.operationId === job.operationId) job.notifySealed = undefined
        stop(job); dropStream(job)
      }
    }
    for (const job of jobs.values()) if (job.sessionId === chat.sessionId) {
      try {
        const target = metadataOnly ? {...job.target, branchId:chat.timeline.branchId, revision:chat.timeline.revision} : targetAt(chat, messageIndex(chat, job.turn), history)
        if (chat.id !== job.chatId || chat.cardPath !== job.cardPath || chat.regenInProgress
          || canonicalJson(withoutRevision(target)) !== canonicalJson(withoutRevision(job.target))
          || !metadataOnly && job.fence && proseFence(chat,job.turn,history) !== job.fence) stop(job,sourceChanged())
      } catch { stop(job,sourceChanged()) }
    }
  }
  // records: the accepted chain from its last performance boundary, the only part a performance fold reads.
  function recordsThrough(chat, index, history) {
    return history ? history.at(index) : stageRecordsThrough(chat, index)
  }
  const recordAt = (chat, index, history) => recordsThrough(chat,index,history).current
  const predecessor = (chat, index, history) => recordsThrough(chat,index - 1,history).previous
  const targetAt = (chat, index, history) => history && index >= 0 && index < history.rows.length
    ? {...history.target(index, chat), predecessorDigest:history.predecessorDigest(index)}
    : {...captureStageTarget(chat,index), predecessorDigest:predecessor(chat,index)?.digest || null}
  // The round's prose fence (upstream 666519157): its body operation finished and unchanged, on
  // the same branch, the round still the latest, and its scene (this reply, its swipe, the story
  // before it and the stage it continues from) as directed. Not the timeline revision: choices,
  // the ledger or a character design move it without touching the text.
  function proseFence(chat, turn, history = null) {
    const index = messageIndex(chat,turn)
    if (index < 0 || chat.regenInProgress || latestTurn(chat) !== turn) return null
    const operation = bodyOperationAt(chat,turn)
    if (operation && !['foreground-completed','completed'].includes(operation.status)) return null
    return canonicalJson({cardPath:chat.cardPath,target:withoutRevision(targetAt(chat,index,history)),
      generation:chat.messages[index].stageDirectionGeneration || 0,operation:operation?.id || null})
  }
  // The director's writes, beside settlement and every other task: no background task, no story
  // revision. A write queues only for the save itself (milliseconds). The prose fence is the one
  // proof the final record needs: this round's prose finished, unchanged, still the latest.
  async function directedWriter(chat, turn, retryFence) {
    const basis = await deps.readTaskChat(chat.id)
    if (!basis) throw expired()
    const fence = proseFence(basis,turn)
    if (retryFence && retryFence !== fence) throw sourceChanged()
    const assertSource = value => { if (!fence || proseFence(value,turn) !== fence) throw sourceChanged() }
    return {chat:basis,
      // Marks the round as being directed, so a restart can tell it was cut off.
      markRunning(index) { return deps.writeMessage(basis.id, index, message => { message[RUNNING] = {boot:BOOT, at:Date.now()} }) },
      checkpointMessage(index, apply, options = {}) {
        return deps.writeMessage(basis.id, index, message => { options.assertCurrent?.(); apply(null, message) })
      },
      async commit(input) {
        let committed = false
        await deps.updateChat(basis.id, draft => {
          assertSource(draft)
          input.apply(draft)
          delete draft.messages[messageIndex(draft,turn)]?.[RUNNING]
          committed = true
          return draft
        })
        return {status:committed ? 'committed' : 'missing'}
      }}
  }
  const frozenDisplay = async (chat, turn) => {
    const source = sceneTarget(chat, turn)
    const body = deps.bodyForTurn ? await deps.bodyForTurn(chat,source)
      : roundBody(await deps.paragraphParts?.(chat,source) || [{kind:'markdown',text:source.source}], {chatId:chat.id,branchId:chat.timeline?.branchId,turn})
    const displayUnits = body.displayUnits
    return {body, displayUnits, units:cleanDirectorUnits(displayUnits), pageIndex:stagePageIndex(displayUnits)}
  }
  // Greetings never call a model. Pooled openings persist their image once at initialization;
  // read-only observations project the saved record and never select an image.
  // Coalesce concurrent greeting reads while in flight without pinning settled pack snapshots past library eviction.
  function openingSnapshot(cardPath) {
    const revision = deps.assets.revision, hit = openingAssets.get(cardPath)
    if (hit?.revision === revision) return hit.value
    const value = deps.assets.snapshot(cardPath)
    const entry = {revision, value}
    openingAssets.set(cardPath, entry)
    const clear = () => { if (openingAssets.get(cardPath) === entry) openingAssets.delete(cardPath) }
    value.then(clear, clear)
    return value
  }
  async function openingRecord(chat, turn, index, round, persist = false) {
    const assets = await openingSnapshot(chat.cardPath)
    if (!assets) return {status:'off'}
    const opening = openingOf(assets, chat.messages[index])
    // Timeline revision is excluded: later turns must not re-key (and re-project) the greeting.
    const {revision:_timeline, ...target} = targetAt(chat, index)
    // A read-only observation already projected this exact round. Reuse it
    // instead of projecting the whole chat a second time without its cache.
    const frozen = round ? {units:cleanDirectorUnits(round.displayUnits),pageIndex:stagePageIndex(round.displayUnits)} : await frozenDisplay(chat, turn)
    const binding = {target, unitsDigest:assetPackDigest(frozen.units), pageDigest:assetPackDigest(frozen.pageIndex),
      opening:{id:opening.id, digest:assetPackDigest({state:opening.state, emotions:opening.emotions})}}
    const makeRecord = state => {
      const value = {format:ASSET_PACK_FORMAT, complete:true, binding, baseline:state, entries:[], end:state, diagnostics:[]}
      return readAssetPackRecord({...value, digest:assetPackDigest({binding, baseline:value.baseline, entries:value.entries, end:value.end})})
    }
    let record = makeRecord(opening.state)
    const context = {actors:frozenActors(readCardAssetExtension(assets.raw),assets.snapshots,undefined,assets.globalEnabledPackIds)}
    if (persist && hasStateImagePools(context)) {
      const id = key(chat,turn)
      if (!openingCommits.has(id)) {
        const pending = (async () => {
          // A greeting has no prose fence: its own source key guards the write.
          const basis = await deps.readTaskChat(chat.id)
          if (!basis || disposed || targetAt(basis,index).sourceKey !== target.sourceKey) throw expired()
          const existing = recordAt(basis,index)
          if (existing) return existing
          const candidate = basis.messages[index][DRAFT]?.imageReplay
          const replay = candidate?.target.sourceKey === target.sourceKey && candidate.unitsDigest === binding.unitsDigest ? candidate : undefined
          const saved = makeRecord(initializeStateImages(opening.state,context,Math.random,replay,opening.emotions))
          let committed = false
          await deps.updateChat(basis.id, draft => {
            if (disposed || targetAt(draft,index).sourceKey !== target.sourceKey) throw expired()
            draft.messages[index][RECORD] = saved
            delete draft.messages[index][DRAFT]
            delete draft.messages[index][FAILURE]
            committed = true
            return draft
          })
          if (!committed) throw expired()
          publish({sessionId:chat.sessionId,turn})
          return saved
        })()
        openingCommits.set(id,pending)
      }
      try {record = await openingCommits.get(id)} finally {openingCommits.delete(id)}
    }
    return {status:'done', record, ...record, opening:{emotions:opening.emotions}}
  }
  // The host owns model-slot resolution; isolated domain fixtures can inject a foreground choice.
  async function directorSelection(choice, chat) {
    return deps.selection ? deps.selection(chat) : choice && typeof choice === 'object' ? choice : await deps.foreground(chat)
  }
  // What 自动素材 may make for the chat's card this turn: {music: 自动 BGM, backgrounds: 自动背景 (made by the
  // background settlement, auto-asset-settlement.js), actors: new people cast, on stage once a picture of their own lands}. The director's tool offers
  // those kinds even with nothing installed (offeredDimensions), so what they make is directed from the next round.
  const automaticAssets = async chat => await deps.automaticAssets?.(chat) || {}
  // snapshot: the assets a streaming director started with, so its final window directs from the same ones.
  // recall: entry and figure keys the preparation offers whatever the round's text recalls (a plugin's change of scene names them).
  async function prepare(chat, turn, {signal, preview = true, authorityOnly = false, retryPreparation, capturePreparation, streamingBaseline, hostOnly = false, display, snapshot, recall} = {}) {
    const assets = snapshot || await deps.assets.snapshot(chat.cardPath)
    if (!assets) return null
    const index = messageIndex(chat, turn), target = targetAt(chat, index)
    const {units, displayUnits, pageIndex} = display || await frozenDisplay(chat, turn)
    const record = predecessor(chat, index), greeting = !record && chat.messages.slice(0, index).findLast(m => m.role === 'assistant' && m.greeting === true)
    const engine = structuredClone(assets.engine)
    engine.directorModel = hostOnly ? null : await directorSelection(engine.directorModel, chat)
    if (!hostOnly && deps.judgeConfig) engine.judge = await deps.judgeConfig(engine.judge, chat.sessionId)
    if (!hostOnly && !engine.directorModel) throw new Error('No director model selected')
    const info = hostOnly ? null : await deps.modelInfo?.(engine.directorModel)
    const judgeConfigured = !hostOnly && judgeEnabled(engine.judge)
    let mods=hostOnly ? undefined : await deps.mods?.prepare(chat,turn,{target,preview:true,isCurrent:live})
    const automatic = hostOnly ? {} : await automaticAssets(chat)
    const input = {...assets,automatic,activeStageSkin:deps.activeStageSkin, modTurn:modStageTurn(chat,turn), playerName:chat.macroState?.userName, playerInput:playerInputBefore(chat,index,assets.raw), stateSource:await deps.stateSource?.(chat,assets.raw), ...(mods ? {mods,modPrompts:mods.fragments} : {}), items:prepareStageItems(assets.raw,chat,index), condition:settledCondition(chat,index), engine, target, units, imageUnits:displayUnits, pageIndex, generation:chat.messages[index].stageDirectionGeneration || 0, predecessor:recordsThrough(chat,index - 1).records, modelInfo:info, record:streamingBaseline ? undefined : record, ...(streamingBaseline ? {baseline:streamingBaseline,continuation:true} : {}), opening:greeting ? openingOf(assets, greeting).state : undefined}
    let prepared = prepareAssetPackDirector(input), judge, judgeResult, judgeRecall
    // Retry keeps decisions, not authority: rebuild bindings/proofs against the current source and assets.
    const scope = JSON.stringify([chat.cardPath,target.branchId,target.sourceKey,prepared.binding.unitsDigest,engine.judge])
    const reused = retryPreparation?.scope === scope ? retryPreparation : null
    if (!authorityOnly && prepared && deps.judge && judgeConfigured) {
      const questions = prepared.judgeQuestions
      const request = {material:judgeMaterial(engine.judge.preamble,units),questions}
      judge = deps.judge.preview(request,engine.judge)
      const inputKey = assetPackDigest({request,config:engine.judge,target:target.sourceKey,revision:assets.engine.judge,generation:input.generation})
      const saved = chat.messages[index][RECORD]?.stats?.judge
      let hit = judgeResults.get(chat.id)
      if (saved?.inputKey === inputKey) hit = saved
      if (reused?.judgeResult) hit = {...reused.judgeResult,inputKey}
      else if (!preview) {
        const probabilities = await deps.judge.judge({...request,sessionId:chat.sessionId},engine.judge)
        hit = {inputKey,probabilities:probabilities ? [...probabilities] : null}
        judgeResults.set(chat.id,hit)
      }
      if (hit?.inputKey === inputKey) {
        judgeResult = hit
        judgeRecall = selectJudgeRecall(questions,hit.probabilities ? new Map(hit.probabilities) : null,engine.judge)
      }
    }
    if (reused) judgeRecall = new Set(reused.judgeRecall)
    if (recall?.length) judgeRecall = new Set([...(judgeRecall || []), ...recall])
    const preparation = {scope,...(judgeResult ? {judgeResult} : {}),judgeRecall:[...(judgeRecall || [])]}
    capturePreparation?.(preparation)
    // The mods read only the recalled catalogue here; the full preparation follows with their result.
    if (mods) mods=await deps.mods.prepare(chat,turn,{target,preview:preview || authorityOnly,isCurrent:live,
      assetCatalogue:judgeRecall ? assetPackDirectorCatalogue({...input,judgeRecall}) : prepared.context.catalogue,stageState:prepared.baseline.modState})
    if (mods?.selection) preparation.modSelection = mods.selection
    capturePreparation?.(preparation)
    if (mods || judgeRecall) prepared=prepareAssetPackDirector({...input,mods,modPrompts:mods?.fragments || [],judgeRecall})
    return {prepared, mods, judge, judgeResult, current:live, index, target, hostOnly, automatic}
  }
  // The kernel also notifies on window progress. Only a new seal starts work;
  // a rewrite can invalidate a paragraph without changing the director epoch.
  function sealedObserver() {
    if (!deps.mods?.onSealed) return
    const active = new Map()
    return ({identity, paragraphs, phase}) => {
      const stopped = phase === 'cancelled' || phase === 'failed'
      for (const [at, task] of active) {
        const next = paragraphs[at - 1]
        if (stopped || !next?.sealed || next.id !== task.id) {
          active.delete(at)
          task.controller.abort()
        }
      }
      if (stopped) return
      for (const paragraph of paragraphs) {
        if (!paragraph.sealed || active.has(paragraph.at)) continue
        const controller = new AbortController(), {signal} = controller
        active.set(paragraph.at, {id:paragraph.id, controller})
        Promise.resolve().then(() => {
          if (!signal.aborted) return deps.mods.onSealed({identity, paragraph, signal})
        }).catch(error => {
          if (!signal.aborted) deps.log?.({kind:'stage-sealed-error', sessionId:identity.sessionId, message:String(error)})
        })
      }
    }
  }
  // stream identity is admitted only from a running host body operation.
  async function beginStream(chat, turn) {
    if (disposed || !chat?.cardPath || !['story','script'].includes(chat.mode)) return null
    const id = key(chat,turn)
    // Admission awaits assets/model selection. Do not let two hooks create owners
    // from the same pre-await snapshot and overwrite each other's native flight.
    const pending = (streamStarts.get(id) || Promise.resolve()).catch(() => {}).then(() => startStream(chat,turn))
    streamStarts.set(id,pending)
    try { return await pending }
    finally { if (streamStarts.get(id) === pending) streamStarts.delete(id) }
  }
  async function startStream(chat, turn) {
    if (disposed) return null
    const operation = Object.values(chat.timeline?.operations || {}).find(op => op.kind === 'body' && op.status === 'running' && Number(op.turn) === turn)
    if (!operation || !await deps.assets.hasBindings(chat.cardPath)) return null
    const id = key(chat,turn)
    let job = streams.get(id)
    if (job?.operationId !== operation.id) {
      if (job) stop(job)
      const assets = await deps.assets.snapshot(chat.cardPath)
      if (!assets) return null
      const engine = structuredClone(assets.engine)
      engine.directorModel = await directorSelection(engine.directorModel, chat)
      if (deps.judgeConfig) engine.judge = await deps.judgeConfig(engine.judge, chat.sessionId)
      if (!engine.directorModel) return null
      // the host stream hook supplies the same immutable persisted read as observers.
      const history = isImmutableJson(chat) ? await historyCache.read(chat) : undefined
      // The carried predecessor and its bounded chain are full records, whatever view the hook read.
      await history?.load(chat,chat.messages.length - 1,{chain:true})
      const record = predecessor(chat,chat.messages.length,history), greeting = !record && chat.messages.findLast(m => m.role === 'assistant' && m.greeting)
      const target = {sessionId:chat.sessionId,chatId:chat.id,turn,branchId:chat.timeline.branchId,revision:chat.timeline.revision,
        sourceKey:assetPackDigest([chat.id,operation.id]),sourceDigest:assetPackDigest([]),predecessorDigest:record?.digest || null}
      job = {chatId:chat.id,sessionId:chat.sessionId,cardPath:chat.cardPath,branchId:chat.timeline.branchId,operationId:operation.id,turn,target, stopId:'director:' + (++revision), serial:0,assets}
      if (disposed) return null
      streams.set(id,job)
      const streamSource = text => ({operationId:operation.id,text})
      const current = () => !disposed && streams.get(id) === job && !['cancelled','failed'].includes(job.pack?.kernel.snapshot().phase)
      // Mod settings and variable bindings read this same pre-stream chat in every window; read them once.
      const modMemo = new Map()
      try {
        const mods = await deps.mods?.prepare(chat,turn,{target,preview:true,isCurrent:current,streamSource:streamSource(''),memo:modMemo})
        const automatic = await automaticAssets(chat)
        const input = {...assets,automatic,activeStageSkin:deps.activeStageSkin,playerName:chat.macroState?.userName,playerInput:playerInputBefore(chat,chat.messages.length,assets.raw),stateSource:await deps.stateSource?.(chat,assets.raw),...(mods ? {mods} : {}),items:prepareStageItems(assets.raw,chat,chat.messages.length),condition:settledCondition(chat,chat.messages.length),engine,target,record,predecessor:recordsThrough(chat,chat.messages.length - 1,history).records,
          opening:greeting ? openingOf(assets,greeting).state : undefined,modelInfo:await deps.modelInfo?.(engine.directorModel)}
        job.pack = createStreamingPackDirector({input,twoChunks:true,identity:{sessionId:chat.sessionId,branchId:job.branchId,bodyOperationId:operation.id,nativeTurn:turn},
          current, openConversation:deps.openConversation,
          async prepareWindow({source,carried,signal,committed}) {
            if (committed && job.finalInput) {
              const prepared = job.finalInput.prepared
              return {prepared:{...prepared,baseline:carried,units:source.units,imageUnits:source.imageUnits,pageIndex:source.pageIndex,
                binding:{...prepared.binding,unitsDigest:assetPackDigest(source.units),pageDigest:assetPackDigest(source.pageIndex),generation:source.generation}},mods:job.finalInput.mods}
            }
            const windowTarget = {...target,sourceKey:assetPackDigest([operation.id,source.generation,source.units]),sourceDigest:assetPackDigest(source.units)}
            const options = {target:windowTarget,preview:true,isCurrent:current,streamSource:streamSource(source.units.map(unit => unit.text || '').join('\n\n')),stageState:carried.modState,memo:modMemo}
            let windowMods = await deps.mods?.prepare(chat,turn,options)
            // Only the judge questions need a full preparation before the final one; the mods read the catalogue.
            let judgeRecall, catalogue
            if (deps.judge && judgeEnabled(engine.judge)) {
              const prepared = prepareAssetPackDirector({...source,mods:windowMods,modPrompts:windowMods?.fragments || []})
              const questions = prepared.judgeQuestions
              const probabilities = await deps.judge.judge({sessionId:chat.sessionId,material:judgeMaterial(engine.judge.preamble,source.units),questions},engine.judge)
              judgeRecall = selectJudgeRecall(questions,probabilities,engine.judge)
            }
            if (!current() || signal.aborted) throw expired()
            if (deps.mods) catalogue = assetPackDirectorCatalogue({...source,mods:windowMods,judgeRecall})
            windowMods = await deps.mods?.prepare(chat,turn,{...options,assetCatalogue:catalogue})
            // a person cast while this reply streams is in no snapshot yet: the look they were lent comes from 自动素材 per window
            const prepared = prepareAssetPackDirector({...source,mods:windowMods,modPrompts:windowMods?.fragments || [],judgeRecall})
            return {prepared,mods:windowMods}
          },
          runAgent:({preparation,...request}) => {
            job.modelCalls = (job.modelCalls || 0) + 1
            const bytes = value => new TextEncoder().encode(value).length
            deps.log?.({kind:'streaming-director-request',sessionId:job.sessionId,turn,operationId:job.operationId,modelCalls:job.modelCalls,window:request.window,preparation,
              systemBytes:bytes(request.system),toolSchemaBytes:bytes(JSON.stringify(request.tools)),tailBytes:bytes(JSON.stringify(request.messages))})
            return deps.runAgent({...request,sessionId:chat.sessionId,turn})
          },
          onChange:value => {
            job.notifySealed?.(value)
            if (value.calls !== job.loggedCalls) {
              job.loggedCalls = value.calls
              deps.log?.({kind:'streaming-director-cost',sessionId:job.sessionId,turn,operationId:operation.id,calls:value.calls,budget:value.budget,paragraphs:value.highWater,phase:value.phase})
            }
            const stamp = JSON.stringify([value.epoch,value.through,value.calls,value.phase])
            if (stamp !== job.published) {job.published=stamp;publish(job)}
          }})
      } catch (error) {
        if (streams.get(id) === job) streams.delete(id)
        throw error
      }
    }
    const serial = ++job.serial
    // closed: the last unit's text is final (its paragraph break arrived) though no next unit exists yet.
    const units = body => typeof body === 'string' ? stageParagraphs(body) : body
    return {update(body, closed = false) {if (job.serial === serial) job.pack.update(units(body), closed)},
      finish(body) {if (job.serial === serial) job.pack.end(units(body))},
      discard() {if (job.serial === serial) job.pack.kernel.update([])},
      // The request this observer watched failed (or was aborted): that attempt's director leaves the registry, so a resend of the
      // same body operation starts its own. A user stop (cancel above) leaves the stopped job registered: the turn stays stopped.
      cancel() {
        if (job.serial !== serial) return
        const live = !job.stopped
        stop(job)
        if (live && !job.finishing && streams.get(id) === job) dropStream(job)
      }}
  }
  function streamEnvelope(chat, turn, job) {
    const snapshot = job.pack.kernel.snapshot(), displayUnits = snapshot.paragraphs.slice(0,snapshot.through).map(item => item.unit)
    const units = cleanDirectorUnits(displayUnits), pageIndex = stagePageIndex(displayUnits)
    const generation = snapshot.epoch, target = {...job.target,sourceKey:assetPackDigest([job.operationId,generation]),sourceDigest:assetPackDigest(displayUnits)}
    const binding = {...job.pack.binding,target,stream:{version:1,operationId:job.operationId,epoch:generation},generation,unitsDigest:assetPackDigest(units),pageDigest:assetPackDigest(pageIndex)}
    const body = {binding,sourceKey:target.sourceKey,generation,prefixRevision:snapshot.through,through:snapshot.through,units,baseline:job.pack.baseline,entries:snapshot.entries,complete:false}
    const preview = readAssetPackPreview({...body,prefixDigest:assetPackDigest(body)}), bindingKey = assetPackDigest(binding)
    const failed = (job.error ? {message:job.error} : snapshot.failure) || (snapshot.phase === 'cancelled' ? {message:'Generation stopped'} : null)
    return {streaming:true,status:failed ? 'error' : snapshot.through ? 'partial' : 'running',phase:failed ? 'error' : snapshot.through ? 'partial' : 'running',
      target,generation,token:{sourceKey:target.sourceKey,branchId:target.branchId,generation,bindingKey,prefixRevision:snapshot.through,digest:preview.prefixDigest},
      units,displayUnits,pageIndex,assetRevision:deps.assets.revision || 0,complete:false,through:snapshot.through,
      binding,bindingKey,prefixRevision:snapshot.through,
      baseline:job.pack.baseline,entries:snapshot.entries,preview,...(failed ? {error:failed.message,retryable:true} : {})}
  }
  async function finishStream(chat, turn, job) {
    if (job.finishing) return job.finishing
    job.committedSourceKey = captureStageTarget(chat,messageIndex(chat,turn)).sourceKey
    job.generation = chat.messages[messageIndex(chat,turn)].stageDirectionGeneration || 0
    job.finishing = (async () => {
      let task, admission
      try {
        const bodyOperation = bodyOperationAt(chat,turn)
        if (bodyOperation?.id !== job.operationId) throw expired()
        // Reading the writer's basis must not hold up the remainder window.
        admission = directedWriter(chat,turn).then(async writer => { await writer.markRunning(messageIndex(writer.chat,turn)); return writer })
        admission.catch(() => {})
        const frozen = await frozenDisplay(chat,turn)
        // Final-body hooks and judge run under the ordinary persisted source proof.
        await job.pack.kernel.drain()
        job.finalInput = await prepare(chat,turn,{preview:false,streamingBaseline:job.pack.kernel.snapshot().state,display:frozen,snapshot:job.assets})
        job.pack.kernel.commit(frozen.displayUnits)
        await job.pack.kernel.drain()
        task = await admission
        const snapshot = job.pack.kernel.snapshot()
        if (snapshot.phase !== 'settled') throw new Error(snapshot.failure?.message || 'Streaming director cancelled')
        const prepared = job.finalInput, index = messageIndex(task.chat,turn)
        if (!prepared || prepared.target.predecessorDigest !== job.target.predecessorDigest || disposed) throw expired()
        // The final binding must describe the display actually reconciled, not a later template projection.
        const finalDisplay = await frozenDisplay(task.chat,turn)
        if (prepared.prepared.binding.unitsDigest !== assetPackDigest(frozen.units) || prepared.prepared.binding.pageDigest !== assetPackDigest(frozen.pageIndex) ||
          canonicalJson(finalDisplay.units) !== canonicalJson(frozen.units) || canonicalJson(finalDisplay.pageIndex) !== canonicalJson(frozen.pageIndex)) throw expired()
        const binding = {...prepared.prepared.binding,generation:snapshot.epoch,stream:{version:1,operationId:job.operationId,epoch:snapshot.epoch,committed:true}}
        const effect = job.pack.complete(binding,frozen.units.length)
        const result = await task.commit({apply(draft) {
          if (disposed || streams.get(key(chat,turn)) !== job || job.pack.kernel.snapshot().phase !== 'settled' || canonicalJson(withoutRevision(targetAt(draft,index))) !== canonicalJson(withoutRevision(prepared.target))) throw expired()
          draft.messages[index][RECORD] = effect
          if (prepared.judgeResult) draft.messages[index][RECORD].stats.judge = prepared.judgeResult
          if (prepared.mods?.selection) draft.messages[index][RECORD].stats.modSelection = prepared.mods.selection
          finalizeStageItems(draft,index)
          draft.messages[index].stageDirectionGeneration = snapshot.epoch
          delete draft.messages[index][DRAFT]; delete draft.messages[index][FAILURE]
        }})
        if (result.status !== 'committed') throw expired()
        deps.mods?.applied(prepared.mods,effect)
        streams.delete(key(chat,turn))
      } catch (error) {
        // A failure before admission settled still records through its writer.
        task ||= await admission?.catch(() => undefined)
        const failure = {status:'error',sourceKey:captureStageTarget(chat,messageIndex(chat,turn)).sourceKey,error:String(error.message),retryable:true}
        const snapshot = job.pack.kernel.snapshot(), prepared = job.finalInput?.prepared
        if (snapshot.through && prepared && snapshot.committed && snapshot.phase === 'failed' && error.code !== 'REVISION_CONFLICT' && !job.stopped) {
          const binding = {...prepared.binding,generation:snapshot.epoch,stream:{version:1,operationId:job.operationId,epoch:snapshot.epoch,committed:true}}
          const body = {binding,sourceKey:binding.target.sourceKey,generation:snapshot.epoch,prefixRevision:snapshot.through,through:snapshot.through,
            units:prepared.units,baseline:job.pack.baseline,entries:snapshot.entries,complete:false}
          failure.preview = readAssetPackPreview({...body,prefixDigest:assetPackDigest(body)})
        }
        const current = () => !disposed && streams.get(key(chat,turn)) === job
        if (current() && !job.stopped) failures.set(key(chat,turn),{failure,operationId:job.operationId})
        job.error = String(error.message)
        job.pack.kernel.fail(error)
        const saved = await saveFailure(task,job,failure,message => {
          if (!current()) throw expired()
          message.stageDirectionGeneration = job.pack.kernel.snapshot().epoch
        })
        if (saved && streams.get(key(chat,turn)) === job) streams.delete(key(chat,turn))
      } finally {
        const value = job.pack.kernel.snapshot()
        deps.log?.({kind:'streaming-director-cost',sessionId:job.sessionId,turn,operationId:job.operationId,calls:value.calls,modelCalls:job.modelCalls || 0,budget:value.budget,paragraphs:value.highWater,phase:job.error ? 'error':'committed'})
        publish(job)
      }
    })()
    tasks.add(job.finishing); job.finishing.finally(() => tasks.delete(job.finishing))
    return job.finishing
  }
  async function persistFailure(job, failure, apply = () => {}) {
    if (!deps.updateChat || disposed) return false
    let saved = false
    await deps.updateChat(job.chatId, draft => {
      const index = messageIndex(draft,job.turn)
      const message = draft.messages[index]
      if (draft.cardPath !== job.cardPath || index < 0 || draft.timeline?.branchId !== job.target.branchId ||
        (job.operationId && bodyOperationAt(draft,job.turn)?.id !== job.operationId) ||
        captureStageTarget(draft,index).sourceKey !== failure.sourceKey ||
        (message.stageDirectionGeneration || 0) !== (job.generation || 0) || message[RECORD]) return undefined
      message[FAILURE] = failure
      delete message[RUNNING]
      apply(message)
      saved = true
      return draft
    })
    return saved
  }
  async function saveFailure(task, job, failure, apply = () => {}) {
    if (job.stopped) {
      deps.log?.({kind:'director-stopped',sessionId:job.sessionId,turn:job.turn,error:failure.error})
      // Stopped is silent: the round keeps what was saved, only its running mark goes. A shutdown
      // keeps the mark, so the next run of Tavern reads the round as interrupted (DIRECTOR_INTERRUPTED).
      if (task && !disposed) await deps.writeMessage(job.chatId, messageIndex(task.chat,job.turn), message => { delete message[RUNNING] }).catch(() => {})
      return true
    }
    deps.log?.({kind:'director-failure',sessionId:job.sessionId,turn:job.turn,sourceKey:failure.sourceKey,code:failure.code,error:failure.error})
    let saved = false
    if (task && !disposed) {
      try { saved = await persistFailure(job,failure,apply) }
      catch (error) {
        deps.log?.({kind:'director-failure-persistence',sessionId:job.sessionId,turn:job.turn,phase:'write',error:String(error.message),stack:error.stack})
      }
    }
    return saved
  }
  // Identical replacement prose has the same source key, but belongs to a new body operation.
  function cachedFailure(chat, turn) {
    const entry = failures.get(key(chat,turn))
    if (entry && entry.operationId === bodyOperationAt(chat,turn)?.id) return entry.failure
  }
  async function getValue(chat, turn, config, options = {}) {
    if (disposed || !chat.cardPath) return {status:'off'}
    let retryFence
    if (options.retry) {
      turn ||= latestTurn(chat)
      retryFence = proseFence(chat,turn)
      const current = await deps.readChat(chat.sessionId)
      if (!retryFence || !current || proseFence(current,turn) !== retryFence) throw sourceChanged()
      chat = current
    }
    if (!options.observed) observe(chat)
    turn ||= latestTurn(chat)
    if (!turn) return {status:'off'}
    // No extension means no service lookup, legacy catalogue or automatic generation.
    if (!await deps.assets.hasBindings(chat.cardPath)) return {status:'off', available:false}
    const id = key(chat, turn), index = messageIndex(chat, turn)
    if (index < 0) return {status:'missing'}
    const record = recordAt(chat, index, options.history)
    if (record) {
      const admission = record.stats?.imageAdmission
      return {status:admission?.director === 'error' ? 'error' : 'done',record,...record,...(admission?.director === 'error' ? {code:admission.code,error:admission.error} : {})}
    }
    if (chat.messages[index].greeting === true) return openingRecord(chat, turn, index, options.round, options.generate !== false)
    const stream = streams.get(id)
    if (stream) {
      if (stream.stopped) return {status:'missing'}
      // Registered before its assets, mods and model are read: nothing to publish until the pack exists.
      if (!stream.pack) return {status:'running',baseline:predecessor(chat,index,options.history)?.end || null}
      if (options.generate !== false && !stream.finishing) void finishStream(chat,turn,stream)
      return streamEnvelope(chat,turn,stream)
    }
    // an undirected turn carries the last accepted end, never its first page.
    const baseline = predecessor(chat,index,options.history)?.end || null
    if (jobs.has(id)) {
      const job = jobs.get(id)
      // Cancellation is terminal even while the native runner is draining tools or disposing.
      // Keep ownership until cleanup finishes, but never advertise that job as running again.
      if (job.stopped) return {status:'missing',baseline}
      if (job.controller.signal.aborted) return {status:'error',code:'DIRECTOR_CANCELLED',error:'演出编排已取消；可手动重试。',retryable:true,baseline}
      return {...job.value,baseline}
    }
    const failure = chat.messages[index]?.[FAILURE] || cachedFailure(chat,turn)
    if (failure && failure.sourceKey === (options.history ? options.history.target(index,chat) : captureStageTarget(chat,index)).sourceKey) {
      const {preparation, ...visible} = failure
      return {...visible,baseline}
    }
    if (options.generate === false || turn !== latestTurn(chat) && !options.generate) {
      // A killed Tavern cannot save its per-message failure. Its running mark tells, so
      // phone/voice consumers are not left waiting for a prefix forever.
      const running = chat.messages[index]?.[RUNNING]
      if (running && running.boot !== BOOT) return {status:'error',code:'DIRECTOR_INTERRUPTED',error:'演出编排因重启中断。',baseline}
      return {status:'missing',baseline}
    }
    const job = {chatId:chat.id, sessionId:chat.sessionId, cardPath:chat.cardPath, turn, operationId:bodyOperationAt(chat,turn)?.id,
      generation:chat.messages[index].stageDirectionGeneration || 0, target:targetAt(chat,index), stopId:'director:' + (++revision),
      controller:new AbortController(), value:{status:'running',baseline}}
    jobs.set(id,job)
    publish(job)
    const logMods = phase => deps.log?.({kind:'director-mods',sessionId:job.sessionId,chatId:job.chatId,turn,
      generation:job.generation,phase,selected:job.preparation?.modSelection?.mods.filter(row=>row.selected).map(row=>row.id) || [],
      used:[...new Set((job.value.preview?.entries || []).flatMap(entry=>entry.ops.filter(op=>op.op==='mod.command').map(op=>op.modId)))].sort()})
    const promise = (async () => {
      let task
      try {
        task = await directedWriter(chat,turn,retryFence)
        const basis = task.chat
        await task.markRunning(messageIndex(basis,turn))
        job.fence = proseFence(basis,turn)
        job.generation = basis.messages[index].stageDirectionGeneration || 0
        let input, preparationFailure
        try {
          input = await prepare(basis, turn,{preview:false,signal:job.controller.signal,hostOnly:config?.stage?.director === false,
            retryPreparation:retryPreparations.get(id),capturePreparation:value => {job.preparation = value}})
        } catch (error) {
          if (job.controller.signal.aborted || disposed || error.code === 'REVISION_CONFLICT') throw error
          input = await prepare(basis,turn,{hostOnly:true,preview:false})
          if (!input || !hasStateImagePools(input.prepared.context)) throw error
          preparationFailure = {director:'error',code:error.code || 'DIRECTION_FAILED',error:String(error.message)}
        }
        if (!input || job.controller.signal.aborted || disposed) throw expired()
        job.target = input.target
        logMods('selected')
        const getCurrentBinding = () => !disposed && !job.controller.signal.aborted && input.current() ? input.prepared.binding : null
        const oldDraft = basis.messages[input.index][DRAFT]
        const generate = trace => runAssetPackDirector({hostOnly:input.hostOnly,prepared:input.prepared, validateModCommand:input.mods?.validateCommand, getCurrentBinding, signal:job.controller.signal, trace,
          checkpoint:oldDraft, generation:basis.messages[input.index].stageDirectionGeneration || 0, guidance:options.guidance,
          publishPreview:preview => { job.value = {status:'partial', preview, baseline:preview.baseline}; publish(job); deps.mods?.applied(input.mods,preview) },
          runAgent:request => deps.runAgent({...request, sessionId:chat.sessionId,turn}),
          saveCheckpoint:checkpoint => task.checkpointMessage(input.index, (_draft, message) => {
            if (!getCurrentBinding()) throw expired()
            message[DRAFT] = checkpoint
          }, {trace, assertCurrent:() => { if (!getCurrentBinding()) throw expired() }})})
        const generated = deps.trace ? await deps.trace.run('stage-director', job.stopId, generate) : await generate()
        if (preparationFailure) (generated.effect.stats ||= {}).imageAdmission = preparationFailure
        const committed = await task.commit({apply(draft) {
          if (!generated.isCurrent() || canonicalJson(withoutRevision(targetAt(draft,input.index))) !== canonicalJson(withoutRevision(input.target))) throw expired()
          draft.messages[input.index][RECORD] = generated.effect
          if (input.judgeResult) draft.messages[input.index][RECORD].stats.judge = input.judgeResult
          if (input.mods?.selection) draft.messages[input.index][RECORD].stats.modSelection = input.mods.selection
          finalizeStageItems(draft,input.index)
          delete draft.messages[input.index][DRAFT]
          delete draft.messages[input.index][FAILURE]
        }})
        if (committed.status !== 'committed') throw expired()
        deps.mods?.applied(input.mods,generated.effect)
        retryPreparations.delete(id)
        logMods('committed')
        publish(job)
      } catch (thrown) {
        // A source-change abort surfaces from the model runner as a generic stop; log the actual cause.
        const reason = job.controller.signal.reason, error = typeof reason?.code === 'string' ? reason : thrown
        const failure = {status:'error', sourceKey:job.target.sourceKey, code:error.code || 'DIRECTION_FAILED', error:String(error.message), retryable:true, ...(job.value.preview ? {preview:job.value.preview} : {}), ...(job.preparation ? {preparation:job.preparation} : {})}
        logMods('failed')
        if (!job.stopped) failures.set(id,{failure,operationId:job.operationId})
        await saveFailure(task,job,failure)
      }
    })().finally(() => { if (jobs.get(id) === job) jobs.delete(id); tasks.delete(promise); publish(job) })
    tasks.add(promise)
    return job.value
  }
  // observation never starts or resumes a task, including the latest turn.
  async function get(chat, turn, config, options = {}) {
    if (!options.readOnly) return getValue(chat, turn, config, options)
    const active = [...jobs.values(),...streams.values()].filter(job=>job.sessionId===chat.sessionId)
    // Polls can arrive out of order. Only authoritative save notifications may cancel active work.
    if (stageReadScope(chat) && active.length) chat = await deps.readChat(chat.sessionId)
    turn ||= latestTurn(chat)
    const measure = (name, operation) => deps.trace ? deps.trace.stage(name,operation) : operation()
    const index = messageIndex(chat, turn)
    deps.mods?.recover?.(chat,turn)
    // A chain-only view restores its own round and the earlier rounds it names, never another floor's identity row.
    if (index >= 0 && stageReadIdentityOnly(chat,index)) throw Object.assign(new Error('This stage view does not carry round ' + turn),{code:'STAGE_HISTORY_UNLOADED'})
    const items = await deps.itemsEnabled?.(chat) !== false
    // While a director task of this session runs, its stream and task state answer instead of the chat alone.
    const sealedKey = Object.isFrozen(chat) && !options.history && ![...jobs.values(),...streams.values()].some(job=>job.sessionId===chat.sessionId)
      ? JSON.stringify([turn,deps.assets.revision || 0,items]) : null
    const known = sealedKey && sealedReads.get(chat)?.get(sealedKey)
    if (known) {
      const result = observation(chat,turn,known.body,known.displayDigest,known.unitsDigest,known.pageDigest,options)
      if (result.unchanged || !options.includePredecessor) return result
      known.predecessor ||= known.loadPredecessor()
      return {...result,predecessor:await known.predecessor}
    }
    const history = await measure('direction.historyIdentity', () => historyCache.read(chat,index))
    // The round's own record, or the predecessor whose end an undirected round shows (one sub-path read when thin).
    if (index >= 0) await measure('direction.historyRecord', () => history.load(chat,index))
    const stream = streams.get(key(chat,turn))
    if (stream?.pack && !stream.stopped && !recordAt(chat,messageIndex(chat,turn),history)) {
      const body = streamEnvelope(chat,turn,stream)
      return observation(chat,turn,body,body.target.sourceDigest,body.binding.unitsDigest,body.binding.pageDigest,options)
    }
    const target = index >= 0 ? history.target(index,chat) : null
    const source = target ? viewSceneTarget(chat,turn) : null
    const round = await measure('direction.roundBody', async () => source ? deps.bodyForTurn ? await deps.bodyForTurn(chat,source,{persisted:true})
      : roundBody(await deps.paragraphParts?.(chat,source,{persisted:true}) || [{kind:'markdown',text:source.source}],{chatId:chat.id,branchId:chat.timeline?.branchId,turn}) : roundBody([]))
    const value = await measure('direction.record', () => getValue(chat, turn, config, {generate:false,history,observed:true,round}))
    const displayUnits = round.displayUnits
    const {units, pageIndex, unitsDigest, pageDigest, displayDigest} = roundUnits(round)
    const preview = value.preview ? readAssetPackPreview(value.preview) : null, record = value.record
    const binding = record?.binding || preview?.binding || null
    const legacyPlayback = !!record && binding.unitsDigest === undefined
    if (binding && (binding.target.sourceKey !== target.sourceKey || binding.target.sourceDigest !== target.sourceDigest)) throw expired() // preview.units are bound by binding.unitsDigest at seal time
    const generation = chat.messages[index]?.stageDirectionGeneration || 0
    const prefixRevision = preview?.prefixRevision ?? (record ? record.entries.length + units.length + 1 : undefined)
    const token = binding ? {sourceKey:target.sourceKey, branchId:target.branchId, generation,
      bindingKey:assetPackDigest(binding), prefixRevision, digest:record?.digest || preview.prefixDigest} : null
    const body = {status:value.status, phase:value.status === 'missing' ? 'unknown' : value.status,
      target, generation, token, units, displayUnits, body:round, pageIndex, legacyPlayback, assetRevision:deps.assets.revision || 0, complete:!!record, through:record ? units.length : preview?.through || 0,
      ...(binding ? {binding, bindingKey:token.bindingKey, prefixRevision, baseline:record?.baseline || preview.baseline,
        entries:record?.entries || preview.entries} : value.baseline ? {baseline:value.baseline} : {}),
      ...(record ? {record} : {}), ...(preview ? {preview} : {}), ...(value.opening ? {opening:value.opening} : {}), ...(value.error ? {error:value.error, ...(value.code ? {code:value.code} : {})} : {})}
    Object.assign(body,roundPerformances(chat,index,target,{binding,record,preview,items}))
    // a page folds the performance chain only; a round that starts at a boundary needs no earlier record.
    const checked = record || preview
    const loadPredecessor = async () => checked && !isPerformanceChainBoundary(checked) ? (await history.load(chat,index - 1,{chain:true})).records : []
    // Only a sealed record is the same answer for the same view; an opening follows today's card and a preview its task.
    if (sealedKey && record && !value.opening) {
      if (!sealedReads.has(chat)) sealedReads.set(chat,new Map())
      sealedReads.get(chat).set(sealedKey,{body:freezeJson(body),displayDigest,unitsDigest,pageDigest,loadPredecessor})
    }
    const result = observation(chat,turn,body,displayDigest,unitsDigest,pageDigest,options)
    if (result.unchanged || !options.includePredecessor) return result
    const entry = sealedKey && sealedReads.get(chat)?.get(sealedKey)
    if (entry) return {...result,predecessor:await (entry.predecessor ||= loadPredecessor())}
    return {...result,predecessor:await loadPredecessor()}
  }
  // The round's stored performances (modPerformances, modCorrectionRevision): mod corrections for its source and core
  // items sealed against its record, or the item intents of an in-flight preview. Of the record it reads only the
  // digest and, for a preview, the binding and entries.
  // `items`: the card's 物品 switch in effect (deps.itemsEnabled), read by the async caller.
  function roundPerformances(chat, index, target, {binding, record, preview, items}) {
    const result = {}, generation = chat.messages[index]?.stageDirectionGeneration || 0
    const modCorrections=chat.messages[index]?.modCorrections
    if(binding && modCorrectionSourceMatches(modCorrections,{branchId:target.branchId,sourceKey:target.sourceKey,generation,textVersion:target.sourceKey})) {
      result.modPerformances=modProjection.projectModPerformances(modCorrections)
      result.modCorrectionRevision=modCorrections.revision
    }
    const coreItems=chat.messages[index]?.stageItems
    if(items && record && coreItems?.version===2 && coreItems.directionDigest===record.digest) {
      result.modPerformances=[...(result.modPerformances || []),...coreItems.performances.filter(row=>!row.removed)]
      result.modCorrectionRevision=(result.modCorrectionRevision || 0)+coreItems.revision
    } else if(items && preview && binding?.items?.version===2) {
      result.modPerformances=[...(result.modPerformances || []),...coreItemIntents({binding:{...binding,generation},entries:preview.entries})]
    }
    return result
  }
  // A round's 履历 performances (get(...).modPerformances, read-only). An earlier round of a chain-only view answers
  // from its floor fields and accepted record identity, without its record or body; the view's own round, an opening
  // and any round while a director task runs go through get().
  async function modPerformances(chat, turn) {
    const index = messageIndex(chat, turn)
    const active = [...jobs.values(),...streams.values()].some(job => job.sessionId === chat.sessionId)
    if (index < 0 || active || !stageReadIdentityOnly(chat,index) || chat.messages[index].greeting === true)
      return (await get(chat,turn,null,{readOnly:true})).modPerformances
    if (disposed || !chat.cardPath || !await deps.assets.hasBindings(chat.cardPath)) return undefined
    const history = await historyCache.read(chat,index), record = history.identity(index)
    // An earlier round without an accepted record has no binding: nothing plays.
    return record ? roundPerformances(chat,index,history.target(index,chat),{binding:record.binding,record,preview:null,items:await deps.itemsEnabled?.(chat) !== false}).modPerformances : undefined
  }
  async function retry(chat, turn, {regenerate = false} = {}) {
    turn ||= latestTurn(chat)
    const index = messageIndex(chat,turn)
    if (index < 0 || chat.regenInProgress) throw sourceChanged()
    const target = captureStageTarget(chat,index), head = latestTurn(chat)
    const operationId = bodyOperationAt(chat,turn)?.id
    const generation = chat.messages[index].stageDirectionGeneration || 0
    function assertCurrent(current) {
      const at = current ? messageIndex(current,turn) : -1
      if (at < 0 || current.regenInProgress || latestTurn(current) !== head || current.cardPath !== chat.cardPath
        || current.timeline?.branchId !== target.branchId || bodyOperationAt(current,turn)?.id !== operationId
        || captureStageTarget(current,at).sourceKey !== target.sourceKey
        || (current.messages[at].stageDirectionGeneration || 0) !== generation) throw sourceChanged()
      return current.messages[at]
    }
    const id = key(chat,turn), job = jobs.get(id), stream = streams.get(id)
    if (job && (job.target.sourceKey !== target.sourceKey || job.target.branchId !== target.branchId
      || job.operationId !== operationId || (job.generation || 0) !== generation)) throw sourceChanged()
    if (stream && (stream.branchId !== target.branchId || stream.operationId !== operationId)) throw sourceChanged()
    stream?.pack?.kernel.cancel(); streams.delete(id)
    job?.controller.abort()
    // Wait until checkpoint writes have stopped before resetting the authoritative draft.
    await stream?.finishing
    if (job) await drain()
    const failure = cachedFailure(chat,turn) || chat.messages[messageIndex(chat,turn)]?.[FAILURE]
    const preparation = failure?.preparation
    const current = await deps.readChat(chat.sessionId)
    const message = assertCurrent(current)
    const imageReplay = stateImageReplay(message[RECORD]) || message[DRAFT]?.imageReplay || message[DRAFT]?.state?.imageReplay
    regenerate ||= message[RECORD]?.stats?.imageAdmission?.director === 'error'
    const reset = await deps.resetTask(current,turn,{regenerate,imageReplay,assertCurrent})
    if (preparation) retryPreparations.set(id,structuredClone(preparation))
    else retryPreparations.delete(id)
    while (retryPreparations.size > 64) retryPreparations.delete(retryPreparations.keys().next().value)
    failures.delete(id)
    publish({sessionId:chat.sessionId, turn})
    return {ok:true, generation:reset.messages[messageIndex(reset,turn)]?.stageDirectionGeneration || 0, chat:reset}
  }
  async function preview(chat, turn) {
    const input = await prepare(chat,turn || latestTurn(chat))
    if (!input) return {status:'off'}
    const request = buildAssetPackRequest(input.prepared, true, undefined, '', true)
    return {...(input.judge ? {judge:input.judge} : {}),...(input.mods?.selection ? {modSelection:input.mods.selection} : {}),format:input.prepared.format, ...request, sections:nameModSections(request.sections, input.mods?.names), ...(request.commands ? {commands:nameModCommands(request.commands, input.mods?.names)} : {}), selection:input.prepared.selection, recall:input.prepared.context.catalogue.rows.filter(row => row.sent).map(row => ({ref:row.ref,reasons:row.reasons,consumer:row.consumer})), diagnostics:input.prepared.diagnostics}
  }
  // 插件换场景 (stage-plugin-scene.js): a card plugin's change of background, music or cast, as the director's commands folded
  // into the latest round's record after its last paragraph. Only a finished latest round with its stage directed takes it;
  // the write checks that round and record are still the ones read (a regenerated or rewound round is another record).
  async function placePluginScene(sessionChat, input) {
    const scene = readPluginScene(input)
    const chat = await deps.readTaskChat(sessionChat.id)
    if (disposed || !chat?.cardPath || !await deps.assets.hasBindings(chat.cardPath)) throw sceneRefused('这局游戏没有开舞台')
    const turn = latestTurn(chat), index = messageIndex(chat, turn), id = key(chat, turn)
    if (!turn || index < 0 || chat.messages[index].greeting === true) throw sceneRefused('故事还没开始，等第一轮写完再换')
    // (a reply being written for the next round has taken this round's stage as its start)
    const writing = Object.values(chat.timeline?.operations || {}).some(op => op.kind === 'body' && op.status === 'running')
    if (writing || !proseFence(chat, turn) || jobs.has(id) || [...streams.values()].some(job => job.sessionId === chat.sessionId)) throw sceneRefused('这一轮还在生成，等读完再换', 'STAGE_SCENE_BUSY')
    const record = recordAt(chat, index)
    if (!record || record.binding.unitsDigest === undefined) throw sceneRefused('这一轮的舞台还没排好，稍后再换', 'STAGE_SCENE_BUSY')
    const assets = await deps.assets.snapshot(chat.cardPath)
    if (!assets) throw sceneRefused('这局游戏没有开舞台')
    const refs = pluginSceneRefs(assets, scene)
    const cast = scene.cast ? pluginSceneCast((await prepare(chat, turn, {hostOnly:true, preview:false, snapshot:assets})).prepared.context.figureRows, scene.cast) : []
    const input2 = await prepare(chat, turn, {hostOnly:true, preview:false, snapshot:assets, recall:pluginSceneRecall(refs, cast)})
    const next = applyPluginScene({prepared:input2.prepared, record, ops:pluginSceneOps(scene, refs, cast)})
    if (next.digest === record.digest) return {applied:true, changed:false}
    await deps.updateChat(chat.id, draft => {
      const at = messageIndex(draft, turn)
      if (latestTurn(draft) !== turn || draft.messages[at]?.[RECORD]?.digest !== record.digest || !proseFence(draft, turn)) throw sceneRefused('这一轮刚刚变了，请再换一次', 'STAGE_SCENE_BUSY')
      draft.messages[at][RECORD] = next
      rebindPluginScene(draft.messages[at], record.digest, next.digest)
      return draft
    })
    publish({sessionId:chat.sessionId, turn})
    return {applied:true, changed:true}
  }
  // A game node (plugin-game-mode.js, a game declaring director: true): the same director over the node's new lines as
  // its round. It reads the card's assets, model and recall as a story round does; the record is returned, not written:
  // the game keeps it on its node. previous: the record of the last earlier node that has one (the chain it continues).
  // No mods, items or 自动素材 here: those follow a story round's settlement, which a game node does not have.
  // signal: the game stops it when a newer node is committed or the game seeks (stage-state.md); null when stopped.
  async function directGameNode(chat, {key:gameKey, frameId, lines, previous, signal}) {
    if (disposed || !chat?.cardPath || !lines?.length || !await deps.assets.hasBindings(chat.cardPath)) return null
    const assets = await deps.assets.snapshot(chat.cardPath)
    if (!assets || signal.aborted) return null
    const round = roundBody([{kind:'markdown',text:gameNodeProse(lines)}],{chatId:chat.id,branchId:chat.timeline?.branchId,turn:0})
    const {units, pageIndex} = roundUnits(round)
    const engine = structuredClone(assets.engine)
    engine.directorModel = await directorSelection(engine.directorModel, chat)
    if (!engine.directorModel || signal.aborted) return null
    if (deps.judgeConfig) engine.judge = await deps.judgeConfig(engine.judge, chat.sessionId)
    const record = previous ? readAssetPackRecord(previous) : null
    const greeting = !record && chat.messages.findLast(m => m.role === 'assistant' && m.greeting === true)
    const target = {chatId:chat.id, sessionId:chat.sessionId, game:{key:gameKey, frameId}, branchId:chat.timeline?.branchId || 'game', revision:0,
      sourceKey:assetPackDigest(['game', chat.id, gameKey, frameId]), sourceDigest:assetPackDigest(units), predecessorDigest:record?.digest || null}
    const input = {...assets, automatic:{}, activeStageSkin:deps.activeStageSkin, playerName:chat.macroState?.userName, stateSource:await deps.stateSource?.(chat,assets.raw),
      condition:settledCondition(chat,chat.messages.length), engine, target, units, imageUnits:round.displayUnits, pageIndex,
      predecessor:record ? [record] : [], modelInfo:await deps.modelInfo?.(engine.directorModel), record:record || undefined,
      opening:greeting ? openingOf(assets, greeting).state : undefined}
    let prepared = prepareAssetPackDirector(input)
    if (!prepared || signal.aborted) return null
    if (deps.judge && judgeEnabled(engine.judge)) {
      const questions = prepared.judgeQuestions
      const probabilities = await deps.judge.judge({sessionId:chat.sessionId,material:judgeMaterial(engine.judge.preamble,units),questions},engine.judge)
      prepared = prepareAssetPackDirector({...input, judgeRecall:selectJudgeRecall(questions,probabilities,engine.judge)})
    }
    const controller = new AbortController(), stopId = 'director:' + (++revision)
    const job = {chatId:chat.id, sessionId:chat.sessionId, game:frameId, stopId, controller}
    const stopped = () => controller.abort(signal.reason)
    signal.addEventListener('abort', stopped, {once:true})
    games.add(job)
    const promise = (async () => {
      try {
        if (signal.aborted) return null
        const generate = trace => runAssetPackDirector({prepared, signal:controller.signal, trace, generation:0,
          getCurrentBinding:() => !disposed && !controller.signal.aborted ? prepared.binding : null,
          runAgent:request => deps.runAgent({...request, sessionId:chat.sessionId, turn:latestTurn(chat)})})
        const generated = deps.trace ? await deps.trace.run('stage-director', stopId, generate) : await generate()
        generated.isCurrent()
        deps.log?.({kind:'game-director', sessionId:chat.sessionId, game:gameKey, frameId, calls:generated.effect.stats?.calls || 0})
        return generated.effect
      } catch (error) {
        deps.log?.({kind:controller.signal.aborted ? 'director-stopped' : 'director-failure', sessionId:chat.sessionId, game:gameKey, frameId, error:String(error?.message || error)})
        return null
      } finally {
        signal.removeEventListener('abort', stopped)
        games.delete(job)
      }
    })()
    tasks.add(promise)
    promise.finally(() => tasks.delete(promise))
    return promise
  }
  async function drain() {await Promise.all([...streamStarts.values()]); await Promise.all([...streams.values()].map(job => job.pack?.kernel.drain())); await Promise.all([...tasks])}
  return {get, modPerformances, preview, retry, observe, drain, beginStream, activity, cancel, placePluginScene, directGameNode,
    pendingCount: () => tasks.size + streamStarts.size + retryPreparations.size,
    // Offline migrations use the same input assembler; never run an agent.
    async prepareSnapshot(chat,turn,{authorityOnly = false} = {}) { return (await prepare(chat,turn,{authorityOnly}))?.prepared },
    subscribe(fn) {listeners.add(fn); return () => listeners.delete(fn)},
    async generate(chat,turn,config) {const reset = await retry(chat,turn,{regenerate:true}); return get(reset.chat,turn,config,{generate:true,retry:true})},
    dispose() {disposed = true; offAssets?.(); openingAssets.clear(); stopAll(); listeners.clear(); versions.clear(); judgeResults.clear(); retryPreparations.clear(); historyCache.clear(); return drain()}}
}
