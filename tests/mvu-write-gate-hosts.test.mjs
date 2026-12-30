import assert from 'node:assert/strict'
import test from 'node:test'

import { migrateCardSnapshots } from '../tavern-plugin/lib/domain/live-card-update.js'
import { validateMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'
import { createMvuWriteGate } from '../tavern-plugin/lib/domain/mvu-write-gate.js'
import { createPluginVariableWriter } from '../tavern-plugin/lib/domain/plugin-variables.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createMvuSettlementModule } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { cardWriteGate } from '../tavern-plugin/lib/mod-tools.js'

// Every host write of MVU variables passes the card's write gate (tavern-plugin/lib/domain/mvu-write-gate.js).
const card = { 好感: 10, 体力: '2/3', 资质: 1, $meta: { limits: { 好感: { min: 0, max: 100, clamp: true }, 体力: { meter: true }, 资质: { min: 0, integer: true } } } }
const gateOf = (ownedPaths = []) => createMvuWriteGate({ limits: validateMvuLimits(card).normalized, ownedPaths })
const floor = statData => ({ stat_data: statData, schema: {} })

test('a net-zero path needs a complete numeric execution sequence from the current official transaction', async () => {
  const hp = '/stat_data/hero/hp'
  const storyText = '两次气血变化恰好抵消，声望增加。'
  const before = floor({ hero: { hp: 60, fame: 0 } })
  const after = floor({ hero: { hp: 60, fame: 9 } })
  const operations = [
    { op: 'delta', path: hp, value: -55 },
    { op: 'replace', path: hp, value: 60 },
    { op: 'delta', path: '/stat_data/hero/fame', value: 9 }
  ]
  const rows = [
    { index: 0, path: ['hero', 'hp'], before: 60, after: 5 },
    { index: 1, path: ['hero', 'hp'], before: 5, after: 60 }
  ]
  const chat = { id: 'chat', sessionId: 's', mode: 'story', mvu: { enabled: true, owner: 'official' },
    timeline: { branchId: 'b', revision: 1 },
    messages: [{ role: 'assistant', swipeId: 0, variables: [before] }] }
  const cases = [
    ['complete', evidence => evidence],
    ['old runtime', () => undefined],
    ['another event', evidence => ({ ...evidence, eventId: 'mvu-work:old' })],
    ['another proposal', evidence => ({ ...evidence, command: 'other patch' })],
    ['missing write', evidence => ({ ...evidence, rows: rows.slice(1) })],
    ['out of order', evidence => ({ ...evidence, rows: [...rows].reverse() })],
    ['different target', evidence => ({ ...evidence, rows: [{ ...rows[0], path: ['hero', 'mp'] }, rows[1]] })],
    ['different values', evidence => ({ ...evidence, rows: [{ ...rows[0], after: 7 }, { ...rows[1], before: 7 }] })]
  ]
  for (const [label, change] of cases) {
    const adapter = createTavernScriptHostAdapter({
      resolveChat: async () => structuredClone(chat), writeChat: async () => assert.fail('execution should only prepare an effect'),
      readCard: async () => ({}), worldBooks: { bound: async () => null },
      scriptDispatch: { async dispatch(session, name, args, context, { eventId }) {
        assert.equal(name, 'MESSAGE_RECEIVED')
        assert.ok(context.messages[0].message.startsWith(storyText + '\n\n'))
        const command = context.messages[0].message.slice(storyText.length + 2)
        await adapter.updateVariables(session, { type: 'message', message_id: 0 }, after, undefined, eventId)
        return { handled: true, args: [...args, change({ eventId, command, rows })] }
      } }
    })
    const module = createMvuSettlementModule({ runtime: adapter, model: { run: async () => assert.fail('resume should not run the model') } })
    const result = await module.resumeVariables({
      operationId: 'test', chatId: 'chat', sessionId: 's', branchId: 'b', basedOnRevision: 1,
      messageId: 0, swipeId: 0, currentVariables: before, storyText,
      submission: { operations }
    })
    if (label === 'complete') {
      assert.equal(result.receipt.status, 'updated')
      assert.deepEqual(result.receipt.changes.map(row => row.path), ['/stat_data/hero/fame'])
    } else {
      assert.equal(result.receipt.status, 'error', label)
      assert.deepEqual(result.receipt.failures.map(row => [row.path, row.rule]), [[hp, 'no-effect']], label)
      assert.equal(result.effect, undefined, label)
    }
  }
})

function adapterHarness({ owned = [], start = { 好感: 10, 体力: '2/3', 资质: 1 } } = {}) {
  let chat = { id: 'chat', sessionId: 's', mode: 'story', mvu: { enabled: true, owner: 'official' }, tavernHelperLifecycleRevision: 0,
    messages: [{ role: 'assistant', greeting: true, swipeId: 0, variables: [floor({ 好感: 10, 体力: '2/3', 资质: 1 })] },
      { role: 'user', text: '继续' }, { role: 'assistant', turn: 1, swipeId: 0, variables: [floor(structuredClone(start))] }] }
  const records = []
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => structuredClone(chat), writeChat: async value => { chat = structuredClone(value) },
    readCard: async () => ({}), worldBooks: { bound: async () => null }, scriptDispatch: {},
    diagnostics: { record: async (_id, value) => { records.push(value) } },
    variableGate: async () => gateOf(owned)
  })
  return { adapter, records, saved: () => chat.messages[2].variables[0].stat_data }
}

