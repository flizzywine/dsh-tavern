// 通用物理火漆信笺模板：火漆启封 → 折舌展开 → 信纸抽出 → 三折透视展开。
// 保留原参考组件的铰链积分 profile() 与切片投影 bend()，接入统一 PaperSkin 与动态正文排版。
import {
  TAU, clamp, lerp, smoothstep, isReducedMotion, makeCanvas, deckledPath,
  paintStock, drawEmblem, drawFourStar, loadTextureImage, createEl, hexToRgba, wrapText, get2dContext
} from './surface.js'

const { PI, sin, cos, abs, min, max, round, sqrt, exp, pow, atan2, hypot } = Math

function profile(len, angle, width, dir, flex) {
  let y = 0, z = 0, s = 0
  const rows = [{ s: 0, y: 0, z: 0, k: 1 }]
  while (s < len) {
    const step = min(len - s, s < width ? 1.5 : 5)
    const u = s + step * 0.5
    const theta = angle * clamp(u / width) + flex * sin(angle) * sin(PI * u / len)
    y += step * cos(theta)
    z += step * sin(theta)
    s += step
    const k = 1 + z / 2050
    rows.push({ s, y: dir * y * k - 0.055 * z, z, k })
  }
  return rows
}

function bend(buf, front, reverse, sy, dir, rows, shade) {
  const ctx = get2dContext(buf)
  ctx.setTransform(buf.d, 0, 0, buf.d, buf.width / 2, 0)
  ctx.clearRect(-400, 0, 800, 760)
  ctx.save()
  ctx.translate(0, 370)
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i], dy = b.y - a.y
    if (abs(dy) < 0.02) continue
    const im = dy * dir > 0 ? front : reverse
    const k = (a.k + b.k) * 0.5
    const w = im.w * k
    const sh = b.s - a.s
    const top = sy + (dir > 0 ? a.s : -b.s)
    const yy = dir > 0 ? a.y : b.y
    const hh = dir * dy
    ctx.save()
    ctx.translate(0, yy)
    if (hh < 0) ctx.scale(1, -1)
    ctx.drawImage(im, 0, top * im.d, im.width, sh * im.d, -w / 2, -0.3, w, abs(hh) + 0.65)
    ctx.restore()
  }
  ctx.globalCompositeOperation = 'source-atop'
  const end = rows[rows.length - 1].y
  if (shade > 0.001) {
    const g = ctx.createLinearGradient(0, 0, 0, end || 1)
    g.addColorStop(0, `rgba(42,20,6,${shade * 0.44})`)
    g.addColorStop(0.55, `rgba(54,26,6,${shade * 0.16})`)
    g.addColorStop(1, `rgba(255,242,208,${shade * 0.18})`)
    ctx.fillStyle = g
    ctx.fillRect(-400, -370, 800, 760)
  }
  ctx.restore()
}

