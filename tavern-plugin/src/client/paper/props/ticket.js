// 通用物理票据模板：锯齿穿孔撕裂 + 纸纤维桥 + 翻转展示背面线索 + 复原。
// 支持 3 字段（出发地/目的地/时间）及可选第 4 字段（票根背面暗记）。
import {
  TAU, clamp, lerp, smoothstep, isReducedMotion, seededRng, makeCanvas,
  paintStock, drawEmblem, drawFourStar, drawStampSeal, loadTextureImage, createEl, hexToRgba, wrapText
} from './surface.js'

const { PI, sin, cos, abs, min, max, round, floor, sqrt, exp, hypot } = Math
const W = 1024, H = 544, A = 750, B = W - A, VW = 1136, VH = 672, D = 1.5, P = 10
const pitch = 16, holes = 33

function gap(y) {
  const d = abs(y - pitch * round(y / pitch))
  const e = min(y, H - y)
  if (e < 9) return sqrt(max(0, 81 - e * e))
  return d < 4.55 ? 2.36 * sqrt(max(0, 1 - (d / 4.55) ** 2)) : 0
}

function makeDie(len, side, rough, rand) {
  const main = side === -1
  const edge = main ? len : 0
  const out = main ? 0 : len
  const p = new Path2D()
  const cut = y => edge + rough[round(y * 2)] + side * (gap(y) || -0.32)
  p.moveTo(cut(0), 0)
  for (let i = 1; i <= H * 2; i += 2) p.lineTo(cut(i / 2), i / 2)
  for (let i = 1; i <= len; i += 2) {
    const x = edge + side * i
    let k = 1.2 * (1 - cos(TAU * i / 22)) + (rand() - 0.5) * 0.8
    const r = len - i
    if (r < 19) k += sqrt(max(0, 361 - r * r))
    p.lineTo(x, H - k)
  }
  for (let y = H - 20; y >= 20; y -= 2) {
    const h = abs(y - H / 2)
    let k = 1.1 * (1 - cos(TAU * y / 18)) + (rand() - 0.5) * 0.8
    if (h < 15) k += sqrt(max(0, 225 - h * h))
    p.lineTo(out - side * k, y)
  }
  for (let i = len; i >= 1; i -= 2) {
    const r = len - i
    let k = 1.2 * (1 - cos(TAU * i / 22)) + (rand() - 0.5) * 0.8
    if (r < 19) k += sqrt(max(0, 361 - r * r))
    p.lineTo(edge + side * i, k)
  }
  p.closePath()
  return p
}

function crack(t) {
  if (t >= 1) return H + (t - 1) * 710
  const q = t * H / pitch
  const f = q - floor(q)
  return pitch * (floor(q) + 0.66 * f + 0.34 * smoothstep(0.35, 0.62, f))
}

