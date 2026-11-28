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

export function scriptSearchMissText({ title, query, from, to }) {
  const range = from && to ? blockRange(from, to) : ''
  return `在${scriptName(title)}${range}中没有找到「${query}」。`
}

export function scriptEndText(title, totalChunks) {
  return `${scriptName(title)}到第 ${totalChunks} 块就结束了。`
}
