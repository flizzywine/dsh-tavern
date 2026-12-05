/* ------------------------------------------------------------------ *
 * panel.js —— 剧情罗盘浏览器端工作台面板、输入栏挂载与状态卡
 *
 * 视觉与交互与「命运之骰」工作台完全一致：
 * 顶栏固定标题 + ? 说明 + 总开关 + 双页签（路线与推演 / 罗盘设置），
 * 正文为独立滚动卡片区，底部浮动 toast；全部核心区域与设置项均配 ? / ×
 * 左侧强调竖条多段详细说明卡（含「收起」与 Esc 关闭）。
 * ------------------------------------------------------------------ */

const PC_PANEL_ID = 'plot-compass'
const PC_PLUGIN_ID = 'dsh-tavern-plot-compass'
const PC_RESOURCES_TAB_ID = 'dsh-tavern:resources'

const PC_PRESET_ARCHETYPES = Object.freeze([
  (globalThis.__dshTavernT?.("plotCompassPanel.e692e856") ?? "情感拉扯"), (globalThis.__dshTavernT?.("plotCompassPanel.5774c86b") ?? "修罗场"), (globalThis.__dshTavernT?.("plotCompassPanel.5a23955d") ?? "搞笑整活"), (globalThis.__dshTavernT?.("plotCompassPanel.99dbc616") ?? "爽文打脸"),
  (globalThis.__dshTavernT?.("plotCompassPanel.02451b5f") ?? "恶役乐子"), (globalThis.__dshTavernT?.("plotCompassPanel.94b82021") ?? "越界失控"), (globalThis.__dshTavernT?.("plotCompassPanel.88e87777") ?? "权谋博弈"), (globalThis.__dshTavernT?.("plotCompassPanel.b1f8609b") ?? "悬疑调查"),
  (globalThis.__dshTavernT?.("plotCompassPanel.c6c881a2") ?? "奇幻冒险"), (globalThis.__dshTavernT?.("plotCompassPanel.e0911e56") ?? "副本闯关"), (globalThis.__dshTavernT?.("plotCompassPanel.3eacc1c0") ?? "经营养成"), (globalThis.__dshTavernT?.("plotCompassPanel.48fd822f") ?? "群像势力"),
  (globalThis.__dshTavernT?.("plotCompassPanel.d67688ed") ?? "高自由沙盒"), (globalThis.__dshTavernT?.("plotCompassPanel.9a11a38e") ?? "日常治愈"), (globalThis.__dshTavernT?.("plotCompassPanel.4321f3e2") ?? "禁忌共犯"), (globalThis.__dshTavernT?.("plotCompassPanel.57e19c40") ?? "同人IF破局")
])

const PC_HORIZON_META = Object.freeze([
  {
    key: 'shortTerm',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.37c6838b") ?? "今期"),
    span: (globalThis.__dshTavernT?.("plotCompassPanel.2130a81d") ?? "2–5 轮"),
    subtitle: (globalThis.__dshTavernT?.("plotCompassPanel.76f3f52d") ?? "当前幕破局方向与多轮推进节拍（联动下一步候选项角标）")
  },
  {
    key: 'midTerm',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.f47d512e") ?? "中期"),
    span: (globalThis.__dshTavernT?.("plotCompassPanel.68beba6b") ?? "5–20 轮"),
    subtitle: (globalThis.__dshTavernT?.("plotCompassPanel.b915214a") ?? "篇章弧转折、隐藏支线与阶段里程碑")
  },
  {
    key: 'longTerm',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.527a5685") ?? "长期"),
    span: (globalThis.__dshTavernT?.("plotCompassPanel.97db9bf8") ?? "终局蓝图"),
    subtitle: (globalThis.__dshTavernT?.("plotCompassPanel.333254ba") ?? "多结局命运假想（点亮仅注入无剧透暗流基调，不抢跑结局）")
  }
])

const PC_STRENGTH_OPTIONS = Object.freeze([
  { key: 'soft', label: (globalThis.__dshTavernT?.("plotCompassPanel.981903b9") ?? "软铺垫"), title: (globalThis.__dshTavernT?.("plotCompassPanel.a7de5e5e") ?? "仅作氛围与风声软引导（常规位置注入），不主动打断当前自由对话") },
  { key: 'guided', label: (globalThis.__dshTavernT?.("plotCompassPanel.8ce67058") ?? "强牵引"), title: (globalThis.__dshTavernT?.("plotCompassPanel.e3584d37") ?? "置底导演级引导（默认）：回应玩家的同时借在场角色或环境契机实质性推进目标节拍") },
  { key: 'strict', label: (globalThis.__dshTavernT?.("plotCompassPanel.d8050888") ?? "硬性兑现"), title: (globalThis.__dshTavernT?.("plotCompassPanel.ed94dde9") ?? "置底必达裁定：除主角物理受困或明确反向掀桌外，每轮都必须正面推进当前目标节拍，到预计轮数时兑现") }
])

const PC_PACE_OPTIONS = Object.freeze([
  { key: 'foreshadow', label: (globalThis.__dshTavernT?.("plotCompassPanel.8f1fdcdd") ?? "只铺垫"), title: (globalThis.__dshTavernT?.("plotCompassPanel.2e1977e4") ?? "侧重前兆感官、试探交锋与悬念蓄势，本轮把局面推至临界点而留白最终摊牌") },
  { key: 'natural', label: (globalThis.__dshTavernT?.("plotCompassPanel.f4054d8d") ?? "自然推进"), title: (globalThis.__dshTavernT?.("plotCompassPanel.46ac6e75") ?? "顺应角色性格与现场因果，按预计轮数把当前目标节拍逐轮演透（默认）") },
  { key: 'climax', label: (globalThis.__dshTavernT?.("plotCompassPanel.391d28a4") ?? "尽快引爆"), title: (globalThis.__dshTavernT?.("plotCompassPanel.e30ac020") ?? "拉满戏剧张力，推动当前节拍或潜藏冲突在本轮正面对撞（多轮节拍可压缩到一轮）") }
])

const PC_MODEL_OPTIONS = Object.freeze([
  { key: 'background', label: (globalThis.__dshTavernT?.("settings.4339ab9e") ?? "跟随后台"), title: (globalThis.__dshTavernT?.("plotCompassPanel.aab886dd") ?? "全局使用当前对话或全局后台模型（所有对话共用）") },
  { key: 'foreground', label: (globalThis.__dshTavernT?.("common.a06f8d4c") ?? "跟随前台"), title: (globalThis.__dshTavernT?.("plotCompassPanel.45fb72f6") ?? "全局使用当前对话前台模型（所有对话共用）") },
  { key: 'independent', label: (globalThis.__dshTavernT?.("plotCompassPanel.557911d7") ?? "独立"), title: (globalThis.__dshTavernT?.("plotCompassPanel.aedfd3a5") ?? "为剧情罗盘指定全局独立模型（所有对话共用）") }
])

const PC_IDLE_TIMEOUT_DEFAULT_SEC = 300
const PC_IDLE_TIMEOUT_PRESETS = Object.freeze([
  { value: 180, label: (globalThis.__dshTavernT?.("plotCompassPanel.ad711772") ?? "3 分钟") },
  { value: 300, label: (globalThis.__dshTavernT?.("backgroundWait.8c3a079a") ?? "5 分钟") },
  { value: 480, label: (globalThis.__dshTavernT?.("plotCompassPanel.9d5de8dc") ?? "8 分钟") },
  { value: 600, label: (globalThis.__dshTavernT?.("plotCompassPanel.a06a86d8") ?? "10 分钟") }
])

const PC_ATTACH_PRESET_OPTIONS = Object.freeze([
  { key: 'off', label: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), title: (globalThis.__dshTavernT?.("plotCompassPanel.12ea0c9d") ?? "不额外附加预设（默认；若本局开启了「后台任务附加预设」则仍随本局设置）") },
  { key: 'game', label: (globalThis.__dshTavernT?.("plotCompassPanel.3d6c5ae6") ?? "跟随本局"), title: (globalThis.__dshTavernT?.("plotCompassPanel.2e697d2c") ?? "将当前对局选用的酒馆预设加入到剧情罗盘发送构建中（不执行预设正则）") },
  { key: 'custom', label: (globalThis.__dshTavernT?.("plotCompassPanel.6a769b97") ?? "指定预设"), title: (globalThis.__dshTavernT?.("plotCompassPanel.913b62ff") ?? "从预设库选择一个预设加入到剧情罗盘发送构建中（不执行预设正则）") }
])

const PC_AUTO_UPDATE_PRESETS = Object.freeze([
  { value: 0, label: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭") },
  { value: 3, label: (globalThis.__dshTavernT?.("plotCompassPanel.8f3caebd") ?? "每 3 楼") },
  { value: 5, label: (globalThis.__dshTavernT?.("plotCompassPanel.c9072345") ?? "每 5 楼") },
  { value: 10, label: (globalThis.__dshTavernT?.("plotCompassPanel.02dd1345") ?? "每 10 楼") }
])

const PC_MAX_ROUTES_DEFAULT = 4
const PC_MAX_ROUTES_MIN = 1
const PC_MAX_ROUTES_MAX = 10
const PC_MAX_ROUTES_PRESETS = Object.freeze([
  { value: 2, label: (globalThis.__dshTavernT?.("plotCompassPanel.56db6848") ?? "2 条") },
  { value: 3, label: (globalThis.__dshTavernT?.("plotCompassPanel.f275d61b") ?? "3 条") },
  { value: 4, label: (globalThis.__dshTavernT?.("plotCompassPanel.04aa9f44") ?? "4 条") },
  { value: 6, label: (globalThis.__dshTavernT?.("plotCompassPanel.402881cf") ?? "6 条") }
])

const PC_GOAL_HORIZON_OPTIONS = Object.freeze([
  {
    key: 'shortTerm',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.7a478fdf") ?? "短期"),
    span: (globalThis.__dshTavernT?.("plotCompassPanel.2130a81d") ?? "2–5 轮"),
    placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.dfecf299") ?? "输入短期目标结果（2–5 轮内达成，如：本幕内说服苏晚交出残图并暂时结盟）"),
    hint: (globalThis.__dshTavernT?.("plotCompassPanel.7910e7fe") ?? "短期目标（2–5 轮）：后续生成的近期所有分支路线都将殊途同归导向达成此结果，中长期路线以此结果为既定起点顺延。"),
    title: (globalThis.__dshTavernT?.("plotCompassPanel.3050a505") ?? "短期目标（2–5 轮）：近期所有路线直接导向达成此结果，中长期路线以此为起点顺延")
  },
  {
    key: 'midTerm',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.f47d512e") ?? "中期"),
    span: (globalThis.__dshTavernT?.("plotCompassPanel.68beba6b") ?? "5–20 轮"),
    placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.0caf101a") ?? "输入中期目标结果（5–20 轮篇章达成，如：在武林大会揭穿盟主伪善面目并全身而退）"),
    hint: (globalThis.__dshTavernT?.("plotCompassPanel.903565f9") ?? "中期目标（5–20 轮）：短期路线作为先导阶梯为其铺垫蓄势，中期所有篇章路线均收束达成此结果，长期以此为基石顺延。"),
    title: (globalThis.__dshTavernT?.("plotCompassPanel.30f4bb6b") ?? "中期目标（5–20 轮）：短期路线为其铺垫蓄势，中期所有篇章路线汇聚达成此结果")
  },
  {
    key: 'longTerm',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.527a5685") ?? "长期"),
    span: (globalThis.__dshTavernT?.("plotCompassPanel.07cc867b") ?? "终局结果"),
    placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.8fe2d51c") ?? "输入长期目标结果（20+ 轮至终局达成，如：查明当年灭门真相，携手重开北岭山门）"),
    hint: (globalThis.__dshTavernT?.("plotCompassPanel.fb0c5946") ?? "长期目标（20+ 轮至终局）：短中期路线层层铺路搭桥，长期所有终局蓝图均导向达成此目标结果（严禁生成背离该结局的分支）。"),
    title: (globalThis.__dshTavernT?.("plotCompassPanel.22476e10") ?? "长期目标（20+ 轮至终局）：短中期路线层层铺路，长期所有终局蓝图均导向达成此目标结果")
  }
])

const PC_NOVEL_MODES = Object.freeze([
  {
    key: 'adapt_structure',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.942f67c5") ?? "结构化用"),
    title: (globalThis.__dshTavernT?.("plotCompassPanel.bc63da20") ?? "脱壳移植：剥离原著人名与设定，只吸收其冲突引擎、阻力设计与反转手法融入本局")
  },
  {
    key: 'track_arc',
    label: (globalThis.__dshTavernT?.("plotCompassPanel.075f3edb") ?? "顺轨改编"),
    title: (globalThis.__dshTavernT?.("plotCompassPanel.745cd650") ?? "游标推进：按原著桥段顺序改编嫁接，今期完成后自动顺延，玩家偏离时自适应重接")
  }
])

const PC_NOVEL_WEIGHTS = Object.freeze([
  { key: 'light', label: (globalThis.__dshTavernT?.("plotCompassPanel.225591d4") ?? "轻度启发"), title: (globalThis.__dshTavernT?.("plotCompassPanel.127dc59a") ?? "每层仅 1 条路线借鉴小说手法，正文轻度融入笔法质感，其余保留自由发散") },
  { key: 'balanced', label: (globalThis.__dshTavernT?.("plotCompassPanel.5eb9a9a3") ?? "主骨半配"), title: (globalThis.__dshTavernT?.("plotCompassPanel.1e1e4e3b") ?? "约半数路线吸收参考骨架与阻力设计，正文与候选项同步融入对话博弈与节奏（默认）") },
  { key: 'strong', label: (globalThis.__dshTavernT?.("plotCompassPanel.a52b3424") ?? "核心骨架"), title: (globalThis.__dshTavernT?.("plotCompassPanel.bd7f0a08") ?? "大部分路线围绕参考骨架展开，正文与候选项强对齐参考笔法与张力节律") }
])

const PC_NOVEL_BATCH_PRESETS = Object.freeze([
  { key: '1', value: 1, label: (globalThis.__dshTavernT?.("plotCompassPanel.377971ee") ?? "单段 (~0.8万字)"), title: (globalThis.__dshTavernT?.("plotCompassPanel.23765021") ?? "仅拆解 1 批（16 块），快速试看效果") },
  { key: '4', value: 4, label: (globalThis.__dshTavernT?.("plotCompassPanel.3c114272") ?? "4段 (~3.2万字)"), title: (globalThis.__dshTavernT?.("plotCompassPanel.0c06a52a") ?? "连续拆解 4 批（约 64 块），覆盖完整开篇至首个高潮（推荐）") },
  { key: '10', value: 10, label: (globalThis.__dshTavernT?.("plotCompassPanel.6ea935ff") ?? "10段 (~8万字)"), title: (globalThis.__dshTavernT?.("plotCompassPanel.54c2beec") ?? "连续拆解 10 批（约 160 块），深入覆盖多个大篇章") },
  { key: 'all', value: 'all', label: (globalThis.__dshTavernT?.("plotCompassPanel.045adf36") ?? "连拆全书"), title: (globalThis.__dshTavernT?.("plotCompassPanel.90f75f9d") ?? "顺序连续拆完全书（单书最多保留 160 个戏剧单元，可随时取消并保留已拆成果）") }
])

const PC_BRAINSTORM_QUICK_PROMPTS = Object.freeze([
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.d988b224") ?? "🔍 挖掘未触发暗线"), text: (globalThis.__dshTavernT?.("plotCompassPanel.27210d70") ?? "结合人物卡与未触发的世界书暗线，现在还有哪些可以自然引出的隐蔽伏笔或第三方变数？") },
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.94baa083") ?? "⚡ 加一个冲突反转"), text: (globalThis.__dshTavernT?.("plotCompassPanel.880a51b3") ?? "帮我构思一个出人意料但符合前文因果的冲突反转，让当前局面张力拉满。") },
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.f68f77e8") ?? "🎭 探讨角色真实动机"), text: (globalThis.__dshTavernT?.("plotCompassPanel.d8dca32a") ?? "从在场角色的立场和隐藏私心出发，分析他们接下来最可能做出的试探或反制。") },
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.0df57bd1") ?? "🗝️ 设计破局契机"), text: (globalThis.__dshTavernT?.("plotCompassPanel.0012148b") ?? "给我 2 个不生硬、能借现场环境或道具顺势触发的破局切入点。") }
])

const PC_FOCUSED_QUICK_PROMPTS = Object.freeze([
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.d1595946") ?? "🎭 给反派加反制"), text: (globalThis.__dshTavernT?.("plotCompassPanel.043cee14") ?? "在这条路线里，对手或障碍方如果察觉了主角意图，会如何顺水推舟反制？请给一个更有博弈感的阻力升级方案。") },
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.f4452dc7") ?? "🔥 压缩为1轮爆发"), text: (globalThis.__dshTavernT?.("plotCompassPanel.377372a9") ?? "如果想把这条路线的核心冲突压缩到 1 轮内正面爆发，节拍和达成标志应该怎么调整？") },
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.9c0d691b") ?? "🪝 埋中期伏笔"), text: (globalThis.__dshTavernT?.("plotCompassPanel.b5cb0f6f") ?? "在推进这条路线时，怎么顺手埋下一条能在中期篇章引爆的暗线伏笔？") },
  { label: (globalThis.__dshTavernT?.("plotCompassPanel.113dde8c") ?? "🔀 改和解分支"), text: (globalThis.__dshTavernT?.("plotCompassPanel.afc803da") ?? "如果不想硬碰硬，把这条路线改写成「表面针锋相对、暗中达成交易或和解」的走向，应该怎么设计节拍？") }
])

/* 详细说明文案（与命运之骰同风格：分点分段，覆盖机制、各档差异与实用建议） */
const PC_HELP = Object.freeze({
  overview: [
    (globalThis.__dshTavernT?.("plotCompassPanel.14211f18") ?? "剧情罗盘是后台多路线编剧助手：结合人物卡设定、当前剧情进展、MVU 变量与未触发的世界书暗线，推演「今期（2–5 轮）」「中期（5–20 轮）」「长期（终局蓝图）」三个时间跨度的分支路线。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.32a89029") ?? "你可以随时「点亮」任意跨度的路线作为本局导向，系统会按设定的约束力度与推进节奏将其融入后续正文与下一步候选项角标；也可一键「分叉试玩」克隆平行存档体验不同走向。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.da043638") ?? "顶栏总开关仅控制当前这一局是否启用剧情罗盘；关闭后已生成的路线会安全保留，随时可重新开启继续使用。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.64b60083") ?? "面板分为「路线」（配置游玩类型与目标导向、查看路线、点亮锚定与逐层拆解）、「脑爆」（独立编剧搭档对话台，支持带入指定路线聚焦细化并一键落盘）、「小说」（参考小说拆书与顺轨改编）和「设置」（约束力度、节奏、盲盒防剧透、自动更新、条目上限与推演模型）四页，所有 ? 均可点开查看详细说明。")
  ].join('\n'),

  brainstorm: [
    (globalThis.__dshTavernT?.("plotCompassPanel.f270220f") ?? "独立「脑爆」页签是你的编剧搭档对话台：你可以自由讨论灵感、追问伏笔或试探转折，AI 会结合人设、现场定格与世界书暗线给出方案，不会直接覆盖当前已生成的路线卡片。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.7f3dfc33") ?? "输入框上方的建议胶囊会由模型结合最新剧情、当前讨论与聚焦路线实时预测生成，点击即可直接发送，也可点右侧「↻」随时换一批。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.b974b371") ?? "你也可以在「路线」页点击任意卡片的「💬 带此路线去脑爆」，将指定路线的节拍与阻力上下文带入本页进行聚焦细化。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.9dd44fb8") ?? "聊出满意思路后，点回复下方的「✨ 应用为今期」「✦ 应用为全局」或「设为微调引导」即可落盘生效；若不想聊天只想直接重推，点输入栏的「✨ 直接重推」即可按当前方向刷新路线。")
  ].join('\n'),

  funnel: [
    (globalThis.__dshTavernT?.("plotCompassPanel.07116b2e") ?? "这里汇总本局所有正在生效的剧情导向（目标导向 + 今期 / 中期 / 长期已点亮路线），点击任意胶囊可快速切到对应跨度查看卡片详情。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.b1257a9c") ?? "每个今期节拍都标有预计轮数，这里会显示当前节拍已演到第几轮；若点亮的节拍超出预计轮数仍未达成（未标轮数的旧节拍按连续 2 轮计，且约束力度不是「软铺垫」），系统会自动亮起「⚡ 停滞加压中」标记，在下轮适当加强破局推力，防止剧情原地打转。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.f2fb6565") ?? "点「✏️ 微调引导」可在不重推路线的前提下，临时补充一句导演侧重点（例如「本段多给对话交锋与误会，先别点破真相」），下轮正文立即生效；点「生成联动候选项」可立即刷新带路线角标的下一步行动建议。")
  ].join('\n'),

  horizons: [
    (globalThis.__dshTavernT?.("plotCompassPanel.7329ca0c") ?? "今期（2–5 轮）：聚焦眼前这一幕的破局方向，每条路线拆成 2–3 个多轮推进节拍，各自标注预计轮数、阻力与达成标志；点亮后直接联动下一步候选项角标，正文出现达成标志时自动打勾，也可手动点选调整进度。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.05f4082b") ?? "中期（5–20 轮）：规划篇章级转折、隐藏支线与阶段里程碑（入线 → 升级 → 抉择 → 高潮），可点「拆解今期 ↘」把选中的中期篇章细化成眼前的今期路线。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.ef7f1903") ?? "长期（终局蓝图）：给出多结局命运假想与达成前置拐点；点亮长期路线时，前台正文只会收到无剧透的「防剧透暗流指引」，营造宿命氛围而不抢跑结局。可点「拆解中期 ↘」逐层落地。")
  ].join('\n'),

  settingsSection: [
    (globalThis.__dshTavernT?.("plotCompassPanel.be4e0d91") ?? "这一区控制本局剧情罗盘的约束力度、推进节奏、盲盒防剧透、自动更新间隔与每层条目上限；每改一项即时生效并自动保存，无需额外提交。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.7449e91d") ?? "除「推演模型」为所有对话全局共用外，其余偏好均按当前对局独立保存，不同人物卡和存档可各自采用不同玩法。")
  ].join('\n'),

  archetypes: [
    (globalThis.__dshTavernT?.("plotCompassPanel.7f064797") ?? "决定 AI 推演分支路线时优先发散哪些戏剧维度（如情感拉扯、权谋博弈、悬疑调查、修罗场、经营养成等）。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.b7475047") ?? "未手动指定时，推演会自动根据人物卡与当前剧情识别题材；手动锁定 1–5 个标签后，后续推演与刷新会严格围绕这些流派展开。支持点选预设或输入最多 16 字的自定义流派。")
  ].join('\n'),

  goal: [
    (globalThis.__dshTavernT?.("plotCompassPanel.5b2be084") ?? "默认未设置时，罗盘会发散出风格迥异的多结局自由剧情树；设定「目标导向」后，后续生成的分支路线会「殊途同归」全部收束导向你期望的结果。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.7a1c6826") ?? "短期目标（2–5 轮）：近期所有路线直接导向达成此结果，中长期路线以此为起点顺延。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.01987bbf") ?? "中期目标（5–20 轮）：短期路线作为先导阶梯蓄势，中期篇章路线全部汇聚达成此结果。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.f30746bb") ?? "长期目标（20+ 轮至终局）：短中期层层铺路搭桥，长期所有终局蓝图均严格导向该结局（不生成背离结局的分支）。支持随时「暂停」恢复自由发散而保留已填内容。")
  ].join('\n'),

  strength: [
    (globalThis.__dshTavernT?.("plotCompassPanel.64c0d5fd") ?? "决定已点亮路线（或目标导向）对前台主写作模型的影响强度："),
    (globalThis.__dshTavernT?.("plotCompassPanel.0f32f0aa") ?? "软铺垫：仅在常规位置注入氛围与风声提示，不主动打断当前自由对话，适合随缘推进、偶尔借灵感的轻度引导。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.6e7cc1c4") ?? "强牵引（默认）：置底导演级引导，在充分回应你当前行动的同时，借在场角色或环境契机实质性推进目标节拍，兼顾自由度与推进效率。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.fba52fe9") ?? "硬性兑现：置底必达裁定，除主角物理受困或明确反向掀桌外，每轮都必须正面推进当前目标节拍，到预计轮数时必须兑现达成标志，适合想快速兑现关键剧情的场合。")
  ].join('\n'),

  pace: [
    (globalThis.__dshTavernT?.("plotCompassPanel.31ac3b47") ?? "控制当前目标节拍在正文里的展开速度与张力释放方式："),
    (globalThis.__dshTavernT?.("plotCompassPanel.241707ae") ?? "只铺垫：侧重感官前兆、试探交锋与悬念蓄势，把局面推至临界点而留白最终摊牌，适合慢热拉扯与悬疑铺陈。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.c43e5a13") ?? "自然推进（默认）：顺应角色性格与现场因果，按预计轮数把当前目标节拍逐轮演透，每轮让阻力真实发作，不急不拖。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.3fe064b8") ?? "尽快引爆：拉满戏剧张力，推动当前节拍或潜藏冲突在本轮正面对撞（多轮节拍可压缩到一轮完成），适合高燃高潮或快速破冰。")
  ].join('\n'),

  blindBox: [
    (globalThis.__dshTavernT?.("plotCompassPanel.2ee68f89") ?? "开启后，所有路线卡片的详细节拍、因果依据、收益风险与终局剧透都会被自动遮罩，仅保留路线标题、方向基调与世界内预兆风声，让你像玩未知剧本一样在正文中亲自探索。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.3aeba195") ?? "需要核对某张卡细节时，可随时点击该卡的「👀 临时查看此卡剧透」单独掀开，再点「🙈 收起剧透」恢复遮罩；关闭开关即全体切回明牌模式。")
  ].join('\n'),

  attachPreset: [
    (globalThis.__dshTavernT?.("plotCompassPanel.9e7b913a") ?? "控制剧情罗盘在推演路线、脑暴对话与拆书发送给模型时，是否将酒馆预设的前／中／后三段提示词加入到请求构建中（不执行预设正则）："),
    (globalThis.__dshTavernT?.("plotCompassPanel.c11933d8") ?? "关闭（默认）：不额外附加预设，保持紧凑高信噪比的独立编剧上下文；若本局在「本局设置 → 功能」中开启了「后台任务附加预设」，仍会遵循本局设置。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.2018be6b") ?? "跟随本局：自动将当前对局正在使用的酒馆预设加入到剧情罗盘发送构建中，无需开启全局后台任务预设。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.f02c2eb6") ?? "指定预设：从预设库单独选择一个预设（例如破限预设或专用编剧预设），仅对剧情罗盘生效，不影响其他后台任务。")
  ].join('\n'),

  autoUpdate: [
    (globalThis.__dshTavernT?.("plotCompassPanel.c36c003a") ?? "设置每隔多少楼回合结算后，后台自动执行一次全层演进刷新，让路线进度与最新剧情保持同步，不影响继续对话。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.a24d5092") ?? "关闭（默认）：仅在你手动点「全局演进刷新」或触发归卷时更新，最省模型调用。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.d6957ff3") ?? "可选每 3 / 5 / 10 楼预设，或点「自定义」输入 1–100 之间的任意整数楼数；开启后会实时显示距离下次全局刷新的剩余楼数。")
  ].join('\n'),

  maxRoutes: [
    (globalThis.__dshTavernT?.("plotCompassPanel.c693a1c6") ?? "控制今期、中期、长期每个时间跨度每次推演与保留的路线条目上限，支持 1–10 条，默认 4 条。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.1f4f5d3f") ?? "调小（如 2–3 条）可让路线更聚焦、推演更快、面板更清爽；调大（如 6 条）可获得更丰富的分支脑洞与多结局对比。")
  ].join('\n'),

  model: [
    (globalThis.__dshTavernT?.("plotCompassPanel.c743b823") ?? "指定剧情罗盘执行路线推演与脑暴对话所用的模型，此项为全局设置，所有对话共用："),
    (globalThis.__dshTavernT?.("plotCompassPanel.dc58a2bd") ?? "跟随后台（默认）：复用当前对话或全局后台模型，兼顾速度与开销。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.4e085163") ?? "跟随前台：复用当前对话的主写作前台模型，文风与人物理解最一致，但耗时与成本较高。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.76500537") ?? "独立：为剧情罗盘单独指定一个服务商/模型（及可选推理强度），不受前后台模型切换影响。")
  ].join('\n'),

  idleTimeout: [
    (globalThis.__dshTavernT?.("plotCompassPanel.4a5f2dc5") ?? "控制剧情罗盘单次推演/脑暴/拆书在连续无有效输出（思考、正文或工具调用）多久后停止等待，默认 5 分钟（300 秒），全局生效。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.02958895") ?? "若使用深度思考模型、隐藏推理模型或排队较慢的中转 API，可适当调大到 8 或 10 分钟。")
  ].join('\n'),

  debugLogs: [
    (globalThis.__dshTavernT?.("plotCompassPanel.d040fbd5") ?? "记录本局最近 8 次剧情罗盘推演、脑暴与拆书的实际执行明细：包含所用模型、耗时、首字延迟、帧统计（有效块/空白块）、模型思考过程、实际正文输出、工具调用及未闭合的流式参数与事件时间线。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.be9a7b6e") ?? "失败告警关闭后日志仍会保留，可随时展开排查或一键复制，也可以直接跳转到子代理轨迹查看完整上下文。")
  ].join('\n'),

  novelRef: [
    (globalThis.__dshTavernT?.("plotCompassPanel.4ddeea9c") ?? "把参考小说当作「编剧结构与写作技法导师」而非生搬硬套的剧本：支持「结构化用（脱壳移植）」与「顺轨改编（游标推进）」两种模式，每局对话独立决定是否勾选启用。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.e60e5c5e") ?? "启用后会立即向正文与候选项注入脱敏后的笔法质感、对话潜台词与阻力节奏参考（零书名、零原著专有名词）；点击重推路线则会把单元节拍与摩擦阻力深度揉入多路线规划。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.131ef5a6") ?? "推演时严格遵守优先级：当前现场事实 > 玩家目标导向（若开启）> 参考小说骨架，并自动屏蔽原著专有名词防止串戏。")
  ].join('\n'),

  novelMode: [
    (globalThis.__dshTavernT?.("plotCompassPanel.cc4d0706") ?? "结构化用（脱壳移植）：彻底剥离原著人名与设定，只吸收其冲突引擎、笔法对话、博弈阻力（friction）与反转节奏，按所选比重自适应融入本局。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.f8184eeb") ?? "顺轨改编（游标推进）：按原著脱敏桥段顺序推进，今期路线达成后自动前移游标；若因你的操作大幅偏离，下次推演会自动改写或跳过并记录嫁接说明。")
  ].join('\n'),

  novelCursor: [
    (globalThis.__dshTavernT?.("plotCompassPanel.c401ff5e") ?? "顺轨改编模式下会记录当前演到的骨架单元序号；支持手动上/下一单元微调、点击目录跳转或重置起点。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.18a820ca") ?? "当已拆书的长篇小说快演到当前已解析末尾时，系统会在结算后自动尝试续拆下一段，也可随时手动点「续拆一段」或「连拆余下」。")
  ].join('\n'),

  novelLibrary: [
    (globalThis.__dshTavernT?.("plotCompassPanel.a2cf757f") ?? "全局叙事骨架库跨所有人物卡和对话共用：既可从「剧本库」按需连拆多段、拆完全书或跳过开篇从指定块起拆（不复制原文到插件存档），也可直接粘贴 200–30,000 字片段一次连续拆完。"),
    (globalThis.__dshTavernT?.("plotCompassPanel.1679e554") ?? "拆书会剥离原著专有名词，但保留具体的笔法质感、对话潜台词拉扯、分步张力节拍与演出抓手，每拆完一批即刻落盘，中途取消也不会丢失进度。")
  ].join('\n')
})

function pcUseRef(initial) {
  return typeof React.useRef === 'function' ? React.useRef(initial) : { current: initial }
}

function pcHelpLines(text) {
  if (text === undefined || text === null || text === false || text === '') return []
  const raw = Array.isArray(text) ? text : [text]
  const out = []
  raw.forEach(item => {
    if (item === undefined || item === null || item === false || item === '') return
    if (typeof item === 'string' || typeof item === 'number') {
      String(item).split('\n').forEach(part => {
        const line = part.trim()
        if (line) out.push(line)
      })
      return
    }
    out.push(item)
  })
  return out
}

function pcHelpTitle(title) {
  return typeof title === 'string' || typeof title === 'number' ? String(title) : (globalThis.__dshTavernT?.("common.bee77cb7") ?? "详细说明")
}

function pcHasHelp(help) {
  return help !== undefined && help !== null && help !== false && help !== ''
}

function pcRevealHelp(open, node) {
  if (!open || !node || typeof node.scrollIntoView !== 'function') return
  node.scrollIntoView({ block: 'nearest' })
}

/* 说明按钮（受控）：圆角 ? / 展开后变 ×，与命运之骰 FdHelpToggle 一致 */
function PcHelpToggle(props) {
  const { title, open, onToggle } = props || {}
  const plain = pcHelpTitle(title)
  const label = (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.90cb990e", { p0: plain }) : ('查看说明：' + plain))
  return h('button', {
    type: 'button',
    className: 'pc-help-btn' + (open ? ' is-open' : ''),
    'aria-label': label,
    'aria-expanded': open ? 'true' : 'false',
    title: open ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c968266c", { p0: plain }) : ('收起说明：' + plain)) : label,
    onClick: event => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault()
      if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
      if (typeof onToggle === 'function') onToggle(!open)
    },
    onKeyDown: event => {
      if (event && event.key === 'Escape' && open) {
        event.preventDefault()
        if (typeof onToggle === 'function') onToggle(false)
      }
    }
  }, open ? '×' : '?')
}

