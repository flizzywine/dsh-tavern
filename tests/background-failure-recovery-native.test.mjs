import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'
import { installHostSessionPatch } from '../tavern-plugin/lib/domain/host-session-patch.js'
import { installTavernTokenMeter } from '../tavern-plugin/lib/domain/tavern-token-meter.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'

for (const reloadBeforeRetry of [false, true]) test(`first model failure can rewind and recover${reloadBeforeRetry ? ' after reload' : ''}`, {
  skip: !process.env.DSH_BOOT_MODULE, timeout: 30000
}, async t => {
  let unavailable = true
  let host
  const runtime = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    async setupHost(ctx) {
      host = ctx
      const patch = await installHostSessionPatch({ hostRequire: createRequire(process.env.DSH_BOOT_MODULE),
        persistence: ctx.get('sessionPersistence'), query: ctx.get('sessionQuery'), sessionData: ctx.get('sessionData') })
      assert.equal(patch.serverReady, true, patch.reason)
      const stopMeter = installTavernTokenMeter(ctx.tokenMeter)
      return () => { stopMeter(); patch.dispose() }
    },
    beforeModelRequest: async () => { if (unavailable) throw new Error('fixture model unavailable') }
  })
  t.after(() => runtime.dispose())
  const input = {
    sessionId: 'scene-parent', task: 'settlement', persistent: true,
    selection: { provider: 'scene-fixture', model: 'fixture-text' },
    backgroundContext: 'FIXED_BACKGROUND_SURVIVES', tools: [],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'FAILED_TASK_MUST_DISAPPEAR' }] }]
  }
  let failedId
  await assert.rejects(runtime.runBackground(input), error => {
    failedId = error.traceSessionId
    return /fixture model unavailable/.test(error.message)
  })
  assert.ok(failedId)
  assert.equal(runtime.traceEvents(failedId).some(event => event.type === 'assistant/message'), false)
  if (reloadBeforeRetry) await runtime.restart()
  unavailable = false
  const recovered = await runtime.runBackground({ ...input, persistentSessionId: failedId, rewindTo: -1,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'RECOVERED_TASK' }] }]
  })
  assert.equal(recovered.traceSessionId, failedId)
  assert.ok(recovered.text)
  assert.doesNotMatch(JSON.stringify(runtime.requests.at(-1)), /FAILED_TASK_MUST_DISAPPEAR/)
  assert.match(JSON.stringify(runtime.requests.at(-1)), /FIXED_BACKGROUND_SURVIVES/)
  const replacement = runtime.traceEvents(failedId).find(event => event.surfaceOp?.op === 'replace' && event.type === 'assistant/message')
  assert.ok(replacement)
  assert.deepEqual(replacement.data.message.content, [])
  assert.ok(replacement.sourceEventSeqs.length)
  assert.ok(host.tokenMeter.measure(host.sessions.get(failedId)).totalTokens >= 0)
  await runtime.restart()
  const next = await runtime.runBackground({ ...input, persistentSessionId: failedId,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'NEXT_TASK' }] }]
  })
  assert.equal(next.traceSessionId, failedId)
  assert.ok(next.text)
  assert.doesNotMatch(JSON.stringify(runtime.requests.at(-1)), /FAILED_TASK_MUST_DISAPPEAR/)
  assert.match(JSON.stringify(runtime.requests.at(-1)), /RECOVERED_TASK/)
  assert.ok(host.tokenMeter.measure(host.sessions.get(failedId)).totalTokens >= 0)
})

