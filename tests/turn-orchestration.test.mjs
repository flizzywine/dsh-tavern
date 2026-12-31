import { createPlayerActions } from '../tavern-plugin/lib/domain/player-actions.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCardPreparation } from '../tavern-plugin/lib/domain/card-preparation.js'
import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { renderTavernMacros } from '../tavern-plugin/lib/domain/tavern-macro-engine.js'
import { projectReplyLayers } from '../tavern-plugin/lib/domain/reply-presentation.js'
import { createTurnOrchestrator } from '../tavern-plugin/lib/domain/turn-orchestration.js'
import { modTools } from '../tavern-plugin/lib/mod-tools.js'
import { createForegroundFrameBuilder, foregroundFrameText } from '../tavern-plugin/lib/domain/agent-input-frame.js'
import { createContextPlanner } from '../tavern-plugin/lib/domain/context-planner.js'
import { projectRegenerationRequestMessages } from '../tavern-plugin/lib/domain/foreground-orchestration-strategies.js'
import { createForegroundFrameSessionAdapter } from '../tavern-plugin/lib/domain/foreground-frame-session-adapter.js'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { projectChatHistoryMessages } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { applyJsonChangesShared } from '../tavern-plugin/lib/domain/json-mutation.js'

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function script() {
  return {
    title: '银铃', importedAt: 1,
    chunks: [
      { id: 'chunk-1', order: 0, text: '两人在雨夜抵达旅店。' },
      { id: 'chunk-2', order: 1, text: '钟楼传来第三声铃响。' }
    ]
  }
}

function harness(mode, options = {}) {
  const cards = createCardPreparation({ id: () => 'card-1', now: () => 1000 })
  const scripts = createScriptContinuity()
  let cardWorkspace = cards.create({ kind: 'import', payload: options.cardData || { name: '阿芙拉', description: '旧描述' } })
  let card = cards.project(cardWorkspace)
  let chat = {
    id: 'chat-1', cardPath: options.draft ? '' : 'cards/阿芙拉.json', cardName: options.draft ? '卡片工作台' : card.name, mode,
    messages: [], posture: '站在窗边', guides: [], nativeCommits: {},
    ledger: options.ledger || null,
    preparedWorldBookContext: options.preparedWorldBookContext || '',
    webSearchEnabled: options.webSearchEnabled === true,
    runtimePresetSnapshot: clone(options.runtimePresetSnapshot || null),
    macroState: { userName: 'User', local: {}, global: {} },
    scriptState: mode === 'script' ? scripts.start(script(), 0) : null,
    workspace: mode === 'card' ? { mountedResources: [], sourceIds: options.draft ? ['src-1'] : [], draft: { name: '' }, player: '', cursor: 0, prepared: null } : null,
    _storageRevision: 1
  }
  Object.assign(chat, clone(options.chatFields || {}))
  const history = new Map([[1, clone(chat)]])
  const settlements = []
  const createdCards = []
  const updatedCardPaths = []
  const plannerCalls = []
  const timeline = createStoryTimeline({ id: (prefix) => prefix + '-' + Math.random().toString(36).slice(2), now: () => 2000 })
  const store = {
    async chatForSession() { return clone(chat) },
    async readCard() { if (options.brokenCard) throw new SyntaxError('invalid JSON'); return options.draft && !chat.cardPath ? undefined : clone(card) },
    async readCardExtensions() { return clone(options.extensions || { regexScripts: [] }) },
    async readScript() { return mode === 'script' || (mode === 'card' && !options.draft) ? clone(script()) : undefined },
    async readBoundWorldBook() { return clone(options.boundWorldBook || null) },
    async writeChat(value, metadata) {
      const revision = Math.max(0, Number(chat._storageRevision) || 0) + 1
      let next = clone(value)
      if (metadata && metadata.source === 'foreground.commit' && options.autoSettle !== false) {
        const settlement = timeline.apply({ chat: next, intent: { kind: 'agent.begin', role: 'settlement' } })
        next = timeline.complete({
          chat: settlement.chat,
          operationId: settlement.value.operationId,
          basedOn: settlement.value.basedOn,
          outcome: { status: 'success' }
        }).chat
      }
      chat = next
      chat._storageRevision = revision
      value._storageRevision = revision
      history.set(revision, clone(chat))
    },
    async updateChat(_id, mutation, metadata) {
      const next = await mutation(clone(chat))
      if (next !== undefined) await store.writeChat(next, metadata)
      return clone(chat)
    },
    async updateCard(cardId, fields, revision, rawOperations) {
      updatedCardPaths.push(cardId)
      const change = cards.update({ kind: 'card', card: cardWorkspace, patch: fields, revision, rawOperations })
      cardWorkspace = clone(change.card)
      card = clone(change.view)
      return { ...clone(change), card: clone(card) }
    },
    async createCard(_chat, state) {
      cardWorkspace = cards.create({ kind: 'draft', draft: state.draft, player: state.player, sourcePaths: state.sourceIds || state.sourcePaths || [] })
      card = cards.project(cardWorkspace)
      const path = 'cards/' + card.name + '.json'
      card.path = path
      createdCards.push({ path, card: clone(card) })
      return { path, card: clone(card) }
    },
    ...(options.storeExtras ? options.storeExtras({ getChat: () => chat, setChat: next => { chat = clone(next) } }) : {})
  }
  const orchestrator = createTurnOrchestrator({
    playerActions: options.playerActions,
    bodyGeneration: async () => options.bodyGeneration || { mode: 'host' },
    storyToolCall: typeof options.storyToolCall === 'function' ? options.storyToolCall : async chat => typeof chat?.storyOutputToolCall === 'boolean' ? chat.storyOutputToolCall : options.storyToolCall === true,
    modEnabled: async (modId, cardPath) => (options.enabledMods || []).includes(modId) && cardPath === 'cards/阿芙拉.json',
    modTools,
    storyInputToolCall: async () => options.storyInputToolCall === true,
    store,
    planner: {
      async plan(input) {
        plannerCalls.push(clone(input))
        if (options.planner) return options.planner.plan(input)
        return {
          text: 'context:' + input.purpose,
          sections: input.purpose === 'body' && Array.isArray(options.plannerSections) ? clone(options.plannerSections) : undefined
        }
      }
    },
    worldBookRecall: options.worldBookRecall,
    scripts,
    timeline,
    frameBuilder: createForegroundFrameBuilder(),
    cards,
    workspace: {
      async prepare(value, turn) {
        value.workspace.prepared = { nativeTurn: turn, cursorBefore: value.workspace.cursor, total: 1, window: [{ title: '素材', text: '拔剑。' }] }
        return value.workspace.prepared
      },
      commit(value, turn) {
        if (value.workspace.prepared && value.workspace.prepared.nativeTurn === turn) {
          value.workspace.cursor = 1
          value.workspace.prepared = null
        }
      }
    },
    queueSettlement: (chatId) => settlements.push(chatId),
    renderMacros: options.macros === true ? function (text, value) {
      const result = renderTavernMacros(text, {
        charName: value.cardName,
        userName: value.macroState.userName,
        localVariables: value.macroState.local,
        globalVariables: value.macroState.global
      })
      value.macroState.local = result.localVariables
      value.macroState.global = result.globalVariables
      return result.text
    } : undefined,
    resolvePresetRegexScripts: options.resolvePresetRegexScripts,
    projectUserTemplate: options.projectUserTemplate,
    pluginTurnContext: options.pluginTurnContext,
    activeDamperRuling: options.activeDamperRuling,
    projectReply: projectReplyLayers,
    projectWorldBookTemplates: options.projectWorldBookTemplates,
    projectForegroundWorldbook: options.projectForegroundWorldbook,
    resolvePreset: options.resolvePreset,
    foregroundCapabilityUpdate: options.foregroundCapabilityUpdate,
    recordWorldbookRecall: options.recordWorldbookRecall,
    projectScriptPromptWorldbook: options.projectScriptPromptWorldbook,
    shellToolName: options.shellToolName,
    now: () => 2000
  })
  return {
    orchestrator,
    store,
    chat: () => clone(chat),
    card: () => clone(card),
    cardWorkspace: () => clone(cardWorkspace),
    plannerCalls,
    settlements,
    createdCards,
    updatedCardPaths,
    timeline,
    rollback(value = chat) {
      const target = timeline.rollbackTarget({ chat: value })
      const beforeChat = target === null ? undefined : history.get(target.beforeRevision)
      const result = timeline.apply({ chat: clone(value), intent: { kind: 'turn.rollback', beforeChat: clone(beforeChat) } })
      result.chat._storageRevision = Math.max(0, Number(value._storageRevision) || 0) + 1
      return result
    },
    replaceChat(next) { chat = clone(next) }
  }
}

