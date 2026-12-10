import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  createAntigravityAdapterState,
  detectAgyForwardSystemPrompt,
  projectAntigravityRequest,
} from '../tavern-plugin/lib/domain/antigravity-request-adapter.js'
import { createModelCalls } from '../tavern-plugin/lib/domain/model-calls.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'

const msg = (role, text, source, extra = {}) => ({
  role,
  content: [{ type: 'text', text }],
  ...(source ? { source } : {}),
  ...extra,
})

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

test('lineage tracking keeps sessionId on normal growth + tool loops and bumps on regen/edit/delete/opening-switch', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const send = (messages) => projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-1',
    system: 'persona',
    messages,
  }, state)

  // Turn 1 Step 1 (with opening)
  const t1s1 = send([msg('assistant', 'opening A'), msg('user', 'u1')])
  assert.equal(t1s1.sessionId, 'story-1')

  // Turn 1 Step 2 (tool loop inside same turn) -> stays on story-1
  const t1s2 = send([
    msg('assistant', 'opening A'),
    msg('user', 'u1'),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'tavern_read_variables', arguments: '{}' }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', name: 'tavern_read_variables', content: [{ type: 'text', text: '{}' }] }] },
  ])
  assert.equal(t1s2.sessionId, 'story-1')

  // Turn 2 Step 1 (committed u1 + a1, monotonic growth) -> keeps story-1 for prompt cache reuse
  const t2 = send([msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1'), msg('user', 'u2')])
  assert.equal(t2.sessionId, 'story-1')

  // Regenerate Turn 2 (history length did not grow past Turn 2's [opening A, u1, a1]) -> bumps to g1
  const t2Regen = send([msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1'), msg('user', 'u2')])
  assert.equal(t2Regen.sessionId, 'story-1:agy-g1')

  // Turn 3 after regen (monotonic growth from g1) -> stays on g1
  const t3 = send([
    msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1'),
    msg('user', 'u2'), msg('assistant', 'a2-new'), msg('user', 'u3'),
  ])
  assert.equal(t3.sessionId, 'story-1:agy-g1')

  // Edit floor a1 in place and send Turn 4 -> prefix hash mismatch bumps to g2
  const t4Edited = send([
    msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1-EDITED'),
    msg('user', 'u2'), msg('assistant', 'a2-new'), msg('user', 'u3'), msg('assistant', 'a3'), msg('user', 'u4'),
  ])
  assert.equal(t4Edited.sessionId, 'story-1:agy-g2')

  // Delete 1 floor / rollback back to Turn 2 -> history shrank -> bumps to g3
  const deleted = send([msg('assistant', 'opening A'), msg('user', 'u1'), msg('assistant', 'a1-EDITED'), msg('user', 'u2-retry')])
  assert.equal(deleted.sessionId, 'story-1:agy-g3')

  // Switch alternate opening -> floor 0 changed -> bumps to g4
  const switchedOpening = send([msg('assistant', 'opening B'), msg('user', 'u1-alt')])
  assert.equal(switchedOpening.sessionId, 'story-1:agy-g4')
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

test('detectAgyForwardSystemPrompt respects runtime-overrides.json over cordis.patch.yml', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fwd-cfg-'))
  try {
    const patchDir = join(dir, 'profiles', 'tavern', 'node_modules', 'dsh-agy-link')
    mkdirSync(patchDir, { recursive: true })
    writeFileSync(join(patchDir, 'cordis.patch.yml'), '- insert:\n    - id: agy-link\n      config:\n        forwardSystemPrompt: true\n')
    assert.equal(detectAgyForwardSystemPrompt({ dshHome: dir }), true)

    const ovDir = join(dir, 'agy-link')
    mkdirSync(ovDir, { recursive: true })
    writeFileSync(join(ovDir, 'runtime-overrides.json'), JSON.stringify({ forwardSystemPrompt: false }))
    assert.equal(detectAgyForwardSystemPrompt({ dshHome: dir }), false)

    writeFileSync(join(ovDir, 'runtime-overrides.json'), JSON.stringify({ forwardSystemPrompt: true }))
    assert.equal(detectAgyForwardSystemPrompt({ dshHome: dir }), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rewrites DSHT story compaction purpose to tavern-compaction on antigravity only', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const compact = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'tavern-compaction:story-1',
    purpose: 'compaction',
    messages: [msg('user', '请按中文剧情格式压缩')],
  }, state)
  assert.equal(compact.purpose, 'tavern-compaction')
  assert.equal(compact.sessionId, 'tavern-compaction:story-1')

  const merge = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'tavern-compaction-merge:story-1',
    purpose: 'compaction',
    messages: [msg('user', '请合并旧卷')],
  }, state)
  assert.equal(merge.purpose, 'tavern-compaction')

  const nonTavern = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'other-session',
    purpose: 'compaction',
    messages: [msg('user', 'generic compact')],
  }, state)
  assert.equal(nonTavern.purpose, 'compaction')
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
  assert.equal(captured[0].system, 'helper system rules')
  assert.equal(captured[0].messages.length, 1)
  assert.deepEqual(captured[0].messages[0].source, { kind: 'user' })
})

