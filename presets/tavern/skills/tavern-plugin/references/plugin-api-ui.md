# 插件开发：浏览器侧 tavernUi

浏览器侧 `ctx.tavernUi`：显示媒体、正文标记、按钮、面板、舞台与声音。

浏览器侧的代码运行在 DSH 页面里，使用 DSH 提供的 `react`。插件的 `render` 函数返回 React 元素；出错时只影响这个元素，正文其余部分照常显示。

新增界面不必为读局面或取素材更换入口。要查各入口的 `capabilities`、新旧返回值区别和两个可运行示例，用 `tavern_read_skill_reference` 读取 `stage` 技能的 `references/page-contract.md`，看「按界面取用能力」。普通侧栏不会继承同一插件在舞台上的权限；旧的 `render`、`stage.hud` 与卡页接口继续可用。

## `stageAction({ gameId, name, payload, requestId, label, details? })`

在当前游玩输入区的光标处加入一段可整段删除的行动文字，并聚焦输入框。参数沿用 `submitAction`，另加卡片上显示的纯文本 `label`，可通过 `details` 提供点击后展开的明细。同步返回 `true`，每个输入框可暂存一个行动。玩家可用原发送键只发行动，或随前后的文字一起发送。发送时宿主重新校验行动和轮次，在相同位置写入经校验的行动结果。

## `registerVariableReceiptSummary(summarize)`

给绑定了当前人物卡的插件注册楼层变量摘要。回调同步接收 `{ turn, changes, playerAction? }`，注册随插件卸载撤销，也可调用返回的注销函数。

```js
ctx.tavernUi.registerVariableReceiptSummary?.(({ changes }) => {
  const balance = changes.find(change => change.path === '/stat_data/钱包/余额')
  return balance ? { text: '余额 ' + balance.before + ' → ' + balance.after, coveredPaths: [balance.path] } : null
})
```

`changes` 是这一楼可见的正式变量变化，每项提供 `{ path, before, after, operation }`。路径为 JSON Pointer，值为弹窗的预览文本。返回 `{ text, coveredPaths }` 时，宿主显示纯文本，并将精确匹配的变化收进可展开的明细。返回 `null` 或抛错时，宿主继续显示原始变化。多个绑定插件注册时，采用第一个适用于该楼的摘要。

已有 `tavern.registerPlayerAction({ name, prepare })` 可选传入同步的 `receiptPaths({ data })`，返回所需的 `/stat_data/…` 指针数组。宿主从所查看楼层的结算快照读取每个指针的可见标量，并只向同一行动所属插件提供 `playerAction: { name, values }`，其中 `values` 以指针为键。回调可能先收到变化，随后再收到行动投影。旧收据、失败结算或权限不足时，`playerAction` 可能缺省。

## `registerGameModeView({ name, render, presentation?, lobby? })`

为宿主侧 `gameMode` 注册玩法界面，两端插件归属和 `name` 必须一致。注册随插件卸载撤销。

- `presentation: 'page'` 使用独立游戏页面，隐藏正文内重复的玩法界面；默认在正文内展示。宿主提供进入游戏、返回酒馆和再次进入的入口。
- `presentation: 'stage'` 另需 `stage: { scene(props), hud?(props) }`，让玩法借用舞台（见下文「舞台借用」）；舞台不可用时与 `'page'` 完全相同，`render` 仍是页面视图。缺少 `stage.scene` 函数或 `stage.hud` 不是函数时注册直接报错。
- 可选 `lobby({ busy, start })` 返回开局大厅，调用 `start(input?)` 创建本局；不传参数时服务端 `create` 收到的 `input` 为 `null`，传入可序列化 JSON 参数时会原样透传给服务端 `create({ input })`。卡想跳过大厅、新开一局就开玩（舞台开着时直接在舞台上开局），在人物卡里声明 `dsh_tavern.gameMode`（内置 Skill `create-dsh-card` 的 `references/format-and-stage.md`「新游戏直接开玩法」）；这时大厅只在开局失败时出现，带着报错让玩家重试。若玩法正在进行跨插件 `gameModeHandoff` 交接或被 `reserve()` / `deferAutoStart: true` 抑制自动启动，前端不会抢先触发自动 `create(null)`。
- `render({ gameId, data, revision, busy, paused, error, resume, advance, page, foreground, Avatar })` 返回 React 元素。`data` 仅为服务端 `project` 的玩家可见投影；`page` 表示独立页面，`foreground` 表示原生正文投射模式。`Avatar({ name, size? })` 画这个名字在聊天里的头像（本卡人物，以及下文「舞台借用」从素材库借来的人物），认不出时是人形剪影，舞台关着时页面也有头像。
- `advance(input)` 提交结构化行动，成功返回 true，失败返回 false。返回 true 时宿主已采用这一步之后的局面，下一次渲染的 `revision`、`data` 就是新的，不用等下一次读取；按回执放开已答的回合不会再把它交回来。自动推进应尊重 busy、paused、error，按 revision 去重；`resume()` 清除错误并恢复推进。

正文内界面由宿主放置停止、回退和撤销回退控件。独立页面的 `render` 可接收 `GameControls`，包括 `presentation: 'stage'` 回退到独立页面时。插件决定是否渲染组件以及放置位置，宿主负责当前局的操作和按钮禁用状态。旧宿主可能不提供该组件，直接检查 `typeof GameControls === 'function'`，缺少时隐藏入口或显示自己的备用控件。

```js
function PageView({ GameControls }) {
  return typeof GameControls === 'function' ? React.createElement(GameControls) : null
}
```

回退和撤销回退成功后，`render` 收到更新的 `data` 和 `revision`。停止、失败或回退后暂停自动推进。页面关闭会卸载视图，已提交状态仍保存；再次进入读取同一局进度。自动推进由页面驱动，插件应在组件卸载时清理定时器和订阅。

### 独立页面的宿主面板

`presentation: 'page'` 的 `render` 可选接收 `hostPanels` 和 `openHostPanel`。`hostPanels` 是当前局可用的只读清单，条目为 `{ id, title, mode: 'readonly' }`。清单可随着玩法推进、回退或调试视图设置变化。这两个 props 在浏览器 API 13 时已提供。旧宿主可省略它们，使用前直接检查这两个 props。

`openHostPanel(id, { gameId, trigger? })` 返回布尔值。传入此次 `render` 的 `gameId`，可用 `trigger` 指定页内触发按钮（`HTMLElement`）。宿主在独立页面上方打开面板并处理滚动、焦点与 Esc，关闭后恢复到触发元素。页面原有输入与场景保持挂载。过时回调、其他局、清单之外的面板或不可用的页面返回 `false`。原来的 `ctx.tavernUi.openPanel` 仍打开原生侧栏。

提交行动、回退等玩法状态变更后，宿主重新读取当前节点。等待期间收起面板，清单在新视图到达后更新。当前节点上的临时进度持续更新，面板可继续查看。

页面若自行在 `window` 或 `document` 注册全局快捷键，在处理按键前检查可选的 `isHostPanelOpen?.()`。返回 `true` 时跳过该玩法的快捷键，让面板处理按键。此方法直接读取本页弹层状态，可由已注册的捕获阶段监听器调用。宿主原有 Tab、Esc 和焦点行为照常。

```js
function PagePanelButtons({ gameId, hostPanels, openHostPanel }) {
  if (!Array.isArray(hostPanels) || typeof openHostPanel !== 'function') return null
  return hostPanels.map(({ id, title }) => React.createElement('button', {
    key: id,
    type: 'button',
    onClick: event => openHostPanel(id, { gameId, trigger: event.currentTarget }),
  }, title))
}
```

当前试点为 `dsh-tavern:game-subagents`（子代理）。启用酒馆的「调试视图」且当前玩法节点已有接纳的角色连续会话时提供入口。宿主只展示本局原生子代理目录中与当前节点历史匹配的角色名称和状态。舞台（含其独立页面回退）、正文内界面和开局大厅沿用各自的接口。

宿主注册、成员代理与存档契约见[玩法 API](plugin-api-game.md)。

### 舞台借用（`presentation: 'stage'`）

玩法把一局的舞台整体借来演：人物站位、台词、配音和一块自绘的控制面板。舞台只认通用的 `StageScene`，不知道具体玩法；适配全部由卡完成。

```js
ctx.tavernUi.registerGameModeView({
  name: 'werewolf',
  presentation: 'stage',
  render: PageView,                  // 舞台不可用时的页面视图
  stage: {
    scene: props => props.data ? { actors: [...], lines: [...] } : null,
    hud: Hud                         // 可选，React 组件
  }
})
```

**借用的语义**

- 借用是**整份快照、只在内存**：每次渲染由 `scene(props)` 重新给出完整场景，不是增量指令。它从不写入 Story Timeline、导演的增量/持久舞台状态或任何存档；归还后舞台回到借用前的样子。
- 同一局同一时间只有一份借用，由舞台的 `stageLeases` 登记（挂在已有的 `tavernStageFrontend` 上）。它与上文 `acquireLease` 的「占用锁」无关。
- 以下任一情况即归还，正文从原来的页继续：`scene()` 返回 `null`、玩法快照变为空、视图注销（含插件卸载）、这一局的舞台卸载。

**页面回退**

只要这一局没有舞台在消费借用，就渲染 `render` 页面视图，与 `presentation: 'page'` 相同。这包括：玩家关闭舞台（模组四态开关或本卡设置）、舞台未加载、舞台出错、片段导出。`scene()` 抛错时同样回到页面视图，并显示错误。不用舞台的卡不会加载舞台代码。

舞台能演这一局（已加载、本卡舞台开着）时，玩家从舞台退回对话也仍算舞台在消费：对话里不弹页面视图，开场白照普通正文显示，顶栏「舞台」回到舞台上的这一局。想在开场楼层放封面、介绍和醒目的「进入舞台」按钮，由卡自己用 `registerTurnView` 画，按钮用它收到的 `stageEntry`。

**跟这一局的导演**：玩法注册时声明了 `director: true`（见 plugin-api-game.md）的局，每个节点的新台词由舞台导演导一遍，借用时**卡给了就以卡为准，卡没给才跟导演**：不写 `background`（场景和每句都没写）就是导演选的背景和时段，不写 `actors` 就站导演的在场人物（按导演的顺序；写了 `actors`，哪怕是 `[]`，就以卡为准），本卡人物穿导演给的服装；不写 `music`、`look`、`screen` 就是导演的音乐、滤镜和持续画面效果；天气卡不能写，跟导演。台词、HUD、`checks`、`marks`、`beat`、`sfx` 不变。导演还没导完第一个节点时，和没声明一样。
**`scene(props)` → `StageScene | null`**

