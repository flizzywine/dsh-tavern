---
name: card-to-program-driven
description: "将任意现有传统酒馆人物卡（MVU 变量卡、厚重世界书卡、正则状态栏卡、纯提示词角色卡）改写迁移为「程序主导型 AI 游戏」.dshcard 卡包（内置 gameMode 服务端引擎 + 全屏前端 UI）。把原卡的数值规则、时钟、条件世界书与状态管理下沉为纯程序 0 Token 模拟，保留并提纯原卡的文风与叙事灵魂。用户要求把已有/现成人物卡改写、升级或迁移为程序主导型人物卡时使用。"
---

# 将现有人物卡改写为程序主导型 AI 游戏卡

> **核心目标**：完整保留原卡的题材魅力、角色灵魂与叙事质感，把原卡里由大模型硬扛的**数值算账、MVU 变量更新、庞大世界书、状态栏渲染与事件触发**彻底下沉为纯程序 0 Token 引擎；大模型只负责**叙事演出、人物对话、软剧情判定**与**少量硬状态写回**。

## 通用性原则（严禁硬套模板）

- 本 Skill 与 `references/` 仅提供**题材无关的迁移方法论与抽象代码骨架**（以 `__PLUGIN_ID__`、`__MODE_NAME__`、`__CARD_TITLE__`、`__PROTAGONIST_NAME__` 等占位符表示）。
- **一切数据结构、子系统数量、数值维度、界面页签与视觉配色，必须完全从待改写的原卡中提炼**——切忌强行塞入原卡不存在的系统，也切忌照搬其他题材的字段名。

## 4 步标准改写流程

执行每一步前，先使用 `tavern_read_skill_reference`（`name: "card-to-program-driven"`）读取对应参考文档，不要凭空猜测接口。

### 步骤 1 · 读取原卡并做「四象限剥离审计」

先完整读取原卡（含角色设定、`first_mes`、全部世界书条目、MVU/变量规则、正则/脚本与叙事指导），参照 [references/audit-and-architecture.md](references/audit-and-architecture.md) 将原卡内容逐项归入 4 个桶：

| 归类 | 原卡中的典型内容 | 迁移去向 |
| :--- | :--- | :--- |
| **A. 下沉为纯程序（0 Token）** | MVU 变量更新公式、时间/回合/日历推进、条件触发的世界书条目、地图/资产/背包/数值上下限、冷却与危机倒计时、阶段解锁门槛 | `plugin/index.mjs` 中的 `CATALOG` + `SUBSYSTEMS` + `dispatchAction` |
| **B. 提纯为 LLM 灵魂** | 文风要求、叙事禁令、角色核心性格、世界观基调、蝴蝶效应/演进原则 | `DIRECTOR_SYSTEM`（控制在 12–20 行内，绝不残留算账/JSON 格式规则） |
| **C. 建立双向同步边界** | 状态变化何时通知模型；对话中哪些结果需要写回程序 | `buildPromptDiff`（差分注入）+ 2–5 个强类型常驻工具 + `use_scene_tool`（软里程碑壳） |
| **D. 映射为全屏控制台** | 原卡用纯文本/HTML/正则输出的状态栏、清单、事件日志、可选指令 | `plugin/client.js` 左侧叙事舞台 + 可拖拽右侧仪表盘与 3–4 个功能页签 |

> **关键检查**：如果原卡未给玩家主角命名，必须确定一个符合原卡世界观的默认主角名（`__PROTAGONIST_NAME__`），避免模型在叙事中混淆称呼。

### 步骤 2 · 编写服务端引擎 (`plugin/package.json` + `plugin/index.mjs`)

先读 [references/skeletons-and-checklist.md](references/skeletons-and-checklist.md) 的服务端骨架部分，按以下硬架构实现：

1. **静态目录 `CATALOG`**：把原卡世界书里的阶段表、时间轴事件、地点/物品/赛道/能力目录结构化为纯 JS 常量。
2. **子系统总线 `SUBSYSTEMS`**：按原卡核心玩法拆分 3–6 个独立子系统，每个子系统仅实现自身钩子（如 `onTick` / `beforeAction` / `injectPrompt` / `getTools`），未触发或不在当前阶段/视野的内容返回空字符串（**0 Token 注入**）。
3. **差分注入 `buildPromptDiff`**：对比各子系统签名快照（`state.injectedSnapshots`），只在跨阶段、跨时段、新事件触发或关键状态变化时将对应模块注入对话流 `prompt`。
4. **纯程序动作 `dispatchAction` + 选择性 LLM 反应**：高频常规操作（如查看、买卖、推进常规周期、整理物品）0 Token 直接结算并记入 `pendingForAgent`；仅在关键转折事件、重大决策或玩家附带对话时触发主演出 Agent 反应。
5. **双 Agent 分工（严禁 `speak` 工具）**：
   - `director`：继承原卡叙事灵魂，**直接输出自然叙事正文与人物对话**；仅通过强类型工具（带 `enum`/上下限校验）与 `use_scene_tool` 写回硬状态。
   - `choice-advisor`：读取未完成阶段目标与可执行动作白名单，通过 `submit_choices` 生成 3 条结构化候选项（`kind: "action"` 或 `kind: "chat"`）。
6. **状态隔离与序列化**：使用 `AsyncLocalStorage` 持有单回合状态槽；`create` / `advance` / `project` 返回前全部经 `toCleanJson` 净化。

### 步骤 3 · 编写真全屏前端 (`plugin/client.js`)

参照 [references/skeletons-and-checklist.md](references/skeletons-and-checklist.md) 的前端骨架部分实现：

- 使用 `window.__ModuleLoader__.load({ id: '__PLUGIN_ID__', factory })` 并在 `register(ui)` 中调用 `ui.registerGameModeView({ name: '__MODE_NAME__', presentation: 'page', lobby, render })`。
- 根节点使用 `position: fixed; inset: 0; z-index: 10001` 真全屏布局，采用贴合原卡题材的配色与排版。
- **左侧叙事舞台**：顶部精简核心 HUD + 核心推进/返回按钮；中部对话与叙事流（含里程碑高亮条与可折叠程序结算日志）；底部 `choice-advisor` 候选项栏（支持**动作暂存胶囊** + **对话多选组合**）与输入框。
- **中间可拖拽分隔条**：支持自由调节右侧面板宽度（默认 420–440px）。
- **右侧控制台**：顶部只读核心状态摘要 + 3–4 个按原卡玩法划分的功能页签。

### 步骤 4 · 打包 `.dshcard` 与交付前自检

1. 保留原卡的名称、简介精华、开场白（`first_mes`）与封面图（若原卡无图则提供合规图标）。
2. **清理原卡冗余负担**：移除已被程序接管的 MVU 变量更新世界书与状态栏正则脚本，防止与 `gameMode` 引擎重复消耗 Token 或冲突。
3. 在 `card.json` 中写入 `extensions.dsh_tavern.gameMode: "__PLUGIN_ID__:__MODE_NAME__"` 与 `stage: { enabled: false }`，连同 `dsh.json`、`assets/`、`plugins/__PLUGIN_ID__/` 打包为 `<卡名>.dshcard`。
4. **必须执行两项验证后才可交付**：
   - 语法检查：`node --check` 校验 `plugin/index.mjs` 和 `plugin/client.js`。
   - 冒烟测试：在 Node 中调用 `apply`、`create()`、至少 2 个核心 `ui-action`、1 个触发事件的推进与 `project()`，确认无报错且状态流转正确。
   - 对照 [references/skeletons-and-checklist.md](references/skeletons-and-checklist.md) 末尾的 **10 条迁移红线** 逐条核验。
