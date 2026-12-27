import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerPlayChatTool } from '../tavern-plugin/lib/tools/play-chat.js'
import { createPlayChatDebugReference, readPlayChatDebugTurn } from '../tavern-plugin/lib/domain/play-chat-debug.js'
import { createWorkbenchResources } from '../tavern-plugin/lib/domain/workbench-resources.js'

function chats() {
  const source = {
    id: 'chat-play', mode: 'story', cardPath: 'cards/校园.json', cardName: '校园',
    sessionId: 'session-foreground', cardContextSnapshot: '人物卡快照', cardContextSnapshotVersion: 3, updatedAt: 123,
    timeline: { participants: { background: { sessionId: 'session-background' } }, operations: [{ kind: 'settle', turn: 2 }] },
    lastSettle: { turn: 2, status: 'completed' }, candidates: { turn: 2, items: ['A', 'B'] },
    messages: [
      { role: 'assistant', text: '开场', sourceText: '开场', turn: 1, greeting: true },
      { role: 'user', text: '走进教室' },
      { role: 'assistant', text: 'Session 正文', sourceText: '模型原文', displayText: '<div>展示</div>', projectionWarnings: ['旧警告'], turn: 2,
        displayRuntime: { frames: [{ partIndex: 0, captureKind: 'live', dom: '<div>实际 DOM</div>', console: [{ level: 'warn', args: ['警告'] }], network: [{ method: 'GET', url: 'https://example.com/a', status: 200 }] }] } }
    ]
  }
  const editor = { id: 'chat-editor', mode: 'card', cardPath: 'cards/校园.json', workspace: { mountedResources: [] } }
  return { source, editor }
}

test('工作台挂载游玩诊断后发布资源绑定、会话上下文和诊断摘要', async t => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-resources-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { source, editor } = chats()
  const writes = []
  const workbench = createWorkbenchResources({
    root,
    listCards: async () => [{ path: source.cardPath, name: source.cardName, script: { path: 'materials/校园.txt' } }],
    fileResources: { worldBookBindingForCard: async () => ({ path: 'worldbooks/校园.json' }) },
    readChat: async id => id === source.id ? source : undefined,
    chatForSession: async id => id === 'editor' ? editor : id === source.sessionId ? source : undefined,
    writeChat: async (chat, meta) => writes.push([chat.id, meta.source])
  })
  const attachment = await workbench.attachPlayChatDebug('editor', source.sessionId, 2)
  await workbench.attachPlayChatDebug('editor', source.sessionId, 2)
  assert.deepEqual(writes, [[editor.id, 'play-chat.attach'], [editor.id, 'play-chat.attach']])
  assert.equal(editor.workspace.mountedResources.length, 1)
  assert.equal(await workbench.publishResourceWorkspace(source.sessionId, source), null)
  const projection = await workbench.publishResourceWorkspace('editor', editor)
  const read = async relative => JSON.parse(await readFile(join(root, relative), 'utf8'))
  assert.equal((await read(projection.contextPath)).playChats[0].path, attachment.path)
  assert.equal((await read(projection.bindingsPath)).cards[0].script.path, 'materials/校园.txt')
  const [diagnostic] = (await read(projection.diagnosticsPath)).items
  assert.equal(diagnostic.status, 'available')
  assert.equal(diagnostic.turn, 2)
})

test('初始概览提供本局预设和完整上下文查询入口，分页保留大字段并隐藏凭据', () => {
  const { source, editor } = chats()
  source.runtimePresetSnapshot = { presetName: '测试预设', presetPath: 'presets/test.json', front: 'x'.repeat(14000), regexScripts: [{ id: 'preset-rule' }] }
  source.variables = { nested: { apiKey: 'private-key', state: { a: { b: { c: { d: { value: '完整变量' } } } } } } }
  const ref = createPlayChatDebugReference(editor, source)
  const read = (layer, offset = 1) => readPlayChatDebugTurn(editor, source, ref, { layer, offset, limit: 12000 })
  assert.match(read('overview').text, /测试预设/)
  assert.match(read('overview').text, /context/)
  for (const layer of ['preset', 'context']) {
    let text = '', offset = 1, result
    do { result = read(layer, offset); text += result.text; offset = result.to + 1 } while (!result.done)
    assert.ok(text.includes('x'.repeat(14000)))
    assert.match(text, /preset-rule/)
    assert.doesNotMatch(text, /已截断/)
    if (layer === 'context') {
      assert.match(text, /完整变量/)
      assert.doesNotMatch(text, /private-key/)
      assert.match(text, /已隐藏/)
    }
  }
  const regex = readPlayChatDebugTurn(editor, source, ref, { layer: 'regex' }, null, { regex: [{ id: 'global' }, { id: 'preset-rule' }, { id: 'card' }] })
  assert.match(regex.text, /preset-rule/)
  delete source.runtimePresetSnapshot
  assert.match(read('preset').text, /未保存预设快照/)
})

