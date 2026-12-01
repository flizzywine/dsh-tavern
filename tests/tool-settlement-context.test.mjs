import assert from 'node:assert/strict'
import test from 'node:test'

import { createMvuBackgroundTaskFrame, createMvuSettlementModule, projectMvuBackgroundRequest } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { settleToolResults, toolSettlementContext } from '../tavern-plugin/lib/domain/tool-settlement-context.js'
import { CHECK_BACKFILL, RULES_KEY, backfillRulesCall, rulesPaths, runRulesCall } from '../tavern-plugin/mods/dice/check-tool.js'
import { compileRulesV2 } from '../tavern-plugin/mods/dice/rules-engine.js'
import { modTools } from '../tavern-plugin/lib/mod-tools.js'

const call = (callId, name) => ({ type: 'tool/call', data: { name, callId } })
const result = (callId, turn, record, isError = false) => ({ type: 'tool/result', data: { turn, message: { role: 'tool', toolCallId: callId, isError, content: [{ type: 'text', text: JSON.stringify(record) }] } } })
const roll = (id, changes) => ({ id, status: 'settled', changes })
const chaos = (from, to) => ({ resource: 'chaos', label: '混沌', from, to, add: to - from, path: '/机构/混沌' })
const ids = results => ({ note: results.map(text => JSON.parse(text).id).join(','), operations: [{ op: 'replace', path: '/stat_data/n', value: results.length }] })
const tools = [{ name: 'tavern_check', settlement: ids }, { name: 'tavern_roll' }]

test('a declaring tool sees its own successful results the baseline does not hold yet, on the current branch', () => {
  const events = [
    call('a', 'tavern_check'), result('a', 3, roll('#1', [chaos(0, 5)])),
    call('b', 'tavern_check'), result('b', 4, roll('#2', [chaos(5, 7)])),
    call('c', 'tavern_check'), result('c', 4, roll('#3', []), true),
    call('d', 'tavern_roll'), result('d', 4, { roll: 40 }),
    call('e', 'tavern_check'), result('e', 4, roll('#4', [chaos(7, 9)]))
  ]
  const notes = (session, turns, list = tools) => toolSettlementContext(session, list, turns).map(row => row.tool + ':' + row.note)
  assert.deepEqual(notes({ events }, { after: 3, upTo: 4 }), ['tavern_check:#2,#4'])
  assert.deepEqual(notes({ events }, { after: 2, upTo: 4 }), ['tavern_check:#1,#2,#4'], 'turn 3 never settled: its results are written with turn 4')
  assert.deepEqual(notes({ events }, { after: 8, upTo: 9 }), [])
  // Regenerated: the reply's first result is no longer on the surface.
  assert.deepEqual(notes({ events, surface: { nodes: [9] } }, { after: 3, upTo: 4 }), ['tavern_check:#4'])
  assert.deepEqual(notes({ events }, { after: 3, upTo: 4 }, [{ name: 'tavern_check' }]), [], 'a tool that declares nothing adds nothing')
})

const toolResults = [{ tool: 'tavern_check', note: '检定 #2 改到的变量。', operations: [{ op: 'replace', path: '/stat_data/机构/混沌', value: 9 }] }]
const frameInput = { operationId: 'o', chatId: 'c', branchId: 'b', basedOnRevision: 1, messageId: 0, swipeId: 0, storyText: '正文。', currentVariables: { stat_data: { 机构: { 混沌: 5 }, 地点: '总部' } } }

// Like the real transaction: the patch is applied to the baseline, then the host's validate decides whether it is kept.
function runtime(saved) {
  return { async settleMvuUpdate(request) {
    const operations = JSON.parse(request.command.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)[1])
    saved.push(operations)
    const after = structuredClone(request.baselineVariables)
    for (const operation of operations) {
      const keys = operation.path.slice(1).split('/'), parent = keys.slice(0, -1).reduce((node, key) => node[key], after.stat_data)
      parent[keys.at(-1)] = operation.op === 'delta' ? parent[keys.at(-1)] + operation.value : operation.value
    }
    return { updated: true, validation: request.validate({ before: request.baselineVariables, after }), variables: after }
  } }
}

test('a colleague the rules enlisted this reply gets the name and ARC the background writes; her rule-owned numbers stay the rules\'', async () => {
  const page = { 姓名: '', 异常: '', 资质保证: { 专注: 0 } }
  const stat = { 特工表: { 玩家: structuredClone(page) } }
  const input = { ...frameInput, currentVariables: { stat_data: stat }, sessionId: 's', backgroundTasks: { posture: false },
    toolResults: [{ tool: 'tavern_check', note: '同事建档。', operations: [{ op: 'insert', path: '/stat_data/特工表/林澈', value: page }] }],
    backfillTools: [{ definition: CHECK_BACKFILL, owns: ['/stat_data/特工表/*/资质保证'], results: [], run: () => ({}), settle: () => ({ operations: [] }) }] }
  const saved = []
  const module = createMvuSettlementModule({ runtime: runtime(saved), diagnostics: { record: () => {} },
    model: { async run(request) {
      await request.onToolCall({ name: 'mvu_submit_update', arguments: { operations: [
        { op: 'replace', path: '/stat_data/特工表/林澈/姓名', valueJson: '"林澈"' }, { op: 'replace', path: '/stat_data/特工表/林澈/异常', valueJson: '"缺失"' },
        { op: 'replace', path: '/stat_data/特工表/林澈/资质保证/专注', valueJson: '3' }] } })
      return { text: '' }
    } } })
  await module.settleVariables(input)
  // (the fake runtime writes the inserted page object itself, so the operations are compared without its value)
  assert.deepEqual(saved[0].map(({ op, path, value }) => op === 'insert' ? { op, path } : { op, path, value }), [{ op: 'insert', path: '/特工表/林澈' }, { op: 'replace', path: '/特工表/林澈/姓名', value: '林澈' }, { op: 'replace', path: '/特工表/林澈/异常', value: '缺失' }],
    'the new page is written first, then the background\'s name and ARC; its assurance stays the rules\'')
})

