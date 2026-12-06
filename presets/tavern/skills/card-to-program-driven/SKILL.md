---
name: card-to-program-driven
description: "将任意现有传统酒馆人物卡（MVU 变量卡、厚重世界书卡、正则状态栏卡、纯提示词角色卡）改写迁移为「程序主导型 AI 游戏」.dshcard 卡包（内置 gameMode 服务端引擎 + 全屏前端 UI）。把原卡的数值规则、时钟、条件世界书与状态管理下沉为纯程序 0 Token 模拟，保留并提纯原卡的文风与叙事灵魂。用户要求把已有/现成人物卡改写、升级或迁移为程序主导型人物卡时使用。"
---

# 将现有人物卡改写为程序主导型 AI 游戏卡

> **核心目标**：完整保留原卡的题材魅力、角色灵魂与叙事质感，把原卡里由大模型硬扛的**数值算账、MVU 变量更新、庞大世界书、状态栏渲染与事件触发**彻底下沉为纯程序 0 Token 引擎；大模型只负责**叙事演出、人物对话、软剧情判定**与**少量硬状态写回**。

## 执行纪律与效率红线（必读）

1. **严禁反查宿主源码**：不要使用 `pwsh` 或 `read` 去搜索或阅读 `apps/dsh-tavern`、`tavern-plugin`、`node_modules` 或其他插件的源码。本 Skill 两份参考手册已提供 **100% 精确且实测通过的宿主接口契约、校验正则、零依赖 ZIP 打包代码与冒烟脚本**，直接照用即可。
2. **禁止逐条轮询世界书**：不要连续多次调用 `tavern_read_lorebook` 翻看大世界书。直接用 `pwsh` 执行 [references/audit-and-architecture.md](references/audit-and-architecture.md) 中的**一键审计脚本**，1 步获取原卡全貌与全部世界书目录，再仅精读 2–3 条最关键的叙事指导条目。
3. **严禁照抄占位符或无关题材**：参考手册中的 `__PLUGIN_ID__`、`__MODE_NAME__`、`__CARD_TITLE__`、`__PROTAGONIST_NAME__` 均为纯占位符，一切子系统、数值、页签与视觉配色必须完全从原卡提炼。
4. **目标步数预算（12–20 步完成全流程）**：
   - 读参考手册（1–2 步）→ 一键审计原卡 + 复制原卡（2–3 步）→ 依次 `write` 写入 `package.json`、`index.mjs`、`client.js`、`pack.mjs`（4 步）→ 运行 1 次 `node --check` + `node pack.mjs`（1–2 步）→ 交付。
5. **验证通过即交付，严禁过度重复验证**：参考手册的 `pack.mjs` 已内置离线冒烟与红线自动断言；只要 `node --check` 与 `node pack.mjs` 全部输出 `ALL CHECKS PASSED` / `PACKED OK`，立即停止额外 `pwsh` 校验并向用户交付，不要再拆分十几条命令反复复验。

## 4 步标准改写流程

先并行使用 `tavern_read_skill_reference`（`name: "card-to-program-driven"`）读取 [references/audit-and-architecture.md](references/audit-and-architecture.md) 与 [references/skeletons-and-checklist.md](references/skeletons-and-checklist.md)，然后按顺序落盘：

### 步骤 1 · 一键审计原卡并做「四象限剥离」

1. 若用户要求保留原卡，先调 `tavern_copy_card` 复制副本。
2. 用 `pwsh` 运行参考手册中的**一键 Node 审计脚本**扫描原卡 JSON，把原卡内容归入 4 个桶：
   - **A. 下沉为纯程序（0 Token）**：MVU 变量更新公式、时间/周期/回合推进、条件世界书条目、地图/资产/背包/数值上下限、冷却与危机倒计时、阶段解锁门槛 → 写入 `CATALOG` + `SUBSYSTEMS` + `dispatchAction`。
   - **B. 提纯为 LLM 灵魂**：原卡的文风要求、叙事禁令、核心性格、世界观基调、演进原则 → 提纯为 12–20 行 `DIRECTOR_SYSTEM`（绝不残留算账/JSON 格式规则）。
   - **C. 双向同步边界**：程序通过 `buildPromptDiff` 差分注入通知 LLM（无变化 0 Token）；LLM **直接输出自然叙事正文（严禁 `speak` 工具）**，仅通过 2–5 个强类型常驻工具 + `use_scene_tool`（软里程碑壳）写回硬状态。
   - **D. 全屏控制台 UI**：左侧叙事舞台（HUD + 消息流 + `choice-advisor` 暂存动作胶囊/对话多选 + 输入框）+ 可拖拽分隔条 + 右侧只读状态头 & 3–4 个贴合原卡玩法的功能页签。
3. 若原卡未给玩家主角命名，为其设定一个契合世界观的默认主角名。

### 步骤 2 · 编写插件清单与服务端引擎

在工作区 `materials/dshcard-<pluginId>/plugins/<pluginId>/` 下直接用 `write` 工具写入：

1. `package.json`：严格使用参考手册中的 `type: "module"` + `exports` + `dsh.client` 清单格式。
2. `index.mjs`：实现 `CATALOG`、`SUBSYSTEMS` 总线、`buildPromptDiff` 差分注入、`dispatchAction`（高频动作 0 Token 结算并记入 `pendingForAgent`，关键转折/附带对话时触发 LLM）、双 Agent（`director` + `choice-advisor`）、`AsyncLocalStorage` 回合槽与 `tavern.gameMode({ create, advance, project })`。

### 步骤 3 · 编写真全屏前端 (`client.js`)

在同一插件目录下用 `write` 写入 `client.js`：
- 严格遵循 `window.__ModuleLoader__.load({ id: '<pluginId>', factory })` 并在 `register(ui)` 中调用 `ui.registerGameModeView({ name: '<modeName>', presentation: 'page', lobby: Lobby, render: GameView })`。
- 根节点使用 `position: fixed; inset: 0; z-index: 10001` 真全屏布局，含可拖拽分隔条与 `exitToTavern()` 返回按钮。

### 步骤 4 · 验证、零依赖打包与交付

用 `pwsh` 一次性完成三件事：
1. **语法与冒烟验证**：运行 `node --check` 校验 `index.mjs` 与 `client.js`，并运行参考手册中的 10 行离线冒烟脚本验证 `apply → create → ui-action → project` 全程无报错。
2. **零依赖打包 `.dshcard`**：运行参考手册中的纯 Node.js ZIP 打包脚本（只用内置 `node:zlib`，不导入宿主内部模块，也不用易出反斜杠问题的 `Compress-Archive`），写入 `card.json`（保留原卡封面/名称/开场白精华，移除旧 MVU 算账规则，设置 `extensions.dsh_tavern.gameMode: "<pluginId>:<modeName>"` 与 `stage: { enabled: false }`）、`dsh.json` 与 `plugins/<pluginId>/`，输出 `materials/dshcard-<pluginId>/<卡名>.dshcard`。
3. **按 10 条交付红线复核**后，向用户汇报 `.dshcard` 路径、剥离清单与冒烟结果。