test('调试工具按全局、预设、卡片顺序重算实际展示', async () => {
  const { source, editor } = chats()
  editor.workspace.mountedResources = [createPlayChatDebugReference(editor, source)]
  const rule = (id, from, to) => ({ id, name: id, findRegex: from, replaceString: to, placement: [2], enabled: true, markdownOnly: true })
  const global = rule('global', '模型原文', 'global-output')
  const preset = rule('preset', 'global-output', 'preset-output')
  const card = rule('card', 'preset-output', '完整组合结果')
  source.runtimePresetSnapshot = { regexScripts: [preset] }
  let tool
  registerPlayChatTool({
    tools: { register(value) { tool = value } }, str: value => String(value || ''),
    chatForSession: async () => editor, readChat: async () => source,
    readCardExtensions: async () => ({ regexScripts: [global, card], globalRegexScripts: [global] }),
    sessionDebugEvidence: () => ({ loaded: false }), modelRequestLog: { evidence: async () => ({ requests: [] }) }
  })
  const regex = await tool.execute({ layer: 'regex' }, {})
  assert.deepEqual(JSON.parse(regex.text.slice(regex.text.indexOf('\n') + 1)).map(rule => rule.id), ['global', 'preset', 'card'])
  const display = await tool.execute({ layer: 'display' }, {})
  assert.equal(display.text, '完整组合结果')
  const diagnostics = await tool.execute({ layer: 'diagnostics' }, {})
  assert.match(diagnostics.text, /preset/)
})

