# AI 检定规则（dsh-rules v2）

当玩家或主持人在剧情里做出明确动作，且花费、掷骰、结果或阶段变化可按公式算出时，把规则对象写进卡片的 `data.extensions["dsh.rules"]`。带有效规则的卡提供 `tavern_check`，无需开启通用 AI 检定。卡需要掷骰时，在自己的动作里声明骰子。

## 最小示例

在每个开场的 `<initvar>` JSON 中初始化 `物资`，例如 `{"物资": 2}`。下面是 `dsh.rules` 的值。玩家决定点灯时，花一份物资。

```json
{
  "format": "dsh-rules",
  "version": 2,
  "name": "钟楼补给",
  "state": {
    "supplies": { "path": "/物资", "label": "物资", "min": 0 }
  },
  "actions": {
    "light": {
      "label": "点灯",
      "summary": "玩家决定消耗物资点灯时提交",
      "by": "player",
      "require": [{ "when": "supplies >= 1", "message": "物资不足，无法点灯。" }],
      "effects": [{ "var": "supplies", "add": "-1" }],
      "text": "点灯后还剩 {supplies - 1} 份物资。"
    }
  }
}
```

正文模型调用 `tavern_check`，参数为 `{"op":"act","action":"light","params":{},"reason":"玩家决定点灯"}`，再按工具返回的成功或拒绝结果写剧情。初值为 2 时，成功记录将物资改为 1。初值为 0 时，工具返回拒绝，变量保持为 0。

## 扩写与检查

- `state` 的 `path` 是相对于 MVU `stat_data` 的 JSON Pointer。初值放在开场，数值范围写在规则里。归规则管理的路径从开场的 `$meta.limits` 和 `[mvu_update]` 的模型写入规则中移除。需要读但不归检定管理的路径可声明在 `read`。
- `when` 决定动作何时可用。动作可以定义 `params` 和 `dice`，如 `"dice":{"d":{"count":2,"sides":6}}`，再用 `let` 或 `outcomes` 读取 `sum(d)`。公式使用规则引擎支持的表达式，效果通过 `effects` 写 `add` 或 `set`。多条效果依次执行，`text` 读取效果执行前的值。
- `op: "status"` 查看可用动作与当前值，`op: "act"` 提交动作，有 `choices` 等待玩家选择时再用 `op: "choose"`。工具先记录裁定，回复结算时宿主把已完成记录的变化写回 MVU。正文漏报的动作只有在符合后台补记条件时才可补记。掷骰和需要玩家选择的动作须在前台完成裁定。
- 成员动作的 `status` 预览可能列出空候选（`oneOf: []`）。依赖前序参数的候选或范围在 `status` 中可能省略。`act` 使用所选成员和已解析的前序参数重新计算并校验实际值。详见 [AI 检定的成员动作说明](../../stage/references/mod-dice.md)。
- 保存后用 `tavern_json`（`action: "validate"`）核对规则和变量路径。在隔离新局验证一次成功、一次拒绝，并核对已结算变量与工具记录一致。
