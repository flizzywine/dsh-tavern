# SillyTavern / TavernHelper 兼容层架构地图

本文档说明 DSH Tavern 中 SillyTavern 与 TavernHelper 兼容能力的分层边界、核心数据流和常见改动入口，便于维护与排查。

---

## 一、三层边界划分

DSH Tavern 的运行时逻辑分为三个明确层次：

1. **DSH 原生宿主层**（`tavern-plugin/lib/domain/*`、`tavern-plugin/src/client/features/*`、`tavern-plugin/src/client/modules/*`）
   - 负责会话、消息楼层、人物卡库、世界书、舞台、提示词管线与持久化存储。
   - **原则**：ST 兼容层不得破坏或劫持 `/api/dsh-tavern/*` 原生路由与 DSH 扩展字段（如 `extensions.dsh_tavern`）。

2. **TavernHelper（JS-Slash-Runner / MVU）宿主运行时层**
   - **服务端**：`tavern-plugin/lib/domain/tavern-script-host-adapter.js`、`tavern-plugin/lib/domain/tavern-helper-context.js`、`tavern-plugin/lib/domain/tavern-compatibility-diagnostics.js`、`tavern-plugin/lib/domain/script-card-update.js`
   - **客户端**：`tavern-plugin/src/client/runtime/helper-*.js`、`tavern-plugin/src/client/runtime/frame-document.js`、`tavern-plugin/src/client/legacy-composer.js`、`tavern-plugin/src/client/helper-model.js`、`tavern-plugin/src/client/modules/script-card-update.js`
   - 负责人物卡脚本 iframe 生命周期、MVU 结算事务、变量/消息/世界书 RPC 同步、以及卡内脚本自更新确认弹窗。

3. **SillyTavern 原生协议兼容层（`st-compat/*`）**
   - **服务端虚拟后端**（`tavern-plugin/lib/st-compat/*`）：
     - `http-gateway.js`：总网关（50 条废弃 308 别名、70 条专有后端 501 结构化提示、路由前缀注册）
     - `characters-handler.js`：`/api/characters/*`（含 `merge-attributes` 深度合并、增删改查、复制/导出/封面）
     - `worldinfo-handler.js`：`/api/worldinfo/*`（世界书读写删导入导出与会话快照同步）
     - `chats-handler.js`：`/api/chats/*` 与 `/api/groups/*`
     - `media-files-handler.js`：静态读取与 `/api/{images,image-metadata,files,backgrounds,avatars,sprites,assets}/*`
     - `proxy-completions-handler.js`：`/proxy/*`、`/api/backends/chat-completions/*`、`/api/tokenizers/*`、`/api/users/*`、`/api/settings/*`、`/api/presets/*`、`/api/secrets/*`、`/api/extensions/*` 等
     - `outbound-url.js`：外发请求安全校验与手动重定向控制（协议/凭据校验、云元数据 `169.254.0.0/16` 与 IPv6 链路本地强制拦截、Clash/TUN Fake-IP 兼容、分层回环/私网策略与逐跳重定向校验）
     - `storage.js`：`st-compat` 独立持久化目录与请求解析/路径安全工具
   - **客户端兼容模块**（`tavern-plugin/src/client/st-compat/*`）：
     - `index.js`：客户端统一装配门面（暴露 `window.__dshStCompat`、`window.__dshStVirtualDomBridge` 与 `installStCompatClientHttpLayer`）
     - `tavern-events.js`：唯一规范 `ST_TAVERN_EVENTS` 事件名常量表（被 `helper-bootstrap.js`、`frame-document.js`、`context-registry.js`、`helper-compat-api.js` 共同复用）
     - `http-interceptor.js`：主窗口同源 ST HTTP 请求拦截器（注入 `X-DSH-Tavern-Session-Id` 并触发卡片刷新回调）
     - `context-registry.js`：补齐 `SillyTavern.getContext()`（宏、SlashCommand 类族、Tokenizers、accountStorage、角色懒序列化 `json_data` 等）
     - `slash-commands.js`：ST Slash 管道引擎（`|`、`{{pipe}}`、`{{var::}}`、内置与自定义命令分发）
     - `esm-shim.js`：ST 内部 ESM 模块（`/script.js`、`/scripts/*.js`）静态/动态 import 重写与虚拟命名空间
     - `virtual-dom-host.js` & `virtual-dom-specs.js`：宿主侧虚拟 ST DOM 骨架（`#chat`、`#send_but`、`#mes_stop`、`#extensionsMenu`、角色表单镜像与坐标锚点）

