    // 注意：Tavern 的 .dsh-tavern-illustration 是 flex 列容器且 align-items:flex-start，
    // 子元素默认宽度由内容决定（图片多宽就多宽）。显式撑满，宽度设置与容器测量才有参照。
    // 不能写 width:100%：Tavern 插图容器是 flex 列容器且 align-items:flex-start，子元素宽度由内容决定，
    // 写 100% 会让「我的宽度依赖父容器、父容器又由我决定」形成循环，
    // 浏览器只能按最小内容解析，图会塔缩成缩略图大小（实测设 2000 只显示 95px）。
    const wrapStyle = { margin: '14px 0', textAlign: 'center' }
    const noteStyle = { display: 'inline-block', padding: '10px 16px', borderRadius: '10px', fontSize: '13px',
      color: 'var(--dsw-alias-label-tertiary)', border: '1px dashed var(--dsw-alias-border-l2)', background: 'transparent' }
    const buttonStyle = { padding: '8px 16px', borderRadius: '9px', border: '1px solid var(--dsw-alias-border-l2)',
      background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', fontSize: '13px' }

    // ---- 正文插图的统一显示宽度（全局设置）---------------------------------
    // 只改正文里的显示宽度：不重采样原图、不改生成分辨率，点开后的全屏看图也不受影响。
    // 启动时从 /state 读一次（刷新/重启后依然生效），设置里保存成功后立刻更新。
    // 正文渲染只读这个变量 —— 每张图都不再单独发请求（渲染热路径上不允许有网络请求）。
    const IMAGE_WIDTH_LIMIT = { min: 160, max: 2000, fallback: 660 }
    let bodyImageWidth = 0   // 0 = 没设置过，沿用正文原来的显示样式
    // 说明：显示上限固定用视口宽度（最多铺满屏幕），不再去测「聊天区有多宽」——
    // 那个值随面板变化（正文 873、图库 647），怎么量都会让人怀疑数字，不如直接不测。
    const imageWidthListeners = new Set()

    /** 归一化显示宽度：空值 / 非数字 / <= 0 一律当 0（默认）；其余夹进 160–1200 的整数。 */
    function normalizeImageWidth(value) {
      if (value === null || value === undefined || value === '') return 0
      const width = Number(value)
      if (!Number.isFinite(width) || width <= 0) return 0
      return Math.min(IMAGE_WIDTH_LIMIT.max, Math.max(IMAGE_WIDTH_LIMIT.min, Math.round(width)))
    }

    /** 配置变化时通知已挂载的正文图片，不用等宿主再次渲染消息。 */
    function applyImageWidth(value) {
      const next = normalizeImageWidth(value)
      if (next === bodyImageWidth) return
      bodyImageWidth = next
      if (typeof imagePlacement !== 'undefined') {
        imagePlacement = { ...imagePlacement, width: next }
        for (const listener of placementListeners) listener(imagePlacement)
      }
      for (const notify of imageWidthListeners) notify(next)
    }

    function useImageWidth() {
      const [width, setWidth] = useState(bodyImageWidth)
      useEffect(() => {
        imageWidthListeners.add(setWidth)
        setWidth(bodyImageWidth)
        return () => imageWidthListeners.delete(setWidth)
      }, [])
      return width
    }

    /**
     * 正文插图统一的宽度样式。没设置过（0）时原样返回调用方原来的默认样式，
     * 保证"不设置"和现在的显示效果一模一样；设置后限制到正文容器的 96%，
     * 高度仍由浏览器按原比例算，窄聊天栏也不会溢出。
     */
    function imageWidthStyle(defaults, configuredWidth) {
      if (!configuredWidth) return defaults
      // 展开 defaults：以后给默认样式加键（objectFit / aspectRatio 之类）不会在这里被悄悄丢掉。
      // 上限固定用视口宽度：设多大就显示多大，最多铺满屏幕，再大也不加。
      // 不用百分比（图片的父容器宽度由图片自己撑开，会形成循环把图锁死），也不去猜聊天区有多宽。
      return { ...defaults, width: configuredWidth + 'px', maxWidth: '96vw' }
    }

    /**
     * 手机端兜底：把宽度算成确定的像素值，用 !important 直接写到 <img> 上。
     * 行内 style 在手机上会被挤小（实测设 2000 只显示 95 px）：宿主 tavern.css 给插图加了
     * max-height: min(240px, 35svh)，部分 WebView 还不认 min()/svh，整条声明作废后
     * 只剩 flex 收缩 + 高度上限在起作用。行内 !important 压得过任何样式表规则，
     * 宽度也不再依赖 vw / min() 的支持情况，每次窗口变化（转屏、键盘）重新算一次。
     * restore 是没设置宽度（0）时要还原的行内值，必须和 render 里的默认样式一致。
     */
    const FORCED_IMAGE_PROPS = ['width', 'min-width', 'max-width', 'height', 'max-height', 'flex-shrink']
    function forceImageWidth(el, configuredWidth, restore) {
      if (!el || !el.style) return
      if (!configuredWidth) {
        for (const prop of FORCED_IMAGE_PROPS) {
          el.style.removeProperty(prop)
          if (restore && restore[prop]) el.style.setProperty(prop, restore[prop])
        }
        return
      }
      const viewport = Math.max(window.innerWidth || 0, (document.documentElement && document.documentElement.clientWidth) || 0)
      const px = Math.max(1, Math.round(Math.min(configuredWidth, viewport ? viewport * 0.96 : configuredWidth)))
      el.style.setProperty('width', px + 'px', 'important')
      el.style.setProperty('min-width', px + 'px', 'important')
      el.style.setProperty('max-width', px + 'px', 'important')
      el.style.setProperty('height', 'auto', 'important')
      el.style.setProperty('max-height', 'none', 'important')
      el.style.setProperty('flex-shrink', '0', 'important')
    }

    /** 返回一个 ref 回调，挂到 <img> 上即可：宽度设置变化、图片重新挂载、窗口尺寸变化时都重新落一次。 */
    function useForcedImageWidth(configuredWidth, restore) {
      const [el, setEl] = useState(null)
      const restoreKey = JSON.stringify(restore || {})
      useEffect(() => {
        if (!el) return undefined
        forceImageWidth(el, configuredWidth, restore)
        if (!configuredWidth) return undefined
        const onResize = () => forceImageWidth(el, configuredWidth, restore)
        window.addEventListener('resize', onResize)
        window.addEventListener('orientationchange', onResize)
        return () => {
          window.removeEventListener('resize', onResize)
          window.removeEventListener('orientationchange', onResize)
        }
      }, [el, configuredWidth, restoreKey])
      return setEl
    }

    /** 单张图：占位 → 轮询 → <img>。 */
    function InlineImage(props) {
      const { prompt, imageKey, auto } = props
      const displayWidth = useImageWidth()
      const forcedWidthRef = useForcedImageWidth(displayWidth, { width: '100%', 'max-width': 'min(660px, 96vw)' })
      const [state, setState] = useState(auto ? 'pending' : 'idle')
      const [error, setError] = useState('')
      const [jobId, setJobId] = useState('')
      const [attempt, setAttempt] = useState(0)

      useEffect(() => {
        if (!auto && attempt === 0) { setState('idle'); return undefined }
        let cancelled = false
        let timer = null

        function poll(id) {
          jsonFetch(`${BASE}/jobs?id=${encodeURIComponent(id)}`).then(data => {
            if (cancelled) return
            const job = data?.job
            if (!job) { setState('failed'); setError((globalThis.__dshTavernT?.("imageMedia.ecbfbbc1") ?? "作业已丢失")); return }
            if (job.status === 'failed') { setState('failed'); setError(job.error || (globalThis.__dshTavernT?.("imageMedia.6ae5718e") ?? "画失败了")); return }
            if (job.status === 'done') { setJobId(id); setState('done'); return }
            setState(job.status === 'running' ? 'running' : 'pending')
            timer = setTimeout(() => poll(id), 1500)
          }).catch(err => {
            if (cancelled) return
            setState('failed')
            setError(err?.message ?? String(err))
          })
        }

        async function run() {
          setState('pending')
          setError('')
          try {
            const found = await jsonFetch(`${BASE}/jobs?key=${encodeURIComponent(imageKey)}`).catch(() => null)
            if (cancelled) return
            if (found?.job) {
              if (found.job.status === 'done') { setJobId(found.job.id); setState('done'); return }
              // A terminal failure is safe to retry with the same key. The
              // server replaces failed jobs on POST while retaining dedupe for
              // active and completed jobs.
              if (found.job.status === 'failed') {
                if (attempt === 0) { setState('failed'); setError(found.job.error || (globalThis.__dshTavernT?.("imageMedia.6ae5718e") ?? "画失败了")); return }
                // An explicit retry click increments attempt and submits fresh.
              } else {
                poll(found.job.id)
                return
              }
            }
            const created = await jsonFetch(`${BASE}/jobs`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ tag: prompt, key: imageKey, origin: 'inline' }),
            })
            if (cancelled) return
            if (created?.id) poll(created.id)
            else { setState('failed'); setError(created?.error || (globalThis.__dshTavernT?.("imageMedia.d05232f1") ?? "提交失败")) }
          } catch (err) {
            if (!cancelled) { setState('failed'); setError(err?.message ?? String(err)) }
          }
        }

        void run()
        return () => { cancelled = true; if (timer) clearTimeout(timer) }
      }, [imageKey, prompt, auto, attempt])

      if (state === 'done' && jobId) {
        const src = `${BASE}/jobs?id=${encodeURIComponent(jobId)}&image=1`
        return h('div', { style: wrapStyle },
          h('img', { ref: forcedWidthRef, src, loading: 'lazy', decoding: 'async', alt: (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"), title: (globalThis.__dshTavernT?.("imageMedia.11f255d3") ?? "点一下在 DSH 里看大图"), style: { display: 'block', ...imageWidthStyle({ width: '100%', maxWidth: 'min(660px, 96vw)' }, displayWidth), borderRadius: '10px', cursor: 'zoom-in', background: '#1a1d24', margin: '10px auto' }, onClick: () => viewImage(jobId, '') }))
      }
      if (state === 'failed') {
        return h('div', { style: wrapStyle },
          h('span', { style: noteStyle }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.d0c19dda", { p0: error }) : ('画这张失败：' + error + ' '))),
          h('button', { style: buttonStyle, onClick: () => { setError(''); setAttempt(v => v + 1) } }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")))
      }
      if (state === 'idle') {
        return h('div', { style: wrapStyle },
          h('button', { style: buttonStyle, title: prompt, onClick: () => setAttempt(v => v + 1) }, (globalThis.__dshTavernT?.("imageMedia.5e0dd800") ?? "🖼 画这张图")))
      }
      return h('div', { style: wrapStyle },
        h('span', { style: noteStyle }, (state === 'running' ? (globalThis.__dshTavernT?.("imageMedia.32e0c554") ?? "正在画…") : (globalThis.__dshTavernT?.("storyLedger.f62e202e") ?? "排队中…")) + ' ' + prompt.slice(0, 40)))
    }

    /** 官方接口下的插图（kind = dsh-tavern-image/image）。
     *  item.data 里带着 jobId —— 所以放大、右键看提示词、长按、重画全都照用。
     *  官方内置的 image 类型做不到这些（尺寸和交互由 Tavern 固定，插件插不进手）。 */
    function OfficialImage(props) {
      const { item } = props

      const jobId = String(item && item.data && item.data.jobId || '')
      const replacement = item && item.data && item.data.replacement && typeof item.data.replacement === 'object' ? item.data.replacement : null
      const activeJobId = String(replacement && replacement.jobId || jobId)
      const mediaContext = {
        gameId: String(props.gameId || ''), turn: props.turn,
        textVersion: String(item && item.textVersion || ''), mediaId: String(item && item.id || ''), jobId,
      }
      const title = String(item && item.caption || '')
      const [imgError, setImgError] = useState('')
      const [imgNonce, setImgNonce] = useState(0)
      const [imgRetry, setImgRetry] = useState(0)
      const [actionBusy, setActionBusy] = useState(false)
      const [polledJob, setPolledJob] = useState(null)
      const [actionJobId, setActionJobId] = useState('')
      const activeActionJobId = React.useRef('')

      useEffect(() => { activeActionJobId.current = ''; setPolledJob(null); setActionJobId('') }, [item && item.id])
      const effectiveJobId = String(actionJobId || activeJobId)

      // Poll only this media item's active job. GET is safe to retry; paid POSTs below are single-flight.
      useEffect(() => {
        const jobState = polledJob && String(polledJob.id || '') === effectiveJobId ? String(polledJob.state || '') : ''
        const state = String(jobState || replacement && replacement.state || item && item.status || '')
        if (!effectiveJobId || !['pending', 'running', 'queued', 'processing', 'uncertain', 'failed', 'cancelled'].includes(state)) return undefined
        let live = true
        const poll = () => jsonFetch(BASE + '/job-detail?id=' + encodeURIComponent(effectiveJobId), { cache: 'no-store' })
          .then(result => {
            if (!live || (activeActionJobId.current && activeActionJobId.current !== effectiveJobId) || !result || !result.job) return
            setPolledJob(result.job)
            const providerMayStillBeWorking = result.job.requestMayHaveSucceeded === true || (result.job.state === 'cancelled' && (result.job.requestStarted === true || result.job.cancelMayHaveContinued === true))
            if (String(result.job.id || '') === effectiveJobId && ['done', 'ready', 'failed', 'cancelled'].includes(result.job.state) && !providerMayStillBeWorking) mediaUncertainActions.delete(mediaContext.mediaId)
          })
          .catch(() => {})
        poll()
        if (state === 'failed' || state === 'cancelled' || state === 'uncertain') return () => { live = false }
        const timer = setInterval(poll, 1800)
        return () => { live = false; clearInterval(timer) }
      }, [effectiveJobId, replacement && replacement.state, item && item.status, polledJob && polledJob.state])

      async function mediaAction(operation, extra = {}) {
        const lock = mediaContext.mediaId
        const readOnlyRecovery = operation === 'recover'
        if (actionBusy || mediaPostLocks.has(lock) || (!readOnlyRecovery && mediaUncertainActions.has(lock)) || !validMediaContext(mediaContext)) return
        mediaPostLocks.add(lock)
        setActionBusy(true)
        try {
          const result = await jsonFetch(BASE + '/media-action', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ operation, ...mediaContext, jobId: effectiveJobId, ...extra }),
          })
          if (!result?.ok) throw new Error(result?.error || (globalThis.__dshTavernT?.("common.719a64cd") ?? "请求未确认"))
          const nextJobId = String(result.jobId || effectiveJobId)
          activeActionJobId.current = nextJobId
          setActionJobId(nextJobId)
          setPolledJob({ ...(polledJob || {}), ...result, id: nextJobId, state: result.state || (operation === 'cancel' ? 'cancelled' : 'pending') })
          const providerMayStillBeWorking = result.requestMayHaveSucceeded === true || (result.state === 'cancelled' && (result.cancelMayHaveContinued === true || result.requestStarted === true))
          if (result.state === 'uncertain' || providerMayStillBeWorking) mediaUncertainActions.add(lock)
          else if (readOnlyRecovery && ['ready', 'done', 'failed', 'cancelled'].includes(result.state)) mediaUncertainActions.delete(lock)
          if (typeof showToast === 'function') {
            if (readOnlyRecovery) showToast(({ ready: (globalThis.__dshTavernT?.("imageMedia.2b7de562") ?? "已找回这张图"), done: (globalThis.__dshTavernT?.("imageMedia.2b7de562") ?? "已找回这张图"), pending: (globalThis.__dshTavernT?.("imageMedia.2aa808ba") ?? "已重新查询，任务仍在处理中"), running: (globalThis.__dshTavernT?.("imageMedia.2aa808ba") ?? "已重新查询，任务仍在处理中"), failed: (globalThis.__dshTavernT?.("imageMedia.b4ad0604") ?? "已确认这张图失败"), uncertain: (globalThis.__dshTavernT?.("imageMedia.5b3fbbf3") ?? "状态仍待确认，请到生图平台检查") })[result.state] || (globalThis.__dshTavernT?.("imageMedia.7885c89a") ?? "已重新查询这张图的状态"), result.state === 'uncertain' ? 'fail' : 'ok')
            else if (operation !== 'cancel') showToast((globalThis.__dshTavernT?.("imageMedia.721c2703") ?? "已提交这张图的任务"), 'ok')
            else if (result.state === 'uncertain' || result.requestMayHaveSucceeded === true) showToast((globalThis.__dshTavernT?.("imageMedia.8b625018") ?? "取消状态待确认，请到生图平台检查；不会自动重试"), 'fail')
            else if (result.state === 'cancelled' && (result.cancelMayHaveContinued === true || result.requestStarted === true)) showToast((globalThis.__dshTavernT?.("imageMedia.102b80cc") ?? "已停止本地等待，但平台可能继续生成；请检查平台用量"), 'fail')
            else if (result.state === 'cancelled') showToast((globalThis.__dshTavernT?.("imageMedia.cfb69085") ?? "已取消这张图的任务"), 'ok')
            else if (result.state === 'done') showToast((globalThis.__dshTavernT?.("imageMedia.16340f7f") ?? "这张图已完成，未取消"), 'ok')
            else showToast((globalThis.__dshTavernT?.("imageMedia.6e461e9d") ?? "取消状态：") + String(result.state || (globalThis.__dshTavernT?.("imageMedia.27b5842c") ?? "待确认")) + (globalThis.__dshTavernT?.("imageMedia.1f7df6d6") ?? "；请检查这张图的任务"), 'fail')
          }
        } catch (error) {
          if (error && error.submissionNotStarted === true) {
            mediaUncertainActions.delete(lock)
            if (typeof showToast === 'function') showToast(String(error.message || (globalThis.__dshTavernT?.("imageMedia.b9a09455") ?? "请求未提交")), 'fail')
            setPolledJob({ ...(polledJob || {}), state: 'failed', error: String(error.message || error), id: effectiveJobId })
            return
          }
          // Network errors are ambiguous: never repeat a possibly accepted paid request.
          if (!readOnlyRecovery) mediaUncertainActions.add(lock)
          setPolledJob({ ...(polledJob || {}), state: 'uncertain', error: String(error?.message || error), id: effectiveJobId })
        } finally { mediaPostLocks.delete(lock); setActionBusy(false) }
      }

      // 取图失败自动重试：宿主报 ready 之后文件可能还在写，这段窗口会 404
      useEffect(() => {
        if (!imgError || imgRetry >= 20) return undefined
        const timer = setTimeout(() => { setImgError(''); setImgRetry(n => n + 1); setImgNonce(x => x + 1) }, 1500)
        return () => clearTimeout(timer)
      }, [imgError, imgRetry])

      const currentPolledJob = polledJob && String(polledJob.id || '') === effectiveJobId ? polledJob : null
      const recoveredReady = Boolean(currentPolledJob && ['ready', 'done'].includes(currentPolledJob.state))
      const displayJobId = recoveredReady ? effectiveJobId : jobId
      const displayMediaContext = { ...mediaContext, jobId: displayJobId }
      const activeReplacement = replacement && !recoveredReady
      const cachedImageReady = ['done', 'ready'].includes(String(currentPolledJob && currentPolledJob.state || replacement && replacement.state || ''))
        || String(item && item.status || '') === 'ready'
      const src = recoveredReady
        ? BASE + '/jobs?id=' + encodeURIComponent(effectiveJobId) + '&image=1'
        : String(item && item.url || '') || (cachedImageReady && jobId && !(item && item.status === 'failed') && !(item && item.data && item.data.cancelled === true) ? BASE + '/jobs?id=' + encodeURIComponent(jobId) + '&image=1' : '')
      const jobMayHaveReachedProvider = Boolean(currentPolledJob && (currentPolledJob.requestMayHaveSucceeded === true || currentPolledJob.state === 'uncertain'))
      const isUncertain = Boolean((currentPolledJob && currentPolledJob.state === 'uncertain') || jobMayHaveReachedProvider || (replacement && replacement.state === 'uncertain' && !recoveredReady))
      const isCancelled = !recoveredReady && (Boolean(item && item.data && item.data.cancelled === true) || Boolean(currentPolledJob && currentPolledJob.state === 'cancelled') || Boolean(replacement && replacement.state === 'cancelled'))
      const taskState = recoveredReady ? 'done' : isUncertain ? 'uncertain' : isCancelled ? 'cancelled' : String(currentPolledJob && currentPolledJob.state || replacement && replacement.state || (item && item.status === 'failed' ? 'failed' : item && item.status === 'pending' ? 'pending' : 'done'))
      const cancellationMayContinue = Boolean((item && item.data && item.data.cancelMayHaveContinued === true) || (replacement && (replacement.cancelMayHaveContinued === true || replacement.requestStarted === true)) || (currentPolledJob && currentPolledJob.state === 'cancelled' && currentPolledJob.requestStarted === true))
      const queryUnavailable = Boolean(currentPolledJob && currentPolledJob.state === 'uncertain' && currentPolledJob.backend === 'comfyui' && !currentPolledJob.comfyId)
      const statusLabel = ({ queued: (globalThis.__dshTavernT?.("backgroundWait.4dcbbcfa") ?? "排队中"), pending: (globalThis.__dshTavernT?.("backgroundWait.4dcbbcfa") ?? "排队中"), running: (globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中"), processing: (globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中"), done: (globalThis.__dshTavernT?.("common.33246f6a") ?? "完成"), ready: (globalThis.__dshTavernT?.("common.33246f6a") ?? "完成"), failed: (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败"), cancelled: (globalThis.__dshTavernT?.("common.a5ffdc95") ?? "已取消"), uncertain: (globalThis.__dshTavernT?.("imageMedia.6743086c") ?? "状态待确认") })[taskState] || (globalThis.__dshTavernT?.("imageMedia.6743086c") ?? "状态待确认")
      // 顺利出图时不再挂一行「完成」文案：图本身就是结果，状态行只在需要说明时出现。
      const quietStatus = taskState === 'done' && !activeReplacement && !(item && item.status === 'failed')
      // 没有画面可看时（生成中／失败／已取消／待确认）也要给一块能点的占位：点一下、右键或长按
      // 都能打开提示词编辑器，改完重画。否则这些状态下页面只剩一行文字，用户没有任何出路
      //（失败后点重试、再马上取消，就会掉进这个死角）。
      const showImage = Boolean(src) && (!imgError || imgRetry < 20)
      const placeholderText = taskState === 'failed' ? (globalThis.__dshTavernT?.("imageMedia.e6e24253") ?? "配图失败 · 点这里改提示词重画")
        : taskState === 'cancelled' ? (globalThis.__dshTavernT?.("imageMedia.86e6ec7b") ?? "这张图已取消 · 点这里改提示词重画")
          : taskState === 'uncertain' ? (globalThis.__dshTavernT?.("imageMedia.bc85031d") ?? "等待平台确认 · 点这里改提示词重画")
            : (globalThis.__dshTavernT?.("assetPackSetupUi.3885305c") ?? "正在生成…")
      const placeholder = h('div', {
        key: 'illustration-placeholder',
        title: (globalThis.__dshTavernT?.("imageMedia.15656a34") ?? "点一下或右键改提示词 / 重画"),
        style: { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '110px', maxWidth: 'min(660px, 96vw)', borderRadius: '10px', background: '#1a1d24', border: '1px dashed #2c313c', color: '#8b93a1', fontSize: '12px', cursor: 'pointer', margin: '10px 0', userSelect: 'none' },
        onClick: () => openEditorFor(displayJobId, title, displayMediaContext),
        onContextMenu: event => {
          cancelPress()
          event.preventDefault()
          event.stopPropagation()
          openEditorFor(displayJobId, title, displayMediaContext)
        },
        onMouseDown: event => { if (event.button === 0) beginPress(displayJobId, title, displayMediaContext) },
        onMouseUp: cancelPress, onMouseLeave: cancelPress,
        onTouchStart: () => beginPress(displayJobId, title, displayMediaContext),
        onTouchEnd: cancelPress, onTouchMove: cancelPress,
      }, placeholderText)
      // TavernPluginMediaItem 会统一追加 figcaption；这里保留 alt 和预览标题即可。
      return h('div', { style: wrapStyle, 'data-dti-inline-picture': '', 'data-dti-plan-align': item?.data?.imageLayout?.align,
        'data-dti-plan-width': item?.data?.imageLayout?.width, 'data-dti-plan-wrap': item?.data?.imageLayout?.wrap },
        showImage ? h('div', { className: 'dti-inline-picture-frame' }, h('img', {
          key: 'official-img-' + imgNonce, src, loading: 'lazy', decoding: 'async', alt: title || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"),
          onError: () => setImgError((globalThis.__dshTavernT?.("settings.f6b7a41e") ?? "加载失败")),
          title: (globalThis.__dshTavernT?.("imageMedia.703726e3") ?? "点一下看大图 · 右键或长按改提示词 / 重画"),
          style: { display: 'block', width: 'auto', maxWidth: 'min(660px, 100%)', height: 'auto', maxHeight: 'none', borderRadius: '10px', cursor: 'zoom-in', background: '#1a1d24', margin: '10px auto', touchAction: 'manipulation' },
          onClick: () => viewImage(displayJobId, title),
          onContextMenu: event => {
            cancelPress()
            event.preventDefault()
            event.stopPropagation()
            openEditorFor(displayJobId, title, displayMediaContext)
          },
          onMouseDown: event => { if (event.button === 0) beginPress(displayJobId, title, displayMediaContext) },
          onMouseUp: cancelPress, onMouseLeave: cancelPress,
          onTouchStart: () => beginPress(displayJobId, title, displayMediaContext),
          onTouchEnd: cancelPress, onTouchMove: cancelPress,
        })) : placeholder,
        quietStatus && showImage ? h('div', { className: 'dti-inline-actions' },
          h('button', { type: 'button', onClick: () => openEditorFor(displayJobId, title, displayMediaContext) }, (globalThis.__dshTavernT?.("common.896a3987") ?? "查看提示词")),
          h('button', { type: 'button', onClick: () => openImageEditFor(displayJobId, title) }, (globalThis.__dshTavernT?.("imageMedia.ea9c737c") ?? "改图"))) : null,
        imgError ? h('div', { style: noteStyle }, imgRetry >= 20 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.6e71b59b", { p0: imgError }) : ('图取不到（' + imgError + '）　')) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.5718717d", { p0: imgRetry }) : ('正在取回…（第 ' + imgRetry + ' 次）')), imgRetry >= 20 ? h('button', { type: 'button', onClick: () => { setImgError(''); setImgRetry(0); setImgNonce(x => x + 1) } }, (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取")) : null) : null,
        quietStatus ? null : h('div', { style: { ...noteStyle, marginTop: '4px' }, role: 'status', 'aria-live': 'polite' },
          taskState === 'uncertain' ? (queryUnavailable
            ? (globalThis.__dshTavernT?.("imageMedia.38771184") ?? "状态待确认：旧作业没有保存 ComfyUI 任务号，无法查询找回；若 ComfyUI 未收到任务，请从正文末重新生图。")
            : (globalThis.__dshTavernT?.("imageMedia.a647c6e9") ?? "状态待确认：任务号 ") + effectiveJobId + (currentPolledJob?.comfyId ? '（ComfyUI ' + String(currentPolledJob.comfyId) + '）' : currentPolledJob?.providerTaskId ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.17b7988c", { p0: String(currentPolledJob.providerTaskId) }) : ('（平台任务 ' + String(currentPolledJob.providerTaskId) + '）')) : '') + (globalThis.__dshTavernT?.("imageMedia.35bfc3dc") ?? "；请到生图平台检查，暂不自动重试。")) :
          taskState === 'cancelled' && cancellationMayContinue ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.2ae6fb6e", { p0: replacement?.error ? ' ' + String(replacement.error).slice(0, 140) : '' }) : ('已停止本地等待，但平台请求可能已发出并继续生成；请到生图平台检查用量。' + (replacement?.error ? ' ' + String(replacement.error).slice(0, 140) : ''))) :
          taskState === 'cancelled' ? (globalThis.__dshTavernT?.("common.a5ffdc95") ?? "已取消") :
          (activeReplacement ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.373b99cd", { p0: statusLabel, p1: replacement.error || currentPolledJob?.error ? '：' + String(replacement.error || currentPolledJob.error).slice(0, 100) : '' }) : ('替换任务' + statusLabel + (replacement.error || currentPolledJob?.error ? '：' + String(replacement.error || currentPolledJob.error).slice(0, 100) : ''))) :
           item && item.status === 'failed' ? (globalThis.__dshTavernT?.("imageMedia.81a9c337") ?? "配图失败：") + String(item.error || currentPolledJob?.error || (globalThis.__dshTavernT?.("common.b98c9d9d") ?? "未知原因")).slice(0, 120) : statusLabel)),
        validMediaContext(mediaContext) && (Boolean(replacement) || item && item.status === 'pending' || ['pending', 'running', 'queued', 'processing'].includes(currentPolledJob?.state)) && !actionBusy && ['pending', 'running', 'queued', 'processing'].includes(taskState)
          ? h('button', { type: 'button', onClick: () => mediaAction('cancel'), disabled: actionBusy }, (globalThis.__dshTavernT?.("imageMedia.4fd4db97") ?? "取消这张图")) : null,
        validMediaContext(mediaContext) && !actionBusy && taskState === 'failed' && !jobMayHaveReachedProvider
          ? h('button', { type: 'button', onClick: () => mediaAction('retry'), disabled: actionBusy }, (globalThis.__dshTavernT?.("imageMedia.b615078f") ?? "重试这张图")) : null,
        validMediaContext(mediaContext) && !queryUnavailable && (taskState === 'uncertain' || (taskState === 'cancelled' && cancellationMayContinue))
          ? h('button', { type: 'button', onClick: () => mediaAction('recover'), disabled: actionBusy }, actionBusy ? (globalThis.__dshTavernT?.("imageMedia.15954fd6") ?? "查询中…") : (globalThis.__dshTavernT?.("imageMedia.3e2080bd") ?? "重新查询状态")) : null)
    }

    function validMediaContext(context) {
      return Boolean(context && context.gameId && context.mediaId && context.jobId && context.textVersion && Number.isFinite(Number(context.turn)))
    }
    const mediaPostLocks = new Set()
    const mediaUncertainActions = new Set()

    /**
     * 长按 / 右键图片：打开编辑器，并把这张图的提示词读出来。
     */
    function openEditorFor(jobId, title, mediaContext, { inlineTarget = null, trigger = null, mode = 'redraw', imageUrl = '', expanded = false } = {}) {
      try {
        if (!jobId || typeof openPromptEditor !== 'function') return
        const requestId = openEditorFor.requestId = (openEditorFor.requestId || 0) + 1
        openPromptEditor({ open: true, openRequestId: requestId, jobId: String(jobId), prompt: '', negative: '', instruction: '', note: '', busy: '',
          loading: true, submitted: false, uncertain: false, mediaContext: validMediaContext(mediaContext) ? mediaContext : null,
          channelId: '', generationMode: 'text', refreshReferences: false, sourceBackend: '', inputsLoading: true, inputsError: '', inputsReload: 0,
          channels: [], channelLoadFailed: false, inlineTarget, inlineFigure: trigger?.closest(DISPLAY_FIGURES), trigger, mode, expanded, editOpened: mode === 'edit',
          imageUrl, title, inputReady: false, editorConfig: null })
        jsonFetch(BASE + '/job-detail?id=' + encodeURIComponent(String(jobId)), { cache: 'no-store' })
          .then(r => {
            if (!r?.ok || !r.job) { openPromptEditor({ forJobId: String(jobId), forRequestId: requestId, loading: false, note: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.793bc8fa", { p0: r?.error || '' }) : ('读不到提示词：' + (r?.error || ''))) }); return }
            const sceneText = String(r.job.rawPrompt || r.job.tag || r.job.prompt || '')
            const blocksText = String(r.job.promptText || '')
            openPromptEditor({
              forJobId: String(jobId), forRequestId: requestId, loading: false,
              canCompareOriginal: r.job.canCompareOriginal === true,
              prompt: blocksText || sceneText,
              negative: String(r.job.inputNegative ?? r.job.negative ?? ''),
              note: '',
            })
          })
          .catch(error => openPromptEditor({ forJobId: String(jobId), forRequestId: requestId, loading: false, note: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: error?.message ?? error }) : ('读取失败：' + (error?.message ?? error))) }))
      } catch (error) {
        reportHost('editor-open-failed', { message: String(error?.message ?? error).slice(0, 200) })
      }
    }

    /** 长按计时器（按住 0.55 秒算长按） */
    let pressTimer = null
    function beginPress(jobId, title, mediaContext) {
      cancelPress()
      pressTimer = setTimeout(() => { pressTimer = null; openEditorFor(jobId, title, mediaContext) }, 550)
    }
    function cancelPress() {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null }
    }

    /** 显示一条浮层提示（z-index 拉满，盖在设置面板上面） */
    let showToast = null

    function Toast() {
      const [msg, setMsg] = React.useState(null)
      showToast = (text, kind) => {
        setMsg({ text: String(text ?? ''), kind: kind || 'ok', at: Date.now() })
        setTimeout(() => setMsg(cur => (cur && Date.now() - cur.at >= 3000 ? null : cur)), 3200)
      }
      if (!msg) return null
      const ok = msg.kind !== 'fail'
      return React.createElement('div', {
        style: {
          position: 'fixed', left: '50%', bottom: '64px', transform: 'translateX(-50%)',
          zIndex: 2147483004, padding: '14px 26px', borderRadius: '12px',
          background: ok ? 'linear-gradient(180deg,#2a9d63,#1f7d4c)' : 'linear-gradient(180deg,#c9484b,#a53a3d)',
          color: '#fff', fontSize: '15px', fontWeight: 600, letterSpacing: '.3px',
          boxShadow: '0 12px 40px rgba(0,0,0,.55)', border: '1px solid rgba(255,255,255,.22)',
          pointerEvents: 'none', maxWidth: '80vw', textAlign: 'center',
        },
      }, (ok ? '✅ ' : '❌ ') + msg.text)
    }

    /** 右键菜单：跟着鼠标出现的小浮层。z-index 拉满，盖在设置面板上面。 */
    let openContextMenu = null

    function ContextMenu() {
      const [menu, setMenu] = React.useState(null)
      openContextMenu = (next) => setMenu(next)
      React.useEffect(() => {
        if (!menu) return undefined
        const close = () => setMenu(null)
        const onKey = (e) => { if (e.key === 'Escape') close() }
        window.addEventListener('mousedown', close)
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', onKey) }
      }, [menu])
      if (!menu) return null
      const items = Array.isArray(menu.items) ? menu.items : []
      const w = 176
      const left = Math.min(menu.x, Math.max(8, (window.innerWidth || 1200) - w - 8))
      const top = Math.min(menu.y, Math.max(8, (window.innerHeight || 800) - items.length * 36 - 16))
      return h('div', {
        style: {
          position: 'fixed', left: left + 'px', top: top + 'px', width: w + 'px',
          zIndex: 2147483005, padding: '6px', borderRadius: '10px',
          background: '#1d222b', border: '1px solid rgba(150,170,200,.3)',
          boxShadow: '0 12px 36px rgba(0,0,0,.6)', fontSize: '13px',
        },
        onMouseDown: (e) => e.stopPropagation(),
      },
        items.map((item, i) => h('div', {
          key: i,
          onClick: () => { setMenu(null); try { item.onClick?.() } catch {} },
          style: {
            padding: '8px 10px', borderRadius: '7px', cursor: 'pointer',
            color: item.danger ? '#f2686b' : '#dbe3ee',
            display: 'flex', alignItems: 'center', gap: '8px',
          },
          onMouseEnter: (e) => { e.currentTarget.style.background = 'rgba(255,255,255,.08)' },
          onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent' },
        }, h('span', null, item.icon || ''), h('span', null, item.label || ''))),
      )
    }

    /** 打开卡片选择弹窗（人物库里的"绑定卡片"用） */
    let openCardPicker = null

    function CardPicker() {
      const [view, setView] = React.useState({ open: false, all: [], picked: [], index: -1, loading: false })
      openCardPicker = (next) => setView(cur => Object.assign({}, cur, next))
      if (!view.open) return null
      const close = () => openCardPicker({ open: false })
      const toggle = (path) => {
        const picked = view.picked.includes(path) ? view.picked.filter(x => x !== path) : view.picked.concat([path])
        openCardPicker({ picked })
      }
      const confirm = () => {
        try { if (typeof onCardPick === 'function') onCardPick(view.picked, view.index) } catch {}
        close()
      }
      return React.createElement('div', {
        style: { position: 'fixed', inset: '0', zIndex: 2147483003, background: 'rgba(0,0,0,.72)', overflowY: 'auto', padding: '52px 20px', display: 'flex', alignItems: 'flex-start', justifyContent: 'center' },
        onClick: close,
      }, React.createElement('div', {
        style: { width: '520px', maxWidth: '100%', background: 'linear-gradient(180deg,#1b2029,#161a21)', border: '1px solid rgba(120,140,170,.3)', borderRadius: '16px', padding: '22px 24px', boxShadow: '0 20px 60px rgba(0,0,0,.5)' },
        onClick: (e) => e.stopPropagation(),
      },
        React.createElement('div', { style: { fontSize: '16px', fontWeight: 600, color: '#e8eef8', marginBottom: '4px' } }, (globalThis.__dshTavernT?.("imageMedia.dfbb70e6") ?? "🔗 绑定卡片")),
        React.createElement('div', { style: { fontSize: '12px', color: '#9aa3b2', marginBottom: '14px' } }, (globalThis.__dshTavernT?.("imageMedia.42ea92e1") ?? "选中的卡片才会用这个角色的设定。都不选 = 所有卡都能用。")),
        React.createElement('div', { style: { maxHeight: '46vh', overflowY: 'auto', border: '1px solid rgba(120,140,170,.2)', borderRadius: '12px', padding: '6px' } },
          view.all.length
            ? view.all.map(item => React.createElement('label', {
                key: item.path,
                style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 12px', borderRadius: '9px', cursor: 'pointer', background: view.picked.includes(item.path) ? 'rgba(106,168,255,.14)' : 'transparent' },
              },
                React.createElement('input', { type: 'checkbox', checked: view.picked.includes(item.path), onChange: () => toggle(item.path) }),
                React.createElement('span', { style: { fontSize: '13px', color: '#dbe3ee' } }, item.name),
              ))
            : React.createElement('div', { style: { padding: '18px', fontSize: '13px', color: '#6b7480', textAlign: 'center' } }, (globalThis.__dshTavernT?.("imageMedia.020de255") ?? "没读到卡片")),
        ),
        React.createElement('div', { style: { display: 'flex', gap: '12px', justifyContent: 'flex-end', marginTop: '18px' } },
          React.createElement('button', { type: 'button', onClick: () => openCardPicker({ picked: [] }), style: { padding: '8px 18px', fontSize: '13px', borderRadius: '9px', border: '1px solid rgba(120,140,170,.45)', background: 'transparent', color: '#9aa3b2', cursor: 'pointer' } }, (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空")),
          React.createElement('button', { type: 'button', onClick: close, style: { padding: '8px 22px', fontSize: '13px', borderRadius: '9px', border: '1px solid rgba(120,140,170,.45)', background: 'transparent', color: '#dbe3ee', cursor: 'pointer' } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
          React.createElement('button', { type: 'button', onClick: confirm, style: { padding: '8px 22px', fontSize: '13px', borderRadius: '9px', border: '1px solid rgba(230,160,60,.7)', background: 'linear-gradient(180deg,#f0a63c,#e0861f)', color: '#1a1206', fontWeight: 600, cursor: 'pointer' } }, (globalThis.__dshTavernT?.("vertexRegion.f526c899") ?? "确定")),
        ),
      ))
    }

    /** 设计完成后通知设置页刷新 */
    let onCardPick = null

    /** 重画后：旧作业 id → 新作业 id（同一条消息里就地换图） */
    // 重画版本链：旧 jobId → 新 jobId。持久化到 localStorage，刷新后还能翻历史版本。
const REDRAW_KEY = 'dsh-tavern-image-redraw-versions'
const LEGACY_REDRAW_KEY = 'rphub-comfy-redraw-versions'
const redrawnJobs = (() => {
  const map = new Map()
  try {
    const raw = localStorage.getItem(REDRAW_KEY) || localStorage.getItem(LEGACY_REDRAW_KEY)
    if (raw) for (const [k, v] of Object.entries(JSON.parse(raw))) map.set(String(k), String(v))
  } catch {}
  return map
})()
function persistRedraw() {
  try {
    localStorage.setItem(REDRAW_KEY, JSON.stringify(Object.fromEntries([...redrawnJobs].slice(-200))))
  } catch {}
}
/** 给定某个 jobId，返回它所在的整条版本链（最旧 → 最新）。 */
function versionsOf(jobId) {
  const id = String(jobId)
  const ids = [id]
  const guard = new Set([id])
  let cur = id
  while (redrawnJobs.has(cur)) {
    const next = redrawnJobs.get(cur)
    if (!next || guard.has(next)) break
    guard.add(next)
    ids.push(next)
    cur = next
  }
  cur = id
  while (true) {
    let prev = null
    for (const [k, v] of redrawnJobs) { if (v === cur) { prev = k; break } }
    if (!prev || guard.has(prev)) break
    guard.add(prev)
    ids.unshift(prev)
    cur = prev
  }
  return ids
}
    /** 打开提示词编辑器（由长按触发） */
    let openPromptEditor = null
    const REMAKE_CSS = `
      .dti-remake-mount { clear: both; min-inline-size: 0; inline-size: 100%; }
      .dti-remake {
        --remake-ink: var(--dsw-alias-label-primary, CanvasText);
        --remake-muted: var(--dsw-alias-label-secondary, GrayText);
        --remake-line: var(--dsw-alias-border-l2, ButtonBorder);
        --remake-surface: var(--dsw-alias-bg-layer-1, Canvas);
        --remake-input: var(--dsw-specific-input-major, Canvas);
        --remake-accent: var(--dsw-alias-brand-primary, Highlight);
        box-sizing: border-box; color: var(--remake-ink); background: var(--remake-surface);
        border: 1px solid var(--remake-line); border-radius: 10px; padding: 12px clamp(10px, 2vw, 16px);
        font: inherit; font-size: 13px; text-align: start; line-height: 1.45; pointer-events: auto;
      }
      section.dti-remake { margin-block: 8px 14px; }
      section.dti-remake:not([data-compact]) {
        inline-size: min(100%, 780px); margin-inline: auto; padding: 12px clamp(12px, 2vw, 16px);
      }
      section.dti-remake[data-compact] { padding: 0; border: 0; background: transparent; }
      dialog.dti-remake { inline-size: min(92vw, 680px); max-block-size: 86dvh; margin: auto; overflow: auto; }
      .dti-remake::backdrop { background: rgb(15 23 42 / .42); backdrop-filter: blur(4px); }
      .dti-remake [hidden] { display: none !important; }
      .dti-remake :is(.dti-remake-header, .dti-remake-footer, .dti-remake-tabs, .dti-remake-options, .dti-remake-check) { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
      .dti-remake .dti-remake-header { justify-content: space-between; margin-bottom: 10px; }
      .dti-remake .dti-remake-tabs { gap: 2px; padding: 2px; border-radius: 8px; background: color-mix(in srgb, var(--remake-ink) 6%, var(--remake-surface)); }
      .dti-remake .dti-remake-footer { align-items: start; justify-content: space-between; margin-block-start: 10px; }
      .dti-remake .dti-remake-options { flex: 1 1 180px; min-width: 0; }
      .dti-remake .dti-remake-options > details[open] { flex: 1 0 100%; min-width: 0; }
      .dti-remake .dti-remake-sub { display: grid; gap: 8px; padding: 7px 0; }
      .dti-remake .dti-remake-sub button { justify-self: start; }
      .dti-remake .dti-remake-field { display: grid; gap: 5px; min-inline-size: 0; font-weight: 550; }
      .dti-remake .dti-remake-quick { display: grid; grid-template-columns: minmax(0, 1fr) repeat(3, auto); align-items: center; gap: 7px; }
      .dti-remake :is(.dti-remake-field textarea, .dti-remake-field input, .dti-remake-field select) {
        box-sizing: border-box; inline-size: 100%; min-inline-size: 0; padding: 7px 9px;
        color: var(--remake-ink); background: var(--remake-input); border: 1px solid var(--remake-line); border-radius: 7px; font: inherit; font-weight: 400;
      }
      .dti-remake textarea { resize: vertical; }
      .dti-remake textarea.dti-remake-prompt {
        block-size: auto; min-block-size: 112px; max-block-size: max(144px, min(42vh, 320px));
        field-sizing: content; padding: 9px 11px; font-size: 14px; line-height: 1.55;
        white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto;
      }
      .dti-remake .dti-remake-quick textarea { grid-column: 1 / -1; }
      .dti-remake .dti-remake-quick button.dti-remake-dismiss { grid-column: 2; }
      .dti-remake :is(.dti-remake-footer button, .dti-remake-header button, .dti-remake-quick button) {
        min-block-size: 34px; border: 1px solid var(--remake-line); border-radius: 7px; padding: 4px 10px;
        background: transparent; color: inherit; font: inherit; cursor: pointer;
      }
      .dti-remake .dti-remake-tabs button, .dti-remake button.dti-remake-close { border-color: transparent; color: var(--remake-muted); }
      .dti-remake .dti-remake-tabs button[aria-selected=true] { color: var(--remake-ink); background: var(--remake-surface); box-shadow: 0 1px 2px rgb(0 0 0 / .1); }
      .dti-remake .dti-remake-close { min-inline-size: 34px; font-size: 19px; padding-inline: 4px; }
      .dti-remake :is(.dti-remake-footer, .dti-remake-quick) button[data-primary] { background: var(--remake-accent); color: var(--dsw-alias-brand-text, HighlightText); border-color: transparent; font-weight: 600; margin-inline-start: auto; white-space: nowrap; }
      .dti-remake .dti-remake-quick button.dti-remake-more { border-color: transparent; color: var(--remake-muted); font-size: 17px; padding-inline: 6px; }
      .dti-remake button:disabled { opacity: .55; cursor: default; }
      .dti-remake :is(button, summary, textarea, input, select):focus-visible { outline: 2px solid var(--remake-accent); outline-offset: 2px; }
      .dti-remake summary { cursor: pointer; color: var(--remake-muted); padding: 7px 6px; }
      .dti-remake summary:is(:hover, :focus-visible), .dti-remake details[open] > summary { color: var(--remake-ink); }
      .dti-remake :is(.dti-remake-error, .dti-remake-status) { font-size: 12px; overflow-wrap: anywhere; margin: 8px 0 0; color: var(--remake-muted); }
      .dti-remake .dti-remake-error { color: var(--dsw-alias-state-error-primary, CanvasText); }
      @media (pointer: coarse) {
        .dti-remake :is(.dti-remake-header button, .dti-remake-footer button, .dti-remake-quick button, summary) { min-block-size: 44px; }
        .dti-remake .dti-remake-quick button.dti-remake-more { min-inline-size: 44px; }
      }
    `

    /**
     * 长按 / 右键图片 → 打开编辑器：看提示词、改、让后台改、用新提示词重画。
     */
    function PromptEditor() {
      const [view, setView] = React.useState({ open: false, jobId: '', prompt: '', negative: '', instruction: '', note: '', busy: '', loading: false })
      const dialog = React.useRef(null)
      const promptField = React.useRef(null)
      const editTab = React.useRef(null)
      const redrawTab = React.useRef(null)
      const panelId = React.useId()
      openPromptEditor = (next) => setView(cur => {
        if (next.forJobId && (!cur.open || cur.jobId !== next.forJobId)) return cur
        if (next.forRequestId && cur.openRequestId !== next.forRequestId) return cur
        if (next.forInlineTarget && (!cur.open || cur.inlineTarget !== next.forInlineTarget)) return cur
        const { forJobId, forRequestId, forInlineTarget, toggleInline, ...patch } = next
        if (toggleInline && cur.mode === patch.mode && cur.expanded === patch.expanded && cur.trigger === patch.trigger) return { ...cur, open: false }
        if (patch.mode === 'edit') patch.editOpened = true
        return Object.assign({}, cur, patch)
      })
      useEffect(() => {
        if (!view.open || !view.jobId) return undefined
        let live = true
        openPromptEditor({ inputsLoading: true, inputsError: '' })
        jsonFetch(BASE + '/jobs?id=' + encodeURIComponent(view.jobId), { cache: 'no-store' }).then(result => {
          if (!live) return
          if (!result?.ok || !result.job) throw new Error(result?.error || (globalThis.__dshTavernT?.("imageMedia.f7bd120d") ?? "无法读取作业输入"))
          const job = result.job
          openPromptEditor({ forJobId: view.jobId, forRequestId: view.openRequestId, inputsLoading: false, inputsError: '',
            generationMode: job.generationMode === 'reference' ? 'reference' : 'text',
            sourceBackend: String(job.backend || ''), sourceChannelId: String(job.channelId || ''), sourceWorkflowId: String(job.workflow || ''),
            inputReady: job.state === 'done' || job.state === 'ready',
          })
        }).catch(error => { if (live) openPromptEditor({ forJobId: view.jobId, forRequestId: view.openRequestId, inputsLoading: false, inputsError: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.8e5e4b0f", { p0: error?.message || error }) : ('原图设置读取失败：' + (error?.message || error))) }) })
        return () => { live = false }
      }, [view.open, view.jobId, view.openRequestId, view.inputsReload])
      useEffect(() => {
        if (!view.open) return undefined
        let live = true
        jsonFetch(BASE + '/state', { cache: 'no-store' }).then(result => {
          if (!live) return
          const config = result?.config || {}
          const channels = (Array.isArray(config.imageChannels) ? config.imageChannels : []).map(channel => ({ id: String(channel.id || ''), name: String(channel.name || channel.id || ''), provider: String(channel.provider || ''), options: channel.options || {}, referenceSupported: uiSupportsImageReferences(channel, result) })).filter(channel => channel.id)
          const workflows = (result?.workflows || []).filter(item => !item.error && item.enabled !== false)
          const currentWorkflow = workflows.find(item => item.id === config.defaultWorkflow) || workflows.find(item => item.current) || workflows[0]
          openPromptEditor({ forRequestId: view.openRequestId, channels, workflows, currentWorkflow, editorConfig: config, referenceSupported: result?.referenceSupported === true,
            comfyAvailable: Boolean(currentWorkflow || config.comfyUrl || config.comfyHost || config.comfyEnabled) })
        }).catch(() => { if (live) openPromptEditor({ forRequestId: view.openRequestId, channels: [], channelLoadFailed: true }) })
        return () => { live = false }
      }, [view.open, view.openRequestId])
      React.useLayoutEffect(() => {
        if (!view.open) return
        if (view.inlineTarget) {
          const target = view.inlineTarget
          const figure = view.inlineFigure
          const observer = new MutationObserver(() => {
            if (!figure?.isConnected) {
              openPromptEditor({ forRequestId: view.openRequestId, open: false })
              return
            }
            const anchor = figure.closest('[data-dsh-script-media]') || figure
            if (anchor.nextElementSibling === target) return
            // A card script can move the host's live image portal.
            if (target.isConnected && anchor.parentNode.moveBefore) anchor.parentNode.moveBefore(target, anchor.nextSibling)
            else anchor.after(target)
          })
          observer.observe(document.body, { childList: true, subtree: true })
          return () => {
            observer.disconnect()
            target.remove()
          }
        }
        const element = dialog.current
        element?.showModal()
        return () => { if (element?.open) element.close() }
      }, [view.open, view.inlineTarget, view.inlineFigure, view.openRequestId])
      React.useLayoutEffect(() => {
        const trigger = view.trigger
        if (!view.open || !view.inlineTarget || !trigger) return
        const previous = trigger.getAttribute('aria-expanded')
        trigger.setAttribute('aria-expanded', 'true')
        return () => {
          if (previous === null) trigger.removeAttribute('aria-expanded')
          else trigger.setAttribute('aria-expanded', previous)
        }
      }, [view.open, view.inlineTarget, view.trigger])
      React.useLayoutEffect(() => {
        if (view.open && view.mode === 'edit' && view.inlineTarget && document.activeElement === view.trigger) {
          editTab.current?.focus({ preventScroll: true })
        }
        if (!view.open || view.mode !== 'redraw' || view.loading || document.activeElement === editTab.current || document.activeElement === redrawTab.current) return
        const element = promptField.current
        element?.focus({ preventScroll: true })
        if (view.inlineTarget) element?.scrollIntoView({ block: 'nearest' })
      }, [view.open, view.mode, view.expanded, view.loading, view.inlineTarget, view.trigger, view.openRequestId])
      if (!view.open) return null

      const update = patch => openPromptEditor({ ...patch, forJobId: view.jobId, forRequestId: view.openRequestId })
      const close = () => {
        view.trigger?.focus({ preventScroll: true })
        update({ open: false, busy: '', note: '', instruction: '' })
      }
      const say = text => update({ note: text })
      const canEditImage = Boolean(view.imageUrl || view.inputReady || view.editOpened)
      const compact = Boolean(view.inlineTarget && view.mode === 'redraw' && !view.expanded)
      const switchMode = mode => update({ mode, expanded: true })
      const backend = view.channelId === 'comfyui' ? 'comfyui' : view.channelId ? (view.channels || []).find(channel => channel.id === view.channelId)?.provider : view.sourceBackend
      const selectedReferenceChannel = backend === 'comfyui' ? null : (view.channels || []).find(channel => channel.id === (view.channelId || view.sourceChannelId))
      const selectedWorkflow = view.channelId === 'comfyui' ? view.currentWorkflow : view.workflows?.find(item => item.id === view.sourceWorkflowId)
      const referenceAvailable = backend === 'comfyui' ? (selectedWorkflow?.referenceCapacity ?? Number(view.referenceSupported === true)) > 0
        : selectedReferenceChannel ? selectedReferenceChannel.referenceSupported === true : IMAGE_API_PROTOCOLS.includes(backend) && supportsImageReferences(backend)
      const referenceUnavailable = view.generationMode === 'reference' && !referenceAvailable
      const controlsDisabled = Boolean(view.loading || view.inputsLoading || view.busy || view.submitted || view.uncertain)

      async function improve() {
        update({ busy: 'improve', note: (globalThis.__dshTavernT?.("imageMedia.8af8d283") ?? "正在改写提示词…") })
        try {
          const r = await jsonFetch(BASE + '/improve-prompt', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jobId: view.jobId, prompt: view.prompt, instruction: view.instruction }),
          })
          if (!r?.ok || !r.prompt) { say((globalThis.__dshTavernT?.("imageMedia.898999dd") ?? "没改成：") + (r?.error || (globalThis.__dshTavernT?.("imageMedia.1d7352b5") ?? "模型没返回"))); return }
          update({ prompt: r.prompt, note: (globalThis.__dshTavernT?.("imageMedia.345301d1") ?? "已改写提示词"), busy: '' })
        } catch (error) {
          say((globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPlugins.4d563366", { p0: error?.message ?? error }) : ('失败：' + (error?.message ?? error))))
        } finally {
          update({ busy: '' })
        }
      }

      async function redraw(sameSeed = false) {
        if (controlsDisabled || view.inputsError || !view.prompt.trim()) return
        if (referenceUnavailable) { say((globalThis.__dshTavernT?.("imageMedia.48074b39") ?? "当前渠道不支持参考图输入；请明确选择支持参考图的渠道或改为文生图，不会自动降级。")); return }
        const lock = String(view.mediaContext && view.mediaContext.mediaId || '')
        if (view.mediaContext && (mediaPostLocks.has(lock) || mediaUncertainActions.has(lock) || !validMediaContext(view.mediaContext))) return
        if (view.mediaContext) mediaPostLocks.add(lock)
        update({ busy: 'redraw', note: (globalThis.__dshTavernT?.("imageMedia.e3737a83") ?? "正在提交重画…") })
        try {
          if (view.mediaContext) {
            if (!validMediaContext(view.mediaContext)) { say((globalThis.__dshTavernT?.("imageMedia.da199b1b") ?? "当前图片上下文不完整，无法提交单图重画")); return }
            const body = { operation: 'redraw', ...view.mediaContext, jobId: view.mediaContext.jobId, prompt: view.prompt, negative: view.negative,
              generationMode: view.generationMode === 'reference' ? 'reference' : 'text', refreshReferences: view.generationMode === 'reference' && view.refreshReferences === true, sameSeed: sameSeed === true }
            if (view.channelId) body.channelId = view.channelId
            const result = await jsonFetch(BASE + '/media-action', {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
            })
            if (!result?.ok || !result.jobId) { say((globalThis.__dshTavernT?.("imageMedia.8c5ffeee") ?? "重画状态待确认：") + (result?.error || (globalThis.__dshTavernT?.("imageMedia.d611772f") ?? "请检查生图平台，暂不自动重试"))); return }
            mediaUncertainActions.delete(lock)
            update({ busy: '', submitted: true, note: (globalThis.__dshTavernT?.("imageMedia.64f598ee") ?? "已提交重画，完成后会更新这张插图。") })
            return
          }
          const r = await jsonFetch(BASE + '/redraw', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jobId: view.jobId, prompt: view.prompt, negative: view.negative,
              channelId: view.channelId || undefined, generationMode: view.generationMode === 'reference' ? 'reference' : 'text', refreshReferences: view.generationMode === 'reference' && view.refreshReferences === true, sameSeed: sameSeed === true }),
          })
          if (!r?.ok || !r.jobId) { say((globalThis.__dshTavernT?.("imageMedia.e7a1a102") ?? "重画失败：") + (r?.error || (globalThis.__dshTavernT?.("imageMedia.207822dd") ?? "没拿到新作业"))); return }
          redrawnJobs.set(view.jobId, r.jobId)
          persistRedraw()
          try { window.dispatchEvent(new CustomEvent('dsh-tavern-image:planned', { detail: { messageId: String(lastSessionId || '') } })) } catch {}
          close()
          if (typeof openImageOverlay === 'function') (() => {
                  const chain = versionsOf(r.jobId)
                  openImageOverlay({ open: true, jobIds: chain, versions: chain, versionAt: chain.length - 1, note: (globalThis.__dshTavernT?.("imageMedia.318b41b1") ?? "重画完成（下方可对比历史版本）"), working: false, index: chain.length - 1 })
                })()
        } catch (error) {
          const uncertain = Boolean(view.mediaContext) && error?.submissionNotStarted !== true
          if (uncertain) mediaUncertainActions.add(lock)
          update({ uncertain })
          say(uncertain ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.f6b3facd", { p0: view.mediaContext.jobId, p1: error?.message ?? error }) : ('状态待确认（来源任务 ' + view.mediaContext.jobId + '）；请求可能已提交，请检查生图平台，暂不自动重试。原因：' + (error?.message ?? error))) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPlugins.4d563366", { p0: error?.message ?? error }) : ('失败：' + (error?.message ?? error))))
        } finally {
          if (view.mediaContext) mediaPostLocks.delete(lock)
          update({ busy: '' })
        }
      }

      const btn = (label, onClick, primary = false, type = 'button') => h('button', {
        type, onClick, 'data-primary': primary || undefined,
        disabled: controlsDisabled || Boolean(primary && (!view.prompt.trim() || referenceUnavailable || view.inputsError))
          || Boolean(view.mediaContext && mediaUncertainActions.has(String(view.mediaContext.mediaId || ''))),
      }, label)
      const tab = (mode, name, ref) => h('button', {
        type: 'button', role: 'tab', ref, id: panelId + '-' + mode,
        'aria-selected': view.mode === mode, 'aria-controls': panelId + '-' + mode + '-panel',
        tabIndex: view.mode === mode ? 0 : -1, onClick: () => switchMode(mode),
      }, name)
      const tabs = canEditImage ? h('div', { className: 'dti-remake-tabs', role: 'tablist', 'aria-label': (globalThis.__dshTavernT?.("imageMedia.c384d730") ?? "图片处理方式"),
        onKeyDown(event) {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const toEdit = event.key === 'End' || (event.key !== 'Home' && view.mode === 'redraw')
          switchMode(toEdit ? 'edit' : 'redraw')
          const nextTab = toEdit ? editTab : redrawTab
          nextTab.current?.focus()
        },
      }, tab('redraw', (globalThis.__dshTavernT?.("common.628ea455") ?? "重画"), redrawTab), tab('edit', (globalThis.__dshTavernT?.("imageMedia.ea9c737c") ?? "改图"), editTab)) : h('strong', null, (globalThis.__dshTavernT?.("pluginExtensions.bec41155") ?? "改提示词"))
      const promptInput = h('textarea', {
        ref: promptField, className: 'dti-remake-prompt', value: view.prompt, 'aria-label': (globalThis.__dshTavernT?.("imageMedia.46a9199d") ?? "本次重画草稿"), rows: 5,
        spellCheck: false,
        placeholder: view.loading ? (globalThis.__dshTavernT?.("common.e15da665") ?? "正在读取提示词…") : (globalThis.__dshTavernT?.("common.2f0bb123") ?? "提示词"), readOnly: view.loading || Boolean(view.busy || view.submitted),
        onChange: event => update({ prompt: event.target.value }),
        onKeyDown(event) {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || (!event.ctrlKey && !event.metaKey)) return
          event.preventDefault()
          void redraw()
        },
      })
      const redrawPanel = h('div', {
        key: view.openRequestId, id: panelId + '-redraw-panel', hidden: view.mode !== 'redraw',
        ...(!compact && canEditImage && { role: 'tabpanel', 'aria-labelledby': panelId + '-redraw' }),
      },
        compact ? h('form', { className: 'dti-remake-quick dti-remake-field', onSubmit: event => { event.preventDefault(); void redraw() } },
          promptInput,
          h('button', { type: 'button', className: 'dti-remake-dismiss', 'aria-label': (globalThis.__dshTavernT?.("imageMedia.79bfc4d8") ?? "收起图片编辑"), onClick: close }, (globalThis.__dshTavernT?.("common.5d581564") ?? "收起")),
          btn(view.busy === 'redraw' ? (globalThis.__dshTavernT?.("imageMedia.17e519c5") ?? "提交中…") : (globalThis.__dshTavernT?.("common.628ea455") ?? "重画"), undefined, true, 'submit'),
          h('button', { type: 'button', className: 'dti-remake-more', 'aria-label': (globalThis.__dshTavernT?.("common.dfd99945") ?? "更多选项"), title: (globalThis.__dshTavernT?.("common.dfd99945") ?? "更多选项"),
            onClick: () => update({ expanded: true }) }, '⋯')) : h(React.Fragment, null,
        h('label', { className: 'dti-remake-field' }, (globalThis.__dshTavernT?.("common.2f0bb123") ?? "提示词"), promptInput),
        h('div', { className: 'dti-remake-footer' },
          h('div', { className: 'dti-remake-options' },
            h('details', null, h('summary', null, (globalThis.__dshTavernT?.("imageMedia.0bb5b763") ?? "让 AI 改写")),
              h('div', { className: 'dti-remake-sub' },
                h('label', { className: 'dti-remake-field' }, (globalThis.__dshTavernT?.("imageMedia.ab4a60fc") ?? "改写要求"), h('input', { value: view.instruction, placeholder: (globalThis.__dshTavernT?.("imageMedia.3ec25927") ?? "例如：把镜头拉近"),
                  onChange: event => update({ instruction: event.target.value }), disabled: controlsDisabled })),
                btn((globalThis.__dshTavernT?.("imageMedia.b657013c") ?? "让后台改"), improve))),
            h('details', null, h('summary', null, (globalThis.__dshTavernT?.("imageMedia.4d660829") ?? "重画设置")),
              h('div', { className: 'dti-remake-sub' },
                h('label', { className: 'dti-remake-field' }, (globalThis.__dshTavernT?.("imageMedia.f56abfb9") ?? "反向提示词"), h('textarea', {
                  value: view.negative, 'aria-label': (globalThis.__dshTavernT?.("imageMedia.1fc79b0d") ?? "本次重画反向提示词"), rows: 2, disabled: controlsDisabled,
                  onChange: event => update({ negative: event.target.value }),
                })),
                h('label', { className: 'dti-remake-field' }, (globalThis.__dshTavernT?.("common.c152be9f") ?? "渠道"), h('select', {
                  'aria-label': (globalThis.__dshTavernT?.("imageMedia.5dfcba87") ?? "本次生图渠道"), value: view.channelId || '', disabled: controlsDisabled,
                  onChange: event => update({ channelId: event.target.value }),
                }, h('option', { value: '' }, (globalThis.__dshTavernT?.("imageMedia.9057b9f6") ?? "沿用原渠道")),
                  (view.channels || []).map(channel => h('option', { key: channel.id, value: channel.id }, channel.name)),
                  view.comfyAvailable ? h('option', { value: 'comfyui' }, (globalThis.__dshTavernT?.("imageMedia.1170e2f1") ?? "当前 ComfyUI 工作流")) : null)),
                h('label', { className: 'dti-remake-field' }, (globalThis.__dshTavernT?.("imageMedia.6d925b09") ?? "生图模式"), h('select', {
                  'aria-label': (globalThis.__dshTavernT?.("imageMedia.5bfe5667") ?? "本次生图模式"), value: view.generationMode || 'text', disabled: controlsDisabled || Boolean(view.inputsError),
                  onChange: event => update({ generationMode: event.target.value, refreshReferences: false }),
                }, h('option', { value: 'text' }, (globalThis.__dshTavernT?.("common.0b835958") ?? "文生图")),
                  h('option', { value: 'reference', disabled: !referenceAvailable }, (globalThis.__dshTavernT?.("common.444eba92") ?? "参考图生图")))),
                view.generationMode === 'reference' ? h('label', { className: 'dti-remake-check' },
                  h('input', { type: 'checkbox', 'aria-label': (globalThis.__dshTavernT?.("imageMedia.10c314b6") ?? "使用最新人物库参考图快照"),
                    checked: view.refreshReferences === true, disabled: controlsDisabled || Boolean(view.inputsError),
                    onChange: event => update({ refreshReferences: event.target.checked }) }), (globalThis.__dshTavernT?.("imageMedia.bfccf5a5") ?? "使用最新人物库参考图")) : null,
                view.canCompareOriginal && !view.loading && !view.channelId && view.generationMode === 'text' ? btn((globalThis.__dshTavernT?.("imageMedia.f8254794") ?? "按原参数对照"), () => redraw(true)) : null))),
          btn(view.busy === 'redraw' ? (globalThis.__dshTavernT?.("imageMedia.17e519c5") ?? "提交中…") : (globalThis.__dshTavernT?.("pluginExtensions.e0424f48") ?? "用这段重画"), () => redraw(false), true))),
        referenceUnavailable ? h('p', { className: 'dti-remake-error', role: 'alert' }, (globalThis.__dshTavernT?.("imageMedia.878f78d2") ?? "当前渠道不支持参考图输入。请在重画设置里换渠道或选择文生图。")) : null,
        view.note ? h('p', { className: 'dti-remake-status', role: 'status' }, view.note) : null,
        view.inputsError ? h('p', { role: 'alert', className: 'dti-remake-error' }, view.inputsError, ' ',
          h('button', { type: 'button', disabled: view.inputsLoading, onClick: () => update({ inputsReload: view.inputsReload + 1 }) }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试"))) : null)
      const source = { url: view.imageUrl || BASE + '/jobs?id=' + encodeURIComponent(view.jobId) + '&image=1', name: view.title || (globalThis.__dshTavernT?.("imageMedia.3a566c31") ?? "当前插图") }
      const body = h(React.Fragment, null,
        h('style', null, REMAKE_CSS),
        compact ? null : h('header', { className: 'dti-remake-header' }, tabs,
          h('button', { type: 'button', className: 'dti-remake-close', 'aria-label': view.inlineTarget ? (globalThis.__dshTavernT?.("imageMedia.79bfc4d8") ?? "收起图片编辑") : (globalThis.__dshTavernT?.("imageMedia.a0504aca") ?? "关闭图片编辑"),
            onClick: close }, '×')),
        redrawPanel,
        canEditImage ? h('div', { id: panelId + '-edit-panel', role: 'tabpanel', 'aria-labelledby': panelId + '-edit', hidden: view.mode !== 'edit' },
          view.editOpened && view.editorConfig ? h(ImageEditWorkbench, { key: view.openRequestId,
            workflows: view.workflows, config: view.editorConfig, source, compact: true,
            draftKey: JSON.stringify([view.mediaContext?.gameId, view.mediaContext?.mediaId, view.mediaContext?.textVersion, view.jobId, source.url]) }) :
            view.editOpened ? h('p', { role: 'status', className: 'dti-remake-status' }, view.channelLoadFailed ? (globalThis.__dshTavernT?.("imageMedia.a8f3e9a6") ?? "读取改图渠道失败，请收起后重试。") : (globalThis.__dshTavernT?.("imageMedia.42c377bb") ?? "正在读取改图渠道…")) : null) : null)
      if (view.inlineTarget) {
        return require('react-dom').createPortal(h('section', { className: 'dti-remake', 'aria-label': (globalThis.__dshTavernT?.("common.a038dfa6") ?? "图片编辑"), 'data-compact': compact || undefined,
          onKeyDown: event => {
            if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); close() }
          },
        }, body), view.inlineTarget)
      }
      return h('dialog', { ref: dialog, className: 'dti-remake', 'aria-label': (globalThis.__dshTavernT?.("common.a038dfa6") ?? "图片编辑"),
        onCancel: event => { event.preventDefault(); close() } }, body)
    }

    /**
     * 在 DSH 内部的全屏浮层里看某张图（不开浏览器标签）。
     */
    async function viewImage(jobId) {
      try {
        if (!jobId) return
        if (typeof openImageOverlay !== 'function') return
        const id = String(jobId)
        // 这张图自己的重画版本链（独立于整场翻页）
        const chain = versionsOf(id)

        // 主翻页列表：整场对话里出过图的作业（旧 → 新）。拿不到就退回版本链。
        let list = []
        try {
          const r = await jsonFetch(BASE + '/history?source=play')
          const history = (r && Array.isArray(r.jobs)) ? r.jobs : []
          list = history
            .filter(job => job && job.id && (job.hasImage || job.byteLength))
            .map(job => String(job.id))
            .reverse()
        } catch { /* 拿不到历史就退回版本链 */ }
        if (!list.includes(id)) list = chain

        const at = Math.max(0, list.indexOf(id))
        const versionAt = Math.max(0, chain.indexOf(id))
        openImageOverlay({
          open: true,
          jobIds: list,
          index: at,
          versions: chain,
          versionAt: versionAt,
          working: false,
          note: (globalThis.__dshTavernT?.("imageMedia.d54fd985") ?? "历史图片"),
        })
      } catch { /* 看图失败不影响正文 */ }
    }

    function animateMediaFrom(element, box, reverse = false) {
      if (!element?.animate || !box?.width || !box.height || document.documentElement?.getAttribute('data-dsh-motion') === 'reduced') return null
      const target = element.getBoundingClientRect()
      if (!target.width || !target.height) return null
      const thumb = { transformOrigin: 'top left', transform: 'translate(' + (box.x - target.x) + 'px,' + (box.y - target.y) + 'px) scale(' +
        (box.width / target.width) + ',' + (box.height / target.height) + ')', opacity: .72 }
      const full = { transformOrigin: 'top left', transform: 'none', opacity: 1 }
      return element.animate(reverse ? [full, thumb] : [thumb, full], {
        duration: reverse ? 220 : 320, easing: 'cubic-bezier(.22,.78,.22,1)', fill: reverse ? 'forwards' : 'none',
      })
    }

    const IMAGE_VIEWER_CSS = `
.dti-image-viewer { position: fixed; transition: opacity .2s ease, overlay .2s ease, display .2s ease; transition-behavior: allow-discrete; opacity: 0; inset: 0 !important; box-sizing: border-box; width: 100dvw; height: 100dvh; max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0; border: 0; border-radius: 0; transform: none !important; translate: none !important; overflow: hidden; background: #171a19; color: #f1f2f4; color-scheme: dark; overscroll-behavior: contain; }
html:has(.dti-image-viewer[open]) { overflow: hidden; }
.dti-image-viewer[open] { opacity: 1; }
.dti-image-viewer[data-returning] .dti-viewer-picture { z-index: 2; }
@starting-style { .dti-image-viewer[open] { opacity: 0; } }
:root[data-dsh-motion="reduced"] .dti-image-viewer { transition-duration: .1s; }
.dti-viewer-layout { box-sizing: border-box; width: 100%; height: 100%; display: grid; grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr); gap: 8px; padding: max(14px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left)); }
.dti-viewer-header, .dti-viewer-toolbar, .dti-viewer-group { display: flex; align-items: center; }
.dti-viewer-header { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; padding-inline-start: 8px; }
.dti-viewer-heading { min-width: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; }
.dti-viewer-heading h2 { margin: 0; font-size: 14px; font-weight: 600; }
.dti-viewer-heading output, .dti-viewer-toolbar output { color: #b9bdc5; font-size: 12px; font-variant-numeric: tabular-nums; }
.dti-viewer-content { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); align-items: stretch; min-height: 0; min-width: 0; }
.dti-viewer-stage { position: relative; display: grid; place-items: center; grid-template: minmax(0, 1fr) / minmax(0, 1fr); overflow: hidden; min-width: 0; min-height: 0; overscroll-behavior: contain; }
.dti-viewer-picture { grid-area: 1 / 1; display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 5px; user-select: none; touch-action: none; }
.dti-viewer-picture[data-zoomed] { cursor: grab; }
.dti-viewer-picture[data-dragging] { cursor: grabbing; }
.dti-viewer-button { display: inline-grid; place-items: center; box-sizing: border-box; flex: none; min-width: 40px; height: 40px; border: .5px solid #43464d; border-radius: 9px; padding: 0 8px; background: #24262b; color: inherit; font: inherit; font-size: 12px; font-variant-numeric: tabular-nums; cursor: pointer; }
.dti-viewer-button:not(:disabled):hover { background: #34373d; border-color: #777b84; }
.dti-viewer-button:focus-visible { outline: 2px solid #f1f2f4; outline-offset: 2px; }
.dti-viewer-button:disabled { opacity: .48; cursor: default; }
.dti-viewer-button svg { display: block; width: 19px; height: 19px; }
.dti-viewer-button.dti-viewer-close { display: inline-flex; justify-content: center; gap: 10px; padding-inline: 14px; min-height: 44px; border-radius: 24px; background: #303833; color: #f3f5f3; }
.dti-viewer-button.dti-viewer-neighbor { --dti-neighbor-width: 44px; --dti-neighbor-gap: 8px; position: absolute; isolation: isolate; z-index: 2; top: 50%; translate: 0 -50%; width: var(--dti-neighbor-width); min-width: var(--dti-neighbor-width); height: clamp(48px, 15%, 110px); overflow: hidden; padding: 0; border: 0; border-radius: 8px; background: transparent; }
.dti-viewer-neighbor[data-direction=previous] { right: calc(50% + var(--dti-picture-half) + var(--dti-neighbor-gap)); }
.dti-viewer-neighbor[data-direction=next] { left: calc(50% + var(--dti-picture-half) + var(--dti-neighbor-gap)); }
.dti-viewer-neighbor img { position: absolute; z-index: -1; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: .32; }
.dti-viewer-neighbor[data-direction=previous] img { object-position: right center; }
.dti-viewer-neighbor[data-direction=next] img { object-position: left center; }
.dti-viewer-neighbor:is(:hover, :focus-visible) img { opacity: .58; }
.dti-viewer-neighbor span { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: rgb(19 26 22 / .88); }
.dti-viewer-neighbor svg { width: 16px; height: 16px; }
.dti-viewer-layout:is(:not([data-neighbors=side]), [data-zoomed]) .dti-viewer-neighbor { display: none; }
.dti-viewer-layout:not([data-neighbors=bottom], [data-zoomed]) .dti-viewer-pagination { display: none; }
:root:not([data-dsh-motion="reduced"]) .dti-viewer-neighbor img { transition: opacity .18s ease; }
.dti-viewer-toolbar { justify-content: center; gap: 6px 11px; flex-wrap: wrap; }
.dti-viewer-group { gap: 4px; }
.dti-viewer-group + .dti-viewer-group { border-inline-start: .5px solid #43464d; padding-inline-start: 11px; }
.dti-viewer-group output { padding-inline: 4px; }
.dti-viewer-notice { position: absolute; inset: 8px 8px auto; justify-self: center; max-width: min(85%, 28rem); margin: 0; padding: 5px 9px; border: .5px solid #7b6a44; border-radius: 7px; background: #312b20; color: #f1e5ce; font-size: 12px; overflow-wrap: anywhere; }
.dti-viewer-message { grid-area: 1 / 1; margin: 0; color: #b9bdc5; font-size: 13px; }
@media (pointer: coarse) {
  .dti-viewer-button { min-width: 44px; height: 44px; }
}
`

    function ImageOverlay() {
      const [view, setView] = React.useState({ open: false, jobIds: [], note: '', working: false, index: 0, source: null, launchBox: null, key: null })
      const [transform, setTransform] = React.useState({ zoom: 1, x: 0, y: 0 })
      const [dragging, setDragging] = React.useState(false)
      const [imageWarning, setImageWarning] = React.useState('')
      const [imageLoad, setImageLoad] = React.useState(null)
      const dialogRef = React.useRef(null)
      const stageRef = React.useRef(null)
      const imageRef = React.useRef(null)
      const pointers = React.useRef(new Map())
      const swipe = React.useRef(null)
      const entrance = React.useRef(null)
      const closing = React.useRef(false)
      const { zoom, x, y } = transform

      openImageOverlay = next => setView(current => ({
        ...current,
        ...(next?.open ? { index: 0, versionAt: 0, versions: [], images: null, jobIds: [], source: null, key: null, launchBox: null, gallery: false, ...next } : next),
      }))
      const total = (view.images ?? view.jobIds).length
      const at = total ? Math.max(0, Math.min(total - 1, Number(view.index) || 0)) : 0
      const versions = Array.isArray(view.versions) ? view.versions : []
      const vTotal = versions.length
      const vAt = vTotal ? Math.max(0, Math.min(vTotal - 1, Number(view.versionAt) || 0)) : 0
      const shownImage = view.images?.[at]
      const shownId = vTotal ? versions[vAt] : (shownImage?.jobId || view.jobIds[at])
      const jobImage = id => id ? BASE + '/jobs?id=' + encodeURIComponent(id) + '&image=1' : ''
      const sourceUrl = (!vTotal && shownImage?.url) || jobImage(shownId)
      const fallbackUrl = !vTotal && shownImage?.fallbackUrl
      const load = imageLoad?.sourceUrl === sourceUrl ? imageLoad : null
      const src = load?.fallback ? fallbackUrl : sourceUrl || fallbackUrl
      const loadFailed = load?.status === 'failed'
      const imageReady = load?.status === 'ready'
      const title = shownImage?.alt || view.note || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图")
      const heading = view.gallery ? (globalThis.__dshTavernT?.("imageMedia.d54fd985") ?? "历史图片") : view.note || (globalThis.__dshTavernT?.("common.feabb054") ?? "图片预览")

      function animateEntrance(element) {
        if (view.key !== shownImage?.key || !view.launchBox || entrance.current?.element === element || !element.complete || !element.naturalWidth) return
        entrance.current = { element, motion: animateMediaFrom(element, view.launchBox) }
      }

      function close(animate = true) {
        const dialog = dialogRef.current
        if (!dialog?.open || closing.current) return
        const source = view.source
        const box = source?.isConnected ? source.getBoundingClientRect() : null
        const visible = box && box.bottom > 0 && box.top < window.innerHeight && box.right > 0 && box.left < window.innerWidth
        const entering = entrance.current?.element === imageRef.current && entrance.current.motion?.playState === 'running'
        const motion = animate && !entering && zoom === 1 && visible && view.key === shownImage?.key
          ? animateMediaFrom(imageRef.current, box, true) : null
        if (!motion) { dialog.close(); return }
        closing.current = true
        dialog.dataset.returning = ''
        void motion.finished.catch(() => {}).then(() => {
          closing.current = false
          if (dialog.open) dialog.close()
          motion.cancel()
        })
      }

      const closeFromKeyboard = React.useRef(null)
      closeFromKeyboard.current = event => {
        if (event.key !== 'Escape' || !dialogRef.current?.open ||
          [...document.querySelectorAll('dialog:modal')].at(-1) !== dialogRef.current) return
        event.preventDefault()
        event.stopPropagation()
        close(false)
      }
      React.useEffect(() => {
        if (!view.open) return
        const escape = event => closeFromKeyboard.current(event)
        window.addEventListener('keydown', escape, true)
        return () => window.removeEventListener('keydown', escape, true)
      }, [view.open])

      function illustrationAction(id) {
        const element = shownImage?.element
        if (!element?.isConnected || element.querySelector('img')?.getAttribute('src') !== shownImage.url) return null
        if (id === 'prompt') return element.querySelector('.dsh-tavern-image-actions button[title^="自己改这张图"]:not(:disabled)')
        return element.querySelector('button[data-dsh-illustration-action="' + id + '"]:not(:disabled)')
      }

      function runIllustrationAction(id) {
        const button = illustrationAction(id)
        if (!button) return
        close(false)
        requestAnimationFrame(() => {
          if (!button.isConnected) return
          if (id === 'redraw') button.scrollIntoView({ block: 'nearest' })
          button.click()
        })
      }

      function go(delta) {
        if (total > 1) openImageOverlay({ index: (at + delta + total) % total, versions: [], versionAt: 0 })
      }

      function goVersion(delta) {
        if (vTotal > 1) openImageOverlay({ versionAt: (vAt + delta + vTotal) % vTotal })
      }

      function withinStage(nextZoom, offsetX, offsetY) {
        const stage = stageRef.current
        const img = imageRef.current
        if (!stage || !img || nextZoom <= 1) return { zoom: nextZoom, x: 0, y: 0 }
        const limitX = Math.max(0, (img.offsetWidth * nextZoom - stage.clientWidth) / 2)
        const limitY = Math.max(0, (img.offsetHeight * nextZoom - stage.clientHeight) / 2)
        return { zoom: nextZoom, x: Math.max(-limitX, Math.min(limitX, offsetX)), y: Math.max(-limitY, Math.min(limitY, offsetY)) }
      }

      function changeZoom(factor, point, movement = { x: 0, y: 0 }) {
        const bounds = stageRef.current?.getBoundingClientRect()
        const anchorX = point && bounds ? point.x - (bounds.left + bounds.width / 2) : 0
        const anchorY = point && bounds ? point.y - (bounds.top + bounds.height / 2) : 0
        setTransform(current => {
          const nextZoom = Math.max(1, Math.min(8, current.zoom * factor))
          const scale = nextZoom / current.zoom
          return withinStage(nextZoom, anchorX + (current.x - anchorX) * scale + movement.x,
            anchorY + (current.y - anchorY) * scale + movement.y)
        })
      }

      const reset = () => setTransform({ zoom: 1, x: 0, y: 0 })
      const wheel = React.useRef(null)
      wheel.current = event => {
        if (!imageReady || !event.deltaY || event.ctrlKey || event.metaKey) return
        if (event.cancelable) event.preventDefault()
        changeZoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, { x: event.clientX, y: event.clientY })
      }

      function down(event) {
        if (event.button !== 0) return
        const point = { x: event.clientX, y: event.clientY }
        pointers.current.set(event.pointerId, point)
        swipe.current = event.pointerType === 'touch' && pointers.current.size === 1 && zoom === 1 ? point : null
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(zoom > 1 || pointers.current.size === 2)
      }

      function move(event) {
        const previous = pointers.current.get(event.pointerId)
        if (!previous) return
        const next = { x: event.clientX, y: event.clientY }
        pointers.current.set(event.pointerId, next)
        if (pointers.current.size === 2) {
          const other = Array.from(pointers.current.entries()).find(([id]) => id !== event.pointerId)[1]
          const before = Math.hypot(previous.x - other.x, previous.y - other.y)
          const after = Math.hypot(next.x - other.x, next.y - other.y)
          if (before > 0 && after > 0) changeZoom(after / before, {
            x: (previous.x + other.x) / 2, y: (previous.y + other.y) / 2,
          }, { x: (next.x - previous.x) / 2, y: (next.y - previous.y) / 2 })
        } else if (pointers.current.size === 1) {
          changeZoom(1, null, { x: next.x - previous.x, y: next.y - previous.y })
        }
      }

      function end(event) {
        if (!pointers.current.delete(event.pointerId)) return
        const start = swipe.current
        swipe.current = null
        if (start && event.type === 'pointerup') {
          const dx = event.clientX - start.x
          const dy = event.clientY - start.y
          if (Math.abs(dx) > Math.max(45, Math.abs(dy) * 1.5)) {
            if (vTotal > 1) goVersion(dx < 0 ? 1 : -1)
            else go(dx < 0 ? 1 : -1)
          }
        }
        if (!pointers.current.size) setDragging(false)
      }

      React.useEffect(() => {
        let alive = true
        setImageWarning('')
        if (view.open && shownId) jsonFetch(BASE + '/jobs?id=' + encodeURIComponent(shownId)).then(result => {
          if (alive) setImageWarning(String(result?.job?.imageOutputWarning || ''))
        }).catch(() => {})
        return () => { alive = false }
      }, [view.open, shownId])

      React.useLayoutEffect(() => {
        const dialog = dialogRef.current
        const stage = stageRef.current
        if (!dialog || !stage) return
        if (!dialog.open) dialog.showModal()
        const scroll = event => wheel.current(event)
        const resize = new ResizeObserver(() => setTransform(current =>
          current.zoom === 1 ? current : withinStage(current.zoom, current.x, current.y)))
        stage.addEventListener('wheel', scroll, { passive: false })
        resize.observe(stage)
        return () => {
          stage.removeEventListener('wheel', scroll)
          resize.disconnect()
          if (dialog.open) dialog.close()
        }
      }, [view.open])

      React.useLayoutEffect(() => {
        if (view.open && imageRef.current) animateEntrance(imageRef.current)
      }, [view.open, src])

      React.useLayoutEffect(() => {
        const stage = stageRef.current
        const photo = imageRef.current
        if (!view.open || total < 2 || !stage) return
        const content = stage.parentElement
        const layout = content.parentElement
        const alignNeighbors = () => {
          // 图片还没有尺寸时沿用上一张的摆法（首张载入前两处都不显示），切换按钮不在底栏和两侧之间来回跳。
          if (photo && !photo.offsetWidth) return
          const width = photo?.offsetWidth || stage.clientWidth
          content.style.setProperty('--dti-picture-half', width / 2 + 'px')
          layout.setAttribute('data-neighbors', stage.clientWidth - width < 104 ? 'bottom' : 'side')
        }
        alignNeighbors()
        const observer = new ResizeObserver(alignNeighbors)
        observer.observe(stage)
        if (photo) observer.observe(photo)
        return () => observer.disconnect()
      }, [view.open, total, src, loadFailed])

      React.useLayoutEffect(() => {
        reset()
        pointers.current.clear()
        swipe.current = null
        setDragging(false)
      }, [view.open, src])

      if (!view.open) return null

      const button = (label, icon, click, props = {}) => h('button', {
        type: 'button', className: 'dti-viewer-button', title: label, 'aria-label': label, onClick: click, ...props,
      }, icon)
      function neighbor(delta, side = true) {
        const label = delta < 0 ? (globalThis.__dshTavernT?.("common.b9f734ae") ?? "上一张") : (globalThis.__dshTavernT?.("common.9a3dc99d") ?? "下一张")
        const icon = delta < 0 ? galleryIcon('previous', 'm15 5-7 7 7 7') : galleryIcon('next', 'm9 5 7 7-7 7')
        if (!side) return button(label, icon, () => go(delta))
        const index = (at + delta + total) % total
        const item = view.images?.[index]
        const url = item?.url || jobImage(item?.jobId || view.jobIds[index])
        return button(label, h(React.Fragment, null,
          url ? h('img', { key: url, src: url, alt: '', decoding: 'async', fetchPriority: 'low',
            onError: event => { event.currentTarget.hidden = true } }) : null,
          h('span', null, icon)),
          () => go(delta), { className: 'dti-viewer-button dti-viewer-neighbor', 'data-direction': delta < 0 ? 'previous' : 'next' })
      }
      const canZoom = imageReady
      const redraw = Boolean(illustrationAction('redraw'))
      const imageEdit = Boolean(illustrationAction('image-edit'))
      const editPrompt = Boolean(illustrationAction('prompt'))

      return h('dialog', {
        ref: dialogRef, className: 'dti-image-viewer', 'aria-label': view.note || (globalThis.__dshTavernT?.("common.feabb054") ?? "图片预览"),
        onClose: () => {
          setImageLoad(null)
          openImageOverlay({ open: false, images: null, jobIds: [], versions: [], versionAt: 0, note: '', working: false, index: 0, source: null, launchBox: null, key: null })
        },
        onCancel: event => { event.preventDefault(); close() },
        onKeyDown: event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            const delta = event.key === 'ArrowLeft' ? -1 : 1
            if (vTotal > 1 && (event.shiftKey || total < 2)) goVersion(delta)
            else go(delta)
          } else if (canZoom && ['+', '=', '-', '0'].includes(event.key) && !event.ctrlKey && !event.metaKey) {
            event.preventDefault()
            if (event.key === '0') reset()
            else changeZoom(event.key === '-' ? .8 : 1.25)
          }
        },
      },
        h('style', null, IMAGE_VIEWER_CSS),
        h('div', { className: 'dti-viewer-layout', 'data-zoomed': zoom > 1 || undefined },
          h('header', { className: 'dti-viewer-header' },
            h('div', { className: 'dti-viewer-heading' },
              h('h2', null, view.working ? (globalThis.__dshTavernT?.("assetPackSetupUi.3885305c") ?? "正在生成…") : heading),
              total > 0 ? h('output', { 'aria-label': (globalThis.__dshTavernT?.("imageMedia.f6f46b0c") ?? "当前图片") }, (at + 1) + ' / ' + total) : null),
            button((globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), h(React.Fragment, null, h('span', null, (globalThis.__dshTavernT?.("imageMedia.423083c9") ?? "退出预览")), GALLERY_ICONS.exit), () => close(false),
              { autoFocus: true, className: 'dti-viewer-button dti-viewer-close' })),
          h('div', { className: 'dti-viewer-content',
            onClick: event => { if (event.target === event.currentTarget) close() } },
          total > 1 ? neighbor(-1) : null,
          h('div', { ref: stageRef, className: 'dti-viewer-stage',
            onClick: event => { if (event.target === event.currentTarget) close() } },
            src && !loadFailed ? h('img', { ref: imageRef, key: src, src, alt: title, className: 'dti-viewer-picture', draggable: false,
              'data-zoomed': zoom > 1 ? '' : undefined, 'data-dragging': dragging ? '' : undefined,
              onPointerDown: down, onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
              onDoubleClick: () => zoom > 1 ? reset() : changeZoom(2),
              onError: () => {
                const fallback = Boolean(fallbackUrl && fallbackUrl !== src)
                setImageLoad({ sourceUrl, fallback: fallback || load?.fallback, status: fallback ? 'loading' : 'failed' })
              },
              onLoad: event => {
                setImageLoad({ sourceUrl, fallback: load?.fallback, status: 'ready' })
                animateEntrance(event.currentTarget)
              },
              style: { transform: 'translate(' + x + 'px,' + y + 'px) scale(' + zoom + ')' },
            }) : null,
            !imageReady ? h('p', { role: 'status', className: 'dti-viewer-message' },
              view.working ? (globalThis.__dshTavernT?.("imageMedia.8f34f456") ?? "正在生成图片") : loadFailed || !src ? (globalThis.__dshTavernT?.("imageMedia.ba2a1532") ?? "图片无法显示") : (globalThis.__dshTavernT?.("imageMedia.388c87ad") ?? "正在加载图片…")) : null,
            imageWarning ? h('p', { role: 'status', className: 'dti-viewer-notice' }, imageWarning) : null),
          total > 1 ? neighbor(1) : null),
          h('footer', { className: 'dti-viewer-toolbar' },
            total > 1 ? h('div', { className: 'dti-viewer-group dti-viewer-pagination', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("common.34095b0b") ?? "切换图片") },
              neighbor(-1, false), neighbor(1, false)) : null,
            canZoom ? h('div', { className: 'dti-viewer-group', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageMedia.12e2ed4d") ?? "缩放") },
              button((globalThis.__dshTavernT?.("assetPackFigureUi.11f8516f") ?? "缩小"), galleryIcon('minus', 'M5 12h14'), () => changeZoom(.8), { disabled: zoom <= 1 }),
              button((globalThis.__dshTavernT?.("imageMedia.2e0f80ac") ?? "重置缩放"), Math.round(zoom * 100) + '%', reset),
              button((globalThis.__dshTavernT?.("assetPackFigureUi.d7f48a05") ?? "放大"), galleryIcon('plus', 'M5 12h14m-7-7v14'), () => changeZoom(1.25), { disabled: zoom >= 8 })) : null,
            vTotal > 1 ? h('div', { className: 'dti-viewer-group', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageMedia.a7cfd4ad") ?? "重画版本") },
              button((globalThis.__dshTavernT?.("imageMedia.8ba4a7f3") ?? "上一个版本"), galleryIcon('previous', 'm15 5-7 7 7 7'), () => goVersion(-1)),
              h('output', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.9a9d8036", { p0: vAt + 1, p1: vTotal }) : ('版本 ' + (vAt + 1) + '/' + vTotal))),
              button((globalThis.__dshTavernT?.("imageMedia.e82f8f38") ?? "下一个版本"), galleryIcon('next', 'm9 5 7 7-7 7'), () => goVersion(1))) : null,
            redraw || imageEdit || editPrompt ? h('div', { className: 'dti-viewer-group', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("common.d71a4f50") ?? "图片操作") },
              redraw ? button((globalThis.__dshTavernT?.("common.628ea455") ?? "重画"), GALLERY_ICONS.redraw, () => runIllustrationAction('redraw')) : null,
              editPrompt ? button((globalThis.__dshTavernT?.("common.db67c7a8") ?? "改提示词重画"), GALLERY_ICONS.prompt, () => runIllustrationAction('prompt')) : null,
              imageEdit ? button((globalThis.__dshTavernT?.("imageMedia.ea9c737c") ?? "改图"), GALLERY_ICONS.imageEdit, () => runIllustrationAction('image-edit')) : null) : null)))
    }

    // 生图按钮兼容没有 registerIllustrator 的宿主。
    function ImageActionButton(props) {
      const messageId = String(props?.messageId ?? '')
      const sessionId = String(props?.sessionId ?? '')
      const [state, setState] = React.useState('idle')
      const [note, setNote] = React.useState('')
      const [jobIds, setJobIds] = React.useState([])

      async function generate() {
        if (state === 'working') return
        setState('working')
        setNote('')
        try {
          const r = await jsonFetch(BASE + '/plan', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ messageId, turn: props?.turn, sessionId, manual: true }),
          })
          const list = r.plans || []
          if (!list.length) {
            setState('failed')
            setNote(r.error || (globalThis.__dshTavernT?.("imageMedia.ce77094a") ?? "规划没产出画面"))
            return
          }
          setState('done')
          setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageMedia.1d68659d", { p0: list.length }) : ('已生成 ' + list.length + ' 张')))
          setJobIds(list.map(item => item.jobId).filter(Boolean))
          try { window.dispatchEvent(new CustomEvent('dsh-tavern-image:planned', { detail: { messageId } })) } catch {}
        } catch (error) {
          setState('failed')
          setNote(error && error.message ? error.message : String(error))
        }
      }

      const label = state === 'working' ? (globalThis.__dshTavernT?.("imageMedia.a3757349") ?? "🎨 生成中…") : state === 'done' ? (globalThis.__dshTavernT?.("imageMedia.0d26ab9d") ?? "🎨 重新生图") : state === 'failed' ? (globalThis.__dshTavernT?.("imageMedia.a085a992") ?? "🎨 重试生图") : (globalThis.__dshTavernT?.("common.cae62aa6") ?? "🎨 生图")
      const images = state === 'done' && jobIds.length
        ? React.createElement('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px', width: '100%' } },
          jobIds.map(id => React.createElement('img', {
            key: id,
            src: BASE + '/jobs?id=' + encodeURIComponent(id) + '&image=1',
            title: (globalThis.__dshTavernT?.("imageMedia.b57cc719") ?? "点开看大图"),
            style: { width: '150px', borderRadius: '10px', cursor: 'pointer', display: 'block' },
            onClick: () => viewImage(id, ''),
          })))
        : null
      return React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
        React.createElement('button', {
          type: 'button',
          title: (globalThis.__dshTavernT?.("imageMedia.a7aad13b") ?? "按这条正文生成插图（插在正文对应句子后面）"),
          disabled: state === 'working',
          onClick: generate,
          style: {
            padding: '4px 14px', fontSize: '13px', borderRadius: '8px',
            border: '1px solid rgba(120,140,170,.6)',
            background: state === 'done' ? 'rgba(78,201,138,.16)' : 'rgba(106,168,255,.1)',
            color: state === 'failed' ? '#f2686b' : '#dbe3ee',
            cursor: state === 'working' ? 'default' : 'pointer',
            whiteSpace: 'nowrap',
          },
        }, label),
        note ? React.createElement('span', { style: { fontSize: '11px', color: state === 'failed' ? '#f2686b' : '#9aa3b2' } }, note) : null,
        images,
      )
    }

    // ================= 设置面板（设置 → 配图） =================