function buildTicketPlates(skin, texImg, fields) {
  const [from = '', to = '', time = '', clue = ''] = fields
  const rand = seededRng(41729)
  const rough = Float32Array.from({ length: H * 2 + 1 }, (_, i) => 0.5 * sin(i * 0.12) + 0.25 * cos(i * 0.53) + (rand() - 0.5) * 1.4)
  const left = makeDie(A, -1, rough, rand)
  const right = makeDie(B, 1, rough, rand)

  const tex = makeCanvas(W, H, D)
  {
    const ctx = tex.getContext('2d')
    ctx.scale(D, D)
    paintStock(ctx, W, H, skin, null, { seed: 41729, tintAlpha: 0.25 })
  }

  const drawFrame = (ctx, x, w) => {
    const r = 30
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 4
    ctx.strokeRect(x + 18, 18, w - 36, H - 36)
    ctx.strokeStyle = skin.foil
    ctx.lineWidth = 1.4
    ctx.strokeRect(x + 25, 25, w - 50, H - 50)
    for (const u of [x + r, x + w - r]) {
      for (const v of [r, H - r]) {
        ctx.fillStyle = skin.accent
        ctx.beginPath()
        ctx.arc(u, v, 16, 0, TAU)
        ctx.fill()
        drawFourStar(ctx, u, v, 8, skin.paper)
      }
    }
  }

  const drawMain = ctx => {
    drawFrame(ctx, 0, A)
    drawEmblem(ctx, skin.emblem, 96, 86, 44, skin.accent, skin.foil)
    drawEmblem(ctx, skin.emblem, A - 96, 86, 44, skin.accent, skin.foil)

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = skin.inkDeep
    ctx.font = '700 36px "Songti SC","Noto Serif CJK SC",serif'
    ctx.fillText(skin.header, A / 2, 74, 380)
    ctx.fillStyle = skin.muted
    ctx.font = '700 16px Georgia,"Times New Roman",serif'
    ctx.fillText(skin.sub, A / 2, 112, 380)

    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(76, 134)
    ctx.lineTo(A - 76, 134)
    ctx.stroke()

    // 出发 → 目的
    ctx.fillStyle = skin.inkDeep
    ctx.font = '700 48px "Songti SC","Noto Serif CJK SC",serif'
    ctx.fillText(from, 198, 186, 230)
    ctx.fillText(to, A - 198, 186, 230)
    ctx.fillStyle = skin.accent
    ctx.beginPath()
    ctx.moveTo(324, 186)
    ctx.lineTo(426, 186)
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 2.6
    ctx.stroke()
    ctx.fill(new Path2D('M414 176 L432 186 L414 196 L419 186 Z'))

    // 中部插画窗（可由用户上传纹理图替换）
    const vx = 48, vy = 232, vw = A - 96, vh = 172
    ctx.save()
    ctx.beginPath()
    ctx.rect(vx, vy, vw, vh)
    ctx.clip()
    if (texImg) {
      const iw = texImg.naturalWidth || texImg.width || 1
      const ih = texImg.naturalHeight || texImg.height || 1
      const s = max(vw / iw, vh / ih)
      ctx.drawImage(texImg, vx + (vw - iw * s) / 2, vy + (vh - ih * s) / 2, iw * s, ih * s)
    } else {
      const sky = ctx.createLinearGradient(0, vy, 0, vy + vh)
      sky.addColorStop(0, hexToRgba(skin.accentSoft, 0.28))
      sky.addColorStop(0.65, hexToRgba(skin.foilLight, 0.22))
      sky.addColorStop(1, hexToRgba(skin.accent, 0.42))
      ctx.fillStyle = sky
      ctx.fillRect(vx, vy, vw, vh)
      ctx.strokeStyle = hexToRgba(skin.accent, 0.28)
      ctx.lineWidth = 1
      for (let i = 0; i < 16; i++) {
        const y = vy + vh * 0.62 + i * 4.5
        ctx.beginPath()
        ctx.moveTo(vx, y)
        ctx.bezierCurveTo(vx + vw * 0.3, y - 5, vx + vw * 0.7, y + 5, vx + vw, y)
        ctx.stroke()
      }
      ctx.globalAlpha = 0.42
      drawEmblem(ctx, skin.emblem, vx + vw / 2, vy + vh * 0.45, 76, skin.accent, skin.foil)
    }
    ctx.restore()
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 1.6
    ctx.strokeRect(vx, vy, vw, vh)

    // 底部信息栏
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(46, 420)
    ctx.lineTo(A - 46, 420)
    ctx.stroke()
    const cols = [
      { x: 164, label: '时间', val: time || '—' },
      { x: 375, label: '起点', val: from || '—' },
      { x: 586, label: '终点', val: to || '—' }
    ]
    ctx.font = '600 18px "Songti SC",serif'
    ctx.fillStyle = skin.muted
    cols.forEach(c => ctx.fillText(c.label, c.x, 446))
    ctx.font = '700 30px "Songti SC",Georgia,serif'
    ctx.fillStyle = skin.inkDeep
    cols.forEach(c => ctx.fillText(c.val, c.x, 484, 185))
    ctx.strokeStyle = hexToRgba(skin.rule, 0.55)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(270, 434)
    ctx.lineTo(270, 500)
    ctx.moveTo(480, 434)
    ctx.lineTo(480, 500)
    ctx.stroke()

    if (skin.stamp) {
      drawStampSeal(ctx, 626, 356, 62, skin, skin.stamp, time.slice(0, 5), -0.24)
    }
  }

  const drawStub = (ctx, isBack) => {
    const cx = B / 2
    drawFrame(ctx, 0, B)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (!isBack) {
      ctx.fillStyle = skin.inkDeep
      ctx.font = '700 30px "Songti SC",serif'
      ctx.fillText('票根', cx, 82)
      ctx.fillStyle = skin.muted
      ctx.font = '700 14px Georgia,serif'
      ctx.fillText('COUNTERFOIL', cx, 114)
      ctx.strokeStyle = skin.accent
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.ellipse(cx, 268, 66, 98, 0, 0, TAU)
      ctx.stroke()
      ctx.strokeStyle = skin.foil
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.ellipse(cx, 268, 56, 86, 0, 0, TAU)
      ctx.stroke()
      drawEmblem(ctx, skin.emblem, cx, 268, 62, skin.accent, skin.foil)
      ctx.fillStyle = skin.inkDeep
      ctx.font = '700 28px Georgia,serif'
      ctx.fillText(time || '—', cx, 430, 170)
      ctx.fillStyle = skin.seal
      ctx.font = '700 16px "Courier New",monospace'
      ctx.fillText('STUB', cx, 472)
    } else {
      ctx.fillStyle = hexToRgba(skin.accent, 0.1)
      ctx.fillRect(36, 48, B - 72, H - 96)
      ctx.strokeStyle = skin.foil
      ctx.lineWidth = 1.4
      ctx.strokeRect(42, 54, B - 84, H - 108)
      drawFourStar(ctx, cx, 94, 10, skin.seal)
      const text = clue || `${from} → ${to}\n${time}`
      ctx.fillStyle = skin.inkDeep
      ctx.font = '600 26px "Kaiti SC","STKaiti","Songti SC",serif'
      const lines = wrapText(ctx, text, B - 110)
      const lh = 40
      const sy = max(140, 260 - (lines.length * lh) / 2)
      lines.slice(0, 7).forEach((ln, i) => {
        ctx.fillText(ln, cx, sy + i * lh, B - 104)
      })
      if (skin.stamp) {
        ctx.strokeStyle = skin.seal
        ctx.lineWidth = 1.8
        ctx.strokeRect(cx - 32, 438, 64, 34)
        ctx.fillStyle = skin.seal
        ctx.font = '700 18px "Songti SC",serif'
        ctx.fillText(skin.stamp.slice(0, 3), cx, 455)
      }
    }
  }

  const printPiece = kind => {
    const isMain = kind === 0
    const isBack = kind === 2
    const len = isMain ? A : B
    const mask = isMain ? left : right
    const c = makeCanvas(len + P * 2, H + P * 2, D)
    const ctx = c.getContext('2d')
    ctx.scale(D, D)
    ctx.translate(P, P)
    if (isBack) { ctx.translate(B, 0); ctx.scale(-1, 1) }
    ctx.save()
    ctx.clip(mask)
    ctx.drawImage(tex, isMain ? 0 : -A, 0, W, H)
    ctx.save()
    if (isBack) { ctx.translate(B, 0); ctx.scale(-1, 1) }
    if (isMain) drawMain(ctx)
    else drawStub(ctx, isBack)
    ctx.restore()
    const sx = isMain ? A : 0
    const sg = isMain ? -1 : 1
    for (let j = 1; j <= holes; j++) {
      ctx.strokeStyle = hexToRgba(skin.rule, 0.52)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.ellipse(sx, j * pitch, 3.0, 5.0, 0, 0, TAU)
      ctx.stroke()
    }
    ctx.strokeStyle = hexToRgba(skin.rule, 0.65)
    ctx.lineWidth = 1.6
    ctx.stroke(mask)
    ctx.restore()
    return c
  }

  const body = printPiece(0)
  const stub = printPiece(1)
  const reverse = printPiece(2)
  const base = makeCanvas(A + 100, H + 100, D)
  {
    const ctx = base.getContext('2d')
    ctx.scale(D, D)
    ctx.shadowColor = skin.frameShadow
    ctx.shadowBlur = 18
    ctx.shadowOffsetX = 3
    ctx.shadowOffsetY = 9
    ctx.drawImage(body, 50 - P, 50 - P, A + P * 2, H + P * 2)
  }
  return { base, stub, reverse }
}