/* 说明卡片（左侧强调竖条 + 标题 + 右上角「收起」，深浅主题自适应） */
function pcHelpPop(title, help, onClose, ref) {
  const lines = pcHelpLines(help)
  const stop = event => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
  }
  return h('div', { ref, className: 'pc-help-pop', role: 'note' },
    h('div', { className: 'pc-help-pop-head' },
      h('span', { className: 'pc-help-pop-title' }, pcHelpTitle(title)),
      h('button', {
        type: 'button',
        className: 'pc-help-close',
        'aria-label': (globalThis.__dshTavernT?.("common.f1f1a3ab") ?? "收起说明"),
        onClick: event => {
          stop(event)
          if (typeof onClose === 'function') onClose()
        }
      }, (globalThis.__dshTavernT?.("common.5d581564") ?? "收起"))),
    h('div', { className: 'pc-help-pop-body' },
      lines.length
        ? lines.map((line, idx) => h('p', { key: idx, className: 'pc-help-line' }, String(line)))
        : h('p', { className: 'pc-help-line' }, (globalThis.__dshTavernT?.("common.6dd28f40") ?? "暂无说明"))))
}

function PcBtn(props) {
  const { children, onClick, primary, danger, small, disabled, title, ariaLabel } = props || {}
  const cls = 'pc-btn' + (primary ? ' is-primary' : '') + (danger ? ' is-danger' : '') + (small ? ' is-sm' : '')
  return h('button', {
    type: 'button',
    className: cls,
    onClick: typeof onClick === 'function' ? onClick : undefined,
    disabled: Boolean(disabled),
    title: title || undefined,
    'aria-label': ariaLabel || undefined
  }, children)
}

function PcChip(props) {
  const { children, onClick, active, tone, disabled, title } = props || {}
  return h('button', {
    type: 'button',
    className: 'pc-chip' + (active ? ' is-active' : '') + (tone ? ' is-' + tone : ''),
    disabled: Boolean(disabled),
    onClick: typeof onClick === 'function' ? onClick : undefined,
    title: title || undefined,
    'aria-pressed': active ? 'true' : 'false'
  }, children)
}

function PcBadge(props) {
  const { children, tone, title } = props || {}
  return h('span', {
    className: 'pc-badge' + (tone ? ' is-' + tone : ''),
    title: title || undefined
  }, children)
}

function PcSwitch({ label, checked, disabled, onChange }) {
  return h('button', {
    type: 'button',
    role: 'switch',
    'aria-label': label || (globalThis.__dshTavernT?.("dataPicker.d7716c4a") ?? "开关"),
    'aria-checked': checked ? 'true' : 'false',
    disabled: Boolean(disabled),
    className: 'pc-switch' + (checked ? ' is-on' : ''),
    onClick: () => {
      if (!disabled && typeof onChange === 'function') onChange(!checked)
    }
  })
}

function PcSection(props) {
  const { title, helpTitle, help, note, actions, accent, ariaLabel, children } = props || {}
  const withHelp = pcHasHelp(help)
  const [open, setOpen] = useState(false)
  const helpRef = pcUseRef(null)
  useEffect(() => { pcRevealHelp(open, helpRef.current) }, [open])
  const plainTitle = helpTitle || title
  return h('section', { className: 'pc-section' + (accent ? ' is-accent' : ''), 'aria-label': ariaLabel || plainTitle },
    title || actions || note || withHelp
      ? h('div', { className: 'pc-section-head' },
        h('span', { className: 'pc-label-row' },
          title ? h('span', { className: 'pc-section-title' }, title) : null,
          withHelp ? h(PcHelpToggle, { title: plainTitle, open, onToggle: value => setOpen(Boolean(value)) }) : null),
        note ? h('span', { className: 'pc-section-note' }, note) : null,
        actions ? h('div', { className: 'pc-btn-row' }, actions) : null)
      : null,
    withHelp && open ? pcHelpPop(plainTitle, help, () => setOpen(false), helpRef) : null,
    children)
}

function PcRow(props) {
  const { title, help, sub, children, plain } = props || {}
  const withHelp = pcHasHelp(help)
  const [open, setOpen] = useState(false)
  const helpRef = pcUseRef(null)
  useEffect(() => { pcRevealHelp(open, helpRef.current) }, [open])
  return h('div', { className: 'pc-row' + (plain ? ' is-plain' : '') },
    h('div', { className: 'pc-row-main' },
      h('div', { className: 'pc-label-row' },
        h('span', { className: 'pc-row-title' }, title),
        withHelp ? h(PcHelpToggle, { title, open, onToggle: value => setOpen(Boolean(value)) }) : null),
      withHelp && open ? pcHelpPop(title, help, () => setOpen(false), helpRef) : null,
      sub ? h('span', { className: 'pc-row-sub' }, sub) : null),
    children ? h('div', { className: 'pc-row-end' }, children) : null)
}

function PcField(props) {
  const { label, help, hint, actions, children } = props || {}
  const withHelp = pcHasHelp(help)
  const [open, setOpen] = useState(false)
  const helpRef = pcUseRef(null)
  useEffect(() => { pcRevealHelp(open, helpRef.current) }, [open])
  return h('div', { className: 'pc-field' },
    label || withHelp || actions
      ? h('div', { className: 'pc-section-head' },
        h('div', { className: 'pc-label-row' },
          label ? h('span', { className: 'pc-field-label' }, label) : null,
          withHelp ? h(PcHelpToggle, { title: label, open, onToggle: value => setOpen(Boolean(value)) }) : null),
        actions ? h('div', { className: 'pc-btn-row' }, actions) : null)
      : null,
    withHelp && open ? pcHelpPop(label, help, () => setOpen(false), helpRef) : null,
    children,
    hint ? h('span', { className: 'pc-hint' }, hint) : null)
}

function PcSpinner({ className }) {
  return h('span', {
    className: 'dsh-tavern-compass-spinner' + (className ? ' ' + className : ''),
    'aria-hidden': 'true'
  })
}

function PcCompassIcon({ size = 16, className } = {}) {
  return h('svg', {
    className: 'pc-compass-icon' + (className ? ' ' + className : ''),
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false'
  },
    h('circle', { cx: 12, cy: 12, r: 9.25 }),
    h('polygon', { points: '16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88' })
  )
}

function pcEmptyCompass() {
  return {
    strength: 'guided',
    pace: 'natural',
    stalledTurns: 0,
    blindBox: false,
    attachPreset: 'off',
    customDirective: '',
    goal: { enabled: false, horizon: 'shortTerm', text: '' },
    novelRef: {
      enabled: false,
      blueprintId: '',
      mode: 'adapt_structure',
      weight: 'balanced',
      cursorUnit: 0,
      adaptedUnits: [],
      skippedUnits: [],
      graftNote: ''
    },
    autoUpdateInterval: 0,
    maxRoutes: PC_MAX_ROUTES_DEFAULT,
    playArchetypes: [],
    customArchetypes: [],
    situationDigest: '',
    shortTerm: [],
    midTerm: [],
    longTerm: [],
    pinned: { shortTerm: null, midTerm: null, longTerm: null },
    archived: [],
    chatHistory: [],
    brainstormSuggestions: { items: [], contextKey: '', updatedAt: 0 },
    basedOnTurn: 0
  }
}

function pcBrainstormSuggestionContextKey(compass, latestTurn, focusedRoute) {
  const src = compass && typeof compass === 'object' ? compass : {}
  const turn = Math.max(0, Number(latestTurn) || 0, Number(src.basedOnTurn) || 0)
  const list = Array.isArray(src.chatHistory) ? src.chatHistory : []
  const lastMsg = list.length > 0 ? list[list.length - 1] : null
  const lastMsgId = lastMsg && lastMsg.id ? String(lastMsg.id) : ''
  const focusHorizon = focusedRoute && ['shortTerm', 'midTerm', 'longTerm'].includes(focusedRoute.horizon)
    ? focusedRoute.horizon
    : ''
  const focusRouteId = focusHorizon && focusedRoute.routeId ? String(focusedRoute.routeId).trim() : ''
  const focusKey = focusHorizon && focusRouteId ? (focusHorizon + ':' + focusRouteId) : ''
  const goal = pcActiveGoal(src)
  const goalKey = goal ? (goal.horizon + ':' + goal.text.slice(0, 32)) : ''
  const pinned = (src.pinned && typeof src.pinned === 'object') ? src.pinned : {}
  const pinnedKey = (pinned.shortTerm || '') + ',' + (pinned.midTerm || '') + ',' + (pinned.longTerm || '')
  const digestKey = String(src.situationDigest || '').slice(0, 32)
  return 't:' + turn + '|m:' + lastMsgId + '|f:' + focusKey + '|g:' + goalKey + '|p:' + pinnedKey + '|d:' + digestKey
}

function pcActiveGoal(compass) {
  const goal = compass && compass.goal
  if (!goal || typeof goal !== 'object' || !goal.enabled || !String(goal.text || '').trim()) return null
  const opt = PC_GOAL_HORIZON_OPTIONS.find(item => item.key === goal.horizon) || PC_GOAL_HORIZON_OPTIONS[0]
  return {
    enabled: true,
    horizon: opt.key,
    horizonLabel: opt.label,
    span: opt.span,
    text: String(goal.text).trim()
  }
}

// 今期节拍的预计轮数（1–3），旧版节拍没有这个字段时为 0。
function pcStageTurns(step) {
  const n = Math.trunc(Number(step && step.turns))
  return Number.isFinite(n) && n >= 1 ? Math.min(3, n) : 0
}

function pcMidPhaseLabel(index, total) {
  if (total <= 1) return ''
  if (index === total - 1) return (globalThis.__dshTavernT?.("plotCompassPanel.d56beaf0") ?? "高潮")
  if (total >= 3 && index === total - 2) return (globalThis.__dshTavernT?.("plotCompassPanel.94665886") ?? "抉择")
  if (index === 0) return (globalThis.__dshTavernT?.("plotCompassPanel.4379eca6") ?? "入线")
  return (globalThis.__dshTavernT?.("playControls.2e8e7095") ?? "升级")
}

function pcActiveCompassSummary(compass) {
  if (!compass || typeof compass !== 'object') {
    return { shortTerm: null, midTerm: null, longTerm: null, any: null, count: 0 }
  }
  const pinned = compass.pinned || {}
  const find = key => {
    const id = pinned[key]
    if (!id || !Array.isArray(compass[key])) return null
    return compass[key].find(item => item && item.id === id) || null
  }
  const shortTerm = find('shortTerm')
  const midTerm = find('midTerm')
  const longTerm = find('longTerm')
  const count = (shortTerm ? 1 : 0) + (midTerm ? 1 : 0) + (longTerm ? 1 : 0)
  return { shortTerm, midTerm, longTerm, any: shortTerm || midTerm || longTerm, count }
}

/**
 * 兼容旧版被压平为单行的脑暴回复：仅当原文完全不含换行但包含明显块级 Markdown 标记时恢复分行。
 */
