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

    // 浏览器诊断发回宿主的 /state。按指纹去重，并限制全部上报的并发和总量。
    const REPORT_CONCURRENCY = 6
    const REPORT_TOTAL_BUDGET = 60
    const seenReports = new Set()
    let reportInFlight = 0
    let reportSent = 0
    function reportFingerprint(stage, data) {
      try { return stage + '|' + JSON.stringify(data ?? null) } catch { return stage + '|' }
    }

    function reportHost(stage, data) {
      try {
        if (reportSent >= REPORT_TOTAL_BUDGET || reportInFlight >= REPORT_CONCURRENCY) return
        const key = reportFingerprint(stage, data)
        if (seenReports.has(key)) return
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
    const CLIENT_BUILD = 'client-3.17.60+bundled.5'
    reportHost('bundle-evaluated', { at: Date.now(), href: String(location?.href ?? '').slice(0, 120), build: CLIENT_BUILD, features: 'character-picker,batch-select,safe-design-save,single-caption,plugin-update,system-option-colors,readable-panel,multi-provider-channels,workflow-graph,story-image-layout' })

    function listenForImageErrors() {
      const imageSource = /(?:^|[\\/])dsh-tavern-image(?:-bundled)?(?:[\\/.?:]|$)/
      function onError(event) {
        if (!imageSource.test(event.filename || event.error?.stack || '')) return
        reportHost('window-error', {
          message: String(event.message ?? '').slice(0, 300),
          source: String(event.filename ?? '').slice(0, 160),
          line: event.lineno ?? 0,
          stack: String(event.error?.stack ?? '').slice(0, 900),
        })
      }
      function onRejection(event) {
        if (!imageSource.test(event.reason?.stack || '')) return
        reportHost('unhandled-rejection', { reason: String(event.reason.message ?? '').slice(0, 500) })
      }
      window.addEventListener('error', onError)
      window.addEventListener('unhandledrejection', onRejection)
      return () => {
        window.removeEventListener('error', onError)
        window.removeEventListener('unhandledrejection', onRejection)
      }
    }

    function waitForDrawPoll(signal) {
      return new Promise((resolve, reject) => {
        function cancel() {
          clearTimeout(timer)
          reject(signal.reason)
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', cancel)
          resolve()
        }, 2000)
        if (signal.aborted) cancel()
        else signal.addEventListener('abort', cancel, { once: true })
      })
    }

    async function submitAndWaitForDraw(body, signal) {
      const { drawId } = await jsonFetch(BASE + '/draw-turn', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, async: true }),
        signal,
      })
      if (!drawId) throw new Error('未收到配图任务编号')
      while (!signal.aborted) {
        await waitForDrawPoll(signal)
        const draw = await jsonFetch(BASE + '/draw-turn?id=' + encodeURIComponent(drawId), { signal })
        if (draw.settled) return draw.result
      }
      throw signal.reason
    }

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
    // @include story-prompt.js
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
      ctx.effect?.(listenForImageErrors, 'dsh-tavern-image: client errors')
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
        const settings = { smartImageSelection: true, imageEnabled: false, plannerEnabled: false }
        // 配图总开关或配图时机变化时重新登记 illustrator（关掉时不给 draw，Tavern 就不显示配图按钮；automatic 告诉 Tavern 是否每轮自动配图）。
        let refreshIllustrator = null
        let receivedImageConfig = false
        const applyImageEnabled = (value, planner) => {
          const next = value !== false, automatic = planner !== false
          if (next === settings.imageEnabled && automatic === settings.plannerEnabled) return
          settings.imageEnabled = next
          settings.plannerEnabled = automatic
          refreshIllustrator?.()
        }
        const updateImageConfig = event => {
          if (!event.detail) return
          receivedImageConfig = true
          applyImageEnabled(event.detail.imageEnabled, event.detail.plannerEnabled)
          applyImageWidth(event.detail.imageDisplayWidth)
          applyImagePlacement(event.detail)
        }
        window.addEventListener('dsh-tavern-image:config', updateImageConfig)
        ctx.effect?.(() => () => window.removeEventListener('dsh-tavern-image:config', updateImageConfig), 'dsh-tavern-image: display config')
        jsonFetch(`${BASE}/state?view=display`).then(state => {
          if (!receivedImageConfig && state?.config) updateImageConfig({ detail: state.config })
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
          try {
            const pendingDraws = new Set()
            let disposed = false
            owner.effect?.(() => {
              disposed = false
              return () => {
                disposed = true
                for (const controller of pendingDraws) controller.abort()
              }
            }, 'dsh-tavern-image: manual draws')
            const drawTurn = async context => {
              if (disposed) return null
              const body = { gameId: context.gameId, turn: context.turn }
              if (context.instruction !== undefined) {
                if (typeof context.instruction !== 'string') throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.644a8a46") ?? "配图要求必须是文本"))
                const instruction = context.instruction.trim()
                if (instruction.length > 2000) throw new RangeError((globalThis.__dshTavernT?.("common.591e0d8c") ?? "配图要求不能超过 2000 字"))
                if (instruction) body.instruction = instruction
              }
              // 这里只结束前端等待。渠道可能已经受理，不能重发或取消后台作业。
              const controller = new AbortController()
              pendingDraws.add(controller)
              const { signal } = controller
              const checkGame = () => {
                if (ui.getCurrentGameId() !== body.gameId) controller.abort()
              }
              let stopWatch
              const timeout = new Error('等待配图超时，请先查看任务记录和画廊，避免重复提交')
              const deadline = setTimeout(() => controller.abort(timeout), 12 * 60 * 1000)
              let r
              try {
                if (ui.getCurrentGameId?.() === body.gameId) {
                  const list = ctx.get?.('sessions')?.list
                  if (list?.subscribe) stopWatch = list.subscribe(checkGame)
                  else {
                    const watch = setInterval(checkGame, 1000)
                    stopWatch = () => clearInterval(watch)
                  }
                }
                r = await submitAndWaitForDraw(body, signal)
              } catch (error) {
                if (signal.aborted && signal.reason !== timeout) return null
                r = { ok: false, error: String(signal.reason?.message || error?.message || error) }
              } finally {
                clearTimeout(deadline)
                pendingDraws.delete(controller)
                stopWatch?.()
              }
              if (signal.aborted && signal.reason !== timeout) return null
              reportHost('attach-turn', {
                gameId: String(context && context.gameId || '').slice(0, 12), turn: context && context.turn,
                ok: Boolean(r && r.ok), attached: r && r.attached, error: String(r && r.error || '').slice(0, 160),
              })
              return r
            }
            const runMessageDraw = createMessageDrawRunner(async context => {
              const r = await drawTurn(context)
              if (r && typeof showToast === 'function') {
                if (r && r.ok && r.attached) showToast((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMain.b3d517cf", { p0: r.attached, p1: Array.isArray(r.warnings) && r.warnings.length ? '。' + r.warnings.join('；') : '' }) : ('已提交 ' + r.attached + ' 张，出图后自动插进正文' + (Array.isArray(r.warnings) && r.warnings.length ? '。' + r.warnings.join('；') : ''))))
                else if (r && r.ok && r.skipped) showToast((globalThis.__dshTavernT?.("imageMain.8461301f") ?? "本轮自动跳过配图：") + (r.reason || (globalThis.__dshTavernT?.("imageMain.e1f7385e") ?? "没有合适的画面")))
                else showToast((globalThis.__dshTavernT?.("imageMain.226d3eda") ?? "生图没出画面：") + ((r && r.error) || (globalThis.__dshTavernT?.("imageMain.85afcb27") ?? "规划没有产出画面")))
              }
              return r
            }, () => { if (typeof showToast === 'function') showToast((globalThis.__dshTavernT?.("imageMain.240e4b10") ?? "正在提交，等待本轮正文数据…")) })
            // Tavern 第 5 版起提供配图按钮和插图卡：本插件只负责出图，界面交给 Tavern。
            const illustrates = typeof ui.registerIllustrator === 'function'
            if (illustrates) {
              const selectedImageJob = context => {
                if (context.historyIndex !== undefined) return context.item.history?.[context.historyIndex]?.data?.jobId
                return context.item.data?.jobId || context.item.data?.replacement?.jobId
              }
              const mediaAction = (operation, context, extra = {}) => {
                const data = context.item && context.item.data || {}
                const historyIndex = ['redraw', 'revise'].includes(operation) ? context.historyIndex : undefined
                const jobId = historyIndex === undefined ? data.replacement?.jobId || data.jobId : selectedImageJob(context)
                return jsonFetch(BASE + '/media-action', {
                  method: 'POST', headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ operation, gameId: context.gameId, turn: context.turn, textVersion: context.textVersion,
                    mediaId: context.item.id, jobId: String(jobId || ''), historyIndex, ...extra }),
                }).then(result => { if (!result || !result.ok) throw new Error(result && result.error || (globalThis.__dshTavernT?.("common.719a64cd") ?? "请求未确认")); return result })
              }
              // 进度和结果由 Tavern 显示在这一轮正文里：成功不提示，跳过返回说明，失败抛错。
              const draw = createMessageDrawRunner(async context => {
                const r = await drawTurn(context)
                if (!r) return {}
                if (r && r.ok && r.attached) return Array.isArray(r.warnings) && r.warnings.length ? { notice: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMain.d53de4bb", { p0: r.warnings.join('；') }) : ('已配图。' + r.warnings.join('；'))) } : {}
                if (r && r.ok && r.skipped) return { notice: (globalThis.__dshTavernT?.("imageMain.6f97c8d1") ?? "本轮跳过配图：") + (r.reason || (globalThis.__dshTavernT?.("imageMain.e1f7385e") ?? "没有合适的画面")) }
                throw new Error((globalThis.__dshTavernT?.("imageMain.dc922b6f") ?? "没出画面：") + ((r && r.error) || (globalThis.__dshTavernT?.("imageMain.85afcb27") ?? "规划没有产出画面")))
              })
              let offIllustrator = null
              refreshIllustrator = () => {
                try { offIllustrator?.() } catch {}
                offIllustrator = ui.registerIllustrator({
                  kinds: ['dsh-tavern-image/image', 'dsh-tavern-comfy/image'],
                  automatic: settings.imageEnabled && settings.plannerEnabled,
                  // 舞台设置 › 自动素材 的「自动 CG」开关：开 = 打开配图并每轮自动配图；关 = 配图时机改为仅手动（配图按钮还在）。
                  setAutomatic: on => jsonFetch(BASE + '/config', {
                    method: 'POST', headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ view: 'display', config: on ? { imageEnabled: true, plannerEnabled: true } : { plannerEnabled: false } }),
                  }).then(result => {
                    if (!result || !result.ok) throw new Error(result && result.error || (globalThis.__dshTavernT?.("common.719a64cd") ?? "请求未确认"))
                    window.dispatchEvent(new CustomEvent('dsh-tavern-image:config', { detail: result.state?.config }))
                  }),
                  ...(settings.imageEnabled ? { draw } : {}),
                  redraw: context => mediaAction('redraw', context),
                  revise: context => mediaAction('revise', context, { instruction: context.instruction || '' }),
                  editPrompt: context => mediaAction('redraw', context, { prompt: context.prompt }),
                  cancel: context => mediaAction('cancel', context),
                  // 图上的「重试」「查询结果」：由宿主侧按任务状态写进 item.actions。
                  action: context => context.actionId === 'image-edit'
                    ? openImageEditFor(selectedImageJob(context), context.item?.title, '', {
                      gameId: context.gameId, turn: context.turn, textVersion: context.textVersion, mediaId: context.item.id,
                      jobId: selectedImageJob(context), historyIndex: context.historyIndex,
                    })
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

            if (ui.apiVersion >= 11 && typeof ui.registerTurnView === 'function' && typeof ui.watchState === 'function') {
              try {
                const noticeStores = new Map()
                const subscribeTurnNotice = (gameId, listener) => {
                  const id = String(gameId || '')
                  if (!id) return () => {}
                  let entry = noticeStores.get(id)
                  const created = !entry
                  if (!entry) {
                    entry = { data: null, listeners: new Set(), stop: null }
                    noticeStores.set(id, entry)
                  }
                  entry.listeners.add(listener)
                  if (created) {
                    try {
                      entry.stop = ui.watchState(id, 'turn-notice', value => {
                        entry.data = value && typeof value === 'object' ? value : null
                        for (const fn of [...entry.listeners]) { try { fn() } catch {} }
                      })
                    } catch { entry.stop = null }
                  }
                  return () => {
                    entry.listeners.delete(listener)
                    if (!entry.listeners.size) {
                      try { entry.stop?.() } catch {}
                      if (noticeStores.get(id) === entry) noticeStores.delete(id)
                    }
                  }
                }
                const readTurnNotice = (gameId, turn) => {
                  const turns = noticeStores.get(String(gameId || ''))?.data?.turns
                  const notice = turns && turns[String(turn)]
                  return notice && typeof notice.text === 'string' && notice.text ? notice : null
                }
                function TurnImageNotice({ gameId, turn }) {
                  const [, setTick] = useState(0)
                  useEffect(() => subscribeTurnNotice(gameId, () => setTick(n => n + 1)), [gameId])
                  const notice = readTurnNotice(gameId, turn)
                  if (!notice) return null
                  return h('figure', { className: 'dsh-tavern-plugin-media dsh-tavern-illustration', 'data-dti-turn-notice': '' },
                    h('div', {
                      className: notice.failed ? 'dsh-tavern-plugin-media-failed' : 'dsh-tavern-plugin-media-pending',
                      role: notice.failed ? 'alert' : 'status',
                    }, notice.text))
                }
                const offTurnNotice = ui.registerTurnView({
                  id: 'turn-notice',
                  label: '配图提示',
                  placement: 'after',
                  render: ({ gameId, turn, settled, greeting } = {}) => {
                    if (!settled || greeting || !gameId || !Number.isSafeInteger(turn) || turn < 1) return null
                    return h(TurnImageNotice, { gameId, turn })
                  },
                })
                owner.effect?.(() => () => {
                  try { offTurnNotice?.() } catch {}
                  for (const entry of noticeStores.values()) { try { entry.stop?.() } catch {} }
                  noticeStores.clear()
                }, 'dsh-tavern-image: turn notice')
              } catch (error) {
                reportHost('tavernui-turn-notice-failed', { message: String(error && error.message || error).slice(0, 200) })
              }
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
