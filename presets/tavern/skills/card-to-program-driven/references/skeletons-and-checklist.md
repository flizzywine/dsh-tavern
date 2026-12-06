# 权威宿主接口契约、抽象骨架与零依赖打包

> **重要**：本文档中的全部宿主接口签名、校验规则、前端 Props 与零依赖打包代码均已在当前 DSH Tavern 宿主实测通过。**严禁再去翻查宿主源码确认接口**，直接按本手册实现即可。

## 一、`plugin/package.json` 精确清单（不要改字段名）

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

- `name` 仅使用小写字母、数字、连字符（如 `my-card-sim`），严禁含空格、冒号或中文。
- `card.json` 中的 `extensions.dsh_tavern.gameMode` 必须满足正则 `/^[^\s:]{1,128}:[a-z][a-z0-9._-]{0,63}$/`，格式为 `"__PLUGIN_ID__:__MODE_NAME__"`。

## 二、服务端宿主接口契约 (`plugin/index.mjs`)

1. **模块导出**：`export const name = '__PLUGIN_ID__'`、`export const inject = ['tavern']`、`export function apply(ctx) { const tavern = ctx.tavern; if (!tavern || !tavern.capabilities?.gameMode) return; ... }`。
2. **注册 Agent 成员**：`tavern.member({ name, title, system, tools })`，其中每个 tool 为 `{ name, description, parameters, execute: async (args) => ({ ok: true, ... }) }`。
3. **调用 Agent 成员（标准写法 + 离线单测兜底）**：
   ```js
   const llmRes = await turnStorage.run(slot, () =>
     typeof tavern.runTask === 'function'
       ? tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt, context, signal, acceptWithoutText: true })
       : (typeof agent === 'function' ? agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt }) : { text: '' })
   )
   const resText = String(llmRes?.text || '').trim()
   ```
4. **注册游戏模式**：
   ```js
   tavern.gameMode({
     name: '__MODE_NAME__',
     title: '__CARD_TITLE__',
     version: 1,
     async create() {
       return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] })
     },
     async advance({ gameId, state, input, signal, agent }) {
       // input 由前端 onAction(payload) 传入：{ kind: 'chat' | 'ui-action' | 'generate-choices', ... }
       // 必须返回可序列化纯 JSON：{ state: nextState, events: [...] }
       return toCleanJson({ state: nextState, events })
     },
     project({ state }) {
       // 返回给前端 GameView 的 view 对象（纯 JSON，禁止含函数）
       return toCleanJson({ state, stage: getStage(state), catalog: CATALOG })
     },
   })
   ```

### 完整服务端结构骨架

```js
import { AsyncLocalStorage } from 'node:async_hooks'

export const name = '__PLUGIN_ID__'
export const inject = ['tavern']

const STAGES = [/* { index: 0, id: 's0', title: '...', badge: '阶段 1/N', hint: '...' } */]
const MILESTONES = [
  /* { id: 'ms_auto', stageIndex: 0, type: 'auto', title: '...', check: (s) => ... }, */
  /* { id: 'ms_llm',  stageIndex: 0, type: 'llm',  title: '...', minStep: 2, hint: '...' }, */
]
const CATALOG = { stages: STAGES, milestones: MILESTONES /* , ...原卡静态目录 */ }

const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const toCleanJson = (v) => JSON.parse(JSON.stringify(v))
const getStage = (s) => STAGES[clamp(s.stageIndex ?? 0, 0, STAGES.length - 1)]

const SUBSYSTEMS = [
  // 按原卡核心玩法拆分 3-6 个子系统：每个按需实现 onTick / injectPrompt / getTools
]

const getActiveDynamicTools = (state) => SUBSYSTEMS.flatMap((s) => s.getTools?.(state) || [])

function buildPromptDiff(state) {
  const prev = state.injectedSnapshots || {}
  const nextSnapshots = {}
  const blocks = []
  for (const s of SUBSYSTEMS) {
    const curText = String(s.injectPrompt?.(state) || '').trim()
    const sig = curText
    nextSnapshots[s.id] = curText ? sig : ''
    if (curText && sig !== prev[s.id]) blocks.push(`[挂载 · ${s.id}]\n${curText}`)
  }
  const toolsBlock = getActiveDynamicTools(state).map((t) => `- ${t.signature}：${t.desc}`).join('\n')
  nextSnapshots.tools = toolsBlock
  if (toolsBlock && toolsBlock !== prev.tools) blocks.push(`[挂载 · 临时工具（通过 use_scene_tool 调用）]\n${toolsBlock}`)
  return { blocks, nextSnapshots }
}
```

## 三、浏览器端宿主接口契约 (`plugin/client.js`)

