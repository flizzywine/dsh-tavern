import assert from 'node:assert/strict'
import test from 'node:test'

import { filterCandidateSettlementMessages } from '../tavern-plugin/lib/background-agent-task.js'
import { compactMvuSchema, formatMvuSchemaForPrompt } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { describeMvuLimits, validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'
import { generateSchema } from '../tavern-plugin/lib/domain/mvu-schema.generated.js'
import { createPlayWorldBook, filterMvuUpdateRuleEntries } from '../tavern-plugin/lib/domain/play-world-book.js'

const textMsg = (role, text, extra = {}) => ({ role, content: [{ type: 'text', text }], ...extra })

test('Item 1: filterCandidateSettlementMessages strips tagged and legacy settlement turns + tool round-trips while preserving candidate history and stable prefix', () => {
  const messages = [
    textMsg('system', 'SYSTEM_PROMPT'),
    textMsg('user', 'FIXED_PREFIX', { id: 'tavern-session-prefix:bg', source: { kind: 'plugin:dsh-tavern', form: 'snapshot' } }),
    // Tagged settlement turn with tool-call & tool-result
    textMsg('user', '<authoritative_state><variable_state>HUGE_STATE</variable_state></authoritative_state>\n<recent_task>\nTask type: state settlement\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'settlement' }
    }),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'mvu_submit_update', arguments: '{}' }] },
    { role: 'tool', callId: 'c1', content: [{ type: 'text', text: '{"ok":true}' }] },
    textMsg('assistant', 'Settled T1.'),
    // Candidate turn 1 (must be kept)
    textMsg('user', '<recent_task>\nTask type: choice generation\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'candidate' }
    }),
    textMsg('assistant', '{"choices":["A","B"]}'),
    // Legacy untagged settlement turn (from older saves without source.task)
    textMsg('user', '<authoritative_state><variable_state>LEGACY_SCHEMA</variable_state></authoritative_state>\n<recent_task>\nTask type: state settlement\n[Story]\nhello\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern' }
    }),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c2', name: 'mvu_submit_update', arguments: '{}' }] },
    { role: 'tool', callId: 'c2', content: [{ type: 'text', text: '{"ok":true}' }] },
    // Current candidate turn
    textMsg('user', '<recent_task>\nTask type: choice generation\n[Story]\nT2\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'candidate' }
    })
  ]

  const filtered = filterCandidateSettlementMessages(messages)
  assert.equal(filtered.length, 5)
  assert.equal(filtered[0].role, 'system')
  assert.equal(filtered[1].id, 'tavern-session-prefix:bg')
  assert.equal(filtered[2].source.task, 'candidate')
  assert.equal(filtered[3].content[0].text, '{"choices":["A","B"]}')
  assert.match(filtered[4].content[0].text, /T2/)
  assert.ok(!JSON.stringify(filtered).includes('HUGE_STATE'))
  assert.ok(!JSON.stringify(filtered).includes('LEGACY_SCHEMA'))
  assert.ok(!JSON.stringify(filtered).includes('mvu_submit_update'))
})

test('Item 1: filterCandidateSettlementMessages preserves latest backgroundWorldbookSnapshot if carried only by a dropped settlement turn', () => {
  const wbSnapshot = '<lorebook_current_snapshot>\nUse only the latest dynamic lorebook snapshot.\n雨夜码头已封锁。\n</lorebook_current_snapshot>'
  const messages = [
    textMsg('system', 'SYSTEM_PROMPT'),
    textMsg('user', wbSnapshot + '\n\n<recent_task>\nTask type: state settlement\n</recent_task>', {
      source: {
        kind: 'plugin:dsh-tavern',
        task: 'settlement',
        trace: { backgroundWorldbookSnapshot: { schemaVersion: 1, text: '雨夜码头已封锁。', rendered: wbSnapshot } }
      }
    }),
    textMsg('assistant', 'ok'),
    textMsg('user', '<recent_task>\nTask type: choice generation\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'candidate' }
    })
  ]

  const filtered = filterCandidateSettlementMessages(messages)
  assert.equal(filtered.length, 2)
  const currentText = filtered[1].content.map(b => b.text).join('')
  assert.ok(currentText.includes(wbSnapshot), 'live worldbook snapshot from dropped settlement must be carried forward')
  assert.ok(!currentText.includes('state settlement'))
  // Original message object must not be mutated
  assert.equal(messages[3].content.length, 1)
})

test('Item 1: filterCandidateSettlementMessages returns original array reference when there is no settlement history', () => {
  const messages = [
    textMsg('system', 'SYSTEM'),
    textMsg('user', '<recent_task>\nTask type: choice generation\n</recent_task>', { source: { kind: 'plugin:dsh-tavern', task: 'candidate' } })
  ]
  assert.equal(filterCandidateSettlementMessages(messages), messages)
})

