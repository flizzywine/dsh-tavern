import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import {
  createSeededRandom,
  extractCardMvuClassification,
  filterLimitsForSettlement,
  isCodeOwnedPath,
  isCoManagedPath,
  isDeltaOnlyPath,
  isProtectedMixedContainer,
  matchMvuClassification,
  pruneSchemaForSettlement,
  pruneVariablesForSettlement,
  resolveMvuClassification,
  validateMvuClassification
} from '../tavern-plugin/lib/domain/mvu-classification.js'
import { createMvuWriteGate } from '../tavern-plugin/lib/domain/mvu-write-gate.js'
import {
  createMvuBackgroundTaskFrame,
  createMvuSettlementModule,
  projectMvuBackgroundRequest
} from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { checkMvuCard } from '../tavern-plugin/lib/domain/mvu-card-check.js'
import { isCustomWorldbookEntry, isMvuCodeEntry, isMvuUpdateEntry } from '../tavern-plugin/lib/domain/worldbook-mvu-entry.js'
import {
  mvuUpdateRulesFromWorldBook,
  prepareWorldBookRecall
} from '../tavern-plugin/lib/domain/worldbook-recall.js'
import { createPlayWorldBook } from '../tavern-plugin/lib/domain/play-world-book.js'
import { eligibleVirtualSourceEntries } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'

async function loadCordis() {
  const require = createRequire(process.env.DSH_BOOT_MODULE ? pathToFileURL(process.env.DSH_BOOT_MODULE) : import.meta.url)
  let entry
  try { entry = require.resolve('@deepseek-ai/cordis') }
  catch (error) { if (process.env.DSH_BOOT_MODULE) throw error; return null }
  return await import(pathToFileURL(entry).href)
}
const cordis = await loadCordis()

function applyPatchToStatData(variables, command) {
  const match = /<JSONPatch>([\s\S]*?)<\/JSONPatch>/.exec(command)
  const ops = match ? JSON.parse(match[1]) : []
  const next = structuredClone(variables)
  for (const op of ops) {
    const segs = op.path.split('/').slice(1).map(s => s.replaceAll('~1', '/').replaceAll('~0', '~'))
    let parent = next.stat_data
    for (const seg of segs.slice(0, -1)) parent = parent[seg] = parent[seg] && typeof parent[seg] === 'object' ? parent[seg] : {}
    const key = segs.at(-1)
    if (op.op === 'remove') delete parent[key]
    else if (op.op === 'delta') parent[key] = Number((parent[key] + op.value).toPrecision(12))
    else parent[key] = structuredClone(op.value)
  }
  return next
}

function makeMockRuntime(log = []) {
  return {
    async settleMvuUpdate(req) {
      log.push(req)
      const after = applyPatchToStatData(req.baselineVariables, req.command)
      const validation = req.validate({ before: req.baselineVariables, after })
      if (validation.failures.length) {
        return { rejected: true, retryable: true, variables: structuredClone(req.baselineVariables), validation, diagnostics: [] }
      }
      return { rejected: false, variables: after, validation, diagnostics: [], effect: { changes: [] } }
    }
  }
}

function sampleState() {
  return {
    stat_data: {
      时空: { 累计天数: 1, 星期: '周一', 当前时间: '12:00', 本轮经过分钟: 0, 时段: '午后', 主角位置: '客厅', 林微位置: '客厅', 是否同处一室: true },
      生理周期: { 周期天数: 27, 周期阶段: '经前敏感' },
      关系: {
        好感度: 20,
        阶段索引: 1,
        关系阶段: '陌生合租',
        阶段好感上限: 25,
        林微心境: '礼貌克制',
        当前阶段任务: { 好感达标: false, 破冰谈心: false }
      },
      主角: { 体力: 80 },
      队伍: [{ 名字: '林微', 冷却: 3, 心境: '开心' }]
    },
    schema: {
      type: 'object',
      properties: {
        时空: {
          type: 'object',
          properties: {
            累计天数: { type: 'number' },
            星期: { type: 'string' },
            当前时间: { type: 'string' },
            本轮经过分钟: { type: 'number' },
            时段: { type: 'string' },
            主角位置: { type: 'string' },
            林微位置: { type: 'string' },
            是否同处一室: { type: 'boolean' }
          }
        },
        生理周期: {
          type: 'object',
          properties: {
            周期天数: { type: 'number' },
            周期阶段: { type: 'string' }
          }
        },
        关系: {
          type: 'object',
          properties: {
            好感度: { type: 'number' },
            阶段索引: { type: 'number' },
            关系阶段: { type: 'string' },
            阶段好感上限: { type: 'number' },
            林微心境: { type: 'string' },
            当前阶段任务: {
              type: 'object',
              properties: { 好感达标: { type: 'boolean' }, 破冰谈心: { type: 'boolean' } },
              required: ['好感达标', '破冰谈心']
            }
          }
        },
        主角: { type: 'object', properties: { 体力: { type: 'number' } } },
        队伍: {
          type: 'array',
          elementType: { type: 'object', properties: { 名字: { type: 'string' }, 冷却: { type: 'number' }, 心境: { type: 'string' } } }
        }
      }
    }
  }
}

test('老卡无分类声明时 100% 保持原快路径与行为不变', async () => {
  const vars = sampleState()
  const limits = [
    { path: '/关系/好感度', segments: ['关系', '好感度'], min: 0, max: 100, clamp: true },
    { path: '/时空/星期', segments: ['时空', '星期'], values: ['周一', '周二'] }
  ]
  const frame = createMvuBackgroundTaskFrame({
    operationId: 'op-legacy', chatId: 'c1', branchId: 'main', basedOnRevision: 1,
    messageId: 1, swipeId: 0, storyText: '林微微笑着点头。',
    currentVariables: vars, variableLimits: limits
  })
  const req = projectMvuBackgroundRequest(frame)
  assert.match(req.turnContext, /"星期":"周一"/)
  assert.match(req.turnContext, /\/stat_data\/时空\/星期/)
  assert.equal(frame.authoritativeState.variableClassification, undefined)

  const runtimeLog = []
  const mod = createMvuSettlementModule({
    model: {
      async run({ onToolCall }) {
        await onToolCall({ name: 'mvu_submit_update', arguments: { operations: [{ op: 'replace', path: '/stat_data/关系/林微心境', valueJson: '"轻松"' }] } })
        return { text: 'ok' }
      }
    },
    runtime: makeMockRuntime(runtimeLog)
  })
  const res = await mod.settleVariables({
    operationId: 'op-legacy', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 1, messageId: 1, swipeId: 0, storyText: '林微微笑着点头。',
    currentVariables: vars, variableLimits: limits
  })
  assert.equal(res.receipt.status, 'updated')
  assert.equal(res.receipt.changes.length, 1)
  assert.equal(res.receipt.changes[0].source, undefined, 'legacy cards do not add extra source property')
})

