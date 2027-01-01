import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright'

const tavernCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
const viewport = { width: 390, height: 844 }

async function createPage(browser) {
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  })

  await page.setContent(`<!doctype html>
    <html class="dsh-tavern-viewport-pinned">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1">
      </head>
      <body class="dsh-tavern-shell-active">
        <div data-slot="root">
          <div id="frame" class="_frame_test"></div>
        </div>
        <div id="cover" class="dsh-tavern-story-switch-cover"></div>
        <div id="panel"></div>
        <div id="backdrop" class="dsh-body-edit-backdrop">
          <section id="sheet" class="dsh-tavern-question fork-body-edit dsh-body-edit-sheet">
            <div class="dsh-body-edit-body">
              <textarea id="input" class="dsh-tavern-regen-input"></textarea>
            </div>
          </section>
        </div>
      </body>
    </html>`)

  await page.addStyleTag({ content: themeCss })
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({
    content: `
      html, body, [data-slot="root"] { width: 100%; height: 100%; margin: 0; padding: 0; }
      html {
        --dsh-vv-top: 48px;
        --dsh-vv-height: 500px;
        --dsh-shell-height: 500px;
        --dsh-safe-top: 0px;
        --dsh-safe-right: 0px;
        --dsh-safe-bottom: 0px;
        --dsh-safe-left: 0px;
      }
      *, *::before, *::after { animation: none !important; transition: none !important; }
      #panel { position: fixed; inset: 0; z-index: var(--fk-z-host-panel); }
      #frame { width: 100%; }
    `,
  })

  return page
}

async function setEditing(page, open) {
  await page.evaluate(enabled => {
    document.documentElement.classList.toggle('dsh-tavern-body-edit-open', enabled)
  }, open)
}

async function geometry(page, selector) {
  return page.locator(selector).evaluate(element => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return {
      position: style.position,
      top: rect.top,
      height: rect.height,
      width: rect.width,
      frameTop: style.getPropertyValue('--dsh-frame-top').trim(),
      frameHeight: style.getPropertyValue('--dsh-frame-height').trim(),
    }
  })
}

function assertNear(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1, `${message}: expected ${expected}, received ${actual}`)
}

async function assertBackdropGeometry(page, top, height) {
  const backdrop = await geometry(page, '#backdrop')
  assert.equal(backdrop.position, 'fixed')
  assertNear(backdrop.top, top, 'Backdrop top')
  assertNear(backdrop.height, height, 'Backdrop height')
  assertNear(backdrop.width, viewport.width, 'Backdrop width')
}

async function setTheme(page, mode) {
  await page.evaluate(theme => {
    const html = document.documentElement
    const body = document.body

    html.removeAttribute('data-ds-dark-theme')
    body.removeAttribute('data-ds-dark-theme')
    body.removeAttribute('data-dsh-card-stage-scheme')

    if (theme === 'dark') body.setAttribute('data-ds-dark-theme', '')
    else if (theme === 'dark-root') html.setAttribute('data-ds-dark-theme', '')
    else if (theme === 'dark-stage') body.setAttribute('data-dsh-card-stage-scheme', 'dark')
    else if (theme === 'light-stage') {
      body.setAttribute('data-ds-dark-theme', '')
      body.setAttribute('data-dsh-card-stage-scheme', 'light')
    }

    const dark = theme !== 'light' && theme !== 'light-stage'
    body.style.setProperty('--dsw-alias-bg-base', dark ? 'rgb(24 27 32)' : 'rgb(248 247 243)')
    body.style.setProperty('--dsw-alias-label-primary', dark ? 'rgb(249 250 251)' : 'rgb(20 22 26)')
    body.style.backgroundColor = dark ? 'rgb(24 27 32)' : 'rgb(248 247 243)'
  }, mode)
}

