import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import {
  DEFAULT_BACKGROUND_TASK_MIN_CHARS,
  checkBackgroundTaskMinChars,
  replyCharCount
} from '../tavern-plugin/lib/domain/background-task-min-chars.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { createBackgroundTaskCoordinator } from '../tavern-plugin/lib/domain/background-task-coordinator.js'
import { createSettlementRun } from '../tavern-plugin/lib/domain/settlement-run.js'
import { createStageStoryObserver } from '../tavern-plugin/packages/dsh-tavern-stage/lib/story-observer.js'

test('设置项默认值、校验与展示：默认关闭、默认阈值 50 且支持自定义', () => {
  const presentedDefault = presentTavernSettings({}, {})
  assert.equal(presentedDefault.backgroundTaskMinCharsEnabled, false)
  assert.equal(presentedDefault.backgroundTaskMinChars, DEFAULT_BACKGROUND_TASK_MIN_CHARS)
  assert.equal(presentedDefault.backgroundTaskMinChars, 50)

  const enabledDoc = applyTavernSettingsPatch({}, { backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 120 })
  const presented = presentTavernSettings(enabledDoc, {})
  assert.equal(presented.backgroundTaskMinCharsEnabled, true)
  assert.equal(presented.backgroundTaskMinChars, 120)

  assert.throws(() => applyTavernSettingsPatch({}, { backgroundTaskMinCharsEnabled: 'true' }), /布尔值/)
  assert.throws(() => applyTavernSettingsPatch({}, { backgroundTaskMinChars: 0 }), /整数/)
  assert.throws(() => applyTavernSettingsPatch({}, { backgroundTaskMinChars: -5 }), /整数/)
  assert.throws(() => applyTavernSettingsPatch({}, { backgroundTaskMinChars: 12.5 }), /整数/)
  assert.throws(() => applyTavernSettingsPatch({}, { backgroundTaskMinChars: 100001 }), /整数/)
  assert.throws(() => applyTavernSettingsPatch({}, { backgroundTaskMinChars: '50' }), /整数/)
})

test('字数判定：需严格大于阈值才放行，支持自定义字数与开场白豁免', () => {
  assert.equal(replyCharCount('  你好世界  '), 4)
  assert.equal(replyCharCount('😀'.repeat(5)), 5)

  assert.equal(checkBackgroundTaskMinChars({ backgroundTaskMinCharsEnabled: false, backgroundTaskMinChars: 50 }, '短').allowed, true)

  const settings50 = { backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 50 }
  assert.deepEqual(checkBackgroundTaskMinChars(settings50, '字'.repeat(50)), {
    allowed: false, enabled: true, minChars: 50, chars: 50
  })
  assert.deepEqual(checkBackgroundTaskMinChars(settings50, '字'.repeat(51)), {
    allowed: true, enabled: true, minChars: 50, chars: 51
  })
  assert.equal(checkBackgroundTaskMinChars(settings50, { text: '短', greeting: true }).allowed, true)

  const settings10 = { backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 10 }
  assert.equal(checkBackgroundTaskMinChars(settings10, { text: '文'.repeat(10) }).allowed, false)
  assert.equal(checkBackgroundTaskMinChars(settings10, { text: '文'.repeat(11) }).allowed, true)
})

