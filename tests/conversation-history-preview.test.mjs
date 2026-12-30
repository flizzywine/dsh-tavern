import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './helpers/temp-directory.mjs'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createTavernConversationRegistry, extractChatPreview } from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'
import { projectSessionMessage } from '../tavern-plugin/lib/domain/chat-session-state.js'
import { projectStoryTranscript } from '../tavern-plugin/lib/domain/story-transcript.js'

const cardList = readFileSync(new URL('../tavern-plugin/src/client/features/card-list.js', import.meta.url), 'utf8')
const sidebar = readFileSync(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
const css = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

function memoryStore(seed = {}) {
  let links = structuredClone(seed.links || {})
  let index = structuredClone(seed.index || { chats: [] })
  const chats = new Map(Object.entries(structuredClone(seed.chats || {})))
  const counts = { chatReads: 0, sliceReads: 0 }
  const adapter = {
    async readLinks() { return structuredClone(links) },
    async updateLinks(updater) { const next = await updater(structuredClone(links)); if (next !== undefined) links = structuredClone(next) },
    async readIndex() { return structuredClone(index) },
    async updateIndex(updater) { const next = await updater(await this.readIndex()); if (next !== undefined) index = structuredClone(next); return next },
    async readChat(id) {
      counts.chatReads += 1
      return chats.has(id) ? structuredClone(chats.get(id)) : undefined
    },
    async readChatSlice(id, indices = [], fields) {
      counts.sliceReads += 1
      const chat = chats.get(id)
      if (!chat) return null
      const rows = Array.isArray(chat.messages) ? chat.messages : []
      if (indices.some(index => index >= rows.length)) return undefined
      const head = {}
      for (const field of fields || []) if (Object.hasOwn(chat, field)) head[field] = structuredClone(chat[field])
      return { chat: { ...head, messages: indices.map(index => structuredClone(rows[index])) }, messageCount: rows.length }
    },
    async readRecentSummaries(id, count) {
      const chat = chats.get(id)
      if (!chat) return null
      const from = Math.max(0, chat.messages.length - count)
      return { from, revision: chat._storageRevision, messageCount: chat.messages.length,
        messages: chat.messages.slice(from).map(projectSessionMessage) }
    },
    async writeChat(chat) { chats.set(chat.id, structuredClone(chat)) },
    async removeChat(id) { chats.delete(id) }
  }
  return { adapter, counts, snapshot: () => ({ links: structuredClone(links), index: structuredClone(index), chats: Object.fromEntries(chats) }) }
}

function importChat(overrides = {}) {
  return {
    id: 'chat-import-1', cardPath: 'cards/storyteller.json', cardName: 'Storyteller', mode: 'story', requestMode: 'sillytavern',
    createdAt: 1000, updatedAt: 1000,
    messages: [
      // 开场白里带状态栏与 initvar，预览必须只留正文。
      { role: 'assistant', greeting: true, turn: 1, text: '<style>.x{}</style>\n<initvar>{"hp":10}</initvar>\n\n雨声落在窗外，旅店的门被推开。' },
      { role: 'user', text: '我推门走进旅店。\n把湿透的外套挂在门口。' },
      { role: 'assistant', turn: 2, text: '<StatusPlaceHolderImpl/>\n老板抬起头，把一杯热汤推过来。\n第二段正文。' }
    ],
    ...overrides
  }
}

test('预览提取：跳过开场白，清理最近一轮的正文并记下轮数', () => {
  const preview = extractChatPreview(importChat())
  assert.equal(preview.turnCount, 1)
  assert.equal(preview.messageCount, 3)
  assert.match(preview.userText, /我推门走进旅店/)
  assert.match(preview.replyText, /老板抬起头/)
  assert.doesNotMatch(preview.replyText, /StatusPlaceHolderImpl|style|<initvar>/)
  // 已经聊过的存档显示最近一轮。
  assert.equal(preview.openingText, '')
})

test('预览提取：一条没聊过的存档标成仅开场，保留开场白前几行', () => {
  const preview = extractChatPreview({ id: 'chat-blank', messages: [{ role: 'assistant', greeting: true, turn: 1, text: '雨声落在窗外。\n\n远处传来马蹄声。' }] })
  assert.equal(preview.turnCount, 0)
  assert.equal(preview.messageCount, 1)
  assert.equal(preview.userText, '')
  assert.match(preview.openingText, /雨声落在窗外/)
  assert.match(preview.openingText, /远处传来马蹄声/)
})

test('预览提取：多轮存档按 turn 记轮数，助手多段回复不重复计数', () => {
  const messages = [{ role: 'assistant', greeting: true, turn: 1, text: '开场。' }]
  for (let turn = 2; turn <= 9; turn++) {
    messages.push({ role: 'user', text: '玩家第 ' + (turn - 1) + ' 轮' })
    messages.push({ role: 'assistant', turn, text: '角色第 ' + (turn - 1) + ' 轮' })
    messages.push({ role: 'assistant', turn, text: '角色续写，同一轮。' })
  }
  const preview = extractChatPreview({ id: 'chat-long', messages })
  assert.equal(preview.turnCount, 8)
  assert.equal(preview.userText, '玩家第 8 轮')
  assert.equal(preview.replyText, '角色续写，同一轮。')
  assert.equal(preview.openingText, '')
})

test('等待回复时保留最后一楼已保存的正文，并标记末轮为玩家输入', () => {
  const chat = importChat()
  chat.messages.push({ role: 'user', text: '我起身走出旅店。' }, { role: 'assistant', turn: 3, placeholder: true, text: '' })
  const preview = extractChatPreview(chat)
  assert.equal(preview.lastRole, 'user')
  assert.equal(preview.userText, '我起身走出旅店。')
  assert.match(preview.replyText, /老板抬起头/)
  assert.equal(preview.floorNo, 2)
  assert.equal(preview.openingText, '')
})

test('连续两楼正文时选最后一楼', () => {
  const chat = importChat()
  chat.messages.push({ role: 'assistant', turn: 3, text: '第二天清晨，雨停了。' })
  const preview = extractChatPreview(chat)
  assert.equal(preview.floorNo, 3)
  assert.equal(preview.replyText, '第二天清晨，雨停了。')
})

test('预览提取：只有头部投影或空历史时不清空已记住的预览', () => {
  const existing = { turnCount: 3, messageCount: 7, userText: '玩家', replyText: '角色', openingText: '' }
  assert.deepEqual(extractChatPreview({ id: 'chat-1', messages: [] }, existing), existing)
  assert.deepEqual(extractChatPreview({ id: 'chat-1', messages: [] }, existing, { metadataOnly: true }), existing)
})

test('索引同步写入 preview，列表只读索引不读存档', async () => {
  const store = memoryStore({ links: { link: 'seed' } })
  store.adapter.readLinks = async () => ({ session: 'chat-import-1' })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  const chat = importChat()
  await registry.sync(chat)
  const rows = await registry.list()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].preview.turnCount, 1)
  assert.match(rows[0].preview.userText, /我推门走进旅店/)
  assert.equal(store.counts.chatReads, 0)
})

