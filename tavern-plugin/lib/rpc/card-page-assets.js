import { locateCardPageAsset, listCardPageAssets, CARD_PAGE_THUMB_SIZES } from '../../packages/dsh-tavern-stage/lib/domain/card-page-assets.js'
import { rawData } from '../domain/card-preparation.js'

// Card page media as a card's message frame reads it (window.DshCardAssets.asset in the frame document).
// The stage plugin owns this lookup for the pages it serves; a chat card frame resolves images through
// dispatchMethod instead, so the same one lookup is registered here, over the same card's bound packs.
// `ref` is {kind, id, variant?, file?}: a figure matches by its id or its name, `file` picks 'avatar'
// (the default), 'sprite', or an emotion id.
export function createCardPageAssetHandlers(deps) {
  const { chatForSession, ctx, readCardWorkspace, str } = deps

  // The packs a card plays with: its own and the ones every card uses, in binding order.
  async function cardPacks(sessionId) {
    const chat = await chatForSession(sessionId)
    if (!chat?.cardPath) return null
    const workspace = await readCardWorkspace(chat.cardPath)
    const card = workspace?.raw && rawData(workspace.raw)
    const own = card?.extensions?.dsh_tavern?.assetBindings?.boundPackIds || []
    const global = ctx.get('assetPackSettings')?.read().values.globalEnabledPackIds || []
    return [...new Set([...own, ...global])]
  }

  function packSnapshot() {
    const library = ctx.get('assetLibrary')
    if (!library) return null
    return packId => library.getPackSnapshot({ packId, readOnly: true }).catch(() => null)
  }

  return {
    // A frame shows an image at CSS px and cannot resample, so the thumbnail is the smallest declared size
    // covering px device pixels (the largest when none does).
    async locateCardFrameAsset(args) {
      const packs = await cardPacks(str(args?.sessionId))
      const snapshot = packSnapshot()
      if (!packs?.length || !snapshot) return { place: null }
      const px = Number(args?.px)
      const size = CARD_PAGE_THUMB_SIZES.find(item => item >= (Number.isFinite(px) ? px : 0)) || CARD_PAGE_THUMB_SIZES.at(-1)
      return { place: await locateCardPageAsset(snapshot, packs, { ...(args?.ref || {}), size }) }
    },
    async locateCardPageAsset(args) {
      const packs = await cardPacks(str(args?.sessionId))
      const snapshot = packSnapshot()
      if (!packs?.length || !snapshot) return { place: null }
      return { place: await locateCardPageAsset(snapshot, packs, args?.ref || {}) }
    },
    async listCardPageAssets(args) {
      const packs = await cardPacks(str(args?.sessionId))
      const snapshot = packSnapshot()
      if (!packs?.length || !snapshot) return { assets: [] }
      return { assets: await listCardPageAssets(snapshot, packs, str(args?.kind)) }
    }
  }
}