const BW = B + 90, BH = H + 72
function paintCurled(ctx, src, t, dir) {
  const front = crack(t)
  const release = smoothstep(1, 1.34, t)
  const press = 1 - release
  const bendAt = s => (smoothstep(0, 174, s) * 0.86 + smoothstep(0, 408, s) * 0.14) * press
  const sample = y => bendAt(front - (dir === 1 ? y : H - y))
  ctx.clearRect(0, 0, BW, BH)
  ctx.save()
  ctx.translate(17, 36)
  let top = -P
  for (let y = -P; y < H + P;) {
    const distance = front - (dir === 1 ? y : H - y)
    const h = distance < -8 || distance > 425 ? min(8, H + P - y) : min(2.5, H + P - y)
    const lift = sample(y + h * 0.5)
    const wave = sin(lift * PI)
    const dx = lift * 40 + wave * 1.8
    const shrink = lift * 11 + wave * 3
    if (y === -P) top = y - dir * (8 * sample(y) + 2 * sample(y) ** 2)
    const bottom = y + h - dir * (8 * sample(y + h) + 2 * sample(y + h) ** 2)
    ctx.drawImage(src, 0, (y + P) * D, src.width, h * D, dx - P, top - 0.2, B + 2 * P - shrink, bottom - top + 0.4)
    top = bottom
    y += h
  }
  ctx.restore()
}

