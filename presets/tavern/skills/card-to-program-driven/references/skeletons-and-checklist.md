# 抽象代码骨架与 10 条迁移红线

> 以下骨架全部使用 `__PLACEHOLDER__` 占位符，**严禁照抄占位名或塞入无关题材字段**。请用从原卡中审计提炼出的领域模型完整替换。

## 一、`plugin/package.json` 最小清单

```json
{
  "name": "__PLUGIN_ID__",
  "version": "1.0.0",
  "main": "index.mjs",
  "dshTavern": {
    "apiVersion": 2,
    "client": "client.js",
    "capabilities": ["gameMode"]
  }
}
```

## 二、`plugin/index.mjs` 通用引擎骨架

```js
import { AsyncLocalStorage } from 'node:async_hooks'

export const name = '__PLUGIN_ID__'
export const inject = ['tavern']

// 1. 从原卡世界书提炼的静态目录（阶段、事件、地点/项目、里程碑）
const STAGES = [
  // { index: 0, id: '__STAGE_0__', title: '...', badge: '阶段 1/N', hint: '...' },
]
const MILESTONES = [
  // { id: 'ms_auto_1', stageIndex: 0, type: 'auto', title: '...', check: (s) => ... },
  // { id: 'ms_llm_1',  stageIndex: 0, type: 'llm',  title: '...', minStep: 2, hint: '...' },
]
const CATALOG = { stages: STAGES, milestones: MILESTONES /* , ...从原卡提炼的其他静态表 */ }

const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const toCleanJson = (v) => JSON.parse(JSON.stringify(v))
const getStage = (s) => STAGES[clamp(s.stageIndex ?? 0, 0, STAGES.length - 1)]

// 2. 统一子系统总线（按原卡核心玩法拆分 3-6 个子系统）
const SUBSYSTEMS = [
  {
    id: '__SUBSYSTEM_CORE__',
    onTick(state, executed) { /* 周期/时间推进与数值结算（0 Token） */ },
    injectPrompt(state) { /* 返回简短状态描述；无须模型感知时返回 '' */ return '' },
    getTools(state) { /* 仅在满足条件时返回临时工具定义，否则返回 [] */ return [] },
  },
  {
    id: 'stage-progress',
    injectPrompt(state) {
      const st = getStage(state)
      const readyLlm = MILESTONES.filter(
        (m) => m.stageIndex === st.index && m.type === 'llm' && !state.completedMilestones?.[m.id] && (state.step || 0) >= (m.minStep || 0)
      )
      const toolHint = readyLlm.length
        ? `；可汇报里程碑：${readyLlm.map((m) => `「${m.title}」(id="${m.id}")`).join('、')}（仅当剧情真实达成时调 use_scene_tool）`
        : ''
      return `- 当前阶段：【${st.badge} · ${st.title}】${st.hint}${toolHint}`
    },
    getTools(state) {
      const st = getStage(state)
      const readyLlm = MILESTONES.filter(
        (m) => m.stageIndex === st.index && m.type === 'llm' && !state.completedMilestones?.[m.id] && (state.step || 0) >= (m.minStep || 0)
      )
      if (!readyLlm.length) return []
      return [{
        name: 'complete_milestone',
        signature: `complete_milestone({ milestoneId: ${readyLlm.map((m) => `"${m.id}"`).join('|')}, summary: string })`,
        desc: '当玩家在剧情对话中真实达成阶段软里程碑时汇报',
        execute(params, next, executed, rejected) {
          const def = readyLlm.find((m) => m.id === String(params?.milestoneId || '').trim())
          if (!def) { rejected.push('当前没有匹配的待汇报里程碑'); return }
          next.completedMilestones[def.id] = { step: next.step, summary: String(params?.summary || def.title).slice(0, 60) }
          executed.push(`🏆 达成里程碑：「${def.title}」`)
        },
      }]
    },
  },
]

const getActiveDynamicTools = (state) => SUBSYSTEMS.flatMap((s) => s.getTools?.(state) || [])

// 3. 差分注入（无变化 0 Token）
function buildPromptDiff(state) {
  const prev = state.injectedSnapshots || {}
  const nextSnapshots = {}
  const blocks = []
  for (const s of SUBSYSTEMS) {
    const curText = String(s.injectPrompt?.(state) || '').trim()
    const sig = curText // 高频变化子系统可自定义粗粒度签名，避免每轮重复注入
    nextSnapshots[s.id] = curText ? sig : ''
    if (curText && sig !== prev[s.id]) blocks.push(`[挂载 · ${s.id}]\n${curText}`)
  }
  const toolsBlock = getActiveDynamicTools(state).map((t) => `- ${t.signature}：${t.desc}`).join('\n')
  nextSnapshots.tools = toolsBlock
  if (toolsBlock && toolsBlock !== prev.tools) blocks.push(`[挂载 · 临时工具（通过 use_scene_tool 调用）]\n${toolsBlock}`)
  return { blocks, nextSnapshots }
}

function evaluateMilestones(next, executed) {
  let progressed = true
  while (progressed) {
    progressed = false
    const ms = MILESTONES.filter((m) => m.stageIndex === getStage(next).index)
    if (!ms.length) break
    for (const m of ms) {
      if (m.type === 'auto' && !next.completedMilestones[m.id] && m.check(next)) {
        next.completedMilestones[m.id] = { step: next.step }
        executed.push(`🎯 自动达成里程碑：「${m.title}」`)
      }
    }
    if (ms.every((m) => Boolean(next.completedMilestones[m.id])) && next.stageIndex < STAGES.length - 1) {
      next.stageIndex += 1
      const st = getStage(next)
      executed.push(`✨ 阶段跃迁：进入【${st.badge} · ${st.title}】！`)
      progressed = true
    }
  }
}

function createInitialState() {
  return {
    step: 0,
    protagonistName: '__PROTAGONIST_NAME__',
    stageIndex: 0,
    completedMilestones: {},
    pendingForAgent: [],
    injectedSnapshots: {},
    choices: [],
    history: [{ id: 'init', step: 0, kind: 'chat', playerText: '', narration: '__FIRST_MES__', executed: [], rejected: [], usedAi: false }],
  }
}

function dispatchAction(prevState, action, target, params = {}) {
  const next = structuredClone(prevState)
  const executed = [], rejected = []
  // 根据原卡玩法分派确定性程序动作，最后调用 evaluateMilestones(next, executed)
  return { state: next, executed, rejected }
}

const DIRECTOR_SYSTEM = [
  '你是《__CARD_TITLE__》的叙事导演与角色扮演者，主角名叫「__PROTAGONIST_NAME__」。',
  '所有数值、周期时钟、事件触发与阶段门槛均由程序 0 Token 精确结算，你不要自己算账或输出状态栏。',
  '【继承自原卡的核心叙事原则】',
  '1. __STYLE_RULE_1__',
  '2. __STYLE_RULE_2__',
  '3. 直接输出 80~200 字自然叙事正文与人物对话，无需调用任何“说话”工具。',
  '【你的硬状态工具（仅在剧情产生明确硬变更时调用）】',
  '1. __CORE_TOOL_1__ ...',
  '2. use_scene_tool({ tool, params })：调用临时挂载的场景/里程碑工具。',
].join('\n')

export function apply(ctx) {
  const tavern = ctx.tavern
  if (!tavern || !tavern.capabilities?.gameMode) return

  const turnStorage = new AsyncLocalStorage()
  let fallbackSlot = null
  const getSlot = () => turnStorage.getStore() || fallbackSlot

  tavern.member({
    name: 'director',
    title: '__DIRECTOR_TITLE__',
    system: DIRECTOR_SYSTEM,
    tools: [
      /* 2-5 个强类型硬状态工具 + use_scene_tool */
    ],
  })

  tavern.member({
    name: 'choice-advisor',
    title: '策略与行动顾问',
    system: '根据当前局势、未完成里程碑与可用动作白名单，只调用一次 submit_choices({ choices }) 提交 3 条候选项。',
    tools: [{
      name: 'submit_choices',
      description: '提交 3 条结构化候选项（kind="action" 或 "chat"）',
      parameters: {
        type: 'object',
        properties: {
          choices: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['chat', 'action'] },
                label: { type: 'string' },
                text: { type: 'string' },
                action: { type: 'string' },
                target: { type: 'string' },
              },
              required: ['kind', 'label'],
            },
          },
        },
        required: ['choices'],
      },
      execute: async (args) => {
        const slot = getSlot()
        if (!slot) return { ok: false }
        // 校验 action 是否在当回合白名单中，写入 slot.choices（最多 3 条）
        return { ok: true }
      },
    }],
  })

  tavern.gameMode({
    name: '__MODE_NAME__',
    title: '__CARD_TITLE__',
    version: 1,
    async create() {
      return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] })
    },
    async advance({ gameId, state, input, signal, agent }) {
      // 处理 generate-choices / ui-action（选择性触发 LLM） / chat 三条分支
      // 调用 tavern.runTask({ gameId, member, history: 'conversation', fromUser: true, prompt, signal, acceptWithoutText: true })
      // 并用 agent 回调做无 tavern.runTask 时的单测兜底
      return toCleanJson({ state, events: [] })
    },
    project({ state }) {
      return toCleanJson({ state, stage: getStage(state), catalog: CATALOG })
    },
  })
}
```

