import { AsyncLocalStorage } from 'node:async_hooks'

export const name = 'rainy-shop-demo'
export const inject = ['tavern']

// ============================================================================
// 第 1 区：静态世界目录（全部留在程序侧，按场景切片注入，绝不整包塞给 LLM）
// ============================================================================

const SCENES = {
  shop: {
    id: 'shop',
    label: '便利店柜台',
    icon: '🏪',
    desc: '深夜 24H 便利店，玻璃门外下着小雨，咖啡机冒着白气。',
  },
  alley: {
    id: 'alley',
    label: '店后雨巷',
    icon: '🌧️',
    desc: '路灯昏黄的窄巷，常有熟客躲雨、打听风声。',
  },
}

const NPCS = {
  linyi: {
    id: 'linyi',
    name: '林姨',
    role: '便利店店长',
    homeScene: 'shop',
    persona: '爽朗细心、爱操心的中年店长，嘴硬心软。',
  },
  aqing: {
    id: 'aqing',
    name: '阿青',
    role: '神秘夜班常客',
    homeScene: 'alley',
    persona: '冷静话少、眼力极毒的夜行快递员，知道不少街区暗账。',
  },
}

const ITEMS = {
  coffee: {
    id: 'coffee',
    name: '热黑咖',
    desc: '精力 +25',
    apply(state) {
      state.energy = clamp(state.energy + 25, 0, 100)
      return '喝下一杯热黑咖（精力 +25）'
    },
  },
}

const MOODS = {
  calm: '平静',
  warm: '温和',
  alert: '警觉',
  amused: '轻笑',
}

const CATALOG = {
  scenes: SCENES,
  npcs: NPCS,
  items: Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [k, { id: v.id, name: v.name, desc: v.desc }])),
  moods: MOODS,
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const toCleanJson = (value) => JSON.parse(JSON.stringify(value)) // DSH assertPluginJson 禁止 undefined

