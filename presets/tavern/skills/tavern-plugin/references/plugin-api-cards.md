# 插件开发：人物卡、Skill 与演出

宿主侧 `ctx.tavern` 中读写人物卡库、世界书与 Skill、台词标注与角色素材的接口。

## `workbenchTask({ id, label, description?, order?, intro?, inherit?, system?, tools?, modeTab? })`

全局插件可以在「新建卡片工作台对话」里加入自己的起始任务，或通过 `modeTab` 在左侧栏顶部的「游玩」「卡片」之外插入独立的顶层模式选项。用 `ctx.tavern.capabilities?.workbenchTask === 1` 检查工作台任务支持，用 `ctx.tavern.capabilities?.workbenchModeTab === 1` 检查顶层模式标签页支持。注册随插件卸载自动撤销。

```js
ctx.tavern.workbenchTask({
  id: 'reading',
  label: '阅读模式',
  description: '在阅读器旁与 AI 伴读和整理总结',
  modeTab: {
    label: '阅读',                 // 1–12 字，插在「游玩」「卡片」后面
    newLabel: '＋ 新建阅读对话',    // 可选，1–40 字；默认「＋ 新建<label>对话」
    historyLabel: '阅读历史',       // 可选，1–20 字；默认「<label>历史」
    emptyNoun: '阅读对话',          // 可选，1–20 字；默认「<label>对话」
    panelId: 'reader',             // 可选，本插件 registerPanel 的 id；打开该模式对话时自动展开该面板
    order: 10                      // 可选，越小越靠前，默认沿用任务 order
  },
  intro: '',
  inherit: { persona: false, cardReference: false, workspace: false, memory: false },
  system: () => readReadingSystemPrompt(),
  tools: () => ['reading_read_text', 'reading_save_summary']
})
```

- `id` 使用小写字母、数字、点、下划线或连字符。宿主把 `插件名/id` 保存在 `chat.task`，以后打开该对话继续按这个任务装配。插件停用期间可以查看会话，重新启用插件后即可继续发送。
- 未提供 `modeTab` 时，任务显示在「卡片 › ＋ 新建卡片工作台对话」中：`order` 越小越靠前，内置入口依次使用 10 到 80，插件入口默认 100。点击入口会创建一条空白工作台会话。
- 提供 `modeTab` 时，任务升级为左侧栏顶部与「游玩」「卡片」并列的独立模式标签页，不再重复出现在卡片工作台任务弹窗中：
  - 点击该标签页下的新建按钮直接创建带 `chat.task` 的新对话；该任务的历史对话独立分流显示在对应的历史列表里。
  - 进入该模式对话时，宿主**不再**自动打开人物卡库、预设、世界书、剧本库四个改卡侧栏页。若声明了 `panelId`，宽屏会自动打开本插件对应的 `registerPanel` 面板；手机端保持收起，以免遮挡对话。
  - 插件停用或卸载后，顶层模式按钮自动移除，既有历史对话回退到「卡片历史」中保留，不会丢失。
- `intro` 是首次打开时预填到输入框的文字，留空可以直接等待玩家输入。 `system` 在模型请求装配时追加系统段。两者可传字符串或异步函数，函数收到 `{ gameId, chat: { mode, cardPath, task }, card, resources }`，其中 `card` 是 `{ path, name }` 或 `null`，`resources` 是本会话已关联的资源。
- `inherit` 的四项默认都为 `true`，分别控制工作台性格、人物卡与常驻世界书引用、资源工作区说明和自动改卡记忆。
- `tools` 接受工具名称数组或返回数组的异步函数。省略时沿用工作台工具，空数组隐藏所有工具。白名单从已通过宿主检查的工具中筛选，仍遵循 Skill 解锁、插件可见范围和联网规则。 `tools` 回调的 `tools` 字段是筛选前可用的工具 schema，`system` 回调收到筛选后的 schema。

## 人物卡库、改卡与 Skill（第 2 版）

不进游戏也能用：卡片工作台类插件（调卡、批量装脚本、整理经验）靠这几个接口读写人物卡和 Skill，不用直接读写 Tavern 的数据目录。

### `listCards()`

