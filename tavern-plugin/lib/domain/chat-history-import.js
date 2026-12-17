import { createHash } from 'node:crypto'

export const CHAT_IMPORT_MAX_BYTES = 24 * 1024 * 1024
export const CHAT_IMPORT_MAX_MESSAGES = 5000
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const copy = value => structuredClone(value)

function* chatJsonlRows(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].trim()) continue
    let value
    try { value = JSON.parse(lines[index]) } catch { throw new Error(`第 ${index + 1} 行不是有效 JSON`) }
    if (!object(value)) throw new Error(`第 ${index + 1} 行必须是消息对象`)
    yield { value, line: index + 1 }
  }
}

function isChatHeader(row) {
  return row && ['chat_metadata', 'user_name', 'character_name'].some(key => Object.hasOwn(row, key))
}

function speakerName(value) {
  return typeof value === 'string' ? value.replace(/[\r\n]+/g, ' ').trim() : ''
}

export function chatHistoryScriptText(text) {
  let header
  const passages = []
  for (const { value: row, line } of chatJsonlRows(text)) {
    if (header === undefined) {
      header = isChatHeader(row) ? row : null
      if (header) continue
    }
    if (row.is_system === true) continue
    if (typeof row.name !== 'string' && typeof row.is_user !== 'boolean') throw new Error(`第 ${line} 行不是 SillyTavern 聊天消息`)
    if (row.mes === undefined) continue
    if (typeof row.mes !== 'string') throw new Error(`第 ${line} 行的消息正文必须是文本`)
    const message = row.mes.trim()
    if (!message) continue
    const legacyName = speakerName(row.is_user ? header?.user_name : header?.character_name)
    const fallback = legacyName && legacyName !== 'unused' ? legacyName : row.is_user ? '玩家' : '角色'
    const name = speakerName(row.name) || (row.extra?.type === 'narrator' ? '旁白' : fallback)
    passages.push(name + '：' + message)
  }
  if (!passages.length) throw new Error('文件中没有可导入的剧本文字')
  return passages.join('\n\n')
}

