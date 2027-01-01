import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright'

const tavernCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const themeCss = readFileSync(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')

function parseRgb(value) {
  const match = value.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/)
  assert.ok(match, `Expected an opaque RGB color, got ${value}`)
  return match.slice(1).map(Number)
}

function relativeLuminance(rgb) {
  const [r, g, b] = rgb.map(channel => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground)
  const second = relativeLuminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

const cases = [
  { name: 'light white', theme: 'light', background: '#ffffff', expected: [198, 69, 69] },
  { name: 'light warm surface', theme: 'light', background: '#faf9f5', expected: [198, 69, 69] },
  { name: 'light cool surface', theme: 'light', background: '#f7f8fa', expected: [198, 69, 69] },
  { name: 'dark base', theme: 'dark', background: '#17171a', expected: [248, 113, 113] },
  { name: 'dark raised surface', theme: 'dark', background: '#212226', expected: [248, 113, 113] },
  { name: 'dark elevated surface', theme: 'dark', background: '#2c2c2e', expected: [248, 113, 113] },
  { name: 'document dark attribute', theme: 'document-dark', background: '#212226', expected: [248, 113, 113] },
  { name: 'explicit dark card stage', theme: 'dark-stage', background: '#212226', expected: [248, 113, 113] },
  { name: 'explicit light card stage inside dark host', theme: 'light-stage', background: '#f7f8fa', expected: [198, 69, 69] },
]

test('workbench guide error maintains WCAG AA contrast across light and dark themes', async t => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox'],
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
  })
  t.after(() => browser.close())

  const page = await browser.newPage()
  await page.setContent(`<!doctype html>
    <html>
      <head><meta charset="utf-8"></head>
      <body>
        <main id="stage">
          <section class="dsh-tavern-wb-guide" id="guide">
            <p class="dsh-tavern-wb-guide-error" id="error">Unable to load the guide.</p>
          </section>
        </main>
      </body>
    </html>`)

  await page.addStyleTag({ content: themeCss })
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({
    content: `
      :root, body, [data-dsh-card-stage-scheme] {
        --dsw-static-red-500: #ef4444 !important;
        --dsw-alias-state-error-primary: initial !important;
        --dsw-alias-status-danger: initial !important;
        --dsw-alias-label-primary: initial !important;
      }
      #guide { background-color: var(--test-background) !important; }
      #error { background-color: transparent !important; }
      *, *::before, *::after { transition: none !important; animation: none !important; }
    `,
  })

  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const actual = await page.evaluate(({ theme, background }) => {
        const html = document.documentElement
        const body = document.body
        const stage = document.getElementById('stage')
        const guide = document.getElementById('guide')
        const error = document.getElementById('error')

        html.removeAttribute('data-ds-dark-theme')
        body.removeAttribute('data-ds-dark-theme')
        stage.removeAttribute('data-dsh-card-stage-scheme')

        if (theme === 'dark' || theme === 'light-stage') body.setAttribute('data-ds-dark-theme', '')
        if (theme === 'document-dark') html.setAttribute('data-ds-dark-theme', '')
        if (theme === 'dark-stage') stage.setAttribute('data-dsh-card-stage-scheme', 'dark')
        if (theme === 'light-stage') stage.setAttribute('data-dsh-card-stage-scheme', 'light')

        guide.style.setProperty('--test-background', background)

        const errorStyle = getComputedStyle(error)
        const guideStyle = getComputedStyle(guide)
        const resolveColor = token => {
          const probe = document.createElement('span')
          probe.style.color = `var(${token})`
          error.appendChild(probe)
          const color = getComputedStyle(probe).color
          probe.remove()
          return color
        }

        return {
          foreground: errorStyle.color,
          background: guideStyle.backgroundColor,
          shadow: guideStyle.boxShadow,
          staticRed: resolveColor('--dsw-static-red-500'),
          uiError: resolveColor('--dsh-ui-error'),
          accentError: resolveColor('--dsh-tavern-accent-error'),
          danger: resolveColor('--fork-danger'),
          fontSize: errorStyle.fontSize,
        }
      }, scenario)

      const foreground = parseRgb(actual.foreground)
      const background = parseRgb(actual.background)
      const expectedBackground = scenario.background.slice(1).match(/.{2}/g).map(ch => Number.parseInt(ch, 16))

      assert.deepEqual(parseRgb(actual.staticRed), [239, 68, 68], 'simulated host static red must remain present')
      assert.deepEqual(background, expectedBackground, 'guide must use requested test surface')
      assert.deepEqual(parseRgb(actual.uiError), scenario.expected, 'shared error token must resolve for active theme')
      assert.deepEqual(parseRgb(actual.accentError), scenario.expected, 'legacy accent error must follow shared token')
      assert.deepEqual(parseRgb(actual.danger), scenario.expected, 'semantic danger token must follow shared token')
      assert.deepEqual(foreground, scenario.expected, 'guide error must use semantic danger color')
      assert.notEqual(actual.shadow, 'none', 'guide shadow must remain valid without host label token')
      assert.ok(Number.parseFloat(actual.fontSize) > 0, 'guide error must have a valid computed font size')

      const ratio = contrastRatio(foreground, background)
      assert.ok(ratio >= 4.5, `${scenario.name}: contrast ${ratio.toFixed(3)}:1 is below 4.5:1`)
    })
  }

  await t.test('guide error follows metadata font token and 12px fallback', async () => {
    const customSize = await page.evaluate(() => {
      const error = document.getElementById('error')
      error.style.setProperty('--fork-fs-meta', '15px')
      return getComputedStyle(error).fontSize
    })
    assert.equal(customSize, '15px')

    const fallbackSize = await page.evaluate(() => {
      const error = document.getElementById('error')
      error.style.setProperty('--fork-fs-meta', 'initial')
      return getComputedStyle(error).fontSize
    })
    assert.equal(fallbackSize, '12px')
  })

  await t.test('host status danger remains authoritative when provided', async () => {
    const color = await page.evaluate(() => {
      const error = document.getElementById('error')
      error.style.setProperty('--dsw-alias-status-danger', '#a12626')
      return getComputedStyle(error).color
    })
    assert.deepEqual(parseRgb(color), [161, 38, 38])
  })
})
