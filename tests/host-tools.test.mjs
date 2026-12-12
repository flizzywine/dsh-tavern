import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { nativeWorldbookReadAvailable } from '../tavern-plugin/lib/domain/worldbook-skill-read.js'
import { createHostToolPolicy, useNativeTools, resolveNativeToolExecutorEntry } from '../tavern-plugin/lib/host/tools.js'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'

// Model the host waterfall, including redispatch and unrelated scoped policies.
function host(tools = { schemas: (_agent, set) => set?.schemas }) {
  const hooks = new Map(), received = []
  const run = (name, args, end) => {
    const chain = hooks.get(name) || []
    const dispatch = at => at === chain.length ? end() : chain[at](...args, () => dispatch(at + 1))
    return dispatch(0)
  }
  const ctx = {
    on(name, fn) { hooks.set(name, [...hooks.get(name) || [], fn]) },
    tools,
    llm: { stream: request => run('llm/stream', [request], () => { received.push(request); return request }) }
  }
  return { ctx, received, run, emit: (name, ...args) => (hooks.get(name) || []).forEach(fn => fn(...args)) }
}

for (const version of ['0.2.1', '0.2.2', '0.2.3-alpha.3']) test(`${version}: policies compose for declarations and execution, then refresh and release`, async () => {
  const tools = Object.freeze(['submit_story', 'apply_patch', 'web_search'].map(name => Object.freeze({ name })))
  const guards = []
  const h = host(version === '0.2.3-alpha.3'
    ? { getAll: () => tools, guard: fn => guards.push(fn) }
    : { schemas: (_agent, set) => set?.schemas })
  const first = createHostToolPolicy(h.ctx)
  const network = createHostToolPolicy(h.ctx, { denial: async name => name === 'web_search' ? '联网关闭' : undefined })
  const agent = { session: { id: 'game' } }
  const context = {
    agent,
    ...(version === '0.2.2' ? { toolSet: { schemas: tools } } : {}),
    ...(version === '0.2.3-alpha.3' ? { toolStep: { agent, declarations: tools } } : {}),
  }
  const assemble = async names => {
    const initial = { sections: [], ...(version === '0.2.1' ? { tools } : {}) }
    const scoped = await first.assemble(initial, context, async (assembly, definitions) => ({ ...assembly,
      tools: definitions.filter(tool => names.includes(tool.name)) }))
    const result = await network.assemble(scoped, context, async (assembly, definitions) => ({ ...assembly,
      tools: definitions.filter(tool => tool.name !== 'web_search') }))
    // In 0.2.2 and 0.2.3-alpha.3, SystemPrompt.assemble returns unfiltered tools.
    return version === '0.2.1' ? result : { ...result, tools }
  }
  const result = await assemble(['submit_story', 'web_search'])
  const request = Object.freeze({ sessionId: 'game', tools: result.tools })
  assert.deepEqual(h.ctx.llm.stream(request).tools.map(tool => tool.name), ['submit_story'])
  assert.equal(request.tools, result.tools)
  const execute = name => h.run('tools/pre-execute', [{ agent, name }], () => ({ kind: 'allow' }))
  assert.deepEqual(await execute('apply_patch'), { kind: 'deny', reason: '该工具未在当前任务开放。' })
  assert.deepEqual(await execute('web_search'), { kind: 'deny', reason: '该工具未在当前任务开放。' })
  const unknown = await execute('narrative_submit')
  assert.equal(unknown.kind, 'deny')
  assert.match(unknown.reason, /未知工具 "narrative_submit"/)
  assert.equal((await execute('submit_story')).kind, 'allow')
  if (version === '0.2.3-alpha.3') {
    assert.equal(guards.length, 2)
    assert.ok(guards.some(guard => guard({ agent, name: 'apply_patch' })))
    assert.ok(guards.every(guard => guard({ agent, name: 'submit_story' }) === undefined))
  }
  assert.equal(h.ctx.llm.stream({ ...request, sessionId: 'other' }).tools, result.tools)
  assert.equal(h.ctx.llm.stream({ ...request, purpose: 'compaction' }).tools, result.tools)
  await assemble([])
  assert.deepEqual(h.ctx.llm.stream(request).tools, [])
  const refreshed = await assemble(['apply_patch'])
  assert.deepEqual(h.ctx.llm.stream({ ...request, tools: refreshed.tools }).tools.map(tool => tool.name), ['apply_patch'])
  h.emit('session/event', agent.session, { type: 'turn/end' })
  assert.equal(h.ctx.llm.stream(request), request)
})

