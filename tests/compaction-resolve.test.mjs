import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inject, resolveAgentCompaction } from '../tavern-plugin/lib/agent-compaction.js'
import { createPlayHandlers } from '../tavern-plugin/lib/rpc/play.js'

test('relay does not hard-inject the isolated compaction service', () => {
  assert.deepEqual(inject, ['tokenMeter', 'llm', 'sessions'])
})

test('resolveAgentCompaction reads the preset-scoped serviceFor engine', async () => {
  const engine = { compactNow() {}, compactIfNeeded() {} }
  const agent = { ctx: {} }
  let seen
  const service = {
    serviceFor(agentArg, name) {
      seen = [agentArg, name]
      return engine
    }
  }
  const ctx = {
    get(name) {
      assert.equal(name, 'agentPresets')
      // The host may expose the service through Cordis's proxy wrapper.
      return { [Symbol.for('cordis.original')]: service }
    }
  }
  assert.equal(await resolveAgentCompaction(ctx, agent), engine)
  assert.deepEqual(seen, [agent, 'compaction'])
})

test('manual card compaction uses the host-configured engine, while story compaction stays coordinated', async () => {
  const source = readFileSync(new URL('../tavern-plugin/lib/index.js', import.meta.url), 'utf8')
  assert.ok(/createPlayHandlers\(\{[^{}]*\bagentCompaction:\s*configureAgentCompaction\b/.test(source),
    'the host supplies the configured compaction service to the play RPC')
  const { signal } = new AbortController(), agent = {}, calls = []
  const configure = async target => {
    calls.push(['configure', target])
    return { compactNow: async (target, signal) => { calls.push(['compact', target, signal]); return true } }
  }
  const coordinated = { status: 'completed' }
  const handlers = createPlayHandlers({
    chatForSession: async mode => ({ mode }), str: String, compactionAbort: { signal }, agentCompaction: configure,
    withCompactionSession: async (id, run) => { calls.push(['use', id]); return run(agent) },
    autoCompaction: { run: async (id, options) => { calls.push(['coordinate', id, options]); return coordinated } },
  })
  assert.equal((await handlers.runCompaction({ sessionId: 'card' })).result.foreground.status, 'succeeded')
  assert.deepEqual(calls.splice(0), [['use', 'card'], ['configure', agent], ['compact', agent, signal]])
  assert.deepEqual(await handlers.runCompaction({ sessionId: 'story' }), { result: coordinated })
  assert.deepEqual(calls, [['coordinate', 'story', { manual: true, signal }]])
})
