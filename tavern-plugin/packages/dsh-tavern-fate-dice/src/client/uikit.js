function FdHelp({ title, text, children }) {
  return h(kit.HelpTip, { title, label: title + '说明' }, workbenchHelp(children ?? text))
}

function FdText(props) {
  const { value, onChange, placeholder, inline, mono, maxLength } = props || {}
  return h(kit.Input, {
    className: 'fd-input' + (inline ? ' is-inline' : '') + (mono ? ' fd-mono' : ''),
    type: 'text',
    value: value === undefined || value === null ? '' : String(value),
    placeholder: placeholder || '',
    maxLength: maxLength || undefined,
    onChange: e => (typeof onChange === 'function' ? onChange(e.target.value) : undefined)
  })
}

function FdSelect(props) {
  const { value, onChange, options, ariaLabel, placeholder } = props || {}
  const list = Array.isArray(options) ? options : []
  return h(kit.NativeSelect, {
    className: 'fd-select',
    value: value === undefined || value === null ? '' : String(value),
    'aria-label': ariaLabel || undefined,
    onChange: e => (typeof onChange === 'function' ? onChange(e.target.value) : undefined)
  },
  placeholder ? h('option', { value: '' }, placeholder) : null,
  list.map(opt => h('option', { key: String(opt.value), value: String(opt.value) }, String(opt.label || opt.value))))
}

function FdCollapse({ title, sub, right, defaultOpen, children }) {
  return h(kit.Section, {
    title: workbenchTitle(title), description: sub, action: right, variant: 'plain',
    collapsible: true, defaultOpen: Boolean(defaultOpen), keepMounted: true
  }, h(kit.Stack, { gap: 8 }, children))
}
