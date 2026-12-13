# 复杂 MVU 变量卡的“常数级减负”架构设计

> 状态：已落地（2026-12-13）。  
> 关联引擎模块：[mvu-classification.js](../../tavern-plugin/lib/domain/mvu-classification.js)、[mvu-derived-graph.js](../../tavern-plugin/lib/domain/mvu-derived-graph.js)、[mvu-foreground-visibility.js](../../tavern-plugin/lib/domain/mvu-foreground-visibility.js)、[worldbook-gate.js](../../tavern-plugin/lib/domain/worldbook-gate.js)、[foreground-worldbook.js](../../tavern-plugin/lib/domain/foreground-worldbook.js)、[worldbook-mvu-entry.js](../../tavern-plugin/lib/domain/worldbook-mvu-entry.js)、[debug-prefix.js](../../tavern-plugin/lib/domain/debug-prefix.js)、[mvu-background-settlement.js](../../tavern-plugin/lib/domain/mvu-background-settlement.js)、[plugin-api.js](../../tavern-plugin/lib/plugin-api.js)。  
> 标杆参考卡片：《同居女友（林微）· MVU》（`mvu-plugin/controller.mjs`、`mvu/card-source.mjs`）。

**核心主线**：在不脱离 MVU 生态的前提下，通过 **权属减法 + 结构减法 + 时间减法** 三种垂直减法手段，把前后台 LLM 每轮需要关注的变量数量与认知负担压到**常数级**，让前台回归纯粹的文学创作、后台回归纯粹的语义记账、程序稳稳托住所有机械算术与状态流转。

---

## 1. 背景与核心痛点：传统复杂 MVU 卡的“变量膨胀诅咒”

当一张 MVU 人物卡从“好感 + 金钱”的玩具模型演进为包含时空作息、多阶段关系、生理周期、地点解锁、任务系统与动态世界书的完整长线作品时，传统“全部变量交给 LLM + 世界书硬写条件模板”的做法会迅速触发**变量膨胀诅咒**：

1. **算术、时钟与硬规则频频错乱**：LLM 本质是语义推理引擎而非确定性计算器。让后台 LLM 自己做 60 进制时间进位、24:00 跨日递增、28 天周期取模、单轮限幅与每日配额累计、按阶段动态封顶等运算，稍有分心就会算错时间、漏跨日、或者直接突破阶段上限。
2. **前台 Prompt 噪声与提前剧透**：所有变量一股脑放进前台 `<variable_directory>` 或大段 EJS `if/else` 条件套娃中，不仅白白消耗上下文预算，还会把“阶段 3 告白任务”“阶段好感上限 25/55/80”“内部计数”提前暴露给前台模型，诱发“上帝视角剧透”或无意识抢跑。
3. **机械 diff 回灌污染正文**：传统实现常把每轮结算后的变量变更 diff 直接回灌给前台模型。大量机械状态跳变（如时钟 `+2` 分钟、在场状态切换、周期天数变化、内部计数 `+1`）反复刺激前台，容易让正文出现“报数感”、机械重复状态栏内容或强行围绕无关数值造句。
4. **长局扩展失控**：业务复杂度线性增长时（变量从 15 → 35 → 100+），后台每轮都要通读越来越长的 `[mvu_update]` 规则书和全量 `stat_data` 快照。无关阶段的规则与衍生字段挤占注意力，导致漏更、误改、格式违规和重试率成倍上升。

---

## 2. 核心设计哲学与最终三类变量模型

### 2.1 核心设计哲学：不脱离 MVU 范畴，最大化复用既有生态基建

整套架构**没有脱离 MVU 范畴**，更没有为了解决复杂卡问题而另起炉灶造一套封闭的游戏引擎。我们的核心原则是：**在 MVU 与 DSH Tavern 既有基建之上做渐进式增强与垂直减法，最大化复用现有生态与工程能力**：

- **复用 MVU 状态与时间线底座**：继续使用 `[initvar]` 初始化、`stat_data` 存储树、`$meta.limits` 静态校验，以及酒馆原生的楼层快照、回退、重生成与分叉时间线一致性——卡片插件无需自造数据库、存档或时间线同步引擎。
- **复用 DSH Tavern 前后台分离结算基建**：直接复用原生前后台分离结算管道、`mvu_submit_update` 分段校验重试、Prompt Cache 稳定前缀、`promptVariables` 视图裁剪，以及前台 `<variable_directory>` 与 `tavern_read_variables` 按需翻查工具。
- **复用传统世界书生态**：继续使用传统世界书条目管理、可视化编辑器、`[mvu_update]` 规则解析、极简 EJS 数值插值与 `.dshcard` 标准导入导出，不发明封闭 DSL，创作者随时能在世界书界面直观审阅和微调纯中文条目。
- **复用展示与打包生态**：继续使用 `<mvu-status/>` 正则状态面板、`mvuVisibility` 隐藏机制（`unlisted` / `hidden`）以及 `.dshcard` 内嵌卡片插件打包机制。

这套哲学的直接红利是双重的：一方面将新卡的工程复杂度与调试成本降到最低，另一方面对海量存量传统 MVU 卡保持 **100% 零迁移成本的向下兼容**。

### 2.2 彻底消除“名不正”：最终三类正交变量模型

过去容易把“混合管理 / 程序状态 / 派生公式”混为一谈，导致分类边界模糊。当前引擎已将概念彻底理顺：在 `stat_data` 中，任何叶子变量都且仅属于以下 **3 个互不重叠的干净类别**之一：

