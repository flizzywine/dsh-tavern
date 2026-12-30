// 通用物理密电模板：电报表单 + 右上角斜向螺旋卷揭保密条 + 完整露出密文 + 复原。
// 保留原参考组件的 profile() / scroll() / peel() 物理算法，接入统一 PaperSkin 与动态内容。
import {
  TAU, clamp, lerp, smoothstep, isReducedMotion, makeCanvas, deckledPath,
  paintStock, drawEmblem, drawFourStar, drawStampSeal, loadTextureImage, createEl, hexToRgba
} from './surface.js'

const { PI, sin, cos, abs, min, max, round, hypot, exp, pow } = Math
const W = 800, H = 660, D = 1.5, L = 678, B = 38, Y = 444, slant = -0.038, F = 0.815

function buildFormPlates(skin, texImg, fields) {
  const [code = '', , sender = ''] = fields
  const edge = deckledPath(26, 20, 748, 610, 7191897, 1.0)
  const sheet = makeCanvas(W, H, D)
  {
    const ctx = sheet.getContext('2d')
    ctx.scale(D, D)
    ctx.save()
    ctx.shadowColor = skin.frameShadow
    ctx.shadowBlur = 18
    ctx.shadowOffsetX = 3
    ctx.shadowOffsetY = 9
    ctx.fillStyle = skin.paperEdge
    ctx.fill(edge)
    ctx.restore()

    ctx.save()
    ctx.clip(edge)
    paintStock(ctx, W, H, skin, texImg, { seed: 7191, tintAlpha: 0.48 })

    // 表单线框与四角装饰
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 2.1
    ctx.strokeRect(46, 40, 708, 568)
    ctx.strokeStyle = skin.accentSoft
    ctx.lineWidth = 0.9
    ctx.strokeRect(52, 46, 696, 556)
    for (const [cx, cy] of [[46, 40], [754, 40], [46, 608], [754, 608]]) {
      drawFourStar(ctx, cx, cy, 8, skin.foil)
    }

    // 徽章、编号与日期框
    drawEmblem(ctx, skin.emblem, 400, 118, 68, skin.accent, skin.foil)
    ctx.strokeStyle = skin.accentSoft
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(86, 118)
    ctx.lineTo(318, 118)
    ctx.moveTo(482, 118)
    ctx.lineTo(714, 118)
    ctx.stroke()

    // 编号
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.font = 'italic 700 22px Georgia,serif'
    ctx.fillStyle = skin.muted
    ctx.fillText('Nº', 84, 148)
    ctx.font = '700 28px "Courier New",monospace'
    ctx.fillStyle = skin.seal
    ctx.fillText(code || '0000', 118, 148, 160)

    // 抬头与副标
    ctx.textAlign = 'center'
    ctx.font = '700 46px "Songti SC","Noto Serif CJK SC",serif'
    ctx.fillStyle = skin.inkDeep
    ctx.fillText(skin.header, 400, 232, 620)
    ctx.font = '700 18px Georgia,serif'
    ctx.fillStyle = skin.muted
    ctx.fillText(skin.sub, 400, 272, 540)

    // 元信息栏
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.moveTo(46, 304)
    ctx.lineTo(754, 304)
    ctx.moveTo(46, 376)
    ctx.lineTo(754, 376)
    ctx.stroke()
    ctx.font = '600 18px "Songti SC",serif'
    ctx.fillStyle = skin.muted
    ctx.textAlign = 'left'
    ctx.fillText('电报摘要 / 发件与时间', 72, 340)
    ctx.font = '700 22px "Courier New","Songti SC",monospace'
    ctx.fillStyle = skin.inkDeep
    ctx.textAlign = 'right'
    ctx.fillText(sender || '—', 726, 340, 440)

    // 正文底纹横线
    ctx.strokeStyle = hexToRgba(skin.accentSoft, 0.42)
    ctx.lineWidth = 0.9
    for (const y of [414, 468, 514]) {
      ctx.beginPath()
      ctx.moveTo(58, y)
      ctx.lineTo(742, y)
      ctx.stroke()
    }

    // 莫尔斯装饰线
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 2.6
    let mx = 104
    for (const ch of '-- .. ... -') {
      if (ch === ' ') { mx += 12; continue }
      const len = ch === '-' ? 14 : 4
      ctx.beginPath()
      ctx.moveTo(mx, 560)
      ctx.lineTo(mx + len, 560)
      ctx.stroke()
      mx += len + 5
    }

    if (skin.stamp) {
      drawStampSeal(ctx, 646, 536, 62, skin, skin.stamp, '', -0.22)
    }

    ctx.strokeStyle = hexToRgba(skin.rule, 0.7)
    ctx.lineWidth = 1.2
    ctx.stroke(edge)
    ctx.restore()
  }

  // 保密封条正面与背面胶面
  const tapeEdge = deckledPath(1, 1, L - 2, 2 * B - 2, 719, 0.9)
  const makeTape = rev => {
    const c = makeCanvas(L, 2 * B, D)
    const ctx = c.getContext('2d')
    ctx.scale(D, D)
    ctx.save()
    ctx.clip(tapeEdge)
    ctx.fillStyle = rev ? skin.tapeBack : skin.tapeBg
    ctx.fillRect(0, 0, L, 2 * B)
    const sheen = ctx.createLinearGradient(0, 0, 0, 2 * B)
    sheen.addColorStop(0, 'rgba(255,244,216,0.16)')
    sheen.addColorStop(0.5, 'rgba(0,0,0,0.06)')
    sheen.addColorStop(1, 'rgba(0,0,0,0.28)')
    ctx.fillStyle = sheen
    ctx.fillRect(0, 0, L, 2 * B)
    if (!rev) {
      ctx.strokeStyle = hexToRgba(skin.tapeInk, 0.55)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(48, B)
      ctx.lineTo(L / 2 - 96, B)
      ctx.moveTo(L / 2 + 96, B)
      ctx.lineTo(L - 48, B)
      ctx.stroke()
      drawFourStar(ctx, L / 2 - 102, B, 5, skin.tapeInk)
      drawFourStar(ctx, L / 2 + 102, B, 5, skin.tapeInk)
      ctx.fillStyle = skin.tapeInk
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '700 24px "Songti SC","Noto Serif CJK SC",serif'
      ctx.fillText(skin.tape || '机 密', L / 2, B - 8, 170)
      ctx.font = '700 11px Georgia,serif'
      ctx.fillText('CONFIDENTIAL', L / 2, B + 17)
      // 右侧撕揭提示箭头
      ctx.strokeStyle = skin.tapeInk
      ctx.lineWidth = 1.4
      for (let i = 0; i < 3; i++) {
        const x = L - 26 - i * 7
        ctx.beginPath()
        ctx.moveTo(x, 26)
        ctx.lineTo(x - 10, B)
        ctx.lineTo(x, 50)
        ctx.stroke()
      }
    }
    ctx.strokeStyle = hexToRgba(skin.tapeInk, 0.42)
    ctx.lineWidth = 1.2
    ctx.stroke(tapeEdge)
    ctx.restore()
    return c
  }

  return { sheet, face: makeTape(false), gum: makeTape(true), atlas: makeCanvas(708, 340, 1) }
}

