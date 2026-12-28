# 程序型人物卡架构与宿主接口参考

> 本参考基于 DSH Tavern `tavernApi >= 8` 底座，提炼自《同居女友》林微 v2.0（`flizzywine/dshcard-linwei`）实测通过的架构模式。如需查阅底层完整 API 签名，可联动加载 `tavern-plugin` Skill。

## 1. 插件清单与入口结构

### `package.json`

```json
{
  "name": "my-card-controller",
  "displayName": "卡片名 · 程序控制",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./index.mjs",
    "./client": "./client.js"
  },
  "files": ["index.mjs", "controller.mjs", "context.mjs", "client.js"],
  "dsh": {
    "client": {
      "platform": "web",
      "inject": ["dsh-tavern-plugin"]
    }
  }
}
```

### `index.mjs`（极简装配入口）

```js
import { createCardMvuController, FOREGROUND_HIDDEN } from './controller.mjs'
import { registerCardContext } from './context.mjs'

export const name = 'my-card-controller'
export const inject = ['tavern']

export function apply(ctx) {
  ctx.tavern.registerMvuController({
    ...createCardMvuController(),
    foregroundHidden: [...FOREGROUND_HIDDEN],
    hideAllUpdatesFromForeground: true,
    hideDirectoryFromForeground: true,
  })
  registerCardContext(ctx)
}
```

---

## 2. MVU 程序控制器（`ctx.tavern.registerMvuController`）

宿主在每轮后台结算时按固定顺序执行控制器阶段：**LLM 提议 → `modulate`（调制）→ `tick`（有状态推进）→ `derived`（DAG 自动推导）**。

### 2.1 双维度变量权属（`classification`）

```js
export const CLASSIFICATION = Object.freeze({
  // 仅由 tick 推进或硬门槛置位的变量；所有 derived DAG 目标路径会自动归入 codeOnly
  codeOnly: [
    '/经济',
    '/时空/累计天数',
    '/时空/当前时间',
    '/关系/阶段索引',
  ],
  // LLM 按剧情提议，程序执行限幅、归一化或消费清理
  coManaged: [
    '/时空/本轮经过分钟',
    '/时空/主角位置',
    '/关系/好感度',
  ],
})
```

- `codeOnly` 变量在后台结算视图中对 LLM **完全不可见**，杜绝 LLM 误改。
- `foregroundHidden` 用于向前台正文隐藏中间信号字段（如 `/时空/本轮经过分钟`、临时证据字段、阶段任务细目）。
- `hideAllUpdatesFromForeground: true` 与 `hideDirectoryFromForeground: true` 保证前台正文不背负后台更新说明和变量目录。

### 2.2 调制（`modulate(ctx)`）

在写入前校验并清洗 LLM / Tool 提议：
- 单轮增减幅限制（如好感度单轮限制在 `[-8, +3]`、结合关怀关键词动态放宽或按阶段封顶）。
- 枚举归一化（如将自由文本位置归一到合法地点集合，非法值退回上一轮位置）。
- 将临时驱动字段（如 `/时空/本轮经过分钟`）归零或归一化，避免跨轮残留。

返回 `{ operations, signals, codeDeltas }`。

### 2.3 有状态推进（`tick(ctx)`）

**铁律：一切推进必须基于 `ctx.baseline`（上一轮前态）重算，绝不在当前态上累加**，这样重生成（Retry）不会重复扣款、发薪或加天数，回退与分叉也能精确还原历史状态。

典型职责：
- **时间推进**：读取本轮分钟数（默认 +2 分钟），推进 `当前时间` 与 `累计天数`。
- **界面动作结算**：消费宿主绑定的 `ctx.playerAction`（如购物订单），基于 `ctx.baseline` 计算新余额、扣款、发薪、入库。
- **阶段晋升**：检查当前阶段好感、天数与软/硬任务是否全部达标，达标则自动晋升 `阶段索引`。

返回 `{ set, operations, signals }`。

### 2.4 有向无环图派生（`derived`）

用声明式 DAG 定义纯函数派生字段，宿主按拓扑序自动计算并自动把目标路径归入 `codeOnly`：

```js
export const DERIVED = {
  '/时空/星期': {
    deps: ['/时空/累计天数'],
    compute: ({ '/时空/累计天数': day }) => WEEKDAYS[(Math.max(1, day) - 1) % 7],
  },
  '/时空/时段': {
    deps: ['/时空/当前时间'],
    compute: ({ '/时空/当前时间': clock }) => resolvePeriod(clock),
  },
  '/时空/是否同处一室': {
    deps: ['/时空/主角位置', '/时空/林微位置', '/时空/林微在场状态'],
    compute: (deps) => deps['/时空/主角位置'] === deps['/时空/林微位置'] && deps['/时空/林微在场状态'] === '同处一室',
  },
}
```

