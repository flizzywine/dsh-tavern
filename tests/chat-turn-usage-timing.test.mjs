import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import { CHAT_TURN_USAGE_TIMING_MARKER, patchTurnUsageTimingChatSource } from '../tavern-plugin/lib/domain/chat-turn-usage-timing.js'
import { chatAnswerBootScript } from '../tavern-plugin/lib/domain/chat-answer-boot-patch.js'

const fixtureSource = `
const react_jsx_runtime = {
  Fragment: 'Fragment',
  jsx(type, props) { return { type, props }; },
  jsxs(type, props) { return { type, props }; },
};
const react_dom = { createPortal(node) { return node; } };
const _deepseek_ai_dsh_client_ui_primitives_client = { IconDatabaseOutlineRegular: 'IconDb' };
const TurnUsagePanel_module_css_default = { root: 'r', trigger: 't', label: 'l' };
const stat_dialog_module_css_default = { panel: 'p', title: 'ti', titleLabel: 'tl', titleValue: 'tv', titleRule: 'tr', details: 'd', route: 'ro', reasoning: 're' };
function useStatDialog() { return { open: true, setOpen() {}, rootRef: {}, panelRef: {}, anchorName: '--a' }; }
function formatCacheHitPercent() { return '90.0'; }
function formatCompactCount(v) { return v + ' tok'; }
function formatExactCount(v) { return v + ' tok'; }
function TurnUsagePanel({usage,t}){const{open,setOpen,rootRef,panelRef,anchorName}=useStatDialog();const cacheHit=usage.cacheReadTokens===void 0?null:formatCacheHitPercent(usage.cacheReadTokens,usage.totalTokens-usage.outputTokens,1);const total=formatCompactCount(usage.totalTokens,t);const routes=usage.routes?.map(route=>\`\${route.provider}/\${route.model}\`).join(\`, \`)??\`\`;return(0,react_jsx_runtime.jsxs)(\`span\`,{ref:rootRef,style:{anchorName},className:TurnUsagePanel_module_css_default.root,children:[(0,react_jsx_runtime.jsxs)(\`button\`,{type:\`button\`,className:TurnUsagePanel_module_css_default.trigger,onClick:()=>{setOpen(!open)},children:[(0,react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.IconDatabaseOutlineRegular,{}),(0,react_jsx_runtime.jsx)(\`span\`,{className:TurnUsagePanel_module_css_default.label,children:t(\`message.turnUsage.consumed\`,{total})})]}),open&&(0,react_dom.createPortal)((0,react_jsx_runtime.jsxs)(\`div\`,{ref:panelRef,className:stat_dialog_module_css_default.panel,role:\`dialog\`,children:[(0,react_jsx_runtime.jsxs)(\`dl\`,{className:stat_dialog_module_css_default.details,"data-turn-usage-details":true,children:[(0,react_jsx_runtime.jsx)(\`dt\`,{children:t(\`message.turnUsage.output\`)}),(0,react_jsx_runtime.jsxs)(\`dd\`,{children:[formatExactCount(usage.outputTokens,t),usage.reasoningTokens!==void 0&&(0,react_jsx_runtime.jsx)(\`span\`,{className:stat_dialog_module_css_default.reasoning,children:t(\`message.turnUsage.reasoning\`,{tokens:formatExactCount(usage.reasoningTokens,t)})})]})]})]}),{})]})}
function tailData(context, end, turn, finalized, tokenUsage) {
  return { turn: end.event.data.turn, seq: end.event.seq, time: end.event.time, ...tokenUsage===void 0?{}:{tokenUsage} };
}
return { TurnUsagePanel, tailData };
`

function flattenPairs(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) flattenPairs(item, out)
    return out
  }
  if (node.type === 'dt' || node.type === 'dd') {
    out.push([node.type, node.props?.children])
    return out
  }
  if (node.props?.children) flattenPairs(node.props.children, out)
  return out
}

