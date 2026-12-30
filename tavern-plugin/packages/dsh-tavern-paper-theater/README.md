# dsh-tavern-paper-theater（纸上剧场 · 独立调试插件）

零第三方 npm 依赖的独立 DSH Tavern 插件，用于在桌面端独立调试纸上剧场的全部功能，无需绑定 APK 或重新打包 Android 客户端。

## 开始调试

进入已绑定人物卡的游戏，点击顶栏「纸上剧场（独立插件调试）」或右侧栏「纸上剧场（调试）」。点「预览」即可试写正文和操作卡片，无须启用人物卡开关。面板较窄时可横向滚动查看平板宽度。

启用后，插件会向当前人物卡的故事回合提供组件提示词。独立版的配置、导入包和小组件库单独保存，不会自动同步到内置版或 APK。标准组件可用 .dshpt 转移，自定义小组件请另存 HTML。

## 包含功能

- 右侧栏「纸上剧场（调试）」完整工作台（插画 / 互动卡片 / 排版组件管理、自建、换皮、试写预览）
- 桌面视口模拟切换：`自适应` / `390px 手机` / `768px 平板`
- 顶栏快捷入口与正文行内标记渲染（支持 `【触发词｜…】`）
- `.dshpt` 素材包独立导入预览、绑定与导出（持久化于插件数据存储）
- 全局自定义物理互动小组件设计工坊（`/paper-theater-widget` Skill + `paper_theater_widget` 门控工具）

## 构建与安装

### 1. 打包 ZIP 并通过桌面版「插件管理」上传安装（推荐）

```bash
node tavern-plugin/packages/dsh-tavern-paper-theater/build.mjs --zip
```

生成的安装包默认位于 `output/dsh-tavern-paper-theater.zip`，在桌面版酒馆「插件管理 → 上传 ZIP 安装」即可启用。

### 2. 直接安装到本地插件目录（适合快速迭代调试）

```bash
node tavern-plugin/packages/dsh-tavern-paper-theater/build.mjs --install
```

默认复制到 `~/.dsh-tavern/profile-data/tavern/data/plugins/dsh-tavern-paper-theater`；如需指定目录：

```bash
node tavern-plugin/packages/dsh-tavern-paper-theater/build.mjs --install /path/to/plugins/dsh-tavern-paper-theater
```

修改共享渲染代码或本包源码后，重新执行安装命令。前端修改刷新页面即可查看，服务端修改需要重载插件或重启酒馆。

## 校验

```bash
node tavern-plugin/packages/dsh-tavern-paper-theater/build.mjs --check
```

## 与主包内置纸上剧场共存注意事项

- 如果当前桌面版主包已经内置了纸上剧场，请**关闭主包内置纸上剧场的总开关**，避免同一轮次重复注入提示词或重复渲染正文标记。
- 为避免名称冲突，独立插件使用：
  - Skill：`/paper-theater-widget`
  - 门控工具：`paper_theater_widget`
  - RPC：`paper-theater:rpc` / `paper-theater:pack-export` / `paper-theater:pack-inspect`
  - 面板 ID：`paper-theater`
