import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Badge, Button, Card, Icon, Inline, Section, Stack, Text } from '@dsh-tavern/ui'
import { TavernUiRoot, useTavernBridge } from '../bridge.tsx'
import { resolveMediaUrl } from './platform.ts'
import { errorText, type MobileAdapter } from './model'

type StageStatus = {
  enabled?: boolean
  ready?: boolean
  reason?: string
  message?: string
}

type StageDirection = {
  background?: { url?: string; label?: string }
  figures?: Array<{ id?: string; name?: string; url?: string; mood?: string }>
  speaker?: string
  line?: string
  bgm?: { url?: string; label?: string }
}

/**
 * Replaces the legacy static placeholder in Mobile Shell workbenches.
 * Checks actual `dsh-tavern-stage` runtime status and attempts on-demand
 * stage client loading via `/api/dsh-tavern/client-assets/stage-client.mjs`.
 */
export function MobileStageClientWait({
  sessionId,
  label = '正在检查舞台运行环境…',
}: {
  sessionId?: string
  label?: string
}) {
  const bridge = useTavernBridge()
  const [status, setStatus] = useState<StageStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [moduleLoaded, setModuleLoaded] = useState(false)

  const probe = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await bridge.rpc<StageStatus>('prepareStageWorkbench', {}, sessionId || undefined)
      setStatus(res || { enabled: false })
      if (res?.enabled !== false) {
        try {
          const url = '/api/dsh-tavern/client-assets/stage-client.mjs'
          await (Function('u', 'return import(u)') as (u: string) => Promise<unknown>)(url)
          setModuleLoaded(true)
        } catch {
          // Stage bundle may be absent in lightweight profiles; fall back gracefully
          setModuleLoaded(false)
        }
      }
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [bridge, sessionId])

  useEffect(() => {
    void probe()
  }, [probe])

  return (
    <TavernUiRoot>
      <Section title="舞台与素材包" variant="settings">
        {loading ? (
          <Text role="status" variant="caption" tone="secondary">
            {label}
          </Text>
        ) : error ? (
          <Alert
            tone="error"
            role="alert"
            action={
              <Button size="sm" onClick={() => void probe()}>
                重试
              </Button>
            }
          >
            舞台加载失败：{error}
          </Alert>
        ) : status?.enabled === false ? (
          <Alert tone="warning">
            舞台插件（dsh-tavern-stage）未启用。请在「插件管理」中启用后重试。
          </Alert>
        ) : (
          <Stack gap={8}>
            <Inline gap={8} justify="between">
              <Text variant="bodyStrong">舞台运行库</Text>
              <Badge tone={moduleLoaded ? 'success' : 'neutral'}>
                {moduleLoaded ? '已连接 dsh-tavern-stage' : '轻量舞台模式'}
              </Badge>
            </Inline>
            <Text variant="caption" tone="secondary">
              {moduleLoaded
                ? '已载入舞台前端模块，进入绑定素材包的会话后可在对话页顶部一键切换舞台演出视图。'
                : '当前环境未提供完整舞台客户端，对话页仍可使用轻量舞台预览呈现背景、立绘与对白。'}
            </Text>
          </Stack>
        )}
      </Section>
    </TavernUiRoot>
  )
}

/**
 * Mobile Stage Surface for visual novel / asset-pack sessions.
 * Subscribes to `getStageDirection` + `getAssetPackPresentation` RPCs so
 * stage cards play natively inside Mobile Shell without leaving the shell.
 */
export function MobileStageSurface({
  api,
  sessionId,
  latestLine,
  onClose,
}: {
  api: MobileAdapter
  sessionId: string
  latestLine?: string
  onClose: () => void
}) {
  const [direction, setDirection] = useState<StageDirection | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [dirRes, presRes] = await Promise.all([
        api.rpc('getStageDirection', { sessionId }, sessionId).catch(() => null),
        api.rpc('getAssetPackPresentation', { sessionId }, sessionId).catch(() => null),
      ])
      const dir = dirRes?.direction || dirRes || {}
      const pres = presRes?.presentation || presRes || {}
      setDirection({
        background: dir.background || pres.background,
        figures: Array.isArray(dir.figures) ? dir.figures : Array.isArray(pres.figures) ? pres.figures : [],
        speaker: dir.speaker || '',
        line: dir.line || latestLine || '',
        bgm: dir.bgm || pres.bgm,
      })
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [api, sessionId, latestLine])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <Card data-mobile-stage-surface="true">
      <Stack gap={8}>
        <Inline justify="between" gap={8}>
          <Inline gap={4}>
            <Icon name="sparkles" size={14} />
            <Text variant="bodyStrong">舞台演出</Text>
          </Inline>
          <Inline gap={4} wrap={false}>
            <Button size="sm" variant="ghost" onClick={() => void load()}>
              刷新
            </Button>
            <Button size="sm" variant="secondary" onClick={onClose}>
              返回文本
            </Button>
          </Inline>
        </Inline>
        {error && (
          <Alert tone="error" role="alert">
            {error}
          </Alert>
        )}
        {loading && !direction && (
          <Text variant="caption" tone="secondary">
            正在读取舞台演出状态…
          </Text>
        )}
        {direction && (
          <Stack gap={8}>
            {direction.background?.url && (
              <img
                src={resolveMediaUrl(direction.background.url)}
                alt={direction.background.label || '舞台背景'}
                style={{ width: '100%', borderRadius: 8, objectFit: 'cover', maxHeight: 220 }}
              />
            )}
            {direction.figures && direction.figures.length > 0 && (
              <Inline gap={8} wrap>
                {direction.figures.map((fig, idx) => (
                  <Stack key={fig.id || idx} gap={4}>
                    {fig.url && (
                      <img
                        src={resolveMediaUrl(fig.url)}
                        alt={fig.name || '角色立绘'}
                        style={{ height: 140, borderRadius: 6, objectFit: 'contain' }}
                      />
                    )}
                    {fig.name && (
                      <Text variant="caption" tone="secondary">
                        {fig.name}
                        {fig.mood ? ` · ${fig.mood}` : ''}
                      </Text>
                    )}
                  </Stack>
                ))}
              </Inline>
            )}
            {direction.bgm?.url && <audio controls src={resolveMediaUrl(direction.bgm.url)} />}
            {(direction.speaker || direction.line) && (
              <Stack gap={4}>
                {direction.speaker && <Text variant="bodyStrong">{direction.speaker}</Text>}
                {direction.line && <Text>{direction.line}</Text>}
              </Stack>
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  )
}
