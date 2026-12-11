import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { createPluginTurnReader } from '../tavern-plugin/lib/domain/plugin-turns.js'
import { createScriptLibrary } from '../tavern-plugin/lib/domain/script-library.js'
import { createScriptReader } from '../tavern-plugin/lib/domain/script-reader.js'
import { createStyleReferenceRecall } from '../tavern-plugin/lib/domain/style-reference-recall.js'
import { projectPureWritingRequest } from '../tavern-plugin/lib/domain/pure-writing-request.js'
import { projectPriorWritingReferences, projectWithoutStyleReference } from '../tavern-plugin/lib/domain/style-reference-request.js'

test('文风参考绑定支持自动迁移旧插件数据、重命名同步、删除清理和优先级选段', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-style-reference-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const fileResources = createFileResourceStore({ dataRoot })
  const cardA = await fileResources.importCard({ name: 'a.json' }, { name: '甲' })
  const cardB = await fileResources.importCard({ name: 'b.json' }, { name: '乙' })
  const rainChunks = Array.from({ length: 20 }, (_, i) => i === 18
    ? '雨水从长街尽头的挑檐滴落。\n\n　　“雨停了么？”'
    : '城里晨雾低低地浮着。' + '雾'.repeat(490))
  const globalNovel = await fileResources.importText('source', { name: '夜雨.txt', text: rainChunks.join('\n\n') })
  const cardNovel = await fileResources.importText('source', { name: '旧城.txt', text: '城墙把斜阳截成两半。' })

  // 1. 自动兼容迁移旧 dsh-tavern-style-recall 插件数据（并关闭旧 mode: 'background' 自行联想模式）
  await mkdir(join(dataRoot, 'plugin-data'), { recursive: true })
  await writeFile(join(dataRoot, 'plugin-data', 'dsh-tavern-style-recall.json'), JSON.stringify({
    settings: { source: globalNovel, enabled: true, mode: 'background', guidance: '旧文风偏好' },
    cardSources: { [cardA]: cardNovel, [cardB]: null }
  }))
  assert.deepEqual(await fileResources.styleReferenceBindings(), {
    global: { source: globalNovel, enabled: false },
    cards: { [cardA]: cardNovel }
  })
  assert.equal(await fileResources.styleReferenceForCard(cardA), cardNovel)
  assert.equal(await fileResources.styleReferenceForCard(cardB), '')

  // 2. 重命名小说与人物卡时自动同步文风参考绑定
  const renamedGlobal = await fileResources.rename(globalNovel, '春雨.txt')
  assert.equal((await fileResources.styleReferenceBindings()).global.source, renamedGlobal.path)
  const renamedCardA = await fileResources.rename(cardA, '甲改.json')
  assert.equal(await fileResources.styleReferenceForCard(renamedCardA.path), cardNovel)

  // 3. 验证全局默认、人物卡专属、人物卡关闭三种优先级与 BM25 选段
  const readScript = createScriptReader({ resources: fileResources, version: async path => (await fileResources.metadata(path)).updatedAt })
  const scriptLibrary = createScriptLibrary({ fileResources, readScript })
  const gameCards = { g1: renamedCardA.path, g2: cardB, g3: null }
  const recall = createStyleReferenceRecall({
    readBindings: () => fileResources.styleReferenceBindings(),
    cardPathOf: async gameId => gameCards[gameId] || null,
    readHistory: async (_gameId, from, to) => {
      assert.deepEqual([from, to], [1, 2])
      return [{ input: '走进长街', text: '他们在长街避雨。' }]
    },
    searchSource: args => scriptLibrary.searchSource(args)
  })

  await fileResources.setGlobalStyleReference({ source: renamedGlobal.path, enabled: true })
  const cardASection = await recall.resolveTurnSection({ gameId: 'g1', turn: 8, storyTurn: 3, input: '继续' })
  assert.equal(cardASection.owner, 'dsh-tavern')
  assert.equal(cardASection.name, 'style-reference')
  assert.equal(cardASection.writingReference, true)
  assert.equal(cardASection.text, '<文风参考>\n模仿以下文风。\n\n城墙把斜阳截成两半。\n</文风参考>')
  assert.equal(await recall.resolveTurnSection({ gameId: 'g2', turn: 8, storyTurn: 3, input: '继续' }), null, '未设置文风参考的新卡默认无参考，不自动沿用全局默认')

  await fileResources.setCardStyleReference(cardB, 'global')
  const cardBGlobalSection = await recall.resolveTurnSection({ gameId: 'g2', turn: 8, storyTurn: 3, input: '继续' })
  assert.equal(cardBGlobalSection.writingReference, true)
  assert.match(cardBGlobalSection.text, /雨水从长街尽头的挑檐滴落/)
  await fileResources.setCardStyleReference(cardB, '')
  assert.equal(await recall.resolveTurnSection({ gameId: 'g2', turn: 8, storyTurn: 3, input: '继续' }), null, '切回无参考后不再沿用全局默认')

  const globalSection = await recall.resolveTurnSection({ gameId: 'g3', turn: 8, storyTurn: 3, input: '继续' })
  assert.equal(globalSection.writingReference, true)
  assert.match(globalSection.text, /雨水从长街尽头的挑檐滴落/)

  // 4. 确认带 writingReference: true 的核心段落不会被 projectWithoutStyleReference 误删，且旧轮次会被 projectPriorWritingReferences 清理
  const frame = {
    frameId: 'f', turn: 8,
    contributions: [
      { text: globalSection.text, source: { stage: 'plugin', plugin: 'dsh-tavern', name: 'style-reference', writingReference: true } },
      { text: '其他插件内容', source: {} }
    ]
  }
  const pureReq = projectPureWritingRequest({}, { context: { messages: [], system: '' }, frame })
  assert.deepEqual(pureReq.messages[0].content, [{ type: 'text', text: globalSection.text }])
  const nativeFrame = {
    role: 'user',
    source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame', sections: frame.contributions },
    content: [{ type: 'text', text: globalSection.text + '\n\n其他插件内容' }]
  }
  const player = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续' }] }
  const projected = projectPriorWritingReferences([nativeFrame, player, nativeFrame])
  assert.equal(projected[0].content[0].text, '其他插件内容')
  assert.equal(projected[2], nativeFrame)
  assert.equal(projectWithoutStyleReference({ messages: projected }).messages.at(-1), nativeFrame)

  // 5. 批量绑定与删除小说自动清理绑定
  await fileResources.setBookStyleReferenceCards({ source: renamedGlobal.path, add: [cardB], remove: [] })
  assert.equal(await fileResources.styleReferenceForCard(cardB), renamedGlobal.path)

  // 直接放入 materials/ 的 GBK 文本同样可用于文风参考选段
  await writeFile(
    join(dataRoot, 'resources', 'materials', 'gbk文风.txt'),
    Buffer.from([0xa1, 0xef, 0xa1, 0xee, 0xc7, 0xe1, 0xd0, 0xa1, 0xc9, 0xfa, 0xc3, 0xfc])
  )
  await fileResources.setCardStyleReference(cardB, 'materials/gbk文风.txt')
  const gbkStyleSection = await recall.resolveTurnSection({ gameId: 'g2', turn: 8, storyTurn: 3, input: '生命' })
  assert.equal(gbkStyleSection?.text, '<文风参考>\n模仿以下文风。\n\n★☆轻小生命\n</文风参考>')
  await fileResources.setCardStyleReference(cardB, renamedGlobal.path)
  await fileResources.remove('materials/gbk文风.txt')

  await fileResources.remove(renamedGlobal.path)
  assert.deepEqual(await fileResources.styleReferenceBindings(), {
    global: { source: '', enabled: false },
    cards: { [renamedCardA.path]: cardNovel }
  })
  await fileResources.remove(renamedCardA.path)
  assert.deepEqual(await fileResources.styleReferenceBindings(), {
    global: { source: '', enabled: false },
    cards: {}
  })
})

