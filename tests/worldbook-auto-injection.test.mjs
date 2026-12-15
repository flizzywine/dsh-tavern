import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { WORKING_SET_MAX_ENTRIES, WORKING_SET_TTL_ROUNDS } from '../tavern-plugin/lib/domain/worldbook-auto-injection.js'
import { completedCompactionEpoch } from '../tavern-plugin/lib/domain/session-events.js'
import { createWorldbookFiles } from '../tavern-plugin/lib/domain/worldbook-files.js'
import { recentWorldbookLookupTurns } from '../tavern-plugin/lib/domain/worldbook-title-hints.js'
import { projectChatBackedPlayMessages, checkCleanPlayRequestInvariants } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { promptSection } from '../tavern-plugin/lib/domain/prompt-section.js'

const entry = (ref, content, extra = {}) => ({
  ref, title: ref, content, primaryKeys: ['钟楼'], enabled: true, ...extra
})
const reply = (turn, extra) => ({ role: 'assistant', turn, text: '往前走。', ...extra })
const automatic = result => result.log.entries.filter(row => row.reason === 'keyword-bm25')

function fixture(entries, raw = {}) {
  const worldBook = { view: { entries, raw } }
  const chat = { sessionId: 'worldbook-hybrid', cardPath: 'cards/hybrid.json', messages: [] }
  const newProjector = () => createForegroundWorldbook({ bound: async () => worldBook,
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }), globalVariables: async () => ({}) })
  let project = newProjector()
  const run = async (turn, overrides = {}) => {
    const result = await project({ chat, card: {}, requestKey: String(turn), turn, userText: '在钟楼找青铜罗盘', ...overrides })
    assert.equal(result.error, null)
    chat.worldBookVirtualState = JSON.parse(JSON.stringify(result.virtualState))
    return result
  }
  return { chat, run, worldBook, restart: () => { project = newProjector() } }
}

test('关键词先过滤，BM25 再选前五；未注入与冷却中的原文都可以主动读取', async t => {
  const entries = [
    ...Array.from({ length: 6 }, (_, i) => entry('无关传闻' + i, '钟楼附近有人经过。', { order: 100 + i })),
    entry('罗盘用法', '钟楼的青铜罗盘指向地下密室。青铜罗盘需要先校准。', { order: 1 }),
    entry('未匹配', '钟楼的青铜罗盘有两根指针。', { primaryKeys: ['地窖'] }),
    entry('停用资料', '钟楼的青铜罗盘已经坏了。', { enabled: false }),
    entry('次关键词缺失', '钟楼里有青铜罗盘。', { selective: true, secondaryKeys: ['暗门'] }),
    entry('固定背景', '钟楼深夜关闭。', { constant: true })
  ]
  const { chat, run, worldBook } = fixture(entries)
  const first = await run(2)
  const selected = automatic(first)
  assert.equal(selected.length, 5)
  assert.equal(selected[0].ref, '罗盘用法', '正文相关度应排在作者顺序之前')
  assert.ok(selected[0].score > selected[1].score)
  assert.equal(first.staticPrefix, '钟楼深夜关闭。')
  assert.doesNotMatch(first.context, /未匹配|停用资料|次关键词缺失|固定背景/)
  assert.doesNotMatch(first.titleHints, /罗盘用法/)
  const overflow = entries.find(row => row.ref.startsWith('无关传闻') && !first.refs.includes(row.ref))
  assert.match(first.titleHints, new RegExp(overflow.ref))
  chat.messages.push(reply(2))
  const next = await run(4)
  assert.deepEqual(new Set(next.refs), new Set(entries.filter(row => row.ref.startsWith('无关传闻') && !first.refs.includes(row.ref)).map(row => row.ref)))

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'worldbook-hybrid-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const lookup = { scope: { session: { id: chat.sessionId } } }
  const tools = createWorldbookFiles({ directory, load: async () => ({ chat, worldBook }) })
  assert.equal((await tools.readByKeyword({ keyword: overflow.ref }, lookup)).text, overflow.content)
  assert.equal((await tools.readByKeyword({ keyword: '罗盘用法' }, lookup)).text, entries[6].content)
  assert.equal((await tools.readByKeyword({ keyword: '停用资料' }, lookup)).text, undefined)
})

