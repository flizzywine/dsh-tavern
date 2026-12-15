import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAutoChoices, createAutoChoicesChatReader } from '../tavern-plugin/lib/domain/auto-choices.js'
import { checkBackgroundTaskMinChars, latestAssistantReply } from '../tavern-plugin/lib/domain/background-task-min-chars.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'

function harness() {
  const timers = new Set(), calls = [], errors = []
  let settings = { candidateAutoGenerate: true }
  const state = { messageId: 'reply-1', chat: {
    id: 'chat', mode: 'story', timeline: { branchId: 'branch' },
    messages: [{ role: 'assistant', turn: 1, ts: 100, text: 'A completed reply' }]
  } }
  const background = { busy: false, role: '', phase: 'idle' }
  let fail = false
  const scheduler = createAutoChoices({
    read: async () => structuredClone(state), enabled: async chat => chat?.id === 'chat' && settings.candidateAutoGenerate === true,
    activity: () => background,
    submit: async args => { calls.push(args); if (fail) throw new Error('submit failed') },
    defer: callback => { timers.add(callback); return callback }, clear: callback => timers.delete(callback),
    report: (...args) => errors.push(args)
  })
  const event = { sessionId: 'game', messageId: 'reply-1', turn: 1, reason: 'completed' }
  async function tick() {
    const batch = [...timers]; timers.clear()
    for (const callback of batch) callback()
    await new Promise(resolve => setImmediate(resolve))
  }
  return { scheduler, state, background, calls, errors, timers, event, tick,
    enable(value) { settings = { candidateAutoGenerate: value } }, fail() { fail = true } }
}

test('only live completed replies qualify: no catch-up on open, no unfinished replies, nothing observed while off', async () => {
  const h = harness()
  await h.tick()
  assert.equal(h.calls.length, 0, 'opening a chat is not a completion event')
  for (const reason of ['running', 'error', 'aborted']) await h.scheduler.completed({ ...h.event, reason })
  await h.tick()
  assert.equal(h.calls.length, 0)
  h.enable(false)
  await h.scheduler.completed(h.event)
  h.enable(true)
  await h.scheduler.completed(h.event)
  await h.tick()
  assert.equal(h.calls.length, 0, 'turning it on later does not replay a reply completed while off')
  h.state.messageId = 'reply-2'; h.state.chat.messages[0].turn = 2
  await h.scheduler.completed({ ...h.event, messageId: 'reply-2', turn: 2 })
  assert.equal(h.calls.length, 1, 'an idle completion submits at once, without waiting for a tick')
  assert.equal(h.timers.size, 0)
})

test('settlement, background activity and compaction wait, then submit once like the manual button', async () => {
  for (const mode of ['story', 'script']) {
    const h = harness(); h.state.chat.mode = mode
    h.background.role = 'settlement'; h.background.phase = 'pending'
    await h.scheduler.completed(h.event)
    await h.tick()
    assert.equal(h.calls.length, 0, 'pending settlement blocks even while not busy')
    h.background.busy = true; h.background.phase = 'running'
    await h.tick()
    h.background.role = 'worldbook'
    await h.tick()
    h.background.busy = false; h.background.phase = 'idle'
    h.state.chat.contextCompaction = { operation: { status: 'running' } }
    await h.tick()
    assert.equal(h.calls.length, 0)
    h.state.chat.contextCompaction.operation.status = 'completed'
    await h.tick()
    await h.scheduler.completed(h.event)
    await h.tick()
    assert.equal(h.calls.length, 1)
    assert.deepEqual(h.calls[0], { sessionId: 'game', messageId: 'reply-1', kind: 'candidate', guidance: '', requestId: h.calls[0].requestId })
    assert.match(h.calls[0].requestId, /^auto-choices-[a-f0-9]{64}$/)
    assert.equal(h.timers.size, 0)
  }
})

test('a max-tokens reply qualifies and does not wait for other foreground work', async () => {
  const h = harness()
  h.state.running = true
  h.state.director = { status: 'running' }
  await h.scheduler.completed({ ...h.event, reason: 'max-tokens' })
  assert.equal(h.calls.length, 1)
  assert.equal(h.timers.size, 0)
})

