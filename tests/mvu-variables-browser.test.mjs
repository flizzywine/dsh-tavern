import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { clientControls } from './fixtures/native-controls.mjs'
import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
import { MVU_HIDDEN_SENTINEL, maskMvuStatDataForDisplay, maskMvuStatDataForEditor, restoreHiddenMvuStatData } from '../tavern-plugin/lib/domain/mvu-visibility.js'

// 真实 DOM 上的状态面板回归：展开、改字段、保存时只写当前楼层。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SEARCH_ROOTS = [path.join(root, 'tavern-plugin/node_modules'), path.join(root, 'node_modules')]
function loadPackage(name) {
  let failure = null
  for (const base of SEARCH_ROOTS) {
    try { return createRequire(path.join(base, 'noop.js'))(name) } catch (error) { failure = error }
  }
  throw new Error('缺少测试依赖 ' + name + '：' + (failure && failure.message))
}

const { JSDOM } = loadPackage('jsdom')
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://127.0.0.1:41661/' })
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true
})) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true })

const React = loadPackage('react')
const { createRoot } = loadPackage('react-dom/client')
const act = React.act || loadPackage('react-dom/test-utils').act

function panelFactory() {
  const domain = ['mvu-visibility.js', 'mvu-variable-editor.js'].map(file =>
    readFileSync(path.join(root, 'tavern-plugin/lib/domain', file), 'utf8')
      .replace(/\r?\nexport \{[\s\S]*\}\r?\n?$/, '\n')).join('\n')
  const panel = readFileSync(path.join(root, 'tavern-plugin/src/client/modules/mvu-variables.js'), 'utf8')
  const controls = clientControls(React)
  const tavernModernUi = loadWorkbenchUi()
  const factory = new Function('React', 'rpc', 'liveTavernView', 'tavernModernUi', ...Object.keys(controls), domain + '\n' + panel + '\nreturn { TavernMvuVariables };')
  return (...args) => factory(...args, tavernModernUi, ...Object.values(controls))
}

const view = {
  latestAssistantTurn: 2,
  tavernHelper: {
    mvuEnabled: true,
    lifecycleRevision: 7,
    turnMessageIds: { 2: 1 },
    messages: [
      { message_id: 0, role: 'user', swipe_id: 0, variables: [] },
      { message_id: 1, role: 'assistant', swipe_id: 0, variables: {
        stat_data: { 生命: 5, 背包: ['药'] },
        schema: { 生命: 'number' },
        display_data: { 生命: '生命值' }
      } }
    ]
  }
}

test('MVU 面板展开当前楼层、改字段并保留 schema', async () => {
  const calls = []
  const invalidated = []
  const factory = panelFactory()
  const { TavernMvuVariables } = factory(React, async function (method, args, sessionId) {
    calls.push({ method, args, sessionId })
    return { updated: true }
  }, { invalidate(sessionId) { invalidated.push(sessionId) } })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  await act(async () => { reactRoot.render(React.createElement(TavernMvuVariables, { sessionId: 'game', view })) })
  try {
    const toggle = Array.from(host.querySelectorAll('button')).find(button => /MVU 变量/.test(button.textContent))
    assert.ok(toggle)
    await act(async () => { toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    assert.match(host.textContent, /第 2 轮楼层 #1 的 MVU 状态数据/)
    const field = Array.from(host.querySelectorAll('.dsh-mvu-field')).find(label => label.textContent.includes('生命'))
    assert.ok(field)
    const input = field.querySelector('input')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, '9')
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    const save = Array.from(host.querySelectorAll('button')).find(button => button.textContent === '保存修改')
    assert.equal(save.disabled, false)
    await act(async () => { save.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 10)) })
    assert.match(host.textContent, /已保存到当前楼层（第 2 轮）/)
    // the panel's own RPC (it writes as the player), not the page scripts' bridge
    const call = calls.find(item => item.method === 'updateMvuPanelVariables')
    assert.ok(call)
    assert.equal(call.sessionId, 'game')
    assert.deepEqual(call.args.option, { type: 'message', message_id: 1, swipe_id: 0 })
    assert.equal(call.args.expectedLifecycleRevision, 7)
    assert.equal(call.args.variables.stat_data['生命'], 9)
    assert.deepEqual(call.args.variables.schema, { 生命: 'number' })
    assert.deepEqual(call.args.variables.display_data, { 生命: '生命值' })
    assert.deepEqual(invalidated, ['game'])
  } finally {
    await act(async () => { reactRoot.unmount() })
    host.remove()
  }
})

