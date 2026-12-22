import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { worldbookPlacement } from '../tavern-plugin/lib/domain/worldbook-placement.js'
import { constantWorldBookContext, prepareWorldBookRecall } from '../tavern-plugin/lib/domain/worldbook-recall.js'
import { activateWorldBook } from '../tavern-plugin/lib/domain/worldbook-activation.js'
import { classifyWorldbookEntry } from '../tavern-plugin/lib/domain/worldbook-entry-classification.js'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { projectVirtualWorldbookPrefix } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import { mergeWorldBooks } from '../tavern-plugin/lib/domain/worldbook-merge.js'
import { createWorldbookFiles } from '../tavern-plugin/lib/domain/worldbook-files.js'
import {
  exportCharacterBook,
  exportSillyTavernWorldBook,
  inspectWorldBookDocument,
  updateWorldBookDocument
} from '../tavern-plugin/lib/domain/worldbook-resource.js'
import { extractDormantWorldbookHooks } from '../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js'

function channels(entries) {
  const { foregroundRefs, prefixRefs } = worldbookPlacement(entries, [])
  return { foreground: [...foregroundRefs].sort(), prefix: [...prefixRefs].sort() }
}

function stableRefs(entries) {
  return constantWorldBookContext({ worldBook: { view: { entries } } }).refs.slice().sort()
}

function select(entries, options = {}) {
  return activateWorldBook({
    worldBook: { view: { raw: {}, entries } },
    entries,
    chat: { messages: [] },
    turn: 1,
    userText: '继续',
    isCoolingDown: () => false,
    ...options
  })
}

function bookDocument(rootExtensions, entries) {
  return {
    name: '测试书',
    extensions: rootExtensions,
    entries: Object.fromEntries(entries.map(function (value, index) {
      return [String(index), {
        uid: index,
        key: value.keys || [],
        keysecondary: [],
        comment: value.comment || '条目' + index,
        content: value.content,
        disable: false,
        constant: value.constant === true,
        selective: true,
        order: value.order ?? 100,
        position: 0,
        extensions: value.extensions || {}
      }]
    }))
  }
}

test('仅常驻条目生效 prefix / tail，非常驻条目忽略旧 tavern_channel 并按触发词注入尾部', () => {
  const entries = [
    { ref: 'auto-const', comment: '自动常驻', content: '世界底色', constant: true, enabled: true, channel: 'auto', primaryKeys: [] },
    { ref: 'auto-kw', comment: '自动触发', content: '钟楼规则', constant: false, enabled: true, channel: 'auto', primaryKeys: ['钟楼'] },
    { ref: 'pin-prefix', comment: '非常驻标前缀', content: '帝国年表', constant: false, enabled: true, channel: 'prefix', primaryKeys: ['年表'] },
    { ref: 'kw-tail', comment: '非常驻标尾部', content: '街市传闻', constant: false, enabled: true, channel: 'tail', primaryKeys: ['街市'] },
    { ref: 'pin-tail', comment: '常驻标尾部', content: '当前天候', constant: true, enabled: true, channel: 'tail', primaryKeys: ['天气'] }
  ]

  // 放置：只有常驻且非 tail 进注入头部；非常驻条目和常驻 tail 均进注入尾部。
  assert.deepEqual(channels(entries), {
    foreground: ['auto-kw', 'kw-tail', 'pin-prefix', 'pin-tail'],
    prefix: ['auto-const']
  })
  assert.deepEqual(stableRefs(entries), ['auto-const'])

  // 激活：未提关键词时，只有常驻条目激活；非常驻条目无论旧 channel 是什么都不跳过关键词。
  const base = select(entries)
  assert.deepEqual(base.entries.map(item => item.ref).sort(), ['auto-const', 'pin-tail'])
  assert.equal(base.diagnostics.find(item => item.ref === 'auto-const').tokenCost, 0)
  assert.ok(base.diagnostics.find(item => item.ref === 'pin-tail').tokenCost > 0)

  // 冷却和语义筛选对常驻 tail 不生效，对非常驻条目正常生效。
  const cooled = select(entries, {
    userText: '钟楼 年表 街市',
    isCoolingDown: () => 'read',
    allowedRefs: new Set(['auto-kw', 'pin-prefix', 'kw-tail'])
  })
  assert.deepEqual(cooled.entries.map(item => item.ref).sort(), ['auto-const', 'pin-tail'])

  // prepareWorldBookRecall：命中关键词的非常驻条目和常驻 tail 进入尾部。
  const recalled = prepareWorldBookRecall({
    worldBook: { view: { raw: {}, entries } },
    chat: { messages: [] },
    turn: 1,
    userText: '钟楼 年表 街市'
  })
  assert.deepEqual(recalled.refs.sort(), ['auto-kw', 'kw-tail', 'pin-prefix', 'pin-tail'])
})

