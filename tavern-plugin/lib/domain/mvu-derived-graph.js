import {
  classificationPointerSegments,
  matchMvuClassification,
  normalizeMvuClassification,
  normalizeMvuClassificationPointer
} from './mvu-classification.js'

// Pure domain module for MVU Declarative Derived Dependency Graph (DAG).
// Compiles controller `derived` declarations into a topologically ordered, cycle-free
// evaluation plan and structured graph metadata (`nodes`, `edges`, `order`).
// Never mutates authoritative state or caller inputs.

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function validateDerivedPointer(rawPath, label) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new TypeError(label + ': 路径必须是非空字符串')
  }
  const canonical = normalizeMvuClassificationPointer(rawPath)
  if (!canonical || canonical === '/') {
    throw new TypeError(label + ': 路径不能为空或根路径：' + str(rawPath))
  }
  const segments = classificationPointerSegments(canonical)
  if (segments.some(seg => seg === '$meta')) {
    throw new TypeError(label + ': 路径不能包含 $meta：' + str(rawPath))
  }
  if (segments.some(seg => seg === '*' || seg === '**')) {
    throw new TypeError(label + ': 派生节点路径不支持通配符：' + str(rawPath))
  }
  return canonical
}

/**
 * Normalize a controller `derived` map into canonical node definitions.
 * Supports both full object form `{ deps?, compute, description?, when?, foregroundVisible? }`
 * and shorthand function form `({ get, state, ... }) => value`.
 */
export function normalizeDerivedSpec(derived, contextName = 'derived') {
  if (derived === undefined || derived === null) {
    return { nodes: [], nodeMap: new Map() }
  }
  if (!isPlainObject(derived)) {
    throw new TypeError(contextName + ': derived 必须是路径到节点定义的对象映射')
  }

  const nodes = []
  const nodeMap = new Map()
  let declarationIndex = 0

  for (const [rawPath, rawDef] of Object.entries(derived)) {
    const label = contextName + '[' + str(rawPath) + ']'
    const canonical = validateDerivedPointer(rawPath, label)
    if (nodeMap.has(canonical)) {
      throw new TypeError(contextName + ': 重复声明了派生路径 ' + canonical)
    }

    let compute
    let deps = []
    let description = ''
    let when = null
    let foregroundVisible = false
    let onPanelEdit = false

    if (typeof rawDef === 'function') {
      compute = rawDef
    } else if (isPlainObject(rawDef)) {
      if (typeof rawDef.compute !== 'function') {
        throw new TypeError(label + '.compute: 必须是函数')
      }
      compute = rawDef.compute

      if (rawDef.deps !== undefined && rawDef.deps !== null) {
        if (!Array.isArray(rawDef.deps)) {
          throw new TypeError(label + '.deps: 必须是路径字符串数组')
        }
        const seenDeps = new Set()
        for (let i = 0; i < rawDef.deps.length; i += 1) {
          const depPath = validateDerivedPointer(rawDef.deps[i], label + '.deps[' + i + ']')
          if (!seenDeps.has(depPath)) {
            seenDeps.add(depPath)
            deps.push(depPath)
          }
        }
      }

      if (rawDef.description !== undefined && rawDef.description !== null) {
        if (typeof rawDef.description !== 'string') {
          throw new TypeError(label + '.description: 必须是字符串')
        }
        description = rawDef.description.trim()
      }

      if (rawDef.when !== undefined && rawDef.when !== null) {
        if (typeof rawDef.when !== 'function') {
          throw new TypeError(label + '.when: 必须是函数')
        }
        when = rawDef.when
      }

      if (rawDef.foregroundVisible !== undefined && rawDef.foregroundVisible !== null) {
        if (typeof rawDef.foregroundVisible !== 'boolean') {
          throw new TypeError(label + '.foregroundVisible: 必须是布尔值')
        }
        foregroundVisible = rawDef.foregroundVisible
      }
      if (rawDef.onPanelEdit !== undefined) {
        if (typeof rawDef.onPanelEdit !== 'boolean') throw new TypeError(label + '.onPanelEdit: 必须是布尔值')
        onPanelEdit = rawDef.onPanelEdit
        if (onPanelEdit && !deps.length) throw new TypeError(label + '.onPanelEdit: 需要声明 deps')
      }
    } else {
      throw new TypeError(label + ': 派生节点定义必须是函数或包含 compute 的对象')
    }

    const node = {
      path: canonical,
      deps,
      compute,
      description,
      when,
      foregroundVisible,
      ...(onPanelEdit ? { onPanelEdit } : {}),
      declarationIndex: declarationIndex++
    }
    nodes.push(node)
    nodeMap.set(canonical, node)
  }

  return { nodes, nodeMap }
}

