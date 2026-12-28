import React, { useLayoutEffect, useState } from 'react'
import {
  Alert,
  Button,
  Dialog,
  Icon,
  PanelHeader,
  PanelPage,
  Section,
  Select,
  SettingRow,
  Slider,
  Stack,
  Text,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge'
import {
  defaults,
  palette,
  readAppearance,
  saveAppearance,
  themes,
  watchAppearance,
  type Appearance,
  type Theme,
} from './theme-presets'
import css from './Appearance.css'
import startCss from '../directory/StartMenu.css'
import chatCss from '../chat/chat.css'

function useAppearance() {
  const [value, set] = useState(readAppearance)
  useLayoutEffect(() => watchAppearance(set), [])
  return value
}

const preview =
  `.dt-look-sample[data-sample="default"]{
  --dsh-ui-bg:#fff; --dsh-ui-text:#111318; --dsh-ui-accent:#141414;
  --dsh-ui-border:#e3e5e8; --dsh-ui-border-strong:#b4bcc8;
}` +
  (['paper', 'dark'] as const)
    .map((theme) => `.dt-look-sample[data-sample="${theme}"]{${palette(theme)}}`)
    .join('')

function readingCss(value: Appearance) {
  const { font, size, leading, spacing, width } = value
  const prose =
    'body :is(.dt-look-preview, .dt-mobile-copy article .dt-prose, .dt-mobile-copy article:is([data-player], [aria-busy]), .dsh-tavern-assistant, .dsh-tavern-user-bubble)'
  return `
    ${prose} {
      ${font === 'serif' ? 'font-family: Georgia, "Songti SC", "Noto Serif CJK SC", serif;' : font === 'sans' ? 'font-family: var(--dsh-ui-font-sans);' : ''}
      ${size ? `font-size:${size}px; --dsh-content-font-size:${size}px;` : ''}
      ${leading ? `line-height:${leading}; --dsh-tavern-line-height:${leading};` : ''}
    }
    ${
      font !== 'system' || size || leading
        ? `${prose} :is([class*="_markdown"], p) {
      ${font !== 'system' ? 'font-family:inherit;' : ''}
      ${size ? 'font-size:inherit;' : ''}
      ${leading ? 'line-height:inherit;' : ''}
    }`
        : ''
    }
    ${spacing != null ? `${prose} p { margin-block:0; } ${prose} p + p { margin-block-start:${spacing}em; }` : ''}
    ${width ? `body .dt-mobile-copy:has(article), body [data-chat-flow]:has(.dsh-tavern-story-transcript-row) { width:min(100%, ${width}px); max-width:100%; margin-inline:auto; }` : ''}
  `
}

export function AppearanceRuntime({ standalone = false }: { standalone?: boolean }) {
  const value = useAppearance()
  const [dark, setDark] = useState(
    () => standalone && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches,
  )
  useLayoutEffect(() => {
    if (!standalone) return
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const sync = () => setDark(!!media?.matches)
    media?.addEventListener('change', sync)
    return () => media?.removeEventListener('change', sync)
  }, [standalone])
  const theme = value.theme === 'default' && dark ? 'dark' : value.theme
  // Only Tavern tokens reach body-level portals. Never switch the host's theme or its --dsw-* variables.
  return (
    <>
      <style>{startCss + chatCss + css + preview}</style>
      <style>{readingCss(value)}</style>
      <style data-tavern-appearance={theme}>
        {theme === 'default'
          ? ''
          : `
    html body { ${palette(theme)} }
    body :is([data-dsh-fork-session="play"], .dt-scope, .dt-page, .dt-mobile, .dsh-tavern-story-transcript-row, .dsh-tavern-assistant,
              .dsh-tavern-user-bubble, .dsh-tavern-header-popup, [data-chat-flow]:has(.dsh-tavern-story-transcript-row)) {
      color-scheme: ${theme === 'dark' ? 'dark' : 'light'};
      --dsw-alias-label-primary: var(--dsh-ui-text);
      --dsw-alias-label-secondary: var(--dsh-ui-text-secondary);
      --dsw-alias-label-tertiary: var(--dsh-ui-text-muted);
      --dsw-specific-bubble: var(--dsh-ui-surface-raised);
      --dsw-alias-bg-base: var(--dsh-ui-bg);
      --dsw-alias-bg-layer-1: var(--dsh-ui-surface);
      --dsw-alias-border-l2: var(--dsh-ui-border);
      --dsw-alias-interactive-bg-hover: var(--dsh-ui-hover);
      color:var(--dsh-ui-text);
    }
    body :is([data-dsh-fork-session="play"], .dt-page, .dsh-tavern-assistant, .dsh-tavern-story-transcript-row, [data-chat-flow]:has(.dsh-tavern-story-transcript-row)) { background:var(--dsh-ui-bg); }
    body :is(.ap-ui, .ap-modal, .ap-popover, .fork-inline-pop, .fork-model-panel):not(.fork-gal-theme-scope, .fork-gal-theme-scope *, .is-stage) {
      color-scheme: ${theme === 'dark' ? 'dark' : 'light'};
      --fk-current-bg: var(--dsh-ui-surface);
      --fk-current-bgSolid: var(--dsh-ui-surface);
      --fk-current-fg: var(--dsh-ui-text);
      --fk-current-fgMuted: var(--dsh-ui-text-secondary);
      --fk-current-hover: var(--dsh-ui-hover);
      --fk-current-selected: var(--dsh-ui-accent-soft);
      --fk-current-line: var(--dsh-ui-border);
      --fk-current-border: var(--dsh-ui-border-strong);
      --fk-current-accent: var(--dsh-ui-accent);
      --fk-current-fill: var(--dsh-ui-accent);
      --fk-current-onAccent: var(--dsh-ui-on-accent);
    }
    body .dsh-tavern-user-bubble { background:var(--dsh-ui-surface-raised); }
  `}
      </style>
    </>
  )
}

function AppearanceControls() {
  const value = useAppearance()
  const [failed, fail] = useState(false)
  const save = (next: Appearance) => fail(!saveAppearance(next))
  const change = (patch: Partial<Appearance>) => save({ ...value, ...patch })
  const sliders = [
    ['size', '正文字号', 12, 30, 1, 16, 'px'],
    ['leading', '行距', 1.2, 2.6, 0.05, 1.85, '×'],
    ['spacing', '段落间距', 0, 2, 0.05, 0.65, 'em'],
    ['width', '正文最大宽度', 460, 1040, 20, 700, 'px'],
  ] as const
  return (
    <Stack gap={16}>
      <Section title="主题风格" variant="plain">
        <Stack gap={8}>
          <div className="dt-look-grid">
            {(Object.keys(themes) as Theme[]).map((theme) => (
              <Button
                key={theme}
                variant="ghost"
                className="dt-look-option"
                aria-pressed={value.theme === theme}
                aria-label={themes[theme]}
                onClick={() => change({ theme })}
              >
                <span className="dt-look-sample" data-sample={theme} aria-hidden>
                  Aa
                </span>
                <span>
                  {value.theme === theme && <Icon name="check" size={12} />} {themes[theme]}
                </span>
              </Button>
            ))}
          </div>
          <Text variant="caption" tone="secondary">
            默认跟随宿主或系统。更改立即生效，仅保存在本机。
          </Text>
        </Stack>
        {failed && <Alert tone="error">无法保存，更改仅本次有效。</Alert>}
      </Section>
      <Section title="阅读排版" variant="plain">
        <Stack gap={12}>
          <div className="dt-look-preview">
            <p>
              雨停了，街角的<strong>旧书店</strong>还亮着灯。
            </p>
            <p>「进来吧，给你留了靠窗的位置。」</p>
          </div>
          <SettingRow title="正文字体">
            <Select
              label="正文字体"
              value={value.font}
              options={[
                { value: 'system', label: '默认' },
                { value: 'serif', label: '衬线体' },
                { value: 'sans', label: '无衬线体' },
              ]}
              onValueChange={(font) => change({ font: font as Appearance['font'] })}
            />
          </SettingRow>
          {sliders.map(([key, label, min, max, step, initial, unit]) => (
            <Stack key={key} gap={4}>
              <Text>{label}</Text>
              <Slider
                label={label}
                min={min}
                max={max}
                step={step}
                value={value[key] ?? initial}
                showValue
                formatValue={(n) => (value[key] == null ? '默认' : n + unit)}
                onValueChange={(n) => change({ [key]: n })}
              />
            </Stack>
          ))}
        </Stack>
      </Section>
      <Button block onClick={() => save(defaults)}>
        恢复默认外观
      </Button>
    </Stack>
  )
}

export function AppearancePage() {
  return (
    <TavernUiRoot>
      <PanelPage>
        <PanelHeader title="外观与主题" />
        <AppearanceControls />
      </PanelPage>
    </TavernUiRoot>
  )
}

export function AppearanceDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open title="外观与主题" closeLabel="关闭" onClose={onClose}>
      <AppearanceControls />
    </Dialog>
  )
}

export function AppearanceLink() {
  const [open, setOpen] = useState(false)
  const current = useAppearance()
  return (
    <SettingRow title="外观与主题">
      <Button size="sm" aria-label="外观与主题" onClick={() => setOpen(true)}>
        {themes[current.theme]} <Icon name="right" />
      </Button>
      {open && <AppearanceDialog onClose={() => setOpen(false)} />}
    </SettingRow>
  )
}
