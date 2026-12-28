import React, { useEffect, useRef, useState } from 'react'
import { Input, Select, SettingRow, Stack, Text } from '@dsh-tavern/ui'
import { TavernUiRoot, useTavernBridge, type TavernRpcFn } from '../bridge.tsx'

const translate = (key: string, fallback: string): string =>
  (globalThis as any).__dshTavernT?.(key) ?? fallback

export const VERTEX_REGIONS = [
  {
    id: 'global',
    get label() {
      return translate('vertexRegion.f0ab8954', '全球')
    },
  },
  {
    id: 'asia-east1',
    get label() {
      return translate('vertexRegion.61943548', '台湾')
    },
  },
  {
    id: 'asia-east2',
    get label() {
      return translate('vertexRegion.a2e27dde', '香港')
    },
  },
  {
    id: 'asia-northeast1',
    get label() {
      return translate('vertexRegion.fc21b57c', '东京')
    },
  },
  {
    id: 'asia-northeast3',
    get label() {
      return translate('vertexRegion.67263135', '首尔')
    },
  },
  {
    id: 'asia-south1',
    get label() {
      return translate('vertexRegion.72eb7b01', '孟买')
    },
  },
  {
    id: 'asia-southeast1',
    get label() {
      return translate('vertexRegion.feada698', '新加坡')
    },
  },
  {
    id: 'asia-southeast2',
    get label() {
      return translate('vertexRegion.0c3b33f2', '雅加达')
    },
  },
  {
    id: 'australia-southeast1',
    get label() {
      return translate('vertexRegion.b9281e4d', '悉尼')
    },
  },
  {
    id: 'us-central1',
    get label() {
      return translate('vertexRegion.0b16b299', '爱荷华')
    },
  },
  {
    id: 'us-east1',
    get label() {
      return translate('vertexRegion.cb94896d', '南卡罗来纳')
    },
  },
  {
    id: 'us-east4',
    get label() {
      return translate('vertexRegion.8a75dc82', '北弗吉尼亚')
    },
  },
  {
    id: 'us-east5',
    get label() {
      return translate('vertexRegion.5968d6f9', '俄亥俄')
    },
  },
  {
    id: 'us-south1',
    get label() {
      return translate('vertexRegion.cf16e3a7', '达拉斯')
    },
  },
  {
    id: 'us-west1',
    get label() {
      return translate('vertexRegion.9ee8f4d8', '俄勒冈')
    },
  },
  {
    id: 'us-west4',
    get label() {
      return translate('vertexRegion.c7942bc0', '拉斯维加斯')
    },
  },
  {
    id: 'northamerica-northeast1',
    get label() {
      return translate('vertexRegion.9d1708ee', '蒙特利尔')
    },
  },
  {
    id: 'southamerica-east1',
    get label() {
      return translate('vertexRegion.0bcfa458', '圣保罗')
    },
  },
  {
    id: 'europe-central2',
    get label() {
      return translate('vertexRegion.e6f5ae98', '华沙')
    },
  },
  {
    id: 'europe-north1',
    get label() {
      return translate('vertexRegion.845e27b6', '芬兰')
    },
  },
  {
    id: 'europe-southwest1',
    get label() {
      return translate('vertexRegion.b83a5f54', '马德里')
    },
  },
  {
    id: 'europe-west1',
    get label() {
      return translate('vertexRegion.bd0de3fc', '比利时')
    },
  },
  {
    id: 'europe-west2',
    get label() {
      return translate('vertexRegion.b174f4f3', '伦敦')
    },
  },
  {
    id: 'europe-west3',
    get label() {
      return translate('vertexRegion.53c54c2b', '法兰克福')
    },
  },
  {
    id: 'europe-west4',
    get label() {
      return translate('vertexRegion.9969b6e7', '荷兰')
    },
  },
  {
    id: 'europe-west6',
    get label() {
      return translate('vertexRegion.6c32fd09', '苏黎世')
    },
  },
  {
    id: 'europe-west8',
    get label() {
      return translate('vertexRegion.e49abd28', '米兰')
    },
  },
  {
    id: 'europe-west9',
    get label() {
      return translate('vertexRegion.4d45f902', '巴黎')
    },
  },
  {
    id: 'me-central1',
    get label() {
      return translate('vertexRegion.c4c230ef', '多哈')
    },
  },
  {
    id: 'me-central2',
    get label() {
      return translate('vertexRegion.16c57c0b', '达曼')
    },
  },
  {
    id: 'me-west1',
    get label() {
      return translate('vertexRegion.2148e705', '特拉维夫')
    },
  },
] as const

