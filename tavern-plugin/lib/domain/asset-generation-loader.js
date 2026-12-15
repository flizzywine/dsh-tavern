import { appearanceFromImageCharacter, findFigureImageCharacter } from './image-character-appearance.js'

export function createAssetGenerationLoader({
  profileData,
  getPluginApi,
  getLibrary,
  listCardPaths,
  readSharedCardWorkspace,
}) {
  // Asset pictures come from an image plugin (tavern.imageProvider); Tavern keeps no image channels.
  let instance = null
  let promise = null
  let disposed = false

  const load = () => (promise ??= import('./asset-generation.js').then(({ createAssetGeneration }) => {
    const created = createAssetGeneration({
      store: profileData,
      imageProvider: () => getPluginApi().imageProviders()[0],
      getLibrary,
      // a figure linked to the 配图 人物库 takes its 外貌 from there (the one store); unlinked figures keep the pack text.
      linkedAppearance: async ({ packId, figureId, outfitKey }) => {
        const linked = await findFigureImageCharacter(getPluginApi(), { packId, figureId })
        return linked.status === 'linked' ? appearanceFromImageCharacter(linked.character, outfitKey) : null
      },
      // 画风: resolve the card and its bound packs by path or by card id; the id also keys 我的画风.
      readCardStyle: async ({ cardPath, cardId }) => {
        let resolvedPath = cardPath
        let workspace
        if (cardId) {
          for (const candidate of await listCardPaths()) {
            const shared = await readSharedCardWorkspace(candidate)
            if (shared?.meta?.id === cardId) { resolvedPath = candidate; workspace = shared; break }
          }
        } else {
          workspace = await readSharedCardWorkspace(cardPath)
        }
        const raw = workspace && (workspace.raw?.data || workspace.raw)
        if (!raw) return null
        const own = raw.extensions?.dsh_tavern
        return { id: workspace.meta?.id, path: resolvedPath, name: String(raw.name || ''), genStyle: own?.genStyle, styles: own?.styles, boundPackIds: own?.assetBindings?.boundPackIds || [] }
      },
    })
    instance = created
    if (disposed) void created.dispose()
    return created
  }))

  const assetGeneration = {
    prepare: async input => (await load()).prepare(input),
    generate: async input => (await load()).generate(input),
    image: async (input, source) => (await load()).image(input, source),
    autoPrompt: async input => (await load()).autoPrompt(input),
    autoCheck: (data, kind) => instance.autoCheck(data, kind),
    styles: async input => (await load()).styles(input),
    savePlayerStyle: async input => (await load()).savePlayerStyle(input),
    cardImageStyle: async cardPath => (await load()).cardImageStyle(cardPath),
    get: async input => (await load()).get(input),
    list: async input => (await load()).list(input),
    read: async input => (await load()).read(input),
    cancel: async input => (await load()).cancel(input),
    reject: async input => (await load()).reject(input),
    retrySave: async input => (await load()).retrySave(input),
    accept: async input => (await load()).accept(input),
    async dispose() {
      disposed = true
      if (instance) await instance.dispose()
      else if (promise) await (await promise).dispose()
    },
  }

  async function assetGenerationResult(action) {
    try { return { ok: true, data: await action() } }
    catch (error) {
      return {
        ok: false,
        error: {
          code: error.code || 'INVALID_ARGUMENT',
          message: error.code ? error.message : '素材操作失败，请检查输入与存储权限',
          retryable: error.code === 'SAVE_FAILED',
          mayHaveCharged: error.mayHaveCharged === true,
        },
      }
    }
  }

  return { assetGeneration, assetGenerationResult }
}
