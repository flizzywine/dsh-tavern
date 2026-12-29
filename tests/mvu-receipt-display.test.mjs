import { readClientSource } from './helpers/runtime-artifacts.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

const source = await readClientSource()
const start = source.indexOf('function TavernMvuReceipt(props)')
const end = source.indexOf('function htmlPartHasPresentation(', start)
assert.ok(start >= 0 && end > start)
const sandbox = vm.createContext({ React: {
  createElement(type, props, ...children) { return { type, props, children } },
  useState(value) { return [value, () => {}] }
} })
vm.runInContext(source.slice(start, end), sandbox)

function findButton(node) {
  if (!node || typeof node !== 'object') return null
  if (node.type === 'button') return node
  return (Array.isArray(node) ? node : node.children || []).map(findButton).find(Boolean)
}

function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  return typeof node === 'object' ? textOf(node.children) : String(node)
}

test('等待中的结算直接重新投递，不询问指导意见；实际运行时仍禁用', async () => {
  const props = { latest: true, sessionId: 's', turn: 2, receipt: { status: 'pending' } }
  const waiting = sandbox.TavernMvuReceipt(props)
  assert.match(textOf(waiting), /变量结算等待中/)
  assert.match(textOf(waiting), /重新投递结算/)
  assert.ok(!findButton(waiting).props.disabled)
  const running = sandbox.TavernMvuReceipt({ ...props, busy: true })
  assert.equal(findButton(running).props.disabled, true)
  assert.match(textOf(running), /变量结算中…/)
  sandbox.askTavernText = async () => { assert.fail('redelivery must reuse the saved plan') }
  let request, invalidated
  sandbox.rpc = async (...args) => { request = args }
  sandbox.liveTavernView = { invalidate(sessionId) { invalidated = sessionId } }
  await findButton(waiting).props.onClick()
  assert.equal(request[0], 'retrySettlement')
  assert.equal(request[1].turn, 2)
  assert.equal(Object.hasOwn(request[1], 'guidance'), false)
  assert.equal(request[2], 's')
  assert.equal(invalidated, 's')
})

test('旧暂缓中断回执显示原因，并打开本轮变量重算', async () => {
  const summary = '旧版暂缓记录无法确认变量操作是否已处理。正文和已保存的变量已保留，请重试本轮变量结算。'
  const receipt = sandbox.TavernMvuReceipt({ latest: true, sessionId: 's', turn: 2, receipt: { status: 'interrupted', summary } })
  assert.match(textOf(receipt), /变量结算已中断/)
  assert.ok(textOf(receipt).includes(summary))
  assert.match(textOf(findButton(receipt)), /重试变量结算/)
  let request
  sandbox.rpc = async (...args) => { request = args }
  sandbox.askTavernText = async options => {
    assert.equal(options.title, '重新结算变量')
    await options.onSubmit('本轮指导')
  }
  await findButton(receipt).props.onClick()
  assert.equal(request[0], 'retrySettlement')
  assert.equal(request[1].turn, 2)
  assert.equal(request[1].guidance, '本轮指导')
  assert.equal(request[2], 's')
})

