import { AsyncLocalStorage } from 'node:async_hooks'

export const name = 'roommate-gf-demo'
export const inject = ['tavern']

// ============================================================================
// 第 1 区：静态世界目录与 4 阶段状态机表（全部留在程序侧，按阶段/场景切片注入）
// ============================================================================

const SCENES = {
  living: { id: 'living', label: '客厅沙发', icon: '🛋️', unlockStage: 0, desc: '午后暖光洒在布艺沙发上，茶几摆着两只马克杯。' },
  kitchen: { id: 'kitchen', label: '开放厨房', icon: '🍳', unlockStage: 0, desc: '飘着淡淡茶香的小厨房，适合泡茶或做晚饭。' },
  cafe: { id: 'cafe', label: '街角咖啡馆', icon: '☕', unlockStage: 0, desc: '落地窗边安静温暖的手冲咖啡馆，林微下午常来这里写生。' },
  park: { id: 'park', label: '晚风游乐场', icon: '🎡', unlockStage: 2, desc: '灯光渐亮的摩天轮与微风长椅（暧昧阶段解锁）。' },
}

// 女主 24 小时日程表（与时间系统强绑定，0 LLM 驱动；生理期自动改为居家休息）
const LINWEI_SCHEDULE = [
  { start: 420, end: 570, range: '07:00–09:30', sceneId: 'kitchen', activity: '煮早茶、烤吐司吃早餐' },
  { start: 570, end: 810, range: '09:30–13:30', sceneId: 'living', activity: '在客厅画架旁赶插画商稿' },
  { start: 810, end: 1050, range: '13:30–17:30', sceneId: 'cafe', activity: '在街角咖啡馆靠窗写生找灵感', periodOverride: { sceneId: 'living', activity: '生理期怕冷，取消外出，裹着毛毯在客厅休息' } },
  { start: 1050, end: 1200, range: '17:30–20:00', sceneId: 'kitchen', activity: '在厨房洗菜准备晚饭' },
  { start: 1200, end: 1380, range: '20:00–23:00', sceneId: 'living', activity: '窝在客厅沙发追剧、刷手机放松' },
  { start: 1380, end: 1860, range: '23:00–07:00', sceneId: 'living', activity: '已回房休息（深夜请保持安静）', sleeping: true },
]

function getAbsMinutes(state) {
  return (state.day || 1) * 1440 + (((Math.round(Number(state.timeMinutes) || 720) % 1440) + 1440) % 1440)
}

function getPlannedScheduleSlot(state) {
  const m = ((Math.round(Number(state.timeMinutes) || 720) % 1440) + 1440) % 1440
  const absNow = getAbsMinutes(state)
  // 1) 自定义约定日程优先覆写默认日常（前后 90 分钟窗口内生效）
  const custom = (state.customSchedules || []).find((c) => {
    const startAbs = c.day * 1440 + c.timeMinutes
    return absNow >= startAbs && absNow < startAbs + (c.durationMinutes || 90)
  })
  if (custom) {
    return { sceneId: custom.sceneId, range: `第${custom.day}天 ${formatClock(custom.timeMinutes).slice(0, 5)}`, activity: `约定日程：${custom.title}`, sleeping: false, isCustom: true, customId: custom.id }
  }
  // 2) 默认 24 小时日程（生理期下午自动改居家休息）
  const norm = m < 420 ? m + 1440 : m
  const slot = LINWEI_SCHEDULE.find((s) => norm >= s.start && norm < s.end) || LINWEI_SCHEDULE[1]
  const isPeriod = getCyclePhase(state.cycleDay).id === 'period'
  const effective = isPeriod && slot.periodOverride ? { ...slot, ...slot.periodOverride } : slot
  return { sceneId: effective.sceneId, range: effective.range, activity: effective.activity, sleeping: Boolean(effective.sleeping), isCustom: false }
}

function getLinweiSchedule(state) {
  const planned = getPlannedScheduleSlot(state)
  const absNow = getAbsMinutes(state)
  // 若正在同处一室延后（stay）且未到再次提醒时间，或正在邀约同行中，则保持当前停留地点
  if (state.togetherUntil && absNow < state.togetherUntil && state.togetherSceneId) {
    return { ...planned, sceneId: state.togetherSceneId, activity: state.stayReason || `正陪你在【${SCENES[state.togetherSceneId]?.label || ''}】`, sleeping: false, accompanied: true, dueReminder: null }
  }
  // 全 soft 机制：若林微此前与你同在 state.linweiSceneId，且新计划指向别的地点，不硬瞬移，标记 dueReminder 交由 LLM 自主 decide_schedule
  const curScene = state.linweiSceneId || planned.sceneId
  const dueReminder = curScene === state.sceneId && planned.sceneId !== curScene
    ? { targetSceneId: planned.sceneId, targetLabel: SCENES[planned.sceneId]?.label || planned.sceneId, range: planned.range, activity: planned.activity, isCustom: planned.isCustom }
    : null
  return { ...planned, sceneId: dueReminder ? curScene : planned.sceneId, accompanied: false, dueReminder }
}

function isTogether(state) {
  const sch = getLinweiSchedule(state)
  return !sch.sleeping && state.sceneId === sch.sceneId
}

const CLOTHING = {
  outer: [
    { id: 'cardigan', name: '奶白针织开衫', unlockStage: 0 },
    { id: 'trench', name: '浅灰长风衣', unlockStage: 1 },
    { id: 'none', name: '脱下外套', unlockStage: 0 },
  ],
  top: [
    { id: 'tee', name: '纯白短袖 T 恤', unlockStage: 0 },
    { id: 'knit', name: '雾蓝软针织衫', unlockStage: 0 },
    { id: 'dress', name: '碎花连衣裙', unlockStage: 1 },
  ],
  acc: [
    { id: 'socks', name: '白色中筒棉袜', unlockStage: 0 },
    { id: 'slippers', name: '毛绒居家拖鞋', unlockStage: 0 },
    { id: 'necklace', name: '细银锁骨链', unlockStage: 2 },
  ],
}

function getCyclePhase(cycleDay) {
  const d = ((Math.round(Number(cycleDay) || 1) - 1) % 28 + 28) % 28 + 1
  if (d <= 5) return { id: 'period', day: d, label: '生理期', tone: 'warn', feeling: '她正处于生理期，小腹微凉有点怕冷，偏爱热饮与安静陪伴。' }
  if (d >= 25) return { id: 'pms', day: d, label: '经前敏感', tone: 'soft', feeling: '她正处于经前敏感期，情绪略微脆弱，更需要温柔倾听。' }
  return { id: 'normal', day: d, label: '平稳期', tone: 'normal', feeling: '' } // 平时返回空串，实现 0 字隔离
}