人物卡库里的全部卡片：`[{ id, name, fileName, imageUrl, script, group, starred, error }]`。`id` 是其他人物卡接口要的参数；`imageUrl` 没有封面时为空字符串；`script` 是绑定的剧本 `{ title }` 或 `null`；`group` 未分组时为空字符串；`error` 是读取失败的原因。

### `getGameCardId({ gameId })`

返回游玩对话绑定的人物卡 ID，与 `listCards()` 的 `id` 一致，未绑定时返回 `null`。卡内插件仅能查询所属人物卡的对话。用 `capabilities.scriptLibrary === 1` 检查支持。

### `readCardRaw({ card })`

一张卡的完整 JSON（Tavern 实际在玩的工作版），只读副本。结构就是 SillyTavern 人物卡：v2/v3 卡的扩展数据在 `data.extensions` 下，例如酒馆助手脚本在 `data.extensions.tavern_helper.scripts`。

兼容 SillyTavern 的卡内脚本可从 `SillyTavern.getContext().characters[characterId].data.extensions.regex_scripts` 读取本局人物卡的原始角色正则，包括没有开局世界书快照的存档。共享脚本运行时通过 `extensionSettings.tavern_helper.script.enabled.characters` 提供当前角色的脚本状态。该列表由宿主根据卡内脚本的加载清单生成，脚本启停在 Tavern 的人物卡脚本设置中管理。

游玩中的 SillyTavern 扩展可从 `scripts/world-info.js` 读取 `world_info.charLore`、`world_names`，并调用 `loadWorldInfo` 和 `charSetAuxWorlds`。`charSetAuxWorlds` 使用当前角色 `avatar` 去掉最后一个扩展名后的键，把第二个参数作为完整辅助书列表，空列表解除辅助绑定。宿主保留主书，将变更应用到当前对话，并保存为该人物卡的默认绑定。新局继承最新绑定。同卡其他旧局有开局快照时继续使用各自的快照，无快照时随资料库绑定更新。

`/api/settings/get` 在绑定会话时提供同一份兼容投影。设置保存和快照恢复不会把 `charLore` 当作可编辑的绑定数据。脚本应通过 `charSetAuxWorlds` 保存，并在成功后重新读取。

### `updateCardRaw({ card, operations })`

用 JSON Pointer 改这张卡的工作版：

```js
const raw = await ctx.tavern.readCardRaw({ card: id })
const scripts = [...(raw.data.extensions.tavern_helper?.scripts || []), myScript]
await ctx.tavern.updateCardRaw({ card: id, operations: [{ op: 'set', path: '/data/extensions/tavern_helper/scripts', value: scripts }] })
```

- `operations` 1–200 项，每项 `{ op: 'set', path, value }` 或 `{ op: 'delete', path }`；`value` 是 JSON 值，最大 2 MB。返回 `{ changed, revision }`（`revision` 为第 3 版新增，是改完后的卡版本）。
- **防止覆盖别人的修改**（第 3 版）：读卡前用 `cardRevision` 记下版本，改卡时传 `expectedRevision`。期间玩家或别的插件改过这张卡时，这次修改不生效，报 `TAVERN_PLUGIN_REVISION_CONFLICT`，重新读取后再改。比对和修改在同一个编辑队列里完成，不会有空隙。不传 `expectedRevision` 时照旧直接改。
- 改的是工作版：导入时的原版保留，玩家随时可以在 Tavern 里恢复人物卡。
- Tavern 不替插件检查卡的语义，写错了会直接影响游玩，请按 SillyTavern 人物卡结构写。

### `cardRevision({ card })`、`onCardChanged(handler)`（第 3 版）

`cardRevision` 返回这张卡工作版的版本号：每次修改（玩家编辑、恢复原版、插件 `updateCardRaw`）都会变大，从没改过时为 `0`。只用来比较，不要做算术。

`onCardChanged` 在一张卡的工作版改动之后调用 `handler({ card, revision })`，适合卡片工作台类插件刷新自己的界面或缓存。卡内插件只收到自己那张卡的通知。

```js
const revision = await ctx.tavern.cardRevision({ card })
const raw = await ctx.tavern.readCardRaw({ card })
// ……按 raw 算出要改的内容
await ctx.tavern.updateCardRaw({ card, operations, expectedRevision: revision })
```

### `validateCard({ card })`

