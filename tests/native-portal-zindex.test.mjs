import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

const css = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

test('native model-select and searchable menu portals stay above imported card fixed overlays', () => {
  const match = css.match(/(body\.dsh-tavern-shell-active\s*>[^{]+)\{\s*z-index:\s*var\(--dsh-z-portal-max\)\s*!important;\s*\}/)
  assert.ok(match, 'tavern.css must keep native body portals at --dsh-z-portal-max')

  const selector = match[1].trim()
  const dom = new JSDOM(`<!doctype html><html><body class="dsh-tavern-shell-active">
    <div id="direct-menu" role="menu"></div>
    <div data-document-portal="" data-plugin="model-selection">
      <div id="portal-model-root" data-model-menu="" role="menu"></div>
      <div id="portal-model-list" data-model-menu="" role="group"></div>
      <div id="portal-searchable-menu" data-menu-popup="" role="group"></div>
      <div id="portal-card-overlay" role="menu" data-dsh-tavern-host-artifact="1"></div>
    </div>
    <div id="direct-card-overlay" role="menu" data-dsh-tavern-host-artifact="1"></div>
  </body></html>`)
  const { document } = dom.window

  assert.equal(document.getElementById('direct-menu').matches(selector), true)
  assert.equal(document.getElementById('portal-model-root').matches(selector), true, 'useDocumentPortal() wrapped ModelSelect root must match')
  assert.equal(document.getElementById('portal-model-list').matches(selector), true, 'useDocumentPortal() wrapped ModelSelect model/detail pane (role=group + data-model-menu) must match')
  assert.equal(document.getElementById('portal-searchable-menu').matches(selector), true, 'useDocumentPortal() wrapped searchable Menu (data-menu-popup) must match')
  assert.equal(document.getElementById('direct-card-overlay').matches(selector), false, 'Card-owned direct artifact overlays must remain excluded')
  assert.equal(document.getElementById('portal-card-overlay').matches(selector), false, 'Card-owned portal artifact overlays must remain excluded')
})
