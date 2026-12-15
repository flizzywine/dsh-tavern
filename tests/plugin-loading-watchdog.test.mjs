import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

const root = fileURLToPath(new URL('..', import.meta.url))
const modulePath = path.join(root, 'tavern-plugin/src/client/modules/plugin-loading-watchdog.js')
const builtClientPath = path.join(root, 'tavern-plugin/lib/client.js')

function loadWatchdogFactory() {
  const source = readFileSync(modulePath, 'utf8')
  const factory = vm.runInNewContext(
    `(function () {\n${source}\nreturn { createPluginLoadingWatchdog, PLUGIN_LOADING_WATCHDOG_DEFAULT_TIMEOUT_MS, PLUGIN_LOADING_WATCHDOG_SELECTOR, PLUGIN_LOADING_WATCHDOG_ATTR };\n})()`,
    { globalThis: {} },
    { filename: modulePath },
  )
  return factory
}

function createFakeTimers() {
  let nextId = 1
  const tasks = new Map()
  return {
    schedule(fn, delay) {
      const id = nextId++
      tasks.set(id, { fn, delay })
      return id
    },
    cancel(id) {
      tasks.delete(id)
    },
    count() {
      return tasks.size
    },
    delays() {
      return [...tasks.values()].map(item => item.delay)
    },
    flushAll() {
      const entries = [...tasks.entries()]
      tasks.clear()
      for (const [, task] of entries) task.fn()
    },
  }
}

async function flushMutations() {
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

function mountSkeleton(document) {
  const panel = document.createElement('section')
  panel.setAttribute('data-plugin-panel', 'true')
  const skeleton = document.createElement('div')
  skeleton.setAttribute('data-plugin-loading', 'true')
  panel.appendChild(skeleton)
  document.body.appendChild(panel)
  return { panel, skeleton }
}

test('normal load disappears before threshold: cancels timer and never renders recovery bar', async () => {
  const { createPluginLoadingWatchdog, PLUGIN_LOADING_WATCHDOG_ATTR } = loadWatchdogFactory()
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const timers = createFakeTimers()
  const watchdog = createPluginLoadingWatchdog({
    document: dom.window.document,
    window: dom.window,
    MutationObserver: dom.window.MutationObserver,
    timeoutMs: 15000,
    schedule: timers.schedule,
    cancel: timers.cancel,
    reload: () => {},
  })

  const stop = watchdog.start()
  assert.equal(timers.count(), 0)
  assert.equal(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`), null)

  const { panel } = mountSkeleton(dom.window.document)
  await flushMutations()
  assert.equal(timers.count(), 1)
  assert.deepEqual(timers.delays(), [15000])
  assert.equal(watchdog.inspect().watching, true)
  assert.equal(watchdog.inspect().visible, false)

  panel.remove()
  await flushMutations()
  assert.equal(timers.count(), 0)
  assert.equal(watchdog.inspect().watching, false)
  assert.equal(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`), null)

  stop()
  dom.window.close()
})

test('stuck skeleton past threshold shows recovery bar, reload triggers reload(), and skeleton removal auto-hides it', async () => {
  const { createPluginLoadingWatchdog, PLUGIN_LOADING_WATCHDOG_ATTR } = loadWatchdogFactory()
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const timers = createFakeTimers()
  let reloads = 0
  const watchdog = createPluginLoadingWatchdog({
    document: dom.window.document,
    window: dom.window,
    MutationObserver: dom.window.MutationObserver,
    timeoutMs: 15000,
    schedule: timers.schedule,
    cancel: timers.cancel,
    reload: () => { reloads += 1 },
  })

  const stop = watchdog.start()
  const { panel } = mountSkeleton(dom.window.document)
  await flushMutations()

  timers.flushAll()
  const bar = dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`)
  assert.ok(bar, 'recovery bar should be mounted after timeout')
  assert.equal(watchdog.inspect().visible, true)

  const reloadBtn = bar.querySelector('[data-dsh-tavern-plugin-watchdog-action="reload"]')
  assert.ok(reloadBtn, 'reload button should exist')
  reloadBtn.click()
  assert.equal(reloads, 1)

  panel.remove()
  await flushMutations()
  assert.equal(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`), null)
  assert.equal(watchdog.inspect().visible, false)
  assert.equal(watchdog.inspect().watching, false)

  stop()
  dom.window.close()
})

test('dismiss hides bar for current stuck session and re-arms after skeleton unmounts and mounts again', async () => {
  const { createPluginLoadingWatchdog, PLUGIN_LOADING_WATCHDOG_ATTR } = loadWatchdogFactory()
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const timers = createFakeTimers()
  const watchdog = createPluginLoadingWatchdog({
    document: dom.window.document,
    window: dom.window,
    MutationObserver: dom.window.MutationObserver,
    timeoutMs: 15000,
    schedule: timers.schedule,
    cancel: timers.cancel,
    reload: () => {},
  })

  const stop = watchdog.start()
  const first = mountSkeleton(dom.window.document)
  await flushMutations()
  timers.flushAll()

  const bar = dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`)
  assert.ok(bar)
  const dismissBtn = bar.querySelector('[data-dsh-tavern-plugin-watchdog-action="dismiss"]')
  assert.ok(dismissBtn)
  dismissBtn.click()

  assert.equal(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`), null)
  assert.equal(watchdog.inspect().dismissed, true)
  assert.equal(timers.count(), 0)

  // Unrelated DOM mutation while the same skeleton stays mounted must not re-open the banner.
  const noise = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(noise)
  await flushMutations()
  assert.equal(timers.count(), 0)
  assert.equal(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`), null)

  // Leaving the plugin page resets dismissed state; a later stuck visit arms again.
  first.panel.remove()
  await flushMutations()
  assert.equal(watchdog.inspect().dismissed, false)

  const second = mountSkeleton(dom.window.document)
  await flushMutations()
  assert.equal(timers.count(), 1)
  timers.flushAll()
  assert.ok(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`))

  second.panel.remove()
  stop()
  dom.window.close()
})

test('already-mounted skeleton is detected on start() and stop() cleans up observer, timer, and banner', async () => {
  const { createPluginLoadingWatchdog, PLUGIN_LOADING_WATCHDOG_ATTR } = loadWatchdogFactory()
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const timers = createFakeTimers()

  const { panel } = mountSkeleton(dom.window.document)
  const watchdog = createPluginLoadingWatchdog({
    document: dom.window.document,
    window: dom.window,
    MutationObserver: dom.window.MutationObserver,
    timeoutMs: 15000,
    schedule: timers.schedule,
    cancel: timers.cancel,
    reload: () => {},
  })

  const stop = watchdog.start()
  assert.equal(timers.count(), 1)
  timers.flushAll()
  assert.ok(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`))

  // Stop cleans up banner and stops observing further DOM changes.
  stop()
  assert.equal(timers.count(), 0)
  assert.equal(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`), null)
  assert.equal(watchdog.inspect().started, false)

  panel.remove()
  mountSkeleton(dom.window.document)
  await flushMutations()
  assert.equal(timers.count(), 0)
  assert.equal(dom.window.document.querySelector(`[${PLUGIN_LOADING_WATCHDOG_ATTR}]`), null)

  dom.window.close()
})

test('built client bundle includes createPluginLoadingWatchdog and watchdog CSS', () => {
  const built = readFileSync(builtClientPath, 'utf8')
  assert.match(built, /createPluginLoadingWatchdog/)
  assert.match(built, /data-dsh-tavern-plugin-watchdog/)
  assert.match(built, /dsh-tavern-plugin-watchdog/)
})
