import React from 'react'
import { PanelHeader, PanelPage, Section, SettingRow, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'
import { ContextCompactionSection } from '../settings/ContextCompaction.tsx'

import { AppearanceLink } from '../settings/Appearance'

export function HostPreferencesPage() {
  return (
    <TavernUiRoot>
      <PanelPage>
        <PanelHeader
          title="通用偏好"
          help="管理外观、上下文压缩和连接信息。"
        />
        <Section title="外观与界面" variant="settings">
          <AppearanceLink />
          <SettingRow title="当前服务地址">
            <Text variant="caption" tone="secondary">
              {typeof location !== 'undefined' ? location.origin : 'local'}
            </Text>
          </SettingRow>
        </Section>
        <ContextCompactionSection />
      </PanelPage>
    </TavernUiRoot>
  )
}
