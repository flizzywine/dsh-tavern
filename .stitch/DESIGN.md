---
name: "DSH Tavern Design System"
description: "面向中文长篇互动叙事与 AI 角色扮演桌面应用的双层多皮肤 UI 设计规范，分离不变的结构组件层与可换肤的语义颜色 Token 契约层。"
---

## Overview

**DSH Tavern（酒馆）** 是一款桌面端互动叙事与 AI 角色扮演应用。界面设计服务于“长时间沉浸式阅读”与“低干扰的多维状态管理”，整体气质应保持**克制、温润、有秩序的书卷与酒馆氛围**，避免冰冷的开发者工具感或过度喧宾夺主的装饰。

为支持产品的多皮肤外观切换功能，本规范严格采用**两层分离架构**：
1. **不变的结构与组件层（Structure & Components Layer）**：所有皮肤共享同一套间距刻度、圆角阶梯、排版层级、按钮/弹窗/卡片/输入框结构及 `z-index` 约定。换肤绝不改变尺寸、布局与交互逻辑。
2. **可换肤的语义颜色 Token 契约层（Themeable Semantic Color Tokens）**：所有界面元素仅引用英文 kebab-case 语义 Token，禁止硬编码色值。不同皮肤仅负责为这组语义 Token 赋值，并确保前景色与背景色满足 WCAG AA 对比度（正文 ≥ 4.5:1，大字号与 UI 控件 ≥ 3:1）。

### 适用范围与独立内容槽边界

- **本规范适用范围**：DSH Tavern 宿主外壳（App Shell）、左侧边栏与历史列表、顶栏与分栏控制、中间对话流与消息工具栏、底部输入 Dock、原生右侧面板（本局设置、Guide、MVU 变量、剧本库/世界书库）、`LargeModal` 大弹窗及所有子插件工作台。
- **独立内容槽（Scope Exclusion）**：人物卡作者自定义的**嵌入式角色状态栏**与**演出舞台内容区**属于独立沙盒内容槽。宿主仅提供克制的容器边框、内边距与滚动裁剪，不强制干涉其内部配色、字体或排版风格。

---

## Colors

本层定义所有皮肤必须实现的语义颜色 Token 契约。下文提供两套官方皮肤的完整映射：**暖纸书卷感（Default / Paper，对应 `light:`）** 作为默认皮肤，以及 **暗夜酒馆（Dark，对应 `dark:`）** 用以验证深色环境下的层级与对比度达标。

- **表面层级（Surfaces）**：通过 `surface-container-lowest` → `surface` → `surface-container-low` → `surface-container` → `surface-container-high` 区分宿主背景、侧边栏、输入区与悬浮卡片，减少对重阴影的依赖。
- **主强调色（Primary）**：暖陶土红棕（Paper 模式）与柔琥珀桃色（Dark 模式），仅用于核心行动号召（CTA）、当前激活 Tab 指示器与叙事对话高亮。
- **语义状态色（Semantic Status）**：`error` / `error-container` 专门用于文件读取失败、上下文超限或网络异常等报错，严禁与普通灰色元数据混用。

```yaml
colors:
  accent: "#CC785C"
  light:
    primary: "#CC785C"
    on-primary: "#FFF9F2"
    primary-container: "#F5E5DE"
    on-primary-container: "#8C422A"
    secondary: "#6F6759"
    on-secondary: "#FFFDF8"
    secondary-container: "#F5F0E8"
    on-secondary-container: "#2E2921"
    tertiary: "#7BA05B"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#EBF2E4"
    on-tertiary-container: "#3B5226"
    error: "#B84038"
    on-error: "#FFFFFF"
    error-container: "#FCEAE8"
    on-error-container: "#8C2620"
    background: "#FAF9F5"
    on-background: "#2E2921"
    surface: "#FAF9F5"
    surface-dim: "#EFEAE0"
    surface-bright: "#FFFDF8"
    surface-container-lowest: "#FFFDF8"
    surface-container-low: "#FAF9F5"
    surface-container: "#F5F0E8"
    surface-container-high: "#EFEAE0"
    surface-container-highest: "#E8E1D5"
    on-surface: "#2E2921"
    surface-variant: "#F5F0E8"
    on-surface-variant: "#6F6759"
    outline: "#A79D8C"
    outline-variant: "#E3DDD2"
    inverse-surface: "#2E2921"
    inverse-on-surface: "#FAF9F5"
    inverse-primary: "#E09379"
    shadow: "#3E3426"
    scrim: "#2E2921"
  dark:
    primary: "#DF8E73"
    on-primary: "#2B140C"
    primary-container: "#4A291E"
    on-primary-container: "#FCE5DC"
    secondary: "#B8B0A2"
    on-secondary: "#26221C"
    secondary-container: "#2C2822"
    on-secondary-container: "#EAE5DC"
    tertiary: "#93B874"
    on-tertiary: "#1B2910"
    tertiary-container: "#28381C"
    on-tertiary-container: "#D8E8C8"
    error: "#F28B82"
    on-error: "#4A120E"
    error-container: "#5C1E19"
    on-error-container: "#FADAD7"
    background: "#171512"
    on-background: "#ECE8E1"
    surface: "#171512"
    surface-dim: "#12100E"
    surface-bright: "#2E2A24"
    surface-container-lowest: "#12100E"
    surface-container-low: "#1C1915"
    surface-container: "#221F1A"
    surface-container-high: "#2A2620"
    surface-container-highest: "#332E27"
    on-surface: "#ECE8E1"
    surface-variant: "#2A2620"
    on-surface-variant: "#A89F91"
    outline: "#736B5E"
    outline-variant: "#38332B"
    inverse-surface: "#ECE8E1"
    inverse-on-surface: "#1C1915"
    inverse-primary: "#CC785C"
    shadow: "#000000"
    scrim: "#000000"
```

