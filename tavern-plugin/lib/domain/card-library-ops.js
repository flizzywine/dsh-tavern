import { CARD_ID } from '../card-storage.js'
import { countGamesByCard, lastPlayedByCard, orderCardsForLibrary } from './card-list-order.js'
import { normalizeResourcePath } from './file-resources.js'
import { runningUserPlugins } from './user-plugins.js'

function str(v) {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

export function presentUserPreferenceProfile(value) {
  const confirmed = value?.confirmed || null
  const draft = value?.draft || null
  function presentEntry(entry) {
    return entry && {
      summary: str(entry.summary),
      injectionText: str(entry.injectionText),
      dimensions: Array.isArray(entry.dimensions) ? entry.dimensions : [],
      rawAnswers: Array.isArray(entry.rawAnswers) ? entry.rawAnswers : [],
      uncertainties: Array.isArray(entry.uncertainties) ? entry.uncertainties : [],
    }
  }
  return {
    defaultProfileId: '',
    profileId: value?.profileId,
    name: value?.name,
    profiles: value?.profiles || [],
    hasDraft: draft !== null,
    draftRevision: Number(draft?.revision) || 0,
    hasConfirmed: confirmed !== null,
    confirmedRevision: Number(confirmed?.profileRevision) || 0,
    defaultEnabled: false,
    draft: presentEntry(draft),
    confirmed: confirmed && { ...presentEntry(confirmed), confirmedAt: Number(confirmed.confirmedAt) || 0 },
  }
}

// 人物卡库「复制」/「另存副本」: a new file with a new meta.id (or mod settings would follow the wrong card); the stage
// settings and pack bindings live in the card JSON (extensions.dsh_tavern) and come along. Without a name the copy
// keeps the card's name and is numbered 「原名 (n)」. The world book binding is keyed by card path, so the copy gets the
// same books (its own embedded book instead of the source's); it goes into the source's group. Chats, CG unlocks
// and the bound script stay with the source card.
export function createDuplicateCard({ fileResources, cardOrganization }) {
  return async function duplicateCard(cardPath, name) {
    const source = normalizeResourcePath(cardPath, 'card')
    const chosen = str(name).trim()
    const copy = chosen
      ? await fileResources.copyCard(source, chosen)
      : await fileResources.copyCard(source, source.split('/').pop(), { keepName: true, numbered: true })
    const binding = await fileResources.worldBookBindingForCard(source)
    const own = item => item.cardPath === source ? copy.path : item.cardPath
    if (binding.kind === 'multiple') {
      await fileResources.bindWorldBooks(copy.path, binding.sources.filter(item => item.available)
        .map(item => item.kind === 'embedded' ? { kind: 'embedded', cardPath: own(item) } : { kind: 'standalone', path: item.path }))
    } else if (binding.kind === 'standalone' && binding.available) {
      await fileResources.bindWorldBook(copy.path, binding.path)
    } else if (binding.kind === 'embedded' && binding.available) {
      await fileResources.bindWorldBook(copy.path, { kind: 'embedded', cardPath: own(binding) })
    } else if (binding.kind === 'none') {
      await fileResources.unbindWorldBook(copy.path)
    }
    const tags = (await cardOrganization.read()).cards[source]?.tags
    if (tags?.length) await cardOrganization.update({ action: 'cards', paths: [copy.path], tags }, [copy.path])
    return { path: copy.path, sourcePath: source, imageCopied: copy.imageCopied }
  }
}

export function createCardLibraryOps({
  fileResources,
  cardStorage,
  cardPreparation,
  cardSummaries,
  cardDeletion,
  cardPlugins,
  cardPluginRuntime,
  cardStoryGraphs,
  cardOrganization,
  scriptOrganization,
  castAssets,
  conversationRegistry,
  listSources,
  readCardWorkspace,
  updateCard,
  updateIndex,
  readChat,
  writeChat,
  movePlayerPersonaBinding,
  replaceCardFiles,
  revertCardFiles,
  getCardLeftovers,
}) {
  const duplicateCard = createDuplicateCard({ fileResources, cardOrganization })

  const replaceCard = (cardPath, input) => cardPluginRuntime.commit(async () => {
    const before = (await castAssets.read(normalizeResourcePath(cardPath, 'card'))).plugins || []
    const card = await replaceCardFiles(cardPath, input)
    const after = (await castAssets.read(card.path)).plugins || []
    return { card, before, after }
  }, async ({ card, before, after }, reloadPlugins) => {
    if (!before.length && !after.length) return card
    const existing = new Map(before.filter(plugin => plugin.enabled === true).map(plugin => [plugin.name, plugin.sha256]))
    const changed = after.filter(plugin => plugin.enabled === true && (existing.get(plugin.name) !== plugin.sha256
      || runningUserPlugins.get(plugin.name)?.sha256 !== plugin.sha256))
    return { ...card, pluginRuntime: await reloadPlugins(changed.map(plugin => plugin.name)) }
  })

  const revertCardUpdate = updateId => cardPluginRuntime.commit(() => revertCardFiles(updateId), async (result, reloadPlugins) => {
    const { plugins = [] } = await castAssets.read(result.path)
    await reloadPlugins(plugins.filter(plugin => plugin.enabled === true).map(plugin => plugin.name))
    return result
  })

  async function listCards() {
    const cardPaths = await fileResources.list('card')
    const scriptBindings = await fileResources.scriptBindingsForCards(cardPaths)
    // One listing per cover directory for the whole library; asking per card made
    // this N listings of N entries.
    const covers = await fileResources.cardCoverNames(cardPaths).catch(() => null)
    const cards = await Promise.all(cardPaths.map(async function (cardPath) {
      try {
        const [card, hasImage] = await Promise.all([cardSummaries.read(cardPath), fileResources.hasCardImage(cardPath, covers)])
        const scriptPath = scriptBindings[cardPath]
        return {
          path: cardPath,
          name: card.name,
          importedAt: card.importedAt,
          hasOpeningForm: card.hasOpeningForm,
          ...(card.openingPage ? { openingPage: card.openingPage } : {}),
          ...(card.entryStart ? { entryStart: true } : {}),
          ...(card.gameMode ? { gameMode: card.gameMode } : {}),
          hasImage,
          script: scriptPath === undefined ? null : { path: scriptPath, title: scriptPath.split('/').pop() },
        }
      } catch {
        // A broken working file must not hide the remaining library. Keep its
        // identity visible; do not leak parser excerpts or overwrite evidence.
        return {
          path: cardPath,
          name: cardPath.split('/').pop().replace(/\.[^.]+$/, ''),
          importedAt: 0,
          hasImage: false,
          script: null,
          readError: '人物卡无法读取，请检查文件格式或访问权限：' + cardPath,
        }
      }
    }))
    const conversations = await conversationRegistry.list().catch(() => [])
    const gameCounts = countGamesByCard(conversations)
    const lastPlayed = lastPlayedByCard(conversations)
    return await cardOrganization.project(orderCardsForLibrary(cards, { gameCounts })
      .map(card => lastPlayed.has(card.path) ? { ...card, lastPlayedAt: lastPlayed.get(card.path) } : card))
  }

  async function listTavernResources() {
    const [cards, sources, styleBindings] = await Promise.all([
      listCards(),
      listSources(),
      fileResources.styleReferenceBindings(),
    ])
    const styleCards = styleBindings.cards || {}
    const globalStyle = styleBindings.global || { source: '', enabled: false }
    return {
      cards: cards.map(function (card) {
        return {
          ...card,
          styleReference: Object.prototype.hasOwnProperty.call(styleCards, card.path) ? styleCards[card.path] : '',
        }
      }),
      globalStyleReference: globalStyle,
      resources: await scriptOrganization.project(sources.map(function (source) {
        const boundCards = cards.filter(function (card) { return card.script !== null && card.script.path === source.path }).map(function (card) { return { path: card.path, name: card.name } })
        const styleReferenceCards = cards.filter(function (card) { return styleCards[card.path] === source.path }).map(function (card) { return { path: card.path, name: card.name } })
        return {
          path: source.path,
          previewPath: fileResources.absolute(source.path),
          title: source.title,
          sourceChars: Number(source.sourceChars) || 0,
          chunkCount: Number(source.chunkCount) || 0,
          chapterCount: Number(source.chapterCount) || 0,
          ...(source.readError ? { readError: source.readError } : {}),
          boundCards,
          styleReferenceCards,
          styleReferenceGlobal: globalStyle.enabled === true && globalStyle.source === source.path,
        }
      })),
    }
  }

  async function replaceCardVariables(cardPath, variables) {
    const workspace = await readCardWorkspace(cardPath)
    if (workspace === undefined) throw new Error('人物卡不存在: ' + cardPath)
    const raw = cardPreparation.present({ card: workspace, as: 'raw' })
    const root = raw && (raw.spec === 'chara_card_v2' || raw.spec === 'chara_card_v3') && raw.data && typeof raw.data === 'object'
      ? '/data/extensions/tavern_helper/variables'
      : '/extensions/tavern_helper/variables'
    await updateCard(cardPath, {}, undefined, [{ op: 'set', path: root, value: variables }])
    return structuredClone(variables)
  }

  async function syncCardName(cardPath, cardName) {
    const idx = await updateIndex(current => ({
      ...current,
      chats: (current.chats || []).map(item => item.cardPath === cardPath ? { ...item, cardName } : item),
    }))
    for (const item of (idx.chats || []).filter(function (entry) { return entry.cardPath === cardPath })) {
      const linked = await readChat(item.id)
      if (linked !== undefined && linked.cardName !== cardName) {
        linked.cardName = cardName
        await writeChat(linked, { source: 'card-name.sync' })
      }
    }
  }

  // Turn a card's own plugins on or off (Wiki「设计：dsh-card-format」): they then load like user plugins, confined to this card.
  async function setCardPlugins(input, enabled) {
    const cardPath = normalizeResourcePath(input, 'card')
    const plugins = (await castAssets.read(cardPath)).plugins || []
    if (!plugins.length) throw new Error('这张人物卡没有卡内插件')
    const cardKey = castAssets.keyOf(cardPath)
    if (enabled) await cardPlugins.enable({ cardKey, cardPath, plugins })
    else await cardPlugins.disable({ cardPath, plugins })
    const next = await castAssets.setPlugins(cardPath, plugins.map(plugin => ({ ...plugin, enabled: enabled === true })))
    return next.plugins
  }

  async function deleteCard(cardPath) {
    const normalized = normalizeResourcePath(cardPath, 'card')
    const plugins = (await castAssets.read(normalized)).plugins || []
    const cardId = await cardStorage.findId(normalized)
    const result = await cardDeletion.remove(normalized)
    if (result.deleted) {
      if (plugins.length) await cardPlugins.remove({ cardKey: castAssets.keyOf(normalized), cardPath: normalized, plugins })
      await cardStoryGraphs.remove(normalized)
      await cardOrganization.movePath(normalized, null)
      await movePlayerPersonaBinding(normalized)
      await getCardLeftovers().remove({ cardPath: normalized, cardId })
    }
    return result
  }

  // A card deleted before deleteCard cleaned up after it: the same cleanup, once the card is gone. cardId is the id its
  // storage knew (per-card records such as the stage's CG gallery are named by it).
  async function removeDeletedCardLeftovers(cardPath, cardId) {
    const normalized = normalizeResourcePath(cardPath, 'card')
    if (cardId !== undefined && !CARD_ID.test(cardId)) throw new Error('人物卡身份不合法')
    if (await fileResources.readCard(normalized) !== undefined || await cardStorage.findId(normalized) !== undefined) {
      throw Object.assign(new Error('人物卡还在，请用删除人物卡'), { code: 'CARD_EXISTS' })
    }
    await movePlayerPersonaBinding(normalized)
    return await getCardLeftovers().remove({ cardPath: normalized, cardId })
  }

  async function cardViewOf(card, chat) {
    if (card === null || card === undefined) {
      const draft = chat.workspace && chat.workspace.draft ? chat.workspace.draft : {}
      return {
        path: '',
        name: str(draft.name) || '卡片工作台',
        description: str(draft.description),
        personality: str(draft.personality),
        scenario: str(draft.scenario),
        first_mes: str(draft.first_mes),
        mes_example: str(draft.mes_example),
        system_prompt: str(draft.system_prompt),
        post_history_instructions: str(draft.post_history_instructions),
        creator_notes: '',
        tags: Array.isArray(draft.tags) ? draft.tags : [],
        alternate_greetings: [],
        character_book: null,
      }
    }
    const view = Object.assign(cardPreparation.present({ card, as: 'view' }), { path: str(card.path || chat.cardPath) })
    if (view.path && view.extensions) {
      const projectImages = await castAssets.cardImageProjection(view.path)
      if (projectImages) return projectImages(view)
    }
    return view
  }

  return {
    replaceCard,
    revertCardUpdate,
    listCards,
    listTavernResources,
    replaceCardVariables,
    syncCardName,
    setCardPlugins,
    duplicateCard,
    deleteCard,
    removeDeletedCardLeftovers,
    cardViewOf,
  }
}
