import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createBodyEditor } from '../tavern-plugin/lib/domain/body-editor.js'
import { createStoryTimeline } from '../tavern-plugin/lib/domain/story-timeline.js'
import { projectReplyLayers } from '../tavern-plugin/lib/domain/reply-presentation.js'
import { computeSceneTarget } from '../tavern-plugin/lib/domain/scene-illustration.js'
import { createPluginMedia } from '../tavern-plugin/lib/domain/plugin-media.js'
import { createPluginMediaViews } from '../tavern-plugin/lib/domain/plugin-media-views.js'
import { createPluginTurnReader } from '../tavern-plugin/lib/domain/plugin-turns.js'
import { resolvePluginTextAnchors, segmentPluginText } from '../tavern-plugin/lib/domain/plugin-text-segments.js'
import { installTavernBridge } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/tavern-bridge.js'

async function createEditMediaHarness({ backend = 'json' } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'tavern-edit-media-'))
  const store = createProfileDataStore({ dataRoot: dir })
  const pluginMedia = createPluginMedia(backend === 'sqlite' ? { store, dataRoot: dir } : { store })
  const signals = []
  const attachmentsMap = new Map()

  let chat = {
    id: 'chat-1',
    sessionId: 'session-1',
    mode: 'story',
    _storageRevision: 1,
    settleStatus: 'done',
    messages: [
      { role: 'assistant', greeting: true, turn: 1, text: '开场白原文。', sourceText: '开场白原文。' },
      { role: 'user', text: '走向窗边。' },
      { role: 'assistant', turn: 2, text: '第二轮正文原文。', sourceText: '第二轮正文原文。', swipes: ['第二轮正文原文。'], swipeId: 0 },
      { role: 'user', text: '推开木门。' },
      { role: 'assistant', turn: 3, text: '第三轮正文原文。', sourceText: '第三轮正文原文。', swipes: ['第三轮正文原文。'], swipeId: 0 }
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
    attachments: () => ({
      readImage: async ref => ({ data: attachmentsMap.get(ref.attachmentId) || Buffer.from('png-bytes') })
    })
  })

  const editor = createBodyEditor({
    chatBackedPlay: true,
    chats: {
      forSession: async id => id === chat.sessionId ? structuredClone(chat) : null,
      update: async (_id, fn) => {
        chat = fn(structuredClone(chat))
        chat._storageRevision += 1
        return structuredClone(chat)
      }
    },
    sessions: { get: () => undefined, flush: async () => {} },
    timeline: createStoryTimeline(),
    activity: () => ({ busy: false }),
    project: async text => projectReplyLayers(text),
    present: async value => value,
    beforeReplyEdit: sessionId => views.capturePluginMediaRebind(sessionId)
  })

  async function attachImage(turn, { attachmentId, caption = '配图', key = computeSceneTarget(chat, turn).key, issueFirst = false } = {}) {
    attachmentsMap.set(attachmentId, Buffer.from('img:' + attachmentId))
    if (issueFirst) await pluginMedia.issue(chat.id, turn, key)
    return pluginMedia.attach({
      chatId: chat.id,
      sessionId: chat.sessionId,
      owner: 'dsh-tavern-image',
      turn,
      key,
      currentKey: computeSceneTarget(chat, turn).key,
      item: {
        kind: 'dsh-tavern-image/image',
        status: 'ready',
        caption,
        attachment: { attachmentId, mediaType: 'image/png', bytes: 16, width: 64, height: 64 }
      }
    })
  }

  return {
    dir,
    pluginMedia,
    views,
    editor,
    signals,
    attachImage,
    get chat() { return chat },
    cleanup: () => rm(dir, { recursive: true, force: true })
  }
}

