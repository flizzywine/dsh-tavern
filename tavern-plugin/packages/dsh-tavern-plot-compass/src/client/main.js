/* ------------------------------------------------------------------ *
 * main.js —— 浏览器端挂载点注册（面板 / 输入栏提示条 / 状态卡）与导出
 * ------------------------------------------------------------------ */

function pcRegisterSafely(ctx, label, factory) {
  try {
    const disposable = factory()
    if (typeof disposable === 'function' && ctx && typeof ctx.effect === 'function') {
      try {
        ctx.effect(() => disposable, label)
      } catch {}
    }
    return disposable
  } catch (error) {
    try { console.warn('[dsh-tavern-plot-compass] 挂载点注册失败：' + label, error && error.message) } catch {}
    return null
  }
}

// The host can reuse a surface when switching chats. Give each chat its own
// component lifetime for drafts, subscriptions and callbacks from pending work.
function pcBySession(View) {
  return props => h(View, { ...props, key: String(props.sessionId || props.gameId || '') })
}

const PcSessionPanel = pcBySession(PlotCompassPanel)
const PcSessionDock = pcBySession(PlotCompassComposerDock)
const PcSessionTool = pcBySession(PlotCompassComposerTool)
const PcSessionStatus = pcBySession(PlotCompassStatusSection)

function apply(ctx) {
  const ui = ctx && ctx.tavernUi
  kit = ui?.ui
  if (!ui) return
  pcEnsureStyleInjected()

  function openTrace(target) {
    const workspace = ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null
    if (!workspace || typeof workspace.openSession !== 'function') {
      throw new Error((globalThis.__dshTavernT?.("common.7770fe6e") ?? "当前界面无法打开子代理轨迹。"))
    }
    return workspace.openSession(target)
  }

  // 1) 右侧栏「插件」卡片区 / 标签页：剧情罗盘完整工作台
  pcRegisterSafely(ctx, 'plot-compass: panel', () => ui.registerPanel({
    id: PC_PANEL_ID,
    title: (globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"),
    render: ({ gameId, visible } = {}) => h(PcSessionPanel, { ui, gameId, visible, openTrace })
  }))

  // 2) 输入框尾部工具区（与模型席、提交键同一行）：只放一个图标，不占停靠区的一行。
  //    宿主新版提供 tavernUi.registerComposerTool；旧宿主退回输入框上方的停靠区。
  if (typeof ui.registerComposerTool === 'function') {
    pcRegisterSafely(ctx, 'plot-compass: composer tool', () => ui.registerComposerTool({
      id: PC_PANEL_ID,
      modes: ['play'],
      render: ({ sessionId, busy } = {}) => h(PcSessionTool, { ui, sessionId, busy })
    }))
  } else if (typeof ui.registerComposerSlot === 'function') {
    pcRegisterSafely(ctx, 'plot-compass: composer slot', () => ui.registerComposerSlot({
      id: PC_PANEL_ID,
      modes: ['play'],
      render: ({ sessionId, gameId } = {}) => h(PcSessionDock, { ui, sessionId, gameId })
    }))
  }

  // 3) 酒馆状态页：当前锚定路线概览
  if (typeof ui.registerStatusSection === 'function') {
    pcRegisterSafely(ctx, 'plot-compass: status section', () => ui.registerStatusSection({
      id: 'plot-compass-status',
      title: (globalThis.__dshTavernT?.("common.e515e13e") ?? "剧情罗盘"),
      render: ({ gameId } = {}) => h(PcSessionStatus, { ui, gameId, openTrace })
    }))
  }
}

exports.name = PC_PLUGIN_ID
exports.inject = ['tavernUi']
exports.apply = apply
exports.PlotCompassPanel = PcSessionPanel
exports.PlotCompassComposerDock = PcSessionDock
exports.PlotCompassComposerTool = PcSessionTool
exports.PlotCompassStatusSection = PcSessionStatus
exports.__test = {
  PC_PANEL_ID,
  PC_PLUGIN_ID,
  PC_RESOURCES_TAB_ID,
  PC_PRESET_ARCHETYPES,
  PC_HORIZON_META,
  PC_GOAL_HORIZON_OPTIONS,
  PC_GOAL_RECOMMENDED_LENGTH,
  PC_GOAL_MAX_LENGTH,
  PC_PACE_OPTIONS,
  PC_MODEL_OPTIONS,
  PC_IDLE_TIMEOUT_PRESETS,
  PC_AUTO_UPDATE_PRESETS,
  PC_NOVEL_MODES,
  PC_NOVEL_WEIGHTS,
  pcEmptyCompass,
  pcActiveGoal,
  pcNormalizeGoalLimits,
  pcMeasureGoalLength,
  pcEvalGoalLengthState,
  pcMidPhaseLabel,
  pcActiveCompassSummary,
  pcNormalizeBrainstormMarkdown,
  PcMarkdownText
}
