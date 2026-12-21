    const IMAGE_EDIT_CSS = `
      .dti-image-edit {
        --edit-surface: var(--dsw-specific-input-major, Canvas);
        --edit-ink: var(--dsw-alias-label-primary, CanvasText);
        --edit-muted: var(--dsw-alias-label-secondary, GrayText);
        --edit-line: var(--dsw-alias-border-l2, ButtonBorder);
        --edit-subtle: color-mix(in srgb, var(--edit-ink) 4%, var(--edit-surface));
        --edit-accent: var(--dsw-alias-brand-primary, Highlight);
        box-sizing: border-box; inset: 0; width: min(92vw, 960px); max-width: none; max-height: min(88vh, 760px);
        margin: auto; padding: 0; border: 1px solid var(--edit-line); border-radius: 14px; overflow: auto;
        background: var(--edit-surface); color: var(--edit-ink); box-shadow: 0 20px 62px rgb(0 0 0 / .22);
        font: inherit; font-size: 13px;
      }
      .dti-image-edit::backdrop { background: rgb(15 23 42 / .43); backdrop-filter: blur(4px); }
      .dti-remake .dti-image-edit[data-embedded] { width: 100%; max-height: none; border: 0; border-radius: 0; background: transparent; box-shadow: none; overflow: visible; }
      .dti-remake .dti-image-edit[data-embedded] .dti-edit-layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
      .dti-remake .dti-image-edit[data-embedded] :is(.dti-edit-visual, .dti-edit-controls) { padding: 4px 5px; gap: 8px; }
      .dti-remake .dti-image-edit[data-embedded] .dti-edit-visual { background: transparent; border: 0; }
      .dti-remake .dti-image-edit[data-embedded] .dti-edit-stage { height: clamp(115px, 23vh, 220px); }
      @media (max-width: 640px) {
        .dti-remake .dti-image-edit[data-embedded] .dti-edit-layout { grid-template-columns: minmax(0, 1fr); }
      }
      .dti-image-edit .dti-edit-header {
        display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 55px;
        position: sticky; top: 0; z-index: 2; padding: 0 16px; border-bottom: 1px solid var(--edit-line);
        background: color-mix(in srgb, var(--edit-surface) 90%, transparent); backdrop-filter: blur(12px);
      }
      .dti-image-edit .dti-edit-header h2 { margin: 0; font-size: 16px; font-weight: 650; }
      .dti-image-edit .dti-edit-layout { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(260px, 1fr); }
      .dti-image-edit :is(.dti-edit-visual, .dti-edit-controls) { display: flex; flex-direction: column; min-width: 0; padding: 16px; gap: 13px; }
      .dti-image-edit .dti-edit-visual { background: var(--edit-subtle); border-inline-end: 1px solid var(--edit-line); }
      .dti-image-edit .dti-edit-frames { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .dti-image-edit .dti-edit-frames:has(> :only-child) { grid-template-columns: minmax(0, 1fr); }
      .dti-image-edit .dti-edit-frames[data-comparison] > :first-child { grid-column: 1 / -1; }
      .dti-image-edit .dti-edit-frames[data-comparison] > :first-child .dti-edit-stage { height: clamp(130px, 23vh, 220px); }
      .dti-image-edit .dti-edit-result-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
      .dti-image-edit .dti-edit-frame { min-width: 0; margin: 0; }
      .dti-image-edit .dti-edit-frame figcaption { margin-bottom: 6px; font-weight: 600; }
      .dti-image-edit .dti-edit-stage {
        position: relative; display: grid; place-items: center; min-height: 0; height: clamp(156px, 34vh, 350px);
        box-sizing: border-box; border: 1px solid var(--edit-line); border-radius: 8px; overflow: hidden; background: var(--edit-surface);
      }
      .dti-image-edit .dti-edit-stage img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
      .dti-image-edit .dti-edit-stage > span { color: var(--edit-muted); }
      .dti-image-edit .dti-edit-markup { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
      .dti-image-edit .dti-edit-markup[data-drawing] { pointer-events: auto; touch-action: none; cursor: crosshair; -webkit-user-select: none; user-select: none; }
      .dti-image-edit .dti-edit-markup:focus-visible { outline: 2px solid var(--edit-accent); outline-offset: -3px; }
      .dti-image-edit .dti-edit-mark-outline { fill: rgb(255 73 145 / .12); stroke: #17121b; stroke-width: 4; vector-effect: non-scaling-stroke; }
      .dti-image-edit .dti-edit-mark-line { fill: none; stroke: #ff7bb0; stroke-width: 2; vector-effect: non-scaling-stroke; }
      .dti-image-edit .dti-edit-mark-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
      .dti-image-edit .dti-edit-mark-tools .dti-edit-button[aria-pressed=true] {
        background: var(--edit-subtle); border-color: var(--edit-accent);
      }
      .dti-image-edit .dti-edit-strip { display: flex; flex-wrap: wrap; align-items: start; gap: 8px; }
      .dti-image-edit .dti-edit-history { max-height: 220px; overflow: auto; padding: 3px; }
      .dti-image-edit .dti-edit-reference { display: grid; gap: 4px; width: 84px; }
      .dti-image-edit .dti-edit-reference img { display: block; width: 100%; aspect-ratio: 1.25; object-fit: contain; border-radius: 6px; background: var(--edit-surface); }
      .dti-image-edit .dti-edit-reference:first-child img { box-shadow: 0 0 0 1px var(--edit-line); }
      .dti-image-edit :is(.dti-edit-image-actions, .dti-edit-actions) { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
      .dti-image-edit .dti-edit-actions { gap: 8px; }
      .dti-image-edit .dti-edit-field { display: grid; gap: 6px; min-width: 0; font-weight: 600; }
      .dti-image-edit :is(textarea, select, input:not([type=file])) {
        box-sizing: border-box; width: 100%; min-width: 0; padding: 7px 9px; border: 1px solid var(--edit-line);
        border-radius: 7px; background: var(--edit-surface); color: var(--edit-ink); font: inherit;
      }
      .dti-image-edit textarea { min-height: 114px; resize: vertical; font-weight: 400; }
      .dti-image-edit :is(.dti-edit-button, .dti-edit-upload) {
        display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-height: 33px; padding: 4px 9px;
        border: 1px solid var(--edit-line); border-radius: 7px; background: var(--edit-surface); color: var(--edit-ink); font: inherit; cursor: pointer;
      }
      .dti-image-edit .dti-edit-icon { width: 28px; min-height: 28px; padding: 0; }
      .dti-image-edit .dti-edit-image-actions .dti-edit-button { min-height: 24px; padding: 0 4px; font-size: 11px; }
      .dti-image-edit .dti-edit-image-actions .dti-edit-icon { width: 18px; }
      .dti-image-edit :is(.dti-edit-button, .dti-edit-upload):hover:not(:disabled, :has(:disabled)) { background: var(--edit-subtle); }
      .dti-image-edit :is(button, select, textarea):focus-visible, .dti-image-edit .dti-edit-upload:has(:focus-visible) { outline: 2px solid var(--edit-accent); outline-offset: 2px; }
      .dti-image-edit .dti-edit-primary.dti-edit-button { background: var(--edit-accent); color: var(--dsw-alias-brand-text, HighlightText); border-color: transparent; font-weight: 600; }
      .dti-image-edit .dti-edit-primary.dti-edit-button:hover:not(:disabled) { background: color-mix(in srgb, var(--edit-accent) 90%, var(--edit-ink)); }
      .dti-image-edit :is(button:disabled, .dti-edit-upload:has(:disabled)) { opacity: .5; cursor: default; }
      .dti-image-edit .dti-edit-upload { position: relative; min-height: 60px; padding: 4px 8px; border-style: dashed; }
      .dti-image-edit .dti-edit-upload input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: inherit; }
      .dti-image-edit .dti-edit-options > summary { cursor: pointer; color: var(--edit-muted); }
      .dti-image-edit .dti-edit-options > summary + div { margin-top: 8px; }
      .dti-image-edit :is(.dti-edit-progress, .dti-edit-error) { margin: 0; color: var(--edit-muted); overflow-wrap: anywhere; }
      .dti-image-edit .dti-edit-error { color: var(--dsw-alias-state-error-primary, var(--edit-ink)); }
      @media (max-width: 640px) {
        .dti-image-edit { width: 94vw; max-height: 92dvh; }
        .dti-image-edit .dti-edit-layout { grid-template-columns: minmax(0, 1fr); }
        .dti-image-edit .dti-edit-visual { border-inline-end: 0; border-bottom: 1px solid var(--edit-line); }
        .dti-image-edit .dti-edit-stage { height: clamp(120px, 23vh, 220px); }
      }
    `

    const clampEditPosition = value => Math.min(1, Math.max(0, value))
    function editRegionFromPoints(first, last) {
      return { x: Math.min(first.x, last.x), y: Math.min(first.y, last.y),
        width: Math.abs(last.x - first.x), height: Math.abs(last.y - first.y) }
    }

    function ImageEditRegion({ image, imageRef, marking, region, onRegion, onEnd }) {
      const svg = React.useRef(null)
      const pointer = React.useRef(null)
      const [size, setSize] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [cursor, setCursor] = React.useState(null)
      const [anchor, setAnchor] = React.useState(null)
      React.useLayoutEffect(() => {
        if (marking && size) svg.current?.focus({ preventScroll: true })
        if (!marking) { pointer.current = null; setDraft(null); setCursor(null); setAnchor(null) }
      }, [marking, size])

      function point(event, bounded = true) {
        const matrix = svg.current?.getScreenCTM()
        if (!matrix) return null
        const mapped = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
        const x = mapped.x / size.width, y = mapped.y / size.height
        if (!bounded && (x < 0 || x > 1 || y < 0 || y > 1)) return null
        return { x: clampEditPosition(x), y: clampEditPosition(y) }
      }
      function clearPointer() {
        pointer.current = null
        setDraft(null)
      }
      function cancelPointer(event) {
        if (pointer.current?.id === event.pointerId) clearPointer()
      }
      function finish(selection) {
        onRegion(selection)
        onEnd()
      }
      function keyboard(event) {
        if (!marking) return
        const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
        const at = cursor || { x: .5, y: .5 }
        const direction = directions[event.key]
        if (direction) {
          event.preventDefault()
          const step = event.shiftKey ? .01 : .05
          setCursor({ x: clampEditPosition(at.x + direction[0] * step), y: clampEditPosition(at.y + direction[1] * step) })
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (!anchor) { setAnchor(at); setCursor(at); return }
          const selection = editRegionFromPoints(anchor, at)
          if (selection.width && selection.height) finish(selection)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onEnd()
        }
      }
      const selected = draft || (anchor && cursor ? editRegionFromPoints(anchor, cursor) : region)
      const marks = size && selected ? {
        x: size.width * selected.x, y: size.height * selected.y,
        width: size.width * selected.width, height: size.height * selected.height,
      } : null
      const crosshair = size && cursor ? { x: size.width * cursor.x, y: size.height * cursor.y } : null
      return h(React.Fragment, null,
        h('img', { src: image, alt: (globalThis.__dshTavernT?.("imageImageEditor.564152fa") ?? "输入原图"), ref: imageRef, draggable: false, onLoad: event => {
          const { naturalWidth: width, naturalHeight: height } = event.currentTarget
          if (width && height) setSize({ width, height })
        } }),
        size && (marking || selected) ? h('svg', { ref: svg, className: 'dti-edit-markup', viewBox: '0 0 ' + size.width + ' ' + size.height,
          'data-drawing': marking || undefined, 'aria-hidden': !marking || undefined,
          ...(marking ? { role: 'group', tabIndex: 0, 'aria-label': (globalThis.__dshTavernT?.("imageImageEditor.bb1cc8ca") ?? "框选区域，用方向键移动，按两次回车确定对角位置，按 Esc 退出"), onKeyDown: keyboard,
            onPointerDown: event => {
              if (event.button !== 0 || !event.isPrimary || pointer.current) return
              const at = point(event, false)
              if (!at) return
              event.preventDefault()
              pointer.current = { first: at, id: event.pointerId, x: event.clientX, y: event.clientY }
              event.currentTarget.setPointerCapture(event.pointerId)
              setAnchor(null)
              setCursor(null)
              setDraft(editRegionFromPoints(at, at))
            },
            onPointerMove: event => {
              const start = pointer.current
              if (start?.id !== event.pointerId) return
              const at = point(event)
              if (at) setDraft(editRegionFromPoints(start.first, at))
            },
            onPointerUp: event => {
              const start = pointer.current
              if (start?.id !== event.pointerId) return
              const at = point(event)
              clearPointer()
              if (!at) return
              const smallOffset = Math.abs(event.clientX - start.x) < 4 && Math.abs(event.clientY - start.y) < 4
              const selection = smallOffset ? editRegionFromPoints(
                { x: clampEditPosition(at.x - .12), y: clampEditPosition(at.y - .12) },
                { x: clampEditPosition(at.x + .12), y: clampEditPosition(at.y + .12) }
              ) : editRegionFromPoints(start.first, at)
              if (selection.width >= .01 && selection.height >= .01) finish(selection)
            },
            onPointerCancel: cancelPointer, onLostPointerCapture: cancelPointer,
          } : {}) },
          marks ? h('rect', { ...marks, className: 'dti-edit-mark-outline' }) : null,
          marks ? h('rect', { ...marks, className: 'dti-edit-mark-line' }) : null,
          crosshair ? h('circle', { cx: crosshair.x, cy: crosshair.y, r: Math.min(size.width, size.height) / 100, className: 'dti-edit-mark-line' }) : null) : null)
    }

    function makeEditRegionGuide(image, region) {
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error((globalThis.__dshTavernT?.("imageImageEditor.1ba89ab3") ?? "无法制作框选参考图"))
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const box = [region.x * canvas.width, region.y * canvas.height, region.width * canvas.width, region.height * canvas.height]
      const line = Math.max(1, Math.min(canvas.width, canvas.height) / 135)
      ctx.lineWidth = line * 1.7
      ctx.strokeStyle = '#17121b'
      ctx.strokeRect(...box)
      ctx.lineWidth = line
      ctx.strokeStyle = '#ff7bb0'
      ctx.strokeRect(...box)
      return new Promise((resolve, reject) => canvas.toBlob(blob => {
        if (blob) resolve(blob)
        else reject(new Error((globalThis.__dshTavernT?.("imageImageEditor.d6968101") ?? "无法导出框选参考图")))
      }, 'image/png'))
    }

    const imageEditDrafts = new Map()
    function trimImageEditDrafts() {
      for (const [key, draft] of imageEditDrafts) {
        if (imageEditDrafts.size <= 24) break
        if (!draft.listeners.size && !draft.values.busy && !draft.values.runs?.some(run => run.uncertain || ['pending', 'running', 'uncertain'].includes(run.job?.state))) imageEditDrafts.delete(key)
      }
    }
    function makeImageEditDraft(key) {
      const draft = imageEditDrafts.get(key) || { values: {}, listeners: new Set() }
      if (key) {
        imageEditDrafts.delete(key)
        imageEditDrafts.set(key, draft)
      }
      return draft
    }
    function ImageEditWorkbench({ workflows = [], config = {}, source, onClose, compact = false, draftKey = source?.url }) {
      const [draft] = React.useState(() => makeImageEditDraft(draftKey))
      const [values, setValues] = React.useState(draft.values)
      React.useLayoutEffect(() => {
        draft.listeners.add(setValues)
        setValues(draft.values)
        trimImageEditDrafts()
        return () => {
          draft.listeners.delete(setValues)
          trimImageEditDrafts()
        }
      }, [draft])
      const field = (key, fallback) => [values[key] ?? fallback, value => {
        const next = typeof value === 'function' ? value(draft.values[key] ?? fallback) : value
        draft.values = { ...draft.values, [key]: next }
        for (const listener of draft.listeners) listener(draft.values)
        if (key === 'busy' && !next) trimImageEditDrafts()
      }]
      const [images, setImages] = field('images', [])
      const [target, setTarget] = field('target', '')
      const [prompt, setPrompt] = field('prompt', '')
      const [parent, setParent] = field('parent', null)
      const [gallery, setGallery] = React.useState(null)
      const [visibleCount, setVisibleCount] = React.useState(12)
      const [adopted, setAdopted] = field('adopted', '')
      const [mediaContext, setMediaContext] = field('mediaContext', source?.mediaContext)
      const [usage, setUsage] = field('usage', 'plugin')
      const [busy, setBusy] = field('busy', false)
      const [runs, setRuns] = field('runs', [])
      const [compare, setCompare] = field('compare', '')
      const [note, setNote] = field('note', '')
      const [sourceLoaded, setSourceLoaded] = field('sourceLoaded', false)
      const [sourceRetry, setSourceRetry] = React.useState(0)
      const [marking, setMarking] = React.useState(false)
      const [marked, setMarked] = field('marked', null)
      const original = React.useRef(null)
      const markToggle = React.useRef(null)
      const pending = React.useRef(false)
      const lifetime = React.useRef(null)
      const dialog = React.useRef(null)
      React.useLayoutEffect(() => {
        const element = dialog.current
        if (!element) return
        element.showModal()
        return () => { if (element.open) element.close() }
      }, [])
      React.useEffect(() => {
        const controller = new AbortController(); lifetime.current = controller
        return () => { if (!draftKey) controller.abort() }
      }, [draftKey])
      const worldbook = config.promptSystem === 'worldbook'
      const templates = (worldbook ? [] : [...(config.promptDefault?.structure ? [{ ...config.promptDefault, id: '__default__' }] : []), ...(config.promptPresets || [])])
        .filter(item => item.enabled !== false && item.structure && item.structure.purpose !== 'generate')
      const imageWorkflows = workflows.filter(item => !item.error && item.enabled !== false && item.referenceCapacity !== 0)
      const channels = (config.imageChannels || []).filter(supportsImageReferences)
      const groups = [
        ['template', (globalThis.__dshTavernT?.("imageImageEditor.6f1202de") ?? "改图模板"), templates],
        ['workflow', (globalThis.__dshTavernT?.("common.8bfd8da0") ?? "ComfyUI 工作流"), imageWorkflows],
        ['channel', (globalThis.__dshTavernT?.("imageImageEditor.0a9b93df") ?? "在线渠道"), channels],
      ].filter(([, , items]) => items.length)
      const options = groups.flatMap(([kind, , items]) => items.map(item => ({ kind, item, value: kind + ':' + item.id })))
      const chosen = options.find(option => option.value === target)
        || options.find(option => option.value === 'template:' + config.activePromptPreset)
        || options.find(option => option.kind === 'template')
        || options.find(option => option.value === (config.imageBackend === 'comfyui' ? 'workflow:' + config.defaultWorkflow : 'channel:' + config.activeImageChannel))
        || options.find(option => option.item.current) || options[0]
      const defaultTarget = config.imageBackend === 'comfyui' ? 'workflow:' + config.defaultWorkflow : 'channel:' + config.activeImageChannel
      function referenceLimit(option) {
        const targets = option?.item.structure?.targets || []
        const templateTarget = targets.find(item => item.kind + ':' + item.id === defaultTarget) || targets[0]
        const effective = option?.kind === 'template'
          ? options.find(item => item.value === (templateTarget ? templateTarget.kind + ':' + templateTarget.id : defaultTarget)) : option
        return effective?.kind === 'channel' ? imageReferenceLimit(effective.item) : effective?.item.referenceCapacity
      }
      const second = options.find(option => option.value === compare && option.value !== chosen?.value)
      const selections = [chosen, second].filter(Boolean)
      const limits = selections.map(referenceLimit)
      const capacity = Math.min(16, ...limits.map(limit => limit ?? 16))
      const excess = images.length > capacity
      const originalId = images[0]?.id
      const region = marked?.id === originalId ? marked?.region : null
      const useGuide = region && limits.length > 0 && limits.every(limit => limit > images.length) && images.length < 16
      React.useLayoutEffect(() => {
        if (draft.values.marked && draft.values.marked.id !== originalId) setMarked(null)
        setMarking(false)
      }, [originalId])
      function endMarking() {
        setMarking(false)
        markToggle.current?.focus({ preventScroll: true })
      }
      async function putBlob(blob, name) {
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error((globalThis.__dshTavernT?.("imageImageEditor.323931b6") ?? "无法读取图片"))); reader.readAsDataURL(blob)
        })
        const result = await jsonFetch(BASE + '/reference-image', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ data, mediaType: blob.type, name }), signal: lifetime.current?.signal })
        if (!result.referenceImage) throw new Error(result.error || (globalThis.__dshTavernT?.("imageImageEditor.eb116131") ?? "图片上传失败"))
        return result.referenceImage
      }
      React.useEffect(() => {
        if (!source?.url || draft.values.sourceLoaded || draft.values.busy || draft.values.images?.length) return
        let alive = true
        setBusy(true); setNote('')
        const image = source.jobId ? importImage(source.jobId, source.name)
          : fetch(source.url, { signal: lifetime.current?.signal }).then(response => {
            if (!response.ok) throw new Error('无法读取原图')
            return response.blob()
          }).then(blob => putBlob(blob, source.name || '已有图片'))
        image.then(loaded => {
          if (!alive && !draftKey) return
          setImages([loaded]); setSourceLoaded(true)
          if (source.jobId) setParent({ jobId: source.jobId, imageId: loaded.id })
        }).catch(error => { if (alive || draftKey) setNote(error.message) })
          .finally(() => { if (alive || draftKey) setBusy(false) })
        return () => { alive = false }
      }, [source?.url, sourceRetry])
      function postEdit(path, body) {
        return jsonFetch(BASE + '/' + path, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body), signal: lifetime.current?.signal })
      }
      async function importImage(jobId, name) {
        const result = await postEdit('reference-image', { jobId, name })
        if (!result.referenceImage) throw new Error('读取原图失败')
        return result.referenceImage
      }
      async function showHistory() {
        if (gallery) { setGallery(null); return }
        setBusy(true); setNote('')
        try {
          const result = await jsonFetch(BASE + '/history?source=play&view=recent', { signal: lifetime.current?.signal })
          setVisibleCount(12); setGallery(result.jobs || [])
        } catch (error) { setNote(error.message) }
        finally { setBusy(false) }
      }
      async function addHistory(job) {
        if (draft.values.busy || images.length >= capacity) return
        setBusy(true); setNote('')
        try {
          const image = await importImage(job.id, job.label)
          setImages(current => [...current, image]); setGallery(null); setRuns([])
        } catch (error) { setNote(error.message) }
        finally { setBusy(false) }
      }
      async function upload(event) {
        const files = Array.from(event.target.files || []); event.target.value = ''
        if (draft.values.busy || pending.current) return
        if (files.length + images.length > capacity) { setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageEditor.162f9254", { p0: capacity }) : ('所选方案最多接收 ' + capacity + ' 张图片'))); return }
        setBusy(true); setNote('')
        try {
          const added = []
          for (const file of files) added.push(await putBlob(file, file.name))
          setImages(current => [...current, ...added]); setRuns([])
        } catch (error) { setNote(error.message) }
        finally { setBusy(false) }
      }
      const isRunning = job => job && ['pending', 'running'].includes(job.state)
      const needsCheck = run => run.uncertain || run.job?.state === 'uncertain' || (run.job?.state === 'failed' && run.job.requestMayHaveSucceeded)
        || (run.job?.state === 'cancelled' && (run.job.cancelMayHaveContinued || run.job.requestStarted))
      const unresolved = runs.some(needsCheck)
      const running = runs.some(run => isRunning(run.job) && !run.uncertain)
      const jobState = job => ({ done: (globalThis.__dshTavernT?.("imageImageEditor.ca53de2c") ?? "编辑完成"), failed: (globalThis.__dshTavernT?.("imageImageEditor.43ae5ab1") ?? "编辑失败"), cancelled: (globalThis.__dshTavernT?.("common.a5ffdc95") ?? "已取消"), pending: (globalThis.__dshTavernT?.("backgroundWait.4dcbbcfa") ?? "排队中"), running: (globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中"), uncertain: (globalThis.__dshTavernT?.("imageImageEditor.3d8a0207") ?? "结果待确认") })[job?.state] || job?.state
      const targetName = item => item.name || item.label || item.id
      function updateRun(index, update) {
        setRuns(current => current.map((run, at) => index === at ? { ...run, ...update } : run))
      }
      async function checkResult(run, index) {
        if (draft.values.busy) return
        setBusy(true)
        try {
          const result = await postEdit('image-edit-status', { requestId: run.requestId, id: run.job?.id })
          if (!result.job) throw new Error('暂时查不到原任务')
          updateRun(index, { job: result.job, uncertain: false, failures: 0, error: '' })
        } catch (error) { updateRun(index, { error: error.message }) }
        finally { setBusy(false) }
      }
      async function adopt(job) {
        if (draft.values.busy || !mediaContext) return
        setBusy(true); setNote('')
        try {
          const result = await postEdit('media-action', { ...mediaContext, operation: 'adopt', resultId: job.id })
          if (result.state !== 'ready') throw new Error('请检查正文中的插图')
          setAdopted(job.id)
          setMediaContext({ ...mediaContext, jobId: job.id, historyIndex: undefined })
        } catch (error) { setNote(error.message) }
        finally { setBusy(false) }
      }
      function remapPrompt(order) {
        return prompt.replace(/<image\s*(\d+)>|\bimage\s*<\s*(\d+)\s*>/gi, (match, left, right) => {
          const number = Number(left || right)
          if (!number || number > images.length) throw new Error('指令引用了 image' + number + '，当前只有 ' + images.length + ' 张图片')
          const next = order.indexOf(number - 1)
          if (next < 0) throw new Error('请先删除指令中的 ' + match + '，再移除这张图片')
          return '<image' + (next + 1) + '>'
        })
      }
      async function generate() {
        if (draft.values.busy || pending.current || draft.values.runs?.some(run => isRunning(run.job) || needsCheck(run)) || marking || !chosen || !images.length || excess) return
        pending.current = true; setBusy(true); setNote('')
        try {
          const instruction = remapPrompt(images.map((_, index) => index))
          let editPrompt = instruction
          let sourceImages = images
          if (region) {
            const percent = value => Math.round(value * 100)
            const coords = [region.x, region.y, region.x + region.width, region.y + region.height].map(percent)
            const location = (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageEditor.56856632", { p0: coords[0], p1: coords[2], p2: coords[1], p3: coords[3] }) : ('以 <image1> 左上角为原点，只修改横向 ' + coords[0] + '%–' + coords[2] + '%、纵向 ' + coords[1] + '%–' + coords[3] + '% 的区域，尽量保持其他画面元素。'))
            const guideNote = useGuide ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageEditor.05aa80ad", { p0: images.length + 1 }) : ('<image' + (images.length + 1) + '> 仅为 <image1> 的位置标注，粉色方框只用于指示范围，成图不要出现标注。')) : ''
            editPrompt = [instruction.trim(), location, guideNote].filter(Boolean).join('\n\n')
            if (editPrompt.length > 16000) throw new Error((globalThis.__dshTavernT?.("imageImageEditor.5d976660") ?? "编辑指令太长，请为框选说明留出一些空间"))
            if (useGuide) sourceImages = [...images, await putBlob(await makeEditRegionGuide(original.current, region), (globalThis.__dshTavernT?.("imageImageEditor.3baa7efb") ?? "框选区域参考图.png"))]
          }
          const attempts = selections.map(option => ({ key: option.value, label: targetName(option.item), requestId: newPromptTryoutId() }))
          setRuns(attempts)
          await Promise.all(selections.map(async (option, index) => {
            try {
              const result = await postEdit('image-edit', {
                [option.kind + 'Id']: option.item.id, prompt: editPrompt, sourceImages, requestId: attempts[index].requestId, usage,
                parentJobId: parent?.jobId, mediaContext: parent ? mediaContext : undefined,
              })
              if (!result?.job?.id) throw new Error('未收到图片任务')
              updateRun(index, { job: result.job })
            } catch (error) {
              if (!lifetime.current?.signal.aborted) updateRun(index, { error: error.message, uncertain: error.submissionNotStarted !== true })
            }
          }))
        } catch (error) { setNote(error.message) }
        finally { pending.current = false; setBusy(false) }
      }
      React.useEffect(() => {
        if (!running) return
        const controller = new AbortController()
        const timer = setTimeout(async () => {
          const updates = await Promise.all(runs.map(async ({ job, failures = 0, uncertain }) => {
            if (!isRunning(job) || uncertain) return null
            try {
              const result = await jsonFetch(BASE + '/jobs?id=' + encodeURIComponent(job.id), { signal: controller.signal })
              if (!result?.job) throw new Error('未收到任务状态')
              return { job: result.job, failures: 0, error: '' }
            } catch (error) { return { error: error.message, failures: failures + 1, uncertain: failures >= 2 } }
          }))
          if (!controller.signal.aborted) setRuns(current => current.map((run, index) =>
            updates[index] && isRunning(run.job) && run.job.id === runs[index].job?.id ? { ...run, ...updates[index] } : run))
        }, 1500)
        return () => { clearTimeout(timer); controller.abort() }
      }, [runs, running])
      const locked = busy || running || unresolved || Boolean(adopted)
      const resultUrl = job => job?.state === 'done' ? BASE + '/jobs?id=' + encodeURIComponent(job.id) + '&image=1' : ''
      async function continueFrom(job, target) {
        if (draft.values.busy) return
        setBusy(true); setNote('')
        try {
          const image = await importImage(job.id, '上次编辑结果')
          setImages([image]); setRuns([]); setTarget(target); setCompare('')
          setPrompt(''); setMarked(null); setAdopted('')
          setParent({ jobId: job.id, imageId: image.id })
        } catch (error) { setNote(error.message) }
        finally { setBusy(false) }
      }
      function reorder(index, moveEarlier) {
        const order = images.map((_, at) => at)
        order.splice(index, 1)
        if (moveEarlier) order.splice(index - 1, 0, index)
        try {
          setPrompt(remapPrompt(order))
          const next = order.map(at => images[at])
          if (!next.some(image => image.id === parent?.imageId)) setParent(null)
          setImages(next); setNote(''); setRuns([])
        } catch (error) { setNote(error.message) }
      }
      const referenceUrl = image => BASE + '/reference-image?id=' + encodeURIComponent(image.id)
      const frame = (label, content) => h('figure', { className: 'dti-edit-frame' }, h('figcaption', null, label),
        h('div', { className: 'dti-edit-stage' }, content || h('span', null, busy ? (globalThis.__dshTavernT?.("common.801bed97") ?? "正在载入…") : (globalThis.__dshTavernT?.("imageImageEditor.4fdee35d") ?? "添加一张图片"))))
      const icon = path => h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: path, stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
      const button = (label, props, content) => h('button', { type: 'button', ...props,
        className: 'dti-edit-button' + (props.className ? ' ' + props.className : ''), ...(content ? { 'aria-label': label, title: label } : {}) }, content || label)
      return h(onClose ? 'dialog' : 'section', { ref: onClose ? dialog : undefined, 'aria-label': compact ? (globalThis.__dshTavernT?.("imageImageEditor.bba97c25") ?? "基于原图改图") : (globalThis.__dshTavernT?.("common.a038dfa6") ?? "图片编辑"), className: 'dti-image-edit',
        'data-embedded': compact || undefined,
        onCancel: onClose ? event => { event.preventDefault(); if (marking) endMarking(); else onClose() } : undefined,
        onClick: onClose ? event => { if (event.target === event.currentTarget) onClose() } : undefined },
        h('style', null, IMAGE_EDIT_CSS),
        compact ? null : h('header', { className: 'dti-edit-header' }, h('h2', null, (globalThis.__dshTavernT?.("common.a038dfa6") ?? "图片编辑")),
          onClose ? button((globalThis.__dshTavernT?.("imageImageEditor.8398db21") ?? "返回画廊"), { className: 'dti-edit-icon', onClick: onClose }, icon('m4 4 8 8m0-8-8 8')) : null),
        h('div', { className: 'dti-edit-layout' },
          h('div', { className: 'dti-edit-visual' },
            h('div', { className: 'dti-edit-frames', 'data-comparison': runs.length > 1 || undefined }, frame((globalThis.__dshTavernT?.("imageImageEditor.564152fa") ?? "输入原图"), originalId ? h(ImageEditRegion, {
              key: originalId, image: referenceUrl(images[0]), imageRef: original, marking: marking && !locked, region,
              onRegion: selection => setMarked({ id: originalId, region: selection }), onEnd: endMarking,
            }) : busy && source?.url ? h('img', { src: source.url, alt: (globalThis.__dshTavernT?.("imageImageEditor.564152fa") ?? "输入原图") }) : null),
              runs.map((run, index) => {
                const url = resultUrl(run.job)
                const title = runs.length > 1 ? run.label : (globalThis.__dshTavernT?.("imageImageEditor.4f70245e") ?? "编辑结果")
                return h('figure', { key: run.key, className: 'dti-edit-frame' },
                  h('figcaption', null, title),
                  h('div', { className: 'dti-edit-stage' }, url ? h('img', { src: url, alt: title }) :
                    h('span', { role: run.error || run.job?.error ? 'alert' : 'status' }, run.error || run.job?.error || jobState(run.job) || (globalThis.__dshTavernT?.("common.10b2dbd5") ?? "正在提交…"))),
                  h('div', { className: 'dti-edit-result-actions' },
                    url ? button(runs.length > 1 ? (globalThis.__dshTavernT?.("imageImageEditor.ff118c83") ?? "用此结果继续") : (globalThis.__dshTavernT?.("imageImageEditor.ec2d8141") ?? "用结果继续图生图"), {
                      'aria-label': runs.length > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageEditor.33f34be2", { p0: run.label }) : ('用 ' + run.label + ' 的结果继续图生图')) : undefined,
                      disabled: busy || running || unresolved || Boolean(adopted && adopted !== run.job.id), onClick: () => continueFrom(run.job, run.key),
                    }) : null,
                    url && parent && mediaContext ? button(adopted === run.job.id ? '已采用到正文' : '采用到正文', {
                      disabled: locked, onClick: () => adopt(run.job),
                    }) : null,
                    needsCheck(run) ? button('查询结果', { disabled: busy, onClick: () => checkResult(run, index) }) : null,
                    isRunning(run.job) && !run.uncertain ? button((globalThis.__dshTavernT?.("imageImageEditor.d258a63c") ?? "取消任务"), { onClick: async () => {
                      try {
                        const result = await jsonFetch(BASE + '/cancel', { method: 'POST', headers: { 'content-type': 'application/json' },
                          body: JSON.stringify({ id: run.job.id }), signal: lifetime.current?.signal })
                        if (result.job) updateRun(index, { job: result.job, error: '' })
                      } catch (error) { setNote(error.message) }
                    } }) : null,
                    url ? h('span', { role: 'status', className: 'dti-edit-progress' }, jobState(run.job)) : null))
              })),
            originalId ? h('div', { className: 'dti-edit-mark-tools' },
              button(marking ? (globalThis.__dshTavernT?.("imageImageEditor.5eff1d20") ?? "结束框选") : (globalThis.__dshTavernT?.("imageImageEditor.3d6e2185") ?? "框选区域"), { ref: markToggle, 'aria-pressed': marking, disabled: locked,
                onClick: () => setMarking(value => !value) }),
              region ? button((globalThis.__dshTavernT?.("imageImageEditor.b2cb3e98") ?? "清除框选"), { disabled: locked, onClick: () => { setMarked(null); endMarking() } }) : null,
              h('span', { role: 'status', className: 'dti-edit-progress' }, marking ? (globalThis.__dshTavernT?.("imageImageEditor.8e9731e7") ?? "在原图上拖动或点按") :
                region ? useGuide ? (globalThis.__dshTavernT?.("imageImageEditor.379b01d8") ?? "已框选 · 附标注参考图") : (globalThis.__dshTavernT?.("imageImageEditor.d03668d8") ?? "已框选 · 随指令发送范围") : '')) : null,
            h('div', { className: 'dti-edit-strip', 'aria-label': (globalThis.__dshTavernT?.("imageImageEditor.624ce535") ?? "输入图片") }, images.map((image, index) => {
              const tag = 'image' + (index + 1)
              return h('div', { key: image.id + ':' + index, className: 'dti-edit-reference' },
                h('img', { src: referenceUrl(image), alt: tag }),
                h('div', { className: 'dti-edit-image-actions' },
                  button(tag, { disabled: locked, title: (globalThis.__dshTavernT?.("imageImageEditor.ac0e5cec") ?? "插入图片引用"), onClick: () => setPrompt(current => current + '<' + tag + '>') }),
                  index ? button((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageEditor.b8808c72", { p0: index + 1 }) : ('前移图片 ' + (index + 1))), { className: 'dti-edit-icon', disabled: locked, onClick: () => reorder(index, true) }, icon('M12 8H4m3-3L4 8l3 3')) : null,
                  button((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.40a0d2d4", { p0: tag }) : ('移除 ' + tag)), { className: 'dti-edit-icon', disabled: locked, onClick: () => reorder(index, false) }, icon('m5 5 6 6m0-6-6 6'))))
            }), h('label', { className: 'dti-edit-upload' }, icon('M8 4v8m-4-4h8'), (globalThis.__dshTavernT?.("imageImageEditor.e5393019") ?? "添加图片"),
              h('input', { type: 'file', 'aria-label': (globalThis.__dshTavernT?.("imageImageEditor.44cab33b") ?? "添加输入图片"), multiple: true, accept: 'image/png,image/jpeg,image/webp', disabled: locked, onChange: upload })),
              source?.url && !sourceLoaded && !busy && !images.length ? button('重新读取原图', { onClick: () => setSourceRetry(value => value + 1) }) : null,
              button(gallery ? '收起历史插图' : '从历史插图添加', { disabled: locked || (!gallery && images.length >= capacity), onClick: showHistory })),
            gallery ? h('div', { className: 'dti-edit-strip dti-edit-history', 'aria-label': '历史插图' }, gallery.length ? gallery.slice(0, visibleCount).map(job => {
              const label = [job.turn && '第' + job.turn + '轮', job.label, new Date(job.createdAt).toLocaleString()].filter(Boolean).join(' · ')
              return button(label, { key: job.id, disabled: locked || images.length >= capacity, onClick: () => addHistory(job) },
                h('img', { src: BASE + '/jobs?id=' + encodeURIComponent(job.id) + '&image=1', width: 64, height: 64, loading: 'lazy', alt: label, style: { objectFit: 'cover' } }))
            }) : '暂无历史插图',
            gallery.length > visibleCount ? button('加载更多', { onClick: () => setVisibleCount(value => value + 12) }) : null) : null),
          h('div', { className: 'dti-edit-controls' },
            h('label', { className: 'dti-edit-field' }, (globalThis.__dshTavernT?.("imageImageEditor.61df1ebe") ?? "编辑方案"),
              h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageImageEditor.61df1ebe") ?? "编辑方案"), value: chosen?.value || '', disabled: locked, onChange: event => { setTarget(event.target.value); setNote('') } },
                groups.length ? groups.map(([kind, label, items]) => h('optgroup', { key: kind, label },
                  items.map(item => h('option', { key: item.id, value: kind + ':' + item.id }, item.name || item.label || item.id))))
                  : h('option', { value: '' }, (globalThis.__dshTavernT?.("imageImageEditor.441a85b7") ?? "请先配置支持改图的渠道或工作流")))),
            h('label', { className: 'dti-edit-field' }, compact ? (globalThis.__dshTavernT?.("imageImageEditor.df4bd6e1") ?? "想改哪里？") : (globalThis.__dshTavernT?.("imageImageEditor.e28098e3") ?? "图片编辑指令"),
              h('textarea', { value: prompt, maxLength: 16000, placeholder: compact ? (globalThis.__dshTavernT?.("imageImageEditor.a6d088de") ?? "例如：保留人物，把背景换成雨夜") : (globalThis.__dshTavernT?.("imageImageEditor.eca7bdfa") ?? "例如：扩展 <image1> 的背景，或把 <image2> 的服装用到 <image1>。"), disabled: locked, onChange: event => setPrompt(event.target.value) })),
            images.length > 1 ? h('div', { className: 'dti-edit-actions' }, ['人物特征', '服装', '画风', '构图'].map(part =>
              button('沿用' + part, { key: part, title: '参考最后添加的 image' + images.length, disabled: locked, onClick: () => setPrompt(current =>
                [current, '仅参考 <image' + images.length + '> 的' + part + '，其余内容以 <image1> 为准。'].filter(Boolean).join('\n')) }))) : null,
            options.length > 1 ? h('details', { className: 'dti-edit-options' }, h('summary', null, second ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageEditor.a1500fb8", { p0: targetName(second.item) }) : ('对比方案 · ' + targetName(second.item))) : (globalThis.__dshTavernT?.("imageImageEditor.2fe77b56") ?? "对比方案")),
              h('div', null, h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageImageEditor.2fe77b56") ?? "对比方案"), value: second?.value || '', disabled: locked,
                onChange: event => setCompare(event.target.value) },
                h('option', { value: '' }, (globalThis.__dshTavernT?.("imageImageEditor.96e96f04") ?? "只生成一张")),
                options.filter(option => option.value !== chosen?.value).map(option =>
                  h('option', { key: option.value, value: option.value }, targetName(option.item)))))) : null,
            h('details', { className: 'dti-edit-options' }, h('summary', null, (globalThis.__dshTavernT?.("regexLibrary.378a5408") ?? "高级选项")),
              h(PromptUsageField, { label: (globalThis.__dshTavernT?.("imageImageEditor.0468a636") ?? "图片用途"), value: usage, allowAll: false, editable: !locked, onChange: setUsage })),
            h('div', { className: 'dti-edit-actions' },
              unresolved ? button('放弃查询并解锁', { disabled: busy || running, onClick: () => {
                if (window.confirm('原任务可能仍在运行，重新生成可能重复扣费。确认放弃本次查询并解锁生成？')) { setRuns([]); setNote('') }
              } }) : null,
              button(busy || running ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : second ? (globalThis.__dshTavernT?.("imageImageEditor.6eca8d51") ?? "对比生成 2 张") : compact ? (globalThis.__dshTavernT?.("imageImageEditor.e4e53221") ?? "生成改图") : (globalThis.__dshTavernT?.("imageImageEditor.b12c915c") ?? "生成编辑图片"),
                { className: 'dti-edit-primary', disabled: locked || marking || !chosen || !images.length || excess, onClick: generate })),
            note || excess ? h('p', { role: 'alert', className: 'dti-edit-error' }, note || (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageEditor.162f9254", { p0: capacity }) : ('所选方案最多接收 ' + capacity + ' 张图片'))) : null)))
    }

    let showImageEdit = null
    function openImageEditFor(jobId, title, url, mediaContext) {
      if (!jobId && !url) return
      showImageEdit?.({ jobId, mediaContext, url: url || BASE + '/jobs?id=' + encodeURIComponent(jobId) + '&image=1', name: title || (globalThis.__dshTavernT?.("common.a8959b89") ?? "已有图片") })
    }
    function ImageOverlayHost() {
      const [source, setSource] = React.useState(null)
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState('')
      React.useEffect(() => { showImageEdit = setSource; return () => { showImageEdit = null } }, [])
      React.useEffect(() => {
        if (!source) return
        const controller = new AbortController(); setState(null); setError('')
        jsonFetch(BASE + '/state?view=editor', { signal: controller.signal }).then(setState).catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
        return () => controller.abort()
      }, [source])
      return h(React.Fragment, null, h(ImageOverlay), source && state ? h(ImageEditWorkbench, { key: source.url, draftKey: JSON.stringify([source.url, source.mediaContext]), workflows: state.workflows || [], config: state.config || {}, source, onClose: () => setSource(null) }) : null,
        source && error ? h('div', { role: 'alert', style: { position: 'fixed', zIndex: 2147483250, top: 70, left: '10%', background: 'Canvas', color: 'CanvasText', padding: 16 } }, error,
          h('button', { type: 'button', onClick: () => setSource(null) }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))) : null)
    }