async function readAppearance(page) {
  return page.evaluate(() => {
    const backdrop = document.getElementById('backdrop')
    const sheet = document.getElementById('sheet')
    const input = document.getElementById('input')
    const cover = document.getElementById('cover')
    const panel = document.getElementById('panel')

    const rgba = value => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = value
      ctx.fillRect(0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data)
    }

    const backdropStyle = getComputedStyle(backdrop)
    const sheetStyle = getComputedStyle(sheet)
    const coverStyle = getComputedStyle(cover)
    const panelStyle = getComputedStyle(panel)
    const bodyStyle = getComputedStyle(document.body)

    return {
      scrim: rgba(backdropStyle.backgroundColor),
      surface: rgba(bodyStyle.backgroundColor),
      cover: rgba(coverStyle.backgroundColor),
      coverZ: Number(coverStyle.zIndex),
      panelZ: Number(panelStyle.zIndex),
      shadow: sheetStyle.boxShadow,
      fontSize: getComputedStyle(input).fontSize,
      text: bodyStyle.getPropertyValue('--dsh-ui-text').trim(),
    }
  })
}

async function samplePixel(page, x, y) {
  const screenshot = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, animations: 'disabled' })
  return page.evaluate(async base64 => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(image, 0, 0)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data)
  }, screenshot.toString('base64'))
}

