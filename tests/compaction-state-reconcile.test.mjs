import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { JSDOM } from 'jsdom'

const turnActionsSource = readFileSync(new URL('../tavern-plugin/src/client/turn-actions.js', import.meta.url), 'utf8')
const themeCssSource = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')

function createCompactionHarness() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  let currentSnapshot = { phase: 'ready', view: null }
  const listeners = new Set()
  const store = {
    setView(next) {
      currentSnapshot = { phase: 'ready', view: next }
      listeners.forEach(fn => fn())
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    getSnapshot() {
      return currentSnapshot
    }
  }

  const sandbox = {
    React,
    Date,
    Number,
    String,
    Boolean,
    Object,
    Set,
    Map,
    isPlayMode: mode => mode === 'story' || mode === 'script',
    debugViewOn: () => false,
    useLiveTavernView: () => React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot),
    rpc: async () => ({}),
    liveTavernView: { invalidate() {} },
    tavernErrorHub: { report() {} }
  }
  const sliceStart = turnActionsSource.indexOf('const COMPACTION_TERMINAL_STATUSES')
  const api = vm.runInNewContext(
    turnActionsSource.slice(sliceStart) + '\n({ compactionRuns, isServerCompactionSettled, useCompactionState })',
    sandbox,
    { filename: 'turn-actions.js' }
  )

  const container = dom.window.document.getElementById('root')
  const root = createRoot(container)
  let latest = null
  function Probe({ sessionId }) {
    latest = api.useCompactionState(sessionId, [['contextCompaction']])
    return React.createElement('div', { 'data-running': String(latest.running) })
  }

  return {
    api,
    store,
    get latest() { return latest },
    async mount(sessionId) {
      await act(async () => { root.render(React.createElement(Probe, { sessionId })) })
    },
    async updateView(view) {
      await act(async () => { store.setView(view) })
    },
    async run(fn) {
      await act(async () => { fn() })
    },
    async cleanup() {
      await act(async () => { root.unmount() })
      dom.window.close()
      globalThis.window = prevWindow
      globalThis.document = prevDocument
      globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv
    }
  }
}

test('手动压缩 RPC 挂起或丢失回调时，服务端 operation 进入终态后自动收敛并清除本地 running 状态', async t => {
  const h = createCompactionHarness()
  t.after(() => h.cleanup())
  const sid = 'sess-1'

  // 初始存在上一次已完成的旧压缩记录
  await h.updateView({ mode: 'story', contextCompaction: { operation: { id: 'op-old', status: 'completed', completedAt: Date.now() - 60000 } } })
  await h.mount(sid)
  assert.equal(h.latest.running, false)

  // 点击手动压缩：此时服务端仍停留在旧终态 op-old，本地应保持 running=true 不被旧操作误清理
  let runToken = null
  await h.run(() => { runToken = h.api.compactionRuns.start(sid, h.latest.operation) })
  assert.equal(h.latest.running, true)
  assert.equal(h.api.compactionRuns.get(sid)?.phase, 'running')

  // 服务端新压缩开始运行
  await h.updateView({ mode: 'story', contextCompaction: { operation: { id: 'op-new', status: 'running', startedAt: Date.now() } } })
  assert.equal(h.latest.running, true)
  assert.equal(h.api.compactionRuns.get(sid)?.sawServerRunning, true)

  // 服务端压缩完成，但 runCompaction RPC 一直未返回
  await h.updateView({ mode: 'story', contextCompaction: { operation: { id: 'op-new', status: 'completed', completedAt: Date.now() } } })
  assert.equal(h.latest.running, false)
  assert.equal(h.api.compactionRuns.get(sid), null)

  // 随后超时/断连的旧 RPC 才抛出错误：不应覆盖已收敛的干净状态
  const applied = h.api.compactionRuns.finish(sid, runToken, { phase: 'failed', message: 'timeout' })
  assert.equal(applied, false)
  assert.equal(h.api.compactionRuns.get(sid), null)
})

test('漏掉服务端 running 帧直接收到新终态 operation.id 时，也能自动清除本地 running 状态', async t => {
  const h = createCompactionHarness()
  t.after(() => h.cleanup())
  const sid = 'sess-2'

  await h.updateView({ mode: 'story', contextCompaction: { operation: { id: 'op-1', status: 'completed', completedAt: Date.now() - 10000 } } })
  await h.mount(sid)

  await h.run(() => { h.api.compactionRuns.start(sid, h.latest.operation) })
  assert.equal(h.latest.running, true)

  // 断线重连后直接看到新操作 op-2 已进入 partial/completed 终态
  await h.updateView({ mode: 'story', contextCompaction: { operation: { id: 'op-2', status: 'partial', completedAt: Date.now() } } })
  assert.equal(h.latest.running, false)
  assert.equal(h.api.compactionRuns.get(sid), null)
})

