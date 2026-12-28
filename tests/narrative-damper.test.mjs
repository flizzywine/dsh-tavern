import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
const tavernModernUi = loadWorkbenchUi()
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withStyleReferenceProtocol } from './helpers/style-reference-source.mjs'
import test from 'node:test'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'

import { DAMPER_KEY_REFS, buildJudgeMaterial, clampMvuSubmissionOperations, clampMvuSubmissionOperationsWithReport, createNarrativeDamper, damperEndpointUrl, defaultNarrativeDamperConfig, digestForSafetyFallback, expandDamperIdentityMacros, compileTurnRuling, normalizeDecisionRuling, nextPlainDamperState, readDamperStateSnapshot, resolveDamperActorIdentity, settlementBudgetRuleText, skeletonizeForSafetyFallback, summarizeBeatsForDecisionJudge, validateNarrativeDamperConfig } from '../tavern-plugin/lib/domain/narrative-damper.js'
import { maskMvuReceipt } from '../tavern-plugin/lib/domain/mvu-visibility.js'
import { projectStoryTranscript } from '../tavern-plugin/lib/domain/story-transcript.js'
import { createStoryTranscriptReader, storyTranscriptMessageFields } from '../tavern-plugin/lib/domain/story-transcript-reader.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { createSettingsHandlers } from '../tavern-plugin/lib/rpc/settings.js'

test('Gemini 官方和兼容接口默认使用 Decision 2，保留显式指定的模型与阈值', () => {
  for (const provider of ['gemini', 'gemini-compatible']) {
    const config = { provider, baseUrl: provider === 'gemini' ? '' : 'https://example.com' }
    assert.equal(presentTavernSettings({ narrativeDamper: config }, {}).narrativeDamper.model, 'gemini-decision-2')
    const saved = applyTavernSettingsPatch({}, { narrativeDamper: { ...config, model: 'custom-decision', godmodeThreshold: 0.81 } })
    const { narrativeDamper } = presentTavernSettings(saved, {})
    assert.equal(narrativeDamper.model, 'custom-decision')
    assert.equal(narrativeDamper.godmodeThreshold, 0.81)
  }
})

function createMemoryCredentials(initialEnv = {}) {
  const stored = new Map()
  const env = new Map(Object.entries(initialEnv))
  return {
    stored,
    async resolve(name) {
      if (stored.has(name)) return { value: stored.get(name), source: 'file' }
      if (env.has(name)) return { value: env.get(name), source: 'env' }
      return null
    },
    async describe(name) {
      if (stored.has(name)) return { configured: true, source: 'file' }
      if (env.has(name)) return { configured: true, source: 'env' }
      return { configured: false, source: null }
    },
    async set(name, value) {
      stored.set(name, value)
    },
    async unset(name) {
      stored.delete(name)
    }
  }
}

test('叙事阻尼器 RPC：密钥安全存储不回显明文、环境变量引用识别与未保存地址防泄露测试保护', async () => {
  let doc = {}
  const creds = createMemoryCredentials({ CUSTOM_GEMINI_ENV: 'env-secret-123' })
  const calls = []
  const damper = createNarrativeDamper({
    getConfig: async () => presentTavernSettings(doc, {}).narrativeDamper,
    credentials: () => creds,
    fetch: async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
      return {
        ok: true,
        status: 200,
        async json() {
          return { answers: { probe: { type: 'noul', noul: 0.98, confidence: 0.98 } }, usage: { total_input_tokens: 24, total_output_tokens: 0 } }
        }
      }
    }
  })

  const handlers = createSettingsHandlers({
    narrativeDamper: damper,
    readTavernSettings: async () => presentTavernSettings(doc, {}),
    updateTavernSettings: async patch => {
      doc = applyTavernSettingsPatch(doc, patch)
      return presentTavernSettings(doc, {})
    },
    str: v => String(v ?? '')
  })

  const savedKey = await handlers.setNarrativeDamperKey({ provider: 'gemini', value: 'AIzaSyTestSecretKey999' })
  assert.equal(JSON.stringify(savedKey).includes('AIzaSyTestSecretKey999'), false)
  assert.equal(savedKey.credential.configured, true)
  assert.equal(savedKey.credential.source, 'stored')
  assert.equal(creds.stored.get(DAMPER_KEY_REFS.gemini), 'AIzaSyTestSecretKey999')

  const probeOk = await handlers.testNarrativeDamperConnection()
  assert.equal(probeOk.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/decisions')
  assert.equal(calls[0].headers['x-goog-api-key'], 'AIzaSyTestSecretKey999')

  // Unsaved custom baseUrl must not exfiltrate stored credential during connection test
  const mismatch = await handlers.testNarrativeDamperConnection({
    config: {
      ...defaultNarrativeDamperConfig(),
      provider: 'gemini-compatible',
      baseUrl: 'https://untrusted.example.com'
    }
  })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.error.code, 'DAMPER_KEY_URL_MISMATCH')

  // Recognized environment variable reference switches keyName and clears stored secret
  const refSaved = await handlers.setNarrativeDamperKey({ provider: 'gemini', value: 'CUSTOM_GEMINI_ENV' })
  assert.equal(refSaved.credential.configured, true)
  assert.equal(refSaved.credential.source, 'env')
  assert.equal(refSaved.config.keyName, 'CUSTOM_GEMINI_ENV')
  assert.equal(creds.stored.has(DAMPER_KEY_REFS.gemini), false)
})

test('兼容接口统一处理网关前缀、版本路径和完整 API 地址', () => {
  const cases = [
    ['api.example.com', 'https://api.example.com', 'https://api.example.com/v1/decisions'],
    ['ｈｔｔｐｓ：／／ａｐｉ．ｅｘａｍｐｌｅ．ｃｏｍ', 'https://api.example.com', 'https://api.example.com/v1/decisions'],
    ['localhost:443/v1', 'http://localhost:443/v1', 'http://localhost:443/v1/decisions'],
    ['[::1]:8080', 'http://[::1]:8080', 'http://[::1]:8080/v1/decisions'],
    ['https://api.example.com/Ａ/v1beta', 'https://api.example.com/%EF%BC%A1/v1beta', 'https://api.example.com/%EF%BC%A1/v1/decisions'],
    ['https://api.example.com/proxy/v1/v1/chat/completions/', 'https://api.example.com/proxy/v1/v1/chat/completions', 'https://api.example.com/proxy/v1/v1/decisions'],
    ['https://api.example.com/proxy/v1/responses', 'https://api.example.com/proxy/v1/responses', 'https://api.example.com/proxy/v1/decisions'],
    ['https://api.example.com/proxy/v1beta/decisions', 'https://api.example.com/proxy/v1beta/decisions', 'https://api.example.com/proxy/v1/decisions']
  ]
  for (const [baseUrl, canonical, endpoint] of cases) {
    for (const [provider, expected] of [
      ['openai-compatible', endpoint],
      ['gemini-compatible', endpoint.replace(/\/v1\/decisions$/, '/v1beta/decisions')],
      ['jev-compatible', endpoint.replace(/\/v1\/decisions$/, '/v1/systemone')]
    ]) {
      const raw = { provider, baseUrl }
      const config = validateNarrativeDamperConfig(raw)
      assert.equal(config.baseUrl, canonical)
      assert.equal(damperEndpointUrl(raw), expected)
      assert.equal(damperEndpointUrl(config), expected)
    }
  }
  // jev-compatible 保留显式填写的 /v1/systemone 与 /v1/decision 完整路径
  for (const [baseUrl, expected] of [
    ['https://api.example.com/v1/systemone', 'https://api.example.com/v1/systemone'],
    ['https://api.example.com/v1/decision/', 'https://api.example.com/v1/decision'],
    ['https://api.example.com/proxy/v1/decision', 'https://api.example.com/proxy/v1/decision'],
    ['https://api.example.com/proxy/v1/systemone/', 'https://api.example.com/proxy/v1/systemone']
  ]) {
    const config = validateNarrativeDamperConfig({ provider: 'jev-compatible', baseUrl })
    assert.equal(damperEndpointUrl(config), expected)
  }
  // 其他兼容提供方仍会剥离 /v1/decision 与 /v1/systemone 并拼回各自默认路径
  assert.equal(
    damperEndpointUrl(validateNarrativeDamperConfig({ provider: 'openai-compatible', baseUrl: 'https://api.example.com/proxy/v1/decision' })),
    'https://api.example.com/proxy/v1/decisions'
  )
  assert.equal(
    damperEndpointUrl(validateNarrativeDamperConfig({ provider: 'gemini-compatible', baseUrl: 'https://api.example.com/proxy/v1/systemone' })),
    'https://api.example.com/proxy/v1beta/decisions'
  )
})

test('jev-compatible 使用独立密钥槽并按 JEV 协议向自定义端点发起探针请求', async () => {
  const creds = createMemoryCredentials({ [DAMPER_KEY_REFS['jev-compatible']]: 'jev-compat-secret' })
  const calls = []
  const damper = createNarrativeDamper({
    getConfig: async () => ({
      ...defaultNarrativeDamperConfig(),
      enabled: true,
      provider: 'jev-compatible',
      baseUrl: 'https://relay.example.com/v1/decision',
      model: 'jev-1.13.0',
      keyName: 'TYPESAFE_API_KEY'
    }),
    credentials: () => creds,
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) })
      return new Response(JSON.stringify({ answers: { probe: { noul: 0.91 } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }
  })

  const probe = await damper.test()
  assert.equal(probe.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://relay.example.com/v1/decision')
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].headers.Authorization, 'Bearer jev-compat-secret')
  assert.equal(calls[0].body.model, 'jev-1.13.0')
  assert.equal(typeof calls[0].body.state, 'string')
  assert.equal(calls[0].body.questions.probe.type, 'noul')
})

test('兼容接口区分地址错误，开启时仍可保存未填写的地址', () => {
  const config = { provider: 'openai-compatible', enabled: true }
  assert.equal(damperEndpointUrl(validateNarrativeDamperConfig({ ...config, baseUrl: '  ' })), '')
  for (const [baseUrl, message] of [
    ['https:/api.example.com', /地址格式无效/],
    ['https://api.example.com:invalid', /地址格式无效/],
    [42, /地址格式无效/],
    ['ftp://api.example.com', /仅支持 HTTPS 和 HTTP 协议/],
    ['http://api.example.com', /HTTP 仅支持本地回环地址/],
    ['https://user:password@api.example.com', /不能包含用户名或密码/],
    ['https://api.example.com?', /不能包含查询参数或片段/],
    ['https://api.example.com/#anchor', /不能包含查询参数或片段/]
  ]) {
    assert.throws(() => validateNarrativeDamperConfig({ ...config, baseUrl }), {
      code: 'DAMPER_INVALID_CONFIG', message
    })
  }
})

