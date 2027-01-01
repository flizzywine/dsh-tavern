import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Context } from '@deepseek-ai/cordis'
import {
  AGY_IDLE_REBASE_MS,
  createAntigravityAdapterState,
  detectAgyForwardSystemPrompt,
  getAntigravityCacheMeta,
  inspectAntigravityConfig,
  projectAntigravityRequest,
  syncAntigravityOverrides,
} from '../tavern-plugin/lib/domain/antigravity-request-adapter.js'
import { projectChatBackedPlayMessages, projectChatHistoryMessages } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { projectPureWritingRequest, pureWritingContext, pureWritingSystemSections } from '../tavern-plugin/lib/domain/pure-writing-request.js'
import { projectRuntimePresetRequest } from '../tavern-plugin/lib/domain/runtime-preset-lifecycle.js'
import systemPromptSections from '../tavern-plugin/lib/domain/system-prompt-sections.cjs'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { createModelCalls } from '../tavern-plugin/lib/domain/model-calls.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'
import { createSettingsHandlers } from '../tavern-plugin/lib/rpc/settings.js'

const msg = (role, text, source, extra = {}) => ({
  role,
  content: [{ type: 'text', text }],
  ...(source ? { source } : {}),
  ...extra,
})

const lineageSeq = lineage => Number(String(lineage).split('-')[1])

test('non-antigravity providers pass through untouched by reference', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const req = {
    provider: 'deepseek',
    model: 'deepseek-chat',
    sessionId: 'sess-1',
    system: '',
    messages: [msg('system', 'persona'), msg('user', 'hi', { kind: 'plugin:dsh-tavern', form: 'foreground-frame' })],
  }
  assert.equal(projectAntigravityRequest(req, state), req)
})

test('folds moveSystem role:system messages into non-empty options.system and drops empty tombstones', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const req = {
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'sess-move',
    system: '',
    messages: [
      msg('system', 'stale prompt'),
      msg('system', 'preset front', { kind: 'plugin:dsh-tavern', reset: true }),
      msg('system', 'card persona'),
      { role: 'user', content: [], source: { kind: 'plugin:dsh-tavern', form: 'message-deletion' } },
      msg('user', 'hello', { kind: 'user' }),
    ],
  }
  const adapted = projectAntigravityRequest(req, state)
  assert.equal(adapted.system, 'preset front\n\ncard persona')
  assert.equal(adapted.messages.length, 1)
  assert.equal(adapted.messages[0].role, 'user')
  assert.deepEqual(adapted.messages[0].content, [{ type: 'text', text: 'hello' }])
})

test('merges trailing plugin:dsh-tavern dynamic blocks into single user turn and preserves images', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const req = {
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'sess-dyn',
    system: 'card system',
    messages: [
      msg('assistant', 'opening greeting'),
      {
        role: 'user',
        content: [
          { type: 'text', text: 'I open the door.' },
          { type: 'image', mediaType: 'image/png', data: 'abc' },
        ],
        source: { kind: 'user' },
      },
      msg('user', 'Worldbook entry A', { kind: 'plugin:dsh-tavern', form: 'worldbook-snapshot' }),
      msg('user', '<system-reminder>MVU state hp=100</system-reminder>', { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }),
      msg('user', 'Preset back instruction', { kind: 'plugin:dsh-tavern', sections: [{ name: 'tavern:runtime-preset-back' }] }),
    ],
  }
  const adapted = projectAntigravityRequest(req, state)
  assert.equal(adapted.messages.length, 2)
  assert.equal(adapted.messages[0].role, 'assistant')
  const userTurn = adapted.messages[1]
  assert.equal(userTurn.role, 'user')
  assert.deepEqual(userTurn.source, { kind: 'user' })
  assert.equal(userTurn.content.length, 3)
  assert.equal(userTurn.content[0].text, 'I open the door.')
  assert.equal(userTurn.content[1].type, 'image')
  assert.match(userTurn.content[2].text, /Worldbook entry A/)
  assert.match(userTurn.content[2].text, /MVU state hp=100/)
  assert.match(userTurn.content[2].text, /Preset back instruction/)
})

test('guards synthetic text prefix when a standalone tavern user block starts with <system-reminder>', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const req = {
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'sess-prefix',
    messages: [
      msg('user', '<system-reminder>card directive</system-reminder>', { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }),
    ],
  }
  const adapted = projectAntigravityRequest(req, state)
  assert.equal(adapted.messages.length, 1)
  assert.deepEqual(adapted.messages[0].source, { kind: 'user' })
  assert.ok(!adapted.messages[0].content[0].text.startsWith('<system-reminder>'))
  assert.match(adapted.messages[0].content[0].text, /card directive/)
})

test('never rewrites options.sessionId: a regenerated turn travels as agySessionLineage', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const send = (messages) => projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-1',
    system: 'persona',
    messages,
  }, state)

  // Turn 1 Step 1 (with opening): brand new session, no lineage needed.
  const t1s1 = send([msg('assistant', 'opening A'), msg('user', 'u1')])
  assert.equal(t1s1.sessionId, 'story-1')
  assert.equal(t1s1.agySessionLineage, undefined)

  // Turn 1 Step 2 (tool loop inside same turn) -> same lineage, still no rewrite.
  const t1s2 = send([
    msg('assistant', 'opening A'),
    msg('user', 'u1'),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'tavern_read_variables', arguments: '{}' }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', name: 'tavern_read_variables', content: [{ type: 'text', text: '{}' }] }] },
  ])
  assert.equal(t1s2.sessionId, 'story-1')
  assert.equal(t1s2.agySessionLineage, undefined, 'tool loop stays on the base lineage')

  // Turn 2 Step 1 (committed u1 + a1, monotonic growth) -> same lineage for prefix cache reuse.
  const t2 = send([msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1'), msg('user', 'u2')])
  assert.equal(t2.sessionId, 'story-1')
  assert.equal(t2.agySessionLineage, undefined)

  // Regenerate Turn 2 -> generation bumps; the session id stays put and a lineage label appears.
  const t2Regen = send([msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1'), msg('user', 'u2')])
  assert.equal(t2Regen.sessionId, 'story-1', 'options.sessionId must always be the DSH session id')
  assert.match(t2Regen.agySessionLineage, /^g1-\d+$/)

  // Turn 3 after regen (monotonic growth from g1) -> same lineage label.
  const t3 = send([
    msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1'),
    msg('user', 'u2'), msg('assistant', 'a2-new'), msg('user', 'u3'),
  ])
  assert.equal(t3.sessionId, 'story-1')
  assert.equal(t3.agySessionLineage, t2Regen.agySessionLineage)

  // Edit floor a1 in place -> prefix hash mismatch bumps the generation again, with a new label.
  const t4Edited = send([
    msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1-EDITED'),
    msg('user', 'u2'), msg('assistant', 'a2-new'), msg('user', 'u3'), msg('assistant', 'a3'), msg('user', 'u4'),
  ])
  assert.equal(t4Edited.sessionId, 'story-1')
  assert.match(t4Edited.agySessionLineage, /^g2-\d+$/)
  assert.ok(lineageSeq(t4Edited.agySessionLineage) > lineageSeq(t2Regen.agySessionLineage))
})

test('model switches mint a new lineage instead of reusing the previous model conversation', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const send = (model, messages) => projectAntigravityRequest({
    provider: 'antigravity',
    model,
    sessionId: 'story-model-switch',
    system: 'persona',
    messages,
  }, state)

  const first = send('gemini-4-carbon', [msg('assistant', 'opening'), msg('user', 'u1')])
  assert.equal(first.agySessionLineage, undefined)

  const switched = send('claude-opus-5-5', [
    msg('assistant', 'opening'), msg('user', 'u1'), msg('assistant', 'a1'), msg('user', 'u2'),
  ])
  assert.match(switched.agySessionLineage, /^g1-\d+$/)
  assert.equal(getAntigravityCacheMeta(switched).rebaseReason, 'model-changed')
  assert.equal(getAntigravityCacheMeta(switched).reusedSession, false)

  const continued = send('claude-opus-5-5', [
    msg('assistant', 'opening'), msg('user', 'u1'), msg('assistant', 'a1'),
    msg('user', 'u2'), msg('assistant', 'a2'), msg('user', 'u3'),
  ])
  assert.equal(continued.agySessionLineage, switched.agySessionLineage)
  assert.equal(getAntigravityCacheMeta(continued).reusedSession, true)
})

test('an LRU-evicted lineage never falls back to a colliding session key', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const send = (sessionId, text = 'hi') => projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId,
    system: 'persona',
    messages: [msg('assistant', 'opening'), msg('user', text)],
  }, state)

  send('story-lru')
  const regen = send('story-lru')
  assert.match(regen.agySessionLineage, /^g1-\d+$/)
  const beforeEviction = regen.agySessionLineage

  // Push the entry out of the bounded map (1024 tracked sessions).
  for (let i = 0; i < 1030; i += 1) send(`filler-${i}`)
  assert.equal(state.sessions.has('story-lru'), false, 'entry evicted by the LRU bound')

  const revived = send('story-lru')
  assert.equal(revived.sessionId, 'story-lru')
  assert.match(revived.agySessionLineage, /^g0-\d+$/, 'a re-created entry gets an explicit lineage label')
  assert.notEqual(revived.agySessionLineage, beforeEviction)
  assert.ok(lineageSeq(revived.agySessionLineage) > lineageSeq(beforeEviction), 'label sequence stays monotonic')
})

test('fallback prepends system instructions once per lineage when forwardSystemPrompt is disabled', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => false })
  const t1 = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'desk-1',
    system: 'Card Persona v1',
    messages: [msg('user', 'hello')],
  }, state)
  assert.match(t1.messages[0].content[0].text, /^System instructions:\nCard Persona v1\n\nhello$/)

  // Turn 2 with unchanged system -> NOT duplicated in user message
  const t2 = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'desk-1',
    system: 'Card Persona v1',
    messages: [msg('user', 'hello'), msg('assistant', 'hi'), msg('user', 'next')],
  }, state)
  assert.equal(t2.messages[2].content[0].text, 'next')

  // Turn 3 with updated system -> prepended again
  const t3 = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'desk-1',
    system: 'Card Persona v2',
    messages: [msg('user', 'hello'), msg('assistant', 'hi'), msg('user', 'next'), msg('assistant', 'ok'), msg('user', 'third')],
  }, state)
  assert.match(t3.messages[4].content[0].text, /^System instructions:\nCard Persona v2\n\nthird$/)
})