test('连续正文回合的实际 Frame 消息不重复基本信息和常驻世界书', async () => {
  const planner = createContextPlanner({ prompt: () => '正文写作规则' })
  const cardData = { name: '阿芙拉', description: '固定描述', personality: '固定性格', scenario: '固定场景', mes_example: '固定示例', system_prompt: '逐轮系统指令', post_history_instructions: '逐轮历史后指令' }
  for (const mode of ['story', 'script']) {
    const run = harness(mode, { planner, cardData, preparedWorldBookContext: '旧后台召回缓存', projectWorldBookTemplates: async () => ({ context: '本轮动态世界书' }) })
    const prefix = await planner.plan({ purpose: 'play-card-snapshot', card: run.card(), chat: run.chat(), worldBookContext: '固定世界设定', worldBookLabel: '常驻世界书' })
    const adapter = createForegroundFrameSessionAdapter()
    let messages = []
    for (const turn of [2, 3]) {
      const input = { sessionId: 'session-1', turn, userText: '继续' }
      const prepared = await run.orchestrator.prepare(input)
      const text = foregroundFrameText(prepared.frame)
      assert.equal(prepared.frame.context.cardContext, '')
      assert.doesNotMatch(text, /逐轮系统指令/)
      assert.match(text, /逐轮历史后指令/)
      assert.match(text, /本轮动态世界书/)
      assert.doesNotMatch(text, /旧后台召回缓存/)
      // The production Session already owns the opening system snapshot.
      const session = { events: [{ type: 'user/message', data: { id: 'tavern-session-prefix:test', role: 'user', content: [],
        source: { kind: 'plugin', plugin: 'dsh-tavern', form: 'snapshot', sections: [{ name: 'tavern:session-context', text: prefix.text }] } } }] }
      messages = adapter.append({ session, messages, frame: prepared.frame, step: 1 }).messages
      const assistantText = mode === 'story' ? '<style_reference_submit">雨水敲着窗。' : '雨水敲着窗。'
      const saved = await run.orchestrator.finalize({ ...input, assistantText })
      assert.equal(saved.reply.sessionText, '雨水敲着窗。')
      assert.equal(run.chat().messages.at(-1).sourceText, '雨水敲着窗。')
    }
    const historyText = messages.map(message => message.content[0].text).join('\n')
    const requestText = prefix.text + '\n' + historyText
    for (const fixed of ['固定描述', '固定性格', '固定场景', '固定示例', '固定世界设定']) {
      assert.equal(requestText.split(fixed).length - 1, 1)
      assert.ok(!historyText.includes(fixed))
    }
    assert.equal(requestText.split('逐轮系统指令').length - 1, 1)
    assert.doesNotMatch(historyText, /逐轮系统指令/)
    assert.equal(historyText.split('逐轮历史后指令').length - 1, 2)
  }
})

