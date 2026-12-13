import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  diffStatData,
  evaluateMvuVarAssertions,
  extractSessionVarFloors,
  normalizeEvalLimits,
  normalizeStatPointer,
} from '../bin/lib/mvu-assertions.mjs'
import {
  compareBenchmarkReports,
  createOpenAiSettlementModelAdapter,
  loadMvuFixtures,
  runLiveBenchmark,
  runOfflineBenchmark,
} from '../bin/lib/mvu-eval-core.mjs'
import { parseMvuEvalArgs, runMvuEvalCli } from '../bin/mvu-eval.mjs'
import { parsePlayCliArgs, runPlayCommand } from '../bin/play-cli.mjs'
import { evaluateStepExpectations } from '../bin/play-runner.mjs'
import { MVU_SUBMIT_UPDATE_TOOL } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'

test('mvu-assertions evaluates equals, ranges, deltas, forbidPaths, limits, and schema', () => {
  assert.equal(normalizeStatPointer('主角.体力'), '/stat_data/主角/体力')
  assert.equal(normalizeStatPointer('/主角/体力'), '/stat_data/主角/体力')
  assert.equal(normalizeStatPointer('/stat_data/主角/体力'), '/stat_data/主角/体力')

  const before = {
    主角: { 体力: 80, 银币: 50, 状态: '平静', 背包: ['旧斗篷'] },
    世界: { 天数: 1 },
  }
  const after = {
    主角: { 体力: 90, 银币: 42, 状态: '愉悦', 背包: ['旧斗篷', '薄荷叶'] },
    世界: { 天数: 1 },
  }
  const limits = normalizeEvalLimits({
    '/主角/体力': { min: 0, max: 100, integer: true, maxStep: 20 },
    '/主角/银币': { min: 0, integer: true },
  })
  const schema = {
    type: 'object',
    extensible: false,
    properties: {
      主角: {
        type: 'object',
        extensible: false,
        properties: {
          体力: { type: 'number', required: true },
          银币: { type: 'number', required: true },
          状态: { type: 'string', required: true },
          背包: { type: 'array', elementType: { type: 'string' }, required: true },
        },
      },
      世界: {
        type: 'object',
        extensible: false,
        properties: { 天数: { type: 'number', required: true } },
      },
    },
  }

  const diff = diffStatData(before, after)
  assert.equal(diff.length, 4)
  assert.equal(diff.find(d => d.path === '/stat_data/主角/体力')?.delta, 10)
  assert.equal(diff.find(d => d.path === '/stat_data/主角/银币')?.delta, -8)

  const passChecks = evaluateMvuVarAssertions(
    [
      { path: '/stat_data/主角/体力', equals: 90, gt: 80, lte: 100, range: [85, 95], delta: 10, deltaRange: [5, 15] },
      { path: '/stat_data/主角/银币', notEquals: 50, lt: 50, deltaLt: 0 },
      { path: '/stat_data/主角/状态', equals: '愉悦', matches: '^愉' },
      { path: '/stat_data/主角/背包', contains: '薄荷叶' },
      { path: '/stat_data/世界/天数', unchanged: true },
    ],
    {
      before,
      after,
      schema,
      limits,
      extraForbidPaths: ['/stat_data/世界'],
      validateLimits: true,
      validateSchema: true,
    }
  )
  assert.ok(passChecks.length >= 10)
  assert.ok(passChecks.every(c => c.passed), `unexpected failures: ${JSON.stringify(passChecks.filter(c => !c.passed))}`)

  // Negative cases: forbidden path modified, maxStep exceeded, schema unexpected key
  const badAfter = {
    主角: { 体力: 110, 银币: 42, 状态: '愉悦', 背包: ['旧斗篷'], 未知字段: 1 },
    世界: { 天数: 2 },
  }
  const failChecks = evaluateMvuVarAssertions([], {
    before,
    after: badAfter,
    schema,
    limits,
    extraForbidPaths: ['/stat_data/世界'],
    validateLimits: true,
    validateSchema: true,
  })
  assert.equal(failChecks.find(c => c.check === 'vars:forbid:/stat_data/世界')?.passed, false)
  assert.equal(failChecks.find(c => c.check === 'vars:limits')?.passed, false)
  assert.equal(failChecks.find(c => c.check === 'vars:schema')?.passed, false)
})

