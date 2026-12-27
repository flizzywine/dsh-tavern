function tavernPluginModeTabs(tasks) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter(function (entry) {
      return (
        entry &&
        typeof entry.task === 'string' &&
        entry.task &&
        entry.modeTab &&
        typeof entry.modeTab.label === 'string' &&
        entry.modeTab.label
      )
    })
    .slice()
    .sort(function (a, b) {
      const ao = Number.isFinite(a.modeTab.order) ? a.modeTab.order : Number.isFinite(a.order) ? a.order : 100
      const bo = Number.isFinite(b.modeTab.order) ? b.modeTab.order : Number.isFinite(b.order) ? b.order : 100
      return ao - bo || String(a.task).localeCompare(String(b.task))
    })
}
function tavernSessionUiMode(item, modeTabs) {
  if (!item) return 'play'
  if (groupOfMode(item.mode) === 'play') return 'play'
  const task = typeof item.task === 'string' ? item.task : ''
  if (task && modeTabs) {
    if (
      typeof modeTabs.has === 'function'
        ? modeTabs.has(task)
        : Array.isArray(modeTabs) &&
          modeTabs.some(function (entry) {
            return entry && entry.task === task
          })
    ) {
      return 'task:' + task
    }
  }
  return 'card'
}

async function loadDirectoryModes(rpc) {
  const result = await rpc('listWorkbenchTasks', {})
  return tavernPluginModeTabs(result.tasks).map((entry) => ({
    value: 'task:' + entry.task,
    label: entry.modeTab.label,
  }))
}
