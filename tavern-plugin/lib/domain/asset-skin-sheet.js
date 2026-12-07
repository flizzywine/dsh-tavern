// The exact stage-skin art sheet layout text, written into the generation prompt.
export function skinSheetLayoutText(sheet) {
  if (!sheet) return ''
  const [width, height] = sheet.canvas
  const ground = sheet.background === 'opaque'
    ? 'Background: the whole canvas is one opaque painting edge to edge; no transparency, border or frame.'
    : 'Background: fully transparent (alpha 0) everywhere outside the components. Glows and soft shadows fade into transparency, never onto a backdrop colour; no checkerboard, floor, cast-shadow plate, vignette or sheet background.'
  const cells = sheet.cells.map((cell, i) => {
    const [x, y, w, h] = cell.rect
    return `${i + 1}. "${cell.id}" in cell x ${x}-${x + w - 1}, y ${y}-${y + h - 1} (${w}x${h} px): ${cell.note.trim()}`
  })
  return [
    `Canvas: exactly ${width}x${height} px. ${ground}`,
    sheet.background === 'opaque' ? 'Composition:' : `Components: ${sheet.cells.length}, one per cell, each drawn whole and centred in its own cell with clear transparent space all round; no component touches another, crosses its cell's edge or is cropped by it.`,
    ...cells,
  ].join('\n')
}