function classifyNodeKind(path, derivedSet, classification) {
  if (derivedSet.has(path)) return 'derived'
  if (classification) {
    const matched = matchMvuClassification(classification, path)
    if (matched) {
      if (matched.rule.llm === false && matched.rule.code === true) return 'code'
      if (matched.rule.llm === true && matched.rule.code === true) return 'coManaged'
      return 'llm'
    }
  }
  return 'llm'
}

/**
 * Find a deterministic directed cycle path among derived nodes using 3-color DFS
 * along dataflow edges (`from -> to`, where `to` depends on `from`).
 */
function findCyclePath(nodes, derivedSet) {
  const adjacency = new Map()
  for (const node of nodes) adjacency.set(node.path, [])
  for (const node of nodes) {
    for (const dep of node.deps) {
      if (derivedSet.has(dep)) {
        adjacency.get(dep).push(node.path)
      }
    }
  }

  // 0 = unvisited, 1 = visiting (on current recursion stack), 2 = visited
  const color = new Map()
  const stack = []

  function dfs(u) {
    color.set(u, 1)
    stack.push(u)
    const neighbors = adjacency.get(u) || []
    for (const v of neighbors) {
      const state = color.get(v) || 0
      if (state === 1) {
        const startIdx = stack.indexOf(v)
        return [...stack.slice(startIdx), v]
      }
      if (state === 0) {
        const found = dfs(v)
        if (found) return found
      }
    }
    stack.pop()
    color.set(u, 2)
    return null
  }

  for (const node of nodes) {
    if ((color.get(node.path) || 0) === 0) {
      const cycle = dfs(node.path)
      if (cycle) return cycle
    }
  }
  return null
}