`props` 与 `render` 相同（`gameId`、`data`、`progress`、`revision`、`busy`、`paused`、`error`、`resume`、`prepare`、`advance`、`invalidate`、`page`、`foreground`），另加 `GameControls`。`invalidate()`：场景或页面还读了插件自己的状态（选中的座位、打开的面板等，不在玩法数据里）时，状态变了就调用它，宿主为这一局重新求值 `scene` 与页面，同一个注册、借用不中断；不要为此注销再注册视图。这一局的页面已不在时调用不起作用。`prepare()` 请求宿主在当前节点提前计算独立决定，同一节点只开始一次；它不返回私密结果。不需要提前计算的视图不调用。

```js
{
  actors: [{ name, emotion?, focus? }],          // 从左到右，最多 4 个
  tint?: name,                                   // 无台词的整屏选角：仅 MENU 取此 HUD 人物的形象色
  hudNames?: [name],                             // HUD 要显示的座位名单，按顺序
  textbox?: false,                               // 读完台词后整屏显示 HUD
  chrome?: 'card',                               // 和 textbox: false 一起：整屏时菜单和退出由卡画（窄屏布局下全部入口都由卡画），见 hud 的 stageToolsShown
  overlay?: true,                                // 玩家打开了卡自己的覆盖层：立刻整屏，舞台控件收起
  figures?: { [name]: { packId, figureId } },    // 玩家为某个名字选定的素材库人物（FigureInput 选出的）
  speakerOnly?: true,                           // 台上只保留当前所读台词的说话人
  lines:  [{ id, speaker?, text, voiceText?, emotion?, tag?, background?, pending?, marks? }], // 只追加；没有 speaker 是旁白
  checks?: [record],                             // 卡自己的规则裁定记录（tavernDiceRules），舞台按 callId 各演一次
  onCheckChoose?({ record, choice }),            // 等玩家选择的记录在结果页上被回答
  music?: { packId, kind: 'music', assetId } | null, // 这一段的背景音乐
  choices?: [{ id, label }],                     // 读完最后一句后的选项（同故事里的选项条）
  onChoice?(id),                                 // 有它 choices 才显示
  menu?: [{ id, label, onSelect() }],            // 这一段时舞台菜单里多出的卡自己的工具行（地图、工坊…）
  input?: { key, value?, placeholder?, submitLabel?, since?, onSubmit(text), actions?: [{ id, label, onSelect, pressed? }] },
}
```

- `actors`：按顺序保留前 4 个能解析的人物；认不出、有歧义或重复的名字直接跳过。`focus: true` 的人物（只认第一个）点亮并向前一步，其余人物变暗；说话人仍有原有的高亮。
- `hudNames`（可选）：卡声明的座位名单（名字字符串数组，按顺序）。HUD 的 `Avatar` 据此取真头像和名字，所以开局还没发言、也不在 `actors` 里的座位同样有头像；它只影响 HUD，不增加站在舞台上的人物。名字解析同下；未列出的 `actors` 和说话人仍会追加在名单之后。
- `textbox: false`（可选）：这一段是整屏画面。有台词时先在文本框里读完，读完后文本框和框上的按钮收起，面板区域从顶端铺到底部（右上角仍是舞台的菜单和退出：皮肤画了菜单钮（`art.buttons.menu`）时就是这颗钮，位置和样子同读台词时，没画时是舞台顶栏的菜单钮；卡自己留出这一角，除非声明了 `chrome: 'card'`），确认按钮由卡画在面板里；没有台词的阶段（开局配置、翻身份牌）直接整屏。从履历跳回某句台词时文本框会回来。
  - 舞台在整屏画面上留着的这一角由舞台量好写在 hud 区域上：`--lease-corner-w` / `--lease-corner-h` 是右上角舞台常驻画着的东西（皮肤菜单钮，或顶栏的菜单钮和带角标的入口）从区域右边、上边算起占的宽和高，`--lease-left-h` 是左半边舞台常驻画着的东西往下到哪儿（没有时 `0px`）。顶栏其余入口平时收着、只在玩家呼出时临时盖在画面上，不算在内；玩家在设置里让顶栏常显（或皮肤 `hud.reveal` 常显）时才算。卡的日期牌等顶部部件按它们排，不用自己猜一整行。
- `chrome: 'card'`（可选，只和 `textbox: false` 一起生效）：这张卡的整屏画面自己画舞台顶栏的入口。整屏显示时（台词读完、文本框收起之后，或没有台词的阶段）菜单钮和退出 ✕ 舞台都不画（皮肤画的菜单钮也不画），其余按布局分开：
  - **桌面**（舞台的非手机布局，宽于 640px）：舞台的工具——地点 / 背景、曲目、音量、模组、卡页面图标、场景生图、电影模式——仍由舞台用自己的样式画，排成一行放在画面正上方中央，和平时的顶栏一样默认隐藏，鼠标靠近顶部、键盘焦点进来或有弹出面板时显示，带角标的入口照常露出；弹出面板挂在各自的按钮下面。画面顶部左右两侧归卡（日期牌、菜单钮），中间这一条归舞台。卡只画菜单（菜单里已有返回主页面，✕ 可不单列）。
  - **手机**（640px 及以下）：舞台不画顶栏上的任何东西，入口一个不少地交给 `hud` 的 `stageControls`，卡收进自己的菜单面板。

  卡按 `hud` 的 `stageToolsShown` 决定列不列工具，不自己判断宽度。舞台的运行提示照常显示。文本框还在读台词时顶栏照旧；键盘不变（Esc 仍打开舞台菜单，各快捷键照旧）。不认这个字段的旧舞台会忽略它，照旧画顶栏：卡用 `stageControls` 在不在判断。