function profile(c, a, R, e) {
  const ca = cos(a), sa = sin(a)
  const end = (L - c) * ca + B * sa
  const rows = []
  let s = 0, t = 0, x = 0, z = 0
  const pushRow = () => {
    let low = -B / ca + s * sa / ca
    let high = B / ca + s * sa / ca
    if (sa > 1e-6) {
      low = max(low, (-c - s * ca) / sa)
      high = min(high, (L - c - s * ca) / sa)
    }
    rows.push({ s, x, z, u: x + 0.12 * z, v: -0.56 * z, low, high, t })
  }
  pushRow()
  while (s < end - 0.0001 && rows.length < 900) {
    const k = max(0.29, 1 - 0.072 * t / TAU)
    const dt = min(0.12, 1.5 / max(1, k * hypot(R * cos(t) - e * 0.5 * sin(t), R * sin(t))))
    const angle = t + dt
    const f = max(0.29, 1 - 0.072 * angle / TAU)
    const X = f * (R * sin(angle) + e * 0.5 * cos(angle)) - e * 0.5
    const Z = R * (1 - f * cos(angle))
    const ds = hypot(X - x, Z - z)
    const q = min(1, (end - s) / max(ds, 0.0001))
    x += q * (X - x)
    z += q * (Z - z)
    t += dt * q
    s += ds * q
    pushRow()
  }
  return rows
}