test('三层优先级（插件 > 外置 > 内联）与双维度模型（llm / code / deltaOnly + 兼容语法糖）', () => {
  const card = {
    spec: 'chara_card_v3',
    data: {
      name: '林微',
      first_mes: '<initvar>' + JSON.stringify({
        时空: {
          星期: '周一',
          当前时间: '12:00',
          $meta: {
            classification: {
              星期: { llm: false, code: true },
              当前时间: { tier: 'hybrid', mode: 'auto-default' }
            }
          }
        },
        关系: { 好感度: 20 }
      }) + '</initvar>',
      extensions: {
        dsh_tavern: {
          mvuClassification: {
            '/stat_data/关系/好感度': { llm: true, code: true },
            '/时空/当前时间': { llm: false, code: true }
          }
        }
      }
    }
  }
  const fromCard = extractCardMvuClassification(card)
  assert.equal(isCodeOwnedPath(fromCard, '/时空/星期'), true)
  assert.equal(isCodeOwnedPath(fromCard, '/时空/当前时间'), true, 'external overrides inline')
  assert.equal(isCoManagedPath(fromCard, '/关系/好感度'), true)

  const resolved = resolveMvuClassification({
    card,
    pluginClassification: {
      '/时空/当前时间': { llm: true, code: true, hint: '默认推进 15 分钟' },
      '/主角/体力': { llm: true, code: true, deltaOnly: true },
      '/生理周期/**': 'code'
    }
  })
  assert.equal(isCodeOwnedPath(resolved, '/时空/当前时间'), false, 'plugin overrides external')
  assert.equal(isCoManagedPath(resolved, '/时空/当前时间'), true)
  assert.equal(isDeltaOnlyPath(resolved, '/主角/体力'), true)
  assert.equal(isCodeOwnedPath(resolved, '/生理周期/周期阶段'), true, 'glob ** matches')
  assert.equal(matchMvuClassification(resolved, '/未声明路径'), null, 'undeclared defaults to LLM-only')

  // Dual-list shorthand form
  const dual = validateMvuClassification({
    codeOnly: ['/时空/星期', '/生理周期/**'],
    coManaged: ['/关系/好感度'],
    deltaOnly: ['/主角/体力']
  })
  assert.equal(dual.errors.length, 0)
  assert.equal(isCodeOwnedPath(dual.normalized, '/时空/星期'), true)
  assert.equal(isCoManagedPath(dual.normalized, '/关系/好感度'), true)
  assert.equal(isDeltaOnlyPath(dual.normalized, '/主角/体力'), true)
})

test('后台视图投影裁剪彻底移除 Code-only 路径，权威状态保持完整且数组下标不偏移', () => {
  const vars = sampleState()
  const classification = {
    '/时空/累计天数': { llm: false, code: true },
    '/时空/星期': { llm: false, code: true },
    '/时空/时段': { llm: false, code: true },
    '/时空/是否同处一室': { llm: false, code: true },
    '/生理周期/**': { llm: false, code: true },
    '/关系/阶段索引': { llm: false, code: true },
    '/关系/关系阶段': { llm: false, code: true },
    '/关系/阶段好感上限': { llm: false, code: true },
    '/关系/当前阶段任务/好感达标': { llm: false, code: true },
    '/队伍/*/冷却': { llm: false, code: true },
    '/主角/体力': { llm: true, code: true, deltaOnly: true },
    '/关系/好感度': { llm: true, code: true, hint: '按正文提交变化提案，阶段上限由程序封顶' }
  }
  const limits = [
    { path: '/时空/星期', segments: ['时空', '星期'], values: ['周一', '周二'] },
    { path: '/关系/好感度', segments: ['关系', '好感度'], min: 0, max: 100, clamp: true },
    { path: '/主角/体力', segments: ['主角', '体力'], min: 0, max: 100, clamp: true }
  ]

  const prunedVars = pruneVariablesForSettlement(vars, classification)
  assert.equal(prunedVars.stat_data.时空.星期, undefined)
  assert.equal(prunedVars.stat_data.生理周期, undefined, 'all-code container pruned')
  assert.equal(prunedVars.stat_data.关系.当前阶段任务.好感达标, undefined)
  assert.equal(prunedVars.stat_data.关系.当前阶段任务.破冰谈心, false)
  assert.equal(prunedVars.stat_data.队伍.length, 1, 'array element count preserved')
  assert.equal(prunedVars.stat_data.队伍[0].冷却, undefined)
  assert.equal(prunedVars.stat_data.队伍[0].名字, '林微')
  // Authoritative state untouched
  assert.equal(vars.stat_data.时空.星期, '周一')
  assert.equal(vars.stat_data.生理周期.周期天数, 27)
  assert.equal(vars.stat_data.队伍[0].冷却, 3)

  const prunedSchema = pruneSchemaForSettlement(vars.schema, classification)
  assert.equal(prunedSchema.properties.生理周期, undefined)
  assert.equal(prunedSchema.properties.时空.properties.星期, undefined)
  assert.equal(prunedSchema.properties.时空.properties.本轮经过分钟.type, 'number')
  assert.deepEqual(prunedSchema.properties.关系.properties.当前阶段任务.required, ['破冰谈心'])
  assert.equal(prunedSchema.properties.队伍.elementType.properties.冷却, undefined)
  assert.equal(vars.schema.properties.生理周期.properties.周期天数.type, 'number', 'authoritative schema untouched')

  const filtered = filterLimitsForSettlement(limits, classification)
  assert.equal(filtered.limits.some(l => l.path === '/时空/星期'), false)
  assert.equal(filtered.limits.some(l => l.path === '/关系/好感度'), true)
  assert.ok(filtered.hints.some(h => h.includes('/stat_data/主角/体力') && h.includes('delta')))
  assert.ok(filtered.hints.some(h => h.includes('/stat_data/关系/好感度') && h.includes('阶段上限')))

  const frame = createMvuBackgroundTaskFrame({
    operationId: 'op-prune', chatId: 'c1', branchId: 'main', basedOnRevision: 1,
    messageId: 1, swipeId: 0, storyText: '聊了一会儿。',
    currentVariables: vars, variableLimits: limits, variableClassification: classification
  })
  const req = projectMvuBackgroundRequest(frame)
  assert.doesNotMatch(req.turnContext, /"生理周期"/)
  assert.doesNotMatch(req.turnContext, /"星期"/)
  assert.doesNotMatch(req.turnContext, /\/stat_data\/时空\/星期/)
  assert.match(req.turnContext, /\/stat_data\/主角\/体力/)
  assert.equal(frame.authoritativeState.currentVariables.stat_data.生理周期.周期天数, 27)
})

test('mvu-card-check 合法校验 $meta.classification 与 extensions.dsh_tavern.mvuClassification 不误报', () => {
  const validCard = {
    first_mes: '<initvar>' + JSON.stringify({
      时空: { 星期: '周一', $meta: { classification: { 星期: { llm: false, code: true } } } },
      关系: { 好感度: 20 }
    }) + '</initvar>',
    character_book: { entries: [{ comment: '[mvu_update] 规则', content: '更新好感', enabled: true }] },
    extensions: {
      dsh_tavern: {
        mvuClassification: {
          '/关系/好感度': { llm: true, code: true }
        }
      }
    }
  }
  const checked = checkMvuCard(validCard)
  assert.deepEqual(checked.errors, [])
  assert.equal(checked.warnings.some(w => /classification/i.test(w.path)), false)

  const invalidCard = {
    first_mes: '<initvar>' + JSON.stringify({
      时空: { 星期: '周一', $meta: { classification: { 星期: { llm: false, code: false } } } }
    }) + '</initvar>',
    character_book: { entries: [{ comment: '[mvu_update] 规则', content: 'x', enabled: true }] }
  }
  const bad = checkMvuCard(invalidCard)
  assert.ok(bad.errors.length >= 1)
})

