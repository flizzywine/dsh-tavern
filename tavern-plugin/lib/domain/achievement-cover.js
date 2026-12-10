import { createFileResourceStore } from './file-resources.js'
import { runMediaEncoder } from '../../packages/dsh-asset-library/lib/pack-v2/media-encoder.js'

const MAX_COVER_BYTES = 150_000
const COVER_ENCODE_TIMEOUT_MS = 30_000

/**
 * The same bounded thumbnail is used for unlock notifications and the library.
 * Encoding runs in the isolated media encoder process so the host never loads a second sharp/libvips DLL.
 */
export function createAchievementCoverReader(dataRoot) {
  const resources = createFileResourceStore({ dataRoot })
  return async cardPath => {
    if (!cardPath) return undefined
    try {
      const cover = await resources.cardImagePreview(cardPath)
      if (!cover) return undefined
      const bytes = await runMediaEncoder(['cover', 480, 720, 82], await cover.read(), COVER_ENCODE_TIMEOUT_MS)
      if (bytes.length <= MAX_COVER_BYTES) return 'data:image/webp;base64,' + bytes.toString('base64')
    } catch {
      return undefined
    }
  }
}