| 变量类别 | 引擎分类标识 | 谁来写 | 状态性质 | 核心职责 | 典型例子（林微卡） |
| --- | --- | --- | --- | --- | --- |
| **① 剧情基础变量**（含共同管理 `coManaged`） | 默认 `{ llm: true, code: false }`；共同管理 `{ llm: true, code: true }`（可选 `deltaOnly: true`） | 后台 LLM（共同管理项再经程序 `modulate` / `tick` 调制或默认推进） | 有状态真源（剧情事实） | 表达必须靠语义理解才能判定的剧情进展、情绪、地点移动与长期记忆 | `主角位置`、`林微心境`、`最近事件`、`破冰谈心`；共同管理：`好感度`、`林微位置`、`陪伴延后说明`、`当前衣着简述` |
| **② 程序基础变量**（`codeOnly` stateful） | `{ llm: false, code: true, kind: 'stateful' }`（或 `codeOnly: [...]`） | 仅程序控制器 `tick` / `modulate(codeDeltas)` | 有状态真源（机械状态） | 表达严格确定性推进的机械真源与内部计数，后台 LLM 完全不可见 | 业务真源：`累计天数`、`当前时间`、`今日作息概要`、`阶段索引`、`咖啡馆偶遇或约会`；内部计数：`今日好感已涨`、`今日好感统计日` |
| **③ 派生变量**（`derived` DAG） | 在 `derived` 中声明，引擎自动归入 `{ llm: false, code: true, kind: 'derived' }` | 仅引擎 Stage 4 派生 DAG 拓扑求值 | 无独立真源（纯函数公式） | 由基础变量或其他上游派生变量唯一推导出的展示态、聚合态或门控布尔信号 | `星期`、`时段`、`林微在场状态`、`是否同处一室`、`周期天数/阶段/体感`、`林微当前去向`、`关系阶段`、`阶段好感上限`、`好感达标`、`/系统门控/应当注入*` |

> 说明：在引擎底层的 [mvu-classification.js](../../tavern-plugin/lib/domain/mvu-classification.js) 中，用正交双维度 `(llm, code)` 表示写权属，并通过 `kind: 'stateful' | 'derived'` 区分程序基础变量与派生变量；不再把 `hybrid` 当作含混的第四类，而是明确归入“剧情基础变量中带有程序护栏/默认推进的共同管理子集”。

### 2.3 单一真源（SSOT）铁律

**所有派生变量永远只由声明式 DAG 从基础变量唯一推导，不存在第二写入入口。**

- 正常后台结算中，派生路径在 `schema`、`snapshot`、`variable_limits` 中全部裁剪隐藏；即使模型强行向派生路径提交写入，也会被写入前剥离层直接丢弃并记入诊断。
- 即使在开发者最高权限的 `/force` 强制跳关模式下，引擎也通过 `extractDerivedOnlyClassification` **保持派生路径隐藏且只读**：开发者只需直改基础变量（如把 `累计天数` 改为 7、`阶段索引` 改为 3、`好感度` 改为 80），Stage 4 的 DAG 就会自动把 `星期`、`周期天数`、`周期阶段`、`体感状态`、`关系阶段`、`阶段好感上限`、`好感达标` 以及全部门控信号联算一致，彻底杜绝“改了阶段索引却忘了改关系阶段名和上限”的脏状态。

### 2.4 前后台职责解耦闭环

整套架构将一轮对话拆解为三个高度内聚的角色：

- **前台 LLM = 纯粹的作家**：不操心数值算术、不接收机械变量变更 diff 回灌（`hideAllUpdatesFromForeground: true`）。当前场景、阶段分寸、生理体感、时空与日程变化由**动态世界书门控**按需主动推送；受限后的 `<variable_directory>` 与 `tavern_read_variables` 退居为“长尾生活资料档案柜”，只在需要回忆过往事件、待办约定或细节衣着时按需查阅。
- **后台 LLM = 纯粹的书记员**：不写文、不算数、不管未激活阶段的规则。每轮只阅读当前激活的精简 `[mvu_update]` 与裁剪掉全部程序/派生字段后的极简快照，专注把本轮正文里真实发生的语义事实准确落到少量剧情基础变量上。
- **程序控制器 = 规则底座 + DAG 派生引擎 + 世界书门控**：承接全部确定性推进（`tick`）、数值护栏（`modulate`）、拓扑级联派生（`derived`）与前后台世界书精准开关（`registerWorldbookGate`）。

```mermaid
flowchart TB
    User["玩家输入（或 /debug / /force 指令）"] --> FG_Gate["世界书门控 stage='foreground'<br/>精准开关纯中文条目与极简插值条目"]
    FG_Gate --> FG_Prompt["前台 Prompt 组装<br/>动态世界书主动推送 + 零 diff 回灌<br/>受限 variable_directory（仅长尾生活资料）"]
    FG_Prompt --> FG_LLM["前台 LLM（纯粹的作家）<br/>按需调用 tavern_read_variables 翻查档案"]
    FG_LLM --> Story["输出纯文字剧情正文"]

    Story --> BG_Gate["世界书门控 stage='settlement'<br/>仅开启当前阶段未完成的 0~1 条软任务 [mvu_update]"]
    BG_Gate --> BG_Prune["后台视图裁剪<br/>剔除全部 codeOnly 与 derived 字段<br/>（/force 仅剔除 derived 与 unlisted）"]
    BG_Prune --> BG_LLM["后台 LLM（纯粹的书记员）<br/>提交 mvu_submit_update 剧情基础变量提案"]

    BG_LLM --> S1["Stage 1：剥离未授权路径 + 共同管理契约预检"]
    S1 --> S2["Stage 2：modulate 护栏调制 + limits 静态裁剪<br/>（/force 跳过）"]
    S2 --> S3["Stage 3：tick 确定性推进程序基础变量<br/>（/force 跳过）"]
    S3 --> S4["Stage 4：derived DAG 拓扑级联求值（+ derive 兼容层）<br/>（正常与 /force 均强制执行）"]
    S4 --> Commit["原子落盘当前楼层 MVU 快照 stat_data"]
    Commit --> UI["玩家状态栏（mvu-status）自动读取全量最新快照"]
    Commit -. "下一轮输入状态" .-> FG_Gate
```

