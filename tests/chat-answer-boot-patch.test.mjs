import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readClientSource } from './helpers/runtime-artifacts.mjs'
import vm from './fixtures/client-vm.mjs'
import { chatAnswerBootScript, patchTrajectoryPromptOrder, patchTrajectoryRawCopy, TRAJECTORY_UI_MODULE_ID } from '../tavern-plugin/lib/domain/chat-answer-boot-patch.js'
import { CHAT_ANSWER_STEP_MARKER } from '../tavern-plugin/lib/domain/chat-answer-step.js'

const bootRoot = process.env.DSH_BOOT_MODULE ? process.env.DSH_BOOT_MODULE.split(path.sep + 'node_modules' + path.sep)[0] : ''
const runtime = process.env.TAVERN_DSH_RUNTIME || bootRoot || path.resolve('config/cli-runtime')
let chatClient = '', trajectoryClient = ''
try { chatClient = readFileSync(path.join(runtime, 'node_modules', '@deepseek-ai', 'dsh-client-ui-chat', 'lib', 'client.js'), 'utf8') } catch {}
try { trajectoryClient = readFileSync(path.join(runtime, 'node_modules', '@deepseek-ai', 'dsh-client-ui-trajectory', 'lib', 'client.js'), 'utf8') } catch {}

const trajectoryOrder = 'function layoutEntryOrder(entry) { return entry.kind === "system" && entry.change.kind === "initial" ? Number.NEGATIVE_INFINITY : entry.seq }'

test('the built host embeds a self-contained page patch with keepNames enabled', async () => {
  const { build } = createRequire(import.meta.url)('esbuild')
  const result = await build({ entryPoints: [fileURLToPath(new URL('../tavern-plugin/lib/domain/chat-answer-boot-patch.js', import.meta.url))], bundle: true, write: false, keepNames: true, format: 'iife', globalName: 'built' })
  const host = vm.createContext({})
  vm.runInContext(result.outputFiles[0].text, host)
  const warnings = [], context = vm.createContext({ console: { warn: (...args) => warnings.push(args) } })
  context.window = context
  vm.runInContext(host.built.chatAnswerBootScript(), context)
  vm.runInContext('window.__ModuleLoader__ = { load(value) { window.registration = value } }; window.__ModuleLoader__.load({id:"@deepseek-ai/dsh-client-ui-chat",factory:function(){function latestAnswer(turn){return turn.steps.at(-1)};return latestAnswer}})', context)
  assert.match(String(context.registration.factory), /dsh-tavern:answer-step/)
  vm.runInContext(`window.__ModuleLoader__.load({ id: ${JSON.stringify(TRAJECTORY_UI_MODULE_ID)}, factory: function() { ${trajectoryOrder}; return layoutEntryOrder } })`, context)
  const order = context.registration.factory()
  const opening = { kind: 'node', seq: 7 }
  const firstRequest = { kind: 'system', change: { kind: 'initial' }, request: { turn: 2 }, seq: 22 }
  assert.deepEqual([firstRequest, opening].sort((left, right) => order(left) - order(right)), [opening, firstRequest])
  assert.equal(order({ ...firstRequest, request: undefined }), Number.NEGATIVE_INFINITY, 'session-level initial prompt remains pinned')
  assert.deepEqual(warnings, [])
})

function page() {
  const window = { console: { warn() {}, info() {} } }
  window.window = window
  const context = vm.createContext(window)
  vm.runInContext(chatAnswerBootScript(), context)
  return context
}

test('页面补丁拦住排队与实时两个阶段的注册，改写真实宿主对话界面的 latestAnswer（#254）', { skip: !chatClient && '需要一套 DSH 0.2.1 运行时' }, () => {
  const context = page()
  // The host's queue loader, then its live loader assigned onto the same object.
  vm.runInContext('window.__ModuleLoader__ = { pendingQueue: [], load(registration) { this.pendingQueue.push(registration) } }', context)
  vm.runInContext(chatClient, context)
  const queued = context.__ModuleLoader__.pendingQueue[0]
  assert.equal(queued.id, '@deepseek-ai/dsh-client-ui-chat')
  assert.ok(String(queued.factory).includes(CHAT_ANSWER_STEP_MARKER), 'the queued factory is patched')

  const live = []
  vm.runInContext('window.__ModuleLoader__.load = registration => window.__live.push(registration)', Object.assign(context, { __live: live }))
  vm.runInContext(chatClient, context)
  assert.ok(String(live[0].factory).includes(CHAT_ANSWER_STEP_MARKER), 'a registration after the live loader takes over is patched too')
})

