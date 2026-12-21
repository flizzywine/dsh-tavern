# 移动端动效与点击反馈优化方案

日期：2026-12-21
范围：`tavern-plugin/packages/dsh-web-mobile`（移动端 Web 前端）+ `android/native`（原生壳触感通道）
参考系：<https://github.com/ccch1mneyyy/dsh-go>（DSH Go，Flutter 壳 + WebView）
性质：**方案**。本文只描述改法与验收口径，不含已落地的代码改动。

---

## 0. 一句话结论

当前"卡"不是响应慢，而是**动效本身在跟手指抢帧**：按压反馈用 `inset 0 0 0 100vmax` 的 box-shadow（每次点按都触发重绘）、头部芯片按压用 `filter: brightness()`（重绘 + 生成包含块）、抽屉推移每帧带 `scaleY`（每帧重光栅整棵会话树）、两处弹层用 `max-height` 过渡（每帧重排）。而"点击反馈更烂"是**覆盖面问题**：通用按压态只认 8 类 role，插件整卡、抽屉行操作键（真机 16×16）、折叠三角、模式选择器、开关类控件全部落在白名单之外。

dsh-go 的做法可以整套搬过来：**一套 token + 按压只动 transform + 触感在按下瞬间 + 进出场不对称 + 列表入场错开只播一次**。它的 `AppMotion`（`app/lib/ui/theme/motion.dart:20-45`）和 `Pressable`（`app/lib/ui/common/pressable.dart:96-165`）是现成的规格书。

---

## 1. 症状 → 根因映射

| 用户感知 | 真实原因（已核实） | 证据 |
|---|---|---|
| 点一下"顿"一下才动 | 按压态用 `box-shadow: inset 0 0 0 100vmax`，且全局声明 `transition: box-shadow .12s` —— 松手淡出期间每帧重绘该元素整盒 | `styles/base.css.ts:194,196-202` |
| 头部芯片点下去"糊"一下、弹层跳位 | `filter: brightness(.92)`：filter 触发重绘**并生成包含块**，与"宿主弹层挂在芯片里"的既有事实直接冲突 | `styles/layout.css.ts:1427-1430` + 同文件 `:1425-1426` 注释 |
| 抽屉推开时正文发虚 | 中心列过渡带 `scaleY(.96)`，逐帧写 inline `translateX(...) scaleY(...)`：合成层被迫每帧重新光栅化整棵会话树 | `styles/layout.css.ts:503`、`effects/drawer-motion.ts:32` |
| 抽屉推开时输入框跟着漂 | 拖拽/过渡期间祖先带 transform ⇒ `position:fixed` 的座位面板改以该祖先为包含块 | `effects/drawer-motion.ts:32,35` × `styles/layout.css.ts:1361` |
| 滑动列表"黏" | document 级 `touchmove` 常驻且 `passive:false`，iOS 合成器快速滚动路径被关掉 | `effects/sidebar-swipe.ts:1589` |
| 滚动时偶发一帧顿挫 | 滚动锁在捕获阶段监听 `scroll` 并读 `window.scrollX/scrollY`（布局相关读取） | `effects/document-scroll-lock.ts:46-52` |
| 退出面板时"卡一下" | 退场时 `panel.cloneNode(true)` 整棵深拷贝 + 插入 body | `effects/panel-exit.ts:351` |
| 设置/快捷键弹层"闪一下" | 两处 `transition: max-height .2s`，过渡期每帧重排整张卡片 | `styles/layout.css.ts:2332,2591` |
| 某些按钮点了完全没反应 | 通用按压态只覆盖 8 类 role；插件整卡 / 折叠三角 / 模式选择器 / 抽屉行操作键 / FAB 均在白名单外 | `styles/base.css.ts:193` vs `styles/compat.css.ts:140-156`、`styles/misc.css.ts:281-309`（16×16 只在 ≥1024 档生效） |
| 系统"减少动态"开了也没用 | 移动端只认 OS 的 `prefers-reduced-motion`，**不认**全应用单一事实源 `data-dsh-motion="reduced"` | `styles/base.css.ts:223,325,390`、`styles/layout.css.ts:577,585,2390,2766,2834` vs `src/client/gal-stage.js:80-81` |

---

## 2. 现状基线（可复核的事实）

### 2.1 动效总量

| 文件 | transition 声明 | animation 声明 | @keyframes |
|---|---|---|---|
| `styles/base.css.ts` | 10 | 0 | 2（`:406` fade、`:415` sheet-in） |
| `styles/layout.css.ts` | 10 | 9 | 3（`:2682/2694/2729` panel-in/reveal/ghost-out） |
| `styles/compat.css.ts` | 0 | 0 | 0 |
| `styles/misc.css.ts` | 0 | 0 | 0 |

真正在动的只有 **12 条 transition + 5 条 animation**。其中：
- 合成友好（纯 transform/opacity）：10 条 transition + 5 条 animation；
- 触发布局：2 条（`max-height`）；
- 触发重绘：2 条（`box-shadow` 按压、`filter` 头部）；
- 触发重光栅：1 处（`scaleY`）。

时长只有 6 种（`.28/.24/.22/.2/.18/.12s`），缓动只有 5 种，**没有任何 token**。唯一的动效变量 `--mobile-drawer-duration/.motion`（`styles/layout.css.ts:447-449`）只服务抽屉。

### 2.2 缓动引用的一个隐蔽 bug

移动端 12 条 transition 引用 `var(--ds-ease-in-out, ease-in-out)` / `var(--ds-ease-out, ease-in-out)`。这两个变量由宿主定义（实测宿主包内 `--ds-ease-in-out: cubic-bezier(.4, 0, .2, 1)`），本仓不定义——**引用本身有效**。但 `--ds-ease-out` 的 fallback 写成了 `ease-in-out`：宿主若换版本删掉该变量，本意"ease-out"的 6 条会静默退化成 `ease-in-out`，出/进场节奏一起变闷。

### 2.3 已经做得对的地方（不要动）

- 抽屉/面板/暗层三条主线节奏统一在 `.28s`；进场 `.28s`、退场 `.18s`，已经是不对称设计。
- 面板退场用"快照代理"（`panel-ghost-out`）而不是直接卸载，避免动画落在 0×0 空槽（`effects/AGENTS.md`「`panel-exit.ts` 退场是先动画后提交」）。
- 长消息块 `content-visibility: auto` 已实测把 530ms 最差帧降到 33ms（`styles/layout.css.ts:2732-2765`），**不要动**。
- 快捷键弹层刻意瞬时化（`styles/layout.css.ts:2601,2625` 的 `animation:none !important`），是 2026-09-25 报障后的有意决定。

---

## 3. 参考系：dsh-go 的六条可移植原则

dsh-go 是 Flutter 壳 + WebView（`git ls-files '*.go'` = 0，不是 Go 项目）。它的可移植资产集中在四处：

| 资产 | 位置 | 要点 |
|---|---|---|
| `AppMotion` token 表 | `app/lib/ui/theme/motion.dart:20-45,48-60,62-109` | press 90ms / quick 160 / standard 240 / collapse 280 / emphasized 340 / sheetIn 380 / sheetOut 260 / breath 2400；std `cubic-bezier(.4,0,.2,1)`、glide `cubic-bezier(.32,.72,0,1)`、sheetRise `cubic-bezier(.2,.9,.25,1)` |
| `Pressable` 按压语义 | `app/lib/ui/common/pressable.dart:96-165` | 缩到 0.97；滚动区内**延迟 90ms 才显示**、显示后**至少留 90ms**；指针位移超 `touchSlop` 立即取消；按下 150ms 弹簧、松手 320ms/bounce0.45 弹簧回弹 |
| `AppInkGlow` | `app/lib/ui/theme/ink_glow.dart:42-69` | 用一次径向渐变替掉系统 InkSparkle 噪点着色器；大块只照亮 ≤220px |
| `FrameClock` | `app/lib/ui/theme/frame_clock.dart:22-44` | 帧时间戳做 34ms 步长钳制并累计跳过量，卡顿后动画**接着走**而不是跳半路 |
| 列表入场 | `app/lib/ui/common/fade_in.dart:66-99` | 淡入 + 上移 8dp，错开 30ms，**只前 8 项**，首帧后 400ms 窗口内才播 |
| WebView 注入 | `app/lib/ui/web/web_view_page.dart:455-466,964-981` | `<style id>` + `textContent` 比对 + `window.__dshApp` 哨兵，三件套保证幂等 |

