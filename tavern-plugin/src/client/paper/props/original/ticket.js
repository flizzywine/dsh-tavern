import { cacheStill, showStill } from './still.js'
import { paperNoise, paperSpeckle } from './grain.js'
import { motionPreference } from './motion.js'
import { drawCoverImage, loadTextureImage } from '../surface.js'

/* DSH Tavern · 纸上剧场 / 02  雾港夜航渡轮票
   Original penwork, engine turning, paper and tear renderer. No dependencies.
   All printing plates are shared; perforation, gesture and timing are per ticket. */
export function create(host, { frames = globalThis, prepared, block, progress, skin, surface, initialWidth, shared, scale = 2 }) {
  const fields = block.fields

  const W = 1024,
    H = 544,
    A = 750,
    B = W - A,
    VW = 1136,
    VH = 672,
    D = scale || 2,
    P = 10
  const restTag = JSON.stringify([fields.slice(0, 3), skin?.header, skin?.sub, skin?.stamp, block.image?.src || ''])
  let customTexture = null
  const { PI, sin, cos, abs, min, max, sqrt, exp, round, floor, hypot } = Math,
    T = PI * 2
  const clamp = (x) => max(0, min(1, x)),
    mix = (a, b, t) => a + (b - a) * t
  function smooth(a, b, x) {
    let k = clamp((x - a) / (b - a))
    return k * k * (3 - 2 * k)
  }
  let seed = 41729
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const R = (a, b) => mix(a, b, random())
  const navy = '#092f35',
    ink = '#103f42',
    teal = '#136060',
    blue = '#327775',
    pale = '#789986',
    gold = '#99703b',
    paper = '#f4e8c9',
    light = '#fff3d3',
    wine = '#932e28'
  const roman = 'Baskerville,"Bodoni MT","Times New Roman","Liberation Serif",serif',
    song = '"Songti SC","Noto Serif CJK SC","Source Han Serif SC","Songti TC",STSong,SimSun,"PMingLiU",serif'
  let g, plates
  function sheet(w, h, d = D) {
    let a = host ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
    a.width = round(w * d)
    a.height = round(h * d)
    return a
  }
  function make(w, h, fn, d = D) {
    let old = g,
      c = sheet(w, h, d)
    g = c.getContext('2d')
    g.scale(d, d)
    g.lineJoin = g.lineCap = 'round'
    fn()
    g = old
    return c
  }
  function local(x, y, a, fn, sx = 1, sy = 1) {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    g.scale(sx, sy)
    fn()
    g.restore()
  }
  function both(fn) {
    fn()
    local(0, 0, 0, fn, -1, 1)
  }
  function fade(n, fn) {
    g.save()
    g.globalAlpha *= clamp(n)
    fn()
    g.restore()
  }
  function grad(x, y, u, v, ...cs) {
    const m = g.createLinearGradient(x, y, u, v)
    cs.forEach((c, i) => m.addColorStop(i / (cs.length - 1), c))
    return m
  }
  function box(x, y, w, h, c) {
    g.fillStyle = c
    g.fillRect(x, y, w, h)
  }
  function pen(v, f, l, w = 1) {
    if (typeof v === 'string') v = new Path2D(v)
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
  function line(x, y, u, v, c = ink, w = 1) {
    g.strokeStyle = c
    g.lineWidth = w
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(u, v)
    g.stroke()
  }
  function oval(x, y, a, b, c, l, w = 1) {
    let p = new Path2D()
    p.ellipse(x, y, a, b, 0, 0, T)
    return pen(p, c, l, w)
  }
  function dot(x, y, r, c) {
    oval(x, y, r, r, c)
  }
  function clip(p, fn) {
    g.save()
    g.clip(typeof p === 'string' ? new Path2D(p) : p)
    fn()
    g.restore()
  }
  function curve(N, xy, c, w = 1, fill = null, closed = false) {
    let p = new Path2D()
    for (let i = 0; i <= N; i++) {
      let [x, y] = xy(i / N, i)
      if (i) p.lineTo(x, y)
      else p.moveTo(x, y)
    }
    if (closed) p.closePath()
    return pen(p, fill, c, w)
  }
  function star(x, y, r, c) {
    local(x, y, 0, () => pen('M0 -1 Q.09 -.12 .81 0 Q.09 .11 0 1 Q-.09 .11 -.81 0 Q-.09 -.12 0 -1Z', c), r, r)
  }
  // Optical centers, individually spaced sorts and a maximum measure for fallback faces.
  function type(s, x, y, size, c = ink, spacing = 0, weight = 600, limit = Infinity, font = '') {
    const cn = /[\u3000-\u9fff]/.test(s)
    g.save()
    g.font = `${weight} ${size}px ${font || (cn ? song : roman)}`
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
    g.fillStyle = c
    const ch = Array.from(s),
      m = ch.map((a) => g.measureText(a)),
      total = m.reduce((n, b) => n + b.width, 0) + spacing * (m.length - 1)
    let h = g.measureText(cn ? '雾港' : 'H0'),
      base = ((h.actualBoundingBoxAscent || size * 0.72) - (h.actualBoundingBoxDescent || 0)) / 2
    g.translate(x, y)
    g.scale(min(1, limit / total), 1)
    let left = -total / 2
    for (let i = 0; i < ch.length; i++) {
      g.fillText(ch[i], left, base)
      left += m[i].width + spacing
    }
    g.restore()
  }
  function arcText(s, r, mid, span, sz, c, reverse = false) {
    let a = Array.from(s)
    a.forEach((v, i) => {
      let t = mid + (i / (a.length - 1) - 0.5) * span * (reverse ? -1 : 1)
      local(r * sin(t), -r * cos(t), t + (reverse ? PI : 0), () => type(v, 0, 0, sz, c, 0, 700))
    })
  }
  function rosette(x, y, rx, ry, n, k, color, lw = 0.77, amp = 0.22, base = 0.76) {
    local(x, y, 0, () => {
      for (let j = 0; j < k; j++)
        curve(
          n * 22,
          (t) => {
            let a = t * T,
              v = a * n + (j * T) / k,
              u = base + amp * cos(v),
              b = a + 0.058 * sin(v)
            return [rx * u * cos(b), ry * u * sin(b)]
          },
          color,
          lw,
          null,
          true,
        )
    })
  }
  function braid(length, y, amp, pitch, col, k = 7, lw = 0.75) {
    for (let j = 0; j < k; j++)
      curve(
        Math.ceil(length / 1.6),
        (t) => {
          let a = (length * t * T) / pitch,
            b = a + (j * PI) / k
          return [length * t + amp * 0.68 * sin(2 * b) * sin(t * PI), y + amp * cos(a) * sin(b)]
        },
        col,
        lw,
      )
  }
  function flourish(x, y, scale, col) {
    local(
      x,
      y,
      0,
      () =>
        both(() => {
          pen(
            'M0 0 Q14 5 27 -3 C44 -16 52 -5 45 0 C39 4 37 -4 41 -4 Q42 1 45 -3 C46 -12 32 -6 28 -2 Q15 10 0 1Z',
            col,
          )
          pen(
            'M13 4 C33 -2 24 16 34 10 Q39 6 31 5 C45 1 40 16 31 13 C23 10 26 3 13 4 M32 2 Q53 2 64 -8 Q60 3 32 2 M44 4 Q53 10 70 2 Q64 12 44 4',
            col,
          )
          dot(69, -5, 1.7, col)
          line(70, 0, 86, 0, col, 0.9)
          star(0, 0, 7, col)
        }),
      scale,
      scale,
    )
  }
  function anchor(x, y, s, c) {
    local(
      x,
      y,
      0,
      () => {
        oval(0, -25, 5, 5, null, c, 2.8)
        line(0, -20, 0, 25, c, 4.3)
        line(-14, -13, 14, -13, c, 4)
        both(() => {
          dot(14, -13, 2.7, c)
          pen('M0 22 Q14 19 19 7 L13 8 L23 -4 L26 12 L22 9 Q19 21 0 29Z', c)
        })
        pen('M-10 -15 C-13 1 13 -4 9 10 Q7 17 -6 21', null, paper, 3.4)
        pen('M-10 -15 C-13 1 13 -4 9 10 Q7 17 -6 21', null, c, 1.8)
      },
      s,
      s,
    )
  }
  function medallion(x, y, r) {
    dot(x, y, r, ink)
    rosette(x, y, r - 1, r - 1, 12, 7, light, 0.55, 0.23, 0.73)
    dot(x, y, r * 0.49, paper)
    oval(x, y, r * 0.43, r * 0.43, null, ink, 1.25)
    star(x, y, r * 0.39, teal)
    dot(x, y, 2.1, light)
  }
  function frame(x, w) {
    const r = 34
    for (let i = 0; i < 4; i++)
      local(x + [0, w, w, 0][i], [0, 0, H, H][i], (i * PI) / 2, () => {
        let L = i % 2 ? H : w
        box(r, 15, L - 2 * r, 22, teal)
        line(r, 12, L - r, 12, ink, 1.15)
        line(r, 15, L - r, 15, ink, 2.35)
        line(r, 37, L - r, 37, ink, 2.5)
        line(r, 41, L - r, 41, teal, 0.95)
        local(r, 26, 0, () => {
          braid(L - 2 * r, 0, 9, 45, '#d6dac0', 7, 0.67)
          for (let j = 14; j < L - 2 * r; j += 22.5) dot(j, 0, 1.23, light)
        })
        line(r, 17, L - r, 17, light, 0.77)
        line(r, 35, L - r, 35, light, 0.77)
      })
    for (let u of [x + r, x + w - r]) for (let v of [r, H - r]) medallion(u, v, 24)
  }
  function horizon() {
    // Fine horizontal ruling is lost to the haze before reaching the typography.
    const range = grad(43, 0, 707, 0, '#376b6500', '#376b65ef', '#2c6463d9', '#366864f0', '#376b6500')
    for (let i = 0; i < 42; i++) {
      let y = 236 + i * 2.75
      fade(0.13 + i * 0.009, () => line(50 + R(0, 28), y, 700 - R(0, 25), y, range, 0.79))
    }
    for (let i = 0; i < 60; i++) {
      let x = R(65, 640),
        y = R(240, 328)
      fade(0.49, () => line(x, y, x + R(8, 53), y, blue, R(0.35, 0.91)))
    }
    local(166, 284, 0, () => {
      for (let j = 0; j < 68; j++) {
        let a = (T * j) / 68
        line(41 * cos(a), 41 * sin(a), (45 + 9 * (j % 2)) * cos(a), (45 + 9 * (j % 2)) * sin(a), '#b18b49', 0.73)
      }
      oval(0, 0, 39, 39, light, gold, 1.35)
      oval(0, 0, 35, 35, null, gold, 0.66)
      for (let j = -10; j <= 10; j++) {
        let y = j * 3.3,
          w = sqrt(1190 - y * y)
        line(-w, y, w, y, '#c49a53', 0.74)
      }
    })
    for (let i = 0; i < 15; i++) {
      let x = R(90, 678),
        y = R(236, 293)
      star(x, y, R(1.3, 4.2), i % 3 ? teal : gold)
    }
    for (let j = 0; j < 3; j++) {
      let p = new Path2D()
      p.moveTo(37, 368)
      for (let x = 37; x <= 714; x += 2) {
        let y =
          322 +
          j * 11 +
          7 * sin(x * 0.043 + j * 3) +
          5 * cos(x * 0.073 + j) +
          12 * sin(x * 0.012) -
          abs(x - 375) * 0.05 +
          R(-2, 2)
        p.lineTo(x, y)
      }
      p.lineTo(714, 369)
      p.closePath()
      pen(p, ['#d2d4b6', '#a8bca5', '#719687'][j], teal, 0.87)
      clip(p, () => {
        for (let x = 36; x < 730; x += 3) line(x, 280, x - 42, 365, blue, 0.67)
        for (let i = 0; i < 118; i++) {
          let x = R(37, 706),
            y = R(311, 358)
          line(x, y, x + R(2, 25), y, paper, 0.74)
        }
      })
    }
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 28; i++) {
        let x = j ? R(511, 697) : R(41, 245),
          w = R(6, 16),
          y = R(318, 346)
        box(x, y, w, 25, paper)
        pen(`M${x - 1} ${y} l${w * 0.44} -5 l${w * 0.62} 2 l2 4Z`, ink)
        box(x + w * 0.58, y, w * 0.42, 22, teal)
        for (let l = 0; l < 3; l++) box(x + 1.5, y + 2 + l * 4, 1.8, 2.4, ink)
      }
    for (let x of [76, 119, 146, 190, 645, 676]) {
      let y = R(313, 332)
      box(x, y, 7, 31, paper)
      box(x + 4, y, 3, 32, teal)
      pen(`M${x - 1} ${y} l4 -19 l5 19Z`, ink)
      line(x + 3, y - 14, x + 3, y - 23, teal, 0.75)
    }
  }
  function lighthouse() {
    const cone = 'M-6 -93 L-165 -109 L-166 -72Z'
    pen(cone, grad(-168, 0, 0, 0, '#ffebad00', '#ffebafd9', '#ffedb9'))
    line(-168, -109, -2, -93, gold, 0.54)
    line(-168, -72, -2, -92, gold, 0.51)
    pen('M-18 1 L-8 -78 H9 L19 1Z', light, navy, 1.65)
    pen('M3 -78 H9 L19 0 H7Z', teal)
    for (let j = 0; j < 20; j++) {
      let w = 9 + j * 0.47,
        y = -76 + j * 3.95
      line(-w, y, w, y + 0.4, teal, 0.73)
      line(3, y, w, y, navy, 1.16)
      line(w - 5, y - 2, w, y - 2, ink, 0.9)
      line(-3 - (j % 2) * 3, y, -3 - (j % 2) * 3, y + 3.5, teal, 0.51)
    }
    for (let j of [-71, -53, -35]) box(-4, j, 4, 8, ink)
    box(-5, -16, 8, 15, navy)
    pen('M-10 -75 L-15 -82 H15 L10 -75Z', navy)
    line(-16, -82, 16, -82, ink, 2)
    line(-15, -89, 15, -89, ink, 1.34)
    for (let x = -15; x <= 15; x += 3.75) line(x, -89, x, -82, ink, 1)
    box(-8, -101, 16, 18, navy)
    box(-6, -99, 11, 13, '#ffdfa0')
    line(-1, -99, -1, -86, gold, 1)
    star(-2, -93, 7, light)
    pen('M-11 -101 Q-7 -107 0 -110 Q8 -107 11 -101Z', navy)
    line(0, -108, 0, -115, ink, 1.13)
    dot(0, -115, 1.65, gold)
    box(16, -16, 25, 19, paper)
    pen('M13 -14 L28 -25 L45 -14Z', navy)
    box(22, -10, 6, 11, ink)
    box(33, -10, 4, 5, teal)
    let rock = pen('M-89 14 L-78 7 L-56 4 L-47 -1 L-28 -3 L-19 -8 L-8 -2 L18 -4 L42 -1 L51 6 L73 7 L92 17Z', ink)
    clip(rock, () => {
      for (let i = 0; i < 145; i++) {
        let x = R(-84, 90),
          y = R(-9, 17)
        line(x, y, x + R(2, 9), y - 4, i % 2 ? pale : light, R(0.42, 1.05))
      }
    })
  }
  function steamer() {
    // Twin-funnel coastal packet, engraved in separate hull, saloon, boat and rigging passes.
    for (let x of [-47, 19]) {
      for (let j = 0; j < 11; j++) {
        let y = -89 - j * 0.99
        curve(
          86,
          (t) => [x - 3 - t * 157, y - 22 * t - 5 * sin(6 * t + j * 0.41) * t + R(-1.4, 1.3)],
          grad(x - 159, 0, x, 0, '#0e505100', '#24716c8a', '#103d40ec'),
          R(0.72, 1.98),
        )
      }
    }
    for (let [x, h] of [
      [-120, 114],
      [124, 132],
    ]) {
      line(x, 0, x - 5, -h, navy, 2.4)
      line(x - 1, 0, x - 6, -h, light, 0.7)
      line(x - 5, -h + 6, x - 56, -29, navy, 0.97)
      line(x - 5, -h + 8, x + 68, -27, ink, 1.05)
      line(x - 3, -h + 19, x + 36, -32, ink, 0.76)
      for (let i = 0; i < 5; i++) line(x - 4, -h + 35, x - 10 + i * 4, -27, ink, 0.86)
      for (let i = 0; i < 15; i++) {
        let u = i / 15
        line(x - 5 - 5 * u, -h + 35 + (h - 62) * u, x - 3 + 8 * u, -h + 35 + (h - 62) * u, ink, 0.7)
      }
      for (let j of [22, 44]) line(x - 19, -h + j, x + 12, -h + j, navy, 1.63)
      pen(`M${x - 5} ${-h + 2} q-14 6 -29 0 l8 6 -10 5 q19 5 31 -2Z`, wine)
      dot(x - 5, -h, 1.62, gold)
    }
    pen('M-125 -111 Q-5 -77 119 -127 M-125 -83 Q4 -48 119 -105', null, ink, 0.96)
    for (let x of [-47, 19])
      local(x, -49, -0.136, () => {
        box(-11, -45, 22, 48, navy)
        box(-9, -35, 18, 28, '#ad8351')
        box(-7, -34, 3, 27, paper)
        box(4, -35, 5, 28, ink)
        box(-12, -46, 24, 5, ink)
        line(-10, -41, 10, -41, pale, 0.86)
        for (let y = -33; y < -6; y += 3.4) line(-10, y, 10, y, ink, 0.81)
        box(-11, -27, 22, 6, navy)
        line(-10, -24, 10, -24, paper, 1.13)
        line(-12, -41, -15, -5, ink, 0.8)
        line(11, -42, 21, -4, ink, 0.7)
      })
    for (let [x, y, w] of [
      [-145, -37, 294],
      [-102, -51, 197],
      [54, -67, 39],
    ]) {
      box(x, y, w, 16, light)
      box(x - 4, y - 2, w + 8, 3, navy)
      box(x - 3, y + 11, w + 6, 2, ink)
      for (let k = x + 3; k < x + w - 5; k += 8.25) {
        box(k, y + 3, 5, 6.7, ink)
        box(k + 0.6, y + 3.4, 1.3, 5, '#eac381')
      }
      line(x, y + 1, x + w, y + 1, blue, 0.61)
      line(x - 3, y - 7, x + w + 3, y - 7, ink, 0.9)
      for (let k = x - 1; k < x + w + 3; k += 8) line(k, y - 7, k, y - 2, teal, 0.86)
    }
    for (let x of [-128, -82, -15, 29, 100])
      local(x, -43, 0, () => {
        pen('M-16 -3 Q-20 -14 -12 -15 M13 -3 Q17 -14 10 -15', null, ink, 1.35)
        pen('M-19 -4 Q0 -2 19 -5 L14 1 Q0 5 -14 1Z', light, ink, 1.2)
        line(-14, -1, 14, -1, teal, 0.82)
        line(-10, -4, -10, 1, teal, 1.2)
        line(10, -4, 10, 1, teal, 1.2)
      })
    for (let i = 0; i <= 56; i++) {
      let x = -186 + i * 6.74,
        y = -25 - 9 * (x / 196) ** 4
      line(x, y - 6, x, y, navy, 0.95)
      if (i) line(x - 6.7, y - 6, x, y - 6, ink, 0.88)
    }
    line(-186, -30, -190, -57, ink, 1.67)
    pen('M-190 -55 q-8 5 -23 1 l3 10 q13 3 21 -1Z', wine)
    line(-205, -50, -195, -50, light, 0.94)
    let hull = pen(
      'M-199 -35 Q-68 -18 139 -29 L210 -39 Q190 -27 178 -3 Q162 4 -155 2 Q-184 -3 -199 -35Z',
      navy,
      navy,
      1.4,
    )
    clip(hull, () => {
      for (let i = 0; i < 6; i++)
        pen(
          `M-201 ${-30 + i * 4} Q-53 ${-7 + i * 4} 215 ${-32 + i * 4}`,
          null,
          i === 0 ? light : blue,
          i === 0 ? 2.55 : 0.69,
        )
      for (let i = 0; i < 36; i++) {
        let x = -169 + i * 9.48,
          y = -12 - 8 * (x / 183) ** 2
        dot(x, y, 2.3, light)
        dot(x + 0.2, y + 0.3, 1, teal)
      }
      line(-184, -4, 185, -4, '#bb7750', 3.3)
      line(-184, -2, 185, -2, light, 1.18)
    })
    for (let x of [-109, -27, 83]) {
      dot(x, -27, 5.2, paper)
      oval(x, -27, 4.4, 4.4, null, wine, 1.55)
      dot(x, -27, 2.48, ink)
    }
    for (let i = 0; i < 152; i++) {
      let x = R(-232, 215),
        y = R(0, 7)
      line(x, y, x + R(2, 20), y - 1.16, i % 4 ? light : teal, R(0.65, 1.62))
    }
    for (let i = 0; i < 54; i++) {
      let x = R(168, 206),
        y = R(-3, 5) - 0.012 * (x - 173) ** 2
      dot(x, y, R(0.5, 1.9), light)
    }
  }
  function panorama() {
    const area = 'M43 229 H707 V408 H43Z'
    clip(area, () => {
      horizon()
      box(42, 342, 668, 66, '#e9dfbf')
      line(42, 342, 708, 342, ink, 1.24)
      for (let i = 0; i < 30; i++) {
        let y = 343 + i * 2.4
        curve(
          240,
          (t) => [42 + 670 * t, y + (0.4 + 2 * t) * sin(t * 69 + i * 0.28) + 0.72 * sin(t * 169 + i * 0.57)],
          i % 4 ? blue : navy,
          i % 4 ? 0.69 : 1.43,
        )
      }
      for (let i = 0; i < 720; i++) {
        let x = R(40, 696),
          y = R(343, 404),
          v = abs(x - 159) < R(9, 61) || abs(x - 578) < R(4, 32)
        line(
          x,
          y,
          x + R(3, 24),
          y + R(-1.1, 1.1),
          v ? (i % 3 ? light : '#b48a4c') : i % 3 ? teal : light,
          R(0.6, 1.97),
        )
      }
      local(596, 339, 0, lighthouse, 0.93, 0.93)
      for (let i = 0; i < 17; i++) {
        let y = R(377, 403)
        line(R(171, 282), y, R(398, 514), y + R(-3, 3), i % 3 ? ink : blue, R(0.62, 1.7))
      }
      local(342, 374, 0, steamer, 0.98, 1)
      for (let j = 0; j < 8; j++)
        curve(
          300,
          (t) => [40 + 670 * t, 390 + j * 2.7 + 3.8 * sin(t * 35 + j * 0.41) + 2.4 * cos(69 * t + j * 0.16)],
          j % 2 ? light : teal,
          j % 2 ? 1.58 : 1.37,
        )
      for (let x of [96, 193, 419, 525])
        local(x, 396, 0.02, () => {
          pen(
            'M-39 2 Q-20 3 -6 -12 Q8 -25 19 -15 Q23 -10 15 -8 Q20 -16 10 -14 Q4 -9 25 2 L36 7Z',
            ink,
            light,
            1.14,
          )
          for (let j = 0; j < 5; j++)
            pen(`M${-31 + j * 5} 3 Q${-14 + j * 3} -7 1 -13 Q0 -4 ${8 + j * 5} 3`, null, light, 0.9)
          for (let i = 0; i < 16; i++) dot(R(-2, 22), R(-22, -16), R(0.42, 1.37), i % 2 ? teal : light)
        })
      for (let [x, y, s] of [
        [93, 265, 0.87],
        [115, 249, 0.65],
        [218, 267, 0.63],
        [523, 285, 0.8],
        [547, 273, 0.57],
        [559, 291, 0.45],
      ])
        local(x, y, -0.15, () => pen('M-15 -4 Q-4 -5 0 1 Q4 -7 16 -6 Q5 -5 0 5 Q-6 -2 -15 -4', navy), s, s)
    })
  }
  function inspection() {
    const c = '#9d2d24'
    let stamp = make(154, 154, () => {
      g.translate(77, 77)
      for (let [r, w] of [
        [65, 3.6],
        [60, 1.25],
        [44, 1.72],
        [41, 1],
      ])
        oval(0, 0, r, r, null, c, w)
      for (let j = 0; j < 92; j++) {
        let a = (j * T) / 92
        line(61 * cos(a), 61 * sin(a), 64 * cos(a), 64 * sin(a), c, 0.66)
      }
      arcText('MIST HARBOR', 52, 0, 2.18, 12.2, c)
      arcText('FERRY  CO.', 52, PI, 1.83, 12.4, c, true)
      for (let x of [-52, 52]) star(x, 0, 7, c)
      for (let y of [-21, 21]) {
        line(-47, y, 47, y, c, 2.45)
        line(-42, y * 1.16, 42, y * 1.16, c, 0.93)
      }
      star(0, -32, 5, c)
      type('II', 0, 32, 14, c, 1, 700)
      g.globalCompositeOperation = 'destination-out'
      for (let j = 0; j < 4700; j++) dot(R(6, 148), R(6, 148), R(0.1, 0.95), `rgba(0,0,0,${R(0.22, 0.9)})`)
      for (let j = 0; j < 35; j++) {
        let x = R(10, 130),
          y = R(12, 142)
        line(x, y, x + R(2, 19), y - 2, '#0005', R(0.4, 1.6))
      }
    })
    g.save()
    g.globalCompositeOperation = 'multiply'
    fade(0.93, () => local(631, 371, -0.245, () => g.drawImage(stamp, -77, -77, 154, 154)))
    g.restore()
  }
  function serial(x, y, width, sz) {
    type('No.', x - width * 0.396, y + 2, sz * 0.74, wine, -0.3, 600, width * 0.205)
    line(x - width * 0.473, y + sz * 0.39, x - width * 0.337, y + sz * 0.39, wine, 0.94)
    type('041729', x + width * 0.117, y, sz, wine, 1.65, 700, width * 0.75)
  }
  function mainPrint() {
    fade(0.17, () => {
      for (let i = 0; i < 32; i++)
        curve(
          320,
          (t) => [43 + 664 * t, 48 + i * 5.55 + 7 * cos(i * 0.15 + 15 * t) + 5 * sin(t * 38 - i * 0.22)],
          teal,
          0.63,
        )
      for (let x of [117, 633]) rosette(x, 168, 70, 62, 21, 9, blue, 0.63, 0.28, 0.7)
    })
    frame(0, A)
    for (let x of [118, 632])
      local(x, 90, 0, () => {
        flourish(0, 0, 0.775, teal)
        oval(0, 0, 36, 36, paper)
        rosette(0, 0, 36, 36, 16, 8, teal, 0.72, 0.19, 0.78)
        dot(0, 0, 21, teal)
        oval(0, 0, 19, 19, null, light, 0.72)
        anchor(0, 0, 0.53, light)
      })
    for (let x of [221, 529]) {
      star(x, 76, 9, gold)
      dot(x + 15, 76, 1.6, gold)
      dot(x - 15, 76, 1.6, gold)
    }
    for (let i of [-1, 1]) {
      line(375 + i * 17, 133, 375 + i * 261, 133, teal, 1.14)
      line(375 + i * 33, 136, 375 + i * 226, 136, gold, 0.65)
      star(375 + i * 268, 133, 4.7, teal)
    }
    star(375, 133, 6.5, ink)
    local(350, 177, 0, () => {
      pen('M-58 -9 L-32 -1 H33 L24 -12 Q42 -3 60 0 Q42 3 24 12 L33 1 H-32 L-58 9 L-47 0Z', ink)
      for (let i = 0; i < 4; i++) pen(`M${-48 + i * 5} -7 l9 7 -9 7`, null, paper, 1.05)
      pen('M32 0 H48', null, light, 0.93)
      star(-4, -12, 5, gold)
      star(-4, 12, 5, gold)
    })
    panorama()
    line(42, 409, 708, 409, ink, 2.35)
    line(42, 413, 708, 413, teal, 0.84)
    for (let x of [202, 406, 509]) {
      line(x, 423, x, 493, teal, 0.87)
      dot(x, 458, 5, paper)
      star(x, 458, 5.5, ink)
    }
    for (let [x, k] of [
      [122, '夜航'],
      [304, '船名'],
      [458, '舱位'],
      [608, '票号'],
    ])
      type(k, x, 434, 22, ink, 5, 600)
    type('北极燕鸥号', 304, 474, 33, navy, 1.8, 650, 188)
    type('II', 458, 474, 45, navy, 2, 700)
    serial(608, 474, 171, 36)
    inspection()
  }
  function lantern() {
    pen('M-11 -20 C-17 -41 16 -42 11 -20', null, ink, 2.1)
    pen('M-20 -15 L-14 -21 H14 L20 -15Z', ink)
    box(-14, -14, 28, 32, light)
    box(-19, 18, 38, 4, ink)
    box(-22, 24, 44, 3, ink)
    line(-14, -14, -13, 18, ink, 2.7)
    line(14, -14, 13, 18, ink, 2.7)
    pen('M-4 14 Q-10 7 -1 -8 Q0 -2 4 2 Q11 15 -4 14', wine)
    line(-15, -12, 14, 17, teal, 0.96)
    line(14, -12, -14, 17, teal, 0.96)
    both(() => {
      pen('M17 21 Q33 4 19 -14', null, ink, 3.1)
      for (let j = -2; j <= 2; j++) line(29, j * 5, 43 - abs(j) * 3, j * 9, gold, 1.53)
    })
  }
  function counterfoil(back) {
    const x = B / 2
    box(2, 0, B - 3, H, '#af783016')
    fade(0.35, () => {
      for (let i = 0; i < 72; i++)
        curve(
          100,
          (t) => [14 + (B - 28) * t, 14 + i * 7.2 + 5 * sin(t * 36 + i * 0.29) + 7 * cos(t * 20 - i * 0.11)],
          teal,
          0.63,
        )
    })
    frame(0, B)
    if (!back) {
      type('票根', x, 80, 36, navy, 10, 700)
      type('COUNTERFOIL', x, 113, 16.7, teal, 1.82, 700, 177)
      for (let u of [63, 211]) star(u, 81, 7.2, ink)
      local(x, 270, 0, () => {
        const shape = curve(
          640,
          (t) => {
            let a = t * T,
              r = 1 + 0.045 * cos(18 * a) + 0.012 * cos(36 * a)
            return [86 * r * cos(a), 132 * r * sin(a)]
          },
          ink,
          2,
          teal,
          true,
        )
        clip(shape, () => {
          for (let j = -45; j < 45; j++) line(-100, j * 4 - 35, 100, j * 4 + 35, ink, 0.95)
        })
        rosette(0, 0, 92, 139, 18, 16, '#c5d4b6', 0.66, 0.228, 0.738)
        rosette(0, 0, 89, 132, 24, 11, light, 0.58, 0.155, 0.791)
        oval(0, 0, 58, 87, paper, navy, 2.2)
        oval(0, 0, 53, 81, null, teal, 1.8)
        oval(0, 0, 49, 77, null, gold, 0.84)
        for (let j = -2; j <= 2; j++) star(j * 13, -105 + abs(j) * 2, 3.3, light)
        type('舱位', 0, -44, 21, ink, 2.4, 700)
        type('II', 0, 5, 71, navy, 1.4, 700, 74)
        type('CLASS', 0, 50, 15, ink, 1.98, 700)
        star(0, 67, 4.8, gold)
        star(0, -65, 4.8, gold)
      })
      serial(x, 478, 160, 34)
      line(62, 454, 212, 454, ink, 1.2)
    } else {
      const cart =
        'M137 48 C159 48 168 70 203 65 Q204 85 224 94 V433 Q208 436 203 456 Q162 454 137 479 Q112 454 71 456 Q66 436 50 433 V94 Q70 85 71 65 C106 70 115 48 137 48Z'
      pen(cart, teal, navy, 1.3)
      clip(cart, () => {
        for (let i = 0; i < 25; i++)
          curve(210, (t) => [137 + 92 * sin(14 * t + i * 0.31), 40 + 430 * t], '#a9bfa4', 0.68)
      })
      local(x, 267, 0, () => {
        local(-x * 0.919, -267 * 0.951, 0, () => pen(cart, paper, light, 1.65), 0.919, 0.951)
      })
      local(x, 114, 0, lantern, 0.86, 0.86)
      line(85, 151, 189, 151, gold, 1.3)
      star(x, 151, 5.6, teal)
      local(167, 400, -0.045, () => {
        g.strokeStyle = wine
        g.lineWidth = 2
        g.strokeRect(-13, -23, 26, 46)
        type('雾', 0, -11, 18, wine, 0, 700)
        type('港', 0, 10, 18, wine, 0, 700)
      })
      flourish(x, 434, 0.57, ink)
      type('041729', x, 488, 18.5, wine, 3.5, 700)
    }
  }
  function paintMainText(ctx) {
    const old = g
    g = ctx
    type(skin.header, 375, 76, 38, navy, 9.4, 700, 344)
    type(skin.sub, 375, 113, 19.5, ink, 3.65, 700, 368)
    type(fields[0], 204, 174, 61, navy, 13, 700, 152)
    type(fields[1], 525, 174, 61, navy, 6.8, 700, 206)
    type(fields[0].startsWith('雾港') ? 'MIST HARBOR' : 'FROM', 204, 218, 17.2, ink, 2.85, 700, 201)
    type(fields[1] === '白鹭岛' ? 'EGRET ISLAND' : 'TO', 525, 218, 17.2, ink, 2.9, 700, 222)
    type(fields[2], 122, 474, 46, navy, 0.85, 700, 143)
    if (skin.stamp) {
      g.save()
      g.globalCompositeOperation = 'multiply'
      fade(0.86, () => local(631, 371, -0.245, () => type(skin.stamp, 0, 0, 32, '#9a3029', 3, 800, 73)))
      g.restore()
    }
    g = old
  }
  function paintStubFrontText(ctx) {
    const old = g
    g = ctx
    type(fields[2], B / 2, 432, 38, navy, 1.35, 700, 148)
    g = old
  }
  function paintStubBackText(ctx) {
    const old = g
    g = ctx
    if (words === '潮退之时，寻第三盏灯。') {
      for (let [xx, s, y] of [
        [169, '潮退之时', 195],
        [106, '寻第三盏灯', 202],
      ])
        Array.from(s).forEach((ch, j) => type(ch, xx, y + j * 44, 37, navy, 0, 650, 40))
      type('，', 176, 357, 33, navy)
      oval(122, 401, 4.3, 4.3, null, navy, 1.82)
    } else if (words) {
      const chars = Array.from(words),
        cols = Math.max(2, Math.ceil(Math.sqrt(chars.length / 1.6))),
        rows = Math.ceil(chars.length / cols),
        size = Math.min(38, 128 / cols, 205 / rows)
      chars.forEach((ch, i) =>
        type(
          ch,
          137 + ((cols - 1) / 2 - Math.floor(i / rows)) * size,
          195 + (i % rows) * size,
          size * 0.9,
          navy,
          0,
          650,
          size,
        ),
      )
    }
    g = old
  }
  // A single run of rag stock: mottling, woven lines, flecks and pressed fibres.
  function stock() {
    return make(W, H, () => {
      const w = round(W * D),
        h = round(H * D),
        k = D / 2,
        im = g.createImageData(w, h),
        b = im.data
      const cloud = paperNoise(w, h, max(4, round(146 * k)), random),
        pulp = paperNoise(w, h, max(3, round(23 * k)), random),
        dust = paperNoise(w, h, max(2, round(5 * k)), random)
      const speckle = new Float64Array(w)
      const line = new Float64Array(w), wire = new Float64Array(w)
      const edge = new Float64Array(Math.min(w, h) + 1)
      for (let i = 0; i < edge.length; i++) edge[i] = exp(-i / (29 * k))
      for (let x = 0; x < w; x++) wire[x] = 0.61 * sin((x * 0.24) / k)
      for (let y = 0, k2 = 0; y < h; y++) {
        seed = paperSpeckle(speckle, seed)
        line.fill(0)
        cloud(line, y, 12)
        pulp(line, y, 6)
        dust(line, y, 9)
        const weave = 1.32 * cos((y * 1.31) / k)
        for (let x = 0; x < w; x++) {
          const wear = edge[min(x, w - x, y, h - y)]
          const v = line[x] + 20 * speckle[x] + weave + wire[x] - 11 * wear
          b[k2++] = 244 + v
          b[k2++] = 232 + v - 4 * wear
          b[k2++] = 202 + v * 1.18 - 6 * wear
          b[k2++] = 255
        }
      }
      g.putImageData(im, 0, 0)
      for (let j = 0; j < 21300; j++) {
        let x = R(0, W),
          y = R(0, H),
          a = R(0, T),
          l = 1 + random() ** 3 * 12
        g.beginPath()
        g.moveTo(x, y)
        g.quadraticCurveTo(
          x + cos(a + 0.43) * l * 0.5,
          y + sin(a + 0.43) * l * 0.5,
          x + cos(a) * l,
          y + sin(a) * l,
        )
        g.strokeStyle = j % 3 ? '#82552c28' : '#fffff9b0'
        g.lineWidth = R(0.23, 0.76)
        g.stroke()
      }
      for (let j = 0; j < 2300; j++) dot(R(0, W), R(0, H), R(0.12, 0.83), j % 4 ? '#a6794035' : '#42270646')
      for (let j = 0; j < 26; j++) {
        let x = R(0, W),
          y = R(0, H),
          r = R(3, 28),
          v = g.createRadialGradient(x, y, 0, x, y, r)
        v.addColorStop(0, '#99582111')
        v.addColorStop(1, '#97552700')
        dot(x, y, r, v)
      }
    })
  }
  // Each cut meets the same fibre map on both pieces. Die-punched ellipses
  // remove material on both sides; the bridges between them do not overlap in flight.
  const pitch = 16,
    holes = 33
  function gap(y) {
    let d = abs(y - pitch * round(y / pitch)),
      e = min(y, H - y)
    if (e < 9) return sqrt(max(0, 81 - e * e))
    return d < 4.55 ? 2.36 * sqrt(max(0, 1 - (d / 4.55) ** 2)) : 0
  }
  function die(len, side, rough) {
    const main = side === -1,
      edge = main ? len : 0,
      out = main ? 0 : len,
      p = new Path2D()
    const cut = (y) => edge + rough[round(y * 2)] + side * (gap(y) || -0.32)
    p.moveTo(cut(0), 0)
    for (let i = 1; i <= H * 2; i++) p.lineTo(cut(i / 2), i / 2)
    for (let i = 1; i <= len; i++) {
      let x = edge + side * i,
        k = 1.37 * (1 - cos((T * i) / 22)) + R(-0.5, 0.5),
        r = len - i
      if (r < 19) k += sqrt(361 - r * r)
      p.lineTo(x, H - k)
    }
    for (let y = H - 20; y >= 20; y--) {
      let h = abs(y - H / 2),
        k = 1.24 * (1 - cos((T * y) / 18)) + R(-0.54, 0.54)
      if (h < 15) k += sqrt(225 - h * h)
      p.lineTo(out - side * k, y)
    }
    for (let i = len; i >= 1; i--) {
      let r = len - i,
        k = 1.37 * (1 - cos((T * i) / 22)) + R(-0.5, 0.5)
      if (r < 19) k += sqrt(361 - r * r)
      p.lineTo(edge + side * i, k)
    }
    p.closePath()
    return p
  }
  function build() {
    seed = 41729
    let tex = stock()
    const rough = Float32Array.from(
      { length: H * 2 + 1 },
      (_, i) => 0.52 * sin(i * 0.12) + 0.27 * cos(i * 0.53) + R(-0.84, 0.84),
    )
    const left = die(A, -1, rough),
      right = die(B, 1, rough)
    function print(kind) {
      let main = kind === 0,
        back = kind === 2,
        len = main ? A : B,
        mask = main ? left : right
      return make(len + P * 2, H + P * 2, () => {
        g.translate(P, P)
        if (back) {
          g.translate(B, 0)
          g.scale(-1, 1)
        }
        clip(mask, () => {
          g.drawImage(tex, main ? 0 : -A, 0, W, H)
          g.save()
          if (back) {
            g.translate(B, 0)
            g.scale(-1, 1)
          }
          if (main) mainPrint()
          else counterfoil(back)
          g.restore()
          // Paper tooth holds an uneven film of printer's ink.
          g.save()
          g.globalCompositeOperation = 'soft-light'
          fade(0.29, () => g.drawImage(tex, main ? 0 : -A, 0, W, H))
          g.restore()
          for (let i = 0; i < len * 12; i++) {
            let x = R(11, len - 11),
              y = R(10, H - 12)
            line(x, y, x + R(0.1, 1.65), y + R(-0.6, 0.6), i % 3 ? '#fffae24c' : '#381e151a', R(0.25, 0.92))
          }
          let sx = main ? A : 0,
            sg = main ? -1 : 1
          box(sx, 0, sg * 15, H, grad(sx, 0, sx + sg * 15, 0, '#63391942', '#ac804514', '#75422600'))
          for (let j = 1; j <= holes; j++) {
            let y = j * pitch
            oval(sx, y, 3.07, 5.13, null, '#67442182', 1.07)
            line(sx + sg * 2, y + 3.9, sx + sg * 1, y + 4.84, light, 0.8)
          }
          for (let yy of [25, H - 25]) local(sx + sg * 5, yy, 0, () => pen('M-3 -3 L3 0 L-3 3Z', wine), -sg, 1)
          pen(mask, null, '#8053247d', 2.1)
          pen(mask, null, '#fff9df93', 0.66)
        })
        // Short whiskers of pulp remain on each torn edge, not floating confetti.
        const seam = main ? A : 0,
          sign = main ? 1 : -1
        for (let j = 1; j < holes; j++)
          for (let k = 0; k < 6; k++) {
            let y = j * pitch + R(5.2, 10.9),
              x = seam + rough[round(y * 2)]
            line(
              x - sign * 1.5,
              y,
              x + R(0.7, 3.15) * sign,
              y + R(-1.4, 1.4),
              k % 3 ? '#fff4d9cf' : '#bba079bf',
              R(0.32, 0.8),
            )
          }
      })
    }
    const body = print(0),
      stub = print(1),
      reverse = print(2)
    let base = make(A + 100, H + 100, () => {
      for (let [b, x, y, a] of [
        [19, 4, 12, 0.24],
        [4, 1, 3, 0.28],
      ]) {
        g.save()
        g.shadowColor = `rgba(49,29,11,${a})`
        g.shadowBlur = b * D
        g.shadowOffsetX = x * D
        g.shadowOffsetY = y * D
        g.drawImage(body, 50 - P, 50 - P, A + P * 2, H + P * 2)
        g.restore()
      }
    })
    tex.width = tex.height = 1
    body.width = body.height = 1
    return { base, stub, reverse }
  }
  // The free edge is a family of horizontal paper strips. The advancing crack
  // hesitates at each bridge, then runs across the punched-out interval. The
  // attached portion stays fixed, including when tearing from the lower end.
  const BW = B + 90,
    BH = H + 72
  function crack(t) {
    if (t >= 1) return H + (t - 1) * 710
    let q = (t * H) / pitch,
      f = q - floor(q)
    return pitch * (floor(q) + 0.66 * f + 0.34 * smooth(0.35, 0.62, f))
  }
  function curled(ctx, src, t, dir, scale) {
    const srcD = src.height / (H + P * 2)
    const front = crack(t),
      release = smooth(1, 1.34, t),
      press = 1 - release
    const bend = (s) => (smooth(0, 174, s) * 0.86 + smooth(0, 408, s) * 0.14) * press
    const sample = (y) => bend(front - (dir === 1 ? y : H - y))
    ctx.clearRect(0, 0, BW, BH)
    ctx.save()
    ctx.translate(17, 36)
    let top = -P
    for (let y = -P; y < H + P;) {
      // 两端平坦区整段复制，只有前沿附近按物理像素分片。
      const distance = front - (dir === 1 ? y : H - y)
      let h = min(H + P - y, distance > 180 ? 5 : max(1.5, 1.5 / scale))
      if ((distance <= 0 && dir === 1) || (distance >= 408 && dir === -1)) h = H + P - y
      else if (distance < 0) h = min(H + P - y, -distance)
      else if (distance > 408) h = min(H + P - y, distance - 408)
      h = min(H + P - y, max(0.01, h))
      let lift = sample(y + h * 0.5),
        wave = sin(lift * PI),
        dx = lift * 40 + wave * 1.8,
        shrink = lift * 11 + wave * 3
      if (y === -P) top = y - dir * (8 * sample(y) + 2 * sample(y) ** 2)
      let bottom = y + h - dir * (8 * sample(y + h) + 2 * sample(y + h) ** 2)
      ctx.drawImage(
        src,
        0,
        (y + P) * srcD,
        src.width,
        h * srcD,
        dx - P,
        top - 0.15,
        B + 2 * P - shrink,
        bottom - top + 0.32,
      )
      top = bottom
      y += h
    }
    ctx.globalCompositeOperation = 'source-atop'
    let y0 = dir === 1 ? front : H - front
    let ridge = ctx.createLinearGradient(0, y0 + dir * 9, 34, y0 - dir * 174)
    for (let [x, c] of [
      [0, '#46220400'],
      [0.13, '#60341337'],
      [0.29, '#fff6dc60'],
      [0.47, '#fffbea18'],
      [0.74, '#80532021'],
      [1, '#43290100'],
    ])
      ridge.addColorStop(x, c)
    ctx.globalAlpha = press * smooth(0, 0.08, t)
    ctx.fillStyle = ridge
    ctx.fillRect(-17, -36, BW, BH)
    let edge = ctx.createLinearGradient(27, 0, 144, 0)
    edge.addColorStop(0, '#4c260f50')
    edge.addColorStop(0.32, '#fff4d737')
    edge.addColorStop(1, '#fff5d200')
    ctx.fillStyle = edge
    ctx.fillRect(0, dir === 1 ? -20 : y0, B + 60, dir === 1 ? max(0, y0 + 20) : max(0, H - y0 + 20))
    ctx.restore()
  }
  function bridges(ctx, t, dir) {
    let front = crack(t)
    ctx.save()
    ctx.lineCap = 'round'
    for (let j = 0; j < 34; j++) {
      let y = 8 + pitch * j,
        s = front - (dir === 1 ? y : H - y)
      if (s < 0 || s > 59) continue
      for (let k = 0; k < 5; k++) {
        let yy = y + sin(j * 71 + k * 7) * 2.44,
          stop = 25 + ((j * 31 + k * 19) % 30)
        if (s > stop) continue
        let n = 0.86 * smooth(0, 174, s) + 0.14 * smooth(0, 408, s),
          l = n * 40 + 1.8 * sin(n * PI),
          v = yy - dir * 8 * n
        ctx.beginPath()
        ctx.moveTo(A - 1, yy)
        ctx.quadraticCurveTo(A + l * 0.5, yy + cos(j + k) * 1.29, A + l + 1.4, v)
        ctx.lineWidth = 0.58 + k * 0.086
        ctx.strokeStyle = k % 3 ? '#fff4cf' : '#ba9763'
        ctx.stroke()
      }
    }
    ctx.restore()
  }
  const ornament = `<svg viewBox="0 0 60 14" width="48" height="14" fill="none" aria-hidden="true"><path d="M1 7H49M12 7Q28 7 32 3C40 -3 43 9 35 5M22 7Q38 16 42 9" stroke="currentColor" stroke-width=".95"/><path d="M44 7Q51 6 52 1Q53 6 60 7Q53 8 52 13Q51 8 44 7Z" fill="currentColor"/></svg>`
  const words = fields[3] || ''
  class FerryTicket {
    constructor() {
      let root = host.attachShadow({ mode: 'open' })
      root.innerHTML = `<style>
 :host{display:block;width:100%;max-width:690px;margin:1em auto .95em;isolation:isolate;line-height:1.45;text-indent:0;color:var(--mist-ticket-ink,#174748);font-family:'Songti SC',STSong,SimSun,serif}
 *,*::after,*::before{box-sizing:border-box}
 figure{margin:0;padding:0;position:relative;text-align:center;user-select:none;-webkit-user-select:none}
 .stage{position:relative;display:block;width:100%;aspect-ratio:1136/672;line-height:0}
 canvas{display:block;width:100%;height:100%;pointer-events:none}
 button{appearance:none;-webkit-appearance:none;border:0;border-radius:0;box-shadow:none;font:inherit;background:none;color:inherit;cursor:pointer;padding:0;margin:0;-webkit-tap-highlight-color:transparent}
 button:focus-visible{outline:2px solid var(--mist-ticket-focus,#9b3927);outline-offset:3px;border-radius:2px}
 .tab{position:absolute;left:70.75%;width:24.35%;top:8.5%;height:81%;transform:rotate(-.85deg);cursor:grab;touch-action:none;-webkit-touch-callout:none}
 .tab:active{cursor:grabbing}
 .torn .tab{left:73.05%;top:9.3%;transform:rotate(3deg);cursor:pointer;touch-action:manipulation}
 .action{display:inline-flex;align-items:center;justify-content:center;gap:12px;min-height:45px;max-width:100%;margin:-.28em auto 0;padding:6px 9px;touch-action:manipulation;font-size:clamp(14px,.94rem,17px);letter-spacing:.13em;line-height:1.5;vertical-align:top;color:var(--mist-ticket-control,#8a382b)}
 .action span{border-bottom:1px solid transparent}.action svg{flex:none;width:clamp(26px,9vw,49px);opacity:.82}.action svg:last-child{transform:scaleX(-1)}
 @media(hover:hover){.action:hover span{border-color:currentColor}.action:hover svg{opacity:1}}
 .action:active{opacity:.68}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;margin:0;padding:0;border:0}
 @media(max-width:350px){.action{letter-spacing:.05em;gap:7px;font-size:14px}}
 </style>
 <figure aria-label="雾港夜航渡轮票">
 <div class="stage"><canvas width="1136" height="672" role="img" aria-label="雾港轮渡公司，MIST HARBOR FERRY CO.。雾港至白鹭岛，夜航 23:40，舱位 II，票号 No. 041729，船名北极燕鸥号。"></canvas>
 <button class="tab" type="button" aria-label="撕下右侧票根" aria-describedby="help" aria-controls="clue"></button></div>
 <figcaption><button class="action" type="button" aria-controls="clue">${ornament}<span>点按或拖动右侧票根</span>${ornament}</button></figcaption>
 <p class="sr" id="help">可拖动票根，或按回车、空格操作。按 Esc 复原船票。</p><p class="sr" id="clue" role="status" aria-live="polite" aria-atomic="true"></p>
 </figure>`
      const $ = (q) => root.querySelector(q)
      this.fig = $('figure')
      if (surface) $('canvas').replaceWith(surface)
      this.cv = $('canvas')
      this.ctx = this.cv.getContext('2d')
      this.tab = $('.tab')
      this.label = $('.action span')
      this.action = $('.action')
      this.live = $('#clue')
      this.cv.setAttribute('aria-label', fields.slice(0, 3).join('，'))
      this.time = this.goal = progress.get() === 'checked' ? 2 : 0
      this.dir = 1
      this.frame = 0
      this.ptr = null
      this.buf = null
      this.anim = null
      this.skipClick = false
      this.mq = motionPreference()
      this.reduce = () => {
        if (this.mq.matches && this.anim) this.settle(this.goal)
      }
      this.tick = this.tick.bind(this)
      this.resize = this.resize.bind(this)
      this.tab.addEventListener('pointerdown', (e) => this.down(e))
      this.tab.addEventListener('pointermove', (e) => this.move(e))
      this.tab.addEventListener('pointerup', (e) => this.up(e))
      for (const event of ['pointercancel', 'lostpointercapture'])
        this.tab.addEventListener(event, (e) => {
          if (this.ptr?.id === e.pointerId) this.cancel()
        })
      this.tab.addEventListener('dragstart', (e) => e.preventDefault())
      this.tab.addEventListener('click', (e) => {
        if (this.skipClick && e.detail !== 0) {
          this.skipClick = false
          return
        }
        if (!this.ptr) this.activate()
      })
      this.action.addEventListener('click', () => {
        if (!this.ptr) this.activate()
      })
      root.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (this.ptr) this.cancel()
          else this.go(0)
        } else if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
      })
    }
    connectedCallback() {
      if (!plates) plates = build()
      this.mq.addEventListener?.('change', this.reduce)
      if ('ResizeObserver' in window) {
        this.observer = new ResizeObserver(this.resize)
        this.observer.observe(this.cv.parentNode)
      } else window.addEventListener('resize', this.resize)
      const changed = this.setSize(initialWidth || this.cv.getBoundingClientRect().width, true)
      this.settle(this.goal, !this.still && (!surface || changed || this.goal !== 0))
      if (shared && !this.still && !this.goal && !block.image?.src) cacheStill(plates, this.cv, restTag)
      if (block.image?.src) {
        loadTextureImage(block.image.src).then(img => {
          if (!img || this.disposed) return
          customTexture = img
          this.dropBuffer()
          this.draw()
        })
      }
    }
    restCanvas() {
      if (this.still) return null
      return !this.time && !this.goal && !this.anim && !this.ptr ? this.cv : null
    }
    disconnectedCallback(keepCanvas) {
      this.disposed = true
      this.observer?.disconnect()
      window.removeEventListener('resize', this.resize)
      this.mq.removeEventListener?.('change', this.reduce)
      frames.cancelAnimationFrame(this.frame)
      frames.cancelAnimationFrame(this.dragFrame)
      if (!keepCanvas) this.cv.width = 1
      this.ptr = null
      this.anim = null
      this.dropBuffer()
    }
    resize(entries) {
      const width = entries?.[0]?.contentRect.width ?? (this.still || this.cv).getBoundingClientRect().width
      if (width && this.setSize(width)) this.draw()
    }
    setSize(width, initial = false) {
      const r = max(1, min(D, Math.ceil(((width * (window.devicePixelRatio || 1)) / VW) * 4) / 4))
      const scale = min(1.25, max(0.625, Math.ceil(width * 2 / VW * 8) / 8))
      const rescale = this.overlay && scale !== this.motionScale
      this.motionScale = scale
      this.ratio = r
      if (initial && !this.goal && !block.image?.src) this.still = showStill(plates, this.cv, round(VW * r), round(VH * r), restTag)
      if (this.still && this.still.naturalWidth === round(VW * r)) return false
      if (!rescale && this.cv.width === round(VW * r) && this.cv.height === round(VH * r)) return false
      this.cv.width = round(VW * r)
      this.cv.height = round(VH * r)
      this.dropBuffer()
      return true
    }
    dropBuffer() {
      if (this.overlay) {
        this.overlay.remove()
        this.overlay.width = 1
        this.overlay = null
        if (this.shadow) this.shadow.canvas.width = 1
        this.shadow = null
        this.cv.style.transform = ''
      }
      if (this.buf) {
        this.buf.width = 1
        this.buf = null
        this.bg = null
      }
      if (this.stubWithText) {
        this.stubWithText.width = 1
        this.stubWithText = null
      }
    }
    down(e) {
      if (!e.isPrimary || e.button !== 0 || this.ptr) return
      this.skipClick = false
      if (this.anim || this.time === 2) return
      let rect = this.tab.getBoundingClientRect()
      this.dir = e.clientY > rect.top + rect.height * 0.5 ? -1 : 1
      this.ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, dist: 0, travel: max(57, rect.height * 0.57) }
      this.tab.setPointerCapture(e.pointerId)
    }
    move(e) {
      let p = this.ptr
      if (!p || p.id !== e.pointerId) return
      p.dist = max(p.dist, hypot(e.clientX - p.x, e.clientY - p.y))
      if (p.dist <= 4 || this.mq.matches) return
      const next = min(1, (p.dist - 4) / p.travel)
      if (next === this.time) return
      this.time = next
      if (!this.dragFrame) {
        this.dragFrame = frames.requestAnimationFrame(() => {
          this.dragFrame = 0
          if (this.ptr) this.draw()
        })
      }
    }
    up(e) {
      if (!this.ptr || this.ptr.id !== e.pointerId) return
      this.move(e)
      let p = this.ptr
      this.ptr = null
      this.skipClick = true
      if (this.tab.hasPointerCapture(p.id)) this.tab.releasePointerCapture(p.id)
      this.go(p.dist < 8 || p.dist >= min(15, p.travel * 0.15) ? 2 : 0)
    }
    cancel() {
      let p = this.ptr
      this.ptr = null
      if (p && this.tab.hasPointerCapture(p.id)) this.tab.releasePointerCapture(p.id)
      this.go(0)
    }
    activate() {
      if (this.time === 0) this.dir = 1
      this.go(this.goal === 2 ? 0 : 2)
    }
    go(dest) {
      frames.cancelAnimationFrame(this.frame)
      this.goal = dest
      progress.set(dest === 2 ? 'checked' : '')
      this.live.textContent = ''
      this.label.textContent = dest ? '复原船票' : '点按或拖动右侧票根'
      this.tab.setAttribute('aria-label', dest ? '复原船票' : '撕下右侧票根')
      if (this.mq.matches || abs(this.time - dest) < 0.001) {
        this.settle(dest)
        return
      }
      this.anim = {
        from: this.time,
        at: performance.now(),
        duration: max(125, abs(dest - this.time) * (dest ? 816 : 525)),
      }
      this.frame = frames.requestAnimationFrame(this.tick)
    }
    tick(now) {
      if (!this.anim) return
      const a = this.anim,
        u = clamp((now - a.at) / a.duration)
      if (u >= 1) {
        this.settle(this.goal)
        return
      }
      let phase = a.from === 0 || a.from === 2 ? mix(u, u * u * (3 - 2 * u), 0.36) : u * (1.08 - 0.08 * u)
      this.time = mix(a.from, this.goal, phase)
      this.draw()
      this.frame = frames.requestAnimationFrame(this.tick)
    }
    settle(dest, repaint = true) {
      frames.cancelAnimationFrame(this.frame)
      this.anim = null
      this.time = this.goal = dest
      if (repaint) this.draw()
      this.dropBuffer()
      this.fig.classList.toggle('torn', dest === 2)
      this.label.textContent = dest ? '复原船票' : '点按或拖动右侧票根'
      this.live.textContent = dest ? '票根背面：' + words : ''
      this.tab.setAttribute('aria-label', dest ? '票根背面：' + words + ' 按下可复原船票。' : '撕下右侧票根')
      this.tab.setAttribute('aria-expanded', String(!!dest))
      this.action.setAttribute('aria-expanded', String(!!dest))
    }
    // 拖动只改变票根和票身的平移。保留票身原分辨率，单独合成右侧弯折和投影。
    motionLayer(shift) {
      const left = 600
      if (!this.overlay) {
        const c = this.ctx, r = this.ratio
        c.setTransform(r, 0, 0, r, 0, 0)
        c.clearRect(0, 0, VW, VH)
        c.save()
        c.translate(VW / 2, VH / 2)
        c.rotate(-0.014)
        c.translate(-W / 2, -H / 2)
        c.drawImage(plates.base, -50, -50, A + 100, H + 100)
        if (customTexture) {
          c.save()
          c.beginPath()
          c.rect(4, 4, A - 8, H - 8)
          c.clip()
          c.globalCompositeOperation = 'multiply'
          c.globalAlpha = 0.28
          drawCoverImage(c, customTexture, 0, 0, W, H, block.image?.focus)
          c.restore()
        }
        paintMainText(c)
        c.restore()
        const overlay = this.overlay = sheet(VW - left, VH, this.motionScale)
        overlay.style.cssText = 'position:absolute;right:0;top:0;width:' + ((VW - left) / VW * 100) + '%'
        overlay.setAttribute('aria-hidden', 'true')
        this.cv.after(overlay)
        if (this.motionScale > 0.875) this.shadow = sheet(VW - left, VH, 0.375).getContext('2d')
      }
      this.cv.style.transform = 'translate3d(' + (-shift / VW * 100) + '%,0,0)'
      return this.overlay.getContext('2d')
    }
    // 只缩小低频模糊遮罩。把投影源移到遮罩外，保持原有屏幕空间的偏移和光照方向。
    castShadow(c, src, x, y, w, h, height) {
      const mask = this.shadow
      const { width, height: rows } = mask.canvas
      const scale = width / c.canvas.width
      const m = c.getTransform()
      mask.resetTransform()
      mask.clearRect(0, 0, width, rows)
      mask.setTransform(m.a * scale, m.b * scale, m.c * scale, m.d * scale, m.e * scale - 2 * width, m.f * scale)
      mask.shadowColor = `rgba(42,23,7,${0.27 + 0.09 * height})`
      mask.shadowBlur = (10 + 13 * height) * 0.375
      mask.shadowOffsetX = 2 * width + (3 - 7 * height) * 0.375
      mask.shadowOffsetY = (7 + 10 * height) * 0.375
      mask.drawImage(src, x, y, w, h)
      c.save()
      c.resetTransform()
      c.drawImage(mask.canvas, 0, 0, c.canvas.width, c.canvas.height)
      c.restore()
    }
    draw() {
      if (!plates || !this.ratio) return
      if (this.still) {
        this.still.replaceWith(this.cv)
        this.still = null
        this.cv.width = round(VW * this.ratio)
        this.cv.height = round(VH * this.ratio)
      }
      const t = this.time, d = this.dir,
        moving = t > 0 && t < 2,
        shift = 34 * smooth(0, 1.54, t),
        { base, stub, reverse } = plates
      if (!moving && this.overlay) this.dropBuffer()
      const c = moving ? this.motionLayer(shift) : this.ctx
      const r = moving ? this.motionScale : this.ratio
      c.setTransform(r, 0, 0, r, moving ? this.overlay.width - VW * r : 0, 0)
      c.clearRect(0, 0, VW, VH)
      c.imageSmoothingEnabled = true
      const u = clamp(t - 1),
        detach = smooth(1, 1.34, t),
        motion = smooth(0.02, 0.94, u),
        turn = smooth(0.23, 0.86, u) * PI,
        arc = sin(turn)
      const spring =
        u > 0.72 ? sin(((u - 0.72) * T * 1.04) / 0.28) * exp(-8 * (u - 0.72)) * (1 - smooth(0.91, 1, u)) : 0
      const sx = VW * 0.5 - shift,
        sy = VH * 0.5
      c.save()
      c.translate(sx, sy)
      c.rotate(-0.014)
      c.translate(-W / 2, -H / 2)
      if (!moving) {
        c.drawImage(base, -50, -50, A + 100, H + 100)
        if (customTexture) {
          c.save()
          c.beginPath()
          c.rect(4, 4, A - 8, H - 8)
          c.clip()
          c.globalCompositeOperation = 'multiply'
          c.globalAlpha = 0.28
          drawCoverImage(c, customTexture, 0, 0, W, H, block.image?.focus)
          c.restore()
        }
        paintMainText(c)
      }
      let bending = t > 0 && t < 1.34
      if (bending) {
        if (!this.buf) {
          const scale = min(1.5, r)
          this.buf = sheet(BW, BH, scale)
          this.bg = this.buf.getContext('2d')
          this.bg.scale(scale, scale)
        }
        if (!this.stubWithText) {
          this.stubWithText = make(B + P * 2, H + P * 2, () => {
            g.drawImage(stub, 0, 0, B + P * 2, H + P * 2)
            g.translate(P, P)
            paintStubFrontText(g)
          }, D)
        }
        curled(this.bg, this.stubWithText, t, d, r)
      }
      // As the final bridge lets go, transfer the displacement from the flexible
      // strips to the centre of mass. Project the turn about the long axis.
      const lift = sin(PI * motion),
        easing = sin(PI * detach)
      const tx = 40 * detach + 19 * smooth(0.21, 0.86, u) + spring * 7,
        ty = -d * (10 * detach * (1 - motion) + 16 * lift + spring * 6) + 5 * motion
      const theta = 0.068 * motion + d * (0.029 * easing + 0.058 * lift + 0.027 * spring),
        ky = 1 + 0.042 * lift
      const kx = max(0.007, abs(cos(turn))) * (1 + 0.032 * lift)
      c.translate(A + B / 2 + tx, H / 2 + ty)
      c.rotate(theta)
      c.transform(kx, 0, -0.025 * arc * d, ky, 0, 0)
      const src = bending ? this.buf : turn > PI * 0.5 ? reverse : stub
      const x = -B / 2 - (bending ? 17 : P),
        y = -H / 2 - (bending ? 36 : P),
        w = bending ? BW : B + P * 2,
        h = bending ? BH : H + P * 2
      if (moving) {
        const height = clamp(0.5 * smooth(0, 0.68, t) * (1 - motion) + lift * 0.76)
        // 小画布直接随票根投影，省去跨画布读取与二次合成。大画布保留独立模糊遮罩。
        if (this.shadow) this.castShadow(c, src, x, y, w, h, height)
        else {
          c.shadowColor = `rgba(42,23,7,${0.27 + 0.09 * height})`
          c.shadowBlur = (10 + 13 * height) * r
          c.shadowOffsetX = (3 - 7 * height) * r
          c.shadowOffsetY = (7 + 10 * height) * r
        }
        c.drawImage(src, x, y, w, h)
      } else {
        c.save()
        c.shadowColor = 'rgba(42,23,7,0.27)'
        c.shadowBlur = 10 * r
        c.shadowOffsetX = 3 * r
        c.shadowOffsetY = 7 * r
        c.drawImage(src, x, y, w, h)
        c.restore()
      }
      if (!bending) {
        c.save()
        c.translate(-B / 2, -H / 2)
        if (customTexture) {
          c.save()
          c.beginPath()
          c.rect(2, 2, B - 4, H - 4)
          c.clip()
          c.globalCompositeOperation = 'multiply'
          c.globalAlpha = 0.26
          drawCoverImage(c, customTexture, -A, 0, W, H, block.image?.focus)
          c.restore()
        }
        if (turn > PI * 0.5) paintStubBackText(c)
        else paintStubFrontText(c)
        c.restore()
      }
      if (arc > 0.012) {
        c.save()
        let gl = c.createLinearGradient(-B / 2, 0, B / 2, 0)
        let flip = turn > PI / 2
        gl.addColorStop(0, flip ? '#fff4d561' : '#281a0b8e')
        gl.addColorStop(0.38, '#fffae451')
        gl.addColorStop(0.69, '#fff9de08')
        gl.addColorStop(1, flip ? '#43200668' : '#fff5d247')
        c.globalAlpha = arc
        c.fillStyle = gl
        c.fillRect(-B / 2 + 4, 4, B - 8, H - 8)
        c.restore()
        if (kx < 0.12) {
          c.fillStyle = '#a98355'
          c.fillRect(-0.9 / kx, -H * 0.48, 1.8 / kx, H * 0.96)
        }
      }
      c.restore()
      if (t > 0 && t < 1.09) {
        c.save()
        c.translate(sx, sy)
        c.rotate(-0.014)
        c.translate(-W / 2, -H / 2)
        bridges(c, t, d)
        c.restore()
      }
    }
  }
  if (!host) return build()
  plates = prepared
  return new FerryTicket()
}
