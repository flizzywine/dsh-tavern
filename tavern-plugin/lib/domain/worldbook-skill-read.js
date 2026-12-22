const WORLDBOOK_SKILL_RESOURCE_ROOT = '/__tavern_worldbook__/'

export function nativeWorldbookReadAvailable(tools, scope) {
  let tool
  try {
    tool = tools?.get('read', scope)
  } catch {
    return false
  }
  const schema = tool?.output?.schema
  return Boolean(tool?.parameters?.properties?.file_path && schema?.properties?.path && schema?.properties?.lines && schema?.properties?.totalLines)
}

/** Scope guard only: filesystem IO, pagination, rendering and limits belong to
 * the native read tool. No synthetic read results or virtual files. */
export function installWorldbookSkillRead(ctx, provider, { virtualOnly = async () => false } = {}) {
  return ctx.on('tools/execute', async (exec, next) => {
    if (exec.name !== 'read') return next()
    const requested = exec.arguments?.file_path
    if (String(requested || '').startsWith(WORLDBOOK_SKILL_RESOURCE_ROOT)) throw Error('Use query_lorebook with action="read" to read by title or action="search" to search matching text.')
    if (!provider.ownsPath(requested)) {
      if (await virtualOnly(exec.agent)) throw Error('This game’s read tool is limited to its generated worldbook files')
      return next()
    }
    exec.signal?.throwIfAborted()
    if (!exec.agent?.session?.id) throw Error('Worldbook files require the current game')
    let authorized = false
    const result = await provider.readAuthorized(requested, { scope: exec.agent, signal: exec.signal }, () => {
      authorized = true
      return next()
    })
    if (!authorized) throw Error('Worldbook resource is unknown or no longer available in this game')
    return result
  })
}
