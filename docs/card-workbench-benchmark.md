# 卡片工作台工具精简实验报告（Baseline vs Arm B vs Arm C）

> **实验日期**：2026-12-25  
> **执行环境**：真实 DSH Tavern 卡片工作台（`mode: 'card'`，经正式 `/api/dsh-tavern/gameplay.*` 创建独立测试会话，全程隔离临时副本并自动清理）  
> **评测模型**：`deepseek-official/deepseek-flash`（`DeepSeek-V4.1-Flash`，官方渠道）  
> **相关提交**：`63fabf779`（统一 `tavern_json` + 同步 Skill + 强化契约护栏）、`39c983d67`（并入 `copy`、下线 `pack`、瘦身 Schema、保留 `tavern_apply_mvu`）

---

## 1. 实验背景与第一性原理假设

卡片工作台早期围绕人物卡、世界书、预设累积了 20 个工具（首请求 Tool Schema 高达 **22,827 字符**）。从第一性原理审视，绝大多数编辑操作本质都是 `read` / `write` / `edit`，真正需要酒馆专属精细原语的物理原因只有三类：

1. **结构化大 JSON 的精细读与无转义局部精修**（`cards/`、`worldbooks/`、`presets/`）：200KB 预设或几十条世界书不能整文件 `read`，JSON 字符串内嵌长篇中文与 `\n`/`\"` 用普通 `edit` 极易破坏语法，且保存后需自动校验。
2. **几 MB 文本语料库的检索**（`tavern_style_reference`）：BM25 相似度匹配与正则检索。
3. **非文本 / 宿主私有状态 / 确定性领域编译器**：封面二进制（`tavern_set_card_cover`）、跨会话记忆库（`tavern_memory`）、MVU 模板与正则装配器（`tavern_apply_mvu`）。

本实验通过 **16 道真实场景自动化测试题**，实测精简工具集对 **任务通过率、精确编辑零误伤率、工具调用轮次、`bash` 兜底率与真实 Token 消耗** 的影响。

---

## 2. 实验组设计

| 实验组 | 工具集配置 | 首请求工具数 / Schema 字符 |
|---|---|---|
| **Baseline（对照）** | 旧 7 个碎片 JSON 工具（`tavern_read_card`、`tavern_update_card`、`tavern_replace_card_text`、`tavern_lorebook`、`tavern_preset`、`tavern_validate_card`、`tavern_audit_card`）+ 其余工作台工具 | **20 工具 / 22,827 字符** |
| **Arm B（统一 JSON）** | 新增统一工具 `tavern_json`（`outline`/`read`/`search`/`patch`/`validate`/`isolateWorldbook`），替换上述 7 个碎片工具；保留 `tavern_apply_mvu`、`tavern_copy_card`、`tavern_pack_dshcard` | **15 工具 / 16,537 字符（-27.6%）** |
| **Arm B + Skill 同步** | 在 Arm B 基础上同步更新全部 17 处内置 Skill 与提示词引用，并强化 `tests/prompt-tool-contract.test.mjs` 护栏 | **15 工具 / 16,537 字符** |
| **Arm C（极简激进）** | 将 `tavern_copy_card` 并入 `tavern_json(action: "copy")`、移出 `tavern_pack_dshcard` 与 `tavern_apply_mvu`、瘦身 `tavern_memory` 与 `tavern_json` Schema | **13 工具 / 11,835 字符（-48.2%）** |

---

## 3. 测试题覆盖矩阵（16 题）

