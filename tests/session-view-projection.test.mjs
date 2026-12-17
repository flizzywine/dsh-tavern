import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectionFixture } from './fixtures/session-view-projection.mjs'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { sessionViewMessageFields } from '../tavern-plugin/lib/domain/session-view-projection.js'
import { planShowsRow } from '../tavern-plugin/lib/domain/transcript-row-plan.js'
import { createOptionalStage } from '../tavern-plugin/lib/optional-stage.js'

test('会话视图在舞台模块关闭时仍识别舞台卡，兼容旧卡开关', async () => {
  let extension
  const stage = await createOptionalStage({
    readCardWorkspace: async () => ({ raw: { extensions: { dsh_tavern: extension } } })
  }, { enabled: false })
  const f = projectionFixture({ readCardStageMode: stage.assets.cardStageMode })
  for (const [settings, isStageCard] of [
    [undefined, false],
    [{ enabled: true }, true],
    [{ dialogue: true, stage: true }, true],
    [{ dialogue: true, stage: false }, false],
    [{ enabled: false, dialogue: true, stage: true }, false]
  ]) {
    extension = { assetBindings: { boundPackIds: [] }, stage: settings }
    const view = await f.projection.project.full(f.chat)
    assert.deepEqual(view.stage, { dialogue: false, stage: false, isStageCard }, JSON.stringify(settings))
  }
})

test('pure xiaobaix-tasks cards keep the helper runtime enabled from live card extensions', async () => {
  const tasks = { tasks: [{ id: 'ruby-analysis', name: 'RUBY分析', triggerTiming: 'chat_changed', interval: 1, commands: '// analysis' }] }
  const f = projectionFixture({
    readCardExtensions: async () => ({
      regexScripts: [],
      helperScripts: [],
      otherExtensions: [{ name: 'xiaobaix-tasks', text: JSON.stringify(tasks) }],
      xiaobaixTasks: tasks,
    }),
  })
  const view = await f.projection.project.full({
    ...f.chat,
    mvu: { enabled: false },
    cardDefinitionSnapshot: undefined,
  })
  assert.ok(view.tavernHelper)
  assert.deepEqual(JSON.parse(JSON.stringify(view.tavernHelper.xiaobaixTasks)), JSON.parse(JSON.stringify(tasks)))
  assert.deepEqual(view.tavernHelperScripts, [])
})

for (const projected of [false, true]) test('cold bounded view preserves plugin output; dual projection=' + projected, async t => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-output-view-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const f = projectionFixture({ readCardExtensions: async () => ({ helperScripts: [], regexScripts: [{
    id: 'non-idempotent', findRegex: '/正文/g', replaceString: '再次处理正文',
    placement: [2], markdownOnly: true, promptOnly: false
  }] }) })
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true }) })
  await persistence.write({ ...f.chat, _storageRevision: undefined, messages: [f.chat.messages[0],
    { role: 'assistant', turn: 2, sourceText: '已处理正文', projectionText: '已处理正文', text: '已处理正文',
      bodyRegenerationProcessed: true, ...(projected ? { bodyPluginProjection: true, displayText: '显示正文' } : {}) }
  ] })
  // Construct a fresh storage reader, as on a reopen: no complete in-memory
  // message can supply fields omitted from the bounded read contract.
  const cold = createChatJournalStore({ dataRoot: root })
  const window = await cold.readWindow(f.chat.id, { limit: 1, requirePartial: true, messageFields: sessionViewMessageFields })
  assert.equal(window.chat.messages[0].bodyRegenerationProcessed, true)
  const view = await f.projection.project.opening(window)
  assert.equal(view.replyProjections[0].text, projected ? '显示正文' : '已处理正文')
  // The rule is active for ordinary replies; only already processed output
  // bypasses it, including after opening the persisted bounded history page.
  const ordinary = await f.projection.project.full({ ...f.chat, id: 'ordinary',
    messages: [{ role: 'assistant', turn: 2, sourceText: '已处理正文', projectionText: '已处理正文', text: '已处理正文' }] })
  assert.equal(ordinary.replyProjections[0].text, '已处理再次处理正文')
})