function buildWaxSeal(skin) {
  const size = 160
  const c = makeCanvas(size, size, 1.5)
  const ctx = get2dContext(c)
  ctx.scale(1.5, 1.5)
  const cx = size / 2, cy = size / 2
  const rBase = 56
  // 外缘有机蜡滴轮廓
  const drip = new Path2D()
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * TAU
    const wobble = 3.2 * sin(3 * a + 0.4) + 2.5 * cos(5 * a + 0.9) + 1.8 * sin(8 * a) + 1.1 * cos(13 * a)
    const r = rBase + wobble
    const px = cx + cos(a) * r
    const py = cy + sin(a) * r
    if (i === 0) drip.moveTo(px, py)
    else drip.lineTo(px, py)
  }
  drip.closePath()

  ctx.save()
  ctx.shadowColor = 'rgba(28,8,4,0.45)'
  ctx.shadowBlur = 12
  ctx.shadowOffsetX = 2
  ctx.shadowOffsetY = 5
  const wg = ctx.createRadialGradient(cx - 16, cy - 18, 6, cx, cy, rBase + 8)
  wg.addColorStop(0, skin.seal)
  wg.addColorStop(0.7, skin.seal)
  wg.addColorStop(1, skin.sealDark)
  ctx.fillStyle = wg
  ctx.fill(drip)
  ctx.restore()

  // 内压圆边与高光
  ctx.save()
  ctx.strokeStyle = 'rgba(255,220,185,0.28)'
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.arc(cx, cy, 42, 0, TAU)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(30,6,4,0.42)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(cx, cy, 38, 0, TAU)
  ctx.stroke()

  const spec = ctx.createRadialGradient(cx - 18, cy - 18, 2, cx - 12, cy - 12, 34)
  spec.addColorStop(0, 'rgba(255,235,205,0.46)')
  spec.addColorStop(0.5, 'rgba(255,215,175,0.12)')
  spec.addColorStop(1, 'rgba(255,215,175,0)')
  ctx.fillStyle = spec
  ctx.beginPath()
  ctx.arc(cx, cy, rBase, 0, TAU)
  ctx.fill()

  // 压纹徽章
  ctx.globalAlpha = 0.86
  drawEmblem(ctx, skin.emblem || 'tern', cx, cy + 1, 40, 'rgba(42,6,4,0.55)', 'rgba(255,228,195,0.35)')
  drawEmblem(ctx, skin.emblem || 'tern', cx - 1, cy - 1, 40, 'rgba(255,220,185,0.42)', 'rgba(255,238,210,0.55)')
  ctx.restore()
  return c
}

