import { defaultAssetEngineSettings } from '../../../lib/domain/asset-engine-settings.js'
import { syncPreparedCardBubbles } from './card-stage.js'
import { rawData } from '../../../lib/domain/card-preparation.js'
import { readCardAssetExtension,cardAssetRawOperations } from '../../../lib/domain/card-asset-bindings.js'
import { validateVariableSlots } from '../../../lib/domain/card-variable-bindings.js'
import { validateModCardBindings } from '../../../lib/domain/mods/card-bindings.js'
import { cardAssetWorkspaceRevision } from '../../../lib/card-asset-bindings.js'
import { check, cloneJson } from '../../dsh-presentation-protocol/src/asset-pack-json.js'

import {withoutPlayerChoices} from '../../../lib/domain/card-export-settings.js'
import {exportStageDeclaration} from '../../dsh-presentation-protocol/src/card-stage-export.js'
export {withoutPlayerChoices} from '../../../lib/domain/card-export-settings.js'

// Binding-only commits must not reopen every linked chat to synchronize an unchanged name.
export function createCardBundleWriter({readWorkspace,cardPreparation,publish,bumpCardProjectionRevision,syncCardName}) {
  return async (path,workspace,cover) => {
    const before = await readWorkspace(path)
    const name = cardPreparation.project(workspace).name
    await publish(path,workspace,cover)
    await bumpCardProjectionRevision(path)
    if (!before || cardPreparation.project(before).name !== name) await syncCardName(path,name)
  }
}

