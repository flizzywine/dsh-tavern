import { ASSET_KINDS, assetEntryEnabled, validateShortId, validateUuid } from '../../packages/dsh-presentation-protocol/src/asset-packs.js'
import { assetContent } from '../../packages/dsh-presentation-protocol/src/asset-variant-content.js'
import { resolveCardAssetIds } from '../../packages/dsh-presentation-protocol/src/card-asset-refs.js'

// tavernUi.packAssetUrl (plugin API version 12): a card's own plugin reads one file of a 其他 (other) entry - a folder - of an
// asset pack its card binds, by reference {packId, assetId, path}, so the card ships its manifests and the pack carries the
// media. The URL names the plugin and the reference, never a lease, so it stays valid for the page's lifetime; every request
// is resolved again here, the one place that decides: the plugin's cards bind the pack, the entry exists and is switched on,
// and path names a file its folder really holds. Anything else is no file - nothing is guessed and no other file stands in.
export const PLUGIN_PACK_ASSET_PREFIX = '/api/dsh-tavern/plugin-pack-assets/'

const encodePath = value => value.split('/').map(encodeURIComponent).join('/')

/** The URL of one file for one plugin: <prefix><plugin name>/<packId>/<assetId>/<path inside the folder>. */
export function pluginPackAssetPath(plugin, ref) {
  return PLUGIN_PACK_ASSET_PREFIX + encodePath(plugin) + '/' + encodeURIComponent(ref.packId) + '/' + encodeURIComponent(ref.assetId) + '/' + encodePath(ref.path)
}

/** {plugin, ref} from a decoded pathname (a scoped plugin name takes two segments); null for any other shape. */
export function parsePluginPackAssetPath(pathname) {
  const value = String(pathname || '')
  if (!value.startsWith(PLUGIN_PACK_ASSET_PREFIX)) return null
  const parts = value.slice(PLUGIN_PACK_ASSET_PREFIX.length).split('/')
  const nameLength = parts[0]?.startsWith('@') ? 2 : 1
  if (parts.length < nameLength + 3 || parts.some(part => !part)) return null
  const [packId, assetId, ...file] = parts.slice(nameLength)
  return { plugin: parts.slice(0, nameLength).join('/'), ref: { packId, assetId, path: file.join('/') } }
}

const wellFormed = ref => {
  try { validateUuid(ref?.packId); validateShortId(ref?.assetId) } catch { return false }
  return typeof ref.path === 'string' && ref.path !== ''
}

// scope(): card plugins in use, name → {cards} (card-plugins.js). boundPackIds(cardPath): the card's bound pack ids.
// library(): the asset library service (getPackSnapshot, readOtherFile), or undefined while it is not running.
export function createPluginPackAssets({ scope, boundPackIds, library }) {
  const pluginCards = async plugin => (await scope()).get(String(plugin || ''))?.cards || []
  /** {packId, revision, bundleKey, file, hash} of the file, or {reason}: a plain sentence for the plugin author's console. */
  async function resolve(plugin, ref) {
    if (!wellFormed(ref)) return { reason: '引用要写成 {packId, assetId, path}：packId 是素材包 UUID，assetId 是「其他」条目的 id，path 是文件夹里的相对路径' }
    const cards = await pluginCards(plugin)
    if (!cards.length) return { reason: '只有人物卡自带并已启用的插件能取素材包里的文件' }
    const bound = new Set((await Promise.all(cards.map(boundPackIds))).flat())
    if (!bound.has(ref.packId)) return { reason: '素材包 ' + ref.packId + ' 没有绑定到这个插件所在的人物卡' }
    const service = library()
    const pack = service ? await service.getPackSnapshot({ packId: ref.packId, readOnly: true }).catch(() => null) : null
    if (!pack) return { reason: '素材包 ' + ref.packId + ' 没有安装或暂时读不到' }
    const asset = pack.manifest.assets.find(row => row.kind === 'other' && row.id === ref.assetId)
    if (!asset) return { reason: '素材包「' + pack.manifest.name + '」里没有「其他」条目「' + ref.assetId + '」' }
    if (!assetEntryEnabled(asset)) return { reason: '条目「' + asset.name + '」已关闭' }
    // Only a file the folder holds: a path that climbs out (../x), starts at a root or names nothing there matches no row.
    const { bundleKey } = assetContent(asset), file = pack.manifest.files.find(row => row.path === 'bundles/' + bundleKey + '/' + ref.path)
    if (!file) return { reason: '条目「' + asset.name + '」的文件夹里没有「' + ref.path + '」（path 写文件夹里的相对路径，如 battle/enemy-x.png）' }
    return { packId: ref.packId, revision: pack.revision, bundleKey, file: ref.path, hash: file.sha256 }
  }
  return Object.freeze({
    async resolveRefs(plugin, refs) {
      if (!Array.isArray(refs) || refs.length > 256) throw new TypeError('素材引用须为数组，最多 256 条')
      const idsByKind = new Map()
      for (const ref of refs) {
        const {kind, assetId} = ref || {}
        if (!ASSET_KINDS.includes(kind)) throw new TypeError('未知的素材种类')
        validateShortId(assetId)
        if (!idsByKind.has(kind)) idsByKind.set(kind, [])
        idsByKind.get(kind).push(assetId)
      }
      const service = library(), cards = await pluginCards(plugin)
      if (!service || !cards.length) return refs.map(() => null)
      const bindings = await Promise.all(cards.map(boundPackIds))
      const snapshots = (await Promise.all([...new Set(bindings.flat())].map(packId =>
        service.getPackSnapshot({packId, readOnly:true}).catch(() => null),
      ))).filter(Boolean)
      const matches = bindings.map(boundPackIds => new Map([...idsByKind].map(([kind, ids]) => [
        kind, resolveCardAssetIds({boundPackIds, snapshots}, kind, ids).found,
      ])))
      // A plugin shared by multiple cards can preload only the entries their bindings agree on.
      return refs.map(({kind, assetId}) => {
        const first = matches[0].get(kind)
        if (!Object.hasOwn(first, assetId)) return null
        const ref = first[assetId]
        return matches.every(card => card.get(kind)[assetId]?.packId === ref.packId) ? ref : null
      })
    },
    /** {url} for the plugin's page, or {url: null, reason}. */
    async locate(plugin, ref) {
      const found = await resolve(plugin, ref)
      return found.reason ? { url: null, reason: found.reason } : { url: pluginPackAssetPath(String(plugin), ref) }
    },
    /** The file behind a URL ({etag, read() → {bytes, mediaType}}), or undefined when it resolves to nothing. */
    async open(pathname) {
      const parsed = parsePluginPackAssetPath(pathname)
      const found = parsed && await resolve(parsed.plugin, parsed.ref)
      if (!found || found.reason) return undefined
      return {
        etag: '"' + found.hash + '"',
        async read() {
          // Read at the revision that resolved it: a pack published in between is a failed read, not another file.
          const { bytes, mime } = await library().readOtherFile({ packId: found.packId, bundleKey: found.bundleKey, file: found.file, expectedRevision: found.revision })
          return { bytes, mediaType: mime }
        }
      }
    }
  })
}
