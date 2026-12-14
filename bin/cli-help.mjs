import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { adaptedDshVersion, minimumNodeVersion } from './dsh-compatibility.mjs'

const PACKAGE_FILE = fileURLToPath(new URL('../package.json', import.meta.url))
export const WIKI_URL = 'https://github.com/flizzywine/dsh-tavern/wiki'
export const HOST_VALUES = ['cli', 'desktop', 'next', 'android']

// 帮助文本只描述命令行本身，不读取安装环境，未安装依赖时也能单独测试。
export const COMMANDS = [
  {
    name: 'install',
    group: '安装与更新',
    summary: '安装酒馆，或切换已安装的酒馆宿主',
    usage: ['dsh-tavern install [--host cli|desktop|next|android]'],
    body: [
      '安装酒馆，或把已安装的酒馆切换为指定宿主。',
      '',
      '宿主：',
      `  cli       命令行版：自带独立 DSH 运行时，需要 Node.js ${minimumNodeVersion(adaptedDshVersion)}+ 与`,
      '            pnpm，默认安装到 ~/.dsh-tavern',
      '  desktop   官方 DeepSeek Harness 桌面版：安装后由桌面宿主启动',
      '  next      DSH NEXT：由应用管理安装、启动与切换；更新源码后重新运行',
      '            dsh-tavern install --host next',
      '  android   Android 应用内安装',
      '',
      '省略 --host 时优先使用 DSH_TAVERN_RUNTIME_HOST、DSH_TAVERN_HOST，',
      '其次沿用现有安装的宿主，默认使用 cli。',
      '重复安装会保留人物卡、会话和设置。安装过程较慢，请保持终端运行。',
    ],
  },
  {
    name: 'update',
    group: '安装与更新',
    summary: '检查并更新到最新版本',
    usage: ['dsh-tavern update'],
    body: [
      '检查并更新酒馆到最新版本；更新会保留人物卡、会话和设置。',
      '桌面版由宿主应用负责更新流程，更新完成后会重新打开应用。',
      '通常由安装脚本或应用内「检查更新」触发，一般不需要手动执行。',
    ],
  },
  {
    name: 'start',
    group: '运行',
    summary: '启动酒馆，并显示访问地址',
    usage: ['dsh-tavern start'],
    body: [
      '启动酒馆并显示访问地址；首次启动或更新后较慢，',
      '默认最多等待 120 秒（DSH_TAVERN_START_TIMEOUT）。',
      '服务已在运行时只确认状态，不重复启动。',
    ],
  },
  {
    name: 'stop',
    group: '运行',
    summary: '停止酒馆',
    usage: ['dsh-tavern stop'],
    body: [
      '停止由 dsh-tavern 启动的酒馆服务。',
      '端口被其它程序占用时不会结束该进程。',
    ],
  },
  {
    name: 'restart',
    group: '运行',
    summary: '重启酒馆',
    usage: ['dsh-tavern restart'],
    body: [
      '停止后重新启动酒馆，用于更新完成或页面无法连接时；数据与设置保留。',
    ],
  },
  {
    name: 'status',
    group: '运行',
    summary: '查看运行状态和访问地址',
    usage: ['dsh-tavern status'],
    body: [
      '查看酒馆是否在运行；运行时显示 PID 和访问地址。',
      '不带任何命令时默认执行本命令。',
    ],
  },
  {
    name: 'open',
    group: '运行',
    summary: '在浏览器中打开酒馆',
    usage: ['dsh-tavern open'],
    body: [
      '在默认浏览器中打开正在运行的酒馆。',
      '服务未运行或未就绪时，会提示先运行 dsh-tavern start。',
    ],
  },
  {
    name: 'window',
    group: '运行',
    summary: '用独立应用窗口打开（仅桌面版）',
    usage: ['dsh-tavern window'],
    body: [
      '用独立应用窗口打开酒馆，仅供桌面版快捷方式使用；',
      '命令行版请用 dsh-tavern open。',
    ],
  },
  {
    name: 'play',
    group: '运行',
    summary: '通过 CLI 自动化游玩测试（选卡开局、配置模型、发送、重生成、读取正文与轨迹）',
    usage: [
      'dsh-tavern play cards [--json]',
      'dsh-tavern play openings <card> [--json]',
      'dsh-tavern play presets [--json]',
      'dsh-tavern play scripts [--json]',
      'dsh-tavern play models [--provider <p>] [--model <m>] [--reasoning] [--json]',
      'dsh-tavern play sessions [--all] [--json]',
      'dsh-tavern play new --card <file|name> [--provider <p> --model <m>] [--reasoning <lvl>]',
      '                    [--bg-provider <p> --bg-model <m>] [--bg-reasoning <lvl>]',
      '                    [--opening <id>] [--preset <path|name|none>] [--style-reference <path|file|name|none>]',
      '                    [--style-reference-file <file|none>] [--polish-model <p/m>] [--polish-reasoning <lvl>]',
      '                    [--system-append-file <file>] [--user <name>] [--mode story|card] [--strict-mvu] [--json]',
      'dsh-tavern play config <sessionId> [--provider <p> --model <m>] [--reasoning <lvl>]',
      '                       [--bg-provider <p> --bg-model <m>] [--bg-reasoning <lvl>] [--bg-default]',
      '                       [--preset <path|name|none>] [--style-reference <path|file|name|none>]',
      '                       [--style-reference-file <file|none>] [--polish-model <p/m>] [--system-append-file <file>] [--user <name>] [--json]',
      'dsh-tavern play send <sessionId> [text] [--text <text>] [--stdin]',
      '                     [--wait|--no-wait] [--wait-bg] [--timeout <sec>] [--json]',
      'dsh-tavern play regen <sessionId> [--guidance <text>] [--fresh]',
      '                      [--wait|--no-wait] [--wait-bg] [--timeout <sec>] [--json]',
      'dsh-tavern play polish <sessionId> [--guidance <text>] [--polish-model <p/m>] [--polish-reasoning <lvl>] [--json]',
      'dsh-tavern play rollback <sessionId> [--turn <n>] [--json]',
      'dsh-tavern play body <sessionId> [--turn <n>|--all] [--raw] [--json]',
      'dsh-tavern play vars <sessionId> [--turn <n>] [--diff] [--raw] [--json]',
      'dsh-tavern play trace <sessionId> [--scope fg|bg|all] [--turn <n>] [--agent <id>]',
      '                      [--include-requests] [--raw-events] [--json]',
      'dsh-tavern play status <sessionId> [--json]',
      'dsh-tavern play cancel <sessionId> [--json]',
      'dsh-tavern play replay <chatId> [--turn <N>] [--title <自定义标题>] [--cleanup] [--timeout <sec>] [--json]',
      'dsh-tavern play run <scenario.yaml|json|dir> [--check] [--model <p/m>] [--reasoning <lvl>]',
      '                    [--preset <path|name|none>] [--style-reference <path|file|name|none>]',
      '                    [--style-reference-file <file|none>] [--style-reference-injection <after|before|last>]',
      '                    [--polish|--no-polish] [--polish-model <p/m>] [--polish-reasoning <lvl>]',
      '                    [--polish-guidance <text>] [--polish-guidance-file <file|none>]',
      '                    [--system-append-file <file>] [--strict-mvu] [--include-requests]',
      '                    [--out <report.json>] [--html <report.html>|--no-html] [--json]',
    ],
    body: [
      '连接正在运行的 DSH Tavern 服务，以隔离测试会话（test-<uuid>）驱动完整游玩流程，',
      '不修改全局默认模型，适合自动化测试脚本与 Agent 调用。',
      '',
      '子命令：',
      '  cards      列出人物卡（文件名、名称、路径）。',
      '  openings   查看指定人物卡的可选开场白列表。',
      '  presets    列出可用运行时预设。',
      '  scripts    列出可用剧本/素材（用于 --style-reference 文风参考）。',
      '  models     列出可用模型；指定 --provider/--model 或 --reasoning 可查看思考强度档位。',
      '  sessions   列出当前服务中的测试会话（加 --all 查看全部会话）。',
      '  new        选卡开局并配置前后台模型、思考强度、开场白与预设；默认跳过 MVU 浏览器脚本',
      '             （MVU 卡可正常游玩正文且不报错，加 --strict-mvu 可恢复严格拦截）。',
      '  config     查看或修改会话的前后台模型、思考强度、预设与玩家名（--bg-default 恢复默认后台模型）。',
      '  send       发送用户输入（支持位置参数、--text 或 --stdin）；默认等待前台生成完成，',
      '             加 --wait-bg 同时等待后台结算完成，加 --no-wait 立即返回。',
      '  regen      重新生成最新一轮正文（支持 --guidance 改写指引与 --fresh 全新采样）。',
      '  polish     对最新一轮正文执行精修并输出逐处修改对比（支持 --polish-model 指定精修模型）。',
      '  rollback   回退最新一轮（或通过 --turn <n> 回退到指定轮次）。',
      '  body       获取最新一轮正文；加 --turn <n> 指定轮次，--all 获取全部，--raw 获取原始文本。',
      '  vars       读取指定轮次（默认最新）的 MVU 变量快照；加 --diff 输出相对上一轮的变更差异。',
      '  trace      获取前后台轨迹：--scope fg|bg|all，--turn <n> 按轮次过滤，--agent <id> 查指定后台 Agent，',
      '             --include-requests 包含完整模型请求体，--raw-events 包含原始原生事件流。',
      '  status     查看会话轮次、模型配置与后台运行状态。',
      '  cancel     中断当前前台生成与后台任务。',
      '  replay     从运行中 WebUI 指定对局的第 N-1 轮（N=1 时从开场白）无损分叉出新对话并重放第 N 轮输入，',
      '             沿用 WebUI 默认前后台模型跑完前后台结算，输出「修复前 vs 修复后」正文、工具调用与 MVU diff；',
      '             默认保留复现局供 WebUI 侧边栏直接查看（加 --cleanup 可在完成后删除）。',
      '  run        按 YAML/JSON 配置文件自动执行一局游玩测试与断言（兼容 testsets/scenario.yaml，',
      '             支持 preset、styleReference / styleReferenceFile、styleReferenceInjection、polish、systemAppendFile 与 play/say/config/regen/polish/rollback/trace；',
      '             默认自动产出单份 HTML 报告，含每轮正文与精修对比 diff）。',
      '',
      '文风参考规则：',
      '  --style-reference / styleReference        引用库内资源，按轮召回选段（与界面选书等价，不整本注入）；',
      '                                            支持完整路径（materials/xxx.txt）、文件名（书名.txt）或无扩展名书名，',
      '                                            优先查 materials 再查 scripts，含 / 时按路径直取；缺项或歧义会在 --check 拦住。',
      '  --style-reference-file / styleReferenceFile 引用本地文件并整段注入，用于自备短样本。',
      '  冲突与优先级                              同层（CLI / YAML 顶层 / 同一步骤）同时指定两者直接报错；',
      '                                            跨层时 CLI 覆盖 YAML 顶层，步骤级覆盖顶层。',
      '',
      '通用连接选项：',
      '  --url <http://host:port>   指定运行中的酒馆地址（也可用 DSH_TAVERN_URL；默认自动发现本机服务）',
      '  --token <token>            指定访问令牌（也可用 DSH_TAVERN_TOKEN；默认自动从日志读取）',
      '  --dsh-home <dir>           指定 DSH 数据目录（默认 ~/.dsh-tavern）',
      '  --json                     输出结构化 JSON（便于自动化脚本解析）',
      '',
      '常用示例：',
      '  # 1. 开局并拿到 sessionId（--model 支持 provider/model 简写）',
      '  SID=$(dsh-tavern play new --card "旅店.json" --model deepseek-official/deepseek-flash --reasoning medium --json | jq -r .sessionId)',
      '  # 2. 发送输入并等待前后台全部完成',
      '  dsh-tavern play send "$SID" "推开酒馆木门" --wait-bg --json',
      '  # 3. 提高思考强度并重新生成',
      '  dsh-tavern play config "$SID" --reasoning high --json',
      '  dsh-tavern play regen "$SID" --guidance "增加环境描写" --wait-bg --json',
      '  # 4. 读取正文与前后台轨迹',
      '  dsh-tavern play body "$SID" --json',
      '  dsh-tavern play trace "$SID" --scope all --include-requests --json',
      '  # 5. 或直接按配置文件一键跑完自动化测试（兼容 testsets/*.yaml）',
      '  dsh-tavern play run testsets/examples/avra.yaml --check',
      '  dsh-tavern play run testsets/examples/avra.yaml --out report.json --json',
      '  # 6. 从 WebUI 已有对局无损分叉复现验证第 N 轮（默认最新一轮，保留在 WebUI 侧边栏）',
      '  dsh-tavern play replay chat-1765000000000 --turn 3 --json',
      '  dsh-tavern play replay chat-1765000000000 --title "[复现] 修复初始化变量" --cleanup',
    ],
  },
  {
    name: 'chat',
    group: '数据',
    summary: '离线列出或导出本地对话记录（Markdown / JSON）',
    usage: [
      'dsh-tavern chat list [--json] [--all] [--data-root <dir>] [--dsh-home <dir>]',
      'dsh-tavern chat export <chatId|sessionId> [--out <file.md>] [--title <标题>] [--json] [--data-root <dir>] [--dsh-home <dir>]',
    ],
    body: [
      '无需启动酒馆服务，直接以只读方式读取本地数据目录中的游玩记录。',
      '',
      '子命令：',
      '  list    列出本机游玩对话（含 chatId、sessionId、标题、人物卡与更新时间）；',
      '          加 --all 可包含非游玩对话，加 --json 输出 JSON 数组。',
      '  export  按与页面导出一致的规则导出单局 Markdown；省略 --out 时输出到标准输出，',
      '          加 --json 输出结构化结果。',
      '',
      '默认读取当前宿主的本地数据目录，也可通过 --data-root 或 --dsh-home 指定。',
    ],
  },
  {
    name: 'card',
    group: '数据',
    summary: '管理与检查人物卡（列表、详情、世界书、导入导出、复制、重命名、删除）及工作台 MCP',
    usage: [
      'dsh-tavern card list [--json]',
      'dsh-tavern card show <card> [--field <name>] [--full] [--json]',
      'dsh-tavern card openings <card> [--json]',
      'dsh-tavern card worldbook <card> [--json]',
      'dsh-tavern card import <file.json> [--replace <card>] [--json]',
      'dsh-tavern card export <card> [--out <file.json>] [--json]',
      'dsh-tavern card duplicate <card> [--name <newName>] [--json]',
      'dsh-tavern card rename <card> <newName> [--json]',
      'dsh-tavern card delete <card> --yes [--json]',
      'dsh-tavern card mcp [--data-dir <dir>] [--card <cards/...>]',
      'dsh-tavern card workspace init [dir] [--data-dir <dir>] [--force]',
    ],
    body: [
      '通过 CLI 检查与管理酒馆中的人物卡，或把卡片工作台 Skill 和工具按需暴露给外部 Agent。',
      '',
      '卡片管理子命令（连接运行中的酒馆服务，支持 --json / --url / --token / --dsh-home）：',
      '  list       列出所有人物卡（文件名、角色名、路径）。',
      '  show       检查人物卡内容摘要；--field <字段名> 读取单字段（如 description、first_mes），',
      '             --full 输出完整人物卡详情。',
      '  openings   查看人物卡的全部开场白。',
      '  worldbook  查看人物卡绑定的世界书与条目列表。',
      '  import     从本地 JSON 导入人物卡（--replace <card> 替换已有卡片）。',
      '  export     导出人物卡为 SillyTavern V3 JSON（含卡内世界书；省略 --out 输出到标准输出）。',
      '  duplicate  复制一张人物卡（适合自动化测试前克隆隔离副本）。',
      '  rename     重命名人物卡。',
      '  delete     删除人物卡（必须加 --yes / -y 确认）。',
      '',
      '外部 Agent 工作台子命令（直接操作本地数据目录）：',
      '  mcp             以标准 stdio MCP 协议暴露全部卡片工作台工具。',
      '  workspace init  在指定目录生成 AGY 与 Codex 的项目级挂载配置。',
    ],
  },
  {
    name: 'completion',
    group: '帮助',
    summary: '输出 shell 补全脚本',
    usage: ['dsh-tavern completion bash|zsh|fish|powershell'],
    body: [
      '把补全脚本输出到标准输出，支持 bash、zsh、fish 和 powershell。',
      '',
      '启用方式：',
      '  bash        eval "$(dsh-tavern completion bash)"',
      '              或写入 ~/.bash_completion 由 bash-completion 加载',
      '  zsh         保存为 _dsh-tavern 放入 $fpath，或在 compinit 后 eval "$(dsh-tavern completion zsh)"',
      '  fish        dsh-tavern completion fish > ~/.config/fish/completions/dsh-tavern.fish',
      '  powershell  dsh-tavern completion powershell | Out-String | Invoke-Expression',
      '',
      '补全内容跟随当前版本的全部命令与 install --host 取值。',
    ],
  },
  {
    name: 'man',
    group: '帮助',
    summary: '输出 man 手册',
    usage: ['dsh-tavern man'],
    body: [
      '以 roff 格式输出 dsh-tavern 的 man 手册。',
      '',
      '查看方式：',
      '  dsh-tavern man > dsh-tavern.1',
      '  man ./dsh-tavern.1',
      '',
      '手册包含全部命令、全局选项、环境变量和退出码。',
    ],
  },
  {
    name: 'help',
    group: '帮助',
    summary: '显示帮助；给出命令名时显示该命令的完整说明',
    usage: ['dsh-tavern help [命令]', 'dsh-tavern <命令> --help'],
    body: [
      '显示全部命令；给出命令名时显示该命令的用法、参数和说明。',
      '',
      '也可以直接用 dsh-tavern <命令> --help。',
      '',
      '可用的命令名：install、update、start、stop、restart、status、open、',
      'window、play、chat、card、completion、man、help。',
    ],
  },
]

