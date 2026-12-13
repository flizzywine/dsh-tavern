// 记忆簿的纯逻辑：条目模型、合并与保护、出处定位、召回打分、注入文本。
// 原作者：DSH Tavern 社区群友 | 开源协议：AGPL-3.0-only
// 簿子每写一次存一份完整快照，挂在「第几轮的哪一版正文」上，所以回退、重新生成、
// 分叉都跟着剧情线走，插件自己不管时间线。这个文件不含宿主调用，可以单独跑测试。
import { randomUUID } from 'node:crypto'

/** 四类条目，模型的写法与页面显示同名。 */
export const KINDS = ['person', 'event', 'thing', 'promise']
export const KIND_LABELS = Object.freeze({ person: '人物', event: '事件', thing: '物品与地点', promise: '约定与伏笔' })
const KIND_WORDS = [
  [/^(人物|角色|人)$/, 'person'],
  [/^(事件|经历|经过|事)$/, 'event'],
  [/^(物品与地点|物品和地点|物品|地点|场所|道具|物|地)$/, 'thing'],
  [/^(约定与伏笔|约定和伏笔|约定|伏笔|承诺|悬念|线索)$/, 'promise'],
]
const REMOVE_WORD = /^(删除|删去|移除|作废)$/

// 一条快照要放进宿主的 64 KB 按轮数据上限：160 条 × 320 字约 52 KB。
export const MAX_ENTRIES = 160
export const TITLE_MAX = 40
export const TEXT_MAX = 320
export const KEYS_MAX = 12
export const WHEN_MAX = 24
export const DIALOG_MAX = 3
export const SAID_MAX = 80
export const WHO_MAX = 16
/** 一轮最多召回几条。 */
export const RECALL_MAX = 6
/** 一条快照的序列化字节上限，超了先丢未固定、未编辑的老条目。 */
export const SNAPSHOT_BYTES = 52 * 1024

