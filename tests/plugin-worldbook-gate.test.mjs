import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { createPlayWorldBook } from '../tavern-plugin/lib/domain/play-world-book.js'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'
import { createWorldBookLibrary } from '../tavern-plugin/lib/domain/worldbook-library.js'
import { inspectWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'
import { prepareWorldBookRecall } from '../tavern-plugin/lib/domain/worldbook-recall.js'

async function loadCordis() {
  const require = createRequire(process.env.DSH_BOOT_MODULE ? pathToFileURL(process.env.DSH_BOOT_MODULE) : import.meta.url)
  let entry
  try { entry = require.resolve('@deepseek-ai/cordis') }
  catch (error) { if (process.env.DSH_BOOT_MODULE) throw error; return null }
  return await import(pathToFileURL(entry).href)
}
const cordis = await loadCordis()
const tick = () => new Promise(resolve => setTimeout(resolve, 15))

function makeMemoryWorldBookLibrary() {
  const cards = new Map()
  const cardMeta = new Map()
  const files = new Map()
  const fileMeta = new Map()
  const bindings = new Map()
  let clock = 100

  const library = createWorldBookLibrary({
    normalizePath: value => String(value || '').replace(/^\/+/, ''),
    removeStandalone: async path => { files.delete(path); fileMeta.delete(path); return { removed: path } },
    cards: {
      listPaths: async () => [...cards.keys()],
      read: async path => cards.has(path) ? structuredClone(cards.get(path)) : undefined,
      metadata: async path => cardMeta.get(path),
      update: async (path, patch) => {
        const current = cards.get(path)
        if (!current) throw new Error('人物卡不存在: ' + path)
        cards.set(path, structuredClone({ ...current, ...patch }))
        cardMeta.set(path, { updatedAt: ++clock })
      }
    },
    resources: {
      list: async () => [...files.keys()],
      readText: async path => files.get(path),
      metadata: async path => fileMeta.get(path),
      write: async (path, text) => {
        files.set(path, text)
        fileMeta.set(path, { updatedAt: ++clock })
      },
      import: async (_prepared, working) => {
        const path = 'worldbooks/imported-' + (++clock) + '.json'
        files.set(path, JSON.stringify(working, null, 2))
        fileMeta.set(path, { updatedAt: clock })
        return path
      },
      bindingForCard: async cardPath => {
        const stored = bindings.get(cardPath)
        if (!stored) return { kind: 'default' }
        if (stored.kind === 'standalone') return { ...stored, available: files.has(stored.path) }
        if (stored.kind === 'embedded') return { ...stored, available: cards.has(stored.cardPath) }
        if (stored.kind === 'multiple') {
          return {
            kind: 'multiple',
            sources: stored.sources.map(item => item.kind === 'embedded'
              ? { ...item, available: cards.has(item.cardPath) }
              : { ...item, available: files.has(item.path) })
          }
        }
        return stored
      },
      bindMany: async (cardPath, sources) => {
        if (!sources.length) bindings.set(cardPath, { kind: 'none' })
        else if (sources.length === 1) bindings.set(cardPath, sources[0])
        else bindings.set(cardPath, { kind: 'multiple', sources })
      },
      unbind: async cardPath => { bindings.set(cardPath, { kind: 'none' }) },
      globalSources: async () => []
    }
  })

  function seedCard(cardPath, card) {
    cards.set(cardPath, structuredClone(card))
    cardMeta.set(cardPath, { updatedAt: ++clock })
  }

  function seedStandalone(bookPath, document) {
    files.set(bookPath, JSON.stringify(document, null, 2))
    fileMeta.set(bookPath, { updatedAt: ++clock })
  }

  function setBinding(cardPath, value) {
    bindings.set(cardPath, value)
  }

  const pluginWorldBooksDeps = {
    list: async () => await library.catalog(),
    binding: async cardPath => await library.binding(cardPath),
    read: async locator => {
      const record = await library.get(locator)
      return record ? {
        source: record.source,
        name: String(record.view?.displayName || ''),
        revision: record.revision ?? null,
        globalEnabled: Boolean(record.globalEnabled),
        entries: Array.isArray(record.view?.entries) ? record.view.entries.map(({ rawEntry: _raw, ...entry }) => entry) : []
      } : null
    },
    update: async (locator, request, expectedRevision) => {
      if (expectedRevision !== undefined && expectedRevision !== null) {
        const current = await library.revision(locator)
        if (current !== expectedRevision) {
          throw Object.assign(new Error('世界书版本已变化，请重新读取后再修改'), { code: 'TAVERN_PLUGIN_REVISION_CONFLICT', revision: current })
        }
      }
      const result = await library.update(locator, request)
      return {
        source: result.source,
        name: String(result.view?.displayName || ''),
        revision: result.revision ?? (await library.revision(locator).catch(() => null)),
        entryCount: Number(result.view?.entryCount) || 0
      }
    }
  }

  return { library, seedCard, seedStandalone, setBinding, pluginWorldBooksDeps, cards, files }
}

function sampleEmbeddedCard() {
  return {
    name: '林微',
    character_book: {
      name: '林微世界书',
      entries: [
        { id: 1, comment: '合租公寓', keys: ['客厅'], content: '老城区三楼的合租公寓。', enabled: true, constant: true },
        { id: 2, comment: '隐藏剧情：深夜天台', keys: ['天台'], content: '阶段二解锁的深夜天台设定。', enabled: false, constant: false },
        { id: 3, comment: '[mvu_update] 阶段一好感规则', keys: [], content: '阶段一：好感度上限 25。', enabled: true, constant: true },
        { id: 4, comment: '[mvu_update] 阶段二好感规则', keys: [], content: '阶段二：好感度上限 60。', enabled: false, constant: true },
        { id: 5, comment: '[mvu_code] 程序管理变量', keys: ['星期'], content: '星期与时段由程序派生，不可进 LLM。', enabled: true, constant: true }
      ]
    }
  }
}

test('registerWorldbookGate：前台 playWorldBook 动态开关与动态修改条目，不污染原条目与磁盘，无 gate 时零行为变化', { skip: !cordis }, async t => {
  const mem = makeMemoryWorldBookLibrary()
  const card = sampleEmbeddedCard()
  mem.seedCard('cards/linwei.json', card)

  const root = new cordis.Context()
  t.after(() => root.registry?.clear?.())
  const identities = new Map()
  const install = root.plugin.bind(root)
  root.plugin = (plugin, ...args) => {
    identities.set(plugin.name, { runtimeName: plugin.name, origin: 'global' })
    return install(plugin, ...args)
  }

  const warnings = []
  let api
  await root.plugin({
    name: 'host',
    apply(ctx) {
      api = createTavernPluginApi({
        ctx,
        runningUserPlugins: identities,
        logger: { warn: msg => warnings.push(msg) },
        resolveGame: async id => id === 'game-1' ? { chatId: 'chat-1', sessionId: 'game-1', cardPath: 'cards/linwei.json' } : null,
        cardPathOf: async id => id === 'game-1' ? 'cards/linwei.json' : null,
        worldBooks: mem.pluginWorldBooksDeps
      })
      ctx.provide('tavern', api.service)
    }
  })

  const play = createPlayWorldBook({
    worldBooks: mem.library,
    readChatCard: async () => card,
    worldbookGates: gameId => api.worldbookGatesFor(gameId),
    onWorldbookGateError: (gate, error, gameId) => api.recordWorldbookGateError(gameId, gate?.owner, error)
  })

  const chat = {
    id: 'chat-1',
    sessionId: 'game-1',
    cardPath: 'cards/linwei.json',
    cardName: '林微',
    messages: [
      { role: 'assistant', turn: 1, swipeId: 0, variables: [{ stat_data: { 关系: { 阶段索引: 2, 好感度: 30 } } }] }
    ]
  }

  // 无 gate 时：零行为变化
  const baseline = await play.playWorldBook(chat, card)
  assert.equal(baseline.view.entries.find(e => e.comment === '合租公寓').enabled, true)
  assert.equal(baseline.view.entries.find(e => e.comment === '隐藏剧情：深夜天台').enabled, false)

  // 注册 gate：动态关闭 uid=1，动态开启并改写「隐藏剧情：深夜天台」的内容/常驻/触发词，同时尝试污染 context
  const seenContexts = []
  let manualDispose
  let tavern
  const fiber = root.plugin({
    name: 'gate-plugin',
    inject: ['tavern'],
    apply(ctx) {
      tavern = ctx.tavern
      manualDispose = ctx.tavern.registerWorldbookGate(context => {
        seenContexts.push(structuredClone(context))
        // 故意尝试篡改 context，验证不会污染宿主
        context.statData.关系.阶段索引 = 999
        context.entries[0].content = '被篡改的副本'
        if (context.stage !== 'foreground') return {}
        if (context.statData?.关系?.阶段索引 >= 2) {
          return {
            '1': false,
            '隐藏剧情：深夜天台': {
              enabled: true,
              content: '【动态投影】今夜天台微风正好，阶段 2 剧情已解锁。',
              constant: true,
              primaryKeys: ['天台', '夜风']
            }
          }
        }
        return {}
      })
    }
  })
  await fiber
  await tick()

  const projected = await play.playWorldBook(chat, card)
  assert.equal(seenContexts.length, 1)
  assert.equal(seenContexts[0].gameId, 'game-1')
  assert.equal(seenContexts[0].stage, 'foreground')
  assert.equal(seenContexts[0].statData.关系.阶段索引, 2)
  assert.equal(seenContexts[0].entries[0].uid, 1)

  const e1 = projected.view.entries.find(e => e.sourceUid === 1)
  const e2 = projected.view.entries.find(e => e.comment === '隐藏剧情：深夜天台')
  assert.equal(e1.enabled, false, 'uid=1 被本轮动态关闭')
  assert.equal(e2.enabled, true, '默认关闭的条目被本轮动态开启')
  assert.equal(e2.content, '【动态投影】今夜天台微风正好，阶段 2 剧情已解锁。')
  assert.equal(e2.constant, true)
  assert.deepEqual(e2.primaryKeys, ['天台', '夜风'])

  const savedEntries = await tavern.worldbook.listEntries('game-1')
  assert.equal(seenContexts.length, 1, '读取保存条目不会调用闸门')
  assert.equal(savedEntries.find(entry => entry.uid === 1).enabled, true)
  const savedRooftop = savedEntries.find(entry => entry.uid === 2)
  assert.equal(savedRooftop.enabled, false)
  assert.equal(savedRooftop.content, '阶段二解锁的深夜天台设定。')

  // 宿主 chat.messages、磁盘卡片原条目均未被污染
  assert.equal(chat.messages[0].variables[0].stat_data.关系.阶段索引, 2)
  const diskCard = mem.cards.get('cards/linwei.json')
  assert.equal(diskCard.character_book.entries[0].enabled, true)
  assert.equal(diskCard.character_book.entries[0].content, '老城区三楼的合租公寓。')
  assert.equal(diskCard.character_book.entries[1].enabled, false)
  assert.equal(diskCard.character_book.entries[1].content, '阶段二解锁的深夜天台设定。')
  assert.equal(diskCard.character_book.entries[1].constant, false)

  // 手动调用 dispose 后，gate 立即失效
  manualDispose()
  const afterManualDispose = await play.playWorldBook(chat, card)
  assert.equal(afterManualDispose.view.entries.find(e => e.sourceUid === 1).enabled, true)
  assert.equal(afterManualDispose.view.entries.find(e => e.comment === '隐藏剧情：深夜天台').enabled, false)

  await fiber.dispose()
})

test('registerWorldbookGate：后台 mvuUpdateRules 动态开关与内容修改（渐进披露）+ 插件卸载自动失效 + 异常隔离', { skip: !cordis }, async t => {
  const mem = makeMemoryWorldBookLibrary()
  const card = sampleEmbeddedCard()
  mem.seedCard('cards/linwei.json', card)

  const root = new cordis.Context()
  t.after(() => root.registry?.clear?.())
  const identities = new Map()
  const install = root.plugin.bind(root)
  root.plugin = (plugin, ...args) => {
    identities.set(plugin.name, { runtimeName: plugin.name, origin: 'global' })
    return install(plugin, ...args)
  }

  const warnings = []
  let api
  await root.plugin({
    name: 'host',
    apply(ctx) {
      api = createTavernPluginApi({
        ctx,
        runningUserPlugins: identities,
        logger: { warn: msg => warnings.push(msg) },
        resolveGame: async id => id === 'game-1' ? { chatId: 'chat-1', sessionId: 'game-1', cardPath: 'cards/linwei.json' } : null,
        cardPathOf: async id => id === 'game-1' ? 'cards/linwei.json' : null
      })
      ctx.provide('tavern', api.service)
    }
  })

  const play = createPlayWorldBook({
    worldBooks: mem.library,
    readChatCard: async () => card,
    worldbookGates: gameId => api.worldbookGatesFor(gameId),
    onWorldbookGateError: (gate, error, gameId) => api.recordWorldbookGateError(gameId, gate?.owner, error)
  })

  const chat = {
    id: 'chat-1',
    sessionId: 'game-1',
    cardPath: 'cards/linwei.json',
    cardName: '林微',
    messages: []
  }
  const target = {
    variables: { stat_data: { 关系: { 阶段索引: 2, 好感度: 28 } } }
  }

  // 无 gate 时：只读取 enabled=true 的阶段一规则
  assert.deepEqual(await play.mvuUpdateRules(chat, card, target), ['阶段一：好感度上限 25。'])

  // 注册一个会抛错的 gate + 一个正常渐进披露 gate
  const brokenFiber = root.plugin({
    name: 'broken-gate',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerWorldbookGate(() => { throw new Error('gate boom') })
    }
  })
  await brokenFiber
  const stages = []
  const goodFiber = root.plugin({
    name: 'progressive-mvu-gate',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerWorldbookGate(context => {
        stages.push({ stage: context.stage, phase: context.statData?.关系?.阶段索引 })
        if (context.stage !== 'settlement') return {}
        if (context.statData?.关系?.阶段索引 === 2) {
          return {
            '3': false, // 通过 uid 关闭阶段一规则
            '[mvu_update] 阶段二好感规则': {
              enabled: true,
              content: '阶段二（动态注入）：好感度上限 60，当前好感度 28。'
            }
          }
        }
        return {}
      })
    }
  })
  await goodFiber
  await tick()

  const rules = await play.mvuUpdateRules(chat, card, target)
  assert.deepEqual(rules, ['阶段二（动态注入）：好感度上限 60，当前好感度 28。'])
  assert.deepEqual(stages, [{ stage: 'settlement', phase: 2 }])
  assert.ok(warnings.some(line => /broken-gate/.test(line) && /gate boom/.test(line)), '出错 gate 被记录且不影响其他 gate')

  // Cordis 插件卸载后自动清理
  await goodFiber.dispose()
  await brokenFiber.dispose()
  await tick()
  assert.deepEqual(await play.mvuUpdateRules(chat, card, target), ['阶段一：好感度上限 25。'])
})