**dsh-go 自己没做的**（也是我们的机会点）：它的 `app/assets/web/*` 里 **0 条 `:active`、0 条 `-webkit-tap-highlight-color`、0 条 `touch-action`**，WebView 内容**既没有视觉按压反馈、也没有触感通道**。也就是说 dsh-go 的手感只覆盖它自己的 Flutter 原生控件；网页内容是空白区。我们要做的是把这套语义**下沉到 WebView 内容层**。

---

## 4. 总体设计

三层落地，**每层都可独立发布、独立回滚**：

```
L1 Token 层   一张动效 token 表（时长/曲线/缩放/热区），对齐宿主 --dsh-motion-*
L2 反馈层     按压 = 合成层变换 + 触感在按下瞬间；覆盖所有可点元素
L3 性能层     逐帧路径只留 transform/opacity；非热路径监听降级；合成层按需提升
```

贯穿三层的两条铁律：

1. **只动 transform / opacity**。任何需要 layout 属性（width/height/top/left/max-height）或 filter 的动效一律换成等价的几何方案。
2. **反馈必须保持包含块稳定**。`transform` / `filter` / `will-change: transform` 都会给 `position:fixed` 后代换包含块，而宿主的弹层就挂在芯片、按钮、行里（`styles/layout.css.ts:1425-1426` 已记录这个坑）。

---

## 5. P0 —— 立刻做（收益最大、风险可控）

### P0-1 动效 token 层

**现象**：12 条 transition 硬编码 6 个时长 + 5 种缓动，改节奏要逐条翻。
**根因**：`styles/base.css.ts` 无 token 段；`styles/layout.css.ts:447-449` 的变量只服务抽屉。

**改法**：在 `styles/base.css.ts` 的 `BASE_CSS` 字符串**最前面**加一段 `:root` 变量（不新增文件，`styles/index.ts` 的拼接顺序保持原样——顺序是行为契约，见 `src/client/AGENTS.md`「样式」节）：

```css
:root {
  /* 时长：对齐宿主 --dsh-motion-dur-*，宿主缺变量时落到 dsh-go 的取值 */
  --dsh-ui-motion-dur-press:    90ms;   /* 按压起始 */
  --dsh-ui-motion-dur-instant: 120ms;   /* 淡出/微反馈 */
  --dsh-ui-motion-dur-fast:    160ms;   /* 淡入淡出/图标交叉 */
  --dsh-ui-motion-dur-base:    240ms;   /* 小块展开收起 */
  --dsh-ui-motion-dur-slow:    280ms;   /* 抽屉/面板落位 */
  --dsh-ui-motion-dur-sheet-in: 380ms;
  --dsh-ui-motion-dur-sheet-out: 260ms;
  /* 曲线 */
  --dsh-ui-motion-ease-standard: cubic-bezier(.4, 0, .2, 1);   /* = dsh-go std */
  --dsh-ui-motion-ease-decel:    cubic-bezier(0, 0, .2, 1);
  --dsh-ui-motion-ease-glide:    cubic-bezier(.32, .72, 0, 1);  /* = dsh-go glide */
  --dsh-ui-motion-ease-spring:   cubic-bezier(.2, .9, .3, 1.1); /* = 宿主 --dsh-motion-ease-spring */
  /* 反馈幅度 */
  --dsh-ui-motion-press-scale: .97;      /* dsh-go pressScale */
  --dsh-ui-motion-press-scale-row: .985; /* dsh-go 列表行 */
  /* 触控热区 */
  --dsh-ui-motion-tap-min: 44px;
}
```

随后把 12 条 transition 的硬编码值换成 token，并把 `var(--ds-ease-out, ease-in-out)` 的错误 fallback 改为 `var(--dsh-ui-motion-ease-decel, cubic-bezier(0,0,.2,1))`。

**收益**：节拍一处可调；新增动效有现成契约；与宿主/dsh-go 数值同族，跨端手感一致。
**风险**：低。纯变量替换，选择器与结构保持原样。
**验收**：`grep -n "transition:" styles/*.css.ts` 中不再出现裸 `.NNs`（`visibility 0s linear` 除外）。

---

### P0-2 按压反馈覆盖补齐（"点击反馈更烂"的正面解）

**现象**：插件整卡、折叠三角、模式选择器、抽屉行操作键、FAB、开关类控件点了没反应。
**根因**：通用按压态白名单只有 8 类（`styles/base.css.ts:193`）；抽屉行操作键真机仅 16×16，且 40×40 的提升只写在 `@media (min-width:1024px) and (pointer:coarse)` 档（`styles/misc.css.ts:281-309`），手机档根本没生效。

**改法**（三处，均在 `styles/`）：

```css
/* ① 白名单扩容：补 switch/checkbox/radio/menuitemradio/summary/label/带 tabindex 的可点元素 */
:where(button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"],
       [role="tab"], [role="treeitem"], [role="switch"], [role="checkbox"], [role="radio"],
       a[href], summary, label, [tabindex]:not([tabindex="-1"]))

/* ② FAB 补按压（现在只有 hover，base.css.ts:238-271） */
[data-mobile-nav="fab"]:active { transform: scale(var(--dsh-ui-motion-press-scale)); }

/* ③ 手机档行操作键放大到 40×40（对齐 misc.css.ts:281-309 的 ≥1024 档口径） */
@media (max-width: 1023px) and (pointer: coarse) {
  [data-mobile-nav="frame"] [class*="sessionRow"] [class*="_rowActions"] button,
  [data-mobile-nav="frame"] [class*="sessionRow"] [class*="_rowActions"] [role="button"] {
    width: 40px !important; height: 40px !important;
    min-width: 40px !important; min-height: 40px !important;
  }
}
```

**注意**：折叠三角（`styles/compat.css.ts:140-148`，22×22）与模式选择器（`:152-156`，32px）建议用**伪元素外扩热区**而不是改盒尺寸——改盒尺寸会挤动宿主布局：

```css
[class*="GTtnTq_root"] [class*="_disclosure"][aria-expanded] { position: relative; }
[class*="GTtnTq_root"] [class*="_disclosure"][aria-expanded]::after {
  content: ''; position: absolute; inset: -11px;   /* 22 → 44 */
}
```

**收益**：所有可点元素都有可见反馈；手指点得中。
**风险**：中。白名单扩容会命中宿主更多元素，其中**带弹层后代的按钮**加 transform 会换包含块（见 P0-3 的排除规则）。
**待真机验证**：插件整卡的点击面是 `li[data-plugin-package] button[class*="_cardOpen"]::after`（`styles/layout.css.ts:2643-2657` 的整卡覆盖层），该覆盖层按钮本身是否落在白名单、是否透明无背景，需真机确认后再决定补 `li` 还是补覆盖层。

---

### P0-3 按压反馈换成合成层实现

**现象**：每次点按都掉帧；松手有淡出、按下没动画（iOS 上尤其明显：`base.css.ts:200` 把 `:active` 上的 transition 设为 none，按下瞬时、松开淡出）。
**根因**：`styles/base.css.ts:194-208`：
- 通用 `transition: box-shadow .12s, transform .12s` —— **box-shadow 不是合成属性**，淡出期间每帧重绘元素整盒；
- 按压视觉靠 `box-shadow: inset 0 0 0 100vmax`（宿主背景是渐变/图，`background-color` 会被压住，所以选了 inset 阴影——**这个选型理由要保留**）；
- 缩放只给"图标独占型按钮"（`button:has(> svg:only-child)` / `button[aria-label]:not(:has(>span,>div))`），其余控件按下去只有底色没有"动"。

