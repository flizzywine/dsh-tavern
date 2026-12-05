    function CardWorldbookPanel() {
      const CARD_WB_API = '/dsh-tavern-gen/api'
      const CARD_WB_MODES = [['always', (globalThis.__dshTavernT?.("imageCardWorldbook.b8249653") ?? "always · 任何题材都读")], ['nsfw', (globalThis.__dshTavernT?.("imageCardWorldbook.6df18184") ?? "nsfw · 性场景加读")], ['gore', (globalThis.__dshTavernT?.("imageCardWorldbook.1df1fbde") ?? "gore · 猎奇加读")], ['lookup', (globalThis.__dshTavernT?.("imageCardWorldbook.90e7657a") ?? "lookup · 按词检索")], ['manual', (globalThis.__dshTavernT?.("imageCardWorldbook.cd1d6ed9") ?? "manual · 改库时读")], ['prescan', (globalThis.__dshTavernT?.("imageCardWorldbook.31accc5e") ?? "prescan · 提交前扫")]]
      const CARD_WB_HINT = {
        always: (globalThis.__dshTavernT?.("imageCardWorldbook.381a0ac1") ?? "任何题材都读：编写提示词前先套用。"),
        nsfw: (globalThis.__dshTavernT?.("imageCardWorldbook.35ae9b62") ?? "只在性场景加读。"),
        gore: (globalThis.__dshTavernT?.("imageCardWorldbook.2d96b4e2") ?? "只在猎奇场景加读。"),
        lookup: (globalThis.__dshTavernT?.("imageCardWorldbook.9bfdca63") ?? "不进常驻规则，工具按关键词查（素材表用这个）。"),
        manual: (globalThis.__dshTavernT?.("imageCardWorldbook.a89fbc8b") ?? "改人物库、服装库之前读。"),
        prescan: (globalThis.__dshTavernT?.("imageCardWorldbook.b953422f") ?? "提交生成前扫一遍。"),
      }
      const CARD_WB_CUSTOM_HINT = (globalThis.__dshTavernT?.("imageCardWorldbook.1a89ee2c") ?? "档位名就是读它的时机：写「用NAI生图前读」，就在改用 NAI 出图之前读它。")

      const [book, setBook] = React.useState(null)
      const [bucketId, setBucketId] = React.useState('')
      const [editing, setEditing] = React.useState('')
      const [customMode, setCustomMode] = React.useState({})
      const [newBucket, setNewBucket] = React.useState('')
      const [addingBucket, setAddingBucket] = React.useState(false)
      const [open, setOpen] = React.useState({})
      const [drafts, setDrafts] = React.useState({})
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const [error, setError] = React.useState('')
      const [toolsOpen, setToolsOpen] = React.useState(false)
      const toolsId = React.useId()
      const pending = React.useRef({})
      const timer = React.useRef(null)
      const flushing = React.useRef(null)

      const buckets = Array.isArray(book?.buckets) ? book.buckets : []
      const current = buckets.find(item => item.id === bucketId) || buckets[0] || null
      const entries = current && Array.isArray(current.entries) ? current.entries : []
      const keyOf = (bucket, id) => String(bucket || '') + '|' + String(id || '')
      const draftOf = entry => Object.assign(
        { title: entry.title || '', mode: entry.mode || 'always', enabled: entry.enabled !== false, content: entry.content || '' },
        drafts[keyOf(current?.id, entry.id)] || {},
      )
      const onCount = entries.filter(entry => entry.enabled !== false).length

      async function readBook() {
        const value = await jsonFetch(CARD_WB_API + '/worldbook', { cache: 'no-store' })
        if (!value?.worldbook) throw new Error((globalThis.__dshTavernT?.("imageCardWorldbook.fbe05083") ?? "未返回卡片世界书"))
        return value.worldbook
      }

      React.useEffect(() => {
        let live = true
        readBook()
          .then(value => { if (live) setBook(value) })
          .catch(reason => { if (live) setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.21dc9f02", { p0: reason?.message || reason }) : ('读不到卡片世界书：' + (reason?.message || reason)))) })
        return () => { live = false }
      }, [])

      /** 本地草稿：打字时先显示，提交成功后再按字段值清掉，不和服务端回来的整本抢。 */
      function mergeDraft(bucket, id, patch) {
        const key = keyOf(bucket, id)
        setDrafts(all => Object.assign({}, all, { [key]: Object.assign({}, all[key] || {}, patch) }))
      }
      function dropDraft(bucket, id, patch) {
        const key = keyOf(bucket, id)
        setDrafts(all => {
          const here = all[key]
          if (!here) return all
          const next = Object.assign({}, here)
          let changed = false
          for (const field of Object.keys(patch)) if (next[field] === patch[field]) { delete next[field]; changed = true }
          if (!changed) return all
          const result = Object.assign({}, all)
          if (Object.keys(next).length) result[key] = next
          else delete result[key]
          return result
        })
      }

      async function sendPatch(bucket, id, patch, remove) {
        const value = await jsonFetch(CARD_WB_API + '/worldbook-entry', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(remove ? { bucket, id, remove: true } : { bucket, id, patch }),
        })
        if (value?.book) setBook(value.book)
        return value
      }

      /** 把排队里的改动按顺序打完；返回 false 表示这批没写进去，草稿留在界面上。 */
      function flush() {
        if (timer.current) { clearTimeout(timer.current); timer.current = null }
        if (flushing.current) return flushing.current
        const task = (async () => {
          while (Object.keys(pending.current).length) {
            const batch = Object.entries(pending.current)
            pending.current = {}
            for (let index = 0; index < batch.length; index++) {
              const [key, patch] = batch[index]
              const cut = key.indexOf('|'), bucket = key.slice(0, cut), id = key.slice(cut + 1)
              try { await sendPatch(bucket, id, patch) }
              catch (reason) {
                // Retain this and all unsubmitted entries, with newer edits taking precedence.
                for (const [key, patch] of batch.slice(index)) pending.current[key] = Object.assign({}, patch, pending.current[key] || {})
                setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: reason?.message || reason }) : ('保存失败：' + (reason?.message || reason))))
                return false
              }
              dropDraft(bucket, id, patch)
              setNote((globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"))
            }
          }
          return true
        })()
        let wrapped = null
        wrapped = task.finally(() => { if (flushing.current === wrapped) flushing.current = null })
        flushing.current = wrapped
        return wrapped
      }

      /** 打字：先显示再排队，停 700ms 合并提交一次。空标题不提交，留在草稿里等补齐。 */
      function patchSoon(bucket, id, patch) {
        mergeDraft(bucket, id, patch)
        const key = keyOf(bucket, id)
        if (typeof patch.title === 'string' && !patch.title.trim()) {
          if (pending.current[key]) {
            delete pending.current[key].title
            if (!Object.keys(pending.current[key]).length) delete pending.current[key]
          }
          setNote((globalThis.__dshTavernT?.("imageCardWorldbook.c8e9ab0b") ?? "标题不能为空，先不保存"))
          return
        }
        pending.current[key] = Object.assign({}, pending.current[key] || {}, patch)
        setNote((globalThis.__dshTavernT?.("imageCardWorldbook.66d22d10") ?? "输入中…"))
        setError('')
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => { timer.current = null; flush().catch(() => {}) }, 700)
      }

      /** 即时操作也进同一条队列，避免快速连续修改时旧请求覆盖新草稿。 */
      function patchNow(bucket, id, patch) {
        mergeDraft(bucket, id, patch)
        const key = keyOf(bucket, id)
        pending.current[key] = { ...pending.current[key], ...patch }
        setError('')
        return flush()
      }

      async function addEntry() {
        if (!current || busy) return
        setBusy(true); setError(''); setNote('')
        try {
          if (!await flush()) return
          const value = await jsonFetch(CARD_WB_API + '/worldbook-add', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ bucket: current.id, entry: { title: (globalThis.__dshTavernT?.("worldbookDetail.03c91822") ?? "新条目"), content: '', mode: 'always', enabled: true } }),
          })
          if (value?.book) setBook(value.book)
          if (value?.entry?.id) {
            setEditing(value.entry.id)
            setOpen(all => Object.assign({}, all, { [keyOf(current.id, value.entry.id)]: true }))
          }
          setNote((globalThis.__dshTavernT?.("imageCardWorldbook.52546c9a") ?? "已新增条目"))
        } catch (reason) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.ab6139a0", { p0: reason?.message || reason }) : ('加失败：' + (reason?.message || reason)))) }
        finally { setBusy(false) }
      }

      async function removeEntry(id, label) {
        if (!current || busy) return
        if (!window.confirm((globalThis.__dshTavernT?.("assetPackFigureUi.5df8a7e9") ?? "删除「") + (label || (globalThis.__dshTavernT?.("imageCardWorldbook.5a802261") ?? "这条")) + (globalThis.__dshTavernT?.("imageCardWorldbook.6922d2e2") ?? "」？删了找不回来。"))) return
        setBusy(true); setError(''); setNote('')
        try {
          if (!await flush()) return
          await sendPatch(current.id, id, null, true)
          if (editing === id) setEditing('')
          setNote((globalThis.__dshTavernT?.("common.fb5fe1e2") ?? "已删除"))
        } catch (reason) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9eaf5841", { p0: reason?.message || reason }) : ('删除失败：' + (reason?.message || reason)))) }
        finally { setBusy(false) }
      }

      function cancelBucket() {
        setAddingBucket(false); setNewBucket(''); setNote(''); setError('')
      }

      async function addBucket() {
        const label = newBucket.trim()
        if (!current || busy || !label) return
        setBusy(true); setError(''); setNote('')
        try {
          if (!await flush()) return
          const value = await jsonFetch(CARD_WB_API + '/worldbook-bucket', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ label }),
          })
          if (value?.book) setBook(value.book)
          if (value?.bucketId) setBucketId(value.bucketId)
          setNewBucket(''); setEditing(''); setOpen({}); setAddingBucket(false)
          setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.f8fb3450", { p0: label }) : ('已新增分册「' + label + '」')))
        } catch (reason) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.b3bf2c91", { p0: reason?.message || reason }) : ('新增分册失败：' + (reason?.message || reason)))) }
        finally { setBusy(false) }
      }

      async function removeBucket() {
        if (!current || busy) return
        const count = entries.length
        if (!window.confirm((globalThis.__dshTavernT?.("imageCardWorldbook.f3b9e419") ?? "删除分册「") + (current.label || current.id) + '」' + (count ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.c82f6ca2", { p0: count }) : ('和里面 ' + count + ' 条')) : '') + (globalThis.__dshTavernT?.("imageCardWorldbook.b8726b29") ?? "？删了找不回来。"))) return
        setBusy(true); setError(''); setNote('')
        try {
          if (!await flush()) return
          const value = await jsonFetch(CARD_WB_API + '/worldbook-bucket', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ bucket: current.id, remove: true, force: true }),
          })
          if (value?.book) setBook(value.book)
          setBucketId(value?.bucketId || value?.book?.buckets?.[0]?.id || '')
          setEditing(''); setOpen({})
          setNote((globalThis.__dshTavernT?.("imageCardWorldbook.c85c944a") ?? "已删除分册"))
        } catch (reason) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.70eb1de8", { p0: reason?.message || reason }) : ('删除分册失败：' + (reason?.message || reason)))) }
        finally { setBusy(false) }
      }

      async function reloadBook() {
        if (busy) return
        setBusy(true); setError(''); setNote('')
        try {
          if (!await flush()) return
          setBook(await readBook())
          setDrafts({}); pending.current = {}; setEditing(''); setOpen({})
          setNote((globalThis.__dshTavernT?.("common.9e7b7e10") ?? "已重新读取"))
        } catch (reason) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.21dc9f02", { p0: reason?.message || reason }) : ('读不到卡片世界书：' + (reason?.message || reason)))) }
        finally { setBusy(false) }
      }

      async function selectBucket(id) {
        if (!current || id === current.id) return
        if (!await flush()) return
        setBucketId(id); setEditing(''); setOpen({}); setNote(''); setError(''); setAddingBucket(false); setNewBucket('')
      }

      /** 导出整本（不只当前分册）：复制到剪贴板；剪贴板不可用就下载成文件。 */
      async function exportBook() {
        if (!await flush()) return
        try {
          const text = JSON.stringify(await readBook(), null, 2)
          try {
            if (!navigator.clipboard?.writeText) throw new Error((globalThis.__dshTavernT?.("imageCardWorldbook.8b0169d8") ?? "浏览器未开放剪贴板权限"))
            await navigator.clipboard.writeText(text)
            setNote((globalThis.__dshTavernT?.("imageCardWorldbook.15282fa6") ?? "✓ 卡片世界书 JSON 已复制到剪贴板"))
            if (typeof showToast === 'function') showToast((globalThis.__dshTavernT?.("imageCardWorldbook.ec988cb4") ?? "卡片世界书 JSON 已复制到剪贴板"))
          } catch {
            const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
            const url = URL.createObjectURL(blob)
            const link = document.createElement('a')
            link.href = url
            link.download = 'card-worldbook.json'
            document.body.appendChild(link)
            link.click()
            link.remove()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
            setNote((globalThis.__dshTavernT?.("imageCardWorldbook.99424564") ?? "剪贴板不可用，已下载 card-worldbook.json"))
          }
        } catch (reason) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6bf67c5f", { p0: reason?.message || reason }) : ('导出失败：' + (reason?.message || reason)))) }
      }

      if (!book || !current) {
        return h('div', { className: 'dti-worldbook' },
          h('p', { role: error ? 'alert' : 'status', className: 'dti-worldbook-status' },
            error || (book ? (globalThis.__dshTavernT?.("imageCardWorldbook.38313dce") ?? "这份世界书还没有分册。") : (globalThis.__dshTavernT?.("imageCardWorldbook.ec9780ce") ?? "正在读取卡片世界书…"))),
          error ? h('button', { type: 'button', className: 'dti-secondary', disabled: busy, onClick: reloadBook }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")) : null)
      }

      return h('fieldset', { disabled: busy, 'aria-busy': busy, className: 'dti-worldbook dti-card-worldbook' },
        h('style', null, WORLDBOOK_CSS),
        h('section', { className: 'dti-ui-card dti-worldbook-config', 'aria-label': (globalThis.__dshTavernT?.("imageCardWorldbook.9bebd02d") ?? "分册设置") },
          h('div', { className: 'dti-worldbook-group' },
            promptField((globalThis.__dshTavernT?.("imageCardWorldbook.5974ed21") ?? "分册"),
              h('select', { className: 'dti-control', 'aria-label': (globalThis.__dshTavernT?.("imageCardWorldbook.5974ed21") ?? "分册"), value: current.id, onChange: event => selectBucket(event.target.value) },
                buckets.map(bucket => h('option', { key: bucket.id, value: bucket.id },
                  (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.71932449", { p0: (globalThis.__dshTavernI18n?.translateText?.(bucket.label) ?? bucket.label) || bucket.id, p1: bucket.entries?.length || 0 }) : ((bucket.label || bucket.id) + '（' + (bucket.entries?.length || 0) + ' 条）')))))),
            h(WorldbookManageButton, { label: (globalThis.__dshTavernT?.("imageCardWorldbook.8aae8eaa") ?? "分册工具"), disabled: busy, panelId: toolsId,
              expanded: toolsOpen, onClick: () => setToolsOpen(value => !value) })),
          toolsOpen ? h('div', { id: toolsId, className: 'dti-worldbook-tool-panel' },
            h('div', { className: 'dti-worldbook-actions' },
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: exportBook }, (globalThis.__dshTavernT?.("imageCardWorldbook.5ff8a2c4") ?? "导出（复制 JSON）")),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: reloadBook }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: () => { setAddingBucket(value => !value); setNewBucket('') } }, (globalThis.__dshTavernT?.("imageCardWorldbook.87b3b2c9") ?? "新建分册")),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action dti-card-worldbook-bucket-remove', 'data-danger': true,
                disabled: buckets.length <= 1, onClick: removeBucket }, (globalThis.__dshTavernT?.("imageCardWorldbook.dae741ab") ?? "删除分册"))),
            addingBucket ? h('div', { className: 'dti-card-worldbook-bucket-row' },
              h('input', { className: 'dti-control dti-card-worldbook-bucket-name', type: 'text', maxLength: 100, value: newBucket,
                placeholder: (globalThis.__dshTavernT?.("imageCardWorldbook.f22c7055") ?? "新分册名称"), 'aria-label': (globalThis.__dshTavernT?.("imageCardWorldbook.f22c7055") ?? "新分册名称"), autoFocus: true,
                onChange: event => setNewBucket(event.target.value),
                onKeyDown: event => {
                  if (event.key === 'Enter') { event.preventDefault(); void addBucket() }
                  if (event.key === 'Escape') { event.preventDefault(); cancelBucket() }
                } }),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', disabled: !newBucket.trim(), onClick: addBucket }, (globalThis.__dshTavernT?.("common.b56d9ac6") ?? "确认")),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: cancelBucket }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))) : null) : null),
        h(WorldbookRuleList, { label: (globalThis.__dshTavernT?.("imageCardWorldbook.697e8472") ?? "卡片规则条目"), count: onCount === entries.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.2a23e842", { p0: entries.length }) : (entries.length + ' 条')) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.d49a3afa", { p0: onCount, p1: entries.length }) : (onCount + ' / ' + entries.length + ' 条启用')),
          add: addEntry, disabled: busy, note, error },
          entries.length ? entries.map(entry => {
            const draft = draftOf(entry)
            const key = keyOf(current.id, entry.id)
            const isEditing = editing === entry.id
            const modeOpen = Boolean(customMode[key])
            const modeIsCustom = !CARD_WB_MODES.some(([mode]) => mode === draft.mode)
            return h('details', { key, open: Boolean(open[key]), className: 'dti-worldbook-entry',
              onToggle: event => {
                const expanded = event.currentTarget.open
                setOpen(all => Boolean(all[key]) === expanded ? all : { ...all, [key]: expanded })
              } },
              worldbookRuleSummary(globalThis.__dshTavernI18n?.translateText?.(draft.title) ?? draft.title, { badge: !draft.enabled ? (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用") : draft.mode === 'always' ? '' : draft.mode,
                sensitive: draft.mode === 'nsfw' || /nsfw|露骨/i.test(draft.title) }),
              h('div', { className: 'dti-worldbook-entry-body' },
                isEditing ? h(React.Fragment, null,
                  h('label', { className: 'dti-card-worldbook-field' }, (globalThis.__dshTavernT?.("common.ac425118") ?? "条目名称"),
                    h('input', { className: 'dti-control', type: 'text', value: draft.title, maxLength: 200,
                      'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.68cf0f25", { p0: entry.id }) : ('卡片条目标题 ' + entry.id)),
                      onChange: event => patchSoon(current.id, entry.id, { title: event.target.value }) })),
                  h('label', { className: 'dti-card-worldbook-field' }, (globalThis.__dshTavernT?.("common.163aec91") ?? "内容"),
                    h('textarea', { className: 'dti-control dti-card-worldbook-content', value: draft.content, maxLength: 100000,
                      'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.7edf2402", { p0: entry.id }) : ('卡片条目内容 ' + entry.id)),
                      onChange: event => patchSoon(current.id, entry.id, { content: event.target.value }) })))
                  : h('div', { className: 'dti-card-worldbook-preview' }, String(draft.content).trim() || (globalThis.__dshTavernT?.("imageCardWorldbook.ba9c6b19") ?? "（这条还没有内容）")),
                h('div', { className: 'dti-worldbook-entry-options' },
                  isEditing ? h('label', { className: 'dti-card-worldbook-field' }, (globalThis.__dshTavernT?.("imageCardWorldbook.2cfe7e40") ?? "档位"),
                    h('select', { className: 'dti-control', value: modeOpen ? '__custom__' : draft.mode, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.2ec390fc", { p0: entry.id }) : ('卡片条目档位 ' + entry.id)),
                      onChange: event => {
                        const value = event.target.value
                        if (value === '__custom__') { setCustomMode(all => ({ ...all, [key]: true })); return }
                        setCustomMode(all => ({ ...all, [key]: false }))
                        void patchNow(current.id, entry.id, { mode: value })
                      } },
                      CARD_WB_MODES.map(([mode, label]) => h('option', { key: mode, value: mode }, label)),
                      modeIsCustom && !modeOpen ? h('option', { key: '__current__', value: draft.mode }, draft.mode) : null,
                      h('option', { key: '__custom__', value: '__custom__' }, (globalThis.__dshTavernT?.("imageCardWorldbook.016dfd56") ?? "自定义档位…"))),
                    modeOpen || modeIsCustom ? h('input', { className: 'dti-control', type: 'text', maxLength: 24,
                      value: modeIsCustom ? draft.mode : '', placeholder: (globalThis.__dshTavernT?.("imageCardWorldbook.dd03cebe") ?? "用NAI生图前读"), 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardWorldbook.a1aa37e6", { p0: entry.id }) : ('自定义档位 ' + entry.id)),
                      onChange: event => {
                        const value = event.target.value
                        if (!value.trim()) { mergeDraft(current.id, entry.id, { mode: value }); setNote((globalThis.__dshTavernT?.("imageCardWorldbook.66d22d10") ?? "输入中…")); setError(''); return }
                        if (!/[\r\n\t]/.test(value) && value.trim().length <= 24) patchSoon(current.id, entry.id, { mode: value })
                      } }) : null) : null,
                  h('label', null, h('input', { type: 'checkbox', checked: draft.enabled,
                    onChange: event => patchNow(current.id, entry.id, { enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用"))),
                isEditing ? h('small', { className: 'dti-card-worldbook-hint' }, CARD_WB_HINT[draft.mode] || CARD_WB_CUSTOM_HINT, (globalThis.__dshTavernT?.("imageCardWorldbook.8a24af74") ?? " 改动自动保存。")) : null,
                h('div', { className: 'dti-worldbook-actions' },
                  h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action',
                    onClick: () => { if (isEditing) void flush(); setEditing(isEditing ? '' : entry.id) } }, isEditing ? (globalThis.__dshTavernT?.("imageCardWorldbook.b96ee1ef") ?? "完成编辑") : (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑")),
                  h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', 'data-danger': true,
                    onClick: () => removeEntry(entry.id, draft.title) }, (globalThis.__dshTavernT?.("common.97470a51") ?? "删除条目")))))
          }) : h('p', { className: 'dti-worldbook-status' }, (globalThis.__dshTavernT?.("imageCardWorldbook.74a15cff") ?? "这一册还没有条目。"))))
    }
