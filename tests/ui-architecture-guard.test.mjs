import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import {
  BASELINE_PATH,
  compareWithBaseline,
  isContentSlotExempt,
  root,
  scanUiArchitecture,
} from '../bin/ui-architecture-audit.mjs'

test('UI architecture static ratchet guard passes against baseline', () => {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  const current = scanUiArchitecture(root)
  const violations = compareWithBaseline(current, baseline)
  assert.deepEqual(
    violations,
    [],
    'UI architecture regressions detected (run `node bin/ui-architecture-audit.mjs` for details):\n' + violations.join('\n'),
  )
})

test('content-slot and plugin exemptions cover stage skins, phone view, mod stage CSS, and external plugins', () => {
  assert.equal(isContentSlotExempt('tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css'), true)
  assert.equal(isContentSlotExempt('tavern-plugin/mods/phone/view/style.css'), true)
  assert.equal(isContentSlotExempt('tavern-plugin/mods/dice/client/stage.css'), true)
  assert.equal(isContentSlotExempt('tavern-plugin/packages/dsh-tavern-tts/src/client.css'), true)
  assert.equal(isContentSlotExempt('tavern-plugin/lib/client-assets/tavern.css'), false)
  assert.equal(isContentSlotExempt('tavern-plugin/lib/client-assets/mod-config.css'), false)
  assert.equal(isContentSlotExempt('tavern-plugin/packages/dsh-dream-skin/src/font-picker.css'), false)
})

test('ratchet comparator catches increases in !important, new token prefixes, and MutationObservers', () => {
  const base = {
    cssFiles: { 'tavern-plugin/lib/client-assets/tavern.css': { important: 10, hardcodedColors: 5, highZIndex: 1 } },
    tokenPrefixes: ['--dsh-ui', '--fork'],
    hostSlotBypasses: {},
    mutationObservers: { 'src/client': 5 },
  }
  const regressed = {
    cssFiles: {
      'tavern-plugin/lib/client-assets/tavern.css': { important: 11, hardcodedColors: 5, highZIndex: 2 },
      'tavern-plugin/lib/client-assets/new-feature.css': { important: 1, hardcodedColors: 0, highZIndex: 0 },
    },
    tokenPrefixes: ['--dsh-ui', '--dsh-z', '--fork', '--brandnew'],
    hostSlotBypasses: { 'tavern-plugin/packages/dsh-tavern-foo/client.js': ['slots.register'] },
    mutationObservers: { 'src/client': 6 },
  }
  const violations = compareWithBaseline(regressed, base)
  assert.equal(violations.length, 5)
  assert.ok(violations.some(v => v.includes('tavern.css: important increased')))
  assert.ok(violations.some(v => v.includes('tavern.css: highZIndex increased')))
  assert.ok(violations.some(v => v.includes('new-feature.css: important increased')))
  assert.ok(violations.some(v => v.includes('--brandnew')))
  assert.ok(violations.some(v => v.includes('MutationObserver ratchet')))
})

