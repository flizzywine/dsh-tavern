import {randomUUID} from 'node:crypto'
import {createFigureRuntimes} from './figure-runtimes.js'
import {spineRuntimeAvailable, spineRuntimeStatus, importSpineRuntime} from '../../../lib/domain/tavern-runtime-assets.js'
import {watchFigureBubbleBooks, cardLorePieces} from './card-stage.js'
import {modelSlotRows} from '../../../lib/domain/model-slots.js'
import {createStageWorkflow} from './workflow.js'
import {createVoiceBackfill} from './voice-backfill.js'
import {createStageRequests} from './requests.js'
import {createStageStoryObserver, registerAutoFigureObserver} from './story-observer.js'
// 舞台、导演与 mod 的组装。index.js 只用这里导出的三个工厂和它们的返回值。
//
// 舞台、导演与 mod：托管 mod 的安装与配置、mod 服务、舞台导演。它们由核心创建一次，
// 只通过 `core` 里列出的这些能力读写存档、调用模型、发信号；核心反过来只用返回的四个对象。
import {createBuiltinModService} from './mod-service.js'
import {createManagedModProduction} from './mod-system-production.js'
import {resolveBoundConfig} from '../../../lib/domain/mod-system.js'
import {createModConfigHost,createModConfigStageReader} from './mod-config-host.js'
import {createModConfigFiles} from './mod-config.js'
import {createModStagePort} from './mod-stage.js'
import {managedConfigStore} from './mod-system-execution.js'
import {createStageDirector, createRoundProjections, settledStage, openingStateOf, gameNodeStage} from './domain/stage-director.js'
import {finalizeStageItems, invalidateStageItems} from './domain/stage-items.js'
import {normalizeResourcePath} from '../../../lib/domain/file-resources.js'
import directorCommands from '../../dsh-presentation-protocol/src/director-commands.cjs'
import {createAutoCastSettings} from './asset-engine.js'
import {createJudgeMedia} from './judge-media.js'
import {createEngineJudge,stageJudgeConfig} from '../../../lib/domain/engine-judge.js'
import {createJudgeRpc} from './engine-judge.js'
import {createDirectorProbeStore, createDirectorProbeRpc} from '../../../lib/director-probe.js'
import {createFigureVoiceAuthoring, countServiceUsers} from './figure-voice-authoring.js'
import {createAssetRuntime} from './asset-runtime.js'
import {foldAssetPackEntries, usableRows, assetPackDirectorCatalogue} from './domain/stage-asset-pack-director.js'
import {stageImageOutfits} from './domain/stage-image-outfits.js'
import {createStageExtensions} from './stage-extensions.js'
import {createWidgetVariableService} from './domain/widget-variable-service.js'
import {createCardPagesService} from './domain/status-panel-service.js'
import {createCgGallery} from './cg-gallery.js'
import {createSceneCg} from './scene-cg.js'
import {createAutomaticMusic} from './auto-music-library.js'
import {createAutomaticBackground} from './auto-background-library.js'
import {registerSettlementPart} from './auto-asset-settlement.js'
import {createBackgroundSettlement} from './auto-background-settlement.js'
import {createMusicSettlement} from './auto-music-settlement.js'
import {recentMusicStarts} from './domain/auto-music.js'
import {autoCastLevelParams} from './domain/auto-cast-priority.js'
import {readStageProjection, stageProjectionPage} from './domain/stage-projection.js'
import {readWidgetWindowProjection} from './domain/widget-window-projection.js'
import {frozenStageBackground} from '../../../lib/domain/stage-shared-context.js'
import {effectiveCardStage, effectiveAutoCast, AUTO_CAST_DEFAULTS, AUTO_CAST_SECTION, validateAutoCastLayer} from '../../../lib/domain/card-stage-settings.js'
import {readCardAssetExtension, cardAssetExtensionView} from '../../../lib/domain/card-asset-bindings.js'
import {hasCardAssetBindings} from '../../../lib/card-asset-bindings.js'
import {createStageClipExport} from './clip/clip-export-stage.js'
import {createAutoCast} from './auto-cast.js'
import {createAutoCastLibrary} from './auto-cast-library.js'
import {createCastingSettlement, roundStory} from './auto-cast-assistant.js'

