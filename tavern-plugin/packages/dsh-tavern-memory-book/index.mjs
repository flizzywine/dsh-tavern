// dsh-tavern-memory-book（记忆簿）：把旧剧情里说过的具体事实存成一条条，玩家能改能钉，
// 等这些原文离开模型上下文之后，再按这一轮说的话把它们捞回来。
// 原作者：DSH Tavern 社区群友
// 开源协议：AGPL-3.0-only
//
// 它做三件事：
//   1. 整理：每过几轮、以及每次上下文归卷之后，让后台模型把已经写过的剧情整理成一条条
//      条目（人物 / 事件 / 物品与地点 / 约定与伏笔），带出处轮次。玩家改过或固定的条目，
//      模型之后不再覆盖。
//   2. 召回：某一轮说话提到旧事时，把相关的几条随**这一轮**的消息带给正文模型（不进固定
//      前缀，不打扰提示词缓存），只带模型上下文里已经没有原文的那些，且一轮不重复带。
//   3. 记忆簿面板：右侧栏一页，看、改、固定、删、加、跳出处、导出成 SillyTavern 世界书。
//
// 簿子存在宿主给的「按轮数据」里（每轮一份完整快照），所以剧情回退、重新生成、分叉都自动
// 跟着走，不需要自己处理时间线。整理走常驻成员「记忆员」，它的系统提示词与工具固定，尽量命中缓存。
//
// 接口只用公开的 ctx.tavern（第 8 版）。缺能力时退回普通后台任务，功能不变。

export const name = 'dsh-tavern-memory-book'
export const inject = ['tavern']

import {
  SUBMIT_SCHEMA, bookStats, cleanBook, cleanEntry, fitSnapshot, memoryText, mergeEntries,
  notesFrom, parseEntries, placeEntries, recallEntries, tidyPrompt, toSillyWorld, toWorldbookEntries,
} from './lib/book.mjs'

const PLUGIN = name
/** 一轮最多读几轮原文去整理（一次整理的窗口）。 */
const WINDOW_MAX = 12
/** getHistory 每次最多查 50 个轮号。 */
const HISTORY_PAGE = 50
/** 簿子条数上限（宿主一条按轮数据 64 KB，160 条 × 320 字约 52 KB）。 */
const ENTRIES_MAX = 160, ENTRIES_MIN = 40
/** 快照指针找不回时，往回找几跳，每跳几轮。 */
const WALK_JUMPS = 8, WALK_STEP = 16
const GATES = ['smart', 'strict', 'all']
const DEFAULTS = Object.freeze({
  tidyOn: true, every: 8, budget: 1200, freshGuard: 4, contextTurns: 12, mode: 'turn', showRecallLine: true,
  gate: 'smart', minOverlap: 3, maxEntries: ENTRIES_MAX, dedupe: true, askNames: true, skipLedger: true,
})

