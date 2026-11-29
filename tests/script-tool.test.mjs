import assert from 'node:assert/strict'
import test from 'node:test'

import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { registerScriptTool } from '../tavern-plugin/lib/tools/script.js'

test('reading during play returns the numbered script passages and keeps structured output', async () => {
  const script = { title: '夜雨', chunks: ['门口无人。', '雨落下来。\n\n她关了窗。', '灯亮了。']
    .map((text, order) => ({ id: 'chunk-' + order, order, text })) }
  const continuity = createScriptContinuity()
  const chat = { mode: 'script', cardPath: 'cards/night.json', scriptState: continuity.start(script, 1) }
  let tool
  registerScriptTool({ chatForSession: async () => chat, readScript: async () => script, scriptContinuity: continuity,
    str: value => String(value ?? ''), tools: { register(value) { tool = value } } })
  async function read(args) {
    const result = await tool.execute(args, { agent: { session: { id: 'session' } } })
    return { result, text: tool.output.render(args, result)[0].text }
  }

  const single = await read({ limit: 1 })
  assert.equal(single.text, '第 2 段\n雨落下来。\n\n她关了窗。')
  assert.equal(single.result.chunks[0].id, 'chunk-1')
  assert.equal((await read({ offset: 2, limit: 2 })).text,
    '第 2 段\n雨落下来。\n\n她关了窗。\n\n第 3 段\n灯亮了。')
  assert.match((await read({ query: '灯' })).text, /第 3 段\n灯亮了。$/)
  assert.equal((await read({ query: '门铃' })).text, '附近剧本里没有「门铃」。')
  assert.equal((await read({ offset: 3 })).text, '第 3 段\n灯亮了。')
  const pastEnd = await read({ offset: 4 })
  assert.equal(pastEnd.text, '剧本到这里结束。')
  assert.deepEqual(pastEnd.result.chunks, [])
  assert.equal(chat.scriptState.cursor, 1)
  chat.mode = 'card'
  assert.match((await read({ offset: 2, limit: 1 })).text, /^下面是《夜雨》第 2 块的原文。全本共 3 块。/)
  assert.equal((await read({ query: '门铃' })).text, '在《夜雨》中没有找到「门铃」。')
})
