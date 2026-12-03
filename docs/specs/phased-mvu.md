# 分阶段 MVU 变量系统设计文档（Phased MVU）

状态：草案（2026-12-03）。
关联文档：[剧情图（Story Graph）v1 设计文档](./story-graph.md)。

---

## 1. 背景与兼容红线

在长线剧情卡中，把整局游戏几十上百个 MVU 变量在开局一次性全部塞进 `stat_data` 和 `[mvu_update]`，会带来三个问题：

1. **变量名直接剧透**：开局状态栏和变量快照里就暴露了后期才登场的角色、隐藏阵营或终局机制（如 `幕后黑手怀疑度`、`终战倒计时`）。
2. **后台结算负担重、准确率下降**：每轮后台结算都要通读全流程的 `[mvu_update]` 规则和大量尚未登场的无关变量，token 消耗高且容易误改。
3. **与剧情图割裂**：剧情图已经把世界书拆成按阶段渐进加载，如果变量系统仍然开局全量摊开，防剧透与控上下文的闭环就不完整。

### 三条老卡兼容红线（不可违背）

1. **老卡零改动、零回归**：不带 `storyGraph` 的全部现有卡片（`.png` / `.json` / `.charx` / `.dshcard`，含所有既有官方 MVU 卡、`<initvar>`、`[initvar]`、`[mvu_update]`、正则、EJS 与状态栏脚本）**完全不经过分阶段 MVU 逻辑**，100% 保持既有行为。
2. **零新方言，复用既有 MVU 语法**：阶段变量继续写在传统世界书的 `[initvar]`（JSON/YAML，含 `$meta.limits`）和 `[mvu_update]` 条目里，不发明与现有 MVU 冲突的新变量协议。
3. **非破坏性演化**：切阶段时只做增量合入，不覆盖已有进度、不粗暴删除已有长期键，避免旧正则、状态栏模板或跨阶段公式读取到 `undefined` 报错。

---

## 2. 两层变量模型

启用剧情图且人物卡开启 MVU 时，变量与规则天然分为两层，与剧情图的世界书结构一一对应：

| 层级 | 来源 | 生命周期 | 典型用途 |
|---|---|---|---|
| **全局层** | 人物卡开场 `<initvar>`、人物卡原有世界书、剧情图 `globalWorldbooks` 中的 `[initvar]` / `[mvu_update]` | 开局第 0 层初始化，整局常驻 | 主角基础属性、金钱/背包、核心人物关系、全局时间与通用规则 |
| **阶段层** | 当前激活节点的节点世界书（`node.worldbook`）中的 `[initvar]` / `[mvu_update]` | 首次切入该节点时增量合入 `stat_data`/`schema`；`[mvu_update]` 仅在处于该节点期间生效 | 本阶段新登场角色状态、本阶段专属线索/压力/倒计时、本阶段局部事件规则 |

- **没有 `[initvar]` / `[mvu_update]` 的节点**：完全合法，切入时只切换世界书，不触发任何 MVU 写入。
- **推荐分区约定（非强制）**：建议作者把只属于某个阶段的临时数值放在统一子树下（例如 `阶段状态`），长期保留的数值放顶层或人物/世界子树下；程序不锁死顶层键名，兼容任意既有 MVU 结构。

---

## 3. 阶段切换时的增量合入协议

### 3.1 触发时机

紧接在剧情图新轮前门控确认 `currentNodeId` 从 `A` 切换至 `B` 之后、前台世界书投影与正文生成之前执行（同一轮重生成不重复触发）：

```mermaid
flowchart TD
    A["门控确认阶段切换：A → B"] --> B{"节点 B 世界书含 [initvar]？"}
    B -- 否 --> F["仅切换生效世界书与 [mvu_update]"]
    B -- 是 --> C["解析节点 B 的 [initvar]（JSON/YAML）"]
    C --> D["增量合入当前楼层 MVU 快照：<br/>stat_data（不覆盖已有值）+ schema + display_data + limits"]
    D --> E["记录新增变量路径，供本轮前台增量目录提示"]
    E --> F
    F --> G["前台主 Agent 按新阶段世界书与变量生成本轮正文"]
```

