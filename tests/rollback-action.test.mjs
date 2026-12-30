import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import { candidatePanelForRound } from '../tavern-plugin/lib/domain/play-interaction-flow.js'

const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
const messageFrame = await readFile(new URL('../tavern-plugin/src/client/ui/message-frame.js', import.meta.url), 'utf8')
const viewDependencies = source.slice(0, source.indexOf('function createTavernRegenerationViewRefresher('))
const component = source.slice(source.indexOf('function CandidateAction('), source.indexOf('function CandidateDockActions('))
const roundOrdinal = messageFrame.slice(messageFrame.indexOf('function tavernRoundOrdinal('), messageFrame.indexOf('function tavernStoryTurnForDshTurn('))
const withdrawHelper = source.slice(source.indexOf('async function withdrawFailedTavernTurn('), source.indexOf('// Any problem in a game'))
// The replay submit path sits above CandidateAction; slice it with its only helper.

function harness(rollbackRpc) {
  let running = true, activity = { phase: 'idle', busy: false, role: '' }, regen = null, fail = false, warning = '', canRollback = true, undoTurn = null, noView = false, bareView = false
  let candidatePanel = null
  const states = [], calls = [], extraView = {}, refs = [], effects = [], timers = [], candidateWrites = []
  let cursor = 0
  const context = {
    React: {
      Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props, children }),
      // 同一位置的 ref 跨渲染保持，补读计数才不会被一次重渲染清零。
      useRef(value) {
        const index = cursor++
        if (!(index in refs)) refs[index] = { current: value }
        return refs[index]
      },
      useEffect(fn) { effects.push(fn) }, useLayoutEffect() {},
      useState(initial) {
        const index = cursor++
        if (!(index in states)) states[index] = initial
        return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
      }
    },
    candidatePanelForRound, useCandidatePanel: () => candidatePanel, useCandidateRound: () => ({ terminal: true }), useRegenPanel: () => regen,
    useTavernPlayerInputSubmitting: () => false,
    useTavernSessionMode: () => 'story', latestTavernAssistantMessageId: () => 'reply',
    // bareView：视图在、但没带上 canRegenerate/canRollback 这一栏（投影视图、落盘前那一秒）。
    useLiveTavernView: () => (noView ? { view: null } : { view: bareView ? { undoRollbackTurn: undoTurn, ...extraView } : { canRollback, undoRollbackTurn: undoTurn, ...extraView } }),
    useTavernCoordination: () => ({ view: { activity } }),
    pollTaskWhile: () => () => {},
    describeTavernActivity: value => value, isPlayMode: () => true,
    window: {
      confirm: () => { calls.push('confirm'); return true },
      setTimeout(run, delay) { timers.push({ run, delay, cancelled: false, fired: false }); return timers.length },
      clearTimeout(id) { const timer = timers[id - 1]; if (timer) timer.cancelled = true }
    },
    rpc: async (method, args, sessionId) => {
      calls.push('rpc')
      if (fail) throw new Error('本次回复未完成')
      return rollbackRpc ? rollbackRpc(method, args, sessionId) : { view: { rollbackWarning: warning } }
    },
    historyProjection: { rolledBack: () => calls.push('project'), restored: () => calls.push('restore') },
    setCandidatePanel(next) { calls.push('set-candidate-panel'); candidateWrites.push(next) }, setRegenPanel() { calls.push('set-regen-panel') }, setCandidateGuidePanel() { calls.push('set-guide-panel') },
    liveTavernView: { setView(_sessionId, value) { Object.assign(extraView, value) }, invalidate: () => calls.push('refresh-view') },
    tavernCoordination: { invalidate: () => calls.push('refresh-activity') },
    notifyTavernDataChanged: () => calls.push('notify'),
    tavernErrorHub: { report: (name, error) => calls.push(name + ': ' + error.message) },
    submitFailedTurnReplay: async sessionId => { calls.push('replay'); return { view: {} } },
    TavernDebugButton: function TavernDebugButton() {},
    TavernCompactionAction: function TavernCompactionAction() {}
  }
  const actions = vm.runInNewContext(viewDependencies + roundOrdinal + component + '; ({ CandidateAction, TavernRollbackAction, TavernUndoRollbackAction, TavernMoreActions, tavernRoundOrdinal })', context)
  return {
    calls,
    ordinal: actions.tavernRoundOrdinal,
    view(value) { Object.assign(extraView, value) },
    undoTurn(value) { undoTurn = value },
    undo() { cursor = 0; return actions.TavernUndoRollbackAction({ sessionId: 'session', useSession: select => select({ running }) }) },
    playerRound(value) { canRollback = value },
    running(value) { running = value },
    background(value) { activity = value ? { phase: 'running', busy: true, role: 'settlement' } : { phase: 'idle', busy: false, role: '' } },
    activity(value) { activity = value },
    regen(value) { regen = value ? { sessionId: 'session', phase: 'loading' } : null },
    fail(value) { fail = value }, warning(value) { warning = value },
    noView(value) { noView = value },
    candidate(value) { candidatePanel = value },
    candidateWrites() { return candidateWrites.slice() },
    bareView(value) { bareView = value },
    effects() { return effects.slice() },
    renderEffects() {
      const cleanups = effects.map(fn => fn())
      return cleanups
    },
    timers() { return timers.filter(timer => !timer.cancelled && !timer.fired) },
    fire() {
      const pending = timers.filter(timer => !timer.cancelled && !timer.fired)
      pending.forEach(timer => { timer.fired = true; timer.run() })
      return pending
    },
    buttons() {
      cursor = 0
      effects.length = 0
      return actions.CandidateAction({ sessionId: 'session', messageId: 'reply',
        useSession: select => select({ running }), useChat: select => select({}), useInput: select => select({ draft: '' })
      }).children.filter(child => child?.type === 'button')
    },
    button() {
      cursor = 0
      return actions.TavernRollbackAction({ sessionId: 'session',
        useSession: select => select({ running }), useChat: select => select({})
      })
    },
    more() {
      cursor = 0
      return actions.TavernMoreActions({ sessionId: 'session',
        useSession: select => select({ running }), useChat: select => select({})
      })
    }
  }
}

