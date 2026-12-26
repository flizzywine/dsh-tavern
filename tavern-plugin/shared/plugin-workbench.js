// Shared by the bundled workbenches. The host supplies the kit at plugin activation.
let kit

function WorkbenchButton({ children, onClick, primary, danger, small, disabled, title, ariaLabel }) {
  return h(kit.Button, {
    variant: primary ? 'primary' : 'outline', danger, size: small ? 'sm' : 'md',
    onClick, disabled, title, 'aria-label': ariaLabel
  }, children)
}

function WorkbenchBadge({ children, tone, title, role }) {
  const color = { ok: 'success', warn: 'warning', bad: 'error', accent: 'accent' }[tone]
  const badge = h(kit.Badge, { tone: color, title }, children)
  return role ? h('span', { role }, badge) : badge
}

function WorkbenchSwitch({ on, checked = on, onChange, label, disabled }) {
  return h(kit.Switch, {
    checked: Boolean(checked), disabled: Boolean(disabled), onCheckedChange: onChange,
    'aria-label': label || (globalThis.__dshTavernT?.("dataPicker.d7716c4a") ?? "开关")
  })
}

const hasWorkbenchHelp = value => value != null && value !== false && value !== ''
const workbenchHelpTitle = title => typeof title === 'string' || typeof title === 'number'
  ? String(title) : (globalThis.__dshTavernT?.("common.bee77cb7") ?? "详细说明")

function revealWorkbenchHelp(open, node) {
  if (open) node?.scrollIntoView?.({ block: 'nearest' })
}

function WorkbenchHelpToggle({ title, open, onToggle }) {
  const plain = workbenchHelpTitle(title)
  const label = globalThis.__dshTavernT?.("common.90cb990e", { p0: plain }) ?? ('查看说明：' + plain)
  return h(kit.Button, {
    size: 'sm', variant: 'ghost', className: '__P__-help-btn',
    'aria-label': label, 'aria-expanded': open,
    title: open ? (globalThis.__dshTavernT?.("common.c968266c", { p0: plain }) ?? ('收起说明：' + plain)) : label,
    onClick(event) {
      event.preventDefault()
      event.stopPropagation()
      onToggle(!open)
    },
    onKeyDown(event) {
      if (event.key !== 'Escape' || !open) return
      event.preventDefault()
      event.stopPropagation()
      onToggle(false)
    }
  }, open ? '×' : '?')
}

// Keep long help inline so the player can read it while editing the field.
function workbenchHelpPop(title, help, onClose, ref) {
  const lines = (Array.isArray(help) ? help : [help]).filter(hasWorkbenchHelp).flatMap(item =>
    typeof item === 'string' || typeof item === 'number'
      ? String(item).split('\n').map(part => part.trim()).filter(Boolean) : [item])
  if (!lines.length) lines.push(globalThis.__dshTavernT?.("common.6dd28f40") ?? "暂无说明")
  function close(event) {
    event.preventDefault()
    event.stopPropagation()
    const note = event.currentTarget.closest('[role="note"]')
    note?.previousElementSibling?.querySelector('button[aria-expanded="true"]')?.focus()
    onClose()
  }
  return h(kit.Card, {
    ref, padding: 'sm', className: '__P__-help-pop', role: 'note',
    onKeyDown: event => { if (event.key === 'Escape') close(event) }
  },
  h('div', { className: '__P__-help-pop-head' },
    h('strong', { className: '__P__-help-pop-title' }, workbenchHelpTitle(title)),
    h(kit.Button, {
      size: 'sm', variant: 'ghost', className: '__P__-help-close',
      'aria-label': globalThis.__dshTavernT?.("common.f1f1a3ab") ?? "收起说明", onClick: close
    }, globalThis.__dshTavernT?.("common.5d581564") ?? "收起")),
  h('div', { className: '__P__-help-pop-body' },
    lines.map((line, key) => h(typeof line === 'string' ? 'p' : 'div', { key, className: '__P__-help-line' }, line))))
}

function useWorkbenchHelp(help) {
  const withHelp = hasWorkbenchHelp(help)
  const [open, setOpen] = useState(false)
  const helpRef = React.useRef(null)
  useEffect(() => { revealWorkbenchHelp(open, helpRef.current) }, [open])
  return {
    withHelp,
    toggle: title => (withHelp ? h(WorkbenchHelpToggle, { title, open, onToggle: value => setOpen(Boolean(value)) }) : null),
    pop: title => (withHelp && open ? workbenchHelpPop(title, help, () => setOpen(false), helpRef) : null)
  }
}

function WorkbenchChip({ children, onClick, active, tone, disabled, title } = {}) {
  return h(kit.Button, {
    type: 'button',
    size: 'sm', pill: true, variant: active || tone === 'goal' || tone === 'ok' ? 'soft' : 'outline',
    disabled: Boolean(disabled), onClick: typeof onClick === 'function' ? onClick : undefined,
    title: title || undefined, 'aria-pressed': active ? 'true' : 'false'
  }, children)
}

function WorkbenchSection({ title, helpTitle, help, note, actions, accent, ariaLabel, children } = {}) {
  const hp = useWorkbenchHelp(help)
  const plainTitle = helpTitle || title
  return h(kit.Card, { role: plainTitle || ariaLabel ? 'region' : undefined, padding: 'sm', className: '__P__-section' + (accent ? ' is-accent' : ''), 'aria-label': ariaLabel || (plainTitle ? workbenchHelpTitle(plainTitle) : undefined) },
    title || actions || note || hp.withHelp
      ? h('div', { className: '__P__-section-head' },
        h('span', { className: '__P__-label-row' },
          title ? h('span', { className: '__P__-section-title' }, title) : null,
          hp.toggle(plainTitle)),
        note ? h('span', { className: '__P__-section-note' }, note) : null,
        actions ? h('div', { className: '__P__-btn-row' }, actions) : null)
      : null,
    hp.pop(plainTitle),
    children)
}

function WorkbenchRow({ title, help, sub, children, plain } = {}) {
  const hp = useWorkbenchHelp(help)
  return h('div', { className: '__P__-row' + (plain ? ' is-plain' : '') },
    h('div', { className: '__P__-row-main' },
      h('div', { className: '__P__-label-row' },
        h('span', { className: '__P__-row-title' }, title),
        hp.toggle(title)),
      hp.pop(title),
      sub ? h('span', { className: '__P__-row-sub' }, sub) : null),
    children ? h('div', { className: '__P__-row-end' }, children) : null)
}

function WorkbenchField({ label, help, hint, actions, children } = {}) {
  const hp = useWorkbenchHelp(help)
  return h('div', { className: '__P__-field' },
    label || hp.withHelp || actions
      ? h('div', { className: '__P__-section-head' },
        h('div', { className: '__P__-label-row' },
          label ? h('span', { className: '__P__-field-label' }, label) : null,
          hp.toggle(label)),
        actions ? h('div', { className: '__P__-btn-row' }, actions) : null)
      : null,
    hp.pop(label),
    children,
    hint ? h('span', { className: '__P__-hint' }, hint) : null)
}
