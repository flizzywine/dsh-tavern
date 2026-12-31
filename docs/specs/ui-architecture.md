# DSH Tavern 引擎统一 UI 架构规范与治理路线

> **状态**：Phase 0–5 首轮架构统一与双基线门禁已完成（持续按棘轮基线收敛历史存量）  
> **视觉设计语言参考**：[`.stitch/DESIGN.md`](../../.stitch/DESIGN.md)

## 1. 背景与目标

经过多个阶段的快速迭代，DSH Tavern 当前在引擎 UI 层面形成了多层历史叠加：

- 样式总量约 3.5 万行（分散在 `tavern.css`、`theme.css`、`dsh-dream-skin/paper.css`、`dsh-web-mobile/styles/*.css.ts`、各插件 JS 内联 `<style>` 中），缺乏 `@layer` 分层，衍生出 1,800+ 处 `!important`、`2147483647` 级 `z-index` 与 `<head>` 置底 `MutationObserver` 竞争。
- CSS 自定义属性分裂为 137 个前缀命名空间，同义变量重复定义，且新旧变量已出现数值漂移。
- 弹窗（4 套）、浮层定位（6 套）、设置页（5 套）、图标表（7 套）、Tab（8 套）、通知（3 套）、移动端断点（25+ 个 CSS 断点 + 4 套互相冲突的 JS 判定）各自为政。
- 官方与内置插件大面积绕过 `ctx.tavernUi` 穿透宿主 `ctx.slots` / `betterSidebar` 或直接操作 `document.body`。

本规范的目标**不是追求一次性视觉翻新**，而是为 **DSH Tavern 引擎自身** 建立一套**统一、可演进、有自动化防退化门禁的 UI 架构与设计语言**，并在重构全过程中保持现有界面稳定、不崩溃、不发生意外的视觉大变形。

---

## 2. 边界划分：引擎域 vs 人物卡内容槽域

统一治理必须严格区分“引擎自身界面”与“由人物卡驱动的内容呈现区”。

### 2.1 引擎域（Engine Chrome & Workspace — 必须统一）

以下所有界面均属于 DSH Tavern 引擎本体，必须遵守本规范：

- **应用外壳（App Shell）**：左侧栏、顶栏、中间对话流外框与消息工具栏、底部输入 Dock、右侧面板容器。
- **移动端外壳**：`dsh-web-mobile` 与 `tavern-plugin/src/client/modules/mobile-layout.js`、`sidebar-start.js` 的窄屏布局与抽屉交互。
- **核心工作区与大弹窗**：人物卡库、世界书库、剧本库、素材包工作台、历史管理、群聊管理、错误中心与全局通知。
- **引擎设置体系**：全局设置、本局设置、Mod 配置页（`mod-config`）。
- **引擎皮肤层**：`dsh-dream-skin` 与 `paper.css` 等官方皮肤。

### 2.2 豁免域（内容槽 & 插件生态 — 暂不强制统一）

以下区域**不强制统一视觉风格或施加门禁约束**：

1. **酒馆状态栏与消息内人物卡 HTML / iframe**（人物卡作者自定义排版与配色）。
2. **仿真手机内部界面**（`tavern-plugin/mods/phone/view/`）。
3. **演出舞台皮肤与舞台内道具**（`tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css` 中的舞台皮肤视觉，以及 `tavern-plugin/mods/*/client/stage.css` 中的 3D 骰子、文字卡、红黑涂抹、计时器等舞台内表现）。
4. **插件 UI（外部与独立扩展插件）**：`tavern-plugin/packages/dsh-tavern-*` 等插件由外部/独立开发者主导，暂不做样式与挂载门禁约束；引擎通过 `ctx.tavernUi.components` 和 `--dsh-ui-*` 提供可选的官方设计系统工具箱，鼓励复用而非强制拦截。

> **注意**：Mod 的**引擎侧配置页**（`mod-config.css` / `mod-config-ui.js`）属于引擎域，纳入统一规范；仅舞台内演出、仿真手机内部界面与扩展插件 UI 豁免。

### 2.3 内容槽容器隔离契约（3 条红线）

豁免区可自由决定内部视觉，但必须遵守以下容器边界：

