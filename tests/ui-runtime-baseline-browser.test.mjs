import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const BASELINE_FILE = path.join(ROOT, 'config/ui-runtime-baseline.json')

const readRepo = rel => readFile(path.join(ROOT, rel), 'utf8')

function launchBrowser() {
  return chromium.launch({
    headless: true,
    args: ['--mute-audio'],
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
  })
}

// Host palette tokens matching standard DSH light & dark themes so computed
// styles are deterministic across machines without requiring a running host.
const HOST_PALETTES = {
  'host-light': {
    darkAttr: false,
    colorScheme: 'light',
    vars: {
      '--dsw-alias-bg-base': '#ffffff',
      '--dsw-alias-bg-layer-1': '#f7f8fa',
      '--dsw-alias-bg-layer-2': '#eef0f4',
      '--dsw-specific-input-major': '#ffffff',
      '--dsw-specific-sidebar-fill': '#f3f4f6',
      '--dsw-alias-interactive-bg-hover': 'rgba(15, 23, 42, 0.06)',
      '--dsw-alias-label-primary': '#111827',
      '--dsw-alias-label-secondary': '#4b5563',
      '--dsw-alias-label-tertiary': '#6b7280',
      '--dsw-alias-border-l2': '#e5e7eb',
      '--dsw-alias-border-l3': '#d1d5db',
      '--dsw-alias-brand-primary': '#4d6bfe',
      '--dsw-alias-brand-text': '#ffffff',
      '--dsw-static-red-500': '#dc2626',
    },
  },
  'host-dark': {
    darkAttr: true,
    colorScheme: 'dark',
    vars: {
      '--dsw-alias-bg-base': '#17171a',
      '--dsw-alias-bg-layer-1': '#212226',
      '--dsw-alias-bg-layer-2': '#2a2c31',
      '--dsw-specific-input-major': '#26282d',
      '--dsw-specific-sidebar-fill': '#141417',
      '--dsw-alias-interactive-bg-hover': 'rgba(255, 255, 255, 0.08)',
      '--dsw-alias-label-primary': '#f3f4f6',
      '--dsw-alias-label-secondary': '#b6bcc6',
      '--dsw-alias-label-tertiary': '#8a919e',
      '--dsw-alias-border-l2': '#32353c',
      '--dsw-alias-border-l3': '#454954',
      '--dsw-alias-brand-primary': '#6b85ff',
      '--dsw-alias-brand-text': '#ffffff',
      '--dsw-static-red-500': '#ef4444',
    },
  },
  'paper-light': {
    darkAttr: false,
    colorScheme: 'light',
    includePaper: true,
    vars: {
      '--dsw-alias-bg-base': '#ffffff',
      '--dsw-alias-bg-layer-1': '#f7f8fa',
      '--dsw-alias-bg-layer-2': '#eef0f4',
      '--dsw-specific-input-major': '#ffffff',
      '--dsw-specific-sidebar-fill': '#f3f4f6',
      '--dsw-alias-interactive-bg-hover': 'rgba(15, 23, 42, 0.06)',
      '--dsw-alias-label-primary': '#111827',
      '--dsw-alias-label-secondary': '#4b5563',
      '--dsw-alias-label-tertiary': '#6b7280',
      '--dsw-alias-border-l2': '#e5e7eb',
      '--dsw-alias-border-l3': '#d1d5db',
      '--dsw-alias-brand-primary': '#4d6bfe',
      '--dsw-alias-brand-text': '#ffffff',
      '--dsw-static-red-500': '#dc2626',
    },
  },
}

const FIXTURE_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body class="dsh-tavern-shell-active">
    <main class="dsh-tavern-status" data-probe="shell" style="padding: 16px; max-width: 100%; box-sizing: border-box;">
      <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px;">
        <button type="button" class="dsh-tavern-btn" data-probe="btn-default">次要按钮</button>
        <button type="button" class="dsh-tavern-btn is-primary" data-probe="btn-primary">主要按钮</button>
      </div>
      <section class="ap-ui ap-stage dsh-session-settings" data-probe="settings-panel">
        <div class="dsh-session-rows">
          <div class="fork-inline-field" data-kind="text">
            <label class="fork-inline-label" for="probe-player">玩家称呼</label>
            <div class="fork-inline-value">
              <input id="probe-player" class="fork-inline-input" data-probe="settings-input" value="旅人">
            </div>
          </div>
        </div>
      </section>
      <section class="ap-ui fork-cfg" data-probe="mod-cfg" style="margin-top: 12px;">
        <div class="fork-cfg-head">
          <button type="button" class="fork-cfg-close" data-probe="mod-cfg-close">关闭</button>
        </div>
      </section>
      <section class="dsh-tavern-error-center fk-surface" data-probe="error-center" role="status">
        <div class="dsh-tavern-error-center-head"><span>测试状态提示</span></div>
      </section>
    </main>
    <div class="dsh-tavern-header-dialog-backdrop" data-probe="modal-backdrop">
      <div class="dsh-ctx-modal" data-probe="modal-dialog" role="dialog" aria-modal="true">
        <div><h3>弹窗基线</h3></div>
        <div><p>内容区</p></div>
      </div>
    </div>
  </body>
