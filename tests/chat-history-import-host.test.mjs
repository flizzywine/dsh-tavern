import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Session } from './fixtures/dsh-session-host.mjs'
import { createPluginHost } from './fixtures/plugin-host.mjs'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { buildSillyTavernMigrationScript, sanitizeSillyTavernChatForDsh } from '../tavern-plugin/lib/domain/sillytavern-migration-helper.js'

async function importFixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'chat-import-host-'))
  const previousHome = process.env.DSH_HOME, previousFetch = globalThis.fetch
  let host
  t.after(async () => {
    await host?.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    globalThis.fetch = previousFetch
    await rm(home, { recursive: true, force: true })
  })
  process.env.DSH_HOME = home
  host = await createPluginHost({ config: { stage: false } })
  const sessions = host.services.get('sessions')
  sessions.flush = async () => {}
  const { card } = await host.rpc('importCard', { payload: { name: 'hero.json', text: '{"name":"旅人"}' } })
  return async (text, name) => {
    const session = Session.create('session-' + name)
    sessions.set(session.id, session)
    await host.rpc('importChatHistory', { cardPath: card.path, sessionId: session.id, operationId: 'import-' + name, text })
    const { chatId } = (await host.rpc('listSessions')).sessions.find(chat => chat.sessionId === session.id)
    return createChatJournalStore({ dataRoot: join(home, 'profile-data/tavern/data'), keepOpenMs: 0 }).read(chatId)
  }
}

test('宿主导入按字节裁剪的聊天后，同角色合并楼的新快照清除裁剪继承标记', async t => {
  const importChat = await importFixture(t)
  const { jsonl, truncatedCount } = sanitizeSillyTavernChatForDsh([
    { chat_metadata: {} },
    { is_user: false, mes: '开场', variables: [{ stat_data: { hp: 10 } }] },
    { is_user: false, mes: '受伤'.repeat(800), variables: [{ stat_data: { hp: 5 } }] },
    { is_user: true, mes: '查看药水' },
    { is_user: false, mes: '打开瓶子' },
    { is_user: false, mes: '喝下药水', variables: [{ stat_data: { hp: 7 } }] }
  ], { maxBytes: 1200 })
  assert.equal(truncatedCount, 1)
  const saved = await importChat(jsonl, 'merged')
  assert.equal(saved.messages.length, 3)
  const [, inherited, merged] = saved.messages
  assert.deepEqual(inherited.importSource.lines, [3])
  assert.equal(inherited.variables[0].stat_data.hp, 5)
  assert.equal(inherited.importSource.stateSourceLine, null)
  assert.equal(inherited.importSource.stateInherited, true)
  assert.equal(inherited.importSource.stateFromTruncatedHistory, true)
  assert.equal(merged.text, '打开瓶子\n\n喝下药水')
  assert.deepEqual(merged.importSource.lines, [4, 5])
  assert.equal(merged.variables[0].stat_data.hp, 7)
  assert.equal(merged.importSource.stateSourceLine, 5)
  assert.equal(merged.importSource.stateInherited, false)
  assert.equal(merged.importSource.stateFromTruncatedHistory, undefined)
})

test('直导与生成的迁移助手经宿主保存后保留编辑正文及末行状态', async t => {
  const importChat = await importFixture(t)
  const core = buildSillyTavernMigrationScript().content.split('  const BUTTON_NAME =')[0]
  const clean = new Function('return ' + core + 'return sanitizeSillyTavernChatForDsh; })()')()
  const toJsonl = rows => rows.map(row => JSON.stringify(row)).join('\n')
  const rows = [
    { chat_metadata: {} },
    { is_user: false, mes: '开场', variables: [{ stat_data: { hp: 10 }, schema: {} }] },
    { is_user: true, mes: '找药' },
    { is_user: false, mes: '已编辑正文', swipe_id: 1, swipes: ['未选回复', '旧缓存'], variables: [{ stat_data: { hp: 99 } }] },
    { is_user: false, mes: '喝药', variables: [{ stat_data: { hp: 7 }, schema: {}, display_data: { note: '保留' } }] },
    { is_user: true, mes: '起身' },
  ]
  const direct = await importChat(toJsonl(rows), 'direct')
  const helper = await importChat(clean(rows).jsonl, 'helper')
  const floors = game => game.messages.map(({ text, variables, importSource }) => [
    text, variables?.[0], importSource.lines, importSource.stateSourceLine, importSource.stateInherited,
  ])
  const hp10 = { stat_data: { hp: 10 }, schema: {} }
  const hp7 = { stat_data: { hp: 7 }, schema: {}, display_data: { note: '保留' } }
  assert.deepEqual(floors(direct), [
    ['开场', hp10, [2], 2, false],
    ['找药', hp10, [3], 2, true],
    ['已编辑正文\n\n喝药', hp7, [4, 5], 5, false],
    ['起身', hp7, [6], 5, true],
  ])
  assert.deepEqual(floors(helper), floors(direct))

  const invalid = [...rows, { is_user: false, mes: '保留无效候选的编辑文本', swipe_id: -1, variables: [{ stat_data: { hp: 100 } }] }]
  await assert.rejects(importChat(toJsonl(invalid), 'invalid-direct'), /候选回复编号无效/)
  const recovered = await importChat(clean(invalid).jsonl, 'recovered')
  assert.deepEqual(floors(recovered).at(-1), ['保留无效候选的编辑文本', hp7, [7], 5, true])
  assert.match(recovered.importHistory.warnings.join(' '), /候选编号无效/)
})
