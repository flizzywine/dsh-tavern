import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { JSDOM } from 'jsdom'

import { validateCardText } from '../tavern-plugin/lib/domain/card-validation.js'
import { parseChatHistory } from '../tavern-plugin/lib/domain/chat-history-import.js'
import {
  buildSillyTavernMigrationScript,
  convertWorldInfoToCharacterBook,
  exportSillyTavernMigrationScript,
  MIGRATION_HELPER_BUTTON_NAME,
  MIGRATION_HELPER_FILENAME,
  MIGRATION_HELPER_SCRIPT_ID,
  MIGRATION_HELPER_SCRIPT_NAME,
  normalizeSillyTavernCardForDsh,
  packMigrationTransferBundle,
  pngWithCardText,
  sanitizeSillyTavernChatForDsh
} from '../tavern-plugin/lib/domain/sillytavern-migration-helper.js'
import { readTransferBundle } from '../tavern-plugin/lib/domain/transfer-bundle.js'
import { createTransferChats } from '../tavern-plugin/lib/domain/transfer-chats.js'
import { createTransferImport } from '../tavern-plugin/lib/domain/transfer-import.js'

test('buildSillyTavernMigrationScript 生成符合 JS-Slash-Runner Script Schema 的脚本且与示例文件一致', async () => {
  const script = buildSillyTavernMigrationScript()
  assert.equal(script.type, 'script')
  assert.equal(script.enabled, true)
  assert.equal(script.id, MIGRATION_HELPER_SCRIPT_ID)
  assert.equal(script.name, MIGRATION_HELPER_SCRIPT_NAME)
  assert.equal(typeof script.content, 'string')
  assert.equal(typeof script.info, 'string')
  assert.deepEqual(script.button, {
    enabled: true,
    buttons: [{ name: MIGRATION_HELPER_BUTTON_NAME, visible: true }]
  })
  assert.deepEqual(script.data, {})
  assert.deepEqual(script.export_with, { data: true, button: true })

  // 验证注入到 iframe 的脚本语法合法
  assert.doesNotThrow(() => new Function(script.content))
  // Execute the standalone script's own serialized core, without importing the Node implementation.
  const beforeUi = script.content.split('  const BUTTON_NAME =')[0]
  const clean = new Function('return ' + beforeUi + 'return sanitizeSillyTavernChatForDsh; })()')()
  const exported = clean([{ chat_metadata: {} }, { mes: '编辑版', swipes: ['A', 'B'], swipe_id: 1, variables: [{ stat_data: { hp: 9 } }] }])
  assert.equal(exported.messages[0].mes, '编辑版')
  assert.equal(exported.hasMvu, false)
  assert.match(exported.warnings.join(''), /当前候选/)

  const exportedText = exportSillyTavernMigrationScript()
  const standalonePath = path.resolve('examples/sillytavern-migration-helper', MIGRATION_HELPER_FILENAME)
  const fileText = await readFile(standalonePath, 'utf8')
  assert.equal(fileText, exportedText)
})

