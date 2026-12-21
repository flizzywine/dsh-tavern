import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createBoundedHistory, storyContextMessageFields } from '../tavern-plugin/lib/domain/bounded-history.js'
import { lastTavernHelperVariables } from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import { foregroundCapabilityEntries } from '../tavern-plugin/lib/domain/foreground-capabilities.js'
import { normalizeBubbleConfig } from '../tavern-plugin/lib/domain/dialogue-bubbles.js'
import { validateJudgeConfig } from '../tavern-plugin/lib/domain/engine-judge.js'
import { activateWorldBook, historyScanDepth } from '../tavern-plugin/lib/domain/worldbook-activation.js'

function history(turns, variablesAt = () => true) {
  const messages = [{ role: 'assistant', greeting: true, text: '开场', turn: 1 }]
  for (let turn = 1; turn <= turns; turn++) {
    messages.push({ role: 'user', text: '行动 ' + turn })
    messages.push({ role: 'assistant', text: '正文 ' + turn + (turn === 3 ? ' 古钟' : ''), turn: turn + 1, swipeId: 0, swipes: ['正文'],
      ...(variablesAt(turn) ? { variables: [{ stat_data: { hp: turn }, schema: {} }] } : {}) })
  }
  return messages
}

async function store(t, chat) {
  const root = await mkdtemp(join(tmpdir(), 'bounded-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const p = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  await p.write({ id: 'c', sessionId: 's', mode: 'story', backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
    timeline: { schemaVersion: 1, branchId: 'b', revision: 1, checkpoints: [{ id: 'kept' }], operations: {}, participants: {} }, ...chat }, { source: 'create' })
  const windows = []
  const bounded = createBoundedHistory({ links: async () => ({ s: 'c' }), readWindow: (id, options) => { windows.push(options); return p.readWindow(id, options) }, pageSize: 10 })
  return { p, bounded, windows }
}

test('无变量、短历史与旧存档的边界', async t => {
  const none = await store(t, { messages: history(100, () => false) })
  const selected = await none.bounded.forSession('s', { storyRows: 3, lastVariables: true })
  assert.ok(selected.from > 0)
  assert.equal(lastTavernHelperVariables(selected.chat.messages), undefined)
  const short = await store(t, { messages: history(3) })
  assert.equal((await short.bounded.forSession('s', { storyRows: 50 })).from, 0)
  const legacy = await store(t, { messages: history(3), timeline: { schemaVersion: 1, operations: { old: { kind: 'body', status: 'foreground-completed' } } } })
  assert.equal(await legacy.bounded.forSession('s', {}), undefined)
  assert.equal(await none.bounded.forSession('s', { storyRows: Infinity }), undefined)
  const capped = createBoundedHistory({ links: async () => ({ s: 'c' }), readWindow: none.p.readWindow, pageSize: 10, maxRows: 40 })
  assert.equal(await capped.forSession('s', { storyRows: 150 }), undefined)
})