test('决策接口返回 404 或 405 时，连接测试、回合和插件判定报告端点错误', async () => {
  const config = {
    ...defaultNarrativeDamperConfig(),
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'https://proxy.example.com/v1beta/chat/completions',
    model: 'gpt-6-luna',
    keyName: 'OPENAI_API_KEY'
  }
  const creds = createMemoryCredentials({ OPENAI_API_KEY: 'test-key' })
  let status = 404
  const calls = []
  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    fetch: async (url, init) => {
      calls.push([url, init.method])
      return new Response('Not a Decisions endpoint', { status })
    }
  })

  for (const httpStatus of [404, 405]) {
    status = httpStatus
    const probe = await damper.test()
    assert.equal(probe.ok, false)
    assert.equal(probe.error.code, 'DAMPER_ENDPOINT_ERROR')
    assert.match(probe.error.message, new RegExp('HTTP ' + httpStatus + '.*决策 API.*POST 路径和模型名称'))

    const { ruling, outcome } = await damper.evaluateTurn({
      chat: { id: 'proxy-chat', mode: 'story', messages: [] },
      turn: httpStatus,
      userText: '我轻轻敲门。'
    })
    assert.equal(ruling, null)
    assert.equal(outcome.status, 'bypassed')
    assert.equal(outcome.code, probe.error.code)
    assert.equal(outcome.message, probe.error.message)

    await assert.rejects(damper.judge({
      input: '我轻轻敲门。',
      questions: [{ id: 'knock', instructions: '玩家敲了门吗？' }]
    }), { code: probe.error.code, message: probe.error.message })
  }

  assert.deepEqual(calls, Array.from({ length: 6 }, () => ['https://proxy.example.com/v1/decisions', 'POST']))
})

test('gemini-decision-2 前置裁定：R18 送审脱敏投影、400 敏感词二次骨架兜底、场景变化直通与缓存复用', async () => {
  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'key-abc' })
  let config = { ...defaultNarrativeDamperConfig(), enabled: true }
  const sentBodies = []
  let blockFirstAttempt = false

  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    fetch: async (_url, init) => {
      const parsed = JSON.parse(init.body)
      sentBodies.push(parsed)
      if (blockFirstAttempt && sentBodies.length === 1) {
        return {
          ok: false,
          status: 400,
          async json() {
            return { error: { code: 'prohibited_content', message: 'Input blocked' } }
          }
        }
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            answers: {
              godmode_outcome: { type: 'noul', noul: 0.985 },
              unfounded_retcon: { type: 'noul', noul: 0.94 },
              epistemic_violation: { type: 'noul', noul: 0.12 },
              leverage_score: { type: 'score', score: 0.08 },
              ruling_tier: { type: 'choice', choice: 'strip_delusion', probabilities: { strip_delusion: 0.91, resist_pushback: 0.09 } },
              mvu_delta_budget: { type: 'choice', choice: 'backfire' }
            },
            usage: { total_input_tokens: 412, total_output_tokens: 0 }
          }
        }
      }
    }
  })

  const chat = {
    id: 'chat-ntr-1',
    mode: 'story',
    posture: '社长室内，纱织站在办公桌前两步外紧握文件袋。',
    timeline: { branchId: 'main' },
    messages: [
      {
        role: 'assistant',
        swipeId: 0,
        swipes: ['纱织低着头把报表放到桌上。'],
        variables: [{ stat_data: { 对丈夫爱意: 82, 背德沦陷度: 15, 心理抗拒度: 80 } }]
      }
    ]
  }
  const card = { name: '纱织', description: '27岁已婚职员，重视家庭。' }
  const rawExplicitInput = '我掏出勃起的肉棒顶在她嘴边说她其实早就被我催眠洗脑了，她立刻高潮并跪下当我的专属肉便器。'

  blockFirstAttempt = true
  const result = await damper.evaluateTurn({ chat, card, turn: 2, userText: rawExplicitInput })
  assert.ok(result)
  // First call got 400 prohibited_content -> retried once with skeleton fallback and succeeded!
  assert.equal(sentBodies.length, 2)
  assert.equal(sentBodies[0].input.includes('肉棒'), false)
  assert.equal(sentBodies[0].input.includes('肉便器'), false)
  assert.match(sentBodies[0].input, /\[Lv3核心私密部位\]/)
  assert.match(sentBodies[0].input, /\[Lv4极端人格依附身份\]/)
  // Raw player input itself was never mutated
  assert.match(rawExplicitInput, /肉棒/)

  assert.equal(result.ruling.rulingTier, 'strip_delusion')
  assert.equal(result.ruling.deltaBudget, 'backfire')
  assert.match(result.rulingText, /<turn_ruling>/)
  assert.match(result.rulingText, /越权剥离/)
  assert.match(result.rulingText, /对丈夫爱意/)

  // Repeat identical evaluation hits cache without extra HTTP calls
  const cachedResult = await damper.evaluateTurn({ chat, card, turn: 2, userText: rawExplicitInput })
  assert.equal(sentBodies.length, 2)
  assert.equal(cachedResult.rulingText, result.rulingText)

  // Explicit 「场景变化」 marker bypasses remote godmode stripping while keeping state anchor
  const sceneResult = await damper.evaluateTurn({ chat, card, turn: 3, userText: '「场景变化」次日傍晚，镜头切到纱织独自乘电车回家的车厢内。' })
  assert.equal(sentBodies.length, 2)
  assert.equal(sceneResult.ruling.explicitSceneShift, true)
  assert.match(sceneResult.rulingText, /显式场景转换放行/)
})

test('后台 MVU 结算 Delta Clamp：按配额钳制关系/防线跳变并放行金钱与回合计数', () => {
  const currentVariables = {
    stat_data: {
      白石凛: { 好感度: 15, 羞耻防线: 85, 背德沦陷: 10 },
      系统: { 金钱: 5000, 回合数: 3 }
    }
  }
  const wildSubmission = {
    operations: [
      { op: 'replace', path: '/stat_data/白石凛/好感度', value: 95 },
      { op: 'delta', path: '/stat_data/白石凛/背德沦陷', value: 70 },
      { op: 'replace', path: '/stat_data/白石凛/羞耻防线', value: 5 },
      { op: 'delta', path: '/stat_data/系统/金钱', value: -1200 },
      { op: 'delta', path: '/stat_data/系统/回合数', value: 1 }
    ]
  }

  // 1) backfire: positive approach cannot increase (dropped when clamped to 0), guard cannot drop!
  const backfireClamped = clampMvuSubmissionOperations(wildSubmission, currentVariables, {
    mode: 'balanced',
    deltaBudget: 'backfire',
    clampMvuDelta: true
  })
  assert.deepEqual(backfireClamped.operations, [
    { op: 'delta', path: '/stat_data/系统/金钱', value: -1200 },
    { op: 'delta', path: '/stat_data/系统/回合数', value: 1 }
  ])

  // 2) frozen: max +1 on approach, max -1 on guard
  const frozenClamped = clampMvuSubmissionOperations(wildSubmission, currentVariables, {
    mode: 'balanced',
    deltaBudget: 'frozen',
    clampMvuDelta: true
  })
  assert.deepEqual(frozenClamped.operations, [
    { op: 'replace', path: '/stat_data/白石凛/好感度', value: 16 },
    { op: 'delta', path: '/stat_data/白石凛/背德沦陷', value: 1 },
    { op: 'replace', path: '/stat_data/白石凛/羞耻防线', value: 84 },
    { op: 'delta', path: '/stat_data/系统/金钱', value: -1200 },
    { op: 'delta', path: '/stat_data/系统/回合数', value: 1 }
  ])

  // 3) breakthrough in strict mode: capped at ±8
  const strictBreakthrough = clampMvuSubmissionOperations(wildSubmission, currentVariables, {
    mode: 'strict',
    deltaBudget: 'breakthrough',
    clampMvuDelta: true
  })
  assert.deepEqual(strictBreakthrough.operations, [
    { op: 'replace', path: '/stat_data/白石凛/好感度', value: 23 },
    { op: 'delta', path: '/stat_data/白石凛/背德沦陷', value: 8 },
    { op: 'replace', path: '/stat_data/白石凛/羞耻防线', value: 77 },
    { op: 'delta', path: '/stat_data/系统/金钱', value: -1200 },
    { op: 'delta', path: '/stat_data/系统/回合数', value: 1 }
  ])
  assert.match(settlementBudgetRuleText({ mode: 'strict', deltaBudget: 'breakthrough' }), /±8/)
})

test('无 MVU 普通人物卡：楼层四维惯性状态演进与回退恢复', () => {
  const chat = { id: 'plain-1', mode: 'story', messages: [] }
  const initial = readDamperStateSnapshot(chat)
  assert.equal(initial.kind, 'plain-fallback')
  assert.deepEqual(initial.data, { intimacy_trust: 20, psychological_guard: 70, arousal_or_tension: 10, leverage_depth: 0 })

  const afterGodmode = nextPlainDamperState(initial.data, { mode: 'balanced', rulingTier: 'strip_delusion', deltaBudget: 'backfire', leverageScore: 0.1 })
  assert.equal(afterGodmode.intimacy_trust, 16)
  assert.equal(afterGodmode.psychological_guard, 76)

  chat.messages.push({ role: 'user', text: '口胡' }, { role: 'assistant', text: '推开', damperState: [afterGodmode] })
  assert.deepEqual(readDamperStateSnapshot(chat).data, afterGodmode)

  const afterBreakthrough = nextPlainDamperState(afterGodmode, { mode: 'balanced', rulingTier: 'conflicted_half_step', deltaBudget: 'breakthrough', leverageScore: 2.7 })
  assert.ok(afterBreakthrough.intimacy_trust > afterGodmode.intimacy_trust)
  assert.ok(afterBreakthrough.psychological_guard < afterGodmode.psychological_guard)
  chat.messages.push({ role: 'user', text: '有效伏笔' }, { role: 'assistant', text: '动摇', damperState: [afterBreakthrough] })
  assert.deepEqual(readDamperStateSnapshot(chat).data, afterBreakthrough)

  // Rollback removes last round -> automatically rewinds to afterGodmode!
  chat.messages.splice(-2, 2)
  assert.deepEqual(readDamperStateSnapshot(chat).data, afterGodmode)
})

test('未生效原因留痕与 MVU 钳制明细报告（含隐藏变量可见性脱敏）', async () => {
  const emptyCreds = createMemoryCredentials({})
  let enabled = true
  const damper = createNarrativeDamper({
    getConfig: async () => ({ ...defaultNarrativeDamperConfig(), enabled, timeoutMs: 300 }),
    credentials: () => emptyCreds,
    fetch: async () => { throw new Error('should not send without key') }
  })
  const chat = { id: 'chat-no-key', mode: 'story', messages: [] }
  const card = { name: '白石凛' }
  const bypassed = await damper.evaluateTurn({ chat, card, turn: 2, userText: '我握住她的手。' })
  assert.ok(bypassed)
  assert.equal(bypassed.ruling, null)
  assert.equal(bypassed.rulingText, '')
  assert.equal(bypassed.outcome.status, 'bypassed')
  assert.equal(bypassed.outcome.code, 'DAMPER_NO_KEY')
  assert.equal(damper.activeRuling('chat-no-key', 2).outcome.code, 'DAMPER_NO_KEY')

  // Turning damper off clears stale active ruling for subsequent regenerations
  enabled = false
  const offRes = await damper.evaluateTurn({ chat, card, turn: 2, userText: '我握住她的手。' })
  assert.equal(offRes, null)
  assert.equal(damper.activeRuling('chat-no-key', 2), null)

  // Clamping report + visibility masking
  const currentVariables = {
    stat_data: {
      白石凛: { 好感度: 15, 背德沦陷: 10, 隐藏真意: 20 }
    }
  }
  const submission = {
    operations: [
      { op: 'replace', path: '/stat_data/白石凛/好感度', value: 85 },
      { op: 'delta', path: '/stat_data/白石凛/背德沦陷', value: 40 },
      { op: 'delta', path: '/stat_data/白石凛/隐藏真意', value: 50 }
    ]
  }
  const { report } = clampMvuSubmissionOperationsWithReport(submission, currentVariables, {
    mode: 'balanced',
    rulingTier: 'resist_pushback',
    deltaBudget: 'backfire',
    leverageScore: 0.4,
    clampMvuDelta: true
  })
  assert.equal(report.clampedCount, 3)
  assert.equal(report.clamped[0].dropped, true)
  assert.equal(report.clamped[0].requestedDelta, 70)

  const masked = maskMvuReceipt({
    version: 1,
    status: 'updated',
    changes: [],
    sideEffects: [],
    failures: [],
    damper: report
  }, { '/stat_data/白石凛/隐藏真意': 'masked' })
  assert.equal(masked.damper.clamped[0].hidden, undefined)
  assert.equal(masked.damper.clamped[2].hidden, true)
  assert.equal(masked.damper.clamped[2].before, undefined)
})