- `overlay: true`（可选）：玩家打开了卡自己的覆盖层（身份牌、规则书、局后再看结算）。不管有没有没读完的台词，立刻整屏；舞台顶栏（含退出 ✕ 和菜单）、皮肤按钮、提示条和文本框都收起，画面上只留卡自己的关闭按钮（卡要画一个）。阅读停在原处：点击、按键、滚轮不翻页，AUTO 暂停，SKIP 结束，配音停下；Esc 交给卡。覆盖层关掉后不再写这个字段，文本框回到原来那一句。不要用 `textbox: false` 代替它：那个要等台词读完才整屏。
- `lines`：每行要有稳定的 `id`，新内容只追加在末尾，不改已有行的 `id`。台词经舞台自己的控制器播放：皮肤的文本框、AUTO、SKIP、LOG、菜单，配音走舞台原有的语音通道，一行在首次未读显示时朗读。
- `pending: true`（可选）：最后一行仍在写。用定稿的同一行 `id` 发布逐步增长的 `text`；定稿后去掉 `pending`，失败则撤回临时行。临时行只显示在文本框里，不配音、不进履历或已读书签。玩法履历展示全部已发布的定稿，与读到哪一行无关。
- `speakerOnly: true`（可选）：不摆放 `actors` 中的候场或聚焦人物，只显示正在读的台词的说话人；换人时旧人物直接退场，不做两人同屏的淡出。
- `voiceText`（可选）：人物配音原文；文本框和履历仍只显示 `text`。绑定日语等外语声音的角色，请让模型在同一次请求中给出中文 `text` 和对应语言的 `voiceText`。旧台词缺少 `voiceText` 时照旧使用 `text`，通用声音的路由不变。`stage.borrow` 的对白也支持这个字段。
- 玩法后端在生成台词前可调用 `await ctx.tavern.getStageVoicePrompt({ gameId, speaker, figure })`。`speaker` 是发言者名字；手选人物传与舞台一致的 `{ packId, figureId }`，明确未选传 `null`，省略 `figure` 则按本卡人物查询。只查人物绑定，不查询通用声音，也不合成音频。
- 返回 `{ language, instructions }`。只需语言时读 `language` 即可；需要外语配音时，在同一请求中说明目标语言和输出字段，附上 `instructions`。它与普通气泡共用配音文本规则，日语另提示先确认全名读音，不含气泡格式。舞台不可用、明确未选、引用失效或人物无配音时返回 `null`，继续生成 `text`，不要求 `voiceText`，不要按同名另选声音。
- 不传 `figures` 时，名字由 `resolveFigureName` 在本卡可用人物里按精确名字或别名解析；多个候选或认不出时不猜。传 `figures` 时，只按该名字明确选择的人物引用借用立绘、头像和包绑定的声音，不按同名人物回退。引用通常来自 `FigureInput` 的 `onPick`，卡把它和名字一起存进自己的状态。
- 后端可用 `ctx.tavern.getStageVoiceLanguage({ gameId, speaker, figure })` 查询这句人物绑定的配音语言（如 `ja`），只返回语言，不返回声音资料。未传 `figure` 时按本卡人物解析；用 `figures` 名单时传入该名字的引用，未选人物就传 `null`。没有自带声音、设为「不配音」或认不出时返回 `null`；不查询通用声音。
- 若由插件提示模型生成配音文本，改用 `ctx.tavern.getStageVoicePrompt({ gameId, speaker, figure, names })`。沿用同一人物与配音语言查询，无匹配时返回 `null`，否则返回 `{ language, instructions }`。`instructions` 是与普通气泡同源的配音文本规则，可直接拼入提示；传了 `names`（台词可能提到的名字，如同桌全部玩家，最多 24 个、每个 1–40 字）时，配音页读音词典里出现在这些名字中的写法连同读法一起写进规则，模型照抄而不自己猜读音。规则不包含气泡格式或语气标记；输出字段、格式和何时需要配音文本仍由插件决定。
- `background`（可选）：场景和每一句都可以带，写成 `{ background: { packId, kind: 'backgrounds', assetId }, timeOfDay: null }`，只认本卡绑定包里的背景。一句带了就从这一句起换背景，之后的句子保持；都不带时是开场画面的背景。
- `music`（可选）：这一段的背景音乐，写成本卡绑定包里的音乐条目 `{ packId, kind: 'music', assetId }`，由舞台的 BGM 播放器放（音量、BGM 开关和曲目面板都是舞台的）。借用期间它就是这一局的「导演选曲」：开关开着时放它，换一首就淡入新曲，面板里它那一行带导演选曲标记；玩家在面板上点了别的曲照样放玩家点的，再打开「导演选曲」回到卡给的曲。`null` 是这一段不放音乐（淡出）；不写这个字段时舞台不管，照旧放导演选的曲（玩法声明了 `director: true` 时是这一局自己导演选的曲，见下文「跟这一局的导演」）。不在本卡绑定包里的条目不放。借用归还后回到导演选曲。按阶段换曲就在 `scene()` 里按阶段返回不同的 `music`；舞台上不要再用 `playMusic`，否则会和舞台的 BGM 叠着响（`playMusic` 留给页面视图）。旧版舞台不认这个字段。
- `emotion` 经舞台已有的情绪归一化（本卡情绪表），认不出就不带情绪。
- `lines[].marks`（可选）：这句里要「数据删除」的词，`[{ quote, kind? }]`。`quote` 是这句 `text` 里逐字出现的一段（1 到 40 字，每句最多 16 处），`kind` 是 `bar`（黑条）或 `glitch`（乱码），不写用本卡「数据删除」模组设置的默认样式。舞台在文本框和履历里用和导演 `redact` 标记同一套遮挡画：玩家点三下揭开，配音读到还盖着的词时压低人声、放杂音；揭开次数按这一局（会话）和这句的 `id` 记在宿主，刷新、换设备后照旧。引用对不上这句话时，舞台读取借用就报 `STAGE_BORROW_INVALID`（和写了本卡没有的背景同一个码），不兜底。所以 `id` 要稳定且带上这一局的标识（新开一局用新的 `id`）。
- `checks`（可选）：卡自己的规则裁定记录。卡插件 `inject: ['tavern', 'tavernDiceRules']`（「AI检定」模组提供的规则引擎，见该模组 README「用到的接口」），用 `runRulesAction` / `chooseRulesAction` 算出记录，再给每条加一个稳定的 `callId`（1 到 120 字，含这一局的标识）放进场景；最好像 `lines` 一样只追加，保留已回答的等待记录。舞台用「AI检定」模组的同一套演出，按 `callId` 每条只演一次（重发、回放、回退、刷新都不重演；SKIP 下记为已演不演）：掷三维骰子、读骰、盖章；结果带 `show: 'converge'` 的是全屏「三重升华」演出；结算记录（`of` 指向等待记录）不重掷，骰子停在原处、翻面后盖章；没有骰子的裁定不演。皮肤的 `mods["dsh.dice"].options`（骰子外观、结果颜色、效果挂点、结果页样式）、减少动态、音效音量与静音都和正文一样。记录可带 `atLine`（这一局一句台词的 `id`）：读到那一句时才演；不写就在出现时演。玩家不在看舞台本身时（履历、菜单、卡覆盖层、隐藏文本框）先等着。关舞台的页面视图里不演，卡自己显示文字结果。
- `onCheckChoose({ record, choice })`：等玩家选择的记录（`status: 'awaiting'`）演完后打开结果页，列出选项（改骰、三重升华奖励、赞助骰等）；按钮不填输入框，而是调这个函数，`choice` 就是 `chooseRulesAction` 要的选择对象。卡据此 `advance`，把结算后的新记录（`of` 指向等待记录）放进下一帧的 `checks`；场景里出现回答它的记录时结果页收起。返回 Promise 时按钮等它，失败的错误写在结果页上。刷新后还没回答的等待记录直接打开结果页（不再掷）；Esc 把结果页收成一条，点它再展开。
- `tag`（可选）：一句的小标签（如「狼队密谈」「遗言」），显示在名字牌旁和 LOG 里。
- `menu`（可选）：卡自己的工具（地图、工坊、状态之类，卡在面板里另有入口的）作为舞台菜单（Esc 菜单、皮肤的菜单钮）里的行，排在卡页面的行后面、按给出的顺序；没有 `id`、`label` 或 `onSelect` 的行不显示。玩家点了舞台先关菜单再调 `onSelect()`。只在 `scene()` 返回它的这一段里有，哪一段给哪些由卡按阶段决定（例如只在城镇给）。旧版舞台不认这个字段，卡面板里的入口照留。
- `choices` + `onChoice`：读完最后一句后给一排选项，玩家点了舞台调 `onChoice(id)`；`id` 为空或没有 `label` 的选项不显示。适合「天亮了」「进入夜晚」这类确认，或「确认目标 / 弃权」。
- `input`：轮到玩家说话时，画面中央出现和 `choices` 同一套的选项菜单（文本框留着上一句台词）：`actions` 是菜单里的选项行（如「弃票」「自爆」，可带 `pressed: true` 表示已按下的开关），最后一行是已经展开的输入框。`value` 是草稿初值，`key` 或 `value` 变了草稿就重置（例如点座位后预填「本轮我投票给 3号 某某」）；`Enter`（或 `Ctrl+Enter`）和发送键调 `onSubmit(text)`，`Shift+Enter` 换行；返回 Promise 时菜单显示发送中；返回 `false`（例如没看出投给谁）时草稿留着，其余情况发送后清空。菜单暂时收起（覆盖层、阅读面板、跳回履历）时草稿由舞台留着，回来原样放回；同一 `key` 和 `value` 不再出现在场景里（回合过去）才丢弃。外观、音效、键盘和减少动态都跟舞台与皮肤的选项一致，卡不用自画按钮。`name`、`badge`、`tag` 不再显示（阶段由卡自己的 HUD 说明）。
  - `since`（可选，一行的 `id`）：这一回合从这一句之后开始。菜单停在这一句或更早的句子上时（这一回合还没有新台词），文本框收起、让出位置，不再显示上一段已经过去的台词（例如走近某人开始谈话时，不留着上一段事件的旁白）；之后追加的台词照常在文本框里读，读完回到菜单时文本框留着它。履历照旧保留全部台词，阅读游标 `read` 照旧，`lines` 照旧只追加。不写时文本框留着上一句（狼人杀等）。
  - 菜单的位置：文本框显示时，菜单贴在文本框上方；电脑上皮肤画了选项条、文本框照例收起时，菜单占文本框原来的位置；因为上面的 `since` 让出文本框时（重新开始的一段谈话），菜单站在故事里选项的位置：电脑上是皮肤的选项线（`art.choices.center`），否则是舞台正中（主人 12-10：「应该居中啊」）。卡不用、也不能自己定位菜单。
- 手机上只站一个人物：有 `focus` 时是它，否则是最新一行的说话人。

**`read`：阅读游标**

游标由舞台按行 `id` 持有，卡不要自己推进。`read = { lineId, unread, atEnd }`：`lineId` 是最后读完的一行（还没读过为 `null`），`unread` 是未读行数；`atEnd` 表示到了行动入口（和舞台显示选项、输入框、整屏画面的门槛相同，没有台词时也为真）。HUD 应用 `atEnd` 决定何时开放自绘行动控件，不用它阻塞后台生成。`displayed = { lineId, speaker } | null` 是当前所读行，回看时可比最后已读行更早。玩家翻过最后一行后，新追加的行接着读；游标所在行消失时从第一行重读。

**`hud(props)`：舞台上的控制面板**

`hud` 收到 `{ ...props, read, device, stageControls, stageToolsShown, Avatar, Seats, playSound, preloadSounds, FigureInput, FigureFace, GameControls }`：

- `device`：`'desktop'`、`'mobile-landscape'` 或 `'mobile-portrait'`（舞台已有的设备档位）。
- `stageToolsShown`：舞台此刻屏幕上的顶栏是否带着工具（除 `menu`、`exit` 以外的入口）。只有 `chrome: 'card'` 的整屏画面在手机布局下是 `false`（卡要自己列出工具）；桌面上是 `true`（工具由舞台画在正上方中央，卡只画菜单和退出），没声明、读台词时也是 `true`。
- `stageControls`：舞台顶栏此刻会画的每一个入口，按顶栏的顺序（左上到右上），和顶栏从同一份列表生成；没声明 `chrome: 'card'` 时也给，卡可以不用。每项 `{ id, label, icon, onSelect(anchor?), active?, disabled?, badge?, detail? }`：
  - `id` 是稳定的名字：`place`（地点 / 背景）、`music`（曲目面板）、`mixer`（音量）、`scene-image`（场景生图）、`film`（电影模式）、`page:<页面 id>`（卡页面的图标）、`mod:<模组>:source`（模组的手机）或 `mod:<素材包>:<组件>`（素材包的舞台组件）、`menu`（舞台菜单，即 Esc 菜单：存读档、设置、返回主页面…）、`exit`（退出舞台）。以后新加的顶栏入口用它自己的名字。卡可以按 `id` 换成自己的图标。
  - `label` 是悬停提示和读屏名（含快捷键，如「菜单（Esc）」「状态（S）」）；`icon` 是舞台线条图标的名字；`detail` 是入口旁的文字（地点名、曲名），没有就不给。
  - `onSelect(anchor)` 和点顶栏上那颗钮完全一样（弹出的面板再按一次就收起，也和顶栏一样）。会弹面板的（曲目、背景、场景生图）在 `chrome: 'card'` 的手机整屏画面里把面板挂在 `anchor` 下面（卡传自己的按钮元素；按钮在画面下半时挂在它上面），靠它那一侧对齐，超出画面时往里挪；不传就放在舞台右上角。音量打开舞台设置的声音页，卡页面打开那一页，模组打开或收起它。
  - `active`：开关类现在开着（电影模式、打开着的卡页面或模组、菜单开着）；`disabled`：现在不能用（如模组出错）；`badge`：有就显示的小角标文字（模组的未读数，`•` 表示有更新）。
  - 多个模组时顶栏只有一颗「模组」钮，点开是模组列表；`stageControls` 直接给出列表里的每一个模组。
  - 插件的顶栏工具（`registerHeaderTool`）在对话页的顶栏，不在舞台顶栏上，不在这个列表里。
