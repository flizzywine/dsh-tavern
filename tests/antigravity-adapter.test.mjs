import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Context } from '@deepseek-ai/cordis'
import {
  createAntigravityAdapterState,
  detectAgyForwardSystemPrompt,
  inspectAntigravityConfig,
  projectAntigravityRequest,
  syncAntigravityOverrides,
} from '../tavern-plugin/lib/domain/antigravity-request-adapter.js'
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

function createStreamHarness({ chatForSession, chatHeaderForSession, antigravitySettings }) {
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
      complete: async () => {},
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
  const active = await ctx.plugin(plugin, { enabled: true, forwardSystemPrompt: true, autoCompactOverride: '70%' })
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

  const disabled = await ctx.plugin(plugin, { enabled: false })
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
  assert.match(mainJava, /0xff181715/)
  assert.match(mainJava, /public void onConfigurationChanged\(Configuration newConfig\)/)
  assert.equal(mainJava.includes('new AlertDialog.Builder(this)'), false, 'all AlertDialogs should use theme-aware dialogBuilder()')

  const iconsPy = readFileSync(new URL('../android/native/make-icons.py', import.meta.url), 'utf8')
  assert.match(iconsPy, /values-night\/colors\.xml/)
  assert.match(iconsPy, /values-night\/styles\.xml/)
  assert.match(iconsPy, /#181715/)
})