test('patchTurnUsageTimingChatSource 注入总时长与首 token 延迟并保持幂等', () => {
  const applied = patchTurnUsageTimingChatSource(fixtureSource)
  assert.equal(applied.status, 'applied')
  assert.ok(applied.text.includes(CHAT_TURN_USAGE_TIMING_MARKER))
  assert.equal(patchTurnUsageTimingChatSource(applied.text).status, 'patched')
  assert.equal(patchTurnUsageTimingChatSource('function unrelated() {}').status, 'unmatched')

  const runtime = new Function(applied.text)()
  const tokenUsage = { totalTokens: 1000, uncachedInputTokens: 200, outputTokens: 100, cacheReadTokens: 700 }
  const tail = runtime.tailData(
    { start: { event: { time: 1000 } } },
    { event: { data: { turn: 1 }, seq: 5, time: 14500 } },
    { start: { time: 1000 }, end: { time: 14500 } },
    [
      { finalNode: { timing: { stepStartTime: 1050, firstTokenTime: 1850, completedTime: 6000 } } },
      { finalNode: { timing: { stepStartTime: 6500, firstTokenTime: 7200, completedTime: 14400 } } },
    ],
    tokenUsage
  )
  assert.equal(tail.tokenUsage.tavernTotalDurationMs, 13500)
  assert.equal(tail.tokenUsage.tavernTtftMs, 800)

  const tZh = (key, params = {}) => {
    if (key === 'message.turnUsage.title') return '本轮用量'
    if (key === 'message.turnUsage.output') return '输出'
    if (key === 'duration.milliseconds') return `${params.milliseconds}毫秒`
    if (key === 'duration.compactSeconds') return `${params.seconds}秒`
    if (key === 'duration.compactMinutes') return `${params.minutes}分${params.seconds}秒`
    return key
  }
  const tree = runtime.TurnUsagePanel({ usage: tail.tokenUsage, t: tZh })
  const pairs = flattenPairs(tree)
  assert.deepEqual(pairs.slice(-4), [
    ['dt', '总时长'],
    ['dd', '13.5秒'],
    ['dt', '首 token 延迟'],
    ['dd', '800毫秒'],
  ])

  const tEn = (key, params = {}) => {
    if (key === 'message.turnUsage.title') return 'Turn usage'
    if (key === 'message.turnUsage.output') return 'Output'
    if (key === 'duration.compactSeconds') return `${params.seconds}s`
    if (key === 'duration.compactMinutes') return `${params.minutes}m${params.seconds}s`
    return key
  }
  const longTail = runtime.tailData(
    {},
    { event: { data: { turn: 2 }, seq: 9, time: 75000 } },
    {},
    [{ finalNode: { timing: { stepStartTime: 5000, firstTokenTime: 7300, completedTime: 74500 } } }],
    tokenUsage
  )
  assert.equal(longTail.tokenUsage.tavernTotalDurationMs, 69500)
  assert.equal(longTail.tokenUsage.tavernTtftMs, 2300)
  const enPairs = flattenPairs(runtime.TurnUsagePanel({ usage: longTail.tokenUsage, t: tEn }))
  assert.deepEqual(enPairs.slice(-4), [
    ['dt', 'Total duration'],
    ['dd', '1m10s'],
    ['dt', 'TTFT'],
    ['dd', '2.3s'],
  ])
})

test('页面引导补丁会串联应用本轮用量计时补丁', () => {
  const window = { console: { warn() {}, info() {} } }
  window.window = window
  const context = vm.createContext(window)
  vm.runInContext(chatAnswerBootScript(), context)
  vm.runInContext(
    `window.__ModuleLoader__ = { load(v) { window.reg = v } }; window.__ModuleLoader__.load({ id: '@deepseek-ai/dsh-client-ui-chat', factory: function() { ${fixtureSource} } })`,
    context
  )
  assert.ok(String(context.reg.factory).includes(CHAT_TURN_USAGE_TIMING_MARKER))
})

test('rc.2 已写入旧计时补丁时恢复步骤列表，并保留宿主的分支条件', () => {
  const stale = `${CHAT_TURN_USAGE_TIMING_MARKER}
    function tailData(context) {
      const turn = context.turn;
      const closing = turn.steps.map(step => step.data).sort((a,b) => a.seq-b.seq).findLast(hasText) ?? null;
      return { closing, branchUnavailable: closing === null || context.interrupted, finalized };
    }
    return tailData;`
  const repaired = patchTurnUsageTimingChatSource(stale)
  assert.equal(repaired.status, 'applied')
  const tailData = new Function('hasText', repaired.text)(node => Boolean(node.text))
  const turn = { steps: [{ data: { seq: 2 } }, { data: { seq: 1, text: '正文' } }] }
  const result = tailData({ turn, interrupted: false })
  assert.deepEqual(result.finalized.map(step => step.seq), [1, 2])
  assert.equal(result.closing.text, '正文')
  assert.equal(result.branchUnavailable, false)
  assert.equal(tailData({ turn, interrupted: true }).branchUnavailable, true)
  assert.equal(patchTurnUsageTimingChatSource(repaired.text).status, 'patched')
})

