import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const src=readFileSync(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/controller.cjs',import.meta.url),'utf8')

// The HUD's bottom line is a CSS anchor() to the text box's frame (themes.css «stage lease HUD»); an anchor that is
// absolutely positioned only resolves for an element that follows it in tree order, so the HUD is built after the box.
test('lease HUD is rendered after the text box so it clears the skin frame',()=>{
  const hud=src.indexOf('h(stageViews.lease.Hud'),box=src.indexOf('h("div", { className: "fork-gal-box" + (sourceWidget.claim')
  assert.ok(hud>0&&box>0)
  assert.ok(hud>box,'lease HUD must come after the .fork-gal-box element')
})