test('Code-only 越权写自动剥离并记录诊断，不阻塞合法操作', async () => {
  const vars = sampleState()
  const classification = {
    '/时空/星期': { llm: false, code: true }
  }
  const diagnostics = []
  const runtimeLog = []
  const mod = createMvuSettlementModule({
    model: {
      async run({ onToolCall }) {
        const reply = JSON.parse(await onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/时空/星期', valueJson: '"周日"' },
              { op: 'replace', path: '/stat_data/关系/林微心境', valueJson: '"愉悦"' }
            ]
          }
        }))
        assert.equal(reply.ok, true)
        return { text: 'done' }
      }
    },
    runtime: makeMockRuntime(runtimeLog),
    diagnostics: { async record(_sid, entry) { diagnostics.push(entry) } }
  })
  const res = await mod.settleVariables({
    operationId: 'op-strip', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 1, messageId: 1, swipeId: 0, storyText: '两人相谈甚欢。',
    currentVariables: vars, variableClassification: classification
  })
  assert.equal(res.receipt.status, 'updated')
  assert.equal(res.variables.stat_data.时空.星期, '周一', 'Code-only field untouched')
  assert.equal(res.variables.stat_data.关系.林微心境, '愉悦')
  assert.ok(diagnostics.some(d => d.stage === 'code-owned-paths-dropped' && d.operations.length === 1))
})

test('混合容器整对象覆写拦截与 deltaOnly 禁 replace，走 segmentedRejection 分段退回并重试成功', async () => {
  const vars = sampleState()
  const classification = {
    '/关系/当前阶段任务/好感达标': { llm: false, code: true },
    '/主角/体力': { llm: true, code: true, deltaOnly: true }
  }
  assert.equal(isProtectedMixedContainer(classification, '/关系/当前阶段任务'), true)

  // Direct gate check
  const gate = createMvuWriteGate({ classification })
  const direct = gate.checkOperationContracts([
    { op: 'replace', path: '/stat_data/关系/当前阶段任务', value: { 破冰谈心: true } },
    { op: 'replace', path: '/stat_data/主角/体力', value: 50 }
  ])
  assert.equal(direct.failures.length, 2)
  assert.equal(direct.failures[0].rule, 'code-container-split')
  assert.equal(direct.failures[1].rule, 'delta-only')

  // Full segmented rejection & retry flow
  const runtimeLog = []
  let calls = 0
  const mod = createMvuSettlementModule({
    model: {
      async run({ onToolCall }) {
        calls++
        const r1 = JSON.parse(await onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/关系/林微心境', valueJson: '"开心"' },
              { op: 'replace', path: '/stat_data/关系/当前阶段任务', valueJson: '{"破冰谈心":true}' },
              { op: 'replace', path: '/stat_data/主角/体力', valueJson: '60' }
            ]
          }
        }))
        assert.equal(r1.ok, false)
        assert.equal(r1.segmented, true)
        assert.deepEqual(r1.kept, ['/stat_data/关系/林微心境'])
        assert.equal(r1.rejected.length, 2)

        const r2 = JSON.parse(await onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/关系/当前阶段任务/破冰谈心', valueJson: 'true' },
              { op: 'delta', path: '/stat_data/主角/体力', valueJson: '-20' }
            ]
          }
        }))
        assert.equal(r2.ok, true)
        return { text: 'fixed' }
      }
    },
    runtime: makeMockRuntime(runtimeLog)
  })
  const res = await mod.settleVariables({
    operationId: 'op-seg', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 1, messageId: 1, swipeId: 0, storyText: '深谈后有些疲惫。',
    currentVariables: vars, variableClassification: classification,
    mvuControllers: [{
      owner: 'test', name: 'ctrl',
      modulate() {
        return { codeDeltas: [{ path: '/主角/体力', delta: -5 }] }
      }
    }]
  })
  assert.equal(calls, 1)
  assert.equal(runtimeLog.length, 1, 'runtime only called once when contracts pass')
  assert.equal(res.receipt.status, 'updated')
  assert.equal(res.variables.stat_data.关系.林微心境, '开心')
  assert.equal(res.variables.stat_data.关系.当前阶段任务.破冰谈心, true)
  assert.equal(res.variables.stat_data.关系.当前阶段任务.好感达标, false, 'Code-only sibling preserved')
  assert.equal(res.variables.stat_data.主角.体力, 55, '80 - 20 (LLM) - 5 (code) = 55')
})

