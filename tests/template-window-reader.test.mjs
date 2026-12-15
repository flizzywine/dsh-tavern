import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createNativeConversationStorage } from '../tavern-plugin/lib/domain/native-conversation-storage.js'
import { createTemplateWindowReader, templateStateFields } from '../tavern-plugin/lib/domain/template-window-reader.js'

const rows = count => Array.from({ length: count }, (_, i) => ({ role: 'assistant', text: 'r' + i }))
function store(messageCount) {
  const calls = []
  return { calls, readWindow: async (_id, { limit, before = messageCount, revision, requirePartial, fields }) => {
    calls.push({ limit, before, revision, fields })
    const from = Math.max(0, before - limit)
    if (requirePartial && from === 0) return null
    return { chat: { sessionId: 's', backgroundConfigVersion: 1, conversationFeaturesVersion: 1, promptTemplateInput: { message: {} }, messages: rows(messageCount).slice(from, before) },
      from, to: before - 1, messageCount, revision: 9 }
  } }
}

test('long history retains its bounded window, virtual input count, and templateStateFields projection',async()=>{
 let issued
 const h=store(250)
 const read=createTemplateWindowReader({links:async()=>({s:'chat'}),access:{issue:value=>(issued=value,{token:'lease'})},readWindow:h.readWindow})
 assert.deepEqual((await read('s')).historyWindow,{token:'lease',from:50,messageCount:251})
 assert.equal(issued.messageCount,250)
 assert.deepEqual(h.calls[0].fields, templateStateFields)
})

test('template window reader omits nativeCommits/foregroundFrames/timeline while preserving template snapshots and variables', async t => {
 const dataRoot = await mkdtemp(join(tmpdir(), 'template-window-projection-'))
 t.after(() => rm(dataRoot, { recursive: true, force: true }))
 const storage = createNativeConversationStorage({ dataRoot, keepOpenMs: 10000 })
 t.after(() => storage.closeAll())
 await storage.create('c', {
  id: 'c', sessionId: 's', mode: 'story', requestMode: 'dsh', cardPath: 'cards/test.json',
  _storageRevision: 1, tavernHelperLifecycleRevision: 2, backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
  macroState: { userName: '旅人', ignored: 'x' }, settleStatus: 'idle',
  variables: { globalFlag: true }, tavernPluginMetadata: { pluginKey: 7 },
  runtimePresetSnapshot: { regexScripts: [{ findRegex: '/a/g', replaceString: 'b' }] },
  cardDefinitionSnapshot: { name: '角色', character_book: { entries: [] } },
  openingWorldbookSnapshot: { version: 1, document: { entries: {} }, source: { kind: 'card', cardPath: 'cards/test.json' } },
  regexOverrides: { preset: {}, card: {} },
  timeline: { schemaVersion: 1, branchId: 'b', operations: {} },
  nativeCommits: { a: { data: 'a'.repeat(100000) } },
  foregroundFrames: { b: { data: 'b'.repeat(100000) } },
  messages: Array.from({ length: 260 }, (_, i) => ({
   role: 'assistant', turn: i + 1, swipe_id: 0, text: 'm' + i, variables: [{ stat_data: { n: i } }]
  }))
 })
 const read = createTemplateWindowReader({
  links: async () => ({ s: 'c' }),
  readWindow: (...args) => storage.readWindow(...args),
  access: { issue: value => ({ token: 'lease-' + value.revision, revision: value.revision }) }
 })
 const result = await read('s')
 assert.equal(result.chat.messages.length, 200)
 assert.equal(result.historyWindow.from, 60)
 assert.equal(result.historyWindow.messageCount, 260)
 assert.equal('nativeCommits' in result.chat, false)
 assert.equal('foregroundFrames' in result.chat, false)
 assert.equal('timeline' in result.chat, false)
 assert.deepEqual(result.chat.cardDefinitionSnapshot, { name: '角色', character_book: { entries: [] } })
 assert.deepEqual(result.chat.openingWorldbookSnapshot, { version: 1, document: { entries: {} }, source: { kind: 'card', cardPath: 'cards/test.json' } })
 assert.deepEqual(result.chat.runtimePresetSnapshot, { regexScripts: [{ findRegex: '/a/g', replaceString: 'b' }] })
 assert.deepEqual(result.chat.variables, { globalFlag: true })
 assert.deepEqual(result.chat.tavernPluginMetadata, { pluginKey: 7 })
 assert.deepEqual(result.chat.macroState, { userName: '旅人' })
 assert.deepEqual(result.chat.messages[199].variables, [{ stat_data: { n: 259 } }])
})