test('工作台换绑游玩记录时替换旧引用并立即刷新投影，同时保留其他挂载资源', async t => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-rebind-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { source: oldPlay, editor } = chats()
  const newPlay = {
    ...oldPlay,
    id: 'chat-play-2',
    sessionId: 'session-foreground-2',
    updatedAt: 456,
    messages: [
      { role: 'assistant', text: '新开场', sourceText: '新开场', turn: 1, greeting: true },
      { role: 'user', text: '重新测试' },
      { role: 'assistant', text: '新局正文', sourceText: '新局原文', displayText: '<div>新局展示</div>', turn: 2 }
    ]
  }
  const otherCardPlay = { ...newPlay, id: 'chat-other-card', sessionId: 'session-other-card', cardPath: 'cards/其他.json', cardName: '其他' }
  editor.workspace.mountedResources = [{ kind: 'script', path: 'materials/校园.txt' }]
  let oldDeleted = false
  const workbench = createWorkbenchResources({
    root,
    listCards: async () => [{ path: oldPlay.cardPath, name: oldPlay.cardName, script: { path: 'materials/校园.txt' } }],
    fileResources: { worldBookBindingForCard: async () => ({ path: 'worldbooks/校园.json' }) },
    readChat: async id => id === oldPlay.id ? (oldDeleted ? undefined : oldPlay) : id === newPlay.id ? newPlay : undefined,
    chatForSession: async id => id === 'editor' ? editor : id === oldPlay.sessionId ? oldPlay : id === newPlay.sessionId ? newPlay : id === otherCardPlay.sessionId ? otherCardPlay : undefined,
    writeChat: async () => {}
  })
  const first = await workbench.attachPlayChatDebug('editor', oldPlay.sessionId, 2)
  assert.equal(editor.workspace.mountedResources.length, 2)
  assert.equal(editor.workspace.mountedResources[1].path, first.path)

  // 旧游玩记录失效后，用 replace: true 换绑到同卡新游玩记录
  oldDeleted = true
  const second = await workbench.attachPlayChatDebug('editor', newPlay.sessionId, 2, { replace: true })
  assert.equal(editor.workspace.mountedResources.length, 2)
  assert.equal(editor.workspace.mountedResources[0].kind, 'script')
  assert.equal(editor.workspace.mountedResources[1].path, second.path)

  // 换绑后投影立即更新，不再残留旧的 missing 引用
  const projection = await workbench.publishResourceWorkspace('editor', editor)
  const read = async relative => JSON.parse(await readFile(join(root, relative), 'utf8'))
  assert.deepEqual((await read(projection.contextPath)).playChats.map(item => item.path), [second.path])
  const diagnostics = (await read(projection.diagnosticsPath)).items
  assert.equal(diagnostics.length, 1)
  assert.equal(diagnostics[0].chatId, newPlay.id)
  assert.equal(diagnostics[0].status, 'available')

  // 跨人物卡的游玩记录允许关联（用于跨卡分析剧情、演化新卡），并在引用中记录来源人物卡
  const cross = await workbench.attachPlayChatDebug('editor', otherCardPlay.sessionId, 2, { replace: true, title: '跨卡参考局' })
  assert.equal(cross.chatId, otherCardPlay.id)
  assert.equal(cross.cardPath, otherCardPlay.cardPath)
  assert.equal(cross.title, '跨卡参考局')
  assert.equal(editor.workspace.mountedResources.length, 2)
  assert.equal(editor.workspace.mountedResources[0].kind, 'script')
  assert.equal(editor.workspace.mountedResources[1].chatId, otherCardPlay.id)

  // 重新换绑回 newPlay，再验证 detachPlayChat 会移除游玩记录并保留其他挂载资源
  await workbench.attachPlayChatDebug('editor', newPlay.sessionId, 2, { replace: true })

  // 换绑后 tavern_read_play_chat 不传 ref 直接命中新局
  let tool
  registerPlayChatTool({
    tools: { register(value) { tool = value } }, str: value => String(value || ''),
    chatForSession: async () => editor,
    readChat: async id => id === newPlay.id ? newPlay : undefined,
    readCardExtensions: async () => ({ regexScripts: [], globalRegexScripts: [] }),
    sessionDebugEvidence: () => ({ loaded: false }),
    modelRequestLog: { evidence: async () => ({ requests: [] }) }
  })
  const sessionLayer = await tool.execute({ layer: 'session' }, {})
  assert.equal(sessionLayer.chatId, newPlay.id)
  assert.equal(sessionLayer.text, '新局正文')

  const detached = await workbench.detachPlayChat('editor')
  assert.equal(detached.detached, true)
  assert.equal(editor.workspace.mountedResources.length, 1)
  assert.equal(editor.workspace.mountedResources[0].kind, 'script')
})

test('卡片工作台关联游玩对话的 Guide 队列读写与上下文格式化', async () => {
  const { applyGuideQueueAction, formatLinkedPlayChatContext, guideSectionForChatTurn, inspectGuideQueue } = await import('../tavern-plugin/lib/domain/director-guide-queue.js')
  const { registerDirectorGuideTools } = await import('../tavern-plugin/lib/tools/director-guide.js')
  const { source, editor } = chats()
  editor.workspace.mountedResources = [createPlayChatDebugReference(editor, source, 2, { title: '校园日常' })]

  const added = applyGuideQueueAction(source, null, { action: 'append', items: ['雨停后去天台谈心', '第二天社团招新'] })
  assert.equal(added.ok, true)
  source.directorGuideQueue = added.queue
  assert.match(guideSectionForChatTurn(source, source.directorGuideQueue, 3), /雨停后去天台谈心/)

  const inserted = applyGuideQueueAction(source, source.directorGuideQueue, { action: 'insert', position: 1, items: ['先在走廊撞见旧友'] })
  assert.equal(inserted.ok, true)
  source.directorGuideQueue = inserted.queue
  assert.deepEqual(inspectGuideQueue(source).pending, ['先在走廊撞见旧友', '雨停后去天台谈心', '第二天社团招新'])

  const context = formatLinkedPlayChatContext({ sourceChat: source, editorChat: editor, sessionTitle: '校园日常' })
  assert.match(context, /校园日常/)
  assert.match(context, /Session 正文/)
  assert.match(context, /先在走廊撞见旧友/)
  assert.match(context, /tavern_recall_history/)
  assert.match(context, /tavern_set_guide/)

  const registered = new Map()
  registerDirectorGuideTools({
    chatForSession: async () => editor,
    resolveLinkedPlayChat: async () => source,
    getGuideQueue: async () => inspectGuideQueue(source),
    editGuideQueue: async (_id, args) => {
      const res = applyGuideQueueAction(source, source.directorGuideQueue, args)
      if (res.ok) source.directorGuideQueue = res.queue
      return res
    },
    tools: { register(def) { registered.set(def.name, def) } }
  })
  const got = await registered.get('tavern_get_guide').execute({ position: 1 }, {})
  assert.equal(got.ok, true)
  assert.match(got.text, /先在走廊撞见旧友/)
  const removed = await registered.get('tavern_set_guide').execute({ action: 'remove', position: 1 }, {})
  assert.equal(removed.ok, true)
  assert.deepEqual(inspectGuideQueue(source).pending, ['雨停后去天台谈心', '第二天社团招新'])
})

