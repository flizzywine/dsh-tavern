// A figure stored without its identity needs the figure records service before a pack write can validate it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { nativeSettingsProfile } from '../../../../tests/fixtures/native-settings-profile.mjs'
import { syntheticPack, PACK_ID } from '../../../../tests/fixtures/asset-packs/pack.mjs'
import { createMediaStore } from '../src/pack-v2/media-store.js'
const tick = () => new Promise(resolve => setTimeout(resolve, 30))

test('the startup image-schema upgrade waits for the figure records, media and card owners', async t => {
  // the plugin's own startup report (upgraded / could not upgrade) says when the upgrade has finished.
  const reports = []
  const profile = await nativeSettingsProfile(t, {ownerUrl:new URL('../lib/index.js', import.meta.url).href, ownerId:'asset-library', ownerConfig:root => ({assetRoot:join(root, 'packs')}), settings:false,
    setup:root => root.logger.exporter({levels:{default:3}, export:event => { if (String(event.args?.[0]).includes('新版图片格式')) reports.push(event.type + ' ' + event.args[0]) }})})
  const {ctx, home:root} = profile, library = join(root, 'packs'), packRoot = join(library, 'packs', PACK_ID)
  const pack = await syntheticPack()
  for (const [file, bytes] of new Map([['manifest.json', Buffer.from(JSON.stringify(pack.manifest))], ...pack.files])) {
    await mkdir(dirname(join(packRoot, file)), {recursive:true}); await writeFile(join(packRoot, file), bytes)
  }
  await mkdir(join(library, 'local'), {recursive:true})
  await writeFile(join(library, 'local', PACK_ID + '.json'), JSON.stringify({revision:randomUUID(), retired:[], installedAt:1, updatedAt:1}))
  const stored = async () => JSON.parse(await readFile(join(packRoot, 'manifest.json'), 'utf8')).schemaVersion
  ctx.provide('tavernMediaStore', createMediaStore({root:join(root, 'media'), copyOnly:true}))
  ctx.provide('tavernAssetCards', {apiVersion:2})
  for (let i = 0; i < 5; i++) await tick()
  assert.equal(await stored(), 1, 'no upgrade before the figure records owner')
  ctx.provide('tavernFigureRecords', {read:async () => null, write:async ({figure}) => figure, release:async () => {}, move:async () => {}})
  // Wait for the report, not by reading the manifest: on Windows the upgrade's rename over manifest.json fails (EPERM)
  // while another handle has the file open, so polling the file here made the upgrade itself fail now and then.
  const deadline = Date.now() + 5000
  while (!reports.length) { if (Date.now() >= deadline) assert.fail('the upgrade did not run once the owners were mounted'); await tick() }
  assert.deepEqual(reports.filter(report => report.startsWith('warn')), [])
  assert.equal(await stored(), 2)
})