### 3.2 提取节点 `[initvar]`

从节点 `B` 的传统世界书中筛选**已启用**且标题匹配 `/^\s*(?:\d+[a-z]?[_\s.-]*)?\[initvar\]/i` 的条目，按 `displayIndex` 顺序解析（沿用 [mvu-limits.js](../../tavern-plugin/lib/domain/mvu-limits.js) 与 [mvu-card-check.js](../../tavern-plugin/lib/domain/mvu-card-check.js) 的 YAML/JSON 解析规则，自动剥离围栏代码块）：

- 多条 `[initvar]` 按顺序浅/深合并为一份 `nodeInitObj`；
- 暂不执行含 `<%` 的动态 EJS 模板（静态校验阶段给出明确提示，与现有 `mvu-card-check.js` 保持一致）。

### 3.3 `stat_data` 非破坏性深度合入规则

设当前最新权威楼层的 `variables[swipeId]` 为 `current`（要求已具备官方 MVU 结构，即 `stat_data` 与 `schema` 存在；若开局尚未建出官方 MVU 快照，则由既有开局初始化路径先建立基线，不在此绕过官方 MVU）：

对 `nodeInitObj` 中的每个键 `(key, incomingVal)` 递归执行合并：

1. **目标路径不存在**：写入 `structuredClone(incomingVal)`，并将该路径记入 `addedPaths`。
2. **目标与新值均为普通对象**（排除数组、排除 MVU `[值, 说明]` 二元组、排除 `$meta`）：递归合并子键。
3. **目标路径已存在标量、数组或 `[值, 说明]` 二元组**：**严格保留现有值，不覆盖**。
   - 这保证玩家重访某个节点，或不同分支节点声明了同名共享字段时，已推进的数值绝对不会被重置回初值。
4. **`$meta` 合并**：对象上的 `$meta.limits` 按键增量合并（已有同名 limit 保持现有定义，新路径 limit 补入）。
5. **可选显式重置（仅限阶段临时区）**：若某个节点明确希望每次进入时重置自己专属的临时子树（例如循环关卡里的本轮行动点），可在该子树上显式标记 `$stageReset: true`（合入时自动剥离该控制键并覆盖该子树）；**默认一律不覆盖**。

### 3.4 `schema`、`display_data` 与 `$meta.limits` 同步

官方 MVU 依赖与 `stat_data` 同构的 `schema` 进行路径合法性校验和 JSON Patch 应用。如果只往 `stat_data` 塞新键而不更新 `schema`，后续后台结算写新路径时会失败。因此合入 `stat_data` 时必须同步完成三项派生更新：

1. **`schema` 增量扩展**：
   - 仅对本次新增的 `stat_data` 子树生成对应 `schema` 节点（沿用官方 MVU `schema` 结构：`type: 'object' | 'array' | 'primitive'`、`properties`、`extensible` 等），合入现有 `variables[swipeId].schema`；
   - 已存在的 `schema` 节点保持原样不改写。
2. **`display_data` 补齐**：
   - 对新增路径同步写入 `display_data`（若初值为 `[值, 说明]` 二元组，展示位取 `值`），保证状态栏和前台读取立即可见；
   - 不主动制造虚假的 `delta_data` 变动条目（或由上层按需标记为阶段初始化来源）。
3. **有效 `$meta.limits` 扩展**：
   - [mvu-limits.js](../../tavern-plugin/lib/domain/mvu-limits.js) 当前仅从人物卡首开场与内置世界书读取 `cardMvuLimits(card)`；
   - 启用剧情图时，将**已访问过（或已合入 `[initvar]`）的节点世界书**中声明的 `$meta.limits` 一并纳入本局有效 limits，确保新阶段变量的范围约束（如上下限、枚举值、整数、`meter`）同样受后台结算硬校验保护。

