import {
  templates,
  effects,
  SCENES,
  ART_LIST_TEMPLATES,
  FIXED_IMAGE_TEMPLATES,
  EFFECT_TEMPLATES,
  INTERACTIVE_TEMPLATES,
  skinOptions,
  marker,
  syntaxOf,
  summaryOf,
  compileReading,
  matches
} from '../../../lib/paper-theater/contract.js'
import { renderPreviewDocument } from './mount.js'
import { tarotDeck } from './tarot-deck.js'
import { templateThumb } from './thumbnails.js'
import { createRenderer } from './render.js'
import { createWidgetStudio } from './widget-studio.js'

const TEMPLATE_ORDER = [
  'scene', 'letter', 'postcard', 'ticket', 'telegram', 'map', 'diary',
  'archive', 'newspaper', 'scroll', 'watch', 'tarot', 'receipt', 'phone', 'vitals', 'polaroid', 'chapter', 'aside', 'note', 'divider', 'quote'
]

const CATEGORIES = ['插画', '互动卡片', '排版组件']

function toggle(list, value) {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const idx = result.indexOf(',')
      resolve(idx >= 0 ? result.slice(idx + 1) : '')
    }
    reader.onerror = () => reject(new Error('无法读取文件'))
    reader.readAsDataURL(file)
  })
}

function readImageDimensions(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth || 800, height: img.naturalHeight || 500 })
    img.onerror = () => reject(new Error('无法解码图片'))
    img.src = url
  })
}

function stripUploadForSave(media) {
  if (!media) return undefined
  if (media.upload) return { upload: media.upload }
  if (media.digest) return { digest: media.digest }
  return undefined
}

function serializeCustomForSave(list) {
  return (list || []).map(entry => {
    const out = {
      id: entry.id,
      base: entry.base,
      template: entry.template,
      name: entry.name,
      trigger: entry.trigger,
      sample: [...(entry.sample || [])],
      note: entry.note || '',
      aliases: [...(entry.aliases || [])]
    }
    if (entry.placement) out.placement = entry.placement
    if (entry.ornament) out.ornament = entry.ornament
    if (entry.skin) out.skin = entry.skin
    if (entry.emblem) out.emblem = entry.emblem
    if (entry.labels) out.labels = entry.labels
    if (entry.pins) out.pins = entry.pins
    if (entry.cover) out.cover = stripUploadForSave(entry.cover)
    else if (Array.isArray(entry.artIds) && entry.artIds.length) out.artIds = [...entry.artIds]
    else if (typeof entry.imageId === 'string') out.imageId = entry.imageId
    if (entry.animation) out.animation = stripUploadForSave(entry.animation)
    if (entry.stateMachine) out.stateMachine = entry.stateMachine
    if (entry.effect) out.effect = entry.effect
    return out
  })
}

function serializeEditsForSave(edits) {
  const out = {}
  for (const [key, entry] of Object.entries(edits || {})) {
    if (!entry) continue
    const next = {
      name: entry.name,
      trigger: entry.trigger,
      sample: [...(entry.sample || [])],
      note: entry.note || '',
      aliases: [...(entry.aliases || [])]
    }
    if (entry.skin) next.skin = entry.skin
    if (entry.emblem) next.emblem = entry.emblem
    if (entry.labels) next.labels = entry.labels
    if (entry.pins) next.pins = entry.pins
    if (entry.cover) next.cover = stripUploadForSave(entry.cover)
    else if (Array.isArray(entry.artIds) && entry.artIds.length) next.artIds = [...entry.artIds]
    else if (typeof entry.imageId === 'string') next.imageId = entry.imageId
    if (entry.animation) next.animation = stripUploadForSave(entry.animation)
    if (entry.stateMachine) next.stateMachine = entry.stateMachine
    if (entry.effect) next.effect = entry.effect
    out[key] = next
  }
  return out
}

function makeItemThumb(item) {
  return item?.image?.src || item?.art?.[0]?.src || ''
}

function shortTemplateLabel(item) {
  if (!item) return ''
  return templates[item.template]?.[0] || ''
}

function allItemsOf(catalog) {
  return (catalog?.groups || []).flatMap(g => g.items || [])
}

// 预览/试写临时目录：自动包含目录内全部无冲突组件，支持实时插入和预览任意组件，不改动本卡真实配置。
function buildPreviewCatalog(catalog, priorityKeys = []) {
  if (!catalog) return catalog
  const items = allItemsOf(catalog)
  const byKey = new Map(items.map(i => [i.key, i]))
  const selectedSet = new Set(catalog.selected || [])
  const offSet = new Set(catalog.off || [])
  const ordered = []
  const seen = new Set()
  const addItem = item => {
    if (!item || seen.has(item.key)) return
    seen.add(item.key)
    ordered.push(item)
  }
  for (const key of priorityKeys) addItem(byKey.get(key))
  for (const item of items) {
    if (selectedSet.has(item.key) && !offSet.has(item.group)) addItem(item)
  }
  for (const item of items) addItem(item)

  const previewSelected = []
  const usedWords = new Set()
  for (const item of ordered) {
    if (item.template === 'dropcap') {
      if (selectedSet.has(item.key) && !offSet.has(item.group)) previewSelected.push(item.key)
      continue
    }
    const words = [item.trigger, ...(item.aliases || [])].filter(Boolean)
    if (words.some(w => usedWords.has(w))) continue
    for (const w of words) usedWords.add(w)
    previewSelected.push(item.key)
  }
  return { ...catalog, enabled: true, selected: previewSelected, off: [] }
}

// 按当前目录生成试读标记，保留角色卡改过的触发词、材质和样例。
function previewScenes(catalog) {
  const items = allItemsOf(catalog)
  const examples = [
    ['雾港六件', ['harbor/wax-letter', 'harbor/ferry-ticket', 'harbor/secret-telegram',
      'harbor/antique-map', 'paper/polaroid', 'harbor/private-diary']],
    ['通用道具', ['paper/archive', 'paper/newspaper', 'paper/scroll', 'paper/watch', 'paper/tarot']],
    ['现代道具', ['paper/receipt', 'paper/phone', 'paper/vitals']]
  ].map(([shortTitle, keys]) => {
    const cards = keys.map(key => items.find(i => i.key === key)).filter(i => i?.sample)
    return { id: 'demo-' + keys[0], shortTitle, keys, text: cards.map(marker).join('\n\n') }
  })
  return [...(catalog?.scenes?.length ? catalog.scenes : SCENES), ...examples.filter(s => s.text)]
}

