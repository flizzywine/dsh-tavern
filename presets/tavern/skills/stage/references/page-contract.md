# 页面合同

## 声明

写在人物卡 raw 的 `data.extensions.dsh_tavern.pages`，一个最多 8 项的数组：

```json
[
  { "id": "title", "label": "标题", "showOn": { "event": "stage-enter" }, "size": "full", "html": "…" },
  { "id": "status", "label": "状态", "shortcut": "s", "menu": true,
    "ledger": ["items"], "figures": [{ "name": "林小雨", "emotion": "平静" }], "html": "…" }
]
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 页面 id，小写字母开头，只含小写字母、数字和 `-`，最长 32 个字符，卡内不重复。`open(id)` 用它。 |
| `label` | 是 | 页面名，最多 16 字：标题栏、菜单行和快捷键列表里显示它。 |
| `html` | 是 | 页面内容，非空字符串，见「渲染」。 |
| `shortcut` | 否 | 快捷键，一个小写字母，只能从 `b c d e f i j k m n o p q r s t u w x y z` 里选（其余字母是舞台自己的键），卡内不重复。 |
| `icon` | 否 | 舞台顶栏右上角的图标按钮，点了打开这一页，随时可用。只能是舞台自带的线条图标之一：`monitor`（电脑）、`card`、`folder`、`message`、`phone`、`users`、`globe`、`clock`、`calendar`（课表、日程）；按钮的样子跟着皮肤的顶栏走。皮肤给这个图标画了自己的按钮（皮肤 `art.pages`）时，这一页改由那个按钮打开，和皮肤的履历、自动等按钮排在一起，顶栏里不再重复。 |
| `menu` | 否 | `true` 时在 Esc 菜单里加一行，按数组顺序排在原来「状态」的位置。 |
| `showOn` | 否 | 只能是 `{"event": "stage-enter"}`：进入舞台时打开，见「入口」。 |
| `initial` | 否 | 只能是 `true`，且必须同时有 `showOn`：只在新聊天里出现的开场页。 |
| `opening` | 否 | 只能是 `true`，需要 `size:"full"`、不能有 `showOn`，一张卡最多一页，且本卡要有 v2 开局设置（`openingSetup`）：本卡的**开局页**。玩家开新游戏时舞台直接打开这一页，不再出现通用的「游戏准备」；页面用 `opening()` 读开场白、用 `startGame(choice)` 开局，见「开局页」。 |
| `size` | 否 | `window`（默认，舞台中央最大 1080×860 的窗口，带标题栏）或 `full`（铺满整个舞台，没有标题栏，只在右上角浮一个关闭按钮；内容自己适配视口；页面开着时舞台停住不再重画，透出来的是它最后一帧）。手机宽度下两者都铺满。 |
| `closeControl` | 否 | 只能是 `"page"`，且需要 `size:"full"`：页面自己负责关闭和返回。页面显示出来后舞台不画关闭按钮；Esc、本页快捷键、右键交给页面的 `onCloseRequest`，页面决定是先返回自己的上一层（比如从详情回到地图）还是 `close()`。没有登记 `onCloseRequest` 时照常关闭；页面读取中、读取失败时舞台仍画关闭按钮。页面要自己画一个关闭按钮。 |
| `ledger` | 否 | 要读的台账分区名，最多 8 个、不重复：`location`、`locationPath`、`items`、`npcs`、`scenes`、`itemLog`、`updatedTurn`。 |
| `figures` | 否 | 要显示头像的人物，最多 8 个、名字不重复：`name` 是本卡人物名（最多 40 字）；写 `{{user}}` 就是这个聊天里玩家的名字，用来显示玩家自己的头像；`emotion` 是可选的表情名（最多 24 字）。 |
| `preload` | 否 | 打开页面时先取好的素材，最多 8 项，每项 `{kind, id, variant?, file?, size?}`，格式同 `asset(ref)`；`size` 只能是 `256`、`512`、`1024`。 |

其他字段一律拒绝；没有 `variables` 字段，变量由 Helper 读写。声明只在保存时校验一次：不合格时保存失败，返回 `CARD_PAGES_INVALID` 和出错字段的路径（如 `pages.2.initial`），按报错修改后重新保存。

## 入口

- **快捷键**：在舞台上按 `shortcut` 字母打开这一页，再按一次或按 Esc 关闭。舞台自己的键先处理，所以只有上面列出的字母可用。
- **菜单行**：每个 `menu:true` 的页面在 Esc 菜单里一行，文字是 `label`，有快捷键时提示里带上键名。
- **顶栏图标**：每个带 `icon` 的页面在顶栏右上角一个按钮（模组按钮之后），悬停提示是 `label`，有快捷键时带上键名。标题页这类 showOn 页也可以带：游戏中点它打开时 `entry` 为 false，页面据此跳过开场、关闭就回游戏。
- **进入舞台（showOn）**：玩家每次从文字模式进入舞台（包括「从这里进入舞台」）都会触发一次；舞台重新挂载、换轮、改设置不会触发。这一页代替本次的入场动画，从舞台的第一帧就盖住舞台（先是页面底色，页面就绪后显示内容），`continueGame()` 进入舞台后照常续读。

每次进入最多打开一页，按数组顺序取第一个匹配的：

1. 聊天里还没有玩家消息（只有开场白也算），并且有 `initial` 页：打开第一个 `initial` 页，「跳过标题页」开着也打开。
2. 否则，玩家打开了舞台设置「跳过标题页」（CONFIG 的文字区，全局，默认关）：不开页，直接从最新一轮继续。
3. 否则：打开第一个不带 `initial` 的 showOn 页。

本卡有开局页（`opening:true`）时还有一条：聊天还没开局（新游戏开出的空档）、上面也没有打开任何页（没有标题页，或「跳过标题页」开着）时，打开开局页。

所以 `initial` 页就是新游戏的开场演出：每开一局新游戏（从人物卡开始游戏、标题页的 `newGame()` 另开一局），第一次进入舞台先打开它，玩家在里面看完（看片、签收、读手册），页面调 `continueGame()` 进入第一幕。它也能同时 `menu:true`，游戏中从 Esc 菜单再打开；这时 `saved` 为 true，页面据此显示「重看」的样子。

本卡有 `initial` 页、没有开局设置（`openingSetup`）和开局页、只有一段开场白时，通用的「游戏准备」没有可填的东西，开始游戏就不再打开它：宿主直接用这段开场白开一局，舞台开着时进入舞台（于是先打开 `initial` 页），舞台关着时在文字模式里打开这一局。称呼、入职登记这类开局信息由 `initial` 页自己收集，写进开场楼层的变量（`replaceVariables(…, {type:'message', message_id:0})`），需要时用 `setChatMessages` 换掉开场白正文。

聊天有了玩家消息之后，`initial` 页不会再被自动打开。校验不限制 showOn 页的数量，排在后面的匹配页不会自动出现，但仍可以用快捷键、菜单或 `open(id)` 打开。

页面开着时舞台暂停输入和自动/快进。关闭方式：关闭按钮、Esc、本页快捷键，或脚本调 `close()`（`closeControl:"page"` 的页面由页面自己处理，见上表）。进入舞台时打开的 showOn 页不同：关闭就是不进入，回到文字模式（同「返回主页面」）；进入舞台用 `continueGame()` 或 `fillInput(text)`；它用 `open(id)` 换到的页也还在进入之前。

## 开场白读完后转场

在卡的 `data.extensions.dsh_tavern_opening_end_page` 写入目标页面的 `id`，例如 `"interaction"`。目标须声明在 `data.extensions.dsh_tavern.pages` 中，并使用常规舞台页。玩家翻过当前开场白的最后一句时，舞台打开这一页。手动翻页、自动播放和快进共用这个入口。可以同时给该页设置 `menu:true`，让玩家从舞台菜单再次打开，也方便使用旧版 Tavern 的玩家进入。

## 写入

用 `tavern_json`（`action: "patch"`）只 `set` 整个 `/raw/data/extensions/dsh_tavern/pages` 数组，不动卡的其他部分：

```js
tavern_json({ action: 'patch', ops: [
  { op: 'set', path: '/raw/data/extensions/dsh_tavern/pages', value: [ /* 页面 */ ] }
] })
```

路径中间缺少的层会自动建出。移除全部页面用 `{ op: 'delete', path: '/data/extensions/dsh_tavern/pages' }`。页面不计入卡内容摘要（`cardContentDigest`），改页面不会让进行中的游戏提示「卡已更新」。

## Helper

页面框和文字模式里的卡片 HTML 是同一个：同一个 Tavern Helper、同一套信任规则，发送、生成、世界书写入和聊天/MVU 变量的写法照上游 Helper，由 DSH 的兼容实现提供（世界书只能访问本卡绑定的那本，生成是整段返回后再模拟流式），舞台不另加限制。常用的有：

| 要做的事 | Helper |
| --- | --- |
| 发一条玩家消息并开始生成 | `triggerSlash('/send 文字\|/trigger')` |
| 直接生成 | `generate(…)`、`generateRaw(…)` |
| 改楼层 | `setChatMessages(…)`、`createChatMessages(…)` |
| 读写变量 | `getVariables(option)`、`replaceVariables`、`updateVariablesWith`、`insertOrAssignVariables`；`option.type` 可以是 `message`、`chat` 等 |
| MVU | `Mvu.getMvuData({type:'message', message_id:'latest'}).stat_data`、`Mvu.replaceMvuData`；`eventOn(Mvu.events.VARIABLE_UPDATE_ENDED, fn)` 在变量更新后刷新 |
| 世界书 | `getCharWorldbookNames().primary` 取本卡世界书名，再 `getWorldbook(name)`、`updateWorldbookWith(name, entries => entries)`：这个聊天有自己的世界书副本时只改这个聊天，否则改人物卡库里的世界书，用它的其他聊天都会看到 |
| 事件 | `eventOn`、`eventOff`、`tavern_events` |

聊天正文里的卡片 HTML 没有 `DshCardPage`，但有 `window.DshCardAssets.asset({kind, id, variant?, file?, size?})`：取本卡绑定素材包里的图片，规则和 `DshCardPage.asset` 相同（只找本卡绑定的包，同一 id 以绑定顺序靠前的为准），返回 `Promise<blob: URL>`。`size` 是显示宽度（CSS px，默认 256），宿主按屏幕像素密度取够清晰的缩略图；视频包的文件取不到。找不到时 Promise 拒绝，页面自己显示占位。同一份 HTML 两处都用时，先用 `window.DshCardPage?.asset`，没有再用 `window.DshCardAssets?.asset`。

`Mvu` 只在本卡启用 MVU 时存在。状态页先从最新 `stat_data` 渲染，再订阅 `VARIABLE_UPDATE_ENDED`；打开时尚无状态就显示「暂无状态」，不要填默认数值冒充结算。`onData` 负责舞台快照，不能代替 MVU 事件。展示页不写变量；若页面确有用户主动触发的写入，Helper 拒绝时把错误显示给玩家。

## DshCardPage

舞台在页面的第一个脚本之前放好 `window.DshCardPage`，受信任和沙箱页面里是同一个对象：

| 接口 | 作用 |
| --- | --- |
| `page` | 本页 id。 |
| `data()` | 当前快照（副本）：`{ledger, figures, theme, card: {name}, saved, entry}`；本页正在舞台上演出时还有 `perform`，见「页面演出」。 |
| `onData(fn)` | 推送新快照时调用 `fn(snapshot)`，返回取消订阅的函数。 |
| `onCloseRequest(fn)` | 只用于 `closeControl:"page"` 的页面：玩家按 Esc、本页快捷键或右键时调用 `fn()`，页面先关自己的详情等，已在最上层时调 `close()`；返回取消订阅的函数。本页上面开着 CONFIG、回想或履历时 Esc 先关它们，不调用 `fn`。 |
| `close()` | 关闭本页；进入舞台时打开的 showOn 页是返回主页面。 |
| `open(id)` | 关闭本页，打开另一页。 |
| `openSettings()` | 在本页上面打开舞台 CONFIG，本页保持打开。 |
| `openPluginPanel({plugin, panelId})` | 打开本卡已启用插件通过 `registerPanel({stage: true, …})` 开放的面板。`plugin` 为插件浏览器端的 `name`，`panelId` 为注册的 ID。宿主将本页 ID 作为 `stagePageId` 传给插件面板。成功返回 `{opened: true}`。插件或面板不可用、参数无效、页面已有覆盖窗口时会拒绝。手机上面板铺满，关闭后返回本页并保留页面状态。旧宿主可先检查方法是否存在。 |
| `fillInput(text, {key})` | 把文字追加到舞台「自由输入」已有内容之后（另起一行，玩家自己写的保留）：关闭本页、跳到最新一轮末尾并显示草稿，不发送。带 `key` 时，若上次这个 key 填入的那段还在草稿里，就原地替换它，同一份安排重复填入不会重复。 |
| `setScene({background, time?, music?, cast?})` | 把这局移到别处：本卡背景、音乐的 id 和在场人物的名字，记成最新一轮的舞台状态，下一轮导演从这里接着演；不改正文，也不动玩家自己选背景、音乐的开关。返回 `{applied: true, changed}`；这一轮还在生成、素材包里没有、名字认不出时拒绝，报错写明原因。字段和规则见 [插件用舞台](plugin-stage.md)「插件换场景」。 |
| `asset(ref)` | 本卡绑定素材包里的媒体，返回 `Promise<blob: URL>`。`ref` 是 `{kind, id, variant?, file?, size?}`：图片按 `variant`（默认该条目的默认差分），视频包按 `file`（默认入口文件，`'poster'` 是封面）；`size` 取缩略图。不在本卡绑定包里时 Promise 拒绝，报「本卡的素材包里没有」。 |
| `assets(kind)` | 本卡绑定包里某类已启用条目的列表，返回 `Promise<[{id, name, description?, variants?, files?}]>`，同一 id 以绑定顺序靠前的包为准。`assets('figures')` 的 `variants` 是可用服装的键。 |
| `asset({kind:'figures', id, variant, file})` | `id` 是已启用人物的 ID 或准确名称，`variant` 是服装键；`file` 省略或传 `'avatar'` 取头像，`'sprite'` 取默认差分立绘，传差分 ID 取对应立绘。没有静态立绘时尝试头像，不加载 Live2D/Spine 运行时。 |
| `opening(userName)` | 只用于开局页：本卡的开局，返回 `Promise<{userName, setup, openings}>`。返回的 `userName` 是实际用于预览的称呼，开局应用的人设名称优先，其次是传入的名字和玩家默认名；`setup` 是本卡的 v2 开局设置（字段、消息）；`openings` 是每段开场白 `{id, text, state?, scene?}`：`text` 是按这个名字投影好的正文，`state` 是它 `<initvar>` 里的起点变量，`scene` 是作者给它配的画面 `{title?, background?, music?, timeOfDay?}`（素材 id，名称用 `assets(kind)` 查）。 |
| `startGame(choice)` | 只用于开局页：开局。`choice` 是 `{openingId, values, withoutGreeting?}`：`openingId` 是 `openings` 里的一段，`values` 是开局设置字段的值（键是字段的 `key`，和「游戏准备」表单交的一样），`withoutGreeting:true` 时不用这段开场白，由 AI 按开局消息写第一幕。宿主用和「游戏准备」同一份开局设置结算（字段校验、变量路由、开局消息），开出的一局取代这个没玩过的空档，舞台从第一幕开始；值不合格时 Promise 拒绝，报错写明哪个字段，页面显示给玩家。 |
| `newGame()` | 本卡有开局页时打开开局页（本局已存档时先确认、另开一局，舞台直接进那一局的开局页）。其余：本局还没存档（`saved` 不为 true，玩家还没说过话）时，这一局就是新游戏，不另开一局：本卡有开局设置（`openingSetup`）时离开舞台、打开「游戏准备」，在那里开始的一局取代这个没玩过的空档；没有开局设置时和 `continueGame()` 一样关闭本页、从开场进入舞台。本局已存档时先弹确认框，确认后与人物卡列表的开始游戏相同地开一局新的（离开舞台、打开本卡的「游戏准备」；没有可填内容的卡见「入口」，直接开局并进入舞台；旧的一局留在游玩记录里）；玩家取消时得到 `{started: false}`，页面保持打开。 |
| `continueGame()` | 关闭本页，从当前读到的那一句继续（showOn 页由此进入舞台）。 |
| `openGallery()` | 在本页上面打开「回想」，关掉回想回到本页。 |
| `openBacklog()` | 在本页上面打开「履历」，关掉履历回到本页；在履历里点某一句就关闭本页，从那一句进入舞台。 |
| `exit()` | 返回主页面（与舞台菜单的「返回主页面」相同）。 |
| `sound(name)` | 播放界面音效，`name` 是 `move`（移动、悬停）、`confirm`（确定）、`open`、`close` 之一；皮肤自带这个音效就用皮肤的，没有就用舞台内置的同名音效；跟随界面音量和静音。 |
| `sound({kind: 'sfx', id})` | 播放本卡素材包里的一个音效，跟随舞台音效音量与静音。声音不在本卡绑定包里时，Promise 拒绝。 |
| `title(text)` | 窗口标题行改成 `text`（最多 60 字，空字串回到声明的 `label`）。讲一个人的页把名字写进标题（如「特工档案·小林」），不在标题下面再画一行。 |
| `title(text, {menu, selected})` | 标题就是切换：`menu` 是 1–12 项短文字（如这页能看的几个人），`selected` 是正在看的那项序号（从 0 起）。两项及以上时标题旁有小箭头，点开（或键盘 ↓、Enter、空格）在标题下列出各项，和 × 仍在一行；Esc 先关菜单。只有一项时和 `title(text)` 一样。玩家选了另一项，页面的 `onTitleMenu` 收到，页面换内容后再调一次 `title` 写上新的标题和 `selected`。写错时 Promise 拒绝并写明正确写法。 |
| `onTitleMenu(fn)` | 玩家在标题菜单里选了另一项时调用 `fn({index, text})`；返回取消订阅的函数。 |
| `toast(text, {type, tag})` | 在舞台上浮起一条短提示，返回 `Promise<{shown: true}>`。见「浮起提示」。 |
| `store.get(scope, key)` / `store.set(scope, key, value)` | 页面自己的小存储，见「页面小存储」。 |

### 页面演出

卡的规则（AI检定模组的 `dsh.rules`）给一个不掷骰的动作写 `page: "页面 id"` 时，这个动作在正文里提交、读者读到那里，舞台就请这一页在舞台中央把它演一遍，代替文本框上方那张变化卡（例：三角机构「花时间」由档案页演格子被标上、被划掉）。演出时：

- 页面没有窗口、标题和遮罩，铺在对白框上方的那块地方，背景透明，不接收指针；画面自己居中、放不下就缩小。
- `data().perform` 是 `{cue, calm}`：`cue` 是 `{action, label, steps: [{params, changes, report, outcome?}]}`（`report` 是玩家能看的报告行 `{id: {label, value}}`，`outcome` 是结果 `{id, label}`），一起到的几次同一动作是几步（连花两点是两步），`changes` 是玩家能看的每项变化 `{path, label, from?, to?}`（保密和内部变量不在里面）；`calm` 是舞台 CONFIG 的「减少动态」，为 true 时直接显示结果、不做动画。
- 页面画出相关的那一块，从 `from` 演到 `to`，演完自己淡出并调用 `close()`。玩家点一下舞台（或按回车、空格）时，舞台先问页面（`onCloseRequest`）：页面没订阅就立刻结束；订阅了由页面决定，内容多、要让玩家读完的演出（如任务报告）可以第一下直接摆出全部内容、再一下才 `close()`，演完也停在最后一页等玩家点。Esc 总是立刻结束。演出中只能用 `data`、`onData`、`onCloseRequest`、`asset`、`assets`、`sound` 和 `close`，其余方法拒绝。
- 页面读不出来、本卡没有这一页时，舞台照旧显示那张变化卡。重新载入、翻历史不演，舞台上也不再出那张卡（状态页本身就显示结果）。
- 什么时候演：在正文中途提交的，读者读到那里时演；在正文之前提交的，等这一轮写出第一段字再演。例外是了结玩家选择的那一次（规则停下等玩家选，他回复后模型一开头用 `op=choose` 交上）：它是玩家选择的结果，提交后马上演，这一轮的正文和配音等它演完才开始（例：跑团卡「受到伤害」的抵消或死亡复活）。
- 同一份 HTML 平时是状态页：脚本开头先看 `DshCardPage.data().perform`，有就只演这一块，不渲染整页。

皮肤也能带演出页：规则给动作写 `perform: "演出名"`（卡只说发生了什么），当前皮肤在 AI检定模组的选项 `performances` 里给这个名字配一页（皮肤素材里的 `.html`）时，舞台用这一页演，接口和上面一样（`data().perform` 的 `cue`、`calm`，演完 `close()`）；不同的是：这一页永远在沙箱里运行，没有 `ledger`、人物和卡的素材，`asset({skin: '素材键'})` 只取皮肤在 `performanceAssets` 里列出的素材，音效也一样用 `sound({skin: '素材键'})` 放（同样由舞台的音效播放器放，跟随音效音量和静音；`sound({kind: 'sfx', id})` 在这里被拒绝）；当前皮肤没有这个演出（换了别的皮肤）或演不了时，舞台改用左上角的变化提示。

每个动作都返回 Promise。页面开着时它会兑现或拒绝，点按钮时先禁用按钮、等 Promise 结束后再启用即可；页面被关掉时还没结束的 Promise 可能不再结束，不要靠它做收尾。

给元素加 `data-dsh-sound` 属性，舞台替页面放音效：鼠标移上或获得焦点时 `move`，点击时 `confirm`；禁用的元素不出声。

```html
<!-- 新游戏在继续左边；还没存档时焦点默认落在新游戏 -->
<button data-dsh-sound id="new">新游戏</button>
<button data-dsh-sound id="continue">继续</button>
<script>
  const page = window.DshCardPage
  document.getElementById('continue').disabled = !page.data().saved
  async function run(button, action) {
    document.querySelectorAll('button').forEach(b => { b.disabled = true })
    try { await action() } finally { document.querySelectorAll('button').forEach(b => { b.disabled = b.id === 'continue' && !page.data().saved }) }
  }
  document.getElementById('new').onclick = event => run(event.currentTarget, page.newGame)
  document.getElementById('continue').onclick = event => run(event.currentTarget, page.continueGame)