for (const backend of ['json', 'sqlite']) {
  test(`[${backend}] 编辑最后一轮正文后，场景版本更新且已挂载配图自动迁移保留，其他分支记录不受影响`, async t => {
    const h = await createEditMediaHarness({ backend })
    t.after(() => h.cleanup())

    const oldKey3 = computeSceneTarget(h.chat, 3).key
    const otherBranchKey = 'other-branch-key-turn-3'
    const currentItem = await h.attachImage(3, { attachmentId: 'att-cur-3', caption: '当前版本图' })
    const branchItem = await h.attachImage(3, { attachmentId: 'att-branch-3', caption: '旧分支图', key: otherBranchKey, issueFirst: true })

    const edit = await h.editor.read(h.chat.sessionId)
    await h.editor.save(h.chat.sessionId, { token: edit.token, texts: ['第三轮正文修改了一个错字。'] })

    const newKey3 = computeSceneTarget(h.chat, 3).key
    assert.notEqual(newKey3, oldKey3, 'body.edit 仍产生新的 sceneTarget.key 以维持并发栅栏')

    // 正文读取、画廊读取、文件读取全部正常
    const turnMedia = await h.views.pluginMediaForTurn(h.chat.sessionId, 3)
    assert.equal(turnMedia.key, newKey3)
    assert.equal(turnMedia.items.length, 1)
    assert.equal(turnMedia.items[0].id, currentItem.id)
    assert.equal(turnMedia.items[0].textVersion, newKey3)

    const gallery = await h.views.pluginGalleryItems(h.chat.sessionId)
    assert.deepEqual(gallery.map(item => item.id), [currentItem.id])

    const file = await h.views.readPluginMediaFile(h.chat.sessionId, currentItem.id)
    assert.equal(file.data.toString(), 'img:att-cur-3')

    // 发布了 plugin-media 刷新信号
    assert.ok(h.signals.some(entry => entry.sessionId === h.chat.sessionId && entry.signal.kind === 'plugin-media'))

    // 其他分支的记录保持原 key 不动
    const storedBranch = await h.pluginMedia.find(h.chat.id, branchItem.id)
    assert.equal(storedBranch.key, otherBranchKey)
  })

  test(`[${backend}] 编辑历史 assistant 楼层、开场白与玩家输入后，本轮及后续未改动轮次配图均保留`, async t => {
    const h = await createEditMediaHarness({ backend })
    t.after(() => h.cleanup())

    const img1 = await h.attachImage(1, { attachmentId: 'att-1', caption: '开场图' })
    const img2 = await h.attachImage(2, { attachmentId: 'att-2', caption: '第二轮图' })
    const img3 = await h.attachImage(3, { attachmentId: 'att-3', caption: '第三轮图' })

    const beforeKeys = [1, 2, 3].map(turn => computeSceneTarget(h.chat, turn).key)

    // 1) 编辑历史第 2 轮正文（messageIndex = 2）：第 2、3 轮 key 变化，第 1 轮不变
    const editTurn2 = await h.editor.read(h.chat.sessionId, { messageIndex: 2, revision: h.chat._storageRevision })
    await h.editor.save(h.chat.sessionId, { ...editTurn2, texts: ['第二轮正文微调。'] })

    const afterTurn2Keys = [1, 2, 3].map(turn => computeSceneTarget(h.chat, turn).key)
    assert.equal(afterTurn2Keys[0], beforeKeys[0])
    assert.notEqual(afterTurn2Keys[1], beforeKeys[1])
    assert.notEqual(afterTurn2Keys[2], beforeKeys[2])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 1)).items.map(i => i.id), [img1.id])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 2)).items.map(i => i.id), [img2.id])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 3)).items.map(i => i.id), [img3.id])

    // 2) 编辑第 1 轮之后的玩家输入（messageIndex = 1）：第 2、3 轮前缀哈希变化，配图仍保留
    const editUser1 = await h.editor.readUser(h.chat.sessionId, { messageIndex: 1, revision: h.chat._storageRevision })
    await h.editor.saveUser(h.chat.sessionId, { ...editUser1, texts: ['快步走向窗边。'] })

    const afterUserKeys = [1, 2, 3].map(turn => computeSceneTarget(h.chat, turn).key)
    assert.equal(afterUserKeys[0], afterTurn2Keys[0])
    assert.notEqual(afterUserKeys[1], afterTurn2Keys[1])
    assert.notEqual(afterUserKeys[2], afterTurn2Keys[2])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 2)).items.map(i => i.id), [img2.id])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 3)).items.map(i => i.id), [img3.id])

    // 3) 编辑开场白（messageIndex = 0）：第 1、2、3 轮 key 全变，三轮配图全部保留
    const editGreeting = await h.editor.read(h.chat.sessionId, { messageIndex: 0, revision: h.chat._storageRevision })
    await h.editor.save(h.chat.sessionId, { ...editGreeting, texts: ['开场白微调。'] })

    const afterGreetingKeys = [1, 2, 3].map(turn => computeSceneTarget(h.chat, turn).key)
    assert.notEqual(afterGreetingKeys[0], afterUserKeys[0])
    assert.notEqual(afterGreetingKeys[1], afterUserKeys[1])
    assert.notEqual(afterGreetingKeys[2], afterUserKeys[2])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 1)).items.map(i => i.id), [img1.id])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 2)).items.map(i => i.id), [img2.id])
    assert.deepEqual((await h.views.pluginMediaForTurn(h.chat.sessionId, 3)).items.map(i => i.id), [img3.id])
  })
}

