import { waitForWritableSession } from '../domain/agent-readiness.js'
import { normalizeResourcePath } from '../domain/file-resources.js'
import { readCardDocument } from '../domain/card-assets.js'
import { cardArchiveExtension } from '../domain/card-archive.js'
import { rm } from 'node:fs/promises'
import { isCardArchiveUpload } from '../domain/uploads.js'
import { encryptCardArchiveFile, isCardPasswordError } from '../domain/card-encryption.js'
import { createScriptCardUpdate } from '../domain/script-card-update.js'
import { createCardExportJobs } from '../domain/card-export-jobs.js'
import { coverImageAsPng, MAX_COVER_BYTES } from '../domain/card-cover-image.js'

// APK log sharing and the runtime log buffer both capture the host's console.
// Never forward exception text, URLs, or arbitrary log lines from the browser.
const pluginFailureKinds = new Set(['host-version', 'release-change', 'snapshot-missing', 'graph-changed', 'request', 'incomplete', 'entry-sync', 'unknown'])
const pluginFailureReasons = new Set([
  '版本或加载状态发生变动', '服务端未注册前端模块', '服务端仍保留不在当前清单中的模块', '服务端注册的前端模块与当前版本不一致',
  '等待激活，插件尚未就绪', '前端模块未注册插件入口', '依赖模块缺失或不可用', '请求超时', '前端资源或网络请求失败', '前端模块导入失败'
])
function pluginFailureLine({ id, reason } = {}) {
  const name = typeof id === 'string' && id.length <= 214 && /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(id) ? id : ''
  const known = typeof reason === 'string' && (pluginFailureReasons.has(reason) ||
    /^(?:HTTP [45]\d\d 请求失败|插件脚本异常（(?:Syntax|Reference|Type|Range|Aggregate)Error）)$/.test(reason))
  return (name ? name + '：' : '') + (known ? reason : '加载或执行失败')
}