test('旧索引缺 preview 时按需回填，写回后第二次不再读存档', async () => {
  const chat = importChat()
  const store = memoryStore({
    links: { session: 'chat-import-1' },
    index: { chats: [{ id: 'chat-import-1', cardPath: chat.cardPath, cardName: chat.cardName, title: '', mode: 'story', requestMode: 'sillytavern', createdAt: 1000, updatedAt: 1000, lastOpenedAt: 1000 }] },
    chats: { 'chat-import-1': chat }
  })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  const first = await registry.backfillPreviews(['chat-import-1'])
  assert.equal(first.previews['chat-import-1'].turnCount, 1)
  assert.equal(first.remaining, 0)
  // 直接读取会话片段。
  assert.equal(store.counts.chatReads, 0)
  assert.ok(store.counts.sliceReads > 0)
  assert.equal(store.snapshot().index.chats[0].preview.turnCount, 1)
  const sliceReads = store.counts.sliceReads
  const second = await registry.backfillPreviews(['chat-import-1'])
  assert.deepEqual(second.previews, {})
  assert.equal(store.counts.sliceReads, sliceReads)
})

test('236 轮的旧存档从首轮预览升级到末轮，只读取小片段', async () => {
  const messages = [{ role: 'assistant', greeting: true, turn: 1, text: '开场白。' }]
  for (let turn = 2; turn <= 237; turn++) {
    messages.push({ role: 'user', text: '第 ' + (turn - 1) + ' 轮玩家输入' })
    messages.push({ role: 'assistant', turn, text: '第 ' + (turn - 1) + ' 轮正文' })
  }
  const chat = importChat({ messages })
  assert.equal(chat.messages.length, 473)
  const store = memoryStore({
    links: { session: 'chat-import-1' },
    index: { chats: [{ id: 'chat-import-1', cardPath: chat.cardPath, cardName: chat.cardName, title: 'Storyteller - Storyteller - 2026-11-09 21-34', mode: 'story', createdAt: 1000, updatedAt: 1000, lastOpenedAt: 1000,
      preview: { latest: true, turnCount: 236, messageCount: 473, userText: '第 1 轮玩家输入', replyText: '第 1 轮正文', openingText: '' } }] },
    chats: { 'chat-import-1': chat }
  })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  const result = await registry.backfillPreviews(['chat-import-1'])
  const preview = result.previews['chat-import-1']
  assert.equal(preview.turnCount, 236)
  assert.equal(preview.floorNo, 237)
  assert.equal(preview.messageCount, 473)
  assert.equal(preview.userText, '第 236 轮玩家输入')
  assert.equal(preview.replyText, '第 236 轮正文')
  assert.equal(preview.latest, true)
  assert.equal(preview.openingText, '')
  assert.equal(store.counts.chatReads, 0)
  assert.equal(store.counts.sliceReads, 2)
  assert.deepEqual((await registry.list())[0].preview, preview)
})

