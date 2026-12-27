import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DSH_ROOT, CLI_PORT, CLI_HOST } from './launcher-environment.mjs'
import { DEFAULT_BIND_HOST, serviceOrigin } from './service-address.mjs'
import { renderCommandHelp } from './cli-help.mjs'
import { diffStatData, extractSessionVarFloors } from './lib/mvu-assertions.mjs'
import { detectAndDecodeTextResource } from '../tavern-plugin/lib/domain/text-encoding.js'

async function readLocalTextFile(absPath) {
  const { readFile } = await import('node:fs/promises')
  const bytes = await readFile(absPath)
  return detectAndDecodeTextResource(bytes).text
}

function webUrlFromLogChunk(source) {
  const matches = [...String(source || '').matchAll(/^dsh web: (https?:\/\/\S+)$/gm)]
  return matches.length > 0 ? matches[matches.length - 1][1] : ''
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function readStdinText() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  return Buffer.concat(chunks).toString('utf8')
}

export const PLAY_SUBCOMMANDS = [
  'cards',
  'openings',
  'presets',
  'scripts',
  'models',
  'sessions',
  'new',
  'config',
  'send',
  'regen',
  'polish',
  'rollback',
  'body',
  'vars',
  'trace',
  'status',
  'cancel',
  'run',
  'replay',
]

export function renderPlayHelp() {
  return renderCommandHelp('play')
}

export function parsePlayCliArgs(args = []) {
  const options = {
    subcommand: '',
    positionals: [],
    json: false,
    url: '',
    token: '',
    dshHome: '',
    card: '',
    mode: 'story',
    provider: '',
    model: '',
    reasoning: '',
    bgProvider: '',
    bgModel: '',
    bgReasoning: '',
    bgDefault: false,
    opening: '',
    preset: undefined,
    styleReference: undefined,
    styleReferenceFile: undefined,
    styleReferenceInjection: undefined,
    polish: undefined,
    polishProvider: '',
    polishModel: '',
    polishReasoning: '',
    polishGuidance: '',
    polishGuidanceFile: undefined,
    systemAppend: undefined,
    systemAppendFile: undefined,
    user: '',
    strictMvu: false,
    text: undefined,
    stdin: false,
    guidance: '',
    fresh: false,
    wait: true,
    waitBg: false,
    timeoutSec: 180,
    pollMs: 500,
    turn: undefined,
    diff: false,
    all: false,
    raw: false,
    scope: 'all',
    agent: '',
    includeRequests: false,
    rawEvents: false,
    showReasoning: false,
    check: false,
    out: '',
    html: '',
    noHtml: false,
    title: '',
    cleanup: false,
  }
  const valueFlags = new Set([
    '--url', '--token', '--dsh-home',
    '--card', '--mode',
    '--provider', '--model', '--reasoning',
    '--bg-provider', '--bg-model', '--bg-reasoning',
    '--opening', '--preset', '--user',
    '--style-reference', '--style-reference-file', '--style-reference-injection',
    '--polish-provider', '--polish-model', '--polish-reasoning', '--polish-guidance', '--polish-guidance-file',
    '--system-append', '--system-append-file',
    '--text', '--guidance',
    '--timeout', '--poll-ms',
    '--turn', '--scope', '--agent',
    '--out', '--html', '--title',
  ])
  const positionals = []
  let stopFlags = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!stopFlags && arg === '--') { stopFlags = true; continue }
    if (!stopFlags && arg.startsWith('--')) {
      if (arg === '--json') { options.json = true; continue }
      if (arg === '--bg-default') { options.bgDefault = true; continue }
      if (arg === '--strict-mvu') { options.strictMvu = true; continue }
      if (arg === '--stdin') { options.stdin = true; continue }
      if (arg === '--fresh') { options.fresh = true; continue }
      if (arg === '--wait') { options.wait = true; continue }
      if (arg === '--no-wait') { options.wait = false; continue }
      if (arg === '--wait-bg') { options.waitBg = true; continue }
      if (arg === '--no-wait-bg') { options.waitBg = false; continue }
      if (arg === '--all') { options.all = true; continue }
      if (arg === '--diff') { options.diff = true; continue }
      if (arg === '--raw') { options.raw = true; continue }
      if (arg === '--include-requests') { options.includeRequests = true; continue }
      if (arg === '--raw-events') { options.rawEvents = true; continue }
      if (arg === '--check') { options.check = true; continue }
      if (arg === '--no-html') { options.noHtml = true; continue }
      if (arg === '--cleanup') { options.cleanup = true; continue }
      if (arg === '--polish') { options.polish = true; continue }
      if (arg === '--no-polish') { options.polish = false; continue }
      if (arg === '--reasoning' && (i + 1 >= args.length || args[i + 1].startsWith('--'))) {
        options.showReasoning = true
        continue
      }
      const eq = arg.indexOf('=')
      const name = eq >= 0 ? arg.slice(0, eq) : arg
      if (!valueFlags.has(name)) throw new Error('未知选项：' + name)
      const value = eq >= 0 ? arg.slice(eq + 1) : args[++i]
      if (value === undefined) throw new Error('选项缺少参数：' + name)
      switch (name) {
        case '--url': options.url = value; break
        case '--token': options.token = value; break
        case '--dsh-home': options.dshHome = value; break
        case '--card': options.card = value; break
        case '--mode': options.mode = value; break
        case '--provider': options.provider = value; break
        case '--model': options.model = value; break
        case '--reasoning': options.reasoning = value; break
        case '--bg-provider': options.bgProvider = value; break
        case '--bg-model': options.bgModel = value; break
        case '--bg-reasoning': options.bgReasoning = value; break
        case '--opening': options.opening = value; break
        case '--preset': options.preset = value; break
        case '--style-reference': options.styleReference = value; break
        case '--style-reference-file': options.styleReferenceFile = value; break
        case '--style-reference-injection': options.styleReferenceInjection = value; break
        case '--polish-provider': options.polishProvider = value; break
        case '--polish-model': options.polishModel = value; break
        case '--polish-reasoning': options.polishReasoning = value; break
        case '--polish-guidance': options.polishGuidance = value; break
        case '--polish-guidance-file': options.polishGuidanceFile = value; break
        case '--system-append': options.systemAppend = value; break
        case '--system-append-file': options.systemAppendFile = value; break
        case '--user': options.user = value; break
        case '--text': options.text = value; break
        case '--guidance': options.guidance = value; break
        case '--timeout': {
          const parsed = Number(value)
          if (!Number.isFinite(parsed) || parsed <= 0) throw new Error('--timeout 须为正数秒')
          options.timeoutSec = parsed
          break
        }
        case '--poll-ms': {
          const parsed = Number(value)
          if (!Number.isFinite(parsed) || parsed < 50) throw new Error('--poll-ms 须 >= 50')
          options.pollMs = parsed
          break
        }
        case '--turn': {
          const parsed = Number(value)
          if (!Number.isInteger(parsed) || parsed < 0) throw new Error('--turn 须为非负整数')
          options.turn = parsed
          break
        }
        case '--scope': {
          if (!['fg', 'bg', 'all', 'foreground', 'background'].includes(value)) throw new Error('--scope 仅支持 fg、bg 或 all')
          options.scope = value === 'foreground' ? 'fg' : (value === 'background' ? 'bg' : value)
          break
        }
        case '--agent': options.agent = value; break
        case '--out': options.out = value; break
        case '--html': options.html = value; break
        case '--title': options.title = value; break
      }
      continue
    }
    positionals.push(arg)
  }
  options.subcommand = positionals[0] || ''
  options.positionals = positionals.slice(1)
  return options
}

export function splitProviderModel(provider, model) {
  const p = str(provider).trim()
  const m = str(model).trim()
  if (p) return { provider: p, model: m }
  const slash = m.indexOf('/')
  if (slash > 0 && slash < m.length - 1) {
    return { provider: m.slice(0, slash), model: m.slice(slash + 1) }
  }
  return { provider: '', model: m }
}

export function discoverServiceEndpoint({ url = '', token = '', dshHome = '' } = {}) {
  const explicitUrl = str(url || process.env.DSH_TAVERN_URL).trim()
  const explicitToken = str(token || process.env.DSH_TAVERN_TOKEN).trim()
  if (explicitUrl) {
    const parsed = new URL(explicitUrl)
    const discoveredToken = explicitToken || parsed.searchParams.get('token') || ''
    return { origin: parsed.origin, token: discoveredToken }
  }
  const home = path.resolve(dshHome || DSH_ROOT)
  const pidFile = path.join(home, 'logs', 'tavern.pid.json')
  const logFile = path.join(home, 'logs', 'tavern.log')
  let record = null
  if (existsSync(pidFile)) {
    try { record = JSON.parse(readFileSync(pidFile, 'utf8')) } catch {}
  }
  const port = Number.isSafeInteger(record?.port) ? record.port : CLI_PORT
  const bindHost = str(record?.bindHost || CLI_HOST || DEFAULT_BIND_HOST)
  const origin = serviceOrigin(bindHost, port)
  let discoveredToken = explicitToken
  if (!discoveredToken && existsSync(logFile)) {
    try {
      const logBytes = readFileSync(logFile)
      const offset = Number.isSafeInteger(record?.logOffset) && record.logOffset >= 0 ? record.logOffset : 0
      const webUrl = webUrlFromLogChunk(logBytes.subarray(offset).toString('utf8'))
      if (webUrl) {
        const parsed = new URL(webUrl)
        if (parsed.origin === origin) discoveredToken = parsed.searchParams.get('token') || ''
      }
    } catch {}
  }
  return { origin, token: discoveredToken }
}

function extractCookies(headers) {
  if (!headers) return []
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie().map(item => str(item).split(';')[0].trim()).filter(Boolean)
  }
  const raw = typeof headers.get === 'function' ? headers.get('set-cookie') : ''
  if (!raw) return []
  return raw.split(/,(?=[^;]+=)/).map(item => item.split(';')[0].trim()).filter(Boolean)
}

