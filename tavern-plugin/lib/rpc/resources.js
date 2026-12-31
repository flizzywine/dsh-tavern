import { normalizeResourcePath, resourceKind } from '../domain/file-resources.js'
import { currentVariableSnapshot } from '../domain/read-variables.js'
import { scriptChapters } from '../domain/script-chapters.js'
import { canonicalTavernSkillName } from '../domain/tavern-skills.js'
import { annotateWorldbookEntriesWithGates } from '../domain/worldbook-gate.js'
import { worldBookViewForWire } from '../domain/worldbook-resource.js'

const SCRIPT_PREVIEW_CHUNKS_PER_PAGE = 10

// Only paths that cannot identify an existing directory on this host may fall
// back to Tavern's resources root. Permission, I/O and other failures must stay
// visible so a still-valid workspace is never silently replaced.
function isUnusableWorkspacePath(error) {
  if (!error) return false
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return true
  return error instanceof TypeError && /not fully qualified/i.test(String(error.message || ''))
}

// Records handed to the client keep only what the panels render: the server-side `rawEntry`
// and `raw` copies of the source text stay here (they triple a large book's payload).
function worldBookForClient(record, options) {
  if (!record || typeof record !== 'object' || !record.view) return record
  return Object.assign({}, record, { view: worldBookViewForWire(record.view, options) })
}