test('重新生成预览按剧情轮号回退并重新准备剧本分块', async () => {
  const run = harness('script')
  const input = { sessionId: 'session-1', turn: 2, userText: '推门' }
  await run.orchestrator.prepare(input)
  await run.orchestrator.finalize({ ...input, assistantText: '旧正文' })
  const committed = run.chat().nativeCommits['2'].scriptReference
  assert.equal(committed.chunkId, 'chunk-1')
  assert.equal(run.chat().scriptState.prepared, null)
  run.plannerCalls.length = 0
  const preview = await run.orchestrator.preview({ sessionId: 'session-1', turn: 3, storyTurn: 2, userText: '推门', requestId: 'regeneration:op-1' })
  // 重新生成第三次尝试改写的是剧情第 2 轮：预览先把那一轮消费的分块退回未消费，
  // 再重新准备同一块，提交时才能按剧情轮号正常推进。
  assert.equal(run.plannerCalls.at(-1).scriptReference.chunkId, 'chunk-1')
  const previewState = preview.frame.source.regenerationState.scriptState
  assert.equal(previewState.cursor, 0)
  assert.equal(previewState.prepared.chunkId, 'chunk-1')
  assert.equal(previewState.prepared.nativeTurn, 2)
  // 预览只改内存态，存档里的进度等到提交才动。
  assert.equal(run.chat().scriptState.cursor, 1)
  assert.equal(run.chat().scriptState.prepared, null)
})

test('重新生成预览在缺少提交账本时按旧帧冻结状态回退剧本', async () => {
  const run = harness('script')
  const input = { sessionId: 'session-1', turn: 2, userText: '推门' }
  await run.orchestrator.prepare(input)
  await run.orchestrator.finalize({ ...input, assistantText: '旧正文' })
  assert.equal(run.chat().scriptState.cursor, 1)
  assert.equal(run.chat().nativeCommits['2'].scriptReference.chunkId, 'chunk-1')
  // 旧存档可能没有 nativeCommits；此时只能靠原轮冻结帧里的准备态找回分块。
  run.replaceChat({ ...run.chat(), nativeCommits: {} })
  run.plannerCalls.length = 0
  const preview = await run.orchestrator.preview({ sessionId: 'session-1', turn: 3, storyTurn: 2,
    userText: '推门', requestId: 'regeneration:op-3' })
  assert.equal(run.plannerCalls.at(-1).scriptReference.chunkId, 'chunk-1')
  const previewState = preview.frame.source.regenerationState.scriptState
  assert.equal(previewState.cursor, 0)
  assert.equal(previewState.prepared.chunkId, 'chunk-1')
  assert.equal(previewState.prepared.nativeTurn, 2)
  assert.equal(run.chat().scriptState.cursor, 1)
})

test('重新生成预览优先使用剧情轮对应的已提交分块', async () => {
  const run = harness('script')
  const input = { sessionId: 'session-1', turn: 2, userText: '推门' }
  await run.orchestrator.prepare(input)
  await run.orchestrator.finalize({ ...input, assistantText: '旧正文' })
  const committed = run.chat().nativeCommits['2'].scriptReference
  // 记账键仍可能是原生轮号；预览的剧情轮号查不到它时，调用方传入的分块提示
  // 必须优先，否则准备侧会取下一块，正文与进度都会错位。
  run.replaceChat({ ...run.chat(), nativeCommits: { 9: { ...run.chat().nativeCommits['2'], turn: 9 } } })
  run.plannerCalls.length = 0
  const preview = await run.orchestrator.preview({ sessionId: 'session-1', turn: 3, storyTurn: 2,
    userText: '推门', requestId: 'regeneration:op-2', priorScriptReference: committed })
  assert.equal(run.plannerCalls.at(-1).scriptReference.chunkId, 'chunk-1')
  const previewState = preview.frame.source.regenerationState.scriptState
  assert.equal(previewState.cursor, 0)
  assert.equal(previewState.prepared.chunkId, 'chunk-1')
  assert.equal(run.chat().scriptState.cursor, 1)
})

test('正文通过宏使用当前玩家称呼，无需额外称呼提示', async () => {
  const planner = createContextPlanner({ prompt: () => '正文写作规则' })
  const cardData = { name: '阿芙拉', post_history_instructions: '让{{user}}留在窗边。' }
  for (const mode of ['story', 'script']) {
    const run = harness(mode, { planner, cardData, macros: true })
    const adapter = createForegroundFrameSessionAdapter()
    let messages = []
    for (const [turn, name] of [[1, '你'], [2, '旅人'], [3, '旅人']]) {
      const chat = run.chat()
      chat.macroState.userName = name
      run.replaceChat(chat)
      const request = { sessionId: 'session-1', turn, userText: '{{user}}走到窗边。' }
      const { frame, userText } = await run.orchestrator.prepare(request)
      assert.equal(userText, `${name}走到窗边。`)
      assert.ok(frame.context.writingRules.includes(`让${name}留在窗边。`))
      messages = adapter.append({ messages, frame, step: 1 }).messages
      await run.orchestrator.finalize({ ...request, userText, assistantText: '雨水敲着窗。' })
    }
    assert.ok(messages.length)
    assert.doesNotMatch(JSON.stringify(messages), /player-identity|player_identity|The current player is/)
  }
})

test('正文请求里的世界书标题提示独立于激活正文', async () => {
  const planner = createContextPlanner({ prompt: () => '正文写作规则' })
  const adapter = createForegroundFrameSessionAdapter()
  const titleHints = '<lorebook_title_hints>\n可能用到的世界书条目：薛姨妈\n</lorebook_title_hints>'
  for (const mode of ['story', 'script']) {
    const run = harness(mode, { planner, projectForegroundWorldbook: async () => ({ context: '本轮动态设定', titleHints }) })
    const { frame } = await run.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '继续' })
    const { messages } = adapter.append({ frame, step: 1 })
    const worldbook = messages.find(message => message.source.form === 'worldbook-snapshot')
    const foreground = messages.find(message => message.source.form === 'foreground-frame')
    assert.equal(worldbook.content[0].text, '<lorebook_activated>\n本轮动态设定\n</lorebook_activated>')
    assert.ok(foreground.content[0].text.split('\n\n').includes(titleHints))
    assert.doesNotMatch(foreground.content[0].text, /<lorebook_activated>/)
  }
})