function normalizeProject(value: unknown): string {
  const project = typeof value === 'string' ? value.trim() : ''
  return project && /^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(project) ? project : ''
}

export function normalizeLocation(value: unknown): string {
  const location = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return location && /^[a-z][a-z0-9-]{1,62}$/.test(location) ? location : ''
}

export function parseProjectFromUrl(url: string): string {
  const match = url.match(/\/projects\/([A-Za-z0-9.:-]+)\/locations\/[A-Za-z0-9-]+/)
  return match ? normalizeProject(match[1]) : ''
}

export function parseLocationFromUrl(url: string): string {
  const pathMatch = url.match(/\/projects\/[A-Za-z0-9.:-]+\/locations\/([A-Za-z0-9-]+)/)
  if (pathMatch) return normalizeLocation(pathMatch[1])
  const hostMatch = url.match(/^https?:\/\/([a-z0-9-]+)-aiplatform\.googleapis\.com(?:[/:]|$)/i)
  return hostMatch ? normalizeLocation(hostMatch[1]) : ''
}

export function buildVertexBaseUrl(project: string, location: string): string {
  const id = normalizeProject(project)
  const loc = normalizeLocation(location)
  if (!id || !loc) return ''
  const host = loc === 'global' ? 'aiplatform.googleapis.com' : `${loc}-aiplatform.googleapis.com`
  return `https://${host}/v1/projects/${id}/locations/${loc}`
}

type VertexProps = {
  baseURL?: string
  fallbackBaseURL?: string
  keyRef?: string
  keyDraft?: string
  disabled?: boolean
  onChangeBaseURL?: (url: string) => void
}

