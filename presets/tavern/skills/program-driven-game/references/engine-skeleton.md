# 服务端引擎骨架（`plugin/index.mjs`）

> 以下全部是**抽象骨架模板**，请将 `__PLUGIN_ID__`、`__MODE_NAME__`、`__NPC_NAME__`、`__PROTAGONIST_NAME__` 及所有目录/规则替换为你的原创设定。

## 1. 插件清单 `plugin/package.json`

```json
{
  "name": "__PLUGIN_ID__",
  "version": "1.0.0",
  "type": "module",
  "exports": {
    ".": "./index.mjs",
    "./client": "./client.js"
  },
  "dsh": {
    "client": {
      "inject": ["dsh-tavern-plugin"]
    }
  }
}
```

## 2. 统一子系统总线（`SUBSYSTEMS`）

所有世界规则拆成独立子系统，每个子系统按需实现 4 个纯函数钩子，主引擎只需聚合调用：

```js
const SUBSYSTEMS = [
  {
    id: 'time-space',
    beforeAction(action, target, state) {
      // 例：室外禁止睡觉、未到特定地点禁止打工
      if (action === 'sleep' && SCENES[state.sceneId]?.area !== 'home') {
        return '当前不在休息地点，请先回去再休息'
      }
      return null
    },
    injectPrompt(state) {
      // 【视野隔离关键】未同处一室时，只输出 NPC 第一视角，绝不暴露主角身处哪个房间！
      const sch = getNpcSchedule(state)
      const npcScene = SCENES[sch.sceneId]
      if (isTogether(state)) {
        return `- 时间与位置：第 ${state.day} 天 ${formatClock(state.timeMinutes)}，你（__NPC_NAME__）和__PROTAGONIST_NAME__同在【${npcScene.label}】，你正在：${sch.activity}。`
      }
      return `- 时间与位置：第 ${state.day} 天 ${formatClock(state.timeMinutes)}，你（__NPC_NAME__）独自在【${npcScene.label}】（${sch.activity}），__PROTAGONIST_NAME__不在你身边。你看不到也不知晓他此刻在哪（除非他主动告诉你）；禁止面对面互动。`
    },
    getTools(state) {
      // 返回当前场景专属临时工具，离开场景自动返回 []（0 Token 注入）
      return []
    },
  },
  {
    id: 'schedule',
    onDayChange(state, executed) {
      // 跨天随机生成新日程 + 重置随机小事件计时器
    },
    beforeAction(action, target, state) {
      // 未同处一室时拦截面对面互动/送礼/邀约；门反锁时拦截进入
      if (FACE_TO_FACE_ACTIONS.has(action) && !isTogether(state)) {
        return `__NPC_NAME__不在你身边，无法当面互动`
      }
      return null
    },
    injectPrompt(state) { /* 到点软提醒时才返回非空字符串，平时返回 '' */ return '' },
    getTools(state) { /* 到点软提醒时才返回 decide_schedule，平时返回 [] */ return [] },
  },
  {
    id: 'story-quests',
    injectPrompt(state) {
      // 【防抢跑关键】仅当好感 >= minAffection 且 step >= minStep 才挂载软任务提示
      const ready = getPendingLlmQuests(state).filter(
        (q) => state.affection >= (q.minAffection || 0) && (state.step || 0) >= (q.minStep || 0)
      )
      if (!ready.length) return ''
      return `- 🎯 可触发剧情任务：${ready.map((q) => `「${q.title}」(questId="${q.id}")`).join('；')}。仅当玩家本轮真实发言已自然满足条件时，才调用 use_scene_tool({ tool: "complete_quest", params: { questId, summary } })。`
    },
    getTools(state) {
      // 同上，未达门槛返回 []（0 Token 注入）
      return []
    },
  },
  // 按题材继续挂载：status/cycle（平稳期返回 '' 做到 0 Token 注入）、outfit、inventory、phone 等
]

const getActiveDynamicTools = (state) => SUBSYSTEMS.flatMap((s) => s.getTools?.(state) || [])
const checkBeforeAction = (action, target, state) => {
  for (const s of SUBSYSTEMS) {
    const reason = s.beforeAction?.(action, target, state)
    if (reason) return reason
  }
  return null
}
```

