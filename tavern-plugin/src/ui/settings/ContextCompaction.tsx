import React, { useEffect, useState } from 'react'
import { Alert, NumberInput, Section, Select, SettingRow, Text } from '@dsh-tavern/ui'
import { TavernUiRoot, useTavernBridge } from '../bridge.tsx'

const t = (key: string, fallback: string): string => (globalThis as any).__dshTavernT?.(key) ?? fallback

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

function PolicyNumber({
  label,
  value,
  min,
  max,
  busy,
  save,
}: {
  label: string
  value: number
  min: number
  max: number
  busy: boolean
  save: (value: number) => void
}) {
  const cancelling = React.useRef(false)
  const [invalid, setInvalid] = useState(false)
  function validate(raw: string) {
    const n = Number(raw)
    setInvalid(!raw.trim() || !Number.isInteger(n) || n < min || n > max)
  }
  return (
    <div>
      <NumberInput
        aria-label={label}
        integer
        validationMode="strict"
        allowEmpty={false}
        disabled={busy}
        value={value}
        min={min}
        max={max}
        onFocus={() => {
          cancelling.current = false
        }}
        onBlur={(event) => {
          if (!cancelling.current) validate(event.currentTarget.value)
        }}
        onInput={() => setInvalid(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            cancelling.current = true
            setInvalid(false)
          }
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) validate(event.currentTarget.value)
        }}
        onValueCommitted={(n) => {
          if (n !== null) {
            setInvalid(false)
            save(n)
          }
        }}
      />
      {invalid && (
        <Text role="alert" tone="error">
          请输入 {min}–{max} 之间的整数
        </Text>
      )}
    </div>
  )
}

export function ContextCompactionSection({ initial }: { initial?: Partial<CompactionPolicy> } = {}) {
  const bridge = useTavernBridge()
  const [policy, setPolicy] = useState<CompactionPolicy | null>(() =>
    initial ? { ...DEFAULT_POLICY, ...initial } : null,
  )
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (initial) return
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
  }, [bridge, initial])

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
      <div role="group" aria-label={t('common.c8798fb1', '上下文压缩')}>
        <Section
          title={t('common.c8798fb1', '上下文压缩')}
          help={t(
            'settings.5a6e3663',
            '把较早的剧情压成摘要，前后台都适用；手动模式下只有你主动压缩才执行，按轮数或占用比例才自动触发，请求超限时仍会尝试恢复，原始剧情记录不删。改动即时保存，在下一个安全边界生效。',
          )}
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
                title={t('settings.97e9cd85', '压缩模式')}
                help={t(
                  'settings.da977950',
                  '手动（默认，不按容量自动压缩）、每 N 轮或上下文达到一定比例时自动压缩。',
                )}
                description={notice?.key === 'mode' ? notice.text : undefined}
              >
                <Select
                  aria-label={t('settings.97e9cd85', '压缩模式')}
                  value={policy.mode}
                  disabled={busy}
                  options={[
                    { value: 'manual', label: t('settings.6a796686', '手动压缩（默认，不自动触发）') },
                    { value: 'rounds', label: t('settings.e732d730', '每 N 轮自动压缩') },
                    { value: 'percent', label: t('settings.472db603', '上下文达到 X% 自动压缩') },
                  ]}
                  onValueChange={(value) => void save('mode', value as CompactionPolicy['mode'])}
                />
              </SettingRow>
              {policy.mode !== 'manual' && (
                <SettingRow
                  title={isRounds ? t('settings.50b90a6f', '剧情轮数') : t('settings.dafb5b06', '上下文占用')}
                  help={
                    isRounds
                      ? t('settings.616342c9', '1–1000 轮；重写同一轮、工具调用和生图不计轮数。')
                      : t('settings.6b2a80c1', '10–95%，按估算；模型窗口未知时会提示，可改用轮数模式。')
                  }
                  description={notice?.key === policy.mode ? notice.text : undefined}
                >
                  <PolicyNumber
                    key={policy.mode}
                    label={
                      isRounds
                        ? t('settings.50b90a6f', '剧情轮数')
                        : t('settings.d4d2ec54', '上下文占用百分比')
                    }
                    value={isRounds ? policy.rounds : policy.percent}
                    min={isRounds ? 1 : 10}
                    max={isRounds ? 1000 : 95}
                    busy={busy}
                    save={(value) => void save(isRounds ? 'rounds' : 'percent', value)}
                  />
                </SettingRow>
              )}
              <SettingRow
                title={t('settings.43f1ef01', '保留最近原文')}
                help={t(
                  'settings.6c08ccd6',
                  '压缩后保留最近几轮原文（0–100，默认 10，0 表示全部压缩）；原文太长时按模型窗口少留，超限保护不保留。',
                )}
                description={notice?.key === 'retainRounds' ? notice.text : undefined}
              >
                <PolicyNumber
                  label={t('settings.e555eeeb', '压缩后保留最近几轮原文')}
                  value={policy.retainRounds ?? 10}
                  min={0}
                  max={100}
                  busy={busy}
                  save={(value) => void save('retainRounds', value)}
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
      </div>
    </TavernUiRoot>
  )
}
