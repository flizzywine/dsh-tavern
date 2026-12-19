import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { imagePluginFixture, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'
import { createPluginMedia, publicPluginMedia } from '../tavern-plugin/lib/domain/plugin-media.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { numberParagraphs } from '../tavern-plugin/lib/domain/stage-paragraphs.js'

const OWNER = 'dsh-tavern-image'

function createRealMediaTavern({
  gameId = 'g-limit',
  turn = 1001,
  textVersion = 'v1001',
  text = '月台上的蓝灯亮了。\n\n一列红色火车缓缓驶进站台。',
  initialCount = 2000,
  maxItems = 2000,
  extraItems = [],
  beforeImageGenerate,
  onPublishState,
  onSettlementTask,
  onTurnSettled,
  onTimelineChanged,
} = {}) {
  const paragraphs = numberParagraphs(text)
  const items = [
    ...Array.from({ length: initialCount }, (_, index) => ({
      id: `existing-${index}`,
      owner: OWNER,
      turn: 1,
      key: 'v1',
      kind: 'dsh-tavern-image/image',
      status: 'ready',
      attachment: { attachmentId: `att-${index}`, mediaType: 'image/png', bytes: 10, width: 1, height: 1 },
      anchor: '',
      caption: '',
      error: '',
      progress: 1,
      activity: null,
      actions: [],
      prompt: '',
      createdAt: index + 1,
      updatedAt: index + 1,
    })),
    ...extraItems,
  ]
  const state = { version: 1, issued: {}, items }
  let lock = Promise.resolve()
  const store = {
    readJson: async () => state,
    updateJson: async (_path, update) => {
      const next = lock.catch(() => {}).then(() => update(state))
      lock = next
      return next
    },
    remove: async () => {},
  }
  const media = createPluginMedia({ store, ...(maxItems == null ? {} : { maxItems }) })
  let settledHandler = null
  let timelineHandler = null
  let settlementRegistration = null
  let attachmentSeq = 0
  const publishedStates = []

  const tavern = {
    apiVersion: 8,
    capabilities: { turnParagraphs: 1, settlementTasksOnReply: 1 },
    promptSection: () => () => {},
    backgroundModel: async () => ({ provider: 'mock', model: 'mock-model' }),
    settlementTask(entry) {
      settlementRegistration = entry
      onSettlementTask?.(entry)
      return () => { if (settlementRegistration === entry) settlementRegistration = null }
    },
    onTurnSettled(handler) {
      settledHandler = handler
      onTurnSettled?.(handler)
      return () => { if (settledHandler === handler) settledHandler = null }
    },
    onTimelineChanged(handler) {
      timelineHandler = handler
      onTimelineChanged?.(handler)
      return () => { if (timelineHandler === handler) timelineHandler = null }
    },
    getTurn: async ({ gameId: gid, turn: t }) => (gid === gameId && t === turn
      ? { gameId, turn, text, paragraphs, textVersion, card: { id: 'card-limit', name: '测试卡' } }
      : null),
    list: async ({ gameId: gid, turn: t } = {}) => {
      if (gid !== gameId) return []
      const rows = await media.list({ chatId: gameId, owner: OWNER, turn: t })
      return rows.map(row => publicPluginMedia(row, row.key === textVersion))
    },
    attach: async ({ gameId: gid, turn: t, textVersion: tv, item }) => {
      const record = await media.attach({
        chatId: gid, sessionId: gid, owner: OWNER, turn: t, key: tv, currentKey: textVersion, item,
      })
      return { id: record.id }
    },
    update: async (itemId, changes) => {
      const normalized = changes?.attachment && !changes.attachment.mediaType && !changes.attachment.name
        ? { ...changes, attachment: { ...changes.attachment, attachmentId: `att-saved-${++attachmentSeq}`, mediaType: 'image/png', name: 'fixture.png' } }
        : changes
      const record = await media.patch({ chatId: gameId, owner: OWNER, itemId, changes: normalized })
      return publicPluginMedia(record, record.key === textVersion)
    },
    remove: async itemId => media.remove({ chatId: gameId, owner: OWNER, itemId }),
    publishState: async payload => {
      publishedStates.push(structuredClone(payload))
      onPublishState?.(payload)
    },
    ...(beforeImageGenerate ? { beforeImageGenerate } : {}),
  }

  return {
    tavern,
    state,
    paragraphs,
    publishedStates,
    emitSettled: () => settledHandler?.({ gameId, turn, textVersion, text, paragraphs, card: { id: 'card-limit', name: '测试卡' } }),
    emitTimeline: event => timelineHandler?.({ gameId, ...event }),
    getSettlementTask: () => settlementRegistration,
  }
}

function drawToolLlm(calls) {
  let plannerRequests = 0
  return {
    get count() { return plannerRequests },
    llm: {
      async *stream(args) {
        plannerRequests++
        if (args.tools) {
          for (const call of calls) {
            yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify(call) } }
          }
        } else {
          yield { type: 'text-delta', text: '["station platform"]' }
        }
      },
    },
  }
}