function expandCompactedSchema(node) {
  if (typeof node === 'string') return { type: node }
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return node
  const out = {}
  for (const [k, v] of Object.entries(node)) {
    if (k === 'properties' || k === '$group') continue
    out[k] = k === 'elementType' ? expandCompactedSchema(v) : v
  }
  const props = {}
  if (node.properties) {
    for (const [k, v] of Object.entries(node.properties)) props[k] = expandCompactedSchema(v)
  }
  if (Array.isArray(node.$group)) {
    for (const g of node.$group) {
      for (const k of g.keys) props[k] = expandCompactedSchema(g.schema)
    }
  }
  if (Object.keys(props).length > 0 || node.type === 'object') out.properties = props
  return out
}

function stripDefaultFalse(node) {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return node
  const out = {}
  for (const k of Object.keys(node).sort()) {
    if (['extensible', 'recursiveExtensible', 'required', 'strictSet', 'strictTemplate', 'concatTemplateArray'].includes(k) && node[k] === false) continue
    out[k] = k === 'properties'
      ? Object.fromEntries(Object.keys(node[k]).sort().map(pk => [pk, stripDefaultFalse(node[k][pk])]))
      : (k === 'elementType' ? stripDefaultFalse(node[k]) : node[k])
  }
  return out
}

test('Item 3: compactMvuSchema is semantically lossless, deterministic across key order, and significantly shrinks homomorphic schemas', () => {
  const sampleA = {
    $meta: { extensible: false, strictSet: false },
    资金: 100,
    地点: '茶楼',
    角色: {
      $meta: { extensible: false },
      林雪: { 好感: 20, 信任: 10, 情绪: '平静', 在场: true, 背包: ['玉佩'] },
      苏晴: { 好感: 15, 信任: 12, 情绪: '温和', 在场: false, 背包: ['扇子'] },
      陈默: { 好感: 5, 信任: 5, 情绪: '戒备', 在场: false, 背包: ['短刀'] }
    }
  }
  const sampleB = {
    角色: {
      陈默: { 背包: ['短刀'], 在场: false, 情绪: '戒备', 信任: 5, 好感: 5 },
      林雪: { 情绪: '平静', 好感: 20, 信任: 10, 背包: ['玉佩'], 在场: true },
      苏晴: { 信任: 12, 好感: 15, 背包: ['扇子'], 在场: false, 情绪: '温和' },
      $meta: { extensible: false }
    },
    地点: '茶楼',
    资金: 100,
    $meta: { strictSet: false, extensible: false }
  }
  const schemaA = generateSchema(structuredClone(sampleA))
  const schemaB = generateSchema(structuredClone(sampleB))
  const compactedA = compactMvuSchema(schemaA)
  const compactedB = compactMvuSchema(schemaB)

  // Deterministic across insertion order
  assert.equal(JSON.stringify(compactedA), JSON.stringify(compactedB))
  // Semantic lossless round-trip
  assert.deepEqual(stripDefaultFalse(expandCompactedSchema(compactedA)), stripDefaultFalse(schemaA))
  // Significant size reduction + legend present
  const rawText = JSON.stringify(schemaA)
  const formatted = formatMvuSchemaForPrompt(schemaA)
  assert.ok(formatted.startsWith('Schema shorthand:'))
  assert.ok(formatted.length < rawText.length * 0.5, `expected >50% shrink, got ${formatted.length} vs ${rawText.length}`)
  // Empty schema remains '{}' without legend
  assert.equal(formatMvuSchemaForPrompt({}), '{}')
})

test('Item 3: describeMvuLimits merges sibling leaves and sibling parents with identical constraints while keeping singletons intact', () => {
  const { errors, normalized } = validateMvuLimits({
    资金: 100,
    角色: {
      林雪: { 好感: 20, 信任: 15, 戒心: 30, 体力: '100/100' },
      苏晴: { 好感: 20, 信任: 15, 戒心: 30, 体力: '100/100' },
      $meta: {
        limits: {
          '林雪/好感': { min: 0, max: 100, maxStep: 5, clamp: true },
          '林雪/信任': { min: 0, max: 100, maxStep: 5, clamp: true },
          '林雪/戒心': { min: 0, max: 100, maxStep: 10 },
          '林雪/体力': { meter: true, max: 200 },
          '苏晴/好感': { min: 0, max: 100, maxStep: 5, clamp: true },
          '苏晴/信任': { min: 0, max: 100, maxStep: 5, clamp: true },
          '苏晴/戒心': { min: 0, max: 100, maxStep: 10 },
          '苏晴/体力': { meter: true, max: 200 }
        }
      }
    },
    $meta: { limits: { 资金: { min: 0, integer: true } } }
  })
  assert.deepEqual(errors, [])
  const lines = describeMvuLimits(normalized).split('\n')
  assert.equal(lines.length, 4)
  assert.equal(lines[0], '/stat_data/资金：是整数，应不小于 0')
  assert.equal(lines[1], '/stat_data/角色/{林雪, 苏晴}/{好感, 信任}：应在 0 到 100 之间，单轮净变化绝对值不超过 5；超出时自动按边界收回')
  assert.equal(lines[2], '/stat_data/角色/{林雪, 苏晴}/戒心：应在 0 到 100 之间，单轮净变化绝对值不超过 10')
  assert.match(lines[3], /^\/stat_data\/角色\/\{林雪, 苏晴\}\/体力：写成 "当前\/上限"/)
})

