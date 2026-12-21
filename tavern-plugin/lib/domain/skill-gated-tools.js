import { sessionEvents } from './session-events.js'
import { cordisToolNames } from './turn-orchestration.js'

// Tools only some card tasks use. Their schemas would otherwise ride on every
// card-Agent step; they appear once a Skill that needs them is loaded. Loading
// changes the tool list, costing one cache miss in exchange for every other session.
// Tavern's own gated tools by Skill; plugins add theirs through tavern.toolSkills().
const SKILL_TOOLS = Object.freeze({
  'tavern-plugin': [...cordisToolNames],
  'create-skill': ['tavern_read_skill', 'tavern_save_skill'],
  'create-writing-skill': ['tavern_read_skill', 'tavern_save_skill'],
  'card-to-mvu': ['tavern_mvu_overview', 'tavern_apply_mvu', 'tavern_validate_card'],
  'program-driven-card': ['tavern_audit_card', 'tavern_mvu_overview', 'tavern_apply_mvu', 'tavern_validate_card'],
  'create-dsh-card': ['tavern_pack_dshcard', 'tavern_set_card_cover', 'tavern_validate_card'],
  'create-card': ['tavern_set_card_cover', 'tavern_validate_card'],
  'edit-card': ['tavern_set_card_cover', 'tavern_validate_card'],
  'image-prompt': ['tavern_set_card_cover'],
  'debug-card': ['tavern_read_play_chat', 'tavern_read_runtime_health', 'tavern_validate_card'],
})
const BUILT_IN = new Map()
for (const [skill, tools] of Object.entries(SKILL_TOOLS)) for (const tool of tools) BUILT_IN.set(tool, [...(BUILT_IN.get(tool) || []), skill])
const SKILL_CONTENT = /<skill_content name=\\?"([^"\\]+)/g

/** Remembers which Skills each session has loaded, scanning only new events. */
export function createSkillGatedTools({ pluginSkills = () => null } = {}) {
  const seen = new WeakMap()
  function loaded(session) {
    if (!session || typeof session !== 'object') return new Set()
    const events = sessionEvents(session)
    let state = seen.get(session)
    if (!state || state.count > events.length) state = { count: 0, names: new Set() }
    for (let i = state.count; i < events.length; i++) {
      const event = events[i]
      if (event.type !== 'tool/result' && event.type !== 'user/message') continue
      for (const match of JSON.stringify(event.data ?? null).matchAll(SKILL_CONTENT)) state.names.add(match[1])
    }
    state.count = events.length
    seen.set(session, state)
    return state.names
  }
  return function visible(names, session) {
    const skills = loaded(session)
    return names.filter(name => {
      const needed = BUILT_IN.get(name) || pluginSkills(name)
      return !needed || needed.some(skill => skills.has(skill))
    })
  }
}