const SD_CONFIG = {
  plannerStrategy: 'director',
  plannerEnabled: true,
  plannerCount: 1,
  smartImageSelection: false,
  characterAutoUpdate: false,
  imageBackend: 'sdwebui',
  activeImageChannel: 'sd',
  generationMode: 'text',
  promptMode: 'tags',
  imageChannels: [{ id: 'sd', provider: 'sdwebui', name: 'SD', baseUrl: 'https://sd.example.test' }],
}

test('单局达到 2000 项插件媒体上限时，自动正文配图不提交生图任务并在正文侧发布上限提示', async t => {
  const host = createRealMediaTavern({ initialCount: 2000 })
  const planner = drawToolLlm([
    { after: 1, title: '蓝灯月台', scene: 'blue lantern on rainy platform', shot: 'upper-body', characters: [] },
  ])
  let imageFetchCount = 0
  const runtime = await (await imagePluginFixture(t, {
    config: SD_CONFIG,
    tavern: host.tavern,
    llm: planner.llm,
  })).start()
  await runtime.request('state')
  globalThis.fetch = async () => {
    imageFetchCount++
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }

  host.emitSettled()
  await t.waitFor(() => {
    const notice = host.publishedStates.findLast(entry => entry.name === 'turn-notice' && entry.data?.turns?.['1001'])
    assert.ok(notice, '应通过 publishState 发布该轮的上限提示')
    assert.equal(notice.data.turns['1001'].failed, true)
    assert.match(notice.data.turns['1001'].text, /这一局的插件媒体已达上限（2000 项）/)
  }, { timeout: 8000 })

  assert.equal(imageFetchCount, 0, '挂载占位失败时绝不能调用生图渠道')
  assert.equal(host.state.items.length, 2000)
  const state = (await runtime.request('state')).body
  assert.equal(state.jobs.length, 0, '不能生成无法挂载的孤儿缓存任务')

  // 时间线变化后清空旧提示。
  host.emitTimeline({ kind: 'rewind', turn: 1001 })
  await t.waitFor(() => {
    const last = host.publishedStates.at(-1)
    assert.equal(last?.name, 'turn-notice')
    assert.equal(last?.data, null)
  }, { timeout: 5000 })
})

test('单局达到 2000 项上限时，手动配图与后台结算任务均返回明确上限原因且不发起生图', async t => {
  const host = createRealMediaTavern({ initialCount: 2000 })
  const planner = drawToolLlm([
    { after: 1, title: '蓝灯月台', scene: 'blue lantern on rainy platform', shot: 'upper-body', characters: [] },
  ])
  let imageFetchCount = 0
  const runtime = await (await imagePluginFixture(t, {
    config: { ...SD_CONFIG, storyImageInBackground: true },
    tavern: host.tavern,
    llm: planner.llm,
  })).start()
  await runtime.request('state')
  globalThis.fetch = async () => {
    imageFetchCount++
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }

  // 1) 后台结算任务路径
  const settlement = host.getSettlementTask()
  assert.ok(settlement, '应注册正文配图后台任务')
  const reports = []
  await assert.rejects(
    settlement.run({
      gameId: 'g-limit', turn: 1001, textVersion: 'v1001',
      text: '月台上的蓝灯亮了。\n\n一列红色火车缓缓驶进站台。',
      paragraphs: host.paragraphs,
      signal: new AbortController().signal,
      report: message => reports.push(String(message)),
    }),
    /这一局的插件媒体已达上限（2000 项）/,
  )
  assert.ok(reports.some(text => text.includes('这一局的插件媒体已达上限（2000 项）')), JSON.stringify(reports))
  assert.equal(imageFetchCount, 0)

  // 2) 手动配图路径（/draw-turn）
  const manual = await runtime.request('draw-turn', { gameId: 'g-limit', turn: 1001 })
  assert.equal(manual.status, 200)
  assert.equal(manual.body.attached, 0)
  assert.match(String(manual.body.error || ''), /这一局的插件媒体已达上限（2000 项）/)
  assert.equal(imageFetchCount, 0)
  assert.equal(host.state.items.length, 2000)
  assert.equal((await runtime.request('state')).body.jobs.length, 0)
})

