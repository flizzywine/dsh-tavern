import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { bm25Scores, buildBm25Index, tokenizeBigram } from './bm25.js'
import { splitNovelText } from './script-chunks.js'

const MAX_EXTERNAL_FILE_BYTES = 20 * 1024 * 1024
const DEFAULT_SEARCH_LIMIT = 3
const MAX_SEARCH_LIMIT = 8
const DEFAULT_GREP_LIMIT = 5
const MAX_GREP_LIMIT = 15
const DEFAULT_READ_LIMIT = 4
const MAX_READ_LIMIT = 8
const DEFAULT_MAX_CHARS = 1200
const MAX_CHUNK_CHARS = 2400

function str(value) { return typeof value === 'string' ? value : '' }

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback
}

function queryTermsForBm25(query) {
  const all = tokenizeBigram(query)
  if (!all.length) return new Set()
  const filtered = all.filter(term => !/^\p{Script=Han}$/u.test(term))
  return new Set(filtered.length ? filtered : all)
}

function compileGrepMatcher(pattern, { caseSensitive = false, literal = false } = {}) {
  const raw = str(pattern).trim()
  if (!raw) throw new Error('请提供要检索的 pattern（关键词或正则表达式）。')
  if (!literal && raw.length >= 2 && raw.startsWith('/')) {
    const lastSlash = raw.lastIndexOf('/')
    if (lastSlash > 0) {
      const body = raw.slice(1, lastSlash)
      const rawFlags = raw.slice(lastSlash + 1)
      if (/^[gimsuvy]*$/.test(rawFlags)) {
        const flags = rawFlags.replace(/g/g, '') + (caseSensitive || rawFlags.includes('i') ? '' : 'i')
        return new RegExp(body, flags)
      }
    }
  }
  if (literal) {
    const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(escaped, caseSensitive ? '' : 'i')
  }
  try {
    return new RegExp(raw, caseSensitive ? '' : 'i')
  } catch {
    const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(escaped, caseSensitive ? '' : 'i')
  }
}

