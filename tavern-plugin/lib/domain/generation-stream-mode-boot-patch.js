export function generationStreamModeBootScript() {
  return `(function () {
  if (window.__dshTavernGenerationStreamMode) return
  var state = { stream: true, busy: false, loaded: false, pending: null }
  let postCompaction = null
  const rows = new Map()
  const dockWatchers = new Map()
  function watchDock(dock) {
    if (!dock || dockWatchers.has(dock)) return
    const watcher = new MutationObserver(function () { syncContextMeters() })
    watcher.observe(dock, { childList: true, subtree: true, characterData: true, attributes: true })
    dockWatchers.set(dock, watcher)
  }
  const CONTEXT_METER_SELECTOR = '[style*="--dsh-context-"] button, .JObwrW_trigger, button[aria-label*="上下文"], button[aria-label*="Context" i]'
  function restoreDockContextMeter(btn) {
    if (!btn || btn.getAttribute('data-dsh-post-compact') !== '1') return
    const span = btn.querySelector('span')
    if (span && btn.hasAttribute('data-dsh-orig-text')) {
      const origText = btn.getAttribute('data-dsh-orig-text') || ''
      if (span.textContent !== origText) span.textContent = origText
    } else if (!span && btn.hasAttribute('data-dsh-orig-text')) {
      const origText = btn.getAttribute('data-dsh-orig-text') || ''
      if (btn.textContent !== origText) btn.textContent = origText
    }
    if (btn.hasAttribute('data-dsh-orig-aria')) {
      const origAria = btn.getAttribute('data-dsh-orig-aria') || ''
      if (btn.getAttribute('aria-label') !== origAria) btn.setAttribute('aria-label', origAria)
    }
    const circles = btn.querySelectorAll('svg circle')
    const fill = circles.length >= 2 ? circles[1] : null
    if (fill && btn.hasAttribute('data-dsh-orig-dash')) {
      const origDash = btn.getAttribute('data-dsh-orig-dash') || ''
      if (fill.getAttribute('stroke-dasharray') !== origDash) fill.setAttribute('stroke-dasharray', origDash)
    }
    btn.removeAttribute('data-dsh-post-compact')
    btn.removeAttribute('data-dsh-orig-text')
    btn.removeAttribute('data-dsh-orig-aria')
    btn.removeAttribute('data-dsh-orig-dash')
  }
  function syncDockContextMeters() {
    const docks = document.querySelectorAll('[data-composer-dock]')
    const override = postCompaction
    const hasOverride = Boolean(override && Number.isFinite(override.percent))
    const targetPct = hasOverride ? Math.max(0, Math.min(100, Math.round(override.percent))) : null
    const targetText = targetPct !== null ? (targetPct + '%') : ''
    for (const dock of docks) {
      watchDock(dock)
      const btn = dock.querySelector(CONTEXT_METER_SELECTOR)
      if (!btn) continue
      if (!hasOverride) {
        restoreDockContextMeter(btn)
        continue
      }
      const span = btn.querySelector('span')
      if (btn.getAttribute('data-dsh-post-compact') !== '1') {
        btn.setAttribute('data-dsh-orig-text', (span ? span.textContent : btn.textContent) || '')
        if (btn.hasAttribute('aria-label')) btn.setAttribute('data-dsh-orig-aria', btn.getAttribute('aria-label') || '')
        const circles = btn.querySelectorAll('svg circle')
        const fill = circles.length >= 2 ? circles[1] : null
        if (fill && fill.hasAttribute('stroke-dasharray')) btn.setAttribute('data-dsh-orig-dash', fill.getAttribute('stroke-dasharray') || '')
        btn.setAttribute('data-dsh-post-compact', '1')
      }
      if (span) {
        if (span.textContent !== targetText) span.textContent = targetText
      } else if (btn.textContent !== targetText) {
        btn.textContent = targetText
      }
      const origAria = btn.getAttribute('data-dsh-orig-aria') || btn.getAttribute('aria-label') || ''
      if (origAria) {
        const nextAria = origAria.replace(/\\d+(?:\\.\\d+)?\\s*%/, targetText)
        if (btn.getAttribute('aria-label') !== nextAria) btn.setAttribute('aria-label', nextAria)
      }
      const circles = btn.querySelectorAll('svg circle')
      const fill = circles.length >= 2 ? circles[1] : null
      if (fill) {
        const r = Number(fill.getAttribute('r')) || 5.2
        const c = 2 * Math.PI * r
        const dash = ((c * targetPct) / 100) + ' ' + c
        if (fill.getAttribute('stroke-dasharray') !== dash) fill.setAttribute('stroke-dasharray', dash)
      }
    }
  }
  function syncContextMeters() {
    syncDockContextMeters()
    for (const [dock, watcher] of dockWatchers) {
      if (!dock.isConnected) {
        watcher.disconnect()
        dockWatchers.delete(dock)
      }
    }
  }
  function call(method, args) {
    return fetch('/api/dsh-tavern/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {})
    }).then(function (response) { return response.json() }).then(function (result) {
      if (!result || result.ok !== true) throw new Error(result && result.error || '流式设置读取失败')
      return result
    })
  }
  function render() {
    for (const row of rows.keys()) {
      row.setAttribute('data-stream', String(state.stream))
      row.setAttribute('aria-busy', String(state.busy))
      const options = row.querySelectorAll('[data-dsh-tavern-stream-option]')
      for (const option of options) {
        const selected = (option.getAttribute('data-dsh-tavern-stream-option') === 'stream') === state.stream
        option.setAttribute('aria-checked', String(selected))
        option.disabled = state.busy
        option.style.background = selected ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent'
        option.style.color = selected ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      }
    }
  }
  function refresh() {
    if (state.loaded || state.pending) return state.pending || Promise.resolve(state.stream)
    state.pending = call('getGenerationStreamMode').then(function (result) {
      state.stream = result.stream !== false
      state.loaded = true
      render()
      return state.stream
    }).catch(function (error) {
      console.warn('[dsh-tavern] 流式设置读取失败，使用默认流式：', error)
      state.stream = true
      render()
      return true
    }).finally(function () { state.pending = null })
    return state.pending
  }
  function choose(stream) {
    if (state.busy || state.stream === stream) return
    const previous = state.stream
    state.stream = stream
    state.busy = true
    render()
    call('setGenerationStreamMode', { stream: stream }).then(function (result) {
      state.stream = result.stream !== false
      state.loaded = true
    }).catch(function (error) {
      state.stream = previous
      console.warn('[dsh-tavern] 流式设置保存失败：', error)
    }).finally(function () { state.busy = false; render() })
  }
  function install(menu) {
    const existing = menu.querySelector('[data-dsh-tavern-stream-mode]')
    if (existing) {
      if (rows.has(existing) && menu.lastElementChild !== existing) menu.appendChild(existing)
      return
    }
    const modelLabel = Array.from(menu.querySelectorAll('button[role="menuitem"] [class*="cellLabel"]')).find(function (label) {
      return label.textContent.trim() === '模型' || label.textContent.trim() === 'Model'
    })
    if (!modelLabel) return
    const modelRow = modelLabel.closest('button')
    if (modelRow.closest('[role="menu"]') !== menu) return
    const row = document.createElement('div')
    row.className = modelRow.className
    row.setAttribute('data-dsh-tavern-stream-mode', '')
    row.setAttribute('role', 'radiogroup')
    row.setAttribute('aria-label', '所有模型输出方式')
    row.title = '所有模型请求使用流式或非流式输出，默认流式；设置持续生效'
    const label = modelLabel.cloneNode(false)
    label.textContent = '输出方式'
    const value = document.createElement('span')
    const valueClass = modelRow.querySelector('[class*="cellValue"]')
    value.className = valueClass ? valueClass.className : ''
    value.style.display = 'inline-flex'
    value.style.gap = '2px'
    for (const item of [{ key: 'stream', text: '流式', stream: true }, { key: 'non-stream', text: '非流式', stream: false }]) {
      const option = document.createElement('button')
      option.type = 'button'
      option.setAttribute('data-dsh-tavern-stream-option', item.key)
      option.setAttribute('role', 'radio')
      option.textContent = item.text
      option.style.border = '0'
      option.style.borderRadius = 'var(--dsw-radius-sm)'
      option.style.padding = '2px 6px'
      option.style.font = 'inherit'
      option.style.fontSize = '12px'
      option.style.lineHeight = '20px'
      option.style.cursor = 'pointer'
      option.addEventListener('mousedown', function (event) { event.preventDefault(); event.stopPropagation() })
      option.addEventListener('click', function (event) { event.preventDefault(); event.stopPropagation(); choose(item.stream) })
      option.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault(); event.stopPropagation()
        const other = row.querySelector('[data-dsh-tavern-stream-option="' + (item.stream ? 'non-stream' : 'stream') + '"]')
        if (other) other.focus()
      })
      value.appendChild(option)
    }
    row.appendChild(label)
    row.appendChild(value)
    menu.appendChild(row)
    const record = { modelRow }
    rows.set(row, record)
    render()
    refresh()
  }
  function scan(node) {
    if (!node || node.nodeType !== 1) return
    if (node.matches('[role="menu"]')) install(node)
    for (const menu of node.querySelectorAll('[role="menu"]')) install(menu)
    syncContextMeters()
  }
  // The observer sits on the whole document, so one conversation re-render can
  // arrive as hundreds of records for the same container. Scanning per record
  // re-queries that subtree just as many times; collapse a batch into one pass
  // per microtask, and drop nodes an already queued ancestor will cover.
  let scanQueue = new Set()
  let scanScheduled = false
  function queueScan(node) {
    if (!node || (node.nodeType !== 1 && node.nodeType !== 9)) return
    for (const queued of scanQueue) if (queued === node || queued.contains(node)) return
    for (const queued of [...scanQueue]) if (node.contains(queued)) scanQueue.delete(queued)
    scanQueue.add(node)
    if (scanScheduled) return
    scanScheduled = true
    ;(typeof queueMicrotask === 'function' ? queueMicrotask : function (run) { Promise.resolve().then(run) })(function () {
      scanScheduled = false
      const queued = [...scanQueue]
      scanQueue = new Set()
      // DSH reuses the portal when drilling into model or effort choices.
      for (const [row, record] of rows) {
        const hostMenu = record.modelRow.closest('[role="menu"]')
        if (row.isConnected && row.parentElement === hostMenu) continue
        row.remove()
        rows.delete(row)
      }
      for (const item of queued) scan(item)
    })
  }
  const observer = new MutationObserver(function (records) {
    for (const record of records) {
      queueScan(record.target)
      for (const node of record.addedNodes) queueScan(node)
    }
  })
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['role'] })
  scan(document.documentElement)
  window.__dshTavernGenerationStreamMode = {
    choose: choose,
    refresh: refresh,
    syncStats: syncContextMeters,
    setContextVisual: function (payload) {
      postCompaction = payload && payload.postCompaction || null
      syncContextMeters()
    },
    snapshot: function () { return { stream: state.stream, busy: state.busy, loaded: state.loaded } },
    dispose: function () {
      observer.disconnect()
      for (const dock of document.querySelectorAll('[data-composer-dock]')) {
        restoreDockContextMeter(dock.querySelector(CONTEXT_METER_SELECTOR))
      }
      for (const watcher of dockWatchers.values()) watcher.disconnect()
      dockWatchers.clear()
      for (const row of rows.keys()) {
        row.remove()
      }
      rows.clear()
      postCompaction = null
    }
  }
})()`
}

export function installGenerationStreamModeBootPatch(ctx) {
  ctx.inject(['webServer'], webCtx => {
    webCtx.on('webserver/index-inject', table => {
      if (!Array.isArray(table) || table.some(row => row?.dshTavernGenerationStreamMode)) return
      table.unshift({ kind: 'script', placement: 'head', text: generationStreamModeBootScript(), dshTavernGenerationStreamMode: true })
    })
  })
}
