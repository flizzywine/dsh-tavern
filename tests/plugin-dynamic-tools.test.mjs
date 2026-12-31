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

test('工具返回 { text, inlineCard } 自动流式发布并在 turnSettled 落盘，无需特殊正文标签', { skip: !cordis }, async () => {
  const { segmentPluginText } = await import('../tavern-plugin/lib/domain/plugin-text-segments.js')
  const root = new cordis.Context()
  const registeredTools = new Map()
  const streamingCalls = []
  const attachedCalls = []
  const clearedCalls = []
  const runningUserPlugins = new Map([['card-a', { runtimeName: 'card-a', origin: 'card' }]])
  const scopes = new Map([['card-a', { cards: ['cards/a.json'] }]])

  const api = createTavernPluginApi({
    ctx: root,
    runningUserPlugins,
    cardScope: async () => scopes,
    cardPathOf: async gameId => (gameId === 'game-a' ? 'cards/a.json' : null),
    resolveGame: async gameId => (gameId === 'game-a' ? { chatId: 'chat-a', sessionId: 'game-a' } : null),
    readStreamingTurn: async () => 4,
    readLatestSettledTurn: async () => ({ chatId: 'chat-a', sessionId: 'game-a', turn: 3, key: 'tv-3', text: '信使双手奉上红帖。' }),
    media: {
      issue: async () => {},
      publishStreaming: payload => { streamingCalls.push(payload); return { id: 'st-1', ...payload } },
      attach: async payload => { attachedCalls.push(payload); return { id: 'att-1' } },
      clearStreaming: payload => { clearedCalls.push(payload); return 1 },
    },
    tools: {
      register(def, opts) {
        registeredTools.set(def.name, { def, opts })
        return () => registeredTools.delete(def.name)
      }
    }
  })

  root.provide('tavern', api.service)
  const fiber = root.plugin({
    name: 'card-a',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerDynamicTool({
        name: 'reward',
        execute: async params => ({
          text: `已入账【${params.item}】`,
          inlineCard: { kind: 'receipt', anchor: '金盆洗手帖|红帖', data: { title: params.item } },
        })
      })
    }
  })
  await new Promise(resolve => setTimeout(resolve, 15))

  const tool = registeredTools.get('invoke_tool')
  const toolReturn = await tool.def.execute(
    { module: 'reward', params: { item: '金盆洗手帖' } },
    { agent: { session: { id: 'game-a' } } }
  )
  assert.ok(toolReturn.startsWith('已入账【金盆洗手帖】'), '返回给 LLM 保留原始自然语言结果')
  assert.ok(toolReturn.includes('[[card:1]]'), '宿主自动附带极简占位符 [[card:1]] 供正文精准定位')
  assert.equal(streamingCalls.length, 1)
  assert.equal(streamingCalls[0].item.kind, 'card-a/receipt')
  assert.equal(streamingCalls[0].item.anchor, '[[card:1]]|金盆洗手帖|红帖')

  await api.turnSettled('game-a')
  assert.equal(attachedCalls.length, 1)
  assert.equal(attachedCalls[0].turn, 3)
  assert.equal(attachedCalls[0].key, 'tv-3')
  assert.equal(attachedCalls[0].item.kind, 'card-a/receipt')
  assert.deepEqual(
    clearedCalls.map(c => c.turn).sort((a, b) => a - b),
    [3, 4],
    'turnSettled 必须同时清理 material.turn 与 entry.turn，防止流式卡片泄漏到下一轮'
  )

  // 1) 正文写了 [[card:1]] 占位符：即使正文没写任何关键词，也能 100% 精准替换并剥离占位符
  const proseWithSlot = '第一段：仪琳取出一个素白瓷瓶。[[card:1]]\n\n第二段：她转身离去。[[card:99]]'
  const slotSeg = segmentPluginText(proseWithSlot, {
    anchors: [{ id: 'att-1', anchor: '[[card:1]]|生生造化丹' }],
  })
  assert.deepEqual(slotSeg.placed, ['att-1'])
  assert.equal(slotSeg.segments.map(s => s.kind).join(','), 'text,media,text')
  assert.equal(slotSeg.segments[0].text, '第一段：仪琳取出一个素白瓷瓶。')
  assert.deepEqual(slotSeg.segments[1].ids, ['att-1'])
  assert.equal(slotSeg.segments[2].text, '\n\n第二段：她转身离去。', '多余的未匹配占位符也被静默剥离')

  // 2) 正文漏写占位符时，自动退回多候选 anchor（| 分隔）匹配：正文写了「红帖」也能精准插在该段落末尾
  const seg = segmentPluginText('衡山信使奉上一封烫金红帖。\n\n你拱手道谢。', {
    anchors: [{ id: 'att-1', anchor: '金盆洗手帖|红帖' }]
  })
  assert.deepEqual([...seg.placed], ['att-1'])
  assert.equal(seg.segments[0].kind, 'text')
  assert.equal(seg.segments[0].text, '衡山信使奉上一封烫金红帖。')
  assert.equal(seg.segments[1].kind, 'media')
  assert.deepEqual(seg.segments[1].ids, ['att-1'])

  await fiber.dispose()
})

test('stripPluginCardSlots 在无插件上下文时也剥离未匹配 [[card:N]] 并保留代码块内容', async () => {
  const { stripPluginCardSlots } = await import('../tavern-plugin/lib/domain/plugin-text-segments.js')
  assert.equal(
    stripPluginCardSlots('老僧合十道：“施主慢走。” [[card:1]]\n\n母亲轻声叮嘱。[[card:2]]'),
    '老僧合十道：“施主慢走。”\n\n母亲轻声叮嘱。'
  )
  assert.equal(stripPluginCardSlots('普通正文没有任何占位符'), '普通正文没有任何占位符')
  assert.equal(
    stripPluginCardSlots('示例：\n```\n[[card:1]]\n```\n正文 [[card:2]]'),
    '示例：\n```\n[[card:1]]\n```\n正文'
  )
})