test('TavernService no longer hard-locks DSH_AGY_TRANSPORT env and cleans lingering libagy_bin.so', () => {
  const java = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/TavernService.java', import.meta.url), 'utf8')
  assert.equal(java.includes('env.put("DSH_AGY_TRANSPORT"'), false, 'DSH_AGY_TRANSPORT env must not override user ACP switch')
  assert.equal(java.includes('env.put("DSH_AGY_AUTO_WARMUP"'), false, 'DSH_AGY_AUTO_WARMUP env must not lock user toggle')
  assert.match(java, /static boolean isLingeringServerCommand\(String cmd\)[\s\S]*cmd\.contains\("libagy_bin\.so"\)/)
})

test('stage-payload.sh patches dsh-agy-link cordis.patch.yml with overridable defaults idempotently', () => {
  const stageScript = readFileSync(new URL('../android/native/stage-payload.sh', import.meta.url), 'utf8')
  const match = stageScript.match(/python3 - "\$P\/package\.json" "\$P\/node_modules\/dsh-agy-link\/package\.json" "\$P\/node_modules\/dsh-agy-link\/cordis\.patch\.yml" <<'PY'\n([\s\S]*?)\nPY/)
  assert.ok(match, 'expected inline python patch block in stage-payload.sh')
  const dir = mkdtempSync(join(tmpdir(), 'stage-agy-yml-'))
  try {
    const profilePkg = join(dir, 'profile-package.json')
    const agyPkg = join(dir, 'agy-package.json')
    const patchYml = join(dir, 'cordis.patch.yml')
    writeFileSync(profilePkg, JSON.stringify({ dependencies: {}, dsh: { profile: { bundles: [] } } }))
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

    for (let run = 0; run < 2; run += 1) {
      const res = spawnSync('python3', ['-c', match[1], profilePkg, agyPkg, patchYml], { encoding: 'utf8' })
      assert.equal(res.status, 0, res.stderr)
    }
    const yml = readFileSync(patchYml, 'utf8')
    assert.match(yml, /^        transport: 'cli'$/m)
    assert.match(yml, /^        autoWarmup: false$/m)
    assert.match(yml, /^        forwardSystemPrompt: true$/m)
    assert.match(yml, /^        mcpBridge: true$/m)
    assert.equal((yml.match(/^\s*transport:/gm) || []).length, 1, 'idempotent across repeated runs')
    assert.match(yml, /!!js "process\.env\.DSH_AGY_ENABLED/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('registerModelStreamHooks adapts antigravity streams without recursion and records request log once', async () => {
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
  const chat = { id: 'chat-1', sessionId: 'story-1', mode: 'story', requestMode: 'sillytavern' }
  registerModelStreamHooks({
    agentRegistry: new Map(),
    pluginBodyGeneration: null,
    backgroundAgentRunner: { owns: () => false, requestContext: () => null, requestSession: () => null },
    chatForSession: async () => chat,
    chatHeaderForSession: async (id) => (id === 'story-1' ? chat : undefined),
    compactionModel: async () => null,
    ctx,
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
    requestCoordinates: new Map([['story-1', { turn: 1 }]]),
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
  assert.equal(downstream[0].messages.length, 2)
  assert.deepEqual(downstream[0].messages[1].source, { kind: 'user' })
  assert.match(downstream[0].messages[1].content[0].text, /Worldbook Entry/)

  // Regenerate Turn 1: same history [Opening 1] -> bumps sessionId to story-1:agy-g1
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
  assert.equal(downstream[1].sessionId, 'story-1:agy-g1')
})
