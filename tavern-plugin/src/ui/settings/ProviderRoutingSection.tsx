import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTavernBridge } from '../bridge.tsx'
import { ProviderRoutingUi } from './ProviderRouting.tsx'

type Rule = { only: string[]; allowFallbacks: boolean }
type Upstream = {
  provider: string
  displayName: string
  quantization?: string
  supportsPromptCaching: boolean
  available: boolean
  pricing?: {
    cacheReadInputPer1kTokens?: number
    inputPer1kTokens?: number
    outputPer1kTokens?: number
  }
  cacheReadRate: number | null
  uptimePct: number | null
  tps: number | null
  ttftMs: number | null
}

function isNanoGptUrl(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed) return false
  try {
    const host = new URL(trimmed).hostname.toLowerCase()
    return host === 'nano-gpt.com' || host.endsWith('.nano-gpt.com')
  } catch {
    return /(?:^|\/|\.)nano-gpt\.com(?:[/:]|$)/i.test(trimmed)
  }
}

function formatPricePerMillion(per1k?: number): string {
  if (typeof per1k !== 'number' || !Number.isFinite(per1k)) return ''
  const perM = per1k * 1000
  if (perM === 0) return '$0/M'
  if (perM < 0.01) return '$' + perM.toFixed(4) + '/M'
  if (perM < 0.1) return '$' + perM.toFixed(3) + '/M'
  return '$' + perM.toFixed(2) + '/M'
}

