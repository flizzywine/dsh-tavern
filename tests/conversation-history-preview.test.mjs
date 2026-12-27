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
  assert.match(sidebar, /tavernModernUi.SessionDirectory/)
  assert.match(sidebar, /preview\.floorBadge/)
  assert.match(sidebar, /call\("loadSessionPreviews"/)
  assert.match(sidebar, /SessionPanels.HistoryManager/)
  assert.doesNotMatch(css, /\.dsh-tavern-history-manager|\.dsh-tavern-story-return\b/)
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
  await page.addStyleTag({ content: readFileSync(new URL('../tavern-plugin/lib/client-assets/host-overrides.css', import.meta.url), 'utf8') })
  const brand = () => page.locator('.dsh-tavern-side-brand').boundingBox()
  assert.equal((await brand()).y, 50, '标题栏以下只留正常边距')
  const modeSwitch = await page.locator('.dsh-tavern-mode-switch').boundingBox()
  assert.ok(modeSwitch.y >= (await brand()).y + (await brand()).height, '模式切换位于标志下方')
  const toggle = page.getByRole('button', { name: '收起侧栏' })
  assert.equal((await toggle.boundingBox()).y, 6)
  await toggle.click({ timeout: 2000 })
  assert.equal(await toggle.getAttribute('data-clicked'), 'true')
  await page.setViewportSize({ width: 390, height: 720 })
  await page.evaluate(() => {
    const drawer = document.createElement('div')
    drawer.setAttribute('data-sidebar-drawer', '')
    document.body.append(drawer)
    drawer.append(document.querySelector('.host_root'))
  })
  assert.equal(await page.locator('.host_logoRow').isVisible(), false, '抽屉内不应出现宿主标志行')
})
