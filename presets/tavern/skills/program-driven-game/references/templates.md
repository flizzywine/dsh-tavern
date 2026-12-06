# 可直接抄写的标准骨架模板

> **使用说明（给模型看）**：标有 **`[固定底座 - 照抄勿改]`** 的代码不要随意改写结构；只需把标有 **`[业务填空]`** 的部分替换成新游戏的场景、NPC、道具、规则与 UI 按钮。

---

## 1. `plugin/package.json`

```json
{
  "name": "<插件名-小写连字符>",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "description": "<一句话游戏说明>",
  "exports": {
    ".": "./index.mjs",
    "./client": "./client.js"
  },
  "dsh": {
    "client": {
      "platform": "web",
      "inject": ["dsh-tavern-plugin"]
    }
  }
}
```

---

## 2. `plugin/index.mjs`（5 段式标准骨架）

```js
import { AsyncLocalStorage } from 'node:async_hooks'

export const name = '<插件名>' // 必须与 package.json 的 name 一致
export const inject = ['tavern']

// ==================== [业务填空 1] 静态目录与阶段状态机 ====================
const SCENES = {
  // sceneId: { id, label, icon, unlockStage: 0, desc }
}
const STAGES = [
  // { index: 0, id: 'stranger', title: '陌生合租', badge: '阶段 1/4', personaSlice: '...', unlockHint: '...', tasks: [
  //   { id: 'aff_25', type: 'auto', title: '好感达到 25', check: (s) => s.affection >= 25 },
  //   { id: 'icebreak', type: 'llm', title: '破冰谈心', minAffection: 15, hint: '对话真正破冰时调用汇报' },
  // ] }
]
const ITEMS = {
  // itemId: { id, name, price, desc, apply(state) { ...; return '执行说明' } }
}
const MOODS = { polite: '礼貌克制', calm: '放松温和', shy: '微红脸颊', sweet: '依恋亲昵' }

// ==================== [固定底座 - 照抄勿改] 工具函数 ====================
const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const toCleanJson = (value) => JSON.parse(JSON.stringify(value))
const getPresentNpcs = (state) => Object.entries(state.contacts || {}).filter(([, c]) => c?.present).map(([id, c]) => ({ id, ...NPCS[id], ...c }))
const addMemory = (state, text, tags = []) => { state.memories = [...(state.memories || []), { day: state.day, text, tags }].slice(-25) }

// ==================== [业务填空 2] 初始状态 + 场景工具 + 动作分发 ====================
function createInitialState() {
  return {
    step: 0, day: 1, timeMinutes: 1320, sceneId: '<默认场景ID>', phoneOpen: false,
    // 业务数值（金钱、精力等）、inventory、contacts、memories、currentAction、choices: []、pendingForAgent: []、lastTrace: null、history: [...]
  }
}

const SCENE_TOOLS = {
  // '<sceneId>': [{ name: '...', signature: '...', desc: '...', execute(params, next, executed, rejected) { ... } }]
  // 'phone': [...]
}

const activeSceneId = (state) => (state.phoneOpen ? 'phone' : state.sceneId)

// [固定模式] 合并当前场景工具 + 当前阶段待完成的软任务汇报工具（complete_stage_task）
function getActiveDynamicTools(state) {
  const list = [...(SCENE_TOOLS[activeSceneId(state)] || [])]
  // 若当前阶段仍有未完成的 type === 'llm' 任务，则追加 complete_stage_task 工具；全部完成后自动消失（0 字残留）
  return list
}

function evaluateStageProgress(next, executed) {
  // 自动检测当前阶段所有 type === 'auto' 任务；全部任务完成后 next.stageIndex += 1 并写入 executed
}

function dispatchAction(prevState, action, target, detail = '', actor = 'player') {
  const next = structuredClone(prevState)
  const executed = [], rejected = []
  // 1) 特定规则强校验（move / use / toggle_phone / toggle_presence / sleep 等）→ return { state: next, executed, rejected, mode: 'rule' }
  // 2) 开放双轨兜底（未命中时绝不报错）：
  const summary = String(detail || '').trim() || `${NPCS[actor]?.name || '你'}${action}${target ? `（${target}）` : ''}`
  next.currentAction = summary
  executed.push(`自由行动：${summary}`)
  addMemory(next, summary, ['自由行动'])
  return { state: next, executed, rejected, mode: 'freeform' }
}

// ==================== [业务填空 3] 四层 0 字隔离 ====================
function buildIsolatedContext(state) {
  const perceptions = [], activeModules = [], isolatedModules = []
  // 必注入：当前场景与时间、当前在场 NPC
  // 条件注入（正常时放入 isolatedModules 实现 0 字隔离）：告急生理状态、危机预警、打开时的虚拟场景
  // 默认隔离：离场 NPC、历史记忆库 memories
  const sceneKey = activeSceneId(state)
  const sceneTools = SCENE_TOOLS[sceneKey] || []
  return {
    perceptionBlock: perceptions.join('\n'),
    affordanceBlock: '...',
    sceneToolsBlock: sceneTools.map((t) => `- ${t.signature}：${t.desc}`).join('\n'),
    report: { activeScene: sceneKey, activeModules, isolatedModules, sceneTools: sceneTools.map((t) => ({ name: t.name, signature: t.signature })) },
  }
}

// ==================== [固定底座 - 照抄勿改] 恒定前缀 Agent + 三路径 gameMode ====================
const DIRECTOR_SYSTEM = [
  '你是<游戏名>的共用演出 Agent，扮演当前在场的所有 NPC。',
  '所有时间、数值、背包、掷骰均由程序模拟，你不要自己算数字。',
  '固定工具：self_act / item_act / social_act（开放双轨）、use_scene_tool（调末尾场景工具）、feel（调信任/好感）、recall（查记忆库）、speak（输出旁白与在场 NPC 台词，禁止离场人物开口）、submit_choices（仅候选项工单时调用）。',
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

  // 注册恒定前缀成员：固定 8 工具，整局永不修改
  tavern.member({
    name: 'director',
    title: '<游戏名>演出 Agent',
    system: DIRECTOR_SYSTEM,
    tools: [
      // self_act / item_act / social_act → execute: async (args) => runPhysical(args)
      // use_scene_tool → 从 SCENE_TOOLS[activeSceneId(slot.state)] 查找并执行，找不到则 reject
      // feel / recall / speak / submit_choices → 直接参考 examples/program-driven-game/plugin/index.mjs
    ],
  })

  tavern.gameMode({
    name: '<玩法名>', // 必须与 card.json 中 gameMode 的冒号后半段一致
    title: '<游戏标题>',
    version: 1,
    async create() {
      return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] })
    },
    async advance({ gameId, state, input, signal, agent }) {
      const payload = input && typeof input === 'object' ? input : {}
      const kind = payload.kind === 'chat' ? 'chat' : payload.kind === 'generate-choices' ? 'generate-choices' : 'ui-action'
      // 路径 0: kind === 'generate-choices' → tavern.runTask({ gameId, member: 'director', history: 'conversation', ephemeral: true, fromUser: true, ... })
      // 路径 A: kind === 'ui-action' → 直接走 SCENE_TOOLS 或 dispatchAction（0 LLM），结果推入 pendingForAgent
      // 路径 B: kind === 'chat' → turnStorage.run(slot, () => tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt: playerText, context: ephemeralContext, signal, acceptWithoutText: true }))
      // 出口全部用 return toCleanJson({ state: ..., events: [...] })
    },
    project({ state }) {
      return toCleanJson({ state, presentNpcs: getPresentNpcs(state), /* 前端展示所需投影 */ })
    },
  })
}
```