---

## 3. 三种核心减法手段

### 3.1 第一刀 · 权属减法（把机械状态交回程序基础变量 + 共同管理护栏）

**目标**：把一切不依赖语义判断的机械计算与硬规则从后台 LLM 手里彻底剥离，只把“需要读懂故事才能判断”的字段留给 LLM。

#### 1. 三层分类解析与双维度声明

引擎在 [mvu-classification.js](../../tavern-plugin/lib/domain/mvu-classification.js) 中支持三层优先级合并：

> **插件注册 `registerMvuController({ classification })`** > **卡片扩展 `extensions.dsh_tavern.mvuClassification`** > **内联 `[initvar]` 中的 `$meta.classification`**

路径匹配支持精确路径与 `*` / `**` 通配符；未声明的路径默认归属纯 LLM 管理（`{ llm: true, code: false }`）。控制器侧支持极简双列表声明：

```js
ctx.tavern.registerMvuController({
  name: 'linwei-mvu-controller',
  classification: {
    // 程序基础变量（codeOnly stateful）：后台不可见、不可写
    codeOnly: [
      '/时空/累计天数',
      '/时空/当前时间',
      '/日程/今日作息概要',
      '/关系/阶段索引',
      '/关系/当前阶段任务/咖啡馆偶遇或约会',
      '/系统门控/今日好感已涨',
      '/系统门控/今日好感统计日',
    ],
    // 共同管理（coManaged）：LLM 按剧情提议，程序做护栏调制或默认推进
    coManaged: [
      '/关系/好感度',
      '/时空/林微位置',
      '/日程/陪伴延后说明',
      '/记忆与扩展/预留扩展/当前衣着简述',
    ],
  },
  derived: LINWEI_MVU_DERIVED,
  foregroundHidden: ['/时空/本轮经过分钟', '/关系/当前阶段任务'],
  hideAllUpdatesFromForeground: true,
  modulate(ctx) { /* 共同管理护栏 */ },
  tick(ctx) { /* 确定性机械状态推进 */ },
})
```

同时，Stage 1 写入契约预检（[mvu-write-gate.js](../../tavern-plugin/lib/domain/mvu-write-gate.js)）为共同管理提供两道安全网：
- **混合容器保护（`code-container-split`）**：若某容器下包含 `codeOnly` 子字段，禁止后台 LLM 对整个容器执行 `replace`/`remove`/`move`，强制细化到具体子路径，防止整对象覆写误伤程序字段。
- **纯增量契约（`deltaOnly`）**：声明 `deltaOnly: true` 的共同管理字段禁止 `replace`，强制 LLM 提交 `op: "delta"` 净变化量，由引擎按 `baseline + toolDelta + codeDelta + llmDelta` 原子合成。

#### 2. `tick` 确定性状态推进

在 Stage 3，`controller.tick(ctx)` 接收 `baseline`、经过 Stage 2 后的 `state`、`llmOperations`、`storyText` 以及引擎提供的确定性伪随机数生成器 `seededRandom(ruleId)`（以 `chatId + branchId + turn + ruleId` 播种，采用 xmur3 + mulberry32，确保回退、重生成、分叉时作息与穿搭 100% 可复现）。

以林微卡为例，`tick` 接管了四类最容易让 LLM 算错的机械逻辑：
- **60 进制时钟与跨日进位**：LLM 只需估算 `/时空/本轮经过分钟`（简短对话甚至可以不提交，默认推进 `+2` 分钟）；`tick` 自动完成分钟累加、按 1440 分钟取模并进位 `/时空/累计天数`。
- **跨日确定性作息与换装**：跨日时调用 `seededRandom('daily-schedule')` 与 `seededRandom('daily-outfit')` 抽取次日作息与穿搭；若处于生理期（周期第 1~5 天），自动过滤外出写生改为室内休息并切换保暖居家服。
- **默认位置与陪伴延后清理**：非跨日时按当前时刻对照作息表自动切换 `/时空/林微位置`（除非本轮剧情明确邀约或留步陪伴）；跨日、进入洗浴/就寝时段或两人分开时自动清空 `/日程/陪伴延后说明`。
- **硬任务自动置位与硬天数晋升门槛**：两人在街角咖啡馆同处一室时自动置位 `咖啡馆偶遇或约会 = true`；晋升阶段时强制校验程序硬天数门槛（阶段 1→2 需满 2 天、2→3 需满 4 天、3→4 需满 7 天）与全部硬/软任务条件，全部满足才推进 `/关系/阶段索引`。

#### 3. `modulate` 共同管理硬护栏

在 Stage 2，`controller.modulate(ctx)` 拦截并调制 LLM 提交的提案，返回 `{ operations, codeDeltas, autoDefaults, modulated, signals }`。

