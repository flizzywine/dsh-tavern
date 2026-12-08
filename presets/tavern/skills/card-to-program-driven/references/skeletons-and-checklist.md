# 权威宿主接口契约、抽象骨架与一键打包

> **重要**：本文档中的全部接口签名与校验规则均已在当前 DSH Tavern 宿主实测通过。**严禁翻查宿主源码**，直接按本手册落盘并用 `tavern_pack_dshcard` 一键验收打包。

## 一、`plugin/package.json` 精确清单

```json
{
  "name": "__PLUGIN_ID__",
  "version": "1.0.0",
  "description": "__CARD_TITLE__ 程序主导型游戏引擎",
  "type": "module",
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

- `name` 仅使用小写字母、数字、连字符（如 `my-card-sim`）。
- `gameMode` 必须满足正则 `/^[^\s:]{1,128}:[a-z][a-z0-9._-]{0,63}$/`，格式为 `"__PLUGIN_ID__:__MODE_NAME__"`。

## 二、服务端宿主接口契约 (`plugin/index.mjs`)

1. **导出**：`export const name = '__PLUGIN_ID__'`、`export const inject = ['tavern']`、`export function apply(ctx)`。
2. **成员注册**：`tavern.member({ name, title, system, tools })`。
   - `director`：严禁注册 `speak` 工具；只注册 2–5 个强类型硬状态工具 + `use_scene_tool`。
   - `choice-advisor`：必须注册 `submit_choices` 工具，提交结构化 `{ kind: 'action' | 'chat', label, action, target, text }[]`（最多 3–4 条，校验 `action` 白名单）。
3. **成员调用（标准写法 + 离线单测兜底）**：
   ```js
   const llmRes = await turnStorage.run(slot, () =>
     typeof tavern.runTask === 'function'
       ? tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt, context, signal, acceptWithoutText: true })
       : (typeof agent === 'function' ? agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt }) : { text: '' })
   )
   ```
4. **游戏模式注册 & 统一 `state.history`**：
   ```js
   tavern.gameMode({
     name: '__MODE_NAME__',
     title: '__CARD_TITLE__',
     version: 1,
     async create() {
       return toCleanJson({
         state: {
           step: 0, protagonistName: '__PROTAGONIST_NAME__', stageIndex: 0,
           completedMilestones: {}, pendingForAgent: [], injectedSnapshots: {}, choices: [],
           history: [{ id: 'init', step: 0, kind: 'chat', playerText: '', narration: '__FIRST_MES__', executed: [], rejected: [], usedAi: false }],
           // ...原卡状态字段
         },
         events: [{ type: 'game-started', at: Date.now() }],
       })
     },
     async advance({ gameId, state, input, signal, agent }) {
       // 处理 generate-choices / ui-action / chat 三条分支，每回合把 { id, step, kind, playerText, narration, executed, rejected, usedAi } 追加进 state.history（保留最近 40 条）
       return toCleanJson({ state: nextState, events })
     },
     project({ state }) {
       return toCleanJson({ state, stage: getStage(state), catalog: CATALOG })
     },
   })
   ```

## 三、浏览器端宿主接口契约 (`plugin/client.js`)

只使用下面这一种标准 UMD 写法，并完整实现 4 项标配体验（真全屏分栏、统一 `history` 含玩家气泡与可折叠结算明细、暂存动作胶囊 + 对话多选组合 `selectedChats`、顶部只读摘要与返回酒馆）：

```js
window.__ModuleLoader__.load({
  id: '__PLUGIN_ID__',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const STYLE_ID = '__PLUGIN_ID__-styles'

    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = `
        .gm-root { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; padding: 12px; overflow: hidden; }
        .gm-resizer { width: 12px; flex-shrink: 0; cursor: col-resize; display: flex; align-items: center; justify-content: center; user-select: none; touch-action: none; }
        .gm-lobby { position: fixed; inset: 0; z-index: 10001; width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
      `
      document.head.appendChild(style)
    }

    function exitToTavern() {
      if (typeof document === 'undefined') return
      document.querySelector('.dsh-tavern-game-page > .page-nav button')?.click()
    }

    return {
      name: '__PLUGIN_ID__',
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || typeof ui.registerGameModeView !== 'function') return
        ensureStyles()
        // Lobby 真实 Props：{ busy, start }
        function Lobby({ busy, start }) {
          return h('div', { className: 'gm-lobby' },
            h('button', { disabled: busy, onClick: () => start?.() }, busy ? '启动中…' : '开始游戏'),
            h('button', { onClick: exitToTavern }, '返回酒馆'),
          )
        }
        // GameView 真实 Props：{ data, busy, error, resume, advance }
        // data 即服务端 project({ state }) 的返回值；advance(input) 触发服务端 advance({ input })
        function GameView({ data, busy, error, resume, advance }) {
          const state = data?.state || {}
          const [draft, setDraft] = React.useState('')
          const [stagedAction, setStagedAction] = React.useState(null)
          const [selectedChats, setSelectedChats] = React.useState([])
          const [openLogs, setOpenLogs] = React.useState({})
          const [rightW, setRightW] = React.useState(420)
          const toggleChat = (txt) => setSelectedChats((p) => p.includes(txt) ? p.filter((x) => x !== txt) : [...p, txt])
          const handleSend = () => {
            if (busy) return
            const merged = [...selectedChats, draft.trim()].filter(Boolean).join(' ')
            if (stagedAction) {
              advance?.({ kind: 'ui-action', action: stagedAction.action, target: stagedAction.target || '', label: stagedAction.label, text: merged })
              setStagedAction(null); setSelectedChats([]); setDraft(''); return
            }
            if (!merged) return
            advance?.({ kind: 'chat', text: merged })
            setSelectedChats([]); setDraft('')
          }
          // 渲染 state.history（playerText 气泡 + narration 气泡 + openLogs[item.id] 可折叠结算日志）
          // 渲染 choices（action -> 切换 stagedAction 暂存胶囊；chat -> toggleChat 多选拼装）
          // 渲染 .gm-resizer（pointermove 调 rightW 320~720px）+ 右侧只读摘要 & 3~4 页签
          return h('div', { className: 'gm-root' }, /* ... */)
        }
        ui.registerGameModeView({ name: '__MODE_NAME__', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
```

## 四、一键验收与打包 (`tavern_pack_dshcard`)

写完 `package.json`、`index.mjs`、`client.js` 后，**直接调用内置工具 `tavern_pack_dshcard`**（不要再写 `pack.mjs`）：

```json
{
  "pluginDir": "materials/dshcard-__PLUGIN_ID__/plugins/__PLUGIN_ID__",
  "output": "materials/dshcard-__PLUGIN_ID__/__CARD_TITLE__.dshcard",
  "gameMode": "__PLUGIN_ID__:__MODE_NAME__",
  "title": "__CARD_TITLE__",
  "sourceCard": "cards/__SOURCE_FILE__.json",
  "description": "__CLEAN_DESCRIPTION__",
  "personality": "__CLEAN_PERSONALITY__",
  "scenario": "__CLEAN_SCENARIO__",
  "firstMes": "__FIRST_MES__",
  "tags": ["程序主导", "全屏游戏", "DSHT"],
  "purpose": "__PURPOSE__"
}
```

工具会自动完成：① `pluginManifestProblem` 校验、② `node --check` 语法检查、③ 4 处 ID 对齐检查、④ 离线导入冒烟与红线断言（禁 `speak`、`submit_choices`、`state.history`、纯 JSON 序列化）、⑤ 自动继承 `sourceCard` 封面图、⑥ 生成标准 `.dshcard`。返回 `ok: true` 即立即交付。