function peelTape(ctx, plates, p) {
  const f = min(1, p / F)
  const after = clamp((p - F) / (1 - F))
  const dist = f * (L + 5)
  const c = max(0, L + 5 - dist)
  const a = (0.85 * exp(-dist / 54) + 0.04 * sin(PI * f)) * smoothstep(0.81, 0.28, f)
  const lift = sin(PI * after)
  const drift = smoothstep(0, 1, after)
  const R = 7.15 + 23.6 * smoothstep(0, 143, dist) + 4.3 * sin(PI * f) - 9.7 * drift
  const lean = (86 + 21 * sin(PI * f)) * smoothstep(67, 236, dist) * smoothstep(637, 405, dist) + 11 * lift
  const ox = 400 - L * 0.5 * cos(slant) + 8 * drift + 15 * lift
  const oy = Y - L * 0.5 * sin(slant) + 112 * drift - 13 * lift

  const atlasCtx = plates.atlas.getContext('2d')
  atlasCtx.clearRect(0, 0, 708, 340)
  for (let j = 0; j < 2; j++) {
    atlasCtx.save()
    atlasCtx.translate(0, 85 + j * 170)
    atlasCtx.rotate(a)
    const src = j ? plates.gum : plates.face
    atlasCtx.drawImage(src, -c, -B, src.w, src.h)
    atlasCtx.restore()
  }

  ctx.save()
  ctx.translate(ox, oy)
  ctx.rotate(slant - 0.53 * drift - 0.21 * lift)
  if (c > 0) {
    const d = B * Math.tan(a)
    const clipP = new Path2D()
    clipP.moveTo(-3, -B - 4)
    clipP.lineTo(c - d - 4 * Math.tan(a), -B - 4)
    clipP.lineTo(c + d + 4 * Math.tan(a), B + 4)
    clipP.lineTo(-3, B + 4)
    clipP.closePath()
    ctx.save()
    ctx.clip(clipP)
    ctx.shadowColor = 'rgba(28,16,8,0.42)'
    ctx.shadowBlur = 5
    ctx.shadowOffsetY = 3
    ctx.drawImage(plates.face, 0, -B, plates.face.w, plates.face.h)
    ctx.restore()
  }

  // 卷曲部分
  ctx.save()
  ctx.translate(c, 0)
  ctx.rotate(-a)
  const rows = profile(c, a, R, lean)
  const bands = []
  for (let i = 1; i < rows.length; i++) bands.push({ p: rows[i - 1], q: rows[i], h: rows[i - 1].z + rows[i].z })
  bands.sort((u, v) => u.h - v.h)
  for (const { p: r0, q: r1 } of bands) {
    const du = r1.u - r0.u
    const ds = r1.s - r0.s
    if (abs(du) < 0.01 || ds < 0.002) continue
    const side = du < 0 ? 1 : 0
    const lo = max(-84, min(r0.low, r1.low) - 0.8)
    const hi = min(84, max(r0.high, r1.high) + 0.8)
    if (hi <= lo) continue
    const dx = (r1.x - r0.x) / ds
    const dz = (r1.z - r0.z) / ds
    const n = side ? -1 : 1
    const lum = n * (dx * 0.82 + dz * 0.48)
    const glint = pow(max(0, n * (dx * 0.946 + dz * 0.325)), 24)
    const shine = side ? (0.27 * (lum - 0.35) + 0.24 * glint) : (0.23 * (lum - 0.83) + 0.115 * glint)
    ctx.save()
    ctx.translate(r0.u, r0.v)
    ctx.transform(du / ds, (r1.v - r0.v) / ds, 0, 1, 0, 0)
    const pad = min(0.6, 0.45 * ds / abs(du))
    ctx.drawImage(plates.atlas, r0.s, 85 + 170 * side + lo, ds, hi - lo, -pad, lo, ds + pad * 2, hi - lo)
    if (abs(shine) > 0.01) {
      ctx.globalAlpha = clamp(abs(shine))
      ctx.fillStyle = shine > 0 ? '#fff4dc' : '#0a0806'
      ctx.fillRect(-pad * 0.3, lo, ds + pad * 0.6, hi - lo)
    }
    ctx.restore()
  }
  ctx.restore()
  ctx.restore()
}

