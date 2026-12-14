    const PROMPT_MODES_UI = [
      ['auto', (globalThis.__dshTavernT?.("common.4afad877") ?? "自动")], ['tags', (globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签")], ['natural', (globalThis.__dshTavernT?.("common.34f9b6c4") ?? "自然语言")],
      ['mixed', (globalThis.__dshTavernT?.("common.a4a06e08") ?? "混合")], ['structured', (globalThis.__dshTavernT?.("imagePromptWorkspace.43650ba0") ?? "结构化自然语言")],
    ]
    const PROMPT_FIELDS = { display: 'grid', gap: 10, marginTop: 10, minWidth: 0 }
    const PROMPT_DISCLOSURE = { cursor: 'pointer', fontWeight: 600 }
    const PROMPT_WORKSPACE_CSS = `
.dti-workbench { --dti-settings-inset: 16px; min-width: 0; max-width: 900px; margin-inline: auto; }
.dti-workbench fieldset { min-width: 0; }
.dti-workbench :is(input:not([type=checkbox]), select, textarea) { box-sizing: border-box; min-width: 0; max-width: 100%; }
.dti-workbench .dti-workbench-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.dti-workbench .dti-workbench-editor { padding: 0; margin: 0; border: 0; }
.dti-workbench .dti-workbench-actions > input { flex: 1 1 120px; }
.dti-workbench-add { display: flex; flex-wrap: wrap; align-items: center; gap: 7px 10px; }
.dti-workbench-actions > button { white-space: nowrap; }
.dti-workbench-status { margin-block: 8px 0; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dti-workbench-status:empty { display: none; }
.dti-workbench-editor:not([hidden]) { display: grid; gap: 16px; }
.dti-workbench .dti-setting-sections, .dti-workbench .dti-workbench-modules { padding: 0; }
.dti-workbench .dti-setting-sections > .dti-setting-section + .dti-setting-section { border-top: 1px solid var(--dti-line); }
.dti-workbench .dti-inline-blocks { display: block; padding: 0; }
.dti-module-output { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 145px), 1fr)); gap: 10px; }
.dti-module-output > label:has(textarea) { grid-column: 1 / -1; }
.dti-workbench .dti-inline-block { display: block; padding: 0; }
.dti-workbench .dti-inline-block:has(> .dti-section-text) { display: grid; grid-template-columns: minmax(0, 32%) minmax(0, 1fr); align-items: center; padding-inline-end: 12px; }
.dti-inline-block > .dti-section-text { margin-block: 6px; }
.dti-section-text { width: 100%; field-sizing: content; resize: vertical; min-height: 36px; max-height: 8em; padding: 7px 9px; border-radius: 7px; border: 1px solid transparent; background: var(--dti-subtle); color: var(--dti-ink); font: inherit; line-height: 1.5; }
.dti-section-text:focus { outline: 1px solid var(--dti-accent); background: var(--dti-surface-raised); }
.dti-module-body .dti-section-text { min-height: 64px; }
.dti-workbench .dti-inline-block + .dti-inline-block { border-top: 1px solid var(--dti-line); }
.dti-workbench .dti-module-summary { box-sizing: border-box; min-height: 44px; padding: 9px 14px; list-style: none; }
.dti-workbench .dti-module-summary::-webkit-details-marker { display: none; }
.dti-workbench .dti-module-summary:hover, .dti-workbench .dti-module-disclosure[open] > summary { background: var(--dti-subtle); }
.dti-workbench .dti-module-summary > span { max-width: 42%; overflow: hidden; text-overflow: ellipsis; }
.dti-workbench .dti-module-summary > svg { margin: 0; }
.dti-workbench .dti-module-body { gap: 10px; padding: 10px 16px 16px; }
.dti-workbench .dti-block-options > summary { padding-block: 8px; color: var(--dti-muted); }
.dti-workbench .dti-block-options > div { margin-top: 10px; }
.dti-workbench .dti-module-actions { padding-top: 8px; border-top: 1px solid var(--dti-line); }
.dti-workbench-add { padding: 12px 16px; border-top: 1px solid var(--dti-line); border-radius: 0 0 9px 9px; background: var(--dti-subtle); }
.dti-workbench .dti-workbench-modules > p { padding-inline: 16px; }
.dti-workbench .dti-workbench-add > select { flex: 1 1 130px; max-width: min(100%, 250px); }
.dti-workbench .dti-entry-library { padding-inline: 0; }
.dti-workbench .dti-entry-library > button { justify-self: start; }
.dti-workbench .dti-structure-targets { padding-top: 0; border: 0; }
@container dti-settings (max-width: 460px) {
  .dti-workbench .dti-inline-block-title label { flex-basis: 120px; }
  .dti-workbench .dti-inline-block:has(> .dti-section-text) { grid-template-columns: minmax(0, 36%) minmax(0, 1fr); padding-inline-end: 8px; }
  .dti-workbench .dti-module-summary { padding-inline: 8px; gap: 4px; }
  .dti-workbench .dti-module-summary > strong { white-space: normal; overflow-wrap: anywhere; }
}
`
    const promptArea = height => ({ ...S.input, display: 'block', width: '100%', minHeight: height,
      maxHeight: 'min(42vh, 360px)', boxSizing: 'border-box', resize: 'vertical', lineHeight: 1.55 })
    const promptField = (label, control) => h('label', { style: { display: 'grid', gap: 4, minWidth: 0 } }, label, control)

    function exposePromptGeneration(profile) {
      const structure = profile?.structure
      if (!Array.isArray(structure?.blocks) || structure.blocks.some(block => block.kind === 'output')) return profile
      const { generationRules, ...rest } = structure
      const rule = rest.blocks.find(block => block.kind === 'rule' && !block.usage)
      if (!rule && !generationRules?.trim() && (!structure.format || structure.format === 'auto')) return profile
      const output = { kind: 'output', title: (globalThis.__dshTavernT?.("common.9d48527d") ?? "生成方式"), format: structure.format || 'auto',
        text: [generationRules, rule?.text].filter(Boolean).join('\n').slice(0, 4000), ...(rule?.enabled === false ? { enabled: false } : {}) }
      return { ...profile, structure: { ...rest, blocks: rule ? rest.blocks.map(block => block === rule ? output : block) : [output, ...rest.blocks] } }
    }

    const EMPTY_PROMPT_PRESETS = []
    const PROMPT_PRESET_TEXT_FIELDS = ['positive', 'negative', 'tagPositive', 'naturalPositive', 'mixedPositive', 'structuredPositive', 'structuredNegative']

    function currentWorldbookTemplate(config) {
      const format = config.promptMode || 'auto'
      const worldbookBookId = config.worldbookBookId || ''
      // Older worldbooks can have a plain visual preset alongside the user's active style.
      const visual = [...(config.promptPresetLibrary || []), ...(config.promptPresets || [])]
        .find(item => !item.structure && item.enabled !== false && item.id === config.activePromptPreset)
      return {
        ...(visual?.id === 'no-style' ? { independent: true } : {}),
        ...Object.fromEntries(PROMPT_PRESET_TEXT_FIELDS.filter(key => visual?.[key]).map(key => [key, visual[key]])),
        plannerExtra: config.plannerExtra ?? '',
        structure: { format, targets: [], blocks: [
          { kind: 'output', title: promptBlockLabel('output'), format, worldbookBookId, text: '' },
          { kind: 'scene', title: (globalThis.__dshTavernT?.("scriptCardUpdate.625b392c") ?? "场景"), text: '' },
        ] },
      }
    }

    function promptTargets(config, workflows) {
      return [
        ...(config.imageChannels || []).map(channel => ({ kind: 'channel', id: channel.id, label: channel.name || channel.id })),
        ...workflows.filter(workflow => !workflow.error && workflow.enabled !== false).map(workflow => ({ kind: 'workflow', id: workflow.id, label: workflow.label || workflow.id })),
      ]
    }

    function storyPreset(config) {
      const id = config.activePromptPreset || defaultStoryPresetId(config)
      if (!id) return config.promptDefault
      return config.promptPresets?.find(item => item.id === id) || config.promptPresetLibrary?.find(item => item.id === id)
    }

    function PromptWorkspace({ config, workflows, definitions, save, booksState, renderResource, providers, visible,
      trialProps }) {
      const [advanced, setAdvanced] = React.useState(false)
      const [trialOpen, setTrialOpen] = React.useState(null)
      const [managing, setManaging] = React.useState(false)
      const [styleOpen, setStyleOpen] = React.useState(false)
      const [editingBook, setEditingBook] = React.useState(null)
      const [copyName, setCopyName] = React.useState(null)
      const [preview, setPreview] = React.useState(null)
      const library = config.promptPresetLibrary || []
      const saved = config.promptPresets || EMPTY_PROMPT_PRESETS
      const limit = config.promptPresetLimit || 60
      const storageKey = 'dsh-tavern-image-prompt-draft-v1'
      const defaultKey = 'dsh-tavern-image-default-template-draft'
      const clearLegacyDrafts = () => {
        try {
          localStorage.removeItem(storageKey)
          localStorage.removeItem('dsh-tavern-comfy-prompt-draft-v1')
          localStorage.removeItem(defaultKey)
        } catch {}
      }
      const readProfile = item => {
        const { structure } = item
        const rest = { enabled: item.enabled !== false, ...(item.independent === true ? { independent: true } : {}) }
        for (const key of ['id', 'name', 'project', 'plannerExtra', 'styleId', ...PROMPT_PRESET_TEXT_FIELDS]) {
          if (typeof item[key] === 'string') rest[key] = item[key]
        }
        if (!PROMPT_MODES_UI.some(([id]) => id === structure?.format) || !Array.isArray(structure?.blocks)) return rest
        const blocks = structure.blocks.filter(block => promptBlockLabel(block?.kind)).slice(0, PROMPT_BLOCK_LIMIT).map(block => ({
          kind: block.kind, title: String(block.title ?? '').slice(0, 60), text: String(block.text ?? '').slice(0, ['rule', 'library', 'output'].includes(block.kind) ? 4000 : 1000),
          ...(block.kind === 'output' ? { format: PROMPT_MODES_UI.some(([id]) => id === block.format) ? block.format : structure.format } : {}),
          ...(block.kind === 'output' && typeof block.worldbookBookId === 'string' ? { worldbookBookId: block.worldbookBookId } : {}),
          ...(Array.isArray(block.modes) ? { modes: [...block.modes] } : {}),
          ...(typeof block.usage === 'string' ? { usage: block.usage.slice(0, 64) } : {}),
          ...(block.enabled === false ? { enabled: false } : {}),
          ...(block.kind === 'extension' ? { moduleId: block.moduleId || 'core.custom', values: JSON.parse(JSON.stringify(block.values || {})) } : {}),
          ...(block.kind === 'style' && typeof block.styleId === 'string' ? { styleId: block.styleId.slice(0, 120) } : {}),
          ...(block.kind === 'library' ? Object.fromEntries(['characterId', 'outfitId', 'angle', 'state'].filter(key => typeof block[key] === 'string').map(key => [key, block[key]])) : {}),
          ...(block.kind === 'library' && ['characters', 'outfits'].includes(block.librarySource) ? { librarySource: block.librarySource } : {}),
          ...(block.kind === 'entries' ? { entryGroup: String(block.entryGroup ?? '').slice(0, 60) } : {}),
          ...(block.kind === 'mechanism' ? Object.fromEntries(['mechanism', 'count', 'seed', 'weights'].map(key => [key, block[key]])) : {}),
          ...(['lora', 'mechanism'].includes(block.kind) ? Object.fromEntries(['workflowId', 'node', 'slot', 'strengthModel', 'strengthClip'].map(key => [key, block[key]])) : {}),
        }))
        const targets = Array.isArray(structure.targets) ? structure.targets.filter(target => ['channel', 'workflow'].includes(target?.kind) && typeof target.id === 'string').slice(0, 60) : []
        const generationRules = typeof structure.generationRules === 'string' ? structure.generationRules.slice(0, 4000) : ''
        return exposePromptGeneration({ ...rest, structure: { format: structure.format, purpose: structure.purpose || 'both', blocks, ...(structure.scenarios ? { scenarios: JSON.parse(JSON.stringify(structure.scenarios)) } : {}), ...(Array.isArray(structure.inputs) ? { inputs: JSON.parse(JSON.stringify(structure.inputs)) } : {}), targets, ...(generationRules ? { generationRules } : {}) } })
      }
      const initialDraft = React.useMemo(() => ({
        presets: saved.map(exposePromptGeneration), defaultTemplate: exposePromptGeneration(config.promptDefault),
      }), [saved, config.promptDefault])
      const workspace = useImageDraft('templates' + (config.promptCatalogEpoch ? ':' + config.promptCatalogEpoch : ''), initialDraft, config.promptRevision, () => {
        let { presets, defaultTemplate } = initialDraft
        if (config.promptCatalogEpoch) return { presets, defaultTemplate }
        try {
          const cached = JSON.parse(localStorage.getItem(storageKey) || localStorage.getItem('dsh-tavern-comfy-prompt-draft-v1') || 'null')
          if (Array.isArray(cached) && cached.length <= limit) presets = cached.map(readProfile)
          const cachedDefault = JSON.parse(localStorage.getItem(defaultKey) || 'null')
          if (cachedDefault?.structure && config.promptDefault !== null) defaultTemplate = readProfile(cachedDefault)
        } catch {}
        return { presets, defaultTemplate }
      }, true)
      const { presets: draft, defaultTemplate: defaultDraft } = workspace.value
      const setDraft = presets => workspace.update(current => ({ ...current, presets }))
      const setDefaultDraft = defaultTemplate => workspace.update(current => ({ ...current, defaultTemplate }))
      const activeId = config.activePromptPreset || defaultStoryPresetId(config)
      const daily = !preview && config.promptSystem !== 'workbench'
      const selected = daily ? null : preview?.id ?? activeId
      const [importText, setImportText] = React.useState('')
      const [message, setMessage] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [deleteRequest, setDeleteRequest] = React.useState(null)
      const [deleteNote, setDeleteNote] = React.useState('')
      React.useEffect(() => setDeleteRequest(null), [selected])
      const projectListId = React.useId()
      const structureSupported = config.promptDefaultEditable === true
      const starter = library.find(item => item.id === 'structured-template')
      const generationBlock = starter?.structure?.blocks.find(block => block.kind === 'output')
        || { kind: 'output', title: (globalThis.__dshTavernT?.("common.9d48527d") ?? "生成方式"), format: 'structured', text: (globalThis.__dshTavernT?.("imagePromptWorkspace.8555a98e") ?? "按正文的可见事实写一个定格画面，省略没有依据的内容。") }
      const defaultBlocks = [generationBlock, ...(config.promptDefaultSections || []).map(title => ({ kind: 'section', title, text: '' }))]
      const defaultLabel = (globalThis.__dshTavernT?.("imagePromptWorkspace.defaultPreset") ?? "默认预设")
      const fallback = initialDraft.defaultTemplate || config.promptDefaultTemplate || {
        name: defaultLabel, independent: true, structure: starter?.structure || { format: 'structured', blocks: defaultBlocks, targets: [] },
      }
      const defaultName = ['模块化模板', '默认模板'].includes(fallback.name) ? defaultLabel : fallback.name
      const isDefault = selected === ''
      const custom = draft.find(item => item.id === selected)
      const savedById = React.useMemo(() => new Map(initialDraft.presets.map(item => [item.id, item])), [initialDraft])
      const source = isDefault ? initialDraft.defaultTemplate : savedById.get(selected)
      const local = isDefault ? defaultDraft : custom
      // A recovered edit is a separate choice, even if its saved version is currently in use.
      const changedIds = React.useMemo(() => {
        const changed = new Set()
        if (!workspace.dirty) return changed
        const differs = (a, b) => a !== b && JSON.stringify(a) !== JSON.stringify(b)
        if (defaultDraft && differs(defaultDraft, initialDraft.defaultTemplate)) changed.add('')
        for (const item of draft) {
          if (differs(item, savedById.get(item.id))) changed.add(item.id)
        }
        return changed
      }, [workspace.dirty, draft, defaultDraft, initialDraft, savedById])
      const modified = Boolean(preview?.draft && changedIds.has(selected))
      const editable = Boolean(custom || isDefault)
      const editOpen = managing && !daily
      const active = !daily && config.promptSystem === 'workbench' && selected === activeId
      const overrides = active && !modified ? config.storyPromptOverrides : null
      const savedProfile = source || library.find(item => item.id === selected)
      const base = daily ? currentWorldbookTemplate(config) : (modified && local) || savedProfile || fallback
      const profile = composeStoryPreset(base, overrides, config.promptMode) || fallback
      const templates = library.filter(item => (item.registered && item.structure?.purpose !== 'edit') || (item.id === selected && !custom))
      const presetKey = daily ? 'daily' : 'template:' + selected
      const selection = modified && (isDefault || source) ? 'draft:' + selected : presetKey
      const projects = [...new Set(draft.map(item => item.project?.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh'))
      const requestedFormat = profile?.structure?.format || config.promptMode || 'auto'
      const format = requestedFormat === 'auto' ? config.promptEffectiveFormat || 'natural' : requestedFormat
      const structure = profile?.structure || { format: requestedFormat, blocks: profile && fallback ? defaultBlocks : [], targets: [] }
      const options = promptTargets(config, workflows)
      const updateDraft = next => {
        setDraft(next)
        setMessage((globalThis.__dshTavernT?.("common.b035e280") ?? "有未保存的修改"))
      }
      const edit = patch => {
        setPreview({ id: selected, draft: true })
        const next = { ...profile, ...patch }
        if (isDefault) setDefaultDraft(next)
        else setDraft(draft.map(item => item.id === selected ? next : item))
        setMessage('')
      }
      const editStructure = patch => edit({ structure: { ...structure, ...patch } })
      function selectPreview(id, draft = true) {
        setStyleOpen(false)
        setPreview(id === null ? null : { id, draft })
        setEditingBook(null)
        setCopyName(null)
        setMessage('')
        setDeleteNote('')
      }
      function canApplySaved(id) {
        if (!id) return !defaultStoryPresetId(config)
        return templates.some(item => item.id === id) || isStoryTemplate(saved.find(item => item.id === id))
      }
      async function applySaved(id) {
        const system = id === null ? 'worldbook' : 'workbench'
        if (config.promptSystem === system && (id === null || id === activeId)) {
          closeEditor()
          selectPreview(null)
          return
        }
        setBusy(true)
        try {
          if (await save({ promptSystem: system, activePromptPreset: id || '', storyPromptOverrides: null })) {
            closeEditor()
            selectPreview(null)
          }
        } finally { setBusy(false) }
      }
      function choosePreset(value) {
        if (value === 'daily') return applySaved(null)
        const id = value.slice(value.indexOf(':') + 1)
        const draftChoice = value.startsWith('draft:') || Boolean(id && !savedById.has(id) && !templates.some(item => item.id === id))
        // Browsing in the editor must not activate a preset or close the editor.
        if (managing || draftChoice || !canApplySaved(id)) {
          selectPreview(id, draftChoice)
          return
        }
        return applySaved(id)
      }
      function changeSetting(field, value) {
        setMessage('')
        if (daily) {
          const key = { styleId: 'activePreset', format: 'promptMode' }[field] || field
          return save({ [key]: value })
        }
        if (modified || !active) {
          if (field === 'styleId' && profile.independent) {
            // Keep hand-written style text and conditions when swapping the linked resource.
            const blocks = structure.blocks.slice()
            if (linkedStyle) {
              const updated = { ...linkedStyle, styleId: value }
              if (value || updated.text || updated.modes || updated.usage) blocks[blocks.indexOf(linkedStyle)] = updated
              else blocks.splice(blocks.indexOf(linkedStyle), 1)
            } else if (value) {
              blocks.push({ kind: 'style', title: promptBlockLabel('style'), styleId: value, text: '' })
            }
            editStructure({ blocks })
            return
          }
          edit(composeStoryPreset(profile, { [field]: value ?? null }, config.promptMode))
          return
        }
        return save(latest => {
          if (latest.promptSystem !== 'workbench' || (latest.activePromptPreset || defaultStoryPresetId(latest)) !== selected) return
          const original = base?.structure?.blocks.find(block => block.kind === 'output' && block.enabled !== false)
          const defaults = { format: base?.structure?.format || latest.promptMode || 'auto', worldbookBookId: original?.worldbookBookId,
            styleId: base?.independent ? '' : base?.styleId ?? latest.activePreset ?? '', plannerExtra: base?.plannerExtra ?? latest.plannerExtra ?? '' }
          const next = { ...latest.storyPromptOverrides }
          if (value === defaults[field]) delete next[field]
          else next[field] = value ?? null
          return { storyPromptOverrides: Object.keys(next).length ? next : null, promptRevision: config.promptRevision }
        })
      }
      function copyOf(source, settings) {
        const copy = { ...source, id: 'custom-' + newPromptTryoutId(), enabled: true,
          plannerExtra: source.plannerExtra ?? settings.plannerExtra ?? '',
          structure: { ...source.structure, format: source.structure?.format || settings.promptMode || 'auto',
            blocks: [...(source.structure?.blocks || [{ kind: 'scene', title: (globalThis.__dshTavernT?.("scriptCardUpdate.625b392c") ?? "场景"), text: '' }])],
            targets: source.structure?.targets || [] } }
        if (!source.independent) {
          const styleId = source.styleId ?? settings.activePreset ?? ''
          if (daily && styleId && !PROMPT_PRESET_TEXT_FIELDS.some(key => source[key]) &&
              availableImageStyles(settings).some(style => style.id === styleId && style.enabled !== false)) {
            copy.independent = true
            copy.structure.blocks.push({ kind: 'style', title: promptBlockLabel('style'), styleId, text: '' })
          } else copy.styleId = styleId
        }
        return copy
      }
      function append(source) {
        const item = source
          ? { ...copyOf(source, config), name: (source.name || defaultName) + (globalThis.__dshTavernT?.("worldbookLibrary.21ddfa7f") ?? " 副本") }
          : { id: 'custom-' + newPromptTryoutId(), name: (globalThis.__dshTavernT?.("imagePromptWorkspace.newName") ?? "新预设"),
            independent: true, plannerExtra: '', enabled: true, positive: '', negative: '',
            structure: { format: 'structured', targets: [], blocks: [{ kind: 'scene', title: (globalThis.__dshTavernT?.("scriptCardUpdate.625b392c") ?? "场景"), text: '' }, generationBlock] } }
        updateDraft([...draft, item])
        selectPreview(item.id)
      }
      async function persist(useForStory = false, name = null) {
        const copying = name !== null
        const saveDefault = !copying && isDefault
        const importing = !copying && selected.startsWith('import-') && !source
        const changes = [profile]
        if (importing) {
          changes.push(...draft.filter(item => item.id !== selected && item.id.startsWith('import-') && !savedById.has(item.id)))
        }
        if ((copying && draft.length >= limit) || structure.blocks.length > PROMPT_BLOCK_LIMIT) {
          setMessage(globalThis.__dshTavernT?.("imageSettings.copyLimit") ?? "预设或模块数量已达上限，请先精简后再另存。")
          return false
        }
        for (const item of changes) {
          const incomplete = item.structure?.blocks.find(block => block.kind === 'lora' && block.enabled !== false &&
            (!block.workflowId || !block.node || !block.text.trim()))
          if (incomplete) {
            setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptWorkspace.27d877d0", { p0: incomplete.title }) : ('请为 LoRA 模块「' + incomplete.title + '」选择工作流、节点和文件。')))
            return false
          }
          const inputs = item.structure?.inputs || []
          if (inputs.some(input => !/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(input.key)) || new Set(inputs.map(input => input.key)).size !== inputs.length) {
            setMessage((globalThis.__dshTavernT?.("imagePromptWorkspace.1ae19ca3") ?? "输入标识必须以英文字母开头，只使用字母、数字和下划线，且不可重复。"))
            return false
          }
          const sections = (item.structure?.blocks || []).filter(block => block.kind === 'section')
          const names = sections.map(block => block.title.trim())
          if ((item.structure?.blocks || []).some(block => !block.title.trim() || /[【】<>\r\n]/.test(block.title)) || new Set(names).size !== names.length) {
            setMessage((globalThis.__dshTavernT?.("imagePromptWorkspace.bc47954e") ?? "请填写分节名称。剧情分节名称不可重复，也不要使用括号【】或尖括号。"))
            return false
          }
        }
        setBusy(true)
        try {
          let nextId = selected
          const result = await save(latest => {
            // A click can also flush the text field. Use the last acknowledged settings.
            const current = daily ? currentWorldbookTemplate(latest)
              : active && !modified ? composeStoryPreset(base, latest.storyPromptOverrides, latest.promptMode) : profile
            if (copying) {
              changes[0] = { ...copyOf(current, latest), name: name.trim() }
              nextId = changes[0].id
            } else {
              changes[0] = { ...current, plannerExtra: current.plannerExtra ?? latest.plannerExtra ?? '',
                ...(!current.independent && { styleId: current.styleId ?? latest.activePreset ?? '' }) }
            }
            const byId = new Map((latest.promptPresets || []).map(item => [item.id, item]))
            if (!saveDefault) for (const item of changes) byId.set(item.id, item)
            return {
              ...(saveDefault ? { promptDefault: changes[0] } : { promptPresets: Array.from(byId.values()) }),
              promptRevision: workspace.revision,
              ...(useForStory || active ? { promptSystem: 'workbench', activePromptPreset: nextId, storyPromptOverrides: null } : {}),
            }
          })
          if (!result) { setMessage((globalThis.__dshTavernT?.("imagePromptWorkspace.567607ef") ?? "保存失败，草稿已保留")); return false }
          const updated = result.state?.config || {}
          const baseline = { presets: (updated.promptPresets || []).map(exposePromptGeneration), defaultTemplate: exposePromptGeneration(updated.promptDefault) }
          const committed = new Map(baseline.presets.map(item => [item.id, item]))
          const retained = draft.map(item => !saveDefault && changes.some(row => row.id === item.id) ? committed.get(item.id) : item)
          if (copying) retained.push(committed.get(nextId))
          workspace.reset(baseline, updated.promptRevision, {
            presets: retained, defaultTemplate: saveDefault ? baseline.defaultTemplate : defaultDraft,
          })
          if (useForStory) {
            setPreview(null)
            setCopyName(null)
            setManaging(false)
            setEditingBook(null)
          }
          clearLegacyDrafts()
          setMessage('')
          return true
        } finally { setBusy(false) }
      }
      async function removeTemplate() {
        const id = deleteRequest?.id
        if (!id || busy) return
        const remainingDrafts = draft.filter(item => item.id !== id)
        if (!saved.some(item => item.id === id)) {
          updateDraft(remainingDrafts)
          setPreview(null)
          setManaging(false)
          setDeleteRequest(null); setDeleteNote((globalThis.__dshTavernT?.("imagePromptWorkspace.draftDeleted") ?? "已删除预设草稿"))
          return
        }
        setBusy(true); setDeleteNote((globalThis.__dshTavernT?.("messageDeletion.60793243") ?? "删除中…"))
        try {
          const remainingSaved = saved.filter(item => item.id !== id)
          const nextActive = activeId === id ? '' : config.activePromptPreset || ''
          const result = await save({ promptPresets: remainingSaved, activePromptPreset: nextActive,
            ...(config.promptRevision ? { promptRevision: config.promptRevision } : {}) })
          if (!result) { setDeleteNote((globalThis.__dshTavernT?.("imagePromptWorkspace.deleteFailed") ?? "预设删除失败，请重试")); return }
          const updated = result.state?.config || {}
          const baseline = { presets: (updated.promptPresets || remainingSaved).map(exposePromptGeneration),
            defaultTemplate: exposePromptGeneration(Object.hasOwn(updated, 'promptDefault') ? updated.promptDefault : config.promptDefault) }
          workspace.reset(baseline, updated.promptRevision, { ...workspace.value, presets: remainingDrafts })
          clearLegacyDrafts()
          setPreview(null)
          setManaging(false)
          setDeleteRequest(null)
          setDeleteNote((globalThis.__dshTavernT?.("imagePromptWorkspace.deleted", { p0: deleteRequest.name }) ?? ('已删除预设「' + deleteRequest.name + '」')))
        } catch (error) { setDeleteNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9eaf5841", { p0: error.message }) : ('删除失败：' + error.message))) }
        finally { setBusy(false) }
      }
      const importPresets = (source = importText) => {
        try {
          const parsed = JSON.parse(source)
          const incoming = Array.isArray(parsed) ? parsed : [parsed]
          if (!incoming.length || incoming.length + draft.length > limit || incoming.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
            throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptWorkspace.46523599", { p0: limit }) : ('请提供预设对象，导入后最多 ' + limit + ' 套')))
          }
          const added = incoming.map(item => {
            const profile = readProfile(item)
            if (profile.structure) profile.structure.targets = profile.structure.targets.filter(target => options.some(option => option.kind === target.kind && option.id === target.id))
            return { ...profile, id: 'import-' + newPromptTryoutId() }
          })
          updateDraft([...draft, ...added])
          selectPreview(added[0].id)
          setImportText('')
        } catch (error) { setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: error.message }) : ('导入失败：' + error.message))) }
      }
      const exportPresets = (items = draft) => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = url
        link.download = 'dsh-prompt-presets.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 0)
      }
      const purpose = structure.purpose || 'both'
      const purposeLabel = { both: (globalThis.__dshTavernT?.("imagePromptWorkspace.f25de541") ?? "生成与改图"), generate: (globalThis.__dshTavernT?.("imagePromptWorkspace.55e7017a") ?? "生成图片"), edit: (globalThis.__dshTavernT?.("imagePromptWorkspace.00097eec") ?? "编辑已有图片") }[purpose]
      const targets = structure.targets || []
      const trialDraft = modified || (preview && !active) ? profile : null
      const canUseForStory = !active && !daily && profile.enabled !== false && purpose !== 'edit' && structure.blocks.length
      const button = (text, onClick, props) => h('button', { type: 'button', className: 'dti-prompt-link', onClick, ...props }, text)
      const saveButton = (text, onClick) => button(text, onClick, { disabled: busy || workspace.conflict })
      const nameLabel = globalThis.__dshTavernT?.("imagePromptWorkspace.a32b088c") ?? "预设名称"
      const saveLabel = globalThis.__dshTavernT?.("imagePromptWorkspace.savePreset") ?? "保存预设"
      const saveAs = globalThis.__dshTavernT?.("imagePromptWorkspace.saveAs") ?? "另存为预设"
      const nameForCopy = () => {
        const book = worldbookChoices('main', booksState.library).find(item => item.id === bookId)
        const style = styles.find(item => item.id === styleId)
        return (daily ? [book?.name, style?.name].filter(Boolean).join(' · ') : (profile.name || defaultName) +
          (globalThis.__dshTavernT?.("worldbookLibrary.21ddfa7f") ?? " 副本")).slice(0, 80)
      }
      const output = structure.blocks.find(block => block.kind === 'output' && block.enabled !== false)
      const bookId = output?.worldbookBookId
      const hasBook = typeof bookId === 'string'
      const independentStyle = !daily && profile?.independent === true
      const styles = availableImageStyles(config).filter(item => item.enabled !== false)
      const linkedStyle = base?.structure?.blocks.find(block => block.kind === 'style' && block.enabled !== false && (!block.usage || block.usage === 'story'))
      const styleId = independentStyle
        ? (trialDraft ? linkedStyle?.styleId : overrides?.styleId) || ''
        : profile.styleId ?? config.activePreset ?? ''
      const presetStyle = !trialDraft && styles.find(item => item.id === linkedStyle?.styleId)
      const styleName = independentStyle
        ? presetStyle?.name || (globalThis.__dshTavernT?.("imageSettings.presetStyle") ?? "预设画风")
        : (globalThis.__dshTavernT?.("imageSettings.defaultStyle") ?? "默认画风")
      const styleOption = item => h('option', { key: item.id, value: item.id }, globalThis.__dshTavernI18n?.translateText?.(item.name) ?? item.name)
      const builtins = styles.filter(item => item.builtin)
      const row = (label, field, action) => h('div', { className: 'dti-overview-row' },
        h('span', { className: 'dti-overview-label' }, label),
        h('div', { className: 'dti-prompt-choice' }, field, action))
      const editLabel = (globalThis.__dshTavernT?.("imageSettings.manageBook") ?? "编辑世界书")
      const styleLabel = (globalThis.__dshTavernT?.("imageSettings.style") ?? "画风")
      const presetLabel = globalThis.__dshTavernT?.("imageSettings.storyPreset") ?? "配图预设"
      const bookLabel = globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"
      const editText = globalThis.__dshTavernT?.("imageSettings.quickBookEdit") ?? "编辑"
      const closeLabel = globalThis.__dshTavernT?.("imageSettings.collapseBook") ?? "收起编辑"
      const advancedLabel = globalThis.__dshTavernT?.("regexLibrary.378a5408") ?? "高级选项"
      const outputLabel = (globalThis.__dshTavernT?.("imageSettings.output") ?? "输出写法")
      const extraLabel = globalThis.__dshTavernT?.("imageSettings.extra") ?? "补充要求"
      const extraProps = { key: presetKey, value: profile.plannerExtra ?? config.plannerExtra ?? '',
        placeholder: globalThis.__dshTavernT?.("imageSettings.extraExample") ?? "例如，优先画人物互动，保留远景" }
      const saveAndUse = globalThis.__dshTavernT?.("imageSettings.saveAndUse") ?? "保存并使用"
      function presetAction() {
        if (copyName !== null) return null
        if (canUseForStory) {
          return button(modified ? saveAndUse : (globalThis.__dshTavernT?.("common.0e2d3a3c") ?? "使用"),
            () => !modified && canApplySaved(selected) ? applySaved(selected) : persist(true),
            { className: 'dti-primary', disabled: workspace.conflict })
        }
        if (editable && (modified || overrides)) {
          return saveButton(modified ? saveLabel : (globalThis.__dshTavernT?.("imageSettings.updatePreset") ?? "更新预设"), () => persist())
        }
        if (structureSupported && !trialDraft) {
          return button(saveAs, () => setCopyName(nameForCopy()), { disabled: draft.length >= limit })
        }
        return null
      }
      const draftSuffix = globalThis.__dshTavernT?.("imageSettings.draftSuffix") ?? " · 草稿"
      const unnamed = globalThis.__dshTavernT?.("imageSettings.unnamed") ?? "未命名预设"
      const option = (value, label) => h('option', { key: value, value }, label)
      const presetOption = item => {
        const savedItem = savedById.get(item.id)
        if (!savedItem) return option('template:' + item.id, (item.name || unnamed) + draftSuffix)
        return [
          option('template:' + item.id, savedItem.name || unnamed),
          changedIds.has(item.id) ? option('draft:' + item.id, (item.name || unnamed) + draftSuffix) : null,
        ]
      }
      const presetSelect = (advanced || trialDraft) && h('select', {
        className: 'dti-control', 'aria-label': presetLabel, value: selection, onChange: event => choosePreset(event.target.value),
      },
        !editOpen ? option('daily', bookLabel) : null,
        option('template:', defaultName || defaultLabel),
        changedIds.has('') ? option('draft:', (defaultDraft.name || defaultLabel) + draftSuffix) : null,
        draft.filter(item => !item.project?.trim()).map(presetOption),
        projects.map(project => h('optgroup', { key: project, label: project },
          draft.filter(item => item.project?.trim() === project).map(presetOption))),
        templates.map(item => option('template:' + item.id, (item.name || unnamed) + (item.registered ? ' · ' + item.source : ''))))
      const presetChoice = presetSelect && row(presetLabel, presetSelect, presetAction())
      const copyField = copyName === null ? null : h('div', { className: 'dti-workbench-actions dti-copy-field' },
        h('input', { className: 'dti-control', autoFocus: true, 'aria-label': nameLabel, placeholder: nameLabel, value: copyName,
          maxLength: 80, onChange: event => setCopyName(event.target.value), onFocus: event => event.target.select(),
          onKeyDown: event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') setCopyName(null)
            if (event.key === 'Enter' && copyName.trim() && !workspace.conflict) persist(true, copyName)
          } }),
        button(saveAndUse, () => persist(true, copyName),
          { className: 'dti-primary', disabled: !copyName.trim() || workspace.conflict }),
        button(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消", () => setCopyName(null)))
      const bookPicker = row(bookLabel,
        h(RuleSourceSelect, { className: 'dti-control', 'aria-label': bookLabel, booksState, bookId, allowCustom: !daily,
          onChange: id => {
            if (id === undefined) {
              setEditingBook(true)
              setStyleOpen(false)
            }
            changeSetting('worldbookBookId', id)
          } }),
        output ? button(editingBook ? closeLabel : editText, () => {
          setEditingBook(!editingBook)
          setStyleOpen(false)
        }, { 'aria-label': editLabel, 'aria-expanded': Boolean(editingBook) }) : null)
      const currentStyleId = styleId || (independentStyle ? linkedStyle?.styleId : '')
      const canEditStyle = currentStyleId ? config.stylePresets?.some(item => item.id === currentStyleId) : !independentStyle
      const stylePicker = !(daily && profile.independent) && row(styleLabel,
        h('select', { className: 'dti-control', 'aria-label': styleLabel, value: styleId,
          onChange: event => changeSetting('styleId', event.target.value) },
          h('option', { value: '' }, styleName),
          styleId && !styles.some(item => item.id === styleId) ? h('option', { value: styleId, disabled: true },
            globalThis.__dshTavernT?.("imagePromptStructureEditor.e279e849") ?? "原画风已不可用") : null,
          styles.filter(item => !item.builtin).map(styleOption),
          builtins.length ? h('optgroup', { label: (globalThis.__dshTavernT?.("imageSettings.builtinLooks") ?? "内置画风") }, builtins.map(styleOption)) : null),
        canEditStyle ? button(styleOpen ? closeLabel : editText, () => { setStyleOpen(!styleOpen); setEditingBook(false) },
          { 'aria-label': globalThis.__dshTavernT?.("imagePromptStyle.8469807a") ?? "编辑画风", 'aria-expanded': styleOpen }) : null)
      const formatChoice = !editOpen && row(outputLabel, h('select', { className: 'dti-control', 'aria-label': outputLabel,
        value: requestedFormat, onChange: event => changeSetting('format', event.target.value) },
        PROMPT_MODES_UI.map(([id, name]) => h('option', { key: id, value: id },
          id === 'auto' ? (globalThis.__dshTavernT?.("imageSettings.followChannel") ?? "跟随渠道") : name))))
      const editor = !visible || !editOpen ? null : h('fieldset', { disabled: busy, className: 'dti-workbench-editor' },
        h('section', { className: 'dti-content-card dti-workbench-modules', 'aria-label': (globalThis.__dshTavernT?.("common.da2312f5") ?? "提示词模块") },
          h(PromptStructureEditor, { key: 'blocks-' + selected, structure: { ...structure, format }, editable, workflows,
            moduleTypes: config.promptModuleTypes || [], styles: availableImageStyles(config), entries: config.promptEntries || [],
            definitions, booksState, renderResource, onChange: editStructure })))
      const properties = visible && editOpen && h('section', { className: 'dti-content-card dti-setting-sections', 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.properties") ?? "预设属性") },
          h(PromptInputEditor, { inputs: structure.inputs || [], editable, onChange: inputs => editStructure({ inputs }) }),
          h('details', { className: 'dti-setting-section' }, settingSummary((globalThis.__dshTavernT?.("imagePromptWorkspace.usage") ?? "预设用途"), purposeLabel),
            h('div', { className: 'dti-setting-body' }, promptField((globalThis.__dshTavernT?.("imagePromptWorkspace.usage") ?? "预设用途"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.usage") ?? "预设用途"), style: S.input, disabled: !editable, value: purpose, onChange: event => editStructure({ purpose: event.target.value }) },
              h('option', { value: 'both' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.f25de541") ?? "生成与改图")), h('option', { value: 'generate' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.55e7017a") ?? "生成图片")), h('option', { value: 'edit' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.00097eec") ?? "编辑已有图片")))))),
          h(PromptScenarioEditor, { structure, editable, onChange: editStructure }),
          h('details', { className: 'dti-setting-section' }, settingSummary((globalThis.__dshTavernT?.("common.ac9facf9") ?? "渠道与工作流"), targets.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptWorkspace.19a7f103", { p0: targets.length }) : (targets.length + ' 项绑定')) : (globalThis.__dshTavernT?.("common.8c577dc7") ?? "未指定")),
            h('div', { className: 'dti-setting-body' },
              editable ? h(PromptStructureTargets, { key: 'targets-' + selected, targets, options,
                onChange: targets => editStructure({ targets }) })
                : h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imagePromptWorkspace.copyForTargets") ?? "复制此预设后可编辑渠道。")))))
      const openEditor = () => {
        setEditingBook(false)
        setStyleOpen(false)
        setManaging(true)
      }
      const closeEditor = () => {
        setManaging(false)
        setDeleteRequest(null)
      }
      const management = visible && managing ? h('fieldset', { disabled: busy, className: 'dti-management' },
        editor,
        h('details', { className: 'dti-ui-card dti-setting-section dti-author-options', open: daily || undefined },
          settingSummary(globalThis.__dshTavernT?.("common.77836d3a") ?? "更多操作"),
          h('div', { className: 'dti-setting-body' },
            editable ? h('div', { className: 'dti-author-name' },
              promptField(nameLabel, h('input', { 'aria-label': nameLabel, className: 'dti-control', value: (isDefault && !modified ? defaultName : profile.name) || '',
                maxLength: 80, onChange: event => edit({ name: event.target.value }) })),
              custom ? promptField((globalThis.__dshTavernT?.("imagePromptWorkspace.22336e6b") ?? "项目"), h('input', { style: S.input, list: projectListId, value: profile.project || '', placeholder: (globalThis.__dshTavernT?.("imagePromptWorkspace.5ac43690") ?? "选择或新建项目"), maxLength: 60,
                onChange: event => edit({ project: event.target.value }) })) : null) : null,
            h('datalist', { id: projectListId }, projects.map(project => h('option', { key: project, value: project }))),
            properties,
            h('div', { className: 'dti-workbench-actions' },
              h('button', { type: 'button', className: 'dti-secondary', disabled: draft.length >= limit, onClick: () => append(null) }, (globalThis.__dshTavernT?.("imagePromptWorkspace.create") ?? "新建预设")),
              !daily ? h('button', { type: 'button', className: 'dti-secondary', disabled: draft.length >= limit, onClick: () => append(profile) },
                (globalThis.__dshTavernT?.("imagePromptWorkspace.duplicate") ?? "复制预设")) : null,
              custom && deleteRequest?.id !== selected ? h('button', { type: 'button', className: 'dti-secondary',
                onClick: () => { setDeleteRequest({ id: profile.id, name: profile.name }); setDeleteNote('') } }, (globalThis.__dshTavernT?.("imagePromptWorkspace.remove") ?? "删除预设")) : null),
            custom && deleteRequest?.id === selected ? h('div', { role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.confirmDelete") ?? "确认删除预设"), className: 'dti-workbench-actions' },
              h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8e62576c", { p0: deleteRequest.name }) : ('删除「' + deleteRequest.name + '」？'))),
              h('button', { type: 'button', className: 'dti-secondary', onClick: removeTemplate }, (globalThis.__dshTavernT?.("assetPackUi.3c06abe1") ?? "确认删除")),
              h('button', { type: 'button', className: 'dti-secondary', onClick: () => setDeleteRequest(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))) : null,
            workspace.dirty ? h('div', { className: 'dti-workbench-actions' },
              workspace.canUndo ? h('button', { type: 'button', className: 'dti-secondary', onClick: () => {
                const restored = workspace.undo()
                if (preview?.id && !restored.presets.some(item => item.id === preview.id)) {
                  setPreview(null)
                  setManaging(false)
                }
                setMessage('')
              } },
                (globalThis.__dshTavernT?.("imagePromptWorkspace.undoEdit") ?? "撤销修改")) : null,
              h('button', { type: 'button', className: 'dti-secondary', onClick: () => {
                if (window.confirm((globalThis.__dshTavernT?.("imagePromptWorkspace.confirmDiscard") ?? "放弃本地预设草稿，恢复已保存内容？"))) {
                  workspace.reset()
                  setPreview(null)
                  setManaging(false)
                  clearLegacyDrafts()
                  setMessage('')
                }
              } }, (globalThis.__dshTavernT?.("imagePromptWorkspace.discardDraft") ?? "放弃预设草稿"))) : null,
            h('details', { className: 'dti-template-filters' },
              h('summary', { style: PROMPT_DISCLOSURE }, (globalThis.__dshTavernT?.("imagePromptWorkspace.db7d8abd") ?? "导入与导出")),
              h('textarea', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.03d3d39e") ?? "导入预设 JSON"), value: importText, style: promptArea(64), onChange: event => setImportText(event.target.value) }),
              h('div', { style: S.row },
                h('button', { type: 'button', style: buttonStyle, disabled: !importText.trim(), onClick: () => importPresets() }, (globalThis.__dshTavernT?.("imagePromptWorkspace.d2045dd3") ?? "导入 JSON")),
                h('label', { className: 'dti-file-picker dti-secondary' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.8fb6f00e") ?? "导入文件"), h('input', { type: 'file', accept: '.json,application/json', 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.upload") ?? "导入预设文件"), onChange: async event => {
                  const file = event.target.files?.[0]; event.target.value = ''; if (file) { try { importPresets(await file.text()) } catch (error) { setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: error.message }) : ('导入失败：' + error.message))) } }
                } })),
                profile ? h('button', { type: 'button', style: buttonStyle, onClick: () => exportPresets([profile]) }, (globalThis.__dshTavernT?.("imagePromptWorkspace.exportCurrent") ?? "导出当前预设")) : null,
                h('button', { type: 'button', style: buttonStyle, disabled: !draft.length, onClick: () => exportPresets() }, (globalThis.__dshTavernT?.("imagePromptWorkspace.3b9ec1c4") ?? "导出 JSON")))))
        )) : null
      function toggleAdvanced() {
        setCopyName(null)
        setMessage('')
        setDeleteNote('')
        setAdvanced(!advanced)
      }
      const trialLabel = globalThis.__dshTavernT?.("imagePromptWorkspace.cdfa6a4c") ?? "试写台"
      const trialButton = purpose !== 'edit' ? h('button', {
        type: 'button', className: 'dti-prompt-link dti-tryout-toggle', 'aria-expanded': Boolean(trialOpen),
        onClick: event => {
          if (managing && !trialOpen) event.currentTarget.closest('.dti-settings-viewport')?.scrollTo({ top: 0 })
          setTrialOpen(!trialOpen)
        },
      }, trialLabel, managing ? null : settingChevron()) : null
      const status = h('p', { role: 'status', className: 'dti-workbench-status' }, workspace.conflict
        ? globalThis.__dshTavernT?.("imagePromptWorkspace.presetConflict") ?? "预设已在别处更新，请先保留或放弃本地草稿。"
        : deleteNote || message)
      const authorBar = h('fieldset', { className: 'dti-ui-card dti-author-bar', disabled: busy },
        button(globalThis.__dshTavernT?.("common.11d02415") ?? "返回", closeEditor, { 'aria-label': closeLabel }),
        presetSelect,
        !daily ? trialButton : null,
        canUseForStory && !modified ? presetAction()
          : editable ? button(globalThis.__dshTavernT?.("common.fadf24db") ?? "保存", () => persist(),
            { 'aria-label': saveLabel, disabled: workspace.conflict || (!modified && !overrides && Boolean(source)) }) : null,
        status)
      const focus = editingBook && hasBook ? 'book' : managing ? 'author' : trialOpen && purpose !== 'edit' ? 'trial' : ''
      const selectedName = !advanced && !daily && !trialDraft && selected ? profile.name : ''
      const actions = h('div', { className: 'dti-prompt-actions' },
        trialButton,
        h('button', { type: 'button', className: 'dti-prompt-link dti-advanced', 'aria-expanded': advanced,
          'aria-label': advancedLabel, onClick: toggleAdvanced },
          h('span', null, selectedName || advancedLabel), settingChevron()))
      const advancedFields = advanced ? h('div', { className: 'dti-overview dti-prompt-advanced' },
        presetChoice,
        copyField,
        formatChoice,
        structureSupported && copyName === null ? h('div', { className: 'dti-preset-actions' },
          overrides ? button(globalThis.__dshTavernT?.("imageSettings.resetCombo") ?? "还原预设", () => save({ storyPromptOverrides: null })) : null,
          overrides && editable ? button(saveAs, () => setCopyName(nameForCopy()), { disabled: draft.length >= limit }) : null,
          button(daily ? globalThis.__dshTavernT?.("imagePromptWorkspace.manage") ?? "管理预设"
            : globalThis.__dshTavernT?.("imagePromptWorkspace.editPreset") ?? "编辑预设", openEditor)) : null) : null
      return h('div', { className: 'dti-workbench dti-prompt-page', 'data-focus': focus },
        h('style', null, PROMPT_WORKSPACE_CSS),
        visible && managing ? authorBar : visible ? h('fieldset', { className: 'dti-ui-card dti-prompt-card', disabled: busy },
          h('div', { className: 'dti-overview dti-daily-prompt' },
            !advanced ? presetChoice : null,
            bookPicker,
            booksState.error ? h('p', { role: 'status', className: 'dti-setting-body' }, booksState.error) : null,
            editingBook !== null && hasBook ? h('div', { className: 'dti-book-editor', hidden: !editingBook },
              h(LegacyWorldbookPanel, { initialFormat: format, selection: bookId, save, providers, booksState, visible: editingBook,
                onUse: id => changeSetting('worldbookBookId', id) })) : null,
            editingBook && !hasBook && output ? row(globalThis.__dshTavernT?.("imagePromptStructureEditor.084035cc") ?? "生成规则",
              h('textarea', { 'aria-label': globalThis.__dshTavernT?.("imagePromptStructureEditor.084035cc") ?? "生成规则",
                maxLength: 4000, value: output.text || '', readOnly: !editable,
                onChange: event => editStructure({ blocks: structure.blocks.map(block => block === output
                  ? { ...block, text: event.target.value } : block) }) })) : null,
            stylePicker,
            stylePicker && canEditStyle && styleOpen ? h('div', { className: 'dti-quick-style' },
              h(InlineStyleEditor, { key: currentStyleId, config, save, styleId: currentStyleId, inline: true })) : null,
            !daily && !trialDraft && config.cardImageStyle ? h('div', { role: 'note', className: 'dti-setting-body', style: STRUCTURE_MUTED, title: config.cardImageStyle.from === 'player'
                ? '这张卡配的插图用你在人物卡详情「自动素材画风」里选的画风（只在本机），只替换预设里的画风段；在那里换回就用卡片内置的画风。'
                : (globalThis.__dshTavernT?.("imagePromptWorkspace.2390f66a") ?? "这张卡配的插图用它自己的画风，只替换模板里的画风段；在人物卡详情里把画风改成「跟随配图插件」就用这里的选择。") },
              (globalThis.__dshTavernT?.("imagePromptWorkspace.e2bcc2d4") ?? "本卡：") + config.cardImageStyle.name + (globalThis.__dshTavernT?.("imagePromptWorkspace.73e57d90") ?? "（来自") + (config.cardImageStyle.from === 'player' ? '我的画风' : config.cardImageStyle.from === 'pack' ? (globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包") : (globalThis.__dshTavernT?.("imagePromptWorkspace.9419fd04") ?? "卡")) + '）') : null,
            row(extraLabel, trialDraft
              ? h('textarea', { ...extraProps, 'aria-label': extraLabel, onChange: event => edit({ plannerExtra: event.target.value }) })
              : h(PresetTextField, { ...extraProps, ariaLabel: extraLabel, multiline: true, onCommit: value => changeSetting('plannerExtra', value) }))),
          actions,
          advancedFields,
          status) : null,
        trialOpen !== null ? h(PromptTryout, { ...trialProps, config, options, definitions, draft: trialDraft, selection: presetKey,
          open: visible && trialOpen && purpose !== 'edit' && !(managing && daily) }) : null,
        management)
    }

    const PROMPT_TRIAL_SCENE = 'A traveler in a rust-colored coat waits on a rain-soaked train platform at dusk.'

    function plannedPromptFields(plan) {
      return { drawImage: plan.drawImage, referenceSubjects: plan.subjects, negative: plan.negative || '', characters: plan.characters, size: plan.size }
    }

    function newPromptTryoutId() {
      return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
    }

    const isStoryTemplate = item => item?.enabled !== false && item?.structure?.blocks?.length && item.structure.purpose !== 'edit'

    function defaultStoryPresetId(config) {
      // Older workbenches can have no default. Match selectGenerationConfig's first saved fallback.
      return isStoryTemplate(config.promptDefault) ? '' : config.promptPresets?.find(isStoryTemplate)?.id || ''
    }

    function PromptTryout({ open, selection, config, options, definitions, draft, bookRevision, storyImageTarget, waitForSettings, focusSettings, onComplete }) {
      const profile = draft || (config.promptSystem === 'workbench' ? composeStoryPreset(storyPreset(config), config.storyPromptOverrides, config.promptMode) : null)
      const format = profile?.structure?.format || config.promptEffectiveFormat
      const [more, setMore] = React.useState(false)
      const [inputs, setInputs] = React.useState({})
      const [useSubject, setUseSubject] = React.useState(false)
      const [subject, setSubject] = React.useState({})
      const [scene, setScene] = React.useState('')
      const [scenePlan, setScenePlan] = React.useState(null)
      const [targetKey, setTarget] = React.useState('')
      const [generationMode, setGenerationMode] = React.useState('')
      const [reference, setReference] = React.useState(null)
      const [uploading, setUploading] = React.useState(false)
      const [compare, setCompare] = React.useState('')
      const [usage, setUsage] = React.useState('')
      const [planning, setPlanning] = React.useState(false)
      const [plan, setPlan] = React.useState(null)
      const planRequest = React.useRef(null)
      React.useEffect(() => () => planRequest.current?.abort(), [])
      React.useEffect(() => {
        setInputs({})
        setMore(false)
        setTarget('')
        setGenerationMode('')
        setCompare('')
        setUsage('')
      }, [selection])
      React.useEffect(() => {
        if (!draft) {
          setGenerationMode('')
          setUsage('')
          setCompare('')
        }
      }, [Boolean(draft)])
      const [preview, setPreview] = React.useState(null)
      const [copied, setCopied] = React.useState('')
      const [draw, setDraw] = React.useState(null)
      const [refresh, setRefresh] = React.useState(0)
      const submitting = React.useRef(false)
      const targets = profile?.structure?.targets || []
      const preferred = targets.find(item => item.kind === storyImageTarget?.kind && item.id === storyImageTarget?.id)
        || targets.find(item => options.some(option => option.kind === item.kind && option.id === item.id))
      const override = options.find(item => item.kind + ':' + item.id === targetKey)
      const storyTarget = config.storyImageTargetOverride ? storyImageTarget : undefined
      const target = override || (draft ? preferred || storyImageTarget : storyTarget)
      const currentTarget = target || preferred || storyImageTarget
      const channel = options.find(item => item.kind === currentTarget?.kind && item.id === currentTarget.id)
      // An unrelated job finishing can refresh the entire settings panel.
      const revisionFor = settings => JSON.stringify([settings, definitions, bookRevision])
      const revision = React.useMemo(() => revisionFor(config), [config, definitions, bookRevision])
      const sourceKey = JSON.stringify([scene, target, generationMode, usage, draft, inputs, useSubject, subject, reference, lastSessionId])
      const matches = item => item?.sourceKey === sourceKey && item.revision === revision
      const adopted = matches(scenePlan) ? scenePlan : null
      const currentPlan = matches(plan) ? plan : null
      const enabled = config.imageEnabled && config.promptWorkbench && options.length > 0
      const canPlan = enabled && scene.trim() && !planning && !uploading && !draw?.busy
      function previewRequest(candidate = null) {
        const selectedStyle = candidate?.styleId
        return {
          text: candidate?.prompts || scene, target,
          generationMode: reference ? 'reference' : generationMode || config.generationMode || 'text',
          ...(reference ? { sourceImage: reference } : {}), ...(selectedStyle ? { tryoutStyle: selectedStyle } : {}),
          ...(draft ? { template: draft } : { storyTarget: true }), sessionId: String(lastSessionId || ''), usage: usage || 'story', compare, inputs,
          ...(useSubject ? { subjects: [subject] } : {}),
          ...(candidate ? plannedPromptFields(candidate) : {}),
        }
      }
      // Drafts can preview local module edits immediately. Story text goes through the planner first.
      const payload = enabled && !planning && scene.trim() && (adopted || draft) ? JSON.stringify(previewRequest(adopted)) : ''
      const ready = payload && preview?.payload === payload && preview.revision === revision && preview.refresh === refresh ? preview : null
      React.useEffect(() => {
        if (!open || !payload || ready) return
        const controller = new AbortController()
        const timer = setTimeout(async () => {
          try {
            const data = await jsonFetch(BASE + '/prompt-preview', { method: 'POST', headers: { 'content-type': 'application/json' },
              body: payload, signal: controller.signal })
            if (!controller.signal.aborted) setPreview({ payload, revision, refresh, ...data })
          } catch (error) {
            if (!controller.signal.aborted) setPreview({ payload, revision, refresh, error: String(error?.message ?? error) })
          }
        }, adopted ? 0 : 320)
        return () => { clearTimeout(timer); controller.abort() }
      }, [open, payload, revision, refresh, adopted, ready])
      async function tryPlan(forceFresh = false) {
        if (!canPlan || planRequest.current || submitting.current) return
        const input = { ...previewRequest(), sessionId: String(lastSessionId || ''), forceFresh: forceFresh || Boolean(currentPlan) }
        let planRevision = revision
        const controller = new AbortController()
        planRequest.current = controller
        setPlan(null)
        setScenePlan(null)
        setPreview(null)
        setCopied('')
        setPlanning(true)
        const started = performance.now()
        try {
          // Clicking Generate also blurs and saves the daily instructions.
          const savedConfig = await waitForSettings()
          controller.signal.throwIfAborted()
          if (savedConfig !== config) planRevision = revisionFor(savedConfig)
          const result = await jsonFetch(BASE + '/prompt-plan', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(input), signal: controller.signal })
          if (!controller.signal.aborted) {
            const first = result.plans?.find(item => item.prompts && !item.subjectsError)
            if (!first) throw new Error(result.plans?.find(item => item.subjectsError)?.subjectsError || (globalThis.__dshTavernT?.("imageSettings.trialEmpty") ?? "模型没有返回可用的提示词"))
            setPlan({ ...result, sourceKey, revision: planRevision, elapsedMs: Math.round(performance.now() - started) })
            setScenePlan({ ...first, sourceKey, revision: planRevision })
            if (draft) setMore(false)
          }
        } catch (error) {
          if (!controller.signal.aborted) setPlan({ sourceKey, revision: planRevision, error: String(error?.message ?? error) })
        } finally {
          planRequest.current = null
          if (!controller.signal.aborted) setPlanning(false)
        }
      }
      const job = draw?.job
      const running = job && ['pending', 'running'].includes(job.state)
      React.useEffect(() => {
        if (!running) return
        const controller = new AbortController()
        const timer = setTimeout(async () => {
          try {
            const data = await jsonFetch(BASE + '/jobs?id=' + encodeURIComponent(job.id), { signal: controller.signal })
            if (!controller.signal.aborted) setDraw(current => ({ ...current, job: data.job, error: '' }))
          } catch (error) {
            if (!controller.signal.aborted) setDraw(current => ({ ...current, job: { ...current.job }, error: String(error?.message ?? error) }))
          }
        }, 1800)
        return () => { clearTimeout(timer); controller.abort() }
      }, [job, running])
      const completeId = React.useRef('')
      React.useEffect(() => {
        if (job?.state !== 'done' || completeId.current === job.id) return
        completeId.current = job.id
        onComplete()
      }, [job, onComplete])
      const retry = draw?.error && !job && draw.payload === payload && draw.revision === revision
      async function drawOne(runMechanism = false) {
        if (uploading || submitting.current || planRequest.current || running || !ready?.result?.token) return
        const token = ready.result.token
        const requestId = retry && draw.token === token && draw.runMechanism === runMechanism
          ? draw.requestId : newPromptTryoutId()
        const pending = { token, requestId, runMechanism }
        submitting.current = true
        setDraw({ ...pending, payload, revision, busy: true })
        try {
          await waitForSettings(config)
          const data = await jsonFetch(BASE + '/prompt-tryout', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...previewRequest(adopted), ...pending }) })
          setDraw({ ...pending, payload, revision, job: data.job, jobs: data.jobs, error: data.error })
        } catch (error) {
          setDraw({ ...pending, payload, revision, error: String(error?.message ?? error) })
          if (!(error instanceof TypeError)) setRefresh(value => value + 1)
        } finally { submitting.current = false }
      }
      async function copyResult(result, key) {
        try {
          await navigator.clipboard.writeText(result.combined ?? [result.positive, result.negative ? 'Negative:\n' + result.negative : ''].filter(Boolean).join('\n\n'))
          setCopied(payload + key)
        } catch { setCopied('') }
      }
      const waiting = Boolean(draw?.busy || running)
      const canDraw = config.promptWorkbenchDraw && ready?.result?.token && !planning && !uploading && !waiting
      const resultLabel = adopted ? (globalThis.__dshTavernT?.("imagePromptWorkspace.9f92f466") ?? "最终提示词") : (globalThis.__dshTavernT?.("imageSettings.trialDirect") ?? "拼接预览")
      const hasMechanism = profile?.structure?.blocks?.some(block => block.kind === 'mechanism' && block.enabled !== false)
      const sceneId = React.useId()
      const resultRef = React.useRef(null)
      React.useEffect(() => {
        if (adopted && ready?.result) resultRef.current?.scrollIntoView({ block: 'nearest', container: 'nearest' })
      }, [adopted, ready])
      if (!open) return null
      const original = currentPlan && !currentPlan.error ? h('details', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.431212b6") ?? "模型原稿") },
        h('summary', null, (globalThis.__dshTavernT?.("imagePromptWorkspace.431212b6") ?? "模型原稿")),
        plan.worldbook ? h('p', { className: 'dti-tryout-meta' },
          (globalThis.__dshTavernT?.("imageSettings.worldbookMatches") ?? "世界书命中") + ' · ' + plan.worldbook.name + ' (' + plan.worldbook.included.length + ')',
          plan.worldbook.included.map(entry => h('span', { key: entry.index }, ' · ' + (entry.comment || '#' + (entry.index + 1))))) : null,
        h(PromptEntryMatches, { matches: plan.entryMatches }),
        h(PromptEntryMatches, { matches: plan.sceneTerms, label: (globalThis.__dshTavernT?.("imagePromptWorkspace.31f51fbf") ?? "场景参考词条") }),
        h(PromptAssemblyTrace, { result: plan }),
        plan.cached ? h('div', { style: S.row },
          h('span', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imagePromptWorkspace.62185adf") ?? "已复用相同输入的规划结果")),
          h('button', { type: 'button', style: buttonStyle, onClick: () => tryPlan(true) }, (globalThis.__dshTavernT?.("imagePromptWorkspace.c4a314cf") ?? "重新规划"))) : null,
        plan.plans?.map((item, index) => h('div', { key: index, className: 'dti-tryout-text' },
          h('strong', null, item.title || (globalThis.__dshTavernT?.("imagePromptWorkspace.500c71f7") ?? "规划结果")),
          item.mount ? h('div', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptWorkspace.fbe01e71", { p0: item.mount }) : ('挂载句：' + item.mount))) : null,
          h('pre', null, item.prompts),
          item.characters?.map((person, i) => h('pre', { key: i }, person.prompt)),
          item.subjectsError ? h('div', { role: 'status' }, item.subjectsError) : null,
          plan.plans.length > 1 && item.prompts ? h('button', { type: 'button', style: buttonStyle, disabled: Boolean(item.subjectsError), onClick: () => setScenePlan({ ...item, sourceKey, revision }) }, (globalThis.__dshTavernT?.("imagePromptWorkspace.4f850c38") ?? "采用这张")) : null))) : null
      function output(title, result, key) {
        const rawFormatLabel = PROMPT_MODES_UI.find(([id]) => id === result.promptMode)?.[1]
        const formatLabel = rawFormatLabel ? (globalThis.__dshTavernI18n?.translateText?.(rawFormatLabel) ?? rawFormatLabel) : undefined
        return h('section', { className: 'dti-tryout-output', 'aria-label': title, ref: key === 'draft' ? resultRef : null },
          h('div', { className: 'dti-tryout-heading' },
            h('strong', null, title),
            h('button', { type: 'button', className: 'dti-secondary', disabled: !ready, onClick: () => copyResult(result, key) },
              copied === payload + key ? (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制") : (globalThis.__dshTavernT?.("imagePromptWorkspace.57459c07") ?? "复制提示词")),
            key === 'draft' && config.promptWorkbenchDraw ? h('button', { type: 'button', className: 'dti-primary', disabled: !canDraw, onClick: () => drawOne() },
              waiting ? (globalThis.__dshTavernT?.("imagePromptWorkspace.2daf8e3f") ?? "正在试出图…") : retry ? (globalThis.__dshTavernT?.("imageSettings.quickTrialResume") ?? "恢复出图") : (globalThis.__dshTavernT?.("imagePromptWorkspace.cce90ce0") ?? "试出图")) : null),
          h('div', { className: 'dti-tryout-text' },
            h('pre', null, result.positive || (globalThis.__dshTavernT?.("mvuVariables.82ca4a6b") ?? "空")),
            result.negative ? h('details', null, h('summary', null, (globalThis.__dshTavernT?.("common.0abf4d86") ?? "负面提示词")), h('pre', null, result.negative)) : null),
          result.combined && result.combined !== result.positive ? h('details', { className: 'dti-tryout-meta' },
            h('summary', null, (globalThis.__dshTavernT?.("imagePromptWorkspace.3af6edd5") ?? "查看渠道实际发送的单段文本")), h('pre', null, result.combined)) : null,
          h('div', { className: 'dti-tryout-details' },
            h('details', null, h('summary', null, (globalThis.__dshTavernT?.("imagePromptWorkspace.ff4459e0") ?? "查看组装明细")),
              h('div', { className: 'dti-tryout-meta' }, [result.target, formatLabel,
                key === 'draft' && currentPlan?.worldbook?.included?.length ? (globalThis.__dshTavernT?.("imageSettings.worldbookMatches") ?? "世界书命中") + ' ' + currentPlan.worldbook.included.length : '',
                result.referenceCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.49d63519", { p0: result.referenceCount }) : ('参考图 ' + result.referenceCount + ' 张')) : (globalThis.__dshTavernT?.("common.0b835958") ?? "文生图")].filter(Boolean).join(' · ')),
              result.hits?.length ? h('div', { className: 'dti-tryout-meta' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptWorkspace.0dc56265", { p0: [...new Set(result.hits)].join('、') }) : ('人物库匹配：' + [...new Set(result.hits)].join('、')))) : null,
              key === 'draft' && currentPlan && !currentPlan.error ? h('div', { className: 'dti-tryout-meta' }, (plan.elapsedMs / 1000).toFixed(2) + (globalThis.__dshTavernT?.("common.d9ad5055") ?? " 秒") + (plan.cached ? (globalThis.__dshTavernT?.("imagePromptWorkspace.9346185d") ?? " · 已复用结果") : '')) : null,
              h(PromptEntryMatches, { matches: result.entryMatches }), h(PromptAssemblyTrace, { result })),
            key === 'draft' ? original : null),
          key === 'draft' && hasMechanism ? h('button', { type: 'button', className: 'dti-secondary', disabled: !canDraw,
            onClick: () => drawOne(true) }, (globalThis.__dshTavernT?.("imagePromptWorkspace.b5cda442") ?? "运行生成机制")) : null)
      }
      const insertLabel = globalThis.__dshTavernT?.("imagePromptEntryLibrary.022bf328") ?? "插入"
      const headings = (ready?.result?.promptMode || format) === 'structured'
        ? (profile?.structure?.blocks || [])
          .filter(block => block.kind === 'section' && block.enabled !== false && block.title.trim())
          .map(block => '【' + block.title.trim() + '】')
          .filter(title => !scene.includes(title))
        : []
      const people = (definitions?.characters || []).filter(item => item.enabled !== false && item.name)
      const clothes = (definitions?.outfits || []).filter(item => item.enabled !== false && item.name)
      const append = value => setScene(current => [current.trimEnd(), value].filter(Boolean).join('\n').slice(0, 8000))
      const macro = name => '$' + JSON.stringify({ name }) + '$'
      const insertMenu = !scene || headings.length || people.length || clothes.length
        ? h('select', { 'aria-label': insertLabel, className: 'dti-tryout-insert', value: '', onChange: event => append(event.target.value) },
          h('option', { value: '', disabled: true }, insertLabel),
          !scene ? h('optgroup', { label: globalThis.__dshTavernT?.("imageSettings.trialExample") ?? "填入示例" },
            h('option', { value: PROMPT_TRIAL_SCENE }, (globalThis.__dshTavernT?.("imagePromptWorkspace.dda399dc") ?? "剧情插画 · 雨夜站台")),
            h('option', { value: 'A head-and-shoulders portrait with side lighting, a plain slate backdrop, and a clearly visible silhouette.' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.538d91a1") ?? "人物立绘 · 侧光半身像")),
            h('option', { value: 'A quiet teahouse interior, warm window light across empty wooden tables, wide shot.' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.d54c6b57") ?? "舞台背景 · 午后茶馆"))) : null,
          headings.length ? h('option', { value: headings.join('\n\n') + '\n' },
            globalThis.__dshTavernT?.("imagePromptWorkspace.d61cdbe3") ?? "插入分节标题") : null,
          people.length ? h('optgroup', { label: globalThis.__dshTavernT?.("imagePromptWorkspace.d70909eb") ?? "插入人物" },
            people.map(item => h('option', { key: item.id || item.name, value: macro(item.id || item.name) }, item.name))) : null,
          clothes.length ? h('optgroup', { label: globalThis.__dshTavernT?.("imagePromptWorkspace.c48cda6e") ?? "插入通用服装" },
            clothes.map(item => h('option', { key: item.id || item.name, value: macro(item.name) }, item.name))) : null)
        : null
      return h('section', { className: 'dti-prompt-tryout', 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.38c2891c") ?? "提示词试写台") },
        h('div', { className: 'dti-tryout-composer' },
          h('div', { className: 'dti-tryout-heading' },
            h('label', { htmlFor: sceneId }, draft ? (globalThis.__dshTavernT?.("imageSettings.draftTrial") ?? "预设试写") : (globalThis.__dshTavernT?.("imagePromptWorkspace.7f97e409") ?? "测试场景")),
            channel ? h('span', { className: 'dti-tryout-meta', title: channel.label }, channel.label) : null,
            insertMenu),
          h('textarea', { id: sceneId, className: 'dti-control', rows: 4, value: scene, maxLength: 8000,
            'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.7f97e409") ?? "测试场景"), placeholder: (globalThis.__dshTavernT?.("imageSettings.sceneHint") ?? "粘贴一段正文，或从示例开始"),
            onChange: event => { setScene(event.target.value); setCopied('') } }),
          (profile?.structure?.inputs || []).map(input => promptField(input.label || input.key,
            h('input', { 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptWorkspace.b729d2dc", { p0: input.key }) : ('试写输入 ' + input.key)), style: S.input, value: inputs[input.key] ?? input.default ?? '', maxLength: 2000,
              required: input.required, onChange: event => setInputs(current => ({ ...current, [input.key]: event.target.value })) }))),
          h('div', { className: 'dti-tryout-heading' },
            h('button', { type: 'button', className: 'dti-prompt-link', 'aria-expanded': more, onClick: () => setMore(!more) },
              (globalThis.__dshTavernT?.("common.dfd99945") ?? "更多选项"), settingChevron()),
            h('button', { type: 'button', className: adopted ? 'dti-secondary' : 'dti-primary', disabled: !canPlan,
              onClick: () => tryPlan() }, planning ? (globalThis.__dshTavernT?.("common.3a98deb0") ?? "生成中…") : adopted ? (globalThis.__dshTavernT?.("imageSettings.trialAgain") ?? "重新生成") : (globalThis.__dshTavernT?.("imagePromptWorkspace.062dc187") ?? "生成提示词"))),
          more ? h('div', { className: 'dti-tryout-options' },
            h('div', { className: 'dti-tryout-fields' },
              promptField((globalThis.__dshTavernT?.("imagePromptWorkspace.5d1b9e15") ?? "试写目标"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.5d1b9e15") ?? "试写目标"), style: S.input, value: targetKey, onChange: event => setTarget(event.target.value) },
                h('option', { value: '' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.f8ee88e2") ?? "当前生图设置")),
                options.map(item => h('option', { key: item.kind + ':' + item.id, value: item.kind + ':' + item.id },
                  (item.kind === 'workflow' ? (globalThis.__dshTavernT?.("imagePromptWorkspace.e9ab7e32") ?? "工作流 · ") : '') + item.label)))),
              draft ? promptField((globalThis.__dshTavernT?.("imagePromptWorkspace.81580e06") ?? "试写模式"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.81580e06") ?? "试写模式"), style: S.input, value: generationMode, onChange: event => setGenerationMode(event.target.value) },
                h('option', { value: '' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.9797a127") ?? "跟随设置")), h('option', { value: 'text' }, (globalThis.__dshTavernT?.("common.0b835958") ?? "文生图")),
                h('option', { value: 'auto' }, (globalThis.__dshTavernT?.("common.4afad877") ?? "自动")), h('option', { value: 'reference' }, (globalThis.__dshTavernT?.("common.5149ae9c") ?? "参考图")))) : null,
              draft ? promptField((globalThis.__dshTavernT?.("imagePromptWorkspace.d36792e9") ?? "对照"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.d36792e9") ?? "对照"), style: S.input, value: compare, onChange: event => setCompare(event.target.value) },
                h('option', { value: '' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.2dafc877") ?? "不对照")), h('option', { value: 'saved' }, (globalThis.__dshTavernT?.("imagePromptWorkspace.dcf372e7") ?? "该目标已保存配置")))) : null,
              draft ? h(PromptUsageField, { label: (globalThis.__dshTavernT?.("imagePromptWorkspace.d31012d9") ?? "试写用途"), value: usage, allowAll: false, onChange: setUsage }) : null),
            h(TryoutSceneTerms, { entries: config.promptEntries || [], scene, onInsert: append }),
            h('div', { className: 'dti-tryout-sources' },
              h(ReferenceImageEditor, { value: { referenceImage: reference }, label: (globalThis.__dshTavernT?.("imagePromptWorkspace.7fd47e10") ?? "本次"), consistency: false,
                temporary: true, onUploadingChange: setUploading, onChange: patch => setReference(patch.referenceImage || null) }),
              h('label', null, h('input', { type: 'checkbox', checked: useSubject, onChange: event => setUseSubject(event.target.checked) }), (globalThis.__dshTavernT?.("imagePromptWorkspace.0aa9cc82") ?? "本次改选角色与服装"))),
            useSubject ? h(PromptSubjectFields, { value: subject, definitions, onChange: patch => setSubject(current => ({ ...current, ...patch })) }) : null) : null,
          !options.length ? h('button', { type: 'button', className: 'dti-secondary', onClick: () => focusSettings(true) },
            (globalThis.__dshTavernT?.("imageSettings.setupChannel") ?? "配置渠道")) : !config.imageEnabled ? h('button', { type: 'button', className: 'dti-prompt-link',
            onClick: () => focusSettings(false) }, (globalThis.__dshTavernT?.("imageSettings.trialMissing") ?? "请先在设置中开启配图")) : null),
        currentPlan?.error ? h('p', { role: 'alert' }, currentPlan.error) : null,
        payload ? h('div', { className: 'dti-tryout-results', 'aria-busy': !ready },
          !ready ? h('p', { role: 'status' }, resultLabel + '…') : null,
          ready?.error ? h('p', { role: 'alert' }, ready.error) : null,
          ready?.result ? output(resultLabel, ready.result, 'draft') : ready?.error ? original : null,
          ready?.comparison ? output((globalThis.__dshTavernT?.("imagePromptWorkspace.038f5a0f") ?? "已保存配置"), ready.comparison, 'compare') : null) : null,
        draw?.error || job?.error ? h('p', { role: 'alert' }, draw?.error || job.error) : null,
        draw?.jobs?.length > 1 ? h('span', { role: 'status', style: STRUCTURE_MUTED }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptWorkspace.9f20165f", { p0: draw.jobs.length }) : ('已登记 ' + draw.jobs.length + ' 张，可在游玩画廊查看进度和结果'))) : null,
        job?.state === 'done' && draw.payload === payload && draw.revision === revision ? h('button', { type: 'button', className: 'dti-trial-image',
          onClick: () => openImageOverlay?.({ open: true, jobIds: [job.id], note: (globalThis.__dshTavernT?.("imagePromptWorkspace.ba7fc849") ?? "试出图结果"), working: false }) },
          h('img', { src: BASE + '/jobs?id=' + encodeURIComponent(job.id) + '&image=1', alt: (globalThis.__dshTavernT?.("imagePromptWorkspace.ba7fc849") ?? "试出图结果") })) : null)
    }

    function BackgroundTaskSwitch({ config, save }) {
      const id = React.useId()
      if (!config.storyImageBackgroundAvailable) return null
      const help = config.storyImageBackgroundOnReply
          ? (globalThis.__dshTavernT?.("imagePromptWorkspace.77bd70b1") ?? "开启后，手动配图点击即进入后台。自动配图在正文定稿后开始规划，可与变量结算同时进行。")
          : (globalThis.__dshTavernT?.("imagePromptWorkspace.0a027315") ?? "开启后，手动配图点击即走后台。自动配图可并入变量结算，结算完成后启动。")
      return h('div', null,
        h('label', { className: 'dti-switch-row', title: help }, (globalThis.__dshTavernT?.("imagePromptWorkspace.852c2110") ?? "并入后台任务"),
          h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', checked: config.storyImageInBackground === true,
            'aria-describedby': id, onChange: event => save({ storyImageInBackground: event.target.checked }) })),
        h('span', { id, hidden: true }, help))
    }

    function ImageOutputSettings({ config, save }) {
      const [quality, setQuality] = React.useState(null)
      const [background, setBackground] = React.useState(null)
      return h('details', { className: 'dti-setting-section' },
        settingSummary((globalThis.__dshTavernT?.("imagePromptWorkspace.66532420") ?? "图片输出"), config.jpegOutput ? (globalThis.__dshTavernT?.("imagePromptWorkspace.ca4fc940") ?? "PNG 转 JPEG") : (globalThis.__dshTavernT?.("imagePromptWorkspace.dba0f176") ?? "保留原格式")),
        h('div', { className: 'dti-setting-body' },
          h('label', { style: S.row }, h('input', { type: 'checkbox', checked: config.jpegOutput === true,
            onChange: event => save({ jpegOutput: event.target.checked }) }), (globalThis.__dshTavernT?.("imagePromptWorkspace.12ac9a91") ?? "将 PNG 转为 JPEG")),
          config.jpegOutput ? h('div', { style: S.row },
            promptField((globalThis.__dshTavernT?.("imagePromptWorkspace.3a95add5") ?? "JPEG 质量"), h('input', { type: 'number', min: 50, max: 100, style: { ...S.input, width: 85 },
              value: quality ?? config.jpegQuality ?? 88, onChange: event => setQuality(event.target.value) })),
            promptField((globalThis.__dshTavernT?.("imagePromptWorkspace.2a7181c5") ?? "透明底色"), h('input', { type: 'color', value: background ?? config.jpegBackground ?? '#ffffff',
              onChange: event => setBackground(event.target.value) })),
            h('button', { type: 'button', style: buttonStyle, onClick: () => save({ jpegQuality: quality ?? config.jpegQuality, jpegBackground: background ?? config.jpegBackground }) }, (globalThis.__dshTavernT?.("imagePromptWorkspace.6e338e13") ?? "保存输出设置"))) : null))
    }

    function CardStudioSettings({ cardEnabled, cardToggleBusy, cardToggleNote, toggleCardStudio }) {
      return h('div', { style: PROMPT_FIELDS },
        h('label', { className: 'dti-switch-row' },
          (globalThis.__dshTavernT?.("imagePromptWorkspace.51760291") ?? "启用卡片生图"), h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', 'aria-label': (globalThis.__dshTavernT?.("imagePromptWorkspace.51760291") ?? "启用卡片生图"),
            disabled: cardToggleBusy || cardEnabled === null, checked: cardEnabled === true, onChange: event => toggleCardStudio(event.target.checked) })),
        cardToggleNote ? h('div', { role: 'status', style: STRUCTURE_MUTED }, cardToggleNote) : null)
    }

    function WorldbookRuleOptions({ booksState, bookId, forTemplate = false }) {
      const books = worldbookChoices('main', booksState.library)
      const missing = forTemplate ? (globalThis.__dshTavernT?.("imageSettings.missingBook") ?? "引用的世界书不可用，请重新选择")
        : (globalThis.__dshTavernT?.("imageLegacyWorldbook.missingSelection") ?? "已选世界书不可用，使用默认规则")
      return h(React.Fragment, null,
        h('option', { value: 'worldbook:' }, globalThis.__dshTavernT?.("common.c8d09cf9") ?? "默认"),
        bookId && !books.some(book => book.id === bookId) ? h('option', { value: 'worldbook:' + bookId, disabled: true },
          booksState.library ? missing : (globalThis.__dshTavernT?.("common.3e46f2f1") ?? "正在读取世界书…")) : null,
        books.map(book => h('option', { key: book.id, value: 'worldbook:' + book.id }, globalThis.__dshTavernI18n?.translateText?.(book.name) ?? book.name)))
    }

    function availableImageStyles(config) {
      const builtins = (config.promptPresetLibrary || []).filter(item => !item.registered && item.id.startsWith('galgame-') && item.structure?.blocks)
      return [...(config.stylePresets || []), ...builtins.map(item => ({
        id: 'builtin:' + item.id, name: item.name, builtin: true,
        artist: item.structure.blocks.filter(block => block.kind === 'style' && !block.usage).map(block => block.text).join('. '),
      }))]
    }

    function RuleSourceSelect({ booksState, bookId, allowCustom, onChange, ...props }) {
      return h('select', { 'aria-label': globalThis.__dshTavernT?.("imageSettings.ruleSource") ?? "规则来源", ...props,
        value: typeof bookId === 'string' ? 'worldbook:' + bookId : 'custom',
        onChange: event => onChange(event.target.value === 'custom' ? undefined : event.target.value.slice('worldbook:'.length)) },
        allowCustom ? h('option', { value: 'custom' }, globalThis.__dshTavernT?.("imageSettings.customRules") ?? "自写规则") : null,
        h(WorldbookRuleOptions, { booksState, bookId, forTemplate: allowCustom }))
    }
