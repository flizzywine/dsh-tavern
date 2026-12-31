import React from 'react'
import { Button, Dropdown, Icon, Text, type MenuItemEntry } from '@dsh-tavern/ui'

export interface SidebarUpdateFooterProps {
  host?: string
  identityTitle: string
  identityCompact: string
  actionLabel: string
  actionPrimary?: boolean
  actionDisabled?: boolean
  onPrimaryAction: () => void
  showSecondaryCheck?: boolean
  checkLabel: string
  onCheckUpdate: () => void
  cancelSupported?: boolean
  cancelDisabled?: boolean
  cancelLabel: string
  onCancelUpdate: () => void
  updateSource: 'auto' | 'github' | 'cdn'
  updateSourceDisabled?: boolean
  updateSourceLabel: string
  sourceLabels: { auto: string; github: string; cdn: string }
  onChangeUpdateSource: (value: 'auto' | 'github' | 'cdn') => void
  showOfflineImport?: boolean
  offlineGitBlocked?: boolean
  offlineLabel: string
  offlineBlockedReason?: string
  onOpenOfflineImport: () => void
  onDropOfflineFile?: (file: File) => void
  aboutLabel: string
  onOpenAbout: () => void
  settingsLabel?: string
  settingsFeedbackLabel?: string
  settingsSignOutLabel?: string
  onSettingsAction?: (action: 'settings' | 'feedback' | 'signout') => void
  moreLabel: string
  statusMessage?: string
  statusIsError?: boolean
  compatibilityNotice?: React.ReactNode
}

export function SidebarUpdateFooter(props: SidebarUpdateFooterProps) {
  const {
    host,
    identityTitle,
    identityCompact,
    actionLabel,
    actionPrimary = false,
    actionDisabled = false,
    onPrimaryAction,
    showSecondaryCheck = false,
    checkLabel,
    onCheckUpdate,
    cancelSupported = false,
    cancelDisabled = false,
    cancelLabel,
    onCancelUpdate,
    updateSource,
    updateSourceDisabled = false,
    updateSourceLabel,
    sourceLabels,
    onChangeUpdateSource,
    showOfflineImport = false,
    offlineGitBlocked = false,
    offlineLabel,
    offlineBlockedReason,
    onOpenOfflineImport,
    onDropOfflineFile,
    aboutLabel,
    onOpenAbout,
    settingsLabel,
    settingsFeedbackLabel,
    settingsSignOutLabel,
    onSettingsAction,
    moreLabel,
    statusMessage,
    statusIsError = false,
    compatibilityNotice,
  } = props

  const menuItems: MenuItemEntry[] = []
  if (showSecondaryCheck) {
    menuItems.push({
      id: 'check',
      label: checkLabel,
      icon: <Icon name="refresh" size={14} />,
    })
    menuItems.push({ type: 'separator', id: 'sep-check' })
  }
  menuItems.push(
    { type: 'label', id: 'source-label', text: updateSourceLabel },
    { id: 'source:auto', label: sourceLabels.auto, selected: updateSource === 'auto', disabled: updateSourceDisabled },
    { id: 'source:github', label: sourceLabels.github, selected: updateSource === 'github', disabled: updateSourceDisabled },
    { id: 'source:cdn', label: sourceLabels.cdn, selected: updateSource === 'cdn', disabled: updateSourceDisabled },
    { type: 'separator', id: 'sep-actions' },
  )
  if (showOfflineImport || offlineGitBlocked) {
    menuItems.push({
      id: 'offline',
      label: offlineLabel,
      description: offlineGitBlocked ? offlineBlockedReason : undefined,
      icon: <Icon name="upload" size={14} />,
      disabled: offlineGitBlocked,
    })
  }
  menuItems.push({
    id: 'about',
    label: aboutLabel,
    icon: <Icon name="info" size={14} />,
  })

  const handleSelect = (id: string) => {
    if (id === 'check') {
      onCheckUpdate()
    } else if (id === 'source:auto') {
      onChangeUpdateSource('auto')
    } else if (id === 'source:github') {
      onChangeUpdateSource('github')
    } else if (id === 'source:cdn') {
      onChangeUpdateSource('cdn')
    } else if (id === 'offline') {
      if (!offlineGitBlocked) onOpenOfflineImport()
    } else if (id === 'about') {
      onOpenAbout()
    }
  }

  const settingsItems: MenuItemEntry[] = onSettingsAction
    ? [
        {
          id: 'settings',
          label: settingsLabel || '设置',
          icon: <Icon name="settings" size={14} />,
        },
        {
          id: 'feedback',
          label: settingsFeedbackLabel || '意见反馈',
          icon: <Icon name="help" size={14} />,
        },
        { type: 'separator', id: 'sep-signout' },
        {
          id: 'signout',
          label: settingsSignOutLabel || '退出登录',
          icon: <Icon name="arrowRight" size={14} />,
          danger: true,
        },
      ]
    : []

  return (
    <div
      className="dt-update-footer"
      data-tavern-update-host={host}
      onDragOver={(event) => {
        if (showOfflineImport && !offlineGitBlocked && onDropOfflineFile) event.preventDefault()
      }}
      onDrop={(event) => {
        event.preventDefault()
        if (!showOfflineImport || offlineGitBlocked || !onDropOfflineFile) return
        const file = event.dataTransfer?.files?.[0]
        if (file) onDropOfflineFile(file)
      }}
    >
      {compatibilityNotice}
      {statusMessage ? (
        <div
          className={statusIsError ? 'dt-update-status is-error' : 'dt-update-status'}
          role="status"
        >
          <Text variant="caption" tone={statusIsError ? 'error' : 'secondary'}>
            {statusMessage}
          </Text>
        </div>
      ) : null}
      <div className="dt-update-bar">
        {onSettingsAction ? (
          <Dropdown
            label={settingsLabel || '设置'}
            variant="ghost"
            size="sm"
            icon={<Icon name="settings" size={14} />}
            showChevron={false}
            side="top"
            align="start"
            title={identityTitle}
            items={settingsItems}
            onSelect={(id) => {
              if (id === 'settings' || id === 'feedback' || id === 'signout') {
                onSettingsAction(id)
              }
            }}
          />
        ) : null}
        <Text
          variant="caption"
          tone="secondary"
          className="dt-update-identity"
          title={identityTitle}
        >
          {identityCompact}
        </Text>
        <div className="dt-update-actions">
          <Button
            size="sm"
            variant={actionPrimary ? 'primary' : 'secondary'}
            disabled={actionDisabled}
            onClick={onPrimaryAction}
          >
            {actionLabel}
          </Button>
          {cancelSupported ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={cancelDisabled}
              onClick={onCancelUpdate}
            >
              {cancelLabel}
            </Button>
          ) : null}
          <Dropdown
            label={moreLabel}
            variant="ghost"
            size="sm"
            iconOnly
            icon={<Icon name="more" size={14} />}
            side="top"
            align="end"
            items={menuItems}
            onSelect={handleSelect}
          />
        </div>
      </div>
    </div>
  )
}