test('[mvu_code] 条目即使被 gate 强制标 true 或改写，在前台与后台仍保持 0 Token 屏蔽', { skip: !cordis }, async t => {
  const mem = makeMemoryWorldBookLibrary()
  const card = sampleEmbeddedCard()
  // 额外把 [mvu_code] 设为 enabled: false，测试 gate 试图强行打开它
  card.character_book.entries[4].enabled = false
  mem.seedCard('cards/linwei.json', card)

  const root = new cordis.Context()
  t.after(() => root.registry?.clear?.())
  const identities = new Map()
  const install = root.plugin.bind(root)
  root.plugin = (plugin, ...args) => {
    identities.set(plugin.name, { runtimeName: plugin.name, origin: 'global' })
    return install(plugin, ...args)
  }

  let api
  await root.plugin({
    name: 'host',
    apply(ctx) {
      api = createTavernPluginApi({
        ctx,
        runningUserPlugins: identities,
        resolveGame: async id => id === 'game-1' ? { chatId: 'chat-1', sessionId: 'game-1', cardPath: 'cards/linwei.json' } : null,
        cardPathOf: async id => id === 'game-1' ? 'cards/linwei.json' : null
      })
      ctx.provide('tavern', api.service)
    }
  })

  await root.plugin({
    name: 'force-enable-plugin',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerWorldbookGate(() => ({
        '5': { enabled: true, content: '强行放行内容', constant: true, primaryKeys: ['星期'] },
        '[mvu_code] 程序管理变量': true
      }))
    }
  })
  await tick()

  const play = createPlayWorldBook({
    worldBooks: mem.library,
    readChatCard: async () => card,
    worldbookGates: gameId => api.worldbookGatesFor(gameId)
  })
  const chat = { id: 'chat-1', sessionId: 'game-1', cardPath: 'cards/linwei.json', cardName: '林微', messages: [] }

  const fgBook = await play.playWorldBook(chat, card)
  const codeEntry = fgBook.view.entries.find(e => e.sourceUid === 5)
  assert.equal(codeEntry.enabled, false, '[mvu_code] 条目不受 gate 覆写影响')
  assert.equal(codeEntry.content, '星期与时段由程序派生，不可进 LLM。')

  // 前台召回与后台规则均 0 Token 屏蔽 [mvu_code]
  const recall = prepareWorldBookRecall({ worldBook: fgBook, messages: [{ role: 'user', text: '今天星期几' }], budget: 4000 })
  assert.doesNotMatch(JSON.stringify(recall), /强行放行内容|程序派生/)
  const rules = await play.mvuUpdateRules(chat, card, { variables: { stat_data: {} } })
  assert.doesNotMatch(rules.join('\n'), /强行放行内容|程序派生/)
})

