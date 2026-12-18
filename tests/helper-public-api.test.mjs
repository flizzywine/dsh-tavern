import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import { helperClient, helperHostHarness } from './fixtures/helper-host-harness.mjs'
import { stubFrameDependencyImports } from './fixtures/frame-dependency-imports.mjs'

const plain = value => JSON.parse(JSON.stringify(value))
function messageFrame(state, cardResource) {
  const listeners = [], sent = [], parent = { postMessage: value => sent.push(value) }
  const scope = { structuredClone, parent, console, addEventListener(name, listener) { if (name === "message") listeners.push(listener) } }
  if (cardResource) {
    scope.document = { baseURI: 'http://localhost/' }
    scope.URL = URL
    scope.XMLHttpRequest = class {
      open(method, url, async) {
        assert.equal(method, 'GET')
        assert.equal(new URL(url).searchParams.get('cap'), state.characterResourceAccess.token)
        assert.equal(async, false)
      }
      send() {
        const { kind, revision } = state.characterResourceAccess
        this.status = 200
        this.responseText = JSON.stringify({ kind, revision, value: cardResource })
      }
    }
  }
  scope.window = scope
  vm.createContext(scope)
  const content = cardResource ? '<script>window.SillyTavern.getContext()</script>' : '<div>card</div>'
  const html = helperClient.buildTavernFrameDocument({content, token: 'message-token', helperContext: state, turn: 1})
  for (const script of html.matchAll(/<script data-dsh-tavern-(?:helper|interactive-helper|frame-chat-context|frame-card|frame-variable-aliases)>([\s\S]*?)<\/script>/g)) {
    vm.runInContext(stubFrameDependencyImports(script[1]), scope)
  }
  return { window: scope, sent, receive(data) { for (const listener of listeners) listener({source: parent, data: {token: 'message-token', ...data}}) } }
}

test('early message frame uses the deferred character avatar for both host APIs', async () => {
  const path = String.raw`C:\DSH\cards\道渊v5.6.json`
  for (const explicitAvatar of [undefined, '道渊-v5.6.png']) {
    const { window: w } = messageFrame({
      chatId: 'game', characterName: '道渊', character: { name: '道渊', path },
      characterResourceAccess: { token: 'card-1', kind: 'card', revision: 1 }
    }, { path, avatar: explicitAvatar, data: { name: '道渊', description: '完整角色数据' } })
    const ctx = w.SillyTavern.getContext()
    const target = ctx.characters[ctx.characterId].avatar
    assert.equal(target, explicitAvatar || path)
    assert.equal(w.TavernHelper.getCurrentCharacterId(), target)
    for (const lookup of [target, path, '道渊.png']) {
      const loaded = await ctx.getOneCharacter(lookup)
      assert.equal(loaded.avatar, target)
      assert.equal(loaded.path, path)
      assert.equal(loaded.data.description, '完整角色数据')
    }
    assert.equal(await ctx.getOneCharacter('another.png'), undefined)
  }
})

const messages = [
  {message_id: 0, role: 'assistant', message: 'one', variables: {first: 1}, swipes: ['zero', 'one'], swipe_id: 1, swipes_data: [{old: 1}, {first: 1}]},
  {message_id: 1, role: 'user', message: 'hidden', is_hidden: true, variables: {}},
  {message_id: 2, role: 'assistant', message: 'last', variables: {last: 1}}
]

for (const kind of ['script', 'message']) {
  const make = state => kind === 'script' ? helperHostHarness(state) : messageFrame(state)

  test(kind + ' exposes the same SillyTavern context names, chat and events', async () => {
    const run = make({chatId: 'game', playerName: '玩家', characterName: '角色', worldbook: {name: '主世界书', entries: []}, turnMessageIds: {1: 0}, messages})
    const w = run.window, context = w.getContext()
    assert.equal(context, w.SillyTavern.getContext())
    assert.equal(context.chatId, 'game')
    assert.equal(context.getCurrentChatId(), 'game')
    assert.equal(context.name1, '玩家')
    assert.equal(context.name2, '角色')
    assert.equal(context.TavernHelper, w.TavernHelper)
    assert.equal(context.eventTypes, w.tavern_events)
    assert.equal(context.event_types, w.tavern_events)
    assert.deepEqual(plain(context.getWorldInfoNames()), ['主世界书'])
    assert.ok(Array.isArray(context.chat))
    assert.equal(context.chat.length, 3)
    assert.equal(context.chat[0].mes, 'one')
    assert.equal(context.chat[1].is_user, true)
    let emitted
    context.eventSource.on('local-context-test', value => { emitted = value })
    await context.eventSource.emit('local-context-test', 'heard')
    assert.equal(emitted, 'heard')
  })

  test(kind + ' publishes message edits only after a successful host receipt', async () => {
    const state = {chatId: 'game', lifecycleRevision: 1, stateRevision: 1, messages}
    const run = make(state), w = run.window
    function write(text) {
      const pending = w.TavernHelper.setChatMessages([{message_id: 0, message: text}])
      const call = run.sent.filter(row => row.method === 'updateTavernHelperMessages').at(-1)
      assert.equal(call.args.messages[0].message, text)
      return { pending, reply(result, ok = true) {
        if (run.reply) run.reply(call, result, ok)
        else run.receive({type: 'dsh-tavern-helper-response', requestId: call.requestId, ok, result: ok ? result : undefined, error: ok ? undefined : result})
      } }
    }
    const stale = write('stale')
    assert.equal(w.getChatMessages(0)[0].message, 'one')
    stale.reply({updated: false, stale: true, context: {...state, stateRevision: 2}})
    await assert.rejects(stale.pending, {code: 'TAVERN_HELPER_STALE'})
    const failure = write('failed')
    failure.reply('store rejected the edit', false)
    await assert.rejects(failure.pending, /store rejected the edit/)
    assert.equal(w.getChatMessages(0)[0].message, 'one')
    const unconfirmed = write('unconfirmed')
    unconfirmed.reply({updated: false})
    await assert.rejects(unconfirmed.pending, /未保存/)
    const old = write('older'), latest = write('saved')
    function saved(message, stateRevision) {
      return {updated: true, context: {...state, stateRevision, messages: [{...messages[0], message}, ...messages.slice(1)]}}
    }
    latest.reply(saved('saved', 4))
    assert.equal((await latest.pending).updated, true)
    old.reply(saved('older', 3))
    await old.pending
    assert.equal(w.getChatMessages(0)[0].message, 'saved')
    assert.equal(w.getContext().chat[0].mes, 'saved')
  })
}

