/* dsh-tavern-image 浏览器半边。
 *
 * 正文里的图**不再由插件接管渲染**。Tavern 开放官方插件接口后，宿主侧的
 * tavern.attach 已经能把图片和正文版本绑在一起（回退自动隐藏、切回来又出现），
 * 浏览器这边只负责注册与画界面：
 *   1. tavernUi.registerMediaRenderer  画自定义媒体类型（大图 / 右键改提示词 / 查看器）
 *   2. tavernUi.registerMessageAction  消息下方那颗「🎨 生图」按钮
 *   3. tavernUi.registerTextMarker     正文里模型自己写的 image###...### 标记
 *   4. 设置面板（设置 → 配图）/ 历史图库 / 人物库 / 世界书 —— 插件自己的界面
 *
 * 配置读取失败时安静退化成纯文本，绝不在宿主启动阶段抛错。 */
window.__ModuleLoader__.load({
  // DSH resolves browser registrations by package.json.name.
  id: 'dsh-tavern-image',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    let React = null
    try { React = require('react') } catch (error) {
      try { console.warn('[dsh-tavern-image] React 不可用，浏览器界面已禁用:', error?.message) } catch {}
      exports.apply = () => {}
      exports.inject = []
      return module.exports
    }

    const h = React.createElement
    const { useEffect, useState } = React
    // Tavern 的浏览器接口（tavernUi），注入后填上；设置页的画廊用它读 Tavern 原生生图的旧图。
    let tavernUiService = null

// 有 HTTP 宿主时跨渲染上下文使用绝对地址。桌面端也可能只有协议内的根路径。
const HOST_ORIGIN = (() => {
  const candidates = []
  try { if (window.top && window.top.location && window.top.location.origin) candidates.push(window.top.location.origin) } catch {}
  try { if (location.origin) candidates.push(location.origin) } catch {}
  try { if (document.baseURI) candidates.push(new URL(document.baseURI).origin) } catch {}
  return candidates.find(o => o && /^https?:/i.test(o)) || ''
})()
const BASE = HOST_ORIGIN + '/plugins/dsh-tavern-image'
// @include capabilities.js
// @include job-limits.js
function uiSupportsImageReferences(channel, state) {
  if (!channel) return state?.referenceSupported === true
  if (channel.provider === 'comfyui') return state?.referenceSupported === true && state?.config?.imageBackend === 'comfyui'
  try { return supportsImageReferences(channel) } catch { return false }
}

function createHistoryRequestEpoch() {
  let activeGameId = ''
  let generation = 0
  let gameGeneration = 0
  return {
    activate(gameId) {
      const next = String(gameId ?? '')
      if (next !== activeGameId) { activeGameId = next; generation++; gameGeneration++ }
    },
    begin(gameId) { this.activate(gameId); return ++generation },
    isActive(gameId) { return String(gameId ?? '') === activeGameId },
    isCurrent(gameId, token) { return String(gameId ?? '') === activeGameId && token === generation },
    captureGame(gameId) { this.activate(gameId); return gameGeneration },
    isGameCurrent(gameId, token) { return String(gameId ?? '') === activeGameId && token === gameGeneration },
    invalidate(gameId) { if (String(gameId ?? '') === activeGameId) { generation++; gameGeneration++ } },
  }
}

function indexedHistoryChanges(changes) {
  return (Array.isArray(changes) ? changes : []).map((change, index) => ({ change, index })).reverse()
}

function createMessageDrawRunner(send, onStart) {
  const inFlight = new Map()
  return context => {
    const gameId = String(context && context.gameId || '')
    const turn = Number(context && context.turn)
    if (!gameId || !Number.isSafeInteger(turn) || turn < 1) return Promise.resolve(null)
    const instruction = typeof (context && context.instruction) === 'string' ? context.instruction.trim() : ''
    const key = JSON.stringify([gameId, turn, instruction])
    if (inFlight.has(key)) return inFlight.get(key)
    try { onStart?.(context) } catch {}
    const request = Promise.resolve().then(() => send(context))
    inFlight.set(key, request)
    request.finally(() => { if (inFlight.get(key) === request) inFlight.delete(key) }).catch(() => {})
    return request
  }
}

// 图像查看器的开启函数：由查看器组件挂载时赋值（见下面的 openImageOverlay = ...）。
// 必须在这里显式声明 —— 它以前是「不带声明的赋值」，靠非严格模式在 window 上造一个
// 隐式全局变量。一旦 bundle 被包进严格模式，那行赋值会直接 ReferenceError，而周围
// 十几处 `if (typeof openImageOverlay === 'function')` 守卫会静默放过，
// 表现成「查看器永远打不开、也没有任何报错」。
let openImageOverlay = null

    // 浏览器诊断发回宿主的 /state。按指纹去重，并限制普通上报的并发。
    const REPORT_CONCURRENCY = 6
    const REPORT_TOTAL_BUDGET = 60
    const seenReports = new Set()
    let reportInFlight = 0
    let reportSent = 0
    // 关键故障和注册结果不受并发限制。
    const CRITICAL_REPORT_STAGES = new Set([
      'history-fail', 'history-ok', 'fetch-retry', 'state-fail',
      'window-error', 'unhandled-rejection',
      // Tavern 官方接口的注册结果：一次会话只会报一次，而且必须能看到（否则没法判断渲染器到底装没装）
      'tavernui-attached', 'tavernui-missing', 'tavernui-marker-registered', 'tavernui-marker-failed',
      'tavernui-media-registered', 'tavernui-media-failed', 'tavernui-action-failed',
      'apply-start', 'seat-registered', 'seat-failed',
    ])

    function reportFingerprint(stage, data) {
      try { return stage + '|' + JSON.stringify(data ?? null) } catch { return stage + '|' }
    }

    function reportHost(stage, data) {
      try {
        const key = reportFingerprint(stage, data)
        // 同一指纹只报一次（去重：这是原来请求量爆炸的主因）
        if (seenReports.has(key)) return
        if (!CRITICAL_REPORT_STAGES.has(stage)) {
          if (reportSent >= REPORT_TOTAL_BUDGET && seenReports.size > 2000) seenReports.clear()
          if (reportInFlight >= REPORT_CONCURRENCY) return
        }
        seenReports.add(key)
        reportSent += 1
        reportInFlight += 1
        fetch(BASE + '/report', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stage, data }),
        }).catch(() => {}).finally(() => { reportInFlight -= 1 })
      } catch { /* 报告本身绝不能影响功能 */ }
    }
    // 客户端版本戳：重启 DSH 后可以在 /state 的 clientReports 里确认加载的是哪一版
    const CLIENT_BUILD = 'client-2026-11-29-story-image-controls'
    reportHost('bundle-evaluated', { at: Date.now(), href: String(location?.href ?? '').slice(0, 120), build: CLIENT_BUILD, features: 'character-picker,batch-select,safe-design-save,single-caption,plugin-update,system-option-colors,readable-panel,multi-provider-channels,workflow-graph,story-image-layout' })

    try {
      window.addEventListener('error', event => {
        reportHost('window-error', {
          message: String(event?.message ?? '').slice(0, 300),
          source: String(event?.filename ?? '').slice(0, 160),
          line: event?.lineno ?? 0,
          stack: String(event?.error?.stack ?? '').slice(0, 900),
        })
      })
      window.addEventListener('unhandledrejection', event => {
        reportHost('unhandled-rejection', { reason: String(event?.reason?.message ?? event?.reason ?? '').slice(0, 500) })
      })
    } catch { /* 老环境没有这些事件就算了 */ }
    // 当前会话 id：设置页里点「让 agent 设计角色」时要拿它去读卡片设定
    let lastSessionId = ''
    const IMAGE_TAG = /image###((?:(?!image###|###)[^\r\n])*?)(?:###|(?=\r?\n)|$)/gi

    /** 内容键：同一段提示词在同一位置只画一次，翻历史、刷新页面都复用。 */
    function contentKey(messageId, turn, index, prompt) {
      const text = `${messageId ?? ''}|${turn ?? ''}|${index}|${prompt}`
      let a = 2166136261
      for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 16777619)
      return 'k' + (a >>> 0).toString(36)
    }

    // @include transport.js
    const jsonFetch = createJsonTransport({ onRetry: ({ url, error }) => reportHost('fetch-retry', { tail: String(url).slice(-40), msg: String(error.message || '') }) })

    // @include media.js
    // @include image-display.js
    // @include workflow-lora.js
    // @include image-editor.js
    // @include outfit-parts.js
    // @include library-prompts.js
    // @include settings-fields.js
    // @include draw-strategy.js
    // @include sortable-rows.js
    // @include card-worldbook.js
    // @include legacy-worldbook.js
    // @include draft-state.js
    // @include prompt-forms.js
    // @include prompt-entry-catalog.js
    // @include prompt-entry-library.js
    // @include prompt-workspace.js
    // @include prompt-style.js
    // @include prompt-structure-editor.js
    // @include settings.js
    // @include masonry-grid.js
    // @include card-gallery.js

    function apply(ctx) {
      // 卡片工作台不再单独占一个设置页：启用开关、公共服装库、卡片世界书都并进了「配图」设置。
      // 卡片画廊要用 tavernUi 查会话标题，取不到就退化成会话短码。
      cardGalleryCtx = ctx
      // 诊断：证明 apply 被调到，并看清 ctx 上到底有什么
      try {
        let keys = null
        try { keys = Object.keys(ctx ?? {}).slice(0, 40) } catch { keys = null }
        // 只探测公开服务。不再去问 Tavern 的补丁服务在不在 —— 补丁方案已废弃，
        // 那个字段既没有意义，也把插件和 Tavern 的内部实现绑在一起。
        let hasTavernUi = null
        try { hasTavernUi = Boolean(ctx && typeof ctx.get === 'function' && ctx.get('tavernUi')) } catch { hasTavernUi = 'threw' }
        reportHost('apply-start', {
          hasSlots: Boolean(ctx && ctx.slots),
          hasGet: Boolean(ctx && typeof ctx.get === 'function'),
          hasEffect: Boolean(ctx && typeof ctx.effect === 'function'),
          hasTavernUi,
          ctxKeys: keys,
        })
      } catch (error) { reportHost('apply-report-failed', { message: String(error && error.message) }) }
      try {
        const settings = { smartImageSelection: true, imageEnabled: false }
        // 配图总开关变化时重新登记 illustrator（关掉时不给 draw，Tavern 就不显示配图按钮）。
        let refreshIllustrator = null
        let receivedImageConfig = false
        const applyImageEnabled = value => {
          const next = value !== false
          if (next === settings.imageEnabled) return
          settings.imageEnabled = next
          refreshIllustrator?.()
        }
        const updateImageConfig = event => {
          if (!event.detail) return
          receivedImageConfig = true
          applyImageEnabled(event.detail.imageEnabled)
          applyImagePlacement(event.detail)
        }
        window.addEventListener('dsh-tavern-image:config', updateImageConfig)
        ctx.effect?.(() => () => window.removeEventListener('dsh-tavern-image:config', updateImageConfig), 'dsh-tavern-image: display config')
        jsonFetch(`${BASE}/state`).then(state => {
          if (state?.config) {
            if (!receivedImageConfig) applyImageEnabled(state.config.imageEnabled)
            // 正文插图统一宽度：每次启动都从 /state 读回来，所以刷新 / 重启之后依然生效。
            applyImageWidth(state.config.imageDisplayWidth)
            applyImagePlacement(state.config)
          }
        }).catch(() => { /* 拿不到配置就安静退化成只在有标记时出图 */ })

        // 全屏看图浮层
        try {
          ctx.slots?.inject?.('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-tavern-image-overlay',
            order: 90,
          }, ImageOverlayHost))
          reportHost('seat-registered', { seat: 'shell.overlay' })
        } catch (error) {
          reportHost('seat-failed', { seat: 'shell.overlay', error: String(error?.message ?? error) })
        }

        ctx.slots?.inject?.('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'dsh-tavern-image-placement', order: 88,
        }, ImagePlacementPanel))

        // 提示词编辑浮层（长按图片打开）
        try {
          ctx.slots?.inject?.('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-tavern-image-prompt-editor',
            order: 91,
          }, PromptEditor))
          reportHost('seat-registered', { seat: 'shell.overlay.prompt-editor' })
        } catch (error) {
          reportHost('seat-failed', { seat: 'prompt-editor', error: String(error?.message ?? error) })
        }


        // 卡片选择弹窗
        try {
          ctx.slots?.inject?.('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-tavern-image-cardpicker',
            order: 93,
          }, CardPicker))
          reportHost('seat-registered', { seat: 'shell.overlay.cardpicker' })
        } catch (error) {
          reportHost('seat-failed', { seat: 'cardpicker', error: String(error?.message ?? error) })
        }

        // 浮层提示
        try {
          ctx.slots?.inject?.('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-tavern-image-toast',
            order: 99,
          }, Toast))
          reportHost('seat-registered', { seat: 'shell.overlay.toast' })
        } catch (error) {
          reportHost('seat-failed', { seat: 'toast', error: String(error?.message ?? error) })
        }

        // 右键菜单
        try {
          ctx.slots?.inject?.('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'dsh-tavern-image-contextmenu',
            order: 100,
          }, ContextMenu))
          reportHost('seat-registered', { seat: 'shell.overlay.contextmenu' })
        } catch (error) {
          reportHost('seat-failed', { seat: 'design', error: String(error?.message ?? error) })
        }

        // 助手消息下方的动作（和 Tavern 的分叉、场景生图同一排）
        try {
          const ok = ctx.slots?.inject?.('conversation.chat.assistant-actions', () => ctx.slots.register({
            name: 'conversation.chat.assistant-actions',
            id: 'dsh-tavern-image',
            order: 30,
            inject: (sessionId) => ({ sessionId }),
            // Tavern 第 5 版有自己的配图按钮（由本插件出图），这颗就不再显示。
          }, props => typeof tavernUiService?.registerIllustrator === 'function' ? null : h(ImageActionButton, props)))
          reportHost('seat-registered', { seat: 'assistant-actions', injectReturned: ok !== undefined })
        } catch (error) {
          reportHost('seat-failed', { seat: 'assistant-actions', error: String(error?.message ?? error) })
          console.warn('[dsh-tavern-image] 生图按钮未注册:', error?.message)
        }

        // 设置 → 配图：插件唯一的配置入口（不再有侧栏按钮和控制台弹窗）
        try {
          reportHost('seat-registered', { seat: 'settings.section' })
          ctx.slots?.inject?.('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: 'dsh-tavern-image',
            order: 111,
            label: () => (globalThis.__dshTavernT?.("common.27848450") ?? "配图"),
          }, SettingsPanel))
        } catch (error) {
          console.warn('[dsh-tavern-image] 设置页面未注册:', error?.message)
        }

        // ===== Tavern 官方浏览器接口（tavernUi，接口版本 1）=====
        // 以前这里是打在 Tavern 上的补丁造出来的 tavernAssistantTextRenderer / registerActions，
        // Tavern 一更新补丁被冲掉，正文里的图和按钮就会一起消失。
        // 现在全部走正门：
        //   · 正文 —— 不再接管，交回 Tavern 原生渲染
        //   · 图   —— 由宿主侧用 tavern.attach 挂到正文的挂载句后面（Tavern 自己渲染、自己管版本）
        //   · 按钮 —— tavernUi.registerMessageAction
        ctx.inject?.(['tavernUi'], owner => {
          const ui = owner.tavernUi
          tavernUiService = ui || null
          if (!ui || ui.apiVersion < 1) {
            reportHost('tavernui-missing', { got: Boolean(ui) })
            try { console.warn('[dsh-tavern-image] 当前 Tavern 没有 tavernUi 接口，生图按钮不可用') } catch {}
            return
          }
          reportHost('tavernui-attached', { apiVersion: ui.apiVersion })
          if (ui.apiVersion >= 2 && typeof ui.registerPanel === 'function') {
            function CharacterHistoryPanel({ gameId }) {
              const [history, setHistory] = React.useState({ loading: true, snapshot: null })
              const [busy, setBusy] = React.useState(false)
              const [notice, setNotice] = React.useState('')
              const requestEpoch = React.useRef(null)
              if (!requestEpoch.current) requestEpoch.current = createHistoryRequestEpoch()
              requestEpoch.current.activate(gameId)
              React.useEffect(() => { setBusy(false); setNotice('') }, [gameId])
              const refresh = React.useCallback(async () => {
                if (!requestEpoch.current.isActive(gameId)) return
                if (!gameId) { setHistory({ loading: false, snapshot: null, loadedGameId: '' }); return }
                const token = requestEpoch.current.begin(gameId)
                setHistory(current => Object.assign({}, current, { loading: true }))
                try {
                  const result = await jsonFetch(BASE + '/character-history?gameId=' + encodeURIComponent(gameId))
                  if (requestEpoch.current.isCurrent(gameId, token)) setHistory(Object.assign({}, result, { loading: false, loadedGameId: gameId }))
                } catch (error) {
                  if (requestEpoch.current.isCurrent(gameId, token)) setHistory({ loading: false, error: String(error?.message ?? error), loadedGameId: gameId })
                }
              }, [gameId])
              React.useEffect(() => {
                void refresh()
                return () => requestEpoch.current.invalidate(gameId)
              }, [refresh, gameId])
              const historyMatchesGame = history.loadedGameId === String(gameId ?? '')
              const canRestore = historyMatchesGame && Number(history.currentTurn) > 0
              const restore = async (index, expectedChange) => {
                if (!canRestore || !requestEpoch.current.isActive(gameId)) return
                const gameToken = requestEpoch.current.captureGame(gameId)
                requestEpoch.current.begin(gameId)
                setBusy(true); setNotice('')
                try {
                  await jsonFetch(BASE + '/character-history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gameId, changeIndex: index, expectedChange }) })
                  if (!requestEpoch.current.isGameCurrent(gameId, gameToken)) return
                  setNotice((globalThis.__dshTavernT?.("imageMain.f90bc6ad") ?? "已在当前正文版本记录恢复结果。"))
                  await refresh()
                } catch (error) {
                  if (requestEpoch.current.isGameCurrent(gameId, gameToken)) setNotice(String(error?.message ?? error))
                } finally {
                  if (requestEpoch.current.isGameCurrent(gameId, gameToken)) setBusy(false)
                }
              }
              if (history.loading || !historyMatchesGame) return h('div', { style: { padding: '16px', color: '#9aa3b2' } }, (globalThis.__dshTavernT?.("imageMain.ff0f5536") ?? "正在读取当前剧情线的角色历史…"))
              if (history.available === false) return h('div', { style: { padding: '16px', color: '#9aa3b2', lineHeight: 1.6 } }, history.reason || (globalThis.__dshTavernT?.("imageMain.7bf5c651") ?? "角色历史需要 Tavern 插件接口 v2。"))
              const changes = Array.isArray(history.snapshot?.changes) ? history.snapshot.changes : []
              return h('div', { style: { padding: '14px', color: '#e8edf5', overflowY: 'auto', height: '100%', boxSizing: 'border-box' } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '12px' } },
                  h('div', null,
                    h('div', { style: { fontWeight: 600, fontSize: '14px' } }, (globalThis.__dshTavernT?.("imageMain.6ef35739") ?? "角色视觉历史")),
                    h('div', { style: { fontSize: '11px', color: '#9aa3b2', marginTop: '4px' } }, (globalThis.__dshTavernT?.("imageMain.a6d7d362") ?? "当前剧情线 · 最新快照") + (history.turn ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.1fe6841b", { p0: history.turn }) : (' · 第 ' + history.turn + ' 轮')) : '')),
                  ),
                  h('button', { type: 'button', onClick: refresh, style: { background: 'transparent', color: 'inherit', border: '1px solid rgba(255,255,255,.2)', borderRadius: '7px', padding: '5px 9px', cursor: 'pointer' } }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")),
                ),
                notice ? h('div', { role: 'status', style: { padding: '8px', marginBottom: '10px', borderRadius: '7px', background: 'rgba(84,198,235,.1)', color: '#bfeafa', fontSize: '12px' } }, notice) : null,
                history.error ? h('div', { role: 'alert', style: { color: '#ff9b9b', fontSize: '12px' } }, history.error) : null,
                !canRestore ? h('div', { style: { padding: '8px', marginBottom: '10px', borderRadius: '7px', background: 'rgba(255,212,128,.08)', color: '#ffd480', fontSize: '12px', lineHeight: 1.5 } }, (globalThis.__dshTavernT?.("imageMain.93dc6ead") ?? "请先完成一轮结算或点击当前消息的生图按钮，确认轮次后再恢复。")) : null,
                !changes.length ? h('div', { style: { color: '#9aa3b2', fontSize: '12px', lineHeight: 1.6 } }, (globalThis.__dshTavernT?.("imageMain.1b6cb64f") ?? "当前剧情线还没有明确的永久外貌变化记录。")) : indexedHistoryChanges(changes).map(({ change, index }) => {
                  return h('article', { key: change.id + ':' + change.turn + ':' + index, style: { padding: '10px', marginBottom: '8px', border: '1px solid rgba(255,255,255,.12)', borderRadius: '9px', background: 'rgba(255,255,255,.025)' } },
                    h('div', { style: { fontSize: '12px', fontWeight: 600 } }, (change.name || (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色")) + ' · ' + (change.field || (globalThis.__dshTavernT?.("imageMain.325f68a1") ?? "外貌")) + (globalThis.__dshTavernT?.("imageMain.92bfc125") ?? " · 第 ") + (change.turn || '?') + (globalThis.__dshTavernT?.("imageMain.cdf19f6c") ?? " 轮")),
                    change.before ? h('div', { style: { fontSize: '12px', color: '#9aa3b2', marginTop: '6px' } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMain.8cb9c232", { p0: change.before }) : ('之前：' + change.before))) : null,
                    h('div', { style: { fontSize: '12px', marginTop: '5px' } }, (globalThis.__dshTavernT?.("imageMain.27e1e7d4") ?? "之后：") + (change.after || (globalThis.__dshTavernT?.("imageMain.1214e985") ?? "已清除"))),
                    h('div', { style: { fontSize: '11px', color: '#9aa3b2', marginTop: '6px', lineHeight: 1.5 } }, (change.reason || (globalThis.__dshTavernT?.("imageMain.b5a1974c") ?? "剧情明确变化")) + (change.at ? ' · ' + new Date(change.at).toLocaleString() : '')),
                    h('button', { type: 'button', disabled: busy || !canRestore, onClick: () => restore(index, change), style: { marginTop: '8px', background: 'transparent', color: '#bfeafa', border: '1px solid rgba(84,198,235,.35)', borderRadius: '7px', padding: '5px 9px', cursor: busy || !canRestore ? 'default' : 'pointer', opacity: busy || !canRestore ? .45 : 1 } }, (globalThis.__dshTavernT?.("imageMain.5c501eac") ?? "恢复到变化前")),
                  )
                }),
                history.snapshot?.warning ? h('div', { style: { marginTop: '10px', color: '#ffd480', fontSize: '11px' } }, history.snapshot.warning) : null,
              )
            }
            try {
              const off = ui.registerPanel({ id: 'character-history', title: (globalThis.__dshTavernT?.("imageMain.2f6824ae") ?? "角色历史"), render: ({ gameId }) => h(CharacterHistoryPanel, { gameId }) })
              owner.effect?.(() => off, 'dsh-tavern-image: character history panel')
            } catch (error) { reportHost('character-history-panel-failed', { error: String(error?.message ?? error).slice(0, 160) }) }
          }
          try {
            const drawTurn = async context => {
              const body = { gameId: context.gameId, turn: context.turn }
              if (context.instruction !== undefined) {
                if (typeof context.instruction !== 'string') throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.644a8a46") ?? "配图要求必须是文本"))
                const instruction = context.instruction.trim()
                if (instruction.length > 2000) throw new RangeError((globalThis.__dshTavernT?.("common.591e0d8c") ?? "配图要求不能超过 2000 字"))
                if (instruction) body.instruction = instruction
              }
              // 出图要几分钟：提交后按 drawId 轮询到结算，不让一条请求挂到出完。
              const r = await (async () => {
                const { drawId } = await jsonFetch(BASE + '/draw-turn', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ ...body, async: true }),
                })
                for (;;) {
                  await new Promise(resolve => setTimeout(resolve, 2000))
                  const draw = await jsonFetch(BASE + '/draw-turn?id=' + encodeURIComponent(drawId))
                  if (draw.settled) return draw.result
                }
              })().catch(error => ({ ok: false, error: String(error && error.message || error) }))
              reportHost('attach-turn', {
                gameId: String(context && context.gameId || '').slice(0, 12), turn: context && context.turn,
                ok: Boolean(r && r.ok), attached: r && r.attached, error: String(r && r.error || '').slice(0, 160),
              })
              return r
            }
            const runMessageDraw = createMessageDrawRunner(async context => {
              const r = await drawTurn(context)
              if (typeof showToast === 'function') {
                if (r && r.ok && r.attached) showToast((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMain.b3d517cf", { p0: r.attached, p1: Array.isArray(r.warnings) && r.warnings.length ? '。' + r.warnings.join('；') : '' }) : ('已提交 ' + r.attached + ' 张，出图后自动插进正文' + (Array.isArray(r.warnings) && r.warnings.length ? '。' + r.warnings.join('；') : ''))))
                else if (r && r.ok && r.skipped) showToast((globalThis.__dshTavernT?.("imageMain.8461301f") ?? "本轮自动跳过配图：") + (r.reason || (globalThis.__dshTavernT?.("imageMain.e1f7385e") ?? "没有合适的画面")))
                else showToast((globalThis.__dshTavernT?.("imageMain.226d3eda") ?? "生图没出画面：") + ((r && r.error) || (globalThis.__dshTavernT?.("imageMain.85afcb27") ?? "规划没有产出画面")))
              }
              return r
            }, () => { if (typeof showToast === 'function') showToast((globalThis.__dshTavernT?.("imageMain.240e4b10") ?? "正在提交，等待本轮正文数据…")) })
            // Tavern 第 5 版起提供配图按钮和插图卡：本插件只负责出图，界面交给 Tavern。
            const illustrates = typeof ui.registerIllustrator === 'function'
            if (illustrates) {
              const mediaAction = (operation, context, extra = {}) => {
                const data = context.item && context.item.data || {}
                return jsonFetch(BASE + '/media-action', {
                  method: 'POST', headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ operation, gameId: context.gameId, turn: context.turn, textVersion: context.textVersion,
                    mediaId: context.item.id, jobId: String(data.replacement && data.replacement.jobId || data.jobId || ''), ...extra }),
                }).then(result => { if (!result || !result.ok) throw new Error(result && result.error || (globalThis.__dshTavernT?.("common.719a64cd") ?? "请求未确认")); return result })
              }
              // 进度和结果由 Tavern 显示在这一轮正文里：成功不提示，跳过返回说明，失败抛错。
              const draw = createMessageDrawRunner(async context => {
                const r = await drawTurn(context)
                if (r && r.ok && r.attached) return Array.isArray(r.warnings) && r.warnings.length ? { notice: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMain.d53de4bb", { p0: r.warnings.join('；') }) : ('已配图。' + r.warnings.join('；'))) } : {}
                if (r && r.ok && r.skipped) return { notice: (globalThis.__dshTavernT?.("imageMain.6f97c8d1") ?? "本轮跳过配图：") + (r.reason || (globalThis.__dshTavernT?.("imageMain.e1f7385e") ?? "没有合适的画面")) }
                throw new Error((globalThis.__dshTavernT?.("imageMain.dc922b6f") ?? "没出画面：") + ((r && r.error) || (globalThis.__dshTavernT?.("imageMain.85afcb27") ?? "规划没有产出画面")))
              })
              let offIllustrator = null
              refreshIllustrator = () => {
                try { offIllustrator?.() } catch {}
                offIllustrator = ui.registerIllustrator({
                  kinds: ['dsh-tavern-image/image', 'dsh-tavern-comfy/image'],
                  ...(settings.imageEnabled ? { draw } : {}),
                  redraw: context => mediaAction('redraw', context),
                  revise: context => mediaAction('revise', context, { instruction: context.instruction || '' }),
                  editPrompt: context => mediaAction('redraw', context, { prompt: context.prompt }),
                  cancel: context => mediaAction('cancel', context),
                  // 图上的「重试」「查询结果」：由宿主侧按任务状态写进 item.actions。
                  action: context => context.actionId === 'image-edit'
                    ? openImageEditFor(context.item?.data?.replacement?.jobId || context.item?.data?.jobId, context.item?.title)
                    : context.actionId === 'force-redraw'
                    ? mediaAction('redraw', context, { confirmUncertain: true })
                    : mediaAction(context.actionId, context),
                })
              }
              refreshIllustrator()
              owner.effect?.(() => () => { refreshIllustrator = null; offIllustrator?.() }, 'dsh-tavern-image: illustrator')
            } else {
              const off = ui.registerMessageAction({
                id: 'dsh-tavern-image-draw',
                label: (globalThis.__dshTavernT?.("common.cae62aa6") ?? "🎨 生图"),
                when: context => Boolean(context && context.gameId) && Number(context.turn) > 0,
                run: runMessageDraw,
              })
              owner.effect?.(() => off, 'dsh-tavern-image: message action')
            }

          // 正文里的 image###英文Tag### 标记：就地画一张图。
          // 自动配图走的是宿主侧 tavern.attach（Tavern 自己渲染、跟正文版本绑定）；
          // 这一条是"模型自己在正文里写了标记"时的通道，两条互不干扰。
          try {
            const offMarker = ui.registerTextMarker({
              // 传一份**新的**正则实例：IMAGE_TAG 带 /g，共享同一个对象时 lastIndex
              // 会被上一次匹配带着走，容易漏掉标记。
              pattern: new RegExp(IMAGE_TAG.source, IMAGE_TAG.flags),
              render: ({ groups, gameId, turn, streaming }) => {
                try {
                  if (streaming) return null            // 生成中不画，免得画出半句话
                  if (!settings.imageEnabled) return null  // 配图总开关关着：不提交生图，标记原样显示
                  if (settings.smartImageSelection) return h('span', { style: { display: 'none' } })
                  const prompt = String((groups && groups[0]) || '').trim()
                  if (!prompt) return null
                  return h(InlineImage, {
                    prompt,
                    imageKey: contentKey(String(gameId || ''), turn, 0, prompt),
                    auto: true,
                  })
                } catch (error) {
                  reportHost('marker-render-failed', { message: String(error && error.message || error).slice(0, 200) })
                  return null
                }
              },
            })
            owner.effect?.(() => offMarker, 'dsh-tavern-image: text marker')
            reportHost('tavernui-marker-registered', { ok: true })

          // 给自己的媒体类型定显示方式：大图 + 点开放大 + 右键/长按改提示词重画（Tavern 有插图卡时由它显示）
          for (const mediaKind of illustrates ? [] : ['dsh-tavern-image/image', 'dsh-tavern-comfy/image']) {
            try {
              const offMedia = ui.registerMediaRenderer(mediaKind, args => h(OfficialImage, {
                item: args && args.item, gameId: args && args.gameId, turn: args && args.turn,
              }))
              owner.effect?.(() => offMedia, 'dsh-tavern-image: media renderer ' + mediaKind)
              reportHost('tavernui-media-registered', { ok: true, mediaKind })
            } catch (error) {
              reportHost('tavernui-media-failed', { mediaKind, message: String(error && error.message || error).slice(0, 200) })
            }
          }
          } catch (error) {
            reportHost('tavernui-marker-failed', { message: String(error && error.message || error).slice(0, 200) })
          }
          } catch (error) {
            reportHost('tavernui-action-failed', { message: String(error && error.message || error).slice(0, 200) })
          }
        })
      } catch (error) {
        console.warn('[dsh-tavern-image] 浏览器半边启动失败:', error?.message)
      }
    }

    exports.name = 'dsh-tavern-image'
    exports.inject = ['slots']
    exports.apply = apply
    return module.exports
  },
})
