import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { deepSeekEventsFromResponse, patchDeepSeekStreamSource } from '../tavern-plugin/lib/domain/deepseek-stream-option.js'

const fixture = `function serialize(options) {
	return {
		model: options.model,
		stream: true,
		messages: []
	}
}
async function* request(options) {
	const response = await fetch('', { headers: {
		"accept": "text/event-stream",
	} })
	yield* translate(parseSse(response.body, activity), options.model);
}
/** Translate decoded SSE data into the Harness stream protocol. */
async function* translate(events, model) {}
`

const fixture040 = `function serialize(options) {
	return {
		model: options.model,
		stream: true,
		messages: []
	}
}
async function* request(options, fetchImpl, parseSse, activity, identity) {
	const body = serialize(options)
	const response = await fetchImpl('https://api.deepseek.com/anthropic/messages', {
		method: 'POST',
		body: JSON.stringify(body),
		headers: {
		"accept": "text/event-stream",
		}
	})
	yield* translate(parseSse(response.body, activity), options.model, identity);
}
/** Translate decoded SSE data into the Harness stream protocol. */
async function* translate(events, model, identity = {}) {
	for await (const event of events) yield { event, model, identity }
}
`

test('DeepSeek 适配器补丁同时修改请求参数、Accept 和 JSON 响应分支，且幂等', () => {
  const result = patchDeepSeekStreamSource(fixture)
  assert.equal(result.status, 'applied')
  assert.match(result.text, /stream: options\.stream !== false/)
  assert.match(result.text, /"accept": options\.stream === false \? "application\/json" : "text\/event-stream"/)
  assert.match(result.text, /options\.stream === false \? deepSeekEventsFromResponse\(await response\.json\(\)\)/)
  new vm.Script(result.text)
  assert.equal(patchDeepSeekStreamSource(result.text).status, 'patched')
  assert.equal(patchDeepSeekStreamSource('function changed() {}').status, 'unmatched')
})

test('DeepSeek 适配器补丁适配 0.4.0-alpha.1 的 identity 第 3 参数并完整保留透传语义', async () => {
  const result = patchDeepSeekStreamSource(fixture040)
  assert.equal(result.status, 'applied')
  assert.match(result.text, /stream: options\.stream !== false/)
  assert.match(result.text, /"accept": options\.stream === false \? "application\/json" : "text\/event-stream"/)
  assert.match(
    result.text,
    /yield\* translate\(options\.stream === false \? deepSeekEventsFromResponse\(await response\.json\(\)\) : parseSse\(response\.body, activity\), options\.model, identity\);/,
  )
  assert.match(result.text, /async function\* translate\(events, model, identity = \{\}\) \{/)
  new vm.Script(result.text)
  assert.equal(patchDeepSeekStreamSource(result.text).status, 'patched')

  // Execute the patched 0.4.0-alpha.1 code for both stream: false and default streaming.
  const request = new Function(`${result.text}\nreturn request;`)()
  const calls = []
  const fakeFetch = async (_url, init) => {
    calls.push({ headers: init.headers, body: JSON.parse(init.body) })
    return {
      json: async () => ({
        content: [{ type: 'text', text: 'hello' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 4, output_tokens: 2 },
      }),
      body: 'sse-body',
    }
  }
  const identity = { requestId: 'req_040', traceId: 'trace_040' }
  const nonStreamOut = []
  for await (const item of request({ model: 'deepseek-flash', stream: false }, fakeFetch, () => { throw new Error('must not parse SSE') }, () => {}, identity)) {
    nonStreamOut.push(item)
  }
  assert.equal(calls[0].body.stream, false)
  assert.equal(calls[0].headers.accept, 'application/json')
  assert.deepEqual(
    nonStreamOut.map(item => item.event.type),
    ['message_start', 'content_block_start', 'content_block_stop', 'message_delta', 'message_stop'],
  )
  assert.deepEqual(nonStreamOut[0].identity, identity)
  assert.equal(nonStreamOut[0].model, 'deepseek-flash')

  const streamOut = []
  async function* fakeParseSse(body) {
    yield { type: 'sse_passthrough', body }
  }
  for await (const item of request({ model: 'deepseek-flash' }, fakeFetch, fakeParseSse, () => {}, identity)) {
    streamOut.push(item)
  }
  assert.equal(calls[1].body.stream, true)
  assert.equal(calls[1].headers.accept, 'text/event-stream')
  assert.deepEqual(streamOut, [{ event: { type: 'sse_passthrough', body: 'sse-body' }, model: 'deepseek-flash', identity }])

  // Verify deepSeekEventsFromResponse handles tool_use default stop_reason too.
  const toolEvents = deepSeekEventsFromResponse({
    content: [{ type: 'tool_use', id: 'c1', name: 'submit_story', input: { content: 'hi' } }],
  })
  assert.equal(toolEvents.find(e => e.type === 'message_delta')?.delta?.stop_reason, 'tool_use')
})