test('全量、缓存、脏读写与状态投影视图一致暴露 storageRevision 与生成中的最新阻尼裁定', async () => {
  const { projectChatSessionState } = await import('../tavern-plugin/lib/domain/chat-session-state.js')
  const f = projectionFixture()
  const outcomeFloor = { mode: 'balanced', judgeMode: 'roleplay', rulingTier: 'resist_pushback', leverageScore: 0.7, clampedCount: 1, clampedKeys: [], evaluatedAt: 1001 }
  const outcomeTail = { mode: 'balanced', judgeMode: 'author', rulingTier: 'full_accept', leverageScore: 1.5, clampedCount: 0, clampedKeys: [], evaluatedAt: 1002 }

  const regeneratingFloorChat = {
    ...f.chat,
    _storageRevision: 17,
    regenInProgress: true,
    regenRecovery: {
      targetMessageUid: 'uid-floor-2',
      candidateFrame: { source: { narrativeDamperOutcome: outcomeFloor } }
    }
  }
  const projectedFloor = projectChatSessionState(regeneratingFloorChat)
  const fullView = await f.projection.project.full(projectedFloor)
  assert.equal(fullView.storageRevision, 17)
  assert.equal(fullView.streamingMessageUid, 'uid-floor-2')
  assert.equal(fullView.streamingStoryTurn, null)
  assert.deepEqual(fullView.streamingDamperOutcome, outcomeFloor)

  const cachedView = await f.projection.project.cached(projectedFloor, fullView, { busy: true, phase: 'running' })
  assert.equal(cachedView.storageRevision, 17)
  assert.deepEqual(cachedView.streamingDamperOutcome, outcomeFloor)

  const dirtyView = await f.projection.project.dirty({
    ...regeneratingFloorChat,
    _storageRevision: 18,
    regenRecovery: { unansweredTail: true, storyTurn: 5, damperOutcome: outcomeTail }
  }, fullView, new Set(), { busy: true, phase: 'running' }, { layoutChanged: false })
  assert.equal(dirtyView.storageRevision, 18)
  assert.equal(dirtyView.streamingMessageUid, null)
  assert.equal(dirtyView.streamingStoryTurn, 5)
  assert.deepEqual(dirtyView.streamingDamperOutcome, outcomeTail)

  const storyView = await f.projection.project.story({
    chat: regeneratingFloorChat,
    revision: 17, from: 0, to: 0, messageCount: 0,
    storyTranscript: { source: 'story', revision: 17, from: 0, to: 0, messageCount: 0, floorCount: 0, floorOffset: 0, messages: [] }
  })
  assert.equal(storyView.storageRevision, 17)
  assert.deepEqual(storyView.streamingDamperOutcome, outcomeFloor)

  const settledProjected = projectChatSessionState({
    ...regeneratingFloorChat,
    regenInProgress: false,
    _storageRevision: 19
  })
  assert.equal(settledProjected.regenRecovery, undefined)
  const settledView = await f.projection.project.full(settledProjected)
  assert.equal(settledView.storageRevision, 19)
  assert.equal(settledView.streamingDamperOutcome, null)
  assert.equal(settledView.streamingMessageUid, null)
  assert.equal(settledView.streamingStoryTurn, null)
})

test('游玩模式下线 transcript-row-plan，视图状态与流式定位完全基于权威 Chat 派生', async () => {
  let evidenceCalls = 0
  const f = projectionFixture({ sessionDebugEvidence: () => { evidenceCalls++; return { loaded: false, events: [], nodes: [] } } })
  const chat = { ...f.chat, regenInProgress: true, regenRecovery: { id: 'op', phase: 'prepared', temporaryReplacingTurn: 1 },
    messages: [
      { role: 'assistant', turn: 1, greeting: true, messageUid: 'uid-open', text: '开场白' },
      { role: 'user', turn: 2, text: '推门' },
      { role: 'assistant', turn: 2, messageUid: 'uid-floor-2', text: '旧正文' }
    ] }
  const view = await f.projection.project.full(chat)
  assert.equal(evidenceCalls, 0, '游玩模式全量视图不得扫描原生 sessionDebugEvidence')
  assert.equal(view.transcriptTurns, null, '游玩模式下线 transcriptTurns')
  assert.equal(view.transcriptFrom, null, '游玩模式下线 transcriptFrom')
  assert.deepEqual(view.replacingDshTurns, [1], '生成中的恢复标记仍透出')
  assert.equal(view.canRollback, true, '有已提交剧情楼层即可回退，不依赖原生 surface')
  assert.equal(view.latestAssistantMessageId, 'uid-floor-2')
  assert.deepEqual(view.forkTurnsByMessageId, { 'uid-floor-2': 2 })

  // 普通新回合准备阶段写入尾部 placeholder 行时同步暴露 streamingMessageUid
  const normalStreaming = await f.projection.project.full({
    ...chat,
    regenInProgress: false,
    regenRecovery: undefined,
    messages: [
      ...chat.messages,
      { role: 'user', turn: 3, text: '继续前行' },
      { role: 'assistant', turn: 3, messageUid: 'uid-placeholder-3', placeholder: true, text: '' }
    ]
  })
  assert.equal(normalStreaming.streamingMessageUid, 'uid-placeholder-3')
  assert.equal(normalStreaming.streamingStoryTurn, 3)

  // 生成结束后恢复默认显示
  const settled = await f.projection.project.full({ ...chat, regenInProgress: false })
  assert.deepEqual(settled.replacingDshTurns ?? [], [], '成功提交后不再保留替换标记')
  const failed = await f.projection.project.full({ ...chat, regenInProgress: false,
    failedRegenerationTarget: { dshTurn: 1, assistant: { messageUid: 'uid-old' } } })
  assert.deepEqual(failed.replacingDshTurns, [1], '失败后仍保留失败重生成目标标记')
})