## 3. 按切换时机差分注入（`buildPromptDiff`）

只在模块状态真正变化时才注入 `[挂载 · id]` 块，状态不变的连续轮次不重复刷屏，且能在 DSH 轨迹中清晰看到注入时间线：

```js
function buildPromptDiff(state) {
  const prev = state.injectedSnapshots || {}
  const nextSnapshots = {}
  const blocks = []
  const sch = getNpcSchedule(state)

  for (const s of SUBSYSTEMS) {
    const curText = String(s.injectPrompt?.(state) || '').trim()
    let sig = curText
    if (s.id === 'time-space') {
      // 未同室时签名不包含 state.sceneId，避免主角偷偷走动触发重注
      sig = isTogether(state)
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

  const toolsBlock = getActiveDynamicTools(state).map((t) => `- ${t.signature}：${t.desc}`).join('\n')
  nextSnapshots.tools = toolsBlock
  if (toolsBlock && toolsBlock !== prev.tools) {
    blocks.push(`[挂载 · 临时工具（通过 use_scene_tool 调用）]\n${toolsBlock}`)
  }
  return { blocks, nextSnapshots }
}
```

## 4. 阶段数值上限 + 互动防刷 + 约定时间截断

```js
// 1) 阶段性数值上限：所有正面增量统一走此函数
function addAffinity(state, delta) {
  const cap = getPhase(state).affinityCap ?? 100
  const before = state.affection ?? 0
  const nextVal = delta >= 0
    ? Math.min(cap, Math.max(before, clamp(before + delta, 0, 100)))
    : clamp(before + delta, 0, 100)
  state.affection = nextVal
  return { actual: nextVal - before, capped: delta > 0 && nextVal >= cap && before + delta > cap, cap }
}

// 2) 互动冷却 + 当日上限 + 连点反感（防无限刷数值）
// interactionLog[actKey] = { day, lastAbs, streak, dailyEffective }
// 冷却内第 2 次：+0；冷却内第 3 次及以上：-2 且情绪变差；每日有效上限 2 次；每次消耗 5 分钟。

// 3) 发呆/等待遇约定自动截断
// 若 customSchedules 中有约定落在 (nowAbs, nowAbs + 30]，截断 delta = nextAppt.abs - nowAbs，不跳过约定。
```

## 5. `AsyncLocalStorage` 回合槽与强类型工具（不写 `speak`！）