function compileMvuDerivedNodes(rawNodes, { classification = null } = {}) {
  const nodes = Array.isArray(rawNodes) ? rawNodes : []
  const normalizedClassification = normalizeMvuClassification(classification)

  if (!nodes.length) {
    return {
      order: [],
      nodes: [],
      edges: [],
      evaluators: [],
      autoClassification: {}
    }
  }

  const derivedSet = new Set(nodes.map(n => n.path))
  const byPath = new Map(nodes.map(n => [n.path, n]))

  // 1. Immediate self-loop check for crisp error reporting.
  for (const node of nodes) {
    if (node.deps.includes(node.path)) {
      throw new Error('MVU derived graph cycle detected: ' + node.path + ' -> ' + node.path)
    }
  }

  // 2. Build in-degree and dependents adjacency among derived nodes.
  const inDegree = new Map()
  const dependents = new Map()
  for (const node of nodes) {
    inDegree.set(node.path, 0)
    dependents.set(node.path, [])
  }
  for (const node of nodes) {
    for (const dep of node.deps) {
      if (derivedSet.has(dep)) {
        inDegree.set(node.path, inDegree.get(node.path) + 1)
        dependents.get(dep).push(node.path)
      }
    }
  }

  // 3. Kahn's topological sort with deterministic (level, declarationIndex) ordering.
  const levelMap = new Map()
  const ready = []
  for (const node of nodes) {
    if (inDegree.get(node.path) === 0) {
      const initialLevel = node.deps.length > 0 ? 1 : 0
      levelMap.set(node.path, initialLevel)
      ready.push(node)
    }
  }
  const sortReady = () => {
    ready.sort((a, b) => {
      const levelDiff = (levelMap.get(a.path) || 0) - (levelMap.get(b.path) || 0)
      if (levelDiff !== 0) return levelDiff
      return a.declarationIndex - b.declarationIndex
    })
  }
  sortReady()

  const ordered = []
  while (ready.length > 0) {
    const current = ready.shift()
    const currentLevel = levelMap.get(current.path) || 0
    ordered.push({ ...current, level: currentLevel })

    let added = false
    for (const nextPath of dependents.get(current.path)) {
      const nextNode = byPath.get(nextPath)
      const prevLevel = levelMap.get(nextPath) || 0
      if (currentLevel + 1 > prevLevel) {
        levelMap.set(nextPath, currentLevel + 1)
      }
      const remaining = inDegree.get(nextPath) - 1
      inDegree.set(nextPath, remaining)
      if (remaining === 0) {
        ready.push(nextNode)
        added = true
      }
    }
    if (added) sortReady()
  }

  // 4. Cycle check: if not all nodes were visited, extract exact cycle path and throw.
  if (ordered.length !== nodes.length) {
    const cycle = findCyclePath(nodes, derivedSet)
    const detail = cycle ? cycle.join(' -> ') : nodes.filter(n => (inDegree.get(n.path) || 0) > 0).map(n => n.path).join(' -> ')
    throw new Error('MVU derived graph cycle detected: ' + detail)
  }

  // 5. Build structured graph description (`nodes`, `edges`, `order`) + `autoClassification`.
  const autoClassification = {}
  for (const node of ordered) {
    autoClassification[node.path] = { llm: false, code: true, kind: 'derived' }
  }
  const effectiveClassification = {
    ...autoClassification,
    ...(normalizedClassification || {})
  }

  const externalNodes = []
  const seenExternal = new Set()
  const edges = []

  for (const node of ordered) {
    for (const dep of node.deps) {
      edges.push({ from: dep, to: node.path })
      if (!derivedSet.has(dep) && !seenExternal.has(dep)) {
        seenExternal.add(dep)
        externalNodes.push({
          path: dep,
          kind: classifyNodeKind(dep, derivedSet, effectiveClassification),
          deps: [],
          description: '',
          level: 0
        })
      }
    }
  }

  const derivedNodeEntries = ordered.map(node => ({
    path: node.path,
    kind: 'derived',
    deps: [...node.deps],
    description: node.description,
    foregroundVisible: Boolean(node.foregroundVisible),
    level: node.level,
    ...(node.owner ? { owner: node.owner } : {}),
    ...(node.controller ? { controller: node.controller } : {})
  }))

  const graphNodes = [...externalNodes, ...derivedNodeEntries]
  const order = ordered.map(node => node.path)
  const evaluators = ordered.map(node => ({
    path: node.path,
    deps: [...node.deps],
    compute: node.compute,
    when: node.when,
    ...(node.onPanelEdit ? { onPanelEdit: true } : {}),
    description: node.description,
    foregroundVisible: Boolean(node.foregroundVisible),
    level: node.level,
    owner: node.owner || '',
    controller: node.controller || ''
  }))

  return {
    order,
    nodes: graphNodes,
    edges,
    evaluators,
    autoClassification
  }
}

/**
 * Compile a single controller's `derived` declaration into a validated, topologically sorted DAG.
 * Throws immediately on invalid definitions or cyclic dependencies.
 */
export function compileMvuDerivedGraph(derived, options = {}) {
  const contextName = options.name ? 'registerMvuController(' + options.name + ').derived' : 'derived'
  const { nodes } = normalizeDerivedSpec(derived, contextName)
  const tagged = nodes.map(node => ({
    ...node,
    ...(options.owner ? { owner: options.owner } : {}),
    ...(options.name ? { controller: options.name } : {})
  }))
  return compileMvuDerivedNodes(tagged, { classification: options.classification || null })
}