test('卡片工作台通过 tavern_edit_play_story 事后局部修订或整轮重写关联对局正文', async () => {
  const { registerDirectorGuideTools } = await import('../tavern-plugin/lib/tools/director-guide.js')
  const { source, editor } = chats()
  editor.workspace.mountedResources = [createPlayChatDebugReference(editor, source, 2, { title: '校园日常' })]

  const savedCalls = []
  const timelineEvents = []
  const currentTexts = ['她推开教室门，看见窗外正下着细雨。']
  source._storageRevision = 7
  const registered = new Map()
  registerDirectorGuideTools({
    chatForSession: async () => editor,
    resolveLinkedPlayChat: async () => source,
    getGuideQueue: async () => ({ used: [], pending: [], currentTurn: 2 }),
    editGuideQueue: async () => ({ ok: true, pending: [], currentTurn: 2, summary: '' }),
    bodyEditor: {
      async read(_sessionId, { messageIndex, revision }) {
        assert.equal(revision, 7)
        return { messageIndex, revision, token: 'tok-1', turn: 2, parts: [{ kind: 'text', text: currentTexts[0] }] }
      },
      async save(_sessionId, payload) {
        assert.equal(payload.revision, 7)
        savedCalls.push(payload)
        currentTexts[0] = payload.texts[0]
        return { ok: true }
      }
    },
    notifyPluginTimeline: (sessionId, kind, detail) => timelineEvents.push([sessionId, kind, detail]),
    tools: { register(def) { registered.set(def.name, def) } }
  })

  const editTool = registered.get('tavern_edit_play_story')
  const partial = await editTool.execute({
    turn: 2,
    replacements: [{ oldText: '正下着细雨', newText: '夕阳斜照在课桌上' }]
  }, {})
  assert.equal(partial.ok, true)
  assert.match(partial.text, /局部修订 1 处/)
  assert.equal(currentTexts[0], '她推开教室门，看见窗外夕阳斜照在课桌上。')
  assert.equal(savedCalls[0].messageIndex, 2)
  assert.deepEqual(timelineEvents, [[source.sessionId, 'edit', { turn: 2 }]])

  const miss = await editTool.execute({
    turn: 2,
    replacements: [{ oldText: '不存在的句子', newText: 'x' }]
  }, {})
  assert.equal(miss.ok, false)
  assert.match(miss.text, /未找到匹配片段/)

  const rewrite = await editTool.execute({
    turn: 2,
    text: '走廊尽头传来下课铃声，她轻轻合上了笔记本。'
  }, {})
  assert.equal(rewrite.ok, true)
  assert.match(rewrite.text, /整轮重写/)
  assert.equal(currentTexts[0], '走廊尽头传来下课铃声，她轻轻合上了笔记本。')
})

