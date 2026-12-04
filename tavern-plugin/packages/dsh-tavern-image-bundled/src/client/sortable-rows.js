    function moveListItem(items, from, to) {
      const next = items.slice()
      next.splice(to, 0, next.splice(from, 1)[0])
      return next
    }

    function SortableRows({ items, itemKey, itemLabel, renderRow, onMove, canMove, disabled, label, ordered, dragOnTitle, className = '', style }) {
      const list = React.useRef(null)
      const drag = React.useRef(null)
      const blockedClick = React.useRef(null)
      const pending = React.useRef(false)
      const [saving, setSaving] = React.useState(false)
      const [announcement, setAnnouncement] = React.useState('')
      const allowed = (from, to) => from !== to && (!canMove || canMove(from, to))

      async function commit(from, to) {
        if (pending.current || !allowed(from, to)) return
        pending.current = true
        setSaving(true)
        try {
          if (await onMove(from, to) === false) return
          setAnnouncement((globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSortableRows.54d12d75", { p0: itemLabel(items[from], from), p1: to + 1 }) : (itemLabel(items[from], from) + '，已移至第 ' + (to + 1) + ' 项')))
          requestAnimationFrame(() => {
            const slot = list.current?.children[to]
            slot?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
            slot?.querySelector('[data-reorder-title], .dti-reorder-handle')?.focus({ preventScroll: true })
          })
        } finally {
          pending.current = false
          setSaving(false)
        }
      }

      function update(current) {
        const { node, viewport, slot, row, from, y, startY, top } = current
        const old = current.target
        const relativeY = y - node.getBoundingClientRect().top - node.clientTop + node.scrollTop
        const siblings = [...node.children].filter(item => item !== slot)
        const at = siblings.findIndex(item => relativeY < item.offsetTop + item.offsetHeight / 2)
        const to = at < 0 ? siblings.length : at
        current.target = allowed(from, to) ? to : null
        if (old !== current.target) {
          node.querySelector('[data-reorder-drop]')?.removeAttribute('data-reorder-drop')
          if (current.target !== null) {
            const next = siblings[to]
            const marker = next || siblings.at(-1)
            marker?.setAttribute('data-reorder-drop', next ? 'before' : 'after')
          }
        }
        row.style.setProperty('--dti-reorder-y', (y - startY + viewport.scrollTop - top) + 'px')
      }

      function scroll(current) {
        if (drag.current !== current) return
        const box = current.viewport.getBoundingClientRect()
        const edge = Math.min(44, box.height / 4)
        const dy = current.y < box.top + edge ? current.y - box.top - edge : Math.max(0, current.y - box.bottom + edge)
        if (dy) current.viewport.scrollTop += Math.sign(dy) * Math.min(14, (Math.abs(dy) / 7))
        update(current)
        current.frame = requestAnimationFrame(() => scroll(current))
      }

      function finish(drop) {
        const current = drag.current
        if (!current) return
        drag.current = null
        cancelAnimationFrame(current.frame)
        current.node.removeAttribute('data-reordering')
        current.slot.removeAttribute('data-reorder-source')
        current.node.querySelector('[data-reorder-drop]')?.removeAttribute('data-reorder-drop')
        current.row.style.removeProperty('--dti-reorder-y')
        if (current.handle.hasPointerCapture(current.id)) current.handle.releasePointerCapture(current.id)
        if (drop && current.target !== null) void commit(current.from, current.target)
        if (!drop && current.started) setAnnouncement((globalThis.__dshTavernT?.("imageSortableRows.00028848") ?? "已取消排序"))
      }

      React.useEffect(() => () => finish(false), [])

      const List = ordered ? 'ol' : 'div'
      const Item = ordered ? 'li' : 'div'
      return h(React.Fragment, null,
        h(List, { ref: list, className: 'dti-sortable ' + className, style, 'aria-label': label }, items.map((item, index) => {
          const name = itemLabel(item, index)
          const usable = !disabled && !saving && items.length > 1 && (!canMove || items.some((_, to) => allowed(index, to)))
          const dragProps = {
            title: (globalThis.__dshTavernT?.("imageSortableRows.ce7d0566") ?? "拖动排序，或按 Alt + ↑ / ↓"),
            'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
            onPointerDown: event => {
              if (drag.current || event.button !== 0 || event.isPrimary === false) return
              blockedClick.current = null
              if (!usable || pending.current) return
              const handle = event.currentTarget
              const node = list.current
              const row = handle.closest('.dti-sortable-row')
              let viewport = node
              while (viewport.parentElement && !/auto|scroll/.test(getComputedStyle(viewport).overflowY)) viewport = viewport.parentElement
              handle.setPointerCapture(event.pointerId)
              drag.current = { node, viewport, row, slot: row.parentElement, from: index, handle,
                id: event.pointerId, y: event.clientY, startY: event.clientY, top: viewport.scrollTop, target: null }
            },
            onPointerMove: event => {
              const current = drag.current
              if (current?.id !== event.pointerId) return
              current.y = event.clientY
              if (!current.started && Math.abs(current.y - current.startY) >= 4) {
                current.started = true
                if (dragOnTitle) blockedClick.current = current.handle
                current.node.setAttribute('data-reordering', '')
                current.slot.setAttribute('data-reorder-source', '')
                scroll(current)
              }
            },
            onPointerUp: event => {
              const current = drag.current
              if (current?.id !== event.pointerId) return
              if (current.started) { current.y = event.clientY; update(current) }
              finish(true)
            },
            onPointerCancel: event => { if (drag.current?.id === event.pointerId) finish(false) },
            onLostPointerCapture: event => { if (drag.current?.id === event.pointerId) finish(false) },
            onKeyDown: event => {
              if (event.key === 'Escape' && drag.current) { event.stopPropagation(); finish(false) }
              if (!usable || drag.current || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
              event.preventDefault()
              const to = index + (event.key === 'ArrowUp' ? -1 : 1)
              if (to >= 0 && to < items.length) void commit(index, to)
            },
          }
          const handle = dragOnTitle ? {
            ...dragProps, 'data-reorder-title': '', 'data-reorderable': usable || undefined,
            title: usable ? dragProps.title : undefined, 'aria-keyshortcuts': usable ? dragProps['aria-keyshortcuts'] : undefined,
            onClickCapture: event => {
              if (event.detail === 0 || blockedClick.current !== event.currentTarget) return
              blockedClick.current = null
              event.preventDefault()
              event.stopPropagation()
            },
          } : h('button', {
            ...dragProps, type: 'button', className: 'dti-reorder-handle', disabled: !usable,
            'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSortableRows.3ea59d44", { p0: name }) : ('拖动排序 ' + name)), onClick: event => event.stopPropagation(),
          }, h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true },
            [4, 8, 12].flatMap(y => [6, 10].map(x => h('circle', { key: x + ':' + y, cx: x, cy: y, r: 1 })))))
          return h(Item, { key: itemKey(item, index), className: 'dti-sortable-slot' },
            h('div', { className: 'dti-sortable-row' }, renderRow(item, index, handle)))
        })),
        h('span', { className: 'dti-reorder-announcement', role: 'status' }, announcement))
    }