test('createHostToolPolicy 区分已知但未开放的工具与未知工具名，且在 getAll 异常时安全降级', async () => {
  const registered = [
    { name: 'narrative_anchor_submit' },
    { name: 'fate_dice_roll' }
  ]
  const activeDeclarations = [{ name: 'narrative_anchor_submit' }]
  const h = host({
    hasSchemas: false,
    getAll: () => registered
  })
  const policy = createHostToolPolicy(h.ctx)
  const agent = { session: { id: 'settlement' } }
  await policy.assemble(
    { sections: [] },
    { agent, toolStep: { agent, declarations: activeDeclarations } },
    async (assembly, definitions) => ({ ...assembly, tools: definitions })
  )
  const execute = name => h.run('tools/pre-execute', [{ agent, name }], () => ({ kind: 'allow' }))
  assert.equal((await execute('narrative_anchor_submit')).kind, 'allow')
  assert.deepEqual(await execute('fate_dice_roll'), { kind: 'deny', reason: '该工具未在当前任务开放。' })
  const typo = await execute('narrative_submit')
  assert.equal(typo.kind, 'deny')
  assert.match(typo.reason, /未知工具 "narrative_submit".*准确名称/)

  const throwingHost = host({
    hasSchemas: false,
    getAll: () => { throw new Error('registry unavailable') }
  })
  const fallbackPolicy = createHostToolPolicy(throwingHost.ctx)
  await fallbackPolicy.assemble(
    { sections: [] },
    { agent, toolStep: { agent, declarations: registered } },
    async (assembly, definitions) => ({ ...assembly, tools: definitions.filter(tool => tool.name !== 'fate_dice_roll') })
  )
  const executeFallback = name => throwingHost.run('tools/pre-execute', [{ agent, name }], () => ({ kind: 'allow' }))
  assert.deepEqual(await executeFallback('fate_dice_roll'), { kind: 'deny', reason: '该工具未在当前任务开放。' })
  assert.match((await executeFallback('narrative_submit')).reason, /未知工具 "narrative_submit"/)
})

test('createHostToolPolicy falls back to tools.getAll without toolStep and tolerates unavailable root', async () => {
  const tools = Object.freeze(['submit_story', 'edit'].map(name => Object.freeze({ name })))
  let unavailable = false
  const h = host({
    getAll: () => {
      if (unavailable) throw Object.assign(new Error('The selected tool registry is unavailable.'), { code: 'TOOL_REGISTRY_UNAVAILABLE' })
      return tools
    }
  })
  const policy = createHostToolPolicy(h.ctx)
  const agent = { session: { id: 'fallback-game' } }
  const assembled = await policy.assemble({ sections: [] }, { agent }, async (assembly, definitions) => ({
    ...assembly,
    tools: definitions.filter(tool => tool.name === 'submit_story')
  }))
  assert.deepEqual(assembled.tools.map(tool => tool.name), ['submit_story'])
  assert.deepEqual(h.ctx.llm.stream({ sessionId: 'fallback-game', tools }).tools.map(tool => tool.name), ['submit_story'])

  unavailable = true
  let seenDefinitions = 'unset'
  await policy.assemble({ sections: [] }, { agent }, async (assembly, definitions) => {
    seenDefinitions = definitions
    return assembly
  })
  assert.equal(seenDefinitions, undefined)
  const unfiltered = Object.freeze({ sessionId: 'fallback-game', tools })
  assert.equal(h.ctx.llm.stream(unfiltered), unfiltered)
})

