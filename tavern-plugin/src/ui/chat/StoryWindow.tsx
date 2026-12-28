import React, { useLayoutEffect, useRef, useState } from 'react'
import type { StoryRowLike } from './adapter'

type Item = { row: StoryRowLike; body: React.ReactNode }

// Keep stable scroll targets for every loaded row. Only the content inside them
// is disposable. Heights are measured in the actual reading theme and width.
export function StoryWindow({ items, check, follow }: {
  items: Item[]
  check: (row: StoryRowLike) => React.ReactNode
  follow: React.RefObject<boolean>
}) {
  const list = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState([Infinity, Infinity])
  const heights = useRef(new Map<string | number, number>())
  const enabled = items.length > 80 && typeof ResizeObserver !== 'undefined'
  useLayoutEffect(() => {
    const parent = list.current
    const box = parent?.closest<HTMLElement>('.dt-mobile-reader')
    if (!parent || !box || !enabled) return
    const nodes = [...parent.children] as HTMLElement[]
    const bottom = (i: number) => nodes[i].getBoundingClientRect().bottom
    function first(y: number) {
      let left = 0, right = nodes.length
      while (left < right) {
        const mid = (left + right) >>> 1
        if (bottom(mid) < y) left = mid + 1
        else right = mid
      }
      return left
    }
    const update = () => {
      const rect = box.getBoundingClientRect()
      if (!rect.height) return
      const margin = rect.height * 1.5
      const low = first(rect.top - margin)
      const high = first(rect.bottom + margin)
      setRange(prev => prev[0] === low && prev[1] === high ? prev : [low, high])
    }
    const measure = new ResizeObserver(entries => {
      const top = box.getBoundingClientRect().top
      let shift = 0
      for (const entry of entries) {
        const node = entry.target as HTMLElement
        if (node === box || !node.childElementCount || !entry.contentRect.height) continue
        const row = items[Number(node.dataset.pos)].row
        const key = row.messageUid || row.absoluteIndex
        const previous = heights.current.get(key) ?? 160
        const height = entry.contentRect.height
        heights.current.set(key, height)
        if (node.getBoundingClientRect().top + previous <= top) shift += height - previous
      }
      if (follow.current) box.scrollTop = box.scrollHeight
      else if (shift) box.scrollTop += shift
      update()
    })
    measure.observe(box)
    for (const node of nodes) measure.observe(node)
    box.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      box.removeEventListener('scroll', update)
      measure.disconnect()
    }
  }, [items, enabled, follow])
  return <div ref={list} className="dt-story-window">
    {items.map(({ row, body }, i) => {
      const key = row.messageUid || row.absoluteIndex
      const show = !enabled || i >= items.length - 3 || (i >= range[0] && i <= range[1])
      return <div key={key} className="dt-chat-row" data-pos={i} data-story-row="" data-row-key={row.key ?? String(key)}
        data-index={show ? undefined : row.absoluteIndex} data-floor={show ? undefined : row.floorNo}
        style={show ? undefined : { height: heights.current.get(key) ?? 160 }}>
        {show && <>{check(row)}{body}</>}
      </div>
    })}
  </div>
}