> **原版暖纸（Paper）色板锚点**（取自 `dsh-dream-skin/lib/skins/paper.css`）：底面 `#FAF9F5`、浮层 `#FFFDF8`、凹槽/次底 `#F5F0E8`、主文字 `#2E2921`、次文字 `#6F6759`、弱文字 `#A79D8C`、主强调 `#CC785C`（hover `#A9583E`）、状态绿 `#7BA05B`。严禁将底面或面板偏移为粉红色调。

---

## Typography

严格沿用原版 `paper.css` 的真实字体栈，不替换品牌与界面字体：
- **UI 无衬线（`--font-sans`）**：`"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`
- **书卷衬线 / 标题（`--font-serif`）**：`"LXGW WenKai", "Noto Serif SC", "Songti SC", "STSong", "Source Han Serif SC", serif`
- **等宽数据 / 代码（`--font-mono`）**：`"JetBrains Mono", "SF Mono", "SFMono-Regular", Consolas, monospace`

- **品牌资产锁定**：原版 Logo（`tavern-plugin/lib/client-assets/logo.svg`）与“DSH Tavern / 酒馆”品牌锁字保持原样，**严禁替换或重绘**。
- **字号约束**：将现有 149 种散乱字号收敛为以下有限档位；宿主界面最小辅助文字不得低于 `12px`（`label-sm`），长篇叙事正文固定为 `15px`（`body-lg`）。
- **图标系统**：统一图标尺寸（`20px` 用于工具栏，`16px` 用于内联芯片与列表项）与描边粗细，避免混用。

```yaml
typography:
  display-md:
    fontFamily: "LXGW WenKai, Noto Serif SC, serif"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 44px
    letterSpacing: -0.25px
  display-md-mobile:
    fontFamily: "LXGW WenKai, Noto Serif SC, serif"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "LXGW WenKai, Noto Serif SC, serif"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: 0px
  title-lg:
    fontFamily: "Inter, PingFang SC, sans-serif"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: 0px
  title-md:
    fontFamily: "Inter, PingFang SC, sans-serif"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Inter, PingFang SC, sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 25px
    letterSpacing: 0.1px
  body-md:
    fontFamily: "Inter, PingFang SC, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Inter, PingFang SC, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter, PingFang SC, sans-serif"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "JetBrains Mono, SF Mono, monospace"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
```

---

## Layout & Spacing

桌面端采用**三栏工作区布局（Three-Column Shell）**：
- **左侧边栏（固定 `264px`）**：品牌标识、模式切换（游玩 / 卡片）、主 CTA、会话历史滚动区（与底栏之间必须有 `1px` `outline-variant` 分割线与 `12px` 内边距，防止列表贴底裁切）、固定底部设置入口。
- **中间主阅读区（自适应，正文容器 `max-width: 720px` 居中）**：吸顶顶栏与子 Tab 栏必须为下方内容预留 `16px` 顶部安全间距（`scroll-padding-top`），避免章节标题被遮挡；底部输入 Dock 固定悬浮。
- **右侧原生面板（`420px`–`480px`，可折叠）**：承载“本局设置 / 酒馆状态 / 世界书库 / 剧本库”。

