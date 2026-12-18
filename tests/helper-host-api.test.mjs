import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import { helperHostHarness } from './fixtures/helper-host-harness.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))

test('结算上下文重读使用新事件，延时写入仍归属原结算事件', async () => {
  const initial = { chatId: 'chat', stateRevision: 1, lifecycleRevision: 1, messages: [], chatVariables: { count: 1 } }
  const h = helperHostHarness(initial), w = h.window
  const counts = []
  const oldEvent = 'mvu-work:old', newEvent = 'mvu-work:new'
  const deliver = eventId => h.receive({ type: 'dsh-tavern-helper-event', eventId, name: 'MESSAGE_RECEIVED' })
  w.eventOn('MESSAGE_RECEIVED', () => { counts.push(w.getVariables({ type: 'chat' }).count) })

  deliver(oldEvent)
  await tick()
  assert.deepEqual(counts, [1])
  h.receive({ type: 'dsh-tavern-helper-context', contextDelta: {
    version: 2, kind: 'dispatch', chatId: initial.chatId, lifecycleRevision: 1, baseRevision: 2, stateRevision: 3,
    eventId: newEvent, messageCount: 0, messages: []
  } })
  deliver(newEvent)
  const read = h.calls().at(-1)
  assert.equal(read.method, 'getTavernHelperContext')
  assert.equal(read.args.eventId, newEvent)
  assert.equal(read.eventId, newEvent)
  await tick()
  assert.deepEqual(counts, [1], '新事件等待自己的上下文')

  h.reply(read, { context: { ...initial, stateRevision: 3, chatVariables: { count: 2 }, transaction: { eventId: newEvent, sequence: 0 } } })
  await tick()
  assert.deepEqual(counts, [1, 2])

  h.receive({ type: 'dsh-tavern-helper-context', contextDelta: {
    version: 2, kind: 'committed', chatId: initial.chatId, lifecycleRevision: 1, baseRevision: 4, stateRevision: 5
  } })
  const committed = h.calls().at(-1)
  assert.equal(committed.method, 'getTavernHelperContext')
  assert.equal(committed.eventId, '', '已提交上下文读取不沿用上个结算事件')
  h.reply(committed, { context: { ...initial, stateRevision: 5, chatVariables: { count: 2 } } })
  await tick()

  const lateWrite = w.insertVariables({ count: 3 }, { type: 'chat' })
  const write = h.calls().at(-1)
  assert.equal(write.method, 'updateTavernHelperVariables')
  assert.equal(write.eventId, newEvent, '迟到写入仍携带已完成事件，留给宿主拒绝')
  h.reply(write, '事件已经结束', false)
  await assert.rejects(lateWrite, /事件已经结束/)
})

test('a detached callback updates and binds only its own visible buttons', async () => {
  const { window: w, sent } = helperHostHarness({}, { scripts: [
    { id: 'a', buttons: [{ name: 'Hidden', visible: false }] },
    { id: 'b', buttons: [{ name: 'Story', visible: true }] },
    { id: 'off', buttonsEnabled: false, buttons: [{ name: 'Off', visible: true }] }
  ] })
  w.__dshTavernHelperSetCurrentScript('a')
  const bind = vm.runInNewContext(`() => {
    appendInexistentScriptButtons([{ name: 'Story', visible: true }]);
    const name = getButtonEvent('Story');
    eventOn(name, () => { window.pressed = true; });
    return name;
  }`, w, { filename: 'dsh-tavern-script:b' })
  const name = bind()
  const receipt = sent.at(-1)
  assert.deepEqual(Object.keys(receipt.buttons), ['b'])
  assert.equal(receipt.buttons.b[0].button_id, name)
  assert.equal(receipt.buttons.b.length, 1)
  assert.equal(receipt.scripts.find(script => script.id === 'b').names[0], name)
  await w.eventEmit(name)
  assert.equal(w.pressed, true)
})

test('变量合并写入等待宿主保存，拒绝及过期结果均向插件报错', async () => {
  for (const method of ['insertVariables', 'insertOrAssignVariables']) {
    const run = helperHostHarness({ chatVariables: { old: 1 } }), w = run.window
    let settled = false
    const pending = w.TavernHelper[method]({ added: 2 }, { type: 'chat' }).then(value => { settled = true; return value })
    await tick()
    assert.equal(settled, false)
    assert.equal(w.getVariables({ type: 'chat' }).added, undefined)
    run.reply(run.calls()[0], { updated: true })
    assert.equal((await pending).added, 2)
    assert.equal(w.getVariables({ type: 'chat' }).added, 2)
    const failed = w[method]({ bad: 3 }, { type: 'chat' })
    run.reply(run.calls()[1], '保存失败', false)
    await assert.rejects(failed, /保存失败/)
    assert.equal(w.getVariables({ type: 'chat' }).bad, undefined)
    const stale = w[method]({ bad: 4 }, { type: 'chat' })
    run.reply(run.calls()[2], { stale: true, updated: false })
    await assert.rejects(stale, /未保存/)
  }
})