- 声明了 `chrome: 'card'` 的整屏画面里，面板容器带 `data-stage-chrome="card"`。
- `Avatar({ name, size? })`：场景里出现的名字解析出的人物头像，`size` 默认 32（px）；认不出时是一个人形剪影，底色按名字固定取一种颜色，几个没素材的人也分得清。
- `Seats({ seats, layout?, size?, frame?, decorate?, onPick?, label? })`：舞台画的一圈座位头像。`seats` 每项 `{ key, name, number?, caption?, self?, out?, speaking?, next?, picked?, pickable?, clickable?, dim?, tally? }`；头像外圈用人物的印象色（认不出时用按名字取的颜色，和 `Avatar` 的底色相同），状态（发言中、下一个、出局、选中、可选）由舞台统一画。`layout` 为 `'arc'`（顶部弧形，默认；画面中央站着人物时座位自动让到左右两侧，不挡脸）或 `'rows'`，即窄屏上的两行座位，有人物站着时缩成贴着左右边缘的两列小头像，不显示名字；`frame: { tint, base, width, height }` 是卡给的徽章框（`tint` 是可染色的灰度层，舞台按印象色染，`base` 叠在上面不染色，宽高是相对头像的倍数）；`decorate(seat)` 返回叠在该座位上的卡专属标记（身份图标、印章）；可选（`pickable`）或可点（`clickable`）的座位是按钮，点了调 `onPick(key, element)`。
- `playSound(url)`：按舞台音效音量播放一个卡自带的短音效（如翻牌声），静音和音效开关都照舞台设置。
- `preloadSounds(urls)`：提前下载并解码这些音效（返回 Promise），之后 `playSound` 同一帧就出声；和动画同步的音效（如洗牌）在动画出现前先预载。
- `performPage(pageId, cue)`（有卡页面时才有）：让本卡的一张卡页面在舞台中央演一段（同「AI检定」裁定的页面演出，页面的 `data().perform.cue` 就是 `cue`），演完时 Promise 完成；舞台正在演另一段页面或本卡没有这一页时 Promise 失败。
- `openPage(pageId)`（有卡页面时才有）：在舞台上打开本卡的一张卡页面，和舞台菜单里那一页的行（`stageControls` 的 `page:<页面 id>`）相同；本卡没有这一页时 Promise 失败。用它把玩法的大块界面（桌面、表单、地图）交给卡页面，见下文「卡页面读写玩法」。
- `FigureInput({ value, onChange(text), onPick({ name, figure, face }), className?, placeholder?, maxLength?, disabled?, 'aria-label'? })`：会联想的名字输入框。玩家打字时从玩家装的全部素材包（不含别的卡的自动素材包）里找名字或别名包含这段字的人物，在框下列出头像、名字、命中的别名和素材包名（最多 8 个，完全相同的排前）；↑↓ 选、回车或点击确定，Esc 收起。选中调 `onPick`：`figure` 是人物引用（放进场景的 `figures`），`face` 是它的头像（交给 `FigureFace`）。打字只调 `onChange`，库里没有的名字照样可以手打。列表画在面板层里，不会被卡自己的滚动区裁掉。只在舞台上有；页面视图和没有它的旧版舞台里卡用普通输入框。
- `FigureFace({ face, name, size? })`：画 `onPick` 给的头像，没有头像时同 `Avatar` 的剔影。
- `GameControls`：宿主的「停止 / 回退一步 / 撤销回退」按钮组件，页面视图里的同一组，可放进面板。

**卡页面读写玩法**

本卡的卡页面（`extensions.dsh_tavern.pages`，含皮肤、素材、音效、浮起提示和整屏外框）在玩法借用舞台时也能读写这一局：`DshCardPage.game()` 返回 `{key, revision, busy, data}`，`data` 就是 `hud` 收到的那份 `data`（同一份 `project()` 投影，不另投影）；`onGame(fn)` 在 `revision` 或 `busy` 变化时调用；`advance(input)` 就是 `hud` 的 `advance`，走同一个插件 `advance` 与同一处校验，不同的是它在拒绝时让 Promise 失败、报错就是插件抛出的原因（`busy` 时也拒绝），面板上同样显示这条错误；成功时 Promise 兑现前 `game()` 已是这一步之后的局面（`onGame` 也已收到）。卡页面与 `hud` 权限相同；插件 `advance` 里的校验是唯一一处，卡页面和舞台都不重复。正文模式、未借用时 `game()` 为 `null`；皮肤的演出页没有这三个方法。接口见舞台 Skill 的 `references/page-contract.md`「读写玩法」。

面板区域位于顶栏与文本框之间，在皮肤的主题作用域内（`data-device` 标在容器上）。卡的样式**只用 `--gal-ui-*` 令牌**（如 `--gal-ui-ink`、`--gal-ui-muted`、`--gal-ui-surface`、`--gal-ui-surface-2`、`--gal-ui-line`、`--gal-ui-accent`、`--gal-ui-accent-ink`、`--gal-ui-radius`、`--gal-ui-font`、`--gal-ui-shadow`、`--gal-ui-focus`），这样换皮肤自动跟着变。容器是 `pointer-events: none`，点击会穿透到舞台；卡自己的按钮等可交互元素要设回 `pointer-events: auto`。`hud` 抛错时面板显示「玩法面板出错了，舞台仍可继续」，舞台照常运行。

## `registerMediaRenderer(kind, render)`

为插件自定义的 `kind`（`<插件名>/<类型>`）提供显示方式，比如边下载边显示、带播放器的卡片。`image`、`video`、`audio` 由 Tavern 显示，不能替换。

```js
render({ item, gameId, turn })  // item 与 list 返回的字段相同，另有 url（有附件时为附件地址）
```

没有注册显示方式的自定义媒体项不显示。

## `registerTextMarker({ pattern, render })`

正文里匹配 `pattern`（正则）的已有片段交给插件显示。生成过程中也会调用，此时 `streaming` 为 `true`。这是上游保留的渲染接口；舞台效果走导演命令，不借此定义新的正文协议。

```js
render({ match, groups, gameId, turn, streaming })  // 返回 React 元素；返回 null 或出错时原样显示这段文字
```

- 普通正文里，标记就地替换。
- 写在人物卡自己的 HTML 界面（状态栏、美化面板）里的标记，无法拆开那段 HTML，会从界面里去掉，显示在那段界面之后。
- 原始片段仍留在对话历史里，后续轮次模型能看到；渲染不修改历史内容。

## `registerMessageAction({ id, label, when, run })`

在每条已写完的助手消息下方加一个按钮，例如「配图」「重画」。`when(context)` 决定是否显示（不传则总是显示），点击时调用 `run(context)`，`run` 可以是异步函数，执行期间按钮不可再点。

```js
context = { gameId, turn, settled, text }
```

`text` 是这条消息的正文（模型写出的原文），可用来只在合适的消息下显示按钮，例如正文里已经写到某段内容时就不显示。

## `registerComposerAction({ id, label, when, run })`

在输入框上方的操作栏加一个按钮，针对当前最新一轮。模型正在生成时按钮不可点。

```js
context = { gameId, turn, busy }
```

想替换内置生图的插件就用这个入口。内置生图的入口在每轮正文下方的操作栏（图片图标），与插件按钮互不占位，由用户选择用哪个。

## `readPluginData()`、`savePluginData(data)`（第 3 版）

读写插件自己的数据，和宿主侧 `tavern.readPluginData()`、`tavern.savePluginData({ data })` 是同一份（见[媒体与数据](plugin-api-data.md)）。都返回 Promise；`savePluginData` 传 `null` 清除。

## `registerIllustrator({ kinds, automatic?, setAutomatic?, draw?, redraw?, editPrompt?, add?, cancel?, action? })`（第 5 版）

生图插件接管 Tavern 自己的配图界面：每轮的「为这一轮配图」按钮，以及正文里包住插件图片的插图卡。插图卡负责显示、版本切换、删除、进度和取消按钮，插件只负责出图。`kinds` 是插件自己的媒体类型；这些类型的媒体项由插图卡显示，不再走 `registerMediaRenderer`。

`automatic: true` 表示插件每轮正文写完后会自己配图（不必玩家按按钮）；设置变化时重新登记一次。舞台设置 › 自动素材的「自动 CG」行按它显示开关状态。`setAutomatic(on)` 可选：由那一行的开关打开或关掉自动配图（关掉为仅手动），保存完成后 resolve、失败时 reject；不提供时该行只用文字显示「自动配图 / 仅手动」。

每个处理函数收到 `{ gameId, turn, textVersion, item }`，可以返回 Promise，抛错会显示在卡片上。只提供了哪个函数，卡片上就出现对应的按钮：

- `draw`：为这一轮配图（不提供就没有配图按钮，比如插件的配图功能被关掉时；已有插图照常由插图卡显示），通常 `attach` 一个 pending 占位，出图后 `update` 成 ready。等它返回期间，正文里显示「正在整理画面…」；返回 `{ notice }` 时把说明留在原处几秒（比如「本轮跳过配图：没有合适的画面」），抛错则显示失败原因。不必另弹提示。
- `redraw`：按这张图的提示词再画；新图换上后旧图成为早期版本。
- `revise`：重新整理提示词再画，多收到玩家写的 `instruction`（可能为空，空时重新构思画面）。提供了它，「重画」会打开面板，让玩家在「同提示词重画」（`redraw`）和「按意见重画 / 重新整理提示词」（`revise`）之间选。
- `editPrompt`：「改提示词」，多收到 `prompt`。
- `add`：「新增插图」，多收到玩家写的 `instruction`（可能为空）。
- `cancel`：pending 或 `activity.cancellable` 时的「取消」。
- `action`：媒体项 `actions` 里的按钮，多收到 `actionId`。

插图卡只读标准字段：`status`、`progress`、`error`、`prompt`、`activity`、`actions`，插件自己的 `data` 它不读。

## `listIllustrations()`（第 4 版）

原本列出 Tavern 自带场景生图画过的插图。Tavern 已不再保留这些旧图（配图都由插件生成），现在总是返回空列表；方法保留，旧插件调用不会出错。插件自己挂的媒体请用插件媒体接口读取。

## `getCurrentGameId()`、`getGames(gameIds)`（第 4 版）

- `getCurrentGameId()`：同步返回当前页面打开的主会话 `gameId`（没有打开会话时为空或 `null`）。
- `getGames(gameIds)`：按 `gameId` 查游戏名称，返回 Promise `{ [gameId]: { title, cardName } }`；已删除或不存在的游戏不在结果里。一次最多 500 个。

## `callHost(name, args)`（第 2 版）

调用宿主侧用 `tavern.handle(name, handler)` 注册的处理函数，返回一个 Promise，结果是处理函数的返回值。

```js
ctx.tavernUi.registerMessageAction({
  id: 'redraw', label: '重画',
  run: ({ gameId, turn }) => ctx.tavernUi.callHost('dsh-tavern-xxx/redraw', { gameId, turn }),
})
```

处理函数不存在（插件宿主侧没加载、或没注册这个名字）时失败，错误码 `TAVERN_PLUGIN_NOT_FOUND`。

## `assetUrl(path)`（第 2 版）

插件文件夹里 `assets/` 下文件的地址，用于图片、地图、音效、音乐、字体等：

```js
h('img', { src: ctx.tavernUi.assetUrl('map/forest.png') })
new Audio(ctx.tavernUi.assetUrl('sfx/hit.mp3')).play()
```

- `path` 是相对 `assets/` 的路径，不能含 `..` 或以 `.` 开头的部分。
- 只提供 `assets/` 下的文件，插件文件夹里的代码和设置不会被公开；放进 `assets/` 的文件，打开酒馆页面的人都能读到，不要放密钥。
- 音频、视频支持拖动进度（按范围读取）；文件修改后浏览器会重新取。
- 插件按 `package.json` 的 `name` 认出自己（与浏览器侧 `factory` 返回的 `name` 相同）。只对放在 `plugins/` 文件夹里的插件有效。

