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
- 程序管理路径会从普通后台变量结算的模型输入中过滤。前台正文的变量目录、值和更新提示另有可见性规则，需要展示的值按 `foregroundVisible` 控制，需隐藏的路径可用 `foregroundHidden`，程序更新提示可用 `hideCodeUpdatesFromForeground` 控制。变量计算与给模型的叙事资料分别设置。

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

### 仅允许按需读取

需要把静态资料留给模型主动查询时，在条目的 `extensions` 中写 `"dsh_read_gate": "example-policy"`，值是注册闸门的插件运行名。使用前确认 `ctx.tavern.capabilities?.worldbookReadGate === 1`；旧宿主不识别这个标记，不能依靠它隔离资料。

```js
ctx.tavern.registerWorldbookGate(({ entries, statData }) => {
  const result = {}
  for (const entry of entries) {
    if (entry.readGated && entry.sourceUid === 17 && statData?.open === true) {
      result[entry.ref] = { read: true }
    }
  }
  return result
})
```

- 受管行不参与常驻、关键词注入或结算。保持条目本身启用；`read` 不覆盖 `enabled`，也不执行动态模板或程序规则。未标记条目仍按原规则工作。
- 文件查询时，指定插件在 `foreground` 收到本次可判定的 `readGated` 行标识和标题，不含正文。只认本次精确 `ref`，不按标题或 UID 放行。漏判、异常、卸载均不交付。查询与交付复核可多次调用，请保持纯函数。
- 许可仅影响当前游玩中的世界书查询与文件读取，不修改源书，不撤回已经交付的内容。剧情条件由玩法判定；这不是针对有独立资源访问权的插件的沙箱。

**需要核对玩家行动时**：受管行的判定插件在游玩前台、结算和按需查询的闸门回调中还会收到 `committedActions`。此时 `chat` 仅含 `id`、`sessionId`、`cardPath`、`cardName` 和 `mode`，当前变量仍取 `statData`。行动按时间顺序排列，每项只含本插件的 `{ name, data, requestId }`。宿主在当前分支同一读版本核对用户输入与回复的请求号、唯一性和结算状态（`updated` 或 `unchanged`），不根据剧情文字推断行动。

`[]` 表示没有已提交行动；缺页、错配、重复或本插件行动尚未成功结算时为 `null`。没有行动的普通待结算回复不清空已有序列。需要行动证明的插件应先检查 `Array.isArray(committedActions)`，再按自己的规则核对行动和变量；无法核实时不返回许可。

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

在隔离新局中检查开局初值、一次结算后的派生值、闸门开启和关闭时的前台请求，以及后台请求是否只读到应有的更新规则。兼容卡的脚本处理范围见 [SillyTavern 人物卡兼容原理](https://github.com/flizzywine/dsh-tavern/wiki/SillyTavern人物卡兼容原理)。