/** Parse common SillyTavern `send_date` strings or epoch timestamps into epoch ms, or null. */
export function parseSillyTavernDate(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.trunc(value * 1000) : Math.trunc(value)
  }
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw) return null
  if (/^\d{10,13}$/.test(raw)) {
    const num = Number(raw)
    if (Number.isFinite(num) && num > 0) return raw.length <= 10 ? num * 1000 : num
  }
  const stAtMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h(\d{1,2})m(\d{1,2})s$/i)
  if (stAtMatch) {
    const [, year, month, day, hour, minute, second] = stAtMatch
    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${minute.padStart(2, '0')}:${second.padStart(2, '0')}`
    const ms = Date.parse(iso)
    if (Number.isFinite(ms)) return ms
  }
  const normalized = raw.replace(/(\d)(am|pm)\b/gi, '$1 $2')
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

/** Parse untrusted ST exports as data; never retain unselected swipes or reasoning. */
export function parseChatHistory(text, { legacyJournal = false } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > CHAT_IMPORT_MAX_BYTES) throw new Error('聊天文件最大支持 ' + CHAT_IMPORT_MAX_BYTES / 1024 ** 2 + ' MiB')
  if (text.startsWith('PK\u0003\u0004')) throw new Error('这是压缩包（.dshtransfer / .dshsave），请在侧栏「导出与导入 → 导入」或「导入存档 → DSH Tavern 存档」中导入')
  const rows = [...chatJsonlRows(text)]
  const header = rows.shift()?.value
  if (!isChatHeader(header)) throw new Error('缺少 SillyTavern 聊天文件头部')
  const warnings = []
  const messages = []
  let previous, previousLine = null, excluded = 0, skippedEmpty = 0, strippedAttachments = 0, invalidVarSlots = 0
  const assistantAvatars = new Set()
  for (const { value: row, line } of rows) {
    const fail = reason => { throw new Error(`第 ${line} 行：${reason}`) }
    if (row.is_system === true || row.extra?.type === 'narrator') { excluded++; continue }
    const hasMessageShape = typeof row.is_user === 'boolean' || typeof row.mes === 'string' || Array.isArray(row.swipes)
    if (!hasMessageShape) fail('缺少有效的 is_user 或 mes')
    const rawSwipe = row.swipe_id === undefined || row.swipe_id === null ? 0 : row.swipe_id
    if (!Number.isSafeInteger(rawSwipe) || rawSwipe < 0) fail('候选回复编号无效')
    const hasSwipes = Array.isArray(row.swipes) && row.swipes.length > 0
    let swipe = hasSwipes ? Math.min(rawSwipe, row.swipes.length - 1) : rawSwipe
    let mes = typeof row.mes === 'string' ? row.mes : ''
    if (!mes.trim() && hasSwipes) {
      const selected = row.swipes[swipe]
      const candidate = selected ?? row.swipes[0]
      if (selected == null && !legacyJournal) swipe = 0
      if (typeof candidate === 'string' && candidate.trim()) mes = candidate
    }
    if (!mes.trim()) { skippedEmpty++; continue }
    if (swipe !== rawSwipe && !legacyJournal) warnings.push(`第 ${line} 行：候选回复编号 ${rawSwipe} 不可用，已按编号 ${swipe} 读取正文和变量`)
    if (row.extra?.media?.length || row.extra?.image || row.extra?.file || row.extra?.tool_invocations?.length) strippedAttachments++

    // A v1 journal already holds a frozen plan. Reproduce its original digest only when resuming it.
    const slot = legacyJournal ? rawSwipe : swipe
    let rawVar
    if (row.variables === undefined || row.variables === null) {
      rawVar = undefined
    } else if (Array.isArray(row.variables)) {
      rawVar = row.variables[slot]
    } else if (object(row.variables)) {
      rawVar = row.variables[slot] ?? (object(row.variables.stat_data) ? row.variables : undefined)
    } else {
      invalidVarSlots++
      rawVar = undefined
    }
    const valid = object(rawVar) && object(rawVar.stat_data)
    if (rawVar !== undefined && rawVar !== null && !valid) invalidVarSlots++
    if (valid) { previous = copy(rawVar); previousLine = line }

    const isUser = Boolean(row.is_user)
    if (!isUser && typeof row.original_avatar === 'string' && row.original_avatar.trim()) {
      assistantAvatars.add(row.original_avatar.trim())
    }
    const timestamp = typeof row.send_date === 'string'
      ? row.send_date
      : (typeof row.send_date === 'number' && Number.isFinite(row.send_date) ? row.send_date : '')
    messages.push({ role: isUser ? 'user' : 'assistant', text: mes,
      name: typeof row.name === 'string' ? row.name : '',
      timestamp,
      sourceLine: line, sourceSwipe: swipe,
      ...(previous === undefined ? {} : { variables: copy(previous) }),
      stateSourceLine: previousLine, stateInherited: !valid })
    if (messages.length > CHAT_IMPORT_MAX_MESSAGES) fail('最多支持 ' + CHAT_IMPORT_MAX_MESSAGES + ' 条消息')
  }
  if (!messages.length) throw new Error('文件中没有可导入的聊天消息')
  const headerMeta = object(header.chat_metadata) ? header.chat_metadata : null
  if (headerMeta?.is_group === true || Boolean(headerMeta?.group_id) || assistantAvatars.size > 1) {
    throw new Error('暂不支持多角色群聊记录')
  }
  if (!messages.some(m => m.variables !== undefined) && object(headerMeta?.variables) && object(headerMeta.variables.stat_data)) {
    messages[messages.length - 1].variables = copy(headerMeta.variables)
    messages[messages.length - 1].stateSourceLine = 1
    messages[messages.length - 1].stateInherited = false
  }
  if (excluded) warnings.push(`已跳过 ${excluded} 条系统提示或旁白消息`)
  if (skippedEmpty) warnings.push(`已跳过 ${skippedEmpty} 条空消息`)
  if (strippedAttachments) warnings.push(`已剥离 ${strippedAttachments} 条消息中的附件或工具调用字段`)
  if (invalidVarSlots) warnings.push(`已忽略 ${invalidVarSlots} 条非 MVU 或无效的变量快照`)
  if (messages.some((message, index) => index > 0 && messages[index - 1].role === message.role)) warnings.push('连续同角色消息将按原顺序合并为一条，使用合并末尾的状态，以保持原生轮次结构')
  const names = new Set(messages.filter(m => m.role === 'assistant' && m.name).map(m => m.name))
  if (names.size > 1) warnings.push('检测到多个角色名称，已按单角色记录导入')
  const hasMvu = messages.some(m => m.variables !== undefined)
  const inherited = messages.filter(m => m.stateInherited && m.variables).length
  if (inherited) warnings.push(`${inherited} 条消息缺少 MVU 快照，将沿用此前状态，状态可能滞后`)
  const headerUser = speakerName(header.user_name)
  const normalized = { messages, warnings, hasMvu,
    userName: messages.find(m => m.role === 'user' && m.name)?.name || (headerUser && headerUser !== 'unused' ? headerUser : '') || '你' }
  // Identity describes the imported content, excluding discarded variants and reasoning.
  return { ...normalized, digest: createHash('sha256').update(JSON.stringify(messages)).digest('hex') }
}

export function chatHistoryPreview(parsed) {
  return { digest: parsed.digest, count: parsed.messages.length, userName: parsed.userName,
    hasMvu: parsed.hasMvu, warnings: parsed.warnings,
    lastMessage: parsed.messages.at(-1).text.slice(0, 500) }
}