test('自动注入正文进入实际前台帧，提交回合后沉入权威消息流且下一轮不重复新选', async () => {
  const planner = createContextPlanner({ prompt: () => '正文写作规则' })
  const worldBook = { view: { entries: [{ ref: 'lore', title: '钟楼', primaryKeys: ['钟楼'], content: '钟楼闭门前响铃三次。' }] } }
  const projectForegroundWorldbook = createForegroundWorldbook({ bound: async () => worldBook,
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }), globalVariables: async () => ({}) })
  const run = harness('story', { planner, projectForegroundWorldbook })
  const adapter = createForegroundFrameSessionAdapter()
  const input = { sessionId: 'session-1', turn: 2, userText: '去钟楼。' }
  const { frame } = await run.orchestrator.prepare(input)
  const first = adapter.append({ frame, step: 1 }).messages
  assert.deepEqual(frame.source.worldBook.refs, ['lore'])
  assert.equal(first.find(message => message.source.form === 'worldbook-snapshot').content[0].text,
    '<lorebook_activated>\n【世界书 · 钟楼】\n钟楼闭门前响铃三次。\n</lorebook_activated>')
  await run.orchestrator.finalize({
    ...input,
    assistantText: '钟楼响起第一声铃。',
    foregroundToolResults: [{ tool: 'web_search', query: 'query=钟楼', text: '钟楼建于1890年。' }]
  })
  const committedRow = run.chat().messages.at(-1)
  assert.ok(committedRow.messageUid, '普通正文提交写入稳定楼层身份，即使未开启 MVU')
  assert.equal(committedRow.worldbookEntries?.[0]?.ref, 'lore')
  assert.match(committedRow.worldbookEntries?.[0]?.text || '', /钟楼闭门前响铃三次/)
  assert.equal(committedRow.foregroundToolResults?.[0]?.tool, 'web_search')
  const history = projectChatHistoryMessages({ chat: run.chat(), session: null })
  assert.ok(history.some(m => m.source?.form === 'turn-worldbook-entries' && m.content[0].text.includes('钟楼闭门前响铃三次')))
  assert.ok(history.some(m => m.source?.form === 'turn-tool-results' && m.content[0].text.includes('钟楼建于1890年')))
  const next = await run.orchestrator.prepare({ ...input, turn: 4 })
  assert.deepEqual(next.frame.source.worldBook.refs, [])
  assert.equal(adapter.append({ frame: next.frame, step: 1 }).messages.find(message => message.source.form === 'worldbook-snapshot'), undefined)
})

test('停用姿势和台账后，新请求和旧上下文帧均不会注入这些状态', async () => {
  const posture = '站在窗边'
  const ledger = { version: 1, location: '台账中的大厅', items: [], npcs: [], scenes: [], itemLog: [] }
  const ledgerInjection = { through: 1 }
  const planner = createContextPlanner({ prompt: () => '正文写作规则' })
  const run = harness('story', { planner, ledger, chatFields: { posture, ledgerInjection, backgroundTasks: { posture: true } } })
  const { frame } = await run.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '继续' })
  assert.doesNotMatch(foregroundFrameText(frame), /站在窗边|台账中的大厅/)
  assert.deepEqual(run.chat().ledgerInjection, ledgerInjection)
  assert.deepEqual(run.chat().ledger, ledger)
  assert.equal(run.chat().posture, posture)

  const legacyFrame = { ...frame, contributions: [...frame.contributions,
    { slot: 'currentStateProjection', text: posture, source: { stage: 'context-plan', sectionKind: 'posture' } },
    { slot: 'currentStateProjection', text: ledger.location, source: { stage: 'ledger' } }]
  }
  const { messages } = createForegroundFrameSessionAdapter().append({ frame: legacyFrame, step: 1 })
  assert.doesNotMatch(JSON.stringify(messages), /站在窗边|台账中的大厅/)
})

test('卡片 raw 扩展修改先暂存，最终回复后才写入工作 raw', async () => {
  const run = harness('card')
  await run.orchestrator.stageChanges({
    sessionId: 'session-1', turn: 9,
    rawOperations: [{ op: 'set', path: '/extensions/regex_scripts', value: [{ scriptName: '状态栏' }] }]
  })
  assert.equal(run.cardWorkspace().raw.extensions, undefined)

  await run.orchestrator.finalize({ sessionId: 'session-1', turn: 9, userText: '加入正则', assistantText: '已经加入。' })
  assert.deepEqual(run.cardWorkspace().raw.extensions.regex_scripts, [{ scriptName: '状态栏' }])
  const messages = run.chat().messages
  assert.deepEqual(messages.map(message => [message.role, message.turn, message.text]), [['user', 9, '加入正则'], ['assistant', 9, '已经加入。']])
  assert.equal(messages[0].native, true)
})

test('卡片模式纯图片输入也保存带回合号的用户楼层', async () => {
  const run = harness('card')
  const userContent = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }]
  await run.orchestrator.finalize({ sessionId: 'session-1', turn: 9, userText: '', userContent, assistantText: '看到图了。' })
  const messages = run.chat().messages
  assert.equal(messages.length, 2)
  assert.equal(messages[0].role, 'user')
  assert.equal(messages[0].text, '')
  assert.equal(messages[0].turn, 9)
  assert.deepEqual(messages[0].inputAttachments, userContent)
  assert.deepEqual([messages[1].role, messages[1].turn, messages[1].text], ['assistant', 9, '看到图了。'])
})