**只使用下面这一种标准 UMD 写法**（不要混用其他插件注入方式）：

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
        /* 补充贴合原卡题材的配色与卡片样式 */
      `
      document.head.appendChild(style)
    }

    function exitToTavern() {
      if (typeof document === 'undefined') return
      document.querySelector('.dsh-tavern-game-page > .page-nav button')?.click()
    }

    return {
      register(ui) {
        ensureStyles()
        // Lobby Props：{ onStart, busy }
        function Lobby({ onStart, busy }) {
          return h('div', { className: 'gm-lobby' },
            h('button', { disabled: busy, onClick: () => onStart?.() }, busy ? '启动中…' : '开始游戏'),
            h('button', { onClick: exitToTavern }, '返回酒馆'),
          )
        }
        // GameView Props：{ view, onAction, busy }
        // view 即服务端 project({ state }) 的返回值；onAction(payload) 触发服务端 advance({ input: payload })
        // 必须包含 4 项标配体验：
        // 1. 统一渲染 state.history（每条含 playerText 玩家气泡、narration 叙事气泡、里程碑高亮条、openLogs[item.id] 可折叠程序结算明细）
        // 2. choice-advisor 候选项支持：kind==='action' 点击切换 stagedAction 暂存胶囊（可附带输入框台词一起发送），kind==='chat' 点击多选拼装 selectedChats
        // 3. 中间可拖拽分隔条（pointermove 动态调节 rightW 在 320~720px）
        // 4. 右侧顶部只读状态摘要 + 3~4 个功能页签
        function GameView({ view, onAction, busy }) {
          const state = view?.state || {}
          const [draft, setDraft] = React.useState('')
          const [stagedAction, setStagedAction] = React.useState(null)
          const [selectedChats, setSelectedChats] = React.useState([])
          const [openLogs, setOpenLogs] = React.useState({})
          const [rightW, setRightW] = React.useState(420)
          const handleSend = () => {
            if (busy) return
            const merged = [...selectedChats, draft.trim()].filter(Boolean).join(' ')
            if (stagedAction) {
              onAction?.({ kind: 'ui-action', action: stagedAction.action, target: stagedAction.target || '', label: stagedAction.label, text: merged })
              setStagedAction(null); setSelectedChats([]); setDraft(''); return
            }
            if (!merged) return
            onAction?.({ kind: 'chat', text: merged })
            setSelectedChats([]); setDraft('')
          }
          return h('div', { className: 'gm-root' }, /* 左侧舞台 + .gm-resizer + 右侧控制台 */)
        }
        ui.registerGameModeView({ name: '__MODE_NAME__', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
```

## 四、零依赖 `.dshcard` 打包与一键冒烟脚本

把插件写在 `materials/dshcard-__PLUGIN_ID__/plugins/__PLUGIN_ID__/` 后，用 1 条 `pwsh` 命令同时完成 **语法检查 + 离线冒烟 + 纯 Node.js ZIP 打包**（绝不依赖宿主内部模块，也不用 `Compress-Archive`）：

```js
// 保存为 materials/dshcard-__PLUGIN_ID__/pack.mjs 后执行：node pack.mjs
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ID = '__PLUGIN_ID__'
const MODE_NAME = '__MODE_NAME__'
const CARD_TITLE = '__CARD_TITLE__'
const SOURCE_CARD_STEM = '__SOURCE_FILE__' // 如原卡是 cards/商业.json，填 "商业" 以自动继承同名封面

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function makeZip(entries) {
  const lp = [], cp = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.path.replace(/\\/g, '/'), 'utf8')
    const raw = Buffer.isBuffer(e.content) ? e.content : Buffer.from(e.content, 'utf8')
    const comp = zlib.deflateRawSync(raw)
    const crc = crc32(raw)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6)
    lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18)
    lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26)
    lp.push(lh, name, comp)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24)
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42)
    cp.push(ch, name)
    offset += lh.length + name.length + comp.length
  }
  const cd = Buffer.concat(cp)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...lp, cd, eocd])
}

// 1. 离线冒烟 + 红线自动断言（Windows 必须用 pathToFileURL）
const pluginDir = path.join(here, 'plugins', PLUGIN_ID)
const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
const clientSrc = fs.readFileSync(path.join(pluginDir, 'client.js'), 'utf8')
const mod = await import(pathToFileURL(path.join(pluginDir, 'index.mjs')).href)
if (pkg.name !== PLUGIN_ID || mod.name !== PLUGIN_ID || !clientSrc.includes(`id: '${PLUGIN_ID}'`) && !clientSrc.includes(`id: "${PLUGIN_ID}"`)) {
  throw new Error('红线 1 失败：插件 ID 未对齐')
}
let gm = null, members = []
mod.apply({ tavern: { capabilities: { gameMode: true }, member: (m) => members.push(m), gameMode: (g) => { gm = g } } })
if (!gm || gm.name !== MODE_NAME || members.length < 1) throw new Error('gameMode/member 注册失败')
if (members.some((m) => (m.tools || []).some((t) => t.name === 'speak'))) throw new Error('红线 3 失败：禁止注册 speak 工具')
const advisor = members.find((m) => m.name === 'choice-advisor')
if (advisor && !(advisor.tools || []).some((t) => t.name === 'submit_choices')) throw new Error('红线失败：choice-advisor 必须通过 submit_choices 工具提交结构化候选项')
let { state } = await gm.create()
if (!Array.isArray(state?.history)) throw new Error('红线失败：state.history 必须是统一回合历史数组')
const view = gm.project({ state })
if (!view || !view.state) throw new Error('project() 返回异常')
console.log('ALL CHECKS PASSED:', { pluginId: PLUGIN_ID, mode: gm.name, members: members.map((m) => m.name), historyLen: state.history.length })

// 2. 自动检测并继承原卡封面图（若存在）
const extraEntries = [], assets = []
for (const ext of ['webp', 'png', 'jpg', 'jpeg']) {
  const candidate = path.resolve(here, '..', '..', 'cards', `${SOURCE_CARD_STEM}.${ext}`)
  if (fs.existsSync(candidate)) {
    extraEntries.push({ path: `assets/icon/images/main.${ext}`, content: fs.readFileSync(candidate) })
    assets.push({ type: 'icon', uri: `embeded://assets/icon/images/main.${ext}`, name: 'main', ext })
    break
  }
}

