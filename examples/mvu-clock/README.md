# MVU 剧情计时

两台设备预热分别至少要 6 分钟和 9 分钟，都就绪后还要加工 3 分钟。若本轮从冷机到完成一件样品，预热可以并行，整轮至少要 `max(6, 9) + 3 = 12` 分钟。后台根据正文估计整轮用了 17 分钟，已包含等待和操作，时钟就走 17 分钟。只报了 8 分钟时，时钟走 12 分钟。

[controller.mjs](controller.mjs) 是供[随卡插件](../../presets/tavern/skills/tavern-plugin/references/programmatic-mvu-worldbook.md)引用的模块。已有时钟的卡可以只用 `minimumMinutes` 算下限，保留一个负责推进时间的控制器。

## 接入

1. 在每个开场的 `<initvar>` 中合并以下初值。第 1 天 00:00 为第 0 分钟，例中从第 1 天 23:56 开始。已有 `$meta.limits` 时只添加对应规则。

```json
{
  "累计分钟": 1436,
  "天数": 1,
  "当前时间": "23:56",
  "最近估时": 0,
  "$meta": { "limits": { "最近估时": { "min": 0, "integer": true } } }
}
```

2. 在卡的 `[mvu_update]` 中说明估时规则。使用原有后台结算即可。

> 按本轮实际发生的剧情估算整段经过的分钟数，用一次 replace 写入 /stat_data/最近估时。用非负整数，瞬间可填 0。并行活动只算一次。计划、预约和回忆中的时间不算作本轮经过的时间。与上次估时相同也照常提交。

3. 把模块放到随卡插件入口旁，加入插件的打包文件列表。在 `index.mjs` 注册控制器。

```js
import { createClockController } from './controller.mjs'

export const name = 'example-clock'
export const inject = ['tavern']

export function apply(ctx) {
  ctx.tavern.registerMvuController(createClockController())
}
```

## 按卡片规则设置下限

默认只用本轮估时。若卡片已有可靠的工序记录，可将上面的 `createClockController()` 换成下列调用。例中卡片保证从「冷机」到「完成」意味着本轮完整执行了一次加工。

```js
createClockController({
  confirmedPhases({ baseline, state }) {
    if (baseline.工序 === '冷机' && state.工序 === '完成') return [[6, 9], [3]]
    return []
  }
})
```

同一组内取最大值，确认互不重叠的组才相加。两个动作都完成但先后未知时，放在同一组。尚在计划、上轮已完成或无法确认的动作不提供下限。回调可能重跑，应只根据本轮上下文计算。

## 为什么保留最近估时

宿主分段校验时会保留通过的操作，要求后台只重交出错的字段。控制器从 `tick` 的 `appliedOperations` 读取本轮的单次 `replace`。即使两轮都报 9 分钟，也能区分本轮提交了 9 分钟和本轮没有提交。缺报时只推进已确认的下限。

`tick` 从 `baseline` 的累计分钟重算，`derived` 再派生天数和钟点。23:56 经过 9 分钟得到第 2 天 00:05，重放同一提交仍是 00:05。`/force` 跳过 `tick`，手动校时可直接修改累计分钟。

在仓库根目录运行 `node bin/test-tavern.mjs tests/mvu-clock-example.test.mjs` 验证。
