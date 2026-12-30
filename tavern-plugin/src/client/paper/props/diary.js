// 通用私人日记 / 手记本模板：装帧封面 → 卷曲翻页（curl + bow）→ 自动分页 → 可选夹藏便笺抽拉。
// 废弃原参考组件的固定 6 页与手工 | 断行，按 // 分段并用 Canvas 测量自动分页。
import {
  TAU, clamp, lerp, smoothstep, isReducedMotion, makeCanvas, roundedPath,
  paintStock, drawEmblem, drawFourStar, loadTextureImage, createEl, hexToRgba, wrapText
} from './surface.js'

const { PI, sin, cos, abs, min, max, round, ceil, sqrt, hypot } = Math
const W = 320, H = 476, C = 332, D = 494, VW = 736, VH = 590, X = 368

function paginateDiary(title, body) {
  const sections = String(body || '').split(/\/\/+/).map(s => s.trim()).filter(Boolean)
  const tmp = makeCanvas(20, 20, 1).getContext('2d')
  tmp.font = '400 20px "Kaiti SC","STKaiti","KaiTi","Songti SC",serif'
  const linesPerPage = 8
  const pages = []

  const rawSections = sections.length ? sections : ['']
  rawSections.forEach((sec, si) => {
    let head = si === 0 ? title : ''
    let text = sec
    const m = sec.match(/^([^：:\n]{2,18})[:：](.+)$/)
    if (m && si > 0) {
      head = m[1].trim()
      text = m[2].trim()
    }
    const wrapped = wrapText(tmp, text, 256)
    for (let i = 0; i < wrapped.length; i += linesPerPage) {
      pages.push({
        head: i === 0 ? (head || '') : '',
        lines: wrapped.slice(i, i + linesPerPage)
      })
    }
  })

  if (pages.length < 2) pages.push({ head: '', lines: [] })
  if (pages.length % 2 === 1) pages.push({ head: '', lines: [] })
  return pages
}

function buildCover(skin, title, texImg) {
  const c = makeCanvas(C, D, 1.5)
  const ctx = c.getContext('2d')
  ctx.scale(1.5, 1.5)
  const outline = roundedPath(1, 1, C - 2, D - 2, 12)
  ctx.save()
  ctx.clip(outline)
  const bg = ctx.createLinearGradient(0, 0, C, D)
  bg.addColorStop(0, skin.coverBg2)
  bg.addColorStop(0.55, skin.coverBg)
  bg.addColorStop(1, '#0d1413')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, C, D)
  if (texImg) {
    ctx.save()
    ctx.globalAlpha = 0.48
    const iw = texImg.naturalWidth || texImg.width || 1
    const ih = texImg.naturalHeight || texImg.height || 1
    const s = max(C / iw, D / ih)
    ctx.drawImage(texImg, (C - iw * s) / 2, (D - ih * s) / 2, iw * s, ih * s)
    ctx.restore()
  }
  // 书脊阴影与缝线
  const sp = ctx.createLinearGradient(0, 0, 38, 0)
  sp.addColorStop(0, 'rgba(0,0,0,0.62)')
  sp.addColorStop(0.45, 'rgba(255,235,195,0.14)')
  sp.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = sp
  ctx.fillRect(0, 0, 38, D)

  // 烫金框
  ctx.strokeStyle = skin.coverFoil
  ctx.lineWidth = 1.4
  ctx.stroke(roundedPath(40, 20, 272, 454, 5))
  ctx.lineWidth = 0.7
  ctx.stroke(roundedPath(45, 25, 262, 444, 3))
  drawEmblem(ctx, skin.emblem, 176, 152, 86, skin.coverFoil, '#fff1cf')

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = skin.coverFoil
  ctx.font = '700 26px "Songti SC","Noto Serif CJK SC",serif'
  ctx.fillText(skin.header || title || '私人手记', 176, 286, 232)
  ctx.beginPath()
  ctx.moveTo(106, 320)
  ctx.lineTo(162, 320)
  ctx.moveTo(190, 320)
  ctx.lineTo(246, 320)
  ctx.stroke()
  drawFourStar(ctx, 176, 320, 6, skin.coverFoil)
  ctx.font = '600 12px Georgia,serif'
  ctx.fillText(skin.sub, 176, 358, 220)
  ctx.restore()
  ctx.strokeStyle = hexToRgba(skin.coverFoil, 0.5)
  ctx.lineWidth = 1.5
  ctx.stroke(outline)
  return c
}

