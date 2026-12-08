const excerptLength = 6000
const PROSE_BUDGET = 12000
const MIN_EXCERPT_LENGTH = 400
const RECENT_STORY_BUDGET = 24000
const MAX_GUIDE_SECTION_LENGTH = 50000
const MAX_CONTEXT_LENGTH = 80000

const clean = value => typeof value === 'string' ? value.trim() : ''
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const section = (name, text) => `<${name}>\n${text}\n</${name}>`

function describeTurn(turn, text, note) {
  const input = clean(turn.input).slice(0, 400)
  return [`第 ${turn.turn} 轮`, input && '玩家的行动：' + escape(input),
    text && section('正文', escape(text)), note].filter(Boolean).join('\n\n')
}

function excerptOf(row, limit = excerptLength) {
  const prose = clean(row.text)
  if (prose.length <= limit) return describeTurn(row, prose)
  const safeLimit = Math.max(0, limit)
  const head = Math.floor(safeLimit / 3)
  const tail = safeLimit - head
  const body = safeLimit > 0
    ? prose.slice(0, head) + '\n\n（中段略）\n\n' + (tail > 0 ? prose.slice(-tail) : '')
    : '（正文略）'
  return describeTurn(row, body, '需要完整正文时，可以用 tavern_recall_history 查阅这一轮。')
}

function omittedNotice(firstTurn, lastTurn, count) {
  return count === 1
    ? `更早的未读正文（第 ${firstTurn} 轮）因篇幅限制已省略，需要查阅时请用 tavern_recall_history 查阅。`
    : `更早的未读正文（第 ${firstTurn} 至第 ${lastTurn} 轮，共 ${count} 轮）因篇幅限制已省略，需要查阅时请用 tavern_recall_history 按轮次或关键词检索。`
}

function fitTurn(row, proseLimit, maxLength) {
  const initial = excerptOf(row, proseLimit)
  if (initial.length <= maxLength) return initial
  let lo = 0
  let hi = Math.min(proseLimit, clean(row.text).length)
  let best = ''
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const candidate = excerptOf(row, mid)
    if (candidate.length <= maxLength) {
      best = candidate
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  if (best) return best
  const fallback = [`第 ${row.turn} 轮`, '需要完整正文时，可以用 tavern_recall_history 查阅这一轮。'].join('\n\n')
  return fallback.length <= maxLength ? fallback : fallback.slice(0, maxLength)
}

function formatRecentStories(stories, budget) {
  if (!stories?.length || budget <= 0) return ''
  const proseLimit = Math.min(excerptLength, Math.max(MIN_EXCERPT_LENGTH, Math.floor(PROSE_BUDGET / stories.length)))
  const kept = []
  let keptLength = 0
  for (let i = stories.length - 1; i >= 0; i--) {
    const entry = excerptOf(stories[i], proseLimit)
    const nextKeptLength = keptLength + (kept.length ? 2 : 0) + entry.length
    const noticeLength = i > 0 ? omittedNotice(stories[0].turn, stories[i - 1].turn, i).length + 2 : 0
    if (nextKeptLength + noticeLength > budget) break
    kept.push(entry)
    keptLength = nextKeptLength
  }
  if (!kept.length) {
    const omittedCount = stories.length - 1
    const notice = omittedCount > 0 ? omittedNotice(stories[0].turn, stories[omittedCount - 1].turn, omittedCount) : ''
    const available = budget - (notice ? notice.length + 2 : 0)
    const latest = available > 0 ? fitTurn(stories.at(-1), proseLimit, available) : ''
    return [notice, latest].filter(Boolean).join('\n\n').slice(0, budget)
  }
  kept.reverse()
  const omittedCount = stories.length - kept.length
  if (omittedCount > 0) {
    kept.unshift(omittedNotice(stories[0].turn, stories[omittedCount - 1].turn, omittedCount))
  }
  return kept.join('\n\n')
}

function formatGuideQueue(turn, queue, budget) {
  if (!queue?.length) return '目前没有待用的 Guide。'
  const header = `当前待用 ${queue.length} 条（按 1-based 序号依次注入后续轮次；可用 get_guide 查看待用队列或指定 position，用 set_guide 按 position 执行 insert / update / remove，或 append 追加、replace 整体替换）：`
  const lines = [header]
  let used = header.length
  for (let index = 0; index < queue.length; index++) {
    const line = `${index + 1}. [预计第 ${turn + index + 1} 轮] ${escape(queue[index])}`
    const remaining = queue.length - index
    const tailNotice = `（其余 ${remaining} 条已省略，请用 get_guide 查看完整待用队列。）`
    const nextLength = used + 1 + line.length + (remaining > 1 ? 1 + tailNotice.length : 0)
    if (nextLength > budget) {
      lines.push(tailNotice)
      break
    }
    lines.push(line)
    used += 1 + line.length
  }
  return lines.join('\n')
}

export function formatDirectorOpening({ setting, discussions }) {
  const discussion = discussions.map(({ question, reply }) => {
    const questionText = clean(question).slice(0, 350)
    const replyText = clean(reply).slice(0, 550)
    return [questionText && '玩家：' + escape(questionText), replyText && '导演：' + escape(replyText)]
      .filter(Boolean).join('\n')
  }).filter(Boolean).join('\n\n')
  return {
    prefix: section('故事设定', setting || '本局暂无固定故事设定。'),
    context: discussion ? section('此前导演对话', discussion) : ''
  }
}

export function formatDirectorContext({ turn, stories, queue, changedPast }) {
  const headerParts = [
    turn > 0 ? `剧情目前到第 ${turn} 轮。` : '剧情刚开始。',
    changedPast && '正文经历了回退或改写，请以当前版本为准。'
  ].filter(Boolean)
  const guideSection = section('Guide队列', formatGuideQueue(turn, queue, MAX_GUIDE_SECTION_LENGTH))
  const fixedLength = section('本局资料', [...headerParts, guideSection].join('\n\n')).length
  const storyWrapperLength = '\n\n'.length + section('最近正文', '').length
  const storyBudget = Math.min(RECENT_STORY_BUDGET, Math.max(0, MAX_CONTEXT_LENGTH - fixedLength - storyWrapperLength))
  const recentStories = formatRecentStories(stories, storyBudget)
  return section('本局资料', [
    ...headerParts,
    recentStories && section('最近正文', recentStories),
    guideSection
  ].filter(Boolean).join('\n\n'))
}
