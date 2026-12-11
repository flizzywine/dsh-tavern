const STYLE_REFERENCE_POSITIONS = new Set(['after', 'before', 'last'])

export function normalizeStyleReferenceInjection(value) {
  if (value === undefined || value === null || value === '') return 'after'
  if (typeof value === 'string' && STYLE_REFERENCE_POSITIONS.has(value)) return value
  return null
}

function selectInlineExcerpt(rawText, query) {
  const trimmed = String(rawText || '').trim()
  if (!trimmed) return ''
  if (trimmed.length <= 1200) return trimmed
  const blocks = trimmed.split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
  const chunks = []
  let current = ''
  for (const block of blocks) {
    if (!current) current = block
    else if (current.length + 2 + block.length <= 900) current += '\n\n' + block
    else { chunks.push(current); current = block }
  }
  if (current) chunks.push(current)
  if (!chunks.length) return trimmed.slice(0, 1000)
  if (chunks.length === 1) return chunks[0].slice(0, 1000)
  const q = String(query || '').trim()
  if (!q) return chunks[0].slice(0, 1000)
  const terms = new Set()
  for (let i = 0; i < q.length - 1; i++) {
    const bg = q.slice(i, i + 2).trim()
    if (bg.length === 2) terms.add(bg)
  }
  let best = chunks[0], bestScore = -1
  for (const chunk of chunks) {
    let score = 0
    for (const term of terms) if (chunk.includes(term)) score += 1
    if (score > bestScore) { bestScore = score; best = chunk }
  }
  return best.slice(0, 1000)
}

export function formatStyleReference(excerpt) {
  if (!excerpt?.trim()) return ''
  return '<文风参考>\n模仿以下文风。\n\n' + excerpt + '\n</文风参考>'
}

export function createStyleReferenceRecall({ readBindings, cardPathOf, readHistory, searchSource, sessionSourceOf }) {
  async function resolveTurnSection({ gameId, turn, storyTurn = turn, input = '', signal } = {}) {
    if (signal?.aborted) return null
    const sessionOverride = gameId && typeof sessionSourceOf === 'function' ? await sessionSourceOf(gameId) : undefined
    let source = ''
    let inlineText = null
    let position = 'after'
    let hasSourceOverride = false
    let bindings = null
    let cardPath = null
    let boundSource = ''
    let followGlobal = false
    if (typeof sessionOverride === 'string') {
      hasSourceOverride = true
      source = sessionOverride
    } else if (sessionOverride && typeof sessionOverride === 'object') {
      const normalizedPos = normalizeStyleReferenceInjection(sessionOverride.injection)
      if (normalizedPos) position = normalizedPos
      if (typeof sessionOverride.text === 'string') {
        hasSourceOverride = true
        inlineText = sessionOverride.text
      } else if (typeof sessionOverride.source === 'string') {
        hasSourceOverride = true
        source = sessionOverride.source
      }
    }
    if (!hasSourceOverride) {
      ;[bindings, cardPath] = await Promise.all([
        readBindings(),
        gameId ? cardPathOf(gameId) : null
      ])
      if (signal?.aborted) return null
      boundSource = cardPath && Object.prototype.hasOwnProperty.call(bindings.cards, cardPath)
        ? bindings.cards[cardPath]
        : ''
      followGlobal = cardPath ? boundSource === 'global' : true
      source = followGlobal
        ? (bindings.global.enabled ? bindings.global.source : '')
        : (typeof boundSource === 'string' ? boundSource : '')
    }
    if (inlineText !== null) {
      if (!inlineText.trim() || signal?.aborted) return null
    } else if (!source || signal?.aborted) {
      return null
    }
    const effectiveTurn = Number(storyTurn) || 0
    const previous = effectiveTurn > 1 && gameId
      ? await readHistory(gameId, Math.max(1, effectiveTurn - 12), effectiveTurn - 1)
      : []
    if (signal?.aborted) return null
    const query = [String(input || '').slice(0, 1200), (previous.at(-1)?.text || '').slice(-800)].join('\n').slice(0, 2000)
    let excerpt = ''
    if (inlineText !== null) {
      excerpt = selectInlineExcerpt(inlineText, query)
    } else {
      const book = await searchSource({ path: source, query, limit: 1, selection: 'best-match' })
      excerpt = book?.chunks?.[0]?.text || ''
    }
    if (!excerpt || signal?.aborted) return null
    if (!hasSourceOverride) {
      const current = await readBindings()
      if (signal?.aborted) return null
      const currentBound = cardPath && Object.prototype.hasOwnProperty.call(current.cards, cardPath)
        ? current.cards[cardPath]
        : ''
      if (currentBound !== boundSource) return null
      if (followGlobal && (!current.global.enabled || current.global.source !== source)) return null
    }
    const text = formatStyleReference(excerpt)
    if (!text) return null
    return {
      owner: 'dsh-tavern',
      name: 'style-reference',
      position,
      writingReference: true,
      text
    }
  }

  return { resolveTurnSection }
}
