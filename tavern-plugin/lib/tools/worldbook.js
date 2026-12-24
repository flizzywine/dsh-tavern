import { defineTool } from '@deepseek-ai/dsh-tools'
import { WORKBENCH_LOREBOOK_TOOL } from '../domain/foreground-tools.js'
import { normalizeResourcePath, resourceKind } from '../domain/file-resources.js'
import { WORLD_BOOK_PATCH_FIELDS } from '../domain/worldbook-resource.js'
import { VALIDATION_SCHEMA, validationText } from './card-validation-check.js'
import {
  applyTextPatches,
  formatPatchDiffs,
  readEditableParagraphs,
  TEXT_PATCH_ITEM_SCHEMA,
} from '../domain/text-patch.js'

const ENTRY_ALIASES = { keys: 'primaryKeys', key: 'primaryKeys', secondary_keys: 'secondaryKeys', keysecondary: 'secondaryKeys', insertion_order: 'order', title: 'comment', name: 'comment', disable: 'disable' }

const HIDDEN_FIELDS = new Set(['ref', 'rawEntry', 'sourceUid', 'sourcePath', 'title', 'comment', 'content'])

// The model reads entries to edit them: the prose stays verbatim, unset
// settings and the duplicated raw source entry are left out.
function entryText(ref, entry, readOptions = null) {
  const settings = {}
  for (const [key, value] of Object.entries(entry || {})) {
    if (HIDDEN_FIELDS.has(key) || value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) continue
    settings[key] = value
  }
  const rawContent = text(entry && entry.content)
  if (readOptions && (readOptions.numbered || readOptions.contentQuery || readOptions.fromParagraph !== undefined || readOptions.toParagraph !== undefined)) {
    const view = readEditableParagraphs(rawContent, {
      query: readOptions.contentQuery,
      fromParagraph: readOptions.fromParagraph,
      toParagraph: readOptions.toParagraph
    })
    const note = `（共 ${view.totalParagraphs} 段，当前返回 ${view.returnedCount} 段${view.truncated ? '；可用 fromParagraph/toParagraph 或 contentQuery 继续查看' : ''}）`
    return '[' + ref + '] ' + text(entry && entry.comment) + '\n设置：' + JSON.stringify(settings) + '\n正文' + note + '：\n' + (view.returnedCount ? view.text : '（未找到匹配段落）')
  }
  return '[' + ref + '] ' + text(entry && entry.comment) + '\n设置：' + JSON.stringify(settings) + '\n正文：\n' + rawContent
}

function text(value) { return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value)) }

function bookSource(path) {
  const normalized = normalizeResourcePath(path)
  const kind = resourceKind(normalized)
  if (kind === 'card') return { kind, cardPath: normalized }
  if (kind === 'worldbook') return { kind: 'standalone', path: normalized }
  throw new Error('世界书引用路径类型不正确')
}

function sourcePath(source) {
  return source?.kind === 'card' ? source.cardPath : source?.path
}

