import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPluginHost } from './plugin-host.mjs'
import { helperHostHarness } from './helper-host-harness.mjs'
import { createCardPreparation } from '../../tavern-plugin/lib/domain/card-preparation.js'
import { createChatJournalStore } from '../../tavern-plugin/lib/domain/chat-journal-store.js'
import { resolveTavernDataRoot } from '../../tavern-plugin/lib/domain/tavern-data.js'

const root = resolveTavernDataRoot()
const path = 'cards/synthetic.json'
const sessionId = 'fixture-session'
const chatId = 'fixture-chat'
const marker = 'public-shell-marker@1'
const loader = { id: 'fixture-loader', type: 'script', enabled: true, content: '```js\n// ' + marker + '\n```' }
const disabled = { id: 'disabled', type: 'script', enabled: false, content: '// disabled marker\n' + 'x'.repeat(3_897_054) }
const snapshot = { name: 'Snapshot', first_mes: 'Opening', extensions: { tavern_helper: { scripts: [loader, disabled] } } }
const live = { ...snapshot, extensions: { tavern_helper: { scripts: [{ ...loader, content: '// New library copy' }] } } }
const journal = createChatJournalStore({ dataRoot: root })
await mkdir(join(root, 'resources', 'cards'), { recursive: true })
await writeFile(join(root, 'sessions.json'), JSON.stringify({ [sessionId]: chatId }))
const preparation = createCardPreparation()
await writeFile(join(root, 'resources', path), JSON.stringify(preparation.create({ kind: 'import', payload: live })))
await journal.update(chatId, () => ({
  id: chatId, sessionId, _storageRevision: 1, mode: 'story', cardPath: path, cardDefinitionSnapshot: snapshot,
  conversationFeaturesVersion: 1, backgroundConfigVersion: 1,
  openingWorldbookSnapshot: { version: 1, source: { kind: 'card', cardPath: path }, document: { name: 'Book', entries: [] } },
  messages: [{ role: 'assistant', turn: 1, text: 'Opening' }]
}))

await journal.upgradeStorage(chatId)

