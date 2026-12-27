import React, { useState } from 'react'
import { Button, PanelHeader, PanelPage, Section, Select, SettingRow, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'
import { ContextCompactionSection } from '../settings/ContextCompaction.tsx'

export type ThemePreference = 'system' | 'light' | 'dark'

const THEME_STORAGE_KEY = 'tavern.mobile.theme'

export function readThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY)
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
  } catch {}
  return 'system'
}

export function applyThemePreference(pref: ThemePreference): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, pref)
  } catch {}
  const resolved =
    pref === 'system'
      ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : pref
  document.documentElement.dataset.dshColorScheme = resolved
  document.documentElement.dataset.theme = resolved
  document.documentElement.classList.toggle('dark', resolved === 'dark')
}

export function HostPreferencesPage({
  onExitFull,
}: {
  onExitFull?: () => void
}) {
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference())

  function handleThemeChange(next: string) {
    const pref = (next === 'light' || next === 'dark' ? next : 'system') as ThemePreference
    setTheme(pref)
    applyThemePreference(pref)
  }

  return (
    <TavernUiRoot>
      <PanelPage>
        <PanelHeader
          title="通用偏好"
          help="管理移动壳的外观主题、上下文压缩策略与连接信息。"
        />
        <Section title="外观与界面" variant="settings">
          <SettingRow title="主题模式">
            <Select
              aria-label="主题模式"
              value={theme}
              options={[
                { value: 'system', label: '跟随系统' },
                { value: 'light', label: '浅色' },
                { value: 'dark', label: '深色' },
              ]}
              onValueChange={handleThemeChange}
            />
          </SettingRow>
          <SettingRow title="当前服务地址">
            <Text variant="caption" tone="secondary">
              {typeof location !== 'undefined' ? location.origin : 'local'}
            </Text>
          </SettingRow>
          {onExitFull && (
            <SettingRow
              title="完整桌面界面"
              help="如需使用尚未迁移的通用 DSH 插件，可临时切换回完整界面。"
            >
              <Button size="sm" variant="secondary" onClick={onExitFull}>
                切回完整界面
              </Button>
            </SettingRow>
          )}
        </Section>
        <ContextCompactionSection />
      </PanelPage>
    </TavernUiRoot>
  )
}
