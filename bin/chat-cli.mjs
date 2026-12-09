import { mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DSH_ROOT } from './launcher-environment.mjs'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createConversationMarkdownExport } from '../tavern-plugin/lib/domain/conversation-text-export.js'
import { resolveTavernDataRoot } from '../tavern-plugin/lib/domain/tavern-data.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function normalizeChat(chat) {
  if (chat === undefined || chat === null || typeof chat !== 'object') return chat
  if (chat.mode === 'revision' || chat.mode === 'extract') chat.mode = 'card'
  if (chat.requestMode !== 'sillytavern') chat.requestMode = 'dsh'
  if (typeof chat.cardPath !== 'string') chat.cardPath = ''
  return chat
}

export function parseChatCliArgs(args = []) {
  const options = {
    subcommand: '',
    target: '',
    out: '',
    title: '',
    json: false,
    all: false,
    dataRoot: '',
    dshHome: '',
  }
  const positionals = []
  let stopFlags = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!stopFlags && arg === '--') { stopFlags = true; continue }
    if (!stopFlags && arg.startsWith('--')) {
      if (arg === '--json') { options.json = true; continue }
      if (arg === '--all') { options.all = true; continue }
      const eq = arg.indexOf('=')
      const name = eq >= 0 ? arg.slice(0, eq) : arg
      const value = eq >= 0 ? arg.slice(eq + 1) : args[++i]
      if (value === undefined) throw new Error('选项缺少参数：' + name)
      if (name === '--out') options.out = value
      else if (name === '--title') options.title = value
      else if (name === '--data-root') options.dataRoot = value
      else if (name === '--dsh-home') options.dshHome = value
      else throw new Error('未知选项：' + name)
      continue
    }
    if (!stopFlags && arg === '-o') {
      const value = args[++i]
      if (value === undefined) throw new Error('选项缺少参数：-o')
      options.out = value
      continue
    }
    positionals.push(arg)
  }
  options.subcommand = positionals[0] || ''
  options.target = positionals[1] || ''
  return options
}

function resolveDataRoot(options = {}) {
  if (options.dataRoot) return path.resolve(options.dataRoot)
  return resolveTavernDataRoot({ dshHome: options.dshHome || DSH_ROOT })
}

async function openOfflineChats(dataRoot) {
  const profileData = createProfileDataStore({ dataRoot })
  const silentLogger = { warn() {}, error() {}, log() {} }
  const chatJournalStore = createChatJournalStore({
    dataRoot,
    legacyData: profileData,
    now: Date.now,
    logger: silentLogger,
    backgroundSnapshots: false,
    newConversations: false,
    migrateLegacy: false,
  })
  const chatPersistence = createChatPersistence({ store: chatJournalStore, normalize: normalizeChat, now: Date.now })

  async function listChats({ all = false } = {}) {
    const byId = new Map()
    const index = await profileData.readJson('index.json').catch(() => null)
    for (const row of Array.isArray(index?.chats) ? index.chats : []) {
      const id = str(row?.id || row?.chatId)
      if (id) byId.set(id, { ...row, id })
    }
    const links = await profileData.readJson('sessions.json').catch(() => null)
    const sessionByChat = new Map()
    if (links && typeof links === 'object') {
      for (const [sessionId, chatId] of Object.entries(links)) {
        if (typeof chatId === 'string' && chatId) {
          sessionByChat.set(chatId, sessionId)
          if (!byId.has(chatId)) byId.set(chatId, { id: chatId, sessionId })
        }
      }
    }
    const chatFiles = await readdir(path.join(dataRoot, 'chats')).catch(() => [])
    for (const name of chatFiles) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      if (id && !byId.has(id)) byId.set(id, { id })
    }
    const rows = []
    for (const [id, meta] of byId.entries()) {
      const mode = str(meta.mode || 'story')
      if (!all && mode !== 'story' && mode !== 'script') continue
      rows.push({
        chatId: id,
        sessionId: str(meta.sessionId || sessionByChat.get(id)),
        title: str(meta.title),
        cardPath: str(meta.cardPath),
        cardName: str(meta.cardName),
        mode,
        updatedAt: Math.max(0, Number(meta.updatedAt) || 0),
        createdAt: Math.max(0, Number(meta.createdAt) || 0),
      })
    }
    rows.sort((a, b) => (b.updatedAt - a.updatedAt) || (b.createdAt - a.createdAt) || a.chatId.localeCompare(b.chatId))
    return rows
  }

  async function resolveChatId(target) {
    const wanted = str(target).trim()
    if (!wanted) return ''
    const links = await profileData.readJson('sessions.json').catch(() => null)
    if (links && typeof links === 'object' && typeof links[wanted] === 'string' && links[wanted]) {
      return links[wanted]
    }
    const rows = await listChats({ all: true })
    const matched = rows.find(row => row.chatId === wanted || row.sessionId === wanted)
    return matched ? matched.chatId : wanted
  }

  async function exportChatMarkdown(target, { title = '' } = {}) {
    const chatId = await resolveChatId(target)
    if (!chatId) throw new Error('请提供要导出的 chatId 或 sessionId')
    const chat = await chatPersistence.read(chatId)
    if (!chat) throw new Error('未找到对话：' + target)
    const exported = createConversationMarkdownExport(chat, { title: str(title), images: new Map() })
    if (exported.messageCount === 0) throw new Error('暂无可导出的对话：' + chatId)
    return {
      chatId: str(chat.id || chatId),
      sessionId: str(chat.sessionId),
      title: exported.title,
      filename: exported.filename,
      messageCount: exported.messageCount,
      text: exported.text,
    }
  }

  return {
    listChats,
    exportChatMarkdown,
    close() { chatJournalStore.closeAll?.() },
  }
}

