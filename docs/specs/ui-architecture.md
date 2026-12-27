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
- **主题运行时**由 [AppearanceRuntime](../../tavern-plugin/src/ui/settings/Appearance.tsx) 统一挂载。默认主题在桌面沿用宿主变量，独立移动壳监听系统明暗。纸张与暗色固定配色。酒馆为挂到 `body` 的浮层提供语义变量，仅在酒馆控件和兼容容器内映射宿主别名，避免改写宿主全局明暗状态。
- **持久化**由 [theme-presets.ts](../../tavern-plugin/src/ui/settings/theme-presets.ts) 管理。`localStorage` 键为 `tavern.appearance.v1`，同源窗口通过 `storage` 事件同步。无新记录时沿用旧移动端暗色偏好，原先的浅色和系统模式均使用默认主题。写入失败时本次页面仍可使用临时偏好。
- **回归测试**覆盖[宿主主题与嵌套浮层](../../tests/desktop-theme-browser.test.mjs)、[独立移动端切换与刷新](../../tests/mobile-shell-standalone.test.mjs)及[局内排版与插件刷新](../../tests/mobile-shell-browser.test.mjs)。设置 `TAVERN_MOBILE_SHOTS` 为截图目录可额外遍历三套主题下的 12 个工作台页面。
- **旧前缀退役路径**：`--dsh-tavern-*`、`--fork-*`、`--fk-*`、`--ap-*`、`--bgm-*` 等历史前缀在过渡期统一桥接到 `--dsh-ui-*`，禁止新增任何新前缀。

### 3.3 统一组件原语与 Overlay 协议

基础组件由 `@dsh-tavern/ui` 提供。插件通过 `ctx.tavernUi.components` 使用 `Button`、`Badge`、`Tabs`、`FieldRow` 和 `Section`。`src/client/ui/primitives.js` 负责转换插件参数（如 `warn` → `warning`、`FieldRow.control` → `Field` 子元素），并保留独立的 `placeFloating()` 定位工具。组件样式由 `stylesheet.js` 将组件库 CSS 注入 `dsh.primitives` 层。

- **统一 Overlay 协议**：`Modal`（含 `LargeModal`）、`ConfirmDialog`、`Sheet / Drawer`、`Popover / Menu` 共用唯一 `OverlayManager`（统一 Portal 容器、栈式 `Escape` 关闭、遮罩点击、焦点陷阱与焦点归还）与唯一视口防溢出定位函数 `placeFloating()`。
- **统一基础原语**：`Button`（Primary / Secondary / Ghost / Danger）、`IconButton`、`Input / Textarea / Select`、`Switch / Slider / Segmented / SearchBox`、`FieldRow / SettingsSection`、`Tabs`、`Icon`（单一图标注册表）、`Toast / Banner / ErrorCenter`、`Card / Badge / EmptyState / Spinner`。

### 3.4 统一响应式断点与插件/宿主边界

- **三档唯一断点**（由单一 `ViewportController` 维护 `data-dsh-viewport="phone|tablet|desktop"` 与 `data-dsh-input="touch|pointer"`）：
  - `phone`：`< 768px`
  - `tablet`：`768px – 1023px`
  - `desktop`：`>= 1024px`
  - 宽度决定布局形态，`pointer: coarse` 仅决定触控热区与手势增强。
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
   - 合并 origin/main：tavern.css 的 `!important` 380→395（移动编辑、发送及动效样式），高 z-index 0→1（会话切换遮罩 950）；theme.css 的 `!important` 63→64、硬编码色值 293→294（移动编辑样式）。保留上游功能所需规则，新增发送变量改用 `--dsh-ui-*`。