// World books, presets, skills, scripts, regex and guide libraries.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
export function createResourceHandlers(deps) {
  const { agentRegistry, bindScript, boundScriptActivation, chatForSession, chatHeaderForSession, ctx, dataRoot, deletePreset,
    deleteResource, deleteScript, exportSettingsBundle, fileResources, groupOfMode, guideLibrary,
    importPreset, importScript, importSettingsBundle, importSource, listTavernResources, onWorldbookGateError, presetLibrary,
    previewPreset, readChat, readChatCard, readScript, readTavernSettings, renameResource, resourceGraph, runtimePresets,
    scriptContinuity, scriptNavigation, scriptOrganization, sessionActivity, skillImportFiles, str, tavernSkills, updateChat,
    updateTavernSettings, worldbookGates, worldBooks } = deps
  function sameWorldBookSource(left, right) {
    if (!left || !right || left.kind !== right.kind) return false
    return left.kind === 'card' ? str(left.cardPath) === str(right.cardPath) : str(left.path) === str(right.path)
  }
  function bindingIncludesSource(binding, source) {
    if (!binding || !source) return false
    if (binding.kind === 'multiple') return (binding.books || []).some(book => sameWorldBookSource(book && book.source, source))
    return sameWorldBookSource(binding.source, source)
  }
  async function isBookAssociatedWithChat(source, record, chat) {
    if (!source || !chat) return false
    if (record && record.globalEnabled === true) return true
    const cardPath = str(chat.cardPath)
    if (cardPath) {
      if (source.kind === 'card' && str(source.cardPath) === cardPath) return true
      if (typeof worldBooks.binding === 'function') {
        const currentBinding = await worldBooks.binding(cardPath).catch(() => null)
        if (bindingIncludesSource(currentBinding, source)) return true
      }
    }
    if (!record && source.kind === 'standalone' && typeof worldBooks.catalog === 'function') {
      const catalog = await worldBooks.catalog().catch(() => null)
      if ((catalog?.standalone || []).some(item => str(item.path) === str(source.path) && item.globalEnabled === true)) return true
    }
    return false
  }
  async function resolveWorldBookGateContext(args, source, record) {
    if (typeof worldbookGates !== 'function') return null
    const sessionId = str(args && args.sessionId)
    const chatId = str(args && args.chatId)
    if (!sessionId && !chatId) return null
    const chat = chatId && typeof readChat === 'function'
      ? await readChat(chatId).catch(() => null)
      : (sessionId && typeof chatForSession === 'function' ? await chatForSession(sessionId).catch(() => null) : null)
    if (!chat) return null
    if (typeof groupOfMode === 'function' && groupOfMode(chat.mode) !== 'play') return null
    const gameId = str(chat.sessionId || sessionId)
    if (!gameId) return null
    const gates = await worldbookGates(gameId).catch(() => [])
    if (!Array.isArray(gates) || !gates.length) return null
    const targetSource = record?.source || source
    if (!targetSource) return null
    if (!await isBookAssociatedWithChat(targetSource, record, chat)) return null
    const statData = currentVariableSnapshot(chat).snapshot
    if (statData === undefined || statData === null) return null
    const card = typeof readChatCard === 'function' ? await readChatCard(chat).catch(() => null) : null
    return { gameId, chat, card, statData, gates }
  }
  async function skillsWithWritingDefaults() {
    const [skills, settings] = await Promise.all([tavernSkills.list(), readTavernSettings()])
    const disabled = new Set(settings.defaultDisabledWritingSkills)
    return skills.map(skill => skill.agents.includes('foreground')
      ? { ...skill, defaultEnabled: !disabled.has(skill.name) }
      : skill)
  }
  return {
    async getResourceWorkspace(args) {
      const workspaceId = args?.workspaceId
      const resourcesRoot = { path: dataRoot + '/resources' }
      if (typeof workspaceId === 'string' && workspaceId) {
        const registry = ctx.get('workspaceRegistry')
        const workspace = registry?.get(workspaceId)
        if (!workspace) return resourcesRoot
        const hasLegacyPath = typeof workspace.path === 'string' && workspace.path !== ''
        const workspacePath = hasLegacyPath
          ? workspace.path
          : registry.environments?.mainDirectory?.(workspace.defaultEnvironmentId)
        if (!workspacePath) return { workspaceId: workspace.id }
        if (typeof registry.findByMainDirectory === 'function') {
          let matches
          try {
            matches = await registry.findByMainDirectory(workspacePath)
          } catch (error) {
            if (isUnusableWorkspacePath(error)) return resourcesRoot
            throw error
          }
          if (Array.isArray(matches)) {
            if (matches.some(item => item?.id === workspace.id)) return { workspaceId: workspace.id }
            if (matches.length === 1) return { workspaceId: matches[0].id }
            if (matches.length > 1) return { workspaceId: workspace.id }
            return { path: workspacePath }
          }
        }
        // A directory junction can leave the stored path behind after relocation.
        // Use the host's canonical lookup before session.create can publish an unattached session.
        // A workspace copied from another platform can also keep an unqualified path
        // (for example an Android path on Windows); fall back to Tavern's resources root
        // instead of failing every new game with that record still in the list.
        let resolved
        try {
          resolved = await registry.resolveByPath(workspacePath)
        } catch (error) {
          if (isUnusableWorkspacePath(error)) return resourcesRoot
          throw error
        }
        return resolved ? { workspaceId: resolved.id } : { path: workspacePath }
      }
      return resourcesRoot
    },
    async listResources(args) {
      return await listTavernResources()
    },
    async getScriptOrganization() {
      return { tags: (await scriptOrganization.read()).tags }
    },
    async organizeScripts(args) {
      return { tags: (await resourceGraph.organizeScripts(args || {})).tags }
    },
    async getResource(args) {
      const resourcePath = normalizeResourcePath(args && args.path, 'source')
      if (args?.page !== undefined) {
        if (!Number.isSafeInteger(args.page) || args.page < 1) throw new Error('请输入有效的剧本页码')
        const script = await readScript(resourcePath)
        if (!script) throw new Error('剧本不存在: ' + resourcePath)
        const totalChunks = script.chunks.length
        const chapters = args?.byChapter === true ? scriptChapters(script) : []
        if (chapters.length > 0) {
          const pageCount = chapters.length
          const page = Math.min(args.page, pageCount)
          const current = chapters[page - 1]
          return {
            path: resourcePath,
            mode: 'chapter',
            page,
            pageCount,
            chapterTitle: current.title,
            charCount: current.charCount,
            totalChunks,
            startChunk: current.startChunk,
            endChunk: current.endChunk,
            text: current.text
          }
        }
        const pageSize = args?.pageSize === undefined
          ? SCRIPT_PREVIEW_CHUNKS_PER_PAGE
          : (Number.isSafeInteger(args.pageSize) && args.pageSize >= 1 && args.pageSize <= 20 ? args.pageSize : null)
        if (!pageSize) throw new Error('每页块数须为 1–20 的整数')
        const pageCount = Math.max(1, Math.ceil(totalChunks / pageSize))
        const page = Math.min(args.page, pageCount)
        const start = (page - 1) * pageSize
        const slice = script.chunks.slice(start, start + pageSize)
        const text = slice.map(chunk => chunk.text).join('')
        const startChunk = slice.length ? start + 1 : 0
        const endChunk = slice.length ? start + slice.length : 0
        return {
          path: resourcePath,
          mode: 'page',
          page,
          pageCount,
          pageSize,
          chapterTitle: pageCount > 1 ? '第 ' + page + ' 页' : '',
          totalChunks,
          startChunk,
          endChunk,
          text
        }
      }
      const text = await fileResources.readText(resourcePath)
      if (text === undefined) throw new Error('剧本不存在: ' + resourcePath)
      return { path: resourcePath, text }
    },
    async getResourceHeadings(args) {
      const resourcePath = normalizeResourcePath(args && args.path, 'source')
      const script = await readScript(resourcePath)
      if (!script) throw new Error('剧本不存在: ' + resourcePath)
      const chapters = scriptChapters(script)
      return {
        path: resourcePath,
        mode: chapters.length > 0 ? 'chapter' : 'page',
        totalChunks: script.chunks.length,
        chapters: chapters.map(ch => ({
          index: ch.index,
          title: ch.title,
          charCount: ch.charCount,
          startChunk: ch.startChunk,
          endChunk: ch.endChunk
        })),
        headings: chapters.map(ch => ({
          index: ch.index,
          chunk: ch.startChunk,
          title: ch.title,
          charCount: ch.charCount
        }))
      }
    },
    async setGlobalWorldBook(args) {
      // 快捷面板开关全局生效：只回身份与 revision，视图用客户端的乐观结果。
      if (args && args.lean === true) {
        const result = await worldBooks.setGlobal(args.source, args.enabled, { lean: true })
        return { source: result.source, revision: result.revision === undefined ? null : result.revision, globalEnabled: result.globalEnabled, lean: true }
      }
      return worldBookForClient(await worldBooks.setGlobal(args && args.source, args && args.enabled))
    },
    async listWorldBooks(args) {
      const catalog = await worldBooks.catalog()
      const sessionId = str(args && args.sessionId)
      if (!sessionId) return catalog
      // 人物卡内置的世界书属于它那张卡：带上本局会话的卡，面板只列这一本，
      // 别的卡的书换到对应会话（或世界书库）里才出现。
      const chat = await chatHeaderForSession(sessionId, ['cardPath', 'cardName']).catch(() => null)
      return Object.assign({}, catalog, { sessionCardPath: str(chat && chat.cardPath), sessionCardName: str(chat && chat.cardName) })
    },
    async getWorldBook(args) {
      const source = args && args.source
      // When viewing a play session's associated worldbook with active gates,
      // runtime gate status can change with statData even if the static file
      // revision is unchanged, so skip the revision-only shortcut.
      const gateContext = await resolveWorldBookGateContext(args, source, null)
      // A panel refresh may pass the revision it already holds. Answering that
      // from one stat keeps a reopen from loading or re-projecting the book.
      const ifRevision = args && args.ifRevision
      if (!gateContext && ifRevision !== undefined && ifRevision !== null && typeof worldBooks.revision === 'function') {
        const revision = await worldBooks.revision(source).catch(() => null)
        if (revision !== null && revision !== undefined && String(revision) === String(ifRevision)) {
          return { unchanged: true, source, revision }
        }
      }
      const record = await worldBooks.get(source)
      // Storage without a revision still needs the full-book comparison.
      if (!gateContext && ifRevision !== undefined && ifRevision !== null && record && record.revision !== undefined && record.revision !== null
        && String(record.revision) === String(ifRevision)) {
        return { unchanged: true, source: record.source, revision: record.revision }
      }
      let effectiveRecord = record
      const activeGateContext = gateContext || await resolveWorldBookGateContext(args, source, record)
      if (activeGateContext && Array.isArray(record?.view?.entries) && record.view.entries.length) {
        const annotated = await annotateWorldbookEntriesWithGates({
          entries: record.view.entries,
          gates: activeGateContext.gates,
          context: {
            gameId: activeGateContext.gameId,
            chat: activeGateContext.chat,
            card: activeGateContext.card,
            statData: activeGateContext.statData
          },
          onError: onWorldbookGateError
        })
        if (annotated.changed) {
          effectiveRecord = Object.assign({}, record, {
            view: Object.assign({}, record.view, { entries: annotated.entries })
          })
        }
      }
      // 列表只要元数据：摘要视图省掉每条正文，几 MB 的书也能秒回。
      if (args && args.summaryOnly === true) {
        return Object.assign(worldBookForClient(effectiveRecord, { summaryOnly: true }), { summaryOnly: true })
      }
      return worldBookForClient(effectiveRecord)
    },
    async getWorldBookPromptLayout(args) {
      const sessionId = str(args && args.sessionId)
      const chat = sessionId
        ? await chatHeaderForSession(sessionId, ['cardPath', 'cardName', 'mode', 'openingWorldbookSnapshot']).catch(() => null)
        : null
      return await worldBooks.promptLayout(str(chat && chat.cardPath), undefined, chat)
    },
    async getWorldBookEntryContent(args) {
      const source = args && args.source
      const ref = str(args && args.ref)
      if (!source || !ref) throw new Error('缺少世界书来源或条目引用')
      const record = await worldBooks.get(source)
      const entry = (record && record.view && record.view.entries || []).find(item => item.ref === ref)
      if (!entry) throw new Error('世界书条目不存在: ' + ref)
      return {
        ref: entry.ref,
        title: str(entry.comment || entry.title) || '未命名条目',
        content: str(entry.content)
      }
    },
    async getWorldBookBinding(args) {
      return { binding: await worldBooks.binding(args && args.cardPath) }
    },
    async getWorldBookAssociations(args) {
      return { associations: await worldBooks.associations(args && args.source) }
    },
    async bindWorldBook(args) {
      return { binding: await worldBooks.bind(args && args.cardPath, args && args.source) }
    },
    async setWorldBookBindings(args) {
      return { binding: await worldBooks.setBindings(args && args.cardPath, args && args.sources) }
    },
    async unbindWorldBook(args) {
      return { binding: await worldBooks.unbind(args && args.cardPath, args && args.source) }
    },
    async importWorldBook(args) {
      return { worldBook: worldBookForClient(await worldBooks.import(args && args.payload)) }
    },
    async updateWorldBook(args) {
      const record = await worldBooks.update(args && args.source, args && args.update, args?.expectedRevision)
      // 快捷面板一次只翻一个开关：回身份与 revision，视图用客户端的乐观结果，
      // 不再每点一次就把整本书推回去。
      if (args && args.lean === true) {
        return { source: record.source, revision: record.revision === undefined ? null : record.revision, globalEnabled: record.globalEnabled, lean: true }
      }
      return worldBookForClient(record)
    },
    async exportWorldBook(args) {
      return { worldBook: await worldBooks.export(args && args.source) }
    },
    async deleteWorldBook(args) {
      return await worldBooks.remove(args && (args.source || args.path), args?.expectedRevision)
    },
    async listPresets(args) {
      return await presetLibrary.catalog()
    },
    async selectPreset(args) {
      return await presetLibrary.select(args && args.path)
    },
    async applyConversationPreset(args) {
      const sessionId = str(args?.sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先打开游玩会话')
      if (typeof args.path !== 'string') throw new Error('请选择预设')
      const snapshot = args.path === '' ? null : await runtimePresets.fullSnapshot(args.path)
      // Only a new turn while the preset loaded is a conflict; display receipts and the like keep writing the save.
      const saved = await updateChat(chat.id, current => {
        if ((current.messages || []).length !== (chat.messages || []).length) throw new Error('当前游戏已变化，请刷新后重试')
        current.runtimePresetSnapshot = snapshot
        return current
      }, { source: 'preset.apply-conversation' })
      return { runtimePreset: saved.runtimePresetSnapshot === null ? null : { id: saved.runtimePresetSnapshot.presetPath, name: saved.runtimePresetSnapshot.presetName } }
    },
    async getPreset(args) {
      return { preset: await presetLibrary.detail(args && args.path) }
    },
    async createPresetEntry(args) {
      return { preset: await presetLibrary.createEntry(args?.path, {
        name: args?.name,
        role: args?.role,
        content: args?.content,
        revision: args?.revision
      }) }
    },
    async exportPreset(args) {
      return await presetLibrary.export(args && args.path)
    },
    async movePresetEntry(args) {
      return { preset: await presetLibrary.moveEntry(args?.path, args?.entryKey, args?.phase, args?.beforeEntryKey, args?.revision) }
    },
    async updatePresetEntry(args) {
      return { preset: await presetLibrary.updateEntry(args && args.path, args && args.entryKey, args && args.patch) }
    },
    async updatePresetRegex(args) {
      return { preset: await presetLibrary.updateRegex(args && args.path, args && args.regexKey, args && args.patch !== undefined ? args.patch : args && args.enabled) }
    },
    async previewPresetConversion(args) {
      const preview = await previewPreset(args && args.path, args && args.orderGroupIndex)
      if (preview === undefined) throw new Error('预设不存在: ' + (args && args.path))
      return { preview }
    },
    async renameResource(args) {
      const path = normalizeResourcePath(args?.path)
      const resource = resourceKind(path) === 'worldbook'
        ? await worldBooks.rename({ kind: 'standalone', path }, args?.name, args?.expectedRevision)
        : await renameResource(path, args?.name)
      return { resource }
    },
    async deleteResource(args) {
      return await deleteResource(args && args.path)
    },
    async deletePreset(args) {
      return await deletePreset(args && args.path)
    },
    async getDefaultWritingSkills(args) {
      return { skills: (await skillsWithWritingDefaults()).filter(skill => typeof skill.defaultEnabled === 'boolean')
        .map(({ name, description, defaultEnabled }) => ({ name, description, enabled: defaultEnabled })) }
    },
    async setDefaultWritingSkill(args) {
      const skill = await tavernSkills.read(args?.name)
      if (!skill?.agents.includes('foreground') || typeof args?.enabled !== 'boolean') throw new Error('无效的写作 Skill 配置')
      await updateTavernSettings({ defaultWritingSkill: { name: skill.name, enabled: args.enabled } })
      return { saved: true }
    },
    async getConversationWritingSkills(args) {
      const chat = await chatHeaderForSession(str(args?.sessionId), ['disabledWritingSkills'])
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先打开游玩会话')
      return { skills: (await tavernSkills.list()).filter(skill => skill.agents.includes('foreground')).map(skill => ({ name: skill.name, description: skill.description, enabled: !(chat.disabledWritingSkills || []).map(canonicalTavernSkillName).includes(skill.name) })) }
    },
    async setConversationWritingSkill(args) {
      const chat = await chatHeaderForSession(str(args?.sessionId), ['disabledWritingSkills'])
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先打开游玩会话')
      const skill = await tavernSkills.read(args.name)
      if (!skill?.agents.includes('foreground') || typeof args.enabled !== 'boolean') throw new Error('无效的写作 Skill 配置')
      await updateChat(chat.id, current => ({ ...current, disabledWritingSkills: args.enabled ? (current.disabledWritingSkills || []).map(canonicalTavernSkillName).filter(name => name !== skill.name) : [...new Set([...(current.disabledWritingSkills || []).map(canonicalTavernSkillName), skill.name])] }), { source: 'writing-skill.switch' })
      deps.invalidateTavernSkills()
      return { saved: true }
    },
    async listSkills(args) {
      return { skills: (await skillsWithWritingDefaults()).map(({ content, path, ...summary }) => summary) }
    },
    async editSkill(args) {
      return { skill: await tavernSkills.edit(args) }
    },
    async getSkill(args) {
      return { skill: await tavernSkills.read(args.name), references: await tavernSkills.referenceFiles(args.name) }
    },
    async assignSkill(args) {
      return { skill: await tavernSkills.assign(args.name, args.agents) }
    },
    async deleteSkill(args) {
      await tavernSkills.remove(args.name); return { deleted: true }
    },
    async importSkill(args) {
      return await tavernSkills.importBundle({ files: skillImportFiles(args), overwrite: args.overwrite === true })
    },
    async getScriptInfo(args) {
      const script = await readScript(args && args.path)
      const info = scriptContinuity.inspect({ script: script, state: null, request: { kind: 'info' } })
      return { script: script === undefined ? info : Object.assign({}, info, { path: script.path }) }
    },
    async importScript(args) {
      return { script: await importScript(args && args.cardPath, args && args.payload) }
    },
    async bindScript(args) {
      return { script: await bindScript(args && args.cardPath, args && args.path) }
    },
    async deleteScript(args) {
      return await deleteScript(args && (args.cardPath || args.path))
    },
    async getStyleReferenceSettings() {
      return await fileResources.styleReferenceBindings()
    },
    async getCardStyleReference(args) {
      const cardPath = str(args?.cardPath)
      if (!cardPath) throw new TypeError('请选择人物卡')
      const [source, bindings] = await Promise.all([
        fileResources.styleReferenceForCard(cardPath),
        fileResources.styleReferenceBindings()
      ])
      return { cardPath, source, global: bindings.global }
    },
    async setGlobalStyleReference(args) {
      return { global: await fileResources.setGlobalStyleReference(args || {}) }
    },
    async setCardStyleReference(args) {
      return await fileResources.setCardStyleReference(args?.cardPath, args?.source)
    },
    async setBookStyleReferenceCards(args) {
      return await fileResources.setBookStyleReferenceCards(args || {})
    },
    async importSource(args) {
      return { source: await importSource(args && args.payload) }
    },
    async importPreset(args) {
      return { preset: await importPreset(args && args.payload) }
    },
    async exportSettingsBundle(args) {
      return await exportSettingsBundle(args)
    },
    async importSettingsBundle(args) {
      return await importSettingsBundle(args)
    },
    async browseScript(args) {
      return await scriptNavigation.browse(args?.sessionId, args?.position)
    },
    async joinBoundScript(args) {
      return await boundScriptActivation.join(args?.sessionId, args || {})
    },
    async setScriptChunkSize(args) {
      return await scriptNavigation.setChunkSize(args?.sessionId, args || {})
    },
    async pointScript(args) {
      return await scriptNavigation.point(args?.sessionId, args || {})
    },
    async updateGuideLibrary(args) {
      return { item: await guideLibrary.update(args) }
    },
    async deleteGuideLibrary(args) {
      await guideLibrary.remove(args)
      return { ok: true }
    },
    async listGuideLibrary(args) {
      return { items: await guideLibrary.list() }
    },
    async getFrameStorage(args, method, serverTemplate, authority) {
      const { frameStorage } = deps
return { values: await frameStorage.read() }
    },
    async updateFrameStorage(args, method, serverTemplate, authority) {
      const { frameStorage } = deps
return await frameStorage.update(args && args.ops)
    },
  }
}
