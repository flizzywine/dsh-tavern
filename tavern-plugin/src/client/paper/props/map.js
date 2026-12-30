// 通用古董折叠舆图模板：三段折叠展开（底折 → 右中折 → 两翼摊开）+ 缩放/拖拽 + 锚点手记。
// 支持 item.pins 预置坐标匹配，无匹配时按美学航迹自动落点；支持自定义 block.image 替换底图。
import {
  TAU, clamp, lerp, smoothstep, isReducedMotion, seededRng, makeCanvas,
  paintStock, drawEmblem, drawFourStar, drawCoverImage, loadTextureImage, createEl, hexToRgba, get2dContext
} from './surface.js'

const { PI, sin, cos, abs, min, max, round, floor, hypot, exp, atan2 } = Math
const W = 1200, H = 774, A = W / 4, B = H / 2

const AUTO_TRACK = [
  [0.24, 0.62],
  [0.52, 0.44],
  [0.77, 0.3],
  [0.36, 0.3],
  [0.68, 0.66],
  [0.48, 0.72]
]

export function parsePins(raw, presetPins = [], width = W, height = H) {
  const text = String(raw || '').trim()
  if (!text) return []
  const chunks = text.split(/[；;]+/).map(s => s.trim()).filter(Boolean)
  const items = chunks.map(chunk => {
    const m = chunk.match(/^([^:：]+)[:：](.+)$/)
    if (m) return { name: m[1].trim(), note: m[2].trim() }
    return { name: chunk, note: '' }
  })
  return items.slice(0, 6).map((it, idx) => {
    const hit = Array.isArray(presetPins)
      ? presetPins.find(p => p.name === it.name || it.name.includes(p.name) || p.name.includes(it.name))
      : null
    const auto = AUTO_TRACK[idx % AUTO_TRACK.length]
    const x = hit ? clamp(hit.x, 0.08, 0.92) : auto[0]
    const y = hit ? clamp(hit.y, 0.12, 0.88) : auto[1]
    return { name: it.name, note: it.note, x: x * width, y: y * height }
  })
}

function buildCover(skin, title, texImg) {
  const c = makeCanvas(A, B, 1.5)
  const ctx = get2dContext(c)
  ctx.scale(1.5, 1.5)
  paintStock(ctx, A, B, skin, texImg, { seed: 41729, tintAlpha: 0.56 })
  ctx.strokeStyle = skin.accent
  ctx.lineWidth = 2.2
  ctx.strokeRect(14, 14, A - 28, B - 28)
  ctx.strokeStyle = skin.foil
  ctx.lineWidth = 1
  ctx.strokeRect(20, 20, A - 40, B - 40)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  drawEmblem(ctx, skin.emblem, A / 2, 76, 48, skin.accent, skin.foil)
  ctx.fillStyle = skin.muted
  ctx.font = '700 11px Georgia,serif'
  ctx.fillText(skin.sub, A / 2, 122, A - 64)
  ctx.fillStyle = skin.inkDeep
  ctx.font = '700 26px "Songti SC","Noto Serif CJK SC",serif'
  ctx.fillText(title || skin.header, A / 2, 174, A - 64)

  ctx.strokeStyle = skin.foil
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(64, 206)
  ctx.lineTo(A - 64, 206)
  ctx.stroke()
  drawFourStar(ctx, A / 2, 206, 6, skin.foil)

  ctx.strokeStyle = skin.accent
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.ellipse(A / 2, 274, 86, 52, 0, 0, TAU)
  ctx.stroke()
  ctx.fillStyle = hexToRgba(skin.accentSoft, 0.22)
  ctx.fill()
  drawEmblem(ctx, 'compass', A / 2, 274, 58, skin.accent, skin.seal)

  ctx.fillStyle = skin.muted
  ctx.font = 'italic 12px Georgia,serif'
  ctx.fillText(skin.header, A / 2, B - 42, A - 60)
  return c
}