test('play vars CLI subcommand reads snapshots and diffs by turn', async () => {
  const parsed = parsePlayCliArgs(['vars', 'test-123', '--turn', '2', '--diff', '--json'])
  assert.equal(parsed.subcommand, 'vars')
  assert.equal(parsed.turn, 2)
  assert.equal(parsed.diff, true)
  assert.equal(parsed.json, true)

  const chat = {
    id: 'chat-vars-1',
    messages: [
      { role: 'assistant', turn: 0, swipeId: 0, text: '开场', variables: [{ stat_data: { hp: 100, gold: 10 } }] },
      { role: 'user', turn: 1, text: '战斗' },
      { role: 'assistant', turn: 1, swipeId: 0, text: '受伤了', variables: [{ stat_data: { hp: 85, gold: 25 } }] },
      { role: 'user', turn: 2, text: '休息' },
      { role: 'assistant', turn: 2, swipeId: 0, text: '恢复了', variables: [{ stat_data: { hp: 95, gold: 20 } }] },
    ],
  }
  const floors = extractSessionVarFloors(chat)
  assert.equal(floors.length, 3)
  assert.equal(floors[2].statData.hp, 95)

  const fakeClient = {
    rpc: async (method) => {
      if (method === 'gameplay.state') return { chat }
      if (method === 'getSession') return { view: null }
      throw new Error('unexpected rpc: ' + method)
    },
  }

  const lines = []
  await runPlayCommand(['vars', 'test-123', '--turn', '2', '--diff', '--json'], {
    client: fakeClient,
    stdout: text => lines.push(text),
  })
  const payload = JSON.parse(lines.join('\n'))
  assert.equal(payload.turn, 2)
  assert.equal(payload.previousTurn, 1)
  assert.deepEqual(payload.statData, { hp: 95, gold: 20 })
  assert.equal(payload.diff.find(d => d.path === '/stat_data/hp')?.delta, 10)
  assert.equal(payload.diff.find(d => d.path === '/stat_data/gold')?.delta, -5)

  // Human-readable diff mode
  const textLines = []
  await runPlayCommand(['vars', 'test-123', '--diff'], {
    client: fakeClient,
    stdout: text => textLines.push(text),
  })
  const rendered = textLines.join('\n')
  assert.match(rendered, /第 2 轮/)
  assert.match(rendered, /\/stat_data\/hp: 85 -> 95 \(Δ\+10\)/)
})

test('play run evaluateStepExpectations supports expect.vars and auto-extracts floors from chat state', () => {
  const chat = {
    messages: [
      { role: 'assistant', turn: 1, swipeId: 0, variables: [{ stat_data: { 体力: 80, 地点: '旅店' } }] },
      { role: 'assistant', turn: 2, swipeId: 0, variables: [{ stat_data: { 体力: 65, 地点: '码头' } }] },
    ],
  }
  const results = evaluateStepExpectations(
    {
      minChars: 2,
      vars: [
        { path: '/stat_data/体力', equals: 65, delta: -15, range: [0, 100] },
        { path: '/stat_data/地点', equals: '码头' },
      ],
    },
    { text: '到达码头', state: chat }
  )
  assert.ok(results.length >= 4)
  assert.ok(results.every(r => r.passed))
})

