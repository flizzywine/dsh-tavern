import test from 'node:test'
import assert from 'node:assert/strict'
import { parseChatHistory, parseSillyTavernDate, CHAT_IMPORT_MAX_BYTES } from '../tavern-plugin/lib/domain/chat-history-import.js'
const encode = (...messages) => [JSON.stringify({ chat_metadata: {} }), ...messages.map(m => JSON.stringify(m))].join('\n')
const state = n => ({ stat_data: { world: { day: n } }, schema: '{}' })

test('format failures have line numbers and do not select a different variable slot', () => {
  assert.throws(() => parseChatHistory('{}\n'), /头部/)
  assert.throws(() => parseChatHistory('{"chat_metadata":{}}\nBAD'), /第 2 行/)
  assert.throws(() => parseChatHistory(encode({ is_user: false, mes: 'x', swipe_id: -1 })), /编号/)
  const parsed = parseChatHistory(encode({ is_user: false, mes: 'x', swipe_id: 1, variables: [state(8)] }))
  assert.equal(parsed.hasMvu, false)
  assert.throws(() => parseChatHistory('x'.repeat(CHAT_IMPORT_MAX_BYTES + 1)), /24 MiB/)
})

test('越界候选和缺失候选回退后，正文、来源和 MVU 使用同一编号', () => {
  const parsed = parseChatHistory(encode(
    { is_user: true, mes: '开始', variables: [state(8)] },
    { is_user: false, mes: '', swipe_id: 5, swipes: ['甲', '乙'], variables: [state(1), state(2)] },
    { is_user: true, mes: '编辑后的输入', swipe_id: 5, swipes: ['丙', '丁'], variables: { 1: state(3), 5: state(99) } },
    { is_user: false, mes: '', swipe_id: 1, swipes: ['戊', null], variables: [state(4), state(5)] },
    { is_user: true, mes: '无候选正文', swipe_id: 1, swipes: [], variables: [state(6), state(7)] }
  ))
  assert.deepEqual(parsed.messages.map(m => [m.text, m.sourceSwipe, m.variables.stat_data.world.day, m.stateSourceLine]), [
    ['开始', 0, 8, 2], ['乙', 1, 2, 3], ['编辑后的输入', 1, 3, 4], ['戊', 0, 4, 5], ['无候选正文', 1, 7, 6]
  ])
})

test('raw ST jsonl import sanitizes narrator/attachments/empty swipes, object variables, rename and ST dates', () => {
  const header = {
    user_name: '旅行者',
    character_name: '星野',
    chat_metadata: {},
  }
  const rows = [
    header,
    { is_system: true, is_user: false, mes: '系统提示' },
    { is_user: false, extra: { type: 'narrator' }, mes: '旁白段落' },
    { is_user: false, name: '星野', mes: '', swipes: ['从 swipe 恢复', '备选'], swipe_id: null, send_date: 'November 9, 2026 12:00pm', variables: { 0: state(3) } },
    { is_user: true, mes: '带着附件和工具记录', swipes: [], swipe_id: 0, extra: { media: ['a.png'], tool_invocations: [{ id: 1 }] }, send_date: '2026-11-09@12h05m30s' },
    { name: '星野（礼服）', mes: '换装后的台词', swipe_id: 5, swipes: ['换装候选0', '换装候选1'], variables: state(5), send_date: 1762689600 },
    { is_user: false, mes: '   ', swipes: [] },
    { is_user: false, mes: '含无效变量槽位', variables: ['not-mvu'] },
  ]
  const parsed = parseChatHistory('\uFEFF' + rows.map(r => JSON.stringify(r)).join('\n'))
  assert.equal(parsed.userName, '旅行者')
  assert.equal(parsed.hasMvu, true)
  assert.equal(parsed.messages.length, 4)
  assert.equal(parsed.messages[0].text, '从 swipe 恢复')
  assert.equal(parsed.messages[0].variables.stat_data.world.day, 3)
  assert.equal(parsed.messages[1].text, '带着附件和工具记录')
  assert.equal(parsed.messages[2].text, '换装后的台词')
  assert.equal(parsed.messages[2].sourceSwipe, 1)
  assert.ok(parsed.warnings.some(w => w.includes('候选回复编号 5') && w.includes('编号 1')))
  assert.equal(parsed.messages[2].variables.stat_data.world.day, 5)
  assert.equal(parsed.messages[3].variables.stat_data.world.day, 5)
  assert.ok(parsed.warnings.some(w => /系统提示或旁白/.test(w)))
  assert.ok(parsed.warnings.some(w => /空消息/.test(w)))
  assert.ok(parsed.warnings.some(w => /附件或工具/.test(w)))
  assert.ok(parsed.warnings.some(w => /非 MVU/.test(w)))
  assert.ok(parsed.warnings.some(w => /多个角色名称/.test(w)))

  // True group chat still rejected
  assert.throws(() => parseChatHistory([
    JSON.stringify({ chat_metadata: { is_group: true } }),
    JSON.stringify({ is_user: false, mes: 'hi' }),
  ].join('\n')), /群聊/)
  assert.throws(() => parseChatHistory([
    JSON.stringify({ chat_metadata: {} }),
    JSON.stringify({ is_user: false, original_avatar: 'a.png', mes: 'hi' }),
    JSON.stringify({ is_user: false, original_avatar: 'b.png', mes: 'hello' }),
  ].join('\n')), /群聊/)

  // Header chat_metadata.variables fallback
  const metaMvu = parseChatHistory([
    JSON.stringify({ chat_metadata: { variables: state(9) } }),
    JSON.stringify({ is_user: false, mes: 'opening' }),
  ].join('\n'))
  assert.equal(metaMvu.hasMvu, true)
  assert.equal(metaMvu.messages[0].variables.stat_data.world.day, 9)

  // parseSillyTavernDate coverage
  assert.equal(parseSillyTavernDate('November 9, 2026 12:00pm'), Date.parse('November 9, 2026 12:00 pm'))
  assert.equal(parseSillyTavernDate('2026-11-09@12h00m05s'), Date.parse('2026-11-09T12:00:05'))
  assert.equal(parseSillyTavernDate('2025-1-5 @1h2m3s'), Date.parse('2025-01-05T01:02:03'))
  assert.equal(parseSillyTavernDate(1762689600), 1762689600 * 1000)
  assert.equal(parseSillyTavernDate(1762689600123), 1762689600123)
  assert.equal(parseSillyTavernDate('not-a-date'), null)
})