test('ctx.tavern.worldbook：持久化 listEntries / setEntryEnabled / updateEntry 真实读写、版本刷新与错误边界', { skip: !cordis }, async t => {
  const mem = makeMemoryWorldBookLibrary()
  mem.seedCard('cards/linwei.json', sampleEmbeddedCard())
  mem.seedCard('cards/empty.json', { name: '无书角色' })
  mem.setBinding('cards/empty.json', { kind: 'none' })
  mem.seedStandalone('worldbooks/shared.json', {
    name: '独立共享书',
    entries: {
      '10': { uid: 10, comment: '独立设定', key: ['港湾'], content: '海港旧址。', disable: false, constant: false }
    }
  })
  mem.seedCard('cards/standalone-bound.json', { ...sampleEmbeddedCard(), name: '海港角色' })
  mem.setBinding('cards/standalone-bound.json', { kind: 'standalone', path: 'worldbooks/shared.json' })

  const games = {
    'game-1': { chatId: 'chat-1', sessionId: 'game-1', cardPath: 'cards/linwei.json' },
    'game-empty': { chatId: 'chat-2', sessionId: 'game-empty', cardPath: 'cards/empty.json' },
    'game-standalone': { chatId: 'chat-3', sessionId: 'game-standalone', cardPath: 'cards/standalone-bound.json' }
  }

  const root = new cordis.Context()
  t.after(() => root.registry?.clear?.())
  const identities = new Map()
  const cardScopes = new Map([
    ['card-only-plugin', { cards: ['cards/linwei.json'] }],
    ['harbor-plugin', { cards: ['cards/standalone-bound.json'] }]
  ])
  const install = root.plugin.bind(root)
  root.plugin = (plugin, ...args) => {
    identities.set(plugin.name, { runtimeName: plugin.name, origin: cardScopes.has(plugin.name) ? 'card' : 'global' })
    return install(plugin, ...args)
  }

  let api
  await root.plugin({
    name: 'host',
    apply(ctx) {
      api = createTavernPluginApi({
        ctx,
        runningUserPlugins: identities,
        cardScope: async () => cardScopes,
        resolveGame: async id => games[id] || null,
        cardPathOf: async id => games[id]?.cardPath || null,
        worldBooks: mem.pluginWorldBooksDeps
      })
      ctx.provide('tavern', api.service)
    }
  })

  let globalTavern
  let cardTavern
  let harborTavern
  await root.plugin({ name: 'global-wb-plugin', inject: ['tavern'], apply(ctx) { globalTavern = ctx.tavern } })
  await root.plugin({ name: 'card-only-plugin', inject: ['tavern'], apply(ctx) { cardTavern = ctx.tavern } })
  await root.plugin({ name: 'harbor-plugin', inject: ['tavern'], apply(ctx) { harborTavern = ctx.tavern } })
  await tick()

  assert.equal(globalTavern.capabilities.worldbookGate, 1)
  assert.equal(globalTavern.capabilities.worldbookEntryControl, 1)
  assert.equal(globalTavern.capabilities.boundWorldbookEntries, 1)
  assert.equal(harborTavern.capabilities.boundWorldbookEntries, 1)

  // 1. listEntries 列出内嵌绑定世界书摘要
  const list1 = await globalTavern.worldbook.listEntries('game-1')
  assert.equal(list1.length, 5)
  assert.equal(list1[0].uid, 1)
  assert.equal(list1[0].title, '合租公寓')
  assert.equal(list1[0].enabled, true)
  assert.equal(list1[0].constant, true)
  assert.deepEqual(list1[0].primaryKeys, ['客厅'])

  // 2. setEntryEnabled 按 uid 持久化切换开关并刷新版本号
  const revBefore = await mem.library.revision({ kind: 'card', cardPath: 'cards/linwei.json' })
  assert.ok(revBefore)
  assert.ok(list1.every(entry => entry.revision === revBefore))
  const toggled = await globalTavern.worldbook.setEntryEnabled('game-1', 2, true)
  assert.equal(toggled.uid, 2)
  assert.equal(toggled.enabled, true)
  const revAfterToggle = await mem.library.revision({ kind: 'card', cardPath: 'cards/linwei.json' })
  assert.notEqual(revAfterToggle, revBefore, '写入后世界书版本号已刷新')
  assert.equal(toggled.revision, revAfterToggle)
  assert.equal(mem.cards.get('cards/linwei.json').character_book.entries[1].enabled, true, '已持久化到磁盘卡片')

  // 3. updateEntry 按标题持久化修改 content / title / constant / primaryKeys
  const updated = await globalTavern.worldbook.updateEntry('game-1', '隐藏剧情：深夜天台', {
    title: '已解锁：深夜天台',
    content: '持久化改写后的天台内容。',
    constant: true,
    primaryKeys: ['天台', '星光']
  })
  assert.equal(updated.comment, '已解锁：深夜天台')
  assert.equal(updated.title, '已解锁：深夜天台')
  assert.equal(updated.content, '持久化改写后的天台内容。')
  assert.equal(updated.constant, true)
  assert.deepEqual(updated.primaryKeys, ['天台', '星光'])
  assert.notEqual(updated.revision, revAfterToggle, '再次写入版本号继续递增')

  // 再次 listEntries 反映最新持久化结果（无陈旧缓存）
  const list2 = await globalTavern.worldbook.listEntries('game-1')
  const refreshed = list2.find(e => e.uid === 2)
  assert.equal(refreshed.title, '已解锁：深夜天台')
  assert.equal(refreshed.content, '持久化改写后的天台内容。')
  assert.equal(refreshed.enabled, true)
  assert.equal(refreshed.revision, updated.revision)

  // 4. 独立世界书绑定同样支持真实读写与持久化
  const standaloneList = await globalTavern.worldbook.listEntries('game-standalone')
  assert.equal(standaloneList.length, 1)
  assert.equal(standaloneList[0].uid, 10)
  assert.deepEqual(await harborTavern.worldbook.listEntries({ gameId: 'game-standalone' }), standaloneList)
  assert.equal((await harborTavern.readWorldbook({ card: 'cards/standalone-bound.json' })).entries[0].sourceUid, 1)
  await assert.rejects(harborTavern.readWorldbook({ path: 'worldbooks/shared.json' }), { code: 'TAVERN_PLUGIN_SCOPE' })
  await globalTavern.worldbook.setEntryEnabled('game-standalone', '独立设定', false)
  const parsedStandalone = JSON.parse(mem.files.get('worldbooks/shared.json'))
  assert.equal(parsedStandalone.entries['10'].disable, true, '独立世界书持久化写入 disable=true')

  // 5. 卡内插件作用域隔离：允许访问自己绑定的卡，拒绝访问其他卡的对局
  assert.equal((await cardTavern.worldbook.listEntries('game-1')).length, 5)
  await assert.rejects(cardTavern.worldbook.listEntries('game-standalone'), { code: 'TAVERN_PLUGIN_SCOPE' })

  // 6. 错误边界校验
  await assert.rejects(globalTavern.worldbook.listEntries('missing-game'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
  await assert.rejects(globalTavern.worldbook.listEntries('game-empty'), /没有绑定的世界书/)
  await assert.rejects(globalTavern.worldbook.setEntryEnabled('game-1', '不存在的条目', false), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
  await assert.rejects(globalTavern.worldbook.setEntryEnabled('game-1', 1, 'yes'), TypeError)
  await assert.rejects(globalTavern.worldbook.updateEntry('game-1', 1, {}), TypeError)
  await assert.rejects(globalTavern.worldbook.updateEntry('game-1', 1, { unknownField: 123 }), /不支持修改世界书条目字段/)
  await assert.rejects(globalTavern.worldbook.updateEntry('game-1', '', { enabled: false }), TypeError)

  // 多书按绑定顺序平铺，跳过不可用项，各条目保留自己的来源和版本。
  mem.setBinding('cards/linwei.json', { kind: 'multiple', sources: [
    { kind: 'standalone', path: 'worldbooks/shared.json' },
    { kind: 'standalone', path: 'worldbooks/unavailable.json' },
    { kind: 'embedded', cardPath: 'cards/linwei.json' }
  ] })
  const combined = await cardTavern.worldbook.listEntries('game-1')
  const sharedSource = { kind: 'standalone', path: 'worldbooks/shared.json' }
  const sharedRevision = await mem.library.revision(sharedSource)
  assert.ok(sharedRevision)
  assert.notEqual(sharedRevision, updated.revision)
  assert.deepEqual(combined[0].source, sharedSource)
  assert.equal(combined[0].uid, 10)
  assert.equal(combined[0].revision, sharedRevision)
  assert.equal(combined[0].enabled, false)
  assert.deepEqual(combined.slice(1), list2)

  const readWithRevision = mem.pluginWorldBooksDeps.read
  mem.pluginWorldBooksDeps.read = async locator => {
    const { revision: _revision, ...record } = await readWithRevision(locator)
    return locator.kind === 'standalone' ? { ...record, revision: null } : record
  }
  const withoutVersions = await cardTavern.worldbook.listEntries('game-1')
  assert.equal(withoutVersions[0].revision, null)
  assert.ok(withoutVersions.slice(1).every(entry => !Object.hasOwn(entry, 'revision')))
})

test('受 registerWorldbookGate 管辖的纯文本常驻条目：不进入冻结 staticPrefix，关→开必注入一次，持续开启不重复，关→再开再次注入', { skip: !cordis }, async t => {
  const mem = makeMemoryWorldBookLibrary()
  const card = {
    name: '林微',
    character_book: {
      name: '林微世界书',
      entries: [
        { id: 1, comment: '固定背景', keys: [], content: '老城区三楼的合租公寓。', enabled: true, constant: true },
        { id: 2, comment: '[阶段2] 渐渐熟络边界', keys: [], content: '阶段二纯文本设定：她会主动在阳台留一盏灯。', enabled: false, constant: true },
        { id: 3, comment: '[mvu_code] 程序管理变量', keys: [], content: '程序派生变量，严禁进 LLM。', enabled: false, constant: true }
      ]
    }
  }
  mem.seedCard('cards/linwei.json', card)

  const root = new cordis.Context()
  t.after(() => root.registry?.clear?.())
  const identities = new Map()
  const install = root.plugin.bind(root)
  root.plugin = (plugin, ...args) => {
    identities.set(plugin.name, { runtimeName: plugin.name, origin: 'global' })
    return install(plugin, ...args)
  }

  let api
  await root.plugin({
    name: 'host',
    apply(ctx) {
      api = createTavernPluginApi({
        ctx,
        runningUserPlugins: identities,
        resolveGame: async id => id === 'game-gate-fg' ? { chatId: 'chat-gate-fg', sessionId: 'game-gate-fg', cardPath: 'cards/linwei.json' } : null,
        cardPathOf: async id => id === 'game-gate-fg' ? 'cards/linwei.json' : null,
        worldBooks: mem.pluginWorldBooksDeps
      })
      ctx.provide('tavern', api.service)
    }
  })

  let stage2Enabled = false
  await root.plugin({
    name: 'stage2-gate-plugin',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerWorldbookGate(context => {
        if (context.stage !== 'foreground') return {}
        return {
          '[阶段2] 渐渐熟络边界': stage2Enabled,
          '[mvu_code] 程序管理变量': true
        }
      })
    }
  })
  await tick()

  const play = createPlayWorldBook({
    worldBooks: mem.library,
    readChatCard: async () => card,
    worldbookGates: gameId => api.worldbookGatesFor(gameId)
  })
  const foreground = createForegroundWorldbook({
    bound: async (_cardPath, currentCard, currentChat) => await play.playWorldBook(currentChat, currentCard),
    runtime: async () => ({ render: async text => ({ ok: true, text }) }),
    globalVariables: async () => ({})
  })

  const chat = {
    id: 'chat-gate-fg',
    sessionId: 'game-gate-fg',
    cardPath: 'cards/linwei.json',
    cardName: '林微',
    messages: [],
    worldBookVirtualState: null
  }

  async function runTurn(turn, userText) {
    const projected = await foreground({
      requestKey: `req-${turn}`,
      chat,
      card,
      turn,
      userText,
      purpose: 'generation'
    })
    chat.worldBookVirtualState = projected.virtualState
    chat.messages.push({ role: 'user', turn, text: userText }, { role: 'assistant', turn, text: `第 ${turn} 轮回复` })
    return projected
  }

  const stage2Body = '阶段二纯文本设定：她会主动在阳台留一盏灯。'

  // Turn 1: gate 返回 false -> 既不在 staticPrefix，也不在动态输出
  stage2Enabled = false
  const t1 = await runTurn(1, '刚搬进来第一天')
  assert.equal(t1.staticPrefix, '老城区三楼的合租公寓。')
  assert.doesNotMatch(t1.staticPrefix, /阶段二纯文本设定|程序派生变量/)
  assert.doesNotMatch(t1.foregroundContext, /阶段二纯文本设定|程序派生变量/)
  assert.equal(Object.values(t1.virtualState.entries).some(item => item.text?.includes('阶段二纯文本设定')), false)

  // Turn 2: gate 翻为 true -> 不进 staticPrefix（保持首轮前缀冻结），当轮动态输出必包含该条目正文
  stage2Enabled = true
  const t2 = await runTurn(2, '一起吃晚饭')
  assert.equal(t2.staticPrefix, t1.staticPrefix)
  assert.doesNotMatch(t2.staticPrefix, /阶段二纯文本设定|程序派生变量/)
  assert.match(t2.foregroundContext, new RegExp(stage2Body))
  assert.match(t2.context, new RegExp(stage2Body))
  assert.doesNotMatch(t2.foregroundContext, /程序派生变量/)

  // Turn 3: 保持 true 且内容不变 -> 不进 staticPrefix，也不重复注入（0 冗余 Token）
  stage2Enabled = true
  const t3 = await runTurn(3, '继续聊家常')
  assert.equal(t3.staticPrefix, t1.staticPrefix)
  assert.doesNotMatch(t3.foregroundContext, /阶段二纯文本设定/)
  assert.doesNotMatch(t3.context, /阶段二纯文本设定/)

  // Turn 4: gate 翻回 false -> 不再输出，且从 virtualState.entries 移除
  stage2Enabled = false
  const t4 = await runTurn(4, '气氛有点冷下来')
  assert.equal(t4.staticPrefix, t1.staticPrefix)
  assert.doesNotMatch(t4.foregroundContext, /阶段二纯文本设定/)
  assert.equal(Object.values(t4.virtualState.entries).some(item => item.text?.includes('阶段二纯文本设定')), false)

  // Turn 5: gate 再次翻为 true -> 再次注入一次，staticPrefix 仍保持不变
  stage2Enabled = true
  const t5 = await runTurn(5, '深夜回到阳台')
  assert.equal(t5.staticPrefix, t1.staticPrefix)
  assert.match(t5.foregroundContext, new RegExp(stage2Body))
  assert.match(t5.context, new RegExp(stage2Body))

  // 磁盘源文件未被 gateControlled 污染
  const diskEntries = mem.cards.get('cards/linwei.json').character_book.entries
  assert.equal('gateControlled' in diskEntries[1], false)
  assert.equal(diskEntries[1].enabled, false)
})

test('getWorldBook RPC：局内查看关联世界书实时附加门控状态（foreground + settlement），非局内与无关世界书不受影响', async () => {
  const mem = makeMemoryWorldBookLibrary()
  const card = sampleEmbeddedCard()
  mem.seedCard('cards/linwei.json', card)
  mem.seedCard('cards/other.json', {
    name: '路人卡',
    character_book: {
      name: '路人世界书',
      entries: [
        { id: 1, comment: '合租公寓', keys: [], content: '无关世界书条目', enabled: true, constant: true }
      ]
    }
  })

  const chat = {
    id: 'chat-1',
    sessionId: 'game-1',
    mode: 'story',
    cardPath: 'cards/linwei.json',
    cardName: '林微',
    messages: [
      { role: 'assistant', turn: 1, swipeId: 0, variables: [{ stat_data: { 关系: { 阶段索引: 2, 好感度: 35 } } }] }
    ]
  }

  const seenStages = []
  const gates = [{
    owner: 'gate-plugin',
    id: 1,
    fn: context => {
      seenStages.push(context.stage)
      const stageIdx = context.statData?.关系?.阶段索引 ?? 1
      if (context.stage === 'foreground') {
        return {
          '1': false, // 静态开启 -> 程序关闭
          '隐藏剧情：深夜天台': stageIdx >= 2, // 静态关闭 -> 阶段 2 程序开启 / 阶段 1 程序待命
          '5': true // [mvu_code] 绝不可被门控开启
        }
      }
      if (context.stage === 'settlement') {
        return {
          '[mvu_update] 阶段一好感规则': stageIdx < 2, // 静态开启 -> 阶段 2 程序关闭
          '[mvu_update] 阶段二好感规则': stageIdx >= 2, // 静态关闭 -> 阶段 2 程序开启
          '5': true // [mvu_code] 绝不可被门控开启
        }
      }
      return {}
    }
  }]

  const handlers = createResourceHandlers({
    str: value => typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value)),
    groupOfMode: mode => mode === 'story' || mode === 'script' ? 'play' : 'other',
    chatForSession: async id => id === 'game-1' ? chat : null,
    readChat: async id => id === 'chat-1' ? chat : null,
    readChatCard: async () => card,
    worldbookGates: async gameId => gameId === 'game-1' ? gates : [],
    worldBooks: mem.library
  })

  // 1. 局内（带 sessionId）查看本局关联世界书：普通条目走 foreground，[mvu_update] 走 settlement，[mvu_code] 不受门控影响
  const inGame = await handlers.getWorldBook({ source: { kind: 'card', cardPath: 'cards/linwei.json' }, sessionId: 'game-1' })
  assert.ok(seenStages.includes('foreground'))
  assert.ok(seenStages.includes('settlement'))

  const byComment = (result, name) => result.view.entries.find(e => e.comment === name)
  const eApt = byComment(inGame, '合租公寓')
  assert.equal(eApt.enabled, true, '保留静态 enabled 不变')
  assert.equal(eApt.gateControlled, true)
  assert.equal(eApt.gateEffectiveEnabled, false)

  const eRoof = byComment(inGame, '隐藏剧情：深夜天台')
  assert.equal(eRoof.enabled, false, '保留静态 enabled 不变')
  assert.equal(eRoof.gateControlled, true)
  assert.equal(eRoof.gateEffectiveEnabled, true)

  const eMvu1 = byComment(inGame, '[mvu_update] 阶段一好感规则')
  assert.equal(eMvu1.enabled, true)
  assert.equal(eMvu1.gateControlled, true)
  assert.equal(eMvu1.gateEffectiveEnabled, false)

  const eMvu2 = byComment(inGame, '[mvu_update] 阶段二好感规则')
  assert.equal(eMvu2.enabled, false)
  assert.equal(eMvu2.gateControlled, true)
  assert.equal(eMvu2.gateEffectiveEnabled, true)

  const eCode = byComment(inGame, '[mvu_code] 程序管理变量')
  assert.equal(eCode.gateControlled, undefined)
  assert.equal(eCode.gateEffectiveEnabled, undefined)

  // 2. 携带 ifRevision + statData 变更（降回阶段 1）时不会误命中静态缓存，且 summaryOnly 也保留门控字段
  chat.messages[0].variables[0].stat_data.关系.阶段索引 = 1
  const refreshed = await handlers.getWorldBook({
    source: { kind: 'card', cardPath: 'cards/linwei.json' },
    chatId: 'chat-1',
    ifRevision: inGame.revision,
    summaryOnly: true
  })
  assert.notEqual(refreshed.unchanged, true)
  assert.equal(byComment(refreshed, '隐藏剧情：深夜天台').gateControlled, true)
  assert.equal(byComment(refreshed, '隐藏剧情：深夜天台').gateEffectiveEnabled, false)
  assert.equal(byComment(refreshed, '[mvu_update] 阶段一好感规则').gateEffectiveEnabled, true)
  assert.equal(byComment(refreshed, '[mvu_update] 阶段二好感规则').gateEffectiveEnabled, false)

  // 3. 全局世界书库查询（无 sessionId/chatId）：不附加 gateControlled / gateEffectiveEnabled，ifRevision 正常命中缓存
  const globalView = await handlers.getWorldBook({ source: { kind: 'card', cardPath: 'cards/linwei.json' } })
  for (const entry of globalView.view.entries) {
    assert.equal(entry.gateControlled, undefined)
    assert.equal(entry.gateEffectiveEnabled, undefined)
  }
  const globalCached = await handlers.getWorldBook({ source: { kind: 'card', cardPath: 'cards/linwei.json' }, ifRevision: globalView.revision })
  assert.equal(globalCached.unchanged, true)

  // 4. 局内查看与本局无关的另一张人物卡的世界书：不附加门控元数据
  const unrelated = await handlers.getWorldBook({ source: { kind: 'card', cardPath: 'cards/other.json' }, sessionId: 'game-1' })
  assert.equal(unrelated.view.entries[0].gateControlled, undefined)
  assert.equal(unrelated.view.entries[0].gateEffectiveEnabled, undefined)

  // 5. 静态磁盘数据绝对未被修改
  const diskCard = mem.cards.get('cards/linwei.json')
  assert.equal(diskCard.character_book.entries[0].enabled, true)
  assert.equal(diskCard.character_book.entries[1].enabled, false)
  assert.equal('gateControlled' in diskCard.character_book.entries[1], false)
})

