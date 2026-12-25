---
name: adapt-dsht
description: "将已有（或新建后的）人物卡适配、改造或局部维护为 DSH Tavern MVU / 程序化版本：标准 MVU 适配（变量、开场初值、后台更新规则、状态栏、迁移 ERA/旧状态协议），或程序化深度适配（MVU + 随卡程序控制插件 .dshcard，含 DAG/tick、世界书门控、零 EJS、界面直控与侧栏 UI）。从零创作普通/文字卡用 create-card，舞台素材演出用 create-dsh-card / stage，游玩故障诊断用 debug-card。"
---

# 适配 DSH Tavern 人物卡（标准 MVU / 程序化升级）

把传统文字卡、ERA / 文本状态块卡、重 EJS 世界书卡或外部 MVU / Helper 脚本卡改造成适配 DSH Tavern 的版本，或从零制作程序型人物卡。核心原则：**前台专注叙事演出与软剧情判断，后台用标准 MVU 结算变量，能由程序确定性计算和门控的逻辑绝不交给 LLM 心算。**

## 第一步：体检原卡并选择改造层级

1. **副本与归属**：新建任务中的卡直接修改；改造已有卡默认先用 `tavern_json`（`action: "copy"`, `copyName`）建独立副本保留原卡（用户明确要求原地修改时按指定目标操作）。独立世界书可能被多卡共享，不因复制人物卡就认为世界书已隔离；先核对绑定，单卡修改时用 `tavern_json`（`action: "isolateWorldbook"`）隔离。
2. **盘点现状**：先用 `tavern_json`（`action: "outline"`）一步查看字段长度、世界书条目与共享绑定、正则脚本、MVU 状态及格式校验，再按需用 `tavern_json`（`action: "read"` 或 `"search"`）精读具体指针内容。
3. **按复杂度选层（严禁对简单卡过度设计）**：
   - **层 1 · 标准 MVU 适配（零随卡插件）**：适用于普通文字卡加变量、ERA / 文本状态块迁移、切用 DSH Tavern 内置候选项、或仅需声明式掷骰/资源消费规则（`dsh.rules`）的卡片。直接用 `tavern_apply_mvu` 装配，不引入随卡 JS 插件。
   - **层 2 · 程序化深度适配（MVU + 随卡插件 `.dshcard`）**：适用于存在确定性公式推导/时间周期推进（DAG + `tick`）、复杂 EJS 条件门控、购物/背包/转账等界面直控交互、手机/日程等工具或后台同步子系统，或需要重构外部复杂 Helper 脚本与面板的卡片。沿用标准 MVU 与纯文字对话体验，搭配右侧栏轻量状态面板与随卡插件（`requires.tavernApi: 8`），不再重写整套全屏独立 `gameMode`（参考示例：[《同居女友》林微 v2.0](https://github.com/flizzywine/dshcard-linwei)）。

按需用 `tavern_read_skill_reference`（`name: "adapt-dsht"`）读取对应参考，不必一次全读：
- 写标准 MVU 面板 HTML、`<initvar>` 或直接编辑文件 → [MVU 格式约定](references/mvu-format.md)
- 有声明式掷骰、资源消费、价目表或阶段动作 → [AI 检定规则](references/dice-rules.md)
- 进入层 2 编写随卡程序控制器与上下文钩子 → [程序化架构与宿主钩子](references/architecture-and-hooks.md)
- 进入层 2 组织目录、打包 `.dshcard` 与验收 → [目录规范与验收清单](references/package-and-checklist.md)
- 已有卡内插件仅需局部接管 MVU 路径或维护 `[mvu_code]` → 加载 `tavern-plugin` 并读取其 `references/programmatic-mvu-worldbook.md`
- 用户还要舞台里的状态页 → 另加载 `stage` 按 `references/pages.md` 制作，共用同一份 MVU 变量

---

## 层 1 · 标准 MVU 适配（通用基础，层 2 同样遵守）

1. **梳理字段与旧协议**：列清旧显示项、变量路径、类型、初值与更新依据；固定设定留在原文。从 ERA 等旧状态协议迁移时，分清持久状态、更新命令与展示脚本：状态逐字段映射成 MVU 变量，计算与触发条件写进 `[mvu_update]`（或层 2 的程序控制器），前台不再输出旧命令。
2. **装配初值、规则与面板**：
   - 优先用 `tavern_apply_mvu` 一次提交默认初值、各开场差异值、更新规则和面板；工具自动装配开场标记、世界书条目和正则，不必重写开场正文。局部调整已有 MVU 卡的标准字段、初值或世界书条目时，可直接用 `tavern_json`（`action: "patch"`）原子修改（字段位于 `/raw/data/...`）。
   - 每个开场末尾写 `<initvar>` 和 `<mvu-status/>`。字段结构一致，值按各自场景填写，不借其他开场补齐；根包含 `"$meta": {"strictSet": true}`，让数组按字面值写入。玩法中会增减的数组和对象须标为可扩展（数组放 `"$__META_EXTENSIBLE__$"` 元素，对象写 `"$meta": {"extensible": true}`），否则后台加不进元素。
   - 世界书 `[mvu_update]` 条目定义字段变化依据，只根据已发生的事实结算；公式和机制来自原卡。增删改名时同步所有开场、规则与面板引用。
   - **局部修改已有 MVU 卡**：按实际卡片定位初值、更新规则、约束脚本与面板，不假定外部 MVU 卡已采用同一种布局。改开场正文时保留末尾 `<initvar>` 和 `<mvu-status/>`；外部约束脚本无法可靠同步时报告具体缺口，不强行重新转换。
3. **状态面板与旧逻辑清理**：
   - 标准面板可选主色、分组、字段及 `bar` / `list`（布尔字段可用 `yes` / `no` 指定显示词；未指定 `label` 时取末段，同组重名补最短父路径）；自定义或保留原美化时在 `panel.html` 提供完整 HTML。
   - 状态视图正则的 HTML 读取 MVU 变量并订阅更新事件。已有美化优先保留原观感并适配变量协议，脚本面板也可改造；无原美化时按题材设计窄屏可读面板。无法保留的显示项或交互要明确报告，不用基础列表掩盖缺失。
   - 整条删除的旧说明、开场状态块和正则可通过 `tavern_apply_mvu.remove` 清理；局部改写或批量替换用 `tavern_json`（`action: "patch"` 的 `textPatch` / `replaceAll` / `delete`）。只移除已替代的旧状态生成协议、相关正则以及候选项生成/展示逻辑。共享脚本只删相关部分，保留手机、开场主页、剧情选择、署名与其他无关美化；归属不明的逻辑保留并说明。

---

## 层 2 · 程序化深度适配（按需启用）

先并行读取 [references/architecture-and-hooks.md](references/architecture-and-hooks.md) 与 [references/package-and-checklist.md](references/package-and-checklist.md)，再按以下思路实施。

### 三种状态更新路径（按职责归类，不让 LLM 心算）

1. **程序按依赖自动推算（DAG + `tick`）**
   - LLM 只给极少数无法推算的输入（如“本轮经过多少分钟”、角色位置、软剧情任务是否达成）。
   - 程序通过 `ctx.tavern.registerMvuController` 的 `modulate`、`tick`、`derived` 自动推进时钟、跨日/星期/时段、生理周期、好感封顶与阶段晋升。
   - 纯程序托管变量归入 `codeOnly`（后台 LLM 不可见），并用只读 `[mvu_code]` 世界书条目展示托管逻辑（前后台 0 Token）。
2. **程序直接处理界面操作（`registerPlayerAction`）**
   - 适用于购物、背包、转账、送礼等确定性交互。玩家在侧栏完成后以结构化小卡片附入输入框，随本轮输入发送。
   - 程序算账、校验余额、扣款记账并维护库存；LLM 仅收到只读订单/物品结果在正文中自然承接。
3. **工具调用或独立后台 Agent（Tool Calling / `onTurnSettled`）**
   - **正文融合型（如微信、朋友圈）**：给前台正文 LLM 注册工具决定是否回消息，界面直接作为正文投影，回退剧情自动同步回退。
   - **长周期同步型（如共同日程与约定）**：用 `onTurnSettled` 触发独立后台成员从已完成正文提取约定写入日程流，到对应时段通过 `turnSection` 注入提醒。

### 核心门控、零 EJS 与实施步骤

1. **变量双维度划分**：将全部变量划分为 **仅程序管理（`codeOnly`）**（`derived` 目标与 `tick` 推进变量，后台不可见）、**共同管理（`coManaged`）**（LLM 提议、程序限幅/归一化/去重/消费清理）和 **仅 LLM 管理**（软状态、描述与阶段软任务布尔值）。
2. **服务端程序控制器与子模块**：在卡包插件目录（如 `mvu-plugin/`）按职责拆模块，保持 `index.mjs` 极简：
   - `controller.mjs`：导出 `classification`、`derived`、`modulate`、`tick`、`foregroundHidden` 及世界书门控 `resolveWorldbookGate`，同时作为生成 `[mvu_code]` 的唯一真相源。
   - `context.mjs`：注册 `registerWorldbookGate`、`registerPlayerAction`、`turnSection`、`candidateSection`、`settlementSection`，按通道精准拼装上下文。
   - 功能子模块（如 `economy.mjs`、`phone.mjs`、`appointments.mjs`、`timeline-store.mjs`）的所有状态变更须基于上一轮前态重算，保证**重试不叠加、回退与分叉各自独立继承**。
3. **纯中文白盒世界书与 `[mvu_code]`**：世界书分为 `[initvar]`、`[mvu_update]`（常驻基础项 + 默认关闭的阶段任务项，纯中文零 EJS）、前台门控条目（默认 `enabled: false`，由 `registerWorldbookGate` 实时开关，避免嵌套 EJS）和 `[mvu_code]`（构建脚本自动生成，前后台 0 Token）。
4. **轻量侧栏 UI（`tavernUi`）**：前端插件通过 `window.__ModuleLoader__.load` 注册 `{ name, inject: ['tavernUi'], apply(ctx) }`，用 `ui.registerStatusSection` 注册侧栏分标签面板；操作通过结构化小卡片写入输入框，不绕过正文偷改存档；按需用 `ui.registerMediaRenderer` 与 `ui.registerVariableReceiptSummary` 渲染正文卡片与结算回执。
5. **单元测试与 `.dshcard` 打包**：为 DAG、经济、日程、投影与 UI 编写本地 `node --test` 单元测试并全部通过；按目录规范打包标准 `.dshcard` ZIP 卡包（含 `card.json`、`dsh.json`、`plugins/<pluginName>/`、`assets/icon/images/main.*`，声明 `requires: { tavernApi: 8 }`，不设独立 `gameMode`）。

---

## 校验与交付

- 检查保存结果附带的格式校验；直接编辑文件后调用 `tavern_json`（`action: "validate"`）。修正 errors，判断 warnings 是否影响交付；核对每个开场、变量、规则与展示引用。
- 报告目标路径、采用的适配层级、实际改动、删除与保留的位置、校验结果及未覆盖的原美化缺口。
- 如需验证开场初值、变量结算、面板显示或程序化时间线一致性（世界书「程序开启 / 程序待命」、前台无 `[mvu_code]` 与 `foregroundHidden` 噪声、重试/回退/分叉状态一致），请用户在游玩区用保存后的卡开新局（或打开对应存档验证旧存档迁移）。