test('new card is created and bound before tool returns; next write updates the same file', async () => {
  const run = harness('card', { draft: true })
  const systemPrompt = '你是本故事的叙事者，负责描写角色与玩家的互动。'
  await run.orchestrator.saveChanges({
    sessionId: 'session-1', turn: 1,
    fields: { name: '新角色', player: '旅人', system_prompt: systemPrompt }
  })
  assert.equal(run.chat().cardPath, 'cards/新角色.json')
  assert.equal(run.createdCards.length, 1)
  assert.equal(run.createdCards[0].card.system_prompt, systemPrompt)
  assert.deepEqual(run.chat().lastCardSave, { turn: 1, path: 'cards/新角色.json', createsCard: true, changed: true })
  await run.orchestrator.saveChanges({ sessionId: 'session-1', turn: 1, fields: { description: '第二次修改' } })
  assert.equal(run.card().description, '第二次修改')
  assert.equal(run.createdCards.length, 1)
  assert.deepEqual(run.chat().lastCardSave, { turn: 1, path: 'cards/新角色.json', createsCard: false, changed: true })
})

test('失败回合的玩家模板变量被撤销，遗留的别轮模板输入在下一轮开始前恢复（#193）', async () => {
  const projectUserTemplate = async ({ text }) => ({ message: { role: 'user', text: '渲染:' + text }, scopes: { local: { place: text }, initial: { seen: text } } })
  const run = harness('story', { projectUserTemplate })
  await run.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '阳台浇花' })
  assert.equal(run.chat().variables.place, '阳台浇花')
  assert.equal(await run.orchestrator.discard({ sessionId: 'session-1', turn: 2 }), true)
  assert.equal(run.chat().promptTemplateInput, undefined)
  assert.equal(run.chat().variables, undefined, '失败回合写下的模板变量撤销')
  assert.equal(run.chat().promptTemplateInitialVariables, undefined)
  assert.equal(run.chat().messages.length,0,'失败清理同时移除未提交的占位楼层')

  const again = harness('story', { projectUserTemplate })
  await again.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '阳台浇花' })
  // The failed turn was never discarded; the next turn starts from the state before it.
  await again.orchestrator.prepare({ sessionId: 'session-1', turn: 3, userText: '教室写字' })
  const chat = again.chat()
  assert.equal(chat.promptTemplateInput.turn, 3)
  assert.equal(chat.promptTemplateInput.message.text, '渲染:教室写字')
  assert.equal(chat.promptTemplateInput.before.variables, null, '下一轮的撤销点是失败回合之前的状态')
  await again.orchestrator.finalize({ sessionId: 'session-1', turn: 3, userText: '教室写字', assistantText: '小明在教室写字。' })
  assert.equal(again.chat().promptTemplateInput, undefined)
  assert.equal(again.chat().messages.filter(message => message.role === 'user').length, 2, '未 discard 的失败占位仍保留；正式 handoff 会在下一轮前清理')
})

for (const mode of ['story', 'script']) test(mode + ' 缺少人物卡绑定时明确拒绝开始回合', async () => {
  const run = harness(mode, { draft: true })
  await assert.rejects(run.orchestrator.prepare({ sessionId: 'session-1', turn: 1, userText: '继续' }), /缺少人物卡绑定/)
  assert.equal(run.plannerCalls.length, 0)
})


for (const plugin of [false, true]) test(`${plugin ? '插件' : '普通'}正文保存时按本局身份执行正则，保留可编辑原文`, async () => {
  const h = harness('story', {
    cardData: { name: 'A+B' }, chatFields: { macroState: { userName: 'U.1', local: {}, global: {} } },
    bodyGeneration: plugin ? { mode: 'plugin-tool-call', provider: 'p:body', hostRegex: true } : undefined,
    extensions: { regexScripts: [
      { findRegex: '/{{char}}/g', replaceString: 'N', placement: [2], substituteRegex: 2 },
      { findRegex: '/{{user}}/g', replaceString: 'P', placement: [2], substituteRegex: 2, promptOnly: true }
    ] }
  })
  const input = { sessionId: 'session', turn: 2, userText: '继续', requestId: 'request' }
  const assistantText = 'A+B / U.1 / Ux1'
  const prepared = await h.orchestrator.prepare(input)
  if (plugin) {
    const ready = h.chat()
    ready.timeline.operations[prepared.frame.operationId].bodyGeneration = {
      status: 'ready', receipt: { text: assistantText },
      regexScripts: [{ findRegex: '/{{user}}/g', replaceString: 'player', placement: [2], substituteRegex: 2, markdownOnly: true }]
    }
    h.replaceChat(ready)
  }
  const saved = await h.orchestrator.finalize({ ...input, assistantText, pluginBodyGeneration: plugin })
  const row = h.chat().messages.at(-1)
  assert.equal(row.sourceText, assistantText)
  assert.equal(row.text, 'N / P / Ux1')
  assert.equal(row.displayText, plugin ? 'N / player / Ux1' : 'N / U.1 / Ux1')
  assert.equal(saved.reply.sessionText, row.text)
  assert.equal(saved.reply.displayText, row.displayText)
})

