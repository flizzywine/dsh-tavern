# Mobile Shell 试用

已登录的触屏端在「全局设置 → 显示与交互 → 移动界面」选择「试用」，或在原地址加查询参数 `tavernShell=mobile`。工作台可切回完整界面。切换会重新加载，先保存未发送的文字。默认入口、后端协议和存档格式保持原样。

## 两种运行方式

- **现有客户端内试用**。由宿主提供登录、会话绑定、流式消息和已注册的工作台页面。移动界面有自己的导航、正文和输入区。完整 DSH 客户端仍然加载。试用入口没有停用旧移动插件。
- **独立静态页面**。在仓库根目录执行 `node tavern-plugin/packages/dsh-tavern-mobile-shell/build.mjs`。产物在 `output/mobile-shell/`，依赖同级组件库已经构建的 `kit/dist`。三个文件需由已认证的同源站点一起提供，沿用 `/api/dsh-tavern/`，不能双击文件直接游玩。测试只拦截静态资源，未给正式服务增加路由。独立页支持已开局会话、称呼、正文与本轮工具，前台每五秒条件读取一次。未接入宿主的逐字流、其余工作台或独立登录。

两者共用 `src/ui/mobile/`。会话切换保留内存草稿，写请求失败后先核对记录，避免自动重发。互动 HTML 分段保留文字并提示回完整界面。舞台、常驻状态栏、文件媒体和插件完整流程仍请使用完整界面。

## 回归验证

在仓库根目录执行以下命令。端到端场景使用隔离数据和固定回复模型。运行环境与侧栏需匹配，版本选择参考 `config/dsh-compatibility.json`。非默认安装位置请设置 `TAVERN_E2E_RUNTIME`、`DSH_BOOT_MODULE` 和 `TAVERN_E2E_SIDEBAR`。验证旧移动插件共存时，将构建好的 `dsh-web-mobile` 放进隔离运行环境的 `lib/node_modules`，用 `TAVERN_E2E_MOBILE` 指向该副本，并确认 server.log 没有跳过这个插件。

```sh
npm run build:client
TAVERN_BROWSER_TESTS=1 node bin/test-tavern.mjs tests/mobile-shell-browser.test.mjs tests/mobile-shell-standalone.test.mjs
node tests/e2e/gameplay.mjs --mobile-shell
```

切换默认入口之前，还需验证 Pocket 分享鉴权与重连、正式 Android 容器的返回和文件桥、iOS 键盘，以及互动卡片和插件的完整游玩流程。保留回退入口。