test('多图并发且仅剩 1 个名额（1999/2000）时，只提交能挂上的那 1 张并提示另一张触达上限', async t => {
  // 用同步栅栏让两张图同时通过 beforeImageGenerate，真实并发竞争最后 1 个媒体名额。
  let arrived = 0
  const gate = Promise.withResolvers()
  const host = createRealMediaTavern({
    initialCount: 1999,
    beforeImageGenerate: async () => {
      arrived++
      if (arrived >= 2) gate.resolve()
      await gate.promise
      return {}
    },
  })
  const planner = drawToolLlm([
    { after: 1, title: '蓝灯月台', scene: 'blue lantern on rainy platform', shot: 'upper-body', characters: [] },
    { after: 2, title: '红色列车', scene: 'red train entering foggy station', shot: 'wide', characters: [] },
  ])
  const fetchBodies = []
  const runtime = await (await imagePluginFixture(t, {
    config: { ...SD_CONFIG, plannerCount: 2 },
    tavern: host.tavern,
    llm: planner.llm,
  })).start()
  globalThis.fetch = async (_url, init) => {
    fetchBodies.push(JSON.parse(init.body))
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }

  const res = await runtime.request('draw-turn', { gameId: 'g-limit', turn: 1001 })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.attached, 1, JSON.stringify(res.body))
  assert.equal(res.body.total, 1, JSON.stringify(res.body))
  assert.equal(res.body.requestedCount, 2)
  assert.ok(Array.isArray(res.body.warnings) && res.body.warnings.some(w => w.includes('这一局的插件媒体已达上限（2000 项）')), JSON.stringify(res.body))
  assert.equal(host.state.items.length, 2000)
  assert.equal(host.state.items.at(-1).status, 'ready')
  assert.ok(host.state.items.at(-1).attachment?.attachmentId)
  assert.equal(fetchBodies.length, 1, '只剩 1 个名额时绝不能为挂不上的第 2 张提交生图请求')
  assert.equal(planner.count, 1, '触发挂载上限后不应发起额外补图规划请求')
  assert.equal((await runtime.request('state')).body.jobs.length, 1)
})

test('自动配图多图并发仅剩 1 个名额时，挂上 1 张并发布部分未挂载提示', async t => {
  let arrived = 0
  const gate = Promise.withResolvers()
  const host = createRealMediaTavern({
    initialCount: 1999,
    beforeImageGenerate: async () => {
      arrived++
      if (arrived >= 2) gate.resolve()
      await gate.promise
      return {}
    },
  })
  const planner = drawToolLlm([
    { after: 1, title: '蓝灯月台', scene: 'blue lantern on rainy platform', shot: 'upper-body', characters: [] },
    { after: 2, title: '红色列车', scene: 'red train entering foggy station', shot: 'wide', characters: [] },
  ])
  let fetchCount = 0
  const runtime = await (await imagePluginFixture(t, {
    config: { ...SD_CONFIG, plannerCount: 2 },
    tavern: host.tavern,
    llm: planner.llm,
  })).start()
  await runtime.request('state')
  globalThis.fetch = async () => {
    fetchCount++
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }

  host.emitSettled()
  await t.waitFor(() => {
    assert.equal(host.state.items.length, 2000)
    assert.equal(host.state.items.at(-1).status, 'ready')
    const notice = host.publishedStates.findLast(entry => entry.name === 'turn-notice' && entry.data?.turns?.['1001'])
    assert.ok(notice, '自动配图部分触达上限时应发布正文提示')
    assert.equal(notice.data.turns['1001'].failed, false)
    assert.match(notice.data.turns['1001'].text, /部分正文配图未挂载.*这一局的插件媒体已达上限（2000 项）/)
  }, { timeout: 8000 })
  assert.equal(fetchCount, 1)
  assert.equal(planner.count, 1)
})

