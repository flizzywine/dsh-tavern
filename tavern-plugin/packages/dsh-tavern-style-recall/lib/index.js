export const name = 'dsh-tavern-style-recall'
export const inject = ['tavern']

function formatReference(excerpt) {
  if (!excerpt?.trim()) return ''
  return '<文风参考>\n模仿以下文风。\n\n' + excerpt + '\n</文风参考>'
}

function styleSettings(value) {
  const source = typeof value?.source === 'string' ? value.source : ''
  // A saved model mode must never opt the player into novel excerpts on upgrade.
  return {
    source,
    enabled: Boolean(source) && value?.enabled === true && (value.mode === undefined || value.mode === 'novel')
  }
}

export function cardSource(data, cardId) {
  const source = cardId ? data?.cardSources?.[cardId] : undefined
  // null disables the reference for this card; no entry inherits the global default.
  return source === null || typeof source === 'string' ? source : ''
}

function presentCards(cards, data) {
  return cards.map(({ id, name, fileName }) => ({ id, name, fileName, source: cardSource(data, id) }))
}

export function apply(ctx) {
  if (ctx.tavern.capabilities?.scriptLibrary !== 1) return
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort())
  let globalLifetime = new AbortController()
  let writes = Promise.resolve()
  const readData = () => ctx.tavern.readPluginData()
  const gameCardId = gameId => gameId ? ctx.tavern.getGameCardId({ gameId }) : null
  ctx.tavern.handle(name + '/settings', async () => {
    const [sources, cards, data] = await Promise.all([ctx.tavern.listScriptSources(), ctx.tavern.listCards(), writes.then(readData)])
    return { sources, cards: presentCards(cards, data), settings: styleSettings(data?.settings) }
  })
  ctx.tavern.handle(name + '/card-source', async ({ cardId }) => {
    if (typeof cardId !== 'string' || !cardId) throw new TypeError('请选择人物卡')
    await writes
    return { cardId, source: cardSource(await readData(), cardId) }
  })

  async function requireSource(source) {
    const sources = await ctx.tavern.listScriptSources()
    if (!sources.some(item => item.path === source)) throw new Error('剧本库里已找不到这本小说')
  }

  // Serialize both scopes' read/modify/write against the same document.
  function enqueueSave(update) {
    const save = writes.then(async () => {
      let change
      const nextData = async data => {
        change = await update(data)
        return change.data
      }
      if (typeof ctx.tavern.updatePluginData === 'function') await ctx.tavern.updatePluginData(nextData)
      else await ctx.tavern.savePluginData({ data: await nextData(await readData()) })
      change.afterSave?.()
      return change.result
    })
    writes = save.catch(() => {})
    return save
  }

  ctx.tavern.handle(name + '/save', patch => enqueueSave(async data => {
    const current = styleSettings(data?.settings)
    const { source = current.source, enabled = current.enabled, mode } = patch
    if (typeof source !== 'string' || typeof enabled !== 'boolean') throw new TypeError('请选择参考小说并设置文风参考开关')
    if (mode !== undefined && mode !== 'novel') throw new Error('文风参考只支持从剧本库选段')
    if (source && (enabled || source !== current.source)) await requireSource(source)
    const settings = { source, enabled: enabled && Boolean(source) }
    return { data: { ...data, settings }, result: settings, afterSave() {
      if (current.enabled && !settings.enabled) {
        globalLifetime.abort()
        globalLifetime = new AbortController()
      }
    } }
  }))

  ctx.tavern.handle(name + '/save-card', ({ cardId, source }) => enqueueSave(async data => {
    if (typeof cardId !== 'string' || !cardId || (source !== null && typeof source !== 'string')) throw new TypeError('请选择人物卡和文风参考设置')
    const cards = await ctx.tavern.listCards()
    if (!cards.some(card => card.id === cardId)) throw new Error('人物卡库里已找不到这张卡')
    const cardSources = { ...data?.cardSources }
    if (source) await requireSource(source)
    if (source === '') delete cardSources[cardId]
    else cardSources[cardId] = source
    return { data: { ...data, cardSources }, result: { cardId, source } }
  }))

  ctx.tavern.handle(name + '/save-book-cards', ({ source, add, remove }) => enqueueSave(async data => {
    if (typeof source !== 'string' || !source || !Array.isArray(add) || !Array.isArray(remove) ||
        [...add, ...remove].some(id => typeof id !== 'string' || !id)) throw new TypeError('请选择小说和人物卡')
    const cards = await ctx.tavern.listCards()
    const cardIds = new Set(cards.map(card => card.id))
    if (add.some(id => !cardIds.has(id))) throw new Error('人物卡库里已找不到部分所选人物卡')
    if (add.length) await requireSource(source)

    const cardSources = { ...data?.cardSources }
    // A stale editor cannot remove a card another editor has moved to a different book or turned off.
    for (const id of remove) if (cardSources[id] === source) delete cardSources[id]
    for (const id of add) cardSources[id] = source
    const next = { ...data, cardSources }
    return { data: next, result: { cards: presentCards(cards, next) } }
  }))

  ctx.tavern.turnSection({ name: 'style-reference', writingReference: true, async text({ gameId, turn, storyTurn = turn, input, signal }) {
    if (lifetime.signal.aborted || signal?.aborted) return ''
    await writes
    const globalSignal = globalLifetime.signal
    const [data, cardId] = await Promise.all([readData(), gameCardId(gameId)])
    const boundSource = cardSource(data, cardId)
    if (boundSource === null) return ''
    const settings = styleSettings(data?.settings)
    const source = boundSource || (settings.enabled ? settings.source : '')
    const turnSignal = AbortSignal.any([lifetime.signal, ...(signal ? [signal] : []), ...(boundSource ? [] : [globalSignal])])
    if (!source || turnSignal.aborted) return ''
    const previous = storyTurn > 1
      ? await ctx.tavern.getHistory({ gameId, from: Math.max(1, storyTurn - 12), to: storyTurn - 1 })
      : []
    if (turnSignal.aborted) return ''
    const query = [input.slice(0, 1200), (previous.at(-1)?.text || '').slice(-800)].join('\n').slice(0, 2000)
    const book = await ctx.tavern.searchScriptSource({
      path: source, query, limit: 1, selection: 'best-match'
    })
    const excerpt = book?.chunks[0]?.text
    if (!excerpt || turnSignal.aborted) return ''
    await writes
    const current = await readData()
    if (turnSignal.aborted || cardSource(current, cardId) !== boundSource) return ''
    if (!boundSource) {
      const currentGlobal = styleSettings(current?.settings)
      if (!currentGlobal.enabled || currentGlobal.source !== source) return ''
    }

    return formatReference(excerpt)
  } })
}
