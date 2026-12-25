import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createCardPluginRuntime } from '../tavern-plugin/lib/domain/card-plugin-runtime.js'
import { castManifestPath } from '../tavern-plugin/lib/domain/cast-assets.js'

const cardPath = 'cards/lantern.json', name = 'dsh-card-lantern'
const folder = letter => `card-${name}-${letter.repeat(12)}`

async function fixture(t) {
  const dshHome = await mkdtemp(path.join(tmpdir(), 'card-update-'))
  t.after(() => rm(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  await mkdir(path.join(dshHome, 'profiles', 'tavern'), { recursive: true })
  await writeFile(path.join(dshHome, 'profiles', 'tavern', 'package.json'), '{}')
  for (const letter of ['a', 'b']) {
    const dir = path.join(dataRoot, 'plugins', folder(letter))
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', exports: './index.mjs' }))
    await writeFile(path.join(dir, 'index.mjs'), 'export function apply() {}')
    await writeFile(path.join(dir, '.dsh-card.json'), JSON.stringify({ cards: [cardPath], sha256: letter.repeat(64) }))
  }
  const bind = async letter => {
    const file = castManifestPath(dataRoot, cardPath)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify({ version: 1, name: '灯会', characters: [], plugins: [{ folder: 'lantern', name, sha256: letter.repeat(64), enabled: true }] }))
  }
  await bind('a')
  const runtime = await createCardPluginRuntime({ dataRoot, dshHome, cardPaths: async () => [cardPath] })
  return { runtime, bind }
}
const folders = result => result.plugins?.map(plugin => plugin.folder)

for (const cached of [false, true]) test(`a page asking while a card is being replaced gets the new plugin version${cached ? ', not the earlier answer' : ''}`, async t => {
  const { runtime, bind } = await fixture(t)
  if (cached) assert.deepEqual(folders(await runtime.syncIfChanged()), [folder('a')])
  let release, started
  const held = new Promise(resolve => { release = resolve }), writing = new Promise(resolve => { started = resolve })
  const update = runtime.commit(async () => { started(); await held; await bind('b') }, () => {})
  await writing
  const asked = runtime.syncIfChanged()
  release()
  await update
  const answer = await asked
  assert.notEqual(answer.pending, true, 'the page is not told to give up halfway through the update')
  assert.deepEqual(folders(answer), [folder('b')])
})

test('a failed card replacement still answers the page with the version that stayed', async t => {
  const { runtime } = await fixture(t)
  let release, started
  const held = new Promise(resolve => { release = resolve }), writing = new Promise(resolve => { started = resolve })
  const update = runtime.commit(async () => { started(); await held; throw new Error('restored') }, () => {})
  await writing
  const asked = runtime.syncIfChanged()
  release()
  await assert.rejects(update, /restored/)
  assert.deepEqual(folders(await asked), [folder('a')])
})