以林微卡的 `/关系/好感度` 为例，后台 `[mvu_update]` 只需告诉 LLM “实行默认 0 分制，按真实情绪价值提议”，全部数值防线交由 `modulateAffectionProposal` 硬执行：
1. **单轮限幅**：把 LLM 提议的原始增量硬收束在 `[-8, +3]`（扣分保留 `-8`，正向收紧至 `+3`）；
2. **生理期关怀倍率**：若处于 `生理期` 或 `经前敏感` 且本轮正文命中热茶/安抚等关怀关键词，正向增量自动触发 `×2` 倍率；
3. **阶段动态封顶**：严格不超过当前阶段的 `阶段好感上限`（`25 / 55 / 80 / 100`），彻底杜绝未完成阶段任务就好感溢出的“穿墙”现象；
4. **每日正增长硬配额**：借助 `unlisted` 内部计数 `/系统门控/今日好感已涨` 与 `/系统门控/今日好感统计日`，施加每日 `+5` 正增长上限，并通过 `codeDeltas` 原子落盘、跨日自动归零（旧局缺失这两个键时安全跳过写入，只保留单轮与阶段限幅）。

---

### 3.2 第二刀 · 结构减法（声明式派生变量 DAG）

**目标**：把所有“可由其他变量唯一推导”的字段从 LLM 视野和手写胶水代码中彻底抽离，收敛为一份声明式有向无环图（DAG）。

#### 1. 声明式 API 与编译期安全保障

在 [mvu-derived-graph.js](../../tavern-plugin/lib/domain/mvu-derived-graph.js) 中，控制器通过 `registerMvuController({ derived })` 声明派生节点，支持对象完整形态与函数简写：

```js
derived: {
  '/生理周期/周期天数': {
    deps: ['/时空/累计天数'],
    description: '由累计天数按 28 天周期循环推算（第 1 天对应周期第 27 天）',
    compute: ({ get }) => computeCycleDay(get('/时空/累计天数')),
  },
  '/生理周期/周期阶段': {
    deps: ['/生理周期/周期天数'],
    description: '由周期天数映射 5 阶段',
    compute: ({ get }) => resolveCyclePhase(get('/生理周期/周期天数')),
  },
  '/系统门控/应当注入时空': {
    deps: ['/时空/累计天数', '/时空/当前时间', '/时空/时段', '/时空/主角位置', '/时空/林微位置', '/日程/林微在场状态'],
    when: ({ has }) => has('/系统门控'), // 旧局兼容守卫
    foregroundVisible: false,            // 默认即为 false，可显式改为 true 放行前台
    compute: ({ get, getPrevious }) => { /* 对比前后状态决定是否放行注入 */ },
  },
}
```

注册期立即执行静态编译（`compileMvuDerivedGraph`）：
- **严格路径校验**：拒绝空路径、根路径 `/`、含 `$meta` 路径以及通配符 `*` / `**`，确保每个派生节点对应唯一确定目标。
- **静态环检测**：立即拦截自环，并用 Kahn 拓扑排序 + 3-color DFS（`findCyclePath`）在注册期直接捕获任意长度的循环依赖（包括跨多个控制器的循环依赖），报错给出精确环路（如 `A -> B -> C -> A`）。
- **确定性拓扑定序**：按 `(level, declarationIndex)` 排序，保证上游节点永远先于下游节点求值；同一层按声明顺序稳定执行。

#### 2. Stage 4 级联求值与前后台双向隐身

- **自动分类**：`mergeDerivedAutoClassification` 自动把全部 `derived` 目标路径归类为 `{ llm: false, code: true, kind: 'derived' }`，作者无需在 `classification.codeOnly` 中重复抄写。
- **默认前后台双向隐身**：
  - 后台侧：`schema`、快照、`variable_limits` 全部裁剪，LLM 看不见、写不动；
  - 前台侧：由 [mvu-foreground-visibility.js](../../tavern-plugin/lib/domain/mvu-foreground-visibility.js) 默认隐藏全部 `codeOnly` 与 `derived` 路径；若确实希望前台能翻查某个派生值，只需在该节点声明 `foregroundVisible: true` 或在控制器级配置 `foregroundVisible: ['/路径']` 白名单放行。
- **级联求值上下文**：Stage 4 按拓扑顺序逐节点求值。若节点声明了 `when(evalCtx)` 且返回假值则安全跳过（例如林微卡用 `has('/系统门控')` 兼容无门控容器的旧存档）；`compute(evalCtx)` 可通过 `get` / `has` 读取本轮最新状态、通过 `getPrevious` / `previousState` 读取本轮结算前基线，实现变化检测型门控派生。
- **向后兼容**：若旧控制器仍实现了手写 `derive(ctx)`，引擎在声明式 DAG 之后继续执行 `derive(ctx)`，100% 兼容不破坏。

#### 3. 林微卡真实派生 DAG 简图（16 个派生节点）

林微卡共声明 **16 个派生节点**（11 个业务派生 + 5 个门控派生），全部由底层少数基础变量级联推导：