test('settlement backfill: the background records what the story shows, the host writes it with the reply\'s own; rolls and refusals are not', async () => {
  const card = { extensions: { [RULES_KEY]: { format: 'dsh-rules', version: 2, name: 'b',
    state: { commend: { path: '/机构/嘉奖', label: '嘉奖' }, loose: { path: '/机构/目击者', label: '目击者', min: 0 }, phase: { path: '/阶段', label: '阶段', values: [0, 1] } },
    actions: {
      award: { label: '嘉奖', params: { n: { label: 'n', int: { min: -9, max: 9 } } }, effects: [{ var: 'commend', add: 'n' }] },
      loose: { label: '目击者', params: { n: { label: 'n', int: { min: -30, max: 30 } } }, effects: [{ var: 'loose', add: 'n' }] },
      end: { label: '任务结束', when: 'phase == 1', effects: [{ var: 'phase', set: '0' }] },
      roll: { label: '掷骰', dice: { d: { count: 1, sides: 6 } }, effects: [{ var: 'commend', add: 'd[0]' }] } } } } }
  const stat = { 机构: { 嘉奖: 0, 目击者: 2 }, 阶段: 0, 地点: '总部' }, variables = { snapshot: stat, turn: 3 }
  const foreground = [JSON.stringify(runRulesCall(compileRulesV2(card.extensions[RULES_KEY]), [], { op: 'act', action: 'award', params: { n: 1 }, reason: 'r' }, 1, { variables, turn: 4 }))]
  const tool = modTools.find(row => row.name === 'tavern_check')
  assert.equal(tool.backfill.definition, CHECK_BACKFILL)
  assert.equal(tool.backfill.run, backfillRulesCall)
  assert.deepEqual(rulesPaths(card), ['/stat_data/机构/嘉奖', '/stat_data/机构/目击者', '/stat_data/阶段'])
  const backfillTools = [{ definition: CHECK_BACKFILL, owns: rulesPaths(card), results: foreground, run: (args, results) => tool.backfill.run(args, { card, results, variables, turn: 4 }), settle: texts => settleToolResults(tool, texts) }]
  const input = { ...frameInput, currentVariables: { stat_data: stat }, sessionId: 's', toolResults: [settleToolResults(tool, foreground)], backfillTools, backgroundTasks: { posture: false } }
  const request = projectMvuBackgroundRequest(createMvuBackgroundTaskFrame(input))
  assert.deepEqual(request.tools.map(row => row.name), ['tavern_check', 'mvu_submit_update'])
  assert.match(request.turnContext, /<rule_backfill>\n[^\n]*\/stat_data\/阶段/)
  const saved = [], records = [], answers = []
  const module = createMvuSettlementModule({ runtime: runtime(saved), diagnostics: { record: (_id, row) => records.push(row) },
    model: { async run(request) {
      for (const args of [{ op: 'act', action: 'loose', params: { n: 4 }, reason: '一桌人都看见了' }, { op: 'act', action: 'roll', reason: 'r' }, { op: 'act', action: 'end', reason: 'r' }])
        answers.push(JSON.parse(await request.onToolCall({ name: 'tavern_check', arguments: args })))
      answers.push(JSON.parse(await request.onToolCall({ name: 'mvu_submit_update', arguments: { operations: [{ op: 'replace', path: '/stat_data/机构/目击者', valueJson: '99' }, { op: 'replace', path: '/stat_data/阶段', valueJson: '1' }, { op: 'replace', path: '/stat_data/地点', valueJson: '"现场"' }] } })))
      answers.push(JSON.parse(await request.onToolCall({ name: 'tavern_check', arguments: { op: 'act', action: 'award', params: { n: 1 }, reason: 'late' } })))
      return { text: '' }
    } } })
  const durable = []
  const settled = await module.settleVariables({ ...input, onSubmission: submission => durable.push(submission) })
  assert.equal(answers[0].backfill, true)
  assert.match(answers[1].error, /rolls dice/)
  assert.match(answers[2].error, /not available now/)
  assert.match(answers[4].error, /补记要在 mvu_submit_update 之前/)
  assert.deepEqual(saved, [[{ op: 'replace', path: '/机构/嘉奖', value: 1 }, { op: 'replace', path: '/机构/目击者', value: 6 }, { op: 'replace', path: '/地点', value: '现场' }]], 'the background\'s own writes of rule paths are dropped, whether a tool wrote them this reply or not')
  assert.equal(settled.receipt.backfillRefused.length, 2)
  // The durable copy keeps the backfill: a redelivery writes the same batch.
  assert.equal(durable[0].toolBackfill.tavern_check.length, 1)
  await module.resumeVariables({ ...input, submission: durable[0] })
  assert.deepEqual(saved[1], saved[0])
})
