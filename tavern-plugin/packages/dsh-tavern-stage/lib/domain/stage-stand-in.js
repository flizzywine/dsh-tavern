// Stand-ins: an actor keyed by a speaker's name (standInKey), shown in another figure's look, the name kept on the actor
// (`standIn`). A stage lease (stage-lease-projection.js) shows a name the card does not know this way, from the library.
//
// The director's stage has none: only people with a picture of their own stand on it (主人 11-29, bug:autocast-npc-no-sprite:
// 自动素材 no longer lends a new person a 通用角色 立绘 until theirs is drawn). A record from before still carries the 借用形象
// it put on stage; the next round's director starts without them (withoutStandIns) and the projection does not show them.
import {createHash} from 'node:crypto'

export const standInKey = name => 's_' + createHash('sha256').update('stand-in/' + String(name).trim()).digest('hex').slice(0, 16)

// The carried stage without its stand-ins, and without every reference to them (gaze, close-up, depth of field, the cast a CG
// resumes). Returns the state unchanged when there are none.
export function withoutStandIns(state) {
  const gone = new Set(Object.keys(state.actors).filter(alias => state.actors[alias].standIn))
  if (!gone.size) return state
  const next = structuredClone(state)
  for (const alias of gone) delete next.actors[alias]
  next.cast = next.cast.filter(alias => !gone.has(alias))
  for (const actor of Object.values(next.actors)) if (gone.has(actor.gaze)) actor.gaze = 'viewer'
  if (gone.has(next.camera?.actor)) { next.camera = {mode:'reset', actor:null}; delete next.cameraUntil }
  if (gone.has(next.dof)) next.dof = null
  if (next.cg?.resumeCast) next.cg.resumeCast = next.cg.resumeCast.filter(alias => !gone.has(alias))
  return next
}
