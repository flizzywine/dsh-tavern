// SillyTavern 酒馆助手（JS-Slash-Runner）迁移插件生成器与数据清洗工具。
// 生成的 JSON 脚本可直接导入酒馆助手，在 SillyTavern 内批量勾选角色与聊天记录并打包为 `.dshtransfer`。

import { createChatImportSelection } from './chat-import-selection.js'

export const MIGRATION_HELPER_SCRIPT_ID = 'dsh-tavern-migration-helper'
export const MIGRATION_HELPER_SCRIPT_NAME = 'dsh-tavern迁移助手'
export const MIGRATION_HELPER_BUTTON_NAME = '📦 DSH 迁移导出'
export const MIGRATION_HELPER_FILENAME = '酒馆助手脚本-dsh-tavern迁移助手.json'

/**
 * 构建在浏览器与 Node 环境均可独立运行的迁移核心函数集合。
 * 通过函数序列化注入到酒馆助手脚本 iframe 中，保证线上脚本与单测逻辑完全同源。
 */
export function createMigrationHelperCore() {
  const str = value => typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
  const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const finiteNum = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback
  const rotr = (value, bits) => (value >>> bits) | (value << (32 - bits))

  function safeFileName(value, fallback = 'untitled') {
    const cleaned = str(value).replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ').replace(/\s{2,}/g, ' ').replace(/[. ]+$/g, '').trim().slice(0, 80)
    return cleaned || fallback
  }

  function utf8Bytes(input) {
    if (input instanceof Uint8Array) return input
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    return new TextEncoder().encode(str(input))
  }

  function concatBytes(parts) {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let at = 0
    for (const part of parts) { out.set(part, at); at += part.length }
    return out
  }

  // 纯 JS SHA-256：兼容 SillyTavern 局域网 HTTP 环境（非 Secure Context 下无 crypto.subtle）。
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ])

  function sha256Hex(input) {
    const data = utf8Bytes(input)
    const padLen = (data.length + 9 + 63) & ~63
    const padded = new Uint8Array(padLen)
    padded.set(data, 0)
    padded[data.length] = 0x80
    const view = new DataView(padded.buffer)
    view.setUint32(padLen - 8, Math.floor((data.length * 8) / 0x100000000), false)
    view.setUint32(padLen - 4, (data.length * 8) >>> 0, false)

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19
    const w = new Uint32Array(64)
    for (let offset = 0; offset < padLen; offset += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
      for (let i = 16; i < 64; i++) {
        const v0 = w[i - 15], v1 = w[i - 2]
        const s0 = rotr(v0, 7) ^ rotr(v0, 18) ^ (v0 >>> 3)
        const s1 = rotr(v1, 17) ^ rotr(v1, 19) ^ (v1 >>> 10)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
        const temp1 = (h + S1 + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
        const temp2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
        h = g; g = f; f = e; e = (d + temp1) >>> 0
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(n => n.toString(16).padStart(8, '0')).join('')
  }

  const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
    let value = index
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    return value >>> 0
  })

  function crc32(bytes) {
    let value = 0xffffffff
    for (let i = 0; i < bytes.length; i++) value = CRC_TABLE[(value ^ bytes[i]) & 0xff] ^ (value >>> 8)
    return (value ^ 0xffffffff) >>> 0
  }

  const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  function base64FromBytes(bytes) {
    let out = ''
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0
      const n = (a << 16) | (b << 8) | c
      out += BASE64_ALPHABET[(n >>> 18) & 63] + BASE64_ALPHABET[(n >>> 12) & 63]
        + (i + 1 < bytes.length ? BASE64_ALPHABET[(n >>> 6) & 63] : '=')
        + (i + 2 < bytes.length ? BASE64_ALPHABET[n & 63] : '=')
    }
    return out
  }

  const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const isPngBytes = bytes => bytes instanceof Uint8Array && bytes.length > 8 && PNG_SIG.every((v, i) => bytes[i] === v)

  function pngCardTextChunk(keyword, text) {
    const data = utf8Bytes(keyword + String.fromCharCode(0) + base64FromBytes(utf8Bytes(text)))
    const chunk = new Uint8Array(data.length + 12)
    const view = new DataView(chunk.buffer)
    view.setUint32(0, data.length, false)
    chunk.set([0x74, 0x45, 0x58, 0x74], 4)
    chunk.set(data, 8)
    view.setUint32(data.length + 8, crc32(chunk.subarray(4, data.length + 8)), false)
    return chunk
  }

  // 角色头像（卡面）PNG 换上清洗后的卡数据：去掉原有文本块，在 IEND 前写入 chara 与 ccv3。
  function pngWithCardText(png, cardText) {
    if (!isPngBytes(png)) return null
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
    const parts = [png.subarray(0, 8)]
    for (let offset = 8; offset + 12 <= png.length;) {
      const length = view.getUint32(offset, false)
      const type = String.fromCharCode(png[offset + 4], png[offset + 5], png[offset + 6], png[offset + 7])
      const end = offset + 12 + length
      if (end > png.length) return null
      if (type === 'IEND') {
        parts.push(pngCardTextChunk('chara', cardText), pngCardTextChunk('ccv3', cardText), png.subarray(offset, end))
        return concatBytes(parts)
      }
      if (type !== 'tEXt' && type !== 'zTXt' && type !== 'iTXt') parts.push(png.subarray(offset, end))
      offset = end
    }
    return null
  }

  function writeZipStored(entries) {
    const localParts = [], centralParts = []
    let offset = 0
    for (const entry of entries) {
      const nameBytes = utf8Bytes(entry.path), dataBytes = utf8Bytes(entry.content), crc = crc32(dataBytes)
      const header = new Uint8Array(30), hv = new DataView(header.buffer)
      hv.setUint32(0, 0x04034b50, true); hv.setUint16(4, 20, true); hv.setUint16(6, 0x0800, true)
      hv.setUint16(12, 0x0021, true); hv.setUint32(14, crc, true)
      hv.setUint32(18, dataBytes.length, true); hv.setUint32(22, dataBytes.length, true); hv.setUint16(26, nameBytes.length, true)

      const central = new Uint8Array(46), cv = new DataView(central.buffer)
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true)
      central.set(header.subarray(4, 30), 6); cv.setUint32(42, offset, true)

      localParts.push(header, nameBytes, dataBytes)
      centralParts.push(central, nameBytes)
      offset += header.length + nameBytes.length + dataBytes.length
    }
    const centralLength = centralParts.reduce((sum, part) => sum + part.length, 0)
    const eocd = new Uint8Array(22), ev = new DataView(eocd.buffer)
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true)
    ev.setUint16(10, entries.length, true); ev.setUint32(12, centralLength, true); ev.setUint32(16, offset, true)
    return concatBytes([...localParts, ...centralParts, eocd])
  }

  function pickMvuSnapshot(rawVar) {
    if (!isPlainObject(rawVar) || !isPlainObject(rawVar.stat_data)) return null
    return {
      stat_data: rawVar.stat_data,
      ...(isPlainObject(rawVar.schema) ? { schema: rawVar.schema } : {}),
      ...(isPlainObject(rawVar.initialized_lorebooks) ? { initialized_lorebooks: rawVar.initialized_lorebooks } : {}),
      ...(rawVar.display_data !== undefined ? { display_data: rawVar.display_data } : {}),
      ...(rawVar.delta_data !== undefined ? { delta_data: rawVar.delta_data } : {})
    }
  }

  // 清洗并转换单份 SillyTavern 聊天记录为 DSH Tavern `parseChatHistory` 兼容的 JSONL。
  function sanitizeSillyTavernChatForDsh(rawInput, options = {}) {
    const maxMessages = Number(options.maxMessages) >= 1 ? Math.floor(Number(options.maxMessages)) : 5000
    const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 24 * 1024 * 1024
    const selection = createChatImportSelection({ recoverInvalidSwipe: true })
    const { counts } = selection
    const rows = []
    function addRow(row) {
      if (isPlainObject(row)) rows.push(row)
      else counts.malformed++
    }
    if (typeof rawInput === 'string') {
      for (const line of rawInput.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try { addRow(JSON.parse(trimmed)) } catch { counts.malformed++ }
      }
    } else if (Array.isArray(rawInput)) {
      for (const item of rawInput) addRow(item)
    }

    const first = rows[0]
    const rawHeader = first && (Object.hasOwn(first, 'chat_metadata') || Object.hasOwn(first, 'user_name')
      || Object.hasOwn(first, 'character_name') || (typeof first.mes !== 'string' && !Array.isArray(first.swipes))) ? rows.shift() : null

    const fallbackAssistant = str(rows.find(r => r && r.is_user === false && r.is_system !== true && str(r.name).trim())?.name).trim()
    const fallbackUser = str(rows.find(r => r && r.is_user === true && str(r.name).trim())?.name).trim()
    const characterName = str(options.characterName || rawHeader?.character_name || rawHeader?.chat_metadata?.character_name || fallbackAssistant || '未命名角色').trim()
    const userName = str(options.userName || rawHeader?.user_name || fallbackUser || '你').trim()

    const header = {
      user_name: userName,
      character_name: characterName,
      create_date: str(rawHeader?.create_date || new Date().toISOString()),
      chat_metadata: {
        ...(isPlainObject(rawHeader?.chat_metadata) ? rawHeader.chat_metadata : {}),
        character_name: characterName,
        ...(options.characterAvatar ? { character_avatar: str(options.characterAvatar) } : {})
      }
    }

    const cleanedMessages = []
    let hasMvu = false
    for (const [index, row] of rows.entries()) {
      if (row.is_system === true || row.extra?.type === 'narrator') { counts.system++; continue }
      const selected = selection.select(row, index + (rawHeader ? 2 : 1))
      if (!selected) continue
      const { mes, swipe, rawSwipe, snapshot } = selected
      if (swipe !== rawSwipe) counts.adjusted++
      const isUser = Boolean(row.is_user)
      const speakerName = isUser ? (str(row.name).trim() || userName) : characterName
      const validVar = pickMvuSnapshot(snapshot)
      if (validVar) hasMvu = true
      cleanedMessages.push({
        name: speakerName, is_user: isUser, is_system: false, send_date: str(row.send_date || ''),
        mes, swipe_id: 0, swipes: [mes], ...(validVar ? { variables: [validVar] } : {}),
        ...(validVar && row.dsh_from_truncated_history === true ? { dsh_from_truncated_history: true } : {})
      })
    }

    // The importer applies the header snapshot to the last message only if no row has one.
    if (!hasMvu && cleanedMessages.length) hasMvu = Boolean(pickMvuSnapshot(header.chat_metadata.variables))

    // Leave leading gaps for the importer's card-initialization policy. When trimming,
    // carry only the latest state from the removed prefix into the retained tail.
    const finalMessages = cleanedMessages
    function trimEarly(amount) {
      const start = !finalMessages[0].is_user && finalMessages.length - amount > 1 ? 1 : 0
      const removed = finalMessages.splice(start, amount)
      const next = finalMessages[start]
      if (!next.variables) {
        const prior = removed.findLast(message => message.variables)
        if (prior) {
          next.variables = prior.variables
          next.dsh_from_truncated_history = true
        }
      }
      counts.truncated += amount
    }
    if (finalMessages.length > maxMessages) trimEarly(finalMessages.length - maxMessages)
    // Trim in batches instead of serializing the whole history for each removed row.
    const lineBytes = row => utf8Bytes(JSON.stringify(row)).length + 1
    let messageBytes = finalMessages.reduce((sum, row) => sum + lineBytes(row), 0)
    while (true) {
      const losses = Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0))
      if (Object.keys(losses).length) header.dsh_migration = losses
      let excess = lineBytes(header) + messageBytes - maxBytes
      if (excess <= 0) break
      if (finalMessages.length <= 1) throw new Error('聊天头部或最后一条消息超过文件大小上限，无法完整导出')
      const start = !finalMessages[0].is_user && finalMessages.length > 2 ? 1 : 0
      let end = start
      while (excess > 0 && end < finalMessages.length - 1) {
        const size = lineBytes(finalMessages[end++])
        messageBytes -= size
        excess -= size
      }
      // The first retained row may gain an inherited snapshot.
      const before = lineBytes(finalMessages[end])
      trimEarly(end - start)
      messageBytes += lineBytes(finalMessages[start]) - before
    }
    const jsonl = [header, ...finalMessages].map(row => JSON.stringify(row)).join('\n') + '\n'

    const turns = finalMessages.filter(msg => !msg.is_user).length
    return {
      usable: finalMessages.length > 0, jsonl, header, messages: finalMessages,
      messageCount: finalMessages.length, turns, turnCount: turns, truncatedCount: counts.truncated,
      characterName, userName, hasMvu, skippedCount: counts.system + counts.empty + counts.malformed, warnings: selection.warnings()
    }
  }

  // 将 SillyTavern 世界书（entries 对象或数组）转换为符合 DSH Tavern 人物卡校验的 V2/V3 `character_book`。
  function convertWorldInfoToCharacterBook(rawBook, fallbackName = '') {
    if (!isPlainObject(rawBook)) return null
    const rawEntries = Array.isArray(rawBook.entries) ? rawBook.entries : (isPlainObject(rawBook.entries) ? Object.values(rawBook.entries) : [])
    const POSITIONS = ['before_char', 'after_char', 'an_top', 'an_bottom', 'at_depth', 'em_top', 'em_bottom']
    const keyList = (a, b) => Array.isArray(a) ? a.map(str).filter(Boolean) : (Array.isArray(b) ? b.map(str).filter(Boolean) : [])
    const entries = []
    rawEntries.forEach((entry, index) => {
      if (!isPlainObject(entry)) return
      const extIn = isPlainObject(entry.extensions) ? entry.extensions : {}
      const rawPos = entry.position
      entries.push({
        id: Number.isInteger(entry.id) ? entry.id : (Number.isInteger(entry.uid) ? entry.uid : index),
        keys: keyList(entry.keys, entry.key),
        secondary_keys: keyList(entry.secondary_keys, entry.keysecondary),
        comment: str(entry.comment || entry.name || ''),
        content: str(entry.content || ''),
        constant: Boolean(entry.constant),
        selective: entry.selective !== false,
        insertion_order: finiteNum(entry.insertion_order, finiteNum(entry.order, 100)),
        enabled: typeof entry.enabled === 'boolean' ? entry.enabled : entry.disable !== true,
        position: typeof rawPos === 'string' && rawPos ? rawPos : (POSITIONS[Number(rawPos)] || 'before_char'),
        extensions: {
          ...extIn,
          position: typeof rawPos === 'number' ? rawPos : finiteNum(extIn.position, 0),
          depth: finiteNum(entry.depth ?? extIn.depth, 4),
          role: finiteNum(entry.role ?? extIn.role, 0),
          selectiveLogic: finiteNum(entry.selectiveLogic ?? extIn.selectiveLogic, 0),
          probability: finiteNum(entry.probability ?? extIn.probability, 100),
          useProbability: Boolean(entry.useProbability ?? extIn.useProbability ?? true),
          exclude_recursion: Boolean(entry.excludeRecursion ?? extIn.exclude_recursion ?? false),
          prevent_recursion: Boolean(entry.preventRecursion ?? extIn.prevent_recursion ?? false),
          delay_until_recursion: Boolean(entry.delayUntilRecursion ?? extIn.delay_until_recursion ?? false),
          display_index: finiteNum(entry.displayIndex ?? extIn.display_index, index)
        }
      })
    })
    return {
      name: str(rawBook.name || fallbackName || ''),
      description: str(rawBook.description || ''),
      scan_depth: finiteNum(rawBook.scan_depth ?? rawBook.scanDepth, 4),
      token_budget: finiteNum(rawBook.token_budget ?? rawBook.tokenBudget, 2048),
      recursive_scanning: Boolean(rawBook.recursive_scanning ?? rawBook.recursive ?? false),
      extensions: isPlainObject(rawBook.extensions) ? rawBook.extensions : {},
      entries
    }
  }

  // 将 SillyTavern 角色对象（v1/v2/v3）规范化为符合 DSH Tavern 校验的 `chara_card_v3` JSON 对象。
  function normalizeSillyTavernCardForDsh(rawChar, standaloneWorldbook = null) {
    let base = isPlainObject(rawChar) ? rawChar : {}
    if (typeof base.json_data === 'string' && base.json_data.trim()) {
      try { const parsed = JSON.parse(base.json_data); if (isPlainObject(parsed)) base = { ...base, ...parsed } } catch {}
    }
    const data = isPlainObject(base.data) ? { ...base, ...base.data } : { ...base }
    const name = str(data.name || base.name || '未命名角色').trim() || '未命名角色'
    const stringList = value => Array.isArray(value) ? value.map(str).filter(s => s.trim() !== '') : []

    const givenBook = isPlainObject(standaloneWorldbook?.characterBook) ? standaloneWorldbook.characterBook : standaloneWorldbook
    let characterBook = isPlainObject(data.character_book)
      ? convertWorldInfoToCharacterBook(data.character_book, str(data.character_book.name || data.extensions?.world || name)) : null
    if ((!characterBook?.entries?.length) && isPlainObject(givenBook)) {
      characterBook = convertWorldInfoToCharacterBook(givenBook, str(givenBook.name || data.extensions?.world || name))
    }

    const extensions = { ...(isPlainObject(base.extensions) ? base.extensions : {}), ...(isPlainObject(data.extensions) ? data.extensions : {}) }
    if (Array.isArray(extensions.tavern_helper)) {
      extensions.tavern_helper = Object.fromEntries(extensions.tavern_helper.filter(item => Array.isArray(item) && typeof item[0] === 'string' && item.length >= 2).map(([k, v]) => [k, v]))
    }
    if (isPlainObject(extensions.tavern_helper)) {
      const th = { ...extensions.tavern_helper }
      if (th.variables !== undefined && !isPlainObject(th.variables)) delete th.variables
      if (th.scripts !== undefined && !Array.isArray(th.scripts)) delete th.scripts
      extensions.tavern_helper = th
    } else if (extensions.tavern_helper !== undefined) delete extensions.tavern_helper

    const normalizedData = {
      name, description: str(data.description), personality: str(data.personality), scenario: str(data.scenario),
      first_mes: str(data.first_mes), mes_example: str(data.mes_example), creator_notes: str(data.creator_notes ?? data.creatorcomment),
      system_prompt: str(data.system_prompt), post_history_instructions: str(data.post_history_instructions),
      creator: str(data.creator), character_version: str(data.character_version || '1.0'),
      tags: stringList(data.tags),
      alternate_greetings: Array.isArray(data.alternate_greetings) ? data.alternate_greetings.map(str) : [],
      group_only_greetings: stringList(data.group_only_greetings),
      extensions,
      ...(characterBook ? { character_book: characterBook } : {})
    }
    return {
      spec: 'chara_card_v3', spec_version: '3.0', name,
      description: normalizedData.description, personality: normalizedData.personality, scenario: normalizedData.scenario,
      first_mes: normalizedData.first_mes, mes_example: normalizedData.mes_example, creatorcomment: normalizedData.creator_notes,
      tags: normalizedData.tags, data: normalizedData
    }
  }

  // 将收集好的人物卡、世界书、SillyTavern 聊天记录打包为标准 `.dshtransfer` 字节流与清单。
  function packMigrationTransferBundle({
    name = 'SillyTavern迁移备份', createdAt = Date.now(),
    sourceTavern = 'SillyTavern (dsh-tavern迁移助手)', platform = 'web',
    cards = [], worldbooks = [], chats = []
  } = {}) {
    const usedEntries = new Set(), zipEntries = [], partMap = new Map()
    function uniqueEntry(rawEntry) {
      const slash = rawEntry.lastIndexOf('/'), dir = slash >= 0 ? rawEntry.slice(0, slash + 1) : '', base = slash >= 0 ? rawEntry.slice(slash + 1) : rawEntry
      const dot = base.lastIndexOf('.'), stem = dot > 0 ? base.slice(0, dot) : base, ext = dot > 0 ? base.slice(dot) : ''
      let candidate = dir + stem + ext, index = 2
      while (usedEntries.has(candidate.toLowerCase())) candidate = dir + stem + ' (' + index++ + ')' + ext
      usedEntries.add(candidate.toLowerCase())
      return candidate
    }
    function addPartItem(kind, label, item, fallbackExt) {
      const defaultExt = item.content instanceof Uint8Array && kind === 'cards' ? '.png' : fallbackExt
      const rawFileName = str(item.fileName || item.title || item.key || 'item').replace(/\.(json|png)$/i, kind === 'cards' ? '' : '$&')
      const stem = rawFileName.toLowerCase().endsWith(defaultExt.toLowerCase()) ? rawFileName.slice(0, -defaultExt.length) : rawFileName
      const entry = uniqueEntry('parts/' + kind + '/' + safeFileName(stem, kind) + defaultExt)
      const bytes = utf8Bytes(item.content)
      const part = partMap.get(kind) || { kind, label, bytes: 0, items: [] }
      partMap.set(kind, part)
      part.bytes += bytes.length
      part.items.push({ key: str(item.key || entry), title: str(item.title || stem), bytes: bytes.length, sha256: sha256Hex(bytes), entry })
      zipEntries.push({ path: entry, content: bytes })
    }
    for (const card of cards) addPartItem('cards', '人物卡', card, '.json')
    for (const wb of worldbooks) addPartItem('worldbooks', '世界书', wb, '.json')
    for (const chat of chats) addPartItem('chats', '对话与存档', chat, '.jsonl')

    const parts = [...partMap.values()].filter(p => p.items.length > 0)
    const cleanName = safeFileName(name, 'SillyTavern迁移备份')
    const manifest = {
      spec: 'dsh-tavern.transfer', version: 1, name: cleanName,
      createdAt: Number(createdAt) || Date.now(),
      source: { tavern: str(sourceTavern), platform: str(platform) }, parts,
      totals: { items: parts.reduce((s, p) => s + p.items.length, 0), bytes: parts.reduce((s, p) => s + p.bytes, 0) }
    }
    return {
      manifest,
      filename: cleanName + '.dshtransfer',
      bytes: writeZipStored([{ path: 'manifest.json', content: utf8Bytes(JSON.stringify(manifest, null, 2) + '\n') }, ...zipEntries])
    }
  }

  return {
    str, isPlainObject, safeFileName, utf8Bytes, sha256Hex, crc32, writeZipStored,
    pngWithCardText, sanitizeSillyTavernChatForDsh, convertWorldInfoToCharacterBook,
    normalizeSillyTavernCardForDsh, packMigrationTransferBundle
  }
}