// cardsActive(): false once the plugin is disposed; card writes are refused from then on.
export async function createStageModule(core) {
  const {ctx, dataRoot, containStage, cardsActive, llm, requestPerformance, sessionSignals, coordinationEvents, fileResources, cardPreparation, cardStorage, cardStage, cardPlugins, bumpCardProjectionRevision, syncCardName, readChat, readChatCard, readStageChat, stageReads, readRoundView, storyEvents, deploymentWork, backgroundTaskPolicies, chatForSession, chatPersistence, chatJournalStore, rawUpdateChat, updateChat, updateChatMessage, patchChat, storyTimeline, replyDisplayForChat, assetRuntime, assetEngineSettings, engineJudge, modelSelection, resolveSlot, backgroundAgentRunner, tavernScriptHostAdapter, tavernScriptDispatch, getTts} = core
  // Pack-driven writer updates belong to the stage lifetime, including rollback.
  ctx.inject(['assetLibrary'], child => {
    const books = watchFigureBubbleBooks({service:child.get('assetLibrary'), packSettings:ctx.get('assetPackSettings'),
      listCards:() => fileResources.list('card'), readWorkspace:cardStorage.readWorkspace,
      sync:path => cardStage.bubbles.sync(core.worldBooks, path),
      onError:(error, path) => console.warn('dsh-tavern: figure writer sync failed', path || '', error.message)})
    child.effect(() => () => books.dispose())
  })
  // A round's reply projection (its host body), shared by the director's reads of one page (createRoundProjections).
  const roundProjection = createRoundProjections({revision:() => assetRuntime.revision,
    project:async (chat, turn, persisted) => (await replyDisplayForChat(chat,await readChatCard(chat),persisted)).projections.find(row => row.turn === turn)})
  let modService
  // Enumerating the built-in library must never migrate legacy card files. Read through the card storage (its shared
  // copy of the file, read-only): the mods read the card on many stage requests.
  const readModCard = async cardPath => {
    const value=await cardStorage.readWorkspace(normalizeResourcePath(cardPath,'card'))
    return cardPreparation.isWorkspace(value) ? value : undefined
  }
  const modCardStorage={cardPreparation,listPaths:()=>fileResources.list('card'),readWorkspace:readModCard,
    withCardLock:cardStorage.withCardLock,async writeWorkspace(cardPath,workspace) {
      if(!cardsActive())throw Object.assign(new Error('Card owner unavailable'),{code:'MOD_RESOURCE_UNAVAILABLE'})
      await fileResources.writeWorking(cardPath,JSON.stringify(workspace,null,2))
      await bumpCardProjectionRevision(cardPath)
      await syncCardName(cardPath,cardPreparation.project(workspace).name)
    }}
  const readModStage=createModConfigStageReader({readChat:sessionId=>readStageChat.view(sessionId,{stateOnly:true}),readRevision:chatPersistence.readRevision})
  const managedModManagement=createManagedModProduction({ctx,settingsOwner:core.settingsOwner,cardPlugins,uploads:core.uploads,...modCardStorage,
    readSession:sessionId=>readStageChat.view(sessionId,{configOnly:true}),
    async readSkin(cardPath,{sessionId}={}) {
      const base=await cardStage.skin(cardPath)
      if(!sessionId)return base
      const chat=await readStageChat.view(sessionId,{configOnly:true}),state=await readModStage(sessionId,chat._storageRevision),ref=state?.skin?.ref
      if(!ref || JSON.stringify(ref)===JSON.stringify(base?.ref))return base
      const pack=await ctx.get('assetLibrary')?.getPackSnapshot({packId:ref.packId}).catch(()=>null),document=pack?.skins?.[ref.assetId]
      if(!document)return base
      const asset=pack.manifest.assets.find(row=>row.kind==='skins' && row.id===ref.assetId),hash=pack.manifest.bundles[asset.bundleKey].contentHash
      return {document,ref,bundleKey:asset.bundleKey,entry:asset.entry,resource:{resource:true,kind:'bundle',ref,revision:pack.revision,hash,bundleKey:asset.bundleKey,identity:`${ref.packId}:skins:${ref.assetId}:${hash}`}}
    },
    resolveOptionConfig:async(manifest,f)=>resolveBoundConfig(manifest,f.choices.global,f.choices.card,{sources:modConfigHost.sources,context:await modConfigHost.context({cardId:f.cardId,sessionId:f.sessionId}),manifests:f.manifests,globalValues:f.choices.global.config,cardValues:f.choices.card.config,skin:f.skin?.document?.mods?.[manifest.id],assetAvailable:key=>Object.hasOwn(f.skin?.document?.assets || {},key)}),
    onChange:()=>{modService?.invalidate();assetRuntime.invalidate()}})
  await containStage('安装内置 mod', () => managedModManagement.installBuiltins())
  const coreModCommands=[...directorCommands.definitions.map(row=>({op:row.name})),
    ...new Set([...directorCommands.definitions.map(row=>row.name.split('.')[0]),'perform'])].map(row=>typeof row==='string'?{dsl:{verb:row}}:row)
  let modConfigHost
  const workbenchAuthority=core.workbenchAuthority
  modService=createBuiltinModService({workbenchAuthority,management:managedModManagement,readCard:readModCard,
    config:{values:(...args)=>modConfigHost.values(...args),
      managedRequest:async chat=>managedModManagement.request(chat,{sources:modConfigHost.sources,context:await modConfigHost.context({sessionId:chat.sessionId})}),
      // the phone reads which layer supplied a value and that layer's uploaded files.
      resolved:(...args)=>modConfigHost.resolved(...args),readFile:(...args)=>modConfigHost.readFile(...args)},
    coreCommands:coreModCommands,
    stage:createModStagePort({readChat:readStageChat,readTurn:(sessionId,turn)=>readRoundView(sessionId,turn),readSource:(sessionId,turn)=>readStageChat.view(sessionId,{turn,sourceOnly:true}),updateChat:rawUpdateChat,readCard:readModCard,publish:event=>sessionSignals.publish(event.sessionId,event)}),
    onLog:event=>event.kind==='mod-delivery'?ctx.logger.debug('%s',JSON.stringify(event)):console.info('dsh-tavern:',JSON.stringify(event)),onChange:()=>assetRuntime.invalidate(),onError:error=>ctx.logger.warn('MOD_CALLBACK_FAILED %s',JSON.stringify({code:error?.code || 'MOD_RUNTIME_FAILED',message:error?.message,stack:error?.stack})),variables:{
      // Mod admission needs operation facts and message coordinates, not rollback checkpoints.
      index:sessionId=>readStageChat.view(sessionId,{configOnly:true}),
      readWindow:chatPersistence.readWindow,readRevision:chatPersistence.readRevision,timeline:storyTimeline,patch:patchChat,
      execute:input=>tavernScriptHostAdapter.editMvuVariables(input),availability:sessionId=>tavernScriptDispatch.status(sessionId),
    }})
  ctx.effect(()=>()=>modService.dispose())
  ctx.provide('tavernManagedModules', Object.freeze({
    apiVersion:managedModManagement.modHost.apiVersion,
    register(owner,manifest,implementation) {
      if(!cardsActive())throw Object.assign(new Error('Managed module host unavailable'),{code:'MOD_UNAVAILABLE'})
      return managedModManagement.modHost.register(owner,manifest,implementation)
    },
    async enabled(input) {
      if(!cardsActive())return false
      const enabled=await managedModManagement.enabled(input)
      return cardsActive() && enabled
    }
  }))
  ctx.effect(() => core.modelSlots.register('dsh-tavern-stage-mods', { async rows(context) {
    if (!context?.sessionId) return modService.modelSlots()
    if (!context.cardPath) return []
    const { manifests, resolution } = await managedModManagement.selection(context.cardPath, { sessionId: context.sessionId })
    return modelSlotRows(manifests, resolution.enabled)
  } }), 'dsh-tavern: mod model slots')
  const configCards=async()=>Promise.all((await fileResources.list('card')).map(async path=>({path,workspace:await readModCard(path)})))
  modConfigHost=createModConfigHost({library:core.hostLibrary,workbenchAuthority,store:({cardPacks})=>managedConfigStore({management:managedModManagement,readCard:readModCard,listCards:configCards,files:createModConfigFiles({root:dataRoot+'/mod-library/config',cardPacks})}),manifests:await modService.manifests(),managedManifests:(await managedModManagement.selection()).manifests,listCards:configCards,readCard:readModCard,
    getAssetLibrary:()=>ctx.get('assetLibrary'),getEngine:()=>({...assetEngineSettings.read(),assetRevision:assetRuntime.revision}),
    getGlobalEnabledPackIds:()=>ctx.get('assetPackSettings')?.read().values.globalEnabledPackIds || [],
    readSession:sessionId=>readStageChat.view(sessionId,{configOnly:true}),readWindow:chatPersistence.readWindow,readRevision:chatPersistence.readRevision,
    readStage:createModConfigStageReader({readChat:sessionId=>readStageChat.view(sessionId,{stateOnly:true}),readRevision:chatPersistence.readRevision}),
    resolveOptionValues:(modId,card,chat,values)=>managedModManagement.optionValues(modId,card,chat,values),
    async projectOptions(value,args,authority) {
      const answer=await managedModManagement.call('managedModOptions',{modId:args.modId,cardId:args.cardId,sessionId:args.sessionId},authority),mod=answer.mods[0]
      if(!mod)return value
      return {...value,skin:answer.skin?{name:answer.skin.document.label}:null,resolved:Object.fromEntries(Object.entries(value.resolved).map(([key,row])=>[key,{...row,...mod.options[key]}]))}
    },
    invalidate:()=>modService.invalidate()})
  ctx.effect(() => () => modConfigHost.dispose(), 'dsh-tavern: mod config registrations')
  ctx.inject(['assetLibrary'],child => {
    const owner=child.get('assetLibrary')
    child.effect(() => {modConfigHost.register(owner);return () => modConfigHost.unregister(owner)})
    void modService.installBuiltinAssets(owner).catch(error=>ctx.logger.warn('MOD_BUILTIN_ASSETS %s',error.message))
  })
  const musicGeneration = () => ctx.get('musicGeneration')
  // What each kind of 自动素材 may make for a card, one key a kind:
  // music = 自动 BGM (自动素材 › 自动 BGM, off by default; generating a missing BGM is billed) with a music service to make it;
  // backgrounds = 自动背景 (自动素材 › 自动背景, off by default; each picture is billed) with 配图's image channel ready.
  const automaticKinds = async cardPath => ({
    music:!!core.profileData && !!await musicGeneration()?.available() && !!await autoCast?.music(cardPath),
    backgrounds:!!autoBackground && !!await autoCast?.backgrounds(cardPath) && await autoBackground.ready(),
  })
  // galgame stage director
  const stageDirector = createStageDirector({activeStageSkin:core.activeStageSkin,conditionHolds:core.variableConditionHolds,
    readChat:readStageChat,
    // What 自动素材 may make for this card (automaticKinds); what 自动背景 makes, the background settlement asks for
    // (auto-background-settlement.js), not the director.
    automaticAssets:async chat => ({actors:!!await autoCast?.handles(chat.cardPath), ...await automaticKinds(chat.cardPath)}),
    trace: requestPerformance,
    judge:engineJudge,mods:modService,
    itemsEnabled:chat=>core.cardStageSwitch(chat.cardPath,'items'),
    stateSource:(chat,raw)=>modConfigHost.stateSource(chat,raw),
    log:event => console.info('dsh-tavern:',JSON.stringify(event)),
    publish:event => {
      sessionSignals.publish(event.sessionId,event)
      void coordinationEvents?.publish(event.sessionId) // refresh the existing stop action.
    },
    assets:assetRuntime,
    readChanges:(id,revision) => chatJournalStore.readChangedIndices(id,revision),
    // Full earlier records of a chain-only turn view, pinned to the revision the view was read at.
    readRecords:(chat,indices) => stageReads.readRecords(chat.id,indices,{revision:chat._storageRevision}),
    // The director writes beside the game's other work: whole-save updates for its record and
    // failure, a one-message patch for checkpoints and its running mark.
    readTaskChat: chatId => readChat(chatId),
    updateChat: (id, mutate) => rawUpdateChat(id, mutate, {source:'stage-director'}),
    writeMessage: (chatId, index, mutate) => updateChatMessage(chatId, index, mutate, {source:'stage-director.checkpoint'}),
    resetTask: (chat, turn, {regenerate, imageReplay}) => updateChat(chat.id, current => {
      const message = current.messages?.find(item => item.role === 'assistant' && Number(item.turn || (item.greeting ? 1 : 0)) === turn)
      if (message) {
        message.stageDirectionGeneration = (message.stageDirectionGeneration || 0) + 1
        delete message.stageDirectionAssetPacksDraft
        if (imageReplay) message.stageDirectionAssetPacksDraft = {imageReplay}
        delete message.stageDirectionAssetPacksFailure
        if (regenerate) delete message.stageDirectionAssetPacks
      }
      return current
    }, {source:'stage-director.retry'}),
    // 舞台模式 › 导演模型 「跟随前台」 (the default) — the conversation's chat model.
    foreground: chat => modelSelection(chat && chat.sessionId),
    selection: chat => resolveSlot('dsh.stage','director',chat?.sessionId),
    judgeConfig: engineJudge.config,
    modelInfo: async selection => {
      const info = await ctx.llm.resolveModelInfo(selection.provider, selection.model)
      const output = info.defaultMaxTokens
      return { ...(info.context ? {context:info.context} : {}), ...(output !== undefined ? {defaultMaxTokens:output} : {}) }
    }, runAgent: input => backgroundAgentRunner.run(input),
    // One round's streaming windows continue one director conversation.
    openConversation: () => backgroundAgentRunner.conversation(),
    bodyForTurn: async (chat, target, options = {}) => (await roundProjection(chat, target.turn, options.persisted === true)).body
  })
  ctx.effect(() => () => stageDirector.dispose(), 'dsh-tavern: dispose stage director')
  // A stopped turn takes its director with it; deployment waits while a director runs.
  ctx.effect(() => storyEvents.on('turn-interrupted', '停止舞台导演', ({sessionId, turn}) => {
    stageDirector.cancel({sessionId}, turn)
    backgroundAgentRunner.cancel(sessionId, {task:'stage-director'})
  }), 'dsh-tavern: stop the director with its turn')
  ctx.effect(() => {
    const work = () => ({director:{busy:stageDirector.pendingCount() > 0}})
    deploymentWork.push(work)
    return () => {const index = deploymentWork.indexOf(work);if (index >= 0) deploymentWork.splice(index,1)}
  }, 'dsh-tavern: director deployment activity')
  // The work reported to deployment, for local plugins (the GPU schedule reads live calls).
  ctx.provide('tavernDeploymentActivity', Object.freeze({read:() => deploymentWork.map(read => structuredClone(read()))}))
  // The director brings its own model, never searches the web, and reads the context frozen for it, never the card's.
  ctx.effect(() => {
    const policy = {ownModel:true, webSearch:false, cardContext:false, frozenContext:frozenStageBackground}
    const previous = backgroundTaskPolicies.get('stage-director')
    backgroundTaskPolicies.set('stage-director', policy)
    return () => {
      if (backgroundTaskPolicies.get('stage-director') !== policy) return
      if (previous === undefined) backgroundTaskPolicies.delete('stage-director')
      else backgroundTaskPolicies.set('stage-director', previous)
    }
  }, 'dsh-tavern: director task policy')
  // 配音补译: voice text for unrecalled foreign-voice lines, stored with the round (voice-backfill.js).
  const voiceBackfill = createVoiceBackfill({workflow:core.workflow, chatHeaderForSession:core.chatHeaderForSession, dialogueBubbles:core.dialogueBubbles, chatForSession,
    bodyForTurn:async (chat, turn) => (await roundProjection(chat, turn, true))?.body,
    voiceBackfillLines:core.voiceBackfillLines, voiceBackfillKept:core.voiceBackfillKept,
    writeMessage:(chatId, index, mutate) => updateChatMessage(chatId, index, mutate, {source:'voice-backfill'}),
    runAgent:input => backgroundAgentRunner.run(input), selection:sessionId => modelSelection(sessionId), blocked:chat => core.backgroundBlocked(chat)})
  ctx.effect(() => () => voiceBackfill.dispose(), 'dsh-tavern: voice backfill')
  // A reply's stage items follow its variable settlement, inside the settlement's own commit.
  const finalizeItems = (chat, messageId) => {if (chat.messages[messageId]?.stageDirectionAssetPacks?.binding?.items) finalizeStageItems(chat, messageId)}
  ctx.effect(() => core.settlementParticipants.register('dsh-tavern-stage', {
    capture:(snapshot, target) => draft => {if (target) finalizeItems(draft, target.messageId)},
    // Parallel image planning waits for these writes, so turn-settled would be too late.
    toolsFinished(snapshot, signal, options) {
      const turn = Number(snapshot.messages.findLast(row => row?.role === 'assistant')?.turn)
      if (turn && snapshot.cardPath) return autoCast?.settled(snapshot.cardPath, snapshot, turn, signal, options)
    },
    closed:finalizeItems,
    retrying:message => {if (message.stageItems) invalidateStageItems(message)}
  }), 'dsh-tavern: stage settlement participant')
  // The CG gallery (createStageServices) registers its own card-removal observer (presentationObservers.cardRemoved).
  const stageWorkflow = createStageWorkflow({workflow:core.workflow, chatHeaderForSession:core.chatHeaderForSession,
    dialogueBubbles:core.dialogueBubbles,chatForSession,chatPersistence,stageDirector})
  ctx.effect(() => () => stageWorkflow.dispose(), 'dsh-tavern: stage workflow')
  // 自动选角's global layer (asset-engine.js createAutoCastSettings); a card's layer is in its stage extension. Its runtime needs the image
  // plugin's channel, so it is built with the requests (below); a round counts once its automatic figures are written.
  const autoCastSettings = createAutoCastSettings(ctx, core.settingsOwner, {section:AUTO_CAST_SECTION, defaults:AUTO_CAST_DEFAULTS, validateLayer:validateAutoCastLayer})
  let autoCast = null
  // 自动背景 (auto-background-library.js): {request, ready}, made with the request deps like 自动选角.
  let autoBackground = null
  const roundBody = async (chat,turn) => (await roundProjection(chat, turn, true))?.body
  ctx.effect(() => registerAutoFigureObserver({storyEvents, chatHeaderForSession:core.chatHeaderForSession,
    dialogueBubbles:core.dialogueBubbles, readStageChat, getLibrary:() => ctx.get('assetLibrary'),
    bodyForTurn:roundBody,
    deferred:async chat => !!autoCast && await autoCast.handles(chat.cardPath),
    async afterRound(chat) {
      const message = autoCast && chat.messages?.findLast(row => row.role === 'assistant')
      if (!message || message.greeting) return
      const body = await roundBody(chat, Number(message.turn))
      if (body?.paragraphs) await autoCast.round(chat.cardPath, body, chat)
    },
    onError:error => ctx.logger.warn('AUTO_FIGURE_FAILED %s',error.message)
  }), 'dsh-tavern: automatic figure writer')
  ctx.effect(() => core.presentationObservers.register('dsh-tavern-stage', createStageStoryObserver({
    settlementQueued:stageWorkflow.settlementQueued, modService, stageDirector, chatPersistence, readStageChat,
    chatHeaderForSession:core.chatHeaderForSession, dialogueBubbles:core.dialogueBubbles,
    readReplyPrefix:core.readReplyPrefix, activeRoundBodies:core.activeRoundBodies,
    readTavernSettings:core.readTavernSettings,
    streamed:(chat, body, turn, isCurrent) => autoCast?.streamed(chat.cardPath, body, chat, turn, isCurrent)
  })), 'dsh-tavern: stage story observations')
  // Keep the opening hook independent of the shared story observer's commit/stream hooks.
  ctx.effect(() => core.presentationObservers.register('dsh-tavern-stage-opening', {
    async presenting(chat) {
      const latest = chat.messages?.findLast(message => message.role === 'assistant')
      if (!latest?.greeting || !['story','script'].includes(chat.mode)) return
      await stageDirector.get(chat, Number(latest.turn || 1), await core.dialogueBubbles.read(chat.cardPath))
      // 自动选角: the opening counts at once (every level), apart from the opening's director; its new speakers are lent a look
      // and cast at the first settlement.
      if (autoCast) void (async () => {
        const body = await roundBody(chat, Number(latest.turn || 1))
        if (body?.paragraphs) await autoCast.round(chat.cardPath, body, chat)
      })().catch(error => ctx.logger.warn('AUTO_CAST_FAILED %s', error.message))
    }
  }), 'dsh-tavern: stage opening observations')
  return {modService, managedModManagement, modConfigHost, stageDirector,
    presentationObservers:core.presentationObservers,
    requests(deps, registry) {
      // The mods' stage services build their requests from these bindings (stage-extensions.js bind) and report their
      // in-flight work to deployment; hostLibrary is the core helpers a mod may use (lib/mod-library.js).
      deps.stageExtensions.bind(registry, Object.create(deps, {hostLibrary:{value:core.hostLibrary}, readModCard:{value:readModCard}, resolveSlot:{value:resolveSlot},
        managedModManagement:{value:managedModManagement}, modConfigHost:{value:modConfigHost}, stageDirector:{value:stageDirector}}))
      ctx.effect(() => {
        const works = deps.stageExtensions.works()
        deploymentWork.push(...works)
        return () => {for (const work of works) {const index = deploymentWork.indexOf(work);if (index >= 0) deploymentWork.splice(index,1)}}
      }, 'dsh-tavern: stage extension deployment activity')
      // Clip export replays a chat's rounds in an isolated page; its recorded reads go back through these requests and the
      // mods' stage services (a history timer, the phone's directory).
      const clipExport = createStageClipExport({ctx, deps, stageDirector, modService, deploymentWork,
        cardStageSwitch:core.cardStageSwitch, dialogueBubbles:core.dialogueBubbles, assetEngineSettings:core.assetEngineSettings, live2dFiles:deps.live2dFiles,
        call:(method, args, authority) => deps.stageExtensions.handles(method) ? deps.stageExtensions.call(method, args, authority) : requests.call(method, args, authority)})
      // 场景生图 pictures become the card's CG entries and 回想 unlocks (scene-cg.js) as each one finishes.
      const sceneCg = createSceneCg({library:() => ctx.get('assetLibrary'), attachments:() => ctx.get('attachments'), chatForSession:deps.chatForSession,
        cardAssetBindings:deps.cardAssetBindings, resolveCard:cardStorage.resolve, cgGallery:deps.cgGallery, removePicture:deps.removePluginPicture})
      ctx.effect(() => deps.pluginApi.onPictureReady(event => sceneCg.sync(event)), 'dsh-tavern: scene CG sync')
      // A game declaring director: true has its nodes directed by this director (plugin-game-mode.js).
      ctx.effect(() => deps.pluginApi.gameModes.director({run:stageWorkflow.directGameNode, view:gameNodeStage}), 'dsh-tavern: game node director')
      // 自动选角 (auto-cast.js): draws on the image plugin's channel through the asset pictures' entry (four in flight at most)
      // and lands while no director runs. In effect per card: effectiveAutoCast (needs 对话气泡). It never holds a deployment: its
      // record survives a restart and resume() continues it.
      const castSettings = async cardPath => {
        const raw = (await deps.readCardWorkspace(cardPath))?.raw, extension = raw && hasCardAssetBindings(raw) ? readCardAssetExtension(raw) : null
        return effectiveAutoCast(extension, autoCastSettings.read().values, effectiveCardStage(extension, core.assetEngineSettings.read().values).dialogue)
      }
      // Whether each part's service is set up, for 自动素材's page (「⚠ 未配置…服务」 on its row): 配图's image channel (自动立绘,
      // 自动 CG, 自动背景), a voice service other than the browser's own (a key filled in), a music service.
      const autoCastServices = async () => {
        const [image, voices] = await Promise.all([deps.pluginApi.imageProviders()[0]?.status(), getTts()?.listVoiceServices()])
        const music = await musicGeneration()?.available()
        return {
          sprites:image?.ready === true,
          cg:image?.ready === true,
          voices:!!voices?.services.some(row => row.kind !== 'browser' && row.state !== 'needs-key'),
          music:music === true,
          backgrounds:image?.ready === true,
        }
      }
      // 自动背景 draws on 配图's channel through the asset pictures' entry, like 自动选角.
      const imageReady = async () => (await deps.pluginApi.imageProviders()[0]?.status())?.ready === true
      autoBackground = {ready:imageReady, request:createAutomaticBackground({library:() => ctx.get('assetLibrary'), store:deps.profileData,
        images:{prompt:input => deps.assetGeneration.autoPrompt(input), generate:input => deps.assetGeneration.image(input), finish:data => deps.assetGeneration.autoBackground(data)},
        warn:message => ctx.logger.warn('AUTO_BACKGROUND_FAILED %s', message)})}
      ctx.effect(() => () => {autoBackground = null}, 'dsh-tavern: auto background')
      // 自动素材 in the background settlement, a part a kind (auto-asset-settlement.js registers them one by one): what the card
      // already has comes from its stage catalogue and records.
      const settlementCard = async gameId => (await core.chatHeaderForSession(gameId, ['cardPath']))?.cardPath
      const settlementKind = kind => async gameId => { const cardPath = await settlementCard(gameId); return cardPath ? (await automaticKinds(cardPath))[kind] : false }
      const settlementStage = async gameId => {
        const chat = await chatForSession(gameId), assets = await assetRuntime.snapshot(chat.cardPath)
        const {state, records} = settledStage(chat, openingStateOf(assets))
        return {chat, records, state, level:(await castSettings(chat.cardPath)).level, catalogue:assets && assetPackDirectorCatalogue({...assets, units:[], baseline:state, activeStageSkin:core.activeStageSkin})}
      }
      ctx.effect(() => registerSettlementPart(ctx.get('tavern'), {name:'auto-background', ...createBackgroundSettlement({
        on:settlementKind('backgrounds'),
        async view(gameId) {
          const {chat, state, level, catalogue} = await settlementStage(gameId)
          return {cardPath:chat.cardPath, level, backgrounds:catalogue ? usableRows(catalogue, 'backgrounds') : [], scene:state?.scene?.background ?? null}
        },
        background:input => autoBackground.request(input),
      })}), 'dsh-tavern: auto background in the background settlement')
      const assetLibrary = () => ctx.get('assetLibrary')
      ctx.effect(() => ctx.get('tavern').settlementTask(createMusicSettlement({
        request:createAutomaticMusic({library:assetLibrary, generation:musicGeneration, store:deps.profileData,
          warn:message => ctx.logger.warn('AUTO_MUSIC_FAILED %s', message)}),
        async view(gameId) {
          const library = assetLibrary()
          if (!library) return null
          const head = await core.chatHeaderForSession(gameId, ['mode', 'cardPath', 'contextCompaction.operation.status'])
          if (!head?.cardPath || !['story','script'].includes(head.mode) || core.backgroundBlocked(head)) return null
          const {cardPath} = head
          if (!(await castSettings(cardPath)).music || !await musicGeneration()?.available()) return null
          // What the stage shows after the round and the recent music starts, read as 自动背景 reads its stage.
          const {chat, records, state, level, catalogue} = await settlementStage(gameId)
          if (chat.cardPath !== cardPath || !catalogue) return null
          const automaticPack = await library.cardAutomaticPack({path:cardPath, create:false})
          return {cardPath, level, automaticPackId:automaticPack?.packId,
            music:usableRows(catalogue, 'music'), current:state?.music ?? null, usage:recentMusicStarts(records)}
        },
      })), 'dsh-tavern: automatic music after settlement')
      const autoCastLibrary = createAutoCastLibrary({getLibrary:assetLibrary, getReading:() => ctx.get('tts')?.reading?.() ?? null})
      autoCast = createAutoCast({store:deps.profileData, settings:castSettings,
        library:autoCastLibrary,

        images:{prompt:input => deps.assetGeneration.autoPrompt(input), generate:input => deps.assetGeneration.image(input), check:(data, kind) => deps.assetGeneration.autoCheck(data, kind),
          status:async () => (await deps.pluginApi.imageProviders()[0]?.status()) || null},
        // a speaker cast in a later settlement counts the rounds they spoke in while waiting
        bodyOf:roundBody, readCurrent:readStageChat,
        onError:error => ctx.logger.warn('AUTO_CAST_FAILED %s', error.message)})
      ctx.effect(() => () => {autoCast?.dispose(); autoCast = null}, 'dsh-tavern: auto cast')
      // 自动选角's casting is the background settlement's (auto-cast-assistant.js), beside 自动背景: a turn with new
      // speakers settles for them; once it is settled, whoever it left is created by name (auto-cast.js settled).
      ctx.effect(() => {
        const settlement = createCastingSettlement({
          async on(gameId) {
            const cardPath = autoCast && (await core.chatHeaderForSession(gameId, ['cardPath']))?.cardPath
            if (!cardPath || !await autoCast.handles(cardPath)) return null
            const settings = await castSettings(cardPath), voices = settings?.voices === true
            if (voices) void getTts()?.warmCastVoices?.(settings.voiceScope).catch(() => {})
            return {voices}
          },
          async context(gameId, turn) {
            const run = core.settlementToolContext()
            if (!run || run.snapshot.sessionId !== gameId || !run.snapshot.cardPath || run.signal?.aborted) return null
            const {snapshot, signal} = run
            const waiting = await autoCast?.waiting(snapshot.cardPath, snapshot, turn, signal)
            if (!waiting || core.settlementToolContext() !== run) return null
            const {chat} = waiting, settings = await castSettings(chat.cardPath)
            return {chat, signal, voices:settings?.voices === true, voiceScope:settings?.voiceScope, voiceFrom:autoCastLevelParams(settings?.level).voiceFrom, speakers:waiting.speakers, rows:waiting.cast.rows, voiceKeys:waiting.cast.voiceKeys,
              async quotable() { const body = await roundBody(chat, turn); return [...cardLorePieces(waiting.cast.raw, chat).map(piece => piece.text), ...(body?.paragraphs ? [roundStory(chat, body)] : [])] }}
          },
          decide:(_gameId, _turn, name, decided, {chat, signal}) => autoCast && core.settlementToolContext()
            ? autoCast.decide(chat.cardPath, chat, name, decided, signal) : '本次选角已停止',
          searchVoices:profile => getTts()?.searchCastVoices?.(profile),
          search:query => autoCastLibrary.search(query),
          libraryVoices:language => autoCastLibrary.libraryVoices(language),
        })
        return registerSettlementPart(ctx.get('tavern'), {name:'auto-cast', ...settlement})
      }, 'dsh-tavern: auto cast in the background settlement')
      // After a restart the queue continues once the asset library is there: at setup it may not be yet (it is its own plugin),
      // and a queue started without it stops at once and waits for the next round.
      ctx.inject(['assetLibrary'], child => child.effect(() => { void autoCast?.resume().catch(error => ctx.logger.warn('AUTO_CAST_FAILED %s', error.message)); return () => {} }, 'dsh-tavern: auto cast resume'))
      // 场景生图's gates (tavern.beforeImagePlan / beforeImageGenerate) wait for 自动素材: a settled turn's new people are
      // written before its pictures are planned, and a person's 人设图 is their record's 参考图 before a picture of them is drawn.
      const castCard = async gameId => autoCast && (await core.chatHeaderForSession(gameId, ['cardPath']))?.cardPath
      ctx.effect(() => deps.pluginApi.imageGates({
        async beforePlan({gameId, turn, signal}) { const cardPath = await castCard(gameId); if (cardPath) await autoCast.awaitCast(cardPath, gameId, turn, signal) },
        async awaitReferences({gameId, figures, signal}) { const cardPath = await castCard(gameId); return cardPath ? autoCast.awaitSettei(cardPath, figures, signal) : {unavailable:[]} },
        // Dress each picture at its anchor paragraph, using the recorded stage, running preview or carried baseline.
        async wearing({gameId, turn, anchor, para}) {
          const chat = await deps.chatForSession(gameId)
          if (!chat || chat.mode === 'card') return []
          return stageImageOutfits(await stageDirector.get(chat, turn, null, {readOnly:true}), anchor, para)
        }
      }), 'dsh-tavern: CG waits for 自动素材, dressed as the stage')
      const requests = createStageRequests(Object.create(deps, {sceneCg:{value:sceneCg}}), {managedModManagement,modConfigHost,modService,clipExport,autoCastSettings,
        autoCastStatus:async path => ({...(path && autoCast ? await autoCast.status(path) : {}), services:await autoCastServices()})})
      ctx.effect(() => () => requests.dispose(), 'dsh-tavern: close stage requests')
      ctx.effect(() => registry.register('dsh-tavern-stage', requests), 'dsh-tavern: stage request routes')
      return requests
    }
  }
}