test('plugin projection uses durable rules and freezes distinct prompt/display channels', async () => {
  const h = harness('story', { autoSettle: false,
    bodyGeneration: { mode: 'plugin-tool-call', provider: 'p:body' },
    extensions: { regexScripts: [{ findRegex: 'X', replaceString: 'HOST', placement: [2] }] } })
  const prepared = await h.orchestrator.prepare({ sessionId: 'session', turn: 2, userText: '继续', requestId: 'request' })
  const ready = h.chat()
  ready.timeline.operations[prepared.frame.operationId].bodyGeneration = { status: 'ready', receipt: { text: 'X' },
    regexScripts: [
      { findRegex: 'X', replaceString: 'context', placement: [2], promptOnly: true },
      { findRegex: 'X', replaceString: 'display', placement: [2], markdownOnly: true },
    ] }
  h.replaceChat(ready)
  await h.orchestrator.finalize({ sessionId: 'session', turn: 2, userText: '继续', requestId: 'request', assistantText: 'X', pluginBodyGeneration: true })
  const row = h.chat().messages.at(-1)
  assert.equal(row.sourceText, 'X')
  assert.equal(row.text, 'context')
  assert.equal(row.displayText, 'display')
  assert.equal(row.bodyPluginProjection, true)
})

test('故事准备首次落盘与重复 prepare 均把最新阻尼裁定写入占位助手行', async () => {
  const firstOutcome = { mode: 'balanced', judgeMode: 'author', rulingTier: 'partial_clamp', leverageScore: 0.7, clampedCount: 1, clampedKeys: [], evaluatedAt: 10 }
  const updatedOutcome = { mode: 'balanced', judgeMode: 'author', rulingTier: 'full_accept', leverageScore: 1.5, clampedCount: 0, clampedKeys: [], evaluatedAt: 20 }
  let active = firstOutcome
  const h = harness('story', {
    activeDamperRuling: () => ({ outcome: active })
  })

  await h.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '推开门', requestId: 'req-damper-1' })
  const placeholderAfterFirst = h.chat().messages.at(-1)
  assert.equal(placeholderAfterFirst.role, 'assistant')
  assert.equal(placeholderAfterFirst.placeholder, true)
  assert.deepEqual(placeholderAfterFirst.narrativeDamper, [firstOutcome])

  // 同轮重复 prepare 拿到最新决策裁定后，必须同步刷新现有 placeholder 上的 narrativeDamper
  active = updatedOutcome
  await h.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '推开门', requestId: 'req-damper-1' })
  const placeholderAfterRetry = h.chat().messages.at(-1)
  assert.equal(h.chat().messages.filter(m => m.role === 'assistant').length, 1)
  assert.equal(placeholderAfterRetry.placeholder, true)
  assert.deepEqual(placeholderAfterRetry.narrativeDamper, [updatedOutcome])

  // 若 store 提供 readChatSlice / patchChat，重复 prepare 走按路径局部 patch 同样生效
  const patchedCalls = []
  let active2 = firstOutcome
  const hPatch = harness('story', {
    activeDamperRuling: () => ({ outcome: active2 }),
    storeExtras: ({ getChat, setChat }) => ({
      async readChatSlice(_sessionId, indices) {
        const current = getChat()
        return {
          denseMessages: false,
          chat: {
            id: current.id,
            _storageRevision: current._storageRevision,
            messages: current.messages.map((m, i) => (indices.includes(i) ? clone(m) : undefined))
          }
        }
      },
      async patchChat(chatId, baseRevision, ops, metadata) {
        const current = getChat()
        assert.equal(chatId, current.id)
        assert.equal(baseRevision, current._storageRevision)
        patchedCalls.push({ ops: clone(ops), source: metadata?.source })
        for (const op of ops) {
          if (op.op === 'set' && op.path[0] === 'messages') {
            current.messages[op.path[1]][op.path[2]] = clone(op.value)
          }
        }
        current._storageRevision += 1
        setChat(current)
        return true
      }
    })
  })
  await hPatch.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '再试', requestId: 'req-damper-2' })
  active2 = updatedOutcome
  await hPatch.orchestrator.prepare({ sessionId: 'session-1', turn: 2, userText: '再试', requestId: 'req-damper-2' })
  assert.equal(patchedCalls.length, 1)
  assert.equal(patchedCalls[0].source, 'foreground.prepare-damper')
  assert.deepEqual(hPatch.chat().messages.at(-1).narrativeDamper, [updatedOutcome])
})

test('分页提交续接楼层阻尼，原地完成早先的同请求用户占位', async () => {
  const ruling = { mode: 'balanced', rulingTier: 'full_accept', fallbackStateForPlainCards: true }
  const calls = []
  const h = harness('story', {
    autoSettle: false,
    activeDamperRuling: () => ({ ruling }),
    storeExtras: ({ getChat, setChat }) => ({
      async readChatSlice(_id, indices, projection) {
        const { messages, ...chat } = getChat()
        const header = projection ? Object.fromEntries(projection.map(key => [key, chat[key]])) : chat
        return { denseMessages: true, messageCount: messages.length,
          chat: clone({ ...header, messages: indices.map(i => messages[i]) }) }
      },
      async patchChat(_id, revision, changes, metadata) {
        const current = getChat()
        assert.equal(current._storageRevision, revision)
        const next = applyJsonChangesShared(current, changes)
        next._storageRevision++
        setChat(next)
        calls.push(metadata.source)
        return true
      }
    })
  })
  const input = { sessionId: 'session', turn: 2, requestId: 'pending-user', userText: '继续' }
  const ready = await h.orchestrator.prepare(input)
  const current = h.chat()
  // Simulate a recovered running body operation without a tracked assistant
  // placeholder, with the input row and Damper state outside the newest slice.
  delete current.timeline.operations[ready.frame.operationId].placeholder
  const prior = { role: 'assistant', text: '前文', damperState: [{ intimacy_trust: 42 }] }
  const user = current.messages.find(row => row.source?.rpcId === input.requestId)
  user.messageUid = 'persisted-user'
  current.messages = [prior, user, ...Array.from({ length: 9 }, (_, i) => ({ role: 'user', text: '排队 ' + i }))]
  h.replaceChat(current)
  assert.equal((await h.orchestrator.finalize({ ...input, assistantText: '回应' })).saved, true)
  assert.ok(calls.includes('foreground.commit'))
  const rows = h.chat().messages
  assert.equal(rows.length, 12)
  assert.equal(rows[1].placeholder, undefined)
  assert.equal(rows[1].messageUid, 'persisted-user')
  assert.equal(rows.at(-1).damperState[0].intimacy_trust, 47)
})