function buildChart(skin, title, pins, texImg) {
  const c = makeCanvas(W, H, 1.25)
  const ctx = get2dContext(c)
  ctx.scale(1.25, 1.25)
  paintStock(ctx, W, H, skin, texImg, { seed: 189704, tintAlpha: texImg ? 0.24 : 0.1 })

  const rand = seededRng(189704)
  if (!texImg) {
    // 通用程序化手绘舆图：水域、等高线、岛屿与经纬网（无硬编码地名）
    const seaGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, 90, W * 0.5, H * 0.5, W * 0.58)
    seaGrad.addColorStop(0, hexToRgba(skin.accentSoft, 0.18))
    seaGrad.addColorStop(1, hexToRgba(skin.accent, 0.26))
    ctx.fillStyle = seaGrad
    ctx.fillRect(36, 36, W - 72, H - 72)

    // 经纬线与辐射航线
    ctx.strokeStyle = hexToRgba(skin.accent, 0.16)
    ctx.lineWidth = 0.8
    for (let i = 1; i < 8; i++) {
      const gx = 36 + ((W - 72) * i) / 8
      ctx.beginPath()
      ctx.moveTo(gx, 36)
      ctx.lineTo(gx, H - 36)
      ctx.stroke()
    }
    for (let j = 1; j < 6; j++) {
      const gy = 36 + ((H - 72) * j) / 6
      ctx.beginPath()
      ctx.moveTo(36, gy)
      ctx.lineTo(W - 36, gy)
      ctx.stroke()
    }
    const rx = W * 0.2, ry = H * 0.72
    for (let k = 0; k < 24; k++) {
      const a = k * PI / 12
      ctx.strokeStyle = k % 3 ? hexToRgba(skin.accent, 0.12) : hexToRgba(skin.seal, 0.18)
      ctx.beginPath()
      ctx.moveTo(rx, ry)
      ctx.lineTo(rx + cos(a) * 1400, ry + sin(a) * 1400)
      ctx.stroke()
    }

    // 抽象岛屿与等高线
    const drawIsland = (cx, cy, radX, radY, rot) => {
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(rot)
      const mkPoly = scale => {
        const p = new Path2D()
        for (let i = 0; i <= 32; i++) {
          const t = (i / 32) * TAU
          const wob = 0.84 + 0.18 * sin(3 * t + cx * 0.01) + 0.12 * cos(5 * t + cy * 0.01)
          const px = cos(t) * radX * wob * scale
          const py = sin(t) * radY * wob * scale
          if (i === 0) p.moveTo(px, py)
          else p.lineTo(px, py)
        }
        p.closePath()
        return p
      }
      ctx.strokeStyle = hexToRgba(skin.accent, 0.28)
      ctx.lineWidth = 0.9
      ctx.stroke(mkPoly(1.18))
      ctx.stroke(mkPoly(1.34))
      const land = mkPoly(1)
      ctx.fillStyle = skin.paper
      ctx.fill(land)
      ctx.strokeStyle = skin.inkDeep
      ctx.lineWidth = 1.6
      ctx.stroke(land)
      ctx.strokeStyle = hexToRgba(skin.rule, 0.35)
      ctx.lineWidth = 0.9
      ctx.stroke(mkPoly(0.72))
      ctx.restore()
    }

    drawIsland(W * 0.14, H * 0.26, 150, 120, -0.3)
    drawIsland(W * 0.41, H * 0.46, 130, 92, 0.15)
    drawIsland(W * 0.84, H * 0.56, 165, 220, -0.1)
    drawIsland(W * 0.62, H * 0.84, 90, 56, 0.25)

    // 水波短线
    ctx.strokeStyle = hexToRgba(skin.accentSoft, 0.32)
    ctx.lineWidth = 0.8
    for (let i = 0; i < 160; i++) {
      const wx = 50 + rand() * (W - 100)
      const wy = 50 + rand() * (H - 100)
      ctx.beginPath()
      ctx.moveTo(wx, wy)
      ctx.lineTo(wx + 8 + rand() * 20, wy + (rand() - 0.5) * 1.5)
      ctx.stroke()
    }
    drawEmblem(ctx, 'compass', rx, ry, 118, skin.accent, skin.seal)
  }

  // 外框与折痕阴影
  ctx.strokeStyle = skin.inkDeep
  ctx.lineWidth = 2.4
  ctx.strokeRect(28, 28, W - 56, H - 56)
  ctx.strokeStyle = skin.foil
  ctx.lineWidth = 1.1
  ctx.strokeRect(34, 34, W - 68, H - 68)
  for (let i = 1; i < 4; i++) {
    const x = A * i
    const g = ctx.createLinearGradient(x - 16, 0, x + 16, 0)
    g.addColorStop(0, 'rgba(60,36,12,0)')
    g.addColorStop(0.49, 'rgba(60,36,12,0.18)')
    g.addColorStop(0.51, 'rgba(255,248,220,0.32)')
    g.addColorStop(1, 'rgba(60,36,12,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - 16, 0, 32, H)
  }
  const hg = ctx.createLinearGradient(0, B - 14, 0, B + 14)
  hg.addColorStop(0, 'rgba(60,36,12,0)')
  hg.addColorStop(0.49, 'rgba(60,36,12,0.16)')
  hg.addColorStop(0.51, 'rgba(255,248,220,0.28)')
  hg.addColorStop(1, 'rgba(60,36,12,0)')
  ctx.fillStyle = hg
  ctx.fillRect(0, B - 14, W, 28)

  // 标题铭牌
  ctx.save()
  ctx.fillStyle = hexToRgba(skin.paper, 0.92)
  ctx.fillRect(54, 54, 240, 68)
  ctx.strokeStyle = skin.inkDeep
  ctx.lineWidth = 1.4
  ctx.strokeRect(54, 54, 240, 68)
  ctx.fillStyle = skin.inkDeep
  ctx.font = '700 22px "Songti SC",serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(title || skin.header, 174, 82, 220)
  ctx.fillStyle = skin.muted
  ctx.font = '700 10px Georgia,serif'
  ctx.fillText(skin.sub, 174, 108, 210)
  ctx.restore()

  // 航线与红圈锚点
  if (pins.length > 1) {
    ctx.save()
    ctx.strokeStyle = skin.seal
    ctx.lineWidth = 3.2
    ctx.setLineDash([9, 7])
    ctx.beginPath()
    pins.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(pt.x, pt.y)
      else ctx.lineTo(pt.x, pt.y)
    })
    ctx.stroke()
    ctx.restore()
  }
  pins.forEach(pt => {
    ctx.save()
    ctx.strokeStyle = skin.seal
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, 18, 0, TAU)
    ctx.stroke()
    ctx.fillStyle = skin.paper
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, 7, 0, TAU)
    ctx.fill()
    ctx.fillStyle = skin.seal
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, 4.5, 0, TAU)
    ctx.fill()
    ctx.font = '700 18px "Songti SC",serif'
    ctx.textAlign = 'center'
    ctx.lineWidth = 4
    ctx.strokeStyle = hexToRgba(skin.paper, 0.9)
    ctx.strokeText(pt.name, pt.x, pt.y + 34)
    ctx.fillStyle = skin.inkDeep
    ctx.fillText(pt.name, pt.x, pt.y + 34)
    ctx.restore()
  })
  return c
}