```mermaid
flowchart LR
    subgraph Base["上游基础变量（剧情基础 + 程序基础）"]
        B_Day["/时空/累计天数 (程序)"]
        B_Time["/时空/当前时间 (程序)"]
        B_Hero["/时空/主角位置 (剧情)"]
        B_LW["/时空/林微位置 (共同)"]
        B_Sched["/日程/今日作息概要 (程序)"]
        B_Delay["/日程/陪伴延后说明 (共同)"]
        B_Stage["/关系/阶段索引 (程序)"]
        B_Aff["/关系/好感度 (共同)"]
    end

    subgraph BizDerived["业务派生节点（11 个）"]
        D_Week["/时空/星期"]
        D_Slot["/时空/时段"]
        D_Pres["/日程/林微在场状态"]
        D_Tog["/时空/是否同处一室"]
        D_CDay["/生理周期/周期天数"]
        D_CPhase["/生理周期/周期阶段"]
        D_CSens["/生理周期/体感状态"]
        D_Where["/日程/林微当前去向"]
        D_SName["/关系/关系阶段"]
        D_SCap["/关系/阶段好感上限"]
        D_AReach["/关系/当前阶段任务/好感达标"]
    end

    subgraph GateDerived["门控派生节点（5 个，when: has '/系统门控'）"]
        G_TS["/系统门控/应当注入时空"]
        G_TSCnt["/系统门控/时空注入计数"]
        G_TSGap["/系统门控/距上次时空注入轮数"]
        G_Sched["/系统门控/应当注入日程"]
        G_Loc["/系统门控/应当注入地点"]
    end

    B_Day --> D_Week
    B_Day --> D_CDay
    D_CDay --> D_CPhase
    D_CDay --> D_CSens
    D_CPhase --> D_CSens

    B_Time --> D_Slot
    B_Time --> D_Pres
    B_Hero --> D_Pres
    B_LW --> D_Pres
    B_Hero --> D_Tog
    B_LW --> D_Tog
    D_Pres --> D_Tog

    B_Time --> D_Where
    B_LW --> D_Where
    B_Sched --> D_Where
    B_Delay --> D_Where
    D_Pres --> D_Where
    D_CPhase --> D_Where

    B_Stage --> D_SName
    B_Stage --> D_SCap
    B_Aff --> D_AReach
    D_SCap --> D_AReach

    B_Day --> G_TS
    B_Time --> G_TS
    D_Slot --> G_TS
    B_Hero --> G_TS
    B_LW --> G_TS
    D_Pres --> G_TS
    G_TS --> G_TSCnt
    G_TS --> G_TSGap

    B_Day --> G_Sched
    B_Time --> G_Sched
    B_Sched --> G_Sched
    B_Delay --> G_Sched
    D_CDay --> G_Sched

    B_Hero --> G_Loc
    B_LW --> G_Loc
    B_Stage --> G_Loc
```

---

### 3.3 第三刀 · 时间减法（动态世界书门控）

**目标**：不是所有合法变量和世界书设定都在“此时此刻”需要被 LLM 看到。通过时间维度上的动态门控，让未激活阶段、未发生状态、无变化信息的世界书与 `[mvu_update]` 彻底保持 **0 Token 静默**。

#### 1. `registerWorldbookGate` 统一门控机制

在 [worldbook-gate.js](../../tavern-plugin/lib/domain/worldbook-gate.js) 与 [plugin-api.js](../../tavern-plugin/lib/plugin-api.js) 中，插件通过 `ctx.tavern.registerWorldbookGate(fn)` 注册门控函数：

- **输入上下文**：`{ gameId, chat, card, stage, statData, entries }`，其中 `stage` 明确区分 `'foreground'`（前台正文生成）与 `'settlement'`（后台变量结算）。
- **返回覆写映射**：键可匹配条目的 `uid`、`sourceUid`、`ref`、`comment`、`title` 或 `name`，值为布尔值（控制 `enabled`）或 `{ enabled?, content?, constant?, primaryKeys? }`。
- **硬安全边界**：`[mvu_code]` 条目永远 0 Token 屏蔽，门控函数无权覆写或强行开启 `[mvu_code]`。

#### 2. 后台结算门控：拆分阶段软任务，单轮最多开 1 条

在林微卡中，3 个阶段的语义软任务（`破冰谈心`、`真诚安抚烦恼`、`正式告白回应`）不再堆在一条大 `[mvu_update]` 里，而是拆分为 3 条默认 `enabled: false` 的独立条目：
- `03a_[mvu_update] 阶段1软任务·破冰谈心` → 仅 `stageIdx === 1 && !tasks.破冰谈心` 时开启；
- `03b_[mvu_update] 阶段2软任务·真诚安抚烦恼` → 仅 `stageIdx === 2 && !tasks.真诚安抚烦恼` 时开启；
- `03c_[mvu_update] 阶段3软任务·正式告白回应` → 仅 `stageIdx === 3 && !tasks.正式告白回应` 时开启。

结果：**3 条阶段软任务在任意一轮最多同时开启 1 条；一旦当前阶段软任务达成或进入阶段 4，3 条全部关闭（0 Token）**。后台 LLM 绝不会被未来阶段的判定标准干扰，也不会反复重审已完成的旧任务。

#### 3. 前台世界书门控：告别 EJS 套娃 + “从关到开必注入一次”

传统复杂卡常把所有阶段分寸、生理体感、解锁地点塞进一两条巨型 EJS 模板里，维护困难且极易误触发。引入 `registerWorldbookGate` 后，林微卡的前台动态世界书被彻底拆平为 **11 条默认 `enabled: false` 的独立条目**：
- **9 条纯中文零 EJS 条目**：4 条阶段边界（4 选 1）、2 条生理体感（仅生理期/经前敏感各开 1 条，平稳期全关 0 Token）、3 条地点条目（基础场景 + 阶段 2 解锁街角咖啡馆 + 阶段 3 解锁晚风游乐场）；
- **2 条极简数值插值条目**（去掉外层 `if` 门控，仅做数值拼装）：`[时空] 当前时空与在场`、`[日程] 今日日程与去向`，由派生门控 `/系统门控/应当注入时空`（跨日、跨时段、本轮 ≥30 分钟、位置/在场变化或满 5 轮防遗忘）与 `/系统门控/应当注入日程` 精准放行。