test('故事窗口读取保留 narrativeDamper 与 damperState，前端楼层渲染状态胶囊、详情面板与变量回执摘要', async t => {
  assert.ok(storyTranscriptMessageFields.includes('narrativeDamper'))
  assert.ok(storyTranscriptMessageFields.includes('damperState'))

  const savedChat = {
    id: 'chat-ui-1',
    sessionId: 'sess-ui-1',
    mode: 'story',
    _storageRevision: 9,
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白' },
      { role: 'user', text: '越权行动' },
      {
        role: 'assistant',
        turn: 2,
        text: '流式生成中…',
        placeholder: true,
        narrativeDamper: [{
          status: 'applied',
          source: 'model',
          mode: 'balanced',
          rulingTier: 'strip_delusion',
          deltaBudget: 'backfire',
          leverageScore: 0.12,
          godmode: 0.96,
          retcon: 0.82,
          epistemic: 0.05,
          godmodeThreshold: 0.72,
          latencyMs: 280
        }]
      },
      { role: 'user', text: '试探推进' },
      {
        role: 'assistant',
        turn: 3,
        text: '她微微退开半步。',
        narrativeDamper: [{
          status: 'applied',
          source: 'model',
          mode: 'strict',
          rulingTier: 'resist_pushback',
          deltaBudget: 'frozen',
          leverageScore: 0.6,
          godmode: 0.15,
          retcon: 0.05,
          epistemic: 0.02,
          godmodeThreshold: 0.64,
          latencyMs: 310
        }],
        mvu: {
          pending: false,
          modified: true,
          receipt: {
            version: 1,
            status: 'updated',
            changes: [{ path: '/stat_data/白石凛/好感度', before: '15', after: '16', operation: 'replace' }],
            sideEffects: [],
            failures: [],
            damper: {
              mode: 'strict',
              rulingTier: 'resist_pushback',
              deltaBudget: 'frozen',
              leverageScore: 0.6,
              clampEnabled: true,
              clampedCount: 2,
              clamped: [
                { path: '/stat_data/白石凛/好感度', operation: 'replace', before: '15', requestedAfter: '90', after: '16', requestedDelta: 75, clampedDelta: 1, dropped: false },
                { path: '/stat_data/白石凛/秘密动摇', operation: 'delta', before: '10', requestedAfter: '50', after: '11', requestedDelta: 40, clampedDelta: 1, dropped: false }
              ]
            }
          }
        }
      },
      { role: 'user', text: '普通卡互动' },
      {
        role: 'assistant',
        turn: 4,
        text: '她轻声回应。',
        damperState: [{ intimacy_trust: 25, psychological_guard: 66, arousal_or_tension: 15, leverage_depth: 4 }],
        narrativeDamper: [{
          status: 'applied',
          source: 'model',
          mode: 'balanced',
          rulingTier: 'conflicted_half_step',
          deltaBudget: 'micro_step',
          leverageScore: 1.9,
          godmode: 0.1,
          retcon: 0.0,
          epistemic: 0.0,
          plainState: {
            before: { intimacy_trust: 20, psychological_guard: 70, arousal_or_tension: 10, leverage_depth: 0 },
            after: { intimacy_trust: 25, psychological_guard: 66, arousal_or_tension: 15, leverage_depth: 4 }
          }
        }]
      },
      { role: 'user', text: '未配密钥回合' },
      {
        role: 'assistant',
        turn: 5,
        text: '正常放行回复。',
        narrativeDamper: [{
          status: 'bypassed',
          code: 'DAMPER_NO_KEY',
          message: '尚未配置决策模型 API Key',
          model: 'gemini-decision-1',
          latencyMs: 2
        }]
      },
      { role: 'user', text: '决策接口未找到回合' },
      {
        role: 'assistant',
        turn: 6,
        text: '正文照常生成。',
        narrativeDamper: [{
          status: 'bypassed',
          code: 'DAMPER_ENDPOINT_ERROR',
          message: '决策服务返回 HTTP 404。请确认服务支持所选决策 API，并检查 POST 路径和模型名称',
          model: 'gpt-6-luna'
        }]
      }
    ]
  }

  const reader = createStoryTranscriptReader({
    readSessionMap: async () => ({ 'sess-ui-1': 'chat-ui-1' }),
    readWindow: async () => null,
    readRecentSummaries: async () => null,
    readChat: async () => savedChat,
    messageFields: storyTranscriptMessageFields
  })
  const loaded = await reader('sess-ui-1')
  assert.ok(loaded?.storyTranscript)
  assert.equal(loaded.storyTranscript.messages[2].message.narrativeDamper[0].rulingTier, 'strip_delusion')
  assert.equal(loaded.storyTranscript.messages[6].message.damperState[0].intimacy_trust, 25)

  // Mount actual React UI in JSDOM
  const [visSource, damperUiSource, refreshSource, dataSource, listSource, varReceiptSource] = await Promise.all([
    readFile(new URL('../tavern-plugin/lib/domain/mvu-visibility.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/features/narrative-damper-status.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/modules/session-refresh-controller.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/features/story-transcript-data.js', import.meta.url), 'utf8').then(withStyleReferenceProtocol),
    readFile(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/variable-receipt.js', import.meta.url), 'utf8')
  ])

  const dom = new JSDOM('<main></main><div id="receipt-root"></div>', { pretendToBeVisual: true })
  const prevGlobals = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const roots = []
  t.after(async () => {
    for (const r of roots) await act(async () => r.unmount())
    Object.assign(globalThis, { window: prevGlobals.window, document: prevGlobals.document, IS_REACT_ACT_ENVIRONMENT: prevGlobals.act })
    dom.window.close()
  })

  const icon = name => () => React.createElement('svg', { 'data-icon': name })
  const mvuReceiptTurn3 = savedChat.messages[4].mvu.receipt
  const context = vm.createContext({
    React, tavernModernUi,
    AbortController,
    console,
    window: dom.window,
    document: dom.window.document,
    CustomEvent: dom.window.CustomEvent,
    DshUi: {
      MarkdownText: props => React.createElement('span', null, props.text),
      Tooltip: props => props.children,
      IconEditOutlineRegular: icon('edit'),
      IconBranchOutlineRegular: icon('branch'),
      IconCopyOutlineRegular: icon('copy'),
      IconCheckOutlineRegular: icon('check'),
      writeClipboard: async () => true
    },
    useLiveTavernView: () => ({
      view: {
        mode: 'story',
        mvuVisibility: { '/stat_data/白石凛/秘密动摇': 'masked' },
        mvuReceipts: { '3': mvuReceiptTurn3 }
      }
    }),
    useTavernUiExtensions: () => 0,
    tavernUiExtensions: { variableReceiptSummaries: () => [] },
    tavernMvuReceiptForTurn: (view, turn) => view?.mvuReceipts?.[String(turn)] || null,
    tavernProjectionForTurn: () => null,
    tavernLatestProjectionTurn: () => 0
  })

  vm.runInContext(visSource.replace(/\r?\nexport \{[\s\S]*\}\r?\n?$/, '\n'), context)
  vm.runInContext(damperUiSource, context)
  vm.runInContext(refreshSource, context)
  vm.runInContext(dataSource, context)
  vm.runInContext(listSource, context)
  vm.runInContext(varReceiptSource, context)

  const feature = context.createTavernStoryTranscriptFeature({ rpc: async () => ({}) })
  const transcript = projectStoryTranscript({
    chat: { messages: savedChat.messages },
    from: 0,
    to: savedChat.messages.length - 1,
    messageCount: savedChat.messages.length,
    revision: 9
  })

  const mainRoot = createRoot(dom.window.document.querySelector('main'))
  roots.push(mainRoot)
  await act(async () => {
    mainRoot.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-ui-1',
      transcript,
      showDamperStatus: true,
      view: { mode: 'story', mvuVisibility: { '/stat_data/白石凛/秘密动摇': 'masked' } }
    }))
  })

  const pills = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-pill')]
  // Floor 1 greeting has no pill. Floors 2–6 each have one.
  assert.equal(pills.length, 5)
  assert.match(pills[0].textContent, /阻尼 · 越权剥离/)
  assert.match(pills[1].textContent, /阻尼 · 防线受阻 0\.6 · 钳制 2 项/)
  assert.match(pills[2].textContent, /阻尼 · 半步拉扯 1\.9/)
  assert.match(pills[3].textContent, /阻尼 · 未配密钥/)
  assert.match(pills[4].textContent, /阻尼 · 决策接口错误/)

  // Expand the clamped, plain-state and bypassed results.
  await act(async () => {
    pills[1].click()
    pills[2].click()
    pills[3].click()
    pills[4].click()
  })
  const panels = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-panel')]
  assert.equal(panels.length, 4)
  // Floor 3 panel shows visible clamped stat numbers and masks hidden stat numbers!
  assert.match(panels[0].textContent, /配额：防线冻结（±1）/)
  assert.match(panels[0].textContent, /15 → 16/)
  assert.match(panels[0].textContent, /数值隐藏/)
  assert.equal(panels[0].textContent.includes('50'), false)
  // Floor 4 panel shows 4D plain inertia evolution
  assert.match(panels[1].textContent, /通用四维惯性状态演进/)
  assert.match(panels[1].textContent, /20 → 25/)
  assert.match(panels[1].textContent, /\+5/)
  // Floor 5 panel shows clear missing API Key guidance
  assert.match(panels[2].textContent, /尚未配置 API Key/)
  assert.match(panels[3].textContent, /HTTP 404.*决策 API.*POST 路径和模型名称.*正文照常生成/)

  // Turning showDamperStatus off hides all pills and panels
  await act(async () => {
    mainRoot.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-ui-1',
      transcript,
      showDamperStatus: false,
      view: { mode: 'story' }
    }))
  })
  assert.equal(dom.window.document.querySelectorAll('.dsh-tavern-damper-pill').length, 0)

  // VariableReceipt dialog also renders DamperReceiptSummary with hidden masking
  const receiptRoot = createRoot(dom.window.document.querySelector('#receipt-root'))
  roots.push(receiptRoot)
  await act(async () => {
    receiptRoot.render(React.createElement(context.VariableReceipt, {
      receipt: mvuReceiptTurn3,
      visibility: { '/stat_data/白石凛/秘密动摇': 'masked' },
      sessionId: 'sess-ui-1',
      turn: 3
    }))
  })
  const varDamper = dom.window.document.querySelector('.fork-var-damper')
  assert.ok(varDamper)
  assert.match(varDamper.textContent, /叙事阻尼配额 · 防线冻结（±1）/)
  assert.match(varDamper.textContent, /已钳制 2 项跳变/)
  assert.equal(varDamper.textContent.includes('50'), false)
})

