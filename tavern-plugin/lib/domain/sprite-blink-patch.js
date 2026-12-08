// Pure RGBA image resampler ({width, height, data: Uint8Array|Uint8ClampedArray|Buffer}).
function assertImage(image, label = 'image') {
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1 || !image.data || image.data.length !== image.width * image.height * 4)
    throw new Error(label + ': expected RGBA {width,height,data}')
  return image
}
function blankImage(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) } }

// Separable tent filter on premultiplied alpha: an area filter when shrinking, bilinear when growing.
function resampleAxis(src, sw, sh, dw, horizontal, kernel) {
  const n = horizontal ? sw : sh, lines = horizontal ? sh : sw, out = new Float32Array((horizontal ? dw * sh : sw * dw) * 4)
  const scale = n / dw, filterScale = Math.max(1, scale), support = filterScale * (kernel === 'lanczos3' ? 3 : 1)
  for (let i = 0; i < dw; i++) {
    const center = (i + 0.5) * scale - 0.5, lo = Math.max(0, Math.floor(center - support)), hi = Math.min(n - 1, Math.ceil(center + support))
    const weights = []
    let total = 0
    for (let j = lo; j <= hi; j++) {
      const x = Math.abs(j - center) / filterScale
      const w = kernel === 'lanczos3' ? (x === 0 ? 1 : x >= 3 ? 0 : Math.sin(Math.PI * x) * Math.sin(Math.PI * x / 3) / (Math.PI * Math.PI * x * x / 3)) : Math.max(0, 1 - x)
      weights.push(w); total += w
    }
    for (let line = 0; line < lines; line++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let j = lo, k = 0; j <= hi; j++, k++) {
        const w = weights[k]
        if (!w) continue
        const s = (horizontal ? line * sw + j : j * sw + line) * 4
        r += src[s] * w; g += src[s + 1] * w; b += src[s + 2] * w; a += src[s + 3] * w
      }
      const d = (horizontal ? line * dw + i : i * sw + line) * 4
      out[d] = r / total; out[d + 1] = g / total; out[d + 2] = b / total; out[d + 3] = a / total
    }
  }
  return out
}
export function resizeImage(image, width, height, kernel = 'tent') {
  assertImage(image)
  if (image.width === width && image.height === height) return { width, height, data: new Uint8ClampedArray(image.data) }
  const pre = new Float32Array(image.data.length)
  for (let i = 0; i < pre.length; i += 4) { const a = image.data[i + 3] / 255; pre[i] = image.data[i] * a; pre[i + 1] = image.data[i + 1] * a; pre[i + 2] = image.data[i + 2] * a; pre[i + 3] = image.data[i + 3] }
  const tmp = resampleAxis(pre, image.width, image.height, width, true, kernel)
  const res = resampleAxis(tmp, width, image.height, height, false, kernel)
  const out = blankImage(width, height)
  for (let i = 0; i < res.length; i += 4) {
    const a = res[i + 3], k = a > 0 ? 255 / a : 0
    out.data[i] = res[i] * k; out.data[i + 1] = res[i + 1] * k; out.data[i + 2] = res[i + 2] * k; out.data[i + 3] = a
  }
  return out
}
