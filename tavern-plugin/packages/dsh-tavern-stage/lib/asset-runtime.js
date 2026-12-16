import { createAssetPackPresentation } from './domain/asset-pack-presentation.js'
import { createAssetPackSpeech } from '../../../lib/domain/asset-pack-speech.js'
import { readCardAssetExtension, cardAssetExtensionView } from '../../../lib/domain/card-asset-bindings.js'
import { cardAssetWorkspaceRevision, hasCardAssetBindings } from '../../../lib/card-asset-bindings.js'
import { cardEngineSettings, effectiveCardStage } from '../../../lib/domain/card-stage-settings.js'
import { assetRefKey, resolveAssetSnapshot } from '../../dsh-presentation-protocol/src/asset-packs.js'

import { assetVoiceBinding } from '../../../lib/domain/figure-voice.js'
import { migrateServiceSourceModels, migrateAgentPlanSources } from './service-model-migration.js'
import { migrateReadingVoices } from './reading-voice-migration.js'
import { cgPlaybackAvailable } from './scene-cg.js'
import { cardFigureRows } from './card-stage.js'
import { leaseBoundVoiceLanguage, leaseCastVoiceLanguage, leaseLibraryRows, leaseNameResolver, leasePickedFigure } from './domain/stage-lease-projection.js'
export { assetVoiceBinding } from '../../../lib/domain/figure-voice.js'

// A session's speech warms its cast again when the chat is used after this long without (the player is back).
const CAST_REWARM_MS = 5 * 60 * 1000
// The story text whose names order the cast's warms (likelyCastOrder): the latest messages, oldest first.
const RECENT_MESSAGES = 20
const messageText = message => typeof message.content === 'string' ? message.content
  : Array.isArray(message.content) ? message.content.map(part => typeof part?.text === 'string' ? part.text : '').join('\n') : ''
const recentStoryText = messages => messages.slice(-RECENT_MESSAGES).map(messageText).join('\n')

