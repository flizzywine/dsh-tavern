import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createForegroundWorldbookLimit } from '../tavern-plugin/lib/domain/foreground-worldbook-limit.js'
import { createHostToolPolicy } from '../tavern-plugin/lib/host/tools.js'
import { registerWorldbookFileTools } from '../tavern-plugin/lib/tools/worldbook-files.js'
import { createInitializationNative } from './fixtures/conversation-initialization-native.mjs'

const query = { name: 'query_lorebook' }
const aliases = ['read_lorebook', 'grep_lorebook', 'list_lorebook']

test('foreground worldbook allowance is per attempt, shared with admitted aliases, with two completion steps', () => {
  const limit = createForegroundWorldbookLimit()
  const agent = { session: { id: 'game' } }
  const controller = new AbortController()
  const context = { agent, signal: controller.signal }
  limit.track(context, [query])
  limit.beforeStep({ ...context, step: 1 })
  for (let index = 0; index < 20; index++) {
    const name = [query.name, ...aliases][index % 4]
    assert.equal(limit.reserve({ ...context, name }), undefined)
  }
  for (const name of [query.name, ...aliases]) assert.match(limit.reserve({ ...context, name }), /20 次/)
  assert.equal(limit.reserve({ ...context, name: 'tavern_read_script' }), undefined)
  const next = { agent, signal: new AbortController().signal }
  limit.track(next, [query])
  limit.beforeStep({ ...next, step: 1 })
  assert.equal(limit.reserve({ ...next, name: query.name }), undefined)
  assert.equal(limit.reserve({ signal: controller.signal, agent: { session: { id: 'other' } }, name: query.name }), undefined)
  limit.beforeStep({ ...context, step: 2 })
  limit.beforeStep({ ...context, step: 3 })
  assert.throws(() => limit.beforeStep({ ...context, step: 4 }), /模型没有完成正文/)

  const bodyTools = [{ name: 'submit_story' }, { name: 'tavern_generate_body' }, { name: 'tavern_read_script' }]
  const prefix = { role: 'system', content: [{ type: 'text', text: '固定前缀' }] }
  const request = { sessionId: agent.session.id, signal: context.signal, messages: [prefix], tools: [query, ...bodyTools],
    hostHandoffTools: [query.name, 'tavern_generate_body'] }
  const projected = limit.projectRequest(request)
  assert.deepEqual(projected.tools, bodyTools)
  assert.deepEqual(projected.hostHandoffTools, ['tavern_generate_body'])
  assert.equal(projected.messages[0], prefix)
  assert.match(projected.messages[1].content[0].text, /20 次/)
  assert.equal(limit.projectRequest(projected), undefined)
  assert.equal(limit.projectRequest({ ...request, signal: next.signal }), undefined)
  assert.equal(limit.projectRequest({ ...request, purpose: 'compaction' }), undefined)
})

test('native worldbook batches reserve twenty calls before IO and keep receipts for the completion request', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  const limit = createForegroundWorldbookLimit()
  const sent = []
  const enteredIO = []
  const h = await createInitializationNative(process.env.DSH_BOOT_MODULE, {
    async *modelStream(input) {
      const request = limit.projectRequest(input) || input
      sent.push(request)
      const call = (index, args) => ({
        type: 'tool-call', id: 'lookup-' + sent.length + '-' + index, name: 'query_lorebook', arguments: JSON.stringify(args)
      })
      const args = [{ action: 'read', query: '港口' }, { action: 'search', query: '港口' }, { action: 'list' }]
      let blocks
      if (sent.length === 1) blocks = Array.from({ length: 23 }, (_, index) => call(index, args[index % 3]))
      else if (sent.length === 2) blocks = [call(0, args[0])]
      else blocks = [{ type: 'text', text: '港口的灯亮了。' }]
      for (const [index, block] of blocks.entries()) {
        yield { type: 'block-start', index, blockType: block.type }
        yield { type: 'block-end', index, block }
      }
      yield { type: 'finish', reason: { kind: blocks[0].type === 'tool-call' ? 'tool-calls' : 'stop' } }
    }
  })
  t.after(() => h.dispose())
  registerWorldbookFileTools(h.ctx.tools, {
    async readByKeyword() { enteredIO.push('read'); return { status: 'found', text: '港口有灯塔。' } },
    async searchFiles() { enteredIO.push('search'); return [] },
    async listFiles() { enteredIO.push('list'); return { files: [] } }
  })
  const policy = createHostToolPolicy(h.ctx, { reserveCall: limit.reserve })
  h.ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const result = await policy.assemble(await next(), context, (assembly, tools) => {
      assembly.tools = tools.filter(tool => tool.name === query.name)
      return assembly
    })
    limit.track(context, result.tools)
    return result
  })
  h.ctx.on('agent/pre-step', (payload, next) => { limit.beforeStep(payload); return next() })

  for (const text of ['第一次', '下一次']) {
    h.target.agent.followup({ id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'human' } })
    await h.target.agent.whenIdle()
  }
  assert.equal(enteredIO.length, 20)
  assert.deepEqual(enteredIO, Array.from({ length: 20 }, (_, index) => ['read', 'search', 'list'][index % 3]))
  assert.equal(sent.length, 4)
  assert.ok(sent[0].tools.some(tool => tool.name === query.name))
  assert.ok(sent[3].tools.some(tool => tool.name === query.name))
  for (const request of sent.slice(1, 3)) {
    assert.ok(!request.tools?.some(tool => tool.name === query.name))
    assert.match(request.messages.at(-1).content[0].text, /20 次/)
  }
  const receipts = request => request.messages.filter(message => message.role === 'tool'
    && message.content.some(block => block.text?.includes('世界书查询已达上限')))
  assert.equal(receipts(sent[1]).length, 3)
  assert.equal(receipts(sent[2]).length, 4)
})
