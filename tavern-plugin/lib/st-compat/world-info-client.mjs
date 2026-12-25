// Module imports are evaluated in the caller's realm, even if the URL came
// from the owner document. Use the owner's exact functions and projections.
function ownerContext() {
  let frame = window
  let context
  for (let depth = 0; depth < 8; depth += 1) {
    if (frame.SillyTavern?.getContext) context = frame.SillyTavern.getContext()
    if (frame.parent === frame) break
    try { void frame.parent.document; frame = frame.parent } catch { break }
  }
  return context
}

const context = ownerContext()
const bridge = context?.dshWorldInfo
export const loadWorldInfo = context?.loadWorldInfo
export const updateWorldInfoList = context?.updateWorldInfoList
export const worldInfoCache = bridge?.cache
export const world_info = bridge?.info
export const world_names = bridge?.names
export const charSetAuxWorlds = bridge?.setAdditional
if (bridge) await updateWorldInfoList()