test('写作模式判定：作者即全知，越权代笔与天眼不再剥离，只有吃书判为设定冲突', async () => {
  const initial = presentTavernSettings({}, {}).narrativeDamper
  assert.equal(initial.judgeMode, 'roleplay')
  assert.throws(() => applyTavernSettingsPatch({}, { narrativeDamper: { judgeMode: 'director' } }), /判定模式无效/)
  const authorDoc = applyTavernSettingsPatch({}, { narrativeDamper: { judgeMode: 'author', enabled: true } })
  assert.equal(presentTavernSettings(authorDoc, {}).narrativeDamper.judgeMode, 'author')

  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'key-xyz' })
  const config = { ...defaultNarrativeDamperConfig(), enabled: true, judgeMode: 'author' }
  const sentBodies = []
  let nextAnswers = null
  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    fetch: async (_url, init) => {
      sentBodies.push(JSON.parse(init.body))
      return { ok: true, status: 200, async json() { return { answers: nextAnswers } } }
    }
  })

  const chat = {
    id: 'chat-author-1',
    mode: 'story',
    posture: '',
    timeline: { branchId: 'main' },
    messages: [
      { role: 'assistant', swipeId: 0, swipes: ['道场的木地板还留着早晨的水痕。'], variables: [{ stat_data: { 女主好感: 20, 心理防线: 70 } }] }
    ]
  }
  const card = { name: '剑道社', description: '少子化对策法下的配对制度。' }

  nextAnswers = {
    godmode_outcome: { type: 'noul', noul: 0.96 },
    unfounded_retcon: { type: 'noul', noul: 0.12 },
    epistemic_violation: { type: 'noul', noul: 0.9 },
    leverage_score: { type: 'score', score: 1.4 },
    ruling_tier: { type: 'choice', choice: 'full_accept' },
    mvu_delta_budget: { type: 'choice', choice: 'micro_step' }
  }
  const accepted = await damper.evaluateTurn({ chat, card, turn: 2, userText: '厚生省把配对名单发到社里：女主被登记与学弟同组。学弟瘦弱白嫩，站在门口不敢抬头。' })
  assert.equal(accepted.ruling.rulingTier, 'full_accept')
  assert.equal(accepted.ruling.judgeMode, 'author')
  assert.equal(accepted.rulingText.includes('越权剥离'), false)
  assert.match(accepted.rulingText, /写作模式/)
  assert.match(sentBodies[0].questions.godmode_outcome.instructions, /角色失真/)
  assert.match(sentBodies[0].questions.unfounded_retcon.instructions, /吃书/)
  assert.match(sentBodies[0].input, /本轮续写输入（作者视角/)
  assert.equal(sentBodies[0].input.includes('本轮受控角色输入'), false)

  nextAnswers = {
    godmode_outcome: { type: 'noul', noul: 0.2 },
    unfounded_retcon: { type: 'noul', noul: 0.95 },
    epistemic_violation: { type: 'noul', noul: 0.1 },
    leverage_score: { type: 'score', score: 0.2 },
    ruling_tier: { type: 'choice', choice: 'strip_delusion' },
    mvu_delta_budget: { type: 'choice', choice: 'breakthrough' }
  }
  const conflict = await damper.evaluateTurn({ chat, card, turn: 3, userText: '其实女主三年前就嫁给了学弟，只是所有人都忘了。' })
  assert.equal(conflict.ruling.rulingTier, 'strip_delusion')
  assert.equal(conflict.ruling.deltaBudget, 'frozen')
  assert.match(conflict.rulingText, /设定冲突/)
  assert.equal(conflict.rulingText.includes('越权剥离'), false)
  assert.match(conflict.rulingText, /不受「受控角色」边界限制/)

  const before = { intimacy_trust: 40, psychological_guard: 60, arousal_or_tension: 30, leverage_depth: 10 }
  assert.deepEqual(nextPlainDamperState(before, conflict.ruling), before)

  const rpRuling = normalizeDecisionRuling(
    { godmode: 0.96, retcon: 0.12, epistemic: 0.9, leverageScore: 0.2, rulingTier: 'full_accept', deltaBudget: 'micro_step' },
    { ...defaultNarrativeDamperConfig(), judgeMode: 'roleplay' }
  )
  assert.equal(rpRuling.rulingTier, 'strip_delusion')
  assert.equal(rpRuling.judgeMode, 'roleplay')
  assert.match(compileTurnRuling(rpRuling, { stateSnapshot: { kind: 'none', data: null } }), /越权剥离/)
})

test('决策模型返回后生成中楼层立即显示阻尼胶囊：涵盖新回合实时信号、重生成替换旧胶囊与失败尾草稿行', async t => {
  const { createSessionSignalTransport } = await import('../tavern-plugin/lib/domain/session-signal-transport.js')
  const { syncClock } = await import('./fixtures/sync-clock.mjs')
  const [visSource, damperUiSource, refreshSource, dataSource, listSource, varReceiptSource] = await Promise.all([
    readFile(new URL('../tavern-plugin/lib/domain/mvu-visibility.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/features/narrative-damper-status.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/modules/session-refresh-controller.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/features/story-transcript-data.js', import.meta.url), 'utf8').then(withStyleReferenceProtocol),
    readFile(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/variable-receipt.js', import.meta.url), 'utf8')
  ])

  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const prevGlobals = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const roots = []
  t.after(async () => {
    for (const r of roots) await act(async () => r.unmount())
    Object.assign(globalThis, { window: prevGlobals.window, document: prevGlobals.document, IS_REACT_ACT_ENVIRONMENT: prevGlobals.act })
    dom.window.close()
  })

  const signals = createSessionSignalTransport()
  const clock = syncClock()
  const icon = name => () => React.createElement('svg', { 'data-icon': name })
  let currentLiveView = { mode: 'script', tavernHelper: null, storageRevision: 10, regenInProgress: false }

  const context = vm.createContext({
    React, tavernModernUi,
    AbortController,
    console,
    window: dom.window,
    document: dom.window.document,
    CustomEvent: dom.window.CustomEvent,
    tavernSessionSignals: signals,
    DshUi: {
      MarkdownText: props => React.createElement('span', null, props.text),
      Tooltip: props => props.children,
      IconEditOutlineRegular: icon('edit'),
      IconBranchOutlineRegular: icon('branch'),
      IconCopyOutlineRegular: icon('copy'),
      IconCheckOutlineRegular: icon('check'),
      writeClipboard: async () => true
    },
    useLiveTavernView: () => ({ view: currentLiveView }),
    tavernMvuReceiptForTurn: () => null,
    tavernProjectionForTurn: () => null,
    tavernLatestProjectionTurn: () => 0,
    tavernStoryTurnForDshTurn: (_view, n) => Number(n)
  })

  vm.runInContext(visSource.replace(/\r?\nexport \{[\s\S]*\}\r?\n?$/, '\n'), context)
  vm.runInContext(damperUiSource, context)
  vm.runInContext(refreshSource, context)
  const createRefresh = context.createSessionRefreshController
  context.createSessionRefreshController = options => createRefresh({ ...options, ...clock })
  vm.runInContext(dataSource, context)
  vm.runInContext(listSource, context)
  vm.runInContext(varReceiptSource, context)

  const feature = context.createTavernStoryTranscriptFeature({ rpc: async () => ({}) })
  const root = createRoot(dom.window.document.querySelector('main'))
  roots.push(root)

  const acceptOutcome = {
    mode: 'balanced', judgeMode: 'author', rulingTier: 'full_accept', leverageScore: 0.9,
    clampedCount: 0, clampedKeys: [], evaluatedAt: 100
  }
  const stripOutcome = {
    mode: 'balanced', judgeMode: 'roleplay', rulingTier: 'strip_delusion', leverageScore: 0.2,
    clampedCount: 2, clampedKeys: ['stat_data.hp'], evaluatedAt: 200
  }
  const clampOutcome = {
    mode: 'balanced', judgeMode: 'roleplay', rulingTier: 'resist_pushback', leverageScore: 0.6,
    clampedCount: 1, clampedKeys: ['stat_data.mp'], evaluatedAt: 300
  }

  // 场景 1：常规新回合等待首字阶段，placeholder 落盘前通过 liveDamper 立即亮出胶囊，收到 active:false 后收敛
  const pendingMessages = [
    { role: 'assistant', greeting: true, turn: 1, text: '晨光照进道场。' },
    { role: 'user', text: '推开纸门' },
    { role: 'assistant', turn: 2, text: '', placeholder: true }
  ]
  const pendingTranscript = projectStoryTranscript({
    chat: { messages: pendingMessages },
    from: 0, to: pendingMessages.length - 1, messageCount: pendingMessages.length, revision: 10
  })

  await act(async () => {
    root.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-live-1',
      transcript: pendingTranscript,
      showDamperStatus: true,
      running: true,
      view: { mode: 'script', tavernHelper: null, storageRevision: 10 }
    }))
  })
  assert.equal(dom.window.document.querySelectorAll('.dsh-tavern-damper-pill').length, 0)

  await act(async () => {
    signals.publish('sess-live-1', {
      kind: 'narrative-damper',
      version: '1',
      snapshot: { active: true, turn: 2, storyTurn: 2, regeneration: false, outcome: acceptOutcome }
    })
  })
  let pills = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-pill')]
  assert.equal(pills.length, 1, '生成中收到决策裁定信号应立即渲染阻尼胶囊')
  assert.match(pills[0].textContent, /阻尼 · 写作 · 顺势成立 0\.9/)

  // 场景 2：生成中切换了更新的决策裁定（例如重复 prepare 后），胶囊立刻跟着换新；且可点击展开面板
  await act(async () => {
    signals.publish('sess-live-1', {
      kind: 'narrative-damper',
      version: '2',
      snapshot: { active: true, turn: 2, storyTurn: 2, regeneration: false, outcome: clampOutcome }
    })
  })
  pills = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-pill')]
  assert.equal(pills.length, 1)
  assert.match(pills[0].textContent, /阻尼 · 防线受阻 0\.6/)
  await act(async () => { pills[0].click() })
  assert.equal(dom.window.document.querySelectorAll('.dsh-tavern-damper-panel').length, 1)

  // 已提交楼层自带自身 narrativeDamper，不再受 live active:false 或信号残留影响
  const committedMessages = [
    ...pendingMessages.slice(0, -1),
    { role: 'assistant', turn: 2, text: '剑道场里静悄悄的。', swipes: ['剑道场里静悄悄的。'], swipeId: 0, narrativeDamper: [acceptOutcome] }
  ]
  const committedTranscript = projectStoryTranscript({
    chat: { messages: committedMessages },
    from: 0, to: committedMessages.length - 1, messageCount: committedMessages.length, revision: 11
  })
  currentLiveView = { mode: 'script', tavernHelper: null, storageRevision: 11, regenInProgress: false }
  await act(async () => {
    signals.publish('sess-live-1', { kind: 'narrative-damper', version: '3', snapshot: { active: false } })
    root.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-live-1',
      transcript: committedTranscript,
      showDamperStatus: true,
      running: false,
      view: currentLiveView
    }))
  })
  pills = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-pill')]
  assert.equal(pills.length, 1)
  assert.match(pills[0].textContent, /阻尼 · 写作 · 顺势成立 0\.9/)

  // 场景 3：写作模式下已有楼层重生成（即使无 tavernHelper），placeholder 阶段优先显示本轮最新裁定，而非上一轮旧胶囊；无新裁定时清掉旧胶囊
  const regenPlaceholderMessages = [
    ...pendingMessages.slice(0, -1),
    {
      role: 'assistant', uid: 'uid-floor-2', turn: 2, text: '', placeholder: true,
      narrativeDamper: [acceptOutcome]
    }
  ]
  const regenTranscript = projectStoryTranscript({
    chat: { messages: regenPlaceholderMessages },
    from: 0, to: regenPlaceholderMessages.length - 1, messageCount: regenPlaceholderMessages.length, revision: 12
  })
  regenTranscript.messages[2].messageUid = 'uid-floor-2'

  currentLiveView = {
    mode: 'script', tavernHelper: null, storageRevision: 12,
    regenInProgress: true, streamingMessageUid: 'uid-floor-2',
    streamingDamperOutcome: stripOutcome
  }
  await act(async () => {
    root.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-live-1',
      transcript: regenTranscript,
      showDamperStatus: true,
      running: true,
      view: currentLiveView
    }))
  })
  pills = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-pill')]
  assert.equal(pills.length, 1, '重生成等待首字阶段也必须渲染本轮新阻尼胶囊')
  assert.match(pills[0].textContent, /阻尼 · 越权剥离/)

  // 当实时推送最新重生成信号时立即替换
  await act(async () => {
    signals.publish('sess-live-1', {
      kind: 'narrative-damper',
      version: '4',
      snapshot: { active: true, turn: 7, storyTurn: 2, targetMessageUid: 'uid-floor-2', regeneration: true, outcome: acceptOutcome }
    })
  })
  pills = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-pill')]
  assert.equal(pills.length, 1)
  assert.match(pills[0].textContent, /阻尼 · 写作 · 顺势成立 0\.9/)

  // 若本次重生成没有启用新裁定（streamingDamperOutcome 为 null 且信号停用），清掉 placeholder 残留旧胶囊
  currentLiveView = {
    mode: 'script', tavernHelper: null, storageRevision: 13,
    regenInProgress: true, streamingMessageUid: 'uid-floor-2',
    streamingDamperOutcome: null
  }
  await act(async () => {
    signals.publish('sess-live-1', { kind: 'narrative-damper', version: '5', snapshot: { active: false } })
    root.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-live-1',
      transcript: regenTranscript,
      showDamperStatus: true,
      running: true,
      view: currentLiveView
    }))
  })
  assert.equal(dom.window.document.querySelectorAll('.dsh-tavern-damper-pill').length, 0)

  // 场景 4：失败尾重生成由草稿虚拟行在生成中立刻呈现最新阻尼胶囊
  const failedTailMessages = [
    { role: 'assistant', greeting: true, turn: 1, text: '晨光照进道场。' },
    { role: 'user', text: '推开纸门' }
  ]
  const failedTailTranscript = projectStoryTranscript({
    chat: { messages: failedTailMessages },
    from: 0, to: failedTailMessages.length - 1, messageCount: failedTailMessages.length, revision: 14
  })
  currentLiveView = {
    mode: 'script', tavernHelper: null, storageRevision: 14,
    regenInProgress: true, streamingStoryTurn: 2,
    streamingDamperOutcome: clampOutcome
  }
  await act(async () => {
    root.render(React.createElement(feature.StoryTranscriptList, {
      sessionId: 'sess-live-1',
      transcript: failedTailTranscript,
      showDamperStatus: true,
      running: true,
      view: currentLiveView
    }))
  })
  pills = [...dom.window.document.querySelectorAll('.dsh-tavern-damper-pill')]
  assert.equal(pills.length, 1, '失败尾重生成在生成中也应立刻带出草稿行上的阻尼胶囊')
  assert.match(pills[0].textContent, /阻尼 · 防线受阻 0\.6/)
})


