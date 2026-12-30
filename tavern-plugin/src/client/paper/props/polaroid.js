// 通用物理拍立得 / 即显相片模板：相纸袋抽出 → 渐进暗房显影 → 3D 翻面看题字。
// 废弃原参考组件的 9 字手写笔画表，背面改用衬线/手写风格字体与自动换行排版，支持任意中文与图库画面。
import {
  TAU, clamp, lerp, smoothstep, isReducedMotion, makeCanvas, roundedPath,
  paintStock, drawEmblem, drawCoverImage, loadTextureImage, createEl, hexToRgba, wrapText
} from './surface.js'

const { PI, sin, cos, abs, min, max, exp, pow, hypot } = Math
const W = 576, H = 700, F = 524, VW = 800, VH = 884
const sleevePath = new Path2D('M4 1L242 1C259 1 261 56 318 56C372 56 379 1 394 1L630 1Q635 1 635 6L635 606L633 625L628 631L13 631L3 628L1 619L1 4Z')

function buildPhotoPlates(skin, img, fields, focus) {
  const [artName = '', captionText = '', dateText = ''] = fields
  const d = 1.25

  const face = makeCanvas(W, H, d)
  {
    const ctx = face.getContext('2d')
    ctx.scale(d, d)
    paintStock(ctx, W, H, skin, null, { seed: 5171, tintAlpha: 0.12, cornerWear: false })
    ctx.strokeStyle = hexToRgba(skin.rule, 0.45)
    ctx.lineWidth = 1.4
    ctx.stroke(roundedPath(25, 24, F + 2, F + 2, 4))
    if (captionText) {
      ctx.fillStyle = skin.ink
      ctx.font = '400 26px "Kaiti SC","STKaiti","Songti SC",serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(captionText, W / 2, 616, W - 72)
    }
    if (dateText) {
      ctx.fillStyle = skin.muted
      ctx.font = '600 18px "Courier New",Georgia,serif'
      ctx.textAlign = 'center'
      ctx.fillText(dateText, W / 2, 660, W - 80)
    }
  }

  const back = makeCanvas(W, H, d)
  {
    const ctx = back.getContext('2d')
    ctx.scale(d, d)
    paintStock(ctx, W, H, skin, null, { seed: 5179, tintAlpha: 0.18 })
    // 暗房底片背板
    ctx.fillStyle = skin.sleeveBg
    ctx.fill(roundedPath(22, 20, W - 44, 520, 3))
    ctx.strokeStyle = hexToRgba(skin.coverFoil, 0.32)
    ctx.lineWidth = 1.2
    ctx.stroke(roundedPath(28, 26, W - 56, 508, 2))
    ctx.save()
    ctx.globalAlpha = 0.22
    drawEmblem(ctx, skin.emblem, W / 2, 260, 120, skin.coverFoil, skin.coverFoil)
    ctx.restore()
    ctx.fillStyle = hexToRgba(skin.coverFoil, 0.65)
    ctx.font = '600 14px "Courier New",monospace'
    ctx.textAlign = 'center'
    ctx.fillText(`${skin.header} · ${skin.sub}`, W / 2, 514)

    // 任意中文背面题字与日期（自动换行）
    ctx.fillStyle = skin.inkDeep
    ctx.font = '400 28px "Kaiti SC","STKaiti","KaiTi","Songti SC",serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    const lines = wrapText(ctx, captionText || artName, W - 92)
    lines.slice(0, 3).forEach((ln, i) => {
      ctx.fillText(ln, 46, 566 + i * 36, W - 92)
    })
    if (dateText) {
      ctx.fillStyle = skin.seal
      ctx.font = '600 20px "Courier New",Georgia,serif'
      ctx.textAlign = 'right'
      ctx.fillText(dateText, W - 46, 668, 240)
    }
  }

  const sleeve = makeCanvas(636, 632, 1.2)
  {
    const ctx = sleeve.getContext('2d')
    ctx.scale(1.2, 1.2)
    ctx.save()
    ctx.clip(sleevePath)
    const bg = ctx.createLinearGradient(0, 0, 636, 632)
    bg.addColorStop(0, skin.coverBg2)
    bg.addColorStop(0.6, skin.sleeveBg)
    bg.addColorStop(1, '#0b1012')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, 636, 632)
    ctx.strokeStyle = skin.coverFoil
    ctx.lineWidth = 1.4
    ctx.stroke(roundedPath(22, 22, 592, 588, 4))
    ctx.fillStyle = skin.coverFoil
    ctx.font = '700 17px Georgia,serif'
    ctx.textAlign = 'left'
    ctx.fillText('DSH TAVERN', 44, 62)
    ctx.textAlign = 'right'
    ctx.fillText('INSTANT', 592, 62)
    // 徽章落日圆盘
    ctx.save()
    ctx.translate(318, 250)
    ctx.strokeStyle = skin.coverFoil
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(0, 0, 108, 0, TAU)
    ctx.stroke()
    ctx.fillStyle = hexToRgba(skin.seal, 0.72)
    ctx.beginPath()
    ctx.arc(0, 0, 96, 0, TAU)
    ctx.fill()
    drawEmblem(ctx, skin.emblem, 0, 0, 96, '#f6e8c8', skin.coverFoil)
    ctx.restore()
    ctx.fillStyle = '#f3e5c5'
    ctx.font = '700 44px "Songti SC",Georgia,serif'
    ctx.textAlign = 'center'
    ctx.fillText(skin.header, 318, 444, 520)
    ctx.fillStyle = skin.coverFoil
    ctx.font = '700 18px "Helvetica Neue",Arial,sans-serif'
    ctx.fillText(skin.sub, 318, 488, 480)
    // 复古彩虹胶片条
    const stripes = ['#973630', '#c45732', '#d98a42', '#dfba6d', '#8baba0', '#417678']
    stripes.forEach((col, i) => {
      ctx.fillStyle = col
      ctx.fillRect(24, 526 + i * 6, 588, 6.2)
    })
    ctx.restore()
    ctx.strokeStyle = hexToRgba(skin.coverFoil, 0.5)
    ctx.lineWidth = 1.6
    ctx.stroke(sleevePath)
  }

  const liner = makeCanvas(636, 661, 1)
  {
    const ctx = liner.getContext('2d')
    ctx.fillStyle = skin.sleeveBg
    ctx.fill(roundedPath(1, 1, 634, 659, 6))
    ctx.strokeStyle = hexToRgba(skin.coverFoil, 0.45)
    ctx.lineWidth = 1.4
    ctx.stroke(roundedPath(1, 1, 634, 659, 6))
  }

  const buildPhotoContent = devT => {
    const out = makeCanvas(W, H, d)
    const ctx = out.getContext('2d')
    ctx.scale(d, d)
    ctx.drawImage(face, 0, 0, W, H)
    ctx.save()
    ctx.beginPath()
    ctx.rect(26, 25, F, F)
    ctx.clip()
    if (img) {
      // 渐进暗房显影：先暗灰低对比再逐步显现饱和色与曝光
      const e = smoothstep(0.05, 0.95, devT)
      ctx.fillStyle = '#c8c4b6'
      ctx.fillRect(26, 25, F, F)
      ctx.save()
      ctx.filter = `saturate(${0.15 + 0.85 * e}) contrast(${0.5 + 0.5 * e}) brightness(${1.28 - 0.28 * e})`
      ctx.globalAlpha = 0.22 + 0.78 * e
      drawCoverImage(ctx, img, 26, 25, F, F, focus)
      ctx.restore()
    } else {
      ctx.fillStyle = skin.paper2
      ctx.fillRect(26, 25, F, F)
      ctx.globalAlpha = 0.45
      drawEmblem(ctx, skin.emblem, W / 2, 260, 96, skin.accent, skin.foil)
      ctx.globalAlpha = 0.8
      ctx.fillStyle = skin.muted
      ctx.font = '600 22px "Songti SC",serif'
      ctx.textAlign = 'center'
      ctx.fillText(artName || '未配画面', W / 2, 344)
    }
    // 顶部暗角微影
    const sh = ctx.createLinearGradient(0, 25, 0, 42)
    sh.addColorStop(0, 'rgba(12,10,8,0.45)')
    sh.addColorStop(1, 'rgba(12,10,8,0)')
    ctx.fillStyle = sh
    ctx.fillRect(26, 25, F, 17)
    ctx.restore()
    return out
  }

  return { face, back, sleeve, liner, buildPhotoContent }
}