function paintBridges(ctx, t, dir, skin) {
  const front = crack(t)
  ctx.save()
  ctx.lineCap = 'round'
  for (let j = 0; j < 34; j++) {
    const y = 8 + pitch * j
    const s = front - (dir === 1 ? y : H - y)
    if (s < 0 || s > 59) continue
    for (let k = 0; k < 4; k++) {
      const yy = y + sin(j * 71 + k * 7) * 2.4
      if (s > 25 + ((j * 31 + k * 19) % 30)) continue
      const n = 0.86 * smoothstep(0, 174, s) + 0.14 * smoothstep(0, 408, s)
      const l = n * 40 + 1.8 * sin(n * PI)
      ctx.beginPath()
      ctx.moveTo(A - 1, yy)
      ctx.quadraticCurveTo(A + l * 0.5, yy + cos(j + k) * 1.2, A + l + 1.4, yy - dir * 8 * n)
      ctx.lineWidth = 0.7
      ctx.strokeStyle = k % 2 ? skin.paper : skin.paperEdge
      ctx.stroke()
    }
  }
  ctx.restore()
}

export function mountTicket(container, { block, skin, progress }) {
  const [from = '', to = '', time = '', clue = ''] = block.fields || []
  let plates = buildTicketPlates(skin, null, [from, to, time, clue])
  let t = progress.get() === 'checked' ? 2 : 0
  let goal = t
  let dir = 1
  let raf = 0
  let anim = null
  let ptr = null
  let buf = null
  let bg = null
  let disposed = false

  const canvas = createEl('canvas', { className: 'pt-prop-canvas', width: VW, height: VH, 'aria-hidden': 'true' })
  const ctx = canvas.getContext('2d')
  const tab = createEl('button', {
    type: 'button',
    className: 'pt-ticket-tab',
    'aria-label': t ? '复原船票' : '撕下右侧票根'
  })
  const stage = createEl('div', { className: 'pt-prop-stage pt-ticket-stage' }, canvas, tab)
  const caption = createEl('span', { className: 'pt-caption' })
  const action = createEl('button', {
    type: 'button',
    className: 'pt-ticket-action',
    'aria-expanded': t ? 'true' : 'false',
    onClick: () => go(goal === 2 ? 0 : 2)
  }, caption)

  const sr = createEl('span', { className: 'pt-prop-sr', text: `${skin.header} ${from} → ${to} ${time}${clue ? ' ' + clue : ''}` })
  const root = createEl('div', {
    className: 'pt-unit pt-ticket pt-block' + (t ? ' is-torn' : ''),
    'data-paper-template': 'ticket',
    'data-paper-skin': skin.key
  }, stage, action, sr)

  container.textContent = ''
  container.append(root)

  function draw() {
    if (disposed) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, VW, VH)
    const { base, stub, reverse } = plates
    const u = clamp(t - 1)
    const detach = smoothstep(1, 1.34, t)
    const motion = smoothstep(0.02, 0.94, u)
    const turn = smoothstep(0.23, 0.86, u) * PI
    const arc = sin(turn)
    const spring = u > 0.72 ? sin((u - 0.72) * TAU / 0.28) * exp(-8 * (u - 0.72)) * (1 - smoothstep(0.91, 1, u)) : 0
    const shift = 34 * smoothstep(0, 1.54, t)
    const sx = VW * 0.5 - shift, sy = VH * 0.5

    ctx.save()
    ctx.translate(sx, sy)
    ctx.rotate(-0.014)
    ctx.translate(-W / 2, -H / 2)
    ctx.drawImage(base, -50, -50, A + 100, H + 100)

    const bending = t > 0 && t < 1.34
    if (bending) {
      if (!buf) {
        buf = makeCanvas(BW, BH, 1)
        bg = buf.getContext('2d')
      }
      paintCurled(bg, stub, t, dir)
    }

    const lift = sin(PI * motion)
    const tx = 40 * detach + 19 * smoothstep(0.21, 0.86, u) + spring * 7
    const ty = -dir * (10 * detach * (1 - motion) + 16 * lift + spring * 6) + 5 * motion
    const theta = 0.068 * motion + dir * (0.029 * sin(PI * detach) + 0.058 * lift)
    const ky = 1 + 0.04 * lift
    const kx = max(0.008, abs(cos(turn))) * (1 + 0.03 * lift)

    ctx.translate(A + B / 2 + tx, H / 2 + ty)
    ctx.rotate(theta)
    ctx.transform(kx, 0, -0.025 * arc * dir, ky, 0, 0)
    const src = bending ? buf : (turn > PI * 0.5 ? reverse : stub)
    const x = -B / 2 - (bending ? 17 : P)
    const y = -H / 2 - (bending ? 36 : P)
    const w = bending ? BW : B + P * 2
    const h = bending ? BH : H + P * 2
    ctx.save()
    ctx.shadowColor = skin.frameShadow
    ctx.shadowBlur = 12 + 10 * lift
    ctx.shadowOffsetX = 2 - 5 * lift
    ctx.shadowOffsetY = 6 + 8 * lift
    ctx.drawImage(src, x, y, w, h)
    ctx.restore()
    ctx.restore()

    if (t > 0 && t < 1.09) {
      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(-0.014)
      ctx.translate(-W / 2, -H / 2)
      paintBridges(ctx, t, dir, skin)
      ctx.restore()
    }
  }

  function settle(dest) {
    cancelAnimationFrame(raf)
    raf = 0
    anim = null
    t = goal = dest
    if (dest === 2) progress.set('checked')
    else if (dest === 0 && progress.get() === 'checked') progress.set('')
    draw()
    if (buf) { buf.width = 1; buf = null; bg = null }
    const torn = dest === 2
    root.classList.toggle('is-torn', torn)
    caption.textContent = torn ? '已检票　·　复原票据' : '检票　·　点按或拖动右侧票根'
    tab.setAttribute('aria-label', torn ? '复原票据' : '撕下右侧票根')
    tab.setAttribute('aria-expanded', torn ? 'true' : 'false')
    action.setAttribute('aria-expanded', torn ? 'true' : 'false')
  }

  function tick(now) {
    if (disposed || !anim) return
    const u = clamp((now - anim.at) / anim.duration)
    if (u >= 1) { settle(goal); return }
    const phase = anim.from === 0 || anim.from === 2 ? lerp(u, u * u * (3 - 2 * u), 0.36) : u * (1.08 - 0.08 * u)
    t = lerp(anim.from, goal, phase)
    draw()
    raf = requestAnimationFrame(tick)
  }

  function go(dest) {
    cancelAnimationFrame(raf)
    goal = dest
    if (isReducedMotion() || abs(t - dest) < 0.001) { settle(dest); return }
    anim = { from: t, at: performance.now(), duration: max(140, abs(dest - t) * (dest ? 780 : 480)) }
    raf = requestAnimationFrame(tick)
  }

  tab.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || ptr || anim) return
    if (t === 2) { go(0); return }
    const rect = tab.getBoundingClientRect()
    dir = e.clientY > rect.top + rect.height * 0.5 ? -1 : 1
    ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, dist: 0, travel: max(56, rect.height * 0.52) }
    tab.setPointerCapture(e.pointerId)
  })
  tab.addEventListener('pointermove', e => {
    if (!ptr || ptr.id !== e.pointerId) return
    ptr.dist = max(ptr.dist, hypot(e.clientX - ptr.x, e.clientY - ptr.y))
    if (ptr.dist <= 5 || isReducedMotion()) return
    t = min(1, (ptr.dist - 5) / ptr.travel)
    draw()
  })
  const endPtr = (e, cancel) => {
    if (!ptr || ptr.id !== e.pointerId) return
    const p = ptr
    ptr = null
    if (tab.hasPointerCapture?.(p.id)) tab.releasePointerCapture(p.id)
    if (cancel) { go(0); return }
    go(p.dist < 8 || p.dist >= min(18, p.travel * 0.2) ? 2 : 0)
  }
  tab.addEventListener('pointerup', e => endPtr(e, false))
  tab.addEventListener('pointercancel', e => endPtr(e, true))
  tab.addEventListener('lostpointercapture', e => endPtr(e, true))

  if (block.image?.src) {
    loadTextureImage(block.image.src).then(img => {
      if (disposed || !img) return
      plates = buildTicketPlates(skin, img, [from, to, time, clue])
      draw()
    })
  }

  settle(t)

  return {
    root,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      raf = 0
      if (buf) { buf.width = 1; buf = null; bg = null }
    }
  }
}
