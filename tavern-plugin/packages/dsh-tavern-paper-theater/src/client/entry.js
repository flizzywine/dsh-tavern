// 独立纸上剧场插件浏览器端入口（由 build.mjs 打包并外包为 __ModuleLoader__ 模块）。
import { callHost } from './transport.js'
import React from 'react'
import ReactDOM from 'react-dom'
import { createPaperWeb } from '../../../../src/client/paper/client.js'
import { mountCard } from '../../../../src/client/paper/mount.js'
import { compileReading, splitReading } from '../../../../lib/paper-theater/contract.js'

const PLUGIN_ID = 'dsh-tavern-paper-theater'
const PANEL_ID = 'paper-theater'
const HEADER_TOOL_ID = 'paper-theater'
const STYLE_ID = 'dsh-paper-theater-plugin-style'
const ICON_PATH = 'M3 5h18v14H3z M3 6l9 7 9-7 M3 18l6-6m6 0 6 6'
const MARKER_PATTERN = /^[ \t]*【[^【】\r\n]+】[ \t]*$/gm

const h = React.createElement
const { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = React

const PLUGIN_SHELL_CSS = `
.pt-plugin-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-2, #f7f4ee);
  color: var(--dsw-alias-label-primary, #1f1b16);
}
.pt-plugin-debug-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(31, 27, 22, 0.12));
  background: var(--dsw-alias-bg-layer-1, #fffdf9);
  font-size: 12px;
  flex-shrink: 0;
}
.pt-plugin-debug-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.pt-plugin-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(154, 53, 39, 0.12);
  color: #9a3527;
  white-space: nowrap;
}
.pt-plugin-badge.is-on {
  background: rgba(34, 130, 82, 0.14);
  color: #1f6f46;
}
.pt-plugin-debug-controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.pt-plugin-chip {
  appearance: none;
  border: 1px solid var(--dsw-alias-border-l2, rgba(31, 27, 22, 0.16));
  background: transparent;
  color: inherit;
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11px;
  line-height: 1.5;
  cursor: pointer;
}
.pt-plugin-chip:hover {
  background: rgba(31, 27, 22, 0.06);
}
.pt-plugin-chip.is-active {
  background: var(--dsw-alias-brand-primary, #7c3f2c);
  border-color: var(--dsw-alias-brand-primary, #7c3f2c);
  color: #fff;
}
.pt-plugin-panel-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
}
.pt-plugin-embedded {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
.pt-plugin-embedded-content {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.pt-plugin-panel-body .pt-plugin-embedded {
  margin-inline: auto;
  width: 100%;
}
.pt-viewport-phone .pt-plugin-embedded { width: 390px; }
.pt-viewport-tablet .pt-plugin-embedded { width: 768px; }
.pt-plugin-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10020;
  background: rgba(15, 13, 11, 0.52);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.pt-plugin-modal {
  width: min(760px, 100%);
  max-height: min(88vh, 900px);
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  overflow: hidden;
  background: var(--dsw-alias-bg-layer-1, #fffdf9);
  color: var(--dsw-alias-label-primary, #1f1b16);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.3);
}
.pt-plugin-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(31, 27, 22, 0.12));
}
.pt-plugin-modal-head strong {
  font-size: 14px;
}
.pt-plugin-modal-body {
  flex: 1 1 auto;
  overflow: auto;
  padding: 12px;
}
.pt-plugin-toast {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  z-index: 10040;
  padding: 8px 14px;
  border-radius: 999px;
  background: rgba(24, 21, 18, 0.92);
  color: #fff;
  font-size: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  pointer-events: none;
}
`

function ensureStyleInjected() {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  // __PAPER_THEATER_CSS__ 由 build.mjs 替换为 paper.css 内容
  const baseCss = typeof __PAPER_THEATER_CSS__ === 'string' ? __PAPER_THEATER_CSS__ : ''
  style.textContent = baseCss + '\n' + PLUGIN_SHELL_CSS
  ;(document.head || document.documentElement).appendChild(style)
}

function showToast(message) {
  if (typeof document === 'undefined' || !document.body) return
  const node = document.createElement('div')
  node.className = 'pt-plugin-toast'
  node.textContent = String(message || '')
  document.body.appendChild(node)
  setTimeout(() => { try { node.remove() } catch {} }, 3200)
}

function copyToClipboard(text) {
  const value = String(text || '')
  if (!value) return Promise.resolve(false)
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(value).then(() => true, () => false)
  }
  return Promise.resolve(false)
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      const idx = text.indexOf(',')
      resolve(idx >= 0 ? text.slice(idx + 1) : text)
    }
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

