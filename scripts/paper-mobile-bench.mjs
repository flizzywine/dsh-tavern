// PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium node scripts/paper-mobile-bench.mjs
// Run from repository root. Copy this script to the baseline revision's scripts/ and
// repeat on the same computer, with no competing benchmarks. Each line is JSON.
// MIXED=1 combines four physical forms and two typography templates. WIDGET=1 also adds a sandboxed flip card.
// PROFILE=1 adds GPU backend and Long Animation Frames breakdown to a diagnostic run.
// STATIC_CONTROL=1 replaces the app after warm-up with its two static rasters, to
// measure the browser's scroll cost separately. Never combine these runs with app metrics.
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { paperWorkerDefine } from '../bin/lib/paper-worker.mjs'
import { createPaperTheater } from '../tavern-plugin/lib/paper-theater/service.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { marker } from '../tavern-plugin/lib/paper-theater/contract.js'

// 用未注册在内置道具表中的翻牌验证 HTML 沙盒。就绪由实际创建了内容的子窗口报告。
const widgetHtml = `<!doctype html><html><head><style>
button{width:100%;height:128px;border:1px solid #bea376;background:#ede3cb;color:#613e24;font:22px serif}
</style></head><body><script>
window.mountComponent = function(root, props) {
  const frames = props.frames || window
  const button = document.createElement('button')
  let back = false, id = 0
  button.textContent = props.fields[0]
  button.onclick = () => {
    frames.cancelAnimationFrame(id)
    const start = performance.now()
    function flip(now) {
      const t = props.reducedMotion ? 1 : Math.min(1, Math.max(0, (now - start) / 320))
      button.style.transform = 'scaleX(' + Math.abs(Math.cos(Math.PI * t)) + ')'
      button.textContent = props.fields[Number(t < .5 ? back : !back)]
      if (t < 1) id = frames.requestAnimationFrame(flip)
      else { back = !back; props.onStateChange({ back }) }
    }
    id = frames.requestAnimationFrame(flip)
  }
  window.addEventListener('message', e => { if (e.data === 'bench-flip') button.click() })
  root.append(button)
  parent.postMessage('bench-face-ready', '*')
  return { update(next) { props = next }, dispose() { frames.cancelAnimationFrame(id) } }
}
</script></body></html>`

