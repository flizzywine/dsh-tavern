# 程序主导型 AI 游戏教学样板：《同居女友》

> **一句话概括：`Program as Harness, LLM as Function`**  
> 程序负责全部确定性世界模拟、剧情阶段状态机与唯一状态主权，LLM 退居幕后作为被程序按需调用的语义函数，并通过末尾临时汇报工具零成本向程序汇报剧情进度。

本目录是配套内置 Skill `program-driven-game`（位于 [SKILL.md](../../presets/tavern/skills/program-driven-game/SKILL.md)）的最小完整教学项目，讲述从 **陌生合租 → 渐渐熟络 → 心照不宣 → 正式恋爱** 的 4 阶段同居过程。

## 核心特征与代码对照

| 核心特征 | 对应代码位置 | 说明 |
| :--- | :--- | :--- |
| **1. 4 阶段状态机与硬门槛** | `plugin/index.mjs` `STAGES` & `evaluateStageProgress()` | 地点解锁、亲密互动门槛（轻拍/牵手/拥抱）、好感/打卡类硬任务全部由程序 0 LLM 自动校验与跳阶段。 |
| **2. 阶段临时汇报工具（省 Token 语义判定）** | `plugin/index.mjs` `getActiveDynamicTools()` | 软剧情任务（破冰谈心、安抚烦恼、正式告白）通过 `complete_stage_task` 临时挂在请求末尾；正文 Agent 顺手一调即完成语义判定，**0 额外 Agent、0 破缓存、用完即毁**。 |
| **3. 双通道对称输入** | `plugin/index.mjs` `advance()` 路径 A / B | 按钮直连 `dispatchAction`（**0 LLM、0 Token**），事实写入 `pendingForAgent`；语言输入走常驻 `director` Agent。 |
| **4. 四层 0 字隔离** | `plugin/index.mjs` `buildIsolatedContext()` | 非当前 3 个阶段设定、正常体力/现金、收起的手机、历史记忆库默认 **0 字隔离**。 |
| **5. 恒定前缀 + 借缓存裁尾** | `tavern.member('director')` + 路径 0 | 前缀永远锁死 8 工具；手动生成候选项复用正文缓存 + `ephemeral: true` 自动裁尾，0 污染。 |
| **6. 真全屏 UI + 阶段/隔离透视** | `plugin/client.js` | `position: fixed; inset: 0; z-index: 10001; width: 100vw; height: 100vh;` 全屏覆盖，右侧提供 `🎯 阶段` 与 `🧠 隔离` 透视面板。 |

## 打包与体验

1. 直接使用本目录已打包好的 [`同居女友-教学版.dshcard`](同居女友-教学版.dshcard)，或修改源码后重新打包：
   ```bash
   node examples/program-driven-game/build.mjs
   ```
2. 在 DSH Tavern 中导入该 `.dshcard`，重启一次 `dsh-tavern` 并刷新页面即可体验全屏界面。
3. 在右侧 **`🎯 阶段`** 观察硬/软任务与阶段解锁，在 **`🧠 隔离`** 核验每轮 0 字隔离项与末尾动态挂载的 `complete_stage_task`。
