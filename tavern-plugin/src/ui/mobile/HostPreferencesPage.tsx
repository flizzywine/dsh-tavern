import React from 'react'
import { Button, PanelHeader, PanelPage, Section, SettingRow, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'
import { ContextCompactionSection } from '../settings/ContextCompaction.tsx'

import { AppearanceLink } from '../settings/Appearance'

export function HostPreferencesPage({
  onExitFull,
}: {
  onExitFull?: () => void
}) {
  return (
    <TavernUiRoot>
      <PanelPage>
        <PanelHeader
          title="通用偏好"
          help="管理移动壳的外观主题、上下文压缩策略与连接信息。"
        />
        <Section title="外观与界面" variant="settings">
          <AppearanceLink />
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
