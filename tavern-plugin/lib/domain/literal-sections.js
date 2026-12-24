// Tavern's sections carry card, worldbook, variable and player text verbatim. The
// host interpolates unmarked sections strictly and throws on every {{name}} it has
// not registered, so a card macro such as {{user}} would fail the whole request.
// DSH 0.2.3+ also rejects `order: undefined` in system/message session snapshots,
// so any section missing a finite numeric order receives its array index here.
// Marking at the two assembly exits covers every Tavern section, including events
// recorded before the mark existed, without rewriting them.
// DSH 0.2.3 sorts sections by `a.order - b.order || compareNames(a.name, b.name)` and
// commits `order: number` in stateSchema, so every section receives a stable phase order.
const TAVERN_SECTION_ORDER = Object.freeze({
  'tavern:system-append': 10,
  'tavern:runtime-preset-front': 20,
  'tavern:constant-worldbook': 30,
  'tavern:session-context': 40,
  'tavern:user-preference': 50,
  'tavern:character-card': 60,
  'tavern:card-system-prompt': 70,
  'tavern:variable-directory': 80,
  'tavern:worldbook-skills': 90,
  'tavern:card-system': 100,
  'tavern:card-reference': 110,
  'tavern:resource-workspace': 120,
  'tavern:play-chat-diagnostics': 130,
  'tavern:linked-play-chat': 130,
  'tavern:plugin-body-generation': 140,
  'tavern:story-tool-submission': 150,
  'tavern:no-foreground-tools': 160,
  'tavern:foreground-style-reference': 170,
  'tavern:foreground-candidates': 180,
  'tavern:plugin-body-generation-reminder': 300,
  'tavern:story-tool-submission-reminder': 310,
})

export function stableTavernSectionOrder(section) {
  if (typeof section?.order === 'number' && Number.isFinite(section.order)) return section.order
  const name = typeof section?.name === 'string' ? section.name : ''
  if (Object.hasOwn(TAVERN_SECTION_ORDER, name)) return TAVERN_SECTION_ORDER[name]
  if (name.startsWith('tavern-plugin:')) {
    if (section?.position === 'before') return 195
    if (section?.position === 'last') return 210
    return 200
  }
  return 250
}

export function markTavernSectionsLiteral(assembly) {
  assembly.sections = (assembly.sections || []).map(section => {
    if (!section || typeof section !== 'object') return section
    const order = stableTavernSectionOrder(section)
    const isTavern = typeof section.name === 'string' && (section.name.startsWith('tavern:') || section.name.startsWith('tavern-plugin:'))
    if (section.order === order && (!isTavern || section.interpolate === false)) return section
    return { ...section, order, ...(isTavern ? { interpolate: false } : {}) }
  })
  return assembly
}
