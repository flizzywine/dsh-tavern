import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { candidatePanelForRound } from '../tavern-plugin/lib/domain/play-interaction-flow.js'

const source = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
const component = source.slice(source.indexOf('function CandidateAction('), source.indexOf('function TavernRollbackAction('))

function mount(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const { window } = dom
  const { document } = window
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.querySelector('main'))
  let mounted = true
  function unmount() {
    if (mounted) act(() => root.unmount())
    mounted = false
  }
  t.after(() => {
    unmount()
    Object.assign(globalThis, previous)
    window.close()
  })

  const reads = []
  let task = null
  let panel = null
  let visible = true
  Object.defineProperty(document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden' })
  const CandidateAction = vm.runInNewContext(component + '; CandidateAction', {
    React, candidatePanelForRound, document, tavernModernUi: loadWorkbenchUi(),
    useMobileBodyEditSheet: () => false, liveTavernView: { invalidate() {} },
    window: { setTimeout, clearTimeout, addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window) },
    useCandidatePanel: () => panel,
    useRegenPanel: () => null,
    useCandidateRound: () => task,
    useTavernPlayerInputSubmitting: () => false,
    useTavernSessionMode: () => 'story',
    isPlayMode: () => true,
    latestTavernAssistantMessageId: ({ messageId }) => messageId,
    useLiveTavernView: () => ({ view: { canRegenerate: true } }),
    useTavernCoordination: () => ({ view: null }),
    describeTavernActivity: () => ({ busy: false }),
    tavernCoordination: { invalidate: sessionId => reads.push([sessionId, Date.now()]) },
  })

  return {
    reads, unmount,
    advance(ms) { act(() => t.mock.timers.tick(ms)) },
    visibility(value) { visible = value; document.dispatchEvent(new window.Event('visibilitychange')) },
    focus() { window.dispatchEvent(new window.Event('focus')) },
    render({ sessionId = 'game', messageId = 'reply', running = false, nextTask = null, nextPanel = null } = {}) {
      task = nextTask
      panel = nextPanel
      act(() => root.render(React.createElement(CandidateAction, {
        sessionId, messageId,
        useSession: select => select({ running }),
        useChat: select => select({ messageId }),
        useInput: select => select({ draft: '' }),
      })))
    },
  }
}

test('候选项状态未变化也按 3.5 / 7.5 / 11.5 秒补查，三次后停止定时查询', t => {
  const h = mount(t)
  h.render({ running: true })
  h.advance(1000)
  assert.deepEqual(h.reads, [])
  h.render()
  h.advance(3499)
  assert.deepEqual(h.reads, [])
  h.advance(1)
  h.advance(3999)
  assert.deepEqual(h.reads, [['game', 4500]])
  h.advance(1)
  h.advance(4000)
  h.advance(12000)
  assert.deepEqual(h.reads, [['game', 4500], ['game', 8500], ['game', 12500]])
  h.focus()
  assert.deepEqual(h.reads.at(-1), ['game', 24500])
})

test('切换会话取消旧补查并给新回合独立计时，卸载后释放定时器和监听', t => {
  const h = mount(t)
  h.render()
  h.advance(3500)
  h.render({ sessionId: 'other' })
  h.advance(3500)
  h.visibility(false)
  h.focus()
  assert.deepEqual(h.reads, [['game', 3500], ['other', 7000]])
  h.visibility(true)
  assert.deepEqual(h.reads.at(-1), ['other', 7000])
  h.unmount()
  h.visibility(true)
  h.focus()
  h.advance(20000)
  assert.deepEqual(h.reads, [['game', 3500], ['other', 7000], ['other', 7000]])
})

test('候选项失败进入终态或面板已就绪时，取消补查和切回页面的监听', t => {
  const h = mount(t)
  h.render()
  h.advance(3500)
  h.render({ nextTask: { status: 'failed', terminal: true } })
  h.focus()
  h.visibility(true)
  h.advance(12000)
  assert.deepEqual(h.reads, [['game', 3500]])

  h.render({ messageId: 'next-reply' })
  h.render({ messageId: 'next-reply', nextPanel: { sessionId: 'game', messageId: 'next-reply', phase: 'ready' } })
  h.focus()
  h.visibility(true)
  h.advance(12000)
  assert.deepEqual(h.reads, [['game', 3500]])
})