> 注：`lib/domain/sillytavern-migration-helper.js`（离线迁移导出器）与 `lib/domain/sillytavern-compatibility.js`（提示词模板兼容编排）属于独立业务子域，不属于 `st-compat` 运行时协议层。

---

## 二、三条核心运行链路

### 1. HTTP 请求链路（主窗口 `fetch` -> 服务端虚拟后端）
```text
脚本/扩展 fetch(url)
  └─> [外层] modules/script-card-update.js
        ├─ 当前卡整卡替换流（/api/characters/edit 当前卡提交、当前卡世界书暂存、备份副本）-> 玩家确认弹窗 -> RPC replaceScriptCard
        └─ 其余全部放行（/csrf-token、/api/settings/get、独立 /api/worldinfo/*、非当前卡 /api/characters/*、/api/characters/merge-attributes 等）
              └─> [底层] st-compat/http-interceptor.js（注入 X-DSH-Tavern-Session-Id，写操作成功后触发 onCardMutated）
                    └─> lib/http/routes.js -> lib/st-compat/http-gateway.js
                          ├─ 废弃别名 -> 308 重定向
                          ├─ characters / worldinfo / chats / media-files / proxy-completions
                          └─ 未实现 / 专有外部后端 -> 结构化 JSON 501
```
- 两层拦截器通过 `st-compat/index.js` 的 `installStCompatClientHttpLayer` 按固定顺序统一装配和卸载。
- 卡片 iframe 内部另有 `frame-document.js`（诊断日志）与 `helper-model.js`（`/chat/completions` 转本局后台模型）。

### 2. 上下文与事件链路（`window.SillyTavern` / `window.TavernHelper` / `tavern_events`）
```text
st-compat/tavern-events.js (ST_TAVERN_EVENTS 唯一常量源)
  ├─> helper-host.js -> helper-bootstrap.js（脚本 iframe 初始化 window.tavern_events）
  │     ├─> helper-facade.js（基础门面） -> st-compat/context-registry.js（补齐完整 ST Context）
  │     └─> helper-compat-api.js -> st-compat/slash-commands.js（Slash 管道引擎）
  └─> frame-document.js（消息楼层 iframe 初始化 window.tavern_events）
```
- 模块加载阶段由 `helper-loader.js` 调用 `st-compat/esm-shim.js`，将 `/script.js`、`/scripts/*.js` 重写为指向 `window.SillyTavern.getContext()` 的实时虚拟模块。

### 3. 虚拟 DOM 与输入桥链路（`virtual-dom-host.js` <-> `legacy-composer.js` <-> `helper-host.js`）
- `main.js` 启动时通过 `registerStCompatHostBridge` 将虚拟 DOM 能力挂载到 `window.__dshStCompat.virtualDom`（同时保留 `window.__dshStVirtualDomBridge` 兼容别名）。
- 信任模式脚本通过 `helper-host.js` 的 `installTavernTrustedHostFacade` 接入虚拟 DOM 宿主（引用计数管理生命周期）。
- `legacy-composer.js` 通过 `resolveSendButton` 显式复用虚拟 DOM 提供的 `#send_but`，并独立维护 `#send_textarea` 的焦点归属与草稿双向同步，避免重复 ID。

