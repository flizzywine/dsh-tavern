import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-prompt-api.js', import.meta.url), 'utf8')
const publicApiSource = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-public-api.js', import.meta.url), 'utf8')
const declared = vm.runInNewContext(source + '\ninstallTavernHelperPromptApi')
const declaredContext = vm.runInNewContext(publicApiSource + '\ninstallTavernHelperContext')
// Exercise the production serialization boundary, without enclosing module state.
const install = vm.runInNewContext('(' + declared.toString() + ')')
const installContext = vm.runInNewContext('(' + declaredContext.toString() + ')')
const tick = () => new Promise(resolve => setImmediate(resolve))
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { resolve, promise } }
function fixture(request = async () => ({ updated: true })) {
  const window = {}, calls = []
  const api = install({ window, copy: structuredClone, request(method, args) {
    calls.push(structuredClone({ method, args }))
    return request(method, args)
  } })
  return { window, calls, api }
}

test('serialized prompt API clones input and waits for inject and removal receipts', async () => {
  const receipt = gate(), f = fixture(() => receipt.promise)
  const prompts = [{ id: 'scene', content: 'rain', position: 'in_chat' }]
  const handle = f.window.injectPrompts(prompts, { once: true })
  prompts[0].content = 'changed'
  let finished = false
  const drain = f.window.__dshFlushPromptWrites().then(() => { finished = true })
  await tick()
  assert.equal(finished, false)
  assert.deepEqual(f.calls[0], { method: 'updateTavernHelperPrompts', args: { operation: {
    kind: 'inject', prompts: [{ id: 'scene', content: 'rain', position: 'in_chat' }], once: true,
  } } })
  receipt.resolve({ updated: true })
  await drain
  handle.uninject()
  await f.window.__dshFlushPromptWrites()
  assert.deepEqual(f.calls[1].args.operation, { kind: 'remove', ids: ['scene'] })
})

for (const mode of ['sync', 'async', 'stale']) test('completed ' + mode + ' write failure survives until the next drain', async () => {
  const f = fixture(() => {
    if (mode === 'sync') throw new Error('write rejected')
    if (mode === 'async') return Promise.reject(new Error('write rejected'))
    return Promise.resolve({ stale: true })
  })
  f.window.injectPrompts([{ id: 'scene', content: 'rain' }])
  await tick() // Failure has completed before anyone begins waiting.
  await assert.rejects(f.window.__dshFlushPromptWrites(), mode === 'stale' ? /聊天已变化/ : /write rejected/)
  await f.window.__dshFlushPromptWrites() // Failure is consumed by the failed operation.
})

test('concurrent generation flushes share one callback and wait for its writes', async () => {
  const receipt = gate(), f = fixture(() => receipt.promise)
  let events = 0, finished = false
  f.window.eventEmit = async (name, type, options, dryRun) => {
    assert.equal(name, 'GENERATION_AFTER_COMMANDS')
    assert.equal(type, 'normal')
    assert.equal(dryRun, false)
    events++
    await Promise.resolve()
    f.window.injectPrompts([{ id: 'scene', content: 'rain' }], { once: true })
    // A listener may itself wait for the write receipt without deadlocking.
    await f.window.__dshFlushPromptWrites()
  }
  const one = f.window.__dshFlushBeforeGenerate(), two = f.window.__dshFlushBeforeGenerate()
  assert.equal(one, two)
  one.then(() => { finished = true })
  await tick()
  assert.equal(events, 1)
  assert.equal(finished, false)
  receipt.resolve({ updated: true })
  await one
  assert.equal(finished, true)
})

test('listener failure still drains writes before rejecting and a later flush can retry', async () => {
  const receipt = gate(), f = fixture(() => receipt.promise)
  f.window.eventEmit = () => {
    f.window.injectPrompts([{ id: 'scene', content: 'rain' }])
    throw new Error('listener rejected')
  }
  let rejected = false
  const operation = assert.rejects(f.window.__dshFlushBeforeGenerate(), /listener rejected/).then(() => { rejected = true })
  await tick()
  assert.equal(rejected, false)
  receipt.resolve({ updated: true })
  await operation
  f.window.eventEmit = async () => {}
  await f.window.__dshFlushBeforeGenerate()
})

test('invalid injection arguments fail before RPC and existing native APIs remain untouched', () => {
  const f = fixture()
  assert.throws(() => f.window.injectPrompts({}), /数组/)
  assert.throws(() => f.window.injectPrompts([{ id: 'scene', filter: () => true }]), /filter/)
  assert.throws(() => f.window.uninjectPrompts('scene'), /数组/)
  assert.equal(f.calls.length, 0)
  assert.equal(install({ window: f.window }), f.api)
  const native = () => {}, window = { injectPrompts: native }
  assert.equal(install({ window }), null)
  assert.equal(window.injectPrompts, native)
  assert.equal(window.__dshFlushBeforeGenerate, undefined)
})

test('SillyTavern.getContext().setExtensionPrompt maps ST prompt calls onto injectPrompts/uninjectPrompts', async () => {
  const f = fixture()
  const facade = {}
  f.window.SillyTavern = facade
  installContext({ window: f.window, facade, context: () => ({ chatId: 'chat-1', messages: [], extensionSettings: {} }) })
  const ctx = f.window.SillyTavern.getContext()
  assert.equal(typeof ctx.setExtensionPrompt, 'function')
  assert.equal(typeof f.window.setExtensionPrompt, 'function')
  assert.deepEqual({ ...ctx.extension_prompt_types }, { NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 })
  assert.deepEqual({ ...ctx.extension_prompt_roles }, { SYSTEM: 0, USER: 1, ASSISTANT: 2 })

  ctx.setExtensionPrompt('sim_core', '规则正文', ctx.extension_prompt_types.IN_CHAT, 2, true, ctx.extension_prompt_roles.USER)
  ctx.setExtensionPrompt('sim_none', '仅扫描', ctx.extension_prompt_types.NONE, undefined, true)
  ctx.setExtensionPrompt('sim_default', '默认位置')
  await f.window.__dshFlushPromptWrites()

  assert.deepEqual(f.calls[0].args.operation, {
    kind: 'inject',
    prompts: [{ id: 'sim_core', content: '规则正文', position: 'in_chat', role: 'user', depth: 2, should_scan: true }],
    once: false
  })
  assert.deepEqual(f.calls[1].args.operation, {
    kind: 'inject',
    prompts: [{ id: 'sim_none', content: '仅扫描', position: 'none', role: 'system', depth: 0, should_scan: true }],
    once: false
  })
  assert.deepEqual(f.calls[2].args.operation, {
    kind: 'inject',
    prompts: [{ id: 'sim_default', content: '默认位置', position: 'in_chat', role: 'system', depth: 0, should_scan: false }],
    once: false
  })
  assert.equal(ctx.extensionPrompts.sim_core.value, '规则正文')
  assert.equal(ctx.extensionPrompts.sim_core.depth, 2)

  ctx.setExtensionPrompt('sim_core', '')
  await f.window.__dshFlushPromptWrites()
  assert.deepEqual(f.calls[3].args.operation, { kind: 'remove', ids: ['sim_core'] })
  assert.equal(ctx.extensionPrompts.sim_core, undefined)

  assert.throws(() => ctx.setExtensionPrompt('sim_bad', 'x', 1, 0, false, 0, () => true), /filter/)
  assert.equal(ctx.extensionPrompts.sim_bad, undefined)
})
