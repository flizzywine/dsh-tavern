export const DEFAULT_IMAGE_CONCURRENCY = 2
export const MAX_IMAGE_CONCURRENCY = 100
export const MAX_CARD_IMAGE_BATCH = 100
export const MAX_PLANNER_IMAGE_COUNT = 100

export function normalizeImageConcurrency(value) {
  return Math.max(1, Math.min(MAX_IMAGE_CONCURRENCY, Math.trunc(Number(value)) || DEFAULT_IMAGE_CONCURRENCY))
}

export function normalizePlannerImageCount(value) {
  return Math.max(1, Math.min(MAX_PLANNER_IMAGE_COUNT, Math.trunc(Number(value) || 3)))
}

export function normalizePlannedImageLayout(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).some(key => !['align', 'width', 'wrap'].includes(key))) return null
  const { align, width, wrap } = value
  if (!['left', 'center', 'right'].includes(align) || !Number.isInteger(width) || width < 18 || width > 100) return null
  if (wrap === undefined) return { align, width }
  if (wrap === 'auto' || wrap === 'none' || wrap === (align === 'center' ? 'both' : 'side')) return { align, width, wrap }
  return { align, width, wrap: 'none' }
}

export function normalizeStoryResolution(value) {
  const match = /^(\d{2,4})\s*[x×]\s*(\d{2,4})$/i.exec(String(value ?? '').trim())
  if (!match) return ''
  const width = Number(match[1]), height = Number(match[2])
  return width >= 64 && width <= 8192 && height >= 64 && height <= 8192 ? width + 'x' + height : ''
}

export function normalizeWrapTextScale(value) {
  return Math.min(130, Math.max(80, Math.round(Number(value) || 100)))
}

export function normalizeInlineImageOffset(value) {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : 50
}