function bend(L, t, under) {
  const a = PI * (1 - t)
  const bow = sin(PI * t)
  let q = 0, z = 0
  const out = [[0, 0, 0]]
  const sections = 36
  for (let i = 1; i <= sections; i++) {
    const u = (i - 0.5) / sections
    const theta = a + bow * (0.24 * cos(PI * u) - 0.49 * exp(-u * 35))
    const ds = L / sections
    q += ds * cos(theta)
    z += ds * sin(theta)
    out.push([i * ds, q, under ? -z : z])
  }
  return out
}

export function mountMap(container, { block, skin, progress }) {
  const [title = '', rawPins = ''] = block.fields || []
  const pins = parsePins(rawPins, block.item?.pins)
  let cover = buildCover(skin, title, null)
  let chart = buildChart(skin, title, pins, null)

  let p = progress.get() === 'open' ? 3 : 0
  let zoom = 1, ox = 0, oy = 0, activeIdx = -1
  let anim = 0, raf = 0, drag = null, disposed = false
  let w = 360, h = 280, mapRect = { x: 0, y: 0, k: 1 }

  const canvas = createEl('canvas', { className: 'pt-prop-canvas pt-map-canvas', 'aria-hidden': 'true' })
  const ctx = get2dContext(canvas)
  const spotsLayer = createEl('div', { className: 'pt-map-spots' })
  const noteCard = createEl('aside', { className: 'pt-map-note' })
  noteCard.hidden = true
  const noteTitle = createEl('strong')
  const noteText = createEl('p')
  const noteClose = createEl('button', { type: 'button', 'aria-label': '合上手记', text: '×', onClick: () => dismissNote() })
  noteCard.append(noteTitle, noteText, noteClose)

  const stage = createEl('div', { className: 'pt-prop-stage pt-map-stage' }, canvas, spotsLayer, noteCard)
  const moreBtn = createEl('button', { type: 'button', className: 'pt-map-btn', onClick: () => nextStep() })
  const zoomOutBtn = createEl('button', { type: 'button', className: 'pt-map-btn', 'aria-label': '缩小', text: '−', onClick: () => magnify(zoom / 1.45) })
  const zoomResetBtn = createEl('button', { type: 'button', className: 'pt-map-btn', text: '100%', onClick: () => magnify(1) })
  const zoomInBtn = createEl('button', { type: 'button', className: 'pt-map-btn', 'aria-label': '放大', text: '+', onClick: () => magnify(zoom * 1.45) })
  const foldBtn = createEl('button', { type: 'button', className: 'pt-map-btn', text: '收起', onClick: () => go(0) })
  const bar = createEl('div', { className: 'pt-prop-bar' }, moreBtn, zoomOutBtn, zoomResetBtn, zoomInBtn, foldBtn)
  const sr = createEl('span', { className: 'pt-prop-sr', text: `${title || skin.header} ${pins.map(pt => pt.name + '：' + pt.note).join('；')}` })

  const root = createEl('div', {
    className: 'pt-unit pt-map pt-block',
    'data-paper-template': 'map',
    'data-paper-skin': skin.key
  }, stage, bar, sr)

  container.textContent = ''
  container.append(root)

  const spots = pins.map((pt, i) => {
    const b = createEl('button', {
      type: 'button',
      className: 'pt-map-spot',
      'aria-label': `${pt.name}，查看手记`,
      onClick: e => { e.stopPropagation(); showNote(i) }
    })
    b.hidden = true
    spotsLayer.append(b)
    return b
  })

  function fitScale() { return min((w * 0.94) / W, (h * 0.9) / H) }

  function restrict() {
    const k = fitScale() * zoom
    const dx = max(0, (W * k - w) / 2)
    const dy = max(0, (H * k - h) / 2)
    ox = clamp(ox, -dx, dx)
    oy = clamp(oy, -dy, dy)
  }

  function part(im, sx, sy, sw, sh, dx, dy, dw, dh) {
    const scaleX = im.width / im.w
    const scaleY = im.height / im.h
    ctx.drawImage(im, sx * scaleX, sy * scaleY, sw * scaleX, sh * scaleY, dx, dy, dw, dh)
  }

  function drawRibbons(nodes, vertical, side, frontX, backX, under) {
    const transverse = vertical ? A : H
    for (let j = 1; j < nodes.length; j++) {
      const [d0, q0, z0] = nodes[j - 1], [d1, q1, z1] = nodes[j]
      const l = d1 - d0
      const a = q0 + (vertical ? -0.145 : 0.055 * side) * z0
      const b = q1 + (vertical ? -0.145 : 0.055 * side) * z1
      const shift = vertical ? 0.094 : -0.145
      const f = b >= a
      if ((under && !f) || abs(b - a) < 0.02) continue
      const start = f ? a : b, end = f ? b : a
      const uz = (f ? z0 : z1) * shift, vz = (f ? z1 : z0) * shift
      const dl = end - start
      const src = f ? frontX + (side < 0 ? -d1 : d0) : backX - d1
      ctx.save()
      if (vertical) ctx.transform(1, 0, (vz - uz) / dl, 1, uz, start)
      else ctx.transform(side, (vz - uz) / dl, 0, 1, side * start, uz)
      if (side < 0) { ctx.translate(dl, 0); ctx.scale(-1, 1) }
      if (vertical) {
        if (f) part(chart, 3 * A, B + d0, A, l, 0, 0, A, dl + 0.6)
        else part(cover, 0, B - d1, A, l, 0, 0, A, dl + 0.6)
      } else {
        part(chart, src, 0, l, H, 0, 0, dl + 0.6, H)
      }
      const slope = (z1 - z0) / l
      const sh = clamp(abs(slope) * 0.22 + (1 - abs((q1 - q0) / l)) * 0.14, 0, 0.5)
      if (sh > 0.01) {
        ctx.fillStyle = `rgba(52,30,10,${sh * 0.55})`
        ctx.fillRect(0, 0, vertical ? transverse : dl + 0.6, vertical ? dl + 0.6 : transverse)
      }
      ctx.restore()
    }
  }

  function paint() {
    if (disposed || !w || !h) return
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2)
    const cw = round(w * dpr), ch = round(h * dpr)
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const fit = fitScale()
    const sc0 = min(0.75, (w * 0.68) / A, (h * 0.82) / B)
    const sc1 = min((w * 0.9) / (2 * A), (h * 0.88) / H)

    if (p === 3) {
      restrict()
      const k = fit * zoom
      const x = w / 2 + ox - (W * k) / 2
      const y = h / 2 + oy - (H * k) / 2
      mapRect = { x, y, k }
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(k, k)
      if (zoom < 1.6) {
        ctx.shadowColor = skin.frameShadow
        ctx.shadowBlur = 20
        ctx.shadowOffsetY = 8
      }
      ctx.drawImage(chart, 0, 0, W, H)
      ctx.restore()
      positionSpots()
      return
    }

    const phase = floor(p)
    const t = p - phase
    const v = phase === 0
    const u = phase === 2
    const len = v ? B : A
    const nodes = bend(len, t, u)
    const lastNode = nodes[nodes.length - 1]
    const rise = abs(lastNode[2])
    const reach = max(0, lastNode[1] - (v ? 0.145 : 0) * rise)
    const sw = v ? A : u ? 2 * A + 2 * reach : A + reach
    const sh = v ? B + reach : H
    const scale = v ? min(lerp(sc0, sc1, smoothstep(0.12, 0.97, t)), (h * 0.88) / sh)
      : u ? min(lerp(sc1, fit, smoothstep(0, 1, t)), (w * 0.94) / sw) : sc1
    ctx.save()
    ctx.translate(w / 2, h / 2)
    ctx.rotate(-0.04 * (1 - smoothstep(0, 1.9, p)))
    ctx.scale(scale, scale)
    ctx.translate(-sw / 2, -sh / 2)
    if (p === 0) {
      ctx.shadowColor = skin.frameShadow
      ctx.shadowBlur = 20
      ctx.shadowOffsetY = 10
      part(cover, 0, 0, A, B, 0, 0, A, B)
    } else if (v) {
      part(chart, 3 * A, 0, A, B, 0, 0, A, B)
      ctx.save()
      ctx.translate(0, B)
      drawRibbons(nodes, true, 1, 0, 0, false)
      ctx.restore()
    } else if (!u) {
      part(chart, A, 0, A, H, 0, 0, A, H)
      ctx.save()
      ctx.translate(A, 0)
      drawRibbons(nodes, false, 1, 2 * A, W, false)
      ctx.restore()
    } else {
      ctx.save()
      ctx.translate(reach, -rise * 0.08)
      if (t > 0.42) {
        for (const side of [-1, 1]) {
          ctx.save()
          ctx.translate(side === 1 ? 2 * A : 0, 0)
          drawRibbons(nodes, false, side, side === 1 ? 3 * A : A, 0, true)
          ctx.restore()
        }
      }
      part(chart, A, 0, A * 2, H, 0, 0, A * 2, H)
      ctx.restore()
    }
    ctx.restore()
  }

  function positionSpots() {
    const { x, y, k } = mapRect
    spots.forEach((s, i) => {
      const u = x + k * pins[i].x
      const v = y + k * pins[i].y
      s.hidden = u < 0 || v < 0 || u > w || v > h
      s.style.left = u + 'px'
      s.style.top = v + 'px'
      if (activeIdx === i && !noteCard.hidden) {
        const nw = noteCard.offsetWidth || 200
        const nh = noteCard.offsetHeight || 96
        noteCard.style.left = clamp(u - nw / 2, 8, w - nw - 8) + 'px'
        noteCard.style.top = clamp(v > nh + 30 ? v - nh - 22 : v + 22, 8, h - nh - 8) + 'px'
      }
    })
    zoomResetBtn.textContent = round(zoom * 100) + '%'
    zoomOutBtn.disabled = zoom <= 1
    zoomInBtn.disabled = zoom >= 4
  }

  function syncUi() {
    const ready = p === 3
    moreBtn.hidden = ready
    zoomOutBtn.hidden = !ready
    zoomResetBtn.hidden = !ready
    zoomInBtn.hidden = !ready
    foldBtn.hidden = p === 0
    moreBtn.textContent = ['展开舆图', '展开中折', '摊开两翼', '展开舆图'][round(p)]
    if (!ready) spots.forEach(s => { s.hidden = true })
    else positionSpots()
  }

  function dismissNote() {
    activeIdx = -1
    noteCard.hidden = true
  }

  function showNote(i) {
    if (p !== 3) return
    if (activeIdx === i) { dismissNote(); return }
    activeIdx = i
    noteTitle.textContent = pins[i].name
    noteText.textContent = pins[i].note || '（暂无手记）'
    noteCard.hidden = false
    positionSpots()
  }

  function magnify(z) {
    if (p !== 3) return
    dismissNote()
    zoom = clamp(z, 1, 4)
    restrict()
    paint()
  }

  function go(dest) {
    cancelAnimationFrame(anim)
    anim = 0
    dismissNote()
    zoom = 1
    ox = oy = 0
    if (dest === 3) progress.set('open')
    else if (dest === 0) progress.set('')
    const from = p
    const dist = abs(dest - from)
    if (isReducedMotion() || dist < 0.001) {
      p = dest
      paint()
      syncUi()
      return
    }
    const start = performance.now()
    const dur = dist > 1 ? dist * 420 : 320 + dist * 420
    const tick = now => {
      if (disposed) return
      const a = clamp((now - start) / dur)
      if (a >= 1) { p = dest; anim = 0; paint(); syncUi(); return }
      p = lerp(from, dest, smoothstep(0, 1, a))
      paint()
      anim = requestAnimationFrame(tick)
    }
    anim = requestAnimationFrame(tick)
  }

  function nextStep() {
    if (p < 3) go(min(3, floor(p) + 1))
  }

  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('button, aside')) return
    if (p < 3) { nextStep(); return }
    if (zoom <= 1) { dismissNote(); return }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ox, oy }
    stage.setPointerCapture(e.pointerId)
  })
  stage.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return
    ox = drag.ox + (e.clientX - drag.x)
    oy = drag.oy + (e.clientY - drag.y)
    restrict()
    paint()
  })
  const endDrag = e => {
    if (!drag || drag.id !== e.pointerId) return
    if (stage.hasPointerCapture?.(drag.id)) stage.releasePointerCapture(drag.id)
    drag = null
  }
  stage.addEventListener('pointerup', endDrag)
  stage.addEventListener('pointercancel', endDrag)

  const measure = () => {
    w = max(1, stage.clientWidth)
    h = max(240, round(min(460, w * 0.66)))
    stage.style.height = h + 'px'
    paint()
    syncUi()
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
  ro?.observe(stage)
  measure()

  if (block.image?.src) {
    loadTextureImage(block.image.src).then(img => {
      if (disposed || !img) return
      cover = buildCover(skin, title, img)
      chart = buildChart(skin, title, pins, img)
      paint()
    })
  }

  return {
    root,
    dispose() {
      disposed = true
      ro?.disconnect()
      cancelAnimationFrame(anim)
      cancelAnimationFrame(raf)
    }
  }
}