test('offline benchmark runs on all 3 golden fixtures in testsets/mvu/ and supports compare', async () => {
  const fixtures = await loadMvuFixtures(['testsets/mvu'])
  assert.equal(fixtures.length, 3)
  assert.deepEqual(fixtures.map(f => f.id), ['basic-mvu', 'heavy-mvu-long', 'legacy-card-system-rules'])

  const baseline = runOfflineBenchmark(fixtures)
  assert.equal(baseline.mode, 'offline')
  assert.equal(baseline.fixtures.length, 3)

  const heavy = baseline.fixtures.find(f => f.id === 'heavy-mvu-long')
  assert.ok(heavy.summary.cardSystemTokens > 400, 'heavy card should have large <card_system>')
  assert.equal(heavy.summary.schemaDefaultFalseKeys, 0, 'compacted heavy card schema should omit default false keys')
  assert.ok(heavy.summary.variableSchemaTokens < 500, 'compacted heavy card schema should stay compact')
  assert.ok(heavy.summary.duplicateSiblingLimits >= 15, 'heavy card should have duplicate sibling limits')
  assert.equal(heavy.summary.mvuRulesConstant, 2)
  assert.equal(heavy.summary.mvuRulesKeyword, 4)
  assert.ok(heavy.summary.avgTriggeredKeywordRules >= 1, 'keyword [mvu_update] rules should trigger on topical turns')
  assert.ok(heavy.summary.avgConsecutiveCacheReuseRatio > 0.3)
  assert.ok(heavy.summary.avgSettlementToCandidateReuseRatio > 0.8)

  const stripped = runOfflineBenchmark(fixtures, { stripCardSystem: true, onlyTriggeredKeywordRules: true })
  assert.equal(stripped.summary.avgCardSystemTokens, 0)
  assert.ok(stripped.summary.avgSettlementTokens < baseline.summary.avgSettlementTokens)

  const md = compareBenchmarkReports(baseline, stripped, { baselineLabel: 'Base', targetLabel: 'Opt' })
  assert.match(md, /Base vs Opt/)
  assert.match(md, /heavy-mvu-long/)
  assert.match(md, /legacy-card-system-rules/)
})

test('live benchmark closed-loop with mock model adapter (including limit rejection retry & runs=2)', async () => {
  const fixtures = await loadMvuFixtures(['testsets/mvu/basic-mvu.json'])
  let retryObserved = false

  const mockAdapter = {
    async run(input) {
      const turn = Number(input.turn)
      if (turn === 1) {
        // First attempt intentionally violates min=0 limit on 银币, then retries with valid operations.
        const bad = JSON.parse(await input.onToolCall({
          name: MVU_SUBMIT_UPDATE_TOOL.name,
          arguments: { operations: [{ op: 'replace', path: '/stat_data/主角/银币', valueJson: '-5' }] },
        }))
        if (bad.ok === false && bad.retryable === true) retryObserved = true
        const good = JSON.parse(await input.onToolCall({
          name: MVU_SUBMIT_UPDATE_TOOL.name,
          arguments: {
            operations: [
              { op: 'delta', path: '/stat_data/主角/银币', valueJson: '-8' },
              { op: 'delta', path: '/stat_data/主角/体力', valueJson: '10' },
              { op: 'insert', path: '/stat_data/主角/背包/-', valueJson: '"干薄荷叶"' },
              { op: 'delta', path: '/stat_data/艾琳/好感度', valueJson: '5' },
              { op: 'replace', path: '/stat_data/艾琳/心情', valueJson: '"愉悦"' },
            ],
          },
        }))
        assert.equal(good.ok, true)
      } else if (turn === 2) {
        await input.onToolCall({
          name: MVU_SUBMIT_UPDATE_TOOL.name,
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/世界/时段', valueJson: '"深夜"' },
              { op: 'replace', path: '/stat_data/世界/地点', valueJson: '"东码头"' },
              { op: 'delta', path: '/stat_data/主角/体力', valueJson: '-35' },
              { op: 'replace', path: '/stat_data/主角/状态', valueJson: '"疲惫"' },
              { op: 'delta', path: '/stat_data/主角/银币', valueJson: '25' },
            ],
          },
        })
      } else if (turn === 3) {
        await input.onToolCall({
          name: MVU_SUBMIT_UPDATE_TOOL.name,
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/世界/地点', valueJson: '"旅店客房"' },
              { op: 'replace', path: '/stat_data/世界/时段', valueJson: '"清晨"' },
              { op: 'delta', path: '/stat_data/世界/天数', valueJson: '1' },
              { op: 'delta', path: '/stat_data/主角/体力', valueJson: '60' }, // clamped by maxStep=40 & max=100
              { op: 'replace', path: '/stat_data/主角/状态', valueJson: '"精神饱满"' },
            ],
          },
        })
      }
      return {
        text: '',
        usage: { inputTokens: 1200, cachedTokens: turn > 1 ? 800 : 0, outputTokens: 150, calls: turn === 1 ? 2 : 1 },
      }
    },
  }

  const report = await runLiveBenchmark(fixtures, {
    model: 'mock/test-v1',
    reasoning: 'low',
    runs: 2,
    modelAdapter: mockAdapter,
  })

  assert.equal(retryObserved, true, 'should exercise real mvu-limits rejection & retry feedback')
  assert.equal(report.mode, 'live')
  assert.equal(report.runs, 2)
  assert.equal(report.summary.turnPassRate, 1)
  assert.equal(report.summary.stabilityRate, 1)
  assert.equal(report.summary.inputTokens, 1200 * 6)
  assert.equal(report.summary.cachedTokens, 800 * 4)
  assert.equal(report.summary.outputTokens, 150 * 6)

  const liveMd = compareBenchmarkReports(report, report, { baselineLabel: 'RunA', targetLabel: 'RunB' })
  assert.match(liveMd, /RunA vs RunB/)
  assert.match(liveMd, /100\.0% → 100\.0%/)
})

