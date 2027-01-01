import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { browserReactScript } from './fixtures/browser-react.mjs'

const bubblesUrl = new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/bubbles.js', import.meta.url)
const mediaUrl = new URL('../tavern-plugin/src/client/features/plugin-extensions.js', import.meta.url)
const transcriptUrl = new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url)
const tavernCssUrl = new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url)

const [bubblesSource, mediaSource, transcriptSource, tavernCss] = await Promise.all([
  readFile(bubblesUrl, 'utf8'),
  readFile(mediaUrl, 'utf8'),
  readFile(transcriptUrl, 'utf8'),
  readFile(tavernCssUrl, 'utf8'),
])

const storyHelpers = transcriptSource.slice(
  transcriptSource.indexOf('const TAVERN_STORY_ROW_MARGIN'),
  transcriptSource.indexOf('function createTavernStoryTranscriptFeature'),
)
const bubbleHelpers = bubblesSource.slice(
  bubblesSource.indexOf('function watchPhoneBubbleHeights('),
  bubblesSource.indexOf('function BubbleMarkdown('),
)
const mediaComponent = mediaSource.slice(
  mediaSource.indexOf('function TavernPluginMediaItem('),
  mediaSource.indexOf('function TavernPluginMarker('),
)

async function launchEngine(t, engine) {
  const pw = await import('playwright')
  if (!pw?.[engine]) {
    t.skip(`${engine} unavailable`)
    return null
  }
  const opts = engine === 'chromium'
    ? { headless: true, args: ['--no-sandbox'], ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) }
    : { headless: true }
  try {
    const browser = await pw[engine].launch(opts)
    t.after(() => browser.close())
    return browser
  } catch (error) {
    if (/executable doesn't exist|browser executable.*not found/i.test(error.message)) {
      t.skip(`${engine} browser executable unavailable`)
      return null
    }
    throw error
  }
}

