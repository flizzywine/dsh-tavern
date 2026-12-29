import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCardPreparation } from '../../tavern-plugin/lib/domain/card-preparation.js'
import { createChatJournalStore } from '../../tavern-plugin/lib/domain/chat-journal-store.js'
import { resolveTavernDataRoot } from '../../tavern-plugin/lib/domain/tavern-data.js'
import { cardContentDigest } from '../../tavern-plugin/lib/domain/play-card-snapshots.js'
import { worldbookContentDigest } from '../../tavern-plugin/lib/domain/worldbook-version.js'
import { createPluginHost } from './plugin-host.mjs'
import { loadBootSessionClass } from './dsh-session-boot.mjs'
import { readSessionStablePrefix } from '../../tavern-plugin/lib/domain/session-stable-prefix.js'

const root = resolveTavernDataRoot()
const legacy = process.argv[2] === 'legacy'
const cardPath = 'cards/owner.v5.json'
const otherCardPath = 'cards/other.json'
const key = 'cards/owner.v5'
const primary = { name: 'Primary', entries: [{ id: 1, content: 'Primary entry' }] }
const script = { id: 'test', type: 'script', enabled: true, content: '// probe' }
const card = { name: 'Same display name', first_mes: 'Opening', character_book: primary, extensions: { tavern_helper: { scripts: [script] } } }
const source = { kind: 'card', cardPath }
const snapshot = { version: 1, source, document: primary, libraryDigest: worldbookContentDigest({ source, document: primary }) }
const localSnapshot = { ...snapshot, document: { ...primary, entries: [{ id: 1, content: 'Local primary edit' }] } }
const sessions = { game: 'current', pinned: 'pinned', unpinned: 'unpinned', other: 'other' }

await mkdir(join(root, 'resources', 'cards'), { recursive: true })
const settingsFile = join(root, 'st-compat', 'settings.json')
if (legacy) {
  await mkdir(join(root, 'st-compat'))
  await writeFile(settingsFile, JSON.stringify({ custom: { keep: true }, world_info_settings: { depth: 5 } }))
}
await writeFile(join(root, 'sessions.json'), JSON.stringify(sessions))
for (const path of [cardPath, otherCardPath]) {
  const workspace = createCardPreparation().create({ kind: 'import', payload: card })
  await writeFile(join(root, 'resources', path), JSON.stringify(workspace))
}
const journal = createChatJournalStore({ dataRoot: root })
for (const [sessionId, id] of Object.entries(sessions)) {
  await journal.update(id, () => ({
    id, sessionId, _storageRevision: 1, mode: 'story', cardPath: sessionId === 'other' ? otherCardPath : cardPath,
    cardDefinitionSnapshot: card, cardContentDigest: cardContentDigest(card),
    conversationFeaturesVersion: 1, backgroundConfigVersion: 1, nativeOpeningAppended: sessionId !== 'game',
    ...(sessionId === 'game' && { openingWorldbookSnapshot: localSnapshot }),
    ...(sessionId === 'pinned' && { openingWorldbookSnapshot: snapshot }),
    messages: [{ role: 'assistant', turn: 1, text: 'Opening' }],
  }))
  await journal.upgradeStorage(id)
}