**改法**（保留 inset 阴影承担"色"，用 transform 承担"动"，并把 box-shadow 从过渡列表里摘掉）：

```css
@media (max-width: 1023px) and (pointer: coarse) {
  @media (hover: none) {
    :where(button, [role="button"], ... 见 P0-2 白名单) {
      /* 只过渡 transform：合成层，不重绘 */
      transition: transform var(--dsh-ui-motion-dur-instant) var(--dsh-ui-motion-ease-standard);
    }
    :where(...):where(:active):where(:not(:disabled, [aria-disabled="true"],
         [aria-selected="true"], [aria-pressed="true"], [aria-checked="true"])) {
      transform: scale(var(--dsh-ui-motion-press-scale));
      /* 色相瞬时切换，不参与过渡 → 零重绘帧 */
      box-shadow: inset 0 0 0 100vmax
        var(--dsw-alias-interactive-bg-active,
            color-mix(in srgb, currentColor 8%, transparent));
    }
  }
}
```

要点：
1. **inset 阴影瞬时切换**（不再 `transition: box-shadow`）——按下瞬间一次重绘，松手无淡出帧。淡出改由 **transform 回弹**（合成层）承担，观感上是"弹回"而不是"褪色"。
2. **排除带弹层后代的元素**：`transform` 会给 `position:fixed` 后代换包含块，而宿主的菜单就挂在触发器里（`effects/AGENTS.md`「`composer-plus-toggle.ts`」记的正是这类"触发器在 Menu 子树外"问题）。已知的两处例外沿用现有决定（`styles/base.css.ts:218-222`：`[data-team-action] > button`、`[data-dsha-lineage-trigger]`），再补 `[role="menuitem"]`、`[aria-haspopup]`、`[aria-expanded]`。
3. iOS 上 `:active` 只在按住期间生效，Android 会粘滞——**加 `@media (hover: hover)` 兜底**（把 `:active` 缩放限制在 `hover:none` 内，已是这样），粘滞问题由"不使用 :hover"策略兜底（现有 `base.css.ts:31-34` 注释已记录 Chromium 粘滞 hover）。

**收益**：点按从"重绘整盒 + 淡出"变为"一次重绘 + 合成层回弹"；按下立刻有形变，松手有回弹。
**风险**：中高。必须真机回归：抽屉会话行、头部芯片、宿主菜单触发器三处最容易被 transform 的包含块语义影响。

---

### P0-4 头部芯片按压去掉 `filter`

**现象**：头部芯片点下去"糊"一下，弹层跳位。
**根因**：`styles/layout.css.ts:1429` `filter: brightness(.92)`。filter 触发重绘**并生成包含块**——而同一段注释（`:1425-1426`）明确记录"头部芯片里挂着宿主的弹层"，按下的瞬间包含块一变，弹层就跳。

**改法**：用 `opacity` 代替 `filter`（opacity 不生成包含块，只生成层叠上下文）：

```css
[data-mobile-nav="frame"] [data-phase] header button:active,
[data-mobile-nav="frame"] [data-phase] header [role="tab"]:active {
  opacity: .82;
}
```

若店主反馈"变淡不像压暗"，退路是给芯片加一层静态 `::after` 遮罩（芯片背景是宿主给的渐变，遮罩要盖在渐变**之上**，只能靠 `background-image` 叠层，**不要**用 `background-color`——会被宿主渐变盖住）。

**收益**：不再重绘，不再换包含块，弹层不跳。
**风险**：低。视觉观感需店主确认。

---

### P0-5 触感在按下瞬间发生（照搬 dsh-go Pressable 时机）

**现象**：点了以后"过一下"才震，且震的是"抬起"而非"按下"。
**根因**：`effects/native-bridge.ts:176-184` 监听的是 `click`（= 抬起），且白名单只有 `button/[role=button]/[role=menuitem]/[role=tab]`，漏掉 `[role=treeitem]`（会话行）与 `a[href]`。

**改法**：原生通道已经现成——`NativeAppBridge.java:411-413` 暴露了 `haptic(kind)`，`HapticSoundEngine.java:466-489` 支持 `tap/press/toggle/detent/tick/threshold/success/error`。把触发点从 `click` 提前到 `pointerdown`，并加 dsh-go 的两道保险（90ms 延迟 + 8px 位移取消）：

```ts
// effects/native-bridge.ts
const PRESS_SLOP_PX = 8
const PRESS_DELAY_MS = 90
let pressTimer = 0
let pressOrigin = { x: 0, y: 0 }

const onPointerDown = (event: PointerEvent): void => {
  const target = event.target instanceof Element ? event.target : null
  if (target === null) return
  if (target.closest('input[type="checkbox"], input[type="radio"], [role="switch"]')) return
  const interactive = target.closest(
    'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [role="menuitem"], [role="tab"], [role="treeitem"], a[href]'
  )
  if (interactive === null) return
  pressOrigin = { x: event.clientX, y: event.clientY }
  pressTimer = window.setTimeout(() => {
    triggerNativeHaptic('press')          // 90ms 后仍按住 → 认定是"点"不是"滑"
  }, PRESS_DELAY_MS)
}
const cancelPress = (event: PointerEvent): void => {
  if (pressTimer === 0) return
  if (Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > PRESS_SLOP_PX) {
    window.clearTimeout(pressTimer)      // 滑开了 → 取消，不震
    pressTimer = 0
  }
}
```

要点：
- **`click` 上的 `tap` 触感保留**（`native-bridge.ts:182`）还是替换？**替换**为 pointerdown 上的 `press`，否则一次交互震两次。开关类仍走 `change` → `toggle`（`:185-190`），滑杆仍走 `detent`（`:194-202`）。
- 触感是原生马达事件，90ms 延迟对马达无感（马达本身有 ~10ms 起振延迟）。
- 浏览器（无原生壳）里 `getNativeBridge()` 返回 undefined，天然降级。

**收益**：按下的瞬间就有反馈——这是"手感"里权重最大的一项。
**风险**：中。`pointerdown` 早于 `click`，若用户在 90ms 内松手仍然会震（符合预期）；但**滚动列表里按下即松手的滑动**可能被误判——所以 90ms 延迟 + 8px slop 两道保险必须都留。

---

### P0-6 抽屉中心列去掉 `scaleY`

**现象**：抽屉推开时正文发虚。
**根因**：`styles/layout.css.ts:503` `transform: translateX(...) scaleY(.96)`，`effects/drawer-motion.ts:32` 逐帧写 `translateX(...) scaleY(${1-.04*amount})`。缩放改变合成层缩放 ⇒ 每帧重新光栅化整棵会话树。

**改法**：只留位移。

```css
/* styles/layout.css.ts:502-503 */
[data-mobile-nav="frame"]:not([data-sidebar-collapsed], [data-mobile-drawer-closing]) > [class*="_centerCol"] {
  transform: translateX(calc(var(--mobile-drawer-side) * var(--mobile-drawer-width)));
}
```
```ts
// effects/drawer-motion.ts:32 —— 只写 translateX
center.style.transform = `translateX(${direction * width * progress}vw)`
```

**收益**：抽屉推移全程零重光栅，正文保持锐利；顺带缓解 P0 表格里"输入框跟着漂"（transform 只剩平移时，fixed 座位的包含块仍会变，但位移量恒定，比"平移+缩放"稳定得多——**座位漂移需单独真机复测**）。
**风险**：中。`scaleY(.96)` 是有意的"抽屉推入时内容后退"纵深感，去掉后视觉变平；可改用 `border-radius`/阴影表达层次（**不要**用 `border-radius` 动画——`styles/layout.css.ts:487-493` 已实测其不可合成、会重绘整张卡）。

---

### P0-7 两处 `max-height` 过渡换掉

**现象**：设置/快捷键弹层开合"闪一下"。
**根因**：`styles/layout.css.ts:2332`、`2591` 的 `transition: max-height .2s` —— max-height 是布局属性，过渡期间每帧重排整张卡片。

**改法**：高度直接落到终值，把"高度的动"改成"位置的动"。

