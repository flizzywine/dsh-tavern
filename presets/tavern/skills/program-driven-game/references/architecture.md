# 架构速览：程序主导型 AI 游戏

> **核心公式**：`Program as Harness`（程序模拟世界并掌握唯一状态主权） + `LLM as Function`（上下文注入 = 函数入参，Tool Call = 函数返回值）。

## 1. 为什么传统酒馆卡容易崩？

传统重度 MVU 卡把上万字变量树与更新规则塞进 Prompt，让 LLM 每轮既写剧情又算加减法、改 JSON：
- **Token 爆炸**：场景和变量越多，每轮上下文越重；
- **数值漂移**：模型经常漏字段、算错账、让离场角色突然插话；
- **延迟高**：连“换个房间”“喝杯咖啡”都要等 LLM 回复。

**程序主导型架构的反制方式**：把所有确定性逻辑收归 JS 代码，每轮只给 LLM 喂 **~300–600 字的当前切片**。

---

## 2. 四大核心机制（缺一不可）

### 机制 A：双通道对称输入
底层只有一套 `dispatchAction()` + `SCENE_TOOLS`：
- **按钮通道（`kind: 'ui-action'`）**：玩家点 UI 按钮 → 程序直接改状态，**0 延迟、0 LLM、0 Token**。执行结果写入 `state.pendingForAgent` 队列，等玩家下次打字时自动汇总告诉 Agent。
- **语言通道（`kind: 'chat'`）**：玩家打字 → 交给隐藏的常驻 `director` Agent → Agent 调工具触发同一套底层规则 → 拿到程序返回的真实结果后调 `speak()` 演戏。

### 机制 B：四层上下文隔离（Scalable Context Design）
在 `buildIsolatedContext(state)` 里严格做到「无事模块 0 字隔离」：
1. **职责隔离**：算钱、扣时间、掷骰、校验背包全在程序里，不进 Prompt。
2. **场景隔离**：只注入当前地点与当前在场 NPC；其他地点与离场 NPC **0 字**。
3. **表达隔离**：不喂 JSON 数值表，正常指标 **0 字**；只有超阈值/告急项才翻译成 1 句人话体感（例如精力 < 30 → `眼皮发沉、精力告急`）。
4. **记忆隔离**：长期事件存在 `state.memories`，默认 **0 字**，Agent 需要回忆时主动调 `recall({ query })`。

### 机制 C：恒定前缀 + 末尾场景工具热插拔（100% 命中 Prompt Cache）
大模型 API 会把 `tools` 放在请求最前面，一旦动态增删工具定义就会击穿整段 KV Cache。解法：
1. **前缀永远锁死**：`tavern.member('director')` 只声明 9 个固定工具（7 基础工具 + 1 场景壳 + 1 候选项），整局不变：
   - 物理 3 工具（**开放双轨**）：`self_act`、`item_act`、`social_act`（命中已知规则走强校验 `mode: 'rule'`，未命中任意自由动作走兜底 `mode: 'freeform'`，绝不写死 `enum` 报错）。
   - 心智与时间 4 工具：`feel`（自主调信任/好感）、`recall`（查记忆）、`speak`（输出旁白与在场 NPC 台词）、**`plan_schedule`**（自主设定未来约定日程，到点覆写默认日常）。
   - 场景工具壳：`use_scene_tool({ tool, params })`。
   - 候选项工具：`submit_choices`。
2. **场景工具挂在末尾**：调用 `tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt, context, acceptWithoutText: true })`。
   - `prompt` 只存玩家纯粹的一句话，写入持久化历史；
   - `context` 放本轮体感摘要 + 当前 `SCENE_TOOLS[activeSceneId(state)]` 说明，DSH 仅在本轮末尾临时附加，**阅后即焚不进历史**。
3. **虚拟场景技巧**：「手机」「战斗」「交易面板」不用另开新 Agent，直接当成虚拟场景 `activeSceneId(state) = state.phoneOpen ? 'phone' : state.sceneId`，打开时自动挂载手机工具，关闭即销毁，记忆与情绪 100% 连续。

### 机制 D：借缓存 + 裁尾巴（`ephemeral: true`）
玩家点「生成候选项」时，触发 `kind: 'generate-choices'`：
- 复用同一个 `director` 会话（`history: 'conversation'`），**100% 吃满正文历史缓存**；
- 传 `ephemeral: true`，要求只调 `submit_choices` 不调 `speak`；
- 跑完后 DSH 自动裁掉这轮尾巴，UI 对话流和后续上下文 **0 残留**。

