import { allocateFigureColor } from '../../packages/dsh-asset-library/lib/asset-packs/figure.js'
import { bubbleCharacter, parseBubbles } from '../../src/client/bubble-line.cjs'

// A speaker without a colour of its own (a card figure with neither 形象色 nor a colour sampled from its image, or a speaker
// the card does not list) gets one automatic colour, kept per chat and chosen apart from the colours already in use. The
// bubble, the stage nameplate and the backlog read it through bubbleColor by the same key: the card character's alias,
// else the speaker's own. Returns the chat's next colour map, or null when nothing new was assigned.
export function assignSpeakerColors(config, saved, text) {
  return assignSpeakerColorsForLines(config, saved, parseBubbles(text).filter(row => row.kind === 'bubble'))
}

export function assignSpeakerColorsForLines(config, saved, speakers) {
  const colors = new Map(Object.entries(saved || {}))
  const used = [...config.characters.map(row => row.color), ...colors.values()]
  let changed = false
  for (const speaker of speakers) {
    if (!speaker.alias || !speaker.name) continue
    const character = bubbleCharacter(config, speaker)
    const key = character ? character.alias : speaker.alias
    if (key === '__proto__' || character?.color || colors.has(key)) continue
    const color = allocateFigureColor(used)
    colors.set(key, color)
    used.push(color)
    changed = true
  }
  return changed ? Object.fromEntries(colors) : null
}

// Both the commit and the display request allocate against the latest saved header.
// Neither adds a competing change to the foreground turn's in-flight draft.
export function createSpeakerColorWriter({updateHeader, readConfig}) {
  return async (chat, speakers) => {
    if (!chat?.cardPath || !speakers.length) return []
    const config = await readConfig(chat.cardPath)
    const saved = await updateHeader(chat.id, ['cardPath', 'temporarySpeakerColors'], head => {
      if (head.cardPath !== chat.cardPath) return
      const colors = assignSpeakerColorsForLines(config, head.temporarySpeakerColors, speakers)
      if (colors) return {temporarySpeakerColors:colors}
    }, {source:'stage.speaker-colors',touchUpdatedAt:false})
    if (saved?.cardPath !== chat.cardPath) return []
    const colors = saved.temporarySpeakerColors
    return speakers.map(speaker => {
      const figure = bubbleCharacter(config, speaker), key = figure?.alias ?? speaker.alias
      return figure?.color || (colors && Object.hasOwn(colors, key) ? colors[key] : null)
    })
  }
}
