import assert from 'node:assert/strict'
import test from 'node:test'

import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'

import { createSettingsTransfer } from '../tavern-plugin/lib/domain/settings-transfer.js'
import { createSystemPromptDocuments } from '../tavern-plugin/lib/domain/system-prompt-documents.js'

const NAMES = ['story', 'system-append']
const DEFAULTS = { story: 'default story', 'system-append': '' }

function harness() {
  const presets = new Map()
  let activePreset = ''
  let settings = {}
  const deps = {
    importPreset: async payload => {
      if (presets.has(payload.name)) throw new Error('文件已存在: ' + payload.name)
      presets.set(payload.name, payload.text)
      return { path: payload.name, title: payload.name.replace(/\.json$/, ''), valid: true, recognized: Array.isArray(JSON.parse(payload.text).prompts) }
    },
    presetLibrary: {
      catalog: async () => ({ activePresetPath: activePreset }),
      select: async path => { activePreset = path },
      export: async path => ({ name: path, text: presets.get(path) })
    },
    readTavernSettings: async () => presentTavernSettings(settings, DEFAULTS),
    updateTavernSettings: async patch => { settings = applyTavernSettingsPatch(settings, patch); return presentTavernSettings(settings, DEFAULTS) },
    prepareTextImport: payload => ({ ...payload, text: String(payload.text).trim() }),
    promptDocuments: createSystemPromptDocuments({ definitions: NAMES.map(name => ({ name, label: name })), prompt: name => DEFAULTS[name] })
  }
  const api = createSettingsTransfer(deps)
  return { ...api, presets, active: () => activePreset, settings: () => settings }
}

test('导入预设包可启用预设和系统提示词，旧包里残留的长期偏好字段被安全忽略', async () => {
  const from = harness()
  from.presets.set('文风.json', JSON.stringify({ prompts: [{ identifier: 'main', content: 'x' }] }))
  await from.importSettingsBundle({ payload: { name: 'seed.json', text: JSON.stringify({ spec: 'dsh-tavern.system-prompts', version: 1, name: '快节奏', prompts: { story: 'fast story' } }) } })
  const exported = await from.exportSettingsBundle({ include: { preset: true, systemPrompts: true }, presetPath: '文风.json' })
  assert.match(exported.name, /\.dshpreset\.json$/)
  const bundle = JSON.parse(exported.text)
  assert.equal(bundle.spec, 'dsh-tavern.bundle')
  assert.equal(bundle.systemPrompts.name, '快节奏')
  assert.equal(bundle.userProfile, undefined)

  // Legacy bundle carrying a retired userProfile section still imports preset and systemPrompts cleanly.
  const legacyBundleText = JSON.stringify({
    ...bundle,
    userProfile: { name: '旧偏好', summary: '旧摘要', injectionText: '少写心理描写' }
  })
  const to = harness()
  to.presets.set('文风.json', '{"prompts":[]}')
  const result = await to.importSettingsBundle({ payload: { name: exported.name, text: legacyBundleText } })
  assert.equal(result.imported.preset.path, '文风 (2).json', '同名预设不覆盖')
  assert.equal(to.active(), '文风 (2).json')
  assert.equal(to.settings().promptOverrides.story, 'fast story')
  assert.equal(result.imported.userProfile, undefined)

  // A legacy bundle that only carried userProfile has no importable parts left.
  await assert.rejects(
    to.importSettingsBundle({ payload: { name: 'only-pref.dshpreset.json', text: JSON.stringify({ spec: 'dsh-tavern.bundle', version: 1, name: '仅偏好', userProfile: { name: '旧偏好', injectionText: '正文' } }) } }),
    /没有可导入的内容/
  )
})