---

## 3. 世界书动态门控（`ctx.tavern.registerWorldbookGate`）

注册一个纯函数，按场景（`foreground` / `settlement`）和当前 `stat_data` 返回每个条目的开关表，彻底替代手写 EJS 条件判断：

```js
export function resolveWorldbookGate({ channel, variables }) {
  const stat = variables?.stat_data
  const stage = Number(stat?.关系?.阶段索引 || 1)
  const cycle = stat?.生理周期?.周期阶段 || '平稳'
  const tasks = stat?.关系?.当前阶段任务 || {}

  // 返回以条目 comment（或标识）为键的布尔开关
  return {
    // 后台阶段软任务：仅 settlement 且当前阶段未完成时开启
    '03a_[mvu_update] 阶段1软任务·破冰谈心': channel === 'settlement' && stage === 1 && !tasks.破冰谈心,
    '03b_[mvu_update] 阶段2软任务·真诚安抚烦恼': channel === 'settlement' && stage === 2 && !tasks.真诚安抚烦恼,
    // 前台阶段边界：每次只亮当前阶段 1 条
    '[阶段1] 陌生合租边界': channel === 'foreground' && stage === 1,
    '[阶段2] 渐渐熟络边界': channel === 'foreground' && stage === 2,
    // 前台生理体感：平稳期全部关闭 0 Token
    '[生理] 生理期体感': channel === 'foreground' && cycle === '生理期',
    '[生理] 经前敏感体感': channel === 'foreground' && cycle === '经前敏感',
  }
}
```

---

## 4. 三大扩展通道：界面动作、前台工具与独立后台 Agent

### 4.1 界面操作直走程序（`registerPlayerAction`）
- 前端侧栏选好商品/操作后，以小卡片附入输入框，随玩家消息一起提交。
- 服务端通过 `ctx.tavern.registerPlayerAction({ name, prepare })` 校验并绑定到当轮 `playerAction`。
- 结算时在 `tick(ctx)` 中完成真实扣款与入库；在 `turnSection` 中向正文 LLM 注入只读订单/物品事实。

### 4.2 上下文按通道精准注入
- `tavern.turnSection({ name, position, text })`：向前台正文与随文候选注入只读上下文（发薪提示、本轮开始持有物品、当期日程提醒、手机收件箱）。
- `tavern.candidateSection({ name, requestOnly: true, text })`：仅向后台候选生成注入精简参考（日程与近期微信），先校验 `head.settled && head.turn === turn && head.textVersion === settledReply.textVersion` 防止脏读。
- `tavern.settlementSection({ name, text })`：向后台 MVU 结算注入本轮起点时刻、物品消耗核对规则与证据摘录要求。

### 4.3 正文内工具调用（如手机微信 / 朋友圈）
- 为前台正文 LLM 注册工具，让正文 LLM 直接决定是否发消息/发动态。
- 手机消息直接从当前正文与工具调用记录投影生成——**不另开第二条聊天线程**，玩家回退或重刷正文时，手机聊天记录自然同步回退。

### 4.4 独立后台 Agent（如日程 Agent）
- 监听 `tavern.onTurnSettled(payload)`（跳过开场白或无正文轮次），按 `(gameId, textVersion)` 防止并发乱序。
- 复用独立成员会话，以独立系统提示读取本轮起止时间、玩家输入、前文与已完成正文，调用私有工具在内存副本中增删改查日程。
- 成功后再次校验 `textVersion` 仍为当前版本再落盘快照；失败则保留上次成功状态，不影响主对话。

---

## 5. 前端轻量状态栏（`tavernUi`）

前端通过 `window.__ModuleLoader__.load({ id: '<pluginId>', factory })` 导出客户端插件：
- `ui.registerStatusSection({ id, title, render({ gameId }), placement? })`：在右侧栏「酒馆状态」渲染插件分节（角色状态 / 钱包与网购 / 关系进度 / 日程 / 手机）。宿主提供 `ui.capabilities?.statusSectionPlacement === 1` 时，可用 `placement: 'beforeGuide'` 放在 Guide 上方。省略时沿用 Guide 后的位置。
- `ui.registerMediaRenderer(kind, Component)`：在正文中渲染内联媒体卡片（如微信气泡卡、朋友圈卡片）。
- `ui.registerVariableReceiptSummary(fn)`：在每轮结算回执中将程序处理的交易、入库等变化格式化为人话摘要。