```css
/* 平板档设置面板：保留遮罩淡入（:2388 fade，纯 opacity），面板本体不做高度过渡 */
[aria-modal="true"]:is([data-shortcut-modal="settings"], ...) {
  transition: none;   /* 高度直接落终值 */
}
```

**收益**：弹层开合零重排。
**风险**：低。视觉上从"长高"变成"直接出现"，若不接受可改为只对**内容区**做 `transform: translateY(8px)` 入场（不动面板盒高）。

---

### P0-8 手机档设置面板：入场动画的正确做法

**现象**：手机档设置面板瞬时出现，读作"像另一个界面"。
**根因**：`styles/layout.css.ts:2338-2356` 的注释写明**刻意不加**入场动画：全屏面板上 `translateY(14px)` 会在底边露出一条底层内容；淡入在 #124 里被证实会把还开着的抽屉叠印出来。

**改法**（不违反上述约束）：**不动面板本体，只动面板内部内容**——面板背景不动 → 不会露底边；不动画遮罩 → 不会叠印抽屉。

```css
@media (max-width: 767px) and (pointer: coarse) {
  [aria-modal="true"][data-shortcut-modal="settings"] > * {
    animation: dsh-web-mobile-content-rise var(--dsh-ui-motion-dur-fast) var(--dsh-ui-motion-ease-decel) backwards;
  }
}
@keyframes dsh-web-mobile-content-rise {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: none; }
}
```

**收益**：面板"长出来"而不是"啪地出现"。
**风险**：中。`> *` 选择器可能命中宿主结构里的意外节点，需真机确认；动画只作用在面板内部、不影响遮罩，天然避开 #124 的叠印问题。

---

## 6. P1 —— 紧接着做

### P1-1 减少动态归一到一个事实源

**现象**：应用内"减少动态"开关对移动端无效。
**根因**：全应用已统一到 `:root[data-dsh-motion="reduced"]`（`src/client/gal-stage.js:80-81` 写 `<html>` 属性，并暴露 `window.__dshTavernMotion.isReduced()` + `subscribe()`，`src/client/gal-stage.js:117-125`），但 `dsh-web-mobile` 仍在 9 处使用 `@media (prefers-reduced-motion: reduce)`（`styles/base.css.ts:223,325,390`、`styles/layout.css.ts:577,585,2390,2766,2834`），JS 侧另有 7 处 `matchMedia('(prefers-reduced-motion: reduce)')`（`effects/chat-jump.ts:51`、`effects/sidebar-swipe.ts:962,1030,1043`、`effects/panel-exit.ts:210,272,388` 等）。

**改法**：
- CSS：`@media (prefers-reduced-motion: reduce)` → `:root[data-dsh-motion="reduced"]`（宿主已负责把 OS 偏好同步进去，二者双轨不冲突）；
- JS：新增一个共享判定（放 `core/`，零 DOM 依赖）：

```ts
// core/motion.ts
export function isReducedMotion(): boolean {
  const attr = document.documentElement.getAttribute('data-dsh-motion')
  if (attr === 'reduced') return true
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
```

**收益**：用户的"减少动态"设置在移动端真正生效（无障碍合规）。
**风险**：低。注意 `effects/AGENTS.md` 记录 `sidebar-swipe.ts:961-962` 明确"inline transitions outrank the stylesheet's reduced-motion rule"——JS 侧的判定必须一起改，只改 CSS 会出现"样式关了、手势还在跑"的半吊子。

### P1-2 非 passive 的 document 级触摸监听收敛

**现象**：滑动列表"黏"。
**根因**：`effects/sidebar-swipe.ts:1589` `document.addEventListener('touchmove', onTouchMove, {capture:true, passive:false})` **常驻**；`effects/composer-keyboard-guard.ts:204`、`effects/focus-gesture-guard.ts:170` 的 `touchstart` 未加 `passive:true`。

**改法**：
- `touchstart` 两处补 `passive: true`（都不 preventDefault）；
- `touchmove` 改为**锁轴后才挂、抬手即摘**（锁轴逻辑见 `sidebar-swipe.ts` 的 `tryLock` / `endStroke`）。

**收益**：iOS 恢复合成器快速滚动路径。
**风险**：中。`touchmove` 的挂/摘必须与锁轴状态机严格对齐——**`docs/specs/2026-08-27-sidebar-swipe-gestures.md` 是契约，不可破**。

### P1-3 滚动锁早退

**现象**：滚动时偶发一帧顿挫。
**根因**：`effects/document-scroll-lock.ts:46-52` 在**捕获阶段**监听 `document` 的 `scroll`（命中页面里每个可滚动元素的每次滚动），`pin()` 读 `window.scrollX/scrollY`（布局相关读取）。

**改法**：

```ts
const pin = (): void => {
  const se = document.scrollingElement
  if (se && se.scrollTop === 0 && se.scrollLeft === 0) return   // 早退：不触发布局刷新
  nativeScrollTo(0, 0)
}
```

**收益**：滚动热路径不再每帧触发一次布局读取。
**风险**：低。

### P1-4 观察器去掉 `style` 脏键

**现象**：抽屉拖拽期间每帧产生一批无用 MutationRecord。
**根因**：`effects/reconciler-adapter.ts:76-81` 的 `attributeFilter` 含 `'style'`，而**没有任何任务订阅 `'style'` 脏键**（已逐个核对全部已注册任务的 `scopes`）。

**改法**：从 `attributeFilter` 中移除 `'style'`。

**收益**：拖拽期间少一批记录 + 少一次 observer 回调。
**风险**：低-中。必须逐条核对已注册任务的 `scopes`（清单见 `src/client/AGENTS.md`「已注册任务」），确认没有隐式依赖 `style` 变更的任务。

### P1-5 `will-change` 按需提升

**现象**：常驻合成层白占显存/纹理。
**根因**：`styles/layout.css.ts:328`（折叠态侧栏常驻 `will-change: transform`）、`styles/compat.css.ts:162`（sticky 表头 `!important` 常驻）。

**改法**：改为"拖拽中/关闭中"才提升：

```css
[data-mobile-nav="frame"][data-mobile-drawer-drag] > [class*="_sidebarCol"],
[data-mobile-nav="frame"][data-mobile-drawer-closing] > [class*="_sidebarCol"] {
  will-change: transform;
}
```

**收益**：少两块常驻合成层。
**风险**：中。首次提升会有一次层创建开销（可能反而更卡），需真机 A/B；dsh-go 的做法是同样"只在动时提"。

### P1-6 触控目标补齐到 44px

见 P0-②/③ 的尺寸部分；统一口径：所有可点元素 ≥44×44（dsh-go `dsh_web_phone.css:46-53` 同口径），抽屉内图标 ≥40×40。

---

## 7. P2 —— 打磨项

| 编号 | 项 | 依据 | 做法 |
|---|---|---|---|
| P2-1 | 列表入场错开 | dsh-go `fade_in.dart:66-99` | 淡入 + 上移 8px，错开 30ms，**只前 8 项**，首帧后 400ms 窗口内才播，之后直接就位。目标：会话流、抽屉会话列表 |
| P2-2 | 防跳帧时钟 | dsh-go `frame_clock.dart:22-44` | 帧时间戳做 34ms 步长钳制并累计跳过量，卡顿后动画接着走而非跳半路。Web 等价实现：rAF 里 `t = Math.min(t, last + 34)`。落点 `core/raf-scheduler.ts`（现只有去重，无时间管理） |
| P2-3 | 进出场不对称时长 | dsh-go `motion.dart:35-36` | 进 380ms / 出 260ms；本仓现状面板进 .28s / 出 .28s、会话侧 .18s，可把"退场"统一压到 260ms，感知更快 |
| P2-4 | 抽屉曲线换 glide | dsh-go `motion.dart:60` | `.28s cubic-bezier(.32,.72,0,1)` 替 `ease-in-out`，落位更利落 |
| P2-5 | 入口光晕（ink glow） | dsh-go `ink_glow.dart:42-69` | 用一次径向渐变替掉系统 tap 高亮，触摸点为中心。**注意 z 层级**：必须挂在既有降载块（`styles/misc.css.ts:481-495` 的 `backdrop-filter:none !important` 热控区）同款策略下，否则温控降载失效 |
| P2-6 | 面板退场免深拷贝 | `effects/panel-exit.ts:351` | `panel.cloneNode(true)` 整棵深拷贝是主线程长任务；改为搬真节点 + `content-visibility:hidden` 保留快照语义 |

