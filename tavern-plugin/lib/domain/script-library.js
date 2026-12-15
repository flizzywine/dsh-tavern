import { createHash } from 'node:crypto'
import { chatHistoryScriptText } from './chat-history-import.js'
import { bm25Scores, buildBm25Index, tokenizeBigram } from './bm25.js'
import { isBinaryMediaResourcePath, normalizeResourcePath } from './file-resources.js'
import { registerWeakMemoryTrimmer } from './memory-budget.js'
import { scriptChapters } from './script-chapters.js'
import { prepareTextImport } from './text-resource-import.js'

const DEFAULT_LIST_CONCURRENCY = 6
const SUMMARY_CACHE_LIMIT = 512

const contentHashes = new WeakMap()

function hashSource(source) {
  const cached = contentHashes.get(source)
  if (cached) return cached
  const hash = createHash('sha256')
  for (const chunk of source.chunks || []) {
    hash.update(String(chunk.text ?? ''))
    hash.update('\0')
  }
  const digest = hash.digest('hex').slice(0, 16)
  contentHashes.set(source, digest)
  return digest
}

function bestMatchingChunk(chunks, scores) {
  let highestScore = -Infinity
  const ties = []
  for (const chunk of chunks) {
    const score = scores?.[chunk.order] ?? 0
    if (score < highestScore || !chunk.text.trim()) continue
    if (score > highestScore) {
      highestScore = score
      ties.length = 0
    }
    ties.push(chunk)
  }
  return ties.length ? [ties[Math.floor(Math.random() * ties.length)]] : []
}