test('tavern_edit_play_story 支持带段号读取、按段号/首尾锚点/空白容错局部替换，并拦截跨 HTML 边界', async () => {
  const { registerDirectorGuideTools } = await import('../tavern-plugin/lib/tools/director-guide.js')
  const { source, editor } = chats()
  editor.workspace.mountedResources = [createPlayChatDebugReference(editor, source, 2, { title: '长文修订测试' })]
  source._storageRevision = 12

  const partsState = [
    [
      '第一段：雨夜站台。',
      '“你终于来了。”她轻声说道。',
      '第三段：时钟指向十一点半，  \r\n远处的列车鸣笛声穿过潮湿空气。',
      '“你终于来了。”她轻声说道。'
    ].join('\n\n'),
    '状态栏之后的正文：他接过旧钥匙。'
  ]
  const registered = new Map()
  registerDirectorGuideTools({
    chatForSession: async () => editor,
    resolveLinkedPlayChat: async () => source,
    getGuideQueue: async () => ({ used: [], pending: [], currentTurn: 2 }),
    editGuideQueue: async () => ({ ok: true, pending: [], currentTurn: 2, summary: '' }),
    bodyEditor: {
      async read(_sessionId, { messageIndex, revision }) {
        return {
          messageIndex,
          revision,
          token: 'tok-2',
          turn: 2,
          parts: [
            { kind: 'text', text: partsState[0] },
            { kind: 'html' },
            { kind: 'text', text: partsState[1] }
          ]
        }
      },
      async save(_sessionId, payload) {
        partsState[0] = payload.texts[0]
        partsState[1] = payload.texts[1]
        return { ok: true }
      }
    },
    tools: { register(def) { registered.set(def.name, def) } }
  })

  const editTool = registered.get('tavern_edit_play_story')

  // 1) 带段号按关键词定位读取
  const readHit = await editTool.execute({ action: 'read', turn: 2, query: '十一点半' }, {})
  assert.equal(readHit.ok, true)
  assert.match(readHit.text, /\[P3\]/)

  // 2) 重复台词按段号精准只改 [P5]（因为第3句含 \r\n 拆成 [P3][P4]）
  const byPara = await editTool.execute({
    action: 'edit',
    turn: 2,
    replacements: [{ paragraph: 5, newText: '“我就知道你会来。”她抬头微笑。' }]
  }, {})
  assert.equal(byPara.ok, true)
  assert.match(byPara.text, /\[P5\]/)
  assert.match(partsState[0], /“你终于来了。”她轻声说道。[\s\S]*“我就知道你会来。”她抬头微笑。/)

  // 3) 忽略空白漂移的唯一局部替换 + 首尾锚点替换
  const byDriftAndAnchor = await editTool.execute({
    action: 'edit',
    turn: 2,
    replacements: [
      { oldText: '时钟指向十一点半，远处的列车鸣笛声', newText: '时钟指向午夜，远处的汽笛声' },
      { startText: '状态栏之后的', endText: '旧钥匙。', newText: '状态栏之后的正文：他紧紧握住了那把旧钥匙。' }
    ]
  }, {})
  assert.equal(byDriftAndAnchor.ok, true)
  assert.match(partsState[0], /时钟指向午夜，远处的汽笛声穿过潮湿空气。/)
  assert.equal(partsState[1], '状态栏之后的正文：他紧紧握住了那把旧钥匙。')

  // 4) 跨 HTML 边界必须安全拦截（此时 [P1]..[P4] 在前，[P5] 在 HTML 后）
  const crossHtml = await editTool.execute({
    action: 'edit',
    turn: 2,
    replacements: [{ startParagraph: 4, endParagraph: 5, newText: '非法跨块' }]
  }, {})
  assert.equal(crossHtml.ok, false)
  assert.match(crossHtml.text, /HTML/)
})