```js
import { AsyncLocalStorage } from 'node:async_hooks'

export const name = '__PLUGIN_ID__'
export const inject = ['tavern']

export function apply(ctx) {
  const tavern = ctx.tavern
  if (!tavern || !tavern.capabilities?.gameMode) return

  const turnStorage = new AsyncLocalStorage()
  let fallbackSlot = null
  const getSlot = () => turnStorage.getStore() || fallbackSlot

  // 主演出 Agent：直接输出自然叙事正文（不注册 speak，不注册 pat/hug）
  // 工具只做硬状态变更与跨信道通信，参数用 enum 强校验
  tavern.member({
    name: 'director',
    title: '__NPC_NAME__（常驻演出 Agent）',
    system: DIRECTOR_SYSTEM, // 明确主角名、角色人设、直接写正文、工具只做硬状态与私信
    tools: [
      { name: 'move_to', parameters: { type: 'object', properties: { actor: { type: 'string', enum: ['npc', 'both'] }, sceneId: { type: 'string', enum: Object.keys(SCENES) } }, required: ['sceneId'] }, execute: async (args) => /* actor 默认 'npc'，绝不单方面瞬移主角 */ {} },
      { name: 'change_outfit', parameters: { type: 'object', properties: { slot: { type: 'string', enum: Object.keys(CLOTHING) }, itemId: { type: 'string' } }, required: ['slot', 'itemId'] }, execute: async (args) => /* 仅管理 NPC 服装，脱外套 itemId="none" */ {} },
      { name: 'use_item', parameters: { type: 'object', properties: { itemId: { type: 'string', enum: Object.keys(ITEMS) } }, required: ['itemId'] }, execute: async (args) => {} },
      { name: 'feel', parameters: { type: 'object', properties: { affectionDelta: { type: 'integer' }, mood: { type: 'string', enum: Object.keys(MOODS) }, reason: { type: 'string' } }, required: ['affectionDelta', 'reason'] }, execute: async (args) => {} },
      { name: 'phone_reply', parameters: { type: 'object', properties: { content: { type: 'string' }, emoji: { type: 'string' }, mood: { type: 'string', enum: Object.keys(MOODS) } }, required: ['content'] }, execute: async (args) => /* 写入 slot.phoneReplies，不串到主舞台 */ {} },
      { name: 'plan_schedule', parameters: { type: 'object', properties: { dayOffset: { type: 'integer' }, time: { type: 'string' }, sceneId: { type: 'string', enum: Object.keys(SCENES) }, title: { type: 'string' } }, required: ['sceneId', 'title'] }, execute: async (args) => {} },
      { name: 'recall', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, execute: async (args) => {} },
      { name: 'use_scene_tool', parameters: { type: 'object', properties: { tool: { type: 'string' }, params: { type: 'object' } }, required: ['tool'] }, execute: async (args) => /* 路由 getActiveDynamicTools(slot.state) */ {} },
    ],
  })

  // 任务行动顾问 Agent（独立 conversation，只看增量选择 + 经 checkBeforeAction 预过滤的动作白名单）
  tavern.member({
    name: 'choice-advisor',
    title: '任务行动顾问',
    system: CHOICE_ADVISOR_SYSTEM,
    tools: [{ name: 'submit_choices', /* 提交 { kind: 'chat'|'action'|'scene_tool', label, text?, action?, target?, sceneTool?, questHint? } */ execute: async (args) => {} }],
  })

  // 可选：一次性生态生成器（无 history: 'conversation'，按需发帖/刷新触发）
  tavern.member({ name: 'moments-sim', title: '动态生态生成器', system: MOMENTS_SIM_SYSTEM, tools: [/* submit_moments */] })

  tavern.gameMode({
    name: '__MODE_NAME__',
    title: '__GAME_TITLE__',
    version: 1,
    async create() { return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] }) },
    async advance({ gameId, state, input, signal, agent }) {
      // 支持 5 类输入：
      // 1) 'chat'：玩家自然语言 -> buildPromptDiff -> director(history:'conversation') -> resText 直接存 narration
      // 2) 'ui-action'：先跑 dispatchAction / sceneTool
      //    - 纯机械动作（move/buy/work/wait/sleep/solo_act）：0 LLM 立即返回；
      //      【视野隔离】仅当 NPC 在场可感知时才写入 pendingForAgent；
      //      若时间推进后 NPC 已脱离洗澡/睡眠且 unreadPhoneMessages 非空，自动放行触发补回！
      //    - 互动动作（送礼/换装/共同活动/肢体互动）或附带 payload.text：程序先结算，再交 director 写出实时叙事回应！
      // 3) 'phone-msg'：检查 NPC 是否洗澡/睡眠 -> 是则扣押入 unreadPhoneMessages（0 Token）；否则调 director 用 phone_reply 回复并截胡在手机内（不进主列表，除非有现实旁白或阶段跃迁）。
      // 4) 'generate-choices'：调 choice-advisor（history:'conversation'，增量 prompt + 瞬时白名单 context）。
      // 5) 'post-moment' / 'refresh-moments'：一次性调 moments-sim。
    },
    project({ state }) {
      // 投影只读数据给前端：state, clock, scene, travelMins, dailySchedule, nextAppointment, npcScene, npcSchedule, together, stage(含 affinityCap), cycle, catalog
    },
  })
}
```
