import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { StoredFile } from '../../packages/dsh-asset-library/lib/pack-v2/service.js'
import { readCardArchive } from './card-archive.js'
import { buildEmbeddedCardContents, cardCoverAsset } from './card-assets.js'
import { openCardZip } from './card-encryption.js'
import { rawData } from './card-preparation.js'
import { exportDshCardSnapshot } from './dsh-card-export.js'
import { normalizeResourcePath } from './file-resources.js'
import { MAX_SHARED_PRESET_BYTES } from './preset-reading.js'

export function cardArchiveLabel(name) {
  if (/\.(dshcard|charx)\.png$/i.test(name)) throw new Error('卡包请使用 .dshcard 文件')
  return /\.dshcard$/i.test(name) ? 'DSH 人物卡' : 'CHARX'
}

// One list for the export sheet and every DSH card writer. A catalogue failure must not turn into an unticked pack.
export function cardExportPacks(workspace, material) {
  const ext = rawData(workspace.raw).extensions?.dsh_tavern
  const boundIds = ext?.assetBindings?.boundPackIds || [], required = ext?.modConfigPackId
  const carried = new Map((material.packs || []).map(ref => [ref.id, ref]))
  const packs = [...new Set([...boundIds, ...carried.keys(), ...(required ? [required] : [])])].map(id => ({
    id, title: carried.get(id)?.title || '', required: id === required
  }))
  return { packs, boundIds, required, carried }
}

// Light cards still fit in the legacy transfer entries. Eligible imported archives
// carry material beyond the main cover, either on the card or in its installed packs.
function hasImportedMaterial(workspace, material) {
  const data = rawData(workspace.raw)
  const cover = cardCoverAsset(data.assets)
  const cast = data.extensions?.dsh_tavern?.cast?.characters
  return Boolean(material.packs?.length || (Array.isArray(cast) && cast.length)
    || (Array.isArray(data.assets) && data.assets.some(asset => asset !== cover && typeof asset?.uri === 'string' && asset.uri.startsWith('embeded://'))))
}