const EXAMPLES = [
  ['dsh-tavern install --host cli', '安装命令行版（数据目录 ~/.dsh-tavern）'],
  ['dsh-tavern start', '启动并显示访问地址'],
  ['dsh-tavern open', '在浏览器中打开'],
  ['dsh-tavern completion bash', '输出 bash 补全脚本'],
  ['dsh-tavern help install', '查看安装宿主的说明'],
]

export const ENV_VARIABLES = [
  ['DSH_TAVERN_HOST=cli|desktop|next|android', '默认安装宿主；未指定 --host 时使用'],
  ['DSH_TAVERN_PORT=3081', '服务端口；被占用且未显式设置时自动顺延到下一个空闲端口'],
  ['DSH_TAVERN_BIND=127.0.0.1', '监听地址；默认仅本机，远程访问须指定可信内网或 VPN 地址'],
  ['DSH_TAVERN_CLI_HOME=~/.dsh-tavern', '命令行版的数据目录'],
  ['DSH_TAVERN_NO_OPEN=1', '启动时不自动打开浏览器'],
  ['DSH_TAVERN_START_TIMEOUT=120', '等待服务启动的秒数'],
]

// 全帮助与 man 手册共用同一份全局选项表。
export const GLOBAL_OPTIONS = [
  ['-h, --help', '显示帮助；紧跟命令时显示该命令的说明'],
  ['-v, -V, --version', '显示版本'],
  ['--', '结束选项；其后的参数按位置参数处理'],
]