test('公共 text-patch 接入世界书 tavern_lorebook 与人物卡 tavern_read_card / tavern_update_card 局部修订', async () => {
  const { registerWorldbookTools } = await import('../tavern-plugin/lib/tools/worldbook.js')
  const { registerCardReadingTools } = await import('../tavern-plugin/lib/tools/card-reading.js')
  const { registerCardEditingTools } = await import('../tavern-plugin/lib/tools/card-editing.js')

  const editorChat = { id: 'chat-wb', mode: 'card', cardPath: 'cards/学院.json', workspace: { mountedResources: [] } }
  const wbEntry = {
    ref: 'entry:0',
    comment: '学院设定集',
    constant: true,
    content: [
      '第一条：学院位于山顶。',
      '第二条：学生分为三院，彼此竞争。',
      '第三条：夜晚十点后禁止出入禁林。'
    ].join('\n\n')
  }
  const wbTools = new Map()
  registerWorldbookTools({
    chatForSession: async () => editorChat,
    checkCard: async () => ({ valid: true, errors: [], warnings: [] }),
    readChatCard: async () => ({ name: '学院', character_book: { entries: [wbEntry] } }),
    str: v => (v == null ? '' : String(v)),
    tools: { register(def) { wbTools.set(def.name, def) } },
    worldBooks: {
      async get() { return { view: { displayName: '学院世界书', entryCount: 1, entries: [wbEntry] } } },
      async bound() { return { source: { kind: 'card', cardPath: 'cards/学院.json' }, view: { displayName: '学院世界书', entryCount: 1, entries: [wbEntry] } } },
      async update(_source, request) {
        const op = request.operations[0]
        if (op?.patch?.content !== undefined) wbEntry.content = op.patch.content
        return { view: { displayName: '学院世界书', entryCount: 1, entries: [wbEntry] } }
      }
    }
  })

  const lorebook = wbTools.get('tavern_lorebook')
  const wbRead = await lorebook.execute({ action: 'read', ref: 'entry:0', numbered: true }, {})
  assert.match(wbRead.text, /\[P1\] 第一条/)
  assert.match(wbRead.text, /\[P3\] 第三条/)

  const wbUpdate = await lorebook.execute({
    action: 'update',
    path: 'cards/学院.json',
    operations: [{
      op: 'update',
      ref: 'entry:0',
      contentEdits: [{ paragraph: 2, newText: '第二条：学生分为四院，每季度举办大比。' }]
    }]
  }, {})
  assert.match(wbUpdate.text, /entry:0 \[P2\]/)
  assert.match(wbEntry.content, /第一条：学院位于山顶。/)
  assert.match(wbEntry.content, /第二条：学生分为四院，每季度举办大比。/)
  assert.match(wbEntry.content, /第三条：夜晚十点后禁止出入禁林。/)

  const cardState = {
    name: '林雾',
    description: '外貌：黑发。\n\n性格：冷淡。\n\n秘密：其实是旧王室后裔。',
    first_mes: '雨落下来。\n\n她撑开黑伞，看着十六岁的少年。\n\n远处钟声响起。',
    alternate_greetings: ['备用开场一。\n\n午后的图书馆很安静。']
  }
  const cardTools = new Map()
  registerCardReadingTools({
    cardMemory: {},
    cardPreparation: { raw: c => c, present: ({ card }) => card },
    checkCard: async () => ({ valid: true, errors: [], warnings: [] }),
    chatForSession: async () => editorChat,
    fileResources: {},
    readCard: async () => cardState,
    readCardWorkspace: async () => cardState,
    readChatCard: async () => cardState,
    str: v => (v == null ? '' : String(v)),
    tools: { register(def) { cardTools.set(def.name, def) } }
  })
  registerCardEditingTools({
    activeTurnOf: () => 1,
    cardPreparation: { present: ({ card, as }) => { assert.equal(as, 'editable'); return card } },
    chatForSession: async () => editorChat,
    checkCard: async () => ({ valid: true, errors: [], warnings: [] }),
    readCardWorkspace: async () => cardState,
    str: v => (v == null ? '' : String(v)),
    tools: { register(def) { cardTools.set(def.name, def) } },
    turnOrchestrator: {
      async saveChanges({ fields }) {
        Object.assign(cardState, fields)
        return { saved: true, path: 'cards/学院.json', mode: 'card', changed: true, createsCard: false, changedFields: Object.keys(fields || {}) }
      }
    },
    worldBooks: {}
  })

  const readCard = cardTools.get('tavern_read_card')
  const updateCard = cardTools.get('tavern_update_card')
  const readFm = await readCard.execute({ action: 'field', field: 'first_mes', numbered: true }, {})
  assert.match(readFm.text, /\[P2\] 她撑开黑伞/)
  const readAlt = await readCard.execute({ action: 'field', field: 'alternate_greetings', greetingIndex: 0, numbered: true }, {})
  assert.match(readAlt.text, /\[P2\] 午后的图书馆很安静/)

  const patched = await updateCard.execute({
    fieldEdits: [
      { field: 'first_mes', edits: [{ oldText: '十六岁的少年', newText: '十八岁的青年' }] },
      { field: 'description', edits: [{ paragraph: 2, newText: '性格：外冷内热，嘴硬心软。' }] },
      { field: 'alternate_greetings', greetingIndex: 0, edits: [{ paragraph: 2, newText: '黄昏的图书馆只剩窗边一盏灯。' }] }
    ]
  }, {})
  assert.equal(patched.saved, true)
  assert.match(patched.diffSummary, /first_mes/)
  assert.match(patched.diffSummary, /description \[P2\]/)
  assert.match(patched.diffSummary, /alternate_greetings\[0\] \[P2\]/)
  assert.equal(cardState.first_mes, '雨落下来。\n\n她撑开黑伞，看着十八岁的青年。\n\n远处钟声响起。')
  assert.match(cardState.description, /外貌：黑发。[\s\S]*外冷内热，嘴硬心软。[\s\S]*旧王室后裔。/)
  assert.equal(cardState.alternate_greetings[0], '备用开场一。\n\n黄昏的图书馆只剩窗边一盏灯。')
})

