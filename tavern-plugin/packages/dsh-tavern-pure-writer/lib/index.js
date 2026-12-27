export const name = 'dsh-tavern-pure-writer'
export const inject = ['tavern']

const preparation = [
  '你是白手套 Agent。根据前台本轮收到的人物设定、写作要求、剧情和玩家输入，替前台查找真正缺少的写作资料。',
  '上文的玩家要求由前台执行。白手套只负责查资料和交接本轮所需的事实，不写正文。',
  '按需查询：仅在出现新人物（含本轮首次提及的配角/关联人物）、新地点、新设定或必须核对的数值变化时才调用工具。常规剧情推进且无新增资料需求时，不要调用任何工具，直接结束。',
  '避免重复查询：直接使用系统上下文里的常驻世界书；上文【已交接资料索引】列出的世界书与记忆前台已有完整正文，严禁再次查询。',
  '一次查齐：如确需调用多个工具，请在第一轮一次性并行发起，尽量 1 轮工具调用完成。工具返回“没有查到资料”或“已在上下文中”后不要换词重复试探。',
  '程序会自动交接世界书和记忆的新增回执。不要为了学习正文文风或描写手法去调用 load_writing_skill（正文由前台写，白手套不写正文）。'
].join('\n')

const legacyEnding = '查完后用相应工具交接剧情事实，无需交接时以空回复结束。不要在回复里输出交接稿、摘要或正文。'
const toolHandoff = '变量查询结果只供你核对。查询结束后，如有本轮写作确实需要的变量事实，用 submit_variable_facts 一次交接一至四条。'
const automaticHandoff = '查询结束后（或无需查询时），在最终回复里只输出 JSON，例如 {"facts":["林婉手里还剩三张车票。"]}。填写一至四条本轮写作需要的变量事实，没有需要交接的变量事实时直接输出 {"facts":[]}。世界书和记忆由程序交接。'
const factStyle = '每条说明具体人物、物品或处境，用对局语言写一句话。准确沿用已核对的事实、数值和单位，合并同一人物的相关内容。省略字段名、内部编号、锁定和初始化标志、空值、重复内容和与本轮无关的资料。'

const text = description => ({ type: 'string', description })

function tool(name, description, properties, required, execute) {
  return { name, description, parameters: { type: 'object', properties, required, additionalProperties: false }, execute }
}