test('含变量、模板或随机的常驻条目即使标了 prefix 也不进注入头部，跨条目标签边界不把 tail 算成常驻静态', () => {
  const entries = [
    { ref: 'ejs', content: '<%= "动态" %>', constant: true, enabled: true, channel: 'prefix' },
    { ref: 'rnd', content: '{{random::晴::雨}}', constant: true, enabled: true, channel: 'prefix' },
    { ref: 'last', content: '{{lastMessage}}', constant: true, enabled: true, channel: 'prefix' },
    { ref: 'macro', content: '金币 {{get_message_variable::stat_data.coins}}', constant: true, enabled: true, channel: 'prefix' },
    { ref: 'open', content: '<状态>', constant: true, enabled: true, channel: 'tail', order: 10, position: 0 },
    { ref: 'inner', content: '生命 100', constant: true, enabled: true, channel: 'tail', order: 20, position: 0 },
    { ref: 'close', content: '</状态>', constant: true, enabled: true, channel: 'tail', order: 30, position: 0 }
  ]

  assert.deepEqual(channels(entries), {
    foreground: ['close', 'ejs', 'inner', 'last', 'macro', 'open', 'rnd'],
    prefix: []
  })
  assert.deepEqual(stableRefs(entries), [])
  assert.equal(classifyWorldbookEntry(entries[0]).kind, 'dynamic-constant')
  assert.equal(classifyWorldbookEntry(entries[3]).kind, 'dynamic-constant')
})

test('整本全局注入位置与单条覆盖、清除与 ST/角色卡往返导出', () => {
  const document = bookDocument({ tavern_channel: 'tail' }, [
    { content: '甲设定', constant: true },
    { content: '乙设定', constant: true, extensions: { tavern_channel: 'prefix' } },
    { content: '丙设定', constant: true, extensions: { tavern_channel: 'auto' } }
  ])
  const view = inspectWorldBookDocument(document)
  assert.equal(view.channel, 'tail')
  assert.equal(view.entries[0].channel, 'tail')
  assert.equal(view.entries[0].channelInherited, true)
  assert.equal(view.entries[1].channel, 'prefix')
  assert.equal(view.entries[1].channelInherited, false)
  // 旧版 auto 视为跟随当前世界书全局设置。
  assert.equal(view.entries[2].channel, 'tail')
  assert.equal(view.entries[2].channelInherited, true)

  // 手写世界书根级 bare channel 也能识别。
  const bare = inspectWorldBookDocument({ channel: 'tail', entries: { 0: { uid: 0, content: '手写', constant: true } } })
  assert.equal(bare.channel, 'tail')
  assert.equal(bare.entries[0].channel, 'tail')
  assert.equal(bare.entries[0].channelInherited, true)

  // 清除第 1 条覆盖 -> 删除 tavern_channel，恢复跟随整本 tail；
  // 显式将第 0 条设为 prefix -> 写入 tavern_channel: 'prefix' 保留条目覆盖；
  // 新增条目未传 channel -> 自动跟随整本 tail。
  const step1 = updateWorldBookDocument(document, {
    operations: [
      { op: 'update', ref: 'entry:1', patch: { channel: null } },
      { op: 'update', ref: 'entry:0', patch: { channel: 'prefix' } },
      { op: 'add', entry: { comment: '新增', content: '新设定', constant: true } }
    ]
  })
  assert.equal(Object.hasOwn(step1.document.entries['1'].extensions, 'tavern_channel'), false)
  assert.equal(step1.view.entries[1].channel, 'tail')
  assert.equal(step1.view.entries[1].channelInherited, true)
  assert.equal(step1.document.entries['0'].extensions.tavern_channel, 'prefix')
  assert.equal(step1.view.entries[0].channel, 'prefix')
  assert.equal(step1.view.entries[0].channelInherited, false)
  assert.equal(step1.view.entries[3].channel, 'tail')
  assert.equal(step1.view.entries[3].channelInherited, true)

  // 转成 character_book 再切回 prefix，不应从 originalData 幽灵复活 tavern_channel。
  const embedded = exportCharacterBook(step1.document)
  assert.equal(embedded.extensions.tavern_channel, 'tail')
  assert.equal(embedded.entries[0].extensions.tavern_channel, 'prefix')
  assert.equal(Object.hasOwn(embedded.entries[1].extensions, 'tavern_channel'), false)

  const roundtrip = exportSillyTavernWorldBook({ character_book: embedded })
  const clearedBook = updateWorldBookDocument(roundtrip, {
    channel: 'prefix',
    operations: [{ op: 'update', ref: 'entry:0', patch: { channel: null } }]
  })
  assert.equal(Object.hasOwn(clearedBook.document.extensions, 'tavern_channel'), false)
  assert.equal(Object.hasOwn(clearedBook.document.entries['0'].extensions, 'tavern_channel'), false)
  const embeddedAfterClear = exportCharacterBook(clearedBook.document)
  assert.equal(Object.hasOwn(embeddedAfterClear.extensions, 'tavern_channel'), false)
  assert.equal(Object.hasOwn(embeddedAfterClear.entries[0].extensions, 'tavern_channel'), false)
})