function buildTempId() {
  return 'c-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

function cloneItemForDraft(item, artList) {
  const isCustom = Boolean(item.custom)
  const baseId = isCustom ? item.base : item.id
  return {
    key: item.key,
    id: item.id,
    group: item.group,
    base: baseId,
    template: item.template,
    name: item.name || '',
    trigger: item.trigger || '',
    aliasesText: (item.aliases || []).join('，'),
    note: item.note || '',
    sample: [...(item.sample || [])],
    artIds: Array.isArray(item.artIds) ? [...item.artIds] : [],
    imageId: typeof item.imageId === 'string' ? item.imageId : '',
    effect: item.effect || 'still',
    stateMachine: item.stateMachine || '',
    cover: null,
    coverPreview: item.coverDigest ? (item.image?.src || '') : '',
    keepCoverDigest: item.coverDigest || '',
    animation: null,
    keepAnimationDigest: item.animationDigest || '',
    hasExistingRive: Boolean(item.rive),
    fallbackArt: item.art || (item.image ? [item.image] : (artList || []).slice(0, 1)),
    placement: item.placement || '',
    ornament: item.ornament || '',
    skin: item.skin || 'vintage-cream',
    emblem: item.emblem || '',
    labels: item.labels ? { ...item.labels } : undefined,
    pins: Array.isArray(item.pins) ? [...item.pins] : undefined
  }
}

function buildDraftCatalog(catalog, draft, creating) {
  const artMap = new Map((catalog.art || []).map(a => [a.id, a]))
  const template = draft.template
  const previewItem = {
    id: draft.id || 'preview',
    group: creating ? 'custom' : draft.group,
    key: creating ? 'custom/preview' : draft.key,
    template,
    name: draft.name.trim() || '未命名组件',
    trigger: draft.trigger.trim() || draft.name.trim() || '预览',
    aliases: [],
    note: draft.note || '',
    sample: [...draft.sample],
    placement: draft.placement || undefined,
    ornament: draft.ornament || undefined,
    skin: INTERACTIVE_TEMPLATES.includes(template) ? (draft.skin || 'vintage-cream') : undefined,
    emblem: draft.emblem || undefined,
    labels: draft.labels,
    pins: draft.pins
  }
  if (draft.coverPreview) {
    previewItem.image = {
      name: draft.sample[0] || previewItem.name,
      alt: previewItem.name,
      width: draft.cover?.width || 800,
      height: draft.cover?.height || 500,
      focus: [0.5, 0.5],
      src: draft.coverPreview
    }
  } else if (ART_LIST_TEMPLATES.includes(template)) {
    const picked = (draft.artIds || []).map(id => artMap.get(id)).filter(Boolean)
    previewItem.art = picked.length ? picked : (draft.fallbackArt || [])
    if (previewItem.art.length && !previewItem.art.some(a => matches(a, previewItem.sample[0]))) {
      previewItem.sample[0] = previewItem.art[0].name
    }
  } else if (FIXED_IMAGE_TEMPLATES.includes(template)) {
    if (draft.imageId && artMap.has(draft.imageId)) previewItem.image = artMap.get(draft.imageId)
    else if (draft.imageId === '') delete previewItem.image
    else if (draft.fallbackArt?.[0]) previewItem.image = draft.fallbackArt[0]
  }
  if (EFFECT_TEMPLATES.includes(template)) {
    previewItem.effect = draft.effect === 'rive' && !draft.hasExistingRive && !draft.animation ? 'still' : draft.effect
  }
  return {
    catalog: {
      enabled: true,
      selected: [previewItem.key],
      off: [],
      overrides: previewItem.effect ? { [previewItem.key]: previewItem.effect } : {},
      groups: [{ id: previewItem.group, name: '预览', items: [previewItem] }]
    },
    item: previewItem
  }
}

export function createPaperWeb(deps) {
  const { React, rpc, LargeModal, useSessionCardField, subscribePackChanges, loadPixi, loadScript } = deps
  const customExportPack = typeof deps.exportPackFile === 'function' ? deps.exportPackFile : null
  const customInspectPack = typeof deps.inspectPackFile === 'function' ? deps.inspectPackFile : null
  const customOpenWorkbench = typeof deps.onOpenWorkbench === 'function' ? deps.onOpenWorkbench : null
  const h = React.createElement
  // 独立插件仍支持尚未提供共享表单控件的旧宿主。
  const Switch = deps.Switch || function NativeSwitch({ id, label, checked, onChange }) {
    return h('input', { id, type: 'checkbox', role: 'switch', 'aria-label': label, checked, onChange: e => onChange(e.target.checked) })
  }
  const SearchBox = deps.SearchBox || function NativeSearch({ label, inputClassName, value, onChange }) {
    return h('input', { type: 'search', 'aria-label': label, placeholder: label, className: inputClassName, value, onChange: e => onChange(e.target.value) })
  }
  function SwitchRow({ label, checked, onChange }) {
    const id = React.useId()
    return h('div', { className: 'pt-mgr-row' },
      h('label', { htmlFor: id }, label),
      h(Switch, { id, label, checked, onChange })
    )
  }
  const widgetHtmlCache = new Map()
  const loadWidgetHtml = async (widgetId, widgetVersion, sessionId = '') => {
    const key = `${widgetId}@${widgetVersion || 0}`
    if (widgetHtmlCache.has(key)) return widgetHtmlCache.get(key)
    const res = await rpc('paperTheater', { op: 'widgetRuntimeHtml', id: widgetId }, sessionId)
    const html = String(res?.html || '')
    if (html) widgetHtmlCache.set(key, html)
    return html
  }
  const { project } = createRenderer({ ...deps, loadWidgetHtml })
  const widgetStudio = createWidgetStudio({ React, rpc })
  const read = sessionId => rpc('paperTheater', { op: 'read' }, sessionId)
  const saveRpc = (sessionId, payload) => rpc('paperTheater', { op: 'save', ...payload }, sessionId)
  const refreshers = new Set()
  let closeEditor

  function refresh(cardPath) {
    refreshers.forEach(reload => reload(cardPath))
  }

  function useReading(sessionId) {
    const path = useSessionCardField(sessionId, 'path')
    const [result, set] = React.useState(null)
    React.useEffect(() => {
      if (!sessionId || !path) return
      let version = 0
      function reload(changed) {
        if (changed && changed !== path) return
        const selected = ++version
        read(sessionId).then(catalog => {
          if (selected === version && catalog.card === path) {
            set({ sessionId, catalog, compiled: compileReading(catalog) })
          }
        }).catch(() => {
          if (selected === version) set(null)
        })
      }
      reload()
      refreshers.add(reload)
      const off = subscribePackChanges(() => reload())
      return () => {
        version++
        off()
        refreshers.delete(reload)
      }
    }, [sessionId, path])
    return result?.sessionId === sessionId && result?.catalog.card === path ? result : null
  }

  // 与正式正文和 Android 独立预览页共用纯 DOM Web 组件引擎。
  function Demo({ catalog, source, plain, streaming = false, readingMode = 'book', dark = false }) {
    const hostRef = React.useRef(null)
    const handleRef = React.useRef(null)
    React.useLayoutEffect(() => {
      if (!hostRef.current) return
      const handle = renderPreviewDocument(hostRef.current, {
        catalog, text: source, plain, streaming, readingMode, dark, loadPixi, loadScript, loadWidgetHtml
      })
      handleRef.current = handle
      return () => {
        handleRef.current = null
        handle.dispose()
      }
    }, [])
    React.useLayoutEffect(() => {
      handleRef.current?.update({ catalog, text: source, plain, streaming, readingMode, dark, loadPixi, loadScript, loadWidgetHtml })
    }, [catalog, source, plain, streaming, readingMode, dark])
    return h('div', { ref: hostRef })
  }

  function Thumb({ item, large = false, onClick }) {
    const cover = makeItemThumb(item)
    const [failed, setFailed] = React.useState('')
    const src = cover && cover !== failed ? cover : templateThumb(item?.template)
    const cls = large ? 'pt-mgr-thumb pt-mgr-thumb-lg' : 'pt-mgr-thumb'
    const inner = src ? h('img', {
      src, alt: item?.name || '', decoding: 'async',
      style: src !== cover ? { objectFit: 'contain' } : undefined,
      onError: src === cover ? () => setFailed(cover) : undefined
    }) : shortTemplateLabel(item) || '＋'
    if (onClick) {
      return h('button', { type: 'button', className: cls, 'aria-label': '预览' + (item?.name || ''), onClick }, inner)
    }
    return h('span', { className: cls, 'aria-hidden': true }, inner)
  }

  function Editor({ sessionId, onClose, embedded = false }) {
    const path = useSessionCardField(sessionId, 'path')
    const cardName = useSessionCardField(sessionId, 'name')
    const [catalog, setCatalog] = React.useState(null)
    const [loadError, setLoadError] = React.useState('')
    const [saveStatus, setSaveStatus] = React.useState('已保存')
    const [saveError, setSaveError] = React.useState('')
    const [stack, setStack] = React.useState([{ page: 'home' }])
    const [promptExpanded, setPromptExpanded] = React.useState(false)
    const [search, setSearch] = React.useState('')
    const [category, setCategory] = React.useState('')
    const [sceneIdx, setSceneIdx] = React.useState(0)
    const [stories, setStories] = React.useState(() => SCENES.map(s => s.text))
    const [insertGroup, setInsertGroup] = React.useState('')
    const [pinnedPreviewKeys, setPinnedPreviewKeys] = React.useState([])
    const [readingMode, setReadingMode] = React.useState('book')
    const [plain, setPlain] = React.useState(false)
    const [streamLen, setStreamLen] = React.useState(0)
    const [quickItem, setQuickItem] = React.useState(null)
    const [draft, setDraft] = React.useState(null)
    const [draftDirty, setDraftDirty] = React.useState(false)
    const [draftError, setDraftError] = React.useState('')
    const [fileInputKey, setFileInputKey] = React.useState(0)
    const [importInputKey, setImportInputKey] = React.useState(0)
    const [importBusy, setImportBusy] = React.useState(false)
    const [importError, setImportError] = React.useState('')
    const [importNotice, setImportNotice] = React.useState('')
    const [importMode, setImportMode] = React.useState('install')
    const [importBind, setImportBind] = React.useState(true)
    const [importSelectNew, setImportSelectNew] = React.useState(true)
    const [exportBusy, setExportBusy] = React.useState(false)
    const [printsInfo, setPrintsInfo] = React.useState(null)
    const [printsBusy, setPrintsBusy] = React.useState(false)
    const printsPollRef = React.useRef(null)

    const pendingSaveRef = React.useRef(null)
    const savingRef = React.useRef(false)
    const mountedRef = React.useRef(true)
    const storyInputRef = React.useRef(null)
    const storyCursorRef = React.useRef(null)
    const streamTimerRef = React.useRef(null)
    const coverInputRef = React.useRef(null)
    const riveInputRef = React.useRef(null)
    const importInputRef = React.useRef(null)
    const objectUrlsRef = React.useRef([])

    React.useEffect(() => {
      mountedRef.current = true
      const fetchPrintsStatus = () => rpc('paperTheater', { op: 'printsStatus' }, sessionId)
        .then(info => {
          if (!mountedRef.current || !info) return
          setPrintsInfo(info)
          if (info.downloading) {
            clearTimeout(printsPollRef.current)
            printsPollRef.current = setTimeout(fetchPrintsStatus, 450)
          }
        })
        .catch(() => {})
      fetchPrintsStatus()
      read(sessionId).then(value => {
        if (!mountedRef.current) return
        setCatalog(value)
        if (Array.isArray(value.scenes) && value.scenes.length) {
          setStories(value.scenes.map(s => s.text))
        }
      }).catch(e => {
        if (mountedRef.current) setLoadError(e.message || '读取纸上剧场配置失败')
      })
      return () => {
        mountedRef.current = false
        clearTimeout(streamTimerRef.current)
        clearTimeout(printsPollRef.current)
        objectUrlsRef.current.forEach(u => { try { URL.revokeObjectURL(u) } catch {} })
        objectUrlsRef.current = []
      }
    }, [sessionId])

    async function handleDownloadPrints() {
      if (printsBusy) return
      setPrintsBusy(true)
      try {
        const info = await rpc('paperTheater', { op: 'downloadPrints' }, sessionId)
        if (!mountedRef.current) return
        setPrintsInfo(info)
        const poll = () => rpc('paperTheater', { op: 'printsStatus' }, sessionId)
          .then(next => {
            if (!mountedRef.current || !next) return
            setPrintsInfo(next)
            if (next.downloading) {
              clearTimeout(printsPollRef.current)
              printsPollRef.current = setTimeout(poll, 450)
            }
          })
          .catch(() => {})
        if (info?.downloading) {
          clearTimeout(printsPollRef.current)
          printsPollRef.current = setTimeout(poll, 450)
        }
      } catch (e) {
        if (mountedRef.current) {
          setPrintsInfo(prev => ({ ...(prev || {}), downloading: false, error: e?.message || '触发素材包下载失败' }))
        }
      } finally {
        if (mountedRef.current) setPrintsBusy(false)
      }
    }

    async function handleClearPrints() {
      if (printsBusy) return
      setPrintsBusy(true)
      try {
        clearTimeout(printsPollRef.current)
        const info = await rpc('paperTheater', { op: 'clearPrints' }, sessionId)
        if (mountedRef.current) setPrintsInfo(info)
      } finally {
        if (mountedRef.current) setPrintsBusy(false)
      }
    }

    const scenes = React.useMemo(() => previewScenes(catalog), [catalog])
    const current = stack[stack.length - 1]
    const cardChanged = catalog && path && path !== catalog.card

    function stopStream() {
      clearTimeout(streamTimerRef.current)
      streamTimerRef.current = null
      setStreamLen(0)
    }

    function pushPage(entry) {
      stopStream()
      setStack(prev => [...prev, entry])
    }

    function popPage(force = false) {
      stopStream()
      if (!force && current.page === 'editor' && draftDirty) {
        if (!window.confirm('放弃这次编辑？')) return
      }
      if (current.page === 'editor') {
        setDraft(null)
        setDraftDirty(false)
        setDraftError('')
      }
      if (current.page === 'import' && current.preview?.importId) {
        rpc('paperTheater', { op: 'cancelImport', importId: current.preview.importId }, sessionId).catch(() => {})
        setImportError('')
      }
      if (stack.length <= 1) {
        if (!embedded && typeof onClose === 'function') onClose()
      } else {
        setStack(prev => prev.slice(0, -1))
      }
    }

    function formatPackBytes(bytes) {
      const n = Number(bytes) || 0
      if (n < 1024) return n + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
      return (n / (1024 * 1024)).toFixed(2) + ' MB'
    }

    function parseDownloadFilename(header, fallback) {
      if (!header) return fallback
      const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)
      if (star) {
        try { return decodeURIComponent(star[1].trim()) } catch {}
      }
      const plainMatch = /filename\s*=\s*"([^"]+)"/i.exec(header) || /filename\s*=\s*([^;\s]+)/i.exec(header)
      return plainMatch ? plainMatch[1].trim() : fallback
    }

    async function exportPackFile({ scope, groupId }) {
      if (exportBusy || !catalog) return
      setExportBusy(true)
      setSaveError('')
      setImportNotice('')
      try {
        let blob, dlName
        if (customExportPack) {
          const out = await customExportPack({ sessionId, scope, groupId })
          blob = out.blob
          dlName = out.filename || 'paper-pack.dshpt'
        } else {
          const qs = new URLSearchParams({ sessionId, scope })
          if (scope === 'group' && groupId) qs.set('groupId', groupId)
          const res = await fetch('/api/dsh-tavern/paper-pack-export?' + qs.toString(), { credentials: 'same-origin' })
          if (!res.ok) {
            const msg = await res.text().catch(() => '')
            throw new Error(msg || '导出失败（HTTP ' + res.status + '）')
          }
          blob = await res.blob()
          dlName = parseDownloadFilename(res.headers.get('content-disposition'), 'paper-pack.dshpt')
        }
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = dlName
        document.body.append(link)
        link.click()
        link.remove()
        setTimeout(() => { try { URL.revokeObjectURL(url) } catch {} }, 2000)
        if (mountedRef.current) setImportNotice('已导出：' + dlName)
      } catch (err) {
        if (mountedRef.current) setSaveError(err?.message || '导出失败')
      } finally {
        if (mountedRef.current) setExportBusy(false)
      }
    }

    async function handlePickImportFile(event) {
      const file = event.target.files?.[0]
      setImportInputKey(k => k + 1)
      if (!file) return
      if (file.size > 64 * 1024 * 1024) {
        setImportError('素材包须在 64 MiB 以内')
        return
      }
      setImportBusy(true)
      setImportError('')
      setImportNotice('')
      try {
        let preview
        if (customInspectPack) {
          preview = await customInspectPack({ sessionId, file })
        } else {
          const qs = new URLSearchParams({ sessionId, filename: file.name || 'pack.dshpt' })
          const res = await fetch('/api/dsh-tavern/paper-pack-import?' + qs.toString(), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file
          })
          const data = await res.json().catch(() => null)
          if (!res.ok || !data?.ok || !data.preview) {
            throw new Error(data?.error || '无法解析素材包（HTTP ' + res.status + '）')
          }
          preview = data.preview
        }
        if (!mountedRef.current) return
        setImportMode(preview.existingPack ? 'update' : 'install')
        setImportBind(true)
        setImportSelectNew(true)
        pushPage({ page: 'import', preview })
      } catch (err) {
        if (mountedRef.current) setImportError(err?.message || '导入预览失败')
      } finally {
        if (mountedRef.current) setImportBusy(false)
      }
    }

    async function confirmImport(preview) {
      if (importBusy || !catalog || !preview?.importId) return
      setImportBusy(true)
      setImportError('')
      try {
        const res = await rpc('paperTheater', {
          op: 'applyImport',
          card: catalog.card,
          importId: preview.importId,
          mode: importMode,
          bindToCard: importBind,
          selectNew: importSelectNew
        }, sessionId)
        if (!mountedRef.current) return
        if (res?.view) {
          setCatalog(res.view)
          if (Array.isArray(res.view.scenes) && res.view.scenes.length) {
            setStories(res.view.scenes.map(s => s.text))
          }
        }
        refresh(catalog.card)
        const skipped = Array.isArray(res?.skippedConflicts) ? res.skippedConflicts.length : 0
        const modeLabel = res?.mode === 'update' ? '已更新素材包' : '已导入素材包'
        setImportNotice(
          modeLabel + '：' + (preview.pack?.name || '') +
          (skipped ? '（已跳过 ' + skipped + ' 个触发词冲突组件）' : '')
        )
        setStack([{ page: 'home' }])
      } catch (err) {
        if (mountedRef.current) setImportError(err?.message || '导入失败')
      } finally {
        if (mountedRef.current) setImportBusy(false)
      }
    }

    // 每次勾选都会生成完整配置。保存期间只保留最新一份，旧响应只推进版本，
    // 不能用上次请求的内容覆盖新选择。失败时界面保留可重试的最新配置。
    async function enqueueSave(nextState) {
      setCatalog(nextState)
      pendingSaveRef.current = nextState
      if (savingRef.current) return
      savingRef.current = true
      setSaveStatus('保存中…')
      setSaveError('')
      let saved = false
      try {
        while (pendingSaveRef.current) {
          const state = pendingSaveRef.current
          pendingSaveRef.current = null
          const result = await saveRpc(sessionId, {
            card: state.card,
            revision: state.revision,
            enabled: state.enabled,
            selected: state.selected,
            off: state.off,
            overrides: state.overrides,
            custom: serializeCustomForSave(state.custom),
            edits: serializeEditsForSave(state.edits)
          })
          saved = true
          const revision = result?.view?.revision ?? result?.revision ?? state.revision + 1
          if (pendingSaveRef.current) {
            pendingSaveRef.current = { ...pendingSaveRef.current, revision }
          }
          if (mountedRef.current) setCatalog(pendingSaveRef.current || result?.view || { ...state, revision })
        }
        if (mountedRef.current) setSaveStatus('已保存')
      } catch (err) {
        pendingSaveRef.current = null
        if (mountedRef.current) {
          setSaveStatus('保存失败')
          setSaveError(err?.message || '保存失败，请重试')
        }
      } finally {
        savingRef.current = false
        if (saved) refresh(nextState.card)
      }
    }

    function retrySave() {
      if (catalog && !savingRef.current) enqueueSave(catalog)
    }

    const compiled = React.useMemo(() => catalog && compileReading(catalog), [catalog])
    const conflictText = compiled?.conflicts?.length
      ? '触发词重复，请只选择一项：' + compiled.conflicts.join('、')
      : ''

    function openItemEditor(item, groupId) {
      if (!catalog) return
      const creating = !item
      if (creating) {
        const baseItems = allItemsOf(catalog).filter(i => i.template !== 'dropcap')
        const first = baseItems.find(i => i.template === 'scene') || baseItems[0]
        if (!first) return
        setDraft({
          id: buildTempId(),
          group: 'custom',
          base: first.id,
          template: first.template,
          name: '',
          trigger: '',
          aliasesText: '',
          note: '',
          sample: [...(first.sample || [])],
          artIds: Array.isArray(first.artIds) ? [...first.artIds] : [],
          imageId: typeof first.imageId === 'string' ? first.imageId : '',
          effect: first.effect && first.effect !== 'rive' ? first.effect : 'still',
          stateMachine: '',
          cover: null,
          coverPreview: '',
          keepCoverDigest: '',
          animation: null,
          keepAnimationDigest: '',
          hasExistingRive: false,
          fallbackArt: first.art || (first.image ? [first.image] : (catalog.art || []).slice(0, 1)),
          placement: first.placement || '',
          ornament: first.ornament || '',
          skin: first.skin || 'vintage-cream',
          emblem: first.emblem || ''
        })
      } else {
        setDraft(cloneItemForDraft(item, catalog.art))
      }
      setDraftDirty(false)
      setDraftError('')
      pushPage({ page: 'editor', creating, itemKey: item?.key || '', groupId: groupId || item?.group || 'custom' })
    }

    function patchDraft(part) {
      setDraft(prev => ({ ...prev, ...part }))
      setDraftDirty(true)
      setDraftError('')
    }

    function selectTemplate(templateName) {
      const baseItems = allItemsOf(catalog).filter(i => i.template !== 'dropcap')
      const source = baseItems.find(i => i.template === templateName)
      if (!source) return
      patchDraft({
        base: source.id,
        template: source.template,
        sample: [...(source.sample || [])],
        artIds: Array.isArray(source.artIds) ? [...source.artIds] : [],
        imageId: typeof source.imageId === 'string' ? source.imageId : '',
        cover: null,
        coverPreview: '',
        keepCoverDigest: '',
        animation: null,
        keepAnimationDigest: '',
        hasExistingRive: false,
        effect: source.effect && source.effect !== 'rive' ? source.effect : 'still',
        fallbackArt: source.art || (source.image ? [source.image] : (catalog.art || []).slice(0, 1)),
        placement: source.placement || '',
        ornament: source.ornament || '',
        skin: source.skin || 'vintage-cream',
        emblem: source.emblem || '',
        labels: source.labels ? { ...source.labels } : undefined,
        pins: Array.isArray(source.pins) ? [...source.pins] : undefined
      })
    }

    async function handlePickCover(event) {
      const file = event.target.files?.[0]
      setFileInputKey(k => k + 1)
      if (!file) return
      if (file.size > 8 * 1024 * 1024) { setDraftError('图片须在 8 MiB 以内'); return }
      try {
        const previewUrl = URL.createObjectURL(file)
        objectUrlsRef.current.push(previewUrl)
        const [{ width, height }, upload] = await Promise.all([
          readImageDimensions(previewUrl),
          fileToBase64(file)
        ])
        patchDraft({ cover: { upload, width, height }, coverPreview: previewUrl, keepCoverDigest: '' })
      } catch (err) {
        setDraftError(err?.message || '无法读取图片，请换一张试试')
      }
    }

    async function handlePickRive(event) {
      const file = event.target.files?.[0]
      setFileInputKey(k => k + 1)
      if (!file) return
      if (file.size > 8 * 1024 * 1024) { setDraftError('动画文件须在 8 MiB 以内'); return }
      try {
        const upload = await fileToBase64(file)
        patchDraft({ animation: { upload }, keepAnimationDigest: '', hasExistingRive: true, effect: 'rive' })
      } catch (err) {
        setDraftError(err?.message || '无法读取 Rive 文件')
      }
    }

    async function saveDraft() {
      if (!catalog || !draft) return
      const creating = current.creating
      const original = !creating ? allItemsOf(catalog).find(i => i.key === current.itemKey) : null
      const name = draft.name.trim()
      const trigger = draft.trigger.trim() || (creating ? name : '')
      if (!name || !trigger) { setDraftError('请填写组件名称和触发词'); return }
      const rawAliases = draft.aliasesText.split(/[,，、]/).map(s => s.trim()).filter(Boolean)
      const allWords = [trigger, ...rawAliases]
      for (const word of allWords) {
        if (/[【】｜|,，、\r\n]/.test(word)) {
          setDraftError('触发词和别名不能包含括号、竖线或分隔符')
          return
        }
      }
      const nextAliases = [...new Set(rawAliases)].filter(a => a !== trigger)
      const note = draft.note.replace(/[\r\n]+/g, ' ').trim()
      const sample = draft.sample.map((s, idx) => String(s || '').trim() || (original?.sample?.[idx] || '示例'))
      if (sample.some(s => /[【】｜|\r\n]/.test(s))) {
        setDraftError('示例内容不能包含括号、竖线或换行')
        return
      }
      // 校验是否与已选中的其他条目冲突
      const otherWords = new Map()
      const offSet = new Set(catalog.off || [])
      const selectedSet = new Set(catalog.selected || [])
      for (const g of catalog.groups || []) {
        if (offSet.has(g.id)) continue
        for (const it of g.items || []) {
          if (it.template === 'dropcap' || !selectedSet.has(it.key) || (original && it.key === original.key)) continue
          for (const w of [it.trigger, ...(it.aliases || [])]) otherWords.set(w, it)
        }
      }
      if (creating || (original && selectedSet.has(original.key))) {
        for (const w of [trigger, ...nextAliases]) {
          const hit = otherWords.get(w)
          if (hit) {
            setDraftError('「' + w + '」已用于' + hit.name)
            return
          }
        }
      }

      const coverField = draft.cover ? { upload: draft.cover.upload }
        : draft.keepCoverDigest ? { digest: draft.keepCoverDigest } : undefined
      const animField = draft.animation ? { upload: draft.animation.upload }
        : draft.keepAnimationDigest ? { digest: draft.keepAnimationDigest } : undefined
      const artMap = new Map((catalog.art || []).map(a => [a.id, a]))
      if (!coverField && ART_LIST_TEMPLATES.includes(draft.template) && draft.artIds?.length) {
        const picked = draft.artIds.map(id => artMap.get(id)).filter(Boolean)
        if (picked.length && !picked.some(a => matches(a, sample[0]))) sample[0] = picked[0].name
      }

      const nextCustom = [...(catalog.custom || [])]
      const nextEdits = { ...(catalog.edits || {}) }
      let nextSelected = [...(catalog.selected || [])]
      let nextOff = [...(catalog.off || [])]
      const nextOverrides = { ...(catalog.overrides || {}) }

      if (creating || original?.custom) {
        const entry = {
          id: creating ? draft.id : original.id,
          base: draft.base,
          template: draft.template,
          name,
          trigger,
          aliases: nextAliases,
          note,
          sample
        }
        if (draft.placement) entry.placement = draft.placement
        if (draft.ornament) entry.ornament = draft.ornament
        if (INTERACTIVE_TEMPLATES.includes(draft.template)) {
          entry.skin = draft.skin || 'vintage-cream'
          if (draft.emblem) entry.emblem = draft.emblem
          if (draft.labels) entry.labels = draft.labels
          if (draft.pins) entry.pins = draft.pins
        }
        if (coverField) entry.cover = coverField
        else if (ART_LIST_TEMPLATES.includes(draft.template)) entry.artIds = [...draft.artIds]
        else if (FIXED_IMAGE_TEMPLATES.includes(draft.template)) entry.imageId = draft.imageId
        if (animField) entry.animation = animField
        if (draft.stateMachine.trim()) entry.stateMachine = draft.stateMachine.trim()
        if (EFFECT_TEMPLATES.includes(draft.template)) entry.effect = draft.effect
        if (creating) {
          nextCustom.push(entry)
          nextSelected.push('custom/' + entry.id)
          nextOff = nextOff.filter(id => id !== 'custom')
        } else {
          const idx = nextCustom.findIndex(c => c.id === entry.id)
          if (idx >= 0) nextCustom[idx] = entry
          else nextCustom.push(entry)
        }
        if (EFFECT_TEMPLATES.includes(draft.template)) delete nextOverrides['custom/' + entry.id]
      } else if (original) {
        const edit = {
          name,
          trigger,
          aliases: nextAliases,
          note,
          sample
        }
        if (INTERACTIVE_TEMPLATES.includes(draft.template)) {
          edit.skin = draft.skin || 'vintage-cream'
          if (draft.emblem) edit.emblem = draft.emblem
          if (draft.labels) edit.labels = draft.labels
          if (draft.pins) edit.pins = draft.pins
        }
        if (coverField) edit.cover = coverField
        else if (ART_LIST_TEMPLATES.includes(draft.template) && draft.artIds?.length) edit.artIds = [...draft.artIds]
        else if (FIXED_IMAGE_TEMPLATES.includes(draft.template)) edit.imageId = draft.imageId
        if (animField) edit.animation = animField
        if (draft.stateMachine.trim()) edit.stateMachine = draft.stateMachine.trim()
        if (EFFECT_TEMPLATES.includes(draft.template)) {
          edit.effect = draft.effect
          delete nextOverrides[original.key]
        }
        nextEdits[original.key] = edit
      }

      const payload = {
        card: catalog.card,
        revision: catalog.revision,
        enabled: catalog.enabled,
        selected: nextSelected,
        off: nextOff,
        overrides: nextOverrides,
        custom: serializeCustomForSave(nextCustom),
        edits: serializeEditsForSave(nextEdits)
      }
      setSaveStatus('保存中…')
      setDraftError('')
      try {
        const res = await saveRpc(sessionId, payload)
        if (res?.view) {
          setCatalog(res.view)
        }
        refresh(catalog.card)
        setSaveStatus('已保存')
        setSaveError('')
        setDraft(null)
        setDraftDirty(false)
        setStack(prev => prev.slice(0, -1))
      } catch (err) {
        setSaveStatus('保存失败')
        setDraftError(err?.message || '保存失败，请检查输入')
      }
    }

    function removeCustom(item) {
      if (!catalog || !item) return
      const nextCustom = (catalog.custom || []).filter(c => c.id !== item.id)
      const nextSelected = (catalog.selected || []).filter(k => k !== item.key)
      const nextOverrides = { ...(catalog.overrides || {}) }
      delete nextOverrides[item.key]
      enqueueSave({ ...catalog, custom: nextCustom, selected: nextSelected, overrides: nextOverrides })
      setDraft(null)
      setDraftDirty(false)
      setStack(prev => prev.slice(0, -1))
    }

    function resetBuiltInEdit(item) {
      if (!catalog || !item) return
      const nextEdits = { ...(catalog.edits || {}) }
      delete nextEdits[item.key]
      const nextOverrides = { ...(catalog.overrides || {}) }
      delete nextOverrides[item.key]
      enqueueSave({ ...catalog, edits: nextEdits, overrides: nextOverrides })
      setDraft(null)
      setDraftDirty(false)
      setStack(prev => prev.slice(0, -1))
    }

    function renderBar(title, rightLabel, onRight) {
      return h('div', { className: 'pt-mgr-bar' },
        (!embedded || stack.length > 1) && h('button', { type: 'button', className: 'pt-mgr-btn pt-mgr-back', 'aria-label': '返回', onClick: () => popPage() }, '‹'),
        h('strong', null, title),
        saveStatus === '保存失败' && saveError
          ? h('button', { type: 'button', className: 'pt-mgr-btn pt-mgr-btn-danger', onClick: retrySave }, '重试保存')
          : h('span', { role: 'status', className: 'pt-mgr-status', 'data-error': saveStatus === '保存失败' }, saveStatus),
        onRight && h('button', { type: 'button', className: 'pt-mgr-btn', onClick: onRight }, rightLabel)
      )
    }

    function renderHome() {
      const prompt = compiled?.prompt || ''
      const activeItems = allItemsOf(catalog).filter(i => {
        if (i.template === 'dropcap') return false
        return catalog.selected.includes(i.key) && !catalog.off.includes(i.group)
      })
      return h('div', { className: 'pt-mgr' },
        renderBar('纸上剧场', '预览', () => pushPage({ page: 'preview' })),
        h('div', { className: 'pt-mgr-body' },
          cardName && h('p', { className: 'pt-mgr-sub' }, '当前人物卡 · ' + cardName),
          cardChanged && h('p', { role: 'alert', className: 'pt-mgr-alert' }, '人物卡已改变，请重新打开'),
          conflictText && h('p', { role: 'alert', className: 'pt-mgr-alert' }, conflictText),
          saveError && h('p', { role: 'alert', className: 'pt-mgr-alert' }, saveError),
          importError && h('p', { role: 'alert', className: 'pt-mgr-alert' }, importError),
          importNotice && h('p', { role: 'status', className: 'pt-mgr-ok' }, importNotice),
          (catalog.issues || []).map((msg, i) => h('p', { key: i, role: 'alert', className: 'pt-mgr-alert' }, msg)),
          h('div', { className: 'pt-mgr-sec' }, '基础设置'),
          h(SwitchRow, {
            label: '启用纸上剧场',
            checked: catalog.enabled,
            onChange: enabled => enqueueSave({ ...catalog, enabled })
          }),
          h('div', { className: 'pt-mgr-stat' },
            h('span', null, '提示词占用'),
            h('span', null, '约 ' + Math.round(prompt.length * 0.7) + ' tokens')
          ),
          printsInfo && printsInfo.totalFiles > 0 && (() => {
            const totalMb = (printsInfo.totalBytes / 1048576).toFixed(1)
            const doneCount = printsInfo.installedFiles + (printsInfo.progress?.done || 0)
            const shownDone = Math.min(printsInfo.totalFiles, doneCount)
            const pct = Math.round((shownDone / printsInfo.totalFiles) * 100)
            return h('div', { className: 'pt-mgr-card pt-mgr-prints' },
              h('div', { className: 'pt-mgr-prints-head' },
                h('strong', { className: 'pt-mgr-card-title', style: { marginBottom: 0 } }, '内置预制素材包'),
                h('span', { className: 'pt-mgr-prints-badge' + (printsInfo.ready ? ' is-ready' : '') },
                  printsInfo.downloading
                    ? `下载中 ${shownDone} / ${printsInfo.totalFiles}`
                    : printsInfo.ready
                      ? `已就绪 · ${totalMb} MB`
                      : printsInfo.installedFiles > 0
                        ? `已缓存 ${printsInfo.installedFiles} / ${printsInfo.totalFiles}`
                        : `未下载 · 约 ${totalMb} MB`
                )
              ),
              h('p', { className: 'pt-mgr-meta-line' },
                printsInfo.ready
                  ? '14 款内置互动道具的高清无字预制底图已缓存到本地，开启零制版极速低内存渲染。'
                  : '内置 14 款互动道具的无字预制底图托管于 media-assets 分支（约 ' + totalMb + ' MB）。按需下载后可跳过现场制版并显著降低内存；未下载时仍可正常阅读（自动降档绘制）。'
              ),
              (printsInfo.downloading || (printsInfo.installedFiles > 0 && !printsInfo.ready)) && h('div', { className: 'pt-mgr-prints-bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
                h('i', { style: { width: pct + '%' } })
              ),
              printsInfo.error && h('p', { role: 'alert', className: 'pt-mgr-alert' }, printsInfo.error),
              h('div', { className: 'pt-mgr-actions' },
                !printsInfo.ready && h('button', {
                  type: 'button',
                  className: 'pt-mgr-btn pt-mgr-btn-pill pt-mgr-btn-primary',
                  disabled: printsBusy || printsInfo.downloading,
                  onClick: handleDownloadPrints
                }, printsInfo.downloading
                  ? `正在下载 (${pct}%)…`
                  : printsInfo.installedFiles > 0
                    ? `继续下载素材包（剩余 ${printsInfo.missingFiles} 个）`
                    : `下载预制素材包（${totalMb} MB）`
                ),
                printsInfo.installedFiles > 0 && !printsInfo.downloading && h('button', {
                  type: 'button',
                  className: 'pt-mgr-btn pt-mgr-btn-pill',
                  disabled: printsBusy,
                  onClick: handleClearPrints
                }, '清理素材缓存')
              )
            )
          })(),
          h('div', { className: 'pt-mgr-sec' }, '组件包'),
          catalog.groups.map(group => {
            const total = group.items.length
            const selectedCount = group.items.filter(i => catalog.selected.includes(i.key)).length
            const enabled = !catalog.off.includes(group.id)
            const first = group.items.find(i => makeItemThumb(i)) || group.items[0]
            return h('div', { className: 'pt-mgr-row', key: group.id },
              h('button', {
                type: 'button',
                className: 'pt-mgr-row-main',
                'aria-label': '打开' + group.name,
                'aria-description': selectedCount + ' / ' + total + ' 个组件',
                onClick: () => { setSearch(''); setCategory(''); pushPage({ page: 'pack', groupId: group.id }) }
              },
                h(Thumb, { item: first }),
                h('span', { className: 'pt-mgr-row-text' },
                  h('strong', null, group.name),
                  h('small', null, selectedCount + ' / ' + total + ' 个组件')
                ),
                h('span', { 'aria-hidden': true }, '›')
              ),
              h(Switch, {
                label: '启用' + group.name,
                checked: enabled,
                onChange: () => enqueueSave({ ...catalog, off: toggle(catalog.off, group.id) })
              })
            )
          }),
          h('div', { className: 'pt-mgr-sec' }, (catalog.enabled ? '本卡已启用组件  ' : '本卡已选组件  ') + activeItems.length),
          !catalog.enabled && h('p', { className: 'pt-mgr-note' }, '开启后，模型可在正文里使用这些组件。关闭时仍可阅读原文。'),
          activeItems.length === 0 && h('p', { className: 'pt-mgr-note' }, '点开组件包，选择适合这张卡的组件。'),
          activeItems.length > 0 && h('div', { className: 'pt-mgr-grid' },
            activeItems.map(item => h('button', {
              key: item.key,
              type: 'button',
              className: 'pt-mgr-tile',
              onClick: () => item.template === 'dropcap' ? null : openItemEditor(item, item.group)
            },
              h(Thumb, { item }),
              h('span', null, item.name)
            ))
          ),
          h('button', {
            type: 'button',
            className: 'pt-mgr-create',
            onClick: () => openItemEditor(null, 'custom')
          }, '＋  新建组件'),
          h('button', {
            type: 'button',
            className: 'pt-mgr-create',
            onClick: () => pushPage({ page: 'studio', widgetId: '' })
          }, '小组件设计工坊（提示词 / 卡片工作台 / 沙盒预览）'),
          h('div', { className: 'pt-mgr-actions pt-mgr-io-bar' },
            h('input', {
              key: 'import-' + importInputKey,
              ref: importInputRef,
              type: 'file',
              className: 'pt-mgr-file',
              accept: '.dshpt,.zip,application/zip,application/octet-stream,.json',
              onChange: handlePickImportFile
            }),
            h('button', {
              type: 'button',
              className: 'pt-mgr-btn pt-mgr-btn-pill',
              disabled: importBusy,
              onClick: () => importInputRef.current?.click()
            }, importBusy ? '读取中…' : '导入素材包 (.dshpt)'),
            h('button', {
              type: 'button',
              className: 'pt-mgr-btn pt-mgr-btn-pill',
              disabled: exportBusy || activeItems.length === 0,
              onClick: () => exportPackFile({ scope: 'selected' })
            }, exportBusy ? '导出中…' : '导出已选 (.dshpt)')
          ),
          h('button', {
            type: 'button',
            className: 'pt-mgr-btn',
            style: { marginTop: '10px', paddingLeft: 0 },
            onClick: () => setPromptExpanded(v => !v)
          }, '发给模型的提示词    ' + (promptExpanded ? '⌃' : '⌄')),
          promptExpanded && h('pre', { className: 'pt-mgr-prompt' }, prompt || '当前不会附加组件说明')
        )
      )
    }

    function renderPack() {
      const group = catalog.groups.find(g => g.id === current.groupId)
      if (!group) return renderHome()
      const enabled = !catalog.off.includes(group.id)
      const q = search.trim()
      const availableCategories = CATEGORIES.filter(cat => group.items.some(i => templates[i.template]?.[0] === cat))
      const matchesList = group.items.filter(item => {
        if (category && templates[item.template]?.[0] !== category) return false
        if (!q) return true
        return [item.name, item.trigger, ...(item.aliases || [])].some(v => v && v.includes(q))
      })
      const allSelected = matchesList.length > 0 && matchesList.every(i => catalog.selected.includes(i.key))
      return h('div', { className: 'pt-mgr' },
        renderBar(group.name, '预览', () => pushPage({ page: 'preview' })),
        h('div', { className: 'pt-mgr-body' },
          h(SwitchRow, {
            label: '启用组件包',
            checked: enabled,
            onChange: () => enqueueSave({ ...catalog, off: toggle(catalog.off, group.id) })
          }),
          h('p', { className: 'pt-mgr-note' }, enabled ? (group.desc || '开启后本卡可选组件会进入提示词。') : '已关闭，保留包内的勾选。'),
          group.id === 'studio' && h('button', {
            type: 'button',
            className: 'pt-mgr-btn pt-mgr-btn-pill',
            style: { marginBottom: '8px' },
            onClick: () => pushPage({ page: 'studio', widgetId: '' })
          }, '打开小组件设计工坊'),
          h(SearchBox, {
            bare: true, panel: true, inputClassName: 'pt-mgr-input',
            label: '搜索名称、触发词或别名', value: search, onChange: setSearch
          }),
          availableCategories.length > 1 && h('div', { className: 'pt-mgr-strip', style: { marginTop: '8px' } },
            ['', ...availableCategories].map(cat => h('button', {
              key: cat || 'all',
              type: 'button',
              className: 'pt-mgr-btn' + (category === cat ? ' pt-mgr-btn-pill' : ''),
              'aria-pressed': category === cat,
              onClick: () => setCategory(cat)
            }, cat || '全部'))
          ),
          !matchesList.length
            ? h('p', { className: 'pt-mgr-note' }, '没有匹配的组件')
            : h(React.Fragment, null,
                h('div', { className: 'pt-mgr-stat' },
                  h('span', null, '共 ' + matchesList.length + ' 个组件'),
                  h('button', {
                    type: 'button',
                    className: 'pt-mgr-btn',
                    onClick: () => {
                      const nextSet = new Set(catalog.selected)
                      for (const it of matchesList) {
                        if (allSelected) nextSet.delete(it.key)
                        else nextSet.add(it.key)
                      }
                      enqueueSave({ ...catalog, selected: [...nextSet] })
                    }
                  }, allSelected ? '全不选' : '全选')
                ),
                matchesList.map(item => {
                  const checked = catalog.selected.includes(item.key)
                  return h('div', { className: 'pt-mgr-row', key: item.key },
                    h('input', {
                      type: 'checkbox',
                      className: 'pt-mgr-check',
                      'aria-label': '选择' + item.name,
                      checked,
                      onChange: () => enqueueSave({ ...catalog, selected: toggle(catalog.selected, item.key) })
                    }),
                    h(Thumb, { item, large: true, onClick: item.sample ? () => setQuickItem(item) : undefined }),
                    h('button', {
                      type: 'button',
                      className: 'pt-mgr-row-main',
                      onClick: () => item.template !== 'dropcap' && openItemEditor(item, group.id)
                    },
                      h('span', { className: 'pt-mgr-row-text' },
                        h('strong', null, item.name),
                        h('small', null, syntaxOf(item))
                      )
                    ),
                    item.template !== 'dropcap' && h('button', {
                      type: 'button',
                      className: 'pt-mgr-btn',
                      onClick: () => item.template === 'widget'
                        ? pushPage({ page: 'studio', widgetId: item.widgetId || item.id })
                        : openItemEditor(item, group.id)
                    }, item.template === 'widget' ? '工坊' : '编辑')
                  )
                })
              ),
          group.id === 'custom' && h('button', {
            type: 'button',
            className: 'pt-mgr-create',
            onClick: () => openItemEditor(null, 'custom')
          }, '＋  新建组件'),
          group.items.length > 0 && h('div', { className: 'pt-mgr-actions pt-mgr-io-bar' },
            h('button', {
              type: 'button',
              className: 'pt-mgr-btn pt-mgr-btn-pill',
              disabled: exportBusy,
              onClick: () => exportPackFile({ scope: 'group', groupId: group.id })
            }, exportBusy ? '导出中…' : '导出此组件包 (.dshpt)')
          )
        )
      )
    }

    function renderEditor() {
      if (!draft) return renderHome()
      const creating = current.creating
      const original = !creating ? allItemsOf(catalog).find(i => i.key === current.itemKey) : null
      const { catalog: previewCatalog, item: previewItem } = buildDraftCatalog(catalog, draft, creating)
      const tarot = draft.template === 'tarot'
      const previewMarker = tarot && draft.previewCard
        ? marker({ ...previewItem, sample: [draft.previewCard, draft.previewDirection || '正位', '牌面预览', '正式牌义随剧情显示。'] })
        : marker(previewItem)
      const showArtList = ART_LIST_TEMPLATES.includes(draft.template)
      const showFixedImage = FIXED_IMAGE_TEMPLATES.includes(draft.template)
      const showEffects = EFFECT_TEMPLATES.includes(draft.template)
      const showSkin = INTERACTIVE_TEMPLATES.includes(draft.template)
      const selectedArtIds = new Set(draft.artIds || [])
      const artChoices = catalog.art || []
      const availableEffects = Object.entries(effects).filter(([key]) =>
        key !== 'rive' || draft.hasExistingRive || Boolean(draft.animation)
      )
      return h('div', { className: 'pt-mgr' },
        renderBar(creating ? '新建组件' : '编辑组件', '保存', saveDraft),
        h('div', { className: 'pt-mgr-body' },
          draftError && h('p', { role: 'alert', className: 'pt-mgr-alert' }, draftError),
          h('div', { className: 'pt-mgr-preview-box' },
            h(Demo, { catalog: previewCatalog, source: previewMarker, plain: false })
          ),
          tarot && h('div', { className: 'pt-mgr-actions' },
            h('select', {
              className: 'pt-mgr-select', 'aria-label': '试翻牌面', value: draft.previewCard || '',
              onChange: e => setDraft({ ...draft, previewCard: e.target.value })
            }, h('option', { value: '' }, '试翻牌面（78 张）'),
            [...new Set(tarotDeck.map(card => card.group))].map(group =>
              h('optgroup', { key: group, label: group }, tarotDeck.filter(card => card.group === group).map(card =>
                h('option', { key: card.key, value: card.name }, card.name))))),
            draft.previewCard && h('button', {
              type: 'button', className: 'pt-mgr-btn',
              onClick: () => setDraft({ ...draft, previewDirection: draft.previewDirection === '逆位' ? '正位' : '逆位' })
            }, draft.previewDirection === '逆位' ? '切为正位' : '切为逆位')
          ),
          h('p', { className: 'pt-mgr-note' }, syntaxOf(previewItem)),
          creating && h(React.Fragment, null,
            h('div', { className: 'pt-mgr-sec' }, '显示样式'),
            h('div', { className: 'pt-mgr-strip' },
              TEMPLATE_ORDER.map(tpl => {
                const sampleBase = allItemsOf(catalog).find(i => i.template === tpl)
                return h('button', {
                  key: tpl,
                  type: 'button',
                  className: 'pt-mgr-btn' + (draft.template === tpl ? ' pt-mgr-btn-pill' : ''),
                  'aria-pressed': draft.template === tpl,
                  onClick: () => selectTemplate(tpl)
                }, sampleBase?.name || tpl)
              })
            )
          ),
          showSkin && h(React.Fragment, null,
            h('div', { className: 'pt-mgr-sec' }, '默认材质风格'),
            h('select', {
              className: 'pt-mgr-select',
              'aria-label': '默认材质风格',
              value: draft.skin || 'vintage-cream',
              onChange: e => patchDraft({ skin: e.target.value })
            }, Object.entries(skinOptions(draft.template)).map(([key, label]) => h('option', { key, value: key }, label))),
            h('p', { className: 'pt-mgr-note' }, '模型生成时可随剧情自动切换材质、抬头、印章、封条与徽章，此处仅作为默认兜底。')
          ),
          (showArtList || showFixedImage) && h(React.Fragment, null,
            h('div', { className: 'pt-mgr-sec' }, tarot ? '牌背底图（可选）' : showSkin && !showArtList ? '表面纹理 / 底图（可选）' : '画面'),
            tarot && h('p', { className: 'pt-mgr-note' }, '选图和上传只改变牌背。正面按正文中的牌名匹配韦特塔罗，试翻只用于预览。'),
            !draft.coverPreview && showArtList && h('div', { className: 'pt-mgr-art-grid' },
              artChoices.map(art => h('button', {
                key: art.id,
                type: 'button',
                className: 'pt-mgr-art-chip',
                'aria-pressed': selectedArtIds.has(art.id),
                onClick: () => {
                  const next = selectedArtIds.has(art.id)
                    ? draft.artIds.filter(id => id !== art.id)
                    : [...draft.artIds, art.id]
                  if (!next.length) return
                  const nextSample = [...draft.sample]
                  const validNames = next.map(id => artChoices.find(a => a.id === id)).filter(Boolean)
                  if (!validNames.some(a => matches(a, nextSample[0]))) nextSample[0] = validNames[0].name
                  patchDraft({ artIds: next, sample: nextSample })
                }
              },
                h('img', { src: art.src, alt: art.name }),
                h('span', null, art.name)
              ))
            ),
            !draft.coverPreview && showFixedImage && h('div', { className: 'pt-mgr-art-grid' },
              h('button', {
                type: 'button',
                className: 'pt-mgr-art-chip',
                'aria-pressed': draft.imageId === '',
                onClick: () => patchDraft({ imageId: '' })
              }, h('span', { style: { padding: '18px 0' } }, tarot ? '默认牌背' : '无图')),
              artChoices.map(art => h('button', {
                key: art.id,
                type: 'button',
                className: 'pt-mgr-art-chip',
                'aria-pressed': draft.imageId === art.id,
                onClick: () => patchDraft({ imageId: art.id })
              },
                h('img', { src: art.src, alt: art.name }),
                h('span', null, art.name)
              ))
            ),
            h('div', { className: 'pt-mgr-actions' },
              h('input', {
                key: 'cover-' + fileInputKey,
                ref: coverInputRef,
                type: 'file',
                accept: 'image/png,image/jpeg,image/webp',
                className: 'pt-mgr-file',
                onChange: handlePickCover
              }),
              h('button', {
                type: 'button',
                className: 'pt-mgr-btn pt-mgr-btn-pill',
                onClick: () => coverInputRef.current?.click()
              }, '上传图片'),
              draft.coverPreview && h('button', {
                type: 'button',
                className: 'pt-mgr-btn',
                onClick: () => patchDraft({ cover: null, coverPreview: '', keepCoverDigest: '' })
              }, '清除上传图')
            )
          ),
          showEffects && h(React.Fragment, null,
            h('div', { className: 'pt-mgr-sec' }, '画面动效'),
            h('select', {
              className: 'pt-mgr-select',
              'aria-label': '画面动效',
              value: draft.effect,
              onChange: e => patchDraft({ effect: e.target.value })
            }, availableEffects.map(([key, label]) => h('option', { key, value: key }, label))),
            h('div', { className: 'pt-mgr-actions' },
              h('input', {
                key: 'rive-' + fileInputKey,
                ref: riveInputRef,
                type: 'file',
                accept: '.riv,application/octet-stream',
                className: 'pt-mgr-file',
                onChange: handlePickRive
              }),
              h('button', {
                type: 'button',
                className: 'pt-mgr-btn pt-mgr-btn-pill',
                onClick: () => riveInputRef.current?.click()
              }, '上传 Rive 动画 (.riv)'),
              (draft.animation || draft.keepAnimationDigest) && h('button', {
                type: 'button',
                className: 'pt-mgr-btn',
                onClick: () => patchDraft({ animation: null, keepAnimationDigest: '', hasExistingRive: false, effect: 'still' })
              }, '清除动画')
            ),
            (draft.animation || draft.keepAnimationDigest || draft.hasExistingRive) && h(React.Fragment, null,
              h('div', { className: 'pt-mgr-sec' }, '状态机名称'),
              h('input', {
                type: 'text',
                className: 'pt-mgr-input',
                placeholder: '可选，如 State Machine 1',
                value: draft.stateMachine,
                onChange: e => patchDraft({ stateMachine: e.target.value })
              })
            )
          ),
          h('div', { className: 'pt-mgr-sec' }, '组件名称'),
          h('input', {
            type: 'text',
            className: 'pt-mgr-input',
            placeholder: '例如 港口密函',
            value: draft.name,
            onChange: e => patchDraft({ name: e.target.value })
          }),
          h('div', { className: 'pt-mgr-sec' }, '触发词'),
          h('input', {
            type: 'text',
            className: 'pt-mgr-input',
            placeholder: creating ? '留空时使用组件名称' : '例如 密函',
            value: draft.trigger,
            onChange: e => patchDraft({ trigger: e.target.value })
          }),
          h('div', { className: 'pt-mgr-sec' }, '别名'),
          h('input', {
            type: 'text',
            className: 'pt-mgr-input',
            placeholder: '多个别名用逗号分隔',
            value: draft.aliasesText,
            onChange: e => patchDraft({ aliasesText: e.target.value })
          }),
          h('div', { className: 'pt-mgr-sec' }, '给模型的使用说明'),
          h('textarea', {
            className: 'pt-mgr-textarea',
            rows: 3,
            placeholder: '什么时候适合使用这个组件',
            value: draft.note,
            onChange: e => patchDraft({ note: e.target.value })
          }),
          !creating && original && h('div', { className: 'pt-mgr-actions', style: { marginTop: '18px' } },
            catalog.selected.includes(original.key) && h('button', {
              type: 'button',
              className: 'pt-mgr-btn pt-mgr-btn-danger',
              onClick: () => {
                enqueueSave({ ...catalog, selected: catalog.selected.filter(k => k !== original.key) })
                setDraft(null)
                setDraftDirty(false)
                setStack(prev => prev.slice(0, -1))
              }
            }, '移出本卡'),
            original.custom && h('button', {
              type: 'button',
              className: 'pt-mgr-btn pt-mgr-btn-danger',
              onClick: () => removeCustom(original)
            }, '删除自建组件'),
            !original.custom && original.edited && h('button', {
              type: 'button',
              className: 'pt-mgr-btn',
              onClick: () => resetBuiltInEdit(original)
            }, '恢复默认设置')
          )
        )
      )
    }

    function renderPreview() {
      const scene = scenes[sceneIdx]
      const demoKeys = scene?.id?.startsWith('demo-') && Array.isArray(scene.keys) ? scene.keys : null
      const previewCatalog = buildPreviewCatalog(catalog, [...pinnedPreviewKeys, ...(demoKeys || [])])
      const text = stories[sceneIdx] ?? scene?.text ?? ''
      function writeStory(value) {
        setStories(prev => {
          const next = prev.slice()
          next[sceneIdx] = value
          return next
        })
      }
      const shownText = streamLen > 0 ? text.slice(0, streamLen) : text
      const insertGroups = (catalog.groups || []).filter(g => (g.items || []).some(i => i.template !== 'dropcap' && i.sample))
      const activeGroupId = insertGroups.some(g => g.id === insertGroup) ? insertGroup : ''
      const insertableList = (activeGroupId
        ? (insertGroups.find(g => g.id === activeGroupId)?.items || [])
        : insertGroups.flatMap(g => g.items || [])
      ).filter(i => i.template !== 'dropcap' && i.sample)
      function startStream() {
        if (streamLen > 0) { stopStream(); return }
        let len = 0
        function step() {
          len = Math.min(text.length, len + 6)
          setStreamLen(len)
          if (len < text.length) streamTimerRef.current = setTimeout(step, 65)
          else { streamTimerRef.current = null; setStreamLen(0) }
        }
        step()
      }
      function insertMarker(item) {
        const snippet = (text.trimEnd() ? '\n\n' : '') + marker(item) + '\n\n'
        const el = storyInputRef.current
        const rawPos = storyCursorRef.current !== null
          ? storyCursorRef.current
          : (el && document.activeElement === el && typeof el.selectionEnd === 'number' ? el.selectionEnd : text.length)
        const pos = Math.max(0, Math.min(text.length, rawPos))
        const nextText = text.slice(0, pos) + snippet + text.slice(pos)
        const nextCursor = pos + snippet.length
        storyCursorRef.current = nextCursor
        stopStream()
        setPinnedPreviewKeys(prev => [item.key, ...prev.filter(k => k !== item.key)])
        writeStory(nextText)
        if (el) {
          requestAnimationFrame(() => {
            try { el.setSelectionRange(nextCursor, nextCursor) } catch {}
          })
        }
      }
      return h('div', { className: 'pt-mgr' },
        renderBar('预览效果', '完成', () => popPage(true)),
        h('div', { className: 'pt-mgr-body' },
          h('div', { className: 'pt-mgr-strip' },
            scenes.map((scene, i) => h('button', {
              key: scene.id,
              type: 'button',
              className: 'pt-mgr-btn' + (sceneIdx === i ? ' pt-mgr-btn-pill' : ''),
              onClick: () => { stopStream(); storyCursorRef.current = null; setSceneIdx(i) }
            }, scene.shortTitle))
          ),
          h('div', { className: 'pt-mgr-sec' }, '试写正文'),
          h('textarea', {
            ref: storyInputRef,
            className: 'pt-mgr-textarea',
            rows: 6,
            placeholder: '在这里输入故事和组件，或点下方按钮实时插入任意组件',
            value: text,
            onSelect: e => { storyCursorRef.current = e.target.selectionEnd },
            onKeyUp: e => { storyCursorRef.current = e.target.selectionEnd },
            onClick: e => { storyCursorRef.current = e.target.selectionEnd },
            onChange: e => {
              stopStream()
              storyCursorRef.current = e.target.selectionEnd
              const value = e.target.value
              writeStory(value)
            }
          }),
          insertGroups.length > 1 && h('div', { className: 'pt-mgr-strip', 'aria-label': '筛选可插入组件组' },
            [{ id: '', name: '全部组件' }, ...insertGroups].map(g => h('button', {
              key: g.id || 'all',
              type: 'button',
              className: 'pt-mgr-btn' + (activeGroupId === g.id ? ' pt-mgr-btn-pill' : ''),
              'aria-pressed': activeGroupId === g.id,
              onClick: () => setInsertGroup(g.id)
            }, g.name))
          ),
          insertableList.length > 0 && h('div', { className: 'pt-mgr-strip', 'aria-label': '插入组件' },
            insertableList.map(item => h('button', {
              key: item.key,
              type: 'button',
              className: 'pt-mgr-btn',
              title: item.name + ' · ' + syntaxOf(item),
              onClick: () => insertMarker(item)
            }, '＋ ' + item.trigger))
          ),
          h('div', { className: 'pt-mgr-strip' },
            [['book', '书卷'], ['quiet', '藏栏'], ['stream', '连读']].map(([key, label]) => h('button', {
              key,
              type: 'button',
              className: 'pt-mgr-btn' + (readingMode === key ? ' pt-mgr-btn-pill' : ''),
              onClick: () => setReadingMode(key)
            }, label))
          ),
          h('p', { className: 'pt-mgr-note' },
            '可实时插入和试用目录内任意组件，不会改变本卡已选组件。' + (!catalog.enabled ? '本卡总开关仍未开启。' : '')
          ),
          h('div', { className: 'pt-mgr-strip' },
            h('button', {
              type: 'button',
              className: 'pt-mgr-btn',
              onClick: () => {
                stopStream()
                storyCursorRef.current = null
                writeStory(scenes[sceneIdx].text)
              }
            }, '恢复默认'),
            h('button', {
              type: 'button',
              className: 'pt-mgr-btn',
              onClick: () => setPlain(v => !v)
            }, plain ? '查看组件' : '纯文本'),
            h('button', {
              type: 'button',
              className: 'pt-mgr-btn',
              onClick: startStream
            }, streamLen > 0 ? '停止流式' : '模拟流式')
          ),
          h('div', { className: 'pt-mgr-preview-box' },
            h(Demo, { catalog: previewCatalog, source: shownText, plain, streaming: streamLen > 0, readingMode })
          )
        )
      )
    }

    function renderImport() {
      const preview = current.preview
      if (!preview) return renderHome()
      const pack = preview.pack || {}
      const stats = preview.stats || {}
      const conflicts = Array.isArray(preview.conflicts) ? preview.conflicts : []
      const warnings = Array.isArray(preview.warnings) ? preview.warnings : []
      const existing = preview.existingPack || null
      return h('div', { className: 'pt-mgr' },
        renderBar('导入素材包'),
        h('div', { className: 'pt-mgr-body' },
          importError && h('p', { role: 'alert', className: 'pt-mgr-alert' }, importError),
          h('div', { className: 'pt-mgr-card' },
            h('strong', { className: 'pt-mgr-card-title' }, pack.name || pack.id || '纸上剧场素材包'),
            h('p', { className: 'pt-mgr-sub' }, [
              pack.version ? 'v' + pack.version : '',
              pack.author || '',
              pack.license || '',
              pack.id ? 'ID: ' + pack.id : ''
            ].filter(Boolean).join(' · ')),
            pack.description && h('p', { className: 'pt-mgr-note' }, pack.description),
            h('p', { className: 'pt-mgr-meta-line' },
              (stats.items || 0) + ' 个组件 · ' +
              (stats.images || 0) + ' 张图片 · ' +
              (stats.animations || 0) + ' 个动效 · ' +
              formatPackBytes(stats.bytes)
            )
          ),
          warnings.map((w, i) => h('p', { key: 'w-' + i, className: 'pt-mgr-warn' }, w)),
          existing && h('div', { className: 'pt-mgr-box' },
            h('div', { className: 'pt-mgr-sec', style: { marginTop: 0 } }, '检测到已安装同 ID 素材包'),
            h('p', { className: 'pt-mgr-note' },
              '现有素材包：' + (existing.packName || existing.packId) +
              (existing.version ? '（v' + existing.version + '）' : '')
            ),
            h('label', { className: 'pt-mgr-radio' },
              h('input', {
                type: 'radio',
                name: 'pt-import-mode',
                checked: importMode === 'update',
                onChange: () => setImportMode('update')
              }),
              '覆盖更新已有素材包'
            ),
            h('label', { className: 'pt-mgr-radio' },
              h('input', {
                type: 'radio',
                name: 'pt-import-mode',
                checked: importMode === 'keep-both',
                onChange: () => setImportMode('keep-both')
              }),
              '保留两份（安装为新素材包）'
            )
          ),
          conflicts.length > 0 && h('div', { className: 'pt-mgr-box pt-mgr-box-warn' },
            h('div', { className: 'pt-mgr-sec', style: { marginTop: 0 } }, '触发词冲突（' + conflicts.length + '）'),
            h('p', { className: 'pt-mgr-note' }, '以下触发词已在本卡生效；确认导入后冲突组件将跳过勾选，不会覆盖现有组件。'),
            conflicts.map((c, i) => h('p', { key: 'c-' + i, className: 'pt-mgr-conflict-row' },
              '「' + c.word + '」：' + c.incomingItemName + ' ↔ ' + c.existingGroupName + ' / ' + c.existingItemName
            ))
          ),
          h('div', { className: 'pt-mgr-sec' }, '导入选项'),
          h(SwitchRow, { label: '导入后绑定到当前人物卡', checked: importBind, onChange: setImportBind }),
          importBind && h(SwitchRow, { label: '自动勾选无冲突组件', checked: importSelectNew, onChange: setImportSelectNew }),
          h('div', { className: 'pt-mgr-sec' }, '包含组件（' + (preview.items || []).length + '）'),
          (preview.items || []).map(it => h('div', { key: it.id, className: 'pt-mgr-row' },
            h('span', { className: 'pt-mgr-row-text' },
              h('strong', null, it.name),
              h('small', null, [it.category, it.trigger ? '触发词：' + it.trigger : '自动排版'].filter(Boolean).join(' · '))
            )
          )),
          Array.isArray(preview.scenes) && preview.scenes.length > 0 && h(React.Fragment, null,
            h('div', { className: 'pt-mgr-sec' }, '附带试写样文（' + preview.scenes.length + '）'),
            preview.scenes.map(sc => h('p', { key: sc.id, className: 'pt-mgr-note' }, '· ' + sc.title))
          ),
          h('div', { className: 'pt-mgr-actions', style: { marginTop: '18px' } },
            h('button', {
              type: 'button',
              className: 'pt-mgr-create',
              style: { marginTop: 0, flex: 1 },
              disabled: importBusy,
              onClick: () => confirmImport(preview)
            }, importBusy ? '正在导入…' : '确认导入'),
            h('button', {
              type: 'button',
              className: 'pt-mgr-btn',
              disabled: importBusy,
              onClick: () => popPage()
            }, '取消')
          )
        )
      )
    }

    let content
    if (!catalog) {
      content = h('div', { className: 'pt-mgr-body' },
        loadError ? h('p', { role: 'alert', className: 'pt-mgr-alert' }, loadError) : '正在读取本卡素材…'
      )
    } else if (current.page === 'pack') content = renderPack()
    else if (current.page === 'editor') content = renderEditor()
    else if (current.page === 'preview') content = renderPreview()
    else if (current.page === 'import') content = renderImport()
    else if (current.page === 'studio') {
      content = h(widgetStudio.StudioView, {
        sessionId,
        initialWidgetId: current.widgetId || '',
        onBack: () => popPage(true),
        onSaved: () => {
          widgetHtmlCache.clear()
          read(sessionId).then(next => {
            setCatalog(next)
          }).catch(() => {})
          refresh()
        },
        onOpenWorkbench: detail => {
          if (customOpenWorkbench) {
            customOpenWorkbench(detail)
            return
          }
          onClose()
          window.dispatchEvent(new CustomEvent('dsh-tavern-paper-widget-design', { detail }))
        }
      })
    }
    else content = renderHome()

    return h(React.Fragment, null,
      h(LargeModal, {
        open: true,
        embedded,
        canBack: stack.length > 1,
        title: current.page === 'studio' ? '小组件设计工坊' : '纸上剧场',
        subtitle: current.page === 'studio' ? '全局小组件库' : cardName,
        onClose: () => popPage(false),
        className: current.page === 'studio' ? 'pt-editor pt-studio-editor' : 'pt-editor'
      }, content),
      quickItem && h(LargeModal, {
        open: true,
        title: quickItem.name,
        subtitle: syntaxOf(quickItem),
        onClose: () => setQuickItem(null),
        className: 'pt-editor'
      }, h('div', { className: 'pt-mgr-body' },
        h('div', { className: 'pt-mgr-preview-box' },
          h(Demo, {
            catalog: { ...catalog, enabled: true, selected: [quickItem.key], off: [] },
            source: marker(quickItem),
            plain: false
          })
        ),
        quickItem.note && h('p', { className: 'pt-mgr-note' }, quickItem.note)
      ))
    )
  }

  function manage(sessionId) {
    if (!sessionId) return
    closeEditor?.()
    const container = document.createElement('div')
    document.body.append(container)
    const root = deps.createRoot(container)
    function close() {
      if (closeEditor !== close) return
      closeEditor = null
      root.unmount()
      container.remove()
    }
    closeEditor = close
    root.render(h(Editor, { sessionId, onClose: close }))
  }

  return { useReading, manage, Editor, refresh, read, save: saveRpc, summary: summaryOf, project, Demo }
}
