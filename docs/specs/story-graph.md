# 剧情图（Story Graph）v1 设计文档

状态：草案（2026-12-03）。
适用范围：v1 聚焦纯已有节点内游玩；动态创建新节点与回退触发阶段回退列为后续版本演进项。

![剧情图三层架构示意图](./story-graph-diagram.png)

---

## 1. 背景与定位

现有酒馆人物卡在长线剧情推进上存在三类常见问题：

1. **纯自由沙盒**：缺乏宏观节奏与阶段转折，聊久后容易失焦。
2. **全量大纲一次性塞入提示词**：前台模型开局即可见后续反转与结局，容易提前剧透、抢跑或 OOC，且无关阶段的内容持续稀释注意力。
3. **靠变量与关键词世界书硬拼阶段**：制作与维护成本高，难以表达复杂的自然语言剧情语义。

与仓库现有的线性切块「剧本游玩（Script Continuity）」不同，**剧情图（Story Graph）**不按固定块数推进，而是通过**有向图 + 门控 Agent + 按节点切换传统世界书**，让玩家在节点内自由游玩，在剧情条件成立时按图切换阶段。

### 核心设计原则

- **结构与内容彻底分离**：剧情图是独立的新格式，只负责「节点拓扑、准入条件、世界书挂载」；所有剧情大纲、人物状态与设定内容完全复用传统世界书格式。
- **单向准入模型**：节点只声明**准入条件（`entry`）**，不设离开条件。离开当前节点等价于满足某个后继节点的准入条件，消除双边重复定义与死锁。
- **程序控图，Agent 判条件**：图遍历、扇出控制、条件累积与节点切换全部由程序确定性完成；门控 Agent 不看全局图，每次只对局部候选条件做语义真假判定。
- **硬限制扇出，保证 $O(1)$ 门控**：每个节点最多允许 **5 个直接后继（`next.length <= 5`）**，超限强制拆分为中间节点。无论整张剧情图有 10 个还是 1000 个节点，每轮门控永远最多 1 次模型调用。

---

## 2. 领域概念

| 术语 | 定义 |
|---|---|
| **剧情图（Story Graph）** | 绑定到人物卡的有向图配置，定义全局世界书列表、入口节点及全部剧情节点。 |
| **剧情节点（Node）** | 剧情图中的一个剧情阶段，包含唯一 ID、标题、准入条件、挂载的 1 本传统世界书及至多 5 个有序后继节点。 |
| **全局世界书（Global Worldbooks）** | 挂在剧情图顶层的传统世界书列表（可 0 本、1 本或多本），整局游戏始终开启。 |
| **节点世界书（Node Worldbook）** | 挂在单个剧情节点上的 1 本传统世界书；仅在当前处于该节点时开启，切换节点后卸载。 |
| **准入条件（Entry Condition）** | 进入某节点所需的自然语言条件集合；支持跨轮累积判定。 |
| **门控 Agent（Gate Agent）** | 新一轮正文生成前运行的轻量后台判定器，根据最新剧情判断当前节点的直接后继中有哪些准入条件已成立。 |
| **剧情图运行态（Story Graph State）** | 单局游戏内的权威进度状态，记录当前所在节点、已成立条件与切换轨迹。 |

---

## 3. 存储结构与生态兼容

剧情图以独立新格式存储，但所有挂载的世界书均为 **100% 标准传统世界书 JSON**（兼容 SillyTavern / CCv2 / CCv3 世界书及现有编辑器）。

### 3.1 逻辑目录结构

```text
story-graph/
  graph.json                 # 剧情图定义（拓扑、准入条件、世界书引用）
  worldbooks/
    global-world.json        # 全局世界书 1（标准传统世界书）
    global-rules.json        # 全局世界书 2（标准传统世界书）
    s1-arrival.json          # 节点 s1 世界书（标准传统世界书）
    s2a-study.json           # 节点 s2a 世界书（标准传统世界书）
    s2b-confess.json         # 节点 s2b 世界书（标准传统世界书）
```

### 3.2 与现有人物卡、世界书和 `.dshcard` 的关系

- **不破坏原卡结构**：不要求把整张剧情图塞进 `character_book` 或重写人物卡标准字段；人物卡本身内置的 `character_book` 或已绑定的独立世界书在游玩时自然归入全局层，与剧情图的 `globalWorldbooks` 共存。
- **世界书引用方式**：`globalWorldbooks` 与 `node.worldbook` 均支持引用随剧情图打包的相对路径（如 `worldbooks/s1-arrival.json`），也支持后续扩展引用世界书库中的独立世界书标识。
- **`.dshcard` 随包交付**：在 `.dshcard` 卡包中，剧情图文件放在 CCv3 保留扩展前缀目录 `assets/x_dsh_story_graph/` 下，并在 `dsh.json` 中通过可选字段 `storyGraph` 声明入口路径（如 `{ "path": "assets/x_dsh_story_graph/graph.json" }`）。不含该字段的现有 `.dshcard` 完全不受影响。