**引擎级“从关到开前台必注入一次”保障**（[worldbook-entry-classification.js](../../tavern-plugin/lib/domain/worldbook-entry-classification.js) + [foreground-worldbook.js](../../tavern-plugin/lib/domain/foreground-worldbook.js)）：
1. 被门控命中的条目会被打上 `gateControlled: true`，自动归类为 `dynamic: true`。
2. 当门控将其关闭（`enabled: false`）时，该条目不在 `selectedEntries` 中，引擎会清理其 `virtualState.entries[ref]` 缓存。
3. 当状态变化使门控将该条目**从关切开**时，因无上一轮缓存记录（`!previous`），引擎必定触发渲染（即便是纯中文静态文本也会直接提取正文）并因 `renderHash` 变化将其推送进本轮前台上下文——**确保阶段晋升、生理期到来、地点切换或新地点解锁的第一时间，前台作家必定收到且只收到一次清晰通知**。
4. 在持续开启且内容不变的后续轮次中，引擎按 `renderHash` 自动去重，避免每轮重复注入相同设定浪费上下文。

---

## 4. 完整权限与可见性矩阵 + 传统 MVU 卡兼容策略

### 4.1 五视角完整权限与可见性总表

| 变量类别与细分 | 正常后台结算（`schema` / 快照 / `mvu_submit_update`） | 正常前台（`<variable_directory>` / `tavern_read_variables` / diff 回灌） | `/debug` 边界测试 | `/force` 强制跳关 | 玩家状态栏（`<mvu-status/>`） |
| --- | --- | --- | --- | --- | --- |
| **① 剧情基础 · 普通 LLM**（如 `主角位置`、`林微心境`） | **可见 / 可写**（受 `$meta.limits` 校验） | **目录可见 / 可读**；diff 回灌取决于 `hideAllUpdatesFromForeground`（开启后为 0） | **可见 / 可写**（保留全部硬限制） | **可见 / 可写**（跳过静态限幅与阻尼） | **可见（只读）** |
| **① 剧情基础 · `foregroundHidden`**（如 `本轮经过分钟`、阶段软任务） | **可见 / 可写**（软任务按门控激活对应 `[mvu_update]`） | **完全隐身**（目录隐藏、工具不可见、无 diff 回灌） | **后台可见 / 可写**；前台仍隐身 | **后台可见 / 可写**；前台仍隐身 | **按状态栏模板决定**（不受 `foregroundHidden` 影响） |
| **① 剧情基础 · 共同管理 `coManaged`**（如 `好感度`、`林微位置`） | **可见 / 可提议**（经 `modulate` 限幅/倍率/封顶与契约校验） | **目录可见 / 可读**（未进 `foregroundHidden` 时）；无 diff 回灌 | **可见 / 可提议**（**保留 `modulate` 硬护栏**） | **完全解锁可直写**（跳过 `modulate`、`limits` 与 `tick`） | **可见（只读）** |
| **② 程序基础 · 业务真源**（`codeOnly stateful`，如 `累计天数`、`阶段索引`） | **完全隐身 / 禁写**（视图裁剪 + 写入前剥离，仅 `tick` 推进） | **默认隐身 / 无 diff**（除非显式加入 `foregroundVisible` 白名单） | **后台仍隐身 / 禁写**（`tick` 照常运行） | **解锁可见 / 可直写**（支持 `replace` 一键跳天/跳阶段） | **可见（只读）** |
| **② 程序基础 · 内部计数**（`codeOnly stateful` + `mvuVisibility: 'unlisted'`，如 `/系统门控/今日好感已涨`） | **完全隐身 / 禁写** | **完全隐身 / 无 diff** | **后台仍隐身 / 禁写** | **仍保持隐身 / 禁写**（`unlisted` 保护不被 `/force` 暴露） | **隐藏**（`unlisted` 对状态栏/普通视图不列出） |
| **③ 派生变量 · 默认**（`derived` DAG，如 `星期`、`关系阶段`、`阶段好感上限`） | **完全隐身 / 禁写**（视图裁剪 + 写入前剥离） | **默认隐身 / 无 diff** | **完全隐身 / 禁写**（Stage 4 DAG 自动重算） | **仍保持隐身 / 禁写**（SSOT 铁律，由 Stage 4 DAG 唯一联算） | **可见（只读）**（`unlisted` 子树除外） |
| **③ 派生变量 · 白名单放行**（`derived` + `foregroundVisible: true`） | **完全隐身 / 禁写** | **目录可见 / 可读**；diff 回灌默认关闭（`hideCodeUpdatesFromForeground` 默认 `true`） | **后台仍隐身 / 禁写** | **后台仍隐身 / 禁写**（Stage 4 DAG 自动联算） | **可见（只读）** |

> 补充说明：`mvu-foreground-visibility.js` 中 `hideCodeUpdatesFromForeground` 默认为 `true`（即使未开启 `hideAllUpdatesFromForeground: true`，程序管理与派生路径的变更也默认不回灌前台）；当卡片使用动态世界书推送状态时，推荐直接开启 `hideAllUpdatesFromForeground: true`，将前台 diff 回灌彻底归零。

### 4.2 传统无控制器 MVU 卡 100% 零回归兼容策略

1. **前台零开销短路**：[mvu-foreground-visibility.js](../../tavern-plugin/lib/domain/mvu-foreground-visibility.js) 的 `buildMvuForegroundPolicy` 在检测不到任何 `foregroundHidden`、`mvuVisibility`、`codeOnly`/`derived` 规则或更新隐藏开关时，直接返回 `null`——传统 MVU 卡完全不走过滤路径，保持 100% 原生行为。
2. **后台原生快速路径**：[mvu-background-settlement.js](../../tavern-plugin/lib/domain/mvu-background-settlement.js) 在 `hasPipeline = Boolean(classification || derivedClassification || controllers.length > 0)` 为 `false` 时，直接走既有原生结算路径（仅做 `narrativeDamper` 与 `gate.prepare`），不触发任何额外钩子或分类裁剪。
3. **存量存档平滑演进**：新版本卡片通过 DAG 节点 `when` 守卫（如 `({ has }) => has('/系统门控')`）和控制器存在性探测（如 `hasDailyAffectionTracker(state)`），在老存档缺少新增内部容器时自动降级跳过，不报错、不破坏老局。