test('sqlite 后端在无媒体存档上执行 rebindKeys 不创建空数据库文件', async t => {
  const h = await createEditMediaHarness({ backend: 'sqlite' })
  t.after(() => h.cleanup())

  const edit = await h.editor.read(h.chat.sessionId)
  await h.editor.save(h.chat.sessionId, { token: edit.token, texts: ['无配图局编辑正文。'] })

  const sqliteFile = path.join(h.dir, h.pluginMedia.pathFor(h.chat.id).replace(/\.json$/, '.sqlite'))
  await assert.rejects(() => stat(sqliteFile), { code: 'ENOENT' })
})

test('内置配图插件：编辑后若新 textVersion 已有迁移保留的成图，抑制重复自动生图；手动配图仍正常触发', async () => {
  let planCalls = 0
  let settledHandler = null
  let timelineHandler = null
  let currentVersion = 'v2-edited'
  let mediaItems = [
    {
      id: 'migrated-1',
      kind: 'dsh-tavern-image/image',
      status: 'ready',
      textVersion: 'v2-edited',
      attachment: { attachmentId: 'att-1', mediaType: 'image/png' }
    }
  ]

  const bridge = installTavernBridge({
    tavern: {
      apiVersion: 5,
      promptSection: () => () => {},
      onTurnSettled: fn => { settledHandler = fn; return () => {} },
      onTimelineChanged: fn => { timelineHandler = fn; return () => {} },
      list: async () => mediaItems,
      getTurn: async () => ({ text: '改了一个错字的正文。', textVersion: currentVersion }),
      attach: async () => ({ id: 'new-pending' }),
      update: async () => {},
      remove: async () => {}
    },
    engine: {
      imageReady: () => true,
      planMessage: async () => { planCalls += 1; return { plans: [], skipped: true } }
    },
    attachments: { saveImage: async () => ({ attachmentId: 'saved', mediaType: 'image/png' }) },
    getConfig: () => ({ imageEnabled: true, plannerEnabled: true, storyImageInBackground: false, characterAutoUpdate: true }),
    log: () => {},
    warn: () => {}
  })

  // 模拟编辑保存后的事件序列：onTimelineChanged('edit') + onTurnSettled(newTextVersion)
  timelineHandler({ gameId: 'g1', kind: 'edit' })
  const autoResult = await bridge.attachTurn({
    gameId: 'g1', turn: 3, textVersion: 'v2-edited', text: '改了一个错字的正文。', manual: false
  })
  assert.equal(autoResult.skipped, true)
  assert.equal(planCalls, 0, '已有迁移成图时不应再次自动规划生图')

  // 手动点配图仍照常触发规划
  await bridge.attachTurn({
    gameId: 'g1', turn: 3, textVersion: 'v2-edited', text: '改了一个错字的正文。', manual: true
  })
  assert.equal(planCalls, 1, '手动强制配图不受自动抑制影响')

  // 若列表里只有其他版本或失败占位，自动配图仍正常触发
  currentVersion = 'v3-new'
  mediaItems = [
    { id: 'old-branch', kind: 'dsh-tavern-image/image', status: 'ready', textVersion: 'v1-old', attachment: { attachmentId: 'att-1', mediaType: 'image/png' } },
    { id: 'failed-1', kind: 'dsh-tavern-image/image', status: 'failed', textVersion: 'v3-new', attachment: null }
  ]
  await bridge.attachTurn({
    gameId: 'g1', turn: 3, textVersion: 'v3-new', text: '全新重生成的正文。', manual: false
  })
  assert.equal(planCalls, 2)
  assert.equal(typeof settledHandler, 'function')

  bridge.dispose()
})

test('大改段落导致 anchor / anchorPoint 越界时，安全退化出 placed 并交由文末列表展示，不报错不丢图', () => {
  const parts = [{ kind: 'markdown', text: '全新改写的简短一句。' }]
  const rawAnchors = [
    { id: 'img-out-of-bounds', anchor: '原本存在但已被完全删改的长段落句子。', anchorPoint: { para: 4, part: 0, end: 500 } },
    { id: 'img-missing-part', anchor: '另一段旧文。', anchorPoint: { para: 2, part: 3, end: 20 } }
  ]
  const resolved = resolvePluginTextAnchors(parts, rawAnchors)
  assert.deepEqual(resolved.map(a => a.anchorPoint), [null, null])
  assert.deepEqual(resolved.map(a => a.anchor), ['', ''])

  const segmented = segmentPluginText(parts[0].text, { part: 0, anchors: resolved })
  assert.deepEqual(segmented.placed, [], '失配锚点不占用正文内插位，前端 trailingMedia 会将其兜底渲染在文末')
})