---

## 4. `graph.json` 格式规范

### 4.1 顶层字段

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `schemaVersion` | `1` | 是 | 协议版本号，当前固定为整数 `1`。 |
| `id` | `string` | 是 | 剧情图标识，匹配 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/`。 |
| `title` | `string` | 是 | 显示名称，1–120 字符。 |
| `entryNodeId` | `string` | 是 | 开局初始激活的节点 ID。 |
| `globalWorldbooks` | `string[]` | 否 | 全局传统世界书路径列表，默认 `[]`，整局始终开启。 |
| `gateGuidance` | `string` | 否 | 给门控 Agent 的全局判定尺度说明（如“仅凭角色心理活动不算，须有明确行动”），上限 1000 字符。 |
| `nodes` | `StoryGraphNode[]` | 是 | 节点列表，至少 1 个节点。 |

### 4.2 节点字段（`StoryGraphNode`）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | `string` | 是 | 图内唯一节点 ID，匹配 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/`。 |
| `title` | `string` | 是 | 阶段名称，1–80 字符。 |
| `worldbook` | `string \| null` | 否 | 节点挂载的 1 本传统世界书路径；省略或 `null` 表示本节点不额外挂载阶段世界书。 |
| `entry` | `EntrySpec` | 是 | 进入本节点的准入条件定义。入口节点的 `conditions` 可为空数组。 |
| `next` | `string[]` | 是 | 有序后继节点 ID 列表，**长度必须 ≤ 5**；数组先后即多节点同时满足时的切换优先级。空数组表示终局节点。 |

### 4.3 准入条件字段（`EntrySpec` / `EntryCondition`）

```ts
type EntrySpec = {
  mode: 'all' | 'any'          // all：全部条件成立才准入；any：任一条件成立即准入
  conditions: EntryCondition[]
}

type EntryCondition = {
  id: string                   // 节点内唯一，匹配 /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
  text: string                 // 自然语言语义判定条件，1–300 字符
}
```

### 4.4 完整示例

```json
{
  "schemaVersion": 1,
  "id": "manor-mystery",
  "title": "雾庄疑云",
  "entryNodeId": "s1",
  "globalWorldbooks": [
    "worldbooks/global-world.json",
    "worldbooks/global-rules.json"
  ],
  "gateGuidance": "必须以正文中已经发生的明确行动、对话或玩家本轮明确采取的行动为准，不能仅凭人物内心猜测提前判定成立。",
  "nodes": [
    {
      "id": "s1",
      "title": "阶段一：雨夜入庄",
      "worldbook": "worldbooks/s1-arrival.json",
      "entry": { "mode": "all", "conditions": [] },
      "next": ["s2a", "s2b"]
    },
    {
      "id": "s2a",
      "title": "阶段二A：潜入西翼书房",
      "worldbook": "worldbooks/s2a-study.json",
      "entry": {
        "mode": "all",
        "conditions": [
          { "id": "c1", "text": "玩家得知西翼书房被锁且禁止入内" },
          { "id": "c2", "text": "玩家采取行动潜入或强行进入西翼书房" }
        ]
      },
      "next": ["s3_confront"]
    },
    {
      "id": "s2b",
      "title": "阶段二B：管家的坦白",
      "worldbook": "worldbooks/s2b-confess.json",
      "entry": {
        "mode": "any",
        "conditions": [
          { "id": "c1", "text": "女管家主动向玩家吐露庄主失踪的真相" }
        ]
      },
      "next": ["s3_confront"]
    },
    {
      "id": "s3_confront",
      "title": "阶段三：密室对质",
      "worldbook": "worldbooks/s3-confront.json",
      "entry": {
        "mode": "any",
        "conditions": [
          { "id": "c1", "text": "玩家拿着关键证据与女管家当面对质" }
        ]
      },
      "next": []
    }
  ]
}
```

### 4.5 静态校验规则

导入、保存或开局读取 `graph.json` 时，程序必须执行以下校验，任一硬规则失败均拒绝加载并给出明确定位：

