// The stage registers its requests next to the core's on one dispatcher; a name both serve makes the stage's
// registration fail (occupied extension method) and the stage does not load.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createStageHandlers } from '../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js'

test('the stage serves no request name the core already serves', async () => {
  const dir = new URL('../tavern-plugin/lib/rpc/', import.meta.url)
  const core = new Set()
  for (const file of (await fs.readdir(dir)).filter(name => name.endsWith('.js'))) {
    const source = await fs.readFile(new URL(file, dir), 'utf8')
    for (const [, method] of source.matchAll(/^ {4}async (\w+)\(/gm)) core.add(method)
  }
  assert.ok(core.has('locateCardFrameAsset'))
  const stage = Object.keys(createStageHandlers({ ctx: {} }))
  assert.ok(stage.includes('locateCardPageAsset'))
  assert.deepEqual(stage.filter(method => core.has(method)), [])
})