---

## 5. 配套开发与调试引擎基建

为了让“三刀减负”不仅在运行期高效，在开发、审阅与测试期也具备极高透明度，引擎配套落地了三项基建：

### 5.1 0 Token 只读源码生成 `[mvu_code]` 世界书（代码即文档）

- **引擎硬屏蔽**：[worldbook-mvu-entry.js](../../tavern-plugin/lib/domain/worldbook-mvu-entry.js) 定义了 `isMvuCodeEntry`（匹配 `[mvu_code]` 标题前缀）。无论条目在世界书中是开启还是常驻，在前台上下文组装与后台结算组装中都 **0 Token 完全屏蔽**，且 `worldbook-gate.js` 禁止任何门控函数启用或覆写 `[mvu_code]`。
- **只读 UI 审阅**：世界书编辑器（`worldbook-detail.js`）将其归入独立分组并以“程序管理 · 只读，不进入 LLM”展示，允许作者和好奇的玩家直接查阅程序规则。
- **单一真相源自动构建**：林微卡的构建脚本（`card-source.mjs` 中的 `buildMvuCodeEntries`）直接读取真实生效的 `mvu-plugin/controller.mjs` 源码，自动提取 4 条 `[mvu_code]` 条目——包含 16 节点派生 DAG 依赖表、前台可见性隔离表以及 `advanceTimeAndDay`、`modulateAffectionProposal`、`evaluateStagePromotion`、`resolveLinweiWorldbookGate` 的真实函数体与 JSDoc，彻底杜绝“代码改了、说明文档过时”的漂移问题。

### 5.2 局内世界书实时门控灯

当世界书条目被 `registerWorldbookGate` 接管后，静态开关（`enabled`）不再代表当前轮次的真实激活状态。引擎通过 `annotateWorldbookEntriesWithGates`（[worldbook-gate.js](../../tavern-plugin/lib/domain/worldbook-gate.js)）在局内查看世界书时做一次**只读投影评估**（普通条目按 `stage: 'foreground'`、`[mvu_update]` 按 `stage: 'settlement'`），不修改条目的静态配置，仅附加 `gateControlled: true` 与 `gateEffectiveEnabled`，在世界书列表与详情页实时点亮三态门控灯（`worldbook-detail.js` / `worldbook-switcher.js`）：

| 门控灯状态 | 判定条件 | 含义 |
| --- | --- | --- |
| **程序开启**（`on`） | `gateControlled && gateEffectiveEnabled === true` | 当前局状态下由程序门控动态开启生效 |
| **程序关闭**（`off`） | `gateControlled && gateEffectiveEnabled === false && entry.enabled !== false` | 静态默认开启，但当前轮被程序门控动态关闭 |
| **程序待命**（`standby`） | `gateControlled && gateEffectiveEnabled === false && entry.enabled === false` | 静态默认关闭，当前条件未触发，等待程序门控唤醒（0 Token） |

### 5.3 `/debug` vs `/force` 双模式调试与 `/` 斜杠指令补全

在 [debug-prefix.js](../../tavern-plugin/lib/domain/debug-prefix.js) 与 [debug-prefix-commands.js](../../tavern-plugin/src/client/features/debug-prefix-commands.js) 中，引擎为卡片作者提供了两把语义清晰、互不混淆的调试手术刀：

| 维度 | `/debug <指令>`（测防线） | `/force <指令>`（一键跳关） |
| --- | --- | --- |
| **核心用途** | 压过人设慢热与克制，检验程序硬护栏是否牢靠 | 跳过漫长铺垫，直接把存档推到后期阶段/天数验证世界书门控与派生联动 |
| **前台行为** | 注入最高优先级测试指令，快速演进目标剧情事实 | 无条件解除人设克制、关系边界与世界观阻拦，直接落盘强制事实 |
| **后台可见/可写变量** | 与正常结算一致（仅剧情基础变量） | 解锁全部**非 `unlisted` 基础变量**（含 `codeOnly stateful` 与 `coManaged`），**派生变量仍隐藏且禁写** |
| **Stage 2/3 程序逻辑** | **全部保留**：`modulate` 限幅/倍率/每日配额/阶段封顶、`limits`、`tick` 照常执行 | **全部跳过**：绕过写门控、`modulate`、阻尼、静态限幅与 `tick` |
| **Stage 4 派生 DAG** | 正常执行 | **强制执行**：依据 `/force` 改好的基础变量自动联算全部派生字段，保证状态树 100% 自洽 |

同时，客户端在输入框注册了纯文本 `/` 触发源（`debug-prefix-commands.js`）：输入 `/` 时自动提示 `/debug` 与 `/force` 候选说明，选中后仅插入 `/debug ` 或 `/force ` 纯文本前缀（不劫持宿主命令路由），回车后直接流入正常的前后台 MVU 轮次。

---

## 6. 实战复盘与量化收益（《同居女友（林微）· MVU》实测数据）

### 6.1 36 个变量全景归类账本

《同居女友（林微）· MVU》共包含 **36 个变量**（**29 个业务变量** + **7 个 `/系统门控` 内部变量**），按三类模型精准切分如下：