export function createScriptLibrary({ fileResources, readScript, version, listConcurrency = DEFAULT_LIST_CONCURRENCY }) {
  const searchIndexes = new WeakMap()
  const summaryCache = new Map()
  const concurrency = Number.isInteger(listConcurrency) ? Math.max(1, Math.min(16, listConcurrency)) : DEFAULT_LIST_CONCURRENCY
  registerWeakMemoryTrimmer(summaryCache, target => target.clear())

  function rememberSummary(path, stamp, summary) {
    if (!stamp) return
    summaryCache.delete(path)
    summaryCache.set(path, { stamp, summary })
    while (summaryCache.size > SUMMARY_CACHE_LIMIT) {
      summaryCache.delete(summaryCache.keys().next().value)
    }
  }

  function prepareScriptImport(payload) {
    const prepared = prepareTextImport(payload, '剧本文件为空')
    if (/\.jsonl$/i.test(prepared.name)) {
      return { ...prepared, text: chatHistoryScriptText(prepared.originalText ?? prepared.text) }
    }
    return prepared
  }
  async function importScript(cardPath, payload) {
    const prepared = prepareScriptImport(payload)
    await fileResources.importBoundScript(cardPath, prepared)
    const script = await readScript(cardPath)
    return { path: script.path, title: script.title, sourceChars: script.sourceChars, chunkSize: 500, chunkCount: script.chunks.length, importedAt: Date.now() }
  }
  async function bindScript(cardPath, materialPath) {
    await fileResources.bindMaterial(cardPath, materialPath)
    const script = await readScript(cardPath)
    return { path: script.path, title: script.title, sourceChars: script.sourceChars, chunkSize: 500, chunkCount: script.chunks.length }
  }
  async function deleteScript(cardPath) {
    await fileResources.unbindMaterial(cardPath)
    return { unbound: true }
  }
  // ---------- 剧本（可独立保存，也可与人物卡一对一绑定） ----------
  async function readSource(sourcePath) {
    return readScript(normalizeResourcePath(sourcePath, 'source'))
  }
  async function listSourceTitles() {
    return (await fileResources.list('source'))
      .filter(path => !isBinaryMediaResourcePath(path))
      .map(path => ({ path, title: path.split('/').pop() }))
  }
  async function listSources() {
    const titles = await listSourceTitles()
    const activePaths = new Set(titles.map(item => item.path))
    for (const cachedPath of summaryCache.keys()) {
      if (!activePaths.has(cachedPath)) summaryCache.delete(cachedPath)
    }
    const results = new Array(titles.length)
    let cursor = 0
    const workerCount = Math.min(concurrency, titles.length)
    async function worker() {
      while (cursor < titles.length) {
        const index = cursor++
        const { path, title } = titles[index]
        try {
          const stamp = typeof version === 'function' ? await version(path).catch(() => '') : ''
          if (stamp) {
            const cached = summaryCache.get(path)
            if (cached && cached.stamp === stamp) {
              rememberSummary(path, stamp, cached.summary)
              results[index] = cached.summary
              continue
            }
          }
          const source = await readSource(path)
          if (!source) { results[index] = null; continue }
          const summary = {
            path,
            title,
            sourceChars: source.sourceChars,
            chunkCount: source.chunks.length,
            chapterCount: scriptChapters(source).length
          }
          rememberSummary(path, stamp, summary)
          results[index] = summary
        } catch (error) {
          if (error?.code === 'DSH_TAVERN_NON_TEXT_RESOURCE') {
            summaryCache.delete(path)
            results[index] = null
          } else {
            results[index] = { path, title, sourceChars: 0, chunkCount: 0, chapterCount: 0, readError: error?.message || String(error) }
          }
        }
      }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
    return results.filter(Boolean)
  }
  async function searchSource({ path, query, limit, selection }) {
    const source = await readSource(path)
    if (!source) return null
    const { chunks } = source
    const terms = new Set(tokenizeBigram(query).filter(term => !/^\p{Script=Han}$/u.test(term)))
    const bestMatch = selection === 'best-match'
    let scores
    if (terms.size && chunks.length > (bestMatch ? 1 : limit)) {
      let index = searchIndexes.get(source)
      if (!index) {
        index = buildBm25Index(chunks.map(chunk => chunk.text))
        searchIndexes.set(source, index)
      }
      scores = bm25Scores(terms, index)
    }
    let selected
    if (bestMatch) {
      selected = bestMatchingChunk(chunks, scores)
    } else {
      const picks = new Set()
      if (scores) {
        const ranked = chunks.filter(chunk => scores[chunk.order] > 0)
          .sort((a, b) => scores[b.order] - scores[a.order])
        for (const chunk of ranked.slice(0, Math.floor(limit * 0.75) || 1)) picks.add(chunk)
      }
      // Fill remaining slots with excerpts spread across the book, including when the scene shares no keywords.
      const remaining = chunks.filter(chunk => !picks.has(chunk))
      const count = Math.min(remaining.length, limit - picks.size)
      for (let i = 0; i < count; i++) picks.add(remaining[Math.floor((i + 0.5) * remaining.length / count)])
      selected = [...picks]
    }
    return { path: source.path, title: source.title,
      chunks: selected.map(chunk => ({ id: chunk.id, text: chunk.text.trim().slice(0, 1000) })) }
  }
  async function inspectSource({ path }) {
    const source = await readSource(path)
    if (!source) return null
    return {
      path: source.path,
      title: source.title,
      sourceChars: source.sourceChars,
      chunkCount: source.chunks.length,
      chapterCount: scriptChapters(source).length,
      chunkSize: source.chunkSize || 500,
      contentHash: hashSource(source)
    }
  }
  async function readSourceRange({ path, start = 0, count = 8 }) {
    const source = await readSource(path)
    if (!source) return null
    const totalChunks = source.chunks.length
    const safeStart = Math.max(0, Math.min(totalChunks, start))
    const slice = source.chunks.slice(safeStart, safeStart + count)
    return {
      path: source.path,
      title: source.title,
      sourceChars: source.sourceChars,
      totalChunks,
      start: safeStart,
      nextStart: safeStart + slice.length,
      hasMore: safeStart + slice.length < totalChunks,
      chunks: slice.map(chunk => ({
        id: chunk.id,
        order: chunk.order,
        text: chunk.text.trim().slice(0, 1600)
      }))
    }
  }
  async function importSource(payload) {
    const prepared = prepareScriptImport(payload)
    const sourcePath = await fileResources.importText('source', prepared)
    const record = await readSource(sourcePath)
    return { path: sourcePath, title: record.title, sourceChars: record.sourceChars, chunkCount: record.chunks.length, importedAt: Date.now() }
  }

  return { importScript, bindScript, deleteScript, readSource, listSources, listSourceTitles, searchSource, inspectSource, readSourceRange, importSource }
}
