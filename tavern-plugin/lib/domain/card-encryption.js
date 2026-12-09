import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { PassThrough, Readable, Transform, Writable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { openZipFile, publishCardZip, zipEntryPath } from './zip-file.js'
import { cardAssetSource, isPng, pngWithTextChunks } from './card-assets.js'
import { readCardArchive } from './card-archive.js'

let zipNativePromise = null
function loadZipNative() {
  return (zipNativePromise ??= import('../vendor/zipjs/zip-native.js'))
}

export const CARD_PASSWORD_REQUIRED = 'TAVERN_CARD_PASSWORD_REQUIRED'
export const CARD_PASSWORD_INVALID = 'TAVERN_CARD_PASSWORD_INVALID'
export const isCardPasswordError = error => [CARD_PASSWORD_REQUIRED, CARD_PASSWORD_INVALID].includes(error?.code)
function passwordError(error, zipNative) {
  if (zipNative && [zipNative.ERR_INVALID_PASSWORD, zipNative.ERR_INVALID_AUTHENTICATION_CODE].includes(error?.message)) return Object.assign(new Error('密码不正确，或加密卡包已损坏，请重试'), { code: CARD_PASSWORD_INVALID })
  return error
}

function createFileReader(Reader, handle, size, offset = 0) {
  class FileReader extends Reader {
    constructor() { super(); this.handle = handle; this.size = size - offset; this.offset = offset; this.initialized = true }
    async readUint8Array(pos, length) {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await this.handle.read(buffer, 0, length, pos + this.offset)
      if (bytesRead !== length) throw new Error('人物卡压缩数据被截断')
      return buffer
    }
  }
  return new FileReader()
}

const authenticatedArchives = new WeakMap()
const authenticationKey = randomBytes(32)
const passwordTag = password => createHmac('sha256', authenticationKey).update(password, 'utf16le').digest()
async function archiveStamp(handle) {
  const { dev, ino, size, mtimeNs, ctimeNs } = await handle.stat({ bigint: true })
  return [dev, ino, size, mtimeNs, ctimeNs].join(':')
}

/** Plain archives keep the existing streamed ZIP reader. Encrypted entries authenticate before any import writes. */
export async function openCardZip(file, { label = 'DSH 人物卡', password, authentication } = {}) {
  const metadata = await openZipFile(file, { label, allowEncrypted: true })
  if (![...metadata.entries.values()].some(entry => entry.encrypted)) return metadata
  const size = metadata.size
  const prefix = metadata.prefix
  await metadata.close()
  if (typeof password !== 'string' || !password.length) throw Object.assign(new Error('这张人物卡已加密，请输入密码'), { code: CARD_PASSWORD_REQUIRED })
  const zipNative = await loadZipNative()
  const handle = await open(file, 'r')
  const reader = new zipNative.ZipReader(createFileReader(zipNative.Reader, handle, size, prefix), { useWebWorkers: false })
  try {
    const stamp = await archiveStamp(handle)
    const tag = passwordTag(password)
    const previous = authenticatedArchives.get(authentication)
    // The card importer also compares the archive's SHA-256 before passing this receipt from its preview.
    const alreadyAuthenticated = previous?.file === file && previous.stamp === stamp && timingSafeEqual(previous.tag, tag)
    const items = await reader.getEntries()
    if (items.length > 50000) throw new Error('人物卡压缩包文件数量过多')
    const entries = new Map()
    for (const item of items) {
      const entryPath = zipEntryPath(item.filename)
      if (!entryPath || item.directory) continue
      if (!Number.isSafeInteger(item.uncompressedSize) || item.uncompressedSize < 0) throw new Error('人物卡文件长度无效')
      // Check the complete archive on its first open. A later asset can carry a different password or a damaged tag.
      if (!alreadyAuthenticated) {
        let seen = 0
        await item.getData(new WritableStream({ write(chunk) {
          seen += chunk.length
          if (seen > item.uncompressedSize) throw new Error('人物卡解压长度超出声明值')
        } }), { password, checkSignature: true, useWebWorkers: false })
        if (seen !== item.uncompressedSize) throw new Error('人物卡解压长度不一致')
      }
      entries.set(entryPath, { path: entryPath, size: item.uncompressedSize, compressedSize: item.compressedSize, item })
    }
    if (await archiveStamp(handle) !== stamp) {
      throw Object.assign(new Error('校验期间卡包已变更，请重新选择文件'), { code: 'TAVERN_ZIP_INVALID' })
    }
    const receipt = {}
    authenticatedArchives.set(receipt, { file, stamp, tag })
    async function stream(entry) {
      const output = new PassThrough()
      void entry.item.getData(Writable.toWeb(output), { password, checkSignature: true, useWebWorkers: false }).catch(error => output.destroy(passwordError(error, zipNative)))
      return output
    }
    return { entries, size, prefix, stream, authentication: receipt, async readBuffer(entry, limit = 32 * 1024 * 1024) {
      if (entry.size > limit) throw new Error(label + '：' + entry.path + ' 超过读取上限')
      const chunks = []
      for await (const chunk of await stream(entry)) chunks.push(chunk)
      return Buffer.concat(chunks)
    }, async close() { await reader.close(); await handle.close() } }
  } catch (error) {
    await reader.close().catch(() => {})
    await handle.close()
    throw passwordError(error, zipNative)
  }
}

async function sourceCard(input, { name = '', password } = {}) {
  if (/\.(dshcard|charx)\.png$/i.test(name)) throw new Error('卡包请使用 .dshcard 文件')
  const ordinary = /\.(json|png)$/i.test(name)
  if (ordinary) {
    const bytes = await readFile(input), png = isPng(bytes)
    const source = cardAssetSource(png ? { kind: 'png', fileBytes: bytes } : { kind: 'text', text: bytes.toString('utf8').replace(/^\uFEFF/, '') })
    if (!source.card || typeof source.card !== 'object' || Array.isArray(source.card)) throw new Error('文件中没有人物卡数据')
    // Keep the original ST schema and every extension, including Risu PNG asset references.
    const replace = value => {
      if (typeof value === 'string' && value.startsWith('__asset:')) {
        const data = source.resolve(value)
        if (!data) throw new Error('PNG 人物卡缺少内嵌素材：' + value)
        return 'data:application/octet-stream;base64,' + data.toString('base64')
      }
      if (Array.isArray(value)) return value.map(replace)
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replace(item)]))
      return value
    }
    const card = replace(source.card), data = card.data && typeof card.data === 'object' ? card.data : card
    const icon = (Array.isArray(data.assets) ? data.assets : []).find(asset => asset?.type === 'icon' && asset.name === 'main')
    const files = new Map()
    if (png && (!icon || icon.uri === 'ccdefault:')) {
      const file = 'assets/icon/image/encrypted-cover.png'
      files.set(file, pngWithTextChunks(bytes, []))
      data.assets = [{ type: 'icon', name: 'main', ext: 'png', uri: 'embeded://' + file }, ...(Array.isArray(data.assets) ? data.assets.filter(asset => !(asset?.type === 'icon' && asset.name === 'main')) : [])]
    }
    files.set('card.json', Buffer.from(JSON.stringify(card)))
    files.set('dsh.json', Buffer.from(JSON.stringify({ format: 'dshcard', formatVersion: 1 })))
    return { entries: new Map([...files].map(([path, bytes]) => [path, { path, bytes }])), stream: async entry => Readable.from([entry.bytes]), close: async () => {} }
  }
  const zip = await openCardZip(input, { password })
  try {
    await readCardArchive(zip, { assets: 'none' })
    return zip
  } catch (error) { await zip.close(); throw error }
}

