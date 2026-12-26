// Shared by the bundled workbenches. The host supplies the kit at plugin activation.
let kit

function WorkbenchButton({ children, onClick, primary, danger, small, disabled, title, ariaLabel }) {
  return h(kit.Button, {
    variant: primary ? 'primary' : 'secondary', danger, size: small ? 'sm' : 'md',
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

function workbenchHelp(help) {
  if (!Array.isArray(help)) return help
  return help.map((line, key) => h('div', { key }, line))
}

function workbenchTitle(title) {
  return typeof title === 'string' ? title.replace(/^\p{Extended_Pictographic}\uFE0F?\s+/u, '') : title
}

function WorkbenchChip({ children, onClick, active, tone, disabled, title } = {}) {
  return h(kit.Button, {
    type: 'button',
    size: 'sm', pill: true, variant: active || tone === 'goal' || tone === 'ok' ? 'soft' : 'secondary',
    disabled: Boolean(disabled), onClick: typeof onClick === 'function' ? onClick : undefined,
    title: title || undefined, 'aria-pressed': active ? 'true' : 'false'
  }, children)
}

function WorkbenchSection({ title, helpTitle, help, note, actions, ariaLabel, children, settings }) {
  const heading = workbenchTitle(title)
  return h(kit.Section, {
    title: heading || ariaLabel || '', variant: settings ? 'settings' : 'plain',
    help: workbenchHelp(help), helpLabel: helpTitle ? helpTitle + '说明' : undefined,
    action: actions, description: note
  }, settings ? children : h(kit.Stack, { gap: 8 }, children))
}

function WorkbenchRow({ title, help, sub, children, stacked }) {
  return h(kit.SettingRow, { title, layout: stacked ? 'vertical' : 'horizontal', help: workbenchHelp(help), description: sub }, children)
}

function WorkbenchField({ label, help, hint, actions, children }) {
  return h(kit.SettingRow, {
    title: label, help: workbenchHelp(help), description: hint, layout: 'vertical'
  }, actions, children)
}
