// Cast, stage, speech and illustration requests.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
import { cardAssetExtensionView } from '../domain/card-asset-bindings.js'
import { CARD_PAGE_THUMB_SIZES, locateCardPageAsset } from '../domain/card-page-assets.js'

export function createMediaHandlers(deps) {
  const { backgroundConfigForSession, castAssets, castEdit, castStage,
    chatHeaderForSession, getAssetLibrary, pluginGalleryItems, pluginMediaForTurn, pluginMediaTurns,
    readSharedCardWorkspace, removePluginGalleryItems,
    removePluginMediaVersion, speakLine, str } = deps
  return {
    async locateCardFrameAsset(args) {
      const { ref, px } = args || {}
      const sessionId = str(args?.sessionId)
      const library = getAssetLibrary()
      if (!sessionId || !ref?.kind || !ref?.id || !library) return { place: null }
      const chat = await chatHeaderForSession(sessionId, ['cardPath', 'mode'])
      if (!chat?.cardPath || chat.mode === 'card') return { place: null }
      const raw = (await readSharedCardWorkspace(chat.cardPath))?.raw
      const packs = raw && cardAssetExtensionView(raw)?.assetBindings?.boundPackIds
      if (!packs?.length) return { place: null }
      // The browser supplies the displayed width in device pixels.
      const size = CARD_PAGE_THUMB_SIZES.find(item => item >= px) || CARD_PAGE_THUMB_SIZES.at(-1)
      const place = await locateCardPageAsset(packId => library.getPackSnapshot({ packId }).catch(() => null), packs, { ...ref, size })
      return { place }
    },
    async pluginMediaForTurn(args) {
      return await pluginMediaForTurn(args && args.sessionId, args && args.turn, { streaming: args && args.streaming === true })
    },
    async removePluginMediaVersion(args) {
      return await removePluginMediaVersion(args && args.sessionId, args && args.itemId, args && args.version)
    },
    async castStage(args) {
      return await castStage(args && args.sessionId, args && args.count)
    },
    async castSetImage(args) {
      return await castEdit(args && args.sessionId, cardPath => castAssets.setImage({ cardPath, name: args.name, slot: args.slot, bytes: Buffer.from(str(args.data), 'base64') }))
    },
    async castRemoveImage(args) {
      return await castEdit(args && args.sessionId, cardPath => castAssets.removeImage({ cardPath, name: args.name, slot: args.slot }))
    },
    async castSetCharacter(args) {
      return await castEdit(args && args.sessionId, cardPath => castAssets.setCharacter({ cardPath, name: args.name, rename: args.rename, aliases: args.aliases }))
    },
    async castSetVoice(args) {
      return await castEdit(args && args.sessionId, cardPath => castAssets.setVoice({ cardPath, name: args.name, provider: args.provider, voice: args.voice }))
    },
    // 台词朗读: { url, mediaType, loudness } | { browser, voice, text } | { skip, reason } (TTS_UNAVAILABLE without a voice service).
    async speechForLine(args, method, serverTemplate, authority) {
      return await speakLine(args && args.sessionId, args || {}, authority?.origin)
    },
    // Speech recognition: the host's shared service (speech-recognition-host.js).
    getSpeechRecognitionConfig(args) { return deps.speechRecognition.methods.getSpeechRecognitionConfig(args) },
    saveSpeechRecognitionService(args) { return deps.speechRecognition.methods.saveSpeechRecognitionService(args) },
    deleteSpeechRecognitionService(args) { return deps.speechRecognition.methods.deleteSpeechRecognitionService(args) },
    describeSpeechRecognitionService(args) { return deps.speechRecognition.methods.describeSpeechRecognitionService(args) },
    listSpeechRecognitionServices(args) { return deps.speechRecognition.methods.listSpeechRecognitionServices(args) },
    startSpeechRecognition(args) { return deps.speechRecognition.methods.startSpeechRecognition(args) },
    appendSpeechRecognition(args) { return deps.speechRecognition.methods.appendSpeechRecognition(args) },
    pollSpeechRecognition(args) { return deps.speechRecognition.methods.pollSpeechRecognition(args) },
    cancelSpeechRecognition(args) { return deps.speechRecognition.methods.cancelSpeechRecognition(args) },
    async castRemoveCharacter(args) {
      return await castEdit(args && args.sessionId, cardPath => castAssets.removeCharacter({ cardPath, name: args.name }))
    },
    async castImportSpritePack(args) {
      return await castEdit(args && args.sessionId, (cardPath, card) => castAssets.importSpritePack({ cardPath, name: str(args.name).trim() || card.name || undefined, bytes: Buffer.from(str(args.data), 'base64') }))
    },
    async pluginMediaTurns(args) {
      return await pluginMediaTurns(args && args.sessionId)
    },
    // The gallery: pictures plugins attached to the session's game.
    async listSceneImageHistory(args) {
      return { items: [], pluginItems: args?.sessionId ? await pluginGalleryItems(args.sessionId) : [] }
    },
    async removeSceneImageHistory(args) {
      const pluginItems = args && args.pluginItems || []
      if (!Array.isArray(pluginItems) || pluginItems.length > 500) throw new Error('一次最多删除 500 张')
      return { results: await removePluginGalleryItems(args && args.sessionId, pluginItems) }
    },
  }
}
