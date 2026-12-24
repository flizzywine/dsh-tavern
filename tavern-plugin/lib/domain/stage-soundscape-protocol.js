// Shared sound field contract for the director and runtime tag validation.
import { soundscapeTags } from '../../packages/dsh-presentation-protocol/src/stage-soundscape.cjs'

export function validateSoundTags(raw) {
  return soundscapeTags(raw)
}
