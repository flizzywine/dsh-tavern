import test from 'node:test'
import assert from 'node:assert/strict'
import { createHistoryRecall, renderHistoryRecall } from '../tavern-plugin/lib/domain/history-recall.js'
import { sanitizeProviderSurrogates, sanitizeSurrogates } from '../tavern-plugin/lib/domain/provider-message-content.js'
import { markRequestHandled, requestHandledBy } from '../tavern-plugin/lib/domain/request-lineage.js'
import { registerModelStreamHooks } from '../tavern-plugin/lib/hooks/model-stream.js'

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

function assertWellFormed(text, label) {
  assert.equal(text.isWellFormed(), true, `${label} should be well-formed UTF-16`)
  assert.equal(LONE_SURROGATE.test(text), false, `${label} should not contain lone surrogates`)
}

test('tavern_recall_history hitExcerpts never splits surrogate pairs at window boundaries', () => {
  const recall = createHistoryRecall()
  // Radius is 60 UTF-16 code units. Place an emoji so both start (at - 60) and end (at + term.length + 60)
  // land right between the high surrogate and low surrogate of a 2-unit emoji.
  const prefix = 'x'.repeat(10) + '🚀' + 'a'.repeat(59)
  const keyword = '超时空武装库'
  const suffix = 'b'.repeat(59) + '🛡️护盾' + 'y'.repeat(20)
  const chat = {
    id: 'chat-surrogate-hit',
    _storageRevision: 1,
    messages: [
      { role: 'assistant', turn: 1, text: prefix + keyword + suffix }
    ]
  }
  const result = recall.recall({ chat, query: keyword })
  assert.equal(result.found, true)
  assert.equal(result.matches.length, 1)
  const excerpt = result.matches[0].excerpt
  assertWellFormed(excerpt, 'hitExcerpts output')
  assert.ok(excerpt.includes('🚀'), 'start boundary should expand backward to keep full emoji')
  assert.ok(excerpt.includes('🛡'), 'end boundary should expand forward to keep full emoji')
  assertWellFormed(renderHistoryRecall(result), 'rendered recall output')
})

test('tavern_recall_history excerpt fallback never splits surrogate pairs and cleans existing lone surrogates', () => {
  const recall = createHistoryRecall()
  // Query with two characters whose bigrams match BM25 but where we also test long text with emoji right at index 239-240.
  const bodyWithSplit = '星舰' + '甲'.repeat(237) + '🚀' + '乙'.repeat(80)
  const bodyWithLone = '星舰' + '护盾 / \uD83D尾声'
  const chat = {
    id: 'chat-surrogate-fallback',
    _storageRevision: 2,
    messages: [
      { role: 'assistant', turn: 1, text: bodyWithSplit },
      { role: 'assistant', turn: 2, text: bodyWithLone }
    ]
  }
  const result = recall.recall({ chat, query: '星舰' })
  assert.equal(result.found, true)
  for (const match of result.matches) {
    assertWellFormed(match.excerpt, `turn ${match.turn} excerpt`)
  }
  assert.ok(result.matches.some(m => m.turn === 2 && m.excerpt.includes('护盾 / 尾声')))
})

test('sanitizeProviderSurrogates preserves clean requests by reference and cleans nested tool-result lone surrogates', () => {
  const clean = markRequestHandled({
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    system: '系统提示 🛡️',
    messages: [
      {
        id: 'm1',
        role: 'user',
        content: [{ type: 'tool-result', callId: 'c1', content: [{ type: 'text', text: '🛡️护盾 / 🚀推进' }] }]
      }
    ]
  }, 'full-template')
  assert.equal(sanitizeProviderSurrogates(clean), clean)

  const polluted = markRequestHandled({
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    system: '系统\uDC00提示',
    messages: [
      {
        id: 'm12',
        role: 'user',
        content: [
          { type: 'text', text: '正常文本 🚀' },
          {
            type: 'tool-result',
            callId: 'call-28',
            content: [{ type: 'text', text: '"超时空武装库": ["🛡️护盾 / \uD83D…' }]
          }
        ]
      }
    ]
  }, 'full-template')

  const sanitized = sanitizeProviderSurrogates(polluted)
  assert.notEqual(sanitized, polluted)
  assert.equal(requestHandledBy(sanitized, 'full-template'), true)
  assert.equal(sanitized.system, '系统提示')
  assert.equal(sanitized.messages[0].content[0].text, '正常文本 🚀')
  assert.equal(sanitized.messages[0].content[1].content[0].text, '"超时空武装库": ["🛡️护盾 / …')
  assert.equal(sanitizeProviderSurrogates(sanitized), sanitized)
  assert.equal(/\\ud[89a-f][0-9a-f]{2}/i.test(JSON.stringify(sanitized)), false)
  assert.equal(sanitizeSurrogates('A\uD83D\uDE00B\uD83DC\uDC00D'), 'A😀BCD')
})

test('model-stream hook sanitizes polluted historical tool results before downstream streaming and request logging', async () => {
  const handlers = []
  const downstreamRequests = []
  const loggedRequests = []
  const ctx = {
    on(event, fn, opts) {
      if (event !== 'llm/stream') return
      if (opts?.prepend) handlers.unshift(fn)
      else handlers.push(fn)
    },
    get() { return null },
    llm: {
      stream(options) {
        let index = 0
        const dispatch = () => {
          const handler = handlers[index++]
          if (!handler) {
            downstreamRequests.push(options)
            return (async function * () {
              yield { type: 'text-delta', text: 'ok' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          }
          return handler(options, dispatch)
        }
        return dispatch()
      }
    }
  }

  registerModelStreamHooks({
    agentRegistry: new Map(),
    backgroundAgentRunner: { owns: () => false, requestContext: () => null, requestSession: () => null },
    chatForSession: async () => null,
    chatHeaderForSession: async () => ({ id: 'chat-mx7ryan5-lzkb3y', mode: 'story', requestMode: 'sillytavern' }),
    ctx,
    foregroundStrategies: { projectRequest: () => null, completeRequest: () => {} },
    fullTemplateRuntime: { forSession: () => ({ projectRequestProjection: async x => x }) },
    modelRequestLog: {
      list: async () => [],
      record: async ({ options }) => { loggedRequests.push(options); return { id: 'req-1' } },
      complete: async () => {}
    },
    requestCoordinates: new Map(),
    sessionStore: new Map(),
    str: v => (typeof v === 'string' ? v : (v == null ? '' : String(v))),
    updateChat: async () => {},
    worldbookRecallLog: { requested: async () => {} }
  })

  const pollutedRequest = {
    sessionId: 'chat-mx7ryan5-lzkb3y',
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    messages: [
      {
        id: 'msg-28',
        role: 'user',
        content: [
          {
            type: 'tool-result',
            callId: 'recall-1',
            content: [{ type: 'text', text: '"超时空武装库": { "空母": ["🛡️护盾 / \uD83D…' }]
          }
        ]
      }
    ]
  }

  const events = []
  for await (const event of ctx.llm.stream(pollutedRequest)) events.push(event)

  assert.equal(downstreamRequests.length, 1)
  assert.equal(loggedRequests.length, 1)
  const sentText = downstreamRequests[0].messages[0].content[0].content[0].text
  const loggedText = loggedRequests[0].messages[0].content[0].content[0].text
  assertWellFormed(sentText, 'downstream request text')
  assertWellFormed(loggedText, 'logged request text')
  assert.equal(sentText, '"超时空武装库": { "空母": ["🛡️护盾 / …')
  assert.equal(loggedText, sentText)
  assert.equal(events.at(-1)?.reason?.kind, 'stop')
})
