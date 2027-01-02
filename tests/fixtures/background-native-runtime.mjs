import { resolveSessionPluginEntries } from './dsh-session-boot.mjs'
import { createBackgroundSessionRetirement, installRetiredBackgroundFilter } from '../../tavern-plugin/lib/domain/background-session-retirement.js'
// Real installed DSH Agent loop/tools/sessions with a scripted text model, for background agents.
import { sessionEvents } from '../../tavern-plugin/lib/domain/session-events.js'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createBackgroundAgentRunner } from '../../tavern-plugin/lib/background-agent-runner.js'
import { createProfileDataStore } from '../../tavern-plugin/lib/profile-data-store.js'

async function resolveNativeToolEntries(bootUrl) {
  for (const name of ['dsh-tool-registry-native', 'dsh-tool-executor-native']) {
    const url = new URL('../../' + name + '/lib/index.js', bootUrl)
    if (await import(url).then(() => true, () => false)) return [{ id: name, url: url.href }]
  }
  for (const anchor of [bootUrl, new URL('../../dsh-base/lib/index.js', bootUrl)]) {
    try {
      const req = createRequire(anchor)
      for (const pkg of ['@deepseek-ai/dsh-tool-registry-native', '@deepseek-ai/dsh-tool-executor-native']) {
        try { return [{ id: pkg.slice('@deepseek-ai/'.length), url: pathToFileURL(req.resolve(pkg)).href }] } catch {}
      }
    } catch {}
  }
  return []
}

