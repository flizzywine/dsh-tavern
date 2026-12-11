# CLI 自动化游玩测试指南（`dsh-tavern play`）

`dsh-tavern play` 面向自动化测试脚本与外部 Agent，通过连接运行中的 DSH Tavern 服务，以隔离的测试会话（`test-<uuid>`）驱动完整的游玩闭环：选卡开局、配置前后台模型与思考强度、发送玩家输入、重新生成、读取正文以及抓取前后台执行轨迹。

> 正式使用文档可同步至 [GitHub Wiki](https://github.com/flizzywine/dsh-tavern/wiki)；CLI 内置速查可通过 `dsh-tavern help play` 或 `dsh-tavern play --help` 查看。

## 前置条件与连接方式

1. 确保本机酒馆服务处于运行状态：
   ```bash
   dsh-tavern start
   dsh-tavern status
   ```
2. 默认情况下，`dsh-tavern play` 会自动读取 `~/.dsh-tavern/logs/tavern.pid.json` 和 `tavern.log`，自动发现服务地址与访问 `token` 并完成 Cookie 鉴权。
3. 如需连接非默认目录或指定地址，可使用通用连接选项或环境变量：
   - `--url <http://host:port>`（或环境变量 `DSH_TAVERN_URL`）
   - `--token <token>`（或环境变量 `DSH_TAVERN_TOKEN`）
   - `--dsh-home <dir>`（默认 `~/.dsh-tavern`）
   - `--json`：所有子命令均支持输出结构化 JSON，便于脚本解析。

## 隔离性与 MVU 卡片说明

- **模型隔离**：`play new` 创建的 `test-<uuid>` 会话拥有独立的前台模型与思考强度配置，不会修改用户在酒馆界面中的全局默认模型；每次 `send` 和 `regen` 都会自动重新应用该测试会话的模型设置。
- **MVU 卡片兼容**：纯服务端 API 无法运行浏览器端 MVU 脚本运行时。`play new` 默认开启 `skipBrowserScripts`，会自动关闭该测试会话的 MVU 开关，使 MVU 卡可以正常开局、续写和重生成正文且不报错（不输出 MVU 变量结算）。如需严格拦截 MVU 卡，可在 `play new` 时加 `--strict-mvu`。

## 子命令一览

### 1. 查询资源：人物卡、开场白、预设与模型

```bash
# 列出可用人物卡（文件名 / 角色名 / 路径）
dsh-tavern play cards --json

# 查看某张人物卡的可选开场白（支持文件名、cards/... 路径或角色名）
dsh-tavern play openings "旅店.json" --json

# 列出可用运行时预设
dsh-tavern play presets --json

# 列出可用模型；指定具体模型或加 --reasoning 可查看支持的思考强度档位
dsh-tavern play models --json
dsh-tavern play models --provider deepseek-official --model deepseek-flash --json
```

### 2. 选卡开局（`new`）

```bash
dsh-tavern play new \
  --card "旅店.json" \
  --model deepseek-official/deepseek-flash \
  --reasoning medium \
  --bg-model deepseek-official/deepseek-flash \
  --bg-reasoning low \
  --opening <openingId> \
  --preset "presets/主预设.json" \
  --user "旅人" \
  --json
```

常用选项：
- `--card <file|path|name>`：人物卡文件名、路径或名称（必填，除非 `--mode card`）。
- `--provider <p> --model <m>` 或 `--model <provider>/<model>`：前台模型（省略时自动选取默认可用模型）。
- `--reasoning <lvl>`：前台思考强度（如 `off`、`low`、`medium`、`high`，视模型支持而定）。
- `--bg-provider <p> --bg-model <m>` / `--bg-model <provider>/<model>` / `--bg-reasoning <lvl>`：单独配置本局后台模型与思考强度；`--bg-default` 跟随全局默认。
- `--opening <id>`：指定开场白 ID。
- `--preset <path|none>`：指定运行时预设；传 `none` 或空字符串禁用预设。
- `--user <name>`：指定玩家名（省略时沿用默认玩家名）。
- `--strict-mvu`：禁用默认的 MVU 跳过行为，遇到需要浏览器脚本的卡时报错拦截。

### 3. 运行中调整配置（`config`）

```bash
# 查看当前会话配置
dsh-tavern play config <sessionId> --json

# 仅调整思考强度（自动保留当前前台 provider/model）
dsh-tavern play config <sessionId> --reasoning high --json

# 切换前台模型、后台模型或预设
dsh-tavern play config <sessionId> \
  --model anthropic/claude-haiku-4-5 \
  --reasoning off \
  --bg-default \
  --preset none \
  --json
```

### 4. 发送用户输入（`send`）与重新生成（`regen`）

```bash
# 发送用户输入，默认等待前台生成完成并输出正文
dsh-tavern play send <sessionId> "推开酒馆的木门，环顾四周" --json

# 同时等待后台结算完成后返回（适合紧接着查后台轨迹）
dsh-tavern play send <sessionId> "点一杯麦酒" --wait-bg --timeout 240 --json

# 多行输入可通过 --stdin 传入
cat prompt.txt | dsh-tavern play send <sessionId> --stdin --wait-bg --json

# 重新生成最新一轮正文（可选改写指引 --guidance 与全新采样 --fresh）
dsh-tavern play regen <sessionId> --guidance "放慢节奏，增加环境细节" --fresh --wait-bg --json
```

等待控制选项（`send` 与 `regen` 共用）：
- `--wait`（默认）/ `--no-wait`：是否阻塞等待本轮前台完成。
- `--wait-bg`：前台完成后继续等待后台任务（世界书过滤、状态结算等）全部空闲。
- `--timeout <sec>`：超时秒数（默认 `180`）。
- `--poll-ms <ms>`：轮询间隔毫秒数（默认 `500`）。

### 5. 读取正文（`body`）、状态（`status`）与中断（`cancel`）

```bash
# 获取最新一轮助手正文（纯文本模式直接打印正文，便于管道处理）
dsh-tavern play body <sessionId>

# 获取指定轮次 / 全部轮次 / 原始文本（未经展示投影）
dsh-tavern play body <sessionId> --turn 2 --json
dsh-tavern play body <sessionId> --all --json
dsh-tavern play body <sessionId> --raw --json

# 查看会话状态（轮次、模型、前台错误、后台活跃任务）
dsh-tavern play status <sessionId> --json

# 中断当前进行中的前台生成与后台任务
dsh-tavern play cancel <sessionId> --json
```

### 6. 读取前台轨迹与后台轨迹（`trace`）

```bash
# 同时获取前后台轨迹（结构化事件 + 请求摘要）
dsh-tavern play trace <sessionId> --scope all --json

# 仅获取前台轨迹，并包含完整模型请求/响应留证
dsh-tavern play trace <sessionId> --scope fg --include-requests --json

# 仅获取后台轨迹（含后台任务树、各后台 Agent 原生事件、世界书召回日志）
dsh-tavern play trace <sessionId> --scope bg --turn 2 --include-requests --json

# 直接查看某个后台 Agent 的原生事件流（含原始事件）
dsh-tavern play trace <sessionId> --agent <nativeSessionId> --raw-events --json
```

`trace --json` 关键字段说明：
- `foreground.trace.turns[]`：按轮次整理的原生轨迹，包含 `userInput`、`reasoning[]`（思考过程）、`toolCalls[]`（含 `name`、`arguments`、`result`、`isError`）、`outputs[]`、`completed`、`usage`。
- `foreground.requests[]`：前台模型请求记录（默认摘要，加 `--include-requests` 返回完整 `request`/`response`）。
- `background.runs[]` 与 `background.turns[]`：后台任务运行记录与按轮次组织的任务树，每条 `run` 包含 `task`、`status`、`member`、`agentSessionId`、`error`。
- `background.agents[]`：每个后台 Agent（`nativeSessionId`）对应的结构化原生轨迹（与前台同构，可直接查看后台 Agent 的思考与工具调用）。
- `background.requests[]`：后台模型请求记录。
- `background.worldBookRecall`：世界书召回日志。

## 端到端自动化脚本示例

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. 开局
SID=$(dsh-tavern play new \
  --card "旅店.json" \
  --model deepseek-official/deepseek-flash \
  --reasoning medium \
  --json | jq -r '.sessionId')

echo "Session: $SID"

# 2. 发送首轮输入并等待前后台全部完成
dsh-tavern play send "$SID" "我推开木门走进去，向老板打招呼。" --wait-bg --json > turn1.json
jq -r '.body' turn1.json

# 3. 调高思考强度后重新生成
dsh-tavern play config "$SID" --reasoning high --json >/dev/null
dsh-tavern play regen "$SID" --guidance "加入更多人物神态描写" --wait-bg --json > turn1_regen.json

# 4. 导出完整前后台轨迹供断言分析
dsh-tavern play trace "$SID" --scope all --include-requests --json > trace.json
```