test('sanitizeSillyTavernChatForDsh 清洗 SillyTavern 复杂聊天记录并通过 parseChatHistory 校验', () => {
  const rawLines = [
    JSON.stringify({
      user_name: '旅行者',
      character_name: '星野',
      create_date: '2026-11-09@12h00m00s',
      chat_metadata: { note_prompt: '保持温柔' }
    }),
    // 系统提示消息（将被跳过）
    JSON.stringify({
      name: 'System',
      is_user: false,
      is_system: true,
      mes: '[系统初始化]'
    }),
    // 旁白消息（自动转为角色叙述或跳过，不会触发 parseChatHistory 报错）
    JSON.stringify({
      name: 'Narrator',
      is_user: false,
      mes: '夜幕降临在旧校舍。',
      extra: { type: 'narrator', reasoning: 'internal thought' }
    }),
    // 玩家消息，带图片/文件附件字段
    JSON.stringify({
      name: '旅行者',
      is_user: true,
      send_date: '2026-11-09 12:01',
      mes: '你在看什么？',
      extra: {
        image: 'data:image/png;base64,AAA',
        file: { name: 'note.txt' },
        media: [{ url: 'x.png' }]
      }
    }),
    // AI 回复：使用多 swipe + 对象格式的 variables + 工具调用残留 + 别名角色名
    JSON.stringify({
      name: '星野（礼服）',
      is_user: false,
      send_date: '2026-11-09 12:02',
      swipe_id: 1,
      swipes: ['初稿回复', '「在看今晚的猎户座。」她转过头微笑。'],
      mes: '玩家编辑后的回复',
      variables: {
        0: { stat_data: { affection: 10 } },
        1: { stat_data: { affection: 25, mood: '平静' } }
      },
      extra: {
        tool_invocations: [{ name: 'status' }],
        reasoning: '思考内容'
      }
    }),
    // 空消息（应被跳过）
    JSON.stringify({
      name: '旅行者',
      is_user: true,
      mes: '   '
    })
  ]

  const cleaned = sanitizeSillyTavernChatForDsh(rawLines.join('\n'), { characterName: '星野' })
  assert.equal(cleaned.usable, true)
  assert.equal(cleaned.characterName, '星野')
  assert.equal(cleaned.userName, '旅行者')
  assert.equal(cleaned.messageCount, 2)
  assert.equal(cleaned.turnCount, 1)
  assert.equal(cleaned.skippedCount, 3)

  const parsed = parseChatHistory(cleaned.jsonl)
  assert.equal(parsed.messages.length, 2)
  assert.equal(parsed.userName, '旅行者')
  assert.equal(parsed.hasMvu, true)
  assert.equal(parsed.messages[0].role, 'user')
  assert.equal(parsed.messages[0].text, '你在看什么？')
  assert.equal(parsed.messages[1].role, 'assistant')
  assert.equal(parsed.messages[1].name, '星野')
  assert.equal(parsed.messages[1].text, '玩家编辑后的回复')
  assert.equal(parsed.messages[0].variables, undefined)
  assert.match(parsed.warnings.join(''), /附件或工具.*推理内容/)
  assert.deepEqual(parsed.messages[1].variables, { stat_data: { affection: 25, mood: '平静' } })
})

test('直接导入和迁移助手选取同一正文和快照，不借用未选候选或后续楼层的变量', () => {
  const state = hp => ({ stat_data: { hp } })
  for (const variables of [[state(9), null], { 0: state(9) }, [state(9), { invalid: true }]]) {
    const rows = [
      { chat_metadata: {} },
      { is_user: false, mes: '开场' },
      { is_user: true, mes: '出发', variables: [state(5)] },
      { is_user: false, swipe_id: 1, swipes: ['未选', '缓存'], mes: '已编辑', variables },
      { is_user: true, swipe_id: 9, swipes: ['甲', '乙'], mes: '', variables: { 1: state(4), 9: state(99) } },
      { is_user: false, swipe_id: 1, swipes: ['丙', null], variables: [state(3), state(2)] },
      { is_user: true, swipe_id: 1, mes: '无候选数组', variables: [state(1), state(6)] },
      { is_user: false, mes: '独立快照', variables: state(7) }
    ]
    const source = rows.map(JSON.stringify).join('\n')
    const cleaned = sanitizeSillyTavernChatForDsh(source)
    assert.doesNotMatch(cleaned.jsonl, /未选|缓存|"hp":9/)
    for (const parsed of [parseChatHistory(source), parseChatHistory(cleaned.jsonl)]) {
      assert.deepEqual(parsed.messages.map(m => [m.text, m.variables?.stat_data.hp]), [
        ['开场', undefined], ['出发', 5], ['已编辑', 5], ['乙', 4], ['丙', 3], ['无候选数组', 6], ['独立快照', 7]
      ])
      assert.equal(parsed.messages[2].stateSourceLine, 3)
      assert.match(parsed.warnings.join(''), /当前候选.*未使用其他候选.*未选中.*沿用此前状态/)
    }
  }
})