test('预挂占位成功但提交生图任务失败时，立即清理占位不占用名额', async t => {
  const host = createRealMediaTavern({ initialCount: 1999 })
  const planner = drawToolLlm([
    { after: 1, title: '蓝灯月台', scene: 'blue lantern on rainy platform', shot: 'upper-body', characters: [] },
  ])
  const runtime = await (await imagePluginFixture(t, {
    // 选择参考图模式但 SD 渠道不配工作流/或让渠道配置失效：
    // 这里让 config 保持 sdwebui，在 attach 成功瞬间把渠道删掉使 startJob 失败。
    config: SD_CONFIG,
    tavern: {
      ...host.tavern,
      attach: async input => {
        const res = await host.tavern.attach(input)
        // 占位创建后关闭生图总开关，迫使紧随其后的 startJob 抛错。
        await runtime.request('config', { imageEnabled: false })
        return res
      },
    },
    llm: planner.llm,
  })).start()
  await runtime.request('state')

  const manual = await runtime.request('draw-turn', { gameId: 'g-limit', turn: 1001 })
  assert.equal(manual.status, 200)
  assert.equal(manual.body.attached, 0)
  assert.match(String(manual.body.error || ''), /生图插件已关闭/)
  assert.equal(host.state.items.length, 1999, 'startJob 失败后必须回收刚创建的 pending 占位，不能泄漏名额')
})

test('单局达到 2000 项上限时，已挂载插图的重画与独立画廊试画照常可用', async t => {
  let imageFetchCount = 0
  const host = createRealMediaTavern({ initialCount: 1999 })
  let revision
  host.tavern.capabilities = { ...host.tavern.capabilities, taskHistoryRecall: 1 }
  host.tavern.getTurnState = async () => ({ turn: 1001, textVersion: 'v1001' })
  host.tavern.runTask = async input => {
    revision = input
    return { text: 'blue lantern, tall windows' }
  }
  const planner = drawToolLlm([
    { after: 1, title: '蓝灯月台', scene: 'blue lantern on rainy platform', shot: 'upper-body', characters: [] },
  ])
  const runtime = await (await imagePluginFixture(t, {
    config: SD_CONFIG,
    tavern: host.tavern,
    llm: planner.llm,
  })).start()
  await runtime.request('state')
  globalThis.fetch = async () => {
    imageFetchCount++
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }

  // 先挂上第 2000 项（恰好满额）。
  const initial = await runtime.request('draw-turn', { gameId: 'g-limit', turn: 1001 })
  assert.equal(initial.status, 200)
  assert.equal(initial.body.attached, 1)
  assert.equal(host.state.items.length, 2000)
  assert.equal(imageFetchCount, 1)

  const mounted = host.state.items.at(-1)
  assert.equal(mounted.status, 'ready')
  assert.ok(mounted.data?.jobId)

  // 1) 已挂好的插图在 2000 满额下重画（走 tavern.update 而非 tavern.attach）照常成功。
  const redraw = await runtime.request('media-action', {
    operation: 'redraw',
    gameId: 'g-limit',
    turn: 1001,
    textVersion: 'v1001',
    mediaId: mounted.id,
    jobId: mounted.data.jobId,
    prompt: 'yellow tram in daylight',
  })
  assert.equal(redraw.status, 200, JSON.stringify(redraw.body))
  assert.equal(redraw.body.ok, true)
  await t.waitFor(() => {
    const current = host.state.items.at(-1)
    assert.equal(current.history?.length, 1, '重画应替换原插图并保留旧版本历史')
    assert.equal(current.status, 'ready')
  }, { timeout: 8000 })
  assert.equal(host.state.items.length, 2000)
  assert.equal(imageFetchCount, 2)

  const fromHistory = { operation: 'redraw', gameId: 'g-limit', turn: 1001, textVersion: 'v1001',
    mediaId: mounted.id, historyIndex: 0, jobId: mounted.data.jobId }
  const outdated = await runtime.request('media-action', { ...fromHistory, jobId: redraw.body.jobId })
  assert.equal(outdated.body.code, 'JOB_MISMATCH')
  await runtime.request('config', { storyImageAgentEnabled: true })
  const previous = await runtime.request('media-action', { ...fromHistory, operation: 'revise', instruction: '查一下老式车窗' })
  assert.equal(previous.status, 200, JSON.stringify(previous.body))
  assert.equal(revision.inheritWebSearch, true)
  assert.deepEqual(revision.historyRecall, { turn: 1001, textVersion: 'v1001' })
  assert.match(revision.prompt, /blue lantern/)
  assert.doesNotMatch(revision.prompt, /yellow tram/)
  assert.deepEqual(revision.tools.map(tool => tool.name), ['find_image_assets'])
  await t.waitFor(() => {
    const current = host.state.items.at(-1)
    assert.equal(current.history.length, 2)
    assert.equal(current.data.replacement.sourceJobId, mounted.data.jobId)
    assert.match(current.prompt, /blue lantern/)
  }, { timeout: 8000 })

  // 2) 独立试画 / 画廊生图（/generate）不受正文挂载上限影响。
  const standalone = await runtime.request('generate', { tag: 'rainy night portrait' })
  assert.equal(standalone.status, 200, JSON.stringify(standalone.body))
  assert.ok(standalone.body.jobId)
  await t.waitFor(async () => {
    const detail = (await runtime.request('job-detail?id=' + encodeURIComponent(standalone.body.jobId))).body
    assert.equal(detail.job?.state, 'done')
  }, { timeout: 8000 })
  assert.equal(imageFetchCount, 4)
  assert.equal(host.state.items.length, 2000)
})