1. **层叠隔离**：舞台根容器必须建立独立堆叠上下文（`isolation: isolate`）并锁定在 `--dsh-z-stage` 层内；内容槽内部 `z-index` 不得穿透盖住引擎的弹窗、菜单或错误提示。
2. **样式不外泄**：内容槽 CSS 仅作用于自身根作用域（如 `.fork-gal-stage` 或 iframe / Shadow DOM），禁止覆写引擎类名或全局标签样式。
3. **只读桥接**：内容槽如需感知引擎明暗或强调色，仅读取引擎暴露的只读 Token（如 `--dsh-ui-bg`、`--dsh-ui-accent`）与 `data-dsh-color-scheme`，不反向改写引擎变量。

---

## 3. 引擎统一 UI 架构规范

### 3.1 CSS 单向分层契约（`@layer`）

引擎在首个样式表中统一声明唯一层序，用确定性层叠替代 `!important` 和 `<head>` 置底争夺：

```css
@layer dsh.host,       /* 宿主 DSH 样式兼容与极少数冲突隐藏 */
       dsh.tokens,     /* 唯一语义与结构 Token 定义（--dsh-ui-* / --dsh-z-*） */
       dsh.base,       /* 基础重置、字体栈、滚动条、安全区 */
       dsh.primitives, /* 引擎基础组件原语 */
       dsh.shell,      /* 三栏壳层、侧栏、顶栏、输入 Dock、消息外框 */
       dsh.features,   /* 核心业务功能（卡片库、世界书、设置、工作台等） */
       dsh.plugins,    /* 插件工作台样式 */
       dsh.skin,       /* 外观皮肤（paper.css / Dream Skin / 自定义皮肤） */
       dsh.responsive; /* 统一移动端与平板响应式规则 */
```

- **禁止 `<head>` 末位争夺**：不再通过 `MutationObserver` 或 `setTimeout(..., 0)` 强行把 `<style>` 挪到 `<head>` 末尾。
- **双层多皮肤铁律**（对齐 `.stitch/DESIGN.md`）：`dsh.skin` 只允许为 `--dsh-ui-*` 语义色与少量材质 Token 赋值，不得改写布局、尺寸、间距、圆角或组件结构；正常规则不得使用 `!important`。

### 3.2 单一 Design Token 契约与明暗真相源

引擎域内**唯一合法的 CSS 变量前缀**为 `--dsh-ui-*`（视觉与结构）、`--dsh-z-*`（层级）、`--dsh-safe-*`（安全区）、`--dsh-motion-*`（动效）：

- **可换肤语义色（Themeable）**：
  - 表面阶梯：`--dsh-ui-bg`、`--dsh-ui-surface-lowest`、`--dsh-ui-surface`、`--dsh-ui-surface-raised`、`--dsh-ui-surface-sunken`、`--dsh-ui-hover`、`--dsh-ui-scrim`
  - 文字与边框：`--dsh-ui-text`、`--dsh-ui-text-secondary`、`--dsh-ui-text-muted`、`--dsh-ui-border`、`--dsh-ui-border-strong`
  - 强调与状态：`--dsh-ui-accent` / `--dsh-ui-on-accent` / `--dsh-ui-accent-soft` / `--dsh-ui-accent-border`、`--dsh-ui-success`、`--dsh-ui-warn`、`--dsh-ui-error` / `--dsh-ui-error-soft`
- **不变结构刻度（Structure & Scale）**：
  - 圆角：`--dsh-ui-radius-sm` (6px) / `md` (10px) / `lg` (14px) / `xl` (18px) / `pill` (9999px)
  - 间距：`--dsh-ui-space-1` (4px) / `2` (8px) / `3` (12px) / `4` (16px) / `6` (24px) / `8` (32px)
  - 字号：`--dsh-ui-fs-xs` (12px) / `sm` (13px) / `md` (14px) / `body` (15px) / `title` (18px) / `headline` (22px)
  - 字体：`--dsh-ui-font-sans` / `--dsh-ui-font-serif` / `--dsh-ui-font-mono`
  - 禁用态：`--dsh-ui-disabled-opacity: 0.45`