test('已经更新为末轮的预览跳过回填', async () => {
  const chat = importChat()
  const kept = { latest: true, floorNo: 13, lastRole: 'assistant', turnCount: 12, messageCount: 25, userText: '旧玩家', replyText: '旧角色', openingText: '' }
  const store = memoryStore({
    links: { session: 'chat-import-1', other: 'chat-import-1' },
    index: { chats: [{ id: 'chat-import-1', cardPath: chat.cardPath, cardName: chat.cardName, title: '', mode: 'story', createdAt: 1000, updatedAt: 1000, lastOpenedAt: 1000, preview: kept }] },
    chats: { 'chat-import-1': chat }
  })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  const result = await registry.backfillPreviews([])
  assert.deepEqual(result.previews, {})
  assert.deepEqual(store.snapshot().index.chats[0].preview, kept)
  assert.equal(store.counts.sliceReads, 0)
})

test('有楼号但缺少末轮角色标记的旧预览自动回填，识别最新一轮仅玩家输入', async () => {
  const chat = importChat()
  chat.messages.push({ role: 'user', text: '我顺手关掉水龙头。' })
  const stale = { latest: true, floorNo: 2, turnCount: 1, messageCount: 3, userText: '我推门走进旅店。', replyText: '老板抬起头。', openingText: '' }
  const store = memoryStore({
    links: { session: 'chat-import-1' },
    index: { chats: [{ id: 'chat-import-1', cardPath: chat.cardPath, cardName: chat.cardName, title: '', mode: 'story', createdAt: 1000, updatedAt: 1000, lastOpenedAt: 1000, preview: stale }] },
    chats: { 'chat-import-1': chat }
  })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  const result = await registry.backfillPreviews(['chat-import-1'])
  const preview = result.previews['chat-import-1']
  assert.equal(preview.lastRole, 'user')
  assert.equal(preview.userText, '我顺手关掉水龙头。')
  assert.equal(preview.floorNo, 2)
  assert.equal(store.counts.chatReads, 0)
})

test('局部正文写入、编辑和回退后索引预览跟随，并保留更新的版本', async () => {
  const chat = importChat({ _storageRevision: 1, sessionId: 'session' })
  const store = memoryStore({ links: { session: chat.id }, chats: { [chat.id]: chat } })
  const notified = []
  const registry = createTavernConversationRegistry({ store: store.adapter, onPreviewChange: row => notified.push(row.preview) })
  await registry.sync(chat)
  const old = structuredClone(chat)

  chat._storageRevision = 2
  chat.messages.push({ role: 'user', text: '我结账离开。' }, { role: 'assistant', turn: 3, text: '街上起了风。' })
  await store.adapter.writeChat(chat)
  const header = { ...chat, messages: [] }
  await registry.sync(header, { metadataOnly: true, refreshPreview: true })
  const lastPreview = async () => (await registry.list())[0].preview
  assert.equal((await lastPreview()).userText, '我结账离开。')
  assert.equal((await lastPreview()).replyText, '街上起了风。')
  await registry.sync(old)
  assert.equal((await lastPreview()).storageRevision, 2)

  chat._storageRevision = 3
  chat.messages.at(-1).text = '街灯已经亮了。'
  await store.adapter.writeChat(chat)
  await registry.sync({ ...header, _storageRevision: 3 }, { metadataOnly: true, refreshPreview: true })
  assert.equal((await lastPreview()).replyText, '街灯已经亮了。')

  chat._storageRevision = 4
  chat.messages.splice(3, 2)
  await store.adapter.writeChat(chat)
  await registry.sync({ ...header, _storageRevision: 4 }, { metadataOnly: true, refreshPreview: true })
  assert.equal((await lastPreview()).replyText.includes('老板抬起头'), true)
  assert.equal(notified.length, 4)
  assert.equal(store.counts.chatReads, 0)
})

function cardListHelpers() {
  const ctx = vm.createContext({})
  for (const name of ['formatTavernHistoryPreview', 'compactTavernHistoryTitle']) {
    vm.runInContext(sourceFunction(cardList, name), ctx)
  }
  return ctx
}