test('mod-config.css and theme.css contain zero fake :not([data-cfg/ap/fi-*]) specificity hacks', () => {
  const modCss = readFileSync(path.join(root, 'tavern-plugin/lib/client-assets/mod-config.css'), 'utf8')
  const themeCss = readFileSync(path.join(root, 'tavern-plugin/lib/client-assets/theme.css'), 'utf8')
  assert.equal(/:not\(\[data-cfg-/.test(modCss), false, 'Found legacy :not([data-cfg-*]) specificity hack in mod-config.css')
  assert.equal(/:not\(\[data-(?:ap|fi)-/.test(themeCss), false, 'Found legacy :not([data-ap/fi-*]) specificity hack in theme.css')
})

test('placeFloating handles vertical flipping and beside placement within viewport bounds', () => {
  const src = readFileSync(path.join(root, 'tavern-plugin/src/client/ui/primitives.js'), 'utf8')
  const sandbox = { React: { createElement() {}, useRef: () => ({ current: null }) } }
  vm.runInNewContext(src + '\nglobalThis.__placeFloating = placeFloating;', sandbox)
  const placeFloating = sandbox.__placeFloating

  // Vertical: flips above when space below is insufficient
  const flipped = placeFloating(
    { left: 100, right: 200, top: 680, bottom: 710 },
    { width: 220, height: 240 },
    { width: 1280, height: 800 },
    { mode: 'vertical', gap: 4, edge: 8, offsetX: -6 },
  )
  assert.equal(flipped.up, true)
  assert.ok(flipped.top >= 8 && flipped.top < 680)
  assert.equal(flipped.left, 94)

  // Beside: places to the right when room exists, falls back to left near right edge
  const rightSide = placeFloating(
    { left: 100, right: 200, top: 120, bottom: 160 },
    { width: 300, height: 200 },
    { width: 1280, height: 800 },
    { mode: 'beside', gap: 10, edge: 8, offsetY: -8 },
  )
  assert.equal(rightSide.side, 'right')
  assert.equal(rightSide.left, 210)

  const leftSide = placeFloating(
    { left: 1000, right: 1200, top: 120, bottom: 160 },
    { width: 300, height: 200 },
    { width: 1280, height: 800 },
    { mode: 'beside', gap: 10, edge: 8, offsetY: -8 },
  )
  assert.equal(leftSide.side, 'left')
  assert.equal(leftSide.left, 690)
})

test('migrated views do not ship their retired markup or styles', () => {
  const retired = [
    'dsh-tavern-rx-editor', 'dsh-tavern-rx-test-out', 'dsh-tavern-rx-code',
    'dsh-tavern-prompt-editor', 'dsh-tavern-preset-summary', 'dsh-tavern-preset-unassigned',
    'dsh-wbd-text', 'dsh-wbd-text-body', 'dsh-wbd-gate-notice',
    'dsh-tavern-rx-row', 'dsh-tavern-transfer-part', 'dsh-tavern-routing-details',
    'dsh-tavern-wblib-row', 'dsh-tavern-card-batch-dock', 'dsh-tavern-preset-hub-row',
    'dsh-tavern-about-modal', 'fork-card-update-packs',
    'dsh-card-primary', 'dsh-tavern-script-primary', 'dsh-wbd-sub',
    'dsh-tavern-gs-card', 'dsh-vertex-region-btn',
    'dsh-ui-btn', 'dsh-ui-badge', 'dsh-ui-tab', 'dsh-ui-field', 'dsh-ui-section',
  ]
  for (const file of ['client.js', 'client-assets/tavern.css', 'client-assets/theme.css']) {
    const contents = readFileSync(path.join(root, 'tavern-plugin/lib', file), 'utf8')
    // CSS custom properties such as --dsh-ui-btn-primary-bg are live theme tokens.
    const markup = contents.replace(/--dsh-ui-[a-z0-9-]+/g, '')
    for (const marker of retired) {
      assert.ok(!markup.includes(marker), file + ' contains retired UI class ' + marker)
    }
  }
})

test('Playbook #5 · 视图不再直接指定旧按钮样式', () => {
  const source = path.join(root, 'tavern-plugin/src')
  const violations = []
  for (const dir of ['ui', 'client/features']) {
    for (const name of readdirSync(path.join(source, dir), { recursive: true })) {
      if (!/\.(tsx|js)$/.test(name)) continue
      const lines = readFileSync(path.join(source, dir, name), 'utf8').split('\n')
      lines.forEach((line, index) => {
        if (/\bvariant\s*[:=]\s*[{]?\s*['"](?:outline|toolbar)['"]/.test(line)) {
          violations.push(dir + '/' + name + ':' + (index + 1))
        }
      })
    }
  }
  assert.deepEqual(violations, [])
})

test('移动壳手写样式仍受架构检查，发布样式只包含组件库原文件', () => {
  const {cssFiles} = scanUiArchitecture(root)
  assert.deepEqual(cssFiles['tavern-plugin/src/ui/mobile/mobile.css'], {important:0, hardcodedColors:0, highZIndex:0})
  const kit = path.resolve(root, '../dsh-tavern-ui-dumi/kit/dist')
  const css = ['tokens/standalone.css', 'index.css'].map(file => readFileSync(path.join(kit, file), 'utf8')).join('\n')
  assert.ok(readFileSync(path.join(root, 'tavern-plugin/lib/client-assets/mobile/app.css'), 'utf8') === css)
})