const core = createMigrationHelperCore()
export const sanitizeSillyTavernChatForDsh = core.sanitizeSillyTavernChatForDsh
export const convertWorldInfoToCharacterBook = core.convertWorldInfoToCharacterBook
export const normalizeSillyTavernCardForDsh = core.normalizeSillyTavernCardForDsh
export const packMigrationTransferBundle = core.packMigrationTransferBundle
export const pngWithCardText = core.pngWithCardText
export const sha256Hex = core.sha256Hex

/**
 * 生成运行在酒馆助手（JS-Slash-Runner）脚本沙箱内的完整前端与批量导出代码。
 */
export function buildMigrationHelperScriptContent() {
  return `(function () {
  'use strict';

  const createChatImportSelection = ${createChatImportSelection.toString()};
  const createMigrationHelperCore = ${createMigrationHelperCore.toString()};
  const {
    str, isPlainObject, safeFileName, utf8Bytes, pngWithCardText,
    sanitizeSillyTavernChatForDsh, normalizeSillyTavernCardForDsh, packMigrationTransferBundle
  } = createMigrationHelperCore();

  const BUTTON_NAME = ${JSON.stringify(MIGRATION_HELPER_BUTTON_NAME)};
  const MODAL_ID = 'dsh-tavern-migration-modal-root';
  const EXT_MENU_ITEM_ID = 'dsh-tavern-migration-ext-item';
  const STYLE_ID = 'dsh-tavern-migration-style';

  function getHostWindow() {
    try { return window.parent && window.parent !== window ? window.parent : window; } catch { return window; }
  }

  function getStContext() {
    const host = getHostWindow();
    if (typeof SillyTavern !== 'undefined' && typeof SillyTavern.getContext === 'function') return SillyTavern.getContext();
    if (host.SillyTavern && typeof host.SillyTavern.getContext === 'function') return host.SillyTavern.getContext();
    return typeof SillyTavern !== 'undefined' ? SillyTavern : (host.SillyTavern || {});
  }

  function notify(type, message, title) {
    const t = getHostWindow().toastr || (typeof toastr !== 'undefined' ? toastr : null);
    if (t && typeof t[type] === 'function') t[type](message, title || 'DSH Tavern 迁移助手');
    else console.log('[DSH Tavern 迁移助手]', type, message);
  }

  async function stFetchJson(url, body) {
    const ctx = getStContext();
    const headers = Object.assign({ 'Content-Type': 'application/json' }, typeof ctx.getRequestHeaders === 'function' ? ctx.getRequestHeaders() : {});
    const response = await getHostWindow().fetch(url, { method: 'POST', headers, body: JSON.stringify(body || {}) });
    if (!response.ok) throw new Error('请求 ' + url + ' 失败 (HTTP ' + response.status + ')');
    return await response.json();
  }

  async function loadAllCharacters() {
    const ctx = getStContext();
    if (typeof ctx.getCharacters === 'function' && (!Array.isArray(ctx.characters) || !ctx.characters.length)) {
      try { await ctx.getCharacters(); } catch {}
    }
    const chars = Array.isArray(ctx.characters) ? ctx.characters : [];
    const currentAvatar = ctx.characterId !== undefined && chars[ctx.characterId] ? chars[ctx.characterId].avatar : '';
    return chars.map((ch, index) => ({
      index, avatar: str(ch.avatar),
      name: str(ch.name || ch.data?.name).trim() || str(ch.avatar).replace(/\\.[^.]+$/, '') || '未命名角色',
      currentChat: str(ch.chat),
      worldName: str(ch.data?.extensions?.world || ch.extensions?.world || ''),
      isCurrent: Boolean(currentAvatar && ch.avatar === currentAvatar),
      raw: ch
    })).filter(ch => ch.avatar);
  }

  async function fetchCharacterChats(charItem) {
    try {
      const data = await stFetchJson('/api/characters/chats', { avatar_url: charItem.avatar });
      if (!data || data.error) return [];
      const list = Array.isArray(data) ? data : (isPlainObject(data) ? Object.values(data) : []);
      return list.filter(item => isPlainObject(item) && str(item.file_name).trim()).map(item => {
        const rawName = str(item.file_name).trim();
        return {
          fileName: rawName.endsWith('.jsonl') ? rawName : rawName + '.jsonl',
          fileId: rawName.replace(/\\.jsonl$/i, ''),
          fileSize: str(item.file_size || ''),
          chatItems: Number(item.chat_items) || 0,
          lastMes: item.last_mes || '',
          preview: str(item.mes || '').slice(0, 80)
        };
      });
    } catch (err) {
      console.warn('[DSH迁移助手] 获取角色聊天列表失败:', charItem.name, err);
      return [];
    }
  }

  async function fetchSingleChatContent(charItem, chatMeta) {
    const ctx = getStContext();
    try {
      const rows = await stFetchJson('/api/chats/get', { ch_name: charItem.name, file_name: chatMeta.fileId, avatar_url: charItem.avatar });
      if (Array.isArray(rows) && rows.length > 0) return rows;
    } catch {}
    try {
      const exported = await stFetchJson('/api/chats/export', { file: chatMeta.fileName, avatar_url: charItem.avatar, format: 'jsonl', exportfilename: chatMeta.fileName });
      if (exported && typeof exported.result === 'string' && exported.result.trim()) return exported.result;
    } catch {}
    if (charItem.isCurrent && Array.isArray(ctx.chat) && ctx.chat.length > 0) {
      const currentId = typeof ctx.getCurrentChatId === 'function' ? str(ctx.getCurrentChatId()) : str(ctx.chatId || charItem.currentChat);
      if (!currentId || currentId.replace(/\\.jsonl$/i, '') === chatMeta.fileId) {
        return [{ user_name: str(ctx.name1 || '你'), character_name: charItem.name, chat_metadata: isPlainObject(ctx.chatMetadata) ? ctx.chatMetadata : {} }, ...ctx.chat];
      }
    }
    throw new Error('无法读取聊天记录：' + chatMeta.fileName);
  }

  async function fetchFullCharacterData(charItem) {
    const ctx = getStContext();
    if (charItem.raw?.shallow && typeof ctx.unshallowCharacter === 'function') {
      try { await ctx.unshallowCharacter(String(charItem.index)); } catch {}
    }
    try {
      const full = await stFetchJson('/api/characters/get', { avatar_url: charItem.avatar });
      if (isPlainObject(full) && (full.name || full.data)) return full;
    } catch {}
    return (Array.isArray(ctx.characters) && ctx.characters[charItem.index]) || charItem.raw;
  }

  async function fetchCharacterAvatar(charItem) {
    const avatar = str(charItem?.avatar);
    if (!/\\.png$/i.test(avatar)) return null;
    try {
      const ctx = getStContext();
      const headers = typeof ctx.getRequestHeaders === 'function' ? Object.assign({}, ctx.getRequestHeaders()) : {};
      delete headers['Content-Type'];
      const response = await getHostWindow().fetch('/characters/' + encodeURIComponent(avatar), { headers, cache: 'no-store' });
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
    } catch { return null; }
  }

  async function fetchWorldbookData(worldName) {
    if (!worldName) return null;
    const ctx = getStContext();
    for (const loader of [
      () => typeof ctx.loadWorldInfo === 'function' ? ctx.loadWorldInfo(worldName) : null,
      () => stFetchJson('/api/worldinfo/get', { name: worldName })
    ]) {
      try {
        const book = await loader();
        if (isPlainObject(book) && isPlainObject(book.entries)) return Object.assign({ name: worldName }, book);
      } catch {}
    }
    return null;
  }

  function triggerBrowserDownload(bytes, filename, mimeType) {
    const host = getHostWindow(), doc = host.document;
    const url = host.URL.createObjectURL(new Blob([bytes], { type: mimeType || 'application/zip' }));
    const link = Object.assign(doc.createElement('a'), { href: url, download: filename });
    link.style.display = 'none';
    doc.body.appendChild(link);
    link.click();
    setTimeout(() => { link.remove(); host.URL.revokeObjectURL(url); }, 15000);
  }

  function injectStyles(doc) {
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = \`
      #\${MODAL_ID} { position: fixed; inset: 0; z-index: 99999; background: rgba(10, 12, 16, 0.72); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 16px; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; color: #e6edf3; }
      #\${MODAL_ID} * { box-sizing: border-box; }
      .dsh-mig-panel { width: 100%; max-width: 780px; max-height: 88vh; background: #161b22; border: 1px solid #30363d; border-radius: 12px; box-shadow: 0 20px 48px rgba(0, 0, 0, 0.55); display: flex; flex-direction: column; overflow: hidden; }
      .dsh-mig-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid #262c36; background: #1c2128; }
      .dsh-mig-title { font-size: 16px; font-weight: 600; color: #f0f6fc; display: flex; align-items: center; gap: 8px; }
      .dsh-mig-sub { font-size: 12px; color: #8b949e; margin-top: 2px; }
      .dsh-mig-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 18px; border-bottom: 1px solid #262c36; background: #13171d; }
      .dsh-mig-search { flex: 1; min-width: 180px; padding: 6px 10px; border-radius: 6px; border: 1px solid #30363d; background: #0d1117; color: #e6edf3; font-size: 13px; }
      .dsh-mig-btn { padding: 6px 12px; border-radius: 6px; border: 1px solid #30363d; background: #21262d; color: #c9d1d9; font-size: 12px; cursor: pointer; transition: background 0.15s; }
      .dsh-mig-btn:hover:not(:disabled) { background: #30363d; color: #fff; }
      .dsh-mig-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .dsh-mig-btn.primary { background: #238636; border-color: #2ea043; color: #ffffff; font-weight: 600; }
      .dsh-mig-btn.primary:hover:not(:disabled) { background: #2ea043; }
      .dsh-mig-options { display: flex; flex-wrap: wrap; gap: 16px; padding: 8px 18px; border-bottom: 1px solid #262c36; background: #161b22; font-size: 12px; color: #c9d1d9; }
      .dsh-mig-options label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
      .dsh-mig-body { flex: 1; overflow-y: auto; padding: 12px 18px; display: flex; flex-direction: column; gap: 8px; }
      .dsh-mig-char { border: 1px solid #262c36; border-radius: 8px; background: #0d1117; overflow: hidden; }
      .dsh-mig-char-head { display: flex; align-items: center; gap: 10px; padding: 9px 12px; cursor: pointer; user-select: none; }
      .dsh-mig-char-head:hover { background: #161b22; }
      .dsh-mig-char-name { font-size: 14px; font-weight: 600; color: #e6edf3; flex: 1; display: flex; align-items: center; gap: 6px; }
      .dsh-mig-badge { font-size: 11px; padding: 1px 6px; border-radius: 999px; background: #1f6feb33; color: #58a6ff; border: 1px solid #1f6feb66; font-weight: 500; }
      .dsh-mig-meta { font-size: 12px; color: #8b949e; }
      .dsh-mig-chats { border-top: 1px solid #21262d; padding: 6px 12px 8px 32px; display: flex; flex-direction: column; gap: 4px; background: #11161d; }
      .dsh-mig-chat-row { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 4px; font-size: 12px; cursor: pointer; }
      .dsh-mig-chat-row:hover { background: #1c2128; }
      .dsh-mig-chat-title { flex: 1; color: #c9d1d9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dsh-mig-foot { padding: 12px 18px; border-top: 1px solid #262c36; background: #1c2128; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
      .dsh-mig-status { font-size: 12px; color: #8b949e; flex: 1; }
    \`;
    doc.head.appendChild(style);
  }

  async function openMigrationModal() {
    const doc = getHostWindow().document;
    injectStyles(doc);
    doc.getElementById(MODAL_ID)?.remove();

    const state = {
      characters: [], chatsByAvatar: new Map(), selectedChats: new Map(), expanded: new Set(),
      search: '', includeCards: true, includeWorldbooks: true,
      scanning: false, exporting: false, statusText: '正在读取角色列表…', lastExport: null, exportNotes: []
    };

    function el(tag, props, ...children) {
      const node = doc.createElement(tag);
      if (props) for (const [k, v] of Object.entries(props)) {
        if (k === 'style' && isPlainObject(v)) Object.assign(node.style, v);
        else if (v !== undefined) node[k] = v;
      }
      for (const ch of children.flat()) if (ch !== null && ch !== undefined && ch !== false) {
        node.append(typeof ch === 'string' ? doc.createTextNode(ch) : ch);
      }
      return node;
    }

    const overlay = el('div', { id: MODAL_ID });
    doc.body.appendChild(overlay);
    const closeModal = () => { if (!state.exporting) overlay.remove(); };

    function selectedCounts() {
      let charCount = 0, chatCount = 0;
      for (const set of state.selectedChats.values()) if (set?.size > 0) { charCount += 1; chatCount += set.size; }
      return { charCount, chatCount };
    }

    async function ensureChatsLoaded(charItem) {
      if (state.chatsByAvatar.has(charItem.avatar)) return state.chatsByAvatar.get(charItem.avatar);
      const list = await fetchCharacterChats(charItem);
      state.chatsByAvatar.set(charItem.avatar, list);
      return list;
    }

    async function scanAllChats(autoSelectAll) {
      if (state.scanning || state.exporting) return;
      state.scanning = true;
      render();
      try {
        const total = state.characters.length;
        let done = 0;
        for (let i = 0; i < total; i += 5) {
          await Promise.all(state.characters.slice(i, i + 5).map(async ch => {
            const list = await ensureChatsLoaded(ch);
            if (autoSelectAll && list.length > 0) state.selectedChats.set(ch.avatar, new Set(list.map(item => item.fileName)));
            done += 1;
          }));
          state.statusText = '正在扫描聊天记录 (' + done + '/' + total + ')…';
          render();
        }
        const counts = selectedCounts();
        const found = Array.from(state.chatsByAvatar.values()).reduce((s, arr) => s + arr.length, 0);
        state.statusText = '扫描完成：共发现 ' + found + ' 份聊天记录' + (counts.chatCount ? '，已选 ' + counts.chatCount + ' 份' : '');
      } finally { state.scanning = false; render(); }
    }

    async function withExportTask(clearLast, work) {
      const counts = selectedCounts();
      if (counts.chatCount === 0 || state.exporting) { notify('warning', '请至少勾选一份要导出的聊天记录'); return; }
      state.exporting = true;
      state.exportNotes = [];
      if (clearLast) state.lastExport = null;
      render();
      try { await work(counts); }
      catch (err) {
        const msg = str(err?.message || err);
        state.statusText = '导出失败：' + msg;
        notify('error', msg);
      } finally { state.exporting = false; render(); }
    }

    async function forEachSelected(onCharacter) {
      for (const ch of state.characters) {
        const pickedSet = state.selectedChats.get(ch.avatar);
        if (!pickedSet?.size) continue;
        const pickedMetas = (await ensureChatsLoaded(ch)).filter(item => pickedSet.has(item.fileName));
        if (pickedMetas.length) await onCharacter(ch, pickedMetas);
      }
    }

    async function cleanChat(ch, chatMeta) {
      const result = sanitizeSillyTavernChatForDsh(await fetchSingleChatContent(ch, chatMeta), { characterName: ch.name, characterAvatar: ch.avatar });
      if (result.warnings.length) state.exportNotes.push(ch.name + ' · ' + chatMeta.fileId + '：' + result.warnings.join('。'));
      return result;
    }

    const runBatchExport = () => withExportTask(true, async counts => {
      const exportedCards = [], exportedWorldbooks = [], exportedChats = [], seenWorldbooks = new Set();
      let processedChats = 0, skippedEmptyChats = 0;
      await forEachSelected(async (ch, pickedMetas) => {
        let standaloneBook = null;
        const fullChar = (state.includeCards || state.includeWorldbooks) ? await fetchFullCharacterData(ch) : ch.raw;
        const worldName = str(fullChar?.data?.extensions?.world || fullChar?.extensions?.world || ch.worldName).trim();
        if (state.includeWorldbooks && worldName) {
          standaloneBook = await fetchWorldbookData(worldName);
          if (standaloneBook && !seenWorldbooks.has(worldName.toLowerCase())) {
            seenWorldbooks.add(worldName.toLowerCase());
            const wbFile = safeFileName(worldName, 'worldbook') + '.json';
            exportedWorldbooks.push({ key: 'worldbooks/' + wbFile, title: worldName, fileName: wbFile, content: JSON.stringify(standaloneBook, null, 2) + '\\n' });
          }
        }
        if (state.includeCards) {
          const cardDoc = normalizeSillyTavernCardForDsh(fullChar, standaloneBook);
          const cardText = JSON.stringify(cardDoc, null, 2) + '\\n';
          const cardPng = pngWithCardText(await fetchCharacterAvatar(ch), cardText);
          const cardFileName = safeFileName(cardDoc.name || ch.name, 'card') + (cardPng ? '.png' : '.json');
          exportedCards.push({ key: 'cards/' + cardFileName, title: cardDoc.name || ch.name, fileName: cardFileName, content: cardPng || cardText });
        }
        for (const chatMeta of pickedMetas) {
          processedChats += 1;
          state.statusText = '正在转换 (' + processedChats + '/' + counts.chatCount + ')：' + ch.name + ' · ' + chatMeta.fileId;
          render();
          const sanitized = await cleanChat(ch, chatMeta);
          if (sanitized.messageCount === 0) { skippedEmptyChats += 1; continue; }
          exportedChats.push({
            key: 'st-chat:' + ch.avatar + ':' + chatMeta.fileName,
            title: ch.name + ' · ' + chatMeta.fileId + '（' + sanitized.messageCount + ' 条）',
            fileName: safeFileName(ch.name + ' - ' + chatMeta.fileId, 'chat') + '.jsonl',
            content: sanitized.jsonl
          });
        }
      });
      if (!exportedChats.length) throw new Error('所选聊天记录均为空，没有可导出的有效消息');
      state.statusText = '正在生成 .dshtransfer 迁移包…';
      render();
      const now = new Date(), pad = n => String(n).padStart(2, '0');
      const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
      const bundle = packMigrationTransferBundle({ name: 'SillyTavern迁移-' + stamp, createdAt: now.getTime(), cards: exportedCards, worldbooks: exportedWorldbooks, chats: exportedChats });
      triggerBrowserDownload(bundle.bytes, bundle.filename);
      state.lastExport = { filename: bundle.filename, bytes: bundle.bytes, chats: exportedChats.length, cards: exportedCards.length, worldbooks: exportedWorldbooks.length, skipped: skippedEmptyChats };
      state.statusText = '导出完成：' + exportedChats.length + ' 份聊天记录' +
        (exportedCards.length ? '、' + exportedCards.length + ' 张人物卡' : '') +
        (exportedWorldbooks.length ? '、' + exportedWorldbooks.length + ' 本世界书' : '') +
        (skippedEmptyChats ? '（跳过 ' + skippedEmptyChats + ' 份空记录）' : '');
      notify('success', '已生成 ' + bundle.filename + '，请在 DSH Tavern「导出与导入 → 导入」中选该文件完成迁移');
    });

    const runJsonlExport = () => withExportTask(false, async counts => {
      let exportedCount = 0, processed = 0;
      await forEachSelected(async (ch, pickedMetas) => {
        for (const chatMeta of pickedMetas) {
          processed += 1;
          state.statusText = '正在清洗 (' + processed + '/' + counts.chatCount + ')：' + ch.name + ' · ' + chatMeta.fileId;
          render();
          const sanitized = await cleanChat(ch, chatMeta);
          if (sanitized.messageCount === 0) continue;
          triggerBrowserDownload(utf8Bytes(sanitized.jsonl), safeFileName(ch.name + ' - ' + chatMeta.fileId, 'chat') + '.jsonl', 'application/x-ndjson');
          exportedCount += 1;
        }
      });
      if (!exportedCount) throw new Error('所选聊天记录均为空，没有可导出的有效消息');
      state.statusText = '已导出 ' + exportedCount + ' 份清洗后 .jsonl，可在 DSH Tavern「选择人物卡 → 导入 SillyTavern 聊天记录」中导入';
      notify('success', '已导出 ' + exportedCount + ' 份清洗后 .jsonl 聊天文件');
    });

    function render() {
      const counts = selectedCounts(), query = state.search.trim().toLowerCase(), busy = state.scanning || state.exporting;
      const visibleChars = state.characters.filter(ch => !query || ch.name.toLowerCase().includes(query) || ch.avatar.toLowerCase().includes(query)
        || (state.chatsByAvatar.get(ch.avatar) || []).some(c => c.fileId.toLowerCase().includes(query)));
      const currentChar = state.characters.find(c => c.isCurrent);
      const btn = (text, props) => el('button', Object.assign({ className: 'dsh-mig-btn', textContent: text }, props));

      overlay.innerHTML = '';
      const panel = el('div', { className: 'dsh-mig-panel' },
        el('div', { className: 'dsh-mig-head' },
          el('div', null,
            el('div', { className: 'dsh-mig-title', textContent: '📦 DSH Tavern 迁移助手' }),
            el('div', { className: 'dsh-mig-sub', textContent: '批量导出 SillyTavern 聊天记录、关联人物卡与世界书为 .dshtransfer 迁移包' })
          ),
          btn('关闭', { disabled: state.exporting, onclick: closeModal })
        ),
        el('div', { className: 'dsh-mig-toolbar' },
          el('input', {
            className: 'dsh-mig-search', placeholder: '搜索角色名或聊天记录文件名…', value: state.search,
            oninput: e => {
              state.search = e.target.value;
              render();
              const input = panel.querySelector('.dsh-mig-search');
              if (input) { input.focus(); input.setSelectionRange(state.search.length, state.search.length); }
            }
          }),
          btn(state.scanning ? '正在扫描…' : '扫描并全选全部记录', { disabled: busy, onclick: () => scanAllChats(true) }),
          currentChar && btn('仅选当前角色 (' + currentChar.name + ')', {
            disabled: busy,
            onclick: async () => {
              state.selectedChats.clear();
              const list = await ensureChatsLoaded(currentChar);
              state.selectedChats.set(currentChar.avatar, new Set(list.map(i => i.fileName)));
              state.expanded.add(currentChar.avatar);
              state.statusText = '已全选当前角色「' + currentChar.name + '」的 ' + list.length + ' 份聊天记录';
              render();
            }
          }),
          btn('清空选择', { disabled: busy || !counts.chatCount, onclick: () => { state.selectedChats.clear(); state.statusText = '已清空选择'; render(); } })
        ),
        el('div', { className: 'dsh-mig-options' },
          el('label', null, el('input', { type: 'checkbox', checked: state.includeCards, disabled: state.exporting, onchange: e => { state.includeCards = e.target.checked; } }), '附带所选角色的人物卡（DSH 侧尚未导入该卡时必选，已有同名同内容卡会自动去重）'),
          el('label', null, el('input', { type: 'checkbox', checked: state.includeWorldbooks, disabled: state.exporting, onchange: e => { state.includeWorldbooks = e.target.checked; } }), '附带角色绑定的世界书')
        ),
        el('div', { className: 'dsh-mig-body' },
          !visibleChars.length
            ? el('div', { className: 'dsh-mig-meta', style: { padding: '24px 0', textAlign: 'center' }, textContent: state.characters.length === 0 ? '未检测到角色卡' : '没有匹配的角色或记录' })
            : visibleChars.map(ch => {
                const loadedChats = state.chatsByAvatar.get(ch.avatar), picked = state.selectedChats.get(ch.avatar) || new Set(), isOpen = state.expanded.has(ch.avatar);
                const cb = el('input', {
                  type: 'checkbox',
                  disabled: state.exporting || (Array.isArray(loadedChats) && loadedChats.length === 0),
                  checked: Array.isArray(loadedChats) ? (loadedChats.length > 0 && picked.size === loadedChats.length) : picked.size > 0,
                  onclick: async e => {
                    e.stopPropagation();
                    const list = await ensureChatsLoaded(ch);
                    if (picked.size === list.length && list.length > 0) state.selectedChats.delete(ch.avatar);
                    else if (list.length > 0) { state.selectedChats.set(ch.avatar, new Set(list.map(i => i.fileName))); state.expanded.add(ch.avatar); }
                    render();
                  }
                });
                cb.indeterminate = picked.size > 0 && (!Array.isArray(loadedChats) || picked.size < loadedChats.length);
                return el('div', { className: 'dsh-mig-char' },
                  el('div', {
                    className: 'dsh-mig-char-head',
                    onclick: async () => {
                      if (state.expanded.has(ch.avatar)) state.expanded.delete(ch.avatar);
                      else { state.expanded.add(ch.avatar); await ensureChatsLoaded(ch); }
                      render();
                    }
                  },
                    cb,
                    el('div', { className: 'dsh-mig-char-name' }, (isOpen ? '▾ ' : '▸ ') + ch.name, ch.isCurrent && el('span', { className: 'dsh-mig-badge', textContent: '当前角色' })),
                    el('span', { className: 'dsh-mig-meta', textContent: Array.isArray(loadedChats) ? ((picked.size ? '已选 ' + picked.size + ' / ' : '') + '共 ' + loadedChats.length + ' 份记录') : '点击展开查看记录' })
                  ),
                  isOpen && el('div', { className: 'dsh-mig-chats' },
                    !Array.isArray(loadedChats) ? el('div', { className: 'dsh-mig-meta', textContent: '正在加载聊天记录列表…' })
                      : !loadedChats.length ? el('div', { className: 'dsh-mig-meta', textContent: '该角色暂无已保存的聊天记录' })
                      : loadedChats.map(chatItem => el('label', { className: 'dsh-mig-chat-row' },
                          el('input', {
                            type: 'checkbox', disabled: state.exporting, checked: picked.has(chatItem.fileName),
                            onchange: e => {
                              const set = state.selectedChats.get(ch.avatar) || new Set();
                              if (e.target.checked) set.add(chatItem.fileName); else set.delete(chatItem.fileName);
                              if (set.size > 0) state.selectedChats.set(ch.avatar, set); else state.selectedChats.delete(ch.avatar);
                              render();
                            }
                          }),
                          el('span', { className: 'dsh-mig-chat-title', textContent: chatItem.fileId }),
                          el('span', { className: 'dsh-mig-meta', textContent: [chatItem.chatItems ? chatItem.chatItems + ' 条' : '', chatItem.fileSize || ''].filter(Boolean).join(' · ') })
                        ))
                  )
                );
              })
        ),
        !state.exporting && state.exportNotes.length > 0 && el('details', { open: true, style: { maxHeight: '18vh', overflowY: 'auto', padding: '0 18px', fontSize: '13px' } },
          el('summary', { textContent: '导出提示（' + state.exportNotes.length + ' 份记录）' }),
          state.exportNotes.map(note => el('p', { textContent: note }))
        ),
        el('div', { className: 'dsh-mig-foot' },
          el('div', { className: 'dsh-mig-status', textContent: state.statusText + '（已选 ' + counts.charCount + ' 个角色 · ' + counts.chatCount + ' 份记录）' }),
          el('div', { style: { display: 'flex', gap: '8px' } },
            state.lastExport && btn('重新下载 (' + state.lastExport.filename + ')', { onclick: () => triggerBrowserDownload(state.lastExport.bytes, state.lastExport.filename) }),
            btn('导出清洗后 .jsonl', { disabled: busy || !counts.chatCount, title: '直接下载清洗后的 .jsonl 文件，可在 DSH Tavern「选择人物卡 → 导入 SillyTavern 聊天记录」中导入', onclick: runJsonlExport }),
            btn(state.exporting ? '正在打包导出…' : '导出 .dshtransfer 迁移包', { className: 'dsh-mig-btn primary', disabled: busy || !counts.chatCount, onclick: runBatchExport })
          )
        )
      );
      overlay.appendChild(panel);
    }

    render();
    state.characters = await loadAllCharacters();
    const currentChar = state.characters.find(c => c.isCurrent);
    if (currentChar) {
      const list = await ensureChatsLoaded(currentChar);
      if (list.length > 0) {
        state.selectedChats.set(currentChar.avatar, new Set(list.map(i => i.fileName)));
        state.expanded.add(currentChar.avatar);
      }
      state.statusText = '已加载 ' + state.characters.length + ' 个角色，默认选中当前角色「' + currentChar.name + '」';
    } else {
      state.statusText = '已加载 ' + state.characters.length + ' 个角色，可点击角色展开或点「扫描并全选全部记录」';
    }
    render();
  }

  function mountUiEntries() {
    try {
      if (typeof appendInexistentScriptButtons === 'function') appendInexistentScriptButtons([{ name: BUTTON_NAME, visible: true }]);
      if (typeof getButtonEvent === 'function' && typeof eventOn === 'function') eventOn(getButtonEvent(BUTTON_NAME), () => { void openMigrationModal(); });
    } catch (err) { console.warn('[DSH迁移助手] 注册脚本按钮失败:', err); }
    try {
      const doc = getHostWindow().document, extMenu = doc.getElementById('extensionsMenu');
      if (extMenu && !doc.getElementById(EXT_MENU_ITEM_ID)) {
        const item = Object.assign(doc.createElement('div'), {
          id: EXT_MENU_ITEM_ID, className: 'list-group-item flex-container flexGap5 interactable',
          title: '批量导出酒馆聊天记录为 DSH Tavern (.dshtransfer) 迁移格式',
          innerHTML: '<div class="fa-solid fa-box-archive extensionsMenuExtensionButton"></div><span>DSH Tavern 迁移助手</span>'
        });
        item.addEventListener('click', () => { void openMigrationModal(); });
        extMenu.appendChild(item);
      }
    } catch {}
    try {
      const ctx = getStContext();
      if (ctx.SlashCommandParser && ctx.SlashCommand && typeof ctx.SlashCommandParser.addCommandObject === 'function') {
        ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({
          name: 'dsh-migrate', aliases: ['dsh-export'],
          helpString: '打开 DSH Tavern 迁移助手，批量导出聊天记录为 .dshtransfer 格式',
          callback: async () => { await openMigrationModal(); return ''; }
        }));
      }
    } catch {}
  }

  function cleanupUiEntries() {
    try {
      const doc = getHostWindow().document;
      for (const id of [MODAL_ID, EXT_MENU_ITEM_ID, STYLE_ID]) doc.getElementById(id)?.remove();
    } catch {}
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', cleanupUiEntries);
    mountUiEntries();
  }
})();`
}