function describeOutfit(outfit = {}) {
  const findName = (slot, id) => (CLOTHING[slot] || []).find((c) => c.id === id)?.name || ''
  const outer = outfit.outer && outfit.outer !== 'none' ? findName('outer', outfit.outer) : ''
  const top = findName('top', outfit.top || 'tee')
  const acc = findName('acc', outfit.acc || 'socks')
  return [outer || '未穿外套', top, acc].filter(Boolean).join(' · ')
}

const ITEMS = {
  tea: {
    id: 'tea',
    name: '温热桂花茶',
    price: 30,
    desc: '体力 +20，好感 +4（生理期翻倍 +8）',
    apply(state) {
      const bonus = getCyclePhase(state.cycleDay).id === 'period' ? 8 : 4
      state.energy = clamp(state.energy + 20, 0, 100)
      state.affection = clamp(state.affection + bonus, 0, 100)
      return bonus > 4
        ? `递给她一杯温热桂花茶，生理期喝热的格外受用（体力 +20，好感 +${bonus}）`
        : `递给她一杯温热桂花茶（体力 +20，好感 +${bonus}）`
    },
  },
  cake: {
    id: 'cake',
    name: '草莓千层蛋糕',
    price: 60,
    desc: '送她甜点（好感 +10）',
    apply(state) {
      state.affection = clamp(state.affection + 10, 0, 100)
      return '把草莓千层蛋糕推到她面前，她眼睛亮了一下（好感 +10）'
    },
  },
}

const MOODS = {
  polite: '礼貌克制',
  calm: '放松温和',
  shy: '微红脸颊',
  happy: '眉眼弯弯',
  sweet: '依恋亲昵',
}

// 4 阶段状态机：程序强控阶段跳转与解锁边界；软任务挂成当前阶段临时汇报工具，用完即毁
const STAGES = [
  {
    index: 0,
    id: 'stranger',
    title: '陌生合租',
    badge: '阶段 1/4',
    personaSlice: '你们刚合租不久，她礼貌客气、保持分寸感，会自然地用敬语或保持半步距离。',
    unlockHint: '初始阶段：客厅/厨房日常，亲密接触会被礼貌挡开。',
    tasks: [
      { id: 'aff_25', type: 'auto', title: '好感度达到 25', check: (s) => s.affection >= 25 },
      { id: 'icebreak_talk', type: 'llm', title: '破冰谈心（聊出彼此的生活习惯或小秘密）', minAffection: 15, hint: '当你们在对话中真正破冰、聊到生活习惯或心事时调用汇报' },
    ],
  },
  {
    index: 1,
    id: 'familiar',
    title: '渐渐熟络',
    badge: '阶段 2/4',
    personaSlice: '你们已熟悉彼此作息，她语气松弛自然、爱开小玩笑，愿意主动分享日常。',
    unlockHint: '已解锁：出门去「街角咖啡馆」与日常送甜点。',
    tasks: [
      { id: 'visit_cafe', type: 'auto', title: '下午去「街角咖啡馆」和她偶遇或约会', check: (s) => Boolean(s.visitedScenes?.cafeTogether) },
      { id: 'aff_55', type: 'auto', title: '好感度达到 55', check: (s) => s.affection >= 55 },
      { id: 'warm_comfort', type: 'llm', title: '在对话中关心并安抚她一次工作或生活烦恼', minAffection: 40, hint: '当玩家在对话中真诚倾听或安抚了她的烦恼时调用汇报' },
    ],
  },
  {
    index: 2,
    id: 'crush',
    title: '心照不宣',
    badge: '阶段 3/4',
    personaSlice: '你们之间有了明显暧昧张力，她会悄悄留意你的反应，被夸或靠近时容易脸红躲闪。',
    unlockHint: '已解锁：「晚风游乐场」与「牵手」互动。',
    tasks: [
      { id: 'aff_80', type: 'auto', title: '好感度达到 80', check: (s) => s.affection >= 80 },
      { id: 'formal_confess', type: 'llm', title: '在对话中正式告白并获得回应', minAffection: 75, hint: '当玩家明确向她表白且氛围到位（好感≥75）时调用汇报' },
    ],
  },
  {
    index: 3,
    id: 'lover',
    title: '正式恋爱',
    badge: '阶段 4/4',
    personaSlice: '你们已正式确立恋爱关系，她自然亲昵、会轻微撒娇依赖，把你当成最亲密的人。',
    unlockHint: '已解锁：全部场景与「拥抱」互动，进入自由同居恋爱日常。',
    tasks: [],
  },
]

const CATALOG = {
  scenes: SCENES,
  schedule: LINWEI_SCHEDULE.map(({ range, sceneId, activity }) => ({ range, sceneId, activity })),
  clothing: CLOTHING,
  items: Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [k, { id: v.id, name: v.name, price: v.price, desc: v.desc }])),
  stages: STAGES.map((st) => ({ index: st.index, id: st.id, title: st.title, badge: st.badge, unlockHint: st.unlockHint, tasks: st.tasks.map((t) => ({ id: t.id, type: t.type, title: t.title })) })),
  moods: MOODS,
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const toCleanJson = (value) => JSON.parse(JSON.stringify(value)) // DSH assertPluginJson 禁止 undefined

function getTimeSlotLabel(minutes) {
  const m = ((Math.round(Number(minutes) || 0) % 1440) + 1440) % 1440
  return m < 360 ? '深夜' : m < 660 ? '上午' : m < 1020 ? '午后' : m < 1140 ? '傍晚' : '夜晚'
}

function formatClock(minutes) {
  const m = ((Math.round(Number(minutes) || 0) % 1440) + 1440) % 1440
  const hh = String(Math.floor(m / 60)).padStart(2, '0')
  const mm = String(m % 60).padStart(2, '0')
  return `${hh}:${mm} ${getTimeSlotLabel(m)}`
}

function getStage(state) {
  return STAGES[clamp(state.stageIndex ?? 0, 0, STAGES.length - 1)]
}

function getPendingLlmTasks(state) {
  const stage = getStage(state)
  return stage.tasks.filter((t) => t.type === 'llm' && !state.completedTasks?.[t.id])
}

function addMemory(state, text, tags = []) {
  state.memories = [...(state.memories || []), { day: state.day, text, tags }].slice(-25)
}

