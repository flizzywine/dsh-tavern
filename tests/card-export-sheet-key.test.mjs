import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('useDshCardExport namespaced key does not collide with sibling CardFieldsPanel keyed by card.path', async () => {
  const source = await readFile(new URL('../tavern-plugin/src/client/card-dsh-export.js', import.meta.url), 'utf8')
  const cardPath = 'cards/sample-card.json'
  let sheetState = { path: cardPath, name: '示例卡', hasImage: true }
  const React = {
    useState: () => [sheetState, next => { sheetState = next }],
    createElement: (type, props) => ({ type, props }),
  }
  const DshCardExportSheet = () => null
  const fn = new Function('React', 'useCardPackBinding', 'StagePackView', 'packUi', `${source}\nreturn useDshCardExport;`)
  const useDshCardExport = fn(React, given => given, undefined, { DshCardExportSheet })

  const binding = { service: {} }
  const exported = useDshCardExport({ binding, views: { DshCardExportSheet } })
  assert.ok(exported.element, 'export sheet element should be rendered while sheet is open')
  assert.notEqual(
    exported.element.props.key,
    cardPath,
    'export sheet key must not equal card.path or React reconciliation leaks the sibling CardFieldsPanel DOM on close',
  )
})
