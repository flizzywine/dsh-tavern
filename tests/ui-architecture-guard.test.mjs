import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

test('content-slot exemptions cover stage skins, phone view, and mod stage CSS but not engine config', () => {
  assert.equal(isContentSlotExempt('tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css'), true)
  assert.equal(isContentSlotExempt('tavern-plugin/mods/phone/view/style.css'), true)
  assert.equal(isContentSlotExempt('tavern-plugin/mods/dice/client/stage.css'), true)
  assert.equal(isContentSlotExempt('tavern-plugin/lib/client-assets/tavern.css'), false)
  assert.equal(isContentSlotExempt('tavern-plugin/lib/client-assets/mod-config.css'), false)
  assert.equal(isContentSlotExempt('tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css'), false)
})

test('ratchet comparator catches increases in !important, new token prefixes, host bypasses, and MutationObservers', () => {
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
  assert.equal(violations.length, 6)
  assert.ok(violations.some(v => v.includes('tavern.css: important increased')))
  assert.ok(violations.some(v => v.includes('tavern.css: highZIndex increased')))
  assert.ok(violations.some(v => v.includes('new-feature.css: important increased')))
  assert.ok(violations.some(v => v.includes('--brandnew')))
  assert.ok(violations.some(v => v.includes('dsh-tavern-foo/client.js')))
  assert.ok(violations.some(v => v.includes('MutationObserver ratchet')))
})