for (const kind of ['script', 'message']) test(kind + ' getChatMessages supports negative ranges, visibility and upstream data fields', () => {
  const state = {messages, turnMessageIds: {1: 0}, characterName: '角色', playerName: '玩家'}
  const api = (kind === 'script' ? helperHostHarness(state) : messageFrame(state)).window.TavernHelper
  assert.deepEqual(Array.from(api.getChatMessages('-1'), row => row.message_id), [2])
  assert.deepEqual(Array.from(api.getChatMessages('-3--1', {hide_state: 'unhidden'}), row => row.message_id), [0, 2])
  assert.deepEqual(Array.from(api.getChatMessages('0-{{lastMessageId}}', {hide_state: 'hidden'}), row => row.message_id), [1])
  assert.equal(api.getChatMessages('2-0', {role: 'user'})[0].name, '玩家')
  assert.deepEqual(plain(api.getChatMessages('invalid-range')), [])
  const first = api.getChatMessages(0, {include_swipes: true})[0]
  assert.deepEqual(plain(first.data), {first: 1})
  assert.deepEqual(plain(first.extra), {})
  assert.deepEqual(plain(first.swipes_info), [{}, {}])
  first.data.first = 9
  assert.equal(api.getChatMessages(0)[0].data.first, 1)
})

for (const kind of ['script', 'message']) test(kind + ' unsupported variable scopes never fall through to message data', () => {
  const state = {messages: [{message_id: 0, variables: {keep: true}}]}
  const run = kind === 'script' ? helperHostHarness(state) : messageFrame(state), api = run.window.TavernHelper
  for (const type of ['typo']) {
    assert.throws(() => api.getVariables({type}), error => error.code === 'TAVERN_CAPABILITY_UNSUPPORTED')
    assert.throws(() => api.replaceVariables({bad: true}, {type}), error => error.code === 'TAVERN_CAPABILITY_UNSUPPORTED')
  }
  for (const type of ['preset', 'extension']) {
    assert.deepEqual(plain(api.getVariables({type})), {})
    api.replaceVariables({local: type}, {type})
    assert.deepEqual(plain(api.getVariables({type})), {local: type})
  }
  assert.deepEqual(plain(api.getVariables({type: 'message'})), {keep: true})
  assert.equal(run.sent.filter(row => row.type === 'dsh-tavern-helper-call').length, 0)
})

for (const kind of ['script', 'message']) test(kind + ' deleteVariable waits for persistence and returns the upstream result shape', async () => {
  const run = kind === 'script' ? helperHostHarness({chatVariables: {old: 1, keep: 2}}) : messageFrame({messages: [], chatVariables: {old: 1, keep: 2}})
  run.window._ = {unset: (value, key) => delete value[key]}
  const pending = run.window.TavernHelper.deleteVariable('old', {type: 'chat'})
  const call = run.sent.find(row => row.type === 'dsh-tavern-helper-call')
  assert.equal(call.method, 'updateTavernHelperVariables')
  assert.deepEqual(plain(call.args.variables), {keep: 2})
  if (run.reply) run.reply(call, {updated: true})
  else run.receive({type: 'dsh-tavern-helper-response', requestId: call.requestId, ok: true, result: {updated: true}})
  assert.deepEqual(plain(await pending), {variables: {keep: 2}, delete_occurred: true})
})

