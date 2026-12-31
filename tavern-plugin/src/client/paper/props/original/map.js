import { motionPreference } from './motion.js'
import { drawCoverImage, loadTextureImage } from '../surface.js'

const AUTO_TRACK = [
  [0.24, 0.62],
  [0.52, 0.44],
  [0.77, 0.3],
  [0.36, 0.3],
  [0.68, 0.66],
  [0.48, 0.72],
]

function parsePins(raw, presetPins = [], width = 1800, height = 1160) {
  const text = String(raw || '').trim()
  if (!text) return []
  const chunks = text.split(/[；;]+/).map(s => s.trim()).filter(Boolean)
  const items = chunks.map(chunk => {
    const m = chunk.match(/^([^:：]+)[:：](.+)$/)
    if (m) return { name: m[1].trim(), note: m[2].trim() }
    return { name: chunk, note: '' }
  })
  return items.slice(0, 6).map((it, idx) => {
    const hit = Array.isArray(presetPins)
      ? presetPins.find(p => p.name === it.name || it.name.includes(p.name) || p.name.includes(it.name))
      : null
    const auto = AUTO_TRACK[idx % AUTO_TRACK.length]
    const x = hit ? Math.max(0.08, Math.min(0.92, hit.x)) : auto[0]
    const y = hit ? Math.max(0.12, Math.min(0.88, hit.y)) : auto[1]
    return { name: it.name, note: it.note, x: x * width, y: y * height }
  })
}

/* DSH Tavern · 纸上剧场 / IV   雾港古董航海图
   Original fictional hydrographic plate, verso and developable-strip renderer.
   Study reference: Paperlab (Noor Mtir, 2026, Apache-2.0, 8e55b689),
   fold curvature and crease memory. No upstream modules, images or runtime.
   Sheet coordinates are also the coordinates of the red-ink marginalia. */