test('前台 native-skills 运行时正确处理常驻 prefix/tail 与非常驻条目（忽略旧 channel）', async () => {
  const entries = [
    { ref: 'const-prefix', comment: '常驻头部', title: '常驻头部', content: '前置秘密', constant: true, enabled: true, channel: 'prefix', order: 10 },
    { ref: 'const-tail', comment: '常驻尾部', title: '常驻尾部', content: '当前战局规则', constant: true, enabled: true, channel: 'tail', order: 20 },
    { ref: 'kw-prefix', comment: '非常驻标前缀', title: '非常驻标前缀', content: '秘门传闻', constant: false, enabled: true, channel: 'prefix', primaryKeys: ['秘门'], order: 25 },
    { ref: 'kw-tail', comment: '非常驻标尾部', title: '非常驻标尾部', content: '每日天气晴朗', constant: false, enabled: true, channel: 'tail', primaryKeys: ['天气'], order: 30 },
    { ref: 'dyn-const-tail', comment: '常驻动态', title: '常驻动态', content: '状态：{{get_message_variable::stat_data.hp}}', constant: true, enabled: true, channel: 'prefix', order: 40 },
    { ref: 'skill-auto', comment: '普通线索', title: '普通线索', content: '酒馆传闻', constant: false, enabled: true, channel: 'auto', primaryKeys: ['酒馆'], order: 50 }
  ]
  const worldBook = { view: { displayName: '测试书', raw: { token_budget: 8192 }, entries } }
  const project = createForegroundWorldbook({
    bound: async () => worldBook,
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    globalVariables: async () => ({})
  })
  const chat = {
    sessionId: 'channel-runtime',
    cardPath: 'cards/test.json',
    worldbookStrategy: 'native-skills',
    messages: [{ role: 'assistant', variables: [{ stat_data: { hp: 85 } }] }]
  }

  const first = await project({ chat, card: { name: '主角' }, requestKey: 'r1', userText: '打听酒馆' })
  assert.equal(first.staticPrefix, '前置秘密')
  assert.equal(first.prefixContext, '前置秘密')
  assert.doesNotMatch(first.staticPrefix, /当前战局规则|秘门传闻/)
  assert.match(first.context, /当前战局规则/)
  assert.doesNotMatch(first.context, /每日天气晴朗/)
  assert.doesNotMatch(first.context, /秘门传闻/)
  assert.match(first.context, /状态：85/)
  assert.equal(first.foregroundContext, first.context)
  assert.match(first.context, /普通线索[\s\S]*酒馆传闻/)
  assert.doesNotMatch(first.titleHints, /普通线索/)
  // static-tail 不写入 virtualState.entries，动态常驻写入 virtualState.entries。
  assert.equal(first.virtualState.entries['const-tail'], undefined)
  assert.equal(first.virtualState.entries['dyn-const-tail'].text, '状态：85')

  chat.worldBookVirtualState = first.virtualState
  const restored = projectVirtualWorldbookPrefix(worldBook, chat, { restore: false })
  assert.equal(restored.staticPrefix, '前置秘密')

  // 第二轮命中天气时，非常驻条目才进入尾部上下文；常驻 tail 每轮都在。
  const second = await project({ chat, card: { name: '主角' }, requestKey: 'r2', userText: '看看天气' })
  assert.equal(second.staticPrefix, '前置秘密')
  assert.match(second.context, /当前战局规则/)
  assert.match(second.context, /每日天气晴朗/)
})