export function apply(ctx) {
  const tavern = ctx.tavern
  if (!tavern || tavern.apiVersion < 2) return

  const caps = tavern.capabilities || {}
  const lifetime = new AbortController()
  const writes = new Set()
  async function persist(write) {
    lifetime.signal.throwIfAborted()
    const pending = write()
    writes.add(pending)
    try { return await pending } finally { writes.delete(pending) }
  }
  // 注册成没成，界面要说得出口：静默失败会让人以为设置项丢了。
  const declared = {}
  // 每局的簿子指针缓存放内存；持久的在 saveTurnData / saveGameData。
  const books = new Map()       // gameId -> { turn, entries, at, stale }
  const gauges = new Map()      // gameId -> 整局数据（含未写盘的缓冲）
  const running = new Set()     // 正在整理的局，避免同一局两次
  let globals = { ...DEFAULTS }

  const clamp = (value, low, high, fallback) => {
    const n = Math.round(Number(value))
    return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : fallback
  }

  async function loadGlobals() {
    try {
      const saved = (await tavern.readPluginData()) || {}
      globals = {
        ...DEFAULTS,
        tidyOn: saved.tidyOn !== false,
        every: clamp(saved.every, 4, 30, DEFAULTS.every),
        budget: clamp(saved.budget, 200, 3000, DEFAULTS.budget),
        freshGuard: clamp(saved.freshGuard, 0, 20, DEFAULTS.freshGuard),
        contextTurns: clamp(saved.contextTurns, 6, 400, DEFAULTS.contextTurns),
        mode: ['turn', 'worldbook', 'off'].includes(saved.mode) ? saved.mode : DEFAULTS.mode,
        gate: GATES.includes(saved.gate) ? saved.gate : DEFAULTS.gate,
        minOverlap: clamp(saved.minOverlap, 1, 8, DEFAULTS.minOverlap),
        maxEntries: clamp(saved.maxEntries, ENTRIES_MIN, ENTRIES_MAX, DEFAULTS.maxEntries),
        dedupe: saved.dedupe !== false,
        askNames: saved.askNames !== false,
        skipLedger: saved.skipLedger !== false,
        showRecallLine: saved.showRecallLine !== false,
      }
    } catch { /* 用默认值 */ }
    return globals
  }

  /** 这一局实际生效的设置：真实本局覆盖盖在全局默认上。 */
  async function settingsFor(gameId) {
    let per = {}
    try { per = (await tavern.getGameSettings({ gameId, raw: true })) || {} } catch { /* 旧版本没有这一项 */ }
    return {
      on: per.on !== false,
      tidyOn: per.tidyOn !== undefined ? per.tidyOn === true : globals.tidyOn,
      every: clamp(per.every, 4, 30, globals.every),
      budget: clamp(per.budget, 200, 3000, globals.budget),
      freshGuard: clamp(per.freshGuard, 0, 20, globals.freshGuard),
      contextTurns: clamp(per.contextTurns, 6, 400, globals.contextTurns),
      mode: per.mode || globals.mode,
      gate: GATES.includes(per.gate) ? per.gate : globals.gate,
      minOverlap: clamp(per.minOverlap, 1, 8, globals.minOverlap),
      maxEntries: clamp(per.maxEntries, ENTRIES_MIN, ENTRIES_MAX, globals.maxEntries),
      dedupe: per.dedupe !== undefined ? per.dedupe === true : globals.dedupe,
      askNames: per.askNames !== undefined ? per.askNames === true : globals.askNames,
      skipLedger: per.skipLedger !== undefined ? per.skipLedger === true : globals.skipLedger,
      showRecallLine: per.showRecallLine !== undefined ? per.showRecallLine === true : globals.showRecallLine,
    }
  }

  async function gauge(gameId) {
    const hit = gauges.get(gameId)
    if (hit) return hit
    let loaded = null
    try { loaded = await tavern.readGameData({ gameId }) } catch { /* 按新局开始 */ }
    const value = loaded && typeof loaded === 'object' ? loaded : {}
    value.seen = Array.isArray(value.seen) ? value.seen.slice(0, 300) : []
    gauges.set(gameId, value)
    return value
  }

  let flushQueued = new Map()
  async function flush(gameId) {
    const value = gauges.get(gameId)
    if (!value) return
    const pending = flushQueued.get(gameId) || Promise.resolve()
    const next = pending.then(() => persist(() => tavern.saveGameData({ gameId, data: value }))).catch(() => { /* 下次再写 */ })
    flushQueued.set(gameId, next)
    return next
  }

  /**
   * 这一轮为止，模型已经没有原文的最后一轮。三个上限取最小的那个：
   * 整理过的水位（再新的都没写过条目）、模型大概还记得的窗口（归卷水位可以放宽它）、
   * 以及最近几轮的保险。归卷之后水位直接抬到最新一轮。
   */
  function coveredThrough(state, settings, turn) {
    const now = turn ?? 1
    const inContext = Math.max(1, now - settings.contextTurns) - 1
    const line = Math.max(state.coveredThrough ?? 0, inContext)
    return Math.min(state.tidiedThrough ?? 0, line, Math.max(0, now - settings.freshGuard - 1))
  }

  /** 读当前生效的簿子：按轮快照优先，找不到退回整局镜像。 */
  async function readBook(gameId, turn) {
    contexts.delete(gameId)
    const cached = books.get(gameId)
    if (cached && cached.turn === turn) return cached
    const state = await gauge(gameId)
    const start = Math.min(turn, state.bookTurn ?? turn)
    for (let jump = 0, at = start; jump < WALK_JUMPS; jump++, at -= WALK_STEP) {
      if (at < 1) break
      let record = null
      try { record = await tavern.readTurnData({ gameId, turn: at }) } catch { break }
      const book = record?.data?.book
      if (Array.isArray(book)) {
        const value = { turn, entries: book, at: record.turn, by: record.data.by, model: record.data.model }
        books.set(gameId, value)
        return value
      }
      if (at === 1) break
    }
    // 整局镜像不随剧情线走：只有它写于这一轮或更早时才敢用，否则就是把回退掉的簿子捡回来。
    const mirrorTurn = state.mirror?.turn ?? 0
    const mirror = Array.isArray(state.mirror?.entries) && mirrorTurn <= turn ? state.mirror.entries : []
    const value = { turn, entries: mirror, at: mirror.length ? mirrorTurn : 0, mirror: mirror.length > 0 }
    books.set(gameId, value)
    // 剧情往回走过：整理水位退回还认得的最后一份快照，那段剧情重新排进待整理队列。
    if ((state.tidiedThrough ?? 0) > value.at) state.tidiedThrough = value.at
    if (state.seen?.length && value.entries.length) {
      const alive = new Set(value.entries.map(entry => entry.id))
      const kept = state.seen.filter(id => alive.has(id))
      if (kept.length !== state.seen.length) { state.seen = kept; await flush(gameId) }
    }
    return value
  }

  async function writeBook(gameId, turn, textVersion, entries, meta = {}) {
    lifetime.signal.throwIfAborted()
    const book = cleanBook(entries)
    const fitted = fitSnapshot(book, meta.max ?? ENTRIES_MAX)
    const data = {
      book: fitted.entries, by: meta.by ?? 'tidy', model: meta.model ?? null,
      turns: meta.turns ?? 0, at: new Date().toISOString(), bytes: fitted.bytes,
    }
    try {
      await persist(() => tavern.saveTurnData({ gameId, turn, ...(textVersion ? { textVersion } : {}), data }))
    } catch (error) {
      // 版本已经换掉（回退、重新生成）：这份结果不该写进当前剧情线，丢掉就是对的。
      if (error?.code === 'TAVERN_PLUGIN_STALE_VERSION') return { ok: false, reason: '剧情已经改写，这次整理没有写入' }
      throw error
    }
    const state = await gauge(gameId)
    state.bookTurn = turn
    state.mirror = { entries: fitted.entries, turn, at: data.at }
    state.lastWrite = { turn, by: data.by, bytes: fitted.bytes, at: data.at }
    await flush(gameId)
    lifetime.signal.throwIfAborted()
    books.set(gameId, { turn, entries: fitted.entries, at: turn, by: data.by })
    try {
      await tavern.publishState({ gameId, name: 'book', data: { turn, at: data.at, by: data.by, total: fitted.entries.length } })
    } catch { /* 面板没开 */ }
    return { ok: true, bytes: fitted.bytes, total: fitted.entries.length }
  }

  /** 取这几轮的原文：玩家说了什么 + 角色写了什么。 */
  async function turnTexts(gameId, from, to) {
    const out = []
    for (let turn = from; turn <= to; turn++) {
      const reply = await tavern.getTurn({ gameId, turn })
      if (!reply || !String(reply.text || '').trim()) continue
      let input = ''
      try { input = (await tavern.getRequestContext({ gameId, turn }))?.input || '' } catch { /* 没有留档 */ }
      out.push({ turn, user: String(input || '').slice(0, 4000), reply: String(reply.text).slice(0, 8000), textVersion: reply.textVersion })
    }
    return out
  }

  async function nextStoryTurn(gameId, from, head, signal) {
    for (let start = from; start <= head; start += HISTORY_PAGE) {
      signal.throwIfAborted()
      const history = await tavern.getHistory({ gameId, from: start, to: Math.min(head, start + HISTORY_PAGE - 1) })
      if (history.length) return Math.min(...history.map(reply => reply.turn))
    }
    return null
  }

  const hasMember = typeof tavern.member === 'function'
  const memberPass = new Map()

  /**
   * 喊模型整理一次，交回 notes（没有可用结果时为 null）。两个出口：工具 `memory_submit` 的
   * 结构化参数（首选），或回复正文里的 <记忆条目> 块（模型没走工具时兜底）。
   */
  async function askPass({ gameId, entries, turns, range, latest, signal, askNames = true }) {
    let playerName = '你'
    if (askNames) {
      try { playerName = (await tavern.getPlayerName({ gameId }))?.playerName || playerName } catch { /* 用通用称呼 */ }
    }
    signal.throwIfAborted()
    const { system, user } = tidyPrompt({ playerName, entries, turns, range, latest, askNames })
    const work = { gameId, prompt: `${system}\n\n${user}`, ...(signal ? { signal } : {}) }

    const sink = { notes: null }
    const take = args => {
      signal.throwIfAborted()
      sink.notes = notesFrom(args && args.arguments !== undefined ? args.arguments : args) ?? sink.notes
    }
    const finish = result => {
      if (!sink.notes) sink.notes = parseEntries(typeof result === 'string' ? result : String(result?.text ?? ''))
      return sink.notes
    }
    if (hasMember) {
      memberPass.set(gameId, take)
      try { return finish(await tavern.runTask({ ...work, member: 'memorist' })) } finally { memberPass.delete(gameId) }
    }
    return finish(await tavern.runTask({
      ...work,
      tools: [{
        name: 'memory_submit',
        description: '把这几轮里整理出的记忆条目交上来。每条要带 when（故事里的时间）和 dialog（关键原话，最多 3 条）；同一件事沿用原标题（会整条替换）；已经不成立的写进 removed。没有新的就交空数组。',
        parameters: SUBMIT_SCHEMA,
        execute: async context => { take(context); return { ok: true } },
      }],
      ...(caps.taskHistoryRecall === 1 ? { historyRecall: await anchorOf(gameId) } : {}),
    }))
  }

  async function anchorOf(gameId) {
    try {
      const state = await tavern.getTurnState({ gameId })
      return state?.turn && state.textVersion ? { turn: state.turn, textVersion: state.textVersion } : undefined
    } catch { return undefined }
  }

  if (hasMember) {
    // 常驻成员：系统提示词与工具表固定，每轮只递一张工单，尽量吃它自己的会话缓存。
    tavern.member({
      name: 'memorist', title: '记忆员',
      system: '你在帮一部长篇互动小说整理「记忆簿」。每次收到一张工单，里面是一段剧情原文和现有条目的标题。'
        + '把以后可能用得上的具体事实记成一条条，每条带 when（故事里的时间）和 dialog（谁说了哪句原话，最多 3 条），'
        + '只用 memory_submit 交卷，不要续写剧情、不要评论、不要输出别的内容。'
        + '同一件事沿用原标题；已经不成立的放进 removed。不记数值、不记文风。',
      tools: [{
        name: 'memory_submit',
        description: '把这张工单里整理出的记忆条目交上来，每条带 when（故事里的时间）与 dialog（关键原话，最多 3 条）。',
        parameters: SUBMIT_SCHEMA,
        execute: async context => {
          // 成员的工具表是全剧共用的，运行时要按 gameId 找回这一次整理的答案收集器。
          lifetime.signal.throwIfAborted()
          const take = memberPass.get(context?.gameId) || memberPass.get([...memberPass.keys()][0])
          take?.(context)
          return { ok: true }
        },
      }],
    })
  }

  /**
   * 整理一次。`upTo` 是这次整理到的最后一轮。落后太多时先补最早的没读过的那段
   * （一次读一窗，剩下的下一轮接着补，免得中间那段永远没进簿子）；
   * 从没整理过的长篇则先读最近这段，让面板马上有东西可看。
   */
  async function runTidy({ gameId, turn, textVersion, force = false, upTo = null, signal = null }) {
    signal = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
    signal.throwIfAborted()
    if (running.has(gameId)) return { ok: false, reason: '这一轮已经在整理了' }
    running.add(gameId)
    try {
      const settings = await settingsFor(gameId)
      if (!settings.on) return { ok: false, reason: '这一局关着记忆簿' }
      if (!force && !settings.tidyOn) return { ok: false, reason: '没有开启边玩边整理' }
      const state = await gauge(gameId)
      const head = upTo ?? turn ?? 0
      const since = state.tidiedThrough ?? 0
      if (head - since < (force ? 1 : settings.every)) return { ok: false, reason: '才过了 ' + (head - since) + ' 轮，还没到 ' + settings.every + ' 轮' }
      const window = Math.min(WINDOW_MAX, Math.max(4, settings.every))
      const behind = head - since
      const latest = since === 0 && behind > window * 2
      const from = latest ? Math.max(1, head - window + 1) : since + 1
      const to = Math.min(head, from + window - 1)
      let turns = await turnTexts(gameId, from, to)
      if (!turns.length && to < head) {
        // 重生成会消耗宿主轮号。先确认旧窗口没有正文，再从下一个真实剧情轮开始读一窗。
        const next = await nextStoryTurn(gameId, from, head, signal)
        if (next !== null && next > to) turns = await turnTexts(gameId, next, Math.min(head, next + window - 1))
      }
      if (!turns.length) return { ok: false, reason: '这几轮读不到正文' }
      const range = { from: turns[0].turn, to: turns.at(-1).turn }
      const book = await readBook(gameId, turn ?? head)
      const started = Date.now()
      const notes = await askPass({ gameId, entries: book.entries, turns, range, latest, signal, askNames: settings.askNames })
      signal.throwIfAborted()
      if (!notes) return { ok: false, reason: '模型没有交回条目', turns: [range.from, range.to] }
      const merged = mergeEntries(book.entries, notes, { locate: placeEntries(turns, range), max: settings.maxEntries, dedupe: settings.dedupe })
      const written = await writeBook(gameId, turn ?? head, textVersion, merged, { by: force ? 'manual' : 'tidy', model: notes.model ?? null, turns: behind, max: settings.maxEntries })
      if (!written.ok) return { ok: false, reason: written.reason }
      state.tidiedThrough = Math.max(state.tidiedThrough ?? 0, range.to)
      state.stats = { ...(state.stats || {}), tidies: (state.stats?.tidies ?? 0) + 1, lastMs: Date.now() - started }
      await flush(gameId)
      return { ok: true, from: range.from, to: range.to, total: written.total, bytes: written.bytes, ms: Date.now() - started }
    } finally {
      running.delete(gameId)
    }
  }

  // —— 注入：本轮的往事 ——
  tavern.turnSection({
    name: 'recall',
    position: 'after',
    ...(caps.scriptLibrary >= 1 ? { writingReference: true } : {}),
    async text({ gameId, turn, input }) {
      const settings = await settingsFor(gameId)
      if (!settings.on || settings.mode !== 'turn') return ''
      const state = await gauge(gameId)
      const book = await readBook(gameId, turn ?? 1)
      const covered = coveredThrough(state, settings, turn)
      if (!book.entries.length) return ''   // 水位 0 时只有固定和玩家写的条目能过筛，交给 book.mjs 判
      const focus = await focusText(gameId, turn, input)
      const picked = recallEntries(book.entries, {
        coveredThrough: covered, seen: new Set(state.seen ?? []),
        scanText: input || '', focusText: focus, budget: settings.budget,
        gate: settings.gate, minOverlap: settings.minOverlap,
      })
      const blob = settings.skipLedger ? await contextBlob(gameId, turn) : ''
      const kept = blob ? picked.filter(entry => !alreadyCovered(entry, blob)) : picked
      if (!kept.length || lifetime.signal.aborted) return ''
      // 归卷之后重新允许召回（这些条目又要从上下文里消失了）；没归卷前一轮带过就不再带。
      const ids = new Set([...(state.seen ?? []), ...kept.map(entry => entry.id)])
      state.seen = [...ids].slice(-300)
      await flush(gameId)
      if (lifetime.signal.aborted) return ''
      // 浏览器侧的正文脚注是同步渲染的，所以这里用 publishState 推最新一份（不是队列，只留最新）
      if (kept.length) {
        try { await tavern.publishState({ gameId, name: 'recall', data: { turn, titles: kept.map(entry => entry.title) } }) }
        catch { /* 宿主不认就当没有脚注 */ }
      }
      return lifetime.signal.aborted ? '' : memoryText(kept)
    },
  })

  const contexts = new Map()   // gameId -> { turn, blob }

  /**
   * 酒馆这一轮已经给正文模型看过的其它上下文（台账、摘要、世界书、别的插件段落），
   * 归一成一段文字。读的是上一轮实际发出的请求留档：本轮的段落这时还没建好。
   * 读不到就返回空串，等于不去重，绝不拦召回。
   */
  async function contextBlob(gameId, turn) {
    const at = Math.max(1, (turn ?? 1) - 1)
    const hit = contexts.get(gameId)
    if (hit && hit.turn === at) return hit.blob
    let blob = ''
    try {
      const frame = await tavern.getRequestContext({ gameId, turn: at })
      blob = (frame?.sections || [])
        .filter(section => !(section.origin === 'plugin' && section.name === 'recall'))
        .map(section => String(section.text || '')).join('\n')
    } catch { /* 没有留档就不去重 */ }
    const value = { turn: at, blob: blob.replace(/\s+/g, '').toLowerCase() }
    contexts.set(gameId, value)
    return value.blob
  }

  /** 条目的正文已经在台账/摘要里出现过（取前 40 字比对），就不再重复带。 */
  function alreadyCovered(entry, blob) {
    if (!blob) return false
    const needle = String(entry.text || '').replace(/\s+/g, '').toLowerCase().slice(0, 40)
    return needle.length >= 12 && blob.includes(needle)
  }

  async function focusText(gameId, turn, input) {
    let previous = ''
    try { previous = String((await tavern.getTurn({ gameId, turn: Math.max(1, (turn ?? 1) - 1) }))?.text || '') } catch { /* 只按本轮输入 */ }
    return `${input || ''}\n${previous.slice(-2000)}`
  }

  // 簿子也可以交给酒馆自己的世界书召回（关键词激活、常驻、冷却都复用本体）。
  if (typeof tavern.worldbookEntries === 'function') {
    tavern.worldbookEntries({
      name: 'memory-book',
      async entries({ gameId, turn }) {
        const settings = await settingsFor(gameId)
        if (!settings.on || settings.mode !== 'worldbook') return []
        const book = await readBook(gameId, turn ?? 1)
        return lifetime.signal.aborted ? [] : toWorldbookEntries(book.entries)
      },
    })
  }

  // 归卷时提醒摘要别把具体事实抹掉；归卷完补一次整理，并把「模型已经没有原文」的水位抬上去。
  if (typeof tavern.compactionSection === 'function') {
    tavern.compactionSection({
      name: 'memory-book',
      async text({ gameId }) {
        const { on } = await settingsFor(gameId)
        return on && !lifetime.signal.aborted ? '摘要请保留具体事实：人物身份与关系的变化、说过的关键原话、约定与承诺、物品的来历与去向、地点的既定设定。这些以后要拿来核对前后一致。' : ''
      },
    })
  }

  if (typeof tavern.on === 'function') {
    const keep = fn => { try { return fn() } catch { return null } }
    keep(() => tavern.on('context-compacted', async ({ gameId }) => {
      const settings = await settingsFor(gameId)
      if (!settings.on || lifetime.signal.aborted) return
      const state = await gauge(gameId)
      let head = state.bookTurn ?? 0
      try { head = (await tavern.getTurnState({ gameId }))?.turn ?? head } catch { /* 用旧水位 */ }
      state.coveredThrough = Math.max(state.coveredThrough ?? 0, head)
      books.delete(gameId)
      await flush(gameId)
      if (settings.tidyOn) await runTidy({ gameId, turn: head, upTo: head, force: true }).catch(() => null)
    }))
    // 剧情改写：快照指针和缓存都要作废，下一次读重新沿当前剧情线找。
    keep(() => tavern.on('story-rewound', ({ gameId }) => { books.delete(gameId); gauges.delete(gameId); contexts.delete(gameId) }))
  }
  if (typeof tavern.onTimelineChanged === 'function') {
    try { tavern.onTimelineChanged(({ gameId }) => { books.delete(gameId) }) } catch { /* 旧版本 */ }
  }
  if (typeof tavern.onGameRemoved === 'function') {
    try { tavern.onGameRemoved(({ gameId }) => { books.delete(gameId); gauges.delete(gameId) }) } catch { /* 旧版本 */ }
  }

  // —— 每轮的整理任务：接在酒馆自己的结算后面，走常驻成员 ——
  if (typeof tavern.settlementTask === 'function') {
    tavern.settlementTask({
      name: 'tidy', title: '整理记忆簿', phase: 'after', ...(hasMember ? { member: 'memorist' } : {}),
      async run({ gameId, turn, textVersion, signal }) {
        return await runTidy({ gameId, turn, textVersion, signal })
      },
    })
  }

  // 手动整理入口已统一整合进右侧栏「记忆簿」状态卡与面板，通过 callHost('dsh-tavern-memory-book/tidy') 触发，
  // 不再单独注册 manualTask，避免状态页拆出孤立的「插件任务 → 现在整理记忆」区块。

  // —— 面板要的东西 ——
  async function snapshot(gameId) {
    const settings = await settingsFor(gameId)
    const state = await gauge(gameId)
    let head = { turn: state.bookTurn ?? 0, textVersion: null }
    try {
      const live = await tavern.getTurnState({ gameId })
      if (live?.turn) head = { turn: live.turn, textVersion: live.textVersion ?? null }
    } catch { /* 还没有开局 */ }
    const book = await readBook(gameId, head.turn || 1)
    return {
      turn: head.turn, textVersion: head.textVersion,
      entries: book.entries, fromMirror: book.mirror === true, writtenAt: book.at,
      coveredThrough: coveredThrough(state, settings, head.turn),
      tidiedThrough: state.tidiedThrough ?? 0, seen: (state.seen ?? []).length,
      settings, member: hasMember, mode: settings.mode, declared,
      stats: bookStats(book.entries, { coveredThrough: coveredThrough(state, settings, head.turn), budget: settings.budget, every: settings.every }),
    }
  }

  const handle = async (path, fn) => {
    if (typeof tavern.handle !== 'function') return
    try { tavern.handle(`${PLUGIN}/${path}`, fn) } catch { /* 同名已注册 */ }
  }

  handle('list', async ({ gameId }) => await snapshot(gameId))

  handle('patch', async ({ gameId, op, entry, id }) => {
    const page = await snapshot(gameId)
    if (!page.turn) throw new Error('先开始一局再来改记忆簿')
    let entries = page.entries.slice()
    if (op === 'add' || op === 'update') {
      const raw = { ...(op === 'update' ? entries.find(item => item.id === (id || entry?.id)) : {}), ...entry }
      const clean = cleanEntry({ ...raw, edited: true, from: entry?.from ?? page.turn, to: entry?.to ?? entry?.from ?? page.turn })
      if (!clean) throw new Error('标题和正文都不能空着')
      const at = op === 'update' ? entries.findIndex(item => item.id === (id || entry?.id)) : -1
      if (at >= 0) entries[at] = { ...clean, id: entries[at].id, pinned: entries[at].pinned }
      else entries.push(clean)
    } else if (op === 'remove') {
      entries = entries.filter(item => item.id !== id)
    } else if (op === 'pin') {
      entries = entries.map(item => item.id === id ? { ...item, pinned: !item.pinned } : item)
    } else if (op === 'clearSeen') {
      const state = await gauge(gameId)
      state.seen = []
      await flush(gameId)
      return { ok: true, total: entries.length }
    } else {
      throw new Error('不认得的记忆簿操作：' + op)
    }
    const written = await writeBook(gameId, page.turn, page.textVersion, entries, { by: 'player' })
    if (!written.ok) throw new Error(written.reason || '这一轮的正文已经改写，没有写进去')
    return { ok: true, total: written.total }
  })

  // 面板的「查原文」：条目的出处那一轮，玩家说了什么、角色写了什么。
  handle('source', async ({ gameId, turn }) => {
    const at = clamp(turn, 1, 100000, 0)
    if (!at) throw new Error('这一条没有标出处轮次')
    let reply = null, input = ''
    try { reply = await tavern.getTurn({ gameId, turn: at }) } catch { /* 读不到 */ }
    try { input = (await tavern.getRequestContext({ gameId, turn: at }))?.input || '' } catch { /* 没有留档 */ }
    if (!reply && !input) throw new Error('第 ' + at + ' 轮的正文读不到（可能被回退或删除）')
    return { turn: at, user: String(input || '').slice(0, 1200), reply: String(reply?.text || '').slice(0, 1600) }
  })

  handle('export', async ({ gameId, kind = 'silly' }) => {    const page = await snapshot(gameId)
    if (kind === 'worldbook') return { json: JSON.stringify({ entries: toWorldbookEntries(page.entries) }, null, 2) }
    return { json: JSON.stringify(toSillyWorld(page.entries, '记忆簿'), null, 2) }
  })

  // 面板上的设置：读与写的都是「全局默认」；这一局的覆盖在本局设置里，插件没有写它的公开接口。
  // 写进来的值先夹进合法区间、枚举认不认就整项丢掉，免得存一个只有默认值能救的脏值。
  const sanitize = patch => {
    const out = {}
    for (const [key, value] of Object.entries(patch || {})) {
      if (!Object.hasOwn(DEFAULTS, key)) continue
      if (typeof DEFAULTS[key] === 'boolean') { out[key] = value === true; continue }
      if (key === 'gate') { if (GATES.includes(value)) out[key] = value; continue }
      if (key === 'mode') { if (['turn', 'worldbook', 'off'].includes(value)) out[key] = value; continue }
      if (key === 'maxEntries') { out[key] = clamp(value, ENTRIES_MIN, ENTRIES_MAX, DEFAULTS[key]); continue }
      const range = { every: [4, 30], budget: [200, 3000], freshGuard: [0, 20], contextTurns: [6, 400], minOverlap: [1, 8] }[key]
      out[key] = range ? clamp(value, range[0], range[1], DEFAULTS[key]) : value
    }
    return out
  }

  handle('settings', async ({ gameId, patch }) => {
    const cleanPatch = patch && typeof patch === 'object' ? sanitize(patch) : null
    const updated = Boolean(cleanPatch && Object.keys(cleanPatch).length > 0)
    if (updated) {
      const saved = (await tavern.readPluginData().catch(() => null)) || {}
      const next = { ...saved, ...cleanPatch }
      await persist(() => tavern.savePluginData({ data: next })).catch(() => null)
    }
    await loadGlobals()   // 数值在 loadGlobals 里统一夹到合法区间，写进去什么都能纠正回来
    if (updated && gameId) {
      try {
        await tavern.publishState({ gameId, name: 'book', data: { by: 'settings', at: new Date().toISOString() } })
      } catch { /* 状态卡或面板未挂载 */ }
    }
    let perGame = {}
    try { perGame = (await tavern.getGameSettings({ gameId, raw: true })) || {} } catch { /* 没有这一局 */ }
    return { globals, perGame, declared, page: gameId ? await snapshot(gameId) : null }
  })

  handle('tidy', async ({ gameId }) => {
    const page = await snapshot(gameId)
    if (!page.turn) throw new Error('先开始一局再来整理')
    const result = await runTidy({ gameId, turn: page.turn, textVersion: page.textVersion, force: true, upTo: page.turn })
    if (!result.ok) throw new Error(result.reason || '这次没有整理成功')
    return result
  })

  if (typeof tavern.gameSettings === 'function') {
    try {
      tavern.gameSettings({
        title: '记住旧剧情', present: ({ gameId }) => settingsFor(gameId), fields: [
          { key: 'on', type: 'boolean', label: '在本局整理和提醒', description: '关掉后暂停本局的整理和提醒，保留已记下的条目。整个插件可在「设置 → 酒馆插件」停用。', default: true },
          { key: 'tidyOn', type: 'boolean', label: '边玩边记', description: '每过几轮让模型自己整理一次，会花后台模型的额度。关掉就只靠你手动点。', default: true },
          { key: 'every', type: 'number', label: '隔几轮记一次', description: '越小记得越勤、花的额度越多。4–30 轮。', min: 4, max: 30, default: 8 },
          { key: 'budget', type: 'number', label: '每次最多提醒多少字', description: '一轮里塞回给模型的旧事最多多少字。', min: 200, max: 3000, step: 100, default: 1200 },
          { key: 'freshGuard', type: 'number', label: '刚说过的不算旧事', description: '最近这几轮模型肯定还记得，不用再提醒它。', min: 0, max: 20, default: 4 },
          { key: 'contextTurns', type: 'number', label: '模型大概还记得最近多少轮', description: '比这更早的剧情按「原文已经没了」处理，才需要提醒。酒馆归卷一次后会自动放宽。', min: 6, max: 400, default: 12 },
          { key: 'maxEntries', type: 'number', label: '最多记多少条', description: '超了先删没钉住、没改过的最早一条。', min: 40, max: 160, step: 20, default: 160 },
          { key: 'gate', type: 'select', label: '什么时候提醒', default: 'smart', options: [
            { value: 'smart', label: '旧事按记录提醒，我写过的随时' },
            { value: 'strict', label: '只有钉住的随时提醒' },
            { value: 'all', label: '只要沾边就提醒（可能重复）' },
          ] },
          { key: 'minOverlap', type: 'number', label: '靠字面猜的灵敏度', description: '这一轮没直接提到名字时，字面像不像也算相关。数字大更准、更少打扰。', min: 1, max: 8, default: 3 },
          { key: 'dedupe', type: 'boolean', label: '同一件事不记两份', description: '模型换了说法重写同一件事时，认成同一条覆盖掉。', default: true },
          { key: 'skipLedger', type: 'boolean', label: '台账里有的不重复提醒', description: '酒馆自己的台账、摘要已经写着同样内容的，就不再带一遍。', default: true },
          { key: 'askNames', type: 'boolean', label: '写条目时用你的名字', description: '把「你」换成玩家名，条目更贴卡。关掉少一次读取。', default: true },
          { key: 'mode', type: 'select', label: '提醒怎么送过去', default: 'turn', options: [
            { value: 'turn', label: '随这一轮带上（不动缓存）' },
            { value: 'worldbook', label: '交给酒馆的世界书规则' },
            { value: 'off', label: '只记不提醒' },
          ] },
        ],
      })
      declared.gameSettings = { ok: true, fields: 13 }
    } catch (error) {
      declared.gameSettings = { ok: false, error: String(error?.message || error) }
    }
  } else {
    declared.gameSettings = { ok: false, error: '宿主没有 gameSettings 接口，只有全局默认可改' }
  }
  ctx.effect?.(() => async () => {
    lifetime.abort()
    await Promise.allSettled(writes)
  }, 'memory-book: stop work and finish started writes')
  loadGlobals()
}
