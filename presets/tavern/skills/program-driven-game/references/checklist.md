# 程序主导型 AI 游戏交付验收清单

交付前必须逐条核对以下 10 项，任何一项未通过都不应宣称完成：

1. **命名三处对齐**：
   - `plugin/package.json` 的 `name` = `plugin/index.mjs` 导出的 `name` = `plugin/client.js` 的 `id`/`name` = `dsh.json` 中 `plugins[0].name`；
   - `card.json` 的 `extensions.dsh_tavern.gameMode` 必须严格等于 `"<插件名>:<玩法名>"`，且 `stage.enabled` 为 `false`。
2. **清单格式合法**：
   - `plugin/package.json` 包含 `exports`（`.` 和 `./client`）与 `dsh.client`（`platform: "web"`, `inject: ["dsh-tavern-plugin"]`）；
   - 打包脚本中调用 `pluginManifestProblem(pluginManifest)` 校验返回空。
3. **无语法错误**：
   - 运行 `node --check plugin/index.mjs`、`node --check plugin/client.js`、`node --check build.mjs` 全部退出码为 0。
4. **零 `gameId` 工具污染**：
   - 检查 `tavern.member` 的全部工具 `parameters`，没有任何工具要求模型传 `gameId`；均通过 `AsyncLocalStorage` 的 `getSlot()` 获取回合上下文。
5. **恒定前缀 + 开放双轨**：
   - `tavern.member('director')` 固定挂载 7 基础工具（`self_act` / `item_act` / `social_act` / `feel` / `recall` / `speak` / `plan_schedule`）+ `use_scene_tool` + `submit_choices`；
   - `self_act` / `item_act` / `social_act` 的 `action` 不写死 `enum`，未命中规则时走自由动作兜底。
6. **场景/阶段工具末尾挂载与跨场景拦截**：
   - `SCENE_TOOLS` 与当前阶段未完成的软任务汇报工具（`complete_stage_task`）仅在 `buildIsolatedContext()` 中拼入本轮 `context`；阶段推进或任务完成后旧工具立即消失；
   - `use_scene_tool` 执行前按 `getActiveDynamicTools(slot.state)` 校验，非当前场景/阶段的工具必须拒绝并返回错误。
7. **无事模块 0 字隔离**：
   - 非当前阶段设定、离场 NPC、其他场景、正常范围数值、收起的虚拟场景、历史记忆库在平时均不写入 `perceptionBlock`；调试时直接退出游戏查看 DSH 自带轨迹，不在游戏 UI 里堆砌调试页签。
8. **事实留存、状态与工具临时（0 LLM 按钮同步）**：
   - 所有确定性按钮发 `{ kind: 'ui-action', ... }`，不调用 `runTask` / `agent`；执行结果写入 `pendingForAgent`，在下一轮 `chat` 中拼入**持久化 `prompt`** 留存历史（时间/地点/阶段变化时一并写入 1 行极简锚点）并清空 `pendingForAgent`；
   - 当前阶段人设说明、异常体感、临时工具清单放末尾 `context`（阅后即焚，不进历史）。
9. **候选项借缓存裁尾巴**：
   - `{ kind: 'generate-choices' }` 调用 `tavern.runTask` 时带 `history: 'conversation'` 与 `ephemeral: true`，结果不写入 `state.history`。
10. **真全屏覆盖与 JSON 清洗、打包验证**：
    - `Lobby` 与 `GameView` 根容器使用 `position: fixed; inset: 0; z-index: 10001; width: 100vw; height: 100vh;` 完全覆盖整个页面（不露出底层酒馆与停止/回退按钮），并在游戏顶栏提供轻量的「退出」按钮；
    - `create`、`advance`、`project` 出口全部调用 `toCleanJson()`；
    - 实际运行 `node build.mjs` 生成 `.dshcard` 成功；若提醒用户在 DSH Tavern 中试玩，明确告知导入后需重启 `dsh-tavern` 并刷新页面。
