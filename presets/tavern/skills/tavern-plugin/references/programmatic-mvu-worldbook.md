# 程序型 MVU 与世界书闸门

这些接口由 DSH Tavern 的宿主侧插件在 `apply(ctx)` 中注册。插件声明 `inject: ['tavern']`，用 `ctx.tavern` 调用。随卡安装的插件仅作用于绑定它的卡片对局。全局插件要自行限定适用范围。注册返回撤销函数，插件卸载时也会撤销注册。支持旧宿主时，先检查 `ctx.tavern.capabilities?.mvuController === 1` 或 `ctx.tavern.capabilities?.worldbookGate === 1`。

## 程序型 MVU · `registerMvuController`

用官方 MVU 承接剧情结算，同时交给插件计算分钟换算、日历、阶段派生量或需要确定性规则的推进。只用声明式动作即可表达的检定、消费等规则可用 `adapt-dsht` 的 AI 检定参考。整套结算需要由卡内插件提供时，参阅同 Skill 的 [`mvuSettlementProvider`](plugin-api-game.md) 合同。

下面的 `index.mjs` 根据累计分钟计算已过的整小时。在每个开场的 `<initvar>` 初始化 `{"时钟":{"分钟":0,"整小时":0}}`。在 `[mvu_update]` 中只说明根据明确发生的剧情更新分钟。整小时由宿主运行派生计算写回，路径相对于 `stat_data`。

```js
export const name = 'clock-rules'
export const inject = ['tavern']

export function apply(ctx) {
  ctx.tavern.registerMvuController({
    name: 'clock',
    derived: {
      '/时钟/整小时': {
        deps: ['/时钟/分钟'],
        compute: ({ get }) => Math.floor((get('/时钟/分钟') ?? 0) / 60)
      }
    }
  })
}
```

- 每个插件内控制器名称唯一。用 `classification: { '/路径': 'code' }` 声明需由程序推进的路径，用 `{ llm: true, code: true, deltaOnly: true }` 声明可由模型提交增量的共同管理路径。未声明的普通路径仍按常规 MVU 结算。声明式 `derived` 的目标自动归程序管理，普通模型结算对它的误写会被去掉。每个派生路径只定义一次，`deps` 列出计算依赖，宿主会按依赖顺序重算并拒绝循环依赖。
- 正文提交后，宿主 MVU 结算收集工具和模型操作。可选的 `modulate` 可返回 `{ operations }` 调整整份模型建议，`tick` 根据更新后的 `state` 返回本次推进操作数组。随后计算 `derived`，再执行已有插件可用的手写 `derive`。写入交由宿主结算事务提交。`/force` 会跳过 `modulate` 和 `tick`，声明式派生仍会重算。结算可能重试，回调用提供的状态与 `seededRandom`（需要随机时），避开系统时钟、直接写盘或其他外部副作用。开局画面所需的值在初值里备齐。
- 分段补交时，宿主把保留的模型原始提议和补交项合在一起，从本轮起点重新结算。`modulate` 可用 `getOperation('/路径')` 读取相关提议，独立字段的先后顺序可能随补交改变。模型增量与 `codeDeltas` 恰好抵消时也保留原始提议。如果 `modulate` 改变操作数量或路径顺序，校验失败时需要整批重交。只改 `move.from` 也算改变路径。
- 程序管理路径会从普通后台变量结算的模型输入中过滤。前台正文的变量目录、值和更新提示另有可见性规则，需要展示的值按 `foregroundVisible` 控制，需隐藏的路径可用 `foregroundHidden`，程序更新提示可用 `hideCodeUpdatesFromForeground` 控制。变量计算与给模型的叙事资料分别设置。
- `tick(ctx)` 可从 `ctx.toolSettlementResults ?? []` 读取本插件在当前正文版本已提交的[前台工具结果](plugin-api-cards.md)。每项为 `{ id, tool, requestId, callId, branchId, data }`。顺序与原生工具结果写入顺序相同。用宿主生成的 `id` 区分真实执行，`callId` 只用于关联原生工具记录。把规则结果作为本轮变量操作返回，重开和重投会读到同一批记录。
- 未完成、取消或未采用的正文不会提交工具结果。重生成的结果绑定到新的正文版本，切回旧版本可读取它自己的记录。手动编辑正文会丢弃该版的工具结果，自动精修保留原有记录。旧存档没有此字段，可以继续正常结算。

### 可选：保存面板时同步派生值

在上例的 `'/时钟/整小时'` 定义里，和 `deps` 同级加上 `onPanelEdit: true`，玩家在原生变量面板把分钟从 59 改为 60，按一次保存就能看到整小时从 0 变为 1。默认关闭。需要等剧情确认的解锁、奖励或阶段推进可以保留原来的回合逻辑。

- 在每个开场的 `<initvar>` 里初始化输入和目标。目标在本次编辑前就要存在，`compute` 的返回类型须与保存前的目标一致。上例的整小时用数字 `0`，写成字符串 `"0"` 会使这次重算失败。
- 开启时 `deps` 至少要有一个路径。把 `when` 和 `compute` 通过 `get` 读取的输入全部列入，包括开关。两者都用同步纯函数，输入和计算结果限于有限数字、字符串或布尔值。`when` 须返回布尔值，返回 `false` 时跳过该节点。依赖回合上下文、随机数或副作用的节点保留默认设置。
- 宿主先校验并按卡片规则限幅。只有某个依赖的值实际改变才触发重算。多个控制器合并后按依赖顺序计算，先算上游，再算下游。要整条链同步，逐个开启。未开启的中间字段沿用当前值。跨控制器的循环依赖会使保存失败。
- 单改结果仍按原有面板权限保存。触发重算时，手填的结果须与计算值一致。计算失败、最终校验不通过或派生结果仍需限幅，整次修改都不保存。保存不会调用模型或运行 `modulate`、`tick`、`derive`。正文更新提示继续受前台可见性和变量隐藏规则限制。