export const newId = () => 'm' + randomUUID().slice(0, 12)
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const norm = value => String(value ?? '').replace(/\s+/g, '').toLowerCase()
const titleKey = norm
const splitKeys = text => String(text ?? '')
  .split(/[,，、;；/]/)
  .map(key => key.replace(/[「」『』“”"]/g, '').trim())
  .filter(key => key && key.length <= 30)

/** 一条条目应有的形状；标题或正文为空返回 null。 */
export function cleanEntry(raw, { keepId = true } = {}) {
  if (!isObject(raw)) return null
  const title = String(raw.title ?? '').trim().slice(0, TITLE_MAX)
  const text = String(raw.text ?? '').trim().slice(0, TEXT_MAX)
  if (!title || !text) return null
  const keys = [...new Set((Array.isArray(raw.keys) ? raw.keys.map(String) : splitKeys(raw.keys))
    .map(key => key.trim())
    .filter(key => key && key.length <= 30 && titleKey(key) !== titleKey(title)))].slice(0, KEYS_MAX)
  const entry = {
    id: keepId && typeof raw.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : newId(),
    kind: KINDS.includes(raw.kind) ? raw.kind : 'event',
    title, keys, text,
  }
  // 故事内的时间说法（「文化祭前一天傍晚」「第 3 轮」「4 月 14 日夜里」），卡里没有时间线就留空
  const when = String(raw.when ?? '').trim().slice(0, WHEN_MAX)
  if (when) entry.when = when
  // 关键对话：谁说了哪句原话，最多 3 条；这是「交互过程」的骨架，比正文更有用
  const dialog = (Array.isArray(raw.dialog) ? raw.dialog : []).slice(0, DIALOG_MAX)
    .map(item => ({ who: String(item?.who ?? '').trim().slice(0, WHO_MAX), said: String(item?.said ?? '').trim().slice(0, SAID_MAX) }))
    .filter(item => item.who && item.said)
  if (dialog.length) entry.dialog = dialog
  const turn = value => (Number.isInteger(value) && value >= 0 ? value : undefined)
  if (turn(raw.from) !== undefined) entry.from = raw.from
  if (turn(raw.to) !== undefined) entry.to = Math.max(raw.to, entry.from ?? 0)
  if (raw.pinned === true) entry.pinned = true
  // 玩家写过或改过的条目，模型后面再怎么整理都不动它。
  if (raw.edited === true) entry.edited = true
  return entry
}

export const cleanBook = list => (Array.isArray(list) ? list : []).map(entry => cleanEntry(entry)).filter(Boolean)

/** 一条占多少字：标题 + 正文 + 时间 + 关键对话，预算按这个算。 */
export function entrySize(entry) {
  const dialog = (entry.dialog || []).reduce((sum, line) => sum + line.who.length + line.said.length + 4, 0)
  return entry.title.length + entry.text.length + (entry.when?.length || 0) + dialog
}

// 一条的第一行：[类别] 标题 | 关键词，容错模型加的中括号变体、列表符和粗体。
const HEADER = /^(?:[-*>•]\s*)?\**\s*[[【［]\s*([^\]】］]{1,8}?)\s*[\]】］]\s*\**\s*(.*)$/

/**
 * 解析模型写的 <记忆条目> 块（取最后一个）：{ entries, removed }，没有这个块返回 null。
 * 结构化工具（memory_submit）拿不到结果时的兜底，也是卡内脚本能自己写簿的入口。
 */
export function parseEntries(reply) {
  let text = String(reply ?? '')
  const open = text.lastIndexOf('<记忆条目>')
  if (open < 0) return null
  text = text.slice(open + '<记忆条目>'.length)
  const close = text.indexOf('</记忆条目>')
  if (close >= 0) text = text.slice(0, close)
  const entries = [], removed = []
  let current = null
  const finish = () => {
    if (current?.title && current.lines.length) entries.push({ kind: current.kind, title: current.title, keys: current.keys, text: current.lines.join('\n') })
    current = null
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^[.…。、\s]+$/.test(line)) continue
    const header = HEADER.exec(line)
    const word = header?.[1].replace(/\s+/g, '')
    const kind = header && KIND_WORDS.find(([pattern]) => pattern.test(word))?.[1]
    if (kind || (header && REMOVE_WORD.test(word))) {
      finish()
      const [title = '', keys = ''] = header[2].replace(/\*+$/, '').split(/\s*[|｜]\s*/)
      const cleanTitle = title.replace(/^\**|\**$/g, '').trim()
      if (kind) current = { kind, title: cleanTitle.slice(0, TITLE_MAX), keys: splitKeys(keys), lines: [] }
      else if (cleanTitle) removed.push(cleanTitle)
      continue
    }
    if (current) current.lines.push(line.replace(/^[-*•]\s+/, ''))
  }
  finish()
  return { entries, removed }
}

/** 工具提交的 JSON 归一成同一形状的 notes。 */
export function notesFrom(submitted) {
  if (!isObject(submitted)) return null
  const entries = cleanBook(submitted.entries)
  const removed = (Array.isArray(submitted.removed) ? submitted.removed : [])
    .map(title => String(title ?? '').trim().slice(0, TITLE_MAX)).filter(Boolean)
  if (!entries.length && !removed.length) return null
  return { entries, removed }
}

/**
 * 模型整理后的簿子：同标题整条替换（沿用原 id、保留 pinned、不动 edited），新标题追加，
 * removed 里的标题删除。`dedupe` 开着时，正文一模一样的新条目按已有那条处理，不会因为它
 * 换了个标题就存成两条。locate 给改动的条目补出处轮次。超过 max 先丢玩家没有固定、
 * 没有编辑过的最早一条。
 */
export function mergeEntries(entries, notes, { locate = () => ({}), max = MAX_ENTRIES, dedupe = true } = {}) {
  if (!notes) return entries
  const gone = new Set((notes.removed ?? []).map(titleKey))
  const book = entries.filter(entry => entry.edited || !gone.has(titleKey(entry.title)))
  for (const note of notes.entries ?? []) {
    const fresh = cleanEntry({ ...note, from: undefined, to: undefined }, { keepId: false })
    if (!fresh) continue
    let at = book.findIndex(entry => titleKey(entry.title) === titleKey(fresh.title))
    if (at < 0 && dedupe) at = book.findIndex(entry => norm(entry.text) === norm(fresh.text))
    if (at >= 0 && book[at].edited) continue
    const merged = at >= 0 ? { ...book[at], kind: fresh.kind, keys: fresh.keys, text: fresh.text } : fresh
    const found = locate(merged)
    if (found.from !== undefined) Object.assign(merged, { from: found.from, to: found.to })
    if (at >= 0) book[at] = merged
    else book.push(merged)
  }
  while (book.length > max) {
    const drop = book.findIndex(entry => !entry.pinned && !entry.edited)
    book.splice(drop < 0 ? 0 : drop, 1)
  }
  return book
}

/** 条目靠什么被找到：标题和关键词，两个字以上。 */
const keysOf = entry => [entry.title, ...(entry.keys ?? [])].map(key => key.toLowerCase()).filter(key => key.length >= 2)

/** 条目的出处：turns（{turn,user,reply}）里提到它的头一轮和最后一轮；没提到就用给定区间。 */
export function locateEntry(entry, turns, range = null) {
  const keys = keysOf(entry)
  const inRange = range ? turns.filter(item => item.turn >= range.from && item.turn <= range.to) : turns
  const hits = inRange.filter(item => keys.some(key => `${item.user}\n${item.reply}`.toLowerCase().includes(key)))
  if (hits.length) return { from: hits[0].turn, to: hits.at(-1).turn }
  return range ? { from: range.from, to: range.to } : {}
}

/** mergeEntries 的 locate：新条目落在本次读过的那几轮里，已有条目只把 `to` 往后延。 */
export function placeEntries(turns, range) {
  return entry => {
    const found = locateEntry(entry, turns, range)
    if (entry.from === undefined) return found
    return { from: Math.min(entry.from, found.from ?? entry.from), to: Math.max(entry.to ?? entry.from, found.to ?? entry.from) }
  }
}

// 太常见、说不出这段文字在讲什么的双字组合。
const COMMON = new Set('的是 一个 我们 你们 他们 她们 自己 什么 没有 这个 那个 这样 那样 已经 还是 就是 不是 可以 知道 时候 现在 然后 因为 所以 但是 如果 一下 一样 一起 起来 出来 过来 回来 下来 这里 那里 怎么 为什么 不会 不要 一点 有点 觉得 看着 说道 轻轻 微微 似乎 仿佛 只是 还有 一边 声音 目光 眼睛 东西 事情'.split(/\s+/))
const HAN = /[\u3400-\u9fff]/

/** 文本里出现过的汉字双字组合（去掉常见词）。 */
export function bigrams(text) {
  const pairs = new Set()
  const chars = [...String(text ?? '')]
  for (let i = 0; i < chars.length - 1; i++) {
    if (!HAN.test(chars[i]) || !HAN.test(chars[i + 1])) continue
    const pair = chars[i] + chars[i + 1]
    if (!COMMON.has(pair)) pairs.add(pair)
  }
  return pairs
}

/**
 * 这一轮召回哪些条目。默认只召回**从** `coveredThrough` 及以前开始的条目（那一轮起的原文
 * 模型已经看不到了），跳过 `seen` 里带过的。`gate` 决定谁可以不问水位：`smart` 固定的与
 * 玩家写过的、`strict` 只有固定的、`all` 全都放行。排序：固定的在前 → 标题或关键词命中的
 * （命中多者先、新者先）→ 与 focusText 共享至少 `minOverlap` 个少见双字组合的。
 * 字数不超过 budget、条数不超过 max；别的类还有得选时，同一类不超过一半预算。
 */
export function recallEntries(entries, { coveredThrough, seen = new Set(), scanText = '', focusText = '', budget = 1200, max = RECALL_MAX, gate = 'smart', minOverlap = 3 } = {}) {
  const all = Array.isArray(entries) ? entries : []
  if (!all.length) return []
  const floor = Math.max(1, Math.round(Number(minOverlap)) || 3)
  const pool = all.filter(entry => {
    if (seen.has(entry.id)) return false
    if (gate === 'all') return true
    if (entry.pinned) return true
    if (gate === 'smart' && entry.edited) return true
    return (entry.from ?? entry.to ?? 0) <= coveredThrough
  })
  if (!pool.length) return []
  const scan = String(scanText).toLowerCase()
  // 一个双字组合被多少条条目共有：整本都有的组合说明不了其中任何一条。
  const pairsOf = new Map(pool.map(entry => [entry, bigrams(`${entry.title} ${(entry.keys ?? []).join(' ')} ${entry.text}`)]))
  const spread = new Map()
  for (const pairs of pairsOf.values()) for (const pair of pairs) spread.set(pair, (spread.get(pair) ?? 0) + 1)
  const rare = Math.max(1, Math.floor(pool.length * 0.2))
  const focus = bigrams(focusText)
  const scored = pool.map(entry => {
    const hits = keysOf(entry).filter(key => scan.includes(key)).length
    const shared = hits ? 0 : [...pairsOf.get(entry)].filter(pair => focus.has(pair) && spread.get(pair) <= rare).length
    return { entry, hits, shared }
  })
  const ordered = [
    ...scored.filter(item => item.entry.pinned),
    ...scored.filter(item => !item.entry.pinned && item.hits > 0).sort((a, b) => b.hits - a.hits || (b.entry.to ?? 0) - (a.entry.to ?? 0)),
    ...scored.filter(item => !item.entry.pinned && !item.hits && item.shared >= floor).sort((a, b) => b.shared - a.shared),
  ]
  const kinds = new Set(ordered.map(item => item.entry.kind))
  const half = Math.floor(budget / 2)
  const picked = [], perKind = {}
  let used = 0
  for (const { entry } of ordered) {
    const size = entrySize(entry) + 8
    if (picked.length >= max || used + size > budget) continue
    if (!entry.pinned && kinds.size > 1 && (perKind[entry.kind] ?? 0) + size > half) continue
    picked.push(entry)
    used += size
    perKind[entry.kind] = (perKind[entry.kind] ?? 0) + size
  }
  return picked
}

/** 注入本轮的那段文字。 */
export function memoryText(entries) {
  if (!entries.length) return ''
  const line = entry => {
    const head = `【${KIND_LABELS[entry.kind]}｜${entry.title}${entry.when ? '｜' + entry.when : ''}】${entry.text}`
    const dialog = (entry.dialog || []).map(item => `　▸ ${item.who}：「${item.said}」`)
    return [head, ...dialog].join('\n')
  }
  return [
    '以下是更早剧情里和这一轮有关的记忆（那部分对话已经收起，模型看不到原文）。含时间、经过与关键原话，用来保持前后一致，不要复述，也不要提到这份记录。',
    ...entries.map(line),
  ].join('\n')
}

/** 给模型看的现有簿子：人物条目给全文（它们会随剧情被重写），其他只给标题。 */
export function existingNote(entries) {
  const list = Array.isArray(entries) ? entries : []
  if (!list.length) return '记忆簿现在是空的。'
  const people = list.filter(entry => entry.kind === 'person')
  const others = list.filter(entry => entry.kind !== 'person')
  return [
    '记忆簿里已经有这些条目（同一件事沿用原标题，写出来就整条替换；没有变化的不用再写；已经不成立的写一行「[删除] 标题」）：',
    ...people.map(entry => `[人物] ${entry.title} | ${(entry.keys ?? []).join(', ')}${entry.when ? ' | ' + entry.when : ''}\n${entry.text}` +
      (entry.dialog?.length ? '\n' + entry.dialog.map(item => `　▸ ${item.who}：「${item.said}」`).join('\n') : '')),
    others.length ? `其他条目的标题：${others.map(entry => `[${KIND_LABELS[entry.kind]}] ${entry.title}`).join('；')}` : '',
  ].filter(Boolean).join('\n')
}

/** 整理记忆共用的格式说明（{{user}} 由调用方替换成玩家名）。 */
export const FORMAT = `格式：每条第一行是「[类别] 标题 | 关键词 | 时间」，第二行起是正文，正文下面再写关键对话。例如：
[人物] 林雪 | 林雪, 雪儿, 班长 | 文化祭前一天傍晚
学生会长，表面冷淡；在天台承认讨厌被叫"会长"。答应过文化祭后陪{{user}}去看海。
　▸ 林雪：「别叫我会长。」
　▸ {{user}}：「那叫什么。」
[约定] 看海之约 | 看海, 海边, 文化祭 | 文化祭结束后的周末
{{user}}和林雪约好一起去看海，还没有去。
　▸ 林雪：「考完试就去，不许放我鸽子。」

- 类别只用这四种：人物、事件、物品与地点、约定与伏笔。
- 标题简短，一件事一个标题。关键词写这件事以后在对话里会怎么被提到：人名、别名、称呼、地名、物品名，用逗号隔开。
- 第一行第三个竖线后面写**故事里的时间**：日期、节令、当天什么时候（如「4 月 14 日夜里」「文化祭前一天傍晚」「第 3 轮」）。卡里没有时间线就写第几轮，别空着。
- 正文写发生了什么：起因、经过、结果，一两句到一小段，不超过 120 字。
- **关键对话（▸ 开头，最多 3 条）写原话**：谁说了哪一句、{{user}}怎么回的。要挑以后会被拿来核对的那句——定关系的、许下的、翻脸的、交底的话，不要挑寒暄。没有原话可引就整条不写。
- 不要记变量和数值（好感度、金钱、物品数量这些另有记录），不要记文风，不要评论。`

/** 整理请求的工单：读这几轮原文，只交记忆，不续写。 */
export function tidyPrompt({ playerName, entries, turns, range, latest }) {
  const story = turns.map(item => `〔第 ${item.turn} 轮〕\n【${playerName}】${String(item.user).trim()}\n【角色】${String(item.reply).trim()}`).join('\n\n')
  const which = latest
    ? `最近 ${turns.length} 轮（第 ${turns[0]?.turn}–${turns.at(-1)?.turn} 轮）`
    : `第 ${range.from}–${range.to} 轮`
  return {
    system: '你在帮一部长篇互动小说整理「记忆簿」：从剧情原文里把以后可能用得上的具体事实记成一条条，供以后的章节查阅。只整理，不续写，不评论。',
    user: existingNote(entries).replace(/\{\{user\}\}/g, playerName) + '\n\n下面是' + which + '的原文：\n\n<原文>\n' + story + '\n</原文>\n\n把这几轮里以后可能用得上的具体事实用 memory_submit 交上来（没有新的就交空数组）。人物条目按最新情况重写。\n\n' + FORMAT.replace(/\{\{user\}\}/g, playerName),
  }
}

/** memory_submit 的 JSON Schema（工具的参数表）。 */
export const SUBMIT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['entries'],
  properties: {
    entries: {
      type: 'array', maxItems: 40,
      items: {
        type: 'object', additionalProperties: false, required: ['kind', 'title', 'text'],
        properties: {
          kind: { type: 'string', enum: ['person', 'event', 'thing', 'promise'], description: '人物 / 事件 / 物品与地点 / 约定与伏笔' },
          title: { type: 'string', description: '简短标题，一件事一个；同一件事沿用原标题' },
          keys: { type: 'array', maxItems: KEYS_MAX, items: { type: 'string' }, description: '以后会被怎么提到：人名、别名、地名、物品名' },
          when: { type: 'string', maxLength: WHEN_MAX, description: '故事里的时间：日期 / 节令 / 当天什么时候；没有时间线就写第几轮' },
          text: { type: 'string', description: '发生了什么：起因、经过、结果，不超过 120 字' },
          dialog: {
            type: 'array', maxItems: DIALOG_MAX,
            description: '关键原话，最多 3 条，按先后；没有可引的原话就不填',
            items: {
              type: 'object', additionalProperties: false, required: ['who', 'said'],
              properties: {
                who: { type: 'string', maxLength: WHO_MAX, description: '说话的人（名字或称呼，玩家写你）' },
                said: { type: 'string', maxLength: SAID_MAX, description: '那句话的原话' },
              },
            },
          },
        },
      },
    },
    removed: { type: 'array', maxItems: 20, items: { type: 'string' }, description: '已经不成立的条目标题' },
  },
})

