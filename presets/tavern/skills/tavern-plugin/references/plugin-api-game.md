# 插件开发：读取游戏

宿主侧 `ctx.tavern` 中读取游戏状态、监听回合与时间线变化的接口。

## `apiVersion`

当前为 `8`，向后兼容旧版接口；浏览器侧的 `tavernUi.apiVersion` 单独计数（当前为 `15`）。调用新增的 provider 接口前检查对应能力标记；旧宿主缺少能力时关闭相关功能并说明原因。

## 宿主行为策略 `hostBehavior({ backgroundAgents })`

检查 `ctx.tavern.capabilities?.hostBehavior === 1` 后调用。允许生效插件声明 `{ backgroundAgents: false }`，在自身启用的对局中停用宿主的后台 Agent；多插件并存时拒绝优先（任一活跃插件声明 `false` 即停用）。每个插件最多声明一次，返回注销函数，插件卸载时自动撤销。

<a id="context-compaction-policy"></a>

## 上下文压缩策略 `compactionPolicy({ resolve })`

在宿主插件的 `apply(ctx)` 中注册。接口版本仍为 `8`，通过 `ctx.tavern.capabilities?.compactionPolicy === 1` 探测。

```js
if (ctx.tavern.capabilities?.compactionPolicy === 1) {
  ctx.tavern.compactionPolicy({
    resolve({ gameId }) {
      if (!enabledGames.has(gameId)) return null
      return { foreground: { mode: 'percent', percent: 80 }, background: { mode: 'rounds', rounds: 25 } }
    },
  })
}
```

- 每插件可注册一次。返回注销函数，卸载时自动撤销。沿用宿主插件和卡内插件的对局授权。作用范围为本局剧情或剧本的前台及已绑定时间线的后台成员。
- `resolve({ gameId })` 可同步或异步返回。返回 `null` 或省略某一侧时，该局或该侧使用宿主设置。发生冲突、返回值无效、回调抛错或 500 毫秒内未完成时，本次检查使用宿主策略。宿主可能在一次操作中多次读取策略，回调应快速且无副作用。
- 两侧均支持 `{ mode: 'rounds', rounds }`（1–1000）、`{ mode: 'percent', percent }`（10–95）、`{ mode: 'manual' }` 和 `{ mode: 'off' }`。轮数按本局已提交剧情计数，切换模式或阈值后从当前剧情建立新的计数基线。前台百分比使用剧情模型请求预算，后台百分比使用该成员自己的模型窗口和输入占用。
- `manual` 暂停该侧的自动维护，保留提供方报上下文溢出后的恢复。`off` 同时暂停该侧的溢出压缩恢复。玩家通过已有入口手动发起的压缩仍交给宿主执行。独立任务、卡片工作台和通用 DSH 会话使用原有策略。
- 宿主继续负责结算等待、锁、摘要请求、收据和存档。等待中的自动操作会在派发前复查策略，已经发出的请求继续按原操作收尾。策略可按本局变化，无需写入全局酒馆设置。

正文生成器继续用 `materials.modelHistory ?? materials.history` 构建模型请求，读取完整记录时使用 `materials.history`。旧宿主或缺少有效宿主摘要时，`modelHistory` 可省略。

<a id="context-history-policy"></a>

## 上下文历史策略 `historyPolicy({ resolve })`

在宿主插件的 `apply(ctx)` 中注册。接口版本仍为 `8`，通过 `ctx.tavern.capabilities?.historyPolicy === 1` 探测。

```js
if (ctx.tavern.capabilities?.historyPolicy === 1) {
  ctx.tavern.historyPolicy({
    resolve({ gameId, mode, turn, trigger }) {
      if (!memoryReadyFor({ gameId, mode, turn, trigger })) return null
      return { rounds: 0, includeSummary: false }
    },
  })
}
```

- 每插件可注册一次，返回注销函数，卸载时自动撤销。沿用宿主插件和卡内插件的对局授权。宿主为本局 `story`（剧情）或 `script`（剧本）组装前台正文请求时调用，覆盖纯净写作以及插件工具生成前的宿主备料请求。
- `resolve({ gameId, mode, turn, trigger })` 可同步或异步返回。`gameId` 是本局 ID，`mode` 为 `'story'` 或 `'script'`，`turn` 为本次生成的回合号，`trigger` 为 `'normal'` 或 `'regenerate'`，失败尾轮重试也属于后者。示例中的 `memoryReadyFor` 由插件实现，用于判断是否已准备好给这次生成提供记忆。
- 返回 `null`、`undefined` 或空对象时沿用宿主默认。`rounds` 为 0 及以上的安全整数，保留宿主摘要截断点之后最近多少完整轮原文；`0` 省略往轮原文，`null` 或省略沿用宿主原文窗口。`includeSummary` 为布尔值，`false` 省略注入已有摘要卷，`true` 或省略按宿主默认保留。两字段可以单独声明，隐藏摘要仍以原压缩边界为起点。返回原型为 `Object.prototype` 或 `null` 的普通对象，仅支持自有可枚举的 `rounds` 和 `includeSummary` 字段，非法对象、额外字段或非法值触发回退。
- 轮数按当前可见分支的已提交正文计，与宿主压缩的完整轮次口径一致：以正式助手正文计轮，它前面尚未归属的可见玩家输入、同一轮里连续的助手正文以及辅助脚本追加的消息都归入该轮，不另起一轮；开场白单独算一轮，末尾没有正式助手正文的玩家输入不成轮；当前本轮输入不计入轮数、始终保留。被裁掉的旧轮的正文、当时附带的世界书注入与工具结果一起略过；人物卡、系统提示、固定世界书、本轮动态上下文、Guide 与插件正常注入的段落不裁。
- 策略作用于正文请求里的往轮原文和压缩摘要。保存的楼层和摘要、回退与分叉、结算、候选、后台任务、按需召回，以及本轮预设宏和世界书按自身规则读取历史。`bodyGenerator` 自行决定模型输入，仍收到 `materials.history` 和有适用摘要时的 `materials.modelHistory`，见下文「正文生成器」。
- 历史页读取失败时，能够识别本轮输入的请求仍遵守 `rounds: 0`，并可隐藏可识别的原生压缩摘要。正数窗口依赖权威楼层才能准确划分完整轮次，回退到原生历史时沿用宿主原文窗口。无法识别本轮输入时使用宿主原生投影以保留本轮材料。
- 策略按生成回合冻结，后续工具步骤沿用。下一回合、回退或分叉后的新请求及重新生成重新读取。多个获授权插件同时返回有效策略、返回值无效、回调抛错或 500 毫秒内未返回时使用宿主默认。宿主在采用结果前复查授权，回调应快速且无副作用。
- 与 `compactionPolicy` 相互独立：`compactionPolicy` 的 `off` 不会自动裁剪原文或隐藏摘要卷；`historyPolicy` 也不改变是否压缩。要同时关闭压缩并只让模型看到插件自己注入的记忆，可由同一插件分别声明两条策略。

## 托管模组 `registerMod(manifest, implementation)` 与 `modHostApi`

- `ctx.tavern.modHostApi`：只读属性，返回宿主托管模组服务的 `apiVersion`（未启用时为 `null`）。
- `ctx.tavern.registerMod(manifest, implementation)`：向宿主 `tavernManagedModules` 服务注册托管模组；返回注销函数，随插件卸载自动撤销。

## 写作准备（白手套 Agent）`writingPreparation({ prepare, settingsForGame? })`

检查 `ctx.tavern.capabilities?.writingPreparation === 8` 后注册（每插件最多一次，同一局最多生效一个；卸载自动撤销）。宿主在写作前调用 `prepare({ gameId, turn, signal, listSkills, readSkill, findWorldbook, recallMemory, readVariables, submitVariableFacts, inject, runAgent })` 收集受限资料并交接给前台正文请求；可选 `settingsForGame(gameId)` 返回 `{ enabled?, selection?, keepSubmitStory? }`。

## 只读能力声明 `readCapability({ name, sources, authorize })`

声明一组可按会话锚点授权的只读数据源：`name` 遵循段落命名规则，`sources` 为 `[{ name, readRaw }]`（同源内 `name` 唯一），`authorize(binding)` 返回是否授权。返回 `{ revoke(), update({ sources, authorize }) }`；每次 `update` 或注销会递增代际并使旧读取句柄失效（报 `TAVERN_PLUGIN_READ_REVOKED`），插件卸载自动撤销。

## 普通剧情中的玩家行动 `registerPlayerAction({ name, prepare })`

检查 `ctx.tavern.capabilities?.playerAction === 1` 后注册。名称以小写字母开头，最多 64 个小写字母、数字、点、下划线或连字符。同一插件内名称唯一，插件卸载时注销。

`prepare({ gameId, requestId, payload, state })` 在服务端读取本局已完成轮次的 `state.turn`、`state.textVersion` 和 `state.variables`。按服务端规则校验选择，自己计算金额、时间等结果。校验失败抛出错误。成功返回 `{ text, data, prompt }`，分别是玩家输入、供结算使用的 JSON 和交给本轮正文模型的只读结果。此处只计算，禁止扣款、发货或写入外部状态，重试可能再次调用。

行动与正文一起提交。官方 MVU 结算时，同插件控制器的 `tick(ctx)` 可读 `ctx.playerAction?.name`、`requestId` 和 `data`。用程序独占字段保存结果，一轮由一个控制器处理同一行动。重生成和重试结算沿用行动，从该轮基线重新计算。普通文本没有行动数据。旧局封闭 schema 缺少顶层键时，控制器可用 `tick` 的 `add` 初始化自己明确声明为 `codeOnly` 的该键。宿主只在本次结算副本补充对应类型。

## 自定义玩法 `gameMode`