async function loadImageClient(sessions) {
  const clientSource = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-image-bundled/client.js', import.meta.url), 'utf8')
  let loadedModule = null
  const effects = []
  let stateTick = 0
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: init => [typeof init === 'function' ? init() : init, next => { stateTick = typeof next === 'function' ? next(stateTick) : next }],
    useEffect: fn => { effects.push(fn) },
    useRef: value => ({ current: value }),
    useMemo: fn => fn(),
    useCallback: fn => fn,
  }
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    document: { baseURI: 'http://127.0.0.1:3000/' },
    location: { origin: 'http://127.0.0.1:3000', href: 'http://127.0.0.1:3000/' },
    window: null,
    globalThis: null,
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  const events = new EventTarget()
  sandbox.CustomEvent = CustomEvent
  sandbox.dispatchEvent = event => events.dispatchEvent(event)
  sandbox.addEventListener = (...args) => events.addEventListener(...args)
  sandbox.removeEventListener = (...args) => events.removeEventListener(...args)
  sandbox.__ModuleLoader__ = {
    load(def) { loadedModule = def.factory(name => (name === 'react' ? fakeReact : null)) },
  }
  vm.runInNewContext(clientSource, sandbox, { filename: 'dsh-tavern-image/client.js' })
  assert.ok(loadedModule && typeof loadedModule.apply === 'function')

  const turnViews = []
  const watchers = new Map()
  const ownerCleanups = []
  const tavernUi = {
    apiVersion: 11,
    registerIllustrator(input) { this.illustrator = input; return () => {} },
    registerTextMarker: () => () => {},
    registerMediaRenderer: () => () => {},
    registerTurnView(view) {
      turnViews.push(view)
      return () => {}
    },
    watchState(gameId, name, listener) {
      const key = `${gameId}:${name}`
      watchers.set(key, listener)
      return () => { if (watchers.get(key) === listener) watchers.delete(key) }
    },
  }
  const ctx = {
    slots: { inject: () => {}, register: () => () => {} },
    effect: fn => { ownerCleanups.push(fn()) },
    get: name => (name === 'sessions' ? sessions : name === 'tavernUi' ? tavernUi : null),
    inject: (_names, cb) => cb({ tavernUi, effect: fn => { ownerCleanups.push(fn()) } }),
  }
  loadedModule.apply(ctx)
  return { sandbox, tavernUi, effects, watchers, turnViews, ownerCleanups }
}

test('手动配图切局、超时和卸载均中止等待并释放同轮重试', async () => {
  let game = 'a'
  const listeners = new Set()
  const { sandbox, tavernUi, ownerCleanups } = await loadImageClient({
    list: { subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } },
  })
  tavernUi.getCurrentGameId = () => game
  sandbox.dispatchEvent(new CustomEvent('dsh-tavern-image:config', { detail: { imageEnabled: true } }))
  let expire
  sandbox.setTimeout = (fn, ms) => {
    if (ms === 2000) queueMicrotask(fn)
    else expire = fn
  }
  let posts = 0
  let signal
  sandbox.fetch = async (url, init) => {
    if (url.endsWith('/report')) return Response.json({})
    if (init.method === 'POST') return Response.json({ drawId: String(++posts) })
    signal = init.signal
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  }
  const draw = () => tavernUi.illustrator.draw({ gameId: game, turn: 1 })
  const first = draw()
  await new Promise(setImmediate)
  game = 'b'
  for (const listener of listeners) listener()
  assert.ok(signal.aborted)
  await first
  assert.equal(listeners.size, 0)
  game = 'a'
  const retry = draw()
  await new Promise(setImmediate)
  expire()
  await assert.rejects(retry, /等待配图超时/)
  const last = draw()
  await new Promise(setImmediate)
  for (const cleanup of ownerCleanups) cleanup?.()
  await last
  assert.ok(signal.aborted)
  assert.equal(posts, 3)
  assert.equal(listeners.size, 0)
})