test('4 阶段流水线：modulate 动态阶段封顶/倍率 + auto-default + tick(seededRandom) + derive 原子落盘与 resume 确定性', async () => {
  const vars = sampleState()
  vars.stat_data.时空.当前时间 = '23:50'
  vars.stat_data.关系.好感度 = 22
  const classification = {
    '/时空/累计天数': { llm: false, code: true, kind: 'stateful' },
    '/时空/星期': { llm: false, code: true, kind: 'derived' },
    '/时空/当前时间': { llm: true, code: true, hint: '默认推进 15 分钟' },
    '/时空/时段': { llm: false, code: true, kind: 'derived' },
    '/生理周期/周期天数': { llm: false, code: true, kind: 'stateful' },
    '/生理周期/周期阶段': { llm: false, code: true, kind: 'derived' },
    '/关系/好感度': { llm: true, code: true },
    '/关系/当前阶段任务/好感达标': { llm: false, code: true, kind: 'derived' }
  }
  const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  const controller = {
    owner: 'linwei', name: 'core', classification,
    modulate({ state, llmOperations, isToolTouched, isLlmTouched }) {
      const cap = state.关系.阶段好感上限
      const nextOps = llmOperations.map(op => {
        if (op.path === '/stat_data/关系/好感度' && op.op === 'delta') {
          const mult = state.生理周期.周期阶段 === '经前敏感' ? 2 : 1
          const proposed = state.关系.好感度 + op.value * mult
          const capped = Math.min(cap, proposed)
          return { op: 'replace', path: op.path, value: capped }
        }
        return op
      })
      const autoDefaults = []
      if (!isToolTouched('/时空/当前时间') && !isLlmTouched('/时空/当前时间')) {
        autoDefaults.push({ path: '/时空/当前时间', value: '00:05' })
      }
      return { operations: nextOps, autoDefaults }
    },
    tick({ baseline, state, seededRandom }) {
      const crossedDay = baseline.时空.当前时间 > state.时空.当前时间
      if (!crossedDay) return null
      const rng = seededRandom('daily-event')
      const pick = rng.pick(['在家画画', '去咖啡馆', '去花店'])
      return {
        set: {
          '/时空/累计天数': baseline.时空.累计天数 + 1,
          '/生理周期/周期天数': (baseline.生理周期.周期天数 % 28) + 1
        },
        signals: ['跨日作息：' + pick]
      }
    },
    derive({ state }) {
      const day = state.时空.累计天数
      const weekday = WEEKDAYS[(day - 1) % 7]
      const cycleDay = state.生理周期.周期天数
      const phase = cycleDay <= 5 ? '生理期' : cycleDay >= 25 ? '经前敏感' : '平稳期'
      const reached = state.关系.好感度 >= state.关系.阶段好感上限
      return {
        set: {
          '/时空/星期': weekday,
          '/时空/时段': state.时空.当前时间 < '06:00' ? '深夜' : '白天',
          '/生理周期/周期阶段': phase,
          '/关系/当前阶段任务/好感达标': reached
        }
      }
    }
  }

  let savedSubmission = null
  const runtimeLog1 = []
  const mod1 = createMvuSettlementModule({
    model: {
      async run({ onToolCall }) {
        const r = JSON.parse(await onToolCall({
          name: 'mvu_submit_update',
          arguments: { operations: [{ op: 'delta', path: '/stat_data/关系/好感度', valueJson: '5' }] }
        }))
        assert.equal(r.ok, true)
        return { text: 'ok' }
      }
    },
    runtime: makeMockRuntime(runtimeLog1)
  })
  const inputBase = {
    operationId: 'op-pipe', chatId: 'chat-42', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 7, messageId: 1, swipeId: 0, storyText: '递了一杯热茶。',
    currentVariables: vars, variableClassification: classification, mvuControllers: [controller]
  }
  const res1 = await mod1.settleVariables({
    ...inputBase,
    onSubmission: sub => { savedSubmission = sub }
  })
  assert.equal(runtimeLog1.length, 1, 'atomic single commit')
  assert.equal(res1.receipt.status, 'updated')
  assert.equal(res1.variables.stat_data.关系.好感度, 25, '22 + 5*2 = 32 capped to stage cap 25')
  assert.equal(res1.variables.stat_data.时空.当前时间, '00:05', 'auto-default applied')
  assert.equal(res1.variables.stat_data.时空.累计天数, 2, 'tick rolled day')
  assert.equal(res1.variables.stat_data.时空.星期, '周二', 'derive updated weekday')
  assert.equal(res1.variables.stat_data.时空.时段, '深夜', 'derive updated timeslot')
  assert.equal(res1.variables.stat_data.生理周期.周期天数, 28)
  assert.equal(res1.variables.stat_data.关系.当前阶段任务.好感达标, true)
  assert.equal(res1.receipt.narrativeSignals.length, 1)

  // Replay via resumeVariables from same baseline -> bit-for-bit identical (including seededRandom!)
  const runtimeLog2 = []
  const mod2 = createMvuSettlementModule({ model: { async run() { throw new Error('should not call model') } }, runtime: makeMockRuntime(runtimeLog2) })
  const res2 = await mod2.resumeVariables({ ...inputBase, submission: savedSubmission })
  assert.deepEqual(res2.variables.stat_data, res1.variables.stat_data)
  assert.deepEqual(res2.receipt.narrativeSignals, res1.receipt.narrativeSignals)

  // Verify createSeededRandom determinism directly
  const rA = createSeededRandom(['chat-42', 'main', 7, 'daily-event'])
  const rB = createSeededRandom(['chat-42', 'main', 7, 'daily-event'])
  assert.deepEqual([rA(), rA.int(1, 100), rA.pick(['a', 'b', 'c'])], [rB(), rB.int(1, 100), rB.pick(['a', 'b', 'c'])])
})

test('插件 API registerMvuController 支持卡片作用域隔离与卸载清理', { skip: !cordis }, async () => {
  const root = new cordis.Context()
  let cardPath = '/cards/linwei.json'
  const api = createTavernPluginApi({
    ctx: root,
    resolveGame: async id => ({ id, sessionId: id }),
    cardPathOf: async () => cardPath,
    runningUserPlugins: new Map([['linwei-plugin', { runtimeName: 'linwei-plugin', origin: 'card' }]]),
    cardScope: async () => new Map([['linwei-plugin', { cards: ['/cards/linwei.json'] }]])
  })
  root.provide('tavern', api.service)
  const fiber = root.plugin({
    name: 'linwei-plugin',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerMvuController({
        name: 'core',
        classification: { '/时空/星期': { llm: false, code: true } },
        derive: () => ({ set: { '/时空/星期': '周二' } })
      })
    }
  })
  await new Promise(resolve => setTimeout(resolve, 10))
  const active = await api.mvuControllersFor('game-1')
  assert.equal(active.length, 1)
  assert.equal(active[0].owner, 'linwei-plugin')
  assert.equal(isCodeOwnedPath(active[0].classification, '/时空/星期'), true)

  cardPath = '/cards/other.json'
  assert.deepEqual(await api.mvuControllersFor('game-1'), [], 'isolated from unbound cards')

  cardPath = '/cards/linwei.json'
  await fiber.dispose()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(await api.mvuControllersFor('game-1'), [], 'cleaned up on dispose')
})

test('[mvu_code] 世界书前缀在前台检索/注入与后台 mvuUpdateRules 中全程屏蔽（0 Token）', async () => {
  assert.equal(isMvuCodeEntry({ comment: '[mvu_code] 程序规则' }), true)
  assert.equal(isMvuCodeEntry({ comment: '01_[MVU_CODE] 派生表' }), true)
  assert.equal(isMvuCodeEntry({ comment: '[mvu_update] 更新规则' }), false)
  assert.equal(isMvuUpdateEntry({ comment: '[mvu_code] 程序规则' }), false)

  const worldBook = {
    view: {
      entries: [
        { ref: 'e1', comment: '世界观', content: '合租公寓在老城区。', enabled: true, constant: true, primaryKeys: [] },
        { ref: 'e2', comment: '[mvu_update] 变量更新规则', content: '好感度随互动变化。', enabled: true, constant: true, primaryKeys: [] },
        { ref: 'e3', comment: '[mvu_code] 程序管理变量说明', content: '星期与时段由程序计算。', enabled: true, constant: true, primaryKeys: ['星期'] }
      ]
    }
  }
  // Background rules only see [mvu_update], never [mvu_code]
  assert.deepEqual(mvuUpdateRulesFromWorldBook(worldBook), ['好感度随互动变化。'])

  // Foreground recall excludes both [mvu_update] and [mvu_code]
  const fg = prepareWorldBookRecall({ worldBook, messages: [{ role: 'user', text: '今天星期几' }], budget: 4000 })
  const fgText = JSON.stringify(fg)
  assert.match(fgText, /合租公寓在老城区/)
  assert.doesNotMatch(fgText, /好感度随互动变化/)
  assert.doesNotMatch(fgText, /星期与时段由程序计算/)

  // Virtual worldbook files / query_lorebook excludes [mvu_code]
  const virtualVisible = eligibleVirtualSourceEntries(worldBook, {})
  assert.equal(virtualVisible.some(e => e.ref === 'e3'), false)

  // play-world-book mvuUpdateRules excludes [mvu_code]
  const playWb = createPlayWorldBook({
    worldBooks: { bound: async () => worldBook },
    readChatCard: async () => null,
    poolEntries: async () => []
  })
  const bgRules = await playWb.mvuUpdateRules({ cardPath: 'cards/test.json', macroState: {} }, null, {})
  assert.deepEqual(bgRules, ['好感度随互动变化。'])
})

