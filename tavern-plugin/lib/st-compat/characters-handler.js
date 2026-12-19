import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { cardContentDigest } from '../domain/play-card-snapshots.js'
import { acknowledgeCommittedWrite, rethrowAfterCompensation } from '../domain/commit-recovery.js'
import { pngCardPayload } from '../domain/card-assets.js'
import {
  parseRequestBody,
  sanitizeFilename,
  sendJson,
  sendText,
} from './storage.js'

export const UNSET_SENTINEL = '__@@UNSET@@__'
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const BLANK_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const TOP_LEVEL_DATA_FIELDS = new Set([
  'name',
  'description',
  'personality',
  'scenario',
  'first_mes',
  'mes_example',
  'creator_notes',
  'system_prompt',
  'post_history_instructions',
  'alternate_greetings',
  'tags',
  'creator',
  'character_version',
  'extensions',
  'character_book',
])

export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function sanitizePrototypeKeys(value) {
  if (Array.isArray(value)) return value.map(sanitizePrototypeKeys)
  if (!isPlainObject(value)) return value
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k)) continue
    out[k] = sanitizePrototypeKeys(v)
  }
  return out
}

/**
 * SillyTavern merge-attributes semantics:
 * - Plain objects merge recursively
 * - Arrays replace wholly (never element-wise merge)
 * - undefined is skipped
 * - null and [] overwrite
 * - '__@@UNSET@@__' deletes the key
 * - __proto__, constructor, prototype are blocked at all depths
 */
export function deepMergeCharacterAttributes(target, patch) {
  if (!isPlainObject(target)) target = {}
  if (!isPlainObject(patch)) return target
  const result = structuredClone(target)
  for (const [key, value] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(key)) continue
    if (value === undefined) continue
    if (value === UNSET_SENTINEL) {
      delete result[key]
      continue
    }
    if (Array.isArray(value)) {
      result[key] = sanitizePrototypeKeys(structuredClone(value))
      continue
    }
    if (isPlainObject(value)) {
      const existing = isPlainObject(result[key]) ? result[key] : {}
      result[key] = deepMergeCharacterAttributes(existing, value)
      continue
    }
    result[key] = value
  }
  return result
}

function preserveDshTavernExtension(targetCard, originalDshTavern) {
  const data = targetCard.data && isPlainObject(targetCard.data) ? targetCard.data : null
  if (originalDshTavern !== undefined) {
    if (data) {
      if (!isPlainObject(data.extensions)) data.extensions = {}
      data.extensions.dsh_tavern = structuredClone(originalDshTavern)
    }
    if (isPlainObject(targetCard.extensions)) {
      targetCard.extensions.dsh_tavern = structuredClone(originalDshTavern)
    }
  } else {
    if (data && isPlainObject(data.extensions)) {
      delete data.extensions.dsh_tavern
    }
    if (isPlainObject(targetCard.extensions)) {
      delete targetCard.extensions.dsh_tavern
    }
  }
}

function extractDshTavernExtension(card) {
  const fromData = card?.data?.extensions?.dsh_tavern
  if (fromData !== undefined) return structuredClone(fromData)
  const fromRoot = card?.extensions?.dsh_tavern
  if (fromRoot !== undefined) return structuredClone(fromRoot)
  return undefined
}

