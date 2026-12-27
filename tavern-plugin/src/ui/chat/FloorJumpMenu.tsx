import React, { useState } from 'react'
import { Button, EmptyState, Icon, List, ListItem, Sheet } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

export type FloorJumpEntry = {
  key: string | number
  floorNo: number
  preview: string
}

export type FloorJumpMenuProps = {
  floors: FloorJumpEntry[]
  label?: string
  onJump: (floorNo: number) => void
}

/**
 * Compact floor jump trigger + responsive Sheet list for jumping across long stories.
 */
export function FloorJumpMenu({ floors, label = '楼层跳转', onJump }: FloorJumpMenuProps) {
  const [open, setOpen] = useState(false)
  if (floors.length < 3) return null

  return (
    <TavernUiRoot>
      <Button
        size="sm"
        variant="ghost"
        icon={<Icon name="layers" size={14} />}
        aria-label={label}
        onClick={() => setOpen(true)}
      >
        {floors.length} 楼
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={label} closeLabel="关闭">
        {floors.length ? (
          <List>
            {floors.map(item => (
              <ListItem
                key={item.key}
                title={`第 ${item.floorNo} 楼`}
                description={item.preview}
                onClick={() => {
                  setOpen(false)
                  onJump(item.floorNo)
                }}
              />
            ))}
          </List>
        ) : (
          <EmptyState compact title="暂无可跳转的楼层" />
        )}
      </Sheet>
    </TavernUiRoot>
  )
}
