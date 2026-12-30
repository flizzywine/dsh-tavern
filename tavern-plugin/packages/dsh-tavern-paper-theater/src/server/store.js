// 独立纸上剧场插件持久化存储适配器：统一通过 tavern.readPluginData / savePluginData 保存。
// 结构：{ version: 1, json: Record<string, any>, media: Record<string, string>, packs: Record<string, PackRecord> }

const clone = value => (value === undefined ? undefined : structuredClone(value))

function normalizeRoot(raw) {
  const unwrapped = raw && typeof raw === 'object' && raw.data !== undefined ? raw.data : raw
  const src = unwrapped && typeof unwrapped === 'object' && !Array.isArray(unwrapped) ? unwrapped : {}
  return {
    version: 1,
    json: src.json && typeof src.json === 'object' && !Array.isArray(src.json) ? src.json : {},
    media: src.media && typeof src.media === 'object' && !Array.isArray(src.media) ? src.media : {},
    packs: src.packs && typeof src.packs === 'object' && !Array.isArray(src.packs) ? src.packs : {}
  }
}

export function createPluginDataAdapter(tavern) {
  let queue = Promise.resolve()

  function serial(work) {
    const run = queue.then(work, work)
    queue = run.catch(() => {})
    return run
  }

  async function loadRoot() {
    if (!tavern || typeof tavern.readPluginData !== 'function') return normalizeRoot(null)
    const raw = await tavern.readPluginData()
    return normalizeRoot(raw)
  }

  async function mutateRoot(mutator) {
    if (!tavern) throw new Error('当前宿主不支持插件持久化存储')
    if (typeof tavern.updatePluginData === 'function') {
      let result
      await tavern.updatePluginData(async current => {
        const root = normalizeRoot(current)
        result = await mutator(root)
        return root
      })
      return result
    }
    if (typeof tavern.savePluginData !== 'function') {
      throw new Error('当前宿主不支持 tavern.savePluginData')
    }
    const root = await loadRoot()
    const result = await mutator(root)
    await tavern.savePluginData({ data: root })
    return result
  }

  return {
    async readJson(key) {
      const k = String(key || '')
      return serial(async () => {
        const root = await loadRoot()
        return Object.hasOwn(root.json, k) ? clone(root.json[k]) : null
      })
    },

    async writeJson(key, value) {
      const k = String(key || '')
      return serial(() => mutateRoot(root => {
        if (value === undefined || value === null) delete root.json[k]
        else root.json[k] = clone(value)
      }))
    },

    async updateJson(key, updater) {
      const k = String(key || '')
      return serial(() => mutateRoot(async root => {
        const prev = Object.hasOwn(root.json, k) ? clone(root.json[k]) : null
        const next = await updater(prev)
        if (next === undefined || next === null) delete root.json[k]
        else root.json[k] = clone(next)
        return clone(next)
      }))
    },

    async readBytes(key) {
      const k = String(key || '')
      return serial(async () => {
        const root = await loadRoot()
        const b64 = Object.hasOwn(root.media, k) ? root.media[k] : ''
        return typeof b64 === 'string' && b64 ? Buffer.from(b64, 'base64') : null
      })
    },

    async writeBytes(key, bytes) {
      const k = String(key || '')
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
      const b64 = buf.toString('base64')
      return serial(() => mutateRoot(root => {
        root.media[k] = b64
      }))
    },

    async remove(key) {
      const k = String(key || '')
      return serial(() => mutateRoot(root => {
        delete root.json[k]
        delete root.media[k]
      }))
    },

    async readPacks() {
      return serial(async () => {
        const root = await loadRoot()
        return clone(root.packs)
      })
    },

    async updatePacks(updater) {
      return serial(() => mutateRoot(async root => {
        const next = await updater(clone(root.packs))
        if (next && typeof next === 'object' && !Array.isArray(next)) {
          root.packs = next
        }
        return clone(root.packs)
      }))
    }
  }
}
