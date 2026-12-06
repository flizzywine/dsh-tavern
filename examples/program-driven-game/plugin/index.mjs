import { AsyncLocalStorage } from 'node:async_hooks'

export const name = 'roommate-gf-demo'
export const inject = ['tavern']

// ============================================================================
// 1. 世界静态目录（数据声明，零业务逻辑）
// ============================================================================

const SCENES = {
  // 公寓室内（统一公寓坐标 0,0）
  living: { id: 'living', area: 'home', pos: [0, 0], label: '客厅沙发', icon: '🛋️', unlockStage: 0, desc: '午后暖光洒在布艺沙发上，茶几摆着两只马克杯。' },
  easel: { id: 'easel', area: 'home', pos: [0, 0], label: '客厅画架', icon: '🎨', unlockStage: 0, desc: '客厅落地窗旁的木质画架与颜料小推车，林微上午常在这里画插画。' },
  kitchen: { id: 'kitchen', area: 'home', pos: [0, 0], label: '开放厨房', icon: '🍳', unlockStage: 0, desc: '飘着淡淡茶香的小厨房，适合泡茶或做晚饭。' },
  my_room: { id: 'my_room', area: 'home', pos: [0, 0], label: '我的卧室', icon: '🛏️', unlockStage: 0, desc: '你的独立卧室，安静整洁，适合独处或休息。' },
  her_room: { id: 'her_room', area: 'home', pos: [0, 0], label: '林微卧室', icon: '🚪', unlockStage: 1, desc: '飘着淡淡雪松香的女生卧室，窗边摆着画册与台灯（熟悉阶段解锁）。' },
  toilet: { id: 'toilet', area: 'home', pos: [0, 0], label: '厕所', icon: '🚽', unlockStage: 0, desc: '干净明亮的公共洗手间。' },
  bathroom: { id: 'bathroom', area: 'home', pos: [0, 0], label: '浴室', icon: '🛁', unlockStage: 0, desc: '带暖风与磨砂玻璃门的独立浴室，林微每晚十点左右会在这里洗热水澡。' },
  // 城市室外（pos 为街区坐标，按坐标距离自动计算通勤时间）
  shop: { id: 'shop', area: 'out', pos: [1, 0], label: '街区商店', icon: '🛍️', unlockStage: 0, desc: '街角精品百货与隐蔽私密专柜，可购买日常礼物、服装与私密情趣用品。' },
  cafe: { id: 'cafe', area: 'out', pos: [1, 1], label: '街角咖啡馆', icon: '☕', unlockStage: 0, desc: '落地窗边安静温暖的手冲咖啡馆，林微下午常来这里写生。' },
  love_hotel: { id: 'love_hotel', area: 'out', pos: [2, 2], label: '情趣酒店', icon: '🏩', unlockStage: 3, desc: '暖昧灯光与超大浴缸的私密情侣套房（正式恋爱阶段解锁）。' },
  office: { id: 'office', area: 'out', pos: [3, 1], label: '公司', icon: '🏢', unlockStage: 0, desc: '你的上班地点，打工赚取现金（会离开家并消耗时间）。' },
  park: { id: 'park', area: 'out', pos: [4, 3], label: '晚风游乐场', icon: '🎡', unlockStage: 2, desc: '灯光渐亮的摩天轮与微风长椅（暧昧阶段解锁）。' },
}

// 地图两点移动耗时（分钟）：同室内互走 0 分钟，跨室外按坐标距离算真实通勤耗时
function getTravelMinutes(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return 0
  const a = SCENES[fromId], b = SCENES[toId]
  if (!a || !b) return 10
  if (a.area === 'home' && b.area === 'home') return 0
  const [ax, ay] = a.pos || [0, 0]
  const [bx, by] = b.pos || [0, 0]
  const dist = Math.hypot(ax - bx, ay - by)
  return Math.max(6, Math.round(dist * 7 + 2))
}

// 每日动态日程生成器（0 LLM）：保留作息锚点，白天活动按池随机抽选，生理期自动过滤外出项
const SCHEDULE_POOLS = {
  morning: [
    { sceneId: 'easel', activity: '在客厅画架旁赶插画商稿' },
    { sceneId: 'living', activity: '窝在客厅沙发翻画册找灵感' },
    { sceneId: 'shop', activity: '去街区商店采买颜料与零食', outdoor: true },
  ],
  afternoon: [
    { sceneId: 'cafe', activity: '在街角咖啡馆靠窗写生找灵感', outdoor: true },
    { sceneId: 'easel', activity: '在画架前专心给插画上色' },
    { sceneId: 'living', activity: '在客厅沙发伴着午后阳光小憩' },
  ],
  evening: [
    { sceneId: 'kitchen', activity: '在厨房洗菜准备晚饭' },
    { sceneId: 'living', activity: '在客厅沙发点外卖边吃边追剧' },
  ],
}

function fmtHM(mins) {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)]
}

function generateDailySchedule(cycleDay) {
  const isPeriod = getCyclePhase(cycleDay).id === 'period'
  const pickSlot = (pool) => {
    const allowed = isPeriod ? pool.filter((x) => !x.outdoor) : pool
    return pickRandom(allowed.length ? allowed : pool)
  }
  const bathStart = 1290 + Math.floor(Math.random() * 45) // 21:30–22:15 随机时段洗热水澡
  const bathEnd = bathStart + 35
  const mAct = pickSlot(SCHEDULE_POOLS.morning)
  const aAct = isPeriod ? { sceneId: 'living', activity: '生理期怕冷，裹着毛毯在客厅休息' } : pickSlot(SCHEDULE_POOLS.afternoon)
  const eAct = pickSlot(SCHEDULE_POOLS.evening)
  const rows = [
    { start: 420, end: 570, sceneId: 'kitchen', activity: '煮早茶、烤吐司吃早餐' },
    { start: 570, end: 810, sceneId: mAct.sceneId, activity: mAct.activity },
    { start: 810, end: 1050, sceneId: aAct.sceneId, activity: aAct.activity },
    { start: 1050, end: 1200, sceneId: eAct.sceneId, activity: eAct.activity },
    { start: 1200, end: bathStart, sceneId: 'living', activity: '在客厅沙发刷手机、放松聊天' },
    { start: bathStart, end: bathEnd, sceneId: 'bathroom', activity: '在浴室洗热水澡放松' },
    { start: bathEnd, end: 1860, sceneId: 'her_room', activity: '已回自己卧室休息（深夜请保持安静）', sleeping: true },
  ]
  return rows.map((r) => ({ ...r, range: `${fmtHM(r.start)}–${fmtHM(r.end)}` }))
}

function nextRandomToiletAbs(absNow) {
  return absNow + 120 + Math.floor(Math.random() * 121) // 2–4 小时随机触发一次
}

const CLOTHING = {
  outer: [
    { id: 'cardigan', name: '奶白针织开衫', unlockStage: 0, occasions: ['home', 'outing', 'night'], warm: true, weight: 60 },
    { id: 'trench', name: '浅灰长风衣', unlockStage: 1, occasions: ['outing'], warm: true, weight: 55 },
    { id: 'none', name: '脱下外套', unlockStage: 0, occasions: ['home', 'night'], warm: false, weight: 25 },
  ],
  top: [
    { id: 'tee', name: '纯白短袖 T 恤', unlockStage: 0, occasions: ['home', 'night'], warm: false, weight: 45 },
    { id: 'knit', name: '雾蓝软针织衫', unlockStage: 0, occasions: ['home', 'outing', 'night'], warm: true, weight: 55 },
    { id: 'dress', name: '碎花连衣裙', unlockStage: 1, occasions: ['outing', 'home'], warm: false, weight: 80 },
  ],
  inner: [
    { id: 'cotton', name: '素白纯棉款', unlockStage: 0, occasions: ['home', 'outing', 'night'], warm: true, weight: 70 },
    { id: 'lace_lingerie', name: '酒红蕾丝情趣内衣', unlockStage: 2, occasions: ['night', 'home'], warm: false, weight: 45 },
  ],
  acc: [
    { id: 'socks', name: '白色中筒棉袜', unlockStage: 0, occasions: ['home', 'outing', 'night'], warm: true, weight: 60 },
    { id: 'slippers', name: '毛绒居家拖鞋', unlockStage: 0, occasions: ['home', 'night'], warm: true, weight: 50 },
    { id: 'necklace', name: '细银锁骨链', unlockStage: 2, occasions: ['outing', 'night'], warm: false, weight: 55 },
  ],
}

// 剧情系统配置：剧情阶段（PHASES）与任务表（QUESTS）解耦
const PHASES = [
  {
    index: 0, id: 'stranger', title: '陌生合租', badge: '阶段 1/4', affectionCap: 25,
    personaSlice: '你们刚合租不久，她礼貌客气、保持分寸感，会自然地用敬语或保持半步距离。',
    unlockHint: '初始阶段（好感上限 25）：客厅/厨房日常，亲密接触会被礼貌挡开。',
  },
  {
    index: 1, id: 'familiar', title: '渐渐熟络', badge: '阶段 2/4', affectionCap: 55,
    personaSlice: '你们已熟悉彼此作息，她语气松弛自然、爱开小玩笑，愿意主动分享日常。',
    unlockHint: '已解锁（好感上限 55）：邀约去「街角咖啡馆」与更多穿搭。',
  },
  {
    index: 2, id: 'crush', title: '心照不宣', badge: '阶段 3/4', affectionCap: 80,
    personaSlice: '你们之间有了明显暧昧张力，她会悄悄留意你的反应，被夸或靠近时容易脸红躲闪。',
    unlockHint: '已解锁（好感上限 80）：「晚风游乐场」与「牵手」互动。',
  },
  {
    index: 3, id: 'lover', title: '正式恋爱', badge: '阶段 4/4', affectionCap: 100,
    personaSlice: '你们已正式确立恋爱关系，她自然亲昵、会轻微撒娇依赖，把你当成最亲密的人。',
    unlockHint: '已解锁（好感上限 100）：全部场景与「拥抱」互动，进入自由同居恋爱日常。',
  },
]

const QUESTS = [
  { id: 'aff_25', phaseIndex: 0, type: 'auto', title: '好感度达到 25', check: (s) => s.affection >= 25 },
  { id: 'icebreak_talk', phaseIndex: 0, type: 'llm', title: '破冰谈心（聊出彼此的生活习惯或小秘密）', minAffection: 22, minStep: 3, hint: '必须由玩家在对话中主动聊出生活习惯或心事、真正破冰时才可汇报，切勿为完成任务自顾自凑剧情' },
  { id: 'visit_cafe', phaseIndex: 1, type: 'auto', title: '下午去「街角咖啡馆」和她偶遇或约会', check: (s) => Boolean(s.visitedScenes?.cafeTogether) },
  { id: 'aff_55', phaseIndex: 1, type: 'auto', title: '好感度达到 55', check: (s) => s.affection >= 55 },
  { id: 'warm_comfort', phaseIndex: 1, type: 'llm', title: '在对话中关心并安抚她一次工作或生活烦恼', minAffection: 45, hint: '必须由玩家在对话中真诚倾听或安抚了她的烦恼时才可汇报' },
  { id: 'aff_80', phaseIndex: 2, type: 'auto', title: '好感度达到 80', check: (s) => s.affection >= 80 },
  { id: 'formal_confess', phaseIndex: 2, type: 'llm', title: '在对话中正式告白并获得回应', minAffection: 75, hint: '必须由玩家在对话中明确向她表白且氛围到位时才可汇报' },
]

const ITEMS = {
  tea: {
    id: 'tea', category: '日常', name: '温热桂花茶', price: 30, unlockStage: 0, desc: '递给她暖胃（好感 +4，生理期翻倍 +8）',
    apply(state) {
      const bonus = getCyclePhase(state.cycleDay).id === 'period' ? 8 : 4
      const aff = addAffection(state, bonus)
      if (state.nextToiletAbs) state.nextToiletAbs = Math.max(getAbsMinutes(state) + 15, state.nextToiletAbs - 40)
      return bonus > 4 ? `递给她一杯温热桂花茶，生理期喝热的格外受用（${fmtAffTag(aff)}）` : `递给她一杯温热桂花茶（${fmtAffTag(aff)}）`
    },
  },
  cake: {
    id: 'cake', category: '日常', name: '草莓千层蛋糕', price: 60, unlockStage: 0, desc: '送她甜点（好感 +10）',
    apply(state) {
      const aff = addAffection(state, 10)
      return `把草莓千层蛋糕推到她面前，她眼睛亮了一下（${fmtAffTag(aff)}）`
    },
  },
  perfume: {
    id: 'perfume', category: '日常', name: '雪松淡香水', price: 120, unlockStage: 1, desc: '送她清雅木质香（熟悉阶段起，好感 +14）',
    apply(state) {
      const aff = addAffection(state, 14)
      return `送给她一瓶雪松淡香水，她轻轻喷在手腕上笑了（${fmtAffTag(aff)}）`
    },
  },
  dress_gift: {
    id: 'dress_gift', category: '服装', name: '碎花连衣裙礼盒', price: 140, unlockStage: 1, desc: '送她新裙子收入衣橱（熟悉阶段起，好感 +12）',
    apply(state) {
      const owned = new Set(state.ownedClothes || [])
      owned.add('top:dress')
      state.ownedClothes = [...owned]
      const aff = addAffection(state, 12)
      return `她开心地收下「碎花连衣裙礼盒」放进房间收好（已入库，出门或经请求时会穿上，${fmtAffTag(aff)}）`
    },
  },
  lace_lingerie: {
    id: 'lace_lingerie', category: '私密', name: '酒红蕾丝情趣内衣', price: 220, unlockStage: 2, intimate: true, desc: '私密贴身礼物收入衣橱（暧昧阶段起，好感 +16）',
    apply(state) {
      const owned = new Set(state.ownedClothes || [])
      owned.add('inner:lace_lingerie')
      state.ownedClothes = [...owned]
      state.mood = 'shy'
      const aff = addAffection(state, 16)
      return `她耳根通红地收下「酒红蕾丝情趣内衣」藏进抽屉（已入库，夜晚有概率换上或可当面请求，${fmtAffTag(aff)}）`
    },
  },
  intimate_toy: {
    id: 'intimate_toy', category: '私密', name: '温热香薰精油与私密情趣礼盒', price: 260, unlockStage: 3, intimate: true, desc: '恋人专属私密情趣用品（正式恋爱阶段，生理期婉拒，好感 +20）',
    apply(state) {
      state.mood = 'sweet'
      const aff = addAffection(state, 20)
      return `递给她私密情趣礼盒，她红着脸靠进你怀里低声应下（${fmtAffTag(aff)}）`
    },
  },
}