### 4. LittleWhiteBox Clean-Room 接口 Mock（`window.__dshStCompat.lwb`，M1–M6）
在保留外部完整插件自动让权（检测非 Mock 哨兵对象时跳过覆盖）的前提下，提供面向卡片脚本与楼层 iframe 的轻量接口兼容层：
- **M1 · Slash 扩展命令**（`st-compat/slash-commands.js`）：`/xbgetvar`、`/xbsetvar`、`/xbaddvar`、`/xbdelvar`、`/xbmusic` 等扩展命令与嵌套路径读写。
- **M2 · 流式生成任务池**（`st-compat/lwb-streaming.js`）：`/xbgen`、`/xbgenraw` 等并发流式生成任务注册与流式回调管理。
- **M3 · 定时与按钮任务运行时**（`st-compat/lwb-tasks-runtime.js`）：`card.data.extensions["xiaobaix-tasks"]` 解析、`XBTasks` 调度、`<<taskjs>>` 执行与按钮触发任务栏接入。
- **M4 · 楼层 iframe 双向桥接**（`st-compat/lwb-iframe-bridges.js`）：宿主 `postMessage` 桥（`runCommand`、`generateRequest`、`request-context`、`worldbookRequest`、`getAvatars`、`probe` 等），并在楼层文档（`frame-document.js`）注入 `STscript`、`callGenerate`、`updateTemplateVariables`、`loadExternalPage` 与头像 CSS 变量，楼层 `<iframe>` 同时附带 `xiaobaix-iframe` 兼容类名。
- **M5 · 状态引擎与自定义宏**（`st-compat/lwb-state-macros.js`）：`LWB_Guard`（`$range`/`$step`/`$ro`/`$enum`）、`LWB_StateV2`（`<state>` / `<plot-log>`）、`LWB_StateV3`、`LWBVE`（`<varevent>`），以及 `{{xbgetvar::}}`、`{{xbgetvar_yaml::}}`、`{{xbgetvar_yaml_idx::}}`、`{{xbvardesc::}}` 宏注册，与 M1 共享 `window.__dshStCompat.lwb.state`。
- **M6 · 全局兼容门面与媒体桥接**（`st-compat/lwb-compat-stubs.js`）：`isXiaobaixEnabled`、`LittleWhiteBox`、`xbEventCenter`、`xbLog`、`xbCacheRegistry`、`xiaobaixDraw`、`xiaobaixTts` 及子应用/调试面板安全空实现。

---

## 三、常见改动速查表

| 你想改什么 | 去哪里改 |
| --- | --- |
| 新增或调整 ST HTTP 路由 / 废弃别名 | `tavern-plugin/lib/st-compat/{http-gateway,*-handler}.js` |
| 调整主窗口 `fetch` 拦截前缀或刷新回调 | `tavern-plugin/src/client/st-compat/http-interceptor.js` |
| 调整卡内脚本自更新确认弹窗流 | `tavern-plugin/src/client/modules/script-card-update.js` + `tavern-plugin/lib/domain/script-card-update.js` |
| 新增或修改 `SillyTavern.getContext()` 字段/方法 | `tavern-plugin/src/client/st-compat/context-registry.js`（宿主 RPC 能力在 `runtime/helper-facade.js`） |
| 新增或修正 `tavern_events` 事件名 | `tavern-plugin/src/client/st-compat/tavern-events.js`（唯一修改点） |
| 新增 ST 内置 Slash 命令或管道语法 | `tavern-plugin/src/client/st-compat/slash-commands.js` |
| 新增 ST 虚拟 ESM 模块路径（`/scripts/*.js`） | `tavern-plugin/src/client/st-compat/esm-shim.js` |
| 新增宿主虚拟 ST DOM 节点或锚点映射 | `tavern-plugin/src/client/st-compat/virtual-dom-specs.js` & `virtual-dom-host.js` |
| 调整客户端 `st-compat` 统一装配与桥接 | `tavern-plugin/src/client/st-compat/index.js` & `tavern-plugin/src/client/main.js` |

---

## 四、安全边界与可配置开关

`st-compat` 虚拟后端默认启用以下安全边界，并支持按需通过 `tavern-settings` 或环境变量放行特定高风险能力（云元数据 `169.254.0.0/16` 与 IPv6 链路本地 `fe80::/10` 始终拦截，不可绕过）：

| 能力 | 默认行为 | 设置项（`tavern-settings`） | 环境变量 |
| --- | --- | --- | --- |
| `/proxy/*` 本地/私网目标 | 仅允许公网地址 | `stCompatAllowLocalProxy`（默认 `false`） | `DSH_TAVERN_ST_COMPAT_ALLOW_LOCAL_PROXY=1` |
| `/api/backends/chat-completions/{status,generate}` 私网目标 | 允许公网与本机回环（`localhost` / `127.0.0.1` / `::1`），拦截局域网私网 | `stCompatAllowPrivateCompletions`（默认 `false`） | `DSH_TAVERN_ST_COMPAT_ALLOW_PRIVATE_COMPLETIONS=1` |
| `/api/assets/download` | 仅允许公网地址 | — | — |
| `/api/secrets/{view,find}` 明文读取 | 默认关闭（返回 `403`，`/api/secrets/settings` 返回 `allowKeysExposure: false`） | `stCompatAllowKeysExposure`（默认 `false`） | `DSH_TAVERN_ST_COMPAT_ALLOW_KEYS_EXPOSURE=1` |

---

## 五、人物卡并发写入契约