test('detectAgyForwardSystemPrompt reads runtime-overrides, any profiles/* install, and caches by mtime', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fwd-cfg-'))
  try {
    // An install under a non-standard profile name is discovered without hardcoding tavern/desktop.
    const patchDir = join(dir, 'profiles', 'custom-profile', 'node_modules', 'dsh-agy-link')
    mkdirSync(patchDir, { recursive: true })
    writeFileSync(join(patchDir, 'cordis.patch.yml'), '- insert:\n    - id: agy-link\n      config:\n        forwardSystemPrompt: true\n')
    assert.equal(detectAgyForwardSystemPrompt({ dshHome: dir }), true)

    const ovDir = join(dir, 'agy-link')
    mkdirSync(ovDir, { recursive: true })
    const overridesFile = join(ovDir, 'runtime-overrides.json')
    writeFileSync(overridesFile, JSON.stringify({ forwardSystemPrompt: false }))
    assert.equal(detectAgyForwardSystemPrompt({ dshHome: dir }), false)

    writeFileSync(overridesFile, JSON.stringify({ forwardSystemPrompt: true }))
    assert.equal(detectAgyForwardSystemPrompt({ dshHome: dir }), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Tavern compaction keeps purpose=compaction and asks dsh-agy-link to keep the Chinese prompt inline', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const compact = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'tavern-compaction:story-1',
    purpose: 'compaction',
    messages: [msg('user', '请按中文剧情格式压缩')],
  }, state)
  assert.equal(compact.purpose, 'compaction')
  assert.equal(compact.agyPreserveCompactionPrompt, true)
  assert.equal(compact.agyInlineContextOnly, true)
  assert.equal(compact.sessionId, 'tavern-compaction:story-1')

  // A game-owned compaction session is recognised even without the tavern-compaction prefix.
  const gameCompaction = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'agent-77',
    purpose: 'compaction',
    messages: [msg('user', '请合并旧卷')],
  }, state, { isTavernGame: true })
  assert.equal(gameCompaction.purpose, 'compaction')
  assert.equal(gameCompaction.agyPreserveCompactionPrompt, true)
  assert.equal(gameCompaction.agyInlineContextOnly, true)

  // A background agent under a game keeps native DSH compaction semantics.
  const backgroundCompaction = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'child-session',
    purpose: 'compaction',
    messages: [msg('user', 'generic compact')],
  }, state, { isTavernGame: true, isBackgroundAgent: true })
  assert.equal(backgroundCompaction.purpose, 'compaction')
  assert.equal(backgroundCompaction.agyPreserveCompactionPrompt, undefined)

  // A non-tavern coding session is untouched.
  const nonTavern = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'other-session',
    purpose: 'compaction',
    messages: [msg('user', 'generic compact')],
  }, state)
  assert.equal(nonTavern.purpose, 'compaction')
  assert.equal(nonTavern.agyPreserveCompactionPrompt, undefined)
  assert.equal(nonTavern.agyInlineContextOnly, undefined)
})

test('game chat turns disable heuristic compaction detection and honor Antigravity overflowContextMode setting', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-overflow-cfg-'))
  try {
    const overridesPath = join(dir, 'agy-link', 'runtime-overrides.json')
    mkdirSync(join(dir, 'agy-link'), { recursive: true })
    const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
    const turn = (options, scope = {}) => projectAntigravityRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-9',
      system: 'persona\n<output_method>本轮直接输出正文，不要调用任何工具。已提供的人物卡、世界书和历史就是全部资料。</output_method>',
      messages: [msg('user', 'hi')],
      ...options,
    }, state, { dshHome: dir, isTavernGame: true, ...scope })

    // Default (auto): Tavern game turns default to lossless chunked seeding.
    const on = turn({})
    assert.equal(on.agyDisableCompactionDetection, true)
    assert.equal(on.agyOverflowContextMode, 'chunked')
    assert.equal(on.agyInlineContextOnly, undefined)
    assert.match(on.system, /不要调用任何工具/)

    const off = turn({}, { disableCompaction: false })
    assert.equal(off.agyDisableCompactionDetection, false)

    // Antigravity setting = archive: relaxes strict no-tools notice so read_file can load the .txt archive.
    writeFileSync(overridesPath, JSON.stringify({ overflowContextMode: 'archive' }))
    const archived = turn({})
    assert.equal(archived.agyOverflowContextMode, 'archive')
    assert.equal(archived.agyInlineContextOnly, undefined)
    assert.match(archived.system, /\[BACKGROUND CONTEXT\] 历史归档 \.txt 文件/)
    assert.match(archived.system, /read_file/)

    // Antigravity setting = inline: keeps legacy single-message inline-only flag.
    writeFileSync(overridesPath, JSON.stringify({ overflowContextMode: 'inline' }))
    const inline = turn({})
    assert.equal(inline.agyOverflowContextMode, 'inline')
    assert.equal(inline.agyInlineContextOnly, true)

    // purpose: 'chat' follows the same Antigravity setting (back to auto -> chunked).
    writeFileSync(overridesPath, JSON.stringify({ overflowContextMode: 'auto' }))
    const chatPurpose = projectAntigravityRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-9b',
      purpose: 'chat',
      messages: [msg('user', 'hi')],
    }, state, { dshHome: dir, isTavernGame: true })
    assert.equal(chatPurpose.agyDisableCompactionDetection, true)
    assert.equal(chatPurpose.agyOverflowContextMode, 'chunked')
    assert.equal(chatPurpose.agyInlineContextOnly, undefined)

    // A non-tavern antigravity request keeps no Tavern switches at all.
    const plain = projectAntigravityRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'code-session',
      system: 'repo rules',
      messages: [msg('user', 'fix the build')],
    }, state, { dshHome: dir })
    assert.equal(plain.agyDisableCompactionDetection, undefined)
    assert.equal(plain.agyOverflowContextMode, undefined)
    assert.equal(plain.agyInlineContextOnly, undefined)
    assert.equal(plain.sessionId, 'code-session')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createModelCalls scopes antigravity helper calls with custom purpose, sessionId, system fold, and user source', async () => {
  const captured = []
  const llm = {
    async prepareCall(config) {
      return {
        config: { ...config },
        stream(options) {
          captured.push(structuredClone(options))
          return (async function * () {
            yield { type: 'text-delta', index: 0, text: 'helper ok' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    },
  }
  const { callModel } = createModelCalls({
    llm,
    agents: () => new Map(),
    sessionProjections: () => undefined,
    agentDefaultModel: { currentSelection: () => ({ provider: 'antigravity', model: 'gemini-4-hydrogen', reasoningEffort: 'high' }) },
  })
  const out = await callModel({
    sessionId: 'story-9',
    system: '',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'helper system rules' }] },
      { role: 'user', content: [{ type: 'text', text: 'summarize state' }] },
    ],
  })
  assert.equal(out, 'helper ok')
  assert.equal(captured.length, 1)
  assert.equal(captured[0].purpose, 'tavern-helper')
  assert.equal(captured[0].sessionId, 'tavern-helper:story-9')
  assert.equal(captured[0].agyInlineContextOnly, true)
  assert.equal(captured[0].agyEnableAuxTools, undefined)
  assert.equal(captured[0].system, 'helper system rules')
  assert.equal(captured[0].messages.length, 1)
  assert.deepEqual(captured[0].messages[0].source, { kind: 'user' })
})

test('createModelCalls enables agy standalone host-tool handoff and re-projects every tool round', async () => {
  const captured = []
  let round = 0
  const llm = {
    async prepareCall(config) {
      return {
        config: { ...config },
        stream(options) {
          captured.push({ raw: options, snapshot: structuredClone(options) })
          round += 1
          return (async function * () {
            if (round === 1) {
              yield { type: 'block-start', index: 0, blockType: 'tool-call' }
              yield { type: 'tool-call-delta', index: 0, id: 'call-1', name: 'read_state', argumentsDelta: '{}' }
              yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call-1', name: 'read_state', arguments: '{}' } }
              yield { type: 'finish', reason: { kind: 'tool-calls' } }
              return
            }
            yield { type: 'text-delta', index: 0, text: 'state ok' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    },
  }
  const { callModel } = createModelCalls({
    llm,
    agents: () => new Map(),
    sessionProjections: () => undefined,
    agentDefaultModel: { currentSelection: () => ({ provider: 'antigravity', model: 'gemini-4-hydrogen' }) },
  })
  const out = await callModel({
    sessionId: 'story-tools',
    system: 'helper system rules',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'read the flags' }] }],
    tools: [{ name: 'read_state', description: 'read', parameters: { type: 'object', properties: {} } }],
    onToolCall: async () => ({ content: [{ type: 'text', text: '{"hp":100}' }] }),
  })
  assert.equal(out, 'state ok')
  assert.equal(captured.length, 2)

  const first = captured[0].snapshot
  assert.equal(first.agyInlineContextOnly, true)
  assert.equal(first.agyEnableAuxTools, true)
  assert.deepEqual(first.hostHandoffTools, ['read_state'])
  assert.equal(first.purpose, 'tavern-helper')
  assert.equal(first.sessionId, 'tavern-helper:story-tools')

  const second = captured[1].snapshot
  assert.equal(second.agyInlineContextOnly, true)
  assert.equal(second.agyEnableAuxTools, true)
  assert.deepEqual(second.hostHandoffTools, ['read_state'])
  assert.deepEqual(second.messages.map(message => message.role), ['user', 'assistant', 'tool'])
  assert.equal(second.messages[1].content[0].type, 'tool-call')
  assert.equal(second.messages[2].role, 'tool')
  assert.equal(second.messages[2].content[0].text, '{"hp":100}')
  assert.notEqual(captured[0].raw, captured[1].raw, 'each tool round carries a freshly projected request')
})

test('separates static vs volatile role:system sections, including constant worldbook and candidates', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const makeReq = (dynamicNote, candidates) => ({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-split',
    system: '',
    messages: [
      msg('system', `Static Persona\n\n${dynamicNote}\n\n${candidates}`, {
        kind: 'plugin:dsh-tavern',
        form: 'snapshot',
        sections: [
          { name: 'tavern:dsh-system', text: 'Static Persona' },
          { name: 'tavern:constant-worldbook', text: dynamicNote },
          { name: 'tavern:foreground-candidates', text: candidates },
        ],
      }),
      msg('user', 'Next action', { kind: 'user' }),
    ],
  })

  const r1 = projectAntigravityRequest(makeReq('Turn 1 Time: 08:00', '候选：A'), state)
  const r2 = projectAntigravityRequest(makeReq('Turn 2 Time: 09:30', '候选：B'), state)
  assert.equal(r1.system, 'Static Persona', 'only the static section stays in options.system')
  assert.equal(r2.system, 'Static Persona', 'static system stays identical despite volatile sections')
  const turn1 = r1.messages[0].content[0].text
  const turn2 = r2.messages[0].content[0].text
  assert.match(turn1, /Turn 1 Time: 08:00/)
  assert.match(turn1, /候选：A/)
  assert.match(turn2, /Turn 2 Time: 09:30/)
  assert.match(turn2, /候选：B/)
  assert.equal(turn1.includes('Static Persona'), false, 'static persona is not duplicated per turn')

  // Name-only section metadata (no text) keeps the whole message static, as before.
  const nameOnly = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-name-only',
    system: '',
    messages: [
      msg('system', 'opaque system text', {
        kind: 'plugin:dsh-tavern',
        sections: [{ name: 'tavern:dsh-system' }, { name: 'tavern:worldbook' }],
      }),
      msg('user', 'go', { kind: 'user' }),
    ],
  }, state)
  assert.equal(nameOnly.system, 'opaque system text')
})