export function mountTelegram(container, { block, skin, progress }) {
  const [code = '', secret = '', sender = ''] = block.fields || []
  let plates = buildFormPlates(skin, null, [code, secret, sender])
  let p = progress.get() === 'revealed' ? 1 : 0
  let goal = p
  let raf = 0
  let drag = null
  let disposed = false

  const formCanvas = createEl('canvas', { className: 'pt-prop-canvas', width: round(W * D), height: round(H * D), 'aria-hidden': 'true' })
  const filmCanvas = createEl('canvas', { className: 'pt-prop-canvas pt-telegram-film', width: round(W * D), height: round((H - 270) * D), 'aria-hidden': 'true' })
  const filmCtx = filmCanvas.getContext('2d')
  const words = createEl('p', { className: 'pt-telegram-words', text: secret })
  words.style.color = skin.inkDeep
  words.hidden = p === 0
  const grip = createEl('div', { className: 'pt-telegram-grip', 'aria-hidden': 'true' })
  const stage = createEl('div', { className: 'pt-prop-stage pt-telegram-stage' }, formCanvas, words, filmCanvas, grip)
  const caption = createEl('span', { className: 'pt-caption' })
  const btn = createEl('button', {
    type: 'button',
    'aria-expanded': p ? 'true' : 'false',
    onClick: () => go(goal ? 0 : 1)
  }, caption)

  const sr = createEl('span', { className: 'pt-prop-sr', text: `${skin.header} ${code} ${sender}` })
  const root = createEl('div', {
    className: 'pt-unit pt-telegram pt-block' + (p ? ' is-open' : ''),
    'data-paper-template': 'telegram',
    'data-paper-skin': skin.key
  }, stage, btn, sr)

  container.textContent = ''
  container.append(root)

  function drawForm() {
    const fctx = formCanvas.getContext('2d')
    fctx.clearRect(0, 0, formCanvas.width, formCanvas.height)
    fctx.drawImage(plates.sheet, 0, 0)
  }

  function paint() {
    if (disposed) return
    filmCtx.setTransform(D, 0, 0, D, 0, -270 * D)
    filmCtx.clearRect(0, 270, W, H - 270)
    words.hidden = p === 0
    peelTape(filmCtx, plates, p)
  }

  function settle() {
    cancelAnimationFrame(raf)
    raf = 0
    p = goal
    if (goal) progress.set('revealed')
    paint()
    root.classList.toggle('is-open', Boolean(goal))
    btn.setAttribute('aria-expanded', goal ? 'true' : 'false')
    caption.textContent = goal ? '复原密电' : '从右上角揭开密电'
  }

  function go(v) {
    cancelAnimationFrame(raf)
    goal = v
    if (isReducedMotion() || v === p) { settle(); return }
    const from = p
    const t0 = performance.now()
    const dur = max(240, (v ? 1500 : 1050) * pow(abs(v - from), 0.82))
    const step = now => {
      if (disposed) return
      const t = clamp((now - t0) / dur)
      if (t >= 1) { settle(); return }
      const q = t < 0.2 ? t * t / 0.32 : t > 0.8 ? 1 - (1 - t) * (1 - t) / 0.32 : (t - 0.1) / 0.8
      p = lerp(from, v, q)
      paint()
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }

  grip.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || p !== 0 || goal) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, width: max(1, stage.clientWidth * L / W), moved: false }
    grip.setPointerCapture(e.pointerId)
  })
  grip.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return
    const dx = drag.x - e.clientX, dy = drag.y - e.clientY
    if (!drag.moved && hypot(dx, dy) < 5) return
    drag.moved = true
    p = F * clamp((dx + min(0.19 * drag.width, max(0, dy) * 0.48)) / (drag.width * 0.96))
    paint()
  })
  const endDrag = (e, cancel) => {
    if (!drag || drag.id !== e.pointerId) return
    const d = drag
    drag = null
    if (grip.hasPointerCapture?.(d.id)) grip.releasePointerCapture(d.id)
    if (cancel) { go(0); return }
    go(!d.moved || p > F * 0.2 ? 1 : 0)
  }
  grip.addEventListener('pointerup', e => endDrag(e, false))
  grip.addEventListener('pointercancel', e => endDrag(e, true))
  grip.addEventListener('lostpointercapture', e => endDrag(e, true))

  drawForm()
  settle()

  if (block.image?.src) {
    loadTextureImage(block.image.src).then(img => {
      if (disposed || !img) return
      plates = buildFormPlates(skin, img, [code, secret, sender])
      drawForm()
      paint()
    })
  }

  return {
    root,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      raf = 0
    }
  }
}