test('compaction and regeneration defer the same reply until they clear', async () => {
  for (const blocked of ['compaction', 'regen']) {
    const h = harness()
    if (blocked === 'compaction') h.state.chat.contextCompaction = { operation: { status: 'running' } }
    else h.state.chat.regenInProgress = true
    await h.scheduler.completed(h.event)
    assert.equal(h.calls.length, 0)
    await h.tick()
    assert.equal(h.calls.length, 0)
    h.state.chat.regenInProgress = false
    h.state.chat.contextCompaction = null
    await h.tick()
    assert.equal(h.calls.length, 1)
    await h.tick()
    assert.equal(h.calls.length, 1)
  }
})

test('an existing candidate panel or candidate task for the reply, even a failed one, wins', async () => {
  for (const existing of ['panel', 'queued', 'running', 'succeeded', 'failed', 'cancelled']) {
    const h = harness()
    if (existing === 'panel') h.state.chat.candidates = { messageId: 'reply-1' }
    else h.state.chat.taskMailbox = { tasks: { task: { kind: 'candidate', status: existing, input: { messageId: 'reply-1' } } } }
    await h.scheduler.completed(h.event)
    await h.tick()
    assert.equal(h.calls.length, 0, existing)
    assert.equal(h.timers.size, 0)
  }
})

test('card mode, greetings, empty replies and other turns never qualify', async () => {
  for (const change of [h => { h.state.chat.mode = 'card' },
    h => { h.state.chat.messages[0].greeting = true }, h => { h.state.chat.messages[0].text = '' },
    h => { h.state.chat.messages[0].turn = 0 }]) {
    const h = harness(); change(h)
    await h.scheduler.completed(h.event)
    await h.tick()
    assert.equal(h.calls.length, 0)
    assert.equal(h.timers.size, 0)
  }
})

test('turning it off, edits, branches, newer replies and cancellation drop a waiting reply', async () => {
  for (const change of [h => h.enable(false), h => { h.state.chat.messages[0].text = 'edited' },
    h => { h.state.chat.timeline.branchId = 'other' },
    h => { h.state.messageId = 'new-message' }, h => h.scheduler.cancel('game'), h => h.scheduler.cancelAll()]) {
    const h = harness()
    h.state.chat.contextCompaction = { operation: { status: 'running' } }
    await h.scheduler.completed(h.event)
    change(h)
    await h.tick()
    h.state.chat.contextCompaction = null
    await h.scheduler.completed(h.event)
    await h.tick()
    assert.equal(h.calls.length, 0)
    assert.equal(h.timers.size, 0)
  }
})

test('duplicate completions, a failed submission and disposal never retry or submit twice', async () => {
  const h = harness(); h.fail()
  await Promise.all([h.scheduler.completed(h.event), h.scheduler.completed(h.event)])
  await h.tick(); await h.tick()
  await h.scheduler.completed(h.event); await h.tick()
  assert.equal(h.calls.length, 1)
  assert.equal(h.errors.length, 1)
  const disposed = harness()
  disposed.state.chat.regenInProgress = true
  await disposed.scheduler.completed(disposed.event)
  disposed.scheduler.dispose()
  await disposed.tick()
  assert.equal(disposed.calls.length, 0)
  assert.equal(disposed.timers.size, 0)
})

test('cancelling during the first read cannot re-arm the reply', async () => {
  let release
  const settings = new Promise(resolve => { release = resolve })
  const timers = []
  const scheduler = createAutoChoices({ enabled: async () => (await settings).candidateAutoGenerate === true, read: async () => ({}),
    activity: () => ({}), submit: () => assert.fail('cancelled reply submitted'), defer: callback => timers.push(callback) })
  const pending = scheduler.completed({ sessionId: 'game', messageId: 'reply', turn: 1, reason: 'completed' })
  scheduler.cancel('game')
  release({ candidateAutoGenerate: true })
  await pending
  assert.equal(timers.length, 0)
})

