    function CardWorldbookPanel() {
      const CARD_WB_API = '/dsh-tavern-gen/api'
      const CARD_WB_MODES = [['always', 'always · 任何题材都读'], ['nsfw', 'nsfw · 性场景加读'], ['gore', 'gore · 猎奇加读'], ['lookup', 'lookup · 按词检索'], ['manual', 'manual · 改库时读'], ['prescan', 'prescan · 提交前扫']]
      const CARD_WB_HINT = {
        always: '任何题材都读：编写提示词前先套用。',
        nsfw: '只在性场景加读。',
        gore: '只在猎奇场景加读。',
        lookup: '不进常驻规则，工具按关键词查（素材表用这个）。',
        manual: '改人物库、服装库之前读。',
        prescan: '提交生成前扫一遍。',
      }
      const CARD_WB_CUSTOM_HINT = '档位名就是读它的时机：写「用NAI生图前读」，就在改用 NAI 出图之前读它。'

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
        if (!value?.worldbook) throw new Error('未返回卡片世界书')
        return value.worldbook
      }

      React.useEffect(() => {
        let live = true
        readBook()
          .then(value => { if (live) setBook(value) })
          .catch(reason => { if (live) setError('读不到卡片世界书：' + (reason?.message || reason)) })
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
                setError('保存失败：' + (reason?.message || reason))
                return false
              }
              dropDraft(bucket, id, patch)
              setNote('已保存')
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
          setNote('标题不能为空，先不保存')
          return
        }
        pending.current[key] = Object.assign({}, pending.current[key] || {}, patch)
        setNote('输入中…')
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
            body: JSON.stringify({ bucket: current.id, entry: { title: '新条目', content: '', mode: 'always', enabled: true } }),
          })
          if (value?.book) setBook(value.book)
          if (value?.entry?.id) {
            setEditing(value.entry.id)
            setOpen(all => Object.assign({}, all, { [keyOf(current.id, value.entry.id)]: true }))
          }
          setNote('已新增条目')
        } catch (reason) { setError('加失败：' + (reason?.message || reason)) }
        finally { setBusy(false) }
      }

      async function removeEntry(id, label) {
        if (!current || busy) return
        if (!window.confirm('删除「' + (label || '这条') + '」？删了找不回来。')) return
        setBusy(true); setError(''); setNote('')
        try {
          if (!await flush()) return
          await sendPatch(current.id, id, null, true)
          if (editing === id) setEditing('')
          setNote('已删除')
        } catch (reason) { setError('删除失败：' + (reason?.message || reason)) }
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
          setNote('已新增分册「' + label + '」')
        } catch (reason) { setError('新增分册失败：' + (reason?.message || reason)) }
        finally { setBusy(false) }
      }

      async function removeBucket() {
        if (!current || busy) return
        const count = entries.length
        if (!window.confirm('删除分册「' + (current.label || current.id) + '」' + (count ? '和里面 ' + count + ' 条' : '') + '？删了找不回来。')) return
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
          setNote('已删除分册')
        } catch (reason) { setError('删除分册失败：' + (reason?.message || reason)) }
        finally { setBusy(false) }
      }

      async function reloadBook() {
        if (busy) return
        setBusy(true); setError(''); setNote('')
        try {
          if (!await flush()) return
          setBook(await readBook())
          setDrafts({}); pending.current = {}; setEditing(''); setOpen({})
          setNote('已重新读取')
        } catch (reason) { setError('读不到卡片世界书：' + (reason?.message || reason)) }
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
            if (!navigator.clipboard?.writeText) throw new Error('浏览器未开放剪贴板权限')
            await navigator.clipboard.writeText(text)
            setNote('✓ 卡片世界书 JSON 已复制到剪贴板')
            if (typeof showToast === 'function') showToast('卡片世界书 JSON 已复制到剪贴板')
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
            setNote('剪贴板不可用，已下载 card-worldbook.json')
          }
        } catch (reason) { setError('导出失败：' + (reason?.message || reason)) }
      }

      if (!book || !current) {
        return h('div', { className: 'dti-worldbook' },
          h('p', { role: error ? 'alert' : 'status', className: 'dti-worldbook-status' },
            error || (book ? '这份世界书还没有分册。' : '正在读取卡片世界书…')),
          error ? h('button', { type: 'button', className: 'dti-secondary', disabled: busy, onClick: reloadBook }, '重试') : null)
      }

      return h('fieldset', { disabled: busy, 'aria-busy': busy, className: 'dti-worldbook dti-card-worldbook' },
        h('style', null, WORLDBOOK_CSS),
        h('section', { className: 'dti-ui-card dti-worldbook-config', 'aria-label': '分册设置' },
          h('div', { className: 'dti-worldbook-group' },
            promptField('分册',
              h('select', { className: 'dti-control', 'aria-label': '分册', value: current.id, onChange: event => selectBucket(event.target.value) },
                buckets.map(bucket => h('option', { key: bucket.id, value: bucket.id },
                  (bucket.label || bucket.id) + '（' + (bucket.entries?.length || 0) + ' 条）')))),
            h(WorldbookManageButton, { label: '分册工具', disabled: busy, panelId: toolsId,
              expanded: toolsOpen, onClick: () => setToolsOpen(value => !value) })),
          toolsOpen ? h('div', { id: toolsId, className: 'dti-worldbook-tool-panel' },
            h('div', { className: 'dti-worldbook-actions' },
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: exportBook }, '导出（复制 JSON）'),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: reloadBook }, '刷新'),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: () => { setAddingBucket(value => !value); setNewBucket('') } }, '新建分册'),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action dti-card-worldbook-bucket-remove', 'data-danger': true,
                disabled: buckets.length <= 1, onClick: removeBucket }, '删除分册')),
            addingBucket ? h('div', { className: 'dti-card-worldbook-bucket-row' },
              h('input', { className: 'dti-control dti-card-worldbook-bucket-name', type: 'text', maxLength: 100, value: newBucket,
                placeholder: '新分册名称', 'aria-label': '新分册名称', autoFocus: true,
                onChange: event => setNewBucket(event.target.value),
                onKeyDown: event => {
                  if (event.key === 'Enter') { event.preventDefault(); void addBucket() }
                  if (event.key === 'Escape') { event.preventDefault(); cancelBucket() }
                } }),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', disabled: !newBucket.trim(), onClick: addBucket }, '确认'),
              h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', onClick: cancelBucket }, '取消')) : null) : null),
        h(WorldbookRuleList, { label: '卡片规则条目', count: onCount === entries.length ? entries.length + ' 条' : onCount + ' / ' + entries.length + ' 条启用',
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
              worldbookRuleSummary(draft.title, { badge: !draft.enabled ? '已停用' : draft.mode === 'always' ? '' : draft.mode,
                sensitive: draft.mode === 'nsfw' || /nsfw|露骨/i.test(draft.title) }),
              h('div', { className: 'dti-worldbook-entry-body' },
                isEditing ? h(React.Fragment, null,
                  h('label', { className: 'dti-card-worldbook-field' }, '条目名称',
                    h('input', { className: 'dti-control', type: 'text', value: draft.title, maxLength: 200,
                      'aria-label': '卡片条目标题 ' + entry.id,
                      onChange: event => patchSoon(current.id, entry.id, { title: event.target.value }) })),
                  h('label', { className: 'dti-card-worldbook-field' }, '内容',
                    h('textarea', { className: 'dti-control dti-card-worldbook-content', value: draft.content, maxLength: 100000,
                      'aria-label': '卡片条目内容 ' + entry.id,
                      onChange: event => patchSoon(current.id, entry.id, { content: event.target.value }) })))
                  : h('div', { className: 'dti-card-worldbook-preview' }, String(draft.content).trim() || '（这条还没有内容）'),
                h('div', { className: 'dti-worldbook-entry-options' },
                  isEditing ? h('label', { className: 'dti-card-worldbook-field' }, '档位',
                    h('select', { className: 'dti-control', value: modeOpen ? '__custom__' : draft.mode, 'aria-label': '卡片条目档位 ' + entry.id,
                      onChange: event => {
                        const value = event.target.value
                        if (value === '__custom__') { setCustomMode(all => ({ ...all, [key]: true })); return }
                        setCustomMode(all => ({ ...all, [key]: false }))
                        void patchNow(current.id, entry.id, { mode: value })
                      } },
                      CARD_WB_MODES.map(([mode, label]) => h('option', { key: mode, value: mode }, label)),
                      modeIsCustom && !modeOpen ? h('option', { key: '__current__', value: draft.mode }, draft.mode) : null,
                      h('option', { key: '__custom__', value: '__custom__' }, '自定义档位…')),
                    modeOpen || modeIsCustom ? h('input', { className: 'dti-control', type: 'text', maxLength: 24,
                      value: modeIsCustom ? draft.mode : '', placeholder: '用NAI生图前读', 'aria-label': '自定义档位 ' + entry.id,
                      onChange: event => {
                        const value = event.target.value
                        if (!value.trim()) { mergeDraft(current.id, entry.id, { mode: value }); setNote('输入中…'); setError(''); return }
                        if (!/[\r\n\t]/.test(value) && value.trim().length <= 24) patchSoon(current.id, entry.id, { mode: value })
                      } }) : null) : null,
                  h('label', null, h('input', { type: 'checkbox', checked: draft.enabled,
                    onChange: event => patchNow(current.id, entry.id, { enabled: event.target.checked }) }), '启用')),
                isEditing ? h('small', { className: 'dti-card-worldbook-hint' }, CARD_WB_HINT[draft.mode] || CARD_WB_CUSTOM_HINT, ' 改动自动保存。') : null,
                h('div', { className: 'dti-worldbook-actions' },
                  h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action',
                    onClick: () => { if (isEditing) void flush(); setEditing(isEditing ? '' : entry.id) } }, isEditing ? '完成编辑' : '编辑'),
                  h('button', { type: 'button', className: 'dti-secondary dti-worldbook-action', 'data-danger': true,
                    onClick: () => removeEntry(entry.id, draft.title) }, '删除条目'))))
          }) : h('p', { className: 'dti-worldbook-status' }, '这一册还没有条目。')))
    }
