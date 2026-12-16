![dsh-web-mobile — 手机上也能好好用 DSH](assets/banner.png)

<p align="center">
  <strong>DSH Web UI 移动端适配：窄屏好用，宽屏适用</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="MIT" /></a>
  <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/topic-dsh--plugin-amber?style=flat-square" alt="dsh-plugin" /></a>
  <a href="https://awesome-dsh-plugin.com/p/mexiaosqwq/dsh-web-mobile/"><img src="https://awesome-dsh-plugin.com/badge.svg" alt="awesome · DSH plugin" /></a>
</p>

> 📦 **已内置于 [DSHA](https://github.com/qiannianhuanxiang/DSHA)** —— DeepSeek Harness 安卓启动器把本插件作为内置移动端适配（打包时的源码快照），装 APK 开箱即用；本仓库之后的更新要等 DSHA 重新拉取源码并发布 App。感谢作者 [@qiannianhuanxiang](https://github.com/qiannianhuanxiang) 的集成与推广 🙏

---

**dsh-web-mobile** 是 DeepSeek Harness Web UI 的移动端适配插件——让 DSH 在手机竖屏下也能好好用：

- **弹窗变浮层**：设置、文件树、预览改成底部 sheet，触屏好点
- **状态栏避让**：刘海安全区、深/浅主题、双击缩放都处理
- **输入区不打架**：权限胶囊、模型名、切换菜单在窄屏下不重叠
- **长会话不卡流量**：宿主返回的大 JSON（会话历史等）自动 gzip/brotli 压缩，手机端加载明显提速
- **平板也管**：768–1023px 触屏设备限宽居中，≥1024px 触屏大平板的会话行 ⋯ 菜单仍带「删除会话」；桌面端（鼠标指针）任何宽度都是完全 no-op，窄窗口/系统缩放也不会误启移动 UI

---

## 效果

| 会话主页 | 目录抽屉 | 设置界面 |
| --- | --- | --- |
| ![移动端会话主页](assets/hero.png) | ![目录抽屉](assets/drawer.png) | ![移动端设置界面](assets/settings.png) |

## 更新内容

### v3.4.0-alpha.1 (预发行 · 兼容 0.2.2 及以后)

> ⚠️ **这是 alpha 预发行，还不是稳定版，请按「可能会坏」的心理预期升级。** 这一版改动面很大（手机档抽屉动画整层重做），已知仍有不少问题在跟进，还没到可以放心推给别人的程度。想稳妥用请留在 **v3.3.6**；愿意一起试错、帮忙反馈再升。

本版重做手机档抽屉的动画与层级，加上会话内四键跳转，并集中修掉一批真机反馈的小问题。

**新功能**

- 手机端会话里多了四键跳转（顶部 / 上一条 / 下一条 / 回底）：跨页翻历史时落在你选中的那条提问上，不再跳到旁边一行（#299, 报障 by @mpco）

**修复**

- 手机上恢复子代理、共享任务与后台任务的入口——它们此前在手机档被整条隐藏，连点都点不到（#304, 报障 by @frodosik）
- 平板（768–1023px）上 Markdown 宽表可以横向滑动，表头不再竖排成一列单字（#309, 报障 by @Octopustank）
- 抽屉开合不再带着整页一起重排，长会话上开合更跟手；首次打开也不再卡一秒多
- 抽屉收起到手放开的位置就停住，不再顿一下才收完；收起后阴影也不再残留一会儿
- 抽屉后面的黑色遮罩换成通透的浅色，深色主题单独配色，不再是整块压黑
- 抽屉开着时按返回、点会话行，抽屉真的会关掉了（之前被它自己的弹层判定挡掉）
- 打开上下文用量面板时按一次返回只关面板，不再连抽屉一起关掉
- 文件面板开着时，点空白处也能把它收起
- 文件面板的开关不再误命中页面上同名的其它控件

**已知问题（仍在跟进）**

- 抽屉动画、四键跳转、空闲预热三处的流畅度只过了内部探针与单元门禁，**还没做完整真机验收**，实际手感可能与本段描述有出入
- 顶部 UI 的历史包袱清理才刚开头（本轮只清掉 1 个失效 effect 与几处死规则），抽屉与顶栏仍有一些观感问题待修
- 宿主版本面收窄到 0.2.3 的工作只落了一部分，本版的兼容声明仍是 0.2.2 及以后

兼容：鼠标桌面行为不变。宿主低于 0.2.2-rc.1 请留在 v3.2.3。

### v3.3.6 (兼容 0.2.2 及以后)

本版补齐宽屏触屏平板的文件预览，改进手机端的侧滑手势和窄屏页面。

**新功能**

- 抽屉顶部新增手势开关，可关闭抽屉和文件面板的侧滑手势（#297, PR #298）
- 宽屏触屏平板（≥1024px）可以全屏查看 dsh-web-ui 的文件预览（#291, by @chaklum）

**修复**

- 减少竖向滚动时误拉出抽屉，并修复侧滑收起抽屉时卡在半途的问题（#297, PR #298）
- 关闭平板全屏预览后，页面可以继续滚动（#291）
- 手机端插件管理页恢复宿主原生排版（#292）
- 手机端开发者工具的统计页保留可读的表格列宽，可以横向滑动查看（#294, PR #295）
- 流式输出时减少会话菜单和已安装插件列表的重复页面查询（#296, by @skyzhao1223）

兼容：鼠标桌面行为不变。宿主低于 0.2.2-rc.1 请留在 v3.2.3。

### v3.3.5 (兼容 0.2.2 及以后)

- 抽屉与文件面板的手势整屏可用：往右滑开抽屉、往左滑开文件面板；有面板打开时任意位置都能滑掉（#268）
- 手机端会话头部的「更多视图」⋯ 回来了，第三方注册的会话视图在手机上终于有入口（#276）
- 头部同时有子代理 chip 时，⋯ 不再被压住，点开 chip 也不会自己关掉（#281）
- 点抽屉外空白关闭时，右侧不再闪一下变亮（#280，方案源头 #278 by @RedContritio）
- 装了 forge 时，输入框上方的工作树块独占一行，模式选择不再被挤窄
- 插件管理页页首恢复宿主手机排版，标题与说明不再被压成窄列
- 插件页显示插件自己的图标、中英文标题与一句话描述
- 兼容：只改手机与平板（<1024 触屏），桌面不变；宿主低于 0.2.2-rc.1 请留在 v3.2.3

## 安装

> [DSHA](https://github.com/qiannianhuanxiang/DSHA) 用户无需单独安装：DSHA 内置本插件，但内置的是它打包时的源码快照——本仓库之后的新版本要等上游重新拉取并发布 App 更新才会带上，想立刻用上本版仍按下文单独安装。

从 npm 一行装（仓库自带构建产物，无需构建配置），装完重启 `dsh web`：

```sh
dsh plugin --profile web add dsh-web-mobile
```

GitHub 直装：`dsh plugin --profile web add github:mexiaosqwq/dsh-web-mobile`

本地开发：

```sh
dsh plugin --profile web add link:/path/to/dsh-web-mobile
```

## 构建

```sh
pnpm install
pnpm build
```

`lib/` 与源码同步入库，改动源码后重新构建再提交。

## 贡献与工程

欢迎大家的 issue 和 PR，我会尽可能地进行解决!

工程约定见 [AGENTS.md](AGENTS.md)；回归探针 `scripts/probes/` 23 个锚点可单跑，兼作宿主升级绊线。

## License

[MIT](LICENSE)