test('script deleteVariable rejects stale or failed writes instead of reporting a saved deletion', async () => {
  for (const stale of [true, false]) {
    const run = helperHostHarness({chatVariables: {keep: 1}})
    const pending = run.window.deleteVariable('keep', {type: 'chat'})
    run.reply(run.calls()[0], stale ? {updated: false, stale: true} : 'save failed', stale)
    await assert.rejects(pending, stale ? /未保存/ : /save failed/)
    assert.deepEqual(plain(run.window.getVariables({type: 'chat'})), {keep: 1})
  }
})

for (const kind of ['script', 'message']) test(kind + ' installed display/regex/event/global APIs operate on the live frame context', async () => {
  const {marked} = await import('marked')
  const state = {messages, character: {name: '角色'}, characterName: '角色', playerName: '玩家', turnMessageIds: {1: 0}, chatVariables: {gold: 7},
    regexScripts: {character: [{enabled: true, placement: [2], markdownOnly: true, findRegex: '/token/g', replaceString: '**{{char}}** {{getvar::gold}}'}]}}
  const run = kind === 'script' ? helperHostHarness(state) : messageFrame(state), w = run.window
  w.marked = marked
  assert.equal(w.TavernHelper.isCharacterTavernRegexesEnabled(), true)
  assert.equal(w.TavernHelper.formatAsDisplayedMessage('token', {message_id: 0}), '<p><strong>角色</strong> 7</p>\n')
  if (kind === 'message') {
    const nextState = {...state, stateRevision: 2, regexScripts: {character: [{enabled: true, placement: [2], markdownOnly: true, findRegex: '/token/g', replaceString: 'changed'}]}}
    run.receive({type: 'dsh-tavern-helper-context-update', update: helperClient.createTavernHelperContextUpdate(state, nextState, 1, 1)})
    assert.equal(w.formatAsDisplayedMessage('token', {message_id: 0}), '<p>changed</p>\n')
  }

  const wait = w.TavernHelper.waitGlobalInitialized('PluginReady')
  await w.TavernHelper.initializeGlobal('PluginReady', {ready: true})
  assert.equal((await wait).ready, true)
  const next = w.eventWaitOnce('local-ready')
  await w.eventEmitAndWait('local-ready', 1, 'two')
  assert.deepEqual(plain(await next), [1, 'two'])
})

for (const kind of ['script', 'message']) test(kind + ' getChatMessages and substitudeMacros resolve legacy <user>/<char> and sync chatVariables.playerName immediately', async () => {
  const state = {
    messages: [{message_id: 0, role: 'assistant', message: '晚上七点，<user>与妹妹回到了<char>里。', swipes: ['晚上七点，<user>与妹妹回到了<char>里。'], swipe_id: 0, variables: {}}],
    turnMessageIds: {1: 0},
    characterName: '别墅',
    playerName: '你',
    chatVariables: {}
  }
  const run = kind === 'script' ? helperHostHarness(state) : messageFrame(state), api = run.window.TavernHelper
  assert.equal(api.getChatMessages(0)[0].message, '晚上七点，你与妹妹回到了别墅里。')
  assert.equal(api.substitudeMacros('<user> / <char>'), '你 / 别墅')
  const pending = api.updateVariablesWith(current => ({...current, playerName: '沈砚'}), {type: 'chat'})
  assert.equal(api.getChatMessages(0)[0].message, '晚上七点，沈砚与妹妹回到了别墅里。')
  assert.equal(api.substitudeMacros('<user> / {{user}}'), '沈砚 / 沈砚')
  const call = run.sent.find(row => row.type === 'dsh-tavern-helper-call' && row.method === 'updateTavernHelperVariables')
  if (run.reply) run.reply(call, {updated: true})
  else run.receive({type: 'dsh-tavern-helper-response', requestId: call.requestId, ok: true, result: {updated: true}})
  await pending
})

for (const kind of ['script', 'message']) for (const method of ['replaceVariables', 'updateVariablesWith']) {
  test(`${kind} ${method} restores player identity when saving fails`, async () => {
    const state = { playerName: '原名', chatVariables: {}, turnMessageIds: {1: 0},
      messages: [{message_id: 0, role: 'assistant', message: '<user>', swipes: ['<user>'], swipe_id: 0, variables: {}}] }
    const run = kind === 'script' ? helperHostHarness(state) : messageFrame(state)
    const api = run.window.TavernHelper
    const next = {playerName: '未保存的新名'}
    const pending = api[method](method === 'updateVariablesWith' ? () => next : next, {type: 'chat'})
    assert.equal(api.substitudeMacros('{{user}}'), '未保存的新名', 'the synchronous optimistic render is retained')
    const call = run.sent.find(row => row.type === 'dsh-tavern-helper-call' && row.method === 'updateTavernHelperVariables')
    if (run.reply) run.reply(call, 'save failed', false)
    else run.receive({type: 'dsh-tavern-helper-response', requestId: call.requestId, ok: false, error: 'save failed'})
    await assert.rejects(pending, /save failed/)
    assert.deepEqual(plain(api.getVariables({type: 'chat'})), {})
    assert.equal(api.substitudeMacros('<user> / {{user}}'), '原名 / 原名')
    assert.equal(api.getChatMessages(0)[0].message, '原名')
  })
}