所有皮肤严格遵循以 `4px` 为微调步进、`8px` 为基准的间距刻度：

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 24px
```

### 核心组件结构规范（跨皮肤共享）

1. **按钮层级体系（Button Hierarchy）**：
   - `Primary`：实心 `primary` 背景 + `on-primary` 文字，仅用于当前视图最核心的 1–2 个行动（如“开始游玩”、发送消息、保存配置）。
   - `Secondary`：白底或 `surface-container-lowest` 背景 + `1px` `outline-variant` 描边，用于常规功能操作（如“导入人物卡”、“重新生成正文”）。
   - `Ghost`：透明背景 + `on-surface-variant` 文字/图标，悬停呈现 `surface-container-high`，用于工具栏与关闭图标 `×`。
   - `Danger`：实心 `error` 或浅底 `error-container` + `on-error-container` 文字，用于删除存档、清空上下文等不可逆操作。
   - **禁用态**：统一使用 `opacity: 0.45` 且禁用指针事件，禁止使用仅靠微弱灰阶区分的模糊禁用态。

2. **LargeModal 弹窗规范**：
   - 头部左侧为标题（`title-lg`），右侧按「次要/导入操作（Secondary 按钮） + 标准 `×` 关闭图标按钮（Ghost）」排列，**严禁**让“关闭”按钮与“导入”按钮使用相同的实心胶囊样式。
   - 搜索工具栏右侧的列数步进器（`- 6 +`）必须附带网格图标或“列数”微标签。
   - 滚动列表底部必须保留 `24px` 安全留白，并在存在溢出内容时叠加底部渐隐遮罩，消除硬裁切感。

3. **人物卡网格卡片规范（兼容有封面与无封面）**：
   - 禁止在同一网格内混用“底部左对齐白字”与“中央居中黑字”两套模板。
   - 所有卡片统一采用**顶部封面区（`aspect-ratio: 3/4`，无封面时展示语义底色+角色首字徽标） + 底部固定高度信息栏（`surface-container-lowest` 或高对比度半透明深色底条）**。
   - 标题固定左对齐（最多 2 行截断），`...` 更多操作固定在信息栏右侧；左上角状态徽章（`自用`、`重前端`、`测试`）统一使用 `rounded-sm` 紧凑标签。

4. **输入框与原生右侧面板控件**：
   - 输入框统一 `1px` `outline-variant` 描边，聚焦态切换为 `2px` `primary`。
   - 右侧面板的快捷跳转（如 `打开人物卡 ↗`、`打开世界书 ↗`）统一使用带 `surface-container-low` 底色与 `1px` `outline-variant` 描边的紧凑 Chip，增大点击热区。
   - 消息流底部的操作栏精简为 3–4 个高频图标（复制、编辑、分支、重生成）并配备悬停 Tooltip，低频操作收进 `...` 更多菜单。

---

## Elevation & Depth

整体采用**色调分层（Tonal Layers）与极轻轮廓线（Ghost Borders）**构建空间深度，避免重投影带来的视觉噪点：

- 常规分栏与卡片仅使用 `surface-container-*` 色阶差与 `1px` `outline-variant` 描边区分边界。
- 仅在悬浮输入 Dock、下拉菜单与 `LargeModal` 弹窗上使用克制的弥散阴影，配合 `scrim`（40% 不透明度）遮罩背景。
- **统一 `z-index` 层级约定**：
  - `base`: `0`（常规文档流与消息流）
  - `sticky`: `10`（吸顶顶栏、Tab 栏、固定输入 Dock）
  - `dropdown`: `20`（模型选择器、右键/更多菜单、Tooltip）
  - `modal-backdrop`: `30`（弹窗半透明遮罩层）
  - `modal`: `40`（`LargeModal` 与确认弹窗）
  - `toast`: `50`（全局提示与错误通知）

---

## Shapes

圆角阶梯克制收敛，形成清晰的容器嵌套秩序：小标签与徽章用小圆角，输入与按钮用常规圆角，对话气泡、卡片与弹窗用大圆角，胶囊切换器与头像用全圆角。

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 10px
  lg: 14px
  xl: 18px
  full: 9999px
```

---

## Motion & Micro-interaction

动效服务于“流畅的阅读节奏与明确的空间反馈”，避免拖泥带水：

- 按钮悬停、Tab 切换与 Chip 选中等局部状态变化在 `120ms` 内完成。
- `LargeModal` 与右侧面板抽屉的展开/收起采用减速曲线，给予上下文切换以恰当的视觉权重；`prefers-reduced-motion` 开启时自动降级为纯透明度切换。

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

---

## Voice & Content Strategy

界面文案保持现有专业术语的准确性与一致性，同时优化信息呈现层级：

- **保留既有术语**：`完全权限`、`子代理`、`缓存命中`、`MVU 变量` 等现有产品术语保持原样，不强行改名；通过统一的字号、颜色与排版密度控制视觉噪音，保持清晰可读。
- **空状态与死胡同消除**：欢迎首页不得仅保留品牌水印，需提供“继续上次游玩”与“选择人物卡 · 新开游玩”的直接入口；同类工作台会话（如多个 `resources`）需自动附加角色或剧本名称作为副标题区分。
- **错误与异常文案**：如剧本解析出现 `读取失败`，必须使用 `error` 语义色高亮提示，并在行内或悬停浮层中说明具体原因及“重试”入口，不可静默灰显。