---

## 3. `plugin/client.js`（全屏 UI 最小骨架）

```js
window.__ModuleLoader__.load({
  id: '<插件名>',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    return {
      name: '<插件名>',
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || typeof ui.registerGameModeView !== 'function') return

        function exitToTavern() {
          if (typeof document === 'undefined') return
          document.querySelector('.dsh-tavern-game-page > .page-nav button')?.click()
        }

        // [固定底座 - 照抄勿改] 真全屏覆盖整个视口，盖住宿主顶栏与停止/回退按钮
        const FULLSCREEN_STYLE = {
          position: 'fixed', inset: 0, zIndex: 10001, width: '100vw', height: '100vh',
          boxSizing: 'border-box', background: '#0b121c', color: '#e8f1f8', overflow: 'hidden',
        }

        function Lobby({ busy, start }) {
          return h('div', { style: { ...FULLSCREEN_STYLE, display: 'flex', alignItems: 'center', justifyContent: 'center' } },
            h('button', { style: { position: 'absolute', top: 16, right: 16 }, onClick: exitToTavern }, '退出'),
            h('button', { disabled: busy, onClick: () => start() }, busy ? '载入中…' : '开始游戏'))
        }

        function GameView({ data, busy, error, resume, advance }) {
          const state = data?.state
          if (!state) return h('div', { style: FULLSCREEN_STYLE }, '载入中…')
          // 根容器必须应用 FULLSCREEN_STYLE（position: fixed; inset: 0; z-index: 10001; width: 100vw; height: 100vh）
          // 1) 按钮调用 advance({ kind: 'ui-action', action, target, label }) 或 advance({ kind: 'ui-action', sceneTool, params, label })
          // 2) 对话发送 advance({ kind: 'chat', text })
          // 3) 生成候选项 advance({ kind: 'generate-choices' })
          // 4) 游戏顶栏放一个轻量「退出」按钮调用 exitToTavern()，不要保留宿主的停止/回退栏
          // 5) 必须提供「🧠 隔离」页签展示 state.lastTrace.isolation 与 promptPreview
          // 6) 静态图片必须用 ui.assetUrl('文件名.webp')（不要带 assets/ 前缀）
        }

        ui.registerGameModeView({ name: '<玩法名>', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
```

---

## 4. `card.json` 与 `dsh.json` 关键字段

```json
// card.json -> data.extensions.dsh_tavern
{
  "schemaVersion": 1,
  "assetBindings": { "boundPackIds": [] },
  "stage": { "enabled": false },
  "gameMode": "<插件名>:<玩法名>"
}
```

```json
// dsh.json
{
  "format": "dshcard",
  "formatVersion": 1,
  "card": { "version": "1.0.0", "title": "<游戏标题>", "author": "<作者>" },
  "requires": { "tavernApi": 2 },
  "plugins": [
    { "name": "<插件名>", "path": "plugins/<插件名>/", "purpose": "<一句话说明>" }
  ]
}
```
