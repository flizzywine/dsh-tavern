import test from 'node:test'
import assert from 'node:assert/strict'

import { compileSillyTavernRequest } from '../tavern-plugin/lib/domain/sillytavern-compatibility.js'
import { resolveRuntimeMacroText } from '../tavern-plugin/lib/domain/runtime-content-projection.js'

const prompt = (identifier, content, extra = {}) => ({ identifier, role: 'system', content, enabled: true, ordered: true, ...extra })

test('历史投影与深度提示都不改变消息宏所读取的原始会话', () => {
  const history = [{ role: 'assistant', text: '上轮', message_id: 7, swipeId: 1, swipes: ['A', '上轮', 'C'] }]
  const summary = '{{lastMessage}}:{{lastMessageId}}|{{lastUserMessage}}:{{lastUserMessageId}}|{{lastCharMessage}}:{{lastCharMessageId}}|{{currentSwipeId}}/{{lastSwipeId}}'
  const result = compileSillyTavernRequest({
    history, input: '本轮', resolveMacros: resolveRuntimeMacroText,
    projectPromptText: text => ({ text: '投影' + text }),
    preset: { entries: [
      prompt('depth', '作者注', { injectionPosition: 1, injectionDepth: 0 }),
      prompt('agent', summary, { injectionPosition: 1, injectionDepth: 0, injectionOrder: 1, role: 'assistant' }),
      prompt('chatHistory', '', { marker: true }), prompt('tail', summary)
    ] }
  })
  const expected = '本轮:8|本轮:8|上轮:7|2/3'
  assert.deepEqual(result.messages.map(item => item.content), ['投影上轮', '投影本轮', '作者注', expected, expected])
  assert.equal(history.length, 1)
})

test('仅在主提示或后置提示被人物卡覆盖时展开 original，且不递归插入自身', () => {
  const result = compileSillyTavernRequest({
    card: { name: 'Mira', system_prompt: '主[{{original}}]', post_history_instructions: '尾[{{original}}]' },
    resolveMacros: resolveRuntimeMacroText, input: '玩家{{original}}',
    preset: { entries: [
      prompt('main', '{{char}}的规则{{original}}'),
      prompt('jailbreak', '后置{{original}}', { injectionPosition: 1, injectionDepth: 0 }),
      prompt('chatHistory', '', { marker: true }),
      prompt('main', '禁止覆盖{{original}}', { forbidOverrides: true }),
      prompt('other', '普通{{original}}')
    ] }
  })
  assert.deepEqual(result.messages.map(item => item.content), ['主[Mira的规则]', '玩家', '尾[后置]', '禁止覆盖', '普通'])
})

function resolveMacros(text, context) {
  return { text: String(text).replaceAll('{{char}}', context.charName).replaceAll('{{user}}', context.macroState.userName), diagnostics: [], macroState: context.macroState }
}

test('对话示例只识别与当前玩家和角色名匹配的英文冒号前缀', () => {
  const mismatch = compileSillyTavernRequest({
    card: { name: '角色', mes_example: '玩家：不应进入\n角色：也不应进入' },
    preset: { entries: [
      { entryKey: 'examples#1', identifier: 'dialogueExamples', marker: true, role: 'system', content: '', enabled: true, ordered: true }
    ] },
    presetDocument: { new_example_chat_prompt: '[开始示例]' }, userName: '你', resolveMacros
  })
  assert.deepEqual(mismatch.messages, [])

  const matched = compileSillyTavernRequest({
    card: { name: '角色', mes_example: '你: 问候\n角色: 回答' },
    preset: { entries: [
      { entryKey: 'examples#1', identifier: 'dialogueExamples', marker: true, role: 'system', content: '', enabled: true, ordered: true }
    ] },
    presetDocument: { new_example_chat_prompt: '[开始示例]' }, userName: '你', resolveMacros
  })
  assert.deepEqual(matched.messages.map(function (item) { return [item.role, item.name || '', item.content] }), [
    ['system', '', '[开始示例]'],
    ['system', 'example_user', '问候'],
    ['system', 'example_assistant', '回答']
  ])
})
