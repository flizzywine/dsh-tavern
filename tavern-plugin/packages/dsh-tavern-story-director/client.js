window.__ModuleLoader__.load({
  id: 'dsh-tavern-story-director',
  factory(require) {
    const React = require('react')
    const { MarkdownText, Menu, IconSendOutlineRegular, IconStopFillRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const plugin = 'dsh-tavern-story-director'
    const panelKind = 'tavern-plugin:' + plugin + ':director'
    const conversationSlot = 'tavern.director.conversation'
    const NativeView = React.createContext('chat')
    const nativeViews = [
      ['chat', (globalThis.__dshTavernT?.("viewTabs.00d4cbaf") ?? "对话")], ['trajectory', (globalThis.__dshTavernT?.("viewTabs.1c508a1c") ?? "轨迹")], ['dsh-tavern:gallery', (globalThis.__dshTavernT?.("common.7032f8c7") ?? "画廊")], ['dsh-tavern:full-context', (globalThis.__dshTavernT?.("common.b05d4d87") ?? "完整上下文")]
    ]
    const questionLimit = 4000
    const guideLimit = 1600
    const queueLimit = 24
    const characterFieldLimit = 4000
    const getCharacterFields = () => [
      ['identity', (globalThis.__dshTavernT?.("storyLedger.0d0b9589") ?? "身份")],
      ['personality', (globalThis.__dshTavernT?.("common.492e0da9") ?? "性格")],
      ['appearance', (globalThis.__dshTavernT?.("imageMain.325f68a1") ?? "外貌")],
      ['speechStyle', (globalThis.__dshTavernT?.("storyDirectorClient.d0969055") ?? "说话方式")],
      ['narrativeRole', (globalThis.__dshTavernT?.("storyDirectorClient.56813910") ?? "剧情作用")]
    ]
    const getPromptTemplates = () => [
      [(globalThis.__dshTavernT?.("storyDirectorClient.b2b02a52") ?? "讨论后续剧情"), (globalThis.__dshTavernT?.("storyDirectorClient.2cee65c0") ?? "结合当前局势和已有目标，和我讨论接下来几轮的剧情。给我几个可选走向，说说各自的切入点、可能的冲突，以及可以回收的伏笔。")],
      [(globalThis.__dshTavernT?.("storyDirectorClient.1ea4f773") ?? "调控剧情节奏"), (globalThis.__dshTavernT?.("storyDirectorClient.5c392c8f") ?? "和我商量接下来几轮怎么调整节奏。看看哪些发展该加快，哪些该放慢，以及需要留多少铺垫、阻力和角色反应空间。")],
      [(globalThis.__dshTavernT?.("conversationSettings.e751bfb4") ?? "人物设计"), (globalThis.__dshTavernT?.("storyDirectorClient.25587c31") ?? "根据当前剧情和已有设定，为本局需要补充或新登场的重要人物设计完整档案，并保存到本局世界书。先查阅本局世界书和已有人物档案，已有完整设定的直接复用；新设计或修订的人物补全身份、性格、外貌（含日常穿着）、说话方式和剧情作用五项。")]
    ]

    const getMarkdownLabels = () => ({ code: { copyLabel: (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制"), copiedLabel: (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制"),
      toolbarLabels: { codeLabel: (globalThis.__dshTavernT?.("storyDirectorClient.33246dda") ?? "代码"), wrapLabel: (globalThis.__dshTavernT?.("stageAssetPackCardUi.156ab43e") ?? "换行"), unwrapLabel: (globalThis.__dshTavernT?.("storyDirectorClient.3c91fb28") ?? "取消换行") } }, footnotes: '' })

    function Prose({ text, streaming }) {
      if (!text) return null
      return MarkdownText ? h(MarkdownText, { text, streaming, labels: getMarkdownLabels() }) : h('p', null, text)
    }

    const modelKey = selection => selection ? JSON.stringify([selection.provider, selection.model]) : ''

    function ModelPicker({ catalog, model, disabled, failed, retry, choose }) {
      const [open, setOpen] = React.useState(false)
      const selections = new Map()
      const groups = (catalog ?? []).filter(group => group.models.length)
      const items = groups.flatMap(group => [
        { type: 'label', id: 'provider:' + group.provider, text: group.providerName || group.provider },
        ...group.models.map(entry => {
          const selection = { provider: group.provider, model: entry.id }
          const id = modelKey(selection)
          const label = entry.name || entry.id
          selections.set(id, selection)
          return { id, label }
        })
      ])
      if (failed) items.push({ id: '$retry', label: (globalThis.__dshTavernT?.("storyDirectorClient.77a03e38") ?? "重新加载模型列表") })
      if (!items.length) items.push({ id: '$status', label: catalog ? (globalThis.__dshTavernT?.("storyDirectorClient.28c223e1") ?? "暂无可用模型") : (globalThis.__dshTavernT?.("common.8c086d03") ?? "正在加载模型…"), disabled: true })
      const selected = modelKey(model)
      const label = items.find(item => item.id === selected)?.label ?? model?.model ?? (globalThis.__dshTavernT?.("storyDirectorClient.888e2b7e") ?? "选择导演模型")

      React.useEffect(() => { if (disabled) setOpen(false) }, [disabled])

      return h('div', { className: 'tavern-director-model' }, h(Menu, {
        open: open && !disabled,
        anchor: h('button', {
          type: 'button', className: 'tavern-director-model-button', disabled,
          'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.40c9ba97") ?? "侧边导演模型"), 'aria-haspopup': 'menu', 'aria-expanded': open && !disabled,
          title: label, onClick: () => setOpen(value => !value)
        }, h('span', null, label)),
        items, selectedIds: selected ? [selected] : [],
        onClose: () => setOpen(false),
        onSelect: id => {
          setOpen(false)
          if (id === '$retry') retry()
          else if (id !== selected && selections.has(id)) void choose(selections.get(id))
        },
        align: 'end', portal: true, dense: true
      }))
    }

    function RequestDetails({ request, instruction }) {
      if (!request?.prompt && !instruction) return null
      return h('details', { className: 'tavern-director-request' }, h('summary', null, (globalThis.__dshTavernT?.("storyDirectorClient.18aca338") ?? "本次输入")),
        request?.system && h('pre', null, request.system),
        request?.systemTruncated && h('p', null, (globalThis.__dshTavernT?.("storyDirectorClient.ac9c513e") ?? "侧栏显示了系统前缀的前 6,000 字符。完整前缀可查看子代理轨迹。")),
        h('pre', null, request?.prompt || instruction),
        request?.truncated && h('p', null, (globalThis.__dshTavernT?.("storyDirectorClient.0eb6234b") ?? "侧栏显示了本次输入的前 9,000 字符。")))
    }

    function Process({ item, request, trace }) {
      const hasCharacters = Boolean(item.savedCharacters?.length || item.removedCharacters?.length)
      if (!(item.reasoning || item.error || item.toolStatus || item.applied || hasCharacters || item.traceSessionId || item.model?.model || request)) return null
      const guideUpdated = item.applied
        ? (Array.isArray(item.appliedQueue)
          ? (item.appliedQueue.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.730fb5d6", { p0: item.appliedQueue.length }) : (`已更新 Guide 队列（${item.appliedQueue.length} 条）`)) : (globalThis.__dshTavernT?.("storyDirectorClient.9e2e527c") ?? "已清空待用 Guide"))
          : (item.appliedGuide === '' ? (globalThis.__dshTavernT?.("storyDirectorClient.dd1071a7") ?? "已清除 Guide") : (globalThis.__dshTavernT?.("storyDirectorClient.d3b9fd36") ?? "已更新 Guide")))
        : ''
      const characterUpdated = [
        item.savedCharacters?.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.1d57699b", { p0: item.savedCharacters.join('、') }) : (`已保存人物档案：${item.savedCharacters.join('、')}`)) : '',
        item.removedCharacters?.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.a1949b7a", { p0: item.removedCharacters.join('、') }) : (`已删除人物档案：${item.removedCharacters.join('、')}`)) : ''
      ].filter(Boolean).join('；')
      return h('div', { className: 'tavern-director-process' },
        item.reasoning && h('details', { className: 'tavern-director-reasoning' },
          h('summary', null, item.live ? (globalThis.__dshTavernT?.("storyDirectorClient.04bd77cc") ?? "模型推理中") : (globalThis.__dshTavernT?.("storyDirectorClient.db22efda") ?? "模型推理")), h('pre', null, item.reasoning)),
        h('details', null,
          h('summary', null, item.toolStatus || [guideUpdated, characterUpdated].filter(Boolean).join('；') || (globalThis.__dshTavernT?.("storyDirectorClient.78e18314") ?? "工作过程")),
          item.error && h('p', { role: 'alert' }, item.error),
          item.model?.model && h('p', null, [item.model.provider, item.model.model].filter(Boolean).join(' · ')),
          item.applied && Array.isArray(item.appliedQueue) && h('pre', null,
            item.appliedQueue.length ? item.appliedQueue.map((entry, idx) => `${idx + 1}. ${entry}`).join('\n') : (globalThis.__dshTavernT?.("storyDirectorClient.43885b1c") ?? "待用 Guide 已清空。")),
          item.applied && !Array.isArray(item.appliedQueue) && item.appliedGuide !== undefined && h('pre', null, item.appliedGuide || (globalThis.__dshTavernT?.("storyDirectorClient.e532a109") ?? "Guide 已清空。")),
          item.savedCharacters?.length > 0 && h('p', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.d58d1ed9", { p0: item.savedCharacters.join('、') }) : ('已写入世界书：' + item.savedCharacters.join('、')))),
          item.removedCharacters?.length > 0 && h('p', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.a1949b7a", { p0: item.removedCharacters.join('、') }) : ('已删除人物档案：' + item.removedCharacters.join('、')))),
          h(RequestDetails, { request }),
          item.traceSessionId && h('button', {
            type: 'button', className: 'tavern-director-guide-button', onClick: () => trace(item.traceSessionId)
          }, (globalThis.__dshTavernT?.("storyDirectorClient.4ae36d0f") ?? "查看子代理轨迹"))))
    }

    function GuideQueuePanel({ id, queue, disabled, onSave }) {
      const pending = queue?.pending ?? []
      const used = queue?.used ?? []
      const [draft, setDraft] = React.useState('')
      const [editing, setEditing] = React.useState(null)
      const [inserting, setInserting] = React.useState(null)

      React.useEffect(() => {
        setEditing(current => current && current.index < pending.length ? current : null)
        setInserting(current => current && current.index <= pending.length ? current : null)
      }, [pending.length])

      async function addEntry(event) {
        event?.preventDefault()
        const text = draft.trim()
        if (!text || disabled || pending.length >= queueLimit) return
        if (await onSave([...pending, text])) setDraft('')
      }

      async function saveInsert(event) {
        event?.preventDefault()
        if (!inserting || disabled || pending.length >= queueLimit) return
        const text = inserting.text.trim()
        if (!text) return
        const next = pending.slice()
        next.splice(inserting.index, 0, text)
        if (await onSave(next)) setInserting(null)
      }

      async function saveEdit(event) {
        event?.preventDefault()
        if (!editing || disabled) return
        const text = editing.text.trim()
        if (!text) return
        const next = pending.map((item, idx) => idx === editing.index ? text : item)
        if (await onSave(next)) setEditing(null)
      }

      async function moveEntry(index, delta) {
        const target = index + delta
        if (disabled || target < 0 || target >= pending.length) return
        const next = pending.slice()
        ;[next[index], next[target]] = [next[target], next[index]]
        if (await onSave(next)) { setEditing(null); setInserting(null) }
      }

      async function removeEntry(index) {
        if (disabled) return
        const next = pending.filter((_, idx) => idx !== index)
        if (await onSave(next)) { setEditing(null); setInserting(null) }
      }

      async function clearPending() {
        if (disabled || !pending.length) return
        if (await onSave([])) { setEditing(null); setInserting(null) }
      }

      return h('div', { id, className: 'tavern-director-guide tavern-director-queue', role: 'region', 'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.0823b236") ?? "Guide 队列") },
        h('div', { className: 'tavern-director-queue-head' },
          h('div', { className: 'tavern-director-queue-title' },
            h('strong', null, (globalThis.__dshTavernT?.("storyDirectorClient.0823b236") ?? "Guide 队列")),
            h('span', { className: 'tavern-director-queue-summary' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.4afbcf47", { p0: pending.length, p1: used.length }) : (`待用 ${pending.length} · 已用 ${used.length}`)))),
          pending.length > 0 && h('button', {
            type: 'button', className: 'tavern-director-guide-button', disabled,
            onClick: clearPending
          }, (globalThis.__dshTavernT?.("storyDirectorClient.e7c81742") ?? "清空待用"))),
        used.length > 0 && h('details', { className: 'tavern-director-queue-used' },
          h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.30edb4fb", { p0: used.length }) : (`已用 ${used.length} 条`))),
          h('ol', { className: 'tavern-director-queue-used-list' },
            used.map((entry, idx) => h('li', { key: `${entry.turn}-${idx}`, className: 'tavern-director-queue-used-item' },
              h('span', { className: 'tavern-director-queue-turn' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f42378a0", { p0: entry.turn }) : (`第 ${entry.turn} 轮`))),
              h('p', { className: 'tavern-director-queue-text' }, entry.text))))),
        pending.length === 0
          ? h('p', { className: 'tavern-director-queue-empty' }, (globalThis.__dshTavernT?.("storyDirectorClient.1077fa3b") ?? "队列为空，下一轮不会注入 Guide。"))
          : h('ol', { className: 'tavern-director-queue-list' },
            pending.map((item, index) => {
              const isEditing = editing?.index === index
              const isInserting = inserting?.index === index
              return h(React.Fragment, { key: `${index}-${item.slice(0, 24)}` },
                isInserting && h('li', { className: 'tavern-director-queue-item', 'data-inserting': 'true' },
                  h('div', { className: 'tavern-director-queue-item-head' },
                    h('span', { className: 'tavern-director-queue-badge', 'data-next': index === 0 ? 'true' : undefined },
                      index === 0 ? (globalThis.__dshTavernT?.("storyDirectorClient.ea4dc267") ?? "插入到队头（下一轮）") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.6e2baa7d", { p0: index + 1 }) : (`插入到第 ${index + 1} 条之前`)))),
                  h('form', { className: 'tavern-director-queue-edit', onSubmit: saveInsert },
                    h('textarea', {
                      value: inserting.text, rows: 2, maxLength: guideLimit, disabled,
                      'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.f92a38d1", { p0: index + 1 }) : (`在第 ${index + 1} 条之前插入 Guide`)),
                      placeholder: (globalThis.__dshTavernT?.("storyDirectorClient.a4234f68") ?? "输入要插入的 Guide…"),
                      onChange: event => setInserting({ ...inserting, text: event.currentTarget.value }),
                      onKeyDown: event => {
                        if (event.key === 'Escape') { event.preventDefault(); setInserting(null) }
                        else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                          event.preventDefault()
                          void saveInsert()
                        }
                      }
                    }),
                    h('div', { className: 'tavern-director-queue-edit-actions' },
                      h('button', { type: 'submit', className: 'tavern-director-queue-primary', disabled: disabled || !inserting.text.trim() }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.022bf328") ?? "插入")),
                      h('button', { type: 'button', className: 'tavern-director-guide-button', disabled, onClick: () => setInserting(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))))),
                h('li', {
                  className: 'tavern-director-queue-item',
                  'data-next': index === 0 ? 'true' : undefined
                },
                  h('div', { className: 'tavern-director-queue-item-head' },
                    h('span', { className: 'tavern-director-queue-badge', 'data-next': index === 0 ? 'true' : undefined },
                      index === 0 ? (globalThis.__dshTavernT?.("backgroundWait.74aa2fe4") ?? "下一轮") : `#${index + 1}`),
                    !isEditing && h('div', { className: 'tavern-director-queue-actions' },
                      h('button', {
                        type: 'button', className: 'tavern-director-queue-icon',
                        'aria-label': (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移"), title: (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移"), disabled: disabled || index === 0,
                        onClick: () => void moveEntry(index, -1)
                      }, '↑'),
                      h('button', {
                        type: 'button', className: 'tavern-director-queue-icon',
                        'aria-label': (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移"), title: (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移"), disabled: disabled || index === pending.length - 1,
                        onClick: () => void moveEntry(index, 1)
                      }, '↓'),
                      h('button', {
                        type: 'button', className: 'tavern-director-guide-button',
                        title: index === 0 ? (globalThis.__dshTavernT?.("storyDirectorClient.2feece82") ?? "插入到队头") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.6e2baa7d", { p0: index + 1 }) : (`插入到第 ${index + 1} 条之前`)),
                        disabled: disabled || pending.length >= queueLimit,
                        onClick: () => { setEditing(null); setInserting({ index, text: '' }) }
                      }, (globalThis.__dshTavernT?.("storyDirectorClient.27ec2d53") ?? "前插")),
                      h('button', {
                        type: 'button', className: 'tavern-director-guide-button',
                        disabled, onClick: () => { setInserting(null); setEditing({ index, text: item }) }
                      }, (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑")),
                      h('button', {
                        type: 'button', className: 'tavern-director-guide-button',
                        'data-danger': 'true', disabled,
                        onClick: () => void removeEntry(index)
                      }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")))),
                  isEditing
                    ? h('form', { className: 'tavern-director-queue-edit', onSubmit: saveEdit },
                      h('textarea', {
                        value: editing.text, rows: 3, maxLength: guideLimit, disabled,
                        'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.bd694e93", { p0: index + 1 }) : (`编辑第 ${index + 1} 条 Guide`)),
                        onChange: event => setEditing({ ...editing, text: event.currentTarget.value }),
                        onKeyDown: event => {
                          if (event.key === 'Escape') { event.preventDefault(); setEditing(null) }
                          else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                            event.preventDefault()
                            void saveEdit()
                          }
                        }
                      }),
                      h('div', { className: 'tavern-director-queue-edit-actions' },
                        h('button', { type: 'submit', className: 'tavern-director-queue-primary', disabled: disabled || !editing.text.trim() }, (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存")),
                        h('button', { type: 'button', className: 'tavern-director-guide-button', disabled, onClick: () => setEditing(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))))
                    : h('p', { className: 'tavern-director-queue-text' }, item)))
            })),
        h('form', { className: 'tavern-director-queue-add', onSubmit: addEntry },
          h('textarea', {
            id: id + '-new', value: draft, rows: 2, maxLength: guideLimit,
            disabled: disabled || pending.length >= queueLimit,
            'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.7875827d") ?? "添加 Guide 条目"),
            placeholder: pending.length >= queueLimit ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.cd515c67", { p0: queueLimit }) : (`已达到上限（${queueLimit} 条）`)) : (globalThis.__dshTavernT?.("storyDirectorClient.04055e6e") ?? "输入一条 Guide，按顺序加入队尾…"),
            onChange: event => setDraft(event.currentTarget.value),
            onKeyDown: event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault()
                void addEntry()
              }
            }
          }),
          h('div', { className: 'tavern-director-queue-add-bar' },
            h('span', { className: 'tavern-director-queue-hint' }, (globalThis.__dshTavernT?.("storyDirectorClient.c7485283") ?? "每轮注入队头一条，留空即不注入")),
            h('button', {
              type: 'submit', className: 'tavern-director-queue-primary',
              disabled: disabled || !draft.trim() || pending.length >= queueLimit
            }, (globalThis.__dshTavernT?.("storyDirectorClient.a6bccc50") ?? "加入队尾")))))
    }

    function characterDraftOf(character) {
      const byKey = Object.fromEntries((character.sections ?? []).map(section => [section.key, section.text]))
      return {
        name: character.name,
        aliases: (character.aliases ?? []).join('、'),
        identity: byKey.identity ?? character.identity ?? '',
        personality: byKey.personality ?? '',
        appearance: byKey.appearance ?? '',
        speechStyle: byKey.speechStyle ?? '',
        narrativeRole: byKey.narrativeRole ?? character.narrativeRole ?? ''
      }
    }

    function CharacterArchivePanel({ id, archive, loading, disabled, error, notice, onRefresh, onSave, onRemove }) {
      const characters = archive?.characters ?? []
      const [editing, setEditing] = React.useState(null)
      const [confirming, setConfirming] = React.useState('')

      React.useEffect(() => {
        setEditing(current => current && characters.some(item => item.name === current.name) ? current : null)
        setConfirming(current => current && characters.some(item => item.name === current) ? current : '')
      }, [characters])

      async function saveEdit(event) {
        event?.preventDefault()
        if (!editing || disabled) return
        if (getCharacterFields().some(([key]) => !editing[key].trim())) return
        const aliases = editing.aliases.split(/[、,，\n]+/).map(item => item.trim()).filter(Boolean)
        const ok = await onSave({
          name: editing.name,
          aliases,
          identity: editing.identity.trim(),
          personality: editing.personality.trim(),
          appearance: editing.appearance.trim(),
          speechStyle: editing.speechStyle.trim(),
          narrativeRole: editing.narrativeRole.trim()
        })
        if (ok) setEditing(null)
      }

      async function removeEntry(targetName) {
        if (disabled) return
        if (await onRemove(targetName)) {
          setConfirming('')
          setEditing(current => current?.name === targetName ? null : current)
        }
      }

      const editReady = Boolean(editing && getCharacterFields().every(([key]) => editing[key].trim()))

      return h('div', { id, className: 'tavern-director-guide tavern-director-queue tavern-director-characters', role: 'region', 'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.1a86c16f") ?? "人物档案") },
        h('div', { className: 'tavern-director-queue-head' },
          h('div', { className: 'tavern-director-queue-title' },
            h('strong', null, (globalThis.__dshTavernT?.("storyDirectorClient.1a86c16f") ?? "人物档案")),
            h('span', { className: 'tavern-director-queue-summary' }, archive ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.71f07b17", { p0: characters.length }) : (`${characters.length} 份`)) : (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))),
          h('button', {
            type: 'button', className: 'tavern-director-guide-button', disabled: disabled || loading,
            onClick: onRefresh
          }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"))),
        error && h('p', { className: 'tavern-director-character-alert', role: 'alert' }, error),
        notice && h('p', { className: 'tavern-director-queue-hint', role: 'status' }, notice),
        !archive && loading
          ? h('p', { className: 'tavern-director-queue-empty' }, (globalThis.__dshTavernT?.("storyDirectorClient.c50792e0") ?? "正在读取人物档案…"))
          : characters.length === 0
            ? h('p', { className: 'tavern-director-queue-empty' }, (globalThis.__dshTavernT?.("storyDirectorClient.26772757") ?? "本局还没有人物档案。点击下方「人物设计」让导演生成。"))
            : h('div', { className: 'tavern-director-character-list' },
              characters.map(character => {
                const isEditing = editing?.name === character.name
                const isConfirming = confirming === character.name
                return h('details', {
                  key: character.name,
                  className: 'tavern-director-queue-item tavern-director-character-item',
                  open: isEditing || isConfirming ? true : undefined
                },
                  h('summary', { className: 'tavern-director-character-summary' },
                    h('span', { className: 'tavern-director-character-heading' },
                      h('strong', null, character.name),
                      character.identity && h('span', { className: 'tavern-director-character-sub' }, character.identity))),
                  h('div', { className: 'tavern-director-character-body' },
                    isEditing
                      ? h('form', { className: 'tavern-director-queue-edit', onSubmit: saveEdit },
                        h('label', { className: 'tavern-director-character-field' },
                          h('span', null, (globalThis.__dshTavernT?.("storyDirectorClient.26444583") ?? "别名（选填，用顿号或逗号分隔）")),
                          h('input', {
                            type: 'text', value: editing.aliases, disabled,
                            'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.5e92c156", { p0: character.name }) : (`${character.name}的别名`)),
                            placeholder: (globalThis.__dshTavernT?.("storyDirectorClient.4fbf27c3") ?? "例如：青灯客、老沈"),
                            onChange: event => setEditing({ ...editing, aliases: event.currentTarget.value }),
                            onKeyDown: event => { if (event.key === 'Escape') { event.preventDefault(); setEditing(null) } }
                          })),
                        getCharacterFields().map(([key, label]) => h('label', { key, className: 'tavern-director-character-field' },
                          h('span', null, label),
                          h('textarea', {
                            value: editing[key], rows: 2, maxLength: characterFieldLimit, disabled,
                            'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.ddc49a83", { p0: character.name, p1: label }) : (`${character.name}的${label}`)),
                            onChange: event => setEditing({ ...editing, [key]: event.currentTarget.value }),
                            onKeyDown: event => {
                              if (event.key === 'Escape') { event.preventDefault(); setEditing(null) }
                              else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                                event.preventDefault()
                                void saveEdit()
                              }
                            }
                          }))),
                        h('div', { className: 'tavern-director-queue-edit-actions' },
                          h('button', { type: 'submit', className: 'tavern-director-queue-primary', disabled: disabled || !editReady }, (globalThis.__dshTavernT?.("common.60b4ae90") ?? "保存修改")),
                          h('button', { type: 'button', className: 'tavern-director-guide-button', disabled, onClick: () => setEditing(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))))
                      : h(React.Fragment, null,
                        (character.aliases?.length > 0 || character.sections?.length > 0) && h('dl', { className: 'tavern-director-character-dl' },
                          character.aliases?.length > 0 && h('div', null, h('dt', null, (globalThis.__dshTavernT?.("storyDirectorClient.ec537c54") ?? "别名")), h('dd', null, character.aliases.join('、'))),
                          (character.sections ?? []).map(section => h('div', { key: section.key },
                            h('dt', null, section.label), h('dd', null, section.text)))),
                        isConfirming
                          ? h('div', { className: 'tavern-director-character-confirm', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.b1647358") ?? "确认删除人物档案") },
                            h('p', { className: 'tavern-director-queue-hint' }, (globalThis.__dshTavernT?.("storyDirectorClient.dc344ade") ?? "删除档案会移除本局自动生成且未被手动修改的世界书条目。")),
                            h('div', { className: 'tavern-director-queue-edit-actions' },
                              h('button', { type: 'button', className: 'tavern-director-guide-button', disabled, onClick: () => setConfirming('') }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
                              h('button', { type: 'button', className: 'tavern-director-guide-button', 'data-danger': 'true', disabled, onClick: () => void removeEntry(character.name) }, (globalThis.__dshTavernT?.("assetPackUi.3c06abe1") ?? "确认删除"))))
                          : h('div', { className: 'tavern-director-queue-edit-actions' },
                            h('button', {
                              type: 'button', className: 'tavern-director-guide-button', disabled,
                              onClick: () => { setConfirming(''); setEditing(characterDraftOf(character)) }
                            }, (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑")),
                            h('button', {
                              type: 'button', className: 'tavern-director-guide-button', 'data-danger': 'true', disabled,
                              onClick: () => { setEditing(null); setConfirming(character.name) }
                            }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))))))
              })))
    }

    function NativeConversation({ gameId, traceId, native, fallback }) {
      const { sessions, SessionProvider, renderSlot } = native
      const [reference, setReference] = React.useState(null)
      React.useEffect(() => {
        const controller = new AbortController()
        let retained
        function release() {
          retained?.release()
          retained = null
        }
        try {
          retained = sessions.retain({ parentSessionId: gameId, childSessionId: traceId, mode: 'unknown' },
            { source: 'sidebarChat', facets: { conversation: true }, signal: controller.signal })
          retained.ready.then(() => {
            if (!controller.signal.aborted) setReference(retained)
          }, release)
        } catch {
          // The sidebar remains usable while a previous trace is unavailable.
        }
        return () => { controller.abort(); release() }
      }, [gameId, traceId, sessions])

      if (!reference) return fallback
      return h('div', { className: 'tavern-director-native' },
        h(SessionProvider, { session: reference }, renderSlot(conversationSlot, {})))
    }

    function DirectorConversationView({ renderSlot }) {
      return renderSlot('conversation.session', { view: React.useContext(NativeView) })
    }

    function DirectorConversation({ renderFactorySlot }) {
      const [view, setView] = React.useState('chat')
      return h(NativeView.Provider, { value: view },
        h('div', { className: 'tavern-director-native-tabs', role: 'tablist', 'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.22e53088") ?? "导演会话视图") },
          nativeViews.map(([id, label]) => h('button', {
            key: id, type: 'button', role: 'tab', 'aria-selected': view === id, onClick: () => setView(id)
          }, label))),
        renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }, {
          slots: { views: DirectorConversationView }
        }))
    }

    function DirectorPanel({ ui, gameId, visible, openTrace, native }) {
      const [state, setState] = React.useState(null)
      const [activity, setActivity] = React.useState(null)
      const [question, setQuestion] = React.useState('')
      const [sending, setSending] = React.useState(null)
      const [switching, setSwitching] = React.useState(false)
      const [resetting, setResetting] = React.useState(false)
      const [compactingLocal, setCompactingLocal] = React.useState(false)
      const [compactNotice, setCompactNotice] = React.useState('')
      const [error, setError] = React.useState('')
      const [loadAttempt, reload] = React.useState(0)
      const [guideOpen, setGuideOpen] = React.useState(false)
      const [charactersOpen, setCharactersOpen] = React.useState(false)
      const [charactersArchive, setCharactersArchive] = React.useState(null)
      const [charactersLoading, setCharactersLoading] = React.useState(false)
      const [charactersWorking, setCharactersWorking] = React.useState(false)
      const [charactersError, setCharactersError] = React.useState('')
      const [charactersNotice, setCharactersNotice] = React.useState('')
      const [models, setModels] = React.useState(null)
      const [modelLoadFailed, setModelLoadFailed] = React.useState(false)
      const [modelLoadAttempt, reloadModels] = React.useState(0)
      const retry = React.useRef(null)
      const submitting = React.useRef(null)
      const transcript = React.useRef(null)
      const composerInput = React.useRef(null)
      const pinned = React.useRef(true)
      const characterRequest = React.useRef(0)
      const guidePanelId = React.useId()
      const charactersPanelId = React.useId()

      React.useEffect(() => {
        if (visible === false) return
        let disposed = false
        let observed = false
        ui.callHost(plugin + '/state', { gameId }).then(value => {
          if (!disposed && !observed) setState(value)
        }, failure => {
          if (!disposed && !observed) setError(failure.message || String(failure))
        })
        const unwatch = ui.watchState(gameId, 'director', value => {
          if (!disposed && value) {
            observed = true
            setState(value)
          }
        })
        const unwatchRun = ui.watchState(gameId, 'director-run', value => { if (!disposed) setActivity(value) })
        return () => { disposed = true; unwatch(); unwatchRun() }
      }, [ui, gameId, visible, loadAttempt])

      const queue = state?.guideQueue ?? { used: [], pending: [], usedCount: 0 }
      const pendingQueue = queue.pending ?? []
      const watchQueue = guideOpen || pendingQueue.length > 0
      React.useEffect(() => {
        if (!watchQueue || visible === false || typeof ui.watchTurnState !== 'function') return
        let disposed = false, version, request = 0
        const stop = ui.watchTurnState(gameId, current => {
          const id = `${current.turn}:${current.textVersion}`
          if (id === version) return
          version = id
          const ordinal = ++request
          void ui.callHost(plugin + '/state', { gameId }).then(value => {
            if (!disposed && ordinal === request) setState(current => current ? { ...current, guideQueue: value.guideQueue } : current)
          }, () => {})
        })
        return () => { disposed = true; stop() }
      }, [ui, gameId, visible, watchQueue])

      React.useEffect(() => {
        if (!guideOpen || visible === false) return
        let disposed = false
        void ui.callHost(plugin + '/state', { gameId }).then(value => {
          if (!disposed) setState(current => current ? { ...current, guideQueue: value.guideQueue } : value)
        }, () => {})
        return () => { disposed = true }
      }, [ui, gameId, visible, guideOpen])

      const refreshCharacters = React.useCallback(async () => {
        const ordinal = ++characterRequest.current
        setCharactersLoading(true)
        setCharactersError('')
        try {
          const result = await ui.callHost(plugin + '/characters', { gameId })
          if (ordinal === characterRequest.current) {
            setCharactersArchive(result ?? { revision: 0, updatedAt: 0, characters: [] })
            setState(current => current ? { ...current, characterCount: result?.characters?.length ?? 0 } : current)
          }
        } catch (failure) {
          if (ordinal === characterRequest.current) setCharactersError(failure.message || String(failure))
        } finally {
          if (ordinal === characterRequest.current) setCharactersLoading(false)
        }
      }, [ui, gameId])

      React.useEffect(() => {
        if (!charactersOpen || visible === false) return
        void refreshCharacters()
        return () => { ++characterRequest.current }
      }, [charactersOpen, visible, refreshCharacters])

      React.useEffect(() => {
        if (visible === false) return
        let active = true
        setModelLoadFailed(false)
        ui.callHost(plugin + '/models', { gameId }).then(result => {
          if (active) setModels(result)
        }, () => {
          if (active) setModelLoadFailed(true)
        })
        return () => { active = false }
      }, [ui, gameId, visible, modelLoadAttempt])

      React.useLayoutEffect(() => {
        if (transcript.current && pinned.current) transcript.current.scrollTop = transcript.current.scrollHeight
      }, [state?.turns, state?.reviews, sending, activity, visible])

      React.useLayoutEffect(() => {
        const field = composerInput.current
        if (!field || window.CSS?.supports('field-sizing', 'content')) return
        field.style.height = ''
        if (question) {
          field.style.height = '0px'
          field.style.height = `${field.scrollHeight}px`
        }
      }, [question, visible])

      function applyResponse(next) {
        setState(current => current?.conversationId === state?.conversationId ? next : current)
      }

      async function send() {
        const value = question.trim()
        if (!value || busy || submitting.current) return
        if (retry.current?.question !== value || retry.current.conversationId !== state.conversationId) {
          retry.current = {
            question: value, conversationId: state.conversationId,
            requestId: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
          }
        }
        setError('')
        const request = retry.current
        submitting.current = request
        setQuestion('')
        setSending(request)
        try {
          const next = await ui.callHost(plugin + '/send', { gameId, ...request })
          if (submitting.current !== request) return
          applyResponse(next)
          const doneTurn = next?.turns?.find(turn => turn.id === request.requestId)
          if (doneTurn?.savedCharacters?.length || doneTurn?.removedCharacters?.length) {
            ui.notifyResourceChanges?.(['cards', 'worldbooks'])
            if (charactersOpen) void refreshCharacters()
          }
          setActivity(current => current?.requestId === request.requestId ? null : current)
          retry.current = null
        } catch (failure) {
          if (submitting.current !== request) return
          setQuestion(draft => draft === '' ? question : draft)
          setError(failure.message || String(failure))
        } finally {
          if (submitting.current === request) {
            submitting.current = null
            setSending(null)
          }
        }
      }

      async function resetConversation() {
        if (!window.confirm((globalThis.__dshTavernT?.("storyDirectorClient.9e4610c8") ?? "重开会清空本局的导演对话和 Guide 队列。已写的正文会保留。确定重开？"))) return
        setError('')
        setResetting(true)
        submitting.current = null
        setSending(null)
        try {
          setState(await ui.callHost(plugin + '/reset', { gameId }))
          setActivity(null)
          setQuestion('')
          setGuideOpen(false)
          setCharactersOpen(false)
          retry.current = null
        } catch (failure) {
          if (sending) setQuestion(draft => draft || sending.question)
          setError(failure.message || String(failure))
          reload(value => value + 1)
        } finally {
          setResetting(false)
        }
      }

      async function saveQueue(items) {
        setError('')
        setSwitching(true)
        try {
          const next = await ui.callHost(plugin + '/set-queue', { gameId, items, used: queue.usedCount ?? queue.used.length })
          applyResponse(next)
          return true
        } catch (failure) {
          setError(failure.message || String(failure))
          void ui.callHost(plugin + '/state', { gameId }).then(value => {
            setState(current => current ? { ...current, guideQueue: value.guideQueue } : value)
          }, () => {})
          return false
        } finally {
          setSwitching(false)
        }
      }

      async function saveCharacter(entry) {
        setCharactersError('')
        setCharactersNotice('')
        setCharactersWorking(true)
        try {
          const result = await ui.callHost(plugin + '/save-character', { gameId, ...entry })
          const nextArchive = result?.archive ?? { revision: 0, updatedAt: 0, characters: [] }
          setCharactersArchive(nextArchive)
          setState(current => current ? { ...current, characterCount: nextArchive.characters.length } : current)
          setCharactersNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.4366be17", { p0: result?.saved?.name || entry.name }) : (`已保存「${result?.saved?.name || entry.name}」并同步本局世界书。`)))
          ui.notifyResourceChanges?.(['cards', 'worldbooks'])
          return true
        } catch (failure) {
          setCharactersError(failure.message || String(failure))
          return false
        } finally {
          setCharactersWorking(false)
        }
      }

      async function removeCharacter(targetName) {
        setCharactersError('')
        setCharactersNotice('')
        setCharactersWorking(true)
        try {
          const result = await ui.callHost(plugin + '/remove-character', { gameId, name: targetName })
          const nextArchive = result?.archive ?? { revision: 0, updatedAt: 0, characters: [] }
          setCharactersArchive(nextArchive)
          setState(current => current ? { ...current, characterCount: nextArchive.characters.length } : current)
          setCharactersNotice(result?.removed?.worldbookEdited ? (globalThis.__dshTavernT?.("storyDirectorClient.745a605b") ?? "档案已删除。手动编辑过的世界书条目已保留。") : (globalThis.__dshTavernT?.("storyDirectorClient.71b63fe4") ?? "档案已删除。"))
          ui.notifyResourceChanges?.(['cards', 'worldbooks'])
          return true
        } catch (failure) {
          setCharactersError(failure.message || String(failure))
          return false
        } finally {
          setCharactersWorking(false)
        }
      }

      async function setModel(selection) {
        setError('')
        setSwitching(true)
        try {
          applyResponse(await ui.callHost(plugin + '/set-model', { gameId, selection }))
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setSwitching(false)
        }
      }

      async function trace(sessionId) {
        setError('')
        try { await openTrace({ parentSessionId: gameId, childSessionId: sessionId, mode: 'unknown' }) }
        catch (failure) { setError(failure.message || String(failure)) }
      }

      async function compactDirectorContext() {
        if (!traceId || compacting || waiting || reopening || syncing) return
        setError('')
        setCompactNotice('')
        setCompactingLocal(true)
        try {
          const next = await ui.callHost(plugin + '/compact', { gameId })
          applyResponse(next)
          const msg = next?.lastCompaction?.message || (next?.lastCompaction?.compacted ? '压缩完成' : '没有可压缩的历史')
          const pct = Number.isFinite(next?.contextUsage?.percent) ? `（当前约 ${next.contextUsage.percent}%）` : ''
          setCompactNotice(msg + pct)
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setCompactingLocal(false)
        }
      }

      React.useEffect(() => {
        if (!compactNotice || typeof globalThis.setTimeout !== 'function') return
        const timer = globalThis.setTimeout(() => setCompactNotice(''), 5000)
        return () => globalThis.clearTimeout?.(timer)
      }, [compactNotice])

      async function stop() {
        try {
          if (await ui.callHost(plugin + '/stop', { gameId, runId: activity.id })) {
            setActivity(current => current?.id === activity.id ? null : current)
          }
        } catch (failure) { setError(failure.message || String(failure)) }
      }

      const waiting = Boolean(sending) || state?.phase === 'chat'
      const reopening = resetting || state?.phase === 'reset'
      const compacting = compactingLocal || state?.phase === 'compact'
      const syncing = state?.phase === 'timeline'
      const changingGuide = switching || state?.phase === 'switch' || reopening || syncing || compacting
      const busy = !state?.model || waiting || changingGuide
      const live = !reopening && !syncing ? activity : null
      const messages = state?.turns.slice() ?? []
      const pending = sending ?? (live?.phase === 'chat' ? live : null)
      if (!reopening && pending?.question && !messages.some(turn => turn.id === pending.requestId)) {
        const reply = live?.requestId === pending.requestId ? live : null
        messages.push({ ...reply, id: pending.requestId, question: pending.question, reply: reply?.text,
          live: Boolean(reply), order: (state?.order ?? 0) + 1 })
      }
      const completed = [...messages.map(item => ({ item })), ...(state?.reviews ?? []).map(item => ({ item, review: true }))]
        .sort((a, b) => (a.item.order ?? (a.item.live ? Infinity : 0)) - (b.item.order ?? (b.item.live ? Infinity : 0)))
      const traceId = live?.traceSessionId || state?.traceSessionId || completed.findLast(({ item }) => item.traceSessionId)?.item.traceSessionId
      const contextUsage = state?.contextUsage && Number.isFinite(state.contextUsage.percent) ? state.contextUsage : null
      const formatCompactTokens = value => {
        const n = Number(value)
        if (!Number.isFinite(n) || n < 0) return '0'
        if (n >= 1_000_000) return (Math.round(n / 100_000) / 10) + 'M'
        if (n >= 1_000) return (Math.round(n / 100) / 10) + 'K'
        return String(Math.round(n))
      }

      const guideButton = h('button', {
        type: 'button', className: 'tavern-director-shortcut',
        'data-active': guideOpen ? 'true' : undefined,
        'aria-expanded': guideOpen,
        'aria-controls': guideOpen ? guidePanelId : undefined,
        disabled: !state || reopening,
        onClick: () => {
          setGuideOpen(open => {
            if (!open) setCharactersOpen(false)
            return !open
          })
        }
      }, pendingQueue.length ? `Guide (${pendingQueue.length})` : 'Guide')
      const guidePanel = state && guideOpen && h(GuideQueuePanel, {
        id: guidePanelId, queue, disabled: changingGuide || waiting, onSave: saveQueue
      })
      const characterCount = charactersArchive ? charactersArchive.characters.length : (state?.characterCount ?? 0)
      const charactersButton = h('button', {
        type: 'button', className: 'tavern-director-shortcut',
        'data-active': charactersOpen ? 'true' : undefined,
        'aria-expanded': charactersOpen,
        'aria-controls': charactersOpen ? charactersPanelId : undefined,
        disabled: !state || reopening,
        onClick: () => {
          setCharactersOpen(open => {
            if (!open) {
              setGuideOpen(false)
              setCharactersNotice('')
            }
            return !open
          })
        }
      }, characterCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyDirectorClient.c512fd63", { p0: characterCount }) : (`人物档案 (${characterCount})`)) : (globalThis.__dshTavernT?.("storyDirectorClient.1a86c16f") ?? "人物档案"))
      const charactersPanel = state && charactersOpen && h(CharacterArchivePanel, {
        id: charactersPanelId,
        archive: charactersArchive,
        loading: charactersLoading,
        disabled: changingGuide || waiting || charactersWorking,
        error: charactersError,
        notice: charactersNotice,
        onRefresh: () => { setCharactersNotice(''); void refreshCharacters() },
        onSave: saveCharacter,
        onRemove: removeCharacter
      })
      const currentPromptTemplates = getPromptTemplates()
      const firstParagraph = question.split('\n\n', 1)[0]
      const notes = currentPromptTemplates.some(([, prompt]) => prompt === firstParagraph)
        ? question.slice(firstParagraph.length + 2)
        : question
      const shortcuts = h('div', { className: 'tavern-director-shortcuts', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.995ee8c7") ?? "导演对话快捷操作") },
        guideButton,
        charactersButton,
        h('button', {
          type: 'button', className: 'tavern-director-shortcut', disabled: !traceId || reopening,
          title: traceId ? (globalThis.__dshTavernT?.("storyDirectorClient.57d1139c") ?? "查看当前或最近一次导演轨迹") : (globalThis.__dshTavernT?.("storyDirectorClient.e766a404") ?? "导演运行后可以查看轨迹"),
          onClick: () => trace(traceId)
        }, (globalThis.__dshTavernT?.("common.86ff6f36") ?? "查看轨迹")),
        h('button', {
          type: 'button', className: 'tavern-director-shortcut', disabled: !traceId || reopening || waiting || compacting,
          'aria-busy': compacting || undefined,
          title: compacting ? '正在压缩导演上下文…' : (traceId ? '压缩侧边导演的对话历史以释放上下文空间' : '导演运行后可以压缩上下文'),
          onClick: () => void compactDirectorContext()
        }, compacting ? (globalThis.__dshTavernT?.("common.29e5e0e4") ?? "压缩中…") : (globalThis.__dshTavernT?.("common.14a84866") ?? "压缩上下文")),
        h('button', {
          type: 'button', className: 'tavern-director-shortcut', disabled: !state || reopening || compacting,
          onClick: resetConversation
        }, (globalThis.__dshTavernT?.("storyDirectorClient.db3222d0") ?? "重开对话")),
        currentPromptTemplates.map(([label, prompt]) => {
          const draft = notes.trim() ? prompt + '\n\n' + notes : prompt
          return h('button', {
            key: label, type: 'button', className: 'tavern-director-shortcut', title: prompt,
            disabled: reopening || draft.length > questionLimit,
            onClick: () => { setQuestion(draft); composerInput.current?.focus() }
          }, label)
        }))
      const status = compacting ? '正在压缩导演上下文…' : reopening ? (globalThis.__dshTavernT?.("storyDirectorClient.9009fcb6") ?? "正在重开对话…") : syncing ? (globalThis.__dshTavernT?.("storyDirectorClient.abc7fc0c") ?? "正在同步正文…")
        : waiting && !live?.text ? (globalThis.__dshTavernT?.("storyDirectorClient.6d4ccb18") ?? "导演正在回复…")
        : !state && !error ? (globalThis.__dshTavernT?.("storyDirectorClient.c322f6f7") ?? "正在读取导演对话…")
        : state && !state.model ? (globalThis.__dshTavernT?.("storyDirectorClient.49b4f664") ?? "请先选择侧边导演的模型。")
        : compactNotice || ''
      const requestFor = item => state?.lastRequest?.id === item.id ? state.lastRequest : undefined
      const sendButton = h('button', {
        type: 'submit', className: 'tavern-director-action', disabled: busy || !question.trim(), 'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送"), title: (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送")
      }, IconSendOutlineRegular ? h(IconSendOutlineRegular, { size: 16 }) : (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送"))
      const localTranscript = h('div', {
          className: 'tavern-director-transcript', ref: transcript,
          onScroll: ({ currentTarget }) => {
            pinned.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 32
          }
        }, completed.map(({ item, review }) => h(React.Fragment, { key: item.id },
          review ? h('article', { className: 'tavern-director-message', 'data-role': 'user', 'data-origin': 'auto-review' },
            h('header', null, `正文自动发送 · 第 ${item.turn} 轮${item.beforeRewrite ? (globalThis.__dshTavernT?.("storyDirectorClient.1806f92c") ?? "（改写前）") : ''}`),
            h('p', null, (globalThis.__dshTavernT?.("storyDirectorClient.a3f41ef4") ?? "复盘本轮正文，安排下一轮 Guide。")),
            h(RequestDetails, { request: requestFor(item), instruction: item.instruction }))
            : item.question && h('article', { className: 'tavern-director-message', 'data-role': 'user' },
              h('header', null, (globalThis.__dshTavernT?.("common.5630b886") ?? "你")), h(Prose, { text: item.question })),
          (item.reply || item.live || review) && h('article', { className: 'tavern-director-message', 'data-role': 'assistant' },
            h('header', null, (globalThis.__dshTavernT?.("storyDirectorClient.a70e16ad") ?? "侧边导演")), h(Process, { item, trace, request: review ? undefined : requestFor(item) }),
            h(Prose, { text: item.reply, streaming: item.live })))))
      const nativeTraceId = live?.traceSessionId || state?.traceSessionId
      return h('section', { className: 'tavern-director-chat', 'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.a70e16ad") ?? "侧边导演") },
        native && nativeTraceId && visible !== false && !reopening && !syncing
          ? h(NativeConversation, { key: nativeTraceId, gameId, traceId: nativeTraceId, native, fallback: localTranscript })
          : localTranscript,
        status && h('div', { className: 'tavern-director-feedback', role: 'status' }, status),
        error && h('div', { className: 'tavern-director-feedback', role: 'alert' }, globalThis.__dshTavernI18n?.translateText?.(error) ?? error,
          !state && h('button', { type: 'button', onClick: () => { setError(''); reload(value => value + 1) } }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试"))),
        guidePanel, charactersPanel, shortcuts,
        h('form', { className: 'tavern-director-composer', onSubmit: event => { event.preventDefault(); void send() } },
          h('textarea', {
            ref: composerInput, value: question, maxLength: questionLimit, disabled: reopening, rows: 1,
            'aria-label': (globalThis.__dshTavernT?.("storyDirectorClient.262edae1") ?? "给侧边导演的想法"), placeholder: (globalThis.__dshTavernT?.("storyDirectorClient.d8c0ec47") ?? "和导演聊剧情…"),
            onChange: event => setQuestion(event.currentTarget.value),
            onKeyDown: event => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
              event.preventDefault()
              void send()
            }
          }),
          h('div', { className: 'tavern-director-composer-bar' },
            contextUsage && h('button', {
              type: 'button',
              className: 'tavern-director-context',
              'data-tone': contextUsage.percent >= 80 ? 'danger' : contextUsage.percent >= 65 ? 'warn' : 'normal',
              disabled: !traceId || compacting || waiting || reopening || syncing,
              'aria-busy': compacting || undefined,
              'aria-label': `导演上下文已用 ${contextUsage.percent}%`,
              title: compacting
                ? '正在压缩导演上下文…'
                : `导演上下文约 ${formatCompactTokens(contextUsage.usedTokens)} / ${formatCompactTokens(contextUsage.contextWindow)} tokens（${contextUsage.percent}%），点击压缩`,
              onClick: () => void compactDirectorContext()
            },
              h('svg', { viewBox: '0 0 14 14', width: 13, height: 13, 'aria-hidden': 'true' },
                h('circle', { className: 'tavern-director-context-track', cx: 7, cy: 7, r: 5.2 }),
                h('circle', {
                  className: 'tavern-director-context-fill',
                  cx: 7, cy: 7, r: 5.2,
                  strokeDasharray: `${(2 * Math.PI * 5.2 * contextUsage.percent) / 100} ${2 * Math.PI * 5.2}`,
                  transform: 'rotate(-90 7 7)'
                })),
              h('span', null, compacting ? '…' : `${contextUsage.percent}%`)),
            h(ModelPicker, {
              catalog: models?.catalog, model: state?.model, disabled: !state || waiting || changingGuide,
              failed: modelLoadFailed, retry: () => reloadModels(value => value + 1), choose: setModel
            }),
            live && h('button', {
              type: 'button', className: 'tavern-director-action',
              'aria-label': (globalThis.__dshTavernT?.("playControls.76349aa6") ?? "停止生成"), title: (globalThis.__dshTavernT?.("playControls.76349aa6") ?? "停止生成"), onClick: stop
            }, IconStopFillRegular ? h(IconStopFillRegular, { size: 16 }) : (globalThis.__dshTavernT?.("common.a17f70a8") ?? "停止")),
            !live && sendButton)))
    }

    return {
      name: plugin,
      inject: ['tavernUi'],
      apply(ctx) {
        const { tavernUi: ui } = ctx
        const slots = ctx.get?.('slots')
        const tabTypes = ctx.get?.('sidebarRightTabs')
        const sessions = ctx.get?.('sessions')
        const nativeAvailable = typeof slots?.inject === 'function' && typeof slots.register === 'function'
          && typeof slots.registerFactory === 'function'
          && typeof tabTypes?.register === 'function' && typeof sessions?.retain === 'function'
        function openTrace(target) {
          const workspace = ctx.get?.('uiWorkspace')
          if (typeof workspace?.openSession !== 'function') throw new Error((globalThis.__dshTavernT?.("common.7770fe6e") ?? "当前界面无法打开子代理轨迹。"))
          return workspace.openSession(target)
        }
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = `
            .tavern-director-chat { display:flex; flex:1; flex-direction:column; min-height:0; min-width:0; color:var(--dsh-tavern-accent-ink); }
            .tavern-director-native { display:flex; flex:1; flex-direction:column; min-height:0; min-width:0; overflow:hidden; }
            .tavern-director-native-tabs { display:flex; flex:none; gap:12px; padding:0 12px; border-bottom:1px solid var(--dsh-tavern-accent-hairline); }
            .tavern-director-native-tabs > button { background:transparent; border:0; border-bottom:2px solid transparent; padding:6px 0;
              color:var(--dsh-tavern-accent-muted); white-space:nowrap; font:var(--dsw-font-xxs-12); cursor:pointer; }
            .tavern-director-native-tabs > button[aria-selected="true"] { border-bottom-color:var(--dsh-tavern-accent); color:var(--dsh-tavern-accent); }
            .tavern-director-native [data-composer-seat] { display:none; }
            .tavern-director-transcript { display:flex; flex:1; flex-direction:column; gap:16px; min-height:0; overflow:auto; padding:12px; }
            .tavern-director-message { min-width:0; overflow-wrap:anywhere; font:var(--dsw-font-s-14); }
            .tavern-director-message > header { margin-bottom:4px; color:var(--dsh-tavern-accent-muted); font:650 12px/16px var(--dsh-tavern-font-sans); }
            .tavern-director-message[data-role="user"] {
              align-self:flex-end; max-width:88%; padding:8px 12px; border-radius:16px;
              background:color-mix(in srgb, var(--dsh-tavern-accent) 20%, var(--dsh-tavern-accent-cream));
            }
            .tavern-director-message p { white-space:pre-wrap; }
            .tavern-director-message[data-origin="auto-review"] {
              background:var(--dsh-tavern-accent-cream); border:1px solid var(--dsh-tavern-accent-hairline);
            }
            .tavern-director-message[data-origin="auto-review"] > p { margin:0; }
            .tavern-director-request { margin-top:4px; color:var(--dsh-tavern-accent-muted); font:var(--dsw-font-xxs-12); }
            .tavern-director-process {
              padding:6px 8px; border:1px solid var(--dsh-tavern-accent-hairline); border-radius:8px;
              color:var(--dsh-tavern-accent-muted); font:var(--dsw-font-xxs-12);
            }
            .tavern-director-process { margin:4px 0; }
            .tavern-director-process > details + details { margin-top:5px; }
            .tavern-director-chat summary { cursor:pointer; }
            .tavern-director-process pre,.tavern-director-request pre { max-height:180px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; }
            .tavern-director-feedback { padding:4px 10px; font:var(--dsw-font-xxs-12); color:var(--dsh-tavern-accent-muted); }
            .tavern-director-feedback[role="alert"] { color:var(--dsh-tavern-accent-error); }
            .tavern-director-composer {
              flex:none; display:flex; flex-direction:column; gap:4px; min-width:0;
              margin:6px 8px 8px; padding:8px 8px 6px 14px; border-radius:16px;
              border:1px solid var(--dsw-alias-border-l2-darkmode-thin, var(--dsw-alias-hairline));
              background:var(--dsw-specific-input-major, var(--dsw-alias-bg-base)); box-shadow:var(--dsw-shadow-lv2, none);
            }
            .tavern-director-composer textarea {
              box-sizing:border-box; width:100%; min-height:26px; max-height:132px; padding:2px 0; field-sizing:content;
              border:0; background:transparent; color:var(--dsw-alias-label-primary);
              font:var(--dsw-font-s-14); line-height:22px; outline:none; resize:none;
            }
            .tavern-director-composer textarea:placeholder-shown { white-space:nowrap; }
            .tavern-director-composer textarea::placeholder { color:var(--dsw-alias-label-tertiary); }
            .tavern-director-composer:has(textarea:focus-visible) { border-color:var(--dsw-alias-border-l2, var(--dsw-alias-hairline)); }
            .tavern-director-composer-bar { display:flex; align-items:center; justify-content:flex-end; gap:5px; min-height:28px; }
            .tavern-director-context {
              margin-right:auto; flex:none; display:inline-flex; align-items:center; gap:4px;
              min-height:22px; padding:1px 7px; border:1px solid var(--dsw-alias-hairline, var(--dsh-tavern-accent-hairline));
              border-radius:999px; background:transparent; color:var(--dsw-alias-label-secondary);
              font:var(--dsw-font-xxs-12); font-variant-numeric:tabular-nums; cursor:pointer;
            }
            .tavern-director-context:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-fill-2)); color:var(--dsw-alias-label-primary); }
            .tavern-director-context:disabled { opacity:.55; cursor:default; }
            .tavern-director-context svg { flex:none; }
            .tavern-director-context-track { fill:none; stroke:var(--dsw-alias-border-l2, rgba(127,127,127,.28)); stroke-width:1.8; }
            .tavern-director-context-fill { fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; }
            .tavern-director-context[data-tone="warn"] { color:#d97706; border-color:color-mix(in srgb, #d97706 45%, transparent); }
            .tavern-director-context[data-tone="danger"] { color:var(--dsh-tavern-accent-error, #d1493b); border-color:color-mix(in srgb, #d1493b 50%, transparent); }
            .tavern-director-model { display:flex; min-width:0; }
            .tavern-director-model > * { min-width:0; }
            .tavern-director-model-button {
              min-width:0; max-width:100%; min-height:22px; padding:1px 8px;
              border:1px solid var(--dsw-alias-hairline, var(--dsh-tavern-accent-hairline));
              border-radius:999px; background:transparent; color:var(--dsw-alias-label-secondary);
              font:var(--dsw-font-xxs-12); cursor:pointer;
            }
            .tavern-director-model-button span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
            .tavern-director-model-button:hover:not(:disabled), .tavern-director-model-button[aria-expanded=true] {
              background:var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-fill-2)); color:var(--dsw-alias-label-primary);
            }
            .tavern-director-action {
              flex:none; display:grid; place-items:center; width:28px; height:28px; padding:0; border:0; border-radius:50%;
              background:var(--dsw-alias-button-info-fill, var(--dsw-alias-brand-primary));
              color:var(--dsw-alias-button-info-label, var(--dsw-alias-brand-text)); cursor:pointer;
            }
            .tavern-director-action:hover:not(:disabled) { opacity:.88; }
            .tavern-director-model-button:focus-visible, .tavern-director-action:focus-visible { outline:2px solid currentColor; outline-offset:1px; }
            .tavern-director-model-button:disabled, .tavern-director-action:disabled { opacity:.35; cursor:default; }
            .tavern-director-guide {
              flex:none; max-height:42vh; overflow:auto; margin:0 8px 6px; padding:10px;
              border:1px solid var(--dsh-tavern-accent-hairline); border-radius:12px;
              background:var(--dsh-tavern-accent-cream); color:var(--dsw-alias-label-primary);
              font:var(--dsw-font-xxs-12);
            }
            .tavern-director-queue { display:flex; flex-direction:column; gap:8px; }
            .tavern-director-queue-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
            .tavern-director-queue-title { display:flex; align-items:baseline; gap:8px; min-width:0; }
            .tavern-director-queue-title strong { font:650 13px/18px var(--dsh-tavern-font-sans); color:var(--dsh-tavern-accent-ink); }
            .tavern-director-queue-summary { color:var(--dsh-tavern-accent-muted); font:var(--dsw-font-xxs-12); }
            .tavern-director-queue-used {
              padding:6px 8px; border-radius:8px;
              background:color-mix(in srgb, var(--dsh-tavern-accent-hairline) 35%, transparent);
              color:var(--dsh-tavern-accent-muted);
            }
            .tavern-director-queue-used-list { list-style:none; margin:6px 0 0; padding:0; display:flex; flex-direction:column; gap:6px; }
            .tavern-director-queue-used-item { display:flex; flex-direction:column; gap:2px; padding-top:6px; border-top:1px solid var(--dsh-tavern-accent-hairline); }
            .tavern-director-queue-turn { font:600 11px/14px var(--dsh-tavern-font-sans); color:var(--dsh-tavern-accent-muted); }
            .tavern-director-queue-empty { margin:2px 0; color:var(--dsh-tavern-accent-muted); }
            .tavern-director-queue-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; }
            .tavern-director-queue-item {
              display:flex; flex-direction:column; gap:6px; padding:8px;
              border:1px solid var(--dsh-tavern-accent-hairline); border-radius:8px;
              background:var(--dsw-specific-input-major, var(--dsw-alias-bg-base));
            }
            .tavern-director-queue-item[data-next="true"] {
              border-color:var(--dsh-tavern-accent-border);
              border-left:3px solid var(--dsh-tavern-accent);
              background:color-mix(in srgb, var(--dsh-tavern-accent-soft) 55%, var(--dsw-specific-input-major, var(--dsw-alias-bg-base)));
            }
            .tavern-director-queue-item[data-inserting="true"] {
              border-style:dashed;
              border-color:var(--dsh-tavern-accent-border);
            }
            .tavern-director-queue-item-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; }
            .tavern-director-queue-badge {
              display:inline-flex; align-items:center; padding:1px 6px; border-radius:999px;
              background:color-mix(in srgb, var(--dsh-tavern-accent-hairline) 55%, transparent);
              color:var(--dsh-tavern-accent-muted); font:650 11px/16px var(--dsh-tavern-font-sans);
            }
            .tavern-director-queue-badge[data-next="true"] {
              background:var(--dsh-tavern-accent-soft); color:var(--dsh-tavern-accent);
            }
            .tavern-director-queue-actions { display:flex; align-items:center; gap:2px; }
            .tavern-director-queue-icon {
              min-width:22px; height:22px; padding:0 4px; border:0; border-radius:6px;
              background:transparent; color:var(--dsw-alias-label-secondary); font:var(--dsw-font-xxs-12); cursor:pointer;
            }
            .tavern-director-queue-icon:hover:not(:disabled) { background:var(--dsw-alias-fill-2); color:var(--dsw-alias-label-primary); }
            .tavern-director-queue-icon:disabled { opacity:.35; cursor:default; }
            .tavern-director-queue-text { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.5; }
            .tavern-director-queue-edit, .tavern-director-queue-add { display:flex; flex-direction:column; gap:6px; }
            .tavern-director-queue-edit textarea, .tavern-director-queue-add textarea {
              box-sizing:border-box; display:block; width:100%; resize:vertical;
              background:var(--dsw-specific-input-major, var(--dsw-alias-bg-base)); color:inherit;
              border:1px solid var(--dsh-tavern-accent-hairline); border-radius:8px;
              font:inherit; line-height:1.5; padding:6px 8px; outline:none;
            }
            .tavern-director-queue-edit textarea:focus, .tavern-director-queue-add textarea:focus {
              border-color:var(--dsh-tavern-accent);
            }
            .tavern-director-queue-edit-actions, .tavern-director-queue-add-bar {
              display:flex; align-items:center; justify-content:space-between; gap:8px;
            }
            .tavern-director-queue-edit-actions { justify-content:flex-end; }
            .tavern-director-queue-hint { color:var(--dsh-tavern-accent-muted); font:var(--dsw-font-xxs-12); }
            .tavern-director-queue-primary {
              padding:4px 10px; border:1px solid var(--dsh-tavern-accent-border); border-radius:8px;
              background:var(--dsh-tavern-accent-soft); color:var(--dsh-tavern-accent);
              font:650 12px/16px var(--dsh-tavern-font-sans); cursor:pointer; white-space:nowrap;
            }
            .tavern-director-queue-primary:hover:not(:disabled) {
              background:var(--dsh-tavern-accent); color:var(--dsh-tavern-accent-cream);
            }
            .tavern-director-queue-primary:disabled { opacity:.4; cursor:default; }
            .tavern-director-shortcuts { display:flex; flex:none; flex-wrap:wrap; gap:6px; margin:0 8px; }
            .tavern-director-shortcut {
              min-height:32px;
              padding:4px 11px;
              border:1px solid var(--dsh-tavern-accent-hairline);
              border-radius:var(--dsh-tavern-radius-lg);
              background:var(--dsh-tavern-accent-cream);
              color:var(--dsh-tavern-accent-muted);
              font:650 13px/18px var(--dsh-tavern-font-sans);
              white-space:nowrap;
              cursor:pointer;
            }
            .tavern-director-shortcut:hover:not(:disabled), .tavern-director-shortcut[data-active="true"] {
              border-color:var(--dsh-tavern-accent-border);
              background:var(--dsh-tavern-accent-soft);
              color:var(--dsh-tavern-accent);
            }
            .tavern-director-shortcut:focus-visible { outline:2px solid currentColor; outline-offset:1px; }
            .tavern-director-guide-button { padding:4px 7px; border:0; border-radius:6px; background:transparent; color:var(--dsw-alias-label-secondary); font:var(--dsw-font-xxs-12); cursor:pointer; }
            .tavern-director-guide-button:hover:not(:disabled) { background:var(--dsw-alias-fill-2); color:var(--dsw-alias-label-primary); }
            .tavern-director-guide-button[data-danger="true"]:hover:not(:disabled) { color:var(--dsh-tavern-accent-error); }
            .tavern-director-shortcut:disabled, .tavern-director-guide-button:disabled { opacity:.45; cursor:default; }
            .tavern-director-character-alert { margin:0; color:var(--dsh-tavern-accent-error); font:var(--dsw-font-xxs-12); }
            .tavern-director-character-list { display:flex; flex-direction:column; gap:6px; }
            .tavern-director-character-item { gap:0; padding:0; overflow:hidden; }
            .tavern-director-character-summary {
              display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px;
              list-style:none;
            }
            .tavern-director-character-summary::-webkit-details-marker { display:none; }
            .tavern-director-character-summary::after {
              content:""; flex:none; width:6px; height:6px; margin-right:2px;
              border:solid var(--dsh-tavern-accent-muted); border-width:0 1.5px 1.5px 0; transform:rotate(45deg);
            }
            .tavern-director-character-item[open] > .tavern-director-character-summary {
              border-bottom:1px solid var(--dsh-tavern-accent-hairline);
            }
            .tavern-director-character-item[open] > .tavern-director-character-summary::after { transform:rotate(225deg); }
            .tavern-director-character-heading { display:flex; flex-direction:column; gap:2px; min-width:0; }
            .tavern-director-character-heading strong { font:650 13px/18px var(--dsh-tavern-font-sans); color:var(--dsh-tavern-accent-ink); }
            .tavern-director-character-sub {
              color:var(--dsh-tavern-accent-muted); font:var(--dsw-font-xxs-12);
              overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
            }
            .tavern-director-character-body { display:flex; flex-direction:column; gap:8px; padding:8px 10px; }
            .tavern-director-character-dl { display:flex; flex-direction:column; gap:6px; margin:0; }
            .tavern-director-character-dl dt { font:650 11px/15px var(--dsh-tavern-font-sans); color:var(--dsh-tavern-accent-muted); margin-bottom:1px; }
            .tavern-director-character-dl dd { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.5; }
            .tavern-director-character-field { display:flex; flex-direction:column; gap:3px; }
            .tavern-director-character-field > span { font:650 11px/15px var(--dsh-tavern-font-sans); color:var(--dsh-tavern-accent-muted); }
            .tavern-director-character-field > input {
              box-sizing:border-box; width:100%; padding:5px 8px;
              border:1px solid var(--dsh-tavern-accent-hairline); border-radius:8px;
              background:var(--dsw-specific-input-major, var(--dsw-alias-bg-base)); color:inherit; font:inherit; outline:none;
            }
            .tavern-director-character-field > input:focus { border-color:var(--dsh-tavern-accent); }
            .tavern-director-character-confirm { display:flex; flex-direction:column; gap:6px; }
            .tavern-director-character-confirm > p { margin:0; }
          `
          document.head.append(style)
          return () => style.remove()
        })
        if (nativeAvailable) {
          const directorGlyph = (size = 16) => h('svg', {
            viewBox: '0 0 24 24', width: size, height: size,
            fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
            strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'
          }, h('path', {
            d: 'M4 10.2h16v7.8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7.8zM4 10.2L3.4 7.5a1.5 1.5 0 0 1 1.2-1.8l13.2-2.6a1.5 1.5 0 0 1 1.8 1.2l.6 2.7L4 10.2zM8.3 5l1.3 4.1M13.5 4l1.3 4.1M10.4 13l4.2 2.1-4.2 2.1z'
          }))
          ctx.effect(() => tabTypes.register({
            id: panelKind, kind: panelKind, title: () => (globalThis.__dshTavernT?.("storyDirectorClient.a70e16ad") ?? "侧边导演"),
            guide: [{ id: panelKind, title: () => (globalThis.__dshTavernT?.("storyDirectorClient.a70e16ad") ?? "侧边导演"), order: 60, icon: ({ size = 16 } = {}) => directorGlyph(size) }]
          }))
          ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register({
            name: 'sidebar.right.pane.tab.title', key: panelKind
          }, () => h(React.Fragment, null,
            h('span', { style: { display: 'inline-flex', alignItems: 'center', marginRight: '5px', flex: 'none' }, 'aria-hidden': 'true' }, directorGlyph(14)),
            (globalThis.__dshTavernT?.("storyDirectorClient.a70e16ad") ?? "侧边导演")))))
          ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
            name: 'sidebar.right.pane.tab', key: panelKind,
            children: { [conversationSlot]: { kind: 'single', scope: 'session' } }
          }, ({ sessionId, useTabInfo, SessionProvider, renderSlot }) => {
            const { tab } = useTabInfo()
            return h(DirectorPanel, { key: sessionId, ui, gameId: sessionId, visible: tab.visible, openTrace,
              native: { sessions, SessionProvider, renderSlot } })
          })))
          ctx.effect(() => slots.inject(conversationSlot, () => slots.register({
            name: conversationSlot
          }, DirectorConversation)))
        } else ui.registerPanel({
          id: 'director', title: (globalThis.__dshTavernT?.("storyDirectorClient.a70e16ad") ?? "侧边导演"),
          render: ({ gameId, visible }) => h(DirectorPanel, { key: gameId, ui, gameId, visible, openTrace })
        })
      }
    }
  }
})
