import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createPlayClient } from './play-cli.mjs'
import { renderCommandHelp } from './cli-help.mjs'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

export const CARD_MANAGEMENT_SUBCOMMANDS = [
  'list',
  'show',
  'openings',
  'worldbook',
  'import',
  'export',
  'duplicate',
  'rename',
  'delete',
]

export function parseCardCliArgs(args = []) {
  const options = {
    subcommand: '',
    positionals: [],
    json: false,
    url: '',
    token: '',
    dshHome: '',
    field: '',
    full: false,
    out: '',
    name: '',
    replace: '',
    yes: false,
  }
  const valueFlags = new Set(['--url', '--token', '--dsh-home', '--field', '--out', '-o', '--name', '--replace'])
  const positionals = []
  let stopFlags = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!stopFlags && arg === '--') { stopFlags = true; continue }
    if (!stopFlags && arg.startsWith('-')) {
      if (arg === '--json') { options.json = true; continue }
      if (arg === '--full') { options.full = true; continue }
      if (arg === '--yes' || arg === '-y') { options.yes = true; continue }
      const eq = arg.indexOf('=')
      const name = eq >= 0 ? arg.slice(0, eq) : arg
      if (!valueFlags.has(name)) throw new Error('未知选项：' + name)
      const value = eq >= 0 ? arg.slice(eq + 1) : args[++i]
      if (value === undefined) throw new Error('选项缺少参数：' + name)
      switch (name) {
        case '--url': options.url = value; break
        case '--token': options.token = value; break
        case '--dsh-home': options.dshHome = value; break
        case '--field': options.field = value; break
        case '--out':
        case '-o': options.out = value; break
        case '--name': options.name = value; break
        case '--replace': options.replace = value; break
      }
      continue
    }
    positionals.push(arg)
  }
  options.subcommand = positionals[0] || ''
  options.positionals = positionals.slice(1)
  return options
}

function resolveCardQuery(cards, query) {
  const wanted = str(query).trim()
  if (!wanted) return null
  const normalizedPath = wanted.startsWith('cards/') ? wanted : `cards/${wanted}`
  const byExactPath = cards.find(card => card.path === wanted || card.path === normalizedPath)
  if (byExactPath) return byExactPath
  const byBasename = cards.find(card => path.basename(str(card.path)) === wanted)
  if (byBasename) return byBasename
  const byName = cards.filter(card => str(card.name).trim() === wanted)
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) {
    throw new Error(`人物卡名称「${wanted}」存在多张同名卡，请使用文件名（如 ${byName.map(c => path.basename(c.path)).join(', ')}）`)
  }
  throw new Error(`未找到人物卡：${wanted}`)
}

