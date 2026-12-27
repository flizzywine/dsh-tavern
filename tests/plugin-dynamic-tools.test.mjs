import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'

async function loadCordis() {
  const require = createRequire(process.env.DSH_BOOT_MODULE ? pathToFileURL(process.env.DSH_BOOT_MODULE) : import.meta.url)
  try { return await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href) }
  catch (err) { if (process.env.DSH_BOOT_MODULE) throw err; return null }
}

const cordis = await loadCordis()

test('registerDynamicTool 共享统一万能工具 invoke_tool，不同卡片可注册同名模块且互不冲突', { skip: !cordis }, async () => {
  const root = new cordis.Context()
  const registeredTools = new Map()
  const runningUserPlugins = new Map([
    ['card-a', { runtimeName: 'card-a', origin: 'card' }],
    ['card-b', { runtimeName: 'card-b', origin: 'card' }]
  ])
  const scopes = new Map([
    ['card-a', { cards: ['cards/a.json'] }],
    ['card-b', { cards: ['cards/b.json'] }]
  ])
  const gameCards = new Map([
    ['game-a', 'cards/a.json'],
    ['game-b', 'cards/b.json'],
    ['game-c', 'cards/c.json']
  ])

  const api = createTavernPluginApi({
    ctx: root,
    runningUserPlugins,
    cardScope: async () => scopes,
    cardPathOf: async gameId => gameCards.get(gameId) || null,
    resolveGame: async gameId => (gameCards.has(gameId) ? { sessionId: gameId } : null),
    tools: {
      register(def, opts) {
        registeredTools.set(def.name, { def, opts })
        return () => registeredTools.delete(def.name)
      }
    }
  })

  assert.equal(api.capabilities.dynamicTools, 1)
  root.provide('tavern', api.service)

  const fiberA = root.plugin({
    name: 'card-a',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerDynamicTool({
        name: 'shop',
        execute: async params => `A-shop:${params.item}`
      })
    }
  })
  const fiberB = root.plugin({
    name: 'card-b',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerDynamicTool({
        name: 'shop',
        execute: async params => `B-shop:${params.item}`
      })
    }
  })
  await new Promise(resolve => setTimeout(resolve, 15))

  assert.equal(registeredTools.size, 1, '宿主只注册唯一一个 invoke_tool')
  const tool = registeredTools.get('invoke_tool')
  assert.ok(tool, '统一万能工具名为 invoke_tool')

  // 可见性按卡片隔离
  assert.equal(await tool.opts.when({ agent: { session: { id: 'game-a' } } }), true)
  assert.equal(await tool.opts.when({ agent: { session: { id: 'game-b' } } }), true)
  assert.equal(await tool.opts.when({ agent: { session: { id: 'game-c' } } }), false)

  // 同名模块按对局所属卡片路由到各自处理器
  assert.equal(await tool.def.execute({ module: 'shop', params: { item: '回气丹' } }, { agent: { session: { id: 'game-a' } } }), 'A-shop:回气丹')
  assert.equal(await tool.def.execute({ module: 'shop', params: { item: '金创药' } }, { agent: { session: { id: 'game-b' } } }), 'B-shop:金创药')

  // 卸载清理
  await fiberA.dispose()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(await tool.opts.when({ agent: { session: { id: 'game-a' } } }), false)
  assert.equal(await tool.opts.when({ agent: { session: { id: 'game-b' } } }), true)

  await fiberB.dispose()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(registeredTools.has('invoke_tool'), false)
})
