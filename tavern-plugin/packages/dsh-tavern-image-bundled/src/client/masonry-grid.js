    const MASONRY_CSS = `
.dti-masonry { position: relative; isolation: isolate; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, max(var(--dti-masonry-min, 132px), calc((100% - 36px) / 4))), 1fr)); grid-auto-rows: 1px; column-gap: 12px; align-items: start; }
.dti-masonry > div { min-width: 0; }
.dti-masonry > div > article { scale: 1; transform-origin: var(--dti-tile-origin, center top); border-radius: 10px; }
.dti-masonry > div > article > footer { position: absolute; z-index: 2; inset: 100% 0 auto; border: .5px solid var(--dti-border); border-radius: 0 0 9px 9px; background: var(--dti-surface-raised, Canvas); opacity: 0; visibility: hidden; pointer-events: none; }
.dti-masonry > div > article:is(:has(:focus-visible, :popover-open, details[open]), [data-revealed]) { z-index: 3; }
.dti-masonry > div > article:is(:has(:focus-visible, :popover-open, details[open]), [data-revealed]) > footer { opacity: 1; visibility: visible; pointer-events: auto; }
@media (hover: hover) and (pointer: fine) {
  .dti-masonry > div > article:hover { z-index: 4; }
  .dti-masonry > div > article:hover:not([data-selecting]) { outline: 1px solid var(--dti-surface-raised, Canvas); }
  .dti-masonry > div > article:hover > footer { opacity: 1; visibility: visible; pointer-events: auto; }
}
  :root:not([data-dsh-motion="reduced"]) .dti-masonry > div > article { transition: scale .44s cubic-bezier(.2,.75,.22,1); }
  :root:not([data-dsh-motion="reduced"]) .dti-masonry > div > article > footer { transition: opacity .18s ease, visibility .18s; }
  :root:not([data-dsh-motion="reduced"]) .dti-masonry > div > article:is(:has(:focus-visible), [data-revealed]):not([data-selecting]) { scale: 1.09; }
  @media (hover: hover) and (pointer: fine) {
    :root:not([data-dsh-motion="reduced"]) .dti-masonry:not([data-pressure]) > div > article:is(:hover, :has(:popover-open, details[open])):not([data-selecting]) { scale: 1.18; }
    :root:not([data-dsh-motion="reduced"]) .dti-masonry > div > article:hover > footer { transition-delay: .08s; }
  }
@media (hover: hover) and (pointer: fine) {
  :root:not([data-dsh-motion="reduced"]) .dti-masonry[data-pressure] > div > article { transform-origin: left top; transition: scale .48s cubic-bezier(.2,.78,.26,1.045), translate .48s cubic-bezier(.2,.78,.26,1.045); }
  :root:not([data-dsh-motion="reduced"]) .dti-masonry[data-pressure] > div > article[data-pressure-shifted] {
    scale: var(--dti-pressure-x-scale) var(--dti-pressure-y-scale);
    translate: var(--dti-pressure-x) var(--dti-pressure-y);
  }
  :root:not([data-dsh-motion="reduced"]) .dti-masonry[data-pressure] > div > article[data-pressure-active] {
    z-index: 5;
    transition-timing-function: cubic-bezier(.18,.8,.22,1);
  }
  :root:not([data-dsh-motion="reduced"]) .dti-masonry[data-pressure] > div > article[data-pressure-active] > :is(.dti-gallery-preview, .dsh-tavern-image-preview) {
    box-shadow: 0 8px 24px rgb(15 23 42 / .16);
  }
  :root:not([data-dsh-motion="reduced"]) .dti-masonry[data-pressure] > div > article[data-pressure-active] > footer { opacity: 1; visibility: visible; pointer-events: auto; }
}
`

    function MasonryGrid({ children, pressure = false, reserveFooter = false, className = '' }) {
      const h = React.createElement
      const grid = React.useRef(null)
      const hoverTile = React.useRef(null)
      const affected = React.useRef(new Set())
      const motionAllowed = React.useRef(null)
      React.useEffect(() => {
        if (!pressure) return
        const query = matchMedia('(hover: hover) and (pointer: fine)')
        motionAllowed.current = query
        const change = () => {
          if (!query.matches || document.documentElement?.getAttribute('data-dsh-motion') === 'reduced') releasePressure()
        }
        query.addEventListener('change', change)
        const offMotion = window.__dshTavernMotion?.subscribe?.(change)
        return () => { query.removeEventListener('change', change); offMotion?.() }
      }, [pressure])

      function releasePressure() {
        for (const tile of affected.current) {
          for (const key of ['x', 'y', 'x-scale', 'y-scale']) tile.style.removeProperty('--dti-pressure-' + key)
          tile.removeAttribute('data-pressure-active')
          tile.removeAttribute('data-pressure-shifted')
        }
        affected.current.clear()
        hoverTile.current = null
      }

      function applyPressure(tile) {
        const container = grid.current
        const width = container.clientWidth
        const cell = tile.parentElement
        const x = cell.offsetLeft, y = cell.offsetTop, w = cell.offsetWidth, height = tile.offsetHeight
        if (!w || !height) return
        const footerHeight = reserveFooter ? (tile.querySelector(':scope > footer')?.offsetHeight || 0) : 0
        const scale = Math.min(1.32, width / w, reserveFooter ? container.clientHeight / (height + footerHeight) : Infinity)
        if (scale < 1.03) { releasePressure(); return }
        const photoWidth = w * scale
        const left = Math.max(0, Math.min(x - (photoWidth - w) / 2, width - photoWidth))
        const right = left + photoWidth
        const photoHeight = height * scale
        const top = Math.max(0, Math.min(y - (photoHeight - height) / 2, container.clientHeight - photoHeight - footerHeight * scale))
        const bottom = top + photoHeight
        const before = x, after = x + w
        const leftRatio = before ? left / before : 1
        const rightRatio = after < width ? (width - right) / (width - after) : 1

        // Read stable grid coordinates before updating transformed paint positions.
        const neighbors = [...container.children].filter(node => node !== cell && node.firstElementChild?.tagName === 'ARTICLE')
          .map(node => ({ tile: node.firstElementChild, x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.firstElementChild.offsetHeight }))
        releasePressure()
        hoverTile.current = tile
        const transformTile = (item, dx, dy, sx, sy) => {
          item.style.setProperty('--dti-pressure-x', dx + 'px')
          item.style.setProperty('--dti-pressure-y', dy + 'px')
          item.style.setProperty('--dti-pressure-x-scale', String(sx))
          item.style.setProperty('--dti-pressure-y-scale', String(sy))
          item.dataset.pressureShifted = ''
          affected.current.add(item)
        }
        transformTile(tile, left - x, top - y, scale, scale)
        tile.dataset.pressureActive = ''
        for (const neighbor of neighbors) {
          const end = neighbor.y + neighbor.h
          if (end < top - 8 || neighbor.y > bottom + 44) continue
          if (neighbor.x + neighbor.w <= before + 1) {
            transformTile(neighbor.tile, neighbor.x * (leftRatio - 1), 0, leftRatio, 1)
          } else if (neighbor.x >= after - 1) {
            transformTile(neighbor.tile, right + (neighbor.x - after) * rightRatio - neighbor.x, 0, rightRatio, 1)
          } else {
            const dy = end <= y ? Math.min(0, top - 9 - end) : Math.max(0, bottom + 44 - neighbor.y)
            if (dy) transformTile(neighbor.tile, 0, Math.max(-64, Math.min(64, dy)), 1, 1)
          }
        }
      }

      function movePressure(event) {
        if (!motionAllowed.current?.matches || document.documentElement?.getAttribute('data-dsh-motion') === 'reduced' || event.pointerType === 'touch') return
        const tile = event.target.closest('article:not([data-selecting])')
        if (hoverTile.current?.querySelector(':is(:popover-open, details[open])')) return
        if (tile === hoverTile.current) return
        if (tile?.parentElement?.parentElement === grid.current) applyPressure(tile)
        else releasePressure()
      }
      React.useLayoutEffect(() => {
        const container = grid.current
        // Measure the whole batch before changing grid spans. Interleaving these
        // operations forces another layout for each image that finishes loading.
        const place = contents => {
          const spans = contents.map(content => 'span ' + Math.ceil(content.offsetHeight + 10))
          contents.forEach((content, index) => {
            const style = content.parentElement.style
            if (style.gridRowEnd !== spans[index]) style.gridRowEnd = spans[index]
          })
        }
        const cells = [...container.querySelectorAll(':scope > div')]
        const alignTiles = () => {
          const width = container.clientWidth
          const height = container.clientHeight
          const origins = cells.map(cell => {
            const before = cell.offsetLeft
            const after = width - before - cell.offsetWidth
            const origin = before < 2 ? 'left' : after < 2 ? 'right' : 'center'
            const bottomGap = height - cell.offsetTop - cell.offsetHeight
            const vertical = cell.offsetTop < 12 ? 'top' : bottomGap < 12 ? 'bottom' : 'center'
            return origin + ' ' + vertical
          })
          cells.forEach((cell, index) => {
            if (cell.style.getPropertyValue('--dti-tile-origin') !== origins[index]) {
              cell.style.setProperty('--dti-tile-origin', origins[index])
            }
          })
        }
        const observer = new ResizeObserver(entries => {
          place(entries.filter(entry => entry.target !== container).map(entry => entry.target))
          alignTiles()
          if (hoverTile.current && container.contains(hoverTile.current)) applyPressure(hoverTile.current)
        })
        const contents = cells.map(cell => cell.firstElementChild)
        place(contents)
        for (const content of contents) observer.observe(content)
        alignTiles()
        observer.observe(container)
        return () => {
          observer.disconnect()
          if (!container.contains(hoverTile.current)) releasePressure()
        }
      }, [children])
      return h('div', { ref: grid, className: 'dti-masonry ' + className, 'data-pressure': pressure || undefined,
        onPointerMove: pressure ? movePressure : undefined,
        onPointerLeave: pressure ? () => { if (!hoverTile.current?.querySelector(':is(:popover-open, details[open])')) releasePressure() } : undefined },
        h('style', null, MASONRY_CSS),
        React.Children.map(children, child => h('div', null, child)))
    }
