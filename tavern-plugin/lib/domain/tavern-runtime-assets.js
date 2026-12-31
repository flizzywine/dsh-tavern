import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { resolveTavernDataRoot } from './tavern-data.js'
import { fileURLToPath } from 'node:url'
import { validateRuntimeImport, publishRuntimeFile } from '../runtime-import.js'

export const TAVERN_RUNTIME_ASSET_PREFIX = '/api/dsh-tavern/vendor/runtime-assets/'

// Immutable Git commit carrying optional 3D/Stage/FontAwesome browser binaries omitted from runtime.zip.
const RUNTIME_ASSET_CDN_REVISION = 'ca8d69a318338438f12cf78139d5461d93ef5fe0'
const RUNTIME_ASSET_REPO_PATH = 'tavern-plugin/lib/vendor/runtime-assets'
export const ON_DEMAND_RUNTIME_ASSETS = Object.freeze({
  'three/build/three.core.js': Object.freeze({ bytes: 389591, sha256: 'c001a388abbe69583ddd66e9dc18098df55fa81d06bcc5a5722efb6c7f522dc8' }),
  'three/build/three.module.js': Object.freeze({ bytes: 369398, sha256: '7109121d79fe86499c544f226aea8f2aacdf3bf23a75ec40c4881aea8181f47c' }),
  'pixi/pixi.min.js': Object.freeze({ bytes: 460333, sha256: '403f2f2ee8145fa17f60c5c89403056efe2680e5096ec2762036486914ed19c5' }),
  'fontawesome/webfonts/fa-solid-900.woff2': Object.freeze({ bytes: 158220, sha256: 'aa75998623a391e61c6901794ace832e3ecdd288b56d608f21bea0411acc0b8e' }),
  'fontawesome/webfonts/fa-brands-400.woff2': Object.freeze({ bytes: 118684, sha256: 'd7236a19bf23cbb2027280e8f51dc99d6c45976a2ed60de73382b034b18a2b68' }),
  'fontawesome/webfonts/fa-regular-400.woff2': Object.freeze({ bytes: 25472, sha256: 'e3456d1283b9d75337a773dfd147bf908fd02c01b4bf48576d8603a69b13cbe5' }),
  'fontawesome/webfonts/fa-v4compatibility.woff2': Object.freeze({ bytes: 4796, sha256: '0ce9033c69dc714f5f45ef9bf17d55e4c46bcdfad6799a4e92b38e7781bf86bd' }),
})
// These optional browser runtimes are pinned to npm releases instead of this repo's Git tree.
export const PAPER_RUNTIME_ASSETS = Object.freeze({
  'paper/gsap-3.13.0.js': { npm:'gsap@3.13.0/dist/gsap.min.js', bytes:72435, sha256:'96c01b81f44a3290e2b4532f55e2c9534b2adc43273a19f3756b2cb41f0fd0b6' },
  'paper/rive-2.61.0.js': { npm:'@rive-app/canvas@2.61.0/rive.js', bytes:689067, sha256:'0abbea371f29e95a547579c8a6f7ce9afc59beb8ed610e5e5cadbccdd6e35f1a' },
  'paper/rive-2.61.0.wasm': { npm:'@rive-app/canvas@2.61.0/rive.wasm', bytes:2438421, sha256:'30febe1adfa6484c48b9e8a17c3c34e1da22109c8e3cfa0bd2b8aa6e073ccd32' },
})
export const DEFAULT_RUNTIME_ASSETS = Object.freeze({ ...ON_DEMAND_RUNTIME_ASSETS, ...PAPER_RUNTIME_ASSETS })
const inflightDownloads = new Map()

