import { readClientSource } from './helpers/runtime-artifacts.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import { parseExpressionAt } from 'acorn'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const source = await readClientSource()

// 当前对话不是游戏（no-session / no-chat / empty-view）时，酒馆状态显示空态提示，
// 不能把「出错了，请稍后再试」推进错误中心；真正的读取失败仍照常上报。
function render(liveState) {
  const start = source.indexOf('function TavernStatusPanel(')
  assert.ok(start >= 0, '找不到酒馆状态面板')
  const node = parseExpressionAt(source, start, { ecmaVersion: 'latest' })
  const persistentErrors = {}
  const calls = []
  const context = {
    React: {
      useState: value => [value, () => {}],
      useRef: value => ({ current: value ?? null }),
      useEffect: callback => { callback() },
      createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) })
    },
    DshPanelHeader: () => {},
    useStatusGuideDraft: () => ({ text: "", busy: false }),
    useTavernConfirm: () => async () => true,
    usePersistentError: source => {
      if (!(source in persistentErrors)) persistentErrors[source] = ''
      return [persistentErrors[source], value => {
        persistentErrors[source] = String(value && value.message || value || '')
        calls.push([source, persistentErrors[source]])
      }]
    },
    useLiveTavernView: () => liveState,
    isMissingTavernCardError: () => false,
    playerErrorText: (error, { fallback } = {}) => error || fallback,
    latestTavernAssistantMessageId: () => null,
    notifyTavernDataChanged: () => {},
    rpc: async () => ({}),
    window: { addEventListener() {}, removeEventListener() {} }
  }
  const component = vm.runInNewContext('(' + source.slice(start, node.end) + ')', context)
  const tree = component({
    sessionId: 'session-empty',
    useSession: selector => selector({ running: false }),
    useChat: () => null
  })
  const texts = []
  ;(function walk(value) {
    if (typeof value === 'string') { texts.push(value); return }
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(walk); return }
    for (const child of value.children || []) walk(child)
  })(tree)
  return { persistentErrors, texts, calls }
}

for (const reason of ['no-session', 'no-chat', 'empty-view']) {
  test(`重试耗尽后的 ${reason} 是空态，不是错误中心里的「出错了」`, () => {
    const { persistentErrors, texts, calls } = render({ view: null, phase: 'unavailable', error: reason })
    assert.equal(persistentErrors['酒馆状态'], '', `${reason} 不得上报为持久错误`)
    assert.ok(calls.some(([source, value]) => source === '酒馆状态' && value === ''), '空态必须主动调用 setError("") 清空错误中心')
    assert.ok(texts.includes('选择人物卡后，这里会显示持续状态。'), '空态应提示选择人物卡')
    assert.ok(!texts.some(text => text.includes('出错了')), '空态不得显示通用错误文案')
  })
}

test('真正的读取失败仍上报错误中心', () => {
  const { persistentErrors, texts } = render({ view: null, phase: 'unavailable', error: '读取存档超时' })
  assert.equal(persistentErrors['酒馆状态'], '读取存档超时')
  assert.ok(texts.includes('读取存档超时'))
})

test('重试期间显示重新连接提示，不报错', () => {
  const { persistentErrors, texts } = render({ view: null, phase: 'retrying', error: '' })
  assert.equal(persistentErrors['酒馆状态'], '')
  assert.ok(texts.includes('正在重新连接酒馆状态…'))
})

test('酒馆状态只在用户确认后升级本局，成功后收起提示', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  const conversions = []
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (method === '') return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (method === 'convertSaveToSingleFile') conversions.push(route.request().postDataJSON().sessionId)
    return route.fulfill({ json: { ok: true, phase: 'completed', suggestSingleFile: conversions.length === 0 } })
  })
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};' })
  await page.addScriptTag({ content: source.replace('function TavernSaveUpgrade(', 'window.testSaveUpgrade = TavernSaveUpgrade; function TavernSaveUpgrade(') })
  await page.evaluate(() => {
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(
      modules.react.createElement(window.testSaveUpgrade, { sessionId: 's1', busy: false }))
  })
  const prompt = page.getByText('升级存档格式（更快更省空间）', { exact: true })
  await prompt.waitFor()
  const upgrade = page.getByRole('button', { name: '升级', exact: true })
  await upgrade.click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual(conversions, [])
  await upgrade.click()
  await page.getByRole('button', { name: '开始升级', exact: true }).click()
  await prompt.waitFor({ state: 'hidden' })
  assert.deepEqual(conversions, ['s1'])
})
