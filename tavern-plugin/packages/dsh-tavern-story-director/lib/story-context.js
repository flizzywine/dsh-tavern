const excerptLength = 6000
const pageLength = 3000
const clean = value => typeof value === 'string' ? value.trim() : ''
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const section = (name, text) => `<${name}>\n${text}\n</${name}>`

function describeTurn(turn, text, note) {
  const input = clean(turn.input).slice(0, 400)
  return [`第 ${turn.turn} 轮`, input && '玩家的行动：' + escape(input),
    text && section('正文', escape(text)), note].filter(Boolean).join('\n\n')
}

export function formatDirectorContext({ turn, latest, guide, discussions, changedPast }) {
  const prose = clean(latest?.text)
  const excerpt = prose.length > excerptLength
    ? describeTurn(latest, prose.slice(0, 2000) + '\n\n（中段略）\n\n' + prose.slice(-4000), '需要完整正文时，可以调用 read_story 查阅这一轮。')
    : latest ? describeTurn(latest, prose) : '还没有已完成的正文。'
  const discussion = discussions.map(({ question, reply }) => {
    const questionText = clean(question).slice(0, 350)
    const replyText = clean(reply).slice(0, 550)
    return [questionText && '玩家：' + escape(questionText), replyText && '导演：' + escape(replyText)]
      .filter(Boolean).join('\n')
  }).filter(Boolean).join('\n\n')
  return section('本局资料', [
    turn > 0 ? `剧情目前到第 ${turn} 轮。` : '剧情刚开始。',
    changedPast && '正文经历了回退或改写，请以当前版本为准。',
    section('最近正文', excerpt),
    section('当前Guide', guide ? escape(guide) : '目前没有生效的剧情引导。'),
    discussion && section('近期导演对话', discussion)
  ].filter(Boolean).join('\n\n'))
}

export function formatStoryPage(turn, offset) {
  const text = Array.from(clean(turn.text))
  if (offset > 0 && offset >= text.length) return { ok: false, error: '起始位置已经超出这一轮正文。' }
  const next = offset + pageLength
  const note = next < text.length ? `还有后续正文。再次查阅同一轮时，把 offset 设为 ${next}。` : ''
  return section('查阅正文', describeTurn(turn, text.slice(offset, next).join(''), note))
}