test('the setting is off by default, strictly boolean and leaves other settings alone', () => {
  assert.equal(presentTavernSettings({}).candidateAutoGenerate, false)
  assert.equal(presentTavernSettings({ candidateAutoGenerate: 'true' }).candidateAutoGenerate, false)
  assert.throws(() => applyTavernSettingsPatch({}, { candidateAutoGenerate: 'true' }))
  const saved = JSON.parse(JSON.stringify(applyTavernSettingsPatch({ candidateDismissMode: 'after-send', custom: 7 }, { candidateAutoGenerate: true })))
  assert.equal(presentTavernSettings(saved).candidateAutoGenerate, true)
  assert.equal(presentTavernSettings(saved).candidateDismissMode, 'after-send')
  assert.equal(saved.custom, 7)
  assert.equal(presentTavernSettings(applyTavernSettingsPatch(saved, { candidateAutoGenerate: false })).candidateAutoGenerate, false)
})

test('hidden, placeholder, or discarded assistant replies at the tail do not trigger auto-choices', async () => {
  for (const flag of [{ tavernHidden: true }, { is_hidden: true }, { hidden: true }, { placeholder: true }, { regenerationDiscarded: true }]) {
    const h = harness()
    h.state.chat.messages = [
      { role: 'assistant', turn: 1, ts: 100, text: 'Visible turn 1' },
      { role: 'assistant', turn: 2, ts: 200, text: 'Hidden or discarded turn 2', ...flag }
    ]
    await h.scheduler.completed({ sessionId: 'game', messageId: 'reply-2', turn: 2, reason: 'completed' })
    await h.tick()
    assert.equal(h.calls.length, 0, `flag ${Object.keys(flag)[0]} must not qualify as latest reply`)
  }
})