export function createPlayClient({ url = '', token = '', dshHome = '', fetchImpl = fetch } = {}) {
  const endpoint = discoverServiceEndpoint({ url, token, dshHome })
  let cookieHeader = ''
  let authPromise = null

  async function ensureAuth() {
    if (!endpoint.token) return
    if (!authPromise) {
      authPromise = (async () => {
        const authUrl = `${endpoint.origin}/?token=${encodeURIComponent(endpoint.token)}`
        const response = await fetchImpl(authUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: { Origin: endpoint.origin },
        })
        await response.body?.cancel?.()
        const cookies = extractCookies(response.headers)
        if (cookies.length) cookieHeader = cookies.join('; ')
      })()
    }
    await authPromise
  }

  async function rpc(method, payload = {}) {
    await ensureAuth()
    const headers = {
      'Content-Type': 'application/json',
      Origin: endpoint.origin,
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    }
    let response
    try {
      response = await fetchImpl(`${endpoint.origin}/api/dsh-tavern/${method}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      })
    } catch (error) {
      throw new Error(`无法连接到酒馆服务 ${endpoint.origin}（请先运行 dsh-tavern start）：${error?.message || error}`)
    }
    const text = await response.text()
    let data = null
    try { data = text ? JSON.parse(text) : {} } catch {
      throw new Error(`接口 ${method} 返回非 JSON（HTTP ${response.status}）：${text.slice(0, 200)}`)
    }
    if (!response.ok) {
      throw new Error(str(data?.error || data?.message || `HTTP ${response.status}`))
    }
    if (data && data.ok === false) {
      throw new Error(str(data.error || `接口 ${method} 调用失败`))
    }
    return data
  }

  return { endpoint, rpc }
}

export function resolveCardArg(cards, query) {
  const wanted = str(query).trim()
  if (!wanted) return null
  const normalizedPath = wanted.startsWith('cards/') ? wanted : `cards/${wanted}`
  const byExactPath = cards.find(card => card.path === wanted || card.path === normalizedPath)
  if (byExactPath) return byExactPath
  const byBasename = cards.find(card => path.basename(str(card.path)) === wanted)
  if (byBasename) return byBasename
  const byName = cards.filter(card => str(card.name).trim() === wanted)
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) throw new Error(`人物卡名称「${wanted}」存在多张同名卡，请使用文件名（如 ${byName.map(c => path.basename(c.path)).join(', ')}）`)
  throw new Error(`未找到人物卡：${wanted}`)
}

async function resolveDefaultModel(client) {
  const [settingsRes, catalogRes] = await Promise.all([
    client.rpc('getTavernSettings', {}).catch(() => null),
    client.rpc('getTavernModelCatalog', {}).catch(() => null),
  ])
  const bgDefault = settingsRes?.settings?.defaultBackgroundModel
  if (bgDefault?.provider && bgDefault?.model) {
    return { provider: bgDefault.provider, model: bgDefault.model }
  }
  const catalog = Array.isArray(catalogRes?.modelCatalog) ? catalogRes.modelCatalog : (Array.isArray(settingsRes?.modelCatalog) ? settingsRes.modelCatalog : [])
  for (const group of catalog) {
    if (group?.provider && Array.isArray(group.models) && group.models.length > 0) {
      const first = group.models[0]
      const modelId = typeof first === 'string' ? first : str(first?.id || first?.model)
      if (modelId) return { provider: group.provider, model: modelId }
    }
  }
  throw new Error('未能自动解析默认模型，请显式传入 --provider <provider> --model <model>')
}

export function normalizePresetArg(value) {
  if (value === undefined) return undefined
  if (value === null) return ''
  const trimmed = str(value).trim()
  if (!trimmed || trimmed === 'none' || trimmed === 'off') return ''
  return trimmed
}

export function resolvePresetArg(presets, query) {
  const normalized = normalizePresetArg(query)
  if (normalized === undefined || normalized === '') return normalized
  const list = Array.isArray(presets) ? presets : []
  const withPrefix = normalized.startsWith('presets/') ? normalized : `presets/${normalized}`
  const byPath = list.find(p => p?.path === normalized || p?.path === withPrefix)
  if (byPath) return byPath.path
  const byBasename = list.find(p => path.basename(str(p?.path)) === normalized || path.basename(str(p?.path), '.json') === normalized)
  if (byBasename) return byBasename.path
  const byName = list.filter(p => str(p?.name).trim() === normalized)
  if (byName.length === 1) return byName[0].path
  if (byName.length > 1) throw new Error(`预设名称「${normalized}」存在多个同名预设，请使用文件名`)
  throw new Error(`未找到预设：${normalized}`)
}

export function assertNoStyleReferenceConflict(hasStyleRef, hasStyleRefFile, scopeLabel = '') {
  if (hasStyleRef && hasStyleRefFile) {
    const prefix = scopeLabel ? `${scopeLabel} ` : ''
    throw new Error(`${prefix}不能同时指定 styleReference（--style-reference）与 styleReferenceFile（--style-reference-file）：styleReference 引用库内资源走召回选段，styleReferenceFile 引用本地文件整段注入，请二选一`)
  }
}

function formatResourceCandidates(items, limit = 10) {
  const paths = items.map(item => item.path)
  if (paths.length === 0) return '（当前库中无可用资源）'
  if (paths.length <= limit) return paths.join('、')
  return `${paths.slice(0, limit).join('、')} 等共 ${paths.length} 项`
}

function matchStyleReferenceInPool(pool, needle) {
  const byBase = pool.filter(item => item.base === needle)
  const byStem = pool.filter(item => item.hasExt && item.stem === needle)
  const combined = []
  const seen = new Set()
  for (const item of [...byBase, ...byStem]) {
    if (!seen.has(item.path)) {
      seen.add(item.path)
      combined.push(item)
    }
  }
  if (combined.length > 0) return combined
  return pool.filter(item => item.title && item.title === needle)
}

export function resolveScriptArg(resources, query) {
  const normalized = normalizePresetArg(query)
  if (normalized === undefined || normalized === '') return normalized
  const needle = normalized.replace(/\\/g, '/')
  const seen = new Set()
  const items = []
  for (const raw of Array.isArray(resources) ? resources : []) {
    const rawPath = typeof raw === 'string' ? raw : str(raw?.path)
    const normPath = rawPath.replace(/\\/g, '/').trim()
    if (!normPath || seen.has(normPath)) continue
    seen.add(normPath)
    const base = path.posix.basename(normPath)
    const ext = path.posix.extname(base)
    items.push({
      path: normPath,
      base,
      stem: ext ? base.slice(0, -ext.length) : base,
      hasExt: ext !== '',
      title: typeof raw === 'object' && raw ? str(raw.title || raw.name).trim() : '',
    })
  }
  if (needle.includes('/')) {
    const exact = items.filter(item => item.path === needle)
    if (exact.length === 1) return exact[0].path
    throw new Error(`未找到文风参考资源「${normalized}」，可用候选项：${formatResourceCandidates(items)}`)
  }
  const pools = [
    items.filter(item => item.path.startsWith('materials/')),
    items.filter(item => item.path.startsWith('scripts/')),
    items.filter(item => !item.path.startsWith('materials/') && !item.path.startsWith('scripts/')),
  ]
  for (const pool of pools) {
    if (pool.length === 0) continue
    const matches = matchStyleReferenceInPool(pool, needle)
    if (matches.length === 1) return matches[0].path
    if (matches.length > 1) {
      throw new Error(`文风参考「${normalized}」存在多个匹配项，请使用完整路径或文件名消除歧义；候选项：${formatResourceCandidates(matches, 20)}`)
    }
  }
  throw new Error(`未找到文风参考资源「${normalized}」，可用候选项：${formatResourceCandidates(items)}`)
}

export function extractStoryMessages(chat, view = null) {
  const projectionsByTurn = new Map()
  if (Array.isArray(view?.replyProjections)) {
    for (const item of view.replyProjections) {
      if (item && Number.isFinite(Number(item.turn))) {
        projectionsByTurn.set(Number(item.turn), str(item.text))
      }
    }
  }
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  return messages
    .filter(message => message && (message.role === 'user' || message.role === 'assistant') && !message.tavernHidden)
    .map(message => {
      const turn = Number(message.turn ?? 0)
      const projected = message.role === 'assistant' ? projectionsByTurn.get(turn) : undefined
      const rawText = str(message.sourceText || message.text)
      const displayText = str(projected || message.displayText || message.text || message.sourceText)
      return {
        turn,
        role: message.role,
        messageUid: str(message.messageUid || message.id),
        text: displayText,
        rawText,
        polished: Boolean(message.polished),
        createdAt: Number(message.createdAt) || 0,
      }
    })
}

function extractBlockText(block) {
  if (!block || typeof block !== 'object') return ''
  if (typeof block.text === 'string') return block.text
  if (typeof block.thinking === 'string') return block.thinking
  if (typeof block.reasoning === 'string') return block.reasoning
  return ''
}

function parseJsonSafe(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

export function summarizeNativeTrace(events = [], { includeRaw = false } = {}) {
  const turns = []
  let current = null
  const toolCallsById = new Map()

  function ensureTurn(index, nativeTurn = null) {
    if (!current) {
      current = {
        index: turns.length + 1,
        ...(Number.isInteger(nativeTurn) && nativeTurn > 0 ? { nativeTurn } : {}),
        startedAtEvent: index,
        endedAtEvent: null,
        userInput: '',
        reasoning: [],
        toolCalls: [],
        outputs: [],
        completed: false,
      }
      turns.push(current)
    } else if (Number.isInteger(nativeTurn) && nativeTurn > 0 && !current.nativeTurn) {
      current.nativeTurn = nativeTurn
    }
    return current
  }

  function extractContentText(content) {
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      return content.filter(b => b && (b.type === 'text' || typeof b === 'string')).map(b => (typeof b === 'string' ? b : str(b.text))).join('\n')
    }
    return ''
  }

  for (let i = 0; i < events.length; i++) {
    const event = events[i]
    if (!event || typeof event !== 'object') continue
    const type = str(event.type)
    const data = event.data || {}

    if (type === 'turn/start') {
      if (current && current.completed) current = null
      const nativeTurn = Number(data.turn)
      if (Number.isInteger(nativeTurn) && nativeTurn > 0) {
        ensureTurn(i, nativeTurn)
      }
      continue
    }

    if (type === 'user/message') {
      if (current && current.completed) current = null
      const text = extractContentText(data.content ?? data?.message?.content).trim()
      if (!text) continue
      if (text.startsWith('<system-reminder>')) continue
      const turn = ensureTurn(i)
      turn.userInput = turn.userInput ? `${turn.userInput}\n${text}` : text
      continue
    }

    if (type === 'assistant/message') {
      const turn = ensureTurn(i)
      const content = Array.isArray(data?.message?.content) ? data.message.content : []
      for (const block of content) {
        if (!block || typeof block !== 'object') continue
        const btype = str(block.type)
        if (btype === 'thinking' || btype === 'reasoning') {
          const text = extractBlockText(block).trim()
          if (text) turn.reasoning.push(text)
        } else if (btype === 'text') {
          const text = str(block.text)
          if (text) turn.outputs.push(text)
        }
      }
      if (data.usage) turn.usage = data.usage
      continue
    }

    if (type === 'tool/call') {
      const turn = ensureTurn(i)
      const id = str(data.callId || data.toolCallId || data.id || `call-${i}`)
      const entry = {
        id,
        name: str(data.name),
        arguments: parseJsonSafe(data.arguments),
        result: null,
        isError: false,
      }
      turn.toolCalls.push(entry)
      toolCallsById.set(id, entry)
      continue
    }

    if (type === 'tool/result') {
      const turn = ensureTurn(i)
      const msg = data.message && typeof data.message === 'object' ? data.message : null
      const id = str(data.callId || data.toolCallId || data.id || msg?.toolCallId || msg?.source?.callId)
      const target = toolCallsById.get(id)
      const rawOutput = data.output ?? data.result ?? data.content ?? msg?.content ?? ''
      const outputText = Array.isArray(rawOutput)
        ? rawOutput.map(item => (typeof item === 'string' ? item : str(item?.text ?? JSON.stringify(item)))).join('\n')
        : (typeof rawOutput === 'string' ? rawOutput : JSON.stringify(rawOutput))
      const isError = Boolean(data.isError ?? msg?.isError)
      if (target) {
        target.result = outputText
        target.isError = isError
      } else {
        turn.toolCalls.push({
          id,
          name: str(data.name || msg?.name),
          arguments: null,
          result: outputText,
          isError,
        })
      }
      continue
    }

    if (type === 'turn/end') {
      if (!current) continue
      const nativeTurn = Number(data.turn)
      if (Number.isInteger(nativeTurn) && nativeTurn > 0 && !current.nativeTurn) {
        current.nativeTurn = nativeTurn
      }
      current.completed = true
      current.endedAtEvent = i
      if (data.usage) current.usage = data.usage
      if (data.stopReason || data.reason) current.stopReason = data.stopReason || data.reason
      current = null
    }
  }

  const nonEmptyTurns = turns.filter(t => t.userInput || t.reasoning.length || t.toolCalls.length || t.outputs.length)
  nonEmptyTurns.forEach((t, idx) => { t.index = idx + 1 })

  return {
    eventCount: events.length,
    turnCount: nonEmptyTurns.length,
    turns: nonEmptyTurns,
    ...(includeRaw ? { rawEvents: events } : {}),
  }
}

function summarizeRequestRecord(record, includeFull) {
  if (!record || typeof record !== 'object') return record
  if (includeFull) return record
  return {
    id: record.id,
    scope: record.scope,
    task: record.task,
    sessionId: record.sessionId,
    turn: record.turn,
    agentTurn: record.agentTurn,
    step: record.step,
    status: record.status,
    provider: record.request?.provider || record.provider,
    model: record.request?.model || record.model,
    reasoningEffort: record.request?.reasoningEffort || record.reasoningEffort || null,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    durationMs: record.durationMs,
    usage: record.usage || record.response?.usage || null,
    error: record.error || null,
  }
}

function latestCommittedAssistant(chat) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  return messages.findLast(m => m && m.role === 'assistant' && !m.tavernHidden && m.placeholder !== true)
}

export function latestAssistantSignature(chat) {
  const last = latestCommittedAssistant(chat)
  if (!last) return { turn: 0, uid: '', len: 0, text: '', swipeId: 0, updatedAt: 0 }
  const text = str(last.displayText || last.text || last.sourceText)
  return {
    turn: Number(last.turn || 0),
    uid: str(last.messageUid || last.id),
    len: text.length,
    text,
    swipeId: Number(last.swipeId || 0),
    updatedAt: Number(last.updatedAt || 0),
  }
}

function isNewTurnOutput(current, previous, isRegen) {
  if (current.turn !== previous.turn) return current.turn > previous.turn
  if (!isRegen) {
    return previous.turn === 0 && !previous.uid && !previous.text && Boolean(current.uid || current.text)
  }
  return current.swipeId !== previous.swipeId || current.uid !== previous.uid
    || current.updatedAt !== previous.updatedAt || current.text !== previous.text
}

export async function waitForTurnCompletion(client, sessionId, baseline, { waitBg = false, timeoutSec = 180, pollMs = 500, isRegen = false, useInspect = false } = {}) {
  const startedAt = Date.now()
  const deadline = startedAt + timeoutSec * 1000
  let fgDone = false
  let lastState = null

  while (Date.now() <= deadline) {
    await sleep(pollMs)
    let stateRes
    let nativeRes
    if (useInspect) {
      stateRes = await client.rpc('gameplay.inspect', { sessionId, includeNative: true })
      nativeRes = { events: stateRes?.events || [] }
    } else {
      ;[stateRes, nativeRes] = await Promise.all([
        client.rpc('gameplay.state', { sessionId }),
        client.rpc('gameplay.native', { sessionId }),
      ])
    }
    lastState = stateRes
    const chat = stateRes?.chat || {}
    const activity = stateRes?.activity || {}
    const running = stateRes?.running === true
    const events = Array.isArray(nativeRes?.events) ? nativeRes.events : []

    if (!fgDone) {
      const hasNewTurnEnd = events.slice(baseline.eventCount).some(event => event?.type === 'turn/end')
      const sig = latestAssistantSignature(chat)
      const regenFinished = !isRegen || chat.regenInProgress !== true
      const hasError = Boolean(chat.foregroundError)
      const committed = hasNewTurnEnd && !running && regenFinished && (
        hasError
        || (isRegen ? sig.text.trim().length > 0 : (sig.turn > baseline.sig.turn || sig.text.trim().length > 0))
      )
      if (committed || (!running && regenFinished && hasError)) {
        fgDone = true
      }
    }

    if (fgDone) {
      if (!waitBg) break
      const latestRawAssistant = latestCommittedAssistant(chat)
      const mvuPending = latestRawAssistant?.mvu?.pending === true
      const settleBusy = chat.settleStatus === 'running'
        || chat.settleStatus === 'pending'
        || chat.settleStatus === 'waiting-runtime'
        || mvuPending
      if (!activity?.busy && !settleBusy) {
        const bgRuns = await client.rpc('getBackgroundRuns', { sessionId }).catch(() => null)
        const activeJobs = Array.isArray(bgRuns?.activeJobs) ? bgRuns.activeJobs : []
        if (activeJobs.length === 0) break
      }
    }
  }

  if (!fgDone) {
    throw new Error(`等待前台生成超时（>${timeoutSec}s）`)
  }
  const chat = lastState?.chat || {}
  const activity = lastState?.activity || {}
  const latestRawAssistant = latestCommittedAssistant(chat)
  const finalSettleBusy = chat.settleStatus === 'running'
    || chat.settleStatus === 'pending'
    || chat.settleStatus === 'waiting-runtime'
    || latestRawAssistant?.mvu?.pending === true
  if (waitBg && (activity?.busy || finalSettleBusy)) {
    throw new Error(`前台已完成，但等待后台任务超时（>${timeoutSec}s）`)
  }
  const viewRes = await client.rpc('getSession', { sessionId, fullView: true }).catch(() => null)
  // The chat tail may still belong to the previous action. Check ownership
  // before applying display projections, which can change independently.
  const latest = !chat.foregroundError && latestRawAssistant
    && isNewTurnOutput(latestAssistantSignature(chat), baseline.sig, isRegen)
    ? extractStoryMessages({ messages: [latestRawAssistant] }, viewRes?.view)[0]
    : null
  const failedTurn = Number(chat.foregroundError?.turn)
  return {
    chat,
    activity,
    latest,
    turn: latest?.turn ?? (Number.isSafeInteger(failedTurn) && failedTurn > 0 ? failedTurn : null),
    view: viewRes?.view || null,
    waitedMs: Date.now() - startedAt,
  }
}

function previewText(text, maxLen = 180) {
  const normalized = str(text).replace(/\s+/g, ' ').trim()
  if (!normalized) return ''
  return normalized.length > maxLen ? normalized.slice(0, maxLen) + '…' : normalized
}

export function resolveReplayTarget(chat, requestedTurn) {
  const rawMessages = Array.isArray(chat?.messages) ? chat.messages : []
  const rounds = []
  let lastAssistantIndex = -1

  for (let i = 0; i < rawMessages.length; i++) {
    const msg = rawMessages[i]
    if (!msg || msg.tavernHidden === true || msg.placeholder === true) continue
    if (msg.role === 'assistant') {
      const pending = rounds[rounds.length - 1]
      if (pending && pending.assistantIndex < 0) {
        pending.assistantIndex = i
        const assistantTurn = Number(msg.turn)
        if (Number.isInteger(assistantTurn) && assistantTurn > 0) {
          pending.turn = assistantTurn
        }
      }
      lastAssistantIndex = i
      continue
    }
    if (msg.role === 'user') {
      const prevRound = rounds[rounds.length - 1]
      const forkMsg = lastAssistantIndex >= 0 ? rawMessages[lastAssistantIndex] : null
      const forkTurn = forkMsg && Number.isInteger(Number(forkMsg.turn)) ? Number(forkMsg.turn) : 0
      const userTurn = Number(msg.turn)
      const fallbackTurn = prevRound ? prevRound.turn + 1 : (forkTurn >= 1 ? forkTurn + 1 : 1)
      rounds.push({
        roundIndex: rounds.length + 1,
        turn: Number.isInteger(userTurn) && userTurn > 0 ? userTurn : fallbackTurn,
        userIndex: i,
        userInput: str(msg.sourceText || msg.text),
        assistantIndex: -1,
        forkMessageIndex: lastAssistantIndex,
        forkTurn,
        forkIsGreeting: Boolean(forkMsg && (forkMsg.greeting === true || lastAssistantIndex === 0)),
      })
    }
  }

  if (!rounds.length) {
    throw new Error('该对话没有可重放的玩家输入轮次')
  }

  let target = null
  if (requestedTurn === undefined) {
    target = rounds[rounds.length - 1]
  } else {
    target = rounds.findLast(r => r.turn === requestedTurn) || null
    if (!target && requestedTurn === 1 && rounds[0]?.forkIsGreeting && rounds[0].turn === 2) {
      target = rounds[0]
    }
    if (!target) {
      throw new Error(`未找到可重放的第 ${requestedTurn} 轮（可用轮次：${rounds.map(r => r.turn).join(', ')}）`)
    }
  }

  if (!target.userInput.trim()) {
    throw new Error(`第 ${target.turn} 轮的玩家输入为空，无法重放`)
  }
  if (target.forkMessageIndex < 0) {
    throw new Error(`第 ${target.turn} 轮之前没有可分叉的开场白或助手正文`)
  }

  return {
    ...target,
    totalRounds: rounds.length,
    isLatestRound: target === rounds[rounds.length - 1],
  }
}

function summarizeToolCalls(toolCalls = []) {
  return toolCalls.map(tc => ({
    name: str(tc?.name),
    isError: Boolean(tc?.isError),
    ...(tc?.agentSessionId ? { agentSessionId: str(tc.agentSessionId) } : {}),
    ...(tc?.arguments !== undefined && tc?.arguments !== null ? { arguments: tc.arguments } : {}),
  }))
}

export function extractReplayTurnSnapshot({
  chat = {},
  view = null,
  fgEvents = [],
  fgEventsStartIndex = 0,
  background = null,
  requests = [],
  targetTurn,
  targetUserInput = '',
  targetAssistantIndex = -1,
  foregroundReply,
  isFork = false,
  isLatestRound = true,
} = {}) {
  const storyMessages = extractStoryMessages(chat, view)
  let assistantMsg = null
  if (isFork) {
    assistantMsg = foregroundReply === undefined
      ? storyMessages.findLast(m => m.role === 'assistant') || null
      : foregroundReply
  } else {
    if (Number.isInteger(targetTurn) && targetTurn > 0) {
      assistantMsg = storyMessages.findLast(m => m.role === 'assistant' && m.turn === targetTurn) || null
    }
    if (!assistantMsg && targetAssistantIndex >= 0 && Array.isArray(chat?.messages) && chat.messages[targetAssistantIndex]) {
      const raw = chat.messages[targetAssistantIndex]
      assistantMsg = {
        turn: Number(raw.turn ?? targetTurn ?? 0),
        role: 'assistant',
        text: str(raw.displayText || raw.text || raw.sourceText),
        rawText: str(raw.sourceText || raw.text),
      }
    }
  }

  const effectiveTurn = assistantMsg?.turn ?? targetTurn ?? null
  const body = str(assistantMsg?.text)

  // Foreground tools
  let foregroundTools = []
  if (isFork) {
    const newEvents = Array.isArray(fgEvents) ? fgEvents.slice(Math.max(0, fgEventsStartIndex)) : []
    const trace = summarizeNativeTrace(newEvents)
    foregroundTools = summarizeToolCalls(trace.turns.flatMap(t => t.toolCalls || []))
  } else {
    const trace = summarizeNativeTrace(Array.isArray(fgEvents) ? fgEvents : [])
    const needle = str(targetUserInput).trim()
    let matchedTurn = null
    if (needle) {
      matchedTurn = trace.turns.findLast(t => str(t.userInput).trim() === needle)
        || trace.turns.findLast(t => str(t.userInput).includes(needle))
        || null
    }
    if (!matchedTurn && isLatestRound && trace.turns.length > 0) {
      matchedTurn = trace.turns[trace.turns.length - 1]
    }
    if (matchedTurn) {
      foregroundTools = summarizeToolCalls(matchedTurn.toolCalls || [])
    }
  }

  // Background runs & tools (prefer background.runs; fall back to persisted background requests)
  const allRuns = Array.isArray(background?.runs) ? background.runs : []
  const hasTurnTaggedRuns = allRuns.some(r => r && r.turn !== undefined && r.turn !== null)
  const matchedRuns = isFork || !hasTurnTaggedRuns
    ? allRuns
    : allRuns.filter(r => Number(r?.turn) === Number(effectiveTurn))

  const allBgRequests = (Array.isArray(requests) ? requests : []).filter(r => r && r.scope === 'background')
  const matchedBgRequests = isFork
    ? allBgRequests
    : allBgRequests.filter(r => Number(r.turn) === Number(effectiveTurn))

  let backgroundRuns = matchedRuns.map(r => ({
    task: str(r?.task),
    status: str(r?.status),
    member: str(r?.member),
    agentSessionId: str(r?.agentSessionId),
    ...(r?.turn !== undefined ? { turn: Number(r.turn) } : {}),
    ...(r?.error ? { error: str(r.error) } : {}),
  }))

  if (!backgroundRuns.length && matchedBgRequests.length) {
    const seenRunKeys = new Set()
    for (const req of matchedBgRequests) {
      const key = `${str(req.task)}:${str(req.sessionId)}:${str(req.agentTurn ?? '')}:${str(req.status)}`
      if (seenRunKeys.has(key)) continue
      seenRunKeys.add(key)
      backgroundRuns.push({
        task: str(req.task),
        status: str(req.status),
        member: '',
        agentSessionId: str(req.sessionId),
        ...(req.turn !== undefined ? { turn: Number(req.turn) } : {}),
        ...(req.agentTurn !== undefined ? { agentTurn: Number(req.agentTurn) } : {}),
        ...(req.error ? { error: str(req.error) } : {}),
      })
    }
  }

  const agentTurnsBySession = new Map()
  for (const req of matchedBgRequests) {
    const sid = str(req.sessionId)
    const agentTurn = Number(req.agentTurn)
    if (sid && Number.isInteger(agentTurn) && agentTurn > 0) {
      if (!agentTurnsBySession.has(sid)) agentTurnsBySession.set(sid, new Set())
      agentTurnsBySession.get(sid).add(agentTurn)
    }
  }

  const allAgents = Array.isArray(background?.agents) ? background.agents : []
  const matchedAgentIds = new Set([
    ...backgroundRuns.map(r => r.agentSessionId).filter(Boolean),
    ...agentTurnsBySession.keys(),
  ])
  const selectedAgents = isFork || matchedAgentIds.size === 0
    ? allAgents
    : allAgents.filter(a => matchedAgentIds.has(str(a?.nativeSessionId)))

  const backgroundTools = []
  for (const agent of selectedAgents) {
    const trace = summarizeNativeTrace(Array.isArray(agent?.events) ? agent.events : [])
    const expectedAgentTurns = agentTurnsBySession.get(str(agent?.nativeSessionId))
    let turnsToInspect = trace.turns
    if (!isFork && expectedAgentTurns && expectedAgentTurns.size > 0) {
      const byNativeTurn = trace.turns.filter(t => Number.isInteger(t.nativeTurn) && expectedAgentTurns.has(t.nativeTurn))
      if (byNativeTurn.length > 0) turnsToInspect = byNativeTurn
    } else if (!isFork && matchedAgentIds.size === 0 && trace.turns.length > 1 && isLatestRound) {
      turnsToInspect = [trace.turns[trace.turns.length - 1]]
    }
    for (const t of turnsToInspect) {
      for (const tc of t.toolCalls || []) {
        backgroundTools.push({
          name: str(tc.name),
          isError: Boolean(tc.isError),
          agentSessionId: str(agent?.nativeSessionId),
          ...(tc.arguments !== undefined && tc.arguments !== null ? { arguments: tc.arguments } : {}),
        })
      }
    }
  }

  // MVU stat_data
  const floors = extractSessionVarFloors(chat, view)
  let floor = null
  if (floors.length > 0) {
    if (isFork) {
      floor = (effectiveTurn !== null ? floors.findLast(f => f.turn === effectiveTurn) : null) || floors[floors.length - 1]
    } else {
      floor = (effectiveTurn !== null ? floors.findLast(f => f.turn === effectiveTurn) : null)
        || (targetAssistantIndex >= 0 ? floors.findLast(f => f.messageIndex === targetAssistantIndex) : null)
        || null
    }
  }

  return {
    turn: effectiveTurn,
    body,
    bodyLength: body.length,
    bodyPreview: previewText(body),
    foregroundError: chat?.foregroundError || null,
    settleStatus: chat?.settleStatus || null,
    mvuEnabled: Boolean(chat?.mvu?.enabled),
    mvuChangeCount: Array.isArray(floor?.receipt?.changes) ? floor.receipt.changes.length : 0,
    foregroundTools,
    backgroundTools,
    backgroundRuns,
    statData: floor ? floor.statData : null,
    mvuReceipt: floor?.receipt || null,
  }
}

export function buildReplayComparison({ source, replay, target, before, after, waitedMs = 0, cleanedUp = false }) {
  const hasMvu = Boolean(before?.statData || after?.statData)
  const mvuDiff = hasMvu ? diffStatData(before?.statData || {}, after?.statData || {}) : []
  return {
    source,
    replay,
    target: {
      turn: target.turn,
      roundIndex: target.roundIndex,
      forkMessageIndex: target.forkMessageIndex,
      forkTurn: target.forkTurn,
      forkIsGreeting: Boolean(target.forkIsGreeting),
      userInput: target.userInput,
    },
    before,
    after,
    comparison: {
      bodyChanged: str(before?.body) !== str(after?.body),
      bodyLengthDelta: (Number(after?.bodyLength) || 0) - (Number(before?.bodyLength) || 0),
      foregroundErrorBefore: before?.foregroundError || null,
      foregroundErrorAfter: after?.foregroundError || null,
      foregroundToolsBefore: (before?.foregroundTools || []).map(t => `${t.name}${t.isError ? '[ERR]' : ''}`),
      foregroundToolsAfter: (after?.foregroundTools || []).map(t => `${t.name}${t.isError ? '[ERR]' : ''}`),
      backgroundToolsBefore: (before?.backgroundTools || []).map(t => `${t.name}${t.isError ? '[ERR]' : ''}`),
      backgroundToolsAfter: (after?.backgroundTools || []).map(t => `${t.name}${t.isError ? '[ERR]' : ''}`),
      hasMvu,
      mvuDiffCount: mvuDiff.length,
      mvuDiff,
    },
    waitedMs,
    cleanedUp: Boolean(cleanedUp),
  }
}

function formatToolList(tools = []) {
  if (!tools.length) return '（无）'
  return tools.map(t => `${t.name}${t.isError ? '[ERROR]' : ''}`).join(', ')
}

function formatBackgroundRunsList(runs = []) {
  if (!runs.length) return '（无）'
  return runs.map(r => `${r.task || 'task'}[${r.status || '?'}]${r.error ? `(err: ${r.error})` : ''}`).join(', ')
}

export function formatReplayReportText(report) {
  const lines = [
    '=== 现场无损分叉复现验证报告 ===',
    `原局 chatId: ${report.source.chatId} (sessionId=${report.source.sessionId || '-'}, 标题=${report.source.title || '-'})`,
    `复现局 chatId: ${report.replay.chatId} (sessionId=${report.replay.sessionId || '-'})`,
    `复现局标题: ${report.replay.title}`,
    `复现局状态: ${report.cleanedUp ? '已清理（--cleanup）' : '已保留在 WebUI 左侧对话列表，可直接点进查看'}`,
    `重放轮次: 第 ${report.target.turn} 轮（分叉基点：${report.target.forkIsGreeting ? '开场白' : `第 ${report.target.forkTurn} 轮`}，messageIndex=${report.target.forkMessageIndex}，耗时 ${report.waitedMs}ms）`,
    `原始用户输入: ${previewText(report.target.userInput, 200)}`,
    '',
    '--- 正文对比（修复前 vs 修复后） ---',
    `修复前 (${report.before.bodyLength}字${report.before.foregroundError ? `, 错误=${str(report.before.foregroundError?.message || report.before.foregroundError)}` : ''}): ${report.before.bodyPreview || '（空）'}`,
    `修复后 (${report.after.bodyLength}字${report.after.foregroundError ? `, 错误=${str(report.after.foregroundError?.message || report.after.foregroundError)}` : ''}): ${report.after.bodyPreview || '（空）'}`,
    '',
    '--- 前后台工具调用对比 ---',
    `修复前 前台工具: ${formatToolList(report.before.foregroundTools)}`,
    `修复后 前台工具: ${formatToolList(report.after.foregroundTools)}`,
    `修复前 后台任务: ${formatBackgroundRunsList(report.before.backgroundRuns)}`,
    `修复后 后台任务: ${formatBackgroundRunsList(report.after.backgroundRuns)}`,
    `修复前 后台工具: ${formatToolList(report.before.backgroundTools)}`,
    `修复后 后台工具: ${formatToolList(report.after.backgroundTools)}`,
    `修复前 MVU 回执: ${report.before.mvuChangeCount ? `🎚 ${report.before.mvuChangeCount} 项变更` : (report.before.mvuReceipt?.status || '无')}`,
    `修复后 MVU 回执: ${report.after.mvuChangeCount ? `🎚 ${report.after.mvuChangeCount} 项变更` : (report.after.mvuReceipt?.status || '无')}`,
    '',
    '--- MVU stat_data 差异（修复前 vs 修复后） ---',
  ]
  if (!report.comparison.hasMvu) {
    lines.push('（双方均无 MVU stat_data 快照）')
  } else if (!report.comparison.mvuDiff.length) {
    lines.push('（MVU stat_data 无差异）')
  } else {
    for (const item of report.comparison.mvuDiff) {
      const deltaTag = item.delta !== undefined ? ` (Δ${item.delta >= 0 ? '+' : ''}${item.delta})` : ''
      if (item.op === 'add') lines.push(`  + ${item.path} = ${JSON.stringify(item.after)}`)
      else if (item.op === 'remove') lines.push(`  - ${item.path} (原值 ${JSON.stringify(item.before)})`)
      else lines.push(`  ~ ${item.path}: ${JSON.stringify(item.before)} -> ${JSON.stringify(item.after)}${deltaTag}`)
    }
  }
  return lines.join('\n')
}

function printOutput(data, json, formatter, write = chunk => process.stdout.write(chunk)) {
  if (json) {
    write(JSON.stringify(data, null, 2) + '\n')
  } else {
    const text = formatter(data)
    if (text !== undefined && text !== null) write(String(text) + '\n')
  }
}

export async function runPlayCommand(args = [], { client: injectedClient, stdout } = {}) {
  const write = typeof stdout === 'function' ? stdout : chunk => process.stdout.write(chunk)
  const out = (data, json, formatter) => printOutput(data, json, formatter, write)
  const normalizedArgs = args[0] === 'play' ? args.slice(1) : args
  if (normalizedArgs.length === 0 || normalizedArgs[0] === '--help' || normalizedArgs[0] === '-h' || normalizedArgs[0] === 'help' || normalizedArgs.includes('--help') || normalizedArgs.includes('-h')) {
    write(renderPlayHelp() + '\n')
    return
  }

  const options = parsePlayCliArgs(normalizedArgs)
  if (!PLAY_SUBCOMMANDS.includes(options.subcommand)) {
    console.error('未知 play 子命令：' + (options.subcommand || '(空)'))
    console.error('运行 dsh-tavern play --help 查看可用子命令。')
    process.exitCode = 2
    return
  }

  const client = injectedClient || createPlayClient({
    url: options.url,
    token: options.token,
    dshHome: options.dshHome,
  })

  if (options.subcommand === 'cards') {
    const res = await client.rpc('gameplay.cards', {})
    const cards = (Array.isArray(res.cards) ? res.cards : []).map(card => ({
      file: path.basename(str(card.path)),
      path: str(card.path),
      name: str(card.name),
    }))
    out({ cards }, options.json, () => {
      if (!cards.length) return '未找到人物卡。'
      return cards.map(c => `${c.file}\t${c.name || '-'}\t${c.path}`).join('\n')
    })
    return
  }

  if (options.subcommand === 'openings') {
    const cardQuery = options.card || options.positionals[0]
    if (!cardQuery) throw new Error('请提供人物卡文件名或名称：dsh-tavern play openings <card>')
    const cardsRes = await client.rpc('gameplay.cards', {})
    const card = resolveCardArg(Array.isArray(cardsRes.cards) ? cardsRes.cards : [], cardQuery)
    const openingsRes = await client.rpc('getCardOpenings', { path: card.path })
    const result = { card: { file: path.basename(card.path), path: card.path, name: card.name }, openings: openingsRes.openings || openingsRes }
    out(result, options.json, () => {
      const list = Array.isArray(openingsRes.openings) ? openingsRes.openings : []
      if (!list.length) return `人物卡 ${card.name || card.path} 仅有默认开场白。`
      return list.map(item => {
        const preview = str(item.text || item.greeting || item.preview).replace(/\s+/g, ' ').slice(0, 80)
        return `${str(item.id)}\t${str(item.label || item.title || '-')}\t${preview}`
      }).join('\n')
    })
    return
  }

  if (options.subcommand === 'presets') {
    const res = await client.rpc('listPresets', {})
    const presets = Array.isArray(res.presets) ? res.presets : []
    out({ presets, selected: res.selected || '' }, options.json, () => {
      if (!presets.length) return '未找到预设。'
      return presets.map(p => `${p.path === res.selected ? '*' : ' '} ${str(p.path)}\t${str(p.name || '-')}`).join('\n')
    })
    return
  }

  if (options.subcommand === 'scripts') {
    const res = await client.rpc('listResources', {})
    const scripts = (Array.isArray(res.resources) ? res.resources : []).map(item => ({
      file: path.basename(str(item.path)),
      path: str(item.path),
      title: str(item.title || item.name),
      sourceChars: Number(item.sourceChars) || 0,
      chunkCount: Number(item.chunkCount) || 0,
      styleReferenceGlobal: Boolean(item.styleReferenceGlobal),
    }))
    out({ scripts, globalStyleReference: res.globalStyleReference || null }, options.json, () => {
      if (!scripts.length) return '未找到可用剧本/素材。'
      return scripts.map(s => `${s.styleReferenceGlobal ? '*' : ' '} ${s.file}\t${s.path}\t${s.sourceChars}字`).join('\n')
    })
    return
  }

  if (options.subcommand === 'models') {
    const [catalogRes, settingsRes] = await Promise.all([
      client.rpc('getTavernModelCatalog', {}),
      client.rpc('getTavernSettings', {}).catch(() => null),
    ])
    let catalog = Array.isArray(catalogRes.modelCatalog) ? catalogRes.modelCatalog : []
    const parsedPm = splitProviderModel(options.provider, options.model)
    if (parsedPm.provider) {
      catalog = catalog.filter(group => group.provider === parsedPm.provider)
    }
    let reasoning = null
    if (parsedPm.provider && parsedPm.model) {
      const r = await client.rpc('getBackgroundModelReasoning', { provider: parsedPm.provider, model: parsedPm.model }).catch(() => null)
      reasoning = r?.reasoning || null
    } else if (options.showReasoning) {
      const detailed = []
      for (const group of catalog) {
        const models = []
        for (const item of Array.isArray(group.models) ? group.models : []) {
          const modelId = typeof item === 'string' ? item : str(item?.id || item?.model)
          const r = modelId
            ? await client.rpc('getBackgroundModelReasoning', { provider: group.provider, model: modelId }).catch(() => null)
            : null
          models.push({ ...(typeof item === 'object' ? item : { id: modelId }), reasoning: r?.reasoning || null })
        }
        detailed.push({ ...group, models })
      }
      catalog = detailed
    }
    const payload = {
      modelCatalog: catalog,
      defaultBackgroundModel: settingsRes?.settings?.defaultBackgroundModel || null,
      ...(reasoning !== null ? { reasoning } : {}),
    }
    out(payload, options.json, () => {
      if (parsedPm.provider && parsedPm.model) {
        const efforts = Array.isArray(reasoning?.efforts) ? reasoning.efforts.map(e => typeof e === 'string' ? e : str(e.id || e.value)).join(', ') : '默认（无额外强度档位）'
        return `${parsedPm.provider}/${parsedPm.model}\n思考强度：${efforts}`
      }
      const lines = []
      for (const group of catalog) {
        for (const item of Array.isArray(group.models) ? group.models : []) {
          const id = typeof item === 'string' ? item : str(item?.id || item?.model)
          const efforts = Array.isArray(item?.reasoning?.efforts)
            ? ' [' + item.reasoning.efforts.map(e => typeof e === 'string' ? e : str(e.id || e.value)).join(',') + ']'
            : ''
          lines.push(`${group.provider}/${id}${efforts}`)
        }
      }
      return lines.length ? lines.join('\n') : '未发现可用模型。'
    })
    return
  }

  if (options.subcommand === 'sessions') {
    const res = await client.rpc('listSessions', {})
    const all = Array.isArray(res.sessions) ? res.sessions : []
    const sessions = (options.all ? all : all.filter(s => str(s.sessionId).startsWith('test-'))).map(s => ({
      sessionId: str(s.sessionId),
      chatId: str(s.id || s.chatId),
      cardPath: str(s.cardPath),
      cardName: str(s.cardName),
      title: str(s.title),
      mode: str(s.mode || 'story'),
      updatedAt: Number(s.updatedAt) || 0,
    }))
    out({ sessions }, options.json, () => {
      if (!sessions.length) return options.all ? '当前没有会话。' : '当前没有测试会话（加 --all 可查看全部会话）。'
      return sessions.map(s => `${s.sessionId}\t${s.chatId || '-'}\t${s.cardName || s.title || '-'}\t${s.updatedAt ? new Date(s.updatedAt).toISOString() : '-'}`).join('\n')
    })
    return
  }

  if (options.subcommand === 'new') {
    const cardQuery = options.card || options.positionals[0]
    let sourceCard = ''
    let resolvedCard = null
    if (options.mode !== 'card' || cardQuery) {
      if (!cardQuery) throw new Error('请指定人物卡：dsh-tavern play new --card <file|name>')
      const cardsRes = await client.rpc('gameplay.cards', {})
      resolvedCard = resolveCardArg(Array.isArray(cardsRes.cards) ? cardsRes.cards : [], cardQuery)
      sourceCard = path.basename(resolvedCard.path)
    }
    let pm = splitProviderModel(options.provider, options.model)
    if (!pm.provider || !pm.model) {
      const def = await resolveDefaultModel(client)
      pm = { provider: pm.provider || def.provider, model: pm.model || def.model }
    }
    const model = {
      provider: pm.provider,
      model: pm.model,
      ...(options.reasoning ? { reasoningEffort: options.reasoning } : {}),
    }
    const createArgs = {
      ...(sourceCard ? { sourceCard } : {}),
      mode: options.mode || 'story',
      model,
      skipBrowserScripts: !options.strictMvu,
      ...(options.user ? { userName: options.user } : {}),
      ...(options.opening ? { openingId: options.opening } : {}),
    }
    if (options.preset !== undefined) {
      const normalized = normalizePresetArg(options.preset)
      if (normalized === '') createArgs.preset = ''
      else {
        const presetsRes = await client.rpc('listPresets', {})
        createArgs.preset = resolvePresetArg(presetsRes?.presets, normalized)
      }
    }
    assertNoStyleReferenceConflict(options.styleReference !== undefined, options.styleReferenceFile !== undefined)
    if (options.styleReference !== undefined) {
      const normalized = normalizePresetArg(options.styleReference)
      if (normalized === '') createArgs.styleReference = ''
      else {
        const resourcesRes = await client.rpc('listResources', {})
        createArgs.styleReference = resolveScriptArg(resourcesRes?.resources, normalized)
      }
    } else if (options.styleReferenceFile !== undefined) {
      const fileArg = str(options.styleReferenceFile).trim()
      if (!fileArg || fileArg === 'none' || fileArg === 'off') createArgs.styleReferenceText = ''
      else {
        const abs = path.resolve(fileArg)
        try {
          createArgs.styleReferenceText = await readLocalTextFile(abs)
        } catch (error) {
          if (error?.code === 'DSH_TAVERN_TEXT_ENCODING') throw error
          throw new Error(`未找到文风参考本地文件：${fileArg}（已查找：${abs}）`)
        }
      }
    }
    if (options.polishProvider || options.polishModel || options.polishReasoning) {
      const pPm = splitProviderModel(options.polishProvider, options.polishModel)
      if (!pPm.provider || !pPm.model) throw new Error('设置精修模型时需提供 --polish-provider 与 --polish-model（或 --polish-model <provider>/<model>）')
      createArgs.polishModel = {
        provider: pPm.provider,
        model: pPm.model,
        ...(options.polishReasoning ? { reasoningEffort: options.polishReasoning } : {}),
      }
    }
    if (options.systemAppendFile !== undefined) {
      const fileArg = str(options.systemAppendFile).trim()
      if (!fileArg || fileArg === 'none' || fileArg === 'off') createArgs.systemAppend = ''
      else {
        createArgs.systemAppend = await readLocalTextFile(path.resolve(fileArg))
      }
    } else if (options.systemAppend !== undefined) {
      createArgs.systemAppend = options.systemAppend === 'none' ? '' : options.systemAppend
    }
    if (options.bgDefault) {
      createArgs.backgroundModel = null
    } else if (options.bgProvider || options.bgModel || options.bgReasoning) {
      const bgPm = splitProviderModel(options.bgProvider, options.bgModel)
      if (!bgPm.provider || !bgPm.model) throw new Error('设置后台模型时需同时提供 --bg-provider 与 --bg-model（或 --bg-model <provider>/<model>）')
      createArgs.backgroundModel = {
        provider: bgPm.provider,
        model: bgPm.model,
        ...(options.bgReasoning ? { reasoningEffort: options.bgReasoning } : {}),
      }
    }

    const res = await client.rpc('gameplay.create', createArgs)
    if (res.error) throw new Error(`开局失败（sessionId=${res.sessionId || '-'}）：${res.error}`)
    const chat = res.chat || {}
    const messages = extractStoryMessages(chat)
    const opening = messages.find(m => m.role === 'assistant') || null
    const summary = {
      sessionId: res.sessionId,
      chatId: str(chat.id),
      cardPath: str(chat.cardPath || resolvedCard?.path),
      cardName: str(chat.cardName || resolvedCard?.name),
      mode: str(chat.mode || options.mode),
      model: res.model,
      backgroundModel: res.backgroundModel ?? null,
      preset: chat.runtimePreset ?? null,
      requiresBrowser: Boolean(res.requiresBrowser),
      mvuSkipped: Boolean(res.mvuSkipped),
      opening: opening ? opening.text : '',
    }
    out(summary, options.json, () => [
      `sessionId: ${summary.sessionId}`,
      `chatId: ${summary.chatId}`,
      `人物卡: ${summary.cardName || summary.cardPath || '-'}`,
      `前台模型: ${summary.model?.provider}/${summary.model?.model}${summary.model?.reasoningEffort ? ` (reasoning=${summary.model.reasoningEffort})` : ''}`,
      ...(summary.backgroundModel ? [`后台模型: ${summary.backgroundModel.provider}/${summary.backgroundModel.model}${summary.backgroundModel.reasoningEffort ? ` (reasoning=${summary.backgroundModel.reasoningEffort})` : ''}`] : []),
      ...(summary.mvuSkipped ? ['MVU: 已跳过浏览器脚本运行时（仅游玩正文，不输出 MVU）'] : []),
      ...(summary.opening ? ['', '--- 开场白 ---', summary.opening] : []),
    ].join('\n'))
    return
  }

  if (options.subcommand === 'run') {
    const configPath = options.positionals[0]
    if (!configPath) throw new Error('请提供测试配置文件路径：dsh-tavern play run <scenario.yaml|json> [--check] [--out <report.json>] [--json]')
    assertNoStyleReferenceConflict(options.styleReference !== undefined, options.styleReferenceFile !== undefined)
    const { runPlayScenario } = await import('./play-runner.mjs')
    const report = await runPlayScenario(configPath, {
      client,
      checkOnly: options.check,
      overrideProvider: options.provider,
      overrideModel: options.model,
      overrideReasoning: options.reasoning,
      overrideBgProvider: options.bgProvider,
      overrideBgModel: options.bgModel,
      overrideBgReasoning: options.bgReasoning,
      overridePreset: options.preset,
      overrideStyleReference: options.styleReference,
      overrideStyleReferenceFile: options.styleReferenceFile,
      overrideStyleReferenceInjection: options.styleReferenceInjection,
      overridePolish: options.polish,
      overridePolishProvider: options.polishProvider,
      overridePolishModel: options.polishModel,
      overridePolishReasoning: options.polishReasoning,
      overridePolishGuidance: options.polishGuidance,
      overridePolishGuidanceFile: options.polishGuidanceFile,
      overrideSystemAppend: options.systemAppend,
      overrideSystemAppendFile: options.systemAppendFile,
      overrideStrictMvu: options.strictMvu,
      out: options.out,
      html: options.html,
      noHtml: options.noHtml,
      includeRequests: options.includeRequests,
      pollMs: options.pollMs,
    })
    out(report, options.json, () => formatScenarioReportText(report))
    if (!report.passed) process.exitCode = 1
    return
  }

  if (options.subcommand === 'replay') {
    const targetChatArg = options.positionals[0]
    if (!targetChatArg) {
      throw new Error('缺少 chatId：dsh-tavern play replay <chatId> [--turn <N>] [--title <自定义标题>] [--cleanup] [--json]')
    }
    const sourceInspect = await client.rpc('gameplay.inspect', {
      chatId: targetChatArg,
      includeNative: true,
      includeRequests: true,
      includeBackground: true,
    })
    const sourceChat = sourceInspect?.chat || {}
    const sourceChatId = str(sourceInspect?.chatId || sourceChat.id || targetChatArg)
    const sourceSessionId = str(sourceInspect?.sessionId || sourceChat.sessionId)
    const sourceViewRes = sourceSessionId
      ? await client.rpc('getSession', { sessionId: sourceSessionId, fullView: true }).catch(() => null)
      : null

    const target = resolveReplayTarget(sourceChat, options.turn)
    const before = extractReplayTurnSnapshot({
      chat: sourceChat,
      view: sourceViewRes?.view || null,
      fgEvents: sourceInspect?.events || [],
      background: sourceInspect?.background || null,
      requests: sourceInspect?.requests || [],
      targetTurn: target.turn,
      targetUserInput: target.userInput,
      targetAssistantIndex: target.assistantIndex,
      isFork: false,
      isLatestRound: target.isLatestRound,
    })

    const sourceTitle = str(sourceChat.title).trim()
    const replayTitle = str(options.title).trim() || `[复现验证] ${sourceTitle || sourceChatId} · 第${target.turn}轮`
    const forkRes = await client.rpc('gameplay.fork', {
      chatId: sourceChatId,
      sessionId: sourceSessionId,
      messageIndex: target.forkMessageIndex,
      revision: sourceChat._storageRevision,
      title: replayTitle,
    })
    const forkSessionId = str(forkRes?.sessionId || forkRes?.fork?.sessionId)
    const forkChatId = str(forkRes?.chatId || forkRes?.fork?.chatId)
    if (!forkSessionId) throw new Error('无损分叉未返回新会话 ID')

    const forkBeforeRes = await client.rpc('gameplay.inspect', {
      sessionId: forkSessionId,
      includeNative: true,
    })
    const baseline = {
      eventCount: Array.isArray(forkBeforeRes?.events) ? forkBeforeRes.events.length : 0,
      sig: latestAssistantSignature(forkBeforeRes?.chat),
    }

    await client.rpc('sendPlayerInput', {
      sessionId: forkSessionId,
      text: target.userInput,
    })

    const done = await waitForTurnCompletion(client, forkSessionId, baseline, {
      waitBg: true,
      timeoutSec: options.timeoutSec,
      pollMs: options.pollMs,
      isRegen: false,
      useInspect: true,
    })

    const forkAfterRes = await client.rpc('gameplay.inspect', {
      sessionId: forkSessionId,
      includeNative: true,
      includeRequests: true,
      includeBackground: true,
    })
    const forkChat = forkAfterRes?.chat || done.chat || {}
    const resolvedForkChatId = forkChatId || str(forkAfterRes?.chatId || forkChat.id)
    const after = extractReplayTurnSnapshot({
      chat: forkChat,
      view: done.view || null,
      fgEvents: forkAfterRes?.events || [],
      fgEventsStartIndex: baseline.eventCount,
      background: forkAfterRes?.background || null,
      requests: forkAfterRes?.requests || [],
      targetTurn: done.turn ?? target.turn,
      targetUserInput: target.userInput,
      foregroundReply: done.latest,
      isFork: true,
      isLatestRound: true,
    })

    if (options.cleanup && resolvedForkChatId) {
      await client.rpc('deleteChat', { chatId: resolvedForkChatId })
    }

    const report = buildReplayComparison({
      source: {
        chatId: sourceChatId,
        sessionId: sourceSessionId,
        title: sourceTitle,
        cardName: str(sourceChat.cardName),
        cardPath: str(sourceChat.cardPath),
      },
      replay: {
        chatId: resolvedForkChatId,
        sessionId: forkSessionId,
        title: str(forkRes?.title || replayTitle),
      },
      target,
      before,
      after,
      waitedMs: done.waitedMs,
      cleanedUp: options.cleanup,
    })
    out(report, options.json, () => formatReplayReportText(report))
    return
  }

  const sessionId = options.positionals[0]
  if (!sessionId) throw new Error(`缺少 sessionId：dsh-tavern play ${options.subcommand} <sessionId>`)

  if (options.subcommand === 'config') {
    const patch = { sessionId }
    const hasFgChange = Boolean(options.provider || options.model || options.reasoning)
    if (hasFgChange) {
      let pm = splitProviderModel(options.provider, options.model)
      if (!pm.provider || !pm.model) {
        const current = await client.rpc('gameplay.config', { sessionId })
        pm = {
          provider: pm.provider || str(current?.model?.provider),
          model: pm.model || str(current?.model?.model),
        }
      }
      if (!pm.provider || !pm.model) throw new Error('无法解析前台模型，请指定 --provider 与 --model')
      patch.model = {
        provider: pm.provider,
        model: pm.model,
        ...(options.reasoning ? { reasoningEffort: options.reasoning } : {}),
      }
    }
    if (options.bgDefault) {
      patch.backgroundModel = null
    } else if (options.bgProvider || options.bgModel || options.bgReasoning) {
      let bgPm = splitProviderModel(options.bgProvider, options.bgModel)
      if (!bgPm.provider || !bgPm.model) {
        const current = await client.rpc('gameplay.config', { sessionId })
        bgPm = {
          provider: bgPm.provider || str(current?.backgroundModel?.provider),
          model: bgPm.model || str(current?.backgroundModel?.model),
        }
      }
      if (!bgPm.provider || !bgPm.model) throw new Error('设置后台模型时需指定 --bg-provider 与 --bg-model（或 --bg-model <provider>/<model>）')
      patch.backgroundModel = {
        provider: bgPm.provider,
        model: bgPm.model,
        ...(options.bgReasoning ? { reasoningEffort: options.bgReasoning } : {}),
      }
    }
    if (options.preset !== undefined) {
      const normalized = normalizePresetArg(options.preset)
      if (normalized === '') patch.preset = ''
      else {
        const presetsRes = await client.rpc('listPresets', {})
        patch.preset = resolvePresetArg(presetsRes?.presets, normalized)
      }
    }
    assertNoStyleReferenceConflict(options.styleReference !== undefined, options.styleReferenceFile !== undefined)
    if (options.styleReference !== undefined) {
      const normalized = normalizePresetArg(options.styleReference)
      if (normalized === '') patch.styleReference = ''
      else {
        const resourcesRes = await client.rpc('listResources', {})
        patch.styleReference = resolveScriptArg(resourcesRes?.resources, normalized)
      }
    } else if (options.styleReferenceFile !== undefined) {
      const fileArg = str(options.styleReferenceFile).trim()
      if (!fileArg || fileArg === 'none' || fileArg === 'off') patch.styleReferenceText = ''
      else {
        const abs = path.resolve(fileArg)
        try {
          patch.styleReferenceText = await readLocalTextFile(abs)
        } catch (error) {
          if (error?.code === 'DSH_TAVERN_TEXT_ENCODING') throw error
          throw new Error(`未找到文风参考本地文件：${fileArg}（已查找：${abs}）`)
        }
      }
    }
    if (options.polishProvider || options.polishModel || options.polishReasoning) {
      const pPm = splitProviderModel(options.polishProvider, options.polishModel)
      if (!pPm.provider || !pPm.model) throw new Error('设置精修模型时需提供 --polish-provider 与 --polish-model（或 --polish-model <provider>/<model>）')
      patch.polishModel = {
        provider: pPm.provider,
        model: pPm.model,
        ...(options.polishReasoning ? { reasoningEffort: options.polishReasoning } : {}),
      }
    }
    if (options.systemAppendFile !== undefined) {
      const fileArg = str(options.systemAppendFile).trim()
      if (!fileArg || fileArg === 'none' || fileArg === 'off') patch.systemAppend = ''
      else {
        patch.systemAppend = await readLocalTextFile(path.resolve(fileArg))
      }
    } else if (options.systemAppend !== undefined) {
      patch.systemAppend = options.systemAppend === 'none' ? '' : options.systemAppend
    }
    if (options.user) patch.userName = options.user

    const res = await client.rpc('gameplay.config', patch)
    out(res, options.json, () => [
      `sessionId: ${res.sessionId}`,
      `前台模型: ${res.model?.provider}/${res.model?.model}${res.model?.reasoningEffort ? ` (reasoning=${res.model.reasoningEffort})` : ''}`,
      `后台模型: ${res.backgroundModel ? `${res.backgroundModel.provider}/${res.backgroundModel.model}${res.backgroundModel.reasoningEffort ? ` (reasoning=${res.backgroundModel.reasoningEffort})` : ''}` : '跟随默认'}`,
      `预设: ${res.preset?.name || res.preset?.path || '无'}`,
      `玩家名: ${res.userName || '-'}`,
    ].join('\n'))
    return
  }

  if (options.subcommand === 'send') {
    let input = options.text !== undefined
      ? options.text
      : (options.stdin ? await readStdinText() : options.positionals.slice(1).join(' '))
    input = str(input)
    if (!input.trim()) throw new Error('请输入要发送的内容：dsh-tavern play send <sessionId> <text>（或 --stdin）')

    let baseline = null
    if (options.wait) {
      const [stateRes, nativeRes] = await Promise.all([
        client.rpc('gameplay.state', { sessionId }),
        client.rpc('gameplay.native', { sessionId }),
      ])
      baseline = {
        eventCount: Array.isArray(nativeRes?.events) ? nativeRes.events.length : 0,
        sig: latestAssistantSignature(stateRes?.chat),
      }
    }

    const sendRes = await client.rpc('gameplay.send', { sessionId, input })
    if (!options.wait) {
      out({ sessionId, accepted: Boolean(sendRes.accepted), input: sendRes.input }, options.json, () => `已发送输入（${sessionId}），未等待完成。`)
      return
    }

    const done = await waitForTurnCompletion(client, sessionId, baseline, {
      waitBg: options.waitBg,
      timeoutSec: options.timeoutSec,
      pollMs: options.pollMs,
      isRegen: false,
    })
    const result = {
      sessionId,
      accepted: true,
      turn: done.turn,
      body: done.latest?.text ?? '',
      foregroundError: done.chat?.foregroundError || null,
      settleStatus: done.chat?.settleStatus || null,
      activity: done.activity || null,
      waitedMs: done.waitedMs,
    }
    out(result, options.json, () => {
      if (result.foregroundError) return `[前台错误] ${str(result.foregroundError?.message || result.foregroundError)}\n${result.body}`.trim()
      return result.body
    })
    return
  }

  if (options.subcommand === 'regen') {
    let baseline = null
    if (options.wait) {
      const [stateRes, nativeRes] = await Promise.all([
        client.rpc('gameplay.state', { sessionId }),
        client.rpc('gameplay.native', { sessionId }),
      ])
      baseline = {
        eventCount: Array.isArray(nativeRes?.events) ? nativeRes.events.length : 0,
        sig: latestAssistantSignature(stateRes?.chat),
      }
    }

    const regenRes = await client.rpc('gameplay.regen', {
      sessionId,
      ...(options.guidance ? { guidance: options.guidance } : {}),
      ...(options.fresh ? { fresh: true } : {}),
    })
    if (!options.wait) {
      out({ sessionId, accepted: Boolean(regenRes.accepted) }, options.json, () => `已触发重新生成（${sessionId}），未等待完成。`)
      return
    }

    const done = await waitForTurnCompletion(client, sessionId, baseline, {
      waitBg: options.waitBg,
      timeoutSec: options.timeoutSec,
      pollMs: options.pollMs,
      isRegen: true,
    })
    const result = {
      sessionId,
      accepted: true,
      turn: done.turn,
      body: done.latest?.text ?? '',
      foregroundError: done.chat?.foregroundError || null,
      settleStatus: done.chat?.settleStatus || null,
      activity: done.activity || null,
      waitedMs: done.waitedMs,
    }
    out(result, options.json, () => {
      if (result.foregroundError) return `[前台错误] ${str(result.foregroundError?.message || result.foregroundError)}\n${result.body}`.trim()
      return result.body
    })
    return
  }

  if (options.subcommand === 'polish') {
    const polishArgs = {
      sessionId,
      ...(options.guidance || options.polishGuidance ? { guidance: options.guidance || options.polishGuidance } : {}),
    }
    if (options.polishProvider || options.polishModel || options.polishReasoning) {
      const pPm = splitProviderModel(options.polishProvider, options.polishModel)
      if (!pPm.provider || !pPm.model) throw new Error('设置精修模型时需提供 --polish-provider 与 --polish-model（或 --polish-model <provider>/<model>）')
      polishArgs.model = {
        provider: pPm.provider,
        model: pPm.model,
        ...(options.polishReasoning ? { reasoningEffort: options.polishReasoning } : {}),
      }
    }
    const res = await client.rpc('gameplay.polish', polishArgs)
    const okEdits = (Array.isArray(res.edits) ? res.edits : []).filter(e => e && e.status === 'ok')
    out(res, options.json, () => {
      const lines = [
        `第 ${res.turn ?? '?'} 轮精修完成：${res.changed ? `共修改 ${okEdits.length} 处` : '无需修改'}`,
      ]
      for (let i = 0; i < okEdits.length; i++) {
        const e = okEdits[i]
        lines.push(`  [${i + 1}] - ${str(e.find)}`)
        lines.push(`      + ${str(e.replace)}`)
        if (e.reason) lines.push(`      理由: ${str(e.reason)}`)
      }
      if (res.afterText) lines.push('', '--- 精修后正文 ---', res.afterText)
      return lines.join('\n')
    })
    return
  }

  if (options.subcommand === 'rollback') {
    const res = await client.rpc('gameplay.rollback', {
      sessionId,
      ...(options.turn !== undefined ? { turn: options.turn } : {}),
    })
    const stateRes = await client.rpc('gameplay.state', { sessionId }).catch(() => null)
    const messages = extractStoryMessages(stateRes?.chat || {})
    const latest = messages.findLast(m => m.role === 'assistant') || null
    const payload = {
      sessionId,
      rolledBack: Boolean(res.rolledBack),
      latestTurn: latest?.turn ?? 0,
      messageCount: messages.length,
    }
    out(payload, options.json, () => `已回退会话 ${sessionId}，当前最新轮次：${payload.latestTurn}（共 ${payload.messageCount} 条可见消息）。`)
    return
  }

  if (options.subcommand === 'body') {
    const [stateRes, viewRes] = await Promise.all([
      client.rpc('gameplay.state', { sessionId }),
      client.rpc('getSession', { sessionId, fullView: true }).catch(() => null),
    ])
    const chat = stateRes?.chat || {}
    const messages = extractStoryMessages(chat, viewRes?.view || null)
    if (options.all) {
      const payload = { sessionId, chatId: str(chat.id), messages }
      out(payload, options.json, () => {
        if (!messages.length) return '暂无正文。'
        return messages.map(m => `### [${m.role} #${m.turn}]\n${options.raw ? m.rawText : m.text}`).join('\n\n')
      })
      return
    }
    const target = options.turn !== undefined
      ? messages.findLast(m => m.turn === options.turn && m.role === 'assistant') || messages.findLast(m => m.turn === options.turn)
      : messages.findLast(m => m.role === 'assistant')
    if (!target) throw new Error(options.turn !== undefined ? `未找到第 ${options.turn} 轮正文` : '暂无助手正文')
    const text = options.raw ? target.rawText : target.text
    out({ sessionId, chatId: str(chat.id), turn: target.turn, role: target.role, text, rawText: target.rawText }, options.json, () => text)
    return
  }

  if (options.subcommand === 'vars') {
    const [stateRes, viewRes] = await Promise.all([
      client.rpc('gameplay.state', { sessionId }),
      client.rpc('getSession', { sessionId, fullView: true }).catch(() => null),
    ])
    const chat = stateRes?.chat || {}
    const floors = extractSessionVarFloors(chat, viewRes?.view || null)
    if (!floors.length) {
      const emptyPayload = {
        sessionId,
        chatId: str(chat.id),
        turn: options.turn ?? null,
        previousTurn: null,
        statData: null,
        variables: null,
        diff: [],
      }
      out(emptyPayload, options.json, () => '当前会话暂无 MVU 变量快照。')
      return
    }
    const targetIndex = options.turn !== undefined
      ? floors.findLastIndex(item => item.turn === options.turn)
      : floors.length - 1
    if (targetIndex < 0) {
      throw new Error(`未找到第 ${options.turn} 轮的 MVU 变量快照（可用轮次：${floors.map(f => f.turn).join(', ')}）`)
    }
    const current = floors[targetIndex]
    const previous = targetIndex > 0 ? floors[targetIndex - 1] : null
    const diff = previous ? diffStatData(previous.statData, current.statData) : []
    const payload = {
      sessionId,
      chatId: str(chat.id),
      turn: current.turn,
      previousTurn: previous ? previous.turn : null,
      statData: current.statData,
      ...(options.raw ? { variables: current.variables } : {}),
      ...(current.receipt ? { receipt: current.receipt } : {}),
      ...(options.diff || previous ? { diff } : {}),
    }
    out(payload, options.json, () => {
      const lines = [`=== MVU 变量快照（第 ${current.turn} 轮${previous ? `，上一轮 #${previous.turn}` : ''}） ===`]
      if (options.diff) {
        if (!previous) {
          lines.push('（无上一轮快照可对比）')
        } else if (!diff.length) {
          lines.push('（相对上一轮无变量变化）')
        } else {
          for (const item of diff) {
            const deltaTag = item.delta !== undefined ? ` (Δ${item.delta >= 0 ? '+' : ''}${item.delta})` : ''
            if (item.op === 'add') lines.push(`  + ${item.path} = ${JSON.stringify(item.after)}`)
            else if (item.op === 'remove') lines.push(`  - ${item.path} (原值 ${JSON.stringify(item.before)})`)
            else lines.push(`  ~ ${item.path}: ${JSON.stringify(item.before)} -> ${JSON.stringify(item.after)}${deltaTag}`)
          }
        }
      } else {
        lines.push(JSON.stringify(current.statData, null, 2))
      }
      return lines.join('\n')
    })
    return
  }

  if (options.subcommand === 'trace') {
    const wantFg = options.scope === 'fg' || options.scope === 'all'
    const wantBg = options.scope === 'bg' || options.scope === 'all'
    const [stateRes, requestsRes] = await Promise.all([
      client.rpc('gameplay.state', { sessionId }),
      client.rpc('gameplay.requests', { sessionId }).catch(() => ({ requests: [] })),
    ])
    const chat = stateRes?.chat || {}
    const allRequests = Array.isArray(requestsRes?.requests) ? requestsRes.requests : []
    const filterByTurn = item => options.turn === undefined || Number(item?.turn) === options.turn

    const payload = { sessionId, chatId: str(chat.id), scope: options.scope }

    if (options.agent) {
      const nativeRes = await client.rpc('gameplay.native', { sessionId, nativeSessionId: options.agent })
      payload.agent = {
        nativeSessionId: options.agent,
        trace: summarizeNativeTrace(nativeRes?.events || [], { includeRaw: options.rawEvents }),
      }
      out(payload, options.json, () => formatTraceText(payload))
      return
    }

    if (wantFg) {
      const fgNative = await client.rpc('gameplay.native', { sessionId })
      const fgRequests = allRequests
        .filter(r => r?.scope !== 'background' && filterByTurn(r))
        .map(r => summarizeRequestRecord(r, options.includeRequests))
      payload.foreground = {
        nativeSessionId: sessionId,
        trace: summarizeNativeTrace(fgNative?.events || [], { includeRaw: options.rawEvents }),
        requests: fgRequests,
      }
    }

    if (wantBg) {
      const [bgRunsRes, wbLogRes] = await Promise.all([
        client.rpc('getBackgroundRuns', { sessionId }).catch(() => null),
        client.rpc('getWorldBookRecallLog', { sessionId, ...(options.turn !== undefined ? { turn: options.turn } : {}) }).catch(() => null),
      ])
      const runs = Array.isArray(bgRunsRes?.runs) ? bgRunsRes.runs : []
      const agentIds = new Set()
      if (typeof chat.backgroundSessionId === 'string' && chat.backgroundSessionId) agentIds.add(chat.backgroundSessionId)
      for (const run of runs) {
        if (typeof run?.agentSessionId === 'string' && run.agentSessionId) agentIds.add(run.agentSessionId)
      }
      for (const req of allRequests) {
        if (req?.scope === 'background' && typeof req.sessionId === 'string' && req.sessionId && req.sessionId !== sessionId) {
          agentIds.add(req.sessionId)
        }
      }
      const agents = []
      for (const nativeSessionId of agentIds) {
        const res = await client.rpc('gameplay.native', { sessionId, nativeSessionId }).catch(() => null)
        if (res && Array.isArray(res.events)) {
          agents.push({
            nativeSessionId,
            trace: summarizeNativeTrace(res.events, { includeRaw: options.rawEvents }),
          })
        }
      }
      const bgRequests = allRequests
        .filter(r => r?.scope === 'background' && filterByTurn(r))
        .map(r => summarizeRequestRecord(r, options.includeRequests))
      payload.background = {
        activity: stateRes?.activity || null,
        runs,
        turns: Array.isArray(bgRunsRes?.turns) ? bgRunsRes.turns : [],
        agents,
        requests: bgRequests,
        worldBookRecall: wbLogRes || null,
      }
    }

    out(payload, options.json, () => formatTraceText(payload))
    return
  }

  if (options.subcommand === 'status') {
    const [stateRes, configRes, bgRunsRes] = await Promise.all([
      client.rpc('gameplay.state', { sessionId }),
      client.rpc('gameplay.config', { sessionId }).catch(() => null),
      client.rpc('getBackgroundRuns', { sessionId }).catch(() => null),
    ])
    const chat = stateRes?.chat || {}
    const messages = extractStoryMessages(chat)
    const latest = messages.findLast(m => m.role === 'assistant')
    const status = {
      sessionId,
      chatId: str(chat.id),
      cardPath: str(chat.cardPath),
      cardName: str(chat.cardName),
      mode: str(chat.mode),
      model: configRes?.model || null,
      backgroundModel: configRes?.backgroundModel || null,
      preset: configRes?.preset || chat.runtimePreset || null,
      messageCount: messages.length,
      latestTurn: latest?.turn ?? 0,
      regenInProgress: Boolean(chat.regenInProgress),
      settleStatus: chat.settleStatus || null,
      foregroundError: chat.foregroundError || null,
      activity: stateRes?.activity || null,
      activeBackgroundJobs: Array.isArray(bgRunsRes?.activeJobs) ? bgRunsRes.activeJobs : [],
    }
    out(status, options.json, () => [
      `sessionId: ${status.sessionId}`,
      `chatId: ${status.chatId}`,
      `人物卡: ${status.cardName || status.cardPath || '-'}`,
      `前台模型: ${status.model ? `${status.model.provider}/${status.model.model}${status.model.reasoningEffort ? ` (reasoning=${status.model.reasoningEffort})` : ''}` : '-'}`,
      `后台模型: ${status.backgroundModel ? `${status.backgroundModel.provider}/${status.backgroundModel.model}${status.backgroundModel.reasoningEffort ? ` (reasoning=${status.backgroundModel.reasoningEffort})` : ''}` : '跟随默认'}`,
      `轮次: ${status.latestTurn}（共 ${status.messageCount} 条可见消息）`,
      `重生成中: ${status.regenInProgress ? '是' : '否'}`,
      `后台状态: ${status.activity?.busy ? `运行中 (${status.activity.phase || status.activity.role || 'busy'})` : (status.settleStatus || '空闲')}`,
      ...(status.foregroundError ? [`前台错误: ${str(status.foregroundError?.message || status.foregroundError)}`] : []),
    ].join('\n'))
    return
  }

  if (options.subcommand === 'cancel') {
    const res = await client.rpc('gameplay.cancel', { sessionId })
    out({ sessionId, cancelled: Boolean(res.cancelled) }, options.json, () => `已中断会话 ${sessionId} 的前后台任务。`)
  }
}