检查 `ctx.tavern.capabilities?.gameMode === 1`，再注册
`ctx.tavern.gameMode({ name, title, version, create, advance, project, foreground?, prepare?, director? })`。
`name` 使用小写字母开头的 1–64 位字母、数字、点、下划线或连字符；`version` 是存档协议的正整数版本，不是插件包的版本字符串。注册随插件卸载撤销。

- `create({ gameId, input, signal, agent })` 创建本局；`advance({ gameId, state, input, signal, agent })` 推进行动。返回 `{ state, events?, turnEnd? }`，`events` 为数组。参数为独立副本，成功后状态与事件一起保存。`turnEnd: false` 表示这一轮还没结束（见下文「轮次与回退」）。
- `project({ state })` 返回玩家可见的 JSON。秘密只留在服务端 `state`，页面只接收投影。此回调应为快速确定性的纯计算。
- 可选 `foreground({ data })` 把投影转换为非空文本，呈现在原生聊天中。只使用传入的可见数据；正文上限 2 MiB。重启后读取玩法会恢复并同步尚未加载的原生会话。
- 可选 `director: true`：这一局每推进一个节点都跑一次舞台导演，和故事卡同一个导演、同一套素材和同一个开关（本卡对话气泡和舞台导演都开着时才跑，用舞台导演的模型，按次计费）。适合可以自由探索、场景跟着剧情变的卡；狼人杀这类固定舞台、由卡自己摆场景的卡不要声明。导演读的是**这个节点新增的台词**：`create` 或 `advance` 提交后，宿主比较新旧两个节点的投影 `project()` 里的 `lines`（就是舞台借用的 `StageScene.lines`：`{ id, speaker?, text, emotion? }`，`id` 稳定），上一个节点没有的 `id` 就是新台词，有 `speaker` 的当作这个人说的话，没有的当作旁白。所以声明了 `director` 的卡，投影里要带 `lines`，每句的 `id` 一旦给出就不再变；没有新台词的节点不跑导演。导演的记录存在这个节点上，回退、分支、导入导出和复制都跟着玩法走，下一个节点从上一条记录接着导；提交新节点或回退时还没导完的那一次会停下，导演失败不影响已提交的节点。借用舞台时卡没给的背景、在场人物、音乐、天气和滤镜跟这个导演，见 plugin-api-ui.md「舞台借用」。
- `agent({ id, member?, system, prompt })` 返回 `{ text, ... }`，使用本局后台模型。`id` 标识本次逻辑角色；上下文由插件显式提供，不继承普通故事、世界书或工具。DSH 自身可能附带工作目录等运行信息。
- 需要复用会话但不保留旧消息时，用 `ctx.tavern.member({ name, title })` 注册，再将该名称传入 `agent` 的 `member`。每次调用会重建上下文，插件必须从当前 `state` 提供角色记忆。省略 `member` 和 `conversation` 时不保证复用会话。
- 检测 `ctx.tavern.capabilities?.gameModeAgentConversation === 1` 后，`create`、`advance` 和 `prepare` 可调用 `agent({ id, system, prompt, onText?, conversation: { title, chapter, opening?, compactionPrompt?, selection? } })`，不同时传 `member`。同一 `id` 只用于同一个角色，且不能并发行动。需要重开后不继承时，换一个含新局编号的 `id`；需要跨局续接时保留角色键，只换 `chapter`。每次传固定的 `system` 前缀，把动态视角放入 `prompt`。`title` 用于子会话列表；`chapter` 是阶段标识，两者均最多 120 字。第一次行动或阶段变化时可用 `opening`（最多 20000 字）补充开场。省略 `compactionPrompt` 时不自动压缩；传入时替换压缩指令但保留宿主默认阈值及保留策略。`selection` 形如 `{ provider, model, reasoningEffort? }`，默认使用后台模型。连续会话和 `modelText` 共用模型提供商队列；`onText` 收到累计文本。
- 只有通过卡端校验且实际采用回复后，才在 `create` 或 `advance` 调用 `acceptAgent(result)`。传入 `agent` 返回的原对象（含 `text`、可选 `usage`）；预生成时将原对象连同解析结果一起从 `prepare` 返回，经 `await prepared()` 取得，不要复制。逐个采用并行候选；未通过校验或未采用的候选不调用 `acceptAgent`。即使调用了 `acceptAgent`，会话边界也仅随成功提交的玩法节点保存。回退读取所选节点的历史；复制或导入的新存档从空历史开始。卡仍负责只提交当前角色获准看到的信息。