1. **版本与白名单**：`schemaVersion === 1`，顶层和节点对象不接受未知字段（防止拼错键名被静默忽略）。
2. **节点唯一性**：`nodes` 非空，所有 `node.id` 唯一；每个节点内 `entry.conditions[].id` 唯一。
3. **入口有效**：`entryNodeId` 必须存在于 `nodes` 中。
4. **合法拓扑与扇出上限**：
   - `next` 中的每个目标 ID 均必须存在；
   - `next` 不允许重复项，不允许直接自环（`target !== node.id`）；
   - **硬限制 `node.next.length <= 5`**（超过 5 个必须拆分为中间节点）。
5. **非入口节点必须有准入条件**：除 `entryNodeId` 外，每个节点的 `entry.conditions.length >= 1`，防止无条件瞬间连跳或死循环。
6. **世界书可读**：`globalWorldbooks` 与非空 `node.worldbook` 路径不能逃逸目录，且均能通过现有世界书解析器校验。
7. **非阻塞告警**：从 `entryNodeId` 出发不可达的孤立节点给出校验告警，但不阻止运行。

---

## 5. 运行时状态与门控流程

### 5.1 触发时机

门控判定仅在 **「玩家发送新消息、准备开始新一轮正文生成之前」** 执行 1 次：

- 玩家本轮的行动如果跨入了新阶段，程序当场切换节点并更换世界书，**本轮前台正文直接按新阶段世界书演出**，避免“玩家已进入新场景、正文仍按旧阶段胡编”的穿帮。
- **同一轮内重新生成（Regenerate）**：不重新触发门控，直接沿用当前所在节点及世界书。
- **回退策略（v1）**：v1 暂不因剧情回退而倒退剧情图阶段；状态只随发送新消息向前演进。

### 5.2 运行态数据结构

每局绑定剧情图的对话维护一份 `storyGraphState`：

```ts
type StoryGraphState = {
  graphId: string
  currentNodeId: string
  // 跨轮累积已成立的准入条件：key 为 nodeId，value 为已成立的 conditionId 列表
  satisfiedConditions: Record<string, string[]>
  visitedNodeIds: string[]
  transitions: Array<{
    turn: number
    fromNodeId: string
    toNodeId: string
    matchedConditions: Array<{ conditionId: string; evidence: string }>
    at: string
  }>
}
```

开局初始化时：`currentNodeId = graph.entryNodeId`、`satisfiedConditions = {}`、`visitedNodeIds = [graph.entryNodeId]`、`transitions = []`。

### 5.3 单轮门控执行流程

```mermaid
flowchart TD
    A["玩家发送新消息（开始新轮）"] --> B{"currentNode.next 为空？"}
    B -- 是 --> G["跳过门控，直接准备前台正文"]
    B -- 否 --> C["程序取 currentNode.next（最多 5 个后继）<br/>过滤掉各自已成立的条件"]
    C --> D["单次调用门控 Agent（后台轻量模型）<br/>输入：上一轮正文 + 玩家新消息 + 候选未成立条件"]
    D --> E["程序校验返回的 (nodeId, conditionId)<br/>合并写入 satisfiedConditions"]
    E --> F{"按 currentNode.next 顺序检查<br/>是否有节点满足 entry.mode？"}
    F -- 命中首个节点 T --> H["currentNodeId = T<br/>记录 transition 日志"]
    F -- 均未满足 --> I["保持 currentNodeId 不变"]
    H --> G
    I --> G
    G --> J["playWorldBook 合并：<br/>全局世界书 + 当前节点世界书"]
    J --> K["前台主 Agent 生成本轮正文"]
```

关键细节：

1. **跨轮条件累积**：例如 `s2a` 的准入条件为 `mode: "all"` 且含 `[c1, c2]`。第 2 轮门控判出 `c1` 成立后，程序将其记入 `satisfiedConditions.s2a`；第 3 轮只把尚未成立的 `c2` 喂给门控 Agent，省 token 且避免反复重判。
2. **单次只切一跳**：每轮最多沿 `currentNode.next` 切换 1 次，避免单轮输入触发连续多跳导致中间阶段被静默跳过。
3. **重访节点的条件重置（环路支持）**：若图中存在环路（例如从 `s3` 经 `next` 再次指回 `s1`），当程序**切入**目标节点 `T` 时，清空 `satisfiedConditions[T]`（仅清目标节点自身的历史准入记录，其他节点保留），确保将来如需再次通过 `next` 回到 `T` 时仍需重新满足其准入条件。

### 5.4 门控 Agent 输入与输出契约

门控 Agent 优先使用当前配置的轻量后台模型（`backgroundModel`），不挂载世界书正文，输入仅包含：

