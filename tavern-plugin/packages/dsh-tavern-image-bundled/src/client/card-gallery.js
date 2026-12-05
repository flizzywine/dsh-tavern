    // ── 画廊（游玩画廊 / 卡片画廊 / 收藏）──────────────────────
    // 游玩来源走本插件的 /history，卡片来源走工作台的 /dsh-tavern-gen/api/gallery。
    const CARD_GALLERY_API = HOST_ORIGIN + '/dsh-tavern-gen/api'
    function cardGalleryImageSource(value) {
      if (typeof value !== 'string' || !value) return ''
      if (!HOST_ORIGIN) return value
      try { return new URL(value, CARD_GALLERY_API).href } catch { return '' }
    }
    let cardGalleryCtx = null
    const GALLERY_CSS = `
.dti-gallery { min-width: 0; container: dti-gallery / inline-size; }
.dti-gallery :is(button, summary):focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.dti-gallery-header, .dti-gallery-filters, .dti-gallery-actions { display: flex; align-items: center; flex-wrap: wrap; }
.dti-gallery-header { justify-content: space-between; gap: 8px 12px; }
.dti-gallery-filters, .dti-gallery-actions { gap: 2px 5px; }
.dti-gallery button.dti-gallery-action, .dti-gallery summary.dti-gallery-action { min-height: 38px; box-sizing: border-box; border: 0; border-radius: 7px; background: transparent; color: inherit; padding: 5px 8px; font: inherit; cursor: pointer; }
.dti-gallery :is(.dti-gallery-actions, .dti-gallery-batch) .dti-gallery-action { display: grid; place-items: center; width: 44px; min-width: 0; min-height: 44px; padding: 0; }
.dti-gallery :is(.dti-gallery-views, .dti-gallery-actions, .dti-gallery-batch) svg { display: block; width: 18px; height: 18px; }
.dti-gallery button.dti-gallery-action:disabled { opacity: .55; cursor: default; }
.dti-gallery .dti-gallery-hold-delete { position: relative; user-select: none; touch-action: manipulation; }
.dti-gallery .dti-gallery-hold-hint { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.dti-gallery .dti-gallery-hold-delete:is([data-holding], [data-armed]) { color: var(--dsw-alias-danger, currentColor); }
.dti-gallery .dti-gallery-hold-delete::after { content: ""; position: absolute; inset: auto 5px 4px; height: 2px; border-radius: 2px; background: currentColor; transform: scaleX(0); transform-origin: left; pointer-events: none; }
.dti-gallery .dti-gallery-hold-delete[data-holding]::after { animation: dti-gallery-delete-progress .5s linear forwards; }
.dti-gallery .dti-gallery-hold-delete[data-armed]::after { transform: scaleX(1); }
.dti-gallery .dti-gallery-tile:has(.dti-gallery-hold-delete[data-holding]) .dti-gallery-card-actions { opacity: 1; }
@keyframes dti-gallery-delete-progress { to { transform: scaleX(1); } }
  :root[data-dsh-motion="reduced"] .dti-gallery .dti-gallery-hold-delete[data-holding]::after { animation: none; transform: scaleX(1); }
.dti-gallery .dti-gallery-action:is(:hover, [aria-expanded=true], [aria-pressed=true]):not(:disabled), .dti-gallery-action-set:has(> :popover-open) > button { background: color-mix(in oklab, var(--dsw-alias-brand-primary) 10%, transparent); }
.dti-gallery :is(.dti-gallery-actions, .dti-gallery-filters) button.dti-gallery-action { border: .5px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major)); }
.dti-gallery :is(.dti-gallery-actions, .dti-gallery-filters) button.dti-gallery-action:hover:not(:disabled) { background: color-mix(in oklab, var(--dsw-alias-label-primary) 5%, var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major))); }
.dti-gallery :is(.dti-gallery-actions, .dti-gallery-filters) button.dti-gallery-action[aria-pressed=true] { color: var(--dsw-alias-label-primary); border-color: color-mix(in oklab, var(--dsw-alias-brand-primary) 32%, var(--dsw-alias-border-l2)); background: color-mix(in oklab, var(--dsw-alias-brand-primary) 9%, var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major))); }
.dti-gallery-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 9px; }
.dti-gallery-views { position: relative; isolation: isolate; display: flex; width: fit-content; max-width: 100%; overflow-x: auto; padding: 3px; box-sizing: border-box; border-radius: 999px; background: color-mix(in oklab, var(--dsw-alias-label-primary) 5%, transparent); scrollbar-width: none; }
.dti-gallery-views::-webkit-scrollbar { display: none; }
.dti-gallery-views::before { content: ''; position: absolute; z-index: -1; inset: var(--dti-gallery-y, 3px) auto auto 0; width: var(--dti-gallery-width, 0px); height: var(--dti-gallery-height, 0px); border-radius: inherit; background: color-mix(in oklab, var(--dsw-alias-brand-primary) 9%, var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major))); transform: translateX(var(--dti-gallery-x, 3px)); pointer-events: none; }
.dti-gallery-views:dir(rtl)::before { inset-inline-start: auto; inset-inline-end: 0; transform: translateX(calc(var(--dti-gallery-x, 3px) * -1)); }
.dti-gallery .dti-gallery-views > button.dti-gallery-action { flex: 0 0 auto; display: grid; place-items: center; min-width: 44px; padding-inline: 10px; border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, currentColor); }
.dti-gallery .dti-gallery-views > button:is(:hover, [aria-pressed=true]) { color: var(--dsw-alias-label-primary, CanvasText); }
.dti-gallery .dti-gallery-danger:not(:disabled) { color: var(--dsw-alias-state-error-primary); }
.dti-gallery .dti-library-filters { margin-block: 12px 0; }
.dti-gallery-summary { color: var(--dti-muted); margin: 12px 0 10px; font-size: 12px; font-variant-numeric: tabular-nums; }
.dti-gallery-summary:empty { display: none; }
.dti-gallery-batch { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 5px; margin-top: 8px; }
.dti-gallery-batch > output { margin-inline-start: 6px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.dti-gallery-status { margin: 8px 0; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dti-gallery-tile { position: relative; min-width: 0; }
.dti-gallery button.dti-gallery-preview { position: relative; display: block; box-sizing: border-box; width: 100%; min-width: 0; min-height: 48px; max-width: 100%; padding: 0; border: 0; border-radius: 10px; overflow: hidden; background: var(--dti-subtle, Canvas); cursor: zoom-in; }
.dti-gallery button.dti-gallery-preview[aria-pressed] { cursor: pointer; }
.dti-gallery-preview[aria-pressed=true] { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dti-gallery-preview img { display: block; width: 100%; height: auto; max-height: 440px; object-fit: contain; }
.dti-gallery-preview img:not([src]) { display: none; }
.dti-gallery-preview .dti-gallery-missing { display: block; padding: 10px; color: var(--dti-muted); }
@media (hover: none), (pointer: coarse) {
  .dti-gallery .dti-masonry > div > article[data-card-image] > footer { position: static; opacity: 1; visibility: visible; pointer-events: auto; border: 0; }
}
.dti-gallery-check { position: absolute; display: grid; place-items: center; inset: 8px auto auto 8px; width: 22px; height: 22px; border-radius: 4px; border: 1px solid var(--dsw-alias-label-secondary); background: var(--dsw-specific-input-major); color: var(--dsw-alias-label-primary); }
.dti-gallery-tile-footer { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0 6px; min-height: 36px; padding: 0 5px; color: var(--dti-ink, CanvasText); }
.dti-gallery-title { flex: 1 1 42px; min-width: 0; }
.dti-gallery-caption { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.dti-gallery-caption-meta { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); font-size: 10px; }
.dti-gallery-card-actions { display: flex; align-items: center; min-width: 0; max-width: 100%; }
.dti-gallery .dti-gallery-card-actions .dti-gallery-action { display: grid; place-items: center; flex: 0 1 34px; width: 34px; min-width: 0; min-height: 44px; padding-inline: 0; font-size: 18px; line-height: 1; }
.dti-gallery-card-actions .dti-gallery-action[aria-pressed=true] { color: var(--dsw-alias-brand-primary); }
.dti-gallery-card-actions .dti-gallery-action:is(:hover, :focus-visible, [aria-pressed=true]) .dti-gallery-heart { fill: currentColor; }
.dti-gallery .dti-gallery-card-actions .dti-gallery-danger:not(:hover, :focus-visible) { color: inherit; }
.dti-gallery-card-actions .dti-gallery-action svg { width: 16px; height: 16px; }
.dti-gallery-card-actions summary { list-style: none; }
.dti-gallery-card-actions summary::-webkit-details-marker { display: none; }
.dti-gallery-action-set { position: relative; min-width: 0; }
.dti-gallery-menu { display: flex; gap: 3px; box-sizing: border-box; width: max-content; max-width: min(240px, calc(100dvw - 24px)); padding: 4px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 9px; background: var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major)); color: var(--dsw-alias-label-primary); z-index: 20; }
.dti-gallery-menu[popover] { position: fixed; visibility: visible; pointer-events: auto; box-shadow: 0 5px 18px rgb(0 0 0 / .12); }
.dti-gallery-menu[popover]:not(:popover-open) { display: none; }
.dti-gallery-menu[popover][data-fallback] { inset: var(--dti-menu-top, auto) auto auto var(--dti-menu-left, auto); margin: 0; }
.dti-gallery-menu[popover][data-fallback]:not([data-positioned]) { visibility: hidden; }
@supports (position-area: block-end span-inline-start) and (position-try-fallbacks: flip-block) {
  .dti-gallery-menu[popover]:not([data-fallback]) {
    inset: auto; margin: 4px 0; position-area: block-end span-inline-start;
    align-self: start; justify-self: end; position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;
    position-visibility: anchors-visible;
  }
}
.dti-gallery-menu:not([popover]) { position: absolute; inset: auto 0 auto auto; top: calc(100% + 4px); }
.dti-gallery .dti-gallery-menu > button.dti-gallery-action { flex: 0 0 44px; width: 44px; min-height: 44px; }
.dti-gallery-prompt { box-sizing: border-box; width: min(540px, calc(100% - 32px)); padding: 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major)); color: var(--dsw-alias-label-primary); }
.dti-gallery-prompt::backdrop { background: rgb(0 0 0 / .35); }
.dti-gallery-prompt-bar { display: flex; align-items: center; justify-content: space-between; gap: 4px; flex-wrap: wrap; margin-bottom: 8px; }
@container dti-gallery (max-width: 420px) {
  .dti-gallery button.dti-gallery-action, .dti-gallery summary.dti-gallery-action { min-height: 44px; }
}
@media (forced-colors: active) {
  .dti-gallery :is(.dti-gallery-views, .dti-gallery-filters) button[aria-pressed=true] { outline: 2px solid Highlight; outline-offset: -2px; }
}
  :root:not([data-dsh-motion="reduced"]) .dti-gallery-views::before { transition: transform .4s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)), width .4s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)), height .4s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)); }
  :root:not([data-dsh-motion="reduced"]) .dti-gallery-trash-lid { transform-box: fill-box; transform-origin: left bottom; transition: transform .28s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)); }
  :root:not([data-dsh-motion="reduced"]) .dti-gallery-action:is(:hover, :focus-visible) .dti-gallery-trash-lid { transform: rotate(-23deg); }
  :root:not([data-dsh-motion="reduced"]) .dti-gallery-card-actions button:is(:hover, :focus-visible) > .dti-gallery-heart { animation: dti-gallery-heart-pop .34s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)) both; }
@keyframes dti-gallery-heart-pop {
  45% { transform: scale(1.22); }
  100% { transform: scale(1); }
}
`
    const GALLERY_VIEWS = [['play', (globalThis.__dshTavernT?.("imageCardGallery.2969eb20") ?? "游玩画廊"), 'play'], ['card', (globalThis.__dshTavernT?.("imageCardGallery.635c8a15") ?? "卡片画廊"), 'cards'], ['favorite', (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏"), 'heart']]
    function galleryIcon(name, ...paths) {
      return h('svg', {
        className: 'dti-gallery-' + name, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false',
      }, ...paths.map(path => h('path', typeof path === 'string' ? { d: path } : path)))
    }
    const GALLERY_ICONS = { ...Object.fromEntries(Object.entries({
      panels: 'M3 5h4v14H3zm7 0h4v14h-4zm7 0h4v14h-4z',
      masonry: 'M3 4h5v10H3zm0 13h5v3H3zm8-13h5v5h-5zm0 8h5v8h-5zm8-8h2v16h-2z',
      play: 'M4 5h16v14H4zm6 4 5 3-5 3z',
      cards: 'M7 7h13v13H7zm-3 9V4h12m-6 13 3-4 4 4m-6-6h.1',
      heart: 'M12 20 5 13c-4-4 2-9 7-4 5-5 11 0 7 4z',
      refresh: 'M20 7v5h-5m4.5 0a7.5 7.5 0 1 0-1.6 4.6',
      preview: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
      select: 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6m4-2 3 3 5-6',
      exit: 'M6 6l12 12M18 6 6 18',
      deselect: 'M4 4h16v16H4zm4 8h8',
      download: 'M12 4v11m-4-4 4 4 4-4M5 16v4h14v-4',
      prompt: 'M6 4h12v16H6zM9 8h6m-6 4h6m-6 4h4',
      redraw: 'm6 15 10-10 3 3L9 18l-4 1zm8-8 3 3',
      imageEdit: 'M4 18V5h16v6m-16 7h7m-7-3 4-4 3 3m-1-5h.1m7 3v8m-4-4h8',
    }).map(([key, d]) => [key, galleryIcon(key, d)])),
      delete: galleryIcon('delete', 'M6 7l1 13h10l1-13M10 10.5v6m4-6v6',
        { className: 'dti-gallery-trash-lid', d: 'M4 7h16M9 7V4h6v3' }),
    }

    function galleryButton(label, props = {}, content = label) {
      const { danger, ...attributes } = props
      return h('button', { type: 'button', 'aria-label': label, title: content === label ? undefined : label,
        className: 'dti-gallery-action' + (danger ? ' dti-gallery-danger' : ''), ...attributes }, content)
    }

    function GalleryHoldDelete({ label, disabled, onDelete }) {
      const [holding, setHolding] = useState(false)
      const [armed, setArmed] = useState(false)
      const active = React.useRef(null)
      const armTimer = React.useRef(0)
      const keyboard = React.useRef(false)
      const hintId = React.useId()
      function reset() {
        clearTimeout(active.current?.timer)
        active.current = null
        setHolding(false)
      }
      function disarm() {
        clearTimeout(armTimer.current)
        setArmed(false)
      }
      React.useEffect(() => () => {
        clearTimeout(active.current?.timer)
        clearTimeout(armTimer.current)
      }, [])
      React.useEffect(() => {
        if (disabled) { reset(); disarm() }
      }, [disabled])
      function start(press) {
        if (disabled || active.current) return
        disarm()
        press.timer = setTimeout(() => { reset(); void onDelete() }, 500)
        active.current = press
        setHolding(true)
      }
      function endPointer(event) {
        if (active.current?.pointer === event.pointerId) reset()
      }
      return h(React.Fragment, null, galleryButton(label, {
        className: 'dti-gallery-action dti-gallery-danger dti-gallery-hold-delete', disabled,
        title: (globalThis.__dshTavernT?.("imageCardGallery.6e04232a") ?? "按住半秒删除"), 'aria-describedby': hintId,
        'data-holding': holding ? '' : undefined, 'data-armed': armed ? '' : undefined,
        onPointerDown(event) {
          if (!event.isPrimary || event.button !== 0 || active.current) return
          keyboard.current = false
          event.currentTarget.setPointerCapture(event.pointerId)
          start({ pointer: event.pointerId, x: event.clientX, y: event.clientY })
        },
        onPointerMove(event) {
          const press = active.current
          if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 12) reset()
        },
        onPointerUp: endPointer, onPointerCancel: endPointer, onLostPointerCapture: endPointer,
        onContextMenu(event) { event.preventDefault() },
        onBlur() { reset(); disarm() },
        onKeyDown(event) {
          if (event.key === 'Escape') { reset(); disarm(); return }
          if (event.key !== ' ' && event.key !== 'Enter') return
          event.preventDefault()
          keyboard.current = true
          if (!event.repeat) start({ key: event.key })
        },
        onKeyUp(event) {
          if (event.key !== ' ' && event.key !== 'Enter') return
          event.preventDefault()
          if (active.current?.key === event.key) reset()
          keyboard.current = false
        },
        onClick(event) {
          event.stopPropagation()
          // Assistive technology can activate the button without a pointer or a held key.
          if (event.detail || keyboard.current) return
          if (armed) { disarm(); void onDelete(); return }
          setArmed(true)
          armTimer.current = setTimeout(disarm, 2500)
        },
      }, GALLERY_ICONS.delete),
      h('span', { id: hintId, role: 'status', className: 'dti-gallery-hold-hint' },
        armed ? (globalThis.__dshTavernT?.("imageCardGallery.10f14a76") ?? "再次激活确认删除") : (globalThis.__dshTavernT?.("imageCardGallery.6e04232a") ?? "按住半秒删除")))
    }

    function GalleryViewNavigation({ view, deleting, switchView }) {
      const nav = React.useRef(null)
      const [preview, setPreview] = React.useState('')
      const visible = GALLERY_VIEWS.some(([key]) => key === preview) ? preview : view
      React.useLayoutEffect(() => {
        const container = nav.current
        const buttons = Array.from(container.querySelectorAll('button[data-gallery-view]'))
        const option = buttons.find(button => button.dataset.galleryView === visible)
        if (!option) return
        container.style.setProperty('--dti-gallery-hover', String(GALLERY_VIEWS.findIndex(([key]) => key === visible)))
        const placeIndicator = () => {
          container.style.setProperty('--dti-gallery-x', option.offsetLeft + 'px')
          container.style.setProperty('--dti-gallery-y', option.offsetTop + 'px')
          container.style.setProperty('--dti-gallery-width', option.offsetWidth + 'px')
          container.style.setProperty('--dti-gallery-height', option.offsetHeight + 'px')
        }
        placeIndicator()
        const observer = new ResizeObserver(placeIndicator)
        observer.observe(container)
        buttons.forEach(button => observer.observe(button))
        return () => observer.disconnect()
      }, [view, visible])
      return h('div', {
        ref: nav, className: 'dti-gallery-views', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageCardGallery.3ae2de7c") ?? "画廊视图"),
        onPointerLeave: () => { setPreview(''); nav.current?.style.setProperty('--dti-gallery-hover', String(GALLERY_VIEWS.findIndex(([key]) => key === view))) },
      }, GALLERY_VIEWS.map(([key, label, icon]) => galleryButton(label, {
        key, 'data-gallery-view': key, 'aria-pressed': view === key, disabled: deleting,
        onPointerEnter: event => {
          if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
          setPreview(key)
          nav.current?.style.setProperty('--dti-gallery-hover', String(GALLERY_VIEWS.findIndex(([item]) => item === key)))
        },
        onClick: () => { setPreview(''); switchView(key) },
      }, GALLERY_ICONS[icon])))
    }

    function positionGalleryMenu(menu, trigger) {
      const button = trigger.getBoundingClientRect()
      const width = menu.offsetWidth
      const height = menu.offsetHeight
      const gap = 4
      const safe = 8
      const preferredLeft = getComputedStyle(trigger).direction === 'rtl' ? button.left : button.right - width
      const preferredTop = button.bottom + gap + height + safe <= window.innerHeight ? button.bottom + gap : button.top - gap - height
      const left = Math.max(safe, Math.min(preferredLeft, window.innerWidth - width - safe))
      const top = Math.max(safe, Math.min(preferredTop, window.innerHeight - height - safe))
      menu.style.setProperty('--dti-menu-left', left + 'px')
      menu.style.setProperty('--dti-menu-top', top + 'px')
      menu.dataset.positioned = ''
    }

    function GalleryTile({ entry, selecting, selected, onPreview, quickActions, actions }) {
      const id = React.useId()
      const trigger = React.useRef(null)
      const menuRef = React.useRef(null)
      const [revealed, reveal] = React.useState(false)
      const [failedImage, setFailedImage] = React.useState(null)
      const fallbackUsed = failedImage?.url === entry.url
      const thumbnail = fallbackUsed ? failedImage.fallback : entry.url || entry.fallbackUrl
      const popover = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype
      const fallback = popover && !(CSS.supports('position-area: block-end span-inline-start') && CSS.supports('position-try-fallbacks: flip-block'))
      const hasActions = actions.length > 0
      React.useLayoutEffect(() => {
        const menu = menuRef.current
        const toggle = trigger.current
        if (!popover || !menu || !toggle) return
        const tile = toggle.closest('article')
        const place = () => { if (menu.matches(':popover-open')) positionGalleryMenu(menu, toggle) }
        const stop = () => {
          if (!fallback) return
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
          tile?.removeEventListener('transitionend', place)
          delete menu.dataset.positioned
        }
        const onToggle = () => {
          if (!menu.matches(':popover-open')) { stop(); return }
          if (fallback) {
            place()
            window.addEventListener('resize', place)
            window.addEventListener('scroll', place, true)
            tile?.addEventListener('transitionend', place)
          }
          menu.querySelector('button:not([disabled])')?.focus({ preventScroll: true })
        }
        menu.addEventListener('toggle', onToggle)
        return () => { stop(); menu.removeEventListener('toggle', onToggle) }
      }, [fallback, hasActions, popover])
      const menuLabel = (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.6c14fa1e", { p0: entry.label }) : ('图片操作 ' + entry.label))
      const more = h('span', { 'aria-hidden': true }, '⋯')
      const menu = h('div', {
        className: 'dti-gallery-menu', role: 'group', 'aria-label': menuLabel,
        ...(popover ? { ref: menuRef, id, popover: 'auto', 'data-fallback': fallback || undefined } : {}),
      }, actions.map(action => galleryButton(action.label, {
        key: action.label,
        onClick: event => {
          const menu = event.currentTarget.parentElement
          if (popover) menu.hidePopover()
          else menu.parentElement.open = false
          trigger.current?.focus({ preventScroll: true })
          action.run()
        },
      }, GALLERY_ICONS[action.icon])))
      return h('article', {
        className: 'dti-gallery-tile', 'data-gallery-key': entry.readOnly ? undefined : entry.key,
        'data-play-job-id': entry.source === 'play' ? entry.id : undefined,
        'data-card-image': entry.source === 'card' || undefined,
        'data-selecting': selecting || undefined,
        'data-revealed': revealed || undefined,
        onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) reveal(false) },
      },
        h('button', {
          type: 'button', className: 'dti-gallery-preview', onClick: event => {
            if (entry.source !== 'card' && event.nativeEvent.pointerType === 'touch' && actions.length && !revealed) {
              event.currentTarget.focus({ preventScroll: true })
              reveal(true)
            } else onPreview(event)
          },
          'aria-label': (selecting ? (globalThis.__dshTavernT?.("regexLibrary.63b2603c") ?? "选择 ") : (globalThis.__dshTavernT?.("imageCardGallery.aeb90ba2") ?? "查看大图 ")) + entry.label,
          'aria-pressed': selecting ? selected : undefined,
          onContextMenu: actions.length ? event => { event.preventDefault(); trigger.current?.click() } : undefined,
        },
          thumbnail ? h('img', { key: thumbnail, src: thumbnail, alt: entry.alt || entry.label, loading: 'lazy', decoding: 'async',
            onError: () => setFailedImage({ url: entry.url, fallback: thumbnail === entry.fallbackUrl ? '' : entry.fallbackUrl }) })
            : h('span', { className: 'dti-gallery-missing' }, (globalThis.__dshTavernT?.("imageCardGallery.997b964d") ?? "图片暂不可用")),
          selecting ? h('span', { className: 'dti-gallery-check', 'aria-hidden': true }, selected ? '✓' : '') : null),
        selecting ? null : h('footer', { className: 'dti-gallery-tile-footer' },
          h('div', { className: 'dti-gallery-title' },
            h('span', { className: 'dti-gallery-caption', title: entry.captionTitle || entry.caption }, entry.caption),
            entry.meta ? h('span', { className: 'dti-gallery-caption-meta' }, entry.meta) : null),
          actions.length ? h('div', { className: 'dti-gallery-card-actions' },
            quickActions,
            h('div', { className: 'dti-gallery-action-set' }, popover
              ? h(React.Fragment, null, galleryButton(menuLabel, { ref: trigger, popoverTarget: id, title: (globalThis.__dshTavernT?.("common.d71a4f50") ?? "图片操作") }, more), menu)
              : h('details', null, h('summary', { ref: trigger, className: 'dti-gallery-action', 'aria-label': menuLabel, title: (globalThis.__dshTavernT?.("common.d71a4f50") ?? "图片操作") }, more), menu))) : null),
      )
    }

    /** 收藏跨两个来源，旧记录仍按既有的回收标记过滤。 */
    function galleryVisible(view) {
      return item => Boolean(item) && !item.trashedAt && (view !== 'favorite' || item.favorite === true)
    }
    /** 画廊要用的 tavernUi：取不到就退化成会话短码，不能让整页白屏。 */
    function galleryTavernUi() {
      try { const ui = cardGalleryCtx?.get?.('tavernUi'); if (ui) return ui } catch { /* 没声明依赖的服务会当场抛 */ }
      return typeof tavernUiService === 'object' && tavernUiService ? tavernUiService : null
    }
    function GalleryPanel({ revision = 0, onEditImage } = {}) {
      const [view, setView] = useState('play')
      // null = 这份来源还没拉到；空数组 = 拉到了但没有图。
      const [jobs, setJobs] = useState(null)
      const [cards, setCards] = useState(null)
      const [legacy, setLegacy] = useState([])
      const [games, setGames] = useState({})
      const [cardScope, setCardScope] = useState('')
      const [conversationScope, setConversationScope] = useState('')
      const [note, setNote] = useState((globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))
      const [tick, setTick] = useState(0)
      const [select, setSelect] = useState(false)
      const [picked, setPicked] = useState({})
      const [prompt, setPrompt] = useState(null)
      const [deleting, setDeleting] = useState(false)
      const [deleteNote, setDeleteNote] = useState('')
      const [exporting, setExporting] = useState(null)
      const deleteBusy = React.useRef(false)
      const promptDialog = React.useRef(null)
      const promptOpen = prompt !== null
      React.useLayoutEffect(() => {
        const dialog = promptDialog.current
        if (!dialog) return
        dialog.showModal()
        return () => dialog.close()
      }, [promptOpen])

      const visible = galleryVisible(view)

      // 游玩来源由服务端先筛收藏，前端同样应用筛选规则。
      React.useEffect(() => {
        if (view === 'card') return undefined
        let alive = true
        setNote((globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))
        jsonFetch(BASE + '/history?source=play&view=gallery&gallery=' + (view === 'favorite' ? 'favorite' : '')).then(result => {
          if (!alive) return
          const list = Array.isArray(result?.jobs) ? result.jobs : []
          setJobs(list)
          setNote(current => current === '读取中…' ? '' : current)
          reportHost('history-ok', { jobs: list.length })
        }, error => {
          if (!alive) return
          setJobs([])
          setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.e362edb7", { p0: error?.message ?? error }) : ('读不到：' + (error?.message ?? error))))
          reportHost('history-fail', {
            name: String(error?.name ?? ''),
            msg: String(error?.message ?? error),
            stack: String(error?.stack ?? '').slice(0, 400),
            url: BASE + '/history?source=play',
          })
        })
        return () => { alive = false }
      }, [view, tick, revision])

      // 卡片来源由工作台的画廊接口提供。
      React.useEffect(() => {
        if (view === 'play') return undefined
        let alive = true
        setNote((globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))
        jsonFetch(CARD_GALLERY_API + '/gallery').then(value => {
          if (!alive) return
          setCards(Array.isArray(value?.items) ? value.items : [])
          setNote(current => current === '读取中…' ? '' : current)
        }, error => {
          if (!alive) return
          setCards([])
          setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.e33b7266", { p0: error?.message ?? error }) : ('读不到卡片画廊：' + (error?.message ?? error))))
        })
        return () => { alive = false }
      }, [view, tick, revision])

      // Tavern 自带生图画的旧图，只读，只在游玩画廊出现。
      React.useEffect(() => {
        if (view !== 'play') { setLegacy([]); return undefined }
        const service = galleryTavernUi()
        if (!service || typeof service.listIllustrations !== 'function') { setLegacy([]); return undefined }
        let alive = true
        service.listIllustrations().then(items => { if (alive) setLegacy(Array.isArray(items) ? items : []) }, () => { if (alive) setLegacy([]) })
        return () => { alive = false }
      }, [view, tick, revision])

      // 按局 / 按会话查标题，两个来源共用同一个查询。
      const gameIds = JSON.stringify([...new Set([
        ...(jobs ?? []).map(job => job.gameId),
        ...(cards ?? []).map(item => item.session),
        ...legacy.map(item => item.gameId),
      ].filter(Boolean))].sort())
      React.useEffect(() => {
        const ids = JSON.parse(gameIds)
        if (!ids.length) return undefined
        const service = galleryTavernUi()
        if (!service || typeof service.getGames !== 'function') return undefined
        let alive = true
        const requests = []
        for (let start = 0; start < ids.length; start += 500) requests.push(service.getGames(ids.slice(start, start + 500)))
        Promise.allSettled(requests).then(results => {
          if (!alive) return
          const found = results.filter(result => result.status === 'fulfilled').map(result => result.value || {})
          setGames(previous => Object.assign({}, previous, ...found))
        })
        return () => { alive = false }
      }, [gameIds])

      // 每个视图只认自己的来源：卡片画廊里不该混进游玩图，反之亦然。
      const playEntries = (view === 'card' ? [] : (jobs ?? []).filter(job => job && job.hasImage && visible(job)
        && (job.source === 'play' || job.source !== 'card' && job.label !== '卡片工作台')))
        .map(job => ({
          key: 'play:' + job.id, source: 'play', id: job.id, job,
          url: galleryImageUrl(job.id),
          label: job.label || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名"),
          alt: job.label || (globalThis.__dshTavernT?.("imageCardGallery.611a6500") ?? "图"),
          caption: job.label || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名"),
          meta: job.size,
          captionTitle: '',
          favorite: job.favorite === true,
          at: Number(job.completedAt || job.createdAt) || 0,
          scopeKey: 'play:' + (job.gameId || ''),
          readOnly: false,
        }))
      const cardEntries = (view === 'play' ? [] : (cards ?? []).filter(item => item && item.id && visible(item))).map(item => {
        const label = [item.preset || (globalThis.__dshTavernT?.("common.f0a4b83e") ?? "默认画风"), item.size].filter(Boolean).join(' · ')
        return {
          key: 'card:' + item.id, source: 'card', id: item.id, item,
          url: cardGalleryImageSource(item.url),
          fallbackUrl: item.jobId || /^card-[a-f0-9-]{36}$/i.test(item.id) ? galleryImageUrl(item.jobId || item.id) : '',
          label,
          alt: label,
          caption: item.preset || (globalThis.__dshTavernT?.("common.f0a4b83e") ?? "默认画风"),
          meta: item.size,
          captionTitle: [item.preset || (globalThis.__dshTavernT?.("common.f0a4b83e") ?? "默认画风"), item.channel, item.size, Number.isSafeInteger(item.seed) ? 'Seed ' + item.seed : ''].filter(Boolean).join(' · '),
          favorite: item.favorite === true,
          at: Number(item.at) || 0,
          scopeKey: 'card:' + (item.session || ''),
          readOnly: false,
        }
      })
      const legacyEntries = (view === 'play' ? legacy : []).map(item => ({
        key: 'legacy:' + item.url, source: 'legacy', id: String(item.url),
        url: item.url,
        label: item.description || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"),
        alt: item.description || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"),
        caption: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.c1dc0bd4", { p0: item.turn }) : ('第 ' + item.turn + ' 轮 · 早期插图')),
        captionTitle: item.description || '',
        favorite: false,
        at: Number(item.createdAt) || 0,
        scopeKey: item.gameId ? 'play:' + item.gameId : 'legacy:' + (item.gameTitle || ''),
        legacyTitle: item.gameTitle || '',
        gameDeleted: item.gameDeleted === true,
        readOnly: true,
      }))
      const entries = [...playEntries, ...legacyEntries, ...cardEntries].sort((a, b) => b.at - a.at)

      // 筛选项按最近图片排序，同一对话可以横跨多个来源。
      const scopes = new Map()
      for (const entry of entries) {
        if (!scopes.has(entry.scopeKey)) {
          const separator = entry.scopeKey.indexOf(':')
          const source = entry.scopeKey.slice(0, separator)
          const session = source === 'legacy' ? '' : entry.scopeKey.slice(separator + 1)
          const metadata = games[session]
          const cardName = typeof metadata === 'object' ? metadata?.cardName : ''
          const cardPath = typeof metadata === 'object' ? metadata?.cardPath : ''
          const cardKey = cardPath ? 'path:' + cardPath : cardName ? 'name:' + cardName : 'unbound'
          scopes.set(entry.scopeKey, {
            cardKey,
            cardName: cardName || (cardPath ? (globalThis.__dshTavernT?.("common.1e0561cb") ?? "未命名卡片") : (globalThis.__dshTavernT?.("imageCardGallery.df4450d6") ?? "未归属卡片")),
            conversationKey: session ? 'session:' + session : entry.scopeKey,
            title: (typeof metadata === 'string' ? metadata : metadata?.title || metadata?.name) || '',
            fallbackTitle: source === 'card'
              ? (session ? (globalThis.__dshTavernT?.("imageCardGallery.96184c5c") ?? "未命名工作台会话") : (globalThis.__dshTavernT?.("imageCardGallery.e6e5a8e5") ?? "未归属会话"))
              : session ? (globalThis.__dshTavernT?.("imageCardGallery.798796a9") ?? "未找到对话") : source === 'legacy' ? (globalThis.__dshTavernT?.("imageCardGallery.e841f79d") ?? "早期插图") : (globalThis.__dshTavernT?.("imageCardGallery.170d6b60") ?? "未归属对话"),
          })
        }
        const scope = scopes.get(entry.scopeKey)
        if (entry.legacyTitle && !scope.title) scope.title = entry.legacyTitle
        if (entry.gameDeleted) scope.deleted = true
      }
      const cardOptions = new Map(Array.from(scopes.values(), scope => [scope.cardKey, scope.cardName]))
      const selectedCard = cardOptions.has(cardScope) ? cardScope : ''
      const cardScopes = [...scopes.values()].filter(scope => !selectedCard || scope.cardKey === selectedCard)
      const conversationOptions = new Map(cardScopes.map(scope => [
        scope.conversationKey, (scope.title || scope.fallbackTitle) + (scope.deleted ? (globalThis.__dshTavernT?.("imageCardGallery.becd43c3") ?? "（已删除）") : ''),
      ]))
      const selectedConversation = conversationOptions.has(conversationScope) ? conversationScope : ''
      const flat = entries.filter(entry => {
        const scope = scopes.get(entry.scopeKey)
        return (!selectedCard || scope.cardKey === selectedCard) &&
          (!selectedConversation || scope.conversationKey === selectedConversation)
      })

      function resetResultSelection() {
        setSelect(false); setPicked({}); setDeleteNote('')
        setPrompt(null)
      }
      const switchView = next => {
        if (next === view) return
        setView(next)
        setCardScope(''); setConversationScope('')
        resetResultSelection()
        setExporting(null)
        setNote((globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))
      }

      function preview(entry, trigger) {
        if (!flat.length) return
        const images = flat.map(item => ({ url: item.url || item.fallbackUrl, alt: item.alt || item.label,
          key: item.key, fallbackUrl: item.url ? item.fallbackUrl : undefined }))
        const index = entry ? Math.max(0, flat.findIndex(item => item.key === entry.key)) : 0
        const title = GALLERY_VIEWS.find(([key]) => key === view)?.[1] || (globalThis.__dshTavernT?.("common.feabb054") ?? "图片预览")
        const source = trigger?.querySelector('img')
        const fallback = images[index]?.fallbackUrl
        if (source?.naturalWidth && fallback && (fallback === source.currentSrc || fallback === source.getAttribute('src'))) {
          images[index] = { ...images[index], url: source.currentSrc, fallbackUrl: undefined }
        }
        openImageOverlay?.({ open: true, images, note: title, gallery: true, index, source,
          key: entry?.key, launchBox: source?.getBoundingClientRect() })
      }

      function openInEditor(entry) {
        if (typeof onEditImage !== 'function') return
        onEditImage(entry)
      }

      async function readPrompt(entry, field) {
        if (entry.source === 'legacy') return ''
        const negative = field === 'negative'
        const keys = negative ? ['submittedNegative', 'negative'] : ['submittedPrompt', 'positive', 'prompt', 'rawPrompt']
        const readJob = async id => (await jsonFetch(BASE + '/jobs?id=' + encodeURIComponent(id), { cache: 'no-store' })).job
        let detail = entry.job
        let base
        if (entry.source === 'card') {
          base = entry.item?.[negative ? 'negative' : 'prompt']
          const jobId = entry.item?.jobId
          if (jobId) {
            try { detail = await readJob(jobId) } catch { /* 底图仍可读取画廊保存的提示词。 */ }
          }
        } else if (!keys.some(key => typeof detail?.[key] === 'string')) {
          detail = await readJob(entry.id)
          if (!detail) throw new Error((globalThis.__dshTavernT?.("imageCardGallery.5d9cca36") ?? "没有找到这张图的记录"))
        }
        base ??= keys.map(key => detail?.[key]).find(value => typeof value === 'string')
        const characters = Array.isArray(detail?.submittedCharacters) ? detail.submittedCharacters : []
        const roles = characters.map((character, index) => {
          const text = character?.[negative ? 'uc' : 'prompt']
          if (!text) return ''
          return (globalThis.__dshTavernT?.("imageCardGallery.7583a27c") ?? "角色 ") + (index + 1) + (character.centers ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.9804f975", { p0: character.centers }) : ('（位置 ' + character.centers + '）')) : '') + '\n' + text
        }).filter(Boolean)
        return [base, ...roles].filter(Boolean).join('\n\n')
      }

      async function showPrompt(entry, field) {
        setPrompt({ key: entry.key, field, text: '', loading: true, note: '' })
        try {
          const text = await readPrompt(entry, field)
          setPrompt(current => current?.key === entry.key && current.field === field ? { ...current, text, loading: false } : current)
        } catch (error) {
          setPrompt(current => current?.key === entry.key && current.field === field ? { ...current, loading: false, note: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: error?.message ?? error }) : ('读取失败：' + (error?.message ?? error))) } : current)
        }
      }

      async function copyPrompt() {
        const current = prompt
        if (!current?.text) return
        try {
          await navigator.clipboard.writeText(current.text)
          setPrompt(value => value === current ? { ...value, note: (globalThis.__dshTavernT?.("imageCardGallery.b4bb057c") ?? "已复制完整提示词") } : value)
        } catch {
          setPrompt(value => value === current ? { ...value, note: (globalThis.__dshTavernT?.("imageCardGallery.06f128b3") ?? "复制失败，请选中下方内容手动复制") } : value)
        }
      }

      function absorb(entry, updated) {
        if (!updated) return
        if (entry.source === 'card') setCards(list => list && list.map(item => item.id === entry.id ? { ...item, ...updated } : item).filter(visible))
        else setJobs(list => list && list.map(job => job.id === entry.id ? { ...job, ...updated } : job).filter(visible))
      }

      async function updateEntry(entry, operation) {
        try {
          const response = entry.source === 'card'
            ? await jsonFetch(CARD_GALLERY_API + '/gallery-item', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ id: entry.id, operation }),
            })
            : await jsonFetch(BASE + '/gallery-item', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ id: entry.id, operation }),
            })
          const updated = entry.source === 'card' ? response?.item : response?.job
          if (!updated) throw new Error((globalThis.__dshTavernT?.("imageCardGallery.e62d17e0") ?? "未收到画廊操作结果"))
          absorb(entry, updated)
          return true
        } catch (error) {
          showToast?.((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.2067f300", { p0: error?.message ?? error }) : ('画廊操作失败：' + (error?.message ?? error))), 'fail')
          return false
        }
      }

      const pickedEntries = () => flat.filter(entry => picked[entry.key] && !entry.readOnly)

      // 导出：两档来源各用自己的地址，选中几张就存几张。
      async function exportEntries(targets) {
        if (!targets.length || exporting?.busy) return
        setExporting({ busy: true, note: (globalThis.__dshTavernT?.("transfer.91783c47") ?? "正在准备导出…") })
        try {
          const saver = await createGalleryImageSaver()
          const failed = []
          const action = saver.directory ? (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存") : (globalThis.__dshTavernT?.("imageCardGallery.190fc6b0") ?? "发起下载")
          for (const [index, entry] of targets.entries()) {
            setExporting({ busy: true, note: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.7c03800e", { p0: action, p1: index + 1, p2: targets.length }) : ('正在' + action + '第 ' + (index + 1) + ' / ' + targets.length + ' 张图片…')) })
            try { await saver.save({ url: entry.url, label: entry.label }) } catch (error) { failed.push({ entry, reason: error?.message ?? String(error) }) }
          }
          const count = targets.length - failed.length
          const completed = saver.directory ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.41ea8783", { p0: count }) : ('已保存 ' + count + ' 张图片')) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.02b65882", { p0: count }) : ('已发起 ' + count + ' 张图片的下载'))
          const failure = failed.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.a874fb29", { p0: failed.length }) : ('，' + failed.length + ' 张失败')) : ''
          const hint = !saver.directory && count ? (globalThis.__dshTavernT?.("imageCardGallery.dc622c39") ?? "。请在浏览器下载列表查看，如有提示请允许多文件下载。") : ''
          setExporting({ note: completed + failure + hint, failed })
        } catch (error) {
          if (error?.name === 'AbortError') setExporting(current => ({ ...current, busy: false, note: (globalThis.__dshTavernT?.("imageCardGallery.c8feb7b4") ?? "已取消导出") }))
          else setExporting({ note: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6bf67c5f", { p0: error?.message ?? error }) : ('导出失败：' + (error?.message ?? error))) })
        }
      }

      async function deleteEntries(targets) {
        if (!targets.length || deleteBusy.current) return
        deleteBusy.current = true
        setDeleting(true)
        setDeleteNote('')
        let removed = 0
        const failures = []
        try {
          const sources = [['play', BASE, setJobs], ['card', CARD_GALLERY_API, setCards]]
          for (const [source, base, setEntries] of sources) {
            const ids = targets.filter(entry => entry.source === source).map(entry => entry.id)
            if (!ids.length) continue
            try {
              const response = await jsonFetch(base + '/gallery-delete', {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ids, direct: true }),
              })
              if (!Array.isArray(response?.deleted)) throw new Error((globalThis.__dshTavernT?.("imageCardGallery.c3b85af0") ?? "未收到删除结果"))
              const deleted = new Set(response.deleted)
              removed += deleted.size
              setEntries(list => list && list.filter(entry => !deleted.has(entry.id)))
              for (const failure of response.failed || []) failures.push(String(failure?.error || (globalThis.__dshTavernT?.("imageCardGallery.72250c59") ?? "删除失败")))
            } catch (error) {
              for (let i = 0; i < ids.length; i++) failures.push(String(error?.message ?? error))
            }
          }
          setPicked({})
          setDeleteNote((globalThis.__dshTavernT?.("common.782de216") ?? "已删除 ") + removed + (globalThis.__dshTavernT?.("imageCardGallery.957b8360") ?? " 张图") + (failures.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.3e127a91", { p0: failures.length, p1: failures[0] }) : ('，' + failures.length + ' 张删除失败：' + failures[0])) : ''))
        } finally {
          setTick(n => n + 1)
          deleteBusy.current = false
          setDeleting(false)
        }
      }


      function tile(entry) {
        const selected = Boolean(picked[entry.key])
        const selecting = select && !entry.readOnly
        const actions = []
        const action = (label, icon, run) => actions.push({ label: label + ' ' + entry.label, icon, run })
        const quickActions = []
        if (!select && !entry.readOnly) {
          action((globalThis.__dshTavernT?.("common.896a3987") ?? "查看提示词"), 'prompt', () => showPrompt(entry, 'positive'))
          if (entry.source === 'play' && typeof openEditorFor === 'function') {
            action((globalThis.__dshTavernT?.("common.db67c7a8") ?? "改提示词重画"), 'redraw', () => openEditorFor(entry.id, entry.label))
          }
          if (typeof onEditImage === 'function') action((globalThis.__dshTavernT?.("imageCardGallery.c66962a2") ?? "图生图"), 'imageEdit', () => openInEditor(entry))
          const favoriteLabel = entry.favorite ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏")
          quickActions.push(galleryButton(favoriteLabel + ' ' + entry.label, {
            key: 'favorite', title: favoriteLabel, 'aria-pressed': entry.favorite,
            onClick: () => updateEntry(entry, entry.favorite ? 'unfavorite' : 'favorite'),
          }, GALLERY_ICONS.heart))
          quickActions.push(h(GalleryHoldDelete, { key: 'delete', label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptCardUpdate.05cefdc5", { p0: entry.label }) : ('删除 ' + entry.label)),
            disabled: deleting, onDelete: () => deleteEntries([entry]) }))
        }
        return h(GalleryTile, {
          key: entry.key, entry, selecting, selected, quickActions, actions,
          onPreview: event => selecting
            ? setPicked(current => ({ ...current, [entry.key]: !current[entry.key] }))
            : preview(entry, event.currentTarget),
        })
      }

      const title = flat.length + (globalThis.__dshTavernT?.("imageCardGallery.5d8bb925") ?? " 张图片") + (legacyEntries.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.a6da5b33", { p0: legacyEntries.length }) : (' · 早期插图 ' + legacyEntries.length + ' 张')) : '')
      const pickedCount = pickedEntries().length
      // 只有当前视图的来源会影响加载状态。
      const loading = view === 'card' ? cards === null : view === 'play' ? jobs === null : jobs === null || cards === null
      const promptEntry = prompt ? flat.find(entry => entry.key === prompt.key) : null

      return h('section', {
        'aria-label': (globalThis.__dshTavernT?.("imageCardGallery.d7d8862a") ?? "图片画廊"), className: 'dti-gallery',
      },
        h('style', null, GALLERY_CSS),
        h('div', { className: 'dti-gallery-header' },
          h(GalleryViewNavigation, { view, deleting, switchView }),
          h('div', { className: 'dti-gallery-tools' },
            h('div', { className: 'dti-gallery-actions', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageCardGallery.10ee8e68") ?? "画廊操作") },
            galleryButton((globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"), {
              'data-gallery-action': 'refresh', disabled: loading && !flat.length,
              onClick: () => { setNote((globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…")); setTick(n => n + 1) },
            }, GALLERY_ICONS.refresh),
            galleryButton((globalThis.__dshTavernT?.("imageCardGallery.295a2159") ?? "浏览全部"), { 'data-gallery-action': 'preview-all', onClick: () => preview(), disabled: !flat.length }, GALLERY_ICONS.preview),
            galleryButton(select ? (globalThis.__dshTavernT?.("imageCardGallery.7bc539e0") ?? "退出批量") : (globalThis.__dshTavernT?.("imageCardGallery.3f7bfda7") ?? "批量选择"), {
              'data-gallery-action': 'select', disabled: deleting, 'aria-pressed': select,
              onClick: () => { setSelect(value => !value); setPicked({}); setPrompt(null) },
            }, select ? GALLERY_ICONS.exit : GALLERY_ICONS.select)))),
        h('div', { className: 'dti-library-filters', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageCardGallery.2c112fff") ?? "画廊筛选") },
          h(LibraryFilter, { label: (globalThis.__dshTavernT?.("common.46b64b21") ?? "卡片") },
            h('select', { value: selectedCard, disabled: deleting || !cardOptions.size, onChange: event => {
              setCardScope(event.target.value)
              setConversationScope('')
              resetResultSelection()
            } },
              h('option', { value: '' }, (globalThis.__dshTavernT?.("common.2bc64bb8") ?? "全部卡片")),
              [...cardOptions].sort((a, b) => (a[0] === 'unbound') - (b[0] === 'unbound') || a[1].localeCompare(b[1], 'zh'))
                .map(([key, label]) => h('option', { key, value: key }, label)))),
          h(LibraryFilter, { label: (globalThis.__dshTavernT?.("viewTabs.00d4cbaf") ?? "对话") },
            h('select', { value: selectedConversation, disabled: deleting || !conversationOptions.size, onChange: event => {
              setConversationScope(event.target.value)
              resetResultSelection()
            } },
              h('option', { value: '' }, (globalThis.__dshTavernT?.("imageCardGallery.01c43cc6") ?? "全部对话")),
              [...conversationOptions].map(([key, label]) => h('option', { key, value: key }, label))))),
        select ? h('div', { className: 'dti-gallery-batch', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("common.eae7c2c8") ?? "批量操作") },
          galleryButton((globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选"), { onClick: () => setPicked(Object.fromEntries(flat.filter(entry => !entry.readOnly).map(entry => [entry.key, true]))) }, GALLERY_ICONS.select),
          galleryButton((globalThis.__dshTavernT?.("common.78fe5b03") ?? "取消全选"), { onClick: () => setPicked({}) }, GALLERY_ICONS.deselect),
          galleryButton((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.2542684c", { p0: pickedCount }) : ('导出选中图片（' + pickedCount + '）')), {
            disabled: deleting || Boolean(exporting?.busy) || !pickedCount, onClick: () => void exportEntries(pickedEntries()),
          }, GALLERY_ICONS.download),
          h(GalleryHoldDelete, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageCardGallery.7ab00fce", { p0: pickedCount }) : ('删除（' + pickedCount + '）')), disabled: deleting || !pickedCount,
            onDelete: () => deleteEntries(pickedEntries()) }),
          h('output', { 'aria-label': (globalThis.__dshTavernT?.("imageCardGallery.e778ee26") ?? "已选图片数") }, pickedCount)) : null,
        h('p', { className: 'dti-gallery-summary', 'data-gallery-title': '' }, loading && !flat.length ? '' : title),
        note ? h('p', { role: 'status', className: 'dti-gallery-status' }, note) : null,
        prompt ? h('dialog', {
          ref: promptDialog, className: 'dti-gallery-prompt', 'aria-label': (globalThis.__dshTavernT?.("imageCardGallery.6e38e4f7") ?? "图片提示词详情"),
          onCancel: event => { event.preventDefault(); setPrompt(null) },
        },
          h('h3', { style: { fontSize: 14, margin: '0 0 6px' } }, (globalThis.__dshTavernT?.("imageCardGallery.d380ee04") ?? "图片提示词")),
          h('div', { className: 'dti-gallery-prompt-bar' },
            h('div', { className: 'dti-gallery-filters', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageCardGallery.f2abe097") ?? "提示词类型") },
              galleryButton((globalThis.__dshTavernT?.("common.dee4af59") ?? "正面提示词"), { 'aria-pressed': prompt.field === 'positive', disabled: !promptEntry, onClick: () => showPrompt(promptEntry, 'positive') }),
              galleryButton((globalThis.__dshTavernT?.("common.0abf4d86") ?? "负面提示词"), { 'aria-pressed': prompt.field === 'negative', disabled: !promptEntry, onClick: () => showPrompt(promptEntry, 'negative') })),
            galleryButton((globalThis.__dshTavernT?.("imageCardGallery.05b62e90") ?? "关闭提示词"), { onClick: () => setPrompt(null) }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))),
          prompt.loading ? h('p', { role: 'status', className: 'dti-gallery-status' }, (globalThis.__dshTavernT?.("common.e15da665") ?? "正在读取提示词…"))
            : prompt.text ? h(React.Fragment, null,
              h('textarea', { 'aria-label': prompt.field === 'negative' ? (globalThis.__dshTavernT?.("imageCardGallery.957efa51") ?? "完整负面提示词") : (globalThis.__dshTavernT?.("imageCardGallery.5810fc2f") ?? "完整正面提示词"), readOnly: true, value: prompt.text, style: promptArea(140) }),
              galleryButton((globalThis.__dshTavernT?.("imageCardGallery.ead2e1b4") ?? "复制完整内容"), { style: { marginTop: 4 }, onClick: copyPrompt }))
              : !prompt.note ? h('p', { role: 'status', className: 'dti-gallery-status' }, prompt.field === 'negative' ? (globalThis.__dshTavernT?.("imageCardGallery.f6633748") ?? "这张图没有记录负面提示词") : (globalThis.__dshTavernT?.("imageCardGallery.211939c4") ?? "这张图没有记录正面提示词")) : null,
          prompt.note ? h('p', { role: 'status', className: 'dti-gallery-status' }, prompt.note) : null) : null,
        exporting ? h('div', { style: { fontSize: 12 } },
          h('p', { role: 'status', style: { margin: 0 } }, exporting.note),
          exporting.failed?.length ? h(React.Fragment, null,
            h('ul', { style: { margin: '4px 0 0 18px', padding: 0 } }, exporting.failed.map(item => h('li', { key: item.entry.key }, (item.entry.label || item.entry.id) + '：' + item.reason))),
            h('button', { type: 'button', style: { ...buttonStyle, marginTop: 4 }, disabled: Boolean(exporting.busy) || deleting, onClick: () => void exportEntries(exporting.failed.map(item => item.entry)) }, (globalThis.__dshTavernT?.("imageCardGallery.5fefadf5") ?? "重试失败项"))) : null) : null,
        deleteNote ? h('p', { role: 'status', style: { fontSize: 12, margin: 0 } }, deleteNote) : null,
        flat.length ? h(ProgressiveMasonry, { key: JSON.stringify([view, selectedCard, selectedConversation]), items: flat,
          render: entries => h(MasonryGrid, { pressure: true }, entries.map(tile)) })
          : note ? null : h('p', { className: 'dti-gallery-status' },
            view === 'favorite' ? (globalThis.__dshTavernT?.("imageCardGallery.4af36e11") ?? "还没有收藏的图片") : (globalThis.__dshTavernT?.("imageCardGallery.f85b4b9b") ?? "还没有图片。让 Agent 出一张就会出现在这里。")),
      )
    }
