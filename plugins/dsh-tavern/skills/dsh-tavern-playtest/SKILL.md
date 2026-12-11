---
name: dsh-tavern-playtest
description: >-
  通过 dsh-tavern play 和 dsh-tavern card CLI 自动化测试 DSH Tavern：检查/复制/导入导出/删除人物卡、选卡开局、配置前后台模型与思考强度、发送输入、重新生成、回退轮次、读取正文以及检查前台/后台轨迹与模型请求。
  当用户提到“自动化测试游玩”“用 CLI 跑一局”“检查人物卡/删除人物卡”“测试人物卡/模型/思考强度”“抓前台轨迹/后台轨迹”“验证重生成/后台结算”时使用。
---

# DSH Tavern 自动化游玩测试（`dsh-tavern play`）

使用本机 `dsh-tavern play` 驱动正在运行的 DSH Tavern 服务，以隔离的测试会话（`test-<uuid>`）执行可重复、可断言的自动化游玩测试。所有操作不污染全局默认模型。

## 标准测试流程

### 1. 确认服务运行
```sh
dsh-tavern status
```
未运行时先启动服务（默认监听 `http://127.0.0.1:3081`）。`dsh-tavern play` 会自动读取 `~/.dsh-tavern/logs/tavern.pid.json` 和 `tavern.log` 中的 `token` 并完成鉴权；如需覆盖，可传 `--url`、`--token`、`--dsh-home`（或环境变量 `DSH_TAVERN_URL` / `DSH_TAVERN_TOKEN`）。

### 2. 检查与管理人物卡（`dsh-tavern card`）
```sh
dsh-tavern card list --json
dsh-tavern card show "<card>" --json                          # 摘要（描述、开场白、世界书/正则/脚本/MVU）
dsh-tavern card show "<card>" --field description --json      # 单字段（description/first_mes/system_prompt 等）
dsh-tavern card show "<card>" --full --json                   # 完整人物卡对象
dsh-tavern card worldbook "<card>" --json                     # 查看绑定世界书及条目
dsh-tavern card duplicate "<card>" --name "测试副本" --json    # 复制隔离测试副本
dsh-tavern card import ./card.json [--replace "<card>"] --json
dsh-tavern card export "<card>" --out ./backup.json --json
dsh-tavern card rename "<card>" "新名称" --json
dsh-tavern card delete "<card>" --yes --json                  # 必须带 --yes 确认
```

### 3. 发现游玩资源（按需）
```sh
dsh-tavern play cards --json
dsh-tavern play openings "<card>" --json
dsh-tavern play presets --json
dsh-tavern play scripts --json                                         # 列出可用剧本/素材（用于文风参考）
dsh-tavern play models --json
dsh-tavern play models --provider <provider> --model <model> --json   # 查看支持的思考强度档位
dsh-tavern play sessions [--all] --json
```

### 3. 选卡开局
```sh
dsh-tavern play new \
  --card "<file|path|name>" \
  --model "<provider>/<model>" \
  --reasoning <off|low|medium|high> \
  [--bg-model "<provider>/<model>" --bg-reasoning <lvl>] \
  [--opening <openingId>] \
  [--preset "<path|none>"] \
  [--user "<playerName>"] \
  --json
```
从返回 JSON 中保存 `sessionId`（格式为 `test-<uuid>`）。

### 4. 发送用户输入与重生成
```sh
# 发送单行输入并等待前后台全部完成
dsh-tavern play send "<sessionId>" "<玩家输入>" --wait-bg --timeout 180 --json

# 多行输入通过 --stdin 传入
printf '%s\n' "<多行输入>" | dsh-tavern play send "<sessionId>" --stdin --wait-bg --json

# 运行中调整模型、思考强度或预设
dsh-tavern play config "<sessionId>" --reasoning high --json
dsh-tavern play config "<sessionId>" --model "<provider>/<model>" --bg-default --preset none --json

# 重新生成最新一轮正文
dsh-tavern play regen "<sessionId>" --guidance "<改写要求>" [--fresh] --wait-bg --json

# 对最新一轮正文执行精修并查看修改对比 diff
dsh-tavern play polish "<sessionId>" [--polish-model "<provider>/<model>"] [--polish-reasoning <lvl>] [--guidance "<要求>"] --json

# 回退最新一轮（或指定轮次）
dsh-tavern play rollback "<sessionId>" [--turn <n>] --json
```

### 5. 读取正文、状态与前后台轨迹
```sh
# 正文（默认最新一轮；支持 --turn <n> / --all / --raw）
dsh-tavern play body "<sessionId>" --json

# 会话与后台状态
dsh-tavern play status "<sessionId>" --json

# 前后台轨迹（--scope fg|bg|all；加 --include-requests 含完整提示词与响应；加 --raw-events 含原始事件）
dsh-tavern play trace "<sessionId>" --scope all --include-requests --json

# 读取指定后台 Agent 的原生事件
dsh-tavern play trace "<sessionId>" --agent "<nativeSessionId>" --json

# 超时或异常时中断当前任务
dsh-tavern play cancel "<sessionId>" --json
```

