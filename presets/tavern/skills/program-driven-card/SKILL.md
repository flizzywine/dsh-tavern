---
name: program-driven-card
description: "从零制作或将现有人物卡（传统卡、厚重世界书卡、MVU 变量卡）升级为「程序型人物卡」.dshcard 卡包（标准 MVU + 轻量随卡程序控制插件）。把世界模拟、变量依赖推导（DAG）、界面直控交互、世界书动态门控与工具调用交给程序，让 LLM 只负责少量变量判定与叙事演出。用户要求制作、设计或迁移程序型人物卡时使用。"
---

# 制作程序型人物卡

> **核心理念**：把世界模拟交给程序，LLM 只更新少数几个无法用规则算出的变量，专注叙事演出与软剧情判断。全程沿用标准 MVU 与纯文字对话体验，搭配右侧栏轻量状态面板与随卡插件（`requires.tavernApi: 8`），不再重写整套全屏独立 `gameMode`。
>
> 参考示例：[《同居女友》林微 v2.0（flizzywine/dshcard-linwei）](https://github.com/flizzywine/dshcard-linwei)

## 三种变量与状态更新方法

设计任何子系统前，先判断它属于哪一种更新路径，严禁把能算出来的逻辑丢给 LLM 心算：

1. **程序按依赖关系自动推算（DAG + `tick`）**
   - LLM 只提供极少数无法推算的输入（例如“本轮经过多少分钟”、角色位置、软剧情任务是否达成）。
   - 程序通过 `ctx.tavern.registerMvuController` 的 `modulate`、`tick`、`derived` 自动推进时钟、跨日/星期/时段、生理周期、好感封顶与阶段晋升。
   - 纯程序托管的变量归入 `codeOnly`（后台 LLM 完全不可见），并用只读 `[mvu_code]` 世界书条目向作者展示托管逻辑（前后台 0 Token）。
2. **程序直接处理玩家在界面上的操作（`registerPlayerAction`）**
   - 适用于购物、背包、转账、送礼等确定性交互。
   - 玩家在状态栏完成选择后，以结构化小卡片附入输入框，随本轮玩家输入一并发送。
   - 程序计算总价、校验余额、扣款记账并维护库存；LLM 仅收到只读订单/物品结果，在正文中自然承接，绝不让 LLM 算账。
3. **给 LLM 提供工具，或由独立后台 Agent 维护（Tool Calling / `onTurnSettled`）**
   - **正文融合型（如手机微信、朋友圈）**：给前台正文 LLM 注册工具，让它结合剧情决定要不要回消息、发什么；手机界面直接作为正文的投影，回退剧情时消息自动同步回退，无需另开对话窗口。
   - **长周期同步型（如共同日程与约定）**：用 `onTurnSettled` 触发独立后台成员会话，从已完成正文中提取约定写入日程流；游戏时间推进到对应时段时，程序通过 `turnSection` 注入一句提醒，几百轮后也不会遗忘。

## 核心门控与零 EJS 原则

- **用程序动态开关世界书与后台判定条目**：通过 `ctx.tavern.registerWorldbookGate` 按当前阶段、周期、地点或任务完成状态实时控制条目的 `enabled` 开关。
- **后台 `[mvu_update]` 精准瘦身**：把不同阶段的剧情任务拆成独立 `[mvu_update]` 条目，每轮仅开启当前阶段尚未完成的那一项，达成后立刻关闭（0 Token）。
- **前台设定条目白盒化**：把不同关系阶段的分寸、生理体感、场景设定拆成独立纯中文条目（默认 `enabled: false`），由 `registerWorldbookGate` 动态开启。打开世界书即可一眼看出哪条生效、哪条待命，避免嵌套复杂的 EJS 条件判断。

## 5 步标准制作流程

### 步骤 1 · 拆解需求与变量双维度划分

1. 并行调用 `tavern_read_skill_reference`（`name: "program-driven-card"`）读取：
   - [references/architecture-and-hooks.md](references/architecture-and-hooks.md)（完整宿主 API、控制器阶段与上下文拼装规范）
   - [references/package-and-checklist.md](references/package-and-checklist.md)（目录结构、`.dshcard` 打包规范与验收清单）
2. 若从现有卡升级，先用 `tavern_audit_card`（或 `tavern_mvu_overview`）盘点原卡变量、世界书与规则；若从零新建，先与用户确认题材、角色、阶段结构与要程序化的核心子系统。
3. 将全部变量划分为两个正交维度（不引入模糊的第三类）：
   - **仅程序管理（`codeOnly`）**：所有 `derived` DAG 目标路径 + 由 `tick` 推进的有状态变量（时钟、天数、经济、阶段索引等）→ 后台 LLM 不可见。
   - **共同管理（`coManaged`）**：LLM 按剧情提议，程序做限幅、归一化、去重或消费清理的变量（如本轮经过分钟、好感度、位置、单轮消耗证据）。
   - **仅 LLM 管理**：其余软状态（心境、衣着描述、阶段软任务布尔值等）。

### 步骤 2 · 编写服务端程序控制器与子模块

在卡包插件目录（如 `mvu-plugin/`）下按职责拆模块，保持 `index.mjs` 极简：
- `controller.mjs`：导出 `classification`、`derived`（DAG）、`modulate`、`tick`、`foregroundHidden` 及世界书门控函数 `resolveWorldbookGate`。同时作为生成 `[mvu_code]` 条目的唯一真相源。
- `context.mjs`：注册 `registerWorldbookGate`、`registerPlayerAction`、`turnSection`、`candidateSection`、`settlementSection`，按通道精准拼装上下文（正文 / 前台候选 / 后台候选 / 后台结算）。
- 按需拆分功能模块（如 `economy.mjs`、`phone.mjs`、`appointments.mjs`、`timeline-store.mjs`），所有状态变更必须基于上一轮前态重算，确保**重试不叠加、回退与分叉各自独立继承**。

### 步骤 3 · 编写纯中文世界书与 `[mvu_code]` 生成

整理卡片源码（如 `card-source.mjs`），世界书按 4 类组织：
1. `[initvar]` 初始变量（含 `$meta` 定义）。
2. `[mvu_update]` 后台结算条目（常驻基础项 + 默认关闭的阶段任务项，纯中文零 EJS）。
3. 前台独立门控条目（阶段边界、周期体感、地点等，默认 `enabled: false`，由 `registerWorldbookGate` 按状态开启）。
4. `[mvu_code]` 只读源码说明条目（由构建脚本从控制器源码自动生成，前后台 0 Token 屏蔽）。

### 步骤 4 · 编写轻量侧栏 UI（`tavernUi`）

前端插件通过 `window.__ModuleLoader__.load` 注册 `{ name, inject: ['tavernUi'], apply(ctx) }`：
- 用 `ui.registerStatusSection` 在右侧栏「酒馆状态」注册分标签面板（如角色状态、钱包/购物、关系进度、日程、手机等）。
- 界面操作（如购物、递送物品）通过结构化小卡片写入输入框，不绕过正文偷改存档。
- 若有正文内联卡片（如微信消息、朋友圈），用 `ui.registerMediaRenderer` 渲染，并用 `ui.registerVariableReceiptSummary` 摘要本轮程序结算回执。

### 步骤 5 · 单元测试、打包 `.dshcard` 与实局验收

1. 为控制器 DAG、经济扣款/发薪、日程冲突与回退、手机投影、UI 渲染编写本地单元测试（`node --test`），全部通过。
2. 构建标准 `.dshcard` ZIP 卡包（包含 `card.json`、`dsh.json`、`plugins/<pluginName>/`、`assets/icon/images/main.*`，声明 `requires: { tavernApi: 8 }`，不设独立 `gameMode`）。
3. 导入本机 DSH Tavern 新开测试局，核对：
   - 世界书列表是否正确显示「程序开启 / 程序待命」与只读 `[mvu_code]`；
   - 前台上下文中无 `[mvu_code]` 与 `foregroundHidden` 噪声；
   - 重试同一轮、回退楼层、分叉对话时，时间/余额/库存/日程/手机状态全部与时间线严格一致。