test('continuation mode places volatile context before the [续写请求] cue', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const adapted = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-cont',
    system: 'Persona',
    messages: [
      msg('system', 'MVU state hp=42', {
        kind: 'plugin:dsh-tavern',
        sections: [{ name: 'tavern:worldbook', text: 'MVU state hp=42' }],
      }),
      msg('user', 'Describe the tavern.'),
      msg('assistant', 'The wooden door creaked open, revealing'),
    ],
  }, state)
  assert.equal(adapted.system, 'Persona')
  assert.equal(adapted.messages.length, 3)
  const cue = adapted.messages[2]
  assert.equal(cue.role, 'user')
  assert.deepEqual(cue.source, { kind: 'user' })
  assert.equal(cue.content.length, 2, 'dynamic context is a separate block')
  assert.match(cue.content[0].text, /^\[动态上下文\]/)
  assert.match(cue.content[0].text, /MVU state hp=42/)
  assert.match(cue.content[1].text, /^\[续写请求\]/)
  assert.match(cue.content[1].text, /wooden door creaked open/)
  assert.equal(cue.content[1].text.includes('MVU state hp=42'), false, 'the cue itself stays a pure continuation instruction')
})

test('persists lineage across restarts and never writes dsh-agy-link sessions.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-lineage-persist-'))
  try {
    const lineageFile = join(dir, 'antigravity-lineage.json')
    const agyDir = join(dir, 'agy-link')
    mkdirSync(agyDir, { recursive: true })
    const sessionsFile = join(agyDir, 'sessions.json')
    const before = JSON.stringify({
      'story-p': { conversationId: 'conv-0' },
      'story-p:acc1': { conversationId: 'conv-0-acc1' },
      'other-session': { conversationId: 'conv-other' },
    })
    writeFileSync(sessionsFile, before)

    const state1 = createAntigravityAdapterState({
      isForwardSystemPromptEnabled: () => true,
      lineageFile,
      dshHome: dir,
    })
    const first = projectAntigravityRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-p',
      system: 'Persona',
      messages: [msg('assistant', 'Opening'), msg('user', 'Hello')],
    }, state1, { dshHome: dir })
    assert.equal(first.sessionId, 'story-p')
    assert.equal(existsSync(lineageFile), true)

    // Simulate process restart: hydrate fresh state from disk and immediately regenerate Turn 1.
    const state2 = createAntigravityAdapterState({
      isForwardSystemPromptEnabled: () => true,
      lineageFile,
      dshHome: dir,
    })
    const afterRestartRegen = projectAntigravityRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-p',
      system: 'Persona',
      messages: [msg('assistant', 'Opening'), msg('user', 'Hello')],
    }, state2, { dshHome: dir })
    assert.equal(afterRestartRegen.sessionId, 'story-p')
    assert.match(afterRestartRegen.agySessionLineage, /^g1-\d+$/)
    const persisted = JSON.parse(readFileSync(lineageFile, 'utf8'))
    assert.equal(persisted.seq >= lineageSeq(afterRestartRegen.agySessionLineage), true)

    // Cross-plugin cleanup belongs to dsh-agy-link's own SessionStore now.
    assert.equal(readFileSync(sessionsFile, 'utf8'), before, 'sessions.json is left untouched')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('inspectAntigravityConfig and syncAntigravityOverrides diagnose dsh-agy-link and release the legacy isolated workspace', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-diag-'))
  try {
    const legacyDir = join(dir, 'agy-story-workspace')
    mkdirSync(join(dir, 'agy-link'), { recursive: true })
    const overridesFile = join(dir, 'agy-link', 'runtime-overrides.json')
    writeFileSync(overridesFile, JSON.stringify({ workspaceRoot: legacyDir }))

    const ctx = { registry: new Map([['agy', { plugin: { name: 'dsh-agy-link' }, config: {} }]]) }
    const before = inspectAntigravityConfig({ ctx, dshHome: dir, host: 'desktop', disableCompaction: true })
    assert.equal(before.installed, true)
    assert.equal(before.needsRecommendedFix, true)
    const codes = before.warnings.map(w => w.code)
    assert.ok(codes.includes('forwardSystemPrompt'))
    assert.ok(codes.includes('mcpBridge'))
    assert.ok(codes.includes('cloakSystemPrompt'))
    assert.ok(codes.includes('autoCompactOverride'))
    assert.equal(codes.includes('workspaceRoot'), false, 'the retired workspaceRoot warning is gone')

    const synced = syncAntigravityOverrides({
      dshHome: dir,
      disableCompaction: true,
      legacyIsolatedWorkspaceDir: legacyDir,
      forceRecommended: true,
    })
    assert.equal(synced.changed, true)
    assert.equal(synced.overrides.workspaceRoot, '', 'legacy empty workspace is released')
    assert.equal(synced.overrides.autoCompactOverride, '100%')
    assert.equal(synced.overrides.forwardSystemPrompt, true)
    assert.equal(synced.overrides.mcpBridge, true)
    assert.equal(synced.overrides.allowAuxiliary, true)
    assert.equal(synced.overrides.cloakSystemPrompt, false)

    const after = inspectAntigravityConfig({ ctx, dshHome: dir, host: 'desktop', disableCompaction: true })
    assert.equal(after.warnings.length, 0)
    assert.equal(after.needsRecommendedFix, false)

    // A workspace the player picked by hand is never clobbered.
    writeFileSync(overridesFile, JSON.stringify({ workspaceRoot: '/home/me/my-game' }))
    const kept = syncAntigravityOverrides({ dshHome: dir, disableCompaction: true, legacyIsolatedWorkspaceDir: legacyDir })
    assert.equal(kept.overrides.workspaceRoot, '/home/me/my-game')

    // Turning the threshold switch off clears the 100% file override.
    const cleared = syncAntigravityOverrides({ dshHome: dir, disableCompaction: false })
    assert.equal(cleared.overrides.autoCompactOverride, '')

    writeFileSync(overridesFile, '{"autoCompactOverride":')
    assert.throws(() => inspectAntigravityConfig({ ctx, dshHome: dir }), SyntaxError)
    assert.throws(() => syncAntigravityOverrides({ dshHome: dir }), SyntaxError)
    assert.equal(readFileSync(overridesFile, 'utf8'), '{"autoCompactOverride":')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tavern-settings drops antigravityStoryToolGuard and silently ignores a stale value, keeping antigravityDisableCompaction', () => {
  const defaults = presentTavernSettings({}, {})
  assert.equal(Object.hasOwn(defaults, 'antigravityStoryToolGuard'), false)
  assert.equal(defaults.antigravityDisableCompaction, true)

  // Old settings files still carry the retired field: reading them must not throw or leak it.
  const legacy = presentTavernSettings({ antigravityStoryToolGuard: 'deny-settings' }, {})
  assert.equal(Object.hasOwn(legacy, 'antigravityStoryToolGuard'), false)
  const patched = applyTavernSettingsPatch({ antigravityStoryToolGuard: 'deny-settings' }, { antigravityDisableCompaction: false })
  const presentedPatched = presentTavernSettings(patched, {})
  assert.equal(Object.hasOwn(presentedPatched, 'antigravityStoryToolGuard'), false)
  assert.equal(presentedPatched.antigravityDisableCompaction, false)
  // A stale patch key is ignored instead of rejected.
  assert.doesNotThrow(() => applyTavernSettingsPatch({}, { antigravityStoryToolGuard: 'soft-sandbox' }))

  assert.throws(() => applyTavernSettingsPatch({}, { antigravityDisableCompaction: 'yes' }))
})