function createInitialState() {
  return {
    step: 0,
    day: 1,
    timeMinutes: 720, // 12:00 午间（林微正在客厅赶画稿，13:30 后会按日程去咖啡馆）
    lastTimeNotifyAbs: 1 * 1440 + 720,
    lastTimeSlot: '午后',
    stageIndex: 0,
    sceneId: 'living',
    linweiSceneId: 'living',
    visitedScenes: { living: true },
    togetherUntil: 0,
    togetherSceneId: '',
    stayReason: '',
    customSchedules: [],
    phoneOpen: false,
    affection: 15,
    energy: 75,
    cash: 150,
    mood: 'polite',
    cycleDay: 27, // 开局第 27 天（经前），睡 2 天自动进入生理期，方便体验 0 LLM 跨天推进
    outfit: { outer: 'cardigan', top: 'tee', acc: 'socks' },
    completedTasks: {},
    inventory: [{ id: 'tea', qty: 2 }],
    phoneMessages: [
      { id: 'm-0', from: '林微', to: '你', time: '14:52', text: '我刚把行李收拾得差不多了，以后合租请多关照。' },
    ],
    phoneMoments: [
      { id: 'mom-0', unlockStage: 0, time: '今天 14:10', text: '搬进新公寓啦，客厅午后的阳光刚好洒在沙发上，希望新室友好相处～', liked: false },
      { id: 'mom-1', unlockStage: 1, time: '昨天 19:20', text: '原来有人一起在客厅喝热茶聊天，赶稿也没那么孤单了。', liked: false },
      { id: 'mom-2', unlockStage: 2, time: '昨晚 22:05', text: '今天风很温柔，心跳好像比平时快了一点点。', liked: false },
      { id: 'mom-3', unlockStage: 3, time: '刚刚', text: '以后每天回家都有你在，真好。', liked: false },
    ],
    memories: [
      { day: 1, text: '第 1 天午后刚搬进合租公寓，林微正在客厅整理插画工具，两人初见还有些拘谨。', tags: ['开局', '合租'] },
    ],
    currentAction: '林微正把一只浅米色帆布包放到沙发边，略显客气地朝你点点头。',
    choices: [],
    pendingForAgent: [],
    lastAnchorKey: '',
    history: [
      {
        id: 'init',
        step: 0,
        kind: 'system',
        playerText: '第 1 天 12:00 · 陌生合租（阶段 1/4）',
        narration: '正午的阳光洒在客厅沙发上，刚搬来合租的插画师林微正站在画架旁收拢画笔，礼貌地朝你点点头。',
        speeches: [
          { actor: 'linwei', name: '林微', mood: 'polite', text: '你好呀，刚才听见开门声，我还以为快递到了。我上午一般在客厅画稿，下午一点半后会去街角咖啡馆写生——以后合租有什么作息习惯，我们可以先对一下？' },
        ],
        executed: ['当前阶段：陌生合租（1/4）｜林微位置与行动由 24 小时日程系统自动驱动'],
        rejected: [],
        usedAi: false,
      },
    ],
  }
}

// ============================================================================
// 第 2 区：确定性程序子系统 + 阶段自动跃迁 + 场景/阶段临时工具表（0 LLM 运算）
// ============================================================================

function evaluateStageProgress(next, executed) {
  let progressed = true
  while (progressed) {
    progressed = false
    const stage = getStage(next)
    if (!stage.tasks.length) break
    for (const task of stage.tasks) {
      if (task.type === 'auto' && !next.completedTasks[task.id] && task.check(next)) {
        next.completedTasks[task.id] = { day: next.day, by: 'program' }
        executed.push(`🎯 自动达成任务：「${task.title}」`)
      }
    }
    const allDone = stage.tasks.every((t) => Boolean(next.completedTasks[t.id]))
    if (allDone && next.stageIndex < STAGES.length - 1) {
      next.stageIndex += 1
      const nextStage = getStage(next)
      executed.push(`✨ 关系跃迁：进入【${nextStage.badge} · ${nextStage.title}】！${nextStage.unlockHint}`)
      addMemory(next, `两人的关系正式进入「${nextStage.title}」阶段。`, ['阶段跃迁', nextStage.title])
      progressed = true
    }
  }
}

function advanceClock(next, mins, executed) {
  const delta = Math.max(0, Math.round(Number(mins) || 0))
  if (!delta) return
  const prevSlot = next.lastTimeSlot || getTimeSlotLabel(next.timeMinutes ?? 720)
  const total = (next.timeMinutes ?? 720) + delta
  next.energy = clamp(next.energy - Math.round((delta / 60) * 8), 0, 100)
  let crossedDay = false
  if (total >= 1440) {
    next.day += 1
    next.timeMinutes = total % 1440
    next.cycleDay = ((next.cycleDay ?? 27) % 28) + 1
    crossedDay = true
  } else {
    next.timeMinutes = total
  }
  const nowAbs = getAbsMinutes(next)
  const nowSlot = getTimeSlotLabel(next.timeMinutes)
  const lastAbs = next.lastTimeNotifyAbs ?? nowAbs
  // 仅在跨天、跨时段或距上次提醒累计 ≥ 30 分钟时提醒一次，避免每轮小步推进刷屏
  if (crossedDay) {
    const cyc = getCyclePhase(next.cycleDay)
    executed.push(`🕒 进入第 ${next.day} 天 ${formatClock(next.timeMinutes)}（林微周期：${cyc.label} ${cyc.day}/28）`)
    next.lastTimeNotifyAbs = nowAbs
    next.lastTimeSlot = nowSlot
  } else if (nowSlot !== prevSlot || nowAbs - lastAbs >= 30) {
    executed.push(`🕒 时间来到第 ${next.day} 天 ${formatClock(next.timeMinutes)}`)
    next.lastTimeNotifyAbs = nowAbs
    next.lastTimeSlot = nowSlot
  }
}

