import assert from 'node:assert/strict'
import test from 'node:test'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'

test('native JSONL idle release unloads Agent and Session, then restores history under the same ID', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  let time = 0
  const runtime = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, { residentOptions: { now: () => time, residentIdleMs: 1000 } })
  t.after(() => runtime.dispose())
  const run = text => runtime.runBackground({ sessionId: 'scene-parent', task: 'candidate', persistent: true,
    selection: { provider: 'scene-fixture', model: 'fixture-text' },
    messages: [{ role: 'user', content: [{ type: 'text', text }] }], tools: [] })
  const first = await run('历史标记：空闲释放之前')
  assert.deepEqual(runtime.backgroundLoaded(first.traceSessionId), { agent: true, session: true })
  time = 1000
  await runtime.reapBackground()
  assert.deepEqual(runtime.backgroundLoaded(first.traceSessionId), { agent: false, session: false })
  const second = await run('恢复后的新任务')
  assert.equal(second.traceSessionId, first.traceSessionId)
  assert.match(JSON.stringify(runtime.requests.at(-1).messages), /历史标记：空闲释放之前/)
  assert.match(JSON.stringify(runtime.requests.at(-1).messages), /恢复后的新任务/)
})

test('resident settlement sends one current complete system prompt after four revisions', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  let revision = 0, time = 0
  const runtime = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    systemAppend: () => revision === 1 ? 'OBSOLETE_APPEND' : '',
    residentOptions: {
      now: () => time,
      residentIdleMs: 1000,
      resolveStablePrefixRevision: () => revision,
      resolveStablePrefix: () => '<card_system>\nCARD_' + revision + '\n</card_system>',
      resolveCurrentWorldbook: () => ({ staticPrefix: 'CONSTANT_' + revision, snapshots: 'DYNAMIC_' + revision })
    }
  })
  t.after(() => runtime.dispose())
  let backgroundId
  for (revision = 1; revision <= 4; revision++) {
    const result = await runtime.runBackground({ sessionId: 'scene-parent', task: 'settlement', persistent: true,
      turn: revision, selection: { provider: 'scene-fixture', model: 'fixture-text' },
      messages: [], tools: [], system: 'SETTLEMENT_PROTOCOL' })
    backgroundId ??= result.traceSessionId
    assert.equal(result.traceSessionId, backgroundId)
    const { system, messages } = runtime.requests.at(-1)
    assert.equal(system.length, 1)
    for (const marker of ['CARD_' + revision, 'CONSTANT_' + revision]) assert.ok(system[0].text.includes(marker), marker)
    assert.equal(system[0].text.includes('OBSOLETE_APPEND'), revision === 1)
    for (let old = 1; old < revision; old++) {
      assert.ok(!system[0].text.includes('CARD_' + old))
      assert.ok(!system[0].text.includes('CONSTANT_' + old))
    }
    const task = messages.findLast(message => message.role === 'user')
    for (const marker of ['DYNAMIC_' + revision, 'SETTLEMENT_PROTOCOL']) {
      assert.ok(task.content.some(block => block.text?.includes(marker)), marker)
    }
    if (revision === 2) {
      time = 1000
      await runtime.reapBackground()
      assert.deepEqual(runtime.backgroundLoaded(backgroundId), { agent: false, session: false })
    }
  }
})

test('native stalled model times out, releases the queue and retries on a new session', {skip:!process.env.DSH_BOOT_MODULE,timeout:30000}, async t=>{
  let release, first=true
  const gate=new Promise(resolve=>{release=resolve})
  const runtime=await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE,{
    residentOptions:{modelIdleTimeoutMs:500},
    beforeModelRequest:async()=>{if(first){first=false;await gate}}
  })
  t.after(async()=>{release();await runtime.dispose()})
  const input={sessionId:'scene-parent',task:'candidate',persistent:true,selection:{provider:'scene-fixture',model:'fixture-text'},messages:[],tools:[]}
  let failedId
  await assert.rejects(runtime.runBackground(input),error=>{failedId=error.traceSessionId;return /没有有效输出/.test(error.message)})
  release()
  await new Promise(resolve=>setTimeout(resolve,50))
  await runtime.restart()
  const result=await runtime.runBackground({...input,persistentSessionId:failedId})
  assert.notEqual(result.traceSessionId,failedId)
  assert.ok(result.text)
  const children=await runtime.backgroundChildren()
  assert.ok(children.some(child=>child.id===result.traceSessionId))
  assert.equal(children.some(child=>child.id===failedId),false)
})

test('native settlement stops an endless worldbook list loop and accepts the next task', { skip: !process.env.DSH_BOOT_MODULE, timeout: 30000 }, async t => {
  let repeating = true, attempt = 0, submitted = false
  const runtime = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    residentOptions: { resolveWorldbookSkills: () => true },
    modelResponse(input) {
      const step = ++attempt
      if (repeating && step > 40) return [{ type: 'text', text: 'Fixture safety stop' }]
      const [name, args] = repeating || step === 1
        ? ['query_lorebook', { action: 'list' }]
        : step === 2
          ? ['query_lorebook', { action: 'read', query: 'Synthetic entry' }]
          : ['fixture_submit', {}]
      assert.ok(input.tools.some(tool => tool.name === name), name)
      return [{ type: 'tool-call', id: 'settlement-' + String(repeating) + '-' + step, name, arguments: JSON.stringify(args) }]
    }
  })
  t.after(() => runtime.dispose())
  const input = {
    sessionId: 'scene-parent', task: 'settlement', persistent: true,
    selection: { provider: 'scene-fixture', model: 'fixture-text' }, messages: [],
    tools: [{ name: 'fixture_submit', description: 'Finish the synthetic settlement', parameters: { type: 'object' } }],
    stopToolsWhen: () => submitted, acceptWithoutText: () => submitted,
    onToolCall({ name }) {
      assert.equal(name, 'fixture_submit')
      submitted = true
      return 'submitted'
    }
  }
  let failedId
  await assert.rejects(runtime.runBackground({ ...input, turn: 1 }), error => {
    failedId = error.traceSessionId
    return /32 步/.test(error.message)
  })
  assert.equal(attempt, 32)
  assert.equal(submitted, false)

  repeating = false
  attempt = 0
  const recovered = await runtime.runBackground({ ...input, turn: 2, persistentSessionId: failedId, rewindTo: -1 })
  assert.ok(recovered.traceSessionId)
  assert.equal(attempt, 3)
  assert.equal(submitted, true)
})
