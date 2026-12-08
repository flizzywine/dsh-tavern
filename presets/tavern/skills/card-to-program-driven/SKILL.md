---
name: card-to-program-driven
description: "将任意现有传统酒馆人物卡（MVU 变量卡、厚重世界书卡、正则状态栏卡、纯提示词角色卡）改写迁移为「程序主导型 AI 游戏」.dshcard 卡包（内置 gameMode 服务端引擎 + 全屏前端 UI）。把原卡的数值规则、时钟、条件世界书与状态管理下沉为纯程序 0 Token 模拟，保留并提纯原卡的文风与叙事灵魂。用户要求把已有/现成人物卡改写、升级或迁移为程序主导型人物卡时使用。"
---

# 将现有人物卡改写为程序主导型 AI 游戏卡

> **核心目标**：完整保留原卡的题材魅力、角色灵魂与叙事质感，把原卡里由大模型硬扛的**数值算账、MVU 变量更新、庞大世界书、状态栏渲染与事件触发**彻底下沉为纯程序 0 Token 引擎；大模型只负责**叙事演出、人物对话、软剧情判定**与**少量硬状态写回**。

## 效率与成品质量红线（必读）

1. **严禁反查宿主源码**：禁止使用 `pwsh`/`read` 搜索或阅读 `apps/dsh-tavern`、`tavern-plugin`、`node_modules` 源码。参考手册已给出 100% 实测通过的宿主接口契约与前端交互骨架。
2. **优先使用内置迁移工具（零 `pwsh`、零手写打包脚本）**：
   - **审计原卡用 `tavern_audit_card`**：1 步获取元信息 + 全部世界书分类目录；再用 1 次 `tavern_audit_card({ path, readIndices })` 批量精读 2–6 条核心条目。**不要逐条调用 `tavern_read_lorebook`，也不要自己写 Node 审计脚本**。
   - **验收打包用 `tavern_pack_dshcard`**：自动完成 `node --check`、离线冒烟测试、红线断言、**自动继承原卡封面图**与标准 `.dshcard` ZIP 打包。**不要自己写 `pack.mjs` 或 ZIP 代码**。
3. **控制代码体量，一次写干净**：
   - `index.mjs` 目标 **400–800 行**（不要写完后再二次重写压缩行数）：静态事件/危机/物品目录每条用 **1 行紧凑对象**（20–40 字摘要），把文学扩写留给 LLM 触发时现场发挥。
   - `client.js` 目标 **280–450 行**：必须实现 4 项标配体验（真全屏可拖拽分栏、统一 `history` 含玩家发言气泡与可折叠结算日志、动作暂存胶囊 + 对话多选组合 `selectedChats`、顶部只读状态头与返回酒馆按钮）。
4. **8–12 步完成交付，通过即停止**：
   - 第 1 步：并行调 2 次 `tavern_read_skill_reference` 读取两份参考手册。
   - 第 2–3 步：`tavern_audit_card` 审计目录 + 按需 `readIndices` 精读核心条目（如需保留原卡可并行 `tavern_copy_card`）。
   - 第 4–6 步：依次 `write` 写入 `package.json`、`index.mjs`、`client.js`（位于 `materials/dshcard-<pluginId>/plugins/<pluginId>/`）。
   - 第 7 步：调用 1 次 `tavern_pack_dshcard`。返回 `ok: true` 后**立刻向用户交付**，不要再运行任何额外 `pwsh` 检查。

## 4 步标准改写流程

### 步骤 1 · 结构化审计与「四象限剥离」

1. 并行读取 [references/audit-and-architecture.md](references/audit-and-architecture.md) 与 [references/skeletons-and-checklist.md](references/skeletons-and-checklist.md)。
2. 调 `tavern_audit_card({ path })` 扫完原卡目录，再按需用 `readIndices` 一次性精读 `narrative` 与关键规则条目，把原卡归入 4 个桶：
   - **A. 纯程序模拟（0 Token）**：MVU 公式、时钟/周期、条件世界书条目、地图/资产/背包/数值上限、冷却与危机倒计时、阶段门槛 → `CATALOG` + `SUBSYSTEMS` + `dispatchAction`。
   - **B. LLM 叙事灵魂**：文风要求、叙事禁令、核心性格、世界基调 → 12–20 行 `DIRECTOR_SYSTEM`（零算账/JSON 格式残留）。
   - **C. 双向同步边界**：`buildPromptDiff` 差分注入（无变化 0 Token）；`director` **直接输出叙事正文（严禁 `speak` 工具）**，仅用 2–5 个强类型工具 + `use_scene_tool`（软里程碑壳）写回硬状态；`choice-advisor` **必须用 `submit_choices` 工具提交 `{ kind: 'action' | 'chat', label, action, target, text }`**。
   - **D. 高品质全屏 UI**：左侧舞台 + 可拖拽分隔条 + 右侧只读状态头 & 3–4 个按原卡玩法划分的功能页签。
3. 若原卡未给玩家主角命名，设定一个契合世界观的默认主角名。

### 步骤 2 · 编写插件清单与服务端引擎 (`package.json` + `index.mjs`)

在 `materials/dshcard-<pluginId>/plugins/<pluginId>/` 下写入：
- `package.json`：严格按参考手册 `type: "module"` + `exports` + `dsh.client` 格式。
- `index.mjs`：统一 `state.history` 数组记录 `{ id, step, kind, playerText, narration, executed, rejected, usedAi }`；使用 `tavern.runTask`（带 `agent` 离线兜底）调用 `director` 与 `choice-advisor`。

### 步骤 3 · 编写高品质真全屏前端 (`client.js`)

在同一目录写入 `client.js`，采用 `window.__ModuleLoader__.load({ id: '<pluginId>', factory })` 返回 `{ name: '<pluginId>', inject: ['tavernUi'], apply(ctx) { const ui = ctx.tavernUi; ... ui.registerGameModeView({ name: '<modeName>', presentation: 'page', lobby: Lobby, render: GameView }) } }`（其中 `Lobby({ busy, start })`、`GameView({ data, busy, error, resume, advance })`），完整实现 4 项标配交互体验。

### 步骤 4 · 一键验收、继承封面并打包交付

调用 `tavern_pack_dshcard({ pluginDir, output, gameMode, title, sourceCard, description, personality, scenario, firstMes, tags, purpose })`。
- `title` 与输出 `.dshcard` 文件名默认在原卡名后追加 `（程序主导版）`（如 `<原卡名>（程序主导版）.dshcard`），方便与原卡区分。
- 若工具报错（如语法或红线未通过），精准修复对应文件后重调一次 `tavern_pack_dshcard`。
- 工具返回 `ok: true` 后**立即向用户汇报 `.dshcard` 路径、四象限剥离清单与打包结果**。
