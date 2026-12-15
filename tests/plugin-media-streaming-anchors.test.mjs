import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createPluginMedia } from '../tavern-plugin/lib/domain/plugin-media.js'
import { createPluginMediaViews } from '../tavern-plugin/lib/domain/plugin-media-views.js'
import { createPluginTurnReader } from '../tavern-plugin/lib/domain/plugin-turns.js'
import { resolvePluginTextAnchors, segmentPluginText } from '../tavern-plugin/lib/domain/plugin-text-segments.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import { computeSceneTarget } from '../tavern-plugin/lib/domain/scene-illustration.js'

async function createMediaTestContext(t, extraApiDeps = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'tavern-streaming-media-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = createProfileDataStore({ dataRoot: dir })
  const pluginMedia = createPluginMedia({ store })
  const signals = []
  let chat = {
    id: 'chat-1',
    sessionId: 'game-1',
    mode: 'story',
    settleStatus: 'done',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白正文。', sourceText: '开场白正文。' }
    ]
  }
  const pluginTurns = createPluginTurnReader({
    sessionState: async id => id === chat.sessionId ? structuredClone(chat) : null,
    sceneState: async id => id === chat.sessionId ? structuredClone(chat) : null,
    header: async id => id === chat.sessionId ? { id: chat.id, sessionId: chat.sessionId, mode: chat.mode, settleStatus: chat.settleStatus } : null,
    slice: async () => null,
    fullChat: async id => id === chat.sessionId ? structuredClone(chat) : null,
    readChatCard: async () => null
  })
  const views = createPluginMediaViews({
    pluginMedia,
    pluginTurns,
    sessionSignals: { publish: (sessionId, signal) => signals.push({ sessionId, signal }) },
    attachments: () => null
  })
  const runningUserPlugins = new Map([
    ['plugin-a', { runtimeName: 'plugin-a', origin: 'global' }],
    ['plugin-b', { runtimeName: 'plugin-b', origin: 'global' }],
    ['card-plugin', { runtimeName: 'card-plugin', origin: 'card' }]
  ])
  const api = createTavernPluginApi({
    ...pluginTurns,
    media: pluginMedia,
    runningUserPlugins,
    cardPathOf: async id => id === 'game-1' ? '/cards/linwei.json' : null,
    cardScope: async () => new Map([['card-plugin', { cards: ['/cards/other.json'] }]]),
    publish: sessionId => signals.push({ sessionId, signal: { kind: 'plugin-media' } }),
    ...extraApiDeps
  })
  const asPlugin = name => Object.create(api.service, {
    ctx: { value: { fiber: { name } } }
  })
  return {
    pluginMedia,
    pluginTurns,
    views,
    api,
    signals,
    asPlugin,
    get chat() { return chat },
    setChat(next) { chat = next }
  }
}