async function downloadVerifiedRuntimeAsset(relative, expected, fetchImpl, revision) {
  const suffix = `flizzywine/dsh-tavern@${revision}/${RUNTIME_ASSET_REPO_PATH}/${relative}`
  const urls = expected.npm ? [
    'https://cdn.jsdelivr.net/npm/' + expected.npm,
    'https://unpkg.com/' + expected.npm,
  ] : [
    `https://cdn.jsdelivr.net/gh/${suffix}`,
    `https://raw.githubusercontent.com/flizzywine/dsh-tavern/${revision}/${RUNTIME_ASSET_REPO_PATH}/${relative}`,
  ]
  for (const url of urls) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25_000)
    const deadline = new Promise((_resolve, reject) =>
      controller.signal.addEventListener('abort', () => reject(new Error('运行时资源下载超时')), { once: true }))
    deadline.catch(() => {})
    let reader
    try {
      const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error', credentials: 'omit' })
      if (!response.ok || response.redirected || (response.url && response.url !== url)) throw new Error('运行时资源源不可用')
      // CDNs compress these text assets (br/gzip), so Content-Length counts the encoded body while the reader yields decoded bytes.
      // Only enforce it on identity responses; the decoded size cap and SHA-256 check below stay authoritative.
      const contentLength = response.headers.get('content-length')
      if (!response.headers.get('content-encoding') && contentLength !== null && Number(contentLength) !== expected.bytes) throw new Error('运行时资源大小不匹配')
      reader = response.body.getReader()
      let size = 0
      const chunks = []
      while (true) {
        const { done, value } = await Promise.race([reader.read(), deadline])
        if (done) break
        size += value.byteLength
        if (size > expected.bytes) throw new Error('运行时资源超出预期大小')
        chunks.push(Buffer.from(value))
      }
      const body = Buffer.concat(chunks)
      const sha = createHash('sha256').update(body).digest('hex')
      if (body.length !== expected.bytes || sha !== expected.sha256) throw new Error('运行时资源校验失败')
      return body
    } catch {
      // Fall back to the second immutable mirror for the exact same commit.
    } finally {
      clearTimeout(timer)
      reader?.cancel().catch(() => {})
      controller.abort()
    }
  }
  throw new Error('运行时资源下载失败：' + relative)
}

async function readOnDemandRuntimeAsset(relative, expected, { dataRoot, fetchImpl = globalThis.fetch, revision = RUNTIME_ASSET_CDN_REVISION } = {}) {
  const cacheDir = dataRoot ? path.join(dataRoot, 'vendor-cache', 'runtime-assets') : ''
  const cacheFile = cacheDir ? path.join(cacheDir, expected.sha256) : ''
  if (cacheFile) {
    try {
      const cached = await readFile(cacheFile)
      const sha = createHash('sha256').update(cached).digest('hex')
      if (cached.length === expected.bytes && sha === expected.sha256) return cached
    } catch {}
  }
  if (typeof fetchImpl !== 'function') throw Object.assign(new Error('ENOENT: ' + relative), { code: 'ENOENT' })
  const key = `${revision}:${expected.sha256}`
  let pending = inflightDownloads.get(key)
  if (!pending) {
    pending = (async () => {
      const body = await downloadVerifiedRuntimeAsset(relative, expected, fetchImpl, revision)
      if (cacheFile) {
        try {
          await mkdir(cacheDir, { recursive: true })
          const tmp = `${cacheFile}.tmp-${process.pid}-${Date.now()}`
          await writeFile(tmp, body)
          await rename(tmp, cacheFile).catch(async () => { await unlink(tmp).catch(() => {}) })
        } catch {}
      }
      return body
    })().finally(() => inflightDownloads.delete(key))
    inflightDownloads.set(key, pending)
  }
  return pending
}

const assetRoot = new URL('../vendor/runtime-assets/', import.meta.url)
const mediaTypes = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ogg': 'audio/ogg', // built-in stage sound effects
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp' // galgame stage ornaments
})

