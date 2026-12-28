function WhiteGloveGlobalDefaultPanel({ visible }) {
  const [enabled, setEnabled] = React.useState(null)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')
  React.useEffect(
    function () {
      if (!visible) return
      let active = true
      function load() {
        setError('')
        rpc('getTavernSettings').then(
          function (result) {
            if (active) setEnabled(result?.settings?.defaultPlaySettings?.whiteGloveEnabled === true)
          },
          function (failure) {
            if (active) setError(String((failure && failure.message) || failure))
          },
        )
      }
      load()
      window.addEventListener('dsh-tavern-settings-changed', load)
      return function () {
        active = false
        window.removeEventListener('dsh-tavern-settings-changed', load)
      }
    },
    [visible],
  )
  async function toggle(checked) {
    setSaving(true)
    setError('')
    try {
      const result = await rpc('updateTavernSettings', {
        patch: { defaultPlaySettings: { whiteGloveEnabled: checked } },
      })
      setEnabled(result?.settings?.defaultPlaySettings?.whiteGloveEnabled === true)
      window.dispatchEvent(new CustomEvent('dsh-tavern-settings-changed'))
    } catch (failure) {
      setError(String((failure && failure.message) || failure))
    } finally {
      setSaving(false)
    }
  }
  const h = React.createElement,
    kit = tavernModernUi.UI
  const title = '默认开启白手套（新对局生效）'
  return h(
    tavernModernUi.TavernUiRoot,
    null,
    h(
      kit.Section,
      null,
      h(
        kit.SettingRow,
        { title },
        h(kit.Switch, {
          'aria-label': title,
          checked: enabled === true,
          disabled: enabled === null || saving,
          onCheckedChange: toggle,
        }),
      ),
      error && h(kit.Alert, { tone: 'error' }, error),
    ),
  )
}
