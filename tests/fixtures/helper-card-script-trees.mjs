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
const legacySessionId = 'fixture-session-without-worldbook-snapshot'
const legacyChatId = 'fixture-chat-without-worldbook-snapshot'
const marker = 'public-shell-marker@1'
const loader = { id: 'fixture-loader', type: 'script', enabled: true, content: '```js\n// ' + marker + '\n```' }
const disabled = { id: 'disabled', type: 'script', enabled: false, content: '// disabled marker\n' + 'x'.repeat(3_897_054) }
const regex = { id: 'snapshot-regex', scriptName: 'Snapshot regex', findRegex: '/before/g', replaceString: 'after', disabled: true, placement: [2], custom: { scope: 'snapshot' } }
const snapshot = { name: 'Snapshot', first_mes: 'Opening', extensions: { regex_scripts: [regex], tavern_helper: { scripts: [loader, disabled] } } }
const live = { ...snapshot, extensions: { regex_scripts: [{ ...regex, id: 'library-regex' }], tavern_helper: { scripts: [{ ...loader, content: '// New library copy' }] } } }
const journal = createChatJournalStore({ dataRoot: root })
await mkdir(join(root, 'resources', 'cards'), { recursive: true })
await writeFile(join(root, 'sessions.json'), JSON.stringify({ [sessionId]: chatId, [legacySessionId]: legacyChatId }))
const preparation = createCardPreparation()
await writeFile(join(root, 'resources', path), JSON.stringify(preparation.create({ kind: 'import', payload: live })))
await journal.update(chatId, () => ({
  id: chatId, sessionId, _storageRevision: 1, mode: 'story', cardPath: path, cardDefinitionSnapshot: snapshot,
  conversationFeaturesVersion: 1, backgroundConfigVersion: 1,
  openingWorldbookSnapshot: { version: 1, source: { kind: 'card', cardPath: path }, document: { name: 'Book', entries: [] } },
  messages: [{ role: 'assistant', turn: 1, text: 'Opening' }]
}))

await journal.upgradeStorage(chatId)
await journal.update(legacyChatId, () => ({
  id: legacyChatId, sessionId: legacySessionId, _storageRevision: 1, mode: 'story', cardPath: path,
  cardDefinitionSnapshot: snapshot, conversationFeaturesVersion: 1, backgroundConfigVersion: 1,
  messages: [{ role: 'assistant', turn: 1, text: 'Opening' }],
}))
await journal.upgradeStorage(legacyChatId)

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
  const legacy = (await host.rpc('getSession', { ...viewArgs, sessionId: legacySessionId })).view
  assert.equal(legacy.cardResourceAccess, undefined)
  let savedInlineCard
  const legacyFrame = helperHostHarness({
    ...legacy.tavernHelper, character: legacy.card, characterResourceAccess: legacy.cardResourceAccess ?? null,
  }, {
    scripts: legacy.tavernHelperScripts,
    fetch: async (_url, { body }) => { savedInlineCard = JSON.parse(body); return { ok: true, status: 200 } },
  })
  const legacyContext = legacyFrame.window.SillyTavern.getContext()
  const inlineCharacter = legacyContext.characters[legacyContext.characterId]
  const inlineRegexes = inlineCharacter.data.extensions.regex_scripts ?? []
  assert.deepEqual(JSON.parse(JSON.stringify(inlineRegexes)), [regex])
  inlineCharacter.data.description = 'Unrelated edit'
  await legacyContext.saveCharacter()
  assert.equal(savedInlineCard.data.description, 'Unrelated edit')
  assert.equal(savedInlineCard.data.extensions.regex_scripts, undefined)
  inlineRegexes[0].replaceString = 'Intentional Regex edit'
  await legacyContext.saveCharacter()
  assert.equal(savedInlineCard.data.extensions.regex_scripts[0].replaceString, 'Intentional Regex edit')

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

  let savedCard
  const app = helperHostHarness({ ...helper, characterResourceAccess: cardAccess }, {
    scripts: view.tavernHelperScripts, XMLHttpRequest: FixtureXHR,
    fetch: async (_url, { body }) => { savedCard = JSON.parse(body); return { ok: true, status: 200 } }
  })
  const w = app.window
  w.__dshTavernHelperSetCurrentScript(loader.id)
  assert.deepEqual(xhr, [])
  const ctx = w.SillyTavern.getContext()
  const character = ctx.characters[ctx.characterId]
  assert.equal(character.data.name, snapshot.name)
  assert.deepEqual(JSON.parse(JSON.stringify(character.data.extensions.regex_scripts)), [regex])
  const enabledCharacters = () => ctx.extensionSettings.tavern_helper.script.enabled.characters
  assert.ok(enabledCharacters().includes(character.avatar), 'Workshop checks the avatar key')
  assert.ok(enabledCharacters().includes(character.name), 'Tavern Helper 4.8 checks the name key')
  assert.equal(ctx.characters.length, 1)
  const otherCharacter = ctx.getOneCharacter('other-character.png')
  app.reply(app.calls().at(-1), {})
  assert.equal(await otherCharacter, undefined)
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

  await ctx.saveCharacter()
  assert.equal(savedCard.data.extensions.regex_scripts, undefined, 'unrelated saves omit the authored snapshot Regex')
  character.data.extensions.regex_scripts[0].disabled = false
  await ctx.saveCharacter()
  assert.equal(savedCard.data.extensions.regex_scripts[0].disabled, false)

  const saveSettings = ctx.saveSettingsDebounced()
  await new Promise(resolve => setImmediate(resolve))
  const settingsCall = app.calls().at(-1)
  assert.equal(settingsCall.method, 'saveTavernExtensionSettings')
  assert.equal(settingsCall.args.settings.tavern_helper, undefined)
  app.reply(settingsCall, { updated: true, extensionSettings: {} })
  await saveSettings

  // Muting the last card script leaves only host-owned scripts in an MVU frame.
  await host.rpc('setCardScriptMuted', { sessionId, id: loader.id, muted: true })
  const { view: muted } = await host.rpc('getSession', viewArgs)
  assert.deepEqual(muted.tavernHelperScripts, [])
  const off = helperHostHarness({ ...helper, characterResourceAccess: cardAccess, extensionSettings: {
    tavern_helper: { script: { enabled: { characters: [character.avatar, 'other-character.png'] } } }
  } }, { scripts: [...muted.tavernHelperScripts, { id: '__dsh_official_mvu__', system: 'official-mvu', content: '' }], XMLHttpRequest: FixtureXHR })
  assert.equal(off.window.SillyTavern.getContext().extensionSettings.tavern_helper.script.enabled.characters.length, 0)
  await host.rpc('setCardScriptMuted', { sessionId, id: loader.id, muted: false })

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
  assert.equal(nextCharacter.data.extensions.regex_scripts, undefined)
  assert.ok(enabledCharacters().includes(nextCharacter.avatar))
  assert.ok(!enabledCharacters().includes(character.avatar))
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