async function openPanel(t, save, initial = view) {
  const { TavernMvuVariables } = panelFactory()(React, (_method, args) => save(args), { invalidate() {} })
  const host = document.createElement('div')
  const root = createRoot(host)
  t.after(() => act(async () => { root.unmount() }))
  const render = (view, sessionId = 'game') => act(async () => { root.render(React.createElement(TavernMvuVariables, { sessionId, view })) })
  const click = pattern => act(async () => { Array.from(host.querySelectorAll('button')).find(b => pattern.test(b.textContent)).click() })
  const edit = value => act(async () => {
    const input = host.querySelector('textarea, .dsh-mvu-field input')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await render(initial)
  await click(/MVU 变量/)
  return { host, render, click, edit }
}

test('面板派生保存后，视图刷新前重开和连续保存都使用最新结果', async t => {
  const calls = []
  const { host, edit, click } = await openPanel(t, args => {
    calls.push(args)
    return { updated: true, variables: { stat_data: { ...args.variables.stat_data, 等级: 2 } } }
  })
  await edit('9')
  await click(/^保存修改$/)
  await click(/MVU 变量/)
  await click(/MVU 变量/)
  assert.match(host.textContent, /等级/)
  await edit('8')
  await click(/^保存修改$/)
  assert.deepEqual(calls[1].variableUpdate.before, { 生命: 9, 背包: ['药'], 等级: 2 })
})

for (const tab of ['字段', 'JSON']) test(tab + '草稿遇到同楼外部保存时不能覆盖新值，还原后以新值为准', async t => {
  const calls = []
  const { host, render, edit, click } = await openPanel(t, args => { calls.push(args); return { updated: true } })
  if (tab === 'JSON') await click(/^JSON$/)
  await edit(tab === 'JSON' ? JSON.stringify({ 生命: 9, 背包: ['药'] }) : '9')
  const newer = structuredClone(view)
  newer.tavernHelper.messages[1].variables.stat_data.背包 = ['药', '书']
  await render(newer)
  await click(/^保存修改$/)
  assert.equal(calls.length, 0)
  assert.match(host.textContent, /变量未保存/)
  await click(/^还原$/)
  await edit(tab === 'JSON' ? JSON.stringify({ 生命: 8, 背包: ['药', '书'] }) : '8')
  await click(/^保存修改$/)
  assert.deepEqual(calls[0].variableUpdate.before, newer.tavernHelper.messages[1].variables.stat_data)
  assert.deepEqual(calls[0].variables.stat_data.背包, ['药', '书'])
})

test('保存后立即显示新档位，切换 JSON 或重新展开都不显示隐藏数值', async t => {
  const initial = structuredClone(view)
  const rules = initial.mvuVisibility = { '/状态/进度': { mode: 'tiered', tiers: [[0, '起步'], [60, '熟练']] } }
  initial.tavernHelper.messages[1].variables.stat_data.状态 = { 进度: 31 }
  const saved = { 生命: 9, 背包: ['药'], 状态: { 进度: 87 } }
  const { host, edit, click } = await openPanel(t, () => ({
    updated: true, variables: { stat_data: maskMvuStatDataForEditor(saved, rules) },
    displayData: maskMvuStatDataForDisplay(saved, rules)
  }), initial)
  assert.match(host.textContent, /🔒 起步/)
  await edit('9')
  await click(/^保存修改$/)
  assert.match(host.textContent, /🔒 熟练/)
  await click(/^JSON$/)
  assert.equal(JSON.parse(host.querySelector('textarea').value).状态.进度, MVU_HIDDEN_SENTINEL)
  await click(/^字段$/)
  await click(/MVU 变量/)
  await click(/MVU 变量/)
  assert.match(host.textContent, /🔒 熟练/)
  assert.doesNotMatch(host.textContent, /31|87|未知/)
})

async function conditionalPanel(t, mode) {
  const initial = structuredClone(view)
  const rules = initial.mvuVisibility = {
    '/进度': mode,
    '/备注': { mode: 'masked', revealWhen: { path: '/进度', atLeast: 60 } }
  }
  let state = initial.tavernHelper.messages[1].variables.stat_data = { 备注: '甲', 数量: 1, 进度: 31 }
  const calls = []
  const panel = await openPanel(t, args => {
    calls.push(args)
    state = restoreHiddenMvuStatData(args.variables.stat_data, state, rules, { lockHidden: true })
    state.进度 = state.数量 >= 2 ? 87 : 31
    return { updated: true, variables: { stat_data: maskMvuStatDataForEditor(state, rules) },
      displayData: maskMvuStatDataForDisplay(state, rules) }
  }, initial)
  await panel.edit('2')
  await panel.click(/^保存修改$/)
  return { ...panel, calls, saved: () => state }
}

test('刷新前连续保存 JSON，公开条件依赖隐藏值时保留第二次修改', async t => {
  const { host, edit, click, calls, saved } = await conditionalPanel(t, 'masked')
  await click(/^JSON$/)
  const json = () => JSON.parse(host.querySelector('textarea').value)
  await edit(JSON.stringify({ ...json(), 备注: '乙', 进度: 999 }))
  await click(/^保存修改$/)
  assert.equal(calls[1].variableUpdate.before.备注, '甲')
  assert.equal(calls[1].variables.stat_data.备注, '乙')
  assert.equal(calls[1].variables.stat_data.进度, MVU_HIDDEN_SENTINEL)
  assert.equal(saved().备注, '乙')
  assert.deepEqual(json(), { 备注: '乙', 数量: 2, 进度: MVU_HIDDEN_SENTINEL })
  await edit(JSON.stringify({ ...json(), 数量: 1 }))
  await click(/^保存修改$/)
  assert.deepEqual(json(), { 备注: MVU_HIDDEN_SENTINEL, 数量: 1, 进度: MVU_HIDDEN_SENTINEL })
  await click(/^字段$/)
  assert.equal(host.querySelectorAll('.dsh-mvu-hidden').length, 2)
})

test('控制字段未列出时，公开字段可编辑并能在字段与 JSON 间往返', async t => {
  const { host, edit, click, saved } = await conditionalPanel(t, 'unlisted')
  const first = () => host.querySelector('.dsh-mvu-field input').value
  assert.equal(first(), '甲')
  await edit('乙')
  await click(/^JSON$/)
  assert.deepEqual(JSON.parse(host.querySelector('textarea').value), { 备注: '乙', 数量: 2 })
  await edit(JSON.stringify({ 备注: '丙', 数量: 2 }))
  await click(/^字段$/)
  assert.equal(first(), '丙')
  await click(/^保存修改$/)
  assert.equal(saved().备注, '丙')
  assert.doesNotMatch(host.textContent, /进度|87/)
})

test('初次切换 JSON 保留公开值，控制条件变化后旧稿不能提交', async t => {
  const initial = structuredClone(view)
  initial.mvuVisibility = {
    '/进度': 'unlisted',
    '/备注': { mode: 'masked', revealWhen: { path: '/进度', atLeast: 60 } }
  }
  initial.tavernHelper.messages[1].variables.stat_data = { 备注: '甲', 数量: 2, 进度: 87 }
  const calls = []
  const { host, edit, click, render } = await openPanel(t, args => { calls.push(args); return { updated: true } }, initial)
  await click(/^JSON$/)
  const json = () => JSON.parse(host.querySelector('textarea').value)
  assert.deepEqual(json(), { 备注: '甲', 数量: 2 })
  await edit(JSON.stringify({ ...json(), 备注: '乙' }))
  const newer = structuredClone(initial)
  newer.tavernHelper.messages[1].variables.stat_data.进度 = 31
  await render(newer)
  await click(/^保存修改$/)
  assert.equal(calls.length, 0)
  await click(/^还原$/)
  assert.deepEqual(json(), { 备注: MVU_HIDDEN_SENTINEL, 数量: 2 })
})

test('全部隐藏的数组项只读，与占位符相同的公开文本仍能编辑', async t => {
  const initial = structuredClone(view)
  const rules = initial.mvuVisibility = { '/清单/*/进度': 'unlisted' }
  const state = initial.tavernHelper.messages[1].variables.stat_data = {
    数量: 1, 文字: MVU_HIDDEN_SENTINEL, 清单: [{ 进度: 87 }]
  }
  const calls = []
  const { host, edit, click } = await openPanel(t, args => {
    calls.push(args)
    const next = { ...args.variables.stat_data, 清单: state.清单 }
    return { updated: true, variables: { stat_data: maskMvuStatDataForEditor(next, rules) },
      displayData: maskMvuStatDataForDisplay(next, rules) }
  }, initial)
  assert.equal(host.querySelectorAll('.dsh-mvu-hidden').length, 1)
  await edit('2')
  await click(/^保存修改$/)
  assert.equal(host.querySelectorAll('.dsh-mvu-hidden').length, 1)
  await click(/^JSON$/)
  await edit(JSON.stringify({ 数量: 2, 文字: '新值', 清单: [999] }))
  await click(/^保存修改$/)
  assert.deepEqual(calls[1].variables.stat_data, { 数量: 2, 文字: '新值', 清单: [MVU_HIDDEN_SENTINEL] })
})

for (const session of ['game', 'other']) test('保存期间视图更新，迟到回包不覆盖' + (session === 'game' ? '新版本' : '其他会话'), async t => {
  let resolve
  const { host, render, edit, click } = await openPanel(t, () => new Promise(done => { resolve = done }))
  await edit('9')
  await click(/^保存修改$/)
  const newer = structuredClone(view)
  newer.tavernHelper.messages[1].variables.stat_data.生命 = 17
  await render(newer, session)
  await act(async () => { resolve({ updated: true, variables: { stat_data: { 生命: 9 } } }) })
  assert.equal(host.querySelector('input').value, '17')
})
