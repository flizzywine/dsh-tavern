window.__ModuleLoader__.load({
  id: 'dsh-tavern-pure-writer',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const name = 'dsh-tavern-pure-writer'
    const USE_DEFAULT = '__default__'
    const modelKey = (selection) => (selection ? JSON.stringify([selection.provider, selection.model]) : '')
    const findModelLabel = (catalog, selection) => {
      if (!selection) return '跟随前台'
      const group = catalog?.find((item) => item.provider === selection.provider)
      const entry = group?.models?.find((item) => item.id === selection.model)
      return entry?.name || selection.model
    }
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
        call('settings').then(
          (value) => {
            if (active) setSettings(value)
          },
          (failure) => {
            if (active) setError(failure.message || String(failure))
          },
        )
        call('models').then(
          (value) => {
            if (active) setCatalog(value)
          },
          () => {
            if (active) setModelError(true)
          },
        )
        return () => {
          active = false
        }
      }, [ui, gameId, visible, attempt])

      async function save(change) {
        setSaving(true)
        setError('')
        try {
          setSettings(await call('save-settings', change))
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setSaving(false)
        }
      }

      const defaultSelected = modelKey(settings?.defaultSelection)
      const defaultMissing =
        defaultSelected &&
        !catalog?.some(
          (group) =>
            group.provider === settings.defaultSelection.provider &&
            group.models.some((model) => model.id === settings.defaultSelection.model),
        )
      const override = settings?.override === true
      const gameSelected = override ? modelKey(settings?.selection) : USE_DEFAULT
      const gameMissing =
        override &&
        gameSelected &&
        !catalog?.some(
          (group) =>
            group.provider === settings.selection.provider &&
            group.models.some((model) => model.id === settings.selection.model),
        )
      const { Section, SettingRow, Select, Switch, Alert, Button } = ui.ui
      const disabled = !settings || saving
      const models = (catalog || []).flatMap((group) =>
        group.models.map((model) => ({
          value: modelKey({ provider: group.provider, model: model.id }),
          label: (group.providerName || group.provider) + ' · ' + (model.name || model.id),
        })),
      )
      function field(title, value, options, onValueChange, help) {
        return h(
          SettingRow,
          { title, help, layout: 'vertical' },
          h(Select, { 'aria-label': title, value, options, disabled, onValueChange }),
        )
      }
      function modelField(title, key, value, missing) {
        const options = [{ value: '__front__', label: '跟随前台' }, ...models]
        if (key === 'selection')
          options.unshift({
            value: USE_DEFAULT,
            label: '跟随默认（' + findModelLabel(catalog, settings?.defaultSelection) + '）',
          })
        if (missing) options.push({ value, label: settings[key].model + (catalog ? '（已不可用）' : '') })
        return field(title, value || '__front__', options, (next) => {
          if (next === USE_DEFAULT) return save({ useDefault: true })
          if (next === '__front__') return save({ [key]: null })
          const [provider, model] = JSON.parse(next)
          return save({ [key]: { provider, model } })
        })
      }
      const title = '由白手套接管本局写作流程'
      return h(
        ui.uiRoot,
        null,
        h(
          Section,
          null,
          h(
            SettingRow,
            { title, help: '仅覆盖当前对局。' },
            h(Switch, {
              'aria-label': title,
              checked: settings?.enabled ?? false,
              disabled,
              onCheckedChange: (enabled) => save({ enabled }),
            }),
          ),
          field(
            '前台工具策略',
            settings?.keepSubmitStory ? 'submit_story' : 'none',
            [
              { value: 'none', label: '所有工具和 Skill 全部不保留（默认）' },
              { value: 'submit_story', label: '仅保留 submit_story 工具' },
            ],
            (value) => save({ keepSubmitStory: value === 'submit_story' }),
            '使用 Gemini 时可保留 submit_story 防止截断。',
          ),
          modelField('默认白手套模型（新对局生效）', 'defaultSelection', defaultSelected, defaultMissing),
          modelField('本局白手套模型', 'selection', gameSelected, gameMissing),
          !settings && !error && h('p', { role: 'status' }, '正在读取本局配置…'),
          error && h(Alert, { tone: 'error' }, error),
          modelError && h(Alert, { tone: 'error' }, '读取模型列表失败。'),
          (modelError || (error && !settings)) &&
            h(Button, { onClick: () => reload((value) => value + 1) }, '重试'),
        ),
      )
    }

    return {
      name,
      inject: ['tavernUi'],
      apply({ tavernUi: ui }) {
        ui.registerPanel({
          id: 'white-glove',
          title: '白手套',
          render: ({ gameId, visible }) => h(Settings, { key: gameId, ui, gameId, visible }),
        })
      },
    }
  },
})