for (const mode of ['.dshtransfer', '.jsonl']) {
  test('生成的助手导出 ' + mode + ' 时中间一份候选编号无效仍能下载全部聊天', async t => {
    const { window } = new JSDOM()
    t.after(() => window.close())
    const requested = [], downloads = [], errors = []
    const character = { name: '星野', avatar: '星野.png' }
    const chats = {
      first: [{ mes: '第一份' }],
      middle: [
        { is_user: true, mes: '出发', variables: [{ stat_data: { hp: 5 } }] },
        { mes: '编辑后的正文', swipe_id: -1, swipes: ['喝药', '拒绝'], variables: [{ stat_data: { hp: 9 } }] }
      ],
      last: [{ mes: '第三份' }]
    }
    let open
    window.SillyTavern = {
      characters: [character], characterId: 0,
      SlashCommandParser: { addCommandObject(command) { open = command.callback } },
      SlashCommand: { fromProps: props => props }
    }
    window.fetch = async (url, options) => {
      if (url === '/api/characters/chats') return { ok: true, json: () => Object.keys(chats).map(file_name => ({ file_name })) }
      if (url === '/api/characters/get') return { ok: true, json: () => character }
      if (url !== '/api/chats/get') return { ok: false }
      const id = JSON.parse(options.body).file_name
      requested.push(id)
      return { ok: true, json: () => [{ chat_metadata: {} }, ...chats[id]] }
    }
    window.toastr = { success() {}, error: msg => errors.push(msg) }
    const blobs = new Map()
    window.URL.createObjectURL = blob => {
      const url = 'blob:test-' + blobs.size
      blobs.set(url, blob)
      return url
    }
    window.HTMLAnchorElement.prototype.click = function () { downloads.push(blobs.get(this.href)) }
    new Function('window', 'setTimeout', buildSillyTavernMigrationScript().content)(window, window.setTimeout.bind(window))
    await open()
    const button = [...window.document.querySelectorAll('button')].find(b => b.textContent.includes(mode))
    await button.onclick()
    assert.deepEqual(requested, ['first', 'middle', 'last'])
    assert.deepEqual(errors, [])
    assert.match(window.document.querySelector('details').textContent, /middle.*候选编号无效/)
    let texts
    if (mode === '.dshtransfer') {
      assert.equal(downloads.length, 1)
      const bundle = readTransferBundle(Buffer.from(await downloads[0].arrayBuffer()))
      assert.deepEqual(bundle.issues, [])
      texts = bundle.manifest.parts.find(p => p.kind === 'chats').items.map(item => bundle.files.get(item.entry).toString('utf8'))
    } else texts = await Promise.all(downloads.map(blob => blob.text()))
    const parsed = texts.map(text => parseChatHistory(text))
    assert.deepEqual(parsed.map(p => p.messages.at(-1).text), ['第一份', '编辑后的正文', '第三份'])
    assert.match(parsed[1].warnings.join(''), /候选编号无效/)
    assert.doesNotMatch(texts[1], /喝药|"hp":9/)
    const last = parsed[1].messages.at(-1)
    assert.equal(last.variables.stat_data.hp, 5)
    assert.equal(last.stateInherited, true)
    assert.equal(last.stateSourceLine, 2)
  })
}

test('无法确认编号且正文为空时仅恢复可读文字，忽略数组、编号对象和独立快照', () => {
  const snapshot = { stat_data: { hp: 9 } }
  for (const variables of [[null, snapshot], { 1: snapshot }, snapshot]) {
    const cleaned = sanitizeSillyTavernChatForDsh([
      { chat_metadata: {} }, { mes: ' ', swipe_id: '1', swipes: [null, '可恢复'], variables }
    ])
    assert.equal(cleaned.messages[0].mes, '可恢复')
    assert.equal(cleaned.hasMvu, false)
    assert.equal(parseChatHistory(cleaned.jsonl).hasMvu, false)
    assert.match(cleaned.warnings.join(''), /候选编号无效/)
  }
})

test('仅头部有 13 MiB MVU 快照时只导出一份，重新导入保留来源及显示和差异数据', () => {
  const variables = { stat_data: { hp: 5, log: 'x'.repeat(13 * 1024 ** 2) }, display_data: { hp: '5' }, delta_data: { hp: -1 } }
  const rows = [{ chat_metadata: { variables } }, { mes: '开场' }, { is_user: true, mes: '继续' }]
  const cleaned = sanitizeSillyTavernChatForDsh(rows)
  assert.equal(cleaned.hasMvu, true)
  assert.ok(Buffer.byteLength(cleaned.jsonl) < 14 * 1024 ** 2)
  assert.equal(cleaned.messages.some(m => m.variables), false)
  const parsed = parseChatHistory(cleaned.jsonl)
  assert.equal(parsed.messages.length, 2)
  assert.equal(parsed.messages[0].variables, undefined)
  assert.equal(parsed.messages[1].stateSourceLine, 1)
  assert.deepEqual(parsed.messages[1].variables, variables)
})