校验人物卡工作版，返回 `{ valid, errors, warnings }`（与工作台校验一致）。卡内插件只能校验自身所在的人物卡。

### `listWorldbooks()`、`readWorldbook({ path?, card? })`、`updateWorldbook({ path?, card?, operations?, name?, description?, expectedRevision? })`

- `listWorldbooks()`：只读列出世界书目录（全局插件返回独立世界书与卡内内置世界书；卡内插件仅返回自身卡片的内置世界书）。
- `readWorldbook({ path?, card? })`：按独立世界书路径（`worldbooks/...`）或人物卡 ID（`cards/...`）读取世界书条目，返回 `{ source, name, revision, globalEnabled, entries }`。独立世界书仅向全局插件开放。
- `updateWorldbook({ path?, card?, operations?, name?, description?, expectedRevision? })`：修改独立世界书或卡内内置世界书，返回 `{ source, name, revision, entryCount }`。传入 `expectedRevision` 且与当前版本不一致时报 `TAVERN_PLUGIN_REVISION_CONFLICT`。独立世界书仅向全局插件开放，卡内世界书按人物卡作用域鉴权。

### `worldbook.listEntries(gameId)`

```js
if (ctx.tavern.capabilities?.boundWorldbookEntries === 1) {
  const entries = await ctx.tavern.worldbook.listEntries(gameId)
  // 使用当前绑定书的条目摘要
}
```

- `gameId` 是已有游玩对话的非空字符串 ID，也接受 `{ gameId }`。沿用宿主的对局访问检查：全局插件可读取可访问的游玩对话，卡内插件限其所属人物卡的对局（越界报 `TAVERN_PLUGIN_SCOPE`）。卡内插件可以通过该对局读取其绑定的独立世界书。按文件路径直接调用 `readWorldbook` 读取独立书仍仅限全局插件。
- 每次按对局的人物卡查当前库绑定。多本书按绑定顺序平铺，各书保留原条目顺序，标为不可用或未读到记录的书会跳过。找不到对局、未绑定人物卡、没有绑定书或没有可用的书时报 `TAVERN_PLUGIN_NOT_FOUND`。有可读的绑定书但没有条目时返回 `[]`。
- 返回条目数组，每项有 `uid`、`sourceUid`、`ref`、`title`、`comment`、`enabled`、`constant`、`content`、`primaryKeys`、`secondaryKeys`、`order`、`position`、`depth`、`role`、`source` 和 `revision`。`source` 标识所属书（`kind: 'card'` 的 `cardPath`，或 `kind: 'standalone'` 的 `path`）。`uid` 和 `ref` 可能跨书重复，区分条目时带上 `source`。
- `revision` 是所属书读取记录的版本，可按 `source` 和有效的 `revision` 比较同一本书的内容版本。它不代表绑定清单或整局状态的版本。宿主读取记录没有可用版本时提供 `null`，旧读取记录省略此字段时条目也会省略。`null` 或字段缺失时无法用版本判断内容是否变化。
- 这是库里保存的条目，包含停用条目。读取时不应用世界书闸门，也不合入开场快照、对局私有书、额外全局书、剧情图或插件动态条目。`enabled` 和 `content` 表示保存值，召回策略 `select` 收到的是宿主另行筛选的本轮候选。
- 旧宿主缺少能力标记时，跳过依赖绑定书版本的功能。`listWorldbooks()` 与 `readWorldbook({ card })` 可用于读取卡内原始世界书，无法作为对局绑定书的等价回退。

### `listPresets({ gameId? })`

仅全局插件可用（卡内插件报 `TAVERN_PLUGIN_SCOPE`）。只读列出预设库中的有效预设目录，返回 `{ presets: [{ path, title, phaseCounts: { front, middle, back } }], gamePresetPath, gamePresetTitle }`。传入 `gameId` 时额外返回该局当前绑定的 `gamePresetPath` 与 `gamePresetTitle`。

### `beforeCardImport({ id, transform })`

仅全局插件生效。在人物卡导入落地前对工作副本 JSON 进行预处理：`transform({ card })` 收到人物卡 JSON 副本，返回修改后的 JSON 对象以替换本次导入的工作副本（不改原文件），返回 `undefined` 则保持不变。多个处理器按注册键排序依次执行，超时（30 秒）或抛错时跳过并记日志。返回注销函数，插件卸载时自动撤销。