test('wiring guard: reservePending is attached to figure and watchPhoneBubbleHeights to bubble container', () => {
  assert.match(mediaComponent, /h\(\s*["']figure["']\s*,\s*\{[^}]*\bref\s*:\s*reservePending\b/)
  assert.match(mediaComponent, /\bonLoad\s*:\s*releasePending\b/)
  assert.match(mediaComponent, /\bonError\s*:\s*releasePending\b/)
  const markdownFn = bubblesSource.slice(
    bubblesSource.indexOf('function BubbleMarkdown('),
    bubblesSource.indexOf('function BubbleLibraryPicker('),
  )
  assert.match(markdownFn, /className\s*:\s*["']fork-bubbles["'][^}]*\bref\s*:\s*bubbleRef\b/)
  assert.match(markdownFn, /watchPhoneBubbleHeights\(node\)/)
})

test('WebKit non-image and multi-row resize preserves reading position without double compensation', async t => {
  const browser = await launchEngine(t, 'webkit')
  if (!browser) return
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.setContent(`<!doctype html><html class="dsh-fork-phone-play"><style>
    body { margin: 0; }
    main { overflow-y: auto; height: 600px; }
    section { line-height: 24px; white-space: pre-line; }
  </style><main data-conversation-scroll><div data-chat-flow></div></main></html>`)
  await page.addScriptTag({ content: storyHelpers })

  const result = await page.evaluate(async () => {
    const box = document.querySelector('main')
    const flow = box.firstElementChild
    const rows = createTavernStoryRowWindow(() => rows.restore())
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    function add(key, lines) {
      const row = document.createElement('section')
      row.dataset.storyRow = ''
      row.dataset.rowKey = key
      row.textContent = Array(lines).fill('普通正文').join('\n')
      flow.append(row)
      rows.refFor(key)(row)
      return row
    }
    const above1 = add('1', 20)
    const above2 = add('2', 20)
    const reading = add('3', 60)
    const below = add('4', 40)
    const extra = '\n说明第一行\n第二行\n第三行'
    const y = () => reading.getBoundingClientRect().top

    box.scrollTop = reading.offsetTop - box.offsetTop + 100
    await settle()

    // Single row grows above viewport while user also scrolls down 28px.
    const start = y()
    above2.textContent += extra
    box.scrollTop += 28
    await settle()
    const forward = Math.round(start - y())

    // Two rows above viewport grow in the same layout pass.
    const beforeMulti = y()
    above1.textContent += extra
    above2.textContent += extra
    await settle()
    const multiShift = Math.round(y() - beforeMulti)

    // Visible and below-viewport rows growing must not trigger scroll adjustment.
    const top = box.scrollTop
    below.textContent += extra
    reading.textContent += extra
    await settle()
    const visibleOrBelow = Math.round(box.scrollTop - top)

    // Explicit restore() rebases so late ResizeObserver does not double-compensate.
    rows.height('held', 200)
    rows.height('held', 400)
    const beforeRestore = y()
    above2.textContent += extra
    rows.restore()
    await settle()
    const restored = Math.round(y() - beforeRestore)

    // Browser beforematch + jump stays at the jump landing.
    above2.textContent += extra
    box.dataset.storyJumpToken = '1'
    box.dispatchEvent(new Event('beforematch'))
    reading.scrollIntoView({ block: 'start', behavior: 'instant' })
    await settle()
    const jump = Math.round(y() - box.getBoundingClientRect().top)
    const landed = y()
    above2.textContent += extra
    await settle()
    const afterJump = Math.round(y() - landed)

    // Following tail lets the host own scrolling.
    flow.dataset.chatFollowingTail = ''
    const followingTop = box.scrollTop
    above2.textContent += extra
    await settle()
    const hostOwned = Math.round(box.scrollTop - followingTop)

    rows.dispose()
    return {
      hasOverflowAnchor: 'overflowAnchor' in box.style,
      forward,
      multiShift,
      visibleOrBelow,
      restored,
      jump,
      afterJump,
      hostOwned,
    }
  })

  assert.deepEqual(errors, [])
  assert.equal(result.hasOverflowAnchor, false, 'WebKit should exercise the non-overflowAnchor compensation path')
  assert.deepEqual(
    {
      forward: result.forward,
      multiShift: result.multiShift,
      visibleOrBelow: result.visibleOrBelow,
      restored: result.restored,
      jump: result.jump,
      afterJump: result.afterJump,
      hostOwned: result.hostOwned,
    },
    { forward: 28, multiShift: 0, visibleOrBelow: 0, restored: 0, jump: 0, afterJump: 0, hostOwned: 0 },
  )
})

for (const engine of ['chromium', 'webkit']) {
  test(`${engine}: TavernPluginMediaItem reserves pending height in phone mode until image settles`, async t => {
    const browser = await launchEngine(t, engine)
    if (!browser) return
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))

    let releaseImage
    const imageReady = new Promise(resolve => { releaseImage = resolve })
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="teal"/></svg>'
    await page.route('https://local.test/delayed.svg', async route => {
      await imageReady
      await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg })
    })
    await page.route('https://local.test/broken.svg', route => route.fulfill({ status: 404, body: 'missing' }))

    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      .dsh-tavern-plugin-media-pending { height: 64px; }
    </style></head><body><div data-story-row="1" id="mount"></div></body></html>`)
    await page.addScriptTag({
      content: await browserReactScript() + `
        const React = modules.react, h = React.createElement
        ${storyHelpers}
        function useTavernUiExtensions() {}
        const tavernUiExtensions = { illustrator: () => null, mediaRenderer: () => null }
        function tavernPluginMediaUrl(_s, item) { return item.attachment }
        function openSceneImagePreview() {}
        ${mediaComponent}
        window.pendingEvents = 0
        document.getElementById('mount').addEventListener('dsh-tavern-media-pending', () => { window.pendingEvents++ })
        function Host() {
          const [item, setItem] = React.useState({ kind: 'image', status: 'pending', attachment: null })
          window.setItem = setItem
          return item ? h(TavernPluginMediaItem, { sessionId: 's', turn: 1, item }) : null
        }
        modules['react-dom/client'].createRoot(document.getElementById('mount')).render(h(Host))
      `,
    })

    const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    await settle()

    // Desktop pending does not set min-height.
    assert.equal(await page.locator('figure').evaluate(el => el.style.minHeight), '')
    assert.equal(await page.evaluate(() => window.pendingEvents), 0)

    // Toggling phone mode reserves pending notice height and dispatches dsh-tavern-media-pending.
    await page.evaluate(() => document.documentElement.classList.add('dsh-fork-phone-play'))
    await settle()
    assert.equal(await page.locator('figure').evaluate(el => el.style.minHeight), '64px')
    assert.equal(await page.evaluate(() => window.pendingEvents), 1)

    // Transitioning pending -> ready keeps min-height while image network request is still in flight.
    await page.evaluate(() => window.setItem({ kind: 'image', status: 'ready', attachment: 'https://local.test/delayed.svg' }))
    await settle()
    assert.equal(await page.locator('figure').evaluate(el => el.style.minHeight), '64px')

    // Releasing the image fires onLoad and clears min-height.
    releaseImage()
    await page.waitForFunction(() => document.querySelector('figure img')?.complete && document.querySelector('figure img')?.naturalHeight > 0)
    await settle()
    assert.equal(await page.locator('figure').evaluate(el => el.style.minHeight), '')

    // Pending -> error image clears min-height onError.
    await page.evaluate(() => window.setItem({ kind: 'image', status: 'pending', attachment: null }))
    await settle()
    assert.equal(await page.locator('figure').evaluate(el => el.style.minHeight), '64px')
    await page.evaluate(() => window.setItem({ kind: 'image', status: 'ready', attachment: 'https://local.test/broken.svg' }))
    await page.waitForFunction(() => document.querySelector('figure')?.style.minHeight === '')

    // Pending -> failed clears min-height immediately.
    await page.evaluate(() => window.setItem({ kind: 'image', status: 'pending', attachment: null }))
    await settle()
    assert.equal(await page.locator('figure').evaluate(el => el.style.minHeight), '64px')
    await page.evaluate(() => window.setItem({ kind: 'image', status: 'failed', error: 'err' }))
    await settle()
    assert.equal(await page.locator('figure').evaluate(el => el.style.minHeight), '')

    // Unmounting cleans up phone watcher.
    await page.evaluate(() => window.setItem({ kind: 'image', status: 'pending', attachment: null }))
    await settle()
    const beforeUnmount = await page.evaluate(() => window.pendingEvents)
    await page.evaluate(() => window.setItem(null))
    await settle()
    await page.evaluate(() => {
      document.documentElement.classList.remove('dsh-fork-phone-play')
      document.documentElement.classList.add('dsh-fork-phone-play')
    })
    await settle()
    assert.equal(await page.evaluate(() => window.pendingEvents), beforeUnmount)
    assert.deepEqual(errors, [])
  })

  test(`${engine}: watchPhoneBubbleHeights measures off-screen bubbles, updates edits, and clears on desktop`, async t => {
    const browser = await launchEngine(t, engine)
    if (!browser) return
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))

    await page.setContent(`<!doctype html><html><body class="dsh-tavern-shell-active">
      <div data-slot="conversation.view">
        <article class="dsh-tavern-assistant dsh-tavern-story-floor" data-story-row="1">
          <div class="fork-bubbles">
            <div id="a" style="height: 73px"></div>
            <div id="b" style="height: 121px"></div>
          </div>
        </article>
      </div>
    </body></html>`)
    await page.addStyleTag({ content: tavernCss })
    await page.addScriptTag({
      content: `
        ${storyHelpers}
        ${bubbleHelpers}
        window.stopBubbles = watchPhoneBubbleHeights(document.querySelector('.fork-bubbles'))
      `,
    })

    const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const intrinsic = id => page.locator(`#${id}`).evaluate(el => el.style.getPropertyValue('contain-intrinsic-height'))

    assert.equal(await intrinsic('a'), '')
    await page.evaluate(() => document.documentElement.classList.add('dsh-fork-phone-play'))
    await settle()
    assert.equal(await intrinsic('a'), 'auto 73px')
    assert.equal(await intrinsic('b'), 'auto 121px')

    // Appending a new bubble measures it.
    await page.evaluate(() => {
      const node = document.createElement('div')
      node.id = 'c'
      node.style.height = '189px'
      document.querySelector('.fork-bubbles').append(node)
    })
    await settle()
    assert.equal(await intrinsic('c'), 'auto 189px')

    // Leaving phone mode clears contain-intrinsic-height.
    await page.evaluate(() => document.documentElement.classList.remove('dsh-fork-phone-play'))
    await settle()
    assert.equal(await intrinsic('a'), '')
    assert.equal(await intrinsic('b'), '')
    assert.equal(await intrinsic('c'), '')

    // Cleanup stops observing edits.
    await page.evaluate(() => document.documentElement.classList.add('dsh-fork-phone-play'))
    await settle()
    assert.equal(await intrinsic('b'), 'auto 121px')
    await page.evaluate(() => {
      window.stopBubbles()
      const b = document.getElementById('b')
      b.style.height = '317px'
      b.textContent = 'updated'
    })
    await settle()
    assert.notEqual(await intrinsic('b'), 'auto 317px')
    assert.deepEqual(errors, [])
  })
}