2. **运行态浏览器基线（Runtime & Computed-Style Baseline）**：
   - 基线文件：[`config/ui-runtime-baseline.json`](../../config/ui-runtime-baseline.json)
   - 回归测试：[`tests/ui-runtime-baseline-browser.test.mjs`](../../tests/ui-runtime-baseline-browser.test.mjs)
   - 验证维度：
     - **防崩溃**：无头 Chromium 装载真实 `tavern-plugin/lib/client.js`，断言零 `pageerror`、主样式表全部成功注入、`tavernUi.components` 关键原语完好。
     - **防 UI 突变**：在桌面（`1280×800`）与手机（`390×844`）视口下，加载真实 `tavern.css` + `theme.css` + `mod-config.css` + `paper.css`，校验核心表面（App Shell、Button、Modal、Settings Field、Mod Config、Error Center）在 Light / Dark / Paper 模式下的计算样式（背景色、文字色、字号、圆角、边框、可见性）、层级顺序（Modal > Sticky > Base）与零横向溢出（`scrollWidth <= clientWidth`）。

---

## 5. 首轮治理路线（历史记录）

下表记录早期治理阶段，与后续 P4 主题和 P5 体验优化的编号独立。旧移动外挂已退役。P5 后的[架构基线](../../config/ui-architecture-baseline.json)为 322 处 `!important`、168 处硬编码颜色和 1 处高层级值。

| 阶段 | 状态 | 核心目标 | 关键验收门禁 |
|---|---|---|---|
| **Phase 0：立规矩与建基线** | 已完成 | 落盘本规范文档；建立静态棘轮基线与运行态浏览器基线测试 | `ui-architecture-guard.test.mjs` 与 `ui-runtime-baseline-browser.test.mjs` 全绿 |
| **Phase 1：地基收口** | 已完成 | 落地 `@layer` 层序与锚定样式顺序；移除 `dsh-dream-skin` 的 `<head>` 置底 `MutationObserver`；补全 `--dsh-ui-*`/`--dsh-z-*` 并桥接 `--fork-*`；落地唯一 `ThemeController` 与 `ViewportController`；舞台加 `isolation: isolate` | 主样式/皮肤/舞台高 `z-index` 归零；明暗切换与弹窗覆盖无回归；运行态基线全绿 |
| **Phase 2：皮肤层去侵入化** | 已完成 | `paper.css` 显式实现 `--dsh-ui-*` 语义契约；安全剥离 327 处 Tavern 自有组件冗余 `!important`；`dsh-dream-skin` 同步写入 `data-dsh-skin` | `paper.css` 的 `!important` 从 689 降至 362（全引擎 1,719 → 1,393）；运行态基线零漂移 |
| **Phase 3：原语与 Overlay 收敛** | 已完成 | 落地 `ui/primitives.js`（`placeFloating`、`Button`、`Badge`、`Tabs`、`FieldRow`、`Section`）并暴露到 `tavernUi.components`；`tavern.css` 落地首批 `@layer dsh.primitives` 样式；`confirm-dialog.js` 接入 `overlayPush`；清零 `mod-config.css` 14 处 `:not([data-cfg-*])` Hack | 多层弹窗 Esc 逐层关闭正确；`mod-config.css` 伪属性 Hack 门禁清零 |
| **Phase 4：插件收口与移动端合并** | 已完成 | `dsh-web-mobile` 全部 13 处高 `z-index` 替换为 `var(--dsh-z-*)` 并移除 `setTimeout` 抢末位；`tts` / `narrative-damper` / `memory-book` / `STcontext` 统一桥接到 `--dsh-ui-*` | 全引擎高 `z-index` 裸数字彻底清零（32 → 0）；移动端与主题回归全绿 |
| **Phase 5：宿主适配隔离与债务清理** | 已完成 | 建立 `src/client/host/selectors.js` 集中宿主混淆类名与锚点；消除 `card-stage.js` 独立明暗 `MutationObserver` 并统一 `resolveTavernColorScheme`；保留多版本兼容矩阵所需的 `patches/` 补丁 | 宿主适配边界清晰；双基线与契约检查全绿 |