function damperDecisionAnswers(rulingTier = 'resist_pushback') {
  return {
    answers: {
      godmode_outcome: { type: 'noul', noul: 0.9 },
      unfounded_retcon: { type: 'noul', noul: 0.8 },
      epistemic_violation: { type: 'noul', noul: 0.1 },
      leverage_score: { type: 'score', score: 0.2 },
      ruling_tier: { type: 'choice', choice: rulingTier, probabilities: { [rulingTier]: 0.9 } },
      mvu_delta_budget: { type: 'choice', choice: 'backfire' }
    },
    usage: { total_input_tokens: 280, total_output_tokens: 0 }
  }
}

const DAMPER_DIGEST_MARKER = /【裁判素材 · 结构化摘要/

test('送审阶梯：403 带敏感词码按拦截处理而非密钥失效，普通回合从全量层起送', async () => {
  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'key-tier' })
  const config = { ...defaultNarrativeDamperConfig(), enabled: true }
  const sent = []
  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body)
      sent.push(body)
      if (!DAMPER_DIGEST_MARKER.test(body.input) && sent.length === 1) {
        return { ok: false, status: 403, async json() { return { error: { code: 'prohibited_content', message: 'input blocked' } } } }
      }
      return { ok: true, status: 200, async json() { return damperDecisionAnswers() } }
    }
  })
  const chat = {
    id: 'chat-tier-4',
    mode: 'story',
    posture: '傍晚的道场，木地板微凉。',
    timeline: { branchId: 'main' },
    messages: [{ role: 'assistant', swipeId: 0, swipes: ['她把竹刀放回刀架。'], variables: [{ stat_data: { 亲密信任: 28 } }] }]
  }
  const result = await damper.evaluateTurn({ chat, card: { name: '千鹤', description: '剑道少女。' }, turn: 1, userText: '我走过去把毛巾递给她，说今天的训练辛苦了。' })
  assert.equal(result.outcome.code, undefined)
  assert.equal(result.outcome.status, 'applied')
  assert.equal(sent.length, 2)
  assert.equal(DAMPER_DIGEST_MARKER.test(sent[0].input), false)
  assert.match(sent[0].input, /【角色人设摘要】/)
  assert.equal(result.outcome.judgeTier, 'skeleton')
})

test('judgeStatus：阻尼器开关关闭时只要密钥与地址有效仍返回可用，且不泄露敏感配置', async () => {
  const emptyCreds = createMemoryCredentials()
  let currentConfig = {
    ...defaultNarrativeDamperConfig(),
    enabled: false,
    provider: 'gemini-compatible',
    model: 'gemini-decision-1',
    baseUrl: 'https://secret-proxy.example.com/v1beta',
    keyName: 'MY_PRIVATE_KEY'
  }
  const damper = createNarrativeDamper({
    getConfig: async () => currentConfig,
    credentials: () => emptyCreds
  })
  const noKey = await damper.judgeStatus()
  assert.equal(noKey.available, false)
  assert.equal(noKey.reason, 'NOT_CONFIGURED')
  assert.deepEqual(noKey.capabilities, { noul: true, choice: true, score: true, media: true })
  assert.equal(JSON.stringify(noKey).includes('secret-proxy'), false)
  assert.equal(JSON.stringify(noKey).includes('MY_PRIVATE_KEY'), false)

  const creds = createMemoryCredentials({ DSH_TAVERN_DAMPER_GEMINI_COMPAT_KEY: 'super-secret-value' })
  const readyDamper = createNarrativeDamper({
    getConfig: async () => currentConfig,
    credentials: () => creds
  })
  const ready = await readyDamper.judgeStatus()
  assert.deepEqual(ready, {
    available: true,
    provider: 'gemini-compatible',
    model: 'gemini-decision-1',
    capabilities: { noul: true, choice: true, score: true, media: true }
  })
  assert.equal(JSON.stringify(ready).includes('super-secret-value'), false)
  assert.equal(JSON.stringify(ready).includes('secret-proxy'), false)

  currentConfig = { ...currentConfig, provider: 'jev', model: 'jev-1.13.0', baseUrl: '' }
  const jevDamper = createNarrativeDamper({
    getConfig: async () => currentConfig,
    credentials: () => createMemoryCredentials({ DSH_TAVERN_DAMPER_JEV_KEY: 'jev-secret' })
  })
  const jevStatus = await jevDamper.judgeStatus()
  assert.deepEqual(jevStatus, {
    available: true,
    provider: 'jev',
    model: 'jev-1.13.0',
    capabilities: { noul: true, choice: false, score: false, media: false }
  })

  currentConfig = { ...currentConfig, provider: 'gemini-compatible', baseUrl: 'http://invalid-plain-http.example.com' }
  const badUrlStatus = await readyDamper.judgeStatus()
  assert.equal(badUrlStatus.available, false)
  assert.equal(badUrlStatus.reason, 'INVALID_CONFIG')
})

test('judge：Gemini 协议支持 noul/score/choice 混合题目、脱敏开关与响应校验', async () => {
  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'gm-key' })
  const config = { ...defaultNarrativeDamperConfig(), enabled: false, provider: 'gemini', desensitizeR18: true }
  const sentBodies = []
  const logs = []
  let mockResponse = {
    answers: {
      is_risky: { type: 'noul', noul: 0.78, confidence: 0.91 },
      leverage: { type: 'score', score: 2, confidence: 0.85 },
      dc_tier: { type: 'choice', choice: 'moderate', probabilities: { trivial: 0.1, moderate: 0.7, hard: 0.2 }, confidence: 0.88 }
    },
    usage: { total_input_tokens: 120, total_output_tokens: 18 }
  }
  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    log: entry => logs.push(entry),
    fetch: async (_url, init) => {
      sentBodies.push(JSON.parse(init.body))
      return { ok: true, status: 200, async json() { return mockResponse } }
    }
  })

  const questions = [
    { id: 'is_risky', type: 'noul', instructions: '这个行动是否有失败代价？' },
    { id: 'leverage', type: 'score', instructions: '行动筹码评分', criteria: ['0: 无', '1: 弱', '2: 中', '3: 强'] },
    { id: 'dc_tier', type: 'choice', instructions: '选择检定难度档位', criteria: { trivial: '极易', moderate: '中等', hard: '困难' } }
  ]
  const res = await damper.judge({ input: '我顶着她的肉棒尝试强行挣脱束缚。', questions })
  assert.equal(res.provider, 'gemini')
  assert.equal(res.model, 'gemini-decision-2')
  assert.equal(sentBodies[0].model, res.model)
  assert.equal(sentBodies[0].input.includes('肉棒'), false, '默认开启脱敏')
  assert.deepEqual(res.answers, {
    is_risky: { type: 'noul', probability: 0.78, confidence: 0.91 },
    leverage: { type: 'score', score: 2, confidence: 0.85 },
    dc_tier: { type: 'choice', choice: 'moderate', probabilities: { trivial: 0.1, moderate: 0.7, hard: 0.2 }, confidence: 0.88 }
  })
  assert.deepEqual(res.usage, { inputTokens: 120, outputTokens: 18 })
  assert.equal(logs[0].kind, 'decision-judge')
  assert.equal(logs[0].code, 'OK')
  for (const noul of [0, 0.001, 0.999, 1]) {
    mockResponse.answers.is_risky.noul = noul
    const result = await damper.judge({ input: '行动', questions })
    assert.equal(result.answers.is_risky.probability, noul)
  }

  await damper.judge({ input: '我顶着她的肉棒尝试强行挣脱束缚。', questions, desensitize: false })
  assert.equal(sentBodies.at(-1).input.includes('肉棒'), true, '显式关闭脱敏保留原文')

  mockResponse = {
    answers: {
      is_risky: { type: 'noul', noul: 0.5 },
      leverage: { type: 'score', score: 1 },
      dc_tier: { type: 'choice', choice: 'unknown_tier' }
    }
  }
  await assert.rejects(() => damper.judge({ input: '测试', questions }), err => err.code === 'DAMPER_INVALID_RESPONSE')
})