- **受控 `z-index` 阶梯（引擎域禁止写 `> 100` 的裸数字）**：
  - `--dsh-z-base: 0`
  - `--dsh-z-sticky: 10`（吸顶顶栏、Tab、输入 Dock）
  - `--dsh-z-stage: 20`（舞台独立 `isolation: isolate` 堆叠上下文）
  - `--dsh-z-drawer: 30`（侧栏抽屉、窄屏面板）
  - `--dsh-z-dropdown: 40`（菜单、Popover、Tooltip）
  - `--dsh-z-backdrop: 50`
  - `--dsh-z-modal: 60`（LargeModal、ConfirmDialog、FrameSheet）
  - `--dsh-z-toast: 70`（错误中心与全局通知）
- **明暗模式单一真相源**：由唯一 `ThemeController` 同步宿主状态并在 `<html>` 写入 `data-dsh-color-scheme="light|dark"`；所有引擎 CSS 与 JS 统一订阅该源，逐步淘汰 9 个散落的主题 `MutationObserver`。
- **旧前缀退役路径**：`--dsh-tavern-*`、`--fork-*`、`--fk-*`、`--ap-*`、`--bgm-*` 等历史前缀在过渡期统一桥接到 `--dsh-ui-*`，禁止新增任何新前缀。

### 3.3 统一组件原语与 Overlay 协议

#### 开发面板时从哪里复用

引擎的布局和导航组件在 [ui/primitives.js](../../tavern-plugin/src/client/ui/primitives.js)，表单控件在 [inline-field.js](../../tavern-plugin/src/client/inline-field.js)。插件通过 [`ctx.tavernUi.components`](../../tavern-plugin/src/client/features/plugin-extensions.js) 取用已公开的组件，例如内部的 `DshButton` 对外叫 `Button`。下表也包含引擎内部专用的组件。

| 用户操作 | 复用入口 | 页面负责的内容 |
| --- | --- | --- |
| 搜索资料 | `SearchBox` 配合 `panel: true` | 传入 `label`、`value`、`onChange`。已有外框用 `bare`，宿主输入框用 `as`。桌面按 Esc 先清空非空搜索，输入法组词期间保留原行为。 |
| 执行面板操作 | `DshButton` 配合 `panel: true` | 主操作、危险操作分别指定 `variant: "primary"` 和 `"danger"`。默认类型为 `button`，提交表单显式传 `type: "submit"`。兼容皮肤的类名由组件生成。 |
| 切换一项设置 | `Switch` | 折叠行的独立开关用 `compact`，已有 `label` 用 `bare`。快捷开关只提交开关值，编辑器的未保存内容保留在原行。 |
| 切换页面或选择一个值 | `DshTabs` 切页，`Segmented` 选值 | 提供选项和当前值。两者共用键盘导航，跳过禁用项。选值后需要等待保存时可传 `busy`，让焦点停在原控件。 |
| 拖动和精确输入 | `Slider`、`InlineField`、`ResetButton` | 实时预览用 `onChange`。只在松手或按键时保存的字段用 `onCommit`，需要取消拖动时放弃草稿则加 `commitOnCancel: false`。参见[模组外观](../../tavern-plugin/src/client/widget-settings-ui.js)。 |

顶栏菜单用 [`portalHeaderMenu` 和 `computeHeaderMenuPlacement`](../../tavern-plugin/src/client/ui/header-menu-portal.js) 避开宿主裁剪。普通锚点浮层用 `placeFloating`。会话和设置页的宿主标签高亮由 `watchHostTabRows` 跟踪。单步和整轮思考共用 [`TavernReasoningBox`](../../tavern-plugin/src/client/ui/reasoning-box.js)，各视图负责取出对应文本。

改公共控件时，先选一个能保存并重新打开的操作，在桌面窄栏和触屏视口各走一遍。除了正常保存，也检查取消、保存失败后重试、焦点、长文本和弹窗中的点击范围。[面板浏览器测试](../../tests/desktop-ui-browser.test.mjs)和[素材包浏览器测试](../../tests/asset-pack-other-kind-browser.test.mjs)提供了可复用的场景。

#### 后续统一方向

继续收敛引擎与插件的重复样式，逐步减少编译期复制 `tavern-plugin/shared/plugin-workbench.css` 的场景。以下为目标范围，插件实际可用的接口以当前版本的导出为准。

