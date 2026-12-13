// An omitted field inherits the daily setting. An empty string explicitly clears it.
export function storyPresetFields(source) {
  return {
    ...(typeof source?.plannerExtra === 'string' ? { plannerExtra: source.plannerExtra } : {}),
    ...(typeof source?.styleId === 'string' ? { styleId: source.styleId.trim().slice(0, 120) } : {}),
  }
}

// Story generation, tryout and "save a copy" use the same live references.
// Replacing a book or a style must not edit the source preset.
export function composeStoryPreset(preset, overrides, fallbackFormat = 'auto') {
  if (!overrides) return preset
  const base = preset || { id: 'fallback', name: '默认预设' }
  const structure = base.structure || { format: fallbackFormat, blocks: [{ kind: 'scene', title: '场景', text: '' }] }
  const format = overrides.format || structure.format || 'auto'
  let blocks = structure.blocks.slice()
  const outputIndex = blocks.findIndex(block => block.kind === 'output')
  const hasBookChoice = Object.hasOwn(overrides, 'worldbookBookId')
  if (hasBookChoice || (overrides.format && outputIndex >= 0)) {
    const original = blocks[outputIndex]
    const output = original && original.enabled !== false
      ? { ...original, format } : { kind: 'output', title: '生成方式', text: '', format }
    if (hasBookChoice) {
      // null uses the preset's own text, '' follows the output format.
      if (overrides.worldbookBookId === null) delete output.worldbookBookId
      else output.worldbookBookId = overrides.worldbookBookId
      delete output.modes
    }
    if (outputIndex < 0) blocks.unshift(output)
    else blocks[outputIndex] = output
  }
  if (overrides.styleId && base.independent) {
    const isStoryStyle = block => block.kind === 'style' && block.enabled !== false && (!block.usage || block.usage === 'story')
    const at = blocks.findIndex(isStoryStyle)
    blocks = blocks.filter(block => !isStoryStyle(block))
    blocks.splice(at < 0 ? blocks.length : at, 0, { kind: 'style', title: '画风', text: '', styleId: overrides.styleId })
  }
  const fields = storyPresetFields(overrides)
  if (base.independent) delete fields.styleId
  return { ...base, ...fields, structure: { ...structure, format, blocks } }
}
