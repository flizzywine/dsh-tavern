// Each reading role points at a figure. The system pack holds a default figure for each role, even when a custom figure is selected.
const PACK = {name:'系统设置（请勿删除）', description:'通用声音和旁白声音用的是这个包里的人物。'}
const ROLES = {general:{name:'默认人物', oldName:'通用声音'}, narrator:{name:'默认旁白', oldName:'旁白声音'}}
const ROLE_KEY = 'dsh.default-reading-role'
const browserVoice = name => ({name, language:'zh', defaultSource:'main', sources:{main:{kind:'preset', provider:'browser'}}})
const isSystemPack = pack => pack?.name === PACK.name && pack.description === PACK.description
const sameRef = (a,b) => a?.packId === b?.packId && a?.figureId === b?.figureId
const pending = new WeakMap()

export function migrateReadingVoices({library, tts}) {
  if (!pending.has(library)) {
    const run = () => reconcile({library, tts})
    pending.set(library, run().catch(error => {
      if (error.code !== 'REVISION_CONFLICT') throw error
      return run()
    }).finally(() => pending.delete(library)))
  }
  return pending.get(library)
}

async function reconcile({library, tts}) {
  const rows = await library.legacyReadingVoices?.(), reading = tts.reading()
  if (!rows) return null
  const byId = new Map(rows.map(row => [row.id, row])), pointers = {}
  const ids = Object.keys(ROLES)
  const packIds = new Set(ids.flatMap(id => [reading[id].figure?.packId, byId.get(id)?.link?.packId]).filter(Boolean))
  const pointed = new Map(await Promise.all([...packIds].map(async packId => [packId, await library.getPackSnapshot({packId})])))
  const exists = ref => ref && pointed.get(ref.packId)?.figures[ref.figureId]
  let pack = [...pointed.values()].find(item => isSystemPack(item?.manifest))
  if (!pack) {
    const installed = (await library.listPackSummaries()).find(isSystemPack)
    if (installed) pack = await library.getPackSnapshot({packId:installed.packId})
  }
  let changed = false
  if (!pack) {
    pack = (await library.createPack({...PACK, expectedRevision:null})).snapshot
    changed = true
  }
  for (const id of ids) {
    const {name, oldName} = ROLES[id], current = reading[id].figure
    const other = ids.find(key => key !== id), figures = Object.values(pack.figures)
    const legacy = current?.packId === pack.manifest.id && !sameRef(current, reading[other].figure) ? pack.figures[current.figureId] : null
    const belongsToOther = legacy?.extensions?.[ROLE_KEY] === other || [ROLES[other].name, ROLES[other].oldName].includes(legacy?.name)
    // The old system figures could be renamed. A role's pointer still identifies its figure inside that system pack.
    let figure = figures.find(item => item.extensions?.[ROLE_KEY] === id)
      || figures.find(item => !item.extensions?.[ROLE_KEY] && [name, oldName].includes(item.name))
      || (!belongsToOther ? legacy : null)
    const row = byId.get(id) || byId.get('general')
    const input = () => ({packId:pack.manifest.id, expectedRevision:pack.revision, figureId:figure.id})
    if (!figure) {
      const created = await library.createFigure({packId:pack.manifest.id, expectedRevision:pack.revision,
        figure:{schemaVersion:1, name, enabled:true, appearance:'avatar', outfits:[], extensions:{[ROLE_KEY]:id}}})
      pack = created.snapshot
      figure = pack.figures[created.figureId]
      changed = true
    } else if (!figure.extensions?.[ROLE_KEY]) {
      pack = (await library.patchFigure({...input(), patch:{name, extensions:{...figure.extensions, [ROLE_KEY]:id}}})).snapshot
      changed = true
    }
    if (!figure.voice) {
      pack = (row && !row.link && !exists(current)
        ? await library.assignLegacyReadingVoice({...input(), readingId:row.id})
        : await library.createAndAssignPackVoice({...input(), voiceSpec:browserVoice(name)})).snapshot
      changed = true
    }
    if (!exists(current)) pointers[id] = exists(row?.link)
      ? {packId:row.link.packId, figureId:row.link.figureId}
      : {packId:pack.manifest.id, figureId:figure.id}
  }
  // Keep any speaker selection changed while the pack was being reconciled.
  const latest = tts.reading()
  for (const id of Object.keys(pointers)) {
    if (!sameRef(latest[id].figure, reading[id].figure)) delete pointers[id]
  }
  if (Object.keys(pointers).length) await tts.setReading(Object.fromEntries(Object.entries(pointers).map(([id, figure]) => [id, {figure}])))
  if (rows.length) await library.dropLegacyReadingVoices()
  return changed || Object.keys(pointers).length || rows.length ? {pack:pack.manifest.id, pointers} : null
}
