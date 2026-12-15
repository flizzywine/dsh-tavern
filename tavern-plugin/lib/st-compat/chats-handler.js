import { randomUUID } from 'node:crypto'
import {
  parseRequestBody,
  sanitizeFilename,
  sendJson,
  sendText,
} from './storage.js'

export function dshChatToStJsonl(chat, userName = 'User') {
  if (!chat || typeof chat !== 'object') return []
  const charName = String(chat.cardName || chat.cardDefinitionSnapshot?.name || 'Character')
  const header = {
    user_name: userName,
    character_name: charName,
    create_date: chat.createdAt ? new Date(chat.createdAt).toISOString() : new Date().toISOString(),
    chat_metadata: {
      dsh_session_id: chat.sessionId || chat.id || '',
      note_prompt: '',
      ...(chat.chatMetadata && typeof chat.chatMetadata === 'object' ? chat.chatMetadata : {}),
    },
  }
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const rows = [header]
  for (const msg of messages) {
    const isUser = msg.role === 'user'
    const isSystem = msg.role === 'system'
    const text = typeof msg.content === 'string'
      ? msg.content
      : (typeof msg.text === 'string' ? msg.text : '')
    rows.push({
      name: isUser ? userName : (msg.name || charName),
      is_user: isUser,
      is_system: isSystem,
      send_date: msg.createdAt ? new Date(msg.createdAt).toISOString() : '',
      mes: text,
      swipes: Array.isArray(msg.swipes) ? msg.swipes : [text],
      swipe_id: Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0,
      extra: msg.extra && typeof msg.extra === 'object' ? msg.extra : {},
    })
  }
  return rows
}

export function serializeJsonl(rows) {
  return (Array.isArray(rows) ? rows : []).map(row => JSON.stringify(row)).join('\n') + '\n'
}

export function parseJsonl(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const out = []
  for (const line of lines) {
    try {
      out.push(JSON.parse(line))
    } catch {
      // Skip malformed line
    }
  }
  return out
}