### `cardImporter({ id, label, extensions, convert, imported? })`（第 3 版）

让 Tavern 能导入它自己不认识的人物卡文件，例如别的平台的卡包、视觉小说素材包。玩家在人物卡库导入这种扩展名的文件时，Tavern 把文件交给插件转换，再像导入普通卡一样保存：

```js
ctx.tavern.cardImporter({
  id: 'vnpack', label: '视觉小说包', extensions: ['.vnpack'],
  async convert({ name, data }) {           // data：文件的全部字节（Buffer）
    const pack = parseMyFormat(data)
    return {
      card: pack.card,                       // SillyTavern 人物卡 JSON（v2 或 v3）
      files: { 'cover.png': pack.cover },    // 可选：卡里 embeded://路径 引用的文件
      packs: [{ id: 'sprites', format: 'my-vn', title: '立绘', files: pack.sprites }],  // 可选：同 saveCardPack
    }
  },
  async imported({ card }) { /* 可选：卡已存好，card 是它在人物卡库的 id，可以接着 setCastImage 等 */ },
})
```

- `extensions` 1–10 个，写成 `.xxx`，大小写不敏感。`.png`、`.json`、`.charx`、`.dshcard` 始终由 Tavern 自己导入，插件不能接管；同一扩展名只能有一个插件。
- `card` 里 CCv3 的 `data.assets`（封面、表情、背景）按 `files` 里的文件导入，和 CHARX 一样进角色素材；`packs` 存成素材包挂到这张卡上。
- 同一个文件再次导入时直接打开已导入的卡，不再调用 `convert`。
- `convert` 抛错、120 秒没返回或交回的东西不合格时，这次导入失败并把原因告诉玩家。`imported` 出错只记进 Tavern 日志，不影响已经导入的卡。
- 卡内插件不能注册导入器。

### `registerTool({ name, description?, parameters?, output?, execute, timeoutMs?, modes?, instruction?, skills?, network?, when?, settlementResult? })`

一站式注册插件工具并同时绑定可见模式、工具说明、Skill 解锁、联网能力与条件门控（替代分别调用 DSH `tools.register` 与 `toolModes` / `toolSkills` / `toolNetwork`）。

- `name` 仅允许插件自己的工具名（不能与 Tavern 保留工具或 `web_fetch` 冲突）；`execute` 必填。
- `output` 可选，省略时默认按字符串渲染；`when` 可选函数，返回真值时工具才对当前会话开放。
- `modes`、`instruction`（传 `instruction` 时必须同时提供 `modes`）、`skills`、`network`（`'search' | 'fetch'`）语义同下文 `toolModes`、`toolSkills`、`toolNetwork`。任一步骤失败时自动回滚已绑定的部分；返回注销函数，插件卸载时自动撤销。
- 宿主提供 `capabilities.toolSettlementResults === 1` 时，可用同步纯函数 `settlementResult(value)`，从前台工具的最终成功返回值提取用于结算的 JSON 数据。返回 `undefined` 跳过本次调用。每个结果限 32 KiB，每版正文最多 64 项且数据合计限 256 KiB。无效或超限的结果写入诊断。
- 在游玩前台确认为原生调用且开启结算结果时，`execute` 可读 `exec.foreground?.requestId`。重生成已存在的楼层时还可读 `exec.foreground?.replacingTurn`（剧情轮号），例如按上一轮的已结算变量重新执行规则。由工具输出的叙事说明仍按 `output.render` 生成。普通文本、模型入参和后台工具不能签发前台结果。
- 结果随实际采用的正文版本提交，供同一插件的 [MVU 控制器](programmatic-mvu-worldbook.md) 读取。旧宿主可沿用普通返回值和渲染定义。

### `toolNetwork({ name, capability })`

插件用 DSH 注册工具后，可以声明它需要联网：

```js
ctx.tavern.toolNetwork({ name: 'reference_lookup', capability: 'search' })
```

`capability` 为 `search`（默认）或 `fetch`。游玩时随本局联网开关和前台逐工具开关过滤；卡片工作台允许搜索，`fetch` 还需全局开启网页读取。Tavern 在组装工具列表和实际执行前均检查。后台仍受任务自己的工具白名单与联网限制，不会因为声明而自动获得工具。插件子会话继承可识别的父会话联网开关；非酒馆会话不受影响。

