    const WORLDBOOK_CSS = `
.dti-worldbook { --dti-worldbook-inset: 16px; min-width: 0; max-width: 920px; container: dti-worldbook / inline-size; display: grid; gap: 16px; }
.dti-worldbook :is(select, input, textarea) { box-sizing: border-box; min-width: 0; max-width: 100%; }
.dti-worldbook-config { padding: var(--dti-worldbook-inset); }
.dti-worldbook-list > .dti-worldbook-config { margin: 0; padding-top: 0; border: 0; border-radius: 0; box-shadow: none; }
.dti-worldbook-search { padding: 0 var(--dti-worldbook-inset) 12px; }
.dti-entry-title { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 12px; }
.dti-entry-title > label:last-child { display: flex; gap: 5px; align-items: center; min-height: 34px; }
.dti-worldbook .dti-entry-conditions > summary { padding: 2px 0; min-height: 32px; color: var(--dti-muted); }
.dti-entry-conditions > :not(summary) { margin-top: 8px; }
.dti-entry-conditions small { min-width: 0; overflow-wrap: anywhere; }
.dti-entry-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.dti-worldbook-config select { width: 100%; }
.dti-worldbook-group { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; }
.dti-worldbook-heading { position: relative; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; padding: 14px var(--dti-worldbook-inset); }
.dti-worldbook-heading h2 { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--dti-ink); font-size: 16px; font-weight: 650; }
.dti-worldbook-heading svg, .dti-worldbook-manage svg { width: 16px; height: 16px; }
.dti-worldbook .dti-worldbook-manage { min-width: 36px; padding-inline: 0; }
.dti-worldbook-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dti-worldbook-action { text-decoration: none; }
.dti-worldbook-action[data-danger] { color: var(--dti-danger); }
.dti-worldbook-file { position: relative; overflow: hidden; }
.dti-worldbook-file input { position: absolute; inset: 0; width: 100%; opacity: 0; font-size: 0; cursor: inherit; }
.dti-worldbook :is(button, a, summary):focus-visible, .dti-worldbook-file:focus-within { outline: 2px solid var(--dti-accent); outline-offset: -2px; }
.dti-card-worldbook { margin: 0; padding: 0; border: 0; }
.dti-card-worldbook-field { display: grid; min-width: 0; gap: 4px; }
.dti-card-worldbook-field > :is(select, input, textarea) { width: 100%; }
.dti-card-worldbook-field > input[type=text] { min-height: 36px; }
.dti-card-worldbook-preview, .dti-card-worldbook-hint { color: var(--dti-muted); overflow-wrap: anywhere; }
.dti-card-worldbook-preview { white-space: pre-wrap; }
.dti-card-worldbook-content { min-height: 130px; resize: vertical; line-height: 1.6; }
.dti-card-worldbook-bucket-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.dti-card-worldbook-bucket-row > .dti-card-worldbook-bucket-name { flex: 1 1 220px; min-width: 0; }
.dti-card-worldbook .dti-worldbook-tool-panel .dti-card-worldbook-bucket-name { height: auto; min-height: 44px; padding: 0 12px; font-size: 14px; }
.dti-card-worldbook .dti-worldbook-action[data-danger]:not(:disabled) { border-color: color-mix(in srgb, var(--dti-danger) 45%, var(--dti-line)); }
.dti-worldbook .dti-worldbook-status[data-error] { color: var(--dti-danger); }
.dti-worldbook-tool-panel { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--dti-line); }
.dti-worldbook-entry { border-top: 1px solid var(--dti-line); }
.dti-worldbook-sort { position: relative; }
.dti-worldbook-sort > .dti-reorder-handle { position: absolute; z-index: 1; inset-block-start: 9px; inset-inline-end: calc(var(--dti-worldbook-inset) + 22px); }
.dti-worldbook-sort .dti-worldbook-row-summary { column-gap: 36px; }
.dti-worldbook-disclosure { display: flex; align-items: center; gap: 8px; min-height: 46px; padding: 12px var(--dti-worldbook-inset); box-sizing: border-box; list-style: none; cursor: pointer; }
.dti-worldbook-row-title { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; min-width: 0; }
.dti-worldbook-disclosure::-webkit-details-marker { display: none; }
.dti-worldbook-disclosure strong { min-width: 0; overflow-wrap: anywhere; color: var(--dti-ink); font-weight: 550; }
.dti-worldbook-disclosure .dti-chevron { flex: 0 0 15px; margin-inline-start: auto; }
.dti-worldbook-status { margin: 0; color: var(--dti-muted); padding: 0 var(--dti-worldbook-inset) 10px; overflow-wrap: anywhere; }
.dti-worldbook-status:empty { display: none; }
.dti-worldbook-status[data-quiet] { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
.dti-worldbook-disclosure:hover, .dti-worldbook-entry[open] > summary { background: var(--dti-subtle); }
.dti-worldbook-entry-body { display: grid; gap: 12px; padding: 12px var(--dti-worldbook-inset) 16px; min-width: 0; }
.dti-worldbook-entry-options { display: flex; align-items: end; flex-wrap: wrap; gap: 8px 16px; }
.dti-worldbook-entry-options label:has(input[type=checkbox]) { display: inline-flex; align-items: center; min-height: 36px; gap: 6px; }
.dti-worldbook-upgrade { margin-top: 8px; }
.dti-worldbook-upgrade p { margin: 2px 0 6px; color: var(--dti-muted); }
.dti-worldbook-upgrade pre { padding: 8px; background: var(--dti-subtle); }
.dti-worldbook-sensitive { flex: none; padding: 2px 7px; border-radius: 6px; background: #fef2f2; color: #dc2626; font-weight: 600; }
@media (prefers-color-scheme: dark) {
  .dti-worldbook-sensitive { background: color-mix(in srgb, var(--dti-danger) 13%, var(--dti-surface)); color: var(--dti-danger); }
}
@container dti-worldbook (max-width: 450px) {
  .dti-card-worldbook .dti-worldbook-entry-options .dti-card-worldbook-field { flex: 1 1 100%; }
}
@media (pointer: coarse) {
  .dti-worldbook :is(select, .dti-worldbook-heading button, .dti-worldbook-action, .dti-worldbook-manage, .dti-worldbook-entry-options label:has(input[type=checkbox])) { min-height: 44px; }
  .dti-worldbook .dti-worldbook-manage { min-width: 44px; }
  .dti-worldbook .dti-worldbook-sort > .dti-reorder-handle { inset-block-start: 2px; width: 44px; min-height: 44px; }
  .dti-worldbook-sort .dti-worldbook-row-summary { column-gap: 52px; }
}
@media (forced-colors: active) {
  .dti-worldbook-action[data-primary] { border-color: ButtonText; }
}
`

    function WorldbookManageButton({ label, disabled, panelId, expanded, onClick }) {
      return h('button', { type: 'button', className: 'dti-secondary dti-worldbook-manage', disabled,
        'aria-label': label, title: label, 'aria-controls': panelId, 'aria-expanded': expanded, onClick },
        galleryIcon('settings', 'M4 7h16M4 17h16M9 4v6m6 4v6'))
    }

    function WorldbookSelectField({ label, children, ...props }) {
      const id = React.useId()
      return h('div', { className: 'dti-card-worldbook-field' },
        h('label', { htmlFor: id }, label),
        h('select', { ...props, id, className: 'dti-control' }, children))
    }

    function WorldbookRuleList({ label, count, add, disabled, note, error, manage, children }) {
      return h('section', { className: 'dti-ui-card dti-worldbook-list', 'aria-label': label },
        h('div', { className: 'dti-worldbook-heading' },
          h('h2', null, (globalThis.__dshTavernT?.("imageLegacyWorldbook.121c4cb2") ?? "规则条目"), count ? h('small', { className: 'dti-pill', 'data-muted': true }, count) : null),
          h('div', { className: 'dti-worldbook-actions' }, manage,
            h('button', { type: 'button', className: 'dti-primary', disabled, onClick: add },
              galleryIcon('plus', 'M5 12h14m-7-7v14'), (globalThis.__dshTavernT?.("worldbookDetail.ca62aa6b") ?? "新增条目")))),
        h('p', { role: error ? 'alert' : 'status', className: 'dti-worldbook-status',
          'data-error': error ? true : undefined, 'data-quiet': !error && note === '已保存' || undefined }, error || note),
        children)
    }

    function worldbookRuleSummary(title, { badge, muted = true, sensitive = false } = {}) {
      return h('summary', { className: 'dti-worldbook-disclosure dti-worldbook-row-summary' },
        h('span', { className: 'dti-worldbook-row-title' },
          h('strong', null, title || (globalThis.__dshTavernT?.("common.7ff24384") ?? "未命名条目")),
          sensitive ? h('span', { className: 'dti-worldbook-sensitive' }, (globalThis.__dshTavernT?.("imageLegacyWorldbook.e4d1f069") ?? "敏感")) : null,
          badge ? h('small', { className: 'dti-pill', 'data-muted': muted || undefined }, badge) : null),
        settingChevron())
    }

    function WorldbookUpgradePanel({ book, request, onApplied }) {
      const [status, setStatus] = React.useState(null)
      const [selected, setSelected] = React.useState([])
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const live = React.useRef(true), running = React.useRef(false)
      React.useEffect(() => { live.current = true; return () => { live.current = false } }, [])
      const selectable = entry => ['update', 'customized', 'missing'].includes(entry.state)
      const labels = { current: (globalThis.__dshTavernT?.("imageLegacyWorldbook.7be66572") ?? "已是新版"), update: (globalThis.__dshTavernT?.("imageLegacyWorldbook.fd31faa5") ?? "旧版默认，可更新"), customized: (globalThis.__dshTavernT?.("imageLegacyWorldbook.5d93350c") ?? "已自定义，更新会替换内容"), missing: (globalThis.__dshTavernT?.("imageLegacyWorldbook.504e87ff") ?? "当前不存在，勾选后重新加入"), disabled: (globalThis.__dshTavernT?.("imageLegacyWorldbook.42c0c98b") ?? "已禁用，保持不变"), ambiguous: (globalThis.__dshTavernT?.("imageLegacyWorldbook.5b91b17d") ?? "条目有歧义，请手动处理") }
      async function load(apply = false) {
        if (running.current || (apply && (!status || !selected.length))) return
        if (apply && !confirm((globalThis.__dshTavernT?.("imageLegacyWorldbook.c9bebc79") ?? "只更新勾选条目；其中自定义内容将被新版替换，缺失条目将重新加入。确认继续？"))) return
        running.current = true; setBusy(true); setNote('')
        try {
          const result = await request(apply ? '/worldbook-upgrade' : '/worldbook-upgrade?book=' + encodeURIComponent(book),
            apply ? { book, expectedFingerprint: status.fingerprint, entryIds: selected } : undefined)
          if (!result?.ok || result.upgrade?.format !== 'structured' || result.upgrade?.key !== book || !Array.isArray(result.upgrade?.entries) || typeof result.upgrade?.fingerprint !== 'string') throw new Error(result?.error || (globalThis.__dshTavernT?.("imageLegacyWorldbook.24e0dc4b") ?? "未收到有效升级预览"))
          if (!live.current) return
          setStatus(result.upgrade); setSelected([])
          setNote(apply ? (globalThis.__dshTavernT?.("imageLegacyWorldbook.3fd4e578") ?? "所选规则已更新；其他条目保持不变。") : (globalThis.__dshTavernT?.("imageLegacyWorldbook.51cc7d6f") ?? "请展开对比并勾选需要更新的条目；默认不选择任何条目。"))
          if (apply) {
            try { await onApplied() } catch { if (live.current) setNote((globalThis.__dshTavernT?.("imageLegacyWorldbook.25956270") ?? "规则已更新，但列表刷新失败；请手动刷新世界书。")) }
          }
        } catch (error) { if (live.current) { setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageLegacyWorldbook.2d324ca2", { p0: error?.message || error }) : ('未完成：' + (error?.message || error) + '。请重新读取预览后再试。'))); setSelected([]); setStatus(null) } }
        finally { running.current = false; if (live.current) setBusy(false) }
      }
      return h('details', { 'aria-label': (globalThis.__dshTavernT?.("imageLegacyWorldbook.88633cc5") ?? "结构化默认规则升级"), className: 'dti-worldbook-upgrade' },
        h('summary', { className: 'dti-worldbook-disclosure' }, (globalThis.__dshTavernT?.("imageLegacyWorldbook.c11dabdb") ?? "更新内置规则"), settingChevron()),
        h('p', null, (globalThis.__dshTavernT?.("imageLegacyWorldbook.d51e6cb8") ?? "先保存当前编辑，再比较并勾选需要更新的条目。")),
        h('button', { type: 'button', className: 'dti-worldbook-action dti-secondary', disabled: busy, onClick: () => load() }, busy ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : (globalThis.__dshTavernT?.("imageLegacyWorldbook.02772c96") ?? "读取／刷新升级预览")),
        status ? h('div', null,
          status.entries.map(entry => h('details', { key: entry.id, style: { marginTop: '8px' } },
            h('summary', { className: 'dti-worldbook-disclosure' }, (entry.proposed?.comment || entry.current?.comment || (globalThis.__dshTavernT?.("common.7ff24384") ?? "未命名条目")) + ' · ' + (labels[entry.state] || (globalThis.__dshTavernT?.("imageLegacyWorldbook.4e72a1ff") ?? "未知状态")), settingChevron()),
            h('label', null, h('input', { type: 'checkbox', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageLegacyWorldbook.e496ef90", { p0: entry.id }) : ('更新规则 ' + entry.id)), disabled: busy || !selectable(entry), checked: selected.includes(entry.id), onChange: event => setSelected(old => event.target.checked ? [...new Set([...old, entry.id])] : old.filter(id => id !== entry.id)) }), (globalThis.__dshTavernT?.("imageLegacyWorldbook.b3eb1bf9") ?? "应用此条新版规则")),
            h('div', null, (globalThis.__dshTavernT?.("imageLegacyWorldbook.6d1d44b2") ?? "当前内容")), h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '180px', overflowY: 'auto' } }, entry.current?.content ?? (globalThis.__dshTavernT?.("imageLegacyWorldbook.af03886b") ?? "（当前不存在）")),
            h('div', null, (globalThis.__dshTavernT?.("imageLegacyWorldbook.b5b908a5") ?? "新版内容")), h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '180px', overflowY: 'auto' } }, entry.proposed?.content ?? (globalThis.__dshTavernT?.("imageLegacyWorldbook.af789b3d") ?? "（没有新版内容）")))),
          h('button', { type: 'button', className: 'dti-worldbook-action dti-primary', disabled: busy || !selected.length, onClick: () => load(true) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageLegacyWorldbook.941eb0ae", { p0: selected.length }) : ('确认更新所选 ' + selected.length + ' 条')))) : null,
        note ? h('div', { role: 'status', style: { marginTop: '8px' } }, note) : null)
    }

    function useWorldbookLibrary(purpose, active) {
      const path = '/worldbook-library?purpose=' + purpose
      const [library, setLibrary] = React.useState(null)
      const [error, setError] = React.useState('')
      const [update, setUpdate] = React.useState({ revision: 0 })
      const publish = change => setUpdate(previous => ({ ...change, revision: previous.revision + 1 }))
      const load = React.useCallback(async () => (await jsonFetch(BASE + path)).books || [], [path])
      React.useEffect(() => {
        if (!active) return
        let alive = true
        setError('')
        load().then(items => { if (alive) setLibrary(items) }).catch(error => {
          if (alive) { setLibrary([]); setError(error.message) }
        })
        return () => { alive = false }
      }, [active, load])
      return { path, library, setLibrary, load, error, update, publish }
    }

    function worldbookChoices(group, library) {
      const builtInLabel = group === 'outfits' ? (globalThis.__dshTavernT?.("imageLegacyWorldbook.builtInCharacter") ?? "内置人物与服装规则")
        : (globalThis.__dshTavernT?.("imageLegacyWorldbook.builtInImage") ?? "内置配图规则")
      const builtIn = PROMPT_MODES_UI.filter(([key]) => key !== 'auto')
        .map(([key, label]) => ({ id: key + ':' + group, name: builtInLabel + ' · ' + label }))
      return [...(library || []), ...builtIn]
    }

    function LegacyWorldbookPanel({ initialFormat = 'tags', purpose = 'image', selection = '', referenceName = '', save, providers = [], booksState, onUse, visible = true, inspect, onClose, checkRemoval }) {
      const character = purpose === 'character'
      const group = character ? 'outfits' : 'main'
      const { library, setLibrary, path: libraryPath, load: libraryRequest } = booksState
      const title = character ? (globalThis.__dshTavernT?.("imageLegacyWorldbook.characterLibrary") ?? "人物与服装世界书")
        : (globalThis.__dshTavernT?.("imageLegacyWorldbook.35eca28f") ?? "生图世界书")
      // Character design uses its own defaults until a book is explicitly selected.
      const defaultId = initialFormat + ':' + group
      const selectedId = selection || (character ? '' : defaultId)
      const [toolsOpen, setToolsOpen] = React.useState(false)
      const [inspectedId, setInspectedId] = React.useState('')
      const editorId = inspectedId || (onClose ? inspect || defaultId : selectedId || (toolsOpen ? defaultId : ''))
      const book = editorId.startsWith('book-') ? editorId : ''
      const format = book ? initialFormat : editorId.split(':')[0]
      const choice = onClose && !inspectedId ? inspect : editorId
      const otherBook = onClose ? choice !== selection : editorId !== selectedId
      const [query, setQuery] = React.useState('')
      const [added, setAdded] = React.useState(null)
      const [catalog, setCatalog] = React.useState(null)
      const [detail, setDetail] = React.useState(null)
      const [nameForm, setNameForm] = React.useState(null)
      const [drafts, setDrafts] = React.useState({})
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      React.useEffect(() => {
        setInspectedId('')
        setNameForm(null)
        setNote('')
        if (!visible) setToolsOpen(false)
      }, [selection, selectedId, visible, inspect])
      const builtIn = catalog?.format === format ? catalog.book : null
      const custom = Boolean(book)
      const current = custom ? (detail?.key === book ? detail : null) : builtIn
      const loading = !library || (custom ? !current && !note : catalog?.format !== format)
      const activeBook = current?.key
      const entries = current?.entries || []
      const draftPrefix = custom ? activeBook + ':' : format + ':' + activeBook + ':'
      const detailRequest = async id => {
        const result = await jsonFetch(BASE + libraryPath + '&book=' + encodeURIComponent(id))
        return { ...result.book, key: id }
      }
      const builtInRequest = async () => ({
        format, book: { ...await detailRequest(format + ':' + group), key: group },
      })
      const postBook = (path, payload) => jsonFetch(BASE + path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      })
      function remapBookDrafts(reorder = () => []) {
        setAdded(null)
        setDrafts(all => {
          const current = entries.map((entry, i) => all[draftPrefix + (entry.index ?? i)])
          const next = Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(draftPrefix)))
          reorder(current).forEach((draft, index) => {
            if (draft) next[draftPrefix + index] = draft
          })
          return next
        })
      }
      async function refresh() {
        const change = custom ? { book: await detailRequest(activeBook) } : await builtInRequest()
        booksState.publish(change)
      }
      // The library and the inline editor can be open on the same book.
      React.useEffect(() => {
        const update = booksState.update
        if (!activeBook || update.book?.key !== activeBook) return
        if (custom) setDetail(update.book)
        else if (update.format === format) setCatalog(update)
      }, [booksState.update])
      React.useEffect(() => {
        if (!visible || custom || !format) return
        let alive = true
        builtInRequest().then(result => {
          if (alive) setCatalog(result)
        }).catch(error => {
          if (alive) { setCatalog({ format }); setNote(error.message) }
        })
        return () => { alive = false }
      }, [group, format, custom, visible])
      React.useEffect(() => {
        if (!visible || !custom) return
        let alive = true
        detailRequest(book).then(value => { if (alive) setDetail(value) }).catch(error => {
          if (alive) setNote(error.message)
        })
        return () => { alive = false }
      }, [custom, book, purpose, visible])
      function chooseEditorBook(event) {
        setNote('')
        setNameForm(null)
        setInspectedId(event.target.value)
      }
      async function useBook(id) {
        if (!character) {
          setBusy(true)
          try { if (await onUse(id)) onClose?.() }
          finally { setBusy(false) }
          return
        }
        setBusy(true)
        setNote('')
        try {
          if (!await save({ characterWorldbookBookId: id })) setNote(globalThis.__dshTavernT?.("imageLegacyWorldbook.selectionFailed") ?? "选书保存失败，请重试")
        } finally { setBusy(false) }
      }
      async function write(action, body) {
        if (busy || !activeBook) return
        setBusy(true); setNote('')
        try {
          const result = await postBook('/' + action, { ...(custom ? { bookId: activeBook } : { format, book: activeBook }), ...body })
          await refresh(); setNote((globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存")); return result
        } catch (error) { setNote(error.message) } finally { setBusy(false) }
      }
      async function saveBook(properties) {
        setBusy(true); setNote('')
        try {
          const { id } = await postBook('/worldbook-library', { purpose, ...properties })
          setDetail(await detailRequest(id))
          setLibrary(await libraryRequest())
          setInspectedId(id)
          setNameForm(null)
        } catch (error) { setNote(error.message) }
        finally { setBusy(false) }
      }
      async function removeBook() {
        const blocked = checkRemoval?.(book)
        if (blocked) { setNote(blocked); return }
        setBusy(true)
        try {
          const result = await save({ purpose, bookId: book, expectedName: current.name, remove: true }, '/worldbook-library')
          if (!result) return
          setLibrary(items => items.filter(item => item.id !== book))
          remapBookDrafts()
          setDetail(null)
          setInspectedId('')
          setNameForm(null)
          onClose?.()
        } finally { setBusy(false) }
      }
      const generationLabel = (globalThis.__dshTavernT?.("imageLegacyWorldbook.characterSelection") ?? "人物与服装生成使用的世界书")
      const editingLabel = globalThis.__dshTavernT?.("imageLegacyWorldbook.editingBook") ?? "正在编辑的世界书"
      const selectionOptions = worldbookChoices(group, library)
      const nameLabel = globalThis.__dshTavernT?.("imageLegacyWorldbook.bookName") ?? "世界书名称"
      const createLabel = globalThis.__dshTavernT?.("imageLegacyWorldbook.createBook") ?? "新建世界书"
      const toolsId = React.useId()
      const manage = h(WorldbookManageButton, { label: (globalThis.__dshTavernT?.("imageLegacyWorldbook.36b8cd59") ?? "管理规则组"), disabled: busy,
        panelId: toolsId, expanded: toolsOpen, onClick: () => setToolsOpen(value => !value) })
      const searchLabel = globalThis.__dshTavernT?.("common.50cd128d") ?? "搜索条目"
      const showSearch = entries.length > 8 || Boolean(query)
      const filter = query.trim().toLocaleLowerCase()
      const rows = entries.map((_, index) => index).filter(index => {
        if (!filter) return true
        const entry = entries[index]
        return [entry.comment, entry.content, ...(entry.keywords || []), ...(entry.andKeywords || [])]
          .some(text => text?.toLocaleLowerCase().includes(filter))
      })
      React.useEffect(() => { setQuery(''); setAdded(null) }, [editorId])
      async function addEntry() {
        const result = await write('worldbook-add', {})
        if (result) {
          setQuery('')
          setAdded(draftPrefix + result.index)
        }
      }
      if (!visible) return null
      const options = selectionOptions.map(item => h('option', { key: item.id, value: item.id },
        globalThis.__dshTavernI18n?.translateText?.(item.name) ?? item.name))
      const missing = custom && !selectionOptions.some(item => item.id === book)
        ? h('option', { value: book, disabled: true }, current?.name || book) : null
      const remove = custom && current && !referenceName ? h(PromptDelete, { key: book,
        label: globalThis.__dshTavernT?.("imageLegacyWorldbook.deleteBook") ?? "删除世界书", name: current.name,
        disabled: busy, onRemove: removeBook }) : null
      const use = otherBook ? h('button', { type: 'button', className: onClose ? 'dti-prompt-link' : 'dti-secondary',
        disabled: busy || !current, onClick: () => useBook(choice) }, globalThis.__dshTavernT?.("common.0e2d3a3c") ?? "使用") : null
      const header = onClose ? h('div', { className: 'dti-author-bar' },
        h('button', { type: 'button', className: 'dti-prompt-link', disabled: busy, onClick: onClose },
          globalThis.__dshTavernT?.("common.11d02415") ?? "返回"),
        h('select', { className: 'dti-control', 'aria-label': editingLabel, value: editorId, disabled: busy, onChange: chooseEditorBook }, missing, options),
        remove, use) : null
      const settings = toolsOpen || (!onClose && otherBook) ? h('section', { className: 'dti-ui-card dti-worldbook-config',
        'aria-label': globalThis.__dshTavernT?.("imageLegacyWorldbook.a0d76fb9") ?? "规则组设置" },
          !onClose ? h('div', { className: 'dti-worldbook-group' },
            h(WorldbookSelectField, { label: editingLabel, value: editorId, disabled: busy || loading, onChange: chooseEditorBook },
              missing, options), use) : null,
          toolsOpen ? h('div', { id: toolsId, className: 'dti-worldbook-tool-panel' },
            h('div', { className: 'dti-worldbook-actions' },
            h('button', { type: 'button', className: 'dti-secondary', disabled: busy, onClick: () => setNameForm({ name: '' }) }, createLabel),
            !onClose ? remove : null,
            custom && current ? h('button', { type: 'button', className: 'dti-secondary', disabled: busy, onClick: () => setNameForm({ bookId: activeBook, name: current.name }) }, globalThis.__dshTavernT?.("imageLegacyWorldbook.renameBook") ?? "重命名世界书") : null,
            h('label', { className: 'dti-worldbook-action dti-secondary dti-worldbook-file' }, (globalThis.__dshTavernT?.("common.0270837c") ?? "导入世界书"), h('input', { type: 'file', accept: '.json,.txt', disabled: busy, onChange: async event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                try { await saveBook({ worldbook: await file.text(), fileName: file.name.replace(/\.[^.]+$/, '').slice(0, 100) }) }
                catch (error) { setNote(error.message) }
              }
            } })),
            current && !custom ? h('label', { className: 'dti-worldbook-action dti-secondary dti-worldbook-file' }, (globalThis.__dshTavernT?.("imageLegacyWorldbook.replaceBook") ?? "导入并替换内置规则"), h('input', { type: 'file', accept: '.json,.txt', disabled: busy, onChange: async event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                try { if (await write('worldbook-import', { worldbook: await file.text() })) remapBookDrafts() }
                catch (error) { setNote(error.message) }
              }
            } })) : null,
            current ? h('a', { className: 'dti-worldbook-action dti-secondary', href: BASE + '/worldbook-export?' +
              new URLSearchParams(custom ? { bookId: activeBook } : { format, book: activeBook }), download: 'image-worldbook.json' }, (globalThis.__dshTavernT?.("imageLegacyWorldbook.6b3035b5") ?? "导出世界书")) : null),
            nameForm ? h('form', { className: 'dti-worldbook-actions dti-worldbook-tool-panel', onSubmit: event => { event.preventDefault(); void saveBook(nameForm) } },
              promptField(nameLabel, h('input', { className: 'dti-control', autoFocus: true, maxLength: 100, required: true, value: nameForm.name, onChange: event => setNameForm({ ...nameForm, name: event.target.value }) })),
              h('button', { className: 'dti-primary', type: 'submit', disabled: busy || !nameForm.name.trim() }, globalThis.__dshTavernT?.("common.fadf24db") ?? "保存"),
              h('button', { className: 'dti-secondary', type: 'button', disabled: busy, onClick: () => setNameForm(null) }, globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")) : null,
            current && !custom && format === 'structured' ? h(WorldbookUpgradePanel, { key: activeBook, book: activeBook, onApplied: refresh,
              request: (path, body) => jsonFetch(BASE + path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, format }) }) }) : null) : null) : null
      return h('section', { 'aria-label': title, className: 'dti-worldbook' },
        h('style', null, WORLDBOOK_CSS),
        header,
        character ? h('div', { className: 'dti-worldbook-group' },
          h(WorldbookSelectField, { label: generationLabel, value: selection, disabled: busy || !library,
            onChange: event => useBook(event.target.value) },
            h('option', { value: '' }, globalThis.__dshTavernT?.("imageLegacyWorldbook.defaultSelection") ?? "使用默认规则"),
            selection && !selectionOptions.some(item => item.id === selection) ? h('option', { value: selection },
              globalThis.__dshTavernT?.("imageLegacyWorldbook.missingSelection") ?? "已选世界书不可用，使用默认规则") : null,
            options),
          manage) : null,
        referenceName ? h('p', { style: STRUCTURE_MUTED }, h('strong', null, referenceName), ' · ',
          globalThis.__dshTavernT?.("imageSettings.sharedBook") ?? "保存条目会更新所有引用这本世界书的预设") : null,
        !editorId ? h('p', { role: 'status', className: 'dti-worldbook-status' }, note || booksState.error) : h(WorldbookRuleList, {
          label: globalThis.__dshTavernT?.("imageLegacyWorldbook.121c4cb2") ?? "规则条目",
          count: current ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.2a23e842", { p0: entries.length }) : (entries.length + ' 条')) : '',
          add: addEntry, disabled: busy || !current, note: loading ? (globalThis.__dshTavernT?.("common.3e46f2f1") ?? "正在读取世界书…") : note || booksState.error,
          manage: referenceName || character ? null : manage },
        settings,
        showSearch ? h('div', { className: 'dti-worldbook-search' },
          h('input', { type: 'search', className: 'dti-control', 'aria-label': searchLabel, placeholder: searchLabel,
            value: query, onChange: event => setQuery(event.target.value) })) : null,
        rows.length ? h(SortableRows, {
          items: rows, itemKey: at => draftPrefix + at, itemLabel: at => (globalThis.__dshTavernI18n?.translateText?.(entries[at].comment) ?? entries[at].comment) || (globalThis.__dshTavernT?.("common.7ff24384") ?? "未命名条目"),
          disabled: busy || Boolean(filter), label: (globalThis.__dshTavernT?.("imageLegacyWorldbook.c568317b") ?? "规则条目顺序"),
          async onMove(from, to) {
            const result = await write('worldbook-entry', {
              index: entries[from].index ?? from, moveTo: entries[to].index ?? to,
              orderSnapshot: entries.map(entry => [entry.comment, entry.content]),
            })
            if (!result) return false
            remapBookDrafts(drafts => moveListItem(drafts, from, to))
          },
          renderRow(at, _, handle) {
            const entry = entries[at]
            const index = entry.index ?? at
            const key = draftPrefix + index
            const draft = drafts[key]
            const expectedEntry = draft?.expectedEntry || entry
            const change = patch => setDrafts(all => ({
              ...all,
              [key]: { expectedEntry: all[key]?.expectedEntry || entry, patch: { ...all[key]?.patch, ...patch } },
            }))
            async function saveEntry() {
              if (!draft || !await write('worldbook-entry', { index, expectedEntry, patch: draft.patch })) return
              setDrafts(all => {
                const next = { ...all }
                delete next[key]
                return next
              })
            }
            async function removeEntry() {
              if (await write('worldbook-entry', { index, expectedEntry, remove: true })) {
                remapBookDrafts(drafts => drafts.filter((_, i) => i !== at))
              }
            }
            return h('div', { className: 'dti-worldbook-sort' }, filter ? null : handle,
              h(WorldbookEntry, { value: draft ? { ...entry, ...draft.patch } : entry,
                created: added === key, dirty: Boolean(draft), providers, busy, change, saveEntry, removeEntry }))
          }
        }) : !loading && current ? h('p', { className: 'dti-worldbook-status' }, filter
          ? globalThis.__dshTavernT?.("imagePromptEntryLibrary.eeb7b0ae") ?? "没有匹配的词条"
          : globalThis.__dshTavernT?.("imageLegacyWorldbook.38f8d6b9") ?? "该规则组还没有条目。") : null))
    }

    function WorldbookEntry({ value, created, dirty, providers, busy, change, saveEntry, removeEntry }) {
      const [open, setOpen] = React.useState(created)
      React.useEffect(() => { if (created) setOpen(true) }, [created])
      const state = dirty ? (globalThis.__dshTavernT?.("regexLibrary.4123f1fa") ?? "未保存")
        : value.enabled === false ? (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用")
          : value.activation === 'keywords' ? (globalThis.__dshTavernT?.("storyGraphPanel.cc1b21e8") ?? "关键词") : ''
      const title = globalThis.__dshTavernI18n?.translateText?.(value.comment) ?? value.comment
      return h('details', { className: 'dti-worldbook-entry', open, onToggle: event => {
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open)
      } },
        worldbookRuleSummary(title, { badge: state, muted: !dirty, sensitive: /nsfw|露骨/i.test(value.comment || '') }),
        open ? h('fieldset', { className: 'dti-worldbook-entry-body', disabled: busy, style: { border: 0, margin: 0, minWidth: 0 } },
          h('div', { className: 'dti-entry-title' },
            promptField((globalThis.__dshTavernT?.("common.ac425118") ?? "条目名称"), h('input', {
              style: S.input, value: value.comment, autoFocus: created,
              onChange: event => change({ comment: event.target.value }) })),
            h('label', null, h('input', { type: 'checkbox', checked: value.enabled !== false, onChange: event => change({ enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用"))),
          promptField((globalThis.__dshTavernT?.("common.163aec91") ?? "内容"), h('textarea', { 'aria-label': (globalThis.__dshTavernT?.("imageLegacyWorldbook.b2abec0f") ?? "世界书条目内容"), style: promptArea(100), value: value.content || '', onChange: event => change({ content: event.target.value }) })),
          h('details', { className: 'dti-entry-conditions' },
            h('summary', { className: 'dti-worldbook-disclosure' },
              globalThis.__dshTavernT?.("common.dfd99945") ?? "更多选项",
              value.backends?.length ? h('small', null, value.backends.join(' · ')) : null, settingChevron()),
            promptField((globalThis.__dshTavernT?.("imageLegacyWorldbook.f67f1852") ?? "触发方式"), h('select', { style: S.input, value: value.activation || 'always', onChange: event => change({ activation: event.target.value }) }, h('option', { value: 'always' }, (globalThis.__dshTavernT?.("common.08a4dc38") ?? "常驻")), h('option', { value: 'keywords' }, (globalThis.__dshTavernT?.("storyGraphPanel.cc1b21e8") ?? "关键词")))),
            value.activation === 'keywords' ? h(React.Fragment, null,
              promptField((globalThis.__dshTavernT?.("storyGraphPanel.cc1b21e8") ?? "关键词"), h('input', { style: S.input, value: (value.keywords || []).join(', '), onChange: event => change({ keywords: event.target.value.split(/[,，]/) }) })),
              promptField((globalThis.__dshTavernT?.("imageLegacyWorldbook.167c679d") ?? "附加关键词"), h('input', { style: S.input, value: (value.andKeywords || []).join(', '), onChange: event => change({ andKeywords: event.target.value.split(/[,，]/) }) }))) : null,
            h('div', null, globalThis.__dshTavernT?.("imageLegacyWorldbook.28444ad1") ?? "适用渠道"),
            h('div', { className: 'dti-worldbook-entry-options' }, [{ id: 'comfyui', label: 'ComfyUI' }, ...providers.filter(item => item.id !== 'comfyui')].map(provider =>
              h('label', { key: provider.id }, h('input', { type: 'checkbox', checked: (value.backends || []).includes(provider.id), onChange: event => change({ backends: event.target.checked ? [...new Set([...(value.backends || []), provider.id])] : (value.backends || []).filter(id => id !== provider.id) }) }), provider.id === 'atlascloud' ? (globalThis.__dshTavernT?.("imageLegacyWorldbook.59883a29") ?? "Atlas兼容（自定义）") : provider.label || provider.id)))),
          h('div', { className: 'dti-entry-actions' },
            h(PromptDelete, { label: globalThis.__dshTavernT?.("common.97470a51") ?? "删除条目",
              name: title || (globalThis.__dshTavernT?.("common.7ff24384") ?? "未命名条目"), onRemove: removeEntry }),
            h('button', { type: 'button', className: 'dti-worldbook-action dti-primary', disabled: !dirty, onClick: saveEntry },
              globalThis.__dshTavernT?.("imageLegacyWorldbook.f5e2022b") ?? "保存条目"))) : null)
    }

    function CharacterDesignWorldbook({ initialFormat, selection, save, providers }) {
      const [opened, setOpened] = React.useState(null)
      const booksState = useWorldbookLibrary('character', opened !== null)
      const label = globalThis.__dshTavernT?.("imageLegacyWorldbook.characterLibrary") ?? "人物与服装世界书"
      return h('details', { className: 'dti-content-card dti-library-card dti-setting-section', onToggle: event => {
        if (event.target === event.currentTarget) setOpened(event.currentTarget.open)
      } }, settingSummary(label), opened !== null ? h('div', { className: 'dti-setting-body' },
        h(LegacyWorldbookPanel, { purpose: 'character', initialFormat, selection, save, providers, booksState, visible: opened })) : null)
    }