test('[dsht-*] 世界书前缀在前台检索/注入、虚拟资料与后台结算中 0 Token 屏蔽，同时不误伤普通 [tag] 条目', async () => {
  assert.equal(isCustomWorldbookEntry({ comment: '[dsht-loot] 黑风谷掉落表' }), true)
  assert.equal(isCustomWorldbookEntry({ comment: '02_[DSHT-event] 野外遭遇' }), true)
  assert.equal(isCustomWorldbookEntry({ comment: '[人物] 林渊' }), false)
  assert.equal(isCustomWorldbookEntry({ comment: '[地点] 黑风谷' }), false)
  assert.equal(isCustomWorldbookEntry({ comment: '[custom-note] 普通笔记' }), false)
  assert.equal(isCustomWorldbookEntry({ comment: '[mvu_code] 说明' }), false)

  const worldBook = {
    view: {
      entries: [
        { ref: 'c1', comment: '[人物] 林渊', content: '青云宗外门弟子。', enabled: true, constant: true, primaryKeys: [] },
        { ref: 'c2', comment: '[dsht-loot] 黑风谷掉落表', content: 'when: true\n---\n妖狼掉落紫心草。', enabled: true, constant: true, primaryKeys: ['黑风谷'] },
        { ref: 'c3', comment: '[dsht-recipe] 丹方表', content: '回气丹需聚气草。', enabled: true, constant: false, primaryKeys: ['炼丹'] }
      ]
    }
  }

  const fg = prepareWorldBookRecall({ worldBook, messages: [{ role: 'user', text: '在黑风谷炼丹' }], budget: 4000 })
  const fgText = JSON.stringify(fg)
  assert.match(fgText, /青云宗外门弟子/)
  assert.doesNotMatch(fgText, /妖狼掉落紫心草/)
  assert.doesNotMatch(fgText, /回气丹需聚气草/)

  const virtualVisible = eligibleVirtualSourceEntries(worldBook, {})
  assert.equal(virtualVisible.some(e => e.ref === 'c1'), true)
  assert.equal(virtualVisible.some(e => e.ref === 'c2'), false)
  assert.equal(virtualVisible.some(e => e.ref === 'c3'), false)

  assert.deepEqual(mvuUpdateRulesFromWorldBook(worldBook), [])
})

test('card import 导入仅在 data.name 声明角色名的 Chara Card V3 JSON 时按 data.name 命名', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-v3-import-'))
  try {
    const resources = createFileResourceStore({ dataRoot: dir })
    const v3Payload = {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: { name: '同居女友（林微）· MVU原型', description: '纯文字原型' }
    }
    const cardPath = await resources.importCard(v3Payload, { raw: v3Payload, name: v3Payload.data.name })
    assert.equal(cardPath, 'cards/同居女友（林微）· MVU原型.json')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('/force 模式解锁后台 codeOnly 视图投影与 schema，且不破坏固定 system 前缀', () => {
  const vars = sampleState()
  const classification = {
    '/时空/累计天数': { llm: false, code: true },
    '/时空/星期': { llm: false, code: true },
    '/生理周期/**': { llm: false, code: true },
    '/关系/阶段索引': { llm: false, code: true },
    '/关系/关系阶段': { llm: false, code: true },
    '/关系/阶段好感上限': { llm: false, code: true },
    '/主角/体力': { llm: true, code: true, deltaOnly: true }
  }
  const baseInput = {
    operationId: 'op-view-unlock', chatId: 'c1', branchId: 'main', basedOnRevision: 1,
    messageId: 1, swipeId: 0, storyText: '跳到第4天，进入阶段3。',
    currentVariables: vars, variableClassification: classification
  }
  const normalReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame(baseInput))
  const debugReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame({
    ...baseInput,
    debugDirective: { instruction: '跳到第4天，进入阶段3' }
  }))
  const forceReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame({
    ...baseInput,
    debugDirective: { instruction: '跳到第4天，进入阶段3', mode: 'force', forceBypass: true }
  }))

  // Fixed system prompt stays 100% byte-identical across normal, /debug, and /force
  assert.equal(forceReq.system, normalReq.system)
  assert.equal(debugReq.system, normalReq.system)

  // Normal and /debug prune codeOnly paths
  assert.doesNotMatch(normalReq.turnContext, /"累计天数"/)
  assert.doesNotMatch(normalReq.turnContext, /"阶段索引"/)
  assert.doesNotMatch(normalReq.turnContext, /"周期天数"/)
  assert.doesNotMatch(debugReq.turnContext, /"累计天数"/)

  // /force unlocks all basic variables (including codeOnly base variables), while keeping derived paths hidden
  assert.match(forceReq.turnContext, /"累计天数":1/)
  assert.match(forceReq.turnContext, /"阶段索引":1/)
  assert.match(forceReq.turnContext, /"周期天数":27/)
  assert.match(forceReq.turnContext, /"阶段好感上限":25/)
  assert.match(forceReq.turnContext, /\/force/)
  assert.match(forceReq.turnContext, /只需修改基础变量，派生变量会由系统自动推导/)

  // When derived DAG nodes are declared, /force unlocks basic codeOnly variables but still prunes derived nodes
  const forceWithDerivedReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame({
    ...baseInput,
    mvuControllers: [{
      owner: 'test-plugin',
      name: 'dag-view',
      classification: { '/时空/累计天数': 'code', '/关系/阶段索引': 'code' },
      derived: {
        '/时空/星期': { deps: ['/时空/累计天数'], compute: () => '周四' },
        '/关系/阶段好感上限': { deps: ['/关系/阶段索引'], compute: () => 75 },
        '/关系/关系阶段': { deps: ['/关系/阶段索引'], compute: () => '暧昧升温' }
      }
    }],
    debugDirective: { instruction: '跳到第4天，进入阶段3', mode: 'force', forceBypass: true }
  }))
  assert.equal(forceWithDerivedReq.system, normalReq.system)
  assert.match(forceWithDerivedReq.turnContext, /"累计天数":1/)
  assert.match(forceWithDerivedReq.turnContext, /"阶段索引":1/)
  assert.match(forceWithDerivedReq.turnContext, /"周期天数":27/)
  assert.doesNotMatch(forceWithDerivedReq.turnContext, /"星期"/)
  assert.doesNotMatch(forceWithDerivedReq.turnContext, /"阶段好感上限"/)
  assert.doesNotMatch(forceWithDerivedReq.turnContext, /"关系阶段"/)
})