test('生图诊断只收本插件错误，受并发、总量和卸载限制', async () => {
  const { sandbox, ownerCleanups } = await loadImageClient()
  await new Promise(setImmediate)
  const reports = []
  sandbox.fetch = async (_, init) => { reports.push(JSON.parse(init.body)) }
  function fire(filename, message) {
    sandbox.dispatchEvent(Object.assign(new Event('error'), { filename, message }))
  }
  const source = '/plugins/dsh-tavern-image/client.js'
  fire('/plugins/other/client.js', 'other')
  for (let i = 0; i < 15; i++) fire(source, String(i))
  assert.equal(reports.length, 6)
  assert.equal(reports[0].data.message, '0')
  await new Promise(setImmediate)
  for (const cleanup of ownerCleanups) cleanup?.()
  fire(source, 'after unload')
  assert.equal(reports.length, 6)
  const other = await loadImageClient()
  await new Promise(setImmediate)
  other.sandbox.fetch = sandbox.fetch
  for (let i = 0; i < 80; i++) {
    other.sandbox.dispatchEvent(Object.assign(new Event('unhandledrejection'), {
      reason: { message: String(i), stack: 'at ' + source + ':1' },
    }))
    await new Promise(setImmediate)
  }
  assert.ok(reports.length > 6 && reports.length <= 66)
  for (const cleanup of other.ownerCleanups) cleanup?.()
})

test('自动配图开关同步配置，关掉自动后仍能手动配图', async t => {
  const { sandbox, tavernUi, ownerCleanups } = await loadImageClient()
  t.after(() => { for (const cleanup of ownerCleanups) cleanup?.() })
  const config = { imageEnabled: false, plannerEnabled: false }
  sandbox.fetch = async (url, init) => {
    assert.match(String(url), /\/config$/)
    assert.equal(init.method, 'POST')
    Object.assign(config, JSON.parse(init.body).config)
    return Response.json({ ok: true, state: { config } })
  }
  assert.equal(tavernUi.illustrator.automatic, false)
  await tavernUi.illustrator.setAutomatic(true)
  assert.equal(tavernUi.illustrator.automatic, true)
  await tavernUi.illustrator.setAutomatic(false)
  assert.equal(tavernUi.illustrator.automatic, false)
  assert.equal(typeof tavernUi.illustrator.draw, 'function')
})

test('浏览器侧通过 registerTurnView(placement: after) 与 watchState 在对应楼层正文展示并清理上限提示', async () => {
  const { effects, watchers, turnViews, ownerCleanups } = await loadImageClient()

  const noticeView = turnViews.find(view => view.id === 'turn-notice')
  assert.ok(noticeView, '应注册 turn-notice 正文附加视图')
  assert.equal(noticeView.placement, 'after')

  // 开场白与未结算楼层不渲染。
  assert.equal(noticeView.render({ gameId: 'g-1', turn: 1001, settled: false, greeting: false }), null)
  assert.equal(noticeView.render({ gameId: 'g-1', turn: 1, settled: true, greeting: true }), null)

  // 结算楼层挂上组件并建立共享 watchState 订阅。
  const el1001 = noticeView.render({ gameId: 'g-1', turn: 1001, settled: true, greeting: false })
  assert.ok(el1001 && typeof el1001.type === 'function')
  const TurnImageNotice = el1001.type
  assert.equal(TurnImageNotice(el1001.props), null, '尚无提示时返回 null')
  const stopEffect = effects.pop()()
  assert.ok(watchers.has('g-1:turn-notice'), '应订阅当前对局的 turn-notice 状态')

  // 宿主发布上限提示后，目标楼层展示 alert，其他楼层仍为 null。
  watchers.get('g-1:turn-notice')({
    turns: {
      '1001': { turn: 1001, text: '正文配图未挂载：这一局的插件媒体已达上限（2000 项）', failed: true },
    },
  })
  const rendered1001 = TurnImageNotice({ gameId: 'g-1', turn: 1001 })
  assert.equal(rendered1001?.type, 'figure')
  assert.equal(rendered1001?.children[0]?.props?.role, 'alert')
  assert.equal(rendered1001?.children[0]?.props?.className, 'dsh-tavern-plugin-media-failed')
  assert.match(rendered1001?.children[0]?.children[0], /这一局的插件媒体已达上限（2000 项）/)
  assert.equal(TurnImageNotice({ gameId: 'g-1', turn: 1000 }), null)

  // 宿主清空状态后提示消失。
  watchers.get('g-1:turn-notice')(null)
  assert.equal(TurnImageNotice({ gameId: 'g-1', turn: 1001 }), null)

  stopEffect()
  assert.equal(watchers.has('g-1:turn-notice'), false, '组件全部卸载后应取消 watchState 订阅')
  for (const cleanup of ownerCleanups) cleanup?.()
})