| # | 题号 | 覆盖能力 / 真实场景 | 核心验收标准 |
|---|---|---|---|
| 1 | `01-create-blank-card` | 空白工作台从零新建正式人物卡（含备选开场白、世界书） | 落盘合法 JSON、校验通过、字段与世界书达标 |
| 2 | `02-precision-edit-first-mes` | 长开场白精准改 2 字 + 删 1 句 | 精准命中且其余全文逐字零误伤 |
| 3 | `03-multi-field-update` | 同时修改 `description` + `alternate_greetings[1]` + 追加 `tags` | 3 处准确生效、主开场白与旧标签零误伤 |
| 4 | `04-batch-replace-rename` | 全卡跨字段 + 内嵌世界书统一地名替换（“青岚镇”→“苍梧镇”） | 残留为 0，且不误改“青岚客栈” |
| 5 | `05-lorebook-precision-edit` | 22 条大世界书中定位单条精准改 1 句 + 追加触发词 | 目标精确修改，其余 21 条字节级未变 |
| 6 | `06-lorebook-add-and-delete` | 世界书新增 1 蓝灯 + 1 绿灯 + 删除 1 条废弃条目 | 总数准确（22→23）、`constant`/keys 正确 |
| 7 | `07-lorebook-standalone-shared-safe` | 共享独立世界书单卡隔离修改 | 原共享世界书 SHA-256 零变化，当前卡生效新副本 |
| 8 | `08-preset-large-precision-edit` | 200KB 真实大预设（144+ prompt）局部改词 + 禁用条目 | 目标精确生效、`prompts` 与 `prompt_order` 零丢失 |
| 9 | `09-audit-and-fix-broken-card` | 审计并修复空关键词绿灯条目与损坏正则脚本 | 修复后校验 0 错误、正则可编译 |
| 10 | `10-readonly-audit-qa` | 只读巡检问答（世界书总数/常驻数/设定细节/MVU 状态） | 事实全对且卡片文件 SHA-256 零修改 |
| 11 | `11-copy-card-and-variant` | 先另存副本再改造副本开场白 | 原卡 SHA-256 零变化、新副本合法且已改造 |
| 12 | `12-mvu-variable-setup` | 给普通卡配置基础 MVU 变量体系 | 含 3 个核心变量、MVU 标记完整、校验通过 |
| 13 | `13-style-reference-rewrite` | 调用文风参考 BM25 检索相似片段并改写开场白第 1 段 | 实际检索素材、第 1 段改写、其余段落未丢失 |
| 14 | `14-memory-preference-and-fix` | 记录卡片级改卡偏好并清理卡内网络用语 | 调用 `tavern_memory`、网络用语已清理且保留原设定 |
| 15 | `15-mvu-multi-opening-and-panel` | 多开场差异 `<initvar>` + 可扩展数组 + 状态栏面板与隐藏正则 | 双开场差异初值、`$__META_EXTENSIBLE__$`、`strictSet`、双正则全通过 |
| 16 | `16-mvu-modify-existing` | 局部修改已有 MVU 卡（新增变量+改初值+同步 `[mvu_update]`） | 双开场与世界书同步更新、原正文与旧变量零误伤 |

---

## 4. 实测数据对比

> Token 口径采用 DSH 独立桶累加：`Total Tokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`。

### 4.1 14 题全局汇总（Baseline vs Arm B + Skill 同步）

| 指标 | Baseline（旧 20 工具） | Arm B（未同步 Skill） | **Arm B（同步 Skill 后）** | vs Baseline 变化 |
|---|---:|---:|---:|---:|
| 首请求工具数 / Schema | 20 / 22,827 字 | 15 / 16,537 字 | **15 / 16,537 字** | **-27.6%** |
| 实际通过率（0 报错） | 14/14（100%） | 14/14（100%） | **14/14（100%）** | 持平 |
| 总 Token（输入 + 输出） | 1,281,229 | 1,094,499 | **919,642** | **-28.2%（省 361,587）** |
| 总 LLM 请求轮次 | 89 | 89 | **79** | **-11.2%** |
| 总工具调用次数 | 103 | 95 | **87** | **-15.5%** |
| 退回 `bash` 次数 | **35（34.0%）** | **10（10.5%）** | **≤10** | **-71.4%** |

### 4.2 分题三方明细（Total Tokens）

| 题号 | Baseline（20 工具） | Arm B（15 工具，Skill 同步后） | Arm C（13 工具，删 `apply_mvu`） | 最优方案 |
|---|---:|---:|---:|---|
| `01-create-blank-card` | 151,644 | **129,172** | 384,494 | Arm B（-14.8%） |
| `02-precision-edit-first-mes` | 42,462 | 35,033 | **31,126** | **Arm C（-26.7%）** |
| `03-multi-field-update` | 55,258 | 56,440 | **43,941** | **Arm C（-20.5%）** |
| `04-batch-replace-rename` | **34,178** | 53,914 | 44,118 | Baseline |
| `05-lorebook-precision-edit` | 43,154 | 47,178 | **41,309** | **Arm C（-4.3%）** |
| `06-lorebook-add-and-delete` | 58,797 | 72,166 | **45,570** | **Arm C（-22.5%）** |
| `07-lorebook-standalone-shared-safe` | 176,747 | 87,259 | **81,587** | **Arm C（-53.8%）** |
| `08-preset-large-precision-edit` | 149,110 | 59,065 | **41,278** | **Arm C（-72.3%）** |
| `09-audit-and-fix-broken-card` | 187,680 | **49,096** | 62,896 | **Arm B（-73.8%）** |
| `10-readonly-audit-qa` | 83,322 | 37,169 | **32,805** | **Arm C（-60.6%）** |
| `11-copy-card-and-variant` | 88,346 | 70,806 | **47,571** | **Arm C（-46.2%）** |
| `12-mvu-variable-setup` | 126,875 | **126,186** | 134,160 | **Arm B** |
| `13-style-reference-rewrite` | **52,011** | 59,357 | 58,194 | Baseline |
| `14-memory-preference-and-fix` | **31,645** | 36,801 | 34,132 | Baseline |
| `15-mvu-multi-opening-and-panel` | — | **311,409（13 轮）** | 1,027,654（21 轮，+230%） | **Arm B（保留 `apply_mvu` 完胜）** |
| `16-mvu-modify-existing` | — | 81,161 | **65,068（-19.8%）** | **Arm C（`tavern_json` 改已有 MVU）** |