export function createCardArchives({ exportRoot, exportWorkspace, presentCardText, fileResources, castAssets, assetPacks, cardPlugins,
  cardTextAssets, cardStoryGraphs = null, assetLibrary, prepareCardAssets, withCardBackup, readReleases, addRelease, cardImportIdentity, previewAuthentication, installArchive }) {
  async function spool(prefix) {
    await mkdir(exportRoot, { recursive: true })
    const directory = await mkdtemp(path.join(exportRoot, prefix))
    return { directory, file: path.join(directory, 'card.dshcard'), dispose: () => rm(directory, { recursive: true, force: true }) }
  }

  async function pack(input, { excludeFigures = [], packIds, omitPackIds, dependencyPackIds, preserveBindings = false, books, compress = false, baseRelease, onProgress, textAssetRoles, purpose = 'export' } = {}) {
    const migration = purpose === 'migration', backup = purpose === 'backup'
    if (migration && !input) return null
    if (!Array.isArray(excludeFigures) || excludeFigures.some(id => typeof id !== 'string') || packIds !== undefined && omitPackIds !== undefined
      || [packIds, omitPackIds, dependencyPackIds].some(ids => ids !== undefined && (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')))) throw Object.assign(new Error('导出参数无效'), { code: 'TAVERN_EXPORT_INVALID' })
    let cardPath
    try { cardPath = normalizeResourcePath(input, 'card') }
    catch (error) { throw Object.assign(error, { code: 'TAVERN_EXPORT_INVALID' }) }
    const migrationMaterial = migration ? await castAssets.read(cardPath) : undefined
    const needsArchive = migrationMaterial?.extras?.length
    if (migration && !needsArchive && !migrationMaterial.source) return null
    const workspace = await exportWorkspace(cardPath, { allowMissing: migration && !needsArchive })
    if (migration && !needsArchive && (!workspace || !hasImportedMaterial(workspace, migrationMaterial))) return null
    const textAssets = await cardTextAssets.collect(cardPath, { roles: textAssetRoles, backup })
    const storyGraph = cardStoryGraphs ? await cardStoryGraphs.collect(cardPath) : undefined
    let update
    if (baseRelease !== undefined) {
      const base = (await readReleases(cardPath)).find(release => release.id === baseRelease)
      if (!base) throw Object.assign(new Error('找不到作为基础的版本，请重新打开导出窗口'), { code: 'TAVERN_EXPORT_INVALID' })
      update = { version: base.version, files: new Set(base.packs.flatMap(pack => pack.files)), converted: base.converted || {} }
    }
    const { document } = await presentCardText(cardPath, books, workspace)
    const material = migrationMaterial || await castAssets.read(cardPath)
    const { packs: candidates, boundIds, required, carried } = cardExportPacks(workspace, material)
    if ([...(packIds || []), ...(omitPackIds || [])].some(id => !candidates.some(pack => pack.id === id))) throw Object.assign(new Error('素材包选择已失效，请重新打开导出窗口'), { code: 'TAVERN_EXPORT_INVALID' })
    const chosen = backup ? [] : candidates.filter(({ id }) => (id === required && !preserveBindings) || (packIds ? packIds.includes(id) : !omitPackIds?.includes(id))).map(pack => pack.id)
    // The packs the card was imported with (card-assets packs) come from their store; the bound library packs from the library.
    const importedPacks = []
    for (const id of chosen.filter(id => carried.has(id))) {
      const ref = carried.get(id)
      const stored = await assetPacks.readPack(ref.id, ref.contentHash)
      if (!stored) throw Object.assign(new Error('找不到随卡素材包「' + (ref.title || id) + '」，请重新导入原卡后再试'), { code: 'TAVERN_EXPORT_MISSING_PACK' })
      const files = new Map()
      for (const [name, row] of Object.entries(stored.files)) files.set(name, new StoredFile(row.size, (await assetPacks.file(ref.id, ref.contentHash, name)).path))
      const member = files.get('manifest.json')
      const manifest = member ? JSON.parse(await readFile(member.file, 'utf8')) : { id: ref.id, format: ref.format, contentHash: ref.contentHash, name: ref.title }
      files.delete('manifest.json')
      importedPacks.push({ manifest, files, sourceName: ref.name })
    }
    const pluginFiles = migration ? { entries: [], plugins: [] }
      : await cardPlugins.exportEntries({ cardKey: castAssets.keyOf(cardPath), plugins: material.plugins || [] })
    // defaults.stage comes from the card's own stage declaration (dsh-card-export.js).
    const defaults = {}, entries = [...pluginFiles.entries]
    if (material.startDefaults?.settings) {
      const settings = material.startDefaults.settings
      defaults.settings = { statusBarPlacement: settings.statusBarPlacement, backgroundTasks: settings.backgroundTasks, webSearch: settings.webSearchEnabled }
    }
    if (material.startDefaults?.presetPath) {
      defaults.preset = { path: 'presets/default.json', title: material.startDefaults.presetPath.split('/').pop().replace(/\.json$/i, '') }
      const preset = Buffer.from(await fileResources.readText(material.startDefaults.presetPath))
      if (preset.length > MAX_SHARED_PRESET_BYTES) throw new Error('卡包内的默认预设超过 ' + MAX_SHARED_PRESET_BYTES / 1024 ** 2 + ' MiB')
      entries.push({ path: defaults.preset.path, data: preset })
    }
    const cover = await fileResources.readCardImage(cardPath)
    const { directory, file, dispose } = await spool('dshcard-')
    try {
      const write = async snapshot => {
        let raw = snapshot?.raw ? structuredClone(snapshot.raw) : document
        const data = raw.data || raw
        if (document.data?.character_book) data.character_book = document.data.character_book
        else if (books !== undefined) delete data.character_book
        const packs = [...(snapshot?.packs || []), ...importedPacks], extraEntries = [...entries]
        // The card's own material in its CCv3 places; a file a pack already holds is pointed at there, not copied.
        if ((material.characters || []).length || (material.backgrounds || []).length || (material.extras || []).length) {
          const reused = new Map()
          for (const pack of packs) for (const row of pack.manifest.files || []) if (row.sha256) reused.set(row.sha256.slice(0, 32) + path.posix.extname(row.path), 'embeded://assets/' + pack.manifest.id + '/' + row.path)
          const ownPaths = new Set((material.extras || []).filter(row => row.uri).map(row => row.file))
          const sources = new Map()
          for (const name of new Set([...(material.characters || []).flatMap(character => [character.avatar, ...Object.values(character.sprites || {}), ...(character.voiceReferences || []).map(clip => clip.file)]), ...(material.backgrounds || []).map(row => row.file), ...(material.extras || []).map(row => row.file)].filter(Boolean))) {
            if (!reused.has(name) || ownPaths.has(name)) sources.set(name, await castAssets.readFile(cardPath, name))
          }
          const contents = buildEmbeddedCardContents({ document: raw.data ? raw : { data: raw }, manifest: material, characterName: data.name, readFile: name => sources.get(name), resolveFileUri: name => reused.get(name) })
          raw = contents.card
          extraEntries.push(...contents.files.map(({ path, content }) => ({ path, data: content })))
        }
        return exportDshCardSnapshot({ file, card: raw, packs, dependencies: snapshot?.dependencies, cover, excludeFigures, onProgress, update, textAssets, storyGraph, ...(compress ? { compress: { directory: path.join(directory, 'compressed') } } : {}), entries: extraEntries, plugins: pluginFiles.plugins, defaults: Object.keys(defaults).length ? defaults : undefined })
      }
      const imported = importedPacks.map(pack => pack.manifest.id)
      const ids = chosen.filter(id => !carried.has(id))
      // Only bound library packs need the card adapter supplied by the optional stage runtime.
      const library = backup || boundIds.length || ids.length ? assetLibrary() : undefined
      if (!backup && (ids.length || boundIds.some(id => !carried.has(id))) && !library) throw Object.assign(new Error('素材库尚未就绪，暂时无法导出素材包'), { code: 'TAVERN_EXPORT_UNAVAILABLE' })
      if (library) await prepareCardAssets?.()
      // Replacement owns the card, not its installed packs: retain references without copying media.
      const selection = backup
        ? { path: cardPath, packIds: [], keepPackIds: candidates.map(pack => pack.id) }
        : { path: cardPath, packIds: ids, keepPackIds: preserveBindings && required ? [...imported, required] : imported,
          ...(!preserveBindings && (omitPackIds || dependencyPackIds) ? { dependencyPackIds: dependencyPackIds || [] } : {}) }
      const result = library ? await (backup
        ? withCardBackup(file, selection, write)
        : library.withCardExport(selection, write)) : await write()
      if (!backup && !migration && result.release.packs.length) await addRelease(cardPath, { id: randomUUID(), version: String(result.card.data.character_version ?? '').trim(), exportedAt: Date.now(), compressed: compress, size: result.size, source: 'export', packs: result.release.packs, converted: result.release.converted })
      return { name: result.card.data.name || '人物卡', extension: 'dshcard', contentType: 'application/zip', file, size: result.size, ...(result.compressed ? { compressed: result.compressed } : {}),
        ...(update ? { update: { base: update.version, omitted: result.omitted } } : {}),
        stream: () => createReadStream(file), dispose }
    } catch (error) { await dispose(); throw error }
  }

  // Nested archives need bytes. Keep the temporary file lifetime here for both transports.
  async function packBytes(cardPath, options) {
    const packed = await pack(cardPath, options)
    if (!packed) return null
    try { return await readFile(packed.file) } finally { await packed.dispose() }
  }

  async function restoreFile(file, name, options) {
    const { password, purpose, reuse = true } = options
    const label = cardArchiveLabel(name)
    const archiveSha256 = await cardImportIdentity.fileSha256(file)
    const existing = reuse ? await cardImportIdentity.find(archiveSha256) : undefined
    const zip = await openCardZip(file, { label, password, authentication: previewAuthentication(file, archiveSha256) })
    try {
      const archive = await readCardArchive(zip)
      if (purpose === 'migration' && archive.kind !== 'dshcard') throw new Error('迁移包内的人物卡应为 .dshcard')
      return await installArchive({ file, name, zip, archive, archiveSha256, existing }, options)
    } finally { await zip.close() }
  }

  async function restore(source, name, options = {}) {
    if (typeof source === 'string') return restoreFile(source, name, options)
    const { file, dispose } = await spool('import-card-')
    try {
      await writeFile(file, source)
      return await restoreFile(file, name, options)
    } finally { await dispose() }
  }

  return { pack, packBytes, restore }
}