## `resolvePackAssets([{ kind, assetId }, ...])`

卡内插件可在启动时按素材种类和条目名查本卡绑定包，不必写死包编号。返回与请求顺序一致的数组，每项为 `{ packId, kind, assetId }` 或 `null`。同一张卡按绑定顺序取第一个启用的条目；同一个插件由多张卡共用时，只返回它们都能找到且指向同一包的条目。可把引用交给舞台，也可将「其他」条目的引用和文件相对路径一起传给 `packAssetUrl`。

## `packAssetUrl({ packId, assetId, path })`（第 12 版）

人物卡自带的插件按路径读取**本卡绑定的素材包**里一个「其他」条目的文件。「其他」条目是一个文件夹（像舞台皮肤带着自己的一堆文件那样），图多、体积大时（敌人图、逐帧动作条、图标、地图）连同插件自己的 JSON 一起放进去，卡里只留引用，卡包不会因为文件超过体积上限：

```js
const url = await ctx.tavernUi.packAssetUrl({ packId: '本卡绑定的素材包 UUID', assetId: 'sample-ui', path: 'battle/enemy-x.png' })
if (url) h('img', { src: url })   // 也可以写进 CSS：background-image: url("…")，或用 fetch(url) 读 JSON
```

- `assetId` 是「其他」条目的 id，`path` 是文件夹里的相对路径（用 `/` 分隔）。
- 返回 Promise：取得到时是同源地址（字符串），取不到时是 `null`。地址在页面打开期间一直有效，不会过期，可以在插件启动时一次取好、存起来给页面视图和舞台借用的 `hud` 共用。
- 只认这张卡绑定的素材包（本卡素材包设置里的绑定包）。以下情况都返回 `null`，并在开发者控制台报一次原因（同一插件、同一引用只报一次）：插件不是人物卡自带的；包没有绑定到这张卡（玩家全局启用的包也不算）；包没装；条目不存在或已关闭；文件夹里没有 `path` 这个文件（`../x`、`/x` 这类越出文件夹的路径同样取不到）。不猜，也不换成别的文件。
- 文件夹里能放 JSON、图片（PNG、WebP、JPEG）和音频，读出来的类型按扩展名给。
- 「其他」条目只给卡的插件用：只有启用 / 关闭，没有触发词和导演说明，导演永远看不到它。
- 每次读文件宿主都重新检查上面这些条件：玩家解绑素材包、关掉条目或删掉条目后，同一地址就读不到了（`<img>` 触发 `error`）。
- 旧宿主没有这个方法，先检查 `typeof ctx.tavernUi.packAssetUrl === 'function'`（或 `apiVersion >= 12`）。

## `watchState(gameId, name, listener)`（第 3 版）

先用当前的值调用一次 `listener(data)`，之后本插件宿主侧每次 `tavern.publishState` 同一个 `name` 时再调用（内容没变不调用）。没有发布过时收到 `null`。返回取消函数，插件卸载时自动取消。

## `notifyResourceChanges(kinds)`

插件通过宿主保存人物卡或世界书后，可调用此方法刷新已打开的资源列表。`kinds` 接受 `cards` 和 `worldbooks`。

## `getTurnState(gameId)`、`watchTurnState(gameId, listener)`（第 2 版）

`getTurnState` 返回 Promise，结果与宿主侧 `tavern.getTurnState` 相同。`watchTurnState` 先用当前状态调用一次 `listener(state)`，之后每次状态变化（开始或写完正文、结算开始或结束、回退等）再调用；返回取消函数，插件卸载时自动取消。只在这一局在当前页面打开时有通知。

## `watchReply(sessionId, listener)`（第 6 版）

读正在写的这条回复，**卡片工作台也能用**（其他 `getTurnState` 一类接口在工作台不可用）。先用当前状态调用一次 `listener(state)`，之后每次变化（逐字生成、写完、工具开始或结束、卡片落盘）再调用；返回取消函数，插件卸载时自动取消。只在这一局在当前页面打开时有通知。

```js
const stop = ctx.tavernUi.watchReply(gameId, (state) => {
  bubble.text = state.text
  bubble.streaming = state.streaming
  if (state.cardSaved) showBuiltCard(state.cardSaved)
})
```

| 字段 | 含义 |
|---|---|
| `mode` | `'card'` 是卡片工作台，`'story'` / `'script'` 是游玩 |
| `turn` | 这一轮的轮次（工作台里同样是 DSH 的轮次） |
| `text` | 最新一条助手回复的纯文本；生成中是当前已写出的部分 |
| `streaming` | 正在逐字写（已经拿到部分文字） |
| `busy` | 这一轮还在跑（生成正文或执行工具），此时 `text` 可能还是上一轮 |
| `tool` | 正在执行的工具名（如 `tavern_json`），拿不到时 `null` |
| `cardSave` | 工作台最近一次落盘：`{ turn, path, createsCard, changed }`，没有时 `null` |
| `cardSaved` | 这一轮刚创建的新卡路径（`createsCard`），否则 `null` |
| `changed` | 这一轮改过或创建了这张卡（含工具直接保存），否则 `false` |

工具调用不会改动 `text`；想在工作台里判断「建好了」，用 `cardSaved`，不要匹配正文。

## `watchWorkStatus(sessionId, listener)`、`getWorkStatus(sessionId)`（第 7 版）

读这一局现在在做什么，给桌宠、陪玩这类要跟着状态换表情的插件用。`watchWorkStatus` 先用当前状态调用一次 `listener(status)`，之后每次变化再调用，返回取消函数；只在这一局于当前页面打开时有通知。`getWorkStatus` 同步读当前值，不订阅。

```js
const stop = ctx.tavernUi.watchWorkStatus(gameId, (status) => {
  pet.face(status.state) // idle / thinking / working / waiting / success / error
})
```

| 字段 | 含义 |
|---|---|
| `state` | `idle` 空闲；`thinking` 正在写正文；`working` 正在跑工具或后台结算；`waiting` 在等玩家回答（`ask_user_question`）；`success` 刚忙完；`error` 出错 |
| `reason` | 细分来源：`idle` / `busy` / `streaming` / `tool` / `settlement` / `question` / `settled` / `load` |
| `busy` | 这一局现在是否在跑 |
| `turn` | 最新一轮的轮次；还没有正文时为 `0` |
| `tool` | 正在执行的工具名，拿不到时 `null` |
| `phase`、`role` | Tavern 的原始活动字段（`role` 如 `settlement`） |
| `error` | `state === 'error'` 时的原因，否则空字符串 |
| `updatedAt` | 这次状态的生成时刻 |

- `success` 只在**看着这一局从忙变闲**时出现，持续 4 秒后回到 `idle`；第一次订阅一个早就写完的局不会补一次成功。
- 换局、关掉这一局、插件卸载都会自动停掉订阅。
- 只读，不改变游戏。

## `onPlayEvent(listener)`（第 8 版）

玩家在当前页面里做了什么：选了哪个选项、一页读了多久、重播了语音、看到了报错。给游玩统计、陪玩这类插件用。每次动作之后调用 `listener(event)`，返回取消函数；插件卸载时自动停掉。

```js
const stop = ctx.tavernUi.onPlayEvent((event) => {
  if (event.type === 'page') stats.read(event.gameId, event.turn, event.dwellMs)
})
```

每个事件都有 `type`、`gameId`、`turn`（这一局最新的轮次，事件自带时以事件为准）和 `at`（毫秒时间戳），其余字段按类型：

| `type` | 何时 | 其余字段 |
|---|---|---|
| `choice` | 选了一个候选选项（输入框上方的候选，或舞台的选项） | `choiceIndex` |
| `input_rewrite` | 改写了自己的输入：编辑已发送的输入，或在舞台上改了撤回的那句再发 | `editChars` |
| `ai_edit` | 编辑了 AI 写的正文 | `editChars` |
| `regenerate` | 重新生成正文 | — |
| `native_error` | 一轮失败的报错出现在屏幕上（同一轮在本页只算一次） | `nativeTurn`：报错行上的 DSH 原生轮次（不是剧情轮次 `turn`） |
| `error` | 报错中心收到一条报错；`gameId` 为空字符串 | — |
| `voice_replay` | 点了语音按钮重播 | 舞台上另有 `page` |
| `page` | 舞台上离开一页（翻页、暂停阅读或关掉页面） | `page`、`dwellMs`（只算页面可见、未暂停的时间）、`skipped` |
| `auto_on`、`auto_off`、`skip` | 舞台的 AUTO 开关、开始快进 | — |
| `stage_exit` | 舞台正显示这一局时被收走（玩家自己离开不算） | `reason`：`settings_off`、`revoked`、`service_unavailable`、`assets_unavailable`、`render_error` |

- 只有计数和序号，不含任何正文文字。`editChars` 是改动的字数（去掉前后相同的部分），不是长度差。
- 插件在这一局被关掉时收不到这一局的事件。
- 回调抛错会进报错中心；连续出错三次后这个回调被停掉。

## `acquireLease({ sessionId, scope, ttlMs?, reason? })`、`getLease(sessionId, scope)`、`watchLease(sessionId, scope, listener)`（第 7 版）

「占用锁」：同一局同一个 `scope` 同时只给一个插件。给桌宠这类会抢气泡、动作、舞台的插件协调用，避免两个插件同时说话或同时换画面。

```js
const lease = ctx.tavernUi.acquireLease({ sessionId: gameId, scope: 'voice', ttlMs: 30000, reason: '引导提问' })
try { /* 这段归我说话 */ } finally { lease.release() }
```

- `scope` 只能用小写字母、数字、点、下划线和连字符，以字母开头；建议用 `voice`、`bubble`、`stage`、`composer` 这类语义名。
- `ttlMs` 默认 30 秒，范围 1 秒–10 分钟。过期是懒判的：`getLease` 和下一次 `acquireLease` 会清掉，`watchLease` 会收到 `expired`。
- 返回 `{ leaseId, holder, expiresAt, renew(ttlMs?), release(), active() }`。`holder` 是插件名（`package.json` 的 `name`）。
- 别人持有这个 `scope` 时 `acquireLease` 抛错，`error.code === 'TAVERN_PLUGIN_LEASED'`，另带 `holder` 与 `expiresAt`；同一个插件重拿是续期，`leaseId` 不变。
- 续期时锁已经丢了，抛 `TAVERN_PLUGIN_LEASE_LOST`；`release()` 是幂等的。
- `getLease(sessionId, scope)` 返回当前持有者快照或 `null`；`watchLease` 先给一次当前值（`cause === 'current'`），之后在 `acquired` / `renewed` / `released` / `expired` 时回调，返回取消函数。
- 插件卸载时自动释放。Tavern 保证同一 `scope` 只有一个持有者；拿不到锁的插件应当自己让路（检查 `getLease` / `watchLease`），Tavern 不会替它改已经注册的界面。