function createStreamHarness({ chatForSession, chatHeaderForSession, antigravitySettings, onRequest, onComplete }) {
  const listeners = []
  const downstream = []
  const logged = []
  const ctx = {
    on(event, fn, opts) {
      if (event === 'llm/stream') {
        if (opts?.prepend) listeners.unshift(fn)
        else listeners.push(fn)
      }
    },
    get() { return null },
    llm: {
      stream(options) {
        let index = 0
        const dispatch = (opts) => {
          const fn = listeners[index++]
          if (!fn) {
            downstream.push(structuredClone(opts))
            onRequest?.(opts)
            return (async function * () {
              yield { type: 'text-delta', index: 0, text: 'story reply' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          }
          return fn(opts, () => dispatch(opts))
        }
        return dispatch(options)
      },
    },
  }
  registerModelStreamHooks({
    agentRegistry: new Map(),
    pluginBodyGeneration: null,
    backgroundAgentRunner: { owns: () => false, requestContext: () => null, requestSession: () => null },
    chatForSession,
    chatHeaderForSession,
    compactionModel: async () => null,
    ctx,
    ...(antigravitySettings ? { antigravitySettings } : {}),
    foregroundStrategies: { projectRequest: () => null, completeRequest: () => {} },
    fullTemplateRuntime: { forSession: () => ({ projectRequestProjection: async x => x }) },
    modelRequestLog: {
      list: async () => [],
      record: async (entry) => { logged.push(entry); return { id: 'rec-1' } },
      complete: async entry => onComplete?.(entry),
    },
    modelSelection: () => null,
    playSkillsFor: async () => [],
    pluginCompactionNotes: async () => [],
    pluginSettlementProgress: null,
    replyStarted: () => {},
    replyStreamRewriters: { pick: () => null },
    requestCoordinates: new Map([['story-1', { turn: 1 }], ['code-1', { turn: 1 }]]),
    storyRetention: async () => ({ rounds: 6 }),
    runtimePrompt: {},
    sessionStateForSession: async () => ({}),
    recentStateForSession: async () => ({}),
    sessionStore: { get: () => null, flush: async () => {} },
    str: v => (typeof v === 'string' ? v : ''),
    updateChat: async () => {},
    worldbookRecallLog: { requested: async () => {}, completed: async () => {} },
    openReplyObservers: () => null,
  })
  const collect = async (opts) => {
    let text = ''
    for await (const ev of ctx.llm.stream(opts)) {
      if (ev.type === 'text-delta') text += ev.text
    }
    return text
  }
  return { collect, downstream, logged }
}

test('registerModelStreamHooks adapts antigravity streams without recursion and records request log once', async () => {
  const chat = { id: 'chat-1', sessionId: 'story-1', mode: 'story', requestMode: 'sillytavern' }
  const { collect, downstream, logged } = createStreamHarness({
    chatForSession: async () => chat,
    chatHeaderForSession: async (id) => (id === 'story-1' ? chat : undefined),
  })

  const tavernSystem = msg('system', 'Card Persona', {
    kind: 'plugin:dsh-tavern',
    form: 'snapshot',
    sections: [{ name: 'tavern:dsh-system', text: 'Card Persona' }],
  })

  // Turn 1: moveSystem + worldbook-snapshot
  const r1 = await collect({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-1',
    system: '',
    messages: [
      tavernSystem,
      msg('assistant', 'Opening 1'),
      msg('user', 'Hello', { kind: 'user' }),
      msg('user', 'Worldbook Entry', { kind: 'plugin:dsh-tavern', form: 'worldbook-snapshot' }),
    ],
  })
  assert.equal(r1, 'story reply')
  assert.equal(logged.length, 1, 'modelRequestLog recorded exactly once on original session')
  assert.equal(downstream.length, 1)
  assert.equal(downstream[0].sessionId, 'story-1')
  assert.equal(downstream[0].system, 'Card Persona')
  assert.equal(downstream[0].agyDisableCompactionDetection, true)
  assert.equal(downstream[0].agyOverflowContextMode, 'chunked')
  assert.equal(downstream[0].agyInlineContextOnly, undefined)
  assert.equal(downstream[0].messages.length, 2)
  assert.deepEqual(downstream[0].messages[1].source, { kind: 'user' })
  assert.match(downstream[0].messages[1].content[0].text, /Worldbook Entry/)

  // Regenerate Turn 1: same history [Opening 1] -> lineage label appears, sessionId untouched.
  await collect({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-1',
    system: '',
    messages: [
      tavernSystem,
      msg('assistant', 'Opening 1'),
      msg('user', 'Hello', { kind: 'user' }),
    ],
  })
  assert.equal(logged.length, 2)
  assert.equal(downstream.length, 2)
  assert.equal(downstream[1].sessionId, 'story-1')
  assert.match(downstream[1].agySessionLineage, /^g1-\d+$/)
})

test('registerModelStreamHooks passes a plain antigravity coding session through unchanged', async () => {
  const { collect, downstream, logged } = createStreamHarness({
    chatForSession: async () => undefined,
    chatHeaderForSession: async () => undefined,
  })
  const request = {
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'code-1',
    system: 'repo rules',
    messages: [
      msg('system', 'repo rules'),
      msg('user', 'rename this symbol'),
      msg('user', 'worldbook-ish note'),
    ],
  }
  await collect(request)
  assert.equal(downstream.length, 1)
  assert.equal(logged.length, 0, 'no tavern request record for a non-tavern session')
  assert.deepEqual(downstream[0], request, 'request is forwarded untouched')
  assert.equal(downstream[0].agyInlineContextOnly, undefined)
  assert.equal(downstream[0].agySessionLineage, undefined)
})

test('TavernService no longer hard-locks DSH_AGY_TRANSPORT env and cleans lingering libagy_bin.so', () => {
  const java = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/TavernService.java', import.meta.url), 'utf8')
  assert.equal(java.includes('env.put("DSH_AGY_TRANSPORT"'), false, 'DSH_AGY_TRANSPORT env must not override user ACP switch')
  assert.equal(java.includes('env.put("DSH_AGY_AUTO_WARMUP"'), false, 'DSH_AGY_AUTO_WARMUP env must not lock user toggle')
  assert.match(java, /static boolean isLingeringServerCommand\(String cmd\)[\s\S]*cmd\.contains\("libagy_bin\.so"\)/)
})

test('stage-payload.sh patches dsh-agy-link cordis.patch.yml and dist/index.js idempotently', () => {
  const stageScript = readFileSync(new URL('../android/native/stage-payload.sh', import.meta.url), 'utf8')
  assert.match(stageScript, /node "\$HERE\/shims\/agy-link-patch\.mjs" "\$AGY_DST"/, 'expected stage-payload.sh to invoke shared agy-link-patch.mjs')
  const patchScript = new URL('../android/native/shims/agy-link-patch.mjs', import.meta.url).pathname
  const dir = mkdtempSync(join(tmpdir(), 'stage-agy-yml-'))
  try {
    mkdirSync(join(dir, 'dist'), { recursive: true })
    const agyPkg = join(dir, 'package.json')
    const patchYml = join(dir, 'cordis.patch.yml')
    const distIndex = join(dir, 'dist', 'index.js')
    writeFileSync(agyPkg, JSON.stringify({ version: '0.6.153', dsh: { client: { inject: ['slots', 'locale'] } } }))
    writeFileSync(patchYml, [
      '- insert:',
      '    - id: agy-link',
      "      name: 'dsh-agy-link'",
      '      config:',
      '        enabled: !!js "process.env.DSH_AGY_ENABLED ?? \'true\'"',
      '        permissionMode: !!js "process.env.DSH_AGY_MODE ?? \'skip\'"',
      '',
    ].join('\n'))
    writeFileSync(distIndex, [
      'constructor(e){this.opts=e,this.maxProcesses=e.maxProcesses??4,this.maxScopedProcesses=e.maxScopedProcesses??Math.max(4,this.maxProcesses)}',
      'function ub(e,t){let n=lb(t);if(e.lastCompactionKey!==void 0&&n.key!==void 0&&e.lastCompactionKey!==n.key)return!0;return!1}',
    ].join('\n'))

    for (let run = 0; run < 2; run += 1) {
      const res = spawnSync(process.execPath, [patchScript, dir], { encoding: 'utf8' })
      assert.equal(res.status, 0, res.stderr)
    }
    const pkg = JSON.parse(readFileSync(agyPkg, 'utf8'))
    assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-locale'])
    const yml = readFileSync(patchYml, 'utf8')
    assert.match(yml, /^        transport: 'cli'$/m)
    assert.match(yml, /^        autoWarmup: false$/m)
    assert.match(yml, /^        forwardSystemPrompt: true$/m)
    assert.match(yml, /^        mcpBridge: true$/m)
    assert.match(yml, /^        cloakSystemPrompt: false$/m)
    assert.match(yml, /^        autoCompactOverride: '100%'$/m)
    assert.equal((yml.match(/^\s*transport:/gm) || []).length, 1, 'idempotent across repeated runs')
    assert.match(yml, /!!js "process\.env\.DSH_AGY_ENABLED/)

    const js = readFileSync(distIndex, 'utf8')
    assert.match(js, /DSH_AGY_ACP_MAX_PROCESSES\|\|1/)
    assert.match(js, /if\(process\.env\.DSH_AGY_DISABLE_COMPACTION==="1"\)return!1;let n=lb\(t\)/)
    assert.equal((js.match(/DSH_AGY_DISABLE_COMPACTION/g) || []).length, 1, 'dist patch is idempotent')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('inspectAntigravityConfig reports installed=false and empty warnings when disabled via env or absent from live registry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-disabled-'))
  try {
    const patchDir = join(dir, 'profiles', 'tavern', 'node_modules', 'dsh-agy-link')
    mkdirSync(patchDir, { recursive: true })
    writeFileSync(join(patchDir, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: agy-link',
      "      name: 'dsh-agy-link'",
      '      config:',
      '        forwardSystemPrompt: false',
      '        mcpBridge: false',
    ].join('\n'))

    const disabledByEnv = inspectAntigravityConfig({
      dshHome: dir,
      host: 'android',
      env: { DSH_AGY_ENABLED: 'false' },
    })
    assert.equal(disabledByEnv.installed, false)
    assert.deepEqual(disabledByEnv.warnings, [])
    assert.equal(disabledByEnv.needsRecommendedFix, false)

    // Live DSH registry without dsh-agy-link loaded (e.g. removed from dsh.profile.bundles)
    const inactiveCtx = { root: { registry: new Map([['tavern', { plugin: { name: 'dsh-tavern-plugin' }, config: {} }]]) } }
    const disabledInRegistry = inspectAntigravityConfig({ ctx: inactiveCtx, dshHome: dir, host: 'cli' })
    assert.equal(disabledInRegistry.installed, false)
    assert.deepEqual(disabledInRegistry.warnings, [])

    // Live DSH registry with dsh-agy-link loaded and enabled
    const activeCtx = { root: { registry: new Map([['agy', { plugin: { name: 'dsh-agy-link' }, config: { enabled: true } }]]) } }
    const active = inspectAntigravityConfig({ ctx: activeCtx, dshHome: dir, host: 'cli' })
    assert.equal(active.installed, true)
    assert.ok(active.warnings.length > 0)

    // Newer Cordis refuses a plain `ctx.root` read and keeps the root behind Symbol.for('cordis.root')
    const guardedCtx = (registry) => new Proxy({ [Symbol.for('cordis.root')]: { registry } }, {
      get(target, prop) {
        if (prop === 'root') throw new Error('cannot get property "root" without inject')
        return Reflect.get(target, prop)
      },
    })
    const guarded = inspectAntigravityConfig({ ctx: guardedCtx(activeCtx.root.registry), dshHome: dir, host: 'cli' })
    assert.equal(guarded.installed, true)
    assert.ok(guarded.warnings.length > 0)
    const guardedInactive = inspectAntigravityConfig({ ctx: guardedCtx(inactiveCtx.root.registry), dshHome: dir, host: 'cli' })
    assert.equal(guardedInactive.installed, false)

  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cordisRegistry prefers Symbol.for("cordis.components") over deprecated .registry getters', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cordis-components-'))
  try {
    const ROOT = Symbol.for('cordis.root')
    const COMPONENTS = Symbol.for('cordis.components')
    const agyMap = new Map([['agy', { plugin: { name: 'dsh-agy-link' }, config: { enabled: true, forwardSystemPrompt: true } }]])
    const otherMap = new Map([['tavern', { plugin: { name: 'dsh-tavern-plugin' }, config: {} }]])
    const forbiddenRegistry = () => { throw new Error('deprecated .registry getter should not be touched') }

    // 1. Cordis 4.3.1-alpha.3 guarded child ctx: Symbol.for('cordis.root')[Symbol.for('cordis.components')]
    const symbolRootCtx = new Proxy({
      [ROOT]: {
        [COMPONENTS]: agyMap,
        get registry() { return forbiddenRegistry() },
      },
      get registry() { return forbiddenRegistry() },
    }, {
      get(target, prop, receiver) {
        if (prop === 'root') throw new Error('cannot get property "root" without inject')
        return Reflect.get(target, prop, receiver)
      },
    })
    const fromSymbolRoot = inspectAntigravityConfig({ ctx: symbolRootCtx, dshHome: dir, host: 'cli' })
    assert.equal(fromSymbolRoot.installed, true)
    assert.equal(fromSymbolRoot.effective.forwardSystemPrompt, true)
    assert.equal(detectAgyForwardSystemPrompt({ ctx: symbolRootCtx, dshHome: dir }), true)

    // 2. ctx.root[Symbol.for('cordis.components')] wins before ctx.root.registry
    const plainRootCtx = {
      root: {
        [COMPONENTS]: agyMap,
        get registry() { return forbiddenRegistry() },
      },
      get registry() { return forbiddenRegistry() },
    }
    const fromPlainRoot = inspectAntigravityConfig({ ctx: plainRootCtx, dshHome: dir, host: 'cli' })
    assert.equal(fromPlainRoot.installed, true)
    assert.equal(detectAgyForwardSystemPrompt({ ctx: plainRootCtx, dshHome: dir }), true)

    // 3. ctx[Symbol.for('cordis.components')] wins before ctx.registry
    const directCtx = {
      [COMPONENTS]: otherMap,
      get registry() { return forbiddenRegistry() },
    }
    const fromDirect = inspectAntigravityConfig({ ctx: directCtx, dshHome: dir, host: 'cli' })
    assert.equal(fromDirect.installed, false)
    assert.equal(fromDirect.status, 'not-loaded')
    assert.equal(detectAgyForwardSystemPrompt({ ctx: directCtx, dshHome: dir }), false)

    // 4. Fallback to .registry still works when cordis.components is absent
    const legacyCtx = { [ROOT]: { registry: agyMap } }
    assert.equal(inspectAntigravityConfig({ ctx: legacyCtx, dshHome: dir, host: 'cli' }).installed, true)
    assert.equal(detectAgyForwardSystemPrompt({ ctx: legacyCtx, dshHome: dir }), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('desktop diagnostics read the live Cordis fiber and ignore leftover files and model configuration', async t => {
  const dshHome = mkdtempSync(join(tmpdir(), 'agy-desktop-'))
  const ctx = new Context()
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  t.after(() => ctx.fiber.dispose())
  mkdirSync(join(dshHome, 'agy-link'))
  const overrides = join(dshHome, 'agy-link', 'runtime-overrides.json')
  writeFileSync(overrides, '{"autoCompactOverride":"100%"}')
  let tavern
  await ctx.plugin({ name: 'dsh-tavern', apply(child) { tavern = child } })
  const inspect = (scope = tavern, env = {}) => inspectAntigravityConfig({ ctx: scope, host: 'desktop', dshHome, env })
  assert.equal(inspect().status, 'not-loaded', 'an overrides file and its directory are not installation evidence')
  assert.equal(inspect({ llm: { listProviders: () => [{ id: 'antigravity' }] } }).status, 'unavailable')
  assert.throws(() => inspect({ registry: { values() { throw new Error('read error') } } }), /read error/)

  const plugin = { name: 'dsh-agy-link', apply() {} }
  const active = ctx.plugin(plugin, { enabled: true, forwardSystemPrompt: true, autoCompactOverride: '70%' })
  await active
  const found = inspect()
  assert.equal(found.installed, true)
  assert.equal(found.effective.forwardSystemPrompt, true, 'profile entry config lives on the Fiber')
  assert.equal(found.effective.autoCompactOverride, '100%')
  assert.equal(found.warnings.some(item => item.code === 'autoCompactOverride'), false)
  const envOverride = inspect(tavern, { DSH_AGY_AUTO_COMPACT_OVERRIDE: '80%' })
  assert.equal(envOverride.effective.autoCompactOverride, '80%')
  assert.match(envOverride.warnings.find(item => item.code === 'autoCompactOverride').message, /阈值/)
  assert.equal(inspect(tavern, { DSH_AGY_AUTO_COMPACT_OVERRIDE: '' }).effective.autoCompactOverride, '')
  await active.dispose()
  assert.equal(inspect().status, 'not-loaded')

  const disabled = ctx.plugin(plugin, { enabled: false })
  await disabled
  assert.equal(inspect().status, 'disabled')
  await disabled.dispose()
  const failed = ctx.plugin({ name: 'dsh-agy-link', apply() { throw new Error('activation failed') } })
  await assert.rejects(failed.await(), /activation failed/)
  assert.equal(inspect().status, 'failed')
})

test('agy 自检失败时仍可读取并保存其他酒馆设置', async () => {
  const handlers = createSettingsHandlers({
    readTavernSettings: async () => ({ candidateAutoGenerate: true, playerName: '旅人' }),
    updateTavernSettings: async patch => ({ candidateAutoGenerate: true, ...patch }),
    slotDeclarations: async () => [],
    scoringCatalog: () => [],
    tavernModelCatalog: async () => [],
    inspectAntigravityConfig() { throw new SyntaxError('broken runtime-overrides.json') },
  })
  const { settings, antigravityDiagnostics } = await handlers.getTavernSettings()
  assert.equal(settings.playerName, '旅人')
  assert.deepEqual(antigravityDiagnostics, { status: 'failed', installed: false })
  const saved = await handlers.updateTavernSettings({ patch: { debugViewEnabled: false } })
  assert.equal(saved.settings.debugViewEnabled, false)
  assert.deepEqual(saved.antigravityDiagnostics, antigravityDiagnostics)
})

test('Android launcher syncs dsh-agy-link profile bundle on start and supports dark theme + values-night', () => {
  const serviceJava = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/TavernService.java', import.meta.url), 'utf8')
  assert.match(serviceJava, /static String syncAgyProfileBundleJson\(/)
  assert.match(serviceJava, /private void startServer\(\)[\s\S]*syncAgyProfileBundle\(\);/)

  const mainJava = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/MainActivity.java', import.meta.url), 'utf8')
  assert.match(mainJava, /PREF_THEME = "launcherTheme"/)
  assert.match(mainJava, /0xff121316/)
  assert.match(mainJava, /public void onConfigurationChanged\(Configuration newConfig\)/)
  assert.equal(mainJava.includes('new AlertDialog.Builder(this)'), false, 'all AlertDialogs should use theme-aware dialogBuilder()')

  const iconsPy = readFileSync(new URL('../android/native/make-icons.py', import.meta.url), 'utf8')
  assert.match(iconsPy, /values-night\/colors\.xml/)
  assert.match(iconsPy, /values-night\/styles\.xml/)
  assert.match(iconsPy, /#121316/)
})

test('折叠尾部预设 role:assistant 防止误锚 lastAssistantIdx 与每轮重建 lineage（纯净写作多轮链路）', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const fixed = [{ name: 'tavern:character-card', text: '人物卡固定设定。' }]
  const back = [
    { id: 'prefill-1', name: '破限引导', role: 'assistant', content: '好的，我将严格遵循创作规范输出正文。' },
    { id: 'tail-rule', name: '字数约束', role: 'user', content: '本轮输出不少于800字。' },
  ]
  const runTurn = (history, userText, turn) => {
    const frame = {
      frameId: `f-${turn}`,
      turn,
      source: { worldBook: {}, card: {} },
      contributions: [{ text: '中段系统提醒。', source: { stage: 'runtime-preset', phase: 'middle', role: 'system', entryId: 'mid-1' } }],
    }
    const sections = pureWritingSystemSections(fixed, frame, back)
    const player = { id: `u-${turn}`, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: userText }] }
    const context = pureWritingContext(sections.map(s => s.text).join('\n\n'), [...history, player], sections)
    const pureReq = projectPureWritingRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-pure-asst',
    }, { context, frame })
    return projectAntigravityRequest(pureReq, state, { isTavernGame: true, now: 1_000_000 + turn * 30_000 })
  }

  const opening = { id: 'a0', role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '开场白。' }] }
  const r1 = runTurn([opening], '推开门', 1)
  assert.equal(r1.agySessionLineage, undefined)
  assert.equal(r1.messages.at(-1).role, 'user', '尾部预设 assistant 必须折叠进 user 消息，不得留假 assistant')
  assert.match(r1.messages.at(-1).content[0].text, /\[预设引导\]\n好的，我将严格遵循创作规范输出正文。/)
  assert.doesNotMatch(r1.messages.at(-1).content[0].text, /\[续写请求\]/, '不误判为续写模式')
  assert.equal(getAntigravityCacheMeta(r1).foldedPresetAssistants, 1)
  assert.equal(getAntigravityCacheMeta(r1).reusedSession, false)

  const u1 = { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推开门' }] }
  const a1 = { id: 'a1', role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '门后是一条长廊。' }] }
  const r2 = runTurn([opening, u1, a1], '沿着长廊走', 2)
  assert.equal(r2.agySessionLineage, undefined, '第 2 轮必须复用原会话，不触发新 lineage 重建')
  assert.equal(getAntigravityCacheMeta(r2).reusedSession, true)
  assert.equal(r2.messages.filter(m => m.role === 'assistant').length, 2, '只包含真实历史 assistant（opening + a1）')
})

test('system section offsets refer to the original prompt before whitespace trimming', () => {
  const system = '\n  Static prefix\n\nDynamic tail\n'
  const systemSections = systemPromptSections.buildSystemSectionSpans(system, [
    { name: 'tavern:foreground-candidates', text: 'Dynamic tail' },
  ])
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const projected = projectAntigravityRequest({
    provider: 'antigravity', sessionId: 'system-offsets', system,
    messages: [msg('user', 'Continue', { kind: 'user' })],
  }, state, { isTavernGame: true, systemSections })
  assert.equal(projected.system, 'Static prefix')
  assert.match(projected.messages.at(-1).content[0].text, /Dynamic tail/)
})

test('纯净写作 options.system 动静分离且静态 tavern:constant-worldbook 稳留系统前缀', () => {
  const { buildSystemSectionSpans } = systemPromptSections
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const fixed = [
    { name: 'tavern:character-card', text: '<character_card>\n固定人物卡设定\n</character_card>' },
    { name: 'tavern:constant-worldbook', text: '<lorebook_constant>\n静态港口世界观（prefix）\n</lorebook_constant>' },
  ]
  const runTurn = (dynamicVarText, history, userText, turn) => {
    const frame = {
      frameId: `pw-${turn}`,
      turn,
      source: {
        worldBook: { variableConstantRefs: ['mvu-status'] },
        regenerationMaterials: { worldbookEntries: [{ ref: 'mvu-status', text: dynamicVarText }] },
        card: {},
      },
      contributions: [],
    }
    const sections = pureWritingSystemSections(fixed, frame, [])
    const player = { id: `u-${turn}`, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: userText }] }
    const context = pureWritingContext(sections.map(s => s.text).join('\n\n'), [...history, player], sections)
    const pureReq = projectPureWritingRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-pure-sys',
    }, { context, frame })
    const spans = buildSystemSectionSpans(pureReq.system, sections)
    return projectAntigravityRequest(pureReq, state, {
      isTavernGame: true,
      systemSections: spans,
      now: 2_000_000 + turn * 20_000,
    })
  }

  const opening = { id: 'a0', role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '开场。' }] }
  const r1 = runTurn('体力=100，时间=08:00', [opening], '出发', 1)
  const r2 = runTurn('体力=85，时间=09:30', [opening, msg('user', '出发', { kind: 'user' }), msg('assistant', '出发了。', { kind: 'model' })], '继续', 2)

  assert.equal(r1.system, r2.system, '跨轮 options.system 必须逐字节一致以命中 ACP 系统前缀缓存')
  assert.match(r1.system, /静态港口世界观/, '静态 prefix 常驻世界书留在 options.system')
  assert.doesNotMatch(r1.system, /体力=100/, '动态变量常驻世界书不得污染 options.system')
  assert.match(r1.messages.at(-1).content[0].text, /体力=100/)
  assert.match(r2.messages.at(-1).content[0].text, /体力=85/)
  assert.equal(getAntigravityCacheMeta(r1).splitVolatileSystemSections, 1)
  assert.equal(getAntigravityCacheMeta(r2).reusedSession, true)

  // DSH 0.2.3 indexed role:system 消息中静态 tavern:constant-worldbook 也留在 system，仅易变段拆出
  const indexedRes = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-indexed-sys',
    system: '',
    messages: [
      {
        role: 'system',
        content: [
          { type: 'text', text: '人物卡核心' },
          { type: 'text', text: '静态头部常驻世界书' },
          { type: 'text', text: '本轮候选引导：选项A' },
        ],
        source: {
          kind: 'system-prompt',
          sections: [
            { name: 'tavern:character-card', state: 'active', contentIndex: 0 },
            { name: 'tavern:constant-worldbook', state: 'active', contentIndex: 1 },
            { name: 'tavern:foreground-candidates', state: 'active', contentIndex: 2 },
          ],
        },
      },
      msg('user', '继续剧情', { kind: 'user' }),
    ],
  }, state, { isTavernGame: true })
  assert.match(indexedRes.system, /静态头部常驻世界书/)
  assert.doesNotMatch(indexedRes.system, /本轮候选引导/)
  assert.match(indexedRes.messages[0].content[0].text, /本轮候选引导：选项A/)
})