test('工作集留存与冷却同步持续五个已完成剧情回合，跨重启，跳过占位、开场和原生回合编号空档', async () => {
  const f = fixture([entry('罗盘', '罗盘被锁在箱子里。')])
  f.chat.messages.push(reply(1, { greeting: true }))
  assert.deepEqual((await f.run(5)).refs, ['罗盘'])
  f.restart()
  assert.deepEqual((await f.run(6)).refs, ['罗盘'], '未完成的请求不消耗冷却')
  for (let i = 0; i < WORKING_SET_TTL_ROUNDS; i++) {
    const turn = 6 + 9 * i
    f.chat.messages.push(reply(turn), reply(turn + 1, { placeholder: true }))
    const res = await f.run(turn + 2)
    assert.deepEqual(res.refs, [], '注入后的第 ' + (i + 1) + ' 轮冷却不重复新选')
    assert.match(res.context, /罗盘被锁在箱子里。/, '注入后的第 ' + (i + 1) + ' 轮工作集内正文仍可见')
    assert.equal(res.log.counts.workingSet, 1)
  }
  f.chat.messages.push(reply(100))
  assert.deepEqual((await f.run(102)).refs, ['罗盘'], 'TTL 到期出队后冷却解除，可重新注入')
})

test('成功压缩并替换上下文后可重新注入；失败的压缩不能重置', async () => {
  const events = [{ type: 'turn/start', data: { turn: 2 } }]
  const session = { snapshotEvents: () => events }
  const f = fixture([entry('罗盘', '罗盘被锁在箱子里。')])
  const run = turn => f.run(turn, { worldbookEpoch: completedCompactionEpoch(session) })
  assert.deepEqual((await run(2)).refs, ['罗盘'])
  f.chat.messages.push(reply(2))
  events.push({ type: 'compaction/summary', data: { compactionId: 'failed' } },
    { type: 'compaction/end', data: { compactionId: 'failed', error: 'timeout' } },
    { type: 'turn/start', data: { turn: 3 } })
  assert.deepEqual((await run(3)).refs, [])
  f.chat.messages.push(reply(3))
  events.push({ type: 'compaction/summary', data: { compactionId: 'success' } },
    { type: 'user/message', surfaceOp: { op: 'replace' }, data: { source: { compactionId: 'success' } } },
    { type: 'compaction/end', data: { compactionId: 'success' } },
    { type: 'turn/start', data: { turn: 4 } })
  assert.deepEqual((await run(4)).refs, ['罗盘'])
  f.chat.messages.push(reply(4))
  assert.deepEqual((await run(5)).refs, [], '压缩后的新注入仍进入冷却')
})

test('正文超预算时留给主动检索；已编辑的原文不受旧版本冷却限制', async () => {
  const f = fixture([entry('超大', '钟楼的青铜罗盘。'.repeat(30)), entry('简短', '用来找门。')], { token_budget: 22 })
  const first = await f.run(2)
  assert.deepEqual(first.refs, ['简短'])
  assert.match(first.titleHints, /超大/)
  f.chat.messages.push(reply(2))
  f.worldBook.view.entries[1] = { ...f.worldBook.view.entries[1], content: '用来找路。' }
  assert.match((await f.run(3)).automaticContext, /用来找路/)
})

test('关键词扫描使用玩家本轮输入和上一条正文，不被准备阶段的占位消息挤占', async () => {
  const f = fixture([entry('钟楼', '钟楼的秘密。')], { scan_depth: 2 })
  f.chat.messages.push(reply(2, { text: '你到了钟楼。' }),
    { role: 'user', text: '往前', placeholder: true }, reply(3, { text: '', placeholder: true }))
  assert.deepEqual((await f.run(3, { userText: '往前' })).refs, ['钟楼'])
})

