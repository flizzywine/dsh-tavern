# 插件用舞台：故事插曲与独立玩法

故事局里，随卡插件可以直接用舞台做下面三件事。整局小游戏看第 5 节，不要把每步行动都写成 `borrow`。都只在这张卡的游戏里、舞台开着时可用；不用的卡什么都不加载。

| 想做的事 | 用什么 | 写进哪里 |
| --- | --- | --- |
| 作者写好的一段对白（赴约、同行、委托交付）原样在舞台上演，最后给作者的分支 | `stage.borrow({scene, onChoice})` | 不写正文、不写履历；插件自己记结果 |
| 传送、换地点：背景、音乐、身边的人一起换，之后 AI 和导演从这里接着演 | `stage.setScene({background, time?, music?, cast?})`，卡页用 `DshCardPage.setScene(...)` | 最新一轮的舞台状态，跟存档和分支走 |
| 这一轮读完，在普通选项旁边多一个按钮（「和迪奥娜去喷泉」） | `registerPanel({…, roundAction})` | 不写任何东西；有没有按钮由插件自己的数据决定 |

`stage` 是舞台交给插件的对象：舞台上打开的插件面板 `render({ gameId, stage })` 收到它，轮末按钮的 `run({ gameId, stage })` 也收到它。侧栏里的面板没有 `stage`（`undefined`），旧宿主也没有，先判断再显示入口。面板要在舞台上打开，注册时写 `stage: true`（见插件 API 的 `registerPanel`）。

这三个故事接口按本卡取素材：`background`、`music` 是本卡绑定素材包里条目的 id（和卡页 `asset({kind, id})` 用同一个 id，`DshCardPage.assets(kind)` 能列出来）；人物写名字或别名，和舞台其他地方一样精确匹配，一个名字对上多个人物算认不出。

## 1. 借舞台演一段写死的对白：`stage.borrow`

```js
render: ({ gameId, stage }) => {
  const start = async person => {
    const view = await ctx.tavernUi.callHost('journey/invitation', { gameId, person })
    try {
      await stage.borrow({
        scene: {
          background: view.background,                  // 本卡背景的 id，可省略（保持当前背景）
          actors: [{ name: view.name, emotion: '开心' }],   // 从左到右，最多 4 个
          lines: view.lines.map(line => ({ speaker: line.speaker, text: line.text, voiceText: line.voiceText, emotion: line.emotion })),
          choices: view.options.map(option => ({ id: option.action, label: option.label }))
        },
        // 玩家选了一个分支：先把结果存进插件自己的存档，再返回下一段，没有下一段返回 null（归还舞台）
        onChoice: async id => (await ctx.tavernUi.callHost('journey/invitation-act', { gameId, person, action: id })).scene ?? null
      })
    } catch (error) {
      setNotice(error.message)   // 面板自己的提示：「等这一轮写完再开始」「本卡的素材包里没有背景「…」」等
    }
  }
  return h('button', { disabled: !stage, onClick: () => start('Klee') }, '赴约')
}
```

玩家看到的：面板关上，舞台换成这段的背景和人物，像平常读剧情一样一句一句读，AUTO、跳过、履历照常用；最后一句读完，在平常出选项的地方出作者的分支；选了接着演 `onChoice` 返回的下一段；演完回到刚才的那一页，背景和人物恢复原样。

- `scene.lines`：1–200 句，每句 `{ speaker?, text, voiceText?, emotion?, background?, id? }`。`text` 是字幕（最多 2000 字），可用 `voiceText` 单独给朗读文本（最多 1500 字）。没有 `speaker` 是旁白；说话人认不出时照样显示文字，不配音。`background` 从这一句起换背景（本卡背景的 id），之后的句子保持；`id` 可省，要写就每句不同。
- `scene.background` 和每句的 `background` 也可用 `{background: {packId, kind: 'backgrounds', assetId}, timeOfDay: null}` 指定卡绑定的素材包；`timeOfDay` 可填 `day`、`dusk` 或 `night`。短 id 仍按本卡的绑定顺序找第一个启用的条目。
- `scene.choices`：最多 6 个 `{ id, label }`（`label` 最多 40 字）。有选项时必须给 `onChoice`；没有选项的一段读完最后一句就归还舞台。
- `stage.borrow` 返回的 Promise 在舞台归还时完成（`{ returned: true }`）。开不了时 Promise 拒绝，`message` 是能直接给玩家或作者看的话：这一轮正文还在生成（「等这一轮写完再开始」）、舞台正在演别的、素材包里没有这个背景、`scene` 的哪一项写错了。`onChoice` 抛错时舞台归还，Promise 以那个错误拒绝。
- 一局同一时间只有一个借用。玩家离开舞台（返回主页面、关舞台）也会归还。
- 借用开始时开着 AUTO，就按 AUTO 自己翻，到选项停下；归还后 AUTO 照旧。
- 写死的台词**不进正文和履历**，舞台不替插件记任何东西。重温就再借一次。