function formatClock(minutes) {
  const m = ((Math.round(Number(minutes) || 0) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function getPresentNpcs(state) {
  return Object.entries(state.contacts || {})
    .filter(([, c]) => c?.present)
    .map(([id, c]) => ({ id, ...NPCS[id], ...c }))
}

function addMemory(state, text, tags = []) {
  state.memories = [...(state.memories || []), { day: state.day, text, tags }].slice(-20)
}

function createInitialState() {
  return {
    step: 0,
    day: 1,
    timeMinutes: 1350, // 22:30
    sceneId: 'shop',
    phoneOpen: false,
    cash: 120,
    energy: 65,
    inventory: [{ id: 'coffee', qty: 2 }],
    contacts: {
      linyi: { present: true, trust: 50, mood: 'warm', note: '刚煮好一壶热黑咖，在柜台对账' },
      aqing: { present: false, trust: 30, mood: 'calm', note: '在后巷躲雨，手里拎着一个防水牛皮纸袋' },
    },
    phoneMessages: [
      { id: 'm-0', from: '房东', to: '你', text: '提醒：明晚记得把水电费转过来。' },
    ],
    memories: [
      { day: 1, text: '雨夜 22:30 在便利店接夜班，林姨提醒后巷最近有个背牛皮纸袋的熟客。', tags: ['开局', '林姨', '后巷'] },
    ],
    currentAction: '你刚系好围裙站到收银台后，玻璃门外雨点渐密。',
    choices: [],
    pendingForAgent: [], // 按钮（0 LLM）产生的事实队列，等玩家下次发言时同步给 Agent
    lastTrace: null,
    history: [
      {
        id: 'init',
        step: 0,
        kind: 'system',
        playerText: '第 1 天 22:30 · 便利店柜台',
        narration: '雨点敲打着玻璃门，风铃轻响。林姨把刚煮好的热咖啡推到你手边。',
        speeches: [
          { actor: 'linyi', name: '林姨', mood: 'warm', text: '今晚雨大，累了就喝杯热咖啡。要是没事干就先值会儿班，或者去后巷看看垃圾桶盖好没。' },
        ],
        executed: ['初始场景：便利店柜台（在场：林姨；离场 0 字隔离：阿青）'],
        rejected: [],
        usedAi: false,
      },
    ],
  }
}

// ============================================================================
// 第 2 区：确定性程序子系统 + 场景专属工具表（唯一状态主权，0 LLM 运算）
// ============================================================================

function advanceClock(next, mins, executed) {
  const delta = Math.max(0, Math.round(Number(mins) || 0))
  if (!delta) return
  const total = (next.timeMinutes ?? 1350) + delta
  next.energy = clamp(next.energy - Math.round((delta / 60) * 10), 0, 100)
  if (total >= 1440) {
    next.day += 1
    next.timeMinutes = total % 1440
    executed.push(`跨入第 ${next.day} 天 ${formatClock(next.timeMinutes)}`)
  } else {
    next.timeMinutes = total
    executed.push(`时间 +${delta} 分（当前 ${formatClock(total)}）`)
  }
}

// 场景专属工具：仅在对应场景（或手机虚拟场景）激活时临时挂在请求末尾，离开即销毁，0 破缓存
const SCENE_TOOLS = {
  shop: [
    {
      name: 'work_shift',
      signature: 'work_shift({ hours: 1~2 })',
      desc: '在便利店收银值班赚钱（每小时 +40 现金，消耗精力与时间）',
      execute(params, next, executed) {
        const hrs = clamp(params?.hours ?? 1, 1, 2)
        const earn = hrs * 40
        next.cash += earn
        next.currentAction = `在柜台值班 ${hrs} 小时`
        executed.push(`收银值班 ${hrs} 小时，现金 +${earn}`)
        advanceClock(next, hrs * 60, executed)
      },
    },
  ],
  alley: [
    {
      name: 'roll_luck',
      signature: 'roll_luck({ reason: string, difficulty?: 30~80 })',
      desc: '由程序掷 1d100 检定打听情报或交涉的成败（真随机，非模型编造）',
      execute(params, next, executed) {
        const diff = clamp(params?.difficulty ?? 50, 20, 85)
        const roll = Math.floor(Math.random() * 100) + 1
        const ok = roll >= diff
        const reason = String(params?.reason || '后巷试探')
        executed.push(`程序 1d100 检定[${reason}]：掷出 ${roll} vs 难度 ${diff} → ${ok ? '成功' : '失败'}`)
        if (ok) {
          next.cash += 60
          executed.push('顺手接了一单跑腿小费 +60 现金')
        }
        advanceClock(next, 20, executed)
      },
    },
  ],
  phone: [
    {
      name: 'send_msg',
      signature: 'send_msg({ to: "linyi"|"aqing", content: string })',
      desc: '通过手机给联系人发消息',
      execute(params, next, executed, rejected) {
        const toId = String(params?.to || 'aqing')
        const toName = NPCS[toId]?.name || toId
        const content = String(params?.content || '').trim().slice(0, 100)
        if (!content) { rejected.push('消息内容不能为空'); return }
        next.phoneMessages = [...(next.phoneMessages || []), { id: `m-${Date.now() % 10000}`, from: '你', to: toName, text: content }].slice(-12)
        executed.push(`发短信给 ${toName}：「${content}」`)
        addMemory(next, `给${toName}发了短信：「${content}」`, ['手机', toName])
      },
    },
  ],
}

const activeSceneId = (state) => (state.phoneOpen ? 'phone' : state.sceneId)

// 统一动作分发器：按钮（0 LLM）与 Agent 物理工具共用同一套规则
function dispatchAction(prevState, action, target, detail = '', actor = 'player') {
  const next = structuredClone(prevState)
  const executed = []
  const rejected = []
  const actKey = String(action || '').trim()
  const tgt = String(target || '').trim()

  // 规则 1：切换地点（自动更新在场人物，实现离场 0 字隔离）
  if (actKey === 'move' && SCENES[tgt]) {
    next.sceneId = tgt
    next.phoneOpen = false
    for (const [id, npc] of Object.entries(NPCS)) {
      if (next.contacts[id]) next.contacts[id].present = npc.homeScene === tgt
    }
    const names = getPresentNpcs(next).map((n) => n.name).join('、') || '无人'
    next.currentAction = `来到【${SCENES[tgt].label}】（在场：${names}）`
    executed.push(`移动到「${SCENES[tgt].label}」（在场：${names}）`)
    if (prevState.sceneId !== tgt) advanceClock(next, 15, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 规则 2：使用背包道具
  if (actKey === 'use' && ITEMS[tgt]) {
    const row = (next.inventory || []).find((i) => i.id === tgt)
    if (!row || row.qty <= 0) {
      rejected.push(`背包里没有「${ITEMS[tgt].name}」`)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    row.qty -= 1
    if (row.qty <= 0) next.inventory = next.inventory.filter((i) => i.id !== tgt)
    const msg = ITEMS[tgt].apply(next)
    next.currentAction = msg
    executed.push(msg)
    advanceClock(next, 10, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 规则 3：开关手机虚拟场景（无需另建手机 Agent）
  if (actKey === 'toggle_phone') {
    next.phoneOpen = !next.phoneOpen
    executed.push(next.phoneOpen ? '打开手机（进入手机虚拟场景）' : '收起手机（恢复 0 字隔离）')
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 规则 4：切换 NPC 在场/离场
  if (actKey === 'toggle_presence' && next.contacts[tgt]) {
    next.contacts[tgt].present = !next.contacts[tgt].present
    const nm = NPCS[tgt]?.name || tgt
    executed.push(next.contacts[tgt].present ? `${nm} 来到现场` : `${nm} 离场（0 字隔离）`)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 规则 5：休息到次日 08:00
  if (actKey === 'sleep') {
    const cur = next.timeMinutes ?? 1350
    const delta = cur < 480 ? 480 - cur : 1440 - cur + 480
    next.energy = clamp(next.energy + 55, 0, 100)
    executed.push('回休息间睡了一觉（精力 +55）')
    advanceClock(next, delta, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 开放双轨兜底：未命中特定规则的任意自由动作，直接放行并记入记忆库
  const actorName = NPCS[actor]?.name || '你'
  const summary = String(detail || '').trim() || `${actorName}${actKey}${tgt ? `（${tgt}）` : ''}`
  next.currentAction = summary
  executed.push(`自由行动：${summary}`)
  addMemory(next, summary, ['自由行动', actorName])
  return { state: next, executed, rejected, mode: 'freeform' }
}

// ============================================================================
// 第 3 区：四层上下文隔离（无事模块 0 字隔离，把数值翻译成人话体感）
// ============================================================================

function buildIsolatedContext(state) {
  const scene = SCENES[state.sceneId] || SCENES.shop
  const present = getPresentNpcs(state)
  const absent = Object.entries(state.contacts || {}).filter(([, c]) => !c?.present).map(([id]) => NPCS[id]?.name || id)

  const perceptions = []
  const activeModules = []
  const isolatedModules = []

  // 1) 当前地点与时间（其他地点 0 字隔离）
  const locText = `第 ${state.day} 天 ${formatClock(state.timeMinutes)}，位于【${scene.label}】（${scene.desc}）。`
  perceptions.push(`- ${locText}`)
  activeModules.push({ id: 'scene', title: `当前场景(${scene.label})` })

  // 2) 在场人物（离场人物 0 字隔离）
  if (present.length) {
    const line = present.map((n) => `${n.id}(${n.name}，${n.role}，信任${n.trust}，${n.persona}；近况：${n.note})`).join('；')
    perceptions.push(`- 在场人物：${line}`)
    activeModules.push({ id: 'npcs', title: `在场人物(${present.map((n) => n.name).join('、')})` })
  }
  if (absent.length) isolatedModules.push({ id: 'absent', title: `离场人物(${absent.join('、')})` })

  // 3) 精力状态（正常时 0 字隔离，仅低于 30 时注入人话体感）
  if (state.energy < 30) {
    perceptions.push('- 主角体感：眼皮发沉、精力告急，急需热咖啡或休息。')
    activeModules.push({ id: 'energy', title: '精力告急体感' })
  } else {
    isolatedModules.push({ id: 'energy', title: '精力与现金数值（正常）' })
  }

  // 4) 手机虚拟场景（收起时 0 字隔离）
  if (state.phoneOpen) {
    const msgs = (state.phoneMessages || []).slice(-3).map((m) => `${m.from}→${m.to}:${m.text}`).join('；')
    perceptions.push(`- 已打开手机，最近短信：${msgs}`)
    activeModules.push({ id: 'phone', title: '手机虚拟场景' })
  } else {
    isolatedModules.push({ id: 'phone', title: '手机短信' })
  }

  // 5) 记忆库默认 0 字隔离，按需由 recall 工具检索
  isolatedModules.push({ id: 'memories', title: `程序记忆库(${(state.memories || []).length}条，需用recall查)` })

  const sceneKey = activeSceneId(state)
  const sceneTools = SCENE_TOOLS[sceneKey] || []
  const sceneToolsBlock = sceneTools.map((t) => `- ${t.signature}：${t.desc}`).join('\n')
  const otherScenes = Object.values(SCENES).filter((s) => s.id !== state.sceneId).map((s) => `${s.id}(${s.label})`).join(' / ')
  const usableItems = (state.inventory || []).map((i) => `${i.id}(${ITEMS[i.id]?.name}×${i.qty})`).join(' / ')
  const affordanceBlock = state.phoneOpen
    ? '- 手机已打开，优先用 use_scene_tool 调用 send_msg'
    : [`- self_act.move: ${otherScenes}`, ...(usableItems ? [`- item_act.use: ${usableItems}`] : [])].join('\n')

  return {
    perceptionBlock: perceptions.join('\n'),
    affordanceBlock,
    sceneToolsBlock,
    report: {
      activeScene: sceneKey,
      activeModules,
      isolatedModules,
      sceneTools: sceneTools.map((t) => ({ name: t.name, signature: t.signature })),
    },
  }
}

// ============================================================================
// 第 4 区：恒定前缀 Agent（6 基础工具 + 1 场景壳 + 候选项工具，永不改前缀）
// ============================================================================

const DIRECTOR_SYSTEM = [
  '你是《雨夜便利店》的共用演出 Agent，负责扮演当前在场的所有 NPC（如林姨、阿青），文风自然有雨夜烟火气。',
  '时间、现金、精力、背包、地点和 1d100 掷骰全部由程序模拟，你绝对不要自己算数字。',
  '【你的固定工具】',
  '1. self_act({ actor, action, target?, detail? })：自身行动（换地点用 action="move"，其余任意自由动作直接写中文）。',
  '2. item_act({ actor, action, target?, detail? })：物品互动（喝咖啡用 action="use", target="coffee"，其余自由描写）。',
  '3. social_act({ actor, action, target?, detail? })：人与人之间的互动动作。',
  '4. use_scene_tool({ tool, params })：调用本轮末尾列出的「当前场景专属工具」。',
  '5. feel({ actor, trustDelta, reason })：自主调整某位在场 NPC 的信任度（-10~+10）。',
  '6. recall({ query })：需要回忆往事时检索程序记忆库。',
  '7. speak({ actor, speech, mood, narration? })：输出简短旁白与在场 NPC 台词（30~90字）。禁止让离场人物开口！',
  '8. submit_choices({ choices })：仅在收到「生成候选项」内部工单时调用，提交 3 条玩家候选项；此时不要调用 speak。',
].join('\n')

export function apply(ctx) {
  const tavern = ctx.tavern
  if (!tavern || !tavern.capabilities?.gameMode) return

  // 用 AsyncLocalStorage 隐式传递当前回合 slot，彻底避免所有工具参数被 gameId 污染
  const turnStorage = new AsyncLocalStorage()
  let fallbackSlot = null
  const getSlot = () => turnStorage.getStore() || fallbackSlot

  const runPhysical = (args) => {
    const slot = getSlot()
    if (!slot) return { ok: false, error: '当前没有活跃回合' }
    const res = dispatchAction(slot.state, args.action, args.target, args.detail, args.actor || 'player')
    slot.state = res.state
    slot.executed.push(...res.executed)
    slot.rejected.push(...res.rejected)
    return { ok: res.rejected.length === 0, mode: res.mode, executed: res.executed, rejected: res.rejected }
  }

  tavern.member({
    name: 'director',
    title: '雨夜便利店演出 Agent',
    system: DIRECTOR_SYSTEM,
    tools: [
      {
        name: 'self_act',
        description: '角色自身行动（move 切换地点，或任意自由动作）',
        parameters: { type: 'object', properties: { actor: { type: 'string' }, action: { type: 'string' }, target: { type: 'string' }, detail: { type: 'string' } }, required: ['action'] },
        execute: async (args) => runPhysical(args),
      },
      {
        name: 'item_act',
        description: '对物品行动（use 使用道具，或任意自由互动）',
        parameters: { type: 'object', properties: { actor: { type: 'string' }, action: { type: 'string' }, target: { type: 'string' }, detail: { type: 'string' } }, required: ['action'] },
        execute: async (args) => runPhysical(args),
      },
      {
        name: 'social_act',
        description: '角色间的肢体或社交动作',
        parameters: { type: 'object', properties: { actor: { type: 'string' }, action: { type: 'string' }, target: { type: 'string' }, detail: { type: 'string' } }, required: ['action'] },
        execute: async (args) => runPhysical(args),
      },
      {
        name: 'use_scene_tool',
        description: '调用本轮末尾临时挂载的当前场景专属工具',
        parameters: { type: 'object', properties: { tool: { type: 'string' }, params: { type: 'object' } }, required: ['tool'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃回合' }
          const sceneKey = activeSceneId(slot.state)
          const def = (SCENE_TOOLS[sceneKey] || []).find((t) => t.name === args.tool)
          if (!def) {
            const msg = `当前场景（${sceneKey}）没有工具「${args.tool}」`
            slot.rejected.push(msg)
            return { ok: false, error: msg }
          }
          const next = structuredClone(slot.state)
          const ex = [], rj = []
          def.execute(args.params || {}, next, ex, rj)
          slot.state = next
          slot.executed.push(...ex)
          slot.rejected.push(...rj)
          return { ok: rj.length === 0, executed: ex, rejected: rj }
        },
      },
      {
        name: 'feel',
        description: '调整某位在场 NPC 的信任度（-10~+10）',
        parameters: { type: 'object', properties: { actor: { type: 'string' }, trustDelta: { type: 'integer' }, reason: { type: 'string' } }, required: ['actor', 'reason'] },
        execute: async (args) => {
          const slot = getSlot()
          const c = slot?.state?.contacts?.[args.actor]
          if (!c) return { ok: false, error: '未知人物' }
          const dt = clamp(args.trustDelta || 0, -10, 10)
          c.trust = clamp(c.trust + dt, 0, 100)
          slot.executed.push(`${NPCS[args.actor]?.name} 信任 ${dt >= 0 ? '+' : ''}${dt}（${args.reason}）`)
          return { ok: true, trust: c.trust }
        },
      },
      {
        name: 'recall',
        description: '按关键词检索程序记忆库',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        execute: async (args) => {
          const slot = getSlot()
          const q = String(args.query || '').toLowerCase()
          const all = slot?.state?.memories || []
          const hits = all.filter((m) => m.text.toLowerCase().includes(q) || (m.tags || []).some((t) => t.toLowerCase().includes(q)))
          return { ok: true, memories: (hits.length ? hits : all.slice(-3)).map((m) => `第${m.day}天：${m.text}`) }
        },
      },
      {
        name: 'speak',
        description: '输出简短旁白及在场 NPC 台词',
        parameters: {
          type: 'object',
          properties: {
            actor: { type: 'string' },
            speech: { type: 'string' },
            mood: { type: 'string', enum: Object.keys(MOODS) },
            narration: { type: 'string' },
          },
          required: ['actor', 'speech'],
        },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          const actorId = String(args.actor || 'narrator')
          if (slot.state.contacts?.[actorId] && MOODS[args.mood]) slot.state.contacts[actorId].mood = args.mood
          if (args.narration) slot.narration = String(args.narration).trim()
          slot.speeches.push({ actor: actorId, name: NPCS[actorId]?.name || '旁白', mood: args.mood || 'calm', text: String(args.speech || '').trim() })
          return { ok: true }
        },
      },
      {
        name: 'submit_choices',
        description: '仅在收到生成候选项工单时调用，提交 3 条玩家候选项',
        parameters: { type: 'object', properties: { choices: { type: 'array', items: { type: 'string' } } }, required: ['choices'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          slot.choices = (Array.isArray(args?.choices) ? args.choices : []).map((c) => String(c || '').trim()).filter(Boolean).slice(0, 3)
          return { ok: true, count: slot.choices.length }
        },
      },
    ],
  })

  // ============================================================================
  // 第 5 区：三路径 gameMode（0: 裁尾巴候选项 / A: 按钮 0 LLM / B: 语言进 Agent）
  // ============================================================================

  tavern.gameMode({
    name: 'rainy-shop',
    title: '雨夜便利店（程序主导型教学版）',
    version: 1,

    async create() {
      return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] })
    },

    async advance({ gameId, state, input, signal, agent }) {
      const payload = input && typeof input === 'object' ? input : {}
      const kind = payload.kind === 'chat' ? 'chat' : payload.kind === 'generate-choices' ? 'generate-choices' : 'ui-action'
      const nextStep = (state.step || 0) + 1

      // 路径 0：生成候选项 → 借正文 director 缓存，ephemeral:true 跑完自动裁尾巴
      if (kind === 'generate-choices') {
        const working = structuredClone(state)
        const iso = buildIsolatedContext(working)
        const slot = { state: working, executed: [], rejected: [], speeches: [], narration: '', choices: [] }
        fallbackSlot = slot
        const ctxText = ['【内部工单：仅生成 3 条候选项，跑完自动裁尾】', iso.perceptionBlock, '请只调用 submit_choices，不要调用 speak。'].join('\n')
        if (typeof tavern.runTask === 'function') {
          try {
            await turnStorage.run(slot, () => tavern.runTask({
              gameId, member: 'director', history: 'conversation', ephemeral: true, fromUser: true,
              prompt: '（内部工单：调用 submit_choices 提交 3 条下一步玩家候选项）',
              context: ctxText, signal, acceptWithoutText: true,
            }))
          } finally {
            if (fallbackSlot === slot) fallbackSlot = null
          }
        }
        working.choices = slot.choices.length ? slot.choices : ['和在场的人聊两句', '去另一个地方转转', '打开手机看看短信']
        return toCleanJson({ state: working, events: [{ type: 'choices-generated' }] })
      }

      // 路径 A：按钮直连程序（0 延迟、0 LLM、0 Token）
      if (kind === 'ui-action') {
        let res
        if (payload.sceneTool) {
          const next = structuredClone(state)
          const ex = [], rj = []
          const def = (SCENE_TOOLS[activeSceneId(next)] || []).find((t) => t.name === payload.sceneTool)
          if (def) def.execute(payload.params || {}, next, ex, rj)
          else rj.push(`当前场景无工具：${payload.sceneTool}`)
          res = { state: next, executed: ex, rejected: rj }
        } else {
          res = dispatchAction(state, payload.action, payload.target, payload.detail, 'player')
        }
        const after = res.state
        after.step = nextStep
        after.choices = []
        if (res.executed.length) after.pendingForAgent = [...(state.pendingForAgent || []), ...res.executed].slice(-5)
        after.lastTrace = { step: nextStep, kind: 'ui-action', isolation: buildIsolatedContext(after).report, agent: { skipped: true } }
        after.history = [
          ...(state.history || []).slice(-39),
          { id: `step-${nextStep}`, step: nextStep, kind: 'ui-action', playerText: payload.label || payload.action || payload.sceneTool, narration: '', speeches: [], executed: res.executed, rejected: res.rejected, usedAi: false },
        ]
        return toCleanJson({ state: after, events: [{ type: 'step-completed', step: nextStep, usedAi: false }] })
      }

      // 路径 B：语言输入 → 常驻 director Agent（末尾临时注入 context，阅后即焚）
      const playerText = String(payload.text || '').trim()
      const working = structuredClone(state)
      working.step = nextStep
      const iso = buildIsolatedContext(working)
      const slot = { state: working, executed: [], rejected: [], speeches: [], narration: '', choices: [] }
      fallbackSlot = slot

      const pending = Array.isArray(state.pendingForAgent) ? state.pendingForAgent : []
      const ephemeralContext = [
        '【实时系统提醒（仅本轮有效，阅后即焚）】',
        ...(pending.length ? [`刚才主角点按钮执行了：${pending.join('；')}`] : []),
        iso.perceptionBlock,
        ...(iso.sceneToolsBlock ? ['当前场景专属工具（用 use_scene_tool 调用）：', iso.sceneToolsBlock] : []),
        '基础行动参考（也支持任意自由动作）：',
        iso.affordanceBlock,
      ].join('\n')

      let resText = ''
      try {
        const res = await turnStorage.run(slot, async () => {
          if (typeof tavern.runTask === 'function') {
            return tavern.runTask({
              gameId, member: 'director', history: 'conversation', fromUser: true,
              prompt: playerText, context: ephemeralContext, signal, acceptWithoutText: true,
            })
          }
          if (typeof agent === 'function') {
            return agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: `${ephemeralContext}\n\n${playerText}` })
          }
          return { text: '' }
        })
        resText = res?.text || ''
      } finally {
        if (fallbackSlot === slot) fallbackSlot = null
      }

      const finalState = slot.state
      if (!slot.speeches.length && resText.trim()) {
        const first = getPresentNpcs(finalState)[0]
        slot.speeches.push({ actor: first ? first.id : 'narrator', name: first ? first.name : '旁白', mood: 'calm', text: resText.trim().slice(0, 180) })
      }
      finalState.choices = []
      finalState.pendingForAgent = []
      finalState.lastTrace = {
        step: nextStep,
        kind: 'chat',
        isolation: iso.report,
        agent: {
          promptChars: ephemeralContext.length + playerText.length,
          promptPreview: `【写入历史】${playerText}\n\n【末尾临时注入（阅后即焚）】\n${ephemeralContext}`,
        },
      }
      finalState.history = [
        ...(state.history || []).slice(-39),
        { id: `step-${nextStep}`, step: nextStep, kind: 'chat', playerText, narration: slot.narration, speeches: slot.speeches, executed: slot.executed, rejected: slot.rejected, usedAi: true },
      ]
      return toCleanJson({ state: finalState, events: [{ type: 'step-completed', step: nextStep, usedAi: true }] })
    },

    project({ state }) {
      return toCleanJson({
        state,
        clock: formatClock(state.timeMinutes ?? 1350),
        scene: SCENES[state.sceneId] || SCENES.shop,
        presentNpcs: getPresentNpcs(state),
        catalog: CATALOG,
      })
    },
  })
}