export function tavernVersion() {
  try {
    const meta = JSON.parse(readFileSync(PACKAGE_FILE, 'utf8'))
    return typeof meta.version === 'string' ? meta.version.trim() : ''
  } catch {
    return ''
  }
}

export function commandNames() {
  return COMMANDS.map(command => command.name)
}

export function hasCommand(topic) {
  return COMMANDS.some(command => command.name === topic)
}

export function renderHelp({ version = tavernVersion() } = {}) {
  const lines = [
    'DSH 酒馆（dsh-tavern）' + (version || ''),
    '',
    '用法：',
    '  dsh-tavern <命令> [选项]',
    '  dsh-tavern                     显示运行状态（等同 status）',
    '',
  ]
  for (const group of ['安装与更新', '运行', '数据', '帮助']) {
    lines.push(group + '：')
    for (const command of COMMANDS.filter(item => item.group === group)) {
      lines.push('  ' + command.name.padEnd(12) + command.summary)
    }
    lines.push('')
  }
  lines.push('全局选项：')
  for (const [flags, description] of GLOBAL_OPTIONS) lines.push('  ' + flags.padEnd(20) + description)
  lines.push('')
  lines.push('常用示例：')
  for (const [example, description] of EXAMPLES) lines.push('  ' + example.padEnd(32) + description)
  lines.push('')
  lines.push('环境变量：')
  for (const [name, description] of ENV_VARIABLES) {
    lines.push('  ' + name)
    lines.push('        ' + description)
  }
  lines.push('')
  lines.push('退出码：0 成功；1 执行失败；2 未知命令、帮助主题或补全参数。')
  lines.push('文档：' + WIKI_URL)
  return lines.join('\n')
}

export function renderCommandHelp(topic) {
  const command = COMMANDS.find(item => item.name === topic)
  if (!command) return ''
  const lines = ['用法：']
  for (const usage of command.usage) lines.push('  ' + usage)
  lines.push('')
  lines.push(...command.body)
  return lines.join('\n')
}