test('submit_story 默认不进入前台可见工具，由输出走工具调用（全局或单局）控制', async () => {
  const defaultOff = harness('story')
  assert.equal((await defaultOff.orchestrator.visibleTools('session-1')).includes('submit_story'), false)

  const enabledPerGame = harness('story', { chatFields: { storyOutputToolCall: true } })
  assert.equal((await enabledPerGame.orchestrator.visibleTools('session-1')).includes('submit_story'), true)

  const enabledGlobally = harness('story', { storyToolCall: true })
  assert.equal((await enabledGlobally.orchestrator.visibleTools('session-1')).includes('submit_story'), true)

  const disabledPerGameOverride = harness('story', { storyToolCall: true, chatFields: { storyOutputToolCall: false } })
  assert.equal((await disabledPerGameOverride.orchestrator.visibleTools('session-1')).includes('submit_story'), false)
})

test('玩家行动等待正文写入，双击和读回只产生一次，普通文本不携带行动', async () => {
  const native = Promise.withResolvers()
  let calls = 0
  const playerActions = createPlayerActions({
    read: () => run.chat(),
    prepare: async () => ({ current: () => true, result: { text: '买茶', data: { price: 3 }, prompt: '已扣三元' } }),
    prompt(sessionId, requestId, userText) { calls++; native.resolve({ sessionId, requestId, userText, turn: 2 }) }
  })
  const run = harness('story', { playerActions })
  await run.orchestrator.prepare({ sessionId: 's', turn: 1, userText: '买茶' })
  await run.orchestrator.finalize({ sessionId: 's', turn: 1, userText: '买茶', assistantText: '已扣三元' })
  assert.equal(run.chat().messages.at(-1).playerAction, undefined)
  const request = { sessionId: 's', requestId: 'receipt', plugin: 'shop', name: 'buy', payload: { price: -1 } }
  const result = playerActions.submit(request)
  assert.equal(playerActions.submit(request), result)
  assert.throws(() => playerActions.submit({ ...request, requestId: 'other' }), /等待/)
  const input = await native.promise
  assert.throws(() => playerActions.actionFor({ ...input, sessionId: 'other' }, run.chat()), /变化/)
  const prepared = await run.orchestrator.prepare(input)
  assert.match(foregroundFrameText(prepared.frame), /已扣三元/)
  assert.equal(run.chat().messages.at(-1).playerAction, undefined)
  await run.orchestrator.finalize({ ...input, assistantText: '茶好了。' })
  assert.deepEqual(await result, { ok: true, requestId: 'receipt', text: '买茶', data: { price: 3 } })
  assert.equal(run.chat().messages.at(-1).playerAction.data.price, 3)
  assert.equal(run.chat().messages.length, 4)
  assert.deepEqual(await playerActions.submit(request), await result)
  await assert.rejects(playerActions.submit({ ...request, payload: {} }), /其他内容/)
  assert.equal(calls, 1)
})

test('工具结算记录与正文一起提交，写盘失败后可用同一结果重投', async () => {
  let blocked = true
  const run = harness('story', { autoSettle: false,
    chatFields: { mvu: { enabled: true, owner: 'official' } },
    storeExtras: ({ getChat, setChat }) => ({
      async updateChat(_id, mutation, metadata) {
        if (blocked && metadata?.source === 'foreground.commit') throw new Error('fixture: commit failed')
        const saved = await mutation(structuredClone(getChat()))
        if (saved) setChat(saved)
        return structuredClone(getChat())
      },
    }),
  })
  const input = { sessionId: 's', turn: 1, requestId: 'rpc', userText: '继续' }
  await run.orchestrator.prepare(input)
  const { id: chatId, timeline: { branchId } } = run.chat()
  const record = { id: 'host-execution', owner: 'card', tool: 'battle', callId: 'call', requestId: 'rpc',
    data: { hp: 35 }, scope: { chatId, branchId } }
  const result = { ...input, assistantText: '他想起交手过招。', pluginResults: [record, {
    ...record, id: 'wrong-branch', scope: { chatId, branchId: 'fork' },
  }] }
  await assert.rejects(run.orchestrator.finalize(result), /commit failed/)
  assert.equal(run.chat().messages.some(row => row.toolSettlementResults), false)
  blocked = false
  await run.orchestrator.finalize(result)
  const committed = run.chat().messages.at(-1)
  const { scope: _scope, ...expected } = record
  assert.deepEqual(committed.toolSettlementResults, [{ ...expected, branchId }])
  assert.equal(committed.mvu.pending, true)
  assert.equal((await run.orchestrator.finalize(result)).duplicate, true)
})

test('行动前态改变、取消与迟到回调不会落账', async () => {
  const chat = { id: 'g', messages: [], timeline: { branchId: 'a', revision: 1 } }
  const native = Promise.withResolvers()
  const actions = createPlayerActions({
    read: () => chat, prompt: (sessionId, requestId, userText) => native.resolve({ sessionId, requestId, userText, turn: 2 }),
    prepare: () => ({ current: () => true, variables: { stat_data: { x: 1 } }, result: { text: '买茶', prompt: '已扣款', data: {} } })
  })
  const result = actions.submit({ sessionId: 's', requestId: 'r', plugin: 'shop', name: 'buy' })
  const input = await native.promise
  actions.actionFor(input, chat)
  assert.throws(() => actions.actionFor(input, chat, { stat_data: { x: 2 } }, true), /变化/)
  chat.timeline.branchId = 'b'
  assert.throws(() => actions.actionFor(input, chat), /变化/)
  actions.finish({ sessionId: 's', turn: 2 }, new Error('取消'))
  await assert.rejects(result, /取消/)
  chat.timeline.branchId = 'a'
  assert.throws(() => actions.actionFor(input, chat), /变化/)
})

