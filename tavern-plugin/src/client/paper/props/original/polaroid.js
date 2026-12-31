import { motionPreference } from './motion.js'
import { drawCoverImage } from '../surface.js'

/* DSH Tavern    纸上剧场  /  V    雾港旧日相片
   Original offline darkroom. The coast, emulsion, sleeve and handwriting are
   drawn here. Only immutable printing plates are shared between instances. */
export function create(host, { frames = globalThis, prepared, block, progress, photo, scale }) {
  const fields = block.fields
  const PD = scale || 1.25

  const { PI, abs, min, max, round, floor, ceil, sin, cos, sqrt, hypot, exp, pow, atan2 } = Math,
    TAU = PI * 2
  const sat = (x) => max(0, min(1, x)),
    mix = (a, b, t) => a + (b - a) * t
  function S(a, b, x) {
    const t = sat((x - a) / (b - a))
    return t * t * (3 - 2 * t)
  }
  let seed = 517207,
    g,
    plates
  function rnd() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const r = (a, b) => a + (b - a) * rnd(),
    grain = () => rnd() + rnd() + rnd() - 1.5
  const table = Float32Array.from({ length: 65536 }, () => rnd() - 0.5)
  function N(x, y) {
    let i = floor(x),
      j = floor(y),
      u = x - i,
      v = y - j
    u = u * u * (3 - 2 * u)
    v = v * v * (3 - 2 * v)
    let a = i & 255,
      b = (i + 1) & 255,
      c = (j & 255) << 8,
      d = ((j + 1) & 255) << 8
    return mix(mix(table[c + a], table[c + b], u), mix(table[d + a], table[d + b], u), v)
  }
  function cloud(x, y) {
    let w = 0.56,
      n = 0
    for (let k = 0; k < 6; k++) {
      n += w * N(x, y)
      let l = x * 1.91 - y * 0.63 + 17
      y = x * 0.63 + y * 1.91 + 41
      x = l
      w *= 0.58
    }
    return n
  }
  function canvas(w, h, d = 1) {
    let c = host ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
    c.width = round(w * d)
    c.height = round(h * d)
    c.w = w
    c.h = h
    c.d = d
    return c
  }
  function plate(w, h, fn, d = 1) {
    let c = canvas(w, h, d),
      old = g
    g = c.getContext('2d')
    g.scale(d, d)
    g.lineCap = g.lineJoin = 'round'
    fn(c)
    g = old
    return c
  }
  function put(c, x = 0, y = 0, w = c.w, h = c.h) {
    g.drawImage(c, x, y, w, h)
  }
  function local(x, y, fn, a = 0, sx = 1, sy = sx) {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    g.scale(sx, sy)
    fn()
    g.restore()
  }
  function opacity(a, fn) {
    g.save()
    g.globalAlpha *= sat(a)
    fn()
    g.restore()
  }
  function cut(p, fn) {
    g.save()
    g.clip(typeof p === 'string' ? new Path2D(p) : p)
    fn()
    g.restore()
  }
  function paint(p, f, c, w = 1) {
    if (typeof p === 'string') p = new Path2D(p)
    if (f) {
      g.fillStyle = f
      g.fill(p)
    }
    if (c) {
      g.strokeStyle = c
      g.lineWidth = w
      g.stroke(p)
    }
    return p
  }
  function box(x, y, w, h, f) {
    g.fillStyle = f
    g.fillRect(x, y, w, h)
  }
  function line(x, y, u, v, c, w = 1) {
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(u, v)
    g.strokeStyle = c
    g.lineWidth = w
    g.stroke()
  }
  function oval(x, y, w, h, f, c, b = 1) {
    g.beginPath()
    g.ellipse(x, y, w, h, 0, 0, TAU)
    if (f) {
      g.fillStyle = f
      g.fill()
    }
    if (c) {
      g.strokeStyle = c
      g.lineWidth = b
      g.stroke()
    }
  }
  function dot(x, y, d, c) {
    oval(x, y, d, d, c)
  }
  function tint(t, cs) {
    cs.forEach((c, i) => t.addColorStop(i / (cs.length - 1), c))
    return t
  }
  function grad(x, y, u, v, ...cs) {
    return tint(g.createLinearGradient(x, y, u, v), cs)
  }
  function glow(x, y, w, h, ...cs) {
    local(x, y, () => box(-1, -1, 2, 2, tint(g.createRadialGradient(0, 0, 0, 0, 0, 1), cs)), 0, w, h)
  }
  function rect(x, y, w, h, b) {
    let p = new Path2D()
    p.moveTo(x + b, y)
    p.arcTo(x + w, y, x + w, y + h, b)
    p.arcTo(x + w, y + h, x, y + h, b)
    p.arcTo(x, y + h, x, y, b)
    p.arcTo(x, y, x + w, y, b)
    p.closePath()
    return p
  }
  function type(s, x, y, font, color, tracking = 0) {
    g.save()
    g.font = font
    g.textAlign = 'center'
    g.textBaseline = 'alphabetic'
    let a = Array.from(s),
      ws = a.map((v) => g.measureText(v).width)
    x -= (ws.reduce((a, b) => a + b, 0) + (a.length - 1) * tracking) / 2
    for (let i = 0; i < a.length; i++) {
      g.fillStyle = color
      g.fillText(a[i], x + ws[i] / 2, y)
      x += ws[i] + tracking
    }
    g.restore()
  }
  // Negative, 1024 square. Backscattered light in wind-sheared vapour.
  const L = 683,
    B = 290
  function sky() {
    const c = canvas(512, 270),
      ctx = c.getContext('2d'),
      im = ctx.createImageData(512, 270),
      v = im.data
    for (let j = 0, k = 0; j < 270; j++)
      for (let i = 0; i < 512; i++) {
        const x = i * 2,
          y = j * 2,
          dx = x - L,
          dy = y - B,
          h = y / 520
        const warp = N(x / 240, y / 146),
          n = cloud(x / 207 + warp * 0.44, y / 105 + warp * 0.4),
          m = cloud(3 + x / 134, y / 30 + n * 2.1),
          fog = S(230, 490, y + 65 * n)
        const a = (x - 442) / 421,
          b = (y - 340) / 253,
          moon = exp(-a * a - b * b),
          den = sat(0.12 + h * 0.49 + moon * 0.35 + n * 0.59 + m * 0.15 * fog)
        const cold = den * (0.71 + 0.29 * moon) + 0.15 * fog + m * 0.065,
          dist = sqrt(dx * dx + dy * dy)
        const axis = dy + dx * 0.115,
          width = 6 + abs(dx) * 0.162
        const cone =
          exp((-axis * axis) / (width * width)) *
          (dx < 0 ? 1 : 0.39) *
          exp(-abs(dx) / 415) *
          (1 + n * 0.93 + m * 0.26)
        const amber = exp(-dist / 143) * 0.74 + cone * 0.56 + exp(-dist / 37) * 0.51
        const bank = fog * (0.41 + n * 0.57 + m * 0.74)
        v[k++] = 8 + cold * 113 + bank * 38 + amber * 154
        v[k++] = 25 + cold * 138 + bank * 32 + amber * 92
        v[k++] = 43 + cold * 137 + bank * 24 + amber * 30
        v[k++] = 255
      }
    ctx.putImageData(im, 0, 0)
    g.drawImage(c, 0, 0, 1024, 540)
  }
  function lamp(x, y, b = 1, red = false) {
    let c = red ? '#ff642b' : '#ffc36d'
    glow(x, y, 20 * b, 17 * b, c + '62', c + '18', c + '00')
    glow(x, y, 6 * b, 6 * b, c + 'ef', c + '54', c + '00')
    dot(x, y, 1.65 * b, red ? '#ff9a5d' : '#fff3b4')
    dot(x, y, 0.78 * b, '#fffbea')
  }
  function shore() {
    for (let j = 0; j < 3; j++) {
      let p = new Path2D()
      p.moveTo(0, 530)
      for (let x = 0; x <= 1024; x += 2) {
        let h = max(0, 1 - x / (565 - j * 85)) + 0.85 * max(0, (x - 730 - j * 37) / 310)
        let y =
          501 +
          j * 7 -
          h * (156 - 28 * j) +
          h * 98 * cloud(x / 177, 4 * j) +
          cloud(x / 67, 8 * j + 12) * 34 +
          r(-1.7, 1.7)
        p.lineTo(x, y)
      }
      p.lineTo(1024, 530)
      paint(p, ['#607d85a9', '#46636ce6', '#2e4b57'][j])
      glow(457, 492, 571, 78, '#b3c2bfb5', '#a0b5b65b', '#c1c6b500')
    }
    for (let i = 0; i < 99; i++) {
      let x = r(-22, 411),
        w = r(7, 29),
        h = r(4, 23) * (1.4 - x / 360),
        y = 501 - h
      box(x, y, w, h + 7, '#304d5988')
      if (rnd() < 0.3) box(x, y - r(4, 10), 3, 15, '#40596699')
      if (rnd() < 0.54) lamp(x, y + 3, r(0.26, 0.86))
    }
    for (let [x, y, s] of [
      [366, 504, 0.86],
      [235, 502, 0.73],
      [102, 494, 1.19],
    ])
      local(
        x,
        y,
        () => {
          let c = '#2d4852'
          line(-12, 0, 0, -54, c, 5)
          line(12, 0, 0, -54, c, 4)
          box(-9, -54, 19, 10, c)
          line(-17, -42, 51, -85, c, 3.6)
          line(-16, -42, -10, -70, c, 1.5)
          line(-10, -70, 51, -85, c, 1.13)
          line(-10, -70, 3, -52, c, 1.4)
          line(49, -84, 49, -44, c, 0.85)
          box(48, -44, 2, 4, c)
          lamp(-10, -70, 0.44, true)
        },
        0,
        s,
      )
    box(0, 505, 1024, 30, '#405965')
    glow(254, 490, 453, 98, '#aec1bd74', '#a1b8b65e', '#a4babc00')
    // Low quays, salt sheds and the lamps along the mole.
    for (let x = -20; x < 285;) {
      let w = r(31, 73),
        y = r(451, 489) + x * 0.06
      box(x, y, w, 528 - y, grad(x, y, x, 527, '#1e3741', '#182e38'))
      paint(`M${x - 4} ${y + 1}l${w * 0.33} -12h${w * 0.53}l${w * 0.22} 12Z`, '#253e48')
      for (let j = 6; j < w - 4; j += 9) {
        box(x + j, y + 7, 5, 9, rnd() < 0.23 ? '#c48950' : '#0e2633')
        line(x + j, y + 10, x + j + 5, y + 10, '#273432', 1.4)
      }
      x += w
    }
    for (let x of [34, 91, 127, 295, 324]) {
      let h = r(397, 464)
      line(x, h, x, 530, '#192e36', 2)
      line(x - 7, h + 6, x + 7, h + 6, '#1e363d', 2)
      paint(`M${x} ${h}q34 23 75 9`, null, '#193541', 0.86)
    }
    for (let x of [53, 134, 257, 314, 372, 451, 488, 520]) {
      let y = 515 - x * 0.015
      line(x, y - 21, x, y + 12, '#263e40', 1.5)
      lamp(x, y - 21, x > 389 ? 0.77 : 1.68)
    }
    glow(361, 511, 348, 49, '#b4bfb477', '#a8bbb54c', '#a0b4ad00')
  }
  function beacon() {
    local(L, B, () => {
      // Painted stone, shadowed return, iron gallery and Fresnel housing.
      const shaft = 'M-17 23H17Q20 136 32 198L-33 198Q-21 123 -17 23Z'
      const shade = grad(
        -27,
        0,
        26,
        0,
        '#615f52',
        '#c3b694',
        '#968e75',
        '#69706b',
        '#344951',
        '#1a303a',
        '#233841',
      )
      paint(shaft, shade)
      cut(shaft, () => {
        box(-30, 66, 60, 39, grad(-24, 0, 24, 0, '#633832', '#9c4d37', '#633933', '#382d30', '#182c35'))
        for (let y = 28; y < 200; y += 4.8) {
          line(-33, y, 35, y + r(-1, 1), '#0c1f273b', 0.83)
          for (let x = r(-30, -18); x < 32; x += r(9, 18)) line(x, y, x, y - 4, '#152b333b', 0.8)
        }
        for (let i = 0; i < 620; i++) {
          let x = r(-28, 28),
            y = r(23, 199)
          line(x, y, x + 0.1, y + r(1, 8), i % 4 ? '#0e253421' : '#fff3c121', r(0.36, 1.6))
        }
        box(-26, 24, 54, 26, grad(0, 24, 0, 50, '#0c191e', '#11253000'))
      })
      for (let y of [49, 84, 123, 161]) {
        box(-8, y, 6, 12, '#23323a')
        box(-7, y + 1, 4, 9, y === 123 ? '#ffce71' : '#111e26')
        line(-9, y + 12, -1, y + 12, '#d3b482', 1.25)
      }
      lamp(-5, 127, 0.88)
      paint('M-18 29L-27 18H27L18 29Z', '#192b30')
      box(-29, 15, 58, 5, '#192a32')
      line(-28, 15, 29, 15, '#d7a566', 1.35)
      for (let x = -27; x <= 27; x += 6) line(x, 5, x, 16, '#1c2c2e', 1.35)
      line(-28, 5, 28, 5, '#283230', 1.4)
      line(-28, 10, 28, 10, '#433830', 0.89)
      box(-14, -13, 28, 28, '#273337')
      box(-12, -11, 24, 20, '#ffe493')
      for (let x = -12; x < 14; x += 6) line(x, -12, x, 10, '#664129', 1.2)
      paint('M-20 -12Q-17 -16 -13 -17Q-9 -25 0 -27Q12 -24 15 -17L20 -12Z', '#1e2c30')
      line(-19, -12, 19, -12, '#101f27', 2.5)
      line(0, -27, 0, -45, '#273538', 1.6)
      dot(0, -29, 2, '#252c32')
      line(-6, -40, 6, -40, '#293738', 1.1)
      glow(0, 1, 121, 111, '#ffb449aa', '#ff9a381e', '#ff803000')
      glow(0, 0, 54, 51, '#fff8c4', '#ffbe589d', '#ff8b2400')
      glow(0, -1, 125, 4, '#fff8bfbd', '#ffd68639', '#ffce6600')
      glow(0, -1, 3, 43, '#fffad1aa', '#ffe28e00')
      oval(0, -1, 9, 7, '#fffde6')
    })
    for (let [x, y, s] of [
      [731, 451, 1],
      [809, 462, 0.84],
      [922, 473, 0.64],
    ])
      local(
        x,
        y,
        () => {
          box(-25, 0, 72, 39, '#23363a')
          paint('M-26 0L-5 -17L14 0V39H-26Z', grad(-26, 0, 14, 0, '#a08e6e', '#525959'))
          box(23, -23, 6, 16, '#243539')
          paint('M-32 2L-5 -21H32L53 2H13L-6 -16L-26 2Z', '#312e2b')
          line(-32, 1, -6, -20, '#c6ac80', 1.7)
          box(-13, 14, 9, 25, '#202e32')
          for (let a of [-20, 5, 22, 35]) {
            box(a, 9, 5, 10, '#f5b158')
            line(a, 13, a + 5, 13, '#392c21', 1)
            lamp(a + 2, 13, 0.78)
          }
        },
        0,
        s,
      )
    for (let i = 0; i < 9; i++) {
      let x = 847 + i * 20,
        y = r(431, 471)
      line(x, y, x, 503, '#2d3939', r(0.8, 2))
      if (i % 2) paint(`M${x} ${y + 4}q13 11 20 8`, null, '#1c3036', 0.84)
    }
    // Jagged breakwater, broken glints on the windward faces.
    let p = new Path2D()
    p.moveTo(486, 532)
    for (let x = 492; x <= 1032; x += 3) {
      let h = S(495, 681, x) * (50 + 11 * sin(x / 52))
      p.lineTo(x, 524 - h + cloud(x / 42, 1) * 20 + r(-3, 3))
    }
    p.lineTo(1032, 538)
    paint(p, grad(0, 463, 0, 532, '#2c3d3c', '#152b34', '#122631'))
    cut(p, () => {
      for (let i = 0; i < 1350; i++) {
        let x = r(490, 1024),
          y = r(459, 533),
          w = r(4, 24)
        paint(`M${x} ${y}l${w * 0.6} -4l${w * 0.4} 3l-2 6h${-w}Z`, i % 3 ? '#081e2b62' : '#63706c47')
        line(x, y, x + w * 0.6, y - 4, i % 5 ? '#64747048' : '#c2a17460', r(0.4, 1.6))
      }
    })
    glow(732, 496, 372, 89, '#93a69641', '#788c893d', '#879e9d00')
    glow(552, 519, 442, 42, '#c5c9ae5e', '#a6b5a43a', '#b6b99900')
    lamp(586, 490, 0.98, true)
    lamp(840, 483, 1.3)
    lamp(964, 478, 1.1)
  }
  // Water samples the actual skyline through a wind field. Capillary ripples,
  // broad swell and broken vertical caustics have different depth falloff.
  function water() {
    const src = g.getImageData(0, 0, 1024, 534).data,
      im = g.createImageData(1024, 495),
      v = im.data
    for (let j = 0, k = 0; j < 495; j++) {
      let t = j / 495,
        dx = 12 + 64 * t,
        dy = 1.24 + t * 9
      for (let x = 0; x < 1024; x++) {
        const u = x / dx,
          b = (j / dy) * 2.1 + j * 0.08,
          n = N(u, b),
          m = N(u * 2.9 + 14, b * 2.6 + n * 0.8),
          broad = N(u * 0.41, b * 0.38),
          f = n * 0.66 + m * 0.33 + broad * 0.47
        const xx = max(0, min(1023, round(x + (n + m) * (23 + 100 * t)))),
          yy = max(0, min(533, round(526 - j * 0.89 + f * (48 + 410 * t))))
        let z = 4 * (xx + yy * 1024)
        const wave = sat(0.39 + 1.06 * f + 0.2 * broad),
          reflect = 0.22 + wave * 0.49,
          base = (1 - t * 0.67) * (0.37 + 0.84 * wave),
          diff = (x - L + 3) / (14 + 133 * t),
          lane = 1 / (1 + diff * diff)
        const flash = lane * (0.16 + pow(sat((f + 0.18) * 1.65), 3) * 1.8) * (1.1 - 0.48 * t),
          silver = max(0, f - 0.26) * 95
        v[k++] = 7 + base * 25 + src[z] * reflect + flash * 181 + silver
        v[k++] = 18 + base * 41 + src[z + 1] * reflect + flash * 111 + silver
        v[k++] = 27 + base * 50 + src[z + 2] * reflect + flash * 34 + silver
        v[k++] = 255
      }
    }
    g.putImageData(im, 0, 529)
    for (let [x, w, len] of [
      [54, 11, 122],
      [135, 17, 117],
      [255, 10, 110],
      [374, 5, 62],
      [492, 6, 49],
      [587, 8, 70],
      [681, 29, 406],
      [751, 7, 94],
      [840, 13, 129],
      [964, 9, 126],
    ]) {
      for (let i = 0; i < len * 1.33; i++) {
        let t = rnd(),
          y = 532 + len * t,
          a = x + grain() * w * (0.69 + t * 2.9),
          s = r(0.4, 4 + 9 * t)
        opacity(r(0.07, 0.76) * (1 - t * 0.67), () =>
          line(a - s, y, a + s, y + r(-0.7, 0.7), i % 4 ? '#ffbd62' : '#fff2ad', r(0.42, 1.58) + t),
        )
      }
    }
    for (let i = 0; i < 1400; i++) {
      let x = r(0, 1024),
        y = r(532, 906),
        s = (r(2, 26) * (y - 480)) / 270
      line(x, y, x + s, y + r(-0.76, 0.76), i % 3 ? '#091e2b45' : '#bdccbf48', r(0.4, 1.7))
    }
  }
  function trawler(x, y, s) {
    local(
      x,
      y,
      () => {
        const c = '#10242c'
        for (let i = 0; i < 135; i++) {
          let u = r(-89, 84),
            v = r(1, 76)
          line(u, v, u + r(2, 17), v + r(-0.8, 0.7), '#071c295f', r(0.6, 3.4))
        }
        for (let [a, h] of [
          [-26, 126],
          [48, 73],
        ]) {
          line(a, -24, a, -h, c, 2.4)
          line(a, -h + 9, -87, -29, c, 1)
          line(a, -h + 11, 81, -32, c, 1)
          line(a - 16, -h + 27, a + 16, -h + 27, c, 2)
          lamp(a, -h, 0.62, true)
        }
        paint('M-83 -41Q-17 -19 86 -40L69 -6Q5 2 -69 -5Z', grad(0, -36, 0, 0, '#223436', '#0b1822', '#111f25'))
        paint('M-81 -39Q-19 -19 85 -39', null, '#897963', 2.4)
        paint('M-71 -10Q7 -5 72 -13', null, '#803f2b', 4)
        paint('M-12 -31V-61H30L36 -30Z', '#51605b')
        box(-16, -64, 49, 4, c)
        box(3, -76, 10, 13, c)
        for (let i = 0; i < 4; i++) box(-9 + i * 10, -57, 7, 12, i === 2 ? '#efaa56' : c)
        lamp(13, -51, 1.01)
        box(-49, -48, 18, 16, c)
        for (let i = 0; i < 7; i++) {
          let a = -72 + i * 21
          line(a, -32, a, -45, c, 1.3)
          if (i % 2) oval(a, -23, 6, 9, null, '#0e1b20', 3.6)
        }
        line(-72, -45, 56, -45, c, 1.1)
        lamp(-64, -45, 1.12)
        line(-98, -3, 101, -3, '#aea7866b', 1.4)
      },
      -0.022,
      s,
    )
  }
  function bird(x, y, s, a, far = 0) {
    local(
      x,
      y,
      () =>
        opacity(1 - far, () => {
          const dark = '#1a2930',
            rim = '#ffe3aa'
          paint(
            'M-4 3Q-23 -22 -41 -25Q-67 -31 -95 -10Q-72 -23 -54 -16Q-38 -10 -20 7L-9 9Z',
            grad(-47, -24, -51, -4, '#17252d', '#3d4845', '#655d4f'),
          )
          paint(
            'M-37 10L-13 2Q0 -4 16 2Q23 -5 32 -3Q37 -2 38 2L47 5L36 6Q30 12 21 11Q0 18 -16 10L-37 16L-30 11Z',
            grad(0, -3, 1, 17, '#ffe4aa', '#887d65', '#213038'),
          )
          paint(
            'M-8 6Q6 -29 40 -40Q65 -49 103 -69Q94 -58 73 -46L84 -50Q65 -34 46 -31Q31 -20 24 -7Q17 7 7 9Z',
            grad(35, -34, 44, -6, '#182830', '#435052', '#8c846c', '#434744'),
          )
          paint('M-4 1Q8 -29 40 -40Q72 -51 103 -69', null, rim, 1.87)
          paint('M-89 -14Q-49 -44 -13 -6', null, '#e3c995', 1.3)
          for (let i = 0; i < 8; i++) line(39 - i * 3, -36 + i * 2, 77 - i * 7, -45 + i * 4, '#12232e9c', 1.6)
          paint('M17 0Q30 -7 37 1L45 4', null, '#fff1ca', 1.6)
          dot(32, 1, 1.18, dark)
        }),
      a,
      s,
    )
  }
  function timber(x, y, s) {
    local(
      x,
      y,
      () => {
        for (let i = 0; i < 112; i++) {
          let a = r(-31, 23),
            b = r(0, 123)
          line(a, b, a + r(3, 19), b + r(-1, 1), '#0419259e', r(0.8, 3.9))
        }
        paint(
          'M-25 -166L-22 3Q2 8 26 2L24 -166Z',
          grad(-26, 0, 25, 0, '#766450', '#423d34', '#202e31', '#0c1b23', '#0e1a21'),
        )
        for (let i = 0; i < 120; i++) {
          let a = r(-21, 23),
            b = r(-162, -12)
          line(a, b, a + r(-1, 1), min(1, b + r(4, 72)), i % 3 ? '#070e187d' : '#8c765545', r(0.53, 2.1))
        }
        oval(0, -166, 25, 6, '#675c48', '#15232a', 2)
        line(-22, -168, 0, -171, '#e0b576', 2)
        for (let i = 0; i < 3; i++) {
          let b = -118 + i * 10
          paint(`M-25 ${b}q18 7 50 1`, null, '#0c171d', 11)
          paint(`M-25 ${b - 3}q18 7 50 1`, null, '#6e6047', 3.3)
        }
        for (let i = 0; i < 21; i++) {
          let a = r(-45, 35),
            b = r(-3, 9)
          line(a, b, a + r(2, 17), b, '#9bafa764', 1.4)
        }
      },
      0.021,
      s,
    )
  }
  // Wet stepped paving: a chipped edge, thin meniscus, small stones and
  // puddles of the beacon's reflection are evaluated in receding tread space.
  function quay() {
    const im = g.getImageData(0, 650, 1024, 374),
      v = im.data
    for (let j = 0, k = 0; j < 374; j++)
      for (let x = 0; x < 1024; x++, k += 4) {
        const y = 650 + j,
          rough = N(x * 0.06, y * 0.14) * 3 + N(x * 0.49, y * 0.51) * 2.2 + N(x * 0.016, y * 0.036) * 4
        const q = (y - 676 - 0.155 * x + rough) / (1 - x * 0.00029)
        if (q < 0) continue
        const row = q < 51 ? 0 : q < 122 ? 1 : q < 222 ? 2 : q < 353 ? 3 : 4,
          d = q - [0, 51, 122, 222, 353][row],
          w = 178 + row * 50
        const h = (x + row * 99 + y * 0.21 + rough * 1.46) / w,
          cr = min(h - floor(h), ceil(h) - h) * w
        const coarse = N(x * 0.029, y * 0.066),
          chips = N(x * 0.29, y * 0.34),
          grit = grain() * 9,
          wet = N(x * 0.015, y * 0.049) + N(x * 0.052, y * 0.19) * 0.46 + chips * 0.24
        const tint = 0.82 + N(floor(h), row + 11) * 0.35 + coarse * 0.47 + chips * 0.4
        const sky = (0.36 + 0.64 * S(-0.36, 0.45, wet)) * (0.54 + N(x * 0.009, y * 0.036)) * (1 - row * 0.085),
          amber = 1 / (1 + ((x - 682 + coarse * 42) / (48 + row * 22)) ** 2)
        const pool = S(-0.07, 0.32, wet + coarse * 0.27) * (0.6 + N(x * 0.031, y * 0.27)),
          lip = 1 - S(0, 5, d),
          light = 1 - S(0, 2, abs(d - 5.7))
        const quartz = pow(sat(chips + 0.22 + coarse * 0.53 + grain() * 0.24), 5) * 125
        const l = (0.23 + 0.77 * S(0.7, 5, cr)) * (1 - 0.78 * lip),
          warm = amber * (0.08 + pool * 1.24 + light * 0.43),
          b = grit + quartz + light * (26 + 48 * sky) + pool * 29
        v[k] = 7 + l * (12 * tint + sky * 59 + b + warm * 170)
        v[k + 1] = 14 + l * (22 * tint + sky * 85 + b + warm * 95)
        v[k + 2] = 21 + l * (28 * tint + sky * 98 + b + warm * 28)
      }
    g.putImageData(im, 0, 650)
    for (let i = 0; i < 800; i++) {
      let x = r(0, 1024),
        y = r(680 + 0.155 * x, 1024)
      line(
        x,
        y,
        x + r(1, 13),
        y + r(-0.66, 1.7),
        i % 4 ? '#0a18263c' : abs(x - 683) < 130 ? '#ffcd7d60' : '#c2d7d548',
        r(0.48, 1.4),
      )
    }
    for (let i = 0; i < 15; i++) {
      let x = r(325, 980),
        y = r(846, 1024)
      oval(x, y, r(4, 24), r(1, 3), null, '#b4bab232', 0.94)
    }
  }
  function hawser(p, w) {
    paint(p, null, '#08151c', w + 3)
    paint(p, null, '#403b30', w)
    g.save()
    g.setLineDash([w * 0.17, w * 0.24])
    paint(p, null, '#917047', w * 0.8)
    paint(p, null, '#3d352a', w * 0.49)
    g.restore()
  }
  function bollard() {
    local(
      131,
      837,
      () => {
        glow(32, 18, 213, 56, '#041016f7', '#08131dcc', '#091a2300')
        glow(5, 83, 81, 147, '#071520a1', '#10161e00')
        oval(0, 1, 103, 26, '#0a151c', '#192327', 6)
        oval(0, -8, 101, 24, '#242a28', '#0a1921', 4)
        for (let i = 0; i < 6; i++) {
          let a = (i * PI) / 3
          oval(77 * cos(a), 16 * sin(a) - 10, 8, 5, '#101921', '#62503a', 1.5)
        }
        const p =
          'M-76 -138Q-91 -150 -82 -169Q-73 -192 -28 -196Q33 -202 68 -174Q91 -155 76 -132Q70 -124 47 -122Q33 -55 62 -18Q3 9 -58 -17Q-36 -69 -53 -125Z'
        paint(p, grad(-80, 0, 85, -5, '#111b23', '#27343a', '#0d181e', '#07121b', '#152128', '#594533', '#967550'))
        cut(p, () => {
          glow(-29, -181, 142, 47, '#88948e', '#425356', '#141c2200')
          for (let i = 0; i < 2300; i++) {
            let x = r(-82, 80),
              y = r(-199, 0)
            dot(x, y, r(0.4, 2.7), i % 5 ? '#070d1849' : '#af60334f')
          }
          paint('M-81 -143Q-12 -111 78 -141', null, '#050e16ba', 7)
          paint('M0 -195Q63 -190 78 -154', null, '#f4b95c', 4)
          paint('M46 -123Q34 -64 61 -21', null, '#ad7842', 3)
        })
        for (let i = 0; i < 3; i++) hawser(`M-52 ${-93 + i * 16}Q-12 ${-66 + i * 15} 49 ${-90 + i * 15}`, 15)
        hawser('M48 -56C-7 -25 -131 -58 -215 -123', 21)
        paint('M45 -53C-85 33 32 96 -73 133Q-120 152 -220 157', null, '#07141ab8', 33)
        hawser('M39 -60C-93 19 20 87 -79 124Q-123 141 -220 146', 24)
      },
      -0.055,
      1.02,
    )
  }
  // Halation from the bright parts of the negative at three optical scales,
  // slight channel misregistration, silver grain and isolated dust on the scan.
  function print() {
    const raw = g.getImageData(0, 0, 1024, 1024),
      a = raw.data,
      hot = canvas(256, 256),
      h = hot.getContext('2d')
    h.drawImage(g.canvas, 0, 0, 256, 256)
    let lights = h.getImageData(0, 0, 256, 256),
      b = lights.data
    for (let i = 0; i < b.length; i += 4) {
      let z = S(131, 236, b[i] * 0.66 + b[i + 1] * 0.34)
      b[i] *= z
      b[i + 1] *= z
      b[i + 2] *= z
    }
    h.putImageData(lights, 0, 0)
    const soft = canvas(766, 766)
    soft.getContext('2d').drawImage(g.canvas, 0, 0, 766, 766)
    opacity(0.42, () => put(soft, 0, 0, 1024, 1024))
    g.save()
    g.globalCompositeOperation = 'screen'
    for (let [size, p] of [
      [183, 0.21],
      [64, 0.23],
      [20, 0.22],
    ]) {
      let c = canvas(size, size)
      c.getContext('2d').drawImage(hot, 0, 0, size, size)
      opacity(p, () => put(c, 0, 0, 1024, 1024))
    }
    g.restore()
    let scan = g.getImageData(0, 0, 1024, 1024),
      v = scan.data
    for (let y = 0, k = 0; y < 1024; y++)
      for (let x = 0; x < 1024; x++, k += 4) {
        let u = x / 512 - 1,
          t = y / 512 - 1,
          d = u * u + t * t,
          fall = 1.03 - 0.103 * d - 0.054 * d * d,
          shift = x < 1 || x > 1022 ? 0 : x < 512 ? -4 : 4
        const n =
            (grain() * 16 + N(x * 0.54, y * 0.54) * 13 + N(x * 0.15, y * 0.15) * 6) * (0.65 + v[k + 1] * 0.003),
          f = fall * (1 + 0.018 * N(x / 73, y / 73))
        v[k] = 7 + (v[k] * 0.84 + a[k + shift] * 0.16) * f * 0.995 + n + r(-3, 3)
        v[k + 1] = 6 + v[k + 1] * f * 0.984 + n
        v[k + 2] = 8 + (v[k + 2] * 0.87 + a[k + 2 - shift] * 0.13) * f * 0.948 + n + r(-4, 4)
      }
    g.putImageData(scan, 0, 0)
    for (let i = 0; i < 305; i++) {
      let x = r(0, 1024),
        y = r(0, 1024),
        w = r(0.33, 1.52)
      line(x, y, x + r(-1, 1), y + r(0, 2.3), i % 3 ? '#f4ecd480' : '#0b152467', w)
    }
    for (let i = 0; i < 9; i++) {
      let x = r(0, 1024),
        y = r(0, 1024)
      paint(`M${x} ${y}q${r(-10, 10)} 7 ${r(-9, 9)} 13`, null, '#fffae55b', 0.82)
    }
  }
  function negative() {
    return plate(1024, 1024, () => {
      sky()
      shore()
      beacon()
      water()
      trawler(324, 546, 0.44)
      trawler(168, 575, 1.05)
      glow(354, 534, 504, 82, '#9eb5b057', '#8ca5a431', '#b2bbb600')
      bird(214, 195, 0.33, 0.28, 0.43)
      bird(452, 353, 0.43, 0.12, 0.19)
      bird(395, 370, 0.23, -0.17, 0.35)
      bird(316, 278, 0.96, -0.13)
      timber(863, 671, 0.56)
      timber(958, 750, 1.18)
      hawser('M852 607Q893 636 936 616Q978 633 1042 601', 6)
      quay()
      bollard()
      print()
    })
  }
  // Stock and printing. The edges are abraded back to the kraft substrate.
  function paper(c, color, amount, linen = 0) {
    const w = c.width,
      h = c.height,
      d = c.d,
      im = g.createImageData(w, h),
      a = im.data
    for (let j = 0, k = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        let x = i / d,
          y = j / d,
          n =
            (N(x / 88, y / 95) * 15 +
              N(x / 21, y / 20) * 9 +
              N(x / 3.2, y / 3.2) * 10 +
              grain() * 14 +
              linen * (sin(3.25 * y + 0.6 * sin(x * 0.04)) * 2.2 + cos(2.17 * x) * 1.1)) *
            amount
        a[k++] = color[0] + n
        a[k++] = color[1] + n
        a[k++] = color[2] + n
        a[k++] = 255
      }
    g.putImageData(im, 0, 0)
  }
  function fibres(w, h, n, c1, c2) {
    for (let i = 0; i < n; i++) {
      let x = r(0, w),
        y = r(0, h),
        t = r(0, TAU),
        l = r(0.3, 5)
      line(x, y, x + l * cos(t), y + l * sin(t), i % 3 ? c1 : c2, r(0.18, 0.86))
    }
  }
  const sleeve =
    'M4 1L242 1C259 1 261 56 318 56C372 56 379 1 394 1L630 1Q635 1 635 6L635 606L633 625L628 631L13 631L3 628L1 619L1 4Z'
  const brass = '#d2ad6e',
    cream = '#f2dfb8',
    teal = '#162e32',
    mono = '"Courier New",Courier,monospace',
    sans = '"Helvetica Neue",Arial,sans-serif'
  function die() {
    // Five bands of sunset, a chased brass lens and a tern in reserve.
    const foil = grad(-130, -130, 122, 107, '#94673b', '#efd9a3', '#b88751', '#e1c292', '#a67942')
    for (let j = 0; j < 120; j++) {
      let a = (j * TAU) / 120,
        h = j % 5 ? 127 : j % 15 ? 131 : 138
      line(121 * cos(a), 121 * sin(a), h * cos(a), h * sin(a), foil, j % 5 ? 0.89 : 1.8)
    }
    for (let v of [115, 118, 143]) oval(0, 0, v, v, null, foil, v === 115 ? 2 : 1)
    for (let j of [-1, 1]) {
      line(j * 152, 0, j * 242, 0, brass, 1.3)
      line(j * 159, 6, j * 211, 6, brass, 0.72)
      line(j * 159, -6, j * 211, -6, brass, 0.72)
      dot(j * 251, 0, 2.9, brass)
    }
    const p = new Path2D()
    p.arc(0, 0, 107, 0, TAU)
    cut(p, () => {
      box(-108, -108, 216, 135, grad(0, -109, 0, 17, '#f2c279', '#e18b46', '#c75531', '#ac3926'))
      for (let i = 0; i < 12; i++) {
        let y = -6 + i * 3.2
        box(-110, y, 220, 0.49 + i * 0.15, '#222f2d')
      }
      for (let i = 0; i < 19; i++) {
        let y = 30 + i * 4.45
        line(-107, y, 107, y, foil, 1.36)
        for (let j = 0; j < 6; j++) {
          let x = r(-92, 81)
          line(x, y, x + r(3, 38), y, teal, 2)
        }
        let w = (112 - y) * r(0.12, 0.55)
        line(-w, y, w, y, cream, 1.75)
      }
    })
    const gull =
      'M-158 9C-108 -31 -81 -51 -53 -46Q-22 -42 -8 -28C12 -51 55 -62 87 -67Q123 -72 159 -94Q139 -71 103 -58L126 -65Q120 -59 86 -49Q58 -39 40 -20Q19 1 2 1L-36 19L-19 2L-69 12L-35 -5Q-54 -24 -72 -24Q-99 -23 -158 9Z'
    paint(gull, teal, teal, 8)
    paint(gull, cream)
    paint('M-62 -39Q-34 -40 -10 -19Q16 -45 68 -56Q24 -41 4 -13Q-4 -1 -18 -8Q-31 -31 -62 -39', teal)
    paint('M0 -7Q30 -36 64 -43Q37 -31 22 -14Q9 -3 0 -7', '#b88046')
    for (let [x, y, s] of [
      [-112, -98, 8],
      [139, -48, 5],
      [104, 91, 8],
      [-137, 62, 4],
    ])
      local(x, y, () => paint('M0 -1Q.06 -.08 .78 0Q.08 .07 0 1Q-.07 .06 -.78 0Q-.09 -.04 0 -1', cream), 0, s)
  }
  function sleeveFront() {
    const stock = plate(636, 632, (c) => paper(c, [26, 46, 48], 1.05, 1), PD)
    return plate(
      636,
      632,
      () => {
        cut(sleeve, () => {
          put(stock)
          box(0, 0, 636, 632, grad(0, 0, 632, 579, '#9eb39c27', '#05131312', '#040b1138', '#00081194'))
          fibres(636, 632, 16700, '#030b1048', '#f6d59735')
          for (let i = 0; i < 36; i++) {
            let x = r(0, 636),
              y = r(0, 632)
            glow(x, y, r(12, 105), r(11, 67), i % 3 ? '#bca06b0d' : '#110b0828', '#aa8c5400')
          }
          paint(rect(21, 21, 594, 590, 4), null, '#ae8956', 1.2)
          paint(rect(25, 25, 586, 582, 3), null, '#bc975f99', 0.78)
          box(220, 10, 198, 70, grad(0, 10, 0, 80, '#192e2e', '#172b2d'))
          paint('M217 21H230C252 21 260 75 318 75S384 21 405 21H423', null, '#ae8956', 1.2)
          paint('M219 25H230C250 25 259 79 318 79S386 25 405 25H423', null, '#bc975f99', 0.78)
          type('DSH  TAVERN', 124, 62, 'bold 17px ' + sans, brass, 2.4)
          type('SERIES  /  05', 512, 62, 'bold 17px ' + mono, brass, 1.35)
          local(318, 239, die)
          type('MIST HARBOR', 318, 459, 'bold 61px ' + sans, '#090f11', 4.3)
          type('MIST HARBOR', 318, 457.4, 'bold 61px ' + sans, cream, 4.3)
          type('INSTANT COLOR FILM', 318, 501, 'bold 21px ' + sans, brass, 4.46)
          for (let j of [-1, 1]) {
            line(318 + j * 179, 493, 318 + j * 251, 493, brass, 1)
            dot(318 + j * 170, 493, 2, brass)
          }
          const inks = ['#973630', '#c45732', '#d98a42', '#dfba6d', '#8baba0', '#417678']
          for (let i = 0; i < 6; i++) box(25, 532 + i * 5.3, 586, 5.4, inks[i])
          type('M H   •   0 8 8   /   1 0 7', 318, 591, 'bold 17px ' + mono, '#d0b98d', 1.25)
          // Incomplete ink transfer, paper polish, keys and small creases.
          for (let i = 0; i < 19800; i++) {
            let x = r(12, 625),
              y = r(20, 615)
            line(x, y, x + r(0.2, 2.3), y + r(-0.72, 0.72), i % 5 ? '#13242780' : '#e5cea448', r(0.2, 1.1))
          }
          for (let j = 0; j < 4; j++)
            local(
              j === 1 || j === 2 ? 636 : 0,
              j >= 2 ? 632 : 0,
              () => {
                box(0, 0, 636, 23, grad(0, 0, 0, 23, '#070d12c9', '#ead3a439', '#c09a5d0c', '#311c0d00'))
                for (let i = 0; i < 1820; i++) {
                  let x = r(0, 636),
                    y = pow(rnd(), 4) * r(1, 18) + abs(N(x / 43, j)) * 4
                  line(x, y, x + r(0.2, 6), y + r(-1.1, 1.1), i % 3 ? '#d5bc8d77' : '#291f1894', r(0.27, 1.36))
                }
                for (let i = 0; i < 41; i++) {
                  let x = r(0, 636),
                    y = r(0, 25)
                  line(x, y, x + r(-37, 44), y + r(-7, 9), '#edd59d4d', r(0.24, 1.33))
                }
              },
              (j * PI) / 2,
            )
          for (let [x, y, dx, dy] of [
            [0, 556, 72, 77],
            [0, 562, 54, 61],
            [635, 531, -78, 105],
            [635, 62, -53, -62],
            [0, 96, 89, -96],
            [621, 140, 13, 321],
          ]) {
            let p = `M${x} ${y}q${dx * 0.6 + 5} ${dy * 0.52} ${dx} ${dy}`
            paint(p, null, '#0c141567', 4)
            local(1, -1.4, () => paint(p, null, '#dac19265', 1.35))
            for (let i = 0; i < 76; i++) {
              let t = rnd()
              dot(x + dx * t + r(-3, 4), y + t * dy + r(-2, 2), r(0.26, 1.7), '#ddbd8b47')
            }
          }
          glow(0, 627, 101, 134, '#be966ab0', '#89633a2b', '#5e3c1100')
          glow(630, 614, 70, 108, '#cfb8966b', '#89633a00')
          for (let x of [11, 625]) {
            box(x - 6, 0, 16, 630, grad(x - 6, 0, x + 10, 0, '#020c1200', '#0511137a', '#e8d2a02b', '#00000000'))
          }
        })
        paint(sleeve, null, '#473623', 2.1)
        local(0, 1.25, () => paint(sleeve, null, '#d4b990a6', 1.24))
      },
      1.75,
    )
  }
  function liner() {
    return plate(
      636,
      661,
      () => {
        paint(
          rect(1, 1, 634, 659, 7),
          grad(0, 0, 0, 164, '#897553', '#51493a', '#1a1e19', '#0b1213'),
          '#3d3424',
          2,
        )
        fibres(636, 135, 4500, '#170f0b52', '#f5d29340')
        line(5, 2, 628, 2, '#dbbd8a', 1.34)
        box(10, 8, 616, 130, grad(10, 0, 627, 0, '#120f0d8c', '#0f1a1b00', '#1914117a'))
      },
      PD,
    )
  }
  // Separate nib trajectories, not a handwriting font. Points are x,y,pressure.
  const pen = {
    白: [
      '49 1 3 46 10 6 30 26 2',
      '16 24 3 20 34 6 21 91 5 24 96 1',
      '19 31 2 49 24 4 78 20 7 82 25 6 75 89 6 72 94 2 66 86 1',
      '22 58 4 44 54 5 64 52 2',
      '22 86 3 54 81 5 73 82 3',
    ],
    鹭: [
      '11 5 2 14 20 4',
      '12 7 2 38 3 4 36 15 3 15 18 3',
      '27 17 3 26 36 5',
      '30 26 4 41 23 2',
      '10 26 3 12 40 4 42 32 2',
      '66 1 4 58 12 4 45 24 1',
      '60 11 2 84 6 4 85 10 3 65 26 5 40 39 1',
      '53 18 2 78 28 4 99 30 1',
      '57 35 3 60 48 3',
      '58 36 2 84 32 4 81 44 3 60 47 2',
      '43 42 5 35 55 1',
      '24 54 2 24 64 4 20 78 3 56 72 3 84 70 5 77 92 6 73 97 3 61 90 1',
      '25 57 2 65 50 4 72 52 4 66 65 4 59 62 1',
      '39 59 3 47 65 4',
      '6 89 4 33 84 4 60 82 1',
    ],
    岛: [
      '48 2 6 44 12 5 31 22 1',
      '21 19 3 21 39 5 17 57 4 39 53 3 85 47 6 88 52 4 78 90 6 72 97 3 60 88 1',
      '23 23 2 67 14 5 72 18 6 65 40 5 56 36 1',
      '36 28 4 47 36 5 41 39 1',
      '13 70 3 12 88 5 26 82 3 60 77 3',
      '37 59 5 36 79 4',
      '62 62 3 60 81 5',
    ],
    '，': ['27 77 5 31 83 7 25 93 4 15 101 1'],
    潮: [
      '11 13 3 22 20 6 18 23 1',
      '4 41 4 15 46 5',
      '5 81 3 12 86 6 23 55 1',
      '24 24 3 57 17 3',
      '42 3 5 39 34 3',
      '27 33 3 31 63 5',
      '29 36 3 54 29 4 55 34 5 51 58 4 31 62 2',
      '33 49 3 49 44 2',
      '17 78 3 57 68 4',
      '41 61 4 38 98 2',
      '63 15 4 64 51 4 58 79 4 47 94 1',
      '64 18 2 88 10 6 91 14 4 88 90 5 85 96 4 75 86 1',
      '67 40 3 84 35 3',
      '65 60 4 84 55 2',
    ],
    退: [
      '10 13 3 21 22 7 21 26 1',
      '3 47 3 24 40 6 23 46 4 14 60 4 24 64 4 17 78 2',
      '7 86 2 21 76 5 35 76 5 68 87 7 102 87 1',
      '39 12 3 42 22 5 39 73 6 55 61 1',
      '42 15 2 77 6 5 79 11 5 72 40 5 43 46 3',
      '44 30 3 70 23 3',
      '86 39 5 78 48 5 63 54 1',
      '50 47 2 62 57 4 84 71 7 91 72 1',
    ],
    之: [
      '40 5 3 55 16 7 53 21 2',
      '13 38 3 64 27 5 78 27 6 75 34 5 51 54 4 23 75 1',
      '6 87 2 20 73 5 30 70 4 52 80 6 82 87 8 101 84 1',
    ],
    前: [
      '26 7 3 36 21 6 32 25 1',
      '71 1 5 64 14 6 50 26 1',
      '5 34 4 45 26 4 93 19 3',
      '17 44 3 19 57 5 16 96 2',
      '21 45 2 43 37 5 46 42 4 42 92 6 38 96 4 30 86 1',
      '20 61 3 39 54 2',
      '20 77 3 40 70 3',
      '62 38 4 61 69 4',
      '83 29 4 81 74 5 78 92 6 75 97 3 62 86 1',
    ],
    '。': ['29 79 3 20 78 4 14 88 4 19 95 5 31 93 4 35 85 3 28 79 2'],
    林: [
      '5 39 3 45 27 4',
      '31 6 5 32 25 5 26 95 3',
      '27 36 4 17 58 5 1 74 1',
      '29 42 2 44 53 5',
      '41 39 3 71 30 5 96 28 2',
      '70 1 4 71 20 6 65 99 2',
      '67 33 4 52 61 5 33 83 1',
      '70 38 3 81 60 4 95 75 7 103 76 1',
    ],
    屿: [
      '6 38 3 8 71 5 33 62 3',
      '22 14 4 20 64 3',
      '36 31 3 34 67 4',
      '48 25 3 92 16 3',
      '54 5 5 49 33 4 43 52 5 82 45 4 92 45 6 83 86 6 76 97 4 64 87 1',
      '33 76 3 70 66 3',
    ],
  }
  function stroke(str) {
    let pts = str.split(' ').map(Number)
    const point = (i) => {
      i = min(pts.length - 3, max(0, i))
      return pts.slice(i, i + 3)
    }
    let left = [],
      right = []
    for (let i = 0; i < pts.length - 3; i += 3) {
      let a = point(i - 3),
        b = point(i),
        c = point(i + 3),
        d = point(i + 6)
      for (let j = 0; j <= 13; j++) {
        let t = j / 13,
          t2 = t * t
        let f = (k) =>
          0.5 *
          (2 * b[k] +
            (-a[k] + c[k]) * t +
            (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 +
            (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * t2 * t)
        let x = f(0),
          y = f(1),
          rad = f(2) * 0.54 + r(-0.19, 0.19),
          u = atan2(c[1] - b[1], c[0] - b[0])
        let dx = sin(u) * rad,
          dy = cos(u) * rad
        left.push([x - dx, y + dy])
        right.push([x + dx, y - dy])
      }
    }
    const p = new Path2D()
    for (let [x, y] of left.concat(right.reverse())) p.lineTo(x, y)
    p.closePath()
    paint(p, '#102f49ea', '#20394d70', 0.93)
  }
  function script(s, x, y, size) {
    local(
      x,
      y,
      () => {
        let u = 0
        for (let a of s) {
          local(
            u,
            r(-5, 5),
            () => {
              g.transform(1, 0, -0.115, 1, 7, 0)
              for (let v of pen[a]) stroke(v)
            },
            r(-0.084, 0.072),
            r(0.95, 1.07),
            r(0.94, 1.05),
          )
          u += a === '，' ? 51 : 110
        }
      },
      -0.056,
      size / 100,
    )
  }
  const W = 576,
    H = 700,
    F = 524,
    frame = rect(26, 25, F, F, 4)
  function drawInscription() {
    if (inscription === '白鹭岛，潮退之前。——林屿') {
      script('白鹭岛，潮退之前。', 44, 586, 47)
      local(308, 665, () => stroke('0 0 1 34 -1 2 76 -2 2 103 -1 1'), -0.052)
      script('林屿', 421, 626, 49)
    } else
      local(
        44,
        618,
        () => {
          g.font = '38px KaiTi, STKaiti, serif'
          g.fillStyle = '#102f49'
          g.textAlign = 'left'
          g.fillText(fields[1], 0, 0, 490)
          g.textAlign = 'right'
          g.font = '29px KaiTi, serif'
          g.fillText(fields[2], 480, 53, 420)
        },
        -0.045,
      )
  }
  function composeBack(base) {
    return plate(W, H, () => {
      put(base, 0, 0, W, H)
      drawInscription()
    }, base.d || PD)
  }
  function stock(back) {
    return plate(
      W,
      H,
      (c) => {
        paper(c, back ? [229, 222, 200] : [246, 243, 231], back ? 0.61 : 0.49, 0.36)
        box(0, 0, W, H, grad(0, 0, W, 670, '#ffe8ad22', '#ffffff1e', '#bdbca51a', '#ae84431e'))
        fibres(W, H, 3400, '#71532517', '#fffcee74')
        for (let j = 0; j < 4; j++)
          local(
            j === 1 || j === 2 ? W : 0,
            j >= 2 ? H : 0,
            () => {
              let l = j % 2 ? H : W
              box(0, 0, l, 8, grad(0, 0, 0, 8, '#785e385b', '#fffef2a2', '#bd935b12', '#c8b88100'))
              for (let i = 0; i < 55; i++) {
                let x = r(0, l),
                  y = r(0, 3)
                line(x, y, x + r(0.5, 10), y, '#94764741', r(0.32, 1.08))
              }
            },
            (j * PI) / 2,
          )
        if (!back) {
          paint(rect(24, 23, 528, 528, 5), null, '#fffefa', 2.4)
          paint(rect(25.4, 24.4, 525.2, 525.2, 4.4), '#a59e8a', '#756c5570', 1.18)
          box(
            3,
            552,
            W - 6,
            142,
            grad(0, 552, 0, 694, '#604c2f0b', '#fffdf64d', '#fffef810', '#c4b08a13', '#fffdeb72', '#87775b20'),
          )
          for (let x of [21, 555])
            box(x - 6, 553, 12, 139, grad(x - 6, 0, x + 6, 0, '#907b5900', '#aa926316', '#fffffb80', '#b0a57800'))
          line(4, 688, 572, 688, '#998d7030', 0.91)
          line(4, 690, 572, 690, '#fffef89a', 1.35)
          glow(534, 639, 132, 59, '#b88b4111', '#b98b3900')
        } else {
          const well = rect(18, 15, 540, 533, 2)
          paint(well, grad(64, 21, 492, 576, '#433f38', '#282a2a', '#211f1d', '#302d28'), '#b7a684', 2)
          cut(well, () => {
            glow(66, 146, 534, 372, '#9d907625', '#8c887300')
            fibres(W, 550, 24500, '#00050b35', '#cfbd9322')
            for (let i = 0; i < 123; i++) {
              let x = r(3, 557),
                y = r(9, 543)
              line(x, y, x + r(-3, 3), y + r(-29, 29), '#cebc9517', r(0.23, 0.86))
            }
            for (let y = 50; y < 536; y += 98)
              for (let x = 27; x < 540; x += 124)
                local(x, y, () => type('DSH    05', 0, 0, 'bold 11px ' + mono, '#d0c09610', 1), -0.53)
            box(19, 16, 540, 17, '#0b0b0ba1')
            box(20, 521, 536, 27, '#100e0db8')
            line(25, 520, 551, 520, '#d3be8b52', 1)
            type('05   7 1 9   4 0 3   —   M H   /   8 8', 289, 541, '14px ' + mono, '#d6c49d9c', 1.55)
            for (let x of [18, 544]) {
              box(x, 15, 14, 536, grad(x, 0, x + 14, 0, '#181919', '#786d58', '#3b3933'))
              for (let j = 17; j < 548; j += 3.7) line(x, j, x + 14, j + 2, '#0607078c', 0.91)
            }
          })
          for (let y of [9, 553, 558, 690]) {
            line(1, y, 575, y, '#725b3946', 1.25)
            line(2, y + 1.32, 574, y + 1.32, '#fffcdf', 1.52)
          }
          for (let x of [10, 566]) {
            line(x, 0, x, 554, '#9186687a', 0.92)
            line(x + 1, 0, x + 1, 554, '#fff8dfec', 1.8)
          }
          if (host) drawInscription()
        }
        paint(rect(1, 1, W - 2, H - 2, 3), null, '#907c5c66', 1.18)
      },
      PD,
    )
  }
  // Silver to dye. Very low contrast transfer first, then unequal diffusion
  // and development times for the three dye layers. Only time changes the grain.
  function darkroom(image) {
    const n = F * F,
      c = canvas(F, F),
      ctx = c.getContext('2d')
    ctx.drawImage(image, 0, 0, F, F)
    const rgb = ctx.getImageData(0, 0, F, F).data,
      delay = new Uint8Array(n),
      base = new Uint8Array(n),
      gray = new Uint8Array(n)
    for (let y = 0, i = 0; y < F; y++)
      for (let x = 0; x < F; x++, i++) {
        let a = i * 4
        delay[i] = round(
          63 * sat(0.52 + 0.7 * cloud(x / 121, y / 88) + 0.13 * N(x * 0.05, y * 0.03) + 0.35 * (0.5 - y / F)),
        )
        base[i] = 186 + grain() * 5 + 7 * N(x / 82, y / 95) + 3 * N(x / 6, y / 7)
        gray[i] = rgb[a] * 0.25 + rgb[a + 1] * 0.64 + rgb[a + 2] * 0.11
      }
    const blank = ctx.createImageData(F, F)
    for (let i = 0, k = 0; i < n; i++) {
      let b = base[i]
      blank.data[k++] = b + 4
      blank.data[k++] = b + 4
      blank.data[k++] = b
      blank.data[k++] = 255
    }
    ctx.putImageData(blank, 0, 0)
    return { c, rgb, base, delay, gray }
  }
  function develop(room, dev, t) {
    const { base, gray, delay, rgb } = room,
      { data } = dev.im,
      curve = dev.curve
    for (let j = 0; j < 64; j++) {
      let p = t - (j / 63 - 0.5) * 0.245,
        k = j * 4
      curve[k] = S(0.1, 0.79, p)
      curve[k + 1] = S(0.27, 0.88, p)
      curve[k + 2] = S(0.19, 0.91, p)
      curve[k + 3] = S(0.35, 0.96, p)
    }
    for (let i = 0, k = 0; i < base.length; i++, k += 4) {
      let j = delay[i] * 4,
        a = curve[j],
        v = base[i],
        l = gray[i] * 0.87 + 23,
        b = mix(v, l, a)
      data[k] = mix(b + 4, rgb[k], curve[j + 1])
      data[k + 1] = mix(b + 4, rgb[k + 1], curve[j + 2])
      data[k + 2] = mix(b, rgb[k + 2], curve[j + 3])
      data[k + 3] = 255
    }
    dev.ctx.putImageData(dev.im, 0, 0)
  }
  function compose(target, stage, t) {
    const old = g
    g = target.getContext('2d')
    g.setTransform(target.d, 0, 0, target.d, 0, 0)
    put(plates.face)
    cut(frame, () => {
      put(stage, 26, 25, F, F)
      if (t > 0.78 && t < 1) opacity(S(0.78, 1, t), () => put(plates.image, 26, 25, F, F))
      box(26, 25, F, F, grad(63, 31, 488, 540, '#fffbe918', '#f7f6ce02', '#fafbe700', '#fffede09'))
      box(26, 25, F, 7, grad(0, 25, 0, 32, '#120e0db0', '#1f100e19', '#332b2300'))
      box(26, 25, 5, F, grad(26, 0, 31, 0, '#120e0d7a', '#211e1c00'))
      line(29, 548, 548, 548, '#fff7dc7a', 1.24)
      line(549, 28, 549, 544, '#cfd7ce64', 1)
    })
    g = old
  }
  function shadow(w, h, blur, a) {
    return plate(w + 144, h + 144, () => {
      g.shadowBlur = blur
      g.shadowColor = `rgba(37,23,12,${a})`
      g.shadowOffsetY = 7
      paint(rect(72, 72, w, h, 5), '#a29175')
    })
  }
  function make(base) {
    seed = 517207
    const image = photo
      ? plate(1024, 1024, () => drawCoverImage(g, photo, 0, 0, 1024, 1024, block.image?.focus))
      : base?.negative || negative()
    plates = {
      image,
      room: darkroom(image),
      face: base?.face || stock(false),
      back: base?.back ? composeBack(base.back) : stock(true),
      sleeve: base?.sleeve || sleeveFront(),
      liner: base?.liner || liner(),
      cs: shadow(634, 658, 24, 0.35),
      ps: shadow(W, H, 27, 0.32),
      blank: canvas(W, H, PD),
      full: canvas(W, H, PD),
    }
    compose(plates.blank, plates.room.c, 0)
    compose(plates.full, image, 1)
    g = null
  }
  // A moving print runs between liner and die-cut face. Slice width and foreshortening
  // depend on distance from the mouth. A second highlight travels with curvature.
  function drawPull(p, front, drag, speed, bias, quiet) {
    const open = S(0.755, 1, p),
      lift = sin(p * PI),
      rim = 176 + 760 * p,
      top = 71 - 48 * (1 - exp(-6 * p)) + 31 * open
    const angle = mix(-0.049, 0.038, open) + 0.028 * lift,
      scale = 1 + 0.088 * open,
      flex = quiet ? 0 : sat(lift * 0.72 + abs(speed) * 0.23 + drag * 0.24) * (1 - open),
      slide = flex * bias * 11
    local(
      400,
      436,
      () => {
        const y = rim - 436,
          ty = top - 436
        if (p < 1) {
          put(plates.cs, -389, y - 100)
          put(plates.liner, -318, y - 29)
          box(-313, y - 19, 626, 99, grad(0, y - 19, 0, y + 60, '#100e0700', '#090f12a8'))
        }
        local(
          slide,
          ty,
          () => {
            if (open > 0.03) opacity(open, () => put(plates.ps, -360, -70))
            if (open < 1) {
              box(-297, 4, 594, 694, grad(-297, 0, 297, 0, '#110c0800', '#2010047a', '#2816097a', '#28150900'))
              box(-288, 3, 579, 698, '#301e1577')
            }
            const bow = flex * (17 + min(13, abs(speed) * 5)),
              sgn = speed < -0.12 ? -1 : 1
            function sample(u) {
              let v = u / H,
                z = sin(PI * v)
              return {
                x: slide * (0.73 - v) * 1.1 + flex * 3 * z,
                y: u + bow * 0.33 * (1 - v) - bow * 0.24 * z,
                k: 1 + 0.002 * flex + 0.036 * z * flex,
                slant: sgn * flex * (0.009 + 0.013 * bias) * (1 - v),
              }
            }
            if (flex < 0.014) {
              box(-288, 2, W, H + 2.7, '#89765c')
              box(-288, 2, W, H + 1.5, '#d7cdb2')
              put(front, -288, 0)
            } else {
              for (let u = 0; u < H; u += 7) {
                let a = sample(u),
                  b = sample(u + 7),
                  w = W * a.k,
                  h = b.y - a.y
                g.save()
                g.transform(1, a.slant, 0, 1, a.x, a.y)
                if (u === 693) {
                  box(-w / 2, 3, w, h + 1, '#988260')
                  box(-w / 2, 2, w, h + 1, '#dfd3b8')
                }
                g.drawImage(front, 0, u * front.d, front.width, 7 * front.d, -w / 2, 0, w, h + 0.84)
                g.restore()
              }
              opacity(flex, () => {
                box(
                  -286,
                  10,
                  572,
                  678,
                  grad(0, 10, 0, 688, '#ffffff00', '#fff9df5c', '#f9ffff00', '#6041292e', '#160f0c00'),
                )
                let a = 60 + 428 * p
                box(-285, a - 66, 570, 132, grad(0, a - 66, 0, a + 66, '#ffffff00', '#fffdeb50', '#ffffff00'))
              })
            }
          },
          -0.013 * lift + bias * flex * 0.025,
          scale,
        )
        if (p < 1) {
          local(-318, y, () => {
            // Occlusion field of the curved lip, including the thumb recess.
            g.save()
            g.shadowColor = '#170f09cf'
            g.shadowBlur = 13 + flex * 7
            g.shadowOffsetY = -4
            paint(sleeve, '#13272a')
            g.restore()
            g.save()
            g.shadowColor = '#0e0b07de'
            g.shadowBlur = 4
            g.shadowOffsetY = -2
            paint(sleeve, '#182120')
            g.restore()
            put(plates.sleeve)
          })
        }
      },
      angle,
    )
  }
  // A shallow elastic bow on a rotating, two-sided 2.9 mm (drawing units)
  // laminate. Perspective is recomputed per strip, with a separate cut edge.
  function drawTurn(f, front) {
    const theta = f * PI,
      c = cos(theta),
      s = sin(theta),
      a = abs(s),
      sign = c < 0 ? -1 : 1,
      im = sign === 1 ? front : plates.back
    local(
      400,
      435,
      () => {
        if (f === 0 || f === 1) {
          put(plates.ps, -360, -420)
          box(-W / 2, -348, W, H + 1.9, '#9c8868')
          box(-W / 2, -349, W, H + 1, '#e1d5bb')
          put(im, -W / 2, -350)
          return
        }
        const curve = 22 * sin(theta * 2),
          width = W * abs(c),
          offset = -s * 32
        opacity(0.94 - a * 0.31, () =>
          put(plates.ps, -width * 0.5 - 72 + offset, -421 + a * 19, width + 144, 844 - 26 * a),
        )
        function proj(x, z) {
          let bend = curve * (1 - (x / 288) ** 2) + z,
            depth = -s * x + c * bend,
            k = 3460 / (3460 - depth)
          return { x: (c * x + s * bend) * k, h: 350 * k, y: (-5 * s * x) / 288 }
        }
        function side(x, lo, hi, color) {
          let l = proj(x, lo),
            h = proj(x, hi)
          paint(
            `M${l.x} ${l.y - l.h}L${h.x} ${h.y - h.h}L${h.x} ${h.y + h.h}L${l.x} ${l.y + l.h}Z`,
            color,
            color,
            0.77,
          )
        }
        const edge = s >= 0 ? -288 : 288
        side(edge, -2, 2, '#9c8563')
        side(edge, -1.7, 1.44, '#dccfb2')
        side(edge, 0.67, 1.7, '#fffae5')
        if (abs(c) > 0.001) {
          const z = 2 * sign,
            step = abs(c) < 0.15 ? 12 : 6
          for (let x = 0; x < W; x += step) {
            let u = sign * (x - 288),
              v = sign * (x + step - 288),
              l = proj(u, z),
              h = proj(v, z),
              w = h.x - l.x,
              hh = (h.h + l.h) * 0.5,
              y = (h.y + l.y) * 0.5
            g.drawImage(im, x * im.d, 0, step * im.d, im.height, l.x - 0.18, y - hh, max(0.09, w + 0.94), hh * 2)
          }
          let l = proj(-sign * 288, z),
            h = proj(sign * 288, z),
            p = `M${l.x} ${l.y - l.h}L${h.x} ${h.y - h.h}L${h.x} ${h.y + h.h}L${l.x} ${l.y + l.h}Z`
          cut(p, () => {
            opacity(a, () =>
              box(-330, -410, 660, 820, grad(-300, 0, 300, 0, '#19130c08', '#0d15142b', '#25170697')),
            )
            let x = (f < 0.5 ? f : f - 0.5) * 1810 - 421
            opacity(min(1, a * 2), () =>
              box(
                -330,
                -410,
                660,
                820,
                grad(
                  x - 151,
                  -40,
                  x + 151,
                  35,
                  '#fffce000',
                  '#fff8d30a',
                  sign === 1 ? '#fffbe865' : '#fffad724',
                  '#fffbe409',
                  '#fffce000',
                ),
              ),
            )
          })
        }
      },
      0.038 - 0.081 * S(0, 1, f) + sin(theta * 2) * 0.024,
      1.088 + 0.013 * a,
    )
  }
  const inscription = fields.slice(1).join('——')
  const alt = fields[0] || '夜雾中的海港码头。海鸥掠过渔船，远处灯塔的暖黄光映在波浪和湿石阶上。'
  class InstantPhoto {
    constructor() {
      const root = host.attachShadow({ mode: 'open' })
      root.innerHTML = `<style>
 :host{display:block;position:relative;width:100%;max-width:500px;margin:0 auto;padding:0;isolation:isolate;overflow-anchor:none;color:#743b2b;font:400 15px/1.4 'Songti SC',STSong,SimSun,serif;letter-spacing:normal;writing-mode:horizontal-tb;direction:ltr;text-align:center;-webkit-text-size-adjust:100%;text-size-adjust:100%}
 *,*::before,*::after{box-sizing:border-box}
 .object{container-type:inline-size;position:relative;width:100%;padding:0;margin:0;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
 .table{width:100%;position:relative;aspect-ratio:800/884;overflow:hidden;overflow:clip}
 canvas{display:block;width:100%;height:auto;pointer-events:none}
 .hit,.case{position:absolute;display:block;background:transparent;border:0;cursor:grab;left:10%;width:80%;top:4%;height:23%;touch-action:none}
 .case{top:27%;height:65%;cursor:pointer;touch-action:pan-y}
 .out .case{display:none}.out .hit{top:5%;height:89%;touch-action:pan-y;cursor:pointer}
 .busy .hit,.busy .case{pointer-events:none}.held .hit{cursor:grabbing}
 .actions{margin:-9px auto 0;display:flex;align-items:center;justify-content:center;position:relative;gap:8px;min-height:48px;color:var(--photo-action,#873d29)}
 button{font:inherit;line-height:1.5;font-size:15px;font-size:clamp(14px,3.65cqw,16px);background:transparent;padding:6px 10px;color:inherit;letter-spacing:.12em;border:none;box-shadow:none;cursor:pointer;touch-action:manipulation;min-height:46px;min-width:58px;border-radius:2px}
 button[hidden]{display:none}button:focus-visible{outline:2px solid currentColor;outline-offset:-1px}button:active{opacity:.6}
 .actions::before,.actions::after{content:'';width:32px;height:5px;opacity:.78;background:linear-gradient(90deg,currentColor 0 12%,transparent 12% 21%,currentColor 21% 33%,transparent 33% 42%,currentColor 42% 54%,transparent 54% 63%,currentColor 63% 75%,transparent 75% 84%,currentColor 84%);transform:skew(-20deg)}
 .actions::after{transform:skew(20deg)}.out .actions{gap:3px}.out .actions button+button::before{content:'';display:inline-block;width:1px;height:.87em;vertical-align:-.03em;opacity:.45;background:currentColor;position:relative;left:-12px}
 .sr{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap;clip-path:inset(50%)}
 @media(hover:hover){button:hover{text-decoration:underline;text-underline-offset:5px;text-decoration-thickness:1px}}
 @media(forced-colors:active){button{color:ButtonText}}
 </style>
 <div class="object" role="group" lang="zh-CN" aria-label="雾港旧日相片">
 <div class="table"><canvas width="1200" height="1326" role="img" aria-label="一只磨旧的深色相纸袋，袋口露出一截白边相纸。"></canvas><div class="case" aria-hidden="true"></div><div class="hit" aria-hidden="true"></div></div>
 <div class="actions"><button type="button" aria-describedby="guide">向上抽出相片</button><button type="button" hidden>收回</button></div>
 <span id="guide" class="sr">拉住白边向上抽，或点按、按回车或空格抽出。点按照片或左右滑动翻面。按上方向键抽出，左右方向键翻面，下方向键或 Escape 收回。</span>
 <span class="sr" role="status" aria-atomic="true"></span></div>`
      const $ = (s) => root.querySelector(s)
      this.el = $('.object')
      this.surface = $('canvas')
      this.ctx = this.surface.getContext('2d')
      this.hit = $('.hit')
      this.main = $('button')
      this.store = $('button+button')
      this.status = $('[role=status]')
      this.mq = motionPreference()
      this.p = 0
      this.f = 0
      this.t = 0
      this.want = +['back', 'out'].includes(progress.get())
      this.reverse = +(progress.get() === 'back')
      this.raf = 0
      this.speed = 0
      this.bias = 0
      this.job = null
      this.drag = null
      this.dev = null
      this.last = 0
      this.began = null
      this.frame = this.frame.bind(this)
      this.pref = () => {
        if (this.mq.matches) this.finish()
      }
      this.main.addEventListener('click', () => this.action())
      this.store.addEventListener('click', () => this.close())
      $('.case').addEventListener('click', () => {
        if (!this.want) this.action()
      })
      root.addEventListener('keydown', (e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return
        let k = e.key
        if (k === 'Escape' || k === 'ArrowDown') {
          if (!this.want && !this.drag) return
          e.preventDefault()
          this.close()
        } else if (k === 'ArrowUp') {
          e.preventDefault()
          if (!this.want) this.action()
        } else if ((k === 'ArrowLeft' || k === 'ArrowRight') && this.want) {
          e.preventDefault()
          if (!e.repeat) this.action()
        } else if (e.repeat && (k === 'Enter' || k === ' ')) e.preventDefault()
      })
      this.hit.addEventListener('pointerdown', (e) => this.start(e))
      this.hit.addEventListener('pointermove', (e) => this.move(e))
      this.hit.addEventListener('pointerup', (e) => this.end(e, false))
      for (let k of ['pointercancel', 'lostpointercapture']) this.hit.addEventListener(k, (e) => this.end(e, true))
      this.hit.addEventListener('contextmenu', (e) => e.preventDefault())
    }
    connectedCallback() {
      if (!plates?.blank) make(plates)
      this.mq.addEventListener?.('change', this.pref)
      this.finish()
    }
    disconnectedCallback() {
      frames.cancelAnimationFrame(this.raf)
      this.raf = 0
      this.release()
      this.mq.removeEventListener?.('change', this.pref)
      this.job = null
      this.dev = null
    }
    release() {
      const d = this.drag
      this.drag = null
      this.el.classList.remove('held')
      if (d && this.hit.hasPointerCapture(d.id)) this.hit.releasePointerCapture(d.id)
    }
    start(e) {
      if (
        !e.isPrimary ||
        e.button !== 0 ||
        this.job ||
        this.drag ||
        this.p !== this.want ||
        this.f !== this.reverse
      )
        return
      const b = this.surface.getBoundingClientRect()
      if (!b.width) return
      this.main.focus({ preventScroll: true })
      this.drag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        w: b.width,
        open: this.want,
        aim: 0,
        travel: 0,
        stamp: performance.now(),
        v: 0,
      }
      this.bias = max(-1, min(1, (e.clientX - b.left - b.width * 0.5) / (0.36 * b.width)))
      this.hit.setPointerCapture(e.pointerId)
      this.el.classList.add('held')
      if (!this.want) e.preventDefault()
    }
    move(e) {
      const d = this.drag
      if (!d || d.id !== e.pointerId) return
      let dx = e.clientX - d.x,
        dy = d.y - e.clientY
      d.travel = max(d.travel, hypot(dx, dy))
      if (d.open || d.travel < 4) return
      const u = sat((dy + 0.07 * abs(dx)) / (d.w * 0.45)),
        now = performance.now(),
        aim = 0.965 * max(0, u - 0.012 * (1 - u) * sin(u * 29))
      d.v = mix(d.v, ((aim - d.aim) * 1000) / max(9, now - d.stamp), 0.56)
      d.stamp = now
      d.aim = aim
      if (this.mq.matches) {
        this.p = aim
        this.paint()
      } else this.run()
    }
    end(e, cancelled) {
      const d = this.drag
      if (!d || e.pointerId !== d.id) return
      if (!cancelled) this.move(e)
      this.release()
      if (d.open) {
        if (!cancelled && (d.travel < 7 || abs(e.clientX - d.x) > d.w * 0.13)) this.action()
        return
      }
      const fast = performance.now() - d.stamp < 96 && d.v > 0.64
      this.want = +(!cancelled && (d.travel < 6 || d.aim > 0.235 || (fast && d.aim > 0.062)))
      this.reverse = 0
      this.request()
    }
    action() {
      this.release()
      if (this.want) this.reverse = 1 - this.reverse
      else {
        this.want = 1
        this.reverse = 0
      }
      this.request()
    }
    close() {
      this.release()
      this.main.focus({ preventScroll: true })
      this.want = this.reverse = 0
      this.request()
    }
    request() {
      progress.set(this.want ? (this.reverse ? 'back' : 'out') : '')
      this.status.textContent = ''
      this.sync()
      if (this.mq.matches) return this.finish()
      if (this.job && this.job.to !== (this.job.axis === 'p' ? this.want : this.reverse)) this.job = null
      this.plan(performance.now())
      this.run()
    }
    plan(now) {
      if (this.job || this.drag) return
      let axis = null,
        to = 0
      if (this.want && this.p !== 1) {
        axis = 'p'
        to = 1
      } else if (this.f !== this.reverse) {
        axis = 'f'
        to = this.reverse
      } else if (this.p !== this.want) {
        axis = 'p'
        to = this.want
      }
      if (axis) {
        const from = this[axis]
        this.job = {
          axis,
          to,
          from,
          start: now,
          duration: max(170, (axis === 'p' ? (to ? 1140 : 1010) : 885) * pow(abs(to - from), 0.75)),
          carry: axis === 'p' && to ? min(0.72, max(0, this.speed * 0.15)) : 0,
        }
      } else if (!this.want) {
        this.began = null
        this.t = 0
        this.dev = null
        this.speed = 0
        this.bias = 0
      } else if (this.began === null) {
        this.began = now
        this.t = 0
      }
      this.sync()
    }
    finish() {
      this.release()
      frames.cancelAnimationFrame(this.raf)
      this.raf = 0
      this.job = null
      this.p = this.want
      this.f = this.reverse
      this.t = this.want
      this.speed = this.bias = 0
      this.began = null
      this.dev = null
      this.paint()
      this.sync()
    }
    sync() {
      const live = this.want && this.p === 1 && !this.job,
        back = live && this.f === 1
      this.el.classList.toggle('out', !!this.want)
      this.el.classList.toggle('busy', !!this.job)
      this.store.hidden = !this.want
      this.main.textContent = !this.want ? '向上抽出相片' : this.reverse ? '翻回正面' : '翻至背面'
      let desc = back
        ? inscription
        : live
          ? this.t === 1
            ? alt
            : '浅灰的即显相片正在显影。'
          : '磨旧的深色相纸袋，袋口露出一截白边相纸。'
      this.surface.setAttribute('aria-label', desc)
      let msg = live ? desc : !this.job ? '相片已收好。' : ''
      if (this.status.textContent !== msg) this.status.textContent = msg
    }
    run() {
      if (this.raf || !host.isConnected) return
      this.last = performance.now()
      this.raf = frames.requestAnimationFrame(this.frame)
    }
    frame(now) {
      this.raf = 0
      const dt = max(1, min(48, now - this.last))
      this.last = now
      let redraw = false,
        again = false
      if (this.drag && !this.drag.open) {
        let a = this.drag.aim,
          old = this.p
        this.p = mix(old, a, 1 - exp(-dt / 37))
        if (abs(a - this.p) < 0.00045) this.p = a
        this.speed = mix(this.speed, ((this.p - old) * 1000) / dt, 0.44)
        redraw = true
        again = this.p !== a || abs(this.speed) > 0.012
      } else if (this.job) {
        const j = this.job,
          t = sat((now - j.start) / j.duration),
          old = this.p
        let u = t * t * (3 - 2 * t)
        if (j.axis === 'p') {
          u = mix(u, 1 - (1 - t) ** 2, j.carry)
          u -= 0.009 * sin(8 * PI * t) * sin(PI * t) ** 2 * (1 - t)
        } else {
          u = S(0, 0.87, t) + 0.027 * sin(((t - 0.66) * PI) / 0.34) * S(0.66, 0.87, t)
        }
        this[j.axis] = t >= 1 ? j.to : mix(j.from, j.to, u)
        this.speed = mix(this.speed, ((this.p - old) * 1000) / dt, 0.36)
        redraw = true
        if (t === 1) {
          this.job = null
          this.speed = 0
          this.plan(now)
        }
        again = !!this.job
      }
      if (this.began !== null && this.t < 1) {
        let v = sat((now - this.began) / 7350)
        if (v === 1 || v - this.t >= 1 / 189) {
          this.t = v
          if (this.f < 0.52) redraw = true
          if (v === 1) {
            this.dev = null
            this.sync()
          }
        }
        again = again || this.t < 1
      }
      if (redraw) this.paint()
      if (again && host.isConnected) this.raf = frames.requestAnimationFrame(this.frame)
    }
    front() {
      if (this.t >= 1) return plates.full
      if (this.t <= 0.012 || this.f > 0.51) return plates.blank
      if (!this.dev) {
        const c = canvas(F, F),
          ctx = c.getContext('2d')
        this.dev = {
          c,
          ctx,
          im: ctx.createImageData(F, F),
          curve: new Float32Array(256),
          face: canvas(W, H, 1.5),
          t: -1,
        }
      }
      const d = this.dev
      if (d.t !== this.t) {
        develop(plates.room, d, this.t)
        compose(d.face, d.c, this.t)
        d.t = this.t
      }
      return d.face
    }
    paint() {
      const front = this.front()
      g = this.ctx
      g.setTransform(1.5, 0, 0, 1.5, 0, 0)
      g.clearRect(0, 0, 800, 884)
      if (this.p < 1) drawPull(this.p, front, !!this.drag, this.speed, this.bias, this.mq.matches)
      else drawTurn(this.f, front)
      g = null
    }
  }
  if (!host) {
    seed = 517207
    return {
      face: stock(false),
      back: stock(true),
      sleeve: sleeveFront(),
      liner: liner(),
      negative: negative(),
    }
  }
  plates = prepared
  return new InstantPhoto()
}