export function createChatsHandler({
  storage,
  chatForSession,
  listSessions,
  saveSessionChat,
  userName = 'User',
}) {
  const GROUPS_FILE = 'groups.json'

  function charFolder(avatarOrName, fallback = 'default') {
    const raw = String(avatarOrName || '').replace(/\.(png|json|charx)$/i, '')
    return sanitizeFilename(raw, fallback)
  }

  function chatFilename(fileName, fallback = 'chat') {
    const base = String(fileName || '').replace(/\.jsonl$/i, '')
    const stem = sanitizeFilename(base, fallback)
    return stem && `${stem}.jsonl`
  }

  async function readCompatChat(charKey, fileName) {
    const rel = `${charFolder(charKey)}/${chatFilename(fileName)}`
    const buf = await storage.readBinary('chats', rel)
    if (!buf) return null
    return parseJsonl(buf.toString('utf8'))
  }

  async function writeCompatChat(charKey, fileName, rows) {
    const rel = `${charFolder(charKey)}/${chatFilename(fileName)}`
    const payload = serializeJsonl(rows)
    await storage.writeBinary('chats', rel, Buffer.from(payload, 'utf8'))
    return rel
  }

  async function readGroupChat(id) {
    const rel = chatFilename(id)
    const buf = await storage.readBinary('groupChats', rel)
    if (!buf) return null
    return parseJsonl(buf.toString('utf8'))
  }

  async function writeGroupChat(id, rows) {
    const rel = chatFilename(id)
    const payload = serializeJsonl(rows)
    await storage.writeBinary('groupChats', rel, Buffer.from(payload, 'utf8'))
    return rel
  }

  function matchesActiveSession(chat, fileName, allowNotFound = false) {
    const target = String(fileName || '').replace(/\.jsonl$/i, '').trim()
    if (!target) return true
    if (!allowNotFound && target === 'current') return true
    if (!chat || typeof chat !== 'object') return false
    const sanitizedTarget = sanitizeFilename(target, '')
    const candidates = [chat.sessionId, chat.id, chat.title, chat.chatId]
      .filter(Boolean)
      .map(v => String(v).replace(/\.jsonl$/i, '').trim())
    for (const candidate of candidates) {
      if (candidate === target) return true
      if (sanitizedTarget && sanitizeFilename(candidate, '') === sanitizedTarget) return true
    }
    return false
  }

  async function handleChats(req, res, action, { sessionId }) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'get': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const charKey = body.avatar_url || body.ch_name || ''
        const fileName = String(body.file_name || '').trim()

        // 1. Check compat storage first
        if (charKey && fileName) {
          const compat = await readCompatChat(charKey, fileName)
          if (compat) {
            sendJson(res, 200, compat)
            return true
          }
        }

        // 2. Fall back to current DSH session only when file_name is omitted or matches the active session
        if (sessionId && typeof chatForSession === 'function') {
          const chat = await chatForSession(sessionId).catch(() => null)
          if (chat && matchesActiveSession(chat, fileName, Boolean(body.allow_not_found))) {
            sendJson(res, 200, dshChatToStJsonl(chat, userName))
            return true
          }
        }

        sendJson(res, 200, [])
        return true
      }

      case 'save': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const charKey = body.avatar_url || body.ch_name || 'default'
        const fileName = body.file_name || 'chat'
        const rows = Array.isArray(body.chat) ? body.chat : []
        await writeCompatChat(charKey, fileName, rows)
        if (sessionId && typeof saveSessionChat === 'function') {
          await saveSessionChat(sessionId, rows, body).catch(() => {})
        }
        sendJson(res, 200, { result: 'ok' })
        return true
      }

      case 'rename': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const isGroup = Boolean(body.is_group)
        const orig = String(body.original_file || '').trim()
        const next = String(body.renamed_file || '').trim()
        if (!orig || !next) {
          sendJson(res, 400, { ok: false, error: 'Missing original_file or renamed_file' })
          return true
        }
        if (isGroup) {
          const exists = await storage.exists('groupChats', chatFilename(orig))
          if (exists) await storage.renameBinary('groupChats', chatFilename(orig), chatFilename(next))
        } else {
          const folder = charFolder(body.avatar_url || body.ch_name, '')
          const from = chatFilename(orig, '')
          const to = chatFilename(next, '')
          if (!folder || !from || !to) {
            sendJson(res, 400, { ok: false, error: 'Invalid character or chat filename' })
            return true
          }
          const fromRel = `${folder}/${from}`
          if (!await storage.exists('chats', fromRel)) {
            sendJson(res, 404, { ok: false, error: 'Chat not found' })
            return true
          }
          await storage.renameBinary('chats', fromRel, `${folder}/${to}`)
        }
        sendJson(res, 200, { ok: true, sanitizedFileName: chatFilename(next) })
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const folder = charFolder(body.avatar_url || body.ch_name, '')
        const file = chatFilename(String(body.chatfile || body.file_name || '').trim(), '')
        if (!folder || !file) {
          sendJson(res, 400, { ok: false, error: 'Invalid character or chat filename' })
          return true
        }
        if (!await storage.deleteBinary('chats', `${folder}/${file}`)) {
          sendJson(res, 404, { ok: false, error: 'Chat not found' })
          return true
        }
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'import': {
        const parsed = await parseRequestBody(req)
        let charKey = 'default'
        let fileName = `imported-${Date.now()}`
        let rows = []
        if (parsed.kind === 'multipart') {
          charKey = String(parsed.formData.get('avatar_url') || parsed.formData.get('character_name') || 'default')
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          if (file && typeof file.text === 'function') {
            fileName = String(file.name || fileName).replace(/\.(jsonl|json|txt)$/i, '')
            const text = await file.text()
            rows = parseJsonl(text)
            if (!rows.length && text.trim()) {
              try {
                const json = JSON.parse(text)
                rows = Array.isArray(json) ? json : [json]
              } catch {
                rows = [{ name: charKey, is_user: false, mes: text }]
              }
            }
          }
        } else {
          const body = parsed.data || {}
          charKey = body.avatar_url || body.character_name || 'default'
          fileName = body.file_name || fileName
          if (Array.isArray(body.chat)) rows = body.chat
          else if (typeof body.data === 'string') rows = parseJsonl(body.data)
        }
        await writeCompatChat(charKey, fileName, rows)
        const savedFileName = `${sanitizeFilename(fileName)}.jsonl`
        sendJson(res, 200, { ok: true, result: savedFileName, fileNames: [savedFileName] })
        return true
      }

      case 'export': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const isGroup = Boolean(body.is_group)
        const format = String(body.format || 'jsonl').toLowerCase()
        let rows = null
        if (isGroup) {
          rows = await readGroupChat(body.file || body.id)
        } else {
          rows = await readCompatChat(body.avatar_url || body.ch_name, body.file || body.file_name)
          if (!rows && sessionId && typeof chatForSession === 'function') {
            const chat = await chatForSession(sessionId).catch(() => null)
            if (chat) rows = dshChatToStJsonl(chat, userName)
          }
        }
        if (!rows) {
          sendJson(res, 404, { ok: false, error: 'Chat not found' })
          return true
        }
        if (format === 'txt') {
          const text = rows
            .filter(r => typeof r.mes === 'string')
            .map(r => `${r.name || (r.is_user ? userName : 'Character')}: ${r.mes}`)
            .join('\n\n')
          sendText(res, 200, text)
          return true
        }
        sendJson(res, 200, { result: serializeJsonl(rows) })
        return true
      }

      case 'search': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const query = String(body.query || '').trim().toLowerCase()
        const results = []
        const files = await storage.listFilesRecursive('chats')
        const targetFolder = body.avatar_url ? charFolder(body.avatar_url) : ''
        for (const rel of files) {
          if (!rel.endsWith('.jsonl')) continue
          if (targetFolder && !rel.startsWith(`${targetFolder}/`)) continue
          const buf = await storage.readBinary('chats', rel)
          if (!buf) continue
          const rows = parseJsonl(buf.toString('utf8'))
          const messages = rows.filter(r => typeof r.mes === 'string')
          const hit = !query || messages.some(r => r.mes.toLowerCase().includes(query))
          if (hit) {
            const last = messages.at(-1)
            results.push({
              file_name: rel.split('/').at(-1),
              folder: rel.split('/')[0],
              chat_items: messages.length,
              mes: last?.mes || '',
              last_mes: last?.send_date || '',
            })
          }
        }
        // Also search current session if applicable
        if (sessionId && typeof chatForSession === 'function') {
          const chat = await chatForSession(sessionId).catch(() => null)
          if (chat && Array.isArray(chat.messages)) {
            const hit = !query || chat.messages.some(m => String(m.content || m.text || '').toLowerCase().includes(query))
            if (hit) {
              const last = chat.messages.at(-1)
              results.push({
                file_name: `${chat.title || chat.sessionId || chat.id}.jsonl`,
                file_id: chat.sessionId || chat.id,
                chat_items: chat.messages.length,
                mes: String(last?.content || last?.text || ''),
                last_mes: chat.updatedAt ? new Date(chat.updatedAt).toISOString() : '',
              })
            }
          }
        }
        sendJson(res, 200, results)
        return true
      }

      case 'recent': {
        const parsed = await parseRequestBody(req)
        const max = Math.max(1, Math.min(200, Number(parsed.data?.max) || 20))
        const items = []
        if (typeof listSessions === 'function') {
          const sessions = await listSessions().catch(() => [])
          for (const s of sessions || []) {
            items.push({
              avatar: s.cardName ? `${s.cardName}.png` : '',
              file_name: `${s.title || s.sessionId || s.id}.jsonl`,
              file_id: s.sessionId || s.id,
              last_mes: s.updatedAt ? new Date(s.updatedAt).toISOString() : '',
              updatedAt: Number(s.updatedAt || 0),
              mes: String(s.lastMessage || ''),
              chat_items: Number(s.messageCount || 0),
            })
          }
        }
        const compatFiles = await storage.listFilesRecursive('chats')
        for (const rel of compatFiles) {
          if (!rel.endsWith('.jsonl')) continue
          const info = await storage.statFile('chats', rel)
          items.push({
            avatar: `${rel.split('/')[0]}.png`,
            file_name: rel.split('/').at(-1),
            last_mes: info ? new Date(info.mtimeMs).toISOString() : '',
            updatedAt: info ? info.mtimeMs : 0,
          })
        }
        items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        sendJson(res, 200, items.slice(0, max))
        return true
      }

      case 'group/get': {
        const parsed = await parseRequestBody(req)
        const id = String(parsed.data?.id || '').trim()
        if (!id) {
          sendJson(res, 200, [])
          return true
        }
        const rows = await readGroupChat(id)
        sendJson(res, 200, rows || [])
        return true
      }

      case 'group/save': {
        const parsed = await parseRequestBody(req)
        const id = String(parsed.data?.id || '').trim()
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'Missing group chat id' })
          return true
        }
        const rows = Array.isArray(parsed.data?.chat) ? parsed.data.chat : []
        await writeGroupChat(id, rows)
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'group/delete': {
        const parsed = await parseRequestBody(req)
        const id = String(parsed.data?.id || '').trim()
        if (id) await storage.deleteBinary('groupChats', chatFilename(id))
        sendJson(res, 200, { ok: true })
        return true
      }

      case 'group/import': {
        const parsed = await parseRequestBody(req)
        let id = `group-${Date.now()}`
        let rows = []
        if (parsed.kind === 'multipart') {
          const file = parsed.formData.get('avatar') || parsed.formData.get('file')
          if (file && typeof file.text === 'function') {
            id = String(file.name || id).replace(/\.jsonl$/i, '')
            rows = parseJsonl(await file.text())
          }
        } else {
          id = String(parsed.data?.id || id)
          rows = Array.isArray(parsed.data?.chat) ? parsed.data.chat : parseJsonl(parsed.data?.data || '')
        }
        await writeGroupChat(id, rows)
        sendJson(res, 200, { result: sanitizeFilename(id) })
        return true
      }

      case 'group/info': {
        const parsed = await parseRequestBody(req)
        const id = String(parsed.data?.id || '').trim()
        const rows = id ? await readGroupChat(id) : null
        const info = id ? await storage.statFile('groupChats', chatFilename(id)) : null
        const messages = (rows || []).filter(r => typeof r.mes === 'string')
        sendJson(res, 200, {
          message_count: messages.length,
          file_size: info ? info.size : 0,
          last_mes: messages.at(-1)?.send_date || '',
        })
        return true
      }

      default:
        return false
    }
  }

  async function handleGroups(req, res, action) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'all': {
        const groups = await storage.readJson(GROUPS_FILE, [])
        sendJson(res, 200, Array.isArray(groups) ? groups : [])
        return true
      }

      case 'create': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const group = {
          id: String(body.id || randomUUID()),
          name: String(body.name || 'New Group'),
          members: Array.isArray(body.members) ? body.members : [],
          avatar_url: String(body.avatar_url || ''),
          allow_self_responses: Boolean(body.allow_self_responses),
          activation_strategy: Number(body.activation_strategy || 0),
          disabled_members: Array.isArray(body.disabled_members) ? body.disabled_members : [],
          chat_id: String(body.chat_id || `${Date.now()}`),
          chats: Array.isArray(body.chats) ? body.chats : [],
          fav: Boolean(body.fav),
          date_last_chat: Date.now(),
          ...body,
        }
        await storage.updateJson(GROUPS_FILE, [], list => {
          const arr = Array.isArray(list) ? list : []
          arr.push(group)
          return arr
        })
        sendJson(res, 200, group)
        return true
      }

      case 'edit': {
        const parsed = await parseRequestBody(req)
        const body = parsed.data || {}
        const id = String(body.id || '')
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'Missing group id' })
          return true
        }
        let updated = null
        await storage.updateJson(GROUPS_FILE, [], list => {
          const arr = Array.isArray(list) ? list : []
          const idx = arr.findIndex(g => String(g.id) === id)
          if (idx >= 0) {
            arr[idx] = { ...arr[idx], ...body, id }
            updated = arr[idx]
          }
          return arr
        })
        if (!updated) {
          sendJson(res, 404, { ok: false, error: 'Group not found' })
          return true
        }
        sendJson(res, 200, updated)
        return true
      }

      case 'delete': {
        const parsed = await parseRequestBody(req)
        const id = String(parsed.data?.id || '')
        await storage.updateJson(GROUPS_FILE, [], list =>
          (Array.isArray(list) ? list : []).filter(g => String(g.id) !== id),
        )
        sendJson(res, 200, { ok: true })
        return true
      }

      default:
        return false
    }
  }

  async function handle(req, res, pathname, context) {
    if (pathname.startsWith('/api/chats/')) {
      return await handleChats(req, res, pathname.slice('/api/chats/'.length), context)
    }
    if (pathname.startsWith('/api/groups/')) {
      return await handleGroups(req, res, pathname.slice('/api/groups/'.length))
    }
    return false
  }

  return Object.freeze({ handle })
}