function pcNormalizeBrainstormMarkdown(text) {
  let src = String(text || '').replace(/\r\n?/g, '\n').trim()
  if (!src || src.includes('\n')) return src
  if (!/(?:^|\s)(?:---|\*{3}|#{1,6}\s|[*-]\s+\*\*)/.test(src)) return src
  src = src
    .replace(/(?:^|\s)---(?=\s|$)/g, '\n\n---\n\n')
    .replace(/([^\n])\s+(#{1,6}\s+)/g, '$1\n\n$2')
    .replace(/([^\n])\s+([*-]\s+(?=\*\*))/g, '$1\n$2')
    .replace(/([。！？；：”」）.!?:)])\s+([*-]\s+)/g, '$1\n$2')
    .replace(/([。！？；：”」）.!?:)])\s+(\d+\.\s+(?=\*\*))/g, '$1\n$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return src
}

function pcRenderMarkdownInline(text, keyPrefix, depth = 0) {
  const src = String(text || '')
  if (!src) return []
  if (depth > 3) return [src]
  const out = []
  const tokenRe = /`([^`\n]+)`|\*\*([^*\s\n](?:[^\n]*?[^*\s\n])?)\*\*|~~([^\s~\n](?:[^\n]*?[^\s~\n])?)~~|\*([^\s*\n](?:[^\n]*?[^\s*\n])?)\*/g
  let pos = 0
  let seq = 0
  let match
  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > pos) out.push(src.slice(pos, match.index))
    const key = keyPrefix + '-i' + (seq++)
    if (match[1] !== undefined) {
      out.push(h('code', { key, className: 'pc-md-code' }, match[1]))
    } else if (match[2] !== undefined) {
      out.push(h('strong', { key }, pcRenderMarkdownInline(match[2], key, depth + 1)))
    } else if (match[3] !== undefined) {
      out.push(h('del', { key }, pcRenderMarkdownInline(match[3], key, depth + 1)))
    } else if (match[4] !== undefined) {
      out.push(h('em', { key }, pcRenderMarkdownInline(match[4], key, depth + 1)))
    }
    pos = tokenRe.lastIndex
  }
  if (pos < src.length) out.push(src.slice(pos))
  return out
}

function pcIsMarkdownBlockStart(line) {
  return /^\s*(?:```|(?:---+|\*\*\*+|___+)\s*$|#{1,6}\s+|>\s?|[-*+•]\s+|\d+[.)]\s+)/.test(line)
}

function PcMarkdownText({ text }) {
  const normalized = pcNormalizeBrainstormMarkdown(text)
  if (!normalized) return null
  const lines = normalized.split('\n')
  const blocks = []
  let i = 0
  let seq = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i += 1
      continue
    }

    // 围栏代码块
    const fenceMatch = line.match(/^\s*```(.*)$/)
    if (fenceMatch) {
      i += 1
      const codeLines = []
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push(h('pre', { key: 'b' + (seq++), className: 'pc-md-pre' },
        h('code', null, codeLines.join('\n'))))
      continue
    }

    // 水平分隔线
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push(h('hr', { key: 'b' + (seq++), className: 'pc-md-hr' }))
      i += 1
      continue
    }

    // 标题
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/)
    if (headingMatch) {
      const level = Math.min(6, headingMatch[1].length)
      const tag = level <= 2 ? 'h3' : (level === 3 ? 'h4' : 'h5')
      const key = 'b' + (seq++)
      blocks.push(h(tag, { key, className: 'pc-md-h pc-md-h' + level },
        pcRenderMarkdownInline(headingMatch[2], key)))
      i += 1
      continue
    }

    // 引用块
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      const key = 'b' + (seq++)
      const children = []
      quoteLines.forEach((ql, idx) => {
        if (idx > 0) children.push(h('br', { key: key + '-br' + idx }))
        children.push(...pcRenderMarkdownInline(ql, key + '-q' + idx))
      })
      blocks.push(h('blockquote', { key, className: 'pc-md-quote' }, children))
      continue
    }

    // 无序列表
    const ulFirst = line.match(/^(\s*)[-*+•]\s+(.+)$/)
    if (ulFirst) {
      const baseIndent = ulFirst[1].length
      const items = []
      const listKey = 'b' + (seq++)
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)[-*+•]\s+(.+)$/)
        if (!m) break
        const isSub = m[1].length >= baseIndent + 2
        const itemLines = [m[2]]
        i += 1
        while (i < lines.length && lines[i].trim() && !pcIsMarkdownBlockStart(lines[i])) {
          itemLines.push(lines[i].trim())
          i += 1
        }
        const itemKey = listKey + '-li' + items.length
        const content = []
        itemLines.forEach((seg, idx) => {
          if (idx > 0) content.push(h('br', { key: itemKey + '-br' + idx }))
          content.push(...pcRenderMarkdownInline(seg, itemKey + '-s' + idx))
        })
        items.push(h('li', { key: itemKey, className: isSub ? 'pc-md-li is-sub' : 'pc-md-li' }, content))
      }
      blocks.push(h('ul', { key: listKey, className: 'pc-md-list' }, items))
      continue
    }

    // 有序列表
    const olFirst = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/)
    if (olFirst) {
      const startNum = Number(olFirst[2]) || 1
      const items = []
      const listKey = 'b' + (seq++)
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)(\d+)[.)]\s+(.+)$/)
        if (!m) break
        const itemLines = [m[3]]
        i += 1
        while (i < lines.length && lines[i].trim() && !pcIsMarkdownBlockStart(lines[i])) {
          itemLines.push(lines[i].trim())
          i += 1
        }
        const itemKey = listKey + '-li' + items.length
        const content = []
        itemLines.forEach((seg, idx) => {
          if (idx > 0) content.push(h('br', { key: itemKey + '-br' + idx }))
          content.push(...pcRenderMarkdownInline(seg, itemKey + '-s' + idx))
        })
        items.push(h('li', { key: itemKey, className: 'pc-md-li' }, content))
      }
      blocks.push(h('ol', {
        key: listKey,
        className: 'pc-md-list is-ordered',
        ...(startNum > 1 ? { start: startNum } : {})
      }, items))
      continue
    }

    // 普通段落
    const paraLines = []
    while (i < lines.length && lines[i].trim() && !pcIsMarkdownBlockStart(lines[i])) {
      paraLines.push(lines[i].trimEnd())
      i += 1
    }
    if (paraLines.length > 0) {
      const key = 'b' + (seq++)
      const children = []
      paraLines.forEach((pl, idx) => {
        if (idx > 0) children.push(h('br', { key: key + '-br' + idx }))
        children.push(...pcRenderMarkdownInline(pl, key + '-p' + idx))
      })
      blocks.push(h('p', { key, className: 'pc-md-p' }, children))
    }
  }

  return h('div', { className: 'pc-chat-md' }, blocks)
}

async function pcCall(ui, name, args) {
  if (!ui || typeof ui.callHost !== 'function') {
    throw new Error((globalThis.__dshTavernT?.("plotCompassPanel.ce6974fa") ?? "当前宿主版本不支持插件后端调用"))
  }
  const res = await ui.callHost(name, args || {})
  if (res && typeof res === 'object' && res.ok === false) {
    throw new Error(res.error || (globalThis.__dshTavernT?.("main.09e424b5") ?? "操作失败"))
  }
  return res || {}
}

function usePlotCompassState(ui, gameId) {
  const id = gameId ? String(gameId) : ''
  const emptyTask = { status: 'idle', blueprintId: '', title: '', progressText: '', error: '' }
  const [state, setState] = useState({
    loaded: false,
    enabled: false,
    modelSelection: 'background',
    idleTimeoutSec: PC_IDLE_TIMEOUT_DEFAULT_SEC,
    plotCompass: pcEmptyCompass(),
    plotCompassTask: { status: 'idle', scope: 'all', error: '' },
    debugLogs: [],
    chatStream: null,
    latestAssistantTurn: 0,
    novelBlueprints: [],
    novelBlueprintTask: emptyTask,
    scriptLibraryAvailable: false
  })

  useEffect(() => {
    if (!ui || !id) {
      setState({
        loaded: false,
        enabled: false,
        modelSelection: 'background',
        idleTimeoutSec: PC_IDLE_TIMEOUT_DEFAULT_SEC,
        plotCompass: pcEmptyCompass(),
        plotCompassTask: { status: 'idle', scope: 'all', error: '' },
        debugLogs: [],
        chatStream: null,
        latestAssistantTurn: 0,
        novelBlueprints: [],
        novelBlueprintTask: emptyTask,
        scriptLibraryAvailable: false
      })
      return
    }

    let cancelled = false
    const applyPayload = data => {
      if (cancelled || !data || typeof data !== 'object') return
      setState(prev => {
        const nextTask = data.plotCompassTask ? data.plotCompassTask : prev.plotCompassTask
        const taskStopped = nextTask && nextTask.status !== 'running'
        const nextChatStream = taskStopped
          ? null
          : (Object.prototype.hasOwnProperty.call(data, 'chatStream')
              ? (data.chatStream && typeof data.chatStream === 'object' ? data.chatStream : null)
              : prev.chatStream)
        return {
          loaded: true,
          enabled: typeof data.enabled === 'boolean' ? data.enabled : prev.enabled,
          modelSelection: data.modelSelection || prev.modelSelection,
          idleTimeoutSec: typeof data.idleTimeoutSec === 'number' && data.idleTimeoutSec > 0
            ? data.idleTimeoutSec
            : prev.idleTimeoutSec,
          plotCompass: data.plotCompass ? data.plotCompass : prev.plotCompass,
          plotCompassTask: nextTask,
          debugLogs: Array.isArray(data.debugLogs) ? data.debugLogs : prev.debugLogs,
          chatStream: nextChatStream,
          latestAssistantTurn: typeof data.latestAssistantTurn === 'number'
            ? data.latestAssistantTurn
            : prev.latestAssistantTurn,
          novelBlueprints: Array.isArray(data.novelBlueprints) ? data.novelBlueprints : prev.novelBlueprints,
          novelBlueprintTask: data.novelBlueprintTask ? data.novelBlueprintTask : prev.novelBlueprintTask,
          scriptLibraryAvailable: typeof data.scriptLibraryAvailable === 'boolean'
            ? data.scriptLibraryAvailable
            : prev.scriptLibraryAvailable
        }
      })
    }

    const applyChatStream = streamData => {
      if (cancelled) return
      setState(prev => ({
        ...prev,
        chatStream: streamData && typeof streamData === 'object' ? streamData : null
      }))
    }

    pcCall(ui, 'plot-compass:state', { gameId: id }).then(applyPayload).catch(() => {
      if (!cancelled) setState(prev => ({ ...prev, loaded: true }))
    })

    const unsubState = typeof ui.watchState === 'function'
      ? ui.watchState(id, 'compass', applyPayload)
      : null
    const unsubChatStream = typeof ui.watchState === 'function'
      ? ui.watchState(id, 'chat-stream', applyChatStream)
      : null
    const unsubTurn = typeof ui.watchTurnState === 'function'
      ? ui.watchTurnState(id, turnState => {
          if (cancelled || !turnState || typeof turnState !== 'object') return
          if (typeof turnState.turn === 'number') {
            setState(prev => ({
              ...prev,
              latestAssistantTurn: Math.max(prev.latestAssistantTurn || 0, Number(turnState.turn) || 0)
            }))
          }
          if (turnState.settled) {
            pcCall(ui, 'plot-compass:state', { gameId: id }).then(applyPayload).catch(() => {})
          }
        })
      : null

    return () => {
      cancelled = true
      if (typeof unsubState === 'function') unsubState()
      if (typeof unsubChatStream === 'function') unsubChatStream()
      if (typeof unsubTurn === 'function') unsubTurn()
    }
  }, [ui, id])

  const refresh = () => {
    if (!ui || !id) return Promise.resolve(null)
    return pcCall(ui, 'plot-compass:state', { gameId: id }).then(data => {
      if (data && typeof data === 'object') {
        setState(prev => {
          const nextTask = data.plotCompassTask || prev.plotCompassTask
          const taskStopped = nextTask && nextTask.status !== 'running'
          const nextChatStream = taskStopped
            ? null
            : (Object.prototype.hasOwnProperty.call(data, 'chatStream')
                ? (data.chatStream && typeof data.chatStream === 'object' ? data.chatStream : null)
                : prev.chatStream)
          return {
            loaded: true,
            enabled: typeof data.enabled === 'boolean' ? data.enabled : prev.enabled,
            modelSelection: data.modelSelection || prev.modelSelection,
            plotCompass: data.plotCompass || prev.plotCompass,
            plotCompassTask: nextTask,
            chatStream: nextChatStream,
            latestAssistantTurn: typeof data.latestAssistantTurn === 'number'
              ? data.latestAssistantTurn
              : prev.latestAssistantTurn,
            novelBlueprints: Array.isArray(data.novelBlueprints) ? data.novelBlueprints : prev.novelBlueprints,
            novelBlueprintTask: data.novelBlueprintTask || prev.novelBlueprintTask,
            scriptLibraryAvailable: typeof data.scriptLibraryAvailable === 'boolean'
              ? data.scriptLibraryAvailable
              : prev.scriptLibraryAvailable
          }
        })
      }
      return data
    }).catch(() => null)
  }

  return { state, setState, refresh }
}

const pcVisiblePanelCounts = new Map()
const pcPanelVisibilityListeners = new Set()

function pcMarkPanelVisible(gameId, isVisible) {
  const id = String(gameId || '')
  if (!id) return
  const prev = pcVisiblePanelCounts.get(id) || 0
  const next = isVisible ? prev + 1 : Math.max(0, prev - 1)
  if (next > 0) pcVisiblePanelCounts.set(id, next)
  else pcVisiblePanelCounts.delete(id)
  if ((prev > 0) !== (next > 0)) {
    pcPanelVisibilityListeners.forEach(fn => {
      try { fn(id) } catch {}
    })
  }
}

function pcIsPanelVisible(gameId) {
  const id = String(gameId || '')
  return Boolean(id && (pcVisiblePanelCounts.get(id) || 0) > 0)
}

function usePcPanelVisible(gameId) {
  const id = String(gameId || '')
  const [open, setOpen] = useState(() => pcIsPanelVisible(id))
  useEffect(() => {
    setOpen(pcIsPanelVisible(id))
    const onChange = changedId => {
      if (changedId === id) setOpen(pcIsPanelVisible(id))
    }
    pcPanelVisibilityListeners.add(onChange)
    return () => { pcPanelVisibilityListeners.delete(onChange) }
  }, [id])
  return open
}

function pcTaskFailureTitle(scope) {
  if (scope === 'chat') return (globalThis.__dshTavernT?.("plotCompassPanel.1b6f718e") ?? "剧情罗盘脑暴失败")
  if (scope === 'shortTerm') return (globalThis.__dshTavernT?.("plotCompassPanel.604022b0") ?? "今期路线生成失败")
  if (scope === 'midTerm') return (globalThis.__dshTavernT?.("plotCompassPanel.c1b30939") ?? "中期路线生成失败")
  if (scope === 'longTerm') return (globalThis.__dshTavernT?.("plotCompassPanel.a5bafc3d") ?? "长期路线生成失败")
  return (globalThis.__dshTavernT?.("plotCompassPanel.0b72c545") ?? "剧情罗盘生成失败")
}

function pcTaskFailureDetail(task) {
  const raw = String(task && task.error || '').trim()
  return raw || (globalThis.__dshTavernT?.("plotCompassPanel.41d038d6") ?? "推演未能完成，请检查模型配置或网络后重试。")
}

function pcNovelFailureDetail(novelTask) {
  const raw = String(novelTask && novelTask.error || '').trim()
  return raw || (globalThis.__dshTavernT?.("plotCompassPanel.90b404f5") ?? "小说叙事骨架拆解失败，请检查模型配置或网络后重试。")
}

function pcSplitFailureDetail(raw, maxSummaryChars = 220) {
  const full = String(raw || '').trim()
  if (!full) return { summary: '', full: '', truncated: false, totalChars: 0 }
  const limit = Math.max(60, Number(maxSummaryChars) || 220)
  const receivedMatch = full.match(/\bReceived arguments\s*:/i)
  let base = full
  let truncated = false
  if (receivedMatch && typeof receivedMatch.index === 'number') {
    const before = full.slice(0, receivedMatch.index).trim().replace(/[.:：;\s]+$/, '')
    if (before) base = before
    truncated = true
  }
  const normalizedBase = base.replace(/\r\n?/g, '\n')
  const lines = normalizedBase.split('\n').map(line => line.trim()).filter(Boolean)
  let summary = normalizedBase
  if (lines.length > 3) {
    summary = lines.slice(0, 3).join('\n')
    truncated = true
  }
  if (summary.length > limit) {
    summary = summary.slice(0, limit).trimEnd() + '…'
    truncated = true
  } else if (truncated && !summary.endsWith('…')) {
    summary = summary + '…'
  }
  return {
    summary,
    full,
    truncated,
    totalChars: full.length
  }
}

function PcErrorAlertText({ detail, maxSummaryChars = 220, msgClassName = 'pc-alert-msg', msgTag = 'span' }) {
  const parsed = pcSplitFailureDetail(detail, maxSummaryChars)
  if (!parsed.truncated) {
    return h(msgTag, { className: msgClassName }, parsed.summary)
  }
  return h(Fragment, null,
    h(msgTag, { className: msgClassName }, parsed.summary),
    h('details', { className: 'pc-alert-details' },
      h('summary', { className: 'pc-alert-details-toggle' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ba8f315a", { p0: parsed.totalChars }) : ('展开完整错误（' + parsed.totalChars + ' 字）'))),
      h('pre', { className: 'pc-alert-detail-pre' }, parsed.full)))
}

function pcTaskFailureSig(task) {
  if (!task || task.status !== 'failed') return ''
  return 'task:' + String(task.scope || 'all') + ':' + String(Number(task.updatedAt) || 0) + ':' + pcTaskFailureDetail(task)
}

function pcNovelFailureSig(novelTask) {
  if (!novelTask || novelTask.status !== 'failed') return ''
  return 'novel:' + String(novelTask.blueprintId || '') + ':' + String(Number(novelTask.updatedAt) || 0) + ':' + pcNovelFailureDetail(novelTask)
}

function PlotCompassFailureBanner({ ui, gameId, state, refresh }) {
  const id = String(gameId || '')
  const panelVisible = usePcPanelVisible(id)
  const task = state.plotCompassTask || {}
  const novelTask = state.novelBlueprintTask || {}
  const taskSig = pcTaskFailureSig(task)
  const novelSig = pcNovelFailureSig(novelTask)
  const [activeAlert, setActiveAlert] = useState(null)
  const [retrying, setRetrying] = useState(false)
  const trackerRef = pcUseRef({ gameId: '', ready: false, taskSig: '', novelSig: '' })

  useEffect(() => {
    if (!id) {
      trackerRef.current = { gameId: '', ready: false, taskSig: '', novelSig: '' }
      setActiveAlert(null)
      return
    }
    if (trackerRef.current.gameId !== id) {
      trackerRef.current = { gameId: id, ready: false, taskSig: '', novelSig: '' }
      setActiveAlert(null)
    }
    if (!state.loaded) return
    const prev = trackerRef.current
    if (!prev.ready) {
      trackerRef.current = { gameId: id, ready: true, taskSig, novelSig }
      return
    }
    let nextAlert = null
    if (taskSig && taskSig !== prev.taskSig) {
      nextAlert = {
        kind: 'task',
        scope: task.scope || 'all',
        title: pcTaskFailureTitle(task.scope),
        message: pcTaskFailureDetail(task),
        sig: taskSig
      }
    } else if (novelSig && novelSig !== prev.novelSig) {
      nextAlert = {
        kind: 'novel',
        scope: 'novel',
        title: (globalThis.__dshTavernT?.("plotCompassPanel.bfd6231d") ?? "小说拆书失败"),
        message: pcNovelFailureDetail(novelTask),
        sig: novelSig
      }
    }
    trackerRef.current = { gameId: id, ready: true, taskSig, novelSig }
    if (nextAlert && !panelVisible) {
      setActiveAlert(nextAlert)
    } else if (!taskSig && activeAlert && activeAlert.kind === 'task') {
      setActiveAlert(null)
    } else if (!novelSig && activeAlert && activeAlert.kind === 'novel') {
      setActiveAlert(null)
    }
  }, [id, state.loaded, taskSig, novelSig, panelVisible])

  useEffect(() => {
    if (panelVisible && activeAlert) setActiveAlert(null)
  }, [panelVisible, activeAlert])

  if (!activeAlert || panelVisible) return null

  const canRetry = activeAlert.kind === 'task' && activeAlert.scope !== 'chat'
  const handleRetry = async () => {
    if (retrying || !ui || !id) return
    setRetrying(true)
    try {
      await pcCall(ui, 'plot-compass:generate', {
        gameId: id,
        scope: activeAlert.scope || 'all',
        guidance: ''
      })
      setActiveAlert(null)
      if (typeof refresh === 'function') await refresh()
    } catch (err) {
      setActiveAlert(prev => prev ? {
        ...prev,
        message: String(err && err.message || err) || prev.message
      } : prev)
    } finally {
      setRetrying(false)
    }
  }

  const node = h('div', {
    className: 'pc-floating-alert',
    role: 'alert',
    'aria-live': 'assertive'
  },
    h('div', { className: 'pc-floating-alert-head' },
      h('span', { className: 'pc-floating-alert-title' },
        h(PcCompassIcon, { size: 14 }),
        activeAlert.title),
      h('button', {
        type: 'button',
        className: 'pc-alert-close',
        'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.61a8dcb8") ?? "关闭失败提示"),
        onClick: () => setActiveAlert(null)
      }, '×')),
    h('div', { className: 'pc-floating-alert-body', key: activeAlert.sig || activeAlert.title },
      h(PcErrorAlertText, {
        detail: activeAlert.message,
        maxSummaryChars: 180,
        msgClassName: 'pc-floating-alert-msg',
        msgTag: 'p'
      })),
    h('div', { className: 'pc-floating-alert-actions' },
      canRetry ? h('button', {
        type: 'button',
        className: 'pc-floating-alert-btn is-primary',
        disabled: retrying,
        onClick: handleRetry
      }, retrying ? (globalThis.__dshTavernT?.("common.1a8933af") ?? "重试中…") : (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")) : null,
      ui && typeof ui.openPanel === 'function' ? h('button', {
        type: 'button',
        className: 'pc-floating-alert-btn',
        onClick: () => {
          setActiveAlert(null)
          ui.openPanel(PC_PANEL_ID, id)
        }
      }, (globalThis.__dshTavernT?.("plotCompassPanel.8c039b97") ?? "打开罗盘")) : null))

  return ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined' && document.body
    ? ReactDOM.createPortal(node, document.body)
    : node
}

function PlotCompassComposerDock({ ui, gameId, sessionId }) {
  const id = String(sessionId || gameId || '')
  const { state, refresh } = usePlotCompassState(ui, id)
  if (!id || state.enabled !== true) return null

  const compass = state.plotCompass || pcEmptyCompass()
  const task = state.plotCompassTask || {}
  const novelTask = state.novelBlueprintTask || {}
  const isRunning = task.status === 'running'
  const isTaskFailed = !isRunning && task.status === 'failed'
  const isNovelFailed = !isRunning && novelTask.status === 'failed'
  const isFailed = isTaskFailed || isNovelFailed
  const failureDetail = isTaskFailed
    ? pcSplitFailureDetail(pcTaskFailureDetail(task), 160).summary
    : (isNovelFailed ? pcSplitFailureDetail(pcNovelFailureDetail(novelTask), 160).summary : '')
  const failureTitle = isTaskFailed ? pcTaskFailureTitle(task.scope) : (globalThis.__dshTavernT?.("plotCompassPanel.bfd6231d") ?? "小说拆书失败")
  const active = pcActiveCompassSummary(compass)
  const activeGoal = pcActiveGoal(compass)
  const hasActiveAnchor = Boolean(active.any || activeGoal)
  const totalRoutes = (compass.shortTerm?.length || 0) + (compass.midTerm?.length || 0) + (compass.longTerm?.length || 0)

  const titleParts = []
  if (activeGoal) titleParts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.fb4fc5cc", { p0: activeGoal.horizonLabel, p1: activeGoal.text }) : ('目标〔' + activeGoal.horizonLabel + '〕：' + activeGoal.text)))
  if (active.shortTerm) titleParts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.2a40ad81", { p0: active.shortTerm.title }) : ('今期：' + active.shortTerm.title)))
  if (active.midTerm) titleParts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.d5c9a466", { p0: active.midTerm.title }) : ('中期：' + active.midTerm.title)))
  if (active.longTerm) titleParts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.97e9f44c", { p0: active.longTerm.title }) : ('长期：' + active.longTerm.title)))

  const title = isRunning
    ? (globalThis.__dshTavernT?.("plotCompassPanel.f12c2da9") ?? "正在推演今期/中期/长期多路线剧情规划…")
    : isFailed
      ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.2c44deb0", { p0: failureTitle, p1: failureDetail }) : (failureTitle + '：' + failureDetail + '（点击打开剧情罗盘查看或重试）'))
      : titleParts.length > 0
        ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.0a8acc7c", { p0: titleParts.join(' ｜ ') }) : ('当前剧情罗盘导向 — ' + titleParts.join(' ｜ ') + '（点击打开剧情罗盘）'))
        : (globalThis.__dshTavernT?.("plotCompassPanel.f53ce12e") ?? "打开剧情罗盘：查看或推演今期、中期、长期多路线剧情灵感")

  const label = isRunning
    ? (globalThis.__dshTavernT?.("plotCompassPanel.af504ee4") ?? "罗盘推演中…")
    : isFailed
      ? (globalThis.__dshTavernT?.("plotCompassPanel.aa74af50") ?? "罗盘生成失败")
      : active.any
        ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.f05cff7b", { p0: active.any.tag || active.any.title }) : ('罗盘 · ' + (active.any.tag || active.any.title)))
        : activeGoal
          ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ef2ff1a3", { p0: activeGoal.horizonLabel }) : ('罗盘 · 🎯' + activeGoal.horizonLabel))
          : totalRoutes > 0
            ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.a4f8da58", { p0: totalRoutes }) : ('剧情罗盘 (' + totalRoutes + ')'))
            : (globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘")

  return h('div', { className: 'dsh-tavern-compass-composer-wrap' },
    h('button', {
      type: 'button',
      className: 'dsh-tavern-btn dsh-tavern-compass-dock-btn' + (hasActiveAnchor ? ' is-pinned' : '') + (isRunning ? ' is-running' : '') + (isFailed ? ' is-error' : ''),
      title,
      'aria-label': title,
      onClick: () => {
        if (ui && typeof ui.openPanel === 'function') {
          ui.openPanel(PC_PANEL_ID, id)
        }
      }
    },
      isRunning ? h(PcSpinner) : h('span', { 'aria-hidden': 'true', className: 'dsh-tavern-compass-dock-glyph' }, h(PcCompassIcon, { size: 14 })),
      h('span', { className: 'dsh-tavern-compass-dock-label' }, label)
    ),
    h(PlotCompassFailureBanner, { ui, gameId: id, state, refresh })
  )
}

function PlotCompassComposerTool({ ui, sessionId, busy }) {
  const id = String(sessionId || '')
  const { state, refresh } = usePlotCompassState(ui, id)
  if (!id || state.enabled !== true) return null

  const compass = state.plotCompass || pcEmptyCompass()
  const task = state.plotCompassTask || {}
  const novelTask = state.novelBlueprintTask || {}
  const isRunning = task.status === 'running'
  const isTaskFailed = !isRunning && task.status === 'failed'
  const isNovelFailed = !isRunning && novelTask.status === 'failed'
  const isFailed = isTaskFailed || isNovelFailed
  const failureDetail = isTaskFailed
    ? pcSplitFailureDetail(pcTaskFailureDetail(task), 160).summary
    : (isNovelFailed ? pcSplitFailureDetail(pcNovelFailureDetail(novelTask), 160).summary : '')
  const failureTitle = isTaskFailed ? pcTaskFailureTitle(task.scope) : (globalThis.__dshTavernT?.("plotCompassPanel.bfd6231d") ?? "小说拆书失败")
  const active = pcActiveCompassSummary(compass)
  const activeGoal = pcActiveGoal(compass)
  const hasActiveAnchor = Boolean(active.any || activeGoal)
  const totalRoutes = (compass.shortTerm?.length || 0) + (compass.midTerm?.length || 0) + (compass.longTerm?.length || 0)
  const routes = totalRoutes > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.0e62d234", { p0: totalRoutes }) : (' · ' + totalRoutes + ' 条路线')) : ''
  const goalHint = activeGoal ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.80558041", { p0: activeGoal.horizonLabel, p1: activeGoal.text }) : (' · 目标〔' + activeGoal.horizonLabel + '〕：' + activeGoal.text)) : ''
  const label = isRunning
    ? (globalThis.__dshTavernT?.("plotCompassPanel.2d696452") ?? "剧情罗盘 · 正在推演中…")
    : isFailed
      ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.25daa568", { p0: failureTitle, p1: failureDetail }) : (failureTitle + '：' + failureDetail + '（点击打开查看并重试）'))
      : active.any
        ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.50d8069a", { p0: active.any.tag || active.any.title, p1: goalHint, p2: routes }) : ('剧情罗盘 · 已锚定' + (active.any.tag || active.any.title) + goalHint + routes))
        : activeGoal
          ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.344c3a85", { p0: goalHint, p1: routes }) : ('剧情罗盘' + goalHint + routes))
          : (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.9b5a73d7", { p0: routes }) : ('剧情罗盘' + routes))

  return h(Fragment, null,
    h('button', {
      type: 'button',
      className: 'dsh-tavern-compass-tool-btn' + (hasActiveAnchor ? ' is-pinned' : '') + (isRunning ? ' is-running' : '') + (isFailed ? ' is-error' : ''),
      title: label,
      'aria-label': label,
      'data-busy': busy === true ? 'true' : undefined,
      'data-status': isRunning ? 'running' : (isFailed ? 'failed' : 'idle'),
      onClick: () => {
        if (ui && typeof ui.openPanel === 'function') {
          ui.openPanel(PC_PANEL_ID, id)
        }
      }
    },
      isRunning ? h(PcSpinner) : h('span', { 'aria-hidden': 'true', className: 'dsh-tavern-compass-tool-glyph' }, h(PcCompassIcon, { size: 16 })),
      isFailed
        ? h('span', { className: 'dsh-tavern-compass-tool-dot is-error', 'aria-hidden': 'true' })
        : (hasActiveAnchor && !isRunning ? h('span', { className: 'dsh-tavern-compass-tool-dot', 'aria-hidden': 'true' }) : null)
    ),
    h(PlotCompassFailureBanner, { ui, gameId: id, state, refresh })
  )
}

function PlotCompassStatusSection({ ui, gameId }) {
  const id = String(gameId || '')
  const { state, refresh } = usePlotCompassState(ui, id)
  const [retrying, setRetrying] = useState(false)
  const [retryErr, setRetryErr] = useState('')
  if (!id || state.enabled !== true) return null
  const compass = state.plotCompass || pcEmptyCompass()
  const active = pcActiveCompassSummary(compass)
  const activeGoal = pcActiveGoal(compass)
  const task = state.plotCompassTask || {}
  const novelTask = state.novelBlueprintTask || {}
  const isRunning = task.status === 'running'
  const isFailed = task.status === 'failed'
  const isNovelFailed = novelTask.status === 'failed'

  const handleRetry = async () => {
    if (retrying || isRunning || !ui || !id) return
    setRetrying(true)
    setRetryErr('')
    try {
      await pcCall(ui, 'plot-compass:generate', {
        gameId: id,
        scope: task.scope && task.scope !== 'chat' ? task.scope : 'all',
        guidance: ''
      })
      await refresh()
    } catch (err) {
      setRetryErr(String(err && err.message || err))
    } finally {
      setRetrying(false)
    }
  }

  return h('div', { className: 'dsh-tavern-compass-status-box' },
    h('p', { className: 'dsh-tavern-compass-desc' },
      isRunning
        ? (globalThis.__dshTavernT?.("plotCompassPanel.3a2faddd") ?? "状态：后台推演中…")
        : isFailed
          ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.dfb89842", { p0: pcTaskFailureTitle(task.scope) }) : ('状态：' + pcTaskFailureTitle(task.scope)))
          : (compass.basedOnTurn > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.77b9e6a3", { p0: compass.basedOnTurn }) : ('状态：已开启（基于第 ' + compass.basedOnTurn + ' 轮）')) : (globalThis.__dshTavernT?.("plotCompassPanel.0fefb06b") ?? "状态：已开启，尚未推演"))
    ),
    isFailed ? h('div', { className: 'dsh-tavern-compass-status-error', role: 'alert' },
      h(PcErrorAlertText, { detail: pcTaskFailureTitle(task.scope) + '：' + pcTaskFailureDetail(task), maxSummaryChars: 220 }),
      task.scope !== 'chat' ? h('div', null,
        h('button', {
          type: 'button',
          className: 'dsh-tavern-btn',
          disabled: retrying || isRunning,
          onClick: handleRetry
        }, retrying ? (globalThis.__dshTavernT?.("common.1a8933af") ?? "重试中…") : (globalThis.__dshTavernT?.("plotCompassPanel.f0e31b35") ?? "重试推演"))
      ) : null
    ) : null,
    isNovelFailed ? h('div', { className: 'dsh-tavern-compass-status-error', role: 'alert' },
      h(PcErrorAlertText, { detail: (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.4358e67b", { p0: pcNovelFailureDetail(novelTask) }) : ('小说拆书失败：' + pcNovelFailureDetail(novelTask))), maxSummaryChars: 220 })
    ) : null,
    retryErr ? h('div', { className: 'dsh-tavern-compass-status-error', role: 'alert' },
      h(PcErrorAlertText, { detail: retryErr, maxSummaryChars: 220 })
    ) : null,
    active.count > 0 || activeGoal
      ? h('div', { className: 'dsh-tavern-compass-funnel-items' },
          activeGoal ? h('span', { className: 'dsh-tavern-compass-funnel-chip is-goal' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c174984d", { p0: activeGoal.horizonLabel, p1: activeGoal.text }) : ('🎯 ' + activeGoal.horizonLabel + '目标：' + activeGoal.text))) : null,
          active.shortTerm ? h('span', { className: 'dsh-tavern-compass-funnel-chip' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.2a40ad81", { p0: active.shortTerm.title }) : ('今期：' + active.shortTerm.title))) : null,
          active.midTerm ? h('span', { className: 'dsh-tavern-compass-funnel-chip' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.d5c9a466", { p0: active.midTerm.title }) : ('中期：' + active.midTerm.title))) : null,
          active.longTerm ? h('span', { className: 'dsh-tavern-compass-funnel-chip' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.97e9f44c", { p0: active.longTerm.title }) : ('长期：' + active.longTerm.title))) : null
        )
      : null,
    ui && typeof ui.openPanel === 'function'
      ? h('div', null,
          h('button', {
            type: 'button',
            className: 'dsh-tavern-btn',
            onClick: () => ui.openPanel(PC_PANEL_ID, id)
          }, (globalThis.__dshTavernT?.("plotCompassPanel.e2b24ccd") ?? "打开剧情罗盘面板"))
        )
      : null
  )
}

function pcFormatDurationMs(ms) {
  const num = Number(ms)
  if (!Number.isFinite(num) || num < 0) return '—'
  if (num < 1000) return Math.round(num) + 'ms'
  if (num < 60000) return (num / 1000).toFixed(1) + 's'
  const mins = Math.floor(num / 60000)
  const secs = Math.round((num % 60000) / 1000)
  return mins + 'm' + (secs > 0 ? secs + 's' : '')
}

function pcFormatClock(ts) {
  const num = Number(ts)
  if (!Number.isFinite(num) || num <= 0) return '—'
  try {
    return new Date(num).toTimeString().slice(0, 8)
  } catch {
    return '—'
  }
}

function pcDebugScopeLabel(scope) {
  if (scope === 'shortTerm') return (globalThis.__dshTavernT?.("plotCompassPanel.37c6838b") ?? "今期")
  if (scope === 'midTerm') return (globalThis.__dshTavernT?.("plotCompassPanel.f47d512e") ?? "中期")
  if (scope === 'longTerm') return (globalThis.__dshTavernT?.("plotCompassPanel.527a5685") ?? "长期")
  if (scope === 'chat') return (globalThis.__dshTavernT?.("plotCompassPanel.b6a14e77") ?? "脑暴")
  if (scope === 'novel') return (globalThis.__dshTavernT?.("plotCompassPanel.af916368") ?? "拆书")
  return (globalThis.__dshTavernT?.("plotCompassPanel.0b7a4383") ?? "全层推演")
}

function pcDebugStatusLabel(status) {
  if (status === 'done') return (globalThis.__dshTavernT?.("common.51991a5d") ?? "成功")
  if (status === 'cancelled') return (globalThis.__dshTavernT?.("common.a5ffdc95") ?? "已取消")
  if (status === 'running') return (globalThis.__dshTavernT?.("common.59424970") ?? "运行中")
  return (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败")
}

function pcFormatDebugLogForCopy(entry) {
  if (!entry || typeof entry !== 'object') return ''
  const modelLabel = entry.model
    ? [entry.model.provider, entry.model.model, entry.model.reasoningEffort ? `(${entry.model.reasoningEffort})` : ''].filter(Boolean).join(' / ')
    : (globalThis.__dshTavernT?.("common.d9c32a4c") ?? "未知")
  const s = entry.stats || {}
  const lines = [
    (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.14ffef7e", { p0: pcDebugScopeLabel(entry.scope), p1: pcDebugStatusLabel(entry.status) }) : (`=== 剧情罗盘调试日志 [${pcDebugScopeLabel(entry.scope)} · ${pcDebugStatusLabel(entry.status)}] ===`)),
    `时间：${pcFormatClock(entry.startedAt)} → ${pcFormatClock(entry.endedAt)}（总耗时 ${pcFormatDurationMs(entry.durationMs)}，首帧 ${entry.firstFrameMs === null ? (globalThis.__dshTavernT?.("common.72077749") ?? "无") : pcFormatDurationMs(entry.firstFrameMs)}，首字 ${entry.firstOutputMs === null ? (globalThis.__dshTavernT?.("common.72077749") ?? "无") : pcFormatDurationMs(entry.firstOutputMs)}）`,
    `模型：${modelLabel}${entry.preset ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.e819916b", { p0: entry.preset }) : (` · 预设：${entry.preset}`)) : ''}${entry.idleTimeoutMs ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.e8853961", { p0: Math.ceil(entry.idleTimeoutMs / 1000) }) : (` · 无输出超时：${Math.ceil(entry.idleTimeoutMs / 1000)}s`)) : ''}`,
    `traceSessionId：${entry.traceSessionId || (globalThis.__dshTavernT?.("common.72077749") ?? "无")}`,
    (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.397d39e4", { p0: s.attempts || 0, p1: s.frameCount || 0, p2: s.validChunks || 0, p3: s.emptyChunks || 0, p4: s.reasoningChars || 0, p5: s.textChars || 0, p6: s.toolCallDeltas || 0, p7: s.toolCallsCount || 0 }) : (`帧统计：attempts=${s.attempts || 0}, frames=${s.frameCount || 0}, valid=${s.validChunks || 0}, empty=${s.emptyChunks || 0}, reasoningChars=${s.reasoningChars || 0}, textChars=${s.textChars || 0}, toolCallDeltas=${s.toolCallDeltas || 0}, toolCalls=${s.toolCallsCount || 0}`))
  ]
  if (entry.error) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6b958b1b", { p0: entry.errorCode ? ` [${entry.errorCode}]` : '', p1: entry.error }) : (`错误${entry.errorCode ? ` [${entry.errorCode}]` : ''}：${entry.error}`)))
  if (entry.finishReasons && entry.finishReasons.length > 0) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6532d4af", { p0: entry.finishReasons.join(' | ') }) : (`结束原因：${entry.finishReasons.join(' | ')}`)))
  if (entry.reasoning) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6a16f65a", { p0: entry.reasoning }) : ('\n--- 模型思考过程 (reasoning) ---\n' + entry.reasoning)))
  if (entry.text) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.4ed7f0fe", { p0: entry.text }) : ('\n--- 模型正文输出 (text) ---\n' + entry.text)))
  if (entry.partialToolCalls && entry.partialToolCalls.length > 0) {
    lines.push((globalThis.__dshTavernT?.("plotCompassPanel.77ea7308") ?? "\n--- 未闭合的工具调用流式参数 ---"))
    for (const pt of entry.partialToolCalls) {
      lines.push(`[${pt.name}] (${pt.totalChars || 0} chars)\n${pt.argumentsText || (globalThis.__dshTavernT?.("plotCompassPanel.9e1138c9") ?? "(空)")}`)
    }
  }
  if (entry.toolCalls && entry.toolCalls.length > 0) {
    lines.push((globalThis.__dshTavernT?.("plotCompassPanel.c0442b10") ?? "\n--- 工具调用记录 ---"))
    for (const tc of entry.toolCalls) {
      lines.push(`[${tc.name}] ${tc.ok ? 'OK' : 'REJECT/ERR'} (${tc.durationMs || 0}ms)`)
      if (tc.argsPreview) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6826115d", { p0: tc.argsPreview }) : ('入参：\n' + tc.argsPreview)))
      if (tc.error) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.a7a4f376", { p0: tc.error }) : ('错误：' + tc.error)))
      else if (tc.resultPreview) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b9a92b85", { p0: tc.resultPreview }) : ('返回：' + tc.resultPreview)))
    }
  }
  if (entry.events && entry.events.length > 0) {
    lines.push((globalThis.__dshTavernT?.("plotCompassPanel.31f8be70") ?? "\n--- 事件时间线 ---"))
    for (const ev of entry.events) {
      lines.push(`+${ev.offsetMs}ms [${ev.kind}] ${ev.detail}`)
    }
  }
  return lines.join('\n')
}

function PcDebugLogViewer({
  logs,
  selectedId,
  onSelectId,
  loading = false,
  onRefresh,
  onClear,
  onCopy,
  onOpenTrace,
  onClose,
  compact = false
}) {
  const list = Array.isArray(logs) ? logs : []
  const current = list.find(item => item && item.id === selectedId) || list[0] || null
  if (!current) {
    return h('div', { className: compact ? 'pc-debug-drawer' : '' },
      h('p', { className: 'pc-hint' }, loading ? (globalThis.__dshTavernT?.("plotCompassPanel.03506d65") ?? "正在加载调试日志…") : (globalThis.__dshTavernT?.("plotCompassPanel.60ab5633") ?? "本局暂无剧情罗盘执行记录；执行一次推演、脑暴或拆书后会在此展示实际输出与事件明细。")))
  }
  const s = current.stats || {}
  const modelLabel = current.model
    ? [current.model.provider, current.model.model, current.model.reasoningEffort ? `(${current.model.reasoningEffort})` : ''].filter(Boolean).join(' / ')
    : (globalThis.__dshTavernT?.("plotCompassPanel.8b230360") ?? "未知模型")
  const isZeroOutputFailure = current.status === 'failed'
    && (s.validChunks || 0) === 0
    && !current.reasoning
    && !current.text
    && (!current.toolCalls || current.toolCalls.length === 0)
    && (!current.partialToolCalls || current.partialToolCalls.length === 0)
  const hasActualOutput = Boolean(
    current.reasoning
    || current.text
    || (current.toolCalls && current.toolCalls.length > 0)
    || (current.partialToolCalls && current.partialToolCalls.length > 0)
  )

  return h('div', { className: compact ? 'pc-debug-drawer' : '', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.ac65f76b") ?? "剧情罗盘调试日志") },
    h('div', { className: 'pc-debug-head' },
      list.length > 1
        ? h('div', { className: 'pc-debug-tabs', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.73d47714") ?? "最近运行记录") },
            list.map((entry, idx) => h('button', {
              key: entry.id || idx,
              type: 'button',
              className: 'pc-debug-run-chip'
                + (entry.id === current.id ? ' is-active' : '')
                + (entry.status === 'failed' ? ' is-failed' : ''),
              onClick: () => onSelectId && onSelectId(entry.id)
            }, `${pcDebugScopeLabel(entry.scope)} · ${pcDebugStatusLabel(entry.status)} · ${pcFormatClock(entry.startedAt)}`)))
        : h('strong', { style: { fontSize: '12px' } }, `${pcDebugScopeLabel(current.scope)} · ${pcDebugStatusLabel(current.status)} · ${pcFormatClock(current.startedAt)}`),
      h('div', { className: 'pc-btn-row' },
        onCopy ? h(PcBtn, { small: true, onClick: () => onCopy(current) }, (globalThis.__dshTavernT?.("plotCompassPanel.c4a79c3a") ?? "复制日志")) : null,
        current.traceSessionId && onOpenTrace
          ? h(PcBtn, { small: true, onClick: () => onOpenTrace(current.traceSessionId) }, (globalThis.__dshTavernT?.("common.86ff6f36") ?? "查看轨迹"))
          : null,
        onRefresh ? h(PcBtn, { small: true, disabled: loading, onClick: onRefresh }, loading ? (globalThis.__dshTavernT?.("common.300ee3de") ?? "加载中…") : (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")) : null,
        onClear ? h(PcBtn, { small: true, onClick: onClear }, (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空")) : null,
        onClose ? h('button', {
          type: 'button',
          className: 'pc-alert-close',
          'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.9c1ac340") ?? "收起调试日志"),
          title: (globalThis.__dshTavernT?.("plotCompassPanel.9c1ac340") ?? "收起调试日志"),
          onClick: onClose
        }, '×') : null)),

    h('div', { className: 'pc-debug-meta' },
      h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.7ac64a2b") ?? "模型："), h('code', null, modelLabel)),
      h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.c8b22316") ?? "耗时："), h('code', null, pcFormatDurationMs(current.durationMs))),
      h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.7e2a75c6") ?? "首字："), h('code', null, current.firstOutputMs === null ? (globalThis.__dshTavernT?.("plotCompassPanel.9b4554b1") ?? "未收到") : pcFormatDurationMs(current.firstOutputMs))),
      current.idleTimeoutMs ? h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.2ab037e9") ?? "超时上限："), h('code', null, Math.ceil(current.idleTimeoutMs / 1000) + 's')) : null,
      h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.dceeb094") ?? "帧统计："), h('code', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c990f4e3", { p0: s.attempts || 0, p1: s.validChunks || 0, p2: s.emptyChunks || 0 }) : (`尝试 ${s.attempts || 0} / 有效块 ${s.validChunks || 0} / 空白块 ${s.emptyChunks || 0}`)))),
      h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.d0d8f33c") ?? "输出量："), h('code', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ca96e8cc", { p0: s.reasoningChars || 0, p1: s.textChars || 0, p2: s.toolCallsCount || 0 }) : (`思考 ${s.reasoningChars || 0} 字 · 正文 ${s.textChars || 0} 字 · 工具 ${s.toolCallsCount || 0} 次`)))),
      current.traceSessionId ? h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.aa4fb641") ?? "轨迹 ID："), h('code', null, current.traceSessionId)) : null),

    current.error ? h('div', { className: 'pc-debug-diagnosis' },
      h('strong', null, current.errorCode ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.4886ce34", { p0: current.errorCode }) : (`错误 [${current.errorCode}]：`)) : (globalThis.__dshTavernT?.("plotCompassPanel.43a2e1ab") ?? "错误：")),
      current.error) : null,

    isZeroOutputFailure ? h('div', { className: 'pc-debug-diagnosis' },
      (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ba9fe3e4", { p0: s.frameCount || 0, p1: s.emptyChunks || 0 }) : (`本次调用未收到模型返回的任何有效文本、思考或工具参数（共收到 ${s.frameCount || 0} 帧，其中空白/心跳帧 ${s.emptyChunks || 0} 帧）。常见原因：上游 API 排队过久、中转网关阻塞、或隐藏思考模型静默思考时间超过当前无输出超时上限（可在「设置 → 无输出超时上限」调高至 8–10 分钟）。`))) : null,

    !hasActualOutput && !isZeroOutputFailure
      ? h('p', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.8dba986b") ?? "本次运行未捕获到流式文本、思考或工具输出。"))
      : null,

    current.reasoning ? h('details', { className: 'pc-debug-block', open: current.status === 'failed' },
      h('summary', null, `模型思考过程（${s.reasoningChars || current.reasoning.length} 字${current.reasoningTruncated ? (globalThis.__dshTavernT?.("requestContext.ea05c5bb") ?? "，已截断") : ''}）`),
      h('pre', { className: 'pc-debug-pre' }, current.reasoning)) : null,

    current.text ? h('details', { className: 'pc-debug-block', open: current.status === 'failed' },
      h('summary', null, `模型实际正文输出（${s.textChars || current.text.length} 字${current.textTruncated ? (globalThis.__dshTavernT?.("requestContext.ea05c5bb") ?? "，已截断") : ''}）`),
      h('pre', { className: 'pc-debug-pre' }, current.text)) : null,

    current.partialToolCalls && current.partialToolCalls.length > 0
      ? h('details', { className: 'pc-debug-block', open: true },
          h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.2c51145f", { p0: current.partialToolCalls.length }) : (`未闭合/流式工具调用参数（${current.partialToolCalls.length} 个）`))),
          current.partialToolCalls.map((pt, idx) => h('div', { key: idx, className: 'pc-debug-tool' },
            h('strong', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6343084c", { p0: pt.name, p1: pt.totalChars || 0 }) : (`${pt.name}（已输出 ${pt.totalChars || 0} 字符）`))),
            h('pre', { className: 'pc-debug-pre' }, pt.argumentsText || (globalThis.__dshTavernT?.("plotCompassPanel.9e1138c9") ?? "(空)")))))
      : null,

    current.toolCalls && current.toolCalls.length > 0
      ? h('details', { className: 'pc-debug-block', open: current.status === 'failed' },
          h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.0ae0fff6", { p0: current.toolCalls.length }) : (`工具调用记录（${current.toolCalls.length} 次）`))),
          current.toolCalls.map((tc, idx) => h('div', { key: idx, className: 'pc-debug-tool' },
            h('div', null,
              h('strong', null, `${tc.name}`),
              ` · ${tc.ok ? (globalThis.__dshTavernT?.("plotCompassPanel.88b512b0") ?? "✓ 成功") : (globalThis.__dshTavernT?.("plotCompassPanel.022e4bca") ?? "✕ 拒绝/失败")} · ${tc.durationMs || 0}ms`),
            tc.error ? h('div', { style: { color: '#d94f4f', marginTop: '2px' } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.a7a4f376", { p0: tc.error }) : ('错误：' + tc.error))) : null,
            tc.argsPreview ? h('pre', { className: 'pc-debug-pre' }, tc.argsPreview) : null,
            tc.resultPreview ? h('pre', { className: 'pc-debug-pre' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b9a92b85", { p0: tc.resultPreview }) : ('返回：' + tc.resultPreview))) : null)))
      : null,

    current.events && current.events.length > 0
      ? h('details', { className: 'pc-debug-block', open: isZeroOutputFailure },
          h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.d7a67fb0", { p0: current.events.length }) : (`事件时间线（${current.events.length} 条）`))),
          h('ul', { className: 'pc-debug-events' },
            current.events.map((ev, idx) => h('li', { key: idx },
              h('span', { className: 'is-time' }, '+' + pcFormatDurationMs(ev.offsetMs)),
              h('span', null, `[${ev.kind}] ${ev.detail}`)))))
      : null)
}

function PlotCompassPanel({ ui, gameId, visible = true, openTrace }) {
  const sessionId = String(gameId || '')
  const { state, setState, refresh } = usePlotCompassState(ui, sessionId)
  const canOpenScriptLibrary = Boolean(ui && typeof ui.openPanel === 'function')

  const [panelTab, setPanelTab] = useState('routes')
  const [overviewHelpOpen, setOverviewHelpOpen] = useState(false)
  const overviewHelpRef = pcUseRef(null)
  const [activeHorizon, setActiveHorizon] = useState('shortTerm')
  const [guidance, setGuidance] = useState('')
  const [editingArchetypes, setEditingArchetypes] = useState(false)
  const [archetypeDraft, setArchetypeDraft] = useState('')
  const [selectedArchetypes, setSelectedArchetypes] = useState([])
  const [editingGoal, setEditingGoal] = useState(false)
  const [goalHorizonDraft, setGoalHorizonDraft] = useState('shortTerm')
  const [goalTextDraft, setGoalTextDraft] = useState('')
  const [editingDirective, setEditingDirective] = useState(false)
  const [directiveDraft, setDirectiveDraft] = useState('')
  const [peekedCards, setPeekedCards] = useState({})
  const [focusedRoute, setFocusedRoute] = useState(null)
  const [digestExpanded, setDigestExpanded] = useState(true)
  const [focusedDigestOpen, setFocusedDigestOpen] = useState(false)
  const [brainstormHelpOpen, setBrainstormHelpOpen] = useState(false)
  const brainstormHelpRef = pcUseRef(null)
  const chatFeedRef = pcUseRef(null)
  const [predictedSuggestions, setPredictedSuggestions] = useState({ contextKey: '', items: [], updatedAt: 0, loading: false })
  const suggestionReqSeqRef = pcUseRef(0)
  const suggestionInflightKeyRef = pcUseRef('')
  const failedSuggestionKeysRef = pcUseRef(new Set())
  const [confirmingFresh, setConfirmingFresh] = useState(false)
  const [busyAction, setBusyAction] = useState('')
  const [localError, setLocalError] = useState('')
  const [localNotice, setLocalNotice] = useState('')
  const [localNoticeTone, setLocalNoticeTone] = useState('info')
  const [dismissedTaskErrorSig, setDismissedTaskErrorSig] = useState('')
  const [dismissedNovelErrorSig, setDismissedNovelErrorSig] = useState('')
  const [lastSuggestionError, setLastSuggestionError] = useState({ contextKey: '', message: '' })
  const [pickingIndependentModel, setPickingIndependentModel] = useState(false)
  const [modelCatalog, setModelCatalog] = useState([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [modelReasoning, setModelReasoning] = useState({ key: '', value: null, error: '' })
  const [pickingCustomPreset, setPickingCustomPreset] = useState(false)
  const [presetCatalog, setPresetCatalog] = useState({ presets: [], gamePresetPath: '', gamePresetTitle: '' })
  const [presetCatalogLoading, setPresetCatalogLoading] = useState(false)
  const [customIntervalOpen, setCustomIntervalOpen] = useState(false)
  const [intervalDraft, setIntervalDraft] = useState('')
  const [customMaxRoutesOpen, setCustomMaxRoutesOpen] = useState(false)
  const [maxRoutesDraft, setMaxRoutesDraft] = useState(String(PC_MAX_ROUTES_DEFAULT))
  const [novelAddMode, setNovelAddMode] = useState('')
  const [novelSources, setNovelSources] = useState([])
  const [novelSourcesLoading, setNovelSourcesLoading] = useState(false)
  const [selectedScriptPath, setSelectedScriptPath] = useState('')
  const [scriptTitleDraft, setScriptTitleDraft] = useState('')
  const [scriptBatchDepth, setScriptBatchDepth] = useState(4)
  const [scriptStartChunkDraft, setScriptStartChunkDraft] = useState('')
  const [pasteTitleDraft, setPasteTitleDraft] = useState('')
  const [pasteTextDraft, setPasteTextDraft] = useState('')
  const [bindAfterAnalyze, setBindAfterAnalyze] = useState(true)
  const [expandedBlueprintId, setExpandedBlueprintId] = useState('')
  const [cursorUnitsOpen, setCursorUnitsOpen] = useState(false)
  const [confirmDeleteBpId, setConfirmDeleteBpId] = useState('')
  const [debugDrawerOpen, setDebugDrawerOpen] = useState(false)
  const [selectedDebugLogId, setSelectedDebugLogId] = useState('')
  const [fullDebugLogs, setFullDebugLogs] = useState(null)
  const [loadingDebugLogs, setLoadingDebugLogs] = useState(false)
  const toastTimer = pcUseRef(null)

  useEffect(() => {
    setFullDebugLogs(null)
    setSelectedDebugLogId('')
    setDebugDrawerOpen(false)
  }, [sessionId])

  useEffect(() => { pcRevealHelp(overviewHelpOpen, overviewHelpRef.current) }, [overviewHelpOpen])

  function notify(message, tone = 'info') {
    const text = String(message || '')
    setLocalNotice(text)
    setLocalNoticeTone(tone === 'alert' ? 'alert' : 'info')
    if (toastTimer.current && typeof clearTimeout === 'function') clearTimeout(toastTimer.current)
    if (text && typeof setTimeout === 'function') {
      toastTimer.current = setTimeout(() => {
        setLocalNotice(prev => (prev === text ? '' : prev))
      }, tone === 'alert' ? 6000 : 4200)
    }
  }

  useEffect(() => () => {
    if (toastTimer.current && typeof clearTimeout === 'function') clearTimeout(toastTimer.current)
  }, [])

  const compass = state.plotCompass || pcEmptyCompass()
  const compassEnabled = state.enabled === true
  const compassModel = state.modelSelection || 'background'
  const compassModelIsObject = Boolean(compassModel && typeof compassModel === 'object')
  const compassModelMode = compassModelIsObject ? 'independent' : (compassModel === 'foreground' ? 'foreground' : 'background')
  const compassModelKey = compassModelIsObject ? JSON.stringify({ provider: compassModel.provider, model: compassModel.model }) : ''
  const task = state.plotCompassTask || { status: 'idle', scope: 'all', error: '' }
  const isRunning = task.status === 'running'
  const isChatRunning = isRunning && task.scope === 'chat'
  const activeChatStream = isChatRunning && state.chatStream && typeof state.chatStream === 'object'
    ? state.chatStream
    : null
  const activeChatStreamText = activeChatStream && typeof activeChatStream.text === 'string' ? activeChatStream.text : ''
  const activeChatStreamToolStatus = activeChatStream && typeof activeChatStream.toolStatus === 'string' ? activeChatStream.toolStatus : ''
  const active = pcActiveCompassSummary(compass)
  const novelBlueprints = Array.isArray(state.novelBlueprints) ? state.novelBlueprints : []
  const novelTask = state.novelBlueprintTask || { status: 'idle', blueprintId: '', title: '', progressText: '', error: '' }
  const isNovelRunning = novelTask.status === 'running'
  const scriptLibraryAvailable = state.scriptLibraryAvailable === true
  const novelRef = (compass.novelRef && typeof compass.novelRef === 'object')
    ? compass.novelRef
    : pcEmptyCompass().novelRef
  const selectedBlueprint = novelRef.blueprintId
    ? (novelBlueprints.find(bp => bp && bp.id === novelRef.blueprintId) || null)
    : null
  const missingSelectedBlueprint = Boolean(novelRef.blueprintId && !selectedBlueprint)
  const novelModeOpt = PC_NOVEL_MODES.find(opt => opt.key === novelRef.mode) || PC_NOVEL_MODES[0]
  const novelWeightOpt = PC_NOVEL_WEIGHTS.find(opt => opt.key === novelRef.weight) || PC_NOVEL_WEIGHTS[1]
  const novelUnits = Array.isArray(selectedBlueprint?.units) ? selectedBlueprint.units : []
  const safeCursorUnit = novelUnits.length > 0
    ? Math.max(0, Math.min(novelUnits.length - 1, Number(novelRef.cursorUnit) || 0))
    : 0
  const currentNovelUnit = novelUnits.length > 0 ? novelUnits[safeCursorUnit] : null
  const rawGoal = compass.goal && typeof compass.goal === 'object'
    ? compass.goal
    : { enabled: false, horizon: 'shortTerm', text: '' }
  const savedGoalText = String(rawGoal.text || '').trim()
  const hasSavedGoal = Boolean(savedGoalText)
  const savedGoalHorizonOpt = PC_GOAL_HORIZON_OPTIONS.find(opt => opt.key === rawGoal.horizon) || PC_GOAL_HORIZON_OPTIONS[0]
  const activeGoal = pcActiveGoal(compass)
  const goalDraftHorizonOpt = PC_GOAL_HORIZON_OPTIONS.find(opt => opt.key === goalHorizonDraft) || PC_GOAL_HORIZON_OPTIONS[0]
  const hasAnyRoutes = (compass.shortTerm?.length || 0) > 0 || (compass.midTerm?.length || 0) > 0 || (compass.longTerm?.length || 0) > 0
  const currentStrength = PC_STRENGTH_OPTIONS.some(opt => opt.key === compass.strength) ? compass.strength : 'guided'
  const currentStrengthOption = PC_STRENGTH_OPTIONS.find(opt => opt.key === currentStrength) || PC_STRENGTH_OPTIONS[1]
  const currentPace = compass.pace || 'natural'
  const currentPaceOption = PC_PACE_OPTIONS.find(opt => opt.key === currentPace) || PC_PACE_OPTIONS[1]
  const stalledTurns = Math.max(0, Number(compass.stalledTurns) || 0)
  const activeStage = active.shortTerm && Array.isArray(active.shortTerm.beats)
    ? active.shortTerm.beats.find(step => step && !step.done) || null
    : null
  const activeStageTurns = pcStageTurns(activeStage)
  // 与正文注入一致：超出预计轮数才加压，旧版节拍按连续 2 轮。
  const stallThreshold = Math.max(2, activeStageTurns)
  const blindBox = compass.blindBox === true
  const rawAttachPreset = compass.attachPreset
  const attachPresetIsObject = Boolean(rawAttachPreset && typeof rawAttachPreset === 'object' && rawAttachPreset.path)
  const attachPresetMode = attachPresetIsObject ? 'custom' : (rawAttachPreset === 'game' ? 'game' : 'off')
  const attachPresetPath = attachPresetIsObject ? String(rawAttachPreset.path) : ''
  const customDirective = String(compass.customDirective || '')
  const autoUpdateInterval = Number.isInteger(Number(compass.autoUpdateInterval)) && Number(compass.autoUpdateInterval) >= 0
    ? Math.min(100, Number(compass.autoUpdateInterval))
    : 0
  const isPresetAutoUpdateInterval = PC_AUTO_UPDATE_PRESETS.some(opt => opt.value === autoUpdateInterval)
  const maxRoutes = Number.isInteger(Number(compass.maxRoutes)) && Number(compass.maxRoutes) >= PC_MAX_ROUTES_MIN
    ? Math.min(PC_MAX_ROUTES_MAX, Number(compass.maxRoutes))
    : PC_MAX_ROUTES_DEFAULT
  const isPresetMaxRoutes = PC_MAX_ROUTES_PRESETS.some(opt => opt.value === maxRoutes)
  const latestTurn = Number(state.latestAssistantTurn) || 0
  const basedOnTurn = Number(compass.basedOnTurn) || 0
  const sinceBaseTurns = Math.max(0, latestTurn - basedOnTurn)
  const remainingAutoUpdateFloors = Math.max(0, autoUpdateInterval - sinceBaseTurns)
  const autoUpdateHint = !compassEnabled
    ? (globalThis.__dshTavernT?.("plotCompassPanel.4e5e618f") ?? "当前罗盘已关闭，暂不触发")
    : (remainingAutoUpdateFloors === 0
      ? (globalThis.__dshTavernT?.("plotCompassPanel.28e19d6b") ?? "下轮结算后立即全局刷新")
      : (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.fbfb7c23", { p0: remainingAutoUpdateFloors }) : ('还差 ' + remainingAutoUpdateFloors + ' 楼全局刷新')))
  const chatHistory = Array.isArray(compass.chatHistory) ? compass.chatHistory : []
  const activeFocusedRoute = (() => {
    if (!focusedRoute || !focusedRoute.horizon || !focusedRoute.routeId) return null
    const list = Array.isArray(compass[focusedRoute.horizon]) ? compass[focusedRoute.horizon] : []
    const found = list.find(item => item && item.id === focusedRoute.routeId)
    if (!found) return null
    const horizonMeta = PC_HORIZON_META.find(m => m.key === focusedRoute.horizon) || PC_HORIZON_META[0]
    const steps = focusedRoute.horizon === 'shortTerm'
      ? (Array.isArray(found.beats) ? found.beats : [])
      : focusedRoute.horizon === 'midTerm'
        ? (Array.isArray(found.milestones) ? found.milestones : [])
        : []
    const doneCount = steps.filter(s => s && s.done).length
    const nextStep = steps.find(s => s && !s.done) || null
    const isPinned = Boolean(compass.pinned && compass.pinned[focusedRoute.horizon] === found.id)
    return { horizon: focusedRoute.horizon, horizonMeta, route: found, steps, doneCount, nextStep, isPinned }
  })()

  useEffect(() => { pcRevealHelp(brainstormHelpOpen, brainstormHelpRef.current) }, [brainstormHelpOpen])

  useEffect(() => {
    setLocalError('')
    setLocalNotice('')
    setEditingArchetypes(false)
    setEditingGoal(false)
    setEditingDirective(false)
    setConfirmingFresh(false)
    setPeekedCards({})
    setFocusedRoute(null)
    setDigestExpanded(true)
    setFocusedDigestOpen(false)
    setBrainstormHelpOpen(false)
    setPredictedSuggestions({ contextKey: '', items: [], updatedAt: 0, loading: false })
    suggestionReqSeqRef.current += 1
    suggestionInflightKeyRef.current = ''
    failedSuggestionKeysRef.current = new Set()
    setPickingIndependentModel(false)
    setPickingCustomPreset(false)
    setCustomIntervalOpen(false)
    setCustomMaxRoutesOpen(false)
    setNovelAddMode('')
    setExpandedBlueprintId('')
    setCursorUnitsOpen(false)
    setConfirmDeleteBpId('')
  }, [sessionId])

  async function loadScriptSources() {
    if (!ui || novelSourcesLoading) return
    setNovelSourcesLoading(true)
    setLocalError('')
    try {
      const res = await pcCall(ui, 'plot-compass:list-script-sources', {})
      const list = Array.isArray(res.sources) ? res.sources : []
      setNovelSources(list)
      if (list.length === 0) {
        setSelectedScriptPath('')
      } else if (!list.some(item => item && item.path === selectedScriptPath)) {
        setSelectedScriptPath(list[0].path || '')
      }
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setNovelSourcesLoading(false)
    }
  }

  async function loadPresetCatalog() {
    if (!ui || !sessionId || presetCatalogLoading) return
    setPresetCatalogLoading(true)
    try {
      const res = await pcCall(ui, 'plot-compass:preset-catalog', { gameId: sessionId })
      setPresetCatalog({
        presets: Array.isArray(res.presets) ? res.presets : [],
        gamePresetPath: String(res.gamePresetPath || ''),
        gamePresetTitle: String(res.gamePresetTitle || '')
      })
    } catch {
      // 读取预设列表失败时保持当前列表，不打断面板交互
    } finally {
      setPresetCatalogLoading(false)
    }
  }

  async function openScriptLibrary() {
    if (!canOpenScriptLibrary) {
      setLocalError((globalThis.__dshTavernT?.("plotCompassPanel.b0c3b2f1") ?? "当前宿主版本暂不支持直接跳转到剧本库，请从右侧栏手动切换「剧本库」。"))
      return
    }
    setLocalError('')
    try {
      const opened = await ui.openPanel(PC_RESOURCES_TAB_ID, sessionId)
      if (opened === false) {
        setLocalError((globalThis.__dshTavernT?.("plotCompassPanel.6fbb9a20") ?? "未能打开剧本库面板，请从右侧栏手动切换「剧本库」。"))
      }
    } catch (err) {
      setLocalError(String(err && err.message || err))
    }
  }

  const isVisible = visible !== false
  const prevVisibleRef = pcUseRef(isVisible)
  const panelFailureTrackerRef = pcUseRef({ gameId: '', ready: false, taskSig: '', novelSig: '' })
  const taskFailureSig = pcTaskFailureSig(task)
  const novelFailureSig = pcNovelFailureSig(novelTask)

  useEffect(() => {
    if (!sessionId || !isVisible) return
    pcMarkPanelVisible(sessionId, true)
    return () => { pcMarkPanelVisible(sessionId, false) }
  }, [sessionId, isVisible])

  useEffect(() => {
    const wasVisible = prevVisibleRef.current
    prevVisibleRef.current = isVisible
    if (!wasVisible && isVisible) {
      refresh()
      if (novelAddMode === 'script' && scriptLibraryAvailable) {
        loadScriptSources()
      }
    }
  }, [isVisible, novelAddMode, scriptLibraryAvailable])

  useEffect(() => {
    if (!sessionId) {
      panelFailureTrackerRef.current = { gameId: '', ready: false, taskSig: '', novelSig: '' }
      return
    }
    if (panelFailureTrackerRef.current.gameId !== sessionId) {
      panelFailureTrackerRef.current = { gameId: sessionId, ready: false, taskSig: '', novelSig: '' }
      setDismissedTaskErrorSig('')
      setDismissedNovelErrorSig('')
      setLastSuggestionError({ contextKey: '', message: '' })
    }
    if (!state.loaded) return
    const prev = panelFailureTrackerRef.current
    if (!prev.ready) {
      panelFailureTrackerRef.current = { gameId: sessionId, ready: true, taskSig: taskFailureSig, novelSig: novelFailureSig }
      return
    }
    if (taskFailureSig && taskFailureSig !== prev.taskSig) {
      setDismissedTaskErrorSig('')
      notify(pcTaskFailureTitle(task.scope) + '：' + pcSplitFailureDetail(pcTaskFailureDetail(task), 160).summary, 'alert')
    } else if (novelFailureSig && novelFailureSig !== prev.novelSig) {
      setDismissedNovelErrorSig('')
      notify((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.4358e67b", { p0: pcSplitFailureDetail(pcNovelFailureDetail(novelTask), 160).summary }) : ('小说拆书失败：' + pcSplitFailureDetail(pcNovelFailureDetail(novelTask), 160).summary)), 'alert')
    }
    panelFailureTrackerRef.current = { gameId: sessionId, ready: true, taskSig: taskFailureSig, novelSig: novelFailureSig }
  }, [sessionId, state.loaded, taskFailureSig, novelFailureSig])

  async function dismissFailure(kind) {
    if (kind === 'task' && taskFailureSig) setDismissedTaskErrorSig(taskFailureSig)
    if (kind === 'novel' && novelFailureSig) setDismissedNovelErrorSig(novelFailureSig)
    if (!ui || !sessionId) return
    try {
      const res = await pcCall(ui, 'plot-compass:dismiss-error', { gameId: sessionId, kind })
      if (res && typeof res === 'object') {
        setState(prev => ({
          ...prev,
          plotCompassTask: res.plotCompassTask || prev.plotCompassTask,
          novelBlueprintTask: res.novelBlueprintTask || prev.novelBlueprintTask
        }))
      }
    } catch {
      // 旧宿主无 dismiss-error 接口时保留本地隐藏态即可
    }
  }

  useEffect(() => {
    if (!ui || !sessionId || !isVisible) return
    if (panelTab === 'settings' || pickingCustomPreset) {
      loadPresetCatalog()
    }
  }, [ui, sessionId, isVisible, panelTab, pickingCustomPreset])

  async function updateNovelRef(patch, noticeText) {
    if (!sessionId || busyAction) return
    setBusyAction('novelRef')
    setLocalError('')
    try {
      const res = await pcCall(ui, 'plot-compass:set-novel-ref', { gameId: sessionId, ...patch })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      await refresh()
      if (noticeText) notify(noticeText)
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function runAnalyzeNovel(kind, overrideOptions) {
    if (!sessionId || busyAction || isNovelRunning) return
    const opts = overrideOptions && typeof overrideOptions === 'object' ? overrideOptions : {}
    setBusyAction('analyzeNovel')
    setLocalError('')
    setLocalNotice('')
    try {
      const parsedStartHuman = Number.parseInt(String(opts.startChunkHuman !== undefined ? opts.startChunkHuman : scriptStartChunkDraft).trim(), 10)
      const startChunk = opts.startChunk !== undefined
        ? Math.max(0, Math.trunc(Number(opts.startChunk) || 0))
        : (Number.isFinite(parsedStartHuman) && parsedStartHuman > 1 ? parsedStartHuman - 1 : 0)
      const payload = kind === 'paste'
        ? {
            gameId: sessionId,
            sourceKind: 'paste',
            title: String(opts.title !== undefined ? opts.title : pasteTitleDraft).trim(),
            text: String(opts.text !== undefined ? opts.text : pasteTextDraft),
            maxBatches: opts.maxBatches !== undefined ? opts.maxBatches : 'all',
            force: Boolean(opts.force),
            bindToGame: Boolean(opts.bindToGame !== undefined ? opts.bindToGame : bindAfterAnalyze)
          }
        : {
            gameId: sessionId,
            sourceKind: 'script',
            sourcePath: String(opts.sourcePath !== undefined ? opts.sourcePath : selectedScriptPath).trim(),
            title: String(opts.title !== undefined ? opts.title : scriptTitleDraft).trim(),
            startChunk,
            maxBatches: opts.maxBatches !== undefined ? opts.maxBatches : scriptBatchDepth,
            force: Boolean(opts.force),
            bindToGame: Boolean(opts.bindToGame !== undefined ? opts.bindToGame : bindAfterAnalyze)
          }
      const res = await pcCall(ui, 'plot-compass:analyze-novel', payload)
      if (res.reused) {
        notify((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.aaf0b7b3", { p0: res.blueprint?.title || '' }) : ('全局骨架库中已存在同版本骨架「' + (res.blueprint?.title || '') + '」，已直接复用。')))
      } else {
        notify((globalThis.__dshTavernT?.("plotCompassPanel.2a80c39d") ?? "已提交后台拆书任务，每完成一批会自动落盘更新全局叙事骨架库。"))
      }
      if (kind === 'paste' && !opts.force) {
        setPasteTitleDraft('')
        setPasteTextDraft('')
      }
      if (kind === 'script' && !opts.force) {
        setScriptStartChunkDraft('')
      }
      setNovelAddMode('')
      await refresh()
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function runContinueNovel(blueprintId, maxBatches) {
    if (!sessionId || busyAction || isNovelRunning || !blueprintId) return
    const batches = maxBatches !== undefined ? maxBatches : 1
    setBusyAction('continueNovel:' + blueprintId)
    setLocalError('')
    setLocalNotice('')
    try {
      const res = await pcCall(ui, 'plot-compass:continue-novel', {
        gameId: sessionId,
        blueprintId,
        maxBatches: batches
      })
      await refresh()
      if (res.alreadyComplete) {
        notify((globalThis.__dshTavernT?.("plotCompassPanel.c1472af8") ?? "该参考小说已全部拆解完毕（或已达单书单元上限）。"))
      } else {
        notify(batches === 'all' || Number(batches) > 1
          ? (globalThis.__dshTavernT?.("plotCompassPanel.b455ecb5") ?? "已提交连续续拆任务，每批拆完都会实时保存，随时可取消。")
          : (globalThis.__dshTavernT?.("plotCompassPanel.e2cb829d") ?? "已提交续拆任务，完成后将追加后续桥段单元。"))
      }
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function cancelNovelAnalyze() {
    if (busyAction) return
    setBusyAction('cancelNovel')
    setLocalError('')
    try {
      await pcCall(ui, 'plot-compass:cancel-novel', {})
      await refresh()
      notify((globalThis.__dshTavernT?.("plotCompassPanel.f214cd00") ?? "已取消小说拆书任务。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function deleteNovelBlueprint(blueprintId) {
    if (busyAction || !blueprintId) return
    setBusyAction('deleteNovel:' + blueprintId)
    setLocalError('')
    try {
      await pcCall(ui, 'plot-compass:delete-novel', { blueprintId })
      setConfirmDeleteBpId('')
      if (expandedBlueprintId === blueprintId) setExpandedBlueprintId('')
      await refresh()
      notify((globalThis.__dshTavernT?.("plotCompassPanel.c20650c9") ?? "已从全局骨架库删除该参考小说。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  useEffect(() => {
    setIntervalDraft(autoUpdateInterval > 0 ? String(autoUpdateInterval) : '')
    setCustomIntervalOpen(autoUpdateInterval > 0 && !PC_AUTO_UPDATE_PRESETS.some(opt => opt.value === autoUpdateInterval))
  }, [autoUpdateInterval, sessionId])

  useEffect(() => {
    setMaxRoutesDraft(String(maxRoutes))
    setCustomMaxRoutesOpen(!PC_MAX_ROUTES_PRESETS.some(opt => opt.value === maxRoutes))
  }, [maxRoutes, sessionId])

  useEffect(() => {
    if (!compassEnabled || (!pickingIndependentModel && !compassModelIsObject)) return
    let activeEffect = true
    setCatalogLoading(true)
    pcCall(ui, 'plot-compass:model-catalog', {}).then(result => {
      if (!activeEffect) return
      setModelCatalog(Array.isArray(result.modelCatalog) ? result.modelCatalog : [])
      setCatalogLoading(false)
    }, () => {
      if (activeEffect) setCatalogLoading(false)
    })
    return () => { activeEffect = false }
  }, [ui, compassEnabled, pickingIndependentModel, compassModelIsObject])

  useEffect(() => {
    if (!compassEnabled || !compassModelKey) return
    let activeEffect = true
    const parsed = JSON.parse(compassModelKey)
    pcCall(ui, 'plot-compass:model-reasoning', parsed).then(result => {
      if (activeEffect) setModelReasoning({ key: compassModelKey, value: result.reasoning || null, error: '' })
    }, err => {
      if (activeEffect) setModelReasoning({ key: compassModelKey, value: null, error: String(err && err.message || err) })
    })
    return () => { activeEffect = false }
  }, [ui, compassEnabled, compassModelKey])

  useEffect(() => {
    if (panelTab !== 'brainstorm') return
    const node = chatFeedRef.current
    if (node && typeof node.scrollHeight === 'number') {
      node.scrollTop = node.scrollHeight
    }
  }, [panelTab, chatHistory.length, isRunning, activeChatStreamText, activeChatStreamToolStatus])

  useEffect(() => {
    setDirectiveDraft(customDirective)
  }, [customDirective, sessionId])

  async function saveCompassModel(nextModel, message) {
    if (busyAction) return
    setBusyAction('model')
    setLocalError('')
    setLocalNotice('')
    try {
      const res = await pcCall(ui, 'plot-compass:set-model', { gameId: sessionId, model: nextModel })
      const savedModel = res.modelSelection || res.plotCompassModel
      if (savedModel) {
        setState(prev => ({ ...prev, modelSelection: savedModel }))
      }
      await refresh()
      setPickingIndependentModel(false)
      if (message) notify(message)
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  const idleTimeoutSec = Number(state.idleTimeoutSec) > 0 ? Number(state.idleTimeoutSec) : PC_IDLE_TIMEOUT_DEFAULT_SEC
  const stateDebugLogs = Array.isArray(state.debugLogs) ? state.debugLogs : []
  const activeDebugLogs = Array.isArray(fullDebugLogs) && fullDebugLogs.length >= stateDebugLogs.length
    ? fullDebugLogs
    : stateDebugLogs

  async function saveIdleTimeout(nextSec) {
    if (busyAction) return
    setBusyAction('idleTimeout')
    setLocalError('')
    setLocalNotice('')
    try {
      const res = await pcCall(ui, 'plot-compass:set-timeout', { gameId: sessionId, idleTimeoutSec: nextSec })
      const savedSec = Number(res && res.idleTimeoutSec) || nextSec
      setState(prev => ({ ...prev, idleTimeoutSec: savedSec }))
      notify((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.37adeff5", { p0: Math.round(savedSec / 60), p1: savedSec }) : (`已将剧情罗盘无输出超时调整为 ${Math.round(savedSec / 60)} 分钟（${savedSec} 秒，全局生效）。`)))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function loadFullDebugLogs() {
    if (!sessionId || loadingDebugLogs) return
    setLoadingDebugLogs(true)
    try {
      const res = await pcCall(ui, 'plot-compass:debug-logs', { gameId: sessionId })
      if (Array.isArray(res && res.debugLogs)) {
        setFullDebugLogs(res.debugLogs)
        setState(prev => ({ ...prev, debugLogs: res.debugLogs }))
      }
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setLoadingDebugLogs(false)
    }
  }

  async function clearDebugLogs() {
    if (!sessionId || busyAction) return
    setBusyAction('clearDebugLogs')
    try {
      await pcCall(ui, 'plot-compass:clear-debug-logs', { gameId: sessionId })
      setFullDebugLogs([])
      setSelectedDebugLogId('')
      setState(prev => ({ ...prev, debugLogs: [] }))
      notify((globalThis.__dshTavernT?.("plotCompassPanel.2884aadb") ?? "已清空本局剧情罗盘调试日志。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function copyDebugLog(entry) {
    const text = pcFormatDebugLogForCopy(entry)
    if (!text) return
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text)
        notify((globalThis.__dshTavernT?.("plotCompassPanel.20529e71") ?? "已复制完整调试日志到剪贴板。"))
        return
      }
    } catch {}
    notify((globalThis.__dshTavernT?.("plotCompassPanel.000190a6") ?? "当前环境不支持自动复制，请直接展开日志内容手动复制。"), 'alert')
  }

  async function openTraceSession(traceId) {
    const id = String(traceId || '').trim()
    if (!id) return
    if (typeof openTrace !== 'function') {
      setLocalError((globalThis.__dshTavernT?.("common.7770fe6e") ?? "当前界面无法打开子代理轨迹。"))
      return
    }
    try {
      await openTrace({ parentSessionId: sessionId, childSessionId: id, mode: 'unknown' })
    } catch (err) {
      setLocalError(String(err && err.message || err))
    }
  }

  function toggleDebugDrawer(preferredScope) {
    setDebugDrawerOpen(prev => {
      const next = !prev
      if (next) {
        if (preferredScope) {
          const hit = activeDebugLogs.find(item => item && item.scope === preferredScope)
          if (hit && hit.id) setSelectedDebugLogId(hit.id)
        }
        void loadFullDebugLogs()
      }
      return next
    })
  }

  async function toggleEnabled(nextEnabled) {
    if (!sessionId || busyAction) return
    setBusyAction('toggleEnabled')
    setLocalError('')
    setLocalNotice('')
    try {
      await pcCall(ui, 'plot-compass:set-enabled', { gameId: sessionId, enabled: Boolean(nextEnabled) })
      setState(prev => ({ ...prev, enabled: Boolean(nextEnabled) }))
      await refresh()
      notify(nextEnabled ? (globalThis.__dshTavernT?.("plotCompassPanel.133456ab") ?? "已开启剧情罗盘。") : (globalThis.__dshTavernT?.("plotCompassPanel.5ec73415") ?? "已关闭剧情罗盘，本局将不再注入提示词或自动演进，已有路线已保留。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function runGenerate(scope, customGuidance, options) {
    if (!sessionId || isRunning || busyAction) return
    const fresh = Boolean(options && options.fresh)
    setConfirmingFresh(false)
    setBusyAction('generate:' + scope)
    setLocalError('')
    setLocalNotice('')
    try {
      const text = customGuidance !== undefined ? customGuidance : guidance
      await pcCall(ui, 'plot-compass:generate', {
        gameId: sessionId,
        scope: scope || 'all',
        guidance: String(text || '').trim(),
        fresh
      })
      await refresh()
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  function openBrainstormForRoute(horizon, route) {
    if (!route || !route.id) return
    setFocusedRoute({ horizon, routeId: route.id })
    setFocusedDigestOpen(false)
    setPanelTab('brainstorm')
  }

  function buildFocusedRouteContext(info) {
    if (!info || !info.route) return ''
    const { horizonMeta, route, nextStep } = info
    const parts = [
      (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.089c40cf", { p0: horizonMeta.label, p1: route.tag ? '〔' + route.tag + '〕' : '', p2: route.title }) : ('【围绕路线讨论：' + horizonMeta.label + ' · ' + (route.tag ? '〔' + route.tag + '〕' : '') + route.title + '】'))
    ]
    if (nextStep && nextStep.text) {
      parts.push((globalThis.__dshTavernT?.("plotCompassPanel.e3bc0b9e") ?? "当前节拍：") + nextStep.text + (nextStep.friction ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.20bc561d", { p0: nextStep.friction }) : ('（阻力：' + nextStep.friction + '）')) : ''))
    }
    return parts.join('\n')
  }

  const focusedRouteRef = activeFocusedRoute
    ? { horizon: activeFocusedRoute.horizon, routeId: activeFocusedRoute.route.id }
    : null
  const currentSuggestionKey = pcBrainstormSuggestionContextKey(compass, latestTurn, focusedRouteRef)
  const savedSuggestions = compass.brainstormSuggestions && typeof compass.brainstormSuggestions === 'object'
    ? compass.brainstormSuggestions
    : null
  const savedSuggestionItems = savedSuggestions && savedSuggestions.contextKey === currentSuggestionKey && Array.isArray(savedSuggestions.items) && savedSuggestions.items.length > 0
    ? savedSuggestions.items
    : null
  const localSuggestionItems = predictedSuggestions.contextKey === currentSuggestionKey && Array.isArray(predictedSuggestions.items) && predictedSuggestions.items.length > 0
    ? predictedSuggestions.items
    : null
  const localSuggestionTs = Number(predictedSuggestions.updatedAt) || 0
  const savedSuggestionTs = Number(savedSuggestions && savedSuggestions.updatedAt) || 0
  const liveSuggestionItems = (localSuggestionItems && (!savedSuggestionItems || localSuggestionTs >= savedSuggestionTs))
    ? localSuggestionItems
    : savedSuggestionItems
  const isPredictingSuggestions = predictedSuggestions.loading && predictedSuggestions.contextKey === currentSuggestionKey

  async function requestBrainstormSuggestions(options) {
    const force = Boolean(options && options.force)
    if (!ui || !sessionId || !compassEnabled) return
    const targetKey = currentSuggestionKey
    if (!force && suggestionInflightKeyRef.current === targetKey) return
    const reqSeq = ++suggestionReqSeqRef.current
    suggestionInflightKeyRef.current = targetKey
    if (force) failedSuggestionKeysRef.current.delete(targetKey)
    setPredictedSuggestions(prev => ({
      contextKey: targetKey,
      items: prev.contextKey === targetKey ? prev.items : [],
      updatedAt: prev.contextKey === targetKey ? prev.updatedAt : 0,
      loading: true
    }))
    try {
      const res = await pcCall(ui, 'plot-compass:suggest-brainstorm', {
        gameId: sessionId,
        focusedRoute: focusedRouteRef,
        force
      })
      if (suggestionReqSeqRef.current !== reqSeq) return
      const items = Array.isArray(res && res.suggestions && res.suggestions.items) ? res.suggestions.items : []
      const respKey = String((res && res.suggestions && res.suggestions.contextKey) || targetKey)
      const respTs = Number(res && res.suggestions && res.suggestions.updatedAt) || Date.now()
      if (items.length > 0) {
        failedSuggestionKeysRef.current.delete(targetKey)
        setLastSuggestionError(prev => (prev.contextKey === targetKey ? { contextKey: '', message: '' } : prev))
        setPredictedSuggestions({ contextKey: respKey, items, updatedAt: respTs, loading: false })
      } else {
        if (!res || res.status !== 'aborted') failedSuggestionKeysRef.current.add(targetKey)
        const reason = String((res && res.error) || '').trim()
          || (res && res.status === 'unavailable'
            ? (globalThis.__dshTavernT?.("plotCompassPanel.4d9fc22f") ?? "请先配置可用的剧情罗盘模型（或前台/后台模型）")
            : res && res.status === 'empty'
              ? (globalThis.__dshTavernT?.("plotCompassPanel.0cf86c9f") ?? "模型未返回有效的快捷灵感建议，请重试")
              : (globalThis.__dshTavernT?.("plotCompassPanel.3c01fccd") ?? "实时建议生成失败，请重试"))
        if (!res || res.status !== 'aborted') {
          setLastSuggestionError({ contextKey: targetKey, message: reason })
          if (force) {
            setLocalError((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3b77efca", { p0: reason }) : ('脑暴实时建议生成失败：' + reason)))
            notify((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3b77efca", { p0: reason }) : ('脑暴实时建议生成失败：' + reason)), 'alert')
          }
        }
        setPredictedSuggestions(prev => ({
          contextKey: targetKey,
          items: prev.contextKey === targetKey ? prev.items : [],
          updatedAt: prev.contextKey === targetKey ? prev.updatedAt : 0,
          loading: false
        }))
      }
    } catch (err) {
      if (suggestionReqSeqRef.current !== reqSeq) return
      failedSuggestionKeysRef.current.add(targetKey)
      const reason = String(err && err.message || err || '').trim() || (globalThis.__dshTavernT?.("plotCompassPanel.3c01fccd") ?? "实时建议生成失败，请重试")
      setLastSuggestionError({ contextKey: targetKey, message: reason })
      if (force) {
        setLocalError((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3b77efca", { p0: reason }) : ('脑暴实时建议生成失败：' + reason)))
        notify((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3b77efca", { p0: reason }) : ('脑暴实时建议生成失败：' + reason)), 'alert')
      }
      setPredictedSuggestions(prev => ({
        contextKey: targetKey,
        items: prev.contextKey === targetKey ? prev.items : [],
        updatedAt: prev.contextKey === targetKey ? prev.updatedAt : 0,
        loading: false
      }))
    } finally {
      if (suggestionReqSeqRef.current === reqSeq && suggestionInflightKeyRef.current === targetKey) {
        suggestionInflightKeyRef.current = ''
      }
    }
  }

  useEffect(() => {
    if (!ui || !sessionId || !state.loaded || !compassEnabled || !isVisible || panelTab !== 'brainstorm') return
    if (isRunning) return
    if (savedSuggestionItems || localSuggestionItems) return
    if (failedSuggestionKeysRef.current.has(currentSuggestionKey)) return
    requestBrainstormSuggestions({ force: false })
  }, [
    ui,
    sessionId,
    state.loaded,
    compassEnabled,
    isVisible,
    panelTab,
    isRunning,
    currentSuggestionKey,
    Boolean(savedSuggestionItems),
    Boolean(localSuggestionItems)
  ])

  async function sendCompassChat(overrideText) {
    const rawText = String(overrideText !== undefined ? overrideText : guidance).trim()
    if (!rawText || !sessionId || isRunning || busyAction) return
    const focusPrefix = activeFocusedRoute ? buildFocusedRouteContext(activeFocusedRoute) : ''
    const payloadText = focusPrefix ? focusPrefix + '\n' + rawText : rawText
    setBusyAction('chat')
    setLocalError('')
    setLocalNotice('')
    if (overrideText === undefined) setGuidance('')
    try {
      await pcCall(ui, 'plot-compass:chat', {
        gameId: sessionId,
        message: payloadText,
        focusedRoute: focusedRouteRef
      })
      await refresh()
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function clearCompassChatHistory() {
    if (!sessionId || isRunning || busyAction) return
    setBusyAction('clearChat')
    setLocalError('')
    try {
      const res = await pcCall(ui, 'plot-compass:clear-chat', { gameId: sessionId })
      suggestionReqSeqRef.current += 1
      suggestionInflightKeyRef.current = ''
      failedSuggestionKeysRef.current = new Set()
      setPredictedSuggestions({ contextKey: '', items: [], updatedAt: 0, loading: false })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      await refresh()
      notify((globalThis.__dshTavernT?.("plotCompassPanel.98d4bf4c") ?? "已清空脑暴对话记录。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function applyBrainstormIdea(scope, ideaText) {
    const target = scope === 'shortTerm' || scope === 'midTerm' || scope === 'longTerm' ? scope : 'all'
    const focusLine = activeFocusedRoute
      ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.a5fd8f47", { p0: activeFocusedRoute.route.title }) : ('重点围绕路线「' + activeFocusedRoute.route.title + '」进行更新与细化：\n'))
      : ''
    const promptText = (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.64d1f263", { p0: focusLine, p1: String(ideaText || '').slice(0, 680) }) : ('请严格围绕我们刚才在罗盘对话里讨论通过的以下思路，直接生成并更新正式的多分支路线规划：\n' + focusLine + String(ideaText || '').slice(0, 680)))
    if (target !== 'all') setActiveHorizon(target)
    setPanelTab('routes')
    await runGenerate(target, promptText)
  }

  async function applyIdeaAsDirective(ideaText) {
    const compact = String(ideaText || '').replace(/\s+/g, ' ').trim().slice(0, 220)
    if (!compact) return
    setDirectiveDraft(compact)
    await savePreferences({ customDirective: compact }, (globalThis.__dshTavernT?.("plotCompassPanel.20b9db8e") ?? "已将脑暴思路写入「微调引导」（下轮正文立即生效）"))
  }

  async function cancelGenerate() {
    if (!sessionId) return
    setBusyAction('cancel')
    setLocalError('')
    try {
      await pcCall(ui, 'plot-compass:cancel', { gameId: sessionId })
      await refresh()
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function togglePin(horizon, route) {
    if (!sessionId || busyAction) return
    setBusyAction('pin:' + route.id)
    setLocalError('')
    setLocalNotice('')
    try {
      const wasPinned = compass.pinned && compass.pinned[horizon] === route.id
      const res = await pcCall(ui, 'plot-compass:pin', { gameId: sessionId, horizon, routeId: route.id })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      await refresh()
      notify(wasPinned
        ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3cc42ba9", { p0: route.title }) : ('已取消锚定「' + route.title + '」'))
        : (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b0475068", { p0: route.title, p1: currentStrengthOption.label }) : ('已点亮「' + route.title + '」，将按「' + currentStrengthOption.label + '」力度牵引后续正文与候选项。')))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function toggleStep(horizon, routeId, stepIndex) {
    if (!sessionId || busyAction) return
    setBusyAction('step:' + routeId + ':' + stepIndex)
    setLocalError('')
    try {
      const res = await pcCall(ui, 'plot-compass:toggle-step', { gameId: sessionId, horizon, routeId, stepIndex })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      await refresh()
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function forkWithRoute(horizon, route) {
    if (!sessionId || isRunning || busyAction) return
    if (!ui || typeof ui.forkGame !== 'function') {
      setLocalError((globalThis.__dshTavernT?.("plotCompassPanel.a88c59de") ?? "当前宿主版本暂不支持从插件触发分叉试玩。"))
      return
    }
    setBusyAction('fork:' + route.id)
    setLocalError('')
    setLocalNotice('')
    try {
      const forked = await ui.forkGame(sessionId, {
        turn: Number(state.latestAssistantTurn) || 0,
        titleSuffix: ' · ' + (route.tag || route.title)
      })
      const targetId = typeof forked === 'string' ? forked : String(forked?.gameId || '')
      if (targetId) {
        await pcCall(ui, 'plot-compass:pin', { gameId: targetId, horizon, routeId: route.id, exact: true })
        notify((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.43f38b54", { p0: route.title }) : ('已分叉平行存档，并点亮「' + route.title + '」。')))
      }
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function drillDownRoute(fromHorizon, route) {
    const targetScope = fromHorizon === 'longTerm' ? 'midTerm' : 'shortTerm'
    const targetName = targetScope === 'midTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.fb5c65bc") ?? "中期篇章") : (globalThis.__dshTavernT?.("plotCompassPanel.2dc90822") ?? "今期节拍")
    const countPhrase = maxRoutes === 1 ? (globalThis.__dshTavernT?.("plotCompassPanel.8b52bd16") ?? "1 条聚焦") : ((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.dcbd8e25", { p0: maxRoutes }) : ('最多 ' + maxRoutes + ' 条不同切入角度的')))
    const promptText = (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.60acd0c7", { p0: route.title, p1: route.vision || route.summary || '', p2: countPhrase, p3: targetName }) : ('围绕已选定的方向「' + route.title + '」（' + (route.vision || route.summary || '') + '），拆解出' + countPhrase + targetName + '路线。'))
    setActiveHorizon(targetScope)
    await runGenerate(targetScope, promptText)
  }

  async function refreshCandidatesFromCompass() {
    if (!sessionId || busyAction) return
    if (!ui || typeof ui.regenerateCandidates !== 'function') {
      setLocalError((globalThis.__dshTavernT?.("plotCompassPanel.050788d2") ?? "当前宿主版本暂不支持直接从罗盘触发候选项重生成。"))
      return
    }
    setBusyAction('candidates')
    setLocalError('')
    setLocalNotice('')
    try {
      await ui.regenerateCandidates(sessionId, '')
      notify((globalThis.__dshTavernT?.("plotCompassPanel.dd567c63") ?? "已提交候选项生成，新候选项将携带当前罗盘路线角标。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  function openArchetypeEditor() {
    const initial = (compass.customArchetypes && compass.customArchetypes.length)
      ? compass.customArchetypes
      : (compass.playArchetypes || [])
    setSelectedArchetypes(initial.slice(0, 5))
    setArchetypeDraft('')
    setEditingArchetypes(true)
  }

  function togglePresetArchetype(tag) {
    setSelectedArchetypes(prev => {
      if (prev.includes(tag)) return prev.filter(item => item !== tag)
      if (prev.length >= 5) return prev
      return prev.concat(tag)
    })
  }

  function addCustomArchetypeChip() {
    const text = String(archetypeDraft || '').trim().slice(0, 16)
    if (!text) return
    setSelectedArchetypes(prev => {
      if (prev.includes(text) || prev.length >= 5) return prev
      return prev.concat(text)
    })
    setArchetypeDraft('')
  }

  async function saveArchetypes(andRegenerate) {
    if (!sessionId || busyAction) return
    setBusyAction('archetypes')
    setLocalError('')
    try {
      const pendingText = String(archetypeDraft || '').trim().slice(0, 16)
      const finalTags = pendingText && !selectedArchetypes.includes(pendingText) && selectedArchetypes.length < 5
        ? selectedArchetypes.concat(pendingText)
        : selectedArchetypes
      const res = await pcCall(ui, 'plot-compass:set-archetypes', { gameId: sessionId, archetypes: finalTags })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      setEditingArchetypes(false)
      setArchetypeDraft('')
      await refresh()
      if (andRegenerate) {
        setBusyAction('')
        setPanelTab('routes')
        await runGenerate('all')
        return
      }
      notify(finalTags.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3c52e9ed", { p0: finalTags.join('、') }) : ('已锁定游玩类型标签：' + finalTags.join('、'))) : (globalThis.__dshTavernT?.("plotCompassPanel.ad994ea6") ?? "已恢复自动识别游玩类型"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  function openGoalEditor() {
    const initialHorizon = hasSavedGoal
      ? savedGoalHorizonOpt.key
      : (PC_GOAL_HORIZON_OPTIONS.some(opt => opt.key === activeHorizon) ? activeHorizon : 'shortTerm')
    setGoalHorizonDraft(initialHorizon)
    setGoalTextDraft(savedGoalText)
    setEditingGoal(true)
  }

  async function saveGoal(andRegenerate) {
    if (!sessionId || busyAction) return
    const trimmed = String(goalTextDraft || '').trim()
    if (!trimmed) {
      setLocalError((globalThis.__dshTavernT?.("plotCompassPanel.9df796fa") ?? "请先填写目标结果内容"))
      return
    }
    setBusyAction('goal')
    setLocalError('')
    setLocalNotice('')
    try {
      const opt = PC_GOAL_HORIZON_OPTIONS.find(item => item.key === goalHorizonDraft) || PC_GOAL_HORIZON_OPTIONS[0]
      const res = await pcCall(ui, 'plot-compass:set-goal', {
        gameId: sessionId,
        text: trimmed,
        horizon: opt.key,
        enabled: true
      })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      setEditingGoal(false)
      await refresh()
      if (andRegenerate && !isRunning) {
        setBusyAction('')
        setPanelTab('routes')
        setActiveHorizon(opt.key)
        await runGenerate(
          'all',
          (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.47b10770", { p0: opt.label, p1: trimmed }) : ('玩家已设定「' + opt.label + '」目标导向：「' + trimmed + '」。请围绕该目标结果生成并收束今期、中期、长期整棵剧情树，确保所有分支路线最终导向达成该目标结果。'))
        )
        return
      }
      notify((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.47e4098c", { p0: opt.label }) : ('已开启「' + opt.label + '」目标导向，后续生成的剧情树与正文推进将导向此结果。')))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function toggleGoalEnabled(nextEnabled) {
    if (!sessionId || busyAction || !hasSavedGoal) return
    setBusyAction('goalToggle')
    setLocalError('')
    setLocalNotice('')
    try {
      const res = await pcCall(ui, 'plot-compass:set-goal', {
        gameId: sessionId,
        enabled: Boolean(nextEnabled)
      })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      await refresh()
      notify(nextEnabled
        ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.89c82212", { p0: savedGoalHorizonOpt.label }) : ('已恢复「' + savedGoalHorizonOpt.label + '」目标导向，后续生成的剧情树将导向所设目标。'))
        : (globalThis.__dshTavernT?.("plotCompassPanel.0212b480") ?? "已暂停目标导向，恢复自由发散推演（目标内容已保留）。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function clearGoal() {
    if (!sessionId || busyAction) return
    setBusyAction('goalClear')
    setLocalError('')
    setLocalNotice('')
    try {
      const res = await pcCall(ui, 'plot-compass:set-goal', {
        gameId: sessionId,
        text: '',
        enabled: false
      })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      setGoalTextDraft('')
      setEditingGoal(false)
      await refresh()
      notify((globalThis.__dshTavernT?.("plotCompassPanel.2627cd8d") ?? "已清除目标导向，恢复多结局自由发散模式。"))
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  async function savePreferences(patch, noticeText) {
    if (!sessionId || busyAction) return
    setBusyAction('preferences')
    setLocalError('')
    try {
      const res = await pcCall(ui, 'plot-compass:set-preferences', { gameId: sessionId, ...patch })
      if (res.plotCompass) setState(prev => ({ ...prev, plotCompass: res.plotCompass }))
      await refresh()
      if (noticeText) notify(noticeText)
    } catch (err) {
      setLocalError(String(err && err.message || err))
    } finally {
      setBusyAction('')
    }
  }

  function commitCustomInterval() {
    const trimmed = String(intervalDraft || '').trim()
    if (!trimmed) {
      setCustomIntervalOpen(false)
      setIntervalDraft(autoUpdateInterval > 0 ? String(autoUpdateInterval) : '')
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
      setLocalError((globalThis.__dshTavernT?.("plotCompassPanel.3333abe4") ?? "自动更新间隔须为 0–100 的整数（0 表示关闭）"))
      return
    }
    if (parsed === autoUpdateInterval) {
      if (PC_AUTO_UPDATE_PRESETS.some(opt => opt.value === parsed)) {
        setCustomIntervalOpen(false)
      }
      return
    }
    savePreferences(
      { autoUpdateInterval: parsed },
      parsed > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.71fbd2d6", { p0: parsed }) : ('已设置每 ' + parsed + ' 楼自动全局刷新剧情罗盘。')) : (globalThis.__dshTavernT?.("plotCompassPanel.c90cf578") ?? "已关闭剧情罗盘定期自动更新。")
    )
  }

  function commitCustomMaxRoutes() {
    const trimmed = String(maxRoutesDraft || '').trim()
    if (!trimmed) {
      setCustomMaxRoutesOpen(false)
      setMaxRoutesDraft(String(maxRoutes))
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < PC_MAX_ROUTES_MIN || parsed > PC_MAX_ROUTES_MAX) {
      setLocalError((globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ca1d34f2", { p0: PC_MAX_ROUTES_MIN, p1: PC_MAX_ROUTES_MAX }) : ('剧情规划条目上限须为 ' + PC_MAX_ROUTES_MIN + '–' + PC_MAX_ROUTES_MAX + ' 的整数')))
      return
    }
    if (parsed === maxRoutes) {
      if (PC_MAX_ROUTES_PRESETS.some(opt => opt.value === parsed)) {
        setCustomMaxRoutesOpen(false)
      }
      return
    }
    savePreferences(
      { maxRoutes: parsed },
      (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.1276390b", { p0: parsed }) : ('已设置每层剧情规划上限为 ' + parsed + ' 条。'))
    )
  }

  function toggleCardPeek(horizon, routeId) {
    const key = horizon + ':' + routeId
    setPeekedCards(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const topTitleBlock = h('h3', { className: 'pc-wb-title' },
    h(PcCompassIcon, { size: 16 }),
    (globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"),
    h(PcHelpToggle, { title: (globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"), open: overviewHelpOpen, onToggle: value => setOverviewHelpOpen(Boolean(value)) }))

  if (!sessionId) {
    return h('aside', { className: 'pc-root pc-workbench' },
      h('div', { className: 'pc-wb-top' },
        h('div', { className: 'pc-wb-head' }, topTitleBlock),
        overviewHelpOpen ? pcHelpPop((globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"), PC_HELP.overview, () => setOverviewHelpOpen(false), overviewHelpRef) : null),
      h('div', { className: 'pc-wb-scroll' },
        h('div', { className: 'pc-empty' },
          h('p', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.c3f464ab") ?? "请先打开一局游玩对话，即可推演今期、中期、长期的多路线剧情发展灵感。")))))
  }

  if (!state.loaded) {
    return h('aside', { className: 'pc-root pc-workbench', 'aria-busy': true },
      h('div', { className: 'pc-wb-top' },
        h('div', { className: 'pc-wb-head' }, topTitleBlock),
        overviewHelpOpen ? pcHelpPop((globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"), PC_HELP.overview, () => setOverviewHelpOpen(false), overviewHelpRef) : null),
      h('div', { className: 'pc-wb-scroll' },
        h('div', { className: 'pc-section' },
          h('p', { className: 'pc-hint', role: 'status' }, (globalThis.__dshTavernT?.("plotCompassPanel.409456c2") ?? "正在读取当前对局…")))))
  }

  const activeMeta = PC_HORIZON_META.find(m => m.key === activeHorizon) || PC_HORIZON_META[0]
  const currentRoutes = Array.isArray(compass[activeHorizon]) ? compass[activeHorizon] : []
  const currentPinnedId = compass.pinned ? compass.pinned[activeHorizon] : null
  const displayArchetypes = (compass.customArchetypes && compass.customArchetypes.length)
    ? compass.customArchetypes
    : (compass.playArchetypes || [])

  function onHorizonKeyDown(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const at = PC_HORIZON_META.findIndex(m => m.key === activeHorizon)
    const nextAt = (at + (event.key === 'ArrowRight' ? 1 : PC_HORIZON_META.length - 1)) % PC_HORIZON_META.length
    setActiveHorizon(PC_HORIZON_META[nextAt].key)
  }

  function renderGoalBlock() {
    if (editingGoal) {
      return h('div', { className: 'pc-goal-box', role: 'region', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.c6d33481") ?? "目标导向设置") },
        h('div', { className: 'pc-tabbar is-3', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.d44ed3ed") ?? "目标时间跨度") },
          PC_GOAL_HORIZON_OPTIONS.map(opt => {
            const selected = goalDraftHorizonOpt.key === opt.key
            return h('button', {
              key: opt.key,
              type: 'button',
              className: 'pc-tab' + (selected ? ' is-active' : ''),
              disabled: Boolean(busyAction),
              'aria-pressed': selected ? 'true' : 'false',
              title: opt.title,
              onClick: () => setGoalHorizonDraft(opt.key)
            }, h('span', { className: 'pc-tab-title' }, opt.label), h('small', null, opt.span))
          })),
        h('input', {
          type: 'text',
          className: 'pc-input',
          'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.5566e5f4") ?? "目标结果内容"),
          maxLength: 300,
          placeholder: goalDraftHorizonOpt.placeholder,
          value: goalTextDraft,
          disabled: Boolean(busyAction),
          onChange: e => setGoalTextDraft(e.target.value),
          onKeyDown: e => {
            if (e.key === 'Enter' && !e.isComposing && goalTextDraft.trim()) {
              e.preventDefault()
              saveGoal(!isRunning)
            }
          }
        }),
        h('p', { className: 'pc-hint' }, goalDraftHorizonOpt.hint),
        h('div', { className: 'pc-btn-row' },
          h(PcBtn, {
            small: true, primary: true,
            disabled: Boolean(busyAction) || isRunning || !goalTextDraft.trim(),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.c3a31cc1") ?? "保存目标导向并立即推演导向该目标结果的整棵剧情树"),
            onClick: () => saveGoal(true)
          }, (globalThis.__dshTavernT?.("plotCompassPanel.6bf043cd") ?? "保存并推演剧情树")),
          h(PcBtn, {
            small: true,
            disabled: Boolean(busyAction) || !goalTextDraft.trim(),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.90c3a920") ?? "保存目标导向，后续手动推演、自动演进与正文推进均将导向此结果"),
            onClick: () => saveGoal(false)
          }, (globalThis.__dshTavernT?.("plotCompassPanel.87340ffe") ?? "仅保存目标")),
          hasSavedGoal ? h(PcBtn, { small: true, danger: true, disabled: Boolean(busyAction), onClick: clearGoal }, (globalThis.__dshTavernT?.("plotCompassPanel.c2f7f603") ?? "清除目标")) : null,
          h(PcBtn, { small: true, disabled: Boolean(busyAction), onClick: () => setEditingGoal(false) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))))
    }

    if (hasSavedGoal) {
      return h('div', {
        className: 'pc-goal-box' + (rawGoal.enabled ? '' : ' is-paused'),
        'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.c73d2b7d") ?? "当前目标导向")
      },
        h('div', { className: 'pc-section-head' },
          h('div', { className: 'pc-badge-row' },
            h('strong', { style: { fontSize: '12px' } }, (globalThis.__dshTavernT?.("plotCompassPanel.d2de9c02") ?? "🎯 目标导向")),
            h(PcBadge, { tone: rawGoal.enabled ? 'ok' : 'off' }, savedGoalHorizonOpt.label + ' · ' + savedGoalHorizonOpt.span),
            !rawGoal.enabled ? h(PcBadge, { tone: 'off' }, (globalThis.__dshTavernT?.("assetPackCatalogueUi.fcbae46b") ?? "已暂停")) : null),
          h('div', { className: 'pc-btn-row' },
            h(PcChip, { disabled: Boolean(busyAction), onClick: () => toggleGoalEnabled(!rawGoal.enabled) }, rawGoal.enabled ? (globalThis.__dshTavernT?.("common.130448bc") ?? "暂停") : (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")),
            h(PcChip, { disabled: Boolean(busyAction), onClick: openGoalEditor }, (globalThis.__dshTavernT?.("common.c9c77517") ?? "修改")),
            h(PcChip, { disabled: Boolean(busyAction), onClick: clearGoal }, (globalThis.__dshTavernT?.("common.7b15e5e8") ?? "清除")))),
        h('p', { className: 'pc-goal-text' }, savedGoalText))
    }

    return h('div', { className: 'pc-row is-plain' },
      h('div', { className: 'pc-row-main' },
        h('span', { className: 'pc-row-sub' }, (globalThis.__dshTavernT?.("plotCompassPanel.db801331") ?? "未设置（默认发散多结局自由剧情树）"))),
      h('div', { className: 'pc-row-end' },
        h(PcBtn, {
          small: true,
          disabled: Boolean(busyAction),
          title: (globalThis.__dshTavernT?.("plotCompassPanel.70da24f9") ?? "设置短期 / 中期 / 长期目标结果，使后续生成的剧情树全部导向达成该结果"),
          onClick: openGoalEditor
        }, (globalThis.__dshTavernT?.("plotCompassPanel.a7c485d3") ?? "🎯 设置目标"))))
  }

  function renderRouteCard(horizon, route) {
    const isPinned = currentPinnedId === route.id
    const steps = horizon === 'shortTerm' ? (route.beats || []) : horizon === 'midTerm' ? (route.milestones || []) : []
    const doneCount = steps.filter(s => s && s.done).length
    const peekKey = horizon + ':' + route.id
    const isPeeked = Boolean(peekedCards[peekKey])
    const isMasked = blindBox && !isPeeked

    return h('article', {
      key: route.id,
      className: 'pc-card' + (isPinned ? ' is-pinned' : '') + (isMasked ? ' is-blindbox' : ''),
      'data-horizon': horizon
    },
      h('header', { className: 'pc-card-head' },
        h('div', { className: 'pc-card-titles' },
          h('span', { className: 'pc-route-tag' }, '〔' + route.tag + '〕'),
          h('h4', { className: 'pc-card-title' }, route.title)),
        h('div', { className: 'pc-badge-row' },
          route.direction || route.tone ? h(PcBadge, null, route.direction || route.tone) : null,
          route.sourceHook ? h(PcBadge, { tone: 'warn', title: (globalThis.__dshTavernT?.("plotCompassPanel.68232dd7") ?? "灵感来源") }, route.sourceHook) : null,
          isPinned ? h(PcBadge, { tone: 'ok' }, (globalThis.__dshTavernT?.("plotCompassPanel.aef24b13") ?? "★ 已锚定")) : null)),
      isMasked
        ? h('div', { className: 'pc-blindbox-mask' },
            h('p', { className: 'pc-meta-line' },
              route.diegeticOmen
                ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.11acd51e", { p0: route.diegeticOmen }) : ('🎁 盲盒防剧透已开启（已隐藏走向与节点）：' + route.diegeticOmen))
                : (globalThis.__dshTavernT?.("plotCompassPanel.90c7f919") ?? "🎁 盲盒防剧透已开启：详细节拍、因果依据与终局剧透已遮罩，仅保留方向基调，放心在正文中探索未知。")),
            steps.length > 0 ? h('p', { className: 'pc-meta-line is-subtle' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.25276fea", { p0: doneCount, p1: steps.length }) : ('当前进度：' + doneCount + '/' + steps.length + ' 阶段已完成'))) : null,
            h(PcChip, { onClick: () => toggleCardPeek(horizon, route.id) }, (globalThis.__dshTavernT?.("plotCompassPanel.10b79256") ?? "👀 临时查看此卡剧透")))
        : h(Fragment, null,
            blindBox ? h('div', { className: 'pc-btn-row', style: { justifyContent: 'flex-end' } },
              h(PcChip, { onClick: () => toggleCardPeek(horizon, route.id) }, (globalThis.__dshTavernT?.("plotCompassPanel.35ef5277") ?? "🙈 收起剧透"))) : null,
            h('p', { className: 'pc-card-summary' }, horizon === 'longTerm' ? route.vision : route.summary),
            route.causalBasis && horizon !== 'longTerm' ? h('p', { className: 'pc-meta-line' },
              h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.de5a3974") ?? "因果依据：")), route.causalBasis) : null,
            horizon === 'shortTerm' && route.sceneTrigger ? h('p', { className: 'pc-meta-line is-subtle', title: (globalThis.__dshTavernT?.("plotCompassPanel.93e3d7fb") ?? "仅在对话空转时供正文参考的破冰引子，不限制候选与正文的临场演法") },
              h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.b2c893bf") ?? "破冰参考：")), route.sceneTrigger) : null,
            horizon === 'midTerm' && route.entryHook ? h('div', { className: 'pc-callout' },
              h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.4e2a83f0") ?? "入线契机：")), h('span', null, route.entryHook)) : null,
            steps.length > 0 ? h('div', { className: 'pc-steps' },
              h('div', { className: 'pc-steps-head' },
                h('span', null, (horizon === 'shortTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.243f3443") ?? "推进节拍") : (globalThis.__dshTavernT?.("plotCompassPanel.83b44b98") ?? "篇章里程碑")) + (globalThis.__dshTavernT?.("plotCompassPanel.b9e48bb2") ?? " · 随新回合自动打勾（可点选）")),
                h('span', null, doneCount + '/' + steps.length)),
              h('ul', { className: 'pc-step-list' }, steps.map((step, idx) => {
                const checked = Boolean(step && step.done)
                const roleLabel = horizon === 'midTerm' ? pcMidPhaseLabel(idx, steps.length) : ''
                const stageTurns = horizon === 'shortTerm' ? pcStageTurns(step) : 0
                const stageNote = horizon === 'shortTerm' && !checked
                  ? [step.friction ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6cbfcfee", { p0: step.friction }) : ('阻力：' + step.friction)) : '', step.doneWhen ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.88312bbe", { p0: step.doneWhen }) : ('达成：' + step.doneWhen)) : ''].filter(Boolean).join(' ｜ ')
                  : ''
                return h('li', { key: idx, className: checked ? 'is-done' : '' },
                  h('button', {
                    type: 'button',
                    className: 'pc-step-btn',
                    disabled: Boolean(busyAction),
                    'aria-pressed': checked ? 'true' : 'false',
                    title: checked ? (globalThis.__dshTavernT?.("plotCompassPanel.7120d465") ?? "标记为未完成") : (globalThis.__dshTavernT?.("plotCompassPanel.c4c80bdd") ?? "标记为已达成"),
                    onClick: () => toggleStep(horizon, route.id, idx)
                  },
                    h('span', { className: 'pc-check', 'aria-hidden': true }, checked ? '✓' : '○'),
                    roleLabel ? h('span', { className: 'pc-phase-tag' }, roleLabel) : null,
                    stageTurns ? h('span', { className: 'pc-phase-tag' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.f53d102e", { p0: stageTurns }) : ('约' + stageTurns + '轮'))) : null,
                    h('span', { className: 'pc-step-body' },
                      h('span', { className: 'pc-step-text' }, step.text),
                      stageNote ? h('span', { className: 'pc-step-note' }, stageNote) : null)))
              }))) : null,
            horizon === 'midTerm' && route.stakes ? h('p', { className: 'pc-meta-line' },
              h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.017a5470") ?? "收益与风险：")), route.stakes) : null,
            horizon === 'longTerm' && Array.isArray(route.prerequisites) && route.prerequisites.length > 0 ? h('div', { className: 'pc-steps' },
              h('div', { className: 'pc-steps-head' }, h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.3fe18746") ?? "达成前置拐点"))),
              h('ul', { className: 'pc-prereq-list' }, route.prerequisites.map((req, idx) => h('li', { key: idx }, req)))) : null,
            horizon === 'longTerm' && route.toneGuidance ? h('p', { className: 'pc-meta-line is-subtle', title: (globalThis.__dshTavernT?.("plotCompassPanel.87cbb2f0") ?? "点亮此终局后，前台正文只会收到这句暗流基调，不会剧透或抢跑结局") },
              h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.14d9b580") ?? "防剧透暗流指引：")), route.toneGuidance) : null,
            route.diegeticOmen && horizon !== 'shortTerm' ? h('p', { className: 'pc-meta-line is-subtle', title: (globalThis.__dshTavernT?.("plotCompassPanel.1761c0d6") ?? "点亮此路线时，正文可通过传闻/异象自然透出此风声（不剧透）") },
              h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.ef36bdee") ?? "世界内预兆：")), route.diegeticOmen) : null,
            route.novelTechnique ? h('p', { className: 'pc-meta-line is-subtle', title: (globalThis.__dshTavernT?.("plotCompassPanel.4c2b6990") ?? "参考小说骨架中提炼转译的戏剧手法（已脱敏，不含原著人名设定）") },
              h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.ab34dab8") ?? "📖 化用手法：")), route.novelTechnique) : null),
      h('footer', { className: 'pc-btn-row' },
        h(PcBtn, {
          small: true,
          primary: isPinned,
          disabled: Boolean(busyAction),
          onClick: () => togglePin(horizon, route)
        }, isPinned ? (globalThis.__dshTavernT?.("plotCompassPanel.06250326") ?? "✓ 已点亮（取消）") : (globalThis.__dshTavernT?.("plotCompassPanel.dacef8d9") ?? "点亮此路线")),
        horizon !== 'shortTerm' ? h(PcBtn, {
          small: true,
          disabled: isRunning || Boolean(busyAction),
          title: horizon === 'longTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.8b574c3d") ?? "围绕此终局推演配套的中期篇章路线") : (globalThis.__dshTavernT?.("plotCompassPanel.f4051999") ?? "围绕此篇章推演眼前的今期节拍路线"),
          onClick: () => drillDownRoute(horizon, route)
        }, horizon === 'longTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.42dfb471") ?? "拆解中期 ↘") : (globalThis.__dshTavernT?.("plotCompassPanel.fa9607fa") ?? "拆解今期 ↘")) : null,
        ui && typeof ui.forkGame === 'function' ? h(PcBtn, {
          small: true,
          disabled: isRunning || Boolean(busyAction),
          title: (globalThis.__dshTavernT?.("plotCompassPanel.f29c15e7") ?? "从当前回合克隆出一个独立平行存档，并自动点亮此路线"),
          onClick: () => forkWithRoute(horizon, route)
        }, (globalThis.__dshTavernT?.("plotCompassPanel.e5a9e807") ?? "分叉试玩 ⑂")) : null,
        h(PcBtn, {
          small: true,
          disabled: Boolean(busyAction),
          title: (globalThis.__dshTavernT?.("plotCompassPanel.03756ba7") ?? "将此路线的节拍与阻力上下文带入「脑爆」页签进行针对性细化讨论"),
          onClick: () => openBrainstormForRoute(horizon, route)
        }, (globalThis.__dshTavernT?.("plotCompassPanel.42da45a0") ?? "💬 带此路线去脑爆"))))
  }

  function renderNovelQuickRow() {
    if (missingSelectedBlueprint) {
      return h('div', { className: 'pc-row is-plain' },
        h('div', { className: 'pc-row-main' },
          h('span', { className: 'pc-row-sub' }, (globalThis.__dshTavernT?.("plotCompassPanel.e2966cb2") ?? "⚠ 当前绑定的参考骨架已从全局库移除"))),
        h('div', { className: 'pc-row-end' },
          h(PcChip, { disabled: Boolean(busyAction), onClick: () => updateNovelRef({ blueprintId: '', enabled: false }, (globalThis.__dshTavernT?.("plotCompassPanel.f9427317") ?? "已清除失效的小说参考绑定。")) }, (globalThis.__dshTavernT?.("common.7b15e5e8") ?? "清除")),
          h(PcBtn, { small: true, onClick: () => setPanelTab('novel') }, (globalThis.__dshTavernT?.("plotCompassPanel.219ca4e2") ?? "重选"))))
    }
    if (selectedBlueprint) {
      const modeTag = novelRef.mode === 'track_arc'
        ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c782ab6b", { p0: safeCursorUnit + 1, p1: Math.max(1, novelUnits.length) }) : ('顺轨 #' + (safeCursorUnit + 1) + '/' + Math.max(1, novelUnits.length)))
        : (globalThis.__dshTavernT?.("plotCompassPanel.942f67c5") ?? "结构化用")
      return h('div', { className: 'pc-row is-plain' },
        h('div', { className: 'pc-row-main' },
          h('div', { className: 'pc-badge-row' },
            h(PcBadge, { tone: novelRef.enabled ? 'ok' : 'off' }, novelRef.enabled ? (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用") : (globalThis.__dshTavernT?.("assetPackCatalogueUi.fcbae46b") ?? "已暂停")),
            h(PcBadge, { tone: 'accent' }, modeTag),
            h('span', { className: 'pc-row-title' }, '📖 ' + selectedBlueprint.title)),
          novelRef.mode === 'track_arc' && currentNovelUnit
            ? h('span', { className: 'pc-row-sub' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.fdb19b94", { p0: currentNovelUnit.chapterLabel }) : ('当前单元：' + currentNovelUnit.chapterLabel)))
            : null),
        h('div', { className: 'pc-row-end' },
          novelRef.mode === 'track_arc' && novelUnits.length > 1
            ? h(Fragment, null,
                h(PcChip, {
                  disabled: Boolean(busyAction) || safeCursorUnit <= 0,
                  title: (globalThis.__dshTavernT?.("plotCompassPanel.5213e6c3") ?? "上一单元"),
                  onClick: () => updateNovelRef({ cursorUnit: Math.max(0, safeCursorUnit - 1) })
                }, '◀'),
                h(PcChip, {
                  disabled: Boolean(busyAction) || safeCursorUnit >= novelUnits.length - 1,
                  title: (globalThis.__dshTavernT?.("plotCompassPanel.fc00115d") ?? "下一单元"),
                  onClick: () => updateNovelRef({ cursorUnit: Math.min(novelUnits.length - 1, safeCursorUnit + 1) })
                }, '▶'))
            : null,
          h(PcChip, {
            disabled: Boolean(busyAction),
            onClick: () => updateNovelRef({ enabled: !novelRef.enabled }, novelRef.enabled ? (globalThis.__dshTavernT?.("plotCompassPanel.ef8a5283") ?? "已暂停本局小说参考。") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.50db1e8f", { p0: selectedBlueprint.title }) : ('已启用「' + selectedBlueprint.title + '」作为本局小说参考。')))
          }, novelRef.enabled ? (globalThis.__dshTavernT?.("common.130448bc") ?? "暂停") : (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")),
          h(PcBtn, { small: true, onClick: () => setPanelTab('novel') }, (globalThis.__dshTavernT?.("common.4989b5cf") ?? "管理"))))
    }
    return h('div', { className: 'pc-row is-plain' },
      h('div', { className: 'pc-row-main' },
        h('span', { className: 'pc-row-sub' },
          novelBlueprints.length > 0
            ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.bd5e5bb6", { p0: novelBlueprints.length }) : ('未启用（全局骨架库已有 ' + novelBlueprints.length + ' 本可选）'))
            : (globalThis.__dshTavernT?.("plotCompassPanel.e0d11a18") ?? "未启用（可到「小说参考」拆解小说或粘贴神回片段）"))),
      h('div', { className: 'pc-row-end' },
        h(PcBtn, { small: true, onClick: () => setPanelTab('novel') }, (globalThis.__dshTavernT?.("plotCompassPanel.94abf10b") ?? "📖 配置小说参考"))))
  }

  const routesTabBody = h(Fragment, null,
    confirmingFresh ? h('div', { className: 'pc-alert is-warn', role: 'dialog', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.40c53c29") ?? "确认全新生成") },
      h('span', null,
        (globalThis.__dshTavernT?.("plotCompassPanel.2266adad") ?? "全新生成会作废当前盘面上的今期 / 中期 / 长期全部路线和点亮标记，模型也看不到这些旧内容，只会依据当前剧情重新推演一套独立方向。") +
        (activeGoal ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.f6f11ccd", { p0: activeGoal.horizonLabel }) : ('当前开启的「' + activeGoal.horizonLabel + '目标导向」会保留，新生成的剧情树仍将导向该目标结果。')) : (globalThis.__dshTavernT?.("plotCompassPanel.c5bb1e7d") ?? "已归档的历史记录会保留。")) +
        (globalThis.__dshTavernT?.("plotCompassPanel.e199a29a") ?? "确定继续？")),
      h('div', { className: 'pc-btn-row', style: { justifyContent: 'flex-end' } },
        h(PcBtn, { small: true, onClick: () => setConfirmingFresh(false) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
        h(PcBtn, { small: true, primary: true, disabled: Boolean(busyAction), onClick: () => runGenerate('all', undefined, { fresh: true }) }, (globalThis.__dshTavernT?.("plotCompassPanel.2d4f67e5") ?? "全新生成")))) : null,

    isRunning ? h('div', { className: 'pc-alert is-info', role: 'status' },
      h('div', { className: 'pc-alert-left' },
        h(PcSpinner),
        h('span', null, task.scope === 'chat'
          ? (globalThis.__dshTavernT?.("plotCompassPanel.04ed8f64") ?? "脑暴灵感助手正在结合人设、现场定格") + (activeGoal ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.d0719e5c", { p0: activeGoal.horizonLabel }) : ('与' + activeGoal.horizonLabel + '目标导向')) : (globalThis.__dshTavernT?.("plotCompassPanel.62d061e2") ?? "与世界书暗线")) + (globalThis.__dshTavernT?.("plotCompassPanel.ff3cad7a") ?? "构思回复…")
          : (globalThis.__dshTavernT?.("plotCompassPanel.c72ab3fe") ?? "后台正在") + (activeGoal ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b2c8c61a", { p0: activeGoal.horizonLabel }) : ('围绕「' + activeGoal.horizonLabel + '目标导向」')) : (globalThis.__dshTavernT?.("plotCompassPanel.bb589d0a") ?? "结合人物卡、变量状态与世界书暗线")) + (globalThis.__dshTavernT?.("plotCompassPanel.bc44a9fc") ?? "推演") + (task.scope === 'shortTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.37c6838b") ?? "今期") : task.scope === 'midTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.f47d512e") ?? "中期") : task.scope === 'longTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.527a5685") ?? "长期") : (globalThis.__dshTavernT?.("plotCompassPanel.6936de08") ?? "今期 / 中期 / 长期")) + (globalThis.__dshTavernT?.("plotCompassPanel.51236b71") ?? "路线…（不影响继续对话）")))) : null,

    /* 头部：游玩类型标签 + 目标导向 + 小说参考 */
    h('section', { className: 'pc-section', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.ba53e7c9") ?? "游玩类型与目标导向") },
      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.b236bd01") ?? "游玩类型标签"),
        help: PC_HELP.archetypes,
        actions: h(PcChip, {
          disabled: Boolean(busyAction),
          onClick: () => { editingArchetypes ? setEditingArchetypes(false) : openArchetypeEditor() }
        }, editingArchetypes ? (globalThis.__dshTavernT?.("common.5d581564") ?? "收起") : (globalThis.__dshTavernT?.("plotCompassPanel.36bc6737") ?? "定制标签"))
      },
        h('div', { className: 'pc-badge-row' },
          displayArchetypes.length > 0
            ? displayArchetypes.map(tag => h(PcBadge, { key: tag, tone: 'accent' }, tag))
            : h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.2f20eb96") ?? "推演时自动识别，也可点右侧「定制标签」手动锁定"))),
        editingArchetypes ? h('div', { className: 'pc-field', style: { marginTop: '4px' } },
          h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.248da551") ?? "选择或输入 1–5 个游玩题材/流派标签，AI 将按对应戏剧维度发散路线：")),
          h('div', { className: 'pc-chip-group' }, PC_PRESET_ARCHETYPES.map(tag => {
            const on = selectedArchetypes.includes(tag)
            return h(PcChip, { key: tag, active: on, onClick: () => togglePresetArchetype(tag) }, (on ? '✓ ' : '+ ') + tag)
          })),
          selectedArchetypes.length > 0 ? h('div', { className: 'pc-chip-group' },
            selectedArchetypes.map(tag => h('span', { key: tag, className: 'pc-badge is-accent' },
              tag,
              h('button', {
                type: 'button',
                className: 'pc-chip-x',
                'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.40a0d2d4", { p0: tag }) : ('移除 ' + tag)),
                onClick: () => setSelectedArchetypes(selectedArchetypes.filter(t => t !== tag))
              }, '×')))) : null,
          h('div', { className: 'pc-btn-row' },
            h('input', {
              type: 'text',
              className: 'pc-input is-inline',
              maxLength: 16,
              placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.83dd700e") ?? "自定义流派（如：克苏鲁调查、赛博跑团）"),
              value: archetypeDraft,
              onChange: e => setArchetypeDraft(e.target.value),
              onKeyDown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addCustomArchetypeChip() } }
            }),
            h(PcBtn, { small: true, disabled: !archetypeDraft.trim() || selectedArchetypes.length >= 5, onClick: addCustomArchetypeChip }, (globalThis.__dshTavernT?.("common.94191ce2") ?? "添加"))),
          h('div', { className: 'pc-btn-row' },
            h(PcBtn, { small: true, primary: true, disabled: Boolean(busyAction), onClick: () => saveArchetypes(true) }, (globalThis.__dshTavernT?.("plotCompassPanel.fab9555d") ?? "保存并立即重推路线")),
            h(PcBtn, { small: true, disabled: Boolean(busyAction), onClick: () => saveArchetypes(false) }, (globalThis.__dshTavernT?.("plotCompassPanel.7f4d924a") ?? "仅保存")),
            selectedArchetypes.length > 0 ? h(PcBtn, { small: true, danger: true, disabled: Boolean(busyAction), onClick: () => setSelectedArchetypes([]) }, (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空")) : null)) : null),

      h('div', { className: 'pc-divider' }),

      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.b81f28de") ?? "目标导向"),
        help: PC_HELP.goal
      }, renderGoalBlock()),

      h('div', { className: 'pc-divider' }),

      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.066b7c4a") ?? "小说参考"),
        help: PC_HELP.novelRef
      }, renderNovelQuickRow())),

    /* 当前激活方向 + 微调引导 */
    (active.count > 0 || activeGoal || editingDirective || customDirective)
      ? h(PcSection, {
        accent: true,
        title: (active.count > 0 || activeGoal) ? h(Fragment, null, h(PcCompassIcon, { size: 14 }), (globalThis.__dshTavernT?.("plotCompassPanel.8cd15951") ?? "当前激活方向")) : (globalThis.__dshTavernT?.("plotCompassPanel.4021c02b") ?? "✏️ 剧情微调引导"),
        helpTitle: (globalThis.__dshTavernT?.("plotCompassPanel.f08e0bfe") ?? "当前激活方向与微调引导"),
        help: PC_HELP.funnel,
        actions: h(Fragment, null,
          h(PcChip, {
            disabled: Boolean(busyAction),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.70489a68") ?? "在不重推路线的前提下，补充或微调前台正文导演引导的侧重点"),
            onClick: () => setEditingDirective(!editingDirective)
          }, editingDirective ? (globalThis.__dshTavernT?.("plotCompassPanel.f88711a5") ?? "收起微调") : (customDirective ? (globalThis.__dshTavernT?.("plotCompassPanel.43cc3059") ?? "✏️ 已设微调") : (globalThis.__dshTavernT?.("plotCompassPanel.5ea74ded") ?? "✏️ 微调引导"))),
          (active.count > 0 || activeGoal) && ui && typeof ui.regenerateCandidates === 'function'
            ? h(PcBtn, {
              small: true,
              disabled: Boolean(busyAction),
              title: (globalThis.__dshTavernT?.("plotCompassPanel.a2940d22") ?? "按当前罗盘路线与目标导向重新生成下一步行动候选项（带路线角标）"),
              onClick: refreshCandidatesFromCompass
            }, busyAction === 'candidates' ? (globalThis.__dshTavernT?.("imageMedia.17e519c5") ?? "提交中…") : (globalThis.__dshTavernT?.("plotCompassPanel.6e07952b") ?? "生成联动候选项"))
            : null)
      },
        (active.count > 0 || activeGoal) ? h('div', { className: 'pc-badge-row' },
          h(PcBadge, { tone: currentStrength === 'strict' ? 'bad' : 'ok' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.f718e8cf", { p0: currentStrengthOption.label }) : ('力度：' + currentStrengthOption.label))),
          h(PcBadge, null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b8211d5f", { p0: currentPaceOption.label }) : ('节奏：' + currentPaceOption.label))),
          activeStage && activeStageTurns > 0
            ? h(PcBadge, { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c8fc3c46", { p0: activeStageTurns }) : ('当前点亮的今期节拍预计 ' + activeStageTurns + ' 轮达成，正文出现达成标志后自动打勾')) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.27dbc72e", { p0: stalledTurns + 1, p1: activeStageTurns }) : ('节拍进度：第 ' + (stalledTurns + 1) + ' 轮 / 约 ' + activeStageTurns + ' 轮')))
            : null,
          activeStage && currentStrength !== 'soft' && stalledTurns >= stallThreshold
            ? h(PcBadge, { tone: 'warn', title: (globalThis.__dshTavernT?.("plotCompassPanel.814055a1") ?? "当前点亮的今期节拍已连续 ") + stalledTurns + (globalThis.__dshTavernT?.("plotCompassPanel.3afb62ca") ?? " 轮未达成") + (activeStageTurns > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.67cf8d2b", { p0: activeStageTurns }) : ('（预计 ' + activeStageTurns + ' 轮）')) : '') + (globalThis.__dshTavernT?.("plotCompassPanel.c2805c3d") ?? "，下轮将自动加强破局推力") }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.1e5a518b", { p0: stalledTurns }) : ('⚡ 停滞 ' + stalledTurns + ' 轮·加压中')))
            : null) : null,
        (active.count > 0 || activeGoal) ? h('div', { className: 'pc-chip-group' },
          activeGoal ? h(PcChip, { tone: 'goal', title: (globalThis.__dshTavernT?.("plotCompassPanel.d6fb8d51") ?? "点击查看对应跨度路线"), onClick: () => setActiveHorizon(activeGoal.horizon) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c174984d", { p0: activeGoal.horizonLabel, p1: activeGoal.text }) : ('🎯 ' + activeGoal.horizonLabel + '目标：' + activeGoal.text))) : null,
          active.shortTerm ? h(PcChip, { tone: 'ok', onClick: () => setActiveHorizon('shortTerm') }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.2a40ad81", { p0: active.shortTerm.title }) : ('今期：' + active.shortTerm.title))) : null,
          active.midTerm ? h(PcChip, { tone: 'ok', onClick: () => setActiveHorizon('midTerm') }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.d5c9a466", { p0: active.midTerm.title }) : ('中期：' + active.midTerm.title))) : null,
          active.longTerm ? h(PcChip, { tone: 'ok', onClick: () => setActiveHorizon('longTerm') }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.97e9f44c", { p0: active.longTerm.title }) : ('长期：' + active.longTerm.title))) : null) : null,
        (editingDirective || customDirective) ? (
          editingDirective
            ? h('div', { className: 'pc-btn-row' },
                h('input', {
                  type: 'text',
                  className: 'pc-input is-inline',
                  maxLength: 240,
                  placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.4c1ef825") ?? "微调导演引导语气或侧重点（如：本段多给对话交锋与误会，先别点破真相）"),
                  value: directiveDraft,
                  onChange: e => setDirectiveDraft(e.target.value),
                  onKeyDown: e => {
                    if (e.key === 'Enter' && !e.isComposing) {
                      e.preventDefault()
                      savePreferences({ customDirective: directiveDraft }, directiveDraft.trim() ? (globalThis.__dshTavernT?.("plotCompassPanel.c7d3cdd9") ?? "已更新微调引导（无需重推路线，下轮立即生效）") : (globalThis.__dshTavernT?.("plotCompassPanel.0561a0e6") ?? "已清空微调引导")).then(() => setEditingDirective(false))
                    }
                  }
                }),
                h(PcBtn, {
                  small: true, primary: true, disabled: Boolean(busyAction),
                  onClick: () => savePreferences({ customDirective: directiveDraft }, directiveDraft.trim() ? (globalThis.__dshTavernT?.("plotCompassPanel.c7d3cdd9") ?? "已更新微调引导（无需重推路线，下轮立即生效）") : (globalThis.__dshTavernT?.("plotCompassPanel.0561a0e6") ?? "已清空微调引导")).then(() => setEditingDirective(false))
                }, (globalThis.__dshTavernT?.("plotCompassPanel.4562024d") ?? "应用")),
                customDirective ? h(PcBtn, {
                  small: true, danger: true, disabled: Boolean(busyAction),
                  onClick: () => { setDirectiveDraft(''); savePreferences({ customDirective: '' }, (globalThis.__dshTavernT?.("plotCompassPanel.0561a0e6") ?? "已清空微调引导")).then(() => setEditingDirective(false)) }
                }, (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空")) : null)
            : h('p', { className: 'pc-meta-line is-subtle' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.d1f86a32") ?? "微调引导：")), customDirective)
        ) : null)
      : null,

    /* 三层时间跨度路线区 */
    h(PcSection, {
      title: (globalThis.__dshTavernT?.("plotCompassPanel.b18ec843") ?? "🗺️ 多路线剧情树"),
      helpTitle: (globalThis.__dshTavernT?.("plotCompassPanel.d7375eb7") ?? "三层时间跨度路线"),
      help: PC_HELP.horizons,
      actions: h(Fragment, null,
        (active.count === 0 && !activeGoal)
          ? h(PcChip, {
            disabled: Boolean(busyAction),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.0c565a2d") ?? "直接指定本段剧情的导演微调要求（无需先推演或点亮路线）"),
            onClick: () => setEditingDirective(!editingDirective)
          }, editingDirective ? (globalThis.__dshTavernT?.("plotCompassPanel.f88711a5") ?? "收起微调") : (customDirective ? (globalThis.__dshTavernT?.("plotCompassPanel.43cc3059") ?? "✏️ 已设微调") : (globalThis.__dshTavernT?.("plotCompassPanel.5ea74ded") ?? "✏️ 微调引导")))
          : null,
        hasAnyRoutes && !isRunning
          ? h(PcChip, { disabled: Boolean(busyAction), onClick: () => runGenerate(activeHorizon) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.571d7155", { p0: activeMeta.label }) : ('↻ 换一批' + activeMeta.label)))
          : null)
    },
      h('div', { className: 'pc-tabbar is-3', role: 'tablist', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.ebb58349") ?? "剧情规划时间跨度"), onKeyDown: onHorizonKeyDown },
        PC_HORIZON_META.map(meta => {
          const selected = meta.key === activeHorizon
          const count = Array.isArray(compass[meta.key]) ? compass[meta.key].length : 0
          const hasPin = Boolean(compass.pinned && compass.pinned[meta.key])
          const isGoalHorizon = Boolean(activeGoal && activeGoal.horizon === meta.key)
          return h('button', {
            key: meta.key,
            type: 'button',
            role: 'tab',
            'aria-selected': selected ? 'true' : 'false',
            tabIndex: selected ? 0 : -1,
            className: 'pc-tab' + (selected ? ' is-active' : '') + (hasPin ? ' has-pin' : ''),
            onClick: () => setActiveHorizon(meta.key)
          },
            h('span', { className: 'pc-tab-title' }, (isGoalHorizon ? '🎯 ' : '') + (hasPin ? '★ ' : '') + meta.label),
            h('small', null, count > 0 ? meta.span + ' · ' + count : meta.span))
        })),
      h('p', { className: 'pc-hint' },
        activeGoal && activeGoal.horizon === activeHorizon
          ? (globalThis.__dshTavernT?.("plotCompassPanel.75c24a6c") ?? "🎯 当前层级已锁定目标导向，所有路线将殊途同归导向所设结果")
          : activeMeta.subtitle),
      currentRoutes.length > 0
        ? h('div', { className: 'pc-cards' }, currentRoutes.map(route => renderRouteCard(activeHorizon, route)))
        : !isRunning
          ? h('div', { className: 'pc-empty' },
              h('p', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.8d2c38e9", { p0: activeMeta.label }) : ('尚未生成' + activeMeta.label + '路线规划。'))),
              h('p', { className: 'pc-hint' },
                activeGoal
                  ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.e22115c5", { p0: activeGoal.horizonLabel }) : ('已设置「' + activeGoal.horizonLabel + '」目标导向。点击下方按钮，AI 将结合当前剧情、人物卡与世界书暗线，推演出整棵导向该目标结果的多分支剧情树。'))
                  : (globalThis.__dshTavernT?.("plotCompassPanel.b922d2b5") ?? "点击「✦ 推演多路线」，AI 将基于本卡题材玩法、已埋伏笔与未触发的世界书暗线，提供多条截然不同的近/中/长期发展路线供你挑选灵感或一键分叉试玩。")),
              h(PcBtn, { small: true, primary: true, disabled: Boolean(busyAction), onClick: () => runGenerate('all') },
                activeGoal ? (globalThis.__dshTavernT?.("plotCompassPanel.d1f119f1") ?? "✦ 立即推演目标导向剧情树") : (globalThis.__dshTavernT?.("plotCompassPanel.ee784725") ?? "✦ 立即推演今期 / 中期 / 长期路线")))
          : null),

    Array.isArray(compass.archived) && compass.archived.length > 0 ? h('details', { className: 'pc-archived' },
      h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.68ea20f8", { p0: compass.archived.length }) : ('已偏离/归档的旧路线（' + compass.archived.length + '）'))),
      compass.archived.map((item, idx) => h('p', { key: idx, className: 'pc-hint', style: { marginTop: '4px' } },
        (globalThis.__dshTavernT?.("plotCompassPanel.9faed777") ?? "【第 ") + (item.turn || '?') + (globalThis.__dshTavernT?.("common.d80c1ec5") ?? " 轮 · ") + item.title + '】' + (item.reason || (globalThis.__dshTavernT?.("plotCompassPanel.6b7518aa") ?? "剧情已走向新分支"))))) : null)

  const settingsTabBody = h(Fragment, null,
    h(PcSection, {
      title: (globalThis.__dshTavernT?.("plotCompassPanel.6771940f") ?? "⚙️ 推演与引导设置"),
      helpTitle: (globalThis.__dshTavernT?.("plotCompassPanel.9a29af43") ?? "推演与引导设置"),
      note: (globalThis.__dshTavernT?.("common.21f10d37") ?? "改动即时生效 · 自动保存"),
      help: PC_HELP.settingsSection
    },
      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.12d45166") ?? "约束力度"),
        help: PC_HELP.strength,
        hint: currentStrengthOption.title
      },
        h('div', { className: 'pc-tabbar is-3', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.12d45166") ?? "约束力度") },
          PC_STRENGTH_OPTIONS.map(opt => {
            const selected = currentStrength === opt.key
            return h('button', {
              key: opt.key,
              type: 'button',
              className: 'pc-tab' + (opt.key === 'strict' ? ' is-strict' : '') + (selected ? ' is-active' : ''),
              disabled: Boolean(busyAction),
              'aria-pressed': selected ? 'true' : 'false',
              title: opt.title,
              onClick: () => {
                if (!selected) savePreferences({ strength: opt.key }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6a9e67c4", { p0: opt.label }) : ('约束力度已切换为「' + opt.label + '」')))
              }
            }, opt.label)
          }))),

      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.60ea218b") ?? "推进节奏"),
        help: PC_HELP.pace,
        hint: currentPaceOption.title
      },
        h('div', { className: 'pc-tabbar is-3', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.60ea218b") ?? "推进节奏") },
          PC_PACE_OPTIONS.map(opt => {
            const selected = currentPace === opt.key
            return h('button', {
              key: opt.key,
              type: 'button',
              className: 'pc-tab' + (selected ? ' is-active' : ''),
              disabled: Boolean(busyAction),
              'aria-pressed': selected ? 'true' : 'false',
              title: opt.title,
              onClick: () => {
                if (!selected) savePreferences({ pace: opt.key }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.8700f49f", { p0: opt.label }) : ('推进节奏已切换为「' + opt.label + '」')))
              }
            }, opt.label)
          }))),

      h(PcRow, {
        plain: true,
        title: (globalThis.__dshTavernT?.("plotCompassPanel.e1dca727") ?? "盲盒防剧透模式"),
        sub: blindBox ? (globalThis.__dshTavernT?.("plotCompassPanel.209b7934") ?? "已开启：卡片节拍与终局剧透已遮罩，仅凭风声探索") : (globalThis.__dshTavernT?.("plotCompassPanel.3bc3c7bf") ?? "默认关闭：明牌展示所有节拍、因果依据与终局剧透"),
        help: PC_HELP.blindBox
      },
        h(PcSwitch, {
          label: (globalThis.__dshTavernT?.("plotCompassPanel.e1dca727") ?? "盲盒防剧透模式"),
          checked: blindBox,
          disabled: Boolean(busyAction),
          onChange: next => savePreferences({ blindBox: next }, next ? (globalThis.__dshTavernT?.("plotCompassPanel.958c13c8") ?? "已开启盲盒防剧透模式，卡片剧透详情已遮罩。") : (globalThis.__dshTavernT?.("plotCompassPanel.8ee2d371") ?? "已切回明牌模式。"))
        })),

      (() => {
        const activePresetTab = pickingCustomPreset ? 'custom' : attachPresetMode
        const availablePresets = Array.isArray(presetCatalog.presets) ? presetCatalog.presets : []
        const knownCustomPreset = !attachPresetIsObject || availablePresets.some(item => item && item.path === attachPresetPath)
        const presetHint = activePresetTab === 'game'
          ? (presetCatalog.gamePresetPath
              ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.12e25990", { p0: presetCatalog.gamePresetTitle || presetCatalog.gamePresetPath }) : ('当前对局预设：' + (presetCatalog.gamePresetTitle || presetCatalog.gamePresetPath) + '（推演、脑暴与拆书时自动加入发送构建）'))
              : (globalThis.__dshTavernT?.("plotCompassPanel.516b1740") ?? "当前对局尚未选用酒馆预设；本局选用预设后会自动加入发送构建"))
          : (activePresetTab === 'custom'
              ? (attachPresetPath
                  ? (globalThis.__dshTavernT?.("plotCompassPanel.901f4f29") ?? "推演、脑暴与拆书时将附加所选预设的前／中／后三段提示词（不执行预设正则）")
                  : (globalThis.__dshTavernT?.("plotCompassPanel.4eb391f7") ?? "请从下方预设库选择一个酒馆预设，选中后立即生效"))
              : (globalThis.__dshTavernT?.("plotCompassPanel.ed4fdf30") ?? "当前关闭：不额外附加预设（若本局开启了「后台任务附加预设」则仍按本局设置生效）"))
        return h(PcField, {
          label: (globalThis.__dshTavernT?.("plotCompassPanel.5759b7d3") ?? "附加预设"),
          help: PC_HELP.attachPreset,
          hint: presetHint
        },
          h('div', { className: 'pc-tabbar is-3', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.612b1aed") ?? "剧情罗盘附加预设") },
            PC_ATTACH_PRESET_OPTIONS.map(opt => {
              const selected = activePresetTab === opt.key
              return h('button', {
                key: opt.key,
                type: 'button',
                className: 'pc-tab' + (selected ? ' is-active' : ''),
                disabled: Boolean(busyAction),
                'aria-pressed': selected ? 'true' : 'false',
                title: opt.title,
                onClick: () => {
                  if (opt.key === 'custom') {
                    setPickingCustomPreset(true)
                    loadPresetCatalog()
                    return
                  }
                  setPickingCustomPreset(false)
                  if (attachPresetMode !== opt.key) {
                    savePreferences(
                      { attachPreset: opt.key },
                      opt.key === 'game'
                        ? (globalThis.__dshTavernT?.("plotCompassPanel.aad119ad") ?? "已开启附加预设（跟随本局预设），将加入到剧情罗盘发送构建中。")
                        : (globalThis.__dshTavernT?.("plotCompassPanel.badbc689") ?? "已关闭剧情罗盘附加预设。")
                    )
                  }
                }
              }, opt.label)
            })),
          activePresetTab === 'custom'
            ? h('div', { className: 'pc-btn-row', style: { marginTop: '4px' } },
                h('select', {
                  className: 'pc-select',
                  style: { flex: '1 1 160px', minWidth: 0 },
                  'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.8b4fe401") ?? "选择剧情罗盘附加预设"),
                  value: attachPresetPath,
                  disabled: Boolean(busyAction) || presetCatalogLoading,
                  onChange: e => {
                    const val = e.target.value
                    if (!val) return
                    setPickingCustomPreset(false)
                    const chosen = availablePresets.find(item => item && item.path === val)
                    savePreferences(
                      { attachPreset: { path: val } },
                      (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.e26de8c2", { p0: chosen ? chosen.title : val }) : ('已附加预设「' + (chosen ? chosen.title : val) + '」到剧情罗盘发送构建中。'))
                    )
                  }
                },
                  !attachPresetPath ? h('option', { value: '' }, presetCatalogLoading ? (globalThis.__dshTavernT?.("plotCompassPanel.35a159bd") ?? "正在加载预设库…") : (availablePresets.length > 0 ? (globalThis.__dshTavernT?.("plotCompassPanel.6c6384dd") ?? "选择要附加的酒馆预设") : (globalThis.__dshTavernT?.("plotCompassPanel.3e174fe9") ?? "预设库暂无可用预设"))) : null,
                  !knownCustomPreset && attachPresetPath ? h('option', { value: attachPresetPath }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.e5f2bba5", { p0: attachPresetPath }) : (attachPresetPath + '（当前不可用）'))) : null,
                  availablePresets.map(item => {
                    const pc = item.phaseCounts || {}
                    const counts = (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.29896156", { p0: pc.front || 0, p1: pc.middle || 0, p2: pc.back || 0 }) : ('前' + (pc.front || 0) + '/中' + (pc.middle || 0) + '/后' + (pc.back || 0)))
                    return h('option', { key: item.path, value: item.path }, (item.title || item.path) + ' · ' + counts)
                  })),
                h(PcBtn, {
                  small: true,
                  disabled: presetCatalogLoading || Boolean(busyAction),
                  title: (globalThis.__dshTavernT?.("plotCompassPanel.13b0dc7d") ?? "刷新预设库列表"),
                  onClick: loadPresetCatalog
                }, presetCatalogLoading ? '…' : '↻'))
            : null)
      })(),

      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.f89e2307") ?? "自动更新间隔"),
        help: PC_HELP.autoUpdate,
        hint: autoUpdateInterval > 0 ? autoUpdateHint : (globalThis.__dshTavernT?.("plotCompassPanel.d9d67013") ?? "当前关闭：仅手动点刷新或归卷时更新")
      },
        h('div', { className: 'pc-chip-group', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.c58c56e7") ?? "剧情罗盘自动更新间隔") },
          PC_AUTO_UPDATE_PRESETS.map(opt => {
            const selected = !customIntervalOpen && autoUpdateInterval === opt.value
            return h(PcChip, {
              key: opt.value,
              active: selected,
              disabled: Boolean(busyAction),
              title: opt.value === 0 ? (globalThis.__dshTavernT?.("plotCompassPanel.1289b611") ?? "仅手动推演或归卷时更新") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.77907840", { p0: opt.value }) : ('每隔 ' + opt.value + ' 楼回合结算后自动全层刷新路线')),
              onClick: () => {
                setCustomIntervalOpen(false)
                if (autoUpdateInterval !== opt.value) {
                  savePreferences({ autoUpdateInterval: opt.value }, opt.value > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.71fbd2d6", { p0: opt.value }) : ('已设置每 ' + opt.value + ' 楼自动全局刷新剧情罗盘。')) : (globalThis.__dshTavernT?.("plotCompassPanel.c90cf578") ?? "已关闭剧情罗盘定期自动更新。"))
                }
              }
            }, opt.label)
          }),
          h(PcChip, {
            active: customIntervalOpen || !isPresetAutoUpdateInterval,
            disabled: Boolean(busyAction),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.f9317144") ?? "自定义每隔多少楼自动全层刷新（1–100 楼，0 为关闭）"),
            onClick: () => {
              setIntervalDraft(autoUpdateInterval > 0 ? String(autoUpdateInterval) : '')
              setCustomIntervalOpen(true)
            }
          }, !isPresetAutoUpdateInterval && autoUpdateInterval > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.7df568a9", { p0: autoUpdateInterval }) : ('自定义(' + autoUpdateInterval + '楼)')) : (globalThis.__dshTavernT?.("helperModel.c493338e") ?? "自定义"))),
        (customIntervalOpen || !isPresetAutoUpdateInterval) ? h('div', { className: 'pc-btn-row' },
          h('input', {
            type: 'number', min: 0, max: 100, step: 1,
            className: 'pc-input is-num',
            'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.de5897e6") ?? "自定义自动更新楼数"),
            placeholder: '1–100',
            value: intervalDraft,
            disabled: Boolean(busyAction),
            onChange: e => setIntervalDraft(e.target.value),
            onKeyDown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitCustomInterval() } }
          }),
          h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.598e5441") ?? "楼")),
          h(PcBtn, { small: true, primary: true, disabled: Boolean(busyAction), onClick: commitCustomInterval }, (globalThis.__dshTavernT?.("plotCompassPanel.4562024d") ?? "应用"))) : null),

      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.425c1db0") ?? "每层条目上限"),
        help: PC_HELP.maxRoutes,
        hint: (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.a54b2732", { p0: maxRoutes, p1: PC_MAX_ROUTES_MIN, p2: PC_MAX_ROUTES_MAX }) : ('当前每跨度最多保留与推演 ' + maxRoutes + ' 条路线（范围 ' + PC_MAX_ROUTES_MIN + '–' + PC_MAX_ROUTES_MAX + ' 条）'))
      },
        h('div', { className: 'pc-chip-group', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.b9f40df9") ?? "剧情规划条目上限") },
          PC_MAX_ROUTES_PRESETS.map(opt => {
            const selected = !customMaxRoutesOpen && maxRoutes === opt.value
            return h(PcChip, {
              key: opt.value,
              active: selected,
              disabled: Boolean(busyAction),
              title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ddb328bf", { p0: opt.value }) : ('今期 / 中期 / 长期每个跨度最多保留与推演 ' + opt.value + ' 条剧情规划（默认 4 条）')),
              onClick: () => {
                setCustomMaxRoutesOpen(false)
                if (maxRoutes !== opt.value) {
                  savePreferences({ maxRoutes: opt.value }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.1276390b", { p0: opt.value }) : ('已设置每层剧情规划上限为 ' + opt.value + ' 条。')))
                }
              }
            }, opt.label)
          }),
          h(PcChip, {
            active: customMaxRoutesOpen || !isPresetMaxRoutes,
            disabled: Boolean(busyAction),
            title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.f42ba06c", { p0: PC_MAX_ROUTES_MIN, p1: PC_MAX_ROUTES_MAX }) : ('自定义每层剧情规划条目上限（' + PC_MAX_ROUTES_MIN + '–' + PC_MAX_ROUTES_MAX + ' 条，默认 4 条）')),
            onClick: () => {
              setMaxRoutesDraft(String(maxRoutes))
              setCustomMaxRoutesOpen(true)
            }
          }, !isPresetMaxRoutes ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b254f5c7", { p0: maxRoutes }) : ('自定义(' + maxRoutes + '条)')) : (globalThis.__dshTavernT?.("helperModel.c493338e") ?? "自定义"))),
        (customMaxRoutesOpen || !isPresetMaxRoutes) ? h('div', { className: 'pc-btn-row' },
          h('input', {
            type: 'number', min: PC_MAX_ROUTES_MIN, max: PC_MAX_ROUTES_MAX, step: 1,
            className: 'pc-input is-num',
            'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.3ed59a76") ?? "自定义剧情规划条目上限"),
            placeholder: PC_MAX_ROUTES_MIN + '–' + PC_MAX_ROUTES_MAX,
            value: maxRoutesDraft,
            disabled: Boolean(busyAction),
            onChange: e => setMaxRoutesDraft(e.target.value),
            onKeyDown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitCustomMaxRoutes() } }
          }),
          h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("assetPackCatalogueUi.bce2ef61") ?? "条")),
          h(PcBtn, { small: true, primary: true, disabled: Boolean(busyAction), onClick: commitCustomMaxRoutes }, (globalThis.__dshTavernT?.("plotCompassPanel.4562024d") ?? "应用"))) : null)),

    h(PcSection, {
      title: (globalThis.__dshTavernT?.("plotCompassPanel.f36c387b") ?? "🤖 推演模型设置"),
      helpTitle: (globalThis.__dshTavernT?.("plotCompassPanel.b899ca37") ?? "推演模型设置"),
      note: (globalThis.__dshTavernT?.("plotCompassPanel.5f4e96b7") ?? "所有对话全局共用"),
      help: PC_HELP.model
    },
      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.2c7a1094") ?? "推演模型"),
        help: PC_HELP.model
      },
        h('div', { className: 'pc-tabbar is-3', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.5d2835f5") ?? "剧情罗盘模型") },
          PC_MODEL_OPTIONS.map(opt => {
            const activeMode = pickingIndependentModel ? 'independent' : compassModelMode
            const selected = activeMode === opt.key
            return h('button', {
              key: opt.key,
              type: 'button',
              className: 'pc-tab' + (selected ? ' is-active' : ''),
              disabled: Boolean(busyAction),
              'aria-pressed': selected ? 'true' : 'false',
              title: opt.title,
              onClick: () => {
                if (opt.key === 'independent') {
                  setPickingIndependentModel(true)
                  return
                }
                setPickingIndependentModel(false)
                if (compassModelMode !== opt.key) {
                  saveCompassModel(opt.key, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.9cc00584", { p0: opt.label }) : ('剧情罗盘推演模型已切换为「' + opt.label + '」（全局生效）。')))
                }
              }
            }, opt.label)
          })),
        (compassModelIsObject || pickingIndependentModel) ? (() => {
          const compassEfforts = modelReasoning.key === compassModelKey ? (modelReasoning.value && modelReasoning.value.efforts) || [] : []
          const compassKnown = !compassModelIsObject || modelCatalog.some(group =>
            group.provider === compassModel.provider && Array.isArray(group.models) && group.models.some(m => m.id === compassModel.model)
          )
          const fallbackName = compassModelIsObject ? (compassModel.provider + ' / ' + compassModel.model) : ''
          const effortVal = compassModelIsObject ? (compassModel.reasoningEffort || '') : ''
          return h('div', { className: 'pc-field', style: { marginTop: '4px' } },
            h('select', {
              className: 'pc-select',
              'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.5952340b") ?? "剧情罗盘独立模型"),
              value: compassModelKey,
              disabled: Boolean(busyAction) || catalogLoading,
              onChange: e => {
                const val = e.target.value
                if (!val) return
                saveCompassModel(JSON.parse(val), (globalThis.__dshTavernT?.("plotCompassPanel.0b1325ec") ?? "已切换剧情罗盘独立模型（全局生效）。"))
              }
            },
              !compassModelIsObject ? h('option', { value: '' }, catalogLoading ? (globalThis.__dshTavernT?.("common.8c086d03") ?? "正在加载模型…") : (globalThis.__dshTavernT?.("plotCompassPanel.f5d82d2b") ?? "选择独立模型")) : null,
              !compassKnown && compassModelIsObject ? h('option', { value: compassModelKey }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.e5f2bba5", { p0: fallbackName }) : (fallbackName + '（当前不可用）'))) : null,
              modelCatalog.map(group => h('optgroup', {
                key: group.provider,
                label: group.providerName || group.provider
              }, (group.models || []).map(model => h('option', {
                key: group.provider + '/' + model.id,
                value: JSON.stringify({ provider: group.provider, model: model.id })
              }, model.name || model.id))))),
            compassModelKey ? h('select', {
              className: 'pc-select',
              'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.a1d35fa9") ?? "剧情罗盘推理强度"),
              value: effortVal,
              disabled: Boolean(busyAction) || !compassEfforts.length,
              onChange: e => {
                const next = { provider: compassModel.provider, model: compassModel.model }
                if (e.target.value) next.reasoningEffort = e.target.value
                saveCompassModel(next, (globalThis.__dshTavernT?.("plotCompassPanel.99e6933d") ?? "已更新剧情罗盘推理强度（全局生效）。"))
              }
            },
              h('option', { value: '' }, (globalThis.__dshTavernT?.("plotCompassPanel.92766941") ?? "推理强度：模型默认")),
              effortVal && !compassEfforts.some(item => item.id === effortVal) ? h('option', { value: effortVal }, effortVal) : null,
              compassEfforts.map(item => h('option', { key: item.id, value: item.id }, item.name || item.id))) : null)
        })() : null),

      h(PcRow, {
        stacked: true,
        title: (globalThis.__dshTavernT?.("plotCompassPanel.097cdc5d") ?? "无输出超时上限"),
        helpTitle: (globalThis.__dshTavernT?.("plotCompassPanel.097cdc5d") ?? "无输出超时上限"),
        help: PC_HELP.idleTimeout,
        sub: (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.664849fb", { p0: Math.round(idleTimeoutSec / 60), p1: idleTimeoutSec }) : (`当前：连续 ${Math.round(idleTimeoutSec / 60)} 分钟（${idleTimeoutSec} 秒）无有效输出后停止等待`))
      },
        h('div', { className: 'pc-chip-group', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.9e7e158e") ?? "剧情罗盘无输出超时上限") },
          PC_IDLE_TIMEOUT_PRESETS.map(opt => h('button', {
            key: opt.value,
            type: 'button',
            className: 'pc-chip' + (idleTimeoutSec === opt.value ? ' is-selected' : ''),
            'aria-pressed': idleTimeoutSec === opt.value ? 'true' : 'false',
            disabled: Boolean(busyAction),
            onClick: () => saveIdleTimeout(opt.value)
          }, opt.label))))),

    h(PcSection, {
      title: (globalThis.__dshTavernT?.("fullTemplateExecutor.4e3305a5") ?? "调试日志"),
      helpTitle: (globalThis.__dshTavernT?.("fullTemplateExecutor.4e3305a5") ?? "调试日志"),
      note: activeDebugLogs.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.a28e6093", { p0: activeDebugLogs.length }) : (`最近 ${activeDebugLogs.length} 次`)) : (globalThis.__dshTavernT?.("plotCompassPanel.2785bb66") ?? "本局运行记录"),
      help: PC_HELP.debugLogs
    },
      h(PcDebugLogViewer, {
        logs: activeDebugLogs,
        selectedId: selectedDebugLogId,
        onSelectId: setSelectedDebugLogId,
        loading: loadingDebugLogs,
        onRefresh: loadFullDebugLogs,
        onClear: activeDebugLogs.length ? clearDebugLogs : null,
        onCopy: copyDebugLog,
        onOpenTrace: typeof openTrace === 'function' ? openTraceSession : null
      })),

    h('p', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("common.4d88a9b1") ?? "以上改动即时生效并自动保存，无需手动提交；面板重新打开或切换对话都会保留。")))

  const pasteTrimmedLen = pasteTextDraft.trim().length
  const pasteLengthOk = pasteTrimmedLen >= 200 && pasteTrimmedLen <= 30000

  const novelTabBody = h(Fragment, null,
    isNovelRunning ? h('div', { className: 'pc-alert is-info', role: 'status' },
      h('div', { className: 'pc-alert-left' },
        h(PcSpinner),
        h('span', null, novelTask.progressText || (globalThis.__dshTavernT?.("plotCompassPanel.1d5c9431") ?? "后台正在拆解参考小说叙事骨架…"))),
      h(PcBtn, { small: true, danger: true, disabled: busyAction === 'cancelNovel', onClick: cancelNovelAnalyze }, (globalThis.__dshTavernT?.("plotCompassPanel.61f639f2") ?? "取消拆书"))) : null,

    /* 区块 1：本局小说参考 */
    h(PcSection, {
      title: (globalThis.__dshTavernT?.("plotCompassPanel.6d7ababd") ?? "📖 本局小说参考"),
      helpTitle: (globalThis.__dshTavernT?.("plotCompassPanel.2de92129") ?? "本局小说参考"),
      note: (globalThis.__dshTavernT?.("plotCompassPanel.d094c4f2") ?? "当前对话独立配置"),
      help: PC_HELP.novelRef
    },
      h(PcRow, {
        plain: true,
        title: (globalThis.__dshTavernT?.("plotCompassPanel.4de1b027") ?? "启用小说自适应参考"),
        sub: selectedBlueprint
          ? (novelRef.enabled ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c834a28c", { p0: selectedBlueprint.title, p1: novelModeOpt.label }) : ('已启用「' + selectedBlueprint.title + '」· ' + novelModeOpt.label)) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.e4aed616", { p0: selectedBlueprint.title }) : ('已暂停：已绑定「' + selectedBlueprint.title + '」但暂不注入推演')))
          : (novelBlueprints.length > 0 ? (globalThis.__dshTavernT?.("plotCompassPanel.63d1b4ba") ?? "请先在下方选择一本参考骨架，或点开关快速启用最新骨架") : (globalThis.__dshTavernT?.("plotCompassPanel.ce9cc97c") ?? "全局骨架库暂无内容，请先在下方拆书或粘贴片段"))
      },
        h(PcSwitch, {
          label: (globalThis.__dshTavernT?.("plotCompassPanel.2de92129") ?? "本局小说参考"),
          checked: Boolean(novelRef.enabled && selectedBlueprint),
          disabled: Boolean(busyAction) || (!selectedBlueprint && novelBlueprints.length === 0),
          onChange: next => {
            if (next && !selectedBlueprint && novelBlueprints.length > 0) {
              updateNovelRef({ blueprintId: novelBlueprints[0].id, enabled: true }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.50db1e8f", { p0: novelBlueprints[0].title }) : ('已启用「' + novelBlueprints[0].title + '」作为本局小说参考。')))
              return
            }
            updateNovelRef({ enabled: next }, next ? (globalThis.__dshTavernT?.("plotCompassPanel.1e77c112") ?? "已启用本局小说自适应参考。") : (globalThis.__dshTavernT?.("plotCompassPanel.ef8a5283") ?? "已暂停本局小说参考。"))
          }
        })),

      missingSelectedBlueprint ? h('div', { className: 'pc-alert is-warn', role: 'alert' },
        h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.680ad67a") ?? "当前对局绑定的参考骨架已从全局骨架库删除，请重新选择或清除绑定。")),
        h('div', { className: 'pc-btn-row', style: { justifyContent: 'flex-end' } },
          h(PcBtn, { small: true, disabled: Boolean(busyAction), onClick: () => updateNovelRef({ blueprintId: '', enabled: false }, (globalThis.__dshTavernT?.("plotCompassPanel.f9427317") ?? "已清除失效的小说参考绑定。")) }, (globalThis.__dshTavernT?.("plotCompassPanel.2a308819") ?? "清除绑定")))) : null,

      h(PcField, {
        label: (globalThis.__dshTavernT?.("plotCompassPanel.a57e857e") ?? "选择参考骨架")
      },
        h('select', {
          className: 'pc-select',
          'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.e4bdb427") ?? "选择本局参考小说"),
          value: selectedBlueprint ? selectedBlueprint.id : '',
          disabled: Boolean(busyAction) || novelBlueprints.length === 0,
          onChange: e => {
            const val = e.target.value
            if (!val) {
              updateNovelRef({ blueprintId: '', enabled: false }, (globalThis.__dshTavernT?.("plotCompassPanel.2f272d9b") ?? "已取消本局参考小说绑定。"))
              return
            }
            const chosen = novelBlueprints.find(item => item.id === val)
            updateNovelRef({ blueprintId: val, enabled: true }, chosen ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.a7fe58c5", { p0: chosen.title }) : ('已选用并启用「' + chosen.title + '」。')) : (globalThis.__dshTavernT?.("plotCompassPanel.7c131bfc") ?? "已切换参考骨架。"))
          }
        },
          h('option', { value: '' }, novelBlueprints.length > 0 ? (globalThis.__dshTavernT?.("plotCompassPanel.5664d0b8") ?? "（不使用参考骨架）") : (globalThis.__dshTavernT?.("plotCompassPanel.78e9601d") ?? "（全局骨架库暂无参考小说）")),
          novelBlueprints.map(bp => h('option', { key: bp.id, value: bp.id },
            (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.aa86bb4a", { p0: bp.title, p1: bp.indexedChunks, p2: bp.totalChunks, p3: bp.units?.length || 0 }) : (bp.title + ' · ' + bp.indexedChunks + '/' + bp.totalChunks + '块 · ' + (bp.units?.length || 0) + '单元')))))),

      selectedBlueprint ? h(Fragment, null,
        h(PcField, {
          label: (globalThis.__dshTavernT?.("plotCompassPanel.85dcb293") ?? "参考模式"),
          help: PC_HELP.novelMode,
          hint: novelModeOpt.title
        },
          h('div', { className: 'pc-tabbar', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.a9a93500") ?? "小说参考模式") },
            PC_NOVEL_MODES.map(opt => {
              const selected = novelRef.mode === opt.key
              return h('button', {
                key: opt.key,
                type: 'button',
                className: 'pc-tab' + (selected ? ' is-active' : ''),
                disabled: Boolean(busyAction),
                'aria-pressed': selected ? 'true' : 'false',
                title: opt.title,
                onClick: () => {
                  if (!selected) updateNovelRef({ mode: opt.key }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.2bdbe42d", { p0: opt.label }) : ('小说参考模式已切换为「' + opt.label + '」。')))
                }
              }, opt.label)
            }))),

        h(PcField, {
          label: (globalThis.__dshTavernT?.("plotCompassPanel.fab44846") ?? "参考比重"),
          hint: novelWeightOpt.title
        },
          h('div', { className: 'pc-tabbar is-3', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.948a19dc") ?? "小说参考比重") },
            PC_NOVEL_WEIGHTS.map(opt => {
              const selected = novelRef.weight === opt.key
              return h('button', {
                key: opt.key,
                type: 'button',
                className: 'pc-tab' + (selected ? ' is-active' : ''),
                disabled: Boolean(busyAction),
                'aria-pressed': selected ? 'true' : 'false',
                title: opt.title,
                onClick: () => {
                  if (!selected) updateNovelRef({ weight: opt.key }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.2155f0c8", { p0: opt.label }) : ('参考比重已切换为「' + opt.label + '」。')))
                }
              }, opt.label)
            }))),

        novelRef.mode === 'track_arc' ? h(PcField, {
          label: (globalThis.__dshTavernT?.("plotCompassPanel.07ac7971") ?? "顺轨改编游标"),
          help: PC_HELP.novelCursor
        },
          h('div', { className: 'pc-novel-box' + (novelRef.enabled ? ' is-active' : '') },
            novelUnits.length > 0 && currentNovelUnit
              ? h(Fragment, null,
                  h('div', { className: 'pc-section-head' },
                    h('div', { className: 'pc-badge-row' },
                      h(PcBadge, { tone: 'ok' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b5a908d8", { p0: safeCursorUnit + 1, p1: novelUnits.length }) : ('单元 #' + (safeCursorUnit + 1) + ' / ' + novelUnits.length))),
                      h('strong', { style: { fontSize: '12px' } }, currentNovelUnit.chapterLabel)),
                    h(PcBadge, null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.70df57f7", { p0: currentNovelUnit.chunkStart, p1: currentNovelUnit.chunkEnd }) : ('原文块 ' + currentNovelUnit.chunkStart + '–' + currentNovelUnit.chunkEnd)))),
                  h('p', { className: 'pc-meta-line' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.d84ed94f") ?? "戏剧核心：")), currentNovelUnit.dramaticCore),
                  currentNovelUnit.frictionDesign ? h('p', { className: 'pc-meta-line is-subtle' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.e323bf21") ?? "阻力设计：")), currentNovelUnit.frictionDesign) : null)
              : h('p', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.cb1ce562") ?? "该骨架尚未提取可用桥段单元。")),
            novelRef.graftNote ? h('p', { className: 'pc-meta-line is-subtle' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.3037d622") ?? "最近嫁接：")), novelRef.graftNote) : null,
            h('div', { className: 'pc-btn-row' },
              h(PcBtn, {
                small: true,
                disabled: Boolean(busyAction) || safeCursorUnit <= 0,
                onClick: () => updateNovelRef({ cursorUnit: Math.max(0, safeCursorUnit - 1) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ed0d6c58", { p0: safeCursorUnit }) : ('游标已回退到单元 #' + safeCursorUnit)))
              }, (globalThis.__dshTavernT?.("plotCompassPanel.6e8f83ae") ?? "◀ 上一单元")),
              h(PcBtn, {
                small: true,
                disabled: Boolean(busyAction) || safeCursorUnit >= Math.max(0, novelUnits.length - 1),
                onClick: () => updateNovelRef({ cursorUnit: Math.min(Math.max(0, novelUnits.length - 1), safeCursorUnit + 1) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.010b2579", { p0: safeCursorUnit + 2 }) : ('游标已前进到单元 #' + (safeCursorUnit + 2))))
              }, (globalThis.__dshTavernT?.("plotCompassPanel.d48136f4") ?? "▶ 下一单元")),
              h(PcBtn, {
                small: true,
                disabled: Boolean(busyAction) || (safeCursorUnit === 0 && !(novelRef.adaptedUnits?.length) && !(novelRef.skippedUnits?.length)),
                onClick: () => updateNovelRef({ resetProgress: true }, (globalThis.__dshTavernT?.("plotCompassPanel.cc44d985") ?? "已重置顺轨改编游标至第 1 单元。"))
              }, (globalThis.__dshTavernT?.("plotCompassPanel.a551cff1") ?? "↺ 重置起点")),
              novelUnits.length > 0 ? h(PcChip, {
                onClick: () => setCursorUnitsOpen(!cursorUnitsOpen)
              }, cursorUnitsOpen ? (globalThis.__dshTavernT?.("plotCompassPanel.58c729fb") ?? "▾ 收起目录") : (globalThis.__dshTavernT?.("plotCompassPanel.0038ec01") ?? "▸ 跳转单元")) : null,
              selectedBlueprint.indexedChunks < selectedBlueprint.totalChunks ? h(PcBtn, {
                small: true,
                disabled: Boolean(busyAction) || isNovelRunning,
                onClick: () => runContinueNovel(selectedBlueprint.id)
              }, (globalThis.__dshTavernT?.("plotCompassPanel.24bfa571") ?? "续拆下一段")) : null),
            cursorUnitsOpen && novelUnits.length > 0 ? h('div', { className: 'pc-unit-list', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.1c3646a6") ?? "顺轨单元目录") },
              novelUnits.map(unit => {
                const isCurrent = unit.index === safeCursorUnit
                const isAdapted = Array.isArray(novelRef.adaptedUnits) && novelRef.adaptedUnits.includes(unit.index)
                const isSkipped = Array.isArray(novelRef.skippedUnits) && novelRef.skippedUnits.includes(unit.index)
                return h('div', { key: unit.id, className: 'pc-unit-item' + (isCurrent ? ' is-current' : '') },
                  h('div', { className: 'pc-unit-item-head' },
                    h('span', null,
                      (isCurrent ? '▶ ' : '') + '#' + (unit.index + 1) + ' ' + unit.chapterLabel +
                      (isAdapted ? (globalThis.__dshTavernT?.("plotCompassPanel.57a573c9") ?? " 〔已演〕") : (isSkipped ? (globalThis.__dshTavernT?.("plotCompassPanel.0c1a388b") ?? " 〔已跳过〕") : ''))),
                    !isCurrent ? h(PcChip, {
                      disabled: Boolean(busyAction),
                      onClick: () => updateNovelRef({ cursorUnit: unit.index }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.7b7a7db8", { p0: unit.index + 1 }) : ('游标已跳转至单元 #' + (unit.index + 1))))
                    }, (globalThis.__dshTavernT?.("plotCompassPanel.b5f6cc46") ?? "定位到此")) : h(PcBadge, { tone: 'ok' }, (globalThis.__dshTavernT?.("common.25e74dce") ?? "当前"))))
              })) : null)) : null,

        novelRef.enabled ? h(Fragment, null,
          h('p', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.5985314c") ?? "✓ 已实时向正文与候选项注入脱敏笔法、对话拉扯与阻力技法（绝不泄露书名与原著专有名词）。")),
          h('div', { className: 'pc-btn-row' },
            h(PcBtn, {
              small: true, primary: true,
              disabled: Boolean(busyAction) || isRunning,
              onClick: () => { setPanelTab('routes'); runGenerate('all') }
            }, (globalThis.__dshTavernT?.("plotCompassPanel.e92e7031") ?? "✦ 按当前小说参考重推路线")))) : null) : null),

    /* 区块 2：全局叙事骨架库 */
    h(PcSection, {
      title: (globalThis.__dshTavernT?.("plotCompassPanel.e5d39e94") ?? "📚 全局叙事骨架库"),
      helpTitle: (globalThis.__dshTavernT?.("plotCompassPanel.3313caa0") ?? "全局叙事骨架库"),
      note: (globalThis.__dshTavernT?.("plotCompassPanel.0d40579b") ?? "所有对话全局共享"),
      help: PC_HELP.novelLibrary,
      actions: h(Fragment, null,
        h(PcChip, {
          active: novelAddMode === 'script',
          disabled: Boolean(busyAction) || isNovelRunning,
          onClick: () => {
            if (novelAddMode === 'script') {
              setNovelAddMode('')
            } else {
              setNovelAddMode('script')
              loadScriptSources()
            }
          }
        }, (globalThis.__dshTavernT?.("plotCompassPanel.d242a926") ?? "+ 从剧本库拆书")),
        h(PcChip, {
          active: novelAddMode === 'paste',
          disabled: Boolean(busyAction) || isNovelRunning,
          onClick: () => setNovelAddMode(novelAddMode === 'paste' ? '' : 'paste')
        }, (globalThis.__dshTavernT?.("plotCompassPanel.039d3ae6") ?? "+ 粘贴小说片段")))
    },
      novelAddMode === 'script' ? h('div', { className: 'pc-novel-box', role: 'region', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.9e552d73") ?? "从剧本库拆书") },
        !scriptLibraryAvailable
          ? h('p', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.125963b0") ?? "当前宿主环境未开放剧本库顺序读取接口（scriptLibraryRead），请改用「+ 粘贴小说片段」功能。"))
          : (() => {
              const chosenSource = novelSources.find(item => item && item.path === selectedScriptPath) || null
              const totalSourceChunks = Number(chosenSource?.chunkCount) || 0
              return h(Fragment, null,
                h('div', { className: 'pc-btn-row' },
                  h('select', {
                    className: 'pc-select',
                    style: { flex: '1 1 160px', minWidth: 0 },
                    'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.758da653") ?? "选择剧本库小说"),
                    value: selectedScriptPath,
                    disabled: Boolean(busyAction) || novelSourcesLoading || isNovelRunning,
                    onChange: e => setSelectedScriptPath(e.target.value)
                  },
                    novelSources.length === 0
                      ? h('option', { value: '' }, novelSourcesLoading ? (globalThis.__dshTavernT?.("plotCompassPanel.376f0235") ?? "正在加载剧本库…") : (globalThis.__dshTavernT?.("plotCompassPanel.bf2b7235") ?? "剧本库暂无可用小说文件"))
                      : novelSources.map(src => h('option', { key: src.path, value: src.path },
                          (src.title || src.path) + (src.chunkCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.9c62549c", { p0: src.chunkCount }) : ('（' + src.chunkCount + ' 块）')) : '')))),
                  h(PcBtn, { small: true, disabled: novelSourcesLoading || Boolean(busyAction), onClick: loadScriptSources }, novelSourcesLoading ? (globalThis.__dshTavernT?.("plotCompassPanel.ea0ab149") ?? "刷新中…") : (globalThis.__dshTavernT?.("plotCompassPanel.de81106c") ?? "↻ 刷新")),
                  canOpenScriptLibrary ? h(PcBtn, {
                    small: true,
                    title: (globalThis.__dshTavernT?.("plotCompassPanel.9cca499f") ?? "打开右侧栏「剧本库」，导入或管理小说与剧本"),
                    onClick: openScriptLibrary
                  }, (globalThis.__dshTavernT?.("plotCompassPanel.7d484fe7") ?? "前往剧本库 ↗")) : null),
                h('input', {
                  type: 'text',
                  className: 'pc-input',
                  maxLength: 60,
                  placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.46f828be") ?? "骨架展示标题（留空默认使用文件名）"),
                  value: scriptTitleDraft,
                  disabled: Boolean(busyAction) || isNovelRunning,
                  onChange: e => setScriptTitleDraft(e.target.value)
                }),
                h('div', { className: 'pc-btn-row' },
                  h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.c9b2f276") ?? "拆书规模：")),
                  PC_NOVEL_BATCH_PRESETS.map(opt => h(PcChip, {
                    key: opt.key,
                    active: scriptBatchDepth === opt.value,
                    disabled: Boolean(busyAction) || isNovelRunning,
                    title: opt.title,
                    onClick: () => setScriptBatchDepth(opt.value)
                  }, opt.label))),
                h('div', { className: 'pc-btn-row' },
                  h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.6c90c504") ?? "起始块（选填）：")),
                  h('input', {
                    type: 'number',
                    min: 1,
                    max: totalSourceChunks > 0 ? totalSourceChunks : 9999,
                    step: 1,
                    className: 'pc-input is-num',
                    'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.fd00c319") ?? "拆书起始块序号"),
                    placeholder: '1',
                    value: scriptStartChunkDraft,
                    disabled: Boolean(busyAction) || isNovelRunning,
                    onChange: e => setScriptStartChunkDraft(e.target.value)
                  }),
                  h('span', { className: 'pc-hint' }, totalSourceChunks > 0
                    ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.acb97346", { p0: totalSourceChunks }) : ('共 ' + totalSourceChunks + ' 块（留空从头拆，填更大数字可跳过开篇铺垫）'))
                    : (globalThis.__dshTavernT?.("plotCompassPanel.9fce2cf6") ?? "留空从头拆，填更大数字可跳过开篇铺垫"))),
                h('label', { className: 'pc-inline-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: bindAfterAnalyze,
                    onChange: e => setBindAfterAnalyze(Boolean(e.target.checked))
                  }),
                  h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.1a2cd29f") ?? "拆书完成后自动启用到当前对局"))),
                h('div', { className: 'pc-btn-row' },
                  h(PcBtn, {
                    small: true, primary: true,
                    disabled: Boolean(busyAction) || isNovelRunning || !selectedScriptPath,
                    onClick: () => runAnalyzeNovel('script')
                  }, (globalThis.__dshTavernT?.("plotCompassPanel.25b6a9b5") ?? "开始提炼叙事骨架")),
                  h(PcBtn, { small: true, onClick: () => setNovelAddMode('') }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))))
            })()) : null,

      novelAddMode === 'paste' ? h('div', { className: 'pc-novel-box', role: 'region', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.375f624d") ?? "粘贴小说片段拆书") },
        h('input', {
          type: 'text',
          className: 'pc-input',
          'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.ca5206da") ?? "小说片段标题"),
          maxLength: 60,
          placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.9914d1cb") ?? "给这段小说参考起个名字（如：密室反杀桥段 / 某书第三卷）"),
          value: pasteTitleDraft,
          disabled: Boolean(busyAction) || isNovelRunning,
          onChange: e => setPasteTitleDraft(e.target.value)
        }),
        h('textarea', {
          className: 'pc-textarea',
          'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.2416c23e") ?? "小说片段内容"),
          placeholder: (globalThis.__dshTavernT?.("plotCompassPanel.eac71b13") ?? "直接粘贴 200–30,000 字的小说章节或精彩冲突片段。将自动按批连续拆完全部粘贴内容，保留笔法、对话拉扯、节拍与阻力设计并脱敏人名…"),
          value: pasteTextDraft,
          disabled: Boolean(busyAction) || isNovelRunning,
          onChange: e => setPasteTextDraft(e.target.value)
        }),
        h('div', { className: 'pc-section-head' },
          h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.64c4b5be", { p0: pasteTrimmedLen }) : ('当前字数：' + pasteTrimmedLen + ' / 30,000（自动连续拆完全部粘贴字数）'))),
          h('label', { className: 'pc-inline-check' },
            h('input', {
              type: 'checkbox',
              checked: bindAfterAnalyze,
              onChange: e => setBindAfterAnalyze(Boolean(e.target.checked))
            }),
            h('span', null, (globalThis.__dshTavernT?.("plotCompassPanel.3a5fbb4d") ?? "拆完自动启用到本局")))),
        h('div', { className: 'pc-btn-row' },
          h(PcBtn, {
            small: true, primary: true,
            disabled: Boolean(busyAction) || isNovelRunning || !pasteLengthOk,
            onClick: () => runAnalyzeNovel('paste')
          }, (globalThis.__dshTavernT?.("plotCompassPanel.9fa79356") ?? "开始拆书提炼")),
          h(PcBtn, { small: true, onClick: () => setNovelAddMode('') }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")))) : null,

      novelBlueprints.length === 0
        ? h('div', { className: 'pc-empty' },
            h('p', null, (globalThis.__dshTavernT?.("plotCompassPanel.d682a285") ?? "全局叙事骨架库暂无参考小说。")),
            h('p', { className: 'pc-hint' }, (globalThis.__dshTavernT?.("plotCompassPanel.915bb3f0") ?? "你可以从「剧本库」连拆多段/拆完全书，或直接粘贴 200–30,000 字精彩片段一次拆完；启用后将同步赋能路线推演、正文笔法与候选项。")))
        : h('div', { className: 'pc-cards' }, novelBlueprints.map(bp => {
            const isSelected = novelRef.blueprintId === bp.id
            const isExpanded = expandedBlueprintId === bp.id
            const remainChunks = Math.max(0, (bp.totalChunks || 0) - (bp.indexedChunks || 0))
            const hasMoreChunks = remainChunks > 0
            const units = Array.isArray(bp.units) ? bp.units : []
            const dna = bp.dna || {}
            const isConfirmingDel = confirmDeleteBpId === bp.id
            return h('article', {
              key: bp.id,
              className: 'pc-card' + (isSelected && novelRef.enabled ? ' is-pinned' : '')
            },
              h('header', { className: 'pc-card-head' },
                h('div', { className: 'pc-card-titles' },
                  h('h4', { className: 'pc-card-title' }, '📖 ' + bp.title)),
                h('div', { className: 'pc-badge-row' },
                  h(PcBadge, null, bp.sourceKind === 'paste' ? (globalThis.__dshTavernT?.("plotCompassPanel.6d224bce") ?? "粘贴片段") : (globalThis.__dshTavernT?.("resourcesLibrary.adba3022") ?? "剧本库")),
                  h(PcBadge, { tone: hasMoreChunks ? 'warn' : 'ok' },
                    (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.bc187faf", { p0: bp.indexedChunks, p1: bp.totalChunks, p2: units.length }) : ('已拆 ' + bp.indexedChunks + '/' + bp.totalChunks + ' 块 · ' + units.length + ' 单元'))),
                  isSelected ? h(PcBadge, { tone: novelRef.enabled ? 'ok' : 'off' }, novelRef.enabled ? (globalThis.__dshTavernT?.("plotCompassPanel.1f9699e9") ?? "★ 本局启用中") : (globalThis.__dshTavernT?.("plotCompassPanel.30ab613b") ?? "本局已选(暂停)")) : null)),
              dna.toneAndPacing ? h('p', { className: 'pc-card-summary' }, dna.toneAndPacing) : null,
              isExpanded ? h('div', { className: 'pc-novel-box' },
                dna.proseCraft ? h('p', { className: 'pc-meta-line' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.ca9ff1ab") ?? "笔法质感：")), dna.proseCraft) : null,
                Array.isArray(dna.dialoguePatterns) && dna.dialoguePatterns.length > 0
                  ? h('p', { className: 'pc-meta-line' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.63e16c0f") ?? "对话博弈：")), dna.dialoguePatterns.join('；')) : null,
                dna.pacingSignature ? h('p', { className: 'pc-meta-line' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.71fa62a1") ?? "悬念节律：")), dna.pacingSignature) : null,
                Array.isArray(dna.conflictEngines) && dna.conflictEngines.length > 0
                  ? h('p', { className: 'pc-meta-line' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.6229c209") ?? "冲突引擎：")), dna.conflictEngines.join('；')) : null,
                Array.isArray(dna.frictionPatterns) && dna.frictionPatterns.length > 0
                  ? h('p', { className: 'pc-meta-line' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.75451a5e") ?? "阻力范式：")), dna.frictionPatterns.join('；')) : null,
                Array.isArray(dna.twistTechniques) && dna.twistTechniques.length > 0
                  ? h('p', { className: 'pc-meta-line' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.5615ab1a") ?? "反转手法：")), dna.twistTechniques.join('；')) : null,
                dna.arcStructure ? h('p', { className: 'pc-meta-line is-subtle' }, h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.f9eb8c61") ?? "弧光结构：")), dna.arcStructure) : null,
                units.length > 0 ? h('div', { className: 'pc-unit-list' },
                  units.map(u => h('div', { key: u.id, className: 'pc-unit-item' },
                    h('div', { className: 'pc-unit-item-head' },
                      h('strong', null, '#' + (u.index + 1) + ' ' + u.chapterLabel),
                      h('span', { className: 'pc-hint' }, 'chunks ' + u.chunkStart + '–' + u.chunkEnd)),
                    h('span', null, u.dramaticCore),
                    Array.isArray(u.beatProgression) && u.beatProgression.length > 0
                      ? h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.81c2e4c4", { p0: u.beatProgression.join(' → ') }) : ('节拍：' + u.beatProgression.join(' → ')))) : null,
                    u.frictionDesign ? h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.6cbfcfee", { p0: u.frictionDesign }) : ('阻力：' + u.frictionDesign))) : null,
                    u.sceneCraft ? h('span', { className: 'pc-hint' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3a2fac97", { p0: u.sceneCraft }) : ('演出抓手：' + u.sceneCraft))) : null))) : null) : null,
              h('footer', { className: 'pc-btn-row' },
                h(PcBtn, {
                  small: true,
                  primary: !isSelected,
                  disabled: Boolean(busyAction),
                  onClick: () => updateNovelRef(
                    { blueprintId: bp.id, enabled: true },
                    (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3577b249", { p0: bp.title }) : ('已在当前对局选用并启用「' + bp.title + '」（正文与候选项技法已同步生效）。'))
                  )
                }, isSelected && novelRef.enabled ? (globalThis.__dshTavernT?.("plotCompassPanel.a08a95a7") ?? "✓ 本局已启用") : (globalThis.__dshTavernT?.("plotCompassPanel.5c753a85") ?? "本局选用")),
                hasMoreChunks ? h(PcBtn, {
                  small: true,
                  disabled: Boolean(busyAction) || isNovelRunning,
                  onClick: () => runContinueNovel(bp.id, 1)
                }, (globalThis.__dshTavernT?.("plotCompassPanel.24bfa571") ?? "续拆下一段")) : null,
                hasMoreChunks && remainChunks > 16 ? h(PcBtn, {
                  small: true,
                  disabled: Boolean(busyAction) || isNovelRunning,
                  title: (globalThis.__dshTavernT?.("plotCompassPanel.33607675") ?? "连续拆完该参考小说剩余的所有分段（随时可取消并保留已拆进度）"),
                  onClick: () => runContinueNovel(bp.id, 'all')
                }, (globalThis.__dshTavernT?.("plotCompassPanel.fabaeec6") ?? "连拆余下")) : null,
                bp.sourceKind === 'script' ? h(PcChip, {
                  disabled: Boolean(busyAction) || isNovelRunning || !scriptLibraryAvailable,
                  title: (globalThis.__dshTavernT?.("plotCompassPanel.c4b30643") ?? "强制从头重新拆解该剧本文件"),
                  onClick: () => runAnalyzeNovel('script', { sourcePath: bp.sourcePath, title: bp.title, force: true, bindToGame: false, startChunk: 0, maxBatches: scriptBatchDepth })
                }, (globalThis.__dshTavernT?.("plotCompassPanel.62544b41") ?? "重拆")) : null,
                h(PcChip, {
                  onClick: () => setExpandedBlueprintId(isExpanded ? '' : bp.id)
                }, isExpanded ? (globalThis.__dshTavernT?.("plotCompassPanel.607cbf49") ?? "收起骨架") : (globalThis.__dshTavernT?.("plotCompassPanel.6699a4ec") ?? "查看骨架")),
                isConfirmingDel
                  ? h(Fragment, null,
                      h(PcBtn, { small: true, danger: true, disabled: Boolean(busyAction), onClick: () => deleteNovelBlueprint(bp.id) }, (globalThis.__dshTavernT?.("assetPackUi.3c06abe1") ?? "确认删除")),
                      h(PcChip, { onClick: () => setConfirmDeleteBpId('') }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")))
                  : h(PcChip, {
                      disabled: Boolean(busyAction),
                      onClick: () => setConfirmDeleteBpId(bp.id)
                    }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))))
          }))))

  const fallbackQuickPrompts = activeFocusedRoute ? PC_FOCUSED_QUICK_PROMPTS : PC_BRAINSTORM_QUICK_PROMPTS
  const stalePredictedItems = (savedSuggestions && Array.isArray(savedSuggestions.items) && savedSuggestions.items.length > 0)
    ? savedSuggestions.items
    : (Array.isArray(predictedSuggestions.items) && predictedSuggestions.items.length > 0 ? predictedSuggestions.items : null)
  const activeQuickPrompts = liveSuggestionItems
    || (isChatRunning && stalePredictedItems ? stalePredictedItems : null)
    || (isPredictingSuggestions ? [] : fallbackQuickPrompts)
  const isUsingPredictedPrompts = Boolean(liveSuggestionItems || (isChatRunning && stalePredictedItems))

  const brainstormTabBody = h('div', { className: 'pc-brainstorm-layout', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.e849e696") ?? "剧情罗盘脑暴工作台") },
    h('div', { className: 'pc-brainstorm-top' },
      isRunning ? h('div', { className: 'pc-alert is-info', role: 'status' },
        h('div', { className: 'pc-alert-left' },
          h(PcSpinner),
          h('span', null, task.scope === 'chat'
            ? (globalThis.__dshTavernT?.("plotCompassPanel.04ed8f64") ?? "脑暴灵感助手正在结合人设、现场定格") + (activeFocusedRoute ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.fdff5836", { p0: activeFocusedRoute.route.title }) : ('与聚焦路线「' + activeFocusedRoute.route.title + '」')) : (activeGoal ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.d0719e5c", { p0: activeGoal.horizonLabel }) : ('与' + activeGoal.horizonLabel + '目标导向')) : (globalThis.__dshTavernT?.("plotCompassPanel.62d061e2") ?? "与世界书暗线"))) + (globalThis.__dshTavernT?.("plotCompassPanel.ff3cad7a") ?? "构思回复…")
            : (globalThis.__dshTavernT?.("plotCompassPanel.3cbe13b6") ?? "后台正在推演路线…（不影响继续脑暴）")))) : null,

      activeFocusedRoute
        ? h(Fragment, null,
            h('section', { className: 'pc-focus-banner', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.f7621ee6") ?? "当前聚焦讨论路线") },
              h('div', { className: 'pc-section-head' },
                h('div', { className: 'pc-badge-row' },
                  h('span', { className: 'pc-focus-title' }, (globalThis.__dshTavernT?.("plotCompassPanel.33641aae") ?? "📌 正在围绕此路线脑爆")),
                  h(PcBadge, { tone: 'ok' }, activeFocusedRoute.horizonMeta.label + ' · ' + activeFocusedRoute.horizonMeta.span),
                  h(PcHelpToggle, { title: (globalThis.__dshTavernT?.("plotCompassPanel.503f125a") ?? "脑爆灵感"), open: brainstormHelpOpen, onToggle: value => setBrainstormHelpOpen(Boolean(value)) })),
                h(PcChip, { onClick: () => setFocusedRoute(null), title: (globalThis.__dshTavernT?.("plotCompassPanel.5ec5d804") ?? "退出单路线聚焦，切回全局自由脑爆") }, (globalThis.__dshTavernT?.("plotCompassPanel.12faa9d4") ?? "× 退出聚焦"))),
              brainstormHelpOpen ? pcHelpPop((globalThis.__dshTavernT?.("plotCompassPanel.503f125a") ?? "脑爆灵感"), PC_HELP.brainstorm, () => setBrainstormHelpOpen(false), brainstormHelpRef) : null,
              h('div', { className: 'pc-card-titles' },
                activeFocusedRoute.route.tag ? h('span', { className: 'pc-route-tag' }, '〔' + activeFocusedRoute.route.tag + '〕') : null,
                h('strong', { className: 'pc-focus-route-name' }, activeFocusedRoute.route.title),
                activeFocusedRoute.isPinned ? h(PcBadge, { tone: 'ok' }, (globalThis.__dshTavernT?.("plotCompassPanel.aef24b13") ?? "★ 已锚定")) : null),
              activeFocusedRoute.steps.length > 0
                ? h('p', { className: 'pc-meta-line is-subtle' },
                    (globalThis.__dshTavernT?.("plotCompassPanel.ccaeec84") ?? "节拍进度 ") + activeFocusedRoute.doneCount + '/' + activeFocusedRoute.steps.length +
                    (activeFocusedRoute.nextStep ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.ff59df5b", { p0: activeFocusedRoute.nextStep.text }) : (' · 当前卡点：' + activeFocusedRoute.nextStep.text)) : (globalThis.__dshTavernT?.("plotCompassPanel.37ad4986") ?? " · 全部节拍已达成")))
                : (activeFocusedRoute.route.summary || activeFocusedRoute.route.vision
                  ? h('p', { className: 'pc-meta-line is-subtle' }, activeFocusedRoute.route.summary || activeFocusedRoute.route.vision)
                  : null)),
            compass.situationDigest ? h('div', { className: 'pc-focus-digest-row' },
              h('button', {
                type: 'button',
                className: 'pc-focus-digest-toggle',
                'aria-expanded': focusedDigestOpen ? 'true' : 'false',
                onClick: () => setFocusedDigestOpen(!focusedDigestOpen)
              }, (focusedDigestOpen ? (globalThis.__dshTavernT?.("plotCompassPanel.11445cfc") ?? "▾ 收起") : (globalThis.__dshTavernT?.("plotCompassPanel.9b844aa5") ?? "▸ 查看")) + (globalThis.__dshTavernT?.("plotCompassPanel.c38e6325") ?? "当前局势定格")),
              chatHistory.length > 0 ? h(PcChip, { disabled: isRunning || Boolean(busyAction), onClick: clearCompassChatHistory }, (globalThis.__dshTavernT?.("stageAssetPackCardUi.471a44a6") ?? "清空记录")) : null) : null,
            focusedDigestOpen && compass.situationDigest
              ? h('p', { className: 'pc-digest pc-focus-digest-body' }, compass.situationDigest)
              : null)
        : h('section', { className: 'pc-context-strip', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.b6bea79f") ?? "当前局势定格与脑暴上下文") },
            h('div', { className: 'pc-section-head' },
              h('span', { className: 'pc-label-row' },
                h('span', { className: 'pc-context-dot', 'aria-hidden': 'true' }),
                h('span', { className: 'pc-section-title' }, (globalThis.__dshTavernT?.("plotCompassPanel.c38e6325") ?? "当前局势定格")),
                h(PcHelpToggle, { title: (globalThis.__dshTavernT?.("plotCompassPanel.503f125a") ?? "脑爆灵感"), open: brainstormHelpOpen, onToggle: value => setBrainstormHelpOpen(Boolean(value)) })),
              h('div', { className: 'pc-btn-row' },
                chatHistory.length > 0
                  ? h(PcChip, { disabled: isRunning || Boolean(busyAction), onClick: clearCompassChatHistory }, (globalThis.__dshTavernT?.("stageAssetPackCardUi.471a44a6") ?? "清空记录"))
                  : null,
                h('button', {
                  type: 'button',
                  className: 'pc-help-close',
                  'aria-expanded': digestExpanded ? 'true' : 'false',
                  onClick: () => setDigestExpanded(!digestExpanded)
                }, digestExpanded ? (globalThis.__dshTavernT?.("plotCompassPanel.a020ccf2") ?? "收起 ▴") : (globalThis.__dshTavernT?.("plotCompassPanel.b686bcaf") ?? "展开 ▾")))),
            brainstormHelpOpen ? pcHelpPop((globalThis.__dshTavernT?.("plotCompassPanel.503f125a") ?? "脑爆灵感"), PC_HELP.brainstorm, () => setBrainstormHelpOpen(false), brainstormHelpRef) : null,
            digestExpanded ? h(Fragment, null,
              h('p', { className: 'pc-digest pc-context-digest' },
                compass.situationDigest || (globalThis.__dshTavernT?.("plotCompassPanel.ff97640b") ?? "尚未生成局势摘要，可直接发起脑暴讨论灵感，或点击顶栏「✦ 推演多路线」同步当前局势。")),
              (activeGoal || active.shortTerm || active.midTerm || active.longTerm)
                ? h('div', { className: 'pc-chip-group' },
                    activeGoal ? h(PcChip, {
                      tone: 'goal',
                      title: (globalThis.__dshTavernT?.("plotCompassPanel.60e0d962") ?? "点击切回「路线」查看目标导向"),
                      onClick: () => { setActiveHorizon(activeGoal.horizon); setPanelTab('routes') }
                    }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c174984d", { p0: activeGoal.horizonLabel, p1: activeGoal.text }) : ('🎯 ' + activeGoal.horizonLabel + '目标：' + activeGoal.text))) : null,
                    active.shortTerm ? h(PcChip, {
                      tone: 'ok',
                      title: (globalThis.__dshTavernT?.("plotCompassPanel.b81d25ec") ?? "点击聚焦此今期路线脑爆"),
                      onClick: () => openBrainstormForRoute('shortTerm', active.shortTerm)
                    }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.40d4ca31", { p0: active.shortTerm.tag || active.shortTerm.title }) : ('★ 今期：' + (active.shortTerm.tag || active.shortTerm.title)))) : null,
                    active.midTerm ? h(PcChip, {
                      tone: 'ok',
                      title: (globalThis.__dshTavernT?.("plotCompassPanel.aac37c47") ?? "点击聚焦此中期路线脑爆"),
                      onClick: () => openBrainstormForRoute('midTerm', active.midTerm)
                    }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b7a85f70", { p0: active.midTerm.tag || active.midTerm.title }) : ('★ 中期：' + (active.midTerm.tag || active.midTerm.title)))) : null,
                    active.longTerm ? h(PcChip, {
                      tone: 'ok',
                      title: (globalThis.__dshTavernT?.("plotCompassPanel.fac99023") ?? "点击聚焦此长期路线脑爆"),
                      onClick: () => openBrainstormForRoute('longTerm', active.longTerm)
                    }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.c1807528", { p0: active.longTerm.tag || active.longTerm.title }) : ('★ 长期：' + (active.longTerm.tag || active.longTerm.title)))) : null)
                : null) : null)),

    h('div', { ref: chatFeedRef, className: 'pc-chat-feed', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.3b96e804") ?? "剧情罗盘脑暴对话记录") },
      activeFocusedRoute ? h('div', { className: 'pc-feed-divider' },
        h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.aae5cd9d", { p0: activeFocusedRoute.route.title }) : ('已载入「' + activeFocusedRoute.route.title + '」上下文')))) : null,
      chatHistory.length === 0 && !isChatRunning
        ? h('div', { className: 'pc-empty pc-brainstorm-empty' },
            h('strong', null, activeFocusedRoute ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.5e792e6b", { p0: activeFocusedRoute.route.title }) : ('围绕「' + activeFocusedRoute.route.title + '」开始细化')) : (globalThis.__dshTavernT?.("plotCompassPanel.29309826") ?? "💬 编剧搭档脑暴台")),
            h('p', { className: 'pc-hint' },
              activeFocusedRoute
                ? (globalThis.__dshTavernT?.("plotCompassPanel.164054b8") ?? "你可以追问这条路线的阻力升级、人物反制或反转节奏；讨论满意后可一键更新对应路线卡片，或直接设为临时微调引导。")
                : (globalThis.__dshTavernT?.("plotCompassPanel.5b838b35") ?? "在这里像和编剧搭档聊天一样自由试探剧情点子、挖掘世界书暗线或打磨人物动机。对话不会覆盖现有路线，满意后再一键落盘。")))
        : h(Fragment, null,
            chatHistory.map(msg => {
              const isUser = msg.role === 'user'
              const scopeBadge = msg.scopeApplied === 'shortTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.37c6838b") ?? "今期")
                : msg.scopeApplied === 'midTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.f47d512e") ?? "中期")
                : msg.scopeApplied === 'longTerm' ? (globalThis.__dshTavernT?.("plotCompassPanel.527a5685") ?? "长期")
                : msg.scopeApplied === 'all' ? (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部") : ''
              const applyTargetHorizon = activeFocusedRoute ? activeFocusedRoute.horizon : 'shortTerm'
              const applyTargetLabel = activeFocusedRoute ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.13ef61fd", { p0: activeFocusedRoute.horizonMeta.label }) : ('更新' + activeFocusedRoute.horizonMeta.label + '路线')) : (globalThis.__dshTavernT?.("plotCompassPanel.9b5a71e7") ?? "应用为今期")
              return h('div', { key: msg.id, className: 'pc-chat-msg ' + (isUser ? 'is-user' : 'is-assistant') },
                !isUser ? h('div', { className: 'pc-chat-card-head' },
                  h('span', { className: 'pc-chat-role-tag' }, activeFocusedRoute ? (globalThis.__dshTavernT?.("plotCompassPanel.5aa4a8ba") ?? "路线细化建议") : (globalThis.__dshTavernT?.("plotCompassPanel.96e213b4") ?? "导演策略建议"))) : null,
                h('div', { className: 'pc-chat-bubble' + (!isUser ? ' is-markdown' : '') },
                  isUser ? msg.text : h(PcMarkdownText, { text: msg.text })),
                !isUser ? h('div', { className: 'pc-btn-row pc-chat-actions' },
                  scopeBadge
                    ? h(PcChip, {
                        tone: 'ok',
                        onClick: () => {
                          if (msg.scopeApplied && msg.scopeApplied !== 'all') setActiveHorizon(msg.scopeApplied)
                          setPanelTab('routes')
                        }
                      }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.b4eb3203", { p0: scopeBadge }) : ('★ 已更新「' + scopeBadge + '」路线 · 查看 →')))
                    : h(Fragment, null,
                        h(PcChip, {
                          active: true,
                          disabled: isRunning || Boolean(busyAction),
                          title: (globalThis.__dshTavernT?.("plotCompassPanel.964ddcff") ?? "将上面讨论的方案立即生成并更新对应跨度路线卡片"),
                          onClick: () => applyBrainstormIdea(applyTargetHorizon, msg.text)
                        }, '✨ ' + applyTargetLabel),
                        h(PcChip, {
                          disabled: isRunning || Boolean(busyAction),
                          title: (globalThis.__dshTavernT?.("plotCompassPanel.753a16eb") ?? "将上面讨论的方案同步规划进今/中/长期全部路线"),
                          onClick: () => applyBrainstormIdea('all', msg.text)
                        }, (globalThis.__dshTavernT?.("plotCompassPanel.2c1e7d10") ?? "✦ 应用为全局")),
                        h(PcChip, {
                          disabled: isRunning || Boolean(busyAction),
                          title: (globalThis.__dshTavernT?.("plotCompassPanel.df47c24b") ?? "不重推路线，将此思路精炼写入「微调引导」，下轮正文立即生效"),
                          onClick: () => applyIdeaAsDirective(msg.text)
                        }, (globalThis.__dshTavernT?.("plotCompassPanel.cd2bf436") ?? "设为微调")))) : null)
            }),
            isChatRunning ? h('div', {
              key: '__streaming__',
              className: 'pc-chat-msg is-assistant is-streaming',
              'aria-live': 'polite'
            },
              h('div', { className: 'pc-chat-card-head' },
                h('span', { className: 'pc-chat-role-tag' }, activeFocusedRoute ? (globalThis.__dshTavernT?.("plotCompassPanel.5aa4a8ba") ?? "路线细化建议") : (globalThis.__dshTavernT?.("plotCompassPanel.96e213b4") ?? "导演策略建议")),
                h('span', { className: 'pc-chat-stream-status' },
                  h(PcSpinner),
                  h('span', null, activeChatStreamToolStatus || (activeChatStreamText ? (globalThis.__dshTavernT?.("plotCompassPanel.2c57e0a3") ?? "正在输出…") : (globalThis.__dshTavernT?.("plotCompassPanel.a6db28ab") ?? "正在构思回复…"))))),
              h('div', { className: 'pc-chat-bubble is-markdown is-streaming' },
                activeChatStreamText
                  ? h(Fragment, null,
                      h(PcMarkdownText, { text: activeChatStreamText }),
                      h('span', { className: 'pc-stream-cursor', 'aria-hidden': 'true' }))
                  : h('span', { className: 'pc-chat-stream-placeholder' },
                      activeChatStreamToolStatus || (globalThis.__dshTavernT?.("plotCompassPanel.13b3e1b5") ?? "正在结合人物卡、当前定格与世界书构思回复…")))) : null)),

    h('div', { className: 'pc-brainstorm-composer' },
      h('div', {
        className: 'pc-quick-chips' + (isPredictingSuggestions ? ' is-loading' : ''),
        role: 'group',
        'aria-label': isUsingPredictedPrompts ? (globalThis.__dshTavernT?.("plotCompassPanel.fbff46c3") ?? "模型实时预测建议") : (globalThis.__dshTavernT?.("plotCompassPanel.adc6790f") ?? "快捷灵感提示")
      },
        isPredictingSuggestions && activeQuickPrompts.length === 0
          ? h('span', { className: 'pc-quick-status', role: 'status' },
              h(PcSpinner),
              h('span', null, activeFocusedRoute ? (globalThis.__dshTavernT?.("plotCompassPanel.4698c3eb") ?? "正在结合该路线实时预测建议…") : (globalThis.__dshTavernT?.("plotCompassPanel.6c2bf4d8") ?? "正在结合当前局势实时预测建议…")))
          : h(Fragment, null,
              activeQuickPrompts.map(item => h('button', {
                key: item.label + '|' + item.text,
                type: 'button',
                className: 'pc-chip pc-quick-chip' + (isUsingPredictedPrompts ? ' is-predicted' : ''),
                disabled: isRunning || Boolean(busyAction) || isPredictingSuggestions,
                title: item.text,
                onClick: () => sendCompassChat(item.text)
              }, item.label)),
              h('button', {
                type: 'button',
                className: 'pc-chip pc-quick-chip pc-quick-refresh' + (isPredictingSuggestions ? ' is-spinning' : ''),
                disabled: isRunning || Boolean(busyAction) || isPredictingSuggestions,
                title: (lastSuggestionError.contextKey === currentSuggestionKey && lastSuggestionError.message)
                  ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.1d3d0b2a", { p0: lastSuggestionError.message }) : ('上次实时建议预测失败：' + lastSuggestionError.message + '（点击重试）'))
                  : (isUsingPredictedPrompts ? (globalThis.__dshTavernT?.("plotCompassPanel.34c1ec00") ?? "换一批模型实时预测建议") : (globalThis.__dshTavernT?.("plotCompassPanel.e9b21472") ?? "生成模型实时预测建议")),
                'aria-label': isUsingPredictedPrompts ? (globalThis.__dshTavernT?.("plotCompassPanel.3ad5c3d8") ?? "换一批实时预测建议") : (globalThis.__dshTavernT?.("plotCompassPanel.d917c151") ?? "生成实时预测建议"),
                onClick: () => requestBrainstormSuggestions({ force: true })
              }, isPredictingSuggestions ? h(PcSpinner) : '↻'))),
      h('div', { className: 'pc-composer-box' },
        activeFocusedRoute ? h('div', { className: 'pc-composer-ref-row' },
          h('span', { className: 'pc-badge is-ok' },
            (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.3acf4712", { p0: activeFocusedRoute.route.tag ? '〔' + activeFocusedRoute.route.tag + '〕' : '', p1: activeFocusedRoute.route.title }) : ('📎 引用：' + (activeFocusedRoute.route.tag ? '〔' + activeFocusedRoute.route.tag + '〕' : '') + activeFocusedRoute.route.title)),
            h('button', {
              type: 'button',
              className: 'pc-chip-x',
              'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.908cc357") ?? "移除路线引用"),
              onClick: () => setFocusedRoute(null)
            }, '×'))) : null,
        h('textarea', {
          className: 'pc-composer-input',
          rows: 2,
          maxLength: 400,
          disabled: isRunning,
          'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.73819e21") ?? "脑暴对话输入框"),
          placeholder: activeFocusedRoute
            ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.22c4d2c8", { p0: activeFocusedRoute.route.title }) : ('继续细化「' + activeFocusedRoute.route.title + '」的节拍、阻力或反转（Enter 发送，Shift+Enter 换行）…'))
            : (globalThis.__dshTavernT?.("plotCompassPanel.c8e37388") ?? "聊聊剧情点子、追问伏笔或试探转折（Enter 发送，不覆盖现有路线）…"),
          value: guidance,
          onChange: e => setGuidance(e.target.value),
          onKeyDown: e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isRunning) {
              e.preventDefault()
              sendCompassChat()
            }
          }
        }),
        h('div', { className: 'pc-composer-foot' },
          h('span', { className: 'pc-composer-mode' },
            activeFocusedRoute ? (globalThis.__dshTavernT?.("plotCompassPanel.607784ff") ?? "路线聚焦模式 · 不覆盖原卡") : (globalThis.__dshTavernT?.("plotCompassPanel.a396795c") ?? "对话模式 · 不覆盖当前路线")),
          h('div', { className: 'pc-btn-row' },
            guidance.trim() ? h(PcBtn, {
              small: true,
              disabled: isRunning || Boolean(busyAction),
              title: activeFocusedRoute
                ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("plotCompassPanel.075c488b", { p0: activeFocusedRoute.horizonMeta.label }) : ('不经对话，直接按输入框方向重推「' + activeFocusedRoute.horizonMeta.label + '」路线'))
                : (globalThis.__dshTavernT?.("plotCompassPanel.c88c8b91") ?? "不经对话，直接按输入框方向全局重推今/中/长期路线"),
              onClick: () => {
                const scope = activeFocusedRoute ? activeFocusedRoute.horizon : 'all'
                const extra = activeFocusedRoute ? buildFocusedRouteContext(activeFocusedRoute) + '\n' + guidance.trim() : guidance.trim()
                if (scope !== 'all') setActiveHorizon(scope)
                setPanelTab('routes')
                runGenerate(scope, extra)
              }
            }, activeFocusedRoute ? (globalThis.__dshTavernT?.("plotCompassPanel.83f1c543") ?? "✨ 重推此层") : (globalThis.__dshTavernT?.("plotCompassPanel.53558e9b") ?? "✨ 直接重推")) : null,
            h(PcBtn, {
              small: true,
              primary: true,
              disabled: isRunning || Boolean(busyAction) || !guidance.trim(),
              title: (globalThis.__dshTavernT?.("plotCompassPanel.db41dbf1") ?? "与剧情罗盘多轮讨论灵感（仅当你点击应用或在对话中明确要求改路线时才会更新卡片）"),
              onClick: () => sendCompassChat()
            }, isRunning && task.scope === 'chat' ? (globalThis.__dshTavernT?.("common.29653ff3") ?? "思考中…") : (globalThis.__dshTavernT?.("plotCompassPanel.b2a60f63") ?? "💬 发送")))))))

  const panelTabs = [
    ['routes', (globalThis.__dshTavernT?.("plotCompassPanel.e3f66484") ?? "路线"), active.count > 0 || Boolean(activeGoal) ? 'dot' : ''],
    ['brainstorm', (globalThis.__dshTavernT?.("plotCompassPanel.983d1c02") ?? "脑爆"), chatHistory.length > 0 ? String(chatHistory.length) : ''],
    ['novel', (globalThis.__dshTavernT?.("plotCompassPanel.6eb705b4") ?? "小说"), novelRef.enabled && selectedBlueprint ? 'dot' : ''],
    ['settings', (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), '']
  ]

  const showTaskFailure = compassEnabled && task.status === 'failed' && Boolean(taskFailureSig) && taskFailureSig !== dismissedTaskErrorSig
  const showNovelFailure = compassEnabled && novelTask.status === 'failed' && Boolean(novelFailureSig) && novelFailureSig !== dismissedNovelErrorSig
  const lastChatMsg = chatHistory.length > 0 ? chatHistory[chatHistory.length - 1] : null
  const retryableChatPrompt = task.scope === 'chat' && lastChatMsg && lastChatMsg.role === 'user' ? String(lastChatMsg.text || '').trim() : ''

  return h('aside', { className: 'pc-root pc-workbench' },
    h('div', { className: 'pc-wb-top' },
      h('div', { className: 'pc-wb-head' },
        h('div', { className: 'pc-wb-head-left' },
          topTitleBlock,
          h('div', { className: 'pc-btn-row pc-wb-toggle', title: compassEnabled ? (globalThis.__dshTavernT?.("plotCompassPanel.f9336c5c") ?? "关闭本局剧情罗盘") : (globalThis.__dshTavernT?.("plotCompassPanel.6a75651c") ?? "开启本局剧情罗盘") },
            h(PcSwitch, { label: (globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"), checked: compassEnabled, disabled: Boolean(busyAction), onChange: toggleEnabled }),
            h('span', null, compassEnabled ? (globalThis.__dshTavernT?.("imageSettings.d78cde07") ?? "已开启") : (globalThis.__dshTavernT?.("cardLibrary.f628761b") ?? "已关闭")),
            compassEnabled && compass.basedOnTurn > 0 ? h(PcBadge, null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f42378a0", { p0: compass.basedOnTurn }) : ('第 ' + compass.basedOnTurn + ' 轮'))) : null)),
        compassEnabled ? h('div', { className: 'pc-btn-row' },
          isRunning
            ? h(PcBtn, { small: true, danger: true, disabled: busyAction === 'cancel', onClick: cancelGenerate }, (globalThis.__dshTavernT?.("plotCompassPanel.83104aaf") ?? "取消推演"))
            : h(Fragment, null,
                hasAnyRoutes ? h(PcBtn, {
                  small: true,
                  disabled: Boolean(busyAction),
                  title: (globalThis.__dshTavernT?.("plotCompassPanel.5175b0e5") ?? "作废当前全部路线与点亮标记，模型看不到旧路线，只按当前剧情重新推演一套独立方向"),
                  onClick: () => { setPanelTab('routes'); setConfirmingFresh(!confirmingFresh) }
                }, (globalThis.__dshTavernT?.("plotCompassPanel.05ae3a11") ?? "✦ 全新生成")) : null,
                h(PcBtn, {
                  small: true,
                  primary: true,
                  disabled: Boolean(busyAction),
                  onClick: () => { setPanelTab('routes'); runGenerate('all') }
                }, hasAnyRoutes ? (globalThis.__dshTavernT?.("plotCompassPanel.a6b27f9e") ?? "全局演进刷新") : (globalThis.__dshTavernT?.("plotCompassPanel.cf202849") ?? "✦ 推演多路线")))) : null),
      overviewHelpOpen ? pcHelpPop((globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"), PC_HELP.overview, () => setOverviewHelpOpen(false), overviewHelpRef) : null,
      compassEnabled ? h('div', { className: 'pc-tabbar is-4', role: 'tablist', 'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.15b41cc2") ?? "剧情罗盘工作台页签") },
        panelTabs.map(([value, label, indicator]) => h('button', {
          key: value,
          type: 'button',
          role: 'tab',
          'aria-selected': panelTab === value ? 'true' : 'false',
          className: 'pc-tab is-inline' + (panelTab === value ? ' is-active' : ''),
          onClick: () => setPanelTab(value)
        },
          h('span', { className: 'pc-tab-label' }, label),
          indicator === 'dot'
            ? h('span', { className: 'pc-tab-dot', 'aria-hidden': 'true' })
            : (indicator ? h('span', { className: 'pc-tab-count' }, indicator) : null)))) : null,
      showTaskFailure ? h('div', { className: 'pc-alert is-error', role: 'alert' },
        h('div', { className: 'pc-alert-head' },
          h('strong', { className: 'pc-alert-title' }, pcTaskFailureTitle(task.scope)),
          h('button', {
            type: 'button',
            className: 'pc-alert-close',
            'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.61a8dcb8") ?? "关闭失败提示"),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.61a8dcb8") ?? "关闭失败提示"),
            onClick: () => dismissFailure('task')
          }, '×')),
        h('div', { className: 'pc-alert-body' },
          h(PcErrorAlertText, { detail: pcTaskFailureDetail(task), maxSummaryChars: 220 })),
        h('div', { className: 'pc-alert-actions' },
          h(PcBtn, {
            small: true,
            onClick: () => toggleDebugDrawer(task.scope || 'all')
          }, debugDrawerOpen ? (globalThis.__dshTavernT?.("plotCompassPanel.0d8fd390") ?? "收起日志") : (globalThis.__dshTavernT?.("fullTemplateExecutor.4e3305a5") ?? "调试日志")),
          (task.traceSessionId || (activeDebugLogs[0] && activeDebugLogs[0].traceSessionId)) && typeof openTrace === 'function'
            ? h(PcBtn, {
                small: true,
                onClick: () => openTraceSession(task.traceSessionId || (activeDebugLogs[0] && activeDebugLogs[0].traceSessionId))
              }, (globalThis.__dshTavernT?.("common.86ff6f36") ?? "查看轨迹"))
            : null,
          task.scope !== 'chat'
            ? h(PcBtn, { small: true, disabled: isRunning || Boolean(busyAction), onClick: () => runGenerate(task.scope || 'all') }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试"))
            : (retryableChatPrompt
              ? h(PcBtn, { small: true, disabled: isRunning || Boolean(busyAction), onClick: () => { setPanelTab('brainstorm'); sendCompassChat(retryableChatPrompt) } }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试"))
              : (panelTab !== 'brainstorm' ? h(PcBtn, { small: true, onClick: () => setPanelTab('brainstorm') }, (globalThis.__dshTavernT?.("plotCompassPanel.8da4ff24") ?? "查看脑爆")) : null)))) : null,
      showNovelFailure ? h('div', { className: 'pc-alert is-error', role: 'alert' },
        h('div', { className: 'pc-alert-head' },
          h('strong', { className: 'pc-alert-title' }, (globalThis.__dshTavernT?.("plotCompassPanel.bfd6231d") ?? "小说拆书失败")),
          h('button', {
            type: 'button',
            className: 'pc-alert-close',
            'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.5a1b4926") ?? "关闭拆书失败提示"),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.5a1b4926") ?? "关闭拆书失败提示"),
            onClick: () => dismissFailure('novel')
          }, '×')),
        h('div', { className: 'pc-alert-body' },
          h(PcErrorAlertText, { detail: pcNovelFailureDetail(novelTask), maxSummaryChars: 220 })),
        h('div', { className: 'pc-alert-actions' },
          h(PcBtn, {
            small: true,
            onClick: () => toggleDebugDrawer('novel')
          }, debugDrawerOpen ? (globalThis.__dshTavernT?.("plotCompassPanel.0d8fd390") ?? "收起日志") : (globalThis.__dshTavernT?.("fullTemplateExecutor.4e3305a5") ?? "调试日志")),
          novelTask.traceSessionId && typeof openTrace === 'function'
            ? h(PcBtn, { small: true, onClick: () => openTraceSession(novelTask.traceSessionId) }, (globalThis.__dshTavernT?.("common.86ff6f36") ?? "查看轨迹"))
            : null,
          panelTab !== 'novel' ? h(PcBtn, { small: true, onClick: () => setPanelTab('novel') }, (globalThis.__dshTavernT?.("common.f7acefd2") ?? "查看")) : null)) : null,
      compassEnabled && debugDrawerOpen ? h(PcDebugLogViewer, {
        compact: true,
        logs: activeDebugLogs,
        selectedId: selectedDebugLogId,
        onSelectId: setSelectedDebugLogId,
        loading: loadingDebugLogs,
        onRefresh: loadFullDebugLogs,
        onClear: activeDebugLogs.length ? clearDebugLogs : null,
        onCopy: copyDebugLog,
        onOpenTrace: typeof openTrace === 'function' ? openTraceSession : null,
        onClose: () => setDebugDrawerOpen(false)
      }) : null,
      localError ? h('div', { className: 'pc-alert is-error', role: 'alert' },
        h('div', { className: 'pc-alert-head' },
          h('div', { className: 'pc-alert-body' },
            h(PcErrorAlertText, { detail: localError, maxSummaryChars: 220 })),
          h('button', {
            type: 'button',
            className: 'pc-alert-close',
            'aria-label': (globalThis.__dshTavernT?.("plotCompassPanel.7cc3cc83") ?? "关闭错误提示"),
            title: (globalThis.__dshTavernT?.("plotCompassPanel.7cc3cc83") ?? "关闭错误提示"),
            onClick: () => setLocalError('')
          }, '×'))) : null),

    compassEnabled && panelTab === 'brainstorm'
      ? brainstormTabBody
      : h('div', { className: 'pc-wb-scroll' },
          !compassEnabled
            ? h(Fragment, null,
                h('div', { className: 'pc-empty' },
                  h('strong', null, (globalThis.__dshTavernT?.("plotCompassPanel.a4af3602") ?? "剧情罗盘已关闭")),
                  h('p', { className: 'pc-hint' },
                    hasAnyRoutes
                      ? (globalThis.__dshTavernT?.("plotCompassPanel.1f3e489d") ?? "当前对局已关闭剧情罗盘，后台推演、自动演进与提示词软引导已暂停；已生成的路线数据已为您安全保留，重新开启后可立即恢复使用。")
                      : (globalThis.__dshTavernT?.("plotCompassPanel.042402e0") ?? "开启后，剧情罗盘会结合人物卡、当前剧情与未触发的世界书暗线，为您推演今期 / 中期 / 长期多路线分支方向，并支持点亮导向、脑暴讨论与一键分叉试玩。")),
                  h(PcBtn, {
                    small: true,
                    primary: true,
                    disabled: Boolean(busyAction),
                    onClick: () => toggleEnabled(true)
                  }, busyAction === 'toggleEnabled' ? (globalThis.__dshTavernT?.("replyObserver.82ada826") ?? "正在开启…") : (globalThis.__dshTavernT?.("plotCompassPanel.ae420a5a") ?? "开启剧情罗盘"))))
            : (panelTab === 'settings' ? settingsTabBody : (panelTab === 'novel' ? novelTabBody : routesTabBody))),

    localNotice ? h('div', {
      className: 'pc-toast' + (localNoticeTone === 'alert' ? ' is-alert' : ''),
      role: localNoticeTone === 'alert' ? 'alert' : 'status'
    }, localNotice) : null)
}