export function useVertexRegion(
  { baseURL, fallbackBaseURL, keyRef, keyDraft, onChangeBaseURL }: VertexProps,
  rpc: TavernRpcFn,
) {
  const effectiveUrl = String(baseURL || fallbackBaseURL || '').trim()
  const urlProject = parseProjectFromUrl(effectiveUrl)
  const urlLocation = parseLocationFromUrl(effectiveUrl)

  const [pendingRegion, setPendingRegion] = useState('')
  const [detectedProject, setDetectedProject] = useState('')
  const [manualProject, setManualProject] = useState('')
  const [probing, setProbing] = useState(false)

  const pendingRef = useRef(pendingRegion)
  pendingRef.current = pendingRegion
  const onChangeRef = useRef(onChangeBaseURL)
  onChangeRef.current = onChangeBaseURL

  const activeProject = urlProject || normalizeProject(manualProject) || detectedProject
  const activeRegion = urlLocation || pendingRegion

  useEffect(() => {
    setDetectedProject('')
    if (urlProject) {
      setProbing(false)
      return
    }
    let alive = true
    setProbing(true)
    rpc<{ project?: string }>('resolveVertexConfig', {
      baseUrl: effectiveUrl,
      keyRef: keyRef || '',
      apiKey: keyDraft || '',
    })
      .then(
        (result) => {
          if (!alive) return
          const found = normalizeProject(result?.project)
          if (!found) return
          setDetectedProject(found)
          const pending = pendingRef.current
          const shouldAutoFillGlobal = !effectiveUrl || effectiveUrl.includes('{location}')
          const targetRegion = pending || (shouldAutoFillGlobal ? 'global' : '')
          if (targetRegion && onChangeRef.current) {
            const nextUrl = buildVertexBaseUrl(found, targetRegion)
            if (nextUrl) {
              if (pending) setPendingRegion('')
              onChangeRef.current(nextUrl)
            }
          }
        },
        () => {},
      )
      .finally(() => {
        if (alive) setProbing(false)
      })
    return () => {
      alive = false
    }
  }, [rpc, urlProject, effectiveUrl, keyRef, keyDraft])

  function applyRegion(regionId: string) {
    const loc = normalizeLocation(regionId)
    if (!loc) return
    if (activeProject) {
      const nextUrl = buildVertexBaseUrl(activeProject, loc)
      if (nextUrl && onChangeBaseURL) {
        setPendingRegion('')
        onChangeBaseURL(nextUrl)
      }
      return
    }
    setPendingRegion(loc)
  }

  function handleProjectChange(raw: string) {
    setManualProject(raw)
    const parsed = normalizeProject(raw)
    const loc = activeRegion || 'global'
    if (parsed && loc && onChangeBaseURL) {
      const nextUrl = buildVertexBaseUrl(parsed, loc)
      if (nextUrl) {
        setPendingRegion('')
        onChangeBaseURL(nextUrl)
      }
    }
  }

  return {
    activeRegion,
    activeProject,
    urlProject,
    urlLocation,
    detectedProject,
    pendingRegion,
    manualProject,
    probing,
    handleProjectChange,
    applyRegion,
  }
}

export function VertexRegionSection(props: VertexProps) {
  const { disabled } = props
  const {
    activeRegion,
    activeProject,
    urlProject,
    urlLocation,
    detectedProject,
    pendingRegion,
    manualProject,
    probing,
    handleProjectChange,
    applyRegion,
  } = useVertexRegion(props, useTavernBridge().rpc)
  const options: Array<{ value: string; label: string }> = VERTEX_REGIONS.map((item) => ({
    value: item.id,
    label: `${item.id} (${item.label})`,
  }))
  if (activeRegion && !VERTEX_REGIONS.some((item) => item.id === activeRegion)) {
    options.unshift({ value: activeRegion, label: activeRegion })
  }

  const showProjectInput = !urlProject && !detectedProject
  const regionHint =
    pendingRegion && !activeProject
      ? `已选择 ${pendingRegion}，但尚未识别到 Project ID，当前端点未生效；请填写 GCP Project ID。`
      : !urlLocation
        ? '未显式指定地区端点时，Vertex 会按 API Key 绑定地区路由；Gemini 3/4 仅在 global 可用，请确认已选 global 并保存。'
        : urlLocation !== 'global'
          ? `Gemini 3/4 仅在 global 地区可用；当前已切换到 ${urlLocation}。`
          : ''

  return (
    <TavernUiRoot>
      <Stack gap={8}>
        <SettingRow title="Vertex 地区 (Region)">
          <Select
            aria-label="Vertex 地区"
            searchable
            value={activeRegion || ''}
            placeholder="未指定（跟随 API Key 地区）"
            disabled={disabled}
            options={options}
            onValueChange={applyRegion}
          />
        </SettingRow>
        {showProjectInput && (
          <SettingRow title="GCP Project ID" layout="vertical">
            <Input
              aria-label="GCP Project ID"
              value={manualProject}
              disabled={disabled}
              placeholder={probing ? '正在自动识别 Project ID…' : '填写 GCP Project ID（用于生成地区端点）'}
              onChange={(e) => handleProjectChange(e.target.value)}
            />
          </SettingRow>
        )}
        {regionHint && (
          <Text variant="caption" tone="secondary">
            {regionHint}
          </Text>
        )}
      </Stack>
    </TavernUiRoot>
  )
}