---

## 8. 验收方法

### 8.1 自动化（新增/扩展）

新增 `tests/mobile-press-feedback.test.mjs`，静态断言（与既有 `tests/mobile-animation-optimization.test.mjs` 同风格）：

1. `styles/*.css.ts` 中不存在 `filter:` 出现在 `:active` 规则里；
2. 按压态的 transition 属性列表里不含 `box-shadow`；
3. `:active` 规则里不含 `transition: max-height`；
4. token 齐备：`--dsh-ui-motion-dur-press/instant/fast/base/slow`、`--dsh-ui-motion-ease-*`、`--dsh-ui-motion-press-scale` 均在 `base.css.ts` 声明；
5. 12 条既有 transition 已全部改用 token（不再出现裸 `.NNs`）；
6. 减少动态统一为 `:root[data-dsh-motion="reduced"]`（移动端包内不再出现 `prefers-reduced-motion` 的 CSS 媒体查询）；
7. `effects/` 内不再有 `document.addEventListener('touchstart', …)` 缺 `passive: true`；
8. 触控目标：抽屉行操作键在手机档 ≥40px、折叠三角热区 ≥44px。

扩展 `tests/mobile-animation-optimization.test.mjs`：
- 把"高频动效只用合成层属性"的扫描范围扩到 `dsh-web-mobile/src/client/styles/`；
- 新增"减少动态单一事实源"用例，把 `dsh-web-mobile` 纳入扫描（当前该用例只扫 `tavern.css` / `theme.css` / 各 mod / dream-skin / fate-dice）。

**回归命令**：`node bin/test-tavern.mjs tests/mobile-press-feedback.test.mjs tests/mobile-animation-optimization.test.mjs tests/mobile-lag-regressions.test.mjs`

### 8.2 真机测量

- **Android**：应用内"高级开关 → 原生性能监控"已开（`android/native/app/src/.../MainActivity.java:761`），`DshTavernNative.getPerformanceSnapshot()` 取帧率/内存/温控快照；配合 `FramePerformanceMonitor.java` 看丢帧分布。
- **目标指标**：抽屉开合 10 次的平均帧时间 < 16.7ms、最差帧 < 33ms（对照 `styles/layout.css.ts:2745-2765` 已有的 530ms→33ms 基线）；列表连续滑动 30s 的 jank 帧占比 < 5%；按压到首帧视觉反馈 < 100ms。
- **iOS Safari**：同样脚本对比 `prefers-reduced-motion` 开/关两档。

### 8.3 手感主观验收（店主视角）

按 P0 顺序逐条做，每条只改一处、真机过一遍：
1. 头部芯片按下去是"压下去"还是"糊一层"？
2. 列表项按下去有没有"缩一下"？
3. 抽屉会话行、插件整卡、折叠三角、模式选择器、开关、发送键分别按一遍，是否都有反馈？
4. 抽屉推开时正文是否还发虚？
5. 抽屉推开时输入框还漂不漂？

---

## 9. 不变量与风险清单

改这些文件时必须守住的既有契约：

| 契约 | 出处 |
|---|---|
| `styles/index.ts` 的 `base → layout → compat → misc` 顺序是行为契约，不得重排 | `src/client/AGENTS.md`「样式」 |
| 移动媒体查询必须与 `MOBILE_QUERY` 同步（`(max-width:1023px) and (pointer:coarse)`） | 同上 |
| 打开的抽屉必须是 `transform: none`（不是等价的 `translateX(0)`） | `src/client/AGENTS.md`「移动端行为与弹层优先级」 |
| 抽屉手势参数与状态机不可破 | `src/client/effects/AGENTS.md:69-70` 指向 `docs/specs/2026-08-27-sidebar-swipe-gestures.md`（**注意：该 spec 文件在当前仓库里不存在**，以 AGENTS.md 的参数描述为准） |
| `panel-exit` 退场是「同拍提交 + 快照代理」，快照挂进 frame（缺失时退回 body）；history 条目必须提前备 | `src/client/effects/AGENTS.md` |
| `viewport-meta.ts` 不得改成 installer | 同上 |
| 依赖方向 `index.tsx → effects → platform → core`；`core/` 零 DOM、零 import | `src/client/AGENTS.md`「分层与依赖」 |
| 新增标记必须有消费者（CSS 选择器或 `querySelector`） | `src/client/AGENTS.md`「选择器与 DOM 标记」 |
| `content-visibility` 长消息块优化不要动 | `styles/layout.css.ts:2732-2765` 实测基线 |
| 快捷键弹层瞬时化是有意决定 | `styles/layout.css.ts:2601,2625`（2026-09-25 报障后拍板） |
| 头部芯片按压不用 position/伪元素（会挪包含块） | `styles/layout.css.ts:1425-1426` |

**最大的单点风险**：P0-3 给所有可点元素加 `transform` 缩放。transform 会给 `position:fixed` 后代换包含块，而宿主的弹层（菜单、选择器、tooltip）就挂在触发器里。**必须**用 `:not([aria-haspopup])` / `:not([aria-expanded])` 排除弹层触发器，并在真机逐个过一遍"打开菜单的那颗按钮"。

---

## 10. 排期建议

| 批次 | 内容 | 风险 | 预计 |
|---|---|---|---|
| 第 1 批 | P0-1（token）、P0-4（头部去 filter）、P1-3（滚动锁早退） | 低 | 半天 |
| 第 2 批 | P0-5（触感时机）、P0-6（去 scaleY）、P1-2（passive） | 中 | 1 天 + 真机 |
| 第 3 批 | P0-3（按压合成层）、P0-2（覆盖补齐） | 中高 | 1-2 天 + 真机 |
| 第 4 批 | P0-7、P0-8、P1-1、P1-4、P1-5、P1-6 | 中 | 1 天 |
| 第 5 批 | P2 全部 | 低-中 | 按需 |

---

## 附录 A：dsh-go → 本仓 可移植条目对照

| dsh-go | 位置 | 本仓落点 |
|---|---|---|
| `AppMotion` token 表 | `app/lib/ui/theme/motion.dart:20-45` | `styles/base.css.ts` 顶部 `:root`（P0-1） |
| 按压 0.97 + 150ms 弹簧 | `app/lib/ui/common/pressable.dart:36,156` | `:active{transform:scale(var(--dsh-ui-motion-press-scale))}`（P0-3） |
| 90ms 显示延迟 + 90ms 最短可见 + slop 取消 | `pressable.dart:103-116,159-165` | `effects/native-bridge.ts` 的 pointerdown 逻辑（P0-5） |
| 触感一次触摸一拍 | `app/lib/feel/feel.dart:359-363` | 保留 `native-bridge.ts` 的 `click` 兜底 + pointerdown 主路径去重（P0-5） |
| 触感分档（select/touch/change/outcome） | `app/lib/feel/feel_patterns.dart:61-125` | 现有 `HapticSoundEngine.java:466-489` 的 `tap/press/toggle/detent/threshold` 已够用 |
| 抽屉只动 transform + will-change | `app/assets/web/dsh_web_phone.css:123-125` | `styles/layout.css.ts:503` + `effects/drawer-motion.ts:32`（P0-6）+ P1-5 |
| 遮罩淡入 .24s ease-out | `dsh_web_phone.css:163,391-395` | 现有 `frame::after` opacity .28s（`styles/base.css.ts:384`），压到 240ms 即可 |
| 列表错开 30ms / 只前 8 项 / 400ms 窗口 | `app/lib/ui/common/fade_in.dart:66-99` | P2-1 |
| 防跳帧 34ms 步长钳制 | `app/lib/ui/theme/frame_clock.dart:22-44` | `core/raf-scheduler.ts`（P2-2） |
| 进 380 / 出 260 不对称 | `app/lib/ui/theme/motion.dart:35-36` | P2-3 |
| 44px 触控热区 | `app/assets/web/dsh_web_phone.css:46-53` | P0-2 / P1-6 |
| 注入幂等三件套 | `app/lib/ui/web/web_view_page.dart:455-466` | 本仓已是单 `<style data-plugin>` 注入（`src/client/index.tsx:140-147`），无需改 |
| reduced-motion 双轨 | `app/lib/ui/ui/theme/app_theme.dart:140-145` + CSS | P1-1 |

