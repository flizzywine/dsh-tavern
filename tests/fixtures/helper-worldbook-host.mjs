import { mkdtemp, readFile, rename, stat, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProfileDataStore } from '../../tavern-plugin/lib/profile-data-store.js'
import { createTavernExtensionSettings } from '../../tavern-plugin/lib/domain/tavern-extension-settings.js'
import { createWorldBookLibrary } from '../../tavern-plugin/lib/domain/worldbook-library.js'
import { createTavernScriptHostAdapter } from '../../tavern-plugin/lib/domain/tavern-script-host-adapter.js'

// Production library and adapter; only their storage providers point to disposable files.
export async function createHelperWorldbookHost(embedded = false, multiple = false, hooks = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'helper-worldbook-'))
  const book = { name: '审计书', unknownBook: 'keep', entries: embedded
    ? [{ id: 7, comment: '原条目', content: '旧正文', keys: ['旧词'], enabled: true, extensions: { vendor: 'keep' }, unknownEntry: 'keep' }]
    : { 7: { uid: 7, comment: '原条目', content: '旧正文', key: ['旧词'], disable: false, extensions: { vendor: 'keep' }, unknownEntry: 'keep' } } }
  const card = { name: '测试角色', first_mes: '你来到镇上的旅店。', ...(embedded ? { character_book: book } : {}) }
  const json = async name => JSON.parse(await readFile(join(directory, name), 'utf8'))
  const save = async (name, value) => writeFile(join(directory, name), JSON.stringify(value))
  const cardPaths = ['card.json']
  for (const [path, additionalCard] of Object.entries(hooks.additionalCards ?? {})) {
    await save(path, additionalCard)
    cardPaths.push(path)
  }
  await save('extra.json', { name: '附加书', entries: { 7: { uid: 7, comment: '附加条目', content: '附加正文', key: ['附加'], disable: false } } })
  await save('book.json', book)
  await save('card.json', card)
  const chat = { id: 'audit', cardPath: 'card.json', mvu: { enabled: false }, messages: [] }
  const resourceWrites = []
  const standalonePaths = ['book.json', 'extra.json']
  const storedBinding = source => source?.kind === 'card' || source?.kind === 'embedded'
    ? { kind: 'embedded', cardPath: source.cardPath || 'card.json', available: true }
    : { kind: 'standalone', path: source.path, available: true }
  let bindingState = multiple
    ? { kind: 'multiple', sources: [
      embedded ? { kind: 'embedded', cardPath: 'card.json', available: true } : { kind: 'standalone', path: 'book.json', available: true },
      { kind: 'standalone', path: 'extra.json', available: true },
    ] }
    : embedded ? { kind: 'default' } : { kind: 'standalone', path: 'book.json', available: true }
  const library = createWorldBookLibrary({
    normalizePath(path) { if (![...cardPaths, ...standalonePaths].includes(path)) throw Error('fixture path'); return path },
    resources: {
      ...(hooks.withMetadata && { metadata: async path => ({ updatedAt: (await stat(join(directory, path))).mtimeMs }) }),
      readText: path => readFile(join(directory, path), 'utf8'), write: async (path, text) => {
      resourceWrites.push(path)
      await hooks.beforeWorldbookWrite?.(path)
      return writeFile(join(directory, path), text)
    },
      import: async (_prepared, working) => {
        const path = "chat-book.json"
        standalonePaths.push(path)
        await writeFile(join(directory, path), JSON.stringify(working))
        return path
      },
      bindingForCard: async () => bindingState,
      bindMany: async (_cardPath, sources) => {
        bindingState = sources.length === 0
          ? { kind: 'none' }
          : sources.length === 1
            ? storedBinding(sources[0])
            : { kind: 'multiple', sources: sources.map(storedBinding) }
      },
      list: async kind => kind === 'worldbook' ? standalonePaths : [],
    },
    cards: { read: json, listPaths: async () => cardPaths, update: async (path, patch) => { resourceWrites.push(path); return save(path, { ...await json(path), ...patch }) } },
    renameStandalone: async (path, name) => {
      await rename(join(directory, path), join(directory, name))
      return { oldPath: path, path: name }
    },
    removeStandalone: async path => rm(join(directory, path))
  })
  const extensionSettings = createTavernExtensionSettings(createProfileDataStore({ dataRoot: directory }))
  const writes = []
  const writeChat = async (value, metadata) => {
    await hooks.beforeChatWrite?.(value, metadata)
    writes.push({ chat: structuredClone(value), metadata })
    await save('chat.json', value)
    Object.assign(chat, value)
    await hooks.afterChatWrite?.(value, metadata)
    return value
  }
  const makeAdapter = () => createTavernScriptHostAdapter({ hasScripts: async () => true, extensionSettings,
    recordResourceSave: hooks.recordResourceSave, resolveChat: async () => chat, writeChat, readChat: () => json('chat.json'),
    readCard: async () => chat.cardDefinitionSnapshot ? structuredClone(chat.cardDefinitionSnapshot) : json('card.json'),
    worldBooks: hooks.beforeBoundMutation ? { ...library, mutate(locator, prepare, options) {
    hooks.beforeBoundMutation()
    return library.mutate(locator, prepare, options)
  } } : library, scriptDispatch: {} })
  const adapter = makeAdapter()
  return { adapter, makeAdapter, library, extensionSettings, chat, writes, resourceWrites, directory,
    readChat: () => json('chat.json'), readCard: () => json('card.json'), readExtra: () => json('extra.json'), cardFile: join(directory, 'card.json'),
    read: async () => embedded ? (await json('card.json')).character_book : await json('book.json'),
    record: async () => library.bound('card.json', await json('card.json')),
    cleanup: () => rm(directory, { recursive: true, force: true }),
    async invoke(method, args) {
      if (method === 'saveTavernExtensionSettings') return adapter.saveExtensionSettings('audit', args.settings, args.expectedSettings)
      if (method === 'loadTavernWorldInfo') return adapter.loadWorldInfo('audit', args.name)
      if (method === 'saveTavernWorldInfo') return adapter.saveWorldInfo('audit', args.name, args.worldInfo, args.expectedWorldInfo, args.expectedSnapshot)
      if (method === 'getTavernHelperWorldbook') return adapter.getWorldbook('audit', args.name, false, args.knownVersion)
      if (method === 'patchTavernHelperWorldbook') return adapter.patchWorldbook('audit', args.name, args.patch)
      if (method === 'replaceTavernHelperWorldbook') return adapter.replaceWorldbook('audit', args.name, args.entries, args.expectedEntries)
      throw Error('Unexpected method: ' + method)
    }
  }
}