| 类别 | 数量 | 具体变量清单 |
| --- | --- | --- |
| **① 剧情基础变量** | **13 个**（9 纯 LLM + 4 `coManaged`） | 纯 LLM：`/时空/本轮经过分钟`、`/时空/主角位置`、`/关系/林微心境`、`/关系/当前阶段任务/破冰谈心`、`/关系/当前阶段任务/真诚安抚烦恼`、`/关系/当前阶段任务/正式告白回应`、`/记忆与扩展/最近事件`、`/记忆与扩展/关键记忆`、`/记忆与扩展/预留扩展/待办约定`<br>共同管理：`/关系/好感度`、`/时空/林微位置`、`/日程/陪伴延后说明`、`/记忆与扩展/预留扩展/当前衣着简述` |
| **② 程序基础变量**（`codeOnly stateful`） | **7 个**（5 业务真源 + 2 内部计数） | 业务真源：`/时空/累计天数`、`/时空/当前时间`、`/日程/今日作息概要`、`/关系/阶段索引`、`/关系/当前阶段任务/咖啡馆偶遇或约会`<br>内部计数（`unlisted`）：`/系统门控/今日好感已涨`、`/系统门控/今日好感统计日` |
| **③ 派生变量**（`derived` DAG） | **16 个**（11 业务派生 + 5 门控派生） | 业务派生：`/时空/星期`、`/时空/时段`、`/日程/林微在场状态`、`/时空/是否同处一室`、`/生理周期/周期天数`、`/生理周期/周期阶段`、`/生理周期/体感状态`、`/日程/林微当前去向`、`/关系/关系阶段`、`/关系/阶段好感上限`、`/关系/当前阶段任务/好感达标`<br>门控派生（`unlisted`）：`/系统门控/应当注入时空`、`/系统门控/时空注入计数`、`/系统门控/距上次时空注入轮数`、`/系统门控/应当注入日程`、`/系统门控/应当注入地点` |

### 6.2 三刀减负量化收益表

| 衡量指标 | 传统全量 MVU 基线 | 第一刀 · 权属减法后 | 第二刀 · 派生 DAG 后 | 第三刀 · 世界书门控后（终态） | 综合降幅 |
| --- | --- | --- | --- | --- | --- |
| **后台 LLM 单轮需关注变量（按 29 业务变量计）** | 29 | 24（`-5` 业务程序真源） | 13（`-11` 业务派生） | **10 ~ 11**（`-2 ~ 3` 未激活软任务） | **62% ~ 66%** |
| **后台 LLM 单轮需关注变量（按 36 全量变量计）** | 36 | 29（`-7` 全部程序基础） | 13（`-16` 全部派生） | **10 ~ 11**（`-2 ~ 3` 未激活软任务） | **69% ~ 72%** |
| **前台 `<variable_directory>` 暴露变量数** | 29（全量 36） | — | — | **9**（仅纯生活资料字段） | **69%**（按全量 36 计 **75%**） |
| **前台变量变更 diff 回灌** | 每轮全量变化回灌 | — | — | **0**（`hideAllUpdatesFromForeground: true`） | **100% 消除** |
| **后台 `[mvu_update]` 规则字数** | 巨型单条全量规则 | 去掉时钟/周期/封顶算术 | 去掉全部派生字段说明 | 拆分为 3 常驻 + 3 门控软任务（单轮最多 4 条） | **~65% 缩减** |

> 前台 `<variable_directory>` + `tavern_read_variables` 最终仅保留的 **9 个纯生活资料字段**：`/时空/主角位置`、`/时空/林微位置`、`/日程/陪伴延后说明`、`/关系/好感度`、`/关系/林微心境`、`/记忆与扩展/最近事件`、`/记忆与扩展/关键记忆`、`/记忆与扩展/预留扩展/当前衣着简述`、`/记忆与扩展/预留扩展/待办约定`。

### 6.3 卡片作者落地 Checklist（新卡 5 步实操指南）

1. **第 1 步 · 划清三类变量边界**：先列全 `[initvar]` 变量清单，逐项标注归属——需要读懂正文语义的留作**剧情基础变量**（有数值防线或默认推进的标 `coManaged`），时钟/天数/阶段/计数划为**程序基础变量（`codeOnly`）**，能由其他变量算出来的全部划入**派生变量（`derived`）**；内部计数/门控子树统一挂 `mvuVisibility: { '/系统门控': 'unlisted' }`。
2. **第 2 步 · 编写轻量控制器插件**：通过 `ctx.tavern.registerMvuController` 注册 `classification`、`modulate`（限幅/倍率/封顶/配额）与 `tick`（60 进制时钟、跨日、随机池用 `ctx.seededRandom(ruleId)` 保证时间线可复现）。
3. **第 3 步 · 收敛派生逻辑到 `derived` DAG**：将所有可推导字段写成声明式 `{ deps, compute, description, when? }`，借助引擎静态拓扑排序与注册期环检测替代脆弱的手写级联代码；涉及新增内部容器的节点加 `when` 守卫兼容旧档。
4. **第 4 步 · 拆平世界书并开启前台极简隔离**：把带条件分支的前台设定与多阶段 `[mvu_update]` 软任务拆成默认 `enabled: false` 的纯中文独立条目，接入 `ctx.tavern.registerWorldbookGate` 分 `foreground` / `settlement` 精准开关；同时开启 `hideAllUpdatesFromForeground: true`，只在 `foregroundHidden` 中补充隐藏少数内部/剧透类非 `codeOnly` 变量。
5. **第 5 步 · 生成只读 `[mvu_code]` 并用双模式验收**：构建时从控制器源码自动生成 0 Token 只读 `[mvu_code]` 条目；导入局内后，先看世界书**实时门控灯**核对初始状态，再用 `/debug` 验证数值护栏是否牢靠，最后用 `/force` 一键跳天/跳阶段验收派生 DAG 联算与后期世界书门控切换。
