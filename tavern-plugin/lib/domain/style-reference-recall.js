export function formatStyleReference(excerpt) {
  if (!excerpt?.trim()) return ''
  return '<文风参考>\n模仿以下文风。\n\n' + excerpt + '\n</文风参考>'
}

export function createStyleReferenceRecall({ readBindings, cardPathOf, readHistory, searchSource }) {
  async function resolveTurnSection({ gameId, turn, storyTurn = turn, input = '', signal } = {}) {
    if (signal?.aborted) return null
    const [bindings, cardPath] = await Promise.all([
      readBindings(),
      gameId ? cardPathOf(gameId) : null
    ])
    if (signal?.aborted) return null
    const boundSource = cardPath && Object.prototype.hasOwnProperty.call(bindings.cards, cardPath)
      ? bindings.cards[cardPath]
      : ''
    const followGlobal = cardPath ? boundSource === 'global' : true
    const source = followGlobal
      ? (bindings.global.enabled ? bindings.global.source : '')
      : (typeof boundSource === 'string' ? boundSource : '')
    if (!source || signal?.aborted) return null
    const effectiveTurn = Number(storyTurn) || 0
    const previous = effectiveTurn > 1 && gameId
      ? await readHistory(gameId, Math.max(1, effectiveTurn - 12), effectiveTurn - 1)
      : []
    if (signal?.aborted) return null
    const query = [String(input || '').slice(0, 1200), (previous.at(-1)?.text || '').slice(-800)].join('\n').slice(0, 2000)
    const book = await searchSource({ path: source, query, limit: 1, selection: 'best-match' })
    const excerpt = book?.chunks?.[0]?.text
    if (!excerpt || signal?.aborted) return null
    const current = await readBindings()
    if (signal?.aborted) return null
    const currentBound = cardPath && Object.prototype.hasOwnProperty.call(current.cards, cardPath)
      ? current.cards[cardPath]
      : ''
    if (currentBound !== boundSource) return null
    if (followGlobal && (!current.global.enabled || current.global.source !== source)) return null
    const text = formatStyleReference(excerpt)
    if (!text) return null
    return {
      owner: 'dsh-tavern',
      name: 'style-reference',
      position: 'after',
      writingReference: true,
      text
    }
  }

  return { resolveTurnSection }
}