## 附录 B：dsh-go 明确**没有**做、我们必须自己补的

1. `app/assets/web/*` 内 **0 条** `:active` / **0 条** `-webkit-tap-highlight-color` / **0 条** `touch-action` → WebView 内容无视觉按压反馈（本仓有，但覆盖面窄）。
2. `app/lib/ui/web/*.dart` 内 **0 处** `Feel`/`Haptic` 调用 → WebView 内容无触感通道（本仓有 `native-bridge.ts`，但触发时机是抬起）。
3. 无 `prefers-reduced-motion` 与应用内开关的双轨（本仓只有 OS 偏好）。
4. 无按压延迟/slop 取消（本仓也缺，但本仓有原生触感通道，补起来比 dsh-go 容易）。

---

## 附录 C：实施记录（2026-12-21 已落地）

本节记录实际落地的改动，以及与上文方案**不一致**的地方（以本节为准）。

### 已落地

| 编号 | 落地位置 | 做了什么 |
|---|---|---|
| L1 token 层 | `styles/base.css.ts` 顶部 | `--dsh-ui-motion-dur-*` / `--dsh-ui-motion-ease-*` / `--dsh-ui-motion-press-scale*` / `--dsh-ui-motion-tap-min`；12 条硬编码时长全部换成 token；`--ds-ease-out` 的错误 fallback 一并修正 |
| L2 减少动态双源 | 同上 + `platform/motion.ts` | token 表在 `@media (prefers-reduced-motion: reduce)` 与 `:root[data-dsh-motion="reduced"]` 两处同时归零；CSS 里 7 个原有 reduce 块各补一份属性选择器孪生块；JS 侧统一走 `isReducedMotion()` / `reducedMotionQuery()`（chat-jump、sidebar-swipe） |
| L3 按压反馈重做 | `styles/base.css.ts` | ①「动」改由 **`scale` 独立属性**承担（不是 `transform`：独立属性与宿主的 `transform` 叠加，不会把宿主自己的 rotate/translate 顶掉）；②`box-shadow` 从过渡列表里摘掉，色相瞬时切换，松手回弹交给合成层；③白名单扩到 switch/checkbox/radio/summary/label/tabindex；④行与菜单项用 .985、图标键用 .94；⑤带弹层的宿主（`[aria-haspopup]` / `[aria-expanded]` / 头部芯片）不参与缩放，只保留底色 |
| L4 FAB 按压 | `styles/base.css.ts` | 之前只有 `:hover`，手机上等于没有反馈 |
| L5 头部芯片去 filter | `styles/layout.css.ts` | `filter: brightness(.92)` → `opacity: .82`（filter 会生成包含块，宿主弹层挂在芯片里，按下会跳位） |
| L6 抽屉去 scaleY | `styles/layout.css.ts` + `effects/drawer-motion.ts` | 中心列的 `scaleY(.96)` 与逐帧的 `scaleY(...)` 全部去掉，只留平移——原来每帧重光栅整棵会话树，正文发虚 |
| L7 弹层去 max-height | `styles/layout.css.ts` | 设置面板与快捷键卡片的高度过渡改为直接落终值，不再逐帧重排 |
| L8 手机档设置面板入场 | `styles/base.css.ts` + `styles/layout.css.ts` | 新增 `dsh-web-mobile-content-rise`：只动面板**内部内容**（8px 上移 + 淡入），面板本体与遮罩都不动，避开 #124 的抽屉叠印与「底边露底」两条既有约束 |
| L9 触控热区 | `styles/compat.css.ts`、`styles/layout.css.ts` | 抽屉会话行操作键 16×16 → 40×40（手机 + 平板竖屏两档，图标仍 16px）；折叠三角 22×22 → 44×44 命中盒；模式选择器 → 44×44 命中盒；文件分享两键 → 44×44 命中盒。视觉尺寸一律保持原样，热区走伪元素外扩 |
| L10 触感时机 | `effects/native-bridge.ts` | 触感改到 **pointerdown**（按下即有），覆盖会话行（treeitem）、选项、菜单单选、链接、summary；「不在可滚动祖先里的控件」才即时反馈，列表里的行仍走 click（避免一次滑动几十下马达）；一次触摸一拍，按下已震过就不再补 |
| L11 滚动热路径 | `effects/sidebar-swipe.ts`、`effects/document-scroll-lock.ts` | document 级 `touchmove`（非 passive）改为**锁轴时才挂、笔画结束就摘**；两处 document 级 `touchstart` 补 `passive: true`；滚动锁的捕获监听按事件来源分流，区域内滚动不再触发 `scrollX/scrollY` 读取 |
| L12 观察器瘦身 | `effects/reconciler-adapter.ts` | `attributeFilter` 去掉 `style`——已逐个核对全部已注册任务的 scopes，没有一个订阅 `style`，抽屉拖拽每帧白付的 MutationRecord 消失 |
| L13 曲线与节奏 | `styles/layout.css.ts` | 抽屉推移改用 glide 曲线 `cubic-bezier(.32,.72,0,1)`；面板进/出与遮罩淡入统一走 token |

### 与上文方案不一致的地方

1. **按压用 `scale` 而不是 `transform`**。方案写的是 `transform: scale(.97)`；落地改成独立属性 `scale`。原因：`transform` 会顶掉宿主同一元素上的 transform（宿主的 chevron 是 rotate(45deg)），而 `scale` 与 `transform` 叠加，互不干扰。代价：独立属性同样会生成包含块，所以带弹层的宿主（`aria-haspopup` / `aria-expanded` / 头部芯片）被显式排除。
2. **触感的"按下即给"带了滚动保护**。方案写的是无条件 pointerdown；落地改成「不在可滚动祖先里才即时」，否则滑动列表时每根手指经过一行就震一下。
3. **灯箱缩放没有接减少动态**。方案把它列为缺口；实测它是 pinch/pan 的直接操纵（用户手指驱动），不是可替代的装饰性动效，减动效开关不应该让用户失去缩放能力。保持原样。
4. **没有做的**：P1-5（will-change 按需提升）、P2-1（列表入场错开）、P2-5（ink glow 光晕）、P2-6（面板退场免深拷贝）。理由分别是：前两项需要真机 A/B 与宿主列表结构的改动；ink glow 需要动 z 层级（与既有降载块冲突）；面板深拷贝那一处属于**退场**路径，改动风险高于收益，留到下一轮单独处理。

### 验收

- 新增 `tests/mobile-press-feedback.test.mjs`：第一轮 11 条用例（10 条静态断言 + 1 条真机浏览器用例：按住按钮读到 `scale=0.97`、过渡属性含 `scale`、底色为 inset；应用内开关与 OS 偏好各自把缩放与时长归零）；后续轮次追加后当前共 14 条。
- `tests/mobile-animation-optimization.test.mjs`：沙箱补 `isReducedMotion`（源码改走共享判定）。
- 全量移动端用例：115 条，91 通过 / 22 失败——22 条与改动前逐条一致（改动前 104 条、80 通过 / 22 失败），**零回归**；22 条失败是本机环境既有失败（输入法几何、dsh-go 兜底手势等），与本次改动无关。
- 产物：`node bin/build-web-mobile.mjs --check` 通过。

---

## 附录 D：第二轮（2026-12-21 晚）——真机验证后的返工与热点收敛

