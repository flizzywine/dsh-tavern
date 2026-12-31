import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPluginArchive } from '../tavern-plugin/lib/domain/user-plugin-install.js'
import { createPluginDataStore } from '../tavern-plugin/lib/domain/plugin-data-store.js'
import { buildWidgetTexturePrompt } from '../tavern-plugin/lib/paper-theater/widget-prompt.js'
import { buildAll, installLocal, packZip } from '../tavern-plugin/packages/dsh-tavern-paper-theater/build.mjs'
import { callHost } from '../tavern-plugin/packages/dsh-tavern-paper-theater/src/client/transport.js'
import { createTransport } from '../tavern-plugin/packages/dsh-tavern-paper-theater/src/server/transport.js'

function host() {
  const handlers = new Map()
  return {
    handle(name, fn) {
      handlers.set(name, fn)
      return () => handlers.delete(name)
    },
    async callHost(name, args) {
      assert.ok(JSON.stringify(args).length <= 256 * 1024)
      const result = await handlers.get(name)(args)
      assert.ok(JSON.stringify(result).length <= 4 * 1024 * 1024)
      return result
    }
  }
}

test('独立纸上剧场可在宿主传输限额内往返大型内容', async () => {
  const api = host()
  const register = createTransport(api, () => {})
  register('echo', args => args)
  const payload = { sessionId: 'a', text: '测试"🌊'.repeat(900000) }
  assert.deepEqual(await callHost(api, 'echo', payload), payload)
  const { id } = await api.callHost('paper-theater:upload', { gameId: 'a', chunk: '{}' })
  await assert.rejects(api.callHost('echo', { gameId: 'b', uploadId: id }), /过期/)
  await api.callHost('echo', { gameId: 'a', uploadId: id })
  await assert.rejects(api.callHost('echo', { gameId: 'a', uploadId: id }), /过期/)
})

test('从独立安装目录运行纸上剧场，保存、重载、导入导出均与人物卡绑定', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'theater-plugin-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await buildAll()
  const zip = await packZip(join(dir, 'plugin.zip'))
  const { pkg } = readPluginArchive(await readFile(zip.path))
  assert.equal(pkg.name, 'dsh-tavern-paper-theater')
  const plugin = join(dir, pkg.name)
  await installLocal(plugin)
  const { apply } = await import(pathToFileURL(join(plugin, 'lib/index.js')))
  const storage = createPluginDataStore({ dataRoot: dir })
  let section, widgetTool
  const images = []
  const tavern = {
    ...host(),
    generateImage(input) {
      images.push(input)
      return { data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64') }
    },
    getGameCardId: ({ gameId }) => gameId + '.json',
    readPluginData: () => storage.read(pkg.name),
    updatePluginData: fn => storage.update(pkg.name, fn),
    registerTool: tool => { widgetTool = tool },
    turnSection: ({ text }) => { section = text }
  }
  const rpc = (op, args = {}, sessionId = 'a') => callHost(tavern, 'paper-theater:rpc', { sessionId, op, ...args })
  const stop = apply({ tavern })
  const { card, selected, revision, off } = await rpc('read')
  const changes = { card, selected, revision, off, enabled: true }
  await rpc('save', changes)
  await assert.rejects(rpc('save', changes), /变更/)
  stop()
  t.after(apply({ tavern }))
  assert.equal((await rpc('read')).enabled, true)
  assert.ok(await section({ gameId: 'a' }))
  assert.equal(await section({ gameId: 'b' }), '')
  assert.equal(widgetTool.name, 'paper_theater_widget')
  assert.deepEqual(widgetTool.skills, ['paper-theater-widget'])
  const widget = { id: 'dial', name: '仪表盘', fieldNames: ['读数'], sample: ['零'], skinPresets: [{ key: 'metal', label: '金属' }] }
  await widgetTool.execute({ action: 'save', widget })
  await rpc('widgetSave', { widget: { id: 'dial', name: '新仪表盘' } })
  assert.match(await widgetTool.execute({ action: 'get', id: 'dial' }), /新仪表盘/)
  const brief = '圆形铜表盘，外缘细刻度，中央留白'
  await rpc('widgetGenerateTexture', { prompt: brief, background: 'opaque' })
  await widgetTool.execute({ action: 'generate_texture', id: 'dial', slotKey: 'face', texturePrompt: brief, background: 'transparent' })
  assert.deepEqual(images.map(i => i.prompt), [buildWidgetTexturePrompt(brief), buildWidgetTexturePrompt(brief, 'transparent')])
  assert.match(await widgetTool.execute({ action: 'get', id: 'dial' }), /"digest"/)
  const { base64, filename } = await callHost(tavern, 'paper-theater:pack-export', { sessionId: 'a', scope: 'selected' })
  const { preview } = await callHost(tavern, 'paper-theater:pack-inspect', { sessionId: 'a', base64, filename })
  const { groupId, view } = await rpc('applyImport', { card, importId: preview.importId })
  assert.ok(view.groups.find(g => g.id === groupId)?.items.length)
  assert.ok(!(await rpc('read', {}, 'b')).groups.some(g => g.id === groupId))
})