test('轨迹补丁适配原生模块而且只应用一次', { skip: !trajectoryClient && '需要原生 DSH 轨迹界面' }, () => {
  const context = page()
  vm.runInContext('window.__ModuleLoader__ = { load(registration) { window.registration = registration } }', context)
  vm.runInContext(trajectoryClient, context)
  assert.equal(context.registration.id, TRAJECTORY_UI_MODULE_ID)
  const factory = String(context.registration.factory)
  assert.match(factory, /TavernRawContent,\s*\{\s*record:/)
  assert.equal(patchTrajectoryRawCopy(factory).status, 'patched')
  if (trajectoryClient.includes('orderLayoutEntries')) {
    assert.match(factory, /orderLayoutEntries/)
    assert.deepEqual(patchTrajectoryPromptOrder(factory), { status: 'unmatched', text: factory })
  } else {
    assert.match(factory, /trajectory-prompt-order/)
    assert.deepEqual(patchTrajectoryPromptOrder(factory), { status: 'patched', text: factory })
  }
  assert.equal(patchTrajectoryPromptOrder('function unrelated(x) { return x.seq }').status, 'unmatched')
})

test('回答步骤的两个座位各显示自己的块：过程座只有思考，回复座不重复思考（#254）', async () => {
  const client = await readClientSource()
  // 「流式显示思维链」把整轮思考汇总到收尾行；过程座位让位，同一段思考不画两遍。
  assert.match(client, /React\.createElement\(TavernAssistantReasoningSlot,\s*\{\s*node:\s*props\.node,\s*sessionId:\s*props\.sessionId\s*\}\)/)
  assert.match(client, /turnReasoningNode/)
  assert.match(client, /input\.groupPart\s*!==\s*"response"\s*\|\|\s*block\.kind\s*!==\s*"reasoning"/)
  assert.match(client, /groupPart:\s*props\.groupPart,/)
})

test('轨迹原始内容按顺序复制文本块，保留空白并反馈剪贴板失败', async () => {
  const context = page()
  const writes = []
  let status
  context.react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: initial => [initial, value => { status = value }],
    useEffect() {}
  }
  context.ui = { Button: 'button', async writeClipboard(text) { writes.push(text); return writes.length === 1 } }
  vm.runInContext(`
    window.__ModuleLoader__ = { load(registration) { window.registration = registration } }
    window.__ModuleLoader__.load({ id: "${TRAJECTORY_UI_MODULE_ID}", factory: function () {
      const _deepseek_ai_dsh_client_ui_primitives = window.ui
      const react_jsx_runtime = { jsx: react.createElement }
      function trajectoryRecordId(cell) { return cell.index }
      function markdownSource(record) { return record.cell.inputDetail }
      function MarkdownRecordContent() { react.useState() }
      return (activeTab, record) => activeTab === "raw" && (0, react_jsx_runtime.jsx)(MarkdownRecordContent, { record, t: key => key })
    } })
  `, context)
  const render = context.registration.factory()
  function button(cell) {
    const raw = render('raw', { cell })
    const content = raw.type(raw.props)
    if (!content.children.length) return null
    const copy = content.children[0]
    return copy.type(copy.props).children[0]
  }
  await button({ sourceBlocks: [{ content: '  开头\n' }, { attachment: {}, content: 'image' }, { content: '正文 ' }] }).props.onClick()
  assert.equal(status, 'copied')
  await button({ thinkingDetail: '思考', outputDetail: '答复' }).props.onClick()
  assert.equal(status, 'copy.failed')
  await button({ inputDetail: '提问' }).props.onClick()
  assert.deepEqual(writes, ['  开头\n\n\n正文 ', '思考\n\n答复', '提问'])
  assert.equal(button({ sourceBlocks: [{ attachment: {} }] }), null)
})