test('story projection preserves scan, plugin text, selected variables and foreground judge across pages', async t => {
  const messages = history(40, turn => turn === 7)
  Object.assign(messages[14], { swipeId: 2, swipes: ['a', 'b', 'c'], variables: [{stat_data:{hp:1}}, null, {stat_data:{hp:7}}] })
  Object.assign(messages.at(-1), {text:'display-body', sourceText:'source-body', projectionText:'plugin-body',
    stagePlaybackV1:{archive:'unread-playback'.repeat(20000)},
    stageDirectionAssetPacks:{entries:['unread-direction'.repeat(20000)],stats:{judge:{probabilities:[['figure:pack_guest/figure_guest',.9]]}}}})
  const h = await store(t, { messages })
  const need = {storyRows:25,lastAssistant:true,lastVariables:true,include:[1]}
  const full = await h.bounded.forSession('s', need)
  h.windows.length = 0
  const selected = await h.bounded.forSession('s', {...need,messageFields:storyContextMessageFields})
  assert.ok(h.windows.length > 3, 'backward pages, world-index floor and named floor are exercised')
  assert.ok(h.windows.every(window => window.messageFields === storyContextMessageFields))
  assert.deepEqual(lastTavernHelperVariables(selected.chat.messages), {stat_data:{hp:7}})
  assert.deepEqual(lastTavernHelperVariables(selected.chat.messages), lastTavernHelperVariables(full.chat.messages))
  const latest = selected.chat.messages.at(-1)
  assert.equal(latest.projectionText, 'plugin-body')
  assert.equal(latest.text, 'display-body')
  assert.equal(latest.sourceText, 'source-body')
  assert.equal(latest.stagePlaybackV1, undefined)
  assert.equal(latest.stageDirectionAssetPacks.entries, undefined)
  const worldBook = {view:{raw:{scan_depth:2},entries:[{ref:'source',enabled:true,primaryKeys:['source-body'],content:'recalled'}]}}
  const recall = chat => activateWorldBook({worldBook,entries:worldBook.view.entries,chat,userText:'continue',isCoolingDown:()=>false,random:()=>0})
  assert.deepEqual(recall(selected.chat), recall(full.chat))
  assert.deepEqual(recall(selected.chat).entries.map(entry=>entry.ref), ['source'])
  const config = normalizeBubbleConfig({enabled:true,characters:[{alias:'actor_guest',name:'Guest',ref:{packId:'pack_guest',figureId:'figure_guest'},recall:{mode:'keyword'},emotions:[{id:'calm',label:'Calm'}]}]})
  const options = {judge:validateJudgeConfig({provider:'jev',threshold:.6,capPerKind:1})}
  assert.ok(foregroundCapabilityEntries(config,selected.chat,options).length > 0)
  assert.deepEqual(foregroundCapabilityEntries(config,selected.chat,options),foregroundCapabilityEntries(config,full.chat,options))
  latest.stageDirectionAssetPacks.stats.judge.probabilities[0][1]=0
  assert.equal((await h.bounded.forSession('s',need)).chat.messages.at(-1).stageDirectionAssetPacks.stats.judge.probabilities[0][1],.9)
  assert.ok(full.chat.messages.at(-1).stagePlaybackV1.archive, 'non-story hooks retain full messages')
})

test('story preparation projects the fields it needs without reading unrelated payloads', async t => {
  const messages = history(5)
  Object.assign(messages[9], { ts: 123, native: true, placeholder: true, tavernHidden: true, source: { kind: 'user', rpcId: 'r1' } })
  Object.assign(messages[10], { damperState: [{ intimacy_trust: 80 }], stagePlaybackV1: { archive: 'unused' } })
  const h = await store(t, { messages })
  const need = { storyRows: 25, lastAssistant: true, lastVariables: true }
  const { chat } = await h.bounded.forSession('s', { ...need, messageFields: storyContextMessageFields })
  const { ts, native, placeholder, tavernHidden } = chat.messages[9]
  assert.deepEqual({ ts, native, placeholder, tavernHidden }, { ts: 123, native: true, placeholder: true, tavernHidden: true })
  assert.deepEqual(chat.messages[10].damperState, [{ intimacy_trust: 80 }])
  assert.equal(chat.messages[10].stagePlaybackV1, undefined)
  const index = await readFile(new URL('../tavern-plugin/lib/index.js', import.meta.url), 'utf8')
  const body = index.slice(index.indexOf('async function storyContext('), index.indexOf('async function storyContext(') + 600)
  assert.match(body, /messageFields: storyContextMessageFields/)
})

test('worldbook files can read the latest assistant turn without reading archived prose or variables', async t => {
  const h = await store(t, {
    cardPath: 'cards/example.json',
    worldBookVirtualState: { scope: 's' },
    messages: [...history(20), { role: 'user', text: '下一轮' }]
  })
  const { chat } = await h.bounded.forSession('s', {
    lastAssistant: true, headerFields: ['cardPath', 'worldBookVirtualState'], messageFields: ['role', 'turn']
  })
  assert.equal(chat.cardPath, 'cards/example.json')
  assert.deepEqual(chat.worldBookVirtualState, { scope: 's' })
  assert.equal(chat.timeline.checkpoints, undefined)
  assert.deepEqual(chat.messages.findLast(row => row?.role === 'assistant'), { role: 'assistant', turn: 21 })
  assert.equal(h.windows.length, 1)
  assert.equal(h.windows[0].limit, 10)
})