export function create(host, { frames = globalThis, prepared, artwork, block, progress, skin, part: section = 'full', scale = 2, requestPart, releasePart }) {
  const fields = block.fields

  const { PI, sin, cos, abs, min, max, round, floor, sqrt, hypot, exp, atan2 } = Math,
    T = 2 * PI,
    W = 1800,
    H = 1160,
    A = W / 4,
    B = H / 2,
    D = min(1.5, max(1, scale || 2)),
    coverScale = min(1.5, max(1.25, scale || 1.5))
  const clamp = (n, l = 0, h = 1) => min(h, max(l, n)),
    lerp = (a, b, t) => a + (b - a) * t
  function ease(x) {
    x = clamp(x)
    return x * x * (3 - 2 * x)
  }
  const marks = parsePins(fields[1], block.item.pins, W, H).map(({ x, y, name, note }) => [x, y, name, note])
  const originalRoute =
    marks.length === 3 &&
    marks.every(([x, y], i) => {
      const [u, v] = [
        [1308, 438],
        [1016, 706],
        [735, 525],
      ][i]
      return Math.abs(x - u) < 2 && Math.abs(y - v) < 2
    })
  const ink = '#123d40',
    deep = '#0b3034',
    blue = '#286060',
    sea = '#507974',
    gold = '#9d7038',
    ochre = '#b99759',
    red = '#982d21',
    paper = '#f4e7c6',
    ivory = '#fff3d3'
  const roman = 'Baskerville,Georgia,"Times New Roman","Liberation Serif",serif',
    song = '"Songti SC","Noto Serif CJK SC",STSong,SimSun,"PMingLiU",serif'
  let g,
    seed = 1897,
    cover,
    chart,
    small,
    grain,
    customTexture = null
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const R = (a, b) => lerp(a, b, rand())
  function canvas(w, h) {
    const c = host ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
    c.width = round(w)
    c.height = round(h)
    return c
  }
  function plate(w, h, d, fn) {
    let prev = g,
      c = canvas(w * d, h * d)
    g = c.getContext('2d')
    g.scale(d, d)
    g.lineJoin = g.lineCap = 'round'
    fn()
    g = prev
    return c
  }
  function at(x, y, a, fn, sx = 1, sy = sx) {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    g.scale(sx, sy)
    fn()
    g.restore()
  }
  function fade(v, fn) {
    g.save()
    g.globalAlpha *= clamp(v)
    fn()
    g.restore()
  }
  function grad(x, y, X, Y, ...cs) {
    let q = g.createLinearGradient(x, y, X, Y)
    cs.forEach((c, i) => q.addColorStop(i / (cs.length - 1), c))
    return q
  }
  function box(x, y, w, h, c) {
    g.fillStyle = c
    g.fillRect(x, y, w, h)
  }
  function frame(x, y, w, h, c = ink, b = 1) {
    g.lineWidth = b
    g.strokeStyle = c
    g.strokeRect(x, y, w, h)
  }
  function pen(p, f, c, b = 1) {
    if (typeof p === 'string') p = new Path2D(p)
    if (f) {
      g.fillStyle = f
      g.fill(p)
    }
    if (c) {
      g.strokeStyle = c
      g.lineWidth = b
      g.stroke(p)
    }
    return p
  }
  function clip(p, fn) {
    g.save()
    g.clip(typeof p === 'string' ? new Path2D(p) : p)
    fn()
    g.restore()
  }
  function line(x, y, X, Y, c = ink, b = 1) {
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(X, Y)
    g.strokeStyle = c
    g.lineWidth = b
    g.stroke()
  }
  function oval(x, y, a, b, f, c, w) {
    let p = new Path2D()
    p.ellipse(x, y, a, b, 0, 0, T)
    return pen(p, f, c, w)
  }
  function dot(x, y, r, c = ink) {
    oval(x, y, r, r, c)
  }
  function curve(n, xy, c, w = 1, f = null, closed = false) {
    let p = new Path2D()
    for (let i = 0; i <= n; i++) {
      let [x, y] = xy(i / n, i)
      if (i) p.lineTo(x, y)
      else p.moveTo(x, y)
    }
    if (closed) p.closePath()
    return pen(p, f, c, w)
  }
  function type(s, x, y, z, c = ink, gap = 0, style = 'normal', limit = 2000, halo = null) {
    let cn = /[\u3400-\u9fff]/.test(s)
    g.save()
    g.font = `${style} ${z}px ${cn ? song : roman}`
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
    g.fillStyle = c
    const letters = Array.from(s),
      ws = letters.map((ch) => g.measureText(ch).width),
      len = ws.reduce((a, b) => a + b, 0) + (ws.length - 1) * gap
    let m = g.measureText(cn ? '雾港' : 'HM'),
      base = ((m.actualBoundingBoxAscent || z * 0.72) - (m.actualBoundingBoxDescent || 0)) / 2
    g.translate(x, y)
    g.scale(min(1, limit / max(len, 1)), 1)
    let u = -len / 2
    g.lineWidth = z * 0.19
    g.strokeStyle = halo || c
    letters.forEach((ch, i) => {
      if (halo) g.strokeText(ch, u, base)
      g.fillText(ch, u, base)
      u += ws[i] + gap
    })
    g.restore()
  }
  function arc(s, r, mid, span, z, c, reverse = false) {
    Array.from(s).forEach((ch, i) => {
      let a = mid + span * (i / (s.length - 1) - 0.5) * (reverse ? -1 : 1)
      at(r * sin(a), -r * cos(a), a + (reverse ? PI : 0), () => type(ch, 0, 0, z, c, 0, 'bold'))
    })
  }
  function spark(x, y, r, c) {
    at(x, y, 0, () => pen('M0 -1 Q.05 -.08 .7 0 Q.06 .06 0 1 Q-.06 .06 -.7 0 Q-.05 -.08 0 -1Z', c), r)
  }
  function pair(fn) {
    fn()
    at(0, 0, 0, fn, -1, 1)
  }
  function anchor(x, y, s, c = ink, a = 0) {
    at(
      x,
      y,
      a,
      () => {
        oval(0, -15, 3, 3, null, c, 1.7)
        line(0, -12, 0, 15, c, 2.6)
        line(-9, -8, 9, -8, c, 2.3)
        pair(() => {
          pen('M0 17 Q11 11 13 2 L16 6 L15 -3 L7 2 L11 2 Q7 10 0 10Z', c)
          dot(9, -8, 1.5, c)
        })
      },
      s,
    )
  }
  // Cut acanthus, split nibs and a central pearl.
  function sprig(x, y, a, s, c = ink) {
    at(
      x,
      y,
      a,
      () => {
        pen('M0 0 C24 3 33 -19 55 -15 C75 -11 62 8 53 1 C48 -4 56 -10 58 -5', null, c, 1.25)
        pen(
          'M3 0 Q14 -2 26 -14 Q24 -5 3 0 M19 -4 Q32 -22 45 -20 Q34 -18 28 -11 M22 -5 Q40 -3 45 -10 Q42 1 22 -5 M4 2 Q15 9 22 4 Q12 12 4 2',
          c,
        )
        for (let j = 0; j < 7; j++) dot(35 + j * 3, -16 - 5 * sin(j * 0.42), 0.85, c)
        dot(58, -5, 2, c)
        spark(70, -8, 5, c)
      },
      s,
    )
  }
  function rule(x, y, w, c = gold) {
    at(x, y, 0, () => {
      pair(() => {
        line(9, 0, w, 0, c, 0.9)
        line(15, 2, w * 0.84, 2, c, 0.45)
        dot(w + 3, 0, 1.25, c)
        dot(7, 0, 1, c)
      })
      spark(0, 0, 6, c)
    })
  }
  function rose(x, y, s) {
    at(
      x,
      y,
      0,
      () => {
        oval(0, 0, 122, 122, '#eedeb4', ink, 1.7)
        oval(0, 0, 118, 118, blue, ink, 1)
        oval(0, 0, 108, 108, paper, ink, 1.4)
        for (let r of [105, 96, 81, 77, 59, 52, 31])
          oval(0, 0, r, r, null, r === 77 ? gold : ink, r === 96 ? 1.6 : 0.7)
        for (let i = 0; i < 360; i++)
          at(0, 0, (i * PI) / 180, () => {
            line(0, -105, 0, -(i % 10 ? (i % 5 ? 102 : 99) : 96), ink, i % 5 ? 0.55 : 1.1)
            if (i % 15 === 0) type(String(i || 360), 0, -89, 8, ink, 0, 'bold')
            if (i % 5 === 0) pen('M0 -117 L4.9 -112.5 L0 -109 L-4.9 -112.5Z', i % 10 ? ochre : ivory)
          })
        for (let rank = 2; rank >= 0; rank--)
          for (let i = 0; i < 16; i++) {
            if ((i % 2 ? 2 : i % 4 ? 1 : 0) !== rank) continue
            at(0, 0, (i * PI) / 8, () => {
              let r = [141, 99, 73][rank],
                u = [14, 12, 8][rank]
              pen(`M0 -${r} L${u} -${u} L0 0 L-${u} -${u}Z`, ivory, ink, 1.4)
              pen(`M0 -${r} L0 0 L-${u} -${u}Z`, rank === 1 ? gold : ink)
              line(2, -r * 0.76, u * 0.72, -u - 3, gold, 0.8)
              if (rank < 2)
                for (let k = 0; k < 8; k++) line(1, -u - 5 - k * 4, u * 0.75 - k * 0.58, -u - k * 4, ink, 0.5)
            })
          }
        oval(0, 0, 19, 19, ochre, ink, 1.6)
        oval(0, 0, 14, 14, ivory, ink, 1.3)
        for (let i = 0; i < 12; i++) at(0, 0, (i * T) / 12, () => pen('M0 -14 L2 0 L-2 0Z', ink))
        dot(0, 0, 5, gold)
        at(0, -144, 0, () => {
          pair(() => pen('M0 6 C-1 -8 -16 -13 -12 -2 C-30 -8 -12 -24 -3 -7 Q-11 -18 0 -30Z', ink, ivory, 0.7))
          box(-8, 0, 16, 3, gold)
        })
        for (let i = 0; i < 8; i++) {
          let a = (i * PI) / 4,
            r = i % 2 ? 139 : i === 0 ? 189 : 156
          type(
            ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][i],
            r * sin(a),
            -r * cos(a),
            i % 2 ? 14 : 24,
            ink,
            1,
            'bold',
            90,
            paper,
          )
        }
      },
      s,
    )
  }
  // Individual wave burins. Long broken horizontals alternate with pairs of breaking crests.
  function ripple(x, y, l, c, w, h = 1) {
    curve(10, (t) => [x + l * t, y + h * (0.6 * sin(t * 8) + 0.32 * cos(t * 15))], c, w)
  }
  function gull(x, y, s) {
    at(x, y, R(-0.32, 0.23), () => pen('M-12 -4 Q-5 -5 0 0 Q6 -6 13 -4 Q6 -4 0 3 Q-5 -3 -12 -4', ink), s)
  }
  function beacon(x, y, s) {
    at(
      x,
      y,
      0,
      () => {
        pen('M-29 1 L-20 -4 L-18 -15 L-9 -13 L-6 -54 L7 -54 L12 -15 L20 -14 L23 -4 L31 2Z', paper, ink, 1.5)
        pen('M2 -53 L7 -52 L12 -7 L4 -5Z M-21 -5 L-18 -14 L-10 -13 L-12 -5Z', blue)
        for (let i = 0; i < 22; i++) {
          let y = -51 + i * 2
          line(-1 + 2 * sin(i / 6), y, 6 + i * 0.24, y + 0.8, ink, 0.6)
        }
        pen('M-8 -35 L9 -34 L10 -26 L-9 -27Z', '#9c4931', ink, 0.7)
        box(-3, -18, 4, 10, ink)
        box(-2, -46, 2, 4, ink)
        box(-10, -56, 20, 3, ink)
        box(-7, -67, 14, 11, ink)
        box(-5, -66, 9, 8, '#ffdc76')
        line(0, -66, 0, -58, ink)
        pen('M-10 -67 L0 -75 L10 -67Z', ink)
        line(0, -75, 0, -81, ink, 1.4)
        dot(0, -81, 1.6, ink)
        frame(-11, -61, 22, 6, ink, 0.9)
        for (let j = -10; j <= 10; j += 4) line(j, -61, j, -56, ink, 0.65)
        for (let k = 0; k < 28; k++) {
          let u = R(-32, 32),
            v = R(-6, 3)
          line(u, v, u + R(3, 12), v - 1, k % 3 ? ink : gold, R(0.5, 1.6))
        }
      },
      s,
    )
  }
  // A three-masted barque. Stays behind, individual courses, reef bands, seams, shrouds and ratlines in front.
  function barque(x, y, s) {
    at(
      x,
      y,
      0,
      () => {
        for (let i = 0; i < 70; i++) {
          let v = R(1, 26),
            u = R(-95, 94)
          ripple(u, v, R(5, 48) * (1 - v / 33), i % 4 ? ink : ivory, R(0.45, 1.3), 0.7)
        }
        line(-69, -20, -122, -43, deep, 2.6)
        line(-69, -14, -122, -43, ink, 0.8)
        line(-119, -42, -37, -130, ink, 0.95)
        line(-116, -41, -42, -99, ink, 0.65)
        const spars = [
          [-42, 128, 49],
          [9, 151, 58],
          [58, 109, 37],
        ]
        for (let [u, h, w] of spars) {
          line(u, -19, u + 5, -h, deep, 2.5)
          line(u + 5, -h, u - w * 0.62, -19, ink, 0.9)
          line(u + 5, -h, u + 34, -21, ink, 0.7)
          line(u + 5, -h, u + 6, -h - 10, ink)
          at(u + 5, -h - 9, 0, () => pen('M0 0 Q9 -3 17 0 T37 -2 Q23 6 14 4 T0 6Z', red, deep, 0.4))
          box(u - 5, -h * 0.69, 15, 3, ink)
        }
        line(-37, -128, 14, -150, ink, 0.75)
        line(14, -150, 63, -109, ink, 0.8)
        for (let j = 0; j < 2; j++) {
          let u = -115 + j * 22,
            v = -42 + j * 8,
            h = -108 + j * 25
          const p = pen(
            `M${u} ${v} Q${u + 33} ${v - 26} -42 ${h} L-49 -29 Q${u + 20} -34 ${u} ${v}Z`,
            paper,
            ink,
            1.1,
          )
          clip(p, () => {
            for (let i = 0; i < 19; i++) line(u + i * 4, v, u + 30 + i * 4, h, blue, 0.6)
          })
        }
        pen('M58 -88 L101 -57 L87 -21 Q75 -23 57 -21Z', paper, ink, 1.4)
        for (let i = 0; i < 13; i++) line(64 + i * 2, -81 + i * 1.62, 61 + i * 2, -24, blue, 0.65)
        for (let [u, h, w] of spars) {
          for (let k = 0; k < 3; k++) {
            let y = -h + 10 + (k * (h - 35)) / 3,
              b = (h - 35) / 3 - 2,
              l = w * (0.56 + 0.21 * k),
              a = u + 4 - k * 2
            at(a, y, -0.07, () => {
              let p = pen(
                `M${-l * 0.48} 0 Q${-l * 0.76} ${b * 0.35} ${-l * 0.61} ${b + 3} Q-2 ${b - 5} ${l * 0.48} ${b} Q${l * 0.32} ${b * 0.53} ${l * 0.52} 0Z`,
                grad(-l * 0.62, 0, l * 0.5, b, '#b69e69', ivory, '#fff8df', '#c9bb90'),
                ink,
                1.15,
              )
              clip(p, () => {
                for (let i = -9; i <= 8; i++) {
                  let a = (l * i) / 15
                  pen(
                    `M${a} 0 Q${a - 8} ${b * 0.45} ${a - 4} ${b + 4}`,
                    null,
                    i % 3 ? sea : ink,
                    i % 3 ? 0.42 : 0.67,
                  )
                }
                for (let i = 0; i < 5; i++)
                  pen(
                    `M${-l * 0.7} ${b - i * 1.2} Q0 ${b - i * 1.2 - 6} ${l * 0.6} ${b - i * 1.2}`,
                    null,
                    ink,
                    0.52,
                  )
                line(-l * 0.6, 6, l * 0.55, 6, ink, 0.65)
              })
              line(-l * 0.62, 0, l * 0.65, 0, deep, 1.7)
              line(l * 0.63, 0, l * 0.72, b + 10, ink, 0.67)
              line(-l * 0.62, 0, -l * 0.72, b + 10, ink, 0.65)
            })
          }
          for (let i = 0; i < 6; i++) line(u + 2, -h * 0.57, u - 8 + i * 3.8, -17, ink, 0.7)
          for (let j = 0; j < 12; j++) {
            let t = j / 12
            line(u - 8 + t * 10, -19 - t * (h * 0.57 - 19), u + 11 - t * 9, -19 - t * (h * 0.57 - 19), ink, 0.6)
          }
        }
        pen('M-91 -29 Q-19 -16 84 -29 L78 -8 L61 1 L-61 0 Q-80 -6 -91 -29Z', deep, ink, 1.3)
        pen('M-87 -24 Q-5 -12 81 -24 L79 -18 Q-7 -8 -84 -19Z', ochre)
        for (let i = -76; i < 77; i += 8) box(i, -18 - i * i * 0.00095, 4, 2.8, ivory)
        for (let j = 0; j < 4; j++)
          pen(`M-75 ${-12 + j * 2.7} Q0 ${-5 + j * 2.1} 75 ${-14 + j * 2.7}`, null, j % 2 ? sea : gold, 0.8)
        pen('M-89 -34 Q0 -21 85 -34', null, ink, 1.1)
        for (let i = -84; i < 85; i += 5) line(i, -27 - i * i * 0.0009, i, -21 - i * i * 0.0009, ink, 1)
        for (let i = 0; i < 23; i++) ripple(R(-98, 88), R(-3, 6), R(4, 29), i % 3 ? ivory : ink, 0.85, 1.5)
      },
      s,
    )
  }
  // Laid stock: a shared sub-millimetre grain screen plus larger independent fibres, oxidation and wire lines.
  function stock(w, h, d) {
    if (!grain) {
      grain = canvas(512, 512)
      let q = grain.getContext('2d'),
        im = q.createImageData(512, 512),
        b = im.data
      for (let i = 0; i < b.length; i += 4) {
        let v = rand() + rand() - 1
        b[i] = v < 0 ? 49 : 255
        b[i + 1] = v < 0 ? 31 : 251
        b[i + 2] = v < 0 ? 9 : 218
        b[i + 3] = abs(v) * 43
      }
      q.putImageData(im, 0, 0)
    }
    g.save()
    g.scale(1 / d, 1 / d)
    g.fillStyle = g.createPattern(grain, 'repeat')
    g.fillRect(0, 0, w * d, h * d)
    g.restore()
    for (let i = 0; i < h; i += 3.25) line(0, i, w, i + 0.8, '#6c451311', 0.55)
    for (let i = 14; i < w; i += 51) {
      line(i, 0, i - 0.9, h, '#fff8d926', 1.3)
      line(i + 1, 0, i + 0.1, h, '#83551f11', 0.7)
    }
    for (let i = 0; i < (w * h) / 108; i++) {
      let x = R(0, w),
        y = R(0, h)
      if (i % 5) line(x, y, x + R(-3, 4), y + R(-1.6, 1.6), i % 3 ? '#54311a33' : '#fffde25c', R(0.24, 0.75))
      else dot(x, y, R(0.15, 0.92), '#76341749')
    }
    for (let i = 0; i < (w > 500 ? 310 : 75); i++) {
      let x = R(0, w),
        y = R(0, h),
        r = R(2, 27)
      if (i % 2) x = rand() < 0.5 ? R(0, 22) : w - R(0, 22)
      else if (i % 3) y = rand() < 0.5 ? R(0, 23) : h - R(0, 23)
      let z = g.createRadialGradient(x, y, 0, x, y, r)
      z.addColorStop(0, '#a3551821')
      z.addColorStop(0.7, '#9b4c1210')
      z.addColorStop(1, '#8d481000')
      box(x - r, y - r, 2 * r, 2 * r, z)
      for (let k = 0; k < 6; k++) dot(x + R(-r, r), y + R(-r, r), R(0.23, 1.33), '#7c3d163e')
    }
    for (let i = 0; i < 4; i++)
      at([0, w, w, 0][i], [0, 0, h, h][i], (PI * i) / 2, () => {
        let n = i % 2 ? h : w
        box(0, 0, n, 20, grad(0, 0, 0, 20, '#69371065', '#99582021', '#a7752a0a', '#a7752a00'))
        curve(round(n), (t) => [t * n, R(0.2, 1.7) + 0.44 * sin(t * 200)], '#6e3c1f99', 1)
        for (let k = 0; k < n / 4; k++) {
          let x = R(0, n)
          line(x, 0, x + R(-2, 2), R(0.8, 4), k % 3 ? '#78431e52' : '#fff8d691', 0.8)
        }
      })
  }
  function vignette() {
    let p = oval(0, 0, 148, 111, ink, deep, 1.4)
    clip(p, () => {
      box(-150, -115, 300, 230, grad(0, -110, 0, 62, '#729692', '#d4cea8', ivory, '#f8e6b9'))
      for (let i = 0; i < 91; i++) {
        let y = -110 + i * 1.6
        line(-150, y, 150, y, `rgba(14,64,64,${0.68 - i * 0.005})`, 0.64)
      }
      for (let i = 0; i < 130; i++) {
        let a = (T * i) / 130
        line(
          -75 + 21 * cos(a),
          -24 + 21 * sin(a),
          -75 + 222 * cos(a),
          -24 + 222 * sin(a),
          '#fff1bc87',
          i % 3 ? 0.6 : 1.7,
        )
      }
      oval(-75, -24, 21, 21, '#ffefc0', gold, 0.9)
      for (let k = 0; k < 80; k++) {
        let y = R(-86, 18),
          x = R(-150, 135)
        ripple(x, y, R(8, 42), ivory, R(0.45, 1.7), 1)
      }
      for (let k = 0; k < 3; k++) {
        let y = 27 + k * 8
        curve(
          120,
          (t, i) => [
            -150 + t * 300,
            y - (7 + sin(t * 20 + k * 3) * 4 + cos(t * 43) * 3) * abs(2 * t - 1) - R(0, 4),
          ],
          ink,
          0.85,
          ['#89a099', '#577e76', '#315856'][k],
        )
        box(-150, y, 300, 21, ['#89a099', '#577e76', '#315856'][k])
      }
      box(-150, 43, 300, 90, grad(0, 43, 0, 110, '#78a09a', blue, deep))
      for (let i = 0; i < 435; i++) {
        let x = R(-156, 150),
          y = R(43, 111)
        ripple(x, y, R(3, 32), i % 4 ? ink : paper, R(0.4, 1.25), 1 + (y - 43) / 55)
      }
      pen('M75 47 L88 36 L97 33 L103 21 L123 19 L157 6 L158 51Z', blue, ink, 1.5)
      for (let i = 0; i < 44; i++) {
        let x = R(95, 148)
        line(x, 35 - (x - 95) * 0.35, x - 9, 47, i % 4 ? deep : ochre, 0.95)
      }
      beacon(108, 22, 0.78)
      barque(-10, 62, 0.94)
      for (let i = 0; i < 6; i++) gull(R(-125, -67), R(-64, -8), R(0.31, 0.69))
    })
    for (let i = 0; i < 5; i++)
      oval(0, 0, 150 + i * 2, 113 + i * 2, null, [gold, ink, ink, ivory, ink][i], i === 2 ? 3 : 0.9)
    for (let j = 0; j < 160; j++) dot(154 * cos((T * j) / 160), 117 * sin((T * j) / 160), 0.78, ivory)
  }
  function makeCover() {
    seed = 41729
    return plate(A, B, coverScale, () => {
      box(0, 0, A, B, grad(0, 0, A, B, '#e2c897', '#f5e5c1', '#efe1bc', '#f8eaca', '#dfc294'))
      for (let k = 0; k < 4; k++)
        frame(
          14 + k * 4,
          14 + k * 4,
          A - 28 - k * 8,
          B - 28 - k * 8,
          k === 1 ? gold : ink,
          [1.5, 2.4, 0.85, 1.2][k],
        )
      for (let k = 0; k < 4; k++)
        at([0, A, A, 0][k], [0, 0, B, B][k], (k * PI) / 2, () => {
          let n = k % 2 ? B : A
          for (let j = 32; j < n - 30; j += 5) line(j, 15, j + 2, 21, ink, 0.7)
          sprig(36, 55, 0, 1.04)
          at(54, 35, PI / 2, () => sprig(0, 0, 0, 1), 1, -1)
          spark(40, 40, 9, gold)
          oval(21, 21, 9, 9, paper, ink, 1.2)
          spark(21, 21, 7, ink)
        })
      at(225, 56, 0, () => {
        pair(() => {
          sprig(37, 4, 0.07, 1.16)
          line(40, 11, 137, 11, ink, 0.7)
        })
        anchor(0, -1, 1.26)
        oval(0, -1, 26, 26, null, gold, 1.4)
        pair(() => {
          line(17, -14, -16, 13, gold, 1)
          dot(18, -15, 2, gold)
        })
      })
      type('E A S T E R N   S E A S', 225, 96, 12, blue, 2, 'bold')
      type('MIST HARBOR', 226.4, 135.1, 45, ochre, 2.1, 'bold', 358)
      type('MIST HARBOR', 225, 133, 45, deep, 2.1, 'bold', 358)
      rule(225, 205, 80)
      at(225, 338, 0, vignette)
      at(225, 445, 0, () =>
        pair(() => {
          sprig(100, -10, -0.42, 1.14)
          sprig(152, -32, -1.12, 0.75, gold)
        }),
      )
      at(225, 236, 0, () =>
        pair(() => {
          sprig(96, 13, 0.43, 1.15)
          spark(148, -19, 5, gold)
        }),
      )
      type('HARBOUR  &  APPROACHES', 225, 480, 13.5, ink, 1.8, 'bold')
      type('Surveyed  &  Engraved   ·   1897', 225, 505, 15, ink, 0.45, 'italic')
      rule(225, 526, 67)
      type('PLATE   Nº  IV', 225, 540, 10, ink, 2, 'bold')
      at(86, 460, -0.29, () => {
        fade(0.85, () => {
          for (let r of [43, 40, 28]) oval(0, 0, r, r, null, red, r === 40 ? 2 : 1)
          arc('DSH TAVERN', 34, 0, 2.38, 9.8, red)
          arc('MIST HARBOR', 34, PI, 2.47, 8, red, true)
          anchor(0, 0, 1.22, red)
          for (let i of [-1, 1]) spark(i * 34, 0, 4.6, red)
          for (let i = 0; i < 340; i++) {
            let x = R(-43, 43),
              y = R(-43, 43)
            if (hypot(x, y) < 44) line(x, y, x + 0.95, y - 0.22, '#ecd9b1b5', 0.86)
          }
        })
      })
      stock(A, B, coverScale)
      box(A - 18, 0, 18, B, grad(A - 18, 0, A, 0, '#8b6a3400', '#6f4d2033', '#fff3be66'))
      pen('M392 580 Q435 564 450 522 L450 580Z', '#76512845')
      pen(
        'M399 580 Q423 558 450 531 Q432 562 399 580',
        grad(411, 543, 441, 568, '#846438', ivory, '#b19b70'),
        gold,
        0.65,
      )
    })
  }
  function paintChartDynamic() {
    if (originalRoute) {
      type(marks[2]?.[2] || '', 577, 524, 35, deep, 7, 'bold', 168, ivory)
      type('EGRET  I.', 577, 555, 18, ink, 3, 'bold', 172, ivory)
      type('雾 港', 1576, 319, 38, deep, 6, 'bold', 159, ivory)
      type('MIST HARBOR', 1576, 354, 19, deep, 2.7, 'bold', 209, ivory)
      type(marks[0]?.[2] || '', 1275, 391, 27, deep, 3, 'bold', 170, ivory)
      type('Ferry  Pier', 1276, 415, 14, ink, 1.8, 'italic', 120, ivory)
      type(marks[1]?.[2] || '', 1026, 806, 27, deep, 3, 'bold', 146, ivory)
      type('Light  No. III   ·   Fl. 7s', 1026, 832, 15, deep, 0.8, 'italic', 180, ivory)
    } else {
      for (const [x, y, name] of marks)
        type(name, x, y - 48, 27, deep, 3, 'bold', Math.min(220, 2 * Math.min(x, W - x) - 80), ivory)
    }
    at(305, 199, 0, () => {
      if (fields[0]) type(fields[0], 0, -49, 25, ink, 7, 'bold', 340)
    })
    const knots = originalRoute
      ? [
          [1308, 438, 1253, 442, 1175, 476, 1131, 521],
          [1131, 521, 1067, 585, 1103, 724, 1016, 706],
          [1016, 706, 930, 687, 897, 741, 841, 659],
          [841, 659, 802, 602, 807, 553, 735, 525],
        ]
      : marks.slice(1).map(([u, v], i) => {
          const [x, y] = marks[i]
          return [x, y, x + (u - x) / 3, y, x + ((u - x) * 2) / 3, v, u, v]
        })
    for (let [i, v] of knots.entries()) {
      let xy = (t) => {
        let b = 1 - t
        return [0, 1].map(
          (j) =>
            b * b * b * v[j] +
            3 * b * b * t * v[j + 2] +
            3 * b * t * t * v[j + 4] +
            t * t * t * v[j + 6] +
            sin(t * PI) * (0.85 * sin(t * 18 + j * 5) + 0.35 * cos(t * 47 + j)),
        )
      }
      curve(110, xy, '#ffddacbd', 7.6)
      curve(110, xy, '#a7251b', 4.2)
      curve(
        100,
        (t) => {
          let [x, y] = xy(t)
          return [x + R(-1.4, 2), y - 2.7 + R(-0.7, 0.8)]
        },
        '#8e2319ac',
        0.96,
      )
      if (i === 0 || i === 2) {
        let [x, y] = xy(0.71),
          [u, vv] = xy(0.72)
        at(x, y, atan2(vv - y, u - x), () => pen('M-17 -10 Q-11 -4 4 0 Q-6 1 -17 9 L-9 0Z', red, red, 1.65))
      }
    }
    for (let [x, y] of marks)
      at(x, y, R(-0.4, 0.4), () => {
        let loop = (t) => [28 * cos(t) + 1.5 * sin(3 * t), 23 * sin(t) + 1.3 * cos(2 * t)]
        curve(112, (t) => loop(t * T), '#ffe2b0cb', 6.4)
        curve(118, (t) => loop(t * T), '#a42a1e', 3.9)
        curve(
          100,
          (t) => {
            let [x, y] = loop(-0.5 + 5.36 * t)
            return [x * 1.15 + 1, y * 1.18 - 1]
          },
          '#96251ad6',
          1.6,
        )
        dot(0, 0, 8, ivory)
        dot(0, 0, 5.9, red)
        dot(-1, -1, 2, '#d35536')
      })
  }
  function composeChart(base) {
    if (!base) return null
    seed = 719897
    const sc = base.width / W
    return plate(W, H, sc, () => {
      g.drawImage(base, 0, 0, W, H)
      const rect = new Path2D()
      rect.rect(54, 54, W - 108, H - 108)
      clip(rect, paintChartDynamic)
    })
  }
  // The coastline is subdivided once, then used for ink, the land mask, bathymetry and clipping.
  function makeChart() {
    seed = 189704
    return plate(W, H, D, () => {
      box(0, 0, W, H, grad(0, 0, W, H, '#dfc69c', '#f6e9ca', '#f2e3be', '#ead4a7'))
      const land = new Path2D(),
        edges = []
      function coast(v, rough = 0.122) {
        let pts = []
        function divide(a, b) {
          let dx = b[0] - a[0],
            dy = b[1] - a[1],
            l = hypot(dx, dy)
          if (l < 3.6) {
            pts.push(a)
            return
          }
          let k = R(-rough, rough),
            t = R(0.38, 0.62),
            m = [a[0] + dx * t - dy * k, a[1] + dy * t + dx * k]
          divide(a, m)
          divide(m, b)
        }
        v.forEach((a, i) => divide(a, v[(i + 1) % v.length]))
        let p = new Path2D()
        pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)))
        p.closePath()
        land.addPath(p)
        edges.push(pts)
      }
      function island(x, y, a, b, theta = 0) {
        let pts = []
        for (let j = 0; j < 22; j++) {
          let t = (T * j) / 22,
            r = R(0.76, 1.18),
            u = a * r * cos(t),
            v = b * r * sin(t)
          pts.push([x + u * cos(theta) - v * sin(theta), y + u * sin(theta) + v * cos(theta)])
        }
        coast(pts, 0.165)
      }
      coast(
        [
          [-240, -240],
          [950, -240],
          [822, 2],
          [778, 84],
          [722, 103],
          [687, 156],
          [708, 178],
          [680, 206],
          [649, 187],
          [635, 146],
          [593, 158],
          [589, 220],
          [538, 237],
          [516, 286],
          [484, 269],
          [465, 297],
          [415, 314],
          [396, 362],
          [354, 393],
          [334, 365],
          [361, 333],
          [342, 320],
          [315, 339],
          [291, 409],
          [251, 423],
          [228, 477],
          [190, 470],
          [174, 513],
          [221, 529],
          [238, 565],
          [202, 578],
          [179, 564],
          [157, 614],
          [99, 630],
          [80, 704],
          [-180, 791],
        ],
        0.106,
      )
      coast(
        [
          [1379, -170],
          [1284, 42],
          [1309, 95],
          [1262, 119],
          [1251, 152],
          [1288, 174],
          [1325, 151],
          [1356, 204],
          [1337, 236],
          [1370, 269],
          [1420, 256],
          [1452, 295],
          [1448, 346],
          [1411, 362],
          [1403, 423],
          [1418, 461],
          [1463, 482],
          [1512, 490],
          [1511, 521],
          [1455, 534],
          [1443, 562],
          [1392, 574],
          [1384, 607],
          [1411, 624],
          [1420, 668],
          [1366, 676],
          [1340, 739],
          [1285, 757],
          [1258, 813],
          [1212, 804],
          [1187, 839],
          [1240, 873],
          [1297, 857],
          [1326, 901],
          [1292, 932],
          [1325, 989],
          [1389, 997],
          [1411, 1047],
          [1381, 1110],
          [1346, 1310],
          [2010, 1310],
          [2010, -180],
        ],
        0.075,
      )
      coast(
        [
          [425, 488],
          [451, 445],
          [501, 449],
          [525, 418],
          [552, 423],
          [570, 378],
          [610, 369],
          [629, 401],
          [659, 418],
          [696, 411],
          [720, 440],
          [690, 454],
          [705, 489],
          [754, 509],
          [739, 538],
          [702, 549],
          [681, 586],
          [693, 625],
          [655, 648],
          [627, 627],
          [614, 682],
          [573, 719],
          [546, 696],
          [568, 667],
          [532, 651],
          [499, 653],
          [482, 615],
          [456, 620],
          [440, 583],
          [467, 558],
          [452, 518],
          [409, 522],
        ],
        0.155,
      )
      coast(
        [
          [971, 727],
          [984, 685],
          [1014, 674],
          [1022, 686],
          [1054, 683],
          [1071, 711],
          [1047, 722],
          [1046, 755],
          [1009, 765],
          [998, 748],
          [961, 755],
          [957, 739],
        ],
        0.16,
      )
      coast(
        [
          [504, 1260],
          [562, 1094],
          [603, 1055],
          [625, 1014],
          [682, 1007],
          [695, 972],
          [738, 961],
          [754, 926],
          [799, 939],
          [788, 978],
          [838, 1000],
          [827, 1022],
          [882, 1055],
          [904, 1102],
          [989, 1158],
          [1028, 1255],
        ],
        0.14,
      )
      ;[
        [809, 150, 26, 49, 0.45],
        [778, 203, 16, 11],
        [860, 104, 10, 16],
        [556, 289, 27, 12, -0.36],
        [361, 517, 27, 42, 0.39],
        [390, 475, 12, 19],
        [389, 584, 22, 12],
        [474, 708, 20, 34, -0.54],
        [501, 749, 11, 17],
        [655, 712, 13, 18],
        [729, 609, 9, 21],
        [1096, 752, 20, 11, -0.3],
        [940, 791, 12, 23],
        [1164, 885, 21, 13],
        [1243, 962, 14, 31, 0.7],
        [926, 1035, 22, 32, -0.43],
        [773, 883, 13, 23, 0.4],
        [1266, 222, 27, 12],
        [1205, 179, 11, 20],
        [240, 642, 18, 11],
        [110, 1080, 24, 52, 0.54],
      ].forEach((v) => island(...v))
      for (let [u, v] of [
        [795, 175],
        [334, 550],
        [501, 725],
        [920, 785],
        [1091, 759],
        [1215, 900],
        [790, 895],
        [1224, 208],
        [245, 631],
        [950, 1040],
      ])
        for (let i = 0; i < 8; i++) island(u + R(-41, 41), v + R(-32, 32), R(2, 8), R(1.5, 5), R(0, 3))
      const rect = new Path2D()
      rect.rect(54, 54, 1692, 1052)
      // Two chamfer sweeps give a common signed-distance field. Contours follow the same headlands as the wash.
      const nx = W / 2,
        ny = H / 2,
        n = nx * ny,
        mask = plate(W, H, 0.5, () => pen(land, 'black')),
        mc = mask.getContext('2d'),
        img = mc.getImageData(0, 0, nx, ny),
        px = img.data,
        inside = new Uint8Array(n),
        dist = new Float32Array(n),
        depth = new Float32Array(n)
      for (let i = 0; i < n; i++) inside[i] = +(px[4 * i + 3] > 127)
      for (let i = 0; i < n; i++)
        dist[i] = (i % nx && inside[i] !== inside[i - 1]) || (i >= nx && inside[i] !== inside[i - nx]) ? 0 : 999
      for (let dir of [1, -1])
        for (let j = 1; j < ny - 1; j++)
          for (let k = 1; k < nx - 1; k++) {
            let i = dir === 1 ? j * nx + k : n - 1 - j * nx - k
            dist[i] = min(
              dist[i],
              dist[i - dir] + 2,
              dist[i - dir * nx] + 2,
              dist[i - dir * nx - 1] + 2.83,
              dist[i - dir * nx + 1] + 2.83,
            )
          }
      const field = Float32Array.from({ length: 256 * 256 }, () => rand() - 0.5)
      function noise(x, y) {
        let i = floor(x),
          j = floor(y),
          u = ease(x - i),
          v = ease(y - j),
          a = (i & 255) + 256 * (j & 255),
          b = ((i + 1) & 255) + 256 * (j & 255)
        return lerp(lerp(field[a], field[b], u), lerp(field[(a + 256) & 65535], field[(b + 256) & 65535], u), v)
      }
      for (let y = 0, i = 0; y < ny; y++)
        for (let x = 0; x < nx; x++, i++) {
          let d = dist[i],
            f = noise(x * 0.013, y * 0.013),
            m = noise(x * 0.037, y * 0.037),
            l = noise(x * 0.096, y * 0.096),
            w = 16 * f + 11 * m + 7 * l + rand() * 6 - 3
          let z = d * (1 + min(1, d / 95) * (0.57 * f + 0.26 * m + 0.07 * l))
          depth[i] = inside[i] ? -d : z
          let a, b, c
          if (inside[i]) {
            let t = exp(-d / 18)
            a = 242 - 47 * t
            b = 228 - 56 * t
            c = 192 - 79 * t
          } else {
            let t = 1 - exp(-z / 84),
              e = 1 - exp(-z / 18)
            a = 232 - 118 * t - 28 * e
            b = 226 - 68 * t - 23 * e
            c = 194 - 24 * t - 28 * e
          }
          px[4 * i] = a + w
          px[4 * i + 1] = b + w
          px[4 * i + 2] = c + w * 0.92
          px[4 * i + 3] = 255
        }
      mc.putImageData(img, 0, 0)
      const index = (x, y) => clamp(round(x * 0.5), 0, nx - 1) + nx * clamp(round(y * 0.5), 0, ny - 1),
        water = (x, y) => depth[index(x, y)]
      function contours(level, color, width, dash) {
        let p = new Path2D()
        for (let j = 26; j < ny - 25; j++)
          for (let k = 26; k < nx - 25; k++) {
            let i = j * nx + k,
              a = depth[i],
              b = depth[i + 1],
              c = depth[i + nx + 1],
              d = depth[i + nx]
            if (level < min(a, b, c, d) || level >= max(a, b, c, d)) continue
            let x = k * 2 + 1,
              y = j * 2 + 1,
              count = 0
            function pt(u, v) {
              if (count++ % 2) p.lineTo(u, v)
              else p.moveTo(u, v)
            }
            if (a > level !== b > level) pt(x + (2 * (level - a)) / (b - a), y)
            if (b > level !== c > level) pt(x + 2, y + (2 * (level - b)) / (c - b))
            if (c > level !== d > level) pt(x + (2 * (level - d)) / (c - d), y + 2)
            if (d > level !== a > level) pt(x, y + (2 * (level - a)) / (d - a))
          }
        if (dash) fade(0.55, () => pen(p, null, color, width))
        else pen(p, null, color, width)
      }
      function hill(x, y, len, h, a) {
        at(
          x,
          y,
          a,
          () => {
            let k = R(0, 6),
              ridge = (t) => h * (sin(t * 9 + k) * 0.16 + cos(t * 21) * 0.07 + sin(t * 35 + k) * 0.03)
            for (let j = 0; j < len / 1.65; j++) {
              let t = (j * 1.65) / len,
                u = (t - 0.5) * len,
                v = ridge(t),
                r = h * sin(PI * t) ** 0.72 * (0.87 + 0.12 * cos(t * 26)) * R(0.72, 1.24)
              for (let side of [-1, 1]) {
                let z = side * r * (side < 0 ? 0.78 : 1),
                  dx = (t - 0.5) * r * 0.94 + z * 0.26
                let p = new Path2D()
                p.moveTo(u, v + side * R(0.2, 2.7))
                p.quadraticCurveTo(u + 0.3 * dx + 2.6 * sin(14 * t), v + z * 0.54, u + dx, v + z)
                pen(p, null, side < 0 ? '#876534ad' : '#294d43d9', side < 0 ? R(0.3, 0.8) : R(0.48, 1.26))
                if (j % 2 === 0) line(u + dx, v + z, u + dx * 1.14, v + 1.16 * z, gold, 0.52)
              }
            }
          },
          1,
        )
      }
      function village(x, y, s) {
        at(
          x,
          y,
          0,
          () => {
            for (let j = 0; j < 34; j++) {
              let u = R(-36, 36),
                v = R(-24, 22)
              if (abs(u) < 9) continue
              at(u, v, R(-0.4, 0.3), () => {
                box(-4, -2, 9, 6, ink)
                box(-3, -1, 7, 3, ochre)
                line(-4, -2, 3, -2, ivory, 0.8)
              })
            }
            pen('M-7 7 L-7 -12 L-3 -12 L0 -27 L4 -12 L7 -11 L7 8Z', ink, ivory, 1)
            box(-4, -10, 4, 14, ivory)
            line(0, -32, 0, -23)
            line(-3, -29, 3, -29)
          },
          s,
        )
      }
      function trees(x, y, a, b, num) {
        for (let i = 0; i < num; i++) {
          let t = R(0, T),
            r = sqrt(rand()),
            u = x + a * cos(t) * r,
            v = y + b * sin(t) * r
          if (water(u, v) > -6) continue
          let z = R(0.38, 1.03)
          at(
            u,
            v,
            0,
            () => {
              line(0, 0, 0, -8, blue, 1)
              pen('M-4 -2 L-2 -5 L-3 -5 L0 -11 L3 -5 L2 -5 L4 -2Z', i % 3 ? sea : ochre, ink, 0.65)
              line(-1, -7, -2, -4, ivory, 0.72)
            },
            z,
          )
        }
      }
      function road(p, w = 4) {
        pen(p, null, '#865f35', w + 1.5)
        pen(p, null, ivory, w)
        g.setLineDash([3, 4])
        pen(p, null, '#b69562', 0.66)
        g.setLineDash([])
      }
      function town() {
        at(1575, 418, -0.21, () => {
          for (let j = -8; j <= 9; j++)
            for (let i = -5; i <= 6; i++) {
              let x = i * 43 + sin(j * 0.49) * 11,
                y = j * 28 + cos(i * 0.85) * 5
              if ((x / 238) ** 2 + (y / 231) ** 2 > 1 || rand() < 0.045) continue
              let w = i % 3 === 0 ? 34 : 39,
                h = j % 4 === 0 ? 19 : 23
              box(x, y, w, h, '#c8ad79')
              frame(x, y, w, h, ink, 0.78)
              box(x + 4, y + 4, w - 8, h - 8, paper)
              for (let z of [0, h - 7])
                for (let a = 0; a < w - 3;) {
                  let b = min(w - a, R(5, 13))
                  box(x + a, y + z, b, 7, ink)
                  box(x + a + 0.7, y + z + 0.7, b - 1.8, 4.4, rand() < 0.36 ? blue : '#b0794c')
                  line(x + a + 0.8, y + z + 1, x + a + b - 1, y + z + 1, ivory, 0.57)
                  a += b + R(0.5, 1.8)
                }
              if (rand() < 0.62) box(x + w - 6, y + 6, 6, h - 12, ink)
              if (rand() < 0.52) box(x + 1, y + 7, 6, h - 14, blue)
            }
        })
        road(
          'M1350 359 Q1510 436 1578 394 T1805 271 M1474 203 Q1495 331 1581 396 Q1648 449 1630 640 M1384 557 Q1521 543 1578 394 L1746 474',
          7,
        )
        let river = 'M1770 549 C1717 572 1688 513 1630 521 S1554 498 1490 508'
        pen(river, null, ink, 19)
        pen(river, null, '#97b5a7', 16)
        pen(river, null, sea, 9)
        for (let [x, y] of [
          [1544, 506],
          [1624, 522],
          [1697, 536],
        ])
          at(x, y, 0.15, () => {
            box(-6, -16, 12, 32, paper)
            frame(-6, -16, 12, 32, ink, 1.3)
            line(-3, -15, -3, 15, gold)
            line(3, -15, 3, 15, gold)
          })
        for (let r of [21, 16, 12]) oval(1578, 394, r, r, r === 12 ? blue : paper, ink, 1)
        anchor(1578, 394, 0.55, ivory)
        for (let [x, y] of [
          [1458, 410],
          [1645, 302],
          [1638, 456],
          [1552, 556],
          [1696, 388],
        ]) {
          at(x, y, -0.2, () => {
            box(-7, -14, 14, 28, paper)
            frame(-7, -14, 14, 28)
            box(-3, -10, 6, 21, deep)
            box(-10, -5, 20, 6, deep)
          })
        }
      }
      function jetty(x, y, w, a, wide = 9) {
        at(x, y, a, () => {
          box(-w, -wide / 2, w, wide, ochre)
          frame(-w, -wide / 2, w, wide, deep, 1.5)
          for (let i = 0; i < w; i += 3.7) line(-i, -wide / 2, -i, wide / 2, deep, 0.65)
          for (let i = 0; i < w; i += 12) for (let j of [-1, 1]) dot(-i, (j * wide) / 2, 1.42, deep)
          line(-w, -wide * 0.25, 0, -wide * 0.25, ivory, 1.1)
          box(-w - 4, -wide, 8, wide * 2, ink)
          box(-w - 3, -wide + 1, 4, wide * 2 - 2, ochre)
        })
      }
      clip(rect, () => {
        g.drawImage(mask, 0, 0, W, H)
        for (let y = 60; y < 1112; y += 3.35) {
          for (let x = 41; x < 1748;) {
            let u = x + R(0, 12),
              v = y + R(-0.9, 0.9),
              l = R(6, 47)
            x += l + R(4, 35)
            if (water(u, v) < 8 || water(u + l, v) < 8) continue
            ripple(u, v, l, rand() < 0.46 ? '#fff1bd78' : '#0b3b4269', R(0.4, 0.94), R(0.26, 1.02))
          }
        }
        for (let i = 0; i < 760; i++) {
          let x = R(54, 1745),
            y = R(54, 1106)
          if (water(x, y) < 23) continue
          for (let j = 0; j < 4; j++)
            ripple(x + R(-9, 9), y + j * 2.15, R(6, 24), j === 0 ? '#fff5cfbd' : '#173f467d', 0.72, 1.12)
        }
        for (let z of [4, 8, 13, 20, 30, 45, 68, 100, 145, 195, 252])
          contours(
            z,
            z === 8 || z === 20 || z === 45 || z === 100 || z === 195 ? '#fff3ceba' : '#174d50a6',
            z < 18 ? 0.85 : 1.14,
            z === 30 || z === 68,
          )
        for (let i = 0; i < 25000; i++) {
          let x = R(55, 1745),
            y = R(55, 1105),
            d = water(x, y)
          if (d > 1 && d < 29 && rand() > d / 38) dot(x, y, R(0.29, 0.87), blue)
        }
        for (let [x, y] of [
          [289, 863],
          [1180, 277],
          [783, 992],
        ])
          for (let k = 0; k < 32; k++) {
            let a = (k * PI) / 16
            line(
              x,
              y,
              x + cos(a) * 2100,
              y + sin(a) * 2100,
              k % 4 ? '#244a4961' : '#793d2966',
              k % 4 ? 0.56 : 0.85,
            )
          }
        clip(land, () => {
          for (let [x, y, l, h, a] of [
            [110, 430, 365, 70, -0.43],
            [210, 337, 283, 36, -0.24],
            [89, 583, 159, 40, -1],
            [539, 133, 235, 52, 1.13],
            [683, 69, 191, 40, -0.61],
            [586, 467, 194, 40, -0.23],
            [567, 601, 170, 32, 0.62],
            [512, 563, 91, 24, -0.65],
            [582, 665, 86, 20, -1.03],
            [1473, 145, 355, 48, 0.33],
            [1606, 116, 283, 41, -0.39],
            [1690, 195, 172, 47, 0.59],
            [1438, 718, 270, 55, -0.36],
            [1358, 805, 281, 45, -0.31],
            [1576, 800, 340, 65, 0.28],
            [1637, 711, 255, 41, -0.72],
            [720, 1070, 249, 39, 0.1],
            [786, 1010, 108, 22, 0.61],
            [1008, 736, 74, 13, -0.3],
          ])
            hill(x, y, l, h, a)
          for (let p of [
            [201, 434, 103, 60, 145],
            [121, 569, 55, 54, 58],
            [435, 302, 69, 26, 48],
            [615, 200, 56, 58, 68],
            [595, 426, 67, 33, 65],
            [487, 570, 42, 56, 43],
            [603, 628, 45, 37, 49],
            [1550, 199, 154, 49, 143],
            [1662, 636, 80, 38, 63],
            [1529, 719, 81, 53, 65],
            [1289, 830, 45, 26, 46],
            [710, 1010, 60, 47, 52],
          ])
            trees(...p)
          road('M54 545 Q150 509 212 443 T367 311 T548 193 L686 101 M78 388 Q135 381 212 443 L279 508')
          road('M609 380 Q549 432 602 511 T579 672 M450 490 Q532 537 602 511 Q642 476 739 525')
          road(
            'M1264 149 Q1390 107 1510 223 T1560 523 Q1500 720 1382 747 T1238 849 M1390 747 Q1592 833 1759 702 M1610 279 Q1592 184 1708 52',
          )
          for (let p of [
            [215, 435, 0.82],
            [385, 317, 0.69],
            [647, 127, 0.74],
            [662, 489, 0.59],
            [540, 598, 0.44],
            [1378, 180, 0.86],
            [1434, 741, 0.76],
            [1645, 760, 0.88],
            [751, 992, 0.62],
          ])
            village(...p)
          town()
        })
        for (let pts of edges) {
          for (let j = 0; j < pts.length; j++) {
            let [x, y] = pts[j],
              [u, v] = pts[(j + 1) % pts.length],
              a = atan2(v - y, u - x) + PI / 2,
              l = R(2.2, 9.3)
            if (water(x + cos(a) * 4, y + sin(a) * 4) > 0) a += PI
            line(x, y, x + l * cos(a), y + l * sin(a), j % 4 ? '#674922af' : '#fbf1c7ba', R(0.45, 1.25))
          }
        }
        pen(land, null, '#fff3cfb0', 3)
        pen(land, null, deep, 1.42)
        for (let j of [
          [1464, 309, 54, -0.19],
          [1460, 338, 77, -0.15],
          [1424, 380, 32, 0.05],
          [1420, 399, 49, 0.03],
          [1420, 438, 112, 0, 16],
          [1445, 467, 57, 0.03],
          [1496, 486, 78, -0.19],
          [1475, 538, 59, 0.25],
          [1422, 582, 57, 0.34],
          [1410, 611, 77, 0.33],
          [1371, 254, 62, -0.5],
          [732, 526, 32, PI, 6],
        ])
          jetty(...j)
        pen('M1390 593 L1344 623 L1254 582 M1379 256 L1327 281 L1318 333', null, deep, 8)
        pen('M1390 593 L1344 623 L1254 582 M1379 256 L1327 281 L1318 333', null, ochre, 4)
        for (let i = 0; i < 2; i++) {
          let n = i ? 1692 : 1052
          for (let j = 1; j < 10; j++) {
            let u = 54 + (n * j) / 10
            if (i) line(u, 54, u, 1106, '#173d3d45', 0.78)
            else line(54, u, 1746, u, '#173d3d45', 0.78)
          }
        }
        // Soundings in fathoms, occasional small raised fractions, anchorages and shoal crosses.
        for (let j = 0; j < 25; j++)
          for (let k = 0; k < 32; k++) {
            let x = 81 + k * 53 + R(-12, 12) + (j % 2) * 19,
              y = 80 + j * 42 + R(-9, 9),
              d = water(x, y)
            if (
              x > 1730 ||
              y > 1091 ||
              d < 19 ||
              rand() < 0.22 ||
              hypot(x - 289, y - 863) < 182 ||
              hypot(x - 1018, y - 210) < 120 ||
              (abs(x - 1000) < 224 && abs(y - 361) < 29) ||
              (abs(x - 1017) < 75 && abs(y - 652) < 67)
            )
              continue
            let z = round(1 + d / 10 + R(-1, 1))
            type(String(z), x, y, 13, deep, 0.65, 'italic')
            if (z < 9 && rand() < 0.33) type('½', x + 7, y - 4, 8, ink)
          }
        for (let [x, y] of [
          [394, 657],
          [1144, 440],
          [1270, 514],
          [809, 449],
          [913, 932],
          [306, 477],
        ])
          anchor(x, y, 0.72, deep, 0.22)
        for (let [x, y] of [
          [861, 793],
          [765, 275],
          [1131, 680],
          [351, 615],
          [991, 948],
          [1197, 265],
        ]) {
          line(x - 5, y, x + 5, y, deep, 1.5)
          line(x, y - 5, x, y + 5, deep, 1.5)
          for (let a of [-4, 4]) for (let b of [-4, 4]) dot(x + a, y + b, 1.17)
        }
        for (let [x, y, a] of [
          [899, 415, -0.22],
          [430, 794, -0.58],
          [1131, 937, 0.27],
          [828, 586, 1.24],
          [1161, 554, -0.76],
        ])
          at(x, y, a, () => {
            pen('M-37 0 Q0 -8 32 0 L19 -6 L24 -1 L17 3 L32 0', null, deep, 1.05)
            type('1½ kn.', 0, 7, 11, deep, 0.4, 'italic')
          })
        barque(1019, 278, 1.01)
        for (let j = 0; j < 6; j++) gull(R(1098, 1180), R(117, 195), R(0.46, 0.84))
        rose(289, 863, 1)
        type('Variation  8° 17′ W.   ·   1897', 289, 1049, 15, ink, 0.5, 'italic', 250, paper)
        for (let i of [-1, 1])
          at(
            1016,
            641,
            0,
            () => {
              pen('M4 0 L138 -32 Q147 -10 143 6Z', grad(0, 0, 144, 0, '#ffe399da', '#f8e0a757', '#ffe7970c'))
              for (let j = -3; j <= 3; j++) line(5, 0, 127, -11 + j * 5, '#ffedb491', 0.69)
            },
            i,
            1,
          )
        beacon(1016, 706, 1.04)
        beacon(1262, 145, 0.56)
        beacon(1234, 843, 0.61)
        function label(s, x, y, z, a = 0, wet = false, gap = 1.2) {
          at(x, y, a, () => type(s, 0, 0, z, deep, gap, 'italic', 450, wet ? '#c5cdb2' : paper))
        }
        label('C.  Cormorant', 148, 488, -0 + 16, -0.42)
        label('松 鸦 岭', 225, 361, 19, -0.24)
        label('Pine Reach', 341, 452, 17, -0.63, true)
        label('北 门 礁', 793, 259, 17, -0.27, true)
        label('North Head', 1410, 105, 18, 0.13)
        label('The Narrows', 341, 577, 15, 1.19, true)
        label('East Downs', 1595, 751, 19, -0.12)
        label('旧 炮 台', 1447, 787, 17, -0.3)
        label('Wreck  Pt.', 1310, 863, 15, -0.15)
        label('S.  BANK', 747, 1050, 23, 0.12)
        label('燕 尾 沙', 638, 933, 18, -0.36, true)
        label('Gull Rocks', 467, 786, 14, 0.38, true)
        label('Dry at L.W.', 1121, 794, 12, -0.22, true)
        label('Foul  Ground', 907, 851, 15, 0.21, true)
        label('Ship Yard', 1537, 610, 16, 0.21)
        label('Canal', 1677, 512, 12, 0.25)
        label('Salt  Pans', 1615, 222, 16, -0.11)
        type('MIST  SOUND', 1008, 361, 33, '#10383c', 10, 'italic', 421, '#b9c5a9')
        type('Outer  Roadstead', 1130, 484, 16, deep, 1.5, 'italic', 190, '#bad0bc')
        // Engraved title tablet, rolled ends, alternating leaves and shell finial.
        at(305, 199, 0, () => {
          let p =
            'M-209 -103 Q-167 -87 -145 -111 L-64 -111 Q0 -144 64 -111 L145 -111 Q167 -87 209 -103 Q181 -68 201 -43 L201 52 Q181 72 207 103 Q169 91 145 111 L48 111 Q0 139 -48 111 L-145 111 Q-169 91 -207 103 Q-181 72 -201 52 L-201 -43 Q-181 -68 -209 -103Z'
          at(3, 5, 0, () => pen(p, '#4e492c88'))
          pen(p, ink, deep, 2)
          at(0, 0, 0, () => pen(p, paper, ochre, 2), 0.98, 0.966)
          at(0, 0, 0, () => pen(p, null, ink, 1), 0.96, 0.932)
          pair(() => {
            sprig(97, -79, 0.04, 1.18)
            at(99, 78, 0, () => sprig(0, 0, 0, 1.14), 1, -1)
            sprig(174, -58, 1.52, 0.86, gold)
            spark(182, 24, 9, ink)
            line(39, -81, 107, -81, gold)
            line(38, 80, 106, 80, gold)
          })
          anchor(0, -90, 1.18)
          type('MIST HARBOR', 1, 0, 41, ochre, 1.6, 'bold', 335)
          type('MIST HARBOR', 0, -2, 41, deep, 1.6, 'bold', 335)
          type('AND   ITS   APPROACHES', 0, 33, 14, blue, 2.6, 'bold')
          type('From the Soundings of the Arctic Tern', 0, 60, 14, ink, 0.34, 'italic')
          type('1897', 0, 85, 16, ink, 1.8, 'bold')
          rule(0, 103, 38)
        })
        // Coastal elevation inset and segmented nautical scale.
        at(1539, 988, 0, () => {
          box(-190, -99, 380, 198, paper)
          frame(-190, -99, 380, 198, deep, 2.5)
          frame(-185, -94, 370, 188, gold, 1.3)
          frame(-181, -90, 362, 180, ink, 0.8)
          type('THE   EASTERN   HEADS', 0, -72, 13, ink, 2, 'bold')
          for (let k = 0; k < 2; k++) {
            let y = -14 + k * 7
            curve(
              100,
              (t) => [
                (t - 0.5) * 330,
                y - sin(PI * t) ** 0.8 * (13 + 8 * sin(11 * t + k) + 5 * cos(25 * t + k) + R(0, 6)),
              ],
              ink,
              0.8,
              k ? blue : '#a9b498',
              true,
            )
          }
          for (let j = 0; j < 80; j++) {
            let x = R(-153, 145)
            line(x, -9, x + 3, -9 - R(1, 9), paper, 0.52)
          }
          beacon(-67, -23, 0.45)
          for (let j = 0; j < 44; j++) ripple(R(-167, 139), R(-8, 1), R(3, 26), blue, 0.64, 0.52)
          type('Bearing  N.W. by W.   ·   Soundings in Fathoms', 0, 15, 12, ink, 0.36, 'italic')
          for (let i = 0; i < 8; i++) {
            box(-144 + i * 36, 46, 36, 8, i % 2 ? paper : deep)
            frame(-144 + i * 36, 46, 36, 8, deep, 0.85)
            if (i % 2 === 0) type(String(i / 2), -144 + i * 36, 36, 11, ink)
          }
          type('4', 144, 36, 11)
          type('NAUTICAL   MILES', 0, 71, 12, ink, 2, 'bold')
          for (let x of [-163, 163]) spark(x, 49, 8, gold)
        })
        // 原航线使用手绘曲线。用户调整地点或坐标后，线段与标签跟随图钉。

        if (host) paintChartDynamic()
      })
      // Neatline and minute divisions.
      for (let i = 0; i < 6; i++) {
        let a = [21, 25, 32, 43, 50, 54][i]
        frame(a, a, W - 2 * a, H - 2 * a, i === 1 ? gold : ink, [1.4, 0.95, 2.1, 1, 0.85, 2][i])
      }
      for (let j = 0; j < 4; j++)
        at([54, W - 54, W - 54, 54][j], [54, 54, H - 54, H - 54][j], (j * PI) / 2, () => {
          let l = j % 2 ? 1052 : 1692,
            d = l / 100
          for (let i = 0; i < 100; i++) {
            let x = i * d
            if (i % 2 === 0) box(x, -21, d, 9.5, ink)
            line(x, -21, x, -4, ink, 0.72)
            for (let k = 1; k < 5; k++) line(x + (k * d) / 5, -11, x + (k * d) / 5, -7, ink, 0.54)
            if (i && i % 10 === 0) {
              let val = j % 2 ? 32 + (j === 1 ? 100 - i : i) / 10 : 12 + (j === 0 ? i : 100 - i) / 10
              at(x, -16, j >= 2 ? PI : 0, () => {
                box(-24, -6, 48, 12, paper)
                type((j % 2 ? '41° ' : '122° ') + val + '′', 0, 0, 11, deep, 0.5, 'bold')
              })
            }
          }
        })
      for (let x of [41, W - 41])
        for (let y of [41, H - 41]) {
          oval(x, y, 16, 16, paper, ink, 1.4)
          oval(x, y, 12, 12, ink, gold, 1.4)
          spark(x, y, 11, ivory)
          at(x, y, PI / 4, () => spark(0, 0, 8, ochre))
        }
      type('D.S.H.    ·    HYDROGRAPHIC   OFFICE     —     MIST   HARBOR', 900, 12, 10, ink, 2, 'bold')
      type(
        'Engraved for the use of the Night Ferry     ·     1897     ·     Plate IV',
        900,
        H - 11,
        11,
        ink,
        1,
        'italic',
      )
      // Fibres break along scores. The oblique lighting changes sign on alternating folds.
      stock(W, H, D)
      function score(n, sgn) {
        let c = ['#4c341600', '#5f401916', '#3c281746', '#fffadc58', '#fff4ca17', '#fff7de00']
        if (sgn < 0) c.reverse()
        let m = g.createLinearGradient(-33, 0, 33, 0)
        ;[0, 0.31, 0.486, 0.52, 0.67, 1].forEach((p, i) => m.addColorStop(p, c[i]))
        box(-33, 0, 66, n, m)
        line(-0.6 * sgn, 0, -0.6 * sgn, n, '#3928185c', 1.1)
        line(0.8 * sgn, 0, 0.8 * sgn, n, '#fff6d897', 1.35)
        for (let i = 0; i < n * 1.2; i++) {
          let x = R(-2, 2) * rand(),
            y = R(0, n)
          line(x, y, x + R(-0.54, 0.54), y + R(1, 6), i % 4 ? '#fff3d570' : '#573b273a', R(0.3, 1.26))
        }
      }
      for (let i = 1; i < 4; i++) at(A * i, 0, 0, () => score(H, i === 2 ? 1 : -1))
      at(W, B, PI / 2, () => score(W, 1))
      for (let i = 1; i < 4; i++)
        for (let j = 0; j < 60; j++) {
          let x = A * i + R(-5, 5),
            y = B + R(-3, 3)
          line(x, y, x + R(-3, 4), y + R(-2, 3), '#fff4d48a', 0.9)
        }
    })
  }
  let localChart = false
  function prepare() {
    if (chart) return
    chart = makeChart()
    small = chart
    localChart = true
  }
  function dropChart() {
    if (localChart && chart) {
      chart.width = chart.height = 1
    }
    localChart = false
    chart = small = null
    if (section === 'cover') releasePart?.('chart')
  }
  // Fold order (face up): tuck the two outside leaves underneath, turn the right stack to the left,
  // then bring the southern half over the north. The cover is printed on the verso of leaf SW.
  // Midpoint integration of a strip tangent: arc length is fixed, a short hinge takes the main
  // bend and the free sheet bows. q is displacement along the desk, z is height above it.
  function bend(L, t, under) {
    let a = PI * (1 - t),
      bow = sin(PI * t),
      q = 0,
      z = 0,
      out = [[0, 0, 0]]
    let sections = 56
    for (let i = 1; i <= sections; i++) {
      let u = (i - 0.5) / sections,
        theta = a + bow * (0.24 * cos(PI * u) - 0.49 * exp(-u * 35)),
        ds = L / sections
      q += ds * cos(theta)
      z += ds * sin(theta)
      out.push([i * ds, q, under ? -z : z])
    }
    return out
  }
  function shadow(x, y, w, h, blur, alpha, dy = 4) {
    g.save()
    let m = g.getTransform(),
      k = hypot(m.a, m.b)
    g.shadowColor = `rgba(48,27,10,${alpha})`
    g.shadowBlur = clamp(blur * k, 1, 96)
    g.shadowOffsetX = blur * 0.22 * k
    g.shadowOffsetY = dy * k
    box(x, y, w, h, '#ad9468')
    g.restore()
  }
  function stack(x, y, w, h, n) {
    for (let j = n; j > 0; j--) {
      let u = x + j * 0.95,
        v = y + j * 1.34
      box(u, v, w, h, j % 2 ? '#d6bd90' : '#f0dfb8')
      frame(u, v, w, h, '#70502ebd', 1)
      line(u + 1, v + h - 1.6, u + w - 1, v + h - 1.6, '#fff2cc', 0.85)
    }
  }
  function part(im, x, y, w, h, u, v, b = w, d = h) {
    let k = im === cover ? im.width / A : im === chart ? im.width / W : 1
    if (im === cover && artwork) {
      const sx = artwork.width / A, sy = artwork.height / B
      g.drawImage(artwork, x * sx, y * sy, w * sx, h * sy, u, v, b, d)
    } else g.drawImage(im, x * k, y * k, w * k, h * k, u, v, b, d)
  }
  // One affine projection per ribbon. Adjacent ribbons share their endpoints; the small
  // overprint is solely to close antialiased sub-pixel seams, never a panel crossfade.
  function ribbons(nodes, vertical, side, frontX, backX, under) {
    let transverse = vertical ? A : H
    for (let j = 1; j < nodes.length; j++) {
      let [d, q, z] = nodes[j - 1],
        [e, r, h] = nodes[j],
        l = e - d
      let a = q + (vertical ? -0.145 : 0.055 * side) * z,
        b = r + (vertical ? -0.145 : 0.055 * side) * h,
        shift = vertical ? 0.094 : -0.145
      let f = b >= a
      if ((under && !f) || abs(b - a) < 0.018) continue
      let start = f ? a : b,
        end = f ? b : a,
        uz = (f ? z : h) * shift,
        vz = (f ? h : z) * shift,
        dl = end - start
      let src = f ? frontX + (side < 0 ? -e : d) : backX - e
      g.save()
      if (vertical) g.transform(1, 0, (vz - uz) / dl, 1, uz, start)
      else g.transform(side, (vz - uz) / dl, 0, 1, side * start, uz)
      if (side < 0) {
        g.translate(dl, 0)
        g.scale(-1, 1)
      }
      let m = g.getTransform(),
        pad = min(0.78, 0.62 / max(0.25, hypot(m.a, m.b))),
        len = dl + pad
      if (vertical) {
        if (f) part(small, 3 * A, B + d, A, l, 0, 0, A, len)
        else part(cover, 0, B - e, A, l, 0, 0, A, len)
      } else part(small, src, 0, l, H, 0, 0, len, H)
      let slope = (h - z) / l,
        shade = abs(slope) * (0.19 + (f ? 0.1 : 0)) + (1 - abs((r - q) / l)) * 0.145
      if (shade > 0.0001) {
        let c = grad(
          0,
          0,
          vertical ? transverse : 0,
          vertical ? 0 : transverse,
          `rgba(64,39,16,${shade * 0.68})`,
          `rgba(68,46,26,${shade})`,
        )
        box(0, 0, vertical ? transverse : len, vertical ? len : transverse, c)
        if (!f || under)
          box(
            0,
            0,
            vertical ? transverse : len,
            vertical ? len : transverse,
            `rgba(255,241,202,${abs(slope) * 0.17})`,
          )
      }
      g.restore()
    }
  }
  function crease(x, y, l, t, vertical) {
    let w = 4 + 42 * sin(PI * t)
    at(x, y, vertical ? -PI / 2 : 0, () => {
      fade((1 - t) * 0.76, () => {
        box(-w, 0, w, l, grad(-w, 0, 0, 0, '#391b0800', '#4a2e111e', '#412518a0'))
        box(0, 0, 3, l, grad(0, 0, 3, 0, '#fff5ce90', '#fff2d300'))
      })
    })
  }
  const css = `
:host{display:block;max-width:1080px;margin-inline:auto;color:var(--mist-chart-ink,#193f43);font:400 16px/1.6 'Songti SC',STSong,SimSun,serif;overflow-anchor:none;-webkit-text-size-adjust:100%}
*{box-sizing:border-box} [hidden]{display:none!important}figure{position:relative;container-type:inline-size;margin:0;padding:0;text-align:center} .stage{position:relative;width:100%;height:clamp(305px,calc(58cqw + 115px),750px);overflow:hidden;overflow:clip;isolation:isolate;line-height:1.4} canvas{display:block;width:100%;height:100%;pointer-events:none}
button{appearance:none;-webkit-appearance:none;background:transparent;border:0;border-radius:0;box-shadow:none;padding:0 7px;cursor:pointer;color:inherit;font:inherit;touch-action:manipulation;min-height:44px;min-width:44px;-webkit-tap-highlight-color:transparent}button:focus-visible,.touch:focus-visible{outline:2px solid #973b2c;outline-offset:2px}
.touch{position:absolute;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;cursor:grab;outline:none}.touch:active{cursor:grabbing}.touch.zoom,.corner{touch-action:none}.corner{position:absolute;right:0;bottom:0;width:49px;height:49px;cursor:grab}.spot{position:absolute;width:46px;height:46px;transform:translate(-50%,-50%);border-radius:50%;padding:0;cursor:pointer;touch-action:inherit}.spot:focus-visible{outline:2px dashed #8e291f;outline-offset:-3px;background:#ffeeae24}.spot:hover:before{content:'';display:block;width:24px;height:24px;border:1px solid #952819aa;border-radius:50%;margin:auto;box-shadow:0 0 0 4px #ffefc54d}
.controls{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;min-height:48px;color:var(--mist-chart-red,#8c3727);gap:3px}.more,.fold{letter-spacing:.13em}.more{display:flex;align-items:center;justify-content:center;gap:14px;font-size:clamp(15px,4cqw,17px)}.more:before,.more:after{content:'✧';font:16px/1 Georgia,serif;display:inline-block;width:48px;text-align:left;background:linear-gradient(currentColor,currentColor) right center/31px 1px no-repeat;opacity:.77}.more:after{transform:scaleX(-1)}.fold{margin-inline-start:9px}.zoomers{display:flex;align-items:center;gap:2px}.zoomers:after{content:'';width:1px;height:16px;background:#986a4866;margin-inline:10px 0}.num{font:italic 15px Georgia,serif;min-width:60px}.sign{font:24px/1 Georgia,serif}button:disabled{opacity:.38;cursor:default}.hint{font-size:13px;letter-spacing:.09em;color:var(--mist-chart-muted,#546c65);margin:0 8px;padding:0 0 13px;min-height:34px}.hint,.note{user-select:text;-webkit-user-select:text}
.note{position:absolute;text-align:left;width:min(224px,82%);margin:0;transform:rotate(-1.3deg);filter:drop-shadow(1px 3px 3px #47301d4d);color:#493326;padding:14px 18px 15px;isolation:isolate;font:17px/1.66 'Kaiti SC',STKaiti,KaiTi,'BiauKai','Songti SC',STSong,serif}.note:before{position:absolute;content:'';inset:0;z-index:-1;background:repeating-linear-gradient(0deg,#bd8a3e09 0 1px,transparent 1px 3px),linear-gradient(115deg,#e4c692,#fff1cc 22%,#f5e3ba 89%,#debf85);clip-path:polygon(0 2%,13% 0,35% 1%,57% 0,84% 1%,100% 0,99% 30%,100% 60%,99% 98%,74% 100%,47% 99%,23% 100%,0 98%,1% 56%)}.note strong{display:block;font-weight:500;color:#97392c;letter-spacing:.12em;font-size:18px;margin-bottom:4px}.note p{margin:0;letter-spacing:.05em}.note button{position:absolute;right:0;top:0;font:22px Georgia;color:#874531}.sr{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}
@media(hover:hover){.controls button:enabled:hover{text-decoration:underline;text-underline-offset:5px}}@container(max-width:355px){.hint{font-size:12px;letter-spacing:.025em}.controls{gap:0}.more{gap:5px}.more:before,.more:after{width:31px;background-size:14px 1px}.fold{margin-inline-start:3px}}
@media print{.stage{height:auto;overflow:visible}.stage canvas{height:auto;width:100%}.touch,.note,figcaption{display:none!important}figure{break-inside:avoid}:host{max-width:none}}
`
  class AntiqueChart {
    constructor() {
      let root = host.attachShadow({ mode: 'open' })
      root.innerHTML = `<style>${css}</style><figure aria-label="雾港古董航海图，纸上剧场第四件"><div class="stage"><canvas aria-hidden="true"></canvas><div class="touch" role="button" tabindex="0" aria-describedby="guide"><span class="corner" aria-hidden="true"></span>${marks.map(([, , name], i) => `<button type="button" class="spot" data-id="${i}" aria-label="查看手记" aria-expanded="false" aria-controls="note" hidden></button>`).join('')}</div><aside class="note" id="note" hidden aria-live="polite"><strong></strong><p></p><button type="button" aria-label="合上手记">×</button></aside></div><figcaption><div class="controls"><button class="more" type="button">展开航图</button><div class="zoomers" hidden><button type="button" class="sign less" aria-label="缩小航图">−</button><button type="button" class="num" aria-label="恢复全图">100%</button><button type="button" class="sign plus" aria-label="放大航图">+</button></div><button class="fold" type="button" hidden>收起</button></div><p class="hint" id="guide"></p><span class="sr" aria-live="polite"></span></figcaption></figure>`
      let $ = (s) => root.querySelector(s)
      this.root = root
      this.stage = $('.stage')
      this.cv = $('canvas')
      this.el = $('.touch')
      this.note = $('.note')
      this.spots = Array.from(root.querySelectorAll('.spot'))
      this.more = $('.more')
      this.fold = $('.fold')
      this.zoomers = $('.zoomers')
      this.minus = $('.less')
      this.plus = $('.plus')
      this.num = $('.num')
      this.hint = $('.hint')
      this.live = $('.sr')
      this.corner = $('.corner')
      this.motion = motionPreference()
      this.spots.forEach((spot, i) => spot.setAttribute('aria-label', marks[i][2] + '，查看手记'))
      this.p = progress.get() === 'open' ? 3 : clamp(parseInt(progress.get()) || 0, 0, 3)
      this.zoom = 1
      this.x = 0
      this.y = 0
      this.active = -1
      this.points = new Map()
      this.raf = 0
      this.anim = 0
      this.goal = this.p
      this.printing = false
      this.more.onclick = () => this.next(true)
      this.fold.onclick = () => this.go(0, true)
      this.minus.onclick = () => this.magnify(this.zoom / 1.55)
      this.plus.onclick = () => this.magnify(this.zoom * 1.55)
      this.num.onclick = () => this.fit()
      $('.note button').onclick = () => this.dismiss(true)
      this.el.addEventListener('pointerdown', (e) => this.down(e))
      this.el.addEventListener('pointermove', (e) => this.move(e))
      for (let name of ['pointerup', 'pointercancel', 'lostpointercapture'])
        this.el.addEventListener(name, (e) => this.up(e, name !== 'pointerup'))
      this.el.addEventListener('click', (e) => {
        if (e.detail !== 0) return
        let s = e.target.closest('.spot')
        if (s) this.show(+s.dataset.id)
        else if (this.p < 3) this.next(true)
      })
      root.addEventListener('keydown', (e) => this.key(e))
      this.resize = () => this.measure()
      this.before = () => {
        prepare()
        this.printing = true
        this.cv.width = W * D
        this.cv.height = H * D
        this.cv.getContext('2d').drawImage(chart, 0, 0)
      }
      this.after = () => {
        this.printing = false
        this.measure()
      }
    }
    connectedCallback() {
      if (!cover) cover = makeCover()
      this.measure()
      this.ui()
      if (block.image?.src) {
        loadTextureImage(block.image.src).then(img => {
          if (!img || this.disposed) return
          customTexture = img
          this.paint()
        })
      }
      if (typeof ResizeObserver !== 'undefined') {
        this.ro = new ResizeObserver(this.resize)
        this.ro.observe(this.stage)
      } else window.addEventListener('resize', this.resize)
      window.addEventListener('beforeprint', this.before)
      window.addEventListener('afterprint', this.after)
    }
    disconnectedCallback(keepCanvas) {
      this.disposed = true
      this.ro?.disconnect()
      window.removeEventListener('resize', this.resize)
      window.removeEventListener('beforeprint', this.before)
      window.removeEventListener('afterprint', this.after)
      frames.cancelAnimationFrame(this.raf)
      frames.cancelAnimationFrame(this.anim)
      this.raf = this.anim = 0
      this.points.clear()
      this.drag = null
      this.p = round(this.p)
      this.goal = this.p
      if (!keepCanvas) this.cv.width = 1
      if (localChart && chart) {
        chart.width = chart.height = 1
        localChart = false
        chart = small = null
      }
    }
    measure() {
      if (this.printing) return
      let old = this.w || 1
      this.w = max(1, this.stage.clientWidth)
      this.h = max(1, this.stage.clientHeight)
      this.x *= this.w / old
      this.y *= this.w / old
      let d = clamp(window.devicePixelRatio || 1, 1, 2)
      this.cv.width = round(this.w * d)
      this.cv.height = round(this.h * d)
      this.paint()
    }
    queue() {
      if (!this.raf)
        this.raf = frames.requestAnimationFrame(() => {
          this.raf = 0
          this.paint()
        })
    }
    get fitScale() {
      return min((this.w * 0.943) / W, (this.h * 0.924) / H)
    }
    restrict() {
      let m = this.fitScale * this.zoom,
        dx = max(0, (W * m - this.w) / 2),
        dy = max(0, (H * m - this.h) / 2)
      this.x = clamp(this.x, -dx, dx)
      this.y = clamp(this.y, -dy, dy)
    }
    paint() {
      if (this.printing || !this.w) return
      let c = this.cv
      g = c.getContext('2d')
      let w = this.w,
        h = this.h,
        p = this.p
      g.setTransform(c.width / w, 0, 0, c.height / h, 0, 0)
      g.clearRect(0, 0, w, h)
      g.imageSmoothingEnabled = true
      g.imageSmoothingQuality = this.anim || this.drag ? 'low' : 'high'
      g.lineJoin = 'round'
      g.lineCap = 'round'
      let fit = this.fitScale
      if (p > 0) prepare()
      let sc0 = min(0.65, (w * 0.72) / A, (h * 0.795) / B),
        sc1 = min((w * 0.91) / (2 * A), (h * 0.902) / H),
        cx = w / 2,
        cy = h / 2 - 3
      if (p === 3) {
        this.restrict()
        let k = fit * this.zoom,
          x = w / 2 + this.x - (W * k) / 2,
          y = h / 2 + this.y - (H * k) / 2
        this.map = { x, y, k }
        g.save()
        g.translate(x, y)
        g.scale(k, k)
        if (this.zoom < 1.7) shadow(1, 1, W - 2, H - 2, 22, 0.27, 11)
        g.drawImage(chart, 0, 0, W, H)
        if (customTexture) {
          g.save()
          g.beginPath()
          g.rect(18, 18, W - 36, H - 36)
          g.clip()
          g.globalCompositeOperation = 'multiply'
          g.globalAlpha = 0.28
          drawCoverImage(g, customTexture, 18, 18, W - 36, H - 36, block.image?.focus)
          g.restore()
        }
        g.restore()
        this.hit(x, y, W * k, H * k)
        this.positionMarks()
        return
      }
      let phase = floor(p),
        t = p - phase,
        v = phase === 0,
        u = phase === 2,
        L = v ? B : A,
        nodes = bend(L, t, u),
        last = nodes[nodes.length - 1],
        rise = abs(last[2]),
        reach = max(0, last[1] - (v ? 0.145 : 0) * rise)
      let sw = v ? A : u ? 2 * A + 2 * reach : A + reach,
        sh = v ? B + reach : H
      let scale = v
        ? min(lerp(sc0, sc1, ease((t - 0.12) / 0.85)), (h * 0.91) / sh)
        : u
          ? min(lerp(sc1, fit, ease(t)), (w * 0.95) / sw)
          : sc1
      let angle = -0.046 * (1 - ease(p / 1.92)),
        x = cx - (sw * scale) / 2,
        y = cy - (sh * scale) / 2
      g.save()
      g.translate(cx, cy)
      g.rotate(angle)
      g.scale(scale, scale)
      g.translate(-sw / 2, -sh / 2)
      if (p === 0) {
        shadow(0, 1, A + 3, B + 7, 24, 0.38, 13)
        shadow(0, 0, A + 3, B + 6, 6, 0.33, 6)
        stack(0, 0, A, B, 7)
        part(cover, 0, 0, A, B, 0, 0)
        if (customTexture) {
          g.save()
          g.beginPath()
          g.rect(14, 14, A - 28, B - 28)
          g.clip()
          g.globalCompositeOperation = 'multiply'
          g.globalAlpha = 0.34
          drawCoverImage(g, customTexture, 14, 14, A - 28, B - 28, block.image?.focus)
          g.restore()
        }
        if (skin?.header) {
          if (artwork) type(skin.header, 137, 491, 25, ink, 3, 'bold', 195)
          else type(skin.header, 225, 179, 26, ink, 10, 'bold', 365)
        }
        box(0, B - 6, A, 6, grad(0, B - 6, 0, B, '#fff3ca00', '#fff4d466', '#76553555'))
      } else if (v) {
        shadow(0, 0, A, B + reach, 14 + rise * 0.036, 0.25, 10)
        stack(0, 0, A, B, 3)
        part(small, 3 * A, 0, A, B, 0, 0)
        let edge = clamp(B + last[1] - 0.145 * rise, 0, B)
        if (edge < B) box(0, edge, A, B - edge, grad(0, edge, 0, B, '#311b0726', '#391c095c'))
        crease(0, B, A, t, true)
        at(0, B, 0, () => ribbons(nodes, true, 1, 0, 0, false))
      } else if (!u) {
        shadow(0, 0, sw, H, 19 + rise * 0.036, 0.28, 10)
        stack(0, 0, A, H, 1)
        part(small, A, 0, A, H, 0, 0)
        let edge = clamp(A + last[1] + 0.055 * rise, 0, A)
        if (edge < A) box(edge, 0, A - edge, H, grad(edge, 0, A, 0, '#311b0726', '#391c095c'))
        crease(A, 0, H, t, false)
        at(A, 0, 0, () => ribbons(nodes, false, 1, 2 * A, W, false))
      } else {
        let lift = rise * 0.145,
          off = reach
        shadow(0, lift * 0.44, sw, H, 18 + rise * 0.068, 0.29, 9)
        g.save()
        g.translate(off, -lift * 0.56)
        if (t > 0.42)
          for (let side of [-1, 1])
            at(side === 1 ? 2 * A : 0, 0, 0, () => ribbons(nodes, false, side, side === 1 ? 3 * A : A, 0, true))
        if (t < 0.48) stack(0, 0, 2 * A, H, 1)
        part(small, A, 0, A * 2, H, 0, 0)
        for (let side of [-1, 1])
          at(
            side === 1 ? 2 * A : 0,
            0,
            0,
            () => {
              let d = 45 * sin(PI * t)
              if (d > 0.1) box(-d, 0, d, H, grad(-d, 0, 0, 0, '#73501b00', '#48301525', '#fff5ce77'))
            },
            side,
            1,
          )
        g.restore()
      }
      g.restore()
      this.hit(x, y, sw * scale, sh * scale)
    }
    hit(x, y, w, h) {
      let u = max(0, x),
        v = max(0, y)
      this.left = u
      this.top = v
      Object.assign(this.el.style, {
        left: u + 'px',
        top: v + 'px',
        width: max(0, min(this.w, x + w) - u) + 'px',
        height: max(0, min(this.h, y + h) - v) + 'px',
      })
    }
    positionMarks() {
      let { x, y, k } = this.map
      this.spots.forEach((s, i) => {
        let u = x + k * marks[i][0],
          v = y + k * marks[i][1]
        s.hidden = u < 0 || v < 0 || u > this.w || v > this.h
        s.style.left = u - this.left + 'px'
        s.style.top = v - this.top + 'px'
        if (this.active === i && !this.note.hidden) {
          let a = this.note.offsetWidth,
            b = this.note.offsetHeight
          this.note.style.left = clamp(u - a / 2, 9, this.w - a - 9) + 'px'
          this.note.style.top = clamp(v > b + 34 ? v - b - 25 : v + 25, 7, this.h - b - 7) + 'px'
        }
      })
      this.num.textContent = round(100 * this.zoom) + '%'
      this.minus.disabled = this.zoom <= 1
      this.plus.disabled = this.zoom >= 6
      this.el.classList.toggle('zoom', this.zoom > 1)
    }
    ui() {
      let ready = this.p === 3,
        step = round(this.p)
      this.more.hidden = ready
      this.fold.hidden = this.p === 0
      this.zoomers.hidden = !ready
      this.corner.hidden = ready
      this.more.textContent = ['展开航图', '展开中折', '摊开两翼', '展开航图'][step]
      this.hint.textContent = [
        '轻点纸面，或拉动右下纸角',
        '第一折 · 轻点或向右拉开纸页',
        '第二折 · 轻点或向外拉开纸翼',
        '点红圈读手记 · 双击放大，放大后拖动',
      ][step]
      this.live.textContent = ready
        ? '全图已展开。可用加减号缩放，方向键移动，数字键读手记，零键复原。'
        : `航图已展开 ${step} 折，共三折。`
      this.el.setAttribute('role', ready ? 'group' : 'button')
      this.el.setAttribute(
        'aria-label',
        ready ? '航海图。加减号缩放，方向键平移，数字键 读手记。' : fields[0] + '，' + this.more.textContent,
      )
      if (!ready) {
        this.spots.forEach((s) => (s.hidden = true))
        this.el.classList.remove('zoom')
      } else if (this.map) this.positionMarks()
    }
    next(focus = false) {
      if (!this.anim && this.p < 3) this.go(min(3, floor(this.p) + 1), focus)
    }
    go(dest, focus = false) {
      if (dest > 0 && !chart && !this.motion.matches && requestPart) {
        this.more.setAttribute('aria-busy', 'true')
        requestPart('chart', plates => {
          chart = composeChart(plates.chart)
          small = chart
          localChart = true
          this.more.removeAttribute('aria-busy')
          this.go(dest, focus)
        }, () => {
          this.more.removeAttribute('aria-busy')
          prepare()
          this.go(dest, focus)
        })
        return
      }
      frames.cancelAnimationFrame(this.anim)
      this.anim = 0
      this.goal = dest
      this.dismiss()
      this.zoom = 1
      this.x = this.y = 0
      this.points.clear()
      this.drag = null
      if (dest > 0) prepare()
      let from = this.p,
        dist = abs(dest - from)
      this.spots.forEach((s) => (s.hidden = true))
      this.corner.hidden = true
      this.el.classList.remove('zoom')
      let finish = () => {
        this.p = dest
        progress.set(dest === 3 ? 'open' : dest ? String(dest) : '')
        this.anim = 0
        this.paint()
        this.ui()
        if (dest === 0) dropChart()
        if (focus) (dest === 3 ? this.el : this.more).focus({ preventScroll: true })
      }
      if (this.motion.matches || dist < 0.001) {
        finish()
        return
      }
      let start = performance.now(),
        dur = dist > 1 ? dist * 510 : 330 + dist * 570
      let tick = (now) => {
        let a = clamp((now - start) / dur)
        if (a >= 1 || this.motion.matches) {
          finish()
          return
        }
        let f = dist > 1 ? ease(a) * dist : ease(a)
        this.p = dist > 1 ? from + Math.sign(dest - from) * f : lerp(from, dest, f)
        this.paint()
        this.anim = frames.requestAnimationFrame(tick)
      }
      this.anim = frames.requestAnimationFrame(tick)
    }
    dismiss(focus = false) {
      let i = this.active
      if (i < 0) return
      this.spots[i].setAttribute('aria-expanded', 'false')
      this.active = -1
      this.note.hidden = true
      if (focus) this.spots[i].focus({ preventScroll: true })
    }
    show(i) {
      if (!marks[i] || this.p !== 3 || this.anim) return
      if (i === this.active) {
        this.dismiss()
        return
      }
      this.dismiss()
      let [x, y, label, words] = marks[i]
      let k = this.fitScale * this.zoom
      if (this.spots[i].hidden) {
        this.x = (W / 2 - x) * k
        this.y = (H / 2 - y) * k
        this.paint()
      }
      this.active = i
      this.spots[i].setAttribute('aria-expanded', 'true')
      this.note.querySelector('strong').textContent = label
      this.note.querySelector('p').textContent = words
      this.note.hidden = false
      this.positionMarks()
      this.live.textContent = label + '。' + words
    }
    magnify(z, u = this.w / 2, v = this.h / 2) {
      if (this.p !== 3 || this.anim) return
      this.dismiss()
      z = clamp(z, 1, 6)
      let f = z / this.zoom
      this.x = (this.x - u + this.w / 2) * f + u - this.w / 2
      this.y = (this.y - v + this.h / 2) * f + v - this.h / 2
      this.zoom = z
      this.restrict()
      this.queue()
    }
    fit() {
      this.magnify(1)
    }
    local(e) {
      let b = this.stage.getBoundingClientRect()
      return [((e.clientX - b.left) * this.w) / b.width, ((e.clientY - b.top) * this.h) / b.height]
    }
    down(e) {
      if (this.anim || e.button !== 0 || this.points.size >= 2) return
      let [u, v] = this.local(e)
      this.points.set(e.pointerId, [u, v])
      this.el.setPointerCapture(e.pointerId)
      if (this.points.size === 2) {
        if (this.p !== 3) {
          this.points.delete(e.pointerId)
          return
        }
        let [[a, b], [c, d]] = this.points.values()
        this.drag = {
          pinch: true,
          l: max(1, hypot(a - c, b - d)),
          z: this.zoom,
          u: (a + c) / 2,
          v: (b + d) / 2,
          x: this.x,
          y: this.y,
        }
        this.dismiss()
        return
      }
      this.drag = {
        u,
        v,
        x: this.x,
        y: this.y,
        step: this.p,
        spot: e.target.closest('.spot')?.dataset.id,
        moved: false,
        amount: 0,
      }
      if (this.p < 3 && !chart && !this.motion.matches && requestPart) {
        requestPart('chart', plates => {
          chart = composeChart(plates.chart)
          small = chart
          localChart = true
        }, () => prepare())
      } else if (this.p < 3) prepare()
    }
    move(e) {
      if (!this.points.has(e.pointerId) || !this.drag) return
      let [u, v] = this.local(e),
        d = this.drag
      this.points.set(e.pointerId, [u, v])
      if (d.pinch) {
        if (this.points.size !== 2) return
        let [[a, b], [c, h]] = this.points.values(),
          z = clamp((d.z * hypot(a - c, b - h)) / d.l, 1, 6),
          r = z / d.z
        this.x = (d.x - d.u + this.w / 2) * r + (a + c - this.w) / 2
        this.y = (d.y - d.v + this.h / 2) * r + (b + h - this.h) / 2
        this.zoom = z
        this.restrict()
        this.queue()
        return
      }
      let dx = u - d.u,
        dy = v - d.v
      if (!d.moved && hypot(dx, dy) < 5) return
      d.moved = true
      this.dismiss()
      if (d.step < 3) {
        let amt = d.step === 0 ? hypot(dx, dy) : max(abs(dx), abs(dy) * 0.55)
        d.amount = clamp(amt / clamp(this.w * 0.29, 85, 214))
        if (chart && !this.motion.matches) {
          this.p = d.step + d.amount * 0.999
          this.queue()
        }
      } else {
        this.x = d.x + dx
        this.y = d.y + dy
        this.restrict()
        this.queue()
      }
    }
    up(e, cancel) {
      if (!this.points.has(e.pointerId)) return
      this.points.delete(e.pointerId)
      let d = this.drag
      if (!d) return
      if (d.pinch && this.points.size) {
        let [[u, v]] = this.points.values()
        this.drag = { step: 3, u, v, x: this.x, y: this.y, moved: true }
        return
      }
      this.drag = null
      if (d.step < 3) {
        let commit = !cancel && (!d.moved || d.amount > 0.3)
        this.go(d.step + (commit ? 1 : 0))
        return
      }
      this.queue()
      if (cancel || d.pinch || d.moved) return
      if (d.spot !== undefined) {
        this.show(+d.spot)
        this.tap = null
        return
      }
      this.dismiss()
      let now = performance.now()
      if (this.tap && now - this.tap.time < 345 && hypot(d.u - this.tap.u, d.v - this.tap.v) < 26) {
        this.magnify(this.zoom < 1.1 ? 2.45 : 1, d.u, d.v)
        this.tap = null
      } else this.tap = { time: now, u: d.u, v: d.v }
    }
    key(e) {
      if (e.metaKey || e.altKey || e.ctrlKey) return
      let k = e.key
      if (k === 'Escape') {
        if (this.active >= 0) this.dismiss(true)
        else if (this.zoom > 1) this.fit()
        else if (this.p > 0 || this.anim) this.go(0, true)
        else return
        e.preventDefault()
        return
      }
      if (this.anim) return
      if (this.p < 3) {
        if (e.target === this.el && (k === 'Enter' || k === ' ' || k === 'ArrowRight')) {
          e.preventDefault()
          if (!e.repeat) this.next(true)
        }
        return
      }
      if (k === '+' || k === '=') this.magnify(this.zoom * 1.5)
      else if (k === '-' || k === '_') this.magnify(this.zoom / 1.5)
      else if (k === '0' || k === 'Home') this.fit()
      else if (/^[1-6]$/.test(k)) this.show(+k - 1)
      else if (k.startsWith('Arrow') && this.zoom > 1) {
        this.dismiss()
        let n = e.shiftKey ? 110 : 44
        this.x += k === 'ArrowLeft' ? n : k === 'ArrowRight' ? -n : 0
        this.y += k === 'ArrowUp' ? n : k === 'ArrowDown' ? -n : 0
        this.restrict()
        this.queue()
      } else return
      e.preventDefault()
    }
  }
  if (!host) {
    if (section === 'cover') return { cover: makeCover() }
    if (section === 'chart') {
      const c = makeChart()
      return { chart: c }
    }
    cover = makeCover()
    const c = makeChart()
    return { cover, chart: c }
  }
  if (prepared) {
    cover = prepared.cover
    if (prepared.chart) {
      chart = composeChart(prepared.chart)
      small = chart
      localChart = true
    } else {
      chart = small = null
    }
  }
  return new AntiqueChart()
}