// 舞台的素材与判断：素材引擎设置、概率判断、导演探针、人物语音、素材运行时。核心在很早就要用到它们
// （写卡时让素材运行时失效、模型槽读判断模型），所以单独先建；只通过 `core` 里的几项读卡与解析模型槽。
// Relevance uses the global decision slot, not a second stage model selection.
export const STAGE_MODEL_MANIFESTS = [{id:'dsh.stage',name:'舞台',modelSlots:[
  {id:'director',label:'导演模型',purpose:'安排舞台演出',fallback:'foreground'}]}]

export function createStageAssets(core) {
  const {ctx, resolveSlot, readCardWorkspace, coordinationEvents, sessionSignals, assetEngineSettings} = core
  const figureRuntimes = createFigureRuntimes()
  ctx.effect(() => () => figureRuntimes.dispose())
  ctx.provide('figureRuntimes', figureRuntimes)
  figureRuntimes.register('spine', {
    files:{available:spineRuntimeAvailable,status:spineRuntimeStatus,import:importSpineRuntime},
    routes:{getSpineRuntimeStatus:(_args,_authority,_template,files) => files.status(),
      importSpineRuntime:(args,_authority,_template,files) => files.import(args)}
  })
  const stageExtensions = createStageExtensions()
  ctx.effect(() => () => stageExtensions.dispose())
  // A mod's own stage service (its stage contribution's hostExtension), under the mod id.
  for (const contribution of core.modStageContributions()) if (contribution.hostExtension) stageExtensions.register(contribution.modId, contribution.hostExtension)
  ctx.provide('stageExtensions', stageExtensions)
  // stage: the read helpers a mod's stage service folds and scopes its state with (core.stageReads plus the record fold).
  const stageModReads = Object.freeze({fold:foldAssetPackEntries,...core.stageReads})
  const getTts = () => ctx.get('tts')
  // A card's stage switch in effect (effectiveCardStage: the card's own setting over the global stageToggles), for the
  // readers that have a chat or card path, not a stage snapshot.
  async function cardStageSwitch(cardPath, key) {
    const raw = (await readCardWorkspace(cardPath))?.raw
    return effectiveCardStage(raw && hasCardAssetBindings(raw) ? cardAssetExtensionView(raw) : null, assetEngineSettings.read().values)[key] === true
  }
  // 对话气泡 and the card's skin: the core's (createCardStage), so bubbles work without the stage.
  const {cardStage} = core
  ctx.effect(() => core.modelSlots.register('dsh-tavern-stage',{
    async rows(context) {
      if (context?.sessionId && (!context.cardPath || !await cardStageSwitch(context.cardPath, 'stage'))) return []
      return modelSlotRows(STAGE_MODEL_MANIFESTS, ['dsh.stage'])
    }
  }), 'dsh-tavern: stage model slots')
  const getConfig = () => assetEngineSettings.read().values.judge
  const engineJudge = createEngineJudge({getConfig,
    prepareMedia:createJudgeMedia({cacheDir:core.dataRoot+'/cache',readSource:async ({packId,sha256}) => {
      const library = ctx.get('assetLibrary')
      const {revision} = await library.getPackSnapshot({packId,readOnly:true})
      return (await library.readMedia({packId,hash:sha256,expectedRevision:revision})).bytes
    }}),
    resolveConfig:async (stage = getConfig(), sessionId) => stageJudgeConfig(stage,await resolveSlot('dsh.core','stageDecision',sessionId)),
    credentials:() => ctx.get('credentials'),log:event => console.info('dsh-tavern:',JSON.stringify(event))})
  const judgeRpc = createJudgeRpc(assetEngineSettings,engineJudge,core.decisionSettings)
  const directorProbeRpc = createDirectorProbeRpc({store:createDirectorProbeStore(ctx, core.settingsOwner),
    stream:request => ctx.llm.stream(request),
    resolveSelection:async args => {
      return Object.hasOwn(args,'selection') ? args.selection : resolveSlot('dsh.stage','director',args.sessionId)
    }})
  const figureVoiceAuthoring = createFigureVoiceAuthoring({getLibrary:() => ctx.get('assetLibrary'),getTts})
  ctx.effect(() => assetEngineSettings.subscribe(() => figureVoiceAuthoring.invalidate()))
  ctx.effect(() => () => figureVoiceAuthoring.dispose())
  for (const name of ['assetLibrary','tts']) ctx.inject([name], child => child.effect(() => () => figureVoiceAuthoring.invalidate()))
  ctx.inject(['assetLibrary','tts'], child => child.effect(() => child.get('tts').registerUsageSource({owner:'dsh-tavern-stage',
    inspect:serviceId => countServiceUsers({library:child.get('assetLibrary'),tts:child.get('tts'),serviceId})})))
  const assetRuntime = createAssetRuntime({ctx, readWorkspace:readCardWorkspace, engineSettings:assetEngineSettings,
    onInvalidate:(_path, event) => {
      if (event.reason === 'configuration') sessionSignals?.publish('plugin:dsh-tavern-stage', { kind:'stage-settings', version:randomUUID() })
      void coordinationEvents?.publishAll()
    }})
  ctx.effect(() => () => assetRuntime.dispose())
  ctx.effect(() => core.presentationObservers.register('dsh-tavern-stage-assets',{cardChanged:path => assetRuntime.invalidate(path)}), 'dsh-tavern: asset card invalidation')
  return {figureRuntimes,stageExtensions,stageModReads,cardStage,dialogueBubbles:cardStage.bubbles,assetEngineSettings, cardStageSwitch, engineJudge, judgeRpc, directorProbeRpc, figureVoiceAuthoring, assetRuntime, getTts}
}