test('迁移助手按条数和字节裁剪时保留最近有效状态，提示随 JSONL 传递且不参与去重', () => {
  const rows = [
    { chat_metadata: {} },
    { is_user: false, mes: '开场', variables: [{ stat_data: { hp: 10 } }] },
    { is_user: true, mes: '早期'.repeat(800), variables: [{ stat_data: { hp: 5 } }] },
    { is_user: false, mes: '保留', swipes: ['甲', '保留'], swipe_id: 1, variables: [{ stat_data: { hp: 9 } }] },
    { is_user: true, mes: '结束' }
  ]
  for (const options of [{ maxMessages: 3 }, { maxBytes: 1000 }]) {
    const cleaned = sanitizeSillyTavernChatForDsh(rows, options)
    assert.equal(cleaned.truncatedCount, 1)
    assert.match(cleaned.warnings.join(''), /裁剪 1 条早期消息/)
    assert.ok(Buffer.byteLength(cleaned.jsonl) <= 1000)
    const parsed = parseChatHistory(cleaned.jsonl)
    assert.deepEqual(parsed.messages.map(m => m.variables.stat_data.hp), [10, 5, 5])
    assert.deepEqual(parsed.messages.map(m => [m.stateSourceLine, m.stateInherited]), [[2, false], [null, true], [null, true]])
    assert.match(parsed.warnings.join(''), /裁剪 1 条早期消息.*当前候选/)
    const lines = cleaned.jsonl.split('\n')
    lines[0] = JSON.stringify({ chat_metadata: {}, dsh_migration: { truncated: '伪造内容', missing: -1 } })
    const other = parseChatHistory(lines.join('\n'))
    assert.doesNotMatch(other.warnings.join(''), /伪造内容|条早期消息|当前候选/)
    assert.match(other.warnings.join(''), /继承自已裁剪的历史/)
    assert.equal(other.digest, parsed.digest)
  }
  assert.throws(() => sanitizeSillyTavernChatForDsh(rows, { maxBytes: 10 }), /超过文件大小上限/)
  const damaged = sanitizeSillyTavernChatForDsh('{"chat_metadata":{}}\nBAD\nnull\n{"mes":"正常正文"}')
  assert.equal(damaged.skippedCount, 2)
  assert.match(parseChatHistory(damaged.jsonl).warnings.join(''), /跳过 2 条无法解析的记录/)
})

test('normalizeSillyTavernCardForDsh 与 convertWorldInfoToCharacterBook 生成可通过 validateCardText 的 V3 人物卡', () => {
  const worldInfo = {
    name: '学园设定集',
    entries: {
      0: {
        uid: 0,
        key: ['旧校舍', '天文台'],
        keysecondary: ['夜晚'],
        comment: '地点背景',
        content: '旧校舍顶楼有一座废弃天文台。',
        constant: false,
        selective: true,
        order: 100,
        position: 0,
        disable: false
      }
    }
  }
  const book = convertWorldInfoToCharacterBook(worldInfo, '学园设定集')
  assert.equal(Array.isArray(book.entries), true)
  assert.equal(book.entries.length, 1)
  assert.deepEqual(book.entries[0].keys, ['旧校舍', '天文台'])

  const rawChar = {
    name: '星野',
    description: '天文社社长',
    personality: '温和安静',
    scenario: '旧校舍屋顶',
    first_mes: '今晚的星空很清楚。',
    mes_example: '<START>\n{{user}}: 你好\n{{char}}: 晚上好。',
    data: {
      alternate_greetings: ['你来了？'],
      tags: ['学园', '日常'],
      extensions: { world: '学园设定集' }
    }
  }
  const card = normalizeSillyTavernCardForDsh(rawChar, { characterBook: book })
  const text = JSON.stringify(card, null, 2)
  const validated = validateCardText(text)
  assert.equal(validated.valid, true)
  assert.deepEqual(validated.errors, [])
  assert.equal(card.name, '星野')
  assert.equal(card.data.character_book.entries.length, 1)
})