## 三、`plugin/client.js` 真全屏 UMD 骨架

```js
window.__ModuleLoader__.load({
  id: '__PLUGIN_ID__',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    function exitToTavern() {
      if (typeof document === 'undefined') return
      document.querySelector('.dsh-tavern-game-page > .page-nav button')?.click()
    }

    return {
      register(ui) {
        // 1. 注入唯一 style 标签（.xx-root 必须 position: fixed; inset: 0; z-index: 10001）
        // 2. Lobby({ onStart, busy })：开场封面 + 开始按钮 + 返回酒馆
        // 3. GameView({ view, onAction, busy })：
        //    - 左侧舞台：HUD + 消息流（含可折叠结算日志）+ 建议胶囊/多选组合 + 输入框
        //    - 中间可拖拽分隔条（pointermove 动态改右侧栏宽度 320~740px）
        //    - 右侧面板：顶部只读摘要 + 3~4 个按原卡玩法划分的功能页签
        ui.registerGameModeView({ name: '__MODE_NAME__', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
```

## 四、打包配置 (`card.json` & `dsh.json`)

- `card.json` 必须满足：
  - `spec: "chara_card_v3"`, `spec_version: "3.0"`
  - `data.extensions.dsh_tavern.gameMode = "__PLUGIN_ID__:__MODE_NAME__"`
  - `data.extensions.dsh_tavern.stage = { enabled: false }`
  - 移除已被程序接管的 MVU 变量更新世界书与状态栏正则脚本，避免重复注入。