// 3. 组装 card.json + dsh.json + 插件文件并输出 .dshcard
const card = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: CARD_TITLE,
    description: '__CLEAN_DESCRIPTION__',
    personality: '__CLEAN_PERSONALITY__',
    scenario: '__CLEAN_SCENARIO__',
    first_mes: '__FIRST_MES__',
    mes_example: '',
    creator_notes: '程序主导型 AI 游戏卡包（由原卡迁移改写）',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['程序主导', '全屏游戏', 'DSHT'],
    creator: '__CREATOR__',
    character_version: '1.0.0',
    alternate_greetings: [],
    extensions: {
      dsh_tavern: {
        schemaVersion: 1,
        assetBindings: { boundPackIds: [] },
        stage: { enabled: false },
        gameMode: `${PLUGIN_ID}:${MODE_NAME}`,
      },
    },
    assets,
  },
}
const manifest = {
  format: 'dshcard',
  formatVersion: 1,
  card: { version: '1.0.0', title: CARD_TITLE, author: '__CREATOR__' },
  requires: { tavernApi: 2 },
  plugins: [{ name: PLUGIN_ID, path: `plugins/${PLUGIN_ID}/`, purpose: '__PURPOSE__' }],
}
const entries = [
  { path: 'card.json', content: JSON.stringify(card, null, 2) },
  { path: 'dsh.json', content: JSON.stringify(manifest, null, 2) },
  ...extraEntries,
  ...fs.readdirSync(pluginDir).map((f) => ({ path: `plugins/${PLUGIN_ID}/${f}`, content: fs.readFileSync(path.join(pluginDir, f)) })),
]
const outPath = path.join(here, `${CARD_TITLE}.dshcard`)
fs.writeFileSync(outPath, makeZip(entries))
console.log('PACKED OK:', outPath, entries.map((e) => e.path))
```

## 五、10 条迁移交付红线（逐条核验）

1. **ID 严格对齐**：`package.json` 的 `name`、`index.mjs` 的 `export const name`、`client.js` 的 `window.__ModuleLoader__.load({ id })`、`dsh.json` 的 `plugins[0].name` 与 `card.json` 的 `gameMode` 前缀完全一致。
2. **绝不残留 MVU 算账提示词**：`DIRECTOR_SYSTEM` 与 `card.json` 中不得残留变量更新公式、JSON 状态块格式或全量世界书文本。
3. **严禁 `speak` 工具**：主演出 Agent 直接输出叙事正文与对话，工具仅用于硬状态写回与临时里程碑汇报。
4. **差分注入生效**：未变化的子系统不得每轮重复拼接进 `prompt`。
5. **视野与时间线隔离**：未解锁阶段、未到达时间线或不在场信息不得提前泄露给 LLM。
6. **状态栏纯只读**：右侧顶部仪表盘只展示状态与高优告警，不放直接篡改数值的按钮。
7. **高频 UI 动作 0 Token**：常规操作静默结算并入 `pendingForAgent`，仅在关键转折或附带对话时调 LLM。
8. **真全屏与可拖拽分栏**：`client.js` 根节点覆盖 `100vw × 100vh`，右侧面板支持拖拽调宽，并提供「返回酒馆」按钮。
9. **干净序列化**：`create` / `advance` / `project` 返回对象全部经过 `JSON.parse(JSON.stringify(...))`。
10. **语法、冒烟、打包三通过**：交付前运行 `node --check` 校验 `index.mjs` 和 `client.js`，并运行 `pack.mjs` 确认离线冒烟与 `.dshcard` 生成成功。
