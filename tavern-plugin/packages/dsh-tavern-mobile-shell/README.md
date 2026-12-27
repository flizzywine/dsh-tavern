# Mobile Shell 独立入口

宽度不超过 720px、主指针为触控的顶层酒馆首页默认进入独立页。深链接、嵌入页和桌面端保留完整界面。也可以用已登录的酒馆站点直接访问以下路径并收藏。

```text
/api/dsh-tavern/client-assets/mobile/index.html
```

独立页只加载本目录构建出的 HTML、JS 和 CSS，不需要先运行 DSH 客户端。工作台可切回完整界面，当前标签页会记住这一选择。要重新进入移动页，可在「全局设置 → 显示与交互 → 移动界面」选择「切换」。切换会重新加载，先保存未发送的文字。旧查询参数 `?tavernShell=mobile` 仍是上一版嵌入式兼容入口。

## 运行边界

- 独立页面复用同源登录。静态文件不含账户或存档数据。登录过期后从原分享入口重新认证。不要在地址中附带密钥。
- 使用酒馆 HTTP 接口加载会话、人物卡、正文和本轮工具。开局按默认开场创建工作区会话，绑定剧本的卡片使用剧本模式。
- 直接通过 DSH 服务端的 `/api/remote.mux` 订阅 `session/follow`。只显示文本块，缺帧后从快照恢复。可见时每五秒条件读取，核对后台结算。写请求不自动重放。上次打开的会话保存在当前标签页，草稿仅在内存中。
- 脚本卡需要默认启用的服务端卡片运行器。手动设置 `DSH_TAVERN_SERVER_SCRIPTS=0` 后，依赖脚本的会话可能一直等待完整界面。互动 HTML、舞台、媒体附件、舞台素材包、调试 Agent 和依赖桌面宿主的插件操作仍需使用完整界面。

## 会话与工作台

- 桌面、手机浏览器与 APK 共用 `src/ui/directory/SessionDirectory.tsx` 和同一份适配器契约。手机从左缘右滑或点左上角打开目录，改卡和插件任务经确认交给完整界面。
- 左侧按人物卡分组，支持收藏、重命名、消息预览、搜索、归档、恢复和批量管理。分组排序、归档并发控制和删除流程复用桌面代码。归档状态从工作区读取，删除先检查、再归档，最后移除存档。
- 选中游玩会话后，基础工作台有 13 个入口，包括本局设置、酒馆状态、预设、人设管理、剧本库、Guide 库、Skill 库、改卡记忆、正则库、世界书库、人物卡库、全局设置和插件管理。没有会话时可先进入人物卡库、全局设置或插件管理。
- 资源页面统一由 `modules/library-registry.js` 注册。桌面端挂载侧栏，独立页通过 `mobile-workbenches.js` 提供 RPC、会话状态和页面栈。页面隐藏时保留组件实例。
- 从仓库内的五份内置插件前端构建独立包。记忆簿、侧边导演、剧情罗盘、叙事阻尼器、命运之骰仅在服务端已启用并加载时显示。独立页不执行外部插件脚本。支持插件面板、设置、状态读取和手动任务，正文挂件、子代理轨迹和桌面输入区扩展仍需完整界面。
- 修改内置插件后先重建对应的插件前端，再构建移动页面。使用 `--mobile-shell --mobile-panels` 在隔离运行环境中安装并启用五个插件，验证面板、插件设置保存、嵌套返回和存档管理。测试会删除它自己创建的隔离存档。

## 构建

依赖同级组件库已构建的 `kit/dist`。运行 `npm run build:client` 生成 `tavern-plugin/lib/client-assets/mobile/`，用 `npm run check:client` 校验。服务端静态资源白名单和 CDN 清单均需保留这三个文件。

## 回归验证

在仓库根目录执行以下命令。端到端场景使用隔离数据和固定回复模型。运行环境与侧栏需匹配，版本选择参考 `config/dsh-compatibility.json`。非默认安装位置请设置 `TAVERN_E2E_RUNTIME`、`DSH_BOOT_MODULE` 和 `TAVERN_E2E_SIDEBAR`。验证旧移动插件共存时，将构建好的 `dsh-web-mobile` 放进隔离运行环境的 `lib/node_modules`，用 `TAVERN_E2E_MOBILE` 指向该副本，并确认 server.log 没有跳过这个插件。

```sh
npm run build:client
TAVERN_BROWSER_TESTS=1 node bin/test-tavern.mjs tests/mobile-shell-browser.test.mjs tests/mobile-shell-standalone.test.mjs
node tests/e2e/gameplay.mjs --mobile-shell
```

切换默认入口之前，还需验证 Pocket 分享鉴权与重连、正式 Android 容器的返回和文件桥、iOS 键盘，以及互动卡片和插件的完整游玩流程。保留回退入口。