- `dsh.json` 必须满足：
  - `format: "dshcard"`, `formatVersion: 1`, `requires: { tavernApi: 2 }`
  - `plugins: [{ name: "__PLUGIN_ID__", path: "plugins/__PLUGIN_ID__/", purpose: "..." }]`

## 五、10 条迁移交付红线（逐条核验）

1. **ID 严格对齐**：`plugin/package.json` 的 `name`、`plugin/index.mjs` 的 `export const name`、`plugin/client.js` 的 `window.__ModuleLoader__.load({ id })`、`dsh.json` 的 `plugins[0].name` 与 `card.json` 的 `gameMode` 前缀必须完全一致。
2. **绝不残留 MVU 算账提示词**：`DIRECTOR_SYSTEM` 与 `card.json` 中不得残留变量更新公式、XML/JSON 状态块格式或全量世界书文本。
3. **严禁 `speak` 工具**：主演出 Agent 必须直接输出叙事正文与对话，工具仅用于硬状态写回与临时里程碑汇报。
4. **差分注入必须生效**：静态或未变化的子系统不得每轮重复拼接进 `prompt`。
5. **视野与时间线隔离**：未解锁阶段、未到达时间线或角色不在场的信息不得提前泄露给 LLM。
6. **状态栏纯只读**：右侧顶部仪表盘只展示状态与高优告警，不放直接修改数值的调试按钮。
7. **高频 UI 动作 0 Token**：常规操作静默结算并入 `pendingForAgent`，仅在关键转折或附带对话时调 LLM。
8. **真全屏与可拖拽分栏**：`client.js` 根节点覆盖 `100vw × 100vh`，右侧面板支持鼠标/触控拖拽调宽，并提供「返回酒馆」按钮。
9. **干净序列化**：`create` / `advance` / `project` 返回对象全部经过 `JSON.parse(JSON.stringify(...))`，不携带函数或不可序列化引用。
10. **语法与冒烟双通过**：交付前必须对 `index.mjs`、`client.js` 运行 `node --check`，并跑通一次无报错的 `create → ui-action → project` 冒烟脚本。