const MOODS = { polite: '礼貌克制', calm: '放松温和', shy: '微红脸颊', happy: '眉眼弯弯', sweet: '依恋亲昵', annoyed: '略显无奈' }

const CATALOG = {
  scenes: SCENES,
  clothing: CLOTHING,
  items: Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [k, { id: v.id, category: v.category, name: v.name, price: v.price, unlockStage: v.unlockStage, intimate: Boolean(v.intimate), desc: v.desc }])),
  stages: PHASES.map((ph) => ({
    index: ph.index, id: ph.id, title: ph.title, badge: ph.badge, unlockHint: ph.unlockHint,
    tasks: QUESTS.filter((q) => q.phaseIndex === ph.index).map((q) => ({ id: q.id, type: q.type, title: q.title })),
  })),
  moods: MOODS,
}

// ============================================================================
// 2. 基础工具函数与状态查询
// ============================================================================

const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const toCleanJson = (value) => JSON.parse(JSON.stringify(value))
const getAbsMinutes = (state) => (state.day || 1) * 1440 + (((Math.round(Number(state.timeMinutes) || 720) % 1440) + 1440) % 1440)
const getTimeSlotLabel = (minutes) => { const m = ((Math.round(Number(minutes) || 0) % 1440) + 1440) % 1440; return m < 360 ? '深夜' : m < 660 ? '上午' : m < 1020 ? '午后' : m < 1140 ? '傍晚' : '夜晚' }
const formatClock = (minutes) => { const m = ((Math.round(Number(minutes) || 0) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')} ${getTimeSlotLabel(m)}` }
const getPhase = (state) => PHASES[clamp(state.stageIndex ?? 0, 0, PHASES.length - 1)]
const getAffectionCap = (state) => getPhase(state).affectionCap ?? 100
function addAffection(state, delta) {
  const cap = getAffectionCap(state)
  const before = state.affection ?? 0
  const nextVal = delta >= 0
    ? Math.min(cap, Math.max(before, clamp(before + delta, 0, 100)))
    : clamp(before + delta, 0, 100)
  state.affection = nextVal
  const actual = nextVal - before
  const capped = delta > 0 && nextVal >= cap && (before + delta) > cap
  return { actual, capped, cap }
}
const fmtAffTag = (r) => {
  if (r.actual < 0) return `好感 ${r.actual}`
  if (r.actual === 0 && r.capped) return `已达本阶段上限 ${r.cap}`
  if (r.capped) return `好感 +${r.actual}，已达本阶段上限 ${r.cap}`
  return `好感 +${r.actual}`
}
const getPhaseQuests = (state) => QUESTS.filter((q) => q.phaseIndex === getPhase(state).index)
const getPendingLlmQuests = (state) => getPhaseQuests(state).filter((q) => q.type === 'llm' && !state.completedTasks?.[q.id])
const addMemory = (state, text, tags = []) => { state.memories = [...(state.memories || []), { day: state.day, text, tags }].slice(-25) }

function getCyclePhase(cycleDay) {
  const d = ((Math.round(Number(cycleDay) || 1) - 1) % 28 + 28) % 28 + 1
  if (d <= 5) return { id: 'period', day: d, label: '生理期', tone: 'warn', desc: '怕冷拒脱外套/出门，递热茶好感翻倍', feeling: '她正处于生理期，小腹微凉有点怕冷，偏爱热饮与安静陪伴。' }
  if (d <= 13) return { id: 'follicular', day: d, label: '卵泡期', tone: 'mint', desc: '精力充沛、心情明快（0 字隔离）', feeling: '' }
  if (d <= 16) return { id: 'ovulation', day: d, label: '排卵期', tone: 'pink', desc: '气色红润、状态舒展（0 字隔离）', feeling: '' }
  if (d <= 24) return { id: 'luteal', day: d, label: '黄体期', tone: 'blue', desc: '步调平稳、专注画稿（0 字隔离）', feeling: '' }
  return { id: 'pms', day: d, label: '经前敏感', tone: 'soft', desc: '情绪略微脆弱，需要温柔倾听', feeling: '她正处于经前敏感期，情绪略微脆弱，更需要温柔倾听。' }
}

function describeOutfit(outfit = {}) {
  const findName = (slot, id) => (CLOTHING[slot] || []).find((c) => c.id === id)?.name || ''
  const outer = outfit.outer && outfit.outer !== 'none' ? findName('outer', outfit.outer) : ''
  const inner = outfit.inner && outfit.inner !== 'cotton' ? `内搭${findName('inner', outfit.inner)}` : ''
  return [outer || '未穿外套', findName('top', outfit.top || 'tee'), inner, findName('acc', outfit.acc || 'socks')].filter(Boolean).join(' · ')
}

// 两步自动换装：Step 1 按场合与生理期过滤候选池 -> Step 2 按好感/心情权重概率抽选
function pickWeighted(candidates, state) {
  if (!candidates.length) return null
  const weights = candidates.map((c) => {
    let w = c.weight || 40
    if (c.id === 'lace_lingerie' && (state.mood === 'shy' || state.mood === 'sweet' || state.affection >= 70)) w += 35
    if (c.id === 'dress' && state.affection >= 45) w += 20
    return Math.max(1, w)
  })
  const total = weights.reduce((a, b) => a + b, 0)
  let r = Math.random() * total
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i]
    if (r <= 0) return candidates[i]
  }
  return candidates[candidates.length - 1]
}

function getOccasion(state) {
  const sch = getLinweiSchedule(state)
  if (sch.sceneId === 'cafe' || sch.sceneId === 'park') return 'outing'
  const m = ((Math.round(Number(state.timeMinutes) || 720) % 1440) + 1440) % 1440
  return m >= 1200 || m < 360 ? 'night' : 'home'
}

const DEFAULT_OWNED_CLOTHES = ['outer:cardigan', 'top:tee', 'top:knit', 'inner:cotton', 'acc:socks', 'acc:slippers']

function getOwnedClothes(state) {
  return new Set([...DEFAULT_OWNED_CLOTHES, ...(Array.isArray(state?.ownedClothes) ? state.ownedClothes : [])])
}

function pickLinweiOutfit(state) {
  const occasion = getOccasion(state)
  const isPeriod = getCyclePhase(state.cycleDay).id === 'period'
  const owned = getOwnedClothes(state)
  const nextOutfit = { ...(state.outfit || { outer: 'cardigan', top: 'tee', inner: 'cotton', acc: 'socks' }) }
  for (const slot of ['outer', 'top', 'inner', 'acc']) {
    const pool = (CLOTHING[slot] || []).filter((item) => {
      if (item.id !== 'none' && !owned.has(`${slot}:${item.id}`)) return false
      if ((state.stageIndex ?? 0) < (item.unlockStage || 0)) return false
      if (item.occasions && !item.occasions.includes(occasion)) return false
      if (isPeriod && !item.warm) return false
      return true
    })
    const picked = pickWeighted(pool, state)
    if (picked) nextOutfit[slot] = picked.id
  }
  state.outfit = nextOutfit
  return nextOutfit
}
function getPlannedScheduleSlot(state) {
  const m = ((Math.round(Number(state.timeMinutes) || 720) % 1440) + 1440) % 1440
  const absNow = getAbsMinutes(state)
  // 1) 临时随机上厕所事件（持续 8 分钟）
  if (state.toiletUntil && absNow < state.toiletUntil) {
    return { sceneId: 'toilet', range: `${fmtHM(m)}`, activity: '去了一趟洗手间（稍等片刻）', sleeping: false, isCustom: false, isToilet: true }
  }
  // 2) 自定义约定日程优先覆写当日日常
  const custom = (state.customSchedules || []).find((c) => {
    const startAbs = c.day * 1440 + c.timeMinutes
    return absNow >= startAbs && absNow < startAbs + (c.durationMinutes || 90)
  })
  if (custom) {
    return { sceneId: custom.sceneId, range: `第${custom.day}天 ${formatClock(custom.timeMinutes).slice(0, 5)}`, activity: `约定日程：${custom.title}`, sleeping: false, isCustom: true }
  }
  // 3) 当日随机生成的日程表
  const daily = Array.isArray(state.dailySchedule) && state.dailySchedule.length ? state.dailySchedule : generateDailySchedule(state.cycleDay)
  const norm = m < 420 ? m + 1440 : m
  const slot = daily.find((s) => norm >= s.start && norm < s.end) || daily[1]
  return { sceneId: slot.sceneId, range: slot.range, activity: slot.activity, sleeping: Boolean(slot.sleeping), isCustom: false }
}

function getLinweiSchedule(state) {
  const planned = getPlannedScheduleSlot(state)
  const absNow = getAbsMinutes(state)
  if (planned.isToilet) return { ...planned, accompanied: false, dueReminder: null }
  if (state.togetherUntil && absNow < state.togetherUntil && state.togetherSceneId) {
    return { ...planned, sceneId: state.togetherSceneId, activity: state.stayReason || `正陪你在【${SCENES[state.togetherSceneId]?.label || ''}】`, sleeping: false, accompanied: true, dueReminder: null }
  }
  const curScene = state.linweiSceneId || planned.sceneId
  const dueReminder = curScene === state.sceneId && planned.sceneId !== curScene
    ? { targetSceneId: planned.sceneId, targetLabel: SCENES[planned.sceneId]?.label || planned.sceneId, range: planned.range, activity: planned.activity, isCustom: planned.isCustom }
    : null
  return { ...planned, sceneId: dueReminder ? curScene : planned.sceneId, accompanied: false, dueReminder }
}

const isTogether = (state) => { const sch = getLinweiSchedule(state); return !sch.sleeping && state.sceneId === sch.sceneId }

// ============================================================================
// 3. 子系统隔离总线（核心可扩展层：每个子系统独立实现 onDayChange / beforeAction / injectPrompt / getTools）
// ============================================================================

const SUBSYSTEMS = [
  // 子系统 1：时空系统（时钟、地点、场景专属工具）
  {
    id: 'time-space',
    beforeAction(action, _target, state) {
      if (action === 'sleep' && SCENES[state.sceneId]?.area !== 'home') {
        return '出门在外没法睡觉，先回公寓再休息吧'
      }
      if (action === 'work' && state.sceneId !== 'office') {
        return '需要先去「公司」才能上班打工'
      }
      return null
    },
    injectPrompt(state) {
      const playerScene = SCENES[state.sceneId] || SCENES.living
      const sch = getLinweiSchedule(state)
      const linweiScene = SCENES[sch.sceneId] || SCENES.living
      return isTogether(state)
        ? `- 时间与位置：第 ${state.day} 天 ${formatClock(state.timeMinutes)}，你（林微）和主角同在【${playerScene.label}】，你正在：${sch.activity}。`
        : `- 时间与位置：第 ${state.day} 天 ${formatClock(state.timeMinutes)}，你（林微）此刻独自在【${linweiScene.label}】（${sch.activity}），主角不在你身边。你看不到也不知晓主角此刻身处哪个房间或去了哪里（除非他主动告诉你）；未同处一室时禁止面对面互动，只能通过手机回复或描写你自己的视角。`
    },
    getTools(state) {
      if (state.sceneId === 'easel') return [{
        name: 'sketch_together', signature: 'sketch_together()', desc: '在画架旁陪林微画画或当她的速写模特（每日首次好感 +6，耗时 30 分）',
        execute(_p, next, executed, rejected) {
          if (!isTogether(next)) { rejected.push('林微此刻不在画架旁'); return }
          const gain = consumeDailyActivityGain(next, 'sketch_together', 6, 1)
          const aff = gain > 0 ? addAffection(next, gain) : null
          next.currentAction = '你安静坐在落地窗边当林微的速写模特，炭笔沙沙作响'
          executed.push(aff ? `在客厅画架旁陪她画画/当模特（${fmtAffTag(aff)}）` : '在客厅画架旁陪她画画/当模特（今日好感收益已达上限）')
          advanceClock(next, 30, executed)
        },
      }]
      if (state.sceneId === 'kitchen') return [{
        name: 'brew_tea', signature: 'brew_tea()', desc: '在厨房泡两杯热桂花茶（每日首次好感 +5，耗时 20 分）',
        execute(_p, next, executed, rejected) {
          if (!isTogether(next)) { rejected.push('林微此刻不在厨房'); return }
          const gain = consumeDailyActivityGain(next, 'brew_tea', 5, 1)
          const aff = gain > 0 ? addAffection(next, gain) : null
          if (next.nextToiletAbs) next.nextToiletAbs = Math.max(getAbsMinutes(next) + 25, next.nextToiletAbs - 35)
          next.currentAction = '在厨房煮好两杯桂花茶，端到她手边'
          executed.push(aff ? `一起泡了热桂花茶（${fmtAffTag(aff)}）` : '一起泡了热桂花茶（今日好感收益已达上限）')
          advanceClock(next, 20, executed)
        },
      }]
      if (state.sceneId === 'cafe') return [{
        name: 'order_coffee', signature: 'order_coffee()', desc: '在街角咖啡馆点两杯手冲和甜点（花费 40 现金，好感 +8，耗时 40 分）',
        execute(_p, next, executed, rejected) {
          if (!isTogether(next)) { rejected.push('林微此刻不在咖啡馆'); return }
          if (next.cash < 40) { rejected.push(`现金不足（需要 40，当前 ${next.cash}）`); return }
          next.cash -= 40
          const aff = addAffection(next, 8)
          next.currentAction = '在咖啡馆靠窗位点了两杯手冲，聊得很投机'
          executed.push(`咖啡馆约会点单（现金 -40，${fmtAffTag(aff)}）`)
          advanceClock(next, 40, executed)
        },
      }]
      if (state.sceneId === 'park') return [{
        name: 'ride_wheel', signature: 'ride_wheel()', desc: '一起坐晚风摩天轮（花费 50 现金，好感 +12，耗时 45 分）',
        execute(_p, next, executed, rejected) {
          if (!isTogether(next)) { rejected.push('林微此刻不在游乐场'); return }
          if (next.cash < 50) { rejected.push(`现金不足（需要 50，当前 ${next.cash}）`); return }
          next.cash -= 50
          const aff = addAffection(next, 12)
          next.currentAction = '在摩天轮升到最高点时并肩看着城市夜景'
          executed.push(`一起乘坐摩天轮（现金 -50，${fmtAffTag(aff)}）`)
          advanceClock(next, 45, executed)
        },
      }]
      if (state.sceneId === 'love_hotel') return [{
        name: 'hotel_checkin', signature: 'hotel_checkin()', desc: '在情趣酒店开一间私密情侣套房（花费 180 现金，好感 +18，耗时 90 分）',
        execute(_p, next, executed, rejected) {
          if (!isTogether(next)) { rejected.push('林微此刻不在情趣酒店'); return }
          if (next.cash < 180) { rejected.push(`现金不足（需要 180，当前 ${next.cash}）`); return }
          next.cash -= 180
          const aff = addAffection(next, 18)
          next.mood = 'sweet'
          next.currentAction = '在暖昧灯光的情侣套房里共度只属于两人的私密时光'
          executed.push(`情趣酒店私密共度时光（现金 -180，${fmtAffTag(aff)}）`)
          advanceClock(next, 90, executed)
        },
      }]
      return []
    },
  },

  // 子系统 2：全 Soft 日程调度系统（每日随机生成日程 + 随机上厕所事件 + 到点软提醒）
  {
    id: 'schedule',
    onDayChange(state, executed) {
      state.dailySchedule = generateDailySchedule(state.cycleDay)
      state.toiletUntil = 0
      state.nextToiletAbs = nextRandomToiletAbs(getAbsMinutes(state))
      executed.push('📅 已生成林微今日随机日程')
    },
    beforeAction(action, target, state) {
      const sch = getLinweiSchedule(state)
      if (action === 'move' && target === 'toilet' && sch.sceneId === 'toilet') {
        return '洗手间门反锁着，林微正在里面，稍等几分钟吧'
      }
      if (action === 'move' && target === 'bathroom' && sch.sceneId === 'bathroom' && state.stageIndex < 2) {
        return '浴室门反锁着，里面传来哗哗的水声——林微正在洗澡，现在还不能贸然推门'
      }
      if ((action === 'pat' || action === 'hold_hand' || action === 'hug' || action === 'wear' || action === 'use' || action === 'invite') && !isTogether(state)) {
        return `林微不在你身边（她此刻在「${SCENES[sch.sceneId]?.label}」：${sch.activity}），没法当面互动、邀约或送礼`
      }
      return null
    },
    injectPrompt(state) {
      const r = getLinweiSchedule(state).dueReminder
      if (!r) return ''
      return `- ⏰ 日程软提醒：已到「${r.range}」，林微原计划前往【${r.targetLabel}】（${r.activity}）。请结合当前好感与聊天氛围自主决定：调 decide_schedule("go") 礼貌离开，或调 decide_schedule("stay", minutes) 延后继续陪主角！`
    },
    getTools(state) {
      const r = getLinweiSchedule(state).dueReminder
      if (!r) return []
      return [{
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
      }]
    },
  },

  // 子系统 3：女主生理周期系统（跨天推进 + 跨系统拦截 + 平稳期 0 字隔离）
  {
    id: 'cycle',
    onDayChange(state, executed) {
      state.cycleDay = ((state.cycleDay ?? 27) % 28) + 1
      const cyc = getCyclePhase(state.cycleDay)
      executed.push(`🌙 林微周期更新：${cyc.label}（第 ${cyc.day}/28 天）`)
    },
    beforeAction(action, target, state) {
      if (getCyclePhase(state.cycleDay).id !== 'period') return null
      if (action === 'wear' && target === 'outer:none') return '她正处于生理期有些怕冷，拢紧了外套没有脱下'
      if (action === 'invite' && (target === 'cafe' || target === 'park' || target === 'love_hotel')) return '她正处于生理期有些怕冷不舒服，婉拒了这次外出，想留在家里休息'
      if (action === 'use' && target === 'intimate_toy') return '她正处于生理期身体不太舒服，红着脸轻声婉拒了现在用这个'
      return null
    },
    injectPrompt(state) {
      const cyc = getCyclePhase(state.cycleDay)
      return cyc.feeling ? `- 林微身体体感：${cyc.feeling}` : ''
    },
  },

  // 子系统 4：服装子模块（跨天按场合过滤+权重抽选自动换装；仅注入当前双人服装，未穿款式 0 字隔离）
  {
    id: 'outfit',
    onDayChange(state, executed) {
      pickLinweiOutfit(state)
      executed.push(`👗 林微换上了今天的服装：${describeOutfit(state.outfit)}`)
    },
    beforeAction(action, target, state) {
      if (action === 'wear' && target.includes(':')) {
        const [slot, itemId] = target.split(':')
        const curId = state.outfit?.[slot]
        if (itemId === 'none') {
          if (curId === 'none') return '她现在已经没穿外套了'
          return null
        }
        if (curId === itemId) {
          const nm = (CLOTHING[slot] || []).find((c) => c.id === itemId)?.name || itemId
          return `她现在正穿着「${nm}」呢`
        }
        if (!getOwnedClothes(state).has(target)) return '林微还没有这件衣服（可以先去街区商店买给她）'
      }
      return null
    },
    injectPrompt(state) {
      return `- 林微当前服装：${describeOutfit(state.outfit)}（如需换装或脱外套可调用 change_outfit；男主不记录服装状态）。`
    },
  },

  // 子系统 5：剧情系统 · 剧情阶段控制（阶段人设 0 字隔离 + 全局阶段门槛拦截）
  {
    id: 'story-phase',
    beforeAction(action, target, state) {
      if (action === 'move' && SCENES[target] && state.stageIndex < SCENES[target].unlockStage) {
        return `尚未解锁「${SCENES[target].label}」（需达到【${PHASES[SCENES[target].unlockStage].title}】阶段）`
      }
      if (action === 'invite' && SCENES[target]) {
        const req = Math.max(1, SCENES[target].unlockStage)
        if (state.stageIndex < req) return `邀约去「${SCENES[target].label}」需达到【${PHASES[req].title}】阶段`
      }
      if (action === 'wear' && target.includes(':')) {
        const [slot, itemId] = target.split(':')
        const def = (CLOTHING[slot] || []).find((c) => c.id === itemId)
        if (def && state.stageIndex < def.unlockStage) return `「${def.name}」需达到【${PHASES[def.unlockStage].title}】阶段后解锁`
      }
      if (action === 'use' && ITEMS[target] && state.stageIndex < (ITEMS[target].unlockStage || 0)) {
        const def = ITEMS[target]
        return `现在送「${def.name}」还太唐突了（需达到【${PHASES[def.unlockStage].title}】阶段）`
      }
      if (action === 'pat' || action === 'hold_hand' || action === 'hug') {
        const req = action === 'pat' ? { phase: 0, aff: 10, label: '轻拍肩膀' } : action === 'hold_hand' ? { phase: 2, aff: 55, label: '牵起她的手' } : { phase: 3, aff: 80, label: '轻轻拥抱她' }
        if (state.stageIndex < req.phase || state.affection < req.aff) return `现在还太早了——「${req.label}」需要进入【${PHASES[req.phase].title}】且好感 ≥ ${req.aff}`
      }
      return null
    },
    injectPrompt(state) {
      const phase = getPhase(state)
      return `- 当前剧情阶段：【${phase.badge} · ${phase.title}】（好感 ${state.affection}/100）。${phase.personaSlice}`
    },
  },

  // 子系统 6：剧情系统 · 任务系统（硬任务自动检测 + 软任务达门槛后才挂载汇报工具 complete_quest）
  {
    id: 'story-quests',
    injectPrompt(state) {
      const readyLlm = getPendingLlmQuests(state).filter((q) => (state.affection ?? 0) >= (q.minAffection || 0) && (state.step ?? 0) >= (q.minStep || 0))
      if (!readyLlm.length) return ''
      const list = readyLlm.map((q) => `「${q.title}」(questId="${q.id}"，条件：${q.hint})`).join('；')
      return `- 🎯 可触发剧情任务：${list}。仅当玩家本轮真实发言已自然满足条件时，才调用 use_scene_tool({ tool: "complete_quest", params: { questId, summary } })；未满足时切勿强行凑剧情或提前汇报。`
    },
    getTools(state) {
      const readyLlm = getPendingLlmQuests(state).filter((q) => (state.affection ?? 0) >= (q.minAffection || 0) && (state.step ?? 0) >= (q.minStep || 0))
      if (!readyLlm.length) return []
      const questSpec = readyLlm.map((q) => `"${q.id}"(${q.title}；条件：${q.hint})`).join(' | ')
      return [{
        name: 'complete_quest',
        signature: `complete_quest({ questId: ${readyLlm.map((q) => `"${q.id}"`).join('|')}, summary: string })`,
        desc: `【任务系统汇报工具】仅当玩家本轮对话真实满足以下条件时才调用汇报：${questSpec}`,
        execute(params, next, executed, rejected) {
          const id = String(params?.questId || params?.taskId || '').trim()
          const quest = getPendingLlmQuests(next).find((q) => q.id === id)
          if (!quest) { rejected.push(`当前阶段没有待完成的剧情任务「${id}」`); return }
          if (quest.minAffection && next.affection < quest.minAffection) {
            rejected.push(`好感度尚未达到「${quest.title}」的门槛（需 ${quest.minAffection}，当前 ${next.affection}）`)
            return
          }
          if (quest.minStep && (next.step ?? 0) < quest.minStep) {
            rejected.push(`才刚认识没多久，还不到完成「${quest.title}」的时候`)
            return
          }
          const summary = String(params?.summary || quest.title).trim().slice(0, 80)
          next.completedTasks[quest.id] = { day: next.day, by: 'llm-report', summary }
          executed.push(`✅ 任务达成：「${quest.title}」（${summary}）`)
          addMemory(next, `达成剧情任务「${quest.title}」：${summary}`, ['剧情任务', getPhase(next).title])
        },
      }]
    },
  },

  // 子系统 7：物品与商店模块（在商店场景挂载 buy_item；平时 0 字隔离）
  {
    id: 'inventory',
    beforeAction(action, _target, state) {
      if (action === 'buy' && state.sceneId !== 'shop') return '需要先前往【街区商店】才能购买商品'
      return null
    },
    getTools(state) {
      if (state.sceneId !== 'shop') return []
      return [{
        name: 'buy_item',
        signature: `buy_item({ itemId: ${Object.keys(ITEMS).map((k) => `"${k}"`).join('|')} })`,
        desc: '在街区商店购买礼物、服装或私密用品（扣除现金并放入背包）',
        execute(params, next, executed, rejected) {
          const def = ITEMS[params?.itemId]
          if (!def) { rejected.push(`商店没有商品「${params?.itemId}」`); return }
          if (next.cash < def.price) { rejected.push(`现金不足（需 ${def.price}，当前 ${next.cash}）`); return }
          next.cash -= def.price
          const row = (next.inventory || []).find((i) => i.id === def.id)
          if (row) row.qty += 1
          else next.inventory.push({ id: def.id, qty: 1 })
          executed.push(`在街区商店购入「${def.name}」（现金 -${def.price}）`)
          advanceClock(next, 10, executed)
        },
      }]
    },
  },

  // 子系统 8：随身手机（面对面聊天时 0 字隔离；微信发消息时按需激活专属回复信道 reply_msg）
  {
    id: 'phone',
    injectPrompt() {
      return ''
    },
    getTools() {
      return [
        {
          name: 'like_moment', signature: 'like_moment({ momentId: string })', desc: '给一条朋友圈动态点赞（点赞林微好感 +3）',
          execute(params, next, executed, rejected) {
            const row = (next.phoneMoments || []).find((m) => m.id === params?.momentId)
            if (!row) { rejected.push('找不到该条朋友圈动态'); return }
            if (row.author === '我') { rejected.push('不用给自己点赞啦'); return }
            if (row.liked) { rejected.push('已经点过赞了'); return }
            row.liked = true
            row.likes = [...new Set([...(row.likes || []), '你'])]
            const author = row.author || '林微'
            if (author === '林微') {
              const aff = addAffection(next, 3)
              executed.push(`点赞了林微的朋友圈（${fmtAffTag(aff)}）`)
              addMemory(next, `点赞了林微的朋友圈：「${row.text.slice(0, 24)}」`, ['手机', '朋友圈'])
            } else {
              executed.push(`点赞了${author}的朋友圈`)
            }
          },
        },
      ]
    },
  },
]

// 总线聚合器：主引擎只需调用这 3 个纯函数即可自动驱动全部子系统
const getActiveDynamicTools = (state) => SUBSYSTEMS.flatMap((s) => s.getTools?.(state) || [])
const checkBeforeAction = (action, target, state) => {
  for (const s of SUBSYSTEMS) {
    const reason = s.beforeAction?.(action, target, state)
    if (reason) return reason
  }
  return null
}

function buildPromptDiff(state) {
  const prev = state.injectedSnapshots || {}
  const nextSnapshots = {}
  const blocks = []
  const sch = getLinweiSchedule(state)

  for (const s of SUBSYSTEMS) {
    const curText = String(s.injectPrompt?.(state) || '').trim()
    let sig = curText
    if (s.id === 'time-space') {
      const together = isTogether(state)
      sig = together
        ? `${state.day}|${getTimeSlotLabel(state.timeMinutes)}|together|${state.sceneId}`
        : `${state.day}|${getTimeSlotLabel(state.timeMinutes)}|away|${sch.sceneId}`
    } else if (s.id === 'story-phase') {
      sig = `${state.stageIndex}`
    }
    nextSnapshots[s.id] = curText ? sig : ''
    if (curText && sig !== prev[s.id]) {
      blocks.push(`[挂载 · ${s.id}]\n${curText}`)
    }
  }

  const sceneToolsBlock = getActiveDynamicTools(state).map((t) => `- ${t.signature}：${t.desc}`).join('\n')
  nextSnapshots.tools = sceneToolsBlock
  if (sceneToolsBlock && sceneToolsBlock !== prev.tools) {
    blocks.push(`[挂载 · 临时工具（通过 use_scene_tool 调用）]\n${sceneToolsBlock}`)
  }

  return { blocks, nextSnapshots }
}

// ============================================================================
// 4. 引擎主循环辅助（初始状态、时钟推进、阶段检测、动作分发）
// ============================================================================

function createInitialState() {
  const initAbs = 1 * 1440 + 720
  const initSchedule = generateDailySchedule(27)
  // 第 1 天上午开局固定在画架旁，方便自然开场
  initSchedule[1] = { start: 570, end: 810, range: '09:30–13:30', sceneId: 'easel', activity: '在客厅画架旁赶插画商稿' }
  return {
    step: 0, day: 1, timeMinutes: 720, lastTimeNotifyAbs: initAbs, lastTimeSlot: '午后',
    stageIndex: 0, sceneId: 'easel', linweiSceneId: 'easel', visitedScenes: { easel: true, living: true },
    togetherUntil: 0, togetherSceneId: '', stayReason: '', customSchedules: [], dailySchedule: initSchedule,
    toiletUntil: 0, nextToiletAbs: nextRandomToiletAbs(initAbs), phoneOpen: false,
    affection: 15, cash: 240, mood: 'polite', cycleDay: 27,
    outfit: { outer: 'cardigan', top: 'tee', inner: 'cotton', acc: 'socks' },
    ownedClothes: ['outer:cardigan', 'outer:none', 'top:tee', 'top:knit', 'inner:cotton', 'acc:socks', 'acc:slippers'],
    completedTasks: {},
    interactionLog: {},
    inventory: [{ id: 'tea', qty: 2 }],
    phoneMessages: [{ id: 'm-0', from: '林微', to: '你', time: '14:52', text: '我刚把行李收拾得差不多了，以后合租请多关照。' }],
    unreadPhoneMessages: [],
    phoneMoments: [
      { id: 'mom-0', author: '林微', tag: '室友', unlockStage: 0, time: '今天 14:10', text: '搬进新公寓啦，客厅午后的阳光刚好洒在沙发上，希望新室友好相处～', liked: false, likes: ['苏晴'], comments: [{ from: '苏晴', text: '新画室采光好棒！改天去蹭茶喝' }] },
      { id: 'mom-f1', author: '阿泽', tag: '死党/同事', unlockStage: 0, time: '今天 11:30', text: '需求又改第三版了……下班谁陪我去吃烧烤，在线等一个救命恩人。', liked: false, likes: [], comments: [] },
      { id: 'mom-f2', author: '老陈', tag: '街角咖啡馆', unlockStage: 0, time: '今天 09:45', text: '新烘了一批耶加雪菲手冲豆，柑橘尾调很干净，午后靠窗位留着呢。', liked: false, likes: ['林微'], comments: [] },
      { id: 'mom-1', author: '林微', tag: '室友', unlockStage: 1, time: '昨天 19:20', text: '原来有人一起在客厅喝热茶聊天，赶稿也没那么孤单了。', liked: false, likes: ['苏晴'], comments: [] },
      { id: 'mom-2', author: '林微', tag: '室友', unlockStage: 2, time: '昨晚 22:05', text: '今天风很温柔，心跳好像比平时快了一点点。', liked: false, likes: [], comments: [] },
      { id: 'mom-3', author: '林微', tag: '室友', unlockStage: 3, time: '刚刚', text: '以后每天回家都有你在，真好。', liked: false, likes: ['苏晴'], comments: [] },
    ],
    memories: [{ day: 1, text: '第 1 天正午刚搬进合租公寓，林微正在客厅整理插画工具，两人初见还有些拘谨。', tags: ['开局', '合租'] }],
    currentAction: '林微正站在画架旁收拢画笔，略显客气地朝你点点头。',
    choices: [], pendingForAgent: [], lastAnchorKey: '', lastChoiceStep: -1, injectedSnapshots: {},
    history: [{
      id: 'init', step: 0, kind: 'system', playerText: '第 1 天 12:00 · 陌生合租（阶段 1/4）',
      narration: '正午的阳光洒在客厅沙发上，刚搬来合租的插画师林微正站在画架旁收拢画笔，礼貌地朝你点点头。',
      speeches: [{ actor: 'linwei', name: '林微', mood: 'polite', text: '你好呀，刚才听见开门声，我还以为快递到了。我上午一般在客厅画稿，下午一点半后会去街角咖啡馆写生——以后合租有什么作息习惯，我们可以先对一下？' }],
      executed: [], rejected: [], usedAi: false,
    }],
  }
}

function advanceClock(next, mins, executed) {
  const delta = Math.max(0, Math.round(Number(mins) || 0))
  if (!delta) return
  const prevSlot = next.lastTimeSlot || getTimeSlotLabel(next.timeMinutes ?? 720)
  const total = (next.timeMinutes ?? 720) + delta
  let crossedDay = false
  if (total >= 1440) {
    next.day += 1
    next.timeMinutes = total % 1440
    crossedDay = true
    for (const s of SUBSYSTEMS) s.onDayChange?.(next, executed)
  } else {
    next.timeMinutes = total
  }
  const nowAbs = getAbsMinutes(next)
  // 随机上厕所生理事件（在家且清醒时触发 8 分钟）
  if (!crossedDay && next.nextToiletAbs && nowAbs >= next.nextToiletAbs && (!next.toiletUntil || nowAbs >= next.toiletUntil)) {
    const curSlot = getPlannedScheduleSlot(next)
    if (!curSlot.sleeping && SCENES[curSlot.sceneId]?.area === 'home') {
      next.toiletUntil = nowAbs + 8
      next.nextToiletAbs = nextRandomToiletAbs(nowAbs + 8)
      executed.push('🚽 林微起身去了一趟洗手间（约 8 分钟）')
    } else {
      next.nextToiletAbs = nextRandomToiletAbs(nowAbs)
    }
  }
  const nowSlot = getTimeSlotLabel(next.timeMinutes)
  const lastAbs = next.lastTimeNotifyAbs ?? nowAbs
  if (crossedDay || nowSlot !== prevSlot || nowAbs - lastAbs >= 30) {
    executed.push(`🕒 时间来到第 ${next.day} 天 ${formatClock(next.timeMinutes)}`)
    next.lastTimeNotifyAbs = nowAbs
    next.lastTimeSlot = nowSlot
  }
}

function evaluateStoryProgress(next, executed) {
  let progressed = true
  while (progressed) {
    progressed = false
    const quests = getPhaseQuests(next)
    if (!quests.length) break
    for (const q of quests) {
      if (q.type === 'auto' && !next.completedTasks[q.id] && q.check(next)) {
        next.completedTasks[q.id] = { day: next.day, by: 'program' }
        executed.push(`🎯 自动达成任务：「${q.title}」`)
      }
    }
    if (quests.every((q) => Boolean(next.completedTasks[q.id])) && next.stageIndex < PHASES.length - 1) {
      next.stageIndex += 1
      const nextPhase = getPhase(next)
      executed.push(`✨ 关系跃迁：进入【${nextPhase.badge} · ${nextPhase.title}】！${nextPhase.unlockHint}`)
      addMemory(next, `两人的关系正式进入「${nextPhase.title}」阶段。`, ['阶段跃迁', nextPhase.title])
      progressed = true
    }
  }
}

const SOCIAL_INTERACTIONS = {
  pat: {
    label: '轻拍肩膀', gain: 3, cooldown: 60, dailyCap: 2,
    repeatNote: '刚轻拍过她的肩膀，她轻轻笑了笑（短时间内重复不再加好感）',
    annoyNote: '你一直不停地拍她肩膀，林微有些无奈地侧身躲开（好感 -2）',
  },
  hold_hand: {
    label: '牵起她的手', gain: 6, cooldown: 60, dailyCap: 2,
    repeatNote: '你们刚才已经牵过手了，她轻轻回握了一下（短时间内重复不再加好感）',
    annoyNote: '你反复拉扯她的手，林微皱了皱眉抽回手（好感 -2）',
  },
  hug: {
    label: '轻轻拥抱她', gain: 8, cooldown: 90, dailyCap: 2,
    repeatNote: '刚抱过不久，她轻拍了拍你的背（短时间内重复不再加好感）',
    annoyNote: '你一直黏着抱个不停，林微有点吃不消地推开了你（好感 -2）',
  },
}

function consumeDailyActivityGain(next, key, gain, dailyCap = 1) {
  const log = next.interactionLog || {}
  const prev = log[key]
  const count = prev && prev.day === next.day ? (prev.dailyEffective || 0) : 0
  if (count >= dailyCap) return 0
  next.interactionLog = { ...log, [key]: { day: next.day, lastAbs: getAbsMinutes(next), streak: 1, dailyEffective: count + 1 } }
  return gain
}

function applySocialInteraction(next, actKey, executed) {
  const cfg = SOCIAL_INTERACTIONS[actKey]
  const nowAbs = getAbsMinutes(next)
  const log = next.interactionLog || {}
  const prev = log[actKey]
  let dailyEffective = prev && prev.day === next.day ? (prev.dailyEffective || 0) : 0
  const withinCooldown = Boolean(prev && (nowAbs - (prev.lastAbs ?? -9999)) < cfg.cooldown)
  let streak = withinCooldown ? (prev.streak || 1) + 1 : 1

  if (withinCooldown) {
    if (streak >= 3) {
      next.affection = clamp(next.affection - 2, 0, 100)
      next.mood = 'annoyed'
      next.currentAction = cfg.annoyNote
      executed.push(cfg.annoyNote)
    } else {
      next.currentAction = cfg.repeatNote
      executed.push(cfg.repeatNote)
    }
  } else if (dailyEffective >= cfg.dailyCap) {
    next.currentAction = `${cfg.label}（今日同类互动好感已达上限）`
    executed.push(`${cfg.label}（今日同类互动好感已达上限）`)
  } else {
    dailyEffective += 1
    const aff = addAffection(next, cfg.gain)
    next.currentAction = `${cfg.label}（${fmtAffTag(aff)}）`
    executed.push(`${cfg.label}（${fmtAffTag(aff)}）`)
  }

  advanceClock(next, 5, executed)
  next.interactionLog = { ...log, [actKey]: { day: next.day, lastAbs: getAbsMinutes(next), streak, dailyEffective } }
}

function dispatchAction(prevState, action, target, detail = '', actor = 'player') {
  const next = structuredClone(prevState)
  const executed = [], rejected = []
  const actKey = String(action || '').trim()
  const tgt = String(target || '').trim()

  // 统一跨子系统前置拦截
  const blockReason = checkBeforeAction(actKey, tgt, next)
  if (blockReason) { rejected.push(blockReason); return { state: next, executed, rejected, mode: 'rule' } }

  if (actKey === 'move' && SCENES[tgt]) {
    const dest = SCENES[tgt]
    if (actor === 'linwei') {
      const fromId = next.linweiSceneId || getPlannedScheduleSlot(next).sceneId
      const mins = getTravelMinutes(fromId, dest.id)
      next.linweiSceneId = dest.id
      if (mins > 0) advanceClock(next, mins, executed)
      if (dest.id === next.sceneId) {
        next.togetherSceneId = dest.id
        next.togetherUntil = Math.max(next.togetherUntil || 0, getAbsMinutes(next) + 45)
        next.stayReason = `来到【${dest.label}】找你`
        if (dest.id === 'cafe') next.visitedScenes = { ...(next.visitedScenes || {}), cafeTogether: true }
      } else {
        next.togetherUntil = 0
        next.togetherSceneId = ''
        next.stayReason = ''
      }
      next.currentAction = `林微前往【${dest.label}】`
      executed.push(`林微前往「${dest.label}」${mins > 0 ? `（耗时 ${mins} 分）` : ''}`)
      evaluateStoryProgress(next, executed)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    if (actor === 'both') {
      const mins = getTravelMinutes(prevState.sceneId, dest.id)
      next.sceneId = dest.id
      next.linweiSceneId = dest.id
      if (mins > 0) advanceClock(next, mins, executed)
      next.togetherSceneId = dest.id
      next.togetherUntil = getAbsMinutes(next) + 90
      next.stayReason = `正和你在【${dest.label}】同行`
      next.visitedScenes = { ...(next.visitedScenes || {}), [dest.id]: true, ...(dest.id === 'cafe' ? { cafeTogether: true } : {}) }
      const costTag = mins > 0 ? `，耗时 ${mins} 分` : ''
      next.currentAction = `你和林微一起来到【${dest.label}】`
      executed.push(`你和林微一起前往「${dest.label}」${costTag ? `（${costTag.slice(1)}）` : ''}`)
      evaluateStoryProgress(next, executed)
      return { state: next, executed, rejected, mode: 'rule' }
    }
    const mins = getTravelMinutes(prevState.sceneId, dest.id)
    next.sceneId = dest.id
    next.phoneOpen = false
    if (mins > 0) advanceClock(next, mins, executed)
    const planned = getPlannedScheduleSlot(next)
    if (next.togetherUntil <= getAbsMinutes(next) && next.linweiSceneId !== dest.id) next.linweiSceneId = planned.sceneId
    const sch = getLinweiSchedule(next)
    const met = !sch.sleeping && sch.sceneId === dest.id
    next.visitedScenes = { ...(next.visitedScenes || {}), [dest.id]: true, ...(dest.id === 'cafe' && met ? { cafeTogether: true } : {}) }
    const costTag = mins > 0 ? `，耗时 ${mins} 分` : ''
    next.currentAction = met ? `你来到【${dest.label}】（遇见林微：${sch.activity}）` : `你独自来到【${dest.label}】（林微此刻在【${SCENES[sch.sceneId]?.label}】）`
    executed.push(met ? `你前往「${dest.label}」（遇见林微${costTag}）` : `你独自前往「${dest.label}」（林微在「${SCENES[sch.sceneId]?.label}」${costTag}）`)
    evaluateStoryProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'invite' && SCENES[tgt]) {
    const dest = SCENES[tgt]
    const mins = Math.max(10, getTravelMinutes(prevState.sceneId, dest.id))
    next.sceneId = dest.id
    next.linweiSceneId = dest.id
    next.phoneOpen = false
    advanceClock(next, mins, executed)
    next.togetherSceneId = dest.id
    next.togetherUntil = getAbsMinutes(next) + 120
    next.stayReason = `正陪你在【${dest.label}】约会`
    next.visitedScenes = { ...(next.visitedScenes || {}), [dest.id]: true, ...(dest.id === 'cafe' ? { cafeTogether: true } : {}) }
    const aff = addAffection(next, 4)
    next.currentAction = `林微答应了你的邀约，一起来到【${dest.label}】`
    executed.push(`邀约林微同去「${dest.label}」（${fmtAffTag(aff)}，同行 2 小时）`)
    evaluateStoryProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'use' && ITEMS[tgt]) {
    const row = (next.inventory || []).find((i) => i.id === tgt)
    if (!row || row.qty <= 0) { rejected.push(`背包里没有「${ITEMS[tgt].name}」`); return { state: next, executed, rejected, mode: 'rule' } }
    row.qty -= 1
    if (row.qty <= 0) next.inventory = next.inventory.filter((i) => i.id !== tgt)
    const msg = ITEMS[tgt].apply(next)
    next.currentAction = msg
    executed.push(msg)
    advanceClock(next, 10, executed)
    evaluateStoryProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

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

  if (actKey === 'wear' && tgt.includes(':')) {
    const [slot, itemId] = tgt.split(':')
    const def = (CLOTHING[slot] || []).find((c) => c.id === itemId)
    if (!def) { rejected.push('没有这件服装'); return { state: next, executed, rejected, mode: 'rule' } }
    next.outfit = { ...(next.outfit || { outer: 'cardigan', top: 'tee', acc: 'socks' }), [slot]: itemId }
    next.currentAction = itemId === 'none' ? '她把外套脱下叠好搭在沙发扶手上' : `林微换上了「${def.name}」`
    executed.push(itemId === 'none' ? '脱下外套' : `林微换上「${def.name}」`)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'pat' || actKey === 'hold_hand' || actKey === 'hug') {
    applySocialInteraction(next, actKey, executed)
    evaluateStoryProgress(next, executed)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'work') {
    if (next.sceneId !== 'office') {
      next.sceneId = 'office'
      next.phoneOpen = false
    }
    next.cash += 120
    advanceClock(next, 120, executed)
    if (next.togetherUntil <= getAbsMinutes(next)) next.linweiSceneId = getPlannedScheduleSlot(next).sceneId
    next.currentAction = '在公司埋头打工 2 小时，领到 120 元薪水'
    executed.push('在公司打工 2 小时，现金 +120')
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'toggle_phone') {
    next.phoneOpen = !next.phoneOpen
    executed.push(next.phoneOpen ? '打开手机' : '锁屏收起手机')
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'wait' || actKey === 'wait_until') {
    const nowAbs = getAbsMinutes(next)
    const upcomingCustom = (next.customSchedules || [])
      .map((c) => ({ ...c, abs: c.day * 1440 + c.timeMinutes }))
      .filter((c) => c.abs > nowAbs)
      .sort((a, b) => a.abs - b.abs)

    if (actKey === 'wait_until') {
      const targetAppt = upcomingCustom.find((c) => c.id === tgt) || upcomingCustom[0]
      if (!targetAppt || targetAppt.day !== next.day) {
        rejected.push('今天没有尚未到点的约定日程')
        return { state: next, executed, rejected, mode: 'rule' }
      }
      const delta = targetAppt.abs - nowAbs
      advanceClock(next, delta, executed)
      if (next.togetherUntil <= getAbsMinutes(next) && next.linweiSceneId !== next.sceneId) {
        next.linweiSceneId = getPlannedScheduleSlot(next).sceneId
      }
      const hhmm = fmtHM(targetAppt.timeMinutes)
      const label = SCENES[targetAppt.sceneId]?.label || targetAppt.sceneId
      next.currentAction = `等到约定时间 ${hhmm}（${label} · ${targetAppt.title}）`
      executed.push(`⏰ 准时等到约定时间 ${hhmm}（${label} · ${targetAppt.title}，等待 ${delta} 分）`)
      return { state: next, executed, rejected, mode: 'rule' }
    }

    // 常规发呆（+30分）：遇到约定日程到点或林微刚出洗手间时自动截断，避免跳过关键时间点
    let delta = 30
    let stopReason = ''
    const nextAppt = upcomingCustom[0]
    if (nextAppt && nextAppt.abs - nowAbs < delta) {
      delta = nextAppt.abs - nowAbs
      const hhmm = fmtHM(nextAppt.timeMinutes)
      const label = SCENES[nextAppt.sceneId]?.label || nextAppt.sceneId
      stopReason = `⏰ 已到约定时间 ${hhmm}（${label} · ${nextAppt.title}），自动停止发呆（经过 ${delta} 分）`
    }
    if (next.toiletUntil && next.toiletUntil > nowAbs && (next.toiletUntil - nowAbs) < delta) {
      delta = next.toiletUntil - nowAbs
      stopReason = `🚽 等到林微从洗手间出来（经过 ${delta} 分）`
    }
    advanceClock(next, delta, executed)
    if (next.togetherUntil <= getAbsMinutes(next) && next.linweiSceneId !== next.sceneId) {
      next.linweiSceneId = getPlannedScheduleSlot(next).sceneId
    }
    next.currentAction = stopReason || `你静静发了 ${delta} 分钟呆，看着窗外光线慢慢变化`
    executed.push(stopReason || `发呆了 ${delta} 分钟`)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'solo_act') {
    const SOLO_ACTS = {
      relax_sofa: { scene: 'living', mins: 30, cost: 0, text: '窝在客厅沙发看了会儿书、刷了会儿剧（+30 分）' },
      cook_meal: { scene: 'kitchen', mins: 25, cost: 0, text: '在厨房给自己做了顿热乎简餐（+25 分）' },
      shower: { scene: 'bathroom', mins: 20, cost: 0, text: '在浴室舒舒服服洗了个热水澡（+20 分）' },
      use_toilet: { scene: 'toilet', mins: 5, cost: 0, text: '去了趟洗手间（+5 分）' },
      solo_coffee: { scene: 'cafe', mins: 30, cost: 15, text: '在街角咖啡馆独自点了杯手冲慢慢喝（现金 -15，+30 分）' },
    }
    const cfg = SOLO_ACTS[tgt]
    if (!cfg) { rejected.push('未知的自主行动'); return { state: next, executed, rejected, mode: 'rule' } }
    if (next.sceneId !== cfg.scene) { rejected.push(`该行动只能在「${SCENES[cfg.scene]?.label}」进行`); return { state: next, executed, rejected, mode: 'rule' } }
    if (cfg.cost > 0 && next.cash < cfg.cost) { rejected.push(`现金不足（需要 ${cfg.cost}，当前 ${next.cash}）`); return { state: next, executed, rejected, mode: 'rule' } }
    if (cfg.cost > 0) next.cash -= cfg.cost
    advanceClock(next, cfg.mins, executed)
    if (next.togetherUntil <= getAbsMinutes(next) && next.linweiSceneId !== next.sceneId) {
      next.linweiSceneId = getPlannedScheduleSlot(next).sceneId
    }
    next.currentAction = cfg.text
    executed.push(cfg.text)
    return { state: next, executed, rejected, mode: 'rule' }
  }

  if (actKey === 'sleep') {
    const cur = next.timeMinutes ?? 720
    const delta = cur < 540 ? 540 - cur : 1440 - cur + 540
    next.sceneId = 'my_room'
    next.togetherUntil = 0
    next.togetherSceneId = ''
    next.stayReason = ''
    executed.push('回卧室睡到明早 09:00')
    advanceClock(next, delta, executed)
    next.linweiSceneId = getPlannedScheduleSlot(next).sceneId
    return { state: next, executed, rejected, mode: 'rule' }
  }

  // 开放双轨兜底：自由动作不拦截
  const summary = String(detail || '').trim() || `${actor === 'linwei' ? '林微' : '你'}${actKey}${tgt ? `（${tgt}）` : ''}`
  next.currentAction = summary
  executed.push(`自由行动：${summary}`)
  addMemory(next, summary, ['自由行动'])
  return { state: next, executed, rejected, mode: 'freeform' }
}

// ============================================================================
// 5. 底层常驻演出 Agent（7 基础工具 + 1 场景壳 = 8 工具，贴合宿主上限）与三路径 gameMode
// ============================================================================

const DIRECTOR_SYSTEM = [
  '你是《同居女友》的女主角「林微」（24 岁自由插画师，温柔细腻、真实有分寸感），同时负责以轻小说叙事风格写出本轮的现场画面与她的回应。',
  '男主角（玩家）名叫「陈言」，是刚搬来与你合租的新室友。写日程标题、台词或叙事时请自然称呼他「陈言」或「你」，不要把林微自己写成约会对象。',
  '游戏的时间、日程、好感、金钱、生理周期与阶段解锁全部由程序模拟，你不要自己算数字；严格按当前关系阶段把握分寸感，不要跨阶段越界。',
  '【核心输出原则】',
  '- 面对面场景：直接输出自然叙事正文（融合神态、细微动作与林微的对话，60~180 字），无需调用任何“说话/拍拍/牵手/拥抱”工具。',
  '- 工具只用来做「改变程序硬状态」或「跨信道发微信」的操作：',
  '1. move_to({ actor?: "linwei"|"both", sceneId })：换地点（默认 actor="linwei" 只移动林微；仅当陈言明确同意同行时用 actor="both"）。',
  '2. change_outfit({ slot: "outer"|"top"|"inner"|"acc", itemId })：林微穿脱/换装（脱外套传 slot="outer", itemId="none"；男主陈言不记录服装，仅在正文描写）。',
  '3. use_item({ itemId })：仅在对话中真正消耗背包物品送给林微时调用。',
  '4. feel({ affectionDelta, mood?, reason })：自主调整对陈言的好感度（-8~+8）与当前心情状态。',
  '5. phone_reply({ content, emoji?, mood? })：随身手机微信发/回消息（跨信道进入右侧手机屏，可自然带 emoji，可连发 1~2 条短微信）。',
  '6. plan_schedule({ dayOffset, time, sceneId, title })：两人在对话中约好某天某时去某地时调用，写入日程表并在到点时自动覆写默认日常。',
  '7. recall({ query })：需要回忆往事时按需检索程序记忆库。',
  '8. use_scene_tool({ tool, params })：仅用于调用临时挂载的场景工具、到点日程决策（decide_schedule）与阶段任务汇报（complete_quest）。',
].join('\n')

const CHOICE_ADVISOR_SYSTEM = [
  '你是《同居女友》任务系统的衍生行动顾问 Agent（独立于林微演出 Agent）。男主角名叫「陈言」，女主角名叫「林微」。',
  '你的职责：根据当前剧情阶段、未完成任务、当下时空状态与最近对话，为玩家生成 3 条高质量的下一步候选项。',
  '候选项不限于纯文字，可以直接包含合法的程序工具调用（移动、邀约、送礼、互动、场景专属工具）！',
  '【输出规则】',
  '1. 只调用一次 submit_choices({ choices })，提交 3 条候选项，不要输出多余正文。',
  '2. 每条候选项必须符合以下三种之一：',
  '   - kind="action"：直接触发程序动作（label 简短按钮名 + action + target，必须严格从【可执行程序动作白名单】选择）',
  '   - kind="scene_tool"：直接触发当前场景工具（label 简短按钮名 + sceneTool，必须严格从【可用场景工具白名单】选择）',
  '   - kind="chat"：玩家对话/自由行动话术（label 简短标题 + text 填入输入框的 12~40 字自然话术）',
  '3. 可选填写 questHint（对应的未完成任务名，帮助玩家一眼看出该选项推进哪条任务）。',
  '4. 组合策略：优先紧扣未完成任务；若白名单有合适项，至少给出 1 条 action/scene_tool 可执行项 + 1~2 条推进剧情/对话任务的 chat 项。',
].join('\n')

function getValidChoiceActions(state) {
  const list = []
  const sch = getLinweiSchedule(state)
  const together = isTogether(state)
  const log = state.interactionLog || {}
  const nowAbs = getAbsMinutes(state)

  // 1. 若未同处一室且林微所在地点合法，优先推荐过去找她
  if (!together && sch.sceneId && SCENES[sch.sceneId] && !checkBeforeAction('move', sch.sceneId, state)) {
    list.push({ action: 'move', target: sch.sceneId, desc: `前往「${SCENES[sch.sceneId].label}」找林微（${sch.activity}）` })
  }
  // 2. 常用任务/功能地点移动（商店、咖啡馆、公司）
  for (const id of ['cafe', 'shop', 'office', 'living', 'easel']) {
    if (id === state.sceneId || id === sch.sceneId) continue
    if (SCENES[id] && !checkBeforeAction('move', id, state)) {
      list.push({ action: 'move', target: id, desc: `前往「${SCENES[id].label}」` })
    }
  }
  // 3. 邀约外出（仅在同处一室且未处于目标地点、未被阶段/生理期拦截时）
  for (const id of ['cafe', 'park', 'love_hotel']) {
    if (id === state.sceneId) continue
    if (!checkBeforeAction('invite', id, state)) {
      list.push({ action: 'invite', target: id, desc: `邀林微同去「${SCENES[id].label}」（同行 2 小时，好感 +4）` })
    }
  }
  // 4. 背包礼物赠送（同处一室且未被拦截）
  if (together) {
    for (const row of (state.inventory || [])) {
      if (row.qty > 0 && ITEMS[row.id] && !checkBeforeAction('use', row.id, state)) {
        list.push({ action: 'use', target: row.id, desc: `送出背包里的「${ITEMS[row.id].name}」` })
      }
    }
    // 5. 肢体互动（不在冷却且未达今日上限）
    for (const act of ['pat', 'hold_hand', 'hug']) {
      if (checkBeforeAction(act, '', state)) continue
      const cfg = SOCIAL_INTERACTIONS[act]
      const prev = log[act]
      const daily = prev && prev.day === state.day ? (prev.dailyEffective || 0) : 0
      const inCd = prev && (nowAbs - (prev.lastAbs ?? -9999)) < cfg.cooldown
      if (!inCd && daily < cfg.dailyCap) {
        list.push({ action: act, target: '', desc: `${cfg.label}（好感 +${cfg.gain}）` })
      }
    }
  }
  return list
}

function getValidChoiceSceneTools(state) {
  const together = isTogether(state)
  if (!together) return []
  const log = state.interactionLog || {}
  const list = []
  const sceneToolIds = new Set(['sketch_together', 'brew_tea', 'order_coffee', 'ride_wheel', 'hotel_checkin'])
  for (const t of getActiveDynamicTools(state)) {
    if (!sceneToolIds.has(t.name)) continue
    if ((t.name === 'sketch_together' || t.name === 'brew_tea') && log[t.name]?.day === state.day && (log[t.name]?.dailyEffective || 0) >= 1) continue
    if (t.name === 'order_coffee' && state.cash < 40) continue
    if (t.name === 'ride_wheel' && state.cash < 50) continue
    if (t.name === 'hotel_checkin' && state.cash < 180) continue
    list.push({ sceneTool: t.name, desc: t.desc })
  }
  return list
}

function buildChoiceAdvisorTurn(state) {
  const phase = getPhase(state)
  const quests = getPhaseQuests(state)
  const pendingQuests = quests.filter((q) => !state.completedTasks?.[q.id])
  const sch = getLinweiSchedule(state)
  const together = isTogether(state)
  const cyc = getCyclePhase(state.cycleDay)
  const validActions = getValidChoiceActions(state)
  const validTools = getValidChoiceSceneTools(state)

  // 持久化增量 prompt：只写入自上次生成候选项以来的「玩家实际选择 + 最新进展」
  const sinceStep = Number.isFinite(state.lastChoiceStep) ? state.lastChoiceStep : -1
  const deltaEntries = (state.history || [])
    .filter((h) => (h.step ?? 0) > sinceStep)
    .slice(-8)
    .map((h) => {
      if (h.step === 0) {
        const sp = (h.speeches || []).map((s) => `${s.name}：「${s.text.slice(0, 60)}」`).join(' ')
        return `- [开局] ${sp || h.narration || ''}`
      }
      if (h.kind === 'ui-action') {
        const ex = (h.executed || []).join('；')
        const rj = (h.rejected || []).join('；')
        return `- [玩家行动] ${h.playerText}${ex ? ` → ${ex}` : ''}${rj ? `（受阻：${rj}）` : ''}`
      }
      const sp = (h.speeches || []).map((s) => `${s.name}：「${s.text.slice(0, 60)}」`).join(' ') || String(h.narration || '').slice(0, 80)
      const ex = (h.executed || []).join('；')
      return `- [玩家对话] 「${String(h.playerText || '').slice(0, 50)}」${sp ? ` → ${sp}` : ''}${ex ? `（进展：${ex}）` : ''}`
    })
    .filter(Boolean)

  const anchor = `[第 ${state.day} 天 ${formatClock(state.timeMinutes)} · ${(SCENES[state.sceneId] || SCENES.living).label} · ${phase.title} · 好感 ${state.affection}/100]`
  const prompt = [
    anchor,
    ...(deltaEntries.length
      ? ['【自上次以来的实际选择与最新进展】', ...deltaEntries]
      : ['（玩家尚未执行新操作，请求换一批不同思路的候选项，请避开刚才刚给过的重复项）']),
    '请结合上述进展与末尾最新状态/白名单，调用 submit_choices 提交 3 条候选项。',
  ].join('\n')

  // 瞬时 context（阅后即焚，不留在历史里膨胀）：当前任务清单 + 实时状态 + 实时白名单
  const context = [
    '【实时状态与动作白名单（仅本轮有效，阅后即焚）】',
    `当前阶段：${phase.badge} · ${phase.title}（好感 ${state.affection}/100，现金 ${state.cash}）`,
    `位置与状态：玩家在「${(SCENES[state.sceneId] || SCENES.living).label}」，林微在「${(SCENES[sch.sceneId] || SCENES.living).label}」（${together ? '同处一室' : '未在一起'}，${sch.activity}）${cyc.feeling ? `；${cyc.feeling}` : ''}`,
    '未完成任务（重点引导）：',
    ...(pendingQuests.length
      ? pendingQuests.map((q) => `- [${q.type === 'auto' ? '程序/行为任务' : '对话剧情任务'}] ${q.title}${q.hint ? `（${q.hint}）` : ''}`)
      : ['- 当前阶段任务已全部完成，可自由推进日常互动']),
    '可执行程序动作白名单（kind="action"）：',
    ...(validActions.length ? validActions.map((a) => `- action="${a.action}", target="${a.target}"：${a.desc}`) : ['- 当前无推荐程序动作']),
    '可用场景工具白名单（kind="scene_tool"）：',
    ...(validTools.length ? validTools.map((t) => `- sceneTool="${t.sceneTool}"：${t.desc}`) : ['- 当前场景无可用专属工具']),
  ].join('\n')

  return { prompt, context }
}

function sanitizeChoice(raw, state, validActions, validTools) {
  if (typeof raw === 'string') {
    const text = raw.trim()
    return text ? { kind: 'chat', label: text.slice(0, 24), text } : null
  }
  if (!raw || typeof raw !== 'object') return null
  const kind = raw.kind === 'action' || raw.kind === 'scene_tool' ? raw.kind : 'chat'
  const questHint = String(raw.questHint || '').trim().slice(0, 24)
  if (kind === 'scene_tool') {
    const toolId = String(raw.sceneTool || '').trim()
    const ok = validTools.find((t) => t.sceneTool === toolId)
    if (!ok) return null
    const label = String(raw.label || ok.desc).trim().slice(0, 28)
    return { kind: 'scene_tool', label, sceneTool: toolId, ...(questHint ? { questHint } : {}) }
  }
  if (kind === 'action') {
    const action = String(raw.action || '').trim()
    const target = String(raw.target || '').trim()
    const ok = validActions.find((a) => a.action === action && a.target === target)
    if (!ok) return null
    const label = String(raw.label || ok.desc).trim().slice(0, 28)
    return { kind: 'action', label, action, target, ...(questHint ? { questHint } : {}) }
  }
  const text = String(raw.text || raw.label || '').trim().slice(0, 80)
  if (!text) return null
  const label = String(raw.label || text).trim().slice(0, 28)
  return { kind: 'chat', label, text, ...(questHint ? { questHint } : {}) }
}

function buildFallbackChoices(state) {
  const validActions = getValidChoiceActions(state)
  const validTools = getValidChoiceSceneTools(state)
  const pendingLlm = getPendingLlmQuests(state)
  const out = []
  if (validTools[0]) out.push({ kind: 'scene_tool', label: validTools[0].desc.split('（')[0], sceneTool: validTools[0].sceneTool })
  else if (validActions[0]) out.push({ kind: 'action', label: validActions[0].desc.split('（')[0], action: validActions[0].action, target: validActions[0].target })
  if (pendingLlm[0]) out.push({ kind: 'chat', label: pendingLlm[0].title, text: `对了，${pendingLlm[0].hint || pendingLlm[0].title}，可以跟我聊聊吗？`, questHint: pendingLlm[0].title })
  if (out.length < 3) out.push({ kind: 'chat', label: '顺着话题和她多聊几句', text: '今天状态怎么样？画稿进展还顺利吗？' })
  if (out.length < 3) out.push({ kind: 'chat', label: '关心她要不要休息一会儿', text: '忙了这么久，要不要歇一会儿喝杯热茶？' })
  return out.slice(0, 3)
}

const MOMENT_FRIENDS = {
  林微: { tag: '室友' },
  阿泽: { tag: '死党/同事' },
  苏晴: { tag: '画友/闺蜜' },
  老陈: { tag: '街角咖啡馆' },
}

const MOMENTS_SIM_SYSTEM = [
  '你是《同居女友》手机朋友圈生态的一次性轻量生成器。',
  '好友圈固定角色：',
  '- 陈言（男主角/玩家本人，林微的新合租室友）',
  '- 林微（24岁自由插画师，陈言的合租室友，温柔细腻，发言严格符合当前关系阶段）',
  '- 阿泽（陈言的大学死党/同事，爱吐槽加班与夜宵，嘴贫但热心）',
  '- 苏晴（林微的插画圈闺蜜，爱看展、嗑糖、逛咖啡馆）',
  '- 老陈（街角咖啡馆主理人，佛系观察往来客人，偶尔晒手冲与甜点）',
  '【任务要求】',
  '1. 只调用一次 submit_moments({ posts?, reactions? })，不要输出多余正文。',
  '2. posts：结合最近正文剧情与世界状态，生成 1~2 条贴合当下生活气息的新朋友圈（优先让阿泽/苏晴/老陈发，也可让林微发 1 条含蓄呼应最近事件的动态，每条 15~55 字）。',
  '3. reactions（仅当玩家刚发了朋友圈时填写）：为玩家这条朋友圈生成 1~3 条真实的点赞/短评（每条评论 6~26 字），符合各自人设与当前关系阶段。',
].join('\n')

function buildMomentsSimPrompt(state, playerPostText = '') {
  const phase = getPhase(state)
  const recentEvents = (state.history || [])
    .slice(-6)
    .map((h) => {
      if (h.kind === 'ui-action') return `- [行动] ${h.playerText}${(h.executed || []).length ? `（${h.executed.join('；')}）` : ''}`
      const sp = (h.speeches || []).map((s) => `${s.name}：「${s.text.slice(0, 50)}」`).join(' ') || String(h.narration || '').slice(0, 70)
      return `- [对话] 玩家：「${String(h.playerText || '').slice(0, 40)}」 ${sp}`
    })
    .filter(Boolean)
  const existingTexts = (state.phoneMoments || []).slice(0, 5).map((m) => `- ${m.author || '林微'}：${m.text.slice(0, 36)}`)
  return [
    `【当前时间与关系】第 ${state.day} 天 ${formatClock(state.timeMinutes)} · 关系阶段：${phase.title}（好感 ${state.affection}/100）`,
    '【最近发生的事（请自然化作朋友圈彩蛋或回应，不要生硬复述）】',
    ...(recentEvents.length ? recentEvents : ['- 两人刚合租不久，正在熟悉彼此作息']),
    '【已有近期朋友圈（避免重复）】',
    ...existingTexts,
    ...(playerPostText
      ? [`【玩家刚刚发了一条朋友圈】「${playerPostText}」`, '请调用 submit_moments 为这条动态生成好友与林微的 reactions（点赞/短评），并可顺带生成 1 条新的背景好友动态。']
      : ['【玩家正在刷新朋友圈】请调用 submit_moments 生成 1~2 条结合最近剧情的新朋友圈（至少 1 条来自阿泽/苏晴/老陈）。']),
  ].join('\n')
}

function buildFallbackMoments(state, playerPostText = '') {
  const fallbackPool = [
    { author: '阿泽', text: '今天写方案写到怀疑人生，好想准点下班回家躺平。' },
    { author: '苏晴', text: '整理完这周插画展的图录，顺路买了束小雏菊心情瞬间变好～' },
    { author: '老陈', text: '傍晚的阳光斜着照进店里，手冲壶冒热气的样子最治愈了。' },
  ]
  const pick = fallbackPool[(state.day + (state.phoneMoments?.length || 0)) % fallbackPool.length]
  if (playerPostText) {
    return {
      posts: [],
      reactions: [
        { from: '阿泽', like: true, comment: '哟，这小日子过得挺滋润啊' },
        ...(state.affection >= 20 ? [{ from: '林微', like: true, comment: '看到啦，今天辛苦你了～' }] : []),
      ],
    }
  }
  return { posts: [pick], reactions: [] }
}

function appendFallbackSpeech(slot, resText, finalState) {
  // 已调用 speak 时，忽略模型在工具调用后习惯性输出的复述正文，避免重复气泡冲突
  if (slot.speeches.length > 0) return
  const extra = String(resText || '').trim()
  if (!extra) return
  slot.speeches.push({ actor: 'linwei', name: '林微', mood: finalState.mood || 'calm', text: extra.slice(0, 240) })
}

async function deliverHeldPhoneMessages({ gameId, state, signal, agent, tavern, turnStorage, setFallbackSlot, executed }) {
  const held = Array.isArray(state.unreadPhoneMessages) ? state.unreadPhoneMessages : []
  if (!held.length) return false
  const sch = getLinweiSchedule(state)
  if (sch.sleeping || sch.sceneId === 'bathroom') return false

  const linweiScene = SCENES[sch.sceneId] || SCENES.living
  const heldIds = new Set(held.map((m) => m.id))
  state.phoneMessages = (state.phoneMessages || []).map((m) => (heldIds.has(m.id) ? { ...m, unread: false } : m))
  state.unreadPhoneMessages = []

  const diff = buildPromptDiff(state)
  const slot = { state, executed, rejected: [], speeches: [], narration: '', choices: [], phoneReplies: [] }
  setFallbackSlot(slot)
  const summary = held.map((m) => `（${m.time}）「${m.text}」`).join('；')
  const persistedPrompt = [
    ...diff.blocks,
    `【微信未读消息送达】你刚忙完回到【${linweiScene.label}】（${sch.activity}），拿起手机看到了主角之前发来的未读微信：${summary}\n请直接调用 phone_reply({ content, emoji?, mood? }) 补回微信（可自然带上 emoji 表情）；若伴随现实环境/动作描写，可直接写在回复文本中，否则调用完工具即可结束。`,
  ].filter(Boolean).join('\n')

  let resText = ''
  try {
    const llmRes = await turnStorage.run(slot, async () => {
      if (typeof tavern.runTask === 'function') {
        return tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt: persistedPrompt, signal, acceptWithoutText: true })
      }
      if (typeof agent === 'function') {
        return agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: persistedPrompt })
      }
      return { text: '' }
    })
    resText = llmRes?.text || ''
  } finally { setFallbackSlot(null) }

  let trailingNarr = slot.narration || ''
  if (!slot.phoneReplies.length) {
    if (slot.speeches.length) {
      for (const sp of slot.speeches) {
        if (sp.text) slot.phoneReplies.push({ text: sp.text, emoji: '' })
      }
    } else if (String(resText || '').trim()) {
      slot.phoneReplies.push({ text: String(resText).trim().slice(0, 140), emoji: '' })
    }
  } else if (String(resText || '').trim()) {
    // 已通过 phone_reply 回复微信后，模型额外输出的现实环境/动作叙事路由到主叙事舞台
    trailingNarr = [trailingNarr, String(resText).trim().slice(0, 260)].filter(Boolean).join('\n')
  }
  const replyHM = formatClock(state.timeMinutes).slice(0, 5)
  if (slot.phoneReplies.length) {
    const msgs = slot.phoneReplies.map((r, i) => ({
      id: `m-r-${Date.now() % 10000}-${i}`,
      from: '林微',
      to: '你',
      time: replyHM,
      text: r.text,
      ...(r.emoji ? { emoji: r.emoji } : {}),
    }))
    state.phoneMessages = [...(state.phoneMessages || []), ...msgs].slice(-20)
    executed.push(`📱 林微忙完看到了你之前的 ${held.length} 条未读微信，并在手机里回复了你`)
  } else {
    executed.push(`📱 林微已读了你之前的 ${held.length} 条未读微信`)
  }
  if (trailingNarr) {
    state.history = [
      ...(state.history || []).slice(-39),
      { id: `narr-${Date.now() % 100000}`, step: state.step || 0, kind: 'narration', playerText: '', narration: trailingNarr, speeches: [], executed: [], rejected: [], usedAi: true },
    ]
  }
  state.injectedSnapshots = diff.nextSnapshots
  return true
}

