/* FdHelp —— 独立用法：? 按钮点开后就在按钮下方就地渲染说明卡片 */
function FdHelp(props) {
  const { title, text, children } = props || {}
  const [open, setOpen] = useState(false)
  return h('span', { className: 'fd-help' + (open ? ' is-open' : '') },
    h(WorkbenchHelpToggle, { title, open, onToggle: value => setOpen(Boolean(value)) }),
    open ? workbenchHelpPop(title, children ?? text, () => setOpen(false)) : null
  )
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

function FdCollapse(props) {
  const { title, sub, right, defaultOpen, children } = props || {}
  const [open, setOpen] = useState(Boolean(defaultOpen))
  return h('div', { className: 'fd-track' },
    h('div', { className: 'fd-track-head' },
      h(kit.Button, {
        type: 'button',
        size: 'sm', variant: 'ghost',
        onClick: () => setOpen(prev => !prev),
        'aria-expanded': open ? 'true' : 'false'
      }, open ? '▾ ' + String(title || '') : '▸ ' + String(title || '')),
      sub ? h('span', { className: 'fd-hint' }, sub) : null,
      right ? h('div', { className: 'fd-btn-row' }, right) : null),
    open ? h('div', { className: 'fd-track-body' }, children) : null
  )
}