/**
 * 生成符合 N0VI028/JS-Slash-Runner `Script` Schema 的完整脚本对象。
 */
export function buildSillyTavernMigrationScript() {
  return {
    type: 'script',
    enabled: true,
    name: MIGRATION_HELPER_SCRIPT_NAME,
    id: MIGRATION_HELPER_SCRIPT_ID,
    info: [
      '### DSH Tavern 迁移助手', '',
      '在 SillyTavern 中批量扫描并勾选角色的聊天记录（`.jsonl`）、关联人物卡与世界书，一键清洗并打包为 DSH Tavern 原生支持的 `.dshtransfer` 迁移包。', '',
      '#### 使用方法',
      '1. 导入本脚本后，打开右侧开关启用脚本。',
      '2. 点击聊天输入框上方的 **「📦 DSH 迁移导出」** 按钮，或点击顶部扩展菜单（魔法棒图标）中的 **「DSH Tavern 迁移助手」**，或发送斜杠命令 `/dsh-migrate`。',
      '3. 在弹窗中勾选需要迁移的角色与聊天记录，点击 **「导出 .dshtransfer 迁移包」**。',
      '4. 打开 DSH Tavern 侧栏 **「导出与导入 → 导入」**，选择导出的 `.dshtransfer` 文件即可整包导入。'
    ].join('\n'),
    content: buildMigrationHelperScriptContent(),
    button: { enabled: true, buttons: [{ name: MIGRATION_HELPER_BUTTON_NAME, visible: true }] },
    data: {},
    export_with: { data: true, button: true }
  }
}

export function exportSillyTavernMigrationScript() {
  return JSON.stringify(buildSillyTavernMigrationScript(), null, 2) + '\n'
}
