window.__ModuleLoader__.load({
  id: 'dsh-tavern-pure-writer',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const name = 'dsh-tavern-pure-writer'
    const USE_DEFAULT = '__default__'
    const modelKey = selection => selection ? JSON.stringify([selection.provider, selection.model]) : ''
    const findModelLabel = (catalog, selection) => {
      if (!selection) return '跟随前台'
      const group = catalog?.find(item => item.provider === selection.provider)
      const entry = group?.models?.find(item => item.id === selection.model)
      return entry?.name || selection.model
    }
    const renderModelGroups = catalog => catalog?.map(group =>
      h('optgroup', { key: group.provider, label: group.providerName || group.provider },
        group.models.map(model => h('option', { key: model.id, value: modelKey({ provider: group.provider, model: model.id }) }, model.name || model.id))))

    function Settings({ ui, gameId, visible }) {
      const [settings, setSettings] = React.useState(null)
      const [catalog, setCatalog] = React.useState(null)
      const [saving, setSaving] = React.useState(false)
      const [error, setError] = React.useState('')
      const [modelError, setModelError] = React.useState(false)
      const [attempt, reload] = React.useState(0)
      const call = (action, args) => ui.callHost(name + '/' + action, { gameId, ...args })

      React.useEffect(() => {
        if (!visible) return
        let active = true
        setError('')
        setModelError(false)
        call('settings').then(value => { if (active) setSettings(value) }, failure => {
          if (active) setError(failure.message || String(failure))
        })
        call('models').then(value => { if (active) setCatalog(value) }, () => {
          if (active) setModelError(true)
        })
        return () => { active = false }
      }, [ui, gameId, visible, attempt])

      async function save(change) {
        setSaving(true)
        setError('')
        try { setSettings(await call('save-settings', change)) }
        catch (failure) { setError(failure.message || String(failure)) }
        finally { setSaving(false) }
      }

      const defaultSelected = modelKey(settings?.defaultSelection)
      const defaultMissing = defaultSelected && !catalog?.some(group => group.provider === settings.defaultSelection.provider && group.models.some(model => model.id === settings.defaultSelection.model))
      const override = settings?.override === true
      const gameSelected = override ? modelKey(settings?.selection) : USE_DEFAULT
      const gameMissing = override && gameSelected && !catalog?.some(group => group.provider === settings.selection.provider && group.models.some(model => model.id === settings.selection.model))
      return h('div', { className: 'dsh-tavern-status dsh-local-settings' },
        h('div', { className: 'dsh-tavern-status-body' },
          h('div', { className: 'dsh-local-section' },
            h('label', { className: 'dsh-tavern-background-task' }, '由白手套接管本局写作流程',
              h('input', { type: 'checkbox', role: 'switch', checked: settings?.enabled ?? false, disabled: !settings || saving,
                onChange: event => void save({ enabled: event.target.checked }) })),
            h('p', { className: 'dsh-tavern-settings-desc' }, '关闭全局默认后，新开对局默认不启用白手套；单局开关仅覆盖当前对局。'),
            h('label', null, '前台工具策略',
              h('select', { value: settings?.keepSubmitStory === true ? 'submit_story' : 'none', disabled: !settings || saving,
                onChange: event => void save({ keepSubmitStory: event.target.value === 'submit_story' }) },
              h('option', { value: 'none' }, '所有工具和 Skill 全部不保留（默认）'),
              h('option', { value: 'submit_story' }, '仅保留 submit_story 工具'))),
            h('p', { className: 'dsh-tavern-settings-desc' }, '保留 submit_story 是为了给 Gemini 防截断；大部分时候直接关掉全部工具即可，前台只负责纯文本写作。'),
            h('label', null, '默认白手套模型（新对局生效）',
              h('select', { value: defaultSelected, disabled: !settings || saving,
                onChange: event => {
                  const value = event.target.value
                  const [provider, model] = value ? JSON.parse(value) : []
                  void save({ defaultSelection: value ? { provider, model } : null })
                } },
              h('option', { value: '' }, '跟随前台'),
              defaultMissing ? h('option', { value: defaultSelected }, settings.defaultSelection.model + (catalog ? '（已不可用）' : '')) : null,
              renderModelGroups(catalog))),
            h('label', null, '本局白手套模型',
              h('select', { value: gameSelected, disabled: !settings || saving,
                onChange: event => {
                  const value = event.target.value
                  if (value === USE_DEFAULT) {
                    void save({ useDefault: true })
                    return
                  }
                  const [provider, model] = value ? JSON.parse(value) : []
                  void save({ selection: value ? { provider, model } : null })
                } },
              h('option', { value: USE_DEFAULT }, '跟随默认（' + findModelLabel(catalog, settings?.defaultSelection) + '）'),
              h('option', { value: '' }, '跟随前台'),
              gameMissing ? h('option', { value: gameSelected }, settings.selection.model + (catalog ? '（已不可用）' : '')) : null,
              renderModelGroups(catalog))),
            !settings && !error ? h('p', { role: 'status' }, '正在读取本局配置…') : null,
            error ? h('p', { role: 'alert', className: 'dsh-local-warning' }, error) : null,
            modelError ? h('p', { role: 'alert', className: 'dsh-local-warning' }, '读取模型列表失败。') : null,
            modelError || (error && !settings) ? h('button', { type: 'button', className: 'dsh-tavern-btn', onClick: () => reload(value => value + 1) }, '重试') : null)))
    }

    return {
      name,
      inject: ['tavernUi'],
      apply({ tavernUi: ui }) {
        ui.registerPanel({
          id: 'white-glove', title: '白手套',
          render: ({ gameId, visible }) => h(Settings, { key: gameId, ui, gameId, visible })
        })
      }
    }
  }
})