// No routes or arbitrary filesystem port. P6 supplies authorized resource identities,
// the existing card queue and the durable Card Preparation workspace writer.
export function createCardBundleAdapter({cardPreparation, authorizeTarget, readWorkspace, writeWorkspace, withCardLock, dependencies, readCover = async () => undefined, getEngine = defaultAssetEngineSettings}) {
  async function target(path) {
    const value = await authorizeTarget(path)
    check(value && typeof value.cardId === 'string', '$.path', 'Card target unavailable', 'NOT_FOUND')
    return value
  }
  const revision = workspace => workspace ? cardAssetWorkspaceRevision(workspace) : null
  function inspectRaw(raw) {
    // Validate through the same import boundary, including V2/V3 location and unknown raw preservation.
    const workspace = cardPreparation.create({kind:'import', payload:withoutPlayerChoices(cloneJson(raw))})
    validateModCardBindings(rawData(workspace.raw).extensions?.dsh_tavern?.modBindings)
    const extension = rawData(workspace.raw).extensions?.dsh_tavern?.assetBindings ? readCardAssetExtension(workspace.raw) : null
    return {raw:cloneJson(workspace.raw), boundPackIds:[...(extension?.assetBindings.boundPackIds || [])],modConfigPackId:extension?.modConfigPackId, name:rawData(workspace.raw).name || 'Card'}
  }
  async function state(path, record) {
    const current = revision(await readWorkspace(path))
    if (current === record.afterRevision) return 'after'
    if (current === record.beforeRevision) return 'before'
    return 'unknown'
  }
  return Object.freeze({
    inspectRaw,
    // the card as an export carries it: the stage declaration only (card-stage-export.js).
    exportRaw(raw) {
      const value = inspectRaw(raw).raw
      exportStageDeclaration(rawData(value).extensions?.dsh_tavern)
      return value
    },
    remapRaw(raw, mappings) {
      const value = inspectRaw(raw).raw, ext = rawData(value).extensions?.dsh_tavern
      if (!ext?.assetBindings) return value
      const mappingById = new Map()
      // Keep the first match, as the original mapping lookup did.
      for (const mapping of mappings) if (!mappingById.has(mapping.from)) mappingById.set(mapping.from, mapping)
      ext.assetBindings.boundPackIds = ext.assetBindings.boundPackIds.map(id => mappingById.get(id)?.packId || id)
      if(ext.modConfigPackId)ext.modConfigPackId=mappingById.get(ext.modConfigPackId)?.packId || ext.modConfigPackId
      // only opening references need figure remapping; cards have no cast.
      const refs = [ext.openings?.lead,...Object.values(ext.openings?.scenes || {}).flatMap(scene=>scene.cast.map(row=>row.figure))].filter(Boolean)
      for (const ref of refs) {
        const mapping = mappingById.get(ref.packId)
        if (mapping) {ref.packId=mapping.packId;ref.figureId=mapping.figures[ref.figureId] || ref.figureId}
      }
      for (const row of ext.variableBindings?.entries || []) {
        const mapping = mappingById.get(row.target.ref?.packId)
        if (mapping) row.target.ref.packId = mapping.packId
      }
      for (const key of ['defaultSkin', 'defaultEntrance']) if (ext.stage?.[key]?.packId) {
        const ref=ext.stage[key], mapping=mappingById.get(ref.packId);
        if(mapping)ref.packId=mapping.packId;
      }
      for (const scene of Object.values(ext.openings?.scenes || {})) for (const key of ['background','music']) {
        const mapping = scene[key] && mappingById.get(scene[key].packId)
        if (mapping) scene[key] = {...scene[key], packId:mapping.packId}
      }
      return inspectRaw(value).raw
    },
    // card export of a globally enabled pack binds it to the exported card (green lamp).
    bindRaw(raw, packIds) {
      const value = inspectRaw(raw).raw, ext = rawData(value).extensions?.dsh_tavern
      check(ext?.assetBindings, '$.card', 'Card has no stage settings', 'UNBOUND_PACK')
      check(Array.isArray(packIds), '$.packIds')
      const boundIds = new Set(ext.assetBindings.boundPackIds)
      ext.assetBindings.boundPackIds = [...ext.assetBindings.boundPackIds, ...packIds.filter(id => !boundIds.has(id))]
      return inspectRaw(value).raw
    },
    // a card export: the exported card stays bound to exactly those packs; a 玩法设置 pack (modConfigPackId) not among
    // them leaves it too. Its 「使用皮肤」 always goes with it: on an install without that skin's pack the card falls back
    // (cardStageSkin).
    retainRaw(raw, packIds) {
      const value = inspectRaw(raw).raw, ext = rawData(value).extensions?.dsh_tavern
      if (!ext?.assetBindings) return value
      const keep = new Set(packIds)
      ext.assetBindings.boundPackIds = ext.assetBindings.boundPackIds.filter(id => keep.has(id))
      if (ext.modConfigPackId && !keep.has(ext.modConfigPackId)) delete ext.modConfigPackId
      return inspectRaw(value).raw
    },
    async snapshot({path}) {
      const item = await target(path)
      return withCardLock(item.cardId, async () => {
        const workspace = await readWorkspace(path)
        return {path, cardId:item.cardId, cover:workspace ? await readCover(path) : undefined, revision:revision(workspace), raw:workspace ? cardPreparation.present({card:workspace,as:'raw'}) : null}
      })
    },
    // exceptPath: the one card whose own binding the caller swaps in its commit (withBoundPack replacePackIds).
    async requireUnboundPack({packId,exceptPath}) {
      const affected = await dependencies({packId})
      check(affected.available, '$.cards', 'Card bindings unavailable', 'ASSET_UNAVAILABLE')
      check(!affected.cards.some(card => card.path !== exceptPath), '$.cards', 'Source pack is still bound to a card', 'REVISION_CONFLICT')
    },
    // 删除素材包: every card bound to the pack (as its 玩法设置 pack too) loses it in the same operation that removes the
    // pack (`remove`), all or nothing. `expectedCards` ([{path, revision}], the cards the delete confirmation listed) must
    // still be exactly the cards using it, unchanged; otherwise nothing is written. Each card is written under its lock
    // after its revision is checked; when a later write or `remove` fails, the cards already written are put back.
    async withPackUnbound({packId, expectedCards}, remove) {
      const affected = await dependencies({packId})
      check(affected.available, '$.cards', '暂时读不到哪些卡在用这个素材包，没有删除，请稍后再试', 'ASSET_UNAVAILABLE')
      const listed = cards => JSON.stringify(cards.map(card => [card.path, card.revision]).sort())
      if (expectedCards !== undefined) check(listed(expectedCards) === listed(affected.cards), '$.cards', '用这个素材包的卡刚刚变了，没有删除，请重新确认', 'REVISION_CONFLICT')
      const items = []
      for (const card of affected.cards) items.push({...card, cardId:(await target(card.path)).cardId})
      // one fixed lock order, so two such operations never wait on each other
      items.sort((a, b) => a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0)
      const locked = index => index < items.length ? withCardLock(items[index].cardId, () => locked(index + 1)) : commit()
      async function commit() {
        const plans = []
        for (const card of items) {
          const before = await readWorkspace(card.path)
          check(before && revision(before) === card.revision, '$.cards', '卡「' + card.name + '」刚刚改过，没有删除，请重新确认', 'REVISION_CONFLICT')
          const ext = readCardAssetExtension(before.raw)
          const patch = {assetBindings:{boundPackIds:ext.assetBindings.boundPackIds.filter(id => id !== packId)}, ...(ext.modConfigPackId === packId ? {modConfigPackId:null} : {})}
          plans.push({path:card.path, before, after:cardPreparation.update({kind:'card', card:before, patch:{}, rawOperations:cardAssetRawOperations(before.raw, patch)}).card})
        }
        const written = []
        try {
          for (const plan of plans) { await writeWorkspace(plan.path, plan.after); written.push(plan) }
          return await remove()
        } catch (error) {
          const stuck = []
          for (const plan of written.reverse()) await writeWorkspace(plan.path, plan.before).catch(() => stuck.push(plan.path))
          if (stuck.length) error.message += '（另有 ' + stuck.length + ' 张卡已解除绑定、没能改回：' + stuck.join('、') + '）'
          throw error
        }
      }
      return locked(0)
    },
    // Existing bindings need the card fence, not a second commit proof.
    async withExistingBoundPack({path,expectedRevision,packId},publish) {
      const item = await target(path)
      return withCardLock(item.cardId,async () => {
        const before = await readWorkspace(path)
        check(before && revision(before) === expectedRevision,'$.expectedRevision','Card changed','REVISION_CONFLICT')
        const boundPackIds = readCardAssetExtension(before.raw)?.assetBindings?.boundPackIds || []
        check(boundPackIds.includes(packId),'$.packId','Pack is no longer bound','ASSET_UNAVAILABLE')
        return publish({cardId:item.cardId,revision:revision(before)})
      })
    },
    // replacePackIds leave the card in the same commit that binds packId (pack consolidation).
    async withBoundPack({path,expectedRevision,packId,replacePackIds = []},publish) {
      const item = await target(path)
      return withCardLock(item.cardId,async () => {
        const before = await readWorkspace(path)
        check(before && revision(before) === expectedRevision,'$.expectedRevision','卡片刚刚被改过，请重新载入后再试','REVISION_CONFLICT')
        const ext = readCardAssetExtension(before.raw)
        const boundPackIds = [...new Set([...(ext?.assetBindings?.boundPackIds || []).filter(id => !replacePackIds.includes(id)),packId])]
        const change = cardPreparation.update({kind:'card',card:before,patch:{},rawOperations:cardAssetRawOperations(before.raw,{assetBindings:{boundPackIds}})})
        const after = structuredClone(change.card)
        after.meta.updatedAt = Math.max(Date.now(),Number(before.meta.updatedAt || 0)+1)
        const record = {path,cardId:item.cardId,beforeRevision:revision(before),afterRevision:revision(after)}
        return publish({record,status:() => state(path,record),commit:() => writeWorkspace(path,after)})
      })
    },
    async withConfigPack({path,expectedRevision,packId},publish) {
      const item=await target(path)
      return withCardLock(item.cardId,async()=>{
        const before=await readWorkspace(path)
        check(revision(before)===expectedRevision,'$.expectedRevision','Card changed','REVISION_CONFLICT')
        const ext=readCardAssetExtension(before.raw),boundPackIds=[...new Set([...(ext?.assetBindings?.boundPackIds || []),packId])]
        const change=cardPreparation.update({kind:'card',card:before,patch:{},rawOperations:cardAssetRawOperations(before.raw,{assetBindings:{boundPackIds},modConfigPackId:packId})})
        const after=structuredClone(change.card)
        after.meta.updatedAt=Math.max(Date.now(),Number(before.meta.updatedAt || 0)+1)
        const record={path,cardId:item.cardId,beforeRevision:revision(before),afterRevision:revision(after)}
        return publish({record,status:()=>state(path,record),commit:()=>writeWorkspace(path,after)})
      })
    },
    async withPrepared({path, expectedRevision, raw, cover, packSnapshots = [], globalEnabledPackIds = [], disableWidgets = false}, publish) {
      const item = await target(path)
      return withCardLock(item.cardId, async () => {
        const before = await readWorkspace(path)
        check(revision(before) === expectedRevision, '$.expectedRevision', 'Card changed after preview', 'REVISION_CONFLICT')
        const checkedRaw = inspectRaw(raw).raw
        // rejecting third-party widgets is the normal card toggle, not a pack permission.
        if(disableWidgets) {
          const extension=rawData(checkedRaw).extensions?.dsh_tavern
          if(extension?.assetBindings) extension.stage={...extension.stage,widgets:false}
        }
        const variableBindings = rawData(checkedRaw).extensions?.dsh_tavern?.variableBindings
        if (variableBindings) validateVariableSlots({entries:variableBindings.entries.filter(row => !row.target.ref || packSnapshots.some(pack => pack.manifest.id === row.target.ref.packId))},packSnapshots)
        const imported = cardPreparation.create({kind:'import', payload:checkedRaw})
        imported.meta.id = item.cardId
        await syncPreparedCardBubbles(imported, path, getEngine(), packSnapshots, globalEnabledPackIds)
        // The commit proof must differ even for identical raw imported in the same clock tick.
        const previousStamp = before?.meta?.updatedAt
        imported.meta.updatedAt = Number.isSafeInteger(previousStamp) && previousStamp >= Date.now() ? previousStamp + 1 : Date.now()
        const record = {path, cardId:item.cardId, beforeRevision:revision(before), afterRevision:revision(imported)}
        check(record.beforeRevision !== record.afterRevision, '$.revision', 'Card commit proof did not advance', 'REVISION_CONFLICT')
        return publish({record, status:() => state(path, record), commit:() => writeWorkspace(path, imported, cover)})
      })
    },
    async recover(record) {
      check(record && typeof record.afterRevision === 'string', '$.record', 'Invalid card recovery record', 'RECOVERY_REQUIRED')
      // A rolled-back new-card transaction has no durable reservation to recover.
      if (record.beforeRevision === null && !await readWorkspace(record.path)) {
        return withCardLock(record.cardId, () => state(record.path, record))
      }
      const item = await target(record.path)
      check(item.cardId === record.cardId, '$.cardId', 'Card recovery identity changed', 'RECOVERY_REQUIRED')
      return withCardLock(item.cardId, () => state(record.path, record))
    }
  })
}
