import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

export const TAVERN_CLIENT_ASSET_PREFIX = '/api/dsh-tavern/client-assets/'
// the gal stage's UI cues (ui-sfx.js UI_SFX_CUES), a few KB each.
export const TAVERN_UI_SFX_CUES = Object.freeze(['open', 'close', 'move', 'confirm', 'cancel', 'toggle', 'choice'])

const assets = Object.freeze({
  'tavern.css': Object.freeze({
    url: new URL('../client-assets/tavern.css', import.meta.url),
    mediaType: 'text/css; charset=utf-8'
  }),
  ...Object.fromEntries(['rain', 'fire', 'snow', 'lake'].map(scene => ['story-loading/' + scene + '.webp', Object.freeze({
    url: new URL('../client-assets/story-loading/' + scene + '.webp', import.meta.url),
    mediaType: 'image/webp'
  })])),
  ...Object.fromEntries(['watch', 'dial', 'diary', 'map', 'seal', 'scroll'].map(name => ['paper/art-' + name + '.webp', Object.freeze({
    url: new URL('../paper-theater/art-' + name + '.webp', import.meta.url),
    mediaType: 'image/webp'
  })])),
  ...Object.fromEntries(['major', 'wands', 'cups', 'swords', 'pentacles'].flatMap(suit => {
    const major = suit === 'major'
    return Array.from({ length: major ? 22 : 14 }, (_, i) => {
      const name = 'art-tarot-' + suit + '-' + String(major ? i : i + 1).padStart(2, '0') + '.webp'
      return ['paper/' + name, Object.freeze({
        url: new URL('../../packages/dsh-tavern-paper-theater/assets/' + name, import.meta.url),
        mediaType: 'image/webp'
      })]
    })
  })),
  ...Object.fromEntries(TAVERN_UI_SFX_CUES.map(cue => ['ui-sfx/' + cue + '.ogg', Object.freeze({
    url: new URL('../client-assets/ui-sfx/' + cue + '.ogg', import.meta.url),
    mediaType: 'audio/ogg'
  })]))
})

const staticCache = new Map()

function buildAssetEntry(body, mediaType, stamp = '') {
  const etag = '"' + createHash('sha256').update(body).digest('hex').slice(0, 32) + '"'
  const compressible = body.length >= 1024 && /^(?:text\/|application\/javascript|application\/json)/i.test(mediaType)
  const gzip = compressible ? gzipSync(body, { level: 6 }) : null
  return Object.freeze({ body, mediaType, etag, gzip, stamp })
}

export async function readTavernClientAsset(pathname) {
  const value = String(pathname || '')
  if (!value.startsWith(TAVERN_CLIENT_ASSET_PREFIX)) return undefined
  const name = value.slice(TAVERN_CLIENT_ASSET_PREFIX.length)
  const asset = Object.hasOwn(assets, name) ? assets[name] : undefined
  if (asset === undefined) return undefined
  let stamp = ''
  try {
    const info = await stat(asset.url)
    stamp = info.size + ':' + info.mtimeMs
  } catch {
    stamp = ''
  }
  const cached = staticCache.get(name)
  if (cached && stamp && cached.stamp === stamp) return cached
  const body = await readFile(asset.url)
  const entry = buildAssetEntry(body, asset.mediaType, stamp)
  if (stamp) staticCache.set(name, entry)
  return entry
}

// First-party executable chunks are registered by their owning plugin lifetime.
// Registrations name exact resources; a request never supplies a filesystem path.
export function createTavernClientAssets() {
  const registered = new Map()
  return Object.freeze({
    register(name, {read, mediaType}) {
      if (!/^[a-zA-Z0-9_-]+\.(?:mjs|js|css)$/.test(name) || Object.hasOwn(assets, name)) throw new Error('Invalid client asset name')
      if (registered.has(name)) throw new Error('Client asset already registered: ' + name)
      if (typeof read !== 'function' || !['text/javascript; charset=utf-8', 'text/css; charset=utf-8'].includes(mediaType)) throw new TypeError('Invalid client asset')
      const entry = {read, mediaType}
      registered.set(name, entry)
      return () => { if (registered.get(name) === entry) registered.delete(name) }
    },
    async read(pathname) {
      const value = String(pathname || '')
      if (!value.startsWith(TAVERN_CLIENT_ASSET_PREFIX)) return undefined
      const name = value.slice(TAVERN_CLIENT_ASSET_PREFIX.length)
      const entry = registered.get(name)
      if (!entry) return readTavernClientAsset(value)
      const body = await entry.read()
      if (registered.get(name) !== entry) return undefined
      return {body, mediaType:entry.mediaType}
    }
  })
}