此接口只声明插件自己的工具，不能覆盖 `web_search`、`web_fetch` 等内置工具。返回注销函数，卸载插件时也会自动清理。无需读取 Tavern 的存储文件。`toolModes` 与联网声明独立，可同时使用。

### `toolModes({ name, modes, instruction? })`

插件用 DSH 的 `tools` 服务注册工具。游玩前台要求通过 `toolModes` 明确声明：`play` 用于两种游玩模式，`story` 和 `script` 分别用于自由游玩和剧本游玩。`card` 用于卡片工作台，未声明范围的工具仍可在工作台使用。

`instruction` 可为字符串或接收 `{ gameId }` 的函数。宿主仅在该工具出现在原生正文请求中时加入这段系统说明，空字符串会跳过。此选项也用 `capabilities.toolInstructions === 1` 检查支持。

```js
ctx.tavern.toolModes({ name: 'wrongbook_lookup', modes: ['card'] })  // 只给卡片工作台用
```

只能设置插件自己注册的工具；Tavern 自己的工具由 Tavern 决定。插件卸载时自动撤销。

### `toolSkills({ name, skills })`

只在某些任务里用到的工具，可以等对应 Skill 加载后再出现，平时不占每一步请求的工具清单。`skills` 列出能解锁它的 Skill 名称（加载其中任一个即可，内置 Skill 与插件自己的 Skill 都行）。已通过 `toolModes` 获准使用的工具，省略 `toolSkills` 时无需先加载 Skill。

```js
ctx.tavern.toolModes({ name: 'wrongbook_edit', modes: ['card'] })
ctx.tavern.toolSkills({ name: 'wrongbook_edit', skills: ['wrongbook'] })  // 加载 wrongbook Skill 后才出现
```

与 Tavern 自己按 Skill 解锁的工具走同一套判断：Skill 一经加载，本会话内保持解锁；工具清单变化只多一次缓存未命中。只能设置插件自己注册的工具，与 `toolModes` 独立，插件卸载时自动撤销。

### `listSkills()`、`readSkill({ name })`、`saveSkill({ name, description, body, references?, overwrite? })`、`removeSkill({ name })`

Tavern 的 Skill：`listSkills` 返回 `[{ name, source, description }]`，`source` 为 `builtin`（内置）、`plugin`（插件自带，第 3 版）或 `user`（玩家自己的）。`readSkill` 返回 `{ name, source, description, content, references }`，`references` 是 `[{ path, content }]`。

- `saveSkill` 新建或覆盖玩家自己的 Skill：`body` 是 SKILL.md 正文，`references` 是完整的参考文件列表（`references/*.md`，最多 30 个，每个最多 10 万字），省略时保留原有参考文件。已存在时要传 `overwrite: true`。内置 Skill 不能覆盖，要改请新建一个自己的。
- `removeSkill` 只能删玩家自己的 Skill。

### `skillSource({ dir, role? })`（第 3 版）

插件自带的 Skill：把插件文件夹里的一个目录登记为 Skill 来源，目录下每个 `<名字>/SKILL.md`（可带 `references/`）就是一个 Skill，写法同玩家自己的 Skill。适合导演、生图这类插件把「怎么写舞台指令」「怎么写画面提示词」交给模型按需读取。

```js
import { fileURLToPath } from 'node:url'
ctx.tavern.skillSource({ dir: fileURLToPath(new URL('./skills', import.meta.url)), role: 'background' })
```

- `dir` 是绝对路径。`role` 是 SKILL.md 没写用途时给谁用：`'card'`（默认，卡片工作台）或 `'background'`（后台任务）；写了 `metadata.tavern.purpose` 的按它来。
- 只读：玩家可以在 Skill 页停用它、改给别的角色用，不能删改插件的文件；`saveSkill` 不能写同名 Skill。`listSkills` 里 `source` 为 `plugin`。
- 优先级在 Tavern 内置的之后、玩家自己的之前：和内置 Skill 同名时用内置的。
- 插件卸载时自动撤销。卡内插件不能添加 Skill（Skill 对所有局可见）。