test('page scripts and the panel: a break saves nothing and names it, a clamp limit saves the value brought back', async () => {
  const { adapter, records, saved } = adapterHarness({ owned: ['/资质'] })
  await assert.rejects(adapter.updateVariables('s', { type: 'message', message_id: 2 }, floor({ 好感: 10, 体力: '4/3', 资质: 1 })),
    error => error.code === 'DSH_MVU_WRITE_REJECTED' && /体力/.test(error.message))
  assert.equal(saved().体力, '2/3')
  assert.equal(records.at(-1).stage, 'variable-write-rejected')
  // A rule-owned path: a page script may not write it, the player's panel may.
  await assert.rejects(adapter.updateVariables('s', { type: 'message', message_id: 2 }, floor({ 好感: 10, 体力: '2/3', 资质: 2 })), /归规则管/)
  const panel = await adapter.updateVariables('s', { type: 'message', message_id: 2 }, floor({ 好感: 130, 体力: '2/2', 资质: 2 }), undefined, undefined, undefined, 'panel')
  assert.deepEqual(saved(), { 好感: 100, 体力: '2/2', 资质: 2 })
  assert.deepEqual(panel.clamped, [{ path: '/stat_data/好感', from: 130, to: 100 }])
  // An old bad value elsewhere does not block a fix of another.
  const old = adapterHarness({ start: { 好感: 10, 体力: '2/3', 资质: 1.5 } })
  await old.adapter.updateVariables('s', { type: 'message', message_id: 2 }, floor({ 好感: 20, 体力: '2/3', 资质: 1.5 }), undefined, undefined, undefined, 'panel')
  assert.equal(old.saved().好感, 20)
})

test('setChatMessages: data and swipes_data replace a floor\'s variables through the same gate', async () => {
  const { adapter, saved } = adapterHarness()
  await assert.rejects(adapter.updateMessages('s', [{ message_id: 2, data: floor({ 好感: 10, 体力: '2/3', 资质: 0.5 }) }]), /整数/)
  await assert.rejects(adapter.updateMessages('s', [{ message_id: 2, swipes_data: [floor({ 好感: 10, 体力: '9/3', 资质: 1 })] }]), /体力/)
  assert.equal(saved().资质, 1)
})

test('plugins write as plugin: refused the rule-owned paths and checked against the limits', async () => {
  let row = { role: 'assistant', turn: 3, swipeId: 0, variables: [floor({ 好感: 10, 体力: '2/3', 资质: 1 })] }
  const writer = createPluginVariableWriter({
    readState: async () => ({ sessionId: 's', _storageRevision: 1, messages: [{ role: 'user' }, row] }),
    readSlice: async () => ({ chat: { id: 'chat', _storageRevision: 1, messages: [structuredClone(row)] } }),
    activity: () => null, generating: () => false, currentKey: async () => 'k',
    patch: async (_id, _revision, changes) => { row = { ...row, variables: changes[0].value }; return {} },
    gate: async () => gateOf(['/资质'])
  })
  const material = { sessionId: 's', index: 1, turn: 3, key: 'k' }
  await assert.rejects(writer(material, floor({ 好感: 10, 体力: '2/3', 资质: 5 })), /归规则管/)
  await writer(material, floor({ 好感: -4, 体力: '3/3', 资质: 1 }))
  assert.deepEqual(row.variables[0].stat_data, { 好感: 0, 体力: '3/3', 资质: 1 })
})