test('sessionProjection.visibility 导出并与 mvuVisibilityByCardPath 及 chat 回退保持一致 (#1963)', async () => {
  let cardVisibility = null
  const f = projectionFixture({
    readCardExtensions: async () => ({ regexScripts: [], helperScripts: [], mvuVisibility: cardVisibility })
  })
  assert.equal(typeof f.projection.visibility, 'function')

  // 无卡级 mvuVisibility 且 chat 未携带时安全返回 null，不抛 TypeError
  assert.equal(f.projection.visibility(f.chat), null)
  assert.equal(f.projection.visibility(null), null)
  assert.equal(f.projection.visibility(undefined), null)

  // 无卡级缓存时按 chat.mvuVisibility -> chat.mvu.visibility 回退
  const chatLevel = { '/关系/好感度': 'masked' }
  const legacyMvuLevel = { '/关系/暗恋度': 'trend' }
  assert.deepEqual(f.projection.visibility({ ...f.chat, mvuVisibility: chatLevel, mvu: { enabled: true, visibility: legacyMvuLevel } }), chatLevel)
  assert.deepEqual(f.projection.visibility({ ...f.chat, mvu: { enabled: true, visibility: legacyMvuLevel } }), legacyMvuLevel)

  // 视图投影读取到卡级 mvuVisibility 后，visibility() 立即返回缓存值并与 sessionStateView 回执脱敏一致
  cardVisibility = { '/全局/黑化值': { mode: 'masked', placeholder: '未知' } }
  const chatWithReceipt = {
    ...f.chat,
    mvuVisibility: chatLevel,
    messages: [
      f.chat.messages[0],
      {
        role: 'assistant', turn: 2, text: '第二回合',
        mvu: { receipt: { version: 1, status: 'updated', summary: '', changes: [{ operation: 'set', path: '/stat_data/全局/黑化值', before: '10', after: '30' }], sideEffects: [] } }
      }
    ]
  }
  const fullView = await f.projection.project.full(chatWithReceipt)
  assert.deepEqual(f.projection.visibility(chatWithReceipt), cardVisibility)
  const receiptRow = fullView.mvuReceipts.find(item => item.turn === 2)
  assert.equal(receiptRow?.receipt?.changes?.[0]?.after, '未知')

  // 卡级 mvuVisibility 清空后，缓存移除并恢复回退到 chat 字段或 null
  cardVisibility = null
  await f.projection.project.full({ ...f.chat, _storageRevision: 2 })
  assert.equal(f.projection.visibility(f.chat), null)
  assert.deepEqual(f.projection.visibility({ ...f.chat, mvuVisibility: chatLevel }), chatLevel)
})

test('所有宿主与域模块调用的 sessionProjection 成员均已导出', async () => {
  const f = projectionFixture()
  const files = [
    '../tavern-plugin/lib/index.js',
    '../tavern-plugin/lib/domain/tavern-log-export.js'
  ]
  const referenced = new Set()
  for (const rel of files) {
    const source = await readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
    for (const match of source.matchAll(/\bsessionProjection\.([A-Za-z_$][\w$]*)/g)) {
      referenced.add(match[1])
    }
  }
  assert.ok(referenced.has('visibility'), '宿主调用包含 sessionProjection.visibility')
  for (const member of referenced) {
    assert.notEqual(f.projection[member], undefined, `sessionProjection.${member} 必须已导出`)
  }
})