/**
 * Merge auto-classified `codeOnly` rules for derived target paths into an existing
 * classification map without overriding any path explicitly declared by the author.
 */
export function mergeDerivedAutoClassification(classification, derivedOrGraph) {
  const base = normalizeMvuClassification(classification)
  let autoEntries = null

  if (Array.isArray(derivedOrGraph)) {
    const mergedAuto = {}
    for (const controller of derivedOrGraph) {
      if (!controller || typeof controller !== 'object') continue
      const graph = controller.derivedGraph && Array.isArray(controller.derivedGraph.order)
        ? controller.derivedGraph
        : (controller.derived ? compileMvuDerivedGraph(controller.derived, { owner: controller.owner, name: controller.name }) : null)
      if (graph?.autoClassification) {
        Object.assign(mergedAuto, graph.autoClassification)
      }
    }
    autoEntries = mergedAuto
  } else if (derivedOrGraph && typeof derivedOrGraph === 'object') {
    if (isPlainObject(derivedOrGraph.autoClassification)) {
      autoEntries = derivedOrGraph.autoClassification
    } else {
      autoEntries = compileMvuDerivedGraph(derivedOrGraph).autoClassification
    }
  }

  if (!autoEntries || !Object.keys(autoEntries).length) return base
  const merged = base ? { ...base } : {}
  for (const [path, rule] of Object.entries(autoEntries)) {
    if (!Object.hasOwn(merged, path)) {
      merged[path] = { ...rule }
    } else if (merged[path] && merged[path].llm === false && merged[path].code === true && !merged[path].kind) {
      merged[path] = { ...merged[path], kind: 'derived' }
    }
  }
  return Object.keys(merged).length ? merged : null
}

/**
 * Extract a classification map containing ONLY derived paths (`{ llm: false, code: true, kind: 'derived' }`).
 * Used in `/force` mode so basic variables (including codeOnly base variables) are unlocked while
 * derived DAG paths remain hidden from the background model and read-only.
 */
export function extractDerivedOnlyClassification(classification, controllers = null) {
  const out = {}
  const base = normalizeMvuClassification(classification)
  if (base) {
    for (const [path, rule] of Object.entries(base)) {
      if (rule && rule.llm === false && rule.code === true && rule.kind === 'derived') {
        out[path] = { llm: false, code: true, kind: 'derived' }
      }
    }
  }
  if (Array.isArray(controllers)) {
    for (const controller of controllers) {
      if (!controller || typeof controller !== 'object') continue
      if (controller.derivedGraph && Array.isArray(controller.derivedGraph.evaluators)) {
        for (const node of controller.derivedGraph.evaluators) {
          if (node?.path) out[node.path] = { llm: false, code: true, kind: 'derived' }
        }
      } else if (isPlainObject(controller.derived)) {
        for (const rawPath of Object.keys(controller.derived)) {
          const canonical = normalizeMvuClassificationPointer(rawPath)
          if (canonical && canonical !== '/') {
            out[canonical] = { llm: false, code: true, kind: 'derived' }
          }
        }
      }
    }
  }
  return Object.keys(out).length ? out : null
}

/**
 * Collect canonical paths of all derived nodes across controllers that are NOT explicitly
 * marked `foregroundVisible: true`. Later controllers override earlier ones on duplicate paths.
 */
export function extractDerivedForegroundHidden(controllers) {
  if (!Array.isArray(controllers) || !controllers.length) return []
  const visibility = new Map()
  for (const controller of controllers) {
    if (!controller || typeof controller !== 'object') continue
    if (controller.derivedGraph && Array.isArray(controller.derivedGraph.evaluators)) {
      for (const node of controller.derivedGraph.evaluators) {
        if (node?.path) visibility.set(node.path, node.foregroundVisible === true)
      }
    } else if (isPlainObject(controller.derived)) {
      for (const [rawPath, rawDef] of Object.entries(controller.derived)) {
        const canonical = normalizeMvuClassificationPointer(rawPath)
        if (canonical && canonical !== '/') {
          visibility.set(canonical, isPlainObject(rawDef) && rawDef.foregroundVisible === true)
        }
      }
    }
  }
  const hidden = []
  for (const [path, fgVisible] of visibility.entries()) {
    if (!fgVisible) hidden.push(path)
  }
  return hidden
}

