# 卡包组装（`.dshcard`）与 12 条实测避坑红线

## 1. `.dshcard` 卡包最小目录结构

`.dshcard` 是一个标准 ZIP 归档，内部包含：

```text
<卡名>.dshcard (ZIP)
├── card.json                      # chara_card_v3（extensions.dsh_tavern.gameMode 绑定玩法）
├── dsh.json                       # dshcard manifest（声明 plugins/<pluginId>/）
├── assets/icon/images/main.webp   # 人物卡封面图
└── plugins/<pluginId>/
    ├── package.json
    ├── index.mjs
    └── client.js
```

### `card.json` 关键字段

```json
{
  "spec": "chara_card_v3",
  "spec_version": "3.0",
  "data": {
    "name": "__CARD_TITLE__",
    "description": "...",
    "personality": "...",
    "scenario": "...",
    "first_mes": "...",
    "extensions": {
      "dsh_tavern": {
        "schemaVersion": 1,
        "assetBindings": { "boundPackIds": [] },
        "stage": { "enabled": false },
        "gameMode": "__PLUGIN_ID__:__MODE_NAME__"
      }
    },
    "assets": [
      { "type": "icon", "uri": "embeded://assets/icon/images/main.webp", "name": "main", "ext": "webp" }
    ]
  }
}
```

### `dsh.json` 关键字段

```json
{
  "format": "dshcard",
  "formatVersion": 1,
  "card": { "version": "1.0.0", "title": "__CARD_TITLE__", "author": "..." },
  "requires": { "tavernApi": 2 },
  "plugins": [
    { "name": "__PLUGIN_ID__", "path": "plugins/__PLUGIN_ID__/", "purpose": "..." }
  ]
}
```

> 注意：输出文件名与 `card.data.name` 不要带“教学版”“测试版”等临时后缀；如需在 GitHub Release 上传附件，因 GitHub 会过滤纯中文附件名，建议用英文文件名加中文显示标签（`xxx.dshcard#中文名.dshcard`）。

---

## 2. 12 条实测避坑红线（交付前逐条核对）

1. **不要注册 `speak` 工具**：让主演出 Agent 直接输出自然叙事正文；否则模型在调完 `speak` 后仍会习惯性复述一段正文，导致主舞台出现重复气泡。
2. **不要做万能 `state_act`，也不要把拍拍/拥抱放进 NPC 工具**：拆成强类型枚举工具（如 `move_to`、`change_outfit`、`use_item`），拍拍/牵手/拥抱属于玩家交互按钮或叙事正文。
3. **移动工具必须区分 `actor`**：`director` 默认只移动 NPC 自己（`actor: "npc"`），只有玩家明确同意同行才用 `actor: "both"`，绝不让 NPC 单方面瞬移主角。
4. **必须给主角起一个默认名字**：在所有 Agent 的 system prompt 里写清主角名字，否则模型在写日程标题或对话时容易把自己写成约会对象。
5. **数值必须有阶段性硬上限**：每个阶段锁死好感/信任上限（如 25 / 55 / 80 / 100），统一走 `addAffinity`，必须完成阶段任务跃迁后才解封。
6. **软剧情汇报工具必须达门槛再挂载**：未达 `minAffection` 与 `minStep` 前对 LLM 做到 0 Token 注入，且完成任务不再白送大量好感，防止开局第 1 轮被模型抢跑跳级。
7. **互动必须有冷却、每日上限与连点反感**：物理/免费互动每次消耗时间、冷却内重复不加好感、连点触发反感扣分，彻底封死无限点击刷满好感。
8. **严格执行角色视野隔离（防 NPC 开天眼）**：未同处一室时，绝不向 NPC 暴露主角所在房间；主角独自移动/打工/购物等 NPC 看不见的动作绝不写入 `pendingForAgent`。
9. **状态栏纯只读、未同室隐藏互动、睡觉仅限休息地**：穿脱按钮随当前穿戴动态切换成「脱下 / 穿上」；赠送归互动栏、购物归商店地图；未同处一室隐藏所有当面互动按钮；室外隐藏并拦截睡觉。
10. **发呆/等待遇到约定日程自动截断**：玩家点发呆推进时间时，若区间内有约定日程到点或 NPC 结束临时事件，必须精准停在约定时刻，并提供一键「等到约定时间」按钮。
11. **随身通讯走独立工具信道 + 忙碌扣押未读**：不要为手机单开 Agent，直接给角色 LLM 挂 `phone_reply`；发私信在手机屏即时上屏、截胡不进主列表（仅把伴随现实旁白分流到主舞台）；洗澡/睡觉时程序扣押消息标「未读」（0 Token、不闪「正在输入」），忙完自动放行补回。
12. **候选项走独立顾问 Agent + 先挂载后发送**：`choice-advisor` 独立维护增量会话，对程序动作做 `checkBeforeAction` 白名单校验；前端点击工具项挂出可取消的「待执行胶囊」，对话项支持多选拼接，确认后点「发送」统一结算与演出。