// 场景专属工具（仅在对应场景或打开手机时挂载在末尾，离开即销毁）
const SCENE_TOOLS = {
  kitchen: [
    {
      name: 'brew_tea',
      signature: 'brew_tea()',
      desc: '在厨房泡两杯热桂花茶（体力 +15，好感 +5，耗时 20 分）',
      execute(_params, next, executed) {
        next.energy = clamp(next.energy + 15, 0, 100)
        next.affection = clamp(next.affection + 5, 0, 100)
        next.currentAction = '在厨房煮好两杯桂花茶，端到她手边'
        executed.push('一起泡了热桂花茶（体力 +15，好感 +5）')
        advanceClock(next, 20, executed)
      },
    },
  ],
  cafe: [
    {
      name: 'order_coffee',
      signature: 'order_coffee()',
      desc: '在街角咖啡馆点两杯手冲和甜点（花费 40 现金，好感 +8，耗时 40 分）',
      execute(_params, next, executed, rejected) {
        if (next.cash < 40) { rejected.push(`现金不足（需要 40，当前 ${next.cash}）`); return }
        next.cash -= 40
        next.affection = clamp(next.affection + 8, 0, 100)
        next.currentAction = '在咖啡馆靠窗位点了两杯手冲，聊得很投机'
        executed.push('咖啡馆约会点单（现金 -40，好感 +8）')
        advanceClock(next, 40, executed)
      },
    },
  ],
  park: [
    {
      name: 'ride_wheel',
      signature: 'ride_wheel()',
      desc: '一起坐晚风摩天轮（花费 50 现金，好感 +12，耗时 45 分）',
      execute(_params, next, executed, rejected) {
        if (next.cash < 50) { rejected.push(`现金不足（需要 50，当前 ${next.cash}）`); return }
        next.cash -= 50
        next.affection = clamp(next.affection + 12, 0, 100)
        next.currentAction = '在摩天轮升到最高点时并肩看着城市夜景'
        executed.push('一起乘坐摩天轮（现金 -50，好感 +12）')
        advanceClock(next, 45, executed)
      },
    },
  ],
  phone: [
    {
      name: 'send_msg',
      signature: 'send_msg({ content: string })',
      desc: '用手机给林微发一条微信消息',
      execute(params, next, executed, rejected) {
        const content = String(params?.content || '').trim().slice(0, 100)
        if (!content) { rejected.push('消息内容不能为空'); return }
        next.phoneMessages = [...(next.phoneMessages || []), { id: `m-${Date.now() % 10000}`, from: '你', to: '林微', time: formatClock(next.timeMinutes).slice(0, 5), text: content }].slice(-16)
        next.affection = clamp(next.affection + 2, 0, 100)
        executed.push(`发消息给林微：「${content}」（好感 +2）`)
        addMemory(next, `用手机给林微发了消息：「${content}」`, ['手机'])
      },
    },
    {
      name: 'like_moment',
      signature: 'like_moment({ momentId: string })',
      desc: '给林微的一条朋友圈动态点赞（好感 +3）',
      execute(params, next, executed, rejected) {
        const row = (next.phoneMoments || []).find((m) => m.id === params?.momentId)
        if (!row) { rejected.push('找不到该条朋友圈动态'); return }
        if (row.liked) { rejected.push('已经点过赞了'); return }
        row.liked = true
        next.affection = clamp(next.affection + 3, 0, 100)
        executed.push(`点赞了林微的朋友圈（好感 +3）`)
        addMemory(next, `点赞了林微的朋友圈：「${row.text.slice(0, 24)}」`, ['手机', '朋友圈'])
      },
    },
  ],
}

const activeSceneId = (state) => (state.phoneOpen ? 'phone' : state.sceneId)

// 获取本轮末尾动态挂载的全部工具（当前场景工具 + 软日程决策/自主预约工具 + 当前阶段未完成的软任务汇报工具）
function getActiveDynamicTools(state) {
  const list = [...(SCENE_TOOLS[activeSceneId(state)] || [])]
  const sch = getLinweiSchedule(state)

  // 1) 当同处一室且跨过日程切换点（或延后闹钟再次响起）时，临时挂载 decide_schedule，不硬瞬移
  if (sch.dueReminder) {
    const r = sch.dueReminder
    list.push({
      name: 'decide_schedule',
      signature: 'decide_schedule({ action: "go"|"stay", minutes?: 15~90, reason: string })',
      desc: `【软日程决策】已到计划时间（原计划去「${r.targetLabel}」：${r.activity}）。选 "go" 礼貌起身前往，或选 "stay" 延后 minutes 分钟继续陪玩家（到点会再次提醒）`,
      execute(params, next, executed) {
        const act = params?.action === 'go' ? 'go' : 'stay'
        const reason = String(params?.reason || '').trim().slice(0, 50)
        if (act === 'go') {
          next.linweiSceneId = r.targetSceneId
          next.togetherUntil = 0
          next.togetherSceneId = ''
          next.stayReason = ''
          next.currentAction = `林微起身前往【${r.targetLabel}】（${r.activity}）`
          executed.push(`林微按计划起身去了「${r.targetLabel}」${reason ? `（${reason}）` : ''}`)
        } else {
          const mins = clamp(params?.minutes ?? 45, 15, 90)
          next.togetherSceneId = next.sceneId
          next.togetherUntil = getAbsMinutes(next) + mins
          next.stayReason = reason ? `决定先留下来（${reason}）` : `决定把日程延后 ${mins} 分钟，继续陪你`
          next.currentAction = `林微决定把「${r.targetLabel}」的日程延后 ${mins} 分钟，继续留在你身边`
          executed.push(`林微决定延后日程 ${mins} 分钟继续陪你${reason ? `（${reason}）` : ''}`)
        }
      },
    })
  }

  // 2) 当前阶段未完成的软任务汇报工具
  const pendingLlm = getPendingLlmTasks(state)
  if (pendingLlm.length) {
    const taskSpec = pendingLlm.map((t) => `"${t.id}"(${t.title}；条件：${t.hint})`).join(' | ')
    list.push({
      name: 'complete_stage_task',
      signature: `complete_stage_task({ taskId: ${pendingLlm.map((t) => `"${t.id}"`).join('|')}, summary: string })`,
      desc: `【阶段剧情汇报工具】当本轮对话自然达成以下任一剧情任务时调用，向程序汇报完成：${taskSpec}`,
      execute(params, next, executed, rejected) {
        const id = String(params?.taskId || '').trim()
        const task = getPendingLlmTasks(next).find((t) => t.id === id)
        if (!task) { rejected.push(`当前阶段没有待完成的剧情任务「${id}」`); return }
        if (task.minAffection && next.affection < task.minAffection) {
          rejected.push(`好感度尚未达到「${task.title}」的门槛（需 ${task.minAffection}，当前 ${next.affection}）`)
          return
        }
        const summary = String(params?.summary || task.title).trim().slice(0, 80)
        next.completedTasks[task.id] = { day: next.day, by: 'llm-report', summary }
        next.affection = clamp(next.affection + 6, 0, 100)
        executed.push(`✅ 剧情任务达成：「${task.title}」（${summary}，好感 +6）`)
        addMemory(next, `达成剧情节点「${task.title}」：${summary}`, ['剧情任务', getStage(next).title])
      },
    })
  }
  return list
}

