import assert from 'node:assert/strict'
import test from 'node:test'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'

function fixture(overrides = {}) {
  let chat = {
    id: 'chat', mode: 'story', messages: [{ role: 'assistant', turn: 1, text: '正文' }],
    runtimePresetSnapshot: { presetPath: 'presets/old.json', presetName: '旧预设' }
  }
  const handler = createResourceHandlers({
    chatForSession: async () => structuredClone(chat),
    groupOfMode: mode => ['story', 'script'].includes(mode) ? 'play' : 'card',
    // 生成与后台任务都在忙：切换本局预设仍然立即写头，不等待它们结束。
    sessionActivity: async () => ({ busy: true }),
    agentRegistry: { get: () => ({ phase: { kind: 'running' } }) },
    runtimePresets: { fullSnapshot: async path => ({ presetPath: path, presetName: '新预设', presetRevision: 'rev-1' }) },
    updateChat: async (_id, fn) => { chat = await fn(structuredClone(chat)); return structuredClone(chat) },
    str: value => typeof value === 'string' ? value : value == null ? '' : String(value),
    ...overrides
  })
  return { handler, get chat() { return chat }, setChat: value => { chat = value } }
}

test('生成与后台任务进行中也能立即切换本局预设', async () => {
  const f = fixture()
  const result = await f.handler.applyConversationPreset({ sessionId: 'sess', path: 'presets/new.json' })
  assert.deepEqual(result, { runtimePreset: { id: 'presets/new.json', name: '新预设' } })
  assert.equal(f.chat.runtimePresetSnapshot.presetPath, 'presets/new.json')
  assert.equal(f.chat.runtimePresetSnapshot.presetName, '新预设')
  assert.equal(f.chat.messages.length, 1, '切换预设不改动剧情消息')
})

test('读取预设快照期间出现了新一轮消息时仍拒绝覆盖', async () => {
  const f = fixture()
  const fullSnapshot = async path => {
    const current = f.chat
    f.setChat({ ...current, messages: [...current.messages, { role: 'user', turn: 2, text: '新消息' }] })
    return { presetPath: path, presetName: '新预设' }
  }
  const handler = createResourceHandlers({
    chatForSession: async () => structuredClone(f.chat),
    groupOfMode: mode => ['story', 'script'].includes(mode) ? 'play' : 'card',
    runtimePresets: { fullSnapshot },
    updateChat: async (_id, fn) => { f.setChat(await fn(structuredClone(f.chat))); return f.chat },
    str: value => typeof value === 'string' ? value : value == null ? '' : String(value)
  })
  await assert.rejects(handler.applyConversationPreset({ sessionId: 'sess', path: 'presets/new.json' }), /当前游戏已变化/)
  assert.equal(f.chat.runtimePresetSnapshot.presetName, '旧预设')
})
