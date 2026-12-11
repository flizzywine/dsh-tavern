import { createAssetPackService } from './service.js'
import { createAssetPackSettings } from './native-settings.js'
import { installAssetSettingsMigration } from './settings-config.js'
export { Config } from './settings-config.js'
import { createCatalogueSettings } from '../pack-catalogue/settings.js'
import { createAssetPackTransport, registerAssetPackTransport } from './transport.js'
import { decodeMedia } from './media.js'
import { check } from '../asset-packs/common.js'
import { PACK_BUDGET } from './budget.js'

export const name = 'dsh-asset-library'
// The sole installed asset owner. Seeds are explicit input, never a runtime catalogue.
export function apply(ctx, config = {}) {
  installAssetSettingsMigration(ctx)
  const runningAgents = new Set()
  ctx.on('agent/status', ({agent,status}) => {
    if (status === 'running') runningAgents.add(agent)
    else runningAgents.delete(agent)
  }, {global:true})
  const settings = createAssetPackSettings(ctx)
  const catalogueSettings = createCatalogueSettings(ctx, config.officialCatalogueUrl)
  // Every CardBundleAdapter method the service calls (service.d.ts); a missing one fails as an uncoded TypeError.
  const cards = Object.fromEntries(['snapshot','inspectRaw','remapRaw','bindRaw','retainRaw','exportRaw','withPrepared','withConfigPack','withBoundPack','withExistingBoundPack','requireUnboundPack','withPackUnbound','recover'].map(method => [method, (...args) => {
    const adapter = ctx.get('tavernAssetCards')
    check(adapter?.apiVersion === 2 && typeof adapter[method] === 'function', '$.card', 'Card owner unavailable', 'RECOVERY_REQUIRED')
    return adapter[method](...args)
  }]))
  // Resolve lazily so host/plugin mount order cannot create a second media owner.
  const mediaStore = Object.fromEntries(['put','resolve','materialize'].map(method => [method, (...args) => {
    const owner = ctx.get('tavernMediaStore')
    check(owner, '$.mediaStore', 'Media owner unavailable', 'RECOVERY_REQUIRED')
    return owner[method](...args)
  }]))
  Object.defineProperty(mediaStore, 'putSpooled', { get: () => ctx.get('tavernMediaStore')?.putSpooled })
  // figureImageExtras: a pack leaving the library (export, copy) takes its figures' 配图 外貌 from the host (figure-image-extras.js),
  // figureImageMedia: and the bytes of a 参考图 it names that the pack does not hold;
  // adoptFigureImageLooks: an update the user confirmed with 「用导入的外貌」 for some figures tells the host before it is written.
  // figureRecords: the host keeps a figure's name, 触发词 and outfit names in its 配图 人物库 record (storage.js, figure-records.js; ADR 0011);
  // without the host every figure is stored whole.
  const figureExportOptions = {
    figureImageExtras: input => ctx.get('tavernFigureImageExtras')?.forFigures(input),
    figureImageMedia: input => ctx.get('tavernFigureImageExtras').media(input),
    figureRecords: {
      read: async input => (await ctx.get('tavernFigureRecords')?.read(input)) ?? null,
      write: async input => { const owner = ctx.get('tavernFigureRecords'); return owner ? owner.write(input) : input.figure },
      release: async input => { await ctx.get('tavernFigureRecords')?.release(input) },
      move: async input => { await ctx.get('tavernFigureRecords')?.move(input) },
      report: error => ctx.logger.warn('素材包已保存，人物资料仍保留在包内：' + error.message),
    },
  }
  const transport = createAssetPackTransport({...config, mediaStore, ...figureExportOptions,
    onStorageError:error => ctx.logger.warn('[asset-library] 素材文件操作失败：' + error.message), adoptFigureImageLooks:input => ctx.get('tavernFigureImageExtras')?.adopt(input), normalizeSkinMods:async(mods,assets) => (await ctx.get('tavernSkinOptions')?.normalize(mods,assets)) || {}, thumbnails:{isBusy:() => runningAgents.size > 0,onError:error => ctx.logger.warn('[asset-thumbnails] ' + error.message)},
    limits:PACK_BUDGET, decodeMedia:config.decodeMedia || decodeMedia, settings, catalogueSettings, cardTransactions:cards,
    // a card's voice source maps to a configured voice service of the same kind (card-material.js).
    voiceChannels:async () => ((await ctx.get('tts')?.listServices()) || []).map(service => service.kind)})
  // Wait for the services that supply the figure identity and media needed to validate old packs.
  // Defer background schema upgrades so asset pack scans never block HTTP startup readiness.
  ctx.inject(['tavernFigureRecords','tavernMediaStore','tavernAssetCards'], sctx => {
    const timer = setTimeout(() => {
      transport.service.upgradeImageSchemas().then(({upgraded, failed}) => {
        if (upgraded.length) ctx.logger.info('[asset-library] 已把 ' + upgraded.length + ' 个素材包升级到新版图片格式：' + upgraded.map(row => row.name + '（' + row.ms + ' ms）').join('、'))
        for (const row of failed) ctx.logger.warn('[asset-library] 素材包「' + (row.name || row.packId || '') + '」未能升级到新版图片格式，仍按旧版读取：' + (row.code ? row.code + ' ' : '') + row.message)
      })
    }, 2000)
    timer.unref?.()
    sctx.effect(() => () => clearTimeout(timer))
  })
  ctx.provide('assetLibrary',transport.service)
  ctx.provide('assetFigureProfiles', Object.freeze({read: transport.service.figureProfiles}))
  // Internal rollback snapshots are not public downloads; never expose this callback in the transport.
  ctx.provide('assetLibraryCardBackup', async (file, input, consume) => {
    const backup = createAssetPackService({...config, mediaStore, ...figureExportOptions, limits:PACK_BUDGET, cardTransactions:cards, privateExportFile:file, globalEnabledPackIds:() => settings.read().values.globalEnabledPackIds})
    try { return await backup.withCardExport(input, consume) } finally { await backup.dispose() }
  })
  // An installed pack written whole to a private file ({packId, expectedRevision}): the card library keeps the version a
  // card update replaces, to put it back on 撤回. Not in the transport either.
  ctx.provide('assetLibraryPackBackup', async (file, input) => {
    const backup = createAssetPackService({...config, mediaStore, ...figureExportOptions, limits:PACK_BUDGET, cardTransactions:cards, privateExportFile:file, globalEnabledPackIds:() => settings.read().values.globalEnabledPackIds})
    try { return await backup.exportPack(input) } finally { await backup.dispose() }
  })
  ctx.provide('assetPackSettings',settings)
  ctx.provide('assetPackFeed',transport.feed)
  registerAssetPackTransport(ctx,transport)
  ctx.effect(() => () => transport.service.dispose())
}