export function createWorkbenchStyleReference({
  scriptLibrary,
  fileResources,
  resourcesRoot = '',
  readTextFile = null
}) {
  const bm25Cache = new WeakMap()
  const externalCache = new Map()

  function indexForSource(source) {
    let cached = bm25Cache.get(source)
    if (!cached) {
      cached = buildBm25Index((source.chunks || []).map(chunk => chunk.text))
      bm25Cache.set(source, cached)
    }
    return cached
  }

  async function readExternalSource(requestedPath) {
    const trimmed = str(requestedPath).trim()
    if (!trimmed) return null
    let resolved = ''
    if (typeof readTextFile === 'function') {
      const loaded = await readTextFile(trimmed)
      if (!loaded || typeof loaded.text !== 'string') return null
      const chunks = splitNovelText(loaded.text)
      return {
        path: loaded.path || trimmed,
        title: loaded.title || path.basename(loaded.path || trimmed),
        sourceChars: loaded.text.length,
        chunks
      }
    }
    if (path.isAbsolute(trimmed)) {
      resolved = path.resolve(trimmed)
    } else if (resourcesRoot) {
      const root = path.resolve(resourcesRoot)
      const candidate = path.resolve(root, trimmed)
      const rel = path.relative(root, candidate)
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) resolved = candidate
    }
    if (!resolved) return null
    let info
    try { info = await stat(resolved) } catch { return null }
    if (!info.isFile()) return null
    if (info.size > MAX_EXTERNAL_FILE_BYTES) {
      throw new Error(`指定文件超过 20 MB，无法直接作为文风参考读取：${trimmed}`)
    }
    const stamp = `${info.size}:${info.mtimeMs}`
    const cached = externalCache.get(resolved)
    if (cached && cached.stamp === stamp) return cached.source
    const text = await readFile(resolved, 'utf8')
    const chunks = splitNovelText(text)
    const displayPath = resourcesRoot && !path.isAbsolute(trimmed)
      ? path.relative(path.resolve(resourcesRoot), resolved).replace(/\\/g, '/')
      : resolved
    const source = {
      path: displayPath,
      title: path.basename(resolved),
      sourceChars: text.length,
      chunks
    }
    externalCache.set(resolved, { stamp, source })
    if (externalCache.size > 32) {
      externalCache.delete(externalCache.keys().next().value)
    }
    return source
  }

  async function resolveExplicitSource(requestedPath) {
    const trimmed = str(requestedPath).trim()
    if (!trimmed) return null
    try {
      const direct = await scriptLibrary.readSource(trimmed)
      if (direct && Array.isArray(direct.chunks) && direct.chunks.length > 0) return direct
    } catch {
      // Fall through to title match or workspace/external file.
    }
    const titles = await scriptLibrary.listSourceTitles()
    const lower = trimmed.toLowerCase()
    const matched = titles.find(item => item.path.toLowerCase() === lower || item.title.toLowerCase() === lower)
      || titles.find(item => item.title.toLowerCase().includes(lower) || item.path.toLowerCase().includes(lower))
    if (matched) {
      const book = await scriptLibrary.readSource(matched.path)
      if (book && Array.isArray(book.chunks) && book.chunks.length > 0) return book
    }
    return await readExternalSource(trimmed)
  }

  async function resolveBinding(cardPath) {
    const bindings = await fileResources.styleReferenceBindings()
    const targetCard = str(cardPath).trim()
    const cardRaw = targetCard
      ? await fileResources.styleReferenceForCard(targetCard)
      : ''
    const globalEnabled = bindings?.global?.enabled === true
    const globalSource = str(bindings?.global?.source)
    let effectiveSource = ''
    let resolvedFrom = 'none'
    if (cardRaw === 'global') {
      if (globalEnabled && globalSource) {
        effectiveSource = globalSource
        resolvedFrom = 'global-binding'
      }
    } else if (cardRaw) {
      effectiveSource = cardRaw
      resolvedFrom = 'card-binding'
    } else if (globalEnabled && globalSource) {
      effectiveSource = globalSource
      resolvedFrom = 'global-binding'
    }
    return {
      cardPath: targetCard,
      cardBinding: cardRaw,
      global: { enabled: globalEnabled, source: globalSource },
      effectiveSource,
      resolvedFrom
    }
  }

  async function resolveTargetSources({ path: requestedPath, cardPath, scope }) {
    const explicit = str(requestedPath).trim()
    if (explicit) {
      const source = await resolveExplicitSource(explicit)
      if (!source) {
        return { resolvedFrom: 'explicit', sources: [], message: `找不到指定的文风参考文件：${explicit}` }
      }
      return { resolvedFrom: 'explicit', sources: [source], message: '' }
    }
    const forceAll = str(scope).trim().toLowerCase() === 'all'
    if (!forceAll) {
      const binding = await resolveBinding(cardPath)
      if (binding.effectiveSource) {
        const bound = await resolveExplicitSource(binding.effectiveSource)
        if (bound) return { resolvedFrom: binding.resolvedFrom, sources: [bound], message: '' }
      }
    }
    const titles = await scriptLibrary.listSourceTitles()
    if (!titles.length) {
      return { resolvedFrom: 'library-all', sources: [], message: '剧本库中还没有可用的文风参考小说，请先导入或在 path 中指定文件路径。' }
    }
    const loaded = (await Promise.all(titles.map(item => scriptLibrary.readSource(item.path).catch(() => null))))
      .filter(book => book && Array.isArray(book.chunks) && book.chunks.length > 0)
    if (!loaded.length) {
      return { resolvedFrom: 'library-all', sources: [], message: '剧本库中的文件均为空或无法读取。' }
    }
    return { resolvedFrom: 'library-all', sources: loaded, message: '' }
  }

  async function list({ cardPath = '' } = {}) {
    const [binding, sources] = await Promise.all([
      resolveBinding(cardPath),
      scriptLibrary.listSources()
    ])
    return {
      cardPath: binding.cardPath,
      cardBinding: binding.cardBinding,
      effectiveSource: binding.effectiveSource,
      resolvedFrom: binding.resolvedFrom,
      global: binding.global,
      sources: (sources || []).map(item => ({
        path: item.path,
        title: item.title,
        sourceChars: Number(item.sourceChars) || 0,
        chunkCount: Number(item.chunkCount) || 0
      }))
    }
  }

  async function search({ query = '', path: requestedPath = '', cardPath = '', scope = '', limit, maxChars } = {}) {
    const q = str(query).trim()
    if (!q) return { found: false, resolvedFrom: 'none', message: '请提供 query（待比对的文本或场景描述）。', results: [] }
    const topK = clampInt(limit, 1, MAX_SEARCH_LIMIT, DEFAULT_SEARCH_LIMIT)
    const charLimit = clampInt(maxChars, 200, MAX_CHUNK_CHARS, DEFAULT_MAX_CHARS)
    const target = await resolveTargetSources({ path: requestedPath, cardPath, scope })
    if (!target.sources.length) {
      return { found: false, resolvedFrom: target.resolvedFrom, message: target.message, results: [] }
    }
    const terms = queryTermsForBm25(q)
    const candidates = []
    for (const source of target.sources) {
      const chunks = source.chunks || []
      if (!chunks.length) continue
      const scores = terms.size ? bm25Scores(terms, indexForSource(source)) : null
      for (const chunk of chunks) {
        const text = str(chunk.text).trim()
        if (!text) continue
        const score = scores ? Number(scores[chunk.order] || 0) : 0
        if (terms.size && score <= 0) continue
        candidates.push({
          path: source.path,
          title: source.title,
          number: Number(chunk.order) + 1,
          totalChunks: chunks.length,
          score: Math.round(score * 1000) / 1000,
          text: text.slice(0, charLimit)
        })
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.number - b.number)
    let picked = candidates.slice(0, topK)
    // If BM25 had zero lexical overlap (e.g., very abstract query), return evenly spaced samples from the first target source.
    if (!picked.length && target.sources.length) {
      const first = target.sources[0]
      const nonEmpty = (first.chunks || []).filter(chunk => str(chunk.text).trim())
      const sampleCount = Math.min(topK, nonEmpty.length)
      for (let i = 0; i < sampleCount; i++) {
        const chunk = nonEmpty[Math.floor((i + 0.5) * nonEmpty.length / sampleCount)]
        picked.push({
          path: first.path,
          title: first.title,
          number: Number(chunk.order) + 1,
          totalChunks: first.chunks.length,
          score: 0,
          text: str(chunk.text).trim().slice(0, charLimit)
        })
      }
      return {
        found: picked.length > 0,
        resolvedFrom: target.resolvedFrom,
        message: picked.length ? '未找到直接词面重叠的片段，已返回代表性文风样本。' : '未找到可用文风片段。',
        results: picked
      }
    }
    return {
      found: picked.length > 0,
      resolvedFrom: target.resolvedFrom,
      message: '',
      results: picked
    }
  }

  async function grep({ pattern = '', path: requestedPath = '', cardPath = '', scope = '', caseSensitive = false, literal = false, contextChunks = 0, limit, maxChars } = {}) {
    const matcher = compileGrepMatcher(pattern, { caseSensitive: caseSensitive === true, literal: literal === true })
    const topK = clampInt(limit, 1, MAX_GREP_LIMIT, DEFAULT_GREP_LIMIT)
    const ctx = clampInt(contextChunks, 0, 2, 0)
    const charLimit = clampInt(maxChars, 200, MAX_CHUNK_CHARS, DEFAULT_MAX_CHARS)
    const target = await resolveTargetSources({ path: requestedPath, cardPath, scope })
    if (!target.sources.length) {
      return { found: false, resolvedFrom: target.resolvedFrom, message: target.message, totalMatches: 0, results: [] }
    }
    const results = []
    let totalMatches = 0
    for (const source of target.sources) {
      const chunks = source.chunks || []
      for (let idx = 0; idx < chunks.length; idx++) {
        const raw = str(chunks[idx].text)
        const match = matcher.exec(raw)
        if (!match) continue
        totalMatches += 1
        if (results.length >= topK) continue
        const fromIdx = Math.max(0, idx - ctx)
        const toIdx = Math.min(chunks.length - 1, idx + ctx)
        const combined = chunks.slice(fromIdx, toIdx + 1).map(c => str(c.text).trim()).filter(Boolean).join('\n\n')
        results.push({
          path: source.path,
          title: source.title,
          number: idx + 1,
          totalChunks: chunks.length,
          matched: match[0],
          text: combined.slice(0, charLimit)
        })
      }
    }
    return {
      found: results.length > 0,
      resolvedFrom: target.resolvedFrom,
      message: results.length ? '' : `在目标文风参考中未匹配到「${pattern}」。`,
      totalMatches,
      results
    }
  }

  async function read({ path: requestedPath = '', cardPath = '', position = 1, limit, maxChars } = {}) {
    const startPos = clampInt(position, 1, 1000000, 1)
    const count = clampInt(limit, 1, MAX_READ_LIMIT, DEFAULT_READ_LIMIT)
    const charLimit = clampInt(maxChars, 200, MAX_CHUNK_CHARS, DEFAULT_MAX_CHARS)
    const target = await resolveTargetSources({ path: requestedPath, cardPath, scope: '' })
    if (!target.sources.length) {
      return { found: false, resolvedFrom: target.resolvedFrom, message: target.message, path: '', title: '', totalChunks: 0, from: 0, to: 0, chunks: [] }
    }
    const source = target.sources[0]
    const chunks = source.chunks || []
    const slice = chunks.slice(startPos - 1, startPos - 1 + count)
    if (!slice.length) {
      return {
        found: false,
        resolvedFrom: target.resolvedFrom,
        message: `已超出范围（共 ${chunks.length} 段）。`,
        path: source.path,
        title: source.title,
        totalChunks: chunks.length,
        from: 0,
        to: 0,
        chunks: []
      }
    }
    return {
      found: true,
      resolvedFrom: target.resolvedFrom,
      message: '',
      path: source.path,
      title: source.title,
      totalChunks: chunks.length,
      from: startPos,
      to: startPos + slice.length - 1,
      chunks: slice.map(chunk => ({
        number: Number(chunk.order) + 1,
        text: str(chunk.text).trim().slice(0, charLimit)
      }))
    }
  }

  return { list, search, grep, read }
}
