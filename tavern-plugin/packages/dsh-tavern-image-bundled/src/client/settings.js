    function CharacterDesignSettings({ config, save, disabled }) {
      const [draft, setDraft] = React.useState({})
      const [busy, setBusy] = React.useState(false)
      const field = (key, label) => promptField(label, h('textarea', {
        'aria-label': label, value: draft[key] ?? config[key] ?? '', maxLength: 4000, style: promptArea(64),
        onChange: event => setDraft(current => ({ ...current, [key]: event.target.value })),
      }))
      const mode = draft.designPromptMode ?? config.designPromptMode ?? 'auto'
      return h('details', { className: 'dti-setting-section' }, settingSummary(
        (globalThis.__dshTavernT?.("imageSettings.designRules") ?? "角色与服装生成规则")),
        h('fieldset', { className: 'dti-setting-body', style: { ...PROMPT_FIELDS, border: 0 }, disabled: disabled || busy },
          promptField((globalThis.__dshTavernT?.("imageSettings.designFormat") ?? "生成写法"),
            h('select', { value: mode, style: S.input, onChange: event => setDraft(current => ({ ...current, designPromptMode: event.target.value })) },
              h('option', { value: 'auto' }, (globalThis.__dshTavernT?.("common.4afad877") ?? "自动")),
              h('option', { value: 'chinese' }, (globalThis.__dshTavernT?.("imageSettings.designChinese") ?? "中文整句")),
              h('option', { value: 'tags' }, (globalThis.__dshTavernT?.("imageSettings.designTags") ?? "英文标签")))),
          field('characterDesignRequirements', (globalThis.__dshTavernT?.("imageSettings.characterRequirements") ?? "角色生成要求")),
          field('outfitDesignRequirements', (globalThis.__dshTavernT?.("imageSettings.outfitRequirements") ?? "服装生成要求")),
          h('div', null, h('button', { type: 'button', className: 'dti-primary', disabled: !Object.keys(draft).length,
            onClick: async () => {
              setBusy(true)
              try { if (await save(draft)) setDraft({}) }
              finally { setBusy(false) }
            } }, (globalThis.__dshTavernT?.("imageSettings.saveDesignRules") ?? "保存生成规则")))))
    }

    const GALLERY_IMAGE_EXTENSIONS = new Map([
      ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'],
    ])
    const galleryImageUrl = id => BASE + '/jobs?id=' + encodeURIComponent(id) + '&image=1'

    async function createGalleryImageSaver() {
      let directory
      if (typeof window.showDirectoryPicker === 'function') {
        try {
          directory = await window.showDirectoryPicker({ mode: 'readwrite' })
        } catch (error) {
          if (error.name !== 'SecurityError') throw error
        }
      }
      const fileNames = new Set()
      const nameKey = name => name.normalize('NFC').toLowerCase()
      if (directory) {
        for await (const name of directory.keys()) fileNames.add(nameKey(name))
      }
      return {
        directory,
        // 画廊里两档来源各自有地址：游玩图走 /jobs，卡片图走 /dsh-tavern-gen/img。
        async save({ url, label }) {
          const response = await fetch(url)
          if (!response.ok) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.1546262f", { p0: response.status }) : ('读取原图失败（HTTP ' + response.status + '）')))
          const extension = GALLERY_IMAGE_EXTENSIONS.get(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase())
          if (!extension) throw new Error((globalThis.__dshTavernT?.("imageSettings.c43a2c9d") ?? "无法识别原图格式"))
          const blob = await response.blob()
          if (!blob.size) throw new Error((globalThis.__dshTavernT?.("imageSettings.6dc7bdd0") ?? "原图文件为空"))
          const safe = String(label || (globalThis.__dshTavernT?.("common.27848450") ?? "配图")).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim()
          const stem = (globalThis.__dshTavernT?.("imageSettings.3313f5b2") ?? "配图-") + Array.from(safe || (globalThis.__dshTavernT?.("common.27848450") ?? "配图")).slice(0, 48).join('')
          let name = stem + '.' + extension
          for (let i = 2; fileNames.has(nameKey(name)); i++) name = stem + ' (' + i + ').' + extension
          fileNames.add(nameKey(name))

          if (directory) {
            const file = await directory.getFileHandle(name, { create: true })
            let stream
            try {
              stream = await file.createWritable()
              await stream.write(blob)
              await stream.close()
            } catch (error) {
              await stream?.abort().catch(() => {})
              await directory.removeEntry(name).catch(() => {})
              throw error
            }
          } else {
            const objectUrl = URL.createObjectURL(blob)
            const link = document.createElement('a')
            link.href = objectUrl
            link.download = name
            document.body.appendChild(link)
            try { link.click() } finally {
              link.remove()
              setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000)
            }
          }
        },
      }
    }

    function SettingsPanel() {
      const [data, setDataState] = React.useState(null)
      // 让定时器/异步回调读到"最新的" data，而不用把它写进 effect 依赖
      const dataRef = React.useRef(null)
      dataRef.current = data
      const libraryDraft = useImageDraft('people', null)
      const libraryDirty = React.useRef(false)
      const savedLibrary = React.useRef(null)
      const libraryRevision = React.useRef(0)
      const librarySaveQueue = React.useRef(Promise.resolve())
      const configSaveQueue = React.useRef(Promise.resolve())
      function setData(update) {
        const next = typeof update === 'function' ? update(dataRef.current) : update
        dataRef.current = next
        setDataState(next)
      }
      function receiveState(next, requestRevision, savedRevision) {
        if (!next) return
        const current = dataRef.current
        if (next.definitions && (!libraryDirty.current || savedRevision)) {
          savedLibrary.current = { definitions: next.definitions, outfits: next.outfits }
        }
        if (!current && libraryDraft.value) {
          libraryDirty.current = true
          next = { ...next, definitions: libraryDraft.value.definitions, outfits: libraryDraft.value.outfits }
          setNote((globalThis.__dshTavernT?.("imageSettings.533a0992") ?? "已恢复人物与服装的本地草稿。"))
        }
        setData((libraryDirty.current || (typeof requestRevision === 'number' && requestRevision !== libraryRevision.current)) && current
          ? Object.assign({}, next, { definitions: savedRevision && current.definitions?.revision === savedRevision ? Object.assign({}, current.definitions, { revision: next.definitions?.revision }) : current.definitions, outfits: current.outfits })
          : next)
      }
      function setLibraryData(update) {
        libraryDirty.current = true
        libraryRevision.current += 1
        const next = typeof update === 'function' ? update(dataRef.current) : update
        libraryDraft.update({ definitions: next.definitions, outfits: next.outfits })
        setData(next)
        setSaveState('')
      }
      function undoLibraryEdit() {
        const previous = libraryDraft.undo()
        if (previous === undefined) return
        libraryDirty.current = Boolean(previous)
        libraryRevision.current += 1
        setData(current => ({ ...current, ...(previous ?? savedLibrary.current) }))
        setSaveState('')
      }
      const [tab, setTab] = React.useState('plan')
      const [cardWorldbookVisited, setCardWorldbookVisited] = React.useState(false)
      React.useEffect(() => {
        if (tab === 'card-worldbook') setCardWorldbookVisited(true)
      }, [tab])
      const settingsViewport = React.useRef(null)
      React.useLayoutEffect(() => {
        if (settingsViewport.current) settingsViewport.current.scrollTop = 0
      }, [tab])
      const [powerBusy, setPowerBusy] = React.useState(false)
      const [powerPreview, setPowerPreview] = React.useState(null)
      const [trial, setTrial] = React.useState(null)
      const [storyChannelBusy, setStoryChannelBusy] = React.useState(false)
      const trialRequest = React.useRef(null)
      const trialRetry = React.useRef(null)
      React.useEffect(() => () => trialRequest.current?.abort(), [])
      const [demoOpen, setDemoOpen] = React.useState(false)
      const demoId = React.useId()
      const [advancedOpen, setAdvancedOpen] = React.useState(false)
      const [displayAction, setDisplayAction] = React.useState('')
      const [resolutionError, setResolutionError] = React.useState(false)
      const resolutionErrorId = React.useId()
      const resolutionInput = React.useRef(null)
      const [editingTemplate, selectEditingTemplate] = React.useState(null)
      const [note, setNote] = React.useState('')
      React.useEffect(() => {
        if (note !== '已保存') return
        const timer = setTimeout(() => setNote(current => current === '已保存' ? '' : current), 2000)
        return () => clearTimeout(timer)
      }, [note])
      // 哪一行正在展开"选择绑定卡片"（-1 = 都没展开）；内联展开，不用浮层
      const [cardPickerFor, setCardPickerFor] = React.useState(-1)
      const [cardList, setCardList] = React.useState([])
      const [peopleSearch, setPeopleSearch] = React.useState('')
      const [peopleActiveId, setPeopleActiveId] = React.useState('')
      const peopleLaunch = React.useRef(null)
      const [wardrobeCharacter, setWardrobeCharacter] = React.useState('')
      const [peoplePicked, setPeoplePicked] = React.useState({})
      // 从卡导入：卡列表 + 当前选中的卡
      const [importCards, setImportCards] = React.useState([])
      const [importCard, setImportCard] = React.useState('')
      // 正在玩的卡（cards/x.json）；人物库默认只看这张卡
      const [currentCardPath, setCurrentCardPath] = React.useState('')
      // 人物库按卡筛选：'' = 跟随当前卡，'all' = 全部，'__unbound' = 只看未绑定，否则是卡路径
      const [peopleCardFilter, setPeopleCardFilter] = React.useState('')
      // 导入预览：{ card, cardName, items: [{ action, person, pick }] }
      const [importPreview, setImportPreview] = React.useState(null)
      const [peopleTidyOpen, setPeopleTidyOpen] = React.useState(false)
      const showPeople = tab === 'people' || tab === 'style'
      React.useEffect(() => {
        if (!showPeople) return
        let alive = true
        ;(async () => {
          try {
            const ui = galleryTavernUi()
            const sessionId = ui?.getCurrentGameId?.() || ''
            const [r, game] = await Promise.all([
              post('/cards', { sessionId: sessionId || String(lastSessionId || '') }),
              sessionId ? ui.getGames([sessionId]).then(games => games?.[sessionId], () => null) : null,
            ])
            if (!alive) return
            const list = (r?.cards || []).map(item => ({
              path: item.path,
              label: item.title || item.name,
            }))
            setImportCards(list)
            const activePath = String(game?.cardPath || '').replace(/^\/+/, '')
            const currentPath = activePath || r?.current
            const current = list.find(item => item.path === currentPath)?.path || ''
            setCurrentCardPath(current)
            setImportCard(existing => existing || current || (list[0]?.path ?? ''))
            const games = Array.isArray(r?.games) ? r.games : []
            setDesignGames(games)
            setDesignGame(existing => games.some(game => game.id === existing) ? existing : (games[0]?.id || ''))
          } catch {}
        })()
        return () => { alive = false }
      }, [showPeople])
      const [peopleBatchOpen, setPeopleBatchOpen] = React.useState(false)
      // 参考图是内容寻址存储，解绑只清描述符；这里让用户手动回收没人引用的文件。
      const [referenceGcNote, setReferenceGcNote] = React.useState('')
      const [referenceGcBusy, setReferenceGcBusy] = React.useState(false)
      const cleanReferenceImages = async () => {
        if (referenceGcBusy) return
        setReferenceGcBusy(true)
        setReferenceGcNote((globalThis.__dshTavernT?.("imageSettings.a1778da6") ?? "正在统计…"))
        try {
          const stats = await jsonFetch(BASE + '/reference-gc')
          if (!stats?.ok) throw new Error(stats?.error || (globalThis.__dshTavernT?.("imageSettings.3a7e72cf") ?? "读取参考图占用失败"))
          const mb = value => (Number(value || 0) / 1048576).toFixed(2)
          const protectedNote = stats.protectedCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.406ca894", { p0: stats.protectedCount }) : ('最近 24 小时上传的 ' + stats.protectedCount + ' 张未绑定图片会保留。')) : ''
          if (!stats.orphanCount) { setReferenceGcNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.6c65950f", { p0: protectedNote }) : ('没有可清理的图。' + protectedNote))); return }
          if (!window.confirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.18880209", { p0: stats.total, p1: mb(stats.totalBytes), p2: stats.orphanCount, p3: mb(stats.orphanBytes), p4: protectedNote, p5: stats.orphanCount }) : ('参考图目录共 ' + stats.total + ' 张、' + mb(stats.totalBytes) + ' MB。\n其中 ' + stats.orphanCount + ' 张可清理，可释放 ' + mb(stats.orphanBytes) + ' MB。' + protectedNote + '\n\n删除这 ' + stats.orphanCount + ' 张？')))) { setReferenceGcNote(''); return }
          setReferenceGcNote((globalThis.__dshTavernT?.("imageSettings.34346aa0") ?? "正在清理…"))
          const result = await post('/reference-gc', { token: stats.token })
          if (!result?.ok) throw new Error(result?.error || (globalThis.__dshTavernT?.("imageSettings.6f2390db") ?? "清理失败"))
          setReferenceGcNote((globalThis.__dshTavernT?.("common.782de216") ?? "已删除 ") + result.removed + (globalThis.__dshTavernT?.("imageSettings.df5adc38") ?? " 张，释放 ") + mb(result.removedBytes) + (globalThis.__dshTavernT?.("imageSettings.5e8b326d") ?? " MB；保留 ") + result.kept + (globalThis.__dshTavernT?.("common.972cc4b6") ?? " 张") + (result.failed ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.a08db7d2", { p0: result.failed }) : ('（' + result.failed + ' 张删除失败）')) : ''))
        } catch (error) {
          setReferenceGcNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.1cb16b48", { p0: error?.message || error }) : ('清理失败：' + (error?.message || error))))
        } finally { setReferenceGcBusy(false) }
      }
      const [peopleBatchField, setPeopleBatchField] = React.useState('feature')
      const [peopleBatchMode, setPeopleBatchMode] = React.useState('replace')
      const [peopleBatchValue, setPeopleBatchValue] = React.useState('')
      const [peopleBatchCards, setPeopleBatchCards] = React.useState([])
      const [peopleBatchNote, setPeopleBatchNote] = React.useState('')
      // 设计角色：内联展开（不用浮层，设置面板层级更高会挡住）
      const [designMode, setDesignMode] = React.useState('')
      const [designBrief, setDesignBrief] = React.useState('')
      const [designGames, setDesignGames] = React.useState([])
      const [designGame, setDesignGame] = React.useState('')
      const [designUseCard, setDesignUseCard] = React.useState(false)
      const [designUseWorldbook, setDesignUseWorldbook] = React.useState(false)
      const [designUseRecent, setDesignUseRecent] = React.useState(false)
      const [designTurnCount, setDesignTurnCount] = React.useState(3)
      const [designMediaType, setDesignMediaType] = React.useState('')
      const [designPreview, setDesignPreview] = React.useState('')
      const [designName, setDesignName] = React.useState('')
      const [designNote, setDesignNote] = React.useState('')
      const [designPanelBusy, setDesignPanelBusy] = React.useState(false)
      const designInFlight = React.useRef(false)

      // 从别的角色复制服装：{ target: 目标角色 id, source: 来源角色 id, picked: 选中的服装 id }
      const [outfitCopy, setOutfitCopy] = React.useState({ target: '', source: '', picked: [] })
      // 通用服装库当前选中哪一套（只编辑这一套，不再全部铺开）
      const [libraryActive, setLibraryActive] = React.useState('')
      // 角色服装：每个角色记住当前编辑的是哪一套（角色 id → 服装 id）
      const [outfitPick, setOutfitPick] = React.useState({})
      // 保存状态：'' 空闲 / 'saving' / 'saved' / 'failed:原因'
      const [saveState, setSaveState] = React.useState('')
      const [libraryConflict, setLibraryConflict] = React.useState(false)
      // 画廊的视图、批量操作和提示词详情都在 GalleryPanel 里。
      // 这里只留一个重载信号：图片编辑工作台关掉时让画廊重新拉一次。
      const [historyTick, setHistoryTick] = React.useState(0)

      const [cardToggleNote, setCardToggleNote] = React.useState('')
      const [cardToggleBusy, setCardToggleBusy] = React.useState(false)
      // 开关状态单独取：image 的 /state 里没有 enabled 字段，照着它渲染会一直弹回开启。
      const [cardEnabled, setCardEnabled] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        jsonFetch('/dsh-tavern-gen/api/tools-enabled')
          .then(value => { if (alive) setCardEnabled(value.enabled !== false) })
          .catch(() => { if (alive) setCardToggleNote((globalThis.__dshTavernT?.("imageSettings.bcf5fa15") ?? "卡片生图暂不可用，请更新并重启插件")) })
        return () => { alive = false }
      }, [])
      // 卡片工作台的工具开关：走专用接口，后端只改自己的开关文件。
      const toggleCardStudio = async next => {
        if (cardToggleBusy || cardEnabled === null) return
        setCardToggleBusy(true)
        setCardToggleNote((globalThis.__dshTavernT?.("imageSettings.9438fbe7") ?? "设置中…"))
        try {
          const response = await fetch('/dsh-tavern-gen/api/tools-enabled', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ enabled: next }),
          })
          const value = await response.json()
          if (!response.ok || !value.ok) throw new Error(value?.error || ('HTTP ' + response.status))
          const enabled = value.enabled !== false
          setCardEnabled(enabled)
          if (!enabled) setTab(current => current === 'card-worldbook' ? 'plan' : current)
          setCardToggleNote(enabled ? (globalThis.__dshTavernT?.("imageSettings.cc9a5309") ?? "已启用卡片生图") : (globalThis.__dshTavernT?.("imageSettings.0c7759f4") ?? "已关闭卡片生图"))
        } catch (error) {
          setCardToggleNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.959098ab", { p0: error?.message ?? error }) : ('没改成：' + (error?.message ?? error))))
        } finally { setCardToggleBusy(false) }
      }
      // 工作流：展开哪张 / 它的详情 / 导入面板 / ComfyUI 已装的 LoRA
      const [wfOpen, setWfOpen] = React.useState('')
      const [wfGraphFile, setWfGraphFile] = React.useState('')
      const [imageEditSource, setImageEditSource] = React.useState(null)
      const [wfDetail, setWfDetail] = React.useState(null)
      const [wfImportOpen, setWfImportOpen] = React.useState(false)
      const [wfPaste, setWfPaste] = React.useState('')
      const [wfImportPreview, setWfImportPreview] = React.useState(null)
      const [wfImportBusy, setWfImportBusy] = React.useState(false)
      const loraWrites = React.useRef(Promise.resolve())
      const [wfNote, setWfNote] = React.useState('')
      const [wfReading, setWfReading] = React.useState(false)
      const [loraList, setLoraList] = React.useState([])
      // 可选的 provider / model（从 DSH 的 llm 服务拉）
      const [llmProviders, setLlmProviders] = React.useState([])
      const [llmBackground, setLlmBackground] = React.useState(null)
      const [llmModels, setLlmModels] = React.useState({})     // provider → [{id,name,vision}]
      const [llmReasoning, setLlmReasoning] = React.useState({}) // provider/model → {efforts,defaultEffort}
      const [llmNote, setLlmNote] = React.useState('')
      const [comfyStatus, setComfyStatus] = React.useState(null)
      // API secrets stay in local input drafts; /state returns only hasApiKey/hasPassword flags.
      const [channelSecretDrafts, setChannelSecretDrafts] = React.useState({})
      // ComfyUI credentials follow the same rule: state exposes only presence flags.
      const [comfySecretDrafts, setComfySecretDrafts] = React.useState({ token: '', pass: '' })
      const [channelTestStatuses, setChannelTestStatuses] = React.useState({})
      const channelDraftRevisions = React.useRef({})
      const [wfTestNote, setWfTestNote] = React.useState('')
      const [wfTestJob, setWfTestJob] = React.useState('')
      const [wfNoop, setWfNoop] = React.useState(false)
      // 简单编辑：这张工作流的参数值（打开详情时读一次）
      const [wfValues, setWfValues] = React.useState(null)

      // 防重入：上一轮 /state 还没回来就不再发（慢网络下会堆请求）
      const refreshInFlight = React.useRef(false)
      function refresh() {
        if (refreshInFlight.current) return Promise.resolve()
        refreshInFlight.current = true
        const revision = libraryRevision.current
        return jsonFetch(BASE + '/state').then(next => receiveState(next, revision)).catch(e => {
          setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.a08a6467", { p0: e && e.message ? e.message : e }) : ('读不到状态：' + (e && e.message ? e.message : e))))
          reportHost('state-fail', { msg: String(e?.message ?? e), base: BASE })
        }).finally(() => { refreshInFlight.current = false })
      }
      React.useEffect(() => { refresh() }, [])
      const showModels = tab === 'plan' && Boolean(data)
      const plannerProvider = data?.config?.plannerProvider
      const plannerEffective = data?.config?.plannerEffective
      const plannerModel = data?.config?.plannerModel
      const backgroundFallback = !plannerProvider && !plannerEffective?.model
      const reasoningProvider = plannerProvider || plannerEffective?.provider || llmBackground?.provider
      const reasoningModel = plannerModel || plannerEffective?.model || (!plannerProvider ? llmBackground?.model : '')
      React.useEffect(() => { if (showModels) loadProviders(backgroundFallback) }, [showModels, backgroundFallback])
      React.useEffect(() => {
        if (showModels && plannerProvider && !llmModels[plannerProvider]) void loadModels(plannerProvider)
      }, [showModels, plannerProvider])
      React.useEffect(() => {
        if (showModels) void loadReasoning(reasoningProvider, reasoningModel)
      }, [showModels, reasoningProvider, reasoningModel])
      // 等 /state 到位再测 ComfyUI：那时才拿得到 comfyUrl，也避开首次渲染的 config TDZ
      React.useEffect(() => {
        if (tab === 'channels' && data?.config?.imageBackend === 'comfyui') loadComfyStatus()
      }, [tab, data?.config?.imageBackend])
      const channelTestsInFlight = React.useRef({})
      // Read lightweight progress on the homepage so newly started tasks also appear.
      React.useEffect(() => {
        if (tab !== 'plan') return
        let alive = true
        let inFlight = false
        const poll = async () => {
          if (inFlight || document.hidden || !dataRef.current) return
          inFlight = true
          try {
            const next = await jsonFetch(BASE + '/runtime', { cache: 'no-store' })
            if (!alive || !Array.isArray(next?.tasks)) return
            const previous = dataRef.current?.tasks || []
            if (previous.some(task => task.state === 'running') && !next.tasks.some(task => task.state === 'running')) await refresh()
            else if (JSON.stringify(next.tasks) !== JSON.stringify(previous)) {
              setData(current => ({ ...current, tasks: next.tasks }))
            }
          } catch (error) {
            if (alive && dataRef.current?.tasks?.some(task => task.state === 'running')) setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.472e05f2", { p0: error?.message ?? error }) : ('读取任务进度失败：' + (error?.message ?? error))))
          } finally { inFlight = false }
        }
        const timer = setInterval(poll, 3000)
        document.addEventListener('visibilitychange', poll)
        return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', poll) }
      }, [tab])

      React.useEffect(() => {
        const receive = event => {
          if (!event.detail) return
          setData(current => current ? { ...current, config: { ...current.config, ...event.detail } } : current)
        }
        window.addEventListener('dsh-tavern-image:config', receive)
        return () => window.removeEventListener('dsh-tavern-image:config', receive)
      }, [])

      function post(pathname, body, signal) {
        return jsonFetch(BASE + pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      }
      async function save(patch) {
        const operation = configSaveQueue.current.catch(() => {}).then(async () => {
          const next = typeof patch === 'function' ? patch(dataRef.current?.config || {}) : patch
          if (!next) return null
          setNote((globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…"))
          const revision = libraryRevision.current
          try {
            const r = await post('/config', { config: next })
            receiveState(r.state, revision)
            try { window.dispatchEvent(new CustomEvent('dsh-tavern-image:config', { detail: r.state?.config })) } catch {}
            setNote((globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"))
            return r
          } catch (e) {
            if (e?.code === 'REVISION_CONFLICT') {
              const fresh = await post('/state', {}).catch(() => null)
              if (fresh) receiveState(fresh)
            }
            setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: e && e.message ? e.message : e }) : ('保存失败：' + (e && e.message ? e.message : e))))
            return null
          }
        })
        configSaveQueue.current = operation.catch(() => {})
        return operation
      }

      if (!data) return h('div', { style: Object.assign({}, S.surface, { padding: '18px', fontSize: '13px' }) }, note || (globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…"))
      const config = data.config || {}
      const workflows = data.workflows || []

      // ---- 当前渠道 ----
      const imageBackend = String(config.imageBackend || 'comfyui')
      const providers = Array.isArray(data.imageProviders) ? data.imageProviders : []
      const imageChannels = Array.isArray(config.imageChannels) ? config.imageChannels : []
      const selectedChannel = imageChannels.find(channel => channel.id === config.activeImageChannel && channel.provider === imageBackend)
      const availableWorkflows = workflows.filter(item => !item.error && item.enabled !== false)
      const selectedWorkflow = availableWorkflows.find(item => item.id === config.defaultWorkflow) || availableWorkflows[0]
      const storyImageTarget = imageBackend === 'comfyui' && selectedWorkflow ? { kind: 'workflow', id: selectedWorkflow.id }
        : selectedChannel ? { kind: 'channel', id: selectedChannel.id } : null
      const imageTargetValue = target => target ? target.kind + '/' + target.id : ''

      function storyChannelRow() {
        const followsTemplate = config.promptSystem !== 'worldbook' && !config.storyImageTargetOverride
        const currentName = imageBackend === 'comfyui' ? selectedWorkflow?.label || selectedWorkflow?.id : selectedChannel?.name
        async function chooseStoryChannel(event) {
          const value = event.target.value
          if (value === 'manage') { setTab('channels'); return }
          const workflow = availableWorkflows.find(item => 'workflow/' + item.id === value)
          const channel = imageChannels.find(item => 'channel/' + item.id === value)
          if (!workflow && !channel && value !== 'template') return
          setStoryChannelBusy(true)
          try {
            if (workflow) await save({ imageBackend: 'comfyui', comfyMode: 'workflow', defaultWorkflow: workflow.id, lockWorkflow: true, storyImageTargetOverride: true })
            else if (channel) await save({ imageBackend: channel.provider, activeImageChannel: channel.id, storyImageTargetOverride: true })
            else await save({ storyImageTargetOverride: false })
          } finally { setStoryChannelBusy(false) }
        }
        return h('label', { className: 'dti-overview-row' },
          h('span', { className: 'dti-overview-label' }, (globalThis.__dshTavernT?.("common.e4325cd3") ?? "生图渠道")),
          h('select', { className: 'dti-control', 'aria-label': (globalThis.__dshTavernT?.("common.e4325cd3") ?? "生图渠道"), value: followsTemplate ? 'template' : imageTargetValue(storyImageTarget),
            disabled: storyChannelBusy, onChange: chooseStoryChannel },
          config.promptSystem !== 'worldbook' ? h('option', { value: 'template' }, (globalThis.__dshTavernT?.("common.5f33d813") ?? "跟随模板") + (currentName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.df853f20", { p0: currentName }) : ('（默认：' + currentName + '）')) : '')) : null,
          !storyImageTarget && !followsTemplate ? h('option', { value: '', disabled: true }, (globalThis.__dshTavernT?.("imageSettings.72631b0b") ?? "尚未配置渠道")) : null,
          availableWorkflows.length ? h('optgroup', { label: (globalThis.__dshTavernT?.("common.8bfd8da0") ?? "ComfyUI 工作流") }, availableWorkflows.map(item =>
            h('option', { key: item.id, value: imageTargetValue({ kind: 'workflow', id: item.id }) }, item.label || item.id))) : null,
          imageChannels.length ? h('optgroup', { label: (globalThis.__dshTavernT?.("imageSettings.a96035c1") ?? "已配置渠道") }, imageChannels.map(item =>
            h('option', { key: item.id, value: imageTargetValue({ kind: 'channel', id: item.id }) }, item.name || item.provider))) : null,
          h('option', { value: 'manage' }, (globalThis.__dshTavernT?.("imageSettings.f39a3cb9") ?? "管理渠道与工作流…"))))
      }

      // ---- 后台任务（正在跑什么、能不能取消）----
      function taskPanel(list) {
        if (!list.length) return h('p', { className: 'dti-setting-value' }, (globalThis.__dshTavernT?.("imageSettings.014767ba") ?? "暂无后台任务"))
        const latest = list[0]
        async function exportTaskLog(id) {
          try {
            const result = await jsonFetch(BASE + '/task-log?id=' + encodeURIComponent(id), { cache: 'no-store' })
            if (!result?.log) throw new Error(result?.error || (globalThis.__dshTavernT?.("imageSettings.dd75327d") ?? "无法读取任务日志"))
            const url = URL.createObjectURL(new Blob([JSON.stringify(result.log, null, 2)], { type: 'application/json' }))
            const link = document.createElement('a')
            link.href = url
            link.download = 'dsh-image-task-' + id + '.json'
            link.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
          } catch (error) { setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.97a3927c", { p0: error?.message ?? error }) : ('导出任务日志失败：' + (error?.message ?? error)))) }
        }
        const rows = list.slice(0, 6).map(t => {
          const seconds = Math.round(((t.finishedAt || Date.now()) - t.startedAt) / 1000)
          const status = { running: (globalThis.__dshTavernT?.("imageSettings.6f1972e4") ?? "进行中"), done: (globalThis.__dshTavernT?.("imageSettings.e99b48a2") ?? "已完成"), cancelled: (globalThis.__dshTavernT?.("common.a5ffdc95") ?? "已取消") }[t.state] || (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败")
          return h('li', { key: t.id },
            h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.4fe414ae", { p0: t.kind, p1: t.label, p2: status, p3: seconds, p4: t.error ? ' · ' + t.error : '' }) : (t.kind + '：' + t.label + ' · ' + status + ' · ' + seconds + ' 秒' + (t.error ? ' · ' + t.error : '')))),
            t.state === 'running' ? h('button', { type: 'button', style: buttonStyle, onClick: async () => { await post('/cancel', { id: t.id }); refresh() } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")) : null,
            t.id === latest.id ? h('button', { type: 'button', className: 'dti-task-log', title: (globalThis.__dshTavernT?.("imageSettings.673adbe7") ?? "导出任务日志"),
              'aria-label': (globalThis.__dshTavernT?.("imageSettings.673adbe7") ?? "导出任务日志"), onClick: () => void exportTaskLog(t.id) }, GALLERY_ICONS.download) : null)
        })
        return h('ul', { className: 'dti-task-list' }, rows)
      }

      // ---- 规划页 ----
      /** 生图后端（ComfyUI 地址与鉴权）—— 标签在上、控件全宽。 */
      function ComfyBackendCard() {
        const optStyle = {}
        const providerOptions = (providers.length ? providers : [
          ['novelai', 'NovelAI'], ['openai', (globalThis.__dshTavernT?.("imageSettings.83a19c76") ?? "OpenAI 兼容")], ['gemini', 'Gemini'], ['gemini-chat', 'Gemini Chat'],
          ['grok', 'Grok'], ['seedream', 'Seedream'], ['qwen', 'Qwen'], ['zhipu', (globalThis.__dshTavernT?.("imageSettings.56808cf9") ?? "智谱 GLM-Image"), 'https://open.bigmodel.cn/api/paas/v4', 'glm-image'],
          ['anima', 'Anima / latent.moe', 'https://latent.moe', 'anima'],
          ['custom', (globalThis.__dshTavernT?.("imageSettings.ed2da8c7") ?? "自定义 API")], ['sdwebui', 'Stable Diffusion WebUI'],
        ].map(([id, label, baseUrl, model]) => ({ id, label, baseUrl, model }))).filter(item => item.id !== 'atlascloud')
        const channelPresets = [
          { id: 'gemini-interactions', provider: 'gemini', label: 'Google Gemini · Interactions', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            model: 'gemini-3.1-flash-image', options: { googleApiMode: 'interactions' } },
          { id: 'siliconflow', provider: 'custom', label: (globalThis.__dshTavernT?.("imageSettings.1d3bf5a1") ?? "硅基流动 SiliconFlow"), baseUrl: 'https://api.siliconflow.cn/v1',
            model: 'Qwen/Qwen-Image', options: { apiProtocol: 'openai', editFormat: 'siliconflowJson', editModel: 'Qwen/Qwen-Image-Edit-2509' } },
          { id: 'modelscope', provider: 'custom', label: (globalThis.__dshTavernT?.("imageSettings.24480a2d") ?? "魔搭 ModelScope"), baseUrl: 'https://api-inference.modelscope.cn/v1',
            model: 'MiniMax/MiniMax-H3-Image', options: { apiProtocol: 'openai', editFormat: 'modelscopeAsync' } },
        ]
        const backend = imageBackend
        const channels = Array.isArray(config.imageChannels) ? config.imageChannels : []
        const channel = selectedChannel
        const channelDraft = channel ? (channelSecretDrafts[channel.id] || { apiKey: '', password: '' }) : { apiKey: '', password: '' }
        const localFields = channel ? (channelDraft.fields || channel) : {}
        const full = (extra) => Object.assign({}, S.input, { width: '100%', boxSizing: 'border-box' }, extra || {})
        const label = (text, hint) => h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '5px' } },
          text, hint ? h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', marginLeft: '6px' } }, hint) : null)
        const setCfg = (patch) => setData(current => Object.assign({}, current, { config: Object.assign({}, current?.config || {}, patch) }))
        const nextId = (provider) => provider + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7)
        const defaultChannel = type => {
          const preset = [...providerOptions, ...channelPresets].find(item => item.id === type) || {}
          const provider = preset.provider || type
          return { id: nextId(type), name: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.7e6c624c", { p0: preset.label || provider }) : ((preset.label || provider) + ' 渠道')), provider, baseUrl: preset.baseUrl || '', model: preset.model || '',
            authMode: 'bearer', username: '', options: preset.options || (provider === 'custom' ? { apiProtocol: 'openai' } : {}), hasApiKey: false, hasPassword: false }
        }
        const editChannel = patch => {
          if (!channel) return
          const next = Object.assign({}, localFields, patch)
          setChannelSecretDrafts(current => Object.assign({}, current, { [channel.id]: Object.assign({}, current[channel.id], { fields: next }) }))
          channelDraftRevisions.current[channel.id] = (channelDraftRevisions.current[channel.id] || 0) + 1
          setChannelTestStatuses(current => { const statuses = Object.assign({}, current); delete statuses[channel.id]; return statuses })
        }
        const markSecretEdited = id => {
          channelDraftRevisions.current[id] = (channelDraftRevisions.current[id] || 0) + 1
          setChannelTestStatuses(current => { const statuses = Object.assign({}, current); delete statuses[id]; return statuses })
        }
        const updateOption = (key, value) => editChannel({ options: Object.assign({}, localFields.options || {}, { [key]: value }) })
        const field = (fieldName, caption, placeholder, type = 'text') => h('div', { style: { marginBottom: '10px' } },
          label(caption), h('input', { 'aria-label': caption, type, value: String(localFields[fieldName] ?? ''), placeholder: placeholder || '', style: full(), onChange: e => editChannel({ [fieldName]: e.target.value }) }))
        const optionField = (key, caption, placeholder, type = 'text') => h('div', { style: { marginBottom: '10px' } },
          label(caption), h('input', { 'aria-label': caption, type, value: String((localFields.options || {})[key] ?? ''), placeholder: placeholder || '', style: full(), onChange: e => updateOption(key, type === 'number' ? Number(e.target.value) : e.target.value) }))
        // NovelAI 常用模型 / 采样器 / 噪点表（下拉候选；不在表里的旧值会作为「当前值」保留）
        const NAI_MODEL_OPTIONS = [
          ['nai-diffusion-5-full', 'V5 Full'],
          ['nai-diffusion-5-curated', 'V5 Curated'],
          ['nai-diffusion-4-5-full', (globalThis.__dshTavernT?.("imageSettings.5ca2f079") ?? "V4.5 Full（默认）")],
          ['nai-diffusion-4-5-curated', 'V4.5 Curated'],
          ['nai-diffusion-4-5-full-inpainting', (globalThis.__dshTavernT?.("imageSettings.3293aa80") ?? "V4.5 Full · 重绘")],
          ['nai-diffusion-4-5-curated-inpainting', (globalThis.__dshTavernT?.("imageSettings.1913a1a4") ?? "V4.5 Curated · 重绘")],
          ['nai-diffusion-4-full', 'V4 Full'],
          ['nai-diffusion-4-curated-preview', 'V4 Curated'],
          ['nai-diffusion-4-full-inpainting', (globalThis.__dshTavernT?.("imageSettings.a096fb27") ?? "V4 Full · 重绘")],
          ['nai-diffusion-4-curated-inpainting', (globalThis.__dshTavernT?.("imageSettings.2d6f05df") ?? "V4 Curated · 重绘")],
          ['nai-diffusion-3-full', 'V3 Full'],
          ['nai-diffusion-3-curated', 'V3 Curated'],
          ['nai-diffusion-3', 'V3 Anime'],
          ['nai-diffusion-3-inpainting', (globalThis.__dshTavernT?.("imageSettings.2d777272") ?? "V3 · 重绘")],
          ['nai-diffusion-furry-3', 'V3 Furry'],
          ['nai-diffusion-furry-3-inpainting', (globalThis.__dshTavernT?.("imageSettings.370c0486") ?? "V3 Furry · 重绘")],
        ]
        const NAI_SAMPLER_OPTIONS = [
          ['k_euler_ancestral', (globalThis.__dshTavernT?.("imageSettings.e4b96901") ?? "Euler Ancestral（常用）")],
          ['k_euler', 'Euler'],
          ['k_dpmpp_2m', 'DPM++ 2M'],
          ['k_dpmpp_2s_ancestral', 'DPM++ 2S Ancestral'],
          ['k_dpmpp_sde', 'DPM++ SDE'],
          ['k_dpmpp_2m_sde', 'DPM++ 2M SDE'],
          ['ddim_v3', 'DDIM'],
          ['k_lms', (globalThis.__dshTavernT?.("imageSettings.0fae6c7b") ?? "LMS（V3 及以前）")],
          ['k_heun', (globalThis.__dshTavernT?.("imageSettings.91056b38") ?? "Heun（V3 及以前）")],
          ['k_dpm_2', (globalThis.__dshTavernT?.("imageSettings.3c86c2bd") ?? "DPM2（V3 及以前）")],
          ['k_dpm_2_ancestral', (globalThis.__dshTavernT?.("imageSettings.a2bc7752") ?? "DPM2 Ancestral（V3 及以前）")],
        ]
        const NAI_NOISE_OPTIONS = [
          ['karras', (globalThis.__dshTavernT?.("imageSettings.11d3cf5b") ?? "Karras（常用）")],
          ['native', 'Native'],
          ['exponential', 'Exponential'],
          ['polyexponential', 'Polyexponential'],
        ]
        const storedOption = key => String((localFields.options || {})[key] ?? '')
        const selectOptionField = (key, caption, items, fallback, hint) => {
          const stored = storedOption(key)
          const current = stored || fallback
          const known = items.some(([value]) => value === current)
          const list = known ? items : [[current, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.8c6cd6ab", { p0: current }) : (current + '（当前值，不在列表里）'))], ...items]
          return h('div', { style: { marginBottom: '10px' } }, label(caption, hint),
            h('select', { 'aria-label': caption, value: current, style: full(), onChange: e => updateOption(key, e.target.value) },
              list.map(([value, text]) => h('option', { key: value, value, style: optStyle }, text))))
        }
        // 宽 / 高分开填（NovelAI）：两个都填才覆盖，留空回落到旧的 size 文本或规划给的分辨率
        const legacySize = (() => {
          const m = String((localFields.options || {}).size ?? '').match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i)
          return m ? { width: m[1], height: m[2] } : { width: '', height: '' }
        })()
        const sizeValue = (key, fallback) => {
          const raw = (localFields.options || {})[key]
          const text = raw === undefined || raw === null ? '' : String(raw).trim()
          return text && Number(text) > 0 ? text : String(fallback ?? '')
        }
        const setSizeValue = (key, value) => {
          const next = Object.assign({}, localFields.options || {})
          next.sizeWidth = sizeValue('sizeWidth', legacySize.width)
          next.sizeHeight = sizeValue('sizeHeight', legacySize.height)
          next[key] = String(value)
          editChannel({ options: next })
        }
        const sizeField = (key, caption, placeholder, fallback) => h('div', { style: { marginBottom: '10px' } }, label(caption),
          h('input', { 'aria-label': caption, type: 'number', min: '64', max: '8192', step: '64', value: sizeValue(key, fallback), placeholder, style: full(), onChange: e => setSizeValue(key, e.target.value) }))
        const modelSuggestions = channel ? [...new Set([
          providers.find(item => item.id === backend)?.model,
          ...(channelTestStatuses[channel.id]?.models || []),
        ].filter(Boolean).map(String))] : []
        const modelInput = channel ? h('div', { style: { marginBottom: '10px' } },
          label((globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型")), h('input', { 'aria-label': (globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"), list: 'image-models-' + channel.id, type: 'text', value: String(localFields.model ?? ''), placeholder: (globalThis.__dshTavernT?.("imageSettings.10eca4c5") ?? "选择建议模型或填写自定义模型 ID"), style: full(), onChange: e => editChannel({ model: e.target.value }) }),
          modelSuggestions.length ? h('datalist', { id: 'image-models-' + channel.id }, modelSuggestions.map(model => h('option', { key: model, value: model }))) : null) : null
        // NovelAI：模型用下拉选，不在候选表里的自定义 ID 仍可手填
        const naiModelField = channel ? (() => {
          const current = String(localFields.model ?? '')
          const known = NAI_MODEL_OPTIONS.some(([value]) => value === current)
          return h('div', { style: { marginBottom: '10px' } },
            label((globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型")),
            h('select', { 'aria-label': (globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"), value: known ? current : '__custom__', style: full(), onChange: e => editChannel({ model: e.target.value === '__custom__' ? '' : e.target.value }) },
              NAI_MODEL_OPTIONS.map(([value, text]) => h('option', { key: value, value, style: optStyle }, text)),
              h('option', { key: '__custom__', value: '__custom__', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.59204bbd") ?? "自定义 / 未列出的模型 ID…"))),
            known ? null : h('input', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.4964546d") ?? "自定义模型 ID"), type: 'text', value: current, placeholder: (globalThis.__dshTavernT?.("imageSettings.da35aacb") ?? "填 NovelAI 模型 ID，例如 nai-diffusion-4-5-full；留空 = 用默认 V4.5 Full"), style: Object.assign({}, full(), { marginTop: '6px' }), onChange: e => editChannel({ model: e.target.value }) }))
        })() : null
        const apiProtocol = String((localFields.options || {}).apiProtocol || 'openai').toLowerCase()
        const protocolBackend = backend === 'custom' ? (apiProtocol === 'nai' ? 'novelai' : apiProtocol) : backend
        const naiChat = protocolBackend === 'novelai' && storedOption('protocol') === 'chat'
        const generatePathPlaceholder = ({ novelai: naiChat ? '/v1/chat/completions' : '/ai/generate-image', openai: '/images/generations',
          gemini: storedOption('googleApiMode') === 'interactions' ? '/interactions' : '', 'gemini-chat': '/chat/completions',
          grok: '/images/generations', zhipu: '/images/generations', seedream: '/images/generations',
          qwen: '/services/aigc/multimodal-generation/generation', atlascloud: '/model/generateImage', sdwebui: '/sdapi/v1/txt2img',
          anima: '/api/generate' })[protocolBackend]
        const authMode = String(config.comfyAuthMode ?? 'none')
        const saveComfy = async () => {
          const patch = {
            comfyUrl: config.comfyUrl || '', comfyAuthMode: authMode,
            comfyAuthUser: config.comfyAuthUser || '',
          }
          if (comfySecretDrafts.token) patch.comfyAuthToken = comfySecretDrafts.token
          if (comfySecretDrafts.pass) patch.comfyAuthPass = comfySecretDrafts.pass
          const saved = await save(patch)
          if (saved) setComfySecretDrafts({ token: '', pass: '' })
          return saved
        }
        const channelOptions = items => items.map(item => h('option', { key: item.id, value: 'channel/' + item.id }, item.name || item.provider))
        const local = channels.filter(item => item.provider === 'sdwebui')
        const online = channels.filter(item => item.provider !== 'sdwebui' && item.provider !== 'comfyui')
        const chooseChannel = event => {
          if (event.target.value === 'comfy') { save({ imageBackend: 'comfyui' }); return }
          const selected = channels.find(item => 'channel/' + item.id === event.target.value)
          if (selected) save({ imageBackend: selected.provider, activeImageChannel: selected.id })
        }
        const addChannel = async event => {
          event.preventDefault()
          const type = new FormData(event.currentTarget).get('provider')
          if (!type) return
          const details = event.currentTarget.closest('details')
          const created = defaultChannel(type)
          if (await save(current => ({
            imageChannels: [...(current.imageChannels || []), created], imageBackend: created.provider, activeImageChannel: created.id,
          }))) details.open = false
        }
        const removeChannel = async () => {
          if (!confirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.c817b050", { p0: channel.name }) : ('删除渠道「' + channel.name + '」？该渠道的密钥也会删除。')))) return
          const saved = await save(current => {
            const remaining = (current.imageChannels || []).filter(item => item.id !== channel.id)
            if (current.activeImageChannel !== channel.id) return { imageChannels: remaining }
            const fallback = remaining.find(item => item.provider === backend)
            return { imageChannels: remaining, imageBackend: fallback ? backend : 'comfyui', activeImageChannel: fallback?.id || '' }
          })
          if (saved) setChannelSecretDrafts(current => {
            const drafts = { ...current }
            delete drafts[channel.id]
            return drafts
          })
        }
        return h('div', null,
          h('div', { className: 'dti-channel-picker' },
            h('select', { 'aria-label': (globalThis.__dshTavernT?.("common.e4325cd3") ?? "生图渠道"), value: backend === 'comfyui' ? 'comfy' : channel ? 'channel/' + channel.id : '', style: full(), onChange: chooseChannel },
              backend !== 'comfyui' && !channel ? h('option', { value: '', disabled: true }, (globalThis.__dshTavernT?.("imageSettings.c9e5770c") ?? "请选择渠道")) : null,
              h('optgroup', { label: (globalThis.__dshTavernT?.("imageSettings.a5854885") ?? "本地部署") }, h('option', { value: 'comfy' }, 'ComfyUI'), channelOptions(local)),
              online.length ? h('optgroup', { label: (globalThis.__dshTavernT?.("imageSettings.72a08231") ?? "在线服务") }, channelOptions(online)) : null),
            h('details', { className: 'dti-channel-actions' },
              h('summary', { style: PROMPT_DISCLOSURE }, (globalThis.__dshTavernT?.("imageSettings.1a577e2e") ?? "管理渠道")),
              h('form', { className: 'dti-channel-add', onSubmit: addChannel },
                h('select', { name: 'provider', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.c985042d") ?? "新增渠道的服务商"), defaultValue: '', required: true, style: full() },
                  h('option', { value: '', disabled: true }, (globalThis.__dshTavernT?.("imageSettings.19348e6b") ?? "选择服务商…")),
                  [...providerOptions, ...channelPresets].filter(item => item.id !== 'comfyui').map(item => h('option', { key: item.id, value: item.id }, globalThis.__dshTavernI18n?.translateText?.(item.label) ?? item.label))),
                h('button', { type: 'submit', style: buttonStyle }, (globalThis.__dshTavernT?.("imageSettings.d4733cdf") ?? "新增渠道"))),
              channel ? h('button', { type: 'button', style: { ...buttonStyle, color: 'var(--dsw-alias-state-error-primary)' }, onClick: removeChannel }, (globalThis.__dshTavernT?.("imageSettings.fefef702") ?? "删除当前渠道")) : null)),
          backend === 'comfyui' ? h('div', null,
            h('div', { style: { marginBottom: '12px' } },
              label((globalThis.__dshTavernT?.("imageSettings.6a4f2228") ?? "API 根地址")),
              h('input', { type: 'text', value: config.comfyUrl || '', placeholder: 'http://127.0.0.1:8188', style: full(), onChange: e => setCfg({ comfyUrl: e.target.value }) }),
            ),
            h('div', { style: { marginBottom: '12px' } },
              label((globalThis.__dshTavernT?.("imageSettings.5901daa1") ?? "服务鉴权")),
              h('select', { value: authMode, style: full(), onChange: e => { const v = e.target.value; setCfg({ comfyAuthMode: v }); save({ comfyAuthMode: v }) } },
                h('option', { value: 'none', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.767ce132") ?? "无需鉴权")), h('option', { value: 'bearer', style: optStyle }, 'Bearer Token'), h('option', { value: 'basic', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.e33d8dbe") ?? "Basic（用户名 / 密码）"))),
            ),
            authMode === 'bearer' ? h('div', { style: { marginBottom: '12px' } },
              label('Token', config.comfyHasAuthToken ? (globalThis.__dshTavernT?.("imageSettings.eea66d19") ?? "已保存；留空保留原 Token") : ''),
              h('input', { type: 'password', value: comfySecretDrafts.token, placeholder: config.comfyHasAuthToken ? (globalThis.__dshTavernT?.("imageSettings.8a317555") ?? "已保存，输入新 Token 可替换") : (globalThis.__dshTavernT?.("imageSettings.0008da00") ?? "粘贴 Token"), style: full(), onChange: e => setComfySecretDrafts(current => Object.assign({}, current, { token: e.target.value })) }),
              config.comfyHasAuthToken ? h('button', { type: 'button', style: buttonStyle, onClick: async () => {
                const saved = await save({ clearComfyAuthToken: true })
                if (saved) setComfySecretDrafts(current => Object.assign({}, current, { token: '' }))
              } }, (globalThis.__dshTavernT?.("imageSettings.edb14e5a") ?? "清除已保存 Token")) : null) : null,
            authMode === 'basic' ? h('div', { style: { marginBottom: '12px' } },
              label((globalThis.__dshTavernT?.("imageSettings.a1aaf352") ?? "用户名")), h('input', { type: 'text', value: config.comfyAuthUser || '', style: Object.assign(full(), { marginBottom: '8px' }), onChange: e => setCfg({ comfyAuthUser: e.target.value }) }),
              label((globalThis.__dshTavernT?.("cardPassword.c839a8ff") ?? "密码"), config.comfyHasAuthPass ? (globalThis.__dshTavernT?.("imageSettings.8ac51341") ?? "已保存；留空保留原密码") : ''),
              h('input', { type: 'password', value: comfySecretDrafts.pass, placeholder: config.comfyHasAuthPass ? (globalThis.__dshTavernT?.("imageSettings.001d55e0") ?? "已保存，输入新密码可替换") : (globalThis.__dshTavernT?.("imageSettings.c757176e") ?? "输入密码"), style: full(), onChange: e => setComfySecretDrafts(current => Object.assign({}, current, { pass: e.target.value })) }),
              config.comfyHasAuthPass ? h('button', { type: 'button', style: buttonStyle, onClick: async () => {
                const saved = await save({ clearComfyAuthPass: true })
                if (saved) setComfySecretDrafts(current => Object.assign({}, current, { pass: '' }))
              } }, (globalThis.__dshTavernT?.("imageSettings.ac7cc7c5") ?? "清除已保存密码")) : null) : null,
            h('button', { style: Object.assign({}, buttonStyle, { fontWeight: 600 }), onClick: async () => {
              const saved = await saveComfy()
              if (!saved) return
              setComfyStatus({ checking: true })
              const r = await post('/comfy-test', { url: saved.state?.config?.comfyUrl || config.comfyUrl || '' }).catch(e => ({ ok: false, error: String(e?.message ?? e) }))
              setComfyStatus(r)
            } }, comfyStatus?.checking ? (globalThis.__dshTavernT?.("imageSettings.49562bf1") ?? "测试中…") : (globalThis.__dshTavernT?.("imageSettings.a4b1b111") ?? "测试连接与鉴权")),
            comfyStatus && !comfyStatus.checking ? h('span', { role: 'status', className: 'dti-status-chip dti-connection-status',
              'data-tone': comfyStatus.ok ? 'success' : 'error' }, comfyStatus.ok ? (globalThis.__dshTavernT?.("imageSettings.eb066358") ?? "连接成功") : (globalThis.__dshTavernT?.("common.f2f3e980") ?? "未连接"),
              comfyStatus.ok ? null : h('span', { title: String(comfyStatus.error || '') }, ' · ComfyUI')) : null,
          ) : channel ? h('div', null,
            field('name', (globalThis.__dshTavernT?.("imageSettings.99e9ec8d") ?? "渠道名称"), (globalThis.__dshTavernT?.("imageSettings.28dbca82") ?? "例如：个人 API / 公司中转")),
            field('baseUrl', (globalThis.__dshTavernT?.("imageSettings.6a4f2228") ?? "API 根地址"), 'https://api.example.com/v1'),
            backend === 'custom' ? selectOptionField('apiProtocol', (globalThis.__dshTavernT?.("imageSettings.d54ca768") ?? "API 协议"), [['openai', (globalThis.__dshTavernT?.("imageSettings.2c938697") ?? "OpenAI 图片 API")], ['atlascloud', 'AtlasCloud'], ['gemini', 'Gemini'], ['gemini-chat', 'Gemini Chat'], ['sdwebui', 'Stable Diffusion WebUI'], ['seedream', 'Seedream'], ['grok', 'Grok'], ['qwen', 'Qwen'], ['zhipu', (globalThis.__dshTavernT?.("imageSettings.56808cf9") ?? "智谱 GLM-Image")], ['anima', (globalThis.__dshTavernT?.("imageSettings.c4e26dd3") ?? "Anima（latent.moe，走本机 curl）")], ['novelai', 'NovelAI（NAI）']], 'openai') : null,
            protocolBackend === 'novelai' ? selectOptionField('protocol', (globalThis.__dshTavernT?.("imageSettings.29a27962") ?? "接口格式"), [['native', (globalThis.__dshTavernT?.("imageSettings.c465e9cc") ?? "官方格式（NovelAI 官方或同协议中转）")], ['chat', (globalThis.__dshTavernT?.("imageSettings.6a10bdb8") ?? "对话格式（chat/completions 中转站）")]], 'native') : null,
            protocolBackend === 'gemini' ? selectOptionField('googleApiMode', (globalThis.__dshTavernT?.("imageSettings.d8ae5d2c") ?? "Gemini 接口"), [
              ['generateContent', 'generateContent'], ['interactions', 'Interactions'],
            ], 'generateContent') : null,
            protocolBackend === 'novelai' ? naiModelField : modelInput,
            h('div', { style: { marginBottom: '10px' } }, label((globalThis.__dshTavernT?.("imageSettings.6ab2e222") ?? "鉴权方式")), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.6ab2e222") ?? "鉴权方式"), value: localFields.authMode || 'bearer', style: full(), onChange: e => editChannel({ authMode: e.target.value }) },
              h('option', { value: 'bearer', style: optStyle }, 'Bearer API Key'), h('option', { value: 'none', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.767ce132") ?? "无需鉴权")), h('option', { value: 'basic', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.22c3698e") ?? "Basic 用户名 / 密码")))),
            localFields.authMode === 'basic' ? h('div', null,
              field('username', (globalThis.__dshTavernT?.("imageSettings.a1aaf352") ?? "用户名"), (globalThis.__dshTavernT?.("imageSettings.a1aaf352") ?? "用户名")),
              h('div', { style: { marginBottom: '10px' } }, label((globalThis.__dshTavernT?.("cardPassword.c839a8ff") ?? "密码"), channel.hasPassword ? (globalThis.__dshTavernT?.("imageSettings.8ac51341") ?? "已保存；留空保留原密码") : ''),
                h('input', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.dc7d0af3") ?? "渠道密码"), type: 'password', value: channelDraft.password || '', placeholder: channel.hasPassword ? (globalThis.__dshTavernT?.("imageSettings.1c6a9b82") ?? "已保存，留空可保留") : (globalThis.__dshTavernT?.("imageSettings.c757176e") ?? "输入密码"), style: full(), onChange: e => { setChannelSecretDrafts(current => Object.assign({}, current, { [channel.id]: Object.assign({}, current[channel.id], { password: e.target.value, clearPassword: false }) })); markSecretEdited(channel.id) } }),
                channel.hasPassword ? h('button', { style: buttonStyle, onClick: () => { setChannelSecretDrafts(current => Object.assign({}, current, { [channel.id]: Object.assign({}, current[channel.id], { clearPassword: true, password: '' }) })); markSecretEdited(channel.id) } }, (globalThis.__dshTavernT?.("imageSettings.ac7cc7c5") ?? "清除已保存密码")) : null)) : null,
            localFields.authMode !== 'none' && localFields.authMode !== 'basic' ? h('div', { style: { marginBottom: '10px' } },
              label('API Key', channel.hasApiKey ? (globalThis.__dshTavernT?.("imageSettings.8a8be46f") ?? "已保存；留空保留原 Key") : ''),
              h('input', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.751113a8") ?? "渠道 API Key"), type: 'password', value: channelDraft.apiKey || '', placeholder: channel.hasApiKey ? (globalThis.__dshTavernT?.("imageSettings.1c6a9b82") ?? "已保存，留空可保留") : (globalThis.__dshTavernT?.("imageSettings.dd347cd5") ?? "粘贴 API Key"), style: full(), onChange: e => { setChannelSecretDrafts(current => Object.assign({}, current, { [channel.id]: Object.assign({}, current[channel.id], { apiKey: e.target.value, clearApiKey: false }) })); markSecretEdited(channel.id) } }),
              channel.hasApiKey ? h('button', { style: buttonStyle, onClick: () => { setChannelSecretDrafts(current => Object.assign({}, current, { [channel.id]: Object.assign({}, current[channel.id], { clearApiKey: true, apiKey: '' }) })); markSecretEdited(channel.id) } }, (globalThis.__dshTavernT?.("imageSettings.54910107") ?? "清除已保存 Key")) : null) : null,
            h('details', { key: channel.id, className: 'dti-channel-parameters' },
              h('summary', { style: PROMPT_DISCLOSURE }, (globalThis.__dshTavernT?.("imageSettings.f5d508f2") ?? "出图参数")),
              protocolBackend === 'sdwebui' ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: '8px' } },
              optionField('steps', (globalThis.__dshTavernT?.("common.bc0d9c65") ?? "步数"), '20', 'number'), optionField('cfg', 'CFG', '7', 'number'), optionField('sampler', (globalThis.__dshTavernT?.("common.b63f887e") ?? "采样器"), 'Euler a')) : null,
            protocolBackend === 'anima' ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '10px 12px' } },
              selectOptionField('resolution', (globalThis.__dshTavernT?.("imageSettings.8368b47a") ?? "画幅"), [['auto', (globalThis.__dshTavernT?.("imageSettings.a94bc7c8") ?? "自动（跟随画面比例）")], ['portrait', (globalThis.__dshTavernT?.("imageSettings.a3d953e8") ?? "竖图 920×1536")], ['square', (globalThis.__dshTavernT?.("imageSettings.461dde26") ?? "方图 1024×1024")], ['landscape', (globalThis.__dshTavernT?.("imageSettings.a1082c9c") ?? "横图 1536×920")]], 'auto'),
              optionField('steps', (globalThis.__dshTavernT?.("imageSettings.b2a5da98") ?? "步数（1–12）"), '8', 'number'),
              selectOptionField('sampler', (globalThis.__dshTavernT?.("common.b63f887e") ?? "采样器"), [['euler', (globalThis.__dshTavernT?.("imageSettings.1258939e") ?? "euler（默认）")], ['res_multistep', 'res_multistep'], ['er_sde', 'er_sde']], 'euler'),
              selectOptionField('scheduler', (globalThis.__dshTavernT?.("imageSettings.3497233e") ?? "调度器"), [['sgm_uniform', (globalThis.__dshTavernT?.("imageSettings.c4fe2cf6") ?? "sgm_uniform（默认）")], ['beta', 'beta'], ['beta57', 'beta57'], ['linear_quadratic', 'linear_quadratic']], 'sgm_uniform'),
              optionField('pollTimeoutMs', (globalThis.__dshTavernT?.("imageSettings.80a555ec") ?? "排队上限（毫秒）"), '240000', 'number'),
              optionField('pollIntervalMs', (globalThis.__dshTavernT?.("imageSettings.788b98fa") ?? "轮询间隔（毫秒）"), '4000', 'number')) : null,
            protocolBackend === 'anima' ? h('div', { style: { marginBottom: '10px' } },
              label((globalThis.__dshTavernT?.("imageSettings.f5a27e5e") ?? "默认负面提示词（可空）")),
              h('input', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.e63bb224") ?? "anima 默认负面提示词"), type: 'text', value: storedOption('negative'),
                placeholder: (globalThis.__dshTavernT?.("imageSettings.2bb400d3") ?? "只在请求没有负面词时使用；插件规则的负面优先"), style: full(), onChange: e => updateOption('negative', e.target.value) })) : null,
            protocolBackend === 'novelai' ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '10px 12px' } },
              selectOptionField('sampler', (globalThis.__dshTavernT?.("common.b63f887e") ?? "采样器"), NAI_SAMPLER_OPTIONS, 'k_euler_ancestral'),
              selectOptionField('noiseSchedule', (globalThis.__dshTavernT?.("imageSettings.80dd02a4") ?? "噪点表（Noise Schedule）"), NAI_NOISE_OPTIONS, 'karras')) : null,
            protocolBackend === 'novelai' ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(128px,1fr))', gap: '10px 12px' } },
              naiChat ? null : optionField('steps', (globalThis.__dshTavernT?.("common.bc0d9c65") ?? "步数"), '28', 'number'),
              optionField('cfg', 'CFG', '5', 'number'),
              h('div', { style: { marginBottom: '10px' } }, label('CFG Rescale'), h('input', { 'aria-label': 'CFG Rescale', type: 'number', step: '0.01', min: '0', max: '1', value: String((localFields.options || {}).cfgRescale ?? 0), placeholder: (globalThis.__dshTavernT?.("imageSettings.c0266a75") ?? "0 ~ 1，0 = 关"), style: full(), onChange: e => updateOption('cfgRescale', Number(e.target.value)) })),
              naiChat ? null : h('div', { style: { marginBottom: '10px' } }, label('Uncond Scale'), h('input', { 'aria-label': 'Uncond Scale', type: 'number', step: '0.1', min: '0', value: String((localFields.options || {}).uncondScale ?? 0), placeholder: (globalThis.__dshTavernT?.("imageSettings.3a549ea9") ?? "0 = 不改动"), style: full(), onChange: e => updateOption('uncondScale', Number(e.target.value)) })),
              naiChat ? null : h('div', { style: { marginBottom: '10px' } }, label('Skip CFG Sigma'), h('input', { 'aria-label': 'Skip CFG Above Sigma', type: 'number', step: '0.1', min: '0', value: String((localFields.options || {}).skipCfgAboveSigma ?? 0), placeholder: (globalThis.__dshTavernT?.("imageSettings.0768fe59") ?? "0 = 不改动，常用 19"), style: full(), onChange: e => updateOption('skipCfgAboveSigma', Number(e.target.value)) }))) : null,
            protocolBackend === 'novelai' && !naiChat ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '10px 12px' } },
              h('div', { style: { marginBottom: '10px' } }, label((globalThis.__dshTavernT?.("imageSettings.7e33916a") ?? "官方负面预设（ucPreset）")),
                h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.20b01337") ?? "官方负面预设"), value: String((localFields.options || {}).ucPreset ?? 3), style: full(), onChange: e => updateOption('ucPreset', Number(e.target.value)) },
                  h('option', { value: '0', style: optStyle }, (globalThis.__dshTavernT?.("common.3c5ad244") ?? "0 · 强（Heavy）")),
                  h('option', { value: '1', style: optStyle }, (globalThis.__dshTavernT?.("common.cad7216d") ?? "1 · 弱（Light）")),
                  h('option', { value: '2', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.21c0fb92") ?? "2 · Furry 侧重")),
                  h('option', { value: '3', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.0f3a900e") ?? "3 · Human 侧重（默认）")),
                  h('option', { value: '4', style: optStyle }, (globalThis.__dshTavernT?.("common.be33f360") ?? "4 · 不指定")))),
              h('div', { style: { marginBottom: '10px' } }, label((globalThis.__dshTavernT?.("imageSettings.86ca8e9e") ?? "官方质量词（qualityToggle）")),
                h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.aa6fe837") ?? "官方质量词"), value: String((localFields.options || {}).qualityToggle ?? true), style: full(), onChange: e => updateOption('qualityToggle', e.target.value === 'true') },
                  h('option', { value: 'true', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.cffacb71") ?? "开（默认）")),
                  h('option', { value: 'false', style: optStyle }, (globalThis.__dshTavernT?.("common.a3332f1c") ?? "关")))),
              h('div', { style: { marginBottom: '10px' } }, label((globalThis.__dshTavernT?.("common.c27bb63d") ?? "多样性（variety_boost）")),
                h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.162bc35c") ?? "多样性"), value: String((localFields.options || {}).varietyBoost ?? false), style: full(), onChange: e => updateOption('varietyBoost', e.target.value === 'omit' ? 'omit' : e.target.value === 'true') },
                  h('option', { value: 'false', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.f66b779a") ?? "关（默认）")),
                  h('option', { value: 'true', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.20c15de6") ?? "开（Variety Boost）")),
                  // 有些第三方站点把 variety_boost 当未知字段直接 422，选这个就整条不发
                  h('option', { value: 'omit', style: optStyle }, (globalThis.__dshTavernT?.("imageSettings.5f5ccbd7") ?? "不传（站点不认这条参数）"))))) : null,
            protocolBackend === 'openai' ? selectOptionField('quality', (globalThis.__dshTavernT?.("imageSettings.878081d9") ?? "画质"), [
              ['', (globalThis.__dshTavernT?.("imageSettings.493dfc56") ?? "服务端默认（不传）")], ['auto', (globalThis.__dshTavernT?.("imageSettings.99fd539e") ?? "自动（auto）")], ['low', (globalThis.__dshTavernT?.("imageSettings.b9ee259b") ?? "低")], ['medium', (globalThis.__dshTavernT?.("imageSettings.0869071c") ?? "中")], ['high', (globalThis.__dshTavernT?.("imageSettings.b096b3f5") ?? "高")],
              ['xhigh', (globalThis.__dshTavernT?.("imageSettings.e6b5a438") ?? "超高（xhigh）")], ['max', (globalThis.__dshTavernT?.("imageSettings.21495b8f") ?? "最高（max）")],
            ], '', (globalThis.__dshTavernT?.("imageSettings.232cf8b6") ?? "画质档位取决于模型和中转服务，尤其是 xhigh 和 max。")) : null,
            protocolBackend === 'openai' ? selectOptionField('moderation', (globalThis.__dshTavernT?.("imageSettings.1f9c7649") ?? "内容审核级别"), [
              ['', (globalThis.__dshTavernT?.("imageSettings.493dfc56") ?? "服务端默认（不传）")], ['auto', (globalThis.__dshTavernT?.("imageSettings.99fd539e") ?? "自动（auto）")], ['low', (globalThis.__dshTavernT?.("imageSettings.d5f41197") ?? "较宽松（low）")],
            ], '', (globalThis.__dshTavernT?.("imageSettings.0a0b478a") ?? "实际支持情况取决于模型和中转服务。")) : null,
            protocolBackend === 'novelai' ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '10px 12px' } },
              sizeField('sizeWidth', (globalThis.__dshTavernT?.("imageSettings.c1cc1c8d") ?? "宽（像素）"), (globalThis.__dshTavernT?.("imageSettings.d1356f1f") ?? "如 832"), legacySize.width),
              sizeField('sizeHeight', (globalThis.__dshTavernT?.("imageSettings.7291ad26") ?? "高（像素）"), (globalThis.__dshTavernT?.("imageSettings.d208204f") ?? "如 1216"), legacySize.height),
              (sizeValue('sizeWidth', legacySize.width) && sizeValue('sizeHeight', legacySize.height)) ? null
                : h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '10px', alignSelf: 'end', paddingBottom: '8px' } }, (globalThis.__dshTavernT?.("imageSettings.1390d192") ?? "宽高都填才覆盖；留空跟随规划给的分辨率"))) : null,
            protocolBackend === 'atlascloud' ? h('div', null,
              selectOptionField('sizeMode', (globalThis.__dshTavernT?.("imageSettings.d8049656") ?? "尺寸参数格式"), [['size', (globalThis.__dshTavernT?.("imageSettings.5378d9f0") ?? "size（宽×高，Flux / Seedream）")], ['aspect_ratio', (globalThis.__dshTavernT?.("imageSettings.babeaf0f") ?? "aspect_ratio（比例，Nano Banana）")], ['none', (globalThis.__dshTavernT?.("imageSettings.cec9a933") ?? "不发送尺寸参数（使用模型默认值）")]], 'size'),
              !storedOption('sizeMode') || storedOption('sizeMode') === 'size' ? optionField('size', (globalThis.__dshTavernT?.("imageSettings.539a49ac") ?? "尺寸覆盖（可选）"), (globalThis.__dshTavernT?.("imageSettings.24082df5") ?? "例如：1024x1536；留空跟随规划")) : null,
              storedOption('sizeMode') === 'aspect_ratio' ? optionField('aspectRatio', (globalThis.__dshTavernT?.("imageSettings.d07a9ae9") ?? "画面比例覆盖（可选）"), (globalThis.__dshTavernT?.("imageSettings.773885ca") ?? "例如：2:3；留空跟随规划")) : null) : null,
            protocolBackend === 'openai' ? h(React.Fragment, null,
              optionField('editModel', (globalThis.__dshTavernT?.("imageSettings.85b62f60") ?? "图生图模型"), (globalThis.__dshTavernT?.("imageSettings.59ea33c6") ?? "留空沿用生图模型")),
              selectOptionField('editFormat', (globalThis.__dshTavernT?.("imageSettings.b8cd0d99") ?? "图生图接口格式"), [
                ['auto', (globalThis.__dshTavernT?.("imageSettings.34f7dc93") ?? "自动识别")], ['multipart', (globalThis.__dshTavernT?.("imageSettings.10a3a6a2") ?? "文件表单（OpenAI 默认）")], ['jsonImageUrlArray', (globalThis.__dshTavernT?.("imageSettings.50f92a0b") ?? "JSON 图片数组")],
                ['formReferenceImages', (globalThis.__dshTavernT?.("imageSettings.8e57391b") ?? "表单 reference_images")], ['siliconflowJson', (globalThis.__dshTavernT?.("imageSettings.e56bb5e3") ?? "硅基流动")], ['modelscopeAsync', (globalThis.__dshTavernT?.("imageSettings.d6c0ea4b") ?? "魔搭异步任务")],
              ], 'auto'),
              storedOption('editFormat') === 'jsonImageUrlArray' ? selectOptionField('editSizeMode', (globalThis.__dshTavernT?.("imageSettings.84820303") ?? "图生图尺寸"), [
                ['auto', (globalThis.__dshTavernT?.("imageSettings.e950f890") ?? "由平台决定")], ['selected', (globalThis.__dshTavernT?.("imageSettings.873cf6ff") ?? "使用当前选择")],
              ], 'auto') : null,
              !['siliconflowJson', 'modelscopeAsync'].includes(storedOption('editFormat'))
                ? optionField('editPath', (globalThis.__dshTavernT?.("imageSettings.8a04aa46") ?? "编辑接口路径（高级）"), '/images/edits') : null) : null,
            ['openai', 'sdwebui', 'qwen', 'zhipu'].includes(protocolBackend) ? optionField('size', (globalThis.__dshTavernT?.("imageSettings.539a49ac") ?? "尺寸覆盖（可选）"), (globalThis.__dshTavernT?.("imageSettings.e0ea84d2") ?? "例如：1024x1536")) : null,
            protocolBackend === 'seedream' ? optionField('size', (globalThis.__dshTavernT?.("imageSettings.9f296700") ?? "输出尺寸（可选）"), (globalThis.__dshTavernT?.("imageSettings.32b37c1a") ?? "1K、1.5K、2K 或 2048x2048")) : null,
            protocolBackend === 'gemini' ? optionField('imageSize', (globalThis.__dshTavernT?.("imageSettings.00fa9d32") ?? "输出分辨率（可选）"), (globalThis.__dshTavernT?.("imageSettings.62c15a74") ?? "1K、2K 或 4K")) : null,
            ['gemini', 'novelai', 'sdwebui', 'qwen', 'zhipu'].includes(protocolBackend) ? optionField('aspectRatio', (globalThis.__dshTavernT?.("imageSettings.d07a9ae9") ?? "画面比例覆盖（可选）"), (globalThis.__dshTavernT?.("imageSettings.21124127") ?? "例如：2:3")) : null,
            generatePathPlaceholder ? optionField('generatePath', (globalThis.__dshTavernT?.("imageSettings.9adeba8d") ?? "生成接口路径（高级）"), generatePathPlaceholder) : null),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '12px' } },
              h('button', { style: Object.assign({}, buttonStyle, { fontWeight: 600 }), disabled: Boolean(channelTestsInFlight.current[channel.id]), onClick: async () => {
                if (channelTestsInFlight.current[channel.id]) return
                channelTestsInFlight.current[channel.id] = true
                const editRevision = channelDraftRevisions.current[channel.id] || 0
                const secrets = channelSecretDrafts[channel.id] || {}
                const payload = Object.assign({}, localFields, { id: channel.id, provider: backend,
                  ...(secrets.apiKey ? { apiKey: secrets.apiKey } : {}), ...(secrets.password ? { password: secrets.password } : {}),
                  ...(secrets.clearApiKey ? { clearApiKey: true } : {}), ...(secrets.clearPassword ? { clearPassword: true } : {}),
                })
                const nextChannels = channels.map(item => item.id === channel.id ? payload : item)
                if (!nextChannels.some(item => item.id === channel.id)) nextChannels.push(payload)
                try {
                  const saved = await save({ imageBackend: backend, activeImageChannel: channel.id, imageChannels: nextChannels })
                  if (!saved) return
                  setChannelSecretDrafts(current => {
                    const latest = current[channel.id] || {}
                    const cleaned = Object.assign({}, latest)
                    if (latest.apiKey === secrets.apiKey) { cleaned.apiKey = ''; delete cleaned.clearApiKey }
                    if (latest.password === secrets.password) { cleaned.password = ''; delete cleaned.clearPassword }
                    return Object.assign({}, current, { [channel.id]: cleaned })
                  })
                  setChannelTestStatuses(current => Object.assign({}, current, { [channel.id]: { checking: true } }))
                  const result = await post('/image-channel-test', { id: channel.id }).catch(error => ({ ok: false, status: 0, message: String(error?.message ?? error) }))
                  if ((channelDraftRevisions.current[channel.id] || 0) === editRevision) setChannelTestStatuses(current => Object.assign({}, current, { [channel.id]: result }))
                  else setChannelTestStatuses(current => { const statuses = Object.assign({}, current); delete statuses[channel.id]; return statuses })
                } finally { delete channelTestsInFlight.current[channel.id] }
              } }, channelTestStatuses[channel.id]?.checking ? (globalThis.__dshTavernT?.("imageSettings.49562bf1") ?? "测试中…") : (globalThis.__dshTavernT?.("imageSettings.b4a9a5f1") ?? "保存并测试连接")),
              h('span', { role: 'status', 'aria-live': 'polite', style: { fontSize: '12px', color: channelTestStatuses[channel.id]?.status === 'reachable' && channelTestStatuses[channel.id]?.ok ? 'var(--dsw-alias-state-success-primary)' : channelTestStatuses[channel.id]?.status === 'configured' ? 'var(--dsw-alias-label-tertiary)' : channelTestStatuses[channel.id] ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-tertiary)' } },
                channelTestStatuses[channel.id]?.checking ? (globalThis.__dshTavernT?.("imageSettings.a7d6581f") ?? "正在探测渠道…") : channelTestStatuses[channel.id]?.status === 'reachable' && channelTestStatuses[channel.id]?.ok ? ((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.698649cf", { p0: channelTestStatuses[channel.id].message ? '：' + channelTestStatuses[channel.id].message : '' }) : ('连接可用' + (channelTestStatuses[channel.id].message ? '：' + channelTestStatuses[channel.id].message : '')))) : channelTestStatuses[channel.id]?.status === 'configured' ? ((globalThis.__dshTavernT?.("imageSettings.9cc43474") ?? "已配置，尚未验证：") + (channelTestStatuses[channel.id].message || (globalThis.__dshTavernT?.("imageSettings.03335fbe") ?? "此服务没有可安全探测的接口。"))) : channelTestStatuses[channel.id] ? ((globalThis.__dshTavernT?.("imageSettings.c8069da9") ?? "无法连接：") + (channelTestStatuses[channel.id].message || channelTestStatuses[channel.id].error || (globalThis.__dshTavernT?.("imageSettings.04adb290") ?? "检查地址与鉴权"))) : (channel.hasApiKey || channel.hasPassword ? (globalThis.__dshTavernT?.("imageSettings.4dddb066") ?? "已配置，尚未验证") : (globalThis.__dshTavernT?.("imageSettings.91672a83") ?? "填写地址和鉴权后保存并测试"))),
            ),
          ) : h('div', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px' } }, (globalThis.__dshTavernT?.("imageSettings.d55c1b43") ?? "此提供商还没有渠道。")),
        )
      }


      function imageDisplayCard() {
        const layout = config.imageDisplayLayout === 'agent' ? 'agent' : 'manual'
        const position = layout === 'agent' ? 'inline' : config.imageDisplayPosition || 'inline'
        async function editInStory(event) {
          const button = event.currentTarget
          if (!hasInlineLayoutPicture()) { setDisplayAction((globalThis.__dshTavernT?.("imageSettings.809f7f68") ?? "当前正文还没有可以调整的配图。")); return }
          setDisplayAction('')
          if (position !== 'inline') {
            const result = await save({ imageDisplayPosition: 'inline' })
            if (!result) { setDisplayAction((globalThis.__dshTavernT?.("imageSettings.2329e211") ?? "切换正文显示失败，请重试。")); return }
          }
          startInlineLayoutEdit(button)
        }
        function displaySwitch(label, key, checked) {
          return h('label', { className: 'dti-switch-row' }, label,
            h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', checked,
              onChange: event => save({ [key]: event.target.checked }) }))
        }
        return h('div', { className: 'dti-setting-body' },
            h('div', { style: S.row },
              layout === 'manual' ? promptField((globalThis.__dshTavernT?.("imageSettings.76803dd7") ?? "显示位置"), h('select', { style: S.input, 'aria-label': (globalThis.__dshTavernT?.("imageSettings.fdf4adad") ?? "生图显示位置"), value: position,
                onChange: event => save({ imageDisplayPosition: event.target.value }) },
                IMAGE_POSITIONS.map(([key, label]) => h('option', { key, value: key }, label)))) : null,
              promptField((globalThis.__dshTavernT?.("imageSettings.840c8a5b") ?? "正文布局"), h('select', { style: S.input, 'aria-label': (globalThis.__dshTavernT?.("imageSettings.22b2a6fb") ?? "正文图片布局"), value: layout,
                onChange: event => save({ imageDisplayLayout: event.target.value }) },
                h('option', { value: 'manual' }, (globalThis.__dshTavernT?.("imageSettings.f8a4b345") ?? "手动布局")), h('option', { value: 'agent' }, (globalThis.__dshTavernT?.("imageSettings.9dc079e1") ?? "由 Agent 决定")))),
              position !== 'inline' ? promptField((globalThis.__dshTavernT?.("common.34095b0b") ?? "切换图片"), h('select', { style: S.input, 'aria-label': (globalThis.__dshTavernT?.("imageSettings.1d859697") ?? "正文跟图方式"), value: config.imageDisplayFollow || 'scroll',
                  onChange: event => save({ imageDisplayFollow: event.target.value }) },
                  IMAGE_FOLLOW_MODES.map(([key, label]) => h('option', { key, value: key }, label)))) : null),
            h('div', { style: S.row },
              position === 'inline' ? displaySwitch((globalThis.__dshTavernT?.("imageSettings.046912f0") ?? "显示图注"), 'imageDisplayCaption', config.imageDisplayCaption === true) : null,
              position === 'inline' ? displaySwitch((globalThis.__dshTavernT?.("imageSettings.aa30776c") ?? "显示图下操作"), 'imageDisplayActions', config.imageDisplayActions !== false) : null,
              layout === 'manual' && position === 'inline' ? displaySwitch((globalThis.__dshTavernT?.("imageSettings.000304c0") ?? "文字环绕图片"), 'imageDisplayWrap', config.imageDisplayWrap === true) : null,
              layout === 'manual' ? h('button', { type: 'button', className: 'dti-secondary', onClick: editInStory }, (globalThis.__dshTavernT?.("imageSettings.bf84ad8c") ?? "在正文调整")) : null),
            layout === 'agent' ? h('details', { className: 'dti-setting-section' },
              settingSummary((globalThis.__dshTavernT?.("imageSettings.1b57f710") ?? "Agent 布局提示词"), config.imageDisplayAgentNotes ? (globalThis.__dshTavernT?.("imageSettings.2258c2ed") ?? "已补充") : (globalThis.__dshTavernT?.("common.09ceea76") ?? "内置")),
              h('div', { className: 'dti-setting-body' },
                promptField((globalThis.__dshTavernT?.("imageSettings.f3b5f964") ?? "附加版式偏好"), h('textarea', { key: config.imageDisplayAgentNotes || '', rows: 3, maxLength: 2000, style: S.input,
                  placeholder: (globalThis.__dshTavernT?.("imageSettings.ce2ae1fd") ?? "例如：章节转折用宽插图，角色特写多用侧排。"),
                  defaultValue: config.imageDisplayAgentNotes || '', onBlur: event => {
                    const notes = event.target.value.trim()
                    if (notes !== (config.imageDisplayAgentNotes || '')) save({ imageDisplayAgentNotes: notes })
                  } })))) : null,
            displayAction ? h('span', { role: 'status', style: STRUCTURE_MUTED }, displayAction) : null)
      }

      function generationModeCard() {
        const mode = ['reference', 'auto'].includes(config.generationMode) ? config.generationMode : 'text'
        const activeChannel = (Array.isArray(config.imageChannels) ? config.imageChannels : []).find(channel => channel.id === config.activeImageChannel)
        const activeDraft = activeChannel ? channelSecretDrafts[activeChannel.id]?.fields : null
        const effectiveChannel = activeChannel ? Object.assign({}, activeChannel, activeDraft || {}, { options: activeDraft?.options || activeChannel.options || {} }) : null
        const available = uiSupportsImageReferences(effectiveChannel || (imageBackend === 'comfyui' ? { provider: 'comfyui' } : { provider: imageBackend }), data)
        return h('div', null,
          promptField((globalThis.__dshTavernT?.("imageSettings.d76bc52a") ?? "默认生图模式"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.d76bc52a") ?? "默认生图模式"), value: mode, style: S.input, onChange: event => save({ generationMode: event.target.value }) },
            h('option', { value: 'text' }, (globalThis.__dshTavernT?.("common.0b835958") ?? "文生图")),
            h('option', { value: 'auto' }, (globalThis.__dshTavernT?.("imageSettings.6173bcb0") ?? "自动（有参考图就用）")),
            h('option', { value: 'reference', disabled: !available }, (globalThis.__dshTavernT?.("common.444eba92") ?? "参考图生图")))),
          !available ? h('div', { role: mode === 'reference' ? 'alert' : 'status', style: { fontSize: '12px', color: mode === 'reference' ? 'var(--dsw-alias-state-warning-primary)' : 'var(--dsw-alias-label-tertiary)' } },
            mode === 'reference' ? (globalThis.__dshTavernT?.("imageSettings.0fd5516b") ?? "当前渠道不支持参考图输入；请明确切换到支持参考图的渠道或改为文生图，不会自动降级。")
              : mode === 'auto' ? (globalThis.__dshTavernT?.("imageSettings.f8c9adef") ?? "当前渠道不支持参考图输入；自动模式下每张都按文生图提交。") : (globalThis.__dshTavernT?.("imageSettings.169e4ae5") ?? "当前渠道不支持参考图输入；可在支持参考图的渠道中启用此模式。")) : null)
      }

      function strategyField() {
        const choices = drawStrategyOptions
        return h('label', { className: 'dti-overview-row' },
          h('span', { className: 'dti-overview-label' }, (globalThis.__dshTavernT?.("imageSettings.b89bcfae") ?? "提示词生成方案")), h('select', {
          className: 'dti-control dti-strategy-select', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.b89bcfae") ?? "提示词生成方案"),
          value: config.plannerStrategy || 'state', onChange: async event => {
            const plannerStrategy = event.target.value
            const result = await save({ plannerStrategy })
            if (result && result.state?.config?.plannerStrategy !== plannerStrategy) setNote((globalThis.__dshTavernT?.("imageSettings.fc155efd") ?? "方案未保存，请重启 DSH 后再试"))
          },
        }, ...choices.map(choice => h('option', { key: choice.id, value: choice.id }, globalThis.__dshTavernI18n?.translateText?.(choice.label) ?? choice.label))))
      }

      function generationSettings() {
        return h('details', { className: 'dti-setting-section' },
          settingSummary((globalThis.__dshTavernT?.("imageSettings.2baf02a0") ?? "生成设置")),
          h('div', { className: 'dti-setting-body' },
            config.promptSystem === 'workbench' ? h(GenerationTemplateSettings, { config, save,
              onEdit: id => { selectEditingTemplate(id); setTab('style') } }) : null,
            h('div', { className: 'dti-generation-fields' },
              generationModeCard(),
              h('div', null, h('div', { className: 'dti-field-label' }, (globalThis.__dshTavernT?.("imageSettings.e8ca981a") ?? "人物块")), (globalThis.__dshTavernT?.("common.4afad877") ?? "自动"))),
          ))
      }

      function globalImageSettings() {
        const resolution = config.imageStoryResolution || ''
        const presets = [
          ['', (globalThis.__dshTavernT?.("imagePromptStyle.4e573da2") ?? "跟随渠道")],
          ['1216x832', (globalThis.__dshTavernT?.("imageSettings.425e7960") ?? "横图")],
          ['832x1216', (globalThis.__dshTavernT?.("imageSettings.f11e3404") ?? "竖图")],
          ['1024x1024', (globalThis.__dshTavernT?.("imageSettings.86c093b7") ?? "方图")],
        ]
        function commitResolution(value) {
          setResolutionError(false)
          save(current => (current.imageStoryResolution || '') !== value ? { imageStoryResolution: value } : null)
        }
        return h('div', { className: 'dti-setting-body' },
          h('div', { role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.063acde9") ?? "快速切换画幅"), style: S.row },
            presets.map(([value, label]) => h('button', { key: value, type: 'button', style: S.tab(value === resolution),
              'aria-pressed': value === resolution, onClick: () => {
                if (resolutionInput.current) resolutionInput.current.value = value
                commitResolution(value)
              } }, label))),
          h('div', { style: { maxWidth: '16em', marginTop: 8 } },
            promptField((globalThis.__dshTavernT?.("imageSettings.adbacb67") ?? "自定义分辨率"), h('input', { key: resolution, ref: resolutionInput, type: 'text', style: S.input, maxLength: 18,
              placeholder: (globalThis.__dshTavernT?.("imageSettings.5db9ec91") ?? "例如 1024×768"), defaultValue: resolution, 'aria-invalid': resolutionError,
              'aria-describedby': resolutionError ? resolutionErrorId : undefined,
              onKeyDown: event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) event.currentTarget.blur() },
              onBlur: event => {
                const input = event.currentTarget
                const raw = input.value.trim()
                const value = normalizeStoryResolution(raw)
                if (raw && !value) { setResolutionError(true); return }
                input.value = value
                commitResolution(value)
              } })),
            resolutionError ? h('small', { id: resolutionErrorId, role: 'status', className: 'dti-advanced-hint' },
              (globalThis.__dshTavernT?.("imageSettings.658c1cf3") ?? "分辨率请填写宽 × 高，每边 64–8192 px。")) : null),
          h('small', { className: 'dti-advanced-hint' }, (globalThis.__dshTavernT?.("imageSettings.56b8373c") ?? "覆盖各渠道的默认画幅。只接受预设尺寸或比例的渠道会使用最接近的规格。")),
          h('label', { className: 'dti-switch-row' },
            h('span', null, (globalThis.__dshTavernT?.("imageSettings.0f0e3a96") ?? "生成并使用负面提示词"), h('small', { className: 'dti-advanced-hint' }, (globalThis.__dshTavernT?.("imageSettings.de259910") ?? "关闭后，规划、人物库、服装和模板中的负面词不会发送给模型。"))),
            h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', checked: config.negativePromptEnabled !== false,
              onChange: event => save({ negativePromptEnabled: event.target.checked }) })))
      }

      function advancedRuntimeSettings() {
        const concurrency = config.imageConcurrency ?? DEFAULT_IMAGE_CONCURRENCY
        const temperature = config.plannerTemperature ?? 1
        const performance = h('details', { className: 'dti-setting-section' },
          settingSummary((globalThis.__dshTavernT?.("imageSettings.b17136b0") ?? "出图并发"), (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.48c3cdfb", { p0: concurrency }) : (concurrency + ' 路'))),
          h('div', { className: 'dti-setting-body' },
            h('div', { className: 'dti-advanced-field-grid' },
              promptField((globalThis.__dshTavernT?.("imageSettings.0f067211") ?? "同时生成"), h(AdvancedNumberField, { label: (globalThis.__dshTavernT?.("imageSettings.0f067211") ?? "同时生成"), value: concurrency, min: 1, max: MAX_IMAGE_CONCURRENCY, step: 1,
                onCommit: value => save({ imageConcurrency: normalizeImageConcurrency(value) }) }))),
            h('small', { className: 'dti-advanced-hint' }, (globalThis.__dshTavernT?.("imageSettings.45950cb1") ?? "适用于渠道出图队列。ComfyUI 使用自己的队列。"))))
        const behavior = h('details', { className: 'dti-setting-section' },
          settingSummary((globalThis.__dshTavernT?.("imageSettings.403a28ed") ?? "正文联动")),
          h('div', { className: 'dti-setting-body' },
            Number(config.tavernApi?.apiVersion) >= 2 ? h('label', { className: 'dti-switch-row' },
              h('span', null, (globalThis.__dshTavernT?.("imageSettings.e1345530") ?? "根据正文自动更新人物状态"), h('small', null, (globalThis.__dshTavernT?.("imageSettings.e24ec2ce") ?? "关闭后仍可在人物库手动编辑"))),
              h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', checked: config.characterAutoUpdate === true,
                onChange: event => save({ characterAutoUpdate: event.target.checked }) })) : null,
            h('label', { className: 'dti-switch-row' },
              h('span', null, (globalThis.__dshTavernT?.("imageSettings.5cda72c1") ?? "正文插图定位容错"), h('small', null, (globalThis.__dshTavernT?.("imageSettings.aae8307d") ?? "定位句只差一字且能唯一匹配时，使用正文中的对应句"))),
              h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', checked: config.closestMountTolerance === true,
                onChange: event => save({ closestMountTolerance: event.target.checked }) }))))
        const prompt = h('details', { className: 'dti-setting-section' },
          settingSummary((globalThis.__dshTavernT?.("imageSettings.a47b8525") ?? "提示词采样与注入")),
          h('div', { className: 'dti-setting-body' },
            h('div', { className: 'dti-advanced-field-grid' },
              promptField((globalThis.__dshTavernT?.("imageSettings.184f3279") ?? "配图模型温度"), h(AdvancedNumberField, { label: (globalThis.__dshTavernT?.("imageSettings.184f3279") ?? "配图模型温度"), value: temperature, min: 0, max: 2, step: 'any',
                onCommit: value => save({ plannerTemperature: value }) })),
              promptField((globalThis.__dshTavernT?.("imageSettings.4973e752") ?? "权重处理"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.4973e752") ?? "权重处理"), value: config.weightMode || 'auto', style: S.input,
                onChange: event => save({ weightMode: event.target.value }) },
                h('option', { value: 'auto' }, (globalThis.__dshTavernT?.("imageSettings.dea226f8") ?? "跟随后端")), h('option', { value: 'keep' }, (globalThis.__dshTavernT?.("imageSettings.917953ac") ?? "保留原权重")), h('option', { value: 'strip' }, (globalThis.__dshTavernT?.("imageSettings.0e726a2b") ?? "移除权重")))),
              promptField((globalThis.__dshTavernT?.("imageSettings.8ba451b0") ?? "人物注入权重"), h(AdvancedNumberField, { label: (globalThis.__dshTavernT?.("imageSettings.8ba451b0") ?? "人物注入权重"), value: config.injectWeight ?? 1.1, min: 0, step: 'any',
                onCommit: value => save({ injectWeight: value }) }))),
            h('label', { className: 'dti-switch-row' },
              h('span', null, (globalThis.__dshTavernT?.("imageSettings.8e15769b") ?? "保留中文提示词"), h('small', null, (globalThis.__dshTavernT?.("imageSettings.c90051be") ?? "适用于支持中文的生图模型"))),
              h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', checked: config.allowChinesePrompt === true,
                onChange: event => save({ allowChinesePrompt: event.target.checked }) }))))
        const comfy = h('details', { className: 'dti-setting-section' },
          settingSummary((globalThis.__dshTavernT?.("imageSettings.28c96419") ?? "ComfyUI 参数覆盖")),
          h('div', { className: 'dti-setting-body' },
            promptField((globalThis.__dshTavernT?.("imageSettings.ea9acbba") ?? "负面词来源"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.ea9acbba") ?? "负面词来源"), value: config.negativeMode || 'plugin', style: S.input,
              onChange: event => save({ negativeMode: event.target.value }) },
              h('option', { value: 'plugin' }, (globalThis.__dshTavernT?.("imageSettings.986d6133") ?? "插件负面词")), h('option', { value: 'workflow' }, (globalThis.__dshTavernT?.("imageSettings.d91e7d3e") ?? "工作流负面词")), h('option', { value: 'merge' }, (globalThis.__dshTavernT?.("imageSettings.63f61ca1") ?? "合并两者")))),
            h('label', { className: 'dti-switch-row' },
              h('span', null, (globalThis.__dshTavernT?.("imageSettings.8c68065a") ?? "允许生成参数覆盖步数与 CFG"), h('small', null, (globalThis.__dshTavernT?.("imageSettings.46ad81a6") ?? "应用到工作流里已绑定的对应参数"))),
              h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch', checked: config.overrideSteps === true,
                onChange: event => save({ overrideSteps: event.target.checked }) }))))
        return h('div', { className: 'dti-advanced-runtime' }, performance, behavior, prompt, comfy)
      }

      // ---- 人物库（人物设计）----
      function peopleTab(focus) {
        const characters = (data.definitions && data.definitions.characters) || []
        // Pictures Tavern's asset library lends linked people (their 设定图 live in its packs, never in these records).
        const lent = data.figurePictures || {}
        const picked = characters.filter(character => peoplePicked[character.id])
        const search = peopleSearch.trim().toLocaleLowerCase()
        // —— 按卡归类 ——
        const bareCard = value => String(value || '').replace(/^.*[\\/]/, '').replace(/\.json$/i, '')
        const titles = new Map()
        for (const item of importCards) {
          const key = bareCard(item.path)
          if (!titles.has(key)) titles.set(key, item.label)
        }
        const cardTitle = path => {
          const key = bareCard(path)
          const label = titles.get(key)
          return label && label !== key ? label : /^[a-f0-9]{12,}$/i.test(key) ? (globalThis.__dshTavernT?.("common.1e0561cb") ?? "未命名卡片") : label || key
        }
        const boundTo = (person, path) => (person.cards || []).some(entry => bareCard(entry) === bareCard(path))
        const cardFilter = peopleCardFilter || (currentCardPath ? currentCardPath : 'all')
        const onFilter = person => cardFilter === 'all' ? true
          : cardFilter === '__unbound' ? !(person.cards || []).length
          : (!(person.cards || []).length || boundTo(person, cardFilter))
        const sectionOf = person => {
          const cards = person.cards || []
          if (!cards.length) return (globalThis.__dshTavernT?.("imageSettings.7e863847") ?? "未绑定（所有卡通用）")
          if (cardFilter !== 'all' && cardFilter !== '__unbound') return (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.9be670bd", { p0: cardTitle(cardFilter) }) : ('「' + cardTitle(cardFilter) + '」的人物'))
          return cards.length === 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.9be670bd", { p0: cardTitle(cards[0]) }) : ('「' + cardTitle(cards[0]) + '」的人物')) : (globalThis.__dshTavernT?.("imageSettings.8d0aa288") ?? "多张卡共用")
        }
        // 「绑定到当前卡」用的目标：筛选选中的卡，其次正在玩的卡
        const bindTarget = cardFilter !== 'all' && cardFilter !== '__unbound' ? cardFilter : currentCardPath
        const sections = new Map()
        const sectionCounts = new Map()
        const rank = name => name.startsWith('未绑定') ? 2 : name === '多张卡共用' ? 1 : 0
        const filteredCharacters = characters.filter(character => {
          if (!onFilter(character) || search && ![character.name, character.match, character.group].some(value => String(value || '').toLocaleLowerCase().includes(search))) return false
          const name = sectionOf(character)
          sections.set(character, name)
          sectionCounts.set(name, (sectionCounts.get(name) || 0) + 1)
          return true
        }).sort((a, b) => {
            const sa = sections.get(a), sb = sections.get(b)
            if (sa !== sb) {
              return (rank(sa) - rank(sb)) || sa.localeCompare(sb, 'zh-CN')
            }
            const ga = String(a.group || '').trim()
            const gb = String(b.group || '').trim()
            if (ga !== gb) {
              if (!ga) return 1
              if (!gb) return -1
              return ga.localeCompare(gb, 'zh-CN')
            }
            return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN')
          })
        const activeCharacter = filteredCharacters.find(character => character.id === peopleActiveId) || null
        const activeIndex = activeCharacter ? characters.findIndex(character => character.id === activeCharacter.id) : -1
        const batchFields = [
          ['feature', (globalThis.__dshTavernT?.("assetPackFigureUi.db7fcf6e") ?? "性格气质")], ['face', (globalThis.__dshTavernT?.("assetPackFigureUi.4faac7e8") ?? "五官外貌")], ['faceBack', (globalThis.__dshTavernT?.("assetPackFigureUi.461a4d26") ?? "五官外貌背面")],
          ['bodySFW', (globalThis.__dshTavernT?.("assetPackFigureUi.2f17c4f6") ?? "上半身SFW")], ['bodySFWBack', (globalThis.__dshTavernT?.("assetPackFigureUi.c48170ba") ?? "上半身SFW背面")], ['lowerSFW', (globalThis.__dshTavernT?.("assetPackFigureUi.57455f15") ?? "下半身SFW")], ['lowerSFWBack', (globalThis.__dshTavernT?.("assetPackFigureUi.2de5747e") ?? "下半身SFW背面")],
          ['bodyNSFW', (globalThis.__dshTavernT?.("assetPackFigureUi.b0939139") ?? "上半身NSFW")], ['bodyNSFWBack', (globalThis.__dshTavernT?.("assetPackFigureUi.7595f0a7") ?? "上半身NSFW背面")], ['lowerNSFW', (globalThis.__dshTavernT?.("assetPackFigureUi.9c6e24b1") ?? "下半身NSFW")], ['lowerNSFWBack', (globalThis.__dshTavernT?.("assetPackFigureUi.b5f02591") ?? "下半身NSFW背面")],
          ['negative', (globalThis.__dshTavernT?.("assetPackFigureUi.1814334f") ?? "负面")], ['match', (globalThis.__dshTavernT?.("imageSettings.106cad1b") ?? "英文触发名")], ['group', (globalThis.__dshTavernT?.("cardOrganization.97d8a6c0") ?? "分组")], ['continuity', (globalThis.__dshTavernT?.("imageSettings.c07ac3c5") ?? "状态与变化")], ['note', (globalThis.__dshTavernT?.("common.e0361480") ?? "备注")], ['enabled', (globalThis.__dshTavernT?.("imageSettings.5691b379") ?? "启用状态")], ['cards', (globalThis.__dshTavernT?.("imageSettings.2771c330") ?? "绑定卡片")],
        ]

        function applyBatch() {
          const selected = new Set(picked.map(character => character.id))
          if (!selected.size) { setPeopleBatchNote((globalThis.__dshTavernT?.("imageSettings.8620e8b7") ?? "请先选择角色")); return }
          if (peopleBatchMode === 'append' && peopleBatchField !== 'enabled' && !peopleBatchValue.trim() && (peopleBatchField !== 'cards' || !peopleBatchCards.length)) {
            setPeopleBatchNote((globalThis.__dshTavernT?.("imageSettings.52b3af96") ?? "先填写要追加的内容")); return
          }
          setCharacters(current => current.map(character => {
            if (!selected.has(character.id)) return character
            if (peopleBatchField === 'enabled') return Object.assign({}, character, { enabled: peopleBatchValue !== 'false' })
            if (peopleBatchField === 'cards') return Object.assign({}, character, { cards: peopleBatchMode === 'append' ? [...new Set([...(character.cards || []), ...peopleBatchCards])] : peopleBatchCards.slice() })
            const topLevel = ['match', 'group', 'continuity', 'note'].includes(peopleBatchField)
            const previous = String((topLevel ? character[peopleBatchField] : character.traits?.[peopleBatchField]) || '')
            const value = peopleBatchMode === 'append' && previous.trim()
              ? previous + (['continuity', 'note'].includes(peopleBatchField) ? '\n' : ', ') + peopleBatchValue.trim()
              : peopleBatchValue
            return topLevel
              ? Object.assign({}, character, { [peopleBatchField]: value })
              : Object.assign({}, character, { traits: Object.assign({}, character.traits, { [peopleBatchField]: value }) })
          }))
          setPeopleBatchNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.a50f2681", { p0: selected.size }) : ('已修改 ' + selected.size + ' 位角色，请点「保存人物库」')))
        }

        function batchPanel() {
          if (!peopleBatchOpen) return null
          return h('section', { className: 'dti-people-subsection dti-roster-batch-panel', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.11f6156c") ?? "批量编辑") },
            h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '6px' } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.3db1a295", { p0: picked.length }) : ('选择要批量修改的角色（列表按上方搜索筛选；已选 ' + picked.length + ' 位，包含隐藏角色）'))),
            h('div', { style: S.row },
              h('button', { style: buttonStyle, disabled: !filteredCharacters.length, onClick: () => setPeoplePicked(current => Object.assign({}, current, Object.fromEntries(filteredCharacters.map(character => [character.id, true])))) }, (globalThis.__dshTavernT?.("imageSettings.c1b8d9ac") ?? "全选当前筛选")),
              h('button', { style: buttonStyle, onClick: () => setPeoplePicked({}) }, (globalThis.__dshTavernT?.("imageSettings.1955f6f3") ?? "清除选择")),
            ),
            h('div', { style: { maxHeight: '150px', overflowY: 'auto', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginBottom: '10px' } },
              filteredCharacters.length ? h(ProgressiveMasonry, { key: JSON.stringify([cardFilter, search]), items: filteredCharacters,
                render: visible => visible.map(character => h('label', { key: character.id, style: { display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' } },
                h('input', { type: 'checkbox', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.16c6ee4d") ?? "批量选择角色 ") + (character.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")), checked: Boolean(peoplePicked[character.id]), onChange: event => { const checked = event.target.checked; setPeoplePicked(current => Object.assign({}, current, { [character.id]: checked })) } }),
                character.name || (globalThis.__dshTavernT?.("imageSettings.1df61736") ?? "（未命名角色）"),
              )) }) : h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, (globalThis.__dshTavernT?.("imageSettings.a49f66fb") ?? "没有匹配的角色"))),
            h('div', { style: S.row },
              h('span', { style: S.label }, (globalThis.__dshTavernT?.("imageSettings.11f6156c") ?? "批量编辑")),
              h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.434601f6") ?? "批量编辑字段"), value: peopleBatchField, style: S.input, onChange: async event => {
                const field = event.target.value
                setPeopleBatchField(field)
                setPeopleBatchValue(field === 'enabled' ? 'true' : '')
                setPeopleBatchNote('')
                if (field === 'cards') {
                  try { const r = await jsonFetch(BASE + '/cards'); setCardList(r?.cards || []) } catch { setPeopleBatchNote((globalThis.__dshTavernT?.("imageSettings.319e7fd4") ?? "读取卡片失败，请重新选择「绑定卡片」")) }
                }
              } }, batchFields.map(([key, label]) => h('option', { key, value: key }, label))),
              peopleBatchField === 'enabled' ? null : h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.a6ff629a") ?? "批量编辑方式"), value: peopleBatchMode, style: S.input, onChange: event => setPeopleBatchMode(event.target.value) },
                h('option', { value: 'replace' }, (globalThis.__dshTavernT?.("imageSettings.a2605629") ?? "覆盖")), h('option', { value: 'append' }, (globalThis.__dshTavernT?.("imageSettings.aec344de") ?? "追加"))),
              h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.b563adb3", { p0: picked.length }) : ('只修改选中的 ' + picked.length + ' 位角色'))),
            ),
            peopleBatchField === 'enabled'
              ? h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.ba68d28a") ?? "批量启用状态"), value: peopleBatchValue === 'false' ? 'false' : 'true', style: S.input, onChange: event => setPeopleBatchValue(event.target.value) }, h('option', { value: 'true' }, (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")), h('option', { value: 'false' }, (globalThis.__dshTavernT?.("worldbookLibrary.be70be5a") ?? "禁用")))
              : peopleBatchField === 'cards'
                ? h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', maxHeight: '180px', overflowY: 'auto' } },
                  cardList.length ? cardList.map(card => h('label', { key: card.path, style: { fontSize: '12px' } },
                    h('input', { type: 'checkbox', checked: peopleBatchCards.includes(card.path), onChange: event => { const checked = event.target.checked; setPeopleBatchCards(current => checked ? [...new Set([...current, card.path])] : current.filter(path => path !== card.path)) } }), ' ' + card.name))
                    : h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, (globalThis.__dshTavernT?.("imageSettings.05084c75") ?? "暂无卡片可选")),
                )
                : h('textarea', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.486ff171") ?? "批量编辑内容"), value: peopleBatchValue, placeholder: (globalThis.__dshTavernT?.("imageSettings.1383a416") ?? "填写要应用到所选角色的内容"), rows: 3, style: Object.assign({}, S.input, { width: '100%', boxSizing: 'border-box', fontFamily: 'inherit' }), onChange: event => setPeopleBatchValue(event.target.value) }),
            h('div', { style: S.row },
              h('button', { style: buttonStyle, disabled: !picked.length, onClick: applyBatch }, (globalThis.__dshTavernT?.("imageSettings.991b9fa4") ?? "应用到所选角色")),
              h('button', { style: Object.assign({}, buttonStyle, { borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 65%, transparent)', color: 'var(--dsw-alias-state-error-primary)' }), disabled: !picked.length, onClick: deletePicked }, (globalThis.__dshTavernT?.("imageSettings.5d071a7a") ?? "删除所选")),
              h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, peopleBatchField === 'cards' && peopleBatchMode === 'replace' && !peopleBatchCards.length ? (globalThis.__dshTavernT?.("imageSettings.a33c405f") ?? "未选卡片时清除绑定，所有卡片都能使用") : peopleBatchMode === 'replace' && peopleBatchField !== 'enabled' ? (globalThis.__dshTavernT?.("imageSettings.be53ee2d") ?? "覆盖会替换原内容；文本留空会清空该字段") : (globalThis.__dshTavernT?.("imageSettings.27482585") ?? "应用后点保存即可写入人物库")),
            ),
            peopleBatchNote ? h('div', { role: 'status', style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, peopleBatchNote) : null,
          )
        }

        function blankCharacter() {
          const traits = {}
          for (const key of ["feature","face","faceBack","bodySFW","bodySFWBack","lowerSFW","lowerSFWBack","bodyNSFW","bodyNSFWBack","lowerNSFW","lowerNSFWBack","negative"]) traits[key] = ''
          return { id: 'c' + Date.now() + Math.random().toString(36).slice(2, 6), name: '', match: '', group: '', formCues: '', enabled: true, continuity: '', note: '', inject: {}, cards: [], outfitRefs: [], traits,
            outfits: [{ id: 'o' + Date.now(), name: (globalThis.__dshTavernT?.("imageSettings.7d69b07e") ?? "常服"), upper: '', lower: '', shoes: '', accessory: '', full: '', back: '', negative: '', enabled: true, default: true }] }
        }
        function addCharacter() {
          const person = blankCharacter()
          setCharacters(current => current.concat([person]))
          setPeopleSearch('')
          setPeopleActiveId(person.id)
        }
        function copyCharacter(person) {
          if (!person) return
          const copy = Object.assign({}, person, {
            id: 'c' + Date.now() + Math.random().toString(36).slice(2, 8),
            name: (person.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色")) + (globalThis.__dshTavernT?.("imageSettings.69b8ea0a") ?? "（副本）"),
            traits: Object.assign({}, person.traits),
            inject: Object.assign({}, person.inject),
            cards: (person.cards || []).slice(),
            outfitRefs: (person.outfitRefs || []).slice(),
            outfits: (person.outfits || []).map(outfit => Object.assign({}, outfit, { id: 'o' + Date.now() + Math.random().toString(36).slice(2, 8) })),
          })
          delete copy.figureId
          delete copy.figurePackId
          setCharacters(current => current.concat([copy]))
          setPeopleSearch('')
          setPeopleActiveId(copy.id)
        }
        function patchIdentity(index, changes) {
          const person = characters[index]
          if (!person) return
          const next = Object.assign({}, person, changes)
          const query = peopleSearch.trim().toLocaleLowerCase()
          const stillMatches = [next.name, next.match, next.group].some(value => String(value || '').toLocaleLowerCase().includes(query))
          setPeopleActiveId(person.id)
          if (query && !stillMatches) setPeopleSearch('')
          patch(index, changes)
        }
        // 注意：peopleTab 是被调用的普通函数，不能用 hooks（会让 SettingsPanel 的 hooks 数不稳定）
        function setCharacters(update) {
          const current = dataRef.current
          const before = current?.definitions?.characters || []
          const next = typeof update === 'function' ? update(before) : update
          setLibraryData(Object.assign({}, current, { definitions: Object.assign({}, current.definitions, { characters: next }) }))
          return next
        }
        function patch(index, changes) {
          const id = characters[index]?.id
          setCharacters(current => current.map(person => person.id === id ? Object.assign({}, person, typeof changes === 'function' ? changes(person) : changes) : person))
        }
        function patchOutfit(index, position, changes) {
          const outfitId = characters[index]?.outfits?.[position]?.id
          patch(index, person => ({ outfits: (person.outfits || []).map(outfit => outfit.id === outfitId ? Object.assign({}, outfit, changes) : outfit) }))
        }
        /** 批量删除所选角色（直接算好新列表再写盘，避免读到旧的 React 状态） */
        async function deletePicked() {
          const ids = picked.map(person => person.id)
          if (!ids.length) { setPeopleBatchNote((globalThis.__dshTavernT?.("imageSettings.8620e8b7") ?? "请先选择角色")); return }
          const names = picked.map(person => person.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色")).join('、')
          if (typeof window !== 'undefined' && !window.confirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.84743576", { p0: ids.length, p1: names }) : ('确定删除这 ' + ids.length + ' 个角色？\n' + names)))) return
          const current = dataRef.current || {}
          const defs = Object.assign({}, current.definitions || {})
          const nextChars = (defs.characters || []).filter(person => !ids.includes(person.id))
          defs.characters = nextChars
          defs.outfits = current.outfits ?? defs.outfits ?? []
          setPeopleBatchNote((globalThis.__dshTavernT?.("imageSettings.3cbf9397") ?? "正在保存删除…"))
          try {
            const r = await post('/definitions', { definitions: defs })
            if (!r?.ok || !r.state) throw Object.assign(new Error(r?.error || (globalThis.__dshTavernT?.("imageSettings.02fca45d") ?? "服务器没有确认保存")), { code: r?.code })
            receiveState(r.state, undefined, defs.revision)
            setCharacters(nextChars)
            setPeoplePicked({})
            setPeopleBatchNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.07369ed4", { p0: ids.length }) : ('已删除 ' + ids.length + ' 个角色')))
            if (typeof showToast === 'function') showToast((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.07369ed4", { p0: ids.length }) : ('已删除 ' + ids.length + ' 个角色')))
          } catch (error) {
            if (error?.code === 'REVISION_CONFLICT') setLibraryConflict(true)
            const message = (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9eaf5841", { p0: error?.message ?? error }) : ('删除失败：' + (error?.message ?? error)))
            setPeopleBatchNote(message)
            if (typeof showToast === 'function') showToast(message)
          }
        }

        /** 从当前会话的世界书导入成年角色 */
        /** 从选定的卡导入：先预览候选，勾选确认后才写入人物库 */
        async function importFromCard() {
          try {
            setNote((globalThis.__dshTavernT?.("imageSettings.13b69b87") ?? "正在读取这张卡里的角色…"))
            const result = await post('/import-characters', { sessionId: String(lastSessionId || ''), card: importCard, dryRun: true })
            if (!result?.ok) throw new Error(result?.error || (globalThis.__dshTavernT?.("common.d9f607a2") ?? "读取失败"))
            const items = (result.candidates || []).map(item => ({ action: item.action, person: item.person, pick: item.action !== 'same' }))
            setImportPreview({ card: importCard, cardName: result.cardName || cardTitleOf(importCard), items })
            setNote(items.length ? (globalThis.__dshTavernT?.("imageSettings.4f4dcb7a") ?? "先看一下要导入的人，勾选后点「确认导入」") : ((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.804099ae", { p0: result?.llmError ? '（' + String(result.llmError).slice(0, 140) + '）' : '' }) : ('这张卡里没有可导入的角色' + (result?.llmError ? '（' + String(result.llmError).slice(0, 140) + '）' : '')))))
            return result
            const added = result?.added || []
            const updated = result?.updated || []
            const parts = []
            if (added.length) parts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptCardUpdate.a738fe0a", { p0: added.join('、') }) : ('新增 ' + added.join('、'))))
            if (updated.length) parts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.62ee9603", { p0: updated.join('、') }) : ('补全 ' + updated.join('、'))))
            const why = result?.llmError ? ('（' + String(result.llmError).slice(0, 140) + '）') : ''
            const message = parts.length ? ((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.62b60e22", { p0: parts.join('；') }) : ('从选定的卡导入：' + parts.join('；')))) : ((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.804099ae", { p0: why }) : ('这张卡里没有可导入的角色' + why)))
            setNote(message)
            if (typeof showToast === 'function') showToast(message)
            return result
          } catch (error) {
            const message = (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: error?.message ?? error }) : ('导入失败：' + (error?.message ?? error)))
            setNote(message)
            if (typeof showToast === 'function') showToast(message)
            return null
          }
        }

        /** 卡文件 → 显示名（预览面板标题用） */
        function cardTitleOf(path) {
          return (importCards.find(item => item.path === path)?.label)
            || String(path || '').replace(/^.*[\/\\]/, '').replace(/\.json$/i, '')
        }

        /** 预览面板点「确认导入」：把勾选的人原样送回去，后端不再重新抽取 */
        async function confirmImport() {
          const preview = importPreview
          if (!preview) return null
          const picked = preview.items.filter(item => item.pick).map(item => item.person)
          if (!picked.length) { setNote((globalThis.__dshTavernT?.("imageSettings.752694ee") ?? "没有勾选要导入的人")); return null }
          try {
            setNote((globalThis.__dshTavernT?.("common.cd74f096") ?? "正在导入…"))
            const result = await post('/import-characters', { sessionId: String(lastSessionId || ''), card: preview.card, apply: picked })
            if (!result?.ok) throw new Error(result?.error || (globalThis.__dshTavernT?.("imageSettings.a01a8d53") ?? "导入失败"))
            setImportPreview(null)
            if (result?.state) receiveState(result.state)
            const added = result?.added || []
            const updated = result?.updated || []
            const parts = []
            if (added.length) parts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptCardUpdate.a738fe0a", { p0: added.join('、') }) : ('新增 ' + added.join('、'))))
            if (updated.length) parts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.62ee9603", { p0: updated.join('、') }) : ('补全 ' + updated.join('、'))))
            const message = parts.length ? ((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.62b60e22", { p0: parts.join('；') }) : ('从选定的卡导入：' + parts.join('；')))) : (globalThis.__dshTavernT?.("imageSettings.458c9ce9") ?? "勾选的人和人物库里已有的一样，没有变化")
            setNote(message)
            if (typeof showToast === 'function') showToast(message)
            const fresh = await post('/state', {}).catch(() => null)
            if (fresh) receiveState(fresh)
            return result
          } catch (error) {
            const message = (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: error?.message ?? error }) : ('导入失败：' + (error?.message ?? error)))
            setNote(message)
            if (typeof showToast === 'function') showToast(message)
            return null
          }
        }

        async function reloadLibrary() {
          if (libraryDirty.current && typeof window !== 'undefined' && !window.confirm((globalThis.__dshTavernT?.("imageSettings.163b57ab") ?? "重新载入会放弃当前未保存的人物库修改，继续吗？"))) return
          try {
            const next = await jsonFetch(BASE + '/state')
            if (!next?.definitions) throw new Error((globalThis.__dshTavernT?.("imageSettings.d133ea1e") ?? "读取人物库失败"))
            libraryDirty.current = false
            libraryDraft.reset(null)
            libraryRevision.current += 1
            savedLibrary.current = { definitions: next.definitions, outfits: next.outfits }
            setData(current => ({ ...current, ...savedLibrary.current }))
            setLibraryConflict(false)
            setSaveState('')
            setNote((globalThis.__dshTavernT?.("imageSettings.f2b1b254") ?? "已载入最新人物库"))
          } catch (error) { setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.ba25ba3a", { p0: error.message }) : ('重新载入失败：' + error.message))) }
        }
        function commit(silent) {
          // 排队写入，并在真正开始时读取最新草稿；并行设计完成不会互相覆盖整库。
          const pending = librarySaveQueue.current.then(async () => {
            const current = dataRef.current
            const revision = libraryRevision.current
            const defs = Object.assign({}, current.definitions, { outfits: current.outfits ?? current.definitions?.outfits ?? [] })
            setSaveState('saving')
            if (!silent) setNote((globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…"))
            reportHost('save-start', { characters: (defs.characters || []).length, outfits: defs.outfits.length })
            try {
              const r = await post('/definitions', { definitions: defs })
              if (!r?.ok || !r.state) throw Object.assign(new Error(r?.error || (globalThis.__dshTavernT?.("imageSettings.02fca45d") ?? "服务器没有确认保存")), { code: r?.code })
              reportHost('save-ok', { ok: true })
              setLibraryConflict(false)
              if (libraryRevision.current === revision) {
                libraryDirty.current = false
                libraryDraft.reset(null)
              }
              receiveState(r.state, undefined, defs.revision)
              if (libraryDirty.current) libraryDraft.update({ definitions: dataRef.current.definitions, outfits: dataRef.current.outfits }, false)
              libraryRevision.current += 1
              setSaveState(libraryDirty.current ? '' : 'saved')
              if (!silent) setNote(libraryDirty.current ? (globalThis.__dshTavernT?.("imageSettings.106d771c") ?? "已保存提交的内容；还有新修改，请再保存") : (globalThis.__dshTavernT?.("imageSettings.7587c075") ?? "人物库已保存"))
              return true
            } catch (e) {
              if (e?.code === 'REVISION_CONFLICT') setLibraryConflict(true)
              const msg = e && e.message ? e.message : String(e)
              reportHost('save-failed', { message: msg.slice(0, 200) })
              if (typeof showToast === 'function') showToast((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.a40b221c", { p0: msg.slice(0, 60) }) : ('写入角色库失败：' + msg.slice(0, 60))), 'fail')
              setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: msg }) : ('保存失败：' + msg)))
              setSaveState('failed:' + msg.slice(0, 60))
              return false
            }
          })
          librarySaveQueue.current = pending.then(() => undefined, () => undefined)
          return pending
        }

        function mergeDesign(original, designed, current) {
          const next = Object.assign({}, current)
          for (const key of ['name', 'match', 'note']) {
            if (current[key] === original[key] && designed[key]) next[key] = designed[key]
          }
          next.traits = Object.assign({}, current.traits)
          for (const [key, value] of Object.entries(designed.traits || {})) {
            if (current.traits?.[key] === original.traits?.[key]) next.traits[key] = value
          }
          if ((designed.outfits || []).length && JSON.stringify(current.outfits) === JSON.stringify(original.outfits)) {
            next.outfits = designed.outfits.map(outfit => Object.assign({ id: 'o' + Date.now() + Math.random().toString(36).slice(2, 6), enabled: true, default: false }, outfit))
          }
          return next
        }

        /** 内联的设计面板：需求 + 参考图 + 确定生成 */
        function designPanel(target = activeCharacter, outfitTools = false) {
          if (!designMode || (designMode === 'outfit') !== outfitTools) return null
          const isNew = designMode === 'new'
          const isPhoto = designMode === 'photo'
          const isImport = designMode === 'import'
          const isOutfit = designMode === 'outfit'
          async function refreshDesignGames() {
            try {
              const result = await post('/cards', {})
              const games = Array.isArray(result?.games) ? result.games : []
              setDesignGames(games)
              setDesignGame(existing => games.some(game => game.id === existing) ? existing : (games[0]?.id || ''))
              setDesignNote(games.length ? (globalThis.__dshTavernT?.("imageSettings.02b8ec78") ?? "已刷新游玩对话") : (globalThis.__dshTavernT?.("imageSettings.87c14798") ?? "没有找到游玩对话"))
            } catch (error) { setDesignNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.d20d04dc", { p0: error?.message ?? error }) : ('刷新失败：' + (error?.message ?? error)))) }
          }
          function pickDesignFile(event) {
            const file = event?.target?.files && event.target.files[0]
            if (!file) return
            if (file.size > 12 * 1024 * 1024) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.8cd5391c") ?? "图片太大了（上限 12MB）")); return }
            const reader = new FileReader()
            reader.onload = () => {
              const result = String(reader.result || '')
              setDesignMediaType(file.type || 'image/png')
              setDesignPreview(result)
              setDesignName(file.name)
              setDesignNote('')
            }
            reader.onerror = () => { setDesignNote((globalThis.__dshTavernT?.("imageSettings.c90b1ea3") ?? "读图失败")); setDesignMediaType(''); setDesignPreview(''); setDesignName('') }
            reader.readAsDataURL(file)
          }
          async function runDesign() {
            if (designInFlight.current) return
            const brief = String(designBrief || '').trim()
            if (!isNew && !target) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.8620e8b7") ?? "请先选择角色")); return }
            if (isPhoto ? !designPreview : !brief && !designPreview && !designUseCard && !designUseWorldbook && !designUseRecent) {
              setDesignNote(isPhoto ? (globalThis.__dshTavernT?.("imageSettings.c60caa2e") ?? "请先选择照片") : (globalThis.__dshTavernT?.("imageSettings.7682fd78") ?? "请选择资料或填写需求")); return
            }
            if ((designUseCard || designUseRecent) && !designGame) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.aa7b090b") ?? "请先选择游玩对话")); return }
            if (designUseWorldbook && !importCard) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.ed0deea6") ?? "请先选择世界书所属卡片")); return }
            if (designUseRecent && (!Number.isInteger(Number(designTurnCount)) || Number(designTurnCount) < 1 || Number(designTurnCount) > 20)) {
              setDesignNote((globalThis.__dshTavernT?.("imageSettings.1640fb64") ?? "最近轮数请填写 1–20")); return
            }
            designInFlight.current = true
            setDesignPanelBusy(true)
            setDesignNote(isPhoto ? (globalThis.__dshTavernT?.("imageSettings.25ae57eb") ?? "正在识别照片…") : (globalThis.__dshTavernT?.("imageSettings.55475295") ?? "正在设计…"))
            try {
              const payload = { brief, sessionId: designGame || '', designType: isOutfit ? 'outfit' : 'character',
                sources: { card: designUseCard, worldbook: designUseWorldbook, worldbookCard: designUseWorldbook ? importCard : '',
                  recentTurns: designUseRecent ? Number(designTurnCount) : 0 } }
              if (!isNew) payload.current = target
              if (designPreview) Object.assign(payload, { data: designPreview, mediaType: designMediaType, name: designName })
              const r = await post(isPhoto ? '/vision' : '/design', payload)
              if (isPhoto) {
                if (!r?.traits) throw new Error((globalThis.__dshTavernT?.("imageSettings.ea8bf80b") ?? "模型没有返回角色资料"))
                const characters = dataRef.current?.definitions?.characters || []
                if (!characters.some(character => character.id === target.id)) throw new Error((globalThis.__dshTavernT?.("imageSettings.980b39d7") ?? "角色已删除"))
                const traits = Object.fromEntries(Object.entries({ ...r.traits,
                  lowerSFW: r.traits.fullSFW || r.traits.lowerSFW, lowerNSFW: r.traits.fullNSFW || r.traits.lowerNSFW,
                }).filter(([, value]) => value))
                setCharacters(characters.map(character => character.id === target.id ? mergeDesign(target, { traits }, character) : character))
                setDesignNote((globalThis.__dshTavernT?.("imageSettings.bb9369a5") ?? "已填入识别结果，核对后保存人物库。"))
                return
              }
              if (!r?.ok) { setDesignNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.99f91739", { p0: r?.error || '' }) : ('设计失败：' + (r?.error || '')))); return }
              const people = r.people || []
              if (!people.length) { setDesignNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.1a110836", { p0: String(r.raw || '').slice(0, 160) }) : ('没产出人物。模型原文：' + String(r.raw || '').slice(0, 160)))); return }
              const next = (dataRef.current?.definitions?.characters || []).slice()
              if (isOutfit) {
                const index = next.findIndex(character => character.id === target.id)
                if (index < 0) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.baaf545c") ?? "角色已删除，已忽略设计结果")); return }
                const person = people.find(item => String(item.name || '').trim() === String(target.name || '').trim())
                if (!person) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.deb45045") ?? "模型返回的角色与当前角色不一致，请重试。")); return }
                const existing = next[index].outfits || []
                const names = new Set(existing.map(outfit => String(outfit.name || '').trim().toLocaleLowerCase()))
                const generated = (person.outfits || []).filter(outfit => {
                  const name = String(outfit.name || '').trim()
                  if (!name || names.has(name.toLocaleLowerCase()) || !['upper', 'upperBack', 'lower', 'lowerBack', 'shoes', 'accessory', 'full', 'back'].some(key => String(outfit[key] || '').trim())) return false
                  names.add(name.toLocaleLowerCase())
                  return true
                }).map(outfit => Object.assign({}, outfit, { id: 'o' + Date.now() + Math.random().toString(36).slice(2, 8), enabled: true, default: false }))
                if (!generated.length) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.7ae1886e") ?? "没有发现新的服装，已有服装未修改。")); return }
                next[index] = { ...next[index], outfits: existing.concat(generated) }
                setCharacters(next)
                const saved = await commit(true)
                setDesignNote(saved ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.b941c89d", { p0: generated.length }) : ('已加入 ' + generated.length + ' 套新服装')) : (globalThis.__dshTavernT?.("imageSettings.97f19d72") ?? "新服装已保留在草稿，请保存人物库"))
                return
              }
              // 改进模式：原地替换那个角色；新建模式：追加
              if (!isNew) {
                const index = next.findIndex(character => character.id === target.id)
                if (index < 0) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.b53412aa") ?? "角色已删除，已忽略改进结果")); return }
                next[index] = mergeDesign(target, people[0], next[index])
                setCharacters(next)
                const saved = await commit(true)
                if (saved && typeof showToast === 'function') showToast((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.224b898a", { p0: next[index].name }) : ('已改进「' + next[index].name + '」，并写入角色库')))
                setDesignNote(saved ? (globalThis.__dshTavernT?.("imageSettings.efed8066") ?? "改进完成，已保存") : (globalThis.__dshTavernT?.("imageSettings.e2112b3d") ?? "改进结果已保留，请点「保存人物库」重试保存"))
                // 面板保持打开
                setDesignBrief(current => current === designBrief ? '' : current)
                setDesignMediaType(current => current === designMediaType ? '' : current)
                setDesignPreview(current => current === designPreview ? '' : current)
                setDesignName(current => current === designName ? '' : current)
                return
              }
              const knownNames = new Set(next.map(person => String(person.name || '').trim().toLocaleLowerCase()))
              const added = []
              for (const person of people) {
                const name = String(person.name || '').trim()
                if (!name || knownNames.has(name.toLocaleLowerCase())) continue
                knownNames.add(name.toLocaleLowerCase())
                next.push({
                  id: 'c' + Date.now() + Math.random().toString(36).slice(2, 6),
                  name: person.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名"), match: person.match || '', enabled: true,
                  continuity: '', note: person.note || '', inject: {}, cards: designUseWorldbook && importCard ? [importCard] : [], outfitRefs: [],
                  traits: Object.assign({ feature: '', face: '', faceBack: '', bodySFW: '', bodySFWBack: '', lowerSFW: '', lowerSFWBack: '', bodyNSFW: '', bodyNSFWBack: '', lowerNSFW: '', lowerNSFWBack: '', negative: '' }, person.traits || {}),
                  outfits: (person.outfits || []).map(o => Object.assign({ id: 'o' + Date.now() + Math.random().toString(36).slice(2, 6), enabled: true, default: false }, o)),
                })
                added.push(name)
              }
              if (!added.length) { setDesignNote((globalThis.__dshTavernT?.("imageSettings.3361b1be") ?? "没有新增角色；同名角色已保留。")); return }
              setCharacters(next)
              setPeopleSearch('')
              setPeopleActiveId(next[next.length - added.length]?.id || '')
                const saved = await commit(true)
              if (saved && typeof showToast === 'function') showToast((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.e7a019a3", { p0: added.length }) : ('已生成 ' + added.length + ' 个角色，并写入角色库')))
              setDesignNote(saved ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.c896a4ad", { p0: added.length }) : ('已生成 ' + added.length + ' 位角色并保存')) : (globalThis.__dshTavernT?.("imageSettings.7347b7c3") ?? "生成结果已保留，请点「保存人物库」重试保存"))
              // 面板保持打开，让「保存人物库」提醒可见
              setDesignBrief(current => current === designBrief ? '' : current)
              setDesignMediaType(current => current === designMediaType ? '' : current)
              setDesignPreview(current => current === designPreview ? '' : current)
              setDesignName(current => current === designName ? '' : current)
            } catch (error) {
              setDesignNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPlugins.4d563366", { p0: error?.message ?? error }) : ('失败：' + (error?.message ?? error))))
            } finally {
              designInFlight.current = false
              setDesignPanelBusy(false)
            }
          }
          return h('section', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.1895dc13") ?? "Agent 角色工具"), className: 'dti-people-subsection' },
            !outfitTools ? h('div', { style: S.row }, [['new', (globalThis.__dshTavernT?.("imageSettings.1eecc5c2") ?? "设计新角色")], ['edit', (globalThis.__dshTavernT?.("imageSettings.ba509ca8") ?? "改这个角色")], ['photo', (globalThis.__dshTavernT?.("imageSettings.4b6ad96f") ?? "从照片识别")], ['import', (globalThis.__dshTavernT?.("imageSettings.0665ddf6") ?? "世界书导入")]]
              .map(([mode, label]) => h('button', { key: mode, type: 'button', style: S.tab(designMode === mode),
              'aria-pressed': designMode === mode, disabled: designPanelBusy || (['photo', 'edit', 'outfit'].includes(mode) && !target),
              onClick: () => { setDesignMode(mode); setDesignBrief(''); setDesignNote(''); setImportPreview(null) } }, label))) : null,
            isImport ? h(React.Fragment, null,
              promptField((globalThis.__dshTavernT?.("imageSettings.7ce2eb28") ?? "选择要导入的卡"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.7ce2eb28") ?? "选择要导入的卡"), value: importCard, style: S.input,
                onChange: event => setImportCard(event.target.value) },
                importCards.map(item => h('option', { key: item.path, value: item.path }, item.label)))),
              h('button', { type: 'button', style: buttonStyle, disabled: !importCard || designPanelBusy, onClick: importFromCard }, (globalThis.__dshTavernT?.("imageSettings.8ccf678f") ?? "读取世界书并生成")),
              importPreviewPanel()) : h(React.Fragment, null,
            h(CharacterDesignSettings, { config, save, disabled: designPanelBusy }),
            !isNew && target ? h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imageSettings.022febaf") ?? "当前角色：") + (target.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色"))) : null,
            !isPhoto ? h('fieldset', { className: 'dti-people-subsection' },
              h('legend', null, (globalThis.__dshTavernT?.("imageSettings.54709db3") ?? "参考资料")),
              h('div', { style: S.row },
                h('label', { style: S.row }, h('input', { type: 'checkbox', checked: designUseWorldbook, disabled: designPanelBusy,
                  onChange: event => setDesignUseWorldbook(event.target.checked) }), (globalThis.__dshTavernT?.("imageSettings.5b5fe4f8") ?? "卡片世界书")),
                h('label', { style: S.row }, h('input', { type: 'checkbox', checked: designUseCard, disabled: designPanelBusy,
                  onChange: event => setDesignUseCard(event.target.checked) }), (globalThis.__dshTavernT?.("imageSettings.5f15f0bd") ?? "游玩卡片设定")),
                h('label', { style: S.row }, h('input', { type: 'checkbox', checked: designUseRecent, disabled: designPanelBusy,
                  onChange: event => setDesignUseRecent(event.target.checked) }), (globalThis.__dshTavernT?.("imageSettings.0480d71c") ?? "最近正文"))),
              designUseWorldbook ? promptField((globalThis.__dshTavernT?.("imageSettings.4020b7de") ?? "世界书所属卡片"), h('select', { value: importCard, style: S.input, disabled: designPanelBusy,
                onChange: event => setImportCard(event.target.value) },
                importCards.length ? importCards.map(item => h('option', { key: item.path, value: item.path }, item.label))
                  : h('option', { value: '' }, (globalThis.__dshTavernT?.("imageSettings.bc7e6896") ?? "没有可用卡片")))) : null,
              designUseCard || designUseRecent ? promptField((globalThis.__dshTavernT?.("sidebar.5ad7ebe4") ?? "游玩对话"), h('select', { value: designGame, style: S.input, disabled: designPanelBusy,
                onChange: event => setDesignGame(event.target.value) },
                designGames.length ? designGames.map(game => h('option', { key: game.id, value: game.id }, game.title + (game.cardName && game.cardName !== game.title ? ' · ' + game.cardName : '')))
                  : h('option', { value: '' }, (globalThis.__dshTavernT?.("imageSettings.44e5e2d1") ?? "没有可用的游玩对话")))) : null,
              designUseCard || designUseRecent ? h('button', { type: 'button', style: buttonStyle, disabled: designPanelBusy, onClick: refreshDesignGames }, (globalThis.__dshTavernT?.("imageSettings.9b788a5a") ?? "刷新游玩对话")) : null,
              designUseRecent ? promptField((globalThis.__dshTavernT?.("imageSettings.abbd8edc") ?? "最近轮数（1–20）"), h('input', { type: 'number', min: 1, max: 20, step: 1,
                value: designTurnCount, style: S.input, disabled: designPanelBusy, onChange: event => setDesignTurnCount(event.target.value) })) : null) : null,
            !isPhoto ? promptField(isNew ? (globalThis.__dshTavernT?.("imageSettings.238d8f44") ?? "设计需求或补充资料（可选）") : isOutfit ? (globalThis.__dshTavernT?.("imageSettings.7f8b7c96") ?? "服装需求或补充资料（可选）") : (globalThis.__dshTavernT?.("imageSettings.f946c055") ?? "修改要求或补充资料（可选）"), h('textarea', { value: designBrief,
              disabled: designPanelBusy, style: promptArea(72), onChange: event => setDesignBrief(event.target.value) })) : null,
            h('div', { style: S.row },
              promptField(isPhoto ? (globalThis.__dshTavernT?.("imageSettings.dc8566d0") ?? "识别照片") : (globalThis.__dshTavernT?.("imageSettings.60b709e9") ?? "参考照片（可选）"), h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif',
                disabled: designPanelBusy, onChange: pickDesignFile, style: { maxWidth: '100%' } })),
              designPreview ? h('button', { type: 'button', style: buttonStyle, disabled: designPanelBusy,
                onClick: () => { setDesignPreview(''); setDesignMediaType(''); setDesignName('') } }, (globalThis.__dshTavernT?.("imageSettings.35747689") ?? "清除照片")) : null),
            designPreview ? h('img', { src: designPreview, alt: (globalThis.__dshTavernT?.("imageSettings.8448f45e") ?? "待处理照片"), style: { display: 'block', maxWidth: '100%', maxHeight: 96, marginTop: 6 } }) : null,
            h('div', { style: S.row },
              h('button', { type: 'button', style: S.tab(true), disabled: designPanelBusy, onClick: runDesign },
                designPanelBusy ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : isPhoto ? (globalThis.__dshTavernT?.("imageSettings.89dfbf1c") ?? "识别并填入资料") : isNew ? (globalThis.__dshTavernT?.("imageSettings.213f97ec") ?? "生成角色") : isOutfit ? (globalThis.__dshTavernT?.("imageSettings.ee12ef27") ?? "生成并加入服装库") : (globalThis.__dshTavernT?.("imageSettings.df385b3b") ?? "应用修改"))),
            designNote ? h('div', { role: 'status', style: STRUCTURE_MUTED }, designNote) : null))
        }

        function area(label, why, value, onChange, rows) {
          return h('div', { style: { margin: '6px 0' } },
            h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '2px' } }, label + (why ? '　' + why : '')),
            h('textarea', { value: value || '', onChange: e => onChange(e.target.value),
              // boxSizing 必须写：S.input 自带左右各 10px 内边距，width:100% 时会把框撑出容器。
              // maxHeight 兜住高度，内容再多也是框内滚动，不会把整页顶长。
              style: Object.assign({}, S.input, { width: '100%', boxSizing: 'border-box', minHeight: ((rows || 2) * 17) + 'px', maxHeight: '140px', overflowY: 'auto', fontFamily: 'inherit', lineHeight: '1.5', resize: 'vertical' }) }),
          )
        }

        function bindToCard(person, path) {
          if (!person || !path) return
          setCharacters(current => current.map(item => item.id === person.id ? Object.assign({}, item, { cards: [...new Set([...(item.cards || []), path])] }) : item))
          setNote((globalThis.__dshTavernT?.("imageSettings.cc3eccdf") ?? "已把「") + (person.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色")) + (globalThis.__dshTavernT?.("imageSettings.61cb40cb") ?? "」绑定到「") + cardTitle(path) + (globalThis.__dshTavernT?.("imageSettings.5567f046") ?? "」，记得点「保存人物库」"))
        }
        function traitCount(person) {
          const traits = person.traits || {}
          return ["feature","face","faceBack","bodySFW","bodySFWBack","lowerSFW","lowerSFWBack","bodyNSFW","bodyNSFWBack","lowerNSFW","lowerNSFWBack","negative"].filter(k => String(traits[k] || '').trim()).length
        }
        function jumpTo(person) {
          setPeopleSearch('')
          if (!onFilter(person)) setPeopleCardFilter('all')
          setPeopleActiveId(person.id)
        }

        function importPreviewPanel() {
          const preview = importPreview
          if (!preview) return null
          const label = { add: (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增"), update: (globalThis.__dshTavernT?.("imageSettings.ed5b6cfd") ?? "补全空白项"), same: (globalThis.__dshTavernT?.("imageSettings.e12f459d") ?? "已有，无变化") }
          const toggle = (index, pick) => setImportPreview(current => current && Object.assign({}, current, { items: current.items.map((item, k) => k === index ? Object.assign({}, item, { pick }) : item) }))
          const count = preview.items.filter(item => item.pick).length
          return h('div', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.bc33e674") ?? "导入预览"), className: 'dti-people-subsection' },
            h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.95a5d4bd", { p0: preview.cardName }) : ('从「' + preview.cardName + '」导入：先确认要哪些人'))),
            h('div', { style: { fontSize: '12px', color: '#9aa3b2', marginBottom: '6px' } }, (globalThis.__dshTavernT?.("imageSettings.808e1a20") ?? "新增的人会自动绑定到这张卡；「补全」只填人物库里空着的项，不覆盖你改过的内容。")),
            preview.items.length ? preview.items.map((item, index) => h('label', { key: index, style: { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', padding: '4px 0', borderTop: index ? '1px solid #2c3240' : 'none' } },
              h('input', { type: 'checkbox', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.81d6d69e", { p0: item.person.name }) : ('导入 ' + item.person.name)), checked: item.pick, onChange: event => toggle(index, event.target.checked) }),
              h('span', { style: { minWidth: '72px', color: item.action === 'add' ? '#7fd17f' : item.action === 'update' ? '#f5c078' : '#9aa3b2' } }, label[item.action] || item.action),
              h('span', { style: { fontWeight: 600, minWidth: '70px' } }, item.person.name),
              h('span', { style: { color: '#9aa3b2' } }, String(item.person?.traits?.feature || item.person?.traits?.face || '').slice(0, 80)),
            )) : h('div', { style: { fontSize: '12px', color: '#9aa3b2' } }, (globalThis.__dshTavernT?.("imageSettings.e322e909") ?? "这张卡里没有认出可导入的人物。")),
            h('div', { style: S.row },
              h('button', { style: buttonStyle, disabled: !count, onClick: confirmImport }, count ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f43c5e58", { p0: count }) : ('确认导入 ' + count + ' 位')) : (globalThis.__dshTavernT?.("imageSettings.632d90dc") ?? "没有勾选")),
              h('button', { style: buttonStyle, onClick: () => { setImportPreview(null); setNote((globalThis.__dshTavernT?.("imageSettings.49c77371") ?? "已取消导入")) } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
            ),
          )
        }

        function portraitOf(person) {
          const id = (lent[person.id]?.identity || person.referenceImage)?.id
          if (!/^[a-f0-9]{64}$/i.test(id || '')) return null
          return { key: person.id, url: BASE + '/reference-image?id=' + encodeURIComponent(id), alt: person.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色") }
        }

        function openRosterImage(person, source) {
          const images = filteredCharacters.map(portraitOf).filter(Boolean)
          const index = images.findIndex(image => image.key === person.id)
          if (index >= 0 && source?.naturalWidth && typeof openImageOverlay === 'function') {
            openImageOverlay({ open: true, images, index, key: person.id, source, launchBox: source.getBoundingClientRect() })
          }
        }

        function rosterPortrait(person) {
          const portrait = portraitOf(person)
          const name = person.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色")
          if (!portrait) return null
          function onReady(element) {
            const launch = peopleLaunch.current
            if (!element?.complete || !element.naturalWidth || launch?.key !== person.id) return
            peopleLaunch.current = null
            animateMediaFrom(element, launch.box)
          }
          return h('button', { type: 'button', className: 'dti-roster-portrait', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.15f56ece", { p0: name }) : ('放大角色参考图 ' + name)),
            onClick: event => openRosterImage(person, event.currentTarget.querySelector('img')) },
            h('img', { src: portrait.url, alt: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.0d31a2a1", { p0: name }) : ('角色「' + name + '」参考图')), ref: onReady, onLoad: event => onReady(event.currentTarget) }),
            h('span', { className: 'dti-roster-portrait-action', 'aria-hidden': true },
              h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
                h('path', { d: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4', strokeLinecap: 'round', strokeLinejoin: 'round' }))))
        }

        function overviewPanel() {
          function tile(person) {
            const name = person.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色")
            const portrait = portraitOf(person)
            const edit = source => {
              if (designPanelBusy) return
              peopleLaunch.current = source?.naturalWidth ? { key: person.id, box: source.getBoundingClientRect() } : null
              setPeopleActiveId(person.id)
              setDesignMode('')
            }
            return h('article', { key: person.id, className: 'dti-roster-tile' },
            h('button', { type: 'button', className: 'dti-roster-tile-preview',
              'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.deb309cf", { p0: name }) : ('打开角色编辑 ' + name)),
              onClick: event => edit(event.currentTarget.querySelector('img')), disabled: designPanelBusy },
              h('span', { className: 'dti-roster-image' },
                portrait ? h('img', { key: portrait.url, src: portrait.url, alt: '', loading: 'lazy',
                  decoding: 'async', onError: event => { event.currentTarget.hidden = true } }) : null,
                h('span', { className: 'dti-roster-initials', 'aria-hidden': true }, name)),
              person.enabled === false ? h('small', { className: 'dti-roster-disabled dti-status-chip', 'data-tone': 'warning' }, (globalThis.__dshTavernT?.("common.d989e551") ?? "停用")) : null,
              h('span', { className: 'dti-roster-tile-caption', title: name }, name)))
          }

          return h(ProgressiveMasonry, {
            key: JSON.stringify([cardFilter, search]), items: filteredCharacters,
            render: visible => {
              const groups = new Map()
              for (const person of visible) {
                const name = sections.get(person)
                if (!groups.has(name)) groups.set(name, [])
                groups.get(name).push(person)
              }
              return h('div', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.7b3ce2f4") ?? "人物概览"), className: 'dti-roster' },
                groups.size ? [...groups].map(([name, people]) => h('section', { key: name },
                  h('div', { className: 'dti-roster-group' }, h('strong', null, name), h('span', { className: 'dti-pill', 'data-muted': true }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.5875a698", { p0: sectionCounts.get(name) }) : (sectionCounts.get(name) + ' 位')))),
                  h(MasonryGrid, null, people.map(tile))))
                  : h('p', { style: STRUCTURE_MUTED }, characters.length ? (globalThis.__dshTavernT?.("imageSettings.52caa9fc") ?? "当前筛选没有角色。") : (globalThis.__dshTavernT?.("imageSettings.1e09539e") ?? "还没有角色。")))
            },
          })
        }

        function peoplePicker() {
          return h(React.Fragment, null,
            h('div', { className: 'dti-library-filters', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.f71edcc2") ?? "人物筛选") },
              h(LibraryFilter, { label: (globalThis.__dshTavernT?.("common.46b64b21") ?? "卡片") },
                h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.9a6d596d") ?? "按卡筛选人物"), value: cardFilter, onChange: event => setPeopleCardFilter(event.target.value) },
                  h('option', { value: 'all' }, (globalThis.__dshTavernT?.("common.2bc64bb8") ?? "全部卡片")),
                  currentCardPath ? h('option', { value: currentCardPath }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.9bc9bb81", { p0: cardTitle(currentCardPath) }) : ('当前卡 · ' + cardTitle(currentCardPath)))) : null,
                  importCards.filter(item => item.path !== currentCardPath).map(item => h('option', { key: item.path, value: item.path }, cardTitle(item.path))),
                  h('option', { value: '__unbound' }, (globalThis.__dshTavernT?.("imageSettings.ca03d824") ?? "只看未绑定的")))),
              h(LibraryFilter, { label: (globalThis.__dshTavernT?.("imageSettings.b0f674ff") ?? "搜索角色") },
                h('input', { type: 'search', value: peopleSearch, placeholder: (globalThis.__dshTavernT?.("imageSettings.bbb8c4ea") ?? "名称或别名"),
                  onChange: event => setPeopleSearch(event.target.value) }))),
            overviewPanel())
        }

        /** 整理：列出可能出问题的人物，可直接跳过去改或一键处理 */
        function tidyPanel() {
          const PLAYER = /^(你|我|玩家|主角|男主|女主|主人公|user|\{\{user\}\})$/i
          const issues = []
          const byName = new Map()
          for (const person of characters) {
            const name = String(person.name || '').trim()
            if (name) byName.set(name, (byName.get(name) || 0) + 1)
          }
          for (const person of characters) {
            const name = String(person.name || '').trim()
            if (!name || PLAYER.test(name) || name.includes('{{user}}')) issues.push({ person, kind: 'player', text: name ? (globalThis.__dshTavernT?.("imageSettings.7345de8a") ?? "像是玩家角色，不需要建生图设定") : (globalThis.__dshTavernT?.("imageSettings.c7707dcc") ?? "没有名字") })
            if (!(person.cards || []).length) issues.push({ person, kind: 'unbound', text: (globalThis.__dshTavernT?.("imageSettings.b16e4578") ?? "没绑定卡：所有卡的图里都可能出现") })
            if (name && byName.get(name) > 1) issues.push({ person, kind: 'dup', text: (globalThis.__dshTavernT?.("imageSettings.ddfcf616") ?? "和另一位重名，生图时可能互相顶替") })
            if (!libraryPromptOverride(person) && !traitCount(person)) issues.push({ person, kind: 'sparse', text: (globalThis.__dshTavernT?.("imageSettings.e90ed5b6") ?? "提示词未填写") })
          }
          const remove = person => {
            if (typeof confirm === 'function' && !confirm((globalThis.__dshTavernT?.("imageSettings.6e46d218") ?? "删掉「") + (person.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + '」？')) return
            setCharacters(current => current.filter(item => item.id !== person.id))
          }
          return h('div', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.67c46a9f") ?? "整理人物库"), className: 'dti-people-subsection' },
            h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, issues.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.353e4243", { p0: issues.length }) : ('发现 ' + issues.length + ' 处可以整理的地方（看全部卡）')) : (globalThis.__dshTavernT?.("imageSettings.c84657a6") ?? "人物库很整齐，没有发现问题")),
            issues.map((issue, index) => h('div', { key: issue.person.id + issue.kind, style: Object.assign({}, S.row, { borderTop: index ? '1px solid #2c3240' : 'none', paddingTop: '4px' }) },
              h('button', { style: Object.assign({}, buttonStyle, { fontSize: '12px', minWidth: '90px' }), onClick: () => jumpTo(issue.person) }, issue.person.name || (globalThis.__dshTavernT?.("imageSettings.1df61736") ?? "（未命名角色）")),
              h('span', { style: { fontSize: '12px', color: '#9aa3b2', flex: 1 } }, issue.text),
              issue.kind === 'unbound' && bindTarget ? h('button', { style: Object.assign({}, buttonStyle, { fontSize: '12px' }), onClick: () => bindToCard(issue.person, bindTarget) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f8c9c556", { p0: cardTitle(bindTarget) }) : ('绑定到「' + cardTitle(bindTarget) + '」'))) : null,
              issue.kind === 'player' ? h('button', { style: Object.assign({}, buttonStyle, { fontSize: '12px', borderColor: 'rgba(242,104,107,.65)', color: '#f2686b' }), onClick: () => remove(issue.person) }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")) : null,
            )),
            issues.length ? h('div', { style: { fontSize: '11px', color: '#9aa3b2', marginTop: '6px' } }, (globalThis.__dshTavernT?.("imageSettings.f123302f") ?? "处理完记得点「保存人物库」")) : null,
          )
        }

        function outfitIdentity({ list, activeId, onPick, name, onRename, shared, children }) {
          return h('div', { className: 'dti-outfit-identity' },
            promptField(shared ? (globalThis.__dshTavernT?.("imageSettings.5dbbd356") ?? "选择套装") : (globalThis.__dshTavernT?.("imageSettings.7ba0f686") ?? "选择服装"), h('select', { value: activeId, style: S.input, onChange: event => onPick(event.target.value) },
              list.map((item, index) => h('option', { key: item.id || index, value: String(item.id || index) },
                (item.name || (shared ? (globalThis.__dshTavernT?.("imageSettings.f5f69c50") ?? "（未命名套装）") : (globalThis.__dshTavernT?.("imageSettings.5aae2a9d") ?? "（未命名服装）"))) +
                (!shared && item.default === true ? (globalThis.__dshTavernT?.("imageSettings.5383cac5") ?? "（常穿）") : '') + (item.enabled === false ? (globalThis.__dshTavernT?.("imageSettings.59817894") ?? "（已停用）") : ''))))),
            promptField(shared ? (globalThis.__dshTavernT?.("imageSettings.a4cb3808") ?? "套装名") : (globalThis.__dshTavernT?.("common.0d08863a") ?? "服装名"), h('input', { type: 'text', value: name, style: S.input,
              placeholder: shared ? (globalThis.__dshTavernT?.("imageSettings.a43f7254") ?? "套装名（办公室职业装 / 居家睡衣…）") : (globalThis.__dshTavernT?.("imageSettings.0222467a") ?? "服装名（常服 / 居家 / 内衣…）"),
              onChange: event => onRename(event.target.value) })),
            h('div', { className: 'dti-outfit-status' }, children))
        }

        function characterBlock(c, i) {
          const mode = config.promptEffectiveFormat
          return h('section', { key: c.id, 'aria-label': (globalThis.__dshTavernT?.("imageSettings.f3af6c4d") ?? "角色详情"), className: 'dti-roster-detail' },
            h('section', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.3d0d88d5") ?? "角色管理"), className: 'dti-content-card dti-roster-settings' },
              h('div', { className: 'dti-card-toolbar' }, h('strong', null, (globalThis.__dshTavernT?.("imageSettings.3d0d88d5") ?? "角色管理")),
                h('div', { className: 'dti-library-actions' },
                  h('button', { type: 'button', className: 'dti-secondary', onClick: () => copyCharacter(c) }, (globalThis.__dshTavernT?.("imageSettings.51df497b") ?? "复制角色")),
                  h('button', { type: 'button', className: 'dti-secondary', 'data-danger': true, onClick: () => {
                    if (!confirm(c.figureId ? '「' + (c.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + (globalThis.__dshTavernT?.("imageSettings.657f4801") ?? "」关联着素材库人物。删掉后它的生图外貌、服装文字和参考图一起删除；人物本身留在素材库，可在那里重新建记录。确定删掉？") : (globalThis.__dshTavernT?.("imageSettings.6e46d218") ?? "删掉「") + (c.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + '」？')) return
                    setCharacters(current => current.filter(character => character.id !== c.id))
                    setPeopleActiveId('')
                  } }, (globalThis.__dshTavernT?.("imageSettings.89dab40d") ?? "删除角色")))),
              h('div', { className: 'dti-roster-profile' }, rosterPortrait(c),
              h('div', { className: 'dti-roster-profile-fields' },
              h('div', { className: 'dti-roster-identity' },
                h('input', { type: 'text', 'aria-label': (globalThis.__dshTavernT?.("assetPackSetupUi.595fa274") ?? "角色名"), placeholder: (globalThis.__dshTavernT?.("assetPackSetupUi.595fa274") ?? "角色名"), title: c.figureId ? (globalThis.__dshTavernT?.("imageSettings.f3652fa1") ?? "关联着素材库人物：这就是素材库里人物的名字") : undefined, value: c.name || '',
                  style: S.input, onChange: event => patchIdentity(i, { name: event.target.value }) }),
                h('label', { style: S.row }, h('input', { type: 'checkbox', checked: c.enabled !== false,
                  onChange: event => patch(i, { enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")),
                h('input', { type: 'text', placeholder: (globalThis.__dshTavernT?.("cardOrganization.97d8a6c0") ?? "分组"), 'aria-label': (globalThis.__dshTavernT?.("cardOrganization.97d8a6c0") ?? "分组"), value: c.group || '', style: S.input, onChange: e => patchIdentity(i, { group: e.target.value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40) }) }),
                h('input', { type: 'text', placeholder: (globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"), 'aria-label': (globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"), title: c.figureId ? (globalThis.__dshTavernT?.("imageSettings.51c0a565") ?? "关联着素材库人物：这就是素材库里人物的触发词") : undefined, value: c.match || '', style: S.input, onChange: e => patchIdentity(i, { match: e.target.value }) }),
              ))),
              h('details', { className: 'dti-setting-section' }, settingSummary((globalThis.__dshTavernT?.("imageSettings.355ee4db") ?? "角色高级选项")),
                h('div', { className: 'dti-setting-body' },
              h(ReferenceImageEditor, { key: 'character-reference-' + c.id, value: c, compact: true, hidePreview: Boolean(portraitOf(c)), lent: lent[c.id]?.identity ? { picture: lent[c.id].identity, borrowed: false } : null, label: (globalThis.__dshTavernT?.("imageSettings.9c9caa9a") ?? "角色「") + (c.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + '」', onChange: changes => patch(i, changes) }),
              h(CharacterComfyLoras, { value: c.comfyLoras || [], workflows: data.workflows || [], onChange: comfyLoras => patch(i, { comfyLoras }) }),
              h('div', { style: S.row },
                h('span', { style: S.label }, (globalThis.__dshTavernT?.("imageSettings.2771c330") ?? "绑定卡片")),
                h('button', {
                  style: Object.assign({}, buttonStyle, { flex: 1, minWidth: '200px', textAlign: 'left' }),
                  onClick: async () => {
                    const open = cardPickerFor === c.id
                    setCardPickerFor(open ? -1 : c.id)
                    if (open) return
                    try {
                      const r = await jsonFetch(BASE + '/cards', { cache: 'no-store' })
                      setCardList(r?.cards ?? [])
                    } catch { setCardList([]) }
                  },
                }, (c.cards || []).length ? ((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f39ae028", { p0: (c.cards || []).length, p1: (c.cards || []).map(p => String(p).replace(/^cards\//, '').replace(/\.json$/, '')).join('、').slice(0, 26) }) : ('已绑定 ' + (c.cards || []).length + ' 张：' + (c.cards || []).map(p => String(p).replace(/^cards\//, '').replace(/\.json$/, '')).join('、').slice(0, 26) + '（点击修改）'))) : (globalThis.__dshTavernT?.("imageSettings.2ace8b3f") ?? "点这里选择要绑定的卡片（不选 = 所有卡都能用）")),
              ),
              cardPickerFor === c.id ? h('div', { className: 'dti-people-subsection' },
                h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '8px' } }, (globalThis.__dshTavernT?.("imageSettings.c9f3c9ab") ?? "勾选要绑定的卡片（可多选）")),
                h('div', { style: { maxHeight: '220px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' } },
                  cardList.length
                    ? cardList.map(item => h('label', {
                        key: item.path,
                        style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 10px', borderRadius: '8px', cursor: 'pointer', background: (c.cards || []).includes(item.path) ? 'color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)' : 'transparent' },
                      },
                        h('input', {
                          type: 'checkbox',
                          checked: (c.cards || []).includes(item.path),
                          onChange: (e) => {
                            const set = new Set(c.cards || [])
                            if (e.target.checked) set.add(item.path); else set.delete(item.path)
                            patch(i, { cards: [...set] })
                          },
                        }),
                        h('span', { style: { fontSize: '13px' } }, item.name),
                      ))
                    : h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', padding: '8px' } }, (globalThis.__dshTavernT?.("imageSettings.098effb5") ?? "没有可绑定的卡片")),
                ),
                h('div', { style: { marginTop: '10px', display: 'flex', gap: '8px' } },
                  h('button', { style: Object.assign({}, buttonStyle, { fontSize: '12px' }), onClick: () => patch(i, { cards: [] }) }, (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空")),
                  h('button', { style: Object.assign({}, buttonStyle, { fontSize: '12px' }), onClick: () => setCardPickerFor(-1) }, (globalThis.__dshTavernT?.("common.5d581564") ?? "收起")),
                ),
              ) : null,
              h('details', { className: 'dti-setting-section' },
                settingSummary((globalThis.__dshTavernT?.("imageSettings.8e1742aa") ?? "状态与形态")),
                h('div', { className: 'dti-setting-body' },
                  area((globalThis.__dshTavernT?.("imageSettings.c07ac3c5") ?? "状态与变化"), '', c.continuity, v => patch(i, { continuity: v }), 2),
                  area((globalThis.__dshTavernT?.("imageSettings.9ca323e8") ?? "形态线索"), '', c.formCues || '', v => patch(i, { formCues: v }), 1))),
              )),
            ),
            h('details', { open: true, className: 'dti-content-card dti-setting-section dti-library-card' },
              settingSummary((globalThis.__dshTavernT?.("imageSettings.327de1f8") ?? "角色生图提示词")),
              h('div', { className: 'dti-setting-body' },
                h(LibraryPromptEditor, { key: c.id, record: c, kind: (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"), mode, traitMode: config.traitMode, editable: config.libraryPromptEditing === true,
                  detailsEditable: config.libraryDetailsEditing === true, onChange: changes => patch(i, changes) }))),
            h('details', { className: 'dti-content-card dti-setting-section dti-library-card' },
              settingSummary((globalThis.__dshTavernT?.("imageSettings.29510ef8") ?? "角色服装"), (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.e3a46eb6", { p0: (c.outfits || []).length }) : ((c.outfits || []).length + ' 套'))),
              personalOutfits(c, i))
          )
        }

        function personalOutfits(c, i) {
          const outfits = c.outfits || []
          const mode = config.promptEffectiveFormat
          return h('div', { className: 'dti-setting-body' },
              h('div', { className: 'dti-library-actions dti-outfit-toolbar' },
                h('button', { type: 'button', className: 'dti-secondary', onClick: () => {
                  const outfit = { id: 'o' + Date.now(), name: (globalThis.__dshTavernT?.("common.8d645765") ?? "新服装"), upper: '', lower: '', shoes: '', accessory: '', full: '', back: '', negative: '', enabled: true, default: outfits.length === 0 }
                  patch(i, { outfits: [...outfits, outfit] })
                  setOutfitPick(current => ({ ...current, [c.id]: outfit.id }))
                } }, (globalThis.__dshTavernT?.("imageSettings.27f86ffb") ?? "新增服装")),
                h('button', { type: 'button', className: 'dti-secondary', 'aria-expanded': designMode === 'outfit', disabled: designPanelBusy,
                  onClick: () => {
                    setDesignMode(designMode === 'outfit' ? '' : 'outfit')
                    setDesignBrief('')
                    setDesignNote('')
                    setDesignPreview('')
                    setDesignMediaType('')
                    setDesignName('')
                  } }, (globalThis.__dshTavernT?.("imageSettings.7cf3b981") ?? "生成新服装")),
                h('button', { type: 'button', className: 'dti-secondary', onClick: () => setOutfitCopy(current => current.target === c.id ? { target: '', source: '', picked: [] } : { target: c.id, source: '', picked: [], mode: 'whole', parts: {} }) }, outfitCopy.target === c.id ? (globalThis.__dshTavernT?.("imageSettings.17bf29e3") ?? "收起复制") : (globalThis.__dshTavernT?.("imageSettings.f0ef692c") ?? "从其他角色复制服装"))),
              designPanel(c, true),
              outfitCopy.target === c.id ? outfitCopyPanel(c, i) : null,
              (data.outfits || []).length ? h('div', { className: 'dti-outfit-assign' },
                h('span', { style: S.label }, (globalThis.__dshTavernT?.("imageSettings.83fcb2b8") ?? "可穿通用")),
                (data.outfits || []).map(o => h('label', { key: o.id, style: { fontSize: '12px', marginRight: '10px' } },
                  h('input', { type: 'checkbox', checked: (c.outfitRefs || []).includes(o.id), onChange: e => {
                    const refs = new Set(c.outfitRefs || [])
                    if (e.target.checked) refs.add(o.id); else refs.delete(o.id)
                    patch(i, { outfitRefs: [...refs] })
                  } }),
                  ' ' + (o.name || o.id),
                )),
              ) : null,
              (() => {
                if (!outfits.length) return h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', margin: '8px 0' } }, (globalThis.__dshTavernT?.("imageSettings.09c8c4e0") ?? "还没添加服装，点下面「新增服装」。"))
                const activeId = outfitPick[c.id] && outfits.some((o, j) => String(o.id || j) === outfitPick[c.id]) ? outfitPick[c.id] : String(outfits[0].id || 0)
                const j = outfits.findIndex((o, k) => String(o.id || k) === activeId)
                const o = outfits[j] || outfits[0]
                return h('div', { className: 'dti-outfit-editor' },
                  outfitIdentity({ list: outfits, activeId, onPick: id => setOutfitPick(current => ({ ...current, [c.id]: id })),
                    name: o.name || '', onRename: name => patchOutfit(i, j, { name }),
                    children: [
                      h('label', { key: 'default' }, h('input', { type: 'radio', name: 'default-outfit-' + i, checked: o.default === true, onChange: () => patch(i, { outfits: outfits.map((x, k) => ({ ...x, default: k === j })) }) }), (globalThis.__dshTavernT?.("imageSettings.ae5a4a45") ?? "常穿")),
                      h('label', { key: 'enabled' }, h('input', { type: 'checkbox', checked: o.enabled !== false, onChange: event => patchOutfit(i, j, { enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")),
                      h('button', { key: 'remove', type: 'button', className: 'dti-secondary', 'data-danger': true, onClick: () => {
                        setOutfitPick(current => ({ ...current, [c.id]: '' }))
                        patch(i, { outfits: outfits.filter((_, index) => index !== j) })
                      } }, (globalThis.__dshTavernT?.("imageSettings.ec6b0031") ?? "删除这一套")),
                    ] }),
                    h(LibraryPromptEditor, { key: o.id, record: o, kind: (globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"), mode, editable: config.libraryPromptEditing === true,
                      detailsEditable: config.libraryDetailsEditing === true,
                      onChange: changes => patchOutfit(i, j, changes) }),
                    h('details', { key: 'outfit-extra-' + o.id, className: 'dti-setting-section' },
                      settingSummary((globalThis.__dshTavernT?.("imageSettings.e62c054a") ?? "服装参考图")),
                      h('div', { className: 'dti-setting-body' },
                      h(ReferenceImageEditor, { key: 'outfit-sheet-' + c.id + '-' + o.id, value: o, field: 'characterOutfitImage', consistency: false, noun: (globalThis.__dshTavernT?.("imageSettings.c69abf43") ?? "角色×服装设定图"), lent: lent[c.id]?.outfits?.[o.id] || null,
                        heading: (globalThis.__dshTavernT?.("imageSettings.8a4baaea") ?? "（可选：这个角色穿这套衣服的图；有它时只用它，不再叠加角色图和服装图）"), label: (globalThis.__dshTavernT?.("imageSettings.bb997b2b") ?? "服装「") + (o.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + '」', onChange: changes => patchOutfit(i, j, changes) }),
                      h(ReferenceImageEditor, { key: 'outfit-reference-' + c.id + '-' + o.id, value: o, label: (globalThis.__dshTavernT?.("imageSettings.bb997b2b") ?? "服装「") + (o.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + '」', onChange: changes => patchOutfit(i, j, changes) }))),
                )
              })())
        }
        /**
         * 从另一位角色复制服装到当前角色，两种方式：
         * - 整套：勾一套、几套或全选，复制成新服装（新编号、不抢常穿，同名加「（复制）」）。
         * - 按部位：从一套或几套里勾上衣/下装/鞋袜等部位，拼成一套新服装，或放进当前角色已有的某一套（覆盖或追加）。
         * 复制品都是独立的一份；改完要点「保存人物库」。
         */
        function outfitCopyPanel(c, i) {
          const PARTS = [['upper', (globalThis.__dshTavernT?.("assetPackFigureUi.0a357685") ?? "上衣")], ['upperBack', (globalThis.__dshTavernT?.("common.f2d78a54") ?? "上衣背面")], ['lower', (globalThis.__dshTavernT?.("assetPackFigureUi.84a3ea04") ?? "下装")], ['lowerBack', (globalThis.__dshTavernT?.("common.91683487") ?? "下装背面")], ['shoes', (globalThis.__dshTavernT?.("assetPackFigureUi.8e486741") ?? "鞋袜")], ['accessory', (globalThis.__dshTavernT?.("assetPackFigureUi.004efa60") ?? "配饰")], ['full', (globalThis.__dshTavernT?.("assetPackFigureUi.f0e2bbba") ?? "整体")], ['back', (globalThis.__dshTavernT?.("assetPackFigureUi.2d9ca5c2") ?? "背面")], ['negative', (globalThis.__dshTavernT?.("assetPackFigureUi.1814334f") ?? "负面")]]
          const cp = outfitCopy
          const sources = characters.filter(person => person.id !== c.id && (person.outfits || []).length)
          const source = sources.find(person => person.id === cp.source) || null
          const list = source ? (source.outfits || []) : []
          const mode = cp.mode === 'parts' ? 'parts' : 'whole'
          const set = changes => setOutfitCopy(current => Object.assign({}, current, changes))
          const close = () => setOutfitCopy({ target: '', source: '', picked: [] })
          const own = c.outfits || []
          const small = Object.assign({}, buttonStyle, { fontSize: '12px' })
          const valueOf = (o, key) => String((key === 'upper' ? (o.upper || o.body) : o[key]) || '').trim()

          // —— 整套 ——
          const picked = new Set(cp.picked || [])
          const chosen = list.filter(o => picked.has(o.id))
          const copyWhole = () => {
            if (!chosen.length) return
            patch(i, person => {
              const mine = person.outfits || []
              const names = new Set(mine.map(o => String(o.name || '')))
              const stamp = Date.now()
              const added = chosen.map((o, k) => {
                let name = String(o.name || (globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"))
                while (names.has(name)) name += (globalThis.__dshTavernT?.("imageSettings.0ce31496") ?? "（复制）")
                names.add(name)
                return Object.assign({}, o, { id: 'o' + stamp + k + Math.random().toString(36).slice(2, 6), name, default: mine.length === 0 && k === 0 })
              })
              return { outfits: mine.concat(added) }
            })
            close()
          }

          // —— 按部位 ——
          const parts = cp.parts || {}
          const partOn = (oid, key) => (parts[oid] || []).includes(key)
          const togglePart = (oid, key, on) => {
            const next = new Set(parts[oid] || [])
            if (on) next.add(key); else next.delete(key)
            set({ parts: Object.assign({}, parts, { [oid]: PARTS.map(([k]) => k).filter(k => next.has(k)) }) })
          }
          const setOutfitParts = (o, on) => set({ parts: Object.assign({}, parts, { [o.id]: on ? PARTS.map(([k]) => k).filter(k => valueOf(o, k)) : [] }) })
          // 收集选中的部位：同一部位从几套里都勾了，就按套的顺序用逗号拼起来
          const gathered = {}
          for (const o of list) for (const [key] of PARTS) if (partOn(o.id, key) && valueOf(o, key)) (gathered[key] = gathered[key] || []).push(valueOf(o, key))
          const gatheredKeys = PARTS.map(([k]) => k).filter(k => gathered[k])
          const dest = own.some(o => o.id === cp.dest) ? cp.dest : 'new'
          const merge = cp.merge === 'append' ? 'append' : 'replace'
          const copyParts = () => {
            if (!gatheredKeys.length) return
            const values = {}
            for (const key of gatheredKeys) values[key] = gathered[key].join(', ')
            patch(i, person => {
              const mine = person.outfits || []
              if (dest === 'new') {
                const names = new Set(mine.map(o => String(o.name || '')))
                let name = String(cp.newName || '').trim() || (globalThis.__dshTavernT?.("imageSettings.0299cfc1") ?? "拼搭服装")
                while (names.has(name)) name += (globalThis.__dshTavernT?.("imageSettings.0ce31496") ?? "（复制）")
                const blank = { name, upper: '', lower: '', shoes: '', accessory: '', full: '', back: '', negative: '', enabled: true, default: mine.length === 0 }
                return { outfits: mine.concat([Object.assign(blank, values, { id: 'o' + Date.now() + Math.random().toString(36).slice(2, 6) })]) }
              }
              return { outfits: mine.map(o => {
                if (o.id !== dest) return o
                const next = Object.assign({}, o)
                for (const key of gatheredKeys) {
                  const old = valueOf(o, key)
                  next[key] = merge === 'append' && old ? old + ', ' + values[key] : values[key]
                }
                return next
              }) }
            })
            close()
          }

          const tab = (value, label) => h('button', { style: Object.assign({}, small, mode === value ? { borderColor: '#6aa8ff', color: '#cfe1ff' } : {}), 'aria-pressed': mode === value, onClick: () => set({ mode: value }) }, label)
          return h('div', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.a619efb1") ?? "复制服装"), className: 'dti-people-subsection' },
            h('div', { style: S.row },
              h('span', { style: S.label }, (globalThis.__dshTavernT?.("imageSettings.fb484214") ?? "从谁那里复制")),
              h('select', {
                'aria-label': (globalThis.__dshTavernT?.("imageSettings.07154327") ?? "复制服装的来源角色"),
                value: cp.source,
                style: Object.assign({}, S.input, { maxWidth: '220px' }),
                onChange: e => set({ source: e.target.value, picked: [], parts: {} }),
              }, [h('option', { key: '', value: '', style: { color: 'CanvasText', backgroundColor: 'Canvas' } }, sources.length ? (globalThis.__dshTavernT?.("imageSettings.2150939f") ?? "选择角色") : (globalThis.__dshTavernT?.("imageSettings.d19f8bdd") ?? "没有其他带服装的角色"))].concat(
                sources.map(person => h('option', { key: person.id, value: person.id, style: { color: 'CanvasText', backgroundColor: 'Canvas' } }, (person.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色")) + '（' + (person.outfits || []).length + (globalThis.__dshTavernT?.("imageSettings.4527e231") ?? " 套）"))))),
              tab('whole', (globalThis.__dshTavernT?.("imageSettings.a4dd17ed") ?? "整套复制")),
              tab('parts', (globalThis.__dshTavernT?.("imageSettings.3d0e66bf") ?? "按部位复制")),
            ),
            source && mode === 'whole' ? h('div', null,
              h('div', { style: S.row },
                h('button', { style: small, onClick: () => set({ picked: list.map(o => o.id) }) }, (globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选")),
                h('button', { style: small, onClick: () => set({ picked: [] }) }, (globalThis.__dshTavernT?.("assetPackUi.ba20eba2") ?? "全不选")),
              ),
              h('div', { style: { maxHeight: '240px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '6px' } },
                list.map(o => h('label', { key: o.id, style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', padding: '4px 6px', borderRadius: '6px', cursor: 'pointer', background: picked.has(o.id) ? 'rgba(106,168,255,.14)' : 'transparent' } },
                  h('input', { type: 'checkbox', checked: picked.has(o.id), onChange: e => {
                    const next = new Set(picked)
                    if (e.target.checked) next.add(o.id); else next.delete(o.id)
                    set({ picked: list.filter(x => next.has(x.id)).map(x => x.id) })
                  } }),
                  h('span', null, o.name || (globalThis.__dshTavernT?.("imageSettings.c90481e2") ?? "未命名服装")),
                  h('span', { style: { color: '#9aa3b2' } }, [valueOf(o, 'upper'), valueOf(o, 'lower')].filter(Boolean).join(' / ').slice(0, 60)),
                )),
              ),
              h('div', { style: S.row },
                h('button', { style: buttonStyle, disabled: !chosen.length, onClick: copyWhole }, chosen.length ? (globalThis.__dshTavernT?.("imageSettings.2ec224b1") ?? "复制这 ") + chosen.length + (globalThis.__dshTavernT?.("imageSettings.c105f726") ?? " 套到「") + (c.name || (globalThis.__dshTavernT?.("imageSettings.9723b382") ?? "当前角色")) + '」' : (globalThis.__dshTavernT?.("imageSettings.b9268053") ?? "先勾选要复制的服装")),
              ),
            ) : null,
            source && mode === 'parts' ? h('div', null,
              h('div', { style: { maxHeight: '320px', overflowY: 'auto', marginTop: '6px' } },
                list.map(o => {
                  const filled = PARTS.filter(([k]) => valueOf(o, k))
                  const all = filled.length && filled.every(([k]) => partOn(o.id, k))
                  return h('div', { key: o.id, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.8be1e31e", { p0: o.name || o.id }) : ('部位-' + (o.name || o.id))), style: { padding: '6px', borderTop: '1px solid #3a4150' } },
                    h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600 } },
                      h('input', { type: 'checkbox', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.cdcd561d", { p0: o.name || o.id }) : ('整套部位-' + (o.name || o.id))), checked: Boolean(all), onChange: e => setOutfitParts(o, e.target.checked) }),
                      h('span', null, o.name || (globalThis.__dshTavernT?.("imageSettings.c90481e2") ?? "未命名服装")),
                    ),
                    filled.map(([key, label]) => h('label', { key, style: { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', padding: '2px 0 2px 22px' } },
                      h('input', { type: 'checkbox', 'aria-label': (o.name || o.id) + '-' + label, checked: partOn(o.id, key), onChange: e => togglePart(o.id, key, e.target.checked) }),
                      h('span', { style: { minWidth: '34px', color: '#9aa3b2' } }, label),
                      h('span', null, valueOf(o, key).slice(0, 90)),
                    )),
                  )
                }),
              ),
              h('div', { style: S.row },
                h('span', { style: S.label }, (globalThis.__dshTavernT?.("imageSettings.186b342e") ?? "放到哪里")),
                h('select', {
                  'aria-label': (globalThis.__dshTavernT?.("imageSettings.ef96e278") ?? "部位复制的目标服装"),
                  value: dest,
                  style: Object.assign({}, S.input, { maxWidth: '220px' }),
                  onChange: e => set({ dest: e.target.value }),
                }, [h('option', { key: 'new', value: 'new', style: { color: 'CanvasText', backgroundColor: 'Canvas' } }, (globalThis.__dshTavernT?.("imageSettings.69f8f5fe") ?? "新建一套"))].concat(
                  own.map(o => h('option', { key: o.id, value: o.id, style: { color: 'CanvasText', backgroundColor: 'Canvas' } }, (globalThis.__dshTavernT?.("imageSettings.d8e26ae0") ?? "放进「") + (o.name || (globalThis.__dshTavernT?.("imageSettings.c90481e2") ?? "未命名服装")) + '」')))),
                dest === 'new'
                  ? h('input', { type: 'text', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.e17723f7") ?? "新服装名"), placeholder: (globalThis.__dshTavernT?.("imageSettings.1c186421") ?? "新服装名（默认：拼搭服装）"), value: cp.newName || '', style: Object.assign({}, S.input, { width: '180px' }), onChange: e => set({ newName: e.target.value }) })
                  : h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.f516dba4") ?? "部位合并方式"), value: merge, style: Object.assign({}, S.input, { maxWidth: '200px' }), onChange: e => set({ merge: e.target.value }) },
                      h('option', { value: 'replace', style: { color: 'CanvasText', backgroundColor: 'Canvas' } }, (globalThis.__dshTavernT?.("imageSettings.7f189480") ?? "覆盖这些部位")),
                      h('option', { value: 'append', style: { color: 'CanvasText', backgroundColor: 'Canvas' } }, (globalThis.__dshTavernT?.("imageSettings.aa179c46") ?? "追加在原内容后面"))),
              ),
              h('div', { style: S.row },
                h('button', { style: buttonStyle, disabled: !gatheredKeys.length, onClick: copyParts },
                  gatheredKeys.length ? (globalThis.__dshTavernT?.("imageSettings.c844fa56") ?? "复制 ") + gatheredKeys.length + (globalThis.__dshTavernT?.("imageSettings.a7c7ec0b") ?? " 个部位") + (dest === 'new' ? (globalThis.__dshTavernT?.("imageSettings.02391cf5") ?? "为新服装") : (globalThis.__dshTavernT?.("imageSettings.0829b1b4") ?? "到这套")) : (globalThis.__dshTavernT?.("imageSettings.d48e50d7") ?? "先勾选要复制的部位")),
              ),
            ) : null,
            h('div', { style: { fontSize: '11px', color: '#9aa3b2', marginTop: '6px' } }, (globalThis.__dshTavernT?.("imageSettings.d4f4b592") ?? "复制后是各自独立的一份，改这边不影响原来那位；记得点「保存人物库」")),
          )
        }
        if (focus) {
          const personIndex = characters.findIndex(person => person.id === focus.characterId)
          const person = characters[personIndex]
          const ownOutfit = person?.outfits?.find(outfit => outfit.id === focus.outfitId)
          const sharedOutfit = (data.outfits || []).find(outfit => outfit.id === focus.outfitId)
          const outfit = ownOutfit || sharedOutfit
          const changeOutfit = changes => {
            if (ownOutfit) patchOutfit(personIndex, person.outfits.indexOf(ownOutfit), changes)
            else setLibraryData(current => ({ ...current, outfits: current.outfits.map(item => item.id === outfit.id ? { ...item, ...changes } : item) }))
          }
          return h('div', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.958d469a") ?? "引用人物资料"), style: PROMPT_FIELDS },
            !person && !outfit ? h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imageSettings.40b0ecf1") ?? "先在模块中指定角色或服装，再编辑引用资料。")) : null,
            person ? h('div', null, h('strong', null, person.name),
              h(LibraryPromptEditor, { key: person.id, record: person, kind: (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"), mode: config.promptEffectiveFormat,
                traitMode: config.traitMode, editable: config.libraryPromptEditing === true, detailsEditable: config.libraryDetailsEditing === true,
                onChange: changes => patch(personIndex, changes) })) : null,
            outfit ? h('div', null, h('strong', null, outfit.name),
              h(LibraryPromptEditor, { key: outfit.id, record: outfit, kind: (globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"), mode: config.promptEffectiveFormat,
                editable: config.libraryPromptEditing === true, detailsEditable: config.libraryDetailsEditing === true, onChange: changeOutfit })) : null,
            person || outfit ? h('div', { style: S.row },
              h('button', { type: 'button', style: buttonStyle, disabled: saveState === 'saving', onClick: () => commit(false) }, (globalThis.__dshTavernT?.("imageSettings.153dfc3e") ?? "保存人物资料")),
              h('span', { role: 'status', style: STRUCTURE_MUTED }, libraryDirty.current ? (globalThis.__dshTavernT?.("common.b2680641") ?? "有未保存修改") : saveState === 'saved' ? (globalThis.__dshTavernT?.("imageSettings.dee7d268") ?? "人物资料已保存") : '')) : null)
        }
        function wardrobeSection() {
          const person = characters.find(item => item.id === wardrobeCharacter)
            || characters.find(item => item.outfits?.length) || characters[0]
          return h('section', { className: 'dti-wardrobe', 'aria-label': (globalThis.__dshTavernT?.("common.688a3a60") ?? "服装库") },
            h('header', { className: 'dti-roster-bar dti-library-header' },
              h('h2', null, (globalThis.__dshTavernT?.("common.688a3a60") ?? "服装库"), h('small', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.c5acc44f", { p0: (data.outfits || []).length }) : ((data.outfits || []).length + ' 套通用'))))),
            h('section', { className: 'dti-content-card dti-wardrobe-card dti-shared-outfits', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.38dea941") ?? "通用服装库") },
            h('div', { className: 'dti-card-toolbar' }, h('h3', null, (globalThis.__dshTavernT?.("imageSettings.38dea941") ?? "通用服装库")),
              h('button', { type: 'button', className: 'dti-secondary', onClick: () => {
                const current = dataRef.current
                const outfit = { id: 'of' + Date.now(), name: (globalThis.__dshTavernT?.("imageSettings.14ac7632") ?? "新套装"), upper: '', lower: '', shoes: '', accessory: '', full: '', back: '', negative: '', enabled: true }
                setLibraryData({ ...current, outfits: [...(current.outfits || []), outfit] })
                setLibraryActive(outfit.id)
              } }, (globalThis.__dshTavernT?.("imageSettings.201e6afc") ?? "新增套装"))),
            (() => {
              const list = data.outfits || []
              if (!list.length) return h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', margin: '8px 0' } }, (globalThis.__dshTavernT?.("imageSettings.7e83f9ee") ?? "还没有套装，点下面「新增套装」。"))
              const idx = list.findIndex(item => item.id === libraryActive)
              const o = list[idx]
              const browser = h('ul', { className: 'dti-wardrobe-collection' }, list.map(item =>
                h('li', { key: item.id }, h('button', { type: 'button', className: 'dti-wardrobe-item',
                  'aria-expanded': item.id === libraryActive, onClick: () => setLibraryActive(item.id === libraryActive ? '' : item.id) },
                  galleryIcon('shirt', 'M8 4 4 6l-2 5 4 2 1-2v9h10v-9l1 2 4-2-2-5-4-2a4 4 0 0 1-8 0Z'),
                  h('span', null, item.name || (globalThis.__dshTavernT?.("imageSettings.f4e468e3") ?? "未命名套装")),
                  item.enabled === false ? h('small', null, (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用")) : null, settingChevron()))))
              if (!o) return browser
              const patchLib = (changes) => {
                const current = dataRef.current
                const next = (current.outfits || []).map(item => item.id === o.id ? Object.assign({}, item, changes) : item)
                setLibraryData(Object.assign({}, current, { outfits: next }))
              }
              return h(React.Fragment, null, browser, h('div', { className: 'dti-outfit-editor dti-shared-editor' },
                h('div', { className: 'dti-card-toolbar dti-outfit-edit-head' },
                  promptField((globalThis.__dshTavernT?.("imageSettings.a4cb3808") ?? "套装名"), h('input', { style: S.input, value: o.name || '', onChange: event => patchLib({ name: event.target.value }) })),
                  h('label', null, h('input', { type: 'checkbox', checked: o.enabled !== false, onChange: event => patchLib({ enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")),
                  h('button', { type: 'button', className: 'dti-secondary', 'data-danger': true, onClick: () => {
                    setLibraryActive('')
                    setLibraryData(current => ({ ...current, outfits: current.outfits.filter(item => item.id !== o.id) }))
                  } }, (globalThis.__dshTavernT?.("imageSettings.ec6b0031") ?? "删除这一套"))),
                  h(LibraryPromptEditor, { key: o.id, record: o, kind: (globalThis.__dshTavernT?.("imageSettings.8c031fc1") ?? "通用服装"), mode: config.promptEffectiveFormat, editable: config.libraryPromptEditing === true,
                    detailsEditable: config.libraryDetailsEditing === true,
                    onChange: patchLib }),
                  h('details', { key: 'shared-extra-' + o.id, className: 'dti-setting-section' },
                    settingSummary((globalThis.__dshTavernT?.("imageSettings.20fb4b3d") ?? "通用服装参考图")),
                    h('div', { className: 'dti-setting-body' },
                      h(ReferenceImageEditor, { value: o, label: (globalThis.__dshTavernT?.("imageSettings.e4870808") ?? "通用服装「") + (o.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + '」', onChange: patchLib })))))
            })()),
            h('details', { className: 'dti-content-card dti-setting-section dti-library-card' },
              settingSummary((globalThis.__dshTavernT?.("imageSettings.29510ef8") ?? "角色服装"), person ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.e3a46eb6", { p0: (person.outfits || []).length }) : ((person.outfits || []).length + ' 套')) : (globalThis.__dshTavernT?.("imageSettings.90270d58") ?? "0 套")),
              h('div', { className: 'dti-setting-body' },
                characters.length ? promptField((globalThis.__dshTavernT?.("imageSettings.7bbd19da") ?? "所属角色"), h('select', { value: person.id, style: S.input, disabled: designPanelBusy, onChange: event => {
                  setWardrobeCharacter(event.target.value)
                  setDesignMode('')
                } },
                  characters.map(item => h('option', { key: item.id, value: item.id }, item.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色"))))) : null,
                person ? personalOutfits(person, characters.indexOf(person)) : h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imageSettings.45aeb515") ?? "人物库还没有角色。")))),
          )
        }

        return h('div', { className: 'dti-people' },
          h('div', { className: 'dti-roster-panel' },
            h('header', { className: 'dti-roster-bar dti-library-header' },
              h('h2', null, activeCharacter ? activeCharacter.name || (globalThis.__dshTavernT?.("imageSettings.702e1c50") ?? "未命名角色") : (globalThis.__dshTavernT?.("imageSettings.afa5b664") ?? "人物与服装"),
                !activeCharacter ? h('small', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.5875a698", { p0: characters.length }) : (characters.length + ' 位'))) : null),
              h('div', { className: 'dti-library-actions' },
                activeCharacter ? h('button', { type: 'button', className: 'dti-secondary', disabled: designPanelBusy,
                onClick: () => { peopleLaunch.current = null; setPeopleActiveId(''); setDesignMode('') } }, (globalThis.__dshTavernT?.("imageSettings.13e491d4") ?? "返回概览"))
                  : h('button', { type: 'button', className: 'dti-secondary', onClick: addCharacter }, (globalThis.__dshTavernT?.("imageSettings.ee947542") ?? "新增角色")),
                !activeCharacter ? h('button', { type: 'button', className: 'dti-secondary dti-roster-batch', 'aria-expanded': peopleBatchOpen,
                  onClick: () => setPeopleBatchOpen(open => !open) }, peopleBatchOpen ? (globalThis.__dshTavernT?.("imageSettings.af499efb") ?? "收起批量编辑") : (globalThis.__dshTavernT?.("imageSettings.11f6156c") ?? "批量编辑")) : null,
                !activeCharacter ? h('button', { type: 'button', className: 'dti-secondary dti-library-utility', 'aria-expanded': peopleTidyOpen,
                  onClick: () => setPeopleTidyOpen(open => !open) }, (globalThis.__dshTavernT?.("imageSettings.eb185dc6") ?? "整理人物")) : null,
                h('button', { type: 'button', className: 'dti-secondary dti-library-utility', 'aria-expanded': Boolean(designMode), disabled: designPanelBusy,
                  onClick: () => {
                    setDesignMode(designMode ? '' : activeCharacter ? 'edit' : 'new')
                    setDesignBrief('')
                    setDesignNote('')
                    setDesignPreview('')
                    setDesignMediaType('')
                    setDesignName('')
                  } }, (globalThis.__dshTavernT?.("imageSettings.1895dc13") ?? "Agent 角色工具")),
                libraryDirty.current && libraryDraft.canUndo ? h('button', { type: 'button', className: 'dti-secondary', disabled: saveState === 'saving',
                  onClick: undoLibraryEdit }, (globalThis.__dshTavernT?.("imageSettings.undoCharacterEdit") ?? "撤销人物修改")) : null,
                (libraryConflict || libraryDirty.current) ? h('button', { type: 'button', style: buttonStyle, disabled: saveState === 'saving',
                  onClick: reloadLibrary }, libraryConflict ? (globalThis.__dshTavernT?.("imageSettings.2849d6bf") ?? "重新载入最新人物库")
                    : (globalThis.__dshTavernT?.("imageSettings.discardCharacterDraft") ?? "放弃人物草稿")) : null,
                h('button', { type: 'button', className: 'dti-primary', disabled: saveState === 'saving',
                  onClick: () => commit(false) }, saveState === 'saving' ? (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") : (globalThis.__dshTavernT?.("imageSettings.a138e120") ?? "保存人物库")))),
            designPanel(),
            activeCharacter ? characterBlock(activeCharacter, activeIndex) : h(React.Fragment, null,
              batchPanel(),
              h('section', { className: 'dti-roster-browser', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.368ab604") ?? "浏览人物") }, peoplePicker()),
              peopleTidyOpen ? h('div', { className: 'dti-content-card dti-wardrobe-card' }, tidyPanel()) : null,
              wardrobeSection()),
            h(CharacterDesignWorldbook, {
              initialFormat: config.designPromptMode === 'tags' ? 'tags' : config.designPromptMode === 'chinese' ? 'natural' : data.worldbookFormat,
              selection: config.characterWorldbookBookId, save, providers: data.imageProviders || [],
            }),
            h('div', { role: 'status', className: 'dti-library-save-state', style: STRUCTURE_MUTED }, saveState.startsWith('failed') ? (globalThis.__dshTavernT?.("imageSettings.18b4e26f") ?? "保存失败，请重试")
              : libraryDirty.current ? (globalThis.__dshTavernT?.("common.b2680641") ?? "有未保存修改") : saveState === 'saved' ? (globalThis.__dshTavernT?.("imageSettings.7587c075") ?? "人物库已保存") : '')),
        )
      }
      /** 把全部数据导出成一个 JSON 文件（六份数据，含渠道配置） */
      async function exportAllData() {
        try {
          setNote((globalThis.__dshTavernT?.("imageSettings.ad63ce63") ?? "正在打包数据…"))
          const r = await post('/export-all', {})
          if (!r?.ok || !r.bundle) throw new Error(r?.error || (globalThis.__dshTavernT?.("imageSettings.67533812") ?? "导出失败"))
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
          const url = URL.createObjectURL(new Blob([JSON.stringify(r.bundle, null, 2)], { type: 'application/json' }))
          const link = document.createElement('a')
          link.href = url
          link.download = 'dsh-tavern-image-' + stamp + '.json'
          link.click()
          URL.revokeObjectURL(url)
          const c = r.bundle.counts || {}
          const msg = (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.cf795070", { p0: c.characters || 0, p1: c.outfits || 0, p2: c.worldbook || 0, p3: c.worldbookOutfits || 0 }) : ('已导出：角色 ' + (c.characters || 0) + ' 个、服装 ' + (c.outfits || 0) + ' 套、规则 ' + (c.worldbook || 0) + ' 条、服装规则 ' + (c.worldbookOutfits || 0) + ' 条'))
          setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f6f08da9", { p0: msg }) : (msg + '（图片本体不在包里）')))
          if (typeof showToast === 'function') showToast(msg)
        } catch (error) {
          const msg = (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6bf67c5f", { p0: error?.message ?? error }) : ('导出失败：' + (error?.message ?? error)))
          setNote(msg)
          if (typeof showToast === 'function') showToast(msg, 'fail')
        }
      }

      /** 选一个备份 JSON 导入，写回六份数据（不碰任何代码） */
      async function importAllData() {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = 'application/json,.json'
        input.onchange = async () => {
          const file = input.files && input.files[0]
          if (!file) return
          if (!confirm((globalThis.__dshTavernT?.("imageSettings.1b1510e3") ?? "导入会用备份里的数据覆盖当前的角色库、两本世界书、渠道配置与历史记录。\n当前数据会先自动备份一份。要继续吗？"))) return
          try {
            setNote((globalThis.__dshTavernT?.("common.cd74f096") ?? "正在导入…"))
            const text = await file.text()
            let bundle = null
            try { bundle = JSON.parse(text) } catch { throw new Error((globalThis.__dshTavernT?.("imageSettings.aca8da8b") ?? "文件不是合法 JSON")) }
            const r = await post('/import-all', { bundle })
            if (!r?.ok) throw new Error(r?.error || r?.refused || (globalThis.__dshTavernT?.("imageSettings.a01a8d53") ?? "导入失败"))
            if (r?.state) receiveState(r.state)
            const msg = (globalThis.__dshTavernT?.("imageSettings.f40611a9") ?? "已导入：") + (r.written || []).join('、') + (r.skipped && r.skipped.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.edbd6ebe", { p0: r.skipped.join('、') }) : ('（跳过：' + r.skipped.join('、') + '）')) : '')
            setNote(msg + (r.note ? '。' + r.note : ''))
            if (typeof showToast === 'function') showToast(msg)
            const fresh = await post('/state', {}).catch(() => null)
            if (fresh) receiveState(fresh)
          } catch (error) {
            const msg = (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: error?.message ?? error }) : ('导入失败：' + (error?.message ?? error)))
            setNote(msg)
            if (typeof showToast === 'function') showToast(msg, 'fail')
          }
        }
        input.click()
      }

      /** 工作流：导入、查看、LoRA 管理。 */
      function workflowCard() {
        const list = data.workflows || []
        const legacySelection = config.promptSystem === 'worldbook'
        // 判定"读到的详情是不是当前这张"：file 或 id 任一匹配即可（file 由前端补进来）
        const detail = (wfDetail && (String(wfDetail.file ?? '') === String(wfOpen) || String(wfDetail.__id ?? '') === String(wfOpen))) ? wfDetail : null

        async function openWorkflow(file, force = false) {
          if (!force && wfOpen === file) { setWfOpen(''); setWfDetail(null); return }
          setWfOpen(file); setWfDetail(null); setWfNote((globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))
          try {
            const r = await post('/workflow-bindings', { file })
            if (!r?.ok) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f0a9e088", { p0: r?.error || '' }) : ('读失败：' + (r?.error || '')))); return }
            // 工作流对象本身没有 file 字段，判定"读的是哪张"要靠它，补进来
            setWfDetail(Object.assign({}, r.workflow, { file, fields: r.fields || [], loraOrderPairs: r.loraOrderPairs || [] }))
            setWfNote('')
            // 读出这张工作流的可编辑参数（失败要把原因显示出来，不能静默）
            const baseName = String(file).split(/[\\/]/).pop()
            try {
              const v = await post('/workflow-values', { file: baseName })
              if (v?.ok) setWfValues(Object.assign({}, v.values, { __file: baseName }))
              else setWfValues({ __file: baseName, __error: String(v?.error || (globalThis.__dshTavernT?.("imageSettings.6add7de7") ?? "接口没返回数据")) })
            } catch (e) {
              setWfValues({ __file: baseName, __error: String(e?.message ?? e) })
            }
            // 顺手把 ComfyUI 的 LoRA 名单拉一次，展开后下拉框直接可选
            jsonFetch(BASE + '/loras-available', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
              .then(x => { if (x?.ok && (x.loras || []).length) setLoraList(x.loras) })
              .catch(() => {})
          } catch (e) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f0a9e088", { p0: e?.message ?? e }) : ('读失败：' + (e?.message ?? e)))) }
        }

        function patchLora(lora, patch) {
          if (!detail) return
          const file = detail.file
          const key = imageLoraKey(lora)
          setWfDetail(current => current?.file !== file ? current : { ...current, bindings: { ...current.bindings,
            loras: (current.bindings?.loras || []).map(item => imageLoraKey(item) === key ? { ...item, ...patch } : item) } })
          const write = async () => {
            try {
              await post('/workflow-bindings', { file, patch: { loras: [{ node: lora.node, slot: lora.slot, ...patch }] } })
              setWfNote((globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"))
            } catch (error) {
              setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.62647596", { p0: error?.message ?? error }) : ('LoRA 保存失败：' + (error?.message ?? error))))
              throw error
            }
          }
          loraWrites.current = loraWrites.current.catch(() => {}).then(write)
          loraWrites.current.catch(() => {})
        }

        function moveLora(from, to) {
          const file = detail.file
          const keys = detail.bindings.loras.map(imageLoraKey)
          const swaps = []
          const step = Math.sign(to - from)
          for (let index = from; index !== to; index += step) swaps.push([keys[index], keys[index + step]])
          const write = async () => {
            try {
              const result = await post('/workflow-bindings', { file, patch: { loraSwaps: swaps } })
              setWfDetail(current => current?.file !== file ? current : { ...result.workflow, file, loraOrderPairs: result.loraOrderPairs })
              setWfNote((globalThis.__dshTavernT?.("imageSettings.d1ca8dc6") ?? "已调整 LoRA 顺序"))
            } catch (error) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.11e4629d", { p0: error?.message ?? error }) : ('排序失败：' + (error?.message ?? error)))); return false }
          }
          loraWrites.current = loraWrites.current.then(write, write)
          return loraWrites.current
        }

        /** 保存简单编辑的参数值。 */
        async function saveWfValues() {
          if (!wfValues) return
          const v = wfValues
          const payload = {}
          if (v.positive !== undefined) payload.positive = String(v.positive)
          if (v.negative !== undefined) payload.negative = String(v.negative)
          const w = Number(v.width), hgt = Number(v.height), st = Number(v.steps), cf = Number(v.cfg)
          if (v.widthEdited && Number.isFinite(w) && w > 0) payload.width = w
          if (v.heightEdited && Number.isFinite(hgt) && hgt > 0) payload.height = hgt
          if (Number.isFinite(st)) payload.steps = st
          if (Number.isFinite(cf)) payload.cfg = cf
          if (v.model !== undefined) payload.model = String(v.model)
          try {
            const r = await post('/workflow-values', { file: v.__file, values: payload })
            if (!r?.ok) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: r?.error || '' }) : ('保存失败：' + (r?.error || '')))); return }
            setWfValues(current => current === v ? { ...current, widthEdited: false, heightEdited: false } : current)
            setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.1389ed8b", { p0: (r.changed || []).join('、') }) : ('✓ 已保存（' + (r.changed || []).join('、') + '）')))
            if (typeof showToast === 'function') showToast((globalThis.__dshTavernT?.("imageSettings.d50b81db") ?? "工作流参数已保存"))
            const st2 = await jsonFetch(BASE + '/state', { cache: 'no-store' }).catch(() => null)
            if (st2) receiveState(st2)
          } catch (e) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: e?.message ?? e }) : ('保存失败：' + (e?.message ?? e)))) }
        }

        /** 试跑一张：真正调 ComfyUI 跑一次，这是"能不能用"最直接的验证。 */
        async function testWorkflow(wf) {
          setWfTestNote((globalThis.__dshTavernT?.("imageSettings.83c9c971") ?? "正在跑…（大约 10~60 秒）"))
          setWfTestJob('')
          try {
            const r = await post('/workflow-test', { file: wf.file, id: wf.id })
            if (!r?.ok) { setWfTestNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.61a520cd", { p0: r?.error || '' }) : ('✗ 跑不了：' + (r?.error || '')))); return }
            setWfTestJob(r.jobId)
            setWfTestNote((globalThis.__dshTavernT?.("imageSettings.a806232e") ?? "已提交，正在等出图…"))
            // 轮询到出图为止
            const t0 = Date.now()
            while (Date.now() - t0 < 180000) {
              await new Promise(res => setTimeout(res, 2500))
              const s = await jsonFetch(BASE + '/jobs?id=' + encodeURIComponent(r.jobId), { cache: 'no-store' }).catch(() => null)
              const st = s?.job?.status
              if (st === 'done') {
                setWfTestNote((globalThis.__dshTavernT?.("imageSettings.713bcbf9") ?? "✓ 这张工作流可用！"))
                if (typeof showToast === 'function') showToast((globalThis.__dshTavernT?.("imageSettings.8f461dfa") ?? "✓ 工作流可用，已出图"))
                if (typeof openImageOverlay === 'function') openImageOverlay({ open: true, jobIds: [r.jobId], note: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f5efcf4c", { p0: wf.label || wf.id }) : ('试跑：' + (wf.label || wf.id))), working: false })
                break
              }
              if (st === 'failed') { setWfTestNote((globalThis.__dshTavernT?.("imageSettings.ddabeef7") ?? "✗ 出图失败：") + String(s?.job?.error || (globalThis.__dshTavernT?.("common.b98c9d9d") ?? "未知原因")).slice(0, 300)); return }
              setWfTestNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f129e25b", { p0: String(s?.job?.percent ?? '') }) : ('正在画… ' + String(s?.job?.percent ?? '') + '%')))
            }
          } catch (e) { setWfTestNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.2acb4c33", { p0: e?.message ?? e }) : ('✗ 出错：' + (e?.message ?? e)))) }
        }

        async function readComfyWorkflows() {
          setWfReading(true)
          try {
            const [scan, loras] = await Promise.allSettled([post('/reload', {}), post('/loras-available', {})])
            if (scan.status === 'fulfilled' && scan.value?.state) receiveState(scan.value.state)
            if (loras.status === 'fulfilled' && loras.value?.ok) setLoraList(loras.value.loras || [])
            const loaded = scan.status === 'fulfilled' && Boolean(scan.value?.state)
            const connected = loras.status === 'fulfilled' && loras.value?.ok
            setWfNote(loaded ? (connected ? (globalThis.__dshTavernT?.("imageSettings.2efd0ccb") ?? "已读取工作流及 LoRA") : (globalThis.__dshTavernT?.("imageSettings.10b38b6e") ?? "已读取本地工作流，ComfyUI 未连接")) : (globalThis.__dshTavernT?.("imageSettings.8aaff831") ?? "读取工作流失败"))
          } finally { setWfReading(false) }
        }

        async function previewImport(text, filename) {
          if (wfImportBusy) return
          setWfImportBusy(true)
          setWfImportPreview(null)
          try {
            const payload = JSON.parse(text)
            const result = await post('/workflow-import', { workflow: payload, filename, preview: true })
            setWfImportPreview({ ...result, payload })
            setWfNote('')
          } catch (error) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.5a6dfee5", { p0: error?.message ?? error }) : ('预检失败：' + (error?.message ?? error)))) }
          finally { setWfImportBusy(false) }
        }

        async function doImport() {
          if (wfImportBusy || !wfImportPreview?.outputNode) return
          setWfImportBusy(true)
          try {
            const r = await post('/workflow-import', { workflow: wfImportPreview.payload, name: wfImportPreview.name, outputNode: wfImportPreview.outputNode })
            setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.175217e3", { p0: r.name }) : ('已导入《' + r.name + '》')))
            setWfImportOpen(false); setWfPaste(''); setWfImportPreview(null)
            const state = await jsonFetch(BASE + '/state', { cache: 'no-store' }).catch(() => null)
            if (state) receiveState(state)
          } catch (error) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: error?.message ?? error }) : ('导入失败：' + (error?.message ?? error)))) }
          finally { setWfImportBusy(false) }
        }
        async function pickWfFile(event) {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          try { const text = await file.text(); setWfPaste(text); await previewImport(text, file.name) }
          catch { setWfNote((globalThis.__dshTavernT?.("imageSettings.2fbccd80") ?? "读文件失败")) }
        }

        const ta = Object.assign({}, S.input, { width: '100%', minHeight: '110px', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '11px', lineHeight: '1.5', resize: 'vertical', boxSizing: 'border-box' })

        const currentWorkflow = legacySelection
          ? list.find(wf => wf.current) || list.find(wf => !wf.error && wf.enabled !== false)
          : null

        return h('section', { 'aria-label': (globalThis.__dshTavernT?.("common.8bfd8da0") ?? "ComfyUI 工作流") },
          h('div', { className: 'dti-workflow-toolbar' },
            h('button', { type: 'button', 'aria-expanded': wfImportOpen, onClick: () => setWfImportOpen(value => !value) }, (globalThis.__dshTavernT?.("imageSettings.b3a92e14") ?? "导入工作流")),
            h('button', { type: 'button', disabled: wfReading, onClick: readComfyWorkflows }, wfReading ? (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…") : (globalThis.__dshTavernT?.("imageSettings.031fc61d") ?? "读取 ComfyUI"))),
          wfNote ? h('div', { role: 'status', className: 'dti-status-chip', 'data-tone': /失败|未连接/.test(wfNote) ? 'warning' : 'success' }, wfNote) : null,
          (config.comfyMode === 'simple' || data.configurationWarning) ? h('div', { className: 'dti-workflow-toolbar' },
            h('span', { role: 'status', className: 'dti-status-chip', 'data-tone': 'warning' }, data.configurationWarning || (globalThis.__dshTavernT?.("imageSettings.1687aecc") ?? "请选择完整工作流")),
            h('button', { type: 'button', disabled: !list.some(wf => !wf.error && wf.enabled !== false), onClick: async () => {
              const chosen = list.find(wf => wf.current && !wf.error && wf.enabled !== false) || list.find(wf => !wf.error && wf.enabled !== false)
              if (chosen) await save({ comfyMode: 'workflow', defaultWorkflow: chosen.id })
            } }, (globalThis.__dshTavernT?.("imageSettings.d915ad5d") ?? "启用工作流"))) : null,

          wfImportOpen ? h('div', { style: { marginTop: '10px', padding: '12px', borderRadius: '10px', background: 'color-mix(in srgb, var(--dsw-alias-label-tertiary) 3%, transparent)', border: '1px solid color-mix(in srgb, var(--dsw-alias-label-tertiary) 22%, transparent)' } },
            h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '8px' } },
              (globalThis.__dshTavernT?.("imageSettings.b9510e40") ?? "在 ComfyUI 里用「工作流 → 导出（API）」，或用 Save (API Format) 得到 JSON；也可以直接把 JSON 粘在下面。")),
            h('div', { style: S.row },
              h('label', { style: { padding: '6px 14px', fontSize: '12px', borderRadius: '8px', border: '1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 60%, transparent)', color: 'var(--dsw-alias-brand-primary)', cursor: 'pointer', background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent)' } },
                (globalThis.__dshTavernT?.("imageSettings.2cec8cc7") ?? "📁 选 JSON 文件"),
                h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: pickWfFile }),
              ),
            ),
            h('textarea', { value: wfPaste, placeholder: (globalThis.__dshTavernT?.("imageSettings.904ec1b3") ?? "粘贴 ComfyUI 的 API 格式 JSON…"), style: Object.assign({}, ta, { marginTop: '8px' }), onChange: e => { setWfPaste(e.target.value); setWfImportPreview(null) } }),
            h('div', { style: Object.assign({}, S.row, { marginTop: '8px' }) },
              h('button', { type: 'button', style: buttonStyle, disabled: wfImportBusy || !wfPaste.trim(), onClick: () => previewImport(wfPaste) }, (globalThis.__dshTavernT?.("imageSettings.8652f528") ?? "解析预览")),
              h('button', { type: 'button', style: buttonStyle, onClick: () => { setWfPaste(''); setWfNote(''); setWfImportPreview(null) } }, (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空")),
            ),
            wfImportPreview ? h('section', { style: S.card, 'aria-label': (globalThis.__dshTavernT?.("imageSettings.7096ff00") ?? "工作流导入预检") },
              promptField((globalThis.__dshTavernT?.("imageSettings.2c447fbe") ?? "工作流名称"), h('input', { style: S.input, 'aria-label': (globalThis.__dshTavernT?.("imageSettings.2c447fbe") ?? "工作流名称"), value: wfImportPreview.name,
                maxLength: 80, disabled: wfImportBusy, onChange: event => setWfImportPreview(value => ({ ...value, name: event.target.value })) })),
              h('div', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.d82a7c54", { p0: wfImportPreview.nodes }) : (wfImportPreview.nodes + ' 个节点'))),
              h('dl', null, [['positive', (globalThis.__dshTavernT?.("common.70c21950") ?? "正面")], ['negative', (globalThis.__dshTavernT?.("assetPackFigureUi.1814334f") ?? "负面")], ['size', (globalThis.__dshTavernT?.("imageSettings.94a6711f") ?? "尺寸")], ['seed', (globalThis.__dshTavernT?.("common.49e80966") ?? "种子")], ['loras', 'LoRA']].map(([key, label]) =>
                h('div', { key, style: S.row }, h('dt', null, label),
                  h('dd', { style: { margin: 0 } }, (wfImportPreview.bindings?.[key] || []).map(item => item.node + ' · ' + (item.name || item.input)).join('、') || (globalThis.__dshTavernT?.("imageSettings.face982a") ?? "未识别"))))),
              promptField((globalThis.__dshTavernT?.("imageSettings.96fd5142") ?? "图片输出节点"), h('select', { style: S.input, 'aria-label': (globalThis.__dshTavernT?.("imageSettings.96fd5142") ?? "图片输出节点"), value: wfImportPreview.outputNode || '',
                onChange: event => setWfImportPreview(value => ({ ...value, outputNode: event.target.value })) },
                h('option', { value: '' }, (globalThis.__dshTavernT?.("imageSettings.57b62ee1") ?? "选择输出节点")),
                wfImportPreview.outputs?.map(item => h('option', { key: item.id, value: item.id }, item.id + ' · ' + item.label)))),
              h('button', { type: 'button', style: S.tab(true), disabled: wfImportBusy || !wfImportPreview.outputNode ||
                (!wfImportPreview.bindings?.positive?.length && !wfImportPreview.hasImageInput), onClick: doImport }, (globalThis.__dshTavernT?.("transfer.de6433b7") ?? "确认导入"))) : null,
          ) : null,

          h('div', { className: 'dti-workflow-list' },
            list.length ? list.map(wf => {
              const isOpen = String(wf.file ?? '') === String(wfOpen)
              const isCurrent = currentWorkflow?.id === wf.id
              const name = wf.label || wf.id || (globalThis.__dshTavernT?.("imageSettings.76482704") ?? "未命名工作流")
              return h('div', { key: wf.id },
                h('button', { type: 'button', className: 'dti-workflow-row' + (isCurrent ? ' dti-selected-row' : ''),
                  'aria-expanded': isOpen, onClick: () => openWorkflow(wf.file) },
                  h('span', { className: 'dti-workflow-name' }, name),
                  wf.error ? h('span', { className: 'dti-status-chip', 'data-tone': 'error' }, (globalThis.__dshTavernT?.("common.beff4a1c") ?? "不可用")) : null,
                  isCurrent ? h('span', { className: 'dti-status-chip', 'data-tone': 'success' }, (globalThis.__dshTavernT?.("imageSettings.dbf3ab71") ?? "当前工作流")) : null,
                  settingChevron()),
                isOpen ? h('div', { className: 'dti-setting-body' },
                  h('div', { className: 'dti-workflow-row-actions' },
                    h('button', { type: 'button', className: 'dti-primary', onClick: () => setWfGraphFile(wf.file) }, (globalThis.__dshTavernT?.("imageSettings.38eb9bc2") ?? "打开节点图")),
                    detail ? h('button', { type: 'button', onClick: () => testWorkflow(wf) }, (globalThis.__dshTavernT?.("imageSettings.084b5dd1") ?? "试跑一张")) : null,
                    wfTestNote ? h('span', { role: 'status', className: 'dti-status-chip',
                      'data-tone': /✗/.test(wfTestNote) ? 'error' : /✓/.test(wfTestNote) ? 'success' : 'neutral' }, wfTestNote) : null),
                  h('div', { className: 'dti-workflow-row-actions dti-workflow-manage', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.6814f0d2") ?? "管理工作流") },
                      legacySelection && !wf.current ? h('button', { type: 'button', disabled: Boolean(wf.error) || wf.enabled === false,
                        onClick: () => save({ defaultWorkflow: wf.id, lockWorkflow: true }) }, (globalThis.__dshTavernT?.("common.536a009a") ?? "设为默认")) : null,
                      h('button', { type: 'button', onClick: async () => {
                        const label = prompt((globalThis.__dshTavernT?.("imageSettings.2c447fbe") ?? "工作流名称"), name)
                        if (label === null) return
                        try {
                          const r = await post('/workflow', { id: wf.id, label: String(label).slice(0, 80) })
                          if (r?.state) receiveState(r.state)
                        } catch (error) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.c362d5c7", { p0: error?.message ?? error }) : ('改名失败：' + (error?.message ?? error)))) }
                      } }, (globalThis.__dshTavernT?.("worldbookDetail.4d913176") ?? "改名")),
                      h('button', { type: 'button', onClick: async () => {
                        if (!confirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.2634c01a", { p0: name }) : ('删除「' + name + '」及其工作流文件？')))) return
                        try {
                          const r = await post('/workflow', { id: wf.id, remove: true })
                          if (r?.state) receiveState(r.state)
                          setWfOpen('')
                        } catch (error) { setWfNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9eaf5841", { p0: error?.message ?? error }) : ('删除失败：' + (error?.message ?? error)))) }
                      } }, (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除")),
                      legacySelection && isCurrent ? h('label', { style: S.row },
                        h('input', { type: 'checkbox', checked: Boolean(config.lockWorkflow), onChange: event => save({ lockWorkflow: event.target.checked }) }),
                        (globalThis.__dshTavernT?.("imageSettings.7e69f5c7") ?? "锁定工作流")) : null),
                  wf.error ? h('p', { role: 'status', className: 'dti-status-chip', 'data-tone': 'error' }, wf.error) : null,
                  !detail ? h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…")) : h(React.Fragment, null,
                    h('div', { className: 'dti-workflow-meta' },
                      h('span', null, (globalThis.__dshTavernT?.("imageSettings.561a750c") ?? "输出节点 ") + (detail.outputNode || (globalThis.__dshTavernT?.("common.8c577dc7") ?? "未指定"))),
                      h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.7bde35b9", { p0: detail.bindings?.positive?.length ?? 0 }) : ('正面 ' + (detail.bindings?.positive?.length ?? 0)))),
                      h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.d2009d9c", { p0: detail.bindings?.negative?.length ?? 0 }) : ('负面 ' + (detail.bindings?.negative?.length ?? 0)))),
                      h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.426b1578", { p0: detail.bindings?.size?.length ?? 0 }) : ('尺寸 ' + (detail.bindings?.size?.length ?? 0)))),
                      h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.3f7d832e", { p0: detail.bindings?.steps?.length ?? 0 }) : ('步数 ' + (detail.bindings?.steps?.length ?? 0))))),
                    workflowParameters(detail)),

                ) : null,
              )
            }) : h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imageSettings.97a018c8") ?? "暂无工作流")),
          ),
        )

        function workflowParameters(detail) {
          const loras = detail.bindings?.loras || []
          function compatibleRange(from, to) {
            const start = Math.min(from, to), end = Math.max(from, to)
            return loras.slice(start, end).every((lora, offset) => {
              const first = imageLoraKey(lora), next = imageLoraKey(loras[start + offset + 1])
              return detail.loraOrderPairs?.some(([a, b]) => a === first && b === next)
            })
          }
          return h(React.Fragment, null,
            h('details', { className: 'dti-setting-section' }, settingSummary((globalThis.__dshTavernT?.("imageSettings.9dfb9c07") ?? "快捷参数")),
            // 简单编辑：直接改参数值（不用理解节点）
            wfValues && !wfValues.__error ? h('div', { className: 'dti-workflow-options' },
              h('div', { style: Object.assign({}, S.row, { alignItems: 'flex-start' }) },
                h('span', { style: Object.assign({}, S.label, { minWidth: '74px', paddingTop: '6px' }) }, (globalThis.__dshTavernT?.("common.dee4af59") ?? "正面提示词")),
                h('textarea', {
                  value: wfValues.positive ?? '', style: Object.assign({}, S.input, { flex: 1, minWidth: '200px', minHeight: '54px', fontSize: '12px', fontFamily: 'ui-monospace, Consolas, monospace', resize: 'vertical', boxSizing: 'border-box' }),
                  onChange: e => setWfValues(Object.assign({}, wfValues, { positive: e.target.value })),
                }),
              ),
              h('div', { style: Object.assign({}, S.row, { alignItems: 'flex-start' }) },
                h('span', { style: Object.assign({}, S.label, { minWidth: '74px', paddingTop: '6px' }) }, (globalThis.__dshTavernT?.("common.0abf4d86") ?? "负面提示词")),
                h('textarea', {
                  value: wfValues.negative ?? '', style: Object.assign({}, S.input, { flex: 1, minWidth: '200px', minHeight: '54px', fontSize: '12px', fontFamily: 'ui-monospace, Consolas, monospace', resize: 'vertical', boxSizing: 'border-box' }),
                  onChange: e => setWfValues(Object.assign({}, wfValues, { negative: e.target.value })),
                }),
              ),
              h('div', { style: S.row },
                h('span', { style: Object.assign({}, S.label, { minWidth: '74px' }) }, (globalThis.__dshTavernT?.("imageSettings.94a6711f") ?? "尺寸")),
                h('input', { type: 'number', value: wfValues.width ?? '', placeholder: (globalThis.__dshTavernT?.("imageSettings.6395f44b") ?? "宽"), style: Object.assign({}, S.input, { width: '88px' }), onChange: e => setWfValues({ ...wfValues, width: e.target.value, widthEdited: true }) }),
                h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, '×'),
                h('input', { type: 'number', value: wfValues.height ?? '', placeholder: (globalThis.__dshTavernT?.("imageSettings.b096b3f5") ?? "高"), style: Object.assign({}, S.input, { width: '88px' }), onChange: e => setWfValues({ ...wfValues, height: e.target.value, heightEdited: true }) }),
                h('span', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', marginLeft: '8px' } }, (globalThis.__dshTavernT?.("imageSettings.8a25be72") ?? "应用到绑定的尺寸节点。生成时指定的像素尺寸或工作流画幅预设优先。")),
              ),
              h('div', { style: S.row },
                h('span', { style: Object.assign({}, S.label, { minWidth: '74px' }) }, (globalThis.__dshTavernT?.("common.bc0d9c65") ?? "步数")),
                h('input', { type: 'number', value: wfValues.steps ?? '', placeholder: (globalThis.__dshTavernT?.("common.bc0d9c65") ?? "步数"), style: Object.assign({}, S.input, { width: '88px' }), onChange: e => setWfValues(Object.assign({}, wfValues, { steps: e.target.value })) }),
                h('span', { style: Object.assign({}, S.label, { minWidth: '46px', marginLeft: '12px' }) }, 'CFG'),
                h('input', { type: 'number', step: '0.1', value: wfValues.cfg ?? '', placeholder: 'CFG', style: Object.assign({}, S.input, { width: '88px' }), onChange: e => setWfValues(Object.assign({}, wfValues, { cfg: e.target.value })) }),
              ),
              h('div', { style: S.row },
                h('span', { style: Object.assign({}, S.label, { minWidth: '74px' }) }, (globalThis.__dshTavernT?.("imageSettings.4bdd408f") ?? "底模")),
                h('input', {
                  type: 'text', value: wfValues.model ?? '', placeholder: (globalThis.__dshTavernT?.("imageSettings.56127008") ?? "比如 anima-turbo-v1.safetensors"),
                  style: Object.assign({}, S.input, { flex: 1, minWidth: '200px' }),
                  onChange: e => setWfValues(Object.assign({}, wfValues, { model: e.target.value })),
                }),
              ),
              h('div', { style: S.row },
                h('button', { style: Object.assign({}, buttonStyle, { borderColor: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 60%, transparent)', color: 'var(--dsw-alias-brand-primary)', fontWeight: 600 }), onClick: saveWfValues }, (globalThis.__dshTavernT?.("imageSettings.255436f0") ?? "💾 保存参数")),
                h('button', { style: buttonStyle, onClick: async () => {
                  const v = await post('/workflow-values', { file: wfValues.__file }).catch(() => null)
                  if (v?.ok) setWfValues(Object.assign({}, v.values, { __file: wfValues.__file }))
                  setWfNote((globalThis.__dshTavernT?.("common.9e7b7e10") ?? "已重新读取"))
                } }, (globalThis.__dshTavernT?.("imageSettings.f4a59b0f") ?? "↻ 重新读取")),
              ),
            ) : wfValues && wfValues.__error
              ? h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)', marginBottom: '10px' } },
                  (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.3c6738fe", { p0: wfValues.__error }) : ('读参数失败：' + wfValues.__error + '　（多半是宿主没重启，重启 DSH 后再试）')))
              : h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)', marginBottom: '10px' } }, (globalThis.__dshTavernT?.("imageSettings.12ed01c0") ?? "读取参数中…"))),

            h('details', { className: 'dti-setting-section' },
              settingSummary((globalThis.__dshTavernT?.("imageSettings.eb2fdf37") ?? "工作流基础 LoRA"), (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.671f3b57", { p0: detail.bindings?.loras?.length ?? 0 }) : ((detail.bindings?.loras?.length ?? 0) + ' 个'))),
            (detail.bindings?.loras ?? []).length
              ? h(SortableRows, { items: loras, itemKey: imageLoraKey, itemLabel: lora => lora.name || imageLoraKey(lora),
                  label: (globalThis.__dshTavernT?.("imageSettings.dd22f642") ?? "工作流 LoRA 顺序"), className: 'dti-lora-sort', onMove: moveLora, canMove: compatibleRange,
                  renderRow: (lora, index, handle) => h('div', { className: 'dti-lora-row', 'data-disabled': lora.enabled === false || undefined },
                    handle,
                    h('input', { type: 'checkbox', checked: lora.enabled !== false, title: (globalThis.__dshTavernT?.("imageSettings.c35a01e1") ?? "启用 / 停用这个 LoRA"), onChange: e => patchLora(lora, { enabled: e.target.checked }) }),
                    loraList.length
                      ? h('select', { value: lora.name || '', style: Object.assign({}, S.input, { flex: 1, minWidth: '170px', fontSize: '12px' }), onChange: e => patchLora(lora, { name: e.target.value }) },
                          h('option', { value: lora.name || '' }, lora.name || (globalThis.__dshTavernT?.("imageSettings.93dca998") ?? "（未选）")),
                          loraList.filter(n => n !== lora.name).map(n => h('option', { key: n, value: n }, n)))
                      : h(PresetTextField, { value: lora.name || '', placeholder: (globalThis.__dshTavernT?.("imageSettings.d916701d") ?? "lora 文件名"), style: Object.assign({}, S.input, { flex: 1, minWidth: '170px', fontSize: '12px' }), onCommit: value => patchLora(lora, { name: value }) }),
                    h(WorkflowLoraWeight, { label: (globalThis.__dshTavernT?.("common.8a4b8f1d") ?? "模型权重"), value: lora.strengthModel, onSave: value => patchLora(lora, { strengthModel: value }) }),
                    lora.strengthClip !== undefined ? h(WorkflowLoraWeight, { label: (globalThis.__dshTavernT?.("common.7c2af39f") ?? "CLIP 权重"), value: lora.strengthClip, onSave: value => patchLora(lora, { strengthClip: value }) }) : null,
                    h('span', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bd5c3391", { p0: imageLoraKey(lora) }) : ('槽位 ' + imageLoraKey(lora)))),
                  ), })
              : h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, (globalThis.__dshTavernT?.("imageSettings.3876115a") ?? "这张工作流里没有 LoRA 节点（没有 LoraLoader）"))),
          )
        }
      }

      /**
       * 画风预设（参考 st-chatu8 的「提示词预设」）。
       * 一套 = 名字 + 正面画师串/风格词 + 这套自带的负面固定词 + 放前面还是后面。
       * 选中的那套生成时自动拼进提示词；不选就用下面的默认值。
       */
      /** 测 ComfyUI 连接。 */
      async function loadComfyStatus() {
        setComfyStatus({ checking: true })
        // ⚠ 这里不能用 config：data 为空时组件在第 1346 行提前 return，同作用域的
        //   `const config = data.config || {}` 从未执行，直接读会抛
        //   ReferenceError: Cannot access 'config' before initialization（TDZ）。
        //   走 dataRef 取最新值，既避开 TDZ，也拿到真正加载完的配置。
        const url = String(dataRef.current?.config?.comfyUrl ?? '')
        const r = await post('/comfy-test', { url }).catch(e => ({ ok: false, error: String(e?.message ?? e) }))
        setComfyStatus(r)
      }

      /** 拉 provider 列表（和某个 provider 的模型列表）。 */
      async function loadProviders(followBackground) {
        const r = await post('/llm-models', followBackground ? { followBackground: true } : {}).catch(() => null)
        if (followBackground) setLlmBackground(r?.background || null)
        if (r?.providers?.length) { setLlmProviders(r.providers); setLlmNote('') }
        else setLlmNote((globalThis.__dshTavernT?.("imageSettings.acfe6085") ?? "暂时无法读取模型服务商"))
      }
      async function loadModels(provider) {
        if (!provider) return
        const r = await post('/llm-models', { provider }).catch(() => null)
        if (r?.models?.length) {
          setLlmModels(m => Object.assign({}, m, { [provider]: r.models }))
          if (r.error) setLlmNote(r.error)
          else setLlmNote('')
        } else setLlmNote(r?.error || (globalThis.__dshTavernT?.("imageSettings.79a40f23") ?? "这个 provider 下列不出模型"))
      }
      async function loadReasoning(provider, model) {
        if (!provider || !model) return
        const key = provider + '/' + model
        if (Object.hasOwn(llmReasoning, key)) return
        const r = await post('/llm-models', { provider, model }).catch(() => null)
        if (r && !r.error) setLlmReasoning(m => ({ ...m, [key]: r.reasoning ?? null }))
      }
      function modelRow() {
        const provider = config.plannerProvider || ''
        const model = config.plannerModel || ''
        const models = llmModels[provider] || []
        const key = reasoningProvider + '/' + reasoningModel
        const reasoning = llmReasoning[key]
        const efforts = reasoning?.efforts || []
        const effort = config.plannerEffort || ''
        const known = Object.hasOwn(llmReasoning, key)
        const nonDefault = efforts.some(item => item.id === effort)
        const defaultLabel = !model ? (globalThis.__dshTavernT?.("imageSettings.f7dbcced") ?? "跟随后台强度") : (globalThis.__dshTavernT?.("imageSettings.d05e1cae") ?? "默认强度")
        const backgroundName = !provider ? reasoningModel : ''
        return h('div', { className: 'dti-overview-row', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.d6d73cbf") ?? "配图模型") },
          h('span', { className: 'dti-overview-label' }, (globalThis.__dshTavernT?.("imageSettings.d6d73cbf") ?? "配图模型")),
          h('div', { className: 'dti-llm-fields' },
            h('select', {
              'aria-label': (globalThis.__dshTavernT?.("imageSettings.c48f2aeb") ?? "配图模型 服务商"), value: provider, className: 'dti-control dti-model-select',
              title: backgroundName || undefined,
              onChange: event => save({ plannerProvider: event.target.value, plannerModel: '', plannerEffort: '' }),
            },
              h('option', { value: '' }, (globalThis.__dshTavernT?.("imageSettings.2be870f3") ?? "跟随后台模型")),
              llmProviders.map(item => h('option', { key: item.id, value: item.id }, item.name)),
              provider && !llmProviders.some(item => item.id === provider) ? h('option', { value: provider }, provider) : null,
            ),
            provider ? h('select', {
              'aria-label': (globalThis.__dshTavernT?.("imageSettings.d42bf64f") ?? "配图模型 型号"), value: model, className: 'dti-control dti-model-select',
              onChange: event => save({ plannerModel: event.target.value, plannerEffort: '' }),
            },
              h('option', { value: '' }, (globalThis.__dshTavernT?.("common.4e769dd2") ?? "选择模型")),
              models.map(item => h('option', { key: item.id, value: item.id }, item.name)),
              model && !models.some(item => item.id === model) ? h('option', { value: model }, model) : null,
            ) : null,
            h('select', {
              'aria-label': (globalThis.__dshTavernT?.("imageSettings.d339709f") ?? "配图模型 推理强度"), className: 'dti-control dti-effort-select', value: effort,
              disabled: !efforts.length && !effort,
              onChange: event => save({ plannerEffort: event.target.value }),
            },
              h('option', { value: '' }, efforts.length || effort ? defaultLabel : !reasoningModel ? (globalThis.__dshTavernT?.("imageSettings.66778fde") ?? "推理强度") : known ? (globalThis.__dshTavernT?.("imageSettings.62aec626") ?? "模型未提供强度") : (globalThis.__dshTavernT?.("imageSettings.eb318cd0") ?? "读取推理强度")),
              efforts.map(item => h('option', { key: item.id, value: item.id }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.99a75bc0", { p0: item.name }) : ('强度 · ' + item.name)))),
              effort && !nonDefault ? h('option', { value: effort }, effort) : null),
            llmNote && provider ? h('small', { role: 'status', className: 'dti-model-feedback' }, llmNote) : null))
      }

      // ---- 工作流 ----
      function renderPromptResource(block, close) {
        if (block.kind === 'style') return h(InlineStyleEditor, { config, save, styleId: block.styleId })
        if (block.kind === 'entries') return h(PromptEntryLibrary, { entries: config.promptEntries || [], limit: config.promptEntryLimit,
          revision: config.promptRevision, save, compact: true, group: block.entryGroup })
        if (block.kind === 'library') return peopleTab(block)
        const workflow = (data.workflows || []).find(item => item.id === block.workflowId)
        return workflow ? h(WorkflowGraphEditor, { key: workflow.file, file: workflow.file, post, embedded: true, onClose: close })
          : h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imageSettings.a74abe14") ?? "先选择此模块使用的工作流。"))
      }
      const worldbookMode = config.promptSystem !== 'workbench'
      const tabs = [
        ['plan', (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置")], ['channels', (globalThis.__dshTavernT?.("common.c152be9f") ?? "渠道")], worldbookMode ? ['worldbook', (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")] : ['style', (globalThis.__dshTavernT?.("common.27b7e936") ?? "生图工作台")],
        ['library', (globalThis.__dshTavernT?.("sidebarStart.68e16b6c") ?? "资料库")], ['people', (globalThis.__dshTavernT?.("imageSettings.afa5b664") ?? "人物与服装")], ['gallery', (globalThis.__dshTavernT?.("common.7032f8c7") ?? "画廊")],
        ...(cardEnabled === true ? [['card-worldbook', (globalThis.__dshTavernT?.("imageSettings.5b5fe4f8") ?? "卡片世界书")]] : []),
      ]
      const visibleNote = note === '已恢复人物与服装的本地草稿。' && !showPeople ? '' : note
      const feedback = h('div', { role: 'status', className: 'dti-settings-feedback', 'data-error': /失败|读不到/.test(visibleNote) || undefined,
        'data-save': tab === 'plan' && [(globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"), (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…")].includes(visibleNote) || undefined }, visibleNote)
      const gallery = () => h(GalleryPanel, { revision: historyTick, onEditImage: entry => setImageEditSource({ url: entry.url, name: entry.label || (globalThis.__dshTavernT?.("common.a8959b89") ?? "已有图片") }) })
      const editor = imageEditSource ? h(ImageEditWorkbench, { key: imageEditSource.url, workflows, config, source: imageEditSource, onClose: () => { setImageEditSource(null); setHistoryTick(value => value + 1) } }) : null
      const graphEditor = wfGraphFile ? h(WorkflowGraphEditor, { key: wfGraphFile, file: wfGraphFile, post,
        onClose: () => setWfGraphFile(''),
        onSaved: () => { setWfGraphFile(''); setWfOpen(''); setWfDetail(null); setWfNote((globalThis.__dshTavernT?.("imageSettings.512202a7") ?? "工作流已保存")) },
      }) : null

      const enabled = config.imageEnabled === true
      const automatic = config.plannerEnabled !== false
      const modes = [[true, (globalThis.__dshTavernT?.("imageSettings.e38920d7") ?? "自动配图")], [false, (globalThis.__dshTavernT?.("imageSettings.77b86f95") ?? "仅手动")]]
      const channelName = imageBackend === 'comfyui' ? 'ComfyUI' : selectedChannel?.name || providers.find(item => item.id === imageBackend)?.label || imageBackend
      const tasks = data.tasks || []
      const runningTasks = tasks.filter(task => task.state === 'running')
      const taskSummary = runningTasks.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.f40f19b8", { p0: runningTasks.length }) : (runningTasks.length + ' 个进行中')) : tasks.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.2a23e842", { p0: tasks.length }) : (tasks.length + ' 条')) : (globalThis.__dshTavernT?.("imageSettings.15652e6d") ?? "暂无任务")
      async function togglePower(next) {
        if (powerBusy || next === enabled) return
        setPowerBusy(true)
        setPowerPreview(next)
        await save({ imageEnabled: next })
        setPowerPreview(null)
        setPowerBusy(false)
      }

      async function startImageTrial() {
        if (!enabled || powerBusy || storyChannelBusy || trialRequest.current) return
        const controller = new AbortController()
        const { signal } = controller
        trialRequest.current = controller
        const getJob = async id => (await jsonFetch(BASE + '/jobs?id=' + encodeURIComponent(id), { signal })).job
        try {
          let job
          const retry = trialRetry.current
          if (retry?.jobId) {
            setTrial({ busy: true, text: (globalThis.__dshTavernT?.("imageSettings.166eaeba") ?? "正在读取试用进度…") })
            job = await getJob(retry.jobId)
          } else {
            let submission = retry?.submission
            if (!submission) {
              setTrial({ busy: true, text: (globalThis.__dshTavernT?.("imageSettings.345a622e") ?? "正在生成提示词…") })
              const generation = { generationMode: config.generationMode || 'text', usage: 'story',
                ...(config.storyImageTargetOverride && storyImageTarget && { storyTarget: true, target: storyImageTarget }) }
              const result = await post('/prompt-plan', { ...generation, text: PROMPT_TRIAL_SCENE, sessionId: String(lastSessionId || '') }, signal)
              const plan = result.plans?.find(item => item.prompts && !item.subjectsError)
              if (!plan) throw new Error(result.plans?.find(item => item.subjectsError)?.subjectsError || (globalThis.__dshTavernT?.("imageSettings.5a7289ae") ?? "模型没有返回可用的提示词"))
              const payload = { ...generation, ...plannedPromptFields(plan), text: plan.prompts }
              const preview = await post('/prompt-preview', payload, signal)
              if (!preview.result?.token) throw new Error((globalThis.__dshTavernT?.("imageSettings.8232898a") ?? "未取得生图预览，请重试"))
              submission = { ...payload, token: preview.result.token, requestId: newPromptTryoutId() }
            }
            setTrial({ busy: true, text: (globalThis.__dshTavernT?.("imageSettings.d8414b30") ?? "正在生成图片…") })
            trialRetry.current = { submission }
            try {
              job = (await post('/prompt-tryout', submission, signal)).job
            } catch (error) {
              if (!(error instanceof TypeError)) trialRetry.current = null
              throw error
            }
            trialRetry.current = job?.id ? { jobId: job.id } : null
          }
          setTrial({ busy: true, text: (globalThis.__dshTavernT?.("imageSettings.d8414b30") ?? "正在生成图片…") })
          while (job?.id && ['pending', 'running'].includes(job.state)) {
            await new Promise(resolve => setTimeout(resolve, 1500))
            job = await getJob(job.id)
          }
          signal.throwIfAborted()
          trialRetry.current = null
          if (job?.state !== 'done' || !job.id) throw new Error(job?.error || (globalThis.__dshTavernT?.("imageSettings.3e738dcd") ?? "图片任务未完成，请查看任务记录"))
          setHistoryTick(value => value + 1)
          setTrial({ text: (globalThis.__dshTavernT?.("imageSettings.975ee1a4") ?? "试用图片已生成") })
          openImageOverlay?.({ open: true, jobIds: [job.id], note: (globalThis.__dshTavernT?.("imageSettings.95112789") ?? "试用 · 雨夜站台"), working: false })
        } catch (error) {
          if (!signal.aborted) setTrial({ error: true, text: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettings.0564d96b", { p0: error?.message ?? error }) : ('试用失败：' + (error?.message ?? error))) })
        } finally {
          trialRequest.current = null
        }
      }

      return h('section', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.71105975") ?? "配图设置"), className: 'dti-settings' },
        h('style', null, SETTINGS_CSS),
        h(SettingsHeader, { tabs, active: tab, onSelect: next => {
          if (next !== tab && !designPanelBusy) setDesignMode('')
          setTab(next)
        } }),
        h('div', { ref: settingsViewport, className: 'dti-settings-viewport', 'data-gallery-page': tab === 'gallery' || undefined },
        feedback,
        tab === 'plan' ? h('div', { className: 'dti-settings-home' },
          h('section', { className: 'dti-ui-card dti-main-settings' },
          h('header', { className: 'dti-power-header' },
            h('h2', null, (globalThis.__dshTavernT?.("imageSettings.c794171b") ?? "生图插件")),
            h(ImagePowerSwitch, { checked: powerPreview ?? enabled, disabled: powerBusy, onChange: togglePower })),
          h('div', { className: 'dti-overview' },
            h('div', { className: 'dti-overview-row' },
              h('span', { className: 'dti-overview-label' }, (globalThis.__dshTavernT?.("imageSettings.e0514472") ?? "配图时机")),
              h('div', { className: 'dti-mode dti-control', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.e0514472") ?? "配图时机") },
                modes.map(([auto, label]) => h('button', { key: label, type: 'button', 'aria-pressed': automatic === auto,
                  onClick: () => { if (automatic !== auto || config.autoImageGen !== auto) void save({ plannerEnabled: auto, autoImageGen: auto }) },
                }, label)))),
            modelRow(),
            storyChannelRow(),
            h(PlannerImageCount, { count: config.plannerCount || 3, save }),
            h('label', { className: 'dti-overview-row' },
              h('span', { className: 'dti-overview-label' }, (globalThis.__dshTavernT?.("imageSettings.2ef56b5b") ?? "提示词来源")),
              h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettings.4a731ba5") ?? "生图系统模式"), className: 'dti-control dti-source-select', value: worldbookMode ? 'worldbook' : 'workbench',
                onChange: event => save({ promptSystem: event.target.value }),
              }, h('option', { value: 'worldbook' }, (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")), h('option', { value: 'workbench' }, (globalThis.__dshTavernT?.("common.27b7e936") ?? "生图工作台")))),
            strategyField()),
          h('div', { className: 'dti-home-actions' },
            h('span', { role: 'status', className: 'dti-home-trial-status', 'data-error': trial?.error || undefined }, trial?.text),
            h('button', { type: 'button', className: 'dti-home-primary', disabled: !enabled || powerBusy || storyChannelBusy || trial?.busy,
              onClick: startImageTrial,
            }, trial?.busy ? (globalThis.__dshTavernT?.("imageSettings.ba9b2aa0") ?? "试用中…") : (globalThis.__dshTavernT?.("imageSettings.cd39d354") ?? "开始试用")),
            h('a', { href: '#' + demoId, 'aria-expanded': demoOpen, 'aria-controls': demoId, onClick: event => {
              event.preventDefault()
              setDemoOpen(value => !value)
            } }, (globalThis.__dshTavernT?.("imageSettings.985d92a1") ?? "预约演示")))),
          h('div', { className: 'dti-setting-sections dti-ui-card' },
            h('details', { className: 'dti-setting-section' },
              settingSummary((globalThis.__dshTavernT?.("imageSettings.c9109f7b") ?? "任务记录"), taskSummary),
              h('div', { className: 'dti-setting-body' }, taskPanel(tasks)))),
          h('div', { id: demoId, hidden: !demoOpen, className: 'dti-home-demo' },
            (globalThis.__dshTavernT?.("imageSettings.14a91a71") ?? "开启插件后点「开始试用」，即可用当前配置生成一张「雨夜站台」。")),
          h(AdvancedBranch, { title: (globalThis.__dshTavernT?.("regexLibrary.378a5408") ?? "高级选项"), open: advancedOpen,
            onToggle: event => setAdvancedOpen(event.currentTarget.open) },
              h(AdvancedBranch, { title: (globalThis.__dshTavernT?.("imageSettings.493a8f32") ?? "分辨率与负面提示词"), open: true }, globalImageSettings()),
              h(StoryImageSettings, { config, save }),
              h(AdvancedBranch, { title: (globalThis.__dshTavernT?.("imageSettings.dddc2ce4") ?? "生成与换装") }, generationSettings(),
              h('details', { className: 'dti-setting-section' },
                settingSummary((globalThis.__dshTavernT?.("imageSettings.6601400c") ?? "换装参考服装库"), config.wardrobeHints === true ? (globalThis.__dshTavernT?.("imageSettings.d78cde07") ?? "已开启") : (globalThis.__dshTavernT?.("cardLibrary.f628761b") ?? "已关闭")),
                h('div', { className: 'dti-setting-body' },
                  h('label', { className: 'dti-switch-row' }, (globalThis.__dshTavernT?.("imageSettings.1f77372a") ?? "换装时参考服装库"),
                    h('input', { type: 'checkbox', role: 'switch', className: 'dti-switch',
                      checked: config.wardrobeHints === true, onChange: event => save({ wardrobeHints: event.target.checked }),
                    })))),
              null),
              h(AdvancedBranch, { title: (globalThis.__dshTavernT?.("imageSettings.b70ccb1c") ?? "运行与提示词") }, advancedRuntimeSettings()),
              h(AdvancedBranch, { title: (globalThis.__dshTavernT?.("imageSettings.1f980941") ?? "图片显示") }, imageDisplayCard()),
              h(ImageOutputSettings, { config, save }),
              h(AdvancedBranch, { title: (globalThis.__dshTavernT?.("imageSettings.7f855547") ?? "数据备份") },
                h('div', { className: 'dti-setting-body dti-library-actions' },
                  h('button', { type: 'button', className: 'dti-secondary', onClick: exportAllData }, (globalThis.__dshTavernT?.("imageSettings.28b4a8fb") ?? "导出全部数据")),
                  h('button', { type: 'button', className: 'dti-secondary', onClick: importAllData }, (globalThis.__dshTavernT?.("imageSettings.ff31cd47") ?? "导入全部数据")),
                  h('button', { type: 'button', className: 'dti-secondary', disabled: referenceGcBusy, onClick: cleanReferenceImages }, referenceGcBusy ? (globalThis.__dshTavernT?.("imageSettings.2dfd473d") ?? "清理中…") : (globalThis.__dshTavernT?.("imageSettings.03a9ab7e") ?? "清理参考图"))),
                referenceGcNote ? h('p', { role: 'status', style: STRUCTURE_MUTED }, referenceGcNote) : null),
              h(AdvancedBranch, { title: (globalThis.__dshTavernT?.("imageSettings.c44657d7") ?? "兼容选项") },
              h('details', { className: 'dti-setting-section' },
                settingSummary((globalThis.__dshTavernT?.("imageSettings.8dfeaa1b") ?? "卡片生图"), cardEnabled === null ? '' : cardEnabled ? (globalThis.__dshTavernT?.("imageSettings.d78cde07") ?? "已开启") : (globalThis.__dshTavernT?.("cardLibrary.f628761b") ?? "已关闭")),
                h('div', { className: 'dti-setting-body' },
                  h(CardStudioSettings, { cardEnabled, cardToggleBusy, cardToggleNote, toggleCardStudio }))))),
        ) : null,
        tab === 'channels' ? h('section', { className: 'dti-channel-page', 'aria-label': (globalThis.__dshTavernT?.("common.ac9facf9") ?? "渠道与工作流") },
          h('header', { className: 'dti-channel-page-header' },
            h('h2', null, (globalThis.__dshTavernT?.("common.ac9facf9") ?? "渠道与工作流")),
            h('span', { className: 'dti-status-chip dti-page-status', 'data-tone': imageBackend === 'comfyui' ? 'success' : 'neutral' },
              imageBackend === 'comfyui' ? 'ComfyUI' : (selectedChannel?.name || channelName))),
          h('div', { className: 'dti-channel-page-grid' },
            h('section', { className: 'dti-channel-panel dti-ui-card', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.72a662fa") ?? "出图渠道") },
              h('div', { className: 'dti-channel-panel-heading' }, h('h3', null, (globalThis.__dshTavernT?.("imageSettings.72a662fa") ?? "出图渠道"))),
              ComfyBackendCard()),
            imageBackend === 'comfyui' ? h('section', { className: 'dti-channel-panel dti-ui-card', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.cc19798b") ?? "工作流") },
              h('div', { className: 'dti-channel-panel-heading' }, h('h3', null, (globalThis.__dshTavernT?.("imageSettings.cc19798b") ?? "工作流")), h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.671f3b57", { p0: (data.workflows || []).length }) : ((data.workflows || []).length + ' 个')))),
              workflowCard()) : null)) : null,
        !worldbookMode && tab === 'style' ? h(PromptWorkspace, { key: config.promptCatalogEpoch, config, workflows: data.workflows, definitions: data.definitions, save,
          editingTemplate, select: selectEditingTemplate, renderResource: renderPromptResource }) : null,
        tab === 'library' ? h('section', { className: 'dti-materials-page', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.319f7a42") ?? "生图资料库") },
          h(ImageStyleLibrary, { config, save }),
          config.promptEntryLimit ? h(PromptEntryLibrary, { entries: config.promptEntries || [], limit: config.promptEntryLimit, revision: config.promptRevision, save }) : null) : null,
        tab === 'people' ? h('section', { className: 'dti-people-card', 'aria-label': (globalThis.__dshTavernT?.("imageSettings.0973ef28") ?? "人物库") },
          peopleTab()) : null,
        tab === 'gallery' ? gallery() : null,
        worldbookMode && tab === 'worldbook' ? h(LegacyWorldbookPanel, { initialFormat: config.worldbookEditorFormat || data.worldbookFormat || 'tags', selection: config.worldbookBookId, save, providers: data.imageProviders || [] }) : null,
        cardWorldbookVisited || cardEnabled === true && tab === 'card-worldbook' ? h('section', {
          'aria-label': (globalThis.__dshTavernT?.("imageSettings.0e7c1bae") ?? "卡片模式世界书"), hidden: cardEnabled !== true || tab !== 'card-worldbook',
        }, h(CardWorldbookPanel)) : null,
        ),
        graphEditor, editor,
      )
    }
