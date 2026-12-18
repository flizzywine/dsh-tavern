import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { hostRequireCandidates } from '../domain/host-package-resolution.js'

// DSH tool declarations were part of the assembly waterfall in 0.2.1;
// 0.2.2 moved them onto ctx.tools.schemas(agent, toolSet), and 0.2.3+
// moved them onto context.toolStep.declarations / ctx.tools.getAll(agent).
// Keep that compatibility contract here.
const ADMITTED = Symbol('tavern.host.admitted-tools')
const KNOWN = Symbol('tavern.host.known-tools')

function collectKnownToolNames(ctx, agent, assembly, tools) {
  const names = new Set()
  let collected = false
  if (assembly?.[KNOWN] instanceof Set) {
    collected = true
    for (const name of assembly[KNOWN]) names.add(name)
  }
  if (typeof ctx.tools?.getAll === 'function') {
    try {
      const all = ctx.tools.getAll(agent)
      if (Array.isArray(all)) {
        collected = true
        for (const tool of all) if (tool?.name) names.add(tool.name)
      }
    } catch {
      // Ignore host registry errors; fall back to pre-transform declarations or generic denial text.
    }
  }
  if (Array.isArray(tools)) {
    collected = true
    for (const tool of tools) if (tool?.name) names.add(tool.name)
  }
  return collected ? names : undefined
}

// One instance owns one policy for the lifetime of its mounting context. The
// transform returns its assembly with the approved tools; nested policies consume
// that result rather than restarting from the host's unfiltered declarations.
// Request middleware is a compatibility fallback: host request/header entries
// written earlier by 0.2.2+ can still describe the original declarations.
function projectHostToolSchema(definition) {
  if (!definition || typeof definition !== 'object') return definition
  if (typeof definition.execute !== 'function' && typeof definition.output?.render !== 'function') return definition
  return {
    name: definition.name,
    ...(definition.description !== undefined ? { description: definition.description } : {}),
    ...(definition.parameters !== undefined ? { parameters: definition.parameters } : {}),
  }
}

// Resolve currently active tool schemas for a session, evaluating tool `when`
// predicates when the host supports `tools.resolve()`. Plain `tools.schemas(agent)`
// inspects all registered definitions without running `when`, which would expose
// conditionally gated plugin tools (such as `fate_dice_roll`) when disabled.
export async function resolveHostToolSchemas(tools, { agent, session, sessionId, fallback } = {}) {
  if (typeof tools?.resolve === 'function' && typeof tools?.schemas === 'function') {
    const scope = agent || (session || sessionId ? { session: session || { id: String(sessionId) } } : undefined)
    const controller = new AbortController()
    let toolSet
    try {
      toolSet = await tools.resolve({ agent: scope, signal: controller.signal })
      return await tools.schemas(scope, toolSet) ?? []
    } catch {
      // Fall through if a host tool's `when` hook cannot evaluate outside a live turn.
    } finally {
      toolSet?.dispose?.()
    }
  }
  if (typeof fallback === 'function') {
    const cached = fallback()
    if (Array.isArray(cached)) return cached
  }
  if (typeof tools?.schemas === 'function') return await tools.schemas(agent) ?? []
  if (typeof tools?.getAll === 'function') return tools.getAll(agent).map(projectHostToolSchema)
  return []
}