export function summarizeCardDetail(card) {
  if (!card || typeof card !== 'object') return {}
  const data = card.data && typeof card.data === 'object' ? card.data : card
  const altGreetings = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : (Array.isArray(card.alternateGreetings) ? card.alternateGreetings : [])
  const tags = Array.isArray(data.tags) ? data.tags : (Array.isArray(card.tags) ? card.tags : [])
  const extensions = data.extensions && typeof data.extensions === 'object' ? data.extensions : (card.extensions && typeof card.extensions === 'object' ? card.extensions : {})
  const regexScripts = Array.isArray(extensions.regex_scripts) ? extensions.regex_scripts : (Array.isArray(card.regexScripts) ? card.regexScripts : [])
  const helperScripts = Array.isArray(extensions.tavern_helper?.scripts) ? extensions.tavern_helper.scripts : (Array.isArray(card.helperScripts) ? card.helperScripts : [])
  const worldBookEntries = Array.isArray(data.character_book?.entries)
    ? data.character_book.entries.length
    : (data.character_book?.entries && typeof data.character_book.entries === 'object'
      ? Object.keys(data.character_book.entries).length
      : Number(card.characterBookEntryCount || 0))
  const firstMes = str(data.first_mes ?? card.firstMes ?? card.first_mes)
  const description = str(data.description ?? card.description)
  const personality = str(data.personality ?? card.personality)
  const scenario = str(data.scenario ?? card.scenario)
  const systemPrompt = str(data.system_prompt ?? card.systemPrompt ?? card.system_prompt)
  const postHistory = str(data.post_history_instructions ?? card.postHistoryInstructions ?? card.post_history_instructions)

  return {
    path: str(card.path),
    file: path.basename(str(card.path)),
    name: str(data.name ?? card.name),
    creator: str(data.creator ?? card.creator),
    characterVersion: str(data.character_version ?? card.characterVersion ?? card.character_version),
    tags,
    description,
    personality,
    scenario,
    first_mes: firstMes,
    system_prompt: systemPrompt,
    post_history_instructions: postHistory,
    alternateGreetingsCount: altGreetings.length,
    worldBookEntryCount: worldBookEntries,
    regexScriptCount: regexScripts.length,
    helperScriptCount: helperScripts.length,
    hasMvu: Boolean(card.mvu?.enabled || extensions.mvu || helperScripts.some(s => /mvu/i.test(str(s?.name || s?.id)))),
  }
}

function readCardField(card, fieldName) {
  const data = card?.data && typeof card.data === 'object' ? card.data : {}
  const aliases = {
    first_mes: ['first_mes', 'firstMes'],
    system_prompt: ['system_prompt', 'systemPrompt'],
    post_history_instructions: ['post_history_instructions', 'postHistoryInstructions'],
    alternate_greetings: ['alternate_greetings', 'alternateGreetings'],
    creator_notes: ['creator_notes', 'creatorNotes'],
    mes_example: ['mes_example', 'mesExample'],
    character_version: ['character_version', 'characterVersion'],
    character_book: ['character_book', 'characterBook'],
  }
  const keys = aliases[fieldName] || [fieldName]
  for (const key of keys) {
    if (Object.hasOwn(data, key)) return data[key]
    if (card && Object.hasOwn(card, key)) return card[key]
  }
  throw new Error(`人物卡不包含字段：${fieldName}`)
}

function printOutput(data, json, formatter, write) {
  if (json) {
    write(JSON.stringify(data, null, 2) + '\n')
  } else {
    const text = formatter(data)
    if (text !== undefined && text !== null) write(String(text) + '\n')
  }
}

