// An entry titled [mvu_update] holds MVU variable-update rules: only the background
// variable settlement reads it; no foreground (prose) prompt path sends it.
// An entry titled [mvu_code] holds program-managed (Code-owned) variable rules/notes:
// readable by authors/players in the worldbook UI, but never loaded into either
// foreground or background LLM prompts (0 Token even when enabled).
// Dependency-free so the client editor includes the same predicates.
function isMvuUpdateEntry(entry) {
  const title = entry && (entry.comment || entry.title || entry.name)
  return /^\s*(?:\d+[a-z]?[_\s.-]*)?\[mvu_update\]/i.test(title === undefined || title === null ? '' : String(title))
}

function isMvuCodeEntry(entry) {
  const title = entry && (entry.comment || entry.title || entry.name)
  return /^\s*(?:\d+[a-z]?[_\s.-]*)?\[mvu_code\]/i.test(title === undefined || title === null ? '' : String(title))
}

// An entry titled [dsht-...] holds DSH Tavern plugin/author custom structured
// data (e.g. [dsht-event], [dsht-loot], [dsht-recipe]): editable in the
// worldbook UI, auto-grouped by tag, and readable by plugins, but excluded
// from normal foreground/background LLM recall and worldbook skills (0 Token).
function isCustomWorldbookEntry(entry) {
  const title = entry && (entry.comment || entry.title || entry.name)
  return /^\s*(?:\d+[a-z]?[_\s.-]*)?\[dsht-[^\]]+\]/i.test(title === undefined || title === null ? '' : String(title))
}

// Custom [dsht-*] entries stay 0-Token excluded by default; only entries
// explicitly promoted by a plugin's registerWorldbookGate ({ enabled: true, constant: true })
// may enter foreground recall or background settlement.
function isBlockedCustomWorldbookEntry(entry) {
  return isCustomWorldbookEntry(entry) && !(entry?.gateControlled === true && entry?.enabled === true && entry?.constant === true)
}

export { isMvuUpdateEntry, isMvuCodeEntry, isCustomWorldbookEntry, isBlockedCustomWorldbookEntry }
