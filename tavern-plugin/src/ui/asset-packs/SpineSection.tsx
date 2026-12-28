import React from 'react'
import { Alert, Button, Icon, Inline, Spinner, Stack, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string, params?: Record<string, string | number>) => {
  const fn = (globalThis as any).__dshTavernT
  if (typeof fn === 'function') {
    const out = params ? fn(key, params) : fn(key)
    if (out !== undefined && out !== null) return String(out)
  }
  return fallback
}

export function SpineMissingLinesUi({ missing }: { missing: Array<{ name: string; where: string }> }) {
  if (!missing.length) return null
  return (
    <TavernUiRoot>
      <Stack gap={4}>
        {missing.map(m => (
          <Alert key={m.where + m.name} tone="warning" role="status" className="ap-warn">
            {t('assetPackSpineUi.1a3f3a63', `骨骼里没有「${m.name}」（${m.where}），舞台上会改用待机`, { p0: m.name, p1: m.where })}
          </Alert>
        ))}
      </Stack>
    </TavernUiRoot>
  )
}

export function SpineDialogBodyUi(p: {
  hasSource: boolean
  stage: React.ReactNode
  fileName: string
  version?: string
  pickers: React.ReactNode
  runtimeLine?: React.ReactNode
  reading: boolean
  renamedCount: number
  infoLoading: boolean
  readError?: string
  runtimeMissing: boolean
  error?: string
  fields?: React.ReactNode
}) {
  return (
    <TavernUiRoot>
      <div className="ap-model-import">
        <div className="ap-model-stage" data-empty={!p.hasSource || undefined}>
          {p.stage}
        </div>
        <div className="ap-model-form">
          <Stack gap={8}>
            <div className="ap-model-file">
              <span className="ap-model-file-name">
                {p.fileName}
                {p.version ? <span className="ap-model-version">{` · Spine ${p.version}`}</span> : null}
              </span>
              {p.pickers}
            </div>
            {p.runtimeLine}
            {p.reading ? (
              <Inline gap={8} align="center" className="ap-loading" role="status">
                <Spinner size="sm" />
                <Text variant="caption" tone="secondary">{t('common.fcabadb2', '正在读取…')}</Text>
              </Inline>
            ) : null}
            {p.renamedCount > 0 ? (
              <Alert tone="info" role="status" className="ap-notice">
                {t('common.103b480c', `${p.renamedCount} 个图集页的扩展名与内容不符，已改名并同步图集`, { p0: p.renamedCount })}
              </Alert>
            ) : null}
            {p.infoLoading && !p.reading ? (
              <Inline gap={8} align="center" className="ap-loading" role="status">
                <Spinner size="sm" />
                <Text variant="caption" tone="secondary">{t('common.d8896054', '正在读取骨骼…')}</Text>
              </Inline>
            ) : null}
            {p.readError && !p.runtimeMissing ? (
              <Alert tone="error" role="alert" className="ap-alert">{p.readError}</Alert>
            ) : null}
            {p.error ? (
              <Alert tone="error" role="alert" className="ap-alert">{p.error}</Alert>
            ) : null}
            {p.fields}
          </Stack>
        </div>
      </div>
    </TavernUiRoot>
  )
}

export function SpineTalkToggleUi(p: { talking: boolean; onToggle: () => void }) {
  const label = p.talking
    ? t('assetPackSpineUi.d4ebec51', '停止说话动画')
    : t('assetPackSpineUi.34b763c2', '试播说话动画')
  return (
    <TavernUiRoot>
      <span className="ap-spine-talk">
        <Button
          size="sm"
          variant={p.talking ? 'soft' : 'ghost'}
          className="ap-icon-button ap-kit-button"
          aria-label={label}
          title={label}
          aria-pressed={p.talking}
          onClick={p.onToggle}
        >
          <Icon name="volume" size={14} />
        </Button>
      </span>
    </TavernUiRoot>
  )
}
