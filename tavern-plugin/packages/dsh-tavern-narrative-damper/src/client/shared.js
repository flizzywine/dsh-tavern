/* ------------------------------------------------------------------ *
 * shared.js —— 面板与宿主之间的常量和小工具（纯函数，方便单测）。
 *
 * 这里的字段名与宿主 lib/domain/narrative-damper.js 的配置逐字一致；面板只发用户真正
 * 改动的那几个字段，校验仍在宿主，非法值会带着 DAMPER_INVALID_CONFIG 回来。
 * ------------------------------------------------------------------ */

// 阈值与超时按宿主的边界收紧，避免出现「界面填了 2 却被静默改成 0.5」的落差。
function tndThreshold(value) {
  const num = Number(value)
  if (!Number.isFinite(num)) return 0.72
  return Math.min(0.95, Math.max(0.5, Math.round(num * 100) / 100))
}

function tndTimeout(value) {
  const num = Number(value)
  if (!Number.isSafeInteger(num)) return 2500
  return Math.min(30000, Math.max(300, num))
}

// 保存成功后喊一声：宿主自己的显示偏好（楼层胶囊的显隐）就是从同一个页面事件重读的。
// 事件名是宿主设置页在用的那个，插件在这里只是第三个作者，不新造一套。
function tndNotifySettingsChanged() {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dsh-tavern-settings-changed'))
  } catch {}
}

// 面板只认 JSON；宿主返回 null 时按「空」处理，而不是当成功。
function tndCall(ui, name, args) {
  return ui.callHost(name, args === undefined ? {} : args)
}
