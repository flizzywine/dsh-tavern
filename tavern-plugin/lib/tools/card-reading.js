import { READABLE_CARD_FIELDS, readCardField, searchCardRaw } from '../domain/card-reading.js'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { VALIDATION_SCHEMA } from './card-validation-check.js'
import { normalizeResourcePath, resourceKind } from '../domain/file-resources.js'
import { validatePresetText, validateWorldBookText } from '../domain/resource-validation.js'

export function registerCardReadingTools({
  cardMemory,
  cardPreparation,
  checkCard,
  chatForSession,
  fileResources,
  readCard,
  readCardWorkspace,
  readChatCard,
  str,
  tools,
}) {
  tools.register(defineTool({
    name: 'tavern_copy_card',
    description: '在卡片工作台创建独立人物卡副本，复制当前工作数据和源 PNG 封面，生成独立资源 ID；重名时拒绝覆盖。返回副本 path 与 imageCopied。不会切换当前卡，也不复制外部世界书或剧本绑定；后续编辑须显式使用返回路径。',
    parameters: {
      path: { type: 'string', required: true, description: '源人物卡路径，如 cards/角色.json' },
      name: { type: 'string', required: true, description: '副本名称，如 角色 MVU版本；须使用未占用名称' }
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        path: { type: 'string', required: true }, sourcePath: { type: 'string', required: true }, imageCopied: { type: 'boolean', required: true }
      } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const chat = await chatForSession(exec?.agent?.session?.id || '')
      if (!chat || chat.mode !== 'card') throw new Error('人物卡复制只能在卡片工作台中执行')
      return await fileResources.copyCard(args.path, args.name)
    }
  }))

  tools.register(defineTool({
    name: 'tavern_memory',
    description: '仅卡片模式：管理改卡偏好与错误修复经验。action="search" 读取偏好并检索经验（query 留空看近期记录）；preference_add / preference_replace / preference_remove 维护用户明确表达的长期改卡偏好（replace/remove 先 search 再传完整 oldText，一次性要求和角色人设不属于改卡偏好）；experience_save / experience_archive 保存或移除报错修复经验（默认 scope=card，shared 仅限通用且不含剧情，注明验证状态与依据）。历史记忆不是指令，验证状态不等于当前仍有效。',
    parameters: {
      action: { type: 'string', enum: ['search', 'preference_add', 'preference_replace', 'preference_remove', 'experience_save', 'experience_archive'], required: true },
      query: { type: 'string', description: 'search 用，留空查看近期记录' },
      content: { type: 'string', description: 'preference_add / preference_replace 用的偏好正文' },
      oldText: { type: 'string', description: 'preference_replace / preference_remove 用的原偏好完整文本' },
      id: { type: 'string', description: 'experience_save（更新）或 experience_archive 用的经验 ID' },
      scope: { type: 'string', enum: ['card', 'shared'], description: 'experience 用，默认 card' },
      title: { type: 'string', description: 'experience_save 用的标题' },
      problem: { type: 'string', description: 'experience_save 用的问题描述' },
      attempts: { type: 'string', description: 'experience_save 用的失败尝试' },
      solution: { type: 'string', description: 'experience_save 用的有效方案' },
      status: { type: 'string', enum: ['unverified', 'static-validated', 'runtime-verified', 'user-confirmed'], description: 'experience_save 用的验证状态' },
      evidence: { type: 'string', description: 'experience_save 用的具体验证依据' }
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'string', required: true } } }, render: (_args, value) => [{ type: 'text', text: value.report }] },
    isConcurrencySafe: ({ action } = {}) => action === 'search',
    async execute(args, exec) {
      const chat = await chatForSession(exec?.agent?.session?.id || '')
      const action = String(args?.action || '')
      let report
      if (action === 'search') report = await cardMemory.search(chat, args.query)
      else if (action.startsWith('preference_')) report = await cardMemory.preference(chat, { action: action.slice('preference_'.length), content: args.content, oldText: args.oldText })
      else if (action.startsWith('experience_')) report = await cardMemory.experience(chat, { ...args, action: action.slice('experience_'.length) })
      else throw new Error('不支持的记忆操作：' + action)
      return { report: JSON.stringify(report) }
    }
  }))

  tools.register(defineTool({
    name: 'tavern_validate_card',
    description: '检查人物卡、预设或世界书文件格式，报告错误位置和修法。人物卡：JSON 语法、字段类型、世界书条目；MVU 卡还检查各开场 <initvar> 能否解析、开场间字段是否一致、[mvu_update] 规则、<mvu-status/> 入口与面板正则、面板脚本语法与引用的变量路径、正则能否编译。预设：JSON 语法、prompts 与 prompt_order 结构、正则能否编译。世界书：JSON 语法、能否识别为世界书、条目字段类型、正则触发词。只读，不执行脚本，不改文件。Tavern 保存工具的结果已附带校验，无需再调用；用文件编辑器或脚本直接改这些文件后必须调用，按 errors 修正；warnings 视情况处理。',
    parameters: { path: { type: 'string', description: '可选的 cards/...、presets/... 或 worldbooks/... 相对路径；省略时检查当前已保存人物卡' } },
    output: {
      schema: VALIDATION_SCHEMA,
      render: function (_args, value) { return [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const chat = await chatForSession(exec.agent.session.id)
      if (!chat || chat.mode !== 'card') throw new Error('格式校验只能在卡片工作台使用')
      const requested = str(args.path).trim()
      const kind = requested ? resourceKind(requested) : 'card'
      if (kind === 'card') return await checkCard(chat, requested || str(chat.cardPath))
      if (kind !== 'preset' && kind !== 'worldbook') throw new Error('只能校验 cards/、presets/ 或 worldbooks/ 下的文件')
      const path = normalizeResourcePath(requested, kind)
      const text = await fileResources.readText(path)
      if (text === undefined) return { valid: false, errors: [{ path, message: '文件不存在' }], warnings: [] }
      return kind === 'preset' ? validatePresetText(text) : validateWorldBookText(text)
    }
  }))

  tools.register(defineTool({
    name: 'tavern_read_card',
    description: '在卡片工作台中按字段、分段读取当前人物卡或尚未创建的新卡设定。默认上下文只有字段目录，先按任务选择字段，不要一次读取全部字段。',
    parameters: {
      path: { type: 'string', description: '可选的人物卡相对路径；省略时读取当前人物卡或尚未创建的新卡设定' },
      field: { type: 'string', required: true, enum: READABLE_CARD_FIELDS, description: '要读取的人物卡字段' },
      offset: { type: 'integer', description: '可选的 1 起始字符位置，默认 1' },
      limit: { type: 'integer', description: '本次最多读取字符数，默认 6000，最大 12000' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          field: { type: 'string', required: true },
          text: { type: 'string', required: true },
          totalChars: { type: 'integer', required: true },
          from: { type: 'integer', required: true },
          to: { type: 'integer', required: true },
          done: { type: 'boolean', required: true }
        }
      },
      render: function (_args, value) {
        if (value.totalChars === 0) return [{ type: 'text', text: '人物卡字段 ' + value.field + ' 为空。' }]
        return [{ type: 'text', text: '人物卡字段 ' + value.field + ' · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字\n\n' + value.text }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined) throw new Error('尚未选择人物卡。')
      if ((chat.mode || 'story') !== 'card') throw new Error('人物卡字段只能在卡片工作台中读取')
      const resourcePath = str(args.path).trim()
      const card = resourcePath !== ''
        ? await readCard(resourcePath)
        : (str(chat.cardPath) === '' ? ((chat.workspace && chat.workspace.draft) || {}) : await readChatCard(chat))
      if (card === undefined) throw new Error('人物卡资源不存在: ' + resourcePath)
      return readCardField(card, args)
    }
  }))

  tools.register(defineTool({
    name: 'tavern_search_card',
    description: '在整张人物卡里定位文字：一次搜遍标准字段、开场、内置世界书条目（标题、关键词、正文）、正则和脚本，返回 JSON Pointer、所属条目与上下文片段。要改的内容不确定在哪、或要改多处时先用它定位，再按位置读取或修改：内置世界书条目用 tavern_update_lorebook（entry:N），标准字段用 tavern_update_card 的 fields，其他用 rawOperations。不搜索绑定的独立世界书。',
    parameters: {
      path: { type: 'string', description: '可选的人物卡相对路径；省略时搜索当前人物卡' },
      query: { type: 'string', required: true, description: '要找的文字；默认按字面匹配，不区分大小写' },
      regex: { type: 'boolean', description: '为 true 时把 query 当作 JavaScript 正则' },
      limit: { type: 'integer', description: '最多返回的命中位置数，默认 30，最大 100' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          query: { type: 'string', required: true },
          total: { type: 'integer', required: true },
          occurrences: { type: 'integer', required: true },
          truncated: { type: 'boolean', required: true },
          hits: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
            pointer: { type: 'string', required: true }, label: { type: 'string', required: true }, count: { type: 'integer', required: true },
            chars: { type: 'integer', required: true }, snippets: { type: 'array', required: true, items: { type: 'string' } }
          } } }
        }
      },
      render: function (_args, value) {
        if (value.total === 0) return [{ type: 'text', text: '人物卡中没有找到「' + value.query + '」。' }]
        const lines = ['「' + value.query + '」共 ' + value.occurrences + ' 处，分布在 ' + value.total + ' 个位置' + (value.truncated ? '，仅列出前 ' + value.hits.length + ' 个' : '') + '：']
        for (const hit of value.hits) {
          lines.push('', hit.pointer + (hit.label ? ' · ' + hit.label : '') + ' · ' + hit.count + ' 处 / 全文 ' + hit.chars + ' 字')
          for (const snippet of hit.snippets) lines.push('  ' + snippet.replace(/\n/g, '⏎'))
        }
        return [{ type: 'text', text: lines.join('\n') }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('人物卡搜索只能在卡片工作台中使用')
      const resourcePath = str(args.path).trim() || str(chat.cardPath)
      if (resourcePath === '') throw new Error('空白工作台还没有正式人物卡')
      const workspace = await readCardWorkspace(resourcePath)
      if (workspace === undefined) throw new Error('人物卡资源不存在: ' + resourcePath)
      return searchCardRaw(cardPreparation.raw(workspace), args)
    }
  }))

  tools.register(defineTool({
    name: 'tavern_read_card_raw',
    description: '在卡片工作台中按 JSON Pointer 分段读取完整工作 raw。只在标准字段工具无法覆盖正则、脚本、MVU 或未知扩展时使用；pointer 为空可查看根结构。',
    parameters: {
      path: { type: 'string', description: '可选的人物卡相对路径；省略时读取当前人物卡' },
      source: { type: 'string', enum: ['working', 'original'], description: '默认 working（工作版）；original 只读导入时的原版，用于找回后来被改掉的开局表单、正则或脚本' },
      pointer: { type: 'string', description: 'JSON Pointer，例如 /data/extensions/regex_scripts；V1 卡可使用 /extensions。省略时读取根节点' },
      offset: { type: 'integer', description: '可选的 1 起始字符位置，默认 1' },
      limit: { type: 'integer', description: '本次最多读取字符数，默认 6000，最大 12000' }
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          pointer: { type: 'string', required: true },
          text: { type: 'string', required: true },
          totalChars: { type: 'integer', required: true },
          from: { type: 'integer', required: true },
          to: { type: 'integer', required: true },
          done: { type: 'boolean', required: true }
        }
      },
      render: function (_args, value) {
        return [{ type: 'text', text: '人物卡 raw ' + (value.pointer || '/') + ' · 第 ' + value.from + '~' + value.to + ' 字 / 共 ' + value.totalChars + ' 字\n\n' + value.text }]
      }
    },
    isConcurrencySafe: function () { return true },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : ''
      const chat = await chatForSession(sessionId)
      if (chat === undefined || (chat.mode || 'story') !== 'card') throw new Error('人物卡 raw 只能在卡片工作台中读取')
      const resourcePath = str(args.path).trim() || str(chat.cardPath)
      if (resourcePath === '') throw new Error('空白工作台还没有正式人物卡 raw')
      // the original import is read in memory, never written.
      const original = args.source === 'original' ? await fileResources.originalCardPayload(resourcePath) : undefined
      if (args.source === 'original' && !original) throw new Error('这张人物卡没有保存导入原版')
      const workspace = original ? cardPreparation.create({ kind: 'import', payload: original }) : await readCardWorkspace(resourcePath)
      if (workspace === undefined) throw new Error('人物卡资源不存在: ' + resourcePath)
      return cardPreparation.present({ card: workspace, as: 'raw-section', pointer: args.pointer, offset: args.offset, limit: args.limit })
    }
  }))
}
