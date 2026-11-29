import { promptSection } from './prompt-section.js'

function scriptName(title) {
  return '《' + (title || '未命名剧本') + '》'
}

function blockRange(first, last) {
  return first === last ? `第 ${first} 块` : `第 ${first} 至第 ${last} 块`
}

export function scriptExcerptText({ title, totalChunks, chunks, query }) {
  const range = blockRange(chunks[0].number, chunks.at(-1).number)
  const name = scriptName(title)
  const introduction = query ? `在${name}中找到了「${query}」。下面是${range}的原文。`
    : `下面是${name}${range}的原文。`
  const excerpt = chunks.map(chunk => {
    const text = promptSection('script_excerpt', chunk.text)
    return chunks.length === 1 ? text : `第 ${chunk.number} 块\n${text}`
  }).join('\n\n')
  return `${introduction}全本共 ${totalChunks} 块。\n\n${excerpt}`
}

export function scriptPassagesText(chunks) {
  return chunks.map(({ number, text }) => `第 ${number} 段\n${text}`).join('\n\n')
}

export function scriptSearchMissText({ title, query }) {
  return `在${scriptName(title)}中没有找到「${query}」。`
}

export function historicalScriptPassages(text) {
  if (/^第 \d+ 段\n/.test(text)) return text

  // Older saves put the passage number in a preamble and wrapped each excerpt in XML.
  const header = /^(?:下面是《[^\n]*》|在《[^\n]*》中找到了「[\s\S]*?」。下面是)第 (\d+)(?: 至第 \d+)? 块的原文。全本共 \d+ 块。\n\n/.exec(text)
  if (!header) return ''
  const body = text.slice(header[0].length)
  const excerpts = [...body.matchAll(/(?:^|\n\n)(?:第 (\d+) 块\n)?<script_excerpt>\n([\s\S]*?)\n<\/script_excerpt>(?=\n\n第 \d+ 块\n|$)/g)]
  return excerpts.length ? scriptPassagesText(excerpts.map(([, number, text]) => ({ number: number ?? header[1], text }))) : body
}