## `registerReplyPresenter({ id, modes, present })`（第 6 版）

让插件把会话里的**已完成**回复折叠成一行，例如卡片工作台里已经由桌宠念过的提问。Tavern 在画每条助手消息时同步调用 `present(message)`；返回 `null` 或不认识就保持原文。

```js
ctx.tavernUi.registerReplyPresenter({
  id: 'question', modes: ['card'],
  present: ({ text }) => parseQuestion(text) ? { fold: { summary: '第 2 题：核心定位是什么？' } } : null,
})
```

- `message = { sessionId, turn, text, changed, streaming }`，`streaming` 恒为 `false`（生成中不调用）。
- 返回 `{ fold: { summary } }` 时，这条消息显示成 `🐾 摘要 · 展开`；`summary` 压成一行、最多 60 字，点击就地展开原文，再点「收起」回到一行。
- `modes` 目前只有 `'card'` 有效；同一会话注册多个时，按注册顺序取第一个返回非 `null` 的。
- `present` 必须同步且快；抛错会记到插件错误里，连续 3 次后这一会话不再调用它。插件卸载后恢复原文。
- 只修改显示，存档里的正文不变。

## `registerComposerSlot({ id, modes, render })`（第 6 版）

在输入框正上方加一块插件自己的界面（与对话栏同宽），可用于工作台引导员、剧情建议选项和状态栏。`modes` 默认 `['card']`；`['play']` 覆盖剧情与剧本模式，也支持内部模式名 `story` / `script`。

```js
ctx.tavernUi.registerComposerSlot({
  id: 'guide', modes: ['card'],
  render: ({ sessionId, busy }) => h(GuideDock, { sessionId, busy }),
})
```

- `render` 返回 React 元素或 null，收到 `{ sessionId, busy }`（`busy` 是这一轮是否在跑）。
- 建议按钮通过 `setInput({ gameId: sessionId, text })` 填写或 `submitInput({ gameId: sessionId, text })` 发送；停靠区之外的内置输入框始终保留。
- 同一会话只显示一个停靠区（先注册者），`modes` 不符合的会话不显示；插件卸载后移除。
- 高度由内容决定，最高 40vh，超出内部滚动；Tavern 会把输入区上移，不会盖住最新一条消息。
- 出错时只显示一行错误；卡内插件按它那张卡的局生效。

## `registerComposerTool({ id, modes, render })`（第 10 版）

在输入卡尾部的紧凑控制区（模型席与提交键同一行）放一个图标按钮。和 `registerComposerSlot` 的区别只有一条：**不占输入框上方的停靠区一行**，所以适合“只有一个图标”的入口（剧情罗盘、语音、开关类面板），不会把最新一条正文挤到输入区后面。

```js
ctx.tavernUi.registerComposerTool({
  id: 'compass', modes: ['play'],
  render: ({ sessionId, busy }) => h(IconButton, { sessionId, busy }),
})
```

- `render` 收到 `{ sessionId, busy, gameId }`，返回 React 元素或 null（不显示）；同一插件同名 id 不能重复注册，卸载后移除。
- 只放一个字形：这一行本来就窄，文字请写进 `title` 与 `aria-label`。
- 状态（已启用、正在跑、出错）用图标本身表达：加个小圆点或换图标，不要再展开成一行文字。
- 活动面板展开时宿主要把这一行收起来（`hidden`），所以承载的功能要能在别处完整操作；点击后用 `openPanel()` 打开完整界面。
- 宿主版本低于第 10 版时这个方法是 `undefined`：插件应退回 `registerComposerSlot`，不要直接调用。

## `submitAction({ gameId, name, payload, requestId })`

配合同一插件在服务端注册的 `registerPlayerAction` 使用。旧版没有此方法时禁用确认按钮。展示预览时记录本局的 `turn` 和 `textVersion`，确认时随选择一起放入 `payload`。每次确认生成唯一 `requestId`，等待期间禁用重复提交。取消预览不调用此接口。

Promise 在玩家输入、正文与行动一起保存后返回 `{ ok: true, requestId, text, data }`。后台结算另行完成，用 `watchTurnState` 观察。断线或超时用相同请求号和原参数重试，已提交的行动直接返回原结果。版本过期时刷新预览并重新确认。正文已保存但后台失败时只重试结算。已提交的行动输入不能改写，要更换行动请先回退。

## `setInput({ gameId, text })`、`submitInput({ gameId, text })`（第 2 版）

`setInput` 把文字填进这一局的输入框，不发送，玩家可以改了再发。`submitInput` 直接作为玩家输入发送并生成正文，返回 Promise（提交后完成，不等正文写完；要等结果用 `watchTurnState`）。正在生成时会排在当前这轮之后。这一局没有在当前页面打开时报错。

```js
ctx.tavernUi.submitInput({ gameId, text: '我举盾格挡，然后反击。' })
```

## `regenerateCandidates(gameId, guidance?)`、`forkGame(gameId, { turn?, titleSuffix? })`

- `regenerateCandidates(gameId, guidance?)`：触发指定会话的候选项重新生成，可选传入 `guidance` 字符串指导方向。当前界面不支持时返回拒绝的 Promise。
- `forkGame(gameId, { turn?, titleSuffix? })`：从指定会话（可选在 `turn` 轮处，附带 `titleSuffix` 标题后缀）发起对话分叉，返回 Promise `{ gameId }`（新分叉的会话 ID）。

## `registerWorkbenchTaskRenderer({ id, render })`

替换卡片工作台「选择起始任务」弹窗的首页内容。通过 `ctx.tavernUi.capabilities?.workbenchTaskRenderer === 1` 检查支持（浏览器 API 14 起）。`id` 使用 1–64 个小写字母、数字、点、下划线或连字符，首字符为字母或数字。`render` 作为 React 组件挂载。

- `tasks` 是按宿主顺序排列的只读数组，每项包含 `key`、`task`、`label`、`description`、`primary`、`order`、`source`（`'builtin'` 或 `'plugin'`）。启动时传回 `key`。空白开始的 `task` 为 `null`。带顶层 `modeTab` 的插件任务仍从各自的模式入口启动。
- `startTask(key)` 走原有启动流程，`closeDialog()` 关闭弹窗。动作只在当前 renderer 实例仍挂载、首页空闲时生效。用 `busy` 禁用按钮，并在用户点击时调用当前 props 中的回调。切换页面、卸载或渲染失败后的旧回调和已移除的任务键会被忽略。
- `view` 为 `'home'` 或 `'child'`。进入宿主的选卡或资源页时，首页组件保持挂载，宿主容器内的内容会隐藏。插件通过 React portal 等方式挂到容器外的浮层，应在 `view === 'child'` 时自行收起，也可以将浮层挂在首页容器内，随首页一起隐藏。返回时保留首页组件状态，关闭弹窗后卸载。遮罩、标题栏、二级页和数据继续由宿主管理。
- 仅全局插件的注册会生效。采用仍有效的第一项注册，同一插件重复使用同一个 `id` 会报错。注册返回注销函数，插件卸载时自动撤销。撤销当前项后采用下一项。没有可用项或当前组件渲染报错时显示宿主原有首页。

## `registerModeLauncher({ id, open })`

为宿主侧 `workbenchTask({ id, modeTab })` 注册自定义的新建对话启动器（例如弹出宫格书架选择小说再开始阅读）。两端插件归属和 `id` 必须一致；注册随插件卸载撤销。

```js
ctx.tavernUi.registerModeLauncher({
  id: 'reading',
  open({ createConversation }) {
    ctx.tavernUi.openOverlay({
      render: ({ close }) => h(BookGridModal, {
        onPick: async (book) => {
          await createConversation({
            title: book.title,
            beforeOpen: ({ gameId }) => ctx.tavernUi.callHost('my-reader/select-book', { gameId, bookPath: book.path })
          })
          close()
        },
        onClose: close
      })
    })
  }
})
```

- 用户点击该顶层模式下的新建按钮（或切换到尚无历史的该模式标签页）时，宿主调用 `open({ task, label, createConversation })`。
- `createConversation({ title?, resources?, beforeOpen? })` 创建并打开一条该模式的对话，返回 `{ gameId }`。`beforeOpen({ gameId })` 在对话创建后、右侧面板展开前执行，适合预先绑定书目或初始化会话状态；`title` 会将新会话命名为指定标题。
- 未注册启动器或启动器抛错时，宿主退回直接创建空白模式对话。

## `registerScriptReaderExtension({ id, render })`

在本体「剧本库」阅读器底部挂载插件自己的联动控制区（如防剧透开关、总结当前页、划词问 AI、跳转总结面板），不用在插件里重复实现正文阅读器。注册随插件卸载撤销。

```js
ctx.tavernUi.registerScriptReaderExtension({
  id: 'companion',
  render({ gameId, path, title, mode, chapterTitle, page, pageCount, startChunk, endChunk, totalChunks, selection, goToChapter, goToPage, goToChunk }) {
    return h(CompanionBar, { gameId, path, title, mode, chapterTitle, page, pageCount, startChunk, endChunk, selection })
  }
})
```

- `id` 使用小写字母、数字、点、下划线和连字符。
- `render` 收到当前正在阅读的书目与章节/页码上下文：`mode` 为 `'chapter'`（识别到章节标题时按章阅读）或 `'page'`（无章节标题时按页阅读），`chapterTitle` 为当前章节标题，`page` / `pageCount` 为当前章节序号或页码，`startChunk` / `endChunk` 为对应的内部 1-based 块号范围，以及划选文字 `selection`、`clearSelection()`、`goToChapter(n)`、`goToPage(n)`、`goToChunk(n)`。
- 配合 `tavernUi.openPanel('dsh-tavern:resources', gameId, { scriptPath, read: true, page? })`，插件可以直接打开本体剧本库阅读器并定位到指定书籍与章节（或页码）。

## `openOverlay({ gameId?, render, dismissible?, onClose? })`（第 2 版）

打开一层盖住整个页面的插件界面，适合战斗、地图这类需要大空间的玩法。返回 `{ close }`。

```js
const overlay = ctx.tavernUi.openOverlay({
  gameId,
  render: ({ gameId, close }) => h(BattleScreen, { gameId, onFinish: close }),
  onClose: () => { /* 界面关闭后 */ },
})
```

