import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createPlayWorldBook } from '../tavern-plugin/lib/domain/play-world-book.js'
import { installWorldbookHost, worldbookFileWindow } from '../tavern-plugin/lib/host/worldbook.js'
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


test('受管世界书读取在同一快照定位变量楼层，不拖入长历史正文', async t => {
  const messages = history(150, turn => turn === 7)
  Object.assign(messages[14], { swipeId: 1, swipes: ['a', 'b'], variables: [{ stat_data: { hp: 1 } }, { stat_data: { hp: 7 } }] })
  const h = await store(t, { messages })
  const selected = await h.bounded.forSession('s', worldbookFileWindow(true))
  assert.deepEqual(lastTavernHelperVariables(selected.chat.messages), { stat_data: { hp: 7 } })
  assert.equal(h.windows.length, 2)
  assert.equal(h.windows[1].revision, selected.revision)
  assert.equal(h.windows[1].stamp, selected.stamp)
  assert.equal(selected.chat.messages[14].text, undefined)
  assert.equal(selected.chat.messages[100], undefined)
  assert.equal(selected.chat.messages.at(-1).text, undefined)
  assert.deepEqual(worldbookFileWindow(false).messageFields, ['role', 'turn'])
})

function actionPair(messages, turn, requestId, owner = 'policy') {
  messages[turn * 2 - 1].playerActionId = requestId
  Object.assign(messages[turn * 2], {
    playerAction: { owner, requestId, name: 'step', data: { turn }, prompt: 'NOT_FOR_GATE' },
    mvu: { pending: false, receipt: { status: 'updated' } }
  })
}

async function gateEvidence(chat, readWindow) {
  const seen = []
  const entries = [{ ref: 'entry:0', enabled: true, content: 'SECRET', rawEntry: { extensions: { dsh_read_gate: 'policy' } } }]
  const play = createPlayWorldBook({
    worldBooks: { bound: async () => ({ view: { entries } }) }, readWindow,
    worldbookGates: async () => ['policy', 'other'].map(owner => ({ owner, fn(context) {
      seen.push({ owner, ...context })
      return {}
    } }))
  })
  await play.playWorldBook(chat, {})
  await play.mvuUpdateRules(chat, {}, {})
  await play.playWorldBook(chat, {}, { lookup: true })
  return seen
}

test('同版稀疏历史仅向受管行判定方提供本插件配对并已结算的行动', async t => {
  const messages = history(252, turn => turn === 250)
  actionPair(messages, 2, 'first')
  actionPair(messages, 3, 'other-id', 'other')
  actionPair(messages, 250, 'last')
  messages.at(-1).mvu = { pending: true }
  messages.push({ role: 'user', text: 'next' }) // split the third action pair across two storage pages
  const h = await store(t, { messages })
  const selected = await h.bounded.forSession('s', worldbookFileWindow(true))
  const calls = []
  const seen = await gateEvidence(selected.chat, async (id, options) => {
    calls.push(options)
    return h.p.readWindow(id, options)
  })
  const own = seen.filter(c => c.owner === 'policy')
  assert.deepEqual(own.map(c => c.stage), ['foreground', 'settlement', 'foreground'])
  for (const c of own) {
    assert.deepEqual(c.statData, { hp: 250 })
    assert.deepEqual(c.committedActions, [
      { name: 'step', requestId: 'first', data: { turn: 2 } },
      { name: 'step', requestId: 'last', data: { turn: 250 } }
    ])
  }
  assert.ok(seen.filter(c => c.owner === 'other').every(c => !('committedActions' in c)))
  assert.doesNotMatch(JSON.stringify(seen), /NOT_FOR_GATE|other-id|SECRET/)
  assert.ok(calls.length >= 2 && calls.every(call => call.revision === selected.revision &&
    !call.messageFields.some(key => ['text', 'variables', 'playerAction', 'swipes'].includes(key))))
  const dense = await gateEvidence({ id: 'c', sessionId: 's', messages })
  assert.doesNotMatch(JSON.stringify(dense[0].chat), /NOT_FOR_GATE|other-id/)
  const missing = await gateEvidence(selected.chat, async () => null)
  assert.equal(missing[0].committedActions, null)
})

test('行动凭据区分空链和错配、重复、待结算或失败的链', async () => {
  const proof = async messages => (await gateEvidence({ messages, id: 'c', sessionId: 's' }))[0].committedActions
  assert.deepEqual(await proof(history(1)), [])
  const messages = history(2)
  actionPair(messages, 1, 'r')
  actionPair(messages, 2, 'r')
  assert.equal(await proof(messages), null)
  messages[3].playerActionId = 'different'
  assert.equal(await proof(messages), null)
  actionPair(messages, 2, 'second')
  messages[4].mvu.pending = true
  assert.equal(await proof(messages), null)
  messages[4].mvu = { pending: false, receipt: { status: 'error' } }
  assert.equal(await proof(messages), null)
})