function buildPlates(skin, texImg, fields) {
  const [title = '', body = '', sig = ''] = fields
  const d = 1.5
  const envPath = deckledPath(-324, 0, 648, 396, 1837, 0.9)
  const leafPath = deckledPath(-300, 0, 600, 792, 2719, 0.85)
  const flapPath = new Path2D('M-324 0 H324 C295 43 256 71 201 106 C141 144 124 172 73 193 C43 206 34 231 0 234 C-34 231 -43 206 -73 193 C-124 172 -141 144 -201 106 C-256 71 -295 43 -324 0Z')
  const seal = buildWaxSeal(skin)

  const mkSurf = (w, h, draw) => {
    const c = makeCanvas(w, h, d)
    const ctx = get2dContext(c)
    ctx.setTransform(d, 0, 0, d, w * d / 2, 0)
    ctx.lineCap = ctx.lineJoin = 'round'
    draw(ctx)
    return c
  }

  const paintLining = (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 80, 260)
    g.addColorStop(0, skin.coverBg)
    g.addColorStop(0.55, skin.coverBg2)
    g.addColorStop(1, skin.coverBg)
    ctx.fillStyle = g
    ctx.fillRect(-w / 2, 0, w, h)
    ctx.save()
    ctx.globalAlpha = 0.28
    ctx.strokeStyle = skin.coverFoil
    ctx.lineWidth = 0.8
    for (let y = 0; y < h; y += 34) {
      for (let x = -w / 2; x < w / 2; x += 34) {
        const ox = x + ((y / 34) % 2) * 17
        ctx.beginPath()
        ctx.moveTo(ox, y - 10)
        ctx.lineTo(ox + 10, y)
        ctx.lineTo(ox, y + 10)
        ctx.lineTo(ox - 10, y)
        ctx.closePath()
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  const back = mkSurf(664, 410, ctx => {
    ctx.save()
    ctx.clip(envPath)
    paintLining(ctx, 660, 404)
    const shade = ctx.createLinearGradient(0, 0, 0, 62)
    shade.addColorStop(0, 'rgba(6,22,26,0.68)')
    shade.addColorStop(1, 'rgba(6,22,26,0)')
    ctx.fillStyle = shade
    ctx.fillRect(-325, 0, 650, 62)
    ctx.restore()
    ctx.strokeStyle = skin.paperEdge
    ctx.lineWidth = 1.2
    ctx.stroke(envPath)
  })

  const front = mkSurf(660, 405, ctx => {
    ctx.save()
    ctx.clip(envPath)
    ctx.save()
    ctx.translate(-330, 0)
    paintStock(ctx, 660, 405, skin, texImg, { seed: 1837, tintAlpha: 0.34 })
    ctx.restore()

    // 左右折翼
    for (const sgn of [-1, 1]) {
      ctx.save()
      ctx.scale(sgn, 1)
      const side = new Path2D('M-326 -2 Q-240 67 -97 143 L42 230 L-211 400 H-326Z')
      ctx.shadowColor = 'rgba(40,22,8,0.22)'
      ctx.shadowBlur = 8
      ctx.shadowOffsetX = 3
      ctx.fillStyle = skin.paper
      ctx.fill(side)
      ctx.shadowColor = 'transparent'
      ctx.strokeStyle = hexToRgba(skin.rule, 0.5)
      ctx.lineWidth = 1
      ctx.stroke(side)
      ctx.restore()
    }

    // 底部信封袋
    const pocket = new Path2D('M-328 398 C-279 354 -196 226 -91 175 Q0 128 91 175 C196 226 279 354 328 398 L328 405 H-328Z')
    ctx.save()
    ctx.shadowColor = 'rgba(35,18,6,0.28)'
    ctx.shadowBlur = 12
    ctx.shadowOffsetY = -4
    ctx.fillStyle = skin.paper
    ctx.fill(pocket)
    ctx.restore()
    ctx.save()
    ctx.clip(pocket)
    ctx.save()
    ctx.translate(-330, 0)
    paintStock(ctx, 660, 405, skin, texImg, { seed: 2213, tintAlpha: 0.32 })
    ctx.restore()
    ctx.strokeStyle = skin.foil
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(-298, 378)
    ctx.lineTo(298, 378)
    ctx.stroke()
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 1
    ctx.stroke(pocket)
    ctx.restore()

    ctx.strokeStyle = hexToRgba(skin.rule, 0.7)
    ctx.lineWidth = 1.6
    ctx.stroke(envPath)
    ctx.restore()
  })

  const lid = mkSurf(660, 316, ctx => {
    ctx.save()
    ctx.clip(flapPath)
    ctx.save()
    ctx.translate(-330, 0)
    paintStock(ctx, 660, 260, skin, texImg, { seed: 3119, tintAlpha: 0.3 })
    ctx.restore()
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 3.2
    ctx.stroke(flapPath)
    ctx.save()
    ctx.translate(0, 5)
    ctx.scale(0.95, 0.925)
    ctx.strokeStyle = skin.foil
    ctx.lineWidth = 2.2
    ctx.stroke(flapPath)
    ctx.restore()
    drawEmblem(ctx, skin.emblem, 0, 88, 66, skin.accent, skin.foil)
    if (skin.header) {
      ctx.font = '600 16px "Songti SC","Noto Serif CJK SC",serif'
      ctx.fillStyle = skin.muted
      ctx.textAlign = 'center'
      ctx.fillText(skin.header, 0, 146, 220)
    }
    ctx.restore()
    ctx.strokeStyle = hexToRgba(skin.rule, 0.75)
    ctx.lineWidth = 1.1
    ctx.stroke(flapPath)
    ctx.drawImage(seal, -seal.w / 2, 128, seal.w, seal.h)
  })

  const liner = mkSurf(660, 316, ctx => {
    ctx.save()
    ctx.clip(flapPath)
    paintLining(ctx, 660, 316)
    ctx.strokeStyle = skin.coverFoil
    ctx.lineWidth = 4
    ctx.stroke(flapPath)
    ctx.restore()
  })

  // 信纸正面（含折痕与装饰线框）
  const face = mkSurf(608, 798, ctx => {
    ctx.translate(0, 3)
    ctx.save()
    ctx.clip(leafPath)
    ctx.save()
    ctx.translate(-304, 0)
    paintStock(ctx, 608, 798, skin, texImg, { seed: 4409, tintAlpha: 0.78 })
    ctx.restore()
    // 烫金/细线边框
    ctx.strokeStyle = skin.accent
    ctx.lineWidth = 1.4
    ctx.strokeRect(-282, 18, 564, 756)
    ctx.strokeStyle = skin.foil
    ctx.lineWidth = 1
    ctx.strokeRect(-277, 23, 554, 746)
    drawEmblem(ctx, skin.emblem, 0, 108, 74, skin.accent, skin.foil)
    drawFourStar(ctx, 0, 176, 6, skin.foil)
    ctx.strokeStyle = hexToRgba(skin.foil, 0.65)
    ctx.lineWidth = 0.9
    ctx.beginPath()
    ctx.moveTo(-160, 176)
    ctx.lineTo(-18, 176)
    ctx.moveTo(18, 176)
    ctx.lineTo(160, 176)
    ctx.stroke()

    // 标题
    if (title) {
      ctx.font = '700 28px "Songti SC","Noto Serif CJK SC",serif'
      ctx.fillStyle = skin.inkDeep
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(title, 0, 224, 500)
    }

    // 折痕与横线
    for (const y of [264, 528]) {
      const cg = ctx.createLinearGradient(0, y - 20, 0, y + 20)
      cg.addColorStop(0, 'rgba(80,45,15,0)')
      cg.addColorStop(0.48, skin.isDarkSurface ? 'rgba(0,0,0,0.28)' : 'rgba(110,72,30,0.16)')
      cg.addColorStop(0.52, skin.isDarkSurface ? 'rgba(255,245,215,0.12)' : 'rgba(255,252,238,0.45)')
      cg.addColorStop(1, 'rgba(80,45,15,0)')
      ctx.fillStyle = cg
      ctx.fillRect(-300, y - 20, 600, 40)
    }

    // 正文（支持任意中文长度自动换行）
    ctx.font = '400 24px "Kaiti SC","STKaiti","KaiTi","Songti SC","Noto Serif CJK SC",serif'
    ctx.fillStyle = skin.ink
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    const lines = wrapText(ctx, body, 456)
    const maxLines = 9
    const shown = lines.slice(0, maxLines)
    const lineH = shown.length > 6 ? 40 : 48
    const startY = 290
    ctx.strokeStyle = hexToRgba(skin.rule, 0.25)
    ctx.lineWidth = 1
    shown.forEach((ln, i) => {
      const yy = startY + i * lineH
      ctx.fillText(ln, -228, yy, 456)
      ctx.beginPath()
      ctx.moveTo(-228, yy + lineH - 8)
      ctx.lineTo(228, yy + lineH - 8)
      ctx.stroke()
    })

    // 署名
    if (sig) {
      ctx.font = '600 23px "Kaiti SC","STKaiti","Songti SC",serif'
      ctx.fillStyle = skin.seal
      ctx.textAlign = 'right'
      ctx.textBaseline = 'bottom'
      ctx.fillText('—— ' + sig, 224, 728, 360)
    }
    ctx.restore()
    ctx.strokeStyle = hexToRgba(skin.rule, 0.55)
    ctx.lineWidth = 1.1
    ctx.stroke(leafPath)
  })

  const verso = mkSurf(608, 798, ctx => {
    ctx.translate(0, 3)
    ctx.save()
    ctx.clip(leafPath)
    ctx.save()
    ctx.translate(-304, 0)
    paintStock(ctx, 608, 798, skin, texImg, { seed: 6113, tintAlpha: 0.8 })
    ctx.restore()
    ctx.strokeStyle = hexToRgba(skin.foil, 0.65)
    ctx.lineWidth = 1.2
    ctx.strokeRect(-282, 18, 564, 756)
    ctx.save()
    ctx.globalAlpha = 0.5
    drawEmblem(ctx, skin.emblem, 0, 396, 92, skin.accent, skin.foil)
    ctx.restore()
    ctx.restore()
    ctx.strokeStyle = hexToRgba(skin.rule, 0.5)
    ctx.lineWidth = 1
    ctx.stroke(leafPath)
  })

  return { back, front, lid, liner, face, verso }
}

export function mountLetter(container, { block, skin, progress, slot }) {
  const [title = '', body = '', sig = ''] = block.fields || []
  const customTexSrc = block.image?.src || ''
  let texImg = null
  let plates = buildPlates(skin, null, [title, body, sig])
  let p = progress.get() === 'read' ? 1 : 0
  let goal = p
  let raf = 0
  let last = 0
  let buf = null
  let disposed = false

  const canvas = createEl('canvas', { className: 'pt-prop-canvas', width: 1080, height: 1416, 'aria-hidden': 'true' })
  const ctx = get2dContext(canvas)
  const stage = createEl('div', { className: 'pt-prop-stage pt-letter-stage' }, canvas)

  // 语义化可读可复制信笺（展开时可见，同时满足辅助功能与既有 DOM 结构约定）
  const sheet = createEl('section', { className: 'pt-sheet pt-letter-sheet' },
    createEl('h3', { text: title }),
    createEl('p', { text: body }),
    sig ? createEl('cite', { text: sig }) : null
  )
  sheet.hidden = goal < 1

  const caption = createEl('span', { className: 'pt-caption' })
  const btn = createEl('button', {
    type: 'button',
    'aria-expanded': goal ? 'true' : 'false',
    onClick: () => toggle(!goal)
  }, caption)

  const root = createEl('div', {
    className: 'pt-unit pt-letter pt-block',
    'data-paper-template': 'letter',
    'data-paper-skin': skin.key
  }, stage, sheet, btn)

  container.textContent = ''
  container.append(root)

  function syncCaption() {
    const state = progress.get()
    caption.textContent = goal ? '收起信笺' : (title || '信笺') + (state ? '　·　再次展信' : '　·　轻触火漆启信')
    btn.setAttribute('aria-expanded', goal ? 'true' : 'false')
  }

  function paint() {
    if (disposed) return
    const { back, front, lid, liner, face, verso } = plates
    const d = 1.5
    ctx.setTransform(d, 0, 0, d, canvas.width / 2, 0)
    ctx.clearRect(-360, 0, 720, 944)
    const H = 474 + 392 * smoothstep(0.015, 0.393, p) + 78 * smoothstep(0.44, 0.685, p)
    stage.style.aspectRatio = `720 / ${round(H)}`

    const pull = smoothstep(0.315, 0.523, p)
    const drop = smoothstep(0.524, 0.69, p)
    const rise = smoothstep(0.065, 0.32, p)
    const flap = smoothstep(0.044, 0.32, p)
    const vis = 1 - smoothstep(0.514, 0.666, p)
    const move = smoothstep(0.52, 0.727, p)

    const ey = 32 + 252 * rise + 166 * pull + 80 * drop
    const center = lerp(ey + 188, 237, pull) + 228.6 * move
    const scale = 1 + 0.08 * move
    const slant = -0.014 * (1 - rise) + 0.03 * pull - 0.02 * drop
    const tilt = slant * (1 - pull) - 0.028 * sin(PI * pull) + 0.012 * sin(PI * move)
    const topOpen = smoothstep(0.517, 0.754, p)
    const bottomOpen = smoothstep(0.738, 0.978, p)
    const angleT = max(0.04, (1 - topOpen) * 3.09)
    const angleB = max(0.03, (1 - bottomOpen) * 3.12)

    const getBuf = () => buf || (buf = makeCanvas(800, 760, 1))
    const put = (im, x = 0, y = 0) => ctx.drawImage(im, x - im.w / 2, y, im.w, im.h)
    const at = (x, y, sx, sy, fn, ang = 0) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(ang)
      ctx.scale(sx, sy)
      fn()
      ctx.restore()
    }

    const drawLid = () => {
      if (flap === 0) {
        const press = sin(PI * clamp(p / 0.044))
        at(0, 0, 1, 1 - 0.012 * press, () => {
          ctx.save()
          ctx.shadowColor = skin.frameShadow
          ctx.shadowBlur = 12
          ctx.shadowOffsetY = 5
          put(lid)
          ctx.restore()
        })
        return
      }
      const a = 3.116 * flap
      const rows = profile(313, a, 15, 1, 0.175)
      bend(getBuf(), lid, liner, 0, 1, rows, sin(a))
      put(getBuf(), 0, -370)
    }

    const drawLetter = () => {
      at(0, center, scale, scale, () => {
        const upper = profile(267, angleT, 15, -1, 0.235)
        const lower = profile(267, angleB, 7, 1, 0.205)
        const up = upper[upper.length - 1].y
        const down = lower[lower.length - 1].y
        const topY = -132 + min(0, up)
        const bottomY = 132 + max(0, down)
        ctx.save()
        ctx.shadowColor = skin.frameShadow
        ctx.shadowBlur = 18
        ctx.shadowOffsetY = 7
        ctx.fillStyle = skin.paperEdge
        ctx.fillRect(-298, topY + 4, 596, bottomY - topY - 8)
        ctx.restore()
        ctx.drawImage(face, 0, 267 * face.d, face.width, 264 * face.d, -304, -132, 608, 264)

        const half = (rows, angle, dir, hinge, sy) => {
          const lastRow = rows[rows.length - 1]
          if (angle < 0.08) {
            const k = lastRow.k
            ctx.drawImage(face, 0, (dir < 0 ? 0 : 531) * face.d, face.width, 267 * face.d,
              -304 * k, dir < 0 ? hinge + lastRow.y : hinge - 0.25, 608 * k, abs(lastRow.y) + 0.5)
            return
          }
          bend(getBuf(), face, verso, sy, dir, rows, sin(angle) * 0.92)
          put(getBuf(), 0, hinge - 370)
        }
        half(lower, angleB, 1, 132, 531)
        half(upper, angleT, -1, -132, 267)
      }, tilt)
    }

    if (vis > 0) {
      ctx.save()
      ctx.globalAlpha = vis
      at(0, ey, 1, 1, () => {
        ctx.save()
        ctx.shadowColor = skin.frameShadow
        ctx.shadowBlur = 20
        ctx.shadowOffsetY = 10
        ctx.fillStyle = skin.paperEdge
        ctx.fillRect(-322, 2, 644, 392)
        ctx.restore()
        put(back)
        if (flap > 0.52) drawLid()
      }, slant)
      ctx.restore()
    }
    if (p > 0.043 && p < 0.523) drawLetter()
    if (vis > 0) {
      ctx.save()
      ctx.globalAlpha = vis
      at(0, ey, 1, 1, () => {
        put(front)
        if (flap <= 0.52) drawLid()
      }, slant)
      ctx.restore()
    }
    if (p >= 0.523) drawLetter()
  }

  function finish() {
    cancelAnimationFrame(raf)
    raf = 0
    p = goal
    paint()
    sheet.hidden = goal < 1
    if (buf) { buf.width = 1; buf = null }
    syncCaption()
  }

  function tick(now) {
    if (disposed) return
    const dt = max(0, min(64, now - last))
    last = now
    p = clamp(p + (goal ? dt / 1850 : -dt / 1450))
    paint()
    if (p === goal) finish()
    else raf = requestAnimationFrame(tick)
  }

  function toggle(open) {
    goal = open ? 1 : 0
    if (open) progress.set('read')
    sheet.hidden = !open
    syncCaption()
    cancelAnimationFrame(raf)
    if (isReducedMotion()) { finish(); return }
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }

  if (customTexSrc) {
    loadTextureImage(customTexSrc).then(img => {
      if (disposed || !img) return
      texImg = img
      plates = buildPlates(skin, texImg, [title, body, sig])
      paint()
    })
  }

  finish()

  return {
    root,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      raf = 0
      if (buf) { buf.width = 1; buf = null }
    }
  }
}