test('Item 4: filterMvuUpdateRuleEntries keeps constant/keyless/legacy entries, triggers explicit constant:false+keys by story/input/location/presence, and orders dynamic entries last', async () => {
  const entries = [
    // Dynamic entry placed BEFORE constant entry in worldbook to verify reordering
    { ref: 'dyn-combat', title: '[mvu_update]战斗', constant: false, primaryKeys: ['交手', '负伤'], rawEntry: { constant: false, key: ['交手', '负伤'] }, content: '战斗规则' },
    { ref: 'const-core', title: '[mvu_update]核心', constant: true, primaryKeys: ['不会被过滤'], rawEntry: { constant: true, key: ['不会被过滤'] }, content: '核心规则' },
    { ref: 'legacy-undef', title: '[mvu_update]旧卡未写constant', constant: false, primaryKeys: ['不会误过滤'], rawEntry: { key: ['不会误过滤'] }, content: '旧卡兼容规则' },
    { ref: 'keyless', title: '[mvu_update]无关键词', constant: false, primaryKeys: [], rawEntry: { constant: false, key: [] }, content: '无关键词常驻规则' },
    { ref: 'dyn-location', title: '[mvu_update]茶楼专题', constant: false, primaryKeys: ['松风茶楼'], rawEntry: { constant: false, key: ['松风茶楼'] }, content: '茶楼规则' },
    { ref: 'dyn-presence', title: '[mvu_update]林雪专题', constant: false, primaryKeys: ['林雪'], rawEntry: { constant: false, key: ['林雪'] }, content: '林雪规则' },
    { ref: 'dyn-input', title: '[mvu_update]银庄专题', constant: false, primaryKeys: ['银庄'], rawEntry: { constant: false, key: ['银庄'] }, content: '银庄规则' },
    { ref: 'dyn-unused', title: '[mvu_update]炼丹专题', constant: false, primaryKeys: ['丹炉', '药材'], rawEntry: { constant: false, key: ['丹炉', '药材'] }, content: '炼丹规则' }
  ]

  const chat = {
    cardPath: 'test.json',
    messages: [
      { role: 'user', text: '我去银庄取点银两。' },
      { role: 'assistant', text: '你在街角与人交手了一回合。', mvu: {} }
    ]
  }
  const target = {
    messageId: 1,
    message: chat.messages[1],
    variables: {
      stat_data: {
        当前地点: '松风茶楼',
        角色: { 林雪: { 在场: true }, 陈默: { 在场: false } }
      }
    }
  }

  const play = createPlayWorldBook({
    worldBooks: { bound: async () => ({ view: { entries, raw: {} } }) },
    readOnlyTemplateRuntime: async () => { throw new Error('unused') }
  })
  const rendered = await play.mvuUpdateRules(chat, { name: '测试卡' }, target)
  assert.deepEqual(rendered, [
    // All 3 constant/legacy/keyless rules MUST come first in original order
    '核心规则',
    '旧卡兼容规则',
    '无关键词常驻规则',
    // Dynamically triggered rules come AFTER constant rules
    '战斗规则',
    '茶楼规则',
    '林雪规则',
    '银庄规则'
  ])
  assert.ok(!rendered.includes('炼丹规则'))

  // Manual variableRetry keeps all rules (constant first, then conditional)
  const retryTarget = { ...target, message: { ...chat.messages[1], mvu: { variableRetry: true } } }
  const retryRendered = filterMvuUpdateRuleEntries(entries, { chat, target: retryTarget }).map(e => e.content)
  assert.equal(retryRendered.length, entries.length)
  assert.deepEqual(retryRendered.slice(0, 3), ['核心规则', '旧卡兼容规则', '无关键词常驻规则'])
  assert.ok(retryRendered.includes('炼丹规则'))
})