test('尾部条目水印去重：未变规则/世界书跳过、短预设保鲜、长预设转锚点与周期重申、失活重触发与重生成全量恢复', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const longStyleGuide = '【长文风规范】' + '保持克制细腻的第三人称近景描写，注重感官细节、情绪潜台词与对话节奏。'.repeat(20)
  const longWorldbookLore = '【灰枭城律法】' + '城内宵禁自子时开始，巡夜队持铜铃穿行暗巷，任何未持通行牌的旅人将被带往钟楼问询。'.repeat(16)
  const shortRule = '本轮正文控制在 600–1000 字，结尾留悬念。'
  const fixedWritingRule = '严禁替玩家决定行动，禁止总结说教。'

  const snapshot = {
    front: { entries: [] },
    middle: { entries: [] },
    back: {
      entries: [
        { id: 'preset-long-style', name: '文风指南', role: 'user', content: longStyleGuide },
        { id: 'preset-short-rule', name: '字数提醒', role: 'user', content: shortRule },
      ],
    },
  }

  const chatMessages = [
    { role: 'assistant', greeting: true, turn: 1, text: '灰枭城的钟声敲响。', messageUid: 'm0' },
  ]

  const runTurn = ({ turn, userText, stateText, includeLongLore = true, regenerate = false, nowMs }) => {
    const wbEntries = [
      ...(includeLongLore ? [{ ref: 'lore-law', text: longWorldbookLore }] : []),
      { ref: 'mvu-state', text: stateText },
    ]
    const frame = {
      kind: 'foreground',
      frameId: `frame-${turn}`,
      turn,
      contributions: [
        { slot: 'activeWorldbook', entries: wbEntries },
        { source: { stage: 'context-plan', sectionKind: 'base' }, text: fixedWritingRule },
      ],
      source: {
        worldBook: {},
        regenerationMaterials: { worldbookEntries: wbEntries },
      },
    }
    const rawUserMsg = {
      id: `u-${turn}`,
      role: 'user',
      content: [{ type: 'text', text: userText }],
      source: regenerate ? { kind: 'plugin:dsh-tavern-regen', regenerationId: `reg-${turn}` } : { kind: 'user' },
    }
    const baseMessages = [
      msg('system', '基础人物卡设定', { kind: 'system-prompt' }),
      rawUserMsg,
    ]
    const projectedMsgs = projectChatBackedPlayMessages({
      messages: baseMessages,
      chat: { messages: chatMessages },
      session: null,
      frame,
      staged: {},
      turn,
      rawUserText: userText,
      stagedTurnContext: [],
    })
    const withPreset = projectRuntimePresetRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-watermark',
      system: '',
      messages: projectedMsgs,
    }, { ...snapshot, front: null }, { scope: 'foreground', turn, step: 1 })
    if (regenerate) {
      // 保留显式重生成标记模拟真实重生成路径
      withPreset.messages = [...withPreset.messages, { role: 'user', content: [{ type: 'text', text: '' }], source: { kind: 'plugin:dsh-tavern-regen', regenerationId: `reg-${turn}` } }]
    }
    return projectAntigravityRequest(withPreset, state, {
      isTavernGame: true,
      now: nowMs,
      tailRefreshInterval: 4,
    })
  }

  // Turn 1（首轮）：100% 全量发送
  const t1 = runTurn({ turn: 1, userText: '走向钟楼', stateText: '状态：金币=10', nowMs: 1_000_000 })
  const t1Text = t1.messages.at(-1).content[0].text
  assert.match(t1Text, /走向钟楼/)
  assert.match(t1Text, /严禁替玩家决定行动/)
  assert.match(t1Text, /灰枭城律法/)
  assert.match(t1Text, /状态：金币=10/)
  assert.match(t1Text, /长文风规范/)
  assert.match(t1Text, /本轮正文控制在 600–1000 字/)
  assert.equal(getAntigravityCacheMeta(t1).reusedSession, false)
  assert.equal(getAntigravityCacheMeta(t1).tailSkippedUnits, 0)

  chatMessages.push({ role: 'user', turn: 1, text: '走向钟楼', messageUid: 'u1' })
  chatMessages.push({ role: 'assistant', turn: 1, text: '你来到钟楼脚下。', messageUid: 'a1' })

  // Turn 2（复用会话）：未变规则、长世界书、长预设被跳过；动态状态与短预设保留；附轻量锚点
  const t2 = runTurn({ turn: 2, userText: '推开木门', stateText: '状态：金币=8', nowMs: 1_030_000 })
  const t2Text = t2.messages.at(-1).content[0].text
  const t2Meta = getAntigravityCacheMeta(t2)
  assert.equal(t2.agySessionLineage, undefined, 'Turn 2 复用原会话')
  assert.equal(t2Meta.reusedSession, true)
  assert.match(t2Text, /推开木门/)
  assert.match(t2Text, /状态：金币=8/, '变更的动态世界书条目完整发送')
  assert.match(t2Text, /本轮正文控制在 600–1000 字/, '短强指令每轮保鲜发送')
  assert.match(t2Text, /\[沿用前文预设规范：文风指南/, '长静态预设转极短锚点')
  assert.doesNotMatch(t2Text, /严禁替玩家决定行动/, '未变正文固定规则跳过')
  assert.doesNotMatch(t2Text, /灰枭城律法/, '未变长尾部世界书跳过')
  assert.doesNotMatch(t2Text, /长文风规范/, '未变长尾部预设跳过全文')
  assert.equal(t2Meta.tailSkippedUnits, 3)
  assert.ok(t2Meta.tailSavedChars > 1000)

  chatMessages.push({ role: 'user', turn: 2, text: '推开木门', messageUid: 'u2' })
  chatMessages.push({ role: 'assistant', turn: 2, text: '木门吱呀作响。', messageUid: 'a2' })

  // Turn 3：lore-law 临时失活（从水印移除）
  const t3 = runTurn({ turn: 3, userText: '四处张望', stateText: '状态：金币=8', includeLongLore: false, nowMs: 1_060_000 })
  assert.doesNotMatch(t3.messages.at(-1).content[0].text, /灰枭城律法/)
  assert.doesNotMatch(t3.messages.at(-1).content[0].text, /状态：金币=8/, '未变的动态状态也跳过')

  chatMessages.push({ role: 'user', turn: 3, text: '四处张望', messageUid: 'u3' })
  chatMessages.push({ role: 'assistant', turn: 3, text: '巡夜队走了过来。', messageUid: 'a3' })

  // Turn 4：lore-law 重新激活 -> 因失活时已清水印，本次必须全量重发
  const t4 = runTurn({ turn: 4, userText: '出示通行牌', stateText: '状态：金币=8', includeLongLore: true, nowMs: 1_090_000 })
  assert.match(t4.messages.at(-1).content[0].text, /灰枭城律法/, '失活后重新激活的世界书条目完整重发')

  chatMessages.push({ role: 'user', turn: 4, text: '出示通行牌', messageUid: 'u4' })
  chatMessages.push({ role: 'assistant', turn: 4, text: '巡夜队放行。', messageUid: 'a4' })

  // Turn 5（turnSeq=5，距离 Turn 1 已满 tailRefreshInterval=4）：长预设周期重申全文
  const t5 = runTurn({ turn: 5, userText: '登上台阶', stateText: '状态：金币=8', includeLongLore: true, nowMs: 1_120_000 })
  assert.match(t5.messages.at(-1).content[0].text, /长文风规范/, '达到刷新周期后长预设重申一次全文')
  assert.ok(getAntigravityCacheMeta(t5).tailRefreshedUnits >= 1)

  // 重生成（新 lineage）：水印清空，全量恢复所有尾部条目
  const regen = runTurn({ turn: 5, userText: '登上台阶', stateText: '状态：金币=8', includeLongLore: true, regenerate: true, nowMs: 1_130_000 })
  assert.match(regen.agySessionLineage, /^g1-\d+$/)
  assert.equal(getAntigravityCacheMeta(regen).reusedSession, false)
  assert.match(regen.messages.at(-1).content[0].text, /严禁替玩家决定行动/)
  assert.match(regen.messages.at(-1).content[0].text, /灰枭城律法/)
  assert.match(regen.messages.at(-1).content[0].text, /长文风规范/)
})

