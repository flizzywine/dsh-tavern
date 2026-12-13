import test from 'node:test'
import assert from 'node:assert/strict'
import { registerWorldbookTools } from '../tavern-plugin/lib/tools/worldbook.js'

function setup(bound = null, { chat, card, binding = bound } = {}) {
  const registered = new Map(), calls = []
  registerWorldbookTools({
    chatForSession: async () => ({ mode: 'card', cardPath: 'cards/甲.json', ...chat }),
    checkCard: async (_chat, path) => { calls.push({ checked: path }); return { valid: true, errors: [], warnings: [{ path: '/data', message: '提醒' }] } },
    readChatCard: async () => card,
    str: value => value == null ? '' : String(value),
    tools: { register: tool => registered.set(tool.name, tool) },
    worldBooks: {
      bound: async () => bound,
      binding: async () => binding,
      update: async (source, request) => { calls.push({ source, request }); return { view: { displayName: '甲', entryCount: 1 } } }
    }
  })
  const exec = { agent: { session: { id: 's1' } } }
  return { run: args => registered.get('tavern_lorebook').execute({ action: 'update', ...args }, exec), calls, tool: registered.get('tavern_lorebook') }
}

const standalone = { kind: 'standalone', path: 'worldbooks/乙.json' }
const otherCard = { kind: 'card', cardPath: 'cards/丙.json' }
const view = { displayName: '绑定书', entries: [{ ref: 'entry:0', comment: '城门' }] }
const edit = { operations: [{ op: 'update', ref: 'entry:0', patch: { content: '新' } }] }

test('省略路径时修改读取到的绑定书，并且只校验实际写入的卡', async () => {
  for (const source of [standalone, otherCard]) {
    const { run, calls } = setup({ source, view })
    assert.match((await run({ action: 'read' })).text, /\[entry:0\] 城门/)
    await run(edit)
    assert.deepEqual(calls[0].source, source)
    assert.equal(calls[1]?.checked, source.cardPath)
  }
})

test('合并书与会话快照不能按合并编号写回主书，指定源路径仍可编辑', async () => {
  for (const record of [
    { source: standalone, view, mergedSources: [{ source: standalone }, { source: otherCard }] },
    { source: standalone, view, localChatId: 'session' }
  ]) {
    const { run, calls } = setup(record)
    await assert.rejects(run(edit), /path/)
    assert.equal(calls.length, 0)
    await run({ ...edit, path: otherCard.cardPath })
    assert.deepEqual(calls[0].source, otherCard)
  }
})

test('无绑定时允许新建内置书，但不能用缺省路径修改未绑定的条目', async () => {
  const { run, calls } = setup()
  await assert.rejects(run(edit), /path/)
  await run({ operations: [{ op: 'add', entry: { comment: '第一条' } }] })
  assert.deepEqual(calls[0].source, { kind: 'card', cardPath: 'cards/甲.json' })
})

test('缺省新增不能写入仅全局生效的书、已解绑的内置书或空快照', async () => {
  for (const { run, calls } of [
    setup({ source: standalone, view }, { binding: { kind: 'none', source: null } }),
    setup(null, { card: { character_book: { entries: [{}] } } }),
    setup(null, { chat: { openingWorldbookSnapshot: { version: 1, document: null } } })
  ]) {
    await assert.rejects(run({ operations: [{ op: 'add', entry: { comment: '新增' } }] }), /path/)
    assert.equal(calls.length, 0)
  }
})

test('修改人物卡内置世界书时结果附带整卡校验，独立世界书不做人物卡校验', async () => {
  const { run, calls, tool } = setup({ source: { kind: 'card', cardPath: 'cards/甲.json' }, view })
  const inCard = await run({ operations: [{ op: 'update', ref: 'entry:0', patch: { content: '新' } }] })
  assert.equal(calls[1].checked, 'cards/甲.json')
  assert.equal(inCard.validation.valid, true)
  assert.match(tool.output.render({}, inCard)[0].text, /格式校验：通过，1 个提醒\n- 提醒 \/data：提醒/)
  const standalone = await run({ path: 'worldbooks/乙.json', operations: [{ op: 'update', ref: 'entry:0', patch: { content: '新' } }] })
  assert.equal(standalone.validation, undefined)
  assert.equal(calls.length, 3)
})
