---
name: card-to-program-driven
description: "将任意现有传统酒馆人物卡（MVU 变量卡、厚重世界书卡、正则状态栏卡、纯提示词角色卡）改写迁移为「程序主导型 AI 游戏」.dshcard 卡包（内置 gameMode 服务端引擎 + 全屏前端 UI）。把原卡的数值规则、时钟、条件世界书与状态管理下沉为纯程序 0 Token 模拟，保留并提纯原卡的文风与叙事灵魂。用户要求把已有/现成人物卡改写、升级或迁移为程序主导型人物卡时使用。"
---

# 将现有人物卡改写为程序主导型 AI 游戏卡

> **核心目标**：完整保留原卡的题材魅力、角色灵魂与叙事质感，把原卡里由大模型硬扛的**数值算账、MVU 变量更新、庞大世界书、状态栏渲染与事件触发**彻底下沉为纯程序 0 Token 引擎；大模型只负责**叙事演出、人物对话、软剧情判定**与**少量硬状态写回**。

## 效率与成品质量红线（必读）

1. **严禁反查宿主源码**：不要使用 `pwsh` 或 `read` 去搜索或阅读 `apps/dsh-tavern`、`tavern-plugin`、`node_modules` 或其他插件源码。两份参考手册已给出 100% 实测通过的接口契约、前端交互骨架与零依赖打包断言脚本，直接照用即可。
2. **禁止逐条轮询世界书**：用 `pwsh` 执行 [references/audit-and-architecture.md](references/audit-and-architecture.md) 的一键 Node 审计脚本，1 步扫完元数据与全部世界书目录，最多再用 1 条脚本合并读取 2–4 条关键条目。
3. **控制代码体量，避免二次重写烧 Token**：
   - `index.mjs` 目标 **400–800 行**（一次写干净，不要写完后再花一轮重写压缩行数）：静态事件/危机/地点/物品目录每条用 **1 行紧凑对象**（20–40 字摘要），把文学扩写留给 LLM 触发时现场发挥，**绝不要在 JS 里硬塞几万字长篇散文**。
   - `client.js` 目标 **280–450 行**：结构紧凑、交互完整（含可折叠结算日志、动作暂存胶囊与对话多选组合）。
4. **并行调用 + 10–16 步完成交付**：
   - 第 1 步：并行调 2 次 `tavern_read_skill_reference` 一次读完两份参考手册。
   - 第 2–3 步：`tavern_copy_card`（如需保留原卡）+ 1–2 次 Node 审计脚本读透原卡。
   - 第 4–6 步：`write` 写入 `package.json`、`index.mjs`、`client.js`、`pack.mjs`（可并行写小文件）。
   - 第 7 步：**1 条 `pwsh` 命令**连续跑完 `node --check` 与 `node pack.mjs`（内置冒烟 + 红线自动断言 + 零依赖打包）。
5. **通过即交付，严禁过度复验**：只要 `node --check` 与 `node pack.mjs` 输出 `ALL CHECKS PASSED` 与 `PACKED OK`，**立刻停止所有额外 `pwsh` 检查并向用户交付**。

## 4 步标准改写流程

### 步骤 1 · 一键审计原卡并做「四象限剥离」

1. 先并行读取 [references/audit-and-architecture.md](references/audit-and-architecture.md) 与 [references/skeletons-and-checklist.md](references/skeletons-and-checklist.md)。
2. 运行一键 Node 审计脚本，将原卡内容归入 4 个桶：
   - **A. 纯程序模拟（0 Token）**：MVU 变量规则、时钟/周期、条件世界书条目、地图/资产/背包/数值上限、冷却与危机倒计时、阶段解锁门槛 → `CATALOG` + `SUBSYSTEMS` + `dispatchAction`。
   - **B. LLM 叙事灵魂**：原卡文风要求、叙事禁令、角色性格、世界基调 → 12–20 行 `DIRECTOR_SYSTEM`（零算账/JSON 格式残留）。
   - **C. 双向同步边界**：`buildPromptDiff` 差分注入（无变化 0 Token）；主演出 `director` **直接输出叙事正文（严禁 `speak` 工具）**，仅用 2–5 个强类型工具 + `use_scene_tool`（软里程碑壳）写回硬状态；顾问 `choice-advisor` **必须用 `submit_choices` 工具提交结构化 `{ kind: 'action' | 'chat', label, action, target, text }`**（不要让它吐纯文本 JSON）。
   - **D. 高品质全屏 UI**：左侧舞台（HUD + 统一 `history` 消息流含玩家发言气泡/里程碑横幅/可折叠程序结算明细 + `choice-advisor` 暂存动作胶囊 & 对话多选组合 + 输入框）+ 可拖拽分隔条 + 右侧只读摘要 & 3–4 个按原卡玩法划分的功能页签。
3. 若原卡未给玩家主角命名，设定一个契合世界观的默认主角名。

### 步骤 2 · 编写插件清单与紧凑服务端引擎 (`package.json` + `index.mjs`)

在 `materials/dshcard-<pluginId>/plugins/<pluginId>/` 下写入：
- `package.json`：严格使用参考手册的 `type: "module"` + `exports` + `dsh.client` 清单格式。
- `index.mjs`（目标 400–650 行）：
  - 统一 `state.history` 数组记录每回合 `{ id, step, kind, playerText, narration, executed, rejected, usedAi }`，保证玩家发言与程序结算在界面清晰可回看。
  - 通过 `tavern.runTask({ gameId, member, history: 'conversation', fromUser: true, prompt, context, signal, acceptWithoutText: true })` 调用 `director` 与 `choice-advisor`（保留 `agent` 离线兜底）。

### 步骤 3 · 编写高品质真全屏前端 (`client.js`)

在同一插件目录下写入 `client.js`（目标 280–420 行）：
- 严格采用 `window.__ModuleLoader__.load({ id: '<pluginId>', factory })` + `return { register(ui) { ui.registerGameModeView({ name: '<modeName>', presentation: 'page', lobby: Lobby, render: GameView }) } }`。
- 必须具备 4 项体验标配：**真全屏可拖拽分栏**、**玩家发言 + 可折叠程序结算日志**、**动作暂存胶囊（可附带台词一起发）+ 对话多选组合**、**顶部只读状态头 + 返回酒馆按钮**。

### 步骤 4 · 一键验收、零依赖打包与交付

写入 `materials/dshcard-<pluginId>/pack.mjs`（严格复用参考手册的 `pathToFileURL` 冒烟 + 红线断言 + 自动继承原卡封面 + 零依赖 `node:zlib` ZIP 打包模板），用 **1 条 `pwsh` 命令**运行 `node --check` 和 `node pack.mjs`。输出 `ALL CHECKS PASSED` 与 `PACKED OK` 后立即交付。
