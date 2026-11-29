import assert from 'node:assert/strict'
import {createPluginHost} from './plugin-host.mjs'

let ready = false
const musicGeneration = {available:async () => ready, generate() {assert.fail('registration must not generate music')}}
const host = await createPluginHost({provide:{musicGeneration}})
try {
  const control = host.services.get('tavernStageControl')
  const tasks = async () => (await host.rpc('getBackgroundRuns')).catalog.filter(row => row.name === '自动 BGM')
  for (let cycle = 0; cycle < 2; cycle++) {
    await control.enable()
    assert.equal(control.status(), 'ready')
    assert.deepEqual((await tasks()).map(row => row.task), ['plugin:dsh-tavern-stage:auto-music'])
    ready = false
    assert.equal((await host.rpc('getAutoCastStatus')).services.music, false)
    ready = true
    assert.equal((await host.rpc('getAutoCastStatus')).services.music, true)
    await control.disable()
    assert.deepEqual(await tasks(), [])
  }
} finally {await host.dispose()}
