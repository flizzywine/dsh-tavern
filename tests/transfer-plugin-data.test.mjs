import assert from 'node:assert/strict'
import test from 'node:test'

import { createTransferPluginData } from '../tavern-plugin/lib/domain/transfer-plugin-data.js'

const SPEC = 'dsh-tavern.transfer.plugin-data'

const PLUGINS = [
  { folder: 'alpha', name: 'Alpha 插件', enabled: true },
  { folder: 'beta', name: '', enabled: false },
  { folder: 'empty', name: '空插件', enabled: true }
]

/** 内存假 store：read 返回 JSON 往返后的副本，和真实 store 一样每次都是新对象。 */
function fakeStore(initial) {
  const files = new Map(Object.entries(initial).map(([plugin, data]) => [plugin, JSON.stringify(data)]))
  return {
    files,
    async read(plugin) {
      if (!files.has(plugin)) return null
      return JSON.parse(files.get(plugin))
    },
    async save(plugin, data) {
      if (data === null) { files.delete(plugin); return }
      files.set(plugin, JSON.stringify(data))
    }
  }
}

function fixture(data) {
  const store = fakeStore(data)
  const transfer = createTransferPluginData({ pluginDataStore: store, listPlugins: async () => PLUGINS })
  return { store, transfer }
}

function parseContent(item) {
  return JSON.parse(item.content.toString('utf8'))
}

test('collect 递归剥离凭据：嵌套对象、数组里的对象都换占位串并记点路径', async () => {
  const original = {
    apiKey: 'sk-live-1',
    keep: 'ok',
    nested: { token: 'tok-1', model: 'gpt', deeper: { password: 'p-1' } },
    list: [
      { name: 'A', api_key: 'k-2' },
      { name: 'B', deep: { authorization: 'Bearer zz' } },
      { plain: 1 }
    ],
    count: 3
  }
  const { transfer } = fixture({ alpha: original })

  const [item] = await transfer.collect(['alpha'])
  const parsed = parseContent(item)

  assert.equal(item.key, 'alpha')
  assert.equal(item.title, 'Alpha 插件')
  assert.equal(item.fileName, 'alpha.json')
  assert.equal(parsed.spec, SPEC)
  assert.equal(parsed.version, 1)
  assert.equal(parsed.plugin, 'alpha')
  assert.equal(parsed.redacted, true)
  assert.deepEqual(parsed.redactedKeys, [
    'apiKey',
    'nested.token',
    'nested.deeper.password',
    'list[0].api_key',
    'list[1].deep.authorization'
  ])
  assert.deepEqual(parsed.data, {
    apiKey: '[已移除]',
    keep: 'ok',
    nested: { token: '[已移除]', model: 'gpt', deeper: { password: '[已移除]' } },
    list: [
      { name: 'A', api_key: '[已移除]' },
      { name: 'B', deep: { authorization: '[已移除]' } },
      { plain: 1 }
    ],
    count: 3
  })
  assert.deepEqual(original, {
    apiKey: 'sk-live-1',
    keep: 'ok',
    nested: { token: 'tok-1', model: 'gpt', deeper: { password: 'p-1' } },
    list: [
      { name: 'A', api_key: 'k-2' },
      { name: 'B', deep: { authorization: 'Bearer zz' } },
      { plain: 1 }
    ],
    count: 3
  }, '不能改原对象')
})

test('按 packageName 读写插件数据：卡内插件目录名与包名不同仍可正确导出与导入', async () => {
  const cardPlugins = [
    { folder: 'card-dsh-tavern-outcast-c8d4d954eabb', packageName: 'dsh-tavern-outcast', name: '放逐军事', enabled: true }
  ]
  const sourceStore = fakeStore({ 'dsh-tavern-outcast': { difficulty: 'hard', apiKey: 'secret-1' } })
  const exporter = createTransferPluginData({ pluginDataStore: sourceStore, listPlugins: async () => cardPlugins })

  const rows = await exporter.list()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].key, 'dsh-tavern-outcast')
  assert.equal(rows[0].title, '放逐军事')

  const [exported] = await exporter.collect(['dsh-tavern-outcast'])
  assert.equal(exported.key, 'dsh-tavern-outcast')
  assert.equal(exported.fileName, 'dsh-tavern-outcast.json')
  const parsed = parseContent(exported)
  assert.equal(parsed.plugin, 'dsh-tavern-outcast')
  assert.deepEqual(parsed.data, { difficulty: 'hard', apiKey: '[已移除]' })

  // 目标机尚未安装该插件时，直接按包名写入，后续安装即可读到。
  const cleanStore = fakeStore({})
  const cleanImporter = createTransferPluginData({ pluginDataStore: cleanStore, listPlugins: async () => [] })
  const imported = await cleanImporter.importOne({ key: exported.key, title: exported.title, content: exported.content })
  assert.deepEqual(imported, { plugin: 'dsh-tavern-outcast', redacted: true })
  assert.deepEqual(await cleanStore.read('dsh-tavern-outcast'), { difficulty: 'hard', apiKey: '[已移除]' })

  // 兼容旧包（plugin 字段为 folder）：目标机已安装同名插件时映射到 packageName 保存。
  const legacyStore = fakeStore({})
  const legacyImporter = createTransferPluginData({ pluginDataStore: legacyStore, listPlugins: async () => cardPlugins })
  const legacyPayload = Buffer.from(JSON.stringify({
    spec: SPEC, version: 1, plugin: 'card-dsh-tavern-outcast-c8d4d954eabb', data: { difficulty: 'normal' }, redacted: false
  }))
  const legacyImported = await legacyImporter.importOne({ key: 'card-dsh-tavern-outcast-c8d4d954eabb', title: '放逐军事', content: legacyPayload })
  assert.deepEqual(legacyImported, { plugin: 'dsh-tavern-outcast', redacted: false })
  assert.deepEqual(await legacyStore.read('dsh-tavern-outcast'), { difficulty: 'normal' })
})
