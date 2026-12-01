window.__ModuleLoader__.load({
  id: 'dsh-tavern-style-recall',
  factory(require) {
    const name = 'dsh-tavern-style-recall'
    const { createElement: h, useEffect, useId, useState } = require('react')

    function Filter({ components, label, query, onChange, disabled }) {
      const { Icon, SearchBox } = components
      return h(SearchBox, { label, value: query, onChange, disabled, spellCheck: false,
        className: 'sr-search', icon: h(Icon, { name: 'search', size: 15 }) })
    }

    function NovelPicker({ components, sources, selected, onSelect, onCancel, saving }) {
      const { EmptyState, Icon } = components
      const [query, setQuery] = useState('')
      const needle = query.trim().toLowerCase()
      const matches = sources.filter(book => book.title.toLowerCase().includes(needle))
      return h('div', { className: 'sr-editor' },
        h('div', { className: 'sr-heading' }, h('h4', null, '选择小说'),
          h('button', { type: 'button', className: 'sr-quiet', disabled: saving, onClick: onCancel }, '取消')),
        sources.length > 0 && h(Filter, { components, label: '搜索小说', query, onChange: setQuery, disabled: saving }),
        matches.length ? h('ul', { className: 'sr-options', 'aria-label': '剧本库小说' }, matches.map(book =>
          h('li', { key: book.path }, h('button', { type: 'button', className: 'sr-option', disabled: saving,
            'data-selected': book.path === selected || undefined, onClick: () => onSelect(book.path) },
            h(Icon, { name: 'backlog', size: 16 }), h('span', { className: 'sr-copy' }, book.title),
            book.path === selected && h(Icon, { name: 'check', size: 15 })))))
          : h(EmptyState, { compact: true, query, onClear: () => setQuery(''), text: sources.length ? undefined : '请先在剧本库导入小说。' }))
    }

    function CardEditor({ components, cards, book, bookTitle, onSave, onCancel, saving }) {
      const { EmptyState } = components
      const [query, setQuery] = useState('')
      const original = cards.filter(card => card.source === book.path).map(card => card.id)
      const [checked, setChecked] = useState(() => new Set(original))
      const originalIds = new Set(original)
      const add = [...checked].filter(id => !originalIds.has(id))
      const remove = original.filter(id => !checked.has(id))
      const needle = query.trim().toLowerCase()
      const matches = cards.filter(card => [card.name, card.fileName].some(value => value?.toLowerCase().includes(needle)))

      return h('div', { className: 'sr-editor' },
        h('div', { className: 'sr-heading' },
          h('h4', null, book.title),
          h('span', { className: 'sr-meta', role: 'status' }, '已选 ', checked.size, ' 张')),
        h('p', { className: 'sr-meta' }, book.available
          ? '勾选使用这本小说的人物卡，取消勾选后沿用全局默认。'
          : '小说已从剧本库移除，可以解除现有绑定。'),
        cards.length > 0 && h(Filter, { components, label: '搜索人物卡', query, onChange: setQuery, disabled: saving }),
        matches.length ? h('ul', { className: 'sr-options', 'aria-label': '选择人物卡' }, matches.map(card => {
          const selected = checked.has(card.id)
          const status = card.source === book.path ? '' : card.source === null ? '已关闭文风参考'
            : card.source ? '当前绑定 · ' + bookTitle(card.source) : '沿用全局默认'
          return h('li', { key: card.id }, h('label', { className: 'sr-option', 'data-selected': selected || undefined },
            h('input', { type: 'checkbox', checked: selected, disabled: saving || (!book.available && !originalIds.has(card.id)),
              'aria-label': card.name || card.fileName,
              onChange: event => {
                const next = new Set(checked)
                if (event.target.checked) next.add(card.id)
                else next.delete(card.id)
                setChecked(next)
              } }),
            h('span', { className: 'sr-copy', title: card.fileName }, card.name || card.fileName,
              status && h('span', { className: 'sr-meta sr-option-detail' }, status))))
        })) : h(EmptyState, { compact: true, query, onClear: () => setQuery(''), text: cards.length ? undefined : '人物卡库里还没有卡。' }),
        h('div', { className: 'sr-actions sr-editor-actions' },
          h('button', { type: 'button', className: 'sr-quiet', disabled: saving, onClick: onCancel }, '取消'),
          h('button', { type: 'button', className: 'sr-primary', disabled: saving || (!add.length && !remove.length) || (!book.available && add.length > 0),
            onClick: () => onSave({ source: book.path, add, remove }) }, '保存绑定')))
    }

    function Panel({ ui }) {
      const components = ui.components
      const [data, setData] = useState(null)
      const [editor, setEditor] = useState(null)
      const [saving, setSaving] = useState(false)
      const [saved, setSaved] = useState(false)
      const [error, setError] = useState('')
      const [attempt, retry] = useState(0)
      const globalId = useId()
      const cardsId = useId()
      const switchId = useId()

      useEffect(() => {
        if (!components) return
        let active = true
        ui.callHost(name + '/settings', {}).then(result => {
          if (active) setData(result)
        }).catch(reason => {
          if (active) setError(reason.message || String(reason))
        })
        return () => { active = false }
      }, [ui, attempt, Boolean(components)])

      if (!components) return h('p', { className: 'style-recall' }, '请更新酒馆以使用文风参考面板。')
      const { Icon, Spinner, Switch } = components
      if (!data) return h('div', { className: 'style-recall' }, error
        ? h('p', { className: 'sr-notice', role: 'alert' }, error, ' ',
          h('button', { type: 'button', className: 'sr-quiet', onClick: () => { setError(''); retry(at => at + 1) } }, '重试'))
        : h('p', { className: 'sr-feedback', role: 'status' }, h(Spinner), '正在读取剧本库和人物卡…'))

      const { sources, cards, settings } = data
      const books = new Map(sources.map(book => [book.path, book.title]))
      const bookTitle = path => books.get(path) || path.split('/').pop()
      const groups = new Map()
      for (const card of cards) {
        if (!card.source) continue
        if (!groups.has(card.source)) groups.set(card.source, [])
        groups.get(card.source).push(card.name || card.fileName)
      }

      function open(next) {
        setEditor(next)
        setError('')
        setSaved(false)
      }

      async function save(action, patch, closeEditor) {
        setSaving(true)
        setSaved(false)
        setError('')
        try {
          const result = await ui.callHost(name + '/' + action, patch)
          setData(current => action === 'save' ? { ...current, settings: result } : { ...current, cards: result.cards })
          if (closeEditor) setEditor(null)
          setSaved(true)
        } catch (reason) {
          setError(reason.message || String(reason))
        } finally {
          setSaving(false)
        }
      }

      return h('div', { className: 'style-recall', 'aria-busy': saving },
        h('h2', null, '文风参考'),
        h('section', { className: 'sr-section', 'aria-labelledby': globalId },
          h('div', { className: 'sr-heading' },
            h('h3', { id: globalId }, '全局默认'),
            h('p', { className: 'sr-meta' }, '适用于沿用全局默认的人物卡。')),
          editor?.kind === 'global'
            ? h(NovelPicker, { key: 'global', components, sources, selected: settings.source, saving, onCancel: () => open(null),
              onSelect: source => save('save', { source, enabled: settings.source ? settings.enabled : true }, true) })
            : h('div', { className: 'sr-global' },
              h(Icon, { name: 'backlog', size: 19 }),
              h('div', { className: 'sr-copy' },
                settings.source ? h('strong', null, bookTitle(settings.source)) : h('span', { className: 'sr-meta' }, '未绑定全局小说'),
                settings.source && !books.has(settings.source) && h('p', { className: 'sr-meta' }, '已从剧本库移除')),
              h('div', { className: 'sr-actions' },
                settings.source && h('div', { className: 'sr-switch' },
                  h('label', { htmlFor: switchId }, '启用'),
                  h(Switch, { id: switchId, label: '启用全局默认', checked: settings.enabled,
                    disabled: saving || (!settings.enabled && !books.has(settings.source)),
                    onChange: enabled => save('save', { enabled }) })),
                h('button', { type: 'button', className: 'sr-button', disabled: saving, onClick: () => open({ kind: 'global' }) },
                  settings.source ? '更换小说' : '选择小说'),
                settings.source && h('button', { type: 'button', className: 'sr-quiet', disabled: saving,
                  onClick: () => save('save', { source: '', enabled: false }) }, '解除全局绑定')))),
        h('section', { className: 'sr-section', 'aria-labelledby': cardsId },
          h('div', { className: 'sr-heading' },
            h('h3', { id: cardsId }, '人物卡绑定'),
            editor?.kind !== 'choose-book' && editor?.kind !== 'cards' && h('button', { type: 'button', className: 'sr-button', disabled: saving,
              onClick: () => open({ kind: 'choose-book' }) }, '添加绑定')),
          editor?.kind === 'choose-book'
            ? h(NovelPicker, { key: 'cards-book', components, sources, saving, onCancel: () => open(null),
              onSelect: source => open({ kind: 'cards', source }) })
            : editor?.kind === 'cards'
              ? h(CardEditor, { key: editor.source, components, cards, bookTitle, saving,
                book: { path: editor.source, title: bookTitle(editor.source), available: books.has(editor.source) },
                onCancel: () => open(null), onSave: patch => save('save-book-cards', patch, true) })
              : groups.size ? h('ul', { className: 'sr-bindings' }, [...groups].map(([path, names]) =>
                h('li', { key: path }, h('button', { type: 'button', className: 'sr-binding', disabled: saving,
                  'aria-label': '管理 ' + bookTitle(path) + ' 的人物卡绑定', onClick: () => open({ kind: 'cards', source: path }) },
                  h(Icon, { name: 'backlog', size: 19 }),
                  h('span', { className: 'sr-copy' }, h('strong', null, bookTitle(path)),
                    h('span', { className: 'sr-meta sr-option-detail' },
                      books.has(path) ? names.slice(0, 3).join('、') : '小说已从剧本库移除')),
                  h('span', { className: 'sr-count' }, names.length, ' 张卡'),
                  h(Icon, { name: 'pencil', size: 14 })))))
                : h('p', { className: 'sr-empty' }, '还没有专属绑定')),
        error && h('p', { className: 'sr-notice', role: 'alert' }, error),
        h('div', { className: 'sr-feedback', role: 'status' }, saving ? '正在保存…' : saved ? '已保存' : null))
    }

    return { name, inject: ['tavernUi', 'slots'], apply(ctx) {
      try {
        ctx.effect(() => {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.href = ctx.tavernUi.assetUrl('style.css')
          document.head.append(link)
          return () => link.remove()
        })
      } catch (error) {
        console.warn('[dsh-tavern-style-recall] 样式加载失败', error.message)
      }
      try {
        ctx.effect(() => ctx.slots.inject('plugins.item', () => ctx.slots.register({
          name: 'plugins.item', id: name, order: 116, label: () => '文风参考'
        }, ({ view }) => view === 'summary'
          ? '设置全局默认小说，或为人物卡批量绑定小说。'
          : h(Panel, { ui: ctx.tavernUi }))))
      } catch (error) {
        console.warn('[dsh-tavern-style-recall] 插件管理页注册失败', error.message)
      }
      try {
        ctx.tavernUi.registerPanel({ id: 'style-recall', title: '文风参考', render: () => h(Panel, { ui: ctx.tavernUi }) })
      } catch (error) {
        console.warn('[dsh-tavern-style-recall] 面板注册失败', error.message)
      }
    } }
  }
})
