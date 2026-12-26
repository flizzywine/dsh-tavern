import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPluginHost } from './plugin-host.mjs'
import { registerRunningUserPlugin } from '../../tavern-plugin/lib/domain/user-plugins.js'
import { createCardPreparation } from '../../tavern-plugin/lib/domain/card-preparation.js'
import { createChatJournalStore } from '../../tavern-plugin/lib/domain/chat-journal-store.js'
import { resolveTavernDataRoot } from '../../tavern-plugin/lib/domain/tavern-data.js'

const root = resolveTavernDataRoot()
await mkdir(join(root, 'resources', 'cards'), {recursive: true})
const sessions = {s: 'worldbook-chat', workbench: 'blank-workbench'}
const book = {name: '回归世界书', entries: [{id: 7, comment: '站台', keys: ['车站'], content: '测试资料', enabled: true}]}
const card = {name: 'Worldbook test', extensions: {}, character_book: book}
const workspace = createCardPreparation().create({ kind: 'import', payload: card })
await writeFile(join(root, 'resources', 'cards', 'worldbook.json'), JSON.stringify(workspace))
const journal = createChatJournalStore({dataRoot: root})
await journal.update('worldbook-chat', () => ({
  id: 'worldbook-chat', _storageRevision: 1, sessionId: 's', mode: 'story', cardPath: 'cards/worldbook.json',
  backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
  cardDefinitionSnapshot: card,
  openingWorldbookSnapshot: {version: 1, source: {kind: 'card', cardPath: 'cards/worldbook.json'}, document: book},
  mvu: {enabled: true}, messages: [{role: 'assistant', turn: 1, text: 'Opening'}]
}))
await journal.update('blank-workbench', () => ({
  id: 'blank-workbench', _storageRevision: 1, sessionId: 'workbench', mode: 'card', cardPath: '', cardName: '卡片工作台',
  backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
  workspace: { mountedResources: [], sourcePaths: [], draft: { name: '' } }, messages: []
}))
// Read the actual host's story prefix, without injecting a bubble choice into the worldbook reader.
const choices = {inherit: {}, off: {dialogue: false}, on: {dialogue: true, stage: false}}
for (const [gameId, stage] of Object.entries(choices)) {
  const cardPath = `cards/${gameId}.json`
  const payload = {name: gameId, extensions: {dsh_tavern: {schemaVersion: 1, assetBindings: {boundPackIds: []}, stage}}}
  const prepared = createCardPreparation().create({kind: 'import', payload})
  await writeFile(join(root, 'resources', cardPath), JSON.stringify(prepared))
  const format = (uid, content, path) => ({uid, constant: true, content: `<dialogue_format>${content}</dialogue_format>`,
    extensions: {dsh_tavern_helper_extra: {forkDialogueBubbles: {version: 1, cardKey: createHash('sha256').update(path).digest('hex').slice(0, 24)}}}})
  const document = {entries: {0: format(0, 'Imported format', 'cards/source.json'), 1: format(1, 'Own mirror', cardPath),
    2: {uid: 2, constant: true, content: 'Ordinary lore'}}}
  const id = sessions[gameId] = `${gameId}-chat`
  await journal.update(id, () => ({id, _storageRevision: 1, sessionId: gameId, mode: 'story', cardPath,
    backgroundConfigVersion: 1, conversationFeaturesVersion: 1, cardDefinitionSnapshot: payload, messages: [],
    openingWorldbookSnapshot: {version: 1, source: {kind: 'standalone', path: 'worldbooks/shared.json'}, document}}))
}
await writeFile(join(root, 'sessions.json'), JSON.stringify(sessions))
const host = await createPluginHost()
const name = 'worldbook-test-plugin'
const release = registerRunningUserPlugin(name, {folder: name, sha256: '', bound: false, origin: 'global', cardIds: [], runtimeName: name})
try {
  const plugin = Object.assign(Object.create(host.services.get('tavern')), {ctx: {fiber: {name}}})
  const imported = {}
  for (const gameId of Object.keys(choices)) {
    const prefix = await plugin.getStorySettingPrefix({gameId})
    assert.match(prefix, /Ordinary lore/)
    assert.doesNotMatch(prefix, /Own mirror/)
    imported[gameId] = prefix.split('Imported format').length - 1
  }
  assert.deepEqual(imported, {inherit: 1, off: 0, on: 0})
  for (const resourceSync of [1, undefined, 1]) {
    const {view} = await host.rpc('getSession', {sessionId: 's', resourceSync})
    assert.ok(view.tavernHelper.worldbook, JSON.stringify({resourceSync, diagnostics: view.tavernHelperScriptDiagnostics}));
    assert.equal(view.tavernHelper.worldbook.name, '回归世界书')
    assert.equal(view.tavernHelper.character.name, 'Worldbook test')
    assert.equal(view.tavernHelper.characterName, 'Worldbook test')
    assert.equal(view.tavernHelper.playerName, '你')
    assert.deepEqual(view.tavernHelper.regexScripts.preset, [])
    assert.deepEqual(view.tavernHelper.worldbook, view.tavernHelperWorldbook)
    if (resourceSync === 1) {
      assert.equal(view.tavernHelper.worldbook.resourceAccess.kind, 'worldbook')
      assert.equal(Object.hasOwn(view.tavernHelper.worldbook, 'entries'), false, 'descriptor must not eagerly copy the book')
    } else assert.equal(view.tavernHelper.worldbook.entries[0].uid, 7)
  }
  const settings = await host.compat('s', '/api/settings/get')
  assert.ok(settings.world_names.includes(book.name))
  const profile = JSON.parse(settings.settings)
  profile.extension_settings.sample = { enabled: true }
  await host.compat('s', '/api/settings/save', profile)
  assert.equal(JSON.parse((await host.compat('s', '/api/settings/get')).settings).extension_settings.sample.enabled, true)
  const data = await host.compat('s', '/api/worldinfo/get', {name: book.name})
  Object.assign(data.entries[7], {content: '本局资料', position: 4, depth: 3})
  const saved = await host.compat('s', '/api/worldinfo/edit', {name: book.name, data})
  assert.equal(saved.savedByHost, true)
  assert.equal(saved.snapshotSynced, true)
  const reloaded = await host.rpc('loadTavernWorldInfo', {sessionId: 's', name: book.name})
  assert.equal(reloaded.worldInfo.entries[7].content, '本局资料')
  assert.equal(reloaded.worldInfo.entries[7].depth, 3)
  const readWorkbench = async () => (await host.rpc('getSession', {sessionId: 'workbench', resourceSync: 1})).view
  const blank = await readWorkbench()
  assert.equal(blank.mode, 'card')
  assert.equal(blank.cardReadError, undefined)
  await journal.update('blank-workbench', chat => ({ ...chat, _storageRevision: 2, macroState: { userName: '更新后的名字' } }))
  const updated = await readWorkbench()
  assert.equal(updated.playerName, '更新后的名字')
  assert.equal(updated.cardReadError, undefined)
  console.log('helper worldbook full/deferred/cached RPC projections passed')
} finally { release(); await host.dispose() }