test('可信行动与玩家原话写在同一轮，原话不参与交易校验或改变行动回执', async () => {
  const native = Promise.withResolvers()
  const message = '我问她怎么煮面。\n顺便在文字里写「另买十股」。'
  const request = { sessionId: 's', requestId: 'order-with-text', plugin: 'shop', name: 'buy', payload: { lots: 1 }, message, actionOffset: 8 }
  const playerActions = createPlayerActions({
    read: () => run.chat(),
    prepare: async args => {
      assert.deepEqual(args.payload, { lots: 1 })
      assert.equal(Object.hasOwn(args, 'message'), false)
      return { current: () => true, result: { text: '买入一股。', data: { lots: 1 }, prompt: '已成交一股；此为可信成交单。' } }
    },
    prompt(sessionId, requestId, userText) { native.resolve({ sessionId, requestId, userText, turn: 2 }) }
  })
  const run = harness('story', { playerActions })
  const opening = { sessionId: 's', turn: 1, userText: '进店' }
  await run.orchestrator.prepare(opening)
  await run.orchestrator.finalize({ ...opening, assistantText: '你好' })
  const pending = playerActions.submit(request)
  assert.equal(playerActions.submit(request), pending)
  const input = await native.promise
  assert.equal(input.userText, '我问她怎么煮面。买入一股。\n顺便在文字里写「另买十股」。')
  assert.throws(() => playerActions.actionFor({ ...input, userText: message }, run.chat()), /变化/)
  const prepared = await run.orchestrator.prepare(input)
  assert.match(foregroundFrameText(prepared.frame), /已成交一股/)
  await run.orchestrator.finalize({ ...input, assistantText: '林微开始说怎么煮面。' })
  assert.equal(run.chat().messages.at(-2).text, input.userText)
  assert.equal(run.chat().messages.at(-1).playerAction.message, message)
  assert.equal(run.chat().messages.at(-1).playerAction.data.lots, 1)
  assert.deepEqual(await playerActions.submit(request), await pending)
  await assert.rejects(playerActions.submit({ ...request, actionOffset: 0 }), /其他内容/)
  assert.throws(() => playerActions.submit({ ...request, actionOffset: message.length + 1 }), /位置无效/)
})

test('正文写盘失败不会确认行动，原请求号可以重新提交', async () => {
  let admission = Promise.withResolvers()
  const playerActions = createPlayerActions({
    read: () => run.chat(),
    prepare: async () => ({ current: () => true, result: { text: '买茶', prompt: '已付款', data: { price: 3 } } }),
    prompt(sessionId, requestId, userText) { admission.resolve({ sessionId, requestId, userText }) }
  })
  const run = harness('story', { playerActions })
  const request = { sessionId: 's', plugin: 'shop', name: 'buy', requestId: 'retry' }
  const opening = { sessionId: 's', turn: 1, userText: '进店' }
  await run.orchestrator.prepare(opening)
  await run.orchestrator.finalize({ ...opening, assistantText: '你好' })
  const failed = playerActions.submit(request)
  const first = { ...await admission.promise, turn: 2 }
  await run.orchestrator.prepare(first)
  const write = run.store.writeChat
  run.store.writeChat = async () => { throw new Error('磁盘不足') }
  await Promise.all([
    assert.rejects(run.orchestrator.finalize({ ...first, assistantText: '茶好了' }), /磁盘不足/),
    assert.rejects(failed, /磁盘不足/)
  ])
  run.store.writeChat = write
  assert.ok(run.chat().messages.every(m => !m.playerAction))
  await run.orchestrator.discard(first)
  admission = Promise.withResolvers()
  const saved = playerActions.submit(request)
  const second = { ...await admission.promise, turn: 3 }
  assert.notEqual(first.requestId, second.requestId)
  await run.orchestrator.prepare(second)
  await run.orchestrator.finalize({ ...second, assistantText: '茶好了' })
  assert.equal((await saved).requestId, 'retry')
  assert.equal(run.chat().messages.filter(m => m.playerAction).length, 1)
})

test('admitted inputs replace legacy placeholders in host order and settle only once', async () => {
  const { orchestrator, chat } = harness('story')
  const makeFile = name => ({ type: 'file', attachment: { attachmentId: name, name } })
  const input = { sessionId: 'play', turn: 2, userText: 'start', requestId: 'first', userContent: [makeFile('a.txt')] }
  await orchestrator.prepare(input)
  await orchestrator.appendUser({ sessionId: 'play', requestId: 'steering', userText: 'pre-edit' })
  const steer = { source: { kind: 'user', rpcId: 'steering' }, content: [{ type: 'text', text: 'edited' }, makeFile('b.txt'), makeFile('c.txt')] }
  const attachmentOnly = { id: 'host-extra', source: { kind: 'user' }, content: [makeFile('d.txt')] }
  const result = { ...input, assistantText: 'reply', additionalUserInputs: [steer, attachmentOnly] }
  assert.ok((await orchestrator.finalize(result)).saved)
  const state = chat()
  assert.deepEqual(state.messages.map(row => [row.role, row.text, row.inputAttachments?.map(block => block.attachment.name)]), [
    ['user', 'start', ['a.txt']],
    ['user', 'edited', ['b.txt', 'c.txt']],
    ['user', '', ['d.txt']],
    ['assistant', 'reply', undefined]
  ])
  assert.ok(state.messages.every(row => !row.placeholder))
  assert.ok((await orchestrator.finalize(result)).duplicate)
  assert.ok((await orchestrator.prepare({ ...input, turn: 3, requestId: 'steering' })).duplicate)
  assert.deepEqual(chat().messages, state.messages)
})