### 机制 E：剧情阶段状态机 + 末尾临时汇报工具（零额外成本的语义进度判定）
纯 LLM 很难控制长线节奏（例如从陌生到恋爱），而单开“任务裁判 Agent”又太费 Token。标准解法是**程序管阶段与硬任务 + 正文 Agent 末尾临时汇报软任务**：
1. **声明式 `STAGES` 表**：每个阶段定义 `personaSlice`（非当前阶段 **0 字隔离**）和 `tasks`：
   - `type: 'auto'`（硬任务，如好感达标、去过某地点）：程序在每次动作后通过 `evaluateStageProgress()` 自动打勾并触发阶段跳转（**0 LLM**）；
   - `type: 'llm'`（软任务，如破冰谈心、安抚烦恼、正式告白）：由 `getActiveDynamicTools(state)` 临时在末尾挂出 `complete_stage_task({ taskId, summary })`（通过固定外壳 `use_scene_tool` 调用）。
2. **用完即毁**：正文 Agent 在对话自然达成节点时顺手调一次 `complete_stage_task` 向程序汇报，程序校验前置门槛后自动跳入下一阶段；旧阶段的汇报工具与人设切片瞬间消失，**0 额外 Agent、0 破缓存、0 历史残留**。

---

## 3. 上下文留存 vs 临时注入准则（核心设计决策）

判断一条信息该**留存进持久化历史**还是**临时注入（用完即撤）**，记住一句话：
> **「已经发生的事实（Events）」留存进历史；「此刻的状态约束与操作手册（State & Tools）」临时注入、用完即撤。**

- **✅ 必须留存进持久化历史（拼入 `prompt` 或作为工具回执）**：
  - 按钮刚产生的真实事实（`pendingForAgent`，如泡茶、换衣、发短信）→ 避免模型下一轮失忆；
  - 阶段跃迁里程碑与时间/地点切换锚点；
  - 玩家原话、NPC 回应台词、工具执行结果回执。
- **⚡ 必须临时注入（放末尾 `context` 阅后即焚，或 `ephemeral: true` 裁尾）**：
  - 每轮重复的阶段人设说明（防止旧阶段指令与新阶段打架）；
  - 瞬态状态快照与异常体感（如生理期、疲惫，防止状态恢复后模型产生惯性幻觉）；
  - 当前场景与阶段的临时工具定义（防止离开场景后误调过期工具）；
  - 候选项等内部辅助工单（`ephemeral: true` 整轮裁尾）。

---

## 4. 要有几个 Agent？
- **默认 1 个常驻演出 Agent**（手机、候选项、阶段软任务判定全部复用）。
- 仅在 3 种情况拆多 Agent：① 多 NPC 需要互相保密的信息隔离；② 不阻塞前台的后台异步宏观推演（`tavern.job`）；③ 纯代码无法覆盖的高对抗裁判。

---

## 5. 幕后世界运转（0 LLM 常规运转 + 稀疏灵性活动）
- **常规幕后（0 LLM）**：玩家不在场时，程序按时间、日程、生理周期与约定日程自动推进 NPC 位置与状态，无需额外世界模拟 Agent。
- **有灵性的幕后活动（进阶按需扩展）**：仅在跨天结算、久别或重大里程碑等稀疏节点按需唤起一次 Agent，生成贴合当天经历的朋友圈、主动私信或次日小计划并写回程序状态，平时 0 消耗。

---

## 6. 子系统隔离总线（可扩展性核心）
程序引擎由模块化子系统构成（时空 → 日程 → 人物状态组[好感/生理周期/服装] → 剧情阶段与任务 → 虚拟场景），每个子系统通过统一契约与底层 Agent 解耦交互：
- `onDayChange(state, executed)`：确定性状态演化（0 LLM）；
- `beforeAction(action, target, state)`：跨子系统前置拦截；
- `injectPrompt(state)`：向底层 Agent 注入本轮提示词（无事返回 `''` 实现 0 字隔离）；
- `getTools(state)`：注册本轮可用工具并定义处理逻辑。

新增任何子系统（如养宠、菜谱、股票）时，只需向子系统表注册对象，无需修改底层 Agent 骨架。
