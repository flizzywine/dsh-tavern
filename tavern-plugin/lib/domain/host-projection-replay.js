const installations = new WeakMap()
const appendTypes = new Set(['system/message', 'user/message', 'assistant/message', 'tool/result'])

// Cold folds are unpublished: their accumulating arrays can be owned by the
// fold rather than copied at every event. Never use these adapters for live
// apply(), where previous states/views may already have escaped to observers.
function coldApply(def) {
  const apply = def.apply
  const owned = new WeakSet()
  let lastNodes, lastSystem
  // 0.2.0-rc.2 适配：dsh-token-meter 的 contextBreakdown 定义 stateVersion 从 4 升到 5
  // （state schema 未变，仍是 { nodes: [{ seq, heuristicTokens, system }], breakdown }）。
  // 版本号只表示「可能变了」，因此这里改判 >= 4：真正决定冷折叠能否成立的是下面几行
  // 对 state 形状的运行时断言，形状不符时一律退回原生 apply。
  if (def.key === 'contextBreakdown' && def.stateVersion >= 4) return function (state, event) {
    if (event.surfaceOp !== 'append' || !appendTypes.has(event.type)) return apply(state, event)
    if (!Array.isArray(state.nodes) || !state.breakdown) return apply(state, event)
    if (lastNodes !== state.nodes) {
      lastSystem = state.nodes.findLast(node => node.system && node.heuristicTokens > 0)
      lastNodes = state.nodes
    }
    // Keep native pricing and breakdown arithmetic. An append only needs the
    // latest nonempty system node; replacements still use the complete array.
    const seed = { ...state, nodes: lastSystem ? [lastSystem] : [] }
    const next = apply(seed, event)
    if (next === seed || next.nodes.length !== seed.nodes.length + 1) return apply(state, event)
    const node = next.nodes.at(-1)
    const nodes = owned.has(state.nodes) ? state.nodes : state.nodes.slice()
    nodes.push(node)
    owned.add(nodes)
    lastNodes = nodes
    if (node.system && node.heuristicTokens > 0) lastSystem = node
    return { ...next, nodes }
  }
  if (def.key === 'turnOutline' && def.stateVersion === 2) return function (state, event) {
    if (!Array.isArray(state.turns)) return apply(state, event)
    // Native outline transitions inspect only the last turn. Retain native
    // preview/truncation/turn checks by delegating against that one-row suffix.
    const seed = { ...state, turns: state.turns.length ? [state.turns.at(-1)] : [] }
    const next = apply(seed, event)
    if (next === seed) return state
    if (next.turns === seed.turns) return { ...next, turns: state.turns }
    if (!['turn/start', 'user/message', 'turn/end'].includes(event.type)) return apply(state, event)
    const turns = owned.has(state.turns) ? state.turns : state.turns.slice()
    if (next.turns.length === seed.turns.length + 1) turns.push(next.turns.at(-1))
    else if (next.turns.length === seed.turns.length && turns.length) turns[turns.length - 1] = next.turns.at(-1)
    else return apply(state, event)
    owned.add(turns)
    return { ...next, turns }
  }
  return apply
}

function installLegacyRegistry(registry) {
  let installed = installations.get(registry)
  if (!installed) {
    const originalBuild = registry.buildCell, originalRestore = registry.restore
    const ownBuild = Object.hasOwn(registry, 'buildCell'), ownRestore = Object.hasOwn(registry, 'restore')
    function build(def, ...args) {
      return originalBuild.call(this, { ...def, apply: coldApply(def) }, ...args)
    }
    function restore(...args) {
      // A private registry view also keeps reentrant observers on the original
      // live definitions. Native restore owns schema/sequence validation.
      const view = Object.create(this)
      view.registrations = new Map([...this.registrations].map(([key, registration]) => [
        key, { ...registration, def: { ...registration.def, apply: coldApply(registration.def) } },
      ]))
      return originalRestore.apply(view, args)
    }
    registry.buildCell = build
    registry.restore = restore
    installed = { users: 0, originalBuild, originalRestore, ownBuild, ownRestore }
    installations.set(registry, installed)
  }
  installed.users++
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (--installed.users) return
    if (installed.ownBuild) registry.buildCell = installed.originalBuild
    else delete registry.buildCell
    if (installed.ownRestore) registry.restore = installed.originalRestore
    else delete registry.restore
    installations.delete(registry)
  }
}

