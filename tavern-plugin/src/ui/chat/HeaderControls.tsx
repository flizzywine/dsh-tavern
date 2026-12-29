import React from 'react'
import { Dialog } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export function HeaderSettingsDialogUi({
  open = true,
  onClose,
  children,
}: {
  open?: boolean
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <TavernUiRoot>
      <Dialog
        className="dt-dialog"
        open={open}
        onClose={onClose}
        title={t('conversationHeader.bf9ec4de', '顶栏设置')}
        size="md"
      >
        <div className="dsh-tavern-global-settings">{children}</div>
      </Dialog>
    </TavernUiRoot>
  )
}