test('mobile viewport pinning, story cover stacking, and dark/light modal scrim', async t => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox'],
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
  })
  t.after(() => browser.close())

  await t.test('pinned frame locks while editing and restores on close', async () => {
    const page = await createPage(browser)
    try {
      const pinned = await geometry(page, '#frame')
      assert.equal(pinned.position, 'fixed')
      assertNear(pinned.top, 48, 'Pinned frame top')
      assertNear(pinned.height, 500, 'Pinned frame height')
      assert.equal(pinned.frameTop, '48px')
      assert.equal(pinned.frameHeight, '500px')
      await assertBackdropGeometry(page, 48, 500)

      await setEditing(page, true)
      const editing = await geometry(page, '#frame')
      assertNear(editing.top, 0, 'Editing frame top')
      assertNear(editing.height, viewport.height, 'Editing frame height')
      assert.equal(editing.frameTop, '0px')
      assert.equal(editing.frameHeight, '100%')
      await assertBackdropGeometry(page, 48, 500)

      await page.evaluate(() => {
        const style = document.documentElement.style
        style.setProperty('--dsh-vv-top', '72px')
        style.setProperty('--dsh-vv-height', '420px')
        style.setProperty('--dsh-shell-height', '420px')
      })

      const resized = await geometry(page, '#frame')
      assertNear(resized.top, 0, 'Locked frame top after resize')
      assertNear(resized.height, viewport.height, 'Locked frame height after resize')
      await assertBackdropGeometry(page, 72, 420)

      await setEditing(page, false)
      const restored = await geometry(page, '#frame')
      assertNear(restored.top, 72, 'Restored frame top')
      assertNear(restored.height, 420, 'Restored frame height')
    } finally {
      await page.close()
    }
  })

  await t.test('story cover stays below docked panels and follows theme surface', async () => {
    const page = await createPage(browser)
    try {
      for (const mode of ['light', 'dark']) {
        await setTheme(page, mode)
        const appearance = await readAppearance(page)
        assert.equal(appearance.coverZ, 950)
        assert.equal(appearance.panelZ, 1000)
        assert.ok(appearance.coverZ < appearance.panelZ)
        assert.deepEqual(appearance.cover, appearance.surface, `${mode} cover should match theme surface`)

        const topLayer = await page.evaluate(() => {
          const cover = document.getElementById('cover')
          const panel = document.getElementById('panel')
          for (const el of [cover, panel]) {
            el.style.display = 'block'
            el.style.visibility = 'visible'
            el.style.pointerEvents = 'auto'
          }
          return document.elementFromPoint(120, 120)?.id
        })
        assert.equal(topLayer, 'panel')
      }

      await page.evaluate(() => {
        document.body.style.setProperty('--fk-z-story-cover', 'initial')
        document.body.style.setProperty('--dsh-z-story-switch', '925')
      })
      const fallback = await readAppearance(page)
      assert.equal(fallback.coverZ, 925)
    } finally {
      await page.close()
    }
  })

  await t.test('scrim darkens both light and dark surfaces when host mask is absent', async () => {
    const page = await createPage(browser)
    try {
      await page.evaluate(() => {
        const body = document.body
        for (const name of ['--dsw-alias-bg-mask-1', '--dsw-elevation-prominent', '--dsw-shadow-lv2', '--fork-fs-touch-input']) {
          body.style.setProperty(name, 'initial')
        }
        for (const selector of ['#cover', '#panel', '#frame', '#sheet']) {
          document.querySelector(selector).style.setProperty('visibility', 'hidden', 'important')
        }
      })

      for (const mode of ['light', 'light-stage', 'dark', 'dark-root', 'dark-stage']) {
        await setTheme(page, mode)
        const appearance = await readAppearance(page)
        const [red, green, blue, alpha] = appearance.scrim

        assert.ok(alpha > 0 && alpha < 255, `${mode} scrim alpha`)
        if (mode === 'light' || mode === 'light-stage') {
          assert.ok(Math.abs(red - 5) <= 2 && Math.abs(green - 9) <= 2 && Math.abs(blue - 9) <= 2,
            `${mode} scrim rgb mismatch: ${appearance.scrim}`)
          assert.ok(Math.abs(alpha / 255 - 0.36) < 0.01)
        } else {
          assert.ok(Math.max(red, green, blue) <= 2, `${mode} scrim must stay near black: ${appearance.scrim}`)
          assert.ok(Math.abs(alpha / 255 - 0.58) < 0.01)
        }

        assert.notEqual(appearance.shadow, 'none')
        assert.match(appearance.shadow, /8px 32px/)
        assert.equal(appearance.fontSize, '16px')

        const backdrop = page.locator('#backdrop')
        await backdrop.evaluate(el => { el.style.visibility = 'hidden' })
        const before = await samplePixel(page, 100, 100)
        await backdrop.evaluate(el => { el.style.visibility = 'visible' })
        const after = await samplePixel(page, 100, 100)

        for (let ch = 0; ch < 3; ch += 1) {
          assert.ok(after[ch] < before[ch], `${mode} channel ${ch} must darken: ${before} -> ${after}`)
        }
      }
    } finally {
      await page.close()
    }
  })

  await t.test('editing sheet preserves host elevation precedence and touch input font token', async () => {
    const page = await createPage(browser)
    try {
      for (const mode of ['light', 'dark']) {
        await setTheme(page, mode)
        await page.evaluate(() => {
          const style = document.body.style
          style.setProperty('--dsw-elevation-prominent', '0 12px 40px rgb(0 0 0 / 0.45)')
          style.setProperty('--dsw-shadow-lv2', '0 6px 20px rgb(0 0 0 / 0.32)')
          style.setProperty('--fork-fs-touch-input', '17px')
        })

        const prominent = await readAppearance(page)
        assert.match(prominent.shadow, /12px 40px/)
        assert.equal(prominent.fontSize, '17px')

        await page.evaluate(() => document.body.style.setProperty('--dsw-elevation-prominent', 'initial'))
        const secondary = await readAppearance(page)
        assert.match(secondary.shadow, /6px 20px/)

        await page.evaluate(() => document.body.style.setProperty('--dsw-shadow-lv2', 'initial'))
        const fallback = await readAppearance(page)
        assert.notEqual(fallback.shadow, 'none')
        assert.match(fallback.shadow, /8px 32px/)
      }
    } finally {
      await page.close()
    }
  })

  await t.test('dark scrim is independent of foreground text color', async () => {
    const page = await createPage(browser)
    try {
      await setTheme(page, 'dark')
      await page.evaluate(() => {
        document.body.style.setProperty('--dsw-alias-bg-mask-1', 'initial')
        document.body.style.setProperty('--dsw-alias-label-primary', 'white')
      })
      const whiteText = await readAppearance(page)

      await page.evaluate(() => document.body.style.setProperty('--dsw-alias-label-primary', 'black'))
      const blackText = await readAppearance(page)

      assert.notEqual(whiteText.text, blackText.text)
      assert.deepEqual(whiteText.scrim, blackText.scrim)
      assert.ok(whiteText.scrim[3] > 0)
      assert.ok(Math.max(...whiteText.scrim.slice(0, 3)) <= 2)
    } finally {
      await page.close()
    }
  })
})