test('真实宿主回合结束时，计时取第一步，分支取最后一条正文', { skip: !process.env.DSH_BOOT_MODULE }, () => {
  const host = createRequire(process.env.DSH_BOOT_MODULE)
  const dir = path.dirname(host.resolve('@deepseek-ai/dsh-client-ui-chat/package.json'))
  const realChatClient = readFileSync(path.join(dir, 'lib', 'client.js'), 'utf8')
  const res = patchTurnUsageTimingChatSource(realChatClient)
  assert.ok(res.status === 'applied' || res.status === 'patched', `unexpected status: ${res.status}`)
  assert.ok(res.text.includes(CHAT_TURN_USAGE_TIMING_MARKER))
  assert.doesNotThrow(() => new Function(res.text))
  assert.equal(patchTurnUsageTimingChatSource(res.text).status, 'patched')

  // A missing local in the injected call only throws when a turn actually closes.
  const timing = res.text.slice(res.text.indexOf('function tavernAttachTurnTiming('), res.text.indexOf('function tavernTurnTimingLabels('))
  const tail = res.text.slice(res.text.indexOf('function tailData('), res.text.indexOf('const turnTailDefinition='))
  const tailData = new Function('turnLocation', 'hasText', 'isSessionEvent', 'deriveTurnTokenUsage',
    timing + tail + ';return tailData')(context => context.turn, () => true, () => true, () => ({ totalTokens: 12 }))
  const step = (seq, delay) => ({ data: new Map([['assistant-step', {
    finalNode: { seq, timing: { stepStartTime: 1000, firstTokenTime: 1000 + delay } },
  }]]) })
  const end = { event: { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'stop' } } } }
  const context = { matches: [end], turn: { start: { time: 1000 }, steps: [step(3, 400), step(1, 200)] } }
  const result = tailData({ ...context, start: { event: { type: 'turn/start' } } })
  assert.equal(result.closing.finalNode.seq, 3)
  assert.equal(result.tokenUsage.tavernTtftMs, 200)
  assert.equal(tailData(context).tavernUsageTiming.tavernTotalDurationMs, 2000)
})

test('详细模式缺少整轮统计时仍可打开用量浮层，保留已知计时并兼容旧补丁', () => {
  const withAction = source => source.replace('return { TurnUsagePanel, tailData };', `
    function actions(data, detailed) {
      const t = key => key === 'message.turnUsage.title' ? '本轮用量' : key;
      return { usageAction:detailed&&data.tokenUsage!==void 0?(0,react_jsx_runtime.jsx)(TurnUsagePanel,{usage:data.tokenUsage,t}):null };
    }
    return { actions, tailData };`)
  const old = patchTurnUsageTimingChatSource(fixtureSource).text
  const upgraded = patchTurnUsageTimingChatSource(withAction(old))
  assert.equal(upgraded.status, 'applied')
  assert.equal(upgraded.text, patchTurnUsageTimingChatSource(withAction(fixtureSource)).text)
  assert.equal(patchTurnUsageTimingChatSource(upgraded.text).status, 'patched')
  const { actions, tailData } = new Function(upgraded.text)()
  const end = { event: { data: { turn: 1 }, time: 2200 } }
  const data = tailData({}, end, { start: { time: 1000 } }, [], undefined)
  assert.equal(data.tokenUsage, undefined)
  assert.equal(actions(data, false).usageAction, null)
  const render = data => {
    const action = actions(data, true).usageAction
    const panel = action.type(action.props)
    assert.equal(panel.props.children[0].type, 'button')
    return flattenPairs(panel)
  }
  assert.deepEqual(render(data), [
    ['dt', 'message.turnUsage.output'], ['dd', ['数据不完整', false]],
    ['dt', '总时长'], ['dd', '1.2s'],
  ])
  assert.deepEqual(render({})[1], ['dd', ['数据不完整', false]])
  assert.deepEqual(render({ tokenUsage: { totalTokens: 10, outputTokens: 0 } })[1], ['dd', ['0 tok', false]])
})
