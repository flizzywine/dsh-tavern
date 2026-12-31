// 同一印版只编码一次静止画面，在列表中复用浏览器解码后的 PNG。
// 所有者是当前印版，最后一次卸载时立即撤销 URL。无额外支持时沿用原画布。
const limit = 4 * 1024 * 1024
let pixels = 0
const cached = new WeakMap()

export function discardStill(plates) {
  const item = cached.get(plates)
  if (!item) return
  cached.delete(plates)
  pixels -= item.pixels
  if (item.url) URL.revokeObjectURL(item.url)
}

export function cacheStill(plates, canvas, tag = '') {
  const size = canvas.width * canvas.height
  if (!plates || cached.has(plates) || pixels + size > limit || !canvas.toBlob || !Image.prototype.decode) return
  const item = { pixels: size, tag }
  cached.set(plates, item)
  pixels += size
  try {
    canvas.toBlob(async blob => {
      if (cached.get(plates) !== item) return
      if (!blob) return discardStill(plates)
      try {
        const image = new Image()
        image.src = item.url = URL.createObjectURL(blob)
        await image.decode()
        if (cached.get(plates) === item) item.image = image
      } catch {
        if (cached.get(plates) === item) discardStill(plates)
      }
    })
  } catch {
    discardStill(plates)
  }
}

export function showStill(plates, canvas, width, height, tag = '') {
  const item = cached.get(plates)
  const image = item?.tag === tag ? item.image : null
  if (!image || image.naturalWidth !== width || image.naturalHeight !== height) return
  const still = image.cloneNode()
  still.alt = canvas.getAttribute('aria-label') || ''
  still.style.cssText = 'position:absolute;inset:0 auto auto 0;width:100%;height:auto;pointer-events:none'
  canvas.replaceWith(still)
  canvas.width = canvas.height = 1
  return still
}

// 同一印版、同一图层、同一物理尺寸才能复用。借用已挂载实例的静止像素，
// 不保留额外位图。动态绘制、改变尺寸和卸载前必须撤销借用资格。
const layers = new WeakMap()
export function createRestLayer(plates, name, ctx) {
  const canvas = ctx.canvas
  let peers
  if (plates) {
    if (!layers.has(plates)) layers.set(plates, new Map())
    const group = layers.get(plates)
    if (!group.has(name)) group.set(name, new Set())
    peers = group.get(name)
  }
  return {
    invalidate() { peers?.delete(canvas) },
    paint(draw) {
      if (peers?.has(canvas)) return
      const source = peers && [...peers].find(c => c.width === canvas.width && c.height === canvas.height)
      if (source) {
        ctx.save()
        ctx.resetTransform()
        ctx.globalCompositeOperation = 'copy'
        ctx.drawImage(source, 0, 0)
        ctx.restore()
      } else draw()
      peers?.add(canvas)
    },
  }
}