for (const outcome of ['pending', 'failed']) test('其他脚本的提示词写入不阻塞或污染 CHAT_CHANGED：' + outcome, async () => {
  const h = helperHostHarness(), w = h.window
  w.__dshTavernHelperSetCurrentScript('a')
  w.injectPrompts([{ id: 'a-prompt', content: 'test' }])
  const write = h.calls()[0]
  if (outcome === 'failed') { h.reply(write, 'write A failed', false); await tick() }
  w.__dshTavernHelperSetCurrentScript('b')
  w.eventOn('CHAT_CHANGED', () => {})
  h.receive({ type: 'dsh-tavern-helper-event', eventId: 'b-event', name: 'CHAT_CHANGED', args: ['chat'] })
  await tick()
  const completed = h.sent.find(item => item.type === 'dsh-tavern-helper-event-complete' && item.eventId === 'b-event')
  assert.ok(completed, 'B 必须独立完成，不等待 A 的写入')
  assert.equal(completed.error, undefined)
  if (outcome === 'pending') { h.reply(write, { updated: true }); await tick() }
})

for (const fails of [false, true]) test('事件等待自己的提示词持久化，并保留失败归属：' + fails, async () => {
  const h = helperHostHarness(), w = h.window
  w.__dshTavernHelperSetCurrentScript('b')
  w.eventOn('CHAT_CHANGED', () => { w.injectPrompts([{ id: 'b-prompt', content: 'test' }]) })
  h.receive({ type: 'dsh-tavern-helper-event', eventId: 'own-event', name: 'CHAT_CHANGED', args: ['chat'] })
  await tick()
  assert.equal(h.sent.some(item => item.type === 'dsh-tavern-helper-event-complete'), false)
  h.reply(h.calls()[0], fails ? 'write B failed' : { updated: true }, !fails)
  await tick()
  const result = h.sent.find(item => item.type === 'dsh-tavern-helper-event-complete')
  assert.ok(result)
  if (fails) { assert.equal(result.scriptId, 'b'); assert.match(result.error, /write B failed/) }
  else assert.equal(result.error, undefined)
})

for (const frozen of [false, true]) test('nested script errors retain the failing owner through an outer host event: ' + frozen, async () => {
  const run = helperHostHarness(), w = run.window
  const original = new Error('chat-variable-host-adapter-not-configured')
  if (frozen) Object.freeze(original)
  w.__dshTavernHelperSetCurrentScript('b')
  w.eventOn('inner', async () => { await tick(); throw original })
  w.__dshTavernHelperSetCurrentScript('a')
  w.eventOn('outer', () => w.eventEmit('inner'))
  run.receive({ type: 'dsh-tavern-helper-event', name: 'outer', eventId: 'nested', args: [] })
  await tick(); await tick()
  const receipt = run.sent.find(x => x.type === 'dsh-tavern-helper-event-complete' && x.eventId === 'nested')
  assert.equal(receipt.scriptId, 'b')
  assert.equal(receipt.error, original.message)
})

test('SillyTavern.getContext().getOneCharacter refreshes current character and matches by avatar, path, or <name>.png', async () => {
  const cardPath = String.raw`C:\DSH\cards\道渊v5.6.json`
  const initial = {
    chatId: 'chat-char', stateRevision: 1, lifecycleRevision: 1, messages: [],
    characterName: '道渊',
    character: { name: '道渊', path: cardPath, data: { name: '道渊', description: 'v1' } }
  }
  const h = helperHostHarness(initial), ctx = h.window.SillyTavern.getContext()
  const target = ctx.characters[ctx.characterId].avatar
  assert.equal(target, cardPath)
  assert.equal(h.window.TavernHelper.getCurrentCharacterId(), target)

  const pending = ctx.getOneCharacter(target)
  const read = h.calls().at(-1)
  assert.equal(read.method, 'getTavernHelperContext')
  const updated = {
    ...initial, stateRevision: 2,
    character: { ...initial.character, avatar: cardPath, data: { name: '道渊', description: 'v2' } }
  }
  h.reply(read, { context: updated })
  const refreshed = await pending
  assert.equal(refreshed.data.description, 'v2')
  const characterId = h.window.TavernHelper.getCurrentCharacterId()
  assert.equal(target, characterId, 'the Workshop target still identifies the same card')
  assert.equal(refreshed.avatar, characterId)
  assert.equal(refreshed.path, cardPath)
  assert.equal(ctx.characters[0].data.description, 'v2')
  assert.equal((await h.window.TavernHelper.getCharacter(characterId)).description, 'v2')

  const opened = { ...updated, character: { ...updated.character, avatar: 'explicit.png' } }
  for (const lookup of ['explicit.png', cardPath, '道渊.png', undefined]) {
    const read = ctx.getOneCharacter(lookup)
    h.reply(h.calls().at(-1), { context: opened })
    assert.equal((await read).avatar, 'explicit.png')
  }
  assert.equal(h.window.TavernHelper.getCurrentCharacterId(), 'explicit.png')
  assert.equal(h.window.TavernHelper.getCharData('道渊.png').name, '道渊')

  const otherPending = ctx.getOneCharacter('other-card.png')
  h.reply(h.calls().at(-1), { context: opened })
  assert.equal(await otherPending, undefined)
})

