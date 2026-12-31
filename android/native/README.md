# 原生 bionic 原型（方案 ③）

目标：APK 不再内置 Ubuntu + proot，直接用 Termux 编译好的 Android 原生 Node 跑酒馆 DSH。
本目录可复现两样东西：命令行验证（推到 `/data/local/tmp` 跑）和**可安装的 APK 外壳**。

## APK（2026-11-22，x86_64 模拟器 Android 16 / API 36）

`node android/native/apk-smoke.mjs` 从卸载开始全流程通过，验收直接操作 APK 里的 WebView（远程调试），页面零报错：

| 项 | 本原型 | 现有 DSHA 改版 APK |
| --- | --- | --- |
| APK 体积（arm64 + x86_64 两套 Node） | **412 MB** | 686 MB（仅 arm64） |
| 安装 | 4.1 s | — |
| 首次启动（解压 1.3 GB + 起服务） | **18.4 s** | 需先解出 Ubuntu rootfs 再装酒馆 |
| 之后的冷启动 | 5.8 s | — |
| 设备占用 | 1.7 GB | — |
| 内存 | DSH 主进程 464 MB；两个子进程 202 / 127 MB | — |
| 开局 / 发一轮 / 刷新 / 强停重开后存档仍在 | 通过 | — |
| 以应用身份请求 `https://api.deepseek.com/` | 证书校验通过（401，未带 key） | — |

结构（`build-apk.sh`，不用 Gradle：javac + d8 + aapt2 + zipalign + apksigner）：

- `lib/<abi>/libnode.so` 等：`pack-jnilibs.py` 把 Termux 的 node 改名放进 jniLibs（数据目录禁止 execve），
  带版本号的依赖改名为 `libt*.so`（避开系统同名的 libssl/libcrypto/libicuuc），同步改 DT_NEEDED、SONAME、
  符号版本表里的文件名，RUNPATH 改 `$ORIGIN`。Termux 的 aarch64 产物 LOAD 段按 16 KB 对齐，静态上满足 16 KB 页设备。
