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

  // 跨人物卡的游玩记录仍被拒绝
  await assert.rejects(() => workbench.attachPlayChatDebug('editor', otherCardPlay.sessionId, 2, { replace: true }), /不一致/)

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
})