test('packMigrationTransferBundle 打包的 .dshtransfer 可直接通过 DSH Tavern 预览并导入人物卡与聊天记录', async () => {
  const cardDoc = normalizeSillyTavernCardForDsh({
    name: '星野',
    description: '天文社社长',
    first_mes: '今晚的星空很清楚。'
  })
  const chat1 = sanitizeSillyTavernChatForDsh([
    { user_name: '旅行者', character_name: '星野', chat_metadata: {} },
    { name: '星野', is_user: false, mes: '今晚的星空很清楚。' },
    { name: '旅行者', is_user: true, mes: '抬头', variables: [{ stat_data: { hp: 5 } }] },
    { name: '旅行者', is_user: true, mes: '借我看一下望远镜。' },
    { name: '星野', is_user: false, mes: '给，小心别碰偏了焦距。' }
  ], { characterName: '星野', maxMessages: 3 })
  const chat2 = sanitizeSillyTavernChatForDsh([
    { user_name: '旅行者', character_name: '星野', chat_metadata: {} },
    { name: '星野', is_user: false, mes: '下雨了，今晚观测取消。', swipes: ['初稿', '下雨了，今晚观测取消。'], swipe_id: 1 },
    { name: '旅行者', is_user: true, mes: '那我们在活动室喝茶吧。' },
    { name: '星野', is_user: false, mes: '好主意，我带了红茶。' }
  ], { characterName: '星野' })

  const packed = packMigrationTransferBundle({
    name: 'SillyTavern迁移测试包',
    cards: [{ key: 'char-hoshino', title: '星野', fileName: '星野.json', content: JSON.stringify(cardDoc, null, 2) }],
    worldbooks: [{
      key: 'wb-academy',
      title: '学园设定集',
      fileName: '学园设定集.json',
      content: JSON.stringify({ name: '学园设定集', entries: {} }, null, 2)
    }],
    chats: [
      { key: 'chat-1', title: '星野 · 晴夜观测', fileName: '星野_晴夜观测.jsonl', content: chat1.jsonl },
      { key: 'chat-2', title: '星野 · 雨夜红茶', fileName: '星野_雨夜红茶.jsonl', content: chat2.jsonl }
    ]
  })

  // 校验 ZIP 结构、manifest 与 SHA-256 哈希无任何问题
  const bundle = readTransferBundle(Buffer.from(packed.bytes))
  assert.deepEqual(bundle.issues, [])
  assert.deepEqual(bundle.manifest.parts.map(p => p.kind), ['cards', 'worldbooks', 'chats'])

  // 搭建目标机导入环境（初始没有任何人物卡）
  const storedCards = new Map()
  const storedWorldbooks = new Map()
  const importedChats = []
  const sessions = []
  const chatRecords = new Map()

  const fileResources = {
    async list(kind) {
      if (kind === 'card') return [...storedCards.keys()]
      if (kind === 'worldbook') return [...storedWorldbooks.keys()]
      return []
    },
    async readText(p) {
      return storedCards.get(p) ?? storedWorldbooks.get(p)
    }
  }

  const transferChats = createTransferChats({
    async listSessions() { return sessions },
    async readChat(id) { return chatRecords.get(id) },
    async exportSave() { throw new Error('unused') },
    async importSave() { throw new Error('should not call importSave for .jsonl') },
    async updateChat(chatId, updater) {
      const current = chatRecords.get(chatId)
      if (current) chatRecords.set(chatId, updater(current))
    },
    fileResources,
    async importChatHistory(args) {
      const parsed = parseChatHistory(args.text)
      const chatId = 'chat-' + (importedChats.length + 1)
      const sessionId = 'session-' + (importedChats.length + 1)
      const record = {
        id: chatId,
        sessionId,
        cardPath: args.cardPath,
        cardName: '星野',
        title: args.fileName.replace(/\.jsonl$/i, ''),
        mode: 'story',
        requestMode: 'tavern',
        messages: parsed.messages,
        importHistory: { digest: parsed.digest }
      }
      importedChats.push({ ...args, chatId, sessionId })
      sessions.push({ id: chatId, sessionId, title: record.title, cardName: '星野', mode: 'story', requestMode: 'tavern' })
      chatRecords.set(chatId, record)
      return { chatId, sessionId, title: record.title, mode: 'story' }
    }
  })

  const importer = createTransferImport({
    fileResources,
    worldBooks: {
      async catalog() { return { standalone: [], embedded: [], diagnostics: [] } },
      async import(payload) {
        const p = 'worldbooks/' + payload.name
        storedWorldbooks.set(p, payload.text)
        return { kind: 'standalone', path: p, name: payload.name.replace(/\.json$/, ''), entryCount: 0 }
      }
    },
    presetLibrary: { async catalog() { return { presets: [] } } },
    promptDocuments: {},
    regexManager: { async read() { return { global: [] } } },
    readTavernSettings: () => ({}),
    updateTavernSettings: async () => ({}),
    async importCard(payload) {
      const p = 'cards/' + payload.name
      storedCards.set(p, payload.text)
      return { path: p }
    },
    importPreset: async () => ({}),
    backup: async () => '',
    chats: transferChats
  })

  // 1. 预览：虽然本机尚无「星野」人物卡，但包内自带了「星野」人物卡，所以两条聊天记录均可导入
  const preview = await importer.preview(bundle.manifest, bundle.files)
  assert.equal(preview.canApply, true)
  const chatPartPreview = preview.parts.find(p => p.kind === 'chats')
  assert.equal(chatPartPreview.selectable, 2)
  assert.equal(chatPartPreview.items.every(item => item.usable === true && item.duplicate === false), true)
  assert.match(chatPartPreview.items.find(item => item.key === 'chat-1').warnings.join(''), /继承自已裁剪的历史/)
  assert.match(chatPartPreview.items.find(item => item.key === 'chat-2').warnings.join(''), /1 条未选中/)

  // 2. 应用导入：先落盘人物卡，再导入两条聊天记录
  const applied = await importer.apply({ manifest: bundle.manifest, files: bundle.files })
  const byKind = Object.fromEntries(applied.results.map(r => [r.kind, r]))
  assert.equal(byKind.cards.added, 1)
  assert.equal(byKind.worldbooks.added, 1)
  assert.equal(byKind.chats.added, 2)
  assert.equal(byKind.chats.failed.length, 0)
  assert.equal(importedChats.length, 2)
  assert.equal(importedChats[0].cardPath, 'cards/星野.json')
  assert.equal(importedChats[1].cardPath, 'cards/星野.json')

  // 3. 再次预览同一个包：人物卡与聊天记录均被识别为重复，默认跳过
  const previewAgain = await importer.preview(bundle.manifest, bundle.files)
  const chatPartAgain = previewAgain.parts.find(p => p.kind === 'chats')
  assert.equal(chatPartAgain.items.every(item => item.duplicate === true), true)
})