test('文件投影将常驻 prefix 归入常驻资料、常驻 tail 与非常驻归入静态资料', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-wb-files-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const files = createWorldbookFiles({
    directory: dir,
    load: async () => ({
      authorizedSessionId: 's1',
      chat: { sessionId: 's1', cardPath: 'cards/hero.json' },
      worldBook: {
        view: {
          displayName: '书',
          entries: [
            { ref: 'p', title: '常驻头部条目', content: 'P', constant: true, enabled: true, channel: 'prefix' },
            { ref: 'kwp', title: '非常驻旧前缀条目', content: 'K', constant: false, enabled: true, channel: 'prefix' },
            { ref: 't', title: '常驻尾部条目', content: 'T', constant: true, enabled: true, channel: 'tail' }
          ]
        }
      }
    })
  })
  const listed = await files.listFiles({}, { scope: { session: { id: 's1' } } })
  const byTitle = Object.fromEntries(listed.files.map(item => [item.title, item.category]))
  assert.equal(byTitle['常驻头部条目'], '常驻资料')
  assert.equal(byTitle['非常驻旧前缀条目'], '静态资料')
  assert.equal(byTitle['常驻尾部条目'], '静态资料')
})

test('多书合并把各本书全局注入位置下沉到条目并清除合并根键，互不串书', () => {
  const bookA = {
    source: { kind: 'standalone', path: 'a.json' },
    document: bookDocument({ tavern_channel: 'prefix' }, [{ content: '书A设定', constant: true }])
  }
  const bookB = {
    source: { kind: 'standalone', path: 'b.json' },
    document: bookDocument({ tavern_channel: 'tail' }, [
      { content: '书B跟随', constant: true },
      { content: '书B显式头部', constant: true, extensions: { tavern_channel: 'prefix' } },
      { content: '书B旧自动跟随', constant: true, extensions: { tavern_channel: 'auto' } }
    ])
  }
  const merged = mergeWorldBooks([bookA, bookB])
  assert.equal(Object.hasOwn(merged.document.extensions || {}, 'tavern_channel'), false)
  // 原输入文档未被就地改动。
  assert.equal(Object.hasOwn(bookA.document.entries['0'].extensions, 'tavern_channel'), false)
  assert.equal(bookA.document.extensions.tavern_channel, 'prefix')

  const view = inspectWorldBookDocument(merged.document)
  assert.equal(view.channel, 'prefix')
  const byContent = Object.fromEntries(view.entries.map(entry => [entry.content, entry.channel]))
  assert.deepEqual(byContent, {
    '书A设定': 'prefix',
    '书B跟随': 'tail',
    '书B显式头部': 'prefix',
    '书B旧自动跟随': 'tail'
  })
})

test('剧情罗盘提取休眠世界书暗线时仅跳过常驻条目，不跳过带旧 channel 的非常驻条目', () => {
  const hooks = extractDormantWorldbookHooks([
    { comment: '常驻设定', content: '已经写进注入头部的长文本设定内容。', enabled: true, constant: true, channel: 'prefix' },
    { comment: '非常驻旧前缀', content: '尚未触发的古老钟楼传闻，可供后续剧情展开。', enabled: true, constant: false, channel: 'prefix', primaryKeys: ['钟楼'] },
    { comment: '非常驻旧尾部', content: '尚未触发的港口暗线信息，可供后续剧情展开。', enabled: true, constant: false, channel: 'tail', primaryKeys: ['港口'] }
  ])
  assert.deepEqual(hooks.map(item => item.title), ['非常驻旧前缀', '非常驻旧尾部'])
})

test('未经游玩投影的原书：开局常驻、导入召回、前缀与文件均不能直接取出受管行', async t => {
  const extensions = { dsh_read_gate: 'policy' }
  const worldBook = { view: inspectWorldBookDocument(bookDocument({}, [
    { content: 'PUBLIC', constant: true },
    { content: 'PRIVATE_PREFIX', constant: true, extensions },
    { content: 'PRIVATE_KEY', keys: ['test'], extensions }
  ])) }
  const chat = { sessionId: 'session', messages: [] }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'book-raw-'))
  const files = createWorldbookFiles({ directory, load: async () => ({ chat, worldBook }) })
  t.after(async () => { files.stop(); await fs.rm(directory, { recursive: true, force: true }) })
  const query = await files.readByKeyword({ keyword: 'PRIVATE_PREFIX' }, { scope: { session: { id: chat.sessionId } } })
  const prefix = constantWorldBookContext({ worldBook }).context
  const projected = projectVirtualWorldbookPrefix(worldBook, chat).prefixContext
  const recalled = prepareWorldBookRecall({ worldBook, chat, userText: 'test', turn: 1 }).context
  assert.deepEqual([prefix, projected, recalled, query.status], ['PUBLIC', 'PUBLIC', '', 'not_found'])
})