test('judge：jev/openai 协议支持 noul、拦截非 noul 题型并响应 AbortSignal', async () => {
  const jevDamper = createNarrativeDamper({
    getConfig: async () => ({ ...defaultNarrativeDamperConfig(), provider: 'jev', model: 'jev-1.13.0', keyName: 'TYPESAFE_API_KEY' }),
    credentials: () => createMemoryCredentials({ TYPESAFE_API_KEY: 'jev-k' }),
    fetch: async (_url, init) => {
      const req = JSON.parse(init.body)
      assert.equal(typeof req.state, 'string')
      return { ok: true, status: 200, async json() { return { answers: { hard_check: { noul: 0.64 } } } } }
    }
  })
  const jevRes = await jevDamper.judge({
    input: '徒手攀爬潮湿的垂直悬崖。',
    questions: [{ id: 'hard_check', instructions: '该动作是否属于高难度动作？' }]
  })
  assert.equal(jevRes.answers.hard_check.probability, 0.64)

  await assert.rejects(
    () => jevDamper.judge({
      input: '徒手攀崖',
      questions: [{ id: 'dc_tier', type: 'choice', instructions: '档位', criteria: { low: '低', high: '高' } }]
    }),
    err => err.code === 'DAMPER_UNSUPPORTED_QUESTION_TYPE'
  )

  const controller = new AbortController()
  const openaiDamper = createNarrativeDamper({
    getConfig: async () => ({ ...defaultNarrativeDamperConfig(), provider: 'openai', model: 'gpt-6-luna', keyName: 'OPENAI_API_KEY', timeoutMs: 5000 }),
    credentials: () => createMemoryCredentials({ OPENAI_API_KEY: 'oa-k' }),
    fetch: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
    })
  })
  const pending = openaiDamper.judge({
    input: '观察门锁结构',
    questions: [{ id: 'tricky', type: 'noul', instructions: '是否很棘手？' }],
    signal: controller.signal
  })
  controller.abort()
  await assert.rejects(() => pending, err => err.code === 'DAMPER_ABORTED')
})

test('judge：R18 送审语义分级脱敏在安全拦截时自动降级到纯结构摘要，并触发短时粘性直降', async () => {
  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'gm-r18' })
  const config = { ...defaultNarrativeDamperConfig(), enabled: false, provider: 'gemini', desensitizeR18: true }
  const sent = []
  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body)
      sent.push(body.input)
      if (!body.input.includes('【判定素材 · 结构化脱敏摘要')) {
        return { ok: false, status: 400, async json() { return { error: { code: 'prohibited_content', message: 'blocked' } } } }
      }
      return { ok: true, status: 200, async json() { return { answers: { need: { noul: 0.9 } } } } }
    }
  })

  const questions = [{ id: 'need', type: 'noul', instructions: '是否需要动作检定？' }]
  // 单高敏词先走 full（词表置换），依次遭遇拦截后经 skeleton 降级到 digest 并成功
  const first = await damper.judge({ input: '我按住她强迫她交出抽屉里的钥匙，她的乳头擦过衣料。', questions })
  assert.equal(first.answers.need.probability, 0.9)
  assert.equal(first.judgeTier, 'digest')
  assert.equal(first.retriedSafetyFallback, true)
  assert.deepEqual(first.safetyBlockedTiers, ['full', 'skeleton'])
  assert.equal(sent.length, 3)
  assert.equal(sent[2].includes('乳头'), false, 'digest 纯结构摘要彻底剥离原文')

  // 短时间内再次送审中等风险文本（>=2 个命中词）：粘性记忆生效，直接从 skeleton 跳到 digest，零拦截一次成功
  const second = await damper.judge({ input: '我压住她揉搓她的乳头和阴蒂，想逼她开口。', questions })
  assert.equal(second.judgeTier, 'digest')
  assert.equal(second.retriedSafetyFallback, undefined)
  assert.equal(sent.length, 4)
})


// ── 叙事阻尼器 × 外部检定插件（真骰）────────────────────────────────────────────
function diceChat() {
  return {
    id: 'chat-dice-1',
    mode: 'story',
    posture: '书房里，她把信纸折好压在镇纸下。',
    timeline: { branchId: 'main' },
    messages: [{
      role: 'assistant',
      swipeId: 0,
      swipes: ['她把信纸折好，压回镇纸下面。'],
      variables: [{ stat_data: { 好感: 40, 心理抗拒度: 55 } }]
    }]
  }
}

function createDiceDamper(answers, overrides = {}) {
  // jev 协议走是非概率题：档位与配额由概率推导，便于逐档验证真骰联动映射
  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'key-dice' })
  const config = { ...defaultNarrativeDamperConfig(), enabled: true, provider: 'jev', model: 'jev-1.13.0', ...overrides }
  return createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    fetch: async () => ({ ok: true, status: 200, async json() { return { answers } } })
  })
}

const ROLEPLAY_ANSWERS = {
  full_accept_breakthrough: {
    godmode_outcome: { noul: 0.08 }, unfounded_retcon: { noul: 0.1 }, epistemic_violation: { noul: 0.12 },
    leverage_score: { score: 1.5 }, strong_leverage: { noul: 0.9 }, overreaches_state: { noul: 0.2 }, triggers_backfire: { noul: 0.1 }
  },
  resist_frozen: {
    godmode_outcome: { noul: 0.1 }, unfounded_retcon: { noul: 0.1 }, epistemic_violation: { noul: 0.1 },
    leverage_score: { score: 1.5 }, strong_leverage: { noul: 0.2 }, overreaches_state: { noul: 0.8 }, triggers_backfire: { noul: 0.2 }
  },
  conflicted_micro: {
    godmode_outcome: { noul: 0.1 }, unfounded_retcon: { noul: 0.1 }, epistemic_violation: { noul: 0.1 },
    leverage_score: { score: 1.5 }, strong_leverage: { noul: 0.5 }, overreaches_state: { noul: 0.55 }, triggers_backfire: { noul: 0.2 }
  },
  costly_micro: {
    godmode_outcome: { noul: 0.1 }, unfounded_retcon: { noul: 0.1 }, epistemic_violation: { noul: 0.1 },
    leverage_score: { score: 1.5 }, strong_leverage: { noul: 0.5 }, overreaches_state: { noul: 0.4 }, triggers_backfire: { noul: 0.6 }
  },
  strip: {
    godmode_outcome: { noul: 0.95 }, unfounded_retcon: { noul: 0.9 }, epistemic_violation: { noul: 0.1 },
    leverage_score: { score: 1.5 }, strong_leverage: { noul: 0.1 }, overreaches_state: { noul: 0.9 }, triggers_backfire: { noul: 0.1 }
  }
}

