import { serialQueue } from './card-app/storage.js'
import { limitConcurrency } from './concurrency.js'
import {
  createFormatWorldbooks, FORMAT_WORLDBOOK_GROUPS, FORMAT_WORLDBOOK_MODES,
  isCustomWorldbookId, normalizeFormatWorldbook,
} from './format-worldbooks.js'
import { normalizeEntryActivation } from './planner-context.js'

function bookKey(key) {
  if (key && !FORMAT_WORLDBOOK_GROUPS.includes(key)) throw new Error('世界书分组无效')
  return key || 'main'
}

export function builtInWorldbook(id) {
  if (typeof id !== 'string') return null
  const [format, group, extra] = id.split(':')
  if (extra !== undefined || !FORMAT_WORLDBOOK_MODES.includes(format) || !FORMAT_WORLDBOOK_GROUPS.includes(group)) return null
  return { format, group }
}

function parseImport(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value) } catch { /* Plain text is also a supported format. */ }
  }
  return value
}

// Backups use full documents, including entry IDs and defaultSeed for upgrades.
// Earlier imports also accepted flat arrays and nested maps with empty rows.
function importDocument(raw) {
  if (typeof raw === 'string' && raw.trim()) return normalizeFormatWorldbook(raw, { name: '导入的世界书' })
  if (!raw || typeof raw !== 'object') return null
  if (Array.isArray(raw.entries)) {
    const entries = raw.entries.map(entry => entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {})
    return normalizeFormatWorldbook({ ...raw, entries })
  }
  const [title, first] = Object.entries(raw)[0] ?? []
  const rows = Array.isArray(raw) ? raw : raw.entries ?? first?.entries
  if (!rows || typeof rows !== 'object') return null
  const entries = Object.values(rows).filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry))
  const name = Array.isArray(raw) ? '导入的世界书' : raw.name ?? title
  const book = normalizeFormatWorldbook({ name, entries })
  book.entries = book.entries.filter(entry => entry.content.trim())
  return book.entries.length ? book : null
}

function validatePatch(patch, backendIds) {
  if (patch.activation !== undefined && !['always', 'keywords'].includes(patch.activation)) throw new Error('注入方式只能选常驻或关键词触发')
  for (const [key, label] of [['keywords', '关键词'], ['andKeywords', '附加条件']]) {
    const values = patch[key]
    if (values !== undefined && (!Array.isArray(values) || values.length > 64 || values.some(x => typeof x !== 'string' || x.length > 200))) {
      throw new Error(label + '最多 64 个，每个最多 200 字')
    }
  }
  if (patch.backends !== undefined && (!Array.isArray(patch.backends) || patch.backends.some(id => !backendIds.has(id)))) throw new Error('请选择支持的生图渠道类型')
}

function entrySnapshot(entry) {
  return JSON.stringify([entry?.comment, entry?.content, entry?.enabled !== false, normalizeEntryActivation(entry)])
}

function editEntry(entries, input, patch) {
  const index = Number(input.index)
  if (!Number.isInteger(index) || index < 0 || index >= entries.length) throw new Error('条目不存在')
  const entry = entries[index]
  if (input.expectedEntry !== undefined && entrySnapshot(entry) !== entrySnapshot(input.expectedEntry)) {
    throw new Error('条目已更新，请重新载入后再保存或删除')
  }
  if (input.moveTo !== undefined) {
    const target = input.moveTo
    if (!Number.isInteger(target) || target < 0 || target >= entries.length) throw new Error('目标位置无效')
    const order = input.orderSnapshot
    if (!Array.isArray(order) || order.length !== entries.length || entries.some((item, i) => {
      const row = order[i]
      return !Array.isArray(row) || row.length !== 2 || row[0] !== item.comment || row[1] !== item.content
    })) throw new Error('规则组已更新，请重新载入再排序')
    entries.splice(target, 0, entries.splice(index, 1)[0])
  } else if (input.remove === true) {
    entries.splice(index, 1)
  } else {
    if (typeof patch.comment === 'string') entry.comment = patch.comment
    if (typeof patch.content === 'string') entry.content = patch.content
    if (typeof patch.enabled === 'boolean') entry.enabled = patch.enabled
    Object.assign(entry, normalizeEntryActivation({ ...entry, ...patch }))
  }
}