第一轮改完没有停在"测试绿了"：把**真实应用**（`http://127.0.0.1:3081`，390×844 触屏仿真）
跑起来逐项验证，抓到一处**自己引入的回归**，并借审计把每帧的布局读收敛掉。

### D1 真机抓到的回归：头部按钮按下去不缩放

第一轮写的排除规则是 `:where([aria-haspopup], [aria-expanded], [data-phase] header button, [data-phase] header [role="tab"])` —— 意图是放过「芯片里挂着弹层」的那几颗，实际把**整个头部的按钮**都圈了进去：抽屉开关、Files 按钮按下去只有底色、没有缩放。真机按住读取计算样式才暴露（合成 CSS 测试全绿）。

改法：排除只认触发器自己带的 ARIA 属性（`aria-haspopup` / `aria-expanded`），不再按位置判定；头部那颗 `opacity: .82` 的压暗同步收窄到「带弹层的宿主 + role=tab」，普通头部按钮交给通用按压规则（缩放 + 宿主自己的背景），免得一次按下叠两份信号。

新增回归断言（`tests/mobile-press-feedback.test.mjs`）：排除规则必须按 ARIA 判定、不得按头部位置判定。

### D2 每帧布局读收敛（三处）

| 位置 | 原状 | 改后 |
|---|---|---|
| `effects/native-bridge.ts` 触感判定 | 每一层祖先都读 `scrollHeight/clientHeight/scrollWidth/clientWidth`（6 层 = 24 次布局读，首次点按把整棵树的布局逼出来） | 先问样式（`getComputedStyle` 的 `overflow`，不触发布局），只有 `auto/scroll/overlay` 的祖先才读布局；祖先层数放到 12 |
| `effects/chat-jump.ts` ResizeObserver | 流式输出时 chat 每来一个 token 涨一截 → 每帧触发 `measure()`（读 7 处几何 + 写 `cluster.style.top`） | 按触发者分流：只有 chat 变高时走轻路径（只重算「四颗键放不放得下」，2 次读），带子上下沿变了才整量 |
| `effects/native-bridge.ts` 横向滚动条渐隐 | 每个 scroll 事件读 3 处几何 | 按帧合并，一次滑动只读一次 |

### D3 面板退场整棵深拷贝：**查清后决定不动**

`effects/panel-exit.ts` 的 `freezePanel()` 用 `panel.cloneNode(true)` 整棵拷贝进 ghost 容器，退场动画跑在拷贝上。是真实的大头，但这一轮**不改**：

- 拷贝本身只是分配，真正的代价是拷贝**不在 frame 内** → 拿不到 frame 作用域的 `content-visibility` 优化 → 文档预览面板（实测 2.3 万节点）退场要全量布局；
- 推荐方案（搬真节点 + 给 React 的 `removeChild` 打补丁）与本仓既有规矩「宿主 React 节点禁搬」直接冲突（#104 的先例），且本仓**没有任何测试覆盖这条路径**（上游的 `tests/panel-exit-animation.test.ts` 没随包进仓）；
- 收益未量化（面板子树节点数在本仓没有测量）。

→ 留在下一轮，且必须先有真机测量再动手。

### D4 顺带订正了一条过期契约

`src/client/effects/AGENTS.md` 里 `panel-exit.ts` 那条写的是「退场是先动画后提交：挂 `data-mobile-panel-leaving` → `dsh-web-mobile-panel-out`（220ms）→ animationend 之后才 selectPanel()」。核对代码后确认：**代码里早已没有这两个标记**，现行形状是「同拍提交 + 快照代理」。这条过期文案误导了本方案的第一版（附录 C 之前都按它推理），已按代码订正，并记下两个作废的旧形状与各自的失败原因，避免后人再试回去。

### D5 本轮验收

- 真机（移动仿真）验证：抽屉开关按住时 `scale` 走到 0.94（图标键档），抽屉开合三态正确（收起 / 滑入中 / 全开 / 收回），无新增控制台错误；
- 移动端全量用例：143 条 → 119 通过 / 22 失败，22 条与改动前逐条一致，**零回归**；
- `node bin/build-web-mobile.mjs --check` 通过。

---

## 附录 E：第三轮（2026-12-21）——panel-exit 量化后动手 + will-change 核实

### E1 先量化，再决定动不动

方案里 P2-6「面板退场免深拷贝」原本被我判成「风险高于收益，留到下一轮」。这一轮先把它量化了。

真机（390×844 触屏仿真）上复刻 `freezePanel()` 的动作，5 次取中位：

| 动作 | 耗时 |
|---|---|
| 整页强制布局基线（这台无 GPU 的慢环境） | ~110ms |
| 挂一个**空** ghost 到 body + 强制布局 | 120.6ms |
| 挂带**拷贝**的 ghost 到 body + 强制布局 | 126.5ms ⇒ **边际 5.9ms** |
| 挂带**拷贝**的 ghost 到 **frame** + 强制布局 | 121.9ms ⇒ **边际 2.2ms** |

两个结论：

1. **拷贝本身不是主因**（`cloneNode(true)` 只花 0.6ms），主因是**拷贝要整棵布局**；
2. **快照挂哪儿**决定这笔布局有多贵：挂在 body 上它落在 frame 作用域之外，长会话的 `content-visibility` 规则一条也吃不到；挂进 frame 后同样的内容只花 1/3（面板越大差距越大）。

于是改了 `freezePanel()`：快照挂进 frame（拿不到 frame 时退回 body）。安全性实测过：

- frame 的 `transform: none` / `will-change: auto` / `filter: none` / `isolation: auto` / `contain: none` / `z-index: auto` ⇒ **不产生层叠上下文**，快照的 z-index 仍是根上下文里的 1200；
- frame 的 `overflow: clip` **不裁剪** fixed 后代（fixed 的包含块是视口）——中心/四角/底部三点命中测试都落在快照上；
- 挂 frame 而不是中心列：中心列在抽屉移动时带 transform，会变成 fixed 快照的包含块；
- 清理走 `el.remove()`，与父节点无关，`finishGhost()` 无需改动。

附带收益：挂在 body 上的拷贝**拿不到 frame 作用域的规则**，快照可能与它替换掉的面板长得略有不同；挂进 frame 后两者一致。

新增 `tests/mobile-panel-ghost.test.mjs` 钉住这三条。

### E2 will-change 按需提升：核实后判定**两处都是承重件，不动**

| 位置 | 结论 |
|---|---|
| 折叠态抽屉的 `will-change: transform`（`layout.css.ts`） | 承重：「两拍展开」靠它保持合成层，去掉会回到 2026-10 修掉的首帧排版卡顿 |
| 会话检查器 sticky 表头的 `will-change: transform !important`（`compat.css.ts`） | 承重：sticky 表头不提升合成层，滚动时会每帧重绘 |

顺带验证了 `will-change: transform` 与 `transform` 一样会**生成包含块**（Chromium 实测：fixed 子元素从 x=10 跳到 x=310），这也是为什么打开态抽屉必须 `transform: none` 且不留 `will-change` —— 现有规则已经满足。

### E3 本轮验收

- 移动端全量 146 条 → 122 通过 / 22 失败，与改动前逐条一致，零回归；
- `node bin/build-web-mobile.mjs --check` 通过。

---

## 附录 F：第四轮（2026-12-21）——主客户端的按压反馈 + 两个被顺手挖出来的洞

这一轮的起点是「外壳已经修好了，主客户端呢」。审计给了 20 条触屏缺口清单，但**逐条核过之后大部分站不住**：

| 审计列的缺口 | 核实结果 |
|---|---|
| `.dsh-tavern-worldbook-row`（li role=option） | 语义元素 → 外壳的白名单已覆盖 |
| `.dsh-tavern-side-row`（div） | 这一行**自己不可点**，点击落在内层 `.dsh-tavern-side-row-main` 按钮上 → 外壳已覆盖 |
| `.dsh-tavern-card-grid-item`（div） | 同上，点击在内层 `.dsh-tavern-card-grid-open` 按钮上 |
| `.dsh-tavern-story-transcript-row` | 只用于 error/loading 行，不可点 |
| `.dsh-tavern-settings-switch`（label） | label 在外壳白名单里 |
| `.dsh-tavern-mobile-tab-item` | 自身不可点（内层是按钮） |