### 3.5 幂等性与状态记录

在 `storyGraphState` 中追加记录已合入过 `[initvar]` 的节点与待通知路径：

```ts
type StoryGraphMvuState = {
  initializedNodeIds: string[]      // 已完成 [initvar] 合入的节点 ID（非 $stageReset 节点再次进入时直接跳过）
  pendingDirectoryDelta?: {
    nodeId: string
    nodeTitle: string
    addedPaths: Array<{ path: string; type: string }>
  } | null
}
```

- **幂等**：普通节点第二次进入时，已在 `initializedNodeIds` 中则直接跳过合入，零副作用；
- **重生成安全**：同一轮重新生成不会重跑门控，也不会二次触发 `[initvar]` 合入。

---

## 4. `[mvu_update]` 结算规则的分阶段切换

这部分直接复用 DSH Tavern 现有的 [play-world-book.js](../../tavern-plugin/lib/domain/play-world-book.js)（`mvuUpdateRules`），几乎零额外协议：

1. `mvuUpdateRules(chat, card, target)` 每次后台变量结算时都通过 `worldBooks.bound(chat.cardPath, card, chat)` 读取当前生效世界书。
2. 剧情图接入 `playWorldBook` / `worldBooks.bound` 后，当前局生效的 `[mvu_update]` 条目自动等价于：
   - **人物卡自带 `[mvu_update]`**（如有）
   - **+ 剧情图 `globalWorldbooks` 中的 `[mvu_update]`**（整局常驻通用规则）
   - **+ 当前节点 `currentNode.worldbook` 中的 `[mvu_update]`**（本阶段专属更新规则）
3. 切到下一阶段后，旧节点的 `[mvu_update]` 自动退场，后台结算模型每轮只需要关注「全局规则 + 当前阶段规则」，token 更省、误更新率更低。

---

## 5. 前台变量感知与缓存保护

[session-variable-directory.js](../../tavern-plugin/lib/domain/session-variable-directory.js) 中已明确一条关键架构约束：

> 首轮建立的 `tavern:variable-directory` 位于系统前缀中，一旦模型在该前缀下输出过回复，系统前缀必须保持逐字节不变，否则会破坏整个会话的 Prompt Cache 与推理签名。

因此分阶段 MVU 必须遵守**「冻结首轮前缀 + 当轮增量通知」**：

1. **绝不修改首轮 `tavern:variable-directory`**：开局冻结的是全局 + 入口节点的初始变量目录，整局保持逐字节不动。
2. **新增路径走当轮增量提示**：当切换节点并产生非空 `addedPaths` 时，在该轮上下文中追加一次紧凑的 `<variable_directory_delta>` 段落（风格与世界书 Skill 的变更通知一致），只列出本阶段新解锁的 `{ path, type }`，提示前台主 Agent 可继续通过现有的 `tavern_read_variables` 读取实时值。
3. **只发一次**：该增量提示随本轮写入对话历史后即清除 `pendingDirectoryDelta`，后续轮次不重复注入。

---

## 6. 状态栏与前端脚本兼容

1. **老卡状态栏**：未绑定剧情图时完全不触碰；即便给老卡外挂剧情图，由于长期变量“只增不删”，原有状态栏模板继续正常渲染。
2. **新卡状态栏推荐写法**：在状态栏 HTML / EJS / 卡片页面中，对阶段专属变量做存在性判断（例如有 `stat_data.西翼书房` 时再渲染“书房搜证进度”区块），即可自然实现“进入阶段二，状态栏同步解锁新面板”，不需要为每个阶段重写一整套状态栏代码。
3. **脚本与工具接口零变更**：`tavern_read_variables`、Helper `getVariables` 以及现有 MVU JSON Patch 结算工具接口签名全部不变，新合入路径自动可用。