test('仅含 {{// ...}} 纯注释宏的条目归入静态通道并遵循十轮冷却，嵌套宏仍保持动态求值', async t => {
  const { classifyWorldbookEntry } = await import('../tavern-plugin/lib/domain/worldbook-entry-classification.js')
  const { withPluginWorldbookEntries } = await import('../tavern-plugin/lib/domain/plugin-worldbook.js')

  assert.equal(classifyWorldbookEntry({ content: '{{//关键词触发}}\n钟楼暗格藏着钥匙。', constant: false }).kind, 'static-skill')
  assert.equal(classifyWorldbookEntry({ content: '{{ // 常驻备注 }}\n钟楼宵禁。', constant: true }).kind, 'static-constant')
  assert.equal(classifyWorldbookEntry({ content: '{{// {{setvar::x::1}} }}\n带副作用嵌套宏', constant: false }).kind, 'dynamic-conditional')

  const baseBook = {
    view: {
      entries: [
        entry('常驻带注释', '{{//常驻备注}}\n钟楼每晚十点关闭。', { constant: true }),
        entry('空注释', '{{// 仅作者备注，无实际正文 }}')
      ],
      raw: {}
    }
  }
  const worldBook = withPluginWorldbookEntries(baseBook, [
    {
      owner: 'demo-plugin',
      source: 'bound',
      id: 'compass-lore',
      title: '青铜罗盘',
      content: '{{//关键词触发}}\n青铜罗盘嵌在石台中央。',
      keys: ['钟楼'],
      secondaryKeys: [],
      constant: false,
      force: false
    }
  ])
  const chat = { sessionId: 'comment-macro-cooldown', cardPath: 'cards/comment.json', messages: [] }
  const project = createForegroundWorldbook({
    bound: async () => worldBook,
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    globalVariables: async () => ({})
  })
  const run = async turn => {
    const res = await project({ chat, card: {}, requestKey: String(turn), turn, userText: '在钟楼查看石台' })
    assert.equal(res.error, null)
    chat.worldBookVirtualState = JSON.parse(JSON.stringify(res.virtualState))
    return res
  }

  const first = await run(1)
  assert.equal(first.staticPrefix, '钟楼每晚十点关闭。')
  assert.doesNotMatch(first.staticPrefix, /\{\{\/\//)
  assert.deepEqual(first.refs, ['plugin:demo-plugin/bound/compass-lore'])
  assert.equal(first.log.entries.find(row => row.ref === 'plugin:demo-plugin/bound/compass-lore')?.reason, 'keyword-bm25')
  assert.match(first.automaticContext, /青铜罗盘嵌在石台中央。/)
  assert.doesNotMatch(first.automaticContext, /\{\{\/\//)

  // 注入后连续 WORKING_SET_TTL_ROUNDS 个已完成回合：工作集留存正文、冷却不重复触发，TTL 结束后恢复新选。
  for (let turn = 1; turn <= WORKING_SET_TTL_ROUNDS; turn++) {
    chat.messages.push(reply(turn))
    const cooled = await run(turn + 1)
    assert.deepEqual(cooled.refs, [], `第 ${turn} 个冷却回合不应重复新选`)
    assert.match(cooled.context, /青铜罗盘嵌在石台中央。/, `第 ${turn} 个工作集留存回合正文仍应可见`)
    assert.equal(cooled.log.entries.find(row => row.ref === 'plugin:demo-plugin/bound/compass-lore')?.reason, 'working-set')
  }
  chat.messages.push(reply(WORKING_SET_TTL_ROUNDS + 1))
  const resumed = await run(WORKING_SET_TTL_ROUNDS + 2)
  assert.deepEqual(resumed.refs, ['plugin:demo-plugin/bound/compass-lore'])

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'worldbook-comment-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const tools = createWorldbookFiles({ directory, load: async () => ({ chat, worldBook }) })
  const lookup = { scope: { session: { id: chat.sessionId } } }
  const read = await tools.readByKeyword({ keyword: '青铜罗盘' }, lookup)
  assert.equal(read.text, '青铜罗盘嵌在石台中央。')
  assert.deepEqual(await tools.readByKeyword({ keyword: '空注释' }, lookup), { status: 'not_found' })
})

test('正文仅含身份宏的非常驻条目进入静态自动注入与静态资料目录，改名时刷新缓存且保留召回诊断', async t => {
  const { createPlayWorldBook } = await import('../tavern-plugin/lib/domain/play-world-book.js')
  const rawEntries = [
    entry('测试A-纯文字', '【测试A】这是一条纯文字资料。标记：A-青苹果。', { primaryKeys: ['苹果'], constant: false }),
    entry('测试B-仅身份宏', '【测试B】这是一条带身份宏的资料。标记：B-红苹果。持有者：{{user}}，记录者：{{char}}。', { primaryKeys: ['苹果'], constant: false }),
    entry('测试C-身份宏+时间宏', '【测试C】这是一条带身份宏与时间宏的资料。标记：C-黄苹果。持有者：{{user}}。当前时刻：{{time}}。', { primaryKeys: ['苹果'], constant: false }),
    entry('未命中条目', '【未命中】与香蕉有关的资料，持有者：{{user}}。', { primaryKeys: ['香蕉'], constant: false })
  ]
  const play = createPlayWorldBook({
    worldBooks: { bound: async () => ({ view: { displayName: 'WB复现书', entries: rawEntries, raw: {} } }) },
    poolEntries: async () => []
  }).playWorldBook
  const card = { name: 'WB最小复现' }
  const chat = { sessionId: 'issue-1910', cardPath: 'cards/wb-repro.json', messages: [], macroState: { userName: '梅兰' } }

  // 未命中任何关键词前，测试B 和未命中条目都已作为静态资料可读，无需等首次触发渲染。
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'worldbook-identity-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const lookup = { scope: { session: { id: chat.sessionId } } }
  const tools = createWorldbookFiles({
    directory,
    load: async () => ({ chat, worldBook: await play(chat, card) })
  })
  const beforeList = await tools.listFiles({}, lookup)
  assert.equal(beforeList.files.find(file => file.title === '测试B-仅身份宏')?.category, '静态资料')
  assert.equal(beforeList.files.find(file => file.title === '未命中条目')?.category, '静态资料')
  assert.match((await tools.readByKeyword({ keyword: '测试B-仅身份宏' }, lookup)).text, /持有者：梅兰，记录者：WB最小复现/)

  // 触发关键词「苹果」：测试A、测试B、测试C 三条全部送达上下文。
  const project = createForegroundWorldbook({
    bound: async (_cardPath, currentCard, currentChat) => play(currentChat, currentCard),
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    globalVariables: async () => ({})
  })
  const first = await project({ chat, card, requestKey: 'turn-2', turn: 2, userText: '桌上那个苹果是谁的？' })
  assert.equal(first.error, null)
  chat.worldBookVirtualState = JSON.parse(JSON.stringify(first.virtualState))
  assert.match(first.context, /A-青苹果/)
  assert.match(first.context, /B-红苹果。持有者：梅兰，记录者：WB最小复现/)
  assert.match(first.context, /C-黄苹果。持有者：梅兰/)
  assert.deepEqual(new Set(first.log.outputs.map(output => output.ref)), new Set(['测试A-纯文字', '测试B-仅身份宏', '测试C-身份宏+时间宏']))
  assert.equal(first.log.entries.find(row => row.ref === '测试A-纯文字')?.reason, 'keyword-bm25')
  assert.equal(first.log.entries.find(row => row.ref === '测试B-仅身份宏')?.reason, 'keyword-bm25')
  assert.equal(first.log.entries.find(row => row.ref === '测试C-身份宏+时间宏')?.reason, 'dynamic-conditional')
  assert.ok(first.log.diagnostics.some(item => item.ref === '测试B-仅身份宏' && item.reason === 'selected'))
  assert.ok(first.log.diagnostics.some(item => item.ref === '未命中条目' && item.reason === 'keywords'))
  assert.ok(first.log.scanSources.length > 0)
  assert.deepEqual(first.activation.diagnostics, first.log.diagnostics)

  // 同名情况下，测试B 在下一轮留在工作集内（可见但冷却不重复新选）；改名后版本刷新，旧工作集失效并重新作为新命中注入。
  chat.messages.push(reply(2))
  const cooled = await project({ chat, card, requestKey: 'turn-3', turn: 3, userText: '桌上那个苹果是谁的？' })
  assert.ok(!cooled.refs.includes('测试B-仅身份宏'))
  assert.match(cooled.automaticContext, /B-红苹果。持有者：梅兰，记录者：WB最小复现/)
  assert.equal(cooled.log.entries.find(row => row.ref === '测试B-仅身份宏')?.reason, 'working-set')

  chat.macroState.userName = '林青'
  card.name = '新角色'
  const afterList = await tools.listFiles({}, lookup)
  assert.notEqual(afterList.version, beforeList.version, '改名后静态目录版本摘要必须变化')
  assert.match((await tools.readByKeyword({ keyword: '测试B-仅身份宏' }, lookup)).text, /持有者：林青，记录者：新角色/)
  const renamedTurn = await project({ chat, card, requestKey: 'turn-4', turn: 4, userText: '桌上那个苹果是谁的？' })
  assert.ok(renamedTurn.refs.includes('测试B-仅身份宏'))
  assert.match(renamedTurn.automaticContext, /B-红苹果。持有者：林青，记录者：新角色/)
})

test('回归 #1973：T 轮自动注入在 T+1 经 chat-request-projection 保持尾部可见且历史前缀纯净，LRU 淘汰后立即解除冷却', async () => {
  const entries = Array.from({ length: 10 }, (_, i) =>
    entry('条目' + i, `设定正文-${i}-钟楼细节。`, { primaryKeys: [i < 5 ? '第一批' : '第二批'], order: 100 - i })
  )
  const f = fixture(entries)

  // Turn 2: 命中前 5 条（第一批）
  const t2 = await f.run(2, { userText: '触发第一批' })
  assert.equal(t2.refs.length, 5)
  f.chat.messages.push(
    { role: 'user', text: '触发第一批', messageUid: 'u2' },
    { role: 'assistant', turn: 2, text: '第一批剧情完成。', messageUid: 'a2' }
  )

  // Turn 3: 未触发新关键词，前 5 条留在工作集内，经 projectChatBackedPlayMessages 投影到尾部 <lorebook_activated>
  const t3 = await f.run(3, { userText: '继续前进' })
  assert.deepEqual(t3.refs, [])
  assert.equal(t3.log.counts.workingSet, 5)
  for (let i = 0; i < 5; i++) assert.match(t3.context, new RegExp(`设定正文-${i}-钟楼细节`))

  const frameT3 = {
    kind: 'foreground',
    frameId: 'frame-3',
    turn: 3,
    operationId: 'op-3',
    contributions: [{ slot: 'activeWorldbook', text: promptSection('lorebook_activated', t3.context) }],
    source: { regenerationMaterials: { worldbookEntries: [] } }
  }
  const projectedT3 = projectChatBackedPlayMessages({
    messages: [{ id: 'input-3', role: 'user', content: [{ type: 'text', text: '继续前进' }], source: { kind: 'user', turnInput: true } }],
    chat: f.chat,
    session: null,
    frame: frameT3,
    staged: {},
    turn: 3,
    rawUserText: '继续前进'
  })
  assert.equal(checkCleanPlayRequestInvariants(projectedT3).ok, true, '历史前缀不得含瞬态 worldbook-snapshot')
  const tailWorldbook = projectedT3.find(m => m.source?.form === 'worldbook-snapshot')
  assert.ok(tailWorldbook, 'T+1 尾部应包含自包含 <lorebook_activated>')
  assert.match(tailWorldbook.content[0].text, /设定正文-0-钟楼细节/)

  // Turn 4: 命中后 5 条（第二批），5 新 + 5 旧 > WORKING_SET_MAX_ENTRIES(8)，最旧 2 条被 LRU 淘汰
  f.chat.messages.push(
    { role: 'user', text: '继续前进', messageUid: 'u3' },
    { role: 'assistant', turn: 3, text: '进入第二批场景。', messageUid: 'a3' }
  )
  const t4 = await f.run(4, { userText: '触发第二批' })
  assert.equal(t4.refs.length, 5)
  assert.equal(t4.log.counts.workingSet, WORKING_SET_MAX_ENTRIES - 5)
  const survivingBatch1 = t4.log.entries.filter(row => row.reason === 'working-set').map(row => row.ref)
  const evictedBatch1 = t2.refs.filter(ref => !survivingBatch1.includes(ref))
  assert.equal(evictedBatch1.length, 2, '超出容量上限的 2 条旧条目应被 LRU 淘汰')
  for (const ref of evictedBatch1) assert.equal(f.chat.worldBookVirtualState.automatic.entries[ref], undefined)

  // Turn 5: 被淘汰的 2 条冷却立即解除，重新命中第一批时可直接再次入选
  f.chat.messages.push(
    { role: 'user', text: '触发第二批', messageUid: 'u4' },
    { role: 'assistant', turn: 4, text: '第二批剧情完成。', messageUid: 'a4' }
  )
  const t5 = await f.run(5, { userText: '再次提及第一批' })
  assert.deepEqual(new Set(t5.refs), new Set(evictedBatch1), '被 LRU 淘汰的条目应立即解除冷却并重新注入')
})

test('回归 #1973：query_lorebook 读出的条目进入工作集跨轮可见并对齐标题提示；停用/切通道/回退不留幽灵', async t => {
  const entries = [
    entry('古籍', '古籍记载了密道机关。', { primaryKeys: ['密道'] }),
    entry('巨卷', '超长卷宗内容。'.repeat(120), { primaryKeys: ['卷宗'] }),
    entry('常驻设定', '世界终年下雪。', { constant: true })
  ]
  const f = fixture(entries, { token_budget: 80 })
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'worldbook-working-set-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const agent = { session: { id: f.chat.sessionId } }
  const lookup = { scope: agent }
  const files = createWorldbookFiles({ directory, load: async () => ({ chat: f.chat, worldBook: f.worldBook }) })
  await files.refresh(agent)
  const readBook = await files.readByKeyword({ keyword: '古籍' }, lookup)
  const readHuge = await files.readByKeyword({ keyword: '巨卷' }, lookup)

  // 模拟 Turn 2 通过 query_lorebook 读取了「古籍」（预算内）与「巨卷」（超预算）
  const events = [
    {
      type: 'assistant/message',
      data: {
        turn: 2,
        message: {
          role: 'assistant',
          source: { kind: 'model' },
          content: [
            { type: 'tool-call', id: 'c1', name: 'query_lorebook', arguments: JSON.stringify({ action: 'read', query: '古籍' }) },
            { type: 'tool-call', id: 'c2', name: 'query_lorebook', arguments: JSON.stringify({ action: 'read', query: '巨卷' }) }
          ]
        }
      }
    },
    {
      type: 'tool/result',
      data: {
        turn: 2,
        meta: { worldbookRead: { id: readBook.id, title: readBook.title } },
        message: { role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: readBook.text }] }
      }
    },
    {
      type: 'tool/result',
      data: {
        turn: 2,
        meta: { worldbookRead: { id: readHuge.id, title: readHuge.title } },
        message: { role: 'tool', toolCallId: 'c2', isError: false, content: [{ type: 'text', text: readHuge.text }] }
      }
    }
  ]
  const session = { surface: { nodes: [0, 1, 2] }, eventAt: idx => events[idx] }
  f.chat.messages.push(reply(2))
  const lookupTurns = recentWorldbookLookupTurns(session, f.chat.messages, { chat: f.chat, maxRounds: WORKING_SET_TTL_ROUNDS })
  const recentLookupTurns = files.lookupTurnsFor(agent, lookupTurns)

  // Turn 3: 「古籍」进入工作集且正文可见、不重复出现在标题提示；「巨卷」因超预算未能进工作集，仍保留标题提示
  const t3 = await f.run(3, { userText: '查看密道与卷宗', recentlyReadRefs: Object.keys(recentLookupTurns), recentLookupTurns })
  assert.match(t3.context, /古籍记载了密道机关/)
  assert.equal(t3.log.entries.find(row => row.ref === '古籍')?.reason, 'working-set-lookup')
  assert.doesNotMatch(t3.titleHints, /古籍/)
  assert.match(t3.titleHints, /巨卷/, '未能进入工作集的超预算条目不得被盲目隐藏标题提示')

  // 停用「古籍」后立即从工作集剔除
  f.worldBook.view.entries[0] = { ...f.worldBook.view.entries[0], enabled: false }
  f.chat.messages.push(reply(3))
  const t4Disabled = await f.run(4, { userText: '继续', recentlyReadRefs: Object.keys(recentLookupTurns), recentLookupTurns })
  assert.doesNotMatch(t4Disabled.context, /古籍记载了密道机关/)

  // 恢复启用但模拟回退到 Turn 2（历史中移除 turn 2 & turn 3 回复），工作集不得保留未来/已回退轮次的幽灵
  f.worldBook.view.entries[0] = { ...f.worldBook.view.entries[0], enabled: true }
  f.chat.worldBookVirtualState = {
    scope: f.chat.worldBookVirtualState.scope,
    entries: {},
    automatic: { epoch: '', entries: { 古籍: { turn: 5, version: f.chat.worldBookVirtualState.automatic.entries?.古籍?.version || 'x', source: 'auto', rank: 0 } } }
  }
  f.chat.messages = []
  const rolledBack = await f.run(2, { userText: '无关对话' })
  assert.equal(rolledBack.context, '', '回退后未来轮次记录不得残留为工作集幽灵')
})