function formatScenarioReportText(report) {
  const lines = [
    `测试场景: ${report.name || report.file}`,
    `配置路径: ${report.file}`,
    ...(report.styleReference ? [`文风参考: ${report.styleReference}（选段）`] : []),
    ...(report.styleReferenceFile ? [`文风参考文件: ${report.styleReferenceFile}（整段）`] : []),
    ...(report.sessionId ? [`sessionId: ${report.sessionId}`] : []),
    `状态: ${report.checkOnly ? (report.passed ? '检查通过' : '检查失败') : (report.passed ? '通过' : '失败')}（${report.summary.passed}/${report.summary.total} 步，耗时 ${report.durationMs}ms）`,
  ]
  for (const step of report.steps || []) {
    const icon = step.passed ? '✔' : '✖'
    lines.push(`  ${icon} [#${step.index} ${step.action}]${step.summary ? ' ' + step.summary : ''}${step.error ? ' — ' + step.error : ''}`)
    for (const check of step.assertions || []) {
      if (!check.passed) {
        lines.push(`      ✖ 断言失败 (${check.check}): expected=${JSON.stringify(check.expected)}, actual=${JSON.stringify(check.actual)}`)
      }
    }
  }
  if (report.out) lines.push(`JSON 报告: ${report.out}`)
  if (report.htmlOut) lines.push(`HTML 报告: ${report.htmlOut}`)
  return lines.join('\n')
}

