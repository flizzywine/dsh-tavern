import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const root = path.resolve(import.meta.dirname, '..')
const library = path.join(root, 'tavern-plugin/packages/dsh-asset-library')

// The asset library admits a pack with its own copy of the skin contract (src/shared and lib/shared, written by its build from
// dsh-presentation-protocol). A copy left behind the protocol refuses skins the stage draws: the import says INVALID_SKIN.
test('the asset library build is current with the sources it copies', () => {
  execFileSync(process.execPath, [path.join(library, 'build.mjs'), '--check'], { cwd: library, encoding: 'utf8' })
})

test('a pack import admits the skin fields the protocol and the stage already know (履历 hidden / latest, decor turn, name plate slot)', () => {
  const protocol = require(path.join(root, 'tavern-plugin/packages/dsh-presentation-protocol/src/stage-skin.cjs'))
  const admitted = require(path.join(library, 'lib/shared/stage-skin.cjs'))
  const skin = JSON.parse(readFileSync(new URL('./fixtures/stage-skins/backlog-plates.json', import.meta.url), 'utf8'))
  Object.assign(skin.art.backlog, { hidden: { image: 'art/h.svg', focus: 'art/hf.svg', on: 'art/ho.svg', x: 10, y: 10 },
    latest: { image: 'art/l.svg', focus: 'art/lf.svg', x: 20, y: 20 }, decor: [{ image: 'art/seal.svg', x: 0, y: 0, turn: true }] })
  skin.art.nameplate = { x: 10, y: 10, w: 300, h: 80, font: 28, image: 'art/plate.svg', slot: [40, 40, 30] }
  assert.doesNotThrow(() => protocol.validateStageSkin(structuredClone(skin)))
  assert.doesNotThrow(() => admitted.validateStageSkin(structuredClone(skin)))
  // the drawn controls' images are the skin's declared files, so the importer keeps them in the bundle
  for (const file of ['art/h.svg', 'art/hf.svg', 'art/ho.svg', 'art/l.svg', 'art/lf.svg']) assert.ok(admitted.stageSkinFiles(skin).includes(file), file)
})