function buttonLabel(button) {
  return button.children.filter(child => typeof child === 'string').join('')
}

test('旧版视图缺少 canRegenerate 时仍兼容 canRollback 回退判断', () => {
  const h = harness()
  h.running(false); h.playerRound(false)
  assert.deepEqual(h.buttons().map(buttonLabel), ['生成候选项', '重新生成正文'])
  assert.equal(h.buttons()[1].props.disabled, true)
  h.playerRound(true)
  assert.deepEqual(h.buttons().map(buttonLabel), ['生成候选项', '重新生成正文'])
  assert.equal(h.buttons()[1].props.disabled, false)
  h.playerRound(false)
  assert.equal(h.buttons()[1].props.disabled, true)
})

test('首轮正文删除后，待回复输入提供的 canRegenerate 直接启用按钮', () => {
  const h = harness()
  h.running(false); h.playerRound(false)
  h.view({ canRegenerate: true, failedTailTurn: 2, failedTailPersisted: true })
  const regenerate = h.buttons()[1]
  assert.equal(buttonLabel(regenerate), '重新生成正文')
  assert.equal(regenerate.props.disabled, false)
})

test('视图在、却没带重生成能力字段时，按正文判断，不说「还没有正文」', () => {
  const h = harness()
  h.running(false); h.bareView(true)
  h.view({ latestAssistantTurn: 46, latestAssistantMessageId: 'tavern-regen:1' })
  const regenerate = h.buttons()[1]
  assert.equal(regenerate.props.disabled, false)
  assert.doesNotMatch(regenerate.props.title, /还没有可重新生成的正文/)
})

test('视图缺能力字段时，只有开场白的局仍禁用（开场白算第 1 轮，不是正文）', () => {
  const h = harness()
  h.running(false); h.bareView(true)
  h.view({ latestAssistantTurn: 1 })
  const regenerate = h.buttons()[1]
  assert.equal(regenerate.props.disabled, true)
  assert.match(regenerate.props.title, /还没有可重新生成的正文/)
})