function installStateRegistry(states) {
  let installed = installations.get(states)
  if (!installed) {
    const originalBuild = states.buildCell
    const originalRestoreFromCheckpoint = states.restoreFromCheckpoint
    const originalAdvanceCell = states.advanceCell
    const ownBuild = Object.hasOwn(states, 'buildCell')
    const ownRestore = Object.hasOwn(states, 'restoreFromCheckpoint')
    const ownAdvance = Object.hasOwn(states, 'advanceCell')
    let restoring = 0
    function buildCell(def, ...args) {
      const apply = coldApply(def)
      return originalBuild.call(this, apply === def.apply ? def : { ...def, apply }, ...args)
    }
    function restoreFromCheckpoint(data, rows) {
      restoring++
      try {
        return originalRestoreFromCheckpoint.call(this, data, rows)
      } finally {
        restoring--
      }
    }
    function advanceCell(def, cell, view, throughSeq) {
      // Only checkpoint tail folds are unpublished; live advance() and cell
      // catch-up preserve the immutable definition so live states stay shared-safe.
      const apply = restoring > 0 ? coldApply(def) : def.apply
      const activeDef = apply === def.apply ? def : { ...def, apply }
      return originalAdvanceCell.call(this, activeDef, cell, view, throughSeq)
    }
    states.buildCell = buildCell
    states.restoreFromCheckpoint = restoreFromCheckpoint
    states.advanceCell = advanceCell
    installed = { users: 0, originalBuild, originalRestoreFromCheckpoint, originalAdvanceCell, ownBuild, ownRestore, ownAdvance }
    installations.set(states, installed)
  }
  installed.users++
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (--installed.users) return
    if (installed.ownBuild) states.buildCell = installed.originalBuild
    else delete states.buildCell
    if (installed.ownRestore) states.restoreFromCheckpoint = installed.originalRestoreFromCheckpoint
    else delete states.restoreFromCheckpoint
    if (installed.ownAdvance) states.advanceCell = installed.originalAdvanceCell
    else delete states.advanceCell
    installations.delete(states)
  }
}

function readSessionData(ctx) {
  if (!ctx) return undefined
  return typeof ctx.get === 'function' ? ctx.get('sessionData') : ctx.sessionData
}

/**
 * Private host compatibility seam, gated by known projection state versions.
 * Retains native schemas, sequence validation, checkpoint format, live folds
 * and notifications. Can be removed once the host supports efficient batch
 * folds itself. Unsupported registries/versions keep their original behavior.
 */
export function installHostProjectionReplay(registry, sessionData = readSessionData(registry?.ctx)) {
  const targetRegistry = registry?.[Symbol.for('cordis.original')] || registry
  if (targetRegistry && typeof targetRegistry.buildCell === 'function' && typeof targetRegistry.restore === 'function' && targetRegistry.registrations instanceof Map) {
    return installLegacyRegistry(targetRegistry)
  }
  const resolvedData = sessionData ?? readSessionData(targetRegistry?.ctx)
  const targetData = resolvedData?.[Symbol.for('cordis.original')] || resolvedData
  const states = targetData?.states
  if (!states || typeof states.buildCell !== 'function' || typeof states.restoreFromCheckpoint !== 'function' || typeof states.advanceCell !== 'function' || !(states.entries instanceof Map)) {
    return () => {}
  }
  return installStateRegistry(states)
}
