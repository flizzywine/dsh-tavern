import { renderPreviewDocument } from './mount.js'

const theme = document.createElement('style')
theme.textContent = __DSH_PAPER_TOKENS__
document.head.append(theme)

const scripts = new Map()
const blobs = new Map()
const widgetHtmlCache = new Map()
let port = null
let preview = null
let resizeObserver = null
let pixiPromise = null
let lastHeight = -1

function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = src
      s.onload = () => resolve()
      s.onerror = () => { scripts.delete(src); reject(new Error('脚本加载失败：' + src)) }
      document.head.append(s)
    }))
  }
  return scripts.get(src)
}

function loadPixi() {
  pixiPromise ??= loadScript('/api/dsh-tavern/vendor/runtime-assets/pixi/pixi.min.js')
    .then(() => window.PIXI)
    .catch(err => { pixiPromise = null; throw err })
  return pixiPromise
}

async function loadWidgetHtml(widgetId, widgetVersion) {
  const key = `${widgetId}@${widgetVersion || 0}`
  if (widgetHtmlCache.has(key)) return widgetHtmlCache.get(key)
  const res = await fetch('/api/dsh-tavern/paperTheater', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: 'widgetRuntimeHtml', id: widgetId })
  })
  if (!res.ok) throw new Error('小组件加载失败：HTTP ' + res.status)
  const payload = await res.json()
  const html = String(payload?.html || '')
  if (html) widgetHtmlCache.set(key, html)
  return html
}

function base64ToBlobUrl(id, payload) {
  const signature = payload.mime + ':' + payload.data.length + ':' + payload.data.slice(0, 32)
  const cached = blobs.get(id)
  if (cached && cached.signature === signature) return cached.url
  if (cached) URL.revokeObjectURL(cached.url)
  const bin = atob(payload.data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const url = URL.createObjectURL(new Blob([bytes], { type: payload.mime || 'application/octet-stream' }))
  blobs.set(id, { signature, url })
  return url
}

function applyUploads(catalog, uploads) {
  const used = new Set()
  const resolved = {}
  if (uploads && typeof uploads === 'object') {
    for (const [key, item] of Object.entries(uploads)) {
      if (!item?.data) continue
      used.add(key)
      resolved[key] = base64ToBlobUrl(key, item)
    }
  }
  for (const [key, entry] of blobs) {
    if (!used.has(key)) {
      URL.revokeObjectURL(entry.url)
      blobs.delete(key)
    }
  }
  if (!catalog || !Object.keys(resolved).length) return catalog
  const rewrite = url => (typeof url === 'string' && url.startsWith('upload:') && resolved[url.slice(7)]) || url
  return {
    ...catalog,
    groups: (catalog.groups || []).map(group => ({
      ...group,
      items: (group.items || []).map(item => {
        const next = { ...item }
        if (next.image?.src) next.image = { ...next.image, src: rewrite(next.image.src) }
        if (Array.isArray(next.art)) next.art = next.art.map(a => a?.src ? { ...a, src: rewrite(a.src) } : a)
        if (next.rive) next.rive = rewrite(next.rive)
        return next
      })
    }))
  }
}

function reportHeight() {
  if (!port || !preview) return
  const h = Math.ceil(Math.max(preview.page.scrollHeight, preview.page.getBoundingClientRect().height))
  if (h !== lastHeight && h >= 0) {
    lastHeight = h
    try { port.postMessage(JSON.stringify({ type: 'height', height: h })) } catch {}
  }
}

function handleRender(data) {
  const root = document.getElementById('root')
  if (!root) return
  const catalog = applyUploads(data.catalog, data.uploads)
  const opts = {
    catalog,
    text: data.text || '',
    plain: Boolean(data.plain),
    streaming: Boolean(data.streaming),
    readingMode: data.readingMode || 'book',
    dark: Boolean(data.dark),
    reduced: typeof data.reduced === 'boolean' ? data.reduced : undefined,
    loadPixi,
    loadScript,
    loadWidgetHtml
  }
  if (!preview) {
    preview = renderPreviewDocument(root, opts)
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(reportHeight)
      resizeObserver.observe(preview.page)
    }
    preview.page.addEventListener('load', reportHeight, true)
  } else {
    preview.update(opts)
  }
  lastHeight = -1
  requestAnimationFrame(reportHeight)
}

window.addEventListener('message', event => {
  if (!event.isTrusted || event.data !== 'dsh-paper-preview-v1' || !event.ports?.[0]) return
  if (port) {
    try { port.close() } catch {}
  }
  port = event.ports[0]
  port.onmessage = msg => {
    try {
      const data = JSON.parse(msg.data)
      if (data && (data.type === 'render' || (!data.type && data.catalog && typeof data.text === 'string'))) {
        handleRender(data)
      }
    } catch {}
  }
  try { port.postMessage(JSON.stringify({ type: 'ready' })) } catch {}
})