test('文风参考接入真实 pluginTurns.readHistory 时在 turn >= 2 正常召回前文并命中选段', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-style-reference-turns-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const fileResources = createFileResourceStore({ dataRoot })
  const card = await fileResources.importCard({ name: 'a.json' }, { name: '甲' })
  const chunks = Array.from({ length: 20 }, (_, i) => i === 18
    ? '雨水从长街尽头的挑檐滴落。\n\n　　“雨停了么？”'
    : '城里晨雾低低地浮着。' + '雾'.repeat(490))
  const novel = await fileResources.importText('source', { name: '夜雨.txt', text: chunks.join('\n\n') })
  await fileResources.setCardStyleReference(card, novel)

  const readScript = createScriptReader({ resources: fileResources, version: async path => (await fileResources.metadata(path)).updatedAt })
  const scriptLibrary = createScriptLibrary({ fileResources, readScript })
  const game = {
    id: 'chat-1',
    sessionId: 'sess-1',
    mode: 'story',
    messages: [
      { role: 'assistant', greeting: true, text: '他们在长街避雨，听着挑檐水声。' },
      { role: 'user', text: '继续' }
    ]
  }
  const pluginTurns = createPluginTurnReader({
    sessionState: async () => game,
    sceneState: async () => game,
    header: async () => ({ settleStatus: 'done', macroState: {} }),
    slice: async () => null,
    fullChat: async () => null,
    readChatCard: async () => null
  })
  const recall = createStyleReferenceRecall({
    readBindings: () => fileResources.styleReferenceBindings(),
    cardPathOf: async () => card,
    readHistory: (sessionId, from, to) => pluginTurns.readHistory(sessionId, from, to),
    searchSource: args => scriptLibrary.searchSource(args)
  })

  const section = await recall.resolveTurnSection({ gameId: 'sess-1', turn: 2, storyTurn: 2, input: '继续' })
  assert.ok(section)
  assert.equal(section.writingReference, true)
  assert.match(section.text, /雨水从长街尽头的挑檐滴落/)
})