test('anchorPoint { para: 0, end: 0 }：校验规范化、单条与多条开头插入严格保序且不吞字', async t => {
  const { pluginMedia } = await createMediaTestContext(t)
  await pluginMedia.issue('chat-1', 1, 'v1')

  const rec1 = await pluginMedia.attach({
    chatId: 'chat-1', sessionId: 'game-1', owner: 'plugin-a', turn: 1, key: 'v1', currentKey: 'v1',
    item: { kind: 'plugin-a/card', status: 'ready', anchor: '', anchorPoint: { para: 0, end: 0 }, data: { n: 1 } }
  })
  assert.deepEqual(rec1.anchorPoint, { para: 0, part: 0, end: 0 })

  const rec2 = await pluginMedia.attach({
    chatId: 'chat-1', sessionId: 'game-1', owner: 'plugin-a', turn: 1, key: 'v1', currentKey: 'v1',
    item: { kind: 'plugin-a/card', status: 'ready', anchor: '', anchorPoint: { para: 0 }, data: { n: 2 } }
  })
  assert.deepEqual(rec2.anchorPoint, { para: 0, part: 0, end: 0 })

  await assert.rejects(
    pluginMedia.attach({
      chatId: 'chat-1', sessionId: 'game-1', owner: 'plugin-a', turn: 1, key: 'v1', currentKey: 'v1',
      item: { kind: 'plugin-a/card', status: 'ready', anchorPoint: { para: 0, end: 3 } }
    }),
    /anchorPoint/
  )
  await assert.rejects(
    pluginMedia.attach({
      chatId: 'chat-1', sessionId: 'game-1', owner: 'plugin-a', turn: 1, key: 'v1', currentKey: 'v1',
      item: { kind: 'plugin-a/card', status: 'ready', anchorPoint: { para: 1, part: 0, end: 0 } }
    }),
    /anchorPoint/
  )

  const body = '第一段开头。\n\n第二段正文。\n\n第三段尾声。'
  const anchors = [
    { id: 'head-1', anchor: '', anchorPoint: { para: 0, end: 0 } },
    { id: 'head-2', anchor: '', anchorPoint: { para: 0, part: 0, end: 0 } },
    { id: 'mid-1', anchor: '第二段正文。' },
    { id: 'mid-2', anchor: '第二段正文。' },
    { id: 'miss-1', anchor: '完全不存在的句子。' }
  ]
  const resolved = resolvePluginTextAnchors([{ kind: 'markdown', text: body }], anchors)
  const { segments, placed } = segmentPluginText(body, { part: 0, anchors: resolved })

  assert.deepEqual(placed, ['head-1', 'head-2', 'mid-1', 'mid-2'])
  assert.deepEqual(
    segments.filter(s => s.kind === 'media').map(s => s.ids),
    [['head-1', 'head-2'], ['mid-1', 'mid-2']]
  )
  assert.equal(segments[0].kind, 'media')
  assert.deepEqual(segments[0].ids, ['head-1', 'head-2'])
  // Reconstructing text segments must equal the exact original body without dropping a single character.
  const reconstructed = segments.filter(s => s.kind === 'text').map(s => s.text).join('')
  assert.equal(reconstructed, body)
})

test('anchorPoint { para: 0, end: 0 }：空文本（Step 1 流式前）、前置 HTML 与纯 HTML 兜底', () => {
  // 1. Empty text during Step 1 tool call before any text streams
  const emptyAnchors = resolvePluginTextAnchors(
    [{ kind: 'markdown', text: '' }],
    [
      { id: 's1', anchor: '', anchorPoint: { para: 0, end: 0 } },
      { id: 's2', anchor: '', anchorPoint: { para: 0, end: 0 } }
    ]
  )
  const emptySeg = segmentPluginText('', { part: 0, anchors: emptyAnchors })
  assert.deepEqual(emptySeg.placed, ['s1', 's2'])
  assert.deepEqual(emptySeg.segments, [{ kind: 'media', ids: ['s1', 's2'] }])

  // 2. HTML part before first markdown part -> binds to first markdown part (index 1)
  const mixedParts = [
    { kind: 'html', content: '<div>banner</div>' },
    { kind: 'markdown', text: '正文从这里开始。' }
  ]
  const mixedResolved = resolvePluginTextAnchors(mixedParts, [{ id: 'h1', anchor: '', anchorPoint: { para: 0, part: 0, end: 0 } }])
  assert.deepEqual(mixedResolved[0].anchorPoint, { para: 0, part: 1, end: 0 })
  const mixedSeg = segmentPluginText('正文从这里开始。', { part: 1, anchors: mixedResolved })
  assert.deepEqual(mixedSeg.placed, ['h1'])
  assert.equal(mixedSeg.segments[0].kind, 'media')
  assert.equal(mixedSeg.segments[1].text, '正文从这里开始。')

  // 3. Pure HTML parts (no markdown) -> degrades to anchorPoint: null so trailingMedia catches it
  const htmlOnly = resolvePluginTextAnchors(
    [{ kind: 'html', content: '<div>only html</div>' }],
    [{ id: 'h2', anchor: '', anchorPoint: { para: 0, part: 0, end: 0 } }]
  )
  assert.equal(htmlOnly[0].anchorPoint, null)
  assert.equal(htmlOnly[0].anchor, '')
})