function buildBoard(skin, left) {
  const c = makeCanvas(C, D, 1)
  const ctx = c.getContext('2d')
  if (left) { ctx.translate(C, 0); ctx.scale(-1, 1) }
  ctx.fillStyle = skin.coverBg
  ctx.fill(roundedPath(-4, 0, C + 4, D, 10))
  ctx.fillStyle = skin.paperEdge
  ctx.fill(roundedPath(-8, 6, C - 2, D - 12, 5))
  ctx.fillStyle = skin.paper2
  ctx.fillRect(0, 6, 12, D - 12)
  return c
}

function buildPage(skin, page, idx) {
  const c = makeCanvas(W, H, 1.5)
  const ctx = c.getContext('2d')
  ctx.scale(1.5, 1.5)
  const left = idx % 2 === 0
  paintStock(ctx, W, H, skin, null, { seed: 300 + idx, tintAlpha: 0.14 })

  // 横线
  ctx.strokeStyle = hexToRgba(skin.accentSoft, 0.25)
  ctx.lineWidth = 0.8
  for (let j = 0; j < 10; j++) {
    ctx.beginPath()
    ctx.moveTo(24, 114 + j * 36)
    ctx.lineTo(W - 24, 114 + j * 36)
    ctx.stroke()
  }

  // 页眉与页码
  ctx.strokeStyle = hexToRgba(skin.rule, 0.55)
  ctx.lineWidth = 0.9
  ctx.beginPath()
  ctx.moveTo(24, 34)
  ctx.lineTo(W - 24, 34)
  ctx.stroke()
  drawFourStar(ctx, W / 2, 34, 4, skin.foil)
  ctx.fillStyle = skin.muted
  ctx.font = '600 11px Georgia,serif'
  ctx.textAlign = 'center'
  ctx.fillText(String(idx + 1).padStart(2, '0'), left ? 36 : W - 36, 456)

  // 中缝折痕阴影
  const spine = ctx.createLinearGradient(left ? W : 0, 0, left ? W - 36 : 36, 0)
  spine.addColorStop(0, 'rgba(38,20,6,0.34)')
  spine.addColorStop(1, 'rgba(38,20,6,0)')
  ctx.fillStyle = spine
  ctx.fillRect(left ? W - 36 : 0, 0, 36, H)

  // 标题与正文
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  if (page.head) {
    ctx.fillStyle = skin.inkDeep
    ctx.font = '700 22px "Kaiti SC","STKaiti","Songti SC",serif'
    ctx.fillText(page.head, 28, 76, 264)
  }
  ctx.fillStyle = skin.ink
  ctx.font = '400 20px "Kaiti SC","STKaiti","KaiTi","Songti SC",serif'
  page.lines.forEach((ln, i) => {
    ctx.fillText(ln, 28, 108 + i * 36, 264)
  })
  return c
}

function buildSlip(skin, text) {
  const c = makeCanvas(320, 196, 1.25)
  const ctx = c.getContext('2d')
  ctx.scale(1.25, 1.25)
  paintStock(ctx, 320, 196, skin, null, { seed: 703, tintAlpha: 0.08 })
  ctx.strokeStyle = hexToRgba(skin.rule, 0.5)
  ctx.lineWidth = 1
  ctx.strokeRect(4, 4, 312, 188)
  ctx.fillStyle = skin.seal
  ctx.fillRect(268, 0, 26, 38)
  ctx.fillStyle = skin.paper
  ctx.beginPath()
  ctx.moveTo(268, 38)
  ctx.lineTo(281, 29)
  ctx.lineTo(294, 38)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = skin.inkDeep
  ctx.font = '400 20px "Kaiti SC","STKaiti","Songti SC",serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  const lines = wrapText(ctx, text, 240)
  lines.slice(0, 4).forEach((ln, i) => {
    ctx.fillText(ln, 24, 36 + i * 34, 240)
  })
  return c
}