### 让 AI 知道发生了什么（推荐做法）

舞台演完不会告诉正文模型。插件在 `onChoice` 里先用 `saveGameData` 记下结果（「和可莉赴约，选了沿岸找水痕」），再在宿主端的 `turnSection` 里把共同经历交给正文模型：下一轮 AI 就会接着提到。按局的存档跟着这一局走，换设备、导出存档都在。

## 2. 插件换场景：`stage.setScene`

```js
await stage.setScene({
  background: 'cat-tail-tavern',   // 本卡背景的 id
  time: 'night',                   // 可省略：day、dusk 或 night，要和 background 一起给
  music: 'mondstadt-day',          // 可省略：保持原曲；null 停掉音乐
  cast: ['迪奥娜', '可莉']          // 可省略：保持原站位；给了就是完整的在场名单，最多 4 人，[] 清空
})
// → { applied: true, changed: true }；同样的场景再给一次是 { applied: true, changed: false }
```

卡页里写法相同：`await DshCardPage.setScene({ background: 'cat-tail-tavern', cast: ['迪奥娜'] })`。

- 换场记成**最新一轮的舞台状态**，和导演换背景、换音乐、人物上下场走同一套检查、记在同一处：刷新、换设备、读档都还在；下一轮导演和自动配素材从这里接着改。玩家自己在菜单里选的背景、音乐开关不受影响。
- 这一轮正文、舞台编排还在进行，或玩家已经发出下一轮时会拒绝（「这一轮还在生成，等读完再换」「这一轮的舞台还没排好，稍后再换」），等一会儿再调即可。重新生成或回退这一轮，换场跟着那一轮一起作废。
- 故事这边：舞台只换画面，不改正文。插件已经在每轮提示词（`turnSection`）里告诉正文模型「现在在哪、谁同行」时，下一轮 AI 会从新地点接着写。
- 报错是写给作者的话：本卡素材包里没有这个背景、音乐或人物，名字对上多个人物，字段写错。

## 3. 轮末入口按钮：`roundAction`

```js
ctx.tavernUi.registerPanel({
  id: 'journey', title: '旅行', stage: true, render,
  // 这一轮读完时舞台来问：返回 { label, run } 显示一个按钮，返回 null 不显示
  roundAction: async ({ gameId, turn }) => {
    const cue = await ctx.tavernUi.callHost('journey/cue', { gameId, turn })   // 读后台结算时记下的邀约
    return cue ? { label: '和' + cue.name + '去' + cue.place, run: ({ stage }) => startOuting(stage, gameId, cue) } : null
  }
})
```

- 有没有邀约在后台结算里判断（插件的结算工具记进这一轮的 `saveTurnData`，按轮数据跟着分支走），`roundAction` 只读结果，不要在浏览器里对正文做文字匹配。
- 按钮在普通选项（候选、自由输入、重新生成）旁边多一行，不替换它们、不关 AUTO；不点也照常玩。按过一次这一轮就不再显示。
- 每轮最多一个插件按钮：几个插件都有时，用最先注册、这一轮返回了按钮的那个。`label` 1–20 字；`roundAction` 可以是异步的，抛错或返回格式不对时不显示按钮，原因打在浏览器控制台。重新生成这一轮会再问一次。
- `run({ gameId, stage })` 里可以直接 `stage.borrow(...)` 开演，不必先打开面板。`run` 抛错时舞台上浮出一条提示。

## 4. 玩法面板穿上皮肤自己的部件：皮肤部件令牌

`registerGameModeView` 的 `hud` 只用 `--gal-ui-*` 令牌（见 tavern-plugin Skill 的 `plugin-api-ui.md`）。这样换皮肤时，面板的颜色会跟着变，但长相还是卡自己画的。想让面板像这款皮肤原作的菜单，可以再用下面这些令牌。

- **来源**：皮肤数据里有这个部件时，舞台就把令牌设在舞台根节点上，面板直接继承。
- **皮肤没有这个部件时**：令牌不设，卡用 `var(--gal-ui-row, …)` 退回自己的普通画法。

