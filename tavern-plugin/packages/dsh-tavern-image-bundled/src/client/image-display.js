    const IMAGE_POSITIONS = [['inline', (globalThis.__dshTavernT?.("common.a0d95bc3") ?? "正文")], ['left', (globalThis.__dshTavernT?.("imageImageDisplay.9bfcb648") ?? "左侧栏")], ['right', (globalThis.__dshTavernT?.("imageImageDisplay.99ca269b") ?? "右侧栏")], ['floating', (globalThis.__dshTavernT?.("imageImageDisplay.1727a144") ?? "悬浮窗")]]
    const IMAGE_FOLLOW_MODES = [['scroll', (globalThis.__dshTavernT?.("imageImageDisplay.ea99a195") ?? "随正文滚动")], ['pointer', (globalThis.__dshTavernT?.("imageImageDisplay.f8842952") ?? "随光标位置")], ['off', (globalThis.__dshTavernT?.("storyGraphPanel.0eb9f0d1") ?? "手动切换")]]
    const DISPLAY_FIGURES = '.dsh-tavern-illustration:is([data-kind="dsh-tavern-image/image"],[data-kind="dsh-tavern-comfy/image"]),[data-dti-inline-picture]'
    const INLINE_ALIGNMENTS = [['left', (globalThis.__dshTavernT?.("imageImageDisplay.60f411fe") ?? "靠左")], ['center', (globalThis.__dshTavernT?.("imageImageDisplay.50093247") ?? "居中")], ['right', (globalThis.__dshTavernT?.("imageImageDisplay.e97afe2b") ?? "靠右")], ['custom', (globalThis.__dshTavernT?.("imageImageDisplay.eecd0d1b") ?? "自定")]]
    const INLINE_IMAGE_CSS = `
:is(${DISPLAY_FIGURES}) { box-sizing: border-box; max-inline-size: 100%; margin: 14px 0 18px; }
:is(${DISPLAY_FIGURES}) > .dsh-tavern-image-preview { display: block; width: fit-content; max-inline-size: 100%; margin-inline: auto; padding: 0; border: 0; border-radius: 10px; overflow: hidden; }
:is(${DISPLAY_FIGURES}) > img, :is(${DISPLAY_FIGURES}) > .dsh-tavern-image-preview > img { display: block; max-inline-size: 100% !important; height: auto; margin-inline: auto !important; border-radius: 10px; background: transparent; }
:is(${DISPLAY_FIGURES}) > figcaption { margin: 6px auto 2px; padding-inline: 6px; text-align: center; color: var(--dsw-alias-label-secondary, CanvasText); font-size: 12px; }
:is(${DISPLAY_FIGURES}) > :is(.dsh-tavern-image-actions, .dti-inline-actions) { display: flex !important; justify-content: center; align-items: center; flex-wrap: wrap; gap: 4px; margin: 7px auto 2px; padding: 3px; }
:is(${DISPLAY_FIGURES}) > :is(.dsh-tavern-image-actions, .dti-inline-actions) > button { min-inline-size: 0; min-block-size: 29px; padding: 3px clamp(5px, 1vw, 10px); border: 1px solid var(--dsw-alias-border-l2, #d5d5cb); border-radius: 7px; background: var(--dsw-alias-bg-layer-1, Canvas); color: var(--dsw-alias-label-primary, CanvasText); font: inherit; font-size: 11px; line-height: 1.25; white-space: nowrap; }
:is(${DISPLAY_FIGURES}) > .dsh-tavern-image-actions > button[data-dsh-illustration-action=redraw] { color: light-dark(#285f5a, #a4d6cf); background: light-dark(#e1eeea, #263d39); border-color: transparent; }
:is(${DISPLAY_FIGURES}):has(> .dsh-tavern-image-preview) > .dsh-tavern-image-actions > button:first-child { order: 2; color: light-dark(#a44739, #f0a79b); background: transparent; border-color: transparent; }
:is(${DISPLAY_FIGURES}) > :is(.dsh-tavern-image-actions, .dti-inline-actions) > button:hover:not(:disabled) { border-color: currentColor; }
:is(${DISPLAY_FIGURES}) > :is(.dsh-tavern-image-actions, .dti-inline-actions) > button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, Highlight); outline-offset: 2px; }
@media (pointer: coarse) { :is(${DISPLAY_FIGURES}) > :is(.dsh-tavern-image-actions, .dti-inline-actions) > button { min-block-size: 36px; } }
[data-dti-layout-flow] { container: dti-layout-flow / inline-size; min-inline-size: 0; max-inline-size: 100%; }
[data-dti-inline-layout] { clear: both; --dti-render-width: var(--dti-inline-width, auto); }
[data-dti-inline-separation]:not([data-dti-inline-wrap], [data-dti-picture-pair]) { padding-block-start: min(1.5rem, 24px); }
[data-dti-inline-layout] > :is(.dsh-tavern-image-preview, .dti-inline-picture-frame, img),
[data-dti-inline-layout] > [data-dti-inline-picture] > .dti-inline-picture-frame { margin-inline: var(--dti-inline-start, auto) var(--dti-inline-end, auto) !important; }
[data-dti-inline-layout=left] { --dti-inline-start: 0; }
[data-dti-inline-layout=right] { --dti-inline-end: 0; }
[data-dti-inline-layout=custom] > :is(.dsh-tavern-image-preview, .dti-inline-picture-frame, img),
[data-dti-inline-layout=custom] > [data-dti-inline-picture] > .dti-inline-picture-frame {
  position: relative; left: var(--dti-inline-offset); translate: calc(-1 * var(--dti-inline-offset)) 0; margin-inline: 0 !important;
}
[data-dti-inline-layout] > figcaption { text-align: var(--dti-inline-text, center); }
[data-dti-inline-layout=left] { --dti-inline-text: left; }
[data-dti-inline-layout=right] { --dti-inline-text: right; }
[data-dti-inline-layout][data-dti-ready-controls] { row-gap: 4px; }
[data-dti-inline-layout][data-dti-ready-controls] > :is(.dsh-tavern-image-actions, .dti-inline-actions),
[data-dti-inline-layout][data-dti-ready-controls] > [data-dti-inline-picture] > .dti-inline-actions {
  position: static; box-sizing: border-box; inline-size: var(--dti-control-width); max-inline-size: 100%;
  margin-block: 3px 0; margin-inline: var(--dti-inline-start, auto) var(--dti-inline-end, auto);
  flex-wrap: wrap; background: transparent; border-radius: 0;
}
[data-dti-inline-layout=custom][data-dti-ready-controls]:not([data-dti-custom-side]) > :is(.dsh-tavern-image-actions, .dti-inline-actions),
[data-dti-inline-layout=custom][data-dti-ready-controls]:not([data-dti-custom-side]) > [data-dti-inline-picture] > .dti-inline-actions {
  position: relative; left: var(--dti-inline-offset); translate: calc(-1 * var(--dti-inline-offset)) 0; margin-inline: 0;
}
[data-dti-inline-layout] .dti-inline-picture-frame { position: relative; width: fit-content; max-inline-size: 100%; }
[data-dti-inline-layout] :is(.dti-inline-picture-frame, .dsh-tavern-image-preview) > img,
[data-dti-inline-layout] > img { width: var(--dti-render-width) !important; max-width: min(100%, 660px); height: auto !important; }
[data-dti-inline-layout][data-dti-width-active] :is(.dti-inline-picture-frame, .dsh-tavern-image-preview) > img,
[data-dti-inline-layout][data-dti-width-active] > img { max-width: 100% !important; max-height: none !important; }
[data-dti-inline-layout][data-dti-width-active] > :is(.dsh-tavern-image-preview, .dti-inline-picture-frame),
[data-dti-inline-layout][data-dti-width-active] [data-dti-inline-picture] > .dti-inline-picture-frame { width: var(--dti-render-width); max-inline-size: 100%; }
[data-dti-inline-layout][data-dti-width-active] :is(.dti-inline-picture-frame, .dsh-tavern-image-preview) > img { width: 100% !important; }
[data-dti-agent-independent] > :is(.dsh-tavern-image-preview, .dti-inline-picture-frame, img),
[data-dti-agent-independent] [data-dti-inline-picture] > .dti-inline-picture-frame { max-inline-size: min(100%, var(--dti-agent-limit, 780px)) !important; }
[data-dti-agent-independent=portrait] { --dti-agent-limit: 490px; }
[data-dti-hide-caption] > figcaption { display: none !important; }
[data-dti-hide-actions]:not([data-running], :has(.dsh-tavern-plugin-media-pending)):has(img[src]) :is(.dsh-tavern-image-actions, .dti-inline-actions) { display: none !important; }
[data-dti-hide-caption][data-dti-hide-actions] { gap: 0 !important; margin-block: 4px !important; }
[data-dti-hide-caption][data-dti-hide-actions] [data-dti-inline-picture],
[data-dti-hide-caption][data-dti-hide-actions] img { margin-block: 0 !important; }
[data-dti-compact-prose], [data-dti-compact-prose] > :first-child { margin-block-start: 0 !important; }
@container dti-layout-flow (min-width: 500px) {
  [data-dti-inline-wrap=side] { display: block !important; width: min(var(--dti-side-width, var(--dti-inline-width, 42%)), 100% - 13rem, 64%); clear: both; margin-block: 4px 8px !important; }
  [data-dti-inline-wrap=side][data-dti-inline-layout=left] { float: left; margin-inline: 0 14px !important; }
  [data-dti-inline-wrap=side][data-dti-inline-layout=right] { float: right; margin-inline: 14px 0 !important; }
  [data-dti-inline-wrap=side][data-dti-custom-side=left] { float: left; margin-inline: var(--dti-custom-inset) 14px !important; }
  [data-dti-inline-wrap=side][data-dti-custom-side=right] { float: right; margin-inline: 14px var(--dti-custom-inset) !important; }
  [data-dti-inline-wrap=side][data-dti-custom-side] :is(.dti-inline-picture-frame, .dsh-tavern-image-preview),
  [data-dti-inline-wrap=side][data-dti-custom-side] > img { left: auto; translate: none; }
  [data-dti-inline-wrap=side] > :is(.dsh-tavern-image-preview, img), [data-dti-inline-wrap=side] .dti-inline-picture-frame { width: 100% !important; }
  [data-dti-inline-wrap=side] :is(.dti-inline-picture-frame, .dsh-tavern-image-preview) > img { width: 100% !important; max-height: none !important; }
  [data-dti-before-picture] { display: flow-root !important; clear: both; box-sizing: border-box; margin-block-end: 0 !important; min-block-size: var(--dti-pair-height); }
  [data-dti-before-picture=right] { padding-inline-end: calc(var(--dti-pair-width) + 16px); }
  [data-dti-before-picture=left] { padding-inline-start: calc(var(--dti-pair-width) + 16px); }
  [data-dti-inline-layout][data-dti-picture-pair] { width: var(--dti-inline-width); margin-inline: var(--dti-inline-start, auto) var(--dti-inline-end, auto) !important; margin-block-start: calc(-1 * var(--dti-pair-height)) !important; }
  [data-dti-wrap-prose][data-dti-text-scaled] { font-size: calc(var(--dsh-content-font-size, var(--fork-reading-size, 1rem)) * var(--dti-text-scale)) !important; }
}
@container dti-layout-flow (min-width: 650px) {
  [data-dti-inline-wrap=both][data-dti-inline-layout] {
    --dti-render-width: var(--dti-center-width);
    position: relative; z-index: 1; pointer-events: none; margin-block: 4px calc(-1 * var(--dti-center-overlap, 0px)) !important;
  }
  [data-dti-inline-wrap=both] > * { pointer-events: auto; }
  [data-dti-inline-wrap=both] :is(.dti-inline-picture-frame, .dsh-tavern-image-preview) { width: var(--dti-render-width); }
  [data-dti-inline-wrap=both] :is(.dti-inline-picture-frame, .dsh-tavern-image-preview) > img { width: 100% !important; }
  [data-dti-inline-wrap=both] > :is(figcaption, .dsh-tavern-image-actions, .dti-inline-actions),
  [data-dti-inline-wrap=both] [data-dti-inline-picture] > .dti-inline-actions { max-inline-size: var(--dti-center-width); }
  [data-dti-wrap-prose=both] { display: block !important; columns: 2; column-gap: calc(var(--dti-center-width, 0px) + 28px); min-block-size: var(--dti-center-overlap, 0px); margin-block-start: 0 !important; }
  [data-dti-wrap-prose=both] :is([data-dti-center-resume], [data-dti-center-resume] ~ *, :has([data-dti-center-resume]) ~ *) { column-span: all; }
  [data-dti-wrap-prose=both] [data-dti-center-resume] { padding-block-start: var(--dti-resume-padding, 0px); }
}
[data-dti-layout-flow]:has(> :is([data-dti-inline-wrap], [data-dti-picture-pair]), > [data-dsh-script-media] :is([data-dti-inline-wrap], [data-dti-picture-pair]), > .dsh-tavern-plugin-media-list > [data-dti-picture-pair]) { display: flow-root; }
[data-dti-layout-flow] > [data-dsh-script-media]:has(:is([data-dti-inline-wrap], [data-dti-picture-pair])),
[data-dti-layout-flow] > [data-dsh-script-media]:has(:is([data-dti-inline-wrap], [data-dti-picture-pair])) > div { display: contents; }
[data-dti-layout-flow] > [data-dti-wrap-prose] { display: block; }
/* Stage narration must share the float context. Keep lazy layout for the other blocks. */
[data-dti-layout-flow] > [data-dti-wrap-prose],
[data-dti-layout-flow] > [data-dti-wrap-prose] > *,
[data-dti-layout-flow] .fork-bubbles > [data-dti-wrap-prose],
[data-dti-layout-flow] .fork-bubbles > :is([data-dti-before-picture], :has([data-dti-before-picture])) { content-visibility: visible !important; }
[data-dti-layout-flow] > .fork-bubbles:has(> [data-dti-wrap-prose]) { display: block; }
[data-dti-layout-flow] > .fork-bubbles:is([data-dti-wrap-prose], :has(> [data-dti-wrap-prose])) > * + * { margin-block-start: .8em; }
[data-dti-layout-flow] > .fork-bubbles > [data-dti-wrap-prose=side] ~ :not([data-dti-wrap-prose=side]),
[data-dti-layout-flow] > :is([data-dti-wrap-prose=side], .fork-bubbles:has(> [data-dti-wrap-prose=side])) + :not([data-dti-wrap-prose=side], .fork-bubbles:has(> [data-dti-wrap-prose=side])) { clear: both; }
[data-dti-layout-flow] .fork-bubbles > [data-dti-wrap-prose=side]:has(.fork-bubble) { display: flow-root; }
[data-dti-inline-editing] { cursor: pointer; }
[data-dti-inline-editing] > :is(img, .dsh-tavern-image-preview) { cursor: pointer; }
[data-dti-inline-selected] { position: relative; }
[data-dti-inline-selected] > :is(img, .dsh-tavern-image-preview),
[data-dti-inline-selected] .dti-inline-picture-frame { outline: 2px solid var(--dsw-alias-brand-primary, Highlight); outline-offset: 2px; border-radius: 8px; }
.dti-inline-layout-controls { position: fixed; z-index: 40; inset-inline: 12px; inset-block-end: max(16px, env(safe-area-inset-bottom, 0px)); margin-inline: auto;
  display: grid; gap: 8px; box-sizing: border-box; width: min(calc(100% - 24px), 520px); padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, ButtonBorder); box-shadow: 0 8px 28px rgb(0 0 0 / .14);
  background: var(--dsw-alias-bg-layer-1, Canvas); color: var(--dsw-alias-label-primary, CanvasText); font-size: 13px; }
.dti-inline-adjustments, .dti-inline-alignment { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.dti-inline-adjustments > .dti-inline-reset { margin-inline-start: auto; }
.dti-inline-layout-controls button, button.dti-inline-resize { min-height: 30px; padding: 3px 8px; border: 1px solid var(--dsw-alias-border-l2, ButtonBorder); border-radius: 6px; background: transparent; color: inherit; font: inherit; }
.dti-inline-layout-controls button[aria-pressed=true] { background: var(--dsw-alias-interactive-bg-hover, ButtonFace); border-color: var(--dsw-alias-brand-primary, Highlight); }
.dti-inline-layout-controls .dti-inline-done { background: var(--dsw-alias-brand-primary, Highlight); color: var(--dsw-alias-brand-text, HighlightText); border-color: transparent; }
.dti-inline-width { display: grid; grid-template-columns: auto minmax(36px, 1fr) 6ch; align-items: center; gap: 10px; }
.dti-inline-width input[type=range] { display: block; inline-size: 100%; min-block-size: 28px; margin: 0; padding: 0; cursor: ew-resize; accent-color: var(--dsw-alias-brand-primary, Highlight); }
.dti-inline-width > span:last-child { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
.dti-inline-text-size { display: inline-flex; gap: 4px; align-items: center; }
.dti-inline-text-size input { width: 4em; min-height: 30px; font: inherit; font-variant-numeric: tabular-nums; }
.dti-inline-layout-controls > [role=status]:not([data-error]) { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
button.dti-inline-resize {
  position: absolute; left: var(--dti-inline-handle-x, 50%); top: var(--dti-inline-handle-y, 10px);
  z-index: 1; min-width: 34px; cursor: ew-resize; touch-action: none; user-select: none; background: var(--dsw-specific-input-major, Canvas);
}
.dti-inline-layout-controls :is(button, input):focus-visible, button.dti-inline-resize:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, Highlight); outline-offset: 2px; }
@media (pointer: coarse) {
  .dti-inline-layout-controls :is(button, input), button.dti-inline-resize { min-height: 44px; }
  button.dti-inline-resize { min-width: 44px; }
}
`
    let imagePlacement = { position: 'inline', follow: 'scroll', width: 0, layout: 'manual', wrap: false, align: 'center', offset: 50, textScale: 100, caption: false, actions: true }
    const placementListeners = new Set()
    let openInlineLayout = null

    function inlinePictureRoots() {
      return Array.from(document.querySelectorAll(DISPLAY_FIGURES)).filter(element =>
        !element.parentElement?.closest(DISPLAY_FIGURES) && element.querySelector('img[src]'))
    }

    function storyConversationTab() {
      return Array.from(document.querySelectorAll('[data-conversation-tabs] button[role=tab]'))
        .find(tab => tab.getClientRects().length && (tab.dataset.tavernViewTab === 'chat' || tab.textContent.trim() === '对话'))
    }

    function hasInlineLayoutPicture() {
      const chat = storyConversationTab()
      return inlinePictureRoots().length > 0 || Boolean(chat && chat.getAttribute('aria-selected') !== 'true')
    }

    function startInlineLayoutEdit(button) {
      const dialog = button?.closest('dialog, [role=dialog]')
      const dismiss = dialog?.querySelector('button[aria-label="关闭设置"], button[aria-label="关闭"], button[title="关闭设置"], button[title="关闭"], button[aria-label="Close"]')
      if (dismiss) dismiss.click()
      else if (dialog?.tagName === 'DIALOG' && dialog.open) dialog.close()
      const until = Date.now() + 2000
      function openWhenReady() {
        if (openInlineLayout?.()) return
        if (Date.now() < until) setTimeout(openWhenReady, 50)
        else if (typeof showToast === 'function') showToast((globalThis.__dshTavernT?.("imageImageDisplay.0dfaa793") ?? "这段正文还没有可以调整的配图"), 'fail')
      }
      requestAnimationFrame(() => {
        const chat = storyConversationTab()
        if (chat && chat.getAttribute('aria-selected') !== 'true') chat.click()
        requestAnimationFrame(openWhenReady)
      })
    }

    function publishInlineConfig(config) {
      if (!config) return
      applyImageWidth(config.imageDisplayWidth)
      applyImagePlacement(config)
      window.dispatchEvent(new CustomEvent('dsh-tavern-image:config', { detail: config }))
    }

    function agentRoundLayouts(items) {
      const layouts = new Map()
      const wideByTurn = new Map()
      for (const item of items) {
        const { dtiPlanAlign: align, dtiPlanWidth: width, dtiPlanWrap: wrap } = item.dataset
        const layout = normalizePlannedImageLayout({ align, width: Number(width), ...(wrap && { wrap }) })
        if (!layout) continue
        layouts.set(item, layout)
        if (layout.align !== 'center' || layout.wrap !== 'none' || layout.width < 60) continue
        const turn = item.closest('.dsh-tavern-assistant')
        if (!turn) continue
        if (!wideByTurn.has(turn)) wideByTurn.set(turn, [])
        wideByTurn.get(turn).push(item)
      }
      for (const figures of wideByTurn.values()) {
        if (figures.length < 2) continue
        // When a turn repeats wide standalone layouts, retain its strongest major illustration.
        const main = figures.reduce((best, item) => layouts.get(item).width > layouts.get(best).width ? item : best)
        let side = 'right'
        for (const item of figures) {
          if (item === main) continue
          const image = item.querySelector('img[src]')
          const portrait = image.naturalHeight > image.naturalWidth * 1.18
          layouts.set(item, { align: side, width: portrait ? 36 : 42, wrap: 'auto' })
          side = side === 'right' ? 'left' : 'right'
        }
      }
      return layouts
    }

    function paintInlineLayout(item, settings, adjustment, planned) {
      const agent = settings.layout === 'agent'
      const align = agent ? planned?.align || 'center' : adjustment?.align || settings.align
      const width = agent ? (planned ? planned.width + '%' : '48%') : adjustment?.width ?? settings.width
      const wrap = agent ? planned?.wrap ?? (planned ? (align !== 'center' ? 'side' : 'none') : 'auto')
        : settings.wrap ? (align === 'center' ? 'both' : 'side') : 'none'
      const offset = align === 'custom' ? adjustment?.offset ?? settings.offset : null
      item.dataset.dtiInlineLayout = align
      if (offset !== null) item.style.setProperty('--dti-inline-offset', offset + '%')
      else item.style.removeProperty('--dti-inline-offset')
      item.toggleAttribute('data-dti-hide-caption', !settings.caption)
      item.toggleAttribute('data-dti-hide-actions', !settings.actions)
      item.toggleAttribute('data-dti-width-active', Boolean(width))
      if (width) item.style.setProperty('--dti-inline-width', typeof width === 'number' ? width + 'px' : width)
      else item.style.removeProperty('--dti-inline-width')
      return { width, wrap, agent, offset, textScale: agent ? 100 : adjustment?.textScale ?? settings.textScale }
    }

    function inlineLayoutSlot(item) {
      return item.closest('[data-dsh-script-media]') || item
    }

    function followingPictureProse(slot) {
      let prose = slot.nextElementSibling
      // Dialogue starts a new reading beat. Only the leading narration may flow around an image.
      if (prose?.matches('.fork-bubbles') && prose.querySelector('.fork-bubble')) prose = prose.firstElementChild
      return pictureProse(prose)
    }

    function followingSideProse(prose, slot) {
      if (!prose) return []
      const blocks = [prose]
      let current = prose
      while (true) {
        const next = current.nextElementSibling || (current.parentElement !== slot.parentElement ? current.parentElement.nextElementSibling : null)
        const block = next?.matches('.fork-bubbles') && next.querySelector('.fork-bubble') ? next.firstElementChild : next
        if (pictureProse(block)) {
          const afterBlock = block.nextElementSibling || block.parentElement.closest('.dsh-tavern-story-body')?.nextElementSibling
          const nextPicture = afterBlock?.matches(DISPLAY_FIGURES) ? afterBlock
            : afterBlock?.matches('[data-dsh-script-media], .dsh-tavern-plugin-media-list') ? afterBlock.querySelector(DISPLAY_FIGURES) : null
          if (nextPicture && ['auto', 'side'].includes(nextPicture.dataset.dtiPlanWrap)
            && !followingPictureProse(inlineLayoutSlot(nextPicture))) break
          blocks.push(block)
          current = block
        } else if (block?.matches('.fork-stage-paragraph, .fork-bubble')
          && pictureProse(block.nextElementSibling)) {
          // Let a dialogue row follow the float when there is narration beyond it.
          blocks.push(block, block.nextElementSibling)
          current = block.nextElementSibling
        } else break
      }
      return blocks
    }

    function pictureProse(prose) {
      if (!prose?.matches('.fork-bubbles, .fork-stage-markdown, .dsh-tavern-colored-markdown, .markdown, p, [data-dti-prose]')) return null
      if (prose.matches('.fork-bubble') || prose.querySelector('.fork-bubble, figure, img, h1, h2, h3, h4, pre, table, ol, ul, iframe')) return null
      return prose.textContent.trim() ? prose : null
    }

    function agentNarration(prose) {
      if (!prose) return null
      const paragraphs = [...prose.querySelectorAll('p')]
      return (paragraphs.length ? paragraphs : [prose]).some(paragraph => !pictureDialogue(paragraph)) ? prose : null
    }

    function pictureDialogue(node, text = node.textContent.trim()) {
      return Boolean(node.closest('blockquote')) || /^[「『“\u0022]/u.test(text)
    }

    function precedingPictureProse(slot) {
      let prose = slot.previousElementSibling
      if (prose?.matches('.dsh-tavern-story-body')) prose = prose.lastElementChild
      if (prose?.matches('.fork-bubbles') && prose.querySelector('.fork-bubble')) prose = prose.lastElementChild
      prose = pictureProse(prose)
      if (!prose) return null
      const paragraphs = prose.querySelectorAll('p')
      const last = paragraphs[paragraphs.length - 1] || prose
      if (pictureDialogue(last)) return null
      return Array.from(paragraphs).some(paragraph => pictureDialogue(paragraph)) ? last : prose
    }

    function agentSideWidth(item, width, available) {
      const preferred = available * parseFloat(width) / 100
      return Math.round(Math.min(Math.max(184, preferred), inlineWrapWidth(item, 'side'), 520))
    }

    function isInlinePictureSlot(slot) {
      return slot?.matches(DISPLAY_FIGURES) || (slot?.matches('[data-dsh-script-media]') && slot.querySelector(DISPLAY_FIGURES))
    }

    function agentSideWrapProse(item, blocks, slot, width, settings, requestedWrap) {
      if (isInlinePictureSlot(slot.previousElementSibling)) return null
      const paragraphs = blocks.filter(pictureProse).flatMap(block => {
        const children = [...block.querySelectorAll('p')]
        return children.length ? children : [block]
      })
      const first = paragraphs[0]
      const texts = paragraphs.map(node => node.textContent.trim())
      if (paragraphs.every((node, index) => pictureDialogue(node, texts[index]))) return null

      const { fontSize, lineHeight } = getComputedStyle(first)
      const em = parseFloat(fontSize) || 16
      const line = parseFloat(lineHeight) || em * 1.6
      const advances = texts.map(text => {
        const cjk = text.match(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/gu)?.length ?? 0
        return em * (cjk + (text.length - cjk) * .54)
      })
      // Size the image against a stable reading column. The real column still
      // sets the maximum and can fall back to stacked layout when it is too narrow.
      const referenceWidth = 600
      const image = item.querySelector('img[src]')
      const aspect = image.naturalWidth ? image.naturalHeight / image.naturalWidth : 1
      const readableWidth = 220
      const shortPortrait = aspect > 1.18 && advances.reduce((total, advance) => total + advance, 0) < em * 190
      const preferred = Math.min(shortPortrait ? 210 : Math.max(readableWidth, referenceWidth * Math.min(parseFloat(width) / 100, .39)),
        inlineWrapWidth(item, 'side'))
      const minWidth = Math.min(preferred, aspect > 1.18 ? 184 : readableWidth)
      const chrome = (settings.caption && item.querySelector('figcaption') ? 24 : 0) +
        (settings.actions && item.querySelector('.dsh-tavern-image-actions, .dti-inline-actions') ? 36 : 0)
      const minimumCoverage = requestedWrap === 'side' ? .51 : .58
      let fallback = null
      // Favor a smaller picture if it fills the margin with more of the same passage.
      for (const candidate of [preferred, preferred * .94, preferred * .86, preferred * .76, minWidth]) {
        if (candidate < minWidth) continue
        const column = referenceWidth - candidate - 14
        const lines = advances.reduce((sum, advance) => sum + Math.ceil(advance / column), 0)
        const proseHeight = (lines + Math.max(0, advances.length - 1) * .5) * line
        const coverage = proseHeight / (candidate * aspect + chrome)
        if (lines < 3 || coverage < minimumCoverage) continue
        const fit = { width: candidate }
        if (coverage >= .73) return fit
        fallback ??= fit
      }
      return fallback
    }

    function agentIndependentWidth(item, width, requestedWrap) {
      const image = item.querySelector('img[src]')
      const portrait = image?.naturalWidth && image.naturalHeight / image.naturalWidth > 1.18
      const wasSide = requestedWrap === 'auto' || requestedWrap === 'side'
      if (wasSide && (inlineLayoutSlot(item).parentElement?.clientWidth ?? 500) < 500) {
        return Math.max(54, Math.min(68, parseFloat(width))) + '%'
      }
      const percent = Math.min(parseFloat(width), wasSide ? 48 : portrait ? 67 : 100) + '%'
      return wasSide ? `min(${percent}, ${portrait ? 280 : 320}px)` : percent
    }

    function inlineWrapWidth(item, mode) {
      const available = inlineLayoutSlot(item).parentElement?.clientWidth || IMAGE_WIDTH_LIMIT.max
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      if (mode === 'both') return Math.floor(Math.min(available * .44, available - 22 * rem - 28))
      if (mode === 'side' && available >= 500) return Math.floor(Math.min(available * .64, available - 13 * rem))
      return available
    }

    function setCustomWrap(item, available, width, offset) {
      if (offset === null || !available) {
        delete item.dataset.dtiCustomSide
        item.style.removeProperty('--dti-custom-inset')
        return
      }
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const pictureWidth = Math.min(width || available * .42, inlineWrapWidth(item, 'side'))
      const free = available - pictureWidth
      const desired = free * Math.min(offset, 100 - offset) / 100
      item.dataset.dtiCustomSide = offset < 50 ? 'left' : 'right'
      item.style.setProperty('--dti-custom-inset', Math.min(desired, Math.max(0, free - 13 * rem - 14)) + 'px')
    }

    function clearCenteredResume(prose) {
      const resume = prose.querySelector('[data-dti-center-resume]')
      if (!resume) return
      delete resume.dataset.dtiCenterResume
      resume.style.removeProperty('--dti-resume-padding')
    }

    function fitCenteredProse(prose, pictureBox) {
      clearCenteredResume(prose)
      const proseBox = prose.getBoundingClientRect()
      const columnLimit = pictureBox.bottom - proseBox.top + 28
      if (proseBox.height <= columnLimit) return true
      const paragraphs = Array.from(prose.querySelectorAll('p')).filter(node => !node.closest('blockquote'))
      let first = 1, last = paragraphs.length - 1, resume = null
      while (first <= last) {
        const mid = (first + last) >> 1
        const paragraph = paragraphs[mid]
        paragraph.dataset.dtiCenterResume = ''
        const box = paragraph.getBoundingClientRect()
        delete paragraph.dataset.dtiCenterResume
        // Inspect only paragraph boundaries so the original selection, order and markup stay intact.
        if (box.width < proseBox.width * .9) return false
        if (box.top - proseBox.top <= columnLimit) { resume = paragraph; first = mid + 1 }
        else last = mid - 1
      }
      if (!resume) return false
      resume.dataset.dtiCenterResume = ''
      const padding = Math.max(0, Math.ceil(pictureBox.bottom + 6 - resume.getBoundingClientRect().top))
      if (padding) resume.style.setProperty('--dti-resume-padding', padding + 'px')
      return true
    }

    function applyImagePlacement(config) {
      const layout = config.imageDisplayLayout === 'agent' ? 'agent' : 'manual'
      const next = {
        position: layout !== 'agent' && IMAGE_POSITIONS.some(([key]) => key === config.imageDisplayPosition) ? config.imageDisplayPosition : 'inline',
        follow: IMAGE_FOLLOW_MODES.some(([key]) => key === config.imageDisplayFollow) ? config.imageDisplayFollow : 'scroll',
        width: normalizeImageWidth(config.imageDisplayWidth),
        layout,
        wrap: config.imageDisplayWrap === true,
        align: INLINE_ALIGNMENTS.some(([key]) => key === config.imageDisplayAlign) ? config.imageDisplayAlign : 'center',
        offset: normalizeInlineImageOffset(config.imageDisplayOffset),
        textScale: normalizeWrapTextScale(config.imageDisplayTextScale),
        caption: config.imageDisplayCaption === true,
        actions: config.imageDisplayActions !== false,
      }
      if (Object.keys(next).every(key => next[key] === imagePlacement[key])) return
      imagePlacement = next
      for (const listener of placementListeners) listener(next)
    }

    function InlineImageLayout({ settings }) {
      const [figure, setFigure] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [note, setNote] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const drag = React.useRef(null)
      const sliderEdit = React.useRef(null)
      const widthSlider = React.useRef(null)
      const handle = React.useRef(null)
      const [widthMetrics, setWidthMetrics] = React.useState(null)
      const frame = React.useRef(0)
      const syncRef = React.useRef(null)
      const draftRef = React.useRef(draft)
      draftRef.current = draft
      let createPortal
      try { createPortal = require('react-dom').createPortal } catch { return null }
      const active = settings.position === 'inline' && settings.layout === 'manual' && figure
      React.useLayoutEffect(() => {
        openInlineLayout = () => {
          const pictures = inlinePictureRoots().filter(item => item.getClientRects().length)
          const center = window.innerHeight * .53
          const visible = pictures.filter(item => {
            const rect = item.getBoundingClientRect()
            return rect.width && rect.height && rect.bottom > 0 && rect.top < window.innerHeight
          })
          const candidates = visible.length ? visible : pictures
          const distance = item => {
            const rect = item.getBoundingClientRect()
            return Math.abs(rect.top + rect.height / 2 - center)
          }
          const selected = candidates.reduce((best, item) => !best || distance(item) < distance(best) ? item : best, null)
          if (!selected) return false
          setFigure(selected)
          setNote('')
          requestAnimationFrame(() => {
            selected.scrollIntoView({ block: 'center', inline: 'nearest' })
            widthSlider.current?.focus({ preventScroll: true })
          })
          return true
        }
        return () => { openInlineLayout = null }
      }, [])

      React.useLayoutEffect(() => {
        if (settings.position !== 'inline') return
        let scheduled = 0
        let previous = new Set()
        let contexts = new Set()
        let markedProse = new Set()
        let observed = new Set()
        const centerFits = new WeakMap()
        const sync = () => {
          scheduled = 0
          const next = new Set(inlinePictureRoots())
          const nextContexts = new Set()
          const nextProse = new Set()
          const nextObserved = new Set()
          const controlImages = new Map()
          const picturedTurns = new Set()
          const agentLayouts = settings.layout === 'agent' ? agentRoundLayouts(next) : null
          for (const item of next) {
            const turn = item.closest('.dsh-tavern-assistant')
            item.toggleAttribute('data-dti-inline-separation', picturedTurns.has(turn))
            if (turn) picturedTurns.add(turn)
            const selected = active === item
            const { width, wrap, agent, offset, textScale } = paintInlineLayout(item, settings, selected ? draftRef.current : null, agentLayouts?.get(item))
            const photo = item.querySelector('img[src]')
            if (settings.actions && item.querySelector('.dsh-tavern-image-actions, .dti-inline-actions')) {
              controlImages.set(item, photo)
              nextObserved.add(photo)
            } else {
              delete item.dataset.dtiReadyControls
              item.style.removeProperty('--dti-control-width')
            }
            delete item.dataset.dtiPicturePair
            item.style.removeProperty('--dti-pair-height')
            item.toggleAttribute('data-dti-inline-editing', Boolean(active))
            item.toggleAttribute('data-dti-inline-selected', selected)
            const slot = inlineLayoutSlot(item)
            const container = slot.parentElement
            const pairAnchor = container?.matches('.dsh-tavern-plugin-media-list') && container.firstElementChild === slot ? container : slot
            const prose = followingPictureProse(slot)
            let effectiveWrap = wrap === 'auto' ? 'side' : wrap
            if (container && (wrap !== 'none' || agent)) nextObserved.add(container)
            if (!container || !prose) effectiveWrap = 'none'
            const wideAgentSide = agent && (wrap === 'side' || wrap === 'auto') && container?.clientWidth >= 500
            const sideBlocks = effectiveWrap === 'side' ? followingSideProse(prose, slot) : []
            const sideProse = wideAgentSide && prose
              ? agentSideWrapProse(item, sideBlocks, slot, width, settings, wrap) : null
            const shortProse = wideAgentSide && !sideProse && agentNarration(prose)
            const preceding = wideAgentSide && !sideProse ? precedingPictureProse(pairAnchor) : null
            const usedProse = preceding && (nextProse.has(preceding) || nextProse.has(preceding.closest('[data-dti-wrap-prose]')))
            const pair = preceding && !usedProse && (!shortProse || preceding.textContent.trim().length > shortProse.textContent.trim().length) ? preceding : null
            if (effectiveWrap === 'side' && (container.clientWidth < 500 || (agent && (!sideProse && !shortProse || pair)))) effectiveWrap = 'none'
            if (effectiveWrap === 'both') {
              const text = prose.textContent.trim()
              if (container.clientWidth < 650 || inlineWrapWidth(item, 'both') < 160 || text.length < (/[\u3400-\u9fff]/u.test(text) ? 72 : 128))
                effectiveWrap = 'none'
            }
            if (sideProse) {
              const room = Math.max(0, container.clientWidth - 573)
              const growBy = Math.min(sideProse.width * .18, room * .1)
              const wideGrowth = Math.max(0, container.clientWidth - 1080) * .4
              const expanded = Math.min(sideProse.width + growBy + wideGrowth,
                Math.max(sideProse.width + growBy, agentSideWidth(item, width, container.clientWidth)))
              item.style.setProperty('--dti-side-width', Math.round(expanded) + 'px')
            } else if (shortProse && !pair) {
              const sideWidth = agentSideWidth(item, width, container.clientWidth)
              const tall = photo.naturalHeight > photo.naturalWidth * 1.18
              item.style.setProperty('--dti-side-width', (tall ? Math.min(sideWidth, 220) : sideWidth) + 'px')
            } else item.style.removeProperty('--dti-side-width')
            item.removeAttribute('data-dti-agent-independent')
            setCustomWrap(item, effectiveWrap === 'side' ? container.clientWidth : 0, width, offset)
            if (effectiveWrap === 'none') {
              if (agent) {
                if (!container || container.clientWidth < 500) item.dataset.dtiInlineLayout = 'center'
                else if (wideAgentSide && item.dataset.dtiInlineLayout === 'center') item.dataset.dtiInlineLayout = 'right'
                const sideWidth = wideAgentSide ? agentSideWidth(item, width, container.clientWidth) + 'px' : null
                item.style.setProperty('--dti-inline-width', sideWidth || agentIndependentWidth(item, width, wrap))
                if (!pair) item.dataset.dtiAgentIndependent = photo.naturalHeight > photo.naturalWidth * 1.18 ? 'portrait' : ''
                if (pair) {
                  // Reserve room in the previous passage and keep both nodes in their original reading order.
                  clearProse(pair)
                  delete item.dataset.dtiInlineWrap
                  item.dataset.dtiPicturePair = ''
                  const pairContext = pairAnchor.parentElement
                  pairContext.dataset.dtiLayoutFlow = ''
                  const height = Math.ceil(item.getBoundingClientRect().height) + 'px'
                  item.style.setProperty('--dti-pair-height', height)
                  pair.style.setProperty('--dti-pair-height', height)
                  pair.style.setProperty('--dti-pair-width', sideWidth)
                  pair.dataset.dtiBeforePicture = item.dataset.dtiInlineLayout
                  nextContexts.add(pairContext)
                  nextProse.add(pair)
                  nextObserved.add(item)
                }
              }
              delete item.dataset.dtiInlineWrap
              item.style.removeProperty('--dti-center-width')
              item.style.removeProperty('--dti-center-overlap')
              if (prose && markedProse.has(prose)) clearProse(prose)
              if (prose && !settings.caption && !settings.actions) {
                prose.dataset.dtiCompactProse = ''
                nextProse.add(prose)
              }
              continue
            }
            if (effectiveWrap === 'side' && item.dataset.dtiInlineLayout === 'center') item.dataset.dtiInlineLayout = 'right'
            item.dataset.dtiInlineWrap = effectiveWrap
            container.dataset.dtiLayoutFlow = ''
            for (const block of effectiveWrap === 'side' ? sideBlocks : [prose]) {
              if (block.hasAttribute('data-dti-before-picture')) clearProse(block)
              block.dataset.dtiWrapProse = effectiveWrap
              block.toggleAttribute('data-dti-compact-prose', block === prose && !settings.caption && !settings.actions)
              block.toggleAttribute('data-dti-text-scaled', textScale !== 100)
              if (textScale === 100) block.style.removeProperty('--dti-text-scale')
              else block.style.setProperty('--dti-text-scale', textScale / 100)
              nextProse.add(block)
            }
            nextContexts.add(container)
            if (effectiveWrap === 'both') {
              const requested = typeof width === 'string' ? container.clientWidth * parseFloat(width) / 100 : width || container.clientWidth * .38
              const centerWidth = Math.min(requested, inlineWrapWidth(item, 'both')) + 'px'
              item.style.setProperty('--dti-center-width', centerWidth)
              prose.style.setProperty('--dti-center-width', centerWidth)
              const overlap = Math.ceil(item.getBoundingClientRect().height) + 'px'
              item.style.setProperty('--dti-center-overlap', overlap)
              prose.style.setProperty('--dti-center-overlap', overlap)
              const fitKey = [container.clientWidth, centerWidth, overlap, textScale, prose.textContent.length].join(':')
              let fit = centerFits.get(prose)
              if (fit?.key !== fitKey || fit.resume && (!prose.contains(fit.resume) || !fit.resume.hasAttribute('data-dti-center-resume'))) {
                const okay = fitCenteredProse(prose, item.getBoundingClientRect())
                fit = { key: fitKey, okay, resume: prose.querySelector('[data-dti-center-resume]') }
                centerFits.set(prose, fit)
              }
              if (!fit.okay) {
                delete item.dataset.dtiInlineWrap
                clearProse(prose)
                prose.toggleAttribute('data-dti-compact-prose', !settings.caption && !settings.actions)
              }
              nextObserved.add(item)
            }
          }
          for (const item of previous) if (!next.has(item)) clear(item)
          for (const el of contexts) if (!nextContexts.has(el)) delete el.dataset.dtiLayoutFlow
          for (const el of markedProse) if (!nextProse.has(el)) clearProse(el)
          const controlWidths = [...controlImages].map(([item, image]) => [item, image.getBoundingClientRect().width])
          for (const [item, width] of controlWidths) {
            item.toggleAttribute('data-dti-ready-controls', width > 0)
            if (width > 0) item.style.setProperty('--dti-control-width', width + 'px')
          }
          for (const el of observed) if (!nextObserved.has(el)) resize.unobserve(el)
          for (const el of nextObserved) if (!observed.has(el)) resize.observe(el)
          previous = next
          contexts = nextContexts
          markedProse = nextProse
          observed = nextObserved
          if (active && !next.has(active)) setFigure(null)
        }
        function clear(item) {
          for (const attr of ['dtiInlineLayout', 'dtiInlineSeparation', 'dtiInlineWrap', 'dtiInlineEditing', 'dtiInlineSelected', 'dtiWidthActive', 'dtiHideCaption', 'dtiHideActions', 'dtiCustomSide', 'dtiAgentIndependent', 'dtiPicturePair', 'dtiReadyControls']) delete item.dataset[attr]
          for (const name of ['--dti-inline-width', '--dti-inline-offset', '--dti-side-width', '--dti-center-width', '--dti-center-overlap', '--dti-custom-inset', '--dti-pair-height', '--dti-control-width']) item.style.removeProperty(name)
        }
        function clearProse(prose) {
          clearCenteredResume(prose)
          delete prose.dataset.dtiWrapProse
          delete prose.dataset.dtiCompactProse
          delete prose.dataset.dtiTextScaled
          delete prose.dataset.dtiBeforePicture
          for (const name of ['--dti-text-scale', '--dti-center-width', '--dti-center-overlap', '--dti-pair-width', '--dti-pair-height']) prose.style.removeProperty(name)
        }
        const resize = new ResizeObserver(() => { if (!scheduled) scheduled = requestAnimationFrame(sync) })
        const loaded = event => {
          if (!scheduled && event.target.matches?.('img') && event.target.closest(DISPLAY_FIGURES)) scheduled = requestAnimationFrame(sync)
        }
        const observer = new MutationObserver(changes => {
          if (scheduled || !changes.some(change => change.target.closest?.(DISPLAY_FIGURES) ||
            [...change.addedNodes, ...change.removedNodes].some(node => node.nodeType === 1 &&
              (node.matches(DISPLAY_FIGURES) || node.querySelector(DISPLAY_FIGURES))))) return
          scheduled = requestAnimationFrame(sync)
        })
        syncRef.current = () => { cancelAnimationFrame(scheduled); sync() }
        sync()
        document.body.addEventListener('load', loaded, true)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'data-dti-plan-align', 'data-dti-plan-width', 'data-dti-plan-wrap'] })
        return () => {
          cancelAnimationFrame(scheduled); observer.disconnect(); resize.disconnect(); syncRef.current = null
          document.body.removeEventListener('load', loaded, true)
          for (const item of previous) clear(item)
          for (const el of contexts) delete el.dataset.dtiLayoutFlow
          for (const el of markedProse) clearProse(el)
        }
      }, [settings, active])
      React.useLayoutEffect(() => { if (active) syncRef.current?.() }, [active, draft])
      React.useLayoutEffect(() => {
        if (!active) return
        const image = active.querySelector('img')
        const grip = handle.current
        if (!image || !grip) return
        const positionHandle = () => {
          const outer = active.getBoundingClientRect()
          const picture = image.getBoundingClientRect()
          grip.style.setProperty('--dti-inline-handle-x', Math.max(2, (settings.align === 'right' ? picture.left : picture.right - grip.offsetWidth) - outer.left) + 'px')
          grip.style.setProperty('--dti-inline-handle-y', Math.max(2, picture.bottom - outer.top - grip.offsetHeight) + 'px')
          const value = Math.round(picture.width)
          const max = Math.max(IMAGE_WIDTH_LIMIT.min, Math.min(IMAGE_WIDTH_LIMIT.max, inlineWrapWidth(active, active.dataset.dtiInlineWrap)))
          setWidthMetrics(previous => previous?.item === active && previous.value === value && previous.max === max ? previous : { item: active, value, max })
        }
        const ro = new ResizeObserver(positionHandle)
        ro.observe(active)
        ro.observe(image)
        positionHandle()
        return () => ro.disconnect()
      }, [active, settings.align, settings.offset, draft?.offset])

      React.useEffect(() => {
        if (!active) return
        const select = event => {
          if (event.target.closest?.('.dti-inline-layout-controls')) return
          const item = event.target.closest?.('[data-dti-inline-layout]')
          if (!item || !event.target.closest?.('img, .dsh-tavern-image-preview')) return
          event.preventDefault()
          event.stopImmediatePropagation()
          if (!saving && item !== active) { setFigure(item); setNote('') }
        }
        const escape = event => {
          if (event.key !== 'Escape' || document.querySelector('dialog:modal')) return
          event.preventDefault()
          event.stopImmediatePropagation()
          if (drag.current || sliderEdit.current) { drag.current = null; sliderEdit.current = null; cancelAnimationFrame(frame.current); setDraft(null) }
          else { setFigure(null); setDraft(null) }
        }
        document.addEventListener('click', select, true)
        document.addEventListener('keydown', escape, true)
        return () => {
          document.removeEventListener('click', select, true)
          document.removeEventListener('keydown', escape, true)
          cancelAnimationFrame(frame.current)
        }
      }, [active, saving])

      async function saveInline(next) {
        if (saving) return
        setDraft(next)
        setSaving(true)
        setNote('')
        try {
          const payload = {}
          if (next.width !== undefined) payload.imageDisplayWidth = next.width
          if (next.align) payload.imageDisplayAlign = next.align
          if (next.offset !== undefined) payload.imageDisplayOffset = next.offset
          if (next.textScale !== undefined) payload.imageDisplayTextScale = next.textScale
          const response = await jsonFetch(BASE + '/config', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ config: payload }) })
          publishInlineConfig(response.state?.config)
          setNote((globalThis.__dshTavernT?.("imageImageDisplay.b5377a3d") ?? "图片显示默认设置已保存"))
        } catch (error) { setNote((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: error.message }) : ('保存失败：' + error.message))) }
        finally { setDraft(null); setSaving(false) }
      }

      if (!active || !createPortal) return null
      const actualWidth = () => Math.round(active.querySelector('img')?.getBoundingClientRect().width || settings.width || IMAGE_WIDTH_LIMIT.fallback)
      const limitWidth = value => normalizeImageWidth(Math.min(value, inlineWrapWidth(active, active.dataset.dtiInlineWrap)))
      const startResize = event => {
        if (event.button !== 0 || event.isPrimary === false || saving) return
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        const width = actualWidth()
        drag.current = { x: event.clientX, width, next: width, id: event.pointerId }
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      const moveResize = event => {
        const current = drag.current
        if (current?.id !== event.pointerId) return
        current.next = limitWidth(current.width + (event.clientX - current.x) * (settings.align === 'right' ? -1 : settings.align === 'center' ? 2 : 1))
        cancelAnimationFrame(frame.current)
        frame.current = requestAnimationFrame(() => setDraft({ width: current.next }))
      }
      const finishResize = (event, save) => {
        const current = drag.current
        if (current?.id !== event.pointerId) return
        cancelAnimationFrame(frame.current)
        drag.current = null
        if (save && current.next !== current.width) void saveInline({ width: current.next })
        else setDraft(null)
      }
      const keyResize = event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || saving || drag.current) return
        event.preventDefault()
        const delta = event.shiftKey ? 40 : 12
        const next = event.key === 'Home' ? IMAGE_WIDTH_LIMIT.min : event.key === 'End' ? IMAGE_WIDTH_LIMIT.max
          : actualWidth() + (event.key === 'ArrowRight' ? delta : -delta)
        void saveInline({ width: limitWidth(next) })
      }
      function finishSlider(key, commit = true) {
        const edit = sliderEdit.current
        if (edit?.key !== key) return
        sliderEdit.current = null
        if (commit && edit.value !== edit.start) void saveInline({ [key]: edit.value })
        else setDraft(null)
      }
      function inlineSlider({ key, label, unit, min, max, saved, ref }) {
        const value = Math.min(max, Math.max(min, draft?.[key] ?? saved))
        const display = value + unit
        return h('label', { className: 'dti-inline-width' }, h('span', null, label),
          h('input', { ref, type: 'range', min, max, value, 'aria-label': label, 'aria-valuetext': display, disabled: saving,
            onChange: event => {
              const next = event.target.valueAsNumber
              if (sliderEdit.current?.key !== key) sliderEdit.current = { key, start: saved }
              sliderEdit.current.value = next
              setNote('')
              setDraft({ [key]: next })
            },
            onPointerUp: () => finishSlider(key),
            onPointerCancel: () => finishSlider(key, false),
            onBlur: () => finishSlider(key),
            onKeyUp: event => {
              if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Enter'].includes(event.key)) finishSlider(key)
            } }),
          h('span', { 'aria-hidden': true }, display))
      }
      const widthMax = widthMetrics?.item === active ? widthMetrics.max : IMAGE_WIDTH_LIMIT.max
      const widthValue = widthMetrics?.item === active && widthMetrics.value ? widthMetrics.value : actualWidth()
      const alignment = draft?.align || settings.align
      return h(React.Fragment, null,
        createPortal(h('button', { type: 'button', ref: handle, className: 'dti-inline-resize', 'aria-label': (globalThis.__dshTavernT?.("imageImageDisplay.ab404db9") ?? "拖动调整图片大小，可用方向键"),
          disabled: saving, onPointerDown: startResize, onPointerMove: moveResize, onPointerUp: event => finishResize(event, true),
          onPointerCancel: event => finishResize(event, false), onLostPointerCapture: event => finishResize(event, false), onKeyDown: keyResize }, '↔'), active),
        createPortal(h('div', { className: 'dti-inline-layout-controls', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageImageDisplay.1b4da849") ?? "正文图片显示编辑") },
          inlineSlider({ key: 'width', label: (globalThis.__dshTavernT?.("imageImageDisplay.a4bacaec") ?? "显示宽度"), unit: ' px', min: IMAGE_WIDTH_LIMIT.min, max: widthMax, saved: widthValue, ref: widthSlider }),
          alignment === 'custom' ? inlineSlider({ key: 'offset', label: (globalThis.__dshTavernT?.("imageImageDisplay.19004669") ?? "水平位置"), unit: '%', min: 0, max: 100, saved: settings.offset }) : null,
          h('div', { className: 'dti-inline-adjustments' },
            h('div', { className: 'dti-inline-alignment', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("imageImageDisplay.88c34452") ?? "位置") },
              INLINE_ALIGNMENTS.map(([key, label]) => h('button', { key, type: 'button', 'aria-pressed': alignment === key,
                disabled: saving, onClick: () => void saveInline({ align: key }) }, label))),
            settings.wrap ? h('label', { className: 'dti-inline-text-size' }, (globalThis.__dshTavernT?.("imageImageDisplay.4be9ea01") ?? "文字大小"),
              h('input', { key: settings.textScale, type: 'number', min: 80, max: 130, defaultValue: settings.textScale,
                onKeyDown: event => { if (event.key === 'Enter') event.currentTarget.blur() },
                onBlur: event => {
                  const next = normalizeWrapTextScale(event.target.value)
                  event.target.value = next
                  if (next !== settings.textScale) void saveInline({ textScale: next })
                } }), '%') : null,
            h('button', { type: 'button', className: 'dti-inline-reset', disabled: saving || !settings.width && settings.align === 'center' && settings.offset === 50,
              onClick: () => void saveInline({ width: 0, align: 'center', offset: 50 }) }, (globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认")),
            h('button', { type: 'button', className: 'dti-inline-done', disabled: saving, onClick: () => { setFigure(null); setDraft(null) } }, (globalThis.__dshTavernT?.("common.33246f6a") ?? "完成"))),
          h('span', { role: 'status', 'data-error': note.startsWith('保存失败') || undefined }, note)), document.body))
    }

    function installHostPromptEditor() {
      const fallback = new WeakSet()
      let request = 0
      let currentPanel
      try { if (typeof require('react-dom').createPortal !== 'function') return } catch { return }
      const edit = event => {
        const button = event.target.closest?.('button:is([title^="自己改这张图"], [data-dsh-illustration-action="redraw"], [data-dsh-illustration-action="image-edit"]):not(:disabled)')
        if (!button || event.defaultPrevented || fallback.has(button) || typeof openPromptEditor !== 'function') return
        const figure = button.closest(DISPLAY_FIGURES)
        const image = figure?.querySelector('.dsh-tavern-image-preview img[src]')
        if (!image) return
        const url = new URL(image.src)
        if (url.pathname !== '/api/dsh-tavern/plugin-media' || url.searchParams.has('version')) return
        const gameId = url.searchParams.get('sessionId')
        const mediaId = url.searchParams.get('id')
        if (!gameId || !mediaId) return
        const action = button.dataset.dshIllustrationAction
        const mode = action === 'image-edit' ? 'edit' : 'redraw'
        const expanded = action === 'redraw' || mode === 'edit'
        event.preventDefault()
        event.stopPropagation()
        const current = ++request
        if (currentPanel?.image === image && currentPanel.url === url.href && currentPanel.target.isConnected) {
          openPromptEditor({ forInlineTarget: currentPanel.target, trigger: button, mode, expanded, toggleInline: mode === 'redraw' })
          currentPanel.target.scrollIntoView({ block: 'nearest' })
          return
        }
        const params = new URLSearchParams({ gameId, mediaId })
        const turn = figure.closest('[data-chat-turn]')?.dataset.chatTurn
        if (turn) params.set('turn', turn)
        const recover = () => {
          if (current !== request || !button.isConnected || image.src !== url.href) return
          fallback.add(button)
          button.click()
          fallback.delete(button)
        }
        jsonFetch(BASE + '/media-prompt?' + params, { cache: 'no-store' }).then(result => {
          if (!result?.ok || !validMediaContext(result.context)) { recover(); return }
          if (current !== request || !button.isConnected || image.src !== url.href) return
          const anchor = figure.closest('[data-dsh-script-media]') || figure
          const target = document.createElement('div')
          target.className = 'dti-remake-mount'
          anchor.after(target)
          currentPanel = { image, target, url: url.href }
          openEditorFor(result.context.jobId, (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"), result.context, {
            inlineTarget: target, trigger: button, imageUrl: url.href, mode, expanded,
          })
          if (mode === 'edit') {
            requestAnimationFrame(() => { if (target.isConnected) target.scrollIntoView({ block: 'nearest' }) })
          }
        }).catch(recover)
      }
      document.addEventListener('click', edit, true)
      return () => { request++; document.removeEventListener('click', edit, true) }
    }

    function ImagePlacementPanel() {
      const [settings, setSettings] = React.useState(imagePlacement)
      const [pictures, setPictures] = React.useState([])
      const [selected, select] = React.useState('')
      const [collapsed, setCollapsed] = React.useState(false)
      const [offset, setOffset] = React.useState(null)
      const [sizeNote, setSizeNote] = React.useState('')
      const drag = React.useRef(null)
      const resize = React.useRef(null)
      const saveTimer = React.useRef(null)
      const pendingWidth = React.useRef(null)
      const savingWidth = React.useRef(false)
      React.useEffect(() => () => clearTimeout(saveTimer.current), [])
      async function saveWidth(value) {
        clearTimeout(saveTimer.current)
        pendingWidth.current = normalizeImageWidth(value)
        if (savingWidth.current) return
        savingWidth.current = true
        try {
          while (pendingWidth.current !== null) {
            const width = pendingWidth.current
            pendingWidth.current = null
            try {
              const response = await jsonFetch(BASE + '/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config: { imageDisplayWidth: width } }) })
              // A completed request must not reset a newer live preview.
              if (pendingWidth.current === null && !resize.current && imagePlacement.width === width) {
                window.dispatchEvent(new CustomEvent('dsh-tavern-image:config', { detail: response.state?.config }))
                setSizeNote('')
              }
            } catch {
              if (pendingWidth.current === null) setSizeNote((globalThis.__dshTavernT?.("imageImageDisplay.7898c79b") ?? "大小保存失败，请重新调节重试"))
            }
          }
        } finally { savingWidth.current = false }
      }
      function previewWidth(value) {
        applyImageWidth(value)
        setSizeNote('')
        clearTimeout(saveTimer.current)
        if (!resize.current) saveTimer.current = setTimeout(() => saveWidth(imagePlacement.width), 300)
      }
      function finishResize() {
        if (!resize.current) return
        resize.current = null
        saveWidth(imagePlacement.width)
      }
      React.useEffect(() => {
        placementListeners.add(setSettings)
        setSettings(imagePlacement)
        return () => placementListeners.delete(setSettings)
      }, [])
      React.useEffect(() => { setCollapsed(false); setOffset(null) }, [settings.position])

      function collectPictures() {
        return [...document.querySelectorAll(DISPLAY_FIGURES)].flatMap(element => {
          if (element.parentElement?.closest(DISPLAY_FIGURES)) return []
          const img = element.querySelector('img')
          const src = img?.getAttribute('src')
          if (!src) return []
          return [{ src, title: img.alt || (globalThis.__dshTavernT?.("imageImageDisplay.daca048e") ?? "正文插图"), element, anchor: element.closest('[data-chat-turn]') || element }]
        })
      }

      function viewPictures(records, index, source, note) {
        const item = records[index]
        if (!item) return
        const images = records.map(({ src, title, element }, key) => ({ url: src, alt: title, element, key }))
        openImageOverlay?.({ open: true, images, index, note, source, key: index, launchBox: source?.getBoundingClientRect() })
      }

      React.useEffect(installHostPromptEditor, [])

      React.useEffect(() => {
        if (settings.position !== 'inline') return
        const open = event => {
          if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || typeof openImageOverlay !== 'function') return
          const button = event.target.closest?.('.dsh-tavern-image-preview')
          const figure = button?.closest(DISPLAY_FIGURES)
          if (!figure) return
          if (figure.closest('[data-dti-inline-editing]')) return
          const records = collectPictures().filter(record => record.element.getClientRects().length)
          const index = records.findIndex(record => record.element === figure)
          if (index < 0) return
          event.preventDefault()
          event.stopPropagation()
          viewPictures(records, index, button.querySelector('img'), (globalThis.__dshTavernT?.("imageViewer.41df6e52") ?? "场景插画"))
        }
        document.addEventListener('click', open, true)
        return () => document.removeEventListener('click', open, true)
      }, [settings.position])

      React.useEffect(() => {
        if (settings.position === 'inline') { setPictures([]); return }
        let records = []
        let frame = 0
        let needsScan = true
        let pointer = null
        function sample() {
          frame = 0
          if (document.hidden) return
          if (needsScan) {
            needsScan = false
            records = collectPictures()
            setPictures(previous => previous.length === records.length && previous.every((item, index) =>
              item.src === records[index].src && item.title === records[index].title && item.element === records[index].element) ? previous : records)
          }
          if (!records.length) { select(''); return }
          if (settings.follow === 'off') {
            select(current => records.some(record => record.src === current) ? current : records.at(-1).src)
            return
          }
          if (settings.follow === 'pointer' && !pointer) {
            select(current => records.some(record => record.src === current) ? current : records.at(-1).src)
            return
          }
          const line = settings.follow === 'pointer' ? pointer.y : window.innerHeight * 0.46
          const inTurn = pointer?.target?.closest?.('[data-chat-turn]')
          const sameTurn = settings.follow === 'pointer' && inTurn ? records.filter(record => record.anchor === inTurn) : []
          const candidates = sameTurn.length ? sameTurn : records
          let closest = null
          let distance = Infinity
          for (const record of candidates) {
            const rect = record.element.getBoundingClientRect()
            if (!rect.width || !rect.height) continue
            const current = Math.abs((rect.top + rect.bottom) / 2 - line)
            if (current < distance) { distance = current; closest = record }
          }
          if (closest) select(closest.src)
        }
        const schedule = () => { if (!frame) frame = requestAnimationFrame(sample) }
        const observe = new MutationObserver(changes => {
          if (!changes.some(change => {
            if (change.type === 'attributes') return change.target.closest?.(DISPLAY_FIGURES)
            return [...change.addedNodes, ...change.removedNodes].some(node =>
              node.nodeType === 1 && (node.matches(DISPLAY_FIGURES) || node.querySelector(DISPLAY_FIGURES)))
                || change.target.closest?.(DISPLAY_FIGURES)
          })) return
          needsScan = true
          schedule()
        })
        const trackPointer = event => {
          if (!event.target.closest?.('[data-chat-turn], [data-chat-flow-kind]') || event.target.closest?.('[data-dti-placement]')) return
          pointer = { y: event.clientY, target: event.target }
          schedule()
        }
        const trackCaret = () => {
          const selection = window.getSelection()
          const anchor = selection?.anchorNode?.parentElement
          if (!anchor?.closest('[data-chat-turn]') || !selection.rangeCount) return
          const rect = selection.getRangeAt(0).getBoundingClientRect()
          pointer = { y: rect.top + rect.height / 2, target: anchor }
          schedule()
        }
        document.addEventListener('visibilitychange', schedule)
        observe.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] })
        if (settings.follow !== 'off') {
          window.addEventListener('scroll', schedule, { capture: true, passive: true })
          window.addEventListener('resize', schedule, { passive: true })
        }
        if (settings.follow === 'pointer') {
          window.addEventListener('pointermove', trackPointer, { passive: true })
          document.addEventListener('selectionchange', trackCaret)
        }
        schedule()
        return () => {
          observe.disconnect()
          document.removeEventListener('visibilitychange', schedule)
          document.removeEventListener('selectionchange', trackCaret)
          if (frame) cancelAnimationFrame(frame)
          window.removeEventListener('scroll', schedule, true)
          window.removeEventListener('resize', schedule)
          window.removeEventListener('pointermove', trackPointer)
        }
      }, [settings.position, settings.follow])

      if (settings.position === 'inline') return h(React.Fragment, null,
        h(InlineImageLayout, { settings }), h('style', null, INLINE_IMAGE_CSS))
      const index = Math.max(0, pictures.findIndex(item => item.src === selected))
      const picture = pictures[index]
      const btn = { ...buttonStyle, padding: '3px 7px', fontSize: 12 }
      const side = settings.position === 'left' ? { left: 12 } : { right: 12 }
      const floating = settings.position === 'floating'
      const position = floating ? (offset || { right: 16, bottom: 18 }) : { ...side, top: 72 }
      const width = collapsed ? 'auto' : `min(${settings.width || (floating ? 420 : 300)}px, 88vw)`
      const startDrag = event => {
        if (!floating || event.target.closest('button') || event.button !== 0) return
        const rect = event.currentTarget.parentElement.getBoundingClientRect()
        drag.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, width: rect.width }
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      return h(React.Fragment, null,
        h(InlineImageLayout, { settings }),
        h('style', null, INLINE_IMAGE_CSS, `:is(${DISPLAY_FIGURES}) { min-height: 1px; min-width: 1px; } :is(${DISPLAY_FIGURES}) > :is(img, .dsh-tavern-image-preview, .dti-inline-picture-frame) { display: none !important; }`),
        picture ? h('aside', { 'data-dti-placement': settings.position, 'aria-label': (globalThis.__dshTavernT?.("imageImageDisplay.3c07a4f9") ?? "正文图片查看器"),
          style: { position: 'fixed', ...position, zIndex: 110, width, maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box',
            border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 10, padding: 8, boxShadow: '0 8px 24px #0003',
            background: 'var(--dsw-specific-input-major, Canvas)', color: 'var(--dsw-alias-label-primary, CanvasText)' } },
          h('div', { style: { display: 'flex', flexShrink: 0, alignItems: 'center', gap: 4, cursor: floating ? 'move' : 'default', touchAction: floating ? 'none' : 'auto' },
            onPointerDown: startDrag, onPointerUp: () => { drag.current = null }, onLostPointerCapture: () => { drag.current = null },
            onPointerMove: event => {
              if (!drag.current) return
              const { dx, dy, width } = drag.current
              setOffset({ left: Math.max(0, Math.min(window.innerWidth - width, event.clientX - dx)),
                top: Math.max(0, Math.min(window.innerHeight - 40, event.clientY - dy)) })
            } },
            h('strong', { style: { fontSize: 12, flex: 1 } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("imageImageDisplay.8c612ef2", { p0: index + 1, p1: pictures.length }) : ('插图 ' + (index + 1) + ' / ' + pictures.length))),
            collapsed ? null : h('button', { type: 'button', style: btn, 'aria-label': (globalThis.__dshTavernT?.("imageImageDisplay.9a99b059") ?? "上一张正文图片"), disabled: index < 1, onClick: () => select(pictures[index - 1].src) }, '‹'),
            collapsed ? null : h('button', { type: 'button', style: btn, 'aria-label': (globalThis.__dshTavernT?.("imageImageDisplay.e0073afe") ?? "下一张正文图片"), disabled: index + 1 >= pictures.length, onClick: () => select(pictures[index + 1].src) }, '›'),
            h('button', { type: 'button', style: btn, onClick: () => setCollapsed(value => !value) }, collapsed ? (globalThis.__dshTavernT?.("common.b0e24833") ?? "展开") : (globalThis.__dshTavernT?.("common.5d581564") ?? "收起"))),
          collapsed ? null : h('button', { type: 'button', style: { display: 'flex', flex: '0 1 auto', minHeight: 0, width: '100%', overflow: 'hidden', border: 0, background: 'transparent', padding: 0, marginTop: 6, cursor: 'zoom-in' },
            onClick: event => viewPictures(pictures, index, event.currentTarget.querySelector('img'), (globalThis.__dshTavernT?.("imageImageDisplay.daca048e") ?? "正文插图")) },
            h('img', { src: picture.src, alt: picture.title, style: { display: 'block', width: '100%', minHeight: 0, objectFit: 'contain', borderRadius: 6 } })),
          collapsed ? null : h('div', { style: { display: 'flex', flexShrink: 0, alignItems: 'center', gap: 8, marginTop: 8 } },
            h('input', { type: 'range', min: IMAGE_WIDTH_LIMIT.min, max: IMAGE_WIDTH_LIMIT.max, step: 1,
              'aria-label': (globalThis.__dshTavernT?.("imageImageDisplay.0c6e6508") ?? "悬浮图片宽度"), value: settings.width || (floating ? 420 : 300), style: { flex: 1, minWidth: 0, touchAction: 'none' },
              onPointerDown: event => {
                if (event.button !== 0) return
                event.preventDefault()
                event.currentTarget.focus()
                const rect = event.currentTarget.getBoundingClientRect()
                const span = IMAGE_WIDTH_LIMIT.max - IMAGE_WIDTH_LIMIT.min
                const track = Math.max(1, rect.width - 16)
                const value = imagePlacement.width || (floating ? 420 : 300)
                const thumbX = rect.left + 8 + (value - IMAGE_WIDTH_LIMIT.min) / span * track
                const start = Math.abs(event.clientX - thumbX) <= 12 ? value : normalizeImageWidth(IMAGE_WIDTH_LIMIT.min + (event.clientX - rect.left - 8) / track * span)
                // Keep the initial track as the ruler: the viewer itself changes width while dragging.
                resize.current = { x: event.clientX, value: start, scale: span / track }
                event.currentTarget.setPointerCapture(event.pointerId)
                previewWidth(start)
              },
              onPointerMove: event => {
                if (!resize.current) return
                previewWidth(resize.current.value + (event.clientX - resize.current.x) * resize.current.scale)
              },
              onPointerUp: finishResize, onPointerCancel: finishResize, onLostPointerCapture: finishResize,
              onChange: event => { if (!resize.current) previewWidth(event.target.value) },
              onBlur: () => { if (!resize.current) saveWidth(imagePlacement.width) } }),
            h('span', { style: { fontSize: 12, minWidth: '7ch', textAlign: 'right', whiteSpace: 'nowrap' } }, (settings.width || (floating ? 420 : 300)) + ' px')),
          sizeNote && !collapsed ? h('small', { role: 'status' }, sizeNote) : null) : null)
    }