test('useNativeTools installs NativeToolRegistry via setRoot with pipeline fallback and duplicate guard', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tavern-native-tools-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const bootPrimary = path.join(dir, 'primary', 'boot.mjs')
  const primaryPkg = path.join(dir, 'primary', 'node_modules', '@deepseek-ai', 'dsh-tool-registry-native')
  await mkdir(primaryPkg, { recursive: true })
  await writeFile(bootPrimary, 'export {}\n')
  await writeFile(path.join(primaryPkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tool-registry-native', type: 'module', main: './index.js' }))
  await writeFile(path.join(primaryPkg, 'index.js'), 'export class NativeToolRegistry { constructor() { this.source = "registry-native" } }\n')

  const bootFallback = path.join(dir, 'fallback', 'boot.mjs')
  const pipelinePkg = path.join(dir, 'fallback', 'node_modules', '@deepseek-ai', 'dsh-tools')
  await mkdir(pipelinePkg, { recursive: true })
  await writeFile(bootFallback, 'export {}\n')
  await writeFile(path.join(pipelinePkg, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh-tools', type: 'module', exports: { '.': './index.js', './pipeline': './pipeline.js' }
  }))
  await writeFile(path.join(pipelinePkg, 'index.js'), 'export {}\n')
  await writeFile(path.join(pipelinePkg, 'pipeline.js'), 'export class NativeToolRegistry { constructor() { this.source = "tools-pipeline" } }\n')

  const previousBoot = process.env.DSH_BOOT_MODULE
  t.after(() => {
    if (previousBoot === undefined) delete process.env.DSH_BOOT_MODULE
    else process.env.DSH_BOOT_MODULE = previousBoot
  })

  // 1. Primary @deepseek-ai/dsh-tool-registry-native resolution + duplicate setRoot guard.
  process.env.DSH_BOOT_MODULE = bootPrimary
  const installed = []
  let failMode = 'none'
  const agentCtx = {
    tools: {
      setRoot(registry) {
        if (failMode === 'duplicate') throw new Error('Only one root tool registry may be installed in each scope')
        if (failMode === 'other') throw new Error('boom')
        installed.push(registry)
      }
    }
  }
  await useNativeTools(agentCtx)
  assert.equal(installed.length, 1)
  assert.equal(installed[0].source, 'registry-native')

  failMode = 'duplicate'
  await useNativeTools(agentCtx)

  failMode = 'other'
  await assert.rejects(() => useNativeTools(agentCtx), /boom/)

  // 2. Fallback to @deepseek-ai/dsh-tools/pipeline when dsh-tool-registry-native is absent.
  process.env.DSH_BOOT_MODULE = bootFallback
  failMode = 'none'
  await useNativeTools(agentCtx)
  assert.equal(installed.length, 2)
  assert.equal(installed[1].source, 'tools-pipeline')

  // 3. No-op when neither setRoot nor setExecutor is present (0.2.0..0.2.1).
  await useNativeTools({ tools: {} })
})

test('nativeWorldbookReadAvailable catches ToolRegistryUnavailableError and validates schema', () => {
  const unavailable = {
    get() {
      throw Object.assign(new Error('The selected tool registry is unavailable.'), { code: 'TOOL_REGISTRY_UNAVAILABLE' })
    }
  }
  assert.equal(nativeWorldbookReadAvailable(unavailable, {}), false)
  assert.equal(nativeWorldbookReadAvailable({ get: () => undefined }, {}), false)
  assert.equal(nativeWorldbookReadAvailable({
    get: name => name === 'read'
      ? {
          parameters: { properties: { file_path: { type: 'string' } } },
          output: { schema: { properties: { path: {}, lines: {}, totalLines: {} } } }
        }
      : undefined
  }, {}), true)
})