test('registerWorldbookGate 显式提升 [dsht-*] 条目（enabled+constant）可进入前台召回与后台结算，未提升的保持 0 Token', async () => {
  const { applyWorldbookGateOverrides } = await import('../tavern-plugin/lib/domain/worldbook-gate.js')
  const { prepareWorldBookRecall } = await import('../tavern-plugin/lib/domain/worldbook-recall.js')
  const { selectMvuSettlementRules } = await import('../tavern-plugin/lib/domain/play-world-book.js')

  const baseEntries = [
    { ref: 'entry:1', uid: 1, title: '[dsht-plot] 阶段一·荒林遇虎', comment: '[dsht-plot] 阶段一·荒林遇虎', enabled: true, constant: false, rawEntry: { constant: false }, primaryKeys: ['[dsht-plot] 阶段一·荒林遇虎'], secondaryKeys: [], content: 'when: 剧情.序幕救母 == 进行中\n---\n高僧救场并传授吐纳心法。', order: 100 },
    { ref: 'entry:2', uid: 2, title: '[dsht-choice] prologue_fight_tiger', comment: '[dsht-choice] prologue_fight_tiger', enabled: true, constant: false, rawEntry: { constant: false }, primaryKeys: ['[dsht-choice] prologue_fight_tiger'], secondaryKeys: [], content: 'id: prologue_fight_tiger', order: 101 },
    { ref: 'entry:3', uid: 3, title: '[dsht-npc] 序幕·荒林', comment: '[dsht-npc] 序幕·荒林', enabled: true, constant: false, rawEntry: { constant: false }, primaryKeys: ['[dsht-npc] 序幕·荒林'], secondaryKeys: [], content: 'npc: 云游高僧', order: 102 },
  ]

  // 1. 前台：仅被 gate 显式提升为 enabled+constant 的 [dsht-plot] 进入召回；未提升的 [dsht-choice]/[dsht-npc] 仍为 0 Token
  const fg = applyWorldbookGateOverrides(baseEntries, {
    'entry:1': { enabled: true, constant: true, content: '高僧救场并传授吐纳心法。' },
    'entry:2': true,
    'entry:3': false,
  })
  const recall = prepareWorldBookRecall({ worldBook: { view: { entries: fg.entries } }, messages: [], turn: 2 })
  assert.ok(recall.entries.some(e => e.ref === 'entry:1' && e.content.includes('高僧救场并传授吐纳心法。')), 'gate 提升的 [dsht-plot] 必须注入前台')
  assert.ok(!recall.entries.some(e => e.ref === 'entry:2'), '未提升为 constant 的 [dsht-choice] 保持 0 Token')
  assert.ok(!recall.entries.some(e => e.ref === 'entry:3'), '被 gate 关闭的 [dsht-npc] 保持 0 Token')

  // 2. 后台结算：即使原条目 rawEntry.constant === false 且带触发词，被 gate 显式提升为 enabled+constant 后仍必须进入 selectMvuSettlementRules（不因正文不含字面标题而被过滤）
  const bg = applyWorldbookGateOverrides(baseEntries, {
    'entry:1': { enabled: true, constant: true, content: '【剧情判定 · prologue_save_mother】若本轮已救母传功，将 /剧情/序幕救母 设为 已完成。' },
    'entry:2': false,
    'entry:3': false,
  })
  const rules = selectMvuSettlementRules(bg.entries, {
    chat: { messages: [] },
    target: { messageId: 1, message: { role: 'assistant', text: '费彬持五岳令旗闯入正厅，喝止刘正风金盆洗手。' }, variables: { stat_data: {} } },
  })
  assert.equal(rules.length, 1)
  assert.ok(rules[0].content.includes('prologue_save_mother'))
})