- `assets/payload.bin`：DSH 运行时 + tavern profile + 源码（gzip tar，STORED 存放以便 `openFd`），首次启动由 Java 解到 `files/t`。
- `TavernService`：前台服务（specialUse），清空环境后用 `--use-bundled-ca --expose-internals --require preload.cjs` 拉起 DSH。
- `MainActivity`：状态页 + 全屏 WebView，支持文件选择、外链交给浏览器、返回键退到后台不停服务。键盘使用 `adjustResize`，原样传递系统 Insets。[WebView 139 起](https://chromium.googlesource.com/chromium/src/+/main/android_webview/docs/insets.md)由内核调整 `visualViewport`，旧版或无法识别版本时，WebView 底边距取导航栏和键盘高度的较大值。

APK 阶段新发现并处理的：

| 问题 | 处理 |
| --- | --- |
| Termux 的 node 读 Termux 路径下的 CA 文件，APK 里没有 → **所有 HTTPS 校验失败**（真实模型调用必挂；命令行验证用固定输出模型没暴露） | `--use-bundled-ca`，并在 `NODE_OPTIONS` 里给继承环境的子进程也加上 |
| PackageManager 只解出 `lib*.so`；Termux 库名带版本号 | `pack-jnilibs.py` 改名并改写引用 |
| 命令行版安装不带手机布局（安装器只在 host=android 时选 `dsh-web-mobile`） | `stage-payload.sh` 用仓库里已打补丁的 `dsh-web-mobile@3.1.0` 补进 profile |
| Playwright 按 `ps -A \| grep <pid>` 反查 WebView 包名，会取到父进程号相同的 `libnode.so` | 验收脚本按 pid 选 WebView |

```sh
# 准备好 src 与 dsh-home（见下方「用法」1–2 步）后：
bash android/native/build-apk.sh output/native-proto/src output/native-proto/fakehome/.dsh-tavern
# 只改了 Java/清单：REUSE_PAYLOAD=1 跳过载荷组装
node android/native/apk-smoke.mjs            # 卸载 → 安装 → 验收；报告在 output/native-proto/apk-smoke/
```

**发布前必须解决**：

- ~~程序与数据没分开~~（v2 已解决）：换 APK 后只替换程序文件（`src/`、`usr/`、`home/.dsh-tavern/runtime/`、
  `profiles/tavern/` 下除 `cordis.patch.yml` 以外的内容），其余用户数据只在缺失时播种。模型与服务商设置在
  `profiles/tavern/cordis.patch.yml`，按用户数据保留。`apk-upgrade-smoke.mjs` 验证：旧版玩一局并改动凭据、模型设置、
  自定义文件 → 覆盖安装新版 → 改动全部保留、旧程序文件被清掉、旧对局能接着玩。
  代价：`cordis.patch.yml` 里安装器管理的条目（侧栏页签、内置插件路径）在升级时不会更新。
- ~~数据目录写死~~（v2 已解决）：打包时记录含设备路径的文件（`.payload-root-files`），实际目录不同时启动前改写。
  多用户 / 工作资料环境未实测。
- 应用内更新：v2 起由 `DSH_TAVERN_UPDATE_CHANNEL=apk` 关闭（检查更新照常，开始更新提示返回启动页更新）。
- 系统代理：v2 起由 Java 读 `ConnectivityManager.getDefaultProxy()` 传入 `HTTP(S)_PROXY`；`settings get` 的传参错误已在
  `proxy-environment.mjs` 修复（应用进程能否执行 `settings` 因机型而异）。
- 调试签名、`android:debuggable="true"`、包名 `io.github.flizzywine.dshtavern.bionic` 都是原型用的。
- **arm64 真机**：用户实测能安装、开局、生成（2026-11-22）；其他功能未测。

## 启动页、后台保活、图片处理、两档更新（v3）

- **启动页**：状态（运行时长、内存、自动重启次数）、进入酒馆 / 重启 / 停止、检查更新、局域网访问开关（默认关闭；开启后
  DSH 仍固定监听 `127.0.0.1:3081` 并通过 `--trusted-host` 信任探测到的私有局域网/热点/VPN IPv4，由 `LanProxy` 在同端口透明转发，
  排除蜂窝网卡与公网 IP，展示带令牌链接并支持复制/分享/刷新地址）、后台运行设置、查看与分享日志、
  退出。默认服务就绪后直接进酒馆，在酒馆根页按返回键回到启动页；可关掉「打开应用后直接进入酒馆」。
  页底「高级」默认折叠，每次打开都收起：
  - 「救援存档」：不用启动酒馆，先只读调用 `tavern-plugin/lib/rescue-export.mjs --list` 扫描可导出目录，弹出与酒馆「导出」页一致的
    分组/板块/逐项勾选界面（含「全部 / 设定与写法 / 清空」快捷选择与「含对话配图」开关，默认不带配图）。确认后停服并按选区
    逐项流式写盘生成标准 `.dshtransfer`（同包带世界书/预设时不重复嵌入对话快照、已压缩条目直存、单包超限时直接提示分批导出；
    局部损坏项跳过并记告警）。Node 或源码损坏导致脚本跑不起来时，自动兜底用 Java 把 `files/t` 下所有非程序文件（`!isProgram`，
    跳过 `quarantine`、`tmp` 和静态缓存）流式打成原始数据 `.zip`（含本机配置，弹窗提示妥善保管）。完成后通过系统
    `ACTION_CREATE_DOCUMENT` 让用户选位置流式保存，保存完成、关闭或丢弃后自动清理 `cache/rescue/` 释放空间；
    完整日志写进 `files/logs/rescue.log`（随「分享日志」一并带出），服务自动恢复导出前状态。
  - 「DSH 运行环境」：按多槽位（`files/t/runtimes/<version>/`，通过 `home/.dsh-tavern/runtime` 软链接激活）管理内置与按需下载的
    DSH 运行时。列表读取 `android/native/runtimes.json`（GitHub raw → jsDelivr，测试源可用 `extra-env` 的 `DSH_NATIVE_RUNTIME_FEED`
    覆盖），离线时仅显示本机已下载槽位。下载包采用 `.tar.gz`（由 `pack-runtime.sh` 预裁剪并打好 bionic 替身、同版本 `@img/sharp-wasm32`
    与对应版本线的 `hostLinePackages` 离线缓存），由 Java 边下边算 SHA-256 并通过 `GZIPInputStream` + `TarExtractor` 流式解压。
    切换时按槽位原子换入/换出 `profiles/tavern` 依赖（保留 `cordis.patch.yml`）并原地离线重连 5 个 `@deepseek-ai/*` 宿主软链接，
    已下载版本之间可完全离线切回；启动失败（3 分钟超时或退出）自动回滚到原运行时，完整日志记入 `files/logs/runtime-switch.log`。
    覆盖安装新版 APK 时只更新新版自带槽位，若用户此前选择的非默认运行时仍兼容新源码与新 Node 则继续保持，否则自动切回内置版本。
  - 「修复酒馆」（取代原来的「重置程序文件」）：停服 → 清掉 `src.next`、`update-backup`、`pnpm-store` →
    数据体检（`DataRepair.java`，跳过程序文件、`node_modules`、`backups`）→ 重新解出程序文件 → 启动并等就绪（最多 3 分钟）。
    体检只移动不删除，原文件按原路径放进 `files/t/quarantine/<时间>/`：JSON/YAML 为空、含空字节、非 UTF-8 或 JSON 解析失败时，
    有完好的 `.bak` / `.backup` / `.prev` 就用它恢复，否则移走（安装包自带的随后补回，其余由酒馆重建）；JSONL 只有最后一行坏时
    备份后截掉该行，中间有坏行只报告；`*.tmp` 移走，`tmp-exports` 清掉。`cordis.patch.yml` 或 `.credentials.yaml` 被移走时提示重填
    API key。完成后弹窗给结果，完整报告在 `files/logs/repair.log`。
  - 「完全重置」：删除整个 `files/t`（程序文件和全部用户数据）、清掉 WebView 的 localStorage / Cookie / 缓存，再按首次启动
    重新解压；保留 `files/logs` 和启动页设置。两次警告，第二次的确认键禁用 5 秒。
- **后台保活**：前台服务 + 部分唤醒锁（可关）+ 申请电池优化白名单；Node 意外退出（Android 12+ 清理后台子进程、
  内存不足、崩溃）后 2 秒自动重启，5 分钟内超过 3 次则停下并提示；覆盖安装后由 `MY_PACKAGE_REPLACED` 拉起服务。
  服务重启后访问令牌会变，WebView 自动换新地址并清掉失效的返回历史。
- **图片处理**：sharp 没有 Android 预编译，打包时装上同版本的官方 `@img/sharp-wasm32`（`fetch-npm-packages.py`，
  校验 npm integrity），sharp 的加载器在 `android-*` 平台上会落到 wasm 版。
- **两档更新**（`shims/source-update.mjs`，用仓库现成的 `bin/download.cjs` 读运行清单、下载 `runtime.zip`）：
  1. **应用内更新**（v5 起依赖变化也走这一档）：清单里有更大的 `releaseSequence`，且 DSH 运行时（`config/cli-runtime`）没变 →
     下载到 `src.next` → 停服 → 换上（旧的留作 `src.prev`）→ 备份 profile 配置 → 跑一遍与命令行版相同的两步安装
     （`pnpm install --prod` 装根依赖 + `bin/dsh-tavern.mjs install --host cli`）→ 启动。安装用 APK 自带的 pnpm 11.24
     （`usr/lib/dsh-android/pnpm`，与打包时装 node_modules 的版本一致），已装好的包原样复用，只下载新增和变化的包。
     - 依赖指纹（`package.json` 的依赖字段、各锁文件、补丁、`config/dsh-compatibility.json`）变了时，`node_modules`
       先整份复制给新源码、profile 的 `node_modules` 也整份备份，任何一步失败都能原样换回；没变时直接搬过去。
     - 安装失败或新版本 3 分钟内起不来 → 自动回退源码与 profile；完整输出在 `files/logs/update.log`。
     - pnpm 参数：`package-import-method=copy`（不能硬链接）、`ignore-scripts`、`prefer-offline`、默认镜像 npmmirror
       （`DSH_TAVERN_NPM_REGISTRY` 可改）；pnpm 11 只读 `pnpm_config_*` 环境变量，`npm_config_*` 不生效。
       各 `.modules.yaml` 里打包机的 store 路径会先改成手机上的，否则 pnpm 会清空整个目录重装。
     - 平台：根依赖用 `--os=android --cpu=arm64 --cpu=x64 --cpu=wasm32`，sharp 只装 wasm 版。
     - 预加载补的平台差异：应用数据目录里的文件不能执行，`dsh` 之类 `#!/usr/bin/env node` 脚本改成用 libnode.so 运行，
       `pnpm` 命令映射到自带的 pnpm，`command -v node|pnpm` 探测直接放行，直接跑 DSH 的 `bin.js` 时补 `--expose-internals`。
     - 安装器在 `DSH_TAVERN_MOBILE_LAYOUT=1` 时与 Android 宿主一样装 `dsh-web-mobile`（`bin/profile-configuration.mjs`）。
  2. **整包更新**：DSH 运行时变了，或有 versionCode 更大的安装包 → 读发布信息 `dsh-tavern-native.json`（`build-apk.sh` 生成，
     随 APK 上传到 GitHub Release，默认地址 `releases/latest/download/dsh-tavern-native.json`）→ 流式下载并校验 SHA-256
     → PackageInstaller 覆盖安装。覆盖安装时，热更新过、比安装包自带的新、且依赖指纹相同的源码会保留。
     安装回调统一由 `UpdatedReceiver` 处理并持久记录；应用进程重建后恢复安装状态，安装失败保留 APK 供重试。
  源码版本记录在 `src/.native-source.json`（打包时由 `stage-payload.sh` 写入，同一份放在 `assets/payload-source.json`）。
- **离线内置**：运行需要的东西全部在 APK 里，首次启动不联网。v5 起额外内置：根依赖 `src/node_modules`（安装器自己要用，
  65 MB）、pnpm（21 MB）、预置 npm 元数据缓存 `pnpm-cache`（57 MB，打包时 `--lockfile-only` 解析得到），APK 由 416 MB 增至 444 MB。
  因此应用内更新只为新增/变化的包联网。仍需联网的：模型 API；卡片脚本从 jsDelivr 等 CDN 加载的库（经酒馆静态资源缓存，
  首次加载后离线可用）；更新本身。
- 验收：`apk-launcher-smoke.mjs`（本机起 HTTP 服务充当更新源，`make-test-release.sh` 生成清单、`runtime.zip` 与发布信息）、
  `apk-deps-update-smoke.mjs`（依赖变化的应用内更新与失败回退）。
  模拟器上全流程通过：sharp wasm 缩放 1600×1200→400×300 WebP 约 0.3 秒；`kill -9` 后约 8 秒自动重启；退到后台 + 强制 Doze
  30 秒服务仍在；依赖没变的源码更新约 50 秒（含重启；v5 起也会跑一遍安装器）；插件新增依赖时应用内更新 37 秒（含重启；有预置元数据缓存时只下载 14 个包，没有时 59 个），新依赖可解析，
  存档与手机布局保留；依赖装不上（404）时 15 秒内回退到原版本、服务照常；更换 DSH 运行时提示新安装包，下载校验后覆盖安装，
  热更新过的源码与存档都保留。单测：`tests/android-native-source-update.test.mjs`（指纹、运行时指纹、换源码/备份/回退/清理）。

已知限制：

- 依赖有变化的更新期间要额外占用约一份 node_modules 的空间（复制 + 备份，约 450 MB），完成后清掉。
- 新版安装包检查（v7 起）：启动页打开时由 Java 直接读发布信息，不依赖 Node。依次读 main 上的
  `android/native/latest.json`（GitHub raw → jsDelivr），都读不到再读 `releases/latest/download/dsh-tavern-native.json`
  （1.0.0-beta.1 只认这个地址，新酒馆 Release 仍要带上它）。6 小时内复用上次结果，手动「检查更新」不受限；失败只记日志。
  有新版时：在启动页弹窗（下载安装 / 浏览器下载 / 跳过此版本），已进酒馆时通知栏显示「有新版安装包」，点通知回启动页弹窗。
  `signer`（发布证书 SHA-256）与本机签名不同时不提示；当前版本低于 `minVersionCode` 时弹窗不能跳过。
  发布顺序：先上传 APK、`.sha256` 与 `dsh-tavern-native.json` 并核对字节数和 SHA-256，最后才把 `build-apk.sh` 生成的同一份内容
  提交为 `android/native/latest.json`，避免先提示后 404。测试源仍用 extra-env 的 `DSH_NATIVE_APK_FEED`（覆盖全部地址）。
- 打包时源码的 `releaseSequence` 取仓库里 `dsh-tavern-runtime.json` 的值，只有 CI 发布了更大的序号才会提示更新。
- 预检查只能从清单比对锁文件与补丁；只改了 `package.json` 时显示「依赖可能有变化」，下载后才最终判定。
- 模拟器上的发现：强制 Doze 后 `uiautomator` 有时看不到应用窗口；启动页曾因每 0.5 秒无条件刷新文字而一直不空闲，已改为只在变化时更新。

## 启动页、图标与正式 Beta（v6 起）

- **外观**：启动页配色、圆角、分段按钮、列表行取自酒馆本体（米白底 `#faf9f5`、米色槽 `#f3eae2`、强调色 `#c27d5d`）。
  应用名「DSH Tavern Beta」；启动器图标由 `make-icons.py` 从 `docs/assets/brand/dsh-tavern-app-icon-512.png` 生成
  （自适应图标，背景取图标自身的米色），通知栏小图标是图标线稿。
- **状态栏**：主题设为浅色状态栏（深色图标）；进入酒馆后每 1.5 秒取页面顶部的实际背景色，状态栏底色与图标深浅跟着变，
  酒馆切到深色主题也看得清。
- **预置 CDN 资源**：`seed-static-cache.mjs` 在打包时用酒馆自己的静态资源缓存下载卡片 iframe 每次都加载的 SillyTavern 兼容样式表
  （20 个，约 380 KB，列表从 `client.js` 的 `SILLYTAVERN_CSS_COMPAT` 读），写进用户数据的缓存目录，首次打开卡片不联网。
  本机 15 份历史缓存的统计里，只有这 20 个是所有安装都会取的；其余是各卡片自己的图片、字体，不预置。
  MVU 依赖、jQuery、Vue、lodash、zod 等早已随酒馆内置（`tavern-plugin/lib/vendor`）。
- **正式版构建**：`RELEASE=1` 关闭 debuggable、用发布密钥签名、WebView 远程调试随之关闭；发布信息里的 `url` 用 `APK_URL`
  给绝对地址（GitHub 资产会重定向到别的域名，相对地址解析会错）。安装包随酒馆版本发布：APK、`.sha256` 与
  `dsh-tavern-native.json` 上传到对应的酒馆 Release（如 `v3.4`），更新源默认读「最新 Release」里的 `dsh-tavern-native.json`，
  所以每个新的酒馆 Release 都要带上这三个文件，否则启动页显示「还没有发布原生版安装包」。调试版与正式版签名不同，不能互相覆盖安装。
  正式版不可调试，`run-as` 用不了：设备验收脚本照旧用调试版跑；正式版用 `release-smoke.mjs` 走界面冒烟
  （全新安装 → 首次启动 → 进酒馆 → 回启动页 → 检查更新）。发布密钥在打包机的 `~/.config/dsh-tavern-android/`（不进仓库），
  丢了就无法给已安装的用户发覆盖更新，务必备份。
- **发布脚本**：`bash android/native/release.sh <versionCode> <versionName> <酒馆 Release 标签>`（如 `8 1.0.0-beta.3 v3.5`）。
  依次导出 HEAD 源码、隔离安装、`RELEASE=1` 打包，核对包名/版本号、非 debuggable、签名指纹与 `latest.json` 一致、发布信息的
  字节数与 SHA-256；再上传 APK、`.sha256`、`dsh-tavern-native.json`，下载回来逐个比对并按公开地址核对字节数，全部通过后才在本地提交
  `latest.json`（不推送）。`NO_UPLOAD=1` 只打包核对，`SKIP_BUILD=1` 复用已打好的包续跑；`RELEASE_NOTES`、`MIN_VERSION_CODE` 透传给发布信息。
  versionCode 不大于 `latest.json` 时拒绝（`FORCE=1` 跳过）；目标标签不是最新 Release 时提醒（1.0.0-beta.1 只读最新 Release）。
  `RELEASE_NOTES` 会写进 `latest.json` 的 `notes`；不传时 `notes` 为空。
- **v3.7-rc16**（versionCode 35，发布在 `v3.7`，重打包）：`WITH_AGY=1` 打包，默认只打 arm64；基于 v3.7 最新源码（`abdfbedad9`）重新打包，内置 dsh-agy-link 0.6.180（main #15）与 Antigravity CLI 1.6.7（由启动页「高级」按需开启）；启动页「高级 → 原生会话侧栏（实验）」全新安装默认开启，升级保留手动关闭的选择；将纸上剧场拆为独立插件，APK 不再内置；同步移动端全屏滑动收起工具栏、阅读模式原生回复与续读、右栏单行标签、长按选字复制与未保存回复编辑保护；修复预热/预览归属与准备页释放、缺失原生开场补写及工作区资源回退，并加入 Java+Node 双端完整性校验、兼容 DSH 0.4.0-rc.2 与 0.4.1-alpha.1；APK 373,517,898 字节。
- **v3.7-rc15**（versionCode 34，发布在 `v3.7`，重打包）：`WITH_AGY=1` 打包，默认只打 arm64；基于 v3.7 最新源码（`eb3bbdc80`）重新打包，内置 dsh-agy-link 0.6.180（main #14）与 Antigravity CLI 1.6.4（由启动页「高级」按需开启）；启动页「高级 → 原生会话侧栏（实验）」全新安装默认开启，升级保留手动关闭的选择；新增剧情阅读模式（逐楼分页并保留原貌入口）、移动端全屏收起上下栏（底部轻点滑回）、侧栏开始页重排与窄屏导航、移动端与原生侧栏未读回复（最多三整行，收起保留总数）、原始内容一键复制当前记录文本、APK 设置右上角「退出」；同步桌面发送气泡动画、会话头部标签设置与楼层跳转条定位修复，并合入上游 DSH 0.4.0 预览兼容、安装器恢复、存储锁修复与内置白手套插件更新；APK 566,697,546 字节。
- **v3.7-rc14**（versionCode 33，发布在 `v3.7`，重打包）：`WITH_AGY=1` 打包，默认只打 arm64；基于 v3.7 最新源码（`1f01fbc1b1`）重新打包，内置 dsh-agy-link 0.6.180（main #14）与 Antigravity CLI 1.6.4（由启动页「高级」按需开启）；启动页「高级 → 原生会话侧栏（实验）」全新安装默认开启，升级保留手动关闭的选择；移动端设置新增可编辑的底部常用栏（最多 4 项）与「全部设置」目录，APK 设置页铺满 WebView 并避让系统栏、键盘与横屏挖孔；同步发送动画衔接真实消息气泡、原生侧栏 Tab/切换/分组复用修复、Antigravity 上轮引用与去重水印、人物卡重命名与内嵌世界书编辑、统一 tavern_json 卡片工作台、世界书策略条目上限，以及移除废弃 story-graph 等更新；APK 566,591,050 字节。
- **v3.7-rc13**（versionCode 32，发布在 `v3.7`，重打包）：`WITH_AGY=1` 打包，默认只打 arm64；基于 v3.7 最新源码（`0b4b6b2680`）重新打包，内置 dsh-agy-link 0.6.180 与 Antigravity CLI 1.6.4（由启动页「高级」按需开启）；启动页「高级 → 原生会话侧栏（实验）」全新安装默认开启，升级保留手动关闭的选择；气泡对话编辑改为独立窗口，不再随键盘缩放聊天页；消除标签滑动与原生侧栏揭示链的强制重排；修复原生侧栏设置入口重复触感；新增顶层即时过渡遮罩，点击会话立即收起侧栏并播放加载动画，并修复遮罩接管时 StoryLoading 空引用导致的会话空白；同步上游兼容性、DSH 0.4 预览存储切换/回滚与旧存档导入修复；APK 566,545,994 字节。
- **v3.7-rc12**（versionCode 29，发布在 `v3.7`，重打包）：`WITH_AGY=1` 打包，默认只打 arm64；基于 v3.7 最新源码（`793c53b2e`）重新打包，内置 dsh-agy-link 0.6.180 与 Antigravity CLI（由启动页「高级」按需开启）；启动页「高级 → 原生会话侧栏（实验）」默认开启；同步包含最新的移动端交互与原生侧栏动效修正；APK 566,529,610 字节。
- **v3.7-rc11**（versionCode 28，发布在 `v3.7`，重打包）：`WITH_AGY=1` 打包，默认只打 arm64；基于 v3.7 最新源码（`bf31b40ee`）重新打包，内置 dsh-agy-link 0.6.180 与 Antigravity CLI（仍由启动页「高级」按需开启）；启动页「高级」默认开启原生会话侧栏；悬浮输入框新增快捷符号栏、人物/灵感/常用语面板、撤销（长按重做）与展开编辑，实时渲染粗体/斜体/列表 Markdown（底层保留 Markdown 源）；原生侧栏与原生存档入口同步，切换会话可取消并恢复原会话，剧情场景只在原生揭示时入场；新增移动端与宿主 P0–P2 动效、发送草稿交接到真实聊天气泡、工作台联动剧本与对局正文及 play 正文编辑工具，并保留最新一轮重生成正文版本；修复生成中切换预设或修改正文不即时生效、连续玩家输入丢失、记忆书跨回合整理中断、ComfyUI 跨工作流快捷参数写入等问题；APK 566,525,514 字节。
- **v3.7-rc10**（versionCode 26，发布在 `v3.7`）：`WITH_AGY=1` 打包，默认只打 arm64；内置 dsh-agy-link 0.6.180 与 Antigravity CLI（仍由启动页「高级」按需开启）；启动页「高级」默认开启原生会话侧栏；键盘改由 WebView 接管调整，独立悬浮输入框接管草稿，聊天页不再随键盘缩放；进程重建后恢复应用内安装状态；会话列表直接过渡到目标剧情；修复候选操作栏 hooks 顺序；APK 565,554,762 字节。
- **v3.7-rc9**（versionCode 25，发布在 `v3.7`）：`WITH_AGY=1` 打包，默认只打 arm64；内置 dsh-agy-link 0.6.180 与 Antigravity CLI；原生会话侧栏默认开启；原生侧栏直接打开管理、选卡与设置，移除旧版回退列表与旧协议；键盘改为覆盖层，聊天页开合不再改变布局，收起持续跟随并同步恢复安全区；移除聊天栏的展开编辑工具；APK 565,546,570 字节。
- **v3.7-rc8**（versionCode 24，发布在 `v3.7`）：`WITH_AGY=1` 打包，默认只打 arm64；内置 dsh-agy-link 0.6.180 与 Antigravity CLI；原生会话侧栏默认开启；新建会话直达网页流程，会话长按菜单支持置顶、重命名、存档救援与彻底删除，切换会话立即显示标题和加载动画，设置直达并等网页侧栏滑入完成后再交接；撤回短按聊天栏原生输入，保留聊天栏「展开编辑」；APK 573,414,986 字节。
- **v3.7-rc6**（versionCode 22，发布在 `v3.7`）：`WITH_AGY=1` 打包，默认只打 arm64；原生会话侧栏默认开启，灵动岛跟踪并发会话、思考/写作字数/工具/重试/上下文整理和会话配图；内置 dsh-agy-link 0.6.180 与 Antigravity CLI，APK 565,616,202 字节。
- **v3.7-rc5**（versionCode 21，发布在 `v3.7`）：`WITH_AGY=1` 打包，默认只打 arm64；原生会话侧栏默认开启并沿用酒馆手机布局、主题和会话分组；短按聊天栏使用原生输入框，内置 dsh-agy-link 0.6.180 与 Antigravity CLI，APK 565,587,530 字节。
- **v3.7-rc4**（versionCode 20，发布在 `v3.7`）：`WITH_AGY=1` 打包，默认只打 arm64；原生会话侧栏默认开启，内置 dsh-agy-link 0.6.180 与 Antigravity CLI，APK 565,161,546 字节。
- **1.0.0-beta.1**（versionCode 6，发布在 `v3.4`）：模拟器上正式版冒烟通过，首次启动 22 秒就绪、冷启动 6 秒，
  检查更新显示「已是最新」。

## 命令行验证（2026-11-22，同一模拟器）

`node android/native/device-smoke.mjs` 连续 2 次全新数据目录通过，页面零报错：

| 项 | 结果 |
| --- | --- |
| 冷启动到监听 | 约 5.2 s（无 proot、无 rootfs 解包） |
| 首屏可操作 | 约 1.2 s |
| 开局（写开场白） | 约 1.1 s |
| 发一轮到正文出现（固定输出模型） | 约 1.9–2.1 s |
| kill -9 后冷重启、存档仍在 | 通过 |
| 服务端卡脚本 / MVU 结算（jsdom + `--permission` 子进程） | 通过（`gold` 结算为 10） |
| DSH 主进程 RSS | 445–502 MB；另有模板 worker 约 130 MB |
| 设备上占用 | 1.7 GB（Node 及依赖 92 MB，DSH 运行时 1.0 GB，profile 344 MB，源码 270 MB） |
| 传输包 | 378 MB（gzip） |

Termux 的 Node 不需要 Termux 应用：`/data/local/tmp` 下解开 .deb 就能跑，`process.platform === 'android'`。

## 必须处理的 5 个平台差异

| # | ��题 | 现象 | 处理 |
| --- | --- | --- | --- |
| 1 | `node-addon-require-builtin` 无 bionic 预编译 | 启动即失败 | `shims/node-addon-require-builtin`：`--expose-internals` 下直接 `require`；`internal/bootstrap/realm` 改从 `internal/test/binding` 取 `internalBinding` |
| 2 | `node-addon-system` 的 flock 无 bionic 预编译 | 会话写不进 | `shims/node-addon-system/lib/flock.js`：单进程直接视为加锁成功，保留 EBADF |
| 3 | SELinux 拒绝 `link(2)`（EACCES） | 开局报「写入人物卡开场白失败」；解 pnpm 包时硬链接失败 | `shims/android-preload.cjs`：link 回退为同目录副本 + 不覆盖 rename；打包用 `tar --hard-dereference` |
| 4 | Termux Node 把 `shell:true` 写死成 `/data/data/com.termux/files/usr/bin/sh` | `exec` 报 ENOENT | 同一预加载：默认 shell 换成 `/system/bin/sh` |
| 5 | 模板 worker 只传 `NODE_ENV`，`LD_LIBRARY_PATH` 丢失 | 「服务端提示词模板进程退出 (1)」 | `patch-runpath.py`：Node 与 .so 的 RUNPATH 原地改成 `$ORIGIN`，与环境变量无关 |

另外：`--expose-internals` 不能放进 `NODE_OPTIONS`，只能写在启动参数里（`run.sh` 已这样做）。

## 用法

```sh
# 1) 取 Termux 的 nodejs-lts 及依赖（校验 SHA-256，写 lock.json）
python3 android/native/fetch-termux-node.py --arch x86_64 --out output/native-proto/termux-x86_64   # 真机用 aarch64

# 2) 在隔离目录做一次命令行版安装（src 与 home 须同一父目录）
git archive HEAD | tar -x -C output/native-proto/src
#    安装时加 npm_config_ignore_scripts=true：不运行任何第三方安装脚本，也不需要原生编译。
#    注意：安装器会替换 ~/.local/bin/dsh-tavern（会留 .backup.* 备份），装完要换回去。

# 3) 组装：删其他平台预编译、换替身、改 RUNPATH、改写主机绝对路径、生成 run.sh
bash android/native/stage-payload.sh output/native-proto/termux-x86_64/usr output/native-proto/src \
  output/native-proto/fakehome/.dsh-tavern output/native-proto/out /data/local/tmp/np

# 4) 推送并验收
adb push output/native-proto/out/payload.tar.gz /data/local/tmp/np/ && adb shell 'cd /data/local/tmp/np && tar -xzf payload.tar.gz'
node android/native/device-smoke.mjs        # 报告与截图在 output/native-proto/smoke/
```

## 原生阅读模式

在游玩会话点全屏右侧的眼镜进入阅读。点两侧或横滑翻页，短滑松手可取消。点中间或「Aa」可切换平移、覆盖、淡入或无动画，调整字号，跳到上一楼、下一楼或最新一楼。全屏时轻点正文中间或按系统返回键恢复工具栏。「回复」使用当前会话的悬浮输入框。「原貌」切回对话，在对话中滚动后点「读正文」可从可见楼层接着读。

入口只在本地酒馆主文档与 APK 的阅读端口连接成功后出现，独立于原生侧栏开关。浏览器和未提供该端口的旧 APK 保留普通全屏。Android 以段落和字符位置分页，沿用原有字号、翻页偏好和各会话书签。当前楼层的图片、附件、HTML 卡片及插件控件由原 WebView 渲染，沿用卡片权限和 Helper 上下文。控件内的触摸交给网页，超过一页高度的控件可在原位滚动，使用页脚箭头翻页。

### 纸上剧场

纸上剧场已独立拆出为全端通用的外部插件（`dsh-tavern-paper-theater`），不再内置于酒馆或由 APK 独占。安装并启用该插件后，可从右侧栏或顶栏打开「纸上剧场」插件面板；在原生阅读器「Aa → 纸上剧场」点击也会收起阅读器并尝试打开该插件面板。

- 在「雾港手记」或「基础组件」里按名称、触发词或别名搜索。全选和全不选只影响当前筛选结果。新建组件时选择样式，填写名称、触发词和使用说明。插画、明信片和照片可换用本地图片。
- 「预览」可以试写正文、插入组件、模拟流式生成或查看纯文本。预览不会开启本卡功能，也不会写入存档的互动状态。
- 开启后可展开「发给模型的提示词」检查下轮原生正文请求会带上的说明。模型可按情节独立成行写出如 `【火漆信｜未署名的信｜沿石阶往下走。｜八月十七日】` 的内容。书卷、藏栏和连读均支持轻点互动，滑动仍用于翻页或滚动。
- 关闭后已识别的组件以文字显示。修改触发词会把旧词保留为别名。无法识别的内容保留原文。拆信、翻面和检票按存档与楼层分别记忆，只影响阅读展示。普通聊天、浏览器与旧 APK 保留正文标记。

## 原生会话侧栏（实验）

此开关也控制手机全屏右栏。左滑或点右上角按钮打开，右滑收回。当前会话的面板会提前准备，搜索、标签页和插件仍在原来的网页中运行。手势交给 Android 后，当前画面只在这次滑动期间临时保留，原生动画移动同一个 WebView。短滑取消时不改变面板开关和返回记录。关闭实验或使用旧版 APK 时沿用网页手势。

启动页「高级 → 原生会话侧栏（实验）」默认开启，升级保留手动关闭的选择。手机竖屏下点左上角按钮或右滑，Android 原生控件按酒馆移动侧栏的布局显示模式、新建入口、历史分组、会话预览、设置和版本号。点分组或预览箭头会同步原版的展开状态。管理、选卡与设置直接打开原有界面，关闭、取消或返回后恢复原生列表并保留位置。APK 的更新操作仍在启动页。

- 点会话右侧「···」或长按会话打开操作菜单。归档会话只显示彻底删除。点「管理」可搜索会话，触感与音效在启动页调整。关闭从侧栏打开的选卡、管理或设置窗口，会回到原列表。
- 游玩模式下点「选择人物卡」直接打开酒馆网页选卡页，可浏览封面、导入人物卡或开始游玩。其他模式的「新建对话」沿用当前模式的网页流程。
- 详情页从左边缘右滑、底部菜单向下拖或按系统返回键，均可回到上一层。退回时保留列表位置。完全覆盖网页后暂停舞台皮肤的空闲动画，回到侧栏时恢复。
- 改名时核对原名，收藏和改名都复用网页保存逻辑。
- 原生侧栏只接收网页下发的布局：当前模式的有序摘要、已渲染的分组和预览文字、主题色及按钮标识，通过限定到本地酒馆来源的主文档消息端口传递；没有布局时保持关闭。旧版回退列表和旧协议已经移除。网页端负责选择存档、预取正文和恢复，Android 端负责手势、位移、遮罩和返回键。网页端先判断横滑是否属于抽屉，交接后不逐帧发送位移。
- 按下会话行立即高亮，松手确认后保留原生列表并请求目标，开启触感时异步轻震一次。点当前会话不会重新加载。目标可绘制前列表保持显示并拦截点击，首帧确认后列表收起、直接揭示目标剧情；无独立加载页、标题、转圈或淡色占位。
- 收藏和改名提交时显示「正在保存…」，收到网页确认后再关闭。失败或超时后可重试。
- 同一时刻接受一次选择。目标成为主会话且对应区域可见后收起原生列表并揭示剧情，正文后续读取仍由酒馆管理。若打开失败，仅在仍停留于失败目标时尝试恢复上一局。超时会结束等待并提示重新选择，迟到的确认不再改变侧栏状态。
- 真机对照时在同一个安装中分别关闭、开启开关。测试短会话、长会话和流式回复中的开合、反向拖动、点击遮罩、系统返回、键盘弹起、连续切换及返回原生列表。通过管理搜索会话后打开存档再返回，检查列表位置。长按会话改名或收藏后回到原生列表核对，再撤销收藏。切到有历史的模式后回到正文核对。分别记录点按到开始移动、动画掉帧、点选到目标正文出现。下方 TEST_LOOP 主要覆盖生成与滚动，不能替代这组对照。

## 悬浮输入框（v3.7-rc11）

点聊天栏输入区打开原生输入窗，键盘只调整这个窗口，聊天页保持原布局。顶部符号栏可插入对话引号、动作描写、括号、省略号、列表项和 @人物，也可以展开编辑；工具行提供符号栏开关、灵感（当前会话的行动候选）、常用语、撤销（长按重做）。输入时实时渲染列表圆点与粗体/斜体，底层仍保留 Markdown 源；引用、附件、草稿与发送仍由酒馆宿主编辑器持有，聊天栏继续显示单行草稿预览。键盘收起时输入窗关闭并回写草稿。

## 性能基准（TEST_LOOP / 启动页高级）

启动页「高级 → 性能基准测试（TEST_LOOP）」或 Firebase Test Lab 的 Game Loop 测试
（`am start -a com.google.intent.action.TEST_LOOP -n io.github.flizzywine.dshtavern.bionic/.MainActivity`，
data URI 为结果文件）会触发同一条基准路径：

1. `TavernService` 解压完载荷、启动节点前，`PerfBenchmark` 临时写入 `assets/bench-model.mjs`
   （固定节奏、固定段数的流式正文，后台请求只回短文本）、测试卡「性能基准卡」、profile 补丁与
   `extra-env`，并备份原文件。
2. 页面加载完成后注入 `assets/bench-driver.js`：进入人物卡选择、选「性能基准卡」、发固定消息，
   等 `BENCH_STREAM_BEGIN`…`BENCH_STREAM_END` 出现后滚动正文。
3. 页面侧采集 FCP、长任务/TBT、rAF 帧间隔、JS 堆（支持时）：流式阶段从首个正文分片出现算起，
   「发送→首片」等待单独记为 `sendToStreamMs`；`sendToSettle` 从发送后算到流式收尾，输入前的整段另存为
   `capture`；`stream.heap` 只取流式阶段的 `performance.memory` 样本。原生侧每秒采一份
   `getPerformanceSnapshot()`（Choreographer 帧节奏、PSS、可用内存、电量、温控）并枚举同 UID 进程 PSS。
4. 结果写入 intent 的 data URI（Test Lab 会收进结果目录）、内部 `files/bench/*.json` 及外部
   `Android/data/<包名>/files/bench/result.json`，并附本次运行的 `modelLog`（基准模型 `stream`/`finish`
   相对起始墙钟的毫秒数，用于区分首片前的等待与渲染）与 `nodeLog`（服务端日志里的酒馆耗时/装配行）；
   随后恢复 profile、extra-env、测试卡并删除基准模型。

调参：`TAVERN_BENCH_TOKEN_MS`（分片间隔，默认 24ms）、`TAVERN_BENCH_PARAGRAPHS`（段落数，默认 160），
在 `files/t/extra-env` 里改后重跑。Test Lab 命令示例：

```sh
gcloud firebase test android run --project=dsht-44a93 --type=game-loop \
  --app=dsh-tavern-beta.apk --device=model=shiba,version=36,locale=zh_CN,orientation=portrait \
  --scenario-numbers=1 --timeout=20m --performance-metrics --no-record-video
```

注意：Test Lab 真机自动采集 CPU/内存/网络；FPS 项要求应用有 SurfaceView，这里拿不到，以应用内
Choreographer 帧节奏与页面 rAF 指标为准。Choreographer 项是 5s 滑动窗口的每秒快照，样本互相重叠，
不能把 `frameSamples` 相加求丢帧率。WebView 渲染进程是独立 UID，应用内枚举不到它的 PSS；同 UID 的
子进程若系统不给 PSS，结果里会记 `unknownPssCount` 并省略 `totalPssMb`，不要按 0 计入。
「基准通过」只表示页面驱动无报错、结果成功回传，不代表任何性能阈值达标。

## 还没做 / 已知问题

- **arm64 真机未验证**：只在 x86_64 模拟器上跑过。Termux aarch64 产物已按 16 KB 对齐，但没有真机结果。
- **依赖按 linux-x64 安装后再裁剪**：正式构建应直接按目标平台解析（`npm --os=android --cpu=arm64`）。sharp、ripgrep、node-pty 目前缺失，暂时只影响懒加载的附件预览等功能。
- **link 回退有 TOCTOU 窗口、flock 是空实现**：单进程可接受。正式版建议用 NDK 编一个小 N-API addon，提供真正的 `flock` 和 `renameat2(RENAME_NOREPLACE)`，这样 #2、#3 的语义都能和上游一致。
- **APK 外壳**：已完成原型，见上方「APK」一节。
- **体积**：DSH 运行时 1.0 GB 是大头，`@deepseek-ai` 下约 520 MB，尚未分析哪些是酒馆用不到的。
- **噪声**：`proxy-environment.mjs` 在 android 上调用 `settings get global http_proxy`，会打出 6 行 `Invalid namespace`；`internal/test/binding` 警告的过滤还没生效。两者都不影响功能。
- 安装器写出的 `cordis.patch.yml` 里有一条 `dsh-asset-library` 指向开发仓库的绝对路径（`/mnt/E/vibecode/dsh-tavern/node_modules/...`），后面还有一条正确的同 id 条目覆盖它。