// Media is already compressed: deflating it again only costs time (the AES itself runs at about 50 MB/s).
export const STORED_MEDIA = /\.(png|webp|jpe?g|gif|webm|mp4|m4a|ogg|oga|opus|mp3|aac|flac|woff2?)$/i

/** A standard ZIP container: the card, cover, plugins and assets all stay inside it. */
export async function encryptCardArchiveFile(input, output, password, options = {}) {
  if (!options.decrypt && (typeof password !== 'string' || !password.length)) throw new Error('请设置人物卡密码')
  if (input === output) throw new Error('加密输出不能覆盖输入文件')
  const zip = await sourceCard(input, { name: options.name, password: options.decrypt ? password : options.sourcePassword })
  try {
    const entries = new Map([...zip.entries].map(([name, entry]) => [name, entry.size ?? entry.bytes.length]))
    const total = [...entries.values()].reduce((sum, size) => sum + size, 0)
    return await publishCardZip(output, async temporary => {
      const handle = await open(temporary, 'wx', 0o600), destination = handle.createWriteStream()
      try {
        const { ZipWriter } = await loadZipNative()
        const writer = new ZipWriter(Writable.toWeb(destination), { ...(options.decrypt ? {} : { password, encryptionStrength: 3 }), useWebWorkers: false })
        let done = 0
        options.onProgress?.({ done, total })
        for (const entry of zip.entries.values()) {
          let source = await zip.stream(entry)
          if (options.onProgress) {
            const meter = new Transform({ transform(chunk, _encoding, callback) {
              done += chunk.length
              try { options.onProgress({ done, total }); callback(null, chunk) } catch (error) { callback(error) }
            } })
            const sourceInput = source
            sourceInput.once('error', error => meter.destroy(error))
            meter.once('close', () => sourceInput.destroy())
            source = source.pipe(meter)
          }
          await writer.add(entry.path, Readable.toWeb(source), { level: STORED_MEDIA.test(entry.path) ? 0 : 5 })
        }
        await writer.close()
        await finished(destination)
        return { entries: zip.entries.size }
      } finally { destination.destroy(); await handle.close() }
    }, { entries, encrypted: !options.decrypt })
  } finally { await zip.close() }
}
