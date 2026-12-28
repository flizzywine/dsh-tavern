import React from 'react'
import { Button, Icon, Inline, Segmented, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export function CgHeroToolsUi(p: {
  view: 'pc' | 'phone'
  playing: boolean
  exiting: boolean
  onViewChange: (view: 'pc' | 'phone') => void
  onPlayToggle: () => void
}) {
  const isPlaying = p.playing && !p.exiting
  const playLabel = isPlaying ? t('assetPackCgUi.3d997a59', '结束预览') : t('assetPackCgUi.5aa6a3fc', '预览动效')
  return (
    <TavernUiRoot>
      <div className="ap-cg-hero-tools">
        <Segmented
          size="sm"
          aria-label={t('assetPackCgUi.0bd13445', '预览视口')}
          className="ap-cg-view"
          value={p.view}
          onValueChange={v => p.onViewChange(v as 'pc' | 'phone')}
          options={[
            { value: 'pc', label: t('assetPackCgUi.ec87a4b8', '电脑') },
            { value: 'phone', label: t('common.9c01ad09', '手机') },
          ]}
        />
        <Button
          size="sm"
          variant={isPlaying ? 'soft' : 'ghost'}
          className="ap-icon-button ap-cg-play-toggle ap-kit-button"
          aria-label={playLabel}
          title={playLabel}
          aria-pressed={p.playing}
          onClick={p.onPlayToggle}
        >
          <Icon name={isPlaying ? 'pause' : 'play'} size={14} />
        </Button>
      </div>
    </TavernUiRoot>
  )
}

export function CgSaveBarUi(p: {
  busy: boolean
  onDiscard: () => void
  onCommit: () => void
}) {
  return (
    <TavernUiRoot>
      <div className="ap-cg-savebar">
        <Inline justify="between" align="center" gap={8} wrap>
          <Text variant="caption" tone="warning" className="ap-save-state" role="status" data-state="dirty">
            {t('common.b035e280', '有未保存的修改')}
          </Text>
          <Inline gap={8} wrap={false}>
            <Button size="sm" variant="secondary" disabled={p.busy} onClick={p.onDiscard}>
              {t('common.1cead06d', '放弃修改')}
            </Button>
            <Button size="sm" variant="primary" loading={p.busy} disabled={p.busy} onClick={p.onCommit}>
              {p.busy ? t('common.9ca32f98', '正在保存…') : t('common.fadf24db', '保存')}
            </Button>
          </Inline>
        </Inline>
      </div>
    </TavernUiRoot>
  )
}