- **固定系统说明**：门控角色职责、`graph.gateGuidance`、严格输出 JSON 协议；
- **当前剧情片段**：上一轮已提交的助手正文（若为第 1 轮则为开场白）+ 玩家本轮发送的新消息；
- **待判定候选清单**：`currentNode.next` 中至多 5 个节点的 `{ nodeId, title, pendingConditions: [{ id, text }] }`。

门控 Agent 必须返回严格结构化 JSON：

```json
{
  "matches": [
    {
      "nodeId": "s2a",
      "conditionId": "c2",
      "evidence": "玩家本轮明确表示撬开西翼书房门锁并走了进去。"
    }
  ]
}
```

### 5.5 校验与故障降级

- **白名单校验**：程序只接受本次下发候选清单中确实存在的 `(nodeId, conditionId)`，其余条目直接丢弃。
- **强制依据**：每条命中必须附带非空 `evidence`（引用正文或玩家输入的简短事实），压低模型凭空脑补提前跳阶段的概率。
- **失败绝不卡局**：门控模型超时、网络报错、返回非 JSON 或结构非法时，一律降级为 `matches: []`（保持当前节点不变），记录诊断日志，随后正常进入前台正文生成。

---

## 6. 世界书装配与 DSH Tavern 接缝

剧情图直接接入 DSH Tavern 现有的世界书装配与投影管道，不重复造轮子：

### 6.1 生效世界书集合

任意时刻，当前局生效的传统世界书按如下确定性顺序组合，交给现有的 [worldbook-merge.js](../../tavern-plugin/lib/domain/worldbook-merge.js)（`mergeWorldBooks`）合并为统一视图：

1. **人物卡原有世界书**（内置 `character_book` 或常规绑定的世界书，如有）
2. **剧情图全局世界书**（`graph.globalWorldbooks`，按声明顺序）
3. **当前节点世界书**（`currentNode.worldbook`，如有）

### 6.2 与现有宿主模块的对接点

| 现有模块 | 位置 | 对接职责 |
|---|---|---|
| 游玩世界书解析 | [play-world-book.js](../../tavern-plugin/lib/domain/play-world-book.js) | 在 `playWorldBook(chat, card)` 读取 `chat.storyGraphState.currentNodeId`，将全局世界书与当前节点世界书并入最终 `worldBook`。 |
| 多书合并 | [worldbook-merge.js](../../tavern-plugin/lib/domain/worldbook-merge.js) | 复用 `mergeWorldBooks`，保证多本传统世界书的 UID、通道与条目顺序互不冲突。 |
| 前台投影与 Skill 同步 | [host/worldbook.js](../../tavern-plugin/lib/host/worldbook.js) | 节点切换后，`projectForeground`、`projectPrefix` 与 `agent/pre-step` 中的 `files.refresh` 自动重新投影常驻条目、更新关键词召回池、重建 `worldbook-skills` 目录并**立即撤销旧节点条目的读取权限**。 |
| 新轮编排 | [turn-orchestration.js](../../tavern-plugin/lib/domain/turn-orchestration.js) | 在玩家新消息触发正文准备的最前端插入门控步骤，门控写回最新 `storyGraphState` 后再执行世界书投影与正文生成。 |

### 6.3 节点世界书推荐写法与缓存影响

- **节点世界书内的分工**：
  - **常驻条目（`constant: true`）**：写本阶段剧本大纲、当前局面、角色此时心态与隐藏目标、本阶段禁剧透提醒；
  - **非常驻条目（关键词/二级条件）**：写只有进入本阶段才允许触发或检索的地点细节、物品线索、人物秘密。
- **提示词缓存表现**：全局世界书整局不变；节点世界书的常驻条目在节点内游玩的数轮至十几轮间完全稳定，仅在发生节点切换的那一轮刷新一次前缀，兼顾防剧透与缓存命中率。

---

## 7. 分阶段 MVU 变量扩展与老卡兼容红线

> 完整技术规格（`stat_data` / `schema` / `display_data` / `$meta.limits` 增量合入协议、前缀缓存保护、故障降级与验收标准）见 [phased-mvu.md](./phased-mvu.md)。

### 7.1 老卡零破坏红线

- **纯增量扩展，不改老卡语义**：不含 `storyGraph` 的普通 `.png` / `.json` / `.charx` / `.dshcard`（含所有现有 MVU 卡、正则、EJS 与状态栏脚本）完全沿用既有执行路径，零行为变更。
- **传统世界书原样复用**：剧情图节点与全局层挂载的均是标准传统世界书；现有世界书编辑器、条目开关、常驻/关键词/主动检索规则全部保持不变。