</html>`

test('client bundle boots in headless Chromium with zero uncaught errors', async t => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const pageErrors = []
  page.on('pageerror', err => pageErrors.push(String(err)))

  await page.route('http://tavern.test/**', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.includes('/api/')) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><main></main></body></html>' })
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, settings: {} }) })
  })

  await page.goto('http://tavern.test/')
  let harness = await browserReactScript()
  harness += 'window.__ModuleLoader__={load(definition){window.client=definition.factory(name=>name==="react"?modules.react:{});}};'
  await page.addScriptTag({ content: harness })
  await page.addScriptTag({ content: await readRepo('tavern-plugin/lib/client.js') })
  await page.waitForTimeout(300)

  const state = await page.evaluate(() => ({
    hasClient: Boolean(window.client && typeof window.client.apply === 'function'),
  }))

  assert.deepEqual(pageErrors, [], `Client bundle threw uncaught page errors: ${pageErrors.join('\n')}`)
  assert.equal(state.hasClient, true, 'Client bundle failed to register module with apply()')
})

test('engine UI computed styles, layout geometry, and z-index hierarchy match runtime baseline', async t => {
  const [tavernCss, themeCss, modConfigCss, desktopCss, paperCss] = await Promise.all([
    readRepo('tavern-plugin/lib/client-assets/tavern.css'),
    readRepo('tavern-plugin/lib/client-assets/theme.css'),
    readRepo('tavern-plugin/lib/client-assets/mod-config.css'),
    readRepo('tavern-plugin/lib/client-assets/desktop.css'),
    readRepo('tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css'),
  ])

  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()

  const snapshot = { schemaVersion: 1, modes: {} }

  for (const [modeName, cfg] of Object.entries(HOST_PALETTES)) {
    snapshot.modes[modeName] = {}
    for (const [vpName, viewport] of [
      ['desktop', { width: 1280, height: 800 }],
      ['phone', { width: 390, height: 844 }],
    ]) {
      await page.setViewportSize(viewport)
      await page.setContent(FIXTURE_HTML)

      const hostVarsCss = ':root {\n' + Object.entries(cfg.vars).map(([k, v]) => `  ${k}: ${v};`).join('\n') + '\n}'
      await page.addStyleTag({ content: hostVarsCss })
      await page.addStyleTag({ content: tavernCss })
      await page.addStyleTag({ content: themeCss })
      await page.addStyleTag({ content: modConfigCss })
      await page.addStyleTag({ content: desktopCss })
      await page.evaluate(enabled => document.documentElement.toggleAttribute('data-dsh-desktop-ui', enabled), vpName === 'desktop')
      if (cfg.includePaper) await page.addStyleTag({ content: paperCss })
      await page.addStyleTag({ content: '* { transition: none !important; animation: none !important; }' })

      await page.evaluate(({ darkAttr, colorScheme }) => {
        document.documentElement.style.colorScheme = colorScheme
        if (darkAttr) document.body.setAttribute('data-ds-dark-theme', 'true')
        else document.body.removeAttribute('data-ds-dark-theme')
      }, { darkAttr: cfg.darkAttr, colorScheme: cfg.colorScheme })

      const probe = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement)
        const bodyStyle = getComputedStyle(document.body)
        const tokens = {}
        for (const name of [
          '--dsh-ui-bg',
          '--dsh-ui-surface',
          '--dsh-ui-text',
          '--dsh-ui-border',
          '--dsh-ui-accent',
          '--dsh-ui-radius-sm',
          '--dsh-ui-radius-md',
          '--dsh-ui-radius-lg',
          '--dsh-ui-fs-body',
        ]) {
          tokens[name] = bodyStyle.getPropertyValue(name).trim() || rootStyle.getPropertyValue(name).trim()
        }

        const elements = {}
        for (const el of document.querySelectorAll('[data-probe]')) {
          const key = el.getAttribute('data-probe')
          const cs = getComputedStyle(el)
          const rect = el.getBoundingClientRect()
          elements[key] = {
            display: cs.display,
            backgroundColor: cs.backgroundColor,
            color: cs.color,
            borderTopColor: cs.borderTopColor,
            borderRadius: cs.borderRadius,
            fontSize: cs.fontSize,
            zIndex: cs.zIndex,
            hasPositiveBox: rect.width > 0 && rect.height > 0,
          }
        }

        const horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth
        const sheetRuleCounts = [...document.styleSheets].map(s => {
          try { return s.cssRules.length } catch { return -1 }
        })

        return { tokens, elements, horizontalOverflow, sheetRuleCounts }
      })

      // Universal non-regression invariants (must always hold regardless of baseline)
      assert.equal(probe.horizontalOverflow, false, `${modeName}/${vpName}: detected horizontal overflow`)
      for (const [elKey, info] of Object.entries(probe.elements)) {
        assert.equal(info.hasPositiveBox, true, `${modeName}/${vpName}: element "${elKey}" collapsed to 0px`)
        assert.notEqual(info.display, 'none', `${modeName}/${vpName}: element "${elKey}" unexpectedly hidden`)
      }
      const modalZ = Number(probe.elements['modal-backdrop'].zIndex)
      assert.ok(Number.isFinite(modalZ) && modalZ > 0, `${modeName}/${vpName}: modal-backdrop must have positive z-index`)
      assert.ok(probe.sheetRuleCounts.every(n => n > 0), `${modeName}/${vpName}: empty or unparseable stylesheet detected`)

      snapshot.modes[modeName][vpName] = {
        tokens: probe.tokens,
        elements: probe.elements,
      }
    }
  }

  if (process.env.UPDATE_UI_RUNTIME_BASELINE === '1') {
    await writeFile(BASELINE_FILE, JSON.stringify(snapshot, null, 2) + '\n', 'utf8')
    return
  }

  const expected = JSON.parse(await readFile(BASELINE_FILE, 'utf8'))
  assert.deepEqual(
    snapshot,
    expected,
    'Engine UI runtime computed styles drifted from config/ui-runtime-baseline.json. ' +
      'If this visual/token change is intentional, update via UPDATE_UI_RUNTIME_BASELINE=1.',
  )
})