export async function listOfflineChats(options = {}) {
  const store = await openOfflineChats(resolveDataRoot(options))
  try { return await store.listChats({ all: options.all === true }) }
  finally { store.close() }
}

export async function exportOfflineChatMarkdown(target, options = {}) {
  const store = await openOfflineChats(resolveDataRoot(options))
  try { return await store.exportChatMarkdown(target, { title: options.title || '' }) }
  finally { store.close() }
}

function formatListTable(rows) {
  if (!rows.length) return '未找到可读取的对话记录。'
  return rows.map(row => {
    const time = row.updatedAt ? new Date(row.updatedAt).toISOString() : '-'
    const label = row.title || row.cardName || '未命名对话'
    return `${row.chatId}\t${row.sessionId || '-'}\t${label}\t${row.cardName || '-'}\t${time}`
  }).join('\n')
}

export async function runChatCommand(args = []) {
  const normalizedArgs = args[0] === 'chat' ? args.slice(1) : args
  if (normalizedArgs.length === 0 || normalizedArgs[0] === '--help' || normalizedArgs[0] === '-h' || normalizedArgs[0] === 'help') {
    console.log('用法：dsh-tavern chat list [--json] [--all] [--data-root <dir>] [--dsh-home <dir>]')
    console.log('      dsh-tavern chat export <chatId|sessionId> [--out <file.md>] [--title <title>] [--json] [--data-root <dir>] [--dsh-home <dir>]')
    return
  }
  const options = parseChatCliArgs(normalizedArgs)
  if (options.subcommand === 'list') {
    const rows = await listOfflineChats(options)
    if (options.json) process.stdout.write(JSON.stringify(rows, null, 2) + '\n')
    else console.log(formatListTable(rows))
    return
  }
  if (options.subcommand === 'export') {
    if (!options.target) {
      console.error('缺少对话标识：dsh-tavern chat export <chatId|sessionId> [--out <file.md>] [--json]')
      process.exitCode = 2
      return
    }
    const exported = await exportOfflineChatMarkdown(options.target, options)
    if (options.out) {
      const targetFile = path.resolve(options.out)
      await mkdir(path.dirname(targetFile), { recursive: true })
      await writeFile(targetFile, exported.text, 'utf8')
      if (options.json) {
        process.stdout.write(JSON.stringify({
          chatId: exported.chatId,
          sessionId: exported.sessionId,
          title: exported.title,
          filename: exported.filename,
          messageCount: exported.messageCount,
          out: targetFile,
        }, null, 2) + '\n')
      } else {
        console.log(`已导出 ${exported.messageCount} 段正文到 ${targetFile}`)
      }
      return
    }
    if (options.json) process.stdout.write(JSON.stringify(exported, null, 2) + '\n')
    else process.stdout.write(exported.text)
    return
  }
  console.error('未知 chat 子命令：' + (options.subcommand || '(空)'))
  console.error('用法：dsh-tavern chat list [--json] | dsh-tavern chat export <chatId|sessionId> [--out <file.md>] [--json]')
  process.exitCode = 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runChatCommand(process.argv.slice(2)).catch(err => {
    console.error(err?.message || String(err))
    process.exitCode = 1
  })
}