export async function runCardManagementCommand(args = [], { client: injectedClient, stdout } = {}) {
  const write = typeof stdout === 'function' ? stdout : chunk => process.stdout.write(chunk)
  const out = (data, json, formatter) => printOutput(data, json, formatter, write)

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h' || args[0] === 'help' || args.includes('--help') || args.includes('-h')) {
    write(renderCommandHelp('card') + '\n')
    return
  }

  const options = parseCardCliArgs(args)
  if (!CARD_MANAGEMENT_SUBCOMMANDS.includes(options.subcommand)) {
    throw new Error('未知 card 子命令：' + (options.subcommand || '(空)') + '；运行 dsh-tavern card --help 查看可用子命令')
  }

  const client = injectedClient || createPlayClient({
    url: options.url,
    token: options.token,
    dshHome: options.dshHome,
  })

  async function resolveTargetCard(query) {
    if (!query) throw new Error(`缺少人物卡参数：dsh-tavern card ${options.subcommand} <card>`)
    const listRes = await client.rpc('listCards', {})
    return resolveCardQuery(Array.isArray(listRes.cards) ? listRes.cards : [], query)
  }

  if (options.subcommand === 'list') {
    const res = await client.rpc('listCards', {})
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

  if (options.subcommand === 'show') {
    const matched = await resolveTargetCard(options.positionals[0])
    const res = await client.rpc('getCard', { path: matched.path })
    const card = res.card || {}
    if (options.field) {
      const value = readCardField(card, options.field)
      out({ path: matched.path, field: options.field, value }, options.json, () => {
        return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      })
      return
    }
    if (options.full) {
      out({ path: matched.path, card }, options.json, () => JSON.stringify(card, null, 2))
      return
    }
    const summary = summarizeCardDetail(card)
    out(summary, options.json, () => [
      `名称: ${summary.name || '-'}`,
      `文件: ${summary.file} (${summary.path})`,
      ...(summary.creator ? [`作者: ${summary.creator}`] : []),
      ...(summary.characterVersion ? [`版本: ${summary.characterVersion}`] : []),
      ...(summary.tags.length ? [`标签: ${summary.tags.join(', ')}`] : []),
      `备用开场白: ${summary.alternateGreetingsCount} | 内置世界书条目: ${summary.worldBookEntryCount} | 正则: ${summary.regexScriptCount} | 助手脚本: ${summary.helperScriptCount} | MVU: ${summary.hasMvu ? '是' : '否'}`,
      ...(summary.description ? ['', '--- 描述 (description) ---', summary.description.slice(0, 600) + (summary.description.length > 600 ? '\n...(使用 --field description 查看完整内容)' : '')] : []),
      ...(summary.first_mes ? ['', '--- 首条开场白 (first_mes) ---', summary.first_mes.slice(0, 400) + (summary.first_mes.length > 400 ? '\n...(使用 --field first_mes 查看完整内容)' : '')] : []),
    ].join('\n'))
    return
  }

  if (options.subcommand === 'openings') {
    const matched = await resolveTargetCard(options.positionals[0])
    const res = await client.rpc('getCardOpenings', { path: matched.path })
    const openings = Array.isArray(res.openings) ? res.openings : []
    out({ card: { file: path.basename(matched.path), path: matched.path, name: matched.name }, openings }, options.json, () => {
      if (!openings.length) return `人物卡 ${matched.name || matched.path} 仅有默认开场白。`
      return openings.map(item => {
        const preview = str(item.text || item.greeting || item.preview).replace(/\s+/g, ' ').slice(0, 100)
        return `${str(item.id)}\t${str(item.label || item.title || '-')}\t${preview}`
      }).join('\n')
    })
    return
  }

  if (options.subcommand === 'worldbook') {
    const matched = await resolveTargetCard(options.positionals[0])
    const bindingRes = await client.rpc('getWorldBookBinding', { cardPath: matched.path }).catch(() => null)
    const binding = bindingRes?.binding || null
    const sources = new Set()
    if (binding?.characterBook?.source) sources.add(binding.characterBook.source)
    for (const item of Array.isArray(binding?.books) ? binding.books : []) {
      if (item?.source) sources.add(item.source)
    }
    for (const src of Array.isArray(binding?.bound) ? binding.bound : []) {
      if (typeof src === 'string' && src) sources.add(src)
      else if (src?.source) sources.add(src.source)
    }
    const books = []
    for (const source of sources) {
      const bookRes = await client.rpc('getWorldBook', { source }).catch(() => null)
      if (bookRes) {
        const entries = Array.isArray(bookRes.entries) ? bookRes.entries : (Array.isArray(bookRes.book?.entries) ? bookRes.book.entries : [])
        books.push({
          source,
          name: str(bookRes.name || bookRes.book?.name || source),
          entryCount: entries.length,
          entries: entries.map(e => ({
            id: str(e.id ?? e.uid),
            name: str(e.comment || e.name || e.title),
            keys: Array.isArray(e.keys) ? e.keys : (Array.isArray(e.key) ? e.key : []),
            enabled: e.enabled !== false && e.disable !== true,
            constant: Boolean(e.constant),
          })),
        })
      }
    }
    const payload = { card: { file: path.basename(matched.path), path: matched.path, name: matched.name }, binding, books }
    out(payload, options.json, () => {
      if (!books.length) return `人物卡 ${matched.name || matched.path} 未绑定世界书。`
      const lines = []
      for (const book of books) {
        lines.push(`=== ${book.name} (${book.source}, ${book.entryCount} 条) ===`)
        for (const entry of book.entries) {
          const flags = [entry.enabled ? 'on' : 'off', ...(entry.constant ? ['const'] : [])].join(',')
          const keys = entry.keys.length ? ` [${entry.keys.slice(0, 5).join(', ')}]` : ''
          lines.push(`  - (${flags}) ${entry.name || entry.id || '(未命名)'}${keys}`)
        }
      }
      return lines.join('\n')
    })
    return
  }

  if (options.subcommand === 'import') {
    const fileArg = options.positionals[0]
    if (!fileArg) throw new Error('请提供要导入的 JSON 文件路径：dsh-tavern card import <file.json> [--replace <card>]')
    const absFile = path.resolve(fileArg)
    const raw = await readFile(absFile, 'utf8')
    let payload
    try { payload = JSON.parse(raw) } catch { throw new Error('人物卡文件不是有效 JSON：' + absFile) }
    let replacePath = ''
    if (options.replace) {
      const target = await resolveTargetCard(options.replace)
      replacePath = target.path
    }
    const res = await client.rpc('importCard', { payload, ...(replacePath ? { replacePath } : {}) })
    out({ imported: true, file: absFile, card: res.card || null }, options.json, () => {
      const c = res.card || {}
      return `已导入人物卡：${str(c.name || '-')} (${str(c.path || '-')})`
    })
    return
  }

  if (options.subcommand === 'export') {
    const matched = await resolveTargetCard(options.positionals[0])
    const res = await client.rpc('exportCard', { path: matched.path })
    const doc = res.document ?? res
    if (options.out) {
      const targetFile = path.resolve(options.out)
      await mkdir(path.dirname(targetFile), { recursive: true })
      await writeFile(targetFile, JSON.stringify(doc, null, 2) + '\n', 'utf8')
      out({ exported: true, path: matched.path, out: targetFile }, options.json, () => `已导出人物卡 ${matched.name || matched.path} 到 ${targetFile}`)
      return
    }
    write(JSON.stringify(doc, null, 2) + '\n')
    return
  }

  if (options.subcommand === 'duplicate') {
    const matched = await resolveTargetCard(options.positionals[0])
    const newName = options.name || options.positionals[1] || ''
    const res = await client.rpc('duplicateCard', { path: matched.path, ...(newName ? { name: newName } : {}) })
    const card = res.card || {}
    out({ duplicated: true, sourcePath: matched.path, card }, options.json, () => {
      return `已复制人物卡：${matched.path} -> ${str(card.path || '-')} (${str(card.name || '-')})`
    })
    return
  }

  if (options.subcommand === 'rename') {
    const matched = await resolveTargetCard(options.positionals[0])
    const newName = options.name || options.positionals[1]
    if (!newName) throw new Error('请提供新名称：dsh-tavern card rename <card> <newName>')
    const res = await client.rpc('renameResource', { path: matched.path, name: newName })
    out({ renamed: true, oldPath: matched.path, resource: res.resource || null }, options.json, () => {
      const r = res.resource || {}
      return `已重命名人物卡：${matched.path} -> ${str(r.path || newName)} (${str(r.name || newName)})`
    })
    return
  }

  if (options.subcommand === 'delete') {
    const matched = await resolveTargetCard(options.positionals[0])
    if (!options.yes) {
      throw new Error(`删除人物卡「${matched.name || matched.path}」(${matched.path}) 不可撤销，请追加 --yes 确认删除`)
    }
    const res = await client.rpc('deleteCard', { path: matched.path })
    out({ deleted: true, path: matched.path, name: matched.name, result: res }, options.json, () => {
      return `已删除人物卡：${matched.name || '-'} (${matched.path})`
    })
  }
}