test('包内与本机均缺少对应人物卡时，预览提示缺少人物卡且不勾选；MVU 变量不兼容时自动回退为仅导正文', async () => {
  const chat = sanitizeSillyTavernChatForDsh([
    { user_name: '旅行者', character_name: '未知少女', chat_metadata: {} },
    { name: '未知少女', is_user: false, mes: '你好。', swipe_id: 0, variables: [{ stat_data: { oldKey: 1 } }] }
  ], { characterName: '未知少女' })

  const packed = packMigrationTransferBundle({
    name: '仅聊天记录迁移包',
    chats: [{ key: 'chat-only', title: '未知少女 · 第 1 局', fileName: '未知少女.jsonl', content: chat.jsonl }]
  })
  const bundle = readTransferBundle(Buffer.from(packed.bytes))

  const storedCards = new Map()
  const calls = []
  const fileResources = {
    async list(kind) { return kind === 'card' ? [...storedCards.keys()] : [] },
    async readText(p) { return storedCards.get(p) }
  }
  const transferChats = createTransferChats({
    async listSessions() { return [] },
    async readChat() { return null },
    async exportSave() { throw new Error('unused') },
    async importSave() { throw new Error('unused') },
    fileResources,
    async importChatHistory(args) {
      calls.push(args)
      if (!args.textOnly) throw new Error('变量结构与人物卡不兼容，请换卡或选择仅导入正文')
      return { chatId: 'chat-fallback', sessionId: 'session-fallback', title: '未知少女 · 第 1 局' }
    }
  })
  const importer = createTransferImport({
    fileResources,
    worldBooks: { async catalog() { return { standalone: [] } } },
    presetLibrary: { async catalog() { return { presets: [] } } },
    promptDocuments: {},
    regexManager: { async read() { return { global: [] } } },
    readTavernSettings: () => ({}),
    updateTavernSettings: async () => ({}),
    importCard: async () => ({}),
    importPreset: async () => ({}),
    backup: async () => '',
    chats: transferChats
  })

  // 本机无卡且包内无卡 -> 预览标记 usable: false 并给出提示
  const previewMissing = await importer.preview(bundle.manifest, bundle.files)
  const itemMissing = previewMissing.parts[0].items[0]
  assert.equal(itemMissing.usable, false)
  assert.match(itemMissing.reason, /缺少人物卡「未知少女」/)

  // 本机放入 DSH 工作台格式的人物卡后，预览变为可用，且应用时自动回退 textOnly: true
  storedCards.set('cards/girl-workspace.json', JSON.stringify({
    kind: 'dsh-tavern-character-workspace',
    version: 1,
    raw: { spec: 'chara_card_v3', data: { name: '未知少女', description: 'x' } }
  }))
  const previewReady = await importer.preview(bundle.manifest, bundle.files)
  assert.equal(previewReady.parts[0].items[0].usable, true)

  const applied = await importer.apply({ manifest: bundle.manifest, files: bundle.files })
  assert.equal(applied.results[0].added, 1)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].textOnly, false)
  assert.equal(calls[1].textOnly, true)
  assert.equal(calls[1].cardPath, 'cards/girl-workspace.json')
})

