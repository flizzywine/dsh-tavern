// Sessions service shape on supported hosts (>=0.2.2-rc.1): there is no
// `ISessions.open`/`clear` and no `SessionListState.current`; selection lives in
// per-session `retainedBy` counters (dsh-api-session-controller
// `projectList()`; dsh-client-ui-layout reads it as
// `Object.values(byId).find(s => (s.retainedBy.mainView ?? 0) > 0)?.id`).
// The repo type-checks against pinned 0.1.0-rc.6 typings that still describe
// the old shape, so the read stays structural instead of importing types.

/** Structural view of the list snapshot — never import service types here. */
interface SessionListLike {
  byId?: Record<string, { id?: unknown; retainedBy?: { mainView?: unknown } }>
}

/** The current session id: the main-view-retained session. Undefined when no
 *  session is retained by the main view or the shape is foreign. The rc.2
 *  `current` field read was removed with the host floor (0.2.2 never sets it). */
export function currentSessionIdOf(list: unknown): string | undefined {
  if (typeof list !== 'object' || list === null) return undefined
  const snapshot = list as SessionListLike
  for (const key in snapshot.byId) {
    const summary = snapshot.byId[key]
    // for-in guarantees the key exists, not the value — an explicitly
    // undefined property still reaches the guard below.
    if (summary === undefined) continue
    const mainView = summary.retainedBy?.mainView
    if (typeof mainView === 'number' && mainView > 0 && typeof summary.id === 'string') return summary.id
  }
  return undefined
}
