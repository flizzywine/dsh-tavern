import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  Icon,
  Inline,
  Input,
  List,
  ListItem,
  ListRow,
  NumberInput,
  PanelHeader,
  PanelPage,
  Section,
  Select,
  SettingRow,
  Stack,
  SubpageHeader,
  Text,
} from '@dsh-tavern/ui'
import { TavernUiRoot, useTavernBridge } from '../bridge.tsx'
import { DecisionModelsSection } from '../settings/DecisionModels.tsx'
import { ProviderRoutingSection } from '../settings/ProviderRoutingSection.tsx'
import { VertexRegionSection } from '../settings/VertexRegion.tsx'
import { post } from './transport'
import { errorText } from './model'

type ProviderDirectoryEntry = {
  provider: string
  displayName?: string
  settingsNs: string
  settingsPath: string[]
  defaultBaseURL?: string
  baseURLEnv?: string
  nativeAuth?: { env?: string[] }
  error?: string
}

type RegisteredProvider = { id: string; name?: string }

type SettingsNamespace = {
  ns: string
  value: any
  base?: any
  user?: any
  revision: number
}

type CredentialInfo = {
  configured: boolean
  source?: string
  writable: boolean
  masked?: string
}

type ProviderRow = {
  provider: string
  displayName: string
  settingsNs: string
  settingsPath: string[]
  active: boolean
  defaultBaseURL?: string
  apiKeyEnv?: string
  keyRef: string
  credential?: CredentialInfo
  baseURL: string
  api?: string
  revision?: number
  removable: boolean
}