// Validate the whole set before changing any part of the library.
export function prepareWorldbookRestore(data) {
  const ids = new Set()
  const named = (data.namedWorldbooks ?? []).map(({ id, document }) => {
    if (!isCustomWorldbookId(id) || ids.has(id)) throw new Error('命名世界书备份标识无效或重复')
    ids.add(id)
    const book = normalizeFormatWorldbook(document)
    if (book.purpose !== undefined && !['image', 'character'].includes(book.purpose)) throw new Error('命名世界书用途无效')
    return { id, book }
  })
  const formats = []
  const legacy = { main: data.worldbook, outfits: data.worldbookOutfits }
  for (const mode of FORMAT_WORLDBOOK_MODES) {
    const books = data.formatWorldbooks?.[mode] ?? (mode === 'structured' ? {} : legacy)
    for (const key of FORMAT_WORLDBOOK_GROUPS) formats.push({ mode, key, book: importDocument(books[key]) })
  }
  return { named, formats }
}

export function createWorldbookService({ root, defaultFormat, backendIds, logger }) {
  const store = createFormatWorldbooks({ root })
  // Serialize the entire read/modify/write, including upgrades and restores.
  const write = serialQueue()
  const readFile = limitConcurrency(8)

  function format(value) {
    const mode = value || defaultFormat()
    if (!FORMAT_WORLDBOOK_MODES.includes(mode)) throw new Error('世界书格式无效')
    return mode
  }

  async function requireBook(id) {
    const book = await store.readLibraryBook(id)
    if (!book) throw new Error('世界书不存在')
    return book
  }

  async function readSelected(id, purpose) {
    const builtIn = builtInWorldbook(id)
    if (builtIn && (builtIn.group === 'outfits' ? 'character' : 'image') === purpose) {
      return { book: await store.readBook(builtIn.format, builtIn.group), format: builtIn.format }
    }
    const book = await requireBook(id)
    if (book.purpose !== purpose) throw new Error('世界书用途不符')
    return { book }
  }

  async function selected(id, purpose) {
    if (!id) return null
    try { return await readSelected(id, purpose) }
    catch (error) {
      logger.warn?.('配图世界书读取失败，使用内置规则：' + error.message)
      return null
    }
  }

  // The planner needs a stable entry index, without the editor's per-book summaries.
  async function plannerEntries(id, mode, agentRules, { strict = false } = {}) {
    const selection = strict && id ? await readSelected(id, 'image') : await selected(id, 'image')
    if (selection) {
      const entries = selection.book.entries.map((entry, index) => ({ ...entry, index }))
      return { id, name: selection.book.name, entries, mode: selection.format || mode, selected: true }
    }
    const books = await store.readBookSet(format(mode))
    const entries = FORMAT_WORLDBOOK_GROUPS.flatMap(key => books[key].entries)
    if (agentRules) entries.unshift(...(await agentRules).map(entry => ({ ...entry })))
    entries.forEach((entry, index) => { entry.index = index })
    return { id: '', name: books.main.name, entries, mode, selected: false }
  }

  async function libraryBooks(purpose) {
    const ids = await store.listLibraryBooks()
    const books = await Promise.all(ids.map(id => readFile(async () => {
      try {
        const document = purpose ? await store.readLibrarySummary(id) : await store.readLibraryBook(id)
        if (!document) return null
        if (!purpose) return { id, document }
        return document.purpose === purpose ? { id, name: document.name } : null
      } catch (error) {
        if (!purpose) throw error
        logger.warn?.('跳过无效的世界书 ' + id + '：' + error.message)
        return null
      }
    })))
    return books.filter(Boolean)
  }

  function saveLibraryBook(input) {
    const source = parseImport(input.worldbook)
    const imported = source === undefined ? null : normalizeFormatWorldbook(source, { name: input.fileName || '导入的世界书' })
    if (imported && !imported.entries.length) throw new Error('没能从这份内容里读出任何条目')
    const name = String(input.name ?? imported?.name ?? '').trim()
    if (!name || name.length > 100) throw new Error('世界书名称需要 1–100 个字符')
    const { purpose, bookId } = input
    if (!['image', 'character'].includes(purpose)) throw new Error('世界书用途无效')
    return write(async () => {
      if (!bookId) return store.createLibraryBook({ ...imported, name, purpose, entries: imported?.entries ?? [] })
      const book = await requireBook(bookId)
      if (book.purpose !== purpose) throw new Error('世界书用途不符')
      await store.writeLibraryBook(bookId, { ...book, name })
      return bookId
    })
  }

  function removeLibraryBook({ bookId, purpose, expectedName }, commit) {
    return write(async () => {
      const book = await requireBook(bookId)
      if (book.purpose !== purpose || book.name !== expectedName) throw new Error('世界书已变更，请重新选择')
      await store.archiveLibraryBook(bookId, commit)
    })
  }

  async function importBook(input) {
    const key = bookKey(input.book)
    const mode = format(input.format)
    const book = importDocument(parseImport(input.worldbook))
    if (!book?.entries.length) throw new Error('没能从这份内容里读出任何条目')
    await write(() => store.writeBook(mode, key, book))
    logger.info?.('dsh-tavern-image: 已导入世界书《' + book.name + '》' + book.entries.length + ' 条')
    return { book: key, name: book.name, count: book.entries.length }
  }

  function updateEntries({ bookId, book, format: requested }, change) {
    const key = bookId || bookKey(book)
    const mode = bookId ? null : format(requested)
    return write(async () => {
      const doc = bookId ? await requireBook(bookId) : await store.readBook(mode, key)
      change(doc.entries)
      if (bookId) await store.writeLibraryBook(bookId, doc)
      else await store.writeBook(mode, key, doc)
      return { book: key, count: doc.entries.length }
    })
  }

  function updateEntry(input) {
    const patch = input.patch && typeof input.patch === 'object' ? input.patch : {}
    validatePatch(patch, backendIds)
    return updateEntries(input, entries => editEntry(entries, input, patch))
  }

  async function addEntry(input) {
    const result = await updateEntries(input, entries => {
      entries.push({ comment: String(input.comment ?? '新条目'), content: String(input.content ?? ''), enabled: true, ...normalizeEntryActivation({}) })
    })
    return { ...result, index: result.count - 1 }
  }

  async function exportBook({ bookId, format: requested, book }, includeIndex = false) {
    if (bookId) return { worldbook: await requireBook(bookId) }
    const mode = format(requested)
    if (!includeIndex) return { worldbookFormat: mode, worldbook: book ? await store.readBook(mode, bookKey(book)) : await store.readFormat(mode) }
    const { worldbook, books } = await store.readWithIndex(mode, book ? bookKey(book) : null)
    return { worldbookFormat: mode, worldbookName: worldbook.name, worldbook, worldbookBooks: books }
  }

  async function backup() {
    const current = format()
    const [pairs, namedWorldbooks] = await Promise.all([
      Promise.all(FORMAT_WORLDBOOK_MODES.map(async mode => [mode, await store.readBookSet(mode)])),
      libraryBooks(),
    ])
    const formatWorldbooks = Object.fromEntries(pairs)
    const { main, outfits } = formatWorldbooks[current]
    return { worldbook: main, worldbookOutfits: outfits, formatWorldbooks, namedWorldbooks }
  }

  function restore({ formats, named }) {
    return write(async () => {
      const written = [], skipped = []
      for (const { mode, key, book } of formats) {
        const label = mode + '/' + key + ' 世界书'
        if (book) {
          await store.writeBook(mode, key, book)
          written.push(label)
        } else skipped.push(label)
      }
      for (const { id, book } of named) {
        await store.writeLibraryBook(id, book)
        written.push('世界书「' + book.name + '」')
      }
      return { written, skipped }
    })
  }

  return {
    format, readSelected, selected, plannerEntries, libraryBooks, saveLibraryBook, removeLibraryBook, importBook, updateEntry, addEntry,
    exportBook, backup, restore,
    load: mode => store.readFormat(format(mode)),
    upgradeStatus: key => store.getUpgradeStatus(bookKey(key)),
    upgrade: input => write(() => store.applyDefaultUpgrade(bookKey(input.book), input)),
  }
}