test('/force 4 阶段放行：跳过 Stage 1/2/3、保留 Stage 4 derive 自动补齐并严格保护显式路径，支持确定性 resume', async () => {
  const vars = sampleState()
  const classification = {
    '/时空/累计天数': { llm: false, code: true },
    '/时空/星期': { llm: false, code: true },
    '/生理周期/**': { llm: false, code: true },
    '/关系/阶段索引': { llm: false, code: true },
    '/关系/关系阶段': { llm: false, code: true },
    '/关系/阶段好感上限': { llm: false, code: true },
    '/关系/好感度': { llm: true, code: true, mode: 'propose-modulate' },
    '/主角/体力': { llm: true, code: true, deltaOnly: true }
  }
  const limits = [
    { path: '/关系/好感度', segments: ['关系', '好感度'], min: 0, max: 50, maxStep: 10, clamp: true }
  ]

  const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  const stageMeta = {
    1: { name: '陌生合租', cap: 25 },
    2: { name: '熟悉室友', cap: 50 },
    3: { name: '暧昧升温', cap: 75 }
  }

  let modulateCalls = 0
  let tickCalls = 0
  let deriveCalls = 0
  const controller = {
    owner: 'test-plugin',
    name: 'linwei-controller',
    classification,
    modulate({ llmOperations }) {
      modulateCalls += 1
      return {
        operations: llmOperations.map(op =>
          op.path === '/stat_data/关系/好感度' && op.op === 'delta'
            ? { ...op, value: Math.min(op.value, 5) }
            : op
        )
      }
    },
    tick({ state }) {
      tickCalls += 1
      return {
        set: {
          '/时空/累计天数': state.时空.累计天数 + 1,
          '/生理周期/周期天数': state.生理周期.周期天数 + 1
        }
      }
    },
    derive({ state }) {
      deriveCalls += 1
      const stage = stageMeta[state.关系.阶段索引] || stageMeta[1]
      const weekday = weekdays[(Math.max(1, state.时空.累计天数) - 1) % 7]
      const ops = [
        { op: 'replace', path: '/时空/星期', value: weekday },
        { op: 'replace', path: '/关系/关系阶段', value: stage.name },
        { op: 'replace', path: '/关系/阶段好感上限', value: stage.cap }
      ]
      // Intentionally try to clamp 好感度 back down to stage.cap in derive (must be blocked when explicitly modified under /force)
      if (state.关系.好感度 > stage.cap) {
        ops.push({ op: 'replace', path: '/关系/好感度', value: stage.cap })
      }
      return { operations: ops }
    }
  }

  // Case A: "/force 跳到第4天，进入阶段3，体力改到95" -> codeOnly & deltaOnly allowed, Stage 2/3 skipped, Stage 4 auto-fills 星期/关系阶段/阶段好感上限
  const diagEventsA = []
  const modA = createMvuSettlementModule({
    model: {
      async run({ onToolCall }) {
        const res = await onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/时空/累计天数', valueJson: '4' },
              { op: 'replace', path: '/stat_data/关系/阶段索引', valueJson: '3' },
              { op: 'replace', path: '/stat_data/主角/体力', valueJson: '95' }
            ]
          }
        })
        assert.equal(JSON.parse(res).ok, true)
        return { text: 'ok' }
      }
    },
    runtime: makeMockRuntime(),
    diagnostics: { async record(_sid, event) { diagEventsA.push(event) } }
  })
  const resA = await modA.settleVariables({
    operationId: 'op-force-a', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 2, messageId: 2, swipeId: 0, storyText: '转眼到了第4天，两人已进入阶段3。',
    currentVariables: vars, variableLimits: limits, variableClassification: classification,
    mvuControllers: [controller],
    debugDirective: { instruction: '跳到第4天，进入阶段3，体力改到95', mode: 'force', forceBypass: true }
  })

  assert.equal(resA.receipt.status, 'updated')
  assert.equal(resA.receipt.forceBypass, true)
  assert.equal(resA.receipt.protectedDerivePaths, undefined)
  assert.equal(modulateCalls, 0, 'Stage 2 modulate must be skipped in /force')
  assert.equal(tickCalls, 0, 'Stage 3 tick must be skipped in /force')
  assert.equal(deriveCalls, 1, 'Stage 4 derive must still run in /force')
  assert.equal(diagEventsA.some(e => e.stage === 'code-owned-paths-dropped'), false)
  assert.equal(resA.variables.stat_data.时空.累计天数, 4)
  assert.equal(resA.variables.stat_data.时空.星期, '周四', 'derive auto-fills weekday from day 4')
  assert.equal(resA.variables.stat_data.生理周期.周期天数, 27, 'tick did not advance cycle day')
  assert.equal(resA.variables.stat_data.关系.阶段索引, 3)
  assert.equal(resA.variables.stat_data.关系.关系阶段, '暧昧升温', 'derive auto-fills stage name')
  assert.equal(resA.variables.stat_data.关系.阶段好感上限, 75, 'derive auto-fills stage cap')
  assert.equal(resA.variables.stat_data.主角.体力, 95, 'deltaOnly replace allowed in /force')

  // Case B: "/force 留在阶段1但把好感强行改到99" -> explicit /关系/好感度 = 99 protected from derive clamping back to 25 AND static max=50 bypassed
  const diagEventsB = []
  let savedSubmissionB = null
  const modB = createMvuSettlementModule({
    model: {
      async run({ onToolCall }) {
        const res = await onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/关系/阶段索引', valueJson: '1' },
              { op: 'replace', path: '/stat_data/关系/好感度', valueJson: '99' }
            ]
          }
        })
        assert.equal(JSON.parse(res).ok, true)
        return { text: 'ok' }
      }
    },
    runtime: makeMockRuntime(),
    diagnostics: { async record(_sid, event) { diagEventsB.push(event) } }
  })
  const inputB = {
    operationId: 'op-force-b', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 3, messageId: 3, swipeId: 0, storyText: '留在阶段1但好感直接飙升到99。',
    currentVariables: vars, variableLimits: limits, variableClassification: classification,
    mvuControllers: [controller],
    onSubmission: sub => { savedSubmissionB = structuredClone(sub) },
    debugDirective: { instruction: '留在阶段1但把好感强行改到99', mode: 'force', forceBypass: true }
  }
  const resB = await modB.settleVariables(inputB)
  assert.equal(resB.receipt.status, 'updated')
  assert.equal(resB.receipt.forceBypass, true)
  assert.deepEqual(resB.receipt.protectedDerivePaths, ['/stat_data/关系/好感度'])
  assert.equal(resB.variables.stat_data.关系.阶段索引, 1)
  assert.equal(resB.variables.stat_data.关系.好感度, 99, 'explicit 好感度=99 must NOT be clamped back to 25 or 50')
  assert.equal(resB.variables.stat_data.关系.阶段好感上限, 25)
  assert.equal(diagEventsB.some(e => e.stage === 'force-bypass-derive-protected'), true)

  // Resume / replay determinism: replaying savedSubmissionB produces identical variables & receipt metadata
  const resumedB = await modB.resumeVariables({ ...inputB, onSubmission: undefined, submission: savedSubmissionB })
  assert.deepEqual(resumedB.variables, resB.variables)
  assert.equal(resumedB.receipt.forceBypass, true)
  assert.deepEqual(resumedB.receipt.protectedDerivePaths, ['/stat_data/关系/好感度'])

  // Case C: Parent/child explicit-path protection (explicit child blocks parent replace; explicit parent blocks child replace)
  const parentChildController = {
    owner: 'test-plugin',
    name: 'parent-child-controller',
    classification,
    derive() {
      return {
        operations: [
          { op: 'replace', path: '/关系', value: { 阶段索引: 1, 好感度: 10, 关系阶段: '重置', 阶段好感上限: 25, 林微心境: '冷淡', 当前阶段任务: { 好感达标: false, 破冰谈心: false } } },
          { op: 'replace', path: '/时空/星期', value: '周二' }
        ]
      }
    }
  }
  const resC = await modB.resumeVariables({
    operationId: 'op-force-c', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 4, messageId: 4, swipeId: 0, storyText: '强制改好感度。',
    currentVariables: vars, variableLimits: limits, variableClassification: classification,
    mvuControllers: [parentChildController],
    debugDirective: { instruction: '好感99', mode: 'force', forceBypass: true },
    submission: { operations: [{ op: 'replace', path: '/stat_data/关系/好感度', value: 99 }] }
  })
  assert.equal(resC.variables.stat_data.关系.好感度, 99)
  assert.equal(resC.variables.stat_data.时空.星期, '周二')
  assert.deepEqual(resC.receipt.protectedDerivePaths, ['/stat_data/关系'])

  // Case D: /debug (soft debug) still enforces codeOnly stripping, modulate, tick, and limits
  modulateCalls = 0
  tickCalls = 0
  const diagEventsD = []
  const modD = createMvuSettlementModule({
    model: {
      async run({ onToolCall }) {
        const res = await onToolCall({
          name: 'mvu_submit_update',
          arguments: {
            operations: [
              { op: 'replace', path: '/stat_data/时空/累计天数', valueJson: '4' },
              { op: 'delta', path: '/stat_data/关系/好感度', valueJson: '50' }
            ]
          }
        })
        assert.equal(JSON.parse(res).ok, true)
        return { text: 'ok' }
      }
    },
    runtime: makeMockRuntime(),
    diagnostics: { async record(_sid, event) { diagEventsD.push(event) } }
  })
  const resD = await modD.settleVariables({
    operationId: 'op-debug-d', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 5, messageId: 5, swipeId: 0, storyText: '软调试测试防线。',
    currentVariables: vars, variableLimits: limits, variableClassification: classification,
    mvuControllers: [controller],
    debugDirective: { instruction: '跳到第4天，好感+50' }
  })
  assert.equal(resD.receipt.forceBypass, undefined)
  assert.equal(modulateCalls, 1, '/debug still runs modulate')
  assert.equal(tickCalls, 1, '/debug still runs tick')
  assert.equal(diagEventsD.some(e => e.stage === 'code-owned-paths-dropped'), true, '/debug still drops codeOnly writes')
  assert.equal(resD.variables.stat_data.时空.累计天数, 2, '/debug tick advances day 1 -> 2, ignoring LLM day=4')
  assert.equal(resD.variables.stat_data.关系.好感度, 25, '/debug modulates +50 -> +5 (20+5=25)')
})

