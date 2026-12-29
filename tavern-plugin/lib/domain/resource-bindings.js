import { access, stat } from 'node:fs/promises'
import path from 'node:path'
import { copyJsonTree } from './copy-json-tree.js'
import { acknowledgeCommittedWrite } from './commit-recovery.js'

const str = value => value == null ? '' : String(value)
async function exists(target) { try { await access(target); return true } catch { return false } }

// Owns binding persistence and its mutation queue. Filesystem operations join
// through mutate(), so rename/import/delete and binding edits share one lock.
export function createResourceBindings({ dataRoot, durableFiles, absolute, list, normalizeResourcePath, readWorldbookCommit }) {
  const bindingsPath = path.join(dataRoot, '.material-bindings.json')
  const worldBookBindingsPath = path.join(dataRoot, '.worldbook-bindings.json')
  const styleBindingsPath = path.join(dataRoot, '.style-reference-bindings.json')
  const legacyStyleDataPath = path.join(dataRoot, 'plugin-data', 'dsh-tavern-style-recall.json')
  // A card-library scan asks for the same binding table once per card, and every ask was
  // an open + read of an unchanged file. The text is kept against the file fingerprint and
  // parsed per call, so callers keep their own mutable copy; every write path drops it.
  const textCache = new Map()
  async function fingerprint(target) {
    try {
      const value = await stat(target, { bigint: true })
      return [value.dev, value.ino, value.size, value.mtimeNs, value.ctimeNs].join(':')
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }
  function forgetText(target) { textCache.delete(target) }
  async function readText(target) {
    const before = await fingerprint(target)
    const cached = textCache.get(target)
    if (before !== null && cached !== undefined && cached.revision === before) return cached.text
    try {
      const source = await durableFiles.read(target)
      if (source === undefined) { textCache.delete(target); return undefined }
      const text = source.toString('utf8')
      // An edit during the read must not be cached under the old fingerprint.
      if (before !== null && before === await fingerprint(target)) textCache.set(target, { revision: before, text })
      else textCache.delete(target)
      return text
    } catch (error) {
      if (error && error.code === 'ENOENT') { textCache.delete(target); return undefined }
      throw error
    }
  }
  async function readJsonCached(target) {
    const before = await fingerprint(target)
    const cached = textCache.get(target)
    if (before !== null && cached !== undefined && cached.revision === before) {
      if (cached.parsed === undefined) cached.parsed = JSON.parse(cached.text)
      return copyJsonTree(cached.parsed)
    }
    try {
      const source = await durableFiles.read(target)
      if (source === undefined) { textCache.delete(target); return undefined }
      const text = source.toString('utf8')
      const parsed = JSON.parse(text)
      // An edit during the read must not be cached under the old fingerprint.
      if (before !== null && before === await fingerprint(target)) textCache.set(target, { revision: before, text, parsed })
      else textCache.delete(target)
      return copyJsonTree(parsed)
    } catch (error) {
      if (error && error.code === 'ENOENT') { textCache.delete(target); return undefined }
      throw error
    }
  }
  async function readBindings() {
    const value = await readJsonCached(bindingsPath)
    return value !== null && typeof value === 'object' ? value : {}
  }

  async function writeBindings(bindings) {
    forgetText(bindingsPath)
    await durableFiles.write(bindingsPath, JSON.stringify(bindings, null, 2))
  }

  async function readWorldBookBindings(resolvePending = true) {
    const value = await readJsonCached(worldBookBindingsPath)
    const bindings = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
    if (resolvePending) {
      for (const [card, record] of Object.entries(bindings)) {
        const pending = record?.pendingChatCommit
        if (!pending) continue
        const committed = await readWorldbookCommit?.(pending.chatId) === record.compatibilityRevision
        if (committed) delete record.pendingChatCommit
        else if (Object.hasOwn(pending, 'previous')) bindings[card] = pending.previous
        else delete bindings[card]
      }
    }
    return bindings
  }

  async function writeWorldBookBindings(bindings) {
    forgetText(worldBookBindingsPath)
    await durableFiles.write(worldBookBindingsPath, JSON.stringify(bindings, null, 2))
  }

  function normalizeStyleBindings(raw) {
    const rawGlobal = raw?.global && typeof raw.global === 'object' ? raw.global
      : (raw?.settings && typeof raw.settings === 'object' ? raw.settings : null)
    const source = typeof rawGlobal?.source === 'string' ? rawGlobal.source : ''
    // A saved model mode from old plugin versions must never opt the player into novel excerpts on upgrade.
    const enabled = Boolean(source) && rawGlobal?.enabled === true
      && (rawGlobal?.mode === undefined || rawGlobal?.mode === 'novel')
    const rawCards = raw?.cards && typeof raw.cards === 'object' && !Array.isArray(raw.cards) ? raw.cards
      : (raw?.cardSources && typeof raw.cardSources === 'object' && !Array.isArray(raw.cardSources) ? raw.cardSources : {})
    const cards = {}
    for (const [cardPath, value] of Object.entries(rawCards)) {
      if (typeof cardPath !== 'string' || !cardPath) continue
      if (value === 'global') cards[cardPath] = 'global'
      else if (typeof value === 'string' && value) cards[cardPath] = value
    }
    return { global: { source, enabled }, cards }
  }

  async function readStyleBindings() {
    const text = await readText(styleBindingsPath)
    if (text !== undefined) {
      const value = JSON.parse(text)
      return normalizeStyleBindings(value !== null && typeof value === 'object' ? value : {})
    }
    const legacyText = await readText(legacyStyleDataPath).catch(() => undefined)
    if (legacyText !== undefined) {
      try {
        const value = JSON.parse(legacyText)
        return normalizeStyleBindings(value !== null && typeof value === 'object' ? value : {})
      } catch {}
    }
    return { global: { source: '', enabled: false }, cards: {} }
  }

  async function writeStyleBindings(bindings) {
    forgetText(styleBindingsPath)
    await durableFiles.write(styleBindingsPath, JSON.stringify(normalizeStyleBindings(bindings), null, 2))
  }

  async function styleReferenceBindings() {
    return await readStyleBindings()
  }

  async function styleReferenceForCard(cardPath) {
    const card = normalizeResourcePath(cardPath, 'card')
    const bindings = await readStyleBindings()
    if (!Object.prototype.hasOwnProperty.call(bindings.cards, card)) return ''
    const value = bindings.cards[card]
    return typeof value === 'string' ? value : ''
  }

  async function setGlobalStyleReference(patch = {}) {
    const current = await readStyleBindings()
    const sourceInput = patch.source !== undefined ? patch.source : current.global.source
    const enabledInput = patch.enabled !== undefined ? patch.enabled : current.global.enabled
    if (typeof sourceInput !== 'string' || typeof enabledInput !== 'boolean') {
      throw new TypeError('请选择参考小说并设置文风参考开关')
    }
    if (patch.mode !== undefined && patch.mode !== 'novel') {
      throw new Error('文风参考只支持从剧本库选段')
    }
    const source = sourceInput ? normalizeResourcePath(sourceInput, 'source') : ''
    if (source && (enabledInput || source !== current.global.source)) {
      if (!await exists(absolute(source))) throw new Error('剧本库里已找不到这本小说')
    }
    const global = { source, enabled: Boolean(source) && enabledInput }
    await writeStyleBindings({ ...current, global })
    return global
  }

  async function setCardStyleReference(cardPath, source) {
    if (typeof cardPath !== 'string' || !cardPath || (source !== null && typeof source !== 'string')) {
      throw new TypeError('请选择人物卡和文风参考设置')
    }
    const card = normalizeResourcePath(cardPath, 'card')
    if (!await exists(absolute(card))) throw new Error('人物卡库里已找不到这张卡')
    const current = await readStyleBindings()
    const cards = { ...current.cards }
    let nextSource = ''
    if (source === null || source === '') {
      delete cards[card]
      nextSource = ''
    } else if (source === 'global') {
      cards[card] = 'global'
      nextSource = 'global'
    } else {
      const material = normalizeResourcePath(source, 'source')
      if (!await exists(absolute(material))) throw new Error('剧本库里已找不到这本小说')
      cards[card] = material
      nextSource = material
    }
    await writeStyleBindings({ ...current, cards })
    return { cardPath: card, source: nextSource }
  }

  async function setBookStyleReferenceCards({ source, add = [], remove = [] } = {}) {
    if (typeof source !== 'string' || !source || !Array.isArray(add) || !Array.isArray(remove)
      || [...add, ...remove].some(id => typeof id !== 'string' || !id)) {
      throw new TypeError('请选择小说和人物卡')
    }
    const material = normalizeResourcePath(source, 'source')
    const normalizedAdd = add.map(id => normalizeResourcePath(id, 'card'))
    const normalizedRemove = remove.map(id => normalizeResourcePath(id, 'card'))
    if (normalizedAdd.length) {
      if (!await exists(absolute(material))) throw new Error('剧本库里已找不到这本小说')
      for (const card of normalizedAdd) {
        if (!await exists(absolute(card))) throw new Error('人物卡库里已找不到部分所选人物卡')
      }
    }
    const current = await readStyleBindings()
    const cards = { ...current.cards }
    // A stale editor cannot remove a card another editor has moved to a different book or turned off.
    for (const card of normalizedRemove) if (cards[card] === material) delete cards[card]
    for (const card of normalizedAdd) cards[card] = material
    await writeStyleBindings({ ...current, cards })
    return { source: material, cards }
  }

  async function globalWorldBookSources() {
    const bindings = await readWorldBookBindings()
    return (bindings.$global?.sources || []).map(source => ({ kind: 'standalone', path: normalizeResourcePath(source.path, 'worldbook') }))
  }

  async function setGlobalWorldBook(relative, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('全局生效开关必须为布尔值')
    const bookPath = normalizeResourcePath(relative, 'worldbook')
    if (enabled && !await exists(absolute(bookPath))) throw new Error('世界书不存在: ' + bookPath)
    const bindings = await readWorldBookBindings()
    if ((bindings.$global?.sources || []).some(source => source.path === bookPath) === enabled) return enabled
    const sources = (bindings.$global?.sources || []).filter(source => source.path !== bookPath)
    if (enabled) sources.push({ kind: 'standalone', path: bookPath })
    bindings.$global = { version: 2, sources }
    await writeWorldBookBindings(bindings)
    return enabled
  }

  async function worldBookBindingForCard(cardPath) {
    const card = normalizeResourcePath(cardPath, 'card')
    const bindings = await readWorldBookBindings()
    if (!Object.prototype.hasOwnProperty.call(bindings, card)) return { kind: 'default' }
    const value = bindings[card]
    if (value?.version === 2 && Array.isArray(value.sources)) {
      const sources = await Promise.all(value.sources.map(async source => source.kind === 'embedded'
        ? { kind: 'embedded', cardPath: normalizeResourcePath(source.cardPath, 'card'), available: await exists(absolute(normalizeResourcePath(source.cardPath, 'card'))) }
        : { kind: 'standalone', path: normalizeResourcePath(source.path, 'worldbook'), available: await exists(absolute(normalizeResourcePath(source.path, 'worldbook'))) }))
      return { kind: 'multiple', sources, ...(value.compatibilityRevision && { compatibilityRevision: value.compatibilityRevision }) }
    }
    if (value === null) return { kind: 'none' }
    if (typeof value === 'string') {
      const worldBookPath = normalizeResourcePath(value, 'worldbook')
      return { kind: 'standalone', path: worldBookPath, available: await exists(absolute(worldBookPath)) }
    }
    if (value && value.kind === 'embedded') {
      const ownerCardPath = normalizeResourcePath(value.cardPath, 'card')
      return { kind: 'embedded', cardPath: ownerCardPath, available: await exists(absolute(ownerCardPath)) }
    }
    return { kind: 'none' }
  }

  async function bindWorldBook(cardPath, locator) {
    const card = normalizeResourcePath(cardPath, 'card')
    if (!await exists(absolute(card))) throw new Error('人物卡不存在: ' + card)
    const bindings = await readWorldBookBindings()
    if (locator === undefined || locator === null || str(locator) === '') {
      delete bindings[card]
      await writeWorldBookBindings(bindings)
      return { kind: 'default' }
    }
    if (locator && typeof locator === 'object' && locator.kind === 'embedded') {
      const ownerCardPath = normalizeResourcePath(locator.cardPath, 'card')
      if (!await exists(absolute(ownerCardPath))) throw new Error('人物卡不存在: ' + ownerCardPath)
      bindings[card] = { kind: 'embedded', cardPath: ownerCardPath }
      await writeWorldBookBindings(bindings)
      return { kind: 'embedded', cardPath: ownerCardPath, available: true }
    }
    const worldBookValue = locator && typeof locator === 'object' && locator.kind === 'standalone' ? locator.path : locator
    const worldBook = normalizeResourcePath(worldBookValue, 'worldbook')
    if (!await exists(absolute(worldBook))) throw new Error('世界书不存在: ' + worldBook)
    bindings[card] = worldBook
    await writeWorldBookBindings(bindings)
    return { kind: 'standalone', path: worldBook, available: true }
  }

  async function bindWorldBooks(cardPath, sources, transaction) {
    const card = normalizeResourcePath(cardPath, 'card')
    if (!await exists(absolute(card))) throw new Error('人物卡不存在: ' + card)
    if (typeof sources === 'function') {
      sources = await sources()
      if (sources === undefined) return await worldBookBindingForCard(card)
    }
    if (!Array.isArray(sources)) throw new Error('世界书绑定需要有序列表')
    const normalized = []
    const seen = new Set()
    for (const source of sources) {
      const item = source?.kind === 'embedded'
        ? { kind: 'embedded', cardPath: normalizeResourcePath(source.cardPath, 'card') }
        : { kind: 'standalone', path: normalizeResourcePath(source?.path, 'worldbook') }
      const key = JSON.stringify(item)
      if (seen.has(key)) throw new Error('不能重复绑定同一本世界书')
      if (!await exists(absolute(item.path || item.cardPath))) throw new Error('世界书来源不存在: ' + (item.path || item.cardPath))
      seen.add(key)
      normalized.push(item)
    }
    const bindings = await readWorldBookBindings()
    const previous = bindings[card]
    const compatibilityRevision = transaction?.revision ?? previous?.compatibilityRevision
    const next = { version: 2, sources: normalized, ...(compatibilityRevision && { compatibilityRevision }) }
    async function write(record) {
      if (record === undefined) delete bindings[card]
      else bindings[card] = record
      await acknowledgeCommittedWrite(async () => { await writeWorldBookBindings(bindings); return true }, async () => {
        const persisted = (await readWorldBookBindings(false))[card]
        return JSON.stringify(persisted) === JSON.stringify(record) ? true : undefined
      })
    }
    await transaction?.validate()
    if (transaction?.chatId) {
      // The same file that owns the default holds the unpublished replacement.
      // Readers keep the previous binding until the chat journal acknowledges
      // the revision, even if the service exits before the final cleanup.
      const pending = { ...next, pendingChatCommit: { chatId: transaction.chatId, previous } }
      await write(pending)
      try { await transaction.commit() }
      catch (error) {
        if (await readWorldbookCommit(transaction.chatId) !== compatibilityRevision) {
          await write(previous).catch(() => {}) // Readers still see the previous binding.
          throw error
        }
      }
      // The journal has committed. A failed cleanup leaves a recoverable record.
      await write(next).catch(() => {})
    } else {
      await transaction?.commit()
      await write(next)
    }
    return await worldBookBindingForCard(card)
  }

  async function unbindWorldBook(cardPath) {
    const card = normalizeResourcePath(cardPath, 'card')
    const bindings = await readWorldBookBindings()
    bindings[card] = null
    await writeWorldBookBindings(bindings)
    return { kind: 'none' }
  }

  async function legacyScriptForCard(cardPath) {
    const normalized = normalizeResourcePath(cardPath, 'card')
    const stem = path.posix.basename(normalized, path.posix.extname(normalized))
    const prefix = 'scripts/' + stem + '/'
    return (await list('script')).find(function (item) { return item.startsWith(prefix) })
  }

  async function scriptForCard(cardPath) {
    const normalized = normalizeResourcePath(cardPath, 'card')
    const bindings = await readBindings()
    const materialPath = bindings[normalized]
    if (typeof materialPath === 'string' && await exists(absolute(materialPath))) return normalizeResourcePath(materialPath, 'source')
    return await legacyScriptForCard(normalized)
  }

  async function scriptBindingsForCards(cardPaths) {
    const cards = Array.from(new Set((Array.isArray(cardPaths) ? cardPaths : []).map(function (cardPath) {
      return normalizeResourcePath(cardPath, 'card')
    })))
    if (cards.length === 0) return {}
    const [bindings, materialPaths, legacyPaths] = await Promise.all([readBindings(), list('source'), list('script')])
    const availableMaterials = new Set(materialPaths)
    const result = {}
    for (const cardPath of cards) {
      const materialPath = bindings[cardPath]
      if (typeof materialPath === 'string') {
        try {
          const normalizedMaterial = normalizeResourcePath(materialPath, 'source')
          if (availableMaterials.has(normalizedMaterial)) { result[cardPath] = normalizedMaterial; continue }
        } catch {}
      }
      const stem = path.posix.basename(cardPath, path.posix.extname(cardPath))
      const prefix = 'scripts/' + stem + '/'
      const legacyPath = legacyPaths.find(function (candidate) { return candidate.startsWith(prefix) })
      if (legacyPath) result[cardPath] = legacyPath
    }
    return result
  }

  async function bindMaterial(cardPath, materialPath) {
    const card = normalizeResourcePath(cardPath, 'card')
    const material = normalizeResourcePath(materialPath, 'source')
    if (!await exists(absolute(card))) throw new Error('人物卡不存在: ' + card)
    if (!await exists(absolute(material))) throw new Error('剧本不存在: ' + material)
    const bindings = await readBindings()
    const boundCard = Object.keys(bindings).find(function (candidate) { return candidate !== card && bindings[candidate] === material })
    if (boundCard !== undefined) throw new Error('剧本已绑定人物卡：' + boundCard)
    bindings[card] = material
    await writeBindings(bindings)
    return material
  }

  async function unbindMaterial(cardPath) {
    const card = normalizeResourcePath(cardPath, 'card')
    const bindings = await readBindings()
    const materialPath = bindings[card]
    delete bindings[card]
    await writeBindings(bindings)
    return typeof materialPath === 'string' ? materialPath : null
  }

  async function cardsForMaterial(materialPath) {
    const material = normalizeResourcePath(materialPath, 'source')
    const bindings = await readBindings()
    return Object.keys(bindings).filter(function (cardPath) { return bindings[cardPath] === material })
  }

  async function prepareRemove(normalized, kind) {
    let worldBookBindings = null
    let worldBookBindingsChanged = false
    if (kind === 'card' || kind === 'worldbook') {
      worldBookBindings = await readWorldBookBindings()
      if (kind === 'card' && Object.prototype.hasOwnProperty.call(worldBookBindings, normalized)) {
        delete worldBookBindings[normalized]
        worldBookBindingsChanged = true
      }
      for (const [cardPath, value] of Object.entries(worldBookBindings)) {
        if (value?.version !== 2 || !Array.isArray(value.sources)) continue
        const sources = value.sources.filter(source => (kind === 'card' ? source.cardPath : source.path) !== normalized)
        if (sources.length !== value.sources.length) {
          worldBookBindings[cardPath] = { version: 2, sources }
          worldBookBindingsChanged = true
        }
      }
      if (kind === 'card') {
        for (const cardPath of Object.keys(worldBookBindings)) {
          const value = worldBookBindings[cardPath]
          if (value && typeof value === 'object' && value.kind === 'embedded' && value.cardPath === normalized) {
            worldBookBindings[cardPath] = null
            worldBookBindingsChanged = true
          }
        }
      }
      if (kind === 'worldbook') {
        for (const cardPath of Object.keys(worldBookBindings)) {
          if (worldBookBindings[cardPath] === normalized) {
            worldBookBindings[cardPath] = null
            worldBookBindingsChanged = true
          }
        }
      }
    }
    let styleBindings = null
    let styleBindingsChanged = false
    if (kind === 'card' || kind === 'source') {
      styleBindings = await readStyleBindings()
      if (kind === 'card' && Object.prototype.hasOwnProperty.call(styleBindings.cards, normalized)) {
        delete styleBindings.cards[normalized]
        styleBindingsChanged = true
      }
      if (kind === 'source') {
        if (styleBindings.global.source === normalized) {
          styleBindings.global = { source: '', enabled: false }
          styleBindingsChanged = true
        }
        for (const cardPath of Object.keys(styleBindings.cards)) {
          if (styleBindings.cards[cardPath] === normalized) {
            delete styleBindings.cards[cardPath]
            styleBindingsChanged = true
          }
        }
      }
    }
    return async plan => {
      if (worldBookBindingsChanged) {
        forgetText(worldBookBindingsPath)
        await plan.write(worldBookBindingsPath, JSON.stringify(worldBookBindings, null, 2))
      }
      if (styleBindingsChanged) {
        forgetText(styleBindingsPath)
        await plan.write(styleBindingsPath, JSON.stringify(normalizeStyleBindings(styleBindings), null, 2))
      }
    }
  }
  async function prepareRename(oldPath, newPath, kind) {
    const bindings = await readBindings()
    let bindingsChanged = false
    if (kind === 'card' && Object.prototype.hasOwnProperty.call(bindings, oldPath)) {
      bindings[newPath] = bindings[oldPath]
      delete bindings[oldPath]
      bindingsChanged = true
    } else if (kind === 'source') {
      for (const cardPath of Object.keys(bindings)) {
        if (bindings[cardPath] === oldPath) { bindings[cardPath] = newPath; bindingsChanged = true }
      }
    }
    const styleBindings = await readStyleBindings()
    let styleBindingsChanged = false
    if (kind === 'card' && Object.prototype.hasOwnProperty.call(styleBindings.cards, oldPath)) {
      styleBindings.cards[newPath] = styleBindings.cards[oldPath]
      delete styleBindings.cards[oldPath]
      styleBindingsChanged = true
    } else if (kind === 'source') {
      if (styleBindings.global.source === oldPath) {
        styleBindings.global = { ...styleBindings.global, source: newPath }
        styleBindingsChanged = true
      }
      for (const cardPath of Object.keys(styleBindings.cards)) {
        if (styleBindings.cards[cardPath] === oldPath) {
          styleBindings.cards[cardPath] = newPath
          styleBindingsChanged = true
        }
      }
    }
    const worldBookBindings = await readWorldBookBindings()
    let worldBookBindingsChanged = false
    if (kind === 'card' && Object.prototype.hasOwnProperty.call(worldBookBindings, oldPath)) {
      worldBookBindings[newPath] = worldBookBindings[oldPath]
      delete worldBookBindings[oldPath]
      worldBookBindingsChanged = true
    }
    for (const value of Object.values(worldBookBindings)) {
      if (value?.version !== 2 || !Array.isArray(value.sources)) continue
      for (const source of value.sources) {
        const key = kind === 'card' ? 'cardPath' : kind === 'worldbook' ? 'path' : null
        if (key && source[key] === oldPath) { source[key] = newPath; worldBookBindingsChanged = true }
      }
    }
    if (kind === 'card') {
      for (const cardPath of Object.keys(worldBookBindings)) {
        const value = worldBookBindings[cardPath]
        if (value && typeof value === 'object' && value.kind === 'embedded' && value.cardPath === oldPath) {
          worldBookBindings[cardPath] = { kind: 'embedded', cardPath: newPath }
          worldBookBindingsChanged = true
        }
      }
    } else if (kind === 'worldbook') {
      for (const cardPath of Object.keys(worldBookBindings)) {
        if (worldBookBindings[cardPath] === oldPath) { worldBookBindings[cardPath] = newPath; worldBookBindingsChanged = true }
      }
    }
    return async plan => {
      if (bindingsChanged) { forgetText(bindingsPath); await plan.write(bindingsPath, JSON.stringify(bindings, null, 2)) }
      if (worldBookBindingsChanged) { forgetText(worldBookBindingsPath); await plan.write(worldBookBindingsPath, JSON.stringify(worldBookBindings, null, 2)) }
      if (styleBindingsChanged) { forgetText(styleBindingsPath); await plan.write(styleBindingsPath, JSON.stringify(normalizeStyleBindings(styleBindings), null, 2)) }
    }
  }
  let tail = Promise.resolve()
  const edit = Object.freeze({ bindMaterial, prepareRemove, prepareRename,
    readMaterials: readBindings, writeMaterials: writeBindings })
  function mutate(work) {
    const operation = tail.catch(() => {}).then(() => work(edit))
    tail = operation
    return operation
  }
  const serialized = work => (...args) => mutate(() => work(...args))
  return Object.freeze({
    mutate, globalWorldBookSources, worldBookBindingForCard, scriptForCard, scriptBindingsForCards,
    cardsForMaterial, legacyScriptForCard, styleReferenceBindings, styleReferenceForCard,
    setGlobalWorldBook: serialized(setGlobalWorldBook), bindMaterial: serialized(bindMaterial),
    unbindMaterial: serialized(unbindMaterial), bindWorldBook: serialized(bindWorldBook),
    bindWorldBooks: serialized(bindWorldBooks), unbindWorldBook: serialized(unbindWorldBook),
    setGlobalStyleReference: serialized(setGlobalStyleReference),
    setCardStyleReference: serialized(setCardStyleReference),
    setBookStyleReferenceCards: serialized(setBookStyleReferenceCards)
  })
}