- **统一加锁顺序**：人物卡编辑器只允许按「规范路径队列 → 人物卡所有者锁」进入临界区。`updateCard()` 在路径队列内获取卡锁，并在锁内重读工作区、复核 `meta.id`；等待期间被删除、替换或换了身份的卡拒绝写入并保留 `CARD_CHANGED` / `REVISION_CONFLICT` 等显式错误。
- **共享编辑事务**：`updateCard.withExclusiveEdit(cardPath, work)` 把读取、计算和保存放在同一个事务中，回调收到锁内最新的工作区和已持有路径队列/卡锁的保存函数。`merge-attributes`、`edit`、`edit-attribute`、`rename` 等兼容人物卡写入路由复用这一事务，不再以 `lockHeld` 绕过加锁。失败会释放路径队列和卡锁，后续编辑可以继续。
- **扩展设置最小补丁**：`SillyTavern.getContext().saveCharacter()` / `saveCharacterDebounced()` 仍提交完整人物卡；`writeExtensionField()` / `writeExtensionFieldBulk()` 只提交实际改动的 `data.extensions` 字段，不重发缓存中的旧正文。待提交字段按卡与聊天身份隔离，并在 250 ms 防抖期间合并；请求成功不会清掉保存期间产生的新修改，失败不刷新成功基线。
- **服务端合并语义**：扩展字段仍经 `/api/characters/merge-attributes` 深度合并；普通对象递归合并、数组整体替换、`__@@UNSET@@__` 删除、原型污染键过滤，以及 `dsh_tavern` 保护均保持不变。会话快照同步继续遵守聊天自身的修订号并发检查，并跳过已经分叉的快照。
- **部分提交和回读**：人物卡保存后，快照 CAS 返回版本冲突时仍以 `snapshotSynced: false` 确认资料库保存。若第二次写入抛错，回读吻合本次快照和修订号时确认提交，回读仍为原快照时在卡锁内撤销本次资料库写入。读不到快照或状态已超出本次写入时返回 `CARD_SNAPSHOT_COMMIT_UNCONFIRMED`。资料库已经被其他写入修改或无法确认撤销时，返回 `CROSS_STORAGE_COMPENSATION_FAILED`。收到这两种错误后重新打开人物卡及当前对话，核对实际内容。
- **验证入口**：`tests/st-card-edit-lock.test.mjs` 使用真实临时目录、`createCardStorage`、`createCardEditor`、HTTP 网关与 Helper 门面，覆盖两个临界区先后顺序、重复并发、失败恢复、身份变化、`REVISION_CONFLICT`、正文与设置同时保存及分叉快照；`tests/st-compat-integration.test.mjs` 覆盖保存期间的新扩展修改和跨卡/跨聊天隔离。

---

## 六、兼容世界书宿主快照与合并

- **读取回执**：`SillyTavern.getContext().loadWorldInfo()` 由宿主返回最新兼容文档及一次性读取快照，包含 `chatId`、`lifecycleRevision`、逻辑名称、`resourceKey`/`source`、当前聊天绑定身份 `binding`、内容摘要 `version` 与基线条目。快照只作为 RPC/WeakMap 回执存在于运行期，不写入世界书文件或 Chat schema；同名索引不能给旧文档借用新基线。
- **目标解析**：宿主从 `sessionId`、当前聊天和人物卡绑定自行解析世界书资源；多书绑定时用单本书名定位实际来源，不接收客户端路径。同名无法唯一确定、绑定/重绑/解绑、聊天切换或 `lifecycleRevision` 变化时拒绝旧快照。
- **资源级三路合并**：`saveWorldInfo()` 在对应世界书资源的现有串行队列内重读宿主最新原始文档，再按字段与 UID 合并基线、最新值和提交值：只应用调用者确实修改的字段；其他写入者的新增、删除和修改会保留；同一字段不同值的并发修改返回明确冲突；任何冲突都会在写盘前整体拒绝。无实际变化时成功返回但不重复写盘。
- **未知字段与格式**：以宿主最新文档为底稿，递归合并对象并保留未识别的顶层字段、条目字段与 `extensions`；数组仍按整体替换处理。`modern()`/`legacy()` 条目投影中正式字段优先于 `extra` 中的旧别名，避免位置、正文等被反向覆盖。
- **UID 边界**：宿主原生 `saveWorldInfo()` 支持增删合法 UID。本地兼容库比较读取基线，并通过 TavernHelper 条目 API 增删 UID。宿主 stale/拒绝、通信或写盘失败均抛错且不刷新成功基线，成功回执也不会覆盖保存期间产生的较新本地修改。
- **验证入口**：`tests/helper-native-worldinfo.test.mjs`、`tests/helper-worldbook-api.test.mjs` 与 `tests/fixtures/helper-worldbook-host.mjs` 使用真实临时文件、真实 `createWorldBookLibrary`/`createTavernScriptHostAdapter` 与两个独立 Helper 实例，覆盖不同 UID 并行合并、同 UID 冲突/幂等、其他写入者增删、聊天/生命周期/绑定变化、未知字段、重复保存无额外写盘、失败恢复和异步保存期间继续编辑。