test('SillyTavern 导入的重复角色前缀在分组里折叠，尾部日期露出来', () => {
  const ctx = cardListHelpers()
  const title = 'Storyteller - Storyteller - 2026-11-09 21-34'
  assert.equal(ctx.compactTavernHistoryTitle(title, 'Storyteller'), '2026-11-09 21-34')
  // 只折叠作为前缀出现的角色名，标题里别处的同名不动。
  assert.equal(ctx.compactTavernHistoryTitle('雨夜 - Storyteller', 'Storyteller'), '雨夜 - Storyteller')
  assert.equal(ctx.compactTavernHistoryTitle('Storyteller', 'Storyteller'), 'Storyteller')
})

test('预览优先显示最后一轮正文开头，无正文时显示玩家输入，仅开场时保留开场白', () => {
  const ctx = cardListHelpers()
  const dialogue = ctx.formatTavernHistoryPreview({
    floorNo: 11, turnCount: 19, messageCount: 21, userText: '上一条输入',
    replyText: '老板抬起头。\n第二段。\n第三段。',
  })
  assert.equal(dialogue.floorBadge, '11 楼')
  assert.equal(dialogue.isOpeningOnly, false)
  assert.equal(dialogue.compactText, '老板抬起头。 第二段。')
  assert.equal(dialogue.detailText, '老板抬起头。 第二段。 第三段。')

  const inputOnly = ctx.formatTavernHistoryPreview({
    floorNo: 0, turnCount: 1, messageCount: 1, userText: '我推门走进旅店。\n把外套挂在门口。', replyText: '', openingText: ''
  })
  assert.equal(inputOnly.hasPreview, true)
  assert.equal(inputOnly.isOpeningOnly, false)
  assert.equal(inputOnly.detailText, '我推门走进旅店。 把外套挂在门口。')

  const inputAfterOpening = ctx.formatTavernHistoryPreview({
    floorNo: 1, lastRole: 'user', turnCount: 1, messageCount: 2, userText: '我先打量四周。', replyText: '', openingText: '雨声落在窗外。'
  })
  assert.equal(inputAfterOpening.hasPreview, true)
  assert.equal(inputAfterOpening.detailText, '我先打量四周。')

  const pendingAfterPreviousReply = ctx.formatTavernHistoryPreview({
    floorNo: 4, lastRole: 'user', turnCount: 4, messageCount: 8, userText: '我顺手关掉水龙头。', replyText: '倒数第二轮的正文输出。', openingText: ''
  })
  assert.equal(pendingAfterPreviousReply.hasPreview, true)
  assert.equal(pendingAfterPreviousReply.detailText, '我顺手关掉水龙头。')

  const opening = ctx.formatTavernHistoryPreview({ floorNo: 1, turnCount: 0, messageCount: 1, openingText: '雨声落在窗外。' })
  assert.equal(opening.floorBadge, '仅开场')
  assert.equal(opening.isOpeningOnly, true)
  assert.equal(opening.compactText, '雨声落在窗外。')
  assert.equal(opening.detailText, '雨声落在窗外。')
})

test('分页存档回填的第 11 楼与聊天正文一致，只读取摘要和最近楼层', async () => {
  const messages = [{ role: 'assistant', greeting: true, turn: 1, text: '开场。' }]
  for (let ordinal = 2; ordinal <= 11; ordinal++) {
    messages.push({ role: 'user', text: '我的输入' }, { role: 'assistant', turn: ordinal + 9, text: '正文第 ' + ordinal + ' 楼' })
  }
  const chat = { id: 'gapped-turns', messages }
  const transcript = projectStoryTranscript({ chat, from: 0, to: messages.length - 1, messageCount: messages.length })
  const root = await mkdtemp(join(tmpdir(), 'tavern-floor-preview-'))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  await persistence.write(chat)
  const { adapter, counts } = memoryStore({
    links: { session: chat.id },
    index: { chats: [{ id: chat.id, preview: { latest: true, turnCount: 19, messageCount: messages.length } }] },
    chats: { [chat.id]: chat },
  })
  adapter.readChatSlice = persistence.readSlice
  adapter.readRecentSummaries = persistence.readRecentSummaries
  const registry = createTavernConversationRegistry({ store: adapter })
  const preview = (await registry.backfillPreviews([chat.id])).previews[chat.id]
  assert.equal(counts.chatReads, 0)
  assert.equal(preview.turnCount, 19)
  assert.equal(preview.floorNo, transcript.messages.at(-1).floorNo)
  assert.equal(preview.floorNo, 11)
  assert.equal(preview.replyText, '正文第 11 楼')
})