## 世界书闸门 · `registerWorldbookGate`

用来按地点、阶段或已结算变量开关已存在的条目，或者改写本次使用的正文。示例使用标题为「地点·钟楼内部」的常驻条目，MVU 顶层字符串 `地点` 表示已确认的位置。把下面的注册放在拥有这条世界书的卡内插件的 `apply(ctx)` 中。

```js
ctx.tavern.registerWorldbookGate(({ stage, statData, entries }) => {
  if (stage !== 'foreground') return {}
  const entry = entries.find(item => item.title === '地点·钟楼内部')
  if (!entry) return {}
  return { [entry.ref]: statData?.地点 === '钟楼' }
})
```

- 回调可异步，接收 `{ gameId, chat, card, stage, statData, entries }`。输入是本次投影的副本，应按只读数据使用。`foreground` 读取本局当前变量快照，相关变量缺失时示例保持关闭。`settlement` 在筛选 `[mvu_update]` 前执行，优先读取本次结算目标的变量，缺少时读取本局快照。闸门也可能因查看本局世界书而执行，应保持无副作用。
- 返回键为条目 `ref`、UID 或精确标题的对象。标题必须唯一才能准确指向一条。值可为布尔值（覆盖 `enabled`），也可为包含 `enabled`、`content`、`constant` 或 `primaryKeys` 的补丁。缺少条目键或返回空对象会保留原配置。真值表示启用，能否送达仍取决于对应通道的召回、预算等条件。
- 补丁只影响本次投影。闸门应对自己控制的条目明确返回开或关，避免有时落入静态常驻区。受闸门控制的条目走动态路径，即使原来是常驻纯文本，也不进入冻结的稳定前缀。关闭或改写条目不会回头修改已提交的楼层。单个回调抛错时，宿主记录错误并跳过该次覆盖。
- 前台文本使用普通条目，后台变量结算规则使用 `[mvu_update]` 条目。`[mvu_code]` 不受闸门覆盖。通道与检索见 [世界书通道与注入落点](https://github.com/flizzywine/dsh-tavern/wiki/世界书通道与注入落点) 和 [世界书查询与召回机制](https://github.com/flizzywine/dsh-tavern/wiki/世界书查询与召回机制)。

## 程序管理说明 · `[mvu_code]`

在卡的世界书里建一个标题以 `[mvu_code]` 开头的普通条目，记录归程序负责的路径、数据来源和触发时机。下面是一条 `character_book.entries` 数组里的条目。

```json
{
  "comment": "[mvu_code] 时钟派生规则",
  "content": "/时钟/整小时由 clock 控制器在 MVU 结算时从 /时钟/分钟计算。",
  "enabled": true,
  "constant": false,
  "keys": []
}
```

启用后仍只作为世界书中的说明保存，详情里归到「程序管理」。标题标记本身不执行正文、注册控制器或声明变量所有权。原生游玩时，正文提示、`query_lorebook` 与后台变量更新提示都排除这类条目，闸门也不能把它送给模型。后台需要遵守的叙事判断写进 `[mvu_update]`，正文需要知道的事实写进合适的普通条目。

## 插件自定义数据表 · `[dsht-*]` 与 `[tag]` 分组

如果希望把随机事件表、掉落表、配方表、剧情 DAG 等结构化数据留在世界书里供作者可视化编辑，同时确保它们**绝不进入常规前后台召回与世界书 Skill（0 Token）**，可以把条目标题以 `[dsht-<类型>]` 开头（例如 `[dsht-event]`、`[dsht-loot]`、`[dsht-recipe]`）：

- 宿主原生在前台召回、后台结算、世界书 Skill 派生与 `query_lorebook` 中过滤所有 `[dsht-*]` 条目；
- 普通社区条目（如 `[人物]`、`[地点]`、`[设定]`）不受影响，照常参与召回；
- 与只读的 `[mvu_code]` 不同，`[dsht-*]` 在世界书详情页保持**可编辑**，且仍允许插件通过 `registerWorldbookGate` 驱动其界面上的「程序开启 / 程序关闭」状态徽章，并由插件通过 `ctx.tavern.worldbook.listEntries(gameId)` 自行读取与解析；
- 世界书详情页会自动按标题开头的 `[tag]` 归类折叠展示（内置标签如 `[world_event]` →「世界事件」、`[tool_module]` →「工具模块」、`[initvar]` →「初始变量」，其余自定义 `[dsht-*]` 或普通 `[tag]` 按原标签名成组）。

在隔离新局中检查开局初值、一次结算后的派生值、闸门开启和关闭时的前台请求，以及后台请求是否只读到应有的更新规则。兼容卡的脚本处理范围见 [SillyTavern 人物卡兼容原理](https://github.com/flizzywine/dsh-tavern/wiki/SillyTavern人物卡兼容原理)。