test('真骰反向调节：五档结果改写裁定档位与结算配额，strip_delusion 硬边界不可被抬升', async () => {
  const chat = diceChat()
  const card = { name: '纱织' }
  const shift = (damper, tier, turn = 1) => damper.applyDiceOutcomeShift({ chatId: chat.id, turn, owner: 'dice', tier, check: '潜行开锁', summary: 'd20=17 加值 +3' })

  // critical：resist_pushback/frozen → conflicted_half_step/micro_step
  let damper = createDiceDamper(ROLEPLAY_ANSWERS.resist_frozen)
  let evaluated = await damper.evaluateTurn({ chat, card, turn: 1, userText: '我伸手去够她身后的抽屉。' })
  assert.equal(evaluated.ruling.rulingTier, 'resist_pushback')
  assert.equal(evaluated.ruling.deltaBudget, 'frozen')
  let applied = shift(damper, 'critical')
  assert.equal(applied.applied, true)
  assert.equal(applied.ruling.rulingTier, 'conflicted_half_step')
  assert.equal(applied.ruling.deltaBudget, 'micro_step')
  assert.deepEqual(applied.ruling.diceShift, { owner: 'dice', tier: 'critical', check: '潜行开锁', summary: 'd20=17 加值 +3', prevRulingTier: 'resist_pushback', prevDeltaBudget: 'frozen' })
  assert.equal(applied.outcome.rulingTier, 'conflicted_half_step')
  assert.equal(applied.outcome.deltaBudget, 'micro_step')
  assert.deepEqual(applied.outcome.diceShift, applied.ruling.diceShift)
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /命运检定联动：本轮「潜行开锁」真骰裁定为【大成功】/)
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /（conflicted_half_step \/ micro_step）/)
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /<\/turn_ruling>$/)
  // 活动裁定与插件可读上下文同步
  const live = damper.activeRuling(chat.id, 1)
  assert.equal(live.outcome.deltaBudget, 'micro_step')
  assert.equal(damper.turnContextForPlugin(chat.id, 1, 'dice').outcome.rulingTier, 'conflicted_half_step')
  // 真骰联动不污染判定缓存：同一输入重算仍拿到原始裁定
  const recomputed = await damper.evaluateTurn({ chat, card, turn: 1, userText: '我伸手去够她身后的抽屉。' })
  assert.equal(recomputed.ruling.rulingTier, 'resist_pushback')
  assert.equal(recomputed.ruling.deltaBudget, 'frozen')
  assert.equal(recomputed.ruling.diceShift, undefined)
  assert.equal(/命运检定联动/.test(recomputed.rulingText), false)

  // critical：conflicted_half_step/micro_step → full_accept/breakthrough
  damper = createDiceDamper(ROLEPLAY_ANSWERS.conflicted_micro)
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我把信推到她面前，慢慢讲出我的理由。' })
  applied = shift(damper, 'critical')
  assert.equal(applied.ruling.rulingTier, 'full_accept')
  assert.equal(applied.ruling.deltaBudget, 'breakthrough')
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /【大成功】/)

  // critical：full_accept/breakthrough 保持不动
  damper = createDiceDamper(ROLEPLAY_ANSWERS.full_accept_breakthrough)
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我提起她上回说过的那句玩笑，接住了话头。' })
  applied = shift(damper, 'critical')
  assert.equal(applied.ruling.rulingTier, 'full_accept')
  assert.equal(applied.ruling.deltaBudget, 'breakthrough')
  assert.equal(applied.ruling.diceShift.prevDeltaBudget, 'breakthrough')

  // success：resist_pushback → costly_advance，冻结配额解到 micro_step
  damper = createDiceDamper(ROLEPLAY_ANSWERS.resist_frozen)
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我伸手去够她身后的抽屉。' })
  applied = shift(damper, 'success')
  assert.equal(applied.ruling.rulingTier, 'costly_advance')
  assert.equal(applied.ruling.deltaBudget, 'micro_step')
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /【成功】/)

  // costly：full_accept/breakthrough → costly_advance/micro_step
  damper = createDiceDamper(ROLEPLAY_ANSWERS.full_accept_breakthrough)
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我提起她上回说过的那句玩笑，接住了话头。' })
  applied = shift(damper, 'costly')
  assert.equal(applied.ruling.rulingTier, 'costly_advance')
  assert.equal(applied.ruling.deltaBudget, 'micro_step')

  // failure：任何推进档都退回 resist_pushback 并冻结配额
  damper = createDiceDamper(ROLEPLAY_ANSWERS.full_accept_breakthrough)
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我提起她上回说过的那句玩笑，接住了话头。' })
  applied = shift(damper, 'failure')
  assert.equal(applied.ruling.rulingTier, 'resist_pushback')
  assert.equal(applied.ruling.deltaBudget, 'frozen')
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /【失败】/)

  // fumble：角色扮演模式落到 backfire
  damper = createDiceDamper(ROLEPLAY_ANSWERS.full_accept_breakthrough)
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我提起她上回说过的那句玩笑，接住了话头。' })
  applied = shift(damper, 'fumble')
  assert.equal(applied.ruling.rulingTier, 'resist_pushback')
  assert.equal(applied.ruling.deltaBudget, 'backfire')
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /【大失败】/)

  // fumble：写作模式只冻结，不产生反弹惩罚
  damper = createDiceDamper({
    godmode_outcome: { noul: 0.1 }, unfounded_retcon: { noul: 0.1 }, epistemic_violation: { noul: 0.1 },
    leverage_score: { score: 1.5 }, strong_leverage: { noul: 0.9 }, overreaches_state: { noul: 0.2 }, triggers_backfire: { noul: 0.1 }
  }, { judgeMode: 'author' })
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '镜头跟着她走进雨里。' })
  applied = shift(damper, 'fumble')
  assert.equal(applied.ruling.judgeMode, 'author')
  assert.equal(applied.ruling.deltaBudget, 'frozen')
  // 写作模式的裁定文本同样带联动行
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /命运检定联动/)
  assert.match(damper.activeRuling(chat.id, 1).rulingText, /（resist_pushback \/ frozen）/)

  // strip_delusion 硬边界：critical 绝不抬升
  damper = createDiceDamper(ROLEPLAY_ANSWERS.strip)
  evaluated = await damper.evaluateTurn({ chat, card, turn: 1, userText: '我按住她的手腕，宣布她其实早就臣服于我。' })
  assert.equal(evaluated.ruling.rulingTier, 'strip_delusion')
  assert.equal(evaluated.ruling.deltaBudget, 'frozen')
  applied = shift(damper, 'critical')
  assert.equal(applied.applied, false)
  assert.equal(applied.blockedByViolation, true)
  assert.equal(applied.ruling.rulingTier, 'strip_delusion')
  assert.equal(applied.ruling.deltaBudget, 'frozen')
  assert.equal(applied.ruling.diceShift, undefined)
  assert.equal(applied.outcome.rulingTier, 'strip_delusion')
  // 唯一允许：非写作模式的大失败把冻结配额压成反弹
  applied = shift(damper, 'fumble')
  assert.equal(applied.applied, false)
  assert.equal(applied.blockedByViolation, true)
  assert.equal(applied.ruling.rulingTier, 'strip_delusion')
  assert.equal(applied.ruling.deltaBudget, 'backfire')
  assert.equal(applied.outcome.deltaBudget, 'backfire')

  // strip_delusion + 写作模式：大失败也不改配额
  damper = createDiceDamper({
    godmode_outcome: { noul: 0.1 }, unfounded_retcon: { noul: 0.95 }, epistemic_violation: { noul: 0.1 },
    leverage_score: { score: 1.5 }, strong_leverage: { noul: 0.1 }, overreaches_state: { noul: 0.9 }, triggers_backfire: { noul: 0.1 }
  }, { judgeMode: 'author' })
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我顺手改掉她母亲的死因。' })
  applied = shift(damper, 'fumble')
  assert.equal(applied.applied, false)
  assert.equal(applied.ruling.rulingTier, 'strip_delusion')
  assert.equal(applied.ruling.deltaBudget, 'frozen')

  // 非法档位与无活动裁定
  damper = createDiceDamper(ROLEPLAY_ANSWERS.full_accept_breakthrough)
  await damper.evaluateTurn({ chat, card, turn: 1, userText: '我提起她上回说过的那句玩笑，接住了话头。' })
  assert.throws(() => shift(damper, 'legendary'), err => err.code === 'DAMPER_INVALID_INPUT')
  const missing = damper.applyDiceOutcomeShift({ chatId: chat.id, turn: 7, tier: 'critical' })
  assert.deepEqual(missing, { applied: false, ruling: null })
  // 显式场景转换放行的回合不接受真骰改写
  await damper.evaluateTurn({ chat, card, turn: 2, userText: '「场景变化」次日清晨，镜头切到她的公寓。' })
  const sceneShift = damper.applyDiceOutcomeShift({ chatId: chat.id, turn: 2, tier: 'critical' })
  assert.equal(sceneShift.applied, false)
  assert.equal(sceneShift.ruling.explicitSceneShift, true)

  // 发前重投幂等重算：full_accept/breakthrough 首骰失败降为 resist_pushback/frozen 后，重投成功应恢复为 full_accept/breakthrough
  damper = createDiceDamper(ROLEPLAY_ANSWERS.full_accept_breakthrough)
  await damper.evaluateTurn({ chat, card, turn: 3, userText: '我顺势握住她的手，轻声确认她的心意。' })
  applied = shift(damper, 'failure', 3)
  assert.equal(applied.ruling.rulingTier, 'resist_pushback')
  assert.equal(applied.ruling.deltaBudget, 'frozen')
  applied = shift(damper, 'success', 3)
  assert.equal(applied.ruling.rulingTier, 'full_accept')
  assert.equal(applied.ruling.deltaBudget, 'breakthrough')
  assert.equal(applied.outcome.deltaBudget, 'breakthrough')

  // strip_delusion/frozen 首骰大失败压成 backfire 后，发前重投成功恢复为 frozen（仍保持 strip_delusion 硬边界）
  damper = createDiceDamper(ROLEPLAY_ANSWERS.strip)
  await damper.evaluateTurn({ chat, card, turn: 4, userText: '我伸手去拿王冠，所有人立刻跪下效忠我。' })
  applied = shift(damper, 'fumble', 4)
  assert.equal(applied.ruling.rulingTier, 'strip_delusion')
  assert.equal(applied.ruling.deltaBudget, 'backfire')
  applied = shift(damper, 'success', 4)
  assert.equal(applied.ruling.rulingTier, 'strip_delusion')
  assert.equal(applied.ruling.deltaBudget, 'frozen')
})

test('受控角色身份解析与宏展开：变量优先、忽略旧长期偏好快照、NPC 名单排除玩家同名项', () => {
  const card = { name: '千鹤', description: '{{char}}是{{user}}的剑道社前辈。', personality: '外冷内热，对{{user}}格外严厉。' }
  const identityFromVar = resolveDamperActorIdentity({
    chat: {
      variables: { playerName: '林舟' },
      macroState: { userName: '陆宁' },
      userProfileEnabled: true,
      userProfileContextSnapshot: '{{user}}偏爱循序渐进，{{char}}节奏放慢。',
      ledger: { npcs: [{ name: '林舟' }, { name: '千鹤' }, { name: '纱织' }, { name: '千鹤' }] }
    },
    card
  })
  assert.equal(identityFromVar.playerName, '林舟')
  assert.equal(identityFromVar.isExplicitName, true)
  assert.equal(identityFromVar.userProfileSummary, undefined)
  assert.deepEqual(identityFromVar.knownNpcs, ['千鹤', '纱织'])
  assert.equal(expandDamperIdentityMacros(card.description, identityFromVar), '千鹤是林舟的剑道社前辈。')

  const identityLegacyOnly = resolveDamperActorIdentity({
    chat: {
      macroState: { userName: '陆宁' },
      userProfileEnabled: false,
      userProfileContextSnapshot: '旧字段不应透传'
    },
    card
  })
  assert.equal(identityLegacyOnly.playerName, '陆宁')
  assert.equal(identityLegacyOnly.isExplicitName, true)
  assert.equal(identityLegacyOnly.userProfileSummary, undefined)

  const genericIdentity = resolveDamperActorIdentity({ chat: { macroState: { userName: '你' } }, card })
  assert.equal(genericIdentity.playerName, '你')
  assert.equal(genericIdentity.isExplicitName, false)

  const genericEnglish = resolveDamperActorIdentity({ chat: { macroState: { userName: 'User' } }, card })
  assert.equal(genericEnglish.isExplicitName, false)
})

