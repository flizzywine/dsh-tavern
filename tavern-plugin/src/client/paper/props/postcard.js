// 通用互动明信片模板：接入统一 PaperSkin 材质、邮戳与徽章 + 3D 透视翻面动画。
import { createEl, drawEmblem, drawStampSeal, paintStock, loadTextureImage, makeCanvas, wrapText, isReducedMotion, get2dContext } from './surface.js'

const W = 720, H = 480

export function mountPostcard(container, { block, skin, progress }) {
  const [artName = '', message = '', sig = ''] = block.fields || []
  let isBack = progress.get() === 'back'
  let flip = isBack ? 1 : 0
  let raf = 0
  let disposed = false
  let frontImg = null

  const canvas = createEl('canvas', { className: 'pt-prop-canvas', width: W, height: H, 'aria-hidden': 'true' })
  const ctx = get2dContext(canvas)
  const stage = createEl('div', { className: 'pt-prop-stage pt-postcard-stage' }, canvas)
  const caption = createEl('span', { className: 'pt-caption' })
  const btn = createEl('button', {
    type: 'button',
    'aria-pressed': isBack ? 'true' : 'false',
    onClick: () => toggle(!isBack)
  }, stage, caption)

  const sr = createEl('span', { className: 'pt-prop-sr', text: `${artName} ${message} ${sig}` })
  const root = createEl('div', {
    className: 'pt-unit pt-postcard pt-block',
    'data-paper-template': 'postcard',
    'data-paper-skin': skin.key
  }, btn, sr)

  container.textContent = ''
  container.append(root)

  const frontPlate = makeCanvas(W, H, 1)
  const backPlate = makeCanvas(W, H, 1)

  function renderFront() {
    const c = get2dContext(frontPlate)
    c.clearRect(0, 0, W, H)
    paintStock(c, W, H, skin, null, { seed: 9103, tintAlpha: 0.1 })
    const pad = 18
    c.save()
    c.beginPath()
    c.rect(pad, pad, W - pad * 2, H - pad * 2)
    c.clip()
    if (frontImg) {
      const iw = frontImg.naturalWidth || frontImg.width || 1
      const ih = frontImg.naturalHeight || frontImg.height || 1
      const s = Math.max((W - pad * 2) / iw, (H - pad * 2) / ih)
      c.drawImage(frontImg, pad + (W - pad * 2 - iw * s) / 2, pad + (H - pad * 2 - ih * s) / 2, iw * s, ih * s)
    } else {
      c.fillStyle = skin.paper2
      c.fillRect(pad, pad, W - pad * 2, H - pad * 2)
      c.globalAlpha = 0.45
      drawEmblem(c, skin.emblem, W / 2, H / 2 - 12, 86, skin.accent, skin.foil)
      c.globalAlpha = 0.8
      c.fillStyle = skin.muted
      c.font = '600 24px "Songti SC",serif'
      c.textAlign = 'center'
      c.fillText(artName || skin.header, W / 2, H / 2 + 58)
    }
    c.restore()
    c.strokeStyle = skin.rule
    c.lineWidth = 1.4
    c.strokeRect(pad, pad, W - pad * 2, H - pad * 2)
  }

  function renderBack() {
    const c = get2dContext(backPlate)
    c.clearRect(0, 0, W, H)
    paintStock(c, W, H, skin, null, { seed: 9209, tintAlpha: 0.18 })
    c.strokeStyle = skin.accent
    c.lineWidth = 1.6
    c.strokeRect(16, 16, W - 32, H - 32)
    c.strokeStyle = skin.foil
    c.lineWidth = 0.9
    c.strokeRect(22, 22, W - 44, H - 44)

    // 标题与分割线
    c.fillStyle = skin.accent
    c.font = '700 18px "Songti SC",Georgia,serif'
    c.textAlign = 'center'
    c.fillText(`${skin.header} · ${skin.sub}`, W / 2, 54)
    c.strokeStyle = skin.rule
    c.lineWidth = 1.2
    c.beginPath()
    c.moveTo(W * 0.56, 78)
    c.lineTo(W * 0.56, H - 42)
    c.stroke()

    // 邮票框与邮戳
    c.strokeStyle = skin.accent
    c.lineWidth = 1.4
    c.strokeRect(W - 144, 72, 92, 110)
    drawEmblem(c, skin.emblem, W - 98, 127, 48, skin.accent, skin.foil)
    if (skin.stamp) {
      drawStampSeal(c, W - 172, 146, 48, skin, skin.stamp, '', -0.18)
    }

    // 地址横线
    c.strokeStyle = skin.rule
    c.lineWidth = 1
    for (let i = 0; i < 4; i++) {
      const y = 266 + i * 44
      c.beginPath()
      c.moveTo(W * 0.61, y)
      c.lineTo(W - 44, y)
      c.stroke()
    }

    // 左侧留言与署名
    c.fillStyle = skin.inkDeep
    c.font = '400 26px "Kaiti SC","STKaiti","Songti SC",serif'
    c.textAlign = 'left'
    c.textBaseline = 'top'
    const lines = wrapText(c, message, W * 0.46)
    lines.slice(0, 7).forEach((ln, i) => {
      c.fillText(ln, 46, 98 + i * 44, W * 0.46)
    })
    if (sig) {
      c.fillStyle = skin.seal
      c.font = '600 22px "Kaiti SC","Songti SC",serif'
      c.textAlign = 'right'
      c.fillText('—— ' + sig, W * 0.52, H - 56, W * 0.44)
    }
  }

  function paint() {
    if (disposed) return
    ctx.clearRect(0, 0, W, H)
    const theta = flip * Math.PI
    const c = Math.cos(theta)
    const plate = c >= 0 ? frontPlate : backPlate
    const sx = Math.max(0.015, Math.abs(c))
    ctx.save()
    ctx.translate(W / 2, H / 2)
    ctx.scale(sx, 1 + 0.03 * Math.sin(theta))
    ctx.shadowColor = skin.frameShadow
    ctx.shadowBlur = 16
    ctx.shadowOffsetY = 6
    ctx.drawImage(plate, -W / 2 + 12, -H / 2 + 12, W - 24, H - 24)
    ctx.restore()
  }

  function syncUi() {
    btn.setAttribute('aria-pressed', isBack ? 'true' : 'false')
    caption.textContent = isBack ? '返回正面' : (artName || '明信片') + '　·　翻看背面'
  }

  function toggle(next) {
    isBack = next
    progress.set(next ? 'back' : 'front')
    syncUi()
    cancelAnimationFrame(raf)
    if (isReducedMotion()) {
      flip = next ? 1 : 0
      paint()
      return
    }
    const from = flip
    const to = next ? 1 : 0
    const start = performance.now()
    const dur = 420
    const step = now => {
      if (disposed) return
      const u = Math.min(1, (now - start) / dur)
      const ease = u * u * (3 - 2 * u)
      flip = from + (to - from) * ease
      paint()
      if (u < 1) raf = requestAnimationFrame(step)
      else raf = 0
    }
    raf = requestAnimationFrame(step)
  }

  renderFront()
  renderBack()
  paint()
  syncUi()

  if (block.image?.src) {
    loadTextureImage(block.image.src).then(img => {
      if (disposed || !img) return
      frontImg = img
      renderFront()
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