可靠的判据不是「CSS 里有没有 `:active`」，而是「**元素自带 onClick 且没有语义 role**」。按这个判据扫出 41 处，剔掉弹层宿主 / 背景遮罩 / 菜单 / 弹窗面 / 拖拽面，剩下 **12 个真缺口**：

`.dsh-tavern-settings-row`、`.ap-cg-compose`、`.ap-pack-row`、`.ap-cast-voice-go`、`.ap-switch-row`、`.fork-cfg-drop`、`.dsh-tavern-wblib-row`、`.dsh-ctx-waffle-cell`、`.dsh-tavern-history-manager-row`、`.dsh-wbd-entry-row`、`.dsh-tavern-wbsw-switch`、`.dsh-tavern-wbsw-row`

### F1 主客户端按压反馈（`theme.css` 末尾）

做法与外壳一致（scale 独立属性 + inset 底色 + 宿主令牌 + `:where()` 零特异度 + 排除弹层宿主/拖拽面），另外补一块「**外壳不在场**」的语义元素覆盖：`≥1024 粗指针`（宽屏触屏平板/桌面触屏）与 `粗指针 + hover:hover`（混合设备）——这正是外壳那条 `(max-width:1023px) and (pointer:coarse)` + `(hover:none)` 门控之外的两档。外壳在场时两套规则都是 `:where()`、特异度相同，后注入的外壳样式表胜出，**不会出现两套缩放相乘**。

### F2 顺手挖出来的洞一：系统「减弱动效」一直没人认领

2026-12-04 的单一事实源迁移把全仓 CSS 里的 `@media (prefers-reduced-motion: reduce)` 换成了 `:root[data-dsh-motion="reduced"]`（`tests/mobile-animation-optimization.test.mjs` 至今钉着这条：**theme.css 只允许剩一条系统媒体查询**）。但写这个属性的 `syncDshMotionAttribute()` **只认应用内开关**——系统偏好开着、应用内没开时，动画照旧全跑。也就是说那次迁移让系统偏好**一度无人认领**。

修法保持「单一事实源」不变，只多一个输入：应用内开关**或**系统偏好，任一成立即为 reduced，并监听系统媒体查询变化。实测（patch `matchMedia` 后加载真实应用）：`<html data-dsh-motion="reduced">` 正确落下 ✓。

### F3 顺手挖出来的洞二：我第一轮的规则顶掉了宿主自己的 transition

第一轮给所有按钮写了 `transition: scale …`。查宿主包（`~/.dsh-tavern/runtime/.../dsh-client-ui-*`）发现它给按钮带了 `transition: background-color .1s` / `color .1s` / `opacity .1s` —— **`transition` 简写会替换整张列表**，我那条规则等于把宿主的悬停/选中淡入全废了（变成瞬变）。

修法：**基态不写 `transition`**（宿主列表原样保留），只在 `:active` 里写 `scale` 的 90ms —— 按下有 90ms 的合成层缩放，松开瞬时回位。这同时更贴合店主 2026-11-05 的原话「按下当帧就到位」。

### F4 本轮验收（真实应用，390×844 触屏仿真）

- 外壳按钮按住：`scale` 走到 0.94 档、`transition-property: scale` ✓
- 主客户端非语义元素（设置行 div）按住：`scale` 走到 0.97 档 + 宿主自己的 active 阴影 ✓
- 拖拽面 `.ap-still-canvas` 按住：无缩放（已排除）✓
- 系统减弱动效：`<html data-dsh-motion="reduced">` 正确落下 ✓
- 用例：移动端 14 条按压相关全绿；主客户端相关 133 条里 4 条失败，逐条核对为**改动前既有失败**（`card-runtime-lifecycle` 的人物卡读取，与动效无关）。

---

## 附录 G：第五轮（2026-12-21）——用 CPU profile 找剩下的热点

前四轮改的是「看得见的动效」。这一轮换方法：不猜，直接给真实应用装 **CDP Profiler**，
对「打开抽屉 / 关闭抽屉」采样，看时间到底花在哪。

### G1 profile 出来的三笔账

| 热点 | 自耗时 | 归属 | 处置 |
|---|---|---|---|
| `frameRtl` | **113ms**（关闭抽屉那一下） | **我们的** `sidebar-swipe.ts` | 已修：方向按笔画缓存 + 惰性读取 |
| `measure` | 114ms（打开）/ 44ms（关闭） | 我们的 `chat-jump.ts` | 已修：拖动期尾随去抖 |
| `focus` | 115-123ms ×2 | **宿主的** `focusWithoutRing`（React layout effect 里调原生 focus） | 不动：宿主行为，且会牵扯宿主无障碍语义 |
| `(program)` | 442-1056ms | 浏览器内部（样式/布局/绘制/GC） | 这台无 GPU 的慢机器上，整档布局本身就要 ~110ms，属于环境地板 |

### G2 `frameRtl` 为什么这么贵

`frameRtl()` 读 `getComputedStyle(frame).direction` —— **getComputedStyle 会逼出整档样式重算**。而它作为**实参**在每次 `pointerup` 上求值：竖直滑动（最常见的滑动）在 `endStroke` 里会走 `!wasTracking` 早退，方向压根用不到，那 110ms 的样式重算却是白付的。

改法两处：
1. **按笔画缓存**（`strokeDirection()`）：方向在一笔笔画内不会变，问一次就够；新笔画开始（`beginStroke()`）时丢弃（`reset()` 不再清，避免 `endStroke` 分类时缓存已被清掉）。
2. **惰性读取**：`endStroke` 的 `rtl` 形参从 `boolean` 改成 `() => boolean`，`tryLock` 也在确认横向锁轴后才求值；竖直滑动与早退路径一次样式重算都不付。

实测：关闭抽屉那一下的 profile 里 `frameRtl` 条目消失，该次交互总时长 830ms → 697ms。

### G3 `measure` 在抽屉动画里每帧逼出一次额外布局

`chat-jump` 的四颗键靠 `measure()` 定位（读 7 处几何 + 写 `cluster.style.top`）。抽屉推移时滚动区每帧都在变 → ResizeObserver 每帧触发 → 而此刻布局是脏的（动画正在写 inline transform）→ 那 7 处读每帧逼出一次**额外**的整档布局。

改法：拖动期**尾随去抖**（120ms），动画期间不量，停下来后量一次。cluster 是侧边四键，晚一帧无感；显隐（`data-mobile-nav-available`）同理。

### G4 这一轮的方法论

前三轮是「读代码找问题」，这一轮是「先量再改」：两次改动都是 profile 直接指出来的（113ms / 114ms 的具体函数），而不是推测。省下的三次提交（panel-exit 免拷贝、will-change 按需、ink glow）也都是因为**先量/先核实**才没做成——panel-exit 量出来的边际成本只有 5.9ms（省下的是「挂哪儿」那 3.7ms，不是「别拷贝」）；will-change 两处核实后确认都是承重件。

### G5 剩下的两个观察（留给下一轮，没动手）

1. **Live2D 头像在抽屉打开时仍在渲染**：profile 里 `texImage2D` 74ms、`readPixels`/`bufferData` 来自宿主自带的 `live2dcubismcore.min.js`（不是插件的 stage）。抽屉盖住了舞台，但头像的渲染循环是否随「被遮挡」停下，未确认——插件的 `skin-overlay-player` 已有 idle 24fps 降频（既有优化），宿主那只 Cubism 不在插件管辖内。要么找到宿主的暂停接口，要么认了。
2. **`focus` 115-123ms ×2 归属宿主**：`focusWithoutRing` 在 React layout effect 里调原生 focus，浏览器原生 focus 会带一次布局/滚动。插件的 `focus-gesture-guard` 只拦「不是手势触发的文本聚焦」，宿主这次聚焦的目标不是文本框，规则不拦。动它会碰宿主无障碍语义，本轮不碰。