---

## 7. 校验与故障降级

### 7.1 静态校验（导入/保存剧情图时）

- 对 `globalWorldbooks` 与各节点世界书中的 `[initvar]` 条目，复用 [mvu-card-check.js](../../tavern-plugin/lib/domain/mvu-card-check.js) 校验 JSON/YAML 语法合法性、根节点为对象、以及 `$meta.limits` 与初值的自洽性；
- 静态校验失败在导入/保存阶段直接给出节点 ID 与条目位置报错，不把坏数据拖进游玩局。

### 7.2 运行时降级

- 若运行中某节点 `[initvar]` 意外解析失败或合入抛出异常：
  1. 原子回滚本次变量对象修改，保证当前楼层 `stat_data` / `schema` 完好无损；
  2. 记录结构化诊断日志（注明 `nodeId` 与错误原因）；
  3. **绝不阻塞正文生成**，本次节点世界书切换与正文演出照常进行。

---

## 8. 涉及的仓库接缝清单（最小侵入）

| 模块 | 路径 | 职责与改动边界 |
|---|---|---|
| 剧情图解析与静态校验 | `tavern-plugin/lib/domain/story-graph.js`（新增） | 解析 `graph.json`、校验扇出上限与拓扑，并顺带校验节点世界书的 `[initvar]` 与 `$meta.limits`。 |
| 分阶段 MVU 增量合入 | `tavern-plugin/lib/domain/story-graph-mvu.js`（新增） | 提取节点 `[initvar]`、非破坏性深合并 `stat_data` / `schema` / `display_data` / `limits`，产出 `addedPaths`。 |
| 游玩世界书与结算规则 | [play-world-book.js](../../tavern-plugin/lib/domain/play-world-book.js) | 绑定剧情图时，使 `playWorldBook` 与 `mvuUpdateRules` 自动纳入 `globalWorldbooks + currentNode.worldbook`；老卡零分支影响。 |
| 限值校验 | [mvu-limits.js](../../tavern-plugin/lib/domain/mvu-limits.js) | 支持把已激活节点的 `$meta.limits` 合并进有效 limits 集合。 |
| 新轮编排 | [turn-orchestration.js](../../tavern-plugin/lib/domain/turn-orchestration.js) | 新轮门控发生节点切换后，调用 `story-graph-mvu` 完成增量合入，并在当轮附带一次 `variable_directory_delta` 提示。 |
| 变量目录 | [session-variable-directory.js](../../tavern-plugin/lib/domain/session-variable-directory.js) | 保持首轮前缀冻结不变，复用路径遍历逻辑生成增量 delta 文本。 |

---

## 9. 验收标准

1. **老卡零回归**：不带剧情图的全部现有官方 MVU 卡片（开局初始化、后台 JSON Patch 结算、`mvu-limits` 校验、状态栏展示、回退与重生成）测试 100% 通过且行为无变化。
2. **规则随阶段切换**：切入节点 B 后，`mvuUpdateRules` 自动包含全局与节点 B 的 `[mvu_update]`，不再包含节点 A 的 `[mvu_update]`。
3. **增量合入不覆盖**：切入含 `[initvar]` 的节点 B 后，新路径写入 `stat_data` / `schema` / `display_data`，已有变量值保持不变；后台结算随后可通过官方 MVU JSON Patch 正常修改新路径。
4. **`$meta.limits` 生效**：节点 B 的 `[initvar]` 中声明的范围限制在切入后生效，超界补丁被正常拦截/修正。
5. **缓存前缀稳定**：切入新节点并新增变量路径时，首轮 `tavern:variable-directory` 系统前缀逐字节不变，仅在当轮追加一次增量目录提示，下一轮不重复追加。
6. **故障安全降级**：节点 `[initvar]` 损坏时记录诊断日志，原 `stat_data` / `schema` 不受损，前台正文照常生成。