function formatTraceTurns(trace) {
  const lines = []
  for (const turn of trace?.turns || []) {
    lines.push(`  [Turn #${turn.index}${turn.completed ? '' : ' (running)'}]`)
    if (turn.userInput) lines.push(`    输入: ${turn.userInput.replace(/\s+/g, ' ').slice(0, 120)}`)
    if (turn.reasoning.length) {
      lines.push(`    思考(${turn.reasoning.length}段): ${turn.reasoning.join(' | ').replace(/\s+/g, ' ').slice(0, 160)}`)
    }
    for (const tc of turn.toolCalls) {
      const argStr = typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments)
      lines.push(`    工具: ${tc.name}(${str(argStr).slice(0, 100)})${tc.isError ? ' [ERROR]' : ''}`)
    }
    if (turn.outputs.length) {
      lines.push(`    输出: ${turn.outputs.join('').replace(/\s+/g, ' ').slice(0, 160)}`)
    }
  }
  return lines
}

function formatTraceText(payload) {
  const lines = []
  if (payload.agent) {
    lines.push(`=== Agent ${payload.agent.nativeSessionId} (${payload.agent.trace.eventCount} events) ===`)
    lines.push(...formatTraceTurns(payload.agent.trace))
    return lines.join('\n')
  }
  if (payload.foreground) {
    lines.push(`=== 前台轨迹 (${payload.foreground.nativeSessionId}, ${payload.foreground.trace.eventCount} events, ${payload.foreground.requests.length} requests) ===`)
    lines.push(...formatTraceTurns(payload.foreground.trace))
  }
  if (payload.background) {
    if (lines.length) lines.push('')
    lines.push(`=== 后台轨迹 (${payload.background.runs.length} runs, ${payload.background.agents.length} agents, ${payload.background.requests.length} requests) ===`)
    for (const run of payload.background.runs) {
      lines.push(`  - [${str(run.status)}] ${str(run.task)} (member=${str(run.member || '-')}, agent=${str(run.agentSessionId || '-')}${run.error ? `, error=${str(run.error)}` : ''})`)
    }
    for (const agent of payload.background.agents) {
      lines.push(`  -- 后台 Agent ${agent.nativeSessionId} (${agent.trace.eventCount} events) --`)
      lines.push(...formatTraceTurns(agent.trace))
    }
  }
  return lines.join('\n') || '暂无轨迹记录。'
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runPlayCommand(process.argv.slice(2)).catch(err => {
    console.error(err?.message || String(err))
    process.exitCode = 1
  })
}