test('text-patch 对抗回归：英文词边界保护、endText 重复拦截、首尾空行不占段号、段数变化提醒、insertAfterParagraph 追加', async () => {
  const { applyTextPatches, splitEditableParagraphs } = await import('../tavern-plugin/lib/domain/text-patch.js')

  // F1: startText 唯一但 endText 重复必须报歧义
  const f1 = applyTextPatches('开始A\n第一段\n结束。\n第二段\n结束。', [{ startText: '开始A', endText: '结束。', newText: '替换' }])
  assert.equal(f1.ok, false)
  assert.match(f1.error, /endText/)

  // F2: 英文词边界保护，"a part" 绝不能命中 "apart"，但 "a   \n part" 仍可命中 "a part"
  const f2Miss = applyTextPatches('She stood apart from the crowd.', [{ oldText: 'a part', newText: 'a piece' }])
  assert.equal(f2Miss.ok, false)
  const f2Hit = applyTextPatches('She took a   \n part of it.', [{ oldText: 'a part', newText: 'a piece' }])
  assert.equal(f2Hit.ok, true)
  assert.equal(f2Hit.text, 'She took a piece of it.')

  // F3: 首尾空行不产生幽灵段号，且写回时保留首尾空行
  const f3Doc = '\n\n第一段。\n\n第二段。\n\n'
  assert.equal(splitEditableParagraphs(f3Doc).length, 2)
  const f3Edit = applyTextPatches(f3Doc, [{ paragraph: 1, newText: '修订第一段。' }])
  assert.equal(f3Edit.ok, true)
  assert.equal(f3Edit.text, '\n\n修订第一段。\n\n第二段。\n\n')

  // F4: 段数变化时返回明确提醒
  const f4 = applyTextPatches('段1\n\n段2\n\n段3', [{ paragraph: 2, newText: '段2A\n\n段2B' }])
  assert.equal(f4.ok, true)
  assert.equal(f4.totalParagraphsBefore, 3)
  assert.equal(f4.totalParagraphsAfter, 4)
  assert.ok(f4.diffs.some(line => /总段数已从 3 段变为 4 段/.test(line)))

  // F6: insertAfterParagraph 支持开头(0)与末尾追加，不覆盖已有段落
  const f6 = applyTextPatches('规则1：不能飞行。\n规则2：夜晚消耗双倍体力。', [
    { insertAfterParagraph: 0, newText: '总则：遵守学院法度。' },
    { insertAfterParagraph: 2, newText: '规则3：雨天火系伤害减半。' }
  ])
  assert.equal(f6.ok, true)
  assert.equal(f6.text, '总则：遵守学院法度。\n规则1：不能飞行。\n规则2：夜晚消耗双倍体力。\n规则3：雨天火系伤害减半。')
})
