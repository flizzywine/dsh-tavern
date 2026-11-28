import assert from 'node:assert/strict'
import test from 'node:test'

import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { registerScriptTool } from '../tavern-plugin/lib/tools/script.js'

test('reading a script presents numbered excerpts as prose while keeping structured output', async () => {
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
  assert.equal(single.text, '下面是《夜雨》第 2 块的原文。全本共 3 块。\n\n<script_excerpt>\n雨落下来。\n\n她关了窗。\n</script_excerpt>')
  assert.equal(single.result.chunks[0].id, 'chunk-1')
  assert.equal((await read({ offset: 2, limit: 2 })).text,
    '下面是《夜雨》第 2 至第 3 块的原文。全本共 3 块。\n\n第 2 块\n<script_excerpt>\n雨落下来。\n\n她关了窗。\n</script_excerpt>\n\n第 3 块\n<script_excerpt>\n灯亮了。\n</script_excerpt>')
  assert.match((await read({ query: '灯' })).text, /^在《夜雨》中找到了「灯」。下面是第 2 至第 3 块的原文。/)
  assert.equal((await read({ query: '门铃' })).text, '在《夜雨》第 1 至第 3 块中没有找到「门铃」。')
  chat.mode = 'card'
  assert.equal((await read({ query: '门铃' })).text, '在《夜雨》中没有找到「门铃」。')
})