test('card update migration: meter joins current and cap into one value; the gate clamps it as migration and does not fail the update', () => {
  const defaults = { 资质保证: '0/9', $meta: { limits: { 资质保证: { meter: true, max: 9 } } } }
  const chat = { messages: [{ variables: [{ stat_data: { 当前资质保证: 3, 资质保证上限: 5 }, schema: { properties: { 当前资质保证: {}, 资质保证上限: {} } } }] }] }
  const plan = { id: 'qa-meter', operations: [{ op: 'meter', current: '/当前资质保证', cap: '/资质保证上限', path: '/资质保证' }] }
  assert.equal(migrateCardSnapshots(chat, defaults, [plan]), 1)
  assert.deepEqual(chat.messages[0].variables[0].stat_data, { 资质保证: '3/5' })
  assert.equal(chat.messages[0].variables[0].schema.properties.当前资质保证, undefined)

  const broken = { messages: [{ variables: [{ stat_data: { 当前资质保证: 3, 资质保证上限: 12 }, schema: {} }] }] }
  // The card's own steps leave a value outside its rule: the save keeps it rather than the update failing.
  assert.equal(migrateCardSnapshots(broken, defaults, [plan]), 1)
  assert.deepEqual(broken.messages[0].variables[0].stat_data, { 资质保证: '3/12' })
})

test('a rules card: its gate owns the rule paths, checks their relations and settles what reads a changed value', () => {
  const rules = { format: 'dsh-rules', version: 2, name: 'r', party: { path: '/特工', label: '特工', player: '玩家', initial: {} },
    state: { loose: { path: '/散逸端', label: '散逸端', min: 0, integer: true },
      storm: { path: '/风暴', label: '风暴', meter: true, cap: 'due', initial: '0/0' } },
    derived: { due: { path: '/应掷', label: '应掷', value: 'max(0, 3 - loose)' } },
    actions: { lose: { label: '散逸端', effects: [{ var: 'loose', add: '1' }] } } }
  const gate = cardWriteGate({ extensions: { 'dsh.rules': rules } })
  const before = { stat_data: { 散逸端: 0, 风暴: '2/3', 应掷: 3, 特工: { 玩家: {} } } }
  const write = statData => ({ stat_data: { ...structuredClone(before.stat_data), ...statData } })
  // A page script may not write a rule path; the panel may, and what reads it is worked out again and saved.
  assert.deepEqual(gate.check({ source: 'script', before, after: write({ 散逸端: 2 }) }).failures.map(row => [row.path, row.rule]), [['/stat_data/散逸端', 'owner'], ['/stat_data/风暴', 'relation']])
  const panel = gate.check({ source: 'panel', before, after: write({ 散逸端: 2 }) })
  assert.deepEqual(panel.failures, [])
  assert.deepEqual([panel.corrected.stat_data.应掷, panel.corrected.stat_data.风暴], [1, '1/1'])
  assert.equal(gate.check({ source: 'panel', before, after: write({ 散逸端: 1.5 }) }).failures[0].rule, 'range')
  assert.match(gate.describe(), /散逸端（\/stat_data\/散逸端）：整数/)
  assert.equal(cardWriteGate({}), null)

  // Rules that key the player by the game's user name build the gate of one game (its chat).
  const byName = { extensions: { 'dsh.rules': { ...rules, party: { ...rules.party, player: '{{user}}' } } } }
  assert.throws(() => cardWriteGate(byName), /cannot key the player/)
  assert.equal(cardWriteGate(byName, { macroState: { userName: '高坂月' } }).check({ source: 'panel', before, after: write({ 散逸端: 2 }) }).failures.length, 0)
})
