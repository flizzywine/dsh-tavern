    const S = {
      surface: { background: 'transparent', color: 'var(--dsw-alias-label-primary)' },
      row: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' },
      label: { fontSize: '13px', color: 'var(--dsw-alias-label-secondary)', minWidth: '92px' },
      input: { backgroundColor: 'var(--dsw-specific-input-major)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px', padding: '7px 10px', fontSize: '13px', lineHeight: '18px' },
      card: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '10px', padding: '12px 14px', margin: '10px 0', background: 'color-mix(in srgb, var(--dsw-alias-label-tertiary) 2%, transparent)' },
      tab: (on) => ({ padding: '5px 13px', borderRadius: '8px', border: '1px solid ' + (on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)'), background: on ? 'color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent)' : 'color-mix(in srgb, var(--dsw-alias-label-tertiary) 4%, transparent)', color: on ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)', cursor: 'pointer', fontSize: '13px' }),
      badge: (ok) => ({ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)', marginRight: '6px' }),
    }

    function settingSummary(caption, value) {
      return h('summary', null, h('span', { className: 'dti-setting-caption' }, caption),
        value ? h('span', { className: 'dti-setting-value dti-pill', 'data-muted': /^(未|已关闭|暂无|0(?:\s|项|条|个))/.test(value) || undefined, title: value }, value) : null,
        settingChevron())
    }

    function settingChevron() {
      return h('svg', { className: 'dti-chevron', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'm6 4 4 4-4 4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function PlannerImageCount({ count, save }) {
      const [draft, setDraft] = React.useState(null)
      const [invalid, setInvalid] = React.useState(false)
      const input = React.useRef(null)
      const pending = React.useRef(null)
      const timer = React.useRef(0)
      const wheel = React.useRef(null)
      const motion = React.useRef(null)

      function edit(value) {
        const entry = { value }
        pending.current = entry
        setDraft(entry)
        setInvalid(false)
        return entry
      }

      function persist(entry) {
        const value = Number(entry.value)
        if (entry.value === '' || !Number.isInteger(value) || value < 1 || value > MAX_PLANNER_IMAGE_COUNT) {
          setInvalid(true)
          if (pending.current === entry) { pending.current = null; setDraft(null) }
          return
        }
        void save(current => (current.plannerCount || 3) === value ? null : { plannerCount: value }).then(() => {
          if (pending.current === entry) { pending.current = null; setDraft(null) }
        })
      }

      wheel.current = event => {
        if (!event.deltaY || event.ctrlKey || event.metaKey || !event.cancelable) return
        event.preventDefault()
        const direction = event.deltaY < 0 ? 1 : -1
        const previous = Number(pending.current?.value) || count
        const next = Math.max(1, Math.min(MAX_PLANNER_IMAGE_COUNT, previous + direction))
        if (next === previous) return
        const entry = edit(String(next))
        clearTimeout(timer.current)
        timer.current = setTimeout(() => { timer.current = 0; persist(entry) }, 180)
        if (document.documentElement?.getAttribute('data-dsh-motion') !== 'reduced') {
          motion.current?.cancel()
          motion.current = event.currentTarget.animate([
            { transform: 'translateY(' + -direction * 2 + 'px)' },
            { transform: 'translateY(' + direction + 'px)' },
            { transform: 'translateY(0)' },
          ], { duration: 165, easing: 'ease-out' })
        }
      }

      React.useEffect(() => {
        const element = input.current
        const change = event => wheel.current(event)
        element.addEventListener('wheel', change, { passive: false })
        return () => {
          element.removeEventListener('wheel', change)
          motion.current?.cancel()
        }
      }, [])

      return h('label', { className: 'dti-overview-row' },
        h('span', { className: 'dti-overview-label' }, (globalThis.__dshTavernT?.("imageSettingsFields.e5bc2b18") ?? "每轮张数")),
        h('span', { className: 'dti-count-control' },
          h('input', {
            ref: input, 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.e5bc2b18") ?? "每轮张数"), type: 'number', inputMode: 'numeric', min: 1, max: MAX_PLANNER_IMAGE_COUNT, step: 1, required: true,
            title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.3dbdf4c1", { p0: MAX_PLANNER_IMAGE_COUNT }) : ('滚动或输入 1–' + MAX_PLANNER_IMAGE_COUNT + ' 张')), className: 'dti-control',
            value: draft?.value ?? count,
            onChange: event => { clearTimeout(timer.current); timer.current = 0; edit(event.currentTarget.value) },
            onKeyDown: event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.currentTarget.blur()
            },
            onBlur: () => {
              clearTimeout(timer.current)
              timer.current = 0
              if (pending.current) persist(pending.current)
            },
          }),
          h('span', { 'aria-hidden': true }, (globalThis.__dshTavernT?.("assetPackCatalogueUi.9273cc90") ?? "张"))),
        invalid ? h('span', { className: 'dti-count-note', role: 'status' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.8340a540", { p0: MAX_PLANNER_IMAGE_COUNT }) : ('请输入 1–' + MAX_PLANNER_IMAGE_COUNT + ' 的整数。'))) : null)
    }

    function ImagePowerSwitch({ checked, disabled, onChange }) {
      const gesture = React.useRef(null)
      const swallowClick = React.useRef(false)
      function start(event) {
        if (disabled || !event.isPrimary || event.button !== 0) return
        const button = event.currentTarget
        const travel = Number.parseFloat(getComputedStyle(button).getPropertyValue('--dti-power-travel'))
        swallowClick.current = false
        gesture.current = { id: event.pointerId, x: event.clientX, travel, start: checked ? travel : 0, moved: false }
        button.setPointerCapture(event.pointerId)
        button.dataset.pressing = ''
      }
      function move(event) {
        const drag = gesture.current
        if (drag?.id !== event.pointerId) return
        const delta = event.clientX - drag.x
        if (Math.abs(delta) > 3) drag.moved = true
        if (!drag.moved) return
        const button = event.currentTarget
        const position = Math.max(0, Math.min(drag.travel, drag.start + delta))
        button.dataset.dragging = ''
        button.style.setProperty('--dti-power-x', position + 'px')
        button.style.setProperty('--dti-power-fill', String(position / drag.travel))
      }
      function end(event, commit) {
        const drag = gesture.current
        if (drag?.id !== event.pointerId) return
        const button = event.currentTarget
        gesture.current = null
        delete button.dataset.pressing
        delete button.dataset.dragging
        button.style.removeProperty('--dti-power-x')
        button.style.removeProperty('--dti-power-fill')
        swallowClick.current = drag.moved || !commit
        if (commit && drag.moved) {
          const next = drag.start + event.clientX - drag.x >= drag.travel / 2
          if (next !== checked) onChange(next)
        }
      }
      return h('button', { type: 'button', role: 'switch', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.6e1d45e4") ?? "生图插件总开关"), 'aria-checked': checked,
        disabled, className: 'dti-power', onPointerDown: start, onPointerMove: move,
        onPointerUp: event => end(event, true), onPointerCancel: event => end(event, false), onLostPointerCapture: event => end(event, false),
        onClick: event => { if (event.detail === 0 || !swallowClick.current) onChange(!checked); swallowClick.current = false },
        onKeyDown: event => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
          event.preventDefault()
          const next = event.key === 'ArrowRight'
          if (checked !== next) onChange(next)
        },
      }, h('span', { className: 'dti-power-track', 'aria-hidden': true }),
      h('span', { className: 'dti-power-thumb', 'aria-hidden': true }))
    }

    function AdvancedBranch({ title, children, ...props }) {
      return h('details', { ...props, className: 'dti-advanced-branch' },
        h('summary', null, settingChevron(), h('span', null, title)),
        h('div', { className: 'dti-advanced-children' }, children))
    }

    function AdvancedNumberField({ label, value, min, max, step, onCommit }) {
      return h('input', { key: value, 'aria-label': label, type: 'number', className: 'dti-control',
        defaultValue: value, min, max, step,
        onKeyDown: event => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        },
        onBlur: async event => {
          const input = event.currentTarget
          const next = input.valueAsNumber
          if (!input.validity.valid || !Number.isFinite(next)) { input.value = value; return }
          if (next === value) return
          const saved = await onCommit(next)
          if (!saved && input.valueAsNumber === next) input.value = value
        } })
    }

    function SettingsHeader({ tabs, active, onSelect }) {
      return h('header', { className: 'dti-settings-header' }, h(SettingsNavigation, { tabs, active, onSelect }))
    }

    function SettingsNavigation({ tabs, active, onSelect }) {
      const nav = React.useRef(null)
      const [preview, setPreview] = React.useState('')
      const visible = tabs.some(([key]) => key === preview) ? preview : active
      React.useLayoutEffect(() => {
        const container = nav.current
        const buttons = Array.from(container.querySelectorAll('button[data-page]'))
        const option = buttons.find(button => button.dataset.page === visible)
        if (!option) { delete container.dataset.indicator; return }
        const placeIndicator = () => {
          container.style.setProperty('--dti-nav-x', option.offsetLeft + 'px')
          container.style.setProperty('--dti-nav-y', option.offsetTop + 'px')
          container.style.setProperty('--dti-nav-width', option.offsetWidth + 'px')
          container.style.setProperty('--dti-nav-height', option.offsetHeight + 'px')
          container.dataset.indicator = visible
        }
        placeIndicator()
        const observer = new ResizeObserver(placeIndicator)
        observer.observe(container)
        buttons.forEach(button => observer.observe(button))
        return () => observer.disconnect()
      }, [active, visible, tabs.length])
      return h('nav', { ref: nav, 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.2234cb45") ?? "配图页面"), className: 'dti-settings-nav', onPointerLeave: () => setPreview('') },
        tabs.map(([key, label]) => h('button', {
          key, type: 'button', 'data-page': key, 'data-highlighted': visible === key || undefined,
          'aria-current': active === key ? 'page' : undefined,
          onPointerEnter: event => { if (event.pointerType === 'mouse' || event.pointerType === 'pen') setPreview(key) },
          onClick: () => { setPreview(''); onSelect(key) },
        }, label)))
    }

    function ProgressiveMasonry({ items, render }) {
      const batchSize = 48
      const [limit, setLimit] = React.useState(batchSize)
      const sentinel = React.useRef(null)
      const hasMore = limit < items.length
      const loadMore = () => setLimit(limit + batchSize)
      React.useEffect(() => {
        if (!hasMore || !sentinel.current || typeof IntersectionObserver === 'undefined') return
        const observer = new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting)) return
          observer.disconnect()
          loadMore()
        }, { rootMargin: '320px' })
        observer.observe(sentinel.current)
        return () => observer.disconnect()
      }, [hasMore, limit])
      return h(React.Fragment, null,
        render(items.slice(0, limit)),
        hasMore ? h('div', { className: 'dti-masonry-more', ref: sentinel },
          h('button', { type: 'button', className: 'dti-secondary', onClick: loadMore }, (globalThis.__dshTavernT?.("imageSettingsFields.3a0fab49") ?? "加载更多"))) : null)
    }

    // 设置页的原生控件统一外观：自画下拉箭头、焦点用强调色描边（行内样式管不到伪类和 appearance）。
    function LibraryFilter({ label, children }) {
      return h('label', { className: 'dti-library-filter' }, h('span', null, label), children)
    }

    const SETTINGS_CSS = `
.dti-settings {
  --dti-canvas: var(--dsw-alias-bg-base, Canvas);
  --dti-surface: var(--dsw-specific-input-major, Canvas);
  --dti-surface-raised: var(--dsw-alias-bg-layer-1, Canvas);
  --dti-ink: var(--dsw-alias-label-primary, CanvasText);
  --dti-muted: var(--dsw-alias-label-secondary, GrayText);
  --dti-border: var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 13%, Canvas));
  --dti-line: color-mix(in srgb, var(--dti-ink) 7%, var(--dti-canvas));
  --dti-subtle: color-mix(in srgb, var(--dti-ink) 4%, var(--dti-canvas));
  --dti-control-line: var(--dsw-alias-border-l1, color-mix(in srgb, CanvasText 21%, Canvas));
  --dti-accent-hover: color-mix(in srgb, var(--dti-accent) 88%, CanvasText);
  --dti-accent: var(--dsw-alias-brand-primary, #a7573f);
  --dti-accent-soft: color-mix(in srgb, var(--dti-accent) 10%, var(--dti-surface));
  --dti-positive: #3d7555; --dti-success: #32654a;
  --dti-warning: #a16207;
  --dti-danger: #dc2626;
  color: var(--dti-ink);
  background: var(--dti-canvas);
  --dti-segment: color-mix(in srgb, var(--dti-ink) 6%, var(--dti-canvas));
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  box-sizing: border-box;
  width: min(100%, 880px);
  height: 100%;
  max-height: min(86dvh, 720px);
  min-width: 0;
  font-size: 13px;
  container: dti-shell / inline-size;
}
.dti-settings > .dti-settings-header { min-width: 0; padding: 8px clamp(10px, 3cqi, 22px); border-bottom: 1px solid var(--dti-border); background: var(--dti-canvas); }
.dti-settings > .dti-settings-viewport { container: dti-settings / inline-size; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding: 16px clamp(10px, 3cqi, 22px) 24px; }
.dti-settings > .dti-settings-viewport[data-gallery-page] { padding-bottom: 76px; }

.dti-settings :is(input[type=checkbox], input[type=radio]) { accent-color: var(--dti-accent); }
.dti-settings .dti-sortable { position: relative; }
.dti-sortable-slot { position: relative; min-width: 0; border-radius: 8px; }
.dti-sortable-row { position: relative; min-width: 0; border-radius: inherit; transition: opacity 150ms ease, scale 160ms ease, box-shadow 160ms ease; }
.dti-sortable-slot[data-reorder-source] { outline: 1px dashed var(--dti-control-line); outline-offset: -1px; background: var(--dti-line); }
.dti-sortable[data-reordering] > .dti-sortable-slot:not([data-reorder-source]) > .dti-sortable-row { opacity: .66; }
.dti-sortable-slot[data-reorder-source] > .dti-sortable-row { z-index: 5; translate: 0 var(--dti-reorder-y, 0px); scale: 1.02; background: var(--dti-surface-raised); box-shadow: 0 2px 4px #0001, 0 10px 22px #0003, 0 1px 0 1px var(--dti-border); }
.dti-sortable-slot[data-reorder-drop]::after { content: ''; position: absolute; z-index: 4; inset-inline: 5px; height: 2px; border-radius: 2px; background: var(--dti-accent); pointer-events: none; }
.dti-sortable-slot[data-reorder-drop=before]::after { top: -1px; }
.dti-sortable-slot[data-reorder-drop=after]::after { bottom: -1px; }
.dti-settings button.dti-reorder-handle { display: inline-grid; place-items: center; width: 28px; min-height: 30px; padding: 0; flex: 0 0 auto; border: 0; border-radius: 6px; background: transparent; color: var(--dti-muted); cursor: grab; touch-action: none; user-select: none; }
.dti-settings button.dti-reorder-handle:is(:hover, :focus-visible) { color: var(--dti-ink); background: var(--dti-line); }
.dti-settings button.dti-reorder-handle:disabled { visibility: hidden; }
.dti-sortable[data-reordering] .dti-reorder-handle { cursor: grabbing; }
.dti-settings .dti-lora-sort { display: grid; gap: 4px; }
.dti-lora-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 5px 8px; border: 1px solid var(--dti-border); border-radius: 7px; background: var(--dti-surface-raised); }
.dti-lora-row[data-disabled] { background: var(--dti-subtle); }
.dti-settings .dti-workflow-manage { padding-block: 7px; border-bottom: 1px solid var(--dti-border); }
.dti-reorder-announcement { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
:root[data-dsh-motion="reduced"] .dti-sortable-row { transition: none; } :root[data-dsh-motion="reduced"] .dti-sortable-slot[data-reorder-source] > .dti-sortable-row { scale: none; }
.dti-settings .dti-ui-card { min-width: 0; box-sizing: border-box; border: 1px solid var(--dti-border); border-radius: 10px; background: var(--dti-surface-raised); box-shadow: 0 1px 2px rgb(0 0 0 / .03); }
.dti-settings .dti-primary, .dti-settings .dti-secondary { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; box-sizing: border-box; padding: 5px 12px; border: 1px solid var(--dti-control-line); border-radius: 8px; background: var(--dti-surface-raised); color: var(--dti-ink); font: inherit; cursor: pointer; }
.dti-settings .dti-primary { border-color: transparent; background: var(--dti-accent); color: var(--dsw-alias-brand-text); font-weight: 600; }
.dti-settings .dti-primary:hover:not(:disabled) { background: var(--dti-accent-hover); }
.dti-settings .dti-secondary:hover:not(:disabled) { background: var(--dti-subtle); }
.dti-settings :is(.dti-primary, .dti-secondary):disabled { color: var(--dti-muted); background: var(--dti-line); border-color: var(--dti-border); cursor: default; }
.dti-settings .dti-pill { display: inline-block; width: fit-content; max-width: 100%; box-sizing: border-box; padding: 2px 8px; border-radius: 6px; background: var(--dti-accent-soft); color: var(--dti-accent); font-size: 12px; line-height: 1.5; font-variant-numeric: tabular-nums; }
.dti-settings .dti-pill[data-muted] { background: var(--dti-line); color: var(--dti-muted); }
.dti-chevron { width: 15px; height: 15px; flex: none; color: var(--dti-muted, currentColor); margin-inline-start: auto; }
.dti-setting-section > summary > .dti-chevron { grid-column: 3; grid-row: 1; }
details[open] > summary > .dti-chevron { transform: rotate(90deg); }
:root:not([data-dsh-motion="reduced"]) .dti-chevron { transition: transform .2s ease; }
.dti-settings :is(input[type=number], output) { font-variant-numeric: tabular-nums; }
.dti-settings select { min-height: 36px; border-radius: 8px !important; border-color: var(--dti-control-line) !important; }
.dti-settings select:focus-visible { border-color: var(--dti-accent) !important; box-shadow: 0 0 0 3px color-mix(in srgb, var(--dti-accent) 15%, transparent); }
.dti-settings .dti-settings-nav { position: relative; display: flex; flex-wrap: wrap; width: fit-content; max-width: 100%; min-width: 0; gap: 3px; padding: 3px; border-radius: 8px; background: var(--dti-segment); }
.dti-settings-nav::before { content: ''; position: absolute; inset: 0 auto auto 0; width: var(--dti-nav-width, 0px); height: var(--dti-nav-height, 0px); transform: translate(var(--dti-nav-x, 0px), var(--dti-nav-y, 0px)); border-radius: 6px; background: var(--dti-surface-raised); box-shadow: 0 1px 3px rgb(0 0 0 / .06); pointer-events: none; }
.dti-settings-nav button { position: relative; min-height: 32px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--dti-muted); padding: 3px 9px; font: inherit; text-align: center; white-space: nowrap; cursor: pointer; }
.dti-settings-nav button[aria-current=page] { color: var(--dti-accent); font-weight: 650; }
.dti-settings-nav button[data-highlighted]:not([aria-current=page]) { color: var(--dti-ink); }
.dti-settings-nav:not([data-indicator]) button[aria-current=page] { background: var(--dti-surface-raised); }
.dti-settings :is(.dti-settings-nav button, .dti-mode button, .dti-setting-section > summary, .dti-power, .dti-home-actions > *):focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dti-content-card { min-width: 0; box-sizing: border-box; padding: clamp(16px, 3cqi, 24px); border: 1px solid var(--dti-border); border-radius: 10px; background: var(--dti-surface-raised); box-shadow: 0 1px 2px rgba(15,23,42,.04); }
  :root:not([data-dsh-motion="reduced"]) .dti-settings-nav[data-indicator]::before { transition: transform .4s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)), width .4s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)), height .4s var(--dsh-motion-ease-spring, cubic-bezier(0.2, 0.9, 0.3, 1.1)); }
@media (pointer: coarse) {
  .dti-settings-nav button { min-height: 38px; }
}
.dti-settings-feedback { margin: 0 0 10px; font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dti-settings-feedback:empty { margin: 0; }
.dti-settings-feedback[data-save=true] { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.dti-settings-feedback[data-error=true] { color: var(--dsw-alias-state-error-primary); }
.dti-settings-home { display: grid; gap: 16px; max-width: 920px; --dti-settings-inset: clamp(10px, 2.5cqi, 18px); --dti-divider: .5px solid var(--dsw-alias-border-l2); }
.dti-settings-home :is(select, input) { box-sizing: border-box; min-width: 0; max-width: 100%; }
.dti-power-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 14px var(--dti-settings-inset) 6px; }
.dti-power-header h2 { margin: 0; color: var(--dsw-alias-label-primary, CanvasText); font-size: 22px; font-weight: 680; }
.dti-power { --dti-power-travel: 22px; --dti-power-position: 0px; appearance: none; direction: ltr; position: relative; display: block; flex: none; box-sizing: border-box; width: 52px; height: 38px; min-width: 52px; min-height: 38px; padding: 0; border: 0; background: transparent; cursor: grab; touch-action: none; user-select: none; }
.dti-power[aria-checked=true] { --dti-power-position: var(--dti-power-travel); --dti-power-fill: 1; }
.dti-power-track { position: absolute; inset: 6px 0; box-sizing: border-box; border: 1px solid var(--dti-control-line); border-radius: 20px; background: var(--dti-line); pointer-events: none; }
.dti-power-track::after { content: ''; position: absolute; inset: -1px; border-radius: inherit; background: var(--dti-accent); opacity: var(--dti-power-fill, 0); }
.dti-power-thumb { position: absolute; z-index: 1; top: 9px; left: 4px; width: 22px; height: 20px; box-sizing: border-box; border: 1px solid var(--dti-control-line); border-radius: 12px; background: #fff; box-shadow: 0 1px 4px #141b183d; translate: var(--dti-power-x, var(--dti-power-position)) 0; pointer-events: none; }
.dti-power[aria-checked=true] .dti-power-thumb { border-color: transparent; }
.dti-power[aria-checked=false] .dti-power-thumb { transform-origin: left center; }
.dti-power[aria-checked=true] .dti-power-thumb { transform-origin: right center; }
.dti-power[data-pressing] { cursor: grabbing; }
.dti-power[data-pressing] .dti-power-thumb { scale: 1.22 1; }
.dti-power[data-dragging] .dti-power-thumb { scale: 1.14 1; }
.dti-power:disabled { opacity: .65; cursor: wait; }
  :root:not([data-dsh-motion="reduced"]) .dti-power-thumb { transition: translate .29s cubic-bezier(.22,.84,.3,1.13), scale .21s cubic-bezier(.22,.84,.3,1.13); }
  :root:not([data-dsh-motion="reduced"]) .dti-power-track::after { transition: opacity .2s ease; }
  :root:not([data-dsh-motion="reduced"]) .dti-power[data-dragging] .dti-power-thumb, :root:not([data-dsh-motion="reduced"]) .dti-power[data-dragging] .dti-power-track::after { transition: none; }
.dti-settings-home { --dti-control-height: 34px; --dti-surface: var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major, Canvas)); --dti-tint: var(--dsw-alias-brand-primary); }
.dti-settings .dti-control { box-sizing: border-box; min-width: 0; width: 100%; height: var(--dti-control-height); padding: 0 9px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 7px; background-color: var(--dti-surface); color: var(--dsw-alias-label-primary); font: inherit; }
.dti-overview .dti-control { background-color: var(--dti-surface-raised); border-color: var(--dti-control-line); }
.dti-model-select { --dti-tint: var(--dti-accent); }
.dti-effort-select, .dti-strategy-select { --dti-tint: var(--dti-accent); }
.dti-source-select { --dti-tint: var(--dti-accent); }
.dti-count-control { --dti-tint: var(--dti-accent); }
.dti-settings .dti-mode { display: inline-grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: max-content; max-width: 100%; gap: 2px; padding: 3px; border: 0; border-radius: 8px; background: var(--dti-segment); }
.dti-mode button { min-height: 0; border: .5px solid transparent; border-radius: 5px; background: transparent; color: var(--dsw-alias-label-secondary); padding: 0 9px; font: inherit; white-space: nowrap; cursor: pointer; }
.dti-mode button[aria-pressed=true] { color: var(--dti-ink); background: var(--dti-surface-raised); box-shadow: 0 1px 3px rgb(0 0 0 / .08); font-weight: 650; }
.dti-mode button:hover:not([aria-pressed=true]) { background: color-mix(in oklab, var(--dsw-alias-label-primary) 5%, transparent); }
.dti-overview { padding-block: 5px; }
.dti-overview-row { min-height: 50px; box-sizing: border-box; padding: 6px var(--dti-settings-inset); display: grid; grid-template-columns: minmax(7.5rem, 1fr) minmax(0, 22rem); align-items: center; justify-items: stretch; gap: 5px 12px; }
.dti-overview-row ~ .dti-overview-row { border-top: var(--dti-divider); }
.dti-overview-label { font-weight: 550; }
.dti-overview-row > :is(.dti-mode, .dti-count-control) { justify-self: end; }
.dti-count-control { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); }
.dti-count-control > input { width: 76px !important; font-variant-numeric: tabular-nums !important; }
.dti-count-note { grid-column: 2; color: var(--dsw-alias-label-primary); font-size: 12px; }
.dti-model-feedback { grid-column: 1 / -1; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
.dti-home-actions { display: flex; align-items: center; justify-content: flex-end; gap: 14px; padding: 10px var(--dti-settings-inset) 14px; border-top: 1px solid var(--dti-line); }
.dti-home-primary { min-height: 42px; padding: 6px 18px; border: 0; border-radius: 9px; background: var(--dti-accent); color: var(--dsw-alias-brand-text, white); font: inherit; font-weight: 650; cursor: pointer; }
.dti-home-primary:disabled { background: var(--dti-line); color: var(--dti-muted); cursor: default; }
.dti-home-primary:hover:not(:disabled) { background: var(--dti-accent-hover); }
.dti-home-actions a { color: var(--dsw-alias-label-secondary, CanvasText); text-underline-offset: .2em; }
.dti-home-actions a:hover { color: var(--dsw-alias-label-primary, CanvasText); }
.dti-home-trial-status { margin-inline-end: auto; min-width: 0; font-size: 12px; color: var(--dti-muted); overflow-wrap: anywhere; }
.dti-home-trial-status[data-error] { color: var(--dsw-alias-state-error-primary); }
.dti-home-actions > :is(button, a) { flex-shrink: 0; }
.dti-home-demo { margin: 0 var(--dti-settings-inset) 18px; }
.dti-home-demo { color: var(--dsw-alias-label-secondary); }
.dti-advanced-branch { min-width: 0; margin: 0; }
.dti-settings-home > .dti-advanced-branch { padding: 0 var(--dti-settings-inset) 4px; }
.dti-advanced-branch > summary, .dti-advanced-branch .dti-setting-section > summary { display: grid; grid-template-columns: 15px minmax(0, 1fr) auto; align-items: center; gap: 8px; min-height: 36px; padding: 3px 7px; border: 0; border-radius: 6px; color: var(--dti-muted); list-style: none; cursor: pointer; }
.dti-advanced-branch summary::-webkit-details-marker { display: none; }
.dti-advanced-branch > summary > .dti-chevron, .dti-advanced-branch .dti-setting-section > summary > .dti-chevron { grid-column: 1; grid-row: 1; margin: 0; }
.dti-advanced-branch .dti-setting-caption { grid-column: 2; grid-row: 1; font-weight: 500; }
.dti-advanced-branch .dti-setting-value { grid-column: 3; grid-row: 1; font-size: 11px; }
.dti-advanced-branch > summary:hover, .dti-advanced-branch summary:focus-visible { background: var(--dti-subtle); }
.dti-settings-home > .dti-advanced-branch > summary { color: var(--dti-ink); font-weight: 650; min-height: 40px; }
.dti-advanced-branch .dti-setting-section { margin: 0; border: 0; padding: 0; }
.dti-advanced-branch .dti-setting-section[open] > summary { background: transparent; color: var(--dti-ink); }
.dti-advanced-children, .dti-advanced-branch .dti-setting-body { padding-inline-start: clamp(12px, 3cqi, 22px); }
.dti-advanced-branch .dti-setting-body { padding-block: 5px 10px; }
.dti-settings .dti-selected-row { border-radius: 6px; background: var(--dti-line); color: var(--dti-ink); }
.dti-advanced-branch .dti-switch-row { padding-inline: 8px; }
.dti-advanced-runtime { display: grid; gap: 2px; }
.dti-advanced-runtime .dti-setting-section { border-bottom: 1px solid color-mix(in srgb, var(--dti-border) 72%, transparent); }
.dti-advanced-runtime .dti-setting-section:last-child { border-bottom: 0; }
.dti-advanced-runtime .dti-switch-row > span { display: grid; gap: 2px; min-width: 0; }
.dti-advanced-runtime .dti-switch-row small, .dti-advanced-hint { color: var(--dti-muted); font-size: 11px; font-weight: 400; line-height: 1.35; }
.dti-advanced-hint { display: block; margin-top: 6px; }
.dti-advanced-field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 154px), 1fr)); gap: 10px 12px; }
.dti-advanced-field-grid > * { min-width: 0; }
.dti-advanced-field-grid .dti-control { box-sizing: border-box; width: 100%; max-width: 9rem; }
.dti-status-chip { --dti-status-tint: var(--dsw-alias-brand-primary); display: inline-block; max-width: 100%; box-sizing: border-box; padding: 2px 7px; border: .5px solid color-mix(in oklab, var(--dti-status-tint) 32%, transparent); border-radius: 6px; background: color-mix(in oklab, var(--dti-status-tint) 8%, var(--dti-surface, var(--dsw-specific-input-major))); color: var(--dsw-alias-label-primary); font-size: 11px; font-weight: 500; overflow-wrap: anywhere; }
.dti-status-chip[data-tone=warning] { --dti-status-tint: var(--dsw-alias-state-warning-primary); }
.dti-status-chip[data-tone=error] { --dti-status-tint: var(--dsw-alias-state-error-primary); }
.dti-status-chip[data-tone=success] { --dti-status-tint: var(--dsw-alias-state-success-primary); }
.dti-workflow-toolbar, .dti-workflow-row, .dti-workflow-row-actions { display: flex; align-items: center; gap: 5px 8px; flex-wrap: wrap; }
.dti-workflow-toolbar { margin-block: 0 10px; }
.dti-workflow-toolbar button, .dti-workflow-row-actions button:not(.dti-primary) { min-height: 34px; font: inherit; color: inherit; border: .5px solid var(--dti-control-line); border-radius: 8px; background: var(--dti-surface-raised); padding-inline: 9px; cursor: pointer; }
.dti-workflow-toolbar button:hover, .dti-workflow-row-actions button:not(.dti-primary):hover { background: var(--dti-subtle); }
.dti-workflow-list { display: grid; gap: 8px; margin-block: 10px; }
.dti-workflow-list > div { min-width: 0; overflow: hidden; border: 1px solid var(--dti-border); border-radius: 10px; background: var(--dti-surface-raised); }
.dti-workflow-row { min-height: 48px; width: 100%; box-sizing: border-box; padding: 8px 12px; flex-wrap: nowrap; text-align: start; font: inherit; font-weight: 600; color: var(--dsw-alias-label-primary); cursor: pointer; border: 0; border-radius: 0; background: transparent; }
.dti-workflow-row:hover { background-color: var(--dti-subtle); }
.dti-workflow-row.dti-selected-row { background: var(--dti-accent-soft); color: var(--dti-accent); }
.dti-workflow-row[aria-expanded=true] .dti-chevron { transform: rotate(90deg); }
.dti-connection-status { margin-inline-start: 8px; }
.dti-workflow-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.dti-workflow-row + .dti-setting-body { padding: 12px 14px 16px; border-top: 1px solid var(--dti-border); }
.dti-workflow-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin-block: 10px; color: var(--dti-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.dti-workflow-list .dti-setting-section { margin: 0; border-top: .5px solid var(--dti-border); border-bottom: 0; }
.dti-workflow-list .dti-setting-section > summary { min-height: 36px; padding: 4px 0; font-weight: 550; }
.dti-workflow-list .dti-setting-section[open] { padding-bottom: 10px; }
.dti-workflow-options { display: grid; gap: 8px; padding-block: 8px; }
.dti-workflow-row .dti-status-chip { flex-shrink: 0; }
.dti-switch-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; min-height: 44px; }
.dti-setting-sections { border-bottom: .5px solid var(--dsw-alias-border-l2); }
.dti-setting-section { min-width: 0; border-top: .5px solid var(--dsw-alias-border-l2); }
.dti-setting-section > summary { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, auto) 15px; align-items: center; gap: 10px; min-height: 46px; padding-inline: var(--dti-settings-inset); list-style: none; cursor: pointer; }
.dti-setting-section > summary::-webkit-details-marker { display: none; }
.dti-setting-section > summary:hover { background: color-mix(in oklab, var(--dsw-alias-brand-primary) 6%, transparent); }
.dti-setting-caption { font-weight: 600; }
.dti-setting-value { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--dsw-alias-label-secondary); }
.dti-setting-body { min-width: 0; padding: 2px var(--dti-settings-inset) 16px; }
.dti-setting-body > :first-child { margin-top: 0; }
.dti-setting-body > :last-child { margin-bottom: 0; }
.dti-setting-body :is(p, pre) { overflow-wrap: anywhere; }
.dti-generation-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); gap: 12px; }
.dti-settings-subsection { border-top: 1px solid var(--dsw-alias-border-l2); margin-top: 16px; padding-top: 12px; }
.dti-settings-subsection h3 { font-size: 13px; margin: 0 0 6px; font-weight: 650; }
.dti-task-list { list-style: none; padding: 0; margin: 0; }
.dti-task-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding-block: 4px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dti-task-list li + li { border-top: 1px solid var(--dsw-alias-border-l2); }
.dti-task-list li > span { flex: 1 1 190px; min-width: 0; }
.dti-task-list .dti-task-log { display: inline-grid; place-items: center; flex: 0 0 36px; width: 36px; height: 36px; min-width: 0; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dti-task-list .dti-task-log:is(:hover, :focus-visible) { background: var(--dsw-alias-interactive-bg-hover, ButtonFace); color: var(--dsw-alias-label-primary); }
.dti-task-list .dti-task-log svg { width: 16px; height: 16px; }
@media (pointer: coarse) { .dti-task-list .dti-task-log { flex-basis: 44px; width: 44px; height: 44px; } }
.dti-channel-page { max-width: 1040px; }
.dti-channel-page-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; padding: 14px 0 18px; border-bottom: 1px solid var(--dti-border); }
.dti-channel-page-header h2 { margin: 0; font-size: 20px; letter-spacing: -.01em; }
.dti-channel-page-header p { margin: 5px 0 0; color: var(--dti-muted); font-size: 12px; }
.dti-page-status { margin-top: 3px; }
.dti-channel-page-grid { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.35fr); gap: 18px; margin-top: 18px; align-items: start; }
.dti-channel-panel { padding: 16px 18px 18px; }
.dti-channel-panel-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding-bottom: 11px; margin-bottom: 12px; border-bottom: 1px solid var(--dti-border); }
.dti-channel-panel-heading h3 { margin: 0; font-size: 14px; }
.dti-channel-panel-heading span { color: var(--dti-muted); font-size: 11px; }
.dti-channel-panel .dti-settings-subsection { margin-top: 0; padding-top: 0; border-top: 0; }
.dti-channel-panel .dti-workflow-toolbar { margin-top: 0; }
.dti-channel-panel .dti-setting-section { border-top: 1px solid var(--dti-border); }
@container dti-settings (max-width: 670px) {
  .dti-channel-page-grid { grid-template-columns: minmax(0, 1fr); }
}
.dti-channel-picker { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 8px 12px; margin-bottom: 14px; }
.dti-channel-picker:has(> details[open]) { grid-template-columns: minmax(0, 1fr); }
.dti-channel-actions > summary { min-height: 34px; display: flex; align-items: center; justify-content: space-between; gap: 9px; padding-inline: 8px; border-radius: 7px; }
.dti-channel-actions[open] { border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 4px 8px 8px; }
.dti-channel-add { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; margin: 4px 0 8px; }
.dti-channel-parameters { border-top: 1px solid var(--dsw-alias-border-l2); padding-block: 6px; }
.dti-channel-parameters > summary { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.dti-channel-parameters[open] > summary { margin-bottom: 8px; }
.dti-settings .dti-llm-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 110px), 1fr)); gap: 5px 6px; }
@container dti-settings (max-width: 400px) {
  .dti-overview-row { grid-template-columns: minmax(6.5rem, 1fr) minmax(0, 1.65fr); }
  .dti-settings .dti-llm-fields { grid-template-columns: minmax(0, 1fr); }
}
@media (forced-colors: active) {
  .dti-mode button[aria-pressed=true] { outline: 1px solid Highlight; outline-offset: -2px; }
  .dti-power-thumb { background: ButtonText; }
  .dti-power[aria-checked=true] .dti-power-track { border-color: Highlight; background: Highlight; }
  .dti-settings-nav::before { display: none; }
  .dti-settings-nav button[aria-current=page] { border-color: Highlight; }
  .dti-settings select { appearance: auto; background-image: none; }
  .dti-settings :is(select, input, textarea):focus-visible { outline: 2px solid Highlight; }
}
.dti-workflow-editor { container: dti-workflow / inline-size; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--dti-border); border-radius: 12px; background: var(--dti-surface); color: var(--dti-ink); box-shadow: 0 16px 54px rgb(15 23 42 / .24); }
.dti-workflow-editor-header { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 58px; box-sizing: border-box; padding: 9px 14px; border-bottom: .5px solid var(--dti-border); background: var(--dti-surface-raised); }
.dti-workflow-editor-title { flex: 1; min-width: min(145px, 100%); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
.dti-workflow-editor-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.dti-workflow-canvas { position: relative; overflow: hidden; background: radial-gradient(var(--dti-border) 1px, transparent 1px) 0 0 / 22px 22px var(--dti-surface); cursor: grab; }
.dti-workflow-canvas[data-panning] { cursor: grabbing; }
.dti-workflow-inspector { overflow: auto; padding: 14px; border-inline-start: .5px solid var(--dti-border); background: var(--dti-surface-raised); }
.dti-workflow-inspector > h3 { margin: 0 0 10px; font-size: 13px; }
.dti-workflow-body { min-height: 0; flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) clamp(240px, 32vw, 400px); }
@container dti-workflow (max-width: 650px) {
  .dti-workflow-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(250px, 1fr) minmax(180px, .8fr); }
  .dti-workflow-inspector { border-inline-start: 0; border-top: .5px solid var(--dti-border); }
}
.dti-settings select { appearance: none; -webkit-appearance: none; padding-right: 30px !important; cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath d='M3 4.5 6 7.5 9 4.5' fill='none' stroke='%238a8f98' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 10px center; text-overflow: ellipsis; }
.dti-settings select:disabled { cursor: default; opacity: .6; }
.dti-settings select:focus, .dti-settings input:focus, .dti-settings textarea:focus { outline: none;
  border-color: var(--dsw-alias-brand-primary) !important; box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent); }
.dti-settings input[type=checkbox] { accent-color: var(--dsw-alias-brand-primary); }
.dti-switch { appearance: none; -webkit-appearance: none; flex-shrink: 0; width: 36px; height: 20px; margin: 0; border-radius: 10px; cursor: pointer; position: relative;
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 35%, transparent); transition: background .15s; }
.dti-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.25); transition: transform .15s; }
.dti-switch:checked { background: var(--dsw-alias-brand-primary); }
.dti-switch:checked::after { transform: translateX(16px); }
.dti-field-label { font-size: 12px; color: var(--dsw-alias-label-secondary); margin-bottom: 6px; display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.dti-field-label small { font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.dti-template-library, .dti-structure-editor, .dti-structure-inspector { min-width: 0; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-specific-input-major); border-radius: 8px; overflow: hidden; }
.dti-template-library { margin: 12px 0; }
.dti-inline-blocks { list-style: none; display: grid; gap: 2px; margin: 0; padding: 4px 0; }
.dti-inline-block { min-width: 0; border-top: 1px solid var(--dsw-alias-border-l2); }
.dti-module-summary { display: flex; align-items: center; gap: 8px; min-height: 36px; box-sizing: border-box; cursor: pointer; padding: 6px 8px; border-radius: 5px; }
.dti-module-summary:hover { background: var(--dti-subtle); }
.dti-module-summary[data-reorderable] { cursor: grab; touch-action: none; user-select: none; }
.dti-sortable[data-reordering] .dti-module-summary { cursor: grabbing; }
.dti-module-summary > strong, .dti-module-summary > .dti-pill { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dti-module-summary > strong { flex: 1; font-size: 13px; }
.dti-module-summary > .dti-pill { max-inline-size: 44%; }
.dti-module-summary:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; border-radius: 6px; }
.dti-module-body { display: grid; gap: 8px; padding: 4px 4px 12px; }
.dti-inline-block-title { display: flex; gap: 10px; align-items: end; flex-wrap: wrap; }
.dti-inline-block-title label { flex: 1 1 140px; }
.dti-inline-block :is(input, select) { min-width: 0; max-width: 100%; box-sizing: border-box; }
.dti-template-toolbar { position: sticky; top: 0; z-index: 2; background: var(--dsw-specific-input-major); padding-block: 8px; }
.dti-entry-library { min-width: 0; border: 0; margin: 0; padding: 8px 12px 12px; display: grid; gap: 10px; }
.dti-entry-library p { margin: 0; }
.dti-entry-library .dti-template-list { max-height: 220px; overflow: auto; }
.dti-entry-editor { display: grid; gap: 10px; border-top: 1px solid var(--dsw-alias-border-l2); padding-top: 10px; }
.dti-entry-editor :is(input, textarea) { min-width: 0; max-width: 100%; box-sizing: border-box; }
.dti-template-library > summary { cursor: pointer; }
.dti-template-library:not([open]) > summary { border-bottom: 0; }
.dti-template-library > details:last-child { padding-block: 8px; }
.dti-template-toolbar { align-items: end !important; }
.dti-template-toolbar select { width: min(100%, 330px); }
.dti-prompt-tryout { container: dti-tryout / inline-size; min-width: 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; overflow: hidden; background: var(--dsw-specific-input-major); }
.dti-tryout-header { padding: 9px 12px; display: flex; justify-content: space-between; align-items: baseline; gap: 8px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.dti-tryout-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.12fr); }
.dti-tryout-inputs { display: grid; align-content: start; gap: 8px; padding: 12px; min-width: 0; }
.dti-tryout-controls { display: flex; flex-wrap: wrap; gap: 6px; align-items: end; }
.dti-tryout-controls :is(label, select) { max-width: 100%; }
.dti-prompt-tryout .dti-tryout-terms > :not(summary) { margin-block: 6px 0; }
.dti-prompt-tryout .dti-tryout-term-filters { display: flex; flex-wrap: wrap; gap: 6px; }
.dti-prompt-tryout .dti-tryout-term-filters input { flex: 1 1 12ch; min-width: 0; }
.dti-prompt-tryout .dti-tryout-terms ul { list-style: none; padding: 0; }
.dti-prompt-tryout .dti-tryout-terms li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; border-bottom: 1px solid var(--dsw-alias-border-l2); padding: 5px 0; }
.dti-prompt-tryout .dti-tryout-terms li small { margin-inline-start: 6px; color: var(--dsw-alias-label-secondary); }
.dti-prompt-tryout .dti-tryout-terms li p { margin: 1px 0; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dti-prompt-tryout .dti-tryout-terms li button { min-height: 28px; padding: 2px 8px; }
.dti-tryout-fixed { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr)); gap: 8px; }
.dti-tryout-fixed > span { grid-column: 1 / -1; }
.dti-tryout-results { min-width: 0; min-height: 150px; border-inline-start: 1px solid var(--dsw-alias-border-l2); background: color-mix(in srgb, var(--dsw-alias-label-primary) 3%, var(--dsw-specific-input-major)); }
.dti-tryout-empty { padding: 14px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dti-tryout-output + .dti-tryout-output { border-top: 1px solid var(--dsw-alias-border-l2); }
.dti-tryout-output .dti-structure-heading { align-items: center; }
.dti-tryout-meta { color: var(--dsw-alias-label-secondary); font-size: 12px; padding: 6px 10px; overflow-wrap: anywhere; }
.dti-tryout-text { padding: 4px 10px 8px; font-size: 12px; }
.dti-tryout-output pre { margin: 4px 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: min(38vh, 300px); overflow: auto; font: inherit; line-height: 1.55; color: var(--dsw-alias-label-primary); }
@container dti-tryout (max-width: 650px) {
  .dti-tryout-grid { grid-template-columns: minmax(0, 1fr); }
  .dti-tryout-results { border-inline-start: 0; border-top: 1px solid var(--dsw-alias-border-l2); min-height: 68px; }
}
.dti-template-filters { padding-inline: 10px; }
.dti-template-filters input { flex: 1 1 140px; min-width: 0; }
.dti-template-filters select { min-width: 0; max-width: 100%; }
.dti-template-list, .dti-structure-list { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 132px), 1fr)); gap: 6px; margin: 0; padding: 8px 10px; overflow-y: auto; max-height: 132px; }
.dti-template-list button { width: 100%; min-height: 40px; text-align: left; overflow-wrap: anywhere; }
.dti-template-list small { display: block; font-size: 10px; color: var(--dsw-alias-label-secondary); }
.dti-structure-workspace { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 8px; margin: 12px 0; min-width: 0; align-items: start; }
.dti-structure-heading { display: flex; justify-content: space-between; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.dti-structure-block-head { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 6px; width: 100%; height: 100%; align-items: center; text-align: left; padding: 6px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 7px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.dti-structure-block-head strong { overflow-wrap: anywhere; }
.dti-structure-block-head:hover, .dti-structure-block-head[aria-pressed=true] { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.dti-structure-block-head[aria-pressed=true] { border-color: var(--dsw-alias-brand-primary); }
.dti-structure-number { font: 12px ui-monospace, monospace; color: var(--dsw-alias-brand-primary); }
.dti-structure-kind { grid-column: 2; color: var(--dsw-alias-label-secondary); font-size: 10px; }
.dti-structure-excerpt { grid-column: 1 / -1; font-size: 11px; color: var(--dsw-alias-label-secondary); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.dti-prompt-source-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 8px; }
.dti-people-card, .dti-materials-page { --dti-settings-inset: 6px; max-width: 920px; margin-inline: auto; }
.dti-people-card, .dti-materials-page, .dti-people, .dti-roster-panel, .dti-roster-detail { display: grid; gap: 14px; min-width: 0; }
.dti-library-card.dti-content-card { margin: 0; padding-block: 2px; }
.dti-library-card > summary { min-height: 50px; }
.dti-library-card > .dti-setting-body { padding-bottom: 14px; }
.dti-settings .dti-style-library { container: dti-style-library / inline-size; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; padding-block: 2px 14px; min-width: 0; }
.dti-settings .dti-style-library :is(.dti-style-toolbar, .dti-style-editor-header, .dti-style-actions) { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.dti-settings .dti-style-library :is(.dti-style-toolbar, .dti-style-editor-header) { justify-content: space-between; gap: 8px; }
.dti-settings .dti-style-library :is(.dti-pill, h3) { overflow-wrap: anywhere; }
.dti-settings .dti-style-actions [aria-pressed=true] { background: var(--dti-accent-soft); border-color: var(--dti-accent); color: var(--dti-accent); }
.dti-settings .dti-style-grid { --dti-masonry-min: 140px; }
.dti-settings .dti-style-tile { position: relative; min-width: 0; background: var(--dti-surface-raised); box-shadow: 0 0 0 .5px var(--dti-border); }
.dti-settings .dti-style-tile[data-active] { box-shadow: 0 0 0 1px var(--dti-accent); }
.dti-settings button.dti-style-card-button { display: block; width: 100%; min-width: 0; padding: 0; border: 0; border-radius: inherit; background: transparent; color: var(--dti-ink); font: inherit; text-align: start; cursor: pointer; }
.dti-settings button.dti-style-card-button:focus-visible { outline: 2px solid var(--dti-accent); outline-offset: 2px; }
.dti-settings .dti-style-cover { display: block; position: relative; overflow: hidden; border-radius: 9px 9px 0 0; background: var(--dti-subtle); color: var(--dti-muted); }
.dti-settings .dti-style-cover > img:not([hidden]) { display: block; width: 100%; height: auto; max-height: 360px; object-fit: contain; }
.dti-settings .dti-style-cover:has(img:not([hidden])) > .dti-style-placeholder { display: none; }
.dti-settings .dti-style-placeholder { display: grid; place-items: center; aspect-ratio: 4 / 3; min-height: 62px; }
.dti-settings .dti-style-placeholder svg { width: 24px; height: 24px; }
.dti-settings .dti-style-image-count { position: absolute; inset: auto 6px 6px auto; padding: 2px 6px; border-radius: 5px; background: var(--dti-surface-raised); color: var(--dti-ink); font-size: 11px; }
.dti-settings .dti-style-caption { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 6px; min-height: 34px; padding: 3px 8px; }
.dti-settings .dti-style-caption > .dti-style-title { min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.dti-settings button.dti-style-title { min-width: 0; min-height: 32px; padding: 3px 2px; border: 0; background: transparent; color: var(--dti-ink); font: inherit; font-weight: 600; text-align: start; overflow-wrap: anywhere; cursor: pointer; }
.dti-settings button.dti-style-title:hover, .dti-settings .dti-style-card-button:is(:hover, [aria-expanded=true]) .dti-style-title { color: var(--dti-accent); }
.dti-settings .dti-style-library button.dti-gallery-action { display: inline-grid; place-items: center; width: 32px; min-height: 32px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--dti-muted); cursor: pointer; }
.dti-settings .dti-style-library button.dti-gallery-action svg { width: 16px; height: 16px; }
.dti-settings .dti-style-library button.dti-gallery-action:hover:not(:disabled) { background: var(--dti-subtle); color: var(--dti-ink); }
.dti-settings .dti-style-library button.dti-gallery-action.dti-gallery-danger:hover { color: var(--dsw-alias-state-error-primary); }
.dti-settings .dti-style-library button.dti-gallery-action:disabled { opacity: .55; cursor: default; }
.dti-settings .dti-style-editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; padding: 12px 0 2px; border-block: .5px solid var(--dti-border); }
.dti-settings .dti-style-editor-header h3 { margin: 0; font-size: 15px; }
.dti-settings .dti-style-metadata, .dti-settings .dti-style-fields { display: grid; gap: 10px; min-width: 0; }
.dti-settings .dti-style-library label { display: grid; gap: 4px; min-width: 0; color: var(--dti-muted); font-size: 12px; }
.dti-settings .dti-style-library label > :is(input, select, textarea) { min-width: 0; max-width: 100%; box-sizing: border-box; }
.dti-settings .dti-style-disclosure { min-width: 0; border-top: .5px solid var(--dti-border); }
.dti-settings .dti-style-disclosure > summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 36px; padding: 4px 2px; font-weight: 500; list-style: none; cursor: pointer; }
.dti-settings .dti-style-disclosure > summary::-webkit-details-marker { display: none; }
.dti-settings .dti-style-disclosure-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 0 2px 10px; min-width: 0; }
.dti-settings .dti-style-sample-strip { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 84px), 104px)); gap: 8px; margin-block-end: 10px; }
.dti-settings .dti-style-sample-strip > div { display: grid; justify-items: end; align-content: start; }
.dti-settings button.dti-style-sample-image { display: block; width: 100%; aspect-ratio: 1; padding: 0; border: 0; border-radius: 7px; overflow: hidden; background: var(--dti-subtle); cursor: zoom-in; }
.dti-settings .dti-style-sample-image > img { display: block; width: 100%; height: 100%; object-fit: cover; }
.dti-settings .dti-style-sort [data-preset-sort] { display: flex; align-items: center; gap: 6px; padding: 4px; border-bottom: .5px solid var(--dti-border); }
.dti-settings .dti-style-empty { margin: 0; padding-block: 12px; color: var(--dti-muted); }
@container dti-style-library (min-width: 460px) {
  .dti-settings .dti-style-metadata { grid-template-columns: minmax(0, 1fr) auto; }
  .dti-settings .dti-style-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (hover: none), (pointer: coarse) {
  .dti-settings .dti-style-library :is(button.dti-style-title, button.dti-gallery-action, .dti-style-disclosure > summary) { min-height: 44px; }
  .dti-settings .dti-style-library button.dti-gallery-action { width: 44px; }
}
.dti-shared-outfits { scroll-margin-top: 112px; }
.dti-library-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dti-library-save-state:empty { display: none; }
.dti-outfit-toolbar { margin-bottom: 12px; }
.dti-wardrobe { display: grid; gap: 12px; padding-top: 16px; border-top: 1px solid var(--dti-border); }
.dti-content-card.dti-wardrobe-card { padding: 12px 14px; }
.dti-card-toolbar { display: flex; justify-content: space-between; gap: 8px; align-items: center; flex-wrap: wrap; }
.dti-card-toolbar h3 { margin: 0; font-size: 14px; }
.dti-card-toolbar .dti-library-actions { margin: 0; }
.dti-wardrobe-collection { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: 5px 10px; padding: 0; margin: 8px 0 0; list-style: none; }
.dti-settings button.dti-wardrobe-item { width: 100%; display: flex; align-items: center; text-align: start; gap: 7px; min-height: 38px; padding: 5px 8px; border: 1px solid transparent; border-radius: 7px; color: var(--dti-ink); background: var(--dti-subtle); }
.dti-settings button.dti-wardrobe-item:is(:hover, [aria-expanded=true]) { border-color: var(--dti-control-line); }
.dti-settings button.dti-wardrobe-item[aria-expanded=true] { background: var(--dti-accent-soft); }
.dti-wardrobe-item > svg { width: 16px; height: 16px; color: var(--dti-muted); flex-shrink: 0; }
.dti-wardrobe-item > span:first-of-type { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.dti-wardrobe-item > small { color: var(--dti-muted); white-space: nowrap; }
.dti-shared-editor { border-top: 1px solid var(--dti-border); margin-top: 12px; padding-top: 12px; }
.dti-outfit-edit-head { align-items: end; }
.dti-outfit-edit-head > label:first-child { flex: 1 1 180px; }
.dti-outfit-edit-head > label:not(:first-child) { align-self: center; }
.dti-outfit-editor { display: grid; min-width: 0; gap: 10px; }
.dti-outfit-editor > details { border-top: 1px solid var(--dti-line); }
.dti-outfit-identity { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); align-items: end; gap: 12px; padding: 12px; background: var(--dti-subtle); border-radius: 8px; }
.dti-outfit-status { display: flex; align-items: center; align-self: end; gap: 12px; min-height: 36px; }
.dti-outfit-status label { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.dti-library-prompt { display: grid; gap: 6px; min-width: 0; }
.dti-library-prompt-switch { display: flex; justify-self: start; gap: 3px; padding: 3px; background: var(--dti-subtle); border-radius: 8px; }
.dti-library-prompt-switch button { min-height: 30px; padding: 3px 10px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--dti-muted); cursor: pointer; font: inherit; font-size: 12px; }
.dti-library-prompt-switch button[aria-pressed=true] { border-color: var(--dti-border); background: var(--dti-surface-raised); color: var(--dti-ink); font-weight: 600; }
.dti-people-card :is(select, input, textarea) { box-sizing: border-box; min-width: 0; max-width: 100%; }
.dti-people-card > .dti-setting-section:last-child { margin-top: 0; }
.dti-people-subsection { min-width: 0; margin: 12px 0; padding: 12px 0 0; border: 0; border-top: .5px solid var(--dsw-alias-border-l2); }
.dti-people-subsection legend { padding-inline: 0 8px; color: var(--dsw-alias-label-secondary); }
.dti-roster-bar, .dti-roster-group { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; }
.dti-roster-bar h2 { margin: 0; font-size: 16px; font-weight: 650; }
.dti-roster-bar h2 small { margin-inline-start: 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 400; }
.dti-roster-bar > div:last-child { margin: 0; gap: 5px; }
.dti-settings .dti-roster-bar .dti-library-actions > button { min-height: 34px; padding-inline: 10px; white-space: nowrap; }
.dti-settings .dti-roster-bar .dti-library-utility:not([aria-expanded=true]) { border-color: transparent; background: transparent; color: var(--dti-muted); }
.dti-settings .dti-roster-bar .dti-library-utility:hover { background: var(--dti-subtle); color: var(--dti-ink); }
.dti-settings .dti-roster-batch { font-weight: 600; }
.dti-settings .dti-roster-batch[aria-expanded=true] { background: var(--dti-line); border-color: var(--dti-control-line); }
.dti-roster-panel .dti-roster-batch-panel { margin: 0; padding: 12px 14px; border: 1px solid var(--dti-border); border-radius: 8px; background: var(--dti-surface-raised); }
.dti-settings .dti-library-filters { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); align-items: end; gap: 8px 12px; margin-block: 0 14px; }
.dti-settings .dti-library-filter { display: grid; gap: 4px; min-width: 0; color: var(--dti-muted); font-size: 12px; font-weight: 550; }
.dti-settings .dti-library-filter > :is(input, select) { box-sizing: border-box; width: 100%; min-width: 0; min-height: 36px; padding: 6px 10px; border: 1px solid var(--dti-control-line); border-radius: 8px; background: var(--dti-surface); color: var(--dti-ink); font: inherit; font-weight: 450; }
.dti-settings .dti-library-filter > :is(input, select):focus-visible { outline: 2px solid var(--dti-accent); outline-offset: 1px; }
.dti-settings .dti-library-filter > select:disabled { color: var(--dti-muted); }
@supports (appearance: base-select) and selector(::picker(select)) {
  .dti-settings .dti-library-filter > select,
  .dti-settings .dti-library-filter > select::picker(select) { appearance: base-select; }
  .dti-settings .dti-library-filter > select::picker(select) { box-sizing: border-box; max-width: calc(100dvw - 24px); max-height: min(280px, 45dvh); margin-block: 4px; padding: 4px; border: 1px solid var(--dti-border); border-radius: 9px; background: var(--dti-surface-raised); color: var(--dti-ink); box-shadow: 0 8px 20px rgb(0 0 0 / .11); }
  .dti-settings .dti-library-filter > select::picker-icon { color: var(--dti-muted); }
  .dti-settings .dti-library-filter option { min-height: 32px; padding: 5px 8px; border-radius: 5px; overflow-wrap: anywhere; }
  .dti-settings .dti-library-filter option:checked { background: var(--dti-accent-soft); color: var(--dti-ink); }
  .dti-settings .dti-library-filter option:is(:hover, :focus-visible) { background: var(--dti-line); }
}
.dti-settings .dti-masonry-more { display: flex; justify-content: center; margin-block-start: 16px; }
.dti-roster-identity > input { min-width: 0; width: 100%; box-sizing: border-box; padding-block: 5px; font-size: 12px; }
.dti-roster { display: grid; gap: 16px; --dti-masonry-min: 116px; }
.dti-roster-group { padding-bottom: 8px; font-size: 12px; }
.dti-library-header { padding: 2px 0 11px; border-bottom: 1px solid var(--dti-border); }
.dti-roster-browser { padding-top: 2px; }
.dti-roster-tile { position: relative; min-width: 0; border-radius: 10px; background: var(--dti-subtle); }
.dti-roster-tile-preview { position: relative; display: block; width: 100%; min-width: 0; padding: 0; border: 1px solid var(--dti-border); border-radius: inherit; background: transparent; color: var(--dti-ink); cursor: pointer; }
.dti-roster-tile-preview:focus-visible, .dti-roster-portrait:focus-visible { outline: 2px solid var(--dti-accent); outline-offset: 2px; }
.dti-roster-image { display: grid; place-items: center; width: 100%; min-height: 64px; overflow: hidden; border-radius: 9px 9px 0 0; }
.dti-roster-image img { display: block; width: 100%; height: auto; max-height: 55vh; object-fit: contain; }
.dti-roster-image img[hidden], .dti-roster-image:has(img:not([hidden])) .dti-roster-initials { display: none; }
.dti-roster-initials { max-width: 100%; overflow: hidden; text-overflow: ellipsis; padding: 8px; color: var(--dti-muted); font-size: 14px; font-weight: 550; white-space: nowrap; }
.dti-roster-tile-caption { display: block; overflow: hidden; padding: 7px 8px; font-size: 12px; text-align: start; text-overflow: ellipsis; white-space: nowrap; }
.dti-roster-disabled { position: absolute; top: 5px; }
.dti-roster-disabled { inset-inline-end: 5px; }
.dti-outfit-assign { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 0; font-size: 12px; }
.dti-roster-profile { display: flex; align-items: flex-start; gap: 14px; margin-top: 10px; }
.dti-roster-profile-fields { min-width: 0; flex: 1; }
.dti-roster-portrait { position: relative; flex: 0 0 clamp(64px, 20cqi, 126px); min-width: 0; display: grid; place-items: center; padding: 0; border: 0; border-radius: 9px; background: var(--dti-subtle); color: var(--dti-ink); cursor: zoom-in; }
.dti-roster-portrait img { display: block; width: 100%; max-height: 208px; object-fit: contain; border-radius: inherit; }
.dti-roster-portrait-action { position: absolute; inset: auto 5px 5px auto; display: grid; place-items: center; width: 25px; height: 25px; border-radius: 6px; background: var(--dti-surface-raised); border: 1px solid var(--dti-border); }
.dti-roster-portrait:hover .dti-roster-portrait-action { background: var(--dti-accent-soft); color: var(--dti-accent); }
@container dti-settings (max-width: 410px) { .dti-roster-profile { flex-wrap: wrap; } .dti-roster-profile-fields { flex-basis: 100%; } }
.dti-roster-identity { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, .8fr) minmax(0, 1.2fr); align-items: center; gap: 6px; margin: 6px 0; }
.dti-roster-identity > label { margin: 0 !important; gap: 4px !important; font-size: 12px; }
.dti-roster-reference { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 186px), 1fr)); align-items: start; gap: 8px; margin: 8px 0; padding-block: 8px; border-top: 1px solid var(--dsw-alias-border-l2); }
.dti-roster-reference-media { display: flex; gap: 7px; align-items: start; min-width: 0; }
.dti-roster-reference-media img { width: 48px; height: 48px; object-fit: cover; border-radius: 6px; }
.dti-roster-reference-media > div { flex: 1; min-width: 0; }
.dti-reference-fields { min-width: 0; padding-top: 10px; margin-block: 10px; border-top: 1px solid var(--dsw-alias-border-l2); }
@container dti-settings (max-width: 500px) { .dti-roster-identity { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
.dti-library-parts { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr)); gap: 6px; padding: 2px; max-height: min(38vh, 280px); overflow: auto; }
.dti-library-parts button { text-align: left; min-width: 0; overflow-wrap: anywhere; }
.dti-library-parts strong { display: block; margin-bottom: 4px; }
.dti-library-parts span { display: block; white-space: pre-wrap; font-size: 12px; }
.dti-structure-block-head[data-kind=positive] .dti-structure-number { color: var(--dsw-alias-state-success-primary); }
.dti-structure-block-head[data-kind=negative] .dti-structure-number { color: var(--dsw-alias-state-error-primary); }
.dti-structure-block-body { padding: 8px 10px; display: grid; gap: 8px; }
.dti-structure-block-body :is(input, select) { min-width: 0; width: 100%; box-sizing: border-box; }
.dti-structure-add { padding-inline: 10px; }
.dti-structure-targets { border-top: 1px solid var(--dsw-alias-border-l2); padding-top: 10px; }
.dti-structure-target-list { list-style: none; display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; padding: 0; }
.dti-structure-target-list li { display: flex; align-items: center; gap: 6px; padding: 2px 2px 2px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; overflow-wrap: anywhere; }
`

    function WorkflowGraphEditor(props) {
      const embedded = props?.embedded === true
      const editorRef = React.useRef(null)
      const file = String(props?.file || '')
      const post = props?.post
      const [raw, setRaw] = React.useState(null)
      const [revision, setRevision] = React.useState('')
      const [draft, setDraft] = React.useState({})
      const [positions, setPositions] = React.useState({})
      const [selected, setSelected] = React.useState('')
      const [nodeSearch, setNodeSearch] = React.useState('')
      const [referenceDraft, setReferenceDraft] = React.useState(null)
      const [outputDraft, setOutputDraft] = React.useState('')
      const [connections, setConnections] = React.useState([])
      const [loraDraft, setLoraDraft] = React.useState({})
      const [filter, setFilter] = React.useState('all')
      const [dynamicDraft, setDynamicDraft] = React.useState(null)
      const [fields, setFields] = React.useState([])
      const [recognition, setRecognition] = React.useState('')
      const [view, setView] = React.useState({ x: 36, y: 36, scale: 1 })
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [drag, setDrag] = React.useState(null)
      const canvasRef = React.useRef(null)
      const initialPositions = React.useRef({})
      const nodeWidth = 280
      const colors = { prompt: '#54c6eb', sampler: '#ec8c42', model: '#b87bec', image: '#59cf8a', decode: '#66a9f5', other: '#d5ac5b' }

      React.useEffect(() => {
        let alive = true
        setRaw(null); setError(''); setSelected(''); setDraft({}); setPositions({})
        Promise.resolve(post('/workflow-graph', { file })).then(result => {
          if (!alive) return
          if (!result?.ok || !result?.workflow?.prompt) throw new Error(result?.error || (globalThis.__dshTavernT?.("imageSettingsFields.3a6eebf1") ?? "工作流格式不正确"))
          const workflow = result.workflow
          const ids = Object.keys(workflow.prompt)
          const stored = workflow.graphPositions && typeof workflow.graphPositions === 'object' ? workflow.graphPositions : {}
          const depth = Object.fromEntries(ids.map(id => [id, 0]))
          const indegree = Object.fromEntries(ids.map(id => [id, 0]))
          const outgoing = Object.fromEntries(ids.map(id => [id, []]))
          for (const target of ids) for (const value of Object.values(workflow.prompt[target]?.inputs || {})) {
            if (Array.isArray(value) && value.length >= 2 && Object.hasOwn(workflow.prompt, String(value[0]))) {
              const source = String(value[0]); outgoing[source].push(target); indegree[target] += 1
            }
          }
          const queue = ids.filter(id => indegree[id] === 0)
          for (let cursor = 0; cursor < queue.length; cursor += 1) {
            const source = queue[cursor]
            for (const target of outgoing[source]) {
              depth[target] = Math.max(depth[target], depth[source] + 1)
              indegree[target] -= 1
              if (indegree[target] === 0) queue.push(target)
            }
          }
          const maxDepth = Math.max(0, ...Object.values(depth))
          const layerOrder = {}
          for (const id of ids) {
            const layer = indegree[id] > 0 ? maxDepth + 1 + (ids.indexOf(id) % 2) : depth[id]
            ;(layerOrder[layer] ||= []).push(id)
          }
          const layout = {}
          const defaultPositions = {}
          for (const [layer, layerIds] of Object.entries(layerOrder)) layerIds.forEach((id, row) => {
            defaultPositions[id] = { x: 80 + Number(layer) * 370, y: 70 + row * 245 }
          })
          ids.forEach(id => {
            const position = stored[id]
            layout[id] = position && Number.isFinite(position.x) && Number.isFinite(position.y)
              ? { x: position.x, y: position.y }
              : defaultPositions[id]
          })
          initialPositions.current = JSON.parse(JSON.stringify(layout))
          setPositions(layout)
          setRevision(String(result.revision || ''))
          setRaw(workflow)
          setFields(result.fields || [])
          const first = workflow.bindings?.positive?.[0]?.node || ids[0]
          if (first && layout[first]) { setSelected(String(first)); setView({ x: 24 - layout[first].x, y: 24 - layout[first].y, scale: 1 }) }
          else setView({ x: 36, y: 36, scale: 1 })
        }).catch(e => { if (alive) setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.1d54d2a9", { p0: String(e?.message ?? e) }) : ('工作流读取失败：' + String(e?.message ?? e)))) })
        return () => { alive = false }
      }, [file])

      const nodes = raw?.prompt || {}
      const ids = Object.keys(nodes)
      const displayNodes = JSON.parse(JSON.stringify(nodes))
      connections.forEach(item => { if (displayNodes[item.node]) displayNodes[item.node].inputs[item.input] = [item.source, item.output] })
      const links = []
      ids.forEach(targetId => Object.entries(displayNodes[targetId]?.inputs || {}).forEach(([field, value]) => {
        if (Array.isArray(value) && value.length >= 2 && Object.hasOwn(nodes, String(value[0]))) links.push({ source: String(value[0]), target: targetId, field })
      }))
      function nodeColor(classType) {
        const name = String(classType || '').toLowerCase()
        if (/clip|text|prompt|conditioning/.test(name)) return colors.prompt
        if (/sampler|scheduler/.test(name)) return colors.sampler
        if (/checkpoint|lora|model/.test(name)) return colors.model
        if (/save|preview|image|latent/.test(name)) return colors.image
        if (/decode|vae/.test(name)) return colors.decode
        return colors.other
      }
      function inputValue(nodeId, field, value) {
        const draftValue = draft[nodeId]?.[field]
        return draftValue === undefined ? String(value ?? '') : String(draftValue)
      }
      function isDirty() {
        if (!raw) return false
        if (referenceDraft || outputDraft || connections.length || Object.keys(loraDraft).length || dynamicDraft !== null) return true
        for (const id of ids) {
          for (const [field, value] of Object.entries(nodes[id]?.inputs || {})) {
            if (Array.isArray(value) || (value !== null && typeof value === 'object')) continue
            const changed = draft[id]?.[field]
            if (changed !== undefined && String(changed) !== String(value ?? '')) return true
          }
          const original = initialPositions.current[id]
          const current = positions[id]
          if (original && current && (original.x !== current.x || original.y !== current.y)) return true
        }
        return false
      }
      function close() {
        if (busy) return
        if (isDirty() && !confirm((globalThis.__dshTavernT?.("imageSettingsFields.92c8fa0f") ?? "有未保存的工作流修改，确定关闭吗？"))) return
        props?.onClose?.()
      }
      function setField(nodeId, field, value) {
        if (busy) return
        setDraft(current => Object.assign({}, current, { [nodeId]: Object.assign({}, current[nodeId], { [field]: value }) }))
      }
      function focusNode(id) {
        setSelected(id)
        const position = positions[id]
        if (position) setView(current => { const scale = Math.max(0.85, current.scale); return { scale, x: 24 - position.x * scale, y: 24 - position.y * scale } })
      }
      async function recognizeNodes() {
        if (busy || !raw) return
        setBusy(true)
        setError('')
        try {
          const result = await post('/workflow-bindings', { file, refreshNodes: true, revision })
          setRaw(result.workflow)
          setFields(result.fields || [])
          setRevision(result.revision)
          const count = result.discovery?.recognized || 0
          setRecognition(count ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.5cbaa371", { p0: count }) : ('已识别 ' + count + ' 种节点')) : (globalThis.__dshTavernT?.("imageSettingsFields.97c60ab3") ?? "ComfyUI 未返回节点定义，可继续编辑工作流参数。"))
        } catch (e) { setError(String(e?.message ?? e)) }
        finally { setBusy(false) }
      }
      React.useEffect(() => {
        const key = event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save() }
        }
        const target = embedded ? editorRef.current : document
        target?.addEventListener('keydown', key, true)
        return () => target?.removeEventListener('keydown', key, true)
      })
      function changeZoom(amount) {
        setView(current => Object.assign({}, current, { scale: Math.max(0.2, Math.min(2.5, current.scale + amount)) }))
      }
      function resetView() {
        setView({ x: 36, y: 36, scale: 1 })
      }
      function fitView() {
        const box = canvasRef.current
        if (!box || !ids.length) { resetView(); return }
        const xs = ids.map(id => positions[id]?.x ?? 0), ys = ids.map(id => positions[id]?.y ?? 0)
        const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys)
        const scale = Math.max(0.2, Math.min(1.4, Math.min((box.clientWidth - 70) / (maxX - minX + nodeWidth + 80), (box.clientHeight - 70) / (maxY - minY + 180))))
        setView({ x: 35 - minX * scale, y: 35 - minY * scale, scale })
      }
      function beginDrag(event, id) {
        if (busy) return
        if (event.button !== undefined && event.button !== 0) return
        event.preventDefault?.()
        setSelected(id)
        setDrag({ kind: 'node', id, startX: event.clientX, startY: event.clientY, origin: positions[id] || { x: 0, y: 0 } })
      }
      function beginPan(event) {
        if (event.target !== event.currentTarget || (event.button !== undefined && event.button !== 0)) return
        setDrag({ kind: 'pan', startX: event.clientX, startY: event.clientY, origin: { x: view.x, y: view.y } })
      }
      function movePointer(event) {
        if (busy || !drag) return
        const dx = (event.clientX - drag.startX) / (drag.kind === 'node' ? view.scale : 1)
        const dy = (event.clientY - drag.startY) / (drag.kind === 'node' ? view.scale : 1)
        if (drag.kind === 'node') setPositions(current => Object.assign({}, current, { [drag.id]: { x: Math.max(-100000, Math.min(100000, drag.origin.x + dx)), y: Math.max(-100000, Math.min(100000, drag.origin.y + dy)) } }))
        else setView(current => Object.assign({}, current, { x: drag.origin.x + dx, y: drag.origin.y + dy }))
      }
      function save() {
        if (!raw || busy) return
        const inputs = {}
        for (const [id, fields] of Object.entries(draft)) {
          for (const [field, typed] of Object.entries(fields)) {
            const original = nodes[id]?.inputs?.[field]
            if (typeof original === 'string') {
              if (String(typed) !== original) (inputs[id] ||= {})[field] = String(typed)
            } else if (typeof original === 'number') {
              if (String(typed).trim() === '') { setError((globalThis.__dshTavernT?.("imageSettingsFields.94de31f6") ?? "数字参数不能为空。")); return }
              const number = Number(typed)
              if (Number.isFinite(number) && number !== original) (inputs[id] ||= {})[field] = number
              else if (!Number.isFinite(number)) { setError((globalThis.__dshTavernT?.("imageSettingsFields.9b78e8e8") ?? "请输入有效数字后再保存。")); return }
            } else if (typeof original === 'boolean') {
              const bool = typed === true || typed === 'true'
              if (bool !== original) (inputs[id] ||= {})[field] = bool
            }
          }
        }
        const moved = {}
        for (const [id, position] of Object.entries(positions)) {
          const before = initialPositions.current[id]
          if (!before || before.x !== position.x || before.y !== position.y) moved[id] = { x: position.x, y: position.y }
        }
        setBusy(true); setError('')
        const patch = { inputs, positions: moved, connections, loras: Object.values(loraDraft),
          ...(dynamicDraft !== null ? { dynamicImages: dynamicDraft } : {}), ...(referenceDraft ? { referenceImages: referenceDraft } : {}),
          ...(outputDraft ? { outputNode: outputDraft } : {}) }
        Promise.resolve(post('/workflow-graph', { file, patch, revision })).then(result => {
          if (!result?.ok) throw new Error(result?.error || (globalThis.__dshTavernT?.("imageSettingsFields.40525a73") ?? "保存失败"))
          const workflow = result.workflow || raw
          setRaw(workflow); setRevision(String(result.revision || revision)); setDraft({})
          setFields(result.fields || []); setReferenceDraft(null); setOutputDraft(''); setConnections([]); setLoraDraft({}); setDynamicDraft(null)
          initialPositions.current = JSON.parse(JSON.stringify(positions))
          props?.onSaved?.(workflow)
        }).catch(e => setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: String(e?.message ?? e) }) : ('保存失败：' + String(e?.message ?? e))))).finally(() => setBusy(false))
      }
      const chosen = nodes[selected]
      const primitiveFields = chosen ? Object.entries(chosen.inputs || {}).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value) || value === null) : []
      const chosenFields = new Map(fields.filter(field => field.node === selected).map(field => [field.input, field]))
      const schema = raw?.nodeSchemas?.[chosen?.class_type]
      const referenceFields = referenceDraft ?? raw?.bindings?.referenceImages ?? []
      const results = ids.filter(id => {
        const category = nodeColor(nodes[id].class_type)
        return filter === 'all' || filter === 'text' && category === colors.prompt || filter === 'image' && fields.some(field => field.node === id && field.image) || filter === 'lora' && /lora/i.test(nodes[id].class_type)
      }).filter(id => {
        const query = nodeSearch.trim().toLowerCase()
        const node = nodes[id]
        return [id, node.class_type, node._meta?.title, ...Object.keys(node.inputs || {})].some(value => String(value || '').toLowerCase().includes(query))
      })
      function referenceBinding(field) {
        const index = referenceFields.findIndex(item => String(item.node) === selected && item.input === field)
        setReferenceDraft(index >= 0 ? referenceFields.filter((_, at) => index !== at) : [...referenceFields, { node: selected, input: field }])
      }
      function insertPromptToken(field, value, token) {
        const text = inputValue(selected, field, value)
        if (!text.includes(token)) setField(selected, field, [text, token].filter(Boolean).join('\n'))
      }
      const typeStyle = type => ({ borderLeft: '4px solid ' + nodeColor(type) })
      const button = { background: 'var(--dsw-specific-input-major, Canvas)', color: 'var(--dsw-alias-label-primary, CanvasText)', border: '1px solid var(--dsw-alias-border-l2, ButtonBorder)', borderRadius: '7px', padding: '6px 10px', cursor: 'pointer', fontSize: '12px' }
      return h('div', { ref: editorRef, tabIndex: -1, 'data-workflow-editor': true, className: 'dti-workflow-editor', role: embedded ? 'region' : 'dialog', 'aria-modal': embedded ? undefined : 'true', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.847c8a27") ?? "工作流可视化编辑器"), style: embedded ? { position: 'relative', height: 'min(80vh, 900px)', minHeight: 560 } : { position: 'fixed', inset: '48px 12px 12px', zIndex: 2147483200 } },
        h('header', { className: 'dti-workflow-editor-header' },
          h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.57ae57d6") ?? "关闭工作流图"), disabled: busy, className: 'dti-secondary', onClick: close }, embedded ? (globalThis.__dshTavernT?.("imageSettingsFields.bdee5ea9") ?? "收起节点图") : (globalThis.__dshTavernT?.("imageSettingsFields.f3b15420") ?? "返回设置")),
          h('strong', { className: 'dti-workflow-editor-title' }, file.split(/[\\/]/).pop()),
          h('span', { role: 'status', className: 'dti-status-chip', 'data-tone': isDirty() ? 'warning' : 'neutral' },
            isDirty() ? (globalThis.__dshTavernT?.("common.b2680641") ?? "有未保存修改") : (raw ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.d592960c", { p0: ids.length, p1: links.length }) : (ids.length + ' 节点 · ' + links.length + ' 连线')) : (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))),
          h('div', { className: 'dti-workflow-editor-tools', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.7d60c223") ?? "画布视图") },
            h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT?.("assetPackFigureUi.11f8516f") ?? "缩小"), disabled: busy, className: 'dti-secondary', onClick: () => changeZoom(-0.15) }, '−'),
            h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT?.("assetPackFigureUi.d7f48a05") ?? "放大"), disabled: busy, className: 'dti-secondary', onClick: () => changeZoom(0.15) }, '+'),
            h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.aafe57b1") ?? "适配画布"), disabled: busy, className: 'dti-secondary', onClick: fitView }, (globalThis.__dshTavernT?.("imageSettingsFields.b72c8bf4") ?? "适配")),
            h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.89c9eeaf") ?? "重置视图"), disabled: busy, className: 'dti-secondary', onClick: resetView }, (globalThis.__dshTavernT?.("imageSettingsFields.3d813453") ?? "重置"))),
          h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.e1688636") ?? "保存工作流图"), disabled: !raw || !isDirty() || busy, className: 'dti-primary', onClick: save }, busy ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存")),
        ),
          h('div', { className: 'dti-workflow-body' },
          h('div', { ref: canvasRef, role: 'application', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.4c06bc19") ?? "工作流节点画布"), className: 'dti-workflow-canvas',
            'data-panning': drag?.kind === 'pan' || undefined, onMouseDown: event => { if (!busy) beginPan(event) }, onMouseMove: movePointer,
            onMouseUp: () => setDrag(null), onMouseLeave: () => setDrag(null), onWheel: event => {
              event.preventDefault?.(); if (!busy) changeZoom(event.deltaY < 0 ? 0.08 : -0.08)
            } },
            error ? h('div', { role: 'alert', style: { position: 'absolute', zIndex: 4, top: '12px', left: '12px', color: 'var(--dsw-alias-state-error-primary)', background: 'var(--dsw-specific-input-major, Canvas)', border: '1px solid var(--dsw-alias-border-l2, ButtonBorder)', borderRadius: '7px', padding: '8px 12px', fontSize: '12px' } }, error) : null,
            raw ? h('div', { style: { position: 'absolute', left: 0, top: 0, transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')', transformOrigin: '0 0' } },
              h('svg', { 'aria-hidden': 'true', width: 1, height: 1, style: { position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' } },
                h('defs', null, h('marker', { id: 'workflow-graph-arrow', markerWidth: 8, markerHeight: 8, refX: 6, refY: 3, orient: 'auto', markerUnits: 'strokeWidth' }, h('path', { d: 'M0,0 L0,6 L7,3 z', fill: 'var(--dsw-alias-label-tertiary, GrayText)' }))),
                links.map((link, index) => {
                  const from = positions[link.source] || { x: 0, y: 0 }, to = positions[link.target] || { x: 0, y: 0 }
                  const x1 = from.x + nodeWidth, y1 = from.y + 56, x2 = to.x, y2 = to.y + 56, curve = Math.max(50, Math.abs(x2 - x1) * 0.45)
                  return h('path', { key: index, d: 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + curve) + ' ' + y1 + ', ' + (x2 - curve) + ' ' + y2 + ', ' + x2 + ' ' + y2, fill: 'none', stroke: 'var(--dsw-alias-label-tertiary, GrayText)', strokeWidth: selected === link.source || selected === link.target ? 3.5 : 1.6, opacity: !selected || selected === link.source || selected === link.target ? 0.95 : 0.22, markerEnd: 'url(#workflow-graph-arrow)' })
                })),
              ids.map((id, index) => {
                const node = nodes[id], position = positions[id] || { x: 0, y: 0 }, classType = node.class_type || (globalThis.__dshTavernT?.("imageSettingsFields.e27f1d70") ?? "未知节点")
                const primitiveCount = Object.values(node.inputs || {}).filter(value => value === null || ['string', 'number', 'boolean'].includes(typeof value)).length
                return h('div', { key: id, role: 'button', tabIndex: 0, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.cac87835", { p0: id, p1: classType }) : ('节点 ' + id + ' ' + classType)), onClick: () => setSelected(id), onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault?.(); setSelected(id) } }, onMouseDown: event => { if (!busy) beginDrag(event, id) }, onMouseMove: movePointer, onMouseUp: () => setDrag(null), style: { position: 'absolute', left: position.x, top: position.y, width: nodeWidth, boxSizing: 'border-box', border: '1px solid ' + (selected === id ? 'var(--dsw-alias-label-primary, CanvasText)' : nodeColor(classType)), borderRadius: '9px', background: 'var(--dsw-specific-input-major, Canvas)', boxShadow: selected === id ? '0 0 0 2px color-mix(in srgb, var(--dsw-alias-label-tertiary, GrayText) 28%, transparent), 0 8px 24px #0009' : '0 6px 18px #0008', overflow: 'hidden', cursor: drag?.id === id ? 'grabbing' : 'grab' } },
                  h('div', { style: Object.assign({ padding: '9px 11px', background: 'var(--dsw-specific-input-major, Canvas)', fontWeight: 650, fontSize: '12px', display: 'flex', justifyContent: 'space-between', gap: '8px' }, typeStyle(classType)) }, h('span', null, classType), h('span', { style: { color: 'var(--dsw-alias-label-secondary, GrayText)', fontWeight: 400 } }, '#' + id)),
                  h('div', { style: { padding: '8px 11px', color: 'var(--dsw-alias-label-secondary, GrayText)', fontSize: '11px', lineHeight: '1.5' } }, primitiveCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.838d6a48", { p0: primitiveCount }) : (primitiveCount + ' 个可编辑参数')) : (globalThis.__dshTavernT?.("imageSettingsFields.bfb28fc5") ?? "参数由连线提供"), node._meta?.title ? h('div', { style: { marginTop: '3px', color: 'var(--dsw-alias-label-tertiary, GrayText)' } }, node._meta.title) : null,
                    referenceFields.some(item => String(item.node) === id) ? h('strong', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.198f3ffc", { p0: referenceFields.findIndex(item => String(item.node) === id) + 1 }) : ('输入图片 ' + (referenceFields.findIndex(item => String(item.node) === id) + 1)))) : null,
                    Object.entries(node.inputs || {}).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value)).slice(0, 2).map(([field, value]) => h('div', { key: field, title: String(value), style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, field + ': ' + inputValue(id, field, value)))),
                )
              }),
            ) : h('div', { style: { padding: '24px', color: 'var(--dsw-alias-label-secondary, GrayText)', fontSize: '13px' } }, error || (globalThis.__dshTavernT?.("imageSettingsFields.d9adc7c6") ?? "正在读取工作流…")),
          ),
          h('aside', { className: 'dti-workflow-inspector', 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.4cbd37d6") ?? "节点属性") },
            h('h3', null, (globalThis.__dshTavernT?.("imageSettingsFields.4cbd37d6") ?? "节点属性")),
            h('input', { 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.b4938f0d") ?? "查找工作流节点"), placeholder: (globalThis.__dshTavernT?.("imageSettingsFields.de67206b") ?? "查找节点或字段"), value: nodeSearch, style: { ...S.input, width: '100%', boxSizing: 'border-box' },
              onChange: event => setNodeSearch(event.target.value) }),
            nodeSearch.trim() ? h('div', { style: { ...PROMPT_FIELDS, maxHeight: 160, overflow: 'auto' } }, results.length
              ? results.map(id => h('button', { key: id, type: 'button', style: button, onClick: () => focusNode(id) }, '#' + id + ' ' + (nodes[id]._meta?.title || nodes[id].class_type)))
              : h('small', null, (globalThis.__dshTavernT?.("imageSettingsFields.eb4e0237") ?? "没有匹配节点"))) : null,
            recognition ? h('p', { role: 'status', style: STRUCTURE_MUTED }, recognition) : null,
            h('details', null, h('summary', { style: PROMPT_DISCLOSURE }, (globalThis.__dshTavernT?.("imageSettingsFields.e54524b1") ?? "查找其他节点")),
            h('button', { type: 'button', style: button, disabled: busy, onClick: recognizeNodes }, (globalThis.__dshTavernT?.("imageSettingsFields.6b78b139") ?? "重新识别节点")),
            h('div', { style: S.row }, [['all', (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")], ['text', (globalThis.__dshTavernT?.("common.2f0bb123") ?? "提示词")], ['image', (globalThis.__dshTavernT?.("common.be8da62e") ?? "图片")], ['lora', 'LoRA']].map(([key, label]) =>
              h('button', { key, type: 'button', style: { ...button, fontWeight: filter === key ? 700 : 400 }, onClick: () => setFilter(key) }, label))),
            !nodeSearch.trim() ? h('div', { style: { display: 'grid', gap: 4, maxHeight: 160, overflow: 'auto', margin: '8px 0' } }, results.map(id =>
              h('button', { key: id, type: 'button', style: { ...button, textAlign: 'left' }, onClick: () => focusNode(id) }, '#' + id + ' · ' + (nodes[id]._meta?.title || nodes[id].class_type)))) : null,
            ),
            fields.some(field => field.image) ? h('details', null, h('summary', { style: PROMPT_DISCLOSURE }, (globalThis.__dshTavernT?.("imageSettingsFields.f6364a38") ?? "图生图设置")),
            h('label', { style: { ...STRUCTURE_MUTED, display: 'flex', gap: 6, margin: '8px 0' } },
              h('input', { type: 'checkbox', checked: (dynamicDraft ?? raw?.dynamicImages) !== false, disabled: busy,
                onChange: event => setDynamicDraft(event.target.checked) }), (globalThis.__dshTavernT?.("imageSettingsFields.efd5ca51") ?? "按输入数量展开多图节点"))) : null,
            chosen ? h('div', null,
              h('div', { style: { padding: '10px', borderRadius: '8px', background: 'var(--dsw-specific-input-major, Canvas)', borderLeft: '4px solid ' + nodeColor(chosen.class_type), marginBottom: '12px' } },
                h('div', { style: { fontSize: '13px', fontWeight: 650 } }, chosen._meta?.title || chosen.class_type || (globalThis.__dshTavernT?.("imageSettingsFields.e27f1d70") ?? "未知节点")),
                h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, GrayText)', marginTop: '4px' } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.8ec4d12b", { p0: selected, p1: Object.keys(chosen.inputs || {}).length }) : ('节点 #' + selected + ' · ' + Object.keys(chosen.inputs || {}).length + ' 个输入')))),
              (/SaveImage|PreviewImage/i.test(chosen.class_type) || schema?.outputNode && Object.values(schema.inputs || {}).some(input => input.type === 'IMAGE'))
                ? h('button', { type: 'button', style: button, disabled: busy || (outputDraft || raw.outputNode) === selected,
                  onClick: () => setOutputDraft(selected === raw.outputNode ? '' : selected) },
                  (outputDraft || raw.outputNode) === selected ? (globalThis.__dshTavernT?.("imageSettingsFields.daea542a") ?? "当前图片输出") : (globalThis.__dshTavernT?.("imageSettingsFields.da2b4314") ?? "设为图片输出")) : null,
              primitiveFields.map(([field, value]) => {
                const info = chosenFields.get(field)
                const contract = schema?.inputs?.[field]
                const text = typeof value === 'string' && info?.text === true && !info.image
                const fieldValue = inputValue(selected, field, value)
                const common = { disabled: busy || info?.editable === false, 'aria-label': field,
                  style: { ...S.input, width: '100%', boxSizing: 'border-box' } }
                const choices = contract?.choices || []
                const large = text && (contract?.multiline || fieldValue.length > 100)
                const write = event => setField(selected, field, event.target.value)
                const control = value === null ? h('small', null, (globalThis.__dshTavernT?.("imageSettingsFields.f152f119") ?? "空值"))
                  : typeof value === 'boolean' ? h('input', { ...common, type: 'checkbox',
                    checked: fieldValue === 'true', onChange: event => setField(selected, field, event.target.checked) })
                  : choices.length ? h('select', { ...common, value: fieldValue, onChange: write },
                    [...new Set([fieldValue, ...choices])].map(option => h('option', { key: option, value: option }, option)))
                  : h(large ? 'textarea' : 'input', { ...common, type: typeof value === 'number' ? 'number' : 'text',
                    min: contract?.min, max: contract?.max, step: contract?.step || 'any', value: fieldValue, onChange: write });
                const slot = referenceFields.findIndex(item => String(item.node) === selected && item.input === field)
                return h('div', { key: field, style: { marginBottom: 12 } },
                  promptField(field + ' · ' + (info?.image ? (globalThis.__dshTavernT?.("imageSettingsFields.99f106d4") ?? "图片加载") : contract?.type || typeof value), control),
                  text && info?.editable !== false ? h('div', { style: S.row }, ['%prompt', '%negative'].map(token =>
                    h('button', { key: token, type: 'button', style: button, disabled: busy, onClick: () => insertPromptToken(field, value, token) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.417033c2", { p0: token }) : ('插入 ' + token))))) : null,
                  (info?.image || slot >= 0) && typeof value === 'string' ? h('button', { type: 'button', style: button, disabled: busy,
                    onClick: () => referenceBinding(field) }, slot >= 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.62982ceb", { p0: slot + 1 }) : ('移除参考图 ' + (slot + 1) + ' 接入')) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.0461f7c2", { p0: referenceFields.length + 1 }) : ('接入参考图 ' + (referenceFields.length + 1)))) : null)
              }),
              (raw.bindings?.loras || []).filter(item => String(item.node) === selected).map(item => {
                const key = imageLoraKey(item), value = loraDraft[key] || item
                const change = patch => setLoraDraft(current => ({ ...current, [key]: { ...(current[key] || item), ...patch } }))
                return h('details', { key, style: { ...S.card, padding: 8 } }, h('summary', null, value.name || (globalThis.__dshTavernT?.("imageSettingsFields.b4057d64") ?? "LoRA 槽位")),
                  promptField((globalThis.__dshTavernT?.("common.42a7b739") ?? "LoRA 文件"), h('input', { style: S.input, value: value.name, onChange: event => change({ name: event.target.value }) })),
                  h('label', null, h('input', { type: 'checkbox', checked: value.enabled !== false, onChange: event => change({ enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")),
                  ...['strengthModel', ...(value.strengthClip !== undefined ? ['strengthClip'] : [])].map(field => promptField(field === 'strengthModel' ? (globalThis.__dshTavernT?.("imageSettingsFields.fcba29bd") ?? "模型强度") : (globalThis.__dshTavernT?.("imageSettingsFields.22e444eb") ?? "CLIP 强度"),
                    h('input', { type: 'number', step: 0.05, style: S.input, value: value[field] ?? 1, onChange: event => change({ [field]: Number(event.target.value) }) }))))
              }),
              schema ? h('details', { style: S.card }, h('summary', null, (globalThis.__dshTavernT?.("imageSettingsFields.70f8f1b9") ?? "输入连线")),
                Object.entries(schema.inputs || {}).filter(([, contract]) => contract.type !== 'COMFY_AUTOGROW_V3').map(([field, contract]) => {
                  const current = displayNodes[selected].inputs[field]
                  const selectedLink = Array.isArray(current) ? JSON.stringify(current) : ''
                  const options = ids.filter(id => id !== selected).flatMap(id => (raw.nodeSchemas?.[nodes[id].class_type]?.outputs || []).flatMap((type, output) =>
                    type === contract.type || type === '*' || contract.type === '*' ? [{ id, output, type }] : []))
                  if (!options.length && !selectedLink) return null
                  return promptField(field + ' · ' + contract.type, h('select', { key: field, style: { ...S.input, width: '100%' }, value: selectedLink, disabled: busy,
                    'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.7f4007a1", { p0: field }) : ('连线 ' + field)), onChange: event => {
                      if (!event.target.value) return
                      const [source, output] = JSON.parse(event.target.value)
                      setConnections(items => [...items.filter(item => item.node !== selected || item.input !== field), { node: selected, input: field, source: String(source), output }])
                    } }, h('option', { value: '' }, Object.hasOwn(chosen.inputs, field) ? (globalThis.__dshTavernT?.("imageSettingsFields.560f5e28") ?? "使用当前参数") : (globalThis.__dshTavernT?.("common.f2f3e980") ?? "未连接")),
                    selectedLink && !options.some(item => JSON.stringify([item.id, item.output]) === selectedLink) ? h('option', { value: selectedLink }, (globalThis.__dshTavernT?.("imageSettingsFields.564f2b71") ?? "当前连接")) : null,
                    options.map(item => h('option', { key: item.id + ':' + item.output, value: JSON.stringify([item.id, item.output]) }, '#' + item.id + ' · ' + (nodes[item.id]._meta?.title || nodes[item.id].class_type) + ' [' + item.output + ']'))))
                })) : null,
              h('div', { style: PROMPT_FIELDS },
                links.filter(link => link.target === selected || link.source === selected).map(link => {
                  const incoming = link.target === selected
                  const other = incoming ? link.source : link.target
                  const type = incoming ? chosenFields.get(link.field)?.type : raw.nodeSchemas?.[nodes[other].class_type]?.inputs?.[link.field]?.type
                  return h('button', { key: link.target + ':' + link.field, type: 'button', style: button, onClick: () => focusNode(other) },
                    (incoming ? (globalThis.__dshTavernT?.("imageSettingsFields.5b89b6f5") ?? "来自 #") : (globalThis.__dshTavernT?.("imageSettingsFields.a33e5d8a") ?? "连到 #")) + other + ' · ' + link.field + (type ? ' · ' + type : ''))
                })),
            ) : h('div', { style: { color: 'var(--dsw-alias-label-secondary, GrayText)', fontSize: '12px', lineHeight: 1.6 } }, (globalThis.__dshTavernT?.("imageSettingsFields.f6492a74") ?? "点选画布中的节点查看参数。可拖动节点调整布局，滚轮缩放，拖动画布空白处平移。")),
            error ? h('div', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px', marginTop: '12px' } }, error) : null,
          ),
        ),
      )
    }

    /** One local reference per library object; binding is saved with the existing draft.
     *  field='characterOutfitImage' edits a character's own outfit sheet (角色×服装设定图), sharing the outfit's 一致性补充.
     *  lent {picture, borrowed}: the picture Tavern's asset library lends a linked figure here (state.figurePictures). A 设定图
     *  is what pictures use, changed in the asset library; a borrowed 立绘 stands in until a picture is uploaded here. */
    function ReferenceImageEditor({ value = {}, label, onChange, field = 'referenceImage', noun = (globalThis.__dshTavernT?.("common.5149ae9c") ?? "参考图"), heading = (globalThis.__dshTavernT?.("imageSettingsFields.2dbf3dca") ?? "（每个对象一张）"), consistency = true, compact = false, hidePreview = false, lent = null, temporary = false, onUploadingChange }) {
      const [busy, setBusy] = React.useState(false)
      React.useEffect(() => { onUploadingChange?.(busy); return () => onUploadingChange?.(false) }, [busy, onUploadingChange])
      const [note, setNote] = React.useState('')
      const epoch = React.useRef(0)
      React.useEffect(() => () => { epoch.current += 1 }, [])
      const image = value[field]
      const imageId = /^[a-f0-9]{64}$/i.test(String(image?.id || '')) ? image.id : ''
      const shown = lent?.picture && (!lent.borrowed || !imageId) ? lent.picture : null
      const settei = Boolean(shown && !lent.borrowed)
      const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: '7px', background: 'var(--dsw-specific-input-major)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l2)', fontFamily: 'inherit', fontSize: '12px' }
      async function upload(event) {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        const request = ++epoch.current
        const mediaType = file.type || ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' })[String(file.name).split('.').pop().toLowerCase()]
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(mediaType)) { setBusy(false); setNote((globalThis.__dshTavernT?.("imageSettingsFields.c612be97") ?? "请选择 PNG、JPEG 或 WebP 图片")); return }
        if (!file.size || file.size > 32 * 1024 * 1024) { setBusy(false); setNote((globalThis.__dshTavernT?.("imageSettingsFields.44ef898d") ?? "参考图不能为空，且每张不能超过 32 MiB")); return }
        setBusy(true)
        setNote((globalThis.__dshTavernT?.("imageSettingsFields.aa2ab3d3") ?? "正在上传参考图…"))
        try {
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result || ''))
            reader.onerror = () => reject(new Error((globalThis.__dshTavernT?.("assetPackFigureUi.a338bfb6") ?? "无法读取这张图片")))
            reader.readAsDataURL(file)
          })
          if (request !== epoch.current) return
          const result = await jsonFetch(BASE + '/reference-image', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ data, mediaType, name: file.name }),
          })
          if (request !== epoch.current) return
          if (!result?.ok || !/^[a-f0-9]{64}$/i.test(String(result.referenceImage?.id || ''))) throw new Error(result?.error || (globalThis.__dshTavernT?.("imageSettingsFields.e6a74b37") ?? "服务器没有返回有效的参考图"))
          onChange({ [field]: result.referenceImage })
          setNote(temporary ? (globalThis.__dshTavernT?.("imageSettingsFields.0ec43f15") ?? "本次生图会使用这张参考图") : (globalThis.__dshTavernT?.("imageSettingsFields.ae936cd7") ?? "参考图已加入草稿，请保存人物库／服装库"))
        } catch (error) {
          if (request === epoch.current) setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1c94424c", { p0: error?.message || error }) : ('上传失败：' + (error?.message || error))))
        } finally { if (request === epoch.current) setBusy(false) }
      }
      const previewId = shown ? shown.id : imageId
      const preview = previewId && !hidePreview ? h('img', { src: BASE + '/reference-image?id=' + encodeURIComponent(previewId), alt: label + noun,
        style: compact ? undefined : { display: 'block', maxWidth: '180px', maxHeight: '160px', objectFit: 'contain', borderRadius: '7px', marginBottom: '7px' } }) : null
      const caption = shown ? (settei ? (globalThis.__dshTavernT?.("imageSettingsFields.58d3f660") ?? "素材库设定图，在素材库人物页更换") : (globalThis.__dshTavernT?.("imageSettingsFields.2e9bc31d") ?? "借用素材库立绘，上传后改用上传的图")) : imageId ? image.name || (globalThis.__dshTavernT?.("imageSettingsFields.1a280282") ?? "已上传参考图") : ''
      const controls = h('div', null,
        h('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px' } }, compact ? noun : label + noun + heading),
        compact ? null : preview,
        caption ? h('div', { style: { fontSize: '11px', overflowWrap: 'anywhere', marginBottom: '4px' } }, caption) : null,
        settei ? null : h('label', { style: { display: 'inline-flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', fontSize: '12px' } },
          compact && !busy ? null : busy ? (globalThis.__dshTavernT?.("common.670f6d26") ?? "上传中…") : imageId ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.5f1675c5", { p0: noun }) : ('替换' + noun)) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.091bdf2f", { p0: noun }) : ('上传' + noun)),
          h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.de825739", { p0: label, p1: noun }) : (label + '上传' + noun)),
            disabled: busy, onChange: upload, style: { maxWidth: '100%', fontSize: 12 } })),
        imageId || busy ? h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.e06ba220", { p0: label, p1: noun }) : (label + '移除' + noun)), style: { marginLeft: '5px', fontSize: '12px' }, onClick: () => {
          epoch.current += 1
          setBusy(false)
          onChange({ [field]: null })
          setNote(temporary ? (globalThis.__dshTavernT?.("imageSettingsFields.b1bcbf64") ?? "已移除本次参考图") : (globalThis.__dshTavernT?.("imageSettingsFields.16bb1324") ?? "已从草稿解绑，保存后生效；历史参考图不会删除"))
        } }, (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除")) : null,
        note ? h('div', { role: 'status', style: { fontSize: '12px', marginTop: '4px', overflowWrap: 'anywhere' } }, note) : null)
      return h('section', { 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1b028de0", { p0: label + noun }) : (label + noun + '设置')), className: compact ? 'dti-roster-reference' : 'dti-reference-fields' },
        compact ? h('div', { className: 'dti-roster-reference-media' }, preview, controls) : controls,
        consistency ? h('label', { style: { display: 'block', fontSize: '12px', marginTop: compact ? 0 : '8px' } }, (globalThis.__dshTavernT?.("imageSettingsFields.b73660e4") ?? "一致性补充（可选）"),
          h('textarea', { 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.b464e92a", { p0: label }) : (label + '一致性补充')), value: value.consistencyText || '', rows: 2,
            placeholder: compact ? (globalThis.__dshTavernT?.("imageSettingsFields.fc77df82") ?? "需要保持的角色特征") : (globalThis.__dshTavernT?.("imageSettingsFields.c76149d8") ?? "补充需要保持的特征；动作、背景及正文明确的变化仍以剧情为准"),
            style: inputStyle, onChange: event => onChange({ consistencyText: event.target.value }) })) : null,
        !compact ? h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', marginTop: '5px' } },
          (globalThis.__dshTavernT?.("imageSettingsFields.a9257e02") ?? "参考图仅本机保存，不随导出迁移。上传和移除后请保存人物库／服装库。")) : null)

    }

    const OUTFIT_PROMPT_PARTS = [['upper', (globalThis.__dshTavernT?.("assetPackFigureUi.0a357685") ?? "上衣")], ['upperBack', (globalThis.__dshTavernT?.("common.f2d78a54") ?? "上衣背面")], ['lower', (globalThis.__dshTavernT?.("assetPackFigureUi.84a3ea04") ?? "下装")], ['lowerBack', (globalThis.__dshTavernT?.("common.91683487") ?? "下装背面")], ['shoes', (globalThis.__dshTavernT?.("assetPackFigureUi.8e486741") ?? "鞋袜")], ['accessory', (globalThis.__dshTavernT?.("assetPackFigureUi.004efa60") ?? "配饰")], ['full', (globalThis.__dshTavernT?.("imageSettingsFields.0a538007") ?? "整套")], ['back', (globalThis.__dshTavernT?.("assetPackFigureUi.2d9ca5c2") ?? "背面")]]
    const LIBRARY_PROMPT_PARTS = {
      '角色': [['face', (globalThis.__dshTavernT?.("imageSettingsFields.03feefb6") ?? "外貌正面")], ['faceBack', (globalThis.__dshTavernT?.("imageSettingsFields.f6a05867") ?? "外貌背面")], ['bodySFW', (globalThis.__dshTavernT?.("imageSettingsFields.76cfdd6f") ?? "穿衣上身正面")], ['bodySFWBack', (globalThis.__dshTavernT?.("imageSettingsFields.311885ab") ?? "穿衣上身背面")],
        ['lowerSFW', (globalThis.__dshTavernT?.("imageSettingsFields.0516aa2a") ?? "穿衣下身正面")], ['lowerSFWBack', (globalThis.__dshTavernT?.("imageSettingsFields.163d1a6a") ?? "穿衣下身背面")], ['bodyNSFW', (globalThis.__dshTavernT?.("imageSettingsFields.accab713") ?? "裸露上身正面")], ['bodyNSFWBack', (globalThis.__dshTavernT?.("imageSettingsFields.52c3202b") ?? "裸露上身背面")],
        ['lowerNSFW', (globalThis.__dshTavernT?.("imageSettingsFields.0181e4da") ?? "裸露下身正面")], ['lowerNSFWBack', (globalThis.__dshTavernT?.("imageSettingsFields.f3f7f4b0") ?? "裸露下身背面")], ['feature', (globalThis.__dshTavernT?.("imageSettingsFields.e9588213") ?? "性格（规划用）")]],
      // 两套服装库字段已统一，编辑面板共用同一份字段表。
      '服装': OUTFIT_PROMPT_PARTS,
      '通用服装': OUTFIT_PROMPT_PARTS,
    }

    function LibraryPromptEditor({ record, kind, mode, traitMode, editable, detailsEditable, onChange }) {
      const custom = libraryPromptOverride(record) !== null
      const character = kind === '角色'
      const kindLabel = globalThis.__dshTavernI18n?.translateText?.(kind) ?? kind
      // 通用服装与角色服装同字段；旧 body/fullBack 数据在这里先归一，编辑面板不会显示成空。
      const parts = character ? record.traits || {} : normalizeOutfitParts(record)
      const fields = (LIBRARY_PROMPT_PARTS[kind] || LIBRARY_PROMPT_PARTS['服装'] || []).filter(([key]) => !['accessory', 'full', 'back'].includes(key) || parts[key])
      const filled = fields.filter(([key]) => String(parts[key] || '').trim())
      const [view, setView] = React.useState(() => !custom && filled.length > 1 ? 'all' : 'prompt')
      const [selected, select] = React.useState('')
      const updatePart = (key, value) => onChange(character ? { traits: { ...parts, [key]: value } } : { [key]: value })
      const fallback = character ? characterLibraryPrompt(record, { mode, traitMode })
        : outfitLibraryPrompt(record, { mode })
      const imageDetails = libraryImageDetails(record)
      const editor = (label, value, onEdit, rows, readOnly = false) => h('label', { style: { display: 'grid', gap: 4, margin: '8px 0', minWidth: 0 } },
        h('span', { style: { fontSize: 12, fontWeight: 600 } }, label),
        h('textarea', { 'aria-label': kind + label, value, rows, maxLength: 8000, readOnly,
          onChange: event => onEdit(event.target.value),
          style: { ...S.input, width: '100%', boxSizing: 'border-box', resize: 'vertical', maxHeight: 'min(42vh, 300px)', fontFamily: 'inherit' } }))
      return h('div', { className: 'dti-library-prompt', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.e40f21b5", { p0: kind }) : (kind + '提示词')) },
        h('div', { style: STRUCTURE_MUTED }, character ? (globalThis.__dshTavernT?.("imageSettingsFields.bdf88719") ?? "人物栏只写长相和体型。衣服填在服装里。") : !custom && !filled.length ? (globalThis.__dshTavernT?.("imageSettingsFields.a501164d") ?? "这套服装还没有描述。打开「全部资料」填写上衣、下装和鞋袜，否则生图模型会自行决定穿着。") : (globalThis.__dshTavernT?.("imageSettingsFields.58059a2c") ?? "背影按部位使用背面描述，空白部位沿用正面。")),
        h('div', { className: 'dti-library-prompt-switch' },
          [['prompt', (globalThis.__dshTavernT?.("imageSettingsFields.0476e9de") ?? "生图原文")], ['all', (globalThis.__dshTavernT?.("imageSettingsFields.4a545853") ?? "全部资料")]].map(([key, label]) => h('button', { key, type: 'button',
            'aria-pressed': view === key, onClick: () => setView(key) }, label))),
        view === 'prompt' ? h(React.Fragment, null,
          editor((globalThis.__dshTavernT?.("common.dee4af59") ?? "正面提示词"), custom ? record.imagePrompt : fallback, imagePrompt => onChange({ imagePrompt }), 4, !editable),
          h('div', { style: { ...S.row, justifyContent: 'space-between', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } },
            h('span', null, !editable ? (globalThis.__dshTavernT?.("imageSettingsFields.85e814ba") ?? "重启后可编辑整段提示词") : custom ? (globalThis.__dshTavernT?.("imageSettingsFields.e30929bf") ?? "自定义原文") : (globalThis.__dshTavernT?.("imageSettingsFields.75c42dc3") ?? "默认片段 · 直接编辑即可替换")),
            editable && custom ? h('button', { type: 'button', style: buttonStyle, onClick: () => onChange({ imagePrompt: undefined }) }, (globalThis.__dshTavernT?.("imageSettingsFields.336c024f") ?? "恢复默认片段")) : null),
          editor((globalThis.__dshTavernT?.("common.0abf4d86") ?? "负面提示词"), parts.negative || '', value => updatePart('negative', value), 2))
          : h('section', { 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.b443f369", { p0: kind }) : (kind + '全部资料')) },
            h('div', { className: 'dti-library-parts' },
              custom ? h('button', { type: 'button', style: S.tab(false), onClick: () => setView('prompt') },
                h('strong', null, (globalThis.__dshTavernT?.("imageSettingsFields.b8bb3425") ?? "自定义正面 · 当前使用")), h('span', null, record.imagePrompt || (globalThis.__dshTavernT?.("imageSettingsFields.4b35d4e5") ?? "空白"))) : null,
              [...filled, ...(parts.negative ? [['negative', (globalThis.__dshTavernT?.("assetPackFigureUi.1814334f") ?? "负面")]] : [])].map(([key, label]) => h('button', { key, type: 'button',
                style: S.tab(selected === key), 'aria-pressed': selected === key, onClick: () => select(key) },
                h('strong', null, label), h('span', null, parts[key])))),
            h('div', { style: S.row },
              h('select', { 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.379e9d0b", { p0: kind }) : (kind + '资料分节')), style: S.input, value: selected, onChange: event => select(event.target.value) },
                h('option', { value: '' }, (globalThis.__dshTavernT?.("imageSettingsFields.e345aff3") ?? "选择要编辑的资料")),
                [...fields, ['negative', (globalThis.__dshTavernT?.("assetPackFigureUi.1814334f") ?? "负面")]].map(([key, label]) => h('option', { key, value: key }, label)))),
            selected ? editor((globalThis.__dshTavernT?.("imageSettingsFields.49159751") ?? "资料原文"), parts[selected] || '', value => updatePart(selected, value), 4) : null),
        view === 'prompt' && imageDetails.length ? h('div', { style: { ...STRUCTURE_MUTED, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
          (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.7e0c5322", { p0: imageDetails.join('\n') }) : ('生图还会加入：\n' + imageDetails.join('\n')))) : null,
        h(LibraryCustomDetails, { record, editable: detailsEditable, onChange }))
    }

    function LibraryCustomDetails({ record, editable, onChange }) {
      const [selected, select] = React.useState(-1)
      const details = Array.isArray(record.imageDetails) ? record.imageDetails : []
      const current = details[selected]
      const write = imageDetails => onChange({ imageDetails })
      const edit = patch => write(details.map((item, index) => index === selected ? { ...item, ...patch } : item))
      const add = () => {
        write([...details, { name: (globalThis.__dshTavernT?.("imageSettingsFields.b1b25125") ?? "新资料"), text: '', useForImage: false }])
        select(details.length)
      }
      return h('section', { 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.48e1d0da") ?? "自定义资料"), className: 'dti-settings-subsection' },
        h('div', { style: { ...S.row, justifyContent: 'space-between', marginTop: 0 } },
          h('strong', null, (globalThis.__dshTavernT?.("imageSettingsFields.48e1d0da") ?? "自定义资料")),
          h('button', { type: 'button', style: buttonStyle, disabled: !editable || details.length >= 24, onClick: add }, (globalThis.__dshTavernT?.("imageSettingsFields.b32c6c10") ?? "添加资料"))),
        details.length ? h('div', { className: 'dti-library-parts' }, details.map((item, index) =>
          h('button', { key: index, type: 'button', style: S.tab(index === selected), 'aria-pressed': index === selected, onClick: () => select(index) },
            h('strong', null, item.name || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")),
            h('small', null, item.useForImage ? (globalThis.__dshTavernT?.("imageSettingsFields.4dc506d2") ?? "用于生图") : (globalThis.__dshTavernT?.("imageSettingsFields.b024b941") ?? "仅资料")),
            item.text ? h('span', null, item.text) : null))) : null,
        current ? h('fieldset', { disabled: !editable, style: { border: 0, minWidth: 0, padding: 0, margin: 0 } },
          promptField((globalThis.__dshTavernT?.("imageSettingsFields.8f49e3ae") ?? "资料名称"), h('input', { style: S.input, value: current.name, maxLength: 60, onChange: event => edit({ name: event.target.value }) })),
          promptField((globalThis.__dshTavernT?.("imageSettingsFields.d5ade3dd") ?? "资料内容"), h('textarea', { style: promptArea(72), value: current.text, maxLength: 2000, onChange: event => edit({ text: event.target.value }) })),
          h('div', { style: S.row },
            h('label', { style: S.row }, h('input', { type: 'checkbox', checked: current.useForImage, onChange: event => edit({ useForImage: event.target.checked }) }), (globalThis.__dshTavernT?.("imageSettingsFields.4dc506d2") ?? "用于生图")),
            h('button', { type: 'button', style: buttonStyle, onClick: () => { write(details.filter((_, index) => index !== selected)); select(-1) } }, (globalThis.__dshTavernT?.("imageSettingsFields.bc43c139") ?? "删除资料")))) : null)
    }

    // 卡片模式的世界书（原 dsh-tavern-gen）：分册 + 档位，数据在 /dsh-tavern-gen/api。
    // 和游玩模式的世界书是两份独立文件（card-worldbook.json），同一页里切换入口，互不覆盖。

    function CharacterComfyLoras({ value = [], workflows, onChange }) {
      const [names, setNames] = React.useState([])
      const [note, setNote] = React.useState('')
      const listId = React.useId()
      const update = (index, patch) => onChange(value.map((item, at) => at === index ? { ...item, ...patch } : item))
      return h('details', { className: 'dti-setting-section' },
        settingSummary((globalThis.__dshTavernT?.("imageSettingsFields.a670a5ba") ?? "ComfyUI 人物 LoRA"), value.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bdf9c08e", { p0: value.length }) : (value.length + ' 项')) : ''),
        value.map((item, index) => h('div', { key: index, className: 'dti-people-subsection' },
          h('div', { style: S.row },
            h('select', { 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.c4f0c268") ?? "人物 LoRA 工作流"), style: S.input, value: item.workflowId || '', onChange: event => update(index, { workflowId: event.target.value, node: '' }) },
              h('option', { value: '' }, (globalThis.__dshTavernT?.("common.7d28961d") ?? "选择工作流")), workflows.filter(workflow => !workflow.error).map(workflow => h('option', { key: workflow.id, value: workflow.id }, workflow.label || workflow.id))),
            h('label', null, h('input', { type: 'checkbox', checked: item.enabled !== false, onChange: event => update(index, { enabled: event.target.checked }) }), (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")),
            h('button', { type: 'button', style: buttonStyle, onClick: () => onChange(value.filter((_, at) => at !== index)) }, (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"))),
          h('input', { 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.0c8e31c6") ?? "人物 LoRA 文件"), list: listId, style: { ...S.input, width: '100%', boxSizing: 'border-box' }, value: item.name || '', placeholder: (globalThis.__dshTavernT?.("imageSettingsFields.990c5a94") ?? "LoRA 文件名"), onChange: event => update(index, { name: event.target.value }) }),
          h('div', { style: S.row }, ...['strengthModel', 'strengthClip'].map(field => promptField(field === 'strengthModel' ? (globalThis.__dshTavernT?.("imageSettingsFields.fcba29bd") ?? "模型强度") : (globalThis.__dshTavernT?.("imageSettingsFields.22e444eb") ?? "CLIP 强度"), h('input', {
            type: 'number', min: -10, max: 10, step: 0.05, style: { ...S.input, width: 80 }, value: item[field] ?? 1, onChange: event => update(index, { [field]: Number(event.target.value) }) })))),
          h('details', null, h('summary', null, (globalThis.__dshTavernT?.("imageSettingsFields.1505c8b5") ?? "指定加载节点")), h('input', { 'aria-label': (globalThis.__dshTavernT?.("imageSettingsFields.de83b2d8") ?? "人物 LoRA 节点"), style: S.input, value: item.node || '', placeholder: (globalThis.__dshTavernT?.("imageSettingsFields.8083c558") ?? "留空使用唯一 LoRA 链末端"), onChange: event => update(index, { node: event.target.value }) })))),
        h('div', { style: S.row }, h('button', { type: 'button', style: buttonStyle, disabled: value.length >= 12, onClick: () => onChange([...value, { workflowId: workflows.find(item => item.current)?.id || workflows[0]?.id || '', name: '', strengthModel: 1, strengthClip: 1 }]) }, (globalThis.__dshTavernT?.("imageSettingsFields.8c9f162d") ?? "绑定 LoRA")),
          h('button', { type: 'button', style: buttonStyle, onClick: async () => {
            try { const result = await jsonFetch(BASE + '/loras-available', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); setNames(result.loras || []); setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.f8fc4e7e", { p0: result.loras?.length || 0 }) : ('已读取 ' + (result.loras?.length || 0) + ' 个 LoRA'))) }
            catch (error) { setNote(error.message) }
          } }, (globalThis.__dshTavernT?.("common.85568f67") ?? "读取已安装 LoRA"))),
        h('datalist', { id: listId }, names.map(name => h('option', { key: name, value: name }))),
        note ? h('small', { role: 'status' }, note) : null)
    }