// The authenticated Tavern carrier owns sessions; pack services own bytes and leases.
export function createAssetRuntime({ctx, readWorkspace, engineSettings, onInvalidate = () => {},
  getBinding = (_ref, voice, options) => assetVoiceBinding(ctx.get('tts'), voice, options)}) {
  const getTts = () => ctx.get('tts')
  const consumers = new Map(), listeners = new Set()
  let generation = 0, disposed = false
  const service = () => { const value = ctx.get('assetLibrary'); return value?.apiVersion === 2 ? value : undefined }
  function clear(cardPath, event = {kind:'refresh', scope:{}, reason:'configuration'}) {
    generation++
    for (const [id, entry] of consumers) if (!cardPath || entry.cardPath === cardPath) {
      if (event.kind === 'revoked' && event.scope.authority) {
        consumers.delete(id); entry.speech?.dispose(); entry.presentation?.dispose()
      } else entry.presentation?.refresh(event)
    }
    for (const listener of listeners) listener(cardPath,event)
    onInvalidate(cardPath,event)
  }
  ctx.inject(['assetLibrary', 'tts'], child => {
    const services = {library:child.get('assetLibrary'), tts:child.get('tts')}
    // Both may write the system pack. Finish moving the old service models before setting up its default figures.
    void migrateServiceSourceModels(services)
      .then(done => done && ctx.logger.info('service model migration %s', JSON.stringify(done)), error => ctx.logger.warn('service model migration failed: %s', error?.code || error?.message))
      .then(() => migrateAgentPlanSources(services))
      .then(done => done && ctx.logger.info('agent plan migration %s', JSON.stringify(done)), error => ctx.logger.warn('agent plan migration failed: %s', error?.code || error?.message))
      .then(() => migrateReadingVoices(services))
      .then(done => done && ctx.logger.info('reading voice migration %s', JSON.stringify(done)), error => ctx.logger.warn('reading voice migration failed: %s', error?.code || error?.message))
  })
  for (const name of ['assetLibrary', 'assetPackSettings', 'tts']) ctx.inject([name], child => {
    const lifecycle = reason => {
      if (name === 'tts') for (const entry of consumers.values()) {entry.speech?.dispose(); entry.speech = null}
      clear(undefined,{kind:name === 'assetLibrary' ? 'revoked' : 'refresh',scope:name === 'assetLibrary' ? {authority:true} : {},reason})
    }
    lifecycle('service-installed')
    const off = child.get(name)?.subscribe?.(event => {
      // A pack 通用声音 / 旁白 point at changed: the same as a readingChanged (their figure may be in no card's packs).
      if (name !== 'tts') {
        if (name === 'assetLibrary' && pointsAt(event.packId)) for (const entry of consumers.values()) {entry.speech?.dispose(); entry.speech = null}
        clear(undefined,{kind:event.revision === null ? 'revoked' : 'refresh',scope:{packId:event.packId},reason:'service-event'})
      }
      // readingChanged: tts.reading changed (旁白配音's global layer, or the figure 通用声音 / 旁白 point at), so each card's
      // config.voice.general / config.narrator is projected again.
      else if (['providerChanged','providerRemoved','disposed','cacheInvalidated','readingChanged','voiceRoutingChanged'].includes(event.type)) {
        for (const entry of consumers.values()) {entry.speech?.dispose(); entry.speech = null}
        clear()
        if (event.type !== 'disposed') rewarmForeground()
      }
    })
    child.effect(() => () => { off?.(); lifecycle('service-unloaded') })
  })
  const pointsAt = packId => { const reading = getTts()?.reading?.(); return !!packId && [reading?.general.figure, reading?.narrator.figure].some(ref => ref?.packId === packId) }
  const offEngine = engineSettings.subscribe(() => clear())
  // A session's speech; a new one warms its cast by itself (asset-pack-speech.js prewarmCast).
  function speechOf(entry) {
    entry.speech ||= createAssetPackSpeech({getLibrary:service, presentation:entry.presentation, getEngine:() => engineSettings.read().values, getTts, getBinding,
      scope:'dsh-browser', recentText:() => entry.recentText || '', leaseCast:() => entry.leaseCast || []})
    return entry.speech
  }
  // After a voice service change (a local worker back in place of the cloud, a new route, another 旁白) the session the
  // player is on - the one used last, within CAST_REWARM_MS - gets its speech again at once, so its cast is warmed before
  // its next line asks; the others wait for their next request. One run for the events of one change.
  let rewarming = false
  function rewarmForeground() {
    if (rewarming) return
    rewarming = true
    queueMicrotask(() => {
      rewarming = false
      if (disposed) return
      let foreground = null
      for (const entry of consumers.values()) if (!foreground || entry.seenAt >= foreground.seenAt) foreground = entry
      if (foreground && Date.now() - foreground.seenAt < CAST_REWARM_MS) speechOf(foreground)
    })
  }
  // extraPackIds: packs a caller adds on top of the card's own (an enabled mod's built-in pack); the caller decides their state.
  async function snapshot(cardPath, {extraPackIds = []} = {}) {
    if (disposed) throw new Error('Asset runtime disposed')
    const epoch = generation, workspace = await readWorkspace(cardPath), raw = workspace?.raw
    if (!raw || !hasCardAssetBindings(raw)) return null
    const extension = readCardAssetExtension(raw)
    if (!effectiveCardStage(extension, engineSettings.read().values).stage) return null
    const owner = service(), settings = engineSettings.read()
    const globalEnabledPackIds = ctx.get('assetPackSettings')?.read().values.globalEnabledPackIds || []
    const snapshots = [], assetStatus = {}
    if (owner) {
      const packIds = [...new Set([...extension.assetBindings.boundPackIds, ...globalEnabledPackIds, ...extraPackIds])]
      const reads = await Promise.allSettled(packIds.map(packId => owner.getPackSnapshot({packId})))
      for (const result of reads) {
        if (result.status === 'rejected') throw result.reason
        if (result.value) snapshots.push(result.value)
      }
      for (const pack of snapshots) for (const asset of pack.manifest.assets) {
        const row = resolveAssetSnapshot(pack,{packId:pack.manifest.id,kind:asset.kind,assetId:asset.id})
        const available = row.ref.kind === 'cg' ? cgPlaybackAvailable(row.value) : !!row.value && !row.diagnostics.length && (row.ref.kind === 'props' || row.value.pendingMedia !== true)
        assetStatus[assetRefKey(row.ref)] = {available}
      }

    }
    // A change landing while the packs were read makes the read mixed: read them again, so a pack
    // write never fails the director that asked.
    if (epoch !== generation || owner !== service()) return snapshot(cardPath, {extraPackIds})
    const values = cardEngineSettings(settings.values, extension)
    return {raw, cardRevision:cardAssetWorkspaceRevision(workspace), snapshots, boundPackIds:extension.assetBindings.boundPackIds, globalEnabledPackIds, assetStatus,
      engine:{...values, widgetsEnabled:values.dimensions.widgets},
      current:() => !disposed && epoch === generation && owner === service() && settings.revision === engineSettings.read().revision}
  }
  async function consumer(chat, origin) {
    const workspace = await readWorkspace(chat.cardPath), id = chat.sessionId
    if (disposed) throw new Error('Asset runtime disposed')
    let entry = consumers.get(id)
    if (!workspace?.raw || !hasCardAssetBindings(workspace.raw)) {
      consumers.delete(id); entry?.speech?.dispose(); entry?.presentation.dispose()
      return null
    }
    if (!origin) throw new Error('Authenticated same-origin carrier required')
    const revision = cardAssetWorkspaceRevision(workspace)
    if (entry && (entry.origin !== origin || entry.cardPath !== chat.cardPath)) {
      entry.speech?.dispose(); entry.presentation.dispose(); consumers.delete(id); entry = null
    }
    if (entry && entry.revision !== revision) {entry.presentation.rebind(workspace.raw); entry.revision = revision}
    if (!entry) {
      const presentation = createAssetPackPresentation({raw:workspace.raw, getEngine:() => engineSettings.read().values, getService:service, getAllowedPackIds:() => entry?.allowedPackIds || [], origin, scope:'dsh-browser', onInvalidate:event => {
        // external same-UUID publications must also invalidate the
        // director envelope and browser warm timeline, not just server descriptors.
        if (event.reason === 'pack-revision-observed') {
          generation++
          for (const listener of listeners) listener(chat.cardPath,event)
        }
        onInvalidate(chat.cardPath,event)
      }})
      entry = {cardPath:chat.cardPath, revision, origin, presentation, speech:null}
      consumers.set(id, entry)
    } else if (entry.speech && Date.now() - entry.seenAt >= CAST_REWARM_MS) {
      // Back after a pause (the stage or chat opened again): the cast is warmed once more, in its new likely order, and a
      // local worker takes it as the moment to recover its speed before the first line.
      queueMicrotask(() => void entry.speech?.prewarmCast({again:true}))
    }
    entry.seenAt = Date.now()
    entry.recentText = recentStoryText(chat.messages)
    speechOf(entry)
    entry.allowedPackIds = [...new Set([...entry.presentation.extension.assetBindings.boundPackIds,
      ...(ctx.get('assetPackSettings')?.read().values.globalEnabledPackIds || [])])]
    return entry
  }
  // Shared by the stage projection, figure picker, and game prompts; a pack edit invalidates all three.
  let leaseLibrary = null
  async function leaseLibraryRowsNow() {
    const library = service()
    if (!library) return []
    if (leaseLibrary?.revision !== generation) {
      const current = {revision:generation, rows:library.listPacks().then(leaseLibraryRows, error => {
        if (leaseLibrary === current) leaseLibrary = null
        throw error
      })}
      leaseLibrary = current
    }
    return leaseLibrary.rows
  }
  async function leaseVoiceLanguage(cardPath, {speaker, figure}) {
    if (figure === null) return null
    if (figure) {
      const row = leasePickedFigure(await leaseLibraryRowsNow(), figure)
      return row ? leaseBoundVoiceLanguage(row.figure, row.pack) : null
    }
    const assets = await snapshot(cardPath)
    return assets ? leaseCastVoiceLanguage(cardFigureRows(assets), assets.snapshots, speaker) : null
  }
  // 本局参演名单: the figures a game lease picks for its seats (rpc.js getStageLeasePresentation, figures checked there), kept on
  // the session so a new speech (a service change) warms them too. A changed roster (a seat settled or recast) is warmed
  // at once, before any of them speaks; the speech skips the voices it already warmed.
  function castLease(entry, figures) {
    const refs = [...new Map(Object.values(figures).map(({packId, figureId}) => [JSON.stringify([packId, figureId]), {packId, figureId}])).values()]
    const key = JSON.stringify(refs.map(ref => [ref.packId, ref.figureId]).sort())
    if (key === entry.leaseCastKey) return
    entry.leaseCast = refs
    entry.leaseCastKey = key
    void entry.speech?.prewarmCast()
  }
  return {snapshot, consumer, castLease, leaseVoiceLanguage, leaseLibraryRowsNow, async resolveLeaseFigures(names, cardPath) {
      const raw = cardPath && (await readWorkspace(cardPath))?.raw
      const bound = raw ? cardAssetExtensionView(raw)?.assetBindings?.boundPackIds : undefined
      const resolveName = leaseNameResolver(await leaseLibraryRowsNow(), bound)
      return names.map(name => resolveName(name)?.ref ?? null)
    }, invalidate:clear, get revision() {return generation},
    async hasBindings(cardPath) {const raw = (await readWorkspace(cardPath))?.raw; return !!raw && hasCardAssetBindings(raw) && effectiveCardStage(cardAssetExtensionView(raw), engineSettings.read().values).stage},
    subscribe(fn) {listeners.add(fn); return () => listeners.delete(fn)},
    dispose() {disposed = true; offEngine(); clear(undefined,{kind:'revoked',scope:{authority:true},reason:'disposed'}); listeners.clear()}}
}