function curlPage(ctx, front, back, w, h, dir, p, pool) {
  const run = 2 * w * p
  const auto = 0.42 * (1 - p) ** 1.35
  const lean = clamp(auto * 0.43, 0.012, min(1.2, 0.72 * sqrt((1 - p) / max(0.0001, p))))
  const ang = Math.atan(lean)
  const c = cos(ang)
  const qf = w * c - run / (2 * c)
  const radius = max(0, min(46 * sin(PI * p) ** 0.66, qf * 0.6, run * 0.3 / c))
  const { bw, bh, A: ctxA, T: ctxT } = pool
  const ox = round(bw * 0.55), oy = bh - 8
  const f = round(ox + qf)
  const a = round(ox + (qf - PI * radius / 2))
  const b = 2 * f - a
  const rr = (f - a) * 2 / PI
  const edge = round(rr)

  ctxT.clearRect(0, 0, bw, bh)
  const drawHalf = (pic, reverse) => {
    const flip = (dir === -1) !== reverse
    ctxA.clearRect(0, 0, bw, bh)
    ctxA.save()
    ctxA.translate(ox, oy)
    ctxA.rotate(-ang)
    if (flip) ctxA.scale(-1, 1)
    ctxA.drawImage(pic, flip ? -w : 0, -h, w, h)
    ctxA.restore()
    if (reverse) {
      ctxT.save()
      ctxT.translate(2 * f, 0)
      ctxT.scale(-1, 1)
    }
    if (!reverse) ctxT.drawImage(ctxA.canvas, 0, 0, a, bh, 0, 0, a, bh)
    else ctxT.drawImage(ctxA.canvas, b, 0, bw - b, bh, b, 0, bw - b, bh)
    if (edge > 0) {
      let old = 0
      for (let i = 0; i < edge; i++) {
        const end = rr * Math.asin(min(1, (i + 1) / edge))
        const len = end - old
        ctxT.drawImage(ctxA.canvas, reverse ? b - end : a + old, 0, len, bh, reverse ? b - i - 1 : a + i, 0, 1, bh)
        old = end
      }
    }
    if (reverse) ctxT.restore()
  }
  drawHalf(front, false)
  drawHalf(back, true)

  ctx.save()
  ctx.scale(dir, 1)
  ctx.translate(0, h)
  ctx.rotate(ang)
  ctx.translate(-ox, -oy)
  ctx.shadowColor = 'rgba(28,16,6,0.34)'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 5
  ctx.drawImage(ctxT.canvas, 0, 0, bw, bh)
  ctx.restore()
}

