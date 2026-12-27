# Mobile Shell 独立入口

在触屏端的「全局设置 → 显示与交互 → 移动界面」选择「试用」。也可以用已登录的酒馆站点直接访问以下路径并收藏。

```text
/api/dsh-tavern/client-assets/mobile/index.html
```

独立页只加载本目录构建出的 HTML、JS 和 CSS，不需要先运行 DSH 客户端。工作台可切回完整界面。切换会重新加载，先保存未发送的文字。旧查询参数 `?tavernShell=mobile` 仍是上一版嵌入式兼容入口。

## 运行边界

- 独立页面复用同源登录。静态文件不含账户或存档数据。登录过期后从原分享入口重新认证。不要在地址中附带密钥。
- 使用酒馆 HTTP 接口加载会话、人物卡、正文和本轮工具。开局按默认开场创建工作区会话。全局设置支持新开局默认称呼，本局设置支持当前玩家称呼。
- 直接通过 DSH 服务端的 `/api/remote.mux` 订阅 `session/follow`。只显示文本块，缺帧后从快照恢复。可见时每五秒条件读取，核对后台结算。写请求不自动重放。上次打开的会话保存在当前标签页，草稿仅在内存中。
- 脚本卡需要默认启用的服务端卡片运行器。手动设置 `DSH_TAVERN_SERVER_SCRIPTS=0` 后，依赖脚本的会话可能一直等待完整界面。互动 HTML、舞台、媒体附件、完整插件和其余设置仍需使用完整界面。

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