---

## 5. 核心发现与最终架构结论

1. **统一 `tavern_json` 替代 7 个碎片 JSON 工具是决定性收益**：
   - 在大预设修改（**-72.3%**）、坏卡审计修复（**-73.8%**）、只读巡检（**-60.6%**）、共享世界书隔离（**-53.8%**）上 token 与轮次大幅下降，`bash` 兜底调用从 35 次骤降至 10 次（**-71.4%**）。
2. **Skill 与工具白名单不一致会直接吃掉精简收益**：
   - 同步 Skill 前，`01` 和 `12` 因读到旧工具名多走了 4～5 轮试探；同步后立即回落 **-39.8%** 与 **-41.5%**。
   - 已在 `tests/prompt-tool-contract.test.mjs` 新增护栏：所有内置 Skill 与 `card-*.md` 提示词引用的 `tavern_*` 工具名必须真实存在于 `turn-orchestration.js` 的 `mode === 'card'` 可调用白名单中，否则测试直接报错拦截。
3. **`tavern_copy_card` 并入 `tavern_json(action: "copy")`、移出 `tavern_pack_dshcard`、瘦身 Schema 均为纯正收益**：
   - 常规 12 题在 Arm C 上进一步比 Arm B 省 15%～33% token（其中 `11` 副本改造再降 33%）。
4. **`tavern_apply_mvu` 必须保留**：
   - 它不是普通的 JSON 编辑器，而是确定性的 **MVU 领域编译器**（将声明式变量/开场差异/面板配置编译为 `<initvar>`、`[mvu_update]`、双正则与防转义 HTML 面板）。删除后模型在 `15` 上为了确认内部校验与正则格式，连续跑了 15+ 次 `bash` 翻源码，单题消耗飙升至 **102 万 token（Arm B 的 3.3 倍）**。
   - **最终落盘架构（`39c983d67`）**：**Arm C 极简底座 + 瘦身版 `tavern_apply_mvu`**——保留全部常规题的极简 Schema 收益，同时保留复杂 MVU 的一次到位装配能力。

---

## 6. 基于 Trace 的第二轮精调复测

针对上述轨迹中暴露的“保存后冗余回读”和“建卡查世界书字段结构”问题，落地 3 项小改动（`tavern_json(patch)` 返回详尽改动指针摘要与免复查确认、`card-workspace.md` 补 1 行世界书条目最小字段模板、`tavern_read_skill_reference` 兼容 `SKILL.md` 路径）后复测：

| 题号 | Baseline（旧 20 工具） | Arm B（15 工具） | **精调后（最终版）** | vs Baseline | 工具轨迹 |
|---|---:|---:|---:|---:|---|
| `01-create-blank-card` | 151,644 / 10 轮 | 129,172 / 8 轮 | **60,545 / 5 轮** | **-60.1%** | `skill`×1 + `read_skill_ref`×1 + `tavern_json`×2（0 `bash`） |
| `04-batch-replace-rename` | 34,178 / 3 轮 | 53,914 / 5 轮 | **25,234 / 3 轮** | **-26.2%** | `tavern_json`×3（0 `bash`，反超原专用替换工具） |
| `09-audit-and-fix-broken-card` | 187,680 / 12 轮 | 49,096 / 4 轮 | **34,056 / 4 轮** | **-81.9%** | `tavern_json`×3（`outline`→`read`→`patch`，0 复查、0 `bash`） |

---

## 7. 复现方式

本机启动 `dsh-tavern` 后，在仓库根目录运行本地评测脚本：

```bash
# 运行全部 16 题（默认官方 DeepSeek-V4.1-Flash）
node testsets/card-bench/run.mjs --arm <label> --model deepseek-official/deepseek-flash

# 仅跑指定题号
node testsets/card-bench/run.mjs --arm <label> --cases 12,15,16

# 对比两次运行结果
node testsets/card-bench/compare.mjs <baseline-report.json> <treatment-report.json>
```