function dispatchAction(prevState, action, target, detail = '', actor = 'player') {
  const next = structuredClone(prevState)
  const executed = []
  const rejected = []
  const actKey = String(action || '').trim()
  const tgt = String(target || '').trim()

  // 1) 玩家移动（只控制自己！分处两地时林微按计划表自动走，不硬打断）
  if (actKey === 'move' && SCENES[tgt]) {
    const dest = SCENES[tgt]
    if (next.stageIndex < dest.unlockStage) {
      rejected.push(`尚未解锁「${dest.label}」（需达到【${STAGES[dest.unlockStage].title}】阶段）`)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    next.sceneId = dest.id
    next.phoneOpen = false
    if (prevState.sceneId !== dest.id) advanceClock(next, 20, executed)
    // 若玩家离开了林微，林微自动同步回当前计划地点
    const planned = getPlannedScheduleSlot(next)
    if (next.togetherUntil <= getAbsMinutes(next) && next.linweiSceneId !== dest.id) {
      next.linweiSceneId = planned.sceneId
    }
    const sch = getLinweiSchedule(next)
    const met = !sch.sleeping && sch.sceneId === dest.id
    next.visitedScenes = { ...(next.visitedScenes || {}), [dest.id]: true, ...(dest.id === 'cafe' && met ? { cafeTogether: true } : {}) }
    next.currentAction = met ? `你来到【${dest.label}】，正好遇见林微（${sch.activity}）` : `你独自来到【${dest.label}】（林微此刻在【${SCENES[sch.sceneId]?.label}】）`
    executed.push(met ? `你前往「${dest.label}」（遇见林微：${sch.activity}）` : `你独自前往「${dest.label}」（林微在「${SCENES[sch.sceneId]?.label}」）`)
    evaluateStageProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 1.5) 邀约林微同行（需至少进入「渐渐熟络」阶段）
  if (actKey === 'invite' && SCENES[tgt]) {
    const dest = SCENES[tgt]
    if (next.stageIndex < Math.max(1, dest.unlockStage)) {
      rejected.push(`邀约去「${dest.label}」需达到【${STAGES[Math.max(1, dest.unlockStage)].title}】阶段`)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    if (getCyclePhase(next.cycleDay).id === 'period' && (tgt === 'cafe' || tgt === 'park')) {
      rejected.push('她正处于生理期有些怕冷，婉拒了出门，想留在家里休息')
      return { state: next, executed, rejected, mode: 'rule' }
    }
    next.sceneId = dest.id
    next.linweiSceneId = dest.id
    next.phoneOpen = false
    advanceClock(next, 25, executed)
    next.togetherSceneId = dest.id
    next.togetherUntil = getAbsMinutes(next) + 120
    next.stayReason = `正陪你在【${dest.label}】约会`
    next.visitedScenes = { ...(next.visitedScenes || {}), [dest.id]: true, ...(dest.id === 'cafe' ? { cafeTogether: true } : {}) }
    next.affection = clamp(next.affection + 4, 0, 100)
    next.currentAction = `林微答应了你的邀约，一起来到【${dest.label}】`
    executed.push(`邀约林微同去「${dest.label}」（好感 +4，同行 2 小时）`)
    evaluateStageProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 2) 使用/赠送背包物品（送蛋糕需同处一室）
  if (actKey === 'use' && ITEMS[tgt]) {
    if (tgt === 'cake' && !isTogether(next)) {
      const sch = getLinweiSchedule(next)
      rejected.push(`林微不在身边（她此刻在「${SCENES[sch.sceneId]?.label}」），没法当面送蛋糕`)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    const row = (next.inventory || []).find((i) => i.id === tgt)
    if (!row || row.qty <= 0) { rejected.push(`背包里没有「${ITEMS[tgt].name}」`); return { state: next, executed, rejected, mode: 'rule' } }
    row.qty -= 1
    if (row.qty <= 0) next.inventory = next.inventory.filter((i) => i.id !== tgt)
    const msg = ITEMS[tgt].apply(next)
    next.currentAction = msg
    executed.push(msg)
    advanceClock(next, 10, executed)
    evaluateStageProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 3) 购买道具
  if (actKey === 'buy' && ITEMS[tgt]) {
    const def = ITEMS[tgt]
    if (next.cash < def.price) { rejected.push(`现金不足（需 ${def.price}，当前 ${next.cash}）`); return { state: next, executed, rejected, mode: 'rule' } }
    next.cash -= def.price
    const row = (next.inventory || []).find((i) => i.id === tgt)
    if (row) row.qty += 1
    else next.inventory.push({ id: tgt, qty: 1 })
    executed.push(`购入「${def.name}」（现金 -${def.price}）`)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 4) 服装换装（0 LLM + 阶段解锁 + 生理期怕冷前置拦截）
  if (actKey === 'wear' && tgt.includes(':')) {
    const [slot, itemId] = tgt.split(':')
    const def = (CLOTHING[slot] || []).find((c) => c.id === itemId)
    if (!def) { rejected.push('衣柜里没有这件衣物'); return { state: next, executed, rejected, mode: 'rule' } }
    if (next.stageIndex < def.unlockStage) {
      rejected.push(`「${def.name}」需达到【${STAGES[def.unlockStage].title}】阶段后解锁`)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    if (slot === 'outer' && itemId === 'none' && getCyclePhase(next.cycleDay).id === 'period') {
      rejected.push('她正处于生理期有些怕冷，拢紧了外套没有脱下')
      return { state: next, executed, rejected, mode: 'rule' }
    }
    next.outfit = { ...(next.outfit || { outer: 'cardigan', top: 'tee', acc: 'socks' }), [slot]: itemId }
    next.currentAction = itemId === 'none' ? '她把外套脱下叠好搭在沙发扶手上' : `林微换上了「${def.name}」`
    executed.push(itemId === 'none' ? '脱下外套' : `林微换上「${def.name}」`)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 5) 亲密互动（需同处一室 + 按阶段强校验，绝不穿帮！）
  if (actKey === 'pat' || actKey === 'hold_hand' || actKey === 'hug') {
    if (!isTogether(next)) {
      const sch = getLinweiSchedule(next)
      rejected.push(`林微不在你身边（她此刻在「${SCENES[sch.sceneId]?.label}」：${sch.activity}）`)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    const req = actKey === 'pat' ? { stage: 0, aff: 10, label: '轻拍肩膀', gain: 3 } : actKey === 'hold_hand' ? { stage: 2, aff: 55, label: '牵起她的手', gain: 6 } : { stage: 3, aff: 80, label: '轻轻拥抱她', gain: 8 }
    if (next.stageIndex < req.stage || next.affection < req.aff) {
      rejected.push(`现在还太早了——「${req.label}」需要进入【${STAGES[req.stage].title}】且好感 ≥ ${req.aff}`)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    next.affection = clamp(next.affection + req.gain, 0, 100)
    next.currentAction = `${req.label}（好感 +${req.gain}）`
    executed.push(`${req.label}（好感 +${req.gain}）`)
    evaluateStageProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 5) 打工赚零花钱
  if (actKey === 'work') {
    next.cash += 80
    next.currentAction = '赶完一单兼职稿件，拿到 80 元零花钱'
    executed.push('兼职赚取 +80 现金（耗时 60 分）')
    advanceClock(next, 60, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 6) 开关手机虚拟场景 / 睡到明早
  if (actKey === 'toggle_phone') {
    next.phoneOpen = !next.phoneOpen
    executed.push(next.phoneOpen ? '打开手机（进入手机虚拟场景）' : '收起手机（恢复 0 字隔离）')
    return { state: next, executed, rejected, mode: 'rule' }
  }
  if (actKey === 'sleep') {
    const cur = next.timeMinutes ?? 900
    const delta = cur < 540 ? 540 - cur : 1440 - cur + 540
    next.energy = clamp(next.energy + 60, 0, 100)
    executed.push('各自回房睡到明早 09:00（体力 +60）')
    advanceClock(next, delta, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 开放双轨兜底：任意自由动作不拦截，直接记录并写入记忆库
  const summary = String(detail || '').trim() || `${actor === 'linwei' ? '林微' : '你'}${actKey}${tgt ? `（${tgt}）` : ''}`
  next.currentAction = summary
  executed.push(`自由行动：${summary}`)
  addMemory(next, summary, ['自由行动'])
  return { state: next, executed, rejected, mode: 'freeform' }
}

// ============================================================================
// 第 3 区：四层上下文隔离（非当前阶段 0 字、正常数值 0 字、收起手机 0 字）
// ============================================================================

function buildIsolatedContext(state) {
  const stage = getStage(state)
  const playerScene = SCENES[state.sceneId] || SCENES.living
  const sch = getLinweiSchedule(state)
  const linweiScene = SCENES[sch.sceneId] || SCENES.living
  const together = isTogether(state)
  const perceptions = []

  // 1) 当前剧情阶段与穿搭切片（其余 3 个阶段、未穿衣柜均 0 字隔离）
  perceptions.push(`- 当前关系阶段：【${stage.badge} · ${stage.title}】（好感 ${state.affection}/100），林微穿搭：${describeOutfit(state.outfit)}。${stage.personaSlice}`)

  // 2) 时间、双方位置与全 soft 日程提醒
  perceptions.push(
    together
      ? `- 时间与位置：第 ${state.day} 天 ${formatClock(state.timeMinutes)}，你和林微同在【${playerScene.label}】，林微正在：${sch.activity}。`
      : `- 时间与位置：第 ${state.day} 天 ${formatClock(state.timeMinutes)}，你独自在【${playerScene.label}】；林微此刻不在身边，她按日程在【${linweiScene.label}】（${sch.activity}）。注意：未同处一室时禁止面对面互动，只能通过手机联系或描述独处情景。`,
  )
  if (sch.dueReminder) {
    perceptions.push(`- ⏰ 日程软提醒：已到「${sch.dueReminder.range}」，林微原计划前往【${sch.dueReminder.targetLabel}】（${sch.dueReminder.activity}）。请结合当前好感与聊天氛围自主决定：调 decide_schedule("go") 礼貌离开，或调 decide_schedule("stay", minutes) 延后继续陪主角！`)
  }

  // 3) 女主生理周期（平稳期 0 字隔离，仅经前/生理期注入 1 句人话体感）
  const cycle = getCyclePhase(state.cycleDay)
  if (cycle.feeling) {
    perceptions.push(`- 林微身体体感：${cycle.feeling}`)
  }

  // 4) 男主体力状态（正常时 0 字隔离）
  if (state.energy < 30) {
    perceptions.push('- 男主体感：看起来有些疲惫，适合喝杯热茶或早点休息。')
  }

  // 4) 手机虚拟场景（收起时 0 字隔离）
  if (state.phoneOpen) {
    const msgs = (state.phoneMessages || []).slice(-3).map((m) => `${m.from}→${m.to}:${m.text}`).join('；')
    perceptions.push(`- 已打开手机，最近消息：${msgs}`)
  }

  // 末尾临时动态工具（当前场景工具 + 当前阶段待汇报的软任务工具）
  const dynamicTools = getActiveDynamicTools(state)
  const sceneToolsBlock = dynamicTools.map((t) => `- ${t.signature}：${t.desc}`).join('\n')
  const unlockedScenes = Object.values(SCENES).filter((s) => s.id !== state.sceneId && state.stageIndex >= s.unlockStage).map((s) => `${s.id}(${s.label})`).join(' / ')
  const affordanceBlock = state.phoneOpen
    ? '- 手机已打开，优先用 use_scene_tool 调用 send_msg / like_moment'
    : [`- self_act.move: ${unlockedScenes || '暂无其他已解锁地点'}`, '- social_act: pat(轻拍) / hold_hand(牵手) / hug(拥抱) 或任意自由互动'].join('\n')

  return {
    perceptionBlock: perceptions.join('\n'),
    affordanceBlock,
    sceneToolsBlock,
  }
}

// ============================================================================
// 第 4 区：恒定前缀 Agent（7 基础工具 + 1 场景壳 + 候选项工具，整局 1 字不改）
// ============================================================================

const DIRECTOR_SYSTEM = [
  '你是《同居女友》的女主角「林微」（24 岁自由插画师，温柔细腻、真实有分寸感）。',
  '游戏的时间、好感、金钱、体力、阶段解锁与亲密门槛全部由程序模拟，你绝对不要自己算数字。',
  '严格按本轮末尾给出的「当前关系阶段」把握分寸感，不要跨阶段越界。',
  '【你的 7 个基础工具 + 1 个场景工具壳】',
  '1. self_act({ actor, action, target?, detail? })：自身行动（换地点 action="move"，其余任意自由动作直接写中文）。',
  '2. item_act({ actor, action, target?, detail? })：物品互动（用/送道具 action="use"，其余自由描写）。',
  '3. social_act({ actor, action, target?, detail? })：亲密或社交动作（pat / hold_hand / hug 或任意自由互动）。',
  '4. feel({ affectionDelta, reason })：自主调整对主角的好感度（-8~+8）。',
  '5. recall({ query })：需要回忆往事时按需检索程序记忆库。',
  '6. speak({ speech, mood, narration? })：输出简短神态旁白（可选）与林微的台词（30~100字）。',
  '7. plan_schedule({ dayOffset, time, sceneId, title })：两人在对话中约好某天某时去某地时调用，写入日程表并在到点时自动覆写默认日常。',
  '8. use_scene_tool({ tool, params })：调用本轮末尾临时挂载的场景工具、日程到点软决策（decide_schedule）或阶段剧情汇报工具（complete_stage_task）。',
  '9. submit_choices({ choices })：仅在收到「生成候选项」内部工单时调用，提交 3 条玩家下一步候选项；此时不要调用 speak。',
].join('\n')

export function apply(ctx) {
  const tavern = ctx.tavern
  if (!tavern || !tavern.capabilities?.gameMode) return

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
    title: '林微（同居女友常驻 Agent）',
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
        description: '对物品行动（use 使用/赠送道具，或任意自由互动）',
        parameters: { type: 'object', properties: { actor: { type: 'string' }, action: { type: 'string' }, target: { type: 'string' }, detail: { type: 'string' } }, required: ['action'] },
        execute: async (args) => runPhysical(args),
      },
      {
        name: 'social_act',
        description: '两人间的肢体或社交动作（pat / hold_hand / hug 或自由动作）',
        parameters: { type: 'object', properties: { actor: { type: 'string' }, action: { type: 'string' }, target: { type: 'string' }, detail: { type: 'string' } }, required: ['action'] },
        execute: async (args) => runPhysical(args),
      },
      {
        name: 'use_scene_tool',
        description: '调用本轮末尾临时挂载的场景工具或阶段剧情汇报工具',
        parameters: { type: 'object', properties: { tool: { type: 'string' }, params: { type: 'object' } }, required: ['tool'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃回合' }
          const def = getActiveDynamicTools(slot.state).find((t) => t.name === args.tool)
          if (!def) {
            const msg = `当前场景/阶段没有工具「${args.tool}」`
            slot.rejected.push(msg)
            return { ok: false, error: msg }
          }
          const next = structuredClone(slot.state)
          const ex = [], rj = []
          def.execute(args.params || {}, next, ex, rj)
          evaluateStageProgress(next, ex)
          slot.state = next
          slot.executed.push(...ex)
          slot.rejected.push(...rj)
          return { ok: rj.length === 0, executed: ex, rejected: rj, stage: getStage(next).title }
        },
      },
      {
        name: 'feel',
        description: '自主调整林微对主角的好感度（-8~+8）',
        parameters: { type: 'object', properties: { affectionDelta: { type: 'integer' }, reason: { type: 'string' } }, required: ['affectionDelta', 'reason'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          const da = clamp(args.affectionDelta || 0, -8, 8)
          slot.state.affection = clamp(slot.state.affection + da, 0, 100)
          slot.executed.push(`林微好感 ${da >= 0 ? '+' : ''}${da}（${args.reason}）`)
          evaluateStageProgress(slot.state, slot.executed)
          return { ok: true, affection: slot.state.affection, stage: getStage(slot.state).title }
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
        description: '输出简短旁白及林微的台词',
        parameters: {
          type: 'object',
          properties: {
            speech: { type: 'string' },
            mood: { type: 'string', enum: Object.keys(MOODS) },
            narration: { type: 'string' },
          },
          required: ['speech'],
        },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          if (MOODS[args.mood]) slot.state.mood = args.mood
          if (args.narration) slot.narration = String(args.narration).trim()
          slot.speeches.push({ actor: 'linwei', name: '林微', mood: args.mood || slot.state.mood || 'calm', text: String(args.speech || '').trim() })
          return { ok: true }
        },
      },
      {
        name: 'plan_schedule',
        description: '自主设定未来约定日程（覆写当天的默认日常，到点自动生效）',
        parameters: {
          type: 'object',
          properties: {
            dayOffset: { type: 'integer', description: '距今天数（0=今天，1=明天，最多 7）' },
            time: { type: 'string', description: '时间 HH:MM（如 15:00）' },
            sceneId: { type: 'string', description: '地点 ID（living / kitchen / cafe / park）' },
            title: { type: 'string', description: '约定内容简述' },
          },
          required: ['sceneId', 'title'],
        },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃回合' }
          const sceneId = String(args?.sceneId || 'cafe')
          if (!SCENES[sceneId]) {
            const msg = `未知地点：${sceneId}`
            slot.rejected.push(msg)
            return { ok: false, error: msg }
          }
          const offset = clamp(args?.dayOffset ?? 1, 0, 7)
          const match = String(args?.time || '15:00').match(/^(\d{1,2}):(\d{2})$/)
          const hh = match ? clamp(Number(match[1]), 7, 22) : 15
          const mm = match ? clamp(Number(match[2]), 0, 59) : 0
          const targetDay = (slot.state.day || 1) + offset
          const title = String(args?.title || `和你在${SCENES[sceneId].label}见面`).trim().slice(0, 40)
          const entry = { id: `cs-${Date.now() % 10000}`, day: targetDay, timeMinutes: hh * 60 + mm, durationMinutes: 90, sceneId, title }
          slot.state.customSchedules = [...(slot.state.customSchedules || []), entry].slice(-8)
          const hhmm = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
          slot.executed.push(`📅 已写入约定日程：第 ${targetDay} 天 ${hhmm} · ${SCENES[sceneId].label}（${title}）`)
          addMemory(slot.state, `和林微约好了第 ${targetDay} 天 ${hhmm} 去${SCENES[sceneId].label}：${title}`, ['约定日程', SCENES[sceneId].label])
          return { ok: true, scheduled: { day: targetDay, time: hhmm, sceneId, title } }
        },
      },
      {
        name: 'submit_choices',
        description: '仅在收到生成候选项工单时调用，提交 3 条玩家下一步候选项',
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
  // 第 5 区：三路径 gameMode（0: 裁尾候选项 / A: 按钮 0 LLM / B: 语言进 Agent）
  // ============================================================================

  tavern.gameMode({
    name: 'roommate-gf',
    title: '同居女友（程序主导型教学版）',
    version: 1,

    async create() {
      return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] })
    },

    async advance({ gameId, state, input, signal, agent }) {
      const payload = input && typeof input === 'object' ? input : {}
      const kind = payload.kind === 'chat' ? 'chat' : payload.kind === 'generate-choices' ? 'generate-choices' : 'ui-action'
      const nextStep = (state.step || 0) + 1

      // 路径 0：借正文缓存 + ephemeral:true 裁尾巴生成 3 条候选项
      if (kind === 'generate-choices') {
        const working = structuredClone(state)
        const iso = buildIsolatedContext(working)
        const slot = { state: working, executed: [], rejected: [], speeches: [], narration: '', choices: [] }
        fallbackSlot = slot
        const ctxText = ['【内部工单：仅生成 3 条符合当前关系阶段的下一步玩家候选项，跑完自动裁尾】', iso.perceptionBlock, '请只调用 submit_choices，不要调用 speak。'].join('\n')
        if (typeof tavern.runTask === 'function') {
          try {
            await turnStorage.run(slot, () => tavern.runTask({
              gameId, member: 'director', history: 'conversation', ephemeral: true, fromUser: true,
              prompt: '（内部工单：调用 submit_choices 提交 3 条玩家下一步候选项）',
              context: ctxText, signal, acceptWithoutText: true,
            }))
          } finally {
            if (fallbackSlot === slot) fallbackSlot = null
          }
        }
        working.choices = slot.choices.length ? slot.choices : ['顺着话题和她多聊几句', '去厨房泡两杯热茶', '问问她最近画稿累不累']
        return toCleanJson({ state: working, events: [{ type: 'choices-generated' }] })
      }

      // 路径 A：按钮直连程序（0 延迟、0 LLM、0 Token）
      if (kind === 'ui-action') {
        let res
        if (payload.sceneTool) {
          const next = structuredClone(state)
          const ex = [], rj = []
          const def = getActiveDynamicTools(next).find((t) => t.name === payload.sceneTool)
          if (def) { def.execute(payload.params || {}, next, ex, rj); evaluateStageProgress(next, ex) }
          else rj.push(`当前场景/阶段无工具：${payload.sceneTool}`)
          res = { state: next, executed: ex, rejected: rj }
        } else {
          res = dispatchAction(state, payload.action, payload.target, payload.detail, 'player')
        }
        const after = res.state
        after.step = nextStep
        after.choices = []
        if (res.executed.length) after.pendingForAgent = [...(state.pendingForAgent || []), ...res.executed].slice(-5)
        after.history = [
          ...(state.history || []).slice(-39),
          { id: `step-${nextStep}`, step: nextStep, kind: 'ui-action', playerText: payload.label || payload.action || payload.sceneTool, narration: '', speeches: [], executed: res.executed, rejected: res.rejected, usedAi: false },
        ]
        return toCleanJson({ state: after, events: [{ type: 'step-completed', step: nextStep, usedAi: false }] })
      }

      // 路径 B：语言输入 → 常驻 director Agent
      // 准则：「已发生的事实（pendingForAgent）」拼入持久化 prompt 留存历史；「当下状态与临时工具」放末尾 context 阅后即焚
      const playerText = String(payload.text || '').trim()
      const working = structuredClone(state)
      working.step = nextStep
      const iso = buildIsolatedContext(working)
      const slot = { state: working, executed: [], rejected: [], speeches: [], narration: '', choices: [] }
      fallbackSlot = slot

      const pending = Array.isArray(state.pendingForAgent) ? state.pendingForAgent : []
      const anchorKey = `${working.day}|${working.sceneId}|${working.stageIndex}`
      const anchorLine = anchorKey !== state.lastAnchorKey
        ? `[第 ${working.day} 天 ${formatClock(working.timeMinutes)} · ${(SCENES[working.sceneId] || SCENES.living).label} · ${getStage(working).title}]`
        : ''
      const persistedPrompt = [
        anchorLine,
        ...(pending.length ? [`【刚刚发生：${pending.join('；')}】`] : []),
        playerText,
      ].filter(Boolean).join('\n')
      const ephemeralContext = [
        '【实时状态与本轮工具（仅本轮有效，阅后即焚）】',
        iso.perceptionBlock,
        ...(iso.sceneToolsBlock ? ['当前场景与阶段临时工具（通过 use_scene_tool 调用）：', iso.sceneToolsBlock] : []),
        '基础行动参考（也支持任意自由动作）：',
        iso.affordanceBlock,
      ].join('\n')

      let resText = ''
      try {
        const res = await turnStorage.run(slot, async () => {
          if (typeof tavern.runTask === 'function') {
            return tavern.runTask({
              gameId, member: 'director', history: 'conversation', fromUser: true,
              prompt: persistedPrompt, context: ephemeralContext, signal, acceptWithoutText: true,
            })
          }
          if (typeof agent === 'function') {
            return agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: `${ephemeralContext}\n\n${persistedPrompt}` })
          }
          return { text: '' }
        })
        resText = res?.text || ''
      } finally {
        if (fallbackSlot === slot) fallbackSlot = null
      }

      const finalState = slot.state
      // 玩家每次对话行动也会自然推进时间（若本轮未触发大耗时工具，则静默推进 5 分钟；累计 ≥ 30 分或跨时段才提醒）
      if (getAbsMinutes(finalState) === getAbsMinutes(state)) {
        advanceClock(finalState, 5, slot.executed)
      }
      evaluateStageProgress(finalState, slot.executed)
      if (!slot.speeches.length && resText.trim()) {
        slot.speeches.push({ actor: 'linwei', name: '林微', mood: finalState.mood || 'calm', text: resText.trim().slice(0, 180) })
      }
      finalState.choices = []
      finalState.pendingForAgent = []
      finalState.lastAnchorKey = `${finalState.day}|${finalState.sceneId}|${finalState.stageIndex}`
      finalState.history = [
        ...(state.history || []).slice(-39),
        { id: `step-${nextStep}`, step: nextStep, kind: 'chat', playerText, narration: slot.narration, speeches: slot.speeches, executed: slot.executed, rejected: slot.rejected, usedAi: true },
      ]
      return toCleanJson({ state: finalState, events: [{ type: 'step-completed', step: nextStep, usedAi: true }] })
    },

    project({ state }) {
      const stage = getStage(state)
      const sch = getLinweiSchedule(state)
      return toCleanJson({
        state,
        clock: formatClock(state.timeMinutes ?? 720),
        scene: SCENES[state.sceneId] || SCENES.living,
        linweiScene: SCENES[sch.sceneId] || SCENES.living,
        linweiSchedule: sch,
        together: isTogether(state),
        stage: { index: stage.index, id: stage.id, title: stage.title, badge: stage.badge, unlockHint: stage.unlockHint },
        cycle: getCyclePhase(state.cycleDay),
        outfitText: describeOutfit(state.outfit),
        catalog: CATALOG,
      })
    },
  })
}