function toStCharacterDocument(cardPath, rawDoc, meta = {}) {
  const doc = isPlainObject(rawDoc) ? structuredClone(rawDoc) : {}
  const data = isPlainObject(doc.data) ? doc.data : {}
  const name = String(data.name || doc.name || meta.name || path.basename(String(cardPath || 'character'), path.extname(String(cardPath || ''))) || 'Character')
  const avatar = String(meta.avatar || doc.avatar || `${name}.png`)
  return {
    ...doc,
    spec: doc.spec || 'chara_card_v3',
    spec_version: doc.spec_version || '3.0',
    name,
    description: String(data.description ?? doc.description ?? ''),
    personality: String(data.personality ?? doc.personality ?? ''),
    scenario: String(data.scenario ?? doc.scenario ?? ''),
    first_mes: String(data.first_mes ?? doc.first_mes ?? ''),
    mes_example: String(data.mes_example ?? doc.mes_example ?? ''),
    avatar,
    chat: meta.chat || '',
    create_date: meta.create_date || doc.create_date || '',
    date_added: meta.date_added || 0,
    date_last_chat: meta.date_last_chat || 0,
    chat_size: meta.chat_size || 0,
    data: {
      ...data,
      name,
      description: String(data.description ?? doc.description ?? ''),
      personality: String(data.personality ?? doc.personality ?? ''),
      scenario: String(data.scenario ?? doc.scenario ?? ''),
      first_mes: String(data.first_mes ?? doc.first_mes ?? ''),
      mes_example: String(data.mes_example ?? doc.mes_example ?? ''),
      extensions: isPlainObject(data.extensions) ? data.extensions : {},
    },
  }
}

function buildJsonPatchOperations(beforeRaw, afterRaw) {
  const ops = []
  const escapePointerPart = key => key.replace(/~/g, "~0").replace(/\//g, "~1")
  function appendChanges(previous, next, prefix, skip) {
    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
      if (FORBIDDEN_KEYS.has(key) || skip?.(key)) continue
      if (Object.hasOwn(previous, key) === Object.hasOwn(next, key) && JSON.stringify(previous[key]) === JSON.stringify(next[key])) continue
      const path = prefix + "/" + escapePointerPart(key)
      if (Object.hasOwn(next, key)) ops.push({ op: "set", path, value: next[key] })
      else ops.push({ op: "delete", path })
    }
  }
  appendChanges(beforeRaw, afterRaw, "", key => key === "data" || TOP_LEVEL_DATA_FIELDS.has(key))
  appendChanges(isPlainObject(beforeRaw.data) ? beforeRaw.data : {}, isPlainObject(afterRaw.data) ? afterRaw.data : {}, "/data")
  return ops
}

