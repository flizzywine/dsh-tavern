import { cacheStill, showStill } from './still.js'
import { paperNoise, paperSpeckle } from './grain.js'
import { motionPreference } from './motion.js'
import { drawCoverImage, loadTextureImage } from '../surface.js'

/* DSH Tavern · 纸上剧场 / 雾港私人火漆信笺
   Original, offline Canvas 2D engraving and strip renderer. Design reference:
   Paperlab, Copyright 2026 Noor Mtir, Apache-2.0, revision 8e55b689
   (letter-fold, fold, memory and surface/creases). No upstream runtime,
   source modules, imported images, network fonts or third-party code bundled. */
export function create(host, { frames = globalThis, prepared, artwork, block, progress, surface: recycled, initialWidth, shared, part = 'full', scale = 2, requestPart, releasePart }) {
  const fields = block.fields
  const baseScale = scale || 2

  const PI = Math.PI,
    TAU = 2 * PI,
    { sin, cos, pow, abs, sqrt, exp, min, max, floor, round } = Math
  const sat = (x) => max(0, min(1, x)),
    mix = (a, b, t) => a + (b - a) * t
  function S(a, b, x) {
    let t = sat((x - a) / (b - a))
    return t * t * (3 - 2 * t)
  }
  const ink = '#153e41',
    sea = '#216063',
    deep = '#102f33',
    mist = '#678981',
    cream = '#fcf3d8',
    brass = '#987034'
  let seed = 1837
  function rnd() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const rand = (a, b) => a + (b - a) * rnd()
  let g
  function surface(w, h, draw, d = baseScale) {
    const el = host ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
    el.width = round(w * d)
    el.height = round(h * d)
    el.w = w
    el.h = h
    el.d = d
    const old = g
    g = el.getContext('2d')
    g.scale(d, d)
    g.translate(w / 2, 0)
    g.lineCap = g.lineJoin = 'round'
    draw()
    g = old
    return el
  }
  function put(im, x = 0, y = 0) {
    g.drawImage(im, x - im.w / 2, y, im.w, im.h)
  }
  function at(x, y, sx, sy, fn, angle = 0) {
    g.save()
    g.translate(x, y)
    g.rotate(angle)
    g.scale(sx, sy)
    fn()
    g.restore()
  }
  function alpha(a, fn) {
    g.save()
    g.globalAlpha *= sat(a)
    fn()
    g.restore()
  }
  function grad(x, y, X, Y, ...colors) {
    let v = g.createLinearGradient(x, y, X, Y)
    colors.forEach((k, i) => v.addColorStop(i / (colors.length - 1), k))
    return v
  }
  function rect(x, y, w, h, f) {
    g.fillStyle = f
    g.fillRect(x, y, w, h)
  }
  function path(p, f, l, w = 1) {
    let v = typeof p === 'string' ? new Path2D(p) : p
    if (f) {
      g.fillStyle = f
      g.fill(v)
    }
    if (l) {
      g.strokeStyle = l
      g.lineWidth = w
      g.stroke(v)
    }
    return v
  }
  function line(x, y, X, Y, l, w = 1) {
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(X, Y)
    g.strokeStyle = l
    g.lineWidth = w
    g.stroke()
  }
  function oval(x, y, rx, ry, f, l, w = 1) {
    g.beginPath()
    g.ellipse(x, y, rx, ry, 0, 0, TAU)
    if (f) {
      g.fillStyle = f
      g.fill()
    }
    if (l) {
      g.strokeStyle = l
      g.lineWidth = w
      g.stroke()
    }
  }
  function dot(x, y, r, f) {
    oval(x, y, r, r, f)
  }
  function clip(p, fn) {
    g.save()
    g.clip(typeof p === 'string' ? new Path2D(p) : p)
    fn()
    g.restore()
  }
  function shadow(blur, y, a, fn, x = 1) {
    g.save()
    let d = g.canvas.d || 2
    g.shadowColor = `rgba(54,28,12,${a})`
    g.shadowBlur = blur * d
    g.shadowOffsetY = y * d
    g.shadowOffsetX = x * d
    fn()
    g.restore()
  }
  function mirror(fn) {
    fn()
    at(0, 0, -1, 1, fn)
  }
  function foil(w) {
    return grad(
      -w,
      0,
      w,
      30,
      '#77502b',
      '#c19349',
      '#f6db88',
      '#a5732b',
      '#d6ac5d',
      '#90632b',
      '#f3d389',
      '#89602e',
    )
  }
  function star(x, y, r, col) {
    at(x, y, r, r, () => path('M0 -1 Q.08 -.12 .72 0 Q.09 .1 0 1 Q-.08 .12 -.72 0 Q-.09 -.1 0 -1Z', col))
  }
  function deck(w, h) {
    const p = new Path2D()
    p.moveTo(-w / 2, 1)
    for (let j = 0; j < 4; j++) {
      let n = j % 2 ? h : w
      for (let i = 1; i <= n; i++) {
        let k = rand(-0.68, 0.68) + 0.35 * sin(i / 5 + j) + 0.3 * cos(i / 16)
        if (rnd() < 0.06) k += rand(-1, 1)
        p.lineTo([-w / 2 + i, w / 2 + k, w / 2 - i, -w / 2 - k][j], [k, i, h + k, h - i][j])
      }
    }
    p.closePath()
    return p
  }
  // Cotton: two scales of clouding, pressed wire lines, flecks and individual strands.
  function cotton() {
    return surface(668, 810, () => {
      const w = g.canvas.width,
        h = g.canvas.height,
        k = baseScale / 2,
        im = g.createImageData(w, h),
        a = im.data
      const low = paperNoise(w, h, max(4, round(144 * k)), rnd),
        mid = paperNoise(w, h, max(3, round(34 * k)), rnd),
        high = paperNoise(w, h, max(2, round(5 * k)), rnd)
      const speckle = new Float64Array(w)
      const line = new Float64Array(w), wire = new Float64Array(w)
      for (let x = 0; x < w; x++) wire[x] = sin((x * 0.123) / k) * 0.6
      for (let y = 0, k2 = 0; y < h; y++) {
        seed = paperSpeckle(speckle, seed)
        line.fill(0)
        low(line, y, 10)
        mid(line, y, 6)
        high(line, y, 8)
        const weave = cos((y * 1.16) / k) * 1.3
        for (let x = 0; x < w; x++) {
          const v = line[x] + speckle[x] * 18 + weave + wire[x]
          a[k2++] = 247 + v
          a[k2++] = 237 + v
          a[k2++] = 212 + v * 1.15
          a[k2++] = 255
        }
      }
      g.putImageData(im, 0, 0)
      for (let i = 0; i < 25500; i++) {
        let x = rand(-334, 334),
          y = rand(0, 810),
          t = rand(0, TAU),
          l = 1 + pow(rnd(), 3) * 10
        g.beginPath()
        g.moveTo(x, y)
        g.quadraticCurveTo(
          x + cos(t + 0.32) * l * 0.6,
          y + sin(t + 0.32) * l * 0.6,
          x + cos(t) * l,
          y + sin(t) * l,
        )
        g.lineWidth = rand(0.2, 0.73)
        g.strokeStyle = i % 3 ? 'rgba(120,81,30,.16)' : 'rgba(255,255,250,.74)'
        g.stroke()
      }
      for (let i = 0; i < 1500; i++) dot(rand(-334, 334), rand(0, 810), rand(0.12, 0.72), '#95623236')
    })
  }
  function stock(tex, y, h, tint, off = 0) {
    g.drawImage(tex, 0, off * tex.d, tex.width, h * tex.d, -334, y, 668, h)
    if (tint) rect(-334, y, 668, h, tint)
  }
  // A fork-tailed common tern. Separate flights, coverts, rachises and pen hatching.
  function tern() {
    const wing = 'M-39 -4 Q-58 -32 -79 -32 Q-99 -37 -126 -27 Q-105 -43 -86 -42 Q-58 -45 -37 -31 L-5 -9 L5 5Z'
    path(wing, '#c9d8c8', ink, 1.6)
    clip(wing, () => {
      for (let i = 0; i < 13; i++)
        path(
          `M-22 ${i - 16} Q${-70 + i} ${-60 + i * 2} ${-128 + i * 5} ${-25 + i * 0.62}`,
          null,
          sea,
          i % 3 ? 1 : 2.2,
        )
    })
    path('M-5 3 Q44 2 116 -22 Q81 -2 47 10 Q83 9 131 33 Q79 20 26 19 L-6 23Z', cream, ink, 1.5)
    for (let i = 0; i < 5; i++) {
      path(`M8 ${9 + i * 1.4} Q60 ${7 + i * 2} ${125 - i * 8} ${31 - i * 3}`, null, sea, 0.78)
      path(`M14 ${6 + i} Q58 ${4 + i} ${114 - i * 8} ${-21 + i * 5}`, null, sea, 0.83)
    }
    path(
      'M-89 14 C-82 -8 -63 -14 -40 -10 Q-12 -10 18 2 L49 10 C26 15 14 29 -18 28 C-41 28 -50 15 -68 15 L-83 20Z',
      cream,
      deep,
      1.8,
    )
    path('M-90 15 Q-79 -18 -43 -9 L-31 -4 Q-48 -3 -56 5 Q-76 2 -83 18Z', deep)
    path('M-83 12 L-111 40 L-78 18Z', '#b45831', deep, 1.5)
    line(-107, 36, -81, 16, ink, 0.85)
    dot(-73, 6, 3.4, cream)
    dot(-73, 6, 2.5, deep)
    dot(-74, 5, 0.8, 'white')
    for (let i = 0; i < 8; i++)
      path(`M${-57 + i * 3} ${9 + i * 0.18} Q-18 ${37 - i * 2} ${25 + i * 2} ${15 - i * 0.53}`, null, sea, 0.68)
    for (let i = 0; i < 21; i++)
      line(-46 + i * 2.6, 12 + sin(i * 0.14) * 8, -39 + i * 2.6, 17 + sin(i * 0.14) * 9, sea, 0.65)
    const lead =
      'M-39 1 C-24 -25 -5 -54 23 -63 Q56 -76 111 -83 Q62 -66 50 -50 Q47 -44 41 -41 Q42 -35 34 -32 Q33 -25 26 -22 Q27 -17 20 -15 Q20 -10 13 -8 Q12 -2 6 0 Q6 5 0 6 Q-1 11 -8 11 Q-19 15 -29 10Z'
    path(lead, cream, ink, 1.8)
    clip(lead, () => {
      for (let i = 0; i < 14; i++) {
        let t = i / 13,
          x = 109 - 94 * t,
          y = -83 + 66 * t
        path(
          `M${-23 + 25 * t} ${-10 - 18 * t} Q${-5 + 42 * t} ${-60 + 17 * t} ${x} ${y} Q${x - 20} ${y + 3} ${-17 + 14 * t} -4`,
          null,
          ink,
          i < 5 ? 1.55 : 0.95,
        )
      }
      for (let i = 0; i < 23; i++) {
        let x = -20 + i * 2.36,
          y = -24 - i * 1.47
        path(`M${x} ${y} q12 -12 27 -15`, null, sea, 0.68)
      }
      path('M-40 8 Q-8 -44 32 -57 Q4 -35 -6 -15 Q-20 4 -28 8Z', '#f7edd1')
      for (let i = 0; i < 13; i++)
        path(`M${-36 + i * 2.8} ${1 - i * 2.55} q6 -13 24 -22 q-14 11 -15 17`, null, sea, 0.9)
      for (let i = 0; i < 12; i++) path(`M${-25 + i * 3.4} ${9 - i * 0.83} q6 -1 9 -10`, null, ink, 0.96)
    })
    path('M-39 0 Q-5 -58 32 -65 Q61 -75 106 -82', null, deep, 1.8)
  }
  function crest() {
    let gold = foil(210)
    for (let i = 0; i < 72; i++) {
      let a = (i * TAU) / 72,
        r = i % 3 ? 58 : 64
      line(45 * cos(a), -9 + 45 * sin(a), r * cos(a), -9 + r * sin(a), gold, i % 3 ? 0.7 : 1.3)
    }
    oval(0, -9, 44, 44, null, gold, 1.8)
    oval(0, -9, 40, 40, null, gold, 0.65)
    for (let i = -13; i <= 13; i++) {
      let h = i * 2.7,
        w = sqrt(39 * 39 - h * h)
      line(-w, h - 9, w, h - 9, gold, 0.64)
    }
    mirror(() => {
      for (let j = 0; j < 8; j++) {
        let x = rand(42, 87),
          y = rand(-11, 22)
        line(x, y, x + rand(16, 51), y, sea, 0.6)
      }
      path('M128 -8 Q149 -9 165 -7 L198 -7 L165 -6 Q146 -4 128 -8', gold)
      star(156, -23, 6, gold)
      star(117, -50, 4, gold)
      dot(176, -16, 1.8, sea)
      dot(139, 4, 1.5, brass)
      for (let j = 0; j < 3; j++)
        path(`M${20 + j * 6} ${42 + j * 4} q14 -6 25 -2 t24 0 q-8 5 -17 3`, null, j === 1 ? sea : ink, 1)
    })
    at(0, 0, 0.98, 0.98, tern, -0.065)
    star(0, 53, 6, gold)
  }
  function gull(x, y, s) {
    at(x, y, s, s, () => path('M-11 0 Q-4 -2 0 3 Q3 -4 12 -5 Q3 -5 0 0 Q-6 -4 -11 0', ink))
  }
  function beacon() {
    // Fresnel lantern with a little gallery, tapered masonry and alternating courses.
    path('M-15 1 L-8 -79 H8 L15 1Z', cream, deep, 1.45)
    for (let i = 0; i < 19; i++) {
      let y = -3 - i * 4,
        x = 14.6 - i * 0.34
      line(-x, y, x, y + 0.6, sea, 0.61)
      line(1, y + 0.3, x, y + 0.6, ink, 1.18)
      line(x - 4, y - 2, x, y - 1.8, deep, 1.1)
      line(i % 2 ? -6 : -1, y, i % 2 ? -6 : -1, y - 3.6, sea, 0.52)
    }
    path('M4 -78 L8 -78 L15 0 H8Z', ink)
    rect(-4, -14, 7, 14, ink)
    for (let y of [-32, -52, -69]) rect(-3, y, 3.7, 7, deep)
    path('M-9 -76 L-14 -83 H14 L8 -76Z', deep)
    line(-15, -84, 15, -84, ink, 2)
    line(-14, -92, 14, -92, ink, 1.4)
    for (let x = -14; x <= 14; x += 4) line(x, -92, x, -84, ink, 1)
    rect(-7, -101, 14, 16, ink)
    rect(-5, -100, 9, 11, '#ffdb7b')
    line(-1, -100, -1, -90, brass, 0.9)
    path('M-11 -101 Q-9 -104 -6 -105 Q-2 -112 0 -112 Q6 -106 11 -101Z', deep)
    line(0, -116, 0, -106, deep, 1.1)
    dot(0, -115, 1.6, brass)
    path('M-47 1 V-15 L-33 -25 L-14 -16 V2Z', cream, ink, 1.2)
    path('M-51 -15 L-34 -27 L-11 -16 V-13Z', deep)
    rect(-40, -10, 5, 10, ink)
    rect(-27, -11, 6, 6, ink)
  }
  function ship() {
    path('M-39 -8 Q-11 -4 40 -10 L29 -1 Q5 4 -30 0Z', deep)
    line(-33, -6, 33, -7, cream, 0.85)
    line(-37, -8, -55, -15, ink, 1.45)
    for (let j = 0; j < 2; j++) {
      let x = j ? 17 : -11,
        h = j ? 53 : 70
      line(x, 0, x, -h, deep, 1.65)
      line(x, -h + 7, x - 25, -7, sea, 0.95)
      line(x, -h + 10, x + 22, -8, sea, 0.92)
      path(`M${x} ${-h} q10 4 16 -1 q-6 7 -16 6`, brass)
      for (let k = 0; k < 3; k++) {
        let y = -h + 11 + k * 15,
          w = 8 + k * 3
        line(x - w - 4, y, x + w + 4, y, ink, 1.45)
        path(`M${x - w} ${y} h${2 * w} q-5 6 0 13 q-10 -3 ${-2 * w} 0 q-5 -6 0 -13`, cream, sea, 1)
        for (let n = 0; n < 4; n++) line(x - w + n * 2, y + 2, x - w + n * 2 - 1, y + 10, sea, 0.7)
      }
    }
    path('M-48 -14 L-14 -58 Q-35 -25 -31 -12Z', cream, ink, 1.1)
    line(-42, -17, -20, -45, sea, 1.1)
  }
  function coast() {
    const gold = foil(280)
    g.save()
    g.beginPath()
    g.rect(-284, -172, 568, 171)
    g.clip()
    // Hinterland and light through fog
    alpha(0.73, () => {
      for (let i = 0; i < 43; i++) {
        let x = rand(-300, 260),
          y = rand(-101, -48)
        line(x, y, x + rand(6, 64), y, mist, rand(0.4, 0.96))
      }
      for (let j = 0; j < 2; j++) {
        let v = new Path2D()
        v.moveTo(-294, -44)
        for (let x = -294; x <= 294; x += 3) {
          let y = -52 - abs(x) * 0.054 - 8 * sin(0.045 * x + j * 2) - 3 * cos(x * 0.082) + rand(-2, 2) + j * 5
          v.lineTo(x, y)
          if (x % 6 === 0) line(x, y, x - 5, y + 6, mist, 0.6)
        }
        v.lineTo(294, -44)
        path(v, null, mist, 0.86)
      }
    })
    for (let j of [-1, 1]) {
      let x = -183 + j * 161
      path(`M-183 -140 L${x} -158 L${x} -130Z`, grad(-183, 0, x, 0, '#fff2badd', '#e2bc6200'))
      line(-183, -140, x, -158, gold, 0.85)
      line(-183, -138, x, -130, gold, 0.56)
    }
    for (let i = 0; i < 8; i++) {
      let x = rand(-142, 120)
      gull(x, rand(-119, -76), rand(0.37, 0.88))
    }
    line(-290, -49, 290, -49, sea, 1.1)
    for (let i = 0; i < 345; i++) {
      let y = rand(-48, -6),
        x = rand(-300, 300)
      line(x, y, x + rand(1, 27), y + rand(-0.8, 0.8), i % 3 ? sea : ink, rand(0.45, 1.3))
    }
    at(165, -48, 0.88, 0.88, ship)
    at(-183, -49, 0.94, 0.94, beacon)
    const rock =
      'M-305 -76 L-281 -69 L-268 -79 L-244 -68 L-232 -66 L-221 -56 L-202 -52 L-187 -56 L-167 -54 L-154 -40 L-128 -37 L-119 -28 L-94 -22 L-78 -9 L-302 9Z'
    path(rock, ink, deep, 1.6)
    clip(rock, () => {
      for (let i = 0; i < 190; i++) {
        let x = rand(-291, -85),
          y = rand(-77, -5)
        path(`M${x} ${y} l7 -6 9 2 -5 1`, null, i % 3 ? mist : cream, rand(0.57, 1.55))
      }
    })
    for (let i = 0; i < 10; i++) {
      let x = -174 + i * 7,
        y = -51 + i * 3.65
      line(x, y, x + 9, y, cream, 1.9)
      line(x + 9, y, x + 9, y + 3.2, cream, 0.85)
    }
    // Copperplate swell lines and curling foam
    for (let i = 0; i < 12; i++) {
      let v = new Path2D()
      for (let x = -300; x <= 300; x += 2) {
        let y = -16 + i * 1.65 + sin(x * 0.066 + i * 0.17) * 4 + sin(x * 0.113) * 2
        x === -300 ? v.moveTo(x, y) : v.lineTo(x, y)
      }
      path(v, null, cream, 2.3)
      path(v, null, i % 3 ? sea : ink, i % 3 ? 0.83 : 1.5)
    }
    for (let x of [-244, -83, 52, 237])
      at(x, -8, 1, 0.88, () => {
        path(
          'M-39 3 Q-18 0 -8 -16 Q6 -35 21 -20 Q23 -15 16 -13 Q18 -24 9 -19 Q4 -12 27 -1 L42 6Z',
          ink,
          cream,
          1.8,
        )
        for (let i = 0; i < 5; i++)
          path(`M${-34 + i * 6} 3 Q${-14 + i * 3} -9 0 -18 Q0 -6 ${9 + i * 5} 1`, null, cream, 0.94)
        for (let i = 0; i < 18; i++) dot(rand(-8, 19), rand(-29, -21), rand(0.38, 1.38), sea)
      })
    g.restore()
  }
  function corner() {
    let gold = foil(52)
    path('M0 68 V22 Q22 22 22 0 H68 M5 55 V28 Q28 26 28 5 H55', null, sea, 1.3)
    path('M0 0 H18 Q16 16 0 18Z', ink)
    for (let i = 1; i < 6; i++) line(1, 1, 16 * sin(i * 0.26), 16 * cos(i * 0.26), gold, 0.9)
    star(15, 15, 5, brass)
    for (let i = 0; i < 2; i++) {
      g.save()
      if (i) g.transform(0, 1, 1, 0, 0, 0)
      path('M18 24 C47 -4 64 24 44 19 Q37 17 41 12 Q40 18 48 15 Q47 6 27 18 Q19 25 18 24', sea)
      path('M49 8 Q64 4 78 12 Q61 15 49 8Z', gold)
      dot(83, 12, 1.35, sea)
      g.restore()
    }
  }
  function frame(w, h) {
    let x = w / 2 - 16,
      c = foil(x)
    g.strokeStyle = sea
    g.lineWidth = 1.38
    g.strokeRect(-x, 16, x * 2, h - 32)
    g.strokeStyle = c
    g.lineWidth = 1.2
    g.strokeRect(-x + 4, 20, x * 2 - 8, h - 40)
    mirror(() => {
      at(-x, 16, 1, 1, corner)
      at(-x, h - 16, 1, -1, corner)
    })
  }
  function signature() {
    // 林屿 — independent, pressure-tapered ink strokes and a vermilion chop.
    const marks = [
      'M1 19 Q14 14 25 12 L28 14 Q19 17 4 22Z',
      'M10 3 Q19 3 17 8 L14 45 Q12 53 10 44 Q14 15 10 3',
      'M13 17 Q11 28 -3 38 Q7 35 16 21Z',
      'M15 21 Q29 26 23 31Z',
      'M21 18 Q32 14 49 10 L54 13 L25 20Z',
      'M33 0 Q40 1 39 6 L36 45 Q34 52 32 44 Q35 14 33 0',
      'M34 16 Q30 30 18 39 Q31 32 37 20Z',
      'M37 17 Q47 33 61 36 L51 39 Q45 38 37 21Z',
      'M71 4 Q78 4 76 10 L73 33 L70 34Z',
      'M62 16 Q66 17 65 24 L64 34 L80 27 L81 19 Q86 19 81 36 L79 31 Q68 35 62 41 Q59 39 61 32Z',
      'M90 2 L95 4 L93 11 Q104 7 110 9 L112 11 Q101 12 92 15 L89 21 Q110 16 113 20 Q109 45 100 49 L94 39 L101 43 Q106 34 108 22 Q95 22 87 26 L84 24 Q90 13 90 2',
      'M83 33 Q88 30 101 29 L101 31 Q87 35 84 36Z',
    ]
    marks.forEach((p) => path(p, deep, ink, 0.53))
    at(
      130,
      22,
      1,
      1,
      () => {
        g.strokeStyle = '#a64832'
        g.lineWidth = 1.9
        g.strokeRect(0, 0, 19, 22)
        path('M3 6 H9 M6 3 V18 M3 16 L6 9 L9 16 M11 5 H16 V11 H12 V15 H16 V19 H11', null, '#a64832', 1.55)
      },
      0.04,
    )
  }
  // Relief: rasterise the die, diffuse its height at two scales, then light the
  // wax from the derivatives of the combined press, spill and bead heights.
  function wax() {
    const d = 3,
      W = 184,
      N = W * d
    const die = surface(
      W,
      W,
      () => {
        g.translate(0, 92)
        const f = 'white'
        oval(0, 0, 47, 47, null, f, 2.25)
        oval(0, 0, 41.7, 41.7, null, f, 1.2)
        for (let i = 0; i < 48; i++) {
          let a = (i * TAU) / 48
          dot(44.5 * cos(a), 44.5 * sin(a), 1.07, f)
        }
        mirror(() => {
          path('M9 31 Q34 24 33 -7', null, f, 1.65)
          for (let i = 0; i < 6; i++) {
            let a = 0.05 + i * 0.2
            at(
              33 * cos(a),
              -4 + 35 * sin(a),
              1,
              1,
              () => path('M0 0 Q-8 -4 -6 -10 Q0 -7 0 0 Q0 -8 5 -11 Q6 -5 0 0', f),
              a,
            )
          }
          star(26, -18, 5, f)
        })
        at(
          0,
          0,
          1,
          1,
          () => {
            path(
              'M0 -4 C-6 -4 -9 -9 -7 -12 C-23 -11 -21 -30 -9 -27 C-7 -39 8 -39 9 -27 C23 -29 21 -11 7 -12 C9 -8 5 -4 0 -4Z',
              null,
              f,
              3.7,
            )
            star(0, -20, 8, f)
            line(0, -4, 0, 33, f, 4.6)
            path('M2 19 H12 V24 H7 V28 H12 V32 H1Z', f)
            line(-5, 0, 5, 0, f, 3.2)
            line(-4, 5, 4, 5, f, 2.5)
          },
          0.16,
        )
      },
      d,
    )
    const pix = die.getContext('2d').getImageData(0, 0, N, N).data
    let mask = new Float32Array(N * N),
      h = new Float32Array(N * N),
      a = new Float32Array(N * N),
      oc = new Float32Array(N * N)
    for (let i = 0; i < mask.length; i++) mask[i] = pix[4 * i + 3] / 255
    function blur(arr, r) {
      let tmp = new Float32Array(N * N),
        out = new Float32Array(N * N)
      for (let y = r; y < N - r; y++)
        for (let x = r; x < N - r; x++) {
          let i = y * N + x
          for (let j = -r; j <= r; j++) tmp[i] += arr[i + j] / (2 * r + 1)
        }
      for (let y = r; y < N - r; y++)
        for (let x = r; x < N - r; x++) {
          let i = y * N + x
          for (let j = -r; j <= r; j++) out[i] += tmp[i + j * N] / (2 * r + 1)
        }
      return out
    }
    const beads = [
      [-57, 45, 9],
      [51, -50, 6],
      [61, 36, 12],
      [-63, -32, 6],
      [-76, 16, 4.2],
      [72, 42, 3],
      [79, 37, 1.6],
      [-66, -48, 2.5],
    ]
    let fine = blur(mask, 2),
      soft = blur(fine, 4)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = j * N + i,
          x = i / d - 92,
          y = j / d - 92,
          t = Math.atan2(y, x),
          r = Math.hypot(x, y),
          q = Math.hypot(x + 1.7, y - 1) + 0.32 * cos(7 * t)
        let edge =
          71 +
          3.1 * sin(3 * t + 0.2) +
          3.6 * cos(5 * t + 0.8) +
          2.4 * sin(8 * t) +
          1.4 * cos(12 * t) +
          0.88 * sin(19 * t) +
          0.51 * sin(33 * t) -
          r
        // 距边缘八个单位后高度已饱和；仅在蜡滴的包围盒内计算其曲面。
        if (edge < 8) {
          for (const bead of beads) {
            const dx = x - bead[0], dy = y - bead[1], radius = bead[2]
            if (abs(dx) < radius && abs(dy) < radius) edge = max(edge, radius - Math.hypot(dx, dy))
          }
        }
        if (edge <= 0) continue
        a[k] = sat(edge * d)
        let rim = S(50, 59, q),
          lip = exp(-((q - 57) * (q - 57)) / 16),
          inside = exp(-((q - 50) * (q - 50)) / 3),
          m = soft[k] * 1.6 + fine[k] * 0.68
        h[k] =
          sqrt(sat(edge / 8)) *
            (5.1 +
              rim * (3.4 + sin(6 * t) + 0.9 * sin(3 * t) + 0.27 * cos(17 * t)) +
              lip * 1.4 -
              inside * 0.91 +
              1.4 * S(72, 59, r)) +
          m +
          0.11 * sin(x * 0.6 + y * 0.37) +
          0.06 * sin(y * 0.76) +
          rand(-0.036, 0.036)
        oc[k] =
          0.98 -
          0.32 * inside -
          0.26 * (1 - S(0, 4, edge)) -
          0.35 * max(0, soft[k] - fine[k]) +
          0.06 * sin(x * 0.14 + y * 0.19) +
          0.04 * sin(x * 0.55 - y * 0.28)
      }
    return surface(
      W,
      W,
      () => {
        let im = g.createImageData(N, N),
          b = im.data
        for (let k = N + 1; k < h.length - N - 1; k++) {
          if (!a[k]) continue
          let x = (h[k - 1] - h[k + 1]) * d * 0.5,
            y = (h[k - N] - h[k + N]) * d * 0.5,
            z = 1 / sqrt(x * x + y * y + 1),
            l = max(0, (0.71 - 0.48 * x - 0.56 * y) * z),
            v = max(0, (0.904 - 0.264 * x - 0.336 * y) * z),
            shine = pow(v, 46) * 78 + pow(v, 158) * 104,
            red = (61 + 110 * l) * oc[k] + 8 * soft[k],
            ref = pow(max(0, (0.8 * x + 0.6 * y) * z), 4) * 40
          b[4 * k] = red + shine + ref
          b[4 * k + 1] = 5 + 21 * l * l * oc[k] + shine * 0.79 + ref * 0.43
          b[4 * k + 2] = 14 + 16 * l * oc[k] + shine * 0.61 + ref * 0.24
          b[4 * k + 3] = 255 * a[k]
        }
        g.putImageData(im, 0, 0)
      },
      d,
    )
  }
  function lining() {
    rect(-330, 0, 660, 402, grad(0, 0, 80, 260, '#10363a', '#216061', '#123d42', '#092d30'))
    alpha(0.58, () => {
      for (let j = 0; j < 15; j++)
        for (let i = -12; i <= 12; i++) {
          at(i * 30 + (j % 2) * 15, 30 * j, 1, 1, () => {
            path('M-15 0 Q-6 -1 0 -15 Q6 -1 15 0 Q5 2 0 15 Q-5 2 -15 0Z', null, '#d9bb75', 0.76)
            star(0, 0, 5, '#e8c986')
            dot(0, 15, 1.5, '#e0ba79')
          })
        }
    })
  }
  function drawSignature() {
    if (fields[2] === '林屿') at(73, 567, 1.08, 1.08, signature, -0.066)
    else
      at(
        215,
        604,
        1,
        1,
        () => {
          g.font = '42px KaiTi, STKaiti, serif'
          g.textAlign = 'right'
          g.fillStyle = ink
          g.fillText(fields[2] || '', 0, 0, 360)
        },
        -0.066,
      )
  }
  function dropTemp(canvas) {
    if (canvas) {
      canvas.width = 1
      canvas.height = 1
    }
  }
  function engrave(mode = 'full') {
    seed = 1837
    const tex = cotton(),
      env = deck(648, 396),
      leaf = deck(600, 792)
    const flap =
      'M-324 0 H324 C295 43 256 71 201 106 C141 144 124 172 73 193 C43 206 34 231 0 234 C-34 231 -43 206 -73 193 C-124 172 -141 144 -201 106 C-256 71 -295 43 -324 0Z'
    const buildFace = () => surface(608, 798, () => {
      g.translate(0, 3)
      clip(leaf, () => {
        stock(tex, 0, 796, grad(-298, 0, 300, 22, '#bd914025', '#fffdee3b', '#fffdf330', '#fffee334', '#bd914021'))
        frame(600, 792)
        at(0, 143, 1.25, 1.25, crest)
        mirror(() => {
          line(28, 223, 154, 223, foil(170), 0.95)
          star(21, 223, 4, brass)
          dot(158, 223, 1.4, sea)
        })
        star(0, 223, 7, sea)
        for (let i = 0; i < 3; i++) line(-220, 353 + i * 73, 220, 353 + i * 73, '#92734349', 0.96)
        at(0, 763, 0.919, 0.99, coast)
        for (let y of [264, 528]) {
          rect(
            -303,
            y - 24,
            606,
            49,
            grad(0, y - 24, 0, y + 25, '#80501500', '#9163290e', '#86562521', '#fffcee63', '#fffcee00'),
          )
          line(-300, y - 0.55, 300, y - 0.55, '#8e6a3c52', 1.07)
          line(-300, y + 1, 300, y + 1, '#ffffeff2', 1.23)
          for (let i = 0; i < 190; i++) {
            let x = rand(-300, 296)
            line(x, y + rand(-1, 1), x + rand(1, 6), y + rand(-1, 1), '#a180572c', 0.63)
          }
        }
      })
      path(leaf, null, '#957a4e8c', 1)
    })
    if (mode === 'open') {
      const face = buildFace()
      dropTemp(tex)
      return { face }
    }
    const seal = wax()
    const liningPlate = surface(664, 410, () => {
      clip(env, () => {
        lining()
        rect(-325, 0, 650, 60, grad(0, 0, 0, 60, '#061e27bb', '#0000'))
        line(-320, 3, 320, 3, brass, 1.5)
      })
      path(env, null, '#8e7957', 1)
    })
    const front = surface(660, 405, () => {
      clip(env, () => {
        mirror(() => {
          const side = 'M-326 -2 Q-240 67 -97 143 L42 230 L-211 400 H-326Z'
          shadow(6, 2, 0.36, () => path(side, cream))
          clip(side, () => {
            stock(tex, 0, 401, grad(-320, 210, -193, 80, '#dbc39344', '#a3743030', '#52331455'), 230)
            line(-309, 32, -309, 377, sea, 1.4)
            line(-305, 37, -305, 378, brass, 0.84)
            for (let i = 0; i < 19; i++) {
              dot(-299, 72 + i * 14, 1, sea)
            }
            star(-300, 56, 6, brass)
          })
          path(side, null, '#a0916d', 0.83)
        })
        const pocket =
          'M-328 398 C-279 354 -196 226 -91 175 Q0 128 91 175 C196 226 279 354 328 398 L328 405 H-328Z'
        shadow(10, -3, 0.32, () => path(pocket, cream))
        clip(pocket, () => {
          stock(tex, 0, 402, grad(0, 170, 21, 403, '#7b4f2525', '#fffdeb34', '#d8b4731a'), 62)
          at(0, 379, 1, 1, coast)
          path(pocket, null, '#fff9e8', 3)
          at(0, 7, 1, 1, () => path(pocket, null, '#9e805180', 1.1))
          line(-305, 384, 305, 384, ink, 1.5)
          line(-302, 388, 302, 388, foil(299), 1.1)
          mirror(() => {
            at(-310, 383, 0.78, -0.78, corner)
          })
        })
        path(env, null, '#846238', 1.7)
      })
    })
    const lid = surface(660, 316, () => {
      clip(flap, () => {
        stock(tex, 0, 242, grad(0, 0, 35, 233, '#fffeee80', '#fffde532', '#e0bb7925', '#9365293b'), 410)
        path(flap, null, sea, 3.4)
        at(0, 5, 0.951, 0.926, () => path(flap, null, foil(288), 2.7))
        at(0, 10, 0.908, 0.876, () => path(flap, null, sea, 1.55))
        mirror(() => {
          for (let i = 0; i < 23; i++) {
            let u = i / 22
            dot(-261 + 144 * u, 30 + 106 * u + 3 * sin(u * 6), 1.05, brass)
          }
          at(-223, 34, 0.83, 0.83, () => {
            path('M-28 1 Q-10 -6 9 3 Q26 14 16 21 Q5 24 4 13 Q15 18 12 11 Q5 3 -28 1', sea)
            path('M-19 -4 Q0 -16 31 3 Q9 -4 -19 -4', brass)
          })
        })
        at(0, 94, 0.91, 0.91, crest)
      })
      path(flap, null, '#8d7149', 1.1)
      shadow(10, 7, 0.46, () => shadow(3, 2, 0.55, () => put(seal, 0, 124), 1), 4)
    })
    // 背板与投影一起移动，展开时只改变位置、倾角与透明度。
    const back = surface(744, 490, () => {
      g.translate(0, 40)
      shadow(19, 12, 0.22, () => rect(-322, 1, 644, 394, '#ad9269'), 4)
      shadow(4, 3, 0.28, () => put(liningPlate))
    })
    // 折叠时的蜡封在后台一次合成，滚动进入视口只复制成图。
    const closed = surface(720, 476, () => {
      at(0, 32, 1, 1, () => {
        put(back, 0, -40)
        put(front)
        shadow(9, 6, 0.36, () => put(lid))
      }, -0.014)
    })
    if (mode === 'closed') {
      dropTemp(tex); dropTemp(seal); dropTemp(liningPlate); dropTemp(front); dropTemp(lid); dropTemp(back)
      return { closed }
    }
    const liner = surface(660, 316, () => {
      clip(flap, () => {
        lining()
        path(flap, null, '#dcbc76', 6)
        at(0, 6, 0.94, 0.9, () => path(flap, null, '#e6c581', 1.3))
        rect(-325, 0, 650, 52, grad(0, 0, 0, 52, '#04242bee', '#001e2100'))
      })
      // A glimpse of the underside of the wax below the flap.
      g.save()
      g.globalCompositeOperation = 'destination-over'
      oval(0, 215, 68, 70, '#67151a')
      g.restore()
    })
    const face = buildFace()
    const verso = surface(608, 798, () => {
      g.translate(0, 3)
      clip(leaf, () => {
        stock(tex, 0, 795, grad(0, 0, 0, 792, '#b4955c33', '#fffbdd22', '#dcc58e45'))
        frame(600, 792)
        at(0, 134, 1, -1, () => {
          oval(0, 0, 40, 40, null, foil(52), 1.3)
          oval(0, 0, 36, 36, null, brass, 0.74)
          star(0, 0, 29, ink)
          star(0, 0, 17, foil(15))
          mirror(() => {
            line(56, 0, 187, 0, brass, 0.87)
            star(49, 0, 6, sea)
            dot(192, 0, 1.7, brass)
          })
        })
        at(0, 652, 0.74, -0.74, crest)
      })
      path(leaf, null, '#806442a8', 1)
    })
    dropTemp(tex); dropTemp(seal); dropTemp(liningPlate)
    return { back, front, lid, liner, face, verso, closed }
  }
  // 预制信封已有蜡封，静止图和弯折用的封舌须在相同坐标覆盖。
  function drawSeal() {
    g.drawImage(artwork, -103, 113, 206, 206)
  }
  let art, initialArt, customTexture = null
  const restTag = block.image?.src || ''
  // Hinge integrator. Walk material distance, not screen distance: every step
  // advances by ds along a unit tangent in the (vertical, depth) section.
  // A distributed turn at the spine and a small travelling bow at the tip.
  function profile(len, angle, width, dir, flex) {
    let y = 0,
      z = 0,
      rows = [{ s: 0, y: 0, z: 0, k: 1 }],
      s = 0
    while (s < len) {
      let step = min(len - s, s < width ? 1 : 4),
        u = s + step * 0.5,
        theta = angle * sat(u / width) + flex * sin(angle) * sin((PI * u) / len)
      y += step * cos(theta)
      z += step * sin(theta)
      s += step
      let k = 1 + z / 2050
      rows.push({ s, y: dir * y * k - 0.055 * z, z, k })
    }
    return rows
  }
  // Reproject cached two-sided engravings in strips; the outward face is
  // selected independently for every strip, including the rolling knuckle.
  function bend(buf, front, reverse, sy, dir, rows, shade) {
    let save = g
    g = buf.getContext('2d')
    g.clearRect(-400, 0, 800, 760)
    g.save()
    g.translate(0, 370)
    for (let i = 1; i < rows.length; i++) {
      let a = rows[i - 1],
        b = rows[i],
        dy = b.y - a.y
      if (abs(dy) < 0.015) continue
      let im = dy * dir > 0 ? front : reverse,
        k = (a.k + b.k) / 2,
        w = im.w * k,
        sh = b.s - a.s,
        top = sy + (dir > 0 ? a.s : -b.s),
        yy = dir > 0 ? a.y : b.y,
        hh = dir * dy
      g.save()
      g.translate(0, yy)
      if (hh < 0) g.scale(1, -1)
      g.drawImage(im, 0, top * im.d, im.width, sh * im.d, -w / 2, -0.26, w, abs(hh) + 0.56)
      g.restore()
    }
    g.globalCompositeOperation = 'source-atop'
    let end = rows[rows.length - 1].y
    if (shade > 0.001)
      rect(
        -400,
        -370,
        800,
        760,
        grad(
          0,
          0,
          0,
          end || 1,
          `rgba(48,24,7,${shade * 0.45})`,
          `rgba(59,30,6,${shade * 0.17})`,
          `rgba(250,234,196,${shade * 0.22})`,
        ),
      )
    rect(-400, -10, 800, 20, grad(0, -10, 0, 10, '#71431400', '#6a3a121a', '#fff7d670', '#72421c23', '#72421c00'))
    g.restore()
    g = save
  }
  class MistLetter {
    constructor() {
      const root = host.attachShadow({ mode: 'open' })
      root.innerHTML = `<style>
 :host{display:block;position:relative;max-width:490px;width:100%;margin:1.1em auto .9em;isolation:isolate;color:var(--sea,#193f49);font-family:Harbor,'Songti SC',STSong,SimSun,serif;line-height:1.4;text-align:initial;overflow-anchor:none;-webkit-text-size-adjust:100%}
 *,*::before,*::after{box-sizing:border-box}
 .piece{position:relative;container-type:inline-size;width:100%}
 .stage{position:relative;width:100%;aspect-ratio:720/474;overflow:hidden;overflow:clip}
 canvas{position:absolute;inset:0 auto auto 0;display:block;width:100%;height:auto;pointer-events:none}
 .letter{position:absolute;inset:0;pointer-events:none;color:#172f32;mix-blend-mode:multiply}
 .letter[hidden]{display:none}
 .words{position:absolute;left:19.4%;top:36.7%;width:67%;margin:0;padding:0;border:none;background:none;text-indent:0;text-align:left;font:400 20px/1.94 'Kaiti SC',STKaiti,KaiTi,'BiauKai',Harbor,'Songti SC',STSong,SimSun,serif;font-size:5.72cqw;line-height:11.15cqw;letter-spacing:.068em;white-space:nowrap;transform:rotate(-.48deg);transform-origin:center;user-select:text;-webkit-user-select:text}
 .ready .words{pointer-events:auto}
 .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
 button{display:flex;align-items:center;justify-content:center;gap:min(2cqw,13px);min-height:46px;margin:-3px auto 0;padding:6px 12px;border:none;background:none;box-shadow:none;cursor:pointer;color:var(--red,#8e402e);font:inherit;font-size:clamp(14px,3.55cqw,16px);line-height:1.5;letter-spacing:.15em;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
 button[aria-expanded=false]::before{content:'';position:absolute;inset:0 2% 44px;cursor:pointer}
 button:focus-visible{outline:2px solid currentColor;outline-offset:2px;border-radius:3px}
 button svg{display:block;width:min(8cqw,45px);height:14px;color:currentColor;opacity:.78;flex-shrink:0}
 button svg:last-child{transform:scaleX(-1)}button span{border-bottom:1px solid transparent;overflow-wrap:anywhere;text-wrap:balance}
 @media(hover:hover){button:hover span{border-color:currentColor}button:hover svg{opacity:1}}
 button:active span{opacity:.65}
 .gleam{position:absolute;pointer-events:none;width:21%;aspect-ratio:1;left:39.5%;top:36.4%;border-radius:50%;background:radial-gradient(ellipse at 34% 23%,#ffe5b744,transparent 58%);mix-blend-mode:screen;opacity:0;transition:opacity .28s ease}
 @media(hover:hover){.piece.rest:has(button:hover) .gleam{opacity:.78}}
 @media(prefers-reduced-motion:reduce){.gleam{transition:none}}
 @media(max-width:330px){button{gap:7px}button svg{width:6cqw}}
 </style>
 <div class="piece rest" role="group" aria-label="雾港私人火漆信笺">
 <div class="stage"><canvas width="1" height="1" aria-hidden="true"></canvas><div class="gleam"></div>
 <div class="letter" id="note" hidden><p class="words"></p></div></div>
 <button type="button" aria-expanded="false" aria-controls="note"><span>轻触火漆启信</span></button><span class="sr live" role="status" aria-atomic="true"></span>
 </div>`
      const $ = (s) => root.querySelector(s)
      this.piece = $('.piece')
      this.stage = $('.stage')
      this.note = $('#note')
      this.word = $('.words')
      if (recycled) $('canvas').replaceWith(recycled)
      this.canvas = $('canvas')
      this.btn = $('button')
      this.caption = $('button span')
      this.live = $('.live')
      const ornament = `<svg viewBox="0 0 58 16" fill="none" aria-hidden="true"><path d="M1 8H46 M14 8Q25 8 34 4Q42 0 42 5Q42 7 39 6 M23 8Q33 13 40 11" stroke="currentColor" stroke-width=".9"/><path d="M44 8Q50 7 51 2Q52 7 58 8Q52 9 51 14Q50 9 44 8Z" fill="currentColor"/></svg>`
      this.btn.insertAdjacentHTML('afterbegin', ornament)
      this.btn.insertAdjacentHTML('beforeend', ornament)
      this.p = this.goal = +(progress.get() === 'read')
      this.piece.setAttribute('aria-label', fields[0])
      this.btn.title = fields[0]
      const parts = fields[1].split(/(?<=[，。！？；])/u).filter(Boolean)
      this.word.textContent =
        parts.length <= 3 && parts.every((x) => [...x].length <= 10) ? parts.join('\n') : fields[1]
      this.word.style.cssText =
        'white-space:pre-wrap;overflow-wrap:anywhere;max-height:33.45cqw;overflow:auto;scrollbar-width:thin'
      if ([...fields[1]].length > 30) this.word.style.cssText += ';font-size:4.3cqw;line-height:7.4cqw'
      const sign = document.createElement('span')
      sign.className = 'sr'
      sign.textContent = '署名：' + fields[2]
      this.word.append(sign)
      this.btn.setAttribute('aria-expanded', String(!!this.goal))
      this.caption.textContent = this.goal ? '收起信笺' : fields[0] + ' · 轻触火漆启信'
      this.motion = motionPreference()
      this.btn.addEventListener('click', () => this.toggle(!this.goal))
      root.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.goal) {
          e.preventDefault()
          this.toggle(false)
          this.btn.focus({ preventScroll: true })
        }
      })
      this.tick = this.tick.bind(this)
      this.reduce = () => {
        if (this.motion.matches) this.finish()
      }
    }
    connectedCallback() {
      initialArt = prepared || engrave(this.goal ? 'open' : 'closed')
      art = { ...initialArt }
      if (!this.ctx) {
        this.ctx = this.canvas.getContext('2d')
      }
      this.motion.addEventListener?.('change', this.reduce)
      const d = this.restScale(initialWidth)
      if (!this.goal && art.closed && !block.image?.src) this.still = showStill(prepared || art, this.canvas, 720 * d, 476 * d, restTag)
      this.finish(initialWidth, !this.still && (!recycled || this.goal !== 0 || recycled.d !== d))
      if (shared && !this.still && !this.goal && art.closed && !block.image?.src) cacheStill(prepared || art, this.canvas, restTag)
      if (block.image?.src) {
        loadTextureImage(block.image.src).then(img => {
          if (!img || this.disposed) return
          customTexture = img
          if (this.p === this.goal) this.finish(undefined, true)
        })
      }
      if (typeof ResizeObserver === 'function') {
        this.resize = new ResizeObserver(([entry]) => {
          const width = entry.contentRect.width
          if (!width || this.p !== this.goal) return
          if (this.still ? this.still.naturalWidth !== 720 * this.restScale(width) : this.canvas.d !== this.restScale(width)) {
            this.finish(width)
          }
        })
        this.resize.observe(this.stage)
      }
    }
    restCanvas() {
      if (this.still) return null
      return !this.p && !this.goal ? this.canvas : null
    }
    disconnectedCallback(keepCanvas) {
      this.disposed = true
      frames.cancelAnimationFrame(this.raf)
      this.resize?.disconnect()
      if (!keepCanvas) this.canvas.width = 1
      this.motion.removeEventListener?.('change', this.reduce)
      this.dropAnimBuffers()
    }
    dropAnimBuffers() {
      if (this.sealedLid) {
        this.sealedLid.width = 1
        this.sealedLid = null
      }
      if (this.buf) {
        this.buf.width = 1
        this.buf = null
      }
      if (this.signed) {
        this.signed.width = 1
        this.signed = null
      }
    }
    // 静止帧覆盖屏幕物理像素，向上取整到四分之一级，不超过当前印版倍率。
    restScale(width = this.stage.clientWidth || 490) {
      return min(baseScale, max(1, Math.ceil(width * (window.devicePixelRatio || 1) / 180) / 4))
    }
    resolution(d, height = 944) {
      if (this.still) {
        this.still.replaceWith(this.canvas)
        this.still = null
      }
      if (this.canvas.d === d && this.canvas.height === height * d) return
      this.canvas.d = d
      this.canvas.width = 720 * d
      this.canvas.height = height * d
      this.ctx.setTransform(d, 0, 0, d, 360 * d, 0)
    }
    ensurePart(need, done) {
      if ((need === 'closed' && art.closed) || (need === 'open' && art.face) || (need === 'full' && art.back && art.face && art.verso)) {
        done()
        return
      }
      if (requestPart) {
        requestPart(need, plates => {
          Object.assign(art, plates)
          done()
        }, () => {
          Object.assign(art, engrave(need))
          done()
        })
      } else {
        Object.assign(art, engrave(need))
        done()
      }
    }
    trimAfterSettle() {
      this.dropAnimBuffers()
      if (!releasePart) return
      // full 也包含 closed 和 face，释放前换回挂载时持有的位图。
      art = { ...initialArt }
      releasePart('full')
      releasePart('closed')
      releasePart('open')
    }
    toggle(v) {
      this.goal = +v
      progress.set(v ? 'read' : '')
      this.btn.setAttribute('aria-expanded', String(v))
      this.caption.textContent = v ? '收起信笺' : fields[0] + ' · 轻触火漆启信'
      this.live.textContent = ''
      this.piece.classList.remove('rest', 'ready')
      this.note.setAttribute('aria-hidden', 'true')
      frames.cancelAnimationFrame(this.raf)
      if (this.motion.matches) {
        const need = v ? 'open' : 'closed'
        this.p = this.goal
        // 同步更新正文可见性，避免等待异步制版期间出现状态延迟。
        this.note.hidden = !this.goal
        if (this.goal) this.stage.style.aspectRatio = '720 / 944'
        if ((need === 'open' && art.face) || (need === 'closed' && art.closed)) {
          this.finish()
        } else {
          this.piece.classList.toggle('rest', !this.goal)
          this.piece.classList.toggle('ready', !!this.goal)
          this.note.removeAttribute('aria-hidden')
          this.live.textContent = this.goal ? fields.join('，') : ''
          this.ensurePart(need, () => {
            if (this.goal === +v) this.finish()
          })
        }
        return
      }
      this.ensurePart('full', () => {
        if (this.goal !== +v) return
        this.resolution(this.stage.clientWidth > 380 ? 0.875 : 0.75)
        this.last = performance.now()
        this.raf = frames.requestAnimationFrame(this.tick)
      })
    }
    tick(now) {
      const dt = max(0, now - this.last)
      this.last = now
      this.p = sat(this.p + (this.goal ? dt / 2380 : -dt / 1980))
      if (this.p === this.goal) return this.finish()
      this.paint()
      this.raf = frames.requestAnimationFrame(this.tick)
    }
    finish(width, repaint = true) {
      frames.cancelAnimationFrame(this.raf)
      this.p = this.goal
      if (repaint) {
        const need = this.goal ? 'open' : 'closed'
        if ((need === 'open' && !art.face) || (need === 'closed' && !art.closed)) {
          this.note.hidden = !this.goal
          this.ensurePart(need, () => {
            if (this.p === this.goal) this.finish(width, true)
          })
          return
        }
        this.resolution(this.restScale(width), this.goal ? 944 : 476)
        this.paint()
      }
      this.piece.classList.toggle('rest', !this.goal)
      this.piece.classList.toggle('ready', !!this.goal)
      this.note.removeAttribute('aria-hidden')
      this.live.textContent = this.goal ? fields.join('，') : ''
      this.trimAfterSettle()
    }
    getSignedFace(baseFace) {
      if (!fields[2]) return baseFace
      if (!this.signed) {
        this.signed = surface(608, 798, () => {
          put(baseFace)
          g.translate(0, 3)
          drawSignature()
        }, baseFace.d || baseScale)
      }
      return this.signed
    }
    paintCustomTexture(x, y, w, h, alphaLevel = 0.3) {
      if (!customTexture) return
      g.save()
      g.beginPath()
      g.rect(x, y, w, h)
      g.clip()
      g.globalCompositeOperation = 'multiply'
      g.globalAlpha = alphaLevel
      drawCoverImage(g, customTexture, x, y, w, h, block.image?.focus)
      g.restore()
    }
    paint() {
      const p = this.p,
        { back, front, lid, liner, face: baseFace, verso } = art
      g = this.ctx
      g.clearRect(-360, 0, 720, 944)
      const H = 474 + 392 * S(0.015, 0.393, p) + 78 * S(0.44, 0.685, p)
      this.stage.style.aspectRatio = `720 / ${H}`
      if (p === 0) {
        if (art.closed) {
          put(art.closed)
          if (artwork) at(0, 32, 1, 1, drawSeal, -0.014)
          this.paintCustomTexture(-334, 24, 668, 420, 0.3)
        }
        this.note.hidden = true
        return
      }
      // 完全展开静止态仅依赖 1 张无字 face，落款直接叠画到显示画布（零额外离屏副本）。
      if (p === 1 && baseFace) {
        const fd = baseFace.d || baseScale
        at(0, 465.6, 1.1, 1.1, () => {
          const upper = profile(267, 0.054, 15, -1, 0.235),
            lower = profile(267, 0.039, 7, 1, 0.205)
          const up = upper[upper.length - 1],
            down = lower[lower.length - 1]
          const topY = -132 + min(0, up.y),
            bottomY = 132 + max(0, down.y)
          shadow(16, 8, 0.23, () => rect(-298, topY + 4, 596, bottomY - topY - 8, '#b59d72'), 3)
          shadow(3, 2, 0.27, () => rect(-299, topY + 4, 598, bottomY - topY - 8, '#ccbb97'))
          g.drawImage(baseFace, 0, 267 * fd, baseFace.width, 264 * fd, -304, -132, 608, 264)
          g.drawImage(baseFace, 0, 531 * fd, baseFace.width, 267 * fd, -304 * down.k, 132 - 0.25, 608 * down.k, abs(down.y) + 0.5)
          g.drawImage(baseFace, 0, 0, baseFace.width, 267 * fd, -304 * up.k, -132 + up.y, 608 * up.k, abs(up.y) + 0.5)
          if (customTexture) {
            g.save()
            g.beginPath()
            g.rect(-298, topY + 4, 596, bottomY - topY - 8)
            g.clip()
            g.globalCompositeOperation = 'multiply'
            g.globalAlpha = 0.22
            drawCoverImage(g, customTexture, -298, topY + 4, 596, bottomY - topY - 8, block.image?.focus)
            g.restore()
          }
          if (fields[2]) at(0, -396, 1, 1, drawSignature)
        }, 0)
        this.note.hidden = false
        this.word.style.clipPath = 'none'
        if (!CSS.supports('font-size', '1cqw')) this.word.style.fontSize = this.stage.clientWidth * 0.0572 + 'px'
        return
      }
      if (!back || !front || !lid || !liner || !baseFace || !verso) return
      if (artwork && !this.sealedLid) {
        this.sealedLid = surface(660, 316, () => {
          put(lid)
          drawSeal()
        }, lid.d)
      }
      const movingLid = this.sealedLid || lid
      const face = this.getSignedFace(baseFace)
      const fd = face.d || baseScale
      const pull = S(0.315, 0.523, p),
        drop = S(0.524, 0.69, p),
        rise = S(0.065, 0.32, p),
        flap = S(0.044, 0.32, p),
        vis = 1 - S(0.514, 0.666, p),
        move = S(0.52, 0.727, p)
      const ey = 32 + 252 * rise + 166 * pull + 80 * drop,
        center = mix(ey + 188, 237, pull) + 228.6 * move
      const scale = 1 + 0.1 * move,
        slant = -0.014 * (1 - rise) + 0.033 * pull - 0.02 * drop,
        tilt = slant * (1 - pull) - 0.032 * sin(PI * pull) + 0.014 * sin(PI * move)
      const topOpen = S(0.517, 0.754, p),
        bottomOpen = S(0.738, 0.978, p)
      const angleT = max(0.054, (1 - topOpen) * 3.093),
        angleB = max(0.039, (1 - bottomOpen) * 3.124)
      const buf = () => this.buf || (this.buf = surface(800, 760, () => {}, 1))
      let revealed = 0
      function envelope(fn) {
        alpha(vis, () => at(0, ey, 1, 1, fn, slant))
      }
      function drawLid() {
        if (flap === 0) {
          let press = sin(PI * sat(p / 0.044))
          at(0, 0, 1, 1 - 0.012 * press, () => shadow(9, 6 - press * 3, 0.36, () => put(movingLid)))
          return
        }
        const a = 3.116 * flap,
          rows = profile(313, a, 15, 1, 0.175)
        bend(buf(), movingLid, liner, 0, 1, rows, sin(a))
        shadow(5 + 13 * sin(a), 4 + 10 * sin(a), 0.32, () => put(buf(), 0, -370))
      }
      function letter() {
        at(
          0,
          center,
          scale,
          scale,
          () => {
            // The middle third stays in the plane. Upper and lower creases have
            // different take-up widths, so the outer fold nestles around the inner one.
            const upper = profile(267, angleT, 15, -1, 0.235),
              lower = profile(267, angleB, 7, 1, 0.205)
            const up = upper[upper.length - 1].y,
              down = lower[lower.length - 1].y
            revealed = 132 + down
            const topY = -132 + min(0, up),
              bottomY = 132 + max(0, down)
            shadow(
              16 + 6 * sin(PI * pull),
              8 + 7 * sin(PI * pull),
              0.23,
              () => rect(-298, topY + 4, 596, bottomY - topY - 8, '#b59d72'),
              3,
            )
            shadow(3, 2, 0.27, () => rect(-299, topY + 4, 598, bottomY - topY - 8, '#ccbb97'))
            g.drawImage(face, 0, 267 * fd, face.width, 264 * fd, -304, -132, 608, 264)
            function half(rows, angle, dir, hinge, sy) {
              const last = rows[rows.length - 1],
                folded = last.y * dir < 0
              if (folded) {
                let n = abs(last.y)
                const Y = hinge + last.y
                g.save()
                g.beginPath()
                g.rect(-300, -132, 600, 264)
                g.clip()
                let blur = 4 + last.z * 0.14
                rect(
                  -300,
                  Y - blur,
                  600,
                  2 * blur,
                  grad(0, Y - blur, 0, Y + blur, '#44250700', '#44250755', '#44250700'),
                )
                rect(-300, min(Y, hinge), 600, n, '#6139061d')
                g.restore()
              }
              if (angle < 0.08) {
                const k = last.k
                g.drawImage(
                  face,
                  0,
                  (dir < 0 ? 0 : 531) * fd,
                  face.width,
                  267 * fd,
                  -304 * k,
                  dir < 0 ? hinge + last.y : hinge - 0.25,
                  608 * k,
                  abs(last.y) + 0.5,
                )
                return
              }
              bend(buf(), face, verso, sy, dir, rows, sin(angle) * 0.94)
              put(buf(), 0, hinge - 370)
            }
            half(lower, angleB, 1, 132, 531)
            half(upper, angleT, -1, -132, 267)
          },
          tilt,
        )
      }
      if (vis > 0)
        envelope(() => {
          put(back, 0, -40)
          if (flap > 0.52) drawLid()
        })
      if (p > 0.043 && p < 0.523) letter()
      if (vis > 0)
        envelope(() => {
          put(front)
          if (flap <= 0.52) drawLid()
        })
      if (p >= 0.523) letter()
      this.note.hidden = p < 0.74
      if (p >= 0.74) {
        const edge = sat((465.6 + revealed * scale - 349) / 238)
        this.word.style.clipPath = edge >= 1 ? 'none' : `inset(0 0 ${(1 - edge) * 100}% 0)`
        if (!CSS.supports('font-size', '1cqw')) this.word.style.fontSize = this.stage.clientWidth * 0.0572 + 'px'
      }
    }
  }
  if (!host) return engrave(part)
  return new MistLetter()
}