test('视图在、没有正文也没有能力字段时，仍然禁用并说明没东西可重生成', () => {
  const h = harness()
  h.running(false); h.bareView(true)
  const regenerate = h.buttons()[1]
  assert.equal(regenerate.props.disabled, true)
  assert.match(regenerate.props.title, /还没有可重新生成的正文/)
})

test('视图在但按钮还不能用时，同样补读一次，不把灰的原因锁死在旧视图上', () => {
  const h = harness()
  h.running(false); h.bareView(true)
  h.view({ latestAssistantTurn: 0 })
  h.buttons(); h.renderEffects()
  const pending = h.fire()
  assert.equal(pending.length, 1)
})

test('视图还没读到时，灰按钮说的是「正在读取这一局」，不是「还没有正文」', () => {
  const h = harness()
  h.running(false); h.noView(true)
  const regenerate = h.buttons()[1]
  assert.equal(regenerate.props.disabled, true)
  assert.match(regenerate.props.title, /正在读取这一局/)
  assert.doesNotMatch(regenerate.props.title, /还没有可重新生成的正文/)
})

test('正在跑的那一轮把灰的原因写成「还在收尾」，不再是一句默认说明', () => {
  const h = harness()
  h.running(true)
  const regenerate = h.buttons()[1]
  assert.equal(regenerate.props.disabled, true)
  assert.match(regenerate.props.title, /这一轮还在收尾/)
})

test('视图丢了没人重读时，按钮自己补读，最多三次', () => {
  const h = harness()
  h.running(false); h.noView(true)
  const delays = []
  for (let round = 0; round < 4; round++) {
    h.buttons(); h.renderEffects()
    const pending = h.timers()
    delays.push(pending.length ? pending[0].delay : null)
    if (!pending.length) continue
    h.calls.length = 0
    h.fire()
    assert.deepEqual(h.calls, ['refresh-view', 'refresh-activity'])
  }
  assert.deepEqual(delays, [700, 1600, 2500, null])
})

test('视图已经在手时不补读，别的都在忙时也不补读', () => {
  const h = harness()
  h.running(false)
  h.buttons(); h.renderEffects()
  assert.deepEqual(h.timers(), [], '视图在手不补读')
  h.noView(true); h.activity({ phase: 'running', busy: true, role: 'settlement' })
  h.buttons(); h.renderEffects()
  assert.deepEqual(h.timers(), [], '结算在跑时交给它自己收尾')
})

test('回退标签和轮距按正文楼层顺序计算，稳定 turn 仍用于操作', () => {
  const h = harness()
  const displayRoundOrder = [1, 2, 3, 12, 48, 72, 75, 84]
  h.view({ rollbackTargetTurn: 84, displayRoundOrder })
  assert.equal(h.button().children[0], '回退第 8 轮')
  assert.equal(h.ordinal({ displayRoundOrder }, 84) - h.ordinal({ displayRoundOrder }, 75), 1, '倒数第二轮与最后一轮只隔一楼')
  assert.equal(h.ordinal({ displayRoundOrder: [84, 1, 75] }, 75), 3, '导入的非单调楼层也按实际顺序取序号')
  h.undoTurn(75)
  const undo = h.undo()
  assert.equal(undo.children[0], '撤销回退（恢复第 7 轮）')
  assert.equal(undo.props.title.includes('恢复第 7 轮正文'), true)
  h.view({ displayRoundOrder: [1, 2, 3] })
  h.undoTurn(11)
  assert.equal(h.undo().children[0], '撤销回退（恢复第 4 轮）', '撤销目标已被删除时按恢复后的楼层位置显示')
  assert.deepEqual(displayRoundOrder, [1, 2, 3, 12, 48, 72, 75, 84], '显示计算不改回合号')
})

