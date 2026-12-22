import fs from 'node:fs/promises'
import path from 'node:path'
import { createWorldbookFileStore, worldbookFileDigest, worldbookFileLabel } from './worldbook-file-store.js'
import { worldbookEntryTitle } from './worldbook-entry-title.js'
import { isReadGated } from './worldbook-gate.js'
import { classifyWorldbookEntry, staticWorldbookContent } from './worldbook-entry-classification.js'
import { currentVirtualState, eligibleVirtualSourceEntries, staticWorldbookVersion, virtualEntryVersion, virtualWorldbookText, worldbookRegexOptions } from './worldbook-virtual-state.js'
import { applyWorldbookRegex } from './tavern-regex-display.js'

const sourceIdentity = source => source?.kind === 'merged'
  ? ['merged', (source.sources || []).map(sourceIdentity)]
  : [source?.kind || '', source?.cardPath || source?.path || '']
const mergedSourceIndexCache = new WeakMap()

function mergedSourceIndex(worldBook) {
  const merged = worldBook?.mergedSources
  if (!Array.isArray(merged) || !merged.length) return null
  let index = mergedSourceIndexCache.get(merged)
  if (index) return index
  index = new Map()
  for (const book of merged) {
    if (!Array.isArray(book?.entries)) continue
    const sourceId = sourceIdentity(book.source)
    for (const item of book.entries) {
      const key = String(item.uid)
      if (!index.has(key)) index.set(key, { sourceId, originalUid: item.originalUid })
    }
  }
  mergedSourceIndexCache.set(merged, index)
  return index
}

function entryIdentity(state, entry) {
  if (entry.plugin) return entry.ref
  const index = mergedSourceIndex(state.worldBook)
  const hit = index?.get(String(entry.sourceUid))
  const sourceId = hit ? hit.sourceId : sourceIdentity(state.worldBook?.source)
  const uid = hit?.originalUid ?? entry.sourceUid ?? entry.ref
  return JSON.stringify([sourceId, uid])
}

function sliceCodePoints(text, offset, limit) {
  let codePointIndex = 0
  let utf16Start = -1
  let utf16End = text.length
  const targetEnd = offset + limit
  let hasMore = false
  for (let i = 0; i < text.length; ) {
    if (codePointIndex === offset) utf16Start = i
    if (codePointIndex === targetEnd) {
      utf16End = i
      hasMore = true
      break
    }
    const code = text.charCodeAt(i)
    i += (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xDC00 && text.charCodeAt(i + 1) <= 0xDFFF) ? 2 : 1
    codePointIndex++
  }
  if (utf16Start < 0) return { text: '', nextOffset: null }
  return { text: text.slice(utf16Start, utf16End), nextOffset: hasMore ? targetEnd : null }
}

export const LOREBOOK_MAX_CANDIDATES = 10
export const LOREBOOK_MAX_KEYWORD = 500
export const LOREBOOK_PAGE_SIZE = 8000
const lookupId = row => worldbookFileDigest(row.path)
const normalizeKeyword = value => String(value).normalize('NFKC').trim().toLowerCase()

/** New receipts travel outside model-facing text; old traces stored JSON. */
export function readLorebookReceipt(text, meta) {
  const receipt = meta?.worldbookRead
  if (typeof receipt?.id === 'string' && text.trim()) return { ...receipt, text }
  if (!text.startsWith('{')) return undefined
  let legacy
  try { legacy = JSON.parse(text) } catch { return undefined }
  if (legacy?.status === 'found' && typeof legacy.id === 'string' && typeof legacy.text === 'string' && legacy.text.trim()) {
    return { id: legacy.id, title: legacy.title, text: legacy.text }
  }
}

function titleMatchRank(title, keys, keyword) {
  if (title === keyword) return 0
  if (keys.some(key => key === keyword)) return 1
  if (title.includes(keyword) || keys.some(key => key.includes(keyword))) return 2
  return Infinity
}

// Keep authoring checks and play on the same read path, without requiring a
// file generation (or a live session) for every citation in a manuscript.
export function createWorldbookLookup(rows, entries) {
  const keys = new Map(entries.map(entry => [entry.ref, Array.isArray(entry.primaryKeys) ? entry.primaryKeys.map(normalizeKeyword).filter(Boolean) : []]))
  const indexed = rows.map(row => ({ row, title: normalizeKeyword(row.title), aliases: keys.get(row.ref) }))
  return (keyword, signal) => {
    const query = normalizeKeyword(keyword)
    if (/^[a-f0-9]{20}$/.test(query)) {
      const selected = rows.find(row => row.path && lookupId(row) === query)
      if (selected) return [selected]
    }
    let matches = [], best = Infinity
    for (const { row, title, aliases } of indexed) {
      signal?.throwIfAborted()
      const rank = titleMatchRank(title, aliases, query)
      if (!Number.isFinite(rank) || rank > best) continue
      if (rank < best) { matches = []; best = rank }
      matches.push(row)
    }
    return matches.length ? matches : rows.filter(row => {
      signal?.throwIfAborted()
      return normalizeKeyword(row.content).includes(query)
    })
  }
}