test('cordisToolNames includes cordis_inspect alongside legacy Cordis tool names', async t => {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context)
      } catch (error) {
        if (['acorn', 'yaml', 'marked', 'chevrotain', 'dsh-mnemon-source-runtime', 'dsh-mnemon-source-documents'].includes(specifier)) {
          return { shortCircuit: true, url: `dsh-host-tools-stub:${specifier}` }
        }
        throw error
      }
    },
    load(url, context, nextLoad) {
      if (!url.startsWith('dsh-host-tools-stub:')) return nextLoad(url, context)
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          const mk = () => new Proxy(function () {}, { construct: () => mk(), apply: () => mk(), get: (_, k) => k === 'then' ? undefined : k === 'default' ? z : mk() })
          const z = mk()
          export const parse = () => ({}), parseDocument = () => ({ toJS: () => ({}), toString: () => '' }), tokenizer = () => []
          export class YAMLSeq {}
          export const marked = Object.assign(s => String(s ?? ''), { parse: s => String(s ?? '') })
          export const createToken = def => ({ ...def })
          export class Lexer { tokenize() { return { tokens: [], groups: {}, errors: [] } } }
          export class CstParser { constructor() { this.errors = [] } RULE() { return () => ({}) } performSelfAnalysis() {} }
          export const createRuntimeMemorySource = z, createDocumentsMemorySource = z
          export default z
        `
      }
    }
  })
  t.after(() => hooks.deregister())
  const { cordisToolNames } = await import('../tavern-plugin/lib/domain/turn-orchestration.js')
  assert.ok(cordisToolNames.includes('cordis_inspect'))
  for (const legacy of ['cordis_inspect_list', 'cordis_inspect_query', 'cordis_inspect_self', 'cordis_define', 'cordis_run', 'cordis_stop', 'cordis_undefine']) {
    assert.ok(cordisToolNames.includes(legacy), `expected legacy tool ${legacy}`)
  }
})

test('real resident background Agent refreshes worldbook and networking declarations between tasks', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const { createBackgroundNativeRuntime } = await import('./fixtures/background-native-runtime.mjs')
  const h = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    residentOptions: { resolveWorldbookSkills: input => input.worldbookSkillsEnabled }
  })
  t.after(() => h.dispose())
  const input = { sessionId: 'scene-parent', task: 'settlement', persistent: true,
    selection: { provider: 'scene-fixture', model: 'fixture-text' }, messages: [], tools: [] }
  const first = await h.runBackground({ ...input, worldbookSkillsEnabled: true, webSearchEnabled: true })
  const offered = () => (h.requests.at(-1).tools || []).map(tool => tool.name)
  assert.ok(offered().includes('query_lorebook'))
  assert.ok(offered().includes('web_search'))
  const second = await h.runBackground({ ...input, persistentSessionId: first.traceSessionId, worldbookSkillsEnabled: false, webSearchEnabled: false })
  assert.equal(second.traceSessionId, first.traceSessionId)
  assert.ok(!offered().includes('query_lorebook'))
  assert.ok(!offered().includes('web_search'))
  await h.runBackground({ ...input, persistentSessionId: first.traceSessionId, worldbookSkillsEnabled: true, webSearchEnabled: true })
  assert.ok(offered().includes('query_lorebook'))
  assert.ok(offered().includes('web_search'))
})

test('resolveNativeToolExecutorEntry follows symlinked CLI bin entries to runtime node_modules', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'tavern-host-tools-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const binDir = path.join(root, 'runtime', 'bin')
  const dshLibDir = path.join(root, 'runtime', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib')
  const executorDir = path.join(root, 'runtime', 'lib', 'node_modules', '@deepseek-ai', 'dsh-tool-executor-native')
  mkdirSync(binDir, { recursive: true })
  mkdirSync(dshLibDir, { recursive: true })
  mkdirSync(path.join(executorDir, 'lib'), { recursive: true })
  const dshBin = path.join(dshLibDir, 'bin.js')
  const executorEntry = path.join(executorDir, 'lib', 'index.js')
  writeFileSync(dshBin, 'export {}\n')
  writeFileSync(path.join(executorDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tool-executor-native', main: './lib/index.js' }))
  writeFileSync(executorEntry, 'export class NativeToolExecutor {}\n')

  const symlinkBin = path.join(binDir, 'dsh')
  symlinkSync(path.relative(binDir, dshBin), symlinkBin)
  assert.equal(
    realpathSync(resolveNativeToolExecutorEntry({ env: {}, argv: [process.execPath, symlinkBin] })),
    realpathSync(executorEntry)
  )

  const jsSymlinkBin = path.join(binDir, 'dsh.mjs')
  symlinkSync(path.relative(binDir, dshBin), jsSymlinkBin)
  assert.equal(
    realpathSync(resolveNativeToolExecutorEntry({ env: {}, argv: [process.execPath, jsSymlinkBin] })),
    realpathSync(executorEntry)
  )

  assert.equal(
    realpathSync(resolveNativeToolExecutorEntry({ env: { DSH_BOOT_MODULE: symlinkBin }, argv: [process.execPath] })),
    realpathSync(executorEntry)
  )

  assert.throws(
    () => resolveNativeToolExecutorEntry({ env: {}, argv: [process.execPath] }),
    /无法定位当前 DSH 宿主入口/
  )
})
