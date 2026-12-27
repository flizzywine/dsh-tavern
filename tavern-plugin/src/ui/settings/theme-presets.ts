export const themes = { default: '默认', paper: '纸张', dark: '暗色' }
export type Theme = keyof typeof themes
export type Appearance = {
  theme: Theme
  font: 'system' | 'serif' | 'sans'
  size?: number
  leading?: number
  spacing?: number
  width?: number
}
export const defaults: Appearance = { theme: 'default', font: 'system' }
const key = 'tavern.appearance.v1'
const listeners = new Set<(value: Appearance) => void>()
let temporary: Appearance | undefined

function numberIn(value: unknown, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined
}

export function readAppearance(): Appearance {
  if (temporary) return temporary
  try {
    const stored = localStorage.getItem(key)
    if (!stored)
      return localStorage.getItem('tavern.mobile.theme') === 'dark'
        ? { ...defaults, theme: 'dark' }
        : defaults
    const data = JSON.parse(stored)
    return {
      theme: data.theme === 'paper' || data.theme === 'dark' ? data.theme : 'default',
      font: data.font === 'serif' || data.font === 'sans' ? data.font : 'system',
      size: numberIn(data.size, 12, 30),
      leading: numberIn(data.leading, 1.2, 2.6),
      spacing: numberIn(data.spacing, 0, 2),
      width: numberIn(data.width, 460, 1040),
    }
  } catch {
    return defaults
  }
}

export function saveAppearance(value: Appearance) {
  let saved = true
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    saved = false
  }
  temporary = saved ? undefined : value
  listeners.forEach((notify) => notify(value))
  return saved
}

export function watchAppearance(update: (value: Appearance) => void) {
  const storage = (event: StorageEvent) => {
    if (!event.key || event.key === key) update(readAppearance())
  }
  listeners.add(update)
  window.addEventListener('storage', storage)
  return () => {
    listeners.delete(update)
    window.removeEventListener('storage', storage)
  }
}

// DSH 0.3.0 design-platform.css neutral-bluish 950 / 875 / 850 / 900 / 50 / 300 / 400.
const palettes = {
  dark: {
    bg: '#151517',
    surface: '#232324',
    raised: '#2c2c2e',
    inset: '#1b1b1c',
    text: '#f9fafb',
    secondary: '#cfd3d6',
    muted: '#adb2b8',
    accent: '#f9fafb',
    hover: '#cfd3d6',
    onAccent: '#151517',
    success: '#65d9a3',
    warn: '#f0ba61',
    error: '#ff8585',
  },
  paper: {
    bg: '#faf9f5',
    surface: '#fffefa',
    raised: '#ffffff',
    inset: '#f0eee6',
    text: '#26251f',
    secondary: '#57554d',
    muted: '#726f64',
    accent: '#ad492b',
    hover: '#923b20',
    onAccent: '#ffffff',
    success: '#346847',
    warn: '#90530d',
    error: '#b52f38',
  },
}

export function palette(theme: Theme) {
  if (theme === 'default') return ''
  const p = palettes[theme]
  const tint = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`
  const ink = (percent: number) => tint(p.text, percent)
  const tokens = {
    bg: p.bg,
    'surface-lowest': p.bg,
    surface: p.surface,
    'surface-raised': p.raised,
    'surface-sunken': p.inset,
    'surface-popover': p.surface,
    text: p.text,
    'text-secondary': p.secondary,
    'text-muted': p.muted,
    'text-inverted': p.bg,
    hover: ink(6),
    active: ink(12),
    selected: ink(9),
    border: ink(14),
    'border-strong': ink(25),
    accent: p.accent,
    'accent-hover': p.hover,
    'on-accent': p.onAccent,
    'accent-soft': tint(p.accent, 10),
    'accent-border': tint(p.accent, 35),
    'focus-ring': tint(p.accent, 50),
    'btn-primary-bg': p.accent,
    'btn-primary-hover': p.hover,
    'btn-primary-fg': p.onAccent,
    'btn-secondary-bg': p.raised,
    success: p.success,
    warn: p.warn,
    error: p.error,
    'success-soft': tint(p.success, 13),
    'warn-soft': tint(p.warn, 13),
    'error-soft': tint(p.error, 13),
    scrim: tint('black', theme === 'dark' ? 62 : 38),
  }
  return Object.entries(tokens)
    .map(([name, value]) => `--dsh-ui-${name}:${value};`)
    .join('')
}
