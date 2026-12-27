import { defineTool } from '@deepseek-ai/dsh-tools'

const RESOLVED_FROM_LABELS = {
  explicit: '指定文件',
  'card-binding': '人物卡绑定文风参考',
  'global-binding': '全局默认文风参考',
  'library-all': '剧本库全库检索',
  none: '无'
}

function renderListResult(value) {
  const lines = []
  if (value.cardPath) {
    lines.push(`目标人物卡：${value.cardPath}`)
    lines.push(`人物卡绑定：${value.cardBinding || '无'}`)
  }
  lines.push(`全局默认文风参考：${value.global?.enabled && value.global?.source ? value.global.source : '未开启'}`)
  lines.push(`当前生效来源：${value.effectiveSource || '无（将自动回退到剧本库全库检索）'}`)
  lines.push('')
  if (!value.sources?.length) {
    lines.push('剧本库暂无可用文件。')
  } else {
    lines.push(`剧本库可用文件（共 ${value.sources.length} 份）：`)
    for (const item of value.sources) {
      lines.push(`- ${item.title} (${item.path}) · ${item.chunkCount} 段 / ${item.sourceChars} 字`)
    }
  }
  return lines.join('\n')
}

function renderSearchResult(value) {
  if (!value.found) return value.message || '未找到匹配的文风参考片段。'
  const header = `来源模式：${RESOLVED_FROM_LABELS[value.resolvedFrom] || value.resolvedFrom}` + (value.message ? `（${value.message}）` : '')
  const blocks = (value.results || []).map((item, idx) =>
    `[${idx + 1}] 《${item.title}》 (${item.path}) 第 ${item.number}/${item.totalChunks} 段 · BM25=${item.score}\n${item.text}`
  )
  return header + '\n\n' + blocks.join('\n\n---\n\n')
}

function renderGrepResult(value) {
  if (!value.found) return value.message || '未匹配到内容。'
  const header = `来源模式：${RESOLVED_FROM_LABELS[value.resolvedFrom] || value.resolvedFrom} · 共命中 ${value.totalMatches} 段，展示前 ${value.results.length} 段`
  const blocks = (value.results || []).map((item, idx) =>
    `[${idx + 1}] 《${item.title}》 (${item.path}) 第 ${item.number}/${item.totalChunks} 段 · 命中「${item.matched}」\n${item.text}`
  )
  return header + '\n\n' + blocks.join('\n\n---\n\n')
}

function renderReadResult(value) {
  if (!value.found) return value.message || '未读取到内容。'
  const header = `《${value.title}》 (${value.path}) 第 ${value.from}-${value.to} / ${value.totalChunks} 段（${RESOLVED_FROM_LABELS[value.resolvedFrom] || value.resolvedFrom}）`
  const blocks = (value.chunks || []).map(chunk => `[第 ${chunk.number} 段]\n${chunk.text}`)
  return header + '\n\n' + blocks.join('\n\n')
}

export function registerStyleReferenceTool({
  chatForSession,
  workbenchStyleReference,
  str,
  tools
}) {
  const styleRefOutput = {
    type: 'object',
    additionalProperties: true,
    properties: {
      action: { type: 'string', required: true },
      found: { type: 'boolean' },
      resolvedFrom: { type: 'string' },
      message: { type: 'string' },
      totalMatches: { type: 'integer' },
      cardPath: { type: 'string' },
      cardBinding: { type: 'string' },
      effectiveSource: { type: 'string' },
      path: { type: 'string' },
      title: { type: 'string' },
      totalChunks: { type: 'integer' },
      from: { type: 'integer' },
      to: { type: 'integer' }
    }
  }
  tools.register(defineTool({
    name: 'tavern_style_reference',
    description: '卡片工作台文风参考工具：支持按一段文本做 BM25 相似度检索（action="search"）、按关键词/正则 grep 文风参考小说（action="grep"）、按段号精读（action="read"）及查看当前人物卡绑定与剧本库列表（action="list"）。未指定 path 时自动优先使用人物卡绑定的文风参考，其次全局默认，再次跨剧本库全库检索；也可在 path 中指定剧本库文件或任意工作区文本文件路径。',
    parameters: {
      action: { type: 'string', description: '操作类型：search（BM25 相似片段检索，默认）、grep（正则/关键词检索）、read（按段号连续读取）、list（查看绑定与剧本库列表）' },
      query: { type: 'string', description: 'action="search" 必填：用来通过 BM25 比对的一段参考文本、场景描述或待润色段落' },
      pattern: { type: 'string', description: 'action="grep" 必填：关键词或正则表达式（支持 /regex/flags）' },
      path: { type: 'string', description: '可选：指定某份剧本库文件（如 materials/xxx.txt 或书名）或工作区/本地文本文件路径；省略时优先用人物卡绑定的文风参考' },
      cardPath: { type: 'string', description: '可选：指定要读取其绑定文风参考的人物卡路径（如 cards/xxx.json）；省略时默认当前会话人物卡' },
      scope: { type: 'string', description: '可选：设为 "all" 时忽略绑定、直接在整个剧本库中检索' },
      position: { type: 'integer', description: 'action="read" 可选：从第几段开始读取（从 1 编号，默认 1）' },
      contextChunks: { type: 'integer', description: 'action="grep" 可选：命中段前后额外附带几段上下文（0-2，默认 0）' },
      caseSensitive: { type: 'boolean', description: 'action="grep" 可选：是否区分大小写，默认 false' },
      literal: { type: 'boolean', description: 'action="grep" 可选：按纯字面量匹配而非正则，默认 false' },
      limit: { type: 'integer', description: '返回条数/段数上限（search 1-8 默认 3；grep 1-15 默认 5；read 1-8 默认 4）' },
      maxChars: { type: 'integer', description: '每段最多返回字符数（200-2400，默认 1200）' }
    },
    output: {
      schema: styleRefOutput,
      render: (args, value) => {
        const action = str(args?.action || value?.action || 'search').toLowerCase()
        const text = action === 'list' ? renderListResult(value)
          : action === 'grep' ? renderGrepResult(value)
          : action === 'read' ? renderReadResult(value)
          : renderSearchResult(value)
        return [{ type: 'text', text }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (!chat || (chat.mode || 'story') !== 'card') {
        throw new Error('tavern_style_reference 仅在卡片工作台可用。')
      }
      const action = str(args?.action || 'search').trim().toLowerCase()
      const cardPath = str(args?.cardPath).trim() || str(chat.cardPath).trim()
      if (action === 'list') {
        return { action: 'list', ...(await workbenchStyleReference.list({ cardPath })) }
      }
      if (action === 'search') {
        return {
          action: 'search',
          ...(await workbenchStyleReference.search({
            query: args?.query,
            path: args?.path,
            cardPath,
            scope: args?.scope,
            limit: args?.limit,
            maxChars: args?.maxChars
          }))
        }
      }
      if (action === 'grep') {
        return {
          action: 'grep',
          ...(await workbenchStyleReference.grep({
            pattern: args?.pattern,
            path: args?.path,
            cardPath,
            scope: args?.scope,
            caseSensitive: args?.caseSensitive,
            literal: args?.literal,
            contextChunks: args?.contextChunks,
            limit: args?.limit,
            maxChars: args?.maxChars
          }))
        }
      }
      if (action === 'read') {
        return {
          action: 'read',
          ...(await workbenchStyleReference.read({
            path: args?.path,
            cardPath,
            position: args?.position,
            limit: args?.limit,
            maxChars: args?.maxChars
          }))
        }
      }
      throw new Error(`不支持的 action "${action}"，请使用 search、grep、read 或 list。`)
    }
  }))
}