test('registerMvuController 声明式 derived 单一真源：/force 解锁基础变量、隐藏并剥离 derived 误写、由 DAG 级联算出权威值', { skip: !cordis }, async () => {
  const root = new cordis.Context()
  const api = createTavernPluginApi({
    ctx: root,
    resolveGame: async id => ({ id, sessionId: id }),
    cardPathOf: async () => '/cards/linwei.json',
    runningUserPlugins: new Map([['linwei-dag', { runtimeName: 'linwei-dag', origin: 'card' }]]),
    cardScope: async () => new Map([['linwei-dag', { cards: ['/cards/linwei.json'] }]])
  })
  root.provide('tavern', api.service)
  const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  const fiber = root.plugin({
    name: 'linwei-dag',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerMvuController({
        name: 'dag',
        classification: { '/时空/累计天数': 'code', '/关系/阶段索引': 'code' },
        derived: {
          '/时空/星期': {
            deps: ['/时空/累计天数'],
            description: '累计天数推算星期',
            compute: ({ get }) => weekdays[(Math.max(1, get('/时空/累计天数')) - 1) % 7]
          },
          '/关系/阶段好感上限': {
            deps: ['/关系/阶段索引'],
            compute: ({ get }) => ({ 1: 25, 2: 50, 3: 75 }[get('/关系/阶段索引')] || 25)
          },
          '/关系/关系阶段': {
            deps: ['/关系/阶段索引', '/关系/阶段好感上限'],
            compute: ({ get }) => (get('/关系/阶段索引') === 3 ? '暧昧升温' : '陌生合租') + '(' + get('/关系/阶段好感上限') + ')'
          }
        }
      })
    }
  })
  await new Promise(resolve => setTimeout(resolve, 10))

  try {
    const controllers = await api.mvuControllersFor('game-dag')
    assert.equal(controllers.length, 1)
    assert.equal(isCodeOwnedPath(controllers[0].classification, '/时空/星期'), true)
    assert.equal(isCodeOwnedPath(controllers[0].classification, '/关系/阶段好感上限'), true)
    assert.equal(isCodeOwnedPath(controllers[0].classification, '/关系/关系阶段'), true)

    const diagEvents = []
    const mod = createMvuSettlementModule({
      model: { async run() { throw new Error('unused') } },
      runtime: makeMockRuntime(),
      diagnostics: { async record(_sid, evt) { diagEvents.push(evt) } }
    })
    const vars = sampleState()
    // /force updates base variables (累计天数=4, 阶段索引=3, 好感度=65) and erroneously writes derived 阶段好感上限=99
    // -> derived write is stripped, Stage 4 DAG cascades authoritative 星期='周四', 阶段好感上限=75, 关系阶段='暧昧升温(75)'!
    const res = await mod.resumeVariables({
      operationId: 'op-reg-dag', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 'game-dag',
      turn: 2, messageId: 2, swipeId: 0, storyText: '跳到第4天，进入阶段3，好感度65。',
      currentVariables: vars,
      variableClassification: controllers[0].classification,
      mvuControllers: controllers,
      debugDirective: { instruction: '第4天、阶段3、好感度65', mode: 'force', forceBypass: true },
      submission: {
        operations: [
          { op: 'replace', path: '/stat_data/时空/累计天数', value: 4 },
          { op: 'replace', path: '/stat_data/关系/阶段索引', value: 3 },
          { op: 'replace', path: '/stat_data/关系/好感度', value: 65 },
          { op: 'replace', path: '/stat_data/关系/阶段好感上限', value: 99 }
        ]
      }
    })
    assert.equal(diagEvents.some(e => e.stage === 'derived-paths-dropped' && e.operations.length === 1), true)
    assert.equal(res.variables.stat_data.时空.累计天数, 4)
    assert.equal(res.variables.stat_data.时空.星期, '周四')
    assert.equal(res.variables.stat_data.关系.阶段索引, 3)
    assert.equal(res.variables.stat_data.关系.好感度, 65)
    assert.equal(res.variables.stat_data.关系.阶段好感上限, 75)
    assert.equal(res.variables.stat_data.关系.关系阶段, '暧昧升温(75)')
    assert.equal(res.receipt.protectedDerivePaths, undefined)
    assert.deepEqual(res.receipt.derivedGraphEval.changedPaths, ['/时空/星期', '/关系/阶段好感上限', '/关系/关系阶段'])
  } finally {
    await fiber.dispose()
  }
})