function parseManualIds(text: string): string[] {
  return String(text || '')
    .split(/[\s,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function mergeUnique(list: string[], incoming: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list.concat(incoming)) {
    const id = String(item || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function ProviderRoutingSection({
  provider,
  defaultBaseURL,
  baseURLOverride,
}: {
  provider: string
  defaultBaseURL?: string
  baseURLOverride?: string
}) {
  const bridge = useTavernBridge()
  const [expanded, setExpanded] = useState(false)
  const [routingMap, setRoutingMap] = useState<Record<string, Rule>>({})
  const [models, setModels] = useState<Array<{ id: string; name?: string }>>([])
  const [baseUrl, setBaseUrl] = useState(String(baseURLOverride || defaultBaseURL || ''))
  const [selectedModel, setSelectedModel] = useState('')
  const [customModel, setCustomModel] = useState('')
  const [manualInput, setManualInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [error, setError] = useState('')
  const [nanoLoading, setNanoLoading] = useState(false)
  const [nanoError, setNanoError] = useState('')
  const [nanoResult, setNanoResult] = useState<{ providers?: Upstream[] } | null>(null)
  const [nanoCacheOnly, setNanoCacheOnly] = useState(false)
  const [nanoFilter, setNanoFilter] = useState('')

  const tr = useCallback(
    (key: string, fallback: string, params?: Record<string, unknown>) =>
      (bridge.t(key, params, fallback) || fallback).replace(/\{(\w+)\}/g, (token, name) =>
        params?.[name] === undefined ? token : String(params[name]),
      ),
    [bridge],
  )

  const applyPayload = useCallback(
    (result: any) => {
      const settings = result?.settings || {}
      const byProvider: Record<string, Rule> = settings.modelProviderRouting?.[provider] || {}
      setRoutingMap(byProvider)
      // Writes return settings only. Keep the catalog and provider URL from the last read.
      if (!Array.isArray(result?.modelCatalog)) return
      const catalog = result.modelCatalog
      const group = catalog.find((item: any) => item?.provider === provider)
      const catalogModels = Array.isArray(group?.models) ? group.models : []
      setModels(catalogModels)
      const configuredUrl = result?.providerBaseUrls?.[provider]
        ? String(result.providerBaseUrls[provider])
        : ''
      setBaseUrl(configuredUrl || String(baseURLOverride || defaultBaseURL || ''))
      setSelectedModel((current) => {
        if (current) return current
        const firstConfigured = Object.keys(byProvider)[0]
        if (firstConfigured) return firstConfigured
        return catalogModels[0]?.id || '__custom__'
      })
    },
    [provider, defaultBaseURL, baseURLOverride],
  )

  useEffect(() => {
    let active = true
    const load = () => {
      bridge.rpc('getTavernSettings', {}).then(
        (result) => {
          if (active) applyPayload(result)
        },
        (err) => {
          if (active) setError(err instanceof Error ? err.message : String(err))
        },
      )
    }
    load()
    window.addEventListener('dsh-tavern-settings-changed', load)
    return () => {
      active = false
      window.removeEventListener('dsh-tavern-settings-changed', load)
    }
  }, [bridge, applyPayload])

  const effectiveBaseUrl = (baseURLOverride || baseUrl || defaultBaseURL || '').trim()
  const isNanoGpt = isNanoGptUrl(effectiveBaseUrl)
  const activeModel = (selectedModel === '__custom__' ? customModel : selectedModel).trim()
  const activeEntry: Rule = routingMap[activeModel] || { only: [], allowFallbacks: false }
  const configuredEntries = useMemo(
    () =>
      Object.entries(routingMap).filter(
        ([, rule]) => Array.isArray(rule?.only) && rule.only.length > 0,
      ),
    [routingMap],
  )

  const optionIds = useMemo(() => {
    const map = new Map<string, string>()
    for (const m of models) map.set(m.id, m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id)
    for (const [id] of configuredEntries) {
      if (!map.has(id)) map.set(id, id)
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }))
  }, [models, configuredEntries])

  const saveRule = useCallback(
    async (modelId: string, nextRule: Rule | null) => {
      if (!modelId) return
      setBusy(true)
      setError('')
      setStatusText('')
      try {
        const change = nextRule?.only.length
          ? { provider, model: modelId, ...nextRule }
          : { provider, model: modelId, routing: null }
        const result = await bridge.rpc('updateTavernSettings', {
          patch: { modelProviderRouting: change },
        })
        applyPayload(result)
        setStatusText(tr('providerRouting.saved', '已保存'))
        bridge.notifySettingsChanged()
        return true
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [bridge, provider, applyPayload, tr],
  )

  const handleAddManual = () => {
    const ids = parseManualIds(manualInput)
    if (!ids.length || !activeModel) return
    void saveRule(activeModel, {
      only: mergeUnique(activeEntry.only, ids),
      allowFallbacks: activeEntry.allowFallbacks,
    }).then((saved) => { if (saved) setManualInput('') })
  }

  const handleRemoveOnly = (id: string) => {
    const remaining = activeEntry.only.filter((item) => item !== id)
    void saveRule(
      activeModel,
      remaining.length ? { only: remaining, allowFallbacks: activeEntry.allowFallbacks } : null,
    )
  }

  const handleToggleFallbacks = (enabled: boolean) => {
    if (!activeModel || !activeEntry.only.length) return
    void saveRule(activeModel, { only: activeEntry.only, allowFallbacks: enabled })
  }

  const handleToggleUpstream = (id: string) => {
    if (!activeModel) return
    const exists = activeEntry.only.includes(id)
    const nextOnly = exists
      ? activeEntry.only.filter((item) => item !== id)
      : mergeUnique(activeEntry.only, [id])
    void saveRule(
      activeModel,
      nextOnly.length ? { only: nextOnly, allowFallbacks: activeEntry.allowFallbacks } : null,
    )
  }

  const handleFetchNanoGpt = async () => {
    if (!activeModel) return
    setNanoLoading(true)
    setNanoError('')
    try {
      const result = await bridge.rpc<{ providers?: Upstream[] }>('listNanoGptModelProviders', {
        modelId: activeModel,
      })
      setNanoResult(result)
    } catch (err) {
      setNanoError(err instanceof Error ? err.message : String(err))
    } finally {
      setNanoLoading(false)
    }
  }

  const nanoProviders: Upstream[] = Array.isArray(nanoResult?.providers) ? nanoResult.providers : []
  const filteredNanoProviders = useMemo(() => {
    const q = nanoFilter.trim().toLowerCase()
    return nanoProviders.filter((item) => {
      if (nanoCacheOnly && !item.supportsPromptCaching) return false
      if (!q) return true
      return (
        item.provider.toLowerCase().includes(q) ||
        (item.displayName || '').toLowerCase().includes(q) ||
        (item.quantization || '').toLowerCase().includes(q)
      )
    })
  }, [nanoProviders, nanoCacheOnly, nanoFilter])

  return (
    <ProviderRoutingUi
      tr={tr}
      expanded={expanded}
      setExpanded={setExpanded}
      configuredEntries={configuredEntries}
      activeModel={activeModel}
      activeEntry={activeEntry}
      selectedModel={selectedModel}
      customModel={customModel}
      optionIds={optionIds}
      selectModel={(key) => {
        setSelectedModel(key)
        setNanoResult(null)
        setNanoError('')
      }}
      setCustomModel={setCustomModel}
      clear={(id) => void saveRule(id, null)}
      busy={busy}
      statusText={statusText}
      error={error}
      manualInput={manualInput}
      setManualInput={setManualInput}
      handleAddManual={handleAddManual}
      handleRemoveOnly={handleRemoveOnly}
      handleToggleFallbacks={handleToggleFallbacks}
      isNanoGpt={isNanoGpt}
      nanoLoading={nanoLoading}
      nanoError={nanoError}
      nanoResult={nanoResult}
      nanoProviders={nanoProviders}
      nanoFilter={nanoFilter}
      setNanoFilter={setNanoFilter}
      nanoCacheOnly={nanoCacheOnly}
      setNanoCacheOnly={setNanoCacheOnly}
      handleFetchNanoGpt={() => void handleFetchNanoGpt()}
      filteredNanoProviders={filteredNanoProviders}
      handleToggleUpstream={handleToggleUpstream}
      formatPricePerMillion={formatPricePerMillion}
    />
  )
}