- `render` 收到 `{ gameId, close }`，返回 React 元素；界面自己负责提供关闭的按钮。
- 按 Esc 关闭；`dismissible: false` 时 Esc 不关闭，只能调用 `close`。
- 关闭时调用一次 `onClose`。插件卸载时界面自动关闭。界面出错时显示一行错误和关闭按钮。

## `openImage(src | { src, alt?, onClose? })`（第 11 版）

用酒馆自己的大图查看器打开一张图，和点开酒馆插图是同一个界面：按窗口大小显示，滚轮或双指缩放，放大后拖动，双击在适应窗口和 100% 之间切换，Esc、✕ 或点空白处关闭。正文里插件自己画的图点开时用它，别用新窗口打开原图——安卓 App 里新窗口按原图像素显示，不能缩放。返回 `{ close }`。

```js
const open = url => typeof ctx.tavernUi.openImage === 'function'
  ? ctx.tavernUi.openImage({ src: url, alt: caption })
  : window.open(url, '_blank')
```

- 关闭时调用一次 `onClose`。插件卸载时查看器自动关闭。
- 旧宿主没有这个方法，先检查 `typeof ctx.tavernUi.openImage === 'function'`（或 `apiVersion >= 11`）。

## `registerPanel({ id, title, render, icon?, keepMounted?, stage?, stageOnly?, stageSize?, stageReader?, roundAction? })`（第 2 版）

随卡插件可以设置 `stage: true`，让本卡舞台页面调用 `await DshCardPage.openPluginPanel({ plugin: '插件名', panelId: 'memory' })`。其中 `plugin` 填插件浏览器端注册的 `name`。只接受当前游戏所属卡片中已启用且明确开放给舞台的面板。舞台内的 `render({ gameId, visible, stagePageId })` 收到当前游戏 ID、`visible: true` 和宿主确认的来源卡页 ID，可用同一个面板处理多个页面入口。侧栏与旧宿主中 `stagePageId` 为 `undefined`。关闭面板会回到原卡片页面。旧宿主中可检查 `typeof DshCardPage.openPluginPanel === 'function'` 后再显示入口。

在右侧栏加一页插件自己的面板，比如记忆、锚点或状态一览。玩家从侧栏的「＋」里打开，面板显示在「插件」一组。

设置 `stage: true` 时，可以用 `stageOnly: true` 只注册舞台入口，用 `stageSize: 'full'` 让面板铺满舞台。尺寸只接受 `'window'` 或 `'full'`，默认使用窗口尺寸并注册侧栏入口。传入这两个选项时必须设置 `stage: true`，参数无效会抛出 `TypeError`。

全屏舞台面板可声明 `stageReader:true`。常规卡页面用 `DshCardPage.openPluginPanel` 打开它时，面板位于舞台对白框下方，沿用舞台翻页、履历和自动播放。此时 `render` 额外收到 `reader`。没有收到 `reader` 时，面板需要提供自己的对白界面。

- `reader.publish({ section, lines, index, canAdvance, voiced, playing, command })` 更新当前一段的阅读内容。`lines` 为 `{id, text, speaker?, alias?}` 数组，`index` 从零开始。段落切换时换 `section`。有后续段落时设置 `canAdvance:true`，需要先完成互动时设为 `false`。
- `command('select', index)` 请求翻到段内指定一行，`command('next')` 请求翻过本段末尾，`command('replay')` 请求重播当前配音。面板执行后发布实际位置。原配音播放中设 `playing:true`，让 AUTO 等它播完。
- `reader.paused` 表示舞台打开了菜单、履历等覆盖层。`reader.silent` 表示舞台正在快进。面板内的 iframe 可用 `reader.key(key, released)` 把已识别的舞台按键交回宿主。

舞台里的 `render` 还收到 `stage`：舞台借给插件的对象，`stage.borrow({ scene, onChoice })` 把一段写好的对白和分支放到舞台上演，`stage.setScene({ background, time, music, cast })` 把这局的背景、音乐和在场人物换到别处。`roundAction({ gameId, turn })` 在这一轮读完时被问一次，返回 `{ label, run }`（或它的 Promise）就在舞台普通选项旁边多一个按钮，返回 `null` 没有按钮；`run({ gameId, stage })` 在玩家按下时运行。`roundAction` 需要 `stage: true`，不是函数时抛出 `TypeError`。这三样由舞台实现，字段、报错和示例见舞台 Skill 的「插件用舞台」（`tavern_read_skill_reference`，`name:'stage'`，`references/plugin-stage.md`）；侧栏和旧宿主里 `stage` 为 `undefined`。

全屏时，宿主的关闭按钮悬浮在右上角。面板应为它留出空间。点击关闭按钮或按 Esc 会返回来源卡页。尚未支持这两个选项的旧宿主会忽略它们，面板仍注册到侧栏，支持舞台入口的旧宿主会以窗口尺寸打开它。

```js
ctx.tavernUi.registerPanel({ id: 'memory', title: '记忆', render: ({ gameId, visible }) => h(MemoryPanel, { gameId }) })
```

- `id` 用小写字母、数字、点、下划线和连字符；`title` 1–40 字；`keepMounted: true` 时面板切换隐藏后保持挂载不卸载。
- `icon` 可选：传 `24×24` 坐标系的 SVG `<path d>` 字符串（默认使用 `stroke="currentColor"`、`strokeWidth="1.8"` 线性渲染），或渲染函数 `(size) => ReactElement`；未传时，内置插件自动使用专属图标，第三方插件回退为通用插件图标。
- `render` 收到当前侧栏对应的 `gameId`，返回 React 元素；没有打开游戏时，Tavern 显示提示，不调用 `render`。
- 面板出错时只显示一行错误，不影响侧栏其他页。插件卸载时面板自动移除。

## `openPanel(panelId, gameId?, meta?)`

以编程方式在右侧栏打开一个面板，返回 `Promise<boolean>`。`panelId` 不带 `:` 时自动解析为本插件的 `tavern-plugin:<插件名>:<panelId>`，带 `:` 时按完整侧栏页 ID 打开（如 `'dsh-tavern:resources'`）。可选 `meta` 为纯对象，透传给目标面板的初始化参数。

## `registerStageSettings({ id, title, render })`

在舞台设置（Esc › 设置）里加一页插件自己的设置，排在舞台的「声音 / 文字 / 画面 / 模组」之后，标签文字是 `title`（如「狼人杀」）。放玩家在游戏中随时会改的设置，比如 AI 玩家用的模型。随卡插件只在这张卡的局里有这一页；插件卸载时这一页自动移除。不支持的旧宿主没有这个方法，调用前先检查 `typeof ctx.tavernUi.registerStageSettings === 'function'`。

```js
ctx.tavernUi.registerStageSettings({ id: 'game', title: '狼人杀', render: ({ gameId, Items }) =>
  h(Items, { sections: [{ id: 'ai', title: 'AI 玩家', items: [{ key: 'model', type: 'select', label: '模型', value, choices, onChange: setModel }] }] }) })
```

- `id` 用小写字母、数字、点、下划线和连字符；`title` 1–12 字；`render` 是 React 组件，参数无效时抛出 `TypeError`，同一插件重复的 `id` 抛错。
- `render` 收到 `gameId`（舞台上这一局）、`compact`（窄屏排布）和 `Items`：舞台共享的设置行，`h(Items, { sections: [{ id, title, help?, items: [{ key, type, label, value, onChange(value), help?, disabled?, ... }] }] })`。`type` 为 `toggle`、`slider`（`min`、`max`、`step`、`unit?`、`ends?`）、`segmented`（超过 6 项画成下拉）、`select`（`choices: [{ value, label, group? }]`，`group` 是下拉里的分组小标题）或 `text`。外观跟着皮肤的设置界面走，插件不写控件样式。
- 值和保存都由插件自己管（自己的状态、`callHost` 或游戏的 `advance`），舞台不存任何值；返回 `null` 时这一页是空的。
- 这一页出错时只显示一行出错提示，设置的其余页照常。

## `registerStartGroup({ title, tabs })`（第 2 版）

把插件自己的几个侧栏页归成一组，显示在侧栏开始页（点「＋」看到的那一页）。不声明时，`registerPanel` 的面板在「插件」组，直接用 DSH `betterSidebar.registerTab` 注册的页在「其他」组。

```js
ctx.tavernUi.registerStartGroup({ title: '叙事锚定', tabs: ['narrative-anchor:settings', 'narrative-anchor:state', 'memory'] })
```

- `title` 1–20 字；`tabs` 1–20 个侧栏页 id，按顺序显示。带 `:` 的是侧栏页的完整 id（`registerTab` 时的 `id`）；不带 `:` 的是本插件 `registerPanel` 的 `id`。
- 插件分组排在 Tavern 自带的「本局」「资料库」「偏好」之后、「插件」之前，按注册顺序。Tavern 自己的页不能移进插件分组；同一页被几个分组声明时只显示在第一个里。
- 几个插件用同一个 `title` 时合成一节，节内按侧栏顺序排列；例如舞台和配音插件都声明「舞台装置」。
- 列出的页没有注册时不显示；整组都没有可显示的页时，整组隐藏。插件卸载时分组自动移除。

## `registerCardListView({ id, label, render })`（已停用 / 保留兼容）

人物卡列表与开始游玩窗口现已统一使用 Tavern 内置的共享宫格视图，自定义视图不再渲染。该方法保留为空操作兼容层，已有插件调用注册与卸载不会报错，新插件无需再使用。

## `registerStatusSection({ id, title, render, placement? })`（第 3 版，位置选项第 15 版）

在这一局的「酒馆状态」页加一节插件自己的内容，例如当前场景、好感度、导演状态。和 `registerPanel` 的区别：面板是单独的一页，要玩家从「＋」里打开；状态分节和本局状态放在一起，打开状态页就能看到。

```js
const ui = ctx.tavernUi
ui.registerStatusSection?.({
  id: 'scene', title: '当前场景', render: ({ gameId }) => h(SceneSummary, { gameId }),
  ...(ui.capabilities?.statusSectionPlacement === 1 ? { placement: 'beforeGuide' } : {}),
})
```

- `id` 规则同 `registerPanel`；`title` 1–20 字，Tavern 画成这一节的标题。
- `placement: 'beforeGuide'` 排在 Guide 正上方。`'afterGuide'` 或省略时沿用原位，排在插件任务和正文样式之后、MVU 变量之前。每个位置内按注册顺序显示。其他位置值会抛出 `TypeError`。
- 用 `tavernUi.capabilities?.statusSectionPlacement === 1` 检查位置选项。旧宿主沿用原位置，且旧插件无需修改。
- `render` 返回 `null` 时隐藏整节。`render` 可以是使用 React hooks 的组件函数，直接返回 `null` 或该节的内容。
- 出错时这一节只显示一行错误，状态页其余部分照常。卡内插件的分节只出现在它那张卡的局里。插件卸载时自动移除。

