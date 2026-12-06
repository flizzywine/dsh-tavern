---
name: program-driven-game
description: "从零构建「程序主导型 AI 游戏」DSH 人物卡（.dshcard 卡包，内置 gameMode 服务端插件 + 全屏前端 UI）。以极小 Token 消耗，用纯程序 0 Token 模拟复杂世界（时空、地图耗时、日程与约定、剧情阶段与数值上限、角色状态、随身通讯等），仅在人物交互与叙事演出部分使用 LLM。用户要求制作程序主导型 AI 游戏卡、全屏互动模拟游戏卡或带地图/日程/手机/阶段控制的人物卡时使用。"
---

# 构建程序主导型 AI 游戏人物卡

> **核心原则**：**以极小的 Token 消耗，模拟复杂的世界**——大部分世界模拟（时空、日程、地图耗时、剧情阶段、数值上限、角色状态、金钱物品）由纯程序 0 Token 完成，仅在人物交互与叙事演出部分使用 LLM。

## 反照抄红线（必读）

- 本 Skill 与 `references/` 中的代码片段全部是**抽象架构骨架**（以 `__PLUGIN_ID__`、`__MODE_NAME__`、`__NPC_NAME__`、`__PROTAGONIST_NAME__` 占位）。
- **严禁照抄任何现成范例的题材、人名、地点名、道具名、对话或文案**。你必须根据用户的世界观与角色设定，从零设计一套完全原创的地点、日程、阶段任务、物品、状态指标与互动动作，仅复用底层架构模式。

## 两条核心原理（双向同步闭环）

信息分布在**玩家、程序、LLM**三处：按钮直进程序，文本直进 LLM；程序与 LLM 之间只靠两条规则同步：

1. **程序通过「注入」，通知 LLM**：只有当世界状态发生值得感知的变化（跨时段/跨天、换场景、日程/约定到点、角色体感变化、剧情阶段跃迁、新临时工具可用）时，程序才把对应模块块注入对话流 `prompt`。未触发或无变化的模块做到 **0 Token 注入**。
2. **LLM 通过「工具调用」，调用程序**：面对面场景**直接输出自然叙事正文（融合神态与角色对话，不要写 `speak` 工具）**；只有需要**变更程序硬状态**或**跨信道通信**（如移动、换装、用道具、调好感、记录约定、发私信、汇报剧情达成）时，才调用强类型工具写回程序。

## 模块选型清单（按题材裁剪）

先和用户确认题材与核心体验（如果用户已给清或要求你直接设计，则直接落盘），再从下表挑选适合该题材的子系统注册进 `SUBSYSTEMS` 总线：

| 模块 | 解决什么问题 | 典型变体（按题材原创） |
| :--- | :--- | :--- |
| **时空与地图** (`time-space`) | 让时间真实流动、移动有通勤成本、发呆遇约定自动截断 | 公寓+城市 / 校园+社团 / 飞船舱室+星球 / 门派+坊市 |
| **日程与约定** (`schedule`) | 角色按 24h 作息自己生活；对话约定写入程序，到点必想起 | 每日随机作息 + 随机小事件 + 约定覆写 + 软提醒决策 |
| **角色状态** (`status` / `cycle` / `outfit`) | 后台静默推演复杂数值，平时 0 Token，触发才注入并联动拦截 | 生理周期 / 体力疲劳 / 灵力修为 / 理智值 / 服装或装备槽 |
| **剧情阶段与任务** (`story-phase` / `story-quests`) | 阶段硬上限锁死防跳级；硬变量自动查 + 软剧情达门槛才给汇报工具 | 4 阶段关系演进 / 破案章节进度 / 宗门晋升考核 |
| **经济与随身物品** (`inventory`) | 状态栏纯只读，购物归商店场景，赠送/使用归互动栏 | 现金+礼物 / 信用点+线索 / 灵石+丹药 |
| **随身通讯与动态** (`phone` / 终端) | 同一角色 LLM 复用私信工具（不单开手机 Agent）；忙碌/睡眠时程序强行扣押未读，忙完自动补回 | 手机微信+朋友圈 / 传音玉简 / 舰内终端+公告板 |

## 6 步标准施工流程

执行每一步前，先用 `tavern_read_skill_reference`（`name: "program-driven-game"`）读取对应参考手册，不要凭记忆盲写接口：

1. **步骤 1 · 题材蓝图设计**：确定原创世界观、主角默认名字（**必须给主角起一个具体名字**，避免模型把 NPC 写成约会对象）、核心 NPC、8–12 个分区分组地点、4 个阶段及每阶段数值上限、每阶段 2–3 条任务（硬变量 + 软剧情）、物品清单、核心互动与通讯频道。
2. **步骤 2 · 编写插件清单与引擎 (`plugin/package.json` + `plugin/index.mjs`)**：
   - 先读 [references/engine-skeleton.md](references/engine-skeleton.md)。
   - 搭建 `SUBSYSTEMS` 总线、`buildPromptDiff` 差分注入、角色视野隔离、`AsyncLocalStorage` 回合槽、强类型常驻工具 + `use_scene_tool` 临时工具壳，以及最多 3 个职责清晰的 Agent（主演出 `director` + 任务行动顾问 `choice-advisor` + 可选一次性生态生成器）。
3. **步骤 3 · 编写全屏前端 (`plugin/client.js`)**：
   - 先读 [references/client-ui-skeleton.md](references/client-ui-skeleton.md)。
   - 用 `window.__ModuleLoader__.load` 注册 UMD 视图，根节点 `position: fixed; inset: 0; z-index: 10001` 真全屏覆盖，左侧主叙事舞台 + 可拖动分隔条 + 右侧 4 页签控制台（时空 / 状态 / 阶段 / 通讯）。
   - 严格遵守 UI 分权：**状态栏纯只读**、**互动栏未同室隐藏**、**候选项支持工具胶囊挂载 + 对话多选组合**、**私信即时上屏且扣押未读时不闪“正在输入”**。
4. **步骤 4 · 组装 `.dshcard` 卡包**：
   - 先读 [references/packaging-and-pitfalls.md](references/packaging-and-pitfalls.md)。
   - 写入 `card.json`（含 `extensions.dsh_tavern.gameMode: "<pluginId>:<modeName>"` 与 `stage.enabled: false`）、`dsh.json`、封面图与 `plugins/<pluginId>/` 目录，打包生成 `<卡名>.dshcard`（不要带“教学版”等临时后缀）。
5. **步骤 5 · 语法与逻辑自检**：
   - 对 `plugin/index.mjs` 和 `plugin/client.js` 跑 `node --check`。
   - 对照 [references/packaging-and-pitfalls.md](references/packaging-and-pitfalls.md) 末尾的 **12 条避坑红线** 逐条核验。
6. **步骤 6 · 交付**：输出生成的 `.dshcard` 路径、原创模块清单与自检结果，引导用户导入 DSH Tavern 并刷新页面体验。