</script>
```

### 浮起提示

`toast(text, {type, tag})` 在舞台上显示 1–120 字的反馈。`type` 可选 `info`（默认）、`success`、`warning`、`error`；`tag` 最多 40 字，相同的 `tag` 会替换旧提示。舞台最多同时显示 3 条，提示会自动消失，鼠标移上时暂停，也可以点击关闭。位置和样式由舞台皮肤设置，页面关闭后提示仍可读。

### 页面小存储

`store.get(scope, key)` 读取已保存的值，没有时返回 `null`。`store.set(scope, key, value)` 写入 JSON 值，传 `null` 删除。`scope` 是 `'save'`（这一局）或 `'card'`（同一张卡的所有局）；`key` 最多 64 字符，只用字母、数字和 `_ . -`。每个范围最多 32 个键，每个值最多 4 KiB。数据只留本机，不随存档或卡导出。

进入舞台时打开的 showOn 页（标题页、开场页）开着时，舞台的这一句（打字、配音、自动播放）停在原处，进入舞台后才从当前这一句开始。读到一半用快捷键或菜单打开的页面不停：正在播的配音照常播完。BGM 和环境音不受影响。

快照：

```js
{
  ledger: { items: [{ name: '钥匙', qty: 1, carried: true }] },
  figures: [{ name: '林小雨', emotion: '平静', avatar: 'data:image/webp;base64,…' }],
  theme: { accent: '#c79060', accentText: '#171717', surface: '#242321', surfaceText: '#faf7f2',
           muted: '#c6c0b8', border: '#70685f', radius: 12, fontFamily: '…', headingFont: '…' },
  saved: true,
  entry: false,
  card: { name: '雨巷咖啡馆' }
}
```

- `ledger` 只含声明的分区，合计超过 12 KiB 时从最长的列表末尾截掉条目，直到不超过或没有列表可截（`location` 这类单值不截）。页面开着时每结算完一轮重新读一次并推送。
- `figures` 的头像是 `data:` URL，到得比文字晚：打开时 `avatar` 可能还是 `null`，就绪后再推送一次。认不出的人物 `avatar` 一直是 `null`。
- 台账和人物名来自剧情，插进 HTML 前转义。
- `saved`：这局已经有玩家发过的消息（不是刚开局）。标题页用它决定「继续」是否可用。
- `entry`：这一页是进入舞台时打开的（代替入场，关闭就是不进入）；游戏中用快捷键、顶栏图标、菜单或 `open(id)` 打开时是 false。同一个标题页可以据此在进入时放开机动画、游戏中直接显示主界面。

## 开局页

开局页（`opening:true`）让卡在舞台里用自己的画面完成开局，代替通用的「游戏准备」。玩家从人物卡开始游戏、或在标题页点「新游戏」时，宿主开一个没玩过的空档并进入舞台，舞台打开开局页（有标题页时先是标题页，它的 `newGame()` 到开局页）。页面：

1. `opening(名字)` 读开场白和开局设置；名字改了再读一次，正文里的 `{{user}}` 就是新名字。
2. 让玩家选一段开场白（可以给一个「不用开场白」）、填开局设置的字段；字段的含义、必填和开局消息都是卡的 `openingSetup`（和游戏准备表单共用同一份声明），页面只画。
3. `startGame({openingId, values, withoutGreeting})` 开局；页面在 Promise 结束前禁用开始按钮，拒绝时把报错显示出来。

开局页要自己画返回（通常回标题页 `open('title')`）并声明 `closeControl:"page"`；支持键盘（方向键选、Enter 开始、Esc 返回）和手机宽度。

## 皮肤配色

`theme` 是当前舞台皮肤的配色，与选项框、设置页同源。页面在自己的文档里运行，读不到舞台的 CSS 变量，要把 `theme` 写成自己的 CSS 变量。`theme` 在页面打开时取一次，换皮肤后重新打开页面才用新配色；照样在 `onData` 里应用即可：

```js
function applyTheme(t) {
  Object.entries({ accent: t.accent, 'accent-ink': t.accentText, ink: t.surfaceText, surface: t.surface,
    muted: t.muted, line: t.border, font: t.fontFamily, heading: t.headingFont })
    .forEach(([k, v]) => document.documentElement.style.setProperty('--' + k, v))
}
```

## 渲染

`html` 与正文里的卡片 HTML 走同一条路径：同一个卡片 HTML 文档构建器，装进覆盖层里的 iframe。构建时在前面加入 `DshCardPage` 和基础样式、让内联 module 脚本等 Helper 就绪，其余内容原样保留。写成片段即可：`<style>`、标记和 `<script>`。

- **受信任会话**（设置 `trustedCardMode`，默认开启）：iframe 与页面同源、没有 sandbox 属性，Helper 完整，可以访问 `parent`。
- **不受信任会话**：iframe 带 `sandbox="allow-scripts"`，与正文里的卡片 HTML 相同；读写父页面的 DOM 和属性会抛错（`parent.postMessage` 仍可用）。`DshCardPage` 和 Helper 照常可用。
- 文档背景透明，下面是覆盖层的皮肤表面色；`html`、`body` 的 margin 和 padding 被统一归零（`!important`），边距写在外层容器上。
- 小图可以内联成 `data:` URI；本卡素材用 `asset()`；不依赖外部网络资源。

## 怎么画

- **铺满**：`html`、`body` 的高度被统一设为 `auto`，写 `height: 100%` 不起作用；外层容器用 `min-height: 100vh`（iframe 的高度）。`size:'full'` 时 iframe 就是整个舞台，底部不要被裁掉。
- **手机**：页面在 1920 宽的桌面和 390 宽的手机上都会打开。`@media (max-width: 760px)` 改成单列、可滚动；按钮至少 44×44 px。
- **键盘**：页面拿到焦点后，方向键和 Enter 由页面自己处理；按钮用真正的 `<button>`，能用 Tab 走到。
- **减少动态**：`@media (prefers-reduced-motion: reduce)` 下不播视频、不做位移动画，用封面静图。
- **视频背景**：先用 `<img>` 放封面（`asset({kind, id, file: 'poster'})`），视频 `muted loop playsinline`，`playing` 之后再淡入；手机用 720p 条目。
- **声音**：音乐和配音归舞台管，页面里的视频静音、不放 BGM；按钮音效用 `sound()` 或 `data-dsh-sound`，盖章等动作音用 `sound({kind: 'sfx', id})`。

## 按界面取用能力

先检查入口是否提供 `capabilities` 和要用的成员；没有时沿用前面的页面 API，不显示依赖缺失能力的操作。写新界面时先选玩家从哪里打开，再取这个入口提供的能力。卡页继续通过带来源和令牌校验的消息桥通信，不接收宿主对象；玩法只公开玩家可见的快照。

| 入口 | 可以做什么 | 不要这样用 |
| --- | --- | --- |
| 卡的普通 HTML 页：`DshCardPage.capabilities` | `assets.get/list` 取本卡可读素材；`theme.snapshot()` 取本次打开的配色；`store.get/set` 取本局或本卡的小设置；`navigation.openPage/openStagePanel/close` | 临时素材 URL 不写进存档；跨窗口仍用页面 API，不直接找宿主对象 |
| 卡或皮肤的演出页 | `navigation.close()` 结束演出。卡演出可 `game.read/subscribe`；皮肤演出没有 `game`，只取允许的皮肤素材 | 不推进玩法、不写小设置、不跳到另一页 |
| 玩法 HUD：`hud(props)` | 保留 `props.data` 和原出牌入口；`props.capabilities.navigation` 可换卡页、开履历或跑演出，有手机时才有可用的 `openPhone`。DOM 继承舞台 `--gal-ui-*`，`theme.parts` 是部件配置 | `performPage` 是演出，不是换页。`stage.scene(props)` 描述当前玩法画面，不是持久写入 |
| 获准的舞台插件面板：`render({capabilities, stage})` | `game.read/subscribe/advance` 指向当前局的公开玩法；`scene.setScene` 持久换景，`stage.borrow` 临时借舞台；可用舞台提示与声音 | 从卡页打开的面板关闭后回原页；面板卸载后不再收到玩法通知，不能用旧引用推进 |
| 普通插件侧栏：`render({capabilities})` | `navigation.openSidebarPanel` 打开当前会话的侧栏面板。与插件玩法视图、舞台插件面板一样，`assets.pluginUrl` 同步取注册插件的目录文件，`assets.packUrl` 异步取允许的包文件 | 不提供舞台提示、声音、场景和玩法权限。不要因为插件也注册了舞台面板就假设侧栏有这些方法 |

### 示例：只记本局读过的信

在普通卡页的读信动作里，沿用已有的 `mailRead` 键和数据结构。假设旧卡用邮件编号数组：

```js
async function markRead(id) {
  const store = DshCardPage.store;
  const read = (await store.get('save', 'mailRead')) ?? [];
  if (!read.includes(id)) await store.set('save', 'mailRead', [...read, id]);
}
```

这里的 `store` 就是 `DshCardPage.store`，不是另一份存档。`card` 域才跨局；写 `null` 删除该键。插件自己的 `store.readPlugin()/savePlugin(data)` 则读写整个插件数据，不按局分键，不应拿来存每局的已读或票数。

### 示例：显示玩法进度，不轮询

在有玩法能力的卡页取得 `DshCardPage.capabilities.game`；在获准的舞台插件面板从 `render` 参数取得同名能力。例中的 `draw(snapshot)` 由页面提供；它应能处理 `null`（只有故事或玩法已离场）。

```js
function showGame(game, draw) {
  draw(game.read());
  return game.subscribe(draw);
}
```

首次读取和后续通知都只含公开快照。React 面板可以从 effect 返回这段代码给出的取消函数。投票等动作只在明确点击时调用一次 `game.advance(input)`；输入由玩法定义，忙或被规则拒绝时显示原错误，不自动重试。故事变量变化仍走旧的故事订阅，两者不是一件事。

### 声音、提示与场景

舞台的三个入口都可 `capabilities.toast('已记录', {tag:'record'})`；同一局同标签更新原提示。网页里的 `await capabilities.sounds.ui('confirm')` 是布尔值，而 `await DshCardPage.sound('confirm')` 仍是含 `played` 的对象。网页素材音用 `sounds.playAsset(ref)`；舞台 DOM 中播放已获准的 URL 用 `sounds.playUrl`。不要把另一类返回值当成布尔值。

普通卡页与获准的舞台插件面板使用同一个当前局写入操作 `capabilities.scene.setScene(scene)`。它改最新轮的舞台记录，不会因关闭页面而撤销；只想演一小段然后回到故事，不要写它。