test('按需文件：同版行动凭据参与授权，读取途中卸载或后台换绑均不交付', async t => {
  const messages = history(120, turn => turn === 7)
  actionPair(messages, 7, 'saved')
  const h = await store(t, { messages, cardPath: 'cards/example.json' })
  const directory = await mkdtemp(join(tmpdir(), 'action-gate-'))
  const hooks = new Map(), dispose = []
  t.after(async () => { for (const stop of dispose.reverse()) stop(); await rm(directory, { recursive: true, force: true }) })
  let parentSessionId = 's', enabled = true
  const agent = { session: { id: 'worker' } }
  const entries = [{ ref: 'entry:0', sourceUid: 7, title: 'Record', content: 'BODY', enabled: true,
    rawEntry: { extensions: { dsh_read_gate: 'policy' } } }]
  const gate = { owner: 'policy', id: 1, fn: ({ committedActions, statData, entries }) => {
    const target = entries.find(entry => entry.readGated && entry.sourceUid === 7)
    return target && committedActions?.[0]?.data.turn === statData?.hp ? { [target.ref]: { read: true } } : {}
  } }
  const read = async (id, managed) => (await h.bounded.forSession(id, worldbookFileWindow(managed)))?.chat
  const host = installWorldbookHost({
    effect: register => dispose.push(register()), on: (key, fn) => hooks.set(key, fn),
    get: () => ({ register() {}, get: name => name === 'query_lorebook' })
  }, {
    directory, templates: {}, worldBooks: { bound: async () => ({ view: { entries } }) },
    worldbookGates: async () => enabled ? [gate] : [], readChatCard: async () => ({}),
    readChat: id => read(id, false), readGateChat: id => read(id, true), readWindow: h.p.readWindow,
    readHeader: async id => id === 's' ? (await h.p.readSlice('c', [], ['id', 'sessionId', 'mode', '_storageRevision'])).chat : null,
    getBackground: () => ({ owns: () => true, activeRequestContext: () => ({ parentSessionId }) })
  })
  const lookup = { scope: agent }
  const { path } = (await host.files.listFiles({}, lookup)).files[0]
  const native = change => hooks.get('tools/execute')({ name: 'read', agent, arguments: { file_path: path } }, async () => {
    const text = await readFile(path, 'utf8')
    change()
    return text
  })
  assert.match(await native(() => {}), /BODY/)
  await assert.rejects(native(() => { enabled = false }), /no longer available/)
  enabled = true
  await assert.rejects(native(() => { gate.id++ }), /no longer available/)
  gate.id--
  await assert.rejects(native(() => { parentSessionId = 'other' }), /no longer available/)
})

test('同一投影只读一次行动页；一个插件配对失败不抹去另一个的有效行动', async t => {
  const messages = history(3)
  actionPair(messages, 1, 'valid')
  actionPair(messages, 2, 'bad', 'other')
  messages[3].playerActionId = 'mismatch'
  const h = await store(t, { messages })
  const { chat } = await h.bounded.forSession('s', worldbookFileWindow(true))
  let pages = 0
  const seen = new Map()
  const owners = ['other', 'policy']
  const entries = owners.map((owner, index) => ({ ref: `entry:${index}`, enabled: true, content: 'body',
    rawEntry: { extensions: { dsh_read_gate: owner } } }))
  const play = createPlayWorldBook({
    worldBooks: { bound: async () => ({ view: { entries } }) },
    readWindow: (...args) => { pages++; return h.p.readWindow(...args) },
    worldbookGates: async () => owners.map(owner => ({ owner, fn({ committedActions }) {
      seen.set(owner, committedActions)
      return {}
    } }))
  })
  await play.playWorldBook(chat, {}, { lookup: true })
  assert.equal(seen.get('other'), null)
  assert.deepEqual(seen.get('policy'), [{ name: 'step', requestId: 'valid', data: { turn: 1 } }])
  assert.equal(pages, 1)
})

test('同一插件的回调各获独立行动副本，不把另一插件的记录带进来', async () => {
  const messages = history(2)
  actionPair(messages, 1, 'one')
  actionPair(messages, 2, 'two', 'other')
  const entries = ['policy', 'other'].map((owner, index) => ({ ref: `entry:${index}`, enabled: true,
    rawEntry: { extensions: { dsh_read_gate: owner } } }))
  const seen = []
  const play = createPlayWorldBook({
    worldBooks: { bound: async () => ({ view: { entries } }) },
    worldbookGates: async () => ['policy', 'other', 'policy'].map(owner => ({ owner, fn({ committedActions }) {
      seen.push(committedActions.map(action => [action.requestId, action.data.turn]))
      committedActions[0].data.turn = -1
      return {}
    } }))
  })
  await play.playWorldBook({ messages, id: 'c', sessionId: 's' }, {})
  assert.deepEqual(seen, [[['one', 1]], [['two', 2]], [['one', 1]]])
  assert.equal(messages[2].playerAction.data.turn, 1)
})
