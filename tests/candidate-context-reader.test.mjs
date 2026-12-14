import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createCandidateContextReader} from '../tavern-plugin/lib/domain/candidate-context-reader.js'
import {createChatJournalStore} from '../tavern-plugin/lib/domain/chat-journal-store.js'
import {createChatPersistence} from '../tavern-plugin/lib/domain/chat-persistence.js'

test('native candidate projection leaves large card scripts and historic bodies unread',async t=>{
 const root=await mkdtemp(join(tmpdir(),'candidate-context-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const p=createChatPersistence({store:createChatJournalStore({dataRoot:root,newConversations:true})})
 await p.write({id:'c',sessionId:'s',mode:'story',backgroundConfigVersion:1,conversationFeaturesVersion:1,
  cardDefinitionSnapshot:{name:'Test',description:'setting',extensions:{script:'x'.repeat(4*1024*1024)}},
  openingWorldbookSnapshot:{version:1,document:null},
  guides:[{text:'下一组候选留一点悬念'}],
  messages:Array.from({length:150},(_,i)=>({role:'assistant',text:i<110?'old'.repeat(10000):'recent '+i,variables:[{hp:i}]}))})
 const windows=[]
 const reader=createCandidateContextReader({headerForSession:async()=>({id:'c'}),readChat:async()=>{throw Error('full Chat read')},readWindow:async(id,options)=>{windows.push(options);return p.readWindow(id,options)}})
 const chat=await reader.forSession('s')
 assert.equal(windows.length,1)
 assert.equal(chat.messages.length,32)
 assert.deepEqual(chat.guides,[{text:'下一组候选留一点悬念'}])
 assert.equal(chat.messages.at(-1).text,'recent 149')
 assert.deepEqual(chat.cardDefinitionSnapshot,{name:'Test',description:'setting'})
 chat.messages.at(-1).text='changed'
 assert.equal((await reader.read('c')).messages.at(-1).text,'recent 149')
 assert.equal((await p.read('c')).messages.length,150)
})

test('worldbook prewarm reads only the latest assistant identity even when the save has no variable snapshots', async t => {
 const root = await mkdtemp(join(tmpdir(), 'candidate-worldbook-context-'))
 t.after(() => rm(root, { recursive: true, force: true }))
 const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
 await persistence.write({
  id: 'game', sessionId: 's', mode: 'story', cardPath: 'cards/test.json',
  cardDefinitionSnapshot: { name: 'Test' }, openingWorldbookSnapshot: { version: 1, document: null },
  messages: [
    ...Array.from({ length: 512 }, (_, turn) => ({ role: turn === 511 ? 'user' : 'assistant', turn, text: 'story ' + turn })),
    { role: 'assistant', turn: 512, text: '', placeholder: true }
  ]
 })
 const windows = []
 const reader = createCandidateContextReader({
  headerForSession: async () => ({ id: 'game' }),
  readChat: async () => assert.fail('worldbook prewarm should not read a whole Chat'),
  readWindow: (id, options) => { windows.push(options); return persistence.readWindow(id, options) }
 })
 const chat = await reader.worldbookForSession('s')
 assert.equal(windows.length, 1)
 assert.equal(windows[0].limit, 32)
 assert.deepEqual(windows[0].messageFields, ['role', 'turn', 'placeholder', 'regenerationDiscarded'])
 assert.deepEqual(chat.messages, [{ role: 'assistant', turn: 510 }])
})

test('live worldbook games read bounded windows and supplement embedded character_book and player identity without full reads', async t => {
 const root = await mkdtemp(join(tmpdir(), 'candidate-live-wb-'))
 t.after(() => rm(root, { recursive: true, force: true }))
 const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
 const embeddedBook = { name: 'Card Lore', entries: [{ uid: 1, key: ['dragon'], content: 'Ancient dragon lore' }] }
 await persistence.write({
  id: 'live', sessionId: 's', mode: 'story', requestMode: 'dsh', cardPath: 'cards/dragon.json', cardName: 'Dragon',
  backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
  worldbookLibraryDigest: 'digest-live-1',
  macroState: { userName: 'Aria' },
  playerPersona: { id: 'persona-1', name: 'Aria', description: 'Traveling scholar' },
  storyGraphState: { currentNodeId: 'act-2' },
  cardDefinitionSnapshot: {
   name: 'Dragon', description: 'A fantasy world', character_book: embeddedBook,
   extensions: { script: 'x'.repeat(2 * 1024 * 1024) }
  },
  messages: Array.from({ length: 150 }, (_, i) => ({
   role: 'assistant', turn: i + 1, text: i < 110 ? 'old'.repeat(2000) : 'recent ' + (i + 1), variables: [{ stat_data: { n: i } }]
  }))
 })
 const windows = []
 const reader = createCandidateContextReader({
  headerForSession: async () => ({ id: 'live' }),
  readChat: async () => assert.fail('live worldbook game should not fall back to readChat'),
  readWindow: (id, options) => { windows.push(options); return persistence.readWindow(id, options) }
 })

 const candidateChat = await reader.forSession('s')
 assert.equal(candidateChat.messages.length, 32)
 assert.deepEqual(candidateChat.cardDefinitionSnapshot.character_book, embeddedBook)
 assert.equal(candidateChat.cardDefinitionSnapshot.extensions, undefined)
 assert.deepEqual(candidateChat.playerPersona, { id: 'persona-1', name: 'Aria', description: 'Traveling scholar' })
 assert.deepEqual(candidateChat.macroState, { userName: 'Aria' })
 assert.deepEqual(candidateChat.storyGraphState, { currentNodeId: 'act-2' })
 assert.equal(windows.length, 2)
 assert.deepEqual(windows[1].fields, ['cardDefinitionSnapshot.character_book'])
 assert.equal(windows[1].before, 0)

 const wbChat = await reader.worldbookForSession('s')
 assert.deepEqual(wbChat.messages, [{ role: 'assistant', turn: 150 }])
 assert.deepEqual(wbChat.cardDefinitionSnapshot.character_book, embeddedBook)
 assert.equal(wbChat.cardDefinitionSnapshot.extensions, undefined)
 assert.deepEqual(wbChat.macroState, { userName: 'Aria' })
 assert.deepEqual(wbChat.storyGraphState, { currentNodeId: 'act-2' })
 assert.equal(wbChat.cardName, 'Dragon')
 assert.equal(windows.length, 4)
 assert.deepEqual(windows[3].fields, ['cardDefinitionSnapshot.character_book'])
})

test('live worldbook candidate reader pages back to preserve candidate memory and variable scope', async t => {
 const root = await mkdtemp(join(tmpdir(), 'candidate-live-memory-'))
 t.after(() => rm(root, { recursive: true, force: true }))
 const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
 await persistence.write({
  id: 'mem', sessionId: 's', mode: 'story', cardPath: 'cards/test.json',
  worldbookLibraryDigest: 'digest-mem',
  cardDefinitionSnapshot: { name: 'Test', character_book: { entries: [] } },
  messages: [
   ...Array.from({ length: 10 }, (_, i) => ({ role: 'assistant', turn: i + 1, text: 'memory ' + (i + 1), variables: [{ stat_data: { n: i } }] })),
   ...Array.from({ length: 40 }, (_, i) => ({ role: 'user', turn: 11 + i, text: 'action ' + i })),
   { role: 'assistant', turn: 51, text: 'latest 1' },
   { role: 'assistant', turn: 52, text: 'latest 2' }
  ]
 })
 const reader = createCandidateContextReader({
  headerForSession: async () => ({ id: 'mem' }),
  readChat: async () => assert.fail('should page back at the same version instead of reading full chat'),
  readWindow: (id, options) => persistence.readWindow(id, options)
 })
 const chat = await reader.forSession('s')
 assert.equal(chat.messages.length, 52)
 assert.equal(chat.messages[0].text, 'memory 1')
 assert.equal(chat.messages.at(-1).text, 'latest 2')
})

test('candidate reader falls back to readChat on legacy saves, non-v1 snapshots, or version mismatch', async () => {
 const fullChat = { id: 'c', sessionId: 's', mode: 'story', messages: [{ role: 'assistant', turn: 1, text: 'full' }] }
 const scenarios = [
  { name: 'legacy-without-digest', first: { chat: { id: 'c', cardPath: 'cards/t.json', cardDefinitionSnapshot: { name: 'T' }, messages: [] }, from: 0, revision: 1 } },
  { name: 'legacy-non-v1-snapshot', first: { chat: { id: 'c', cardPath: 'cards/t.json', cardDefinitionSnapshot: { name: 'T' }, openingWorldbookSnapshot: { version: 0, document: null }, worldbookLibraryDigest: 'abc', messages: [] }, from: 0, revision: 1 } },
  { name: 'supplement-version-mismatch', first: { chat: { id: 'c', cardPath: 'cards/t.json', cardDefinitionSnapshot: { name: 'T' }, worldbookLibraryDigest: 'abc', messages: [{ role: 'assistant', turn: 1, text: 'hi', variables: [{}] }] }, from: 0, revision: 1, stamp: 'native:' + 'a'.repeat(64) }, second: { chat: { cardDefinitionSnapshot: {} }, from: 0, revision: 2, stamp: 'native:' + 'b'.repeat(64) } },
  { name: 'supplement-evicted-revision', first: { chat: { id: 'c', cardPath: 'cards/t.json', cardDefinitionSnapshot: { name: 'T' }, worldbookLibraryDigest: 'abc', messages: [{ role: 'assistant', turn: 1, text: 'hi', variables: [{}] }] }, from: 0, revision: 1 }, secondError: Object.assign(new Error('not found'), { code: 'DSH_TAVERN_REVISION_NOT_FOUND' }) },
  { name: 'paging-version-mismatch', first: { chat: { id: 'c', cardPath: 'cards/t.json', cardDefinitionSnapshot: { name: 'T' }, openingWorldbookSnapshot: { version: 1, document: null }, messages: [{ role: 'user', text: 'u' }] }, from: 10, revision: 1, stamp: 'native:' + 'a'.repeat(64) }, second: null }
 ]
 for (const scenario of scenarios) {
  for (const method of ['forSession', 'worldbookForSession']) {
   let fullReads = 0, calls = 0
   const reader = createCandidateContextReader({
    headerForSession: async () => ({ id: 'c' }),
    readWindow: async () => {
     calls++
     if (calls === 1) return structuredClone(scenario.first)
     if (scenario.secondError) throw scenario.secondError
     return scenario.second ? structuredClone(scenario.second) : null
    },
    readChat: async () => { fullReads++; return fullChat }
   })
   const result = await reader[method]('s')
   assert.equal(result, fullChat, `${scenario.name} (${method})`)
   assert.equal(fullReads, 1, `${scenario.name} (${method})`)
  }
 }
})