test('回执在存在未提交必交插件结算工具时显示明确提示，无缺失时不增加噪声 (#1899)', () => {
  const clean = sandbox.TavernMvuReceipt({ latest: false, sessionId: 's', turn: 12, receipt: { status: 'updated', changes: [] } })
  assert.doesNotMatch(textOf(clean), /必交插件结算工具未提交/)
  const missing = sandbox.TavernMvuReceipt({ latest: false, sessionId: 's', turn: 12, receipt: { status: 'updated', changes: [], missingRequiredTools: ['narrative_anchor_submit'] } })
  assert.match(textOf(missing), /本轮有 1 个必交插件结算工具未提交：narrative_anchor_submit/)

  const varStart = source.indexOf('function VariableReceipt(props)')
  const varEnd = source.indexOf('function VariableRetryButton(props)', varStart)
  assert.ok(varStart >= 0 && varEnd > varStart)
  const varSandbox = vm.createContext({
    React: { createElement(type, props, ...children) { return { type, props, children } } },
    VARIABLE_HIDDEN_ROOTS: /^\/(?:delta_data|display_data|schema)(?:\/|$)/,
    VariableGroups: () => null,
    useVariableReceiptSummary: () => null,
    variableLabel: path => ({ section: '', trail: [], key: String(path || '') })
  })
  vm.runInContext(source.slice(varStart, varEnd), varSandbox)
  const cleanVar = varSandbox.VariableReceipt({ receipt: { status: 'updated', changes: [] } })
  assert.doesNotMatch(textOf(cleanVar), /必交插件结算工具未提交/)
  const missingVar = varSandbox.VariableReceipt({ receipt: { status: 'updated', changes: [], missingRequiredTools: ['narrative_anchor_submit', 'fate_sync'] } })
  assert.match(textOf(missingVar), /本轮有 2 个必交插件结算工具未提交：narrative_anchor_submit、fate_sync/)
})

test('card summary uses only visible changes, collapses exact matches and falls back on broken callbacks', () => {
  const receiptStart = source.indexOf('function variableText(')
  const receiptEnd = source.indexOf('function VariableRetryButton(props)', receiptStart)
  let entries = []
  const sandbox = vm.createContext({
    React: {
      createElement(type, props, ...children) { return { type, props, children } },
      useState(value) { return [value, () => {}] },
      useEffect() {}
    },
    useTavernUiExtensions: () => 0,
    tavernUiExtensions: { variableReceiptSummaries: () => entries },
    hasMvuVisibilityRules: Boolean,
    matchMvuVisibilityRule: () => null,
    VARIABLE_MISSING: '（不存在）',
    VARIABLE_HIDDEN_ROOTS: /^\/(?:delta_data|display_data|schema)(?:\/|$)/
  })
  vm.runInContext(source.slice(receiptStart, receiptEnd), sandbox)
  const cost = { path: '/stat_data/shop/cost', before: '12', after: '10', operation: 'set', internal: 'private' }
  const time = { path: '/stat_data/time', before: '9', after: '10' }
  const tier = { path: '/stat_data/hidden', hidden: { mode: 'masked' } }
  const truncated = { path: '/stat_data/object', after: '{"secret":23,…(truncated)' }
  const mirror = { path: '/display_data/secret', after: 'same' }
  const receipt = { status: 'updated', changes: [cost, time, tier, truncated, mirror], sideEffects: [{ path: '/effects' }] }
  let input
  entries = [{ summarize: () => { throw new Error('broken') } }, { summarize: value => {
    input = value
    return { text: '<b>cost went down</b>', coveredPaths: [cost.path, tier.path, mirror.path, '/stat_data'] }
  } }]
  const props = { sessionId: 'game', turn: 3, receipt, visibility: {} }
  const rendered = sandbox.VariableReceipt(props)
  assert.equal(input.turn, 3)
  assert.deepEqual(JSON.parse(JSON.stringify(input.changes)), [
    { path: cost.path, before: '12', after: '10', operation: 'set' },
    { path: time.path, before: '9', after: '10', operation: '' }
  ])
  assert.ok(Object.isFrozen(input.changes[0]))
  assert.equal(input.playerAction, undefined)
  const text = rendered.children.find(node => node?.props?.className === 'fork-var-card-summary')
  assert.deepEqual(text.children, ['<b>cost went down</b>'])
  const ordinary = rendered.children.find(node => node?.type === sandbox.VariableGroups)
  assert.deepEqual(Array.from(ordinary.props.changes), [time, tier, truncated, mirror])
  const details = rendered.children.find(node => node?.type === 'details')
  assert.equal(details.props.open, undefined)
  assert.deepEqual(Array.from(details.children[1].props.changes), [cost])
  entries = [{ summarize: () => ({ text: 'bad', coveredPaths: [tier.path] }) }]
  const fallback = sandbox.VariableReceipt(props)
  assert.deepEqual(fallback.children.find(node => node?.type === sandbox.VariableGroups).props.changes, receipt.changes)
})