- **统一 Overlay 协议**：`Modal`（含 `LargeModal`）、`ConfirmDialog`、`Sheet / Drawer`、`Popover / Menu` 共用唯一 `OverlayManager`（统一 Portal 容器、栈式 `Escape` 关闭、遮罩点击、焦点陷阱与焦点归还）与唯一视口防溢出定位函数 `placeFloating()`。
- **统一基础原语**：`Button`（Primary / Secondary / Ghost / Danger）、`IconButton`、`Input / Textarea / Select`、`Switch / Slider / Segmented / SearchBox`、`FieldRow / SettingsSection`、`Tabs`、`Icon`（单一图标注册表）、`Toast / Banner / ErrorCenter`、`Card / Badge / EmptyState / Spinner`。

#### 面板、列表与触屏适配

用户从资料库进入详情，再返回找下一条时，应当能在原位置继续操作。现有实现把这一过程分到几个共用入口。

- [`DshPanelHeader`](../../tavern-plugin/src/client/ui/primitives.js) 组合返回、标题、说明、帮助和操作区。面板间距、按钮高度和键盘焦点样式由 [`panels.css`](../../tavern-plugin/lib/client-assets/panels.css) 统一提供。窄栏操作区可以换行，栏宽取自面板本身。
- 列表切换到详情时，用 `useDshListReturn` 记录滚动位置和资源标识。为可聚焦的入口设置稳定的 `data-dsh-list-key`，排序后仍可找到原条目。桌面返回时恢复键盘焦点，触屏返回时保留位置，避免唤起软键盘。
- 切换标签或设置分区时，`useDshPanelScroll` 按标签或当前设置对话框保存位置，同时核对会话。内容分批加载时可以补足滚动距离，用户主动滚动后停止恢复。位置只存在当前界面中。
- [`host-theme.js`](../../tavern-plugin/src/client/modules/host-theme.js) 在桌面宽度下设置 `data-dsh-desktop-ui`，排除主指针为粗指针的设备和带 `DshTavernNative` 的移动宿主。结构选择用 `useTavernDesktopUi()`，样式使用同一个标记。触屏复用标题、搜索、开关和列表逻辑，保留原有抽屉、网格与点击范围。

纸上剧场的独立试读页也需要当前书页的颜色。构建脚本 [`paperReadingTokens()`](../../bin/lib/paper-worker.mjs) 只从 `tavern.css` 的两个 `/* @paper-reading-tokens */` 标记之间提取 `dsh.tokens.paper`，避免将侧栏与宿主样式带入试读页。

### 3.4 统一响应式断点与插件/宿主边界

- **三档唯一断点**（由单一 `ViewportController` 维护 `data-dsh-viewport="phone|tablet|desktop"` 与 `data-dsh-input="touch|pointer"`）：
  - `phone`：`< 768px`
  - `tablet`：`768px – 1023px`
  - `desktop`：`>= 1024px`
  - 宽度决定视口档位，`pointer: coarse` 保留触控热区和手势，宽屏触摸设备也沿用触屏控件。
- **插件可选接入原则**：引擎通过 `ctx.tavernUi` 与 `tavernUi.components` + `--dsh-ui-*` 提供统一接入能力，鼓励外部插件复用以获得一致的换肤体验，但暂不对插件内部 UI 施加门禁约束。
- **宿主适配层收敛**：对宿主 DOM 的 `MutationObserver` 和混淆类名适配收口至 `tavern-plugin/src/client/host/`，业务组件不直接耦合宿主内部结构。

---

## 4. 双重防退化基线体系（避免改崩与视觉突变）

为了确保渐进重构过程中“不崩溃、不改坏原 UI”，从 Phase 0 起建立并强制执行两套自动化基线：

1. **静态架构棘轮基线（Ratchet Guard）**：
   - 基线文件：[`config/ui-architecture-baseline.json`](../../config/ui-architecture-baseline.json)
   - 扫描工具：[`bin/ui-architecture-audit.mjs`](../../bin/ui-architecture-audit.mjs)
   - 门禁测试：[`tests/ui-architecture-guard.test.mjs`](../../tests/ui-architecture-guard.test.mjs)
   - 规则：**只减不增**。锁定当前引擎域中各文件的 `!important`、硬编码色值、高 `z-index`（`> 100`）、允许的 CSS 变量前缀集合、插件穿透宿主 API 清单与 `MutationObserver` 数量。每完成一个 Phase，运行 `node bin/ui-architecture-audit.mjs --write-baseline` 下调基线。
