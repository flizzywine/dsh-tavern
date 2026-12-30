import {createManagedModManager,MANAGED_MOD_METHODS} from '../../../lib/domain/mod-system-manager.js'
import {createManagedModCardOwner} from '../../../lib/domain/mod-system-choices.js'
import {createManagedModSettingsOwner} from '../../../lib/mod-system-settings.js'
import {firstPartyDistributions} from '../../../lib/mod-system-distributions.js'
import {modError,emptyCardMods} from '../../../lib/domain/mod-system-contract.js'
import {resolveMods,resolveConfig} from '../../../lib/domain/mod-system.js'
import {rawData} from '../../../lib/domain/card-preparation.js'
import {freezeForegroundModPrompts} from '../../../lib/domain/mod-system-prompts.js'
import {createManagedConfigAssetValidator,createManagedConfigAssetReader} from '../../../lib/domain/mod-system-config-assets.js'
import {createManagedModHost} from '../../../lib/domain/mod-system-host.js'
import {validateSkinModOptions} from '../../../lib/domain/mod-system-options.js'
import {modVersionMatches} from '../../../lib/domain/mod-system-semver.js'

export {MANAGED_MOD_METHODS}

// The authenticated application dispatch and the existing card/settings/plugin owners are the
// only entry points. This is management, not a second plugin loader or runtime registry.
export function createManagedModProduction({ctx,settingsOwner=ctx,cardPlugins,uploads,cardPreparation,listPaths,readWorkspace,writeWorkspace,withCardLock,validateReferences=createManagedConfigAssetValidator({getAssetLibrary:()=>ctx.get('assetLibrary')}),onChange,readSkin=async()=>null,readSession=async()=>null,resolveOptionConfig,distributions=firstPartyDistributions}) {
  let bundles
  const localDistributions=()=>bundles ||= distributions()
  const settings=createManagedModSettingsOwner(ctx,settingsOwner)
  const cards=createManagedModCardOwner({cardPreparation,listPaths,readWorkspace,writeWorkspace,withCardLock})
  // Retired: performance moved into core; danmaku was removed (#456). Their installed releases leave the catalogue and
  // the native loader at the next installBuiltins.
  const installations=cardPlugins.managed({retiredIds:['dsh.performance','dsh.danmaku'],distributions:localDistributions,cardRoots:async()=>(await cards.list()).map(row=>({cardId:row.cardId,revision:row.revision,mods:[...new Set([...Object.keys(row.value.mods),...Object.keys(row.value.config)])].sort()}))})
  const modHost=createManagedModHost()
  async function authorize() {
    const releases=await installations.readReleases()
    modHost.authorize(releases.filter(row=>row.active && row.installed && row.authorized).map(row=>row.manifest.id))
  }
  // Startup authorization starts when a consumer first awaits it (installBuiltins at stage start, the mod service),
  // never at construction: a failure there stays the stage's contained failure instead of an unhandled rejection that
  // takes the whole engine down with it.
  let initial
  const ready=()=>initial ||= authorize()
  let tail=Promise.resolve(),active=true
  async function contextFor({cardId,sessionId}={}) {
    if(sessionId) {
      const chat=await readSession(sessionId),workspace=chat && await readWorkspace(chat.cardPath)
      if(!workspace || cardId && workspace.meta.id!==cardId)throw modError('MOD_PERMISSION_DENIED','Session does not belong to this card')
      return {cardId:workspace.meta.id,cardPath:chat.cardPath,sessionId}
    }
    if(cardId) {
      const {path}=await cards.lookup(cardId)
      return {cardId,cardPath:path}
    }
    return {}
  }
  const skinFor=async args=>{const context=await contextFor(args);return readSkin(context.cardPath,context)}
  const manager=createManagedModManager({cards,settings,installations,uploads,validateReferences,readSkin:skinFor,resolveOptionConfig,
    async readOptionMedia(skin,keys) {
      if(!skin?.ref)return {}
      const owner=ctx.get('assetLibrary'),media={}
      for(const assetKey of new Set(keys)) {
        try {
          const {bytes,mime}=await owner.readSkinAsset({ref:skin.ref,assetKey,expectedRevision:skin.resource.revision})
          media[assetKey]='data:'+mime+';base64,'+Buffer.from(bytes).toString('base64')
        } catch(error) {if(!['ASSET_UNAVAILABLE','ENOENT'].includes(error.code))throw error}
      }
      return media
    },
    async onChange(action) {
      if(action==='switch' || action==='config') {
        const current=await installations.read()
        await installations.compareAndSwap({expectedRevision:current.revision,expectedValue:current.value,value:current.value})
      }
      await authorize()
      await onChange?.(action)
    },
    withLock(fn){const task=tail.then(fn);tail=task.catch(()=>{});return task},
    async authorize({args,authority}) {
      if(!active || typeof authority?.origin!=='string' || !authority.origin)return null
      if(args.cardId!==undefined) {
        if(typeof args.cardId!=='string' || !args.cardId)throw modError('MOD_INVALID','Choose a native card ID')
        await cards.list()
        await cards.read({cardId:args.cardId})
      }
      return authority.origin
    },
  })
  async function selection(cardPath,{sessionId}={}) {
    const global=settings.value(),workspace=cardPath?await readWorkspace(cardPath):null
    const card=workspace?rawData(workspace.raw).extensions?.dsh_tavern?.modSystem || emptyCardMods():emptyCardMods()
    const releases=(await installations.readReleases()).filter(row=>row.active && row.installed)
    const manifests=releases.map(row=>row.manifest),authorized=releases.filter(row=>row.authorized).map(row=>row.manifest.id)
    const skin=await readSkin(cardPath,{cardId:workspace?.meta.id,sessionId})
    return {global,card,data:workspace?rawData(workspace.raw):null,skin:skin?.document,manifests,resolution:resolveMods({manifests,authorized,global,card,skin:skin?.document})}
  }
  ctx.provide('tavernSkinOptions',{async normalize(mods,assets) {
    const manifests=(await installations.readReleases()).filter(row=>row.active && row.installed).map(row=>row.manifest)
    return validateSkinModOptions(mods,{manifests,assets}).mods
  }})
  ctx.effect(()=>()=>{active=false;manager.dispose();modHost.dispose()})
  return Object.freeze({cards,settings,installations,modHost,get ready(){return ready()},selection,skinFor,validateReferences,
    async optionValues(modId,workspace,chat,resolvedValues) {
      const context=await contextFor({cardId:workspace.meta.id,sessionId:chat?.sessionId})
      const state=await selection(context.cardPath,{sessionId:chat?.sessionId}),manifest=state.manifests.find(row=>row.id===modId)
      if(!manifest)return resolvedValues
      const card=rawData(workspace.raw).extensions?.dsh_tavern?.modSystem || emptyCardMods(),skin=await skinFor({cardId:workspace.meta.id,sessionId:chat?.sessionId})
      // The settings editor lists both layers together; only config keys are skin options.
      const config=Object.fromEntries(Object.entries(resolvedValues).filter(([key])=>!Object.hasOwn(manifest.preferences.schema.properties,key)))
      const {values,preferences}=resolveConfig(manifest,state.global,card,{resolvedValues:config,skin:state.resolution.enabled.includes(modId)?skin?.document?.mods?.[modId]:undefined,assetAvailable:key=>Object.hasOwn(skin?.document?.assets || {},key)})
      return {...values,...preferences}
    },
    assetReader:input=>createManagedConfigAssetReader({...input,getAssetLibrary:()=>ctx.get('assetLibrary')}),
    async request(chat,options) {
      const {global,card,skin}=await selection(chat.cardPath,{sessionId:chat.sessionId})
      return modHost.beginConfiguredRequest(modHost.beginSession(),{...options,choices:{global,card,skin}})
    },
    async enabled({modId,cardPath}) {return (await selection(cardPath)).resolution.enabled.includes(modId)},
    async foreground(chat,{previous,nativeSession,cardGoverns=()=>false}) {
      // Opening snapshots precede publication: only a persisted chat has session stage overrides.
      const sessionId=chat._storageRevision>0 ? chat.sessionId : undefined
      const state=await selection(chat.cardPath,{sessionId}),config=Object.fromEntries(state.manifests.filter(row=>state.resolution.enabled.includes(row.id) && row.prompts?.some(fragment=>fragment.model==='foreground')).map(row=>[row.id,resolveConfig(row,state.global,state.card,{skin:state.skin?.mods?.[row.id],assetAvailable:key=>Object.hasOwn(state.skin?.assets || {},key)})]))
      // A card that declares one of a mod's tools stands for that mod (the core's cardGoverns, lib/mod-tools.js): no prompts from its switch.
      return freezeForegroundModPrompts({previous,nativeSession,sessionId:chat.sessionId,manifests:state.manifests.filter(row=>!cardGoverns(row.id,state.data)),snapshot:{resolution:state.resolution,config}})
    },
    async installBuiltins() {
      const bundles=await localDistributions()
      function activateBuiltins(current) {
        const value=structuredClone(current)
        for(const bundle of bundles) {
          for(const row of value.releases.filter(row=>row.manifest.id===bundle.manifest.id)) {
            row.active=row.digest===bundle.sha256
            if(row.active)Object.assign(row,{installed:true,authorized:true,globalRoot:true})
          }
          // A rebuilt built-in stays current for cards locked to its version range.
          for(const lock of value.locks.filter(lock=>lock.modId===bundle.manifest.id && modVersionMatches(bundle.manifest.version,lock.range)))lock.digest=bundle.sha256
        }
        return value
      }
      // Read card locks only when installing, updating, or retiring a release.
      if(!await installations.releasesNeedUpdate(activateBuiltins))return ready()
      const current=await installations.read(),value=activateBuiltins(current.value)
      await installations.compareAndSwap({expectedRevision:current.revision,expectedValue:current.value,value})
      await authorize()
    },
    async call(method,args={},authority,{serverTemplate=false}={}) {
      if(serverTemplate || !active || !authority?.origin)throw modError('MOD_PERMISSION_DENIED','Authenticated application access is required')
      const context=args.sessionId?await contextFor(args):{}
      return manager.call(method,{...args,...(context.cardId?{cardId:context.cardId}:{})},authority)
    },
  })
}