### 6. 按配置文件一键跑自动化测试（`dsh-tavern play run`）
兼容 `testsets/*/scenario.yaml` 与 `testsets/examples/*.yaml` 格式，一局测试自动产出一份简洁 HTML 报告（含是否通过、每步产出正文与断言结果；可用 `--html <path>` 指定路径或 `--no-html` 关闭）。支持在顶层或单步配置 `preset`（按名称/文件名/路径匹配，沿用用户已有条目开关；`none` 禁用）以及 `systemAppendFile`（按文件名加载 `system附加指令`，依次在 YAML 同目录 / 当前目录 / `testsets/` 查找，隔离生效不改全局设置），支持 `play`/`say`/`config`/`regen`/`rollback`/`trace` 步骤与 `expect` 断言：
```sh
dsh-tavern play run my-case.yaml --check
dsh-tavern play run my-case.yaml
dsh-tavern play run my-case.yaml --model deepseek-official/deepseek-flash --reasoning high --preset "主预设.json" --system-append-file ./my-append.md
```

YAML 配置文件模板（写配置时直接参照以下字段）：
```yaml
name: 测试场景名称
model:
  provider: deepseek-official
  model: deepseek-flash
  reasoningEffort: low          # off / low / medium / high
preset: 第一人称预设.json        # 可选：文件名/名称/路径，或 none 禁用
styleReference: 母欲的衍生       # 可选：库内资源（完整路径 materials/xxx.txt、文件名或无扩展名书名；走召回选段；none 禁用；与 styleReferenceFile 互斥）
# styleReferenceFile: style.txt  # 可选：本地文风样本文件（整段注入；与 styleReference 不能同层并用）
styleReferenceInjection: after  # 可选：会话级注入位置 after（默认，与正式功能一致）/ before / last
polish:                         # 可选：none | auto | { mode, model, guidance, guidanceFile, timeoutMs }
  mode: auto
  model:
    provider: deepseek-official
    model: deepseek-flash
    reasoningEffort: high
  guidance: ""                  # 可选：精修附加指导（或改用 guidanceFile 指定本地文件，二者不可同时填写）
systemAppendFile: append.md     # 可选：system附加指令文件名，或 none 禁用
timeoutMs: 180000
waitBg: true
steps:
  - action: play
    sourceCard: 一间屋子-林微.json
    expect:
      state:
        - path: mode
          equals: story
  - action: say
    input: 玩家输入内容
    expect:
      minChars: 20
      contains: []
      notContains: ['<%']
      hasForegroundError: false
  - action: config
    model:
      reasoningEffort: high
  - action: regen
    guidance: 改写要求
  - action: polish              # 也可显式单步触发精修
    guidance: 润色对白语气
  - action: trace
    scope: all
```

## 关键 JSON 字段速查

| 命令 | 核心字段 |
| --- | --- |
| `new --json` | `sessionId`, `chatId`, `cardName`, `model`, `backgroundModel`, `mvuSkipped`, `requiresBrowser`, `opening` |
| `send` / `regen --json` | `turn`, `body`, `foregroundError`, `settleStatus`, `activity`, `waitedMs` |
| `body --json` | 单轮：`turn`, `role`, `text`, `rawText`；`--all`：`messages[]` |
| `trace --json` | `foreground.trace.turns[]`（`userInput`, `reasoning[]`, `toolCalls[]`, `outputs[]`, `usage`, `completed`）、`foreground.requests[]`、`background.runs[]`（`task`, `status`, `member`, `agentSessionId`, `error`）、`background.agents[]`（各后台 Agent 的 `trace`）、`background.requests[]`、`background.worldBookRecall` |

## 注意事项与最佳实践

- **始终加 `--json`**：便于用 `jq` 或脚本做精确字段断言；纯文本模式适合快速人工查看。
- **查后台轨迹前加 `--wait-bg`**：`send` / `regen` 默认只等前台完成；如果要立刻检查后台任务或连续发多轮，务必传 `--wait-bg`。
- **MVU 卡片**：`play new` 默认跳过 MVU 浏览器脚本运行时（`mvuSkipped: true`），MVU 卡可正常游玩正文且不报错、不输出 MVU 变量结算；仅当需要测试 MVU 严格拦截时加 `--strict-mvu`。
- **服务重启后重新开局**：`test-<uuid>` 依赖当前运行进程中的会话实例；如果中途重启了 `dsh-tavern`，请用 `play new` 开新局。
- **完整参数速查**：随时可运行 `dsh-tavern play --help`。