// JSON remains authoritative. Immutable content generations can be shared by games;
// every operation resolves the calling game's CURRENT generation before granting access.
export function createWorldbookFiles({ directory, load, resourcesAvailable = () => true, collection, report, warn }) {
  const files = createWorldbookFileStore(directory, { collection, report, warn }), snapshots = new WeakMap()
  // A generated file is not a grant. Check the same game and exact authorized source
  // entries after async gate evaluation, cache IO and any native read.
  function grantVersion(state) {
    const guarded = state.worldBook?.readable
    if (!guarded?.length) return null
    return worldbookFileDigest(JSON.stringify([state.chat.sessionId, state.chat.id, state.chat.timeline?.branchId, state.chat.cardPath,
      guarded.map(entry => [entryIdentity(state, entry), virtualEntryVersion(entry)])]))
  }
  async function current(lookup) {
    lookup?.signal?.throwIfAborted()
    const scope = lookup?.scope
    if (!scope?.session?.id || !resourcesAvailable(scope)) return null
    const state = await load(scope)
    if (!state || (state.authorizedSessionId || state.chat?.sessionId) !== scope.session.id) return null
    const visible = eligibleVirtualSourceEntries(state.worldBook, state.chat)
    const grant = grantVersion(state)
    if (grant) visible.push(...state.worldBook.readable)
    const valid = grant && (async () => {
      const latest = await load(scope)
      lookup.signal?.throwIfAborted()
      return latest && (latest.authorizedSessionId || latest.chat.sessionId) === scope.session.id &&
        latest.chat._storageRevision === state.chat._storageRevision && grantVersion(latest) === grant
    })
    const snapshots = currentVirtualState(state.chat, visible)
    const regexOptions = worldbookRegexOptions(state.regexScripts, state.chat, state.card?.name)
    const entries = visible.flatMap(entry => {
      const type = classifyWorldbookEntry(entry)
      if (type.dynamic && isReadGated(entry)) return []
      const content = type.dynamic
        ? virtualWorldbookText(snapshots.entries[entry.ref], regexOptions)
        : applyWorldbookRegex(staticWorldbookContent(entry.content), regexOptions)
      return String(content || '').trim() ? [{ ...entry, content, sourceVersion: type.dynamic ? virtualEntryVersion(entry) : staticWorldbookVersion(entry, content),
        category: type.dynamic ? '动态快照' : type.kind === 'static-constant' ? '常驻资料' : '静态资料' }] : []
    }).sort((a, b) => String(a.ref).localeCompare(String(b.ref)))
    const used = new Set()
    const rows = entries.map(entry => {
      let base = worldbookFileLabel(worldbookEntryTitle(entry))
      if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(base)) base = '_' + base
      let name = base, n = 2
      while (used.has(entry.category + '/' + name.toLowerCase())) name = base + '--' + n++
      used.add(entry.category + '/' + name.toLowerCase())
      return { ...(isReadGated(entry) && { grant }), ref: entry.ref, identity: entryIdentity(state, entry), title: worldbookEntryTitle(entry), category: entry.category, version: entry.sourceVersion, rawBody: String(entry.content).trim(), filename: entry.category === '常驻资料' ? path.join(entry.category, name + '.md') : name + '.md', content: '# ' + worldbookEntryTitle(entry) + '\n\n' + String(entry.content) + '\n' }
    })
    // Keep dynamic generations separate: a weather/relationship change must not
    // rewrite hundreds of static files or invalidate their already-known paths.
    const label = state.chat.cardPath ? path.parse(state.chat.cardPath).name : state.worldBook?.view?.displayName || '世界书'
    const groups = []
    for (const dynamic of [false, true]) {
      const group = rows.filter(row => (row.category === '动态快照') === dynamic)
      const key = worldbookFileDigest(JSON.stringify([state.chat.cardPath, group]))
      await files.assign(key, label + (dynamic ? '·动态快照' : ''), { versioned: true })
      await files.sync(key, new Map(group.map(row => [row.filename, row.content])))
      lookup?.signal?.throwIfAborted()
      const root = files.directory(key)
      groups.push({ key, root, rows: group.map(row => ({ ...row, path: path.join(root, row.filename) })) })
    }
    const view = { key: worldbookFileDigest(JSON.stringify(groups.map(group => group.key))), root: groups[0].root,
      directories: groups.map(group => group.root), rows: groups.flatMap(group => group.rows), entries, valid }
    if (valid && !await valid()) {
      view.rows = view.rows.filter(row => !row.grant)
      view.entries = entries.filter(entry => !isReadGated(entry))
      view.valid = null
    }
    return view
  }
  async function resource(requested, lookup) {
    const view = await current(lookup)
    const row = view?.rows.find(row => row.path === path.resolve(String(requested || '')))
    if (!row) return null
    await files.verify(row.path, row.content)
    return row.grant ? { ...row, valid: view.valid } : row
  }
  async function readAuthorized(requested, lookup, read) {
    const row = await resource(requested, lookup)
    if (!row) return undefined
    lookup.signal?.throwIfAborted()
    const result = await read(row.path)
    if (row.valid && !await row.valid()) throw Error('Worldbook resource is no longer available in this game')
    return result
  }
  function page(args) {
    const offset = args.offset ?? 0, limit = args.limit ?? 30
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error('offset 必须为非负整数，limit 必须为 1–100')
    return { offset, limit }
  }
  async function viewFor(args, lookup) {
    const view = await current(lookup)
    if (!view) throw Error('当前任务没有可访问的世界书文件')
    if (args.version && args.version !== view.key) throw Error('世界书资料版本已变化，请从第一页重新搜索或浏览')
    return view
  }
  return {
    directory: files.root,
    ownsPath(requested) {
      const relative = path.relative(files.root, path.resolve(String(requested || '')))
      return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
    },
    readAuthorized,
    async authorizeRead(requested, lookup) {
      const row = await resource(requested, lookup)
      return Boolean(row && (!row.valid || await row.valid()))
    },
    async listFiles(args, lookup) {
      const { offset, limit } = page(args), view = await viewFor(args, lookup)
      return { directory: view.root, directories: view.directories, version: view.key, total: view.rows.length, offset,
        nextOffset: offset + limit < view.rows.length ? offset + limit : null,
        files: view.rows.slice(offset, offset + limit).map(({ path, title, category }) => ({ path, title, category })) }
    },
    async readByKeyword({ keyword, offset = 0 }, lookup) {
      if (typeof keyword !== 'string' || !keyword.trim() || keyword.length > LOREBOOK_MAX_KEYWORD) throw Error(`keyword 需要 1–${LOREBOOK_MAX_KEYWORD} 字符的标题或搜索词`)
      if (!Number.isSafeInteger(offset) || offset < 0) throw Error('offset 必须为非负整数')
      const view = await viewFor({}, lookup)
      const matches = createWorldbookLookup(view.rows, view.entries)(keyword, lookup?.signal)
      if (!matches.length) return { status: 'not_found' }
      if (matches.length > 1) return { status: 'multiple', total: matches.length,
        candidates: matches.slice(0, LOREBOOK_MAX_CANDIDATES).map(row => ({ id: lookupId(row), title: row.title, category: row.category })) }
      const [row] = matches
      const heading = '# ' + row.title + '\n\n'
      const paged = sliceCodePoints(row.content.slice(heading.length, -1), offset, LOREBOOK_PAGE_SIZE)
      lookup?.signal?.throwIfAborted()
      return { status: 'found', id: lookupId(row), title: row.title, category: row.category,
        text: paged.text, nextOffset: paged.nextOffset }
    },
    async searchFiles(args, lookup) {
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > LOREBOOK_MAX_KEYWORD) throw Error(`query 需要 1–${LOREBOOK_MAX_KEYWORD} 字符的非空搜索文本`)
      const { offset, limit } = page(args), view = await viewFor(args, lookup)
      const query = args.caseSensitive ? args.query : args.query.toLowerCase()
      const terms = args.exactPhrase ? [query] : query.trim().split(/\s+/)
      const matches = []
      let skipped = 0
      search: for (const row of view.rows) {
        lookup?.signal?.throwIfAborted()
        const lines = row.content.split('\n')
        let id
        for (let i = 0; i < lines.length; i++) {
          const line = args.caseSensitive ? lines[i] : lines[i].toLowerCase()
          let position = line.length
          for (const term of terms) {
            const index = line.indexOf(term)
            if (index >= 0 && index < position) position = index
          }
          if (position === line.length) continue
          if (skipped < offset) {
            skipped++
            continue
          }
          // Only rows on this page need their derived copy verified. Match the
          // authoritative text, never content from an edited file on disk.
          if (!id) {
            await files.verify(row.path, row.content)
            lookup?.signal?.throwIfAborted()
            id = lookupId(row)
          }
          const start = Math.max(0, position - 120), end = Math.min(lines[i].length, start + 800)
          matches.push({ id, title: row.title, line: i + 1, text: lines[i].slice(start, end) })
          if (matches.length === limit) break search
        }
      }
      return view.valid && !await view.valid() ? [] : matches
    },
    async refresh(scope, { signal } = {}) {
      const view = await current({ scope, signal })
      // Never persist on-demand titles or retain their bodies for automatic reinjection.
      const rows = view?.rows.filter(row => !row.grant) || []
      const snapshot = view ? { directory: view.root, entries: rows.map(row => ({ ref: row.identity, title: row.title, category: row.category, hash: worldbookFileDigest(row.content) })) } : { directory: '', entries: [] }
      snapshot.version = worldbookFileDigest(JSON.stringify(snapshot))
      const changed = snapshots.get(scope)?.snapshot.version !== snapshot.version
      const formatLookupEntry = row => {
        if (row.category !== '静态资料' || !row.rawBody) return null
        const safeTitle = String(row.title || '').slice(0, 120).replaceAll('】', '］')
        const paged = sliceCodePoints(row.rawBody, 0, LOREBOOK_PAGE_SIZE)
        const body = paged.nextOffset == null ? paged.text : paged.text.trimEnd() + '\n…（已截断）'
        return {
          ref: row.ref,
          title: row.title,
          text: '【世界书 · ' + safeTitle + '】\n' + body,
          version: row.version,
          source: 'lookup'
        }
      }
      const entriesByPath = new Map()
      const entriesById = new Map()
      for (const row of rows) {
        const entry = formatLookupEntry(row)
        if (!entry) continue
        entriesByPath.set(row.path, entry)
        entriesById.set(lookupId(row), entry)
      }
      snapshots.set(scope, { snapshot, refsByPath: new Map(rows.map(row => [row.path, row.ref])),
        refsById: new Map(rows.map(row => [lookupId(row), row.ref])), entriesByPath, entriesById })
      return changed
    },
    changeSnapshot(scope) { return snapshots.get(scope)?.snapshot },
    refsForLookups(scope, { paths, ids }) {
      const indexed = snapshots.get(scope)
      return indexed ? [...new Set([...paths].map(file => indexed.refsByPath.get(file))
        .concat([...ids].map(id => indexed.refsById.get(id))).filter(Boolean))] : []
    },
    lookupTurnsFor(scope, { paths, ids } = {}) {
      const indexed = snapshots.get(scope)
      if (!indexed) return {}
      const result = {}
      const record = (ref, turn) => {
        if (!ref || !Number.isSafeInteger(turn) || turn <= 0) return
        if (!(ref in result) || turn > result[ref]) result[ref] = turn
      }
      if (paths instanceof Map) for (const [file, turn] of paths) record(indexed.refsByPath.get(file), turn)
      if (ids instanceof Map) for (const [id, turn] of ids) record(indexed.refsById.get(id), turn)
      return result
    },
    entryForLookup(scope, { id, path: filePath } = {}) {
      const indexed = snapshots.get(scope)
      if (!indexed) return null
      if (typeof id === 'string' && id) return indexed.entriesById?.get(id) || null
      if (typeof filePath === 'string' && filePath) return indexed.entriesByPath?.get(path.resolve(filePath)) || null
      return null
    },
    // A deleted card's derived files (named after its file, as current() labels them); a game that reads them again regenerates them.
    removeCard: cardPath => files.removeLabelled(path.parse(String(cardPath)).name),
    // Old generations are a cache of JSON state (access is granted only to the current one).
    collect: options => files.collect(options),
    collectSoon: () => files.collectSoon(),
    stop: () => files.dispose(),
    async removeChat() {}, // Other games and saved versions may still use these derived files.
    async inspect(lookup) {
      const view = await current(lookup)
      return view ? { directory: view.root, directories: view.directories, version: view.key,
        files: view.rows.map(row => ({ path: row.path, title: row.title, ref: row.ref, category: row.category, lookupId: lookupId(row) })), clusters: [] } : null
    },
    async readEntry(ref, lookup) { const view = await current(lookup); return view?.rows.find(row => row.ref === ref)?.content },
    readResource(requested, lookup) { return readAuthorized(requested, lookup, file => fs.readFile(file, 'utf8')) },
    dispose(scope) { if (scope) snapshots.delete(scope) }
  }
}