export function mountDiary(container, { block, skin, progress }) {
  const [title = '', body = '', slipText = ''] = block.fields || []
  const pages = paginateDiary(title, body)
  const totalSpreads = ceil(pages.length / 2)
  const hasSlip = Boolean(slipText && slipText.trim())

  let coverImg = buildCover(skin, title, null)
  const boardL = buildBoard(skin, true)
  const boardR = buildBoard(skin, false)
  const pagePlates = pages.map((pg, i) => buildPage(skin, pg, i))
  const slipPlate = hasSlip ? buildSlip(skin, slipText) : null
  const insideCover = makeCanvas(C, D, 1)
  {
    const c = insideCover.getContext('2d')
    c.drawImage(boardL, 0, 0, C, D)
    c.drawImage(pagePlates[0], C - W, 9, W, H)
  }

  const saved = progress.get()
  let index = saved === 'open' ? 1 : 0
  let noteOut = false
  let fold = null
  let raf = 0
  let disposed = false
  const bw = 900, bh = 620
  const pool = { bw, bh, A: makeCanvas(bw, bh, 1).getContext('2d'), T: makeCanvas(bw, bh, 1).getContext('2d') }

  const canvas = createEl('canvas', { className: 'pt-prop-canvas', width: VW, height: VH, 'aria-hidden': 'true' })
  const ctx = canvas.getContext('2d')
  const stage = createEl('div', { className: 'pt-prop-stage pt-diary-stage' }, canvas)
  const prevBtn = createEl('button', { type: 'button', className: 'pt-map-btn', onClick: () => command('prev') })
  const statusEl = createEl('span', { className: 'pt-diary-status' })
  const noteBtn = createEl('button', { type: 'button', className: 'pt-map-btn', onClick: () => toggleNote() })
  const nextBtn = createEl('button', { type: 'button', className: 'pt-map-btn', onClick: () => command('next') })
  const bar = createEl('div', { className: 'pt-prop-bar' }, prevBtn, statusEl, hasSlip ? noteBtn : null, nextBtn)
  const sr = createEl('span', { className: 'pt-prop-sr', text: `${title} ${body}${hasSlip ? ' ' + slipText : ''}` })

  const root = createEl('div', {
    className: 'pt-unit pt-diary pt-block',
    'data-paper-template': 'diary',
    'data-paper-skin': skin.key
  }, stage, bar, sr)

  container.textContent = ''
  container.append(root)

  function paint() {
    if (disposed) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, VW, VH)
    const i = index, f = fold
    const leaf = Boolean(f)
    const binding = leaf && (i === 0 || f.to === 0)
    const open = binding ? (i === 0 ? f.p : 1 - f.p) : (i === 0 ? 0 : 1)
    const z = lerp(1.06, 1, open)
    const dx = lerp(C * 1.06 / 2, -C, open) / z - C * (1 - 2 * open)
    const dir = leaf ? Math.sign(f.to - i) : 1

    ctx.save()
    ctx.translate(X, VH / 2)
    ctx.scale(z, z)
    ctx.translate(dx, -H / 2)

    const drawBase = isLeft => {
      ctx.save()
      ctx.shadowColor = skin.frameShadow
      ctx.shadowBlur = 16
      ctx.shadowOffsetY = 8
      ctx.drawImage(isLeft ? boardL : boardR, isLeft ? -C : 0, -9, C, D)
      ctx.restore()
    }
    if (!binding && i > 0) drawBase(true)
    drawBase(false)

    if (binding || i === 0) {
      ctx.drawImage(pagePlates[1], 0, 0, W, H)
      if (binding) {
        ctx.save()
        ctx.translate(0, -9)
        curlPage(ctx, dir > 0 ? coverImg : insideCover, dir > 0 ? insideCover : coverImg, C, D, dir, f.p, pool)
        ctx.restore()
      } else {
        ctx.drawImage(coverImg, 0, -9, C, D)
      }
    } else if (leaf) {
      const low = min(i, f.to), high = low + 1
      ctx.drawImage(pagePlates[2 * low - 2], -W, 0, W, H)
      ctx.drawImage(pagePlates[2 * high - 1], 0, 0, W, H)
      const right = pagePlates[2 * low - 1]
      const left = pagePlates[2 * high - 2]
      curlPage(ctx, dir > 0 ? right : left, dir > 0 ? left : right, W, H, dir, f.p, pool)
    } else {
      ctx.drawImage(pagePlates[2 * i - 2], -W, 0, W, H)
      ctx.drawImage(pagePlates[2 * i - 1], 0, 0, W, H)
      if (slipPlate && noteOut) {
        ctx.save()
        ctx.translate(0, 120)
        ctx.rotate(-0.04)
        ctx.shadowColor = skin.frameShadow
        ctx.shadowBlur = 18
        ctx.shadowOffsetY = 8
        ctx.drawImage(slipPlate, -160, -98, 320, 196)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  function syncUi() {
    prevBtn.textContent = index <= 1 ? (index === 0 ? '翻开手记' : '‹ 合书') : '‹ 前页'
    prevBtn.hidden = index === 0
    nextBtn.textContent = index === 0 ? '翻开手记 ›' : index >= totalSpreads ? '合书' : '次页 ›'
    statusEl.textContent = index === 0 ? (title || skin.header) : `${String(index).padStart(2, '0')} / ${String(totalSpreads).padStart(2, '0')}`
    if (hasSlip) {
      noteBtn.hidden = index === 0
      noteBtn.textContent = noteOut ? '收起便笺' : '抽出便笺'
    }
  }

  function toggleNote() {
    if (!hasSlip || index === 0) return
    noteOut = !noteOut
    syncUi()
    paint()
  }

  function command(act) {
    if (fold) return
    if (noteOut) { noteOut = false }
    let to = index
    if (act === 'next') to = index >= totalSpreads ? 0 : index + 1
    else if (act === 'prev') to = max(0, index - 1)
    if (to === index) return
    if (to > 0) progress.set('open')
    else progress.set('')

    if (isReducedMotion()) {
      index = to
      syncUi()
      paint()
      return
    }
    fold = { to, p: 0 }
    const t0 = performance.now()
    const dur = 500
    const tick = now => {
      if (disposed || !fold) return
      const u = clamp((now - t0) / dur)
      if (u >= 1) {
        index = fold.to
        fold = null
        raf = 0
        syncUi()
        paint()
        return
      }
      fold.p = smoothstep(0, 1, u)
      paint()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
  }

  stage.addEventListener('click', () => {
    if (index === 0) command('next')
  })

  if (block.image?.src) {
    loadTextureImage(block.image.src).then(img => {
      if (disposed || !img) return
      coverImg = buildCover(skin, title, img)
      paint()
    })
  }

  syncUi()
  paint()

  return {
    root,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      raf = 0
    }
  }
}