function deriveKeyRef(provider: string): string {
  return `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
}

function getPath(obj: any, path: string[]): any {
  let cur = obj
  for (const key of path) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = cur[key]
  }
  return cur
}

function isVertexProvider(provider: string, baseURL: string): boolean {
  return (
    provider.toLowerCase().includes('vertex') ||
    /aiplatform\.googleapis\.com/i.test(baseURL)
  )
}

export function ModelProvidersPage() {
  const bridge = useTavernBridge()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [writable, setWritable] = useState(true)
  const [rows, setRows] = useState<ProviderRow[]>([])
  const [namespaces, setNamespaces] = useState<Map<string, SettingsNamespace>>(new Map())
  const [parallelism, setParallelism] = useState<Record<string, number>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [addingOpen, setAddingOpen] = useState(false)

  // Detail editor state
  const [keyDraft, setKeyDraft] = useState('')
  const [baseUrlDraft, setBaseUrlDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveNotice, setSaveNotice] = useState('')
  const [saveError, setSaveError] = useState('')

  // Add custom provider modal state
  const [newId, setNewId] = useState('')
  const [newBaseUrl, setNewBaseUrl] = useState('')
  const [newApi, setNewApi] = useState('openai-completions')
  const [newApiKey, setNewApiKey] = useState('')
  const [addError, setAddError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [registered, declared, settingsDesc, tavernRes] = await Promise.all([
        post('llm/listProviders', {}) as Promise<RegisteredProvider[]>,
        post('llm/listConfigurableProviders', {}) as Promise<ProviderDirectoryEntry[]>,
        post('settings/describe', {}) as Promise<{ writable: boolean; namespaces: SettingsNamespace[] }>,
        bridge
          .rpc<{ settings?: { providerParallelism?: Record<string, number> } }>('getTavernSettings', {})
          .catch(() => ({ settings: undefined })),
      ])

      setWritable(settingsDesc.writable !== false)
      setParallelism(tavernRes?.settings?.providerParallelism || {})

      const nsMap = new Map<string, SettingsNamespace>(
        (settingsDesc.namespaces || []).map((ns) => [ns.ns, ns]),
      )
      setNamespaces(nsMap)

      const activeSet = new Set((registered || []).map((p) => p.id))
      const declaredSet = new Set((declared || []).map((p) => p.provider))

      const merged: ProviderDirectoryEntry[] = [...(declared || [])]
      for (const reg of registered || []) {
        if (!declaredSet.has(reg.id)) {
          merged.push({
            provider: reg.id,
            displayName: reg.name || reg.id,
            settingsNs: '',
            settingsPath: [],
          })
        }
      }

      const refs = Array.from(
        new Set(
          merged
            .filter((entry) => entry.provider !== 'deepseek-account')
            .map((entry) => {
              const ns = nsMap.get(entry.settingsNs)
              const profile = ns ? getPath(ns.value, entry.settingsPath) : undefined
              return typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv
                ? profile.apiKeyEnv
                : deriveKeyRef(entry.provider)
            }),
        ),
      )

      let credMap: Record<string, CredentialInfo> = {}
      if (refs.length) {
        try {
          credMap = (await post('credentials/describe', { refs: refs.slice(0, 64) })) || {}
        } catch {
          // Credentials service may be absent in some profiles
        }
      }

      const built: ProviderRow[] = merged
        .filter((entry) => entry.provider !== 'deepseek-account' || activeSet.has('deepseek-account'))
        .map((entry) => {
          const ns = nsMap.get(entry.settingsNs)
          const profile = ns ? getPath(ns.value, entry.settingsPath) : undefined
          const apiKeyEnv =
            typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv ? profile.apiKeyEnv : undefined
          const keyRef = apiKeyEnv || deriveKeyRef(entry.provider)
          const baseURL = typeof profile?.baseURL === 'string' ? profile.baseURL : ''
          const removable =
            !!ns &&
            entry.settingsPath.length > 0 &&
            getPath(ns.user, entry.settingsPath) !== undefined &&
            getPath(ns.base, entry.settingsPath) === undefined
          return {
            provider: entry.provider,
            displayName: entry.displayName || entry.provider,
            settingsNs: entry.settingsNs,
            settingsPath: entry.settingsPath,
            active: activeSet.has(entry.provider),
            defaultBaseURL: entry.defaultBaseURL,
            apiKeyEnv,
            keyRef,
            credential: credMap[keyRef],
            baseURL,
            api: typeof profile?.api === 'string' ? profile.api : undefined,
            revision: ns?.revision,
            removable,
          }
        })
        .sort((a, b) => {
          const rank = (id: string) =>
            id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2
          return rank(a.provider) - rank(b.provider)
        })

      setRows(built)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [bridge])

  useEffect(() => {
    void load()
  }, [load])

  const selected = useMemo(
    () => rows.find((r) => r.provider === selectedId) || null,
    [rows, selectedId],
  )

  useEffect(() => {
    if (!selected) return
    setKeyDraft('')
    setBaseUrlDraft(selected.baseURL || '')
    setSaveNotice('')
    setSaveError('')
  }, [selected?.provider, selected?.baseURL])

  async function saveProvider() {
    if (!selected) return
    setSaving(true)
    setSaveError('')
    setSaveNotice('')
    try {
      const trimmedKey = keyDraft.trim()
      if (trimmedKey) {
        await post('credentials/set', { ref: selected.keyRef, value: trimmedKey })
        setKeyDraft('')
      }
      const nextUrl = baseUrlDraft.trim()
      if (selected.settingsNs && nextUrl !== (selected.baseURL || '')) {
        const path = [...selected.settingsPath, 'baseURL']
        const op = nextUrl ? { op: 'set', path, value: nextUrl } : { op: 'unset', path }
        await post('settings/mutate', {
          ns: selected.settingsNs,
          ops: [op],
          expectedRevision: selected.revision,
        })
      }
      setSaveNotice('已保存')
      bridge.notifySettingsChanged()
      await load()
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  async function clearProviderKey() {
    if (!selected) return
    const ok = await bridge.askConfirm(`确定清除「${selected.displayName}」已保存的 API Key？`, {
      title: '清除 API Key',
      confirmText: '清除',
      danger: true,
    })
    if (!ok) return
    setSaving(true)
    setSaveError('')
    try {
      await post('credentials/unset', { ref: selected.keyRef })
      setSaveNotice('已清除 API Key')
      bridge.notifySettingsChanged()
      await load()
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  async function saveParallelism(value: number) {
    if (!selected || saving || value === (parallelism[selected.provider] ?? 4)) return
    const provider = selected.provider
    setSaving(true)
    setSaveError('')
    setSaveNotice('')
    try {
      const { settings } = await bridge.rpc('updateTavernSettings', {
        patch: { providerParallelism: { provider, limit: value } },
      })
      setParallelism(settings.providerParallelism)
      bridge.notifySettingsChanged()
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  async function addCustomProvider() {
    const id = newId.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-')
    if (!id) {
      setAddError('请填写提供商标识（例如 openrouter、my-relay）')
      return
    }
    if (!newBaseUrl.trim()) {
      setAddError('请填写接口地址（Base URL）')
      return
    }
    setSaving(true)
    setAddError('')
    try {
      const piAi = namespaces.get('llm-pi-ai')
      const keyRef = deriveKeyRef(id)
      await post('settings/mutate', {
        ns: 'llm-pi-ai',
        ops: [
          {
            op: 'set',
            path: ['providers', id],
            value: {
              api: newApi,
              baseURL: newBaseUrl.trim(),
              apiKeyEnv: keyRef,
            },
          },
        ],
        expectedRevision: piAi?.revision,
      })
      if (newApiKey.trim()) {
        await post('credentials/set', { ref: keyRef, value: newApiKey.trim() })
      }
      setAddingOpen(false)
      setNewId('')
      setNewBaseUrl('')
      setNewApiKey('')
      bridge.notifySettingsChanged()
      await load()
      setSelectedId(id)
    } catch (err) {
      setAddError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  async function removeCustomProvider() {
    if (!selected || !selected.removable || !selected.settingsNs) return
    const ok = await bridge.askConfirm(`移除自定义提供商「${selected.displayName}」？`, {
      title: '移除提供商',
      confirmText: '移除',
      danger: true,
    })
    if (!ok) return
    setSaving(true)
    setSaveError('')
    try {
      await post('settings/mutate', {
        ns: selected.settingsNs,
        ops: [{ op: 'unset', path: selected.settingsPath }],
        expectedRevision: selected.revision,
      })
      setSelectedId(null)
      bridge.notifySettingsChanged()
      await load()
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  if (selected) {
    const vertex = isVertexProvider(selected.provider, baseUrlDraft || selected.defaultBaseURL || '')
    const canEdit = writable && selected.provider !== 'deepseek-account'
    return (
      <TavernUiRoot>
        <PanelPage>
          <SubpageHeader
            title={selected.displayName}
            onBack={() => setSelectedId(null)}
            backLabel="返回模型列表"
            actions={
              selected.removable ? (
                <Button size="sm" variant="ghost" danger disabled={saving} onClick={removeCustomProvider}>
                  移除
                </Button>
              ) : undefined
            }
          />
          <Section title="连接与凭据" variant="settings">
            {selected.provider !== 'deepseek-account' && (
              <SettingRow
                title="API Key"
                layout="vertical"
                description={
                  selected.credential?.configured
                    ? `已配置（${selected.credential.masked || selected.keyRef}）`
                    : `未配置（环境变量：${selected.keyRef}）`
                }
              >
                <Input
                  aria-label="API Key"
                  type="password"
                  value={keyDraft}
                  disabled={!canEdit || saving}
                  placeholder={selected.credential?.configured ? '留空不更改，输入新密钥覆盖' : '粘贴 API Key'}
                  onChange={(e) => setKeyDraft(e.target.value)}
                />
              </SettingRow>
            )}
            {selected.settingsNs && (
              <SettingRow title="接口地址 (Base URL)" layout="vertical">
                <Input
                  aria-label="接口地址"
                  value={baseUrlDraft}
                  disabled={!canEdit || saving}
                  placeholder={selected.defaultBaseURL || '留空使用默认官方端点'}
                  onChange={(e) => setBaseUrlDraft(e.target.value)}
                />
              </SettingRow>
            )}
            {vertex && (
              <VertexRegionSection
                baseURL={baseUrlDraft}
                fallbackBaseURL={selected.defaultBaseURL}
                keyRef={selected.keyRef}
                keyDraft={keyDraft}
                disabled={!canEdit || saving}
                onChangeBaseURL={setBaseUrlDraft}
              />
            )}
            <SettingRow title="最大并发数" help="限制该提供商同时发出的后台请求数量（1–16）。">
              <NumberInput
                aria-label="最大并发数"
                value={parallelism[selected.provider] ?? 4}
                min={1}
                max={16}
                step={1}
                disabled={saving}
                onValueCommitted={(v) => {
                  if (typeof v === 'number' && Number.isFinite(v)) void saveParallelism(Math.round(v))
                }}
              />
            </SettingRow>
            {canEdit && (
              <Stack gap={8}>
                <Inline gap={8} justify="end">
                  {selected.credential?.configured && selected.credential.writable && (
                    <Button size="sm" variant="ghost" danger disabled={saving} onClick={clearProviderKey}>
                      清除密钥
                    </Button>
                  )}
                  <Button size="sm" variant="primary" disabled={saving} onClick={saveProvider}>
                    保存配置
                  </Button>
                </Inline>
                {saveNotice && !saveError && (
                  <Text role="status" variant="caption" tone="secondary">
                    {saveNotice}
                  </Text>
                )}
              </Stack>
            )}
            {saveError && <Alert tone="error" role="alert">{saveError}</Alert>}
          </Section>
          <ProviderRoutingSection
            provider={selected.provider}
            defaultBaseURL={selected.defaultBaseURL}
            baseURLOverride={baseUrlDraft}
          />
        </PanelPage>
      </TavernUiRoot>
    )
  }

  return (
    <TavernUiRoot>
      <PanelPage>
        <PanelHeader
          title="模型与 API Key"
          help="配置各模型服务商的 API Key、接口地址、Vertex 地区与上游路由，与桌面端 DSH 设置实时同步。"
        >
          {writable ? (
            <Button size="sm" variant="secondary" onClick={() => setAddingOpen(true)}>
              添加提供商
            </Button>
          ) : null}
        </PanelHeader>
        {error && (
          <Alert
            tone="error"
            role="alert"
            action={
              <Button size="sm" onClick={() => void load()}>
                重试
              </Button>
            }
          >
            {error}
          </Alert>
        )}
        <Section title="模型提供商" variant="settings">
          {loading && !rows.length ? (
            <Text variant="caption" tone="secondary">
              正在读取模型提供商…
            </Text>
          ) : !rows.length ? (
            <EmptyState title="暂无可配置的模型提供商" />
          ) : (
            <List>
              {rows.map((row) => (
                <ListRow key={row.provider}>
                  <ListItem
                    title={row.displayName}
                    description={row.baseURL || row.defaultBaseURL || row.provider}
                    onClick={() => setSelectedId(row.provider)}
                  >
                    <Inline gap={4} wrap={false}>
                      {row.credential?.configured || row.active ? (
                        <Badge tone="success">已就绪</Badge>
                      ) : (
                        <Badge>未配置</Badge>
                      )}
                      <Icon name="right" size={14} />
                    </Inline>
                  </ListItem>
                </ListRow>
              ))}
            </List>
          )}
        </Section>
        <DecisionModelsSection />
        <Dialog
          open={addingOpen}
          title="添加自定义提供商"
          closeLabel="关闭"
          onClose={() => setAddingOpen(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddingOpen(false)}>
                取消
              </Button>
              <Button variant="primary" disabled={saving} onClick={addCustomProvider}>
                添加
              </Button>
            </>
          }
        >
          <Stack gap={12}>
            <SettingRow title="提供商标识" layout="vertical">
              <Input
                aria-label="提供商标识"
                value={newId}
                placeholder="例如 openrouter、nanogpt、my-relay"
                onChange={(e) => setNewId(e.target.value)}
              />
            </SettingRow>
            <SettingRow title="接口协议">
              <Select
                aria-label="接口协议"
                value={newApi}
                options={[
                  { value: 'openai-completions', label: 'OpenAI Chat Completions' },
                  { value: 'openai-responses', label: 'OpenAI Responses' },
                  { value: 'anthropic-messages', label: 'Anthropic Messages' },
                  { value: 'google-generative-ai', label: 'Google Gemini' },
                ]}
                onValueChange={setNewApi}
              />
            </SettingRow>
            <SettingRow title="接口地址 (Base URL)" layout="vertical">
              <Input
                aria-label="接口地址"
                value={newBaseUrl}
                placeholder="https://api.example.com/v1"
                onChange={(e) => setNewBaseUrl(e.target.value)}
              />
            </SettingRow>
            <SettingRow title="API Key（可选）" layout="vertical">
              <Input
                aria-label="API Key"
                type="password"
                value={newApiKey}
                placeholder="可稍后再填"
                onChange={(e) => setNewApiKey(e.target.value)}
              />
            </SettingRow>
            {addError && (
              <Alert tone="error" role="alert">
                {addError}
              </Alert>
            )}
          </Stack>
        </Dialog>
      </PanelPage>
    </TavernUiRoot>
  )
}