前端通过 [registerGameModeView](plugin-api-ui.md#registergamemodeview-name-render-presentation-lobby) 注册行动界面。玩法激活后，普通故事生成输入被拒绝，玩家通过玩法界面提交结构化行动。

### 轮次与回退

回退点和宿主其他部分一样以轮次为准：每一轮结束留一个回退点，「回退一步」回到上一轮结束时。玩法用 `advance` 的返回值告诉宿主一轮在哪结束：省略 `turnEnd` 或为 `true` 时这一步结束本轮（旧玩法每次行动就是一轮）；`turnEnd: false` 时本轮继续，下一步的结果覆盖这一轮的进度，不另留回退点。例如多位角色轮流发言，A、B、C 各说一句是同一轮，最后一位说完再结束；探索、战斗等不调用模型的段落，也可以在换天、开战、战斗转阶段时结束一轮。这样的空轮次只存在于玩法存档，不写进聊天，也不进任何模型的上下文。

每一步都会保存当前进度，中途退出后从最新一步继续。宿主保留当前一轮和之前 30 轮，更早的在推进时依次丢弃；视图的 `turn` 是当前轮数，`turnOpen` 表示这一轮还没结束。想长期保留的分歧用聊天的复制或存档导出。

宿主支持停止、回退、撤销回退、存档导入导出和复制；回退后继续会截掉未来的轮次。成员的连续对话（`runTask` 的 `history: 'conversation'`）跟着轮次走：回退或换到复制的存档后，成员从那一轮结束时的对话继续。停止或超时不会让成员对话失效；存档导入到另一台设备、找不到原对话记录时，该成员从头开始对话。普通故事的正文编辑与回退不修改玩法节点。存档 `version` 与注册版本必须相等；插件缺失或版本不兼容时明确报错。

宿主按局互斥，以 revision 拒绝过期操作，相同已采用 actionId 不再执行；只有当前前台视图可推进行动。取消、超时或卸载后的迟到结果不提交。停止不撤销已提交行动，重试可能再次调用模型并产生费用。默认单次操作超时十分钟；每个快照最多 8 MiB，每局存档最多 64 MiB。旧版存档（最多 2000 个节点，每个节点算一轮）照常读入，下一次行动时裁到当前一轮和之前 30 轮。

独立人物卡示例：[dshcard-werewolf](https://github.com/flizzywine/dshcard-werewolf)。规则与 UI 由人物卡维护，本体只提供通用接口。

### 跨插件首次启动交接 `gameModeHandoff`（`capabilities.gameModeHandoff === 1`）

当外部 Opening / Studio 插件需要将冻结起始包交给目标卡的 `gameMode` 引擎并读取持久化证明时，采用**目标显式声明、宿主中介、仅首次启动、只读读回**的窄契约；未声明 `handoff` 的 `gameMode` 保持原有行为并失败关闭。

#### 1. 目标卡插件声明 `handoff`

在 `ctx.tavern.gameMode({ ..., handoff })` 中传入可选 `handoff` 对象：

```js
ctx.tavern.gameMode({
  name: 'roommate-gf',
  title: '同居女友',
  version: 1,
  create,
  advance,
  project,
  handoff: {
    contractVersion: 1,       // 必填，正整数契约版本
    deferAutoStart: false,    // 可选，为 true 时抑制前端 dsh_tavern.gameMode 自动 create(null)
    supports({ gameId, snapshot, signal }) {
      return { supported: true, reason: null }
    },
    async initialize({ gameId, snapshot, signal, agent }) {
      return {
        state: createInitialStateFromSnapshot(snapshot),
        events: [],
        slotIds: ['protagonist', 'scene', 'variables'],
        unsupportedFields: [],
      }
    },
  },
})
```

- `contractVersion` 为正整数，`initialize` 必填，`supports` 和 `deferAutoStart` 可选。
- `snapshot` 对宿主保持不透明 JSON（须包含非空字符串 `snapshotDigest`，可选正整数 `schemaVersion`），由目标引擎自行校验并映射为权威初始 `state`。
- 提交前宿主会校验 `state` 的 JSON 合法性与大小上限（单快照 8 MiB、文档 64 MiB），调用 `project({ state })`（及声明的 `foreground`）验证无误后再原子落盘为首个状态帧（`revision: 1`）；校验失败、取消、超时或插件卸载不落盘。

#### 2. 消费方插件调用 `ctx.tavern.gameModeHandoff`

```js
if (ctx.tavern.capabilities?.gameModeHandoff === 1) {
  // 可选：在 Opening 配置期间抑制 dsh_tavern.gameMode 自动 create(null)，卸载时自动释放
  const release = ctx.tavern.gameModeHandoff.reserve({ gameId })
  try {
    const resolved = await ctx.tavern.gameModeHandoff.resolve({ gameId, contractVersion: 1, snapshot, signal })
    if (!resolved.supported) return // 失败关闭

    const accepted = await ctx.tavern.gameModeHandoff.initialize({
      gameId,
      gameModeKey: resolved.gameModeKey,
      contractVersion: 1,
      snapshot: { schemaVersion: 1, snapshotDigest: 'sha256:...', payload: frozenStartingPackage },
      requestId: 'handoff:...',
      signal,
    })

    const proof = await ctx.tavern.gameModeHandoff.readback({
      gameId,
      gameModeKey: resolved.gameModeKey,
      snapshotDigest: accepted.snapshotDigest,
      signal,
    })
  } finally {
    release()
  }
}
```

- `resolve({ gameId, gameModeKey?, contractVersion?, snapshot?, signal? })`：返回 `{ supported, reason, gameModeKey, engine, adapter }`。目标不存在、插件停用/越权、未声明 `handoff`、版本不匹配或 `supports` 拒绝时返回 `supported: false` 及具体 `reason`。省略 `gameModeKey` 时优先按人物卡 `dsh_tavern.gameMode` 解析，否则在当前局唯一支持 `handoff` 的玩法中解析（多目标歧义返回 `AMBIGUOUS_TARGET`）。
- `initialize({ gameId, gameModeKey?, contractVersion?, snapshot, requestId?, signal? })`：仅在本局尚无 GameMode 状态帧且前台/后台轮次空闲时允许创建。已有状态帧时，仅同 `gameModeKey`、同 `snapshotDigest` 且 `requestId` 兼容的重试幂等返回已有证明（不重跑 `initialize`）；不同快照、不同 `requestId` 或已通过普通 `create()` 启动的对局一律报 `TAVERN_GAME_MODE_HANDOFF_CONFLICT` 拒绝。
- `readback({ gameId, gameModeKey?, snapshotDigest?, signal? })`：从已持久化文档重新读取并重新计算首帧 `stateDigest` 校验一致性，不暴露原始 `state`，也不触发 `initialize` 或模型调用。交接锚点独立于 30 轮回退窗口持久化，首帧随推进移出回退窗口后，`readback` 与同 `requestId` / `snapshotDigest` 的幂等 `initialize` 重试仍继续校验锚点一致性并返回最新 `currentRevision`（篡改或缺失仍失败关闭）。返回：
  `{ accepted: true, gameModeKey, engine: { pluginId, gameMode, version }, adapter: { contractVersion }, snapshotDigest, stateDigest, revision, currentRevision, slotIds, unsupportedFields }`。
- `reserve({ gameId })`：在调用方准备 Opening 期间临时抑制前端 `dsh_tavern.gameMode` 自动 `create(null)`，返回释放函数，并在调用方插件卸载或 `initialize` 落盘后自动释放。

## 正文生成器 `bodyGenerator({ name, title, prepare?, generate, controlInput?, enabledForGame? })`（第 7 版）

检查 `ctx.tavern.capabilities?.bodyGeneration === 1` 后注册。一个生成器同时处理正常发送、最新正文重生成和最新失败输入重试。插件组织自己的上下文、调用 DSH 模型或独立子代理、解析响应，返回最终正文；宿主负责采用、保存、原生会话同步、版本通知和结算。注册返回清理函数，插件卸载自动撤销并取消运行中的回调。传入 `controlInput: true`（可检查 `capabilities.controlInput === 1`）时，该生成器在本局自动接管对话输入并走 `plugin-direct` 路由；同一局同时只允许一个生效的 `controlInput` 插件。

生成器标识由宿主组成 `插件名:name`，仅允许当前游戏作用域内已启用的插件。全局插件可通过自己的面板设置默认生成器。STcontext 启用后，宿主会在生成前检查本局可用的预设和插件模型配置。配置就绪时默认由 STcontext 直接生成，停用或配置未就绪时由宿主生成。已有的生成方式和正则偏好可在「侧栏 → ＋ → 插件 → STcontext」调整。

当 `ctx.tavern.capabilities?.bodyGenerationDefaults === 1` 时，全局插件可在自己的面板管理已注册生成器的默认设置。`await ctx.tavern.bodyGenerationDefaults({ name })` 返回 `{ mode, hostRegex }`。传入 `mode: 'plugin-direct' | 'plugin-tool-call'` 将本生成器设为默认，传入 `mode: 'host'` 则取消本生成器的默认选择。STcontext 会保留显式选择的宿主模式。设为默认时可同时传入布尔值 `hostRegex`，也可在本生成器已经是默认时单独更新它。更新从下一次生成操作生效。

### 按局决定是否接管

检查 `ctx.tavern.capabilities?.bodyGenerationEnabledForGame === 1` 后，可添加 `enabledForGame({ gameId, signal })`。只有当前全局默认且本局已启用的生成器会收到调用。`controlInput` 和 STcontext 的接管条件沿用各自的接口。

- 回调只读取本局设置或卡片规则，可返回布尔值或其 Promise。返回 `true` 或省略回调时沿用默认生成方式。返回 `false`、非布尔值、抛错或超过 250 毫秒时，本次由宿主原生前台生成，使用本局允许的工具和提示词。异常和超时记录简短日志。
- 每次发送或重生成尝试只判断一次，前台工具、请求材料和实际生成共用结果。撤回重发和重生成失败后再试会重新判断。同次模型请求自动重试沿用该结果，持久存档中已有的未答尾部仍由宿主补写。
- 使用 `signal` 停止读取。宿主取消会结束本次操作，卸载、换代或者超时后的回调结果失效。回调只选择本次生成路线，全局设置、正文、变量与存档由各自的接口管理。生成已开始后的失败仍走现有失败流程。

```js
ctx.tavern.bodyGenerator({
  name: 'my-writer',
  ...(ctx.tavern.capabilities?.bodyGenerationEnabledForGame === 1 && {
    async enabledForGame({ gameId, signal }) {
      // readRules 是插件自己的只读 helper。
      const rules = await readRules(gameId, signal)
      signal.throwIfAborted()
      return rules?.enabled === true && rules.valid === true
    },
  }),
  generate,
})
```

- **直接生成**：宿主准备人物、已激活世界书、输入和状态后直接调用插件；不额外请求前台模型。内部通过宿主工具完成原生回合收尾，插件无需调用该工具。
- **前台检索后生成**：前台模型可以查询世界书，再调用宿主工具结束资料收集，宿主把成功查询结果加入材料并调用插件。该模式会产生额外的前台模型请求。

首版仅接受文本输入；附件在调用正文模型前拒绝。使用宿主原有的发送、重生成、失败重试和停止按钮；没有单独的 `bodyRegenerator`、`startBodyRegeneration` 或任意正文提交接口。现有 `runTask` 是后台任务接口，有后台上下文和排队约束，不用于接管前台正文。

### 配置快照与回调

```js
ctx.tavern.bodyGenerator({
  name: 'my-writer',
  title: '我的正文生成器',
  async prepare({ gameId, reason, signal }) {
    // readMySettings 是插件自己的 helper。返回可恢复的配置内容或固定版本。
    const settings = await readMySettings(gameId)
    signal.throwIfAborted()
    return { preset: settings.preset, model: settings.model }
  },
  async generate({ materials, config, signal }) {
    // compile / callModel / parse 是插件自己的 helper，不是 Tavern 接口。
    const request = compile(config.preset, materials)
    const response = await callModel(config.model, request, { signal })
    signal.throwIfAborted()
    return { text: parse(response) }
  },
})
```

`prepare` 可选，可异步；`reason` 为 `normal | regenerate | retry`。宿主在操作开始时调用它，并保存返回的 JSON 配置快照（最多 2 MiB）；未提供时 `config` 为 `null`。正常轮次的配置在前台检索之前冻结。回调内部不要写游戏状态或启动收费模型请求。凭据继续由 DSH 服务管理，不放入配置快照。

`generate` 得到材料和配置的独立副本。返回值必须为 `{ text: string }`，非空、最多 200000 个 JavaScript 字符。只返回 `text` 时，插件的输出处理在返回之前完成；使用下述 `regexScripts` 时交回未跑输出正则的原文。用户可选择在提交时追加一遍宿主正则，默认关闭。开启后，宿主按全局、预设、人物卡的顺序处理，并分别保存显示和模型上下文的结果。刷新读取已保存的结果，宿主正文宏不会执行。插件负责校验模型的工具调用并提取正文。

两种回调都有取消信号和 10 分钟超时。传递 `signal` 到模型请求与 Worker；取消、超时、卸载后的迟到结果不会被采用。生成期间更改预设、模型或宿主生成方式只影响后续操作。生成器失败不自动重试、不切换模型或改用宿主生成。

### 双通道投影（`capabilities.bodyProjection === 1`）

生成器可以返回 `{ text: sourceText, regexScripts }`。`text` 是尚未跑输出正则的原文；宿主从同一原文分别计算提示词通道（写入模型上下文）和显示通道，`promptOnly` / `markdownOnly` 按宿主 ST 引擎解释。仅处理本次生成的回复，不改其他楼层。顺序为插件规则在前、用户开启的宿主规则在后；每个通道各自执行。旧插件只返回 `{ text }` 时行为保持原样。

```js
// generate 的返回值；适用于 normal / regenerate / retry。
return {
  text: '<think>计划</think>她推开了门。',
  regexScripts: [
    { findRegex: String.raw`/<think>[\s\S]*?<\/think>/g`, replaceString: '', placement: [2], promptOnly: true },
    { findRegex: String.raw`/<think>([\s\S]*?)<\/think>/g`, replaceString: '<details><summary>思考</summary>$1</details>', placement: [2], markdownOnly: true },
  ],
}
```

- `regexScripts` 至多 256 条、JSON UTF-8 总计至多 1 MiB；每条需有字符串 `findRegex`、字符串 `replaceString`、整数数组 `placement`。其它 ST 规则字段沿用宿主语义。
- 投影使用 `placement: 2, depth: 0, isEdit: false`，不执行正文宏。显示模式由宿主识别，无需返回 `displayMode`。
- 宿主保存原文、两通道结果及投影标记。刷新、回退、分叉继续使用该正文版本的结果；下一次插件调用的 `history` 使用保存的提示词通道。历史深度变化不会重跑这些规则。编辑正文按现有插件正文编辑约定，把编辑后的文本直接作为新版本。
- 规则非法、超限、超时或把提示词通道清空时，保留本次原文作为两个通道，记录日志及 `projectionWarnings`。新增投影在 Worker 中执行，限时 2 秒、结果至多 2 MiB。
- 恢复未提交的候选会复用已保存的原文和规则，不重新请求模型。旧宿主缺少能力标记时，由插件继续走自己的输出处理。

### ST 字符串服务（`capabilities.stContractService === 1`）

宿主侧 `ctx.get('tavernStContract')` 提供异步服务，复用宿主正则、宏引擎。每次调用独立，不读取或写入会话、卡片、文件；宏产生的变量变化作为返回值交给插件管理。

```js
const st = ctx.get('tavernStContract')
const projected = await st.applyRegex({
  text, regexScripts, placement: 2, depth: 0, channel: 'prompt',
})
// projected: { text, sourceText, changed, applied, warnings }
const rendered = await st.renderMacros({
  text: '{{user}} / {{incvar::count}}',
  env: { userName: '玩家', charName: '角色', localVariables: { count: 0 }, globalVariables: {} },
})
// rendered: { text, localVariables, globalVariables, diagnostics }
```

`channel` 必填，为 `prompt | display`；`placement` 默认 2，`depth` 默认 0（非负有限数），`isEdit` 默认 false。正则规则限制同上；`text` 至多 200000 字符。宏 `env` 为至多 1 MiB 的 JSON 对象，支持 `userName / charName / localVariables / globalVariables`，未知宏按宿主引擎保留。调用间的变量不会自动延续，插件可显式传入上次返回的变量快照。`allowScript` 省略或为 false；true 会拒绝。

服务最多同时处理 4 次请求，每次限时 2 秒、输出至多 2 MiB；非法参数、容量已满、超时或处理失败会拒绝 Promise，由插件决定如何处理。预设脚本、DOM、网络和 live Tavern Helper 上下文继续由插件自己的运行时负责。本服务共享纯字符串引擎。

### 失败契约

回调可抛出普通 Error，或附加 `code`、`stage`、`details`。例如：

```js
throw Object.assign(new Error('请求超过模型上下文容量'), {
  code: 'MY_CONTEXT_OVERFLOW', stage: 'response',
  details: { httpStatus: 400, providerCode: 'context_length_exceeded' }
})
```

宿主保留可序列化的 `failure: { code, stage, message, details, category? }`，贯穿失败存档、version 1 工具回执、回合校验与重生成 RPC。外层错误码仍为 `TAVERN_PLUGIN_BODY_GENERATION_FAILED`。旧的普通 Error 和只有 message 的回执继续有效。已知失败类别显示中文原因，诊断信息保留原错误码和阶段。

message 必须是适合玩家阅读的安全摘要（宿主最多保留 500 字符并移除常见凭据、URL 和响应尾部）；不得把请求、响应正文、剧情、思考或凭据拼进 message。details 只接收 100–599 的整数 httpStatus，以及最多 96 字符的 providerCode、finishReason、blockReason 标识（字母、数字、点、下划线、冒号、连字符）。其它字段、cause、stack 均不传播。code/stage 同样限制为 96 字符标识。宿主不代替插件解析服务商协议。

### `materials`（schemaVersion 1）

| 字段 | 语义 |
| --- | --- |
| `schemaVersion / gameId / operationId` | 材料格式、当前游戏、操作标识；操作标识用于诊断，不是存档写权限 |
| `reason` | `normal` 新正文、`regenerate` 最新正文替换、`retry` 最新失败输入补全 |
| `input.raw / input.text` | 原始玩家输入、已完成本轮预处理的输入；不使用合成的重生成指令 |
| `history` | `[{ role, text, turn?, greeting?, input? }]`；目标之前完整有效的已解析可见历史，不含目标旧正文、隐藏工作、废弃 swipe 和回退分支 |
| `modelHistory?` | 本轮可应用宿主压缩时的模型历史。首项是 `{ kind: 'compaction', role: 'user', text }`，`text` 包含按顺序合并呈现的有效摘要卷；后续为压缩边界之后的已提交历史，沿用 `history` 的楼层格式。全部历史均被压缩时只有摘要项。 |
| `context` | `[{ id, kind, text, source }]`；已解析的材料段，`kind` 为 `character / persona / worldbook / writing-rules / guide / script / other` |
| `identities` | `{ characterName, playerName }`，供预设的身份宏使用 |
| `state` | `{ variables, messageVariables, status }`，输入预处理完成、正文生成之前的状态；与内部用于回退的轮前存档分开 |
| `guidance` | 本次重生成指导；空字符串表示未提供 |
| `outputProcessing?.hostRegex` | 本轮开始时选定的宿主正则开关。为 `true` 时，宿主在插件输出处理完成后应用自己的规则。旧宿主可能省略此字段。插件可用它说明处理顺序 |

`context` 的世界书段已包含当轮有效设定和成功的查询补充。游玩前台用 `query_lorebook` 读取、搜索或浏览。旧存档中的 `read_lorebook`、`list_lorebook`、`grep_lorebook` 和宿主世界书文件的受限 `read` 仍可识别。失败、隐藏、其他轮次和任意文件读取结果不会传入。已保存材料不会在恢复时重新读文件或执行宏。

`history` 来自完整存档投影，历史宏不会再次执行。`modelHistory` 从当前分支的存档楼层和宿主压缩记录生成，沿用原生请求的截断和摘要格式。用于正常生成、重生成和失败输入重试。覆盖目标轮或之后的摘要卷会被排除；回退或分叉后只使用该分支上仍有效的卷。未压缩、没有可定位的有效摘要卷或旧宿主会省略 `modelHistory`。只有原生会话压缩检查点的旧存档，在压缩记录迁移到权威存档后才能提供该字段。

将生成器编译模型历史的入口改为 `materials.modelHistory ?? materials.history`，再单独加入 `materials.input.text`。`kind: 'compaction'` 项应按参考资料原样放在近期原文之前，跳过楼层正则、角色对白格式和历史宏。只选一个历史数组传给模型。需要原文做查找、版本核对或恢复脚本状态时，继续读取 `history`。独立临时任务可用 `runTask` 的已发表正文召回。需要读取结构化分卷时见 `getStorySummaries`。

```js
const messages = (materials.modelHistory ?? materials.history)
  .map(({ role, text }) => ({ role, content: text }))
messages.push({ role: 'user', content: materials.input.text })
```

材料无法可靠恢复时明确失败；旧存档、已编辑输入或导入记录可能缺少必要快照。`context` 按宿主语义段拆分；旧人物快照中未单独保存的字段可能合并为一个人物段。将世界书和人物段各插入一次。插件决定如何分配模型窗口，以及如何在宿主材料上继续筛选内容。

### 提交与恢复

宿主用自己保存的操作、分支、材料及正文版本校验结果，插件无需回传这些内部字段。宿主完成检查并启动重生成时，会撤下旧正文并显示生成中的占位。此后若在提交前失败或取消，旧正文继续撤下，原输入和重试所需材料会保留。玩家可用「重新生成」重试同一轮，生成器收到的 `reason` 仍为 `regenerate`。采用新正文后，即使原生同步或结算失败，也保留新正文并走恢复或重试结算。

同一操作重复调度共享一次执行，已持久化的成功候选可复用。崩溃遗留的运行中模型请求不自动重发；重生成的已保存候选在恢复后由用户重试时采用。模型成功返回到候选落盘之间仍有不确定窗口，不能据此承诺收费调用恰好一次。一次明确的新生成操作可以重新读取插件设置；复用已有候选时不重跑输出正则。

### STcontext 0.3.x 的迁移示例

保留插件的预设存储、`createDshGeneration`、Worker 编译和输出处理。将原来的两次注册替换为一次 `bodyGenerator`，移除面板中对专用重生成任务接口的调用，使用宿主的重生成/停止按钮。`apiVersion 7` 是本仓库版本，不能用 fork 的 API 8 判断兼容性，应检查 `capabilities.bodyGeneration`。

以下 `legacyMaterials` 是插件内部兼容层，让现有 `compilePreset` 先继续工作；后续可直接让编译器读取分段 `context`：

```js
function legacyMaterials(m) {
  const join = kind => m.context.filter(s => s.kind === kind).map(s => s.text).join('\n\n')
  const kinds = { 'writing-rules': 'writingRules', guide: 'guide', script: 'scriptReference', other: 'other' }
  return {
    schemaVersion: 1, completeness: { history: 'all-visible' },
    gameId: m.gameId, trigger: m.reason === 'normal' ? 'normal' : 'regenerate',
    history: m.history,
    input: { raw: m.input.raw, projected: m.input.text },
    card: { name: m.identities.characterName },
    persona: { name: m.identities.playerName, description: join('persona') },
    cardContext: [join('character'), join('persona')].filter(Boolean).join('\n\n'),
    worldbook: { context: join('worldbook') },
    beforeState: { ...m.state, posture: m.state.status },
    writingRequirements: [
      ...m.context.filter(s => kinds[s.kind]).map(s => ({ kind: kinds[s.kind], text: s.text })),
      ...(m.guidance ? [{ kind: 'guidance', text: m.guidance }] : []),
    ],
  }
}

// store、runCompiler、generateBody 均复用 STcontext 自己的实现。
if (ctx.tavern.capabilities?.bodyGeneration === 1) {
  ctx.tavern.bodyGenerator({
    name: 'st-context', title: 'STcontext',
    prepare: () => store.active(),
    async generate({ materials, config: active, signal }) {
      const compiled = await runCompiler('compile', {
        document: active.document, settings: active.settings,
        materials: legacyMaterials(materials),
      }, { signal })
      const response = await generateBody({ request: compiled.request, signal })
      signal.throwIfAborted()
      const output = await runCompiler('output', {
        document: active.document, response, toolName: compiled.toolName,
      }, { signal })
      return { text: output.text }
    },
  })
}
```

STcontext 的请求预览继续由插件维护；`operationId` 可用来区分不同尝试。模型响应同时含普通文本和工具正文时，插件应按声明的协议选择结果，不能简单取最长字符串。

## 共享预设 `listGenerationPresets()` 和 `readGenerationPreset()`

宿主提供 `ctx.tavern.capabilities?.generationPresets === 1` 时，插件可以读取预设库里的 SillyTavern 原始预设。

- `await ctx.tavern.listGenerationPresets()` 返回 `[{ id, name }]`，可用于预设下拉框。
- `await ctx.tavern.readGenerationPreset({ id })` 读取指定预设。传 `{ gameId }` 则读取本局绑定的预设。
- 读取结果为 `{ id, name, revision, text }`。`text` 是原始 JSON 文本，保留提示词顺序和扩展字段。上限为 10 MiB。预设缺失、格式不符或本局未绑定时会抛出错误。

插件可以只保存 `id` 或跟随本局的选项，每次 `prepare` 时再读取源文件，并将本次使用的内容冻结进生成配置。

## Provider 能力检查

`tavern.capabilities` 只声明宿主实现了哪些 provider 接口，不代表某个插件已注册，也不代表当前游戏会选择它。检查该能力值为 `1`，并保留旧宿主的降级路径：

```js
const api = ctx.tavern
const canSettleMvu = api.apiVersion >= 4 && api.capabilities?.mvuSettlementProvider === 1
if (canSettleMvu) api.mvuSettlementProvider({ name: 'my-mvu', settle })
```

MVU provider 仅供**当前人物卡绑定的卡内插件**使用；普通全局插件不能接管其他卡的游戏。卡内插件停用或卸载时注册会撤销。若同一游戏有多个候选 provider，Tavern 不会任意挑选一个，会走原生结算。

## `mvuSettlementProvider({ name, settle })`（第 4 版）

为当前卡的官方 MVU 变量结算提供替代结果。注册返回清理函数；卸载时也会自动撤销。`settle` 收到：

```js
{
  gameId, turn, textVersion,
  input,                 // 玩家本轮输入
  storyText,              // 本轮正文
  currentVariables,       // 当前完整变量快照
  variableSchema,         // MVU 变量结构
  swipe, branch,
  lifecycleRevision, storageRevision,
  signal
}
```

返回 `null` 或 `false` 表示不接管，继续 Tavern 原生 MVU 结算；接管时返回 `{ operations }`：

```js
async function settle({ currentVariables, signal }) {
  signal.throwIfAborted()
  const hp = currentVariables.stat_data.角色.体力
  return { operations: [{ op: 'replace', path: '/stat_data/角色/体力', value: hp - 1 }] }
}
```

`textVersion` 是宿主从当前轮 canonical `readPendingTurn().key` 读取后附给回调的正文版本。把回调当作纯计算：不要修改输入快照，也不要在里面写游戏状态或执行不可重复的外部副作用。回调可能在操作尚未持久化前因结算重试再次运行。

`operations` 使用官方 MVU JSON Patch 方言（`replace`、`insert`、`add`、`delta`、`remove`、`move`），`path` 和 `move` 的 `from` 都是以 `/stat_data/` 开头的绝对 JSON Pointer。宿主会校验变量路径和值，通过官方 MVU 运行时应用、审计并原子提交；插件不要调用 `setVariables` 写回快照来模拟结算。`textVersion`、`swipe`、`branch`、`lifecycleRevision` 和 `storageRevision` 标识本次结算目标；回调应按这些字段及 `gameId`、`turn` 实现幂等。宿主会在投递操作前持久化它们；中断后恢复时复用已保存操作，不会为同一份已保存提交再次调用 provider。`signal` 中止时应停止计算，本次结果不提交。返回 `null` 或 `false`（包括多个 provider 候选时）继续原生结算。provider 抛错、返回格式错误或 patch 校验失败时不会形成变量提交，错误会记录并使本次变量结算失败，不会自动改走原生结算；用户重试时 provider 可能再次运行。若操作已持久化，恢复会重投已保存操作；若 provider 已卸载、停用或不再绑定当前卡，宿主拒绝投递这些操作。

该接口只接管变量，姿势与人物设计仍按原有开关运行，不改变现有对白处理。它不是 `replaceSettlement`，也不用于没有官方 MVU 状态的游戏。启用正式 MVU 变量结算仍需人物卡启用了官方 MVU，且游戏的后台变量结算开关开启。

启用 `turnParagraphs` 能力的宿主也提供 `ctx.tavern.numberParagraphs(text)`，将试写文本按与回合一致的规则编号。

## `onTurnSettled(handler)`

一轮正文写完、后台变量结算结束（成功或失败）后调用一次。同一个 `textVersion` 只通知一次；插件没加载时发生的轮次不补发；开场白不触发，需要时用 `getTurn` 读第 1 轮。

`handler` 收到：

```js
{
  gameId, turn, textVersion,
  greeting,      // 这一轮是不是开场白（onTurnSettled 里总是 false）
  text,          // 这一轮正文的纯文本（去掉了 HTML 标签与程序块，宏已展开）
  paragraphs,    // 宿主展示顺序的正文段落，每项含从 1 开始的 para、kind 和 text
  rawText,       // 模型原始输出，保留未经展示处理的文本
  card: { id, name },  // id 是人物卡在库里的位置，卡被移动或改名后可能变化
  variables,     // 这一轮结算后的消息变量（副本），没有时为 null
  settledAt,     // 毫秒时间戳
}
```

`variables` 与 SillyTavern 的消息变量同一结构：使用 MVU 变量的卡，变量在 `variables.stat_data` 下。它跟着正文版本走：回退、重新生成、切换版本后读到的是当前显示版本的变量。这是副本，直接改它不影响游戏，要改请用 `setVariables`；Tavern 不解释其中的内容（例如游戏日期），由插件按卡自己的变量名读取。

`card` 另有 `assetPacks`：这张卡用到的素材包 ID（本卡绑定的与所有卡共用的），插件可以只用这些素材包里的人物。

处理函数里抛错不会影响游戏，错误会写进日志。处理函数不必等生图完成才返回。

## `beforeImagePlan({ gameId, turn, signal? })`、`beforeImageGenerate({ gameId, turn, anchor?, para?, subjects, signal? })`

给场景配图类插件的两个放行口子（插件按 `typeof tavern.beforeImagePlan === 'function'` 判断，宿主没有就照旧）。宿主在这一轮还要先准备东西时，用它们让插件等：Tavern 的自动素材会给正文里新出场的人物建人物库记录、写外貌，再画人设图登记在素材包里（插件用 `figurePictures` 读到），等到了再画，画出来的人才和立绘一致。

- `beforeImagePlan`：规划这一轮的画面之前调用，返回后再规划（插件应重读这一轮）。这一轮新来的人物写好后返回；这张卡不用自动素材时立即返回。
- `beforeImageGenerate`：出某一张图之前调用，`subjects` 是这张图规划出的人物 `[{ characterId, … }]`（最多 16 个），可附带 `anchor`、`para` 供服装状态对齐。其中关联了素材库人物、素材包里还没有人设图、记录里也没有上传参考图的，等他的人设图画好；放行时返回 `{}` 或 `{ outfits: { [characterId]: outfitKey } }`，画不出来时返回 `{ skip: true, reason }`（不凭名字另画一个人，`reason` 给玩家看）。

两个口子都有上限（选角约 90 秒，人设图约 5 分钟），到时照常返回；`signal` 中止时立即返回。

## `imagePackCharacters`、`figurePictures`、`readFigurePicture`、`writingFigureRecords`、`saveLinkedRecords`

素材库人物的设定图只存在素材包里。配图类插件的人物记录关联了素材库人物（`figurePackId`、`figureId`）时，每次出图前按关联来这里读，不要把它们复制进记录：设定图在素材库里换掉或撤下，下一张图就跟着变。

- `imagePackCharacters({ gameId, turn, anchor?, para?, subjects?, includeReferences? })`：读取本卡绑定素材包中的人物信息（结合当前穿戴状态补齐 `outfitId`）；`includeReferences` 默认 `true`。素材库未启用时返回空数组。
- `figurePictures({ figures: [{ packId, figureId }] })` 返回 `[{ packId, figureId, identity, outfits }]`：`identity` 是这个人的人设图；`outfits` 以服装 ID 为键，值是 `{ picture, borrowed }`，有服装设定图时就是它，没有时是借用的平静立绘（`borrowed: true`，记录里自己上传了图就用上传的）。每张图是参考图描述 `{ id, mediaType, byteLength, name }`，`id` 是内容的 SHA-256。已不在素材库里的人物不返回。素材库未启用时返回空数组。
- `readFigurePicture({ packId, figureId, id })` 返回其中一张的 `{ data: Uint8Array, mediaType }`；不是这个人物的图时报 `NOT_FOUND`。
- `writingFigureRecords()`：同步返回布尔值，表示宿主当前是否正在写入素材库人物记录。
- `saveLinkedRecords({ changes, receipt? }, save)`：仅全局插件可用（卡内插件报 `TAVERN_PLUGIN_SCOPE`）。把关联人物的修改原子同步到素材库并执行 `save` 回调；`changes` 为非空数组，每项 `{ packId, figureId, release?, identity?: { name, match, outfits } }`（同一人物不可重复）。素材库未启用时报 `NOT_CONFIGURED`。
## `getTurn({ gameId, turn })`

读某一轮**当前显示版本**的同一份内容（含 `variables`，不含 `settledAt`）。这一轮不存在、或者是还没结算完的最新一轮时返回 `null`。用于插件自己的「手动生成」按钮。只读这一轮，不读整局历史，可以按需随时调用。

## `getTurnState({ gameId })`（第 2 版）

这一局现在的状态，供需要知道「当前是哪一轮、能不能操作」的插件使用：

```js
{
  gameId,
  turn,          // 最新一轮（正文还在生成时，是上一轮写完的那一轮）
  textVersion,   // 最新一轮当前显示的正文版本
  greeting,      // 最新一轮是不是开场白
  generating,    // 前台正在写正文
  settling,      // 后台正在结算（或即将开始）
  busy,          // generating 或 settling
  settled,       // 最新一轮已写完、后台结算已结束
}
```

回退、撤销回退、重新生成后读到的是回退后的当前状态。浏览器侧用 `tavernUi.getTurnState` / `watchTurnState`。

## `getDefaultPlayerName()`、`getPlayerName({ gameId })`

两个接口都异步返回玩家称呼字符串，空值返回 `"你"`，每次调用读取最新值：

- `getDefaultPlayerName()`：全局设置中的「默认玩家称呼」，用于新游戏；不需要 `gameId`。
- `getPlayerName({ gameId })`：这局当前使用的玩家称呼，即 `{{user}}` 的值。开局或本局修改过称呼时，它可能与全局默认值不同；游戏不存在或不是游玩对话时抛出 `TAVERN_PLUGIN_NOT_FOUND`。

人物档案、NPC 提取等插件应读取**本局称呼**来识别玩家。称呼并非玩家的完整别名列表；第二人称「你」等指代仍需插件按正文语境处理。旧版宿主请检查方法是否存在：

```js
ctx.tavern.onTurnSettled(async ({ gameId, text }) => {
  if (typeof ctx.tavern.getPlayerName !== 'function') return
  const playerName = await ctx.tavern.getPlayerName({ gameId })
  // 用 playerName 识别正文中的玩家，避免为玩家建立 NPC 档案。
})
```

浏览器插件可通过自己的宿主处理器调用，再用 `tavernUi.callHost` 取回结果（见[界面扩展](plugin-api-ui.md)）。

### `setDefaultPlayerName({ playerName })`、`setPlayerName({ gameId, playerName })`

两个修改接口都异步返回保存后的称呼字符串。`playerName` 必须是最多 80 字的字符串，去掉首尾空白后保存；空字符串恢复为 `"你"`。类型错误、超过长度或省略 `playerName` 时拒绝修改。

```js
await ctx.tavern.setDefaultPlayerName({ playerName: '林岚' }) // 只影响新游戏默认值
await ctx.tavern.setPlayerName({ gameId, playerName: '林岚' }) // 只修改这一局
```

本局修改使用玩家在设置中修改称呼的同一保存流程，修改后界面和后续 `{{user}}` 展开使用新称呼，已生成的历史正文保持原样。正文生成或后台结算期间拒绝本局修改，报 `TAVERN_PLUGIN_BUSY`；游戏不存在时报 `TAVERN_PLUGIN_NOT_FOUND`。卡内插件只能修改所属卡的游戏称呼，不能修改全局默认值，越界时报 `TAVERN_PLUGIN_SCOPE`。

适合插件里的玩家设置表单。只需排除玩家建档的插件使用读取接口即可。旧版宿主请先检查对应修改方法是否存在。

## `getCardContext({ gameId, turn })`

读这一轮可用的设定材料，供插件写画面提示词：

```js
{
  description,   // 人物卡描述
  personality,   // 性格
  scenario,      // 开场情境
  lore,          // 这一轮正文生成时启用的世界书条目：[{ title, keys, constant, content }]
}
```

`lore` 是生成那一刻保存的快照，后来改世界书不影响已写完的轮次；是否与正文相关由插件自己按 `keys` 和 `constant` 判断。没有快照的旧轮次返回空数组。这一轮不可读时抛错。只读这一轮的设定材料，不读整局历史。

## `getStorySettingPrefix({ gameId })`

读取当前游玩对话的故事设定前缀。返回正文使用的人物卡、玩家人设和当前常驻世界书的带标签文本。独立的顾问或导演任务可以将其作为设定资料。它支持开场前的对话，也适用于仍在使用旧格式的存档。

## `getRequestContext({ gameId, turn })`（第 3 版）

读 Tavern 为这一轮**正文请求**准备的本轮上下文，供导演、配图这类后台任务拿到和正文模型同一份材料，不用自己从人物卡、世界书里再拼一遍：

```js
{
  turn,
  input,       // 玩家这一轮的输入（经宏展开等处理后发给模型的样子）
  sections: [  // 按发给模型的顺序
    { slot: 'activeWorldbook', origin: 'tavern:world-book', text },
    { slot: 'currentStateProjection', origin: 'plugin', plugin: 'memory', name: 'recent', text },
  ],
}
```

- `slot` 是这段在请求里的位置：`cardContext`（人物卡材料）、`activeWorldbook`（本轮世界书）、`currentStateProjection`（现场状态）、`scriptReference`（剧本）、`guide`、`writingRules`（写作要求）。
- `origin` 说明来源：`tavern:<种类>` 是 Tavern 自己的，`preset` 来自预设，`plugin` 来自插件的 `turnSection` / `worldbookSource`（带 `plugin`、`name`）。
- 只含**本轮上下文**。固定设定用 `getStorySettingPrefix` 读取，历史消息用 `getHistory` 读取。
- 是这一轮在当前剧情分支上**最近一次**准备的请求；Tavern 只保留最近 40 次准备，更早的轮次返回 `null`。重新生成后读到的是新请求的。

## `getCard({ gameId })`（第 2 版）

读这局正在玩的人物卡，返回 SillyTavern 角色卡的数据（`name`、`description`、`personality`、`scenario`、`first_mes`、`character_book`、`extensions` 等，以卡里实际有的字段为准）。开局时保存了人物卡快照的游戏，读到的是快照，和正文生成用的是同一份。返回的是副本，改它不影响游戏。

## `getCardImage({ gameId })`（第 2 版）

读这局人物卡的图片，返回 `{ url, mediaType }`，卡没有图片（例如 JSON 格式的卡）时返回 `null`。`url` 是酒馆页面里可以直接显示的地址（例如 `<img src>`），只读；读到的是人物卡库里这张卡当前的图片，卡从卡库删除后返回 `null`。浏览器侧经 `callHost` 让宿主侧调用即可。

## `getHistory({ gameId, from, to })`（第 2 版）

读第 `from` 到 `to` 轮已经写完的正文，一次最多 50 轮（省略 `to` 时读 50 轮）。返回 `[{ turn, input, text, rawText }]`：`input` 是玩家这一轮发的话（开场白为空），`text`、`rawText` 的含义同 `onTurnSettled`。还在生成、结算中的最新一轮不返回。只读要的那几轮，长局也不会读整局历史。

## `getStorySummaries({ gameId, turn, textVersion })`

`capabilities.storySummaries === 1` 时，在本局启用的全局插件可读取宿主已经保存、覆盖范围可核对的模型上下文压缩卷。`turn` 和 `textVersion` 取自 `getTurnState({ gameId })`。

```js
const { turn, textVersion } = await ctx.tavern.getTurnState({ gameId })
const volumes = await ctx.tavern.getStorySummaries({ gameId, turn, textVersion })
```

每项包含 `{ id, kind, header, text, fromTurn, throughTurn, source, visibility }`。`kind` 为 `volume`（分卷）或 `overview`（合卷总览），`source` 为 `story-compaction`。`fromTurn`、`throughTurn` 是已核对的输入覆盖范围，两端均含。`visibility` 为 `may-include-private-context`，压缩模型可能看过玩家指令和工具结果，适用于允许这些信息的模型上下文。读者面向的讨论应跳过这些卷，使用已发表正文召回。摘要仅显式读取，宿主不会把摘要加入独立任务。

没有压缩或没有覆盖依据可核对时返回 `[]`。旧版留下的卷、从原生检查点迁移的卷以及依赖这些卷的摘要仍可按原方式供正文模型使用。读取不会触发压缩、合卷或迁移。若读取过程中剧情存档发生变化，抛出 `TAVERN_PLUGIN_STALE_VERSION`。

## `getCharacterDesigns({ gameId })`、`readCharacterDesign({ gameId, name? })`、`saveCharacterDesign({ gameId, name, ... })`、`removeCharacterDesign({ gameId, name })`（第 2 版）

这一局的人物设计档案（可用 `ctx.tavern.capabilities?.characterDesignTools === 1` 检查读写删能力）：正文、侧边导演和插件读同一份，生图插件画人物时用它，文字和图片的人物设定就不会各说各的。

```js
const { characters } = await ctx.tavern.getCharacterDesigns({ gameId })
// [{ name, aliases, identity, narrativeRole, updatedAt, sections: [{ key, label, text }] }]
const look = characters.find(person => person.name === '林岚')?.sections.find(section => section.key === 'appearance')?.text
```

- `sections` 的 `key` 为 `identity`（身份）、`personality`（性格）、`appearance`（外貌）、`speechStyle`（说话方式）、`narrativeRole`（剧情作用），只列出有内容的项。还没有档案时 `characters` 为空数组。
- `readCharacterDesign` 同时查询本局世界书与人物档案：不传 `name` 返回两者索引，传入姓名或别名返回匹配的世界书原文和已有档案详情。
- `saveCharacterDesign` 新建或更新一个人物。`name`、`identity`、`personality`、`appearance`、`speechStyle`、`narrativeRole` 都要写完整，`aliases` 可选。同名人物会被更新，保存后同步进本局世界书。生图插件可以根据参考图修订外貌后写回，让文字沿用同一份设定。
- `removeCharacterDesign` 删除本局已保存的某个人物档案，并移除本局自动生成且未被手动修改的世界书条目。
- 玩家可以在侧边导演中点击「人物设计」由导演模型调用工具生成或修订档案。使用最新档案时重新读取。插件不在这一局生效时，写入与删除会被拒绝。

## `backgroundModel({ gameId })`、`foregroundModel({ gameId })`、`taskModels({ gameId })`、`getPlayMaterial({ gameId })`

- `backgroundModel({ gameId })`：返回这一局 Tavern 使用的后台模型 `{ provider, model, reasoningEffort? }`，没有时为 `null`。`reasoningEffort` 是这局设置的后台推理强度，没设置时不含这个字段。插件可以用它通过 DSH 的 `llm` 服务做自己的规划，不必让用户再选一次模型。
- `foregroundModel({ gameId })`：返回这一局前台正文使用的模型 `{ provider, model, reasoningEffort? }`，没有时为 `null`。
- `taskModels({ gameId })`：返回 `{ catalog, background }`，包含当前宿主可用模型目录与本局后台模型选择。
- `getPlayMaterial({ gameId })`：读取本局当前游玩上下文材料，返回 `{ posture, guides, ledger, constantWorldbookText, worldbookEntries, activatedWorldbookTitles, scriptWindow }`（会话不存在时返回 `null`）。

## `onTimelineChanged(handler)`（第 2 版）

这一局的剧情线变了之后调用：回退、撤销回退、重新生成、编辑正文、分叉。`handler` 收到 `{ gameId, kind, turn?, textVersion?, fromGameId? }`，`kind` 是 `rollback`、`undo-rollback`、`regenerate`、`edit`、`fork` 之一；`textVersion`（第 3 版）是变化之后第 `turn` 轮当前显示的正文版本，这一轮已不存在时没有这个字段；`fork` 时 `gameId` 是新游戏，`fromGameId` 是原游戏。以后可能增加新的 `kind`，不认识的请忽略。通知在变化保存之后发出。

这个通知只是告知。插件的按轮数据会自动跟着剧情线走（见[媒体与数据](plugin-api-data.md)的「插件存档数据」），不需要在这里同步。编辑正文后，Tavern 还会对新的正文版本再发一次 `onTurnSettled`，插件可以据此重算这一轮。

## `versionSignal({ gameId, turn, textVersion })`（第 3 版）

返回一个 `AbortSignal`：这一轮的 `textVersion` 一旦不再是当前显示的版本（回退、重新生成、编辑正文、删局），它就中止，`signal.reason.code` 为 `TAVERN_PLUGIN_STALE_VERSION`。传入时已经不是当前版本的，直接返回已中止的信号。

```js
ctx.tavern.onTurnSettled(async ({ gameId, turn, textVersion, text }) => {
  const signal = await ctx.tavern.versionSignal({ gameId, turn, textVersion })
  const plan = await myDirector(text, { signal })          // 版本失效时自己的模型请求跟着停
  await ctx.tavern.saveTurnData({ gameId, turn, textVersion, data: plan })  // 版本失效时这里也会被拒
})
```

- 适合插件自己开的长任务（导演、生图、配音预合成）：剧情一变就停，不用自己监听 `onTimelineChanged` 再比对版本。
- 结算任务 `run` 收到的 `signal` 已经包含它，不用再取。
- 只负责「停」：迟到的写入照样由 `textVersion` 拦下（`saveTurnData`、`attach`、`setVariables`、`editTurn` 都会拒绝旧版本），插件不需要另做提交、回滚。
- 插件卸载后，它取的信号不再更新。

## `onGameRemoved(handler)`

一局游戏被删除时调用，收到 `{ gameId }`，供插件清理自己按局保存的数据。插件挂到这局上的媒体项由 Tavern 一并清理。

## 改最新一轮（第 2 版）

两个接口都只能改**最新一轮**，并且要等这一轮写完、后台结算结束；适合在 `onTurnSettled` 里调用。都要带上 `textVersion`：期间玩家回退、重新生成或已经改过，会报 `TAVERN_PLUGIN_STALE_VERSION`，什么也不改。插件不在这一局生效时也会被拒绝。

### `setVariables({ gameId, turn, textVersion, variables })`

用 `variables` 整个替换这一轮当前版本的消息变量（结构同 `onTurnSettled` 收到的 `variables`，MVU 卡的数据在 `stat_data` 下）。先读、改、再整个写回：

```js
ctx.tavern.onTurnSettled(async ({ gameId, turn, textVersion, variables }) => {
  if (!variables?.stat_data) return
  const next = structuredClone(variables)
  next.stat_data.世界.日期 = advance(next.stat_data.世界.日期)
  await ctx.tavern.setVariables({ gameId, turn, textVersion, variables: next })
})
```

- 改完后状态栏随即刷新，下一轮正文和后台结算都以改过的变量为准。
- Tavern 不检查变量结构，写错了会直接影响状态栏和后续结算，请按这张卡的变量结构写。最大 1 MB。
- 这一轮的后台结算还没结束时报 `TAVERN_PLUGIN_TURN_UNAVAILABLE`，下一轮正文已经在生成时报 `TAVERN_PLUGIN_BUSY`，都是稍后再试；在 `onTurnSettled` 里调用就不会遇到。

### `editTurn({ gameId, turn, textVersion, text, polish? })`

用 `text` 替换这一轮的正文，默认走玩家「编辑正文」同一条路：回退、分叉照常，宏、脚本和结算不会重跑。传入 `polish: true` 时走「润色」语义（保留原场景摘要 `polishedFrom`，已挂在该轮的插件插图不会因改写正文而丢失）。返回改后这一轮的内容（同 `getTurn`），里面有新的 `textVersion`。

- `text` 是完整的新正文，请在 `rawText` 的基础上改；不要拿 `text` 字段去改，它去掉了 HTML 块，交回来会被拒绝。正文里的 HTML 块（状态栏、美化代码等）必须原样保留，只能改它们之间的文字，也不能在 HTML 块之间新增段落。
- 改完后所有插件会再收到一次这一轮的 `onTurnSettled`（`textVersion` 是新的）。在 `onTurnSettled` 里改正文的插件，要先判断是不是已经改过，避免反复修改。

## 重新生成最新一轮 `regenerateTurn({ gameId, turn, textVersion, guidance? })`

检查 `ctx.tavern.capabilities?.regenerateTurn === 1` 后调用。和玩家点「重新生成」是同一条路：Tavern 用这一局现在的预设、世界书、人物卡和历史重新准备这一轮的请求，旧正文撤下，新正文写完后提交；回退、分叉、结算、`onTimelineChanged`（`regenerate`）、`onTurnSettled` 都和手动重新生成一样。插件只给修改意见，不经手请求和正文。

```js
const { turn, textVersion } = await ctx.tavern.getTurnState({ gameId })
const next = await ctx.tavern.regenerateTurn({ gameId, turn, textVersion, guidance: '台词更口语，节奏放慢' })
// next: { turn, textVersion }，textVersion 是新正文的版本
```

- `guidance` 就是重新生成面板里写的修改意见：宿主生成模式下，非空意见会和当前正文一起发给模型。启用插件正文生成器时，修改意见会交给当前生成器。留空按当前模式重新生成。最多 20000 字。
- 只能用于**最新一轮**，`textVersion` 必须是这一轮当前显示的版本，否则报 `TAVERN_PLUGIN_STALE_VERSION`。不是最新一轮、是开场白、或者最新的是一条还没写出正文的输入时报 `TAVERN_PLUGIN_TURN_UNAVAILABLE`；前台正在写正文时报 `TAVERN_PLUGIN_BUSY`，稍后再试。不用等后台结算：这一轮还在结算时，和玩家点按钮一样先停下结算。插件在这一局被关闭时拒绝。
- 新正文提交后返回 `{ turn, textVersion }`。玩家在生成中点了停止报 `TAVERN_PLUGIN_ABORTED`；模型报错等失败会抛出宿主的报错。旧正文撤下后，由玩家用「重新生成」按钮重试。宿主生成中途停止时，存档可能保留已经写出的部分正文。
- 每次都是一次完整的正文请求，费用和玩家手动重新生成相同。每轮自动调用的插件请给玩家开关。
- 重新生成写完同样会发「正文写完」（`reply-committed`）。在这个时刻调用的插件要认出是不是自己刚要的那一次，避免同一轮反复重新生成。

## 列出对局、导出、诊断读取、提交输入与回退

- `listGames({ includeWorkbench? })`：列出当前游玩对话 `[{ gameId, chatId, title, card, cardName, mode, updatedAt, createdAt }]`（卡内插件仅返回自身人物卡的对局）。`includeWorkbench: true` 时一并列出 `mode: 'card'` 的卡片工作台会话（工作台会话不可传给只认游玩局的接口）。
- `exportGameMarkdown({ gameId, title? })`：按与界面导出一致的规则导出单局 Markdown（纯文本人读版），返回 `{ filename, text }`。
- `exportGameSave({ gameId, images? })`：仅全局插件可用；导出完整 `.dshsave` 存档，返回 `{ filename, buffer, bytes, revisions, images }`（`images` 默认 `true`，可传 `false` 跳过场景插图；对局生成或结算中会拒绝）。
- `readTranscript({ gameId, from?, to? })`：读取持久化对话原始记录（单次最多 100 轮），保留 `sourceText`、`text`、`projectionText` 及每轮 `variables`，返回 `{ gameId, chatId, rows }`。
- `getTimeline({ gameId })`：读取当前分支元数据与各轮 swipe 列表，返回 `{ gameId, chatId, branchId, revision, turns: [{ turn, greeting, swipeId, swipeCount, swipes }] }`（仅反映当前分支及其各轮 swipe，不含跨回退分支的完整树）。
- `readModelRequests({ gameId, turn? })`：读取实际模型请求与响应日志（已对传输/凭证键脱敏），返回 `{ chatId, availableTurns, keepTurns, keepBytes, requests }`。超窗已清理的条目保留索引与响应，正文为 `request: null` 且标有 `pruned: true` 与 `note`。
- `readWorldbookRecall({ gameId, turn? })`：读取世界书召回审计日志（`slim` 后形态），返回 `{ log, availableTurns, message }`。
- `readGameSnapshot({ gameId })`：读取本局当前快照态（整局一份，非按轮历史），返回 `{ gameId, chatId, card, cardName, cardSnapshotVersion, cardSnapshotDigest, presetPath, presetSnapshot, regexOverrides, macroState }`。
- `readRegexComposition({ gameId })`：读取本局当前生效的组合正则（全局 + 预设快照 + 卡片扩展 + 覆盖），返回 `{ gameId, scripts }`。
- `readRegexLibrary()`：仅全局插件可用；只读获取全局正则库 `{ revision, global }`。
- `readDisplayRuntime({ gameId, turn? })`：读取前端 iframe 显示运行捕获（最多保留最近 20 轮）。传 `turn` 返回 `{ turn, capture, availableTurns }`，省略返回 `{ availableTurns, turns }`。
- `readRuntimeHealth()`：仅全局插件可用；读取酒馆自身运行健康报告（最近慢请求分解、警告/报错日志、版本与环境）。
- `sendPlayerInput({ gameId, text })`：以玩家发送输入的同一条路径向该局提交输入，返回 `{ requestId }`。前台正在生成时报 `TAVERN_PLUGIN_BUSY`；插件在本局关闭时拒绝。
- `rollbackToTurn({ gameId, turn })`：回退到指定正整数轮次，返回 `{ turn }`。前台正在生成时报 `TAVERN_PLUGIN_BUSY`；启用了自定义玩法（`gameMode`）时拒绝。

---

## 决策判定模型（`capabilities.decisionJudge === 1`）

当 `ctx.tavern.capabilities?.decisionJudge === 1` 时，插件可以直接复用玩家在「插件 › 叙事阻尼器」面板里配置好的决策判定模型（`gemini` / `gemini-compatible` / `jev` / `jev-compatible` / `openai` / `openai-compatible`），执行低延迟的是非概率、评分或单选枚举判定，无需自己管理 API Key 或端点地址。只要用户已配置有效的提供方与密钥，即使暂未开启叙事阻尼器本身的拦截开关，该开放接口仍可使用。

### `decisionJudgeStatus()`

查询当前决策判定模型的可用状态、提供方、模型名和支持的题型，不返回密钥或自定义 URL：

```js
const status = await ctx.tavern.decisionJudgeStatus()
// {
//   available: true,
//   provider: 'gemini',
//   model: 'gemini-decision-2',
//   capabilities: { noul: true, choice: true, score: true },
//   // 不可用时附带 reason: 'NOT_CONFIGURED' | 'INVALID_CONFIG' | 'UNAVAILABLE'
// }
```

### `judgeDecision({ gameId?, input, questions, desensitize?, signal?, timeoutMs? })`

提交一段待判定上下文 `input`（1–24000 字符）和 1–16 道题目 `questions`：

- `gameId`：全局/宿主插件可省略；卡内插件**必须**传入其所在人物卡的 `gameId`（否则报错 `TAVERN_PLUGIN_SCOPE`）。传入时还会核对本局未停用该插件。
- `desensitize`：布尔值，省略时沿用玩家的 `desensitizeR18` 设置；开启时会按输入风险自动执行 **R18 三级语义分级脱敏（词汇置换 `full` → 尺度标签化骨架 `skeleton` → 纯结构节拍摘要 `digest`）**，遇到远端内容安全拦截时自动降级重试，并记录短时记忆以跳过易被拦层级。显式传 `false` 可跳过脱敏与分级重试。
- `signal` / `timeoutMs`：支持传入 `AbortSignal` 取消请求，或指定毫秒超时（限定在 `500–30000` ms，默认沿用阻尼器超时配置）。
- `questions` 每项为：
  - `{ id, type: 'noul', instructions }`：是非概率题，返回 `{ type: 'noul', probability, confidence? }`（`0 <= probability <= 1`）。所有协议均支持（`type` 默认 `'noul'`）。
  - `{ id, type: 'score', instructions, criteria: string[] }`：分值题（`criteria` 需 2–10 项说明），返回 `{ type: 'score', score, confidence? }`。仅 `capabilities.score === true`（`gemini` 协议）时可用。
  - `{ id, type: 'choice', instructions, criteria: Record<string, string> }`：单选枚举题（`criteria` 需 2–30 个合法键名及说明），返回 `{ type: 'choice', choice, probabilities?, confidence? }`。仅 `capabilities.choice === true`（`gemini` 协议）时可用。

```js
const status = await ctx.tavern.decisionJudgeStatus()
if (!status.available) return null

const questions = status.capabilities.choice
  ? [{
      id: 'dc_tier',
      type: 'choice',
      instructions: '根据当前场景危险程度与角色能力，裁定这次检定难度档位：',
      criteria: { trivial: '极易 (DC 5)', moderate: '中等 (DC 12)', hard: '困难 (DC 18)' }
    }]
  : [{
      id: 'is_risky',
      type: 'noul',
      instructions: '当前行动是否面临高失败风险或恶劣后果？'
    }]

const res = await ctx.tavern.judgeDecision({ gameId, input: contextText, questions })
// res => { provider, model, latencyMs, judgeTier, answers: { dc_tier: { type: 'choice', choice: 'moderate', ... } }, usage? }
```

### 错误码

- `TAVERN_PLUGIN_SCOPE`：卡内插件未传 `gameId` 或越权访问其他人物卡会话。
- `TAVERN_PLUGIN_DECISION_INVALID_INPUT`：参数不合法（空 `input`、超限长度、非法题干/`criteria`、无效 `signal` 或 `timeoutMs`）。
- `TAVERN_PLUGIN_DECISION_NOT_CONFIGURED` / `TAVERN_PLUGIN_DECISION_INVALID_CONFIG`：未配置密钥或提供方地址无效。
- `TAVERN_PLUGIN_DECISION_UNSUPPORTED_QUESTION_TYPE`：在仅支持 `noul` 的协议（如 `jev` / `openai`）中提交了 `choice` 或 `score` 题型。
- `TAVERN_PLUGIN_DECISION_SAFETY_BLOCKED`：触发远端内容安全拦截。
- `TAVERN_PLUGIN_DECISION_AUTH_ERROR` / `TAVERN_PLUGIN_DECISION_RATE_LIMIT`：密钥鉴权失败或触发速率限制。
- `TAVERN_PLUGIN_DECISION_TIMEOUT` / `TAVERN_PLUGIN_DECISION_ABORTED`：请求超时或被 `AbortSignal` 取消。
- `TAVERN_PLUGIN_DECISION_INVALID_RESPONSE` / `TAVERN_PLUGIN_DECISION_FAILED`：返回结构无效或请求失败。

## 叙事阻尼器设置（`capabilities.damperSettings === 1`）

「插件 › 叙事阻尼器」面板属于内置插件 `dsh-tavern-narrative-damper`；宿主把同一份设置实现开给插件，
插件可以读写它，不必自己维护密钥或另造一套配置。密钥只回 `{ configured, source, keyName }`，
明文留在宿主安全凭据库。

```js
const { config, credential } = await ctx.tavern.readDamperSettings()
// config 字段：enabled / showTurnStatus / mode / judgeMode / provider / model / baseUrl /
//              keyName / godmodeThreshold / desensitizeR18 / clampMvuDelta /
//              fallbackStateForPlainCards / timeoutMs / preamble

// 只发改动字段；服务端照旧校验，非法值抛 DAMPER_INVALID_CONFIG
await ctx.tavern.updateDamperSettings({ patch: { mode: 'strict' } })

// 保存（字符串）或清除（null）密钥；传环境变量名时保存键名引用并清掉已存明文
await ctx.tavern.setDamperKey({ provider: 'gemini', value: 'GEMINI_API_KEY' })

// 用当前或草稿设置真发一次决策请求
const probe = await ctx.tavern.testDamperConnection({})
// probe => { ok: true, latencyMs: 12, sampleProbability: 0.87 } | { ok: false, latencyMs, error: { code, message } }
```

宿主接口缺失时调用抛 `TAVERN_PLUGIN_NOT_FOUND`；`decisionJudge` 仍可单独使用。

### 本局开关（`capabilities.damperGameConfig === 1`）

「启用」按对局记忆，和命运之骰、剧情罗盘一致：某一局打开不影响别的对局。模型连接、密钥和
其余裁定参数仍然全档共用，走上面的 `readDamperSettings` / `updateDamperSettings`。
没有记录过的对局跟随全局 `enabled`。

```js
// 这一局生效的配置；game.values 是它自己的覆盖值（null = 跟随全局默认）
const { config, game } = await ctx.tavern.readDamperGameConfig({ gameId })
// game => { values: { enabled: true } | null, defaultEnabled: false }

// 只改这一局的开关；reset: true 清掉本局记录，回到跟随全局默认
const saved = await ctx.tavern.updateDamperGameConfig({ gameId, values: { enabled: true } })
await ctx.tavern.updateDamperGameConfig({ gameId, reset: true })
```

`gameId` 不是游玩对话时抛 `TAVERN_PLUGIN_NOT_FOUND`。

## 叙事阻尼器回合联动（`capabilities.narrativeDamper === 1`）

当 `ctx.tavern.capabilities?.narrativeDamper === 1` 时，插件可参与阻尼器的单轮判定与真骰配额联动：

- `damperTurnQuestions({ name, questions })`：注册阻尼器单轮附加判定题提供器（卸载自动撤销）。`questions({ gameId, turn, input, protocol, capabilities, stateSnapshot, posture })` 返回题目数组（每插件最多 6 题，全局单轮合计最多 10 题，单次超时 1500 ms）。
- `getDamperTurnContext({ gameId, turn })`：读取本局指定轮次的阻尼器裁定上下文，返回 `{ active, turn, explicitSceneShift, stateSnapshot, posture, ruling, outcome, answers }`（无记录时返回 `null`）。`answers` 仅包含当前插件自己附加题的判定结果。
- `applyDamperDiceShift({ gameId, turn, tier, check?, summary? })`：用真骰结果反向调节本轮阻尼配额（只改推进尺度与结算配额，不改写剧情事实）。`tier` 必须为 `'critical' | 'success' | 'costly' | 'failure' | 'fumble'` 之一，返回 `{ applied, blockedByViolation?, ruling, outcome? }`。