test('completed reuses its initial read instead of double-reading before waiting', async () => {
  const timers = new Set()
  const calls = []
  let readCount = 0
  let busy = true
  const scheduler = createAutoChoices({
    read: async () => {
      readCount++
      return {
        messageId: 'reply-1',
        chat: {
          id: 'chat', mode: 'story', timeline: { branchId: 'branch' },
          messages: [{ role: 'assistant', turn: 1, ts: 100, text: 'A completed reply' }]
        }
      }
    },
    enabled: () => true,
    activity: () => ({ busy, role: busy ? 'settlement' : '', phase: busy ? 'running' : 'idle' }),
    submit: async args => { calls.push(args) },
    defer: callback => { timers.add(callback); return callback },
    clear: callback => timers.delete(callback),
    report: (...args) => assert.fail(String(args))
  })
  await scheduler.completed({ sessionId: 'game', messageId: 'reply-1', turn: 1, reason: 'completed' })
  assert.equal(readCount, 1, 'completed should read once before deferring')
  assert.equal(calls.length, 0)
  for (let i = 0; i < 4; i++) {
    busy = i < 3
    const batch = [...timers]; timers.clear()
    for (const callback of batch) callback()
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.equal(readCount, 5, '1 initial read plus 4 deferred check ticks')
  assert.equal(calls.length, 1)
  scheduler.dispose()
})

test('auto-choices chat reader reads header metadata and tail reply without full chat reads', async t => {
  const root = await mkdtemp(join(tmpdir(), 'auto-choices-reader-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  const baseChat = {
    id: 'c', sessionId: 's', mode: 'story', requestMode: 'dsh', cardPath: 'cards/test.json',
    backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
    timeline: { schemaVersion: 1, branchId: 'branch-1', revision: 1, operations: {} },
    cardDefinitionSnapshot: { name: 'Sample', extensions: { script: 'x'.repeat(256 * 1024) } },
    nativeCommits: { a: { data: 'a'.repeat(128 * 1024) } },
    foregroundFrames: { b: { data: 'b'.repeat(128 * 1024) } },
    messages: Array.from({ length: 120 }, (_, i) => ({
      role: 'assistant', turn: i + 1, ts: 1000 + i, text: 'story reply '.repeat(10) + (i + 1)
    }))
  }
  await persistence.write(baseChat)

  let fullReads = 0, windowReads = 0
  const readAutoChoicesChat = createAutoChoicesChatReader({
    links: async () => ({ s: 'c' }),
    readWindow: (id, options) => { windowReads++; return persistence.readWindow(id, options) },
    readChat: async () => { fullReads++; return persistence.read('c') }
  })

  const projected = await readAutoChoicesChat('s')
  assert.equal(fullReads, 0)
  assert.equal(windowReads, 1)
  assert.equal(projected.messages.length, 1)
  assert.equal(projected.messages[0].turn, 120)
  assert.equal(projected.cardDefinitionSnapshot, undefined)
  assert.equal(projected.nativeCommits, undefined)
  assert.equal(projected.foregroundFrames, undefined)

  // Verify waiting, min-chars, edit drop, branch drop, and manual preemption all work via projected reads.
  let busy = true
  let settings = { candidateAutoGenerate: true, backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 50 }
  const timers = new Set()
  const submitted = []
  const scheduler = createAutoChoices({
    read: async sessionId => ({ chat: await readAutoChoicesChat(sessionId), messageId: 'm-120' }),
    enabled: chat => settings.candidateAutoGenerate === true && checkBackgroundTaskMinChars(settings, latestAssistantReply(chat)).allowed,
    activity: () => ({ busy }),
    submit: async args => { submitted.push(args) },
    defer: callback => { timers.add(callback); return callback },
    clear: callback => timers.delete(callback),
    report: (...args) => assert.fail(String(args))
  })
  await scheduler.completed({ sessionId: 's', messageId: 'm-120', turn: 120, reason: 'completed' })
  assert.equal(fullReads, 0)
  assert.equal(submitted.length, 0)
  busy = false
  const batch = [...timers]; timers.clear()
  for (const callback of batch) callback()
  for (let i = 0; i < 200 && submitted.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(fullReads, 0)
  assert.equal(submitted.length, 1)
  scheduler.dispose()

  // Trailing >8 hidden/user messages pages back to find the latest valid assistant reply and preserves raw tail assistant.
  const pagedChat = await persistence.read('c')
  pagedChat.messages.push(
    ...Array.from({ length: 10 }, (_, i) => ({ role: 'user', turn: 121 + i, text: 'u' + i })),
    { role: 'assistant', turn: 131, ts: 9999, text: 'placeholder', placeholder: true }
  )
  await persistence.write(pagedChat)
  const beforePaged = windowReads
  const withPlaceholder = await readAutoChoicesChat('s')
  assert.equal(fullReads, 0)
  assert.equal(windowReads - beforePaged, 2)
  assert.equal(withPlaceholder.messages.length, 2)
  assert.equal(withPlaceholder.messages[0].turn, 120)
  assert.equal(withPlaceholder.messages[1].turn, 131)
  assert.equal(withPlaceholder.messages[1].placeholder, true)
})

test('auto-choices chat reader falls back to readChat on legacy storage, alias mismatch, legacy body op, or revision mismatch', async () => {
  const fullChat = { id: 'c', sessionId: 's', mode: 'story', messages: [{ role: 'assistant', turn: 1, text: 'ok' }] }
  for (const scenario of ['legacy-null', 'alias-mismatch', 'legacy-body-op', 'paging-version-mismatch']) {
    let fullReads = 0, calls = 0
    const reader = createAutoChoicesChatReader({
      links: async () => ({ s: 'c' }),
      readWindow: async () => {
        calls++
        if (scenario === 'legacy-null') return null
        if (scenario === 'alias-mismatch') return { chat: { id: 'c', sessionId: 'other', messages: [] }, from: 0, revision: 1 }
        if (scenario === 'legacy-body-op') return {
          chat: { id: 'c', sessionId: 's', timeline: { operations: { op1: { kind: 'body', status: 'foreground-completed' } } }, messages: [] },
          from: 0, revision: 1
        }
        if (calls === 1) return { chat: { id: 'c', sessionId: 's', messages: [{ role: 'user', text: 'u' }] }, from: 10, revision: 2, stamp: 'native:' + 'a'.repeat(64) }
        return { chat: { messages: [] }, from: 0, revision: 3, stamp: 'native:' + 'b'.repeat(64) }
      },
      readChat: async () => { fullReads++; return fullChat }
    })
    const result = await reader('s')
    assert.equal(result, fullChat, scenario)
    assert.equal(fullReads, 1, scenario)
  }
})