---

## 七、兼容设置跨存储保存

有宿主会话的兼容设置保存和快照恢复会先写入 Profile 插件设置，再发布兼容设置文件。第二次写入发布前失败时，Profile 在自己的写锁内核对本次写入、撤销并回读验证。兼容文件已发布时保留两次写入，即使写入后的观察器报错。没有宿主会话的兼容设置仍可按旧协议直接替换。

## 八、正式建局与任务生命周期

- **宿主确认创建**：只有 `conversationInitialization.start()` 真正发布一个可游玩的新聊天、完成开场处理后，才向脚本主机登记一次创建信号。打开已有聊天、重复调用建局入口、草稿导入、人物卡工作台、开场预览和切换开场白均不登记。信号只保存在主机运行期内存中，按 `sessionId + chatId + eventId` 标识，不新增 Chat 持久字段。
- **执行权领取**：宿主创建事件复用脚本工作队列的所有权、lease、回执和幂等协议；运行器未就绪、页面未取得执行权或队列正忙时保留待发状态，已领取但未开始的事件可以重新领取，已开始执行的事件不会因超时或重建而重复运行脚本。聊天替换会取消未开始的旧事件，聊天变化会清理过期信号；刷新不会重新消费已完成的创建事件。
- **事件顺序**：脚本执行器取得所有权并等沙箱订阅就绪后先发出 `CHAT_CHANGED(chatId)`；只有其成功后才提交无参数 `CHAT_CREATED()`。首屏投影失败后重开、首次 `CHAT_CHANGED` 失败后重试均保留创建资格。MVU 强制重试只重发 `CHAT_CHANGED` 的官方重置序列，不再触发创建任务。
- **互斥触发矩阵**：`initialization` / `init` / `character_init` / `chat_created` 只在 `CHAT_CREATED` 执行；`chat_changed` / `chat_id_changed` 只在 `CHAT_CHANGED` 执行；`after_ai` / `before_user` / `any_message` 只由对应楼层事件触发。安装和 companion-ready 不再自动执行创建任务。
- **去重与取消**：一次沙箱/聊天访问代次内，每个任务最多启动一次；同一聊天普通重复 `CHAT_CHANGED`（包括 MVU 重试）不清空实例或重复启动，`CHAT_CREATED` 也不重置刚启动的切换任务。真正切换聊天会取消旧活动实例、计时器、监听器并清理已触发记录；切回保留期内的已有聊天时，执行器等待在途工作完成后重新宣布 `CHAT_CHANGED(chatId)`。重试沿用同一访问标识，恢复一次切换任务和楼层监听器。旧异步流程恢复后会检查代次/中止信号，且旧实例的收尾不会删除新实例的运行标记。
- **纯任务卡**：脚本运行器、服务端视图投影与 `hasScripts`/`requiresBrowser` 都把启用的 `xiaobaix-tasks` 视为需要 Helper 沙箱的条件；即使没有普通 Helper 脚本或官方 MVU，也由合成任务宿主脚本加载任务运行时。viewer 模式仍不启动创建或切换任务。
- **RUBY 兼容性**：RUBY 卡以 `chat_changed` 任务在任务体内注册 `addFloorListener`，并在第 3/5 条 AI 回复启动分析。刷新后以新的 Helper 激活、或切走再切回仍在保留期内的聊天时，会重跑一次切换任务来恢复监听器，但不重跑创建任务；`addFloorListener` 回调的 `currentFloor` 保持原生 0-based，流式任务完成仍发送 `xiaobaix_streaming_completed`。
- **验证入口**：`tests/st-compat-chat-creation-lifecycle.test.mjs` 从真实新局初始化登记走到脚本工作队列、执行器所有权和任务计数；`tests/st-compat-lwb-tasks.test.mjs` 覆盖触发矩阵、重复 `CHAT_CHANGED`、真实切换聊天与异步监听器；`tests/session-view-projection.test.mjs` 覆盖没有普通 Helper 脚本时的纯任务卡启用。
