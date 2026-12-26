/* ------------------------------------------------------------------ *
 * main.js —— 挂载点：侧栏「插件」里的叙事阻尼器面板。
 *
 * 宿主设置里不再有这一页；面板随插件启停，读写走本插件的宿主半（lib/index.js）。
 * ------------------------------------------------------------------ */

function tndRegisterSafely(ctx, label, factory) {
  try {
    return factory()
  } catch (error) {
    try { console.warn('[dsh-tavern-narrative-damper] 挂载点注册失败：' + label, error && error.message) } catch {}
    return null
  }
}

function apply(ctx) {
  const ui = ctx && ctx.tavernUi
  kit = ui?.ui
  if (!ui || typeof ui.registerPanel !== 'function') return
  tndEnsureStyle()
  tndRegisterSafely(ctx, 'narrative-damper: panel', () => ui.registerPanel({
    id: 'narrative-damper',
    title: (globalThis.__dshTavernT?.("common.55081499") ?? "叙事阻尼器"),
    // 面板挂在某一局下时带 gameId：开关只记住这一局，不带时读写全局默认。
    render: ({ gameId } = {}) => h(TndPanel, { ui, gameId })
  }))
}

exports.name = 'dsh-tavern-narrative-damper'
exports.inject = ['tavernUi']
exports.apply = apply
exports.TndPanel = TndPanel
exports.TndField = TndField
exports.__test = { tndThreshold, tndTimeout }