2. **运行态浏览器基线（Runtime & Computed-Style Baseline）**：
   - 基线文件：[`config/ui-runtime-baseline.json`](../../config/ui-runtime-baseline.json)
   - 回归测试：[`tests/ui-runtime-baseline-browser.test.mjs`](../../tests/ui-runtime-baseline-browser.test.mjs)
   - 验证维度：
     - **防崩溃**：无头 Chromium 装载真实 `tavern-plugin/lib/client.js`，断言零 `pageerror`、主样式表全部成功注入、`tavernUi.components` 关键原语完好。
     - **防 UI 突变**：在桌面（`1280×800`）与手机（`390×844`）视口下，加载真实 `tavern.css` + `theme.css` + `mod-config.css` + `paper.css`，校验核心表面（App Shell、Button、Modal、Settings Field、Mod Config、Error Center）在 Light / Dark / Paper 模式下的计算样式（背景色、文字色、字号、圆角、边框、可见性）、层级顺序（Modal > Sticky > Base）与零横向溢出（`scrollWidth <= clientWidth`）。

---

## 5. 五阶段渐进治理路线

每个阶段均可独立验证、同步 CLI 体验并单独提交：

| 阶段 | 状态 | 核心目标 | 关键验收门禁 |
|---|---|---|---|
| **Phase 0：立规矩与建基线** | 已完成 | 落盘本规范文档；建立静态棘轮基线与运行态浏览器基线测试 | `ui-architecture-guard.test.mjs` 与 `ui-runtime-baseline-browser.test.mjs` 全绿 |
| **Phase 1：地基收口** | 已完成 | 落地 `@layer` 层序与锚定样式顺序；移除 `dsh-dream-skin` 的 `<head>` 置底 `MutationObserver`；补全 `--dsh-ui-*`/`--dsh-z-*` 并桥接 `--fork-*`；落地唯一 `ThemeController` 与 `ViewportController`；舞台加 `isolation: isolate` | 主样式/皮肤/舞台高 `z-index` 归零；明暗切换与弹窗覆盖无回归；运行态基线全绿 |
| **Phase 2：皮肤层去侵入化** | 已完成 | `paper.css` 显式实现 `--dsh-ui-*` 语义契约；安全剥离 327 处 Tavern 自有组件冗余 `!important`；`dsh-dream-skin` 同步写入 `data-dsh-skin` | `paper.css` 的 `!important` 从 689 降至 362（全引擎 1,719 → 1,393）；运行态基线零漂移 |
| **Phase 3：原语与 Overlay 收敛** | 已完成 | 落地 `ui/primitives.js`（`placeFloating`、`Button`、`Badge`、`Tabs`、`FieldRow`、`Section`）并暴露到 `tavernUi.components`；`tavern.css` 落地首批 `@layer dsh.primitives` 样式；`confirm-dialog.js` 接入 `overlayPush`；清零 `mod-config.css` 14 处 `:not([data-cfg-*])` Hack | 多层弹窗 Esc 逐层关闭正确；`mod-config.css` 伪属性 Hack 门禁清零 |
| **Phase 4：插件收口与移动端合并** | 已完成 | `dsh-web-mobile` 全部 13 处高 `z-index` 替换为 `var(--dsh-z-*)` 并移除 `setTimeout` 抢末位；`tts` / `narrative-damper` / `memory-book` / `STcontext` 统一桥接到 `--dsh-ui-*` | 全引擎高 `z-index` 裸数字彻底清零（32 → 0）；移动端与主题回归全绿 |
| **Phase 5：宿主适配隔离与债务清理** | 已完成 | 建立 `src/client/host/selectors.js` 集中宿主混淆类名与锚点；消除 `card-stage.js` 独立明暗 `MutationObserver` 并统一 `resolveTavernColorScheme`；保留多版本兼容矩阵所需的 `patches/` 补丁 | 宿主适配边界清晰；双基线与契约检查全绿 |
