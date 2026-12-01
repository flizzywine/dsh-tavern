const excerptLength = 6000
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
  const head = Math.floor(limit / 3)
  return describeTurn(row, prose.slice(0, head) + '\n\n（中段略）\n\n' + prose.slice(-(limit - head)),
    '需要完整正文时，可以用 tavern_recall_history 查阅这一轮。')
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

export function formatDirectorContext({ turn, stories, queue, usedCount = 0, changedPast }) {
  const limit = Math.min(excerptLength, Math.floor(12000 / Math.max(1, stories.length)))
  const usedHint = usedCount > 0 ? `已用 ${usedCount} 条（可调用 get_guide 查看完整已用与待用列表）。` : ''
  return section('本局资料', [
    turn > 0 ? `剧情目前到第 ${turn} 轮。` : '剧情刚开始。',
    changedPast && '正文经历了回退或改写，请以当前版本为准。',
    stories.length && section('最近正文', stories.map(row => excerptOf(row, limit)).join('\n\n')),
    section('Guide队列', queue?.length
      ? [
          `当前待用 ${queue.length} 条（按 1-based 序号依次注入后续轮次；可用 get_guide 查看已用与待用，用 set_guide 按 position 执行 insert / update / remove，或 append 追加、replace 整体替换）：`,
          ...queue.map((item, index) => `${index + 1}. [预计第 ${turn + index + 1} 轮] ${escape(item)}`),
          usedHint
        ].filter(Boolean).join('\n')
      : (usedHint ? `目前没有待用的 Guide。${usedHint}` : '目前没有待用的 Guide。'))
  ].filter(Boolean).join('\n\n'))
}