export function registerWorldbookTools({
  chatForSession,
  checkCard,
  readChatCard,
  str,
  tools,
  worldBooks,
}) {
  async function readBound(chat) {
    const card = await readChatCard(chat)
    return { card, record: await worldBooks.bound(chat.cardPath, card, chat) }
  }

  async function boundWriteSource(chat, operations) {
    const { card, record } = await readBound(chat)
    // A merged UID or a snapshot ref need not identify the same row in any live source.
    if (record?.mergedSources || record?.localChatId != null || chat.openingWorldbookSnapshot?.version === 1) {
      const paths = (record?.mergedSources || [record]).map(item => sourcePath(item?.source)).filter(Boolean)
      throw new Error('合并书或会话快照不能直接修改，请指定源书 path 重新读取条目编号后再修改：' + paths.join('、'))
    }
    if (!record) {
      if (!card?.character_book && Array.isArray(operations) && operations.length && operations.every(op => op?.op === 'add')) {
        return { kind: 'card', cardPath: normalizeResourcePath(chat.cardPath, 'card') }
      }
      throw new Error('当前人物卡没有绑定世界书，请指定 path 后修改')
    }
    const source = bookSource(sourcePath(record.source))
    // A global book can be the only visible book without being bound to this card.
    if (source.kind === 'standalone') {
      const binding = await worldBooks.binding(chat.cardPath, { card })
      if (binding.kind === 'multiple' || binding.source?.path !== source.path) {
        throw new Error('当前世界书未单独绑定到本卡，请指定 path 重新读取后再修改：' + source.path)
      }
    }
    return source
  }

  tools.register(defineTool({
    name: WORKBENCH_LOREBOOK_TOOL,
    description: '在卡片工作台读取或修改世界书（支持独立世界书 worldbooks/... 和人物卡内置世界书 cards/...，省略 path 时操作当前人物卡绑定的世界书）。action="read" 按编号、关键词或分页读取条目（读长条目时可传 numbered=true / contentQuery / fromParagraph / toParagraph 查看带 [P1][P2]… 段号的正文）；action="update" 提交条目级最小修改（改长条目正文优先用 contentEdits 按段号、首尾锚点或短句局部替换，避免整条覆盖吞掉旧设定），改内置世界书时结果自动附带整卡格式校验。',
    parameters: {
      action: { type: 'string', enum: ['read', 'update'], required: true },
      path: { type: 'string', description: '独立世界书为 worldbooks/...，人物卡内置世界书为 cards/...；省略时使用当前绑定书。合并书须指定源路径重新读取编号后再修改' },
      ref: { type: 'string', description: 'read 用：目录中的条目编号，例如 entry:0' },
      query: { type: 'string', description: 'read 用：可选关键词（按条目搜索）' },
      numbered: { type: 'boolean', description: 'read 用：为 true 时在条目正文中标注 [P1][P2]… 段号，便于后续 contentEdits 精准局部修改' },
      contentQuery: { type: 'string', description: 'read 用：在条目正文内按关键词定位匹配段落及前后各 1 段（自动带段号）' },
      fromParagraph: { type: 'integer', description: 'read 用：条目正文起始段号（1-based，自动带段号）' },
      toParagraph: { type: 'integer', description: 'read 用：条目正文结束段号（1-based，自动带段号）' },
      offset: { type: 'integer', description: 'read 用：可选的 1 起始条目序号' },
      limit: { type: 'integer', description: 'read 用：读取 1~10 条，默认 3' },
      name: { type: 'string', description: 'update 用：可选的新世界书名称' },
      description: { type: 'string', description: 'update 用：可选的新世界书说明' },
      operations: {
        type: 'array',
        description: 'update 必填：条目级修改列表',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            op: { type: 'string', required: true, enum: ['update', 'add', 'delete'] },
            ref: { type: 'string' },
            patch: { type: 'object', additionalProperties: true, description: 'update 的字段，与 entry 使用相同字段名' },
            contentEdits: {
              type: 'array',
              description: 'update 可选：对条目现有 content 做局部精确替换（推荐用于长条目，避免整条重写吞设定），支持段号、首尾锚点或空白容错 oldText；与 patch.content 二选一',
              items: TEXT_PATCH_ITEM_SCHEMA
            },
            entry: { type: 'object', additionalProperties: true, description: 'add 的新条目字段：comment 标题、content 正文、primaryKeys 关键词数组（也接受 keys）、secondaryKeys、enabled、constant、order 等' }
          }
        }
      }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          validation: VALIDATION_SCHEMA
        }
      },
      render: (_args, value) => [{ type: 'text', text: value.text }]
    },
    isConcurrencySafe: ({ action } = {}) => action === 'read',
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      const action = str(args?.action).trim()
      const requestedPath = str(args?.path).trim()
      if (action === 'read') {
        if (chat === undefined) return { text: '尚未选择人物卡。' }
        if ((chat.mode || 'story') !== 'card') throw new Error('世界书只能在卡片工作台中读取')
        let record
        if (requestedPath !== '') {
          record = await worldBooks.get(bookSource(requestedPath))
        } else {
          if (str(chat.cardPath) === '') return { text: '当前工作台尚未引用世界书。' }
          record = (await readBound(chat)).record
          if (record === null) return { text: '当前人物卡没有世界书。' }
        }
        const allEntries = Array.isArray(record.view.entries) ? record.view.entries : []
        const query = str(args.query).trim().toLowerCase()
        const ref = str(args.ref).trim()
        const filtered = allEntries.filter(function (entry) {
          if (ref !== '') return str(entry.ref) === ref
          if (query === '') return true
          return JSON.stringify(entry).toLowerCase().includes(query)
        })
        const offset = Math.max(1, Number(args.offset) || 1)
        const limit = Math.min(10, Math.max(1, Number(args.limit) || 3))
        const entries = filtered.slice(offset - 1, offset - 1 + limit).map(function (entry) { return { ref: str(entry.ref), entry } })
        if (entries.length === 0) return { text: '没有找到符合条件的世界书条目。' }
        const readOptions = {
          numbered: args.numbered === true,
          contentQuery: str(args.contentQuery).trim(),
          fromParagraph: args.fromParagraph,
          toParagraph: args.toParagraph
        }
        const body = entries.map(function (item) { return entryText(item.ref, item.entry, readOptions) }).join('\n\n')
        return { text: '世界书《' + (str(record.view.displayName) || '未命名') + '》· 共 ' + allEntries.length + ' 条\n\n' + body }
      }
      if (action !== 'update') throw new Error('不支持的世界书操作：' + action)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('世界书只能在卡片工作台中修改')
      if (requestedPath === '' && str(chat.cardPath) === '') throw new Error('当前工作台尚未绑定人物卡，无法修改世界书')
      const source = requestedPath ? bookSource(requestedPath) : await boundWriteSource(chat, args.operations)
      // Accept the SillyTavern spellings models naturally use; only fields that
      // would otherwise be silently dropped are reported.
      const rawOps = Array.isArray(args.operations) ? args.operations : []
      const needsExisting = rawOps.some(op => op && op.op === 'update' && Array.isArray(op.contentEdits) && op.contentEdits.length > 0)
      const existingRecord = needsExisting ? await worldBooks.get(source) : null
      const existingEntries = Array.isArray(existingRecord?.view?.entries) ? existingRecord.view.entries : []
      const editDiffs = []
      const operations = rawOps.map(operation => {
        const next = { ...operation }
        delete next.contentEdits
        for (const key of ['entry', 'patch']) {
          if (!operation || typeof operation[key] !== 'object' || operation[key] === null) continue
          const fields = {}
          for (const [field, value] of Object.entries(operation[key])) {
            const alias = ENTRY_ALIASES[field]
            if (alias === 'disable') fields.enabled = value !== true
            else fields[alias || field] = value
          }
          const unknown = Object.keys(fields).filter(field => !WORLD_BOOK_PATCH_FIELDS.includes(field))
          if (unknown.length) throw new Error('世界书条目不认识字段 ' + unknown.join('、') + '，写入会丢失。可用字段：' + WORLD_BOOK_PATCH_FIELDS.join('、'))
          next[key] = fields
        }
        if (operation?.op === 'update' && Array.isArray(operation.contentEdits) && operation.contentEdits.length > 0) {
          if (next.patch && Object.prototype.hasOwnProperty.call(next.patch, 'content')) {
            throw new Error('同一条操作中 patch.content 与 contentEdits 不能同时使用')
          }
          const ref = str(operation.ref).trim()
          const target = existingEntries.find(entry => str(entry.ref) === ref)
          if (!target) throw new Error('未找到要局部修改的世界书条目：' + (ref || '（缺少 ref）'))
          const applied = applyTextPatches(text(target.content), operation.contentEdits, {
            readHint: '请先用 action="read" 且 numbered=true 读取该条目带段号正文。'
          })
          if (!applied.ok) throw new Error(`世界书条目 ${ref} 局部修改失败：${applied.error}`)
          next.patch = { ...(next.patch || {}), content: applied.text }
          for (const diff of applied.diffs) editDiffs.push(`${ref} ${diff}`)
        }
        return next
      })
      const request = { operations }
      if (Object.prototype.hasOwnProperty.call(args, 'name')) request.name = args.name
      if (Object.prototype.hasOwnProperty.call(args, 'description')) request.description = args.description
      const result = await worldBooks.update(source, request)
      const validation = source.kind === 'card' ? await checkCard(chat, source.cardPath) : undefined
      const summary = '世界书《' + str(result.view.displayName) + '》已修改并生效 · ' + (Number(result.view.entryCount) || 0) + ' 条' + formatPatchDiffs(editDiffs) + (validation ? '\n' + validationText(validation) : '')
      return validation ? { text: summary, validation } : { text: summary }
    }
  }))
}