test('/force 模式下 mvuVisibility 标记为 unlisted 的内部计数器保持隐身且 Stage 1 拦截，业务基础变量照常解锁，传统卡零回归', async () => {
  const vars = sampleState()
  vars.stat_data.时空.当前时间 = '清晨 07:30'
  vars.stat_data.系统门控 = { 今日好感已涨: 3, 今日好感统计日: 1 }
  vars.schema.properties.时空.properties.当前时间 = { type: 'string' }
  vars.schema.properties.系统门控 = {
    type: 'object',
    properties: {
      今日好感已涨: { type: 'number' },
      今日好感统计日: { type: 'number' }
    }
  }

  const mvuVisibility = {
    '/系统门控/今日好感已涨': 'unlisted',
    '/系统门控/今日好感统计日': 'hidden',
    '/关系/好感度': 'masked'
  }
  const controller = {
    owner: 'test-plugin',
    name: 'linwei-force-unlisted',
    classification: {
      '/时空/累计天数': 'code',
      '/时空/当前时间': 'code',
      '/关系/阶段索引': 'code',
      '/系统门控/**': 'code'
    },
    derived: {
      '/时空/星期': {
        deps: ['/时空/累计天数'],
        compute: ({ get }) => ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][(Math.max(1, get('/时空/累计天数')) - 1) % 7]
      },
      '/关系/阶段好感上限': {
        deps: ['/关系/阶段索引'],
        compute: ({ get }) => ({ 1: 25, 2: 50, 3: 75 }[get('/关系/阶段索引')] || 25)
      }
    }
  }

  // 1) /force view projection hides unlisted internal counters & derived paths, while unlocking business codeOnly & masked variables
  const forceReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame({
    operationId: 'op-force-unlisted-view',
    chatId: 'c1',
    branchId: 'main',
    basedOnRevision: 1,
    messageId: 1,
    swipeId: 0,
    storyText: '跳到第4天晚上21:00，进入阶段3。',
    currentVariables: vars,
    variableClassification: controller.classification,
    mvuControllers: [controller],
    mvuVisibility,
    debugDirective: { instruction: '跳到第4天晚上21:00，进入阶段3', mode: 'force', forceBypass: true }
  }))
  assert.doesNotMatch(forceReq.turnContext, /系统门控|今日好感已涨|今日好感统计日/)
  assert.doesNotMatch(forceReq.turnContext, /"星期"|"阶段好感上限"/)
  assert.match(forceReq.turnContext, /"累计天数":1/)
  assert.match(forceReq.turnContext, /"当前时间":"清晨 07:30"/)
  assert.match(forceReq.turnContext, /"阶段索引":1/)
  assert.match(forceReq.turnContext, /"好感度":20/)

  // 2) /force Stage 1 strips mistaken writes to unlisted internal counters while allowing business codeOnly writes
  const diagEvents = []
  const mod = createMvuSettlementModule({
    model: { async run() { throw new Error('unused') } },
    runtime: makeMockRuntime(),
    diagnostics: { async record(_sid, evt) { diagEvents.push(evt) } }
  })
  const forceRes = await mod.resumeVariables({
    operationId: 'op-force-unlisted-stage1',
    chatId: 'c1',
    branchId: 'main',
    basedOnRevision: 1,
    sessionId: 's1',
    turn: 2,
    messageId: 2,
    swipeId: 0,
    storyText: '跳到第4天晚上21:00，进入阶段3。',
    currentVariables: vars,
    variableClassification: controller.classification,
    mvuControllers: [controller],
    mvuVisibility,
    debugDirective: { instruction: '跳到第4天晚上21:00，进入阶段3', mode: 'force', forceBypass: true },
    submission: {
      operations: [
        { op: 'replace', path: '/stat_data/时空/累计天数', value: 4 },
        { op: 'replace', path: '/stat_data/时空/当前时间', value: '晚上 21:00' },
        { op: 'replace', path: '/stat_data/关系/阶段索引', value: 3 },
        { op: 'replace', path: '/stat_data/系统门控/今日好感已涨', value: 999 },
        { op: 'replace', path: '/stat_data/系统门控/今日好感统计日', value: 99 }
      ]
    }
  })
  assert.equal(forceRes.receipt.status, 'updated')
  assert.equal(forceRes.variables.stat_data.时空.累计天数, 4)
  assert.equal(forceRes.variables.stat_data.时空.当前时间, '晚上 21:00')
  assert.equal(forceRes.variables.stat_data.时空.星期, '周四')
  assert.equal(forceRes.variables.stat_data.关系.阶段索引, 3)
  assert.equal(forceRes.variables.stat_data.关系.阶段好感上限, 75)
  assert.equal(forceRes.variables.stat_data.系统门控.今日好感已涨, 3, 'unlisted counter write must be stripped under /force')
  assert.equal(forceRes.variables.stat_data.系统门控.今日好感统计日, 1, 'hidden counter write must be stripped under /force')
  assert.equal(diagEvents.some(e => e.stage === 'derived-paths-dropped'), true)

  // 3) Traditional MVU card (no controllers, no classification) on normal turns: mvuVisibility unlisted does NOT affect background settlement
  const legacyNormalReq = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame({
    operationId: 'op-legacy-normal',
    chatId: 'c1',
    branchId: 'main',
    basedOnRevision: 1,
    messageId: 1,
    swipeId: 0,
    storyText: '普通一轮对话。',
    currentVariables: vars,
    mvuVisibility
  }))
  assert.match(legacyNormalReq.turnContext, /"今日好感已涨":3/)
  assert.match(legacyNormalReq.turnContext, /"今日好感统计日":1/)
})

test('行动数据只传给所属插件的 tick，重新结算从同一基线重算', async () => {
  const seen = []
  const mod = createMvuSettlementModule({ model: { async run() { assert.fail() } }, runtime: makeMockRuntime([]) })
  const input = {
    operationId: 'op', chatId: 'chat', branchId: 'main', basedOnRevision: 1, sessionId: 's',
    turn: 7, messageId: 1, swipeId: 0, storyText: '买茶', currentVariables: sampleState(),
    playerAction: { owner: 'shop', data: { price: 3 } }, submission: { operations: [] },
    mvuControllers: ['shop', 'other'].map(owner => ({ owner, name: 'core', tick(ctx) {
      seen.push(ctx.playerAction?.data.price)
      if (ctx.playerAction) ctx.playerAction.data.price = 0
    } }))
  }
  await mod.resumeVariables(input)
  await mod.resumeVariables(input)
  assert.deepEqual(seen, [3, undefined, 3, undefined])
})

test('旧局封闭 schema 仅给 tick 显式声明的程序独占根键补类型，原基线不变', async () => {
  const log = []
  const mod = createMvuSettlementModule({ model: { async run() { assert.fail() } }, runtime: makeMockRuntime(log) })
  const before = { stat_data: {}, schema: { type: 'object', strictSet: true, extensible: false, properties: {} } }
  const classification = { '/账簿': { code: true, llm: false }, '/共享': { code: true, llm: true }, '/其他': { code: true, llm: false } }
  const controller = { owner: 'test', name: 'core', classification: { '/账簿': classification['/账簿'], '/共享': classification['/共享'] },
    tick: () => ({ operations: ['账簿', '共享', '其他'].map(key => ({ op: 'add', path: '/' + key, value: { 余额: 5 } })) }) }
  await mod.resumeVariables({ operationId: 'op', chatId: 'chat', branchId: 'main', basedOnRevision: 1, sessionId: 's',
    turn: 7, messageId: 1, swipeId: 0, storyText: '买茶', currentVariables: before, variableClassification: classification,
    submission: { operations: [] }, mvuControllers: [controller] })
  const draft = log[0].baselineVariables
  assert.deepEqual(Object.keys(draft.schema.properties), ['账簿'])
  assert.equal(draft.schema.properties.账簿.properties.余额.type, 'number')
  assert.equal(draft.schema.extensible, false)
  assert.equal(draft.schema.strictSet, true)
  assert.deepEqual(draft.stat_data, {})
  assert.deepEqual(before.schema.properties, {})
})
