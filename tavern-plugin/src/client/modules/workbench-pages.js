// A registration can be replaced before its previous owner is disposed.
function createWorkbenchPages() {
  const entries = new Map(),
    listeners = new Set()
  const changed = () => listeners.forEach((fn) => fn())
  function subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  function add(spec) {
    entries.set(spec.id, spec)
    changed()
    return () => {
      if (entries.get(spec.id) === spec) {
        entries.delete(spec.id)
        changed()
      }
    }
  }
  function pages() {
    return Array.from(entries.values())
      .filter(
        (entry) =>
          entry.component &&
          !entry.hidden &&
          typeof entry.title === 'string' &&
          entry.title &&
          entry.id !== 'dsh-tavern:attachment-preview',
      )
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        placement: entry.placement,
        withoutSession: entry.withoutSession,
        render(sessionId, meta, visible = true) {
          const scope = { sessionId }
          const tab = { id: entry.id, type: entry.id, scope, meta }
          return React.createElement(entry.component, { scope, tab, meta, visible })
        },
      }))
  }
  return { add, pages, subscribe }
}