test('实际回退组件在前台、后台和重生成期间禁用，完成后允许点击', async () => {
  const h = harness()
  for (const phase of ['front', 'background', 'regen']) {
    h.running(phase === 'front'); h.background(phase === 'background'); h.regen(phase === 'regen')
    const button = h.button()
    assert.equal(button.props.disabled, true)
    await button.props.onClick()
    assert.deepEqual(h.calls, [], '禁用时即便直接调用处理器也不能发起请求')
  }
  h.running(false); h.background(false); h.regen(false)
  assert.equal(h.button().props.disabled, false)
  await h.button().props.onClick()
  assert.ok(h.calls.includes('project'))
  assert.ok(!h.calls.includes('confirm'), '点击回退直接执行，不弹确认框')
  assert.equal(h.button().props.disabled, false)
})

test('连续回退在视图补读返回前使用上一次回退返回的目标轮次', async () => {
  let latest = 84
  const requested = []
  const h = harness((method, args, sessionId) => {
    assert.equal(method, 'rollbackTurn')
    assert.equal(sessionId, 'session')
    requested.push(args.expectedTurn)
    if (args.expectedTurn !== latest) throw new Error('回退目标已经变化，请刷新后确认实际轮次')
    latest = latest === 84 ? 75 : 0
    return { view: { canRollback: latest > 0, rollbackTargetTurn: latest,
      displayRoundOrder: latest ? [1, 75] : [1] } }
  })
  h.running(false)
  h.view({ rollbackTargetTurn: latest, displayRoundOrder: [1, 75, 84] })

  assert.equal(h.button().children[0], '回退第 3 轮')
  await h.button().props.onClick()
  const second = h.button()
  await second.props.onClick()
  assert.deepEqual(requested, [84, 75])
  assert.equal(second.children[0], '回退第 2 轮')
  assert.equal(h.button(), null)
})

test('撤回持久输入后立即刷新故事列表，原输入只回填到输入框', async () => {
  const calls = []
  const context = {
    rpc: async () => ({ view: { clearedInput: '6' } }),
    historyProjection: { rolledBack: () => calls.push('native-hidden') },
    window: { dispatchEvent: event => calls.push(['story-refresh', event.detail.sessionId]) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail } },
    setCandidatePanel() {}, setRegenPanel() {}, setCandidateGuidePanel() {},
    askTavernConfirm: async () => true
  }
  const withdraw = vm.runInNewContext(withdrawHelper + '; withdrawFailedTavernTurn', context)
  await withdraw('session', { setDraft: value => calls.push(['draft', value]) }, () => '')
  assert.deepEqual(calls, ['native-hidden', ['story-refresh', 'session'], ['draft', '6']])

  const response = Promise.withResolvers()
  const confirm = []
  let draft = ''
  const withConcurrentDraft = vm.runInNewContext(withdrawHelper + '; withdrawFailedTavernTurn', {
    ...context,
    rpc: () => response.promise,
    askTavernConfirm: async (_text, options) => { confirm.push(options); return false }
  })
  const pending = withConcurrentDraft('session', { setDraft: text => { draft = text } }, () => draft)
  draft = 'new input'
  response.resolve({ view: { clearedInput: 'old input' } })
  await pending
  assert.equal(confirm.length, 1)
  assert.equal(draft, 'new input')
})

test('手机操作行里的「行动」入口把候选抽屉就地展开，不另占一行', () => {
  const h = harness()
  h.running(false)
  assert.equal(h.buttons().some(button => button.props['data-fork-action'] === 'open-choices'), false, '没有候选项时没有入口')
  h.candidate({ sessionId: 'session', messageId: 'reply', phase: 'ready', choices: [{ text: '甲' }, { text: '乙' }, { text: '丙' }] })
  const entry = h.buttons().find(button => button.props['data-fork-action'] === 'open-choices')
  assert.ok(entry, '有候选项时操作行里出现入口')
  assert.equal(entry.children[0], '行动 ⌃')
  entry.props.onClick()
  const written = h.candidateWrites().at(-1)
  assert.equal(written.expanded, true, '点一下就是展开抽屉')
  assert.equal(written.choices.length, 3, '交回的是同一份候选项')
  h.candidate({ sessionId: 'session', messageId: 'reply', phase: 'ready', choices: [{ text: '甲' }], expanded: true })
  assert.equal(h.buttons().some(button => button.props['data-fork-action'] === 'open-choices'), false, '抽屉已经打开时不再多一个入口')
})