export function createHostToolPolicy(ctx, { denial, reserveCall } = {}) {
  const admissions = new Map()
  const knownNames = new Map()
  const clearSession = sessionId => {
    admissions.delete(sessionId)
    knownNames.delete(sessionId)
  }
  const admissionDenial = exec => {
    const sessionId = exec.agent?.session?.id
    const allowed = admissions.get(sessionId)
    if (!allowed || allowed.has(exec.name)) return undefined
    const known = knownNames.get(sessionId)
    if (known && !known.has(exec.name)) {
      return `未知工具 "${exec.name}"。请核对并使用当前工具列表中的准确名称。`
    }
    return '该工具未在当前任务开放。'
  }

  async function assemble(assembly, context, transform) {
    const agent = context?.agent
    const tools = assembly[ADMITTED]
      ?? (Array.isArray(context?.toolStep?.declarations) ? context.toolStep.declarations.map(projectHostToolSchema) : undefined)
      ?? (context?.toolSet && typeof ctx.tools?.schemas === 'function' ? await ctx.tools.schemas(agent, context.toolSet) : undefined)
      ?? (Array.isArray(assembly.tools) ? assembly.tools : undefined)
      ?? (typeof ctx.tools?.schemas === 'function' ? await ctx.tools.schemas(agent) : undefined)
      ?? (typeof ctx.tools?.getAll === 'function' ? (() => { try { return ctx.tools.getAll(agent).map(projectHostToolSchema) } catch { return undefined } })() : undefined)
    const known = collectKnownToolNames(ctx, agent, assembly, tools)
    const result = await transform(assembly, tools)
    if (Array.isArray(tools) && Array.isArray(result.tools)) {
      result[ADMITTED] = result.tools
      if (known) result[KNOWN] = known
      if (agent?.session?.id) {
        admissions.set(agent.session.id, new Set(result.tools.map(tool => tool.name)))
        if (known) knownNames.set(agent.session.id, known)
        else knownNames.delete(agent.session.id)
      }
    } else if (agent?.session?.id) clearSession(agent.session.id)
    return result
  }

  ctx.on('llm/stream', (request, next) => {
    const allowed = request.purpose === undefined && admissions.get(request.sessionId)
    if (!allowed || !Array.isArray(request.tools)) return next()
    const tools = request.tools.filter(tool => allowed.has(tool.name))
    return tools.length === request.tools.length ? next() : ctx.llm.stream({ ...request, tools })
  }, { global: true })
  const reserveAdmittedCall = exec => admissions.get(exec.agent?.session?.id)?.has(exec.name) ? reserveCall?.(exec) : undefined
  const hasGuards = typeof ctx.tools?.guard === 'function'
  ctx.on('tools/pre-execute', async (exec, next) => {
    const reason = admissionDenial(exec) || await denial?.(exec.name, exec.agent?.session)
    if (reason) return { kind: 'deny', reason }
    if (!reserveCall || hasGuards) return next()
    const decision = await next()
    const limit = decision.kind === 'allow' ? reserveAdmittedCall(exec) : undefined
    return limit ? { kind: 'deny', reason: limit } : decision
  })
  ctx.tools?.guard?.(reserveCall ? exec => admissionDenial(exec) || reserveAdmittedCall(exec) : admissionDenial)
  ctx.on('session/event', (session, event) => {
    if (event?.type === 'turn/end') clearSession(session.id)
  })
  ctx.on('agent/error', ({ agent }) => { clearSession(agent?.session?.id) })
  ctx.effect?.(() => () => { admissions.clear(); knownNames.clear() })
  return Object.freeze({ assemble })
}

const NATIVE_TOOL_EXECUTOR_PACKAGE = '@deepseek-ai/dsh-tool-executor-native'
const NATIVE_TOOL_REGISTRY_PACKAGE = '@deepseek-ai/dsh-tool-registry-native'

function realpathOrSelf(filePath) {
  try { return realpathSync(filePath) } catch { return filePath }
}

function resolveHostToolPackageEntry(packageName, { env = process.env, argv = process.argv } = {}) {
  const boot = env.DSH_BOOT_MODULE
  if (boot) return createRequire(realpathOrSelf(boot)).resolve(packageName)
  const { resolvable } = hostRequireCandidates({ names: [packageName], env, argv })
  const hostCandidate = resolvable.find(candidate => candidate.label !== 'plugin-package')
  if (hostCandidate) return hostCandidate.require.resolve(packageName)
  const entry = argv[1]
  if (!entry) throw new Error('无法定位当前 DSH 宿主入口，不能选择原生工具执行器')
  return createRequire(realpathOrSelf(entry)).resolve(packageName)
}

// Resolve from the running Host entry, not Tavern's linked package directory.
// CLI installations launch through a symlinked `runtime/bin/dsh` whose directory
// has no `node_modules`; follow symlinks and reuse the shared host resolution
// candidates so both CLI and Desktop asar hosts resolve their own runtime copy.
export function resolveNativeToolExecutorEntry(options) {
  return resolveHostToolPackageEntry(NATIVE_TOOL_EXECUTOR_PACKAGE, options)
}

// Tavern's contracts use direct tool calls. Select native execution in the
// Agent's own scope, leaving the deployment and other Agents untouched.
export async function useNativeTools(agentCtx) {
  const tools = agentCtx?.tools
  const hasSetRoot = typeof tools?.setRoot === 'function'
  const hasSetExecutor = typeof tools?.setExecutor === 'function'
  if (!hasSetRoot && !hasSetExecutor) return
  if (hasSetRoot) {
    let entry
    try {
      entry = resolveHostToolPackageEntry(NATIVE_TOOL_REGISTRY_PACKAGE)
    } catch {
      entry = resolveHostToolPackageEntry('@deepseek-ai/dsh-tools/pipeline')
    }
    const { NativeToolRegistry } = await import(pathToFileURL(entry).href)
    try {
      tools.setRoot(new NativeToolRegistry())
    } catch (error) {
      // DSH 0.2.3-alpha.3 rejects duplicate setRoot() calls in the same scope.
      if (!/only one root tool registry/i.test(String(error?.message || ''))) throw error
    }
    return
  }
  const entry = resolveNativeToolExecutorEntry()
  const { NativeToolExecutor } = await import(pathToFileURL(entry).href)
  tools.setExecutor(new NativeToolExecutor(agentCtx))
}

// 0.2.0-0.2.1 select the presentation per scope with tools.presentAs(); 0.2.2
// removed it. There the Agent's preset already mounted useNativeTools above, so
// nothing is left to select.
export function presentNativeTools(agentCtx) {
  if (typeof agentCtx.tools?.presentAs === 'function') agentCtx.tools.presentAs('native')
}

export const name = 'tavern-native-tools'
export const inject = ['tools']
export { useNativeTools as apply }