test('侧边栏行渲染预览、轮数与展开开关，并挂上宽屏管理面板', () => {
  assert.match(sidebar, /dsh-tavern-side-row-preview/)
  assert.match(sidebar, /dsh-tavern-side-row-expand/)
  assert.match(sidebar, /preview\.floorBadge/)
  assert.match(sidebar, /call\("loadSessionPreviews"/)
  assert.match(sidebar, /dsh-tavern-history-manager/)
  assert.match(css, /\.dsh-tavern-side-row-preview \{/)
  assert.match(css, /\.dsh-tavern-history-manager \{/)
})

test('移动端侧栏整屏铺开，右上角有收回按钮，行内预览默认 1 行展开 3 行', () => {
  assert.match(sidebar, /dsh-tavern-side-collapse/)
  assert.match(sidebar, /togglePreview\(item\); \}/)
  assert.match(sidebar, /!play \|\| expanded \? h\("div", \{ className: "dsh-tavern-side-row-meta" \}/)
  // 抽屉（frame 的第一个子元素）在手机上铺满整屏，且只在抽屉展开时生效。
  assert.match(css, /\[data-mobile-nav="frame"\]:not\(\[data-sidebar-collapsed\]\) > :first-child:has\(\.dsh-tavern-sidebar\) \{\n    width: 100vw !important;/)
  assert.match(css, /\.dsh-tavern-sidebar:not\(\.collapsed\) \{\n    position: fixed !important; inset: 0 !important;/)
  // 收起状态（.collapsed 的 ＋ 窄条）绝不能被撑成整屏空白。
  assert.doesNotMatch(css, /\.dsh-tavern-sidebar \{\n    position: fixed !important; inset: 0/)
  // 行内展开按钮在桌面和触屏上常驻渲染，默认 1 行、展开后共 3 行（额外 2 行）。
  assert.doesNotMatch(css, /\.dsh-tavern-side-row-expand \{ display: none; \}/)
  assert.match(css, /\.dsh-tavern-side-row-preview \{[^}]*-webkit-line-clamp: 1;/)
  assert.match(css, /\.dsh-tavern-side-row-preview\.expanded \{[^}]*-webkit-line-clamp: 3;/)
})

test('Windows 酒馆标志紧跟标题栏，收起按钮仍可点击', async t => {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.setContent(`<!doctype html><html data-windows-titlebar><head><style>
    body { margin: 0; padding-top: 40px; }
    .host_root { display: flex; flex-direction: column; width: 300px; height: 720px; padding: 6px 8px; }
    .host_logoRow { flex: none; height: 40px; overflow: hidden; }
    .host_toggle { position: fixed; top: 6px; left: 12px; width: 28px; height: 28px; }
    .host_newSessionRow { display: flex; flex: none; margin-top: 6px; }
    .host_scrollRegion { position: relative; margin-top: 4px; }
    [data-sidebar-scrollport] { display: grid; grid-template-rows: 8px 0 2px max-content; }
    .host_regionArea { grid-row: 4; }
  </style></head><body class="dsh-tavern-shell-active">
    <div class="host_root">
      <div class="host_logoRow">
        <span class="host_brand">DSH</span>
        <button class="host_toggle" aria-label="收起侧栏" onclick="this.dataset.clicked = 'true'">◧</button>
      </div>
      <div class="host_newSessionRow"><div data-slot="sidebar.session.action"><button aria-label="新建会话">＋</button></div></div>
      <div class="host_scrollRegion"><div data-sidebar-scrollport>
        <div class="host_regionArea"><div data-slot="sidebar.workspaces">
          <div class="dsh-tavern-sidebar">
            <div class="dsh-tavern-side-head"><div class="dsh-tavern-side-brand"></div></div>
            <div class="dsh-tavern-mode-switch"><button>游玩</button><button>卡片</button></div>
          </div>
        </div></div>
      </div></div>
    </div>
  </body></html>`)
  await page.addStyleTag({ content: css })
  const brand = () => page.locator('.dsh-tavern-side-brand').boundingBox()
  assert.equal((await brand()).y, 50, '标题栏以下只留正常边距')
  await page.addStyleTag({ content: readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8') })
  const paperBrand = await brand()
  assert.equal(paperBrand.y, 50, '纸感主题也不叠加额外顶部内边距')
  const modeSwitch = await page.locator('.dsh-tavern-mode-switch').boundingBox()
  assert.ok(modeSwitch.y >= paperBrand.y + paperBrand.height, '模式切换位于标志下方')
  const toggle = page.getByRole('button', { name: '收起侧栏' })
  assert.equal((await toggle.boundingBox()).y, 6)
  await toggle.click({ timeout: 2000 })
  assert.equal(await toggle.getAttribute('data-clicked'), 'true')
})

test('宽屏管理面板在窄屏也能完整显示检索、对话和批量操作', async t => {
  assert.match(sidebar, /historyManagerOpen \? h\(packUi\.Modal,/)
  assert.doesNotMatch(css, /\.dsh-tavern-story-return\b/, '底部悬浮「回到故事」按钮已并入顶栏，不应再悬浮遮挡')

  const { chromium } = await import('playwright')
  const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const html = `<!doctype html>
<html class="dsh-tavern-viewport-pinned" style="--dsh-vv-top: 0px; --dsh-vv-height: 823px;">
<head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body class="dsh-tavern-shell-active dsh-tavern-picker-open" data-dream-skin="paper">
  <div data-slot="root">
    <div class="host_frame" data-mobile-nav="frame">
      <div class="host_sidebarCol" style="position: fixed; inset: 0; z-index: 1300;">
        <div class="hHd-Xa_root" style="width: 280px;">
          <div class="hHd-Xa_logoRow"><button class="hHd-Xa_toggle" aria-label="收起侧边栏">◧</button></div>
          <div class="hHd-Xa_regionArea"><div data-slot="sidebar.workspaces"><div class="dsh-tavern-sidebar"></div></div></div>
          <div data-slot="sidebar.settings"><div><div data-slot="settings.launcher"><button data-signed-out="true" data-collapsed="false">··· </button></div></div></div>
        </div>
      </div>
      <div class="host_rightbarCol"><div data-sidebar-right-panel="fullscreen" data-sidebar-right-open="true"></div></div>
    </div>
  </div>
  <div class="ap-ui ap-layer"><div class="ap-modal-scrim">
    <section class="ap-modal dsh-tavern-history-manager" role="dialog" aria-modal="true" aria-label="会话管理">
      <header>
        <h2>游玩历史</h2>
        <button aria-label="关闭">关闭</button>
      </header>
      <div class="dsh-tavern-history-manager-toolbar">
        <button type="button" role="checkbox" aria-checked="false" class="ap-pack-check dsh-tavern-history-manager-check dsh-tavern-history-manager-select-all"><span class="ap-check-mark" aria-hidden="true"></span>全选</button>
        <label class="ap-search dsh-tavern-history-manager-search"><input type="search" placeholder="搜索对话" /></label>
        <div class="dsh-tavern-history-manager-filters">
          <div class="dsh-tavern-history-manager-select"><button class="dsh-tavern-history-card-trigger">全部人物卡</button></div>
          <span class="fork-inline-anchor"><button class="fork-inline-trigger dsh-tavern-history-card-trigger">全部状态</button></span>
        </div>
      </div>
      <div class="dsh-tavern-history-manager-list">
        <div class="dsh-tavern-history-manager-row current">
          <button type="button" role="checkbox" aria-checked="true" class="ap-pack-check dsh-tavern-history-manager-check"><span class="ap-check-mark" aria-hidden="true"></span></button>
          <div class="dsh-tavern-history-manager-body">
            <div class="dsh-tavern-history-manager-headline">
              <span class="dsh-tavern-history-manager-title">11/7 20:25 开局</span>
              <span class="dsh-tavern-history-manager-turn">11 楼</span>
              <span class="dsh-tavern-history-manager-time">11/12 11:42</span>
            </div>
            <div class="dsh-tavern-history-manager-card">示例角色卡</div>
            <div class="dsh-tavern-history-manager-preview">多行预览文本在窄屏下应占满整行宽度，不在右侧留下大片空白。</div>
          </div>
          <button class="dsh-tavern-history-manager-icon dsh-tavern-history-manager-more" aria-label="对话操作">⋯</button>
        </div>
      </div>
      <div class="dsh-tavern-history-manager-foot">
        <span class="dsh-tavern-history-manager-selected">已选 1 个</span>
        <button class="dsh-tavern-history-manager-bulk">取消选择</button>
        <span class="dsh-tavern-spacer"></span>
        <button class="dsh-tavern-history-manager-bulk">归档所选（1）</button>
        <button class="dsh-tavern-history-manager-bulk danger">彻底删除（1）</button>
      </div>
    </section>
  </div></div>
</body></html>`

  const mobileContext = await browser.newContext({ viewport: { width: 386, height: 823 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const mobile = await mobileContext.newPage()
  await mobile.setContent(html)
  await mobile.addStyleTag({ content: css + '\n' + themeCss + '\n' + paperCss })
  const overlay = await mobile.locator('.ap-modal-scrim').evaluate(node => {
    const { position, zIndex } = getComputedStyle(node)
    return { position, zIndex }
  })
  assert.equal(overlay.position, 'fixed')
  assert.ok(Number(overlay.zIndex) > 1300)
  const m = await mobile.evaluate(() => {
    const dialog = document.querySelector('.dsh-tavern-history-manager')
    const row = document.querySelector('.dsh-tavern-history-manager-row')
    const body = row.querySelector('.dsh-tavern-history-manager-body')
    const more = row.querySelector('.dsh-tavern-history-manager-more').getBoundingClientRect()
    const search = document.querySelector('.dsh-tavern-history-manager-search').getBoundingClientRect()
    const filters = document.querySelector('.dsh-tavern-history-manager-filters').getBoundingClientRect()
    const foot = document.querySelector('.dsh-tavern-history-manager-foot')
    const archive = [...foot.querySelectorAll('button')].find(button => button.textContent.startsWith('归档'))
    const rr = row.getBoundingClientRect(), br = body.getBoundingClientRect(), ar = archive.getBoundingClientRect()
    const hit = document.elementFromPoint(ar.left + ar.width / 2, ar.top + ar.height / 2)
    return {
      bodyRatio: br.width / rr.width,
      moreOnRight: more.left >= br.right - 1,
      filtersBelowSearch: filters.top >= search.bottom,
      toolbarFits: filters.right <= dialog.getBoundingClientRect().right,
      archiveHit: archive === hit || archive.contains(hit),
      logoRowDisplay: getComputedStyle(document.querySelector('.hHd-Xa_logoRow')).display,
      opaqueDialogBg: /^rgb\(/.test(getComputedStyle(dialog).backgroundColor)
    }
  })
  assert.ok(m.bodyRatio > 0.75, `移动端预览应占据列表的大部分宽度：${m.bodyRatio}`)
  assert.equal(m.moreOnRight, true)
  assert.equal(m.filtersBelowSearch, true)
  assert.equal(m.toolbarFits, true)
  assert.equal(m.archiveHit, true, '底栏归档按钮不应被宿主浮层遮挡')
  assert.equal(m.logoRowDisplay, 'none')
  assert.equal(m.opaqueDialogBg, true)
  await mobileContext.close()

  const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const desktop = await desktopContext.newPage()
  await desktop.setContent(html)
  await desktop.addStyleTag({ content: css + '\n' + themeCss + '\n' + paperCss })
  const d = await desktop.evaluate(() => {
    const row = document.querySelector('.dsh-tavern-history-manager-row')
    const body = row.querySelector('.dsh-tavern-history-manager-body').getBoundingClientRect()
    const more = row.querySelector('.dsh-tavern-history-manager-more').getBoundingClientRect()
    const search = document.querySelector('.dsh-tavern-history-manager-search').getBoundingClientRect()
    const filters = document.querySelector('.dsh-tavern-history-manager-filters').getBoundingClientRect()
    return { moreOnRight: more.left >= body.right - 1, oneToolbarRow: filters.top < search.bottom && filters.left > search.right }
  })
  assert.deepEqual(d, { moreOnRight: true, oneToolbarRow: true })
  await desktopContext.close()
})

test('侧边栏历史行默认单行正文、常驻展开按钮，点击展开显示额外两行且不与更多按钮重叠', async t => {
  const { chromium } = await import('playwright')
  const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const paperCss = readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const longText = '这是一段足够长的最后一轮正文开头预览文本，用来验证默认状态下严格截断为一行，点击展开按钮后会再额外展示两行内容，总共三行并且多余部分继续省略截断，不会溢出到第四行或者把卡片撑得过高。'
  const buildHtml = () => `<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body class="dsh-tavern-shell-active">
  <div style="width: 248px; height: 600px;">
  <div class="dsh-tavern-sidebar" style="width: 248px; height: 600px;">
    <div class="dsh-tavern-side-list">
      <section class="dsh-tavern-history-group">
        <div class="dsh-tavern-history-group-items">
          <div class="dsh-tavern-side-row active has-preview">
            <button type="button" class="dsh-tavern-side-row-main">
              <div class="dsh-tavern-side-row-name"><span class="dsh-tavern-side-row-title">11/7 20:25 开局</span></div>
              <div class="dsh-tavern-side-row-preview" aria-hidden="true">${longText}</div>
            </button>
            <button type="button" class="dsh-tavern-side-row-expand" aria-expanded="false" aria-label="展开预览：11/7 20:25 开局" onclick="
              const main = this.parentElement.querySelector('.dsh-tavern-side-row-main');
              const preview = main.querySelector('.dsh-tavern-side-row-preview');
              const next = this.getAttribute('aria-expanded') !== 'true';
              this.setAttribute('aria-expanded', next ? 'true' : 'false');
              preview.classList.toggle('expanded', next);
              const existing = main.querySelector('.dsh-tavern-side-row-meta');
              if (next && !existing) {
                const meta = document.createElement('div');
                meta.className = 'dsh-tavern-side-row-meta';
                meta.innerHTML = '<span>故事</span><span class=&quot;dsh-tavern-side-row-turns&quot;>4 楼</span><span>12/7 11:46</span>';
                main.appendChild(meta);
              } else if (!next && existing) existing.remove();
            "><span class="dsh-tavern-side-row-expand-icon" aria-hidden="true">▾</span></button>
            <button type="button" class="dsh-tavern-side-row-more" aria-label="对话操作">⋯</button>
          </div>
        </div>
      </section>
    </div>
  </div>
  </div>
</body></html>`

  async function measure(page) {
    return page.evaluate(() => {
      const preview = document.querySelector('.dsh-tavern-side-row-preview')
      const meta = document.querySelector('.dsh-tavern-side-row-meta')
      const expand = document.querySelector('.dsh-tavern-side-row-expand')
      const more = document.querySelector('.dsh-tavern-side-row-more')
      const ps = getComputedStyle(preview)
      const es = getComputedStyle(expand)
      const lineHeight = parseFloat(ps.lineHeight)
      const pr = preview.getBoundingClientRect()
      const mrMeta = meta ? meta.getBoundingClientRect() : null
      const er = expand.getBoundingClientRect()
      const mr = more.getBoundingClientRect()
      const overlap = !(er.right <= mr.left + 0.5 || mr.right <= er.left + 0.5 || er.bottom <= mr.top + 0.5 || mr.bottom <= er.top + 0.5)
      return {
        lines: Math.round(pr.height / lineHeight),
        height: pr.height,
        lineHeight,
        expandOpacity: parseFloat(es.opacity),
        expandPointerEvents: es.pointerEvents,
        hasMeta: Boolean(meta),
        metaBelowPreview: mrMeta ? mrMeta.top >= pr.bottom - 1 : null,
        overlap
      }
    })
  }

  // 1) 桌面默认主题
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await desktop.setContent(buildHtml())
  await desktop.addStyleTag({ content: themeCss + '\n' + css })
  await desktop.evaluate(() => { document.documentElement.dataset.dshDesktopUi = '' })
  await desktop.addStyleTag({ content: readFileSync(new URL('../tavern-plugin/lib/client-assets/desktop.css', import.meta.url), 'utf8') })
  const before = await measure(desktop)
  assert.equal(before.lines, 1, `默认应只显示 1 行，实测 ${before.lines} 行 (h=${before.height}, lh=${before.lineHeight})`)
  assert.ok(before.expandOpacity >= 0.5, `展开按钮应默认可见，实测 opacity=${before.expandOpacity}`)
  assert.equal(before.expandPointerEvents, 'auto')
  assert.equal(before.overlap, false, '桌面端展开按钮不应与更多按钮重叠')
  await desktop.locator('.dsh-tavern-side-row-expand').click()
  const after = await measure(desktop)
  assert.equal(after.lines, 3, `点击展开后应显示 3 行（额外 2 行），实测 ${after.lines} 行 (h=${after.height}, lh=${after.lineHeight})`)
  assert.equal(after.hasMeta, true, '桌面端展开后应显示底部楼号/时间元信息')
  assert.equal(after.metaBelowPreview, true, '桌面端元信息应位于正文预览下方')
  assert.equal(after.overlap, false, '桌面端展开后两按钮仍不应重叠')
  await desktop.locator('.dsh-tavern-side-row-expand').click()
  const collapsed = await measure(desktop)
  assert.equal(collapsed.lines, 1, '再次点击应收起回 1 行')
  assert.equal(collapsed.hasMeta, false, '收起后底部元信息应隐藏')

  // 2) 纸感主题下也保持 1 行 → 3 行且不重叠
  await desktop.addStyleTag({ content: paperCss })
  const paperBefore = await measure(desktop)
  assert.equal(paperBefore.lines, 1, `纸感主题默认应为 1 行，实测 ${paperBefore.lines}`)
  assert.equal(paperBefore.overlap, false, '纸感主题展开按钮不应与更多按钮重叠')
  await desktop.locator('.dsh-tavern-side-row-expand').click()
  const paperAfter = await measure(desktop)
  assert.equal(paperAfter.lines, 3, `纸感主题展开应为 3 行，实测 ${paperAfter.lines}`)
  assert.equal(paperAfter.metaBelowPreview, true, '纸感主题展开后元信息应位于正文预览下方')
  assert.equal(paperAfter.overlap, false, '纸感主题展开后两按钮仍不应重叠')
  await desktop.close()

  // 3) 移动端触屏视口
  const mobileCtx = await browser.newContext({ viewport: { width: 386, height: 823 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const mobile = await mobileCtx.newPage()
  await mobile.setContent(buildHtml())
  await mobile.addStyleTag({ content: themeCss + '\n' + css })
  const mBefore = await measure(mobile)
  assert.equal(mBefore.lines, 1, `移动端默认应为 1 行，实测 ${mBefore.lines}`)
  assert.equal(mBefore.overlap, false, '移动端展开按钮不应与更多按钮重叠')
  await mobile.locator('.dsh-tavern-side-row-expand').click()
  const mAfter = await measure(mobile)
  assert.equal(mAfter.lines, 3, `移动端展开应为 3 行，实测 ${mAfter.lines}`)
  assert.equal(mAfter.metaBelowPreview, true, '移动端展开后元信息应位于正文预览下方')
  assert.equal(mAfter.overlap, false)
  await mobileCtx.close()
})


