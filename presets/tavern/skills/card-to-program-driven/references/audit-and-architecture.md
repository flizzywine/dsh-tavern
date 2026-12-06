# 原卡一键审计与架构迁移指南

本手册指导你用 **1 次脚本调用** 快速审计任意传统酒馆人物卡，并将其准确剥离重构为「程序主导型 AI 游戏」。

## 一、一键审计原卡脚本（1 步替代十几次逐条读取）

不要反复调用 `tavern_read_lorebook` 逐条翻看世界书。用 `pwsh` 执行下面这段纯 Node 命令（把 `cards/<文件名>.json` 替换为原卡路径），一次性拿到角色设定摘要与全部世界书目录：

```powershell
node --input-type=module -e '
import fs from "node:fs";
const raw = JSON.parse(fs.readFileSync("cards/__SOURCE_FILE__.json", "utf8"));
const d = raw.raw?.data || raw.data || raw;
console.log("=== CARD ===", d.name, "| tags:", (d.tags || []).join(","));
console.log("desc(400):", String(d.description || "").slice(0, 400).replace(/\s+/g, " "));
console.log("first_mes(300):", String(d.first_mes || "").slice(0, 300).replace(/\s+/g, " "));
console.log("extensions:", Object.keys(d.extensions || {}));
const entries = Object.values(d.character_book?.entries || {});
console.log("=== LOREBOOK (" + entries.length + " entries) ===");
entries.forEach((e, i) => {
  const len = String(e.content || "").length;
  const keys = (e.keys || e.key || []).slice(0, 4).join(",");
  console.log(`[${i}] ${e.comment || e.name || "(无标题)"} | len=${len} | en=${e.enabled !== false} | const=${!!e.constant} | keys=${keys}`);
});
'
```

拿到目录后，如需精读某 2–3 条核心规则或「叙事指导」条目，再用一条 Node 命令按索引一次性打印它们即可（不要逐条调工具）。

## 二、四象限剥离标准

### 1. 必须下沉到纯程序（0 Token）的内容

只要满足「有明确规则、有数值计算、有条件解锁、有状态持久记录」之一，绝不交给 LLM 算：

| 原卡常见模式 | 传统做法的痛点 | 程序接管方式 |
| :--- | :--- | :--- |
| `[mvu_update]` / 变量更新规则 / 状态栏格式要求 | 每轮吃掉数千 Token，模型还经常算错数、漏更新 | 改为 `dispatchAction` + `onTick` 纯函数结算，模型完全不碰算账 |
| 按阶段/时间/地点划分的庞大世界书（几十到上百条） | 关键词误触发或常驻塞爆上下文 | 提炼为 `CATALOG` 静态数组/字典，程序按精确条件只注入当前生效的 1–2 条 |
| 随机事件表 / 周期事件 / 危机倒计时 | 模型容易遗忘倒计时或反复触发同一事件 | `triggeredEvents` 去重表 + 倒计时计数器，到点自动结算与告警 |
| 数值上限 / 阶段晋升门槛 / 冷却防刷 | 模型容易顺着玩家话术一步登天或无限刷数值 | `STAGES` 阶段上限锁死 + 动作冷却表 + 阶段里程碑（硬变量自动判 + 软剧情达门槛才给工具） |
| 多角色/多区域信息边界 | 模型容易“上帝视角”剧透角色不该知道的信息 | 在 `injectPrompt` 中按「是否在场 / 是否解锁 / 是否到达当前时间线」严格裁剪 |

### 2. 必须保留为 LLM 灵魂的内容

把原卡中最出彩的**文风质感、人物活人感、世界观细节与叙事禁令**提炼进 `DIRECTOR_SYSTEM`（控制在 12–20 行）：
- 保留原卡强调的叙事克制与具象描写要求（如禁止说教科普、用场景细节与人物动作体现状态变化、遵循动态因果推演）。
- **输出形态约束**：直接输出 80–220 字自然叙事正文与对话，**不输出状态栏表格、不输出变量 JSON、不调用任何“说话”工具**。

### 3. 双向同步的极简协议

1. **程序 → LLM（差分注入 `buildPromptDiff`）**：
   - 每个子系统实现 `injectPrompt(state)` 并计算轻量签名 `sig`。
   - 仅当 `sig !== state.injectedSnapshots[sub.id]` 时，才把该子系统块拼进本轮 `prompt`；无变化时 **0 Token 注入**。
   - 所有 0 Token UI 操作摘要暂存在 `state.pendingForAgent`（最多保留最近 5 条），下次触发 LLM 时一次性带入并清空。
2. **LLM → 程序（强类型工具写回）**：
   - 只暴露 **2–5 个**对话中真正会改变世界硬状态的常驻工具，所有数值参数必须做 `clamp` 夹紧。
   - 软剧情里程碑、一次性场景事件统一挂载在 `use_scene_tool({ tool, params })` 下；**未达门槛时不注入也不允许调用**。

### 4. 何时触发 LLM 反应？

- **0 Token 静默结算（`usedAi: false`）**：常规整理、高频小额交易、无重大事件的普通周期推进、被规则拦截的操作。结果只写入历史记录与 `pendingForAgent`。
- **即时触发 LLM 演出（`usedAi: true`）**：玩家输入自由对话、附带谈判/互动台词，或执行了具有剧情重量的里程碑动作（初次解锁关键节点、阶段跃迁、重大危机/历史事件爆发）。
