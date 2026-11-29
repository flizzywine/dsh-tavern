import { randomUUID } from 'node:crypto'
import { normalizeResourcePath } from './file-resources.js'

const NAME_LIMIT = 80
const DESCRIPTION_LIMIT = 16000
const LEGACY_BLANK_PERSONA_ID = 'builtin:you'

export function playerPersonas(settings) {
  const value = settings?.playerPersonas
  const saved = Array.isArray(value?.items) ? value.items : []
  const items = saved.filter(item => typeof item?.id === 'string' && item.id && item.id !== LEGACY_BLANK_PERSONA_ID &&
    typeof item.name === 'string' && item.name && typeof item.description === 'string')
  const ids = new Set(items.map(item => item.id))
  const cardDefaults = Object.fromEntries(Object.entries(value?.cardDefaults || {}).filter(([, id]) => ids.has(id)))
  return { items, defaultId: ids.has(value?.defaultId) ? value.defaultId : '', cardDefaults }
}

export function findPlayerPersona(library, id) {
  if (id === '' || id === LEGACY_BLANK_PERSONA_ID) return null
  const persona = library.items.find(item => item.id === id)
  if (!persona) throw new Error('玩家设定不存在')
  return persona
}

export function selectPlayerPersona(library, cardPath, id) {
  return findPlayerPersona(library, id ?? library.cardDefaults[cardPath] ?? library.defaultId)
}

export function boundPlayerPersonaChange(library, chat) {
  if (!chat?.cardPath || !['story', 'script'].includes(chat.mode) || chat.requestMode === 'sillytavern' ||
      chat.playerPersonaOverride === true || chat.regenInProgress) return
  const persona = selectPlayerPersona(library, chat.cardPath)
  if (!persona) return
  const previous = chat.playerPersona
  const nameChanged = persona.id !== previous?.id || persona.name !== previous?.name
  if (nameChanged || persona.description !== previous?.description) {
    return { persona, userName: nameChanged ? persona.name : chat.macroState?.userName }
  }
}

export function applyPlayerPersonaChange(settings, { action, id, name, description, cardPath, nextCardPath }) {
  const library = playerPersonas(settings)
  if (action === 'save') {
    if (typeof name !== 'string' || !name.trim() || name.length > NAME_LIMIT) throw new Error('玩家设定名称需为 1–80 字')
    if (typeof description !== 'string' || description.length > DESCRIPTION_LIMIT) throw new Error('玩家设定描述最多 16000 字符')
    const record = { id: id || randomUUID(), name: name.trim(), description: description.trim() }
    if (id) {
      if (!findPlayerPersona(library, id)) throw new Error('玩家设定不存在')
      library.items = library.items.map(item => item.id === id ? record : item)
    } else library.items = [...library.items, record]
  } else if (action === 'default') {
    library.defaultId = findPlayerPersona(library, id)?.id || ''
  } else if (action === 'bind' || action === 'unbind') {
    const path = normalizeResourcePath(cardPath, 'card')
    if (!path.startsWith('cards/')) throw new Error('人物卡路径无效')
    const persona = findPlayerPersona(library, id)
    if (action === 'bind' && persona) library.cardDefaults[path] = persona.id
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
    if (library.defaultId === id) library.defaultId = ''
    library.cardDefaults = Object.fromEntries(Object.entries(library.cardDefaults).filter(([, boundId]) => boundId !== id))
  } else throw new Error('未知的玩家设定操作')
  settings.playerPersonas = library
}

export function playerPersonaDescription(chat, characterName) {
  const text = chat?.playerPersona?.description || ''
  const playerName = chat?.macroState?.userName || '你'
  return text.replace(/{{\s*(user|char)\s*}}/gi, (_, macro) => macro.toLowerCase() === 'user' ? playerName : characterName || '')
}