test('role lookup detects a switch to a different card with the same name', async () => {
  const initial = {
    chatId: 'chat-char', stateRevision: 1, lifecycleRevision: 1, messages: [],
    characterName: '道渊', character: { name: '道渊', path: 'cards/道渊.json' }
  }
  const { window: w, receive, reply, calls } = helperHostHarness(initial)
  const ctx = w.SillyTavern.getContext()
  const before = ctx.characters[ctx.characterId].avatar
  assert.equal(w.TavernHelper.getCurrentCharacterId(), before)

  const pending = ctx.getOneCharacter(before)
  const switched = {
    ...initial, chatId: 'chat-other', lifecycleRevision: 2,
    character: { ...initial.character, path: 'cards/副本/道渊.json' }
  }
  receive({ type: 'dsh-tavern-helper-context', context: switched })
  reply(calls().at(-1), { context: initial })
  assert.equal(await pending, undefined)
  assert.notEqual(w.TavernHelper.getCurrentCharacterId(), before)
  assert.equal(w.TavernHelper.getCurrentCharacterId(), ctx.characters[ctx.characterId].avatar)
})

test('legacy character data with only a name still exposes the same avatar and ID', async () => {
  const state = { characterName: '道渊', character: { data: { name: '道渊' } }, messages: [] }
  const h = helperHostHarness(state), ctx = h.window.SillyTavern.getContext()
  const target = ctx.characters[ctx.characterId].avatar
  assert.equal(target, '道渊.png')
  assert.equal(h.window.TavernHelper.getCurrentCharacterId(), target)
  const pending = ctx.getOneCharacter(target)
  h.reply(h.calls().at(-1), { context: state })
  assert.equal((await pending).data.name, '道渊')
})

test('a bounded context refresh keeps the original card identity with a new resource revision', async () => {
  const path = 'cards/道渊.json'
  const state = { chatId: 'chat-char', stateRevision: 1, characterName: '道渊', character: { name: '道渊', path }, messages: [] }
  const { window: w, reply, calls } = helperHostHarness(state, {
    XMLHttpRequest: class {
      open(method, url) { assert.equal(new URL(url).searchParams.get('cap'), 'revision-2') }
      send() {
        this.status = 200
        this.responseText = JSON.stringify({ kind: 'card', revision: 2, value: { name: '道渊', path, description: 'refreshed' } })
      }
    }
  })
  const ctx = w.SillyTavern.getContext()
  const target = ctx.characters[ctx.characterId].avatar
  const pending = ctx.getOneCharacter(target)
  reply(calls().at(-1), { contextWindow: {
    historyWindow: { from: 0, to: -1, messageCount: 0 },
    tavernHelper: { ...state, stateRevision: 2, characterResourceAccess: { kind: 'card', revision: 2, token: 'revision-2' } }
  } })
  const refreshed = await pending
  assert.equal(refreshed.data.description, 'refreshed')
  assert.equal(w.TavernHelper.getCurrentCharacterId(), target)
  assert.equal(refreshed.avatar, target)
})

test('SillyTavern.getContext().reloadCurrentChat is exposed and syncs latest chat context', async () => {
  const initial = {
    chatId: 'chat-reload', stateRevision: 1, lifecycleRevision: 1,
    messages: [{ message_id: 0, role: 'assistant', message: 'before', pluginData: {}, swipes: ['before'], swipe_id: 0, swipes_data: [{}] }],
    chatMetadata: { stage: 'old' }
  }
  const h = helperHostHarness(initial), ctx = h.window.SillyTavern.getContext()
  assert.equal(typeof ctx.reloadCurrentChat, 'function')

  const pending = ctx.reloadCurrentChat()
  const read = h.calls().at(-1)
  assert.equal(read.method, 'getTavernHelperContext')
  h.reply(read, { context: {
    ...initial, stateRevision: 2,
    messages: [{ message_id: 0, role: 'assistant', message: 'after', pluginData: {}, swipes: ['after'], swipe_id: 0, swipes_data: [{}] }],
    chatMetadata: { stage: 'new' }
  } })
  await pending
  assert.equal(ctx.chat[0].mes, 'after')
  assert.equal(ctx.chatMetadata.stage, 'new')
})