test('默认配置下超过 2000 项（2005+ 项）仍可正常 attach、find、list、turns、snapshot 与正文配图', async t => {
  const host = createRealMediaTavern({ initialCount: 2000, maxItems: null })
  const media = createPluginMedia({
    store: {
      readJson: async () => host.state,
      updateJson: async (_path, update) => update(host.state),
      remove: async () => {},
    },
  })

  // 在已有 2000 项基础上再连续挂载 6 项（达到 2006 项）。
  const addedIds = []
  for (let i = 0; i < 6; i++) {
    const turn = 901 + (i % 2)
    const key = 'v' + turn
    const record = await media.attach({
      chatId: 'g-limit',
      sessionId: 'g-limit',
      owner: OWNER,
      turn,
      key,
      currentKey: key,
      item: {
        kind: 'dsh-tavern-image/image',
        status: 'ready',
        attachment: { attachmentId: `att-extra-${i}`, mediaType: 'image/png', bytes: 128, width: 64, height: 64 },
        caption: `第 ${i + 1} 张超限后配图`,
        prompt: 'rainy station platform, blue lantern',
      },
    })
    addedIds.push(record.id)
  }

  assert.equal(host.state.items.length, 2006)
  const found = await media.find('g-limit', addedIds[0])
  assert.equal(found?.id, addedIds[0])
  assert.equal(found?.caption, '第 1 张超限后配图')

  const turn901 = await media.list({ chatId: 'g-limit', turn: 901 })
  assert.equal(turn901.length, 3)
  assert.deepEqual(await media.turns('g-limit'), [1, 901, 902])

  const snap = await media.snapshot('g-limit')
  assert.equal(snap?.items.length, 2006)

  // 端到端通过生图插件在 2006 项基础上继续配图，仍能正常挂载到第 2007 项。
  const planner = drawToolLlm([
    { after: 1, title: '夜雨站台', scene: 'rainy night platform with lantern', shot: 'upper-body', characters: [] },
  ])
  const runtime = await (await imagePluginFixture(t, {
    config: SD_CONFIG,
    tavern: host.tavern,
    llm: planner.llm,
  })).start()
  await runtime.request('state')
  globalThis.fetch = async () => imageJson({ images: [IMAGE_PNG.toString('base64')] })

  const manual = await runtime.request('draw-turn', { gameId: 'g-limit', turn: 1001 })
  assert.equal(manual.status, 200, JSON.stringify(manual.body))
  assert.equal(manual.body.attached, 1, JSON.stringify(manual.body))
  assert.equal(host.state.items.length, 2007)
  assert.equal(host.state.items.at(-1).status, 'ready')
})

