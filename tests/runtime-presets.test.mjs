import assert from 'node:assert/strict'
import test from 'node:test'

import { createRuntimePresetModule, lastUserMessageOf, resolveRuntimePresetMacros } from "../tavern-plugin/lib/domain/runtime-presets.js"

function preset(path, entries, regexScripts = []) {
  const occurrences = new Map()
  return {
    path,
    title: path.split('/').pop().replace(/\.json$/i, ''),
    valid: true,
    recognized: true,
    entries: entries.map(function (entry, index) {
      const identifier = entry.identifier
      const occurrence = (occurrences.get(identifier) || 0) + 1
      occurrences.set(identifier, occurrence)
      return Object.assign({
        entryKey: identifier + '#' + String(occurrence),
        identifier,
        name: identifier,
        role: 'system',
        content: '',
        enabled: true,
        marker: false,
        ordered: true,
        injectable: true
      }, entry)
    }),
    regexScripts
  }
}

function harness() {
  const presets = new Map([
    ['presets/先导入.json', preset('presets/先导入.json', [
      { identifier: 'a', content: '第一段' },
      { identifier: 'empty', content: '', marker: true, injectable: false },
      { identifier: 'b', content: '第二段', enabled: false }
    ], [
      { id: 'status', name: '状态栏', findRegex: '/<status>(.*?)<\\/status>/s', replaceString: '<aside>$1</aside>', placement: [2], enabled: true },
      { id: 'status', name: '状态栏副本', findRegex: '/<info>(.*?)<\\/info>/s', replaceString: '<aside>$1</aside>', placement: [2], enabled: false }
    ])],
    ['presets/后导入.json', preset('presets/后导入.json', [
      { identifier: 'c', content: '第三段' }
    ])]
  ])
  let state
  let clock = 100
  let writes = 0
  const module = createRuntimePresetModule({
    listPaths: async () => Array.from(presets.keys()),
    readPreset: async (path) => presets.get(path),
    readState: async () => state === undefined ? undefined : structuredClone(state),
    updateState: async (updater) => {
      const next = await updater(state === undefined ? undefined : structuredClone(state))
      if (next !== undefined) { state = structuredClone(next); writes += 1 }
      return state === undefined ? undefined : structuredClone(state)
    },
    now: () => clock++
  })
  return { module, presets, getState: () => structuredClone(state), getWrites: () => writes }
}

test('失效预设修复后成功生成快照会清除持久错误', async () => {
  const value = harness()
  await value.module.register('presets/先导入.json')
  await value.module.toggle({ path: 'presets/先导入.json', entryKey: 'a#1', enabled: true })
  await value.module.select('presets/先导入.json')
  value.presets.delete('presets/先导入.json')
  await assert.rejects(value.module.snapshot(), /预设注入失败/)
  value.presets.set('presets/先导入.json', preset('presets/先导入.json', [{ identifier: 'a', content: '已修复' }], [
    { id: 'status', name: '状态栏', findRegex: '/<status>(.*?)<\\/status>/s', replaceString: '<aside>$1</aside>', placement: [2], enabled: true }
  ]))

  assert.equal((await value.module.snapshot()).text, '已修复')
  assert.equal((await value.module.state()).lastError, null)
})

test('resolveRuntimePresetMacros 替换 {{lastUserMessage}} 且 lastUserMessageOf 优先本轮输入并回退历史用户行', () => {
  const chat = {
    messages: [
      { role: 'user', sourceText: '第一句', text: '第一句' },
      { role: 'assistant', text: '回复' },
      { role: 'user', sourceText: '隐藏句', hidden: true },
      { role: 'user', sourceText: '废弃句', regenerationDiscarded: true }
    ]
  }
  assert.equal(lastUserMessageOf(chat, '本轮输入'), '本轮输入')
  assert.equal(lastUserMessageOf(chat, ''), '第一句')
  assert.equal(lastUserMessageOf({ messages: [] }, ''), '')

  const resolved = resolveRuntimePresetMacros({
    front: { entries: [{ id: 'f', role: 'system', content: '前段' }], text: '前段' },
    middle: { entries: [{ id: 'm', role: 'system', content: '{{if::lastUserMessage}}有输入：{{lastUserMessage}}{{/if}}' }], text: '' },
    back: { entries: [{ id: 'b', role: 'user', content: '<input>{{lastusermessage}}</input>' }], text: '' }
  }, { charName: '角色', lastUserMessage: '推开木门' })
  assert.equal(resolved.snapshot.middle.text, '有输入：推开木门')
  assert.equal(resolved.snapshot.back.text, '<input>推开木门</input>')
})

test('KV-cache 隔离：preset front 保留易变宏原样，middle/back 使用本轮冻结时钟与种子确定性展开', () => {
  const fixedNow = new Date(2026, 8, 16, 14, 30, 0).getTime()
  const raw = {
    front: { entries: [{ id: 'f1', role: 'system', content: '角色={{char}} 日期={{isodate}} 上句={{lastUserMessage}} 骰子={{roll::1d20}} 选项={{pick::甲,乙}}' }] },
    middle: { entries: [{ id: 'm1', role: 'system', content: '时间={{isotime}} 骰={{setvar::k::{{roll::1d6}}}}{{getvar::k}} 选={{pick::A,B,C,D}}' }] },
    back: { entries: [{ id: 'b1', role: 'user', content: '读取={{getvar::k}} 随机={{random::红,蓝}}' }] }
  }
  const first = resolveRuntimePresetMacros(raw, {
    charName: '艾琳',
    lastUserMessage: '问候',
    now: fixedNow,
    randomSeed: 'turn-seed-1'
  })
  const repeat = resolveRuntimePresetMacros(raw, {
    charName: '艾琳',
    lastUserMessage: '问候',
    now: fixedNow,
    randomSeed: 'turn-seed-1'
  })
  assert.equal(first.snapshot.front.text, '角色=艾琳 日期={{isodate}} 上句={{lastUserMessage}} 骰子={{roll::1d20}} 选项={{pick::甲,乙}}')
  assert.equal(first.snapshot.middle.text, repeat.snapshot.middle.text)
  assert.equal(first.snapshot.back.text, repeat.snapshot.back.text)
  assert.match(first.snapshot.middle.text, /^时间=14:30 骰=[1-6] 选=[ABCD]$/)
  assert.match(first.snapshot.back.text, /^读取=[1-6] 随机=[红蓝]$/)
})
