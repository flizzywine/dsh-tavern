---
name: program-driven-game
description: "开发「程序主导型 AI 游戏」（Program as Harness, LLM as Function）的全屏 .dshcard 卡包：由确定性 JS 代码托管全部规则、数值、剧情阶段状态机、解锁门槛与场景切换，LLM 退居幕后作为语义函数，通过恒定前缀工具与末尾阅后即焚的场景/阶段汇报工具驱动演出与进度判定。用户要求做程序主导型 AI 游戏、全屏游戏卡、阶段推进恋爱/模拟卡或参考《同居女友》/《2038 新港城》架构开发时使用。"
---

# 程序主导型 AI 游戏（Program as Harness, LLM as Function）

一句话原则：**画龙点睛：龙让程序来画，LLM 是点睛之笔。** 程序是世界模拟器与唯一状态主权（Harness），LLM 是被程序按需调用、赋予角色灵魂的语义函数（Function）。  
每轮末尾临时注入的 `context` = **函数入参**；LLM 发出的 Tool Call = **函数返回值**。

先用 `tavern_read_skill_reference`（`name` 为 `program-driven-game`）按顺序读取：
1. `architecture.md`：4 大核心机制速览（双通道、四层 0 字隔离、恒定前缀 + 末尾热插拔、借缓存裁尾）
2. `templates.md`：**完整可抄代码骨架**（严格区分「固定底座，照抄勿改」与「业务填空区」）
3. `checklist.md`：交付前必须逐条通过的 10 项自检清单

仓库内配有最小完整教学样板：[examples/program-driven-game/](../../../../examples/program-driven-game/README.md)（《同居女友》：4 阶段状态机 + 末尾阶段汇报工具 + 真全屏 UI），遇到拿不准的细节直接对照它。

---

## 6 条不可违反的铁律（写代码前必看）

1. **禁止让 LLM 算数字或改状态**：时间、金钱、体力、背包、好感上限、1d100 掷骰全部写在 JS 子系统里，LLM 只能调工具申请动作，由程序校验后落盘。
2. **禁止动态修改 Agent 前缀工具**：`tavern.member({ name: 'director', system, tools })` 只挂固定的 **7 基础工具**（物理 3 工具 `self_act` / `item_act` / `social_act` + 心智与时间 4 工具 `feel` / `recall` / `speak` / `plan_schedule`）+ **`use_scene_tool` 外壳** + **`submit_choices`**，整局一字不改。
3. **禁止把非当前/正常状态塞进 Prompt**：遵循「无事模块 0 字隔离」——离场 NPC 0 字、其他场景 0 字、正常数值 0 字、收起的手机 0 字、长期记忆库默认 0 字（按需用 `recall` 查）。
4. **禁止工具参数里出现 `gameId`**：在 `advance()` 内用 Node 原生 `AsyncLocalStorage` 包裹 `tavern.runTask()`，工具执行时从 `getSlot()` 隐式读取当前回合状态。
5. **禁止按钮触发 LLM**：换地点、用道具、休息、开关手机、场景快捷操作等确定性按钮必须走 `kind: 'ui-action'`（**0 延迟、0 LLM、0 Token**），结果记入 `pendingForAgent`，等玩家下次发言时自然带给 Agent。
6. **禁止返回含 `undefined` 的状态对象**：`create`、`advance`、`project` 出口必须统一经过 `toCleanJson()`（`JSON.parse(JSON.stringify(x))`）清洗，防止触发 DSH `assertPluginJson` 报错。

---

## 5 步开发流水线（按步执行，不跳步）

### 第 1 步：确定 5 张最小业务表
在写代码前，先向用户确认（或按题材直接拟定）这 5 张表，规模从小做起（建议 2–4 个阶段、2–4 个场景、1–4 名 NPC、2–5 个道具）：
- **剧情阶段表 `STAGES`**：每阶段的解锁条件、人设切片（非当前阶段 0 字隔离）与任务清单——区分 `type: 'auto'`（程序变量自动检测，0 LLM）和 `type: 'llm'`（对话语义达成后由正文 Agent 顺手调 `complete_stage_task` 汇报，用完即毁）。
- **场景表 `SCENES`**：物理地点（可配置 `unlockStage` 阶段门槛）+ 1 个可选虚拟场景（如手机 `phone`、终端、梦境）。
- **NPC 表 / 主角状态**：NPC 人设与在场状态（离场 0 字隔离）。
- **确定性子系统**：时间/体力/金钱/背包/亲密门槛等纯 JS 规则（正常时 0 字隔离，超阈值才翻译成 1 句人话体感）。
- **场景专属工具表 `SCENE_TOOLS`**：每个场景挂载的 1–2 个专属工具（挂在请求末尾，离开即销毁）。

### 第 2 步：套用后端骨架（`plugin/index.mjs`）
读取 `references/templates.md`，**原封不动保留**固定底座（`AsyncLocalStorage`、`toCleanJson`、8 个固定工具声明、三路径 `advance`：路径 0 `generate-choices` / 路径 A `ui-action` / 路径 B `chat`），只替换第 1–3 区的业务表、`SCENE_TOOLS`、`dispatchAction` 和 `buildIsolatedContext`。

### 第 3 步：套用前端骨架（`plugin/client.js`）
读取 `references/templates.md`：
- 必须用 `window.__ModuleLoader__.load({ id: '<插件名>', factory: (require) => ... })` 包装；
- 调用 `ui.registerGameModeView({ name: '<玩法名>', presentation: 'page', lobby, render })` 全屏接管界面，并在游戏顶栏放一个轻量「退出」按钮；
- 保持游戏 UI 纯粹沉浸，**不要**在游戏界面里自造“上下文隔离/调试日志”页签——需要核验实际发给 Agent 的 Prompt 与工具调用时，点「退出」直接复用 DSH 自带的「轨迹 / 完整上下文」。

### 第 4 步：配置清单与打包脚本
- `plugin/package.json`：声明 `"exports": { ".": "./index.mjs", "./client": "./client.js" }` 与 `"dsh": { "client": { "platform": "web", "inject": ["dsh-tavern-plugin"] } }`。
- `card.json`：`extensions.dsh_tavern` 必须设 `stage: { enabled: false }` 与 `gameMode: "<插件名>:<玩法名>"`。
- `build.mjs`：调用 `pluginManifestProblem` 校验清单，将 `card.json`、封面图、`dsh.json`、`plugins/<插件名>/` 打包为 `.dshcard`。

### 第 5 步：语法检查、打包与验收
按 `references/checklist.md` 逐项检查：
1. 对 `plugin/index.mjs`、`plugin/client.js`、`build.mjs` 执行 `node --check`；
2. 运行打包脚本生成 `.dshcard`，确认无报错；
3. 若需在本机 DSH Tavern 体验，导入 `.dshcard` 后**重启 `dsh-tavern` 并刷新浏览器**，测试至少 1 次按钮操作（确认 0 LLM）和 1 次对话（点「退出」在 DSH 轨迹中确认 Prompt 精简且工具调用正常）。