test('getReplyPrefix：支持显式 turn 与省略 turn（当前运行轮），遵循作用域与参数校验', async t => {
  const prefixCalls = []
  const h = await createMediaTestContext(t, {
    readReplyPrefix: (sessionId, turn) => {
      prefixCalls.push({ sessionId, turn })
      if (turn === 2) return '第一段已生成。\n\n第二段尾句。'
      if (turn === undefined) return '当前运行轮前缀。'
      return ''
    }
  })
  const pluginA = h.asPlugin('plugin-a')
  const cardPlugin = h.asPlugin('card-plugin')

  assert.equal(pluginA.capabilities.replyPrefix, 1)
  assert.equal(await pluginA.getReplyPrefix({ gameId: 'game-1', turn: 2 }), '第一段已生成。\n\n第二段尾句。')
  assert.equal(await pluginA.getReplyPrefix({ gameId: 'game-1' }), '当前运行轮前缀。')
  assert.equal(await pluginA.getReplyPrefix({ gameId: 'game-1', turn: 1 }), '')
  assert.deepEqual(prefixCalls, [
    { sessionId: 'game-1', turn: 2 },
    { sessionId: 'game-1', turn: undefined },
    { sessionId: 'game-1', turn: 1 }
  ])

  await assert.rejects(pluginA.getReplyPrefix({ gameId: 'game-1', turn: 0 }), /正整数/)
  await assert.rejects(cardPlugin.getReplyPrefix({ gameId: 'game-1', turn: 2 }), err => err.code === 'TAVERN_PLUGIN_SCOPE')
})