| 令牌 | 取自皮肤 | 用法 |
| --- | --- | --- |
| `--gal-ui-cursor` | `cursor.color` | 焦点、选中、当前项的点缀色（例如携带版的焦点粉） |
| `--gal-ui-plate` / `--gal-ui-plate-ink` | `nameplate.paint.bg` / `.fg` | 名牌式的底色和字色，例如标题条、人名牌 |
| `--gal-ui-row` / `--gal-ui-row-focus` | `art.menu.rows.images.plain` / `.focus` | 菜单行条图（`url(...)`），用作 `border-image-source` |
| `--gal-ui-row-slice` | `art.menu.rows.slice` | 行条的九宫格切片：上、右、下、左四个数，单位是图片像素，直接给 `border-image-slice` |
| `--gal-ui-row-ink` | `art.menu.rows.ink` | 行条上的字色 |
| `--gal-ui-sheet` | `art.menu.sheet` | 菜单底图（`url(...)`），用于整屏界面的底 |
| `--gal-ui-info` | `art.menu.info.image` | 菜单的 INFO 说明条（`url(...)`） |

- **是什么**：这些都是皮肤自己画的部件，不是从颜色推出来的近似值。用了它们，面板就是这款皮肤的样子；换一款有同样部件的皮肤，面板跟着换。
- **怎么画**：
  - 行条用 `border-image: var(--gal-ui-row) var(--gal-ui-row-slice) fill / …`，边框宽度按面板的尺寸换算；
  - 文字用可缩放的正文，窄屏也要能点中整行，不拿图片画字。
- **测试**：`tests/stage-skin-card-panel-tokens.test.mjs`。

## 5. 小游戏借用整局舞台

宿主端用 `ctx.tavern.gameMode` 注册玩法，`project` 只返回玩家能看的数据。前端用同名的 `registerGameModeView`，保留 `render` 供舞台关闭时使用。下面的例子假设插件已注册 `guess`，投影含 `lines: [{id:'intro', text:'请出题。'}]`：

```js
ctx.tavernUi.registerGameModeView({
  name: 'guess', presentation: 'stage',
  render: ({data}) => data ? data.lines.map(line => line.text).join('\n') : null,
  stage: {scene: ({data}) => data ? {actors: [], lines: data.lines} : null}
})
```

- `scene` 给完整画面，不是导演增量，不调用 `setScene`。每句 `id` 唯一且跨刷新稳定；`speaker` 缺省是旁白。玩家指定形象用 `figures[name]: {packId, figureId}`，失效时不借同名人物。`light` 和 `lines[].light` 只给玩法背景打光，见[分层光照](stage-relight.md)。交互、`hud` 和页面视图见 `tavern-plugin` Skill 的 `references/plugin-api-ui.md`「舞台借用」。
- 回退按轮，不按翻页次数。比如三人各说一句，前两次 `advance` 返回 `{state, turnEnd:false}`，第三次返回 `{state}`。中途退出仍保存进度，回退一步回到上一轮末；回退后继续行动才截掉未来。保留窗口和撤销见 `tavern-plugin` Skill 的 `references/plugin-api-game.md`「轮次与回退」。

### NPC 台词和配音

宿主插件声明注入 `gameNpcRoleplay` 后，从 `ctx.get('gameNpcRoleplay')` 取服务。它只组装提示词，不发请求、不替卡校验行动。举例：

```js
const role = ctx.get('gameNpcRoleplay')
const cast = [{id: 1, name: '小林', persona: '第一次参加'}]
const system = role.system({cast, selfId: 1, gameRules: '只给提示，不说答案', secret: '谜底：月亮'})
const prompt = role.turn({events: [], current: '第一轮', task: '说一句提示'})
```

卡要用自己的扮演说明（如狼人杀规则书里玩家可改的一页）时传 `roleplay`：去首尾空白后非空就代替共用的扮演指引，原样写入（可以引用 `<you>`、`<cast>`、`<task>` 等元素名），信息边界那句始终保留；不传或空白用共用指引。

`selfId` 要与某个席位的 `id` 值和类型一致。`cast` 的 `profile` 放素材人物资料，`persona` 放玩家补充，都是全桌可见的人设。只传该席位能知道的事件和秘密；发言长度、合法行动与输出格式由玩法指定。不要把 `system`、私密结果或模型原文直接传给界面。

角色需要单独的配音文本时，在宿主端调用 `await ctx.tavern.getStageVoicePrompt({gameId, speaker, figure, names})`，`figure` 用选定的 `{packId, figureId}`，按名字匹配时省略；`names` 可传同桌全部名字（最多 24 个），读音词典里这些名字的读法会写进 `instructions`。返回 `null` 不追加配音要求；否则把 `language` 和 `instructions` 交给写台词的模型。把显示正文放在 `lines[].text`，朗读文本放在 `lines[].voiceText`，不把两段拼到字幕里。这个调用不是合成或试听。
