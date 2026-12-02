// 按章节无损划分剧本/小说全文，按 script 对象 WeakMap 缓存，避免重复扫描。

const CHAPTER_CACHE = new WeakMap()

export const CHAPTER_HEADING_RE = /^(?:第[零一二三四五六七八九十百千万两〇0-9]{1,9}[章节回卷部篇集幕话](?:[\s　:：\-—·.、][^\n]{0,48})?|(?:序章|序言|楔子|引子|尾声|终章|番外|后记)(?:[\s　:：\-—·.、]+[^\n]{0,40})?|(?:Chapter|CHAPTER|Part|PART|Prologue|Epilogue|Volume|VOLUME)\s+[0-9IVXivx]+(?:[\s:：\-—·.][^\n]{0,56})?|#{1,3}\s+\S[^\n]{0,60})$/u

function cleanHeadingTitle(line) {
  return String(line || '').trim().replace(/^#{1,3}\s+/, '').trim()
}

function overlappingChunkSpan(chunkSpans, charStart, charEnd) {
  if (!chunkSpans.length) return { startChunk: 0, endChunk: 0 }
  let startChunk = 0
  let endChunk = 0
  for (const span of chunkSpans) {
    if (span.end <= charStart) continue
    if (span.start >= charEnd) break
    if (!startChunk) startChunk = span.number
    endChunk = span.number
  }
  if (!startChunk) {
    startChunk = chunkSpans[chunkSpans.length - 1].number
    endChunk = startChunk
  }
  return { startChunk, endChunk }
}

/**
 * 将 script 拆分为无损章节数组。未识别出章节标题时返回空数组（调用方按页回退）。
 * 所有章节的 text 直接拼接与原文 100% 一致。
 */
export function scriptChapters(script) {
  if (!script || !Array.isArray(script.chunks) || !script.chunks.length) return []
  const cached = CHAPTER_CACHE.get(script)
  if (cached) return cached

  let fullText = ''
  const chunkSpans = []
  for (let i = 0; i < script.chunks.length; i++) {
    const piece = String(script.chunks[i]?.text ?? '')
    const start = fullText.length
    fullText += piece
    chunkSpans.push({ number: i + 1, start, end: fullText.length })
  }

  // 逐行定位所有章节标题的起始偏移
  const rawMarkers = []
  let pos = 0
  while (pos < fullText.length) {
    let lineEnd = fullText.indexOf('\n', pos)
    const nextPos = lineEnd < 0 ? fullText.length : lineEnd + 1
    if (lineEnd < 0) lineEnd = fullText.length
    const rawLine = fullText.slice(pos, lineEnd).replace(/\r$/, '')
    const trimmed = rawLine.trim()
    if (trimmed && trimmed.length <= 64 && CHAPTER_HEADING_RE.test(trimmed)) {
      rawMarkers.push({ offset: pos, title: cleanHeadingTitle(trimmed) })
    }
    pos = nextPos
  }

  if (!rawMarkers.length) {
    const empty = Object.freeze([])
    CHAPTER_CACHE.set(script, empty)
    return empty
  }

  // 合并相邻空壳标题（例如「第一卷 xxx」紧跟「第一章 yyy」，中间没有正文）到下一章，避免出现空白章
  const markers = []
  for (let i = 0; i < rawMarkers.length; i++) {
    const current = rawMarkers[i]
    const next = rawMarkers[i + 1]
    if (next) {
      const between = fullText.slice(current.offset, next.offset)
      const firstNl = between.indexOf('\n')
      const bodyAfterHeading = firstNl < 0 ? '' : between.slice(firstNl + 1).trim()
      if (!bodyAfterHeading) {
        // 把前一个卷标偏移保留给下一个章节，这样原文一字不丢
        rawMarkers[i + 1] = {
          offset: current.offset,
          title: next.title
        }
        continue
      }
    }
    markers.push(current)
  }

  const slices = []
  if (markers[0].offset > 0 && fullText.slice(0, markers[0].offset).trim()) {
    slices.push({ start: 0, end: markers[0].offset, title: '序言' })
  }
  for (let i = 0; i < markers.length; i++) {
    const start = i === 0 && !slices.length ? 0 : markers[i].offset
    const end = i + 1 < markers.length ? markers[i + 1].offset : fullText.length
    slices.push({ start, end, title: markers[i].title })
  }

  const chapters = slices.map((slice, idx) => {
    const text = fullText.slice(slice.start, slice.end)
    const { startChunk, endChunk } = overlappingChunkSpan(chunkSpans, slice.start, slice.end)
    return Object.freeze({
      index: idx + 1,
      title: slice.title,
      text,
      charCount: text.replace(/\s+/gu, '').length,
      startChunk,
      endChunk
    })
  })

  const frozen = Object.freeze(chapters)
  CHAPTER_CACHE.set(script, frozen)
  return frozen
}