test('文风参考支持会话级内联文本与注入位置覆盖（含关闭）', async () => {
  let override = { text: '孤舟蓑笠翁，独钓寒江雪。', injection: 'before' }
  const recall = createStyleReferenceRecall({
    readBindings: async () => ({ global: { enabled: false, source: '' }, cards: {} }),
    cardPathOf: async () => null,
    readHistory: async () => [],
    searchSource: async () => ({ chunks: [{ text: '来自剧本库的选段。' }] }),
    sessionSourceOf: () => override,
  })

  const beforeSec = await recall.resolveTurnSection({ gameId: 'test-1', turn: 1, input: '开场' })
  assert.equal(beforeSec.position, 'before')
  assert.equal(beforeSec.writingReference, true)
  assert.match(beforeSec.text, /孤舟蓑笠翁/)

  override = { source: 'materials/book.txt', injection: 'last' }
  const lastSec = await recall.resolveTurnSection({ gameId: 'test-1', turn: 1, input: '开场' })
  assert.equal(lastSec.position, 'last')
  assert.match(lastSec.text, /来自剧本库的选段/)

  override = { text: '' }
  const disabledSec = await recall.resolveTurnSection({ gameId: 'test-1', turn: 1, input: '开场' })
  assert.equal(disabledSec, null)
})

test('文风参考会话覆盖支持库内资源选段与本地文件整段注入', async () => {
  const searched = []
  let override = 'materials/母欲的衍生.txt'
  const recall = createStyleReferenceRecall({
    readBindings: async () => ({ global: { enabled: true, source: 'materials/全局.txt' }, cards: {} }),
    cardPathOf: async () => null,
    readHistory: async () => [],
    sessionSourceOf: () => override,
    searchSource: async args => {
      searched.push(args)
      return { path: args.path, chunks: [{ id: 'c1', text: '召回命中的单段节选。' }] }
    }
  })

  // Library resource path goes through searchSource recall (excerpt only)
  const recalled = await recall.resolveTurnSection({ gameId: 'sess-1', turn: 1, input: '推门' })
  assert.equal(searched.length, 1)
  assert.equal(searched[0].path, 'materials/母欲的衍生.txt')
  assert.match(recalled.text, /召回命中的单段节选。/)

  // Inline full-text override (styleReferenceFile) skips searchSource and injects verbatim
  override = { text: '本地文件第一段。\n\n本地文件第二段。' }
  const inline = await recall.resolveTurnSection({ gameId: 'sess-1', turn: 1, input: '推门' })
  assert.equal(searched.length, 1)
  assert.equal(inline.writingReference, true)
  assert.match(inline.text, /本地文件第一段。\n\n本地文件第二段。/)

  // Empty inline override disables style reference without falling back to global bindings
  override = { text: '' }
  assert.equal(await recall.resolveTurnSection({ gameId: 'sess-1', turn: 1, input: '推门' }), null)
})