async function resolveOptionalEntry(bootUrl, pkgName) {
  const id = pkgName.replace(/^@deepseek-ai\//, '')
  const fallback = new URL('../../' + id + '/lib/index.js', bootUrl)
  if (await import(fallback).then(() => true, () => false)) return [{ id, url: fallback.href }]
  for (const anchor of [bootUrl, new URL('../../dsh-base/lib/index.js', bootUrl)]) {
    try {
      const req = createRequire(anchor)
      return [{ id, url: pathToFileURL(req.resolve(pkgName)).href }]
    } catch {}
  }
  return []
}

export async function createBackgroundNativeRuntime(bootPath, { systemAppend, resolveModelSelection, beforeModelRequest, modelResponse, residentOptions = {}, setupHost, workspace = false, wrapAgents = agents => agents } = {}) {
  const bootUrl = pathToFileURL(bootPath)
  const { boot } = await import(bootUrl.href)
  const { LlmAdapter } = await import(new URL('../../dsh-llm/lib/index.js', bootUrl))
  const root = await mkdtemp(join(tmpdir(), 'tavern-background-native-'))
  const config = join(root, 'host.yml')
  const toolRuntime = await resolveNativeToolEntries(bootUrl)
  const sessionEntries = await resolveSessionPluginEntries(bootUrl)
  const workingDirectoryContext = await resolveOptionalEntry(bootUrl, '@deepseek-ai/dsh-working-directory-context')
  const entries = ['dsh-system-prompt', 'dsh-tools', 'dsh-agent', 'dsh-llm', 'dsh-session-projection', 'dsh-session-query', 'dsh-subagent', 'dsh-session-persistence-jsonl', 'dsh-token-meter', 'dsh-agent-loop', 'dsh-attachment-local', 'dsh-fs-local', 'dsh-working-directory']
    .map(name => ({ id: name, url: new URL('../../' + name + '/lib/index.js', bootUrl).href }))
  entries.splice(4, 0, ...sessionEntries)
  entries.splice(2, 0, ...toolRuntime)
  entries.push(...workingDirectoryContext)
  if (workspace) for (const name of ['dsh-storage', 'dsh-storage-json', 'dsh-storage-domain', 'dsh-workspace']) {
    entries.push({ id: name, url: new URL('../../' + name + '/lib/index.js', bootUrl).href })
  }
  const pluginConfig = {
    'dsh-attachment-local': { dshHome: root },
    'dsh-session-persistence-jsonl': { root: join(root, 'sessions'), compression: 'none' },
    'dsh-storage-json': { root: join(root, 'storage') },
    'dsh-storage-domain': { backend: 'json' }
  }
  await writeFile(config, JSON.stringify(entries.map(({ id, url }) => ({ id, name: url, config: pluginConfig[id] }))))
  const ctx = await boot('background-native-test', config)
  ctx.baseUrl = bootUrl.href
  const disposeHost = await setupHost?.(ctx)
  const requests = []
  class FixtureModel extends LlmAdapter {
    async resolveModel(provider, model) {
      return { provider, id: model, name: model, reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] } }
    }
    async *stream(input) {
      await beforeModelRequest?.(input)
      requests.push(structuredClone({ model: input.model, reasoningEffort: input.reasoningEffort, maxTokens: input.maxTokens, system: input.messages.filter(message => message.role === 'system').flatMap(message => message.content || []), messages: input.messages, tools: input.tools }))
      const blocks = modelResponse ? await modelResponse(input, requests.length) : [{ type: 'text', text: '已完成。' }]
      if (blocks?.[Symbol.asyncIterator]) { yield* blocks; return }
      for (const [index, block] of blocks.entries()) {
        yield { type: 'block-start', index, blockType: block.type }
        yield { type: 'block-end', index, block }
      }
      yield { type: 'finish', reason: { kind: blocks.some(block => block.type === 'tool-call') ? 'tool-calls' : 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['scene-fixture', 'scene-fixture-other', 'deepseek-official'], new FixtureModel())
  // The global tools a background task's allowlist names (background-agent-task.js); the plugin registers them for real.
  for (const name of ['skill', 'query_lorebook', 'tavern_read_skill_reference', 'web_search'].filter(name => !ctx.tools.get(name))) ctx.tools.register({
    name, description: 'Fixture tool', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute() { return 'fixture' }
  })
  const parent = await ctx.agents.create({ sessionId: 'scene-parent', agentOptions: { provider: 'scene-fixture', model: 'fixture-text' } })
  const retirement = createBackgroundSessionRetirement(createProfileDataStore({ dataRoot: root }), { isRunning: id => ctx.agents.get(id)?.status === 'running' })
  const stopRetirementFilter = installRetiredBackgroundFilter(ctx.get('subagents'), retirement, ctx.get('sessionQuery'))
  const runnerOptions = { retirement, ...residentOptions, systemAppend, resolveModelSelection, agents: wrapAgents(ctx.agents), flushSession: session => ctx.sessions.flush(session) }
  let runner = createBackgroundAgentRunner(runnerOptions)
  // The runner's idle timers are unref'd: keep the loop alive while a test waits on a stalled model.
  const keepAlive = setInterval(() => {}, 1000)
  return {
    requests,
    ...(workspace ? {
      ctx, root, releaseParent: () => parent.dispose(), releaseSessions: (...args) => runner.releaseSessions(...args),
      cataloguedChildrenOf: ids => runner.cataloguedChildrenOf(ids), forgetNativeChildren: ids => runner.forgetNativeChildren(ids),
    } : {}),
    runBackground: input => runner.run(input),
    conversation: () => runner.conversation(),
    async backgroundChildren() {
      const subagents = ctx.get('subagents')
      if (typeof subagents.listChildren === 'function') return subagents.listChildren('scene-parent')
      const rows = await subagents.listDescendants('scene-parent')
      return rows.filter(row => row.kind === 'child' && row.parentId === 'scene-parent')
    },
    reapBackground: () => runner.reapIdle(),
    backgroundLoaded: id => ({ agent: !!ctx.agents.get(id), session: !!ctx.sessions.get(id) }),
    traceEvents(sessionId) { return structuredClone(sessionEvents(ctx.sessions.get(sessionId))) },
    async restart() { await runner.dispose(); runner = createBackgroundAgentRunner(runnerOptions) },
    async dispose() { clearInterval(keepAlive); stopRetirementFilter(); await runner.dispose(); await parent.dispose(); await ctx.fiber.dispose(); await disposeHost?.(); await rm(root, { recursive: true, force: true }) }
  }
}