const dataRoot = await mkdtemp(join(tmpdir(), 'paper-mobile-'))
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ['--enable-precise-memory-info']
})
const rate = Number(process.env.CPU_RATE || 2)
const profile = process.env.PROFILE === '1'
const control = process.env.STATIC_CONTROL === '1'
const widget = process.env.WIDGET === '1'
const mixed = widget || process.env.MIXED === '1'
const runs = Number(process.env.RUNS || 3)
try {
  const service = createPaperTheater({
    store: createProfileDataStore({ dataRoot }), cardFor: async () => 'cards/bench.json',
    library: () => null, bindings: async () => []
  })
  const catalog = await service.request({ sessionId: 's1', op: 'read' })
  if (widget) catalog.groups.push({ id: 'studio', name: '压测', items: [{
    id: 'flip', key: 'studio/flip', group: 'studio', template: 'widget', name: '翻牌',
    widgetId: 'flip', widgetVersion: 1, trigger: '翻牌', aliases: [],
    fieldNames: ['正面', '背面'], minFields: 2, sample: ['营业中', '休息中']
  }] })
  const items = catalog.groups.flatMap(group => group.items)
  catalog.enabled = true
  catalog.selected = items.map(item => item.key)
  const css = await readFile('tavern-plugin/lib/client-assets/paper.css', 'utf8')
  const script = (await build({
    entryPoints: ['tavern-plugin/src/client/paper/preview-entry.js'],
    define: await paperWorkerDefine(build), bundle: true, write: false, minify: true
  })).outputFiles[0].text
  const gpu = profile ? (await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')).gpu : null
  console.log(JSON.stringify({
    chromium: browser.version(), rate, runs, mixed, widget, control, dpr: 3,
    canvas: gpu?.featureStatus['2d_canvas'], raster: gpu?.featureStatus.rasterization,
    compositing: gpu?.featureStatus.gpu_compositing, renderer: gpu?.auxAttributes.glRenderer
  }))
  for (let run = 1; run <= runs; run++) {
    for (const width of (process.env.WIDTHS || '320,390,680').split(',').map(Number)) {
      const page = await browser.newPage({
        viewport: { width, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3
      })
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', m => { if (m.type() === 'warning') errors.push(m.text()) })
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate })
      const shell = '<meta name="viewport" content="width=device-width"><div id="root"></div>'
      if (widget) {
        await page.route('http://paper.test/', route => route.fulfill({ contentType: 'text/html', body: shell }))
        await page.route('**/api/dsh-tavern/paperTheater', route => route.fulfill({ json: { html: widgetHtml } }))
        await page.goto('http://paper.test/')
      } else await page.setContent(shell)
      await page.addStyleTag({ content: css })
      await page.addScriptTag({ content: script })
      const sample = name => marker(items.find(item => item.template === name))
      const sequence = mixed ? ['ticket', 'letter', 'note', 'telegram', 'diary', 'quote'] : ['ticket', 'letter']
      if (widget) sequence.push('widget')
      const text = Array.from({ length: 40 }, (_, i) => sample(sequence[i % sequence.length])).join('\n\n')
      const metrics = await page.evaluate(async ({ text, catalog, control, profile, widget }) => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
        const tasks = []
        new PerformanceObserver(list => tasks.push(...list.getEntries())).observe({ type: 'longtask' })
        // Optional attribution for slow frames. Keep instrumentation out of comparative runs.
        const slow = []
        if (profile && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
          new PerformanceObserver(list => slow.push(...list.getEntries())).observe({ type: 'long-animation-frame' })
        }
        let workers = 0, liveWorkers = 0
        window.Worker = class extends Worker {
          constructor(...args) { super(...args); workers++; liveWorkers++ }
          terminate() { liveWorkers--; super.terminate() }
        }
        const mc = new MessageChannel()
        await new Promise(resolve => {
          mc.port1.onmessage = resolve
          window.postMessage('dsh-paper-preview-v1', '*', [mc.port2])
        })
        const send = text => mc.port1.postMessage(JSON.stringify({ type: 'render', text, catalog }))
        const start = performance.now()
        const faces = new WeakSet()
        if (widget) window.addEventListener('message', e => {
          if (e.data === 'bench-face-ready') faces.add(e.source)
        })
        send(text)
        const cards = () => [...document.querySelectorAll('.pt-unit')]
        const ready = el => {
          if (widget && el.dataset.paperTemplate === 'widget') return faces.has(el.querySelector('iframe')?.contentWindow)
          if (el.querySelector('blockquote')) return true
          const host = el.firstElementChild?.shadowRoot
          if (host?.querySelector('canvas')?.width > 1) return true
          const still = host?.querySelector('img')
          return still?.complete && still.naturalWidth > 1
        }
        if (control && mixed) throw Error('Static control requires the two-card sequence')
        let initial
        do {
          await wait(25)
          initial = cards().filter(el => el.getBoundingClientRect().top < 1150)
          if (performance.now() - start > 30000) throw Error('Cold start timeout')
        } while (!initial.length || !initial.every(ready))
        if (cards().length !== 40) throw Error('Incomplete card list')
        if (widget && !cards().some(c => c.dataset.paperTemplate === 'widget')) throw Error('Missing sandbox')
        const coldMs = Math.round(performance.now() - start)
        await wait(300)
        const stats = async action => {
          const times = []
          let last = await frame()
          const begin = last
          const step = async () => {
            const t = await frame()
            times.push(t - last)
            last = t
          }
          await action(step)
          await wait(100)
          times.sort((a, b) => a - b)
          const longs = tasks.filter(t => t.startTime >= begin && t.startTime < last)
          const attributed = slow.filter(t => t.startTime >= begin && t.startTime < last)
          const total = f => Math.round(attributed.reduce((sum, t) => sum + f(t), 0))
          const attribution = profile ? {
            count: attributed.length, duration: total(t => t.duration),
            script: total(t => t.scripts.reduce((sum, entry) => sum + entry.duration, 0)),
            afterLayoutStart: total(t => t.styleAndLayoutStart ? t.startTime + t.duration - t.styleAndLayoutStart : 0)
          } : undefined
          return {
            attribution,
            p50: +times[Math.ceil(times.length * .5) - 1].toFixed(1),
            p95: +times[Math.ceil(times.length * .95) - 1].toFixed(1),
            fps: Math.round(1000 * times.length / (last - begin)),
            long: longs.length, longMs: longs.reduce((sum, t) => sum + t.duration, 0)
          }
        }
        const trajectory = i => scrollTo(0, Math.min(i, 120 - i) * 72)
        if (control) {
          const samples = initial.slice(0, 2).map(el => {
            const canvas = el.firstElementChild.shadowRoot.querySelector('canvas')
            return { src: canvas.toDataURL(), rect: canvas.getBoundingClientRect() }
          })
          const stride = initial[2].getBoundingClientRect().top - initial[0].getBoundingClientRect().top
          send('')
          await wait(250)
          const images = Array.from({ length: 40 }, (_, i) => {
            const { src, rect } = samples[i % 2]
            const img = new Image()
            img.src = src
            Object.assign(img.style, {
              position: 'absolute', width: rect.width + 'px', height: rect.height + 'px',
              left: rect.left + 'px', top: (rect.top + Math.floor(i / 2) * stride) + 'px'
            })
            document.body.append(img)
            return img
          })
          await Promise.all(images.map(img => img.decode()))
          await wait(500)
          const idle = await stats(async step => {
            for (let i = 0; i < 60; ++i) await step()
          })
          const staticScroll = await stats(async step => {
            for (let i = 1; i <= 120; ++i) {
              trajectory(i)
              await step()
            }
          })
          return { idle, staticScroll }
        }
        // Fixed frame count and offsets, forward then back. Count every intersecting
        // mounted card so that blank placeholders cannot win the comparison.
        let seen = 0, expected = 0, peak = 0, incomplete = 0, peakCanvases = 0
        const stills = new Map()
        const scroll = await stats(async step => {
          for (let i = 1; i <= 120; ++i) {
            trajectory(i)
            await step()
            let pixels = 0, missing = false, canvases = 0
            for (const el of cards()) {
              const rect = el.getBoundingClientRect()
              if (rect.top < innerHeight && rect.bottom > 0) {
                expected++
                if (ready(el)) seen++
                else missing = true
              }
              const host = el.firstElementChild?.shadowRoot || el
              for (const canvas of host.querySelectorAll('canvas')) {
                canvases++
                pixels += canvas.width * canvas.height
              }
              for (const img of host.querySelectorAll('img')) {
                stills.set(img.src, img.naturalWidth * img.naturalHeight)
              }
            }
            peakCanvases = Math.max(peakCanvases, canvases)
            if (missing) incomplete++
            peak = Math.max(peak, pixels + [...stills.values()].reduce((a, b) => a + b, 0))
          }
        })
        await wait(500)
        const tab = cards()[0].firstElementChild.shadowRoot.querySelector('.tab')
        // Deliver deterministic PointerEvents with real layout. Capture and native
        // input dispatch are tested separately with CDP in paper-theater.test.mjs.
        const rect = tab.getBoundingClientRect()
        tab.setPointerCapture = () => {}
        const pointer = (type, distance) => tab.dispatchEvent(new PointerEvent(type, {
          pointerId: 1, isPrimary: true, pointerType: 'touch', button: 0, bubbles: true,
          clientX: rect.left + 10 + distance, clientY: rect.top + 10
        }))
        const drag = await stats(async step => {
          pointer('pointerdown', 0)
          for (let i = 1; i <= 48; ++i) {
            pointer('pointermove', (i / 48) * Math.max(57, rect.height * .57))
            await step()
          }
          pointer('pointerup', rect.height)
          await step()
        })
        await wait(1500)
        if (!tab.closest('figure').classList.contains('torn')) throw Error('Tear failed')
        const heap = performance.memory.usedJSHeapSize
        if (widget) {
          const widgets = cards().filter(c => c.dataset.paperTemplate === 'widget')
          if (!widgets.every(ready)) throw Error('Sandbox did not mount')
          const first = widgets[0].querySelector('iframe')
          first.scrollIntoView({ block: 'center' })
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(Error('Flip failed')), 3000)
            window.addEventListener('message', function onState(event) {
              if (event.source !== first.contentWindow || !event.data?.state?.back) return
              clearTimeout(timeout)
              window.removeEventListener('message', onState)
              resolve()
            })
            first.contentWindow.postMessage('bench-flip', '*')
          })
        }
        send('')
        await wait(250)
        if (cards().length) throw Error('Leaked cards')
        if (liveWorkers) throw Error('Leaked workers')
        return { coldMs, workers, liveWorkers, seen, expected, incomplete, peak, peakCanvases, heap, scroll, drag }
      }, { text, catalog, control, profile, widget })
      console.log(JSON.stringify({ run, width, ...metrics, errors }))
      await page.close()
      if (errors.length) throw Error(errors.join('\n'))
    }
  }
} finally {
  await browser.close()
  await rm(dataRoot, { recursive: true, force: true })
}