const Session = await loadBootSessionClass(pathToFileURL(process.env.DSH_BOOT_MODULE))
const createdSession = 'new-game'
const nativeSession = Session.create(createdSession)
const currentSession = Session.create('game')
const nativeSessions = Object.assign(new Map([[createdSession, nativeSession], ['game', currentSession]]), { flush: async () => {} })
const openHost = () => createPluginHost({ config: { stage: false }, provide: { sessions: nativeSessions } })
let host = await openHost()
const settings = async (id = 'game') => JSON.parse((await host.compat(id, '/api/settings/get')).settings)
const bind = (baseline, additional, id = 'game') => host.compat(id, '/api/settings/save', {
  _dshReadVersion: baseline._dshReadVersion,
  _dshBindCharacterWorldbooks: { key, additional },
})
const contents = async id => {
  const result = await host.rpc('loadTavernWorldInfo', { sessionId: id, name: 'current' })
  return Object.values(result.worldInfo.entries).map(entry => entry.content).sort()
}
const editLibraryEntry = async (name, content) => {
  const { binding } = await host.rpc('getWorldBookBinding', { cardPath })
  const { source } = binding.books.find(book => book.name === name)
  const book = await host.rpc('getWorldBook', { source })
  const updated = await host.rpc('updateWorldBook', { source, expectedRevision: book.revision, update: {
    operations: [{ op: 'update', ref: book.view.entries[0].ref, patch: { content } }],
  } })
  assert.equal(updated.view.entries[0].content, content)
}
try {
  const initial = await settings()
  assert.deepEqual(initial.world_info_settings, { ...(legacy && { depth: 5 }), world_info: { charLore: [] } })
  assert.equal(initial._dshCharacterWorldbooks.primary, 'Primary')
  for (const name of ['First', 'Second']) {
    const created = await host.compat('game', '/api/worldinfo/edit', {
      name, data: { entries: { 1: { uid: 1, content: name + ' entry', constant: true } } },
    }, { 'x-dsh-native-worldinfo': 'v1' })
    assert.equal(created.savedByHost, true)
  }

  await bind(initial, ['First', 'Second'])
  assert.deepEqual(await contents('game'), ['First entry', 'Local primary edit', 'Second entry'])
  const beforeRefresh = await journal.read('current')
  assert.match(beforeRefresh.cardContextSnapshot, /First entry/)
  await editLibraryEntry('First', 'Native auxiliary edit')
  const primaryFile = join(root, 'resources', cardPath)
  const originalPrimary = await readFile(primaryFile)
  await editLibraryEntry('Primary', 'Library primary edit awaiting explicit sync')
  const partial = await host.rpc('getSession', { sessionId: 'game' })
  assert.equal(partial.view.cardUpdate.worldbookSyncRequired, true)
  const refreshed = await journal.read('current')
  assert.equal(refreshed.worldbookLibraryDigest, beforeRefresh.worldbookLibraryDigest)
  assert.deepEqual({
    entries: await contents('game'),
    hasNewConstant: refreshed.cardContextSnapshot.includes('Native auxiliary edit'),
    hasOldConstant: refreshed.cardContextSnapshot.includes('First entry'),
  }, { entries: ['Local primary edit', 'Native auxiliary edit', 'Second entry'], hasNewConstant: true, hasOldConstant: false })
  const entryPositions = snap => Object.values(snap.document.entries).map(({ uid, displayIndex }) => ({ uid, displayIndex }))
  assert.deepEqual(entryPositions(refreshed.openingWorldbookSnapshot), entryPositions(beforeRefresh.openingWorldbookSnapshot))
  await host.rpc('ensureOpening', { sessionId: 'game' })
  assert.match(readSessionStablePrefix(currentSession).text, /Native auxiliary edit/)
  assert.doesNotMatch(readSessionStablePrefix(currentSession).text, /First entry/)
  const pinned = await host.rpc('getSession', { sessionId: 'pinned' })
  assert.equal(pinned.view.cardUpdate.worldbookSyncRequired, true)
  assert.equal(pinned.view.cardUpdate.autoReloading, false)
  assert.deepEqual(await contents('pinned'), ['Primary entry'])
  await writeFile(primaryFile, originalPrimary)
  const recovered = await host.rpc('getSession', { sessionId: 'game' })
  assert.equal(recovered.view.cardUpdate.worldbookChanged, false, JSON.stringify(recovered.view.cardUpdate))
  await bind(await settings(), ['First'])
  assert.deepEqual(await contents('unpinned'), ['Native auxiliary edit', 'Primary entry'])
  assert.deepEqual(await contents('other'), ['Primary entry'])
  await host.rpc('startChat', { path: cardPath, mode: 'story', sessionId: createdSession })
  assert.deepEqual(await contents(createdSession), ['Native auxiliary edit', 'Primary entry'])
  assert.match(readSessionStablePrefix(nativeSession).text, /Native auxiliary edit/)

  await assert.rejects(bind(initial, []), /变化/)
  await assert.rejects(bind(initial, [], 'unpinned'), /过期/)
  const first = await settings()
  assert.deepEqual(first.world_info_settings.world_info.charLore, [{ name: key, extraBooks: ['First'] }])
  await assert.rejects(bind(first, ['Missing']), /找不到/)
  const edited = await host.compat('game', '/api/worldinfo/get', { name: 'First' })
  edited.entries[1].content = 'Updated auxiliary entry'
  const savedEdit = await host.compat('game', '/api/worldinfo/edit', { name: 'First', data: edited })
  assert.equal(savedEdit.snapshotSynced, true)
  assert.deepEqual(await contents('game'), ['Local primary edit', 'Updated auxiliary entry'])
  assert.deepEqual(await contents('pinned'), ['Primary entry'])
  await host.compat('game', '/api/settings/save', {
    ...first, world_info_settings: { depth: 7, world_info: { charLore: [{ name: key, extraBooks: ['Missing'] }] } },
  })
  assert.deepEqual((await settings()).world_info_settings, { depth: 7, world_info: { charLore: [{ name: key, extraBooks: ['First'] }] } })
  const onDisk = JSON.parse(await readFile(settingsFile, 'utf8'))
  if (legacy) assert.equal(onDisk.custom.keep, true)
  assert.equal(onDisk.world_info_settings.world_info?.charLore, undefined)

  const beforeLocalEdit = await host.rpc('loadTavernWorldInfo', { sessionId: 'game', name: 'current' })
  const localWorldInfo = structuredClone(beforeLocalEdit.worldInfo)
  Object.values(localWorldInfo.entries).find(entry => entry.content === 'Updated auxiliary entry').content = 'Local auxiliary edit'
  const localEdit = await host.rpc('saveTavernWorldInfo', { sessionId: 'game', name: 'current', worldInfo: localWorldInfo,
    expectedWorldInfo: beforeLocalEdit.worldInfo, expectedSnapshot: beforeLocalEdit.snapshot })
  assert.equal(localEdit.snapshotSynced, true)
  const editedSnapshot = (await journal.read('current')).openingWorldbookSnapshot
  await editLibraryEntry('First', 'Conflicting library edit')
  const conflict = await host.rpc('getSession', { sessionId: 'game' })
  assert.equal(conflict.view.cardUpdate.worldbookSyncRequired, true)
  assert.equal(conflict.view.cardUpdate.autoReloading, false)
  assert.deepEqual(await contents('game'), ['Local auxiliary edit', 'Local primary edit'])
  assert.deepEqual((await journal.read('current')).openingWorldbookSnapshot, editedSnapshot)
  assert.deepEqual(await contents(createdSession), ['Conflicting library edit', 'Primary entry'])

  await bind(await settings(), ['Second'])
  assert.deepEqual(await contents('game'), ['Local primary edit', 'Second entry'])
  await host.dispose()
  host = await openHost()
  await host.rpc('startChat', { path: cardPath, mode: 'story', sessionId: 'game' })
  assert.deepEqual(await contents('game'), ['Local primary edit', 'Second entry'])
  const stored = await journal.read('current')
  // Archives from before auxiliary baselines cannot distinguish local edits from
  // a change to the library. Keep their copies until the player chooses to sync.
  await journal.update('current', chat => ({
    ...chat, _storageRevision: chat._storageRevision + 1,
    openingWorldbookSnapshot: { ...chat.openingWorldbookSnapshot,
      mergedSources: chat.openingWorldbookSnapshot.mergedSources.map(({ libraryEntriesDigest, ...mapping }) => mapping) },
  }))
  await editLibraryEntry('Second', 'Legacy library edit')
  const legacySave = await host.rpc('getSession', { sessionId: 'game' })
  assert.equal(legacySave.view.cardUpdate.worldbookSyncRequired, true)
  assert.deepEqual(await contents('game'), ['Local primary edit', 'Second entry'])
  assert.deepEqual(await contents('unpinned'), ['Legacy library edit', 'Primary entry'])
  // A legacy copy with no provenance cannot safely guess which locally edited
  // entry belonged to the removed book. Failure must preserve both stores.
  await journal.update('current', chat => ({
    ...chat, _storageRevision: chat._storageRevision + 1,
    openingWorldbookSnapshot: { ...chat.openingWorldbookSnapshot, mergedSources: [], libraryDigest: 'unknown' },
  }))
  await assert.rejects(bind(await settings(), []), /无法确认/)
  assert.deepEqual((await settings())._dshCharacterWorldbooks.additional, ['Second'])
  assert.deepEqual(await contents('game'), ['Local primary edit', 'Second entry'])
  await journal.update('current', chat => ({
    ...chat, _storageRevision: chat._storageRevision + 1, openingWorldbookSnapshot: stored.openingWorldbookSnapshot,
  }))
  await bind(await settings(), [])
  assert.deepEqual(await contents('game'), ['Local primary edit'])
  assert.deepEqual(await contents('unpinned'), ['Primary entry'])
  assert.deepEqual((await settings()).world_info_settings.world_info.charLore, [])
} finally { await host.dispose() }
// The desktop Session may own a host timer outside the fixture's services.
process.exit(0)
