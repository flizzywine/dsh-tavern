import { mergeWorldBooks } from './worldbook-merge.js'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { migrateBubbleBookTitle } from './worldbook-entry-title.js'
import { buildWorldBookPromptLayout } from './worldbook-prompt-layout.js'
import { exportCharacterBook, exportSillyTavernWorldBook, inspectWorldBookDocument, prepareWorldBookImport, updateWorldBookDocument, worldBookDisplayName } from './worldbook-resource.js'
import { freezeJsonProjection, createJsonProjectionCache } from './immutable-json-projection.js'
import { copyJsonTree, normalizeJsonCopy } from './copy-json-tree.js'
import { isImmutableJson } from './freeze-json.js'
import { isMobileRuntime } from './mobile-runtime.js'
import { nativeWorldbookChange, worldbookSourceKey } from './worldbook-write.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : normalizeJsonCopy(value)
}

function embeddedDocument(card) {
  return card && card.character_book && typeof card.character_book === 'object'
    ? card.character_book
    : { name: str(card && card.name) + '世界书', entries: [], extensions: {} }
}

/**
 * Owns world-book identity, storage adapters and card binding semantics.
 * Callers never branch on embedded versus standalone persistence.
 */
export function createWorldBookLibrary(options = {}) {
  const resources = options.resources
  const cards = options.cards
  const normalizePath = options.normalizePath
  const removeStandalone = options.removeStandalone
  const renameStandalone = options.renameStandalone
  const storyGraphs = options.storyGraphs || null
  // Catalog rows are pure functions of one file; the host may memoize them by file revision.
  const summaries = options.summaries || { standalone: (path, compute) => compute(path), card: (cardPath, compute) => compute(cardPath) }
  const templateRecords = createJsonProjectionCache(isMobileRuntime() ? { capacity: 4, maxBytes: 8 * 1024 * 1024 } : undefined), templateSnapshots = new WeakMap()
  const emptyTemplateSnapshot = freezeJsonProjection({ worldName: '', worldbooks: {} })
  if (!resources || !cards || typeof normalizePath !== 'function' || typeof removeStandalone !== 'function') {
    throw new Error('World Book Library 缺少资源、人物卡或路径 adapter')
  }

  function sourceOf(locator) {
    const source = locator && typeof locator === 'object' ? locator : {}
    if (source.kind === 'card') {
      return { kind: 'card', cardPath: normalizePath(source.cardPath, 'card') }
    }
    return { kind: 'standalone', path: normalizePath(source.path, 'worldbook') }
  }

  const mutations = new Map()
  let generationEpoch = randomUUID()
  const sourceGenerations = new Map()

  function sourceGeneration(source) {
    const key = worldbookSourceKey(source)
    return JSON.stringify([key, sourceGenerations.get(key) ?? generationEpoch])
  }

  function retireSource(source) {
    // Track lifecycle changes only. A catalog scan must never evict an edit
    // revision. Rotate the epoch before discarding history so old revisions
    // cannot become valid again when a path falls back to the default.
    const key = worldbookSourceKey(source)
    if (!sourceGenerations.has(key) && sourceGenerations.size >= 1024) {
      generationEpoch = randomUUID()
      sourceGenerations.clear()
    }
    sourceGenerations.set(key, randomUUID())
    forgetPath(source.cardPath || source.path)
  }

  function serializeMutation(work) {
    return (locator, ...args) => {
      const source = sourceOf(typeof locator === 'string' ? { kind: 'standalone', path: locator } : locator)
      const key = worldbookSourceKey(source)
      // A write must be visible to the next read even when the file system
      // reports the same revision for both. Each mutation publishes its own
      // result, so the cache is only refreshed where it changed, not dropped.
      const operation = (mutations.get(key) || Promise.resolve()).catch(() => {}).then(() => work(locator, ...args))
      mutations.set(key, operation)
      const release = () => { if (mutations.get(key) === operation) mutations.delete(key) }
      operation.then(release, release)
      return operation
    }
  }

  function templateRecord(text, source, filename) {
    const key = JSON.stringify([source, filename])
    return templateRecords(key, text, () => {
      let document
      try { document = JSON.parse(text) } catch (error) { throw new Error('世界书工作版 JSON 损坏: ' + error.message) }
      return { source: clone(source), document: exportSillyTavernWorldBook(document),
        view: { displayName: worldBookDisplayName(document, { filename }) } }
    })
  }

  async function readRecord(locator, suppliedCard, templateOnly = false, summaryOnly = false) {
    const source = sourceOf(locator)
    const generation = !templateOnly && !summaryOnly ? sourceGeneration(source) : undefined
    if (source.kind === 'card') {
      const card = suppliedCard ?? await cards.read(source.cardPath)
      if (card === undefined) throw new Error('人物卡不存在: ' + source.cardPath)
      const document = embeddedDocument(card)
      if (templateOnly) return templateRecord(JSON.stringify(document),
        { kind: 'card', cardPath: source.cardPath, cardName: card.name }, card.name)
      return {
        source: { kind: 'card', cardPath: source.cardPath, cardName: card.name },
        generation,
        document,
        view: inspectWorldBookDocument(document, { filename: card.name, summaryOnly })
      }
    }
    const text = await resources.readText(source.path)
    if (text === undefined) throw new Error('世界书不存在: ' + source.path)
    if (templateOnly) return templateRecord(text, source, source.path.split('/').pop())
    let document
    try { document = JSON.parse(text) } catch (error) { throw new Error('世界书工作版 JSON 损坏: ' + error.message) }
    return {
      source,
      generation,
      document,
      view: inspectWorldBookDocument(document, { filename: source.path.split('/').pop(), summaryOnly })
    }
  }

  async function get(locator, { includeGeneration = false } = {}) {
    // Reading a book for display is the same file read the resolver does, so it
    // shares that revision cache: switching sessions or reopening the panel must
    // not re-parse an unchanged document.
    const record = await readSource(sourceOf(locator))
    const view = await forClient(record)
    return includeGeneration ? { ...view, generation: record.generation, document: record.document } : view
  }

  // The view plus the revision a caller can send back to skip the next full read.
  async function forClient(record) {
    return { source: record.source, view: record.view, revision: editRevision(record.generation, record.revision),
      globalEnabled: record.source.kind === 'standalone' && (await globalSources()).some(source => source.path === record.source.path) }
  }

  async function globalSources() { return resources.globalSources ? await resources.globalSources() : [] }

  async function setGlobal(locator, enabled, { lean = false } = {}) {
    const source = sourceOf(locator)
    if (source.kind !== 'standalone') throw new Error('只有独立世界书支持全局生效')
    if (typeof enabled !== 'boolean') throw new Error('全局生效开关必须为布尔值')
    if (!resources.setGlobal) throw new Error('全局世界书存储不可用')
    // The switch writes the binding table, never the book: reuse the parsed record
    // instead of re-reading and re-projecting a multi-megabyte document.
    const record = enabled ? await readSource(source) : null
    await resources.setGlobal(source.path, enabled)
    if (lean === true) {
      const currentRevision = record ? editRevision(record.generation, record.revision) : await revision(source).catch(() => null)
      return { source, revision: currentRevision, globalEnabled: enabled }
    }
    return await get(source)
  }

  // Catalog rows only read identity and counts, so the projection skips the two source
  // copies (`raw`, `rawEntry`) a full view keeps for the editor.
  async function standaloneSummary(path) {
    const record = await readRecord({ kind: 'standalone', path }, undefined, false, true)
    return { path: record.source.path, name: record.view.displayName, entryCount: record.view.entryCount,
      enabledCount: record.view.enabledCount, diagnostics: record.view.diagnostics.length }
  }
  async function cardSummary(cardPath) {
    const card = await cards.read(cardPath)
    if (!card) return { hasBook: false, missing: true }
    if (!card.character_book || typeof card.character_book !== 'object') return { hasBook: false, cardName: str(card.name) }
    const view = inspectWorldBookDocument(card.character_book, { filename: card.name, summaryOnly: true })
    return { hasBook: true, cardName: card.name, name: view.displayName, entryCount: view.entryCount,
      enabledCount: view.enabledCount, diagnostics: view.diagnostics.length }
  }
  // The panel and the switcher may ask for the catalog in the same tick, and a catalog
  // walks every card on disk: concurrent callers share one pass.
  let catalogFlight = null
  function catalog() {
    if (catalogFlight === null) {
      const operation = buildCatalog()
      catalogFlight = operation
      const release = () => { if (catalogFlight === operation) catalogFlight = null }
      operation.then(release, release)
    }
    return catalogFlight
  }
  async function buildCatalog() {
    const globals = new Set((await globalSources()).map(source => source.path))
    const standaloneResults = await Promise.all((await resources.list('worldbook')).map(async function (path) {
      try {
        const generation = sourceGeneration({ kind: 'standalone', path })
        const [summary, metadata] = await Promise.all([
          summaries.standalone(path, standaloneSummary),
          typeof resources.metadata === 'function' ? resources.metadata(path) : null
        ])
        return { row: {
          kind: 'standalone', path: summary.path, name: summary.name, globalEnabled: globals.has(summary.path),
          entryCount: summary.entryCount, enabledCount: summary.enabledCount, diagnostics: summary.diagnostics,
          importedAt: Math.max(0, Number(metadata && metadata.importedAt) || 0),
          updatedAt: Math.max(0, Number(metadata && metadata.updatedAt) || 0),
          revision: editRevision(generation, metadata?.updatedAt),
        } }
      } catch (error) {
        return { diagnostic: { kind: 'standalone', path, message: str(error && error.message || error) } }
      }
    }))
    const embeddedResults = await Promise.all((await cards.listPaths()).map(async function (cardPath) {
      try {
        // A plain card has no embedded book: its summary is the whole answer, and the
        // card metadata probe (readdir + stat on the working copy) is wasted work.
        const summary = await summaries.card(cardPath, cardSummary)
        if (summary.missing) return {}
        // The standalone books this card is bound to: the binding table the book page's
        // card list reads, so a row can say which cards use it.
        const link = { path: cardPath, name: str(summary.cardName), books: standalonePaths(await resources.bindingForCard(cardPath)) }
        if (!summary.hasBook) return { link }
        const generation = sourceGeneration({ kind: 'card', cardPath })
        const metadata = typeof cards.metadata === 'function' ? await cards.metadata(cardPath) : null
        return { link, row: {
          kind: 'card', cardPath, cardName: summary.cardName, name: summary.name,
          entryCount: summary.entryCount, enabledCount: summary.enabledCount, diagnostics: summary.diagnostics,
          importedAt: Math.max(0, Number(metadata && metadata.importedAt) || 0),
          updatedAt: Math.max(0, Number(metadata && metadata.updatedAt) || 0),
          revision: editRevision(generation, metadata?.updatedAt),
        } }
      } catch (error) {
        return { diagnostic: { kind: 'card', path: cardPath, message: str(error && error.message || error) } }
      }
    }))
    const links = embeddedResults.map(function (result) { return result.link }).filter(Boolean)
    const standalone = standaloneResults.map(function (result) { return result.row }).filter(Boolean).map(function (row) {
      return { ...row, boundCards: links.filter(link => link.books.includes(row.path)).map(link => ({ path: link.path, name: link.name })) }
    })
    const embedded = embeddedResults.map(function (result) { return result.row }).filter(Boolean)
    const diagnostics = standaloneResults.concat(embeddedResults).map(function (result) { return result.diagnostic }).filter(Boolean)
    return { standalone, embedded, diagnostics }
  }

  // A binding row needs the source identity and its display name, not the book. Reading
  // through the revision-cached catalog summaries keeps a scan over a full card library
  // from parsing every bound book; a caller that supplies its own `read` (the resolver's
  // per-read cache, a template read) keeps that cache authoritative.
  function cardDescriptor(cardPath, card) {
    if (card === undefined) throw new Error('人物卡不存在: ' + cardPath)
    return { source: { kind: 'card', cardPath, cardName: card.name },
      name: worldBookDisplayName(embeddedDocument(card), { filename: card.name }) }
  }
  async function descriptorOf(source, suppliedCard, read) {
    if (read !== readRecord) {
      const record = await read(source)
      return { source: record.source, name: record.view.displayName }
    }
    if (source.kind === 'card') {
      if (suppliedCard !== undefined) return cardDescriptor(source.cardPath, suppliedCard)
      const summary = await summaries.card(source.cardPath, cardSummary)
      if (summary.hasBook) return { source: { kind: 'card', cardPath: source.cardPath, cardName: summary.cardName }, name: summary.name }
      return cardDescriptor(source.cardPath, await cards.read(source.cardPath))
    }
    const summary = await summaries.standalone(source.path, standaloneSummary)
    return { source: { kind: 'standalone', path: summary.path }, name: summary.name }
  }

  async function binding(cardPath, { card: suppliedCard, read = readRecord } = {}) {
    const normalized = normalizePath(cardPath, 'card')
    const card = suppliedCard ?? await cards.read(normalized)
    if (card === undefined) throw new Error('人物卡不存在: ' + normalized)
    const stored = await resources.bindingForCard(normalized)
    if (stored.kind === 'multiple') {
      const books = await Promise.all(stored.sources.map(async item => {
        const source = sourceOf(item.kind === 'embedded' ? { kind: 'card', cardPath: item.cardPath } : item)
        const kind = source.kind === 'card' ? 'embedded' : 'standalone'
        if (!item.available) return { kind, source, name: '', available: false }
        const descriptor = await descriptorOf(source, source.kind === 'card' && source.cardPath === normalized ? card : undefined, read)
        return { kind, source: descriptor.source, name: descriptor.name, available: true }
      }))
      if (books.length === 0) return { kind: 'none', source: null, name: '', available: true }
      if (books.length === 1) return books[0]
      return { kind: 'multiple', books, source: books[0].source, name: books.map(book => book.name || '世界书不可用').join('、'), available: books.every(book => book.available) }
    }
    if (stored.kind === 'none') return { kind: 'none', source: null, name: '', available: true }
    if (stored.kind === 'standalone') {
      const source = { kind: 'standalone', path: stored.path }
      if (stored.available !== true) return { kind: 'standalone', source, name: '', available: false }
      try {
        const descriptor = await descriptorOf(source, undefined, read)
        return { kind: 'standalone', source, name: descriptor.name, available: true }
      } catch (error) {
        if (/世界书不存在/.test(str(error && error.message))) return { kind: 'standalone', source, name: '', available: false }
        throw error
      }
    }
    if (stored.kind === 'embedded') {
      const source = { kind: 'card', cardPath: stored.cardPath }
      if (stored.available !== true) return { kind: 'embedded', source, name: '', available: false }
      try {
        const descriptor = await descriptorOf(source, undefined, read)
        return { kind: 'embedded', source: descriptor.source, name: descriptor.name, available: true }
      } catch (error) {
        if (/人物卡不存在/.test(str(error && error.message))) return { kind: 'embedded', source, name: '', available: false }
        throw error
      }
    }
    if (card.character_book && typeof card.character_book === 'object') {
      const descriptor = await descriptorOf({ kind: 'card', cardPath: normalized }, card, read)
      return { kind: 'embedded', source: descriptor.source, name: descriptor.name, available: true }
    }
    return { kind: 'none', source: null, name: '', available: true }
  }

  function standalonePaths(stored) {
    if (stored.kind === 'multiple') return stored.sources.filter(source => source.kind === 'standalone').map(source => source.path)
    return stored.kind === 'standalone' ? [stored.path] : []
  }

  function bindingMatchesSource(current, source) {
    if (current?.kind === 'multiple') return current.books.some(book => bindingMatchesSource(book, source))
    if (!current || !current.source) return false
    if (source.kind === 'card') {
      return current.kind === 'embedded' && current.source.cardPath === source.cardPath
    }
    return current.kind === 'standalone' && current.source.path === source.path
  }

  // Bounded parallelism over the card library: the binding panel used to walk it one card
  // at a time, twice reading each file. The card read here is handed to the binding.
  const ASSOCIATION_CONCURRENCY = 8
  async function mapLimited(items, limit, work) {
    const results = new Array(items.length)
    let cursor = 0
    const runners = Array.from({ length: Math.min(limit, items.length) }, async function () {
      while (cursor < items.length) {
        const index = cursor
        cursor += 1
        results[index] = await work(items[index], index)
      }
    })
    await Promise.all(runners)
    return results
  }

  async function associations(locator) {
    const source = sourceOf(locator)
    const cardPaths = await cards.listPaths()
    const rows = await mapLimited(cardPaths, ASSOCIATION_CONCURRENCY, async function (cardPath) {
      const card = await cards.read(cardPath)
      if (card === undefined) return null
      const current = await binding(cardPath, { card })
      return {
        path: cardPath,
        name: str(card.name),
        bound: bindingMatchesSource(current, source),
        binding: current
      }
    })
    const cardRows = rows.filter(Boolean)
    const boundCards = cardRows.filter(function (card) { return card.bound }).map(function (card) {
      return { path: card.path, name: card.name }
    })
    return { source, cards: cardRows, boundCards, conflict: false }
  }

  async function attachStoryGraph(baseRecord, normalizedCardPath, chat, templateOnly) {
    if (!storyGraphs || !normalizedCardPath) return baseRecord
    const bundle = await storyGraphs.readForCard(normalizedCardPath)
    if (!bundle) return baseRecord
    const nodeId = chat?.storyGraphState?.currentNodeId || bundle.graph.entryNodeId
    const graphRecords = bundle.worldBookRecordsForNode(nodeId)
    if (!graphRecords.length) return baseRecord
    const allRecords = baseRecord ? [baseRecord, ...graphRecords] : graphRecords
    if (allRecords.length === 1) {
      const only = allRecords[0]
      if (templateOnly) return templateRecord(JSON.stringify(only.document), only.source, only.view?.displayName || only.source.path)
      return { ...only, localChatId: chat?.id }
    }
    const merged = mergeWorldBooks(allRecords)
    if (templateOnly) return templateRecord(JSON.stringify(merged.document), { kind: 'merged', sources: allRecords.map(r => r.source) })
    return { source: allRecords[0].source, generation: mergedGeneration(allRecords), document: merged.document, mergedSources: merged.sources, localChatId: chat?.id, view: inspectWorldBookDocument(merged.document) }
  }

  function mergedGeneration(records) {
    return JSON.stringify(records.map(record => [worldbookSourceKey(record.source), record.generation]))
  }

  const snapshotViewCache = new WeakMap()
  const snapshotTemplateCache = new WeakMap()

  async function resolveBound(cardPath, card, chat, templateOnly = false, includeGlobals = true) {
    if (chat?.openingWorldbookSnapshot?.version === 1) {
      const snapshot = chat.openingWorldbookSnapshot
      if (snapshot.document === null) return null
      if (templateOnly) {
        if (isImmutableJson(snapshot.document)) {
          let cached = snapshotTemplateCache.get(snapshot.document)
          if (!cached) {
            cached = templateRecord(JSON.stringify(snapshot.document), snapshot.source)
            snapshotTemplateCache.set(snapshot.document, cached)
          }
          return cached
        }
        return templateRecord(JSON.stringify(snapshot.document), snapshot.source)
      }
      if (isImmutableJson(snapshot.document)) {
        let cachedView = snapshotViewCache.get(snapshot.document)
        if (!cachedView) {
          cachedView = inspectWorldBookDocument(snapshot.document)
          snapshotViewCache.set(snapshot.document, cachedView)
        }
        return { source: copyJsonTree(snapshot.source), document: copyJsonTree(snapshot.document),
          localChatId: chat.id, view: copyJsonTree(cachedView) }
      }
      return { source: copyJsonTree(snapshot.source), document: copyJsonTree(snapshot.document),
        localChatId: chat.id, view: inspectWorldBookDocument(snapshot.document) }
    }
    // This resolver lives for one bound read only. Binding metadata, the view
    // and the exported document must describe the same resource observation.
    const records = new Map()
    const blankWorkspace = chat?.mode === 'card' && str(cardPath) === ''
    const normalizedCardPath = blankWorkspace ? '' : normalizePath(cardPath, 'card')
    function read(locator) {
      const source = sourceOf(locator)
      const key = JSON.stringify(source)
      if (!records.has(key)) records.set(key, readSource(source,
        source.kind === 'card' && source.cardPath === normalizedCardPath ? card : undefined, templateOnly))
      return records.get(key)
    }
    let localSources = []
    if (!blankWorkspace) {
      card ??= await cards.read(normalizedCardPath)
      if (card === undefined) throw new Error('人物卡不存在: ' + normalizedCardPath)
      const current = await binding(normalizedCardPath, { card, read })
      if (current.available !== true) throw new Error('绑定的世界书不存在，请重新绑定或解绑')
      localSources = current.kind === 'multiple' ? current.books.map(book => book.source) : current.source ? [current.source] : []
    }
    if (chat?.chatWorldbookSource) localSources.push(chat.chatWorldbookSource)
    const sources = [], identities = new Set()
    for (const locator of localSources.concat(includeGlobals ? await globalSources() : [])) {
      const source = sourceOf(locator), identity = JSON.stringify(source)
      if (!identities.has(identity)) { identities.add(identity); sources.push(source) }
    }
    if (!sources.length) return await attachStoryGraph(null, normalizedCardPath, chat, templateOnly)
    if (templateOnly) {
      let base
      if (sources.length === 1) base = await read(sources[0])
      else {
        const books = await Promise.all(sources.map(read))
        const merged = mergeWorldBooks(books)
        base = templateRecord(JSON.stringify(merged.document), { kind: 'merged', sources: books.map(record => record.source) })
      }
      return await attachStoryGraph(base, normalizedCardPath, chat, true)
    }
    const key = await unchangedStandaloneSet(sources)
    if (key !== null) {
      const cached = resolved.get(key)
      if (cached !== undefined) { resolved.delete(key); resolved.set(key, cached); return await attachStoryGraph(forChat(cached, chat), normalizedCardPath, chat, false) }
    }
    let record
    if (sources.length === 1) record = await read(sources[0])
    else {
      const books = await Promise.all(sources.map(read))
      const merged = mergeWorldBooks(books)
      record = { source: books[0].source, generation: mergedGeneration(books), document: merged.document, mergedSources: merged.sources, view: inspectWorldBookDocument(merged.document) }
    }
    if (key !== null) remember(key, record)
    return await attachStoryGraph(forChat(record, chat), normalizedCardPath, chat, false)
  }

  // A game without its own copy re-resolves the library on every turn and view.
  // Projecting each unchanged standalone book once — and each unchanged merged
  // set once — keeps that as cheap as the copy it replaced. Card books stay
  // uncached: their document comes from a card read the caller already owns, and
  // a chat may still be running on an older snapshot of the card.
  const resolved = new Map()
  // Each entry is one book or one merged set: a three-book set needs four.
  // Bound books, merged sets and panel reads share this map, so the ceiling has
  // to cover a few cards' worth of bindings; at four, switching between two
  // cards evicted everything and every switch re-parsed the files.
  const RESOLVED_LIMIT = 12
  // Only a merged book is game-local: one book writes back to the library, so a
  // script edit takes effect everywhere, while a merged set needs a private copy.
  function forChat(record, chat) {
    return record.mergedSources ? { ...record, localChatId: chat?.id } : record
  }
  function remember(key, record) {
    resolved.set(key, record)
    while (resolved.size > RESOLVED_LIMIT) resolved.delete(resolved.keys().next().value)
    return record
  }
  // One file revision covers both storage kinds: a standalone book's file and a
  // card's working copy answer the same question for the panel — did the bytes
  // this view came from change?
  async function sourceRevision(source) {
    if (source.kind === 'card') {
      if (typeof cards.metadata !== 'function') return null
      const metadata = await cards.metadata(source.cardPath).catch(() => undefined)
      return metadata === undefined ? null : metadata.updatedAt ?? 0
    }
    if (typeof resources.metadata !== 'function') return null
    const metadata = await resources.metadata(source.path).catch(() => undefined)
    return metadata === undefined ? null : metadata.updatedAt ?? 0
  }
  async function standaloneRevision(source) {
    return source.kind === 'standalone' ? await sourceRevision(source) : null
  }
  function bookKey(source, revision, generation) {
    return JSON.stringify(['book', source.kind, source.kind === 'card' ? source.cardPath : source.path, revision, generation])
  }
  // A write invalidates only the book it touched. Merged sets that include that
  // book carry its path in their key, so they rebuild on their next read while
  // every other parsed book survives.
  function forgetPath(path) {
    const needle = JSON.stringify(String(path)).slice(1, -1)
    for (const key of [...resolved.keys()]) if (key.includes(needle)) resolved.delete(key)
  }
  // A mutation already holds the new document: publish the projection it
  // produced instead of reading the file back, or projecting it twice.
  async function publish(source, document, view, writtenRevision) {
    forgetPath(source.kind === 'standalone' ? source.path : source.cardPath)
    const record = { source, generation: sourceGeneration(source), document, view: view || inspectWorldBookDocument(document, { filename: source.kind === 'card' ? source.cardName : source.path.split('/').pop() }) }
    const revision = writtenRevision ?? await sourceRevision(source)
    if (revision !== null) {
      record.revision = revision
      remember(bookKey(source, revision, record.generation), record)
    }
    return record
  }
  const migrateTitle = serializeMutation(async (source) => {
    const record = await readRecord(source)
    const document = migrateBubbleBookTitle(record.document)
    if (!document) return record
    await options.backupBubbleTitle?.(source, record.document)
    if (source.kind === 'card') await cards.update(source.cardPath, {character_book:document})
    else await resources.write(source.path, JSON.stringify(document, null, 2))
    return await publish(record.source, document)
  })
  async function readSource(source, suppliedCard, templateOnly, expectedRevision) {
    const pending = mutations.has(worldbookSourceKey(source))
    if (suppliedCard !== undefined || templateOnly) {
      const record = await readRecord(source, suppliedCard, templateOnly)
      if (pending || !migrateBubbleBookTitle(record.document)) return record
      const migrated = await migrateTitle(source)
      return templateOnly ? templateRecord(JSON.stringify(migrated.document), migrated.source) : migrated
    }
    const generation = sourceGeneration(source)
    const revision = await checkRevision(source, expectedRevision, generation)
    const key = bookKey(source, revision, generation)
    const hit = revision === null ? undefined : resolved.get(key)
    if (hit !== undefined) { resolved.delete(key); resolved.set(key, hit); return hit }
    // The revision travels with the record so a display read can tell an
    // unchanged book apart without reading it again.
    const record = await readRecord(source)
    if (migrateBubbleBookTitle(record.document)) return pending ? record : await migrateTitle(source)
    return revision === null ? record : remember(bookKey(source, revision, record.generation), { ...record, revision })
  }

  function editRevision(generation, revision) {
    return revision == null ? null : JSON.stringify([generation, revision])
  }

  async function checkRevision(source, expectedRevision, generation = sourceGeneration(source)) {
    const revision = await sourceRevision(source)
    if (expectedRevision != null && editRevision(generation, revision) !== expectedRevision) {
      throw Object.assign(new Error('内容已被修改，请重新载入'), { code: 'REVISION_CONFLICT' })
    }
    return revision
  }
  /** A conditional read compares the source and file revisions without loading the book. */
  async function revision(locator) {
    const source = sourceOf(locator)
    const generation = sourceGeneration(source)
    return editRevision(generation, await sourceRevision(source))
  }
  async function unchangedStandaloneSet(sources) {
    if (typeof resources.metadata !== 'function' || sources.some(source => source.kind !== 'standalone')) return null
    const revisions = await Promise.all(sources.map(standaloneRevision))
    if (revisions.some(revision => revision === null)) return null
    return JSON.stringify(['set', sources, revisions, sources.map(sourceGeneration)])
  }

  async function bound(cardPath, card, chat) { return await resolveBound(cardPath, card, chat) }

  /**
   * 按与 `resolveBound` 一致的绑定+全局书顺序计算常驻条目排布视图。
   * 未打开游玩对话或未绑卡时，仅计算全局生效的世界书；命中开局快照的对话额外标记 `openingSnapshot`。
   */
  async function promptLayout(cardPath, card, chat) {
    const openingSnapshot = chat?.openingWorldbookSnapshot?.version === 1
    const blankWorkspace = !str(cardPath) || (chat?.mode === 'card' && str(cardPath) === '')
    const normalizedCardPath = blankWorkspace ? '' : normalizePath(cardPath, 'card')
    const cache = new Map()
    function read(locator) {
      const source = sourceOf(locator)
      const key = JSON.stringify(source)
      if (!cache.has(key)) {
        cache.set(key, readSource(source))
      }
      return cache.get(key)
    }
    let localSources = []
    let resolvedCardName = str(card?.name || chat?.cardName)
    if (!blankWorkspace) {
      card ??= await cards.read(normalizedCardPath).catch(() => undefined)
      if (card !== undefined) {
        resolvedCardName = str(card.name || resolvedCardName)
        const current = await binding(normalizedCardPath, { card, read })
        const rawLocal = current.kind === 'multiple'
          ? current.books.filter(book => book.available !== false).map(book => book.source)
          : (current.source && current.available !== false ? [current.source] : [])
        localSources = rawLocal
      }
    }
    if (chat?.chatWorldbookSource) localSources.push(chat.chatWorldbookSource)
    const globals = await globalSources()
    const globalKeys = new Set(globals.map(item => 'standalone:' + sourceOf(item).path))
    const sources = [], identities = new Set()
    const primaryKey = localSources.length ? JSON.stringify(sourceOf(localSources[0])) : ''
    for (const locator of localSources.concat(globals)) {
      const source = sourceOf(locator), identity = JSON.stringify(source)
      if (!identities.has(identity)) { identities.add(identity); sources.push(source) }
    }
    const records = []
    for (const source of sources) {
      try {
        const record = await read(source)
        const key = JSON.stringify(source)
        const isGlobal = source.kind === 'standalone' && globalKeys.has('standalone:' + source.path)
        records.push({ ...record, isGlobal, isPrimary: Boolean(primaryKey && key === primaryKey) })
      } catch {
        // 忽略单个损坏或已删除文件，避免阻断其余世界书排布查看。
      }
    }
    return buildWorldBookPromptLayout({
      records,
      globalSourceKeys: globalKeys,
      cardName: resolvedCardName,
      openingSnapshot
    })
  }

  async function templateSnapshot(cardPath, card, chat) {
    const record = await resolveBound(cardPath, card, chat, true)
    if (!record) return emptyTemplateSnapshot
    let snapshot = templateSnapshots.get(record)
    if (!snapshot) {
      const worldName = record.view.displayName
      snapshot = freezeJsonProjection({ worldName, worldbooks: { [worldName]: record.document } })
      templateSnapshots.set(record, snapshot)
    }
    return snapshot
  }

  async function bind(cardPath, locator) {
    const normalized = normalizePath(cardPath, 'card')
    const card = await cards.read(normalized)
    if (card === undefined) throw new Error('人物卡不存在: ' + normalized)
    const source = sourceOf(locator)
    if (source.kind === 'card') {
      const owner = await cards.read(source.cardPath)
      if (owner === undefined) throw new Error('人物卡不存在: ' + source.cardPath)
      if (!owner.character_book || typeof owner.character_book !== 'object') throw new Error('该人物卡没有自带世界书')
    }
    const current = await binding(normalized)
    if (bindingMatchesSource(current, source)) return current
    const books = current.kind === 'multiple' ? current.books : current.source ? [current] : []
    return await setBindings(normalized, books.map(book => book.source).concat([source]))
  }

  async function setBindings(cardPath, locators) {
    const normalized = normalizePath(cardPath, 'card')
    if (!Array.isArray(locators)) throw new Error('世界书绑定需要有序列表')
    const sources = locators.map(sourceOf)
    const identities = sources.map(source => JSON.stringify(source))
    if (new Set(identities).size !== identities.length) throw new Error('不能重复绑定同一本世界书')
    for (const source of sources) {
      await readRecord(source)
      if (source.kind === 'card') {
        const owner = await cards.read(source.cardPath)
        if (!owner?.character_book) throw new Error('该人物卡没有自带世界书')
      }
    }
    await resources.bindMany(normalized, sources.map(source => source.kind === 'card' ? { kind: 'embedded', cardPath: source.cardPath } : source))
    return await binding(normalized)
  }

  async function unbind(cardPath, locator) {
    if (!locator) { await resources.unbind(cardPath); return await binding(cardPath) }
    const current = await binding(cardPath)
    const books = current.kind === 'multiple' ? current.books : current.source ? [current] : []
    const source = sourceOf(locator)
    return await setBindings(cardPath, books.filter(book => !bindingMatchesSource(book, source)).map(book => book.source))
  }

  async function importBook(payload) {
    return await importBookPayload(payload)
  }
  async function importBookPayload(payload) {
    const prepared = prepareWorldBookImport(payload)
    const path = await resources.import(prepared, prepared.working)
    forgetPath(path)
    const record = await readRecord({ kind: 'standalone', path })
    return { kind: 'standalone', path, name: record.view.displayName, entryCount: record.view.entryCount }
  }

  async function saveEmbedded(record, document, afterWrite) {
    const cardPath = record.source.cardPath
    const save = async updateCard => {
      let saved, written = false
      try {
        saved = await updateCard({ character_book: document }, record.revision ?? undefined)
        written = true
        if (afterWrite) await afterWrite(saved?.card?.character_book ?? (await cards.read(cardPath)).character_book)
        return saved
      } catch (error) {
        if (!afterWrite || (!written && error.code === 'REVISION_CONFLICT')) throw error
        try {
          const current = (await cards.read(cardPath)).character_book
          const writtenBook = saved?.card?.character_book ?? document
          if (isDeepStrictEqual(writtenBook, current) && !isDeepStrictEqual(current, record.document)) {
            await updateCard({ character_book: record.document }, saved?.fileRevision ?? await sourceRevision(record.source) ?? undefined)
            forgetPath(cardPath)
            if (!isDeepStrictEqual((await cards.read(cardPath)).character_book, record.document)) {
              throw new Error('资料库世界书回读与原版本不一致')
            }
          }
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], '本局世界书保存失败，且未能撤销资料库写入')
        }
        throw error
      }
    }
    if (afterWrite && cards.withExclusiveEdit) return await cards.withExclusiveEdit(cardPath, save)
    return await save((patch, revision) => cards.update(cardPath, patch, revision))
  }

  const mutate = serializeMutation(async (locator, prepare, { expectedRevision, afterWrite } = {}) => {
    // A view the panel already holds may come from the same revision: reuse it
    // instead of parsing the book again for every single switch.
    const record = await readSource(sourceOf(locator), undefined, false, expectedRevision)
    const change = await prepare(record)
    if (!change) return record
    const { document, view } = change
    if (record.source.kind === 'card') {
      const saved = await saveEmbedded(record, document, afterWrite)
      return await publish(record.source, saved?.card?.character_book ?? document, undefined, saved?.fileRevision)
    }
    await resources.write(record.source.path, JSON.stringify(document, null, 2))
    return await publish(record.source, document, view)
  })

  async function update(locator, request, expectedRevision, afterWrite) {
    const saved = await mutate(locator, record => updateWorldBookDocument(record.document, request), { expectedRevision, afterWrite })
    return await forClient(saved)
  }

  /** Replace through the native ST API, preserving unknown plugin fields. */
  async function replaceNative(locator, replacement, afterWrite) {
    const saved = await mutate(locator, async record => {
      const document = typeof replacement === 'function'
        ? await replacement(exportSillyTavernWorldBook(record.document))
        : replacement
      return document === undefined ? undefined : nativeWorldbookChange(record, document)
    }, { afterWrite })
    return await forClient(saved)
  }

  async function exportBook(locator) {
    const record = await readRecord(locator)
    return { name: record.view.displayName, document: exportSillyTavernWorldBook(record.document) }
  }

  // The card's bound books merged into one character book (what an exported card carries). `chosen` (the export's
  // 世界书 ticks) is a list of bound book sources: only those go, in binding order; none chosen means no book.
  async function characterBookForCard(cardPath, chosen) {
    const current = await binding(cardPath)
    if (chosen === undefined) {
      if (current.kind === 'none') return null
      if (current.available !== true) throw new Error('绑定的世界书不存在，请重新绑定或解绑')
      const record = await resolveBound(cardPath, undefined, undefined, false, false)
      return exportCharacterBook(record.document || record.view.raw)
    }
    const key = source => JSON.stringify(sourceOf(source))
    const wanted = new Set(chosen.map(key))
    const books = (current.kind === 'multiple' ? current.books : current.kind === 'none' ? [] : [current]).filter(book => wanted.has(key(book.source)))
    if (books.length !== wanted.size) throw new Error('只能选择这张卡绑定的世界书')
    if (books.some(book => book.available !== true)) throw new Error('绑定的世界书不存在，请重新绑定或解绑')
    if (!books.length) return null
    const records = await Promise.all(books.map(book => readRecord(book.source)))
    return exportCharacterBook(records.length === 1 ? records[0].document : mergeWorldBooks(records).document)
  }

  async function rename(locator, name, expectedRevision) {
    const source = sourceOf(locator)
    if (source.kind !== 'standalone') throw new Error('只有独立世界书支持文件改名')
    if (expectedRevision != null) await checkRevision(source, expectedRevision)
    const result = await renameStandalone(source.path, name)
    if (result.path !== source.path) {
      retireSource(source)
      retireSource({ ...source, path: result.path })
    }
    return result
  }

  async function remove(locator, expectedRevision) {
    const source = sourceOf(typeof locator === 'string' ? { kind: 'standalone', path: locator } : locator)
    if (expectedRevision != null) await checkRevision(source, expectedRevision)
    if (source.kind === 'standalone') {
      const result = await removeStandalone(source.path)
      retireSource(source)
      return result
    }
    await readRecord(source)
    const relations = await associations(source)
    for (const card of relations.boundCards) await unbind(card.path, source)
    await cards.update(source.cardPath, { character_book: null })
    retireSource(source)
    return { removed: source.cardPath, kind: 'embedded' }
  }

  return Object.freeze({ catalog, get, revision, setGlobal, binding, associations, bound, promptLayout, templateSnapshot, bind, setBindings, unbind, import: importBook, update, replaceNative, mutate, export: exportBook, characterBookForCard, rename: serializeMutation(rename), remove: serializeMutation(remove) })
}
