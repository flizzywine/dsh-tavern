import assert from 'node:assert/strict'
import { writeZipEntries } from '../../tavern-plugin/lib/domain/zip-entries.js'

const plugin = 'dsh-tavern-demo-panel'
const oldHandler = 'demo-panel/status'
const newHandler = 'salon-status-read'

function card(edition) {
  const old = edition === 'A'
  const handler = old ? oldHandler : newHandler
  const client = old ? 'client.js' : 'client-v2.js'
  const source = `window.__ModuleLoader__.load({ id: ${JSON.stringify(plugin)}, factory: require => {
    const h = require('react').createElement
    return { name: ${JSON.stringify(plugin)}, inject: ['tavernUi'], apply(ctx) {
      const render = ({ gameId, children }) => h('div', null, children, h('button', {
        type: 'button', onClick: async event => {
          const button = event.currentTarget
          try { button.textContent = await ctx.tavernUi.callHost(${JSON.stringify(handler)}, { gameId }) }
          catch (error) { button.textContent = error.message }
        }
      }, 'demo-panel ${edition}'))
      ctx.tavernUi.${old ? 'registerHeaderTool' : 'registerTurnView'}({ id: 'fixture', label: 'demo-panel', render })
    } }
  } })`
  return writeZipEntries(Object.entries({
    'card.json': JSON.stringify({ spec: 'chara_card_v3', spec_version: '3.0', data: {
      name: `Plugin fixture ${edition}`, first_mes: 'Plugin opening', extensions: {},
    } }),
    'dsh.json': JSON.stringify({ format: 'dshcard', formatVersion: 1, plugins: [{ name: plugin, path: 'plugins/demo-panel/' }] }),
    'plugins/demo-panel/package.json': JSON.stringify({
      name: plugin, version: old ? '1.0.0' : '2.0.0', type: 'module',
      exports: { '.': './index.mjs', './client': './' + client },
      dsh: { client: { platform: 'web', inject: ['dsh-tavern-plugin'] } },
    }),
    'plugins/demo-panel/index.mjs': `export const inject = ['tavern']; export function apply(ctx) { ctx.tavern.handle(${JSON.stringify(handler)}, () => 'handler ${edition}') }`,
    ['plugins/demo-panel/' + client]: source,
  }).map(([path, content]) => ({ path, content })))
}

export async function checkCardPluginUpdate(page, mode) {
  assert.ok(['replace', 'switch'].includes(mode))
  const request = (path, options) => page.request.post(new URL('/api/dsh-tavern/' + path, page.url()).href, options)
  async function rpc(method, data = {}) {
    const response = await request(method, { data })
    const reply = await response.json()
    assert.ok(response.ok() && reply.ok !== false, `${method}: ${JSON.stringify(reply)}`)
    return reply
  }
  async function upload(edition, update) {
    const response = await request('card-upload' + (update ? '?purpose=card-plugin-update' : ''), {
      data: card(edition), headers: { 'Content-Type': 'application/octet-stream' },
    })
    const reply = await response.json()
    assert.ok(reply.ok, JSON.stringify(reply))
    return reply.uploadId
  }
  async function importCard(edition) {
    return (await rpc('importCardUpload', { uploadId: await upload(edition), name: `fixture-${edition}.dshcard` })).card.path
  }
  async function openCard(edition) {
    await page.getByRole('button', { name: /选择人物卡.*新开游玩|Select Character Card.*New Playthrough/ }).click()
    await page.getByText(`Plugin fixture ${edition}`, { exact: true }).first().click()
    await page.getByRole('textbox', { name: /下一步行动|Next action|发消息|Message/ }).waitFor()
  }
  const pathA = await importCard('A')
  await rpc('setCardPlugins', { path: pathA, enabled: true })
  await openCard('A')
  await page.getByRole('button', { name: 'demo-panel A', exact: true }).click()
  await page.getByRole('button', { name: 'handler A', exact: true }).waitFor()
  const unrelated = () => page.waitForFunction(() => document.body.innerText.includes('probe-A'))
  await unrelated()
  const before = (await rpc('pagePluginGraph')).graph
  const oldRow = before.entries.find(row => row.id === plugin)
  const oldBatch = before.batches.find(batch => batch.entries.includes(plugin))
  assert.ok(oldBatch.entries.includes('page-probe'))

  let boundCard = pathA
  let racingBatch
  if (mode === 'replace') {
    const preview = await rpc('previewCardPluginUpdate', { path: pathA, uploadId: await upload('B', true), pluginName: plugin })
    const result = await rpc('updateCardPlugin', { path: pathA, inspectionId: preview.inspectionId, acceptPluginRisk: true })
    assert.equal(result.restartRequired, false)
  } else {
    boundCard = await importCard('B')
    assert.equal((await rpc('cardPlugins', { path: boundCard })).plugins[0].enabled, false)
    await rpc('setCardPlugins', { path: pathA, enabled: false })
    // Request the already advertised startup batch while the old plugin's directory is gone.
    const response = await page.request.get(new URL(oldBatch.url, page.url()).href)
    racingBatch = { status: response.status(), body: await response.text() }
    await rpc('setCardPlugins', { path: boundCard, enabled: true })
  }
  // Simulate returning to the existing page after the card was changed elsewhere.
  const browserModule = page.waitForResponse(response => response.url().includes('/plugins/??' + plugin))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  assert.equal((await browserModule).status(), 200)
  const after = await rpc('pagePluginGraph')
  const newRow = after.graph.entries.find(row => row.id === plugin)
  const newBatch = after.graph.batches.find(batch => batch.entries.includes(plugin))
  assert.equal(after.settled, true)
  assert.deepEqual(after.scopes[plugin], [boundCard])
  assert.notEqual(newRow.rev, oldRow.rev)
  assert.notEqual(newBatch.rev, oldBatch.rev)
  const combined = await page.request.get(new URL(newBatch.url, page.url()).href)
  assert.equal(combined.status(), 200)
  const body = await combined.text()
  assert.match(body, /demo-panel B/)
  assert.match(body, /probe-A/)
  assert.doesNotMatch(body, /demo-panel A/)
  const oldCall = await request('callPluginHandler', { data: { name: oldHandler } })
  assert.match(await oldCall.text(), /TAVERN_PLUGIN_NOT_FOUND|没有名为 demo-panel\/status/)
  await page.getByRole('button', { name: 'handler A', exact: true }).waitFor({ state: 'hidden' })
  await unrelated()
  assert.deepEqual(await page.evaluate(() => window.probeLog), ['start-A'])
  if (mode === 'switch') {
    assert.equal(await page.getByRole('button', { name: 'demo-panel B', exact: true }).count(), 0)
    await openCard('B')
  }
  await page.getByRole('button', { name: 'demo-panel B', exact: true }).click()
  await page.getByRole('button', { name: 'handler B', exact: true }).waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'demo-panel B', exact: true }).waitFor()
  await unrelated()
  if (racingBatch) {
    assert.equal(racingBatch.status, 200, 'the in-flight startup batch must survive removal of its old plugin directory')
    assert.match(racingBatch.body, /demo-panel A/)
    assert.match(racingBatch.body, /probe-A/)
    assert.doesNotMatch(racingBatch.body, /demo-panel B/)
    console.log(`card plugin switch: in-flight mixed response ${racingBatch.status}, old revision ${oldBatch.rev}`)
  }
  console.log(`card plugin ${mode}: module ${oldRow.rev} → ${newRow.rev}, mixed response 200, refresh passed`)
}
