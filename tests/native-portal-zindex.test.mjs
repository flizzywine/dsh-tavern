import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

const css = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

test('native model-select and searchable menu portals stay above imported card fixed overlays', () => {
  const match = css.match(/body\.dsh-tavern-shell-active\s*>\s*([^{]+)\{\s*z-index:\s*var\(--dsh-z-portal-max\)\s*!important;\s*\}/)
  assert.ok(match, 'tavern.css must keep native body portals at --dsh-z-portal-max')

  const selector = `body.dsh-tavern-shell-active > ${match[1].trim()}`
  const dom = new JSDOM(`<!doctype html><html><body class="dsh-tavern-shell-active">
    <div id="model-root" data-model-menu="" role="menu"></div>
    <div id="model-list" data-model-menu="" role="group"></div>
    <div id="searchable-menu" data-menu-popup="" role="group"></div>
    <div id="card-overlay" role="menu" data-dsh-tavern-host-artifact="1"></div>
  </body></html>`)
  const { document } = dom.window

  assert.equal(document.getElementById('model-root').matches(selector), true)
  assert.equal(document.getElementById('model-list').matches(selector), true, 'ModelSelect model/detail pane (role=group + data-model-menu) must match')
  assert.equal(document.getElementById('searchable-menu').matches(selector), true, 'Searchable native Menu (data-menu-popup) must match')
  assert.equal(document.getElementById('card-overlay').matches(selector), false, 'Card-owned artifact overlays must remain excluded')
})