test('白手套尾部注入在 antigravity 适配器下复用会话且按条目水印去重，不触发 history-mutated', async () => {
  const state = createAntigravityAdapterState()
  const stableSystem = '<lorebook_constant>\n常驻世界书。\n</lorebook_constant>'
  const longLore = '【世界书 · 港城律法】\n' + '凡入港商船须登记货单并缴纳关税。'.repeat(40)
  const newLore = '【世界书 · 码头暗语】\n' + '三声短哨代表货主已到场。'.repeat(25)
  const opening = { id: 'a0', role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '海风吹过港城石阶。' }] }
  const u1 = { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '走向码头' }] }
  const inj1 = {
    id: 'f1:inject',
    role: 'user',
    source: { kind: 'plugin:dsh-tavern-pure-writer', form: 'inject', trace: { turn: 1 } },
    content: [{ type: 'text', text: longLore }]
  }
  const t1 = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'google/gemini-4-carbon',
    sessionId: 'wg-agy-1',
    system: stableSystem,
    messages: [opening, u1, inj1]
  }, state, { isTavernGame: true, forwardSystemPrompt: true, now: 1_000_000 })
  assert.match(t1.messages.at(-1).content[0].text, /港城律法/)

  const a1 = { id: 'a1', role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '你走到了码头边缘。' }] }
  const u2 = { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '吹三声短哨' }] }
  const inj2 = {
    id: 'f2:inject',
    role: 'user',
    source: { kind: 'plugin:dsh-tavern-pure-writer', form: 'inject', trace: { turn: 2 } },
    content: [{ type: 'text', text: [longLore, newLore].join('\n\n') }]
  }
  const t2 = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'google/gemini-4-carbon',
    sessionId: 'wg-agy-1',
    system: stableSystem,
    messages: [opening, u1, a1, u2, inj2]
  }, state, { isTavernGame: true, forwardSystemPrompt: true, now: 1_030_000 })
  const t2Meta = getAntigravityCacheMeta(t2)
  assert.equal(t2.agySessionLineage, undefined, 'Turn 2 复用原会话，不触发 history-mutated')
  assert.equal(t2Meta.reusedSession, true)
  const t2Text = t2.messages.at(-1).content[0].text
  assert.match(t2Text, /吹三声短哨/)
  assert.match(t2Text, /码头暗语/, '新增的世界书条目完整发送')
  assert.doesNotMatch(t2Text, /港城律法/, '上一轮已发送的未变白手套世界书条目被水印跳过')
  assert.equal(t2Meta.tailSkippedUnits, 1)
})