### 7.2 分阶段 MVU 机制（可选启用）

启用剧情图且人物卡开启 MVU 时，变量系统随阶段渐进展开，避免开局把后期变量名和机制全部暴露给前台或结算模型：

1. **更新规则（`[mvu_update]`）随节点自动切换**：
   - [play-world-book.js](../../tavern-plugin/lib/domain/play-world-book.js) 中的 `mvuUpdateRules` 每轮结算实时读取当前生效世界书。
   - 全局世界书放长期通用的 `[mvu_update]`，各节点世界书放本阶段专属 `[mvu_update]`；节点切换后旧阶段更新规则自动退场、新阶段规则立即生效。
2. **变量与结构（`[initvar]` / `stat_data` / `schema`）增量合入**：
   - 开局第 0 层照常运行全局与入口节点的 `<initvar>` / `[initvar]`。
   - 节点世界书可携带本阶段专属 `[initvar]`（只声明该阶段新解锁的变量与 `schema`）。当剧情图切入新节点时，程序将该节点的 `[initvar]` **增量合并**到当前楼层的 `stat_data` 与 `schema` 中：
     - **只增不覆盖**：已存在的变量值保持不变，避免重访节点或同名键冲掉玩家已有进度；
     - **长期键只增不删**：不粗暴删除旧的顶层全局路径，防止既有状态栏或脚本读取 `undefined` 报错；阶段专属临时变量建议放在独立分区（如 `阶段状态`）以便按需替换或条件隐藏。
3. **前台变量目录增量通知**：
   - 当节点切换导致 `stat_data` 新增变量路径时，在当轮追加一条轻量的可用路径增量提示（参考 [session-variable-directory.js](../../tavern-plugin/lib/domain/session-variable-directory.js) 与世界书 Skill 变更通知策略），不破坏历史缓存前缀。

---

## 8. 界面与调试可见性（v1 最小集合）

1. **游玩态展示（防剧透）**：在酒馆侧栏状态区显示当前所处阶段名称（`currentNode.title`）与已走过的节点轨迹；默认不展示未进入节点的名称和准入条件。
2. **调试/导演面板（可折叠）**：展示当前节点的直接后继列表、各准入条件当前的达成态（已成立/未成立）、最近一次门控返回的 `evidence` 与诊断状态，并提供「手动切换节点」入口方便作者测试各分支。

---

## 9. 后续版本演进预留（不在 v1 实现）

1. **动态创建新节点（v2）**：运行时将图视为「静态基础图（只读）+ 局内动态增量层」。当玩家走出创作者预期之外、长期脱离当前所有预设后继时，允许门控 Agent 生成新节点及临时阶段世界书并写入动态增量层，不污染原始剧情图。
2. **回退同步回退阶段（v2）**：将 `storyGraphState` 按轮绑定至正文版本（`textVersion`），在剧情回退、撤销回退或分叉时自动恢复对应轮次的节点位置与条件达成态。
3. **创作工具链（v2）**：提供可视化有向图连线编辑器，以及卡片工作台内置 Skill 协助作者把故事构想拆分为 `graph.json` 与多本阶段世界书。

---

## 10. 验收标准

- **老卡零回归**：不带剧情图的现有 `.png` / `.json` / `.charx` / `.dshcard` 及现有 MVU 卡片的导入、游玩、世界书与变量结算行为完全不变。
- **静态校验**：非法 `schemaVersion`、悬空 `next`、自环、`next.length > 5`、非入口节点无准入条件、缺失或损坏的世界书均在加载时明确报错拒绝。
- **新轮前门控**：玩家发送新消息且满足某后继准入条件时，本轮前台正文即使用新节点世界书生成，不滞后一轮。
- **单次与优先级确定性**：每轮新消息最多调用 1 次门控 Agent；多个后继同时满足时严格按 `currentNode.next` 顺序切到第一个；终局节点（`next: []`）零门控调用。
- **跨轮条件累积**：`mode: "all"` 的多条件可跨轮逐步达成，已成立条件不再重复送给门控 Agent。
- **世界书隔离与防剧透**：全局世界书全程有效；切换节点后，旧节点世界书立即退出常驻注入、关键词召回与主动检索授权，新节点世界书立即生效。
- **分阶段 MVU**：切入带 `[initvar]` / `[mvu_update]` 的节点后，新阶段变量与 `schema` 增量合入且不覆盖已有变量值，新阶段更新规则立即生效。
- **重生成与降级**：同轮重新生成不重复触发门控；门控超时、报错或返回非法输出时安全保持当前节点不变，正文照常生成。