test('带卡面的 SillyTavern 人物卡打成 PNG 卡，导入时按 PNG 卡落盘，卡面不丢', async () => {
  const { crc32, deflateSync } = await import('node:zlib')
  const { pngCardPayload, pngRawTextChunks } = await import('../tavern-plugin/lib/domain/card-assets.js')
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2
  const avatar = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from('chara\0b2xk', 'latin1')), chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0]))), chunk('IEND', Buffer.alloc(0))])

  const cardDoc = normalizeSillyTavernCardForDsh({ name: '星野', description: '天文社社长', first_mes: '今晚的星空很清楚。' })
  const cardText = JSON.stringify(cardDoc, null, 2) + '\n'
  assert.equal(pngWithCardText(new Uint8Array([1, 2, 3]), cardText), null, '不是 PNG 时退回 JSON 卡')
  const cardPng = pngWithCardText(new Uint8Array(avatar), cardText)
  const reread = pngCardPayload(Buffer.from(cardPng), '星野.png')
  assert.equal(Buffer.from(reread.b64, 'base64').toString('utf8'), cardText)
  assert.equal(pngRawTextChunks(Buffer.from(cardPng)).length, 2, '旧的 chara 文本块被替换为新的 chara 与 ccv3')

  const packed = packMigrationTransferBundle({ cards: [{ key: 'cards/星野.png', title: '星野', fileName: '星野.png', content: cardPng }] })
  const bundle = readTransferBundle(Buffer.from(packed.bytes))
  assert.deepEqual(bundle.issues, [])
  assert.equal(bundle.manifest.parts[0].items[0].entry, 'parts/cards/星野.png')

  const stored = new Map(), payloads = []
  const importer = createTransferImport({
    fileResources: { async list(kind) { return kind === 'card' ? [...stored.keys()] : [] }, async readText(p) { return stored.get(p) } },
    worldBooks: { async catalog() { return { standalone: [], embedded: [], diagnostics: [] } } },
    presetLibrary: { async catalog() { return { presets: [] } } },
    promptDocuments: {},
    regexManager: { async read() { return { global: [] } } },
    readTavernSettings: () => ({}),
    updateTavernSettings: async () => ({}),
    async importCard(payload) {
      payloads.push(payload)
      stored.set('cards/星野.json', Buffer.from(payload.b64, 'base64').toString('utf8'))
      return { path: 'cards/星野.json' }
    },
    importPreset: async () => ({}),
    backup: async () => ''
  })
  const preview = await importer.preview(bundle.manifest, bundle.files)
  assert.equal(preview.parts[0].items[0].usable, true)
  const applied = await importer.apply({ manifest: bundle.manifest, files: bundle.files })
  assert.equal(applied.results[0].added, 1)
  assert.equal(payloads[0].kind, 'png')
  assert.equal(payloads[0].name, '星野.png')
  assert.deepEqual(Buffer.from(payloads[0].fileB64, 'base64'), Buffer.from(cardPng))

  const again = await importer.preview(bundle.manifest, bundle.files)
  assert.equal(again.parts[0].items[0].duplicate, true, '再导同一张 PNG 卡识别为重复')
})