test('借冷自动洗盘（Idle-Aware Epoch Rebase）在空闲超 TTL 且累计尾部足够大时自动换代并支持落盘恢复', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-idle-rebase-'))
  try {
    const lineageFile = join(dir, 'antigravity-lineage.json')
    const state1 = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true, lineageFile })
    const history = [msg('assistant', '开场白')]
    let clock = 5_000_000

    for (let turn = 1; turn <= 4; turn += 1) {
      clock += 30_000
      const dynamicPayload = `【第${turn}轮动态状态】` + 'x'.repeat(3500)
      const res = projectAntigravityRequest({
        provider: 'antigravity',
        model: 'gemini-4-hydrogen',
        sessionId: 'story-idle',
        system: '固定人物卡',
        messages: [
          ...history,
          msg('user', `行动${turn}`, { kind: 'user' }),
          msg('user', dynamicPayload, { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }),
        ],
      }, state1, { isTavernGame: true, now: clock })
      assert.equal(res.agySessionLineage, undefined, `第 ${turn} 轮在热缓存期内复用同一会话`)
      history.push(msg('user', `行动${turn}`, { kind: 'user' }))
      history.push(msg('assistant', `回复${turn}`))
    }

    // 模拟重启恢复持久化状态，并推进空闲时间超过 AGY_IDLE_REBASE_MS（15 分钟）
    const state2 = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true, lineageFile })
    const afterIdle = projectAntigravityRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-idle',
      system: '固定人物卡',
      messages: [
        ...history,
        msg('user', '行动5', { kind: 'user' }),
        msg('user', '固定规则A', { kind: 'plugin:dsh-tavern', form: 'writing-rules' }),
      ],
    }, state2, { isTavernGame: true, now: clock + AGY_IDLE_REBASE_MS + 60_000 })

    const meta5 = getAntigravityCacheMeta(afterIdle)
    assert.match(afterIdle.agySessionLineage, /^g1-\d+$/, '空闲超 TTL 且累计尾部超阈值时触发借冷洗盘')
    assert.equal(meta5.rebaseReason, 'idle-rebase')
    assert.equal(meta5.reusedSession, false)
    assert.match(afterIdle.messages.at(-1).content[0].text, /固定规则A/, '洗盘后首轮全量携带最新规则')

    // 紧接着 30 秒后第 6 轮继续复用新 lineage，且未变规则被水印去重跳过
    history.push(msg('user', '行动5', { kind: 'user' }))
    history.push(msg('assistant', '回复5'))
    const turn6 = projectAntigravityRequest({
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-idle',
      system: '固定人物卡',
      messages: [
        ...history,
        msg('user', '行动6', { kind: 'user' }),
        msg('user', '固定规则A', { kind: 'plugin:dsh-tavern', form: 'writing-rules' }),
      ],
    }, state2, { isTavernGame: true, now: clock + AGY_IDLE_REBASE_MS + 90_000 })
    assert.equal(turn6.agySessionLineage, afterIdle.agySessionLineage, '洗盘后立即进入热复用')
    assert.equal(getAntigravityCacheMeta(turn6).reusedSession, true)
    assert.doesNotMatch(turn6.messages.at(-1).content[0].text, /固定规则A/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('registerModelStreamHooks 记录 antigravityCache 诊断元数据并向适配器传递 systemSections', async () => {
  const chat = { id: 'chat-agy-meta', sessionId: 'story-1', mode: 'story', requestMode: 'sillytavern' }
  const { collect, downstream, logged } = createStreamHarness({
    chatForSession: async () => chat,
    chatHeaderForSession: async (id) => (id === 'story-1' ? chat : undefined),
  })
  await collect({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-1',
    system: 'Card Persona',
    messages: [
      msg('assistant', 'Opening'),
      msg('user', 'Hello', { kind: 'user' }),
      msg('user', '规则内容', { kind: 'plugin:dsh-tavern', form: 'writing-rules' }),
    ],
  })
  assert.equal(logged.length, 1)
  assert.equal(logged[0].antigravityCache.reusedSession, false)
  assert.equal(logged[0].antigravityCache.tailTotalUnits, 1)
  assert.equal(downstream.length, 1)
})

test('story rewind references only the prior foreground turn and preserves a full fallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tavern-rewind-'))
  try {
    const settings = { lineageFile: join(dir, 'state.json'), isForwardSystemPromptEnabled: () => true }
    let state = createAntigravityAdapterState(settings)
    const send = (messages, extra = {}, context = {}) => projectAntigravityRequest({
      sessionId: 'story', provider: 'antigravity', model: 'gemini-4-neon', messages, ...extra,
    }, state, { isTavernGame: true, ...context })
    const opening = msg('assistant', 'opening')
    const first = [opening, msg('user', 'first')]
    const second = [...first, msg('assistant', 'chapter one'), msg('user', 'second')]
    const a = send(first)
    const b = send(second)
    assert.ok(a.agyStoryTurn.id)
    assert.equal(b.agyStoryTurn.rewind, undefined)
    state = createAntigravityAdapterState(settings)
    const regen = send(second)
    assert.deepEqual(regen.agyStoryTurn.rewind, { lineage: '', tip: b.agyStoryTurn.id })
    assert.notEqual(regen.agyStoryTurn.id, b.agyStoryTurn.id)
    assert.match(regen.agySessionLineage, /^g1-/)
    assert.equal(regen.messages[2].content[0].text, 'chapter one')
    const edited = send([...first, msg('assistant', 'edited chapter'), msg('user', 'third')])
    assert.deepEqual(edited.agyStoryTurn.rewind, { lineage: regen.agySessionLineage, tip: regen.agyStoryTurn.id })
    const rollback = send(first)
    assert.deepEqual(rollback.agyStoryTurn.rewind, { lineage: edited.agySessionLineage, tip: edited.agyStoryTurn.id })
    assert.equal(send(first, { model: 'other' }).agyStoryTurn.rewind, undefined)
    assert.equal(send(first, {}, { isBackgroundAgent: true }).agyStoryTurn, undefined)
    assert.equal(send(first, {}, { isTavernGame: false }).agyStoryTurn, undefined)
    assert.equal(send(first, { agyStoryContextTool: true }).agyStoryTurn, undefined)
    assert.equal(send(first, { purpose: 'compaction' }).agyStoryTurn, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('edits to the most recently completed pair trigger one rewind before the next turn', () => {
  for (const role of ['user', 'assistant']) {
    const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
    const send = messages => projectAntigravityRequest({
      sessionId: 'edited', provider: 'antigravity', model: 'gemini-4-neon', messages,
    }, state, { isTavernGame: true })
    const a = send([msg('user', 'first')])
    const history = projectChatHistoryMessages({ chat: { mode: 'story', messages: [
      { role: 'user', text: 'player', storyEdited: role === 'user' },
      { role: 'assistant', text: 'prose', storyEdited: role === 'assistant' },
    ] } })
    const second = [...history, msg('user', 'second')]
    const b = send(second)
    assert.deepEqual(b.agyStoryTurn.rewind, { lineage: '', tip: a.agyStoryTurn.id })
    const c = send([...second, msg('assistant', 'reply'), msg('user', 'third')])
    assert.equal(c.agyStoryTurn.rewind, undefined)
  }
})

for (const [edit, merged] of [['user', false], ['assistant', false], ['user', true], ['assistant', true], ['none', true]]) {
  test(`story rewind: provider gap (edit: ${edit}, merged: ${merged})`, t => {
    const dshHome = mkdtempSync(join(tmpdir(), 'tavern-edit-gap-'))
    t.after(() => rmSync(dshHome, { recursive: true, force: true }))
    const state = createAntigravityAdapterState({ dshHome, isForwardSystemPromptEnabled: () => true })
    const rows = []
    const send = (input, provider = 'antigravity') => projectAntigravityRequest({
      sessionId: 'gap', provider, model: provider === 'antigravity' ? 'model-a' : 'model-b',
      messages: [...projectChatHistoryMessages({ chat: { mode: 'story', messages: rows } }), msg('user', input)],
    }, state, { isTavernGame: true })
    const worldbookEntries = merged ? [{ ref: 'rule', text: 'fictional rule' }] : []
    // This edit is already in the hashed prefix. An injected user block makes
    // raw indices diverge from normalized indices before the next edit.
    rows.push({ role: 'user', text: 'old' }, { role: 'assistant', text: 'revised', storyEdited: true, worldbookEntries })
    const first = send('original')
    if (merged) rows.push({ role: 'user', text: 'part one' })
    rows.push({ role: 'user', text: edit === 'user' ? 'revised player' : 'original', storyEdited: edit === 'user' },
      { role: 'assistant', text: edit === 'assistant' ? 'revised reply' : 'reply', storyEdited: edit === 'assistant', worldbookEntries })
    send('elsewhere', 'other')
    rows.push({ role: 'user', text: 'elsewhere' }, { role: 'assistant', text: 'other reply' })
    const back = send('back')
    if (merged) {
      const group = back.messages.find(m => m.role === 'user' && m.content[0].text.includes('part one'))
      assert.match(group.content[0].text, /fictional rule/)
    }
    assert.deepEqual(back.agyStoryTurn.rewind, edit === 'none' ? undefined : { lineage: '', tip: first.agyStoryTurn.id })
    assert.equal(getAntigravityCacheMeta(back).reusedSession, edit === 'none')
    rows.push({ role: 'user', text: 'back' }, { role: 'assistant', text: 'continued' })
    const next = send('next')
    assert.equal(next.agyStoryTurn.rewind, undefined)
    assert.equal(getAntigravityCacheMeta(next).reusedSession, true)
  })
}

test('story rewind: a second assistant row does not hide an earlier edit from a legacy session', t => {
  const dshHome = mkdtempSync(join(tmpdir(), 'tavern-edit-legacy-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const lineageFile = join(dshHome, 'lineage.json')
  writeFileSync(lineageFile, JSON.stringify({ version: 3, sessions: {
    story: { gen: 0, model: 'model-a', historyHashes: [], turnSeq: 1 },
  } }))
  const state = createAntigravityAdapterState({ dshHome, lineageFile, isForwardSystemPromptEnabled: () => true })
  const history = projectChatHistoryMessages({ chat: { mode: 'story', messages: [
    { role: 'user', text: 'start' },
    { role: 'assistant', text: 'revised reply', storyEdited: true },
    { role: 'assistant', text: 'continuation' },
  ] } })
  const result = projectAntigravityRequest({
    sessionId: 'story', provider: 'antigravity', model: 'model-a', messages: [...history, msg('user', 'next')],
  }, state, { isTavernGame: true })
  assert.equal(result.agyStoryTurn.rewind, undefined, 'the legacy cache has no confirmed turn reference')
  assert.equal(getAntigravityCacheMeta(result).reusedSession, false)
  assert.match(result.agySessionLineage, /^g1-/)
})

const personaA = 'fictional persona A', personaB = 'fictional persona B'
for (const [scenario, discarded, current, prepend, next] of [
  ['unchanged', personaA, personaA, false, personaA],
  ['back to A', personaB, personaA, false, personaB],
  ['switch to B', personaB, personaB, true, personaB],
  ['empty', personaB, '', false, personaA],
  ['legacy', personaA, personaA, true, personaA],
  ['native', personaB, personaA, false, personaA],
]) {
  test(`story rewind: system fallback after restart (${scenario})`, t => {
    const dshHome = mkdtempSync(join(tmpdir(), 'tavern-rewind-system-'))
    t.after(() => rmSync(dshHome, { recursive: true, force: true }))
    const lineageFile = join(dshHome, 'lineage.json')
    const native = scenario === 'native'
    const restart = () => createAntigravityAdapterState({ dshHome, lineageFile, isForwardSystemPromptEnabled: () => native })
    let state = restart()
    const history = []
    const send = (system, player) => projectAntigravityRequest({
      sessionId: 'story', provider: 'antigravity', model: 'model-a', system,
      messages: [...history, msg('user', player)],
    }, state, { isTavernGame: true })
    const text = req => req.messages.at(-1).content[0].text
    const full = (system, player) => system && !native ? `System instructions:\n${system}\n\n${player}` : player
    const first = send(personaA, 'private input')
    history.push(msg('user', 'private input'), msg('assistant', 'private reply'))
    send(discarded, 'second')
    const saved = readFileSync(lineageFile, 'utf8')
    assert.doesNotMatch(saved, /fictional persona|private input|private reply/)
    const cache = JSON.parse(saved)
    assert.equal(cache.version, 3)
    if (scenario === 'legacy') {
      // Old v3 knows the latest system but has no evidence for the retained turn.
      const { id, turnSeq, accumulatedTailChars, changes } = cache.sessions.story.tailHistory[0]
      cache.sessions.story.tailHistory = [{ id, turnSeq, accumulatedTailChars, changes }]
      writeFileSync(lineageFile, JSON.stringify(cache))
    }
    state = restart()
    const regen = send(current, 'second')
    assert.equal(text(regen), full(current, 'second'), 'old bridges still get the complete request')
    const compact = regen.agyStoryTurn.tailAfter(first.agyStoryTurn.id, text(regen))
    assert.equal(compact.text, prepend ? full(current, 'second') : 'second')
    compact.commit()
    state = restart()
    history.push(msg('user', 'second'), msg('assistant', 'replacement'))
    const confirmed = current || personaA
    assert.equal(text(send(next, 'next')), next === confirmed ? 'next' : full(next, 'next'))
    history.push(msg('user', 'next'), msg('assistant', 'answer'))
    const different = next === personaA ? personaB : personaA
    assert.equal(text(send(different, 'later')), full(different, 'later'), 'never suppress a changed system')
  })
}

test('原地回退按保留轮次恢复尾部水印，连续重生成不推迟长预设刷新', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tavern-tail-rewind-'))
  try {
    const settings = { lineageFile: join(dir, 'lineage.json'), isForwardSystemPromptEnabled: () => true }
    let state = createAntigravityAdapterState(settings)
    const style = '长文风正文'.repeat(110)
    const history = []
    const send = (player, balance, secret) => {
      const entries = [{ ref: 'law', text: '城门宵禁' }, { ref: 'coins', text: '金币' + balance }]
      if (secret) entries.push({ ref: 'secret', text: '密道开启' })
      const kind = 'plugin:dsh-tavern'
      return projectAntigravityRequest({
        sessionId: 'castle', provider: 'antigravity', model: 'gemini-4-neon',
        messages: [...history, msg('user', player),
          msg('user', 'lore', { kind, form: 'worldbook-snapshot', worldbookEntries: entries }),
          msg('user', style, { kind, sections: [
            { name: 'tavern:runtime-preset-back', entryId: 'style', entryName: '文风', text: style },
            { name: 'tavern:runtime-preset-back', entryId: 'short', text: '短提醒' },
          ] }),
        ],
      }, state, { isTavernGame: true, tailRefreshInterval: 3 })
    }
    const text = req => req.messages.at(-1).content[0].text
    const after = (req, retained) => req.agyStoryTurn.tailAfter(retained.agyStoryTurn.id, text(req))
    const first = send('进城', 10, true)
    history.push(msg('user', '进城'), msg('assistant', '城内'))
    const second = send('购物', 8, false)
    history.push(msg('user', '购物'), msg('assistant', '买完'))
    const third = send('探索', 6, true)
    assert.match(text(third), /密道开启/)
    assert.doesNotMatch(text(third), /城门宵禁|长文风正文/)
    state = createAntigravityAdapterState(settings)
    const regen = send('探索', 8, true)
    assert.match(text(regen), /城门宵禁/)
    assert.match(text(regen), /长文风正文/)
    assert.equal(structuredClone(regen).agyStoryTurn.tailAfter, undefined)
    assert.equal(regen.agyStoryTurn.tailAfter('unknown', text(regen)), undefined)
    assert.equal(regen.agyStoryTurn.tailAfter(second.agyStoryTurn.id, 'modified'), undefined)
    const compact = after(regen, second)
    assert.match(compact.text, /探索/)
    assert.match(compact.text, /密道开启/)
    assert.match(compact.text, /短提醒/)
    assert.match(compact.text, /沿用前文预设规范/)
    assert.doesNotMatch(compact.text, /城门宵禁|长文风正文|金币/)
    assert.equal(state.sessions.get('castle').turnSeq, 1, '未确认恢复前保留完整请求的水印')
    compact.commit()
    assert.equal(getAntigravityCacheMeta(regen).turnSeq, 3)
    assert.equal(getAntigravityCacheMeta(regen).tailSkippedUnits, 3)
    const again = send('探索', 9, true)
    const reroll = after(again, second)
    assert.match(reroll.text, /金币9/)
    assert.match(reroll.text, /密道开启/)
    assert.doesNotMatch(reroll.text, /城门宵禁|长文风正文/)
    reroll.commit()
    history.push(msg('user', '探索'), msg('assistant', '新线索'))
    const fourth = send('调查', 9, true)
    assert.match(text(fourth), /长文风正文/)
    assert.match(text(fourth), /城门宵禁/)
    assert.doesNotMatch(text(fourth), /金币|密道开启/)
    history.splice(2)
    state = createAntigravityAdapterState(settings)
    const back = send('回到城内', 10, true)
    const restored = after(back, first)
    assert.doesNotMatch(restored.text, /金币|密道开启|长文风正文|城门宵禁/)
    restored.commit()
    assert.equal(state.sessions.get('castle').turnSeq, 2)
    assert.equal(state.sessions.get('castle').accumulatedTailChars,
      getAntigravityCacheMeta(first).accumulatedTailChars + '短提醒'.length + restored.text.match(/\[沿用前文预设规范：.*?\]/)[0].length)
    const stale = send('再试', 10, true)
    assert.equal(after(stale, second), undefined, '已被截掉的旧分支不能恢复')
    const candidate = after(stale, first)
    const latest = send('新请求', 11, true)
    candidate.commit()
    assert.equal(state.sessions.get('castle').storyTip, latest.agyStoryTurn.id)
    assert.equal(state.sessions.get('castle').turnSeq, 1)
    assert.doesNotMatch(readFileSync(settings.lineageFile, 'utf8'), /长文风正文|回到城内/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('酒馆流转发保留本地回退回调，完成日志采用确认后的去重统计', async () => {
  const chat = { id: 'chat-rewind', sessionId: 'story-1', mode: 'story' }
  let first, completed
  const { collect, logged } = createStreamHarness({
    chatForSession: async () => chat,
    chatHeaderForSession: async () => chat,
    onRequest(req) {
      const turn = req.agyStoryTurn
      if (turn.rewind) {
        const projected = turn.tailAfter(first, req.messages.at(-1).content[0].text)
        assert.doesNotMatch(projected.text, /尾部规则/)
        assert.match(projected.text, /第二轮/)
        projected.commit()
      }
      first ??= turn.id
    },
    onComplete(entry) { completed = entry },
  })
  const run = history => collect({
    provider: 'antigravity', model: 'gemini-4-neon', sessionId: 'story-1',
    messages: [...history, msg('user', '尾部规则', { kind: 'plugin:dsh-tavern', form: 'writing-rules' })],
  })
  const a = [msg('user', '第一轮')]
  const b = [...a, msg('assistant', '第一轮回复'), msg('user', '第二轮')]
  await run(a)
  await run(b)
  await run(b)
  assert.equal(logged.at(-1).antigravityCache.reusedSession, false)
  assert.equal(completed.antigravityCache.reusedSession, true)
  assert.equal(completed.antigravityCache.tailSkippedUnits, 1)
})

test('story rewind: a fresh retry remembers its full system after restart without commit', t => {
  const dshHome = mkdtempSync(join(tmpdir(), 'tavern-rewind-retry-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const restart = () => createAntigravityAdapterState({
    dshHome, lineageFile: join(dshHome, 'lineage.json'), isForwardSystemPromptEnabled: () => false,
  })
  const history = []
  const send = (state, player) => projectAntigravityRequest({
    sessionId: 'story', provider: 'antigravity', model: 'model-a', system: personaA,
    messages: [...history, msg('user', player)],
  }, state, { isTavernGame: true })
  const state = restart()
  const first = send(state, 'first')
  history.push(msg('user', 'first'), msg('assistant', 'reply'))
  send(state, 'second')
  const retry = send(state, 'second')
  const full = retry.messages.at(-1).content[0].text
  assert.equal(full, `System instructions:\n${personaA}\n\nsecond`)
  // The bridge previews a rewind but sends the full request on a new conversation instead.
  assert.equal(retry.agyStoryTurn.tailAfter(first.agyStoryTurn.id, full).text, 'second')
  history.push(msg('user', 'second'), msg('assistant', 'replacement'))
  const next = send(restart(), 'next')
  assert.equal(next.agySessionLineage, retry.agySessionLineage)
  assert.equal(next.messages.at(-1).content[0].text, 'next')
})

test('story rewind: provider-gap suffix edit restores retained storyTip state', t => {
  const dshHome = mkdtempSync(join(tmpdir(), 'tavern-rewind-tip-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const state = createAntigravityAdapterState({
    dshHome, lineageFile: join(dshHome, 'lineage.json'), isForwardSystemPromptEnabled: () => false,
  })
  const rule = msg('user', '尾部规则', { kind: 'plugin:dsh-tavern', form: 'writing-rules' })
  const firstHistory = [msg('user', 'first')]
  const first = projectAntigravityRequest({
    sessionId: 'story', provider: 'antigravity', model: 'model-a', system: personaA,
    messages: [...firstHistory, rule],
  }, state, { isTavernGame: true })
  const gapEdited = projectChatHistoryMessages({ chat: { mode: 'story', messages: [
    { role: 'user', text: 'first' },
    { role: 'assistant', text: 'agy reply' },
    { role: 'user', text: 'gap user' },
    { role: 'assistant', text: 'edited other provider reply', storyEdited: true },
  ] } })
  const switched = projectAntigravityRequest({
    sessionId: 'story', provider: 'antigravity', model: 'model-a', system: personaA,
    messages: [...gapEdited, msg('user', 'after gap'), rule],
  }, state, { isTavernGame: true })
  const full = switched.messages.at(-1).content[0].text
  assert.equal(switched.agyStoryTurn.rewind?.tip, first.agyStoryTurn.id)
  assert.match(full, /^System instructions:/)
  const compact = switched.agyStoryTurn.tailAfter(first.agyStoryTurn.id, full)
  assert.ok(compact, 'must restore state when the retained turn is previous.storyTip itself')
  assert.doesNotMatch(compact.text, /System instructions:/)
  assert.doesNotMatch(compact.text, /尾部规则/)
  assert.match(compact.text, /after gap/)
  compact.commit()
  assert.equal(getAntigravityCacheMeta(switched).turnSeq, 2)
  assert.equal(getAntigravityCacheMeta(switched).tailSkippedUnits, 1)
  assert.equal(switched.agyStoryTurn.tailAfter(undefined, full), undefined)
  assert.equal(switched.agyStoryTurn.tailAfter('', full), undefined)
})
