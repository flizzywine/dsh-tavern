import { createRestLayer } from './still.js'
import { motionPreference } from './motion.js'
import { drawCoverImage, loadTextureImage } from '../surface.js'

/* DSH Tavern · 纸上剧场 / III   雾港密电
   Original offline drawing. The printed form and the two sides of the seal are
   reusable plates. The message itself is a single ordinary DOM text node. */
export function create(host, { frames = globalThis, prepared, block, progress, skin, scale }) {
  const fields = block.fields

  const { sin, cos, abs, hypot, exp, min, max, floor, ceil, round, sqrt, pow, PI } = Math,
    T = 2 * PI
  const clamp = (x) => max(0, min(1, x)),
    lerp = (x, y, t) => x + (y - x) * t
  function smooth(a, b, x) {
    const t = clamp((x - a) / (b - a))
    return t * t * (3 - 2 * t)
  }
  const W = 800,
    H = 660,
    D = scale || 1.25,
    L = 678,
    B = 38,
    Y = 444,
    slant = -0.038,
    F = 0.815
  const petrol = '#1d5356',
    blue = '#437879',
    lineInk = '#56898a',
    navy = '#12393e',
    black = '#1b292a',
    paper = '#f6ebcb',
    ochre = '#966836',
    oxide = '#942f1e'
  const serif = 'Georgia,"Times New Roman",serif',
    song = '"Songti SC",STSong,"Noto Serif CJK SC","Source Han Serif SC",SimSun,"PMingLiU",serif',
    mono = '"Courier New",Courier,"Liberation Mono",monospace'
  let seed = 7191897,
    g,
    plates
  function rnd() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const r = (a, b) => lerp(a, b, rnd())
  function plate(w, h, fn, d = D) {
    const c = host ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
    c.width = round(w * d)
    c.height = round(h * d)
    c.w = w
    c.h = h
    c.d = d
    const prev = g
    g = c.getContext('2d')
    g.scale(d, d)
    g.lineJoin = g.lineCap = 'round'
    if (fn) fn()
    g = prev
    return c
  }
  function put(c, x = 0, y = 0) {
    g.drawImage(c, x, y, c.w, c.h)
  }
  function local(x, y, fn, a = 0, sx = 1, sy = sx) {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    g.scale(sx, sy)
    fn()
    g.restore()
  }
  function both(fn) {
    fn()
    local(0, 0, fn, 0, -1, 1)
  }
  function alpha(a, fn) {
    g.save()
    g.globalAlpha *= clamp(a)
    fn()
    g.restore()
  }
  function cut(p, fn) {
    g.save()
    g.clip(typeof p === 'string' ? new Path2D(p) : p)
    fn()
    g.restore()
  }
  function path(p, f, c, w = 1) {
    const v = typeof p === 'string' ? new Path2D(p) : p
    if (f) {
      g.fillStyle = f
      g.fill(v)
    }
    if (c) {
      g.strokeStyle = c
      g.lineWidth = w
      g.stroke(v)
    }
    return v
  }
  function line(x, y, u, v, c, w = 1) {
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(u, v)
    g.strokeStyle = c
    g.lineWidth = w
    g.stroke()
  }
  function box(x, y, w, h, f) {
    g.fillStyle = f
    g.fillRect(x, y, w, h)
  }
  function oval(x, y, w, h, f, c, b = 1) {
    g.beginPath()
    g.ellipse(x, y, w, h, 0, 0, T)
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
  function dot(x, y, w, f) {
    oval(x, y, w, w, f)
  }
  function tint(v, cs) {
    cs.forEach((c, i) => v.addColorStop(i / (cs.length - 1), c))
    return v
  }
  function grad(x, y, u, v, ...cs) {
    return tint(g.createLinearGradient(x, y, u, v), cs)
  }
  function bloom(x, y, w, h, ...cs) {
    local(x, y, () => box(-1, -1, 2, 2, tint(g.createRadialGradient(0, 0, 0, 0, 0, 1), cs)), 0, w, h)
  }
  function shadow(blur, dx, dy, color, fn) {
    g.save()
    const d = g.canvas.d || 2
    g.shadowBlur = d * blur
    g.shadowColor = color
    g.shadowOffsetX = dx * d
    g.shadowOffsetY = dy * d
    fn()
    g.restore()
  }
  function star(x, y, R, f, n = 8) {
    let p = new Path2D()
    for (let i = 0; i < 2 * n; i++) {
      let t = (PI * i) / n,
        d = R * (i % 2 ? 0.29 : i % 4 ? 0.69 : 1)
      p.lineTo(cos(t) * d, sin(t) * d)
    }
    p.closePath()
    path(p, f)
  }
  function letters(str, x, y, font, col, space = 0, mode = 0) {
    g.save()
    g.font = font
    g.textAlign = 'center'
    g.textBaseline = 'alphabetic'
    let a = Array.from(str),
      ws = a.map((ch) => g.measureText(ch).width)
    const width = ws.reduce((a, b) => a + b, 0) + (a.length - 1) * space
    const limit =
      str === skin.header || str === skin.sub
        ? 570
        : str === sender
          ? 116
          : str === skin.stamp
            ? 92
            : str === skin.tape
              ? 220
              : Infinity
    if (width > limit) {
      g.translate(x, 0)
      g.scale(limit / width, 1)
      x = 0
    }
    x -= width / 2
    a.forEach((ch, i) => {
      let w = ws[i],
        jump = mode === 2 ? r(-1, 1) : 0,
        ang = mode === 2 ? r(-0.048, 0.048) : 0
      local(
        x + w / 2,
        y + jump,
        () => {
          if (mode) {
            g.fillStyle = '#fff9df'
            g.fillText(ch, 0.55, 1.25)
            g.fillStyle = '#2f291d4c'
            g.fillText(ch, -0.6, -0.42)
          }
          g.fillStyle = col
          g.fillText(ch, 0, 0)
          if (mode === 2) {
            g.strokeStyle = '#0c29263f'
            g.lineWidth = 0.58
            g.strokeText(ch, 0.36, 0.17)
          }
        },
        ang,
      )
      x += w + space
    })
    g.restore()
  }
  function arcText(text, radius, spread, bottom, font, f) {
    let a = Array.from(text)
    a.forEach((v, i) => {
      let t = (i / (a.length - 1) - 0.5) * spread * (bottom ? -1 : 1)
      local(0, 0, () => letters(v, 0, bottom ? radius : -radius, font, f), t)
    })
  }
  // Value noise uses independent grids at the scale of pulp, wire and individual fibres.
  function field(w, h, n) {
    let stride = ceil(w / n) + 2,
      v = Float32Array.from({ length: stride * (ceil(h / n) + 2) }, () => rnd() - 0.5)
    return (x, y) => {
      x /= n
      y /= n
      const i = floor(x) + stride * floor(y)
      x -= floor(x)
      y -= floor(y)
      return lerp(lerp(v[i], v[i + 1], x), lerp(v[i + stride], v[i + stride + 1], x), y)
    }
  }
  function fibre(dark = 0) {
    const w = g.canvas.width,
      h = g.canvas.height,
      p = g.createImageData(w, h),
      a = p.data,
      A = field(w, h, 185),
      M = field(w, h, 42),
      K = field(w, h, 7),
      Q = field(w, h, 2.8)
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let m =
          A(x, y) * 13 +
          M(x, y) * 8 +
          K(x, y) * 9 +
          Q(x, y) * 10 +
          (rnd() + rnd() - 1) * 15 +
          1.45 * sin(y * 1.22 + 0.37 * sin(x * 0.04)) +
          0.9 * cos(x * 0.162)
        if (!dark) {
          a[i++] = 241 + m * 0.82
          a[i++] = 229 + m
          a[i++] = 201 + m * 1.16
        } else {
          let v = (dark === 1 ? 29 : 53) + m * (dark === 1 ? 0.67 : 0.91) + sin(y * 0.66) * 1.6
          a[i++] = v + 2
          a[i++] = v + 1
          a[i++] = v - (dark === 1 ? 1 : 5)
        }
        a[i++] = 255
      }
    g.putImageData(p, 0, 0)
    for (let i = 0; i < (dark ? 4100 : 26900); i++) {
      let x = r(0, w / D),
        y = r(0, h / D),
        t = r(0, T),
        b = 1 + pow(rnd(), 3) * 10,
        dx = b * cos(t),
        dy = b * sin(t) * (dark ? 0.36 : 1)
      g.beginPath()
      g.moveTo(x, y)
      g.quadraticCurveTo(x + 0.45 * dx + 0.16 * dy, y + 0.53 * dy - 0.15 * dx, x + dx, y + dy)
      g.lineWidth = r(0.18, 0.72)
      g.strokeStyle = dark ? (i % 3 ? '#05070848' : '#eddab22f') : i % 3 ? '#82562225' : '#fffef1ad'
      g.stroke()
    }
    for (let i = 0; i < (dark ? 300 : 1900); i++) {
      let x = r(0, w / D),
        y = r(0, h / D)
      oval(x, y, r(0.18, 0.91), r(0.12, 0.65), dark ? '#d9c9a941' : '#86551e4a')
    }
  }
  function deck(x, y, w, h, rag = false) {
    let p = new Path2D()
    p.moveTo(x, y)
    for (let j = 0; j < 4; j++) {
      let l = j % 2 ? h : w
      for (let i = 1; i <= l; i++) {
        let n = 0.48 * sin(i * 0.147 + j) + 0.36 * cos(i * 0.041) + r(-0.66, 0.66)
        if (rnd() < 0.035) n += r(-0.5, 1.6)
        if (!rag) {
          n += 1.12 * sin(i * 0.017 + j) + 0.82 * cos(i * 0.031)
          for (let [side, b, d, q] of [
            [0, 174, 3, 4],
            [0, 599, 2, 5],
            [1, 117, 4, 6],
            [1, 371, 2, 3],
            [2, 82, 2, 4],
            [2, 484, 5, 7],
            [3, 224, 3, 4],
            [3, 529, 4, 3],
          ])
            if (j === side) n += d * max(0, 1 - abs(i - b) / q)
        } else n *= j % 2 ? 1.34 : 0.39
        p.lineTo([x + i, x + w - n, x + w - i, x + n][j], [y + n, y + i, y + h - n, y + h - i][j])
      }
    }
    p.closePath()
    return p
  }
  function stock() {
    fibre()
    box(0, 0, W, H, grad(25, 0, 775, 0, '#95652c36', '#f5dca209', '#fffde733', '#f6e4bd13', '#b6823d30'))
    box(0, 0, W, H, grad(0, 20, 0, 630, '#ae703538', '#f9eabe08', '#ffffed21', '#eabd7821', '#9d5f2234'))
    for (let i = 0; i < 87; i++) {
      let x = r(23, 780),
        y = r(15, 635)
      if (i % 3) x = i % 2 ? r(16, 85) : r(710, 797)
      let b = r(2, 19)
      bloom(x, y, b, b * r(0.61, 1.1), '#99520f15', '#b66e1b0a', '#b9752200')
      for (let j = 0; j < 7; j++) {
        let a = r(0, T),
          u = r(0, b)
        dot(x + u * cos(a), y + u * sin(a), r(0.13, 1.13), '#92521a36')
      }
    }
    bloom(62, 585, 150, 119, '#b7782724', '#8d5a2200')
    bloom(707, 58, 110, 79, '#a8652423', '#6e420a00')
    // Chain lines and the soft, old gum left under the silk paper.
    for (let x = 36; x < 780; x += 48) {
      line(x, 20, x + 0.6, 635, '#96744417', 0.74)
      line(x + 1, 20, x + 1.6, 635, '#fffde53f', 0.94)
    }
    local(
      400,
      Y,
      () => {
        box(-331, -35, 662, 70, grad(0, -35, 0, 35, '#9355091b', '#ab66060b', '#bd7d1608', '#ab690d1b'))
        for (let i = 0; i < 650; i++) {
          let x = r(-333, 332),
            y = (i % 2 ? 1 : -1) * r(30, 37)
          line(x, y, x + r(0.4, 6), y + r(-0.6, 0.6), i % 4 ? '#a8691828' : '#fffcee77', r(0.2, 0.9))
        }
      },
      slant,
    )
  }
  function crease(x, y, len, a, power) {
    local(
      x,
      y,
      () =>
        alpha(power, () => {
          box(
            0,
            -36,
            len,
            72,
            grad(0, -36, 0, 36, '#a9753000', '#fff8d82c', '#fffde66e', '#85623148', '#7b503316', '#b0844900'),
          )
          const t = (i) => 0.56 * sin(i * 0.049) + 0.28 * cos(i * 0.12) + 0.66 * sin(i * 0.016)
          for (let i = 0; i < len; i += 2) {
            let d = t(i) + r(-0.35, 0.35)
            line(i, d - 1.1, i + 2, t(i + 2) - 1.1, '#fffde2df', 1.65)
            line(i, d + 0.45, i + 2, t(i + 2) + 0.4, '#613d236c', r(0.58, 1.54))
            if (rnd() < 0.36) line(i, d, i + r(3, 14), d + r(-2, 2), '#8b612e47', 0.62)
          }
          for (let j = 0; j < 45; j++) {
            let u = r(0, len),
              k = r(-6, 6)
            line(u, k, u + r(1, 18), k * 0.43, '#fffceb95', 0.77)
          }
        }),
      a,
    )
  }
  // Banknote die: counter-rotating engine work and individually barbed pinions.
  function engine(rx, ry, amp, n, loops, col, w) {
    for (let j = 0; j < loops; j++) {
      let p = new Path2D()
      for (let i = 0; i <= 600; i++) {
        let a = (i * T) / 600,
          b = n * a + (T * j) / loops
        p.lineTo(rx * cos(a) + amp * cos(b), ry * sin(a) + amp * sin(b))
      }
      p.closePath()
      path(p, null, col, w)
    }
  }
  function wing() {
    const outer =
      'M38 -18 C65 -51 111 -20 180 -56 Q174 -40 157 -33 Q163 -34 170 -36 Q162 -24 145 -18 L154 -19 Q142 -8 126 -6 L136 -5 Q121 6 103 6 L111 9 Q96 17 76 15 Q83 20 86 20 Q65 26 42 14Z'
    path(outer, paper, petrol, 1.45)
    cut(outer, () => {
      for (let j = 6; j >= 0; j--) {
        let x = [180, 171, 155, 137, 112, 87, 74][j],
          y = [-56, -36, -19, -5, 9, 20, 23][j],
          a = -23 + j * 6
        let q = `M42 ${a} C82 ${a - 17} ${x - 35} ${y + 13} ${x} ${y} Q${x - 21} ${y + 22} 44 ${a + 14}Z`
        path(q, j % 2 ? '#efe5c7' : '#fbf2d9', navy, 1.12)
        cut(q, () => {
          for (let k = 0; k < 5; k++)
            path(
              `M44 ${a + k * 2} Q${x - 32} ${a + 1 + k * 2.2} ${x + 4} ${y - 2}`,
              null,
              blue,
              k === 4 ? 1.24 : 0.65,
            )
          for (let k = 0; k < 29; k++) {
            let u = x - k * 4
            line(u, y - 12, u - 12, y + 21, petrol, 0.52)
          }
        })
        path(`M46 ${a + 3} Q${x - 37} ${a + 7} ${x} ${y}`, null, paper, 2.1)
        path(`M46 ${a + 4} Q${x - 37} ${a + 8} ${x} ${y}`, null, navy, 0.9)
      }
    })
    for (let j = 0; j < 8; j++) {
      let x = 100 - j * 5.4,
        y = -34 + j * 6.7
      path(`M40 ${y + 9} Q${x - 17} ${y - 3} ${x} ${y} Q${x - 6} ${y + 9} 45 ${y + 15}`, paper, petrol, 1.3)
      for (let k = 1; k < 4; k++)
        path(`M47 ${y + 9 + k} Q${x - 16} ${y + k} ${x - 3} ${y + 1}`, null, petrol, 0.78)
    }
    path(
      'M58 -24 Q76 -36 102 -34 Q71 -31 65 -18 Q60 -6 72 -8 Q80 -12 73 -15 Q74 -10 69 -12 Q67 -19 77 -19 Q91 -16 80 -5 Q70 2 60 -2 Q69 10 58 13 Q64 6 54 6Z',
      petrol,
      navy,
      0.65,
    )
    // Telegraph flashes, two cuts to each lightning barb.
    path('M48 27 L106 17 L94 27 L155 18 L78 43 L92 30 L43 40Z', petrol, navy, 0.9)
    path('M47 34 L99 21 L86 35 L149 20', null, paper, 1.15)
    for (let i = 0; i < 3; i++) line(64 + i * 5, 45 + i * 2, 123 - i * 9, 34 + i * 5, petrol, 0.75)
    star(131, 3, 4.1, ochre)
    dot(142, 1, 1.24, petrol)
  }
  function emblem() {
    both(wing)
    for (let i = 0; i < 108; i++) {
      let a = (T * i) / 108,
        b = i % 3 ? 60 : 65
      line(50 * cos(a), 50 * sin(a), b * cos(a), b * sin(a), i % 3 ? blue : navy, i % 3 ? 0.71 : 1.25)
    }
    oval(0, 0, 55, 55, paper, navy, 2.1)
    engine(51, 51, 3, 19, 5, petrol, 0.66)
    oval(0, 0, 47, 47, petrol, navy, 1.12)
    oval(0, 0, 43, 43, paper, paper, 1)
    for (let j = -15; j <= 15; j++) {
      let y = j * 2.7,
        d = sqrt(43 * 43 - y * y)
      line(-d, y, d, y, blue, j % 2 ? 0.52 : 0.85)
    }
    for (let i = 1; i <= 4; i++) oval(0, 0, i * 9.7, 43, null, petrol, 0.8)
    for (let y of [-31, -20, -10, 10, 20, 31]) {
      let d = sqrt(43 * 43 - y * y)
      path(`M${-d} ${y} Q0 ${y * 1.58} ${d} ${y}`, null, petrol, 0.87)
    }
    for (let i = 0; i < 64; i++) {
      let a = (i * T) / 64
      dot(45 * cos(a), 45 * sin(a), i % 4 ? 0.65 : 1.06, paper)
    }
    local(
      0,
      0,
      () => {
        const anchor =
          'M-4 -21 L-4 -17 L-23 -18 L-24 -11 L-5 -11 L-5 25 Q-19 23 -25 10 L-19 9 L-34 -4 L-35 17 L-30 14 Q-26 28 -6 34 L0 40 L6 34 Q26 28 30 14 L35 17 L34 -4 L19 9 L25 10 Q19 23 5 25 L5 -11 L24 -11 L23 -18 L4 -17 L4 -21Z'
        path(anchor, paper, paper, 5)
        oval(0, -28, 8, 8, paper, paper, 5)
        oval(0, -28, 8, 8, navy, navy, 1)
        oval(0, -28, 4, 4, paper)
        path(anchor, navy, navy, 1.3)
        line(-2, -19, -2, 27, paper, 1.4)
        line(-21, -15, 20, -15, paper, 1)
        both(() => {
          path('M3 31 Q22 27 28 11 M24 7 L32 0', null, paper, 1.13)
          for (let i = 0; i < 6; i++) line(6 + 2 * i, 26 - i * 0.76, 8 + 2 * i, 30 - i, blue, 0.73)
        })
        const cord = 'M4 -32 C26 -37 22 -22 17 -14 C11 -5 -15 -6 -12 4 C-9 13 14 6 13 18 Q12 26 2 27'
        path(cord, null, navy, 5.8)
        path(cord, null, paper, 3.35)
        g.setLineDash([0.93, 2.35])
        path(cord, null, ochre, 3.21)
        g.setLineDash([])
      },
      -0.16,
    )
    both(() => {
      path('M5 57 Q40 63 64 43 Q53 65 23 65 L34 69 Q17 71 5 57', petrol, navy, 0.91)
      for (let i = 0; i < 6; i++) line(17 + i * 6, 61 - i * 0.6, 20 + i * 6, 64 - i, paper, 0.94)
    })
    star(0, 61, 11, paper)
    star(0, 61, 9.7, navy)
    star(0, 61, 5, paper)
    star(0, -60, 11.5, paper)
    star(0, -60, 10, petrol)
    dot(0, -60, 2, paper)
  }
  function corner() {
    path('M0 62 V0 H62 M5 58 V32 Q32 32 32 5 H58', null, petrol, 1.43)
    path('M0 1 H27 Q25 26 1 27Z', petrol)
    for (let i = 0; i < 8; i++) {
      let a = ((i + 0.5) * PI) / 16
      line(3, 3, 2 + 22 * cos(a), 2 + 22 * sin(a), paper, i % 2 ? 1.4 : 0.7)
    }
    local(14, 14, () => {
      oval(0, 0, 7, 7, paper, petrol, 1)
      star(0, 0, 6, navy)
    })
    for (let j = 0; j < 2; j++) {
      g.save()
      if (j) g.transform(0, 1, 1, 0, 0, 0)
      path(
        'M27 28 Q39 7 54 13 C63 17 51 25 49 19 Q55 21 53 17 Q49 13 42 19 Q35 27 27 28 M56 11 Q67 7 84 12 Q68 17 56 11',
        blue,
      )
      dot(88, 12, 1.25, petrol)
      g.restore()
    }
  }
  function rules() {
    g.strokeStyle = petrol
    g.lineWidth = 1.9
    g.strokeRect(46, 40, 708, 568)
    g.strokeStyle = blue
    g.lineWidth = 0.88
    g.strokeRect(51, 45, 698, 558)
    for (let x of [46, 754]) for (let y of [40, 608]) local(x, y, corner, 0, x === 46 ? 1 : -1, y === 40 ? 1 : -1)
    for (let y of [304, 385]) line(46, y, 754, y, petrol, 1.85)
    for (let y of [309, 380]) line(51, y, 749, y, blue, 0.94)
    for (let x of [282, 518]) {
      line(x, 310, x, 379, blue, 1.12)
      for (let y of [311, 378]) star(x, y, 4, petrol, 4)
    }
    for (let y of [413, 469, 513]) {
      line(52, y, 748, y, '#57888a9e', 0.87)
      g.setLineDash([1, 5])
      line(57, y + 3, 744, y + 3, '#42797d78', 0.7)
      g.setLineDash([])
    }
    local(400, 227, () =>
      both(() => {
        line(175, 0, 317, 0, petrol, 1.38)
        path(
          'M187 0 Q221 -14 255 -6 Q293 6 284 -8 Q279 -13 275 -7 Q274 -16 284 -12 Q298 -5 280 1 Q257 7 226 6 Q203 6 187 0',
          null,
          blue,
          0.91,
        )
        path('M193 0 Q224 -8 254 0 Q221 8 193 0', petrol)
        line(204, 0, 253, 0, paper, 0.85)
        star(180, 0, 6, petrol)
        star(315, 0, 8, petrol)
        dot(301, 0, 2, blue)
      }),
    )
  }
  // Side elevation of the sending key. Turned binding posts, return spring,
  // hard-rubber mushroom, brass pivot and the bevel of the walnut mounting block.
  function key() {
    let metal = grad(0, -11, 0, 6, navy, paper, blue, navy, paper, black)
    oval(0, 14, 101, 4, '#69563142')
    path('M-91 3 L-77 -4 H70 L91 3 V12 L84 15 H-85 L-91 12Z', petrol, navy, 1.3)
    for (let j = 0; j < 4; j++)
      line(-89 + j * 2, 4 + j * 2.6, 89 - j * 2, 4 + j * 2.6, j % 2 ? blue : paper, j === 0 ? 1.6 : 0.8)
    for (let i = 0; i < 62; i++) line(-86 + i * 2.8, 6, -83 + i * 2.8, 11, paper, 0.44)
    function post(x, y, w) {
      box(x - w / 2, y, w, -y, grad(x - w / 2, y, x + w / 2, y, black, blue, paper, navy, black))
      for (let y0 of [0, -4, y, y + 4]) {
        oval(x, y0, w * 0.73, 2, metal, black, 1.1)
      }
      for (let i = 0; i < 6; i++) line(x - w * 0.5 + (i * w) / 5, y, x - w * 0.5 + (i * w) / 5, y + 4, navy, 0.86)
    }
    post(-72, -27, 12)
    post(65, -18, 13)
    post(-47, -12, 11)
    post(-9, -31, 24)
    for (let i = 0; i < 8; i++) {
      line(22, -3 - i * 2.5, 35, -6 - i * 2.5, navy, 1.4)
      line(22, -3 - i * 2.5, 35, -3 - i * 2.5, blue, 0.74)
    }
    path('M-59 -30 L72 -22 V-16 L-59 -23Z', metal, black, 1.4)
    line(-57, -28, 71, -20, paper, 1.1)
    for (let x of [-51, 28]) {
      let y = x < 0 ? -46 : -39
      box(x - 2, y, 4, 20, navy)
      for (let j = 0; j < 7; j++) line(x - 3, y + 2 * j, x + 3, y + 2 * j - 1, blue, 1.1)
      oval(x, y, 9, 2, paper, navy, 1.3)
      box(x - 8, y, 16, 5, petrol)
      for (let j = 0; j < 8; j++) line(x - 7 + 2 * j, y + 1, x - 7 + 2 * j, y + 4, paper, 0.73)
    }
    for (let k of [15, 12, 8, 5]) oval(-9, -25, k, k, k === 12 || k === 5 ? paper : petrol, navy, 1.1)
    line(-12, -22, -6, -28, black, 1.65)
    path('M59 -23 V-30 Q40 -30 43 -38 Q46 -48 67 -48 Q88 -48 90 -38 Q93 -31 73 -30 V-23Z', black, navy, 1.2)
    oval(66, -39, 21, 7, petrol, navy, 1)
    path('M47 -40 Q52 -48 75 -45 Q53 -44 50 -39Z M48 -34 Q67 -30 86 -35 Q69 -27 48 -34', paper)
    for (let j = 0; j < 7; j++) line(69 + j * 2, -44, 73 + j * 2, -39, blue, 0.72)
  }
  function sign() {
    const s =
      'M-60 5 C-87 12 -34 -39 -38 -22 C-40 -14 -70 31 -73 23 Q-77 15 -25 0 M-53 6 Q-25 -37 -21 -27 Q-20 -23 -39 7 Q-51 30 -26 14 L-15 7 M-3 16 Q9 -30 17 -25 C26 -20 -18 31 14 11 Q40 -13 44 -25 C34 -27 20 36 40 10 C61 -22 75 -24 58 -9 Q31 19 52 11 L72 1 M-65 28 C-8 14 41 25 87 7'
    path(s, null, '#182e3a', 1.95)
    path(
      'M-39 -22 Q-46 0 -71 22 M-22 -26 Q-26 -13 -42 9 M15 -24 Q14 -13 4 4 M42 -22 Q28 -5 31 6',
      null,
      '#132b38',
      2.88,
    )
    dot(-14, 14, 2.3, black)
    dot(78, 0, 1.75, black)
  }
  let customTexture = null
  function paintSheetText(ctx) {
    const prev = g
    g = ctx
    g.save()
    g.setTransform(D, 0, 0, D, 0, 0)
    g.lineJoin = g.lineCap = 'round'
    local(
      144,
      130,
      () => {
        if (fields[0]) letters(fields[0], 21, 2, 'bold ' + Math.min(35, 164 / fields[0].length) + 'px ' + mono, oxide, 1.9, 2)
      },
      -0.016,
    )
    const metal = grad(0, 199, 0, 252, '#203f40', '#112e31', '#254647', '#122e32', '#193535')
    if (skin?.header) letters(skin.header, 400, 246, 'bold 52px ' + song, metal, 13, 1)
    if (skin?.sub) letters(skin.sub, 400, 284, 'bold 24px ' + serif, navy, 3.7, 1)
    for (let [x, v] of [
      [166, sender],
      [636, delivery],
    ]) {
      if (!v) continue
      local(
        x + 43,
        355,
        () =>
          letters(
            v,
            0,
            0,
            'bold ' + Math.min(33, 108 / Math.max(1, v.length * 0.7)) + 'px ' + mono,
            black,
            1.2,
            2,
          ),
        x === 166 ? -0.044 : 0.012,
      )
    }
    g.save()
    g.globalCompositeOperation = 'multiply'
    g.globalAlpha = 0.84
    local(
      535.8 + 101,
      437.7 + 101,
      () => {
        if (skin?.stamp) letters(skin.stamp, 0, -27, 'bold 20px ' + song, oxide, 1)
        if (delivery) letters(delivery, 0, 10, 'bold 29px ' + mono, oxide, 1.7)
      },
      -0.266,
      0.986,
      1,
    )
    g.restore()
    g.restore()
    g = prev
  }
  function composeTapeFace(base) {
    if (!base || !skin?.tape) return base
    return plate(L, 2 * B, () => {
      put(base, 0, 0)
      const gilt = grad(0, 14, 0, 62, '#a9854c', '#e6c883', '#b38b4d', '#f1d99a', '#8d6936')
      letters(skin.tape, L / 2, 35, 'bold 24px ' + song, gilt, 5)
    }, base.d || D)
  }
  function form() {
    rules()
    local(400, 124, emblem)
    local(
      144,
      130,
      () => {
        letters('Nº', -46, 0, 'italic bold 28px ' + serif, navy, 1, 1)
        line(-48, 4, -32, 4, petrol, 1.1)
        line(-64, 13, 65, 13, blue, 0.84)
      },
      -0.016,
    )
    local(
      653,
      126,
      () => {
        g.strokeStyle = '#3a5153'
        g.lineWidth = 1.35
        g.strokeRect(-74, -18, 148, 37)
        letters('19 JUL 1897', 0, 7, 'bold 19px ' + mono, '#253d42', 0.66, 2)
        path(
          'M-58 26 Q-23 17 43 23 L68 20 M39 30 Q61 11 54 -29 Q72 -49 67 -25 L48 34 L78 6',
          null,
          '#17364a',
          1.68,
        )
      },
      -0.084,
    )
    for (let [x, k, v] of [
      [166, '发件人', ''],
      [400, '收件人', '私人'],
      [636, '送达', ''],
    ]) {
      letters(k, x - 53, 352, 'bold 21px ' + song, petrol, 1.8, 1)
      if (v)
        local(
          x + 43,
          355,
          () => letters(v, 0, 0, 'bold 29px ' + song, black, 4, 2),
          0.012,
        )
    }
    local(192, 569, key, -0.012, 0.88)
    letters('经手', 329, 566, 'bold 19px ' + song, petrol, 2, 1)
    line(361, 577, 514, 577, blue, 0.92)
    local(434, 556, sign, -0.07, 0.89)
    // The office call sign M H T, set in Morse.
    local(411, 590, () => {
      let x = -62
      for (let ch of '-- .... -') {
        if (ch === ' ') {
          x += 13
          continue
        }
        let w = ch === '-' ? 14 : 3.7
        line(x, 0, x + w, 0, petrol, 2.7)
        x += w + 5
      }
    })
  }
  // The night desk's rubber handstamp, printed from a separate, worn die.
  function cancel() {
    local(
      101,
      101,
      () => {
        for (let [d, w] of [
          [86, 3.3],
          [81.5, 1.3],
          [58, 1.6],
          [54.3, 0.9],
        ])
          oval(0, 0, d, d, null, oxide, w)
        for (let i = 0; i < 92; i++) {
          let a = (T * i) / 92
          line(77 * cos(a), 77 * sin(a), 79.4 * cos(a), 79.4 * sin(a), oxide, i % 4 ? 1 : 1.84)
        }
        arcText('MIST HARBOR', 61.5, 2.39, false, 'bold 16px ' + serif, oxide)
        arcText('TELEGRAPH', 74.2, 1.99, true, 'bold 16px ' + serif, oxide)
        both(() => star(68, 2, 7.5, oxide, 5))
        for (let y of [-18, 18]) {
          line(-54, y, 54, y, oxide, 2.3)
          line(-51, y * 1.2, 51, y * 1.2, oxide, 0.92)
        }
        letters('19 JUL', 0, 39, 'bold 14px ' + mono, oxide, 1)
        star(0, 47, 3, oxide, 4)
      },
      -0.266,
      0.986,
      1,
    )
  }
  function wear(c, stamp) {
    const q = c.getContext('2d'),
      w = c.width,
      h = c.height,
      m = q.getImageData(0, 0, w, h),
      b = m.data,
      coarse = field(w, h, stamp ? 24 : 54),
      fine = field(w, h, 4)
    for (let y = 0, j = 3; y < h; y++)
      for (let x = 0; x < w; x++, j += 4) {
        if (!b[j]) continue
        let u = coarse(x, y),
          v = fine(x, y)
        let ink = stamp ? 0.87 + 0.61 * u + 0.8 * v + r(-0.31, 0.31) : 0.98 + 0.23 * u + 0.32 * v + r(-0.12, 0.12)
        if (rnd() < (stamp ? 0.061 : 0.009)) ink *= rnd() * 0.32
        b[j] *= clamp(ink)
      }
    q.putImageData(m, 0, 0)
    q.save()
    q.globalCompositeOperation = 'destination-out'
    for (let i = 0; i < (stamp ? 910 : 1400); i++) {
      let x = r(0, w / D),
        y = r(0, h / D)
      q.strokeStyle = 'rgba(0,0,0,' + r(0.18, 0.95) + ')'
      q.lineWidth = r(0.24, 1.14)
      q.beginPath()
      q.moveTo(x, y)
      q.lineTo(x + r(0.2, stamp ? 3.8 : 2.4), y + r(-0.7, 0.47))
      q.stroke()
    }
    q.restore()
    return c
  }
  function makeSheet() {
    const edge = deck(26, 20, 748, 610),
      pulp = plate(W, H, stock),
      print = wear(plate(W, H, form), false),
      stamp = wear(plate(202, 202, cancel), true)
    return plate(W, H, () => {
      bloom(420, 619, 374, 38, '#46240f42', '#46240f18', '#46240f00')
      bloom(248, 624, 198, 32, '#321d0b35', '#42220700')
      shadow(18, 3, 11, '#412a1645', () => path(edge, '#b59869'))
      shadow(5, 1.3, 3.5, '#3a230f66', () => path(edge, '#bda36f'))
      local(0.3, 1.9, () => path(edge, '#ad8e61', '#866d48', 0.65))
      cut(edge, () => {
        put(pulp)
        path(edge, null, '#9f713934', 10)
        path(edge, null, '#c0894145', 4.2)
        path(edge, null, '#ffffe5bb', 2.45)
        alpha(0.19, () => put(print, -0.47, 0.38))
        alpha(0.95, () => put(print))
        g.save()
        g.globalCompositeOperation = 'multiply'
        alpha(0.18, () => put(stamp, 535.8, 437.7))
        alpha(0.93, () => put(stamp, 535, 437))
        g.restore()
        crease(296, 10, 634, 1.552, 0.69)
        crease(16, 393, 770, -0.008, 0.51)
        crease(656, 638, 170, -0.71, 0.35)
        crease(22, 80, 118, -0.72, 0.29)
        for (let i = 0; i < 3200; i++) {
          let x = r(25, 776),
            y = r(18, 632)
          line(x, y, x + r(0.1, 3), y + r(-1.2, 1.2), i % 3 ? '#fffcef2b' : '#7755201e', r(0.2, 0.72))
        }
        for (let [x, y] of [
          [37, 168],
          [37, 195],
        ]) {
          bloom(x, y, 7, 6, '#784c2494', '#b9874220', '#92521a00')
          oval(x, y + 0.9, 2.4, 2, '#fff8d7')
          oval(x, y, 2.2, 1.85, '#6e5335')
          oval(x + 0.5, y + 0.45, 1.55, 1, '#c4ab80')
        }
      })
      path(edge, null, '#7f5c3673', 0.88)
    })
  }
  function tapeFace(rev, edge) {
    let tex = plate(L, 2 * B, () => fibre(rev ? 2 : 1))
    return plate(L, 2 * B, () => {
      cut(edge, () => {
        put(tex)
        box(0, 0, L, 2 * B, grad(0, 0, 0, 2 * B, '#ffefd82e', '#0000000e', '#fffde804', '#05010030'))
        if (rev) {
          box(0, 0, L, 2 * B, grad(0, 0, L, 0, '#2b221d36', '#5342301c', '#81705b27', '#b2987049'))
          for (let j = 0; j < 360; j++) {
            let x = r(0, L),
              y = r(0, 76)
            line(x, y, x + r(1, 33), y + r(-0.4, 0.4), j % 2 ? '#ecdbb52c' : '#21170e47', r(0.23, 0.8))
          }
          box(L - 47, 0, 47, 76, grad(L - 47, 0, L, 0, '#c2aa7c00', '#c1ab8263', '#ead39cb5'))
        } else {
          const gilt = grad(178, 0, 506, 16, '#9e8353', '#e0c48c', '#b19a71', '#eed7a3', '#aa895b')
          local(L / 2, B, () => {
            both(() => {
              line(112, -1, 261, -1, '#b89a645f', 0.85)
              line(118, 2, 230, 2, '#e5c0784f', 0.69)
              star(108, 0, 4.8, '#cdb47c')
              dot(267, 0, 1.3, '#b89759')
              path(
                'M43 -14 H64 Q79 -14 88 0 Q79 14 64 14 H43 M51 -10 H63 Q76 -10 83 0 Q76 10 63 10 H51',
                null,
                '#c9ac72',
                0.89,
              )
              for (let i = 0; i < 6; i++) {
                let x = 52 + i * 4
                line(x, -7 + i * 0.48, x + 4, 6 - i * 0.48, '#b99b61', 0.74)
              }
              star(93, 0, 4, '#e0bb7b', 4)
            })
          })
          letters('CONFIDENTIAL', L / 2, 57, 'bold 12.8px ' + serif, gilt, 3.2)
          for (let i = 0; i < 3; i++) {
            let x = L - 27 - 6 * i
            path(`M${x} 24 l-10 9 10 9`, null, '#d3ba84', 1.32)
          }
          for (let i = 0; i < 540; i++) {
            let x = r(0, L),
              y = r(0, 76)
            line(x, y, x + r(0.1, 3.1), y + r(-0.55, 0.55), i % 2 ? '#151715a3' : '#ecd9a521', r(0.3, 0.98))
          }
        }
        path(edge, null, rev ? '#ead7b17d' : '#d5c5a666', 1.44)
        for (let j = 0; j < 140; j++) {
          let x = r(0, L),
            y = j % 2 ? 1 : 75
          line(x, y, x + r(1, 8), y + r(-1, 1), '#e8d6b64a', 0.5)
        }
      })
    })
  }
  function engrave() {
    seed = 7191897
    const sheet = makeSheet(),
      edge = deck(1, 1, L - 2, 2 * B - 2, true)
    return { sheet, face: tapeFace(false, edge), gum: tapeFace(true, edge), atlas: host ? plate(708, 340) : null }
  }
  // Isometric developable sheet. s = material distance normal to the moving
  // contact line, v = distance along it. Parametrise a leaning, tightening
  // spiral by arc length, not by angle or the visible length of its projection.
  function profile(c, a, R, e) {
    const ca = cos(a),
      sa = sin(a),
      end = (L - c) * ca + B * sa,
      rows = []
    let s = 0,
      t = 0,
      x = 0,
      z = 0
    function row() {
      let low = -B / ca + (s * sa) / ca,
        high = B / ca + (s * sa) / ca
      if (sa > 1e-6) {
        low = max(low, (-c - s * ca) / sa)
        high = min(high, (L - c - s * ca) / sa)
      }
      rows.push({ s, x, z, u: x + 0.12 * z, v: -0.56 * z, low, high, t })
    }
    row()
    while (s < end - 0.00001 && rows.length < 1350) {
      let k = max(0.29, 1 - (0.072 * t) / T),
        dt = min(0.1, 1.18 / max(1, k * hypot(R * cos(t) - e * 0.5 * sin(t), R * sin(t))))
      let angle = t + dt,
        f = max(0.29, 1 - (0.072 * angle) / T),
        X = f * (R * sin(angle) + e * 0.5 * cos(angle)) - e * 0.5,
        Z = R * (1 - f * cos(angle))
      let ds = hypot(X - x, Z - z),
        q = min(1, (end - s) / max(ds, 0.00001))
      x += q * (X - x)
      z += q * (Z - z)
      t += dt * q
      s += ds * q
      row()
    }
    return rows
  }
  // Re-cut the two textures into the moving contact frame, so fibres and
  // lettering stay fixed to their own material coordinates even on a diagonal.
  function prepareAtlas(c, a) {
    const old = g
    g = plates.atlas.getContext('2d')
    g.clearRect(0, 0, 708, 340)
    for (let j = 0; j < 2; j++) local(0, 85 + j * 170, () => put(j ? plates.gum : plates.face, -c, -B), a)
    g = old
  }
  function scroll(c, a, R, e, air) {
    const rows = profile(c, a, R, e),
      bands = []
    let left = 0,
      right = 0,
      top = 0,
      bottom = 0,
      peak = 0
    for (let i = 1; i < rows.length; i++) {
      let p = rows[i - 1],
        q = rows[i]
      left = min(left, q.u)
      right = max(right, q.u)
      peak = max(peak, q.z)
      top = min(top, q.low)
      bottom = max(bottom, q.high)
      bands.push({ p, q, h: p.z + q.z })
    }
    // Penumbra narrows to a dark meniscus exactly at the bond.
    const spread = 4 + peak * 0.2 + air * 0.45
    let w = right - left,
      mid = (left + right) * 0.5
    bloom(
      mid + peak * 0.12 + air * 0.21,
      (top + bottom) * 0.5 + peak * 0.2 + air * 0.65,
      w * 0.75 + spread + 5,
      (bottom - top) * 0.78 + spread,
      '#21120586',
      '#30190954',
      '#38230700',
    )
    alpha(1 - clamp(air / 19), () => {
      let lo = rows[0].low,
        hi = rows[0].high
      box(
        -11,
        lo,
        25,
        max(0, hi - lo),
        grad(-11, 0, 14, 0, '#24150300', '#1a100b66', '#1b100bba', '#2b140d33', '#35190f00'),
      )
      for (let i = 0; i < 9; i++) {
        let v = lerp(lo, hi, (i + 0.5) / 9)
        line(0.3, v, 2.6 + 2 * sin(c * 0.12 + i * 7), v - 1.6, '#d6b07990', 0.56)
      }
    })
    prepareAtlas(c, a)
    const tex = plates.atlas
    // A z sort permits the tip to turn back under the lifted span. A separate
    // end-grain pass below records the fine nested cut edges of the wound sheet.
    bands.sort((a, b) => a.h - b.h)
    for (const { p, q } of bands) {
      let d = q.u - p.u,
        ds = q.s - p.s
      if (abs(d) < 0.008 || ds < 0.002) continue
      let side = d < 0 ? 1 : 0,
        lo = max(-84, min(p.low, q.low) - 0.8),
        hi = min(84, max(p.high, q.high) + 0.8)
      if (hi <= lo) continue
      let dx = (q.x - p.x) / ds,
        dz = (q.z - p.z) / ds,
        n = side ? -1 : 1,
        lum = n * (dx * 0.82 + dz * 0.48),
        glint = pow(max(0, n * (dx * 0.946 + dz * 0.325)), 24)
      let shine = side ? 0.27 * (lum - 0.35) + 0.24 * glint : 0.23 * (lum - 0.83) + 0.115 * glint
      g.save()
      g.translate(p.u, p.v)
      g.transform(d / ds, (q.v - p.v) / ds, 0, 1, 0, 0)
      let pad = min(0.58, (0.43 * ds) / abs(d))
      g.drawImage(tex, p.s * D, (85 + 170 * side + lo) * D, ds * D, (hi - lo) * D, -pad, lo, ds + pad * 2, hi - lo)
      let m = (p.low + q.low) / 2,
        b = (p.high + q.high) / 2
      if (b > m) {
        g.globalAlpha = clamp(abs(shine))
        box(-pad * 0.38, m, ds + pad * 0.76, b - m, shine > 0 ? '#fff4dc' : '#0a0806')
      }
      g.restore()
    }
    const near = (s) => B / cos(a) + s * Math.tan(a)
    let segments = []
    for (let i = 1; i < rows.length; i++) {
      const p = rows[i - 1],
        q = rows[i]
      if (q.high < near(q.s) - 0.15) break
      segments.push([p, q])
    }
    // The axial opening is deliberately dark, not a solid black end cap.
    if (segments.length && segments[segments.length - 1][1].t > T) {
      const last = segments[segments.length - 1][1],
        wound = last.t
      let cap = new Path2D()
      for (let [p, q] of segments) if (q.t <= T + 0.07) cap.lineTo(q.u, q.high + q.v)
      cap.closePath()
      path(cap, '#211c17')
      for (let [p, q] of segments) {
        let light = 0.44 + 0.32 * cos(q.t - 1.3)
        line(p.u, p.high + p.v, q.u, q.high + q.v, '#0b0b09', 1.55)
        line(
          p.u,
          p.high + p.v - 0.37,
          q.u,
          q.high + q.v - 0.37,
          `rgba(239,211,160,${light * (1 - (0.38 * q.t) / wound)})`,
          0.67,
        )
      }
    } else {
      for (let [p, q] of segments) line(p.u, p.high + p.v, q.u, q.high + q.v, '#a88e63', 0.72)
    }
    if (a > 0.014) {
      for (let i = 1; i < rows.length; i++) {
        const p = rows[i - 1],
          q = rows[i]
        if (q.high < near(q.s) - 0.06 && q.t < 4.95) line(p.u, p.v + p.high, q.u, q.v + q.high, '#f0d49a', 0.92)
      }
    }
  }
  function peel(p) {
    const f = min(1, p / F),
      after = clamp((p - F) / (1 - F)),
      dist = f * (L + 5),
      c = max(0, L + 5 - dist),
      a = (0.853 * exp(-dist / 54) + 0.042 * sin(PI * f)) * smooth(0.81, 0.28, f),
      lift = sin(PI * after),
      drift = smooth(0, 1, after)
    const R =
      7.15 + 23.6 * smooth(0, 143, dist) + 4.3 * sin(PI * f) - 9.7 * drift + 1.7 * sin(after * 3 * PI) * lift
    const lean = (86 + 21 * sin(PI * f)) * smooth(67, 236, dist) * smooth(637, 405, dist) + 11 * lift
    let x = 400 - L * 0.5 * cos(slant) + 8 * drift + 15 * lift,
      y = Y - L * 0.5 * sin(slant) + 112 * drift - 13 * lift
    local(
      x,
      y,
      () => {
        if (c > 0) {
          const d = B * Math.tan(a)
          let clip = new Path2D()
          clip.moveTo(-3, -B - 4)
          clip.lineTo(c - d - 4 * Math.tan(a), -B - 4)
          clip.lineTo(c + d + 4 * Math.tan(a), B + 4)
          clip.lineTo(-3, B + 4)
          clip.closePath()
          cut(clip, () => {
            shadow(4, 0.9, 3.3, '#2b180b78', () => put(plates.face, 0, -B))
            shadow(1.3, 0.2, 1.2, '#180e09b3', () => put(plates.face, 0, -B))
          })
        }
        local(c, 0, () => scroll(c, a, R, lean, 26 * lift), -a)
      },
      slant - 0.53 * drift - 0.21 * lift,
    )
  }
  const text = fields[1]
  const delivery = fields[2].match(/(\d{1,2}[:：]\d{2})$/)?.[1] || ''
  const sender = fields[2].slice(0, fields[2].length - delivery.length).replace(/[·，,\s]+$/, '')

  class HarborTelegram {
    constructor() {
      const root = host.attachShadow({ mode: 'open' })
      root.innerHTML = `<style>
 :host{display:block;position:relative;width:100%;max-width:566px;margin:1.1em auto .9em;isolation:isolate;overflow-anchor:none;direction:ltr;writing-mode:horizontal-tb;text-indent:0;text-align:left;line-height:1.4;letter-spacing:normal;color:#1c3738;font-family:'Songti SC',STSong,SimSun,serif;-webkit-text-size-adjust:100%;text-size-adjust:100%}
 *,*::before,*::after{box-sizing:border-box}
 .telegram{position:relative;width:100%;container-type:inline-size}
 .sheet{position:relative;width:100%;aspect-ratio:800/660;transform:rotate(-.52deg);transform-origin:50% 50%;isolation:isolate}
 canvas{position:absolute;display:block;left:0;top:0;width:100%;height:auto;pointer-events:none;user-select:none;-webkit-user-select:none}
 .film{top:40.90909091%}
 .words{position:absolute;display:block;top:63.33333333%;left:5%;width:90%;height:7.87878788%;padding:0;margin:0;border:0;background:none;text-indent:0;text-align:center;white-space:pre;word-spacing:0;writing-mode:horizontal-tb;line-break:strict;font:600 4.1cqw/6.5cqw 'Songti SC',STSong,'Noto Serif CJK SC','Source Han Serif SC',SimSun,'PMingLiU',serif;letter-spacing:.15cqw;font-kerning:none;font-variant-east-asian:normal;font-feature-settings:'palt' 0;color:#182326;text-shadow:.018em .02em .023em #2c1e1355,-.012em -.012em .02em #0c292c47;mix-blend-mode:multiply;transform:rotate(-.36deg);user-select:none;-webkit-user-select:none;pointer-events:none}
 .words[hidden]{display:none}.open .words{user-select:text;-webkit-user-select:text;pointer-events:auto;cursor:text}
 .words::selection{background:#98c4bd;color:#102629}
 .grip{position:absolute;left:7%;right:6%;top:58.9%;height:16.75%;transform:rotate(-2.18deg);touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
 .grip:active,.drag .grip{cursor:grabbing}.open .grip,.moving .grip{pointer-events:none}
 .grip::after{content:'';display:block;position:absolute;right:-2%;top:-7%;width:16%;height:95%;background:radial-gradient(ellipse at 69% 36%,#ffefbf4f,transparent 61%);opacity:0;transition:opacity .2s;pointer-events:none}
 @media(hover:hover){.telegram:not(.drag):not(.moving):not(.open) .grip:hover::after{opacity:1}button:hover .label{border-color:currentColor}}
 button{display:flex;align-items:center;justify-content:center;gap:1em;min-height:46px;background:none;box-shadow:none;border:0;color:var(--telegram-action,#893924);margin:-2px auto 0;padding:5px 9px;cursor:pointer;touch-action:manipulation;letter-spacing:.14em;font:inherit;font-size:15px;font-size:clamp(14px,3.65cqw,16px);line-height:1.55;-webkit-tap-highlight-color:transparent}
 button .label{letter-spacing:.14em;border-bottom:1px solid transparent}button::before,button::after{content:'';display:block;width:2.8em;height:3px;background:linear-gradient(to right,currentColor 0 37%,transparent 37% 49%,currentColor 49% 57%,transparent 57% 69%,currentColor 69% 77%,transparent 77% 89%,currentColor 89%);opacity:.75}button::after{transform:rotate(180deg)}button:focus-visible{outline:2px solid currentColor;outline-offset:2px}button:active{opacity:.72}
 .sr{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap;user-select:none;-webkit-user-select:none}
 @media(prefers-reduced-motion:reduce){.grip::after{transition:none}}
 @media(forced-colors:active){.words{mix-blend-mode:normal;background:Canvas;color:CanvasText}button{color:ButtonText}}
 </style>
 <div class="telegram" role="group" lang="zh-CN" aria-label="雾港密电">
 <div class="sheet">
 <canvas class="form" width="${round(W * D)}" height="${round(H * D)}" role="img" aria-label="雾港电报局，MIST HARBOR TELEGRAPH。编号 0719，1897 年 7 月 19 日。发件人 L.Y.，收件人 私人，送达时间 23:17。"></canvas>
 <p class="words" id="telegram-text" hidden aria-hidden="true"></p>
 <canvas class="film" width="${round(W * D)}" height="${round((H - 270) * D)}" aria-hidden="true"></canvas><div class="grip" aria-hidden="true"></div>
 </div>
 <button type="button" aria-expanded="false" aria-controls="telegram-text" aria-describedby="hint"><span class="label">从右上角揭开密电</span></button>
 <span id="hint" class="sr">可点按，也可从黑纸条的右上角向左拖动。按回车或空格切换，按 Escape 复原。</span><span class="sr status" role="status" aria-atomic="true"></span>
 </div>`
      const $ = (s) => root.querySelector(s)
      this.wrap = $('.telegram')
      this.sheet = $('.sheet')
      this.form = $('.form')
      this.film = $('.film')
      this.film.d = D
      this.ctx = this.film.getContext('2d')
      this.rest = createRestLayer(prepared, 'film', this.ctx)
      this.words = $('.words')
      this.words.textContent = text
      this.btn = $('button')
      this.label = $('.label')
      this.status = $('.status')
      this.grip = $('.grip')
      this.form.setAttribute('aria-label', [fields[0], fields[2]].join('，'))
      if ([...text].length > 20)
        this.words.style.cssText =
          'white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;font-size:3.1cqw;line-height:3.2cqw'
      this.p = this.goal = +(progress.get() === 'revealed')
      this.idle = 0
      this.drag = null
      this.motion = motionPreference()
      this.reduce = () => {
        if (this.motion.matches && !this.drag) this.settle()
      }
      this.btn.addEventListener('click', () => {
        this.dropCapture()
        this.go(1 - this.goal)
      })
      root.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && (this.goal || this.p || this.drag)) {
          e.preventDefault()
          this.dropCapture()
          this.go(0)
          this.btn.focus({ preventScroll: true })
        }
      })
      this.grip.addEventListener('pointerdown', (e) => this.start(e))
      this.grip.addEventListener('pointermove', (e) => this.move(e))
      this.grip.addEventListener('pointerup', (e) => this.up(e))
      for (let k of ['lostpointercapture', 'pointercancel'])
        this.grip.addEventListener(k, (e) => {
          if (this.drag && e.pointerId === this.drag.id) {
            this.dropCapture()
            this.go(0)
          }
        })
      this.grip.addEventListener('contextmenu', (e) => e.preventDefault())
      if (!CSS.supports('font-size', '1cqw')) {
        this.resize = () => {
          const u = this.wrap.clientWidth / 800
          this.words.style.fontSize = 32.8 * u + 'px'
          this.words.style.lineHeight = 52 * u + 'px'
          this.words.style.letterSpacing = 1.2 * u + 'px'
        }
        if (typeof ResizeObserver !== 'undefined') this.observer = new ResizeObserver(this.resize)
      }
    }
    paintForm() {
      const ctx = this.form.getContext('2d')
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, this.form.width, this.form.height)
      ctx.drawImage(plates.sheet, 0, 0, this.form.width, this.form.height)
      if (customTexture) {
        ctx.save()
        ctx.setTransform(D, 0, 0, D, 0, 0)
        ctx.beginPath()
        ctx.rect(28, 22, 744, 606)
        ctx.clip()
        ctx.globalCompositeOperation = 'multiply'
        ctx.globalAlpha = 0.26
        drawCoverImage(ctx, customTexture, 28, 22, 744, 606, block.image?.focus)
        ctx.restore()
      }
      paintSheetText(ctx)
    }
    connectedCallback() {
      if (!plates) plates = engrave()
      if (plates.face && !plates._tapeLabeled) {
        plates = { ...plates, face: composeTapeFace(plates.face), _tapeLabeled: true }
      }
      this.paintForm()
      this.motion.addEventListener?.('change', this.reduce)
      if (this.resize) {
        this.resize()
        this.observer?.observe(this.wrap)
      }
      this.settle()
      if (block.image?.src) {
        loadTextureImage(block.image.src).then(img => {
          if (!img || this.disposed) return
          customTexture = img
          this.paintForm()
        })
      }
    }
    disconnectedCallback() {
      this.disposed = true
      this.rest.invalidate()
      frames.cancelAnimationFrame(this.idle)
      this.dropCapture()
      this.motion.removeEventListener?.('change', this.reduce)
      this.observer?.disconnect()
    }
    paint() {
      this.words.hidden = this.p === 0
      if (!this.p) return this.rest.paint(() => this.draw())
      this.rest.invalidate()
      this.draw()
    }
    draw() {
      g = this.ctx
      g.setTransform(D, 0, 0, D, 0, -270 * D)
      g.clearRect(0, 270, W, H - 270)
      peel(this.p)
      g = null
    }
    start(e) {
      if (this.drag || !e.isPrimary || e.button !== 0 || this.p !== 0 || this.goal) return
      e.preventDefault()
      this.drag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        width: max(1, (this.sheet.clientWidth * L) / W),
        moved: false,
        peak: 0,
      }
      this.grip.setPointerCapture(e.pointerId)
      this.wrap.classList.add('drag')
      this.btn.focus({ preventScroll: true })
    }
    move(e) {
      let d = this.drag
      if (!d || d.id !== e.pointerId) return
      let dx = d.x - e.clientX,
        dy = d.y - e.clientY
      if (!d.moved && hypot(dx, dy) < 5) return
      d.moved = true
      let f = clamp((dx + min(0.19 * d.width, max(0, dy) * 0.48)) / (d.width * 0.96))
      d.peak = max(f, d.peak)
      this.p = F * f
      frames.cancelAnimationFrame(this.idle)
      this.idle = frames.requestAnimationFrame(() => this.paint())
    }
    up(e) {
      const d = this.drag
      if (!d || d.id !== e.pointerId) return
      this.move(e)
      let open = !d.moved || this.p > F * 0.23 || (d.peak < 0.23 && this.p > F * 0.095)
      this.dropCapture()
      this.go(+open)
    }
    dropCapture() {
      const d = this.drag
      this.drag = null
      this.wrap.classList.remove('drag')
      if (d && this.grip.hasPointerCapture(d.id)) this.grip.releasePointerCapture(d.id)
    }
    go(v) {
      frames.cancelAnimationFrame(this.idle)
      this.goal = v
      progress.set(v ? 'revealed' : '')
      this.words.setAttribute('aria-hidden', 'true')
      this.wrap.classList.remove('open')
      this.wrap.classList.add('moving')
      this.status.textContent = ''
      this.label.textContent = v ? '复原密电' : '从右上角揭开密电'
      if (!v) {
        const s = window.getSelection()
        if (s && s.containsNode && s.containsNode(this.words, true)) s.removeAllRanges()
      }
      if (this.motion.matches || v === this.p) return this.settle()
      const from = this.p,
        t0 = performance.now(),
        duration = max(210, (v ? 1870 : 1350) * pow(abs(v - from), 0.82))
      const step = (now) => {
        const t = clamp((now - t0) / duration)
        if (t === 1) return this.settle()
        let q = t < 0.2 ? (t * t) / 0.32 : t > 0.8 ? 1 - ((1 - t) * (1 - t)) / 0.32 : (t - 0.1) / 0.8
        this.p = lerp(from, v, q)
        this.paint()
        this.idle = frames.requestAnimationFrame(step)
      }
      this.idle = frames.requestAnimationFrame(step)
    }
    settle() {
      frames.cancelAnimationFrame(this.idle)
      this.p = this.goal
      this.paint()
      this.wrap.classList.remove('moving')
      this.wrap.classList.toggle('open', !!this.goal)
      this.btn.setAttribute('aria-expanded', String(!!this.goal))
      this.label.textContent = this.goal ? '复原密电' : '从右上角揭开密电'
      this.words.setAttribute('aria-hidden', String(!this.goal))
      this.status.textContent = this.goal ? text : ''
    }
  }
  if (!host) return engrave()
  if (prepared) plates = { ...prepared, atlas: plate(708, 340) }
  return new HarborTelegram()
}
