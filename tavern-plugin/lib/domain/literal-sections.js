// Tavern's sections carry card, worldbook, variable and player text verbatim. The
// host interpolates unmarked sections strictly and throws on every {{name}} it has
// not registered, so a card macro such as {{user}} would fail the whole request.
// DSH 0.2.3+ also rejects `order: undefined` in system/message session snapshots,
// so any section missing a finite numeric order receives its array index here.
// Marking at the two assembly exits covers every Tavern section, including events
// recorded before the mark existed, without rewriting them.
export function markTavernSectionsLiteral(assembly) {
  assembly.sections = (assembly.sections || []).map((section, index) => {
    if (!section || typeof section.name !== 'string') return section
    const missingOrder = !Number.isFinite(section.order)
    const isTavern = section.name.startsWith('tavern:')
    if (!missingOrder && !isTavern) return section
    return {
      ...section,
      ...(missingOrder ? { order: index } : {}),
      ...(isTavern ? { interpolate: false } : {}),
    }
  })
  return assembly
}