async function createSettlementHarness(t, { replyText, mvu = false, variableRetry = false, settings }) {
  const root = await mkdtemp(join(tmpdir(), 'bg-min-chars-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const persistence = createChatPersistence({ store: createChatJournalStore({ dataRoot: root }) })
  let ids = 0
  const timeline = createStoryTimeline({ id: prefix => prefix + '-' + (++ids), now: () => 1000 + ids })
  const initial = {
    id: 'c1',
    sessionId: 's1',
    mode: 'story',
    cardName: '测试卡',
    ...(mvu ? { mvu: { enabled: true, owner: 'official' } } : {}),
    messages: [{ role: 'assistant', greeting: true, text: '开场白' }]
  }
  const opened = timeline.apply({ chat: initial, intent: { kind: 'ensure' } }).chat
  const body = timeline.apply({ chat: opened, intent: { kind: 'body.begin', turn: 1, userText: '继续' } })
  const round = timeline.complete({
    chat: body.chat,
    operationId: body.value.operationId,
    basedOn: body.value.basedOn,
    outcome: { status: 'success' },
    apply(chat) {
      chat.messages.push(
        { role: 'user', text: '继续', turn: 1 },
        {
          role: 'assistant',
          text: replyText,
          sourceText: replyText,
          turn: 1,
          ...(mvu ? {
            swipeId: 0,
            swipes: [replyText],
            variables: [{ stat_data: { hp: 10 } }],
            mvu: { pending: true, ...(variableRetry ? { variableRetry: true } : {}), modified: false, diagnostics: [], events: [] }
          } : {})
        }
      )
      chat.settleStatus = 'pending'
    }
  }).chat
  await persistence.write(round)

  const coordinator = createBackgroundTaskCoordinator({
    timeline,
    store: {
      readChat: persistence.read,
      writeChat: persistence.write,
      readState: persistence.readSessionState,
      readSlice: persistence.readSlice,
      updateChat: persistence.update,
      patchChat: persistence.patch
    }
  })

  const pluginPhases = []
  const mvuRuns = []
  const emittedEvents = []
  const mvuSettlementEngine = {
    target(snapshot) {
      if (!snapshot.mvu?.enabled) return null
      const idx = snapshot.messages.findLastIndex(m => m?.role === 'assistant' && m.mvu?.pending === true)
      return idx >= 0 ? { messageId: idx, swipeId: 0, message: snapshot.messages[idx], variables: { stat_data: { hp: 10 } } } : null
    },
    settings: () => ({ variables: true }),
    async run({ mvuTarget }) {
      mvuRuns.push(mvuTarget.messageId)
      return { text: 'ok', mvuResult: { receipt: { version: 1, status: 'unchanged', summary: '', changes: [], failures: [] } } }
    },
    completion({ mvuTarget, mvuResult }) {
      return {
        messageIndices: mvuTarget ? [mvuTarget.messageId] : null,
        stateChanged: false,
        apply(draft) {
          if (mvuTarget && mvuResult) draft.messages[mvuTarget.messageId].mvu = { pending: false, modified: false, diagnostics: [], events: [], receipt: mvuResult.receipt }
        }
      }
    },
    recordFailure() {}
  }

  const settlementRun = createSettlementRun({
    backgroundTasks: coordinator,
    chatPersistence: persistence,
    readChat: persistence.read,
    writeChat: persistence.write,
    readChatCard: async () => ({ name: '测试卡' }),
    taskStateReader: { read: persistence.readSessionState },
    worldBookScanDepth: 4,
    mvuSettlementEngine,
    pluginApi: {
      checkVersions: async () => {},
      runSettlementTasks: async ({ phase }) => { pluginPhases.push(phase) }
    },
    pluginSettlementProgress: { begin() {} },
    storyEvents: { emit: (event, payload) => { emittedEvents.push({ event, payload }) } },
    readTavernSettings: async () => settings
  })

  return { persistence, coordinator, settlementRun, pluginPhases, mvuRuns, emittedEvents }
}

test('结算链路：正文字数未超过阈值时跳过变量结算、插件阶段与 turn-settled，并安全关闭 pending 状态', async t => {
  const { persistence, coordinator, settlementRun, pluginPhases, mvuRuns, emittedEvents } = await createSettlementHarness(t, {
    replyText: '短'.repeat(50),
    mvu: true,
    settings: { backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 50 }
  })
  const controller = new AbortController()
  await settlementRun.runCycle('c1', controller.signal)
  await settlementRun.onSettled('c1', controller.signal)

  assert.deepEqual(pluginPhases, [])
  assert.deepEqual(mvuRuns, [])
  assert.deepEqual(emittedEvents, [])

  const saved = await persistence.read('c1')
  assert.equal(saved.settleStatus, 'done')
  assert.equal(saved.lastSettle?.skipped, 'min-chars')
  assert.equal(saved.lastSettle?.chars, 50)
  assert.equal(saved.lastSettle?.minChars, 50)
  assert.equal(saved.messages.at(-1).mvu.pending, false)
  assert.match(saved.messages.at(-1).mvu.diagnostics[0].message, /未超过后台任务最小字数限制/)
  assert.equal(coordinator.activity(saved).phase, 'idle')
  assert.equal(coordinator.activity(saved).busy, false)
})

test('结算链路：正文字数大于阈值时正常执行插件阶段、变量结算与 turn-settled', async t => {
  const { persistence, settlementRun, pluginPhases, mvuRuns, emittedEvents } = await createSettlementHarness(t, {
    replyText: '长'.repeat(51),
    mvu: true,
    settings: { backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 50 }
  })
  const controller = new AbortController()
  await settlementRun.runCycle('c1', controller.signal)
  await settlementRun.onSettled('c1', controller.signal)

  assert.deepEqual(pluginPhases, ['before', 'parallel', 'after'])
  assert.equal(mvuRuns.length, 1)
  assert.equal(emittedEvents.length, 1)
  assert.equal(emittedEvents[0].event, 'turn-settled')
  const saved = await persistence.read('c1')
  assert.equal(saved.settleStatus, 'done')
  assert.equal(saved.lastSettle?.skipped, undefined)
})

test('结算链路：玩家手动重试（variableRetry）即使正文字数未超阈值也照常结算', async t => {
  const { settlementRun, mvuRuns, emittedEvents } = await createSettlementHarness(t, {
    replyText: '十个字',
    mvu: true,
    variableRetry: true,
    settings: { backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 50 }
  })
  const controller = new AbortController()
  await settlementRun.runCycle('c1', controller.signal)
  await settlementRun.onSettled('c1', controller.signal)

  assert.equal(mvuRuns.length, 1)
  assert.equal(emittedEvents.length, 1)
})

test('舞台流式导演：开启字数限制后未超过阈值不提前触发且结束时取消，超过阈值后立即放行', async () => {
  const makeObserver = settings => {
    const events = []
    const observer = createStageStoryObserver({
      settlementQueued: () => {},
      modService: { invalidate() {} },
      stageDirector: {
        activity: () => ({}),
        cancel: () => {},
        observe: () => {},
        async beginStream() {
          return {
            update(units) { events.push(['update', units.length]) },
            finish(units) { events.push(['finish', units.length]) },
            cancel() { events.push(['cancel']) }
          }
        }
      },
      chatPersistence: {},
      chatHeaderForSession: async () => ({ cardPath: 'cards/a.json' }),
      dialogueBubbles: { read: async () => ({ enabled: true, stage: { director: true } }) },
      readStageChat: async () => ({ id: 'c1', sessionId: 's1', timeline: { branchId: 'main' } }),
      readReplyPrefix: () => '',
      activeRoundBodies: new Map(),
      readTavernSettings: async () => settings,
      streamed: () => { events.push(['streamed']) }
    })
    return { observer, events }
  }

  const shortRun = makeObserver({ backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 20 })
  const shortHandle = await shortRun.observer.beginReply('s1', 1, new AbortController().signal)
  shortHandle.update('只有十个字左右的短文本。\n\n')
  shortHandle.finish()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(shortRun.events, [['cancel']])

  const longRun = makeObserver({ backgroundTaskMinCharsEnabled: true, backgroundTaskMinChars: 20 })
  const longHandle = await longRun.observer.beginReply('s1', 2, new AbortController().signal)
  longHandle.update('第一段还不够长。')
  assert.deepEqual(longRun.events, [])
  longHandle.update('第一段还不够长。\n\n第二段加上之后总字数已经明显超过二十个字了。')
  longHandle.finish()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.ok(longRun.events.some(entry => entry[0] === 'update'))
  assert.ok(longRun.events.some(entry => entry[0] === 'finish'))
})

test('设置 › 高级界面包含后台任务最小字数限制开关与自定义字数输入框', async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/modules/global-settings.js', import.meta.url), 'utf8')
  const advancedIndex = source.indexOf('group((globalThis.__dshTavernT?.("globalSettings.c009d0ab")')
  assert.ok(advancedIndex >= 0, '高级设置分组存在')
  const section = source.slice(advancedIndex, source.indexOf('function SettingsGroup', advancedIndex))
  const toggleIndex = section.indexOf('sw("backgroundTaskMinCharsEnabled",')
  const inputIndex = section.indexOf('key: "backgroundTaskMinChars",')
  assert.ok(toggleIndex >= 0, '高级设置包含最小字数开关')
  assert.ok(inputIndex > toggleIndex, '自定义字数输入跟在开关后')
})
