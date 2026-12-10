import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  STORY_DENY_ALL_TOOLS_SETTINGS,
  STORY_SOFT_TOOL_CONSTRAINT,
  createAntigravityAdapterState,
  detectAgyForwardSystemPrompt,
  inspectAntigravityConfig,
  projectAntigravityRequest,
  syncAntigravityOverrides,
} from '../tavern-plugin/lib/domain/antigravity-request-adapter.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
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

test('stage-payload.sh patches dsh-agy-link cordis.patch.yml and dist/index.js idempotently', () => {
  const stageScript = readFileSync(new URL('../android/native/stage-payload.sh', import.meta.url), 'utf8')
  const match = stageScript.match(/python3 - "\$P\/package\.json" "\$P\/node_modules\/dsh-agy-link\/package\.json" "\$P\/node_modules\/dsh-agy-link\/cordis\.patch\.yml" "\$P\/node_modules\/dsh-agy-link\/dist\/index\.js" <<'PY'\n([\s\S]*?)\nPY/)
  assert.ok(match, 'expected inline python patch block in stage-payload.sh')
  const dir = mkdtempSync(join(tmpdir(), 'stage-agy-yml-'))
  try {
    const profilePkg = join(dir, 'profile-package.json')
    const agyPkg = join(dir, 'agy-package.json')
    const patchYml = join(dir, 'cordis.patch.yml')
    const distIndex = join(dir, 'index.js')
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
    writeFileSync(distIndex, [
      'constructor(e){this.opts=e,this.maxProcesses=e.maxProcesses??4,this.maxScopedProcesses=e.maxScopedProcesses??Math.max(4,this.maxProcesses)}',
      'function ub(e,t){let n=lb(t);if(e.lastCompactionKey!==void 0&&n.key!==void 0&&e.lastCompactionKey!==n.key)return!0;return!1}',
    ].join('\n'))

    for (let run = 0; run < 2; run += 1) {
      const res = spawnSync('python3', ['-c', match[1], profilePkg, agyPkg, patchYml, distIndex], { encoding: 'utf8' })
      assert.equal(res.status, 0, res.stderr)
    }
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

test('pure-story 3-mode tool guard applies only when tools are empty on a tavern game', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-guard-'))
  try {
    const isoDir = join(dir, 'agy-story-workspace')
    const baseReq = {
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      sessionId: 'story-guard',
      system: 'Persona',
      tools: [],
      messages: [msg('user', 'hi')],
    }

    const deny = projectAntigravityRequest(baseReq, null, {
      isTavernGame: true,
      storyToolGuard: 'deny-settings',
    })
    assert.deepEqual(deny.agySettings, STORY_DENY_ALL_TOOLS_SETTINGS)
    assert.equal(deny.agySandbox, undefined)
    assert.ok(deny.system.includes(STORY_SOFT_TOOL_CONSTRAINT))

    const sandbox = projectAntigravityRequest(baseReq, null, {
      isTavernGame: true,
      storyToolGuard: 'soft-sandbox',
    })
    assert.equal(sandbox.agySandbox, true)
    assert.equal(sandbox.agySettings, undefined)
    assert.ok(sandbox.system.includes(STORY_SOFT_TOOL_CONSTRAINT))

    const isolated = projectAntigravityRequest(baseReq, null, {
      isTavernGame: true,
      storyToolGuard: 'isolated-workspace',
      isolatedWorkspaceDir: isoDir,
    })
    assert.equal(existsSync(isoDir), true)
    assert.equal(isolated.agySettings, undefined)
    assert.equal(isolated.agySandbox, undefined)
    assert.ok(isolated.system.includes(STORY_SOFT_TOOL_CONSTRAINT))

    // When tools are present (tool mode), pure-story guard must NOT deny tools
    const withTools = projectAntigravityRequest({
      ...baseReq,
      tools: [{ name: 'submit_story', description: 'submit' }],
    }, null, {
      isTavernGame: true,
      storyToolGuard: 'deny-settings',
    })
    assert.equal(withTools.agySettings, undefined)
    assert.equal(withTools.system.includes(STORY_SOFT_TOOL_CONSTRAINT), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('separates static vs volatile role:system sections so options.system stays stable across turns', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const makeReq = (dynamicNote) => ({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-split',
    system: '',
    messages: [
      msg('system', 'Static Persona', {
        kind: 'plugin:dsh-tavern',
        form: 'snapshot',
        sections: [{ name: 'tavern:dsh-system', text: 'Static Persona' }],
      }),
      msg('system', dynamicNote, {
        kind: 'plugin:dsh-tavern',
        form: 'snapshot',
        sections: [{ name: 'tavern:runtime-preset-middle', text: dynamicNote }],
      }),
      msg('user', 'Next action', { kind: 'user' }),
    ],
  })

  const r1 = projectAntigravityRequest(makeReq('Turn 1 Time: 08:00'), state)
  const r2 = projectAntigravityRequest(makeReq('Turn 2 Time: 09:30'), state)
  assert.equal(r1.system, 'Static Persona')
  assert.equal(r2.system, 'Static Persona', 'static system stays identical despite volatile macro changes')
  assert.match(r1.messages[0].content[0].text, /Turn 1 Time: 08:00/)
  assert.match(r2.messages[0].content[0].text, /Turn 2 Time: 09:30/)
})

test('persists lineage across restarts and prunes stale older agy sessions.json bindings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-lineage-persist-'))
  try {
    const lineageFile = join(dir, 'antigravity-lineage.json')
    const agyDir = join(dir, 'agy-link')
    mkdirSync(agyDir, { recursive: true })
    const sessionsFile = join(agyDir, 'sessions.json')
    writeFileSync(sessionsFile, JSON.stringify({
      'story-p': { conversationId: 'conv-0' },
      'story-p:acc1': { conversationId: 'conv-0-acc1' },
      'other-session': { conversationId: 'conv-other' },
    }))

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

    // Simulate process restart: hydrate fresh state from disk and immediately regenerate Turn 1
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
    assert.equal(afterRestartRegen.sessionId, 'story-p:agy-g1')

    const pruned = JSON.parse(readFileSync(sessionsFile, 'utf8'))
    assert.equal('story-p' in pruned, false, 'stale base binding pruned')
    assert.equal('story-p:acc1' in pruned, false, 'stale account binding pruned')
    assert.equal(pruned['other-session'].conversationId, 'conv-other', 'unrelated session untouched')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('trailing assistant message (continue/prefill) appends continuation cue instead of repeating previous user input', () => {
  const state = createAntigravityAdapterState({ isForwardSystemPromptEnabled: () => true })
  const adapted = projectAntigravityRequest({
    provider: 'antigravity',
    model: 'gemini-4-hydrogen',
    sessionId: 'story-cont',
    system: 'Persona',
    messages: [
      msg('user', 'Describe the tavern.'),
      msg('assistant', 'The wooden door creaked open, revealing'),
    ],
  }, state)
  assert.equal(adapted.messages.length, 3)
  assert.equal(adapted.messages[2].role, 'user')
  assert.deepEqual(adapted.messages[2].source, { kind: 'user' })
  assert.match(adapted.messages[2].content[0].text, /续写请求/)
  assert.match(adapted.messages[2].content[0].text, /wooden door creaked open/)
})

test('inspectAntigravityConfig and syncAntigravityOverrides diagnose and fix dsh-agy-link settings safely', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-diag-'))
  try {
    const isoDir = join(dir, 'agy-story-workspace')
    mkdirSync(join(dir, 'agy-link'), { recursive: true })
    const before = inspectAntigravityConfig({
      dshHome: dir,
      host: 'desktop',
      storyToolGuard: 'isolated-workspace',
      isolatedWorkspaceDir: isoDir,
      disableCompaction: true,
    })
    assert.equal(before.installed, true)
    assert.equal(before.needsRecommendedFix, true)
    const codes = before.warnings.map(w => w.code)
    assert.ok(codes.includes('forwardSystemPrompt'))
    assert.ok(codes.includes('mcpBridge'))
    assert.ok(codes.includes('cloakSystemPrompt'))
    assert.ok(codes.includes('autoCompactOverride'))
    assert.ok(codes.includes('workspaceRoot'))

    const synced = syncAntigravityOverrides({
      dshHome: dir,
      storyToolGuard: 'isolated-workspace',
      isolatedWorkspaceDir: isoDir,
      disableCompaction: true,
      forceRecommended: true,
    })
    assert.equal(synced.changed, true)
    assert.equal(synced.overrides.workspaceRoot, isoDir)
    assert.equal(synced.overrides.autoCompactOverride, '100%')
    assert.equal(synced.overrides.forwardSystemPrompt, true)
    assert.equal(synced.overrides.mcpBridge, true)
    assert.equal(synced.overrides.allowAuxiliary, true)
    assert.equal(synced.overrides.cloakSystemPrompt, false)

    const after = inspectAntigravityConfig({
      dshHome: dir,
      host: 'desktop',
      storyToolGuard: 'isolated-workspace',
      isolatedWorkspaceDir: isoDir,
      disableCompaction: true,
    })
    assert.equal(after.warnings.length, 0)
    assert.equal(after.needsRecommendedFix, false)

    // Switching away from isolated-workspace clears Tavern's workspaceRoot without clobbering custom ones
    const cleared = syncAntigravityOverrides({
      dshHome: dir,
      storyToolGuard: 'deny-settings',
      isolatedWorkspaceDir: isoDir,
      disableCompaction: false,
    })
    assert.equal(cleared.overrides.workspaceRoot, '')
    assert.equal(cleared.overrides.autoCompactOverride, '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tavern-settings validates and presents antigravityStoryToolGuard and antigravityDisableCompaction', () => {
  const defaults = presentTavernSettings({}, {})
  assert.equal(defaults.antigravityStoryToolGuard, 'isolated-workspace')
  assert.equal(defaults.antigravityDisableCompaction, true)

  const patched = applyTavernSettingsPatch({}, {
    antigravityStoryToolGuard: 'deny-settings',
    antigravityDisableCompaction: false,
  })
  const presented = presentTavernSettings(patched, {})
  assert.equal(presented.antigravityStoryToolGuard, 'deny-settings')
  assert.equal(presented.antigravityDisableCompaction, false)

  assert.throws(() => applyTavernSettingsPatch({}, { antigravityStoryToolGuard: 'invalid-mode' }))
  assert.throws(() => applyTavernSettingsPatch({}, { antigravityDisableCompaction: 'yes' }))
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
  assert.equal(downstream[0].system, `Card Persona\n\n${STORY_SOFT_TOOL_CONSTRAINT}`)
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
