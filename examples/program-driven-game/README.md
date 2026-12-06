# 程序主导型 AI 游戏教学样板：《雨夜便利店》

> **一句话概括：`Program as Harness, LLM as Function`**  
> 程序负责全部确定性世界模拟与状态主权，LLM 退居幕后作为被程序调用的语义与演出函数。

本目录是配套内置 Skill `program-driven-game`（位于 [SKILL.md](../../presets/tavern/skills/program-driven-game/SKILL.md)）的最小完整教学项目。代码精简，但完整跑通了程序主导型 AI 游戏的全部核心特征。

## 核心特征与代码对照

| 核心特征 | 对应代码位置 | 说明 |
| :--- | :--- | :--- |
| **1. 唯一状态主权（程序模拟）** | `plugin/index.mjs` 第 1–2 区 | 时钟、精力衰减、现金、背包、1d100 真掷骰全由 JS 代码执行，不让 LLM 算任何数字。 |
| **2. 双通道对称输入** | `plugin/index.mjs` `advance()` 路径 A / B | 按钮直连 `dispatchAction`（**0 LLM、0 Token**），结果写入 `pendingForAgent`；语言输入走 Agent 调同一套函数。 |
| **3. 四层上下文隔离** | `plugin/index.mjs` `buildIsolatedContext()` | 离场 NPC、正常精力/现金、收起的手机、历史记忆库默认 **0 字隔离**，仅告急项翻译成 1 句人话体感。 |
| **4. 恒定前缀 + 末尾热插拔** | `tavern.member('director')` + `SCENE_TOOLS` | 固定前缀锁死 6 基础工具（开放双轨）+ `use_scene_tool` 壳 + `submit_choices`；场景工具（含虚拟场景 `phone`）挂在末尾 `context`，阅后即焚，100% 命中 Prompt Cache。 |
| **5. 借缓存 + 自动裁尾巴** | `advance()` 路径 0（`generate-choices`） | 复用 `director` 会话 + `ephemeral: true` + `submit_choices`，拿到候选项后自动裁尾，UI 与后续历史 0 残留。 |
| **6. 全屏 UI + 隔离透视** | `plugin/client.js` | `registerGameModeView({ presentation: 'page' })` 全屏接管；右侧 `🧠 隔离` 页签实时核验 0 字隔离项与实际 Prompt。 |

## 打包与体验

1. 直接使用本目录已打包好的 [`雨夜便利店-教学版.dshcard`](雨夜便利店-教学版.dshcard)，或修改源码后重新打包：
   ```bash
   node examples/program-driven-game/build.mjs
   ```
   默认生成 `examples/program-driven-game/雨夜便利店-教学版.dshcard`（也可传入自定义输出路径）。
2. 在 DSH Tavern 中导入该 `.dshcard`。
3. 重启 `dsh-tavern` 并刷新页面，新开一局即可体验全屏界面。
4. 切到右侧 **`🧠 隔离`** 页签，对比点击按钮（0 LLM）与发言（精简末尾注入）的上下文差异。

## 文件清单

- `plugin/package.json`：随卡插件清单（声明服务端与浏览器入口）
- `plugin/index.mjs`：5 段式程序引擎与隐藏演出 Agent
- `plugin/client.js`：全屏 React 游戏 UI 与隔离透视面板
- `build.mjs`：`.dshcard` 打包与校验脚本
