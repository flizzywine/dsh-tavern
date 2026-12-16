// A segment's speech input and the stage's voice look-ahead (voice-speech.cjs, included by voice.js) as one source, for
// fixtures that evaluate them beside their own stubs.
import { readFileSync } from 'node:fs'
export const voiceSpeechSource = readFileSync(new URL('../../tavern-plugin/src/client/voice-speech.cjs', import.meta.url), 'utf8')