## 演出：台词与角色素材（第 2 版）

正文模型把每句台词写成带说话人和情绪的对话气泡，人物卡还可以配上各人物的头像和表情立绘（见[角色演出](https://github.com/flizzywine/dsh-tavern/blob/main/docs/design/cast-presentation.md)）。这些是给配音、立绘、Galgame 式演出这类插件用的公共数据：插件读它们，不用自己再让模型标一遍。

### `getCast({ gameId, turn })`

读某一轮**当前显示版本**的台词，返回 `{ turn, textVersion, lines }`，这一轮没有对话气泡时返回 `null`。`lines` 按正文顺序排列：

```js
[{ n: 1, quote: '你来了。', speaker: '林曦', emotion: 'joy' }]
```

- `quote` 是对话气泡里的原话（心声不带括号），用它在正文里找到这句；`speaker` 是气泡写的人名，没写名字时是它的句柄；`emotion` 是 SillyTavern 表情扩展的 28 个情绪名之一（`joy`、`anger`、`neutral`…），气泡写的差分正好是其中一个（英文名或中文名，如「开心」）时取它，否则是 `neutral`。
- 台词就是聊天显示的那一轮正文的气泡段落（宿主的回合正文分段），跟着正文版本走：重新生成、编辑后读到的是新版本自己的台词；最新一轮要等结算结束才读得到。没写成对话气泡的台词不在列表里；旧轮次后台存过的台词标注不再读取。

### `onCastAnnotated(handler)`

一轮结算结束（或玩家编辑完最新一轮）、里面有对话气泡时调用 `handler({ gameId, turn, textVersion, lines })`，字段同 `getCast`，与 `onTurnSettled` 同一时机。适合配音插件在这时合成语音、演出插件在这时编排下一幕。开场白不通知；插件不在这一局生效时不通知。

### `resolveStageFigures({ gameId, names })`

按舞台借人使用的规则，从已安装的包里查姓名或别名。最多传 24 个名字，返回顺序与请求一致，每项为 `{ packId, figureId }` 或 `null`。查不到或有多个不同人物同名时不选；来源仍在库里的复制品不抢占原人物。只查询，不绑定素材包、不保存选角。

### `getCastAssets({ gameId })`

这局人物卡的角色素材：`{ player, card: { name, imageUrl }, characters: [{ name, aliases, avatarUrl, avatars, sprites, voices }] }`。`player` 是玩家名；`avatars` 是各情绪的头像、`sprites` 是各情绪的立绘，都是 `{ 情绪名: 图片地址 }`；`voices` 是 `{ 配音渠道: 声音 }`；地址都可以直接放进 `<img src>`。素材由玩家在舞台页上传或导入 ST 立绘包，跟着人物卡走，所有用这张卡的局共用。找人物时同时比对 `name` 和 `aliases`。

### `castAssetSource({ name, characters })`（第 2 版）

把插件自己掌握的人物图片并入这局的角色素材，例如 DSH 人物卡素材包里的表情头像。`characters({ gameId })` 返回 `[{ name, aliases?, avatarUrl?, avatars?, sprites? }]`，`avatars`、`sprites` 是 `{ 情绪名: 图片地址 }`，情绪名用 SillyTavern 表情扩展的 28 个（`joy`、`anger`、`neutral`…）。地址要能直接放进 `<img src>`（`/` 开头、`http(s)://` 或 `data:image/`），其他的丢掉。

- 并入后 `getCastAssets` 和舞台数据（`getStage` 的 `characters`）都会用到。
- 和玩家自己的素材是同一人物时（比对 `name` 和 `aliases`），玩家的图片优先，插件只补玩家没有的；只由插件提供的人物不能在「角色素材」里清除。
- 每次读取都会调用，出错时跳过这个来源并记进 Tavern 日志。

### `listCardPacks({ gameId })`、`readCardPackFile({ gameId, pack, path })`

DSH 人物卡（`.dshcard`，见[格式设计](https://github.com/flizzywine/dsh-tavern/wiki/%E8%AE%BE%E8%AE%A1%EF%BC%9Adsh-card-format)）带的素材包。`listCardPacks` 返回这局人物卡带的包：`[{ id, contentHash, format, title, name, baseUrl }]`。Tavern 不解读包的内容，`format` 说明由谁解读（例如 `dsh-asset-pack`）。读文件：宿主侧用 `readCardPackFile`，返回 `{ data, mediaType, size }`；浏览器侧直接用 `baseUrl + 包内路径`，支持分段读取（音频、视频可以边下边播）。图片、音频、视频、字体、JSON、文本按原类型提供，其他类型（包括 HTML、SVG、JS）只能下载，不会在页面里运行。浏览器侧用 `tavernUi.getCardPacks(gameId)` 拿同样的列表。

### 写角色素材：`setCastImage`、`removeCastImage`、`setCastCharacter`、`setCastVoice`、`removeCastCharacter`（第 3 版）

和玩家在舞台页「角色素材」里做的一样，按人物卡写（`card` 是 `listCards` 的 `id`，或 `onTurnSettled` 里 `card.id`）。适合生图插件把画好的立绘存进卡、导入器插件导入素材、配音插件给人物配上声音：

```js
await ctx.tavern.setCastImage({ card, name: '林岚', slot: 'joy', data: pngBytes })   // slot：'avatar' 或 28 个情绪名之一
await ctx.tavern.setCastCharacter({ card, name: '林岚', aliases: ['岚'] })           // 新建或改别名；rename 改名
await ctx.tavern.setCastVoice({ card, name: '林岚', provider: 'dsh-tavern-edge/edge', voice: 'zh-CN-XiaoxiaoNeural' })  // voice 为 '' 时清除
await ctx.tavern.removeCastImage({ card, name: '林岚', slot: 'joy' })
await ctx.tavern.removeCastCharacter({ card, name: '林岚' })
```

- 图片 `data` 是 `Uint8Array` 或 `Buffer`，PNG、JPEG、WebP、GIF，单张最多 8 MB；同样的内容只存一份。规则和限制与玩家上传相同，不合格时抛错。
- 写的是玩家自己的素材：玩家在舞台页里看得到、改得了、删得掉；与 `castAssetSource`（插件临时提供、玩家清不掉）不同。
- 写完后这张卡的各局（正文头像、舞台）自动刷新。卡内插件只能写自己的卡。

### `saveCardPack({ card, id, format?, title?, files })`、`removeCardPack({ card, id })`（第 3 版）

把一组文件存成素材包并挂到人物卡上，和 DSH 人物卡自带的包存在同一处、按同样方式读取（`listCardPacks`、`readCardPackFile`、浏览器侧 `baseUrl`）。适合插件导入 Live2D 模型、背景、BGM 这类成套素材：

```js
const { id, contentHash } = await ctx.tavern.saveCardPack({ card, id: 'stage-bg', format: 'my-director', title: '背景',
  files: [{ path: 'bg/night.png', data: pngBytes }, { path: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }] })
```

- `id` 用字母、数字、点、下划线和连字符；同一张卡上已有同 `id` 的包时整个替换。`files` 1–5000 个，`path` 是包内相对路径（不能以 `/` 开头，不能含 `..` 或以 `.` 开头的部分），`data` 是 `Uint8Array` 或 `Buffer`。
- 每个文件按内容只存一份，内容完全相同的包直接复用；`contentHash` 由 Tavern 计算，包的内容一变它就变，浏览器可以放心长期缓存。
- `format` 说明由谁解读包的内容，Tavern 不解读。图片、音视频、字体、JSON、文本按原类型提供，其他类型只能下载、不会在页面里运行。
- `removeCardPack` 只是把包从卡上取下，返回是否取下了。卡内插件只能写自己的卡。

### `speechProvider({ id, label, description?, voices?, defaultVoice?, version?, synthesize?, recognize? })`

添加一个配音渠道，例如 Edge TTS、火山、自己部署的语音服务。玩家在「设置 → DSH Tavern → 显示与交互 → 配音」的渠道列表里选中它后，台词朗读、舞台朗读和其他插件的 `synthesizeSpeech` 都走这个渠道。

```js
ctx.tavern.speechProvider({
  id: 'edge', label: 'Edge 朗读',
  voices: ['zh-CN-XiaoxiaoNeural', 'zh-CN-YunxiNeural'],   // 声音输入框的候选，可省略
  defaultVoice: 'zh-CN-XiaoxiaoNeural',
  async synthesize({ text, voice, emotion, signal }) {
    const data = await myTts(text, voice, { signal })
    return { data, mediaType: 'audio/mpeg' }   // Uint8Array 或 Buffer；mp3、wav、ogg、aac、flac
  },
})
```

- `id` 用小写字母、数字、点、下划线和连字符，渠道全名是 `插件名/id`；`label` 1–30 字。
- `voice` 是这个人物在这个渠道上的声音（玩家在舞台页「角色素材」里填），没填时是玩家填的默认声音，再没有就是 `defaultVoice`；`emotion` 是台词标注的情绪名，旁白为 `neutral`。
- `synthesize` 还收到（第 3 版）：`gameId`（为某一局合成时）、`speaker`（正文里的人名，设置页试听时为空字符串）、`narration`（是不是旁白）。渠道可以据此自己决定怎么读，例如按人物挑参考音频。
- `version`（第 3 版，最多 40 字）：渠道的合成方式变了（换了模型、参数）时改它，旧缓存就不再使用。
- 渠道自己的地址、Key 等设置由插件自己保存（DSH 的设置区或凭据服务），Tavern 只保存每个人物用哪个声音。
- 渠道也可以只提供语音识别：给 `recognize({ audio, sampleRate, language, signal, onPartial })`（`audio` 为 16 kHz 单声道 PCM，`onPartial({ text, language })` 报中间结果），返回 `{ text, language }`。`synthesize` 与 `recognize` 至少给一个；只有 `recognize` 的渠道不出现在配音渠道列表里，只供宿主的语音识别（如电话通话）选用，同样 120 秒超时、随插件卸载消失。
- 同一渠道、同一声音、同一情绪的同一句话只合成一次，之后读缓存；插件渠道的缓存还按 `speaker`、`narration` 和 `version` 区分。120 秒没返回或出错时这句不播，错误记进 Tavern 日志。插件卸载后渠道消失，选着它的玩家听不到配音，直到选别的渠道或插件重新加载。

### `synthesizeSpeech({ gameId, speaker, text, emotion?, narration? })`

用玩家选的渠道和这个人物的声音合成一句，返回 `{ url, mediaType }`，`url` 可以直接交给 `<audio>`。配音关闭、渠道是浏览器朗读（声音在浏览器里合成，宿主侧拿不到音频）、或旁白没有设声音时返回 `null`。`narration: true` 表示旁白，用旁白声音。适合做自己的播放界面、把语音挂进媒体项；只想在浏览器里播放时用 `tavernUi.speak` 更省事。

### `generateImage({ prompt, width, height, background?, quality?, references?, signal?, providerId?, modelId?, gameId?, card? })`

用配图插件给 Tavern 的生图渠道（`imageProvider`，和素材库生图是同一个）画一张图，返回 `{ data, mediaType }`（`data` 是 Uint8Array）。

`imageModels: 1` 可先查询模型列表，再通过 `providerId`、`modelId` 选定渠道；不传时沿用当前渠道。人物卡范围与模型删除后的行为见[生图接口](plugin-api-data.md)。

```js
const { data, mediaType } = await ctx.tavern.generateImage({
  prompt: '傍晃的教室，窗外有樱花', width: 1536, height: 1024,
  background: 'opaque', quality: 'medium',                 // 可省略，默认 auto
  references: [{ data: pngBytes, mediaType: 'image/png' }] // 可省略；PNG/JPEG/WebP，每张至多 8 MiB
})
```

- 参考图至多 4 张，且不超过渠道自己的上限。`background` 可选 `auto`、`transparent`、`opaque`。`quality` 可选 `auto`、`low`、`medium`、`high`、`xhigh`、`max`，实际支持的档位取决于渠道和模型。
- 与素材库生图共用「同时至多四张」的限制；不重试、不缓存，一次调用就是一次请求。
- 出错时错误带 `code`：`NOT_CONFIGURED`（没有配图插件或渠道没配好）、`UNSUPPORTED_CHANNEL`（参考图超出渠道上限）、`INVALID_ARGUMENT`、`BUSY`、`GENERATION_FAILED`。`mayHaveCharged === true` 表示请求已发出、可能已经计费，是否重试由你决定。