/**
 * Extract derived paths explicitly marked `foregroundVisible: true` across controllers
 * (respecting controller override order).
 */
export function extractDerivedForegroundVisible(controllers) {
  if (!Array.isArray(controllers) || !controllers.length) return []
  const visibility = new Map()
  for (const controller of controllers) {
    if (!controller || typeof controller !== 'object') continue
    if (controller.derivedGraph && Array.isArray(controller.derivedGraph.evaluators)) {
      for (const node of controller.derivedGraph.evaluators) {
        if (node?.path) visibility.set(node.path, node.foregroundVisible === true)
      }
    } else if (isPlainObject(controller.derived)) {
      for (const [rawPath, rawDef] of Object.entries(controller.derived)) {
        const canonical = normalizeMvuClassificationPointer(rawPath)
        if (canonical && canonical !== '/') {
          visibility.set(canonical, isPlainObject(rawDef) && rawDef.foregroundVisible === true)
        }
      }
    }
  }
  const visible = []
  for (const [path, fgVisible] of visibility.entries()) {
    if (fgVisible) visible.push(path)
  }
  return visible
}

/**
 * Compile a unified DAG across one or more active MVU controllers.
 * Respects controller order (later controller overrides duplicate target paths)
 * and catches cross-controller dependency cycles.
 */
export function compileMergedMvuDerivedGraph(controllers, { classification = null } = {}) {
  const list = Array.isArray(controllers) ? controllers : []
  const byPath = new Map()
  let declIdx = 0

  for (const controller of list) {
    if (!controller || typeof controller !== 'object') continue
    const owner = str(controller.owner)
    const name = str(controller.name || 'default')
    let evaluators = null
    if (controller.derivedGraph && Array.isArray(controller.derivedGraph.evaluators)) {
      evaluators = controller.derivedGraph.evaluators
    } else if (controller.derived) {
      evaluators = compileMvuDerivedGraph(controller.derived, { owner, name }).evaluators
    }
    if (!evaluators || !evaluators.length) continue
    for (const item of evaluators) {
      byPath.set(item.path, {
        path: item.path,
        deps: [...item.deps],
        compute: item.compute,
        when: item.when || null,
        ...(item.onPanelEdit ? { onPanelEdit: true } : {}),
        description: item.description || '',
        foregroundVisible: Boolean(item.foregroundVisible),
        owner: item.owner || owner,
        controller: item.controller || name,
        declarationIndex: declIdx++
      })
    }
  }

  return compileMvuDerivedNodes(Array.from(byPath.values()), { classification })
}

/**
 * Build a read-only, JSON-serializable dependency graph description for host/UI inspection.
 */
export function buildMvuDependencyGraph(controllers, { classification = null } = {}) {
  const list = Array.isArray(controllers) ? controllers : []
  const compiled = compileMergedMvuDerivedGraph(list, { classification })
  return {
    nodes: compiled.nodes,
    edges: compiled.edges,
    order: compiled.order,
    controllers: list.map(controller => {
      const derivedCount = Array.isArray(controller?.derivedGraph?.order)
        ? controller.derivedGraph.order.length
        : (isPlainObject(controller?.derived) ? Object.keys(controller.derived).length : 0)
      return {
        owner: str(controller?.owner),
        name: str(controller?.name || 'default'),
        derivedCount,
        hasModulate: typeof controller?.modulate === 'function',
        hasTick: typeof controller?.tick === 'function',
        hasDerive: typeof controller?.derive === 'function'
      }
    })
  }
}