function base64ToBlob(base64, mime = 'application/octet-stream') {
  const bin = atob(String(base64 || ''))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

const scriptPromises = new Map()
function loadScriptSafe(url) {
  if (!url || typeof document === 'undefined') return Promise.resolve(null)
  if (scriptPromises.has(url)) return scriptPromises.get(url)
  const promise = new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = url
    s.async = true
    s.onload = () => resolve(true)
    s.onerror = () => {
      scriptPromises.delete(url)
      reject(new Error('脚本加载失败：' + url))
    }
    ;(document.head || document.documentElement).appendChild(s)
  })
  scriptPromises.set(url, promise)
  return promise
}

function loadPixiSafe() {
  if (typeof window !== 'undefined' && window.PIXI) return Promise.resolve(window.PIXI)
  return loadScriptSafe('/api/dsh-tavern/vendor/runtime-assets/pixi/pixi.min.js').then(() => window.PIXI)
}

function createReadingStore(callRpc) {
  const cache = new Map()
  const listeners = new Set()
  const EMPTY = { catalog: null, compiled: null, loading: false, error: '' }

  function emit() {
    for (const fn of listeners) {
      try { fn() } catch {}
    }
  }

  function getSnapshot(sessionId) {
    if (!sessionId) return EMPTY
    return cache.get(sessionId) || EMPTY
  }

  async function refresh(sessionId) {
    if (!sessionId) return null
    const prev = cache.get(sessionId) || EMPTY
    const nextToken = (prev.token || 0) + 1
    cache.set(sessionId, { ...prev, loading: true, error: '', token: nextToken })
    emit()
    try {
      const catalog = await callRpc({ op: 'read' }, sessionId)
      const current = cache.get(sessionId)
      if (current && current.token !== nextToken) return current.catalog
      const compiled = catalog ? compileReading(catalog) : null
      cache.set(sessionId, { catalog, compiled, loading: false, error: '', token: nextToken })
      emit()
      return catalog
    } catch (error) {
      const current = cache.get(sessionId)
      if (current && current.token !== nextToken) return null
      cache.set(sessionId, {
        catalog: prev.catalog,
        compiled: prev.compiled,
        loading: false,
        error: String(error?.message || error),
        token: nextToken
      })
      emit()
      return null
    }
  }

  function ensure(sessionId) {
    if (!sessionId) return
    const cur = cache.get(sessionId)
    if (!cur) void refresh(sessionId)
  }

  function subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }

  function setCatalog(sessionId, catalog) {
    if (!sessionId || !catalog) return
    const prev = cache.get(sessionId) || EMPTY
    cache.set(sessionId, {
      catalog,
      compiled: compileReading(catalog),
      loading: false,
      error: '',
      token: (prev.token || 0) + 1
    })
    emit()
  }

  return { getSnapshot, ensure, refresh, subscribe, setCatalog }
}