export function createCharactersHandler({
  storage,
  listCards,
  readCardWorkspace,
  presentCardText,
  updateCard,
  replaceCard,
  importCard,
  deleteCard,
  duplicateCard,
  setCardCover,
  exportCard,
  readCardImage,
  withCardLock,
  chatForSession,
  patchChat,
  updateChat,
  listSessions,
  readCardDefinition,
  rebuildCardPrefix,
}) {
  const ALIASES_FILE = 'character-aliases.json'

  async function readAliases() {
    return await storage.readJson(ALIASES_FILE, {})
  }

  async function writeAlias(avatarUrl, cardPath) {
    if (!avatarUrl || !cardPath) return
    await storage.updateJson(ALIASES_FILE, {}, current => {
      current[String(avatarUrl)] = String(cardPath)
      return current
    })
  }

  async function resolveCardByAvatar(avatarUrl, sessionId) {
    const requested = String(avatarUrl || '').trim()
    const aliases = await readAliases()

    // 1. Check current session card first when sessionId is provided
    if (sessionId && typeof chatForSession === 'function') {
      const chat = await chatForSession(sessionId).catch(() => null)
      if (chat?.cardPath) {
        const ws = typeof readCardWorkspace === 'function' ? await readCardWorkspace(chat.cardPath).catch(() => undefined) : undefined
        const cardName = String(ws?.raw?.data?.name || ws?.raw?.name || chat.cardName || '')
        const candidates = new Set([
          chat.cardPath,
          path.basename(chat.cardPath),
          cardName,
          cardName ? `${cardName}.png` : '',
        ].filter(Boolean))
        if (!requested || candidates.has(requested) || aliases[requested] === chat.cardPath) {
          return { cardPath: chat.cardPath, workspace: ws, chat }
        }
      }
    }

    // 2. Check alias map
    if (requested && aliases[requested] && typeof readCardWorkspace === 'function') {
      const ws = await readCardWorkspace(aliases[requested]).catch(() => undefined)
      if (ws) return { cardPath: aliases[requested], workspace: ws, chat: null }
    }

    // 3. Direct path match
    if (requested && typeof readCardWorkspace === 'function') {
      const direct = await readCardWorkspace(requested).catch(() => undefined)
      if (direct) return { cardPath: requested, workspace: direct, chat: null }
    }

    // 4. Search card library
    if (typeof listCards === 'function') {
      const cards = await listCards().catch(() => [])
      const stem = requested.replace(/\.(png|json|charx)$/i, '')
      for (const item of cards) {
        const itemPath = String(item.path || '')
        const itemName = String(item.name || '')
        if (
          itemPath === requested ||
          path.basename(itemPath) === requested ||
          itemName === requested ||
          `${itemName}.png` === requested ||
          (stem && (itemName === stem || path.basename(itemPath, path.extname(itemPath)) === stem))
        ) {
          const ws = typeof readCardWorkspace === 'function' ? await readCardWorkspace(itemPath).catch(() => undefined) : undefined
          return { cardPath: itemPath, workspace: ws, item, chat: null }
        }
      }
    }

    return null
  }

  async function readFullCardDoc(cardPath, workspace) {
    if (typeof presentCardText === 'function') {
      const presented = await presentCardText(cardPath).catch(() => null)
      if (presented?.document) return structuredClone(presented.document)
    }
    if (workspace?.raw) return structuredClone(workspace.raw)
    return null
  }

  async function extractDefinitionForDigest(cardPath, fallbackDoc) {
    if (typeof readCardDefinition === 'function') {
      const def = await readCardDefinition(cardPath)
      if (!def) throw Object.assign(new Error('人物卡定义已变化，请重新读取'), { status: 409 })
      return def
    }
    return fallbackDoc?.data || fallbackDoc || null
  }

  /**
   * Sync current session's cardDefinitionSnapshot & cardContentDigest and bump _storageRevision
   * ONLY if the session's snapshot had not diverged from the pre-write disk card.
   */
  async function syncSessionSnapshotAfterWrite({ sessionId, cardPath, preWriteDefinition, postWriteDefinition }) {
    if (!sessionId || typeof chatForSession !== 'function') return { synced: false, reason: 'no-session' }
    // A failed read before the chat write is safe to compensate. A successful
    // read of a missing or different session permits a library-only save.
    const chat = await chatForSession(sessionId)
    if (!chat || String(chat.cardPath || '') !== String(cardPath || '')) {
      return { synced: false, reason: 'different-card' }
    }

    const preDigest = cardContentDigest(preWriteDefinition)
    const hasDiverged = current => (current.cardContentDigest && current.cardContentDigest !== preDigest)
      || (current.cardDefinitionSnapshot && cardContentDigest(current.cardDefinitionSnapshot) !== preDigest)
    if (hasDiverged(chat)) {
      return { synced: false, diverged: true, reason: 'snapshot-diverged' }
    }

    const nextSnapshot = structuredClone(postWriteDefinition)
    const nextDigest = cardContentDigest(nextSnapshot)
    const patch = { cardDefinitionSnapshot: nextSnapshot, cardContentDigest: nextDigest }
    // Plan against the updated definition but retain the game's own worldbook
    // and variables. The prefix and its revision must commit in the same CAS.
    if (rebuildCardPrefix && nextDigest !== preDigest) {
      const prefix = await rebuildCardPrefix({ ...chat, ...patch })
      if (prefix) Object.assign(patch, prefix, { preparedWorldBook: null, preparedWorldBookContext: '' })
    }

    const { id, _storageRevision: revision } = chat
    const source = 'st-compat.characters-write'
    const fields = Object.entries(patch)
    const prior = fields.map(([key]) => [key, structuredClone(chat[key])])
    const canPatch = typeof patchChat === 'function' && Number.isSafeInteger(revision)
    if (!canPatch && typeof updateChat !== 'function') {
      return { synced: false, reason: 'no-chat-writer' }
    }
    const saved = await acknowledgeCommittedWrite(async () => {
      if (canPatch) {
        return await patchChat(id, revision, fields.map(([key, value]) => ({ op: 'set', path: [key], value })), {
          source, returnProjection: ['id', '_storageRevision'],
        })
      }
      return await updateChat(id, current => {
        if (current._storageRevision !== revision || current.cardPath !== cardPath || hasDiverged(current)) {
          throw Object.assign(new Error('本局已变化，请重新读取人物卡'), { status: 409 })
        }
        return { ...current, ...patch }
      }, { source })
    }, async error => {
      // A summary or observer may fail after the CAS actually persisted.
      const latest = await chatForSession(sessionId).catch(() => null)
      const sameChat = latest?.id === id && latest.cardPath === cardPath
      const matches = values => values.every(([key, value]) => isDeepStrictEqual(latest[key], value))
      if (sameChat && Number.isSafeInteger(revision)) {
        if (latest._storageRevision === revision + 1 && matches(fields)) return latest
        if (latest._storageRevision === revision && matches(prior)) return undefined
      }
      // A later edit can restore the prior values after a successful commit.
      // Without the expected revision, keep the library write and report uncertainty.
      throw Object.assign(new Error('人物卡已保存，本局快照状态无法确认，请重新读取', { cause: error }), {
        code: 'CARD_SNAPSHOT_COMMIT_UNCONFIRMED',
      })
    })
    if (!saved) return { synced: false, reason: 'revision-conflict' }
    return { synced: true, diverged: false, storageRevision: saved._storageRevision, cardContentDigest: nextDigest }
  }

  async function applyCardMutation(cardPath, workspace, sessionId, mutateDoc) {
    async function mutateLocked(latestWs, persist) {
      const beforeDoc = await readFullCardDoc(cardPath, latestWs)
      if (!beforeDoc) throw Object.assign(new Error('Character not found'), { status: 404 })

      const preWriteDef = await extractDefinitionForDigest(cardPath, beforeDoc)
      const originalDshTavern = extractDshTavernExtension(beforeDoc)
      const nextDoc = await mutateDoc(structuredClone(beforeDoc))
      preserveDshTavernExtension(nextDoc, originalDshTavern)

      const nextData = isPlainObject(nextDoc.data) ? nextDoc.data : {}
      const patch = {}
      for (const field of ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes', 'system_prompt', 'post_history_instructions', 'alternate_greetings', 'tags']) {
        if (field in nextData) patch[field] = nextData[field]
      }
      const rawOperations = buildJsonPatchOperations(beforeDoc, nextDoc)
      await persist(patch, rawOperations, nextDoc)

      const postWriteDef = await extractDefinitionForDigest(cardPath, nextDoc)
      const syncResult = await syncSessionSnapshotAfterWrite({
        sessionId,
        cardPath,
        preWriteDefinition: preWriteDef,
        postWriteDefinition: postWriteDef,
      })

      return { card: nextDoc, syncResult }
    }

    if (typeof updateCard === 'function' && typeof updateCard.withExclusiveEdit === 'function') {
      return await updateCard.withExclusiveEdit(cardPath, async (latestWs, saveLocked, recovery) => {
        try {
          return await mutateLocked(latestWs, (patch, rawOperations) => saveLocked(patch, undefined, rawOperations))
        } catch (error) {
          if (!recovery?.restoreLastWrite || error.code === 'CARD_SNAPSHOT_COMMIT_UNCONFIRMED') throw error
          return await rethrowAfterCompensation(error, recovery.restoreLastWrite, '人物卡保存失败，且未能撤销资料库写入，请重新读取')
        }
      })
    }

    // Keep injected test doubles and older hosts usable. Production card
    // editors always provide withExclusiveEdit, so compatible mutations never
    // take the card lock separately from its path queue.
    const legacy = async () => {
      const latestWs = typeof readCardWorkspace === 'function'
        ? (await readCardWorkspace(cardPath).catch(() => undefined)) || workspace
        : workspace
      if (typeof updateCard === 'function') {
        return await mutateLocked(latestWs, async (patch, rawOperations) => {
          await updateCard(cardPath, patch, undefined, rawOperations)
        })
      }
      if (typeof replaceCard === 'function') {
        return await mutateLocked(latestWs, async (_patch, _rawOperations, nextDoc) => {
          await replaceCard(cardPath, { payload: { kind: 'text', name: 'card.json', text: JSON.stringify(nextDoc) } })
        })
      }
      throw Object.assign(new Error('Card writer not configured'), { status: 500 })
    }
    if (typeof updateCard === 'function') return await legacy()
    const lockId = workspace?.meta?.id
    return typeof withCardLock === 'function' && lockId
      ? await withCardLock(lockId, legacy)
      : await legacy()
  }

  function applyMergePatchToCard(beforeDoc, rawPatch) {
    const safePatch = sanitizePrototypeKeys(rawPatch)
    const { avatar: _a, avatar_url: _u, ch_name, ...rest } = safePatch
    const merged = deepMergeCharacterAttributes(beforeDoc, rest)
    if (!isPlainObject(merged.data)) merged.data = {}

    // Mirror top-level ST fields into data.* if provided at top level
    if (ch_name !== undefined && ch_name !== UNSET_SENTINEL) {
      merged.name = ch_name
      merged.data.name = ch_name
    }
    for (const field of TOP_LEVEL_DATA_FIELDS) {
      if (field === 'extensions' || field === 'character_book') continue
      if (field in rest && !(rest.data && field in rest.data)) {
        if (rest[field] === UNSET_SENTINEL) delete merged.data[field]
        else if (rest[field] !== undefined) merged.data[field] = structuredClone(merged[field])
      } else if (rest.data && field in rest.data) {
        if (rest.data[field] === UNSET_SENTINEL) delete merged[field]
        else if (rest.data[field] !== undefined) merged[field] = structuredClone(merged.data[field])
      }
    }
    if (isPlainObject(rest.extensions) && !rest.data?.extensions) {
      merged.data.extensions = deepMergeCharacterAttributes(
        isPlainObject(merged.data.extensions) ? merged.data.extensions : {},
        rest.extensions,
      )
    }
    return merged
  }

  async function handle(req, res, pathname, { sessionId }) {
    if (!pathname.startsWith('/api/characters/')) return false
    const action = pathname.slice('/api/characters/'.length)

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'all': {
        const cards = typeof listCards === 'function' ? await listCards().catch(() => []) : []
        const result = []
        for (const item of cards) {
          const ws = typeof readCardWorkspace === 'function' ? await readCardWorkspace(item.path).catch(() => undefined) : undefined
          const raw = ws?.raw || item
          result.push(toStCharacterDocument(item.path, raw, {
            name: item.name,
            avatar: `${item.name || path.basename(String(item.path || ''), path.extname(String(item.path || '')))}.png`,
            date_added: item.createdAt || 0,
            date_last_chat: item.updatedAt || 0,
          }))
        }
        sendJson(res, 200, result)
        return true
      }

      case 'get': {
        const parsed = await parseRequestBody(req)
        const body = parsed.kind === 'multipart' ? Object.fromEntries(parsed.formData.entries()) : parsed.data
        const resolved = await resolveCardByAvatar(body.avatar_url || body.avatar, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        const doc = await readFullCardDoc(resolved.cardPath, resolved.workspace)
        if (!doc) {
          sendJson(res, 404, { ok: false, error: 'Character data not found' })
          return true
        }
        sendJson(res, 200, toStCharacterDocument(resolved.cardPath, doc, { avatar: body.avatar_url || body.avatar }))
        return true
      }

      case 'merge-attributes': {
        const parsed = await parseRequestBody(req)
        const body = parsed.kind === 'multipart' ? Object.fromEntries(parsed.formData.entries()) : parsed.data
        const avatarRef = body.avatar || body.avatar_url
        const resolved = await resolveCardByAvatar(avatarRef, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        const { card, syncResult } = await applyCardMutation(resolved.cardPath, resolved.workspace, sessionId, beforeDoc =>
          applyMergePatchToCard(beforeDoc, body),
        )
        sendJson(res, 200, {
          ok: true,
          avatar: String(avatarRef || `${card?.data?.name || 'character'}.png`),
          card: toStCharacterDocument(resolved.cardPath, card, { avatar: avatarRef }),
          snapshotSynced: syncResult.synced,
          snapshotDiverged: Boolean(syncResult.diverged),
          storageRevision: syncResult.storageRevision,
        })
        return true
      }

      case 'edit-attribute': {
        const parsed = await parseRequestBody(req)
        const body = parsed.kind === 'multipart' ? Object.fromEntries(parsed.formData.entries()) : parsed.data
        const avatarRef = body.avatar || body.avatar_url
        const resolved = await resolveCardByAvatar(avatarRef, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        const field = String(body.field || '').trim()
        if (!field || FORBIDDEN_KEYS.has(field)) {
          sendJson(res, 400, { ok: false, error: 'Invalid field' })
          return true
        }
        const patch = { [field]: body.value }
        const { card, syncResult } = await applyCardMutation(resolved.cardPath, resolved.workspace, sessionId, beforeDoc =>
          applyMergePatchToCard(beforeDoc, patch),
        )
        sendJson(res, 200, {
          ok: true,
          avatar: String(avatarRef || ''),
          card: toStCharacterDocument(resolved.cardPath, card, { avatar: avatarRef }),
          snapshotSynced: syncResult.synced,
        })
        return true
      }

      case 'edit': {
        const parsed = await parseRequestBody(req)
        let avatarRef = ''
        let incomingDoc = null
        let avatarBuffer = null
        if (parsed.kind === 'multipart') {
          avatarRef = String(parsed.formData.get('avatar_url') || parsed.formData.get('avatar_name') || '')
          const jsonData = parsed.formData.get('json_data')
          if (typeof jsonData === 'string' && jsonData.trim()) {
            incomingDoc = JSON.parse(jsonData)
          } else {
            incomingDoc = {}
            for (const [k, v] of parsed.formData.entries()) {
              if (typeof v === 'string' && k !== 'avatar_url') incomingDoc[k] = v
            }
          }
          const avatarFile = parsed.formData.get('avatar')
          if (avatarFile && typeof avatarFile.arrayBuffer === 'function') {
            avatarBuffer = Buffer.from(await avatarFile.arrayBuffer())
          }
        } else {
          avatarRef = String(parsed.data.avatar_url || parsed.data.avatar || '')
          incomingDoc = parsed.data.json_data
            ? (typeof parsed.data.json_data === 'string' ? JSON.parse(parsed.data.json_data) : parsed.data.json_data)
            : parsed.data
        }
        const resolved = await resolveCardByAvatar(avatarRef, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        const { syncResult } = await applyCardMutation(resolved.cardPath, resolved.workspace, sessionId, beforeDoc =>
          applyMergePatchToCard(beforeDoc, incomingDoc || {}),
        )
        if (avatarBuffer && avatarBuffer.length && typeof setCardCover === 'function') {
          await setCardCover(resolved.cardPath, avatarBuffer).catch(() => {})
        }
        sendJson(res, 200, { ok: true, snapshotSynced: syncResult.synced })
        return true
      }

      case 'edit-avatar': {
        const parsed = await parseRequestBody(req)
        let avatarRef = ''
        let imageBuffer = null
        if (parsed.kind === 'multipart') {
          avatarRef = String(parsed.formData.get('avatar_url') || parsed.formData.get('avatar_name') || '')
          const file = parsed.formData.get('avatar')
          if (file && typeof file.arrayBuffer === 'function') {
            imageBuffer = Buffer.from(await file.arrayBuffer())
          }
        } else {
          avatarRef = String(parsed.data.avatar_url || parsed.data.avatar || '')
          if (typeof parsed.data.image === 'string') {
            const cleaned = parsed.data.image.replace(/^data:[^;]+;base64,/, '')
            imageBuffer = Buffer.from(cleaned, 'base64')
          }
        }
        const resolved = await resolveCardByAvatar(avatarRef, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        if (!imageBuffer || !imageBuffer.length) {
          sendJson(res, 400, { ok: false, error: 'Missing avatar image' })
          return true
        }
        if (typeof setCardCover === 'function') {
          await setCardCover(resolved.cardPath, imageBuffer)
        } else {
          await storage.writeBinary('avatars', sanitizeFilename(avatarRef || 'avatar.png'), imageBuffer)
        }
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'duplicate': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const resolved = await resolveCardByAvatar(body.avatar_url || body.avatar, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        if (typeof duplicateCard === 'function') {
          const dup = await duplicateCard(resolved.cardPath)
          const dupPath = dup?.card?.path || dup?.path || `${resolved.cardPath}.copy`
          const dupName = dup?.card?.name || path.basename(dupPath, path.extname(dupPath))
          const newAvatar = `${dupName}.png`
          await writeAlias(newAvatar, dupPath)
          sendJson(res, 200, { path: newAvatar, cardPath: dupPath })
          return true
        }
        sendJson(res, 501, { ok: false, error: 'duplicateCard not available' })
        return true
      }

      case 'export': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const format = String(body.format || 'png').toLowerCase()
        const resolved = await resolveCardByAvatar(body.avatar_url || body.avatar, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        if (format === 'json') {
          const doc = await readFullCardDoc(resolved.cardPath, resolved.workspace)
          sendJson(res, 200, toStCharacterDocument(resolved.cardPath, doc, { avatar: body.avatar_url }))
          return true
        }
        if (typeof exportCard === 'function') {
          const exported = await exportCard(resolved.cardPath, format)
          if (exported && Buffer.isBuffer(exported.buffer || exported)) {
            const buf = Buffer.isBuffer(exported) ? exported : exported.buffer
            const ct = format === 'charx' ? 'application/zip' : 'image/png'
            res.writeHead(200, { 'Content-Type': ct, 'Content-Length': buf.length })
            res.end(buf)
            return true
          }
        }
        const img = typeof readCardImage === 'function' ? await readCardImage(resolved.cardPath).catch(() => null) : null
        const buf = Buffer.isBuffer(img) && img.length ? img : Buffer.from(BLANK_PNG_BASE64, 'base64')
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length })
        res.end(buf)
        return true
      }

      case 'chats': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const resolved = await resolveCardByAvatar(body.avatar_url || body.avatar, sessionId)
        const sessions = typeof listSessions === 'function' ? await listSessions().catch(() => []) : []
        const matched = sessions
          .filter(s => !resolved || String(s.cardPath || '') === String(resolved.cardPath))
          .map(s => ({
            file_name: `${s.title || s.sessionId || s.id}.jsonl`,
            file_id: s.sessionId || s.id,
            file_size: Number(s.fileSize || 0),
            chat_items: Number(s.messageCount || 0),
            mes: String(s.lastMessage || ''),
            last_mes: s.updatedAt ? new Date(s.updatedAt).toISOString() : '',
          }))
        sendJson(res, 200, matched)
        return true
      }

      case 'create': {
        const parsed = await parseRequestBody(req)
        let cardData = {}
        let imageBuffer = null
        if (parsed.kind === 'multipart') {
          const jsonData = parsed.formData.get('json_data')
          if (typeof jsonData === 'string' && jsonData.trim()) {
            cardData = JSON.parse(jsonData)
          } else {
            for (const [k, v] of parsed.formData.entries()) {
              if (typeof v === 'string') cardData[k] = v
            }
          }
          const avatarFile = parsed.formData.get('avatar')
          if (avatarFile && typeof avatarFile.arrayBuffer === 'function') {
            imageBuffer = Buffer.from(await avatarFile.arrayBuffer())
          }
        } else {
          cardData = parsed.data || {}
        }
        const name = String(cardData.ch_name || cardData.name || cardData.data?.name || 'New Character').trim()
        const doc = toStCharacterDocument('', {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data: {
            ...sanitizePrototypeKeys(cardData.data || {}),
            name,
            description: String(cardData.description ?? cardData.data?.description ?? ''),
            personality: String(cardData.personality ?? cardData.data?.personality ?? ''),
            scenario: String(cardData.scenario ?? cardData.data?.scenario ?? ''),
            first_mes: String(cardData.first_mes ?? cardData.data?.first_mes ?? ''),
            mes_example: String(cardData.mes_example ?? cardData.data?.mes_example ?? ''),
          },
        })
        if (typeof importCard === 'function') {
          const text = JSON.stringify(doc)
          const payload = imageBuffer && imageBuffer.length
            ? { kind: 'png', name: `${sanitizeFilename(name)}.png`, b64: Buffer.from(text, 'utf8').toString('base64'), fileB64: imageBuffer.toString('base64') }
            : { kind: 'text', name: `${sanitizeFilename(name)}.json`, text }
          const created = await importCard(payload)
          const createdPath = created?.card?.path || created?.path || ''
          const avatar = `${sanitizeFilename(name)}.png`
          if (createdPath) await writeAlias(avatar, createdPath)
          sendText(res, 200, avatar)
          return true
        }
        sendJson(res, 501, { ok: false, error: 'importCard not available' })
        return true
      }

      case 'rename': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const avatarRef = String(body.avatar_url || body.avatar || '')
        const newName = String(body.new_name || '').trim()
        if (!newName) {
          sendJson(res, 400, { ok: false, error: 'Missing new_name' })
          return true
        }
        const resolved = await resolveCardByAvatar(avatarRef, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        await applyCardMutation(resolved.cardPath, resolved.workspace, sessionId, beforeDoc =>
          applyMergePatchToCard(beforeDoc, { name: newName, data: { name: newName } }),
        )
        const newAvatar = `${sanitizeFilename(newName)}.png`
        await writeAlias(newAvatar, resolved.cardPath)
        sendJson(res, 200, { ok: true, avatar: newAvatar, name: newName })
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const avatarRef = body.avatar_url || body.avatar
        if (typeof avatarRef !== 'string' || !avatarRef.trim()) {
          sendJson(res, 400, { ok: false, error: 'Missing character avatar' })
          return true
        }
        const resolved = await resolveCardByAvatar(avatarRef, sessionId)
        if (!resolved) {
          sendJson(res, 404, { ok: false, error: 'Character not found' })
          return true
        }
        if (typeof deleteCard === 'function') {
          await deleteCard(resolved.cardPath, { deleteChats: Boolean(body.delete_chats) })
          sendJson(res, 200, { ok: true })
          return true
        }
        sendJson(res, 501, { ok: false, error: 'deleteCard not available' })
        return true
      }

      case 'import': {
        const parsed = await parseRequestBody(req)
        let payload
        if (parsed.kind === 'multipart') {
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          const fileType = String(parsed.formData.get('file_type') || '').toLowerCase()
          if (!file || typeof file.arrayBuffer !== 'function') {
            sendJson(res, 400, { ok: false, error: 'Missing card file' })
            return true
          }
          const buf = Buffer.from(await file.arrayBuffer())
          const name = sanitizeFilename(file.name || `import.${fileType || 'png'}`)
          if (fileType === 'json' || name.endsWith('.json')) {
            payload = { kind: 'text', name, text: buf.toString('utf8') }
          } else {
            try {
              payload = pngCardPayload(buf, name)
            } catch (err) {
              sendJson(res, 400, { ok: false, error: err?.message || 'Invalid PNG card' })
              return true
            }
          }
        } else {
          const data = parsed.data || {}
          const text = typeof data.card === 'string' ? data.card : JSON.stringify(data.card || data)
          payload = { kind: 'text', name: sanitizeFilename(data.name || 'import.json'), text }
        }
        if (typeof importCard === 'function') {
          const imported = await importCard(payload)
          const cardPath = imported?.card?.path || imported?.path || ''
          const fileName = `${sanitizeFilename(imported?.card?.name || path.basename(cardPath, path.extname(cardPath)) || 'imported')}.png`
          if (cardPath) await writeAlias(fileName, cardPath)
          sendJson(res, 200, { file_name: fileName, cardPath })
          return true
        }
        sendJson(res, 501, { ok: false, error: 'importCard not available' })
        return true
      }

      default:
        return false
    }
  }

  return Object.freeze({ handle, resolveCardByAvatar })
}