test('大文件（>1 MiB）命中进程内读索引缓存、写入紧凑 JSON 且外部改文件时通过 stat 失效缓存', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-plugin-media-cache-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })

  const baseStore = createProfileDataStore({ dataRoot: root })
  let readJsonCalls = 0
  const store = {
    version: rel => baseStore.version(rel),
    readJson: async rel => { readJsonCalls++; return baseStore.readJson(rel) },
    updateJson: (rel, updater, options) => baseStore.updateJson(rel, updater, options),
    remove: rel => baseStore.remove(rel),
  }
  const media = createPluginMedia({ store })
  const chatId = 'chat-large-media'
  const relPath = media.pathFor(chatId)
  const fullPath = path.join(root, relPath)

  // 先写入旧版带缩进的大 JSON（>1 MiB，超过 profile-data-store 的单文件 1 MiB 缓存门槛）。
  const longPrompt = 'masterpiece, best quality, ' + 'blue lantern on rainy platform, '.repeat(20)
  const seedItems = Array.from({ length: 2005 }, (_, i) => ({
    id: `seed-${i}`,
    owner: OWNER,
    turn: (i % 50) + 1,
    key: 'v1',
    kind: 'dsh-tavern-image/image',
    status: 'ready',
    attachment: { attachmentId: `att-${i}`, mediaType: 'image/png', bytes: 1024, width: 512, height: 512 },
    progress: 1,
    anchor: '月台上的蓝灯亮了。',
    caption: `配图 ${i}`,
    error: '',
    activity: null,
    actions: [{ id: 'image-edit', label: '改图' }],
    prompt: longPrompt,
    createdAt: i + 1,
    updatedAt: i + 1,
  }))
  await baseStore.writeJson(relPath, { version: 1, items: seedItems, issued: {} })
  const prettyRaw = await readFile(fullPath, 'utf8')
  assert.ok(Buffer.byteLength(prettyRaw, 'utf8') > 1024 * 1024, '前置旧版 JSON 应超过 1 MiB 缓存门槛')
  assert.ok(prettyRaw.includes('\n  '), '前置文件应为带缩进的旧版格式')

  // 首次读取触发 1 次 readJson，后续 find / list / turns 均命中进程内索引缓存。
  assert.equal((await media.find(chatId, 'seed-2004'))?.caption, '配图 2004')
  assert.equal(readJsonCalls, 1)
  assert.equal((await media.list({ chatId, turn: 1 })).length, 41)
  assert.equal((await media.turns(chatId)).length, 50)
  assert.equal((await media.find(chatId, 'seed-0'))?.id, 'seed-0')
  assert.equal(readJsonCalls, 1, '超过 1 MiB 后重复 find/list/turns 不应反复回盘解析 JSON')

  // attach 后落盘为紧凑 JSON 且同步刷新读索引，紧接着读取仍不触发 readJson。
  const attached = await media.attach({
    chatId,
    sessionId: chatId,
    owner: OWNER,
    turn: 99,
    key: 'v99',
    currentKey: 'v99',
    item: {
      kind: 'dsh-tavern-image/image',
      status: 'ready',
      attachment: { attachmentId: 'att-new', mediaType: 'image/png', bytes: 256, width: 128, height: 128 },
      caption: '紧凑写入新图',
      prompt: longPrompt,
    },
  })
  const compactRaw = await readFile(fullPath, 'utf8')
  assert.equal(compactRaw.includes('\n  '), false, '写入应使用紧凑 JSON 格式')
  assert.ok(Buffer.byteLength(compactRaw, 'utf8') < Buffer.byteLength(prettyRaw, 'utf8'), '紧凑 JSON 体积应明显小于旧版缩进 JSON')
  assert.equal((await media.find(chatId, attached.id))?.caption, '紧凑写入新图')
  assert.equal((await media.list({ chatId, turn: 99 })).length, 1)
  assert.ok((await media.turns(chatId)).includes(99))
  assert.equal(readJsonCalls, 1, '写后同步更新索引缓存，不应额外触发 readJson')

  // 外部直接修改磁盘文件后，store.version（stat）变化应自动失效缓存并读到最新内容。
  const parsed = JSON.parse(compactRaw)
  parsed.items.push({
    ...parsed.items[0],
    id: 'external-item',
    turn: 120,
    caption: '外部写入的新项',
  })
  await writeFile(fullPath, JSON.stringify(parsed), 'utf8')
  assert.equal((await media.find(chatId, 'external-item'))?.caption, '外部写入的新项')
  assert.equal(readJsonCalls, 2, '外部改动文件后应自动失效缓存并重新读取')

  // remove 与 removeChat 均同步清理缓存。
  assert.equal(await media.remove({ chatId, owner: OWNER, itemId: attached.id }), true)
  assert.equal(await media.find(chatId, attached.id), null)
  await media.removeChat(chatId)
  assert.deepEqual(await media.turns(chatId), [])
})