export function apply(ctx) {
  const tavern = ctx.tavern
  const preparationVersion = tavern.capabilities?.writingPreparation ?? 0
  if (preparationVersion < 6) {
    throw new Error('dsh-tavern-white-glove 需要白手套 Agent 接口 v6，请更新酒馆')
  }
  const pending = new Map()
  let pendingGlobal = Promise.resolve()

  async function validateSelection(gameId, value) {
    if (value === null) return null
    const { catalog } = await tavern.taskModels({ gameId })
    const { provider, model } = value
    if (!catalog.some(group => group.provider === provider && group.models.some(entry => entry.id === model))) {
      throw new Error('这个模型已不可用，请重新选择')
    }
    return { provider, model }
  }

  async function readDefaultSelection() {
    return (await tavern.readPluginData())?.defaultSelection ?? null
  }

  async function settingsForGame(gameId) {
    // 酒馆的 readGameData 已按单局覆盖、新局快照和全局默认解析开关。
    const [saved, defaultSelection] = await Promise.all([
      tavern.readGameData({ gameId }),
      readDefaultSelection()
    ])
    const override = Boolean(saved && Object.hasOwn(saved, 'selection'))
    return {
      enabled: saved?.enabled === true,
      keepSubmitStory: saved?.keepSubmitStory === true,
      selection: override ? (saved.selection ?? null) : defaultSelection,
      defaultSelection,
      override
    }
  }

  tavern.handle(name + '/settings', ({ gameId }) => settingsForGame(gameId))
  tavern.handle(name + '/models', async ({ gameId }) => (await tavern.taskModels({ gameId })).catalog)
  tavern.handle(name + '/save-settings', async ({ gameId, enabled, keepSubmitStory, selection, useDefault, defaultSelection }) => {
    if (enabled !== undefined && typeof enabled !== 'boolean') throw new TypeError('接管开关无效')
    if (keepSubmitStory !== undefined && typeof keepSubmitStory !== 'boolean') throw new TypeError('前台工具配置无效')
    if (useDefault !== undefined && typeof useDefault !== 'boolean') throw new TypeError('跟随默认参数无效')
    if (selection !== undefined) selection = await validateSelection(gameId, selection)
    if (defaultSelection !== undefined) {
      defaultSelection = await validateSelection(gameId, defaultSelection)
      const saveGlobal = pendingGlobal.catch(() => {}).then(async () => {
        const current = await tavern.readPluginData()
        await tavern.savePluginData({ data: { ...current, defaultSelection } })
      })
      pendingGlobal = saveGlobal
      await saveGlobal
    }
    if (enabled !== undefined || keepSubmitStory !== undefined || selection !== undefined || useDefault === true) {
      const save = (pending.get(gameId) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const saved = (await tavern.readGameData({ gameId })) || {}
        const next = { keepSubmitStory: saved.keepSubmitStory === true }
        if (Object.hasOwn(saved, 'enabled')) next.enabled = saved.enabled === true
        if (Object.hasOwn(saved, 'selection')) next.selection = saved.selection
        if (enabled !== undefined) next.enabled = enabled
        if (keepSubmitStory !== undefined) next.keepSubmitStory = keepSubmitStory
        if (useDefault === true) delete next.selection
        else if (selection !== undefined) next.selection = selection
        await tavern.saveGameData({ gameId, data: next })
      })
      pending.set(gameId, save)
      try { await save }
      finally { if (pending.get(gameId) === save) pending.delete(gameId) }
    }
    return settingsForGame(gameId)
  })

  tavern.writingPreparation({
    async settingsForGame(gameId) {
      const saved = await tavern.readGameData({ gameId })
      if (saved?.enabled !== true) return { enabled: false }
      const selection = Object.hasOwn(saved, 'selection') ? saved.selection ?? null : await readDefaultSelection()
      return { enabled: true, keepSubmitStory: saved.keepSubmitStory === true, selection }
    },
    async prepare({ listSkills, readSkill, findWorldbook, recallMemory, readVariables, submitVariableFacts, runAgent }) {
      const skills = (await listSkills()).map(({ name, description }) => description ? name + '　' + description : name)
      const fromReply = preparationVersion >= 8
      const usesSubmitTool = !fromReply && typeof submitVariableFacts === 'function'
      const handoff = fromReply ? [automaticHandoff, factStyle] : [legacyEnding]
      if (usesSubmitTool) handoff.push(toolHandoff, factStyle)
      const prompt = [preparation, ...handoff].join('\n')
      let delivered = false
      await runAgent({
        prompt: skills.length ? prompt + '\n\n可用写作指引\n' + skills.join('\n') : prompt,
        maxToolCalls: fromReply ? 6 : usesSubmitTool ? 10 : 6,
        tools: [
          tool('load_writing_skill', '读取一项适用于当下场景的写作 Skill 或其参考文件。', {
            name: text('Skill 名称'), reference: text('可选，Skill 内 references/ 下的相对 Markdown 路径')
          }, ['name'], readSkill),
          tool('find_worldbook', '按关键词查询尚未交接给前台的新设定，返回命中的条目。已在【已交接资料索引】中的条目无需重复查询。', {
            query: text('一个实体名、地点名或具体主题')
          }, ['query'], findWorldbook),
          tool('recall_memory', '仅在需要核对早先遗忘的剧情事实时检索当前分支历史正文。', {
            query: text('具体人名、物品或事件关键词'), turn: { type: 'integer', description: '可选，与 query 二选一' }
          }, [], recallMemory),
          tool('read_variable_summary', '按关键词查找本轮确实需要核对的变量值或最近变化。', {
            query: text('具体变量名，或用空格连接角色名与所需字段，例如「林婉 好感度」')
          }, ['query'], readVariables),
          ...(usesSubmitTool ? [tool('submit_variable_facts', '作为最后一个工具调用，交接本轮真正需要的变量事实。', {
            facts: { type: 'array', items: text('面向正文的一句剧情事实，沿用查询到的数值与单位'), minItems: 1, maxItems: 4 }
          }, ['facts'], async args => {
            const result = await submitVariableFacts(args)
            delivered = true
            return result
          })] : [])
        ],
        ...(fromReply ? { variableFactsFromReply: true } : {}),
        ...(usesSubmitTool ? { stopToolsWhen: () => delivered } : {}),
        acceptWithoutText: true
      })
    }
  })
}

export default { name, inject, apply }