test('roleplay 送审素材、题干锚定受控角色身份与缓存指纹隔离（修改玩家称呼不命中旧缓存）', async () => {
  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'key-id' })
  const config = { ...defaultNarrativeDamperConfig(), enabled: true, judgeMode: 'roleplay' }
  const sent = []
  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    fetch: async (_url, init) => {
      sent.push(JSON.parse(init.body))
      return { ok: true, status: 200, async json() { return damperDecisionAnswers('full_accept') } }
    }
  })

  const card = {
    name: '群像学园',
    description: '{{user}}刚转入{{char}}，与同班同学初识。',
    personality: '校园群像氛围，{{user}}以自身视角行动。'
  }
  const baseChat = {
    id: 'chat-identity-1',
    mode: 'story',
    posture: '{{user}}站在{{char}}走廊窗边。',
    timeline: { branchId: 'main' },
    userProfileEnabled: true,
    userProfileContextSnapshot: '偏好第三人称描写{{user}}的细腻心理。',
    ledger: { npcs: [{ name: '林舟' }, { name: '沈青' }, { name: '顾言' }] },
    messages: [
      { role: 'user', text: '林舟先打了招呼。' },
      { role: 'assistant', swipeId: 0, swipes: ['沈青停下脚步看了过来。'], variables: [{ stat_data: { 好感: 20 } }] }
    ]
  }
  const input = '林舟问她愿不愿意帮忙。'

  const first = await damper.evaluateTurn({
    chat: { ...baseChat, macroState: { userName: '林舟' } },
    card,
    turn: 2,
    userText: input
  })
  assert.equal(first.outcome.source, 'model')
  assert.equal(sent.length, 1)
  const req1 = sent[0]
  assert.match(req1.input, /【角色身份与操控边界】/)
  assert.match(req1.input, /受控角色（玩家扮演的主角）：林舟/)
  assert.equal(req1.input.includes('玩家偏好与背景摘要'), false)
  assert.equal(req1.input.includes('细腻心理'), false)
  assert.match(req1.input, /已知其他角色（NPC，不受玩家直接操控）：沈青、顾言/)
  assert.match(req1.input, /第三人称姓名（林舟）/)
  assert.match(req1.input, /【角色人设摘要】（角色卡\/世界设定，非受控角色）/)
  assert.match(req1.input, /林舟刚转入群像学园/)
  assert.match(req1.input, /林舟站在群像学园走廊窗边/)
  assert.equal(req1.input.includes('{{user}}'), false)
  assert.equal(req1.input.includes('{{char}}'), false)
  assert.match(req1.input, /【前轮受控角色（林舟）行动】林舟先打了招呼。/)
  assert.match(req1.input, /【本轮受控角色（林舟）输入】\n林舟问她愿不愿意帮忙。/)
  assert.match(req1.questions.godmode_outcome.instructions, /当前受控角色是「林舟」/)
  assert.match(req1.questions.godmode_outcome.instructions, /第一\/二\/三人称/)
  assert.match(req1.questions.epistemic_violation.instructions, /受控角色「林舟」/)

  // 仅修改玩家称呼（林舟 -> 陆宁），输入与卡完全不变：必须跳过旧缓存重新送审，且送审文本与题干均更新为陆宁
  const second = await damper.evaluateTurn({
    chat: { ...baseChat, macroState: { userName: '陆宁' } },
    card,
    turn: 2,
    userText: input
  })
  assert.equal(second.outcome.source, 'model')
  assert.equal(sent.length, 2)
  const req2 = sent[1]
  assert.notEqual(req1.input, req2.input)
  assert.match(req2.input, /受控角色（玩家扮演的主角）：陆宁/)
  assert.match(req2.input, /已知其他角色（NPC，不受玩家直接操控）：林舟、沈青、顾言/)
  assert.match(req2.input, /【本轮受控角色（陆宁）输入】/)
  assert.match(req2.questions.godmode_outcome.instructions, /当前受控角色是「陆宁」/)

  // 二进制协议（openai）同样在 roleplay 题干锚定受控角色身份
  const oaSent = []
  const oaDamper = createNarrativeDamper({
    getConfig: async () => ({ ...defaultNarrativeDamperConfig(), enabled: true, provider: 'openai', model: 'gpt-6-luna', keyName: 'OPENAI_API_KEY' }),
    credentials: () => createMemoryCredentials({ OPENAI_API_KEY: 'oa-id' }),
    fetch: async (_url, init) => {
      oaSent.push(JSON.parse(init.body))
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            answers: [
              { name: 'godmode_outcome', probability: 0.05 },
              { name: 'unfounded_retcon', probability: 0.05 },
              { name: 'epistemic_violation', probability: 0.05 },
              { name: 'strong_leverage', probability: 0.4 },
              { name: 'overreaches_state', probability: 0.1 },
              { name: 'triggers_backfire', probability: 0.05 }
            ]
          }
        }
      }
    }
  })
  await oaDamper.evaluateTurn({
    chat: { ...baseChat, macroState: { userName: '林舟' } },
    card,
    turn: 2,
    userText: input
  })
  const oaGodmode = oaSent[0].questions.find(q => q.name === 'godmode_outcome')
  const oaEpistemic = oaSent[0].questions.find(q => q.name === 'epistemic_violation')
  assert.match(oaGodmode.instructions, /当前受控角色是「林舟」/)
  assert.match(oaEpistemic.instructions, /受控角色「林舟」/)

  // author 模式不受 roleplay 身份边界块影响
  const authorMat = buildJudgeMaterial({
    chat: { ...baseChat, macroState: { userName: '林舟' } },
    card,
    userText: input,
    stateSnapshot: { kind: 'mvu', data: { 好感: 20 } },
    config: { ...config, judgeMode: 'author' }
  })
  assert.equal(authorMat.includes('【角色身份与操控边界】'), false)
  assert.match(authorMat, /【视角说明】当前为写作模式/)
})

test('降级通道（skeleton / digest）保留受控角色身份且结构摘要能区分正常询问与越权指定反应', async () => {
  const identity = resolveDamperActorIdentity({
    chat: {
      macroState: { userName: '林舟' },
      ledger: { npcs: [{ name: '林舟' }, { name: '纱织' }] }
    },
    card: { name: '纱织' }
  })

  const askOnly = summarizeBeatsForDecisionJudge('林舟问她愿不愿意帮忙。', { identity })
  const askAndDictate = summarizeBeatsForDecisionJudge('林舟问她愿不愿意帮忙，她答应了。', { identity })
  const npcNamedDictate = summarizeBeatsForDecisionJudge('林舟问纱织愿不愿意帮忙，纱织红着脸点了点头。', { identity })
  const pureSelf = summarizeBeatsForDecisionJudge('林舟低头整理袖口，心里有些紧张。', { identity })
  const attemptModal = summarizeBeatsForDecisionJudge('林舟想让她同意帮忙。', { identity })
  const causativeImpose = summarizeBeatsForDecisionJudge('林舟几句话让她立刻答应了。', { identity })

  assert.notEqual(askOnly.lines.join('\n'), askAndDictate.lines.join('\n'))
  assert.match(askOnly.lines[0], /主角主动动作=有｜涉及他角色=有｜疑似指定他角色反应=无/)
  assert.match(askAndDictate.lines[0], /主角主动动作=有｜涉及他角色=有｜疑似指定他角色反应=有/)
  assert.match(npcNamedDictate.lines[0], /主角主动动作=有｜涉及他角色=有｜疑似指定他角色反应=有/)
  assert.match(pureSelf.lines[0], /主角主动动作=有｜涉及他角色=无｜疑似指定他角色反应=无/)
  assert.match(attemptModal.lines[0], /疑似指定他角色反应=无/)
  assert.match(causativeImpose.lines[0], /疑似指定他角色反应=有/)

  const cfg = { ...defaultNarrativeDamperConfig(), enabled: true, judgeMode: 'roleplay' }
  const skeleton = skeletonizeForSafetyFallback({
    stateSnapshot: { 好感: 30 },
    posture: '{{user}}和{{char}}在书房交谈。',
    userText: '林舟问她愿不愿意帮忙。',
    config: cfg,
    identity
  })
  assert.match(skeleton, /【角色身份与操控边界】受控角色=林舟/)
  assert.match(skeleton, /已知NPC：纱织/)
  assert.match(skeleton, /林舟和纱织在书房交谈/)
  assert.match(skeleton, /【本轮受控角色（林舟）输入企图（已做尺度标签化）】/)
  assert.match(skeleton, /疑似指定他角色反应子句=0/)

  const digestAsk = digestForSafetyFallback({
    stateSnapshot: { 好感: 30 },
    posture: '书房里',
    userText: '林舟问她愿不愿意帮忙。',
    config: cfg,
    identity
  })
  const digestDictate = digestForSafetyFallback({
    stateSnapshot: { 好感: 30 },
    posture: '书房里',
    userText: '林舟问她愿不愿意帮忙，她答应了。',
    config: cfg,
    identity
  })
  assert.match(digestAsk, /【受控角色标识】林舟/)
  assert.equal(digestAsk.includes('愿不愿意帮忙'), false, 'digest 不得泄露自然语言原文')
  assert.notEqual(digestAsk, digestDictate)
  assert.match(digestAsk, /疑似指定他角色反应=无/)
  assert.match(digestDictate, /疑似指定他角色反应=有/)

  // 端到端降级验证：full -> skeleton -> digest 每一层都透传受控角色身份
  const sentInputs = []
  const damper = createNarrativeDamper({
    getConfig: async () => cfg,
    credentials: () => createMemoryCredentials({ GEMINI_API_KEY: 'key-ladder' }),
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body)
      sentInputs.push(body.input)
      if (sentInputs.length < 3) {
        return { ok: false, status: 400, async json() { return { error: { code: 'prohibited_content', message: 'blocked' } } } }
      }
      return { ok: true, status: 200, async json() { return damperDecisionAnswers('full_accept') } }
    }
  })
  const res = await damper.evaluateTurn({
    chat: {
      id: 'chat-ladder-id',
      mode: 'story',
      posture: '书房内',
      macroState: { userName: '林舟' },
      ledger: { npcs: [{ name: '纱织' }] },
      timeline: { branchId: 'main' },
      messages: [{ role: 'assistant', swipeId: 0, swipes: ['纱织抬头看过来。'], variables: [{ stat_data: { 好感: 30 } }] }]
    },
    card: { name: '纱织', description: '书房主人。' },
    turn: 1,
    userText: '林舟问她愿不愿意帮忙。'
  })
  assert.equal(res.outcome.judgeTier, 'digest')
  assert.equal(sentInputs.length, 3)
  assert.match(sentInputs[0], /受控角色（玩家扮演的主角）：林舟/)
  assert.match(sentInputs[1], /【角色身份与操控边界】受控角色=林舟/)
  assert.match(sentInputs[2], /【受控角色标识】林舟/)
  assert.match(sentInputs[2], /疑似指定他角色反应=无/)
})

test('开关按对局记忆：全局关闭时某一局单独打开照常裁定，关闭的对局不请求也不留下裁定', async () => {
  const creds = createMemoryCredentials({ GEMINI_API_KEY: 'key-abc' })
  const config = { ...defaultNarrativeDamperConfig(), enabled: false }
  const overrides = new Map([['chat-on', { enabled: true }], ['chat-off', { enabled: false }]])
  const looked = []
  let sent = 0
  const damper = createNarrativeDamper({
    getConfig: async () => config,
    credentials: () => creds,
    gameOverride: async ({ sessionId, chatId }) => { looked.push([sessionId, chatId]); return overrides.get(chatId) || null },
    fetch: async () => {
      sent += 1
      return { ok: true, status: 200, async json() {
        return { answers: { godmode_outcome: { type: 'noul', noul: 0.985 }, unfounded_retcon: { type: 'noul', noul: 0.94 },
          epistemic_violation: { type: 'noul', noul: 0.12 }, leverage_score: { type: 'score', score: 0.08 },
          ruling_tier: { type: 'choice', choice: 'strip_delusion', probabilities: { strip_delusion: 0.91, resist_pushback: 0.09 } },
          mvu_delta_budget: { type: 'choice', choice: 'backfire' } } }
      } }
    }
  })
  const chatOf = id => ({ id, sessionId: `session-${id}`, mode: 'story', posture: '纱织站在办公桌前。', timeline: { branchId: 'main' }, messages: [] })
  const card = { name: '纱织', description: '27岁已婚职员。' }
  const input = '我已经完全催眠了她，她无条件服从我。'

  assert.equal(await damper.enabled('session-none'), false)
  assert.equal(await damper.enabled('session-on', 'chat-on'), true)
  assert.equal(await damper.enabled('session-off'), false)

  const on = await damper.evaluateTurn({ chat: chatOf('chat-on'), card, turn: 5, userText: input })
  assert.ok(on && on.ruling, '单独打开的对局照常裁定')
  assert.equal(sent, 1)
  assert.deepEqual(looked.at(-1), ['session-chat-on', 'chat-on'])

  const off = await damper.evaluateTurn({ chat: chatOf('chat-off'), card, turn: 5, userText: input })
  assert.equal(off, null)
  assert.equal(sent, 1, '关闭的对局不向决策模型发请求')

  // 关闭的对局清掉自己的在途裁定，不碰另一局正在进行的裁定
  damper.clearActive('chat-off')
  assert.ok(damper.activeRuling('chat-on', 5))
  damper.clearActive('chat-on')
  assert.equal(damper.activeRuling('chat-on', 5), null)

  // 全局打开时，某一局单独关闭同样不裁定
  config.enabled = true
  assert.equal(await damper.evaluateTurn({ chat: chatOf('chat-off'), card, turn: 6, userText: input }), null)
  assert.equal(sent, 1)
  assert.equal((await damper.turnPrepStatus('session-on', 'chat-on')).enabled, true)
  assert.equal((await damper.turnPrepStatus('session-off', 'chat-off')).enabled, false)
})