function LargeModalAdapter(props) {
  const { open, embedded, title, subtitle, onClose, className, children } = props
  useEffect(() => {
    if (!open || embedded || typeof document === 'undefined') return
    function onKey(ev) {
      if (ev.key === 'Escape' && typeof onClose === 'function') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, embedded, onClose])

  if (!open) return null

  if (embedded) {
    return h('div', { className: 'pt-plugin-embedded ' + (className || '') },
      h('div', { className: 'pt-plugin-embedded-content' }, children)
    )
  }

  const modal = h('div', {
    className: 'pt-plugin-modal-backdrop',
    onPointerDown: ev => {
      if (ev.target === ev.currentTarget && typeof onClose === 'function') onClose()
    }
  }, h('div', {
    className: 'pt-plugin-modal ' + (className || ''),
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': title || '纸上剧场预览'
  },
    h('div', { className: 'pt-plugin-modal-head' },
      h('div', null,
        h('strong', null, title || '预览'),
        subtitle && h('div', { className: 'pt-plugin-embedded-sub' }, subtitle)
      ),
      h('button', { type: 'button', className: 'pt-plugin-chip', onClick: onClose }, '关闭')
    ),
    h('div', { className: 'pt-plugin-modal-body' }, children)
  ))

  if (ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined' && document.body) {
    return ReactDOM.createPortal(modal, document.body)
  }
  return modal
}

export function apply(ctx) {
  const ui = ctx?.tavernUi
  if (!ui) return
  ensureStyleInjected()

  const widgetHtmlCache = new Map()
  const watchedGames = new Map()

  const callRpc = async (payload, sessionId) => {
    const res = await callHost(ui, 'paper-theater:rpc', { ...(payload || {}), sessionId: sessionId || '' })
    if (res?.ok === false && res?.error) throw new Error(res.error)
    return res
  }

  const readingStore = createReadingStore(callRpc)

  function watchGameState(sessionId) {
    if (!sessionId || typeof ui.watchState !== 'function' || watchedGames.has(sessionId)) return
    try {
      const stop = ui.watchState(sessionId, 'catalog-rev', () => {
        widgetHtmlCache.clear()
        void readingStore.refresh(sessionId)
      })
      if (typeof stop === 'function') watchedGames.set(sessionId, stop)
    } catch {}
  }

  const rpcBridge = async (_method, payload, sessionId) => {
    const res = await callRpc(payload, sessionId)
    if (payload?.op === 'read' && res?.card) {
      readingStore.setCatalog(sessionId, res)
    } else if ((payload?.op === 'save' || payload?.op === 'applyImport') && res?.view) {
      readingStore.setCatalog(sessionId, res.view)
    } else if (payload?.op === 'widgetSave' || payload?.op === 'widgetRestoreVersion' || payload?.op === 'widgetDelete') {
      widgetHtmlCache.clear()
      if (sessionId) void readingStore.refresh(sessionId)
    }
    return res
  }

  const loadWidgetHtml = async (widgetId, widgetVersion, sessionId = '') => {
    const key = `${widgetId}@${widgetVersion || 0}`
    if (widgetHtmlCache.has(key)) return widgetHtmlCache.get(key)
    const res = await callRpc({ op: 'widgetRuntimeHtml', id: widgetId }, sessionId)
    const html = String(res?.html || '')
    if (html) widgetHtmlCache.set(key, html)
    return html
  }

  function useSessionCardField(sessionId, field) {
    const snap = useSyncExternalStore(
      readingStore.subscribe,
      () => readingStore.getSnapshot(sessionId),
      () => readingStore.getSnapshot(sessionId)
    )
    useEffect(() => {
      if (!sessionId) return
      watchGameState(sessionId)
      readingStore.ensure(sessionId)
    }, [sessionId])
    if (!snap?.catalog) return ''
    if (field === 'path') return snap.catalog.card || ''
    if (field === 'name') return snap.catalog.cardName || ''
    return ''
  }

  const paperWeb = createPaperWeb({
    React,
    Switch: ui.components?.Switch,
    SearchBox: ui.components?.SearchBox,
    rpc: rpcBridge,
    LargeModal: LargeModalAdapter,
    useSessionCardField,
    subscribePackChanges: () => () => {},
    loadScript: loadScriptSafe,
    loadPixi: loadPixiSafe,
    createRoot: ReactDOM && typeof ReactDOM.createRoot === 'function' ? ReactDOM.createRoot : undefined,
    async exportPackFile({ sessionId, scope, groupId }) {
      const res = await callHost(ui, 'paper-theater:pack-export', { sessionId, scope, groupId })
      if (!res?.ok) throw new Error(res?.error || '导出失败')
      return {
        blob: base64ToBlob(res.base64, 'application/octet-stream'),
        filename: res.filename || 'paper-pack.dshpt'
      }
    },
    async inspectPackFile({ sessionId, file }) {
      const base64 = await fileToBase64(file)
      const res = await callHost(ui, 'paper-theater:pack-inspect', {
        sessionId,
        filename: file.name || 'pack.dshpt',
        base64
      })
      if (!res?.ok || !res.preview) throw new Error(res?.error || '解析素材包失败')
      return res.preview
    },
    onOpenWorkbench(detail) {
      const extra = String(detail?.promptText || '').trim()
      const prompt = extra ? `/paper-theater-widget\n\n${extra}` : '/paper-theater-widget\n\n我想设计一款纸上剧场物理互动小组件。'
      try {
        window.dispatchEvent(new CustomEvent('dsh-tavern-paper-widget-design', {
          detail: { ...(detail || {}), promptText: prompt }
        }))
      } catch {}
      copyToClipboard(prompt).then(ok => {
        showToast(ok ? '已复制 /paper-theater-widget 指令，可在卡片工作台粘贴运行' : '请在卡片工作台输入 /paper-theater-widget 启动小组件设计')
      })
    }
  })

  function PaperTheaterMarkerView({ match, gameId, turn, streaming }) {
    const snap = useSyncExternalStore(
      readingStore.subscribe,
      () => readingStore.getSnapshot(gameId),
      () => readingStore.getSnapshot(gameId)
    )
    const hostRef = useRef(null)
    const mountedRef = useRef(null)

    useEffect(() => {
      if (!gameId) return
      watchGameState(gameId)
      readingStore.ensure(gameId)
    }, [gameId])

    const blocks = snap?.catalog?.enabled && snap?.compiled
      ? splitReading(match, snap.compiled, Boolean(streaming))
      : null
    const block = blocks?.find(b => b?.item) || null
    const canRender = Boolean(block && block.show)
    const effect = block ? (snap.catalog.overrides?.[block.item.key] || block.item.effect) : null
    const identity = block && !streaming && gameId
      ? JSON.stringify([PLUGIN_ID, gameId, snap.catalog.card, turn, block.item.key, block.raw])
      : null

    useLayoutEffect(() => {
      const host = hostRef.current
      if (!host || !canRender || !block) {
        mountedRef.current?.dispose()
        mountedRef.current = null
        return
      }
      const handle = mountCard(host, {
        block,
        identity,
        effect,
        slot: false,
        readingMode: 'book',
        plain: false,
        loadPixi: loadPixiSafe,
        loadScript: loadScriptSafe,
        loadWidgetHtml: (id, ver) => loadWidgetHtml(id, ver, gameId)
      })
      mountedRef.current = handle
      return () => {
        mountedRef.current = null
        handle.dispose()
      }
    }, [canRender, block?.raw, block?.item?.key, identity, effect, gameId])

    if (!canRender) return h('span', null, match)
    return h('div', { ref: hostRef, className: 'pt-mount' })
  }

  function PaperTheaterPanel({ gameId }) {
    const [viewport, setViewport] = useState('auto')
    const snap = useSyncExternalStore(
      readingStore.subscribe,
      () => readingStore.getSnapshot(gameId),
      () => readingStore.getSnapshot(gameId)
    )

    useEffect(() => {
      if (!gameId) return
      watchGameState(gameId)
      readingStore.ensure(gameId)
    }, [gameId])

    const enabled = Boolean(snap?.catalog?.enabled)
    const vpClass = viewport === 'phone' ? 'pt-viewport-phone' : (viewport === 'tablet' ? 'pt-viewport-tablet' : '')

    return h('div', { className: 'pt-plugin-panel' },
      h('div', { className: 'pt-plugin-debug-bar' },
        h('div', { className: 'pt-plugin-debug-meta' },
          h('span', { className: 'pt-plugin-badge' }, '独立插件调试'),
          h('span', { className: 'pt-plugin-badge' + (enabled ? ' is-on' : '') }, enabled ? '已启用' : '未启用')
        ),
        h('div', { className: 'pt-plugin-debug-controls' },
          [['auto', '自适应'], ['phone', '390px 手机'], ['tablet', '768px 平板']].map(([key, label]) =>
            h('button', {
              key,
              type: 'button',
              className: 'pt-plugin-chip' + (viewport === key ? ' is-active' : ''),
              onClick: () => setViewport(key)
            }, label)
          )
        )
      ),
      h('div', { className: 'pt-plugin-panel-body ' + vpClass },
        h(paperWeb.Editor, {
          key: gameId || 'empty',
          sessionId: gameId,
          embedded: true,
          onClose: () => {}
        })
      )
    )
  }

  function registerSafely(label, fn) {
    try {
      const dispose = fn()
      if (typeof dispose === 'function' && typeof ctx.effect === 'function') {
        try { ctx.effect(() => dispose, label) } catch {}
      }
      return dispose
    } catch (error) {
      try { console.warn('[dsh-tavern-paper-theater] 注册失败：' + label, error?.message || error) } catch {}
      return null
    }
  }

  // 1) 右侧栏完整调试面板
  registerSafely('paper-theater: panel', () => ui.registerPanel({
    id: PANEL_ID,
    title: '纸上剧场（调试）',
    icon: ICON_PATH,
    render: ({ gameId } = {}) => h(PaperTheaterPanel, { gameId })
  }))

  // 2) 顶栏快捷入口（兼容不支持 registerHeaderTool 的旧宿主）
  if (typeof ui.registerHeaderTool === 'function') {
    registerSafely('paper-theater: header tool', () => ui.registerHeaderTool({
      id: HEADER_TOOL_ID,
      render: ({ gameId, menu } = {}) => {
        const open = () => {
          if (typeof ui.openPanel === 'function') void ui.openPanel(PANEL_ID, gameId)
        }
        const icon = h('svg', {
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true'
        }, h('path', { d: ICON_PATH }))
        if (menu) {
          return h('button', { type: 'button', role: 'menuitem', onClick: open }, icon, '纸上剧场（调试）')
        }
        return h('button', {
          type: 'button',
          className: 'dsh-tavern-btn dsh-tavern-header-page',
          title: '纸上剧场（独立插件调试）',
          'aria-label': '纸上剧场（独立插件调试）',
          onClick: open
        }, icon)
      }
    }))
  }

  // 3) 正文行内标记渲染（独立 React 组件，不在 marker.render 顶层调用 Hook）
  if (typeof ui.registerTextMarker === 'function') {
    registerSafely('paper-theater: text marker', () => ui.registerTextMarker({
      pattern: MARKER_PATTERN,
      render: ({ match, gameId, turn, streaming }) =>
        h(PaperTheaterMarkerView, { match, gameId, turn, streaming })
    }))
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      for (const stop of watchedGames.values()) {
        try { stop() } catch {}
      }
      watchedGames.clear()
    }, 'paper-theater: watch cleanup')
  }
}

export const name = PLUGIN_ID
export const inject = ['tavernUi']
export const __test = {
  PLUGIN_ID,
  PANEL_ID,
  MARKER_PATTERN
}
export default { name, inject, apply, __test }
