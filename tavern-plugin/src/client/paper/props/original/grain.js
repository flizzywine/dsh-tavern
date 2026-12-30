// 纸张噪声沿扫描线插值。相邻行复用两条水平采样，保留原来的种子顺序与双精度。
export function paperNoise(width, height, step, random) {
  const cols = Math.ceil(width / step) + 1
  const values = new Float32Array(cols * (Math.ceil(height / step) + 1))
  for (let i = 0; i < values.length; i++) values[i] = random() - 0.5
  let top = new Float64Array(width), bottom = new Float64Array(width)
  let row = -1
  function fill(target, index) {
    for (let x = 0; x < width; x++) {
      const u = x / step, left = Math.floor(u), i = index * cols + left
      target[x] = values[i] + (values[i + 1] - values[i]) * (u - left)
    }
  }
  return (line, y, weight) => {
    const v = y / step, index = Math.floor(v), f = v - index
    if (index !== row) {
      if (index === row + 1 && row >= 0) {
        const swap = top
        top = bottom
        bottom = swap
      } else fill(top, index)
      fill(bottom, index + 1)
      row = index
    }
    for (let x = 0; x < width; x++) line[x] += weight * (top[x] + (bottom[x] - top[x]) * f)
  }
}

// 每像素取连续两个随机值，局部保存 LCG 状态，行末交还原种子。
export function paperSpeckle(row, seed) {
  for (let i = 0; i < row.length; i++) {
    const a = (Math.imul(1664525, seed) + 1013904223) >>> 0
    seed = (Math.imul(1664525, a) + 1013904223) >>> 0
    row[i] = (a + seed) / 4294967296 - 1
  }
  return seed
}