// Card library, card workspace and card import requests.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
export function createCardHandlers(deps) {
  const { agentRegistry, cardMemory, cardOrganization, cardPacksOf, cardPlugins, cardPreparation,
    cardTaskPrompts, castAssets, chatForSession, deleteCard, ensureNativeCardWorkspace, fileResources,
    importCard, importCardArchiveFile, importPackArchiveFile, importPluginCardFile, previewCardArchiveFile, discardCardArchivePreview, replaceCard, revertCardUpdate, listCards, mobileCardImport, pluginApi,
    readCardWorkspace, runtimePrompt, sessionStore, setCardPlugins, sleep, str, updateCard, uploads,
    worldBooks } = deps
  const scriptCard = createScriptCardUpdate({ presentCardText: path => deps.presentCardText(path), readCardWorkspace,
    readCardImage: path => fileResources.readCardImage(path), replaceCard })
  async function sessionCardPath(args) {
    const chat = await chatForSession(args?.sessionId)
    if (!chat?.cardPath) throw new Error('找不到对话或人物卡')
    return chat.cardPath
  }

  // the running card exports the 导出 sheet polls (exportLibraryCard / cardExportProgress / cancelCardExport).
  const cardExportJobs = createCardExportJobs({ warn: (...args) => deps.ctx?.logger?.warn(...args) })
  const cardUploadFor = id => isCardArchiveUpload(id) ? deps.cardArchiveUploads : uploads

  async function readSessionScripts(sessionId) {
    const chat = await chatForSession(sessionId)
    if (!chat?.cardPath) throw new Error('找不到对话或人物卡')
    const extensions = await deps.readCardExtensions(chat.cardPath, chat, true)
    return { chat, scripts: (extensions?.helperScripts || []).filter(script => script.type === 'script') }
  }

  return {
    // A card script updating its own card (script-card-update.js): the session's card only.
    async getScriptCard(args) {
      const cardPath = await sessionCardPath(args)
      return { path: cardPath, ...await scriptCard.read(cardPath) }
    },
    async replaceScriptCard(args) {
      const card = await scriptCard.replace(await sessionCardPath(args), { card: args?.card, world: args?.world || null, cover: str(args?.cover) })
      return { card }
    },
    async getCardOrganization(args) {
      return { tags: (await cardOrganization.read()).tags }
    },
    async organizeCards(args) {
      return { tags: (await cardOrganization.update(args || {}, await fileResources.list('card'))).tags }
    },
    async listCards(args) {
      return { cards: await listCards() }
    },
    async listWorkbenchTasks() {
      return { tasks: await pluginApi.workbenchTasks.list() }
    },
    async getCard(args) {
      const cardPath = normalizeResourcePath(args && args.path, 'card')
      const fileRevision = (await fileResources.metadata(cardPath)).updatedAt
      const workspace = await readCardWorkspace(cardPath)
      if (workspace === undefined) throw Object.assign(new Error('人物卡不存在'), { code: 'NOT_FOUND' })
      return { replacementSupported: true, card: Object.assign(cardPreparation.present({ card: workspace, as: 'detail' }), { path: cardPath, fileRevision }) }
    },
    async getCardTaskPrompt(args) {
      const task = str(args && args.task)
      if (task.includes('/')) {
        const chat = await chatForSession(args?.sessionId)
        const workbench = chat?.task === task ? await pluginApi.workbenchTasks.forChat(chat) : null
        if (workbench) return { task, text: await workbench.intro(), workbench: true }
      }
      const promptName = cardTaskPrompts[task]
      if (promptName === undefined) throw new Error('未知卡片任务: ' + task)
      const chat = await chatForSession(args && args.sessionId)
      let legacyWorkspaceText = ''
      if (task === 'edit' && chat?.cardEditContext?.version === 1) {
        const target = await waitForWritableSession({ registry: agentRegistry, sessions: sessionStore, sessionId: chat.sessionId, sleep })
        legacyWorkspaceText = await ensureNativeCardWorkspace(target.session, chat)
      }
      return { task, text: runtimePrompt(promptName), legacyWorkspaceText }
    },
    async getCardMemory(args) {
      const chat = await chatForSession(args?.sessionId)
      if (!chat) return { enabled: false }
      return { enabled: true, ...await cardMemory.search(chat, args?.query, { manual: true }) }
    },
    async changeCardMemoryPreference(args) {
      return await cardMemory.preference(await chatForSession(args?.sessionId), args || {}, { manual: true })
    },
    async changeCardMemoryExperience(args) {
      return await cardMemory.experience(await chatForSession(args?.sessionId), args || {}, { manual: true })
    },
    async updateCard(args) {
      const { path, updateCard } = deps

        // Same host function the card Agent's tavern_update_card tool ends at: Card Preparation
        // validation, the shared card lock and the projection bump. rawOperations (extension
        // fields such as /data/extensions/regex_scripts) stay on that one path; the revision entry
        // stays tool-owned so an RPC caller cannot write changelog records.
        const change = await updateCard(args && args.path, args && args.patch, undefined, args && args.rawOperations, {expectedAssetRevision: args && args.expectedAssetRevision, expectedRevision: args && args.expectedRevision, expectedFileRevision: args && args.expectedFileRevision})
        if (change.fileRevision !== undefined) change.card.fileRevision = change.fileRevision
        return { card: change.card, changed: change.changed }

    },
    // A log the host cannot open is repaired on demand: the client retries the open
    // once after this reports a rewrite, and untouched logs cost one read.
    async listMobileCardImports(args) {
      return await mobileCardImport.list()
    },
    async importMobileCard(args) {
      const archive = await mobileCardImport.archive(args && args.id)
      if (!archive) return { card: await importCard(await mobileCardImport.read(args && args.id)) }
      if (/\.zip$/i.test(archive.name) && !await cardArchiveExtension(archive.file)) return await importPackArchiveFile(archive.file)
      if (args?.discard) { await discardCardArchivePreview(archive.file); return {} }
      if (args?.preview) return { preview: await previewCardArchiveFile(archive.file, archive.name, { password: args.password }) }
      return { card: await importCardArchiveFile(archive.file, archive.name, { password: args?.password, packDecisions: args?.packDecisions, acceptMissingPacks: args?.acceptMissingPacks === true, acceptScripts: args?.acceptScripts === true, previewed: args?.previewed === true }) }
    },
    async importCard(args) {
      return { card: args?.replacePath ? await replaceCard(args.replacePath, { payload: args.payload }) : await importCard(args && args.payload) }
    },
    // An uploaded card archive before it is imported or replaces a card: its name, version, cover and the installed
    // packs it carries another version of (card-files.js previewCardArchiveFile). The upload stays for importCardUpload.
    async previewCardUpload(args) {
      const upload = await cardUploadFor(args?.uploadId).take(args?.uploadId)
      return await previewCardArchiveFile(upload.file, str(args?.name) || '人物卡.dshcard', { password: args?.password })
    },
    // packDecisions: pack id → 'update' | 'merge', for the packs previewCardUpload listed.
    async importCardUpload(args) {
      let name = str(args && args.name) || '人物卡.dshcard'
      if (isCardArchiveUpload(args?.uploadId) && !/\.(charx|dshcard)$/i.test(name)) throw new Error('分段上传仅支持 CHARX 和 DSHCARD 人物卡')
      const upload = await cardUploadFor(args?.uploadId).take(args?.uploadId)
      let keepForPasswordRetry = false
      try {
        const packDecisions = args?.packDecisions ?? {}
        if (!packDecisions || typeof packDecisions !== 'object' || Array.isArray(packDecisions) || Object.values(packDecisions).some(value => typeof value !== 'string')) throw new Error('素材包的更新方式无效')
        if (/\.(dshcard|charx)\.png$/i.test(name)) throw new Error('卡包请使用 .dshcard 文件')
        const nativeName = /\.(png|json|charx|dshcard)$/i.test(name)
        const pluginImporter = !nativeName && await pluginApi?.cardImporterFor?.(name)
        if (!nativeName && !pluginImporter) {
          const extension = await cardArchiveExtension(upload.file)
          if (extension) name = name.replace(/\.[^./\\]+$/, '') + extension
        }
        if (/\.(png|json)$/i.test(name) || !/\.[^./\\]+$/.test(name)) {
          const payload = await readCardDocument(upload.file, name)
          return { card: args?.replacePath ? await replaceCard(args.replacePath, { payload }) : await importCard(payload) }
        }
        if (args?.replacePath) {
          if (/\.(charx|dshcard)$/i.test(name)) return { card: await replaceCard(args.replacePath, { file: upload.file, name, password: args.password, packDecisions, acceptMissingPacks: args.acceptMissingPacks === true, acceptScripts: args.acceptScripts === true, previewed: args.previewed === true }) }
          throw new Error('更新支持 PNG、JSON、CHARX 和 DSHCARD 人物卡')
        }
        if (/\.(charx|dshcard)$/i.test(name)) return { card: await importCardArchiveFile(upload.file, name, { password: args?.password, packDecisions, acceptMissingPacks: args?.acceptMissingPacks === true, acceptScripts: args?.acceptScripts === true, previewed: args?.previewed === true }) }
        if (pluginImporter) return { card: await importPluginCardFile(upload.file, name) }
        throw new Error('无法识别的人物卡文件（需要 PNG、JSON、CHARX、DSH 人物卡 .dshcard，或装上能导入这种文件的插件）')
      }
      catch (error) { keepForPasswordRetry = isCardPasswordError(error); throw error }
      finally { if (!keepForPasswordRetry) { await discardCardArchivePreview(upload.file); await upload.remove() } }
    },
    async revertCardUpdate(args) {
      return await revertCardUpdate(args?.updateId)
    },
    // 人物卡库 › the cover's upload button with a picture: the same native cover write as tavern_set_card_cover.
    // `image` is the picture's bytes in base64 (PNG, JPG or WebP); a card file goes to 更新 instead, in the client.
    async setCardCover(args) {
      const cardPath = normalizeResourcePath(args && args.path, 'card')
      const data = Buffer.from(str(args && args.image), 'base64')
      if (!data.length) throw new Error('没有收到图片')
      if (data.length > MAX_COVER_BYTES) throw new Error('图片超过 30 MB，请换一张小一点的图')
      await fileResources.setCardCover(cardPath, await coverImageAsPng(data))
      return { path: cardPath }
    },
    async discardCardUpload(args) {
      if (isCardArchiveUpload(args?.uploadId)) await deps.cardArchiveUploads.discard(args.uploadId)
      else {
        const upload = await uploads.take(args?.uploadId)
        await discardCardArchivePreview(upload.file)
        await upload.remove()
      }
      return { removed: true }
    },
    async encryptCardUpload(args) {
      const upload = await uploads.take(args?.uploadId)
      const output = upload.file + '.encrypted'
      try {
        const name = str(args?.name) || '人物卡.dshcard'
        await encryptCardArchiveFile(upload.file, output, args?.password, { name })
        const filename = name.replace(/\.(dshcard|charx|png|json)(\.png)?$/i, '').replace(/[\\/:*?"<>|\r\n]/g, '_') + '-加密.dshcard'
        const stored = await deps.transferExports.putFile(output, filename)
        return { filename, bytes: stored.bytes, downloadUrl: '/api/dsh-tavern/transfer-export/' + encodeURIComponent(filename) + '?token=' + stored.token }
      } finally { await upload.remove(); await rm(output, { force: true }).catch(() => {}) }
    },
    async listCardExportPacks(args) {
      return { packs: await deps.listCardExportPacks(args?.path) }
    },
    // The export sheet's 更新包: the card's version and its earlier releases (card-files.js listCardReleases).
    async listCardReleases(args) {
      return await deps.listCardReleases(args?.path)
    },
    // 清空记录 in the export sheet: forget all releases of the card.
    async clearCardReleases(args) {
      return await deps.clearCardReleases(args?.path)
    },
    // A file sent before releases were recorded, uploaded (card-upload) to become one: only its pack file lists are read.
    async addCardReleaseUpload(args) {
      const upload = await cardUploadFor(args?.uploadId).take(args?.uploadId)
      let retry = false
      try { return { release: await deps.addCardReleaseFromFile(args?.path, upload.file, str(args?.name), { password: args?.password }) } }
      catch (error) { retry = isCardPasswordError(error); throw error }
      finally { if (!retry) await upload.remove() }
    },
    // The card's 版本 (character_version), set from the export sheet: the same edit path as updateCard.
    async setCardVersion(args) {
      const version = str(args?.version).trim()
      if (version.length > 40) throw new Error('版本号太长了，请写短一点，例如 1.1')
      const workspace = await readCardWorkspace(args?.path)
      if (workspace === undefined) throw new Error('人物卡不存在')
      const pointer = workspace.raw && typeof workspace.raw.data === 'object' ? '/data/character_version' : '/character_version'
      const change = await updateCard(args.path, undefined, undefined, [{ op: 'set', path: pointer, value: version }])
      return { version, changed: change.changed }
    },
    async estimateCardUpdate(args) {
      return await deps.estimateCardUpdate(args?.path, args?.releaseId, args?.packIds)
    },
    // The current card as a DSH card for the 导出人物卡 sheet: the same export as the card-export route (packIds,
    // excludeFigures, worldBooks = the bound books it carries), encrypted from its spool file when a `password` is given,
    // then handed over as a transfer download of `bytes`. `progressId` (the sheet's name for this export) lets it poll
    // cardExportProgress and cancelCardExport; it answers at once and the export runs on as that job (card-export-jobs.js),
    // whose last view is the file ({stage: 'done', result: {filename, bytes, downloadUrl}}) or the failure.
    async exportLibraryCard(args) {
      const encrypt = args?.password !== undefined
      if (encrypt && (typeof args.password !== 'string' || !args.password.length)) throw new Error('请设置人物卡密码')
      const cardPath = normalizeResourcePath(args?.path, 'card')
      const started = cardExportJobs.run(args?.progressId, async report => {
        let card, output
        try {
          // 压缩素材 (`compress`) reports its own stage first, its bar from 0 to 100; packing (and encrypting) follows.
          card = await deps.exportCardFile(cardPath, { packIds: args?.packIds, omitPackIds: args?.omitPackIds, excludeFigures: args?.excludeFigures, books: args?.worldBooks, compress: args?.compress ?? false, baseRelease: args?.baseRelease,
            onProgress: progress => report(progress.stage === 'compress' ? { stage: 'compress', done: progress.done, total: progress.total, pack: progress.pack }
              : { stage: 'pack', done: encrypt ? progress.done / 2 : progress.done, total: progress.total, pack: progress.pack }) })
          let file = card.file, filename = card.name.replace(/[\\/:*?"<>|\r\n]/g, '_') + '.dshcard'
          if (encrypt) {
            // packing and encrypting each read every byte once: the bar gives each half.
            report({ stage: 'encrypt', pack: '' })
            output = file = card.file + '.encrypted'; filename = filename.replace(/\.dshcard$/, '-加密.dshcard')
            await encryptCardArchiveFile(card.file, output, args.password, { name: card.name + '.dshcard',
              onProgress: progress => report({ stage: 'encrypt', done: (progress.total + progress.done) / 2, total: progress.total, pack: '' }) })
          }
          const stored = await deps.transferExports.putFile(file, filename)
          return { filename, bytes: stored.bytes, downloadUrl: '/api/dsh-tavern/transfer-export/' + encodeURIComponent(filename) + '?token=' + stored.token, ...(card.compressed ? { compressed: card.compressed } : {}), ...(card.update ? { update: card.update } : {}) }
        } finally {
          await card?.dispose(); if (output) await rm(output, { force: true }).catch(() => {})
        }
      })
      return args?.waitForCompletion === true ? { ...started, waitForCompletion: true } : started
    },
    cardExportProgress(args) {
      if (args?.waitForCompletion === true) return cardExportJobs.wait(args.progressId).then(progress => ({ progress }))
      return { progress: cardExportJobs.view(args?.progressId) }
    },
    cancelCardExport(args) { return cardExportJobs.cancel(args?.progressId) },
    // the page's word on how saving the file ended (saved / failed / cancelled, bytes written of the total, the reason):
    // one line in the host log, the only record of a save once the page is gone.
    cardExportSaved(args) {
      const text = value => String(value ?? '').replace(/\s+/g, ' ').slice(0, 300)
      console.log('[card-export] save ' + text(args?.outcome) + ' ' + text(args?.filename) + ' ' + Number(args?.loaded) + '/' + Number(args?.total) + ' bytes' + (args?.reason ? ': ' + text(args.reason) : ''))
      return { ok: true }
    },
    async decryptCardUpload(args) {
      const upload = await uploads.take(args?.uploadId), output = upload.file + '.decrypted'
      let retry = false
      try {
        const name = str(args?.name) || '人物卡.dshcard'
        await encryptCardArchiveFile(upload.file, output, args?.password, { name, decrypt: true })
        const filename = name.replace(/\.(dshcard|charx|png|json)(\.png)?$/i, '').replace(/[\\/:*?"<>|\r\n]/g, '_') + '-已解密.dshcard'
        const stored = await deps.transferExports.putFile(output, filename)
        return { filename, bytes: stored.bytes, downloadUrl: '/api/dsh-tavern/transfer-export/' + encodeURIComponent(filename) + '?token=' + stored.token }
      } catch (error) { retry = isCardPasswordError(error); throw error }
      finally { if (!retry) await upload.remove(); await rm(output, { force: true }).catch(() => {}) }
    },
    async cardPacks(args) {
      return { packs: await cardPacksOf(args && args.sessionId) }
    },
    async cardPlugins(args) {
      return { plugins: (await castAssets.read(normalizeResourcePath(args && args.path, 'card'))).plugins || [] }
    },
    async setCardPlugins(args) {
      return { plugins: await setCardPlugins(args && args.path, args && args.enabled === true) }
    },
    // After a card's plugins are enabled or removed, the open page loads or unloads their browser halves from this graph.
    async pagePluginGraph() {
      return await deps.pagePluginGraph()
    },
    async recordPagePluginFailure(args) {
      if (!pluginFailureKinds.has(args?.kind)) return {}
      const issues = Array.isArray(args.issues) ? args.issues.slice(0, 20).map(row => pluginFailureLine(row || {})) : []
      console.warn('dsh-tavern: 插件界面更新失败 (' + args.kind + ')', issues.join('，'))
      return {}
    },
    async previewCardPluginUpdate(args) {
      const cardPath = normalizeResourcePath(args?.path, 'card')
      if (await fileResources.readCard(cardPath) === undefined) throw new Error('人物卡不存在')
      const upload = await deps.cardPluginUploads.take(args?.uploadId)
      try { return await deps.cardPluginUpdates.preview({cardPath, file:upload.file, pluginName:args?.pluginName}) }
      finally { await upload.remove() }
    },
    async recoverCardPluginUpdate() {
      return await deps.cardPluginUpdates.recover()
    },
    async updateCardPlugin(args) {
      const cardPath = normalizeResourcePath(args?.path, 'card')
      if (await fileResources.readCard(cardPath) === undefined) throw new Error('人物卡不存在')
      return await deps.cardPluginUpdates.confirm({cardPath, inspectionId:args?.inspectionId, acceptPluginRisk:args?.acceptPluginRisk})
    },
    async cardPluginScopes(args) {
      return { scopes: Object.fromEntries([...await cardPlugins.scope()].map(([name, scope]) => [name, scope.cards])) }
    },
    async deleteCard(args) {
      return await deleteCard(args && args.path)
    },
    async exportCard(args) {
      const cardPath = args && args.path
      const workspace = await readCardWorkspace(cardPath)
      if (workspace === undefined) throw new Error('人物卡不存在: ' + (args && args.path))
      const characterBook = await worldBooks.characterBookForCard(cardPath)
      return { document: cardPreparation.present({ card: workspace, as: 'sillytavern-v3', characterBook }) }
    },
    async reserveCardZipTarget(args, method, serverTemplate, authority) {
      const { cardZipTargets } = deps
return await cardZipTargets.reserve()
    },
    async releaseCardZipTarget(args, method, serverTemplate, authority) {
      const { cardZipTargets, normalizeResourcePath, path } = deps
return cardZipTargets.release(normalizeResourcePath(args && args.path, 'card'))
    },
    async duplicateCard(args, method, serverTemplate, authority) {
      const { duplicateCard, path } = deps
return { card: await duplicateCard(args && args.path, args && args.name) }
    },
    async getCardScriptSource(args) {
      const { scripts } = await readSessionScripts(args?.sessionId)
      const ref = str(args?.ref).trim(), id = str(args?.id).trim()
      const script = ref && scripts.find(item => item.ref === ref && item.id === id)
      if (!script) throw new Error('找不到该脚本，请重新打开卡片脚本页')
      return { content: script.content }
    },
    async setCardScriptMuted(args, method) {
      const { chat, scripts } = await readSessionScripts(args?.sessionId)
      if (method === 'setCardScriptMuted') {
        const id = str(args?.id).trim()
        if (!scripts.some(script => script.id === id)) throw new Error('Unknown card script ID')
        await deps.cardScripts.setMuted(chat.cardPath, id, args.muted)
      }
      return { cardName: str(chat.cardName), cardId: await deps.resolveCardId(chat.cardPath),
        ...await deps.cardScripts.list(scripts, chat.cardPath) }
    },
  }
}