export function apply(ctx) {
  const tavern = ctx.tavern
  if (!tavern || !tavern.capabilities?.gameMode) return

  const turnStorage = new AsyncLocalStorage()
  let fallbackSlot = null
  const getSlot = () => turnStorage.getStore() || fallbackSlot

  const runPhysical = (action, target, actor = 'linwei') => {
    const slot = getSlot()
    if (!slot) return { ok: false, error: '当前没有活跃回合' }
    const res = dispatchAction(slot.state, action, target, '', actor)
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
        name: 'move_to',
        description: '移动地点（默认 actor="linwei" 只移动林微；仅当陈言明确同意同行时用 actor="both"）',
        parameters: {
          type: 'object',
          properties: {
            actor: { type: 'string', enum: ['linwei', 'both'] },
            sceneId: { type: 'string', enum: Object.keys(SCENES) },
          },
          required: ['sceneId'],
        },
        execute: async (args) => runPhysical('move', args.sceneId, args.actor === 'both' ? 'both' : 'linwei'),
      },
      {
        name: 'change_outfit',
        description: '仅管理林微的服装穿脱与换装（脱外套传 slot="outer", itemId="none"；男主无服装变量）',
        parameters: {
          type: 'object',
          properties: {
            slot: { type: 'string', enum: Object.keys(CLOTHING) },
            itemId: { type: 'string' },
          },
          required: ['slot', 'itemId'],
        },
        execute: async (args) => runPhysical('wear', `${args.slot}:${args.itemId}`, 'linwei'),
      },
      {
        name: 'use_item',
        description: '消耗并赠送陈言背包里的道具给林微',
        parameters: {
          type: 'object',
          properties: {
            itemId: { type: 'string', enum: Object.keys(ITEMS) },
          },
          required: ['itemId'],
        },
        execute: async (args) => runPhysical('use', args.itemId, 'player'),
      },
      {
        name: 'phone_reply',
        description: '林微通过随身手机微信给主角发/回消息（可带 emoji 表情，跨信道进入手机聊天窗）',
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string' },
            emoji: { type: 'string' },
            mood: { type: 'string', enum: Object.keys(MOODS) },
          },
          required: ['content'],
        },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃回合' }
          const content = String(args?.content || args?.text || '').trim().slice(0, 140)
          const emoji = String(args?.emoji || '').trim().slice(0, 8)
          if (!content && !emoji) return { ok: false, error: '消息内容和表情不能同时为空' }
          if (MOODS[args?.mood]) slot.state.mood = args.mood
          if (Array.isArray(slot.phoneReplies)) {
            slot.phoneReplies.push({ text: content, emoji })
            return { ok: true, sent: slot.phoneReplies.length }
          }
          const replyHM = formatClock(slot.state.timeMinutes).slice(0, 5)
          slot.state.phoneMessages = [...(slot.state.phoneMessages || []), { id: `m-r-${Date.now() % 10000}`, from: '林微', to: '你', time: replyHM, text: content, ...(emoji ? { emoji } : {}) }].slice(-20)
          return { ok: true, sent: 1 }
        },
      },
      {
        name: 'use_scene_tool', description: '调用临时挂载的场景工具、到点日程或阶段任务工具',
        parameters: { type: 'object', properties: { tool: { type: 'string' }, params: { type: 'object' } }, required: ['tool'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃回合' }
          const def = getActiveDynamicTools(slot.state).find((t) => t.name === args.tool)
          if (!def) { const msg = `当前没有可用临时工具「${args.tool}」`; slot.rejected.push(msg); return { ok: false, error: msg } }
          const next = structuredClone(slot.state)
          const ex = [], rj = []
          def.execute(args.params || {}, next, ex, rj)
          evaluateStoryProgress(next, ex)
          slot.state = next
          slot.executed.push(...ex)
          slot.rejected.push(...rj)
          return { ok: rj.length === 0, executed: ex, rejected: rj, phase: getPhase(next).title }
        },
      },
      {
        name: 'feel', description: '自主调整林微对主角的好感度（-8~+8）与当前心情状态',
        parameters: { type: 'object', properties: { affectionDelta: { type: 'integer' }, mood: { type: 'string', enum: Object.keys(MOODS) }, reason: { type: 'string' } }, required: ['affectionDelta', 'reason'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          if (MOODS[args.mood]) slot.state.mood = args.mood
          const da = clamp(args.affectionDelta || 0, -8, 8)
          const aff = addAffection(slot.state, da)
          slot.executed.push(`林微${fmtAffTag(aff)}（${args.reason}）`)
          evaluateStoryProgress(slot.state, slot.executed)
          return { ok: true, affection: slot.state.affection, affectionCap: aff.cap, capped: aff.capped, phase: getPhase(slot.state).title }
        },
      },
      {
        name: 'recall', description: '按关键词检索程序记忆库',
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
        name: 'plan_schedule', description: '自主设定未来约定日程（覆写当天的默认日常，到点自动生效）',
        parameters: { type: 'object', properties: { dayOffset: { type: 'integer' }, time: { type: 'string' }, sceneId: { type: 'string' }, title: { type: 'string' } }, required: ['sceneId', 'title'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃回合' }
          const sceneId = String(args?.sceneId || 'cafe')
          if (!SCENES[sceneId]) { const msg = `未知地点：${sceneId}`; slot.rejected.push(msg); return { ok: false, error: msg } }
          const offset = clamp(args?.dayOffset ?? 1, 0, 7)
          const match = String(args?.time || '15:00').match(/^(\d{1,2}):(\d{2})$/)
          const hh = match ? clamp(Number(match[1]), 7, 22) : 15
          const mm = match ? clamp(Number(match[2]), 0, 59) : 0
          const targetDay = (slot.state.day || 1) + offset
          const title = String(args?.title || `和你在${SCENES[sceneId].label}见面`).trim().slice(0, 40)
          slot.state.customSchedules = [...(slot.state.customSchedules || []), { id: `cs-${Date.now() % 10000}`, day: targetDay, timeMinutes: hh * 60 + mm, durationMinutes: 90, sceneId, title }].slice(-8)
          const hhmm = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
          slot.executed.push(`📅 已写入约定日程：第 ${targetDay} 天 ${hhmm} · ${SCENES[sceneId].label}（${title}）`)
          addMemory(slot.state, `和林微约好了第 ${targetDay} 天 ${hhmm} 去${SCENES[sceneId].label}：${title}`, ['约定日程', SCENES[sceneId].label])
          return { ok: true, scheduled: { day: targetDay, time: hhmm, sceneId, title } }
        },
      },
    ],
  })

  // 任务系统衍生的独立候选项 Agent（不挂在林微演出 Agent 上，无长历史负担）
  tavern.member({
    name: 'choice-advisor',
    title: '任务行动顾问（候选项 Agent）',
    system: CHOICE_ADVISOR_SYSTEM,
    tools: [
      {
        name: 'submit_choices',
        description: '提交 3 条结构化下一步候选项（支持 chat 对话 / action 程序动作 / scene_tool 场景工具）',
        parameters: {
          type: 'object',
          properties: {
            choices: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  kind: { type: 'string', enum: ['chat', 'action', 'scene_tool'] },
                  label: { type: 'string' },
                  text: { type: 'string' },
                  action: { type: 'string' },
                  target: { type: 'string' },
                  sceneTool: { type: 'string' },
                  questHint: { type: 'string' },
                },
                required: ['kind', 'label'],
              },
            },
          },
          required: ['choices'],
        },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃候选项任务' }
          const validActions = getValidChoiceActions(slot.state)
          const validTools = getValidChoiceSceneTools(slot.state)
          const rawList = Array.isArray(args?.choices) ? args.choices : []
          slot.choices = rawList.map((item) => sanitizeChoice(item, slot.state, validActions, validTools)).filter(Boolean).slice(0, 3)
          return { ok: true, accepted: slot.choices.length }
        },
      },
    ],
  })

  // 朋友圈生态一次性轻量 Agent（不挂长历史，按发帖/刷新触发）
  tavern.member({
    name: 'moments-sim',
    title: '朋友圈生态生成器（一次性 Agent）',
    system: MOMENTS_SIM_SYSTEM,
    tools: [
      {
        name: 'submit_moments',
        description: '提交生成的朋友圈新动态与好友互动（点赞/评论）',
        parameters: {
          type: 'object',
          properties: {
            posts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  author: { type: 'string', enum: Object.keys(MOMENT_FRIENDS) },
                  text: { type: 'string' },
                },
                required: ['author', 'text'],
              },
            },
            reactions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  from: { type: 'string', enum: Object.keys(MOMENT_FRIENDS) },
                  like: { type: 'boolean' },
                  comment: { type: 'string' },
                },
                required: ['from'],
              },
            },
          },
        },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false, error: '当前没有活跃朋友圈任务' }
          const posts = (Array.isArray(args?.posts) ? args.posts : [])
            .filter((p) => p && MOMENT_FRIENDS[p.author] && String(p.text || '').trim())
            .map((p) => ({ author: p.author, text: String(p.text).trim().slice(0, 80) }))
            .slice(0, 2)
          const reactions = (Array.isArray(args?.reactions) ? args.reactions : [])
            .filter((r) => r && MOMENT_FRIENDS[r.from])
            .map((r) => ({ from: r.from, like: r.like !== false, comment: String(r.comment || '').trim().slice(0, 40) }))
            .slice(0, 3)
          slot.momentResult = { posts, reactions }
          return { ok: true, posts: posts.length, reactions: reactions.length }
        },
      },
    ],
  })

  tavern.gameMode({
    name: 'roommate-gf',
    title: '同居女友',
    version: 1,

    async create() {
      return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] })
    },

    async advance({ gameId, state, input, signal, agent }) {
      const payload = input && typeof input === 'object' ? input : {}
      const kind = payload.kind === 'chat'
        ? 'chat'
        : payload.kind === 'generate-choices'
          ? 'generate-choices'
          : payload.kind === 'phone-msg'
            ? 'phone-msg'
            : payload.kind === 'post-moment'
              ? 'post-moment'
              : payload.kind === 'refresh-moments'
                ? 'refresh-moments'
                : 'ui-action'
      const nextStep = (state.step || 0) + 1

      if (kind === 'phone-msg') {
        const working = structuredClone(state)
        const content = String(payload.text || '').trim().slice(0, 140)
        if (!content) return toCleanJson({ state: working, events: [{ type: 'phone-noop' }] })
        const executed = []
        const nowHM = formatClock(working.timeMinutes).slice(0, 5)
        working.phoneMessages = [...(working.phoneMessages || []), { id: `m-${Date.now() % 10000}`, from: '你', to: '林微', time: nowHM, text: content }].slice(-20)
        const aff = addAffection(working, 2)
        advanceClock(working, 3, executed)
        addMemory(working, `用微信给林微发消息：「${content.slice(0, 40)}」`, ['手机', '微信'])

        const sch = getLinweiSchedule(working)
        const linweiScene = SCENES[sch.sceneId] || SCENES.living
        const unavailable = sch.sleeping || sch.sceneId === 'bathroom'
        if (unavailable) {
          const msgObj = working.phoneMessages[working.phoneMessages.length - 1]
          if (msgObj) msgObj.unread = true
          working.unreadPhoneMessages = [...(working.unreadPhoneMessages || []), { id: msgObj.id, time: nowHM, text: content }].slice(-8)
          const reason = sch.sleeping ? '林微已经睡着了，消息暂由程序扣下，醒来后再送达' : '林微正在洗澡没拿手机，消息暂由程序扣下，洗完澡再送达'
          executed.push(`📱 微信暂存未读（${reason}，${fmtAffTag(aff)}）`)
          working.step = nextStep
          evaluateStoryProgress(working, executed)
          const milestones = executed.filter((l) => l.includes('关系跃迁') || l.includes('自动达成任务'))
          if (milestones.length) {
            working.history = [
              ...(state.history || []).slice(-39),
              { id: `step-${nextStep}`, step: nextStep, kind: 'ui-action', playerText: '微信互动', narration: '', speeches: [], executed: milestones, rejected: [], usedAi: false },
            ]
          }
          return toCleanJson({ state: working, events: [{ type: 'phone-held', unread: working.unreadPhoneMessages.length }] })
        }

        const prevHeld = Array.isArray(working.unreadPhoneMessages) ? working.unreadPhoneMessages : []
        if (prevHeld.length) {
          const heldIds = new Set(prevHeld.map((m) => m.id))
          working.phoneMessages = (working.phoneMessages || []).map((m) => (heldIds.has(m.id) ? { ...m, unread: false } : m))
          working.unreadPhoneMessages = []
        }
        const diff = buildPromptDiff(working)
        const slot = { state: working, executed, rejected: [], speeches: [], narration: '', choices: [], phoneReplies: [] }
        fallbackSlot = slot
        const pending = Array.isArray(state.pendingForAgent) ? state.pendingForAgent : []
        const heldLine = prevHeld.length ? `（此外你刚看到此前未读的微信：${prevHeld.map((m) => `「${m.text}」`).join('；')}）\n` : ''
        const persistedPrompt = [
          ...diff.blocks,
          ...(pending.length ? [`【此前发生：${pending.join('；')}】`] : []),
          `【收到微信消息】${heldLine}主角通过微信给你发来：「${content}」\n你此刻在【${linweiScene.label}】（${sch.activity}）。请直接调用 phone_reply({ content, emoji?, mood? }) 回复微信（可自然带上 emoji 表情，也可连发 1~2 条短微信）；若伴随现实环境/动作描写，可直接写在回复文本中，否则调用完工具即可结束。`,
        ].filter(Boolean).join('\n')

        let resText = ''
        try {
          const llmRes = await turnStorage.run(slot, async () => {
            if (typeof tavern.runTask === 'function') {
              return tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt: persistedPrompt, signal, acceptWithoutText: true })
            }
            if (typeof agent === 'function') {
              return agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: persistedPrompt })
            }
            return { text: '' }
          })
          resText = llmRes?.text || ''
        } finally { if (fallbackSlot === slot) fallbackSlot = null }

        const finalState = slot.state
        // 微信正文走 phone_reply 留在手机内；已发微信后的额外叙事文本路由到左侧主叙事列表
        let trailingNarr = slot.narration || ''
        if (!slot.phoneReplies.length) {
          if (slot.speeches.length) {
            for (const sp of slot.speeches) {
              if (sp.text) slot.phoneReplies.push({ text: sp.text, emoji: '' })
            }
          } else if (String(resText || '').trim()) {
            slot.phoneReplies.push({ text: String(resText).trim().slice(0, 140), emoji: '' })
          }
        } else if (String(resText || '').trim()) {
          trailingNarr = [trailingNarr, String(resText).trim().slice(0, 260)].filter(Boolean).join('\n')
        }
        const replyHM = formatClock(finalState.timeMinutes).slice(0, 5)
        if (slot.phoneReplies.length) {
          const msgs = slot.phoneReplies.map((r, i) => ({
            id: `m-r-${Date.now() % 10000}-${i}`,
            from: '林微',
            to: '你',
            time: replyHM,
            text: r.text,
            ...(r.emoji ? { emoji: r.emoji } : {}),
          }))
          finalState.phoneMessages = [...(finalState.phoneMessages || []), ...msgs].slice(-20)
          slot.executed.push(`📱 微信收到林微 ${msgs.length} 条回复（${fmtAffTag(aff)}）`)
        } else {
          slot.executed.push(`📱 微信已发送给林微（${fmtAffTag(aff)}）`)
        }
        finalState.step = nextStep
        finalState.pendingForAgent = []
        finalState.injectedSnapshots = diff.nextSnapshots
        evaluateStoryProgress(finalState, slot.executed)
        // 手机微信消息留在手机内；若有伴随的现实叙事文本或任务/阶段跃迁，则呈现在左侧主叙事列表
        const milestones = slot.executed.filter((l) => l.includes('关系跃迁') || l.includes('自动达成任务'))
        if (trailingNarr || milestones.length) {
          finalState.history = [
            ...(state.history || []).slice(-39),
            { id: `step-${nextStep}`, step: nextStep, kind: trailingNarr ? 'narration' : 'ui-action', playerText: '', narration: trailingNarr, speeches: [], executed: milestones, rejected: [], usedAi: true },
          ]
        }
        return toCleanJson({ state: finalState, events: [{ type: 'phone-sent', replied: slot.phoneReplies.length > 0 }] })
      }

      if (kind === 'post-moment' || kind === 'refresh-moments') {
        const working = structuredClone(state)
        const executed = []
        const postText = kind === 'post-moment' ? String(payload.text || '').trim().slice(0, 120) : ''
        if (kind === 'post-moment' && !postText) {
          return toCleanJson({ state: working, events: [{ type: 'moments-noop' }] })
        }
        const nowStr = `第${working.day}天 ${formatClock(working.timeMinutes).slice(0, 5)}`
        let newPost = null
        if (kind === 'post-moment') {
          newPost = { id: `mom-me-${Date.now() % 100000}`, author: '我', tag: '本人', unlockStage: 0, time: nowStr, text: postText, liked: false, likes: [], comments: [] }
          working.phoneMoments = [newPost, ...(working.phoneMoments || [])].slice(0, 18)
          advanceClock(working, 5, executed)
          executed.push(`发了条朋友圈：「${postText.slice(0, 24)}」`)
          working.pendingForAgent = [...(state.pendingForAgent || []), `你刚发了条朋友圈：「${postText}」`].slice(-5)
          addMemory(working, `发了条朋友圈：「${postText.slice(0, 30)}」`, ['手机', '朋友圈'])
        }

        const slot = { state: working, executed: [], rejected: [], speeches: [], narration: '', choices: [], momentResult: null }
        fallbackSlot = slot
        if (typeof tavern.runTask === 'function') {
          try {
            await turnStorage.run(slot, () => tavern.runTask({
              gameId, member: 'moments-sim', prompt: buildMomentsSimPrompt(working, postText), signal, acceptWithoutText: true,
            }))
          } finally { if (fallbackSlot === slot) fallbackSlot = null }
        }
        const sim = slot.momentResult && ((slot.momentResult.posts?.length || 0) + (slot.momentResult.reactions?.length || 0) > 0)
          ? slot.momentResult
          : buildFallbackMoments(working, postText)

        if (newPost && sim.reactions?.length) {
          const seen = new Set()
          let linweiReacted = false
          for (const r of sim.reactions) {
            if (seen.has(r.from)) continue
            seen.add(r.from)
            if (r.like) newPost.likes.push(r.from)
            if (r.comment) newPost.comments.push({ from: r.from, text: r.comment })
            if (r.from === '林微') linweiReacted = true
          }
          if (linweiReacted) {
            const aff = addAffection(working, 2)
            executed.push(`林微在你的朋友圈点赞/留言了（${fmtAffTag(aff)}）`)
          }
        }
        if (sim.posts?.length) {
          const added = sim.posts.map((p, idx) => ({
            id: `mom-ai-${Date.now() % 100000}-${idx}`,
            author: p.author,
            tag: MOMENT_FRIENDS[p.author]?.tag || '好友',
            unlockStage: 0,
            time: nowStr,
            text: p.text,
            liked: false,
            likes: [],
            comments: [],
          }))
          working.phoneMoments = [...added, ...(working.phoneMoments || [])].slice(0, 18)
          executed.push(`刷出 ${added.length} 条好友新动态（${added.map((a) => a.author).join('、')}）`)
        }
        working.step = nextStep
        evaluateStoryProgress(working, executed)
        working.history = [
          ...(state.history || []).slice(-39),
          { id: `step-${nextStep}`, step: nextStep, kind: 'ui-action', playerText: kind === 'post-moment' ? `发朋友圈：「${postText.slice(0, 16)}」` : '刷新朋友圈', narration: '', speeches: [], executed, rejected: [], usedAi: true },
        ]
        return toCleanJson({ state: working, events: [{ type: 'moments-updated' }] })
      }

      if (kind === 'generate-choices') {
        const working = structuredClone(state)
        const slot = { state: working, executed: [], rejected: [], speeches: [], narration: '', choices: [] }
        fallbackSlot = slot
        const advisorTurn = buildChoiceAdvisorTurn(working)
        if (typeof tavern.runTask === 'function') {
          try {
            await turnStorage.run(slot, () => tavern.runTask({
              gameId, member: 'choice-advisor', history: 'conversation', fromUser: true,
              prompt: advisorTurn.prompt, context: advisorTurn.context, signal, acceptWithoutText: true,
            }))
          } finally { if (fallbackSlot === slot) fallbackSlot = null }
        }
        working.choices = slot.choices.length ? slot.choices : buildFallbackChoices(working)
        working.lastChoiceStep = working.step || 0
        return toCleanJson({ state: working, events: [{ type: 'choices-generated' }] })
      }

      if (kind === 'ui-action') {
        let res
        if (payload.sceneTool) {
          const next = structuredClone(state)
          const ex = [], rj = []
          const def = getActiveDynamicTools(next).find((t) => t.name === payload.sceneTool)
          if (def) { def.execute(payload.params || {}, next, ex, rj); evaluateStoryProgress(next, ex) }
          else rj.push(`当前场景/阶段无工具：${payload.sceneTool}`)
          res = { state: next, executed: ex, rejected: rj }
        } else {
          res = dispatchAction(state, payload.action, payload.target, payload.detail, 'player')
        }
        const after = res.state
        after.step = nextStep
        after.choices = []

        // 与林微的互动/共同活动/送礼/换装/邀约/发消息，或附带了玩家台词：程序先算好数值，再交由林微演出 Agent 给出实时回应
        const extraText = String(payload.text || '').trim()
        const LLM_REACT_TOOLS = new Set(['sketch_together', 'brew_tea', 'order_coffee', 'ride_wheel', 'hotel_checkin', 'send_msg'])
        const LLM_REACT_ACTIONS = new Set(['use', 'wear', 'pat', 'hold_hand', 'hug', 'invite'])
        const shouldReact = res.rejected.length === 0 && res.executed.length > 0 && (
          Boolean(extraText) ||
          (payload.sceneTool && LLM_REACT_TOOLS.has(payload.sceneTool)) ||
          (payload.action && LLM_REACT_ACTIONS.has(payload.action))
        )

        if (!shouldReact) {
          // 若此前有因洗澡/睡觉扣下的未读微信，且此刻她已洗完/醒来，自动放行送达并触发微信补回
          const delivered = await deliverHeldPhoneMessages({
            gameId, state: after, signal, agent, tavern, turnStorage,
            setFallbackSlot: (s) => { fallbackSlot = s }, executed: res.executed,
          })
          // 角色视野隔离：林微不在场时，主角独自移动/打工/购物/独处/开关手机等行为绝不泄露给林微
          const perceivableByLinwei = res.rejected.length === 0 && (
            payload.sceneTool === 'like_moment' ||
            (isTogether(after) && payload.action !== 'toggle_phone' && payload.action !== 'buy')
          )
          if (perceivableByLinwei && res.executed.length) {
            after.pendingForAgent = [...(state.pendingForAgent || []), ...res.executed].slice(-5)
          }
          after.history = [
            ...(state.history || []).slice(-39),
            { id: `step-${nextStep}`, step: nextStep, kind: 'ui-action', playerText: payload.label || payload.action || payload.sceneTool, narration: '', speeches: [], executed: res.executed, rejected: res.rejected, usedAi: delivered },
          ]
          return toCleanJson({ state: after, events: [{ type: 'step-completed', step: nextStep, usedAi: delivered }] })
        }

        const diff = buildPromptDiff(after)
        const slot = { state: after, executed: [...res.executed], rejected: [...res.rejected], speeches: [], narration: '', choices: [] }
        fallbackSlot = slot
        const pending = Array.isArray(state.pendingForAgent) ? state.pendingForAgent : []
        const actionDesc = payload.label || payload.action || payload.sceneTool
        const displayPlayerText = extraText ? `【${actionDesc}】${extraText}` : actionDesc
        const reactHint = '（提示：本轮互动与数值已由程序结算完毕，请勿重复调用 move_to / change_outfit / use_item，直接写出林微当下的神态动作与回应对话。）'
        const persistedPrompt = [
          ...diff.blocks,
          ...(pending.length ? [`【此前发生：${pending.join('；')}】`] : []),
          `（玩家执行互动：${actionDesc}；程序已结算：${res.executed.join('；')}）`,
          ...(extraText ? [`玩家同时说道：「${extraText}」`] : []),
          reactHint,
        ].filter(Boolean).join('\n')

        let resText = ''
        try {
          const llmRes = await turnStorage.run(slot, async () => {
            if (typeof tavern.runTask === 'function') {
              return tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt: persistedPrompt, signal, acceptWithoutText: true })
            }
            if (typeof agent === 'function') {
              return agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: persistedPrompt })
            }
            return { text: '' }
          })
          resText = llmRes?.text || ''
        } finally { if (fallbackSlot === slot) fallbackSlot = null }

        const finalState = slot.state
        evaluateStoryProgress(finalState, slot.executed)
        const prose = String(resText || '').trim()
        finalState.choices = []
        finalState.pendingForAgent = []
        finalState.injectedSnapshots = diff.nextSnapshots
        finalState.lastAnchorKey = `${finalState.day}|${finalState.sceneId}|${finalState.stageIndex}`
        finalState.history = [
          ...(state.history || []).slice(-39),
          { id: `step-${nextStep}`, step: nextStep, kind: 'chat', playerText: displayPlayerText, narration: prose, mood: finalState.mood || 'calm', speeches: [], executed: slot.executed, rejected: slot.rejected, usedAi: true },
        ]
        return toCleanJson({ state: finalState, events: [{ type: 'step-completed', step: nextStep, usedAi: true }] })
      }

      // 语言输入：按切换时机在对话流 prompt 中直接挂载变化的子系统提示词块，正文直接输出叙事文本
      const playerText = String(payload.text || '').trim()
      const working = structuredClone(state)
      working.step = nextStep
      const diff = buildPromptDiff(working)
      const slot = { state: working, executed: [], rejected: [], speeches: [], narration: '', choices: [] }
      fallbackSlot = slot

      const pending = Array.isArray(state.pendingForAgent) ? state.pendingForAgent : []
      const persistedPrompt = [
        ...diff.blocks,
        ...(pending.length ? [`【刚刚发生：${pending.join('；')}】`] : []),
        playerText,
      ].filter(Boolean).join('\n')

      let resText = ''
      try {
        const res = await turnStorage.run(slot, async () => {
          if (typeof tavern.runTask === 'function') {
            return tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt: persistedPrompt, signal, acceptWithoutText: true })
          }
          if (typeof agent === 'function') {
            return agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: persistedPrompt })
          }
          return { text: '' }
        })
        resText = res?.text || ''
      } finally { if (fallbackSlot === slot) fallbackSlot = null }

      const finalState = slot.state
      if (getAbsMinutes(finalState) === getAbsMinutes(state)) advanceClock(finalState, 5, slot.executed)
      evaluateStoryProgress(finalState, slot.executed)
      const prose = String(resText || '').trim()
      finalState.choices = []
      finalState.pendingForAgent = []
      finalState.injectedSnapshots = diff.nextSnapshots
      finalState.lastAnchorKey = `${finalState.day}|${finalState.sceneId}|${finalState.stageIndex}`
      finalState.history = [
        ...(state.history || []).slice(-39),
        { id: `step-${nextStep}`, step: nextStep, kind: 'chat', playerText, narration: prose, mood: finalState.mood || 'calm', speeches: [], executed: slot.executed, rejected: slot.rejected, usedAi: true },
      ]
      return toCleanJson({ state: finalState, events: [{ type: 'step-completed', step: nextStep, usedAi: true }] })
    },

    project({ state }) {
      const phase = getPhase(state)
      const sch = getLinweiSchedule(state)
      const travelMins = Object.fromEntries(Object.keys(SCENES).map((id) => [id, getTravelMinutes(state.sceneId, id)]))
      const dailySchedule = Array.isArray(state.dailySchedule) && state.dailySchedule.length ? state.dailySchedule : generateDailySchedule(state.cycleDay)
      const nowAbs = getAbsMinutes(state)
      const nextApptRaw = (state.customSchedules || [])
        .map((c) => ({ ...c, abs: c.day * 1440 + c.timeMinutes }))
        .filter((c) => c.day === state.day && c.abs > nowAbs)
        .sort((a, b) => a.abs - b.abs)[0] || null
      const nextAppointment = nextApptRaw
        ? { id: nextApptRaw.id, time: fmtHM(nextApptRaw.timeMinutes), sceneId: nextApptRaw.sceneId, sceneLabel: SCENES[nextApptRaw.sceneId]?.label || nextApptRaw.sceneId, title: nextApptRaw.title, waitMins: nextApptRaw.abs - nowAbs }
        : null
      return toCleanJson({
        state,
        clock: formatClock(state.timeMinutes ?? 720),
        scene: SCENES[state.sceneId] || SCENES.living,
        travelMins,
        dailySchedule,
        nextAppointment,
        linweiScene: SCENES[sch.sceneId] || SCENES.living,
        linweiSchedule: sch,
        together: isTogether(state),
        stage: { index: phase.index, id: phase.id, title: phase.title, badge: phase.badge, unlockHint: phase.unlockHint, affectionCap: phase.affectionCap ?? 100 },
        cycle: getCyclePhase(state.cycleDay),
        outfitText: describeOutfit(state.outfit),
        catalog: CATALOG,
      })
    },
  })
}