test('非故事模式无 contextCompaction 时，本地 running 保持到 RPC finish 才结束', async t => {
  const h = createCompactionHarness()
  t.after(() => h.cleanup())
  const sid = 'sess-card'

  await h.updateView({ mode: 'card', contextCompaction: null })
  await h.mount(sid)

  let token = null
  await h.run(() => { token = h.api.compactionRuns.start(sid, null) })
  assert.equal(h.latest.running, true)

  await h.run(() => { h.api.compactionRuns.finish(sid, token, null) })
  assert.equal(h.latest.running, false)
  assert.equal(h.api.compactionRuns.get(sid), null)
})

test('theme.css 为宿主上下文悬浮窗补齐半透明皮肤下的不透明衬底', () => {
  assert.match(themeCssSource, /\[role="dialog"\]\[style\*="--dsh-context-"\]/)
  const matches = themeCssSource.match(/\[role="dialog"\]\[style\*="--dsh-context-"\]/g) || []
  assert.equal(matches.length, 2, '浅色衬底规则与深色 color-scheme 规则都应覆盖上下文悬浮窗')
})

test('桌面与窄屏上下文触发器拦截不依赖旧 CSS Module hash，可命中 DSH 0.2.2 X0HXfW_trigger 与英文标签', () => {
  const requestContextSource = readFileSync(new URL('../tavern-plugin/src/client/features/request-context.js', import.meta.url), 'utf8')
  const match = requestContextSource.match(/const NATIVE_CONTEXT_TRIGGER_SELECTOR = \[([\s\S]*?)\]\.join\(", "\);/)
  assert.ok(match, 'request-context.js 应定义 NATIVE_CONTEXT_TRIGGER_SELECTOR')
  const selector = vm.runInNewContext('[' + match[1] + '].join(", ")')
  const dom = new JSDOM(`<!doctype html><html><body>
    <div data-composer-dock>
      <span style="anchor-name: --dsh-context-r1;" class="X0HXfW_root">
        <button type="button" class="X0HXfW_trigger" aria-label="上下文已用 10%" aria-haspopup="dialog"><span>10%</span></button>
      </span>
      <span class="other_root">
        <button type="button" class="other_trigger" aria-label="Context used 10%" aria-haspopup="dialog"><span>10%</span></button>
      </span>
    </div>
  </body></html>`)
  const zhBtn = dom.window.document.querySelector('.X0HXfW_trigger')
  const zhSpan = zhBtn.querySelector('span')
  const enBtn = dom.window.document.querySelector('.other_trigger')
  assert.equal(zhSpan.closest(selector), zhBtn)
  assert.equal(enBtn.closest(selector), enBtn)
  dom.window.close()
})

test('CandidateDockActions 将压缩状态横幅渲染在操作栏之外，覆盖进行中/失败/完成三态并支持关闭', () => {
  const playControlsSource = readFileSync(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
  assert.match(playControlsSource, /function compactionCompletedLabel\(operation\)/)
  assert.match(playControlsSource, /const localFailed = !compacting && localCompaction && localCompaction\.phase === "failed"/)
  assert.match(playControlsSource, /const localCompleted = !compacting && localCompaction && localCompaction\.phase === "completed"/)
  const banner = readFileSync(new URL('../tavern-plugin/src/ui/chat/CompactionNodes.tsx', import.meta.url), 'utf8')
  assert.match(playControlsSource, /CompactionStatusBannerUi, \{\s*phase: statusPhase,[\s\S]*?onDismiss: dismissCompactionStatus/)
  assert.match(banner, /data-phase=\{phase\}/)
  assert.match(banner, /phase === 'running' \? <Spinner/)
  assert.match(banner, /closable=\{phase !== 'running'/)
  assert.match(playControlsSource, /return h\(React\.Fragment, null,\s*(?:typeof props\.useInput[^\n]+\s*)?compactionStatus,[\s\S]*?h\("div", \{ className: "dsh-tavern-dock-actions"/)
  assert.match(themeCssSource, /\.fork-compaction-status\[data-phase="running"\]/)
  assert.match(themeCssSource, /\.fork-compaction-status\[data-phase="failed"\]/)
  assert.match(themeCssSource, /\.fork-compaction-status\[data-phase="completed"\]/)
})