/** Serve only packaged browser runtime files; arbitrary card assets use the separate remote cache. */
export function locateTavernRuntimeAsset(pathname, root = assetRoot) {
  const value = String(pathname || '')
  if (!value.startsWith(TAVERN_RUNTIME_ASSET_PREFIX)) return undefined
  const relative = decodeURIComponent(value.slice(TAVERN_RUNTIME_ASSET_PREFIX.length))
  if (!/^[a-zA-Z0-9@._/-]+$/.test(relative) || relative.split('/').some(segment => !segment || segment === '.' || segment === '..')) throw new Error('运行时资源路径无效')
  const extension = relative.slice(relative.lastIndexOf('.')).toLowerCase()
  const mediaType = mediaTypes[extension]
  if (!mediaType) throw new Error('不支持的运行时资源类型')
  return Object.freeze({ file: new URL(relative, root), mediaType })
}
// the Spine runtime is not redistributable, so public builds ship without it.
// Its presence is a capability (like the Cubism Core); Spine outfits then fall down the appearance ladder.
const spineTarget = new URL('spine/pixi-spine.js', assetRoot)
const exists = target => stat(target).then(info => info.isFile(), () => false)
const spineImportTarget = () => path.join(resolveTavernDataRoot(), 'runtime-imports/spine/pixi-spine.js')
export async function spineRuntimeAvailable(target) {
  return target ? exists(target) : await exists(spineTarget) || await exists(spineImportTarget())
}
export async function spineRuntimeStatus(target) {
  const installed = await spineRuntimeAvailable(target)
  return { installed, runtime: installed ? TAVERN_RUNTIME_ASSET_PREFIX + 'spine/pixi-spine.js' : '',
    downloadUrl: 'https://www.npmjs.com/package/pixi-spine/v/3.1.2',
    licenseUrl: 'https://esotericsoftware.com/spine-runtimes-license',
    purchaseUrl: 'https://esotericsoftware.com/spine-purchase',
    importSupported: true }
}
// Live2D likewise: Cubism Core is proprietary and the cubism4 display build embeds the Cubism Framework, so neither ships.
// The stage downloads both into <dataRoot>/live2d/core (dsh-tavern-stage lib/live2d); this route serves them.
export const LIVE2D_RUNTIME_FILES = Object.freeze({ core: 'live2d/live2dcubismcore.min.js', display: 'live2d/pixi-live2d-display-cubism4.min.js' })
export async function importSpineRuntime(input, target) {
  const body = validateRuntimeImport(input, { names: ['pixi-spine.umd.js', 'pixi-spine.js'],
    markers: ['PIXI.spine', 'SpineParser', 'TextureAtlas', 'SkeletonBinary', 'AnimationState', 'Spine'], label: 'pixi-spine UMD' })
  if (!await spineRuntimeAvailable(target)) {
    const destination = target || spineImportTarget()
    await publishRuntimeFile(destination instanceof URL ? fileURLToPath(destination) : destination, body)
  }
  return spineRuntimeStatus(target)
}
// Keep stable script URLs for old clients; private vendor files win, imports live only in data.
export async function resolveTavernRuntimeAsset(pathname, dataRoot = resolveTavernDataRoot(), vendorRoot = assetRoot) {
  const asset = locateTavernRuntimeAsset(pathname, vendorRoot)
  if (!asset) return asset
  const relative = pathname.slice(TAVERN_RUNTIME_ASSET_PREFIX.length)
  const imports = {
    'spine/pixi-spine.js': 'runtime-imports/spine/pixi-spine.js',
    [LIVE2D_RUNTIME_FILES.display]: 'live2d/core/pixi-live2d-display-cubism4.min.js',
    [LIVE2D_RUNTIME_FILES.core]: 'live2d/core/live2dcubismcore.min.js'
  }
  if (!imports[relative] || await exists(asset.file)) return asset
  return { ...asset, file: path.join(dataRoot, imports[relative]) }
}
export async function readTavernRuntimeAsset(pathname, { dataRoot = resolveTavernDataRoot(), vendorRoot = assetRoot, fetchImpl = globalThis.fetch, revision = RUNTIME_ASSET_CDN_REVISION, catalog = DEFAULT_RUNTIME_ASSETS } = {}) {
  const asset = await resolveTavernRuntimeAsset(pathname, dataRoot, vendorRoot)
  if (!asset) return undefined
  try {
    return Object.freeze({ body: await readFile(asset.file), mediaType: asset.mediaType })
  } catch (error) {
    const relative = decodeURIComponent(String(pathname).slice(TAVERN_RUNTIME_ASSET_PREFIX.length))
    const expected = Object.prototype.hasOwnProperty.call(catalog, relative) ? catalog[relative] : undefined
    if (error?.code === 'ENOENT' && expected) {
      const body = await readOnDemandRuntimeAsset(relative, expected, { dataRoot, fetchImpl, revision })
      return Object.freeze({ body, mediaType: asset.mediaType })
    }
    throw error
  }
}
