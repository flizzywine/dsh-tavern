import React, { useEffect, useState } from 'react'
import { Alert, Button, Inline, Input, Section, Select, SettingRow, Stack, Text } from '@dsh-tavern/ui'
import { TavernUiRoot, useTavernBridge } from '../bridge.tsx'

type DecisionProviderMeta = {
  protocol: 'gemini' | 'jev' | 'openai'
  model: string
  baseUrl?: string
  capabilities: { noul?: boolean; choice?: boolean; score?: boolean }
}

type DecisionConnection = {
  provider: string
  model: string
  baseUrl?: string
  keyName?: string
  endpointUrl?: string
  credential: { configured: boolean; source?: string }
}

type DecisionSettingsView = {
  connections: DecisionConnection[]
  providers: Record<string, DecisionProviderMeta>
  selections: Record<string, { provider: string; model: string } | null | undefined>
  config: { provider: string; model: string }
}

function decisionProviderName(providers: Record<string, DecisionProviderMeta>, id: string): string {
  const protocol = providers[id]?.protocol
  const base =
    protocol === 'gemini' ? 'Google Gemini' : protocol === 'jev' ? 'Typesafe JEV' : 'OpenAI'
  return base + (id.endsWith('-compatible') ? ' 兼容接口' : '')
}

export function DecisionModelsSection() {
  const bridge = useTavernBridge()
  const [view, setView] = useState<DecisionSettingsView | null>(null)
  const [draft, setDraft] = useState<{ provider: string; model: string; baseUrl: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const [secret, setSecret] = useState('')

  const read = () => bridge.rpc<DecisionSettingsView>('getNarrativeDamperSettings', { catalog: true })

  useEffect(() => {
    let active = true
    read().then(
      (result) => {
        if (active) setView(result)
      },
      (error) => {
        if (active) setFailure(error instanceof Error ? error.message : String(error))
      },
    )
    return () => {
      active = false
    }
  }, [])

  if (!view) {
    return (
      <TavernUiRoot>
        <Section title="决策模型" variant="settings">
          {failure ? (
            <Alert tone="error" role="alert">
              {failure}
            </Alert>
          ) : (
            <Text role="status" tone="secondary">
              正在读取决策模型…
            </Text>
          )}
        </Section>
      </TavernUiRoot>
    )
  }

  const { connections, providers, config } = view
  const provider = draft?.provider || config.provider
  const saved = connections.find((row) => row.provider === provider)
  const preset = providers[provider]
  const route = draft || {
    provider,
    model: saved?.model || preset?.model || '',
    baseUrl: saved?.baseUrl || '',
  }

  const edit = (id: string, data?: { model: string; baseUrl: string }) => {
    const row = data || connections.find((item) => item.provider === id) || providers[id]
    setDraft({ provider: id, model: row?.model || '', baseUrl: row?.baseUrl || '' })
    setFailure('')
    setNotice('')
  }

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setFailure('')
    setNotice('')
    try {
      setNotice(await action())
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function refresh() {
    setView(await read())
    bridge.notifySettingsChanged()
    return '已保存'
  }

  const save = () =>
    run(async () => {
      const value = secret.trim()
      if (!route.model.trim()) throw new Error('请填写决策模型名称')
      if (provider.endsWith('-compatible') && !route.baseUrl.trim()) {
        throw new Error('请填写自定义接口地址')
      }
      const decisionConnection = {
        provider,
        model: route.model.trim(),
        baseUrl: route.baseUrl.trim(),
      }
      await bridge.rpc('updateTavernSettings', { patch: { decisionConnection } })
      if (value) {
        await bridge.rpc('setNarrativeDamperKey', { provider, value })
        setSecret('')
      }
      setDraft(decisionConnection)
      return refresh()
    })

  const test = () =>
    run(async () => {
      if (!saved) throw new Error('请先保存连接')
      const result = await bridge.rpc<{ ok: boolean; latencyMs?: number; error?: { message?: string } }>(
        'testNarrativeDamperConnection',
        {
          config: {
            provider,
            model: saved.model,
            keyName: saved.keyName,
            baseUrl: saved.baseUrl,
          },
        },
      )
      if (!result.ok) throw new Error(result.error?.message || '连接失败')
      return '连接正常 · ' + result.latencyMs + ' 毫秒'
    })

  const clearKey = () =>
    run(async () => {
      const confirmed = await bridge.askConfirm('使用这条连接的决策用途都会受影响。', {
        title: '清除 API Key？',
        confirmText: '清除',
        danger: true,
      })
      if (!confirmed) return ''
      await bridge.rpc('setNarrativeDamperKey', { provider, value: null })
      return refresh()
    })

  const defaultOptions = connections
    .filter((row) => row.endpointUrl)
    .map((row) => ({
      value: row.provider,
      label: connections.some((other) => other.provider !== row.provider && other.model === row.model)
        ? `${row.model} · ${decisionProviderName(providers, row.provider)}`
        : row.model,
    }))

  const providerOptions = Object.keys(providers).map((id) => ({
    value: id,
    label: decisionProviderName(providers, id),
  }))

  const capabilities = preset
    ? [
        preset.capabilities.noul && '概率判断',
        preset.capabilities.choice && '选项判断',
        preset.capabilities.score && '评分',
      ]
        .filter(Boolean)
        .join('、')
    : ''

  const dirty =
    !!secret || !saved || route.model !== saved.model || (route.baseUrl || '') !== (saved.baseUrl || '')

  return (
    <TavernUiRoot>
      <Section
        title="决策模型"
        help="用于剧情罗盘、叙事阻尼器等轻量化判定任务的独立连接配置，与主对话模型互不干扰。"
        variant="settings"
      >
        <SettingRow title="默认决策模型">
          <Select
            aria-label="默认决策模型"
            value={config.provider}
            disabled={busy || !defaultOptions.length}
            options={defaultOptions}
            onValueChange={(value) => {
              const row = connections.find((item) => item.provider === value)
              void run(async () => {
                await bridge.rpc('updateTavernSettings', {
                  patch: {
                    modModelSelection: {
                      modId: 'dsh.core',
                      slotId: 'decision',
                      selection: row ? { provider: value, model: row.model } : null,
                    },
                  },
                })
                return refresh()
              })
            }}
          />
        </SettingRow>
        <SettingRow title="服务提供方">
          <Select
            aria-label="服务提供方"
            value={provider}
            disabled={busy}
            options={providerOptions}
            onValueChange={(id) => {
              setSecret('')
              edit(id)
            }}
          />
        </SettingRow>
        <SettingRow title="模型名称" layout="vertical">
          <Input
            aria-label="模型名称"
            value={route.model}
            placeholder={preset?.model || ''}
            disabled={busy}
            onChange={(e) => edit(provider, { model: e.target.value, baseUrl: route.baseUrl })}
          />
        </SettingRow>
        {capabilities && (
          <SettingRow title="模型能力">
            <Text variant="caption" tone="secondary">
              {capabilities}
            </Text>
          </SettingRow>
        )}
        {provider.endsWith('-compatible') && (
          <SettingRow title="接口地址" layout="vertical">
            <Input
              aria-label="接口地址"
              value={route.baseUrl}
              placeholder="https://example.com"
              disabled={busy}
              onChange={(e) => edit(provider, { model: route.model, baseUrl: e.target.value })}
            />
          </SettingRow>
        )}
        <SettingRow title="API Key" layout="vertical">
          <Input
            aria-label="决策模型 API Key"
            type="password"
            value={secret}
            maxLength={4096}
            disabled={busy}
            placeholder={saved?.credential.configured ? '已配置 · 留空不更改' : '密钥或环境变量名'}
            onChange={(e) => setSecret(e.target.value)}
          />
        </SettingRow>
        {provider.endsWith('-compatible') && saved?.endpointUrl && (
          <Text variant="caption" tone="secondary">
            POST {saved.endpointUrl}
          </Text>
        )}
        <Stack gap={8}>
          <Inline gap={8} justify="end">
            {saved?.credential.source === 'stored' && (
              <Button size="sm" variant="ghost" danger disabled={busy} onClick={clearKey}>
                清除密钥
              </Button>
            )}
            <Button size="sm" variant="secondary" disabled={busy || dirty} onClick={test}>
              测试连接
            </Button>
            <Button size="sm" variant="primary" disabled={busy} onClick={save}>
              保存连接
            </Button>
          </Inline>
          {failure && (
            <Alert tone="error" role="alert">
              {failure}
            </Alert>
          )}
          {!failure && (busy || notice) && (
            <Text role="status" variant="caption" tone="secondary">
              {busy ? '处理中…' : notice}
            </Text>
          )}
        </Stack>
      </Section>
    </TavernUiRoot>
  )
}