export function mountPolaroid(container, { block, skin, progress }) {
  const [artName = '', captionText = '', dateText = ''] = block.fields || []
  let img = null
  let plates = buildPhotoPlates(skin, null, [artName, captionText, dateText], block.image?.focus)
  let cachedFront = plates.buildPhotoContent(1)
  let cachedT = 1

  const initialOut = progress.get() === 'out' || progress.get() === 'back'
  let want = initialOut ? 1 : 0
  let reverse = progress.get() === 'back' ? 1 : 0
  let p = want, f = reverse, devT = want ? 1 : 0
  let raf = 0, job = null, drag = null, devStart = null, last = 0, disposed = false

  const canvas = createEl('canvas', { className: 'pt-prop-canvas', width: VW, height: VH, 'aria-hidden': 'true' })
  const ctx = canvas.getContext('2d')
  const hit = createEl('button', { type: 'button', className: 'pt-polaroid-hit', 'aria-label': '抽出或翻转相片' })
  const stage = createEl('div', { className: 'pt-prop-stage pt-polaroid-stage' }, canvas, hit)
  const mainBtn = createEl('button', { type: 'button', onClick: () => action() })
  const storeBtn = createEl('button', { type: 'button', onClick: () => close(), text: '收回' })
  const actions = createEl('div', { className: 'pt-polaroid-actions' }, mainBtn, storeBtn)
  const sr = createEl('span', { className: 'pt-prop-sr', text: `${artName} ${captionText} ${dateText}` })

  const root = createEl('div', {
    className: 'pt-unit pt-polaroid pt-block' + (want ? ' is-out' : ''),
    'data-paper-template': 'polaroid',
    'data-paper-skin': skin.key
  }, stage, actions, sr)

  container.textContent = ''
  container.append(root)

  function getFront() {
    const q = devT >= 0.99 ? 1 : Math.round(devT * 12) / 12
    if (q !== cachedT) {
      cachedT = q
      cachedFront = plates.buildPhotoContent(q)
    }
    return cachedFront
  }

  function paint() {
    if (disposed) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, VW, VH)
    const front = getFront()
    if (p < 1) {
      const open = smoothstep(0.75, 1, p)
      const lift = sin(p * PI)
      const rim = 176 + 680 * p
      const top = 74 - 46 * (1 - exp(-6 * p)) + 28 * open
      const angle = lerp(-0.046, 0.025, open) + 0.02 * lift
      const scale = 1 + 0.07 * open

      ctx.save()
      ctx.translate(400, 436)
      ctx.rotate(angle)
      if (p < 1) {
        ctx.save()
        ctx.shadowColor = skin.frameShadow
        ctx.shadowBlur = 20
        ctx.shadowOffsetY = 8
        ctx.drawImage(plates.liner, -318, rim - 465, 636, 661)
        ctx.restore()
      }
      ctx.save()
      ctx.translate(0, top - 436)
      ctx.scale(scale, scale)
      ctx.rotate(-0.01 * lift)
      ctx.shadowColor = skin.frameShadow
      ctx.shadowBlur = 22
      ctx.shadowOffsetY = 8
      ctx.drawImage(front, -W / 2, 0, W, H)
      ctx.restore()

      if (p < 1) {
        ctx.save()
        ctx.translate(-318, rim - 436)
        ctx.shadowColor = 'rgba(12,8,6,0.5)'
        ctx.shadowBlur = 12
        ctx.shadowOffsetY = -3
        ctx.drawImage(plates.sleeve, 0, 0, 636, 632)
        ctx.restore()
      }
      ctx.restore()
    } else {
      const theta = f * PI
      const c = cos(theta)
      const s = sin(theta)
      const im = c >= 0 ? front : plates.back
      const sx = max(0.015, abs(c))
      ctx.save()
      ctx.translate(400, 436)
      ctx.rotate(lerp(0.025, -0.025, f))
      ctx.scale(sx * 1.07, (1 + 0.02 * abs(s)) * 1.07)
      ctx.shadowColor = skin.frameShadow
      ctx.shadowBlur = 24
      ctx.shadowOffsetY = 10
      ctx.drawImage(im, -W / 2, -H / 2, W, H)
      ctx.restore()
    }
  }

  function syncUi() {
    root.classList.toggle('is-out', Boolean(want))
    storeBtn.hidden = !want
    mainBtn.textContent = !want ? '向上抽出相片' : reverse ? '翻回正面' : '翻至背面'
    hit.setAttribute('aria-label', mainBtn.textContent)
  }

  function finish() {
    cancelAnimationFrame(raf)
    raf = 0
    job = null
    p = want
    f = reverse
    if (want && devT < 1) devT = 1
    paint()
    syncUi()
  }

  function frame(now) {
    if (disposed) return
    raf = 0
    const dt = max(1, min(48, now - last))
    last = now
    let again = false
    if (job) {
      const t = clamp((now - job.start) / job.dur)
      const u = t * t * (3 - 2 * t)
      if (job.axis === 'p') p = t >= 1 ? job.to : lerp(job.from, job.to, u)
      else f = t >= 1 ? job.to : lerp(job.from, job.to, u)
      if (t >= 1) {
        job = null
        plan(now)
      } else {
        again = true
      }
    }
    if (devStart !== null && devT < 1) {
      devT = clamp((now - devStart) / 3600)
      if (devT < 1) again = true
      else devStart = null
    }
    paint()
    if (again) raf = requestAnimationFrame(frame)
  }

  function plan(now) {
    if (want && p < 1) job = { axis: 'p', from: p, to: 1, start: now, dur: max(180, (1 - p) * 820) }
    else if (f !== reverse) job = { axis: 'f', from: f, to: reverse, start: now, dur: max(180, abs(reverse - f) * 620) }
    else if (!want && p > 0) job = { axis: 'p', from: p, to: 0, start: now, dur: max(180, p * 680) }
    else if (want && devT < 1 && devStart === null) devStart = now
    if (job || devStart !== null) {
      last = now
      if (!raf) raf = requestAnimationFrame(frame)
    }
  }

  function action() {
    if (want) {
      reverse = reverse ? 0 : 1
      progress.set(reverse ? 'back' : 'out')
    } else {
      want = 1
      reverse = 0
      devT = isReducedMotion() ? 1 : 0.08
      devStart = null
      progress.set('out')
    }
    syncUi()
    if (isReducedMotion()) { finish(); return }
    plan(performance.now())
  }

  function close() {
    want = 0
    reverse = 0
    devStart = null
    progress.set('')
    syncUi()
    if (isReducedMotion()) { finish(); return }
    plan(performance.now())
  }

  hit.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dist: 0 }
    hit.setPointerCapture(e.pointerId)
  })
  hit.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return
    drag.dist = max(drag.dist, hypot(e.clientX - drag.x, e.clientY - drag.y))
    if (!want && !isReducedMotion()) {
      const dy = drag.y - e.clientY
      if (dy > 6) {
        p = clamp(dy / max(80, stage.clientWidth * 0.42))
        paint()
      }
    }
  })
  const endDrag = (e, cancel) => {
    if (!drag || drag.id !== e.pointerId) return
    const d = drag
    drag = null
    if (hit.hasPointerCapture?.(d.id)) hit.releasePointerCapture(d.id)
    if (cancel) { if (!want) { p = 0; paint() } return }
    if (!want && (d.dist < 8 || p > 0.22)) {
      action()
    } else if (!want) {
      p = 0
      paint()
    } else if (d.dist < 8 || abs(e.clientX - d.x) > stage.clientWidth * 0.14) {
      action()
    }
  }
  hit.addEventListener('pointerup', e => endDrag(e, false))
  hit.addEventListener('pointercancel', e => endDrag(e, true))
  hit.addEventListener('lostpointercapture', e => endDrag(e, true))

  syncUi()
  paint()

  if (block.image?.src) {
    loadTextureImage(block.image.src).then(loaded => {
      if (disposed || !loaded) return
      img = loaded
      plates = buildPhotoPlates(skin, img, [artName, captionText, dateText], block.image?.focus)
      cachedT = -1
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