test('流式临时内嵌卡片：streaming 态即时可见、结算桥接无闪烁、attach 后无缝切换且绝不重复/串楼层/串版本', async t => {
  let streamingTurn = 2
  const h = await createMediaTestContext(t, {
    readStreamingTurn: async () => streamingTurn
  })
  const pluginA = h.asPlugin('plugin-a')
  const pluginB = h.asPlugin('plugin-b')

  // Turn 1 already has a settled persisted item
  const key1 = computeSceneTarget(h.chat, 1).key
  await h.pluginMedia.issue('chat-1', 1, key1)
  await pluginA.attach({
    gameId: 'game-1', turn: 1, textVersion: key1,
    item: { kind: 'plugin-a/card', status: 'ready', anchor: '开场白正文。', data: { turn: 1 } }
  })

  // Turn 2 is now streaming (not yet in chat.messages, no textVersion yet)
  const s1 = await pluginA.publishStreamingMedia({
    gameId: 'game-1',
    item: { kind: 'plugin-a/card', status: 'ready', anchor: '', anchorPoint: { para: 0, end: 0 }, data: { stage: 'stream-1' } }
  })
  assert.equal(s1.turn, 2)
  assert.equal(s1.item.streaming, true)
  assert.equal(s1.item.textVersion, null)
  assert.deepEqual(s1.item.anchorPoint, { para: 0, part: 0, end: 0 })

  // Upsert same itemId updates in place without duplicating
  const s1Updated = await pluginA.publishStreamingMedia({
    gameId: 'game-1', turn: 2, itemId: s1.id,
    item: { kind: 'plugin-a/card', status: 'ready', anchor: '', anchorPoint: { para: 0, end: 0 }, data: { stage: 'stream-1-updated' } }
  })
  assert.equal(s1Updated.id, s1.id)

  // pluginMediaTurns includes both turn 1 (persisted) and turn 2 (streaming)
  assert.deepEqual((await h.views.pluginMediaTurns('game-1')).turns, [1, 2])

  // Streaming query for turn 2 returns ONLY the streaming item
  const streamView2 = await h.views.pluginMediaForTurn('game-1', 2, { streaming: true })
  assert.equal(streamView2.key, null)
  assert.equal(streamView2.streaming, true)
  assert.equal(streamView2.items.length, 1)
  assert.equal(streamView2.items[0].data.stage, 'stream-1-updated')

  // Earlier floor (turn 1) is untouched and never leaks turn 2 streaming items
  const settledView1 = await h.views.pluginMediaForTurn('game-1', 1, { streaming: false })
  assert.equal(settledView1.items.length, 1)
  assert.equal(settledView1.items[0].data.turn, 1)

  // Streaming ends: turn 2 commits to chat.messages (settlement still running, attach not yet called)
  h.setChat({
    ...h.chat,
    settleStatus: 'running',
    messages: [
      ...h.chat.messages,
      { role: 'user', text: '继续。' },
      { role: 'assistant', turn: 2, text: '第二轮正文。', sourceText: '第二轮正文。', swipes: ['第二轮正文。'], swipeId: 0 }
    ]
  })
  const key2 = computeSceneTarget(h.chat, 2).key

  // During settlement window (streaming: false, before attach), turn 2 bridges the streaming item without flicker
  const bridgingView2 = await h.views.pluginMediaForTurn('game-1', 2, { streaming: false })
  assert.equal(bridgingView2.key, key2)
  assert.equal(bridgingView2.items.length, 1)
  assert.equal(bridgingView2.items[0].streaming, true)

  // Settlement completes -> onTurnSettled calls attach with official textVersion
  h.setChat({ ...h.chat, settleStatus: 'done' })
  await h.pluginMedia.issue('chat-1', 2, key2)
  const persisted2 = await pluginA.attach({
    gameId: 'game-1', turn: 2, textVersion: key2,
    item: { kind: 'plugin-a/card', status: 'ready', anchor: '', anchorPoint: { para: 0, end: 0 }, data: { stage: 'settled-2' } }
  })

  // After attach: streaming item is atomically cleared, ONLY persisted item is returned (zero duplication!)
  const finalView2 = await h.views.pluginMediaForTurn('game-1', 2, { streaming: false })
  assert.equal(finalView2.key, key2)
  assert.equal(finalView2.items.length, 1)
  assert.equal(finalView2.items[0].id, persisted2.id)
  assert.equal(finalView2.items[0].streaming, undefined)
  assert.equal(finalView2.items[0].data.stage, 'settled-2')

  // Regenerate turn 2: streaming: true must NOT leak the old settled persisted2 item!
  const regenView2Before = await h.views.pluginMediaForTurn('game-1', 2, { streaming: true })
  assert.deepEqual(regenView2Before.items, [])

  // Plugin B publishes a streaming item on turn 2, then timelineChanged(regenerate) clears it
  await pluginB.publishStreamingMedia({
    gameId: 'game-1', turn: 2,
    item: { kind: 'plugin-b/card', status: 'ready', anchorPoint: { para: 0, end: 0 }, data: { regen: true } }
  })
  assert.equal((await h.views.pluginMediaForTurn('game-1', 2, { streaming: true })).items.length, 1)
  h.api.timelineChanged('game-1', { kind: 'regenerate', turn: 2 })
  assert.equal((await h.views.pluginMediaForTurn('game-1', 2, { streaming: true })).items.length, 0)

  // Explicit clearStreamingMedia works
  const temp = await pluginB.publishStreamingMedia({
    gameId: 'game-1', turn: 3,
    item: { kind: 'plugin-b/card', status: 'ready', anchorPoint: { para: 0, end: 0 }, data: { tmp: true } }
  })
  const cleared = await pluginB.clearStreamingMedia({ gameId: 'game-1', turn: 3, itemId: temp.id })
  assert.deepEqual(cleared, { removed: 1 })
  assert.equal((await h.views.pluginMediaForTurn('game-1', 3, { streaming: true })).items.length, 0)
})