/** 快照装不下时先丢未固定、未编辑的最早一条。 */
export function fitSnapshot(entries, max = MAX_ENTRIES) {
  let book = entries.slice()
  const bytes = () => Buffer.byteLength(JSON.stringify(book))
  while (book.length > 1 && (book.length > max || bytes() > SNAPSHOT_BYTES)) {
    const drop = book.findIndex(entry => !entry.pinned && !entry.edited)
    book.splice(drop < 0 ? 0 : drop, 1)
  }
  return { entries: book, bytes: bytes() }
}

/** 簿子并进酒馆自己的世界书召回时用哪种形状（交给 worldbookEntries）。 */
export function toWorldbookEntries(entries) {
  return entries.slice(0, 200).map(entry => ({
    id: entry.id,
    title: `${KIND_LABELS[entry.kind]}｜${entry.title}`,
    keys: entry.keys?.length ? entry.keys : [entry.title],
    content: entry.text,
    ...(entry.pinned ? { constant: true } : {}),
  }))
}

/** 导出成 SillyTavern 世界书 JSON：一条一个条目，钉住的设成常驻。 */
export function toSillyWorld(entries, name = '记忆簿') {
  return {
    name,
    entries: Object.fromEntries(entries.map((entry, index) => [index, {
      uid: index,
      key: [entry.title, ...(entry.keys ?? [])],
      keysecondary: [],
      comment: `${KIND_LABELS[entry.kind]}｜${entry.title}`,
      content: entry.text,
      constant: entry.pinned === true,
      selective: true,
      disable: false,
      order: 100,
      position: 0,
    }])),
  }
}

/** 面板和诊断看的一页摘要。 */
export function bookStats(entries, { coveredThrough = 0, budget = 0, ...rest } = {}) {
  const byKind = Object.fromEntries(KINDS.map(kind => [kind, 0]))
  for (const entry of entries) byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1
  return {
    total: entries.length, byKind,
    pinned: entries.filter(entry => entry.pinned).length,
    edited: entries.filter(entry => entry.edited).length,
    coveredThrough, budget, ...rest,
  }
}