const host = await createPluginHost({ config: { stage: false } })
const viewArgs = { sessionId, resourceSync: 1, viewSync: 1, openingWindow: 1 }
const wire = new Map(), xhr = []
class FixtureXHR {
  open(method, url, async) {
    assert.equal(method, 'GET')
    assert.equal(async, false)
    this.token = new URL(url).searchParams.get('cap')
  }
  send() {
    xhr.push(this.token)
    const response = wire.get(this.token)
    assert.ok(response, 'unexpected capability read')
    this.status = response.status
    this.responseText = response.body
  }
}
const source = c => c.extensions.tavern_helper.scripts
try {
  const { view } = await host.rpc('getSession', viewArgs)
  const helper = view.tavernHelper
  assert.ok(helper.characterScriptAccess)
  assert.equal(view.tavernHelperScripts.map(script => script.id).join(','), loader.id)
  assert.equal(view.tavernHelperScripts[0].content.trim(), '// ' + marker)
  assert.ok(!JSON.stringify(view).includes('disabled marker'))
  assert.ok(!JSON.stringify(helper).includes(marker))

  const cardAccess = view.cardResourceAccess || helper.characterResourceAccess
  const scriptAccess = helper.characterScriptAccess
  let coldHttpMs
  for (const access of [cardAccess, scriptAccess]) {
    const started = performance.now()
    wire.set(access.token, await host.readSessionResource(access.token))
    if (access === scriptAccess) coldHttpMs = performance.now() - started
    assert.equal(wire.get(access.token).status, 200)
  }
  const invalid = scriptAccess.token.split('.')
  invalid[0] = Buffer.from(JSON.stringify({ chatId: 'other-game', revision: 1, kind: scriptAccess.kind })).toString('base64url')
  assert.equal((await host.readSessionResource(invalid.join('.'))).status, 403)
  assert.ok(!wire.get(cardAccess.token).body.includes(marker))
  const start = performance.now()
  const coldResource = wire.get(scriptAccess.token).body
  assert.deepEqual(JSON.parse(coldResource).value, [loader, disabled])
  const warmStart = performance.now()
  assert.equal((await host.readSessionResource(scriptAccess.token)).body, coldResource)
  console.log(`script resource ${Buffer.byteLength(coldResource)} bytes; HTTP handler ${coldHttpMs.toFixed(2)} ms cold / ${(performance.now() - warmStart).toFixed(2)} ms warm; local parse and assertion ${(warmStart - start).toFixed(2)} ms`)

  const app = helperHostHarness({ ...helper, characterResourceAccess: cardAccess }, { scripts: view.tavernHelperScripts, XMLHttpRequest: FixtureXHR })
  const w = app.window
  w.__dshTavernHelperSetCurrentScript(loader.id)
  assert.deepEqual(xhr, [])
  const ctx = w.SillyTavern.getContext()
  const character = ctx.characters[ctx.characterId]
  assert.equal(character.data.name, snapshot.name)
  assert.equal(character.shallow, undefined)
  const fromGetCharacter = await w.getCharacter('current')
  const charData = w.getCharData('current')
  assert.equal(fromGetCharacter.name, snapshot.name)
  assert.equal(charData.data.name, snapshot.name)
  assert.ok(!JSON.stringify(character).includes(marker))
  assert.deepEqual(xhr, [cardAccess.token])
  const readStart = performance.now()
  assert.equal(source(character.data).find(item => item.id === w.getScriptId()).content, loader.content)
  const coldMs = performance.now() - readStart
  const hitStart = performance.now()
  assert.equal(source(ctx.characters[ctx.characterId].data)[1].content, disabled.content)
  console.log(`compiled Helper host, first source property ${coldMs.toFixed(2)} ms; repeated property ${(performance.now() - hitStart).toFixed(2)} ms`)
  assert.equal(source(fromGetCharacter)[0].content, loader.content)
  assert.equal(source(charData.data)[1].enabled, false)
  assert.equal(w.getScriptTrees()[0].content, loader.content)
  assert.deepEqual(xhr, [cardAccess.token, scriptAccess.token])
  w.replaceScriptTrees([], { type: 'character' })
  assert.equal(w.getScriptTrees().length, 0)
  assert.equal(source(character.data).length, 2)
  w.replaceScriptTrees([{ id: 'global' }], { type: 'global' })
  assert.equal(w.getScriptTrees({ type: 'global' })[0].id, 'global')
  assert.equal(w.getScriptTrees({ type: 'preset' }).length, 0)

  const full = (await host.rpc('getTavernHelperContext', { sessionId })).context
  assert.equal(full.characterScriptAccess.revision, full.stateRevision)
  assert.deepEqual(JSON.parse((await host.readSessionResource(full.characterScriptAccess.token)).body).value, [loader, disabled])
  assert.ok(!JSON.stringify(full).includes(marker))
  const nextLoader = { id: loader.id, content: '// legacy selected snapshot' }
  const folder = { type: 'folder', value: { id: 'folder', scripts: [] } }
  const nextSnapshot = { ...live, extensions: { TavernHelper_scripts: [
    { type: 'script', value: nextLoader },
    { type: 'script', disabled: true, value: { ...nextLoader, id: 'legacy-disabled' } },
    folder
  ] } }
  const nextPath = 'cards/next.json'
  await writeFile(join(root, 'resources', nextPath), JSON.stringify(preparation.create({ kind: 'import', payload: live })))
  await journal.update(chatId, chat => ({ ...chat, _storageRevision: chat._storageRevision + 1, cardPath: nextPath, cardDefinitionSnapshot: nextSnapshot }))
  const { contextWindow } = await host.rpc('getTavernHelperContext', { sessionId, openingWindow: 1 })
  const refreshed = contextWindow.tavernHelper
  assert.notEqual(refreshed.characterScriptAccess.token, scriptAccess.token)
  assert.equal(refreshed.characterResourceAccess.revision, refreshed.characterScriptAccess.revision)
  for (const access of [refreshed.characterResourceAccess, refreshed.characterScriptAccess]) {
    wire.set(access.token, await host.readSessionResource(access.token))
  }
  const reload = ctx.getOneCharacter()
  app.reply(app.calls().at(-1), { contextWindow })
  const nextCharacter = await reload
  assert.equal(w.getScriptTrees().length, 0)
  assert.ok(!xhr.includes(refreshed.characterScriptAccess.token))
  assert.equal(source(nextCharacter.data)[0].content, nextLoader.content)
  assert.equal(source(ctx.characters[ctx.characterId].data)[1].enabled, false)
  assert.equal(JSON.stringify(source(nextCharacter.data)[2]), JSON.stringify(folder))
  assert.equal(source(character.data)[0].content, loader.content)
  assert.equal(w.getScriptTrees().length, 0)
  assert.equal(xhr.filter(token => token === refreshed.characterScriptAccess.token).length, 1)
} finally {
  await host.dispose()
}