## `registerTurnView({ id, label, render, placement? })`（第 3 版）

换一种方式显示**整轮正文**，例如对话气泡、剧本排版。`render` 收到 Tavern 自己渲染好的这一轮正文作 `children`，插件可以在外面包一层、在前后加东西，或者自己重画；正文本身（存档里的内容）不变。

只需给每轮加一段内容时设 `placement:'after'`。内容会显示在当前正文样式的下方，`render` 收到的 `children` 为 `null`。可用 `greeting` 等字段挑选对应楼层。

```js
ctx.tavernUi.registerTurnView({
  id: 'bubble', label: '气泡',
  render({ gameId, turn, settled, streaming, greeting, text, lines, children }) {
    if (!settled || !lines.length) return null        // 还在生成、或没有对话气泡时用 Tavern 自己的
    return h(BubbleTurn, { lines, text, fallback: children })
  },
})
```

| 字段 | 含义 |
|---|---|
| `turn`、`settled`、`streaming` | 第几轮；是否已写完；是否正在生成（生成中也会调用） |
| `greeting` | 是不是开场白 |
| `text` | 这一轮模型写的原文 |
| `lines` | 这一轮对话气泡的台词（同宿主侧 `getCast` 的 `lines`），写完前或没有气泡时为空数组 |
| `children` | Tavern 自己渲染好的这一轮正文（含人物卡的 HTML 界面、正文标记、插件媒体的位置） |
| `renderBubbles(lines, options?)` | 将插件的台词画成普通对话的原生气泡。每行传 `{ id, alias?, name?, mood?, text, recording?, stageAnchor? }`，`id` 是稳定的行标识，`alias` 和 `mood` 用于解析已绑定的人物与表情。有 `name` 的行显示角色气泡，没有 `name` 的行显示旁白。`recording` 是本插件 `assets/` 内录音的相对路径，显示在角色头像边上，可直接播放录音。 |
| `stageEntry` | 宿主的「进入舞台 / 回到舞台」按钮（React 元素），由插件决定放在哪、长什么样。只在写完的开场白这一轮给，其他轮为 `null`；这张卡没有可用的舞台时它什么也不画。此字段在浏览器 API 13 时已提供。旧宿主没有这个字段（`undefined`），使用前直接检查它 |

指定 `options.stageReader: { pageId, panelId }` 时，带 `stageAnchor` 的角色气泡可从该句进入舞台。`pageId` 是本卡声明的舞台页面，`panelId` 是本插件注册的全屏舞台阅读面板。通过沙漏进入时，面板的 `render` 收到 `entryAnchor` 作为回看的起点。插件自行解析此标识并决定是否写入游玩进度。

卡自己画开场楼层：

```js
ctx.tavernUi.registerTurnView({
  id: 'opening', label: '开场',
  render: ({ greeting, stageEntry, children }) => greeting && stageEntry
    ? h('section', { className: 'my-opening' }, h('h2', null, '卡名'), children, h('div', { className: 'my-actions' }, stageEntry))
    : null,                                            // 其他轮和旧宿主照 Tavern 自己的显示
})
```

- `stageEntry` 是一个普通 `button`，默认样式的优先级为零，用自己容器里的选择器（如 `.my-actions > button`）就能改。文字和点击由宿主决定：只进入这一局，这一局不是当前打开的局时点了无效；传参数或复制它都不能改成别的局。插件没有打开舞台的函数。
- 每一轮只由收尾的那一步显示一次，不会重复。
- 注册后默认用插件的样式；「酒馆状态」页出现「正文样式」选择，玩家可以选回内置，这台浏览器记住选择（卡内插件带的样式按卡记住）。插件卸载后回到内置。
- `render` 返回 `null` 或出错时用 Tavern 自己的显示，错误写进错误提示。卡内插件的样式只用于它那张卡的局。

## `getStage(gameId, { count? })`、`watchStage(gameId, listener)`（第 2 版）

舞台要显示的东西：`{ enabled, player, card, background, characters, turns }`。`background` 是人物卡带的主背景图地址，没有时为空字符串。`turns` 是最近 `count` 轮（默认 5，最多 10）的 `{ turn, text, lines }`，`text` 是去掉 HTML 块的正文，`lines` 同宿主侧 `getCast`（没有气泡时为空数组）；`characters` 同宿主侧 `getCastAssets`；`enabled` 是这张卡是否打开了舞台。`watchStage` 先回调一次，之后在新的一轮、素材变化后再回调，只在这一局在当前页面打开时有效。

## `registerStageView`（已停用）

插件不能再替换舞台画面。舞台由 Tavern 按人物卡绑定的素材包绘制：给人物卡绑定素材包并打开这张卡的舞台即可。调用 `registerStageView` 不会注册任何视图，只在浏览器开发者控制台（`console.warn`）提示一次，不弹出玩家侧报错。要在舞台里给玩家一个整页界面（状态、地图等），写成人物卡自带的卡页面（`stage` Skill 的 references/pages.md），不需要插件。

## `speak({ gameId, speaker?, text, emotion?, narration?, voice?, throwOnError? })`、`stopSpeech()`（第 2 版；`voice` / `throwOnError` 第 13 版）

在当前页面朗读一句，用玩家选的配音渠道和这个人物的声音（浏览器朗读也可以），只影响播放、不进上下文。返回的 Promise 在读完时为 `true`，被打断、配音关闭或失败时为 `false`。同一时间只读一句，新的一句会打断正在读的；`stopSpeech()` 立即停止。适合在插件自己的面板里逐句朗读。

- `voice`（可选，第 13 版，与 `playReading` 的 `options.voice` 和 `readingVoices()` 返回的 `value` 同形）：
  - `{ figure: { packId, figureId } }`：直接用素材库中指定人物的音色朗读任意 `text`，**不依赖舞台或对话气泡开关**，仍走语音服务的 `tts.synthesize`（保留发音字典、宿主缓存与舞台混音）。
  - `{ browser: string }`：用指定系统声音朗读（空字符串 `''` 表示系统默认声音）。
  - 省略或传 `null` 时行为与旧版完全一致（按 `speaker` / `narration` 与通用声音解析）。
- `throwOnError`（可选，布尔，第 13 版，默认 `false`）：
  - 默认 `false` 时保持向后兼容的布尔返回值，错误会上报到错误中心并返回 `false`。
  - 设为 `true` 时，读完返回 `true`，被 `stopSpeech()` / 新一句打断或因旁白关闭 / 空文本跳过时仍返回 `false`；真正失败时抛出带 `error.code` 的 `Error`（不再重复上报错误中心），常见错误码包括：`TTS_UNAVAILABLE`（语音服务未启用）、`VOICE_NOT_FOUND`（人物或音色不存在）、`SERVICE_REQUIRED` / `VOICE_UNSET` / `CREDENTIALS_REQUIRED`（音色所需语音服务未配置）、`silent`（该人物设为不配音）、`PLAY_BLOCKED`（浏览器自动播放策略拦截）、`SERVICE_OFFLINE`（语音服务离线）等。
- 旧宿主不支持 `voice` / `throwOnError`，调用前可检查 `ctx.tavernUi.apiVersion >= 13`。

## `components`（第 9 版）

酒馆自己的控件：`{ Slider, Segmented, Switch, SearchBox, Icon, Spinner, EmptyState }`。插件的界面用它们，外观、键盘操作和酒馆一致；参数与酒馆内部相同（如 `h(Slider, { label, min, max, step, value, onChange, output })`、`h(Segmented, { label, value, options: [[值, 文字], …], onChange })`、`h(Icon, { name: 'speaker', size: 16 })`）。

## `registerHeaderTool({ id, render })`（第 9 版）

在一局游戏的顶栏（背景音乐旁边）放一个小工具。`render({ gameId, menu })` 返回 React；手机上顶栏收进 ⋯ 菜单，这时 `menu` 为 `true`，应画成一行菜单项（`role: 'menuitem'`）。同一插件的 `id` 不能重复；插件停用时自动撤掉。

## 朗读正文：`readingUnits`、`prepareReading`、`playReading`、`pauseReading`、`resumeReading`、`stopReading`、`tuneReading`、`readingVoices`（第 9 版）

按舞台的读法朗读整局正文，用酒馆的语音播放器（和气泡 ▶ 同一个声音、同一份缓存）。

- `readingUnits(gameId)` → 每条写完的回复拆成的朗读单位，按顺序：`{ key, row, floor, n, para, kind: 'line' | 'narration', text, speaker }`。`row` 是正文里那一楼的 `data-row-key`，`text` 是页面上显示的字，`para` 相同的单位属于同一段。
- `playReading(gameId, key, options)` 读一个单位，读完时 Promise 得到 `{ ended: true }`，被停止或被别的声音取代时 `{ stopped: true }`，没有可读的 `{ skipped: true }`，读不出来 `{ error: 代码 }`。`options`：`voice`（`null` = 旁白声音，`{ figure: { packId, figureId } }` 素材库人物，`{ browser: 声音 id }` 系统声音）、`lines`（`'figure'` 台词按角色自己的声音，`'reader'` 全用朗读声音）、`volume`（0–1）、`rate`、`onStart()`（声音开始时调用）。
- `prepareReading(gameId, key, options)` 提前合成，不播放；`pauseReading()` / `resumeReading()` 暂停、继续正在读的那句（没有时返回 `false`）；`stopReading()` 停止；`tuneReading({ volume, rate })` 立即改正在读的那句。
- `readingVoices()` → 可选的朗读声音 `[{ key, group, name, value }]`（素材库里有声音的人物和系统声音），`value` 直接传给 `options.voice`。

## `holdVoice()`（第 9 版）

占住酒馆的声音通道：占着时舞台和正文气泡都不配音（没有自动配音，气泡上也没有 ▶），正在说的那句停下。返回释放函数；插件停用时自动释放。适合「有声书」这类自己读正文的插件。

## `playMusic(url | { url, title?, volume? })`、`stopMusic()`（第 2 版）

背景音乐由 Tavern 播放：同一时间一首、循环；传入同一个地址时接着放，换地址时淡入新曲，传空字符串或调 `stopMusic()` 时淡出。玩家在舞台上方的「♪ 音乐」开关决定听不听得到（记在这个浏览器里），所有卡的音乐都受这一个开关管。离开这一局（切换、删除对话）或这一局不再显示舞台时，Tavern 会停掉音乐；插件换局后要重新调 `playMusic`。`volume` 为 0–1，默认 0.45。
