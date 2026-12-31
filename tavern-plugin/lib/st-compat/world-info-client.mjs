// Module imports are evaluated in the caller's realm, even if the URL came
// from the owner document. Use the owner's exact functions and projections.
const caller = window
const ownerKey = Symbol.for('dsh-tavern.worldInfoOwner')
function ownerState(frame) {
  return frame[ownerKey] ??= { modules: new Set(), observers: new Set() }
}

function ownerContext(observer) {
  let frame = caller
  let context
  for (let depth = 0; depth < 8; depth += 1) {
    const facade = frame.SillyTavern
    if (facade?.getContext) context = facade.getContext()
    if (observer) ownerState(frame).observers.add(observer)
    if (frame.parent === frame) break
    try { void frame.parent.document; frame = frame.parent } catch { break }
  }
  return context
}

export let loadWorldInfo, updateWorldInfoList, worldInfoCache, world_info, world_names, charSetAuxWorlds
let resolving = false
function syncOwner(observer) {
  if (resolving) return
  resolving = true
  try {
    const context = ownerContext(observer)
    const bridge = context?.dshWorldInfo
    loadWorldInfo = context?.loadWorldInfo
    updateWorldInfoList = context?.updateWorldInfoList
    worldInfoCache = bridge?.cache
    world_info = bridge?.info
    world_names = bridge?.names
    charSetAuxWorlds = bridge?.setAdditional
  } finally {
    resolving = false
  }
}

const initial = ownerContext()
if (initial?.dshWorldInfo) await initial.updateWorldInfoList()

// A fresh import sees the owner after the refresh. Subsequent imports reuse
// these bindings, so the trusted host updates them when its owner changes.
const modules = ownerState(caller).modules
syncOwner(new WeakRef(modules))
modules.add(syncOwner)
