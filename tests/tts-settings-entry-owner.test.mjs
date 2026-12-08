// The TTS plugin's saved services live in its own profile entry (dsh-tavern-tts › config › tts). The package entry mounts the
// plugin after appReady; whatever it mounts on, the services page must read the very section it writes. A read that saw
// the defaults (no services) while the write went to the entry replaced every saved service with the one being added.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { nativeSettingsProfile } from './fixtures/native-settings-profile.mjs'

const entryUrl = new URL('../tavern-plugin/packages/dsh-tavern-tts/lib/lazy-entry.mjs', import.meta.url).href
const saved = {
  enabled: true,
  providers: [
    { id: 'qwen', kind: 'qwen', label: '通义千问', config: { region: 'cn' } },
    { id: 'fish-local', kind: 'fish-audio', label: '本地 Drama3', config: { url: 'http://127.0.0.1:9884', defaultModel: 'drama-3' } },
  ],
  voices: [{ schemaVersion: 1, id: 'neuro-sama/neuro', label: 'Neuro (Ashley)', kind: 'azure', enabled: true, providerId: 'azure', languages: ['en'], params: { voiceName: 'en-US-AshleyNeural' } }],
  reading: { general: {}, narrator: { enabled: false } },
  cacheMaxGB: 1, cacheMaxAgeDays: 30,
}

async function control(ctx) {
  for (let i = 0; i < 200 && !ctx.get('ttsControl'); i++) await new Promise(resolve => setTimeout(resolve, 10))
  const service = ctx.get('ttsControl')
  assert.ok(service, 'the TTS plugin mounted')
  return (method, args) => service.call(method, args)
}

test('the services page reads the saved services of the TTS entry, and adding one keeps the others', async t => {
  const f = await nativeSettingsProfile(t, { ownerUrl: entryUrl, ownerId: 'dsh-tavern-tts',
    ownerConfig: home => ({ profileId: 'entry-owner', dataDir: path.join(home, 'tts'), tts: saved, forkSettingsImported: 1 }) })
  const call = await control(f.ctx)
  assert.deepEqual((await call('services')).configured.map(p => p.id), ['qwen', 'fish-local'])
  assert.deepEqual((await call('settings')).voices.map(v => v.id), ['neuro-sama/neuro'])
  // 自定义协议 may be added without a key (this profile has no credential store)
  const added = await call('saveService', { id: 'custom', kind: 'openai-compatible', label: '自定义', config: { preset: 'openai', url: 'https://speech.invalid' } })
  assert.equal(added.id, 'custom')
  assert.deepEqual(f.value('dsh-tavern-tts', 'tts').providers.map(p => p.id), ['qwen', 'fish-local', 'custom'])
  assert.deepEqual(f.value('dsh-tavern-tts', 'tts').voices.map(v => v.id), ['neuro-sama/neuro'])
  assert.deepEqual((await call('services')).configured.map(p => p.id), ['qwen', 'fish-local', 'custom'])
})
