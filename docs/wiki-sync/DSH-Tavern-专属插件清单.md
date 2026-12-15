# DSH Tavern 专属插件清单

本页整理了 GitHub 上面向 **DSH Tavern** 开发的专属插件（以 `dsh-tavern-*` 为主）。大多数插件可直接在「设置 → 酒馆插件」粘贴 GitHub 仓库地址一键安装，详细步骤见[安装酒馆插件](安装酒馆插件)。

> [!NOTE]
> 以下除官方仓库外均为社区作者开发与维护。第三方插件会运行在你的电脑上，安装前请先查看对应仓库的 README、权限说明与兼容的酒馆版本；标注「已内置」的插件，其核心能力已吸收或内嵌到酒馆本体，一般无需重复安装。
>
> **需要更多插件，请加入 [Discord 频道](https://discord.gg/hYAEjKnpra)**（<https://discord.gg/hYAEjKnpra>），在社区插件分享区发现更多新插件或参与交流。

## 写作、文风与上下文增强

| 插件 | 作者 | 简介 |
| --- | --- | --- |
| [dsh-tavern-white-glove](https://github.com/flizzywine/dsh-tavern-white-glove) | flizzywine | 白手套纯净写作插件：把世界书查询、变量读取与工具调用交给白手套 Agent，让前台模型专注生成正文（详见[白手套与游玩成就](白手套与游玩成就)） |
| [dsh-tavern-autoproof](https://github.com/ufo5106/dsh-tavern-autoproof) | ufo5106 | 澄文 AutoProof：自适应叙事精修与去 AI 味引擎，支持生成前多轮文风恒温、本地 0-Token 净化、并行精编与可回溯校审 |
| [dsh-tavern-rewrite](https://github.com/bigmalove/dsh-tavern-rewrite) | bigmalove | revnovel 润色：正文边写边润（或写完后整段润色），调用 revnovel OpenAI 兼容 API 改写并写入存档 |
| [dsh-tavern-style-library](https://github.com/plokid/dsh-tavern-style-library) | plokid | 参考样文库：摘录喜欢的文章片段按笔调打标签，游玩时逐字注入样文，并可提炼风格卡 |
| [dsh-tavern-STcontext](https://github.com/koabop/dsh-tavern-STcontext) | koabop | 导入 SillyTavern 预设并以隔离上下文重新生成正文，保留美化前消息源文（*已部分内置*） |
| [dsh-tavern-preset-roles](https://github.com/Lindemellis/dsh-tavern-preset-roles) | Lindemellis | 游玩时让 SillyTavern 预设条目按自身 `role`（system / user / assistant）发送，不再统一强制改写 |
| [dsh-tavern-tool-trace-cleaner](https://github.com/bigmalove/dsh-tavern-tool-trace-cleaner) | bigmalove | 清理前台读变量、Skill、查世界书、召回历史在上下文与正文中的痕迹（*已内置于本体*） |

## 剧情、玩法与记忆扩展

| 插件 | 作者 | 简介 |
| --- | --- | --- |
| [dsh-tavern-game](https://github.com/weixinlll/dsh-tavern-game) | weixinlll | 回合制战斗插件：从当前剧情与 MVU 整理队伍、技能与补给，全屏回合制战斗结算并回填续写 |
| [dsh-tavern-fate-dice](https://github.com/bigmalove/dsh-tavern-fate-dice) | bigmalove | 命运之骰 2.0：真随机动态行动检定、角色能力推演、移动端动画，与叙事阻尼器双向联动（*已内置于本体*，见[三个叙事插件](三个叙事插件：命运之骰、叙事阻尼器、剧情罗盘)） |
| [dsh-tavern-plot-compass](https://github.com/bigmalove/dsh-tavern-plot-compass) | bigmalove | 剧情罗盘：今期 / 中期 / 长期多路线分支推演、盲盒防剧透、脑暴对话、自动节拍核对与分叉试玩（*已内置于本体*，见[三个叙事插件](三个叙事插件：命运之骰、叙事阻尼器、剧情罗盘)） |
| [dsh-tavern-knock-knock](https://github.com/dearacknowl/dsh-tavern-knock-knock) | dearacknowl | 敲敲门（长局后续提醒）：记录约定、托办与来信，到时间提醒正文触发后续事件 |
| [character-archives](https://github.com/WhichWitchWin/character-archives) | WhichWitchWin | 人物档案馆：让 NPC 记住各自知道与不知道的信息，避免角色串知 |
| [narrative-anchor](https://github.com/ActivityTime/narrative-anchor) | ActivityTime | 叙事锚定与多维记忆管理插件（Narrative Anchor System）：大纲路线、当前状态与多级记忆树，适配 DSH Desktop 3.0 / Plugin API v2 |
| [dsh-tavern-lwb](https://github.com/Sophiacyl/dsh-tavern-lwb) | Sophiacyl | LWB Bridge（基于 LittleWhiteBox 小白X）：提供受限 State2、便携记忆包导入导出、手动总结候选与只读宏模板 |
| [dsh-ruby-runtime](https://github.com/Roivasu/dsh-ruby-runtime) | Roivasu | RUBY 卡周期分析执行器：按卡内 `RubyAnalyzer` 契约在后台自动排期执行分析并将结果回注到下一轮，不改卡、不写世界书 |

## 配图、视觉、皮肤与桌宠

| 插件 | 作者 | 简介 |
| --- | --- | --- |
| [dsh-tavern-image](https://github.com/weixinlll/dsh-tavern-image) | weixinlll | 剧情自动配图插件，支持 ComfyUI、NovelAI、Gemini 等多种生图服务与人物库（*已内嵌到本体，独立仓库停留在 v3.0.0*） |
| [dsh-tavern-image-runninghub](https://github.com/PatrickSink/dsh-tavern-image-runninghub) | PatrickSink | `dsh-tavern-image` 的社区分支，额外适配 RunningHub 等扩展能力 |
| [dsh-tavern-image-dock](https://github.com/araragiritsu/dsh-tavern-image-dock) | araragiritsu | 侧栏生图面板：将当前局插图固定在右侧栏常驻展示，支持历史缩略图切换、补画与一键导出 PNG |
| [dsh-tavern-gen](https://github.com/XuanFunni/dsh-tavern-gen) | XuanFunni | 卡片工作台交互式生图插件：先与 Agent 商量画风与提示词，确认后再调用生图渠道出图 |
| [dsh-tavern-desktop-pet](https://github.com/bigmalove/dsh-tavern-desktop-pet) | bigmalove | Live2D 桌宠插件：悬浮展示 Live2D 模型，跟着正文吐槽、按情绪换表情，可接入 Tavern 配音渠道 |
| [DSHT-Skin-Engine](https://github.com/SilverLark257/DSHT-Skin-Engine) | SilverLark257 | 皮肤引擎（`dsh-tavern-skin-engine`）：token 变量层、分区/组件/字体定制与完整主题包导入导出，与内置皮肤共存 |
| [dsh-tavern-adventure-medal](https://github.com/SilverLark257/dsh-tavern-adventure-medal) | SilverLark257 | 冒险奖牌生成器：读取角色卡与存档轮数，生成可保存的 1080×1440 战绩奖牌（*本体游玩成就插件基于此演进*） |

## 界面、交互与对话管理

| 插件 | 作者 | 简介 |
| --- | --- | --- |
| [dsh-tavern-worldbook-panel](https://github.com/bigmalove/dsh-tavern-worldbook-panel) | bigmalove | 加强版世界书面板：提供换书、开关条目、大窗编辑、查找替换、常用条目、文件夹分类与移动端标签页 |
| [dsh-bubble-lite](https://github.com/ActivityTime/dsh-bubble-lite) | ActivityTime | 独立对话气泡渲染插件：不依赖舞台角色表，按 `【名字】（动作）〈译文〉「台词」` 格式渲染气泡，支持头像、稳定配色与复用酒馆配音后台 |
| [dsh-tavern-chat-search](https://github.com/clanso/dsh-tavern-chat-search) | clanso | 搜对话：在右侧栏按关键词或自然语言情节描述搜索长对话，点击结果跳转并高亮原句 |
| [dsh-tavern-message-actions](https://github.com/NianPrime/dsh-tavern-message-actions) | NianPrime | 消息操作插件：提供复制、历史正文编辑、分支、删除与按轮回退功能 |
| [dsh-tavern-extras](https://github.com/Lindemellis/dsh-tavern-extras) | Lindemellis | 附加功能包：支持「编辑上一条发言」一键回退重发，以及带子 Agent 审阅的长篇写作模式 |
| [dsh-tavern-card-grid](https://github.com/swp-z/dsh-tavern-card-grid) | swp-z | 人物卡宫格视图插件：2–6 列可调高密度宫格展示人物卡库与选卡窗口（*本体已吸收精简版宫格视图*） |
| [dsh-tavern-page-switch](https://github.com/crrvx/dsh-tavern-page-switch) | crrvx | 左侧栏页面切换：在酒馆与 DSH 原生左栏视图之间一键切换，保持对话与右侧面板不变 |
| [dsh-tavern-shortcut](https://github.com/DrifterJD/dsh-tavern-shortcut) | DrifterJD | Windows 桌面快捷方式插件：生成独立酒馆桌面图标，将酒馆与 DSH 工作页分离为两个窗口 |

## 人物卡、工作台与存储工具

| 插件 | 作者 | 简介 |
| --- | --- | --- |
| [dsh-tavern-import](https://github.com/sadwen/dsh-tavern-import) | sadwen | 侧栏一键导入：粘贴链接或选择本地文件，直接导入人物卡、世界书、预设、正则包与剧本素材 |
| [dsh-tavern-card-updater](https://github.com/XGUIMAX/dsh-tavern-card-updater) | XGUIMAX | 人物卡更新器：监控作者发布页，一键检测人物卡新版、比对差异并合并更新 |
| [dsh-tavern-card-diff](https://github.com/Chey473/dsh-tavern-card-diff) | Chey473 | 改卡历史与差异对比：记录人物卡每次改动，支持版本对比与按字段选择性恢复 |
| [dsh-tavern-wrongbook](https://github.com/XGUIMAX/dsh-tavern-wrongbook) | XGUIMAX | 错题库：按人物卡分类记录调试中踩过的坑，调试时先查本卡、再跨卡检索 |
| [dsh-tavern-workbench-tasks](https://github.com/XuanFunni/dsh-tavern-workbench-tasks) | XuanFunni | 自定义工作台起始任务：在设置页自由新增卡片工作台起始入口，定制开场预填、上下文继承、系统段与工具范围 |
| [dsh-tavern-mvupanel](https://github.com/swp-z/dsh-tavern-mvupanel) | swp-z | 人物卡 MVU 极速转换插件：支持批量 0-Token 毫秒级转换人物卡并注入固定状态面板 |
| [dsh-tavern-sqlite-v2](https://github.com/huajiao1998/dsh-tavern-sqlite-v2) / [v1](https://github.com/huajiao1998/dsh-tavern-sqlite-v1) | huajiao1998 | SQLite 会话存储接管插件：将聊天、会话事件与 MVU 历史改用 SQLite 增量管理，优化长对话读写与尾部回退 |

## 硬件联动（18+）

| 插件 | 作者 | 简介 |
| --- | --- | --- |
| [dsh-tavern-tcode-esp32-controller](https://github.com/EricFour1944/dsh-tavern-tcode-esp32-controller) | EricFour1944 | OSR2 / SR6 中文控制器（TCode over WiFi / 串口，ESP32 通用）：动作库、AI 编排与 WebGL 3D 预览，18+ 测试版，使用前请阅读仓库安全说明 |

---

## 获取更多插件

需要更多插件，请加入 **[Discord 频道](https://discord.gg/hYAEjKnpra)**（<https://discord.gg/hYAEjKnpra>）。

如果你自己开发了 DSH Tavern 插件，欢迎在 Discord 社区分享；想了解插件接口与开发方法，请参阅 [插件开发指南](插件开发指南) 与 [发布与一键安装](插件开发：发布与一键安装)。
