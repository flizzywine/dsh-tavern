import { createPromptEntrySearch, promptEntryShelf } from './prompt-entry-catalog.js'
import { GALGAME_STYLE_PRESETS, resolveStylePreset } from './prompt-presets.js'

const string = { type: 'string' }
export const findImageAssets = {
  name: 'find_image_assets',
  description: '按需查当前卡人物与服装、画风、本地视觉词条（visual）或本局历史插图（history）。历史可查“最近”、第几轮、画面关键词或图片 ID，返回提示词记录。一次可查多项。',
  parameters: {
    type: 'object', additionalProperties: false, required: ['queries'],
    properties: { queries: { type: 'array', minItems: 1, maxItems: 4, items: {
      type: 'object', additionalProperties: false, required: ['kind', 'query'],
      properties: { kind: { type: 'string', enum: ['character', 'style', 'visual', 'history'] }, query: string,
        after: { type: 'integer', minimum: 1, description: '查人物时可提供目标段号，优先返回该段已登记的舞台穿着。' } },
    } } },
  },
}

const normalize = value => String(value ?? '').trim().toLowerCase()

// Only convert clear format mismatches. Mixed-mode workflows already accept both.
export function needsMaterialRewrite(text, mode) {
  if (mode === 'natural' || mode === 'structured') {
    const parts = text.split(/[,，、]/u)
    return /\b[a-z]+_[a-z_]+\b/i.test(text) || (parts.length > 1 && parts.every(part =>
      part.trim() && part.trim().split(/\s+/u).length <= 5 && !/[.!?。！？]/u.test(part)))
  }
  return mode === 'tags' && (/[。！？]|[.!?](?:\s|$)/u.test(text) || text.trim().split(/\s+/u).length >= 9 && !text.includes(','))
}
function words(value) {
  return (normalize(value).match(/[a-z0-9_-]+|[\p{Script=Han}]+/gu) ?? []).flatMap(word =>
    /^[a-z0-9_-]+$/.test(word) || word.length < 2 ? [word] : Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2)))
}

const searchable = (names, detail, value) => ({ names: names.map(normalize), detail: normalize(detail), value })

function rank(rows, value) {
  const query = normalize(value)
  const terms = [...new Set(words(query))]
  if (!terms.length) return []
  // Keep the best five in input order on ties. Large common-name matches need no full sort.
  const best = []
  for (const { names, detail, value } of rows) {
    let score = names.includes(query) ? 100 : names.some(name => name.includes(query)) ? 24 : 0
    for (const term of terms) {
      if (names.some(name => name.includes(term))) score += 4
      if (detail.includes(term)) score++
    }
    if (!score || (best.length === 5 && score <= best[4].score)) continue
    const at = best.findIndex(row => row.score < score)
    best.splice(at < 0 ? best.length : at, 0, { value, score })
    if (best.length > 5) best.pop()
  }
  return best.map(row => row.value)
}

