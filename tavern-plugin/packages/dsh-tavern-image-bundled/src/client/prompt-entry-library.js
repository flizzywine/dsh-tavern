    function PromptEntryLibrary({ entries, limit, revision, save, compact = false, group = '' }) {
      const editor = useImageDraft('entry-editor', null, revision)
      const draft = editor.value
      const setDraft = editor.update
      const [catalogGroup, setCatalogGroup] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState('')
      const groups = [...new Set(entries.map(entry => entry.group).filter(Boolean))]
      const groupList = React.useId()
      const needle = query.trim().toLowerCase()
      const visible = entries.filter(entry => !compact || !group || entry.group === group).filter(entry => [entry.title, entry.group].some(value => value.toLowerCase().includes(needle)))
      const shownDraft = draft && (!compact || !group || draft.group === group) ? draft : null
      const existing = entries.some(entry => entry.id === draft?.id)
      const edit = entry => { setDraft(entry); setNote('') }
      const patch = change => setDraft(current => ({ ...current, ...change }))
      const parseTerms = value => [...new Set(value.split(/[,，\n]/).map(term => term.trim().slice(0, 80)).filter(Boolean))].slice(0, 32)
      async function persist(remove = false) {
        if (!draft || busy) return
        const entry = { ...draft, title: draft.title.trim(), content: draft.content.trim(), group: draft.group.trim(),
          any: parseTerms(draft.any), all: parseTerms(draft.all), exclude: parseTerms(draft.exclude) }
        if (!remove && (!entry.title || !entry.content || (entry.enabled && !entry.always && !entry.any.length && !entry.all.length))) {
          setNote((globalThis.__dshTavernT?.("imagePromptEntryLibrary.7a4d04be") ?? "请填写名称、视觉资料和至少一个触发词，或选择始终候选。"))
          return
        }
        if (remove && !window.confirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptEntryLibrary.ea0b976a", { p0: entry.title }) : ('删除词条「' + entry.title + '」？')))) return
        setBusy(true)
        setNote('')
        try {
          const next = remove ? entries.filter(item => item.id !== entry.id)
            : existing ? entries.map(item => item.id === entry.id ? entry : item) : [...entries, entry]
          if (await save({ promptEntries: next, ...(editor.revision ? { promptRevision: editor.revision } : {}) })) { editor.reset(null); setNote(remove ? (globalThis.__dshTavernT?.("imagePromptEntryLibrary.37846279") ?? "词条已删除") : (globalThis.__dshTavernT?.("imagePromptEntryLibrary.86339cd7") ?? "词条已保存")) }
          else setNote((globalThis.__dshTavernT?.("imagePromptEntryLibrary.a321521c") ?? "词条保存失败，可重试。"))
        } finally { setBusy(false) }
      }
      const field = (key, label, maxLength, placeholder) => promptField(label, h('input', { style: S.input,
        value: draft[key], maxLength, placeholder, onChange: event => patch({ [key]: event.target.value }) }))
      return h(compact ? 'div' : 'details', { className: compact ? 'dti-template-library' : 'dti-content-card dti-setting-section dti-library-card', 'aria-label': compact ? (globalThis.__dshTavernT?.("imagePromptEntryLibrary.e09b6752") ?? "引用词条编辑") : (globalThis.__dshTavernT?.("imagePromptEntryLibrary.651af46e") ?? "生图词条库") },
        !compact ? settingSummary((globalThis.__dshTavernT?.("imagePromptEntryLibrary.651af46e") ?? "生图词条库"), entries.length + ' / ' + limit) : null,
        h('fieldset', { className: 'dti-entry-library', disabled: busy },
          !compact ? h('p', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.ec94dc74") ?? "支持自然语言、标签串和混合内容。用模板里的「词条库」模块引用分组；可交给模型参考，也可命中后原样加入提示词。最多保存 1000 条，每轮匹配 32 条。")) : null,
          !compact ? h('div', { style: S.row },
            h('input', { style: S.input, 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.cfb815c3") ?? "搜索词条"), placeholder: (globalThis.__dshTavernT?.("imagePromptEntryLibrary.912c8b0d") ?? "搜索名称或分组"), value: query, onChange: event => setQuery(event.target.value) }),
            h('button', { type: 'button', className: 'dti-primary', disabled: entries.length >= limit, onClick: () => edit({
              id: 'entry-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''), title: '', group: '', content: '', any: '', all: '', exclude: '', priority: 0, enabled: true, always: false,
            }) }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.d4dfcf7c") ?? "新建词条"))) : null,
          !compact ? h('div', { style: S.row },
            promptField((globalThis.__dshTavernT?.("imagePromptEntryLibrary.bd1e2333") ?? "内置词条分组"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.bd1e2333") ?? "内置词条分组"), style: S.input, value: catalogGroup, onChange: event => setCatalogGroup(event.target.value) },
              h('option', { value: '' }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.17da16c0") ?? "全部内置词条（64 条）")), [...new Set(BUILTIN_PROMPT_ENTRIES.map(entry => entry.group))].map(group => h('option', { key: group, value: group }, group)))),
            h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: async () => {
              const additions = BUILTIN_PROMPT_ENTRIES.filter(entry => (!catalogGroup || entry.group === catalogGroup) && !entries.some(saved => saved.id === entry.id))
              if (!additions.length) { setNote((globalThis.__dshTavernT?.("imagePromptEntryLibrary.2a3ab545") ?? "这些内置词条已经添加过")); return }
              if (entries.length + additions.length > limit) { setNote((globalThis.__dshTavernT?.("imagePromptEntryLibrary.f65f949c") ?? "词条数量已达上限，请选择更小的分组")); return }
              setBusy(true)
              try { if (await save({ promptEntries: [...entries, ...additions], ...(revision ? { promptRevision: revision } : {}) })) setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptEntryLibrary.0f3df960", { p0: additions.length }) : ('已添加 ' + additions.length + ' 条，可继续编辑触发词和内容'))) }
              finally { setBusy(false) }
            } }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.436f8b50") ?? "添加内置词条"))) : null,
          compact ? promptField((globalThis.__dshTavernT?.("imagePromptEntryLibrary.8b4a7098") ?? "编辑引用词条"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.8b4a7098") ?? "编辑引用词条"), style: S.input, value: shownDraft?.id || '', onChange: event => {
            const entry = visible.find(item => item.id === event.target.value)
            if (entry) edit({ ...entry, any: entry.any.join('，'), all: entry.all.join('，'), exclude: entry.exclude.join('，') })
          } }, h('option', { value: '' }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.9e3b3ba6") ?? "选择此模块引用的词条")), visible.map(entry => h('option', { key: entry.id, value: entry.id }, entry.title)))) :
          visible.length ? h('ul', { className: 'dti-template-list' }, visible.map(entry => h('li', { key: entry.id },
            h('button', { type: 'button', style: S.tab(entry.id === draft?.id), 'aria-pressed': entry.id === draft?.id,
              onClick: () => edit({ ...entry, any: entry.any.join('，'), all: entry.all.join('，'), exclude: entry.exclude.join('，') }) },
              h('strong', null, entry.title),
              h('small', null, [entry.group, entry.enabled ? entry.always ? (globalThis.__dshTavernT?.("common.4183baea") ?? "始终候选") : entry.any[0] || entry.all[0] : (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用")].filter(Boolean).join(' · '))))))
            : h('p', { style: STRUCTURE_MUTED }, entries.length ? (globalThis.__dshTavernT?.("imagePromptEntryLibrary.eeb7b0ae") ?? "没有匹配的词条") : (globalThis.__dshTavernT?.("imagePromptEntryLibrary.e400d600") ?? "还没有词条")),
          shownDraft ? h('section', { className: 'dti-entry-editor', 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.eb04f560") ?? "编辑生图词条") },
            h('div', { className: 'dti-inline-block-title' },
              field('title', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.c3f29f5c") ?? "词条名称"), 80, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.98879b56") ?? "例如：旧车站")),
              promptField((globalThis.__dshTavernT?.("cardOrganization.97d8a6c0") ?? "分组"), h('input', { style: S.input, list: groupList, value: draft.group, maxLength: 60,
                placeholder: (globalThis.__dshTavernT?.("imagePromptEntryLibrary.a5fbbbdc") ?? "例如：城镇地点"), onChange: event => patch({ group: event.target.value }) }))),
            h('datalist', { id: groupList }, groups.map(group => h('option', { key: group, value: group }))),
            h('div', { style: S.row },
              promptField((globalThis.__dshTavernT?.("imagePromptEntryLibrary.03928209") ?? "内容写法"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.6511c0a4") ?? "词条内容写法"), style: S.input, value: draft.format || 'auto', onChange: event => patch({ format: event.target.value }) },
                [['auto', (globalThis.__dshTavernT?.("common.5f33d813") ?? "跟随模板")], ['natural', (globalThis.__dshTavernT?.("common.34f9b6c4") ?? "自然语言")], ['tags', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.7ba543a3") ?? "标签串")], ['mixed', (globalThis.__dshTavernT?.("common.a4a06e08") ?? "混合")]].map(([value, label]) => h('option', { key: value, value }, label)))),
              promptField((globalThis.__dshTavernT?.("imagePromptEntryLibrary.d1b9bb75") ?? "命中后用途"), h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.202a6e0e") ?? "词条命中后用途"), style: S.input, value: draft.injection || 'guidance', onChange: event => patch({ injection: event.target.value }) },
                [['guidance', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.a1f825b9") ?? "交给模型参考")], ['positive', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.1fc2eee3") ?? "原样加入正面提示词")], ['negative', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.fad563aa") ?? "原样加入负面提示词")]].map(([value, label]) => h('option', { key: value, value }, label))))),
            promptField((globalThis.__dshTavernT?.("imagePromptEntryLibrary.bdaa5da3") ?? "词条内容"), h('textarea', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.e5efd93f") ?? "视觉资料"), style: promptArea(96), value: draft.content, maxLength: 4000,
              placeholder: (globalThis.__dshTavernT?.("imagePromptEntryLibrary.e433b46a") ?? "可写完整描述，或标签串：cinematic lighting, rim light, depth of field"),
              onChange: event => patch({ content: event.target.value }) })),
            h('label', { style: S.row }, h('input', { type: 'checkbox', checked: draft.always, onChange: event => patch({ always: event.target.checked }) }), (globalThis.__dshTavernT?.("common.4183baea") ?? "始终候选")),
            !draft.always ? field('any', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.0d995b90") ?? "命中任一词"), 1328, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.6323c9df") ?? "例如：旧车站，北站，候车厅")) : null,
            h('details', null, h('summary', { style: PROMPT_DISCLOSURE }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.1f61ef2e") ?? "更多条件与优先级")),
              h('div', { style: PROMPT_FIELDS },
                !draft.always ? field('all', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.c4247c0b") ?? "同时命中全部词"), 1328, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.5c38e16e") ?? "例如：冬天，停电")) : null,
                field('exclude', (globalThis.__dshTavernT?.("imagePromptEntryLibrary.2a5d584d") ?? "出现任一词时排除"), 1328, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.e17c7541") ?? "例如：照片，梦境")),
                promptField((globalThis.__dshTavernT?.("imagePromptEntryLibrary.7cabe771") ?? "优先级"), h('input', { type: 'number', style: S.input, min: -100, max: 100, value: draft.priority,
                  onChange: event => patch({ priority: event.target.value }) })),
                h('span', { style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.8896df54") ?? "词用逗号分隔。任一词与全部词都填写时，两组条件必须同时满足。优先级越大越靠前。")))),
            h('div', { style: S.row },
              h('label', { style: S.row }, h('input', { type: 'checkbox', checked: draft.enabled, onChange: event => patch({ enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("imagePromptEntryLibrary.9aff7a25") ?? "启用词条")),
              h('button', { type: 'button', style: S.tab(true), onClick: () => persist() }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.075b320c") ?? "保存词条")),
              h('button', { type: 'button', style: buttonStyle, onClick: () => editor.reset(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
              h('button', { type: 'button', style: buttonStyle, disabled: !editor.canUndo, onClick: editor.undo }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.1110340a") ?? "撤销词条修改")),
              existing ? h('button', { type: 'button', style: buttonStyle, onClick: () => persist(true) }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.9fb322c6") ?? "删除词条")) : null)) : null,
          editor.conflict ? h('p', { role: 'status', style: STRUCTURE_MUTED }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.d57a29b9") ?? "词条库已在别处更新，请取消后重新选择词条。")) : null,
          note ? h('p', { role: 'status', style: STRUCTURE_MUTED }, note) : null))
    }

    function TryoutSceneTerms({ entries, scene, onInsert }) {
      const [query, setQuery] = React.useState('')
      const [group, setGroup] = React.useState('')
      const [message, setMessage] = React.useState('')
      const shelf = React.useMemo(() => promptEntryShelf(entries), [entries])
      const groups = [...new Set(shelf.filter(entry => entry.enabled !== false).map(entry => entry.group).filter(Boolean))]
      const searched = Boolean(query.trim())
      const source = searched ? query : group ? '' : scene
      const matches = searchPromptEntries(shelf, source, { group, limit: 6, scene: !searched })
      const remaining = 8000 - scene.trimEnd().length - Number(Boolean(scene.trimEnd()))
      return h('details', { className: 'dti-tryout-terms' },
        h('summary', { style: PROMPT_DISCLOSURE }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.1f464e74") ?? "查找场景词条")),
        h('div', { className: 'dti-tryout-term-filters' },
          h('input', { type: 'search', 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.a41006d9") ?? "搜索场景词条"), style: S.input, value: query, maxLength: 240,
            placeholder: (globalThis.__dshTavernT?.("imagePromptEntryLibrary.e2faa085") ?? "例如：逆光、车站、浅景深"), onChange: event => { setQuery(event.target.value); setMessage('') } }),
          h('select', { 'aria-label': (globalThis.__dshTavernT?.("imagePromptEntryLibrary.c9ecbd1c") ?? "词条分组"), style: S.input, value: group, onChange: event => { setGroup(event.target.value); setMessage('') } },
            h('option', { value: '' }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.eb8d23fe") ?? "全部分组")), groups.map(name => h('option', { key: name, value: name }, name)))),
        matches.length ? h('ul', null, matches.map(entry => {
          const text = entry.injection === 'negative' ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptEntryLibrary.6be052a9", { p0: entry.content }) : ('排除：' + entry.content)) : entry.content
          return h('li', { key: entry.id },
            h('div', null, h('strong', null, entry.title), entry.group ? h('small', null, entry.group) : null,
              h('p', null, entry.content)),
            h('button', { type: 'button', className: 'dti-secondary', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptEntryLibrary.c89f7054", { p0: entry.title }) : ('插入词条 ' + entry.title)),
              disabled: text.length > remaining, onClick: () => { onInsert(text); setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptEntryLibrary.2a5637da", { p0: entry.title }) : ('已插入「' + entry.title + '」'))) } }, (globalThis.__dshTavernT?.("imagePromptEntryLibrary.022bf328") ?? "插入")))
        })) : h('small', { style: STRUCTURE_MUTED }, source.trim() || group ? (globalThis.__dshTavernT?.("imagePromptEntryLibrary.eeb7b0ae") ?? "没有匹配的词条") : (globalThis.__dshTavernT?.("imagePromptEntryLibrary.86cb1eba") ?? "输入场景后自动推荐，也可以直接搜索或选分组。")),
        h('small', { role: 'status', style: STRUCTURE_MUTED }, message))
    }

    function PromptEntryMatches({ matches, label = (globalThis.__dshTavernT?.("imagePromptEntryLibrary.62948801") ?? "规划词条命中") }) {
      if (!matches?.length) return null
      return h('details', { className: 'dti-tryout-meta' },
        h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptEntryLibrary.07a8cbc7", { p0: label, p1: matches.length }) : (label + ' ' + matches.length + ' 条'))),
        matches.map(entry => h('div', { key: entry.id, className: 'dti-tryout-text' },
          h('strong', null, [entry.group, entry.title].filter(Boolean).join(' / ')),
          entry.terms ? h('div', null, entry.terms.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imagePromptEntryLibrary.623868dc", { p0: entry.terms.join('、') }) : ('命中：' + entry.terms.join('、'))) : (globalThis.__dshTavernT?.("common.4183baea") ?? "始终候选")) : null,
          h('pre', null, entry.content))))
    }