test('OpenAI-compatible settlement adapter invokes tool call loop and records cached_tokens', async () => {
  const requests = []
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body)
    requests.push({ url, body })
    if (requests.length === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          usage: {
            prompt_tokens: 2000,
            prompt_tokens_details: { cached_tokens: 1400 },
            completion_tokens: 120,
          },
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'tc_1',
                type: 'function',
                function: {
                  name: MVU_SUBMIT_UPDATE_TOOL.name,
                  arguments: JSON.stringify({
                    operations: [{ op: 'delta', path: '/stat_data/主角/银币', valueJson: '-8' }],
                  }),
                },
              }],
            },
          }],
        }),
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        usage: { prompt_tokens: 2100, prompt_tokens_details: { cached_tokens: 1900 }, completion_tokens: 10 },
        choices: [{ message: { role: 'assistant', content: 'done' } }],
      }),
    }
  }

  const adapter = createOpenAiSettlementModelAdapter({
    apiBase: 'https://mock.local/v1',
    apiKey: 'sk-test',
    model: 'gpt-eval',
    reasoningEffort: 'medium',
    fetchImpl: fakeFetch,
  })
  const called = []
  const res = await adapter.run({
    sessionId: 's1',
    system: 'sys',
    turnContext: 'ctx',
    messages: [{ role: 'assistant', content: [{ type: 'text', text: 'story' }] }],
    tools: [MVU_SUBMIT_UPDATE_TOOL],
    stopToolsWhen: () => true,
    onToolCall: async call => { called.push(call); return JSON.stringify({ ok: true }) },
  })
  assert.equal(called.length, 1)
  assert.equal(requests[0].url, 'https://mock.local/v1/chat/completions')
  assert.equal(requests[0].body.reasoning_effort, 'medium')
  assert.equal(res.usage.inputTokens, 2000)
  assert.equal(res.usage.cachedTokens, 1400)
  assert.equal(res.usage.outputTokens, 120)
})

test('mvu-eval CLI writes --out snapshots and compares them end-to-end', async () => {
  const opts = parseMvuEvalArgs(['--mode', 'live', '--model', 'test/m', '--runs', '3', '--dry-run', '--out', 'r.json'])
  assert.equal(opts.mode, 'live')
  assert.equal(opts.model, 'test/m')
  assert.equal(opts.runs, 3)
  assert.equal(opts.dryRun, true)

  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-mvu-eval-'))
  try {
    const baseFile = path.join(dir, 'base.json')
    const optFile = path.join(dir, 'opt.json')
    const cmpFile = path.join(dir, 'cmp.md')
    const out1 = []
    await runMvuEvalCli(['testsets/mvu', '--out', baseFile], { stdout: t => out1.push(t) })
    assert.match(out1.join('\n'), /basic-mvu/)

    await runMvuEvalCli(['testsets/mvu', '--strip-card-system', '--out', optFile], { stdout: () => {} })
    const outCmp = []
    await runMvuEvalCli(['compare', baseFile, optFile, '--out', cmpFile], { stdout: t => outCmp.push(t) })
    const savedMd = await readFile(cmpFile, 'utf8')
    assert.match(savedMd, /MVU 离线结构 Benchmark A\/B 对比/)
    assert.match(savedMd, /legacy-card-system-rules/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
