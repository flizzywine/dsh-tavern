import { createRestLayer } from './still.js'
import { motionPreference } from './motion.js'
import { drawCoverImage, loadTextureImage } from '../surface.js'

/* 纸上剧场 VI · 雾港私人日记。嵌入时保留脚本，在正文中放置自定义元素即可。 */
export function create(host, { frames = globalThis, prepared, block, progress, skin, scale }) {
  const fields = block.fields
  const S = scale || 1.25
  let customTexture = null
  let baseCover = null

  const W = 320,
    H = 476,
    C = 332,
    D = 494,
    VW = 736,
    VH = 590,
    X = 368,
    Y = 57,
    PI = Math.PI,
    TAU = 2 * PI
  const hand =
      '"Kaiti SC","STKaiti","KaiTi","DFKai-SB","BiauKai","FangSong","Songti SC","Noto Serif CJK SC",serif',
    song = '"Songti SC","STSong","SimSun","Noto Serif CJK SC",serif',
    roman = 'Georgia,"Times New Roman",serif'
  const pages = []
  for (const section of fields[1].split('//')) {
    const lines = section.trim().match(/.{1,10}/gu) || []
    while (lines.length) pages.push([pages.length ? '续' : fields[0], '', lines.splice(0, 6).join('|')])
  }
  const hasNote = !!fields[2]
  if (hasNote && pages.length < 4) {
    const lines = pages.flatMap((page) => page[2].split('|'))
    pages.length = 0
    while (lines.length)
      pages.push([
        pages.length ? '续' : fields[0],
        '',
        lines.splice(0, Math.ceil(lines.length / (4 - pages.length))).join('|'),
      ])
  }
  while (pages.length % 2 || pages.length < (hasNote ? 4 : 2)) pages.push(['', '', ''])
  const spreads = pages.length / 2
  const limit = (x, l = 0, h = 1) => Math.max(l, Math.min(h, x)),
    mix = (a, b, t) => a + (b - a) * t,
    smooth = (x) => {
      x = limit(x)
      return x * x * (3 - 2 * x)
    }
  function rng(seed) {
    return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  }
  function bitmap(w, h) {
    let el = host ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
    el.width = Math.ceil(w)
    el.height = Math.ceil(h)
    return el
  }
  function art(w, h, fn) {
    let el = bitmap(S * w, S * h),
      g = el.getContext('2d')
    el.w = w
    el.h = h
    el.d = S
    g.scale(S, S)
    g.lineCap = g.lineJoin = 'round'
    fn(g)
    return el
  }
  function grad(g, x, y, u, v, ...cs) {
    let a = g.createLinearGradient(x, y, u, v)
    cs.forEach((c, i) => (Array.isArray(c) ? a.addColorStop(...c) : a.addColorStop(i / (cs.length - 1), c)))
    return a
  }
  function rect(g, x, y, w, h, c) {
    g.fillStyle = c
    g.fillRect(x, y, w, h)
  }
  function path(g, s, c, w = 1, fill = false) {
    let p = typeof s === 'string' ? new Path2D(s) : s
    if (fill) {
      g.fillStyle = c
      g.fill(p)
    } else {
      g.lineWidth = w
      g.strokeStyle = c
      g.stroke(p)
    }
  }
  function line(g, x, y, u, v, c, w = 0.7) {
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(u, v)
    g.lineWidth = w
    g.strokeStyle = c
    g.stroke()
  }
  function oval(g, x, y, rx, ry, c, angle = 0) {
    g.beginPath()
    g.ellipse(x, y, rx, ry, angle, 0, TAU)
    g.fillStyle = c
    g.fill()
  }
  function rounded(x, y, w, h, r) {
    let p = new Path2D()
    p.moveTo(x + r, y)
    p.arcTo(x + w, y, x + w, y + h, r)
    p.arcTo(x + w, y + h, x, y + h, r)
    p.arcTo(x, y + h, x, y, r)
    p.arcTo(x, y, x + w, y, r)
    p.closePath()
    return p
  }
  function label(g, text, x, y, size, color, font = hand, align = 'left') {
    g.font = size + 'px ' + font
    g.fillStyle = color
    g.textAlign = align
    g.fillText(text, x, y, Math.max(50, 300 - x))
  }
  function track(g, s, x, y, sz, space, c) {
    g.font = sz + 'px ' + roman
    g.textAlign = 'center'
    let a = Array.from(s),
      u = x - (g.measureText(s).width + space * (a.length - 1)) / 2
    for (let ch of a) {
      let w = g.measureText(ch).width
      g.fillStyle = c
      g.fillText(ch, u + w / 2, y)
      u += w + space
    }
  }
  function shade(g, blur, x, y, c) {
    let k = Math.hypot(g.getTransform().a, g.getTransform().b)
    g.shadowBlur = blur * k
    g.shadowOffsetX = x * k
    g.shadowOffsetY = y * k
    g.shadowColor = c
  }
  function stamp(g, pic, x, y, w = pic.w || pic.width / (pic.d || S), h = pic.h || pic.height / (pic.d || S)) {
    g.drawImage(pic, x, y, w, h)
  }
  function star(g, x, y, r, c) {
    g.save()
    g.translate(x, y)
    g.scale(r, r)
    path(g, 'M0 -1 Q.07 -.09 .78 0 Q.07 .1 0 1 Q-.08 .08 -.78 0 Q-.08 -.09 0 -1', c, 1, true)
    g.restore()
  }
  const cache = new Map()
  function keep(k, f) {
    if (!cache.has(k)) cache.set(k, f())
    return cache.get(k)
  }
  /* Seeded surfaces: a shallow relief normal for leather, long fibres and foxing for the stock. */
  function surface(skin) {
    return keep(skin ? 'calf' : 'rag', () => {
      const w = Math.ceil(S * C),
        h = Math.ceil(S * D),
        el = bitmap(w, h),
        g = el.getContext('2d'),
        im = g.createImageData(w, h),
        d = im.data,
        r = rng(skin ? 52 : 87),
        f = new Float32Array(w * h)
      el.w = C
      el.h = D
      el.d = S
      for (let n of [3, 7, 17, 43, 110, 245]) {
        let cols = Math.ceil(w / n) + 2,
          t = new Float32Array(cols * (Math.ceil(h / n) + 2))
        for (let j = 0; j < t.length; j++) t[j] = r() - 0.5
        for (let y = 0; y < h; y++) {
          let v = y / n,
            k = (v | 0) * cols,
            b = smooth(v % 1)
          for (let x = 0; x < w; x++) {
            let u = x / n,
              j = k + (u | 0),
              a = smooth(u % 1)
            f[y * w + x] +=
              mix(mix(t[j], t[j + 1], a), mix(t[j + cols], t[j + cols + 1], a), b) * (n === 3 ? 0.67 : 1)
          }
        }
      }
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let i = x + y * w,
            j = i * 4,
            dx = Math.min(x, w - 1 - x),
            dy = Math.min(y, h - 1 - y),
            e = Math.min(dx, dy),
            corner = Math.exp(-Math.hypot(dx, dy) / 38),
            v = f[i],
            grain = r() - 0.5
          if (skin) {
            let bump = (v - (f[i - w - 1] || v)) * 22 + grain * 12,
              oil = 6 * Math.cos((x - 110) / 175) + 6 * Math.cos((y - 140) / 285),
              wear = (corner * 1.25 + Math.exp(-e / 5)) * (0.5 + r() * 0.6),
              a = limit((wear + v * 0.19 - 0.48) * 1.43),
              l = v * 6 + oil + bump - Math.max(0, -v - 0.45) * 9
            d[j] = mix(15 + l, 157 + l * 1.5, a)
            d[j + 1] = mix(52 + l, 112 + l, a)
            d[j + 2] = mix(46 + l, 65 + l, a)
          } else {
            let a = 8 * Math.exp(-e / 55) + 13 * Math.exp(-e / 7) + corner * 13,
              l = grain * 13 + v * 5
            d[j] = 242 + l - a * 0.52
            d[j + 1] = 229 + l - a
            d[j + 2] = 197 + l - a * 1.45
          }
          d[j + 3] = 255
        }
      g.putImageData(im, 0, 0)
      g.scale(2, 2)
      g.lineCap = 'round'
      for (let i = 0; i < (skin ? 13700 : 6800); i++) {
        let x = r() * 332,
          y = r() * 494,
          u = r() * 6.28,
          len = (skin ? 0.4 : 1) + r() ** 3 * (skin ? 4 : 8)
        line(
          g,
          x,
          y,
          x + Math.cos(u) * len,
          y + Math.sin(u) * len * (skin ? 1 : 0.54),
          r() < 0.5 ? (skin ? '#04191344' : '#7e522522') : skin ? '#cfddb725' : '#ffffed55',
          0.2 + r() * 0.48,
        )
      }
      return el
    })
  }
  function compass(g, x, y, r, c) {
    g.save()
    g.translate(x, y)
    for (let rad of [1, 0.955, 0.68, 0.18]) {
      g.beginPath()
      g.arc(0, 0, rad * r, 0, TAU)
      g.strokeStyle = c
      g.lineWidth = 0.8
      g.stroke()
    }
    for (let i = 0; i < 96; i++) {
      g.rotate(PI / 48)
      line(g, 0, -0.95 * r, 0, -r * (i % 4 ? 0.91 : 0.85), c, 0.6)
    }
    for (let i = 0; i < 8; i++) {
      g.rotate(PI / 4)
      g.beginPath()
      g.moveTo(0, 0)
      g.lineTo(0, -r * (i % 2 ? 0.89 : 0.61))
      g.lineTo(r * 0.096, -r * 0.12)
      g.closePath()
      g.fillStyle = c
      g.fill()
      g.strokeStyle = c
      g.stroke()
    }
    g.restore()
  }
  function drawCoverTitle(g) {
    const title = skin?.header
    if (!title) return
    g.font = '600 31px ' + song
    g.textAlign = 'center'
    g.lineWidth = 1.8
    g.strokeStyle = '#041410d9'
    g.strokeText(title, 176, 282, 244)
    g.fillStyle = '#e2bb7459'
    g.fillText(title, 176.6, 283.5, 244)
    g.fillStyle = '#081b14'
    g.fillText(title, 175.6, 281, 244)
    g.fillStyle = grad(g, 0, 252, 0, 286, '#805024', '#c89348', '#f6dea0', '#b28241', '#e9c474', '#96632a')
    g.fillText(title, 176, 282, 244)
  }
  function cover() {
    if (host && baseCover) {
      return keep('cover', () =>
        art(C, D, (g) => {
          const outline = rounded(0.6, 0.6, C - 1.2, D - 1.2, 12)
          g.save()
          g.clip(outline)
          stamp(g, baseCover, 0, 0, C, D)
          if (customTexture) {
            g.save()
            g.globalCompositeOperation = 'multiply'
            g.globalAlpha = 0.28
            drawCoverImage(g, customTexture, 0, 0, C, D, block.image?.focus)
            g.restore()
          }
          drawCoverTitle(g)
          g.restore()
        }),
      )
    }
    return keep('cover', () =>
      art(C, D, (g) => {
        let r = rng(1906),
          outline = rounded(0.6, 0.6, C - 1.2, D - 1.2, 12)
        g.save()
        g.clip(outline)
        stamp(g, surface(true), 0, 0)
        for (let i = 0; i < 136; i++) {
          let x = r() * C,
            y = r() * D,
            t = r() * 6.28,
            m = r() ** 3 * 31 + 2
          line(
            g,
            x,
            y,
            x + m * Math.cos(t),
            y + m * Math.sin(t),
            'rgba(219,184,124,' + (0.04 + r() * 0.24) + ')',
            0.25 + r() * 0.5,
          )
        }
        rect(
          g,
          0,
          0,
          39,
          D,
          grad(g, 0, 0, 39, 0, '#020d0dd6', '#adc39836', '#091b1844', '#04100eca', '#c9b8913a', '#08231d00'),
        )
        for (let y of [34, 54, 433, 453]) {
          rect(g, 1, y, 21, 8, grad(g, 0, y, 0, y + 8, '#132d2722', '#ae9a6066', '#183d2e22', '#071715aa'))
          line(g, 3, y + 2, 20, y + 2, '#b0955e66')
        }
        for (let y = 16; y < D - 18; y += 10) {
          let x = 26 + r() * 0.7
          oval(g, x, y, 1.5, 1.7, '#090f0acc')
          line(g, x, y + 1, x + 0.15, y + 8.8, '#0b1c15', 2)
          line(g, x - 0.38, y + 1, x - 0.24, y + 8, '#baa572', 1)
          line(g, x - 0.7, y + 1, x - 0.6, y + 5, '#ebd5a7', 0.36)
        }
        let gold = grad(
          g,
          40,
          56,
          280,
          440,
          '#9a6630',
          '#ebca7b',
          '#b78239',
          '#fae0a1',
          '#c6954b',
          '#e0b766',
          '#9c6b34',
        )
        function incise(fn) {
          g.save()
          g.translate(0.1, 1)
          fn('#fff0b944')
          g.translate(-0.6, -2)
          fn('#04110fee')
          g.restore()
          fn(gold)
        }
        function border(c) {
          path(g, rounded(39, 19, 275, 456, 5), c, 1.05)
          path(g, rounded(43, 23, 267, 448, 3), c, 0.48)
          for (let i of [-1, 1])
            for (let j of [-1, 1]) {
              g.save()
              g.translate(i === 1 ? 43 : 310, j === 1 ? 23 : 471)
              g.scale(i, j)
              path(
                g,
                'M0 53 Q4 38 13 35 Q24 32 22 22 Q32 24 35 13 Q38 4 53 0 M0 34 Q12 24 9 9 Q24 12 34 0 M3 18 Q19 20 18 3 M0 83 L3 75 L0 66 M83 0 L75 3 L66 0',
                c,
                0.88,
              )
              star(g, 15, 15, 5, c)
              star(g, 29, 29, 4, c)
              oval(g, 7, 7, 1.6, 1.6, c)
              g.restore()
            }
        }
        incise(border)
        function beacon(c) {
          g.save()
          g.translate(176, 144)
          g.strokeStyle = c
          g.lineWidth = 0.9
          g.beginPath()
          g.arc(0, 0, 58, 2.42, 7.01)
          g.stroke()
          g.beginPath()
          g.arc(0, 0, 62, 3.38, 6.06)
          g.stroke()
          for (let i = -10; i <= 10; i++) {
            let a = i * 0.123
            line(
              g,
              Math.sin(a) * 65,
              -Math.cos(a) * 65,
              Math.sin(a) * (i % 5 ? 67 : 72),
              -Math.cos(a) * (i % 5 ? 67 : 72),
              c,
              0.75,
            )
          }
          star(g, 0, -73, 6, c)
          star(g, 29, -37, 4, c)
          star(g, -37, -5, 2.6, c)
          path(
            g,
            'M-60 36 L-38 34 -32 29 -26 31 -13 24 9 24 17 29 27 29 46 36 60 36 M-12 24 L-7 -15 7 -15 12 25 M-10 -15 L-12 -18 12 -18 10 -15 Z M-7 -18 L-7 -29 7 -29 7 -18 M-10 -29 L0 -36 10 -29 Z M0 -36 L0 -42 M-12 -19 L-12 -22 12 -22 12 -19 M-7 9 L8 2 M-8 16 L8 9',
            c,
            1.25,
          )
          for (let i = 0; i < 8; i++) line(g, 4 + i * 0.62, -12 + i * 4, 7 + i * 0.42, -14 + i * 4, c, 0.8)
          path(g, 'M-3 24 V18 Q0 14 3 18 V24 M-1 -6 V-10 H1 V-6', c, 1.3)
          star(g, 0, -24, 4, c)
          for (let i of [-1, 1]) {
            line(g, 10 * i, -25, 68 * i, -30, c, 0.76)
            line(g, 10 * i, -24, 73 * i, -11, c, 0.64)
            line(g, 14 * i, -24, 52 * i, -21, c, 0.45)
            star(g, i * 73, 0, 4, c)
            path(g, 'M-47 12 q5 -2 8 2 q2 -4 7 -5 M28 -2 q3 -1 6 2 q2 -4 5 -4', c, 0.78)
          }
          for (let j = 0; j < 6; j++) {
            let n = 5 - Math.floor(j / 2)
            for (let i = 0; i < n; i++) {
              let x = (i - n / 2) * 15,
                y = j * 4 + 40
              path(g, `M${x} ${y} q4 -3 7.5 0 t7.5 0`, c, 0.78)
            }
          }
          g.restore()
        }
        incise(beacon)
        if (host) {
          if (customTexture) {
            g.save()
            g.globalCompositeOperation = 'multiply'
            g.globalAlpha = 0.28
            drawCoverImage(g, customTexture, 0, 0, C, D, block.image?.focus)
            g.restore()
          }
          drawCoverTitle(g)
        }
        incise((c) => {
          line(g, 110, 314, 164, 314, c, 0.68)
          line(g, 188, 314, 242, 314, c, 0.68)
          star(g, 176, 314, 6, c)
          for (let x of [105, 247]) oval(g, x, 314, 1.45, 1.45, c)
          track(g, 'MIST HARBOUR', 176, 353, 12, 3.4, c)
          track(g, 'MCMXXV', 176, 414, 10, 2.4, c)
        })
        for (let i = 0; i < 3400; i++) {
          let x = r() * C,
            y = r() * D
          oval(g, x, y, 0.25 + r() * 0.7, 0.22 + r() * 0.42, '#0a282272', r() * PI)
        }
        for (let side of [0, 1])
          for (let bot of [0, 1]) {
            g.save()
            g.translate(side ? C : 0, bot ? D : 0)
            g.scale(side ? -1 : 1, bot ? -1 : 1)
            for (let j = 0; j < 220; j++) {
              let x = r() * 34,
                y = r() * 34
              if (x * y > 80 || Math.hypot(x, y) > 34) continue
              line(g, x, y, x + 2 * r(), y + 2 * r(), r() < 0.4 ? '#402c1c52' : '#e1b27e66', 0.32 + r())
            }
            g.restore()
          }
        path(g, rounded(2.4, 2.4, C - 4.8, D - 4.8, 10), '#e8c18759', 1.1)
        path(g, outline, '#100f09c9', 2)
        g.restore()
      }),
    )
  }
  function board(left) {
    return keep('board' + left, () =>
      art(C, D, (g) => {
        g.save()
        if (left) {
          g.translate(C, 0)
          g.scale(-1, 1)
        }
        let r = rng(left ? 92 : 42)
        g.clip(rounded(-5, 0, C + 5, D, 10))
        stamp(g, surface(true), 0, 0)
        path(g, rounded(-6, 2, C + 4, D - 4, 9), '#d7b27677', 0.85)
        g.save()
        shade(g, 4, 1, 2, '#1d0e04cb')
        path(g, rounded(-12, 5, 339, D - 11, 6), '#734a2c', 0, true)
        g.restore()
        for (let j = 0; j < 10; j++) {
          let d = j * 0.7
          path(
            g,
            rounded(-12, 5 + j * 0.45, 339 - d, D - 11 - j * 0.8, 5),
            ['#c3a46e', '#937545', '#dfc793', '#ac8757', '#f1d9a6'][j % 5],
            0,
            true,
          )
        }
        for (let i = 0; i < 530; i++) {
          let y = 9 + r() * 476
          line(g, 320 + r() * 6, y, 321 + r() * 5, y + r() * 2, '#60371140', 0.35)
        }
        rect(g, 0, 5, 14, D - 10, '#af9467')
        for (let i = 0; i < D - 10; i += 1.7) line(g, 0, i + 5, 14, i + 5 + r(), '#f3e2b488', 0.75)
        g.restore()
      }),
    )
  }
  function sheetEdge(n) {
    let r = rng(n + 134),
      p = new Path2D(),
      left = n % 2 === 0
    p.moveTo(4, 1)
    for (let i = 6; i < W - 5; i += 3) p.lineTo(i, r() * 1.25)
    p.quadraticCurveTo(W, 0, W - 0.7, 5)
    for (let i = 6; i < H - 6; i += 3) p.lineTo(W - (left ? 0.12 : r() * 1.45), i)
    p.quadraticCurveTo(W - 1, H - 1, W - 6, H - 1)
    for (let i = W - 6; i > 5; i -= 3) p.lineTo(i, H - r() * 1.5)
    p.quadraticCurveTo(1, H, 1, H - 6)
    for (let i = H - 7; i > 5; i -= 3) p.lineTo(left ? r() * 1.35 : 0.1, i)
    p.closePath()
    return p
  }
  function stock(g, n) {
    let left = n % 2 === 0,
      r = rng(127 + n)
    g.clip(sheetEdge(n))
    stamp(g, surface(false), 0, 0, W, H)
    rect(g, 0, 0, W, H, ['#ce9f4211', '#fff6dc11', '#975d2610', '#fffabd12', '#c18a5713', '#dbb2750a'][n])
    g.save()
    g.globalAlpha = 0.078
    compass(g, 158, 224, 109, '#467d71')
    g.restore()
    for (let j = 0; j < 13; j++) {
      let y = 45 + j * 31
      path(g, `M18 ${y} q75 -9 150 0 t140 0`, '#9f814921', 0.6)
      path(g, `M18 ${y + 2} q75 -9 150 0 t140 0`, '#fff6df70', 0.6)
    }
    for (let j = 0; j < 10; j++) line(g, 17, 114 + j * 36, 303, 114 + j * 36, '#5c89764f', 0.64)
    for (let i = 0; i < 620; i++) {
      let x = r() * W,
        y = r() * H,
        b = Math.min(x, W - x, y, H - y) < 23
      if (!b && r() < 0.79) continue
      let s = 0.15 + r() ** 4 * 2.3
      oval(g, x, y, s, s * 0.87, 'rgba(137,76,25,' + (0.04 + r() * 0.19) + ')')
    }
    g.save()
    if (left) {
      g.translate(W, 0)
      g.scale(-1, 1)
    }
    rect(g, 0, 0, 44, H, grad(g, 0, 0, 44, 0, '#30190ac2', [0.1, '#66452a68'], [0.42, '#80532229'], '#ab8e3600'))
    rect(g, 0, 2, 6, H - 4, '#c6ab7c88')
    for (let j = 0; j < 4; j++) line(g, j * 1.65, 3, j * 1.65, H - 3, '#ffe7be8c', 0.58)
    for (let y = 3; y < H - 3; y += 1.8) line(g, 0, y, 6 + r(), y + r(), '#ffedc48f', 0.65)
    for (let y = 29; y < H - 19; y += 60) {
      oval(g, 6, y, 1.55, 2.15, '#55341acc')
      line(g, 0, y - 4, 6, y, '#50351c', 2.3)
      line(g, 0, y - 4.6, 6, y - 0.45, '#d0b67e', 1.55)
      line(g, 0, y - 5, 5, y - 1.2, '#fff4c7', 0.68)
    }
    g.restore()
    let x = left ? 38 : 282
    line(g, 24, 30, 296, 30, '#8a643e91')
    star(g, 160, 30, 4, '#907145')
    label(g, String(n + 1).padStart(2, '0'), x, 455, 14, '#796140', roman, 'center')
    track(g, left ? 'MIST HARBOUR' : '1925  /  XII', left ? 72 : 246, 23, 9, 1.6, '#836948')
    /* translucent traces of the writing on the other side */
    g.save()
    g.translate(W, 0)
    g.scale(-1, 1)
    g.globalAlpha = 0.042
    pages[(n + 3) % pages.length][2].split('|').forEach((t, i) => label(g, t, 32, 118 + i * 36, 22, '#764422'))
    g.restore()
  }
  function textLines(n) {
    let a = pages[n],
      x = n % 2 ? 32 : 25
    return [
      [a[0], x, 72, n % 2 ? 25 : 30, 0],
      [a[1], 210, 69, 15, 0],
      ...a[2].split('|').map((s, i) => [s, x, 109 + i * 36, 23, 24]),
    ]
  }
  function write(g, n) {
    let r = rng(541 + n),
      ink = ['#234049', '#263f48', '#273d50'][n % 3]
    textLines(n).forEach(([t, x, y, sz, step], j) => {
      if (!step) {
        label(g, t, x, y, sz, j ? '#655137' : ink)
        return
      }
      g.save()
      g.translate(x, y)
      g.rotate((r() - 0.55) * 0.012)
      g.font = sz + 'px ' + hand
      g.textAlign = 'left'
      g.fillStyle = ink
      g.shadowColor = '#20374060'
      g.shadowBlur = 1.6
      const glyphs = Array.from(t)
      for (let i = 0; i < glyphs.length; i++) {
        g.save()
        g.translate(i * step + (r() - 0.5) * 1.2, (r() - 0.5) * 1.5)
        g.rotate((r() - 0.5) * 0.046)
        g.globalAlpha = 0.88 + 0.12 * r()
        g.fillText(glyphs[i], 0, 0)
        if (r() < 0.22) {
          g.globalAlpha = 0.25
          g.fillText(glyphs[i], 0.42, 0.16)
        }
        g.restore()
      }
      g.restore()
      if (pages[n][3] === j - 2) {
        g.save()
        g.translate(x - 3, y - 8)
        path(g, 'M0 4 Q65 -5 186 -1 Q111 4 4 -2 M15 5 Q130 1 189 -5', ink, 1.5)
        g.restore()
      }
    })
    if (n === 0) path(g, 'M145 183 Q192 186 237 179', '#474a3bba', 1.1)
    if (n === 4) path(g, 'M26 115 Q72 117 119 111', '#842f29aa', 1.5)
    let x = n % 2 ? 275 : 43
    for (let i = 0; i < 7; i++)
      oval(g, x + r() * 10, 303 + r() * 14, i ? 0.2 + r() * 0.65 : 1.4, i ? 0.55 : 1.8, '#253e4599')
  }
  function maritime(g, n) {
    let r = rng(66 + n),
      ink = '#25414edd'
    g.save()
    g.translate(156, 380)
    g.rotate(-0.045)
    function draw(d, w = 1) {
      path(g, d, ink, w)
      g.save()
      g.translate(0.65, -0.95)
      g.globalAlpha = 0.29
      path(g, d, ink, w * 0.8)
      g.restore()
    }
    if (n === 0) {
      draw(
        'M-111 31 Q-89 20 -68 27 L-47 19 -30 18 -18 11 19 18 38 28 85 30 M-21 13 L-14 -42 6 -42 15 17 M-8 14 L-8 4 Q-4 -2 0 5 L0 15 M-19 -42 H11 V-48 H-19 Z M-14 -48 V-60 L-4 -68 6 -60 V-48 M-16 -60 H9 M-4 -67 V-74 M-10 -28 H-6 V-21 H-10 Z M-62 -32 q7 -2 12 3 q3 -6 10 -7 M28 -42 q8 -2 12 4 q4 -5 10 -4',
        1.3,
      )
      for (let j = 0; j < 25; j++) line(g, 1 + j * 0.18, -39 + j * 2, 7 + j * 0.25, -41 + j * 2, ink, 0.63)
      for (let j = 0; j < 31; j++) {
        let x = r() * 60 - 31
        line(g, x, 23 + r() * 6, x + r() * 10, 17 + Math.abs(x) * 0.25, '#32434b9d', 0.65)
      }
      line(g, 9, -57, 106, -67, '#865930a6')
      line(g, 9, -54, 116, -34, '#865930a6')
      oval(g, -4, -54, 4, 4, '#d39e43')
      star(g, -4, -55, 8, '#f9e7a0')
    } else if (n === 2) {
      draw(
        'M-107 3 Q-4 13 100 -2 L82 19 -83 21 Z M-75 6 L-75 -18 66 -22 74 2 M-85 -18 L74 -23 M-48 -20 L-46 -36 35 -37 42 -22 M-54 -36 L44 -38 M-17 -37 L-22 -57 -3 -58 0 -37 M-23 -53 L-3 -54 M52 -23 V-65 L56 -21 M53 -62 L80 -56 54 -50 M-70 -18 L-66 -46 -45 -28',
        1.3,
      )
      for (let j = 0; j < 12; j++) {
        let x = -66 + j * 11
        rect(g, x, -13 - j * 0.34, 6, 9, j === 10 ? '#b38a3c' : '#30404ae0')
      }
      for (let j = 0; j < 6; j++) rect(g, -36 + j * 11, -32, 7, 7, '#30404aac')
      for (let j = 0; j < 42; j++) {
        let x = -84 + j * 4
        line(g, x, 18, x + 12, 9 - Math.abs(x) * 0.045, '#203947bc', 0.77)
      }
      for (let j = 0; j < 45; j++) oval(g, -16 - r() * 80, -61 - r() * 10, 2 + r() * 12, 1 + r() * 3, '#4b48401c')
      path(g, 'M-72 -17 Q-92 -34 -107 -22 Q-117 -17 -124 -24 M-72 -16 Q-94 -26 -104 -19', '#315b79', 3.4)
    } else {
      draw(
        'M-112 -25 Q-64 -35 -20 -27 T112 -28 M-92 -28 L-92 -42 -75 -58 -55 -40 -55 -30 M-78 -37 V-29 M27 -32 L34 -45 47 -46 66 -28 M-112 -20 H111',
      )
      for (let x of [-70, -4, 71]) {
        line(g, x, -26, x, -14, ink, 1.1)
        oval(g, x, -14, 4, 4, '#bc7825')
        for (let j = 0; j < 20; j++) {
          let v = x === 71 ? x : x + Math.sin(j) * 5
          line(g, v - r() * 5, -6 + j * 3, v + r() * 4, -6 + j * 3, '#be872f', 1.2)
        }
      }
      draw('M63 53 L67 -5 78 -5 81 53 M86 13 l18 -14 M89 13 l14 -6', 1.1)
    }
    for (let i = 0; i < 39; i++) {
      let x = r() * 211 - 116,
        y = (n === 4 ? -12 : 26) + r() * (n === 4 ? 66 : 24)
      line(g, x, y, x + 3 + r() * 22, y - r() * 2, '#32535b94', 0.3 + r() * 0.7)
    }
    g.restore()
  }
  function flower(g) {
    let r = rng(853)
    g.save()
    g.translate(194, 393)
    g.rotate(-0.22)
    shade(g, 1.4, 0.8, 1.8, '#53260e65')
    path(
      g,
      'M-99 29 Q-29 11 44 -34 M-50 12 Q-24 -24 12 -40 M-15 -3 Q29 -6 60 1 M0 -12 Q32 -32 68 -27',
      '#68502a',
      2,
    )
    g.shadowColor = 'transparent'
    for (let [x, y, a] of [
      [-61, 16, -0.07],
      [-41, 6, -1.04],
      [-29, 3, 0.25],
      [0, -12, -0.21],
      [-10, -30, -1.17],
      [22, -5, 0.7],
      [3, -16, -1.4],
    ]) {
      g.save()
      g.translate(x, y)
      g.rotate(a)
      let c = grad(g, 0, -6, 0, 6, '#9c763b', '#74612c', '#493f1b')
      path(g, 'M0 0 Q14 -13 37 -2 Q23 9 0 0', c, 0, true)
      line(g, 0, 0, 33, -2, '#c8aa6c', 0.65)
      for (let j = 0; j < 7; j++) line(g, 5 + j * 3, -j * 0.25, 10 + j * 3, -5 + r() * 2, '#ceb16b88', 0.6)
      g.restore()
    }
    for (let [x, y, size] of [
      [42, -34, 1],
      [12, -40, 0.69],
      [64, 1, 0.85],
      [71, -28, 0.48],
    ]) {
      g.save()
      g.translate(x, y)
      g.scale(size, size)
      for (let j = 0; j < 13; j++) {
        g.rotate(0.487)
        let len = 13 + r() * 10
        let c = grad(g, 0, 0, 0, -len, '#68352b', j % 2 ? '#9f5448' : '#b87061', '#c38a6e')
        g.save()
        shade(g, 1.3, 0.45, 0.65, '#5a37245e')
        path(g, `M0 0 Q-7 -8 -4 ${-len + 3} Q-2 ${-len - 2} 3 ${-len + 1} Q7 -8 0 0`, c, 0, true)
        g.restore()
        line(g, 0, -5, -1, -len + 2, '#702d2a70', 0.53)
      }
      oval(g, 0, 0, 6, 6, '#603d20')
      for (let j = 0; j < 37; j++)
        oval(g, r() * 9 - 4.5, r() * 9 - 4.5, 0.98, 0.87, r() < 0.6 ? '#bd8c45' : '#967135')
      g.restore()
    }
    g.rotate(-0.3)
    rect(g, -88, -33, 21, 42, '#e6c8909c')
    line(g, -87, -33, -87, 9, '#fff0bfac')
    g.restore()
  }
  function endmark(g) {
    g.save()
    g.translate(114, 376)
    g.rotate(0.24)
    let r = rng(35)
    for (let i = 0; i < 6; i++) {
      g.rotate(PI / 3)
      path(g, 'M0 0 V-37 M-12 -29 L0 -16 12 -29 M-7 -32 L0 -25 7 -32 M-6 -14 L0 -8 6 -14', '#325963ad', 1.2)
      oval(g, 0, -37, 1.6, 1.6, '#325963aa')
    }
    g.restore()
    g.save()
    g.translate(220, 407)
    g.rotate(-0.13)
    label(g, '林屿', -20, 0, 27, '#304855')
    path(g, 'M-32 10 Q33 3 49 9 L5 11', '#304855', 1)
    g.restore()
  }
  /* The loose sheet and the ticket pocket are separate layers. */
  function pocket() {
    return keep('ticket', () =>
      art(262, 82, (g) => {
        let r = rng(44)
        let p = rounded(1, 1, 260, 80, 2)
        path(g, p, grad(g, 0, 0, 30, 82, '#c29059', '#e4bf86', '#d5a971'), 0, true)
        path(g, rounded(6, 6, 250, 70, 1), '#8d4432', 1.2)
        path(g, rounded(9, 9, 244, 64, 1), '#8d443299', 0.5)
        for (let i = 0; i < 23; i++) line(g, 12 + i * 8, 10, 19 + i * 8, 72, '#7a48211e', 0.5)
        for (let j = 0; j < 16; j++) oval(g, 201, j * 5 + 3, 1.15, 1.15, '#69482d')
        label(g, '雾 港 夜 航', 102, 40, 22, '#703d2e', song, 'center')
        track(g, 'NIGHT  FERRY', 101, 61, 11, 2, '#713c29')
        label(g, '07', 228, 49, 25, '#803927', roman, 'center')
        g.translate(157, 49)
        g.rotate(-0.29)
        g.strokeStyle = '#9b392e9c'
        g.lineWidth = 1.8
        g.beginPath()
        g.arc(0, 0, 27, 0, TAU)
        g.stroke()
        line(g, -28, -10, 27, -10, '#9b392e9c')
        line(g, -28, 10, 27, 10, '#9b392e9c')
        label(g, '12. 05', 0, 5, 14, '#9b392edb', roman, 'center')
        for (let i = 0; i < 920; i++) oval(g, r() * 265 - 160, r() * 96 - 48, 0.53, 0.6, '#77543730')
      }),
    )
  }
  const noteChars = Array.from(fields[2] || '')
  const noteRows = []
  const width = Math.max(10, Math.ceil(noteChars.length / 5))
  while (noteChars.length) noteRows.push([noteChars.splice(0, width).join(''), 25, 42 + noteRows.length * 37])

  function slip() {
    return keep('note', () =>
      art(360, 222, (g) => {
        let r = rng(703)
        g.save()
        g.clip(rounded(1, 1, 358, 220, 3))
        stamp(g, surface(false), 0, 0, 360, 222)
        rect(g, 0, 0, 360, 222, '#fff9de52')
        for (let i = 0; i < 1300; i++) oval(g, r() * 360, r() * 222, 0.1 + r() * 0.8, 0.5, '#70451416')
        rect(g, 0, 102, 360, 19, grad(g, 0, 102, 0, 121, '#9c6f2700', '#93703e26', '#fffbe88a', '#80501200'))
        line(g, 0, 112, 360, 112, '#a277463d')
        line(g, 181, 0, 181, 222, '#fefbedb3')
        line(g, 182, 0, 182, 222, '#76482731')
        g.shadowColor = '#68392355'
        g.shadowBlur = 1.2
        for (let [t, x, y] of noteRows) label(g, t, x, y, 25, '#58332e')
        g.restore()
        path(g, 'M303 0 H339 V56 L321 44 303 56Z', '#893830', 0, true)
        for (let i = 0; i < 34; i++) line(g, 304 + i, 0, 304 + i, 43, '#421e1b30', 0.6)
        oval(g, 321, 15, 7, 7, '#bd9454')
        oval(g, 321, 15, 4, 4, '#593322')
        path(g, 'M315 34 L321 28 327 34', '#efcf93', 1.8)
      }),
    )
  }
  function notePose(p) {
    let a = smooth(p / 0.49),
      b = smooth((p - 0.35) / 0.65)
    return [mix(162, 0, b), mix(376 - 92 * a, 236, b), mix(0.596, 1.24, b), mix(-0.073, -0.034, b)]
  }
  function loose(g, p) {
    let [x, y, k, a] = notePose(p)
    g.save()
    g.translate(x, y)
    g.rotate(a)
    g.scale(k, k)
    shade(g, 5 + 10 * p, 1, 3 + 7 * p, '#2c160b74')
    stamp(g, slip(), -180, -111)
    g.restore()
  }
  function ticket(g) {
    g.save()
    g.translate(32, 365)
    g.rotate(0.022)
    shade(g, 3, 0, -1.6, '#411f0c80')
    stamp(g, pocket(), 0, 0)
    g.restore()
  }
  function paper(n, bare = false) {
    return keep('p' + n + bare, () =>
      art(W, H, (g) => {
        stock(g, n)
        write(g, n)
        if (n % 2 === 0) maritime(g, n)
        else if (n === 1) flower(g)
        else if (n !== 3 || !hasNote) endmark(g)
        else if (!bare) {
          loose(g, 0)
          ticket(g)
        }
        if (n % 2 === 0) {
          path(g, 'M2 454 Q5 470 21 474 Q9 470 2 454', '#88572240', 0, true)
        } else if (n !== 5) {
          path(g, 'M319 453 Q316 469 299 475 Q310 470 319 453', '#88572242', 0, true)
        }
      }),
    )
  }
  function inside() {
    return keep('inside', () =>
      art(C, D, (g) => {
        stamp(g, board(true), 0, 0)
        stamp(g, paper(0), C - W, 9)
      }),
    )
  }
  /* Page solver. In crease coordinates q is normal to the fold. A strip follows
   Q=a+R sin((q-a)/R), Z=R(1-cos((q-a)/R)) between the two tangent planes.
   Inverse sample both halves, with a bowed neutral line varying along the leaf.
   All rasters below are scratch surfaces shared only during a synchronous paint. */
  let pool
  function buffers(r) {
    if (pool && pool.r === r) return pool
    let w = Math.ceil(900 * r),
      h = Math.ceil(630 * r)
    let get = (x = w, y = h) => bitmap(x, y).getContext('2d')
    return (pool = { r, w, h, A: get(), B: get(), T: get(), S: get(Math.ceil(w / 3), Math.ceil(h / 3)) })
  }
  function curl(g, front, back, w, h, dir, p, top, dy, r, stiff) {
    const run = 2 * w * p,
      auto = 0.46 * (1 - p) ** 1.35,
      lean = limit(
        (dy + auto * 68) / (run + 68) + auto * 0.43,
        0.012,
        Math.min(1.3, 0.78 * Math.sqrt((1 - p) / Math.max(0.0001, p))),
      ),
      ang = (top ? -1 : 1) * Math.atan(lean),
      s = Math.sin(ang),
      c = Math.cos(ang),
      qf = w * c - run / (2 * c),
      y0 = top ? 0 : h
    const radius = Math.max(0, Math.min((stiff ? 60 : 49) * Math.sin(PI * p) ** 0.66, qf * 0.61, (run * 0.31) / c))
    const { w: bw, h: bh, A, B, T, S } = buffers(r),
      ox = Math.round(537 * r),
      oy = top ? 8 : bh - 8,
      f = Math.round(ox + qf * r),
      a = Math.round(ox + (qf - (PI * radius) / 2) * r),
      b = 2 * f - a,
      rr = ((f - a) * 2) / PI,
      edge = Math.round(rr),
      lift = radius / 49
    const rows = [],
      span = c * h * r,
      tip = Math.abs(s) * w * r,
      amp = (stiff ? 0.105 : 0.235) * radius * r
    for (let y = 0; y < bh;) {
      let v = Math.abs(y - oy),
        t = limit((v - tip) / span),
        d = Math.round(amp * Math.sin(PI * t) ** 2),
        last = rows[rows.length - 1],
        dh = Math.min(2, bh - y)
      if (last && last[2] === d) last[1] += dh
      else rows.push([y, dh, d])
      y += dh
    }
    function bow(from, sign) {
      B.clearRect(0, 0, bw, bh)
      for (let [y, dh, d] of rows) B.drawImage(from.canvas, 0, y, bw, dh, sign * d, y, bw, dh)
    }
    T.clearRect(0, 0, bw, bh)
    function face(pic, reverse) {
      let flip = (dir === -1) !== reverse
      A.clearRect(0, 0, bw, bh)
      A.save()
      A.translate(ox, oy)
      A.scale(r, r)
      A.rotate(-ang)
      if (flip) A.scale(-1, 1)
      stamp(A, pic, flip ? -w : 0, -y0, w, h)
      A.restore()
      bow(A, -1)
      if (rr > 0.5) {
        B.save()
        B.globalCompositeOperation = 'source-atop'
        let paint = reverse
          ? grad(
              B,
              f,
              0,
              b + rr * 0.76,
              0,
              '#58371828',
              [0.12, '#fff8d89e'],
              [0.29, '#fff1cb51'],
              [0.5, '#8c5d3017'],
              [0.7, '#53371a22'],
              '#52381400',
            )
          : grad(B, a - rr * 0.48, 0, f, 0, '#4a310e00', [0.34, '#55391b0e'], [0.63, '#59381946'], '#2917078c')
        rect(B, 0, 0, bw, bh, paint)
        B.restore()
      }
      if (reverse) {
        T.save()
        T.translate(2 * f, 0)
        T.scale(-1, 1)
      }
      if (!reverse) T.drawImage(B.canvas, 0, 0, a, bh, 0, 0, a, bh)
      else T.drawImage(B.canvas, b, 0, bw - b, bh, b, 0, bw - b, bh)
      if (edge > 0) {
        let old = 0
        for (let i = 0; i < edge; i++) {
          let end = rr * Math.asin(Math.min(1, (i + 1) / edge)),
            len = end - old
          T.drawImage(B.canvas, reverse ? b - end : a + old, 0, len, bh, reverse ? b - i - 1 : a + i, 0, 1, bh)
          old = end
        }
      }
      if (reverse) T.restore()
    }
    face(front, false)
    face(back, true)
    bow(T, 1)
    g.save()
    g.scale(dir, 1)
    g.translate(0, y0)
    /* Contact band on the newly exposed paper, moving with the tangent. */
    if (lift > 0.01) {
      g.save()
      g.beginPath()
      g.rect(0, -y0, w, h)
      g.clip()
      g.rotate(ang)
      let k = (a + edge - ox) / r
      g.globalAlpha = limit(lift * 1.7)
      rect(
        g,
        k - 12,
        -700,
        45 + radius * 0.66,
        1400,
        grad(
          g,
          k - 12,
          0,
          k + 33 + radius * 0.66,
          0,
          '#2d160000',
          [0.23, '#34190765'],
          [0.58, '#60361a1c'],
          '#5d321100',
        ),
      )
      g.restore()
    }
    g.rotate(ang)
    g.translate(-ox / r, -oy / r)
    let sw = S.canvas.width,
      sh = S.canvas.height
    S.clearRect(0, 0, sw, sh)
    S.drawImage(B.canvas, 0, 0, sw, sh)
    S.globalCompositeOperation = 'source-in'
    rect(S, 0, 0, sw, sh, '#281707')
    S.globalCompositeOperation = 'source-over'
    g.save()
    g.globalAlpha = 0.22 + 0.14 * limit(lift)
    shade(g, 3 + lift * 14, dir * 2 - lift * 4, 2 + lift * 6, '#170904db')
    g.drawImage(S.canvas, 0, 0, bw / r, bh / r)
    g.restore()
    g.drawImage(B.canvas, 0, 0, bw / r, bh / r)
    g.restore()
  }
  const css = `
:host{display:block;max-width:720px;margin:0 auto;color:var(--diary-ink,inherit);font:15px/1.45 ${song};isolation:isolate;letter-spacing:normal;text-align:left;direction:ltr;-webkit-text-size-adjust:100%}
*,*::before,*::after{box-sizing:border-box}figure{margin:0;padding:0 0 12px;position:relative;outline:none}figure:focus-visible{outline:1px dotted currentColor;outline-offset:-2px;border-radius:5px}
.stage{position:relative;width:100%;aspect-ratio:736/590;overflow:hidden;touch-action:auto}canvas{position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none}
.plane{position:absolute;left:0;top:0;width:736px;height:590px;transform-origin:0 0;pointer-events:none}.words,.hits{position:absolute;inset:0;pointer-events:none}
.copy{position:absolute;pointer-events:auto;cursor:text;color:transparent;-webkit-text-fill-color:transparent;white-space:pre;user-select:text;-webkit-user-select:text;font-family:${hand};line-height:1.22;margin:0;padding:0}.copy::selection{background:#66867a57;color:transparent}.noteCopy{position:absolute;transform-origin:center}
button{appearance:none;-webkit-appearance:none;color:inherit;background:none;font:inherit;letter-spacing:inherit;border:0;margin:0;padding:0;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
button:focus-visible{outline:1.5px dashed currentColor;outline-offset:1px;border-radius:4px}.hit{position:absolute;pointer-events:auto;touch-action:pan-y pinch-zoom;cursor:grab;outline-offset:-6px}.hit:active{cursor:grabbing}.hit:focus-visible{outline:2px solid #bc934e;outline-offset:-5px;border-radius:9px}.hit.note{touch-action:none;cursor:ns-resize}.moving .words{visibility:hidden}.moving .hit{cursor:grabbing}
nav{display:flex;max-width:510px;align-items:center;justify-content:space-evenly;margin:-3px auto 0;padding:0 6px;min-height:44px;gap:4px;font-size:14px;letter-spacing:.09em;user-select:none;-webkit-user-select:none}nav button{min-height:44px;padding:4px 9px;display:flex;align-items:center;justify-content:center;gap:9px;white-space:nowrap}nav button:hover{text-decoration:underline;text-underline-offset:5px}nav svg{height:12px;width:22px;fill:none;stroke:currentColor;stroke-width:1.1}nav .small{font:italic 13px ${roman};letter-spacing:.15em;opacity:.63}.hint{font-size:12px;opacity:.68;letter-spacing:.08em}.between{opacity:.5}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(max-width:400px){nav{font-size:13px;gap:0}nav button{padding:4px 6px;gap:6px}nav svg{width:17px}}@media(forced-colors:active){.copy{forced-color-adjust:none}.copy::selection{background:#86bef88c}}
`
  const arrow = (prev = false) =>
    `<svg viewBox="0 0 24 12" aria-hidden="true"><path ${prev ? 'transform="translate(24 0) scale(-1 1)"' : ''} d="M1 6H22 M16 1L22 6 16 11"/></svg>`
  class MistDiary {
    constructor() {
      let root = host.attachShadow({ mode: 'open' })
      root.innerHTML = `<style>${css}</style><figure lang="zh-CN" tabindex="0" aria-label="雾港私人日记，私人手记" aria-describedby="help"><div class="stage"><canvas aria-hidden="true"></canvas><div class="plane"><div class="words"></div><div class="hits"></div></div></div><nav aria-label="手记操作"></nav><span class="sr" id="help">拖动外侧上下页角或用左右方向键翻页。按 Home 或 Escape 合书。夹页处可按 N 抽出便笺，再按一次放回。</span><span class="sr" aria-live="polite" aria-atomic="true"></span></figure>`
      const $ = (s) => root.querySelector(s)
      this.fig = $('figure')
      this.stage = $('.stage')
      this.plane = $('.plane')
      this.words = $('.words')
      this.hits = $('.hits')
      this.nav = $('nav')
      this.live = $('[aria-live]')
      this.cv = $('canvas')
      this.g = this.cv.getContext('2d')
      this.rest = createRestLayer(prepared, 'cover', this.g)
      this.index = progress.get() === 'open' ? 1 : limit(parseInt(progress.get()) || 0, 0, spreads)
      this.out = hasNote && this.index === 2 && progress.get() === '2-note'
      this.fold = null
      this.drag = null
      this.frame = 0
      this.reduce = motionPreference()
      this.ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.fit()) : null
      this.resize = () => this.fit()
      this.hits.addEventListener('pointerdown', (e) => this.start(e))
      this.hits.addEventListener('pointermove', (e) => this.move(e))
      this.hits.addEventListener('pointerup', (e) => this.stop(e, false))
      for (let type of ['pointercancel', 'lostpointercapture'])
        this.hits.addEventListener(type, (e) => this.stop(e, true))
      this.hits.addEventListener('click', (e) => {
        if (e.detail === 0 && e.target.dataset.act) this.command(e.target.dataset.act)
      })
      this.hits.addEventListener('dragstart', (e) => e.preventDefault())
      this.nav.addEventListener('click', (e) => {
        let el = e.target.closest('button')
        if (el) this.command(el.dataset.act)
      })
      this.fig.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return
        let a = {
          ArrowLeft: 'prev',
          ArrowRight: 'next',
          Home: 'close',
          Escape: this.out ? 'note' : 'close',
          n: 'note',
          N: 'note',
        }[e.key]
        if (e.target === this.fig && (e.key === 'Enter' || e.key === ' '))
          a = this.out ? 'note' : this.index === spreads ? 'close' : 'next'
        if (!a || (a === 'note' && (!hasNote || this.index !== 2))) return
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) this.command(a)
      })
    }
    connectedCallback() {
      this.ro?.observe(this.stage)
      window.addEventListener('resize', this.resize)
      this.fit()
      this.sync()
      if (block.image?.src) {
        loadTextureImage(block.image.src).then(img => {
          if (!img || this.disposed) return
          customTexture = img
          cache.delete('cover')
          this.rest.invalidate()
          this.paint()
        })
      }
    }
    disconnectedCallback() {
      this.disposed = true
      this.rest.invalidate()
      this.ro?.disconnect()
      window.removeEventListener('resize', this.resize)
      frames.cancelAnimationFrame(this.frame)
      this.frame = 0
      this.drag = this.fold = null
      this.fig.classList.remove('moving')
    }
    fit() {
      const width = this.stage.getBoundingClientRect().width
      if (!width) return
      this.unit = width / VW
      this.plane.style.transform = `scale(${this.unit})`
      let r = limit(this.unit * (window.devicePixelRatio || 1), 1, 2)
      this.r = r
      let w = Math.round(VW * r),
        h = Math.round(VH * r)
      if (this.cv.width !== w || this.cv.height !== h) {
        this.rest.invalidate()
        this.cv.width = w
        this.cv.height = h
      }
      this.paint()
    }
    paint() {
      if (!this.fold && !this.index && this.r) return this.rest.paint(() => this.draw())
      this.rest.invalidate()
      this.draw()
    }
    draw() {
      let g = this.g
      if (!this.r) return
      let i = this.index,
        f = this.fold,
        leaf = f && f.act !== 'note',
        binding = leaf && (i === 0 || f.to === 0),
        open = binding ? (i === 0 ? f.p : 1 - f.p) : i === 0 ? 0 : 1,
        z = mix(1.095, 1, open),
        dx = mix((C * 1.095) / 2, -C, open) / z - C * (1 - 2 * open)
      g.setTransform(this.cv.width / VW, 0, 0, this.cv.height / VH, 0, 0)
      g.clearRect(0, 0, VW, VH)
      g.save()
      g.translate(X, VH / 2)
      g.scale(z, z)
      g.translate(dx, -H / 2)
      let dir = leaf ? Math.sign(f.to - i) : 1,
        rr = this.r > 1.45 ? 1.65 : 1.25
      function base(left) {
        let x = left ? -C : 0
        g.save()
        shade(g, 15, 2, 10, '#27190457')
        stamp(g, board(left), x, -9)
        g.restore()
        g.save()
        shade(g, 3, 0.5, 3, '#2b1706a1')
        stamp(g, board(left), x, -9)
        g.restore()
      }
      if (!binding && i > 0) base(true)
      base(false)
      if (open > 0.03) {
        g.save()
        g.globalAlpha = smooth(open * 3)
        g.translate(28, H + 5)
        g.rotate(-0.065)
        shade(g, 2, 1, 1, '#32150666')
        path(g, 'M0 -10 H15 V31 L7.5 24 0 31Z', grad(g, 0, 0, 15, 0, '#512324', '#983e36', '#67232a'), 0, true)
        for (let j = 1; j < 15; j += 3) line(g, j, 1, j, 24, '#cc786043', 0.55)
        g.restore()
      }
      if (binding || !i) {
        stamp(g, paper(1), 0, 0)
        if (binding) {
          g.save()
          g.translate(0, -9)
          curl(
            g,
            dir > 0 ? cover() : inside(),
            dir > 0 ? inside() : cover(),
            C,
            D,
            dir,
            f.p,
            f.top,
            f.dy,
            rr,
            true,
          )
          g.restore()
        } else stamp(g, cover(), 0, -9)
      } else if (leaf) {
        let low = Math.min(i, f.to),
          high = low + 1
        stamp(g, paper(2 * low - 2), -W, 0)
        stamp(g, paper(2 * high - 1), 0, 0)
        let right = paper(2 * low - 1),
          left = paper(2 * high - 2)
        curl(g, dir > 0 ? right : left, dir > 0 ? left : right, W, H, dir, f.p, f.top, f.dy, rr, false)
      } else {
        stamp(g, paper(2 * i - 2), -W, 0)
        if (hasNote && i === 2 && (this.out || f)) {
          let p = f ? f.p : 1
          stamp(g, paper(3, true), 0, 0)
          if (p < 0.47) {
            loose(g, p)
            ticket(g)
          } else {
            ticket(g)
            loose(g, p)
          }
        } else stamp(g, paper(i * 2 - 1), 0, 0)
      }
      g.restore()
    }
    sync() {
      let i = this.index,
        keepFocus = host.shadowRoot.activeElement,
        refocus = keepFocus && (this.nav.contains(keepFocus) || this.hits.contains(keepFocus))
      this.words.replaceChildren()
      this.hits.replaceChildren()
      this.fig.classList.remove('moving')
      let small = this.unit < 0.65
      const copy = (el, t, x, y, size, step = 0, cross = false) => {
        let span = document.createElement(cross ? 's' : 'span')
        span.className = 'copy'
        span.textContent = t
        span.style.cssText = `left:${x}px;top:${y - size * 0.97}px;font-size:${size}px;letter-spacing:${step ? step - size : 0}px;`
        el.append(span)
      }
      const hit = (a, desc, x, y, w, h, top = false) => {
        let b = document.createElement('button')
        b.type = 'button'
        b.className = 'hit' + (a === 'note' ? ' note' : '')
        b.setAttribute('aria-label', desc)
        b.dataset.act = a
        b.dataset.top = top ? '1' : '0'
        b.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`
        if (top) b.tabIndex = -1
        this.hits.append(b)
      }
      const btn = (a, s, l = '') =>
        `<button type="button" data-act="${a}" ${l ? 'aria-label="' + l + '"' : ''}>${s}</button>`
      let nav = '',
        status = ''
      if (!i) {
        let w = C * 1.095,
          h = D * 1.095
        hit('next', '翻开私人手记', X - w / 2, (VH - h) / 2, w, h)
        nav = btn(
          'next',
          `<span class="hint">轻点封面或向左拖动书角</span><span class="between">·</span>翻开手记 ${arrow()}`,
          '翻开手记',
        )
        status = '封面，私人手记'
      } else if (this.out) {
        let [x, y, k, a] = notePose(1),
          el = document.createElement('div')
        el.className = 'noteCopy'
        el.style.cssText = `left:${X + x - 180}px;top:${Y + y - 111}px;width:360px;height:222px;transform:rotate(${a}rad) scale(${k})`
        for (let [t, u, v] of noteRows) copy(el, t, u, v, 25)
        this.words.append(el)
        hit('note', '向下拖动或点击夹回便笺', X + 144, Y + 93, 70, 77)
        nav = btn('note', '把便笺夹回去　↓')
        status = '夹藏的便笺，已抽出'
      } else {
        for (let side = 0; side < 2; side++) {
          let n = (i - 1) * 2 + side,
            block = document.createElement('section')
          block.setAttribute('aria-label', `第${n + 1}页`)
          textLines(n).forEach(([t, x, y, sz, step], j) =>
            copy(block, t, X + (side ? 0 : -W) + x, Y + y, sz, step, pages[n][3] === j - 2),
          )
          this.words.append(block)
        }
        for (let dir of [-1, 1]) {
          if (dir === 1 && i === spreads) continue
          let w = small ? 83 : 65,
            x = X + (dir === 1 ? W - w : -W) - 9 * (dir === 1 ? -1 : 1)
          for (let top of [true, false])
            hit(
              dir > 0 ? 'next' : 'prev',
              dir > 0 ? '向左拖动翻到下一页' : i === 1 ? '向右拖动合书' : '向右拖动翻到上一页',
              x,
              Y + (top ? -9 : H - 87),
              w + 5,
              top ? 47 : 96,
              top,
            )
        }
        if (hasNote && i === 2) hit('note', '从船票中抽出便笺', X + 45, Y + 298, 234, 73)
        nav =
          btn('prev', arrow(true) + (i === 1 ? '合书' : '前页')) +
          (hasNote && i === 2
            ? btn('note', '抽出便笺')
            : `<span class="small">0${i} &nbsp; / &nbsp; ${spreads}</span>`) +
          (i === spreads ? btn('close', '合书 ' + arrow()) : btn('next', '次页 ' + arrow()))
        status =
          pages[(i - 1) * 2][0] + `，第${i}组跨页，共${spreads}组` + (hasNote && i === 2 ? '，票根后夹着便笺' : '')
      }
      this.nav.innerHTML = nav
      this.live.textContent = status
      if (refocus) this.fig.focus({ preventScroll: true })
    }
    make(act, top = false) {
      if (this.out && act !== 'note') return null
      if (act === 'note') return hasNote && this.index === 2 ? { act, p: this.out ? 1 : 0, to: this.index } : null
      let to = this.index + (act === 'next' ? 1 : -1)
      if (to < 0 || to > spreads) return null
      return { act, to, p: 0, dy: 0, top, chain: act === 'close' }
    }
    command(act) {
      if (this.fold || this.drag) return
      let f = this.make(act)
      if (!f) return
      this.fold = f
      this.fig.classList.add('moving')
      this.settle(act === 'note' && this.out ? 0 : 1, 0)
    }
    start(e) {
      if (!e.isPrimary || e.button !== 0 || this.fold || this.drag) return
      let el = e.target.closest('button')
      if (!el) return
      let f = this.make(
        el.dataset.act,
        this.index === 0
          ? e.clientY < this.stage.getBoundingClientRect().top + this.stage.clientHeight / 2
          : el.dataset.top === '1',
      )
      if (!f) return
      let t = performance.now()
      this.drag = {
        f,
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        last: t,
        v: 0,
        active: false,
        unit: this.unit || 1,
      }
      el.setPointerCapture(e.pointerId)
    }
    move(e) {
      let d = this.drag
      if (!d || d.id !== e.pointerId) return
      let x = e.clientX - d.x,
        y = e.clientY - d.y,
        f = d.f,
        note = f.act === 'note'
      if (!d.active) {
        if (Math.abs(note ? y : x) < 4) return
        if (!note && e.pointerType === 'touch' && Math.abs(y) > 1.6 * Math.abs(x)) return
        d.active = true
        this.fold = f
        this.fig.classList.add('moving')
      }
      let range = !this.index || !f.to ? C * (1 + 1.095 / 2) : 2 * W,
        p = note
          ? limit((this.out ? 1 : 0) - y / d.unit / 220)
          : limit((-Math.sign(f.to - this.index) * x) / d.unit / range),
        t = performance.now(),
        dt = t - d.last
      if (dt > 0) d.v = mix(d.v, (p - f.p) / Math.max(8, dt), 0.62)
      d.last = t
      f.p = p
      f.dy = limit((f.top ? y : -y) / d.unit, -14, 185)
      if (!this.frame)
        this.frame = frames.requestAnimationFrame(() => {
          this.frame = 0
          this.paint()
        })
    }
    stop(e, cancel) {
      let d = this.drag
      if (!d || d.id !== e.pointerId) return
      this.drag = null
      let f = d.f,
        note = f.act === 'note',
        from = note && this.out ? 1 : 0
      if (!d.active) {
        if (cancel || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 11) return
        this.fold = f
        this.fig.classList.add('moving')
        this.settle(1 - from, 0)
        return
      }
      let v = performance.now() - d.last < 95 ? limit(d.v, -0.004, 0.004) : 0,
        go = (f.p - from + v * 125) * (from ? -1 : 1) > 0.38
      this.settle(cancel ? from : go ? 1 - from : from, v)
    }
    settle(target, v) {
      frames.cancelAnimationFrame(this.frame)
      this.frame = 0
      let f = this.fold,
        start = f.p,
        diff = target - start,
        note = f.act === 'note',
        ms = (note ? 445 : f.chain ? 355 : 580) * Math.sqrt(Math.abs(diff)),
        t0 = performance.now(),
        slope = diff ? limit((v * ms) / diff, 0, 2.85) : 0
      const finish = () => {
        if (note) this.out = !!target
        else if (target) this.index = f.to
        this.fold = null
        this.frame = 0
        if (f.chain && target && this.index > 0) {
          if (this.reduce.matches) this.index = 0
          else {
            this.command('close')
            return
          }
        }
        progress.set(this.out ? '2-note' : this.index ? String(this.index) : '')
        this.paint()
        this.sync()
      }
      if (this.reduce.matches || ms < 35) {
        finish()
        return
      }
      const tick = (t) => {
        let u = limit((t - t0) / ms)
        if (u >= 1 || this.reduce.matches) {
          finish()
          return
        }
        f.p = start + diff * (smooth(u) + slope * u * (1 - u) * (1 - u))
        this.paint()
        this.frame = frames.requestAnimationFrame(tick)
      }
      this.frame = frames.requestAnimationFrame(tick)
    }
  }
  if (!host) {
    // 皮革、纸浆和无字装帧是最耗时的部分。正文页按翻阅顺序在客户端实时生成。
    cover()
    board(true)
    board(false)
    inside()
    return Object.fromEntries(cache)
  }
  if (prepared) {
    for (const [key, image] of Object.entries(prepared)) {
      if (key === 'cover') baseCover = image
      else cache.set(key, image)
    }
  }
  return new MistDiary()
}