test('Item 4 narrowed scope: inactive NPC locations do not trigger location rules, while player/world and present NPC locations do', () => {
  const entries = [
    { ref: 'const-core', title: '[mvu_update]核心', constant: true, primaryKeys: [], rawEntry: { constant: true, key: [] }, content: '核心规则' },
    { ref: 'dyn-library', title: '[mvu_update]藏书阁', constant: false, primaryKeys: ['藏书阁'], rawEntry: { constant: false, key: ['藏书阁'] }, content: '藏书阁规则' },
    { ref: 'dyn-forge', title: '[mvu_update]铁砧工坊', constant: false, primaryKeys: ['铁砧工坊'], rawEntry: { constant: false, key: ['铁砧工坊'] }, content: '工坊规则' },
    { ref: 'dyn-market', title: '[mvu_update]北岛市集', constant: false, primaryKeys: ['北岛市集'], rawEntry: { constant: false, key: ['北岛市集'] }, content: '市集规则' },
    { ref: 'dyn-garden', title: '[mvu_update]药草温室', constant: false, primaryKeys: ['药草温室'], rawEntry: { constant: false, key: ['药草温室'] }, content: '温室规则' },
  ]
  const chat = {
    messages: [
      { role: 'user', text: '继续静坐冥想。' },
      { role: 'assistant', text: '你翻阅着星图笔记，思绪渐渐平静。', mvu: {} }
    ]
  }
  const target = {
    messageId: 1,
    message: chat.messages[1],
    variables: {
      stat_data: {
        世界: { 区域: '白塔主岛·藏书阁' },
        主角: { 位置: '藏书阁二层' },
        同伴: {
          洛伦: { 位置: '铁砧工坊' },
          薇薇安: { 在场: false, 位置: '北岛市集' },
          米拉: { 在场: true, 位置: '药草温室' }
        }
      }
    }
  }
  const matched = filterMvuUpdateRuleEntries(entries, { chat, target }).map(e => e.content)
  assert.deepEqual(matched, ['核心规则', '藏书阁规则', '温室规则'])
  assert.ok(!matched.includes('工坊规则'), 'NPC without present=true must not trigger location rule')
  assert.ok(!matched.includes('市集规则'), 'NPC with 在场=false must not trigger location rule')
})

test('Item 4 issue #1978: conditional [mvu_update] rules match stat_data.剧情.当前地点 without scanning other 剧情 location fields', async () => {
  const entries = [
    { ref: 'dyn-teahouse', title: '[mvu_update]茶楼', constant: false, primaryKeys: ['茶楼'], rawEntry: { constant: false, key: ['茶楼'] }, content: '茶楼规则' },
    { ref: 'dyn-workshop', title: '[mvu_update]工坊', constant: false, primaryKeys: ['工坊'], rawEntry: { constant: false, key: ['工坊'] }, content: '工坊规则' },
    { ref: 'dyn-valley', title: '[mvu_update]山谷', constant: false, primaryKeys: ['山谷'], rawEntry: { constant: false, key: ['山谷'] }, content: '山谷规则' },
  ]
  const chat = {
    cardPath: 'test.json',
    messages: [
      { role: 'user', text: '看看菜单。' },
      { role: 'assistant', text: '买了点心。', mvu: {} }
    ]
  }
  const play = createPlayWorldBook({
    worldBooks: { bound: async () => ({ view: { entries, raw: {} } }) },
    readOnlyTemplateRuntime: async () => { throw new Error('unused') }
  })

  const runCase = async (statData) => play.mvuUpdateRules(chat, { name: '测试卡' }, {
    messageId: 1,
    message: chat.messages[1],
    variables: { stat_data: statData }
  })

  assert.deepEqual(await runCase({ 当前地点: '茶楼' }), ['茶楼规则'])
  assert.deepEqual(await runCase({ 世界: { 当前地点: '茶楼' } }), ['茶楼规则'])
  assert.deepEqual(await runCase({ 剧情: { 当前地点: '茶楼', 目标地点: '工坊', 昨日地点: '山谷' } }), ['茶楼规则'])
  assert.deepEqual(await runCase({ 剧情: { 目标地点: '工坊', 昨日地点: '山谷' } }), [])
  assert.deepEqual(await runCase({ 角色: { 甲: { 当前地点: '茶楼', 在场: false } } }), [])

  // Trimming, 120-char limit, and blank/non-string guards
  assert.deepEqual(await runCase({ 剧情: { 当前地点: '  茶楼  ' } }), ['茶楼规则'])
  assert.deepEqual(await runCase({ 剧情: { 当前地点: '   ' } }), [])
  assert.deepEqual(await runCase({ 剧情: { 当前地点: '茶楼' + 'x'.repeat(120) } }), [])
  assert.deepEqual(await runCase({ 当前地点: '茶楼', 剧情: { 当前地点: '茶楼' } }), ['茶楼规则'])
})