export function createStoryImageAssets({ definitions, config, paragraphs, outfitsFor, wearing, styleLocked = false, promptMode, entryGroups = [],
  history, allowHistoryReference = false }) {
  const availableImages = new Set()
  const styles = (config.stylePresets || []).filter(row => row?.id && row.enabled !== false)
  for (const preset of GALGAME_STYLE_PRESETS) {
    const id = 'builtin:' + preset.id
    if (!styles.some(style => style.id === id)) styles.push(resolveStylePreset(config, id, 'story'))
  }
  const knownStyle = id => !styleLocked && styles.find(row => row.id === id)
  let visualSearch, styleRows

  // A history update publishes a new character array. Reuse aliases and face text
  // between tool calls, but always ask the stage about the requested paragraph.
  let indexedCharacters, rows
  function characterIndex(characters) {
    if (characters === indexedCharacters) return rows
    rows = characters.filter(row => row.enabled !== false).map(row => {
      const aliases = String(row.match || '').split(/[,，、\n]/).map(name => name.trim()).filter(Boolean).slice(0, 6)
      const face = String(row.imagePrompt ?? row.traits?.face ?? '').slice(0, 320)
      return searchable([row.id, row.name, ...aliases], face, { row, aliases, face })
    })
    indexedCharacters = characters
    return rows
  }

  async function lookup(args) {
    if (!Array.isArray(args?.queries) || !args.queries.length || args.queries.length > 4) throw Error('一次可提供 1–4 条查询')
    let scoped
    return Promise.all(args.queries.map(async item => {
      const { kind, query, after } = item ?? {}
      if (typeof query !== 'string' || !query.trim() || query.length > 120) return { error: '关键词需为 1–120 字' }
      if (kind === 'history') {
        const matches = history?.(query.trim()) || []
        if (allowHistoryReference) for (const job of matches) availableImages.add(job.id)
        return { kind, query, matches, canReference: allowHistoryReference }
      }
      if (kind === 'visual') {
        if (!visualSearch) {
          const story = normalize(paragraphs.map(row => row.text).join('\n'))
          const visual = promptEntryShelf(config.promptEntries || []).filter(entry => entry.injection === 'guidance'
            && (!entryGroups.length || entryGroups.includes('') || entryGroups.includes(normalize(entry.group)))
            && !(entry.exclude || []).some(term => story.includes(normalize(term)))
            && (entry.all || []).every(term => story.includes(normalize(term))))
          visualSearch = createPromptEntrySearch(visual)
        }
        const matches = visualSearch(query, { limit: 12 })
        const format = promptMode === 'structured' ? 'natural' : promptMode
        const queryKey = normalize(query)
        const fit = entry => Number(normalize(entry.title) === queryKey) * 2 + Number(entry.format === format)
        return { kind, query, matches: matches.sort((a, b) => fit(b) - fit(a)).slice(0, 5)
          .map(({ id, title, group, format, content }) => ({ id, title, group, format, content: content.slice(0, 480) })) }
      }
      if (kind === 'style' && styleLocked) return { kind, query, matches: [], note: '本次画风已指定' }
      if (kind === 'style') {
        styleRows ??= styles.map(row => searchable([row.id, row.name], row.artist,
          { id: row.id, name: row.name, hint: String(row.artist ?? '').slice(0, 160), current: row.id === config.activePreset }))
        return { kind, query, matches: rank(styleRows, query) }
      }
      if (kind !== 'character') return { error: 'kind 可填 character、style、visual 或 history' }
      const paragraph = after === undefined ? null : paragraphs.find(row => row.para === after)
      if (after !== undefined && !paragraph) return { error: 'after 应为当前正文的段号' }
      scoped ??= definitions()
      const people = characterIndex(scoped.characters)
      const matches = rank(people, query).map(({ row, aliases, face }) => ({
        id: row.id, name: row.name, aliases, face, current: row.current?.outfit || '', hasReference: Boolean(row.referenceImage?.id),
        outfits: outfitsFor(row, scoped).filter(o => o.enabled !== false).slice(0, 8)
          .map(o => ({ id: o.id, name: o.name, hasReference: Boolean(o.characterOutfitImage?.id || o.referenceImage?.id) })),
      }))
      if (paragraph && matches.length && wearing) {
        try {
          const worn = await wearing(paragraph, matches.map(item => item.id))
          for (const row of matches) if (worn?.[row.id]) row.outfitAtParagraph = worn[row.id]
        } catch {
          return { kind, query, after, matches, note: '暂时无法读取目标段的舞台穿着，已返回人物库的当前穿着和可选服装' }
        }
      }
      return { kind, query, ...(paragraph && { after }), matches }
    }))
  }
  return { lookup, knownStyle, styles, canReference: id => availableImages.has(id) }
}

export function searchStoryImages(recentJobs, gameId, turn, query) {
  if (!gameId || !Number.isSafeInteger(Number(turn)) || Number(turn) < 1) return []
  const needle = normalize(query)
  const round = needle.match(/^第?\s*(\d+)\s*轮?$/)
  const prompt = job => String(job.params?.rawTag || job.params?.tag || job.positive || '')
  const matches = recentJobs(job => {
    if (job.gameId !== gameId || !job.turn || job.turn > turn || job.source === 'card' || job.trashedAt
      || !job.file || !job.byteLength || job.state !== 'done') return false
    if (round) return Number(round[1]) === job.turn
    return needle === '最近' || needle === 'recent' || job.id === needle
      || [job.label, prompt(job), job.params?.artist, job.promptTemplate?.name].some(value => normalize(value).includes(needle))
  }, 5)
  return matches.map(job => ({
    id: job.id, turn: job.turn, parentJobId: job.parentJobId, label: job.label,
    prompt: prompt(job).slice(0, job.id === needle ? 2400 : 320), style: String(job.params?.artist || '').slice(0, 240),
    references: job.referenceSnapshot?.references?.map(ref => ({ index: ref.index, label: ref.label })),
  }))
}

export function readStoryDrawing(input, read, assets) {
  if (!assets) return read(input)
  const { styleId, historyReference, ...drawing } = typeof input === 'string' ? JSON.parse(input) : input ?? {}
  const plan = read(drawing)
  if (historyReference !== undefined) {
    const { id, purpose } = historyReference || {}
    if (!assets.canReference(id) || !['人物特征', '服装', '画风', '构图'].includes(purpose)) {
      throw new Error('请先查 history，使用 canReference 为真时返回的图片 ID，并指定人物特征、服装、画风或构图')
    }
    plan.call.historyReference = { id, purpose }
  }
  if (styleId !== undefined) {
    const style = typeof styleId === 'string' && assets.knownStyle(styleId.trim())
    if (style) plan.call.styleId = style.id
    else plan.styleFallback = true
  }
  return plan
}