// 舞台上的小组件变量、CG 图鉴与舞台计时器：都只读导演的演出、经请求处理表被调用。
export function createStageServices(core) {
  const {ctx, profileData, sessionSignals, conversationRegistry, tavernScriptDispatch, tavernScriptHostAdapter, readSessionMap, chatForSession, readRoundView, chatPersistence, storyTimeline, patchChat, cardStorage, cardStage, assetRuntime, assetEngineSettings, cardStageSwitch, stageDirector, modService, managedModManagement} = core
  // only the trusted stage host selects a read point and installed widget.
  const readSessionIndex = async sessionId => {
    const chatId = (await readSessionMap())[sessionId]
    return chatId ? chatPersistence.readSessionState(chatId) : null
  }
  const widgetVariables = createWidgetVariableService({
    index: readSessionIndex,
    readWindow: chatPersistence.readWindow, timeline: storyTimeline, patch: patchChat,
    execute: input => tavernScriptHostAdapter.editMvuVariables(input),
    availability: sessionId => tavernScriptDispatch.status(sessionId),
    authorize: async input => {
      const chat = await chatForSession(input.sessionId)
      if (!chat || chat.mode === 'card' || !input.ref || input.ref.kind !== 'widgets') return null
      const revision = assetRuntime.revision, settings = assetEngineSettings.read()
      const current = () => assetRuntime.revision === revision && assetEngineSettings.read().revision === settings.revision
      const direction = await stageDirector.get(chat,input.turn,null,{readOnly:true,includePredecessor:true})
      if (!direction.token || JSON.stringify(direction.token) !== JSON.stringify(input.expectedDirectionToken)) return null
      const page = stageProjectionPage(direction,input.at,input.page)
      if (!page) return null
      const consumer = await assetRuntime.consumer(chat,input.origin)
      if (!consumer?.presentation.available()) return null
      const projection = await readStageProjection({expectedDirectionToken:input.expectedDirectionToken,at:input.at,page:input.page,
        performanceEnabled:await cardStageSwitch(chat.cardPath,'performance'),
        readDirection:async () => direction,readConsumer:async () => consumer,readSettings:() => assetEngineSettings.read(),revision:() => assetRuntime.revision})
      const matches = item => item.ref?.packId === input.ref.packId && item.ref?.kind === input.ref.kind && item.ref?.assetId === input.ref.assetId
      let widget = [...(projection.value?.widgets || []),...(projection.value?.performance?.executionDependencies || [])].find(matches)
      if (!widget) {
        const window = await readWidgetWindowProjection({widgetWindow:{ref:input.ref},turn:input.turn,at:input.at,page:input.page,
          expectedDirectionToken:input.expectedDirectionToken,readDirection:turn => stageDirector.get(chat,turn,null,{readOnly:true}),
          readTurns:async () => chat.messages.filter(row => row.role === 'assistant').map(row => Number(row.turn || (row.greeting ? 1 : 0))),
          readConsumer:async () => consumer,readSettings:() => settings,revision:() => revision,isCurrent:current})
        widget = window.widgets?.find(matches)
      }
      if (!current() || !widget || widget.definition.contentIdentity !== input.identity) return null
      return {chatId:chat.id,storageRevision:chat._storageRevision,declarations:widget.definition.document.variables || {},current,
        settings:{document:widget.definition.document,defaults:widget.definition.settingsDefaults,override:widget.definition.settingsOverride || {}},
        lastPage:direction.complete === true && page.index === direction.pageIndex.pages.length-1}
    }
  })
  ctx.effect(() => {
    const wake = sessionId => sessionSignals.publish(sessionId,{kind:'tavern-state',version:'widget-runtime:'+Date.now()})
    const ready = tavernScriptDispatch.subscribeReady(wake), settled = tavernScriptDispatch.subscribeSettled(wake)
    void conversationRegistry.list().then(rows => Promise.all(rows.map(row => widgetVariables.recover(row.sessionId))))
      .catch(error => console.warn('dsh-tavern: widget edit recovery failed:',error.message))
    return () => {ready();settled();widgetVariables.dispose()}
  })

  // The status panel reads the library card's declared paths and ledger sections, never the chat's frozen snapshot.
  const cardPages = createCardPagesService({readWorkspace:cardStorage.readWorkspace, chatForSession, index:readSessionIndex, cardPageOpening:core.cardPageOpening,
    packSnapshot:packId => ctx.get('assetLibrary')?.getPackSnapshot({packId}).catch(() => null)})
  // no gallery state is exported through cards or asset packs.
  const cgGallery = createCgGallery({profileData,cardStorage,resolveCard:cardStorage.resolve,chatForSession,assets:assetRuntime,
    readDirection:(chat,turn) => stageDirector.get(chat,Number(turn),null,{readOnly:true}),readSettings:() => assetEngineSettings.read()})
  ctx.inject(['assetLibrary'],child => child.effect(() => cgGallery.watch(child.get('assetLibrary'))))
  // A deleted card takes its gallery record with it.
  ctx.effect(() => core.presentationObservers.register('dsh-tavern-stage-cg',{cardRemoved:(_cardPath,cardId) => cardId && cgGallery.remove(cardId)}), 'dsh-tavern: CG gallery card removal')

  const extensions = core.stageExtensions.start({...core,widgetVariables,cgGallery,stage:core.stageModReads})
  return {widgetVariables, cardPages, cgGallery, ...extensions}
}
