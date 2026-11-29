import { randomUUID } from 'node:crypto'
import { normalizeResourcePath } from './file-resources.js'

const NAME_LIMIT = 80
const DESCRIPTION_LIMIT = 16000
export const BUILTIN_PLAYER_PERSONA = Object.freeze({ id: 'builtin:you', name: '你', description: '', builtin: true })

function nameOnlyPersona(items, name) {
  return items.find(item => item.name === name && item.description === '')
}

export function playerPersonas(settings) {
  const value = settings?.playerPersonas
  const saved = Array.isArray(value?.items) ? value.items : []
  const items = [BUILTIN_PLAYER_PERSONA, ...saved.filter(item => typeof item?.id === 'string' && item.id && item.id !== BUILTIN_PLAYER_PERSONA.id &&
    typeof item.name === 'string' && item.name && typeof item.description === 'string')]
  const ids = new Set(items.map(item => item.id))
  const cardDefaults = Object.fromEntries(Object.entries(value?.cardDefaults || {}).filter(([, id]) => ids.has(id)))
  let defaultId = ids.has(value?.defaultId) ? value.defaultId : BUILTIN_PLAYER_PERSONA.id
  const oldName = settings?.defaultPlaySettings?.playerName
  if (typeof oldName === 'string' && !saved.some(item => item?.id === BUILTIN_PLAYER_PERSONA.id)) {
    const name = oldName.trim().slice(0, NAME_LIMIT)
    if (name) {
      const existing = nameOnlyPersona(items, name)
      const persona = existing || { id: 'legacy:default-name', name, description: '' }
      if (!existing) items.push(persona)
      if (!value?.defaultId) defaultId = persona.id
    }
  }
  return { items, defaultId, cardDefaults }
}

export function findPlayerPersona(library, id) {
  if (id === '') return null
  const persona = library.items.find(item => item.id === id)
  if (!persona) throw new Error('玩家设定不存在')
  return persona
}

export function selectPlayerPersona(library, cardPath, id) {
  return findPlayerPersona(library, id === '' ? BUILTIN_PLAYER_PERSONA.id : id ?? library.cardDefaults[cardPath] ?? library.defaultId)
}

function storeLibrary(settings, library) {
  settings.playerPersonas = { ...library, items: library.items.filter(item => item.id !== BUILTIN_PLAYER_PERSONA.id) }
  if (settings.defaultPlaySettings && Object.hasOwn(settings.defaultPlaySettings, 'playerName')) {
    const { playerName: _legacyName, ...defaults } = settings.defaultPlaySettings
    settings.defaultPlaySettings = defaults
  }
}

export function applyDefaultPlayerPersonaName(settings, value) {
  const library = playerPersonas(settings)
  const name = value.trim() || BUILTIN_PLAYER_PERSONA.name
  const existing = nameOnlyPersona(library.items, name)
  const persona = existing || { id: randomUUID(), name, description: '' }
  if (!existing) library.items.push(persona)
  library.defaultId = persona.id
  storeLibrary(settings, library)
}

export function applyPlayerPersonaChange(settings, { action, id, name, description, cardPath, nextCardPath }) {
  const library = playerPersonas(settings)
  if (id === BUILTIN_PLAYER_PERSONA.id && (action === 'save' || action === 'delete')) throw new Error('内置空白人设「你」可直接选用')
  if (action === 'save') {
    if (typeof name !== 'string' || !name.trim() || name.length > NAME_LIMIT) throw new Error('玩家设定名称需为 1–80 字')
    if (typeof description !== 'string' || description.length > DESCRIPTION_LIMIT) throw new Error('玩家设定描述最多 16000 字符')
    const record = { id: id || randomUUID(), name: name.trim(), description: description.trim() }
    if (id) {
      findPlayerPersona(library, id)
      library.items = library.items.map(item => item.id === id ? record : item)
    } else library.items = [...library.items, record]
  } else if (action === 'default') {
    findPlayerPersona(library, id)
    library.defaultId = id || BUILTIN_PLAYER_PERSONA.id
  } else if (action === 'bind' || action === 'unbind') {
    const path = normalizeResourcePath(cardPath, 'card')
    if (!path.startsWith('cards/')) throw new Error('人物卡路径无效')
    findPlayerPersona(library, id)
    if (action === 'bind' && id) library.cardDefaults[path] = id
    else if (action === 'bind' || library.cardDefaults[path] === id) delete library.cardDefaults[path]
  } else if (action === 'moveCardBinding') {
    const path = normalizeResourcePath(cardPath, 'card')
    const next = nextCardPath === undefined ? '' : normalizeResourcePath(nextCardPath, 'card')
    const bound = library.cardDefaults[path]
    if (!bound || path === next) return
    if (next) library.cardDefaults[next] ??= bound
    delete library.cardDefaults[path]
  } else if (action === 'delete' && id) {
    findPlayerPersona(library, id)
    library.items = library.items.filter(item => item.id !== id)
    if (library.defaultId === id) library.defaultId = BUILTIN_PLAYER_PERSONA.id
    library.cardDefaults = Object.fromEntries(Object.entries(library.cardDefaults).filter(([, boundId]) => boundId !== id))
  } else throw new Error('未知的玩家设定操作')
  storeLibrary(settings, library)
}

export function playerPersonaDescription(chat, characterName) {
  const text = chat?.playerPersona?.description || ''
  const playerName = chat?.macroState?.userName || '你'
  return text.replace(/{{\s*(user|char)\s*}}/gi, (_, macro) => macro.toLowerCase() === 'user' ? playerName : characterName || '')
}
