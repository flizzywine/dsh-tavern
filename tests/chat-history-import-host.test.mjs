import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Session } from './fixtures/dsh-session-host.mjs'
import { createPluginHost } from './fixtures/plugin-host.mjs'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { sanitizeSillyTavernChatForDsh } from '../tavern-plugin/lib/domain/sillytavern-migration-helper.js'

test('宿主导入按字节裁剪的聊天后，同角色合并楼的新快照清除裁剪继承标记', async t => {
  const home = await mkdtemp(join(tmpdir(), 'chat-import-merged-'))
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
  const session = Session.create('session-merged')
  const sessions = host.services.get('sessions')
  sessions.set(session.id, session)
  sessions.flush = async () => {}
  const { card } = await host.rpc('importCard', { payload: { name: 'hero.json', text: '{"name":"旅人"}' } })
  const { jsonl, truncatedCount } = sanitizeSillyTavernChatForDsh([
    { chat_metadata: {} },
    { is_user: false, mes: '开场', variables: [{ stat_data: { hp: 10 } }] },
    { is_user: false, mes: '受伤'.repeat(800), variables: [{ stat_data: { hp: 5 } }] },
    { is_user: true, mes: '查看药水' },
    { is_user: false, mes: '打开瓶子' },
    { is_user: false, mes: '喝下药水', variables: [{ stat_data: { hp: 7 } }] }
  ], { maxBytes: 1200 })
  assert.equal(truncatedCount, 1)
  await host.rpc('importChatHistory', {
    cardPath: card.path, sessionId: session.id, operationId: 'import-merged', text: jsonl
  })
  const { chatId } = (await host.rpc('listSessions')).sessions.find(chat => chat.sessionId === session.id)
  const disk = createChatJournalStore({ dataRoot: join(home, 'profile-data/tavern/data'), keepOpenMs: 0 })
  const saved = await disk.read(chatId)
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