for (const reload of [false, true]) test(`white-glove preparation recovers from invalid tool receipts${reload ? ' after reload' : ''}`, {
  skip: !process.env.DSH_BOOT_MODULE, timeout: 30000
}, async t => {
  let boundId = ''
  let useStreamHook = false
  let requestCount = 0
  let host
  const executed = []
  const writingPreparation = { system: 'Use the fixture lookup', messages: [] }
  const runtime = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    async setupHost(ctx) {
      host = ctx
      const patch = await installHostSessionPatch({ hostRequire: createRequire(process.env.DSH_BOOT_MODULE),
        persistence: ctx.get('sessionPersistence'), query: ctx.get('sessionQuery'), sessionData: ctx.get('sessionData') })
      assert.equal(patch.serverReady, true, patch.reason)
      registerModelStreamHooks({
        ctx, agentRegistry: ctx.agents, sessionStore: ctx.sessions,
        backgroundAgentRunner: {
          owns: id => id === boundId,
          requestContext: id => useStreamHook && id === boundId ? { writingPreparation, parentSessionId: 'scene-parent' } : undefined,
          requestSession: id => ctx.sessions.get(id)
        },
        chatForSession: async () => undefined, chatHeaderForSession: async () => undefined,
        foregroundStrategies: { projectRequest: () => null, completeRequest() {} },
        requestCoordinates: new Map(),
        str: value => typeof value === 'string' ? value : ''
      })
      return () => patch.dispose()
    },
    modelResponse: async function* (input) {
      requestCount++
      if (input.messages.at(-1)?.role === 'tool') {
        await host.sessions.flush(host.sessions.get(boundId))
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      for (const [index, id] of ['call_normal', 'call_late', '', ''].entries()) {
        yield { type: 'block-start', index, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index, id: index === 1 ? '' : id, name: 'load_writing_skill', argumentsDelta: JSON.stringify({ index }) }
        yield { type: 'block-end', index, block: { type: 'tool-call', id, name: 'load_writing_skill', arguments: JSON.stringify({ index }) } }
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  })
  t.after(() => runtime.dispose())
  const input = {
    sessionId: 'scene-parent', task: 'plugin', persistent: true, writingPreparation,
    ownPrefix: true, system: writingPreparation.system, taskText: 'Look up the sources for this reply.',
    selection: { provider: 'scene-fixture', model: 'fixture-text' },
    resolvePersistentSessionId: () => boundId,
    onPersistentSessionReady: id => { boundId = id },
    acceptWithoutText: () => true,
    tools: [{ name: 'load_writing_skill', description: 'Fixture lookup', parameters: {
      type: 'object', properties: { index: { type: 'integer' } }, required: ['index']
    } }],
    async onToolCall({ arguments: { index } }) {
      executed.push(index)
      // Save the exact legacy prefix: assistant call and tool start, before its invalid receipt.
      if (!useStreamHook && index === 2) await host.sessions.flush(host.sessions.get(boundId))
      return 'source ' + index
    }
  }
  // Simulate the old pass-through path to leave the exact failed trace a user upgrades from.
  await assert.rejects(runtime.runBackground(input), /format v4 tool\/result at seq \d+ requires toolCallId matching its tool source/)
  assert.equal(requestCount, 2, 'a failed batch with tool executions is never automatically rerun')
  assert.deepEqual(executed, [0, 1, 2, 3])
  const invalidId = boundId
  if (reload) {
    await assert.rejects(runtime.restart(), error => error.errors?.some(cause => /requires toolCallId matching its tool source/.test(cause.message)))
    await runtime.restart()
  }

  useStreamHook = true
  const result = await runtime.runBackground(input)
  assert.notEqual(result.traceSessionId, invalidId)
  assert.equal(boundId, result.traceSessionId)
  assert.equal(requestCount, 4)
  assert.deepEqual(executed, [0, 1, 2, 3, 0, 1, 2, 3])
  const events = runtime.traceEvents(boundId)
  const ids = events.filter(event => event.type === 'tool/call').map(event => event.data.callId)
  assert.deepEqual(ids.slice(0, 2), ['call_normal', 'call_late'])
  assert.equal(new Set(ids).size, 4)
  assert.ok(ids.slice(2).every(id => /^call_[a-f0-9]{32}$/.test(id)))
  const calls = events.filter(event => event.type === 'assistant/message')
    .flatMap(event => event.data.message.content.filter(block => block.type === 'tool-call'))
  assert.deepEqual(calls.map(block => block.id), ids)
  const results = events.filter(event => event.type === 'tool/result').map(event => event.data.message)
  assert.deepEqual(results.map(message => message.toolCallId), ids)
  assert.deepEqual(results.map(message => message.source.callId), ids)
  assert.deepEqual(runtime.requests.at(-1).messages.filter(message => message.role === 'tool').map(message => message.toolCallId), ids)
  const repairedId = boundId
  await runtime.restart()
  assert.equal((await runtime.runBackground(input)).traceSessionId, repairedId)
})
