import { randomBytes } from 'node:crypto'
export { entryRandom } from './worldbook-random-sequence.js'

export function hasWorldbookRandom(content) {
  return /\{\{\s*(?:random|roll|pick)\b|\bMath\s*(?:\.\s*random|\[\s*['"]random['"]\s*\])/i.test(String(content || ''))
}

export function worldbookRandomState(chat, turn, now = Date.now()) {
  if (chat.worldBookRandomState?.turn === turn) {
    return chat.worldBookRandomState.now === undefined
      ? { ...chat.worldBookRandomState, now }
      : chat.worldBookRandomState
  }
  return { turn, seed: randomBytes(16).toString('hex'), now }
}
