import React, { useEffect, useState } from 'react'
import { Alert, NumberInput, Section, Select, SettingRow, Text } from '@dsh-tavern/ui'
import { TavernUiRoot, useTavernBridge } from '../bridge.tsx'

type CompactionPolicy = {
  mode: 'manual' | 'rounds' | 'percent'
  rounds: number
  percent: number
  retainRounds: number
}

const DEFAULT_POLICY: CompactionPolicy = {
  mode: 'manual',
  rounds: 20,
  percent: 80,
  retainRounds: 10,
}

export function ContextCompactionSection() {
  const bridge = useTavernBridge()
  const [policy, setPolicy] = useState<CompactionPolicy | null>(null)
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    bridge
      .rpc<{ settings?: { contextCompaction?: Partial<CompactionPolicy> } }>('getTavernSettings', {})
      .then(
        (result) => {
          if (!active) return
          const raw = result?.settings?.contextCompaction
          setPolicy({ ...DEFAULT_POLICY, ...(raw || {}) })
        },
        (error) => {
          if (active) setLoadError(error instanceof Error ? error.message : String(error))
        },
      )
    return () => {
      active = false
    }
  }, [bridge])

  async function save<K extends keyof CompactionPolicy>(key: K, value: CompactionPolicy[K]) {
    if (!policy || busy || policy[key] === value) return
    const previous = policy
    const next: CompactionPolicy = { ...policy, [key]: value }
    setBusy(true)
    setNotice(null)
    setPolicy(next)
    try {
      const result = await bridge.rpc<{ settings?: { contextCompaction?: CompactionPolicy } }>(
        'updateTavernSettings',
        {
          patch: {
            contextCompaction: {
              mode: next.mode,
              rounds: Number(next.rounds),
              percent: Number(next.percent),
              retainRounds: Number(next.retainRounds ?? 10),
            },
          },
        },
      )
      if (result?.settings?.contextCompaction) setPolicy(result.settings.contextCompaction)
    } catch (error) {
      setPolicy(previous)
      setNotice({
        key,
        text: '保存失败：' + (error instanceof Error ? error.message : String(error)),
      })
    } finally {
      setBusy(false)
    }
  }

  const isRounds = policy?.mode === 'rounds'

  return (
    <TavernUiRoot>
      <Section
        title="上下文压缩"
        help="把较早的剧情压成摘要，前后台都适用；手动模式下只有你主动压缩才执行，按轮数或占用比例才自动触发，请求超限时仍会尝试恢复，原始剧情记录不删。改动即时保存，在下一个安全边界生效。"
        variant="settings"
      >
        {loadError && (
          <Alert tone="error" role="alert">
            读取失败：{loadError}
          </Alert>
        )}
        {policy && (
          <>
            <SettingRow
              title="压缩模式"
              help="手动（默认，不按容量自动压缩）、每 N 轮或上下文达到一定比例时自动压缩。"
              description={notice?.key === 'mode' ? notice.text : undefined}
            >
              <Select
                aria-label="压缩模式"
                value={policy.mode}
                disabled={busy}
                options={[
                  { value: 'manual', label: '手动压缩（默认）' },
                  { value: 'rounds', label: '每 N 轮自动压缩' },
                  { value: 'percent', label: '上下文达到 X% 自动压缩' },
                ]}
                onValueChange={(value) => void save('mode', value as CompactionPolicy['mode'])}
              />
            </SettingRow>
            {policy.mode !== 'manual' && (
              <SettingRow
                title={isRounds ? '剧情轮数' : '上下文占用'}
                help={
                  isRounds
                    ? '1–1000 轮；重写同一轮、工具调用和生图不计轮数。'
                    : '10–95%，按估算；模型窗口未知时会提示，可改用轮数模式。'
                }
                description={notice?.key === policy.mode ? notice.text : undefined}
              >
                <NumberInput
                  aria-label={isRounds ? '剧情轮数' : '上下文占用百分比'}
                  value={isRounds ? policy.rounds : policy.percent}
                  min={isRounds ? 1 : 10}
                  max={isRounds ? 1000 : 95}
                  step={1}
                  disabled={busy}
                  onValueCommitted={(val) => {
                    if (typeof val === 'number' && Number.isFinite(val)) {
                      void save(isRounds ? 'rounds' : 'percent', Math.round(val))
                    }
                  }}
                />
              </SettingRow>
            )}
            <SettingRow
              title="保留最近原文"
              help="压缩后保留最近几轮原文（0–100，默认 10，0 表示全部压缩）；原文太长时按模型窗口少留，超限保护不保留。"
              description={notice?.key === 'retainRounds' ? notice.text : undefined}
            >
              <NumberInput
                aria-label="压缩后保留最近几轮原文"
                value={policy.retainRounds ?? 10}
                min={0}
                max={100}
                step={1}
                disabled={busy}
                onValueCommitted={(val) => {
                  if (typeof val === 'number' && Number.isFinite(val)) {
                    void save('retainRounds', Math.round(val))
                  }
                }}
              />
            </SettingRow>
          </>
        )}
        {!policy && !loadError && (
          <Text variant="caption" tone="secondary">
            正在读取压缩策略…
          </Text>
        )}
      </Section>
    </TavernUiRoot>
  )
}
